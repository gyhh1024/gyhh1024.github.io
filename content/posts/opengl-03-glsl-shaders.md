---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 3
series_title: OpenGL
tags: [OpenGL, GLSL, 着色器, 透视插值, UBO, std140]
title: OpenGL 03 · GLSL 着色器语言、数据传递与热重载
summary: 剖析 GLSL 编译链接与透视校正重心插值推导，图解 UBO std140 字节对齐规则与 SSBO 对比，封装支持文件变更热重载的 RAII Shader C++ 类。
---

## 本章目标与前置知识

前一章我们把着色器源码硬编码成 C++ 原始字符串，仅完成了一次“位置直通 + 颜色直通”。但在真实渲染工程里，着色器是与 C++ 主程序并行迭代的独立计算核心：开发者不仅要管理复杂的编译链接错误诊断、在多着色器之间高效共享摄像机矩阵与光照参数，还要理解顶点着色器输出变量究竟是怎样经过光栅化器插值送到片段着色器的。

学完本章，你应当能够：

- 说清 GLSL 从文本源码经前端校验、驱动中间表示（IR）到 GPU 原生机器码（ISA）的编译链接过程，以及输入输出接口匹配规则。
- 从三维投影几何严格推导出**透视校正重心插值（Perspective-Correct Interpolation）**公式，代入具体深度数值对比它与屏幕线性插值的差异，并准确选用 `smooth`、`flat`、`noperspective` 限定符。
- 掌握 **Uniform、UBO（Uniform Buffer Object）与 SSBO（Shader Storage Buffer Object）** 的分工边界，能够对任意 GLSL `std140` 结构体逐字节手算偏移与填充，并对比 `std430`。
- 用现代 C++17 编写一个具备 **RAII 资源释放、移动语义、Uniform 位置缓存与文件时间戳热重载** 的生产级 `Shader` 类，并跑通一个实时 GLSL 渐变动画程序。

**前置知识**：第 1 章的调试回调、第 2 章的 VAO/VBO 数据流与 NDC/光栅化概念、基本二维线性插值与 C++17 `std::filesystem`。

## GLSL 编译链接流程与错误诊断机制

不同于 C++ 在你本机编译成 x86-64/ARM 二进制可执行文件，GLSL（OpenGL Shading Language）是一门**运行期由显卡驱动即时编译（JIT）**的类 C 语言。原因很直观：不同厂商、甚至同一厂商不同代次的 GPU 微架构指令集（GCN / RDNA / Ampere / Ada）完全不同。只有运行在用户电脑上的驱动，才知道怎样把 `#version 430 core` 源码翻译成最优的硬件 ISA。

完整的编译链接生命周期分为两层：

1. **阶段编译（Shader Compilation）**：`glCreateShader` → `glShaderSource` → `glCompileShader`。驱动词法/语法分析单个阶段（如 Vertex 或 Fragment），检查类型、内置变量与语法错误；用 `glGetShaderiv(id, GL_COMPILE_STATUS, &ok)` 与 `glGetShaderInfoLog` 取回诊断日志。
2. **程序链接（Program Linking）**：`glCreateProgram` → `glAttachShader` → `glLinkProgram`。驱动把多个阶段焊成一个可执行管线程序，并执行跨阶段契约校验：例如顶点着色器的 `out vec3 vColor;` 与片段着色器的 `in vec3 vColor;` 类型与名称是否精确匹配、是否超出硬件插值寄存器上限、分配 `uniform` 槽位。失败时用 `glGetProgramiv(..., GL_LINK_STATUS, ...)` 取回日志。

> [!TIP]
> 在 OpenGL 4.1+ 及现代 Vulkan 中，还支持把 GLSL 预先离线编译为二进制中间字节码 **SPIR-V**（OpenGL 4.6 的 `glSpecializeShader` 可直接加载 SPIR-V），从而大幅降低游戏启动时的驱动编译卡顿并隐藏原始着色器文本。

此外，GLSL 的向量与矩阵运算为图形硬件原生定制：支持**分量重排（Swizzling）**如 `color.bgr` 或 `pos.xyxy`，所有 `vec`/`mat` 默认遵循**列主序（Column-Major）**存储（`mat[col][row]` 表示第 `col` 列第 `row` 行），这一点与 OpenGL 和 GLM 数学库完全一致，在向驱动上传矩阵或对齐 UBO 时至关重要。

## 顶点到片段的数据桥梁：透视校正重心插值

当顶点着色器输出三个顶点属性（如颜色、UV 坐标或法线）后，光栅化器需要为三角形内部成千上万个像素中心各生成一份插值后的属性。先看二维屏幕上的**重心坐标（Barycentric Coordinates）**：

对屏幕三角形 $\triangle ABC$ 内部任意点 $P$，存在唯一一组非负权重 $(\alpha, \beta, \gamma)$ 满足 $\alpha + \beta + \gamma = 1$ 且：

$$
P = \alpha A + \beta B + \gamma C
$$

其几何含义恰好是三个子三角形面积（或上一章的有向边函数值）占总面积之比：

$$
\alpha = \frac{E(B, C, P)}{E(A, B, C)}, \quad \beta = \frac{E(C, A, P)}{E(A, B, C)}, \quad \gamma = \frac{E(A, B, P)}{E(A, B, C)}
$$

### 为什么屏幕空间直接线性插值是错的？

对于纯 2D 图形（所有顶点深度 $z$ 相等、裁剪坐标 $w = 1$），直接用 $\phi(P) = \alpha \phi_A + \beta \phi_B + \gamma \phi_C$ 插值完全正确。但一旦进入 **3D 透视投影**，近大远小的透视除法（除以裁剪空间 $w = -z_{\text{view}}$）破坏了仿射线性关系！

