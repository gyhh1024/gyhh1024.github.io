---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 2
series_title: OpenGL
tags: [OpenGL, VAO, VBO, EBO, NDC, 光栅化]
title: OpenGL 02 · GPU 缓冲内存布局：VAO/VBO/EBO 与首个三角形
summary: 学完能把模型/UI 顶点按 stride/offset 上传 GPU，画出索引复用矩形；看懂 VAO/VBO/EBO 绑定，会用 RenderDoc 查顶点与索引，附黑屏排查与面试速答。
---

## 本章目标与前置知识

在上一章中，我们建立了一个可以清屏呼吸的空窗口，但 GPU 的顶点着色器、光栅化和片段着色器依然处于闲置状态。想要画出哪怕最简单的一个三角形，必须先跨过 CPU 与 GPU 之间那道物理鸿沟——**把顶点字节流组织成 GPU 可高效吞吐的显存布局，并明确告诉顶点装配硬件“如何解读这段原始字节”**。

这一步正是 OpenGL 初学者踩坑最多的重灾区：几乎每个人都在写第一个三角形或第一个矩形时，面对过一片死寂的黑屏，分不清到底是 `VAO`、`VBO`、`EBO` 的解绑顺序写反了，还是 `stride` 与 `offset` 算错了几个字节。学完本章，你应当能够：

- 给定任意交错顶点结构体，独立算出 `stride`、各属性 `offset`，并写出正确的 `glVertexAttribPointer` / `glVertexAttribIPointer` 调用。
- 说清 VAO、VBO、EBO 与顶点属性槽位的绑定关系，知道哪个解绑安全、哪个解绑会直接毁掉绘制。
- 用 EBO 画出索引复用矩形，检查两个三角形的绕序（CCW）与背面剔除，并能解释 `glDrawArrays` 与 `glDrawElements` 的取舍。
- 看懂 NDC 到窗口像素的映射规则，会算某个顶点落在屏幕哪里、某像素中心是否在三角形内。
- 黑屏时能按“VAO → 属性 → 缓冲 → 绕序 → 绘制参数”的顺序定位，并用 `glGetError`、调试回调和 RenderDoc 的 Mesh Viewer 找出原因。
- 面试能答：VAO 存什么、为什么 EBO 不能乱解绑、AoS 与 SoA 怎么选、索引复用为什么能提升性能。

**前置知识**：第 1 章的 OpenGL 状态机与同步调试回调、`sizeof` 与指针偏移、`std::size_t` 与 `reinterpret_cast<const void*>` 基础。

## 程序员视角：这章用在哪

你写的 3D 功能，最后都会变成“一串顶点缓冲 + 一条 draw call”。模型加载器把 glTF/OBJ/FBX 里的顶点和索引解包出来，填进 VBO/EBO；UI 把每个按钮的矩形顶点批量上传；点云查看器把百万个点按位置送进 GPU；地图/矢量渲染把道路折线拆成三角形。你未必需要会修 GPU 驱动，但必须能判断“这份顶点数据到底有没有按我以为的布局送进去”——因为绝大多数“画面不对”都发生在这一步。

游戏/引擎里，`meshoptimizer` 这类开源库专门做索引重排、顶点缓存优化和压缩，目的就是让 GPU 顶点后缓存命中更高；Unity/Unreal 的网格导入、自研引擎的合批、WebGL/three.js 的 BufferGeometry，本质上都在管理这些缓冲与索引。音视频/直播里的画面变换、视频特效、字幕叠加也常用一个全屏四边形 + 两个三角形完成，VAO/VBO/EBO 是这类“一个 quad 画所有”的基础。嵌入式车机/工业 HMI、AI 点云/3D Gaussian Splatting 查看器、数据可视化大屏同样绕不开。

面试里，这章的问题非常“工程”：`VAO` 和 `VBO` 各存什么、为什么 EBO 解绑会黑屏、`stride`/`offset` 怎么算、`drawArrays` 与 `drawElements` 的差异、顶点缓存与索引顺序为什么影响性能、`sizeof(vec)` 这类 C++ 坑怎么防。黑屏排查也能直接区分“背过 API”和“真调过程序”的人。第一次读可以跳过 PCIe 带宽推导、边函数证明和缓存行分析；但 VAO/EBO 的绑定语义和 `offsetof` 用法必须一次弄懂。

- **客户端/工具**：CAD、地图、数据可视化、医疗影像的 3D 预览，先把顶点布局与索引类型配对，再谈效果。
- **游戏/引擎**：模型导入、合批、顶点缓存优化；索引顺序与属性布局直接影响帧率。
- **音视频/直播**：全屏 quad、视频变换、滤镜；通常 4 顶点 6 索引就能跑完一帧。
- **嵌入式/车机**：显存和带宽更紧张，SoA/压缩/索引复用能省出真实帧率。
- **AI/数据可视化**：点云、NeRF/3DGS、embedding 可视化；重点是高效上传和拖拽时的帧率。

## 跨过 PCIe 鸿沟：CPU RAM 到 GPU VRAM 的上传路径

独立显卡拥有自己高速且物理隔离的板载显存（VRAM，如 GDDR6X 带宽常达 500~1000 GB/s），而你的 C++ 数组 `float vertices[]` 躺在主板内存（CPU RAM）中。两者之间通过 **PCIe 总线**相连——即使是 PCIe 4.0 x16，单向理论峰值也只有约 31.5 GB/s（双向合计约 63 GB/s），比高端显卡本地显存带宽慢了 **20~30 倍**，且单次跨总线提交还附带微秒级协议延迟。

因此，如果每画一帧都把上百万个静态模型顶点从内存拷一遍给显卡，PCIe 总线瞬间就会变成瓶颈。OpenGL 的解法是**缓冲对象（Buffer Object）**：在 GPU 可访问的显存中申请一块无类型、纯字节的线性内存块（即 **VBO，Vertex Buffer Object**），启动时一次性批量上传，之后每帧绘制时 GPU 只需就地从高速 VRAM（甚至 L2 缓存）里读取顶点。

```svg
<!-- caption: 图 2-1：顶点数据经 PCIe 总线进入 GPU VRAM 以及 VAO/VBO/EBO 绑定状态快照 -->
<svg viewBox="0 0 760 330" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-m2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-g2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-a2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
    <marker id="arr-r2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="330" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">CPU → PCIe → GPU VRAM 上传路径与 VAO 记录快照关系</text>

  <!-- CPU RAM box -->
  <rect x="24" y="48" width="142" height="254" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="95" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">主机内存 (CPU RAM)</text>
  <rect x="38" y="92" width="114" height="72" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="95" y="114" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">vertices[]</text>
  <text x="95" y="132" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">pos(3f) + col(3f)</text>
  <text x="95" y="148" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">24 B / 顶点</text>

  <rect x="38" y="196" width="114" height="62" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="95" y="218" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">indices[]</text>
  <text x="95" y="236" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">0,1,2, 2,3,0</text>
  <text x="95" y="250" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">uint32_t (4 B)</text>

  <!-- PCIe bus -->
  <rect x="192" y="88" width="52" height="174" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="218" y="158" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">PCIe</text>
  <text x="218" y="176" text-anchor="middle" font-size="10" fill="var(--svg-teal)">4.0</text>
  <text x="218" y="194" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">glBuffer</text>
  <text x="218" y="207" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">Data</text>

  <line x1="152" y1="128" x2="274" y2="128" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-m2)"/>
  <line x1="152" y1="227" x2="274" y2="227" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arr-a2)"/>

  <!-- GPU Domain -->
  <rect x="272" y="48" width="464" height="254" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.2" stroke-opacity="0.65"/>
  <text x="504" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">GPU 显存与上下文状态 (VRAM + VAO)</text>

  <!-- VBO -->
  <rect x="288" y="92" width="166" height="72" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="371" y="113" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">VBO (显存裸字节)</text>
  <text x="371" y="131" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">[x y z r g b][x y z r g b]...</text>
  <text x="371" y="149" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">经 GL_ARRAY_BUFFER 绑定</text>

  <!-- EBO -->
  <rect x="288" y="196" width="166" height="62" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="371" y="217" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">EBO (索引字节流)</text>
  <text x="371" y="234" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">[0][1][2] [2][3][0]</text>
  <text x="371" y="249" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">经 GL_ELEMENT_ARRAY_BUFFER</text>

  <!-- VAO -->
  <rect x="506" y="88" width="212" height="196" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="612" y="109" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)">VAO (元数据描述表)</text>

  <!-- Attribute slot 0 -->
  <rect x="520" y="121" width="184" height="44" rx="4" fill="var(--svg-bg)" stroke="var(--svg-green)" stroke-width="1.1"/>
  <text x="612" y="137" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">attr[0]: on, 3xFLOAT, s=24, off=0</text>
  <text x="612" y="154" text-anchor="middle" font-size="9.5" fill="var(--svg-accent)">快照记录源 VBO = id(vbo)</text>

  <!-- Attribute slot 1 -->
  <rect x="520" y="171" width="184" height="44" rx="4" fill="var(--svg-bg)" stroke="var(--svg-green)" stroke-width="1.1"/>
  <text x="612" y="187" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">attr[1]: on, 3xFLOAT, s=24, off=12</text>
  <text x="612" y="204" text-anchor="middle" font-size="9.5" fill="var(--svg-accent)">快照记录源 VBO = id(vbo)</text>

  <!-- EBO slot inside VAO -->
  <rect x="520" y="223" width="184" height="48" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="612" y="241" text-anchor="middle" font-size="10.3" font-weight="700" fill="var(--svg-rose)">EBO 槽位 = id(ebo)</text>
  <text x="612" y="259" text-anchor="middle" font-size="9.3" fill="var(--svg-ink)">解绑会直接清零此槽位!</text>

  <!-- Arrows from VAO snapshots to VBO / EBO -->
  <line x1="520" y1="142" x2="458" y2="128" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#arr-g2)"/>
  <line x1="520" y1="190" x2="458" y2="144" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#arr-g2)"/>
  <line x1="520" y1="246" x2="458" y2="232" stroke="var(--svg-rose)" stroke-width="1.7" marker-end="url(#arr-r2)"/>

  <!-- Footnote -->
  <text x="504" y="294" text-anchor="middle" font-size="9.8" fill="var(--svg-muted)">提示：VAO 不拷贝顶点数据本身，它仅保存“去哪块缓冲、按什么步长偏移读属性”的指针与格式</text>
</svg>
```

