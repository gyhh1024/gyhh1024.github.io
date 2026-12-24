---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 4
series_title: 计算机图形学
tags: [Z-Buffer, Mipmap, 纹理过滤]
title: 计算机图形学 04 · 深度缓冲、纹理映射与过滤
summary: 从可见性到纹理过滤：深度缓冲、Early-Z/Hi-Z、双线性、Mipmap、三线性、各向异性与 Cubemap 的工程落地；附闪烁与 Z-fighting 排错、可运行采样器、面试题与实战小任务。
---

## 本章目标与前置知识

上一章的光栅化器已经能把单个三角形无畸变地铺到屏幕网格上。真实三维场景还有两个绕不开的问题：**其一，成千上万个三角形重叠在一起，如何高速且正确地决定每个像素最终显示谁？其二，如何把二维纹理平滑地包裹在几何表面上，做到近看清晰、远看柔顺、斜看锐利？** 本章就围绕这两个问题展开：先讲可见性（Z-Buffer 与 Early-Z/Hi-Z），再讲纹理采样（双线性、Mipmap、三线性、各向异性过滤与 Cubemap）。相比前几章，这一章的数学更少、工程细节更多，代码和调试经验的价值也更高。

学完本章，你应当能独立完成下面这些任务：

1. **能解释并实现** Z-Buffer 的逐像素深度测试；能用循环遮挡反例说明画家算法为什么失败；能说清半透明物体为什么必须“不透明先画、半透明按远到近、关深度写”。
2. **能排查** Early-Z 失效问题：知道 `discard`、写 `gl_FragDepth`、深度写等操作的影响，会用 Depth Prepass、从前到后排序、Alpha Test 分离渲染来优化 Overdraw。
3. **能实现**双线性纹理采样：处理半纹素偏移、环绕模式和边界 clamp；能手算 4 个纹素得到 `31.25`。
4. **能构建** Mipmap 金字塔：解释“额外只占约 1/3 显存”的来源；理解 `dFdx/dFdy` 如何决定 LOD；能手算三线性插值得到 `32.164`。
5. **能解释**各向异性过滤与 Cubemap：会算掠射角下的各向异性比率与采样数；能按主轴把方向向量映射到六个面，知道接缝从哪来。
6. **能排查**纹理闪烁、贴图接缝、sRGB 变暗、分支内采样 LOD 跳变、Z-fighting 与透明排序错误；面试能答清 Mipmap、AF、MSAA 与过滤的边界。

前置知识：第 2 章的透视深度、第 3 章的光栅化与 `1/z` 透视矫正插值。建议先跑通第 3 章的 PPM 光栅化器，再把本章的采样器拼进去——这比只看公式更容易发现“纹理为什么反了/糊了/闪了”。

---

## 程序员视角：这章用在哪

可见性和纹理是“让画面从能看变成能上线”的分水岭。游戏里，Z-Buffer 决定谁挡住谁；透明玻璃、烟雾、水面、UI 叠加决定渲染顺序；贴花、阴影贴图、深度预通道、SSAO 都依赖深度缓冲；Early-Z 和从前到后排序直接影响帧率。纹理侧更是日常：地形、角色皮肤、UI 图集、法线贴图、粗糙度贴图、天空盒/环境反射；远处草地闪烁、地面斜看发糊、贴图边缘渗色、sRGB 颜色发暗，都是这一章能定位的问题。Unity、Unreal、three.js、Godot 等引擎把这些封装成 Material、Sampler、Render Queue 和 Render Pass；但一旦出现“远处闪”“透明穿帮”“开了抗锯齿还是糊”，还是要回到深度测试、过滤模式、Mipmap 和采样器状态。

不做游戏也常见：三维可视化/数字孪生里的遮挡与贴图；移动端 AR 的相机背景、贴纸和透视匹配；图像/视频处理中的缩放、重采样、多级金字塔；医学/工业三维重建里的体绘制；甚至 2D 图形引擎的图集、缩放与抗锯齿。很多“性能优化”最终落在 GPU 带宽与采样次数上：纹理分辨率、压缩格式、Mipmap 层级、各向异性采样数、MSAA 采样数、Overdraw，都要用数据说话。面试时，Z-Buffer、Mipmap、各向异性过滤、sRGB 与 Early-Z 是图形/引擎岗的高频题；即使不考公式，也会问“这个画面为什么会闪”“为什么透明物体后面的墙消失了”“为什么关掉 mipmap 帧率反而高了”。

数学上，这一章真正要掌握的是线性插值、`1/z`、对数层级和“平均/采样”的直觉；推导都放在折叠块里。第一遍建议这样走：**先跑本章采样器，核对 `31.25` 与 `32.164`；再跑实战任务的 sRGB 对比；最后拿一个小场景复现 Z-fighting、远处摩尔纹、透明穿帮各一次。** 各向异性过滤的硬件实现细节、不同 GPU 的 LOD 估计、压缩纹理的格式差异可以晚点深入，遇到具体平台再查文档。

- **真实场景**：角色/场景渲染、透明排序、阴影贴图、贴花与深度偏移、天空盒/环境反射、地形与道路纹理、UI 图集、后处理缩放。
- **技术栈**：OpenGL/Vulkan/Direct3D/WebGL/WebGPU；Unity/Unreal/Godot/three.js；纹理压缩（BCn/ASTC/ETC2）；RenderDoc、NSight、PIX、Spector.js。
- **面试关联**：Z-Buffer vs 画家算法、透明渲染顺序、Early-Z/Hi-Z、双线性、Mipmap 1/3 显存、LOD 计算、AF、Cubemap、sRGB Mipmap。
- **可以晚点看**：AF 的硬件采样细节、Cubemap 接缝的数值误差、压缩纹理的解码格式、`dFdx` 在不同 GPU 上的实现差异；先掌握“半纹素、LOD、过滤模式、sRGB”四个抓手。
- **最快自检**：4×4 纹理采样应得 `31.25`，三线性应得 `32.164`；Mip 链尺寸逐级减半；sRGB 黑白棋盘直接平均会让显示亮度掉到约 43%。

---

## 可见性消除：画家算法、Z-Buffer 与 Early-Z / Hi-Z

### 画家算法的崩溃与 Z-Buffer 的胜利

早期图形学模仿油画家：把所有三角形按深度从远到近排序，先画远山、再画近树，用后画的覆盖先画的——这就是**画家算法（Painter's Algorithm）**。除了 `O(N log N)` 的排序开销，它还有一个无法根治的死穴：**三维空间中三角形可以循环重叠（Cyclic Overlap）或相互穿插**。例如三个长条形三角形两两首尾互压：`A` 压 `C`、`C` 压 `B`、`B` 又压 `A`，全局上根本不存在合法的“从远到近”排序。强行排序只能得到局部正确、某些视角穿帮的结果。

1974 年 Catmull 提出的 **Z-Buffer（深度缓冲）**把排序从“物体级别”下沉到“像素级别”：在显存里多开一张与屏幕等大（`W × H`）的深度缓冲区 `depth_buffer`，初始化为最远深度（标准 Z 为 `1.0`，Reversed-Z 为 `0.0`）。每光栅化出一个片元，就做一次深度测试：

```text
if (z < depth_buffer[x, y]) {        // 常规 Z 使用 LESS，Reversed-Z 使用 GREATER
    depth_buffer[x, y] = z;          // 更新最近深度
    color_buffer[x, y] = shade();    // 写入片元着色颜色
}
```

标准深度用 `LESS`（更近的 `z` 更小），Reversed-Z 用 `GREATER`（更近的 `z` 更大）。Z-Buffer 的复杂度是线性的 `O(N)`，天然免疫任意循环遮挡和网格穿插，并且不透明物体可以以**任意提交顺序**绘制——这极大解放了渲染管线的组织方式。

下面用 2×2 的小缓冲复现图 4-1 的“蓝面 z=0.7，绿面 z=0.3/0.8”竞胜过程；`z` 越小越近：

```python
# 2x2 深度缓冲：初始 1.0 表示最远；标准深度下 z 越小越近
depth = [[1.0, 1.0], [1.0, 1.0]]
color = [["bg", "bg"], ["bg", "bg"]]

def put(x, y, z, name):
    """深度测试通过才写入颜色与深度；返回是否写入"""
    if z < depth[y][x]:
        depth[y][x] = z
        color[y][x] = name
        return True
    return False

# 远平面蓝面 z=0.7：覆盖左上、右上、左下
for x, y in [(0, 0), (1, 0), (0, 1)]:
    put(x, y, 0.7, "blue")

# 绿面：右上 z=0.8 比已有 0.7 更远，被拒绝；其余写入
for x, y, z in [(0, 0, 0.3), (1, 0, 0.8), (0, 1, 0.3), (1, 1, 0.3)]:
    ok = put(x, y, z, "green")
    print(f"green ({x},{y}) z={z}: {'写入' if ok else '被深度测试拒绝'}")

print("depth =", depth)
print("color =", color)
# green (0,0) z=0.3: 写入
# green (1,0) z=0.8: 被深度测试拒绝
# green (0,1) z=0.3: 写入
# green (1,1) z=0.3: 写入
# depth = [[0.3, 0.7], [0.3, 0.3]]
# color = [['green', 'blue'], ['green', 'green']]
```