如果直接在屏幕空间等距插值纹理坐标 $u$，贴在一面斜向远处延伸的地板上的棋盘格纹理，会在三角形对角线处出现明显的**扭曲折痕（Affine Texture Mapping 伪影）**。要证明正确的插值公式，必须回到投影前的观察空间：只有 $\phi / w$ 与 $1/w$ 在屏幕空间才是严格仿射线性的（可由透视投影双曲线方程严格导出）。因此 GPU 硬件自动对 `smooth` 属性执行**透视校正插值（Perspective-Correct Interpolation）**：

$$
\phi(P) = \frac{\alpha \dfrac{\phi_A}{w_A} + \beta \dfrac{\phi_B}{w_B} + \gamma \dfrac{\phi_C}{w_C}}{\alpha \dfrac{1}{w_A} + \beta \dfrac{1}{w_B} + \gamma \dfrac{1}{w_C}} = \frac{\text{lerp}_{\text{screen}}(\phi / w)}{\text{lerp}_{\text{screen}}(1 / w)}
$$

让我们代入具体数字亲眼看看差距有多夸张！考虑一条从近处延伸向远处的线段（一维退化情形，权重 $1-t$ 与 $t$）：
- 顶点 $A$：屏幕 $x = 0$，观察空间深度 $z_A = -1 \implies w_A = 1$，属性 $u_A = 0$；
- 顶点 $B$：屏幕 $x = 100$，观察空间深度 $z_B = -5 \implies w_B = 5$，属性 $u_B = 1$。

取屏幕中点（$t = 0.5$，即 $x = 50$）：
- **错误的屏幕线性插值**：直接得 $u_{\text{linear}} = 0.5$。
- **正确的透视校正插值**：先算分母插值后的 $1/w$：

$$
\frac{1}{w} = 0.5 \times \frac{1}{1} + 0.5 \times \frac{1}{5} = 0.6 \implies w = -z = \frac{1}{0.6} \approx 1.6667
$$

再算分子并相除：

$$
u_{\text{persp}} = \frac{0.5 \times \dfrac{0}{1} + 0.5 \times \dfrac{1}{5}}{0.6} = \frac{0.1}{0.6} \approx \mathbf{0.1667}
$$

看到了吗？在屏幕上虽然走了一半像素，但因为远端被大幅压缩，真实三维线段上其实才走过 **$1/6$**！同样的计算给出 $t = 0.25$ 与 $t = 0.75$ 处的对照表：

| 屏幕比例 $t$ | 屏幕线性 $u_{\text{linear}}$ | 插值深度 $z = -1 / \text{lerp}(1/w)$ | 透视校正 $u_{\text{persp}}$ | 误差 $\|u_{\text{lin}} - u_{\text{persp}}\|$ |
| --- | --- | --- | --- | --- |
| `0.00` | `0.0000` | `-1.0000` | `0.0000` | `0.0000` |
| `0.25` | `0.2500` | `-1.2500` | `0.0625` | `0.1875` |
| `0.50` | `0.5000` | `-1.6667` | `0.1667` | `0.3333` |
| `0.75` | `0.7500` | `-2.5000` | `0.3750` | `0.3750` |
| `1.00` | `1.0000` | `-5.0000` | `1.0000` | `0.0000` |