一笔账很直观：假设一个场景包含 100,000 个三角形（使用索引后约 60,000 个顶点，每个顶点 32 字节），总数据量约 **1.83 MiB**。如果每帧经 PCIe 4.0 x16（按实际有效吞吐约 22 GB/s 估算）重新传输，在 144 FPS 下仅上传就约 **264 MiB/s**，更糟糕的是还伴随驱动层把用户态指针拷进暂存区（Staging Buffer）并等待同步栅栏的巨大 CPU 开销。相反，使用 `GL_STATIC_DRAW` 一次性上传 VRAM 后，每帧 `glDrawElements` 只需要通过 PCIe 发一条数十字节的命令包，GPU 本地读 1.83 MiB 在 1 TB/s 显存带宽下理论耗时不到 2 微秒。

<details>
<summary>数学推导（可选看）：上传带宽、显存占用与“每帧重传为什么划不来”</summary>

**一次性上传的数据量。** 10 万个三角形，索引化后按约 6 万个唯一顶点、每顶点 32 字节计算：

$$
60{,}000 \times 32 \ \text{B} = 1{,}920{,}000 \ \text{B} \approx 1.83 \ \text{MiB}
$$

**每帧重传的带宽账。** 若每帧都从 CPU 重传 1.83 MiB，144 FPS 下：

$$
1.83 \ \text{MiB} \times 144 \approx 264 \ \text{MiB/s}
$$

这个数看起来不算大，但 PCIe 4.0 x16 的有效吞吐还要与纹理上传、帧缓冲回读、命令队列共享；更关键的是每次 `glBufferData` 都可能触发驱动分配/同步，CPU 端要等暂存区拷贝完成，形成 CPU 提交瓶颈。

**常驻显存后的读取。** 1.83 MiB 在 1 TB/s 量级的显存带宽下，读取耗时约：

$$
\frac{1.92 \times 10^6 \ \text{B}}{10^{12} \ \text{B/s}} \approx 1.9 \ \mu\text{s}
$$

这是理论下限；真实绘制还有顶点着色器、索引读取、缓存未命中等开销。结论不是“数字精确到微秒”，而是：**静态几何放显存、动态数据用合适的 usage 提示**，不要把每帧重传当默认方案。

**不同 usage 的语义。** `GL_STATIC_DRAW` 表示“上传一次、多次绘制”；`GL_DYNAMIC_DRAW` 表示“频繁更新、多次绘制”；`GL_STREAM_DRAW` 表示“上传一次、用一两次就丢”。它们都只是给驱动的内存放置提示，不是强约束；真正的性能取决于数据量、更新频率和驱动实现，建议用 RenderDoc 或 GPU 计时实测。

</details>

### 缓冲使用提示与不可变存储

`glBufferData(target, size, data, usage)` 的第四个参数 `usage` 只是给驱动的内存池放置**提示**（Hint），并非硬性约束：

| 提示枚举 | 典型场景 | 驱动可能放置的物理内存位置 |
| --- | --- | --- |
| `GL_STATIC_DRAW` | 场景建筑、静态模型、地形网格（写 1 次读 N 次） | 纯本地高速 VRAM |
| `GL_DYNAMIC_DRAW` | 骨骼动画 CPU 蒙皮、每帧微调的 UI 顶点 | Host-Visible 显存或写合并区 |
| `GL_STREAM_DRAW` | 粒子系统、即时调试线条（写 1 次读 1~2 次） | 环形暂存流缓冲，减少同步停顿 |

在 OpenGL 4.4+ 中，还引入了更现代的 `glBufferStorage`（不可变存储）：缓冲分配后**尺寸永久锁死**，不再允许反复 `glBufferData` 隐式重新分配显存，但可以结合 `GL_MAP_PERSISTENT_BIT` 实现零拷贝持久映射，这对引擎级流式数据提交极具价值。

## VAO、VBO 与 EBO 的真实关系（含经典解绑陷阱）

很多教程含糊地说“VAO 绑定了 VBO”，这句话其实非常容易害人。**精确的状态机语义**如下：

1. **VBO（Vertex Buffer Object）**：纯显存字节数组，没有任何“里面存的是坐标还是颜色”的结构信息。
2. **VAO（Vertex Array Object）**：一个只存元数据的表格对象（Core Profile 强制要求至少绑定一个非零 VAO，否则任何绘制调用都会报 `GL_INVALID_OPERATION`）。表格包含固定数量的顶点属性槽位（通常至少 16 个，`location = 0..15`），外加**一个单独的 `EBO` 绑定槽位**。
3. **关键差异 1（VBO 是快照记录）**：当你调用 `glVertexAttribPointer(index, ...)` 的**那一瞬间**，OpenGL 会查看全局槽位 `GL_ARRAY_BUFFER` 此刻绑着哪个 VBO，并把那个 VBO 的句柄连同 `size/type/normalized/stride/offset` **快照记录**进当前 VAO 的 `attr[index]` 槽位。因此，调用完 `glVertexAttribPointer` 之后，你立刻执行 `glBindBuffer(GL_ARRAY_BUFFER, 0)` 把全局 `GL_ARRAY_BUFFER` 解绑，**完全不会影响 VAO 已经记下的属性源**。
4. **关键差异 2（EBO 是实时引用槽位）**：`GL_ELEMENT_ARRAY_BUFFER` 这个目标的绑定状态是**直接住进当前活跃 VAO 内部**的（见图 2-1 右下角红色框）。只要 VAO 还处于绑定状态，你执行 `glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0)`，就是在亲手把 VAO 内部记录的 EBO 清零！之后再调用 `glDrawElements` 必然黑屏甚至驱动崩溃。

| 对象 | 存什么 | 谁引用它 | 解绑安全性 |
| --- | --- | --- | --- |
| VBO | 顶点原始字节 | VAO 的属性槽快照（`glVertexAttribPointer` 当时记录的源缓冲） | 属性配置完成后，解绑 `GL_ARRAY_BUFFER` 安全 |
| VAO | 属性格式、源 VBO、EBO 槽位 | 当前上下文绑定；绘制时使用 | 解绑 VAO 本身安全，但绘制前必须重新绑定 |
| EBO | 索引原始字节 | 当前 VAO 的 EBO 槽位（实时） | 在 VAO 活跃时解绑 `GL_ELEMENT_ARRAY_BUFFER` 会清空槽位，导致黑屏/报错 |

> [!CAUTION]
> **黄金解绑口诀**：如果你习惯在初始化末尾解绑对象以防误操作，顺序必须是：**先解绑 VAO（`glBindVertexArray(0)`），最后（或根本不需要）解绑 EBO**。而 `GL_ARRAY_BUFFER` 在所有 `glVertexAttribPointer` 完成后的任意时刻解绑都完全安全。

## 交错数组内存布局：手算 `stride` 与 `offset`

假设一个顶点包含三维位置 `(x, y, z)`、RGB 颜色 `(r, g, b)` 以及二维纹理坐标 `(u, v)`，全部使用 32 位 `float`（4 字节）。组织这段数据有两种常见方式：

- **交错数组（AoS，Array of Structures）**：`[xyz rgb uv][xyz rgb uv]...`。同一顶点的所有属性紧挨着存放在连续内存中，GPU 读取某个顶点时几乎只需命中同一条缓存行（通常 32~128 字节），非常适合普通前向渲染。
- **分离数组（SoA，Structure of Arrays）**：`[xyz xyz ...][rgb rgb ...][uv uv ...]`。位置数据极度紧凑，在纯深度渲染 Pass（如阴影贴图只读 `xyz` 不读颜色和 UV）时可节省一半以上的显存读取带宽。

下面以交错数组 `struct Vertex` 为例，逐字节排布：

```cpp
struct Vertex {
    float pos[3];    // 偏移 0,  占 12 字节 (x, y, z)
    float color[3];  // 偏移 12, 占 12 字节 (r, g, b)
    float uv[2];     // 偏移 24, 占 8 字节  (u, v)
};                   // 总大小 = 12 + 12 + 8 = 32 字节（正好是 4 和 16 的倍数！）
```

把这 32 字节展开在地址标尺上：

| 字节区间 | 字段 | 分量数 | GL 类型 | `stride`（步长） | `offset`（起始字节偏移） |
| --- | --- | --- | --- | --- | --- |
| `[0, 12)` | `pos` | 3 | `GL_FLOAT` | `32`（`sizeof(Vertex)`） | `0`（`offsetof(Vertex, pos)`） |
| `[12, 24)` | `color` | 3 | `GL_FLOAT` | `32`（`sizeof(Vertex)`） | `12`（`offsetof(Vertex, color)`） |
| `[24, 32)` | `uv` | 2 | `GL_FLOAT` | `32`（`sizeof(Vertex)`） | `24`（`offsetof(Vertex, uv)`） |

