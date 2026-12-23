---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 2
series_title: OpenGL
tags: [OpenGL, VAO, VBO, EBO, NDC, 光栅化]
title: OpenGL 02 · GPU 缓冲内存布局：VAO/VBO/EBO 与首个三角形
summary: 追踪顶点数据经 PCIe 上传显存的全路径，图解 VAO/VBO/EBO 绑定陷阱，手算交错数组 stride/offset 与视口变换，并用 EBO 绘制索引复用矩形。
---

## 本章目标与前置知识

在上一章中，我们建立了一个可以清屏呼吸的空窗口，但 GPU 的顶点着色器、光栅化和片段着色器依然处于闲置状态。想要画出哪怕最简单的一个三角形，必须先跨过 CPU 与 GPU 之间那道物理鸿沟——**把顶点字节流组织成 GPU 可高效吞吐的显存布局，并明确告诉顶点装配硬件“如何解读这段原始字节”**。

这一步正是 OpenGL 初学者踩坑最多的重灾区：几乎每个人都在写第一个三角形或第一个矩形时，面对过一片死寂的黑屏，分不清到底是 `VAO`、`VBO`、`EBO` 的解绑顺序写反了，还是 `stride` 与 `offset` 算错了几个字节。学完本章，你应当能够：

- 描述顶点数据从 **CPU RAM 经 PCIe 总线进入 GPU VRAM** 的数据流与带宽/延迟代价，解释为什么现代渲染必须批量缓冲而非逐帧零散提交。
- 准确画出 **VAO、VBO、EBO 与顶点属性槽位** 的真实状态绑定关系，解释为什么解绑 `GL_ARRAY_BUFFER` 安全，而过早解绑 `GL_ELEMENT_ARRAY_BUFFER` 会直接毁掉 VAO。
- 给定任意交错顶点数组（AoS）结构，手工算出 `stride`、各属性 `offset` 以及 GPU 缓存行效率，并对比结构体数组（AoS）与数组结构体（SoA）。
- 掌握 **NDC 规范化设备坐标到窗口屏幕像素** 的视口变换公式与半像素中心规则，手算具体顶点映射到哪些屏幕像素。
- 利用 **EBO 索引缓冲** 消除重复顶点，写出包含最小着色器、VAO/VBO/EBO 和完整调试校验的 C++ 程序绘制渐变三角形与矩形，并熟练排查黑屏问题。

**前置知识**：第 1 章的 OpenGL 状态机与同步调试回调、`sizeof` 与指针偏移、`std::size_t` 与 `reinterpret_cast<const void*>` 基础。

## 跨过 PCIe 鸿沟：CPU RAM 到 GPU VRAM 的上传路径

独立显卡拥有自己高速且物理隔离的板载显存（VRAM，如 GDDR6X 带宽常达 $500 \sim 1000\text{ GB/s}$），而你的 C++ 数组 `float vertices[]` 躺在主板内存（CPU RAM）中。两者之间通过 **PCIe 总线**相连——即使是 PCIe 4.0 x16，双向理论峰值也只有约 $31.5\text{ GB/s}$（单向），比高端显卡本地显存带宽慢了 **20~30 倍**，且单次跨总线提交还附带微秒级协议延迟。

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

让我们算一笔直观的性能账：假设一个场景包含 $100{,}000$ 个三角形（使用索引后约 $60{,}000$ 个顶点，每个顶点 $32$ 字节），总数据量为：

$$
60{,}000 \times 32\text{ B} = 1{,}920{,}000\text{ B} \approx 1.83\text{ MiB}
$$