```svg
<!-- caption: 图 3-1：透视校正插值（smooth）与屏幕空间仿射线性插值（noperspective）曲线对比 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="270" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">深度差异（wA=1, wB=5）下的插值曲线：透视校正 vs 屏幕线性</text>

  <!-- Left: Coordinate plot x: 76..356 (w=280), y: 218..58 (h=160) -->
  <rect x="30" y="42" width="356" height="208" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- Grid lines -->
  <g stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3">
    <line x1="76" y1="178" x2="356" y2="178"/>
    <line x1="76" y1="138" x2="356" y2="138"/>
    <line x1="76" y1="98" x2="356" y2="98"/>
    <line x1="146" y1="58" x2="146" y2="218"/>
    <line x1="216" y1="58" x2="216" y2="218"/>
    <line x1="286" y1="58" x2="286" y2="218"/>
  </g>
  <!-- Axes -->
  <line x1="76" y1="218" x2="356" y2="218" stroke="var(--svg-ink)" stroke-width="1.3"/>
  <line x1="76" y1="58" x2="76" y2="218" stroke="var(--svg-ink)" stroke-width="1.3"/>

  <!-- Screen-linear diagonal: (76,218) -> (356,58) -->
  <line x1="76" y1="218" x2="356" y2="58" stroke="var(--svg-rose)" stroke-width="2" stroke-dasharray="6 4"/>
  <!-- Perspective-correct curve: u(t) = 0.2t / (1 - 0.8t) -->
  <!-- t=0:(76,218), 0.1:(104,214.5), 0.25:(146,208), 0.4:(188,199.2), 0.5:(216,191.3), 0.6:(244,181.1), 0.75:(286,158), 0.85:(314,133), 0.9:(328,115.1), 0.95:(342,90), 1.0:(356,58) -->
  <polyline fill="none" stroke="var(--svg-accent)" stroke-width="2.5"
    points="76,218 104,214.5 146,208 188,199.2 216,191.3 244,181.1 286,158 314,133 328,115.1 342,90 356,58"/>

  <!-- Error bar at t=0.5 -->
  <line x1="216" y1="138" x2="216" y2="191.3" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="2 2"/>
  <circle cx="216" cy="138" r="4" fill="var(--svg-rose)"/>
  <circle cx="216" cy="191.3" r="4" fill="var(--svg-accent)"/>
  <text x="224" y="131" font-size="9.5" fill="var(--svg-rose)" font-family="var(--font-mono)">0.500</text>
  <text x="224" y="198" font-size="9.5" fill="var(--svg-accent)" font-family="var(--font-mono)">0.167</text>
  <text x="190" y="168" font-size="9.2" font-weight="700" fill="var(--svg-amber)" text-anchor="end">Δ=0.333</text>

  <!-- Axis ticks -->
  <g font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">
    <text x="76" y="232" text-anchor="middle">0</text>
    <text x="146" y="232" text-anchor="middle">0.25</text>
    <text x="216" y="232" text-anchor="middle">0.50</text>
    <text x="286" y="232" text-anchor="middle">0.75</text>
    <text x="356" y="232" text-anchor="middle">1.0</text>
    <text x="216" y="245" text-anchor="middle" font-family="var(--font-sans)">屏幕插值比例 t</text>

    <text x="70" y="221" text-anchor="end">0</text>
    <text x="70" y="141" text-anchor="end">0.5</text>
    <text x="70" y="61" text-anchor="end">1.0</text>
  </g>
  <!-- Legend -->
  <line x1="90" y1="68" x2="112" y2="68" stroke="var(--svg-rose)" stroke-width="2" stroke-dasharray="5 3"/>
  <text x="118" y="72" font-size="10" fill="var(--svg-ink)">noperspective (屏幕线性)</text>
  <line x1="90" y1="84" x2="112" y2="84" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <text x="118" y="88" font-size="10" fill="var(--svg-ink)">smooth (透视校正)</text>

  <!-- Right: Visual checkerboard strip comparison -->
  <rect x="404" y="42" width="326" height="208" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="567" y="64" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">一维贴图等分带投影对比（视觉直观）</text>

  <!-- Wrong linear bar -->
  <text x="424" y="92" font-size="10.5" font-weight="700" fill="var(--svg-rose)">noperspective（错误：远端不压缩，拉伸失真）</text>
  <!-- 8 equal segments x=424..710 (w=286, each=35.75) -->
  <g stroke="var(--svg-border)" stroke-width="0.8">
    <rect x="424" y="102" width="35.75" height="36" fill="var(--svg-rose-soft)"/>
    <rect x="459.75" y="102" width="35.75" height="36" fill="var(--svg-surface-alt)"/>
    <rect x="495.5" y="102" width="35.75" height="36" fill="var(--svg-rose-soft)"/>
    <rect x="531.25" y="102" width="35.75" height="36" fill="var(--svg-surface-alt)"/>
    <rect x="567" y="102" width="35.75" height="36" fill="var(--svg-rose-soft)"/>
    <rect x="602.75" y="102" width="35.75" height="36" fill="var(--svg-surface-alt)"/>
    <rect x="638.5" y="102" width="35.75" height="36" fill="var(--svg-rose-soft)"/>
    <rect x="674.25" y="102" width="35.75" height="36" fill="var(--svg-surface-alt)"/>
  </g>

  <!-- Correct perspective bar: inverse of u=0.2t/(1-0.8t) => t = u / (0.2 + 0.8u) -->
  <!-- u=0:0, 0.125:0.4167, 0.25:0.625, 0.375:0.75, 0.5:0.8333, 0.625:0.8929, 0.75:0.9375, 0.875:0.9722, 1.0:1.0 -->
  <!-- x = 424 + t*286 -->
  <text x="424" y="164" font-size="10.5" font-weight="700" fill="var(--svg-accent)">smooth（正确：近宽远窄，符合真实透视）</text>
  <g stroke="var(--svg-border)" stroke-width="0.8">
    <rect x="424" y="174" width="119.2" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="543.2" y="174" width="59.6" height="36" fill="var(--svg-surface-alt)"/>
    <rect x="602.8" y="174" width="35.7" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="638.5" y="174" width="23.8" height="36" fill="var(--svg-surface-alt)"/>
    <rect x="662.3" y="174" width="17.9" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="680.2" y="174" width="12.7" height="36" fill="var(--svg-surface-alt)"/>
    <rect x="692.9" y="174" width="9.9" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="702.8" y="174" width="7.2" height="36" fill="var(--svg-surface-alt)"/>
  </g>
  <text x="424" y="228" font-size="9.5" fill="var(--svg-muted)">近端 A (z=-1, u=0)</text>
  <text x="710" y="228" font-size="9.5" text-anchor="end" fill="var(--svg-muted)">远端 B (z=-5, u=1)</text>
</svg>
```

### 三种插值限定符

GLSL 提供了三种控制跨阶段数据传递的限定符（**顶点输出与片段输入的限定符必须一致**）：

| 限定符 | 行为 | 典型用途 |
| --- | --- | --- |
| `smooth`（默认） | 按上面的公式做透视校正重心插值 | UV 坐标、世界法线、光照颜色、切线 |
| `noperspective` | 跳过 $1/w$ 除法，直接在屏幕空间做仿射线性插值 | 屏幕空间调试网格、某些 2D UI 覆盖效果（可略省指令） |
| `flat` | **不做任何插值**，整个三角形全部片段统一取“激发顶点（Provoking Vertex，默认最后一个顶点）”的值 | 平面着色（Flat Shading）、整数 ID / 材质索引（**整型 `in/out` 变量强制要求 `flat`**） |

## Uniform、UBO、`std140` 字节对齐与 SSBO

除了随每个顶点变化的属性，着色器还需要读取对整次 DrawCall 恒定不变的全局参数，例如变换矩阵 `uModel`、摄像机位置 `uViewPos`、时间 `uTime`。

### 传统 Uniform 的局限

普通 `uniform` 绑定在**单个着色器程序**名下。若场景有 100 个不同的材质着色器，每帧摄像机移动后，CPU 不得不轮流 `glUseProgram` 并调用 100 次 `glUniformMatrix4fv` 重复上传完全相同的 `view` 与 `projection` 矩阵。这不仅增加了状态切换，还让多着色器之间难以共享大块参数。