在 C++ 中，**强烈建议使用 `sizeof(Vertex)` 和 `<cstddef>` 提供的 `offsetof(Vertex, field)`**，避免手算出错，尤其在结构体混入 `uint8_t` 或 `double` 引起编译器填充字节（Padding）时。同时留意 `glVertexAttribPointer` 的最后一个参数类型是 `const void*`（历史遗留），传入整数偏移必须写 `reinterpret_cast<const void*>(offsetof(Vertex, color))`。可以用 `static_assert` 把布局锁死，编译期就能发现字段顺序或对齐变化：

```cpp
#include <cstddef>

struct Vertex {
    float pos[3];
    float color[3];
    float uv[2];
};

// 布局不符时直接编译失败，避免“运行期才发现 stride/offset 错位”
static_assert(sizeof(Vertex) == 32, "Vertex must be tightly packed to 32 bytes");
static_assert(offsetof(Vertex, color) == 12, "color offset expected 12");
static_assert(offsetof(Vertex, uv) == 24, "uv offset expected 24");
```

<details>
<summary>数学推导（可选看）：第 i 个顶点的字节地址、手算例子与缓存行效率</summary>

设顶点数组基址为 $\text{Base}$，每个顶点占 `stride` 字节，属性 $k$ 在结构体内的偏移为 $\text{offset}_k$。第 $i$ 个顶点（从 0 开始）的第 $k$ 个属性的字节地址为：

$$
\text{Addr}(i, k) = \text{Base} + i \times \text{stride} + \text{offset}_k
$$

**算例**：取 `struct Vertex`（`stride = 32`），第 2 个顶点（$i = 2$）的 `color.g` 是 `color` 内第 1 个 float，即相对 `Vertex` 起始再加 4 字节：

$$
\text{Addr} = \text{Base} + 2 \times 32 + 12 + 4 = \text{Base} + 80 \ \text{bytes}
$$

**AoS 与 SoA 的缓存账。** 假设 GPU 以 32 字节缓存扇区读取、每次需要整顶点：

- AoS 布局下一个顶点 32 字节恰好占 1 个扇区；如果只读位置（12 字节），仍会把颜色/UV 一起拉进缓存，读放大到 32 字节。
- SoA 布局下阴影 Pass 只绑定 `vboPos`，每顶点读 12 字节，可只取位置所在的扇区；对于 10 万个顶点，位置数据从 3.2 MB 降到 1.2 MB 左右。

反过来，如果每个 Pass 都读全部属性，AoS 的局部性更好（一次连续读完整顶点），SoA 需要同时访问 3 个分散数组。选择原则：**按 Pass 的访问模式选布局，而不是盲目追求“分离”或“交错”**。如果只是做普通前向渲染，AoS 足够好；如果阴影/深度/物理等 Pass 只读位置，拆出独立的 position VBO 往往更划算。

**索引与缓存。** GPU 通常有顶点后缓存，最近变换过的顶点再次被索引引用时可跳过顶点着色器。一个顶点被 6 个三角形共享时，好的索引顺序让这 6 次引用大概率命中缓存；索引顺序越“跳”，缓存命中越低。这就是 `meshoptimizer` 之类库做索引重排的理论基础。

</details>

> [!NOTE]
> 如果传入的属性是整型（如骨骼索引 `int boneIds[4]`），**千万不要用 `glVertexAttribPointer`**（它会自动把整数转成浮点或报错），而应使用 **`glVertexAttribIPointer`**（多了一个字母 `I`），着色器中对应的 `in` 变量也声明为 `ivec4` / `uvec4`。

## NDC 规范化设备坐标与视口变换算例

在尚未引入 3D 摄像机矩阵前，顶点着色器直接输出的 `gl_Position = vec4(x, y, z, 1.0)` 经过透视除法（除以 `w`，此处 `w = 1.0`）后，就落在了 **NDC（Normalized Device Coordinates，规范化设备坐标）** 空间。OpenGL 的可见裁剪立方体是 `[-1, 1] × [-1, 1] × [-1, 1]`，任何超出该范围的图元部分都会在光栅化前被硬件裁剪掉。

紧接着，**视口变换（Viewport Transform）** 按照 `glViewport(x0, y0, W, H)` 和默认深度范围 `glDepthRange(n, f)`（默认 `n=0, f=1`），将 NDC 线性映射到屏幕窗口像素坐标：

$$
x_w = x_0 + \frac{W}{2}\left(x_{\text{ndc}} + 1\right), \quad
y_w = y_0 + \frac{H}{2}\left(y_{\text{ndc}} + 1\right), \quad
z_w = \frac{f - n}{2}\,z_{\text{ndc}} + \frac{f + n}{2}
$$

**注意 OpenGL 的屏幕原点在左下角**，`y` 轴向上增长（这与图像文件格式 BMP/PNG 及网页 CSS 原点在左上角正好相反，下一章加载纹理时我们会专门处理这个翻转）。

来算一个具体实例：假设窗口视口为 `glViewport(0, 0, 800, 600)`，三角形三个顶点在 NDC 中分别为 `V0 = (-0.5, -0.5, 0.0)`、`V1 = (0.5, -0.5, 0.0)`、`V2 = (0.0, 0.5, 0.0)`。代入公式，三个顶点映射到窗口像素坐标：

| 顶点 | NDC `(x, y, z)` | 窗口 `(x_w, y_w, z_w)` |
| --- | --- | --- |
| `V0` | `(-0.5, -0.5, 0.0)` | `(200, 150, 0.5)` |
| `V1` | `(0.5, -0.5, 0.0)` | `(600, 150, 0.5)` |
| `V2` | `(0.0, 0.5, 0.0)` | `(400, 450, 0.5)` |

再进一步，光栅化器如何判定整数像素格子 `(i, j)` 是否被三角形覆盖？它检测的是该像素的**中心采样点** `(i + 0.5, j + 0.5)` 是否落在三条有向边形成的半空间内，并配合“左上填充规则（Top-Left Rule）”避免相邻三角形把共享边画两次。以像素 `(400, 200)` 为例，其中点 `(400.5, 200.5)` 的三条边函数值分别是 20200、49750、50050，三者全为正，所以该像素被生成片段；三者之和 120000 恰好等于三角形有向面积的两倍，它们的比值就是下一章要深究的**重心坐标**。边函数的定义与逐步算式放在下方折叠块里。

```svg
<!-- caption: 图 2-2：NDC 规范化设备坐标经视口变换映射至屏幕像素空间与 EBO 索引复用 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-v2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">NDC 空间到屏幕像素空间映射 与 EBO 矩形索引复用（CCW 逆时针）</text>

  <!-- Left: NDC Space [-1, 1]^2 -->
  <rect x="28" y="46" width="212" height="210" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="134" y="67" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">NDC 规范化坐标 [-1, 1]²</text>
  <!-- Box: x=64..204 (w=140), y=88..228 (h=140) -->
  <rect x="64" y="88" width="140" height="140" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <line x1="64" y1="158" x2="204" y2="158" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="134" y1="88" x2="134" y2="228" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <!-- Quad [-0.6, 0.6]: center (134,158), half=42 => x=92..176, y=116..200 -->
  <polygon points="92,200 176,200 176,116" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <polygon points="92,200 176,116 92,116" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <!-- Diagonal dashed highlight -->
  <line x1="92" y1="200" x2="176" y2="116" stroke="var(--svg-amber)" stroke-width="2" stroke-dasharray="5 3"/>
  <!-- Vertex dots -->
  <circle cx="92" cy="200" r="4" fill="var(--svg-rose)"/>
  <circle cx="176" cy="200" r="4" fill="var(--svg-accent)"/>
  <circle cx="176" cy="116" r="4" fill="var(--svg-rose)"/>
  <circle cx="92" cy="116" r="4" fill="var(--svg-green)"/>
  <g font-size="9.8" font-family="var(--font-mono)" fill="var(--svg-ink)">
    <text x="84" y="216" text-anchor="middle">v0</text>
    <text x="184" y="216" text-anchor="middle">v1</text>
    <text x="184" y="109" text-anchor="middle">v2</text>
    <text x="84" y="109" text-anchor="middle">v3</text>
  </g>
  <text x="58" y="86" text-anchor="end" font-size="9" fill="var(--svg-muted)">(-1,1)</text>
  <text x="208" y="241" text-anchor="middle" font-size="9" fill="var(--svg-muted)">(1,-1)</text>
  <text x="134" y="248" text-anchor="middle" font-size="9.5" fill="var(--svg-amber)">红点 v0, v2 被两个三角形共享</text>

  <!-- Arrow between NDC and Screen -->
  <line x1="246" y1="154" x2="294" y2="154" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#arr-v2)"/>
  <text x="270" y="142" text-anchor="middle" font-size="9.8" font-weight="700" fill="var(--svg-teal)">视口变换</text>
  <text x="270" y="172" text-anchor="middle" font-size="9" fill="var(--svg-muted)" font-family="var(--font-mono)">glViewport</text>

  <!-- Middle: Screen Space 800x600 -->
  <rect x="300" y="46" width="224" height="210" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="412" y="67" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">屏幕像素空间 (800 × 600)</text>
  <!-- 4:3 screen box: x=332..492 (w=160), y=92..212 (h=120) -->
  <rect x="332" y="92" width="160" height="120" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <!-- Quad [-0.6, 0.6]: x=332+0.2*160=364 .. 460; y=92+0.2*120=116 .. 188 -->
  <polygon points="364,188 460,188 460,116" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <polygon points="364,188 460,116 364,116" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="428" y="172" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-accent)">T0: CCW</text>
  <text x="394" y="138" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">T1: CCW</text>
  <!-- Origin label -->
  <circle cx="332" cy="212" r="3" fill="var(--svg-teal)"/>
  <text x="358" y="227" text-anchor="middle" font-size="9.5" fill="var(--svg-teal)" font-family="var(--font-mono)">原点(0,0)</text>
  <text x="480" y="227" text-anchor="middle" font-size="9.2" fill="var(--svg-muted)" font-family="var(--font-mono)">(800,0)</text>
  <text x="490" y="86" text-anchor="end" font-size="9.2" fill="var(--svg-muted)" font-family="var(--font-mono)">(800,600)</text>
  <text x="412" y="246" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">像素中心采样点为 (i+0.5, j+0.5)</text>

  <!-- Right: EBO savings comparison -->
  <rect x="542" y="46" width="194" height="210" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="639" y="67" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">EBO 索引节省对比</text>

  <rect x="556" y="84" width="166" height="68" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="639" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">无 EBO (glDrawArrays)</text>
  <text x="639" y="120" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">6 顶点 × 24B = 144 B</text>
  <text x="639" y="138" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">v0,v2 重复存储且重复着色</text>

  <rect x="556" y="166" width="166" height="76" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="639" y="184" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">有 EBO (glDrawElements)</text>
  <text x="639" y="202" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">4 顶点 × 24B = 96 B</text>
  <text x="639" y="218" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">6 索引 × 4B  = 24 B</text>
  <text x="639" y="234" text-anchor="middle" font-size="9.8" font-weight="700" fill="var(--svg-green)">总计 120 B（大型网格省 &gt;50%）</text>
</svg>
```