```svg
<!-- caption: 图 4-1：画家算法的循环遮挡死结（A>B>C>A 无合法排序）与 Z-Buffer 逐像素深度竞胜更新机制 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：循环遮挡三三角形 -->
  <rect x="20" y="20" width="335" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="187" y="46" font-size="14" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">画家算法反例：循环遮挡</text>

  <!-- 三根相互首尾交错的条状三角形 -->
  <rect x="85" y="130" width="165" height="26" rx="3" transform="rotate(-12 167 143)" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <rect x="135" y="95" width="150" height="26" rx="3" transform="rotate(52 200 120)" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <rect x="115" y="88" width="150" height="26" rx="3" transform="rotate(115 160 125)" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <!-- 补画覆盖角以表现 A 压 B, B 压 C, C 压 A -->
  <rect x="88" y="136" width="76" height="24" rx="2" transform="rotate(-12 167 143)" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>

  <text x="108" y="182" font-size="12" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">A</text>
  <text x="242" y="182" font-size="12" font-weight="600" fill="var(--svg-green)" text-anchor="middle">B</text>
  <text x="172" y="75" font-size="12" font-weight="600" fill="var(--svg-amber)" text-anchor="middle">C</text>
  <text x="187" y="213" font-size="11" fill="var(--svg-muted)" text-anchor="middle">A 压 C · C 压 B · B 压 A &#x2192; 不存在全局前后顺序</text>

  <!-- 右侧：Z-Buffer 逐像素深度表 -->
  <rect x="375" y="20" width="365" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="557" y="46" font-size="14" font-weight="600" fill="var(--svg-green)" text-anchor="middle">Z-Buffer 逐像素深度竞胜 (z &lt; buf)</text>

  <!-- 1. 初始缓冲 -->
  <text x="438" y="72" font-size="11" fill="var(--svg-muted)" text-anchor="middle">初始</text>
  <g font-size="11" text-anchor="middle">
    <rect x="398" y="80" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="438" y="80" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="398" y="116" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="438" y="116" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="418" y="102" fill="var(--svg-muted)">1.0</text><text x="458" y="102" fill="var(--svg-muted)">1.0</text>
    <text x="418" y="138" fill="var(--svg-muted)">1.0</text><text x="458" y="138" fill="var(--svg-muted)">1.0</text>
  </g>

  <text x="492" y="120" font-size="14" fill="var(--svg-muted)" text-anchor="middle">&#x2192;</text>

  <!-- 2. 画远三角形 (z=0.7) -->
  <text x="546" y="72" font-size="11" fill="var(--svg-accent)" text-anchor="middle">蓝面 z=0.7</text>
  <g font-size="11" text-anchor="middle">
    <rect x="506" y="80" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="546" y="80" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="506" y="116" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="546" y="116" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="526" y="102" fill="var(--svg-accent)">0.7</text><text x="566" y="102" fill="var(--svg-accent)">0.7</text>
    <text x="526" y="138" fill="var(--svg-accent)">0.7</text><text x="566" y="138" fill="var(--svg-muted)">1.0</text>
  </g>

  <text x="600" y="120" font-size="14" fill="var(--svg-muted)" text-anchor="middle">&#x2192;</text>

  <!-- 3. 画近三角形 (z=0.3 左下 & 0.8 右上失败) -->
  <text x="668" y="72" font-size="11" fill="var(--svg-green)" text-anchor="middle">绿面 z=0.3 / 0.8</text>
  <g font-size="11" text-anchor="middle">
    <rect x="614" y="80" width="40" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <rect x="654" y="80" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-rose)"/>
    <rect x="614" y="116" width="40" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <rect x="654" y="116" width="40" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="634" y="102" fill="var(--svg-green)">0.3</text><text x="674" y="102" fill="var(--svg-rose)">0.7&#x2715;</text>
    <text x="634" y="138" fill="var(--svg-green)">0.3</text><text x="674" y="138" fill="var(--svg-green)">0.3</text>
  </g>

  <text x="557" y="182" font-size="11" fill="var(--svg-muted)" text-anchor="middle">右上格 0.8 &gt; 0.7 深度测试失败，保留蓝面</text>
  <text x="557" y="206" font-size="11" fill="var(--svg-ink)" text-anchor="middle">支持任意提交顺序 · 配合 Early-Z 与 Hi-Z 跳过被遮挡着色</text>
</svg>
```

> [!WARNING]
> **Z-Buffer 的天敌——半透明混合（Alpha Blending）**：半透明玻璃不完全遮挡后方物体，需要把自身颜色与背景按 `alpha` 混合。如果先画近处红玻璃并写入深度，再画远处蓝墙，蓝墙会因深度测试失败被丢弃，结果完全看不见墙！标准做法是：**① 关闭混合、开启深度写入，先绘制所有不透明物体；② 保持深度测试开启但关闭深度写入（`DepthMask(false)`），再把半透明物体按相机距离从远到近排序，逐个混合绘制。** 更复杂的交错透明需要 Order-Independent Transparency（OIT）、深度剥离（Depth Peeling）或加权混合等方案，不能只靠排序。

### Early-Z 与 Hi-Z：在着色前就杀掉被遮挡片元

回看 Z-Buffer 的朴素流程：先跑昂贵的 PBR 片元着色器，算出颜色后发现这个像素早被前面的墙挡住了——算力全白费，这就是 **Overdraw（过度绘制）**。现代 GPU 因此演化出两层硬件剔除护盾：

1. **Early-Z（早期深度测试）**：硬件把深度测试提前到片元着色器执行之前。被挡住的片元连 Shader 都不进。大型引擎常用 **Z-Prepass（深度预通道）** 或**从前到后（Front-to-Back）粗排序**来最大化 Early-Z 的命中率。注意：**一旦片元着色器里调用 `discard`/`clip`（Alpha Test 镂空），或者写入 `gl_FragDepth`，硬件通常无法在着色前确定片元的最终深度/存活状态，Early-Z 会被限制或禁用**，被遮挡区域仍然空跑着色器。GLSL 4.2+ 可用 `layout(early_fragment_tests) in;` 请求提前测试，但有约束，需按目标版本和驱动验证。
2. **Hi-Z（Hierarchical-Z 深度金字塔）**：硬件或 Compute Shader 把深度缓冲按 2×2 块逐级降采样，每一层存储该 tile 内所有像素的**最远深度**（标准 Z 下是 Max，Reversed-Z 下是 Min）。当新图元或整个 tile 送来时，若它的最近深度仍比 tile 的最远深度更远，说明整块区域百分之百被现有几何遮挡，可以整块拒绝。这让遮挡剔除从“逐像素”变成“逐 tile”，对地形、墙体、密集场景很有效。

这里有一个重要的工程判断：**Early-Z 不是 API 保证的语义，而是驱动的优化机会**。不同 GPU、不同图形 API、不同渲染通道（前向/延迟）表现都不一样。如果你依赖它提升帧率，就要用 RenderDoc/NSight 看实际状态，或做前后对照的基准测试，而不是只看文档里“已开启”的复选框。

<details>
<summary>数学推导（可选看）：为什么 Z-Buffer 顺序无关、Hi-Z 的判定条件与透明为何例外</summary>

**1. 顺序无关性。** 对某个像素，所有覆盖它的片元深度集合为 $\{z_i\}$。标准 Z 下最终深度是 $\min_i z_i$，最终颜色是取到最小深度的那个片元（若深度相等，按测试规则决定）。$\min$ 运算满足交换律和结合律，所以“以任意顺序做比较并保留最小者”都会得到同一结果；不透明颜色不参与混合时，顺序无关。Reversed-Z 下等价于取 $\max_i z_i$。

**2. 不等号与清屏值。** 标准 Z 越大越远，初始清屏应为最大深度 $1.0$，测试用 $z_{\text{new}}<z_{\text{buf}}$；Reversed-Z 越大越近，清屏应为 $0.0$，测试用 $z_{\text{new}}>z_{\text{buf}}$。若只改投影矩阵而不同步修改测试函数/清屏值，会出现“全部被拒绝”或“全部覆盖”的异常。

**3. Hi-Z 的 tile 判定。** 对标准 Z，设已有几何在一个 tile 内的最大深度为 $M=\max z_{\text{buf}}$。新图元若整个都在 $M$ 之后，即其最小深度 $z_{\min}>M$，则它的所有片元都更深，整块可拒绝：

$$
z_{\min} > \max_{p\in\text{tile}} z_{\text{buf}}(p) \implies \text{tile fully occluded}
$$

Reversed-Z 下，已有几何的最小深度为 $m=\min z_{\text{buf}}$，新图元整个都在更远处（深度更小）时满足 $z_{\max}<m$，可整块拒绝。注意这里说的是“整块”，如果只有一部分片元被挡，仍要逐像素或逐子 tile 处理；Hi-Z 用多层金字塔快速逼近，避免每层都读完整深度缓冲。

**4. 透明为什么例外。** 透明片元的最终颜色是混合结果：

$$
C=\alpha C_{\text{new}}+(1-\alpha)C_{\text{old}}
$$

混合不满足交换律；若先混合近处再混合远处，结果与正确遮挡关系不同。同时，半透明物体本身不该阻挡后续半透明物体（通常关闭深度写），否则后面的透明表面会被错误剔除。严格正确需要按前后顺序合成，或者使用与顺序无关的透明算法；排序只是常用近似。

</details>

---

## UV 映射、环绕模式与双线性插值

### UV 坐标与环绕模式

每个顶点除了三维坐标，还绑定一对二维纹理坐标 `(u, v)`。光栅化器用第 3 章的 `1/z` 透视矫正插值出逐像素 UV，再乘纹理宽高 `(W_t, H_t)` 找到对应的**纹素（Texel）**。当 UV 超出 `[0, 1]` 时，环绕模式决定如何取值：