### UBO（Uniform Buffer Object）与 `std140` 对齐规则

**UBO** 把一堆跨着色器共享的 `uniform` 打包放进一个普通的 GPU 缓冲对象（`GL_UNIFORM_BUFFER`），然后挂载到一个全局**绑定点（Binding Point，例如 `binding = 0`）**。所有声明了 `layout (std140, binding = 0) uniform CameraBlock { ... };` 的着色器，每帧只需要对 UBO 做**一次** `glBufferSubData` 更新，全场景 100 个着色器立刻同步生效！

为了保证 C++ CPU 结构体和所有显卡驱动的 GLSL 布局严格一致，**必须显式指定内存布局标准 `std140`**。记住它的四条核心铁律（单位为字节，标量 $N = 4$ 字节）：

1. **标量**（`float`, `int`, `uint`, `bool`）：基准对齐 = **$4$**（注意 GLSL 中 `bool` 也占 4 字节，绝非 C++ 的 1 字节！）。
2. **`vec2`**：基准对齐 = **$8$**（$2N$）。
3. **`vec3` 与 `vec4`**：基准对齐 = **$16$**（$4N$）！**`vec3` 是最容易踩坑的地方：它虽然只占 12 字节，但起始偏移必须对齐到 16 的倍数！**
4. **数组元素与嵌套结构体**：无论元素原本是 `float` 还是 `vec2`，在 `std140` 中，**数组每个元素和嵌套结构体的基准对齐一律向上取整到 `vec4` 的对齐，即 `16` 字节**！`mat4` 等价于 4 个连续 `vec4` 列向量，占 $4 \times 16 = 64$ 字节，对齐 16。

下面手算一个极易写错的复合 `std140` 块（包含 `float`、`vec3`、`float[3]`、`mat4`）：

```glsl
layout (std140, binding = 0) uniform SceneParams {
    float uTime;       // 标量: 对齐4, 大小4
    vec3  uSunDir;     // 向量: 对齐16, 大小12
    float uGain;       // 标量: 对齐4, 大小4
    float uWeights[3]; // 数组: 每个元素向上取整到16字节!
    mat4  uViewProj;   // 4 列 vec4: 对齐16, 大小64
};
```

逐字段验证偏移与空洞（Padding）：

```svg
<!-- caption: 图 3-2：GLSL UBO std140 内存布局逐字节对齐与 Padding 空洞手算图 -->
<svg viewBox="0 0 760 286" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="286" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">std140 块内存布局图解（每行严格 16 字节 = 4 × float 槽位）</text>

  <!-- Column headers: byte offset inside 16-byte row; x=116..660 => 544px => 136px per 4B float -->
  <g font-size="10.5" font-family="var(--font-mono)" fill="var(--svg-muted)" text-anchor="middle">
    <text x="184" y="48">+0 .. +3</text>
    <text x="320" y="48">+4 .. +7</text>
    <text x="456" y="48">+8 .. +11</text>
    <text x="592" y="48">+12 .. +15</text>
    <text x="706" y="48">行说明</text>
  </g>

  <!-- Row 0: offset 0..15 -->
  <text x="106" y="79" text-anchor="end" font-size="11" font-family="var(--font-mono)" fill="var(--svg-ink)">000</text>
  <rect x="116" y="58" width="136" height="32" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="184" y="78" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">uTime (4B)</text>
  <rect x="252" y="58" width="408" height="32" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="456" y="78" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Padding 空洞 (12B) — 下一个 vec3 必须对齐 16</text>
  <text x="706" y="78" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">浪费 12B</text>

  <!-- Row 1: offset 16..31 (uSunDir packed with uGain!) -->
  <text x="106" y="117" text-anchor="end" font-size="11" font-family="var(--font-mono)" fill="var(--svg-ink)">016</text>
  <rect x="116" y="96" width="408" height="32" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="320" y="116" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">uSunDir.xyz (12B, 偏移 16)</text>
  <rect x="524" y="96" width="136" height="32" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="592" y="116" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">uGain (4B)</text>
  <text x="706" y="116" text-anchor="middle" font-size="9.5" fill="var(--svg-green)">紧致塞满!</text>

  <!-- Row 2..4: float uWeights[3] -> stride 16 per element! -->
  <text x="106" y="155" text-anchor="end" font-size="11" font-family="var(--font-mono)" fill="var(--svg-ink)">032</text>
  <rect x="116" y="134" width="136" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="184" y="153" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">uWeights[0]</text>
  <rect x="252" y="134" width="408" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.1" stroke-dasharray="4 3"/>
  <text x="456" y="153" text-anchor="middle" font-size="9.8" fill="var(--svg-muted)">数组步长强制 16B，此处填充 12B</text>
  <text x="706" y="153" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">浪费 12B</text>

  <text x="106" y="191" text-anchor="end" font-size="11" font-family="var(--font-mono)" fill="var(--svg-ink)">048</text>
  <rect x="116" y="170" width="136" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="184" y="189" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">uWeights[1]</text>
  <rect x="252" y="170" width="408" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.1" stroke-dasharray="4 3"/>
  <text x="456" y="189" text-anchor="middle" font-size="9.8" fill="var(--svg-muted)">数组步长强制 16B，此处填充 12B</text>
  <text x="706" y="189" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">浪费 12B</text>

  <text x="106" y="227" text-anchor="end" font-size="11" font-family="var(--font-mono)" fill="var(--svg-ink)">064</text>
  <rect x="116" y="206" width="136" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="184" y="225" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">uWeights[2]</text>
  <rect x="252" y="206" width="408" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.1" stroke-dasharray="4 3"/>
  <text x="456" y="225" text-anchor="middle" font-size="9.8" fill="var(--svg-muted)">数组步长强制 16B，此处填充 12B</text>
  <text x="706" y="225" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">浪费 12B</text>

  <!-- Row 5: uViewProj (64 bytes from 80 to 143) -->
  <text x="106" y="264" text-anchor="end" font-size="11" font-family="var(--font-mono)" fill="var(--svg-ink)">080</text>
  <rect x="116" y="242" width="544" height="32" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="388" y="262" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">uViewProj (mat4 = 4 × vec4 = 64B, 覆盖 080..143)</text>
  <text x="706" y="262" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">总计 144B</text>
</svg>
```