<details>
<summary>数学推导（可选看）：视口映射、边函数覆盖判定与手算验证</summary>

**视口映射的推导。** NDC 的 $x$ 区间是 $[-1, 1]$，窗口 $x$ 区间是 $[x_0, x_0 + W]$。线性映射把 $-1$ 映到 $x_0$、把 $+1$ 映到 $x_0 + W$，于是：

$$
x_w = x_0 + \frac{x_{\text{ndc}} - (-1)}{1 - (-1)} W = x_0 + \frac{W}{2}(x_{\text{ndc}} + 1)
$$

$y$ 同理。深度默认从 $[-1, 1]$ 线性映射到 $[n, f]$，得到 $z_w = \frac{f-n}{2} z_{\text{ndc}} + \frac{f+n}{2}$；默认 $n = 0, f = 1$ 时就是 $z_w = 0.5 z_{\text{ndc}} + 0.5$。

**算例验证。** `glViewport(0, 0, 800, 600)`：

- $V_0 = (-0.5, -0.5, 0)$：$x_w = 400 \times 0.5 = 200$，$y_w = 300 \times 0.5 = 150$，$z_w = 0.5$。
- $V_1 = (0.5, -0.5, 0)$：$x_w = 400 \times 1.5 = 600$，$y_w = 150$，$z_w = 0.5$。
- $V_2 = (0, 0.5, 0)$：$x_w = 400$，$y_w = 300 \times 1.5 = 450$，$z_w = 0.5$。

**边函数。** 对屏幕上的有向边 $A \to B$ 和点 $P$，定义二维叉积：

$$
E(A, B, P) = (B_x - A_x)(P_y - A_y) - (B_y - A_y)(P_x - A_x)
$$

当三角形顶点按逆时针（CCW）排布时，若 $E(V_0, V_1, P)$、$E(V_1, V_2, P)$、$E(V_2, V_0, P)$ 同时非负，则 $P$ 在三角形内（恰在共享边上的像素用左上填充规则归属，避免重复绘制）。检验像素 $(400, 200)$ 的中心 $P = (400.5, 200.5)$：

$$
\begin{aligned}
E(V_0, V_1, P) &= (600-200)(200.5-150) - (150-150)(400.5-200) = 20200 \\
E(V_1, V_2, P) &= (400-600)(200.5-150) - (450-150)(400.5-600) = 49750 \\
E(V_2, V_0, P) &= (200-400)(200.5-450) - (150-450)(400.5-400) = 50050
\end{aligned}
$$

三者全正，像素 $(400, 200)$ 被光栅化生成片段。它们之和为 $20200 + 49750 + 50050 = 120000$，恰好等于三角形有向面积的两倍（底 400 × 高 300）。对应的重心坐标为：

$$
\alpha = \frac{E(V_1, V_2, P)}{E(V_0, V_1, V_2)}, \quad
\beta = \frac{E(V_2, V_0, P)}{E(V_0, V_1, V_2)}, \quad
\gamma = \frac{E(V_0, V_1, P)}{E(V_0, V_1, V_2)}
$$

其中分母 $E(V_0, V_1, V_2) = 120000$。$\alpha, \beta, \gamma$ 的和为 1，下一章讲的属性插值就是拿这组权重对三个顶点的颜色/UV 加权。

**为什么像素中心是 $i + 0.5$？** 一个像素在窗口坐标中占据 $[i, i+1] \times [j, j+1]$ 的方格，中心就是 $(i+0.5, j+0.5)$。用中心采样可以避免“点落在像素边界上归属不明”的歧义；左上填充规则则进一步保证共享边只被一个三角形拥有，防止半透明混合时共享边被画两次。

</details>

## EBO 索引复用与顶点绕序（Winding Order）

GPU 光栅化器只认三角形。绘制一个矩形需要拆成 2 个三角形，如果直接调用 `glDrawArrays`，就必须塞入 6 个顶点，其中对角线的两个顶点 `v0` 与 `v2` 被白白重复存了两次；而在一个封闭的 3D 球体或人物网格中，平均每个顶点会被 **6 个相邻三角形**共享！

引入 **EBO（Element Buffer Object，又称 IBO）** 后，我们只需在 VBO 中存一份唯一顶点，在 EBO 中存无符号整数索引数组 `{0, 1, 2, 2, 3, 0}`。好处不仅是省显存：现代 GPU 内部配有**顶点后缓存（Post-Transform Vertex Cache）**，只要刚变换过的顶点 `v0`、`v2` 还在缓存里，第二个三角形通过索引再次引用它们时就能**完全跳过顶点着色器的重复计算**。

在组织索引时，必须严格遵守统一的**绕序（Winding Order）**：OpenGL 默认将**逆时针（CCW）**定义为三角形的**正面（Front Face）**，顺时针为背面。图 2-2 中：

- `T0` 索引 `(0, 1, 2)`：左下 → 右下 → 右上，逆时针（正面）；
- `T1` 索引 `(2, 3, 0)`：右上 → 左上 → 左下，也是逆时针（正面）。

如果后续开启了背面剔除 `glEnable(GL_CULL_FACE)`，而你手滑把 `T1` 写成了 `(0, 3, 2)`，那么矩形的左上那一半就会当场隐形，只剩下一个孤零零的直角三角形！调试期可以先 `glDisable(GL_CULL_FACE)` 判断是不是绕序反了；确认绕序正确后再打开剔除。

## 完整可编译 C++ 程序：索引复用渐变矩形

下面的完整 `main.cpp` 将内联一段极简 GLSL 330 core 着色器（下一章会详讲 GLSL 与封装类），使用交错结构 `Vertex`（位置 + RGB 颜色，共 24 字节/顶点）、VAO、VBO 和 EBO 绘制一个彩虹渐变的居中矩形，同时支持按 `W` 键切换**线框模式（`GL_LINE`）与填充模式（`GL_FILL`）**，方便你亲眼看见矩形内部共享的对角线。