- **Repeat（重复）**：对 `u`、`v` 取小数部分（`u - floor(u)`），适合砖墙、草地等无缝平铺。
- **MirroredRepeat（镜像重复）**：每隔一个整数区间翻转一次，减轻平铺接缝。
- **ClampToEdge（钳位边缘）**：把采样钳在边缘纹素内，防止天空盒、UI 图标或图集边界渗出对侧颜色。
- **ClampToBorder（边界纯色）**：越界返回指定颜色；阴影贴图常把越界值设为“无阴影”。

环绕模式不是“随便选一个”：图集（Atlas）里如果用了 `Repeat`，相邻子图会互相渗色；天空盒或 UI 用了 `Repeat`，边缘会出现对侧像素。**图集通常用 ClampToEdge 并留 2~4 像素 padding，或者为每个子图单独设置采样区域。**

### 双线性插值：半纹素偏移是关键

当相机凑得很近，一个纹素覆盖屏幕上多个像素（**Minification 的反面，Magnification 放大**）。如果使用**最近邻采样（Nearest）**，画面会出现明显方块马赛克。**双线性过滤（Bilinear Filtering）**混合周围最近的 2×2 个纹素，得到平滑过渡。

关键细节是**半纹素中心对齐**：编号为 `i` 的纹素中心在连续纹素坐标 `i + 0.5`，而连续采样坐标是 `x = u·W_t - 0.5`、`y = v·H_t - 0.5`。设 `x0 = floor(x)`、`y0 = floor(y)`、`s = x - x0`、`t = y - y0`，四个邻域为：

- `C00 = T[y0, x0]`、`C10 = T[y0, x0+1]`
- `C01 = T[y0+1, x0]`、`C11 = T[y0+1, x0+1]`

先沿 `x` 做两次线性插值，再沿 `y` 做一次：

$$
C_{\text{top}}=(1-s)C_{00}+sC_{10},\quad
C_{\text{bot}}=(1-s)C_{01}+sC_{11},\quad
C_{\text{bilinear}}=(1-t)C_{\text{top}}+tC_{\text{bot}}
$$

**手算算例**：4×4 纹理左上角的 2×2 纹素为 `C00=10`、`C10=20`、`C01=30`、`C11=50`，采样 `uv=(0.3125, 0.25)`：

1. `x = 0.3125×4 - 0.5 = 0.75`；`y = 0.25×4 - 0.5 = 0.50`。
2. 索引 `(x0, y0) = (0, 0)`，权重 `s = 0.75`、`t = 0.50`。
3. 水平插值：`C_top = 0.25×10 + 0.75×20 = 17.5`；`C_bot = 0.25×30 + 0.75×50 = 45.0`。
4. 垂直插值：`C = 0.5×17.5 + 0.5×45.0 = 31.25`。

> [!NOTE]
> 这里的数组第 0 行对应 `v` 较小的一端。实际引擎的图像通常以左上角为第 0 行，而 OpenGL 的 `v=0` 在图像底部；加载时是否翻转 V、UV 怎么定义，要跟采样公式一起确认。**“纹理上下颠倒”十有八九是 V 轴约定不一致，而不是纹理本身坏了。**

<details>
<summary>数学推导（可选看）：半纹素偏移、双线性权重与环绕模式</summary>

**纹素中心。** 纹素 $i$ 覆盖 $[i,i+1)$，其中心在 $i+0.5$。若纹理坐标 $u\in[0,1]$，纹素中心对应的连续坐标是 $(i+0.5)/W_t$。因此给定 $u$，乘宽后得到的是“以边界为原点的坐标” $uW_t$，要减去 $0.5$ 才变成“以纹素中心为原点”的坐标 $x=uW_t-0.5$。同理 $y=vH_t-0.5$。

**双线性权重。** 设 $x=x_0+s$、$y=y_0+t$，$s,t\in[0,1)$。先沿 $x$ 方向在 $C_{00},C_{10}$ 间线性插值，再沿 $y$ 方向在上下两条边上插值，即得

$$
C=(1-t)\big[(1-s)C_{00}+sC_{10}\big]+t\big[(1-s)C_{01}+sC_{11}\big]
$$

权重也可以写成四个角点的乘积：$w_{00}=(1-s)(1-t)$、$w_{10}=s(1-t)$、$w_{01}=(1-s)t$、$w_{11}=st$，总和为 1。若直接取 $x=uW_t$ 而不减 $0.5$，相当于把纹素边界当中心，画面会出现半纹素偏移，表现为纹理相对几何错位、边缘采样偏色。

**Repeat 的索引。** 对 Repeat，先把 $x$ 拆成整数部分与小数部分：$x=\lfloor x\rfloor+s$，用 $s$ 做插值，索引按 $W_t$ 取模；对 ClampToEdge，先把 $x$ 钳到 $[0,W_t-1]$ 再取索引，插值权重在边界处会被钳成 0 或 1。示例代码为了简洁只实现了 ClampToEdge；接 Repeat 时必须单独处理 wrap，不能把“边界 clamp”混进去。

**放大与缩小。** 当屏幕一个像素覆盖的纹理区域小于一个纹素时，双线性起平滑放大作用；当覆盖区域大于一个纹素时，只用 2×2 邻域会丢失大量纹素信息，这就是下一节 Mipmap 要解决的问题。

</details>

---

## Mipmap 金字塔、偏导数 `dFdx/dFdy` 与三线性插值

### 为什么放大用双线性，缩小却会闪出摩尔纹？

当物体跑到远处，一个屏幕像素可能盖住纹理里 `16×16 = 256` 个纹素（**Minification 缩小**）。此时如果只用双线性采样 4 个纹素，等于扔掉另外 252 个纹素的信息——严重的**欠采样走样**，画面会剧烈闪烁，出现扭曲的**摩尔纹（Moiré Pattern）**。这不是“过滤得不够平滑”，而是采样频率根本跟不上纹理频率。

**Mipmap（多级渐远纹理）** 的思路是提前把“区域均值”算好：原图是 Level 0（`N×N`），逐级用 2×2 盒式滤波缩小一半，得到 Level 1（`N/2 × N/2`）、Level 2（`N/4 × N/4`），直到 `1×1`。GPU 采样时根据像素足迹选择合适层级，让屏幕采样率和纹理采样率接近 1:1。

**额外显存只有约 1/3**：完整金字塔的像素数是原图的 `1 + 1/4 + 1/16 + …`，求和为 `4/3`，所以多占 `1/3`（约 33.3%）。这是“用少量显存换稳定性”的经典例子；对 2 的幂尺寸且不做特殊对齐/压缩时成立，实际引擎的分配会有少量取整和对齐差异。

### GPU 怎么知道该选哪一层？

答案是**屏幕空间偏导数**（`dFdx` / `dFdy`）。现代 GPU 通常以 **2×2 像素块（Quad）** 为最小调度单元并排执行片元着色器：哪怕三角形只覆盖其中一个像素，另外 3 个也会作为 **Helper Lanes（辅助像素）** 参与执行——主要目的之一就是用相邻像素的 UV 差做有限差分。把 UV 乘以纹理宽高换成纹素单位后，屏幕沿 X/Y 方向各跨过多少纹素为：

$$
\rho=\max\!\left(\sqrt{\left(\frac{\partial u}{\partial x}\right)^2+\left(\frac{\partial v}{\partial x}\right)^2},\ \sqrt{\left(\frac{\partial u}{\partial y}\right)^2+\left(\frac{\partial v}{\partial y}\right)^2}\right),\qquad L=\log_2\rho
$$

直觉：若屏幕上走 1 个像素正好跨过 4 个纹素，`ρ = 4`，`L = 2`，选 Level 2（长宽各缩小 4 倍），纹理采样率和屏幕采样率就接近 1:1。若 `ρ < 1`，说明正在放大，把 LOD clamp 到 0（或按放大过滤模式处理）。硬件实现可能采用更保守的估计，也可能对不同轴取不同权重；上面是理解 LOD 的模型，具体数值可用 `textureQueryLod` 一类 API 观察。

### 三线性插值

如果直接对 `L` 四舍五入选一层，地面从近到远会出现“清晰/模糊”突变的接缝线。**三线性插值**取 `L0 = floor(L)` 与 `L1 = L0 + 1` 两层，各做一次双线性（共 8 个纹素采样），再用小数部分 `f = L - L0` 做层间线性混合：

$$
C_{\text{trilinear}}=(1-f)\,C_{\text{bilinear}}(L_0)+f\,C_{\text{bilinear}}(L_1)
$$

**延续手算算例**：4×4 纹理 `[[10,20,40,80],[30,50,60,100],[20,40,80,90],[0,20,60,40]]` 逐级盒式降采样后得 Level 1 `[[27.5,70.0],[20.0,67.5]]`、Level 2 `[[46.25]]`。在 `uv=(0.3125, 0.25)`、纹素偏导 `(du/dx, dv/dx) = (1.2, 0.9)`、`(du/dy, dv/dy) = (0.2, 0.6)` 时：

- `ρ = max(√(1.2²+0.9²), √(0.2²+0.6²)) = max(1.5, 0.6325) = 1.5`。
- `L = log2(1.5) ≈ 0.5850`，所以 `L0 = 0`、`L1 = 1`、`f = 0.5850`。
- Level 0 双线性结果为 `31.25`；Level 1 上 `x = 0.3125×2 - 0.5 = 0.125`、`y = 0.25×2 - 0.5 = 0`，结果为 `0.875×27.5 + 0.125×70.0 = 32.8125`。
- 最终 `C = (1-0.5850)×31.25 + 0.5850×32.8125 ≈ 32.1640`。