留意图 3-2 里第 `016` 行和 `032..064` 行这两个绝佳细节：
- `uGain` 标量的基准对齐是 4，紧随 `uSunDir`（占用 `16..27`）之后，刚好能塞进 `28..31` 那个 4 字节空位里，实现零浪费！
- 反过来，`uWeights[3]` 如果是 `std140`，总占用高达 **$3 \times 16 = 48$ 字节**（实际有效数据仅 12 字节）；这也是工业界常把 C++ 端 `vec3 + float` 显式打包成 `vec4`，以及避免在 UBO 里放标量数组的原因。整个 `SceneParams` 块总大小为 `80 + 64 = 144` 字节。

### UBO vs SSBO 对比

OpenGL 4.3 引入了更强大的 **SSBO（Shader Storage Buffer Object，目标 `GL_SHADER_STORAGE_BUFFER`）**。两者对比如下：

| 对比维度 | UBO (`uniform` 块) | SSBO (`buffer` 块，GL 4.3+) |
| --- | --- | --- |
| 访问权限 | 着色器内**只读** | 着色器内**可读写**（支持原子操作 `atomicAdd`） |
| 最小保证容量 | 仅 **16 KB**（驱动常给 64 KB） | 至少 **128 MB**（实际可达显存上限） |
| 运行时不定长数组 | 不支持 | 支持末尾 `Particle items[];` + `.length()` |
| 常用布局标准 | `std140` | `std430`（标量数组步长仅 4B，不再强行膨胀到 16B！） |
| 访问速度 | 硬件常量缓存广播极快 | 走通用 L1/L2 显存路径，略慢于小 UBO |

因此经验法则是：**小而高频广播的只读数据（矩阵、光源头信息）用 UBO；大规模颗粒数组、聚类剔除列表、GPU 计算中间结果用 SSBO。**

## 工程封装：支持热重载的 RAII `Shader` 类

手动写 `glCreateShader` 很容易泄漏句柄或忘记检查错误，而且在调光照参数或曲线动画时，每次改一行 GLSL 都要重新编译 C++ 会极大拖慢开发节奏。下面我们封装一个完整的 `Shader.hpp`，具备：
- **RAII 析构释放**，禁用拷贝构造/赋值，支持**移动语义**（防止双倍 `glDeleteProgram`）；
- **Uniform 位置哈希缓存**（`glGetUniformLocation` 反复查询驱动字符串表会产生开销）；
- **文件修改时间戳检测热重载（`reloadIfChanged`）**：只需把你的 `.vert` 和 `.frag` 保存在磁盘上，保存瞬间就能在不重启程序的情况下原子替换 GPU 着色器程序——而且**只有新版本编译链接全部成功时才替换旧 `m_program`**，写错语法时旧画面保持完好并在终端精准打印行号错误！