```cpp
#include <glad/glad.h>
#include <GLFW/glfw3.h>

#include <cstddef>   // offsetof
#include <cstdint>   // uint32_t
#include <iostream>

namespace {

constexpr int kWinWidth  = 800;
constexpr int kWinHeight = 600;

// 交错顶点布局：pos (0..11) + color (12..23)，共 24 字节
struct Vertex {
    float pos[3];
    float color[3];
};

static_assert(sizeof(Vertex) == 24, "Vertex must be 24 bytes");
static_assert(offsetof(Vertex, color) == 12, "color offset must be 12");

const char* kVertexShaderSrc = R"glsl(
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec3 aColor;

out vec3 vColor;

void main() {
    gl_Position = vec4(aPos, 1.0);
    vColor = aColor;
}
)glsl";

const char* kFragmentShaderSrc = R"glsl(
#version 330 core
in vec3 vColor;
out vec4 FragColor;

void main() {
    FragColor = vec4(vColor, 1.0);
}
)glsl";

GLuint compileShader(GLenum type, const char* src) {
    GLuint id = glCreateShader(type);
    glShaderSource(id, 1, &src, nullptr);
    glCompileShader(id);

    GLint ok = GL_FALSE;
    glGetShaderiv(id, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        char log[1024];
        glGetShaderInfoLog(id, sizeof(log), nullptr, log);
        std::cerr << "[Shader Compile Error] " << log << '\n';
    }
    return id;
}

GLuint createProgram(const char* vsSrc, const char* fsSrc) {
    GLuint vs = compileShader(GL_VERTEX_SHADER, vsSrc);
    GLuint fs = compileShader(GL_FRAGMENT_SHADER, fsSrc);
    GLuint prog = glCreateProgram();
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    glLinkProgram(prog);

    GLint ok = GL_FALSE;
    glGetProgramiv(prog, GL_LINK_STATUS, &ok);
    if (!ok) {
        char log[1024];
        glGetProgramInfoLog(prog, sizeof(log), nullptr, log);
        std::cerr << "[Program Link Error] " << log << '\n';
    }
    glDeleteShader(vs);
    glDeleteShader(fs);
    return prog;
}

void framebufferSizeCallback(GLFWwindow* /*w*/, int width, int height) {
    glViewport(0, 0, width, height);
}

void APIENTRY glDebugOutput(GLenum /*src*/, GLenum /*type*/, unsigned int id,
                            GLenum severity, GLsizei /*len*/, const char* msg,
                            const void* /*user*/) {
    if (severity == GL_DEBUG_SEVERITY_NOTIFICATION) return;
    std::cerr << "[GL Debug][id=" << id << "] " << msg << '\n';
}

// 兼容兜底：每帧结束时检查是否遗留了错误码
void pollGlErrors(const char* tag) {
    GLenum err = GL_NO_ERROR;
    while ((err = glGetError()) != GL_NO_ERROR) {
        std::cerr << "[glGetError][" << tag << "] code=0x"
                  << std::hex << err << std::dec << '\n';
    }
}

} // namespace

int main() {
    if (!glfwInit()) return -1;

#ifdef __APPLE__
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 4);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 1);
    glfwWindowHint(GLFW_OPENGL_FORWARD_COMPAT, GL_TRUE);
#else
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 4);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_DEBUG_CONTEXT, GL_TRUE);
#endif
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);

    GLFWwindow* window = glfwCreateWindow(
        kWinWidth, kWinHeight, "OpenGL 02 - VAO/VBO/EBO Quad (Press W: Wireframe)", nullptr, nullptr);
    if (!window) {
        glfwTerminate();
        return -1;
    }

    glfwMakeContextCurrent(window);
    if (!gladLoadGLLoader(reinterpret_cast<GLADloadproc>(glfwGetProcAddress))) {
        glfwDestroyWindow(window);
        glfwTerminate();
        return -1;
    }
    glfwSwapInterval(1);

    GLint flags = 0;
    glGetIntegerv(GL_CONTEXT_FLAGS, &flags);
    if (flags & GL_CONTEXT_FLAG_DEBUG_BIT) {
        glEnable(GL_DEBUG_OUTPUT);
        glEnable(GL_DEBUG_OUTPUT_SYNCHRONOUS);
        glDebugMessageCallback(glDebugOutput, nullptr);
    }

    int fbW = 0, fbH = 0;
    glfwGetFramebufferSize(window, &fbW, &fbH);
    glViewport(0, 0, fbW, fbH);
    glfwSetFramebufferSizeCallback(window, framebufferSizeCallback);

    GLuint program = createProgram(kVertexShaderSrc, kFragmentShaderSrc);

    // 4 个唯一顶点（NDC 范围 [-0.6, 0.6]，逆时针顺序：左下->右下->右上->左上）
    const Vertex vertices[4] = {
        { { -0.6f, -0.6f, 0.0f }, { 0.95f, 0.30f, 0.36f } }, // v0 珊瑚红
        { {  0.6f, -0.6f, 0.0f }, { 0.24f, 0.62f, 0.96f } }, // v1 天蓝
        { {  0.6f,  0.6f, 0.0f }, { 0.22f, 0.85f, 0.56f } }, // v2 翠绿
        { { -0.6f,  0.6f, 0.0f }, { 0.98f, 0.78f, 0.24f } }, // v3 琥珀黄
    };

    // EBO 索引：两个三角形均为 CCW 正面绕序，共享 v0 与 v2
    const uint32_t indices[6] = {
        0, 1, 2,
        2, 3, 0,
    };

    std::cout << "sizeof(Vertex) = " << sizeof(Vertex)
              << ", offset(pos) = " << offsetof(Vertex, pos)
              << ", offset(color) = " << offsetof(Vertex, color) << '\n';
    std::cout << "VBO bytes = " << sizeof(vertices)
              << ", EBO bytes = " << sizeof(indices)
              << ", total = " << (sizeof(vertices) + sizeof(indices)) << " bytes\n";

    // 1. 生成并绑定 VAO（此后 EBO 绑定和顶点属性指针都会被它记录）
    GLuint vao = 0, vbo = 0, ebo = 0;
    glGenVertexArrays(1, &vao);
    glGenBuffers(1, &vbo);
    glGenBuffers(1, &ebo);

    glBindVertexArray(vao);

    // 2. 上传顶点数据到 VBO
    glBindBuffer(GL_ARRAY_BUFFER, vbo);
    glBufferData(GL_ARRAY_BUFFER, sizeof(vertices), vertices, GL_STATIC_DRAW);

    // 3. 上传索引数据到 EBO（此时 VAO 正处于绑定态，故 EBO 引用被记入 VAO）
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER, sizeof(indices), indices, GL_STATIC_DRAW);

    // 4. 配置顶点属性 0：pos (3 floats, stride=24, offset=0)
    glVertexAttribPointer(
        0, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex),
        reinterpret_cast<const void*>(offsetof(Vertex, pos)));
    glEnableVertexAttribArray(0);

    // 5. 配置顶点属性 1：color (3 floats, stride=24, offset=12)
    glVertexAttribPointer(
        1, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex),
        reinterpret_cast<const void*>(offsetof(Vertex, color)));
    glEnableVertexAttribArray(1);

    // 安全解绑顺序：GL_ARRAY_BUFFER 随时可解；必须先解绑 VAO，绝不可在 VAO 活跃时解绑 EBO！
    glBindBuffer(GL_ARRAY_BUFFER, 0);
    glBindVertexArray(0);

    pollGlErrors("setup");

    // 开启背面剔除，顺便验证 CCW 绕序是否正确
    glEnable(GL_CULL_FACE);
    glCullFace(GL_BACK);
    glFrontFace(GL_CCW);

    bool wireframe = false;
    bool prevW = false;

    while (!glfwWindowShouldClose(window)) {
        if (glfwGetKey(window, GLFW_KEY_ESCAPE) == GLFW_PRESS) {
            glfwSetWindowShouldClose(window, GLFW_TRUE);
        }

        const bool wDown = (glfwGetKey(window, GLFW_KEY_W) == GLFW_PRESS);
        if (wDown && !prevW) {
            wireframe = !wireframe;
            glPolygonMode(GL_FRONT_AND_BACK, wireframe ? GL_LINE : GL_FILL);
            std::cout << "Polygon mode -> " << (wireframe ? "WIREFRAME" : "FILL") << '\n';
        }
        prevW = wDown;

        glClearColor(0.09f, 0.11f, 0.15f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT);

        glUseProgram(program);
        glBindVertexArray(vao);
        // 最后一个参数是 EBO 内的字节偏移，而非 CPU 指针
        glDrawElements(GL_TRIANGLES, 6, GL_UNSIGNED_INT, nullptr);
        pollGlErrors("draw");

        glfwSwapBuffers(window);
        glfwPollEvents();
    }

    glDeleteVertexArrays(1, &vao);
    glDeleteBuffers(1, &vbo);
    glDeleteBuffers(1, &ebo);
    glDeleteProgram(program);

    glfwDestroyWindow(window);
    glfwTerminate();
    return 0;
}
```

编译运行后，窗口中央会出现一个平滑彩虹渐变的矩形，终端打印：

```text
sizeof(Vertex) = 24, offset(pos) = 0, offset(color) = 12
VBO bytes = 96, EBO bytes = 24, total = 120 bytes
Polygon mode -> WIREFRAME
Polygon mode -> FILL
```

按 `W` 键切换至线框模式时，你会清楚地看到从左下角 `v0` 斜向右上角 `v2` 的那条公共斜边，直观证实了 6 个索引确实只靠 4 个顶点装配出了 2 个三角形。顺便留意：`glPolygonMode(GL_FRONT_AND_BACK, GL_LINE)` 在桌面 Core Profile 中可用，但 OpenGL ES / WebGL 并不支持它。

### 用 RenderDoc 看 Mesh 与状态

这个程序非常适合做第一次 RenderDoc 练习：抓一帧后，在 Event Browser 里选中 `glDrawElements`，然后在不同面板交叉验证：

- **API Inspector**：当前绑定的 VAO、EBO、program、`GL_CULL_FACE` 状态、`glPolygonMode` 状态；`glDrawElements` 的 `count=6`、`type=GL_UNSIGNED_INT`、`indices` 偏移为 0。
- **Mesh Viewer**：应看到 4 个顶点、6 个索引、2 个三角形；Vertex Input 里 `aPos` 与 `aColor` 都有值；如果 `aColor` 恒为 0，说明属性数组没启用或 offset 错了。
- **Pipeline State**：VS 输出 `vColor` 是否随顶点变化；若想验证绕序，可对比 `glCullFace` 与 `glFrontFace` 状态，或在代码里临时 `glDisable(GL_CULL_FACE)` 再抓一帧。
- **Texture Viewer**：当前 render target 应该是 800×600 的 backbuffer，中央有渐变矩形；如果这里全黑但 Mesh Viewer 有数据，问题多半在 viewport、清屏或绘制状态。

> [!TIP]
> 如果 Mesh Viewer 里只有 3 个顶点或索引数不对，先回去看 `glDrawElements` 的 `count` 与 `glBufferData` 的 `size`；如果顶点位置正确但颜色全黑，优先查 `glEnableVertexAttribArray(1)` 和 `offset`。RenderDoc 的 Mesh Viewer 比盯着屏幕猜快得多。

## 面试高频与速查