- 如果每帧在 PCIe 4.0 x16（按实际有效吞吐约 $22\text{ GB/s}$ 估算）重新传输，在 144 FPS 下仅上传就耗费 $1.83\text{ MiB} \times 144 \approx 264\text{ MiB/s}$ 带宽，更糟糕的是还伴随着驱动层把用户态指针拷进暂存区（Staging Buffer）并等待同步栅栏的巨大 CPU 开销。
- 相反，使用 `GL_STATIC_DRAW` 一次性上传 VRAM 后，每帧 `glDrawElements` 只需要通过 PCIe 发一条数十字节的命令包，GPU 本地读 $1.83\text{ MiB}$ 在 $1\text{ TB/s}$ 显存带宽下理论耗时不到 $2\text{ }\mu\text{s}$。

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

> [!CAUTION]
> **黄金解绑口诀**：如果你习惯在初始化末尾解绑对象以防误操作，顺序必须是：**先解绑 VAO（`glBindVertexArray(0)`），最后（或根本不需要）解绑 EBO**。而 `GL_ARRAY_BUFFER` 在所有 `glVertexAttribPointer` 完成后的任意时刻解绑都完全安全。

## 交错数组内存布局：手算 `stride` 与 `offset`

假设一个顶点包含三维位置 `(x, y, z)`、RGB 颜色 `(r, g, b)` 以及二维纹理坐标 `(u, v)`，全部使用 32 位 `float`（4 字节）。组织这段数据有两种常见方式：

- **交错数组（AoS，Array of Structures）**：`[xyz rgb uv][xyz rgb uv]...`。同一顶点的所有属性紧挨着存放在连续内存中，GPU 读取某个顶点时几乎只需命中同一条缓存行（通常 32~128 字节），非常适合普通前向渲染。
- **分离数组（SoA，Structure of Arrays）**：`[xyz xyz ...][rgb rgb ...][uv uv ...]`。位置数据极度紧凑，在纯深度渲染 Pass（如阴影贴图只读 `xyz` 不读颜色和 UV）时可节省一半以上的显存读取带宽。

下面以交错数组 `struct Vertex` 为例，逐字节手算它的内存排布：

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

计算第 $i$ 个顶点（从 0 开始）的属性 `k` 的字节地址公式极其清晰：

$$
\text{Addr}(i, k) = \text{Base} + i \times \text{stride} + \text{offset}_k
$$

代入算例：第 2 个顶点（$i = 2$）的颜色分量 `color.g`（`color` 内部第 1 个 float，即再加 4 字节）位于：

$$
\text{Addr} = \text{Base} + 2 \times 32 + 12 + 4 = \text{Base} + 80\text{ 字节}
$$

在 C++ 中，**强烈建议使用 `sizeof(Vertex)` 和 `<cstddef>` 提供的 `offsetof(Vertex, field)`**，避免手算出错，尤其在结构体混入 `uint8_t` 或 `double` 引起编译器填充字节（Padding）时。同时留意 `glVertexAttribPointer` 的最后一个参数类型是 `const void*`（历史遗留），传入整数偏移必须写 `reinterpret_cast<const void*>(offsetof(Vertex, color))`。

> [!NOTE]
> 如果传入的属性是整型（如骨骼索引 `int boneIds[4]`），**千万不要用 `glVertexAttribPointer`**（它会自动把整数转成浮点或报错），而应使用 **`glVertexAttribIPointer`**（多了一个字母 `I`），着色器中对应的 `in` 变量也声明为 `ivec4` / `uvec4`。

## NDC 规范化设备坐标与视口变换算例

在尚未引入 3D 摄像机矩阵前，顶点着色器直接输出的 `gl_Position = vec4(x, y, z, 1.0)` 经过透视除法（除以 $w$，此处 $w = 1.0$）后，就落在了 **NDC（Normalized Device Coordinates，规范化设备坐标）** 空间。

OpenGL 的可见裁剪立方体规定为：

$$
x_{\text{ndc}} \in [-1, 1], \quad y_{\text{ndc}} \in [-1, 1], \quad z_{\text{ndc}} \in [-1, 1]
$$