```svg
<!-- caption: 图 4-2：双线性插值的 4 邻域权重分配与 Mipmap 金字塔（额外仅占 1/3 显存）的三线性层间插值 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：双线性插值 -->
  <rect x="20" y="20" width="335" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="187" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">双线性插值 (Bilinear, 4 Texels)</text>

  <!-- 2x2 纹素中心网格 (115,82) to (255,182) -->
  <rect x="115" y="82" width="140" height="100" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <!-- 十字交叉线在 P (s=0.75 -> x=220, t=0.50 -> y=132) -->
  <line x1="220" y1="82" x2="220" y2="182" stroke="var(--svg-accent)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <line x1="115" y1="132" x2="255" y2="132" stroke="var(--svg-teal)" stroke-width="1.5" stroke-dasharray="4 3"/>

  <!-- 中间插值点 top/bot -->
  <circle cx="220" cy="82" r="4" fill="var(--svg-accent)"/>
  <text x="220" y="72" font-size="10" fill="var(--svg-accent)" text-anchor="middle">C_top=17.5</text>
  <circle cx="220" cy="182" r="4" fill="var(--svg-accent)"/>
  <text x="220" y="198" font-size="10" fill="var(--svg-accent)" text-anchor="middle">C_bot=45.0</text>

  <!-- 四个角点 -->
  <circle cx="115" cy="82" r="5" fill="var(--svg-ink)"/>
  <text x="103" y="86" font-size="11" fill="var(--svg-ink)" text-anchor="end">C&#x2080;&#x2080;=10</text>
  <circle cx="255" cy="82" r="5" fill="var(--svg-ink)"/>
  <text x="267" y="86" font-size="11" fill="var(--svg-ink)" text-anchor="start">C&#x2081;&#x2080;=20</text>
  <circle cx="115" cy="182" r="5" fill="var(--svg-ink)"/>
  <text x="103" y="186" font-size="11" fill="var(--svg-ink)" text-anchor="end">C&#x2080;&#x2081;=30</text>
  <circle cx="255" cy="182" r="5" fill="var(--svg-ink)"/>
  <text x="267" y="186" font-size="11" fill="var(--svg-ink)" text-anchor="start">C&#x2081;&#x2081;=50</text>

  <!-- 采样点 P -->
  <circle cx="220" cy="132" r="5.5" fill="var(--svg-rose)"/>
  <text x="230" y="127" font-size="11" font-weight="600" fill="var(--svg-rose)" text-anchor="start">P=31.25</text>
  <text x="167" y="124" font-size="10" fill="var(--svg-muted)" text-anchor="middle">s=0.75</text>
  <text x="187" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">t=0.50 · 权重面积与对角成反比</text>

  <!-- 右侧：Mipmap + 三线性 -->
  <rect x="375" y="20" width="365" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="557" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Mipmap 金字塔与三线性层间插值</text>

  <!-- Level 0 (112x112) -->
  <rect x="408" y="72" width="112" height="112" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="464" y="200" font-size="11" fill="var(--svg-accent)" text-anchor="middle">Level 0 (N&#x00D7;N)</text>
  <!-- Level 1 (56x56) -->
  <rect x="552" y="100" width="56" height="56" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="580" y="176" font-size="11" fill="var(--svg-teal)" text-anchor="middle">Level 1</text>
  <text x="580" y="191" font-size="10" fill="var(--svg-muted)" text-anchor="middle">(N/2)&#x00B2;</text>
  <!-- Level 2 (28x28) & Level 3 (14x14) -->
  <rect x="640" y="114" width="28" height="28" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="654" y="160" font-size="10" fill="var(--svg-green)" text-anchor="middle">L2</text>
  <rect x="688" y="121" width="14" height="14" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="695" y="152" font-size="10" fill="var(--svg-amber)" text-anchor="middle">L3</text>

  <!-- 虚线连接插值点 L=0.585 -->
  <circle cx="445" cy="112" r="4" fill="var(--svg-rose)"/>
  <circle cx="570" cy="120" r="4" fill="var(--svg-rose)"/>
  <line x1="449" y1="112" x2="566" y2="120" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="4 3"/>
  <circle cx="516" cy="117" r="5" fill="var(--svg-rose)"/>
  <text x="516" y="88" font-size="11" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">L=0.585</text>
  <text x="557" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">总显存 = 1 + 1/4 + 1/16 + &#x22EF; = 4/3 (仅多 33.3%)</text>
</svg>
```

> [!WARNING]
> **不要在小分支里随手 `texture()`**。隐式 LOD 依赖 2×2 Quad 内相邻像素的 UV 差；如果 `if (cond) texture(tex, uv)` 让 Quad 里的像素走了不同分支，辅助像素的偏导不可靠，会出现 LOD 跳变、边缘黑块或闪烁。解决方式：把采样移出分支；需要显式计算时用 `textureGrad` / `textureLod`；或者先采样再按条件混合权重。

<details>
<summary>数学推导（可选看）：Mipmap 显存等比级数、LOD 推导、三线性手算与各向同性假设</summary>

**1. 显存。** 对边长 $N$ 的方形纹理，完整 Mip 链的像素数为

$$
N^2+\left(\frac N2\right)^2+\left(\frac N4\right)^2+\cdots
=N^2\sum_{k=0}^{\infty}\left(\frac14\right)^k
=N^2\cdot\frac{1}{1-1/4}=\frac43N^2
$$

即总大小是 Level 0 的 $4/3$，多出 $1/3$（约 33.3%）。实际层数到 $1\times1$ 为止为 $\lfloor\log_2 N\rfloor+1$ 层；非 2 的幂、压缩格式和内存对齐会使精确字节数略有差异。

**2. LOD 的有限差分。** 对屏幕相邻像素，UV 在纹素单位下的变化为 $(\Delta u_x,\Delta v_x)$ 与 $(\Delta u_y,\Delta v_y)$，其长度即每像素跨过的纹素距离。取两个方向中的较大者作为正方形足迹边长：

$$
\rho=\max\left(\left\|(\Delta u_x,\Delta v_x)\right\|,\left\|(\Delta u_y,\Delta v_y)\right\|\right),\qquad L=\log_2\rho
$$

若 $\rho=1$，一层纹素对应一个像素；若 $\rho=2^k$，选 Level $k$ 后采样率恢复约 1:1。硬件通常还会加上纹理 LOD bias、各向异性校正与 clamp（最大层数），所以实际 `L` 可能与手算略有差异。

**3. 三线性权重。** 对连续 LOD $L$，取 $L_0=\lfloor L\rfloor$、$L_1=\min(L_0+1,L_{\max})$、$f=L-L_0$。三线性就是在层间做线性插值：

$$
C=(1-f)C_{\text{bilinear}}(L_0)+fC_{\text{bilinear}}(L_1)
$$

代入算例：$C_0=31.25$、$C_1=32.8125$、$f=0.5850$，得 $C\approx32.1640$。

**4. 各向同性假设的局限。** Mipmap 用一个正方形 footprint 近似像素在纹理空间的投影，只用 $\rho_{\max}$ 选层。对斜向观察的地面，真实 footprint 是很长的斜椭圆；按长轴选层会把短轴方向也糊掉。这就是下一节各向异性过滤要修的问题。

**5. 各向异性比与采样数。** 设两个主方向的纹素跨度为 $\rho_{\max}\ge\rho_{\min}$。若按短轴选层：

$$
L_{\text{aniso}}=\log_2\rho_{\min},\qquad
N=\min\left(\text{maxAniso},\left\lceil\frac{\rho_{\max}}{\rho_{\min}}\right\rceil\right)
$$

沿长轴均匀取 $N$ 个点，每个点做三线性采样后平均。硬件可能采用不同的采样布局、层级重映射与过滤核；本式用于理解比率与成本，不保证与某个具体 GPU 逐项一致。

</details>

---

## 各向异性过滤与 Cubemap

### 为什么道路往远方延伸时，开了三线性还是糊？

因为前面计算 `ρ` 时用了 `max(rhoX, rhoY)`，**Mipmap 强行假设像素在纹理空间上的投影足迹是各向同性的正方形**。但在掠射角（玩家站在赛道上往前看几十米外的斑马线），一个屏幕像素盖住的纹理区域其实是**极细极长的斜向椭圆/平行四边形**：沿左右只跨 1 个纹素，沿前后深度却跨 16 个纹素。

Mipmap 为了防止前后走样，被迫取 `max(1, 16) = 16`，对应 `L = 4`，于是把**本来只跨 1 个纹素的左右方向也糊了 16 倍**。这就是远处地面、道路、墙面看起来一片浑浊的原因。

**各向异性过滤（Anisotropic Filtering, AF）** 的思路是：按**较短轴** `ρ_min` 选 Mipmap 层级，保留横轴清晰度；再沿**较长轴**主方向按比率 `N = min(maxAniso, ceil(ρ_max / ρ_min))` 布设多个三线性采样点，最后平均。这样既压制远景闪烁，又保持斜角纹理的锐度。4×/8×/16× AF 指的就是 `maxAniso` 与采样预算；它不是免费的，成本随采样数上升，但现代 GPU 的纹理单元对其支持较好。