**Q：VAO、VBO、EBO 各存什么？为什么 Core Profile 必须绑定 VAO？** A：VBO 存顶点原始字节，EBO 存索引原始字节，VAO 存“属性怎么从 VBO 读”的元数据（每个属性槽的 VBO 源、分量数、类型、归一化、stride、offset）以及 EBO 槽位。Core Profile 移除了默认 VAO 的兼容行为，绘制时必须有一个非零 VAO 处于绑定态，否则 `glDrawElements` 报 `GL_INVALID_OPERATION`。

**Q：为什么 `glVertexAttribPointer` 后可以解绑 `GL_ARRAY_BUFFER`，却不能解绑 `GL_ELEMENT_ARRAY_BUFFER`？** A：`glVertexAttribPointer` 在调用瞬间把当前 `GL_ARRAY_BUFFER` 的句柄快照进 VAO 的属性槽，之后解绑全局 `GL_ARRAY_BUFFER` 不影响已记录的源；而 `GL_ELEMENT_ARRAY_BUFFER` 的绑定直接存在当前 VAO 里，在 VAO 活跃时解绑它会把 VAO 的 EBO 槽清成 0，后续 `glDrawElements` 就没有索引可读。

**Q：`glDrawArrays` 和 `glDrawElements` 怎么选？EBO 到底省了什么？** A：`drawArrays` 按顺序读顶点，适合独立顶点或顶点本来就唯一的情况；`drawElements` 通过索引复用顶点，省显存、省上传，还能让顶点后缓存复用变换结果，避免共享顶点重复跑顶点着色器。大型网格优先索引；简单全屏 quad 用 4 顶点 6 索引也比 6 顶点更省。

**Q：AoS 和 SoA 怎么选？** A：AoS（交错）把同一顶点所有属性放一起，适合大多数前向渲染，读取局部性好；SoA（分离）把位置、颜色、UV 分成独立 VBO，适合只读部分属性的 Pass（如阴影/深度只读位置），能减少缓存里的无效字节。不要盲目二选一，按 Pass 的访问模式决定；也可以位置单独一个 VBO，其余属性交错。

**Q：`stride`/`offset` 怎么算？为什么推荐 `sizeof` 与 `offsetof`？** A：`stride` 是相邻两个同属性之间相隔的字节数，通常等于 `sizeof(Vertex)`；`offset` 是字段相对结构体起始的字节偏移。编译器可能插入 padding（尤其混有 `uint8_t`/`double` 时），手算易错；用 `sizeof`、`offsetof` 并配 `static_assert` 把布局锁死，升级结构体时编译期就能发现错位。

**Q：整型属性为什么不能用 `glVertexAttribPointer`？** A：`glVertexAttribPointer` 面向浮点属性（会做归一化或数值转换），整型数据（骨骼索引、材质 ID）应使用 `glVertexAttribIPointer`，shader 里用 `ivec*`/`uvec*`；否则读到的值可能被转成浮点甚至被归一化，表现为骨骼权重错乱或 ID 全变 0。

**Q：索引缓冲用 `uint16_t` 还是 `uint32_t`？`glDrawElements` 的参数怎么配？** A：`uint16_t` 最多 65,535 个唯一顶点，省一半索引带宽；超过就必须 `uint32_t`。`type` 必须与索引实际类型精确对应（`GL_UNSIGNED_SHORT` / `GL_UNSIGNED_INT`），`count` 是索引个数而不是顶点数，最后一个参数是 EBO 内的字节偏移（从 0 开始画就传 `nullptr`）。

**Q：矩形只显示一半，或移动后出现奇怪三角形，怎么查？** A：先看绕序与 `GL_CULL_FACE`：临时关闭背面剔除，若两个三角形都出现，说明另一个是 CW 被剔除了；检查索引顺序是否为 CCW。若顶点位置错乱，检查 `stride` 是否误填成“整个数组大小”、`offset` 是否漏乘 `sizeof(float)`、`glVertexAttribPointer` 的分量数是否与 shader 的 `vec*` 匹配。

**Q：黑屏排查顺序是什么？RenderDoc 看哪里？** A：上下文/GLAD → VAO 是否为 0 且绑定 → 属性是否 `glEnableVertexAttribArray` → VBO/EBO 是否上传且解绑顺序正确 → shader 编译链接日志 → 绕序/剔除 → `glDrawElements` 的 count/type/offset。RenderDoc 里先看 Event Browser 有没有 draw，再看 API Inspector 的绑定与 draw 参数，最后用 Mesh Viewer 看顶点/索引和 VS 输入。

**Q：为什么顶点“被重复着色”是性能问题？** A：顶点着色器每个顶点执行一次；没有索引时，共享顶点会被重复送进顶点着色器，且重复数据占带宽。索引 + 合理的三角形顺序能让顶点后缓存命中，减少变换计算；`meshoptimizer` 等库就是通过重排索引和压缩顶点来提升缓存命中与降低带宽。

**一句话记住：**

- VBO 存字节、EBO 存索引、VAO 存“怎么读”；VAO 不存顶点数据。
- `glVertexAttribPointer` 那一刻的 VBO 被快照；EBO 槽位实时存在 VAO 里，VAO 活跃时绝不能解绑 EBO。
- `stride` 用 `sizeof(Vertex)`，`offset` 用 `offsetof`，再配 `static_assert`，别手算。
- 黑屏先查 VAO/EBO/属性开关，再看绕序与 draw 参数，最后才怀疑矩阵。
- 多边形越密，越要靠索引复用和顶点缓存；`drawElements` 是默认选择。

## 常见坑与失效场景（含黑屏排查清单）

当你把首个三角形或矩形跑出来却只看见一片底色时，请按这张表从上到下逐项勾选，95% 的黑屏问题都能在一分钟内定位：

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 彻底黑屏，调试回调报 `GL_INVALID_OPERATION` | Core Profile 下未绑定非零 VAO 就直接调用 `glDrawArrays` / `glDrawElements` | 在初始化和渲染前确认 `vao != 0` 且已执行 `glBindVertexArray(vao)` |
| 彻底黑屏，`glDrawElements` 无报错或崩溃 | 在 VAO 仍然绑定期间执行了 `glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0)`，清零了 VAO 内部 EBO 槽位 | 删除解绑 EBO 的代码，或严格放在 `glBindVertexArray(0)` **之后** |
| 只显示出一半三角形，或随顶点位置错乱飞散 | `stride` 错填为字节总长度而非单顶点字节数，或 `offset` 忘记乘 `sizeof(float)` | 统一改用 `sizeof(Vertex)` 与 `offsetof(Vertex, member)`，并核对分量数 `3` vs `2` |
| 画面纯黑（即使顶点坐标正确） | 忘记调用 `glEnableVertexAttribArray(location)`，着色器默认读到 `(0, 0, 0, 1)`，三角形退化为面积为 0 的一点 | 为每一个启用的 `layout (location = k)` 分别调用 `glEnableVertexAttribArray(k)` |
| 只看到矩形的半个三角形，另半个凭空消失 | 开启 `GL_CULL_FACE` 后，某三角形索引写成顺时针（CW）被当成背面剔除了 | 用右手定则检查顶点顺序；调试期可先关闭 `glDisable(GL_CULL_FACE)` 判断是否绕序反了 |
| `glDrawElements` 画出奇怪条带或越界 | 索引数组是 `uint16_t` 却传了 `GL_UNSIGNED_INT`（或反之），或 `count` 填成了顶点数而非索引数 | 类型枚举必须精确对应：`GL_UNSIGNED_BYTE` / `GL_UNSIGNED_SHORT` / `GL_UNSIGNED_INT`；`count` 填索引个数 |
| `glDrawElements` 最后一个参数传成 `&indices[0]` 或 `indices.data()` | 把“EBO 内字节偏移”误当成了 CPU 指针；驱动会把它当偏移量解释，导致错位或越界 | 从索引 0 开始画传 `nullptr`；从第 k 个索引开始画传 `reinterpret_cast<const void*>(k * sizeof(uint32_t))` |
| `glBufferData` 报大小异常或模型只画出几个点 | 把动态参数 `std::vector<Vertex>& vec` 写成了 `sizeof(vec)`（只有 24 字节头结构！） | `std::vector` 上传必须用 `vec.size() * sizeof(Vertex)` 和 `vec.data()` |
| 顶点属性 `location` 与 shader 对不上，颜色/位置串位 | C++ 里用 `glVertexAttribPointer(0, ...)` 配位置、shader 里却把 `aColor` 写在 `location = 0` | 统一用 `layout (location = k)` 显式编号，C++ 端与 shader 端一一对照；必要时启动时校验 `glGetAttribLocation` |
| 属性读取到奇怪数值（骨骼索引当成 0、UV 被归一化） | 整型属性用了 `glVertexAttribPointer` 或归一化标志填错 | 整型用 `glVertexAttribIPointer`；需要 `[0,1]` 归一化时明确设 `GL_TRUE` 并确认 shader 侧类型 |
| 程序在某些机器上黑屏，换机器正常 | 显存/驱动对缓冲大小或 VAO 状态处理差异，或请求了不支持的版本 | 先用 `glGetString`/`glGetError`/调试回调确认环境错误，再检查 `glBufferData` 的 size 是否与 `count` 匹配 |

> [!WARNING]
> 最隐蔽的 bug 往往是 **`sizeof(vec)`** 和 **忘记在 `glVertexAttribPointer` 的整数偏移上乘 `sizeof(float)`**。在 C++ 封装中养成使用 `std::span<const Vertex>` 或显式 `size_bytes()` 辅助函数的习惯，能从根源上消灭这类错误。