```cpp
// Shader.hpp — 现代 C++17 RAII + 移动语义 + Uniform 缓存 + 文件监听热重载
#pragma once

#include <glad/glad.h>

#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <unordered_map>
#include <utility>

class Shader {
public:
    Shader() = default;

    Shader(const std::filesystem::path& vertPath,
           const std::filesystem::path& fragPath)
        : m_vertPath(vertPath), m_fragPath(fragPath) {
        if (compileAndLink(false)) {
            m_vertTime = safeLastWriteTime(m_vertPath);
            m_fragTime = safeLastWriteTime(m_fragPath);
        }
    }

    ~Shader() { release(); }

    // 禁用拷贝，避免两个对象析构时重复删除同一 OpenGL Program ID
    Shader(const Shader&) = delete;
    Shader& operator=(const Shader&) = delete;

    // 启用移动语义，方便放入 std::vector 或热交换
    Shader(Shader&& other) noexcept
        : m_program(std::exchange(other.m_program, 0)),
          m_vertPath(std::move(other.m_vertPath)),
          m_fragPath(std::move(other.m_fragPath)),
          m_vertTime(other.m_vertTime),
          m_fragTime(other.m_fragTime),
          m_uniformCache(std::move(other.m_uniformCache)) {}

    Shader& operator=(Shader&& other) noexcept {
        if (this != &other) {
            release();
            m_program      = std::exchange(other.m_program, 0);
            m_vertPath     = std::move(other.m_vertPath);
            m_fragPath     = std::move(other.m_fragPath);
            m_vertTime     = other.m_vertTime;
            m_fragTime     = other.m_fragTime;
            m_uniformCache = std::move(other.m_uniformCache);
        }
        return *this;
    }

    bool valid() const { return m_program != 0; }
    GLuint id() const { return m_program; }
    void use() const { glUseProgram(m_program); }

    // 每隔若干帧或按需调用：检测到磁盘文件修改即尝试原子热重载
    bool reloadIfChanged() {
        const auto vt = safeLastWriteTime(m_vertPath);
        const auto ft = safeLastWriteTime(m_fragPath);
        if (vt == m_vertTime && ft == m_fragTime) {
            return false;
        }
        m_vertTime = vt;
        m_fragTime = ft;
        return compileAndLink(true);
    }

    void setInt(const std::string& name, int v) const {
        glUniform1i(getLocation(name), v);
    }
    void setFloat(const std::string& name, float v) const {
        glUniform1f(getLocation(name), v);
    }
    void setVec2(const std::string& name, float x, float y) const {
        glUniform2f(getLocation(name), x, y);
    }
    void setVec3(const std::string& name, float x, float y, float z) const {
        glUniform3f(getLocation(name), x, y, z);
    }

private:
    GLuint m_program = 0;
    std::filesystem::path m_vertPath;
    std::filesystem::path m_fragPath;
    std::filesystem::file_time_type m_vertTime{};
    std::filesystem::file_time_type m_fragTime{};
    mutable std::unordered_map<std::string, GLint> m_uniformCache;

    void release() {
        if (m_program != 0) {
            glDeleteProgram(m_program);
            m_program = 0;
        }
        m_uniformCache.clear();
    }

    GLint getLocation(const std::string& name) const {
        auto it = m_uniformCache.find(name);
        if (it != m_uniformCache.end()) return it->second;
        GLint loc = glGetUniformLocation(m_program, name.c_str());
        // 注意：未激活或拼写错误会返回 -1，glUniform* 对 -1 为静默空操作
        if (loc == -1) {
            std::cerr << "[Shader Warn] uniform '" << name
                      << "' not found or optimized out\n";
        }
        m_uniformCache.emplace(name, loc);
        return loc;
    }

    static std::filesystem::file_time_type safeLastWriteTime(
        const std::filesystem::path& p) {
        std::error_code ec;
        auto t = std::filesystem::last_write_time(p, ec);
        return ec ? std::filesystem::file_time_type{} : t;
    }

    static bool readTextFile(const std::filesystem::path& p, std::string& out) {
        std::ifstream ifs(p, std::ios::binary);
        if (!ifs) {
            std::cerr << "[Shader Error] Cannot open file: " << p << '\n';
            return false;
        }
        std::ostringstream oss;
        oss << ifs.rdbuf();
        out = oss.str();
        return true;
    }

    static GLuint compileStage(GLenum type, const std::string& src,
                               const std::filesystem::path& path) {
        GLuint id = glCreateShader(type);
        const char* cstr = src.c_str();
        glShaderSource(id, 1, &cstr, nullptr);
        glCompileShader(id);

        GLint ok = GL_FALSE;
        glGetShaderiv(id, GL_COMPILE_STATUS, &ok);
        if (!ok) {
            GLint len = 0;
            glGetShaderiv(id, GL_INFO_LOG_LENGTH, &len);
            std::string log(len > 0 ? len : 1, '\0');
            glGetShaderInfoLog(id, len, nullptr, log.data());
            std::cerr << "[Shader Compile Error] " << path << ":\n" << log << '\n';
            glDeleteShader(id);
            return 0;
        }
        return id;
    }

    bool compileAndLink(bool isReload) {
        std::string vSrc, fSrc;
        if (!readTextFile(m_vertPath, vSrc) || !readTextFile(m_fragPath, fSrc)) {
            return false;
        }

        GLuint vs = compileStage(GL_VERTEX_SHADER, vSrc, m_vertPath);
        if (!vs) return false;
        GLuint fs = compileStage(GL_FRAGMENT_SHADER, fSrc, m_fragPath);
        if (!fs) {
            glDeleteShader(vs);
            return false;
        }

        GLuint newProg = glCreateProgram();
        glAttachShader(newProg, vs);
        glAttachShader(newProg, fs);
        glLinkProgram(newProg);
        glDeleteShader(vs);
        glDeleteShader(fs);

        GLint ok = GL_FALSE;
        glGetProgramiv(newProg, GL_LINK_STATUS, &ok);
        if (!ok) {
            GLint len = 0;
            glGetProgramiv(newProg, GL_INFO_LOG_LENGTH, &len);
            std::string log(len > 0 ? len : 1, '\0');
            glGetProgramInfoLog(newProg, len, nullptr, log.data());
            std::cerr << "[Shader Link Error]:\n" << log << '\n';
            glDeleteProgram(newProg);
            return false;
        }

        // 原子替换：仅当新程序完全成功时才销毁旧程序并清空缓存
        release();
        m_program = newProg;
        std::cout << "[Shader] " << (isReload ? "Hot-reloaded " : "Loaded ")
                  << m_vertPath.filename() << " + " << m_fragPath.filename() << '\n';
        return true;
    }
};
```

### 配套 GLSL 渐变动画与 UBO 调用示例

将下面两份着色器保存为 `shaders/wave.vert` 和 `shaders/wave.frag`，它们通过 `std140` UBO 接收时间和分辨率，在全屏四边形上绘制一段丝滑的余弦调色板波纹渐变，并演示 `smooth` UV 插值与 UBO 更新：

```glsl
// shaders/wave.vert
#version 430 core
layout (location = 0) in vec2 aPos;
layout (location = 1) in vec2 aUV;

smooth out vec2 vUV;

void main() {
    vUV = aUV;
    gl_Position = vec4(aPos, 0.0, 1.0);
}
```

```glsl
// shaders/wave.frag
#version 430 core
smooth in vec2 vUV;
out vec4 FragColor;

layout (std140, binding = 0) uniform FrameParams {
    float uTime;       // offset 0
    float uAspect;     // offset 4
    vec2  uResolution; // offset 8 (aligned to 8!)
};

// Inigo Quilez 经典余弦调色板
vec3 cosinePalette(float t) {
    vec3 a = vec3(0.18, 0.24, 0.36);
    vec3 b = vec3(0.32, 0.42, 0.48);
    vec3 c = vec3(1.0,  1.0,  1.0);
    vec3 d = vec3(0.00, 0.15, 0.30);
    return a + b * cos(6.28318 * (c * t + d));
}

void main() {
    vec2 p = (vUV - 0.5) * vec2(uAspect, 1.0);
    float dist = length(p);
    float wave = 0.5 + 0.5 * sin(dist * 14.0 - uTime * 2.5);
    vec3 col = cosinePalette(dist * 0.9 - uTime * 0.15 + wave * 0.12);
    FragColor = vec4(col, 1.0);
}
```