```svg
<!-- caption: 图 4-3：掠射角下 2×2 屏幕像素 Quad 投影至纹理空间的极长斜向足迹——正方形 Mipmap 覆盖过大区域导致横轴严重发糊，各向异性过滤沿主轴多点采样精确拟合 -->
<svg viewBox="0 0 760 230" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：正方形 Mipmap Over-blur -->
  <rect x="20" y="20" width="350" height="190" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="45" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">三线性 Mipmap：正方形足迹过糊</text>

  <!-- 纹理网格背景 -->
  <rect x="115" y="60" width="160" height="112" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <!-- 大正方形 (按 max 轴选取，覆盖了大量无关区域) -->
  <rect x="139" y="60" width="112" height="112" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4 3"/>
  <!-- 真实狭长斜向足迹 -->
  <ellipse cx="195" cy="116" rx="12" ry="56" transform="rotate(28 195 116)" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="195" y="194" font-size="11" fill="var(--svg-muted)" text-anchor="middle">红色多余区域全是误采样的无关纹素 &#x2192; 严重模糊</text>

  <!-- 右侧：各向异性过滤 -->
  <rect x="390" y="20" width="350" height="190" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="45" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="middle">各向异性过滤 (4&#x00D7; AF)：沿长轴多点采样</text>

  <rect x="485" y="60" width="160" height="112" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <ellipse cx="565" cy="116" rx="12" ry="56" transform="rotate(28 565 116)" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <!-- 沿椭圆长轴均匀分布的 4 个小圆形采样 (按 min 轴定 Mip 层级!) -->
  <circle cx="585" cy="79" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="572" cy="103" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="558" cy="129" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="545" cy="153" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="585" cy="79" r="2.2" fill="var(--svg-teal)"/>
  <circle cx="572" cy="103" r="2.2" fill="var(--svg-teal)"/>
  <circle cx="558" cy="129" r="2.2" fill="var(--svg-teal)"/>
  <circle cx="545" cy="153" r="2.2" fill="var(--svg-teal)"/>
  <text x="565" y="194" font-size="11" fill="var(--svg-muted)" text-anchor="middle">按短轴选高清晰 Mip + 沿长轴取均值 &#x2192; 锐利无闪烁</text>
</svg>
```

### 环境贴图：Cubemap 主轴选面

要存储包裹整个场景四周 360° 的天空盒或反射环境，传统**等距柱状投影（Equirectangular Map）**在南北极点会产生严重的像素拉伸和扭曲，带宽利用率也低。现代实时管线普遍采用 **Cubemap（立方体贴图）**：由 `+X, -X, +Y, -Y, +Z, -Z` 六张正方形贴图组成，直接用三维方向 `d = (dx, dy, dz)` 采样。

核心映射规则：**找出绝对值最大的主轴分量，确定命中面；另外两个分量除以该主轴绝对值，使它们落在 `[-1, 1]`，再映射到 `[0, 1]`**：

$$
u=\frac12\left(\frac{s_c}{|d_{\text{major}}|}+1\right),\qquad
v=\frac12\left(\frac{t_c}{|d_{\text{major}}|}+1\right)
$$

| 主轴条件 | 命中面 | `s_c` | `t_c` | 分母 |
| :--- | :--- | :--- | :--- | :--- |
| `\|dx\|` 最大且 `dx > 0` | `+X` | `-dz` | `-dy` | `\|dx\|` |
| `\|dx\|` 最大且 `dx < 0` | `-X` | `+dz` | `-dy` | `\|dx\|` |
| `\|dy\|` 最大且 `dy > 0` | `+Y` | `+dx` | `+dz` | `\|dy\|` |
| `\|dy\|` 最大且 `dy < 0` | `-Y` | `+dx` | `-dz` | `\|dy\|` |
| `\|dz\|` 最大且 `dz > 0` | `+Z` | `+dx` | `-dy` | `\|dz\|` |
| `\|dz\|` 最大且 `dz < 0` | `-Z` | `-dx` | `-dy` | `\|dz\|` |

> [!TIP]
> **无缝立方体滤波（Seamless Cubemap）**：渲染粗糙金属的模糊环境反射（第 8 章 Prefiltered IBL）时，如果双线性采样靠近某面边缘却只在本面按 `ClampToEdge` 取纹素，立方体 8 条棱处会出现刺眼的接缝。桌面 OpenGL 可用 `GL_TEXTURE_CUBE_MAP_SEAMLESS` 打开跨面无缝过滤；不同版本、平台（如 WebGL/移动端）的支持和默认值不同，接入时核对目标 API 文档。图集/天空盒另外注意：Cubemap 不需要 `Repeat`，每个面应按边缘钳位；跨面滤波由无缝机制负责，而不是靠重复环绕。

<details>
<summary>数学推导（可选看）：各向异性层级选择、Cubemap 坐标与接缝来源</summary>

**1. 各向异性采样。** 设屏幕 $x$、$y$ 方向在纹理空间的偏导向量长度为 $\rho_x$、$\rho_y$，令 $\rho_{\max}=\max(\rho_x,\rho_y)$、$\rho_{\min}=\min(\rho_x,\rho_y)$。各向同性 Mipmap 选 $L_{\text{iso}}=\log_2\rho_{\max}$；各向异性过滤按短轴定层：

$$
L_{\text{aniso}}=\log_2\rho_{\min}
$$

此时长轴方向的采样率仍不足，需要沿长轴方向取 $N$ 个样本：

$$
N=\min\left(\text{maxAniso},\ \left\lceil\frac{\rho_{\max}}{\rho_{\min}}\right\rceil\right)
$$

沿长轴均匀布点、每个样本做三线性过滤，再平均；这样短轴方向保持清晰，长轴方向通过多点平均抑制走样。若 $\rho_{\max}/\rho_{\min}\le1$，退化为普通三线性（$N=1$）。

**2. Cubemap 面坐标。** 以 `+X` 面为例，主轴为 $d_x>0$，定义归一化面坐标

$$
s_c=-\frac{d_z}{d_x},\qquad t_c=-\frac{d_y}{d_x}
$$

再映射到 $[0,1]$：$u=(s_c+1)/2$、$v=(t_c+1)/2$。这样方向 $+X$ 的中心 $(1,0,0)$ 对应 $(u,v)=(0.5,0.5)$；随着 $d_z$、$d_y$ 变化，方向连续扫过 `+X` 面。`-X` 面只需翻转 $s_c$ 的符号（其余类似），六个面的符号选择保证从外部看时各面方向连续，这正是上表各行的来源。若选错符号，立方体反射会出现左右镜像或面间跳变。

**3. 接缝来源。** 每个面独立采样时，靠近面边缘的过滤核会“想”读取相邻面的纹理；若硬件不跨面取纹素，而是把边缘纹素钳住，就会在棱处产生颜色/亮度不连续。无缝 Cubemap 通过硬件在面边界处按方向重新选面并合并过滤核来消除接缝；离线预过滤（prefilter）与 mipmap 生成时也要按同一规则处理。等距柱状投影的问题则是极点处面积压缩：越靠近极点，相同角度间隔对应的像素越密集，采样时出现拉伸；Cubemap 的每个面近似等角，避免了这种退化。

</details>

---

## 完整可运行代码：双线性、Mipmap、三线性与 Cubemap 采样器

下面的 Python 3 程序实现 2×2 盒式 Mipmap 构建、ClampToEdge 双线性、基于偏导数的三线性 LOD 以及 OpenGL 规范 Cubemap 方向映射，输出与本章手算算例逐项对齐。保存为 `tex_sampler.py` 后运行；注意示例只演示 ClampToEdge，接入 Repeat 时需按环绕模式改写索引。

```python
import math


def build_mipmap_pyramid(base_img: list[list[float]]) -> list[list[list[float]]]:
    """用 2x2 Box Filter 构建完整 Mipmap 金字塔"""
    pyramid = [base_img]
    cur = base_img
    while len(cur) > 1 or len(cur[0]) > 1:
        h, w = len(cur), len(cur[0])
        nh, nw = max(1, h // 2), max(1, w // 2)
        nxt = []
        for y in range(nh):
            row = []
            for x in range(nw):
                y0, y1 = min(h - 1, 2 * y), min(h - 1, 2 * y + 1)
                x0, x1 = min(w - 1, 2 * x), min(w - 1, 2 * x + 1)
                row.append(0.25 * (cur[y0][x0] + cur[y0][x1] + cur[y1][x0] + cur[y1][x1]))
            nxt.append(row)
        pyramid.append(nxt)
        cur = nxt
    return pyramid


def sample_bilinear(img: list[list[float]], u: float, v: float) -> float:
    """半纹素对齐 + ClampToEdge 双线性插值"""
    h, w = len(img), len(img[0])
    x = u * w - 0.5
    y = v * h - 0.5
    x0 = max(0, min(w - 1, int(math.floor(x))))
    y0 = max(0, min(h - 1, int(math.floor(y))))
    x1 = min(w - 1, x0 + 1)
    y1 = min(h - 1, y0 + 1)
    s = max(0.0, min(1.0, x - x0))
    t = max(0.0, min(1.0, y - y0))
    top = img[y0][x0] * (1.0 - s) + img[y0][x1] * s
    bot = img[y1][x0] * (1.0 - s) + img[y1][x1] * s
    return top * (1.0 - t) + bot * t


def sample_trilinear(
    pyramid: list[list[list[float]]],
    u: float, v: float,
    dudx: float, dvdx: float, dudy: float, dvdy: float,
) -> tuple[float, float]:
    """根据纹素单位偏导数计算 Mip 层级 L 并执行三线性插值"""
    rho = max(math.hypot(dudx, dvdx), math.hypot(dudy, dvdy))
    max_lod = len(pyramid) - 1
    lod = max(0.0, min(float(max_lod), math.log2(max(rho, 1e-8))))
    l0 = int(math.floor(lod))
    l1 = min(max_lod, l0 + 1)
    frac = lod - l0
    c0 = sample_bilinear(pyramid[l0], u, v)
    c1 = sample_bilinear(pyramid[l1], u, v)
    return lod, c0 * (1.0 - frac) + c1 * frac


def cubemap_uv(dx: float, dy: float, dz: float) -> tuple[str, float, float]:
    """OpenGL 规范 Cubemap 方向 -> (面名, u, v)"""
    ax, ay, az = abs(dx), abs(dy), abs(dz)
    if ax >= ay and ax >= az:
        ma = ax
        face, sc, tc = ("+X", -dz, -dy) if dx > 0 else ("-X", dz, -dy)
    elif ay >= ax and ay >= az:
        ma = ay
        face, sc, tc = ("+Y", dx, dz) if dy > 0 else ("-Y", dx, -dz)
    else:
        ma = az
        face, sc, tc = ("+Z", dx, -dy) if dz > 0 else ("-Z", -dx, -dy)
    return face, 0.5 * (sc / ma + 1.0), 0.5 * (tc / ma + 1.0)


if __name__ == "__main__":
    tex = [
        [10.0, 20.0, 40.0, 80.0],
        [30.0, 50.0, 60.0, 100.0],
        [20.0, 40.0, 80.0, 90.0],
        [0.0,  20.0, 60.0, 40.0],
    ]
    pyr = build_mipmap_pyramid(tex)
    print(f"Mip1 = {pyr[1]}, Mip2 = {pyr[2]}")
    print(f"Bilinear L0 @ (0.3125,0.25) = {sample_bilinear(pyr[0], 0.3125, 0.25):.4f}")
    print(f"Bilinear L1 @ (0.3125,0.25) = {sample_bilinear(pyr[1], 0.3125, 0.25):.4f}")
    lod, val = sample_trilinear(pyr, 0.3125, 0.25, 1.2, 0.9, 0.2, 0.6)
    print(f"Trilinear LOD = {lod:.4f}, value = {val:.4f}")
    for d in [(-0.6, 0.2, 0.8), (0.9, -0.3, 0.1)]:
        face, u, v = cubemap_uv(*d)
        print(f"Cubemap {d} -> face={face}, u={u:.4f}, v={v:.4f}")
```