### 排错命令与定位步骤

**第 1 步：先看程序自己打印的布局与状态。** 本章程序启动时会打印 `sizeof(Vertex)` 与两个 offset，先核对它们是否与表一致。再在初始化末尾加一段状态快照，确认 VAO/EBO/Program 真的绑定过、且没有残留错误码：

```cpp
// 在初始化完成后、进入主循环前插入：先绑回 VAO、绑定 program，再打印关键状态
glBindVertexArray(vao);
glUseProgram(program);
GLint vaoId = 0, eboId = 0, programId = 0;
glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &vaoId);
glGetIntegerv(GL_ELEMENT_ARRAY_BUFFER_BINDING, &eboId); // 查询的是当前 VAO 的 EBO 槽
glGetIntegerv(GL_CURRENT_PROGRAM, &programId);
std::cout << "vao=" << vaoId << " ebo=" << eboId
          << " program=" << programId << '\n';
pollGlErrors("state-dump");
```

注意：查询 `GL_ELEMENT_ARRAY_BUFFER_BINDING` 时，要先 `glBindVertexArray(vao)` 才能看到该 VAO 的 EBO；如果 `eboId` 输出 0，说明该 VAO 的 EBO 槽被清空了（常见于在 VAO 活跃时执行 `glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0)`）。预期 `vao` 与 `ebo` 都非 0，`program` 非 0，且没有 `glGetError` 输出。

**第 2 步：用调试回调抓“哪一步开始报错”。** 本章已开启 KHR_debug 回调；如果只看到黑屏，可在初始化各阶段后临时 `pollGlErrors`（每步换个 tag），快速把错误缩到某一次绑定/上传/属性配置。也可以故意把 `glEnableVertexAttribArray(1)` 注释掉，观察画面变为纯黑矩形但几何仍在——这是“属性未启用”的典型表现，而不是 EBO 或 VAO 坏了。

**第 3 步：用 RenderDoc 看 Mesh 与 draw 参数。** 抓帧 → Event Browser 选 `glDrawElements` → API Inspector 确认 `count=6`、`type=GL_UNSIGNED_INT`、VAO/EBO 绑定 → Mesh Viewer 确认 4 顶点 6 索引 2 三角形 → VS Input 看 `aPos`/`aColor` 是否有值。若 Mesh Viewer 显示 2 个三角形但屏幕上只有半个，检查 `GL_CULL_FACE` 与绕序；若 Mesh Viewer 里没有顶点数据，先查 `glBufferData` 大小与 `glVertexAttribPointer` 的 stride/offset。

**第 4 步：对照法隔离问题。** 依次做三个临时实验，每次只改一处并抓帧/看输出：① `glDisable(GL_CULL_FACE)` 看是否两半都出现（绕序问题）；② 把 fragment shader 临时改成 `FragColor = vec4(1.0, 0.0, 1.0, 1.0);` 看几何形状是否正常（颜色/属性问题）；③ 关掉 `glPolygonMode` 的线框切换，确认不是线框模式导致“只看到边”。这三个实验能快速区分“几何没进来”“被剔除”“颜色不对”“绘制状态不对”。

**第 5 步：核对外部状态。** 若以上都正常，检查 `glGetString(GL_RENDERER)` 是否跑在预期 GPU、窗口是否被最小化/遮挡、viewport 是否被高 DPI 回调覆盖成 0 尺寸（例如窗口最小化时 `fbWidth`/`fbHeight` 为 0，`glViewport(0,0,0,0)` 会导致什么都不画；恢复窗口时回调应重新设置）。在 `framebufferSizeCallback` 里打印宽高，确认不是 0。

### 工程实践建议

- **把“缓冲 + VAO + 属性配置”封装成一个 `Mesh`/`VertexArray` 小类**：构造时建 VAO/VBO/EBO、上传、配属性并解绑；析构时释放。绘制只做 `glBindVertexArray(vao); glDrawElements(...)`，减少状态泄漏。
- **VAO 尽量不可变**：初始化时配置好，渲染循环里只绑定与绘制；不要在热路径反复 `glVertexAttribPointer` 改布局。确实要改时，先绑定 VAO 再改，并明确知道改的是哪个 VAO。
- **用 `static_assert` + `offsetof` 锁布局**：结构体字段顺序一变，编译期就报错；比运行期黑屏便宜得多。
- **统一索引类型并用 `using Index = uint32_t`**：网格加载器返回 `uint16_t` 时，要么全链路用 16 位，要么在入口转成 32 位并同步改 `glDrawElements` 的 `type`。
- **每个 Pass 显式设置所需状态**：剔除、深度、混合、viewport 在 Pass 开始处设置，别依赖上一个 Pass 的遗留状态；状态机“记忆性”既是便利也是 bug 来源。
- **调试顺序固定**：先 `glGetError`/KHR_debug，再 RenderDoc 看绑定与 Mesh，最后才怀疑矩阵和 shader 数学；把“黑屏检查表”贴在工位上，比反复重编译快。

## 实战小任务：用 Python 复算顶点布局，再用 RenderDoc 验证 4 顶点 6 索引

**目标**（15–30 分钟）：用 Python 独立算出 `struct Vertex` 的大小与字段偏移，与 C++ 输出对上；在程序里制造一个“属性未启用”的黑屏变体；用 RenderDoc 的 Mesh Viewer 确认顶点、索引与 VS 输入。

**步骤 1：用 Python 复算布局。** 新建 `layout_check.py`，用 `ctypes.Structure` 让 Python 按与 C 相同的对齐规则计算偏移：

```python
# layout_check.py — 复算 Vertex 的字节布局与缓冲大小，和 C++ 的 sizeof/offsetof 对照
import ctypes

class Vertex(ctypes.Structure):
    _fields_ = [
        ("pos", ctypes.c_float * 3),     # 3 个 float = 12 字节
        ("color", ctypes.c_float * 3),   # 3 个 float = 12 字节
    ]

print("sizeof(Vertex) =", ctypes.sizeof(Vertex))
for name, _ in Vertex._fields_:
    print(f"offset({name}) =", getattr(Vertex, name).offset)

vbo_bytes = ctypes.sizeof(Vertex) * 4   # 4 个唯一顶点
ebo_bytes = 6 * 4                       # 6 个 uint32_t 索引
print("VBO bytes =", vbo_bytes)
print("EBO bytes =", ebo_bytes)
print("total bytes =", vbo_bytes + ebo_bytes)
```

预期输出（应与 C++ 程序打印的 `sizeof/offset` 完全一致）：

```text
sizeof(Vertex) = 24
offset(pos) = 0
offset(color) = 12
VBO bytes = 96
EBO bytes = 24
total bytes = 120
```

**步骤 2：制造“属性未启用”的黑屏变体。** 把 `glEnableVertexAttribArray(1);` 这一行临时注释掉，重新构建运行：

```bash
cmake --build build -j
# 可执行文件名与你 CMake 里的 target 保持一致；这里假设 target 名为 opengl_02_vao_vbo_triangle
./build/opengl_02_vao_vbo_triangle
```

预期：窗口里仍然能看到矩形的轮廓（几何位置正常），但颜色变成黑色/只剩背景色；终端没有 shader 编译错误。解释：属性数组未启用时，`aColor` 读到默认值 `(0, 0, 0, 1)`，位置属性仍然工作。验证完恢复该行。

**步骤 3：用 RenderDoc 验证。** 用 RenderDoc 启动程序并抓一帧，选中 `glDrawElements`，逐项记录：① Mesh Viewer 的顶点数、索引数、三角形数；② VS Input 中 `aPos` 与 `aColor` 是否都有数据；③ 在步骤 2 的“未启用 color”版本里，`aColor` 是否全为 0；④ API Inspector 里 `GL_CULL_FACE` 是否开启、`glPolygonMode` 当前状态。再按 `W` 切到线框抓一帧，确认 `glPolygonMode` 变成 `GL_LINE`。

**预期输出**：Python 打印的 24/0/12/96/24/120 与 C++ 输出一致；步骤 2 出现“黑色矩形”现象；RenderDoc 中 4 顶点、6 索引、2 三角形，颜色属性在恢复后恢复正常。

**验收标准**：能手算并解释 `offset(color)=12` 的来源；能说清“没启用属性”和“EBO 被解绑”的黑屏表现差异（后者通常整个几何都没有/报错）；能在 RenderDoc 里定位 `glDrawElements` 并读出 count 与索引类型。

**可选扩展**：把 `Vertex` 改成带 `uint8_t boneIds[4]` 的 `SkinnedVertex`，用 Python 复算偏移与总大小（提示：注意对齐与尾部填充，答案见练习 1）；再用 RenderDoc 检查 `glVertexAttribIPointer` 绑定后的 VS Input 整型值是否保持原样。

## 本章小结

- **数据路径**：静态顶点应一次性上传 VRAM 并常驻，避免每帧走 PCIe 重传；`usage` 只是提示，实际性能要用 RenderDoc/计时验证。
- **绑定语义**：VAO 只存元数据；`glVertexAttribPointer` 快照当前 `GL_ARRAY_BUFFER`，而 EBO 槽位实时存在 VAO 中。记住“先解绑 VAO，再考虑 EBO”。
- **布局**：`stride = sizeof(Vertex)`、`offset = offsetof(...)`，用 `static_assert` 锁死；整型属性走 `glVertexAttribIPointer`；AoS 适合全属性读取，SoA 适合只读位置的 Pass。
- **NDC 与像素**：视口把 `[-1,1]` 映射到窗口像素，原点在左下角；光栅化以 `(i+0.5, j+0.5)` 为中心采样，并用边函数/左上规则判定覆盖；边函数值与面积比就是重心坐标。
- **索引与绕序**：EBO 省显存并提升顶点缓存命中；OpenGL 默认 CCW 为正面，绕序写反会被背面剔除；`glDrawElements` 的 `count` 是索引数、`type` 必须与索引类型一致。
- **遇到问题查哪里**：黑屏先查本表与“排错命令与定位步骤”；属性/布局问题回“交错数组内存布局”；PSO/渲染调试用 RenderDoc 的 API Inspector + Mesh Viewer。下一章把顶点属性送进 GLSL，讲清插值、UBO 与热重载。