任何超出 $[-1, 1]^3$ 的图元部分都会在光栅化前被硬件裁剪掉。紧接着，**视口变换（Viewport Transform）** 按照 `glViewport(x_0, y_0, W, H)` 和默认深度范围 `glDepthRange(n, f)`（默认 $n=0, f=1$），将 NDC 线性映射到屏幕窗口像素坐标：

$$
\begin{aligned}
x_w &= x_0 + \frac{W}{2}\left(x_{\text{ndc}} + 1\right) \\
y_w &= y_0 + \frac{H}{2}\left(y_{\text{ndc}} + 1\right) \\
z_w &= \frac{f - n}{2}\,z_{\text{ndc}} + \frac{f + n}{2}
\end{aligned}
$$

**注意 OpenGL 的屏幕原点在左下角**，$y$ 轴向上增长（这与图像文件格式 BMP/PNG 及网页 CSS 原点在左上角正好相反，下一章加载纹理时我们会专门处理这个翻转）。

来手算一个具体实例：假设窗口视口为 `glViewport(0, 0, 800, 600)`，三角形三个顶点在 NDC 中分别为：
- $V_0 = (-0.5, -0.5, 0.0)$
- $V_1 = (0.5, -0.5, 0.0)$
- $V_2 = (0.0, 0.5, 0.0)$

代入公式逐个计算窗口坐标：
- $V_0$：$x_w = 400 \times (-0.5 + 1) = 200$，$y_w = 300 \times (-0.5 + 1) = 150$，$z_w = 0.5$。
- $V_1$：$x_w = 400 \times (0.5 + 1) = 600$，$y_w = 300 \times (-0.5 + 1) = 150$，$z_w = 0.5$。
- $V_2$：$x_w = 400 \times (0.0 + 1) = 400$，$y_w = 300 \times (0.5 + 1) = 450$，$z_w = 0.5$。

再进一步，光栅化器如何判定整数像素格子 $(i, j)$ 是否被三角形覆盖？它检测的是该像素的**中心采样点** $P = (i + 0.5, j + 0.5)$ 是否落在三条有向边形成的半空间内。定义有向边函数（Edge Function，即二维叉积）：

$$
E(A, B, P) = (B_x - A_x)(P_y - A_y) - (B_y - A_y)(P_x - A_x)
$$

当三角形顶点按**逆时针（CCW，Counter-Clockwise）**排布时（本例 $V_0 \to V_1 \to V_2$ 恰为逆时针），如果 $E(V_0, V_1, P)$、$E(V_1, V_2, P)$、$E(V_2, V_0, P)$ 三者**同时非负**（对于恰巧压在共享边上的像素则采用“左上填充规则 Top-Left Rule”避免相邻三角形把边画两次），像素中心 $P$ 即被判定为位于三角形内部。

验证屏幕像素 $(400, 200)$ 的中心 $P = (400.5, 200.5)$：
- $E(V_0, V_1, P) = (600-200)(200.5-150) - (150-150)(400.5-200) = 400 \times 50.5 = 20200 > 0$
- $E(V_1, V_2, P) = (400-600)(200.5-150) - (450-150)(400.5-600) = -10100 + 59850 = 49750 > 0$
- $E(V_2, V_0, P) = (200-400)(200.5-450) - (150-450)(400.5-400) = 49900 + 150 = 50050 > 0$

三者全正，像素 $(400, 200)$ 被光栅化生成片段。更有意思的是，这三个值之和为 $20200 + 49750 + 50050 = 120000$，恰好等于三角形有向面积的两倍（底 $400 \times$ 高 $300$），它们的比值就是下一章要深究的**重心坐标**。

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

## EBO 索引复用与顶点绕序（Winding Order）

GPU 光栅化器只认三角形。绘制一个矩形需要拆成 2 个三角形，如果直接调用 `glDrawArrays`，就必须塞入 6 个顶点，其中对角线的两个顶点 `v0` 与 `v2` 被白白重复存了两次；而在一个封闭的 3D 球体或人物网格中，平均每个顶点会被 **6 个相邻三角形**共享！