C++ 主循环中对应的 UBO 定义与热重载驱动代码（配合第 2 章的矩形 VAO 即可运行）：

```cpp
// 与 GLSL FrameParams 严格对齐：0 + 4 + 4 + 8 = 16 字节
struct alignas(16) FrameParamsUBO {
    float time;
    float aspect;
    float resX;
    float resY;
};
static_assert(sizeof(FrameParamsUBO) == 16, "FrameParamsUBO size mismatch!");

GLuint ubo = 0;
glGenBuffers(1, &ubo);
glBindBuffer(GL_UNIFORM_BUFFER, ubo);
glBufferData(GL_UNIFORM_BUFFER, sizeof(FrameParamsUBO), nullptr, GL_DYNAMIC_DRAW);
glBindBufferBase(GL_UNIFORM_BUFFER, 0, ubo); // 绑定至全局绑定点 binding = 0

Shader shader("shaders/wave.vert", "shaders/wave.frag");
double lastWatch = 0.0;

while (!glfwWindowShouldClose(window)) {
    const double now = glfwGetTime();
    if (now - lastWatch >= 0.3) { // 每 300ms 轮询一次文件时间戳
        shader.reloadIfChanged();
        lastWatch = now;
    }

    int fbW = 1, fbH = 1;
    glfwGetFramebufferSize(window, &fbW, &fbH);
    FrameParamsUBO params{
        static_cast<float>(now),
        static_cast<float>(fbW) / static_cast<float>(fbH),
        static_cast<float>(fbW),
        static_cast<float>(fbH),
    };
    glBindBuffer(GL_UNIFORM_BUFFER, ubo);
    glBufferSubData(GL_UNIFORM_BUFFER, 0, sizeof(params), &params);

    glClear(GL_COLOR_BUFFER_BIT);
    shader.use();
    glBindVertexArray(quadVao);
    glDrawElements(GL_TRIANGLES, 6, GL_UNSIGNED_INT, nullptr);

    glfwSwapBuffers(window);
    glfwPollEvents();
}
```

运行并尝试在编辑器里修改 `wave.frag` 中 `sin(dist * 14.0 ...)` 为 `sin(dist * 28.0 ...)` 按下保存，终端会在 0.3 秒内输出热重载成功日志，窗口波纹立刻实时变密！