## 动手练习与思考题

1. **字节偏移与缓存行分析**：一个带骨骼蒙皮的顶点结构体定义如下（假设无 `#pragma pack`，默认自然对齐）：

```cpp
struct SkinnedVertex {
    float    pos[3];      // 位置
    uint8_t  boneIds[4];  // 4 个骨骼索引
    float    weights[4];  // 4 个骨骼权重
    uint16_t uv[2];       // 量化为半精度/定点的 UV
};
```

请手算每个字段的字节偏移、`sizeof(SkinnedVertex)` 总大小（含尾部填充字节），并写出这 4 个属性对应的 OpenGL 绑定调用（特别注意 `boneIds` 与 `uv` 若按整数读取应选什么 API）。

<details>
<summary>参考答案与解题思路</summary>

按 C/C++ 默认自然对齐规则（结构体对齐系数等于最大标量成员对齐系数，即 `alignof(float) = 4`）：

- `pos[3]`：偏移 `[0, 12)`，占 12 字节。
- `boneIds[4]`：偏移 `[12, 16)`，占 4 字节（恰好 4 字节对齐，无填充）。
- `weights[4]`：偏移 `[16, 32)`，占 16 字节。
- `uv[2]`：偏移 `[32, 36)`，占 4 字节。
- 结构体总大小为 **36 字节**（已是 4 的整数倍，尾部填充 0 字节）。

对应属性配置：

```cpp
constexpr GLsizei S = sizeof(SkinnedVertex); // 36
// location 0: pos (vec3)
glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, S, reinterpret_cast<const void*>(offsetof(SkinnedVertex, pos)));
glEnableVertexAttribArray(0);
// location 1: boneIds (uvec4) —— 整型必须用 IPointer!
glVertexAttribIPointer(1, 4, GL_UNSIGNED_BYTE, S, reinterpret_cast<const void*>(offsetof(SkinnedVertex, boneIds)));
glEnableVertexAttribArray(1);
// location 2: weights (vec4)
glVertexAttribPointer(2, 4, GL_FLOAT, GL_FALSE, S, reinterpret_cast<const void*>(offsetof(SkinnedVertex, weights)));
glEnableVertexAttribArray(2);
// location 3: uv (若作为 0..65535 归一化到 [0,1] 的 vec2，normalized 填 GL_TRUE!)
glVertexAttribPointer(3, 2, GL_UNSIGNED_SHORT, GL_TRUE, S, reinterpret_cast<const void*>(offsetof(SkinnedVertex, uv)));
glEnableVertexAttribArray(3);
```

使用 `GL_TRUE` 归一化 `uint16_t` UV，能把原本 8 字节的浮点 UV 压缩一半且保留 65536 级精度，这是工业界非常实用的顶点压缩技巧。`boneIds` 若要在 shader 里保持 0..255 的整数语义，就用 `GL_UNSIGNED_BYTE` + `glVertexAttribIPointer`，shader 里声明 `uvec4`；若想用归一化浮点，则用 `glVertexAttribPointer(..., GL_UNSIGNED_BYTE, GL_TRUE, ...)` 并声明 `vec4`，两者语义不同，别混用。

</details>

2. **大规模网格 EBO 节省率计算**：考虑一个 100×100 个方格组成的地形网格（即 101×101 个唯一顶点，共 20,000 个三角形）。每个顶点占 32 字节，索引使用 `uint32_t`（4 字节）。对比无 EBO（`glDrawArrays`）与有 EBO（`glDrawElements`）各自的总缓冲字节数，计算 EBO 的空间节省百分比。如果把索引换成 `uint16_t`（先验证是否溢出），又能再省多少？

<details>
<summary>参考答案与解题思路</summary>

- **无 EBO**：20,000 个三角形 × 3 顶点 = 60,000 个顶点，总字节数：

$$
60{,}000 \times 32 = 1{,}920{,}000 \ \text{B} \approx 1.831 \ \text{MiB}
$$

- **有 EBO（`uint32_t`）**：唯一顶点 $101 \times 101 = 10{,}201$ 个，索引数 60,000 个：

$$
10{,}201 \times 32 + 60{,}000 \times 4 = 326{,}432 + 240{,}000 = 566{,}432 \ \text{B} \approx 0.540 \ \text{MiB}
$$

空间节省百分比为：

$$
\frac{1{,}920{,}000 - 566{,}432}{1{,}920{,}000} \approx \mathbf{70.50\%}
$$

- **改用 `uint16_t`**：最大唯一顶点索引是 10,200，小于 65,535，**完全不会溢出**。索引缓冲减半为 120,000 B，总计仅 446,432 B（再节省 120,000 B，相比无 EBO 总计省下约 **76.75%**）。

实际收益还不止显存：索引复用让顶点后缓存有机会命中，顶点着色器执行的次数也从 60,000 降到最多 10,201。注意 `uint16_t` 方案要求 `glDrawElements` 的 `type` 改成 `GL_UNSIGNED_SHORT`，同时确认最大索引确实小于 65,535；地形超过 256×256 网格时就容易越界，需要 32 位索引。

</details>

3. **绕序与视口算例**：视口设为 `glViewport(100, 50, 600, 400)`，某个三角形的 NDC 顶点为 `A(-1, -1, 0)`、`B(1, -1, 0)`、`C(-1, 1, 0)`。请计算三点映射后的窗口像素坐标，并判断屏幕像素 `(250, 200)` 的中心是否在三角形内？该三角形在默认 `GL_CCW` 背面剔除下是否可见？

<details>
<summary>参考答案与解题思路</summary>

代入视口变换 $x_w = 100 + 300(x + 1)$，$y_w = 50 + 200(y + 1)$：

- $A(-1, -1) \to (100, 50)$
- $B(1, -1) \to (700, 50)$
- $C(-1, 1) \to (100, 450)$

检测像素 $(250, 200)$ 中心 $P = (250.5, 200.5)$：

- $E(A, B, P) = (700-100)(200.5-50) - 0 = 600 \times 150.5 = 90300 > 0$
- $E(B, C, P) = (100-700)(200.5-50) - (450-50)(250.5-700) = -90300 + 179800 = 89500 > 0$
- $E(C, A, P) = (100-100)(200.5-450) - (50-450)(250.5-100) = 0 + 60200 = 60200 > 0$

三者均为正，因此：

1. 该三角形为 **逆时针（CCW）正面**，在默认背面剔除下**完全可见**；
2. 像素 $(250, 200)$ 的中心点**严格位于三角形内部**。

补充：视口宽 600、高 400，映射后 A→(100,50)、B→(700,50)、C→(100,450)，原点在左下角，所以 y 向上增大；如果换成屏幕/图像坐标（原点左上角），y 要翻转，但 OpenGL 窗口坐标用左下角。该三角形覆盖的是左下角的直角区域；像素 (250,200) 在其内部，符合直觉。

</details>

4. **多缓冲与代码改造**：本章示例中只用了 1 个 VBO 存放交错数据。如果改成 **2 个独立 VBO**（`vboPos` 仅存 `float pos[12]`，`vboColor` 仅存 `float col[12]`），请写出绑定进同一个 `vao` 的代码片段，并思考这种 SoA 拆分方式在“仅需位置信息的阴影深度 Pass”里有什么优势。

<details>
<summary>参考答案与解题思路</summary>

只需在同一个 `vao` 绑定期间分别切换 `GL_ARRAY_BUFFER` 绑定并调用 `glVertexAttribPointer`，`vao` 会各自快照记录不同的源 VBO：

```cpp
glBindVertexArray(vao);

glBindBuffer(GL_ARRAY_BUFFER, vboPos);
glBufferData(GL_ARRAY_BUFFER, sizeof(positions), positions, GL_STATIC_DRAW);
glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), nullptr);
glEnableVertexAttribArray(0);

glBindBuffer(GL_ARRAY_BUFFER, vboColor);
glBufferData(GL_ARRAY_BUFFER, sizeof(colors), colors, GL_STATIC_DRAW);
glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), nullptr);
glEnableVertexAttribArray(1);

glBindBuffer(GL_ARRAY_BUFFER, 0);
glBindVertexArray(0);
```

在阴影贴图（Shadow Map）等只需渲染几何深度、完全不需要颜色/法线/UV 的 Pass 中，我们可以新建一个仅启用 `location 0` 并快照 `vboPos` 的轻量 `shadowVao`。此时 GPU 读取顶点缓存行时 **100% 的字节都是有效位置坐标**，不会顺带把无用的颜色和 UV 拉进 L1/L2 缓存，带宽利用率可提升 2~3 倍。

代价是：前向渲染 Pass 若同时需要位置与颜色，就要同时读两个 VBO，增加了访问流数量；如果两个缓冲更新频率不同（例如位置每帧变、颜色不变），拆开反而方便只更新 `vboPos`。因此 SoA 不是“更高级”，而是按 Pass 访问模式与更新频率做的权衡。

</details>