引入 **EBO（Element Buffer Object，又称 IBO）** 后，我们只需在 VBO 中存一份唯一顶点，在 EBO 中存无符号整数索引数组 `{0, 1, 2, 2, 3, 0}`。好处不仅是省显存：现代 GPU 内部配有**顶点后缓存（Post-Transform Vertex Cache）**，只要刚变换过的顶点 `v0`、`v2` 还在缓存里，第二个三角形通过索引再次引用它们时就能**完全跳过顶点着色器的重复计算**。

在组织索引时，必须严格遵守统一的**绕序（Winding Order）**：OpenGL 默认将**逆时针（CCW）**定义为三角形的**正面（Front Face）**，顺时针为背面。图 2-2 中：
- `T0` 索引 `(0, 1, 2)`：左下 → 右下 → 右上，逆时针（正面）；
- `T1` 索引 `(2, 3, 0)`：右上 → 左上 → 左下，也是逆时针（正面）。

如果后续开启了背面剔除 `glEnable(GL_CULL_FACE)`，而你手滑把 `T1` 写成了 `(0, 3, 2)`，那么矩形的左上那一半就会当场隐形，只剩下一个孤零零的直角三角形！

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

## 常见坑与黑屏排查清单

当你把首个三角形或矩形跑出来却只看见一片底色时，请按这张表从上到下逐项勾选，95% 的黑屏问题都能在一分钟内定位：

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 彻底黑屏，调试回调报 `GL_INVALID_OPERATION` | Core Profile 下未绑定非零 VAO 就直接调用 `glDrawArrays` / `glDrawElements` | 在初始化和渲染前确认 `vao != 0` 且已执行 `glBindVertexArray(vao)` |
| 彻底黑屏，`glDrawElements` 无报错或崩溃 | 在 VAO 仍然绑定期间执行了 `glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0)`，清零了 VAO 内部 EBO 槽位 | 删除解绑 EBO 的代码，或严格放在 `glBindVertexArray(0)` **之后** |
| 只显示出一半三角形，或随顶点位置错乱飞散 | `stride` 错填为字节总长度而非单顶点字节数，或 `offset` 忘记乘 `sizeof(float)` | 统一改用 `sizeof(Vertex)` 与 `offsetof(Vertex, member)`，并核对分量数 `3` vs `2` |
| 画面纯黑（即使顶点坐标正确） | 忘记调用 `glEnableVertexAttribArray(location)`，着色器默认读到 `(0, 0, 0, 1)`，三角形退化为面积为 0 的一点 | 为每一个启用的 `layout (location = k)` 分别调用 `glEnableVertexAttribArray(k)` |
| 只看到矩形的半个三角形，另半个凭空消失 | 开启 `GL_CULL_FACE` 后，某三角形索引写成顺时针（CW）被当成背面剔除了 | 用右手定则检查顶点顺序；调试期可先关闭 `glDisable(GL_CULL_FACE)` 判断是否绕序反了 |
| `glDrawElements` 画出奇怪条带或越界 | 索引数组是 `uint16_t` 却传了 `GL_UNSIGNED_INT`（或反之），或 `count` 填成了顶点数而非索引数 | 类型枚举必须精确对应：`GL_UNSIGNED_BYTE` / `GL_UNSIGNED_SHORT` / `GL_UNSIGNED_INT`；`count` 填索引个数 |
| `glBufferData` 报大小异常或模型只画出几个点 | 把动态参数 `std::vector<Vertex>& vec` 写成了 `sizeof(vec)`（只有 24 字节头结构！） | `std::vector` 上传必须用 `vec.size() * sizeof(Vertex)` 和 `vec.data()` |