```text
[Shader] Loaded wave.vert + wave.frag
[Shader] Hot-reloaded wave.vert + wave.frag
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| UBO 中后半段变量读到全是 `0` 或乱码 | C++ 端直接按 `sizeof(float[3])`、`glm::vec3` 或 `bool` 紧凑排列，忽略了 `std140` 的 `vec3`/数组 16 字节对齐规则 | 优先用 `glm::vec4` 与 `alignas(16)`；必要时用 `glGetActiveUniformsiv(..., GL_UNIFORM_OFFSET, ...)` 实测驱动算出的偏移 |
| `glUniform*` 报错 `GL_INVALID_OPERATION` | 调用 `shader.setFloat(...)` 之前没有先 `shader.use()`（或未改用 GL 4.1 的 `glProgramUniform*`） | 传统 `glUniform*` 只作用在当前活跃程序上，务必先调用 `use()` |
| `getUniformLocation` 明明拼写正确却返回 `-1` | GLSL 编译器发现该 `uniform` 未参与最终 `FragColor` 输出计算，直接把它**死代码裁剪优化**掉了 | 属于正常提示而非 bug；确认变量确实被有效引用 |
| 片段着色器编译失败：`int must be flat` | 顶点着色器把 `out int vMatId;` 传给了片段着色器，但忘记加 `flat` 限定符（整数无法做插值） | 两端同时改为 `flat out int vMatId;` / `flat in int vMatId;` |
| 热重载保存文件瞬间偶发 `Cannot open file` 或读到空文本 | 编辑器采用“截断重写”或“写临时文件再 rename”，恰巧被渲染线程撞上中间态 | 读取为空或编译失败时保留旧 `m_program`，或在下次时间戳检查中延迟一拍重试 |
| 忘记给 `Shader` 写移动语义导致程序一进循环就黑屏 | 把局部 `Shader s(...)` 放入容器或按值返回，临时对象析构调用了 `glDeleteProgram` | 删除拷贝构造/赋值，仅保留将源对象 `m_program` 置零的移动语义 |

## 本章小结

- GLSL 由显卡驱动在运行期即时编译链接成 GPU 硬件指令；跨阶段 `out`/`in` 需名称、类型与插值限定符严格匹配。
- 三维透视投影下属性并非在屏幕空间线性变化，硬件默认的 `smooth` 会执行**透视校正重心插值** $\text{lerp}(\phi/w) / \text{lerp}(1/w)$；整数字段必须标注 `flat`。
- UBO 通过 `std140` 布局在多着色器间高速共享只读块（牢记 `vec3` 对齐 16、`bool` 占 4、数组元素步长向上取整至 16）；大容量读写或原子更新场景则交给 SSBO（`std430`）。
- 良好的 RAII `Shader` 类加上基于时间戳的原子热重载，能把调着色器效果的反馈循环从“数十秒重编”缩短到“保存即见”。

下一章我们把视觉质感再推进一步：给几何表面贴上二维纹理图像，彻底讲透 **UV 环绕、双线性/三线性 Mipmap 过滤、各向异性过滤显存计算、纹理单元槽位**，以及初学者最常忽略却决定真实感生死的 **sRGB / Gamma 2.2 线性光照工作流**。

## 动手练习与思考题

1. **`std140` 字节偏移手算**：请计算下面 GLSL `std140` 块中每个成员的字节偏移、大小以及整个块的总字节数（含末尾对齐）：

```glsl
layout (std140, binding = 1) uniform LightBlock {
    bool  uEnabled;
    vec2  uRange;
    vec3  uColor;
    float uIntensity;
    vec3  uPositions[2];
};
```

<details>
<summary>参考答案与解题思路</summary>

逐项应用 `std140` 规则：
1. `uEnabled`（`bool`）：基准对齐 4，大小 4 → 偏移 **`[0, 4)`**。
2. `uRange`（`vec2`）：基准对齐 8，大小 8 → `4` 不是 8 的倍数，补 4 字节填充，偏移 **`[8, 16)`**。
3. `uColor`（`vec3`）：基准对齐 16，大小 12 → 偏移 **`[16, 28)`**。
4. `uIntensity`（`float`）：基准对齐 4，大小 4 → 恰好填入 `vec3` 后的 4B 空隙，偏移 **`[28, 32)`**。
5. `uPositions[2]`（`vec3` 数组）：每元素对齐和步长均为 16：
   - `uPositions[0]`：偏移 **`[32, 44)`**（`[44, 48)` 填充 4B）。
   - `uPositions[1]`：偏移 **`[48, 60)`**（`[60, 64)` 填充 4B）。
6. 结构体整体大小需对齐到最大成员对齐（16），故总大小为 **64 字节**。

对应 C++ 端可直接写为 `{ uint32_t enabled; float _pad; float range[2]; float color[3]; float intensity; float positions[2][4]; }`，并用 `static_assert(sizeof(...) == 64)` 守卫！

</details>

2. **透视校正插值计算**：某三角形中一条边投影到屏幕上的两个端点为 $A(z_A = -2, u_A = 0.2)$ 与 $B(z_B = -10, u_B = 1.0)$（设 $w = -z$）。请问在屏幕比例 $t = 0.6$（靠近 $B$ 一侧）处，透视校正插值得到的 $u$ 值是多少？它与错误屏幕线性插值相差多少？

<details>
<summary>参考答案与解题思路</summary>

已知 $w_A = 2, w_B = 10$，$1 - t = 0.4, t = 0.6$。先求插值后的 $1/w$：

$$
\frac{1}{w} = 0.4 \times \frac{1}{2} + 0.6 \times \frac{1}{10} = 0.20 + 0.06 = 0.26
$$

再求分子 $\text{lerp}(u/w)$：

$$
0.4 \times \frac{0.2}{2} + 0.6 \times \frac{1.0}{10} = 0.04 + 0.06 = 0.10
$$

两者相除得透视校正值：

$$
u_{\text{persp}} = \frac{0.10}{0.26} \approx \mathbf{0.3846}
$$

而错误的屏幕线性插值为 $0.4 \times 0.2 + 0.6 \times 1.0 = \mathbf{0.6800}$，两者相差高达 **$0.2954$**（接近整张纹理三分之一的宽度！）。

</details>

3. **UBO 与 `std430` 对比**：如果在 SSBO 中声明一个包含 1,000 个 `float` 的数组 `float heights[1000];`，对比 `std140` 与 `std430` 各自占用的总显存字节数，以及在片段着色器里修改 `heights[i]` 是否需要考虑内存屏障？

<details>
<summary>参考答案与解题思路</summary>

- `std140`：每个 `float` 元素被强行对齐为 16 字节，总计 $1000 \times 16 = \mathbf{16{,}000}$ 字节（空间利用率仅 25%）。
- `std430`：标量数组按自身对齐（4 字节）紧凑排布，总计 $1000 \times 4 = \mathbf{4{,}000}$ 字节，**直接省下 75% 空间与带宽**。
- 当着色器向 SSBO 写入数据后，如果后续绘制 Pass 或 CPU 马上读取它，**必须显式调用 `glMemoryBarrier(GL_SHADER_STORAGE_BARRIER_BIT)`**（或对应的 `GL_BUFFER_UPDATE_BARRIER_BIT` 等），因为 GPU 缓存与异步管线不会自动为通用存储写入做跨阶段同步。

</details>

4. **热重载健壮性改造**：观察本章 `Shader::reloadIfChanged()`，当编辑器保存时遇到“先清空文件再写入”的瞬间，代码虽然保留了旧 `m_program`，却提前更新了 `m_vertTime = vt`，导致如果文件内容此刻为空，下一次轮询因为时间戳相同而**永远不会重试**！请修正这一小 bug。

<details>
<summary>参考答案与解题思路</summary>

思路非常简单：仅当新文件非空或编译尝试确实成功（或者把时间戳更新移到 `readTextFile` 读到非空内容、甚至 `compileAndLink(true)` 成功后，或者当读到空文件时故意不更新时间戳）才提交时间戳。如果是语法错误（非空但编译失败），则更新时间戳防止每 300 ms 疯狂刷屏报错；如果是文件为空（正在被编辑器截断保存），保留旧时间戳以便下一轮重试：

```cpp
bool reloadIfChanged() {
    const auto vt = safeLastWriteTime(m_vertPath);
    const auto ft = safeLastWriteTime(m_fragPath);
    if (vt == m_vertTime && ft == m_fragTime) return false;

    std::error_code ec1, ec2;
    if (std::filesystem::file_size(m_vertPath, ec1) == 0 ||
        std::filesystem::file_size(m_fragPath, ec2) == 0 || ec1 || ec2) {
        return false; // 文件正处于保存中间态，保留旧时间戳等待下次重试
    }
    m_vertTime = vt;
    m_fragTime = ft;
    return compileAndLink(true);
}
```

</details>