预期输出：

```text
Mip1 = [[27.5, 70.0], [20.0, 67.5]], Mip2 = [[46.25]]
Bilinear L0 @ (0.3125,0.25) = 31.2500
Bilinear L1 @ (0.3125,0.25) = 32.8125
Trilinear LOD = 0.5850, value = 32.1640
Cubemap (-0.6, 0.2, 0.8) -> face=+Z, u=0.1250, v=0.3750
Cubemap (0.9, -0.3, 0.1) -> face=+X, u=0.4444, v=0.6667
```

核对要点：Level 1 的两个 `2×2` 平均值是 `27.5/70.0/20.0/67.5`；`uv=(0.3125, 0.25)` 的 Level 0 双线性是 `31.25`，Level 1 是 `32.8125`，三线性在 `L=0.5850` 处得到 `32.1640`；Cubemap 的 `(-0.6, 0.2, 0.8)` 命中 `+Z`，`(0.9, -0.3, 0.1)` 命中 `+X`。若结果不同，先查半纹素偏移（是否漏了 `-0.5`）、数组行列顺序（`img[y][x]` 还是 `img[x][y]`）、以及 Cubemap 六个面的符号表。

---

## 面试高频与速查

**Q：Z-Buffer 和画家算法有什么区别？画家算法为什么不行？**
A：画家算法按物体/三角形排序后从远到近绘制，存在无法排序的循环遮挡和相互穿插，且半透明排序复杂；Z-Buffer 按像素保存最近深度，逐片元比较，复杂度 `O(N)`、对不透明物体顺序无关，天然处理穿插。代价是需要额外深度缓冲、透明物体仍要单独排序。

**Q：半透明物体为什么先画不透明、再按远到近画？深度写怎么设？**
A：半透明需要和背景混合，若先画近处透明并写深度，会挡掉后面本应可见的物体。标准流程：不透明物体开混合关、开深度写；半透明物体开混合、开深度测试、关深度写，并按相机距离远到近排序。更复杂的交错透明用 OIT/深度剥离，不能依赖单一排序。

**Q：Early-Z 是什么？哪些操作会让它失效？**
A：硬件在片元着色器之前做深度测试，被遮挡片元不执行 Shader，降低 Overdraw。`discard`/`clip`、写 `gl_FragDepth`、某些深度写与混合组合通常会限制或禁用提前测试；`layout(early_fragment_tests) in;` 可请求提前测试但要符合约束。可用 Depth Prepass 或从前到后排序提高命中率，并用 GPU 调试器验证实际效果。

**Q：Hi-Z 存的是最大深度还是最小深度？怎么判断整块被挡？**
A：标准 Z（越小越近）存 tile 内最大深度（最远者），若新图元的最小深度仍大于该最大值，则整块在已有几何之后；Reversed-Z（越大越近）存最小深度，若新图元最大深度仍小于该最小值，则整块被挡。它把逐像素遮挡判断变成逐层 tile 判断，加速遮挡剔除。

**Q：双线性插值为什么要减 `0.5`？最近邻和双线性怎么选？**
A：纹素中心在 `i+0.5`，`uW` 得到的是以纹理边界为原点的坐标，减 `0.5` 才对齐到纹素中心；不减会产生半纹素偏移。放大时双线性更平滑，最近邻更锐利、适合像素风；缩小时两者都不够，要用 Mipmap + 三线性/各向异性。UI/像素艺术常用最近邻并关闭 Mipmap。

**Q：Mipmap 为什么只多占约 1/3 显存？LOD 是怎么算出来的？**
A：每级边长减半、像素数为上一级的 1/4，总和是 `1 + 1/4 + 1/16 + … = 4/3`，所以多 1/3。GPU 用 2×2 Quad 内相邻像素的 UV 差（转成纹素单位）估计每像素跨过的纹素数 `ρ`，取 `L = log2 ρ`，再在三线性/各向异性过滤中使用；实际硬件会用保守估计并支持 LOD bias/clamp。

**Q：三线性插值采样几个纹素？各向异性过滤又在做什么？**
A：三线性是两层各一次双线性，名义上 8 个纹素（相邻层邻域可能重叠），再做层间混合。AF 针对掠射角的长条足迹：按短轴选层，沿长轴取多个三线性样本再平均，比率 `ρ_max/ρ_min` 决定采样数，受 `maxAniso` 限制。AF 保持斜向清晰度，但成本随采样数增加。

**Q：Cubemap 怎么根据方向选面？和等距柱状图比有什么优势？**
A：取 `|dx|,|dy|,|dz|` 最大者命中对应正/负轴面；另外两个分量除以主轴绝对值，再映射到 `[0,1]`（注意各面的符号，见表格）。Cubemap 避免等距柱状图在极点的拉伸，采样直接、适合环境贴图和反射；棱边接缝来自各面独立 clamp，需要无缝滤波。图集渗色则是另一回事：先查是否误用 Repeat、双线性/三线性跨子图边界或 Mip 低层混合，修复靠 padding、ClampToEdge 或纹理数组。

**Q：为什么 sRGB 贴图做 Mipmap 会变暗？哪些贴图用 sRGB？**
A：Mipmap 平均应在**线性光照空间**做。若在 sRGB 编码值上直接平均，编码非线性会让结果偏暗；黑白棋盘在 sRGB 平均得 0.5，显示时解码成线性约 0.214，而正确线性平均 0.5 应编码成约 0.735。颜色贴图（albedo/emissive）用 sRGB 格式，法线、粗糙度、AO、高度等数据贴图保持线性，否则会破坏数值含义。

**Q：在 `if` 分支里调用 `texture()` 出现黑块或 LOD 跳变，为什么？**
A：隐式 LOD 依赖 2×2 Quad 内相邻像素的 UV 差；分支导致同 Quad 像素走不同路径，辅助像素的偏导不可靠，LOD 会跳变或返回异常。把采样移到分支外，或用 `textureGrad`/`textureLod` 显式指定导数/层级；`texelFetch` 不生成 Mip 也不依赖隐式导数。

**一句话记住：**