> [!WARNING]
> 最隐蔽的 bug 往往是**`sizeof(vec)`** 和 **忘记在 `glVertexAttribPointer` 的整数偏移上乘 `sizeof(float)`**。在 C++ 封装中养成使用 `std::span<const Vertex>` 或显式 `size_bytes()` 辅助函数的习惯，能从根源上消灭这类错误。

## 本章小结

- 独立显卡显存与主机内存隔着带宽低得多的 PCIe 总线，VBO 用批量上传（如 `GL_STATIC_DRAW`）把顶点常驻 VRAM，是现代渲染高吞吐的前提。
- **VAO 只存元数据不存顶点**：`glVertexAttribPointer` 把当前 `GL_ARRAY_BUFFER` **快照**记入属性槽；而 `GL_ELEMENT_ARRAY_BUFFER` 绑定直接**实时驻留**在当前 VAO 中，解绑顺序错误会直接导致黑屏。
- 交错数组（AoS）依靠 `stride = sizeof(Vertex)` 与 `offset = offsetof(...)` 实现紧凑缓存行访问；视口变换把 $[-1, 1]^3$ 的 NDC 映射到左下角为原点的像素空间，并以 $(i+0.5, j+0.5)$ 作为光栅化覆盖采样中心。
- EBO 索引复用既节省显存，又借助 GPU 顶点后缓存避免共享顶点重复运行顶点着色器，但需严格保证三角形绕序（CCW）一致。

下一章我们将正式拉开可编程着色的大幕：深入 **GLSL** 编译链接机制、重心插值与**透视校正插值**数学推导、**Uniform / UBO 与 `std140` 字节对齐规则**，并封装一个支持文件监听热重载的 RAII `Shader` 类。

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

使用 `GL_TRUE` 归一化 `uint16_t` UV，能把原本 8 字节的浮点 UV 压缩一半且保留 65536 级精度，这是工业界非常实用的顶点压缩技巧。

</details>

2. **大规模网格 EBO 节省率计算**：考虑一个 $100 \times 100$ 个方格组成的地形网格（即 $101 \times 101$ 个唯一顶点，共 $20{,}000$ 个三角形）。每个顶点占 $32$ 字节，索引使用 `uint32_t`（4 字节）。对比无 EBO（`glDrawArrays`）与有 EBO（`glDrawElements`）各自的总缓冲字节数，计算 EBO 的空间节省百分比。如果把索引换成 `uint16_t`（先验证是否溢出），又能再省多少？

<details>
<summary>参考答案与解题思路</summary>

- **无 EBO**：$20{,}000$ 个三角形 $\times 3$ 顶点 $= 60{,}000$ 个顶点，总字节数：

$$
60{,}000 \times 32 = 1{,}920{,}000\text{ B} \approx 1.831\text{ MiB}
$$

- **有 EBO（`uint32_t`）**：唯一顶点 $101 \times 101 = 10{,}201$ 个，索引数 $60{,}000$ 个：

$$
10{,}201 \times 32 + 60{,}000 \times 4 = 326{,}432 + 240{,}000 = 566{,}432\text{ B} \approx 0.540\text{ MiB}
$$

空间节省百分比为：

$$
\frac{1{,}920{,}000 - 566{,}432}{1{,}920{,}000} \approx \mathbf{70.50\%}
$$

- **改用 `uint16_t`**：最大唯一顶点索引是 $10{,}200 < 65{,}535$，**完全不会溢出**。索引缓冲减半为 $120{,}000$ B，总计仅 $446{,}432$ B（再节省 **120,000 B**，相比无 EBO 总计省下 **76.75%**）。

</details>

3. **绕序与视口算例**：视口设为 `glViewport(100, 50, 600, 400)`，某个三角形的 NDC 顶点为 $A(-1, -1, 0)$、$B(1, -1, 0)$、$C(-1, 1, 0)$。请计算三点映射后的窗口像素坐标，并判断屏幕像素 $(250, 200)$ 的中心是否在三角形内？该三角形在默认 `GL_CCW` 背面剔除下是否可见？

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

</details>