- 不透明靠 Z-Buffer，顺序随意；透明要排序、关深度写；排序无法解决循环遮挡。
- Early-Z 是优化不是保证；`discard`、写深度会拖后腿；先画不透明、从前到后。
- 双线性记住 `uW - 0.5`；缩小记住 Mipmap 多 1/3，LOD 来自 `log2 ρ`。
- 各向异性按短轴选层、沿长轴多点采样；Cubemap 看最大主轴、注意符号与无缝。
- sRGB 颜色在线性空间平均；法线/粗糙度不要当颜色贴图；分支采样用 `textureGrad`。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 玻璃后面的墙体凭空消失 | 半透明物体开了深度写，或先画近处玻璃再画远墙 | 不透明先画且写深度；半透明关深度写、按远到近排序；透明排序可用物体中心距离或逐三角形排序，交错透明考虑 OIT |
| 加了一句 `if (a < 0.5) discard;` 后帧率暴跌 | `discard`/`clip` 使 Early-Z 受限或失效，被遮挡区域仍执行 Shader | 把镂空物体与纯不透明场景分开批次，先画不透明、再画 Alpha Test；必要时用 Depth Prepass、Alpha-to-Coverage，并用 GPU 调试器确认 |
| 远景草地、棋盘格出现闪烁噪点与波纹 | 只开双线性，未生成或未启用 Mipmap；或纹理缩小严重但只用了最近邻 | 生成完整 Mip 链，缩小过滤用 `LINEAR_MIPMAP_LINEAR`（三线性），斜向地面开 AF；检查 LOD bias |
| 贴图边缘出现对侧像素渗色、图集接缝 | 图集/天空盒用了 Repeat，或双线性/三线性跨了子图边界，Mip 低层混合相邻子图 | 改用 ClampToEdge 并为图集留 2~4px padding；必要时用纹理数组/独立纹理；Cubemap 开无缝滤波 |
| `if (branch) texture(tex, uv)` 处出现黑块或 LOD 突变 | 分支发散导致 2×2 Quad 内隐式偏导失效 | 把采样移出分支；需要显式偏导时用 `textureGrad`，需要固定层用 `textureLod`；`texelFetch` 不做 Mip/隐式导数 |
| 颜色贴图经过 Mipmap 后越远越暗 | 在 sRGB 编码空间直接平均降采样，或纹理格式被当成线性数据 | 使用 `SRGB8_ALPHA8` 等 sRGB 格式，让硬件解码到线性空间再过滤；法线/粗糙度/AO/高度保持线性格式 |
| 远处 Z-fighting、贴花闪烁 | 近平面太小/远平面太大导致深度精度不足；共面几何重叠未做偏移 | 收紧 `n/f`，改用 32F + Reversed-Z；贴花用 polygon offset/深度偏移或独立深度层；检查 Reversed-Z 配套状态 |
| 接入 Reversed-Z 后全黑或全穿 | 只改了投影矩阵，深度测试仍 `LESS`、清屏仍 `1.0`，或只改了主 pass | 同步改 `GREATER`/`GREATER_OR_EQUAL`、清屏 `0.0`、浮点深度缓冲；检查阴影/后处理/手写深度比较 |
| 启用各向异性过滤后反而更糊或更慢 | AF 采样数/质量设置过高，或与 LOD bias、纹理压缩叠加；部分移动端实现差异大 | 逐档对比 1×/4×/8×/16×，观察带宽与帧时间；结合纹理分辨率与压缩格式；不要用 16× 掩盖错误的全屏 mip 设置 |
| 纹理上下颠倒、法线贴图方向怪 | V 轴/图像行序约定不一致；或法线贴图被当成 sRGB 处理 | 统一 UV 原点与图像翻转策略；在加载层处理一次，不要把翻转散落在 Shader；法线/数据贴图保持线性 |
| Cubemap 棱边出现接缝 | 各面独立采样，边缘被 clamp；或六个面方向符号/朝向不一致 | 开启无缝 cubemap 过滤；确认各面朝向与映射表；预过滤/生成 mip 时使用一致的跨面规则 |

### 排错命令与定位步骤

**第 1 步：先用 `rg` 把状态和采样配置翻出来。** 对“透明穿帮 / Z-fighting / 远处闪”这类问题，先确认代码里到底开了什么：

```bash
# 1) 深度测试、深度写、混合、剔除：透明与遮挡问题
rg -n "depthFunc|DepthFunc|depthWrite|DepthWrite|DepthMask|blendFunc|Blend|CullMode|cullFace" src
# 2) 纹理过滤、Mipmap、各向异性、sRGB 格式：闪烁/发糊/变暗问题
rg -n "minFilter|magFilter|generateMipmap|GenerateMipmaps|anisotropy|maxAniso|SRGB|sRGB|LinearMipmap|LOD" src
# 3) 两套深度约定是否混用
rg -n "Reversed|REVERSE_Z|GL_GREATER|GREATER_OR_EQUAL|clearDepth|ClearDepth" src
```

如果透明物体所在 pass 是 `depthWrite=true`，或者 `SRGB` 只出现在颜色格式里、却对数据贴图也用了它，基本可以先锁定方向。

**第 2 步：用采样器数值自检，排除半纹素/LOD 公式问题。** 把本章主代码保存为 `tex_sampler.py` 后运行下面的检查（也可以直接对照主程序输出）：

```python
from tex_sampler import build_mipmap_pyramid, sample_bilinear, sample_trilinear

tex = [
    [10.0, 20.0, 40.0, 80.0],
    [30.0, 50.0, 60.0, 100.0],
    [20.0, 40.0, 80.0, 90.0],
    [0.0, 20.0, 60.0, 40.0],
]
pyr = build_mipmap_pyramid(tex)
print("levels:", [f"{len(lv[0])}x{len(lv)}" for lv in pyr])  # ['4x4', '2x2', '1x1']
print("L0 bilinear:", round(sample_bilinear(pyr[0], 0.3125, 0.25), 4))  # 31.25
lod, val = sample_trilinear(pyr, 0.3125, 0.25, 1.2, 0.9, 0.2, 0.6)
print("trilinear LOD:", round(lod, 4), "value:", round(val, 4))  # 0.585 32.164
```

如果 `L0 bilinear` 是 `30.0`/`30.625` 之类，先查 `-0.5` 半纹素偏移或行列顺序；如果 `levels` 不是 `['4x4','2x2','1x1']`，查 Mipmap 生成循环和尺寸取整。

**第 3 步：用 GPU 调试器看“状态 + 资源 + 采样”。** 在 RenderDoc（Windows/Linux，支持 D3D11/12、Vulkan、OpenGL）或 NSight/PIX 里抓一帧：

- **透明/遮挡**：看该 draw call 的 blend、depth test、depth write、cull mode，以及深度缓冲内容和最终颜色；确认半透明 pass 是否真的关了深度写。
- **Mipmap/过滤**：看纹理资源是否有完整 mip 链、min/mag filter 与 maxAniso；在纹理查看器里切换 mip level，确认 Level 0 正常而低层是否被错误压缩/缺失。
- **LOD/分支**：在片元 Shader 里临时把 LOD 或 `dFdx/dFdy` 输出为颜色（调试通道），观察是否在边缘跳变；或改用 `textureGrad` 验证是否与隐式采样一致。
- **WebGL/WebGPU**：用浏览器调试工具、WebGL Inspector 或 Spector.js 检查纹理参数、mip 状态与 draw state；注意 `antialias` 只是请求，MSAA 与纹理过滤是两件事。

**第 4 步：用最小复现隔离 sRGB 与 Mipmap。** 如果“远处变暗”只在缩小后出现，做一个 2×2 或 4×4 黑白棋盘，直接用本章实战任务的脚本比较“sRGB 空间平均”和“线性空间平均再编码”的结果；若数值对了但实机仍暗，再查纹理格式、采样器 sRGB 状态与后处理是否重复做了 gamma。若“远处闪烁”只在缩小后出现，依次切换 `NEAREST`、`LINEAR`、`LINEAR_MIPMAP_LINEAR` 对照，就能区分是纹理过滤还是几何走样（MSAA）问题。

**第 5 步：对透明与遮挡做提交顺序实验。** 在最小场景里放三块不透明墙和一块玻璃，打印/抓帧确认：不透明 pass 是否先执行、透明 pass 是否按距离排序、深度写是否关闭。再临时调换两个透明物体的绘制顺序，观察结果是否变化——若变化，说明排序仍是关键路径，考虑更细的排序或 OIT。

### 工程实践建议

- **把采样器状态按材质集中管理**：`minFilter/magFilter/wrapS/wrapT/aniso/sRGB` 随材质配置，不要散落在各个 draw call；图集、UI、地形、天空盒各用一套明确的模板。
- **Mipmap 与格式规范化**：颜色贴图用 sRGB，数据贴图用线性；上传后生成完整 Mip 链；需要锐利度时用 LOD bias，而不是关掉 Mipmap。纹理压缩选择支持 sRGB 的格式，并在目标平台验证解码质量。
- **图集与 Cubemap 的边界处理**：图集留 padding、按需 clamp；Cubemap 开无缝过滤，预过滤/IBL 生成与运行时采样保持一致的跨面规则。
- **透明渲染分层**：先不透明（写深度、Early-Z 友好），再 Alpha Test（尽量单独批次或 Alpha-to-Coverage），最后透明（关深度写、排序、混合）；不要把所有东西塞进一个 pass 里指望排序。
- **深度与 Early-Z 工程化**：对 Overdraw 严重的场景做 Depth Prepass 或从前到后排序；Reversed-Z 必须整套状态一致；贴花/共面几何用 polygon offset，不要靠调近平面硬扛。
- **测量而不是猜**：用 RenderDoc/NSight 看纹理 mip、采样数、深度/颜色写入与带宽；对比 1×/4×/8×/16× AF、开/关 Mipmap、不同分辨率下的帧时间与显存；移动端尤其关注带宽与 tile 内存。
- **回归测试集**：准备色彩棋盘、斜向地面、图集、透明叠层、Cubemap 五个小场景；每次升级引擎/驱动/纹理压缩格式后跑一遍，能提前发现 sRGB、Mip 链、接缝与排序回归。

---

## 实战小任务

**任务：做一个 sRGB 感知的 Mipmap 对比（约 20 分钟）**

**目标**：用 2×2 黑白棋盘对比两种 Mipmap 构建方式——直接在 sRGB 编码值上平均（错误）与在线性光照空间平均再编码（正确）——量化“远处变暗”的程度，并解释为什么颜色贴图要用 sRGB 格式。

**步骤**：

1. （可选）把本章主代码保存为 `tex_sampler.py`，确认 `build_mipmap_pyramid` 与采样输出正常；本任务的核心代码不依赖它，可独立运行。
2. 新建 `srgb_mip_check.py`，写入以下代码并执行：

```python
def srgb_to_linear(c):
    """精确 sRGB 解码（IEC 61966-2-1）；c 是 [0,1] 编码值"""
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def linear_to_srgb(c):
    """精确 sRGB 编码；c 是 [0,1] 线性值"""
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1 / 2.4)) - 0.055

# 2x2 黑白棋盘：sRGB 编码值为 0/1，物理线性亮度也是 0/1
base = [[0.0, 1.0], [1.0, 0.0]]

# 错误：直接在 sRGB 编码空间做 2x2 平均
naive_encoded = sum(v for row in base for v in row) / 4.0
# 正确：先解码到线性空间平均，再编码回 sRGB 存储
linear_avg = sum(srgb_to_linear(v) for row in base for v in row) / 4.0
aware_encoded = linear_to_srgb(linear_avg)

naive_linear = srgb_to_linear(naive_encoded)
aware_linear = srgb_to_linear(aware_encoded)
print(f"naive mip1 encoded = {naive_encoded:.6f} -> linear = {naive_linear:.6f}")
print(f"aware mip1 encoded = {aware_encoded:.6f} -> linear = {aware_linear:.6f}")
print(f"naive/aware linear ratio = {naive_linear / linear_avg:.4f}")

assert abs(naive_linear - 0.214041) < 1e-5
assert abs(aware_linear - 0.500000) < 1e-6
assert abs(naive_linear / linear_avg - 0.4281) < 1e-3
print("SRGB MIP CHECK: PASS")
```

3. 运行：

```bash
python srgb_mip_check.py
```

**预期输出**：

```text
naive mip1 encoded = 0.500000 -> linear = 0.214041
aware mip1 encoded = 0.735357 -> linear = 0.500000
naive/aware linear ratio = 0.4281
SRGB MIP CHECK: PASS
```

**验收标准**：

- 能解释两行结果：错误路径把 `0.5` 当作 sRGB 存储，显示时解码成线性 `0.214`；正确路径在线性空间平均得到 `0.5`，编码回 sRGB 存储为 `0.735357`，显示时再解码回 `0.5`。
- `naive/aware linear ratio ≈ 0.4281`：错误路径的显示亮度只有正确值的约 43%，缩小后肉眼会明显变暗。
- 断言全部通过并输出 `SRGB MIP CHECK: PASS`。
- 能说出哪些贴图应该用 sRGB：albedo/emissive 等颜色贴图；法线、粗糙度、金属度、AO、高度、遮罩等数据贴图保持线性；alpha 通道通常不参与 sRGB 编码（以格式规范为准）。

**可选扩展**：

- 把精确 sRGB 换回练习 1 的 `γ = 2.2` 近似，对比数值（错误路径约 `0.2176`，正确路径约 `0.5`，编码值约 `0.7297`），理解“近似够用但精确更稳”。
- 把棋盘换成 4×4 渐变，分别用“sRGB 空间逐级平均”和“线性空间逐级平均再编码”生成完整 Mip 链，打印每级最大亮度差。
- 在真实引擎里用同一张颜色贴图分别以 sRGB 与线性格式导入，缩小到远处观察亮度；再换一张法线贴图验证“法线不能当 sRGB”。
- 把双线性过滤也改成“先解码纹素、在线性空间插值、再编码”，与硬件 sRGB 纹理路径对照，理解硬件在哪些环节替你做了线性化。

---

## 本章小结

- **可见性**：画家算法会被循环遮挡和穿插击败；Z-Buffer 逐像素保存/比较深度，对不透明物体顺序无关。半透明必须关深度写、远到近排序，或使用 OIT，不能只靠全局排序。
- **Early-Z 与 Hi-Z**：Early-Z 在着色前剔除被遮挡片元，`discard`、写深度等会影响它；Depth Prepass、从前到后排序、Alpha Test 分离是常用手段。Hi-Z 按 tile 存最远（Reversed-Z 为最近）深度，整块拒绝被遮挡区域。它们是优化，不是 API 保证，需用调试器验证。
- **纹理采样**：双线性记住半纹素偏移 `uW - 0.5` 与四邻域权重；环绕模式、图集 padding、ClampToEdge 决定边缘是否渗色；放大/缩小要分开选过滤模式。
- **Mipmap 与 LOD**：金字塔额外占约 1/3 显存；LOD 由 2×2 Quad 的 UV 偏导估计，`L = log2 ρ`；三线性在两层双线性之间按小数部分混合；隐式导数在分支内不可靠，用 `textureGrad`/`textureLod`。
- **各向异性与 Cubemap**：Mipmap 的正方形足迹在掠射角过糊；AF 按短轴定层、沿长轴多点采样，成本随采样数增长。Cubemap 用最大主轴选面，注意各面符号与无缝滤波。
- **颜色与排错**：sRGB 颜色在线性空间平均，否则 Mipmap 会变暗；数据贴图保持线性。遇到问题先查状态（`rg`），再用采样器数值自检，最后用 RenderDoc/NSight 看资源与深度/采样状态；最小复现比盯着大图有效。

至此，我们已经能画出无遮挡错误、贴图丝滑的三维几何体。但它们还没有光影。下一章将正式点燃灯光：**Lambert 与 Blinn-Phong 局部光照、法线矩阵 `(M⁻¹)ᵀ` 推导、切线空间 TBN 与法线贴图，以及 Shadow Mapping 阴影技术**。

---

## 动手练习与思考题

**练习 1（sRGB 纹理 Mipmap 变暗）**：考虑一张 1D 黑白相间棋盘格贴图，相邻纹素在 sRGB 空间的值为 `0.0` 和 `1.0`（对应线性亮度仍为 `0.0` 和 `1.0`）。用 `γ = 2.2` 近似，比较“在线性空间求平均再编码回 sRGB”与“直接在 sRGB 空间求平均再解码到屏幕发光”两种做法的物理亮度差多少。

<details>
<summary>参考答案与解题思路</summary>

1. **正确（线性空间平均）**：物理平均亮度为 `(0.0 + 1.0) / 2 = 0.5`；编码回 sRGB 存储约为 `0.5^(1/2.2) ≈ 0.7297`。显示时再解码，回到线性 `0.5`。
2. **错误（sRGB 直接平均）**：先算出编码平均值 `0.5` 并当作 sRGB 存入 Mipmap；显示时解码为物理亮度 `0.5^2.2 ≈ 0.2176`。

错误路径的显示亮度只有正确值 `0.5` 的约 `43.5%`（约 2.3 倍变暗）。这就是颜色贴图必须声明为 sRGB 格式、而不能当线性数据直接平均的原因；法线、粗糙度等非颜色数据则应保持线性，避免数值被错误解码。

</details>

**练习 2（显存预算）**：一张 `2048×2048` 的 RGBA8（每像素 4 字节）纹理，分别计算：（a）仅 Level 0 占用的显存；（b）完整 Mipmap 金字塔（直达 `1×1`）精确占用的总字节数与相对 Level 0 的比例。

<details>
<summary>参考答案与解题思路</summary>

- （a）Level 0：`2048 × 2048 × 4 = 16,777,216` 字节，即 **16 MiB**。
- （b）完整 Mipmap 共 12 层（`2048=2^11` 到 `1=2^0`），像素总数为等比数列：

$$
\sum_{k=0}^{11}4^k=\frac{4^{12}-1}{4-1}=\frac{16{,}777{,}216-1}{3}=5{,}592{,}405\ \text{pixels}
$$

乘以每像素 4 字节得 `22,369,620` 字节（约 **21.333 MiB**），是 Level 0 的 `4/3 ≈ 1.3333` 倍。实际引擎还会按行对齐、压缩格式和 mip 层数取整，字节数可能略有不同，但“额外约 1/3”的结论不变。

</details>

**练习 3（各向异性比率与 Mip 层级）**：某地面片元经 GPU Quad 偏导数测得纹素空间偏导为 `(∂u/∂x, ∂v/∂x) = (2, 0)` 和 `(∂u/∂y, ∂v/∂y) = (0, 12)`。求：（a）普通三线性 Mipmap 选用的连续层级 `L_iso`；（b）各向异性过滤应选择的基底层级 `L_aniso` 及理论所需采样数 `N`。

<details>
<summary>参考答案与解题思路</summary>

两个方向 footprint 长度分别为 `ρ_x = 2`、`ρ_y = 12`。

- （a）普通三线性取最大值：`ρ_max = 12`，所以 `L_iso = log2 12 ≈ 3.585`。这会把横轴方向（只跨 2 个纹素）也糊掉约 6 倍。
- （b）各向异性过滤按短轴定层：`ρ_min = 2`，所以 `L_aniso = log2 2 = 1.0`；沿长轴需要 `N = ceil(12/2) = 6` 次采样（实际受 `maxAniso` 限制，常见为 4×/8×/16×）。

若硬件 `maxAniso = 4`，则实际只能取约 4 个样本，长轴仍会有一定走样；这时可提高 `maxAniso`、调整 LOD bias，或从场景/纹理分辨率层面减少压缩比。

</details>

**练习 4（Early-Z 与提交顺序）**：屏幕同一像素先后收到 3 个不透明三角形，深度依次为 `0.9`（远墙）、`0.5`（中柱）、`0.2`（近门），均不调用 `discard`。对比“远→近”与“近→远”两种提交顺序下，启用 Early-Z 时分别执行了几次片元着色器？

<details>
<summary>参考答案与解题思路</summary>

- **远 → 近提交**：`0.9 < 1.0` 通过（着色第 1 次）；`0.5 < 0.9` 通过（第 2 次）；`0.2 < 0.5` 通过（第 3 次）。Early-Z 每次都放行，共执行 **3 次**着色器，基本没有省下 Overdraw。
- **近 → 远提交**：`0.2 < 1.0` 通过（第 1 次，深度写入 `0.2`）；`0.5 < 0.2` 失败（跳过着色）；`0.9 < 0.2` 失败（跳过着色）。共仅执行 **1 次**着色器，省下约 67% 的片元着色开销。

这就是引擎做 Depth Prepass 或从前到后排序的直接动机。注意：如果材质里有 `discard` 或写深度，Early-Z 的收益会被削弱，需另行处理。

</details>

