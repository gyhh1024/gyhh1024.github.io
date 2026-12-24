---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 3
series_title: OpenGL
tags: [OpenGL, GLSL, 着色器, 透视插值, UBO, std140]
title: OpenGL 03 · GLSL 着色器语言、数据传递与热重载
summary: 学完能编译链接 GLSL，写对插值与 std140 UBO，封装热重载 Shader 类；适用于材质/滤镜/可视化效果，附 RenderDoc 排错与面试速答。
---

## 本章目标与前置知识

前一章我们把着色器源码硬编码成 C++ 原始字符串，仅完成了一次“位置直通 + 颜色直通”。但在真实渲染工程里，着色器是与 C++ 主程序并行迭代的独立计算核心：开发者不仅要管理复杂的编译链接错误诊断、在多着色器之间高效共享摄像机矩阵与光照参数，还要理解顶点着色器输出变量究竟是怎样经过光栅化器插值送到片段着色器的。

学完本章，你应当能够：

- 独立完成 GLSL 的阶段编译与程序链接，读懂 `glGetShaderInfoLog` / `glGetProgramInfoLog` 的行号错误，并能用 `glslangValidator` 离线校验。
- 说清 `smooth`、`noperspective`、`flat` 的区别，能判断 UV、法线、颜色、材质 ID 该用哪种插值，面试能解释透视校正。
- 定义 UBO 与 C++ 端结构体并保证 `std140` 对齐，能用偏移表或脚本核对布局，能说清 UBO 与 SSBO 的取舍。
- 封装一个带 RAII、移动语义、uniform 缓存与文件热重载的 `Shader` 类，并能排查“热重载卡住/黑屏/uniform 全 0”。
- 用 `glGetError`、KHR_debug 和 RenderDoc 的 Pipeline State 查看 shader、uniform 与 UBO 绑定。
- 面试能答：GLSL 编译链接错在哪查、透视插值为什么不是线性、`std140` 的坑、UBO/SSBO 怎么选、`uniform` 为什么返回 -1。

**前置知识**：第 1 章的调试回调、第 2 章的 VAO/VBO 数据流与 NDC/光栅化概念、基本二维线性插值与 C++17 `std::filesystem`。

## 程序员视角：这章用在哪

Shader 是真正跑在 GPU 上的那部分业务逻辑：游戏里的 PBR 光照、描边、雾、粒子，视频剪辑/直播里的滤镜与转场，地图里的矢量样式，工业/医疗可视化里的伪彩与等值面，点云/NeRF/3DGS 查看器里的点大小与颜色映射。C++ 端负责“传什么数据、什么时候画”，GLSL 决定“画成什么样”。这两边一旦对不上，症状通常是黑屏、全白、颜色错位或性能骤降。

真实工作里最常见的三个场景：第一，**调效果**——美术或产品要你在片元着色器里加一个渐变、噪声或描边，热重载把“改一行、重编 C++、重启”的分钟级循环缩短到秒级；第二，**共享参数**——相机矩阵、时间、曝光、光源颜色要在几十个 shader 之间同步，UBO 一次更新全场景生效，比每个程序单独 `glUniformMatrix4fv` 干净得多；第三，**排错**——`uniform` 拼错、UBO 偏移算错、VS 的 `out` 和 FS 的 `in` 名字/类型不一致、整数没加 `flat`，这些错误大多不会让程序崩，只会让画面“看起来有点怪”。RenderDoc 的 Pipeline State 能看到实际生效的 shader 源码、uniform 数值和绑定的 UBO，比盯代码猜快得多。

AI 应用也绕不开：点云/3DGS 的查看器要写 shader 做颜色映射和裁剪；模型评估大屏要实时画热力图/曲线；训练数据可视化常用纹理与自定义片元着色器。WebGL/WebGPU 的 GLSL/WGSL 概念在这里几乎一一对应。面试官尤其爱问“为什么透视插值不是屏幕线性”“`std140` 的 `vec3` 为什么对齐 16”“UBO 和 SSBO 怎么选”“uniform 被优化掉是怎么回事”，因为这些问题直接对应“你有没有把数据真正送到 GPU”。

- **游戏/引擎**：材质系统、后处理、UBO 共享相机与光照；热重载是日常开发效率工具。
- **音视频/直播**：滤镜与转场 shader、色彩校正、画面叠加；参数通过 uniform/UBO 每帧传入。
- **数据可视化/数字孪生**：伪彩、等值线、点大小与透明度映射；调试重点在属性/UBO 是否对得上。
- **AI/点云/3D 查看器**：自定义点云/高斯点渲染与高亮；shader 编译失败或 UB 不匹配直接黑屏。
- **面试与取舍**：先掌握编译链接、插值、UBO 三件事；`std140` 的完整推导、SPIR-V、`std430` 的边角规则可以后补，需要时展开折叠块。

## GLSL 编译链接流程与错误诊断机制

不同于 C++ 在你本机编译成 x86-64/ARM 二进制可执行文件，GLSL（OpenGL Shading Language）是一门**运行期由显卡驱动即时编译（JIT）**的类 C 语言。原因很直观：不同厂商、甚至同一厂商不同代次的 GPU 微架构指令集（GCN / RDNA / Ampere / Ada）完全不同。只有运行在用户电脑上的驱动，才知道怎样把 `#version 430 core` 源码翻译成最优的硬件 ISA。

完整的编译链接生命周期分为两层：

1. **阶段编译（Shader Compilation）**：`glCreateShader` → `glShaderSource` → `glCompileShader`。驱动词法/语法分析单个阶段（如 Vertex 或 Fragment），检查类型、内置变量与语法错误；用 `glGetShaderiv(id, GL_COMPILE_STATUS, &ok)` 与 `glGetShaderInfoLog` 取回诊断日志。
2. **程序链接（Program Linking）**：`glCreateProgram` → `glAttachShader` → `glLinkProgram`。驱动把多个阶段焊成一个可执行管线程序，并执行跨阶段契约校验：例如顶点着色器的 `out vec3 vColor;` 与片段着色器的 `in vec3 vColor;` 类型与名称是否精确匹配、是否超出硬件插值寄存器上限、分配 `uniform` 槽位。失败时用 `glGetProgramiv(..., GL_LINK_STATUS, ...)` 取回日志。

| 阶段 | 典型错误 | 去哪查 |
| --- | --- | --- |
| 编译（`glCompileShader`） | 语法错误、未声明变量、类型不匹配、`#version` 不在首行、宏展开问题 | `glGetShaderInfoLog`；离线用 `glslangValidator` |
| 链接（`glLinkProgram`） | VS 的 `out` 与 FS 的 `in` 名称/类型/插值限定符不一致、资源超限、缺少入口 `main` | `glGetProgramInfoLog`；先确认每个阶段都编译通过 |
| 运行期 | `uniform` 被优化掉返回 -1、UBO 绑定/偏移错、`glUniform*` 在错误的 program 上调用 | 调试回调 + RenderDoc 的 Pipeline State |

### 离线校验：先让 `glslangValidator` 把语法错误拦下来

在跑程序之前，可以用 Khronos 的 `glslangValidator` 单独校验 `.vert` / `.frag` 文件；它不需要窗口和 GPU 上下文，适合放进保存时自动检查或 CI：

```bash
# 安装：Ubuntu/Debian -> sudo apt install glslang-tools；macOS -> brew install glslang；
# Windows -> 安装 Vulkan SDK 或 vcpkg install glslang
# -S 指定阶段；较新版本可直接校验桌面 GLSL；若你的版本默认按 Vulkan 语义报错，加 --target-env opengl
glslangValidator -S vert shaders/wave.vert
glslangValidator -S frag shaders/wave.frag
```

预期：两条命令都以退出码 0 结束，且输出中没有 `ERROR:` 行（部分版本会回显对应文件名）；若失败，会输出 `ERROR: 0:行号: ...`，直接按行号改。注意 `glslangValidator` 只是离线预检，不同驱动对 GLSL 的宽松程度不同；最终仍以运行期 `glGetShaderInfoLog` 为准。

> [!TIP]
> 在 Vulkan 以及 OpenGL 4.6（`ARB_gl_spirv`）中，还支持把 GLSL 预先离线编译为二进制中间字节码 **SPIR-V**（OpenGL 4.6 的 `glSpecializeShader` 可直接加载 SPIR-V），从而大幅降低游戏启动时的驱动编译卡顿并隐藏原始着色器文本。初期不必引入 SPIR-V，先把源码编译、日志和热重载用顺。

此外，GLSL 的向量与矩阵运算为图形硬件原生定制：支持**分量重排（Swizzling）**如 `color.bgr` 或 `pos.xyxy`，所有 `vec`/`mat` 默认遵循**列主序（Column-Major）**存储（`mat[col][row]` 表示第 `col` 列第 `row` 行），这一点与 OpenGL 和 GLM 数学库完全一致，在向驱动上传矩阵或对齐 UBO 时至关重要。如果你从行主序的数学库（例如某些 CPU 端库）拷矩阵进来，画面会像是被转置了——排查时先看矩阵布局约定。

## 顶点到片段的数据桥梁：透视校正重心插值

当顶点着色器输出三个顶点属性（如颜色、UV 坐标或法线）后，光栅化器需要为三角形内部成千上万个像素中心各生成一份插值后的属性。先看二维屏幕上的**重心坐标（Barycentric Coordinates）**：对屏幕三角形内任意点，存在唯一一组非负权重，三者之和为 1，几何含义是三个子三角形面积（或上一章的有向边函数值）占总面积之比。颜色、UV、法线都按这组权重混合。

### 为什么屏幕空间直接线性插值是错的？

对于纯 2D 图形（所有顶点深度相等、裁剪坐标 w = 1），直接用重心权重做线性插值完全正确。但一旦进入 **3D 透视投影**，近大远小的透视除法（除以裁剪空间 w）破坏了屏幕空间的仿射线性关系。

如果直接在屏幕空间等距插值纹理坐标 u，贴在一面斜向远处延伸的地板上的棋盘格纹理，会在三角形对角线处出现明显的**扭曲折痕（Affine Texture Mapping 伪影）**。GPU 硬件对默认的 `smooth` 属性执行**透视校正插值（Perspective-Correct Interpolation）**：

$$
\phi(P) = \frac{\alpha \dfrac{\phi_A}{w_A} + \beta \dfrac{\phi_B}{w_B} + \gamma \dfrac{\phi_C}{w_C}}{\alpha \dfrac{1}{w_A} + \beta \dfrac{1}{w_B} + \gamma \dfrac{1}{w_C}}
= \frac{\text{lerp}_{\text{screen}}(\phi / w)}{\text{lerp}_{\text{screen}}(1 / w)}
$$

用人话说：**先在屏幕空间线性插值“属性除以 w”和“1 除以 w”，再相除**；等价于对属性做透视校正。GPU 的插值器就是按这个思路实现的，硬件完成这组乘加几乎不额外花时间。

代入具体数字看一眼差距：一条从近处延伸向远处的线段（一维退化情形）：
- 顶点 A：屏幕 x = 0，观察空间深度 z = -1，所以 w = 1，属性 u = 0；
- 顶点 B：屏幕 x = 100，观察空间深度 z = -5，所以 w = 5，属性 u = 1。

取屏幕中点（屏幕上走了一半）：
- **屏幕线性插值**：直接得 u = 0.5。
- **透视校正**：先插值 1/w，得到 0.6，于是 w ≈ 1.6667；再插值 u/w，得到 0.1；两者相除得 **u ≈ 0.1667**。

也就是说，屏幕上走了一半，但真实三维线段上才走了约 **1/6**。完整对照表如下：

| 屏幕比例 t | 屏幕线性 u | 插值后深度 z | 透视校正 u | 误差（绝对值） |
| --- | --- | --- | --- | --- |
| 0.00 | 0.0000 | -1.0000 | 0.0000 | 0.0000 |
| 0.25 | 0.2500 | -1.2500 | 0.0625 | 0.1875 |
| 0.50 | 0.5000 | -1.6667 | 0.1667 | 0.3333 |
| 0.75 | 0.7500 | -2.5000 | 0.3750 | 0.3750 |
| 1.00 | 1.0000 | -5.0000 | 1.0000 | 0.0000 |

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

<details>
<summary>数学推导（可选看）：为什么透视校正一定是 lerp(φ/w) / lerp(1/w)</summary>

**一维情形的严格推导。** 设线段两端点 A、B 在裁剪空间（透视除法之前）的坐标分别为 $P_A$、$P_B$，对应的 $w$ 为 $w_A$、$w_B$；属性为 $\phi_A$、$\phi_B$。用参数 $s \in [0,1]$ 表示三维空间中的点：

$$
P(s) = (1-s)P_A + sP_B, \qquad w(s) = (1-s)w_A + s w_B
$$

透视除法后的屏幕位置是 $p_A = x_A/w_A$、$p_B = x_B/w_B$。点 $P(s)$ 的屏幕位置为：

$$
p(s) = \frac{(1-s)x_A + s x_B}{w(s)}
= \frac{(1-s)w_A p_A + s w_B p_B}{w(s)}
$$

令

$$
\lambda_A = \frac{(1-s)w_A}{w(s)}, \qquad \lambda_B = \frac{s w_B}{w(s)}
$$

则 $\lambda_A + \lambda_B = 1$，且 $p(s) = \lambda_A p_A + \lambda_B p_B$。也就是说，屏幕上的插值比例 $t = \lambda_B$、$1-t = \lambda_A$。反解出 $s$：

$$
1-s = (1-t)\frac{w(s)}{w_A}, \qquad s = t\frac{w(s)}{w_B}
$$

属性在三维线段上是线性插值的，$\phi(s) = (1-s)\phi_A + s\phi_B$，代入上式：

$$
\phi = w(s)\left[(1-t)\frac{\phi_A}{w_A} + t\frac{\phi_B}{w_B}\right]
$$

另一方面，由 $\lambda_A + \lambda_B = 1$：

$$
1 = w(s)\left[\frac{1-t}{w_A} + \frac{t}{w_B}\right]
\implies w(s) = \frac{1}{\dfrac{1-t}{w_A} + \dfrac{t}{w_B}}
$$

把它代回 $\phi$，就得到一维的透视校正公式：

$$
\phi(t) = \frac{(1-t)\dfrac{\phi_A}{w_A} + t\dfrac{\phi_B}{w_B}}{(1-t)\dfrac{1}{w_A} + t\dfrac{1}{w_B}}
$$

注意分母恰好是 $1/w(s)$，它在屏幕空间关于 $t$ 线性；分子是 $\phi/w$ 的屏幕线性插值。所以“先在屏幕空间线性插值 $\phi/w$ 与 $1/w$，再相除”不是经验口诀，而是上面这个式子的直接结果。三角形情形只是把 $(1-t)$、$t$ 换成重心坐标 $\alpha$、$\beta$、$\gamma$（满足 $\alpha+\beta+\gamma=1$），得到本章主公式。

**算例的完整数值。** $w_A = 1$、$w_B = 5$、$\phi_A = 0$、$\phi_B = 1$：

| 屏幕比例 $t$ | $\text{lerp}(1/w)$ | $w(s)$ | $\text{lerp}(\phi/w)$ | 透视校正 $\phi$ | 屏幕线性 $\phi_{\text{lin}}$ | 误差 |
| --- | --- | --- | --- | --- | --- | --- |
| 0.00 | 1.0000 | 1.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| 0.25 | 0.8000 | 1.2500 | 0.0500 | 0.0625 | 0.2500 | 0.1875 |
| 0.50 | 0.6000 | 1.6667 | 0.1000 | 0.1667 | 0.5000 | 0.3333 |
| 0.75 | 0.4000 | 2.5000 | 0.1500 | 0.3750 | 0.7500 | 0.3750 |
| 1.00 | 0.2000 | 5.0000 | 0.2000 | 1.0000 | 1.0000 | 0.0000 |

**为什么这个差异在画面上这么明显？** 透视投影下，远处的纹素在屏幕上被压缩得更密。如果按屏幕等距采样，近处每像素跨过的纹素少、远处每像素跨过的纹素多，线性插值会把本应集中在远处的纹理内容均匀摊开，于是出现“近处拉伸、远处压缩不够”的折痕。透视校正用 $1/w$ 加权，正好抵消这种非均匀压缩。

**插值限定符的语义。** `smooth` 是默认值，执行上述透视校正；`noperspective` 跳过 $1/w$ 加权，直接在屏幕空间线性插值，适合屏幕空间的调试网格/UI 叠加；`flat` 完全不插值，整个图元取激发顶点（Provoking Vertex，OpenGL 默认最后一个顶点）的值，用于平面着色、材质 ID、整数属性。**整型 `in/out` 没有“插值”的概念，必须用 `flat`**；否则编译直接报 `int must be flat`（或类似错误）。

</details>

### 三种插值限定符

GLSL 提供了三种控制跨阶段数据传递的限定符（**顶点输出与片段输入的限定符必须一致**）：

| 限定符 | 行为 | 典型用途 |
| --- | --- | --- |
| `smooth`（默认） | 按上面的公式做透视校正重心插值 | UV 坐标、世界法线、光照颜色、切线 |
| `noperspective` | 跳过 1/w 除法，直接在屏幕空间做仿射线性插值 | 屏幕空间调试网格、某些 2D UI 覆盖效果（可略省指令） |
| `flat` | **不做任何插值**，整个三角形全部片段统一取“激发顶点（Provoking Vertex，默认最后一个顶点）”的值 | 平面着色（Flat Shading）、整数 ID / 材质索引（**整型 `in/out` 变量强制要求 `flat`**） |

> [!WARNING]
> 顶点输出与片段输入的限定符不一致时，链接会失败；如果一端是 `flat`、另一端是 `smooth`，直接看 `glGetProgramInfoLog` 的链接错误。调试整数 ID 时，别只改顶点端，两端都要加 `flat`。

## Uniform、UBO、`std140` 字节对齐与 SSBO

除了随每个顶点变化的属性，着色器还需要读取对整次 DrawCall 恒定不变的全局参数，例如变换矩阵 `uModel`、摄像机位置 `uViewPos`、时间 `uTime`。

### 传统 Uniform 的局限

普通 `uniform` 绑定在**单个着色器程序**名下。若场景有 100 个不同的材质着色器，每帧摄像机移动后，CPU 不得不轮流 `glUseProgram` 并调用 100 次 `glUniformMatrix4fv` 重复上传完全相同的 `view` 与 `projection` 矩阵。这不仅增加了状态切换，还让多着色器之间难以共享大块参数。

### UBO（Uniform Buffer Object）与 `std140` 对齐规则

**UBO** 把一堆跨着色器共享的 `uniform` 打包放进一个普通的 GPU 缓冲对象（`GL_UNIFORM_BUFFER`），然后挂载到一个全局**绑定点（Binding Point，例如 `binding = 0`）**。所有声明了 `layout (std140, binding = 0) uniform CameraBlock { ... };` 的着色器，每帧只需要对 UBO 做**一次** `glBufferSubData` 更新，全场景 100 个着色器立刻同步生效！C++ 端再也不用为每个 program 单独上传相机矩阵，也不需要知道每个 program 的 uniform 位置。

为了保证 C++ CPU 结构体和所有显卡驱动的 GLSL 布局严格一致，**必须显式指定内存布局标准 `std140`**。记住它的核心铁律（单位为字节，标量 N = 4 字节）：

- **标量**（`float`、`int`、`uint`、`bool`）：对齐 4 字节。注意 GLSL 中 `bool` 也占 **4 字节**，不是 C++ 的 1 字节。
- **`vec2`**：对齐 8 字节。
- **`vec3` 与 `vec4`**：对齐 16 字节。`vec3` 只占 12 字节，但起始偏移必须是 16 的倍数，这是最容易踩坑的地方。
- **数组与嵌套结构体**：每个数组元素、每个嵌套结构体的起始对齐一律向上取整到 16 字节；数组相邻元素之间的步长也至少 16 字节。
- **`mat4`**：等价于 4 个连续的 `vec4` 列向量，对齐 16、占 64 字节。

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

逐字段的偏移与空洞如下：

| 成员 | 偏移区间 | 说明 |
| --- | --- | --- |
| `uTime` | `[0, 4)` | 标量，对齐 4 |
| padding | `[4, 16)` | 下一个 `vec3` 必须 16 对齐，浪费 12 字节 |
| `uSunDir` | `[16, 28)` | `vec3` 占 12 字节，对齐 16 |
| `uGain` | `[28, 32)` | 标量对齐 4，恰好填进 `vec3` 尾部空位，零浪费 |
| `uWeights[0]` | `[32, 36)` | 数组元素步长强制 16 |
| `uWeights[1]` | `[48, 52)` | 中间 `[36, 48)` 为填充 |
| `uWeights[2]` | `[64, 68)` | 中间 `[52, 64)` 为填充 |
| padding | `[68, 80)` | 保证后续 `mat4` 16 对齐 |
| `uViewProj` | `[80, 144)` | `mat4` 64 字节，覆盖到 143 |
| **合计** | **144 字节** | 最后一个成员结束于 144，已是 16 的倍数 |

留意两个细节：`uGain` 标量的基准对齐是 4，紧随 `uSunDir`（占用 16~27）之后，刚好能塞进 28~31 那个 4 字节空位里，实现零浪费；反过来，`uWeights[3]` 在 `std140` 下总占用 48 字节（实际有效数据仅 12 字节），所以工业界常把 C++ 端 `vec3 + float` 显式打包成 `vec4`，也尽量避免在 UBO 里放标量数组。

<details>
<summary>数学推导（可选看）：std140 的偏移算法、C++ 布局差异与 std430 对比</summary>

**std140 的偏移算法。** 把当前偏移记为 $\text{off}$，对每个成员按以下规则推进：

1. 普通成员：$\text{off} \leftarrow \operatorname{alignUp}(\text{off}, \text{align})$，记录偏移，然后 $\text{off} \leftarrow \text{off} + \text{size}$。
2. 数组：元素对齐 $a_e = \operatorname{alignUp}(\text{align}, 16)$，元素步长 $s_e = \operatorname{alignUp}(\text{size}, a_e)$；先让 $\text{off}$ 对齐到 $a_e$，第 $i$ 个元素偏移为 $\text{off} + i \cdot s_e$；数组结束后推进到下一个成员可用的位置。
3. 结构体（块）：整体对齐 $A = \operatorname{alignUp}(\max \text{align}, 16)$，块大小 $\operatorname{alignUp}(\text{end}, A)$。

其中 $\operatorname{alignUp}(x, a) = \lceil x/a \rceil \cdot a$。注意 `vec3` 的 $\text{align} = 16$、$\text{size} = 12$，所以它后面可以紧跟一个 4 字节标量（如本例的 `uGain`）；但下一个 `vec3`/`mat4` 又必须重新对齐 16。

**逐字节推演 `SceneParams`。**

- `uTime`：对齐 4，偏移 0~3，off = 4。
- `uSunDir`：对齐 16，off 从 4 补到 16，占 16~27，off = 28。
- `uGain`：对齐 4，偏移 28~31，off = 32。
- `uWeights[3]`：`float` 对齐 4，数组元素对齐取 $\max(4, 16) = 16$，步长 16。偏移 32、48、64，off 推进到 80（含最后一个元素后的 12 字节尾部填充）。
- `uViewProj`：对齐 16，偏移 80~143，off = 144。
- 块对齐 16，144 已是 16 的倍数，总大小 144。

**如果 C++ 端“想当然”地排布会怎样？** C++ 里写：

```cpp
struct SceneParamsCpp {
    float uTime;
    float _pad0[3];   // 手写补齐到 16
    float uSunDir[3];
    float uGain;
    float uWeights[3]; // 连续 12 字节
    float _pad1;       // 仅 4 字节，让 uViewProj 对齐到 48
    float uViewProj[16];
};
```

这个结构体总大小是 112 字节（`uViewProj` 从 48 开始），而 GLSL 认为 `uViewProj` 在 80、总大小 144。GPU 会按 GLSL 的偏移读，于是矩阵全错、后半段全是 0/垃圾。正确做法是让 C++ 端严格镜像 GLSL 的偏移（例如 `glm::vec4 uSunDir;` 或显式 padding + `static_assert`），或者用 `glGetActiveUniformsiv` 查询驱动计算出的 `GL_UNIFORM_OFFSET` 做校验。**不要用自然 C++ 对齐去猜 std140**。

**`std430` 的差异（SSBO 常用）。** `std430` 对数组和结构体不再强制 16 字节步长：标量数组按 4 字节步长，`vec2` 数组按 8 字节；结构体对齐取最大成员对齐（不向上取整到 16，除非成员本身要求）。所以 `float heights[1000]`：

- `std140`：$1000 \times 16 = 16{,}000$ 字节（利用率 25%）。
- `std430`：$1000 \times 4 = 4{,}000$ 字节，直接省 75%。

这也是为什么 UBO 用 `std140`、SSBO 用 `std430`：UBO 要跨厂商兼容且通常较小，规则严格；SSBO 面向大规模数组与计算，需要紧凑布局。写 SSBO 时别忘了在 C++ 端也按 `std430` 的偏移镜像，不能直接沿用 UBO 的结构体。

</details>

### UBO vs SSBO 对比

OpenGL 4.3 引入了更强大的 **SSBO（Shader Storage Buffer Object，目标 `GL_SHADER_STORAGE_BUFFER`）**。两者对比如下：

| 对比维度 | UBO（`uniform` 块） | SSBO（`buffer` 块，GL 4.3+） |
| --- | --- | --- |
| 访问权限 | 着色器内**只读** | 着色器内**可读写**（支持原子操作 `atomicAdd`） |
| 最小保证容量 | 仅 **16 KB**（驱动常给 64 KB） | 至少 **128 MB**（实际可达显存上限） |
| 运行时不定长数组 | 不支持 | 支持末尾 `Particle items[];` + `.length()` |
| 常用布局标准 | `std140` | `std430`（标量数组步长仅 4B，不再强行膨胀到 16B） |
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

> [!NOTE]
> 这段 UBO 更新代码里 `glBindBuffer(GL_UNIFORM_BUFFER, ubo)` 和 `glBindBufferBase(GL_UNIFORM_BUFFER, 0, ubo)` 是两件不同的事：前者绑定到 GL 的普通目标（供 `glBufferSubData` 使用），后者把 `ubo` 挂到编号为 0 的**绑定点**（供 shader 的 `binding = 0` 使用）。只调用前者、忘了 `glBindBufferBase`，shader 读到的就是 0 或旧缓冲——这是“UBO 数据全 0”的高频原因。

### RenderDoc 里看 Shader 与 Uniform

抓一帧后选中全屏 quad 的 `glDrawElements`，在 **Pipeline State** 里可以逐项核对：

- **VS / FS 页签**：显示当前生效的 shader 源码（或驱动反汇编）与输入输出变量；如果画面效果不对，先确认 GPU 用的是不是你以为的那份源码（热重载后是否生效）。
- **Uniforms / UBO**：查看 `FrameParams` 的 `uTime`、`uAspect`、`uResolution` 实际数值；`uTime` 应随时间递增，`uAspect` 应约等于宽高比。如果全 0，回头查 `glBufferSubData` 与绑定点。
- **Vertex Input**：`aPos`、`aUV` 是否来自正确的属性槽；如果 UV 全 0，看看 `glVertexAttribPointer` 的 offset。
- **Rasterizer / Blend**：图元模式、剔除、混合状态；全屏 quad 记得关闭背面剔除，或者保证绕序正确。

> [!TIP]
> RenderDoc 的 Pipeline State 是“shader 调试器”的轻量替代：先确认 uniform 值、UBO 绑定和输入属性，再怀疑 GLSL 里的数学。渲染调试最怕“改错文件/没重编/没重载”，RenderDoc 能直接看到 GPU 实际执行的源码和参数。

## 面试高频与速查

**Q：GLSL 的编译和链接分别查什么？出错怎么定位？** A：`glCompileShader` 检查单个阶段的语法/类型/内置变量；`glLinkProgram` 检查跨阶段 `out`/`in` 名称、类型、插值限定符是否匹配，以及资源是否超限。编译错看 `glGetShaderInfoLog`（带行号），链接错看 `glGetProgramInfoLog`；离线用 `glslangValidator -S vert/frag` 预检，运行期再叠加 KHR_debug/`glGetError` 与 RenderDoc。

**Q：为什么透视投影下属性不能直接在屏幕空间线性插值？** A：透视除法后，屏幕坐标与三维参数不是线性关系；沿屏幕等距走，对应的三维距离和纹理坐标并非等距。只有 `属性/w` 与 `1/w` 在屏幕空间是线性的，所以 GPU 用 `lerp(属性/w) / lerp(1/w)` 做透视校正；直接用线性插值会让斜向贴图在三角形内出现折痕，远处纹理被拉伸。

**Q：`smooth`、`noperspective`、`flat` 各用在哪？整数为什么必须 `flat`？** A：`smooth` 默认透视校正，用于 UV/法线/颜色；`noperspective` 屏幕线性，用于屏幕空间叠加/调试网格；`flat` 不插值、取激发顶点值，用于平面着色、材质 ID、整数。整型没有“插值”语义，必须 `flat`，且 VS 与 FS 两端限定符一致。

**Q：`std140` 有哪些坑？`vec3` 为什么对齐 16？** A：`vec3` 基准对齐规则是 4 倍标量 = 16，虽然只占 12 字节，但起始必须 16 对齐；`bool` 占 4 字节；数组元素/嵌套结构体对齐向上取整到 16；`mat4` 占 64。写 C++ 镜像结构体时不要按自然对齐猜，显式 padding 或用 `vec4` 打包，配 `static_assert` 和 `glGetActiveUniformsiv(..., GL_UNIFORM_OFFSET, ...)` 校验。

**Q：UBO 和 SSBO 怎么选？`std430` 又是什么？** A：UBO 是只读、跨 shader 高频共享的小块数据（矩阵、光照参数），最小保证 16 KB，用 `std140`；SSBO 可读写、容量至少 128 MB、支持不定长数组与原子操作，常用 `std430`（标量数组步长 4 字节，比 `std140` 的 16 字节紧凑）。小且广播用 UBO，大数组/计算/回写用 SSBO。

**Q：UBO 更新了但 shader 读到全 0，可能是什么原因？** A：①只 `glBindBuffer` 没 `glBindBufferBase` 到 shader 的 `binding`；②C++ 结构体布局与 `std140` 不一致（偏移/大小错）；③`glBufferSubData` 的 offset/size 错，或缓冲创建时 size 小于结构体；④shader 里 `binding` 编号与绑定点的编号不一致；⑤矩阵上传时转置/列主序约定不一致。用 RenderDoc 看 UBO 内容与 uniform 值最直接。

**Q：`glGetUniformLocation` 返回 -1 是 bug 吗？** A：不一定是 bug。如果 uniform 没有参与最终输出，编译器会把它当死代码裁掉，位置自然是 -1；拼写错误、大小写不一致、或它其实属于某个 UBO 块（应查块内偏移而非 location）也会返回 -1。`glUniform*` 对 -1 是静默空操作，所以建议在封装里打印警告，Debug 下快速发现。

**Q：为什么 `glUniform*` 没生效？** A：传统 `glUniform*` 只作用于当前 `glUseProgram` 的程序；如果先 `setFloat` 再 `use`，或者中间切了别的 program，就会写错对象或静默失败。OpenGL 4.1+ 可用 `glProgramUniform*` 直接指定 program，不依赖当前绑定；封装时明确“先 `use()` 再 `set*`”的约定。

**Q：热重载怎么做才安全？** A：记录 `.vert/.frag` 的 `last_write_time`，定期检查；重新编译链接到临时 program，成功后才删除旧 program 并替换；失败时保留旧 program 并打印日志。注意编辑器“截断后写入”的中间态可能读到空文件，此时不要更新时间戳，下一轮重试；语法错误的非空文件可以更新时间戳避免刷屏。

**Q：`Shader` 类为什么删拷贝、只留移动？** A：OpenGL program ID 是资源句柄，拷贝会让两个对象析构时重复 `glDeleteProgram`，造成未定义行为；移动时把源对象的 `m_program` 置 0，转移所有权。另外要保证 `Shader` 在 GL 上下文销毁前析构，否则 `glDeleteProgram` 会在无上下文时调用。

**一句话记住：**

- 编译错看 `glGetShaderInfoLog`，链接错看 `glGetProgramInfoLog`；离线先跑 `glslangValidator`。
- 透视校正 = 屏幕空间先插值 `属性/w` 和 `1/w` 再相除；`flat` 不插值，整型必须 `flat`。
- `std140` 里 `vec3` 对齐 16、`bool` 占 4、数组步长 16；C++ 结构体别按自然对齐猜。
- UBO 是只读共享小块，SSBO 是读写大块；`binding` 用 `glBindBufferBase` 挂上。
- 热重载：新程序链接成功才原子替换，失败保留旧画面；`Shader` 删拷贝、留移动、注意析构顺序。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| UBO 中后半段变量读到全是 0 或乱码 | C++ 端直接按 `sizeof(float[3])`、`glm::vec3` 或 `bool` 紧凑排列，忽略了 `std140` 的 `vec3`/数组 16 字节对齐规则 | 优先用 `glm::vec4` 与 `alignas(16)`；必要时用 `glGetActiveUniformsiv(..., GL_UNIFORM_OFFSET, ...)` 实测驱动算出的偏移 |
| `glUniform*` 报错 `GL_INVALID_OPERATION` | 调用 `shader.setFloat(...)` 之前没有先 `shader.use()`（或未改用 GL 4.1 的 `glProgramUniform*`） | 传统 `glUniform*` 只作用在当前活跃程序上，务必先调用 `use()` |
| `getUniformLocation` 明明拼写正确却返回 -1 | GLSL 编译器发现该 `uniform` 未参与最终 `FragColor` 输出计算，直接把它**死代码裁剪优化**掉了 | 属于正常提示而非 bug；确认变量确实被有效引用，或 Debug 下检查是否拼错/大小写不一致 |
| 片段着色器编译失败：`int must be flat` | 顶点着色器把 `out int vMatId;` 传给了片段着色器，但忘记加 `flat` 限定符（整数无法做插值） | 两端同时改为 `flat out int vMatId;` / `flat in int vMatId;` |
| 热重载保存文件瞬间偶发 `Cannot open file` 或读到空文本 | 编辑器采用“截断重写”或“写临时文件再 rename”，恰巧被渲染线程撞上中间态 | 读取为空或编译失败时保留旧 `m_program`，或在下次时间戳检查中延迟一拍重试 |
| 忘记给 `Shader` 写移动语义导致程序一进循环就黑屏 | 把局部 `Shader s(...)` 放入容器或按值返回，临时对象析构调用了 `glDeleteProgram` | 删除拷贝构造/赋值，仅保留将源对象 `m_program` 置零的移动语义 |
| 编译报 `#version` 相关错误或直接拒绝文件 | `#version` 必须是着色器源码里第一条有效语句（前面只能有空白/注释）；某些驱动还要求版本与上下文匹配（4.3 上下文不能跑 `#version 460`） | 把 `#version 430 core` 放第一行；根据上下文版本调整；离线 `glslangValidator` 预检 |
| UBO 更新了但画面不动/读不到数据 | 只 `glBindBuffer` 没 `glBindBufferBase`；或 C++ binding 编号与 GLSL `binding = N` 不一致；或 `glBufferSubData` 前没绑到 `GL_UNIFORM_BUFFER` | 用 `glBindBufferBase(GL_UNIFORM_BUFFER, 0, ubo)` 挂绑定点；在 RenderDoc 的 Pipeline State 里核对 UBO 内容与 shader 的 `binding` |
| 画面一片黑，日志却没有任何编译/链接错误 | 程序链接成功但 `glUseProgram` 没调用/调用顺序错；或 VS 没写 `gl_Position`；或全屏 quad 被背面剔除 | RenderDoc 选 draw，确认 current program、VS 输出、剔除状态；先在 VS 里输出固定 `vec4(0,0,0,1)` 验证管线是否通 |
| 修改了 `.frag` 但画面没变化 | 改错目录/文件；程序读的是构建目录下的拷贝；热重载没轮询到（时间戳精度/文件系统）；或 shader 编译失败但旧程序还在跑 | 看终端是否有 `Hot-reloaded` 或 `Compile Error`；确认程序的工作目录与 shader 路径；用 RenderDoc 看实际生效源码 |
| `Shader` 析构时崩溃或报 `GL_INVALID_OPERATION` | `Shader` 对象生命周期比 GL 上下文长，上下文销毁后才 `glDeleteProgram` | 让所有 GL 资源对象在 `glfwDestroyWindow`/`glfwTerminate` 之前析构；或显式 `release()` |

### 排错命令与定位步骤

**第 1 步：离线校验 + 看行号。** 先跑 `glslangValidator`，把语法/类型错误挡在启动前：

```bash
# 若命令不存在，先安装 glslang-tools / Vulkan SDK / brew install glslang
glslangValidator -S vert shaders/wave.vert
glslangValidator -S frag shaders/wave.frag
# 校验通过时退出码为 0 且没有 ERROR 行（部分版本回显文件名）；失败会打印 ERROR: 0:行号: 说明
```

如果离线通过、运行期失败，读 `glGetShaderInfoLog` / `glGetProgramInfoLog` 的原始文本（`Shader.hpp` 已经带路径和行号打印），不要只看“编译失败”四个字。

**第 2 步：确认热重载到底有没有发生。** 修改 `wave.frag` 后看终端：应出现 `[Shader] Hot-reloaded wave.vert + wave.frag`。如果没出现，先看程序是否在轮询（每 0.3 秒一次）、文件路径是否是程序实际读取的路径、修改时间是否真的变了：

```bash
# Linux：确认文件修改时间与大小确实变化（macOS 改用 stat -f '%Sm %z %N'）
stat -c '%y %s %n' shaders/wave.vert shaders/wave.frag
```

示例输出（时间与大小随你的文件变化）：

```text
2026-12-23 10:15:31.000000000 +0800 412 shaders/wave.vert
2026-12-23 10:15:33.000000000 +0800 689 shaders/wave.frag
```

如果时间变了但没重载，检查 `reloadIfChanged()` 是否被调用、是否读到了空文件；如果出现 `Compile Error`，旧 program 会继续保留，按日志行号修正后再保存。

**第 3 步：用 RenderDoc 核对 shader 与 uniform。** 抓帧 → 选中全屏 quad 的 `glDrawElements` → Pipeline State：VS/FS 是否是你改的版本；Uniforms/UBO 里 `uTime`、`uAspect`、`uResolution` 是否合理；Vertex Input 的 `aPos/aUV` 是否来自正确属性。如果 shader 是旧的，查热重载；如果 uniform 全 0，查 `glBindBufferBase` 与 `glBufferSubData`；如果 VS 输出不对，查顶点数据与矩阵。

**第 4 步：校验 UBO 布局。** 用本章“实战小任务”的 Python 脚本算偏移，和 C++ 结构体逐字段对照；必要时在程序里用 `glGetActiveUniformsiv` 查询 `GL_UNIFORM_OFFSET`，或在 RenderDoc 的 UBO 视图里看实际字节。发现 C++ 与 GLSL 偏移不一致，优先把 C++ 结构体改成显式 padding/`vec4`，别靠“改 shader 凑”。

**第 5 步：区分“编译问题”“链接问题”“运行问题”。** 编译失败：看 shader log、行号；链接失败：看 program log，核对 VS out / FS in 名称、类型、`flat`；运行黑屏：先看 RenderDoc 的 current program、`glUseProgram`、属性与 `gl_Position`，再怀疑插值/UBO 数值。把这五步做成固定清单，比随机改代码高效。

### 工程实践建议

- **shader 源文件独立存放**：`shaders/` 与可执行文件工作目录固定；开发用热重载，发布时再把源码嵌入或预编译 SPIR-V。
- **热重载只在 Debug 开启**：每 0.3 秒轮询文件系统对发布包无意义；可以加 `#ifndef NDEBUG` 或配置开关。
- **UBO 结构体集中定义并加 `static_assert`**：C++ 与 GLSL 两份布局要一起改；每个块只保留少量字段，避免大数组和标量数组。
- **显式 `layout(binding = N)`**：别依赖默认绑定点；纹理单元、UBO 绑定点、SSBO 绑定点各自编号并在文档里写清。
- **uniform 访问走缓存**：`glGetUniformLocation` 不要在每帧热路径里反复查；`Shader` 类已经做了缓存，还可以在 Debug 下对 -1 打印警告。
- **离线和运行期双保险**：CI 里跑 `glslangValidator`；运行期保留编译/链接日志与 `glGetError`/KHR_debug，别让“没重编/编译失败”伪装成渲染 bug。

## 实战小任务：预演 `std140` 偏移，再用 RenderDoc 验证 UBO 与热重载

**目标**（15–30 分钟）：用 Python 复算 `SceneParams` 与 `LightBlock` 的 `std140` 偏移；跑通 wave 程序，用 RenderDoc 核对 UBO 数值；改一行 GLSL 验证热重载。

**步骤 1：运行 `std140` 布局脚本。** 新建 `std140_check.py`：

```python
# std140_check.py — 按 std140 规则计算 UBO 成员偏移，与 GLSL 声明对照
def align_up(x, a):
    return (x + a - 1) // a * a

# 类型表: (基准对齐, 占用字节)
TYPES = {
    "float": (4, 4), "int": (4, 4), "uint": (4, 4), "bool": (4, 4),
    "vec2": (8, 8), "vec3": (16, 12), "vec4": (16, 16), "mat4": (16, 64),
}

def layout(name, fields):
    """fields: (字段名, 类型, 数组长度或 None)"""
    rows, off = [], 0
    for fname, ftype, count in fields:
        base_align, size = TYPES[ftype]
        if count is None:
            off = align_up(off, base_align)
            rows.append((fname, off, size))
            off += size
        else:
            # std140：数组元素对齐/步长向上取整到 16 字节
            elem_align = align_up(base_align, 16)
            stride = align_up(size, elem_align)
            off = align_up(off, elem_align)
            for i in range(count):
                rows.append((f"{fname}[{i}]", off, size))
                off += stride
    total = align_up(off, 16)          # std140 块整体按 vec4 对齐
    print(f"=== {name} (std140) ===")
    for fname, o, s in rows:
        print(f"{fname:<18} offset={o:>4}  size={s:>3}")
    print(f"{'total':<18} {total:>4} bytes\n")

scene = [("uTime", "float", None), ("uSunDir", "vec3", None),
         ("uGain", "float", None), ("uWeights", "float", 3),
         ("uViewProj", "mat4", None)]
light = [("uEnabled", "bool", None), ("uRange", "vec2", None),
         ("uColor", "vec3", None), ("uIntensity", "float", None),
         ("uPositions", "vec3", 2)]

layout("SceneParams", scene)
layout("LightBlock", light)
```

预期输出：

```text
=== SceneParams (std140) ===
uTime              offset=   0  size=  4
uSunDir            offset=  16  size= 12
uGain              offset=  28  size=  4
uWeights[0]        offset=  32  size=  4
uWeights[1]        offset=  48  size=  4
uWeights[2]        offset=  64  size=  4
uViewProj          offset=  80  size= 64
total               144 bytes

=== LightBlock (std140) ===
uEnabled           offset=   0  size=  4
uRange             offset=   8  size=  8
uColor             offset=  16  size= 12
uIntensity         offset=  28  size=  4
uPositions[0]      offset=  32  size= 12
uPositions[1]      offset=  48  size= 12
total                64 bytes
```

**步骤 2：运行 wave 程序并核对 UBO。** 用第 2 章的全屏 quad VAO 与本章 `Shader` 类跑起来，确认终端有 `[Shader] Loaded wave.vert + wave.frag`。用 RenderDoc 启动并抓帧，选中 `glDrawElements`，在 Pipeline State 里记录：`uTime` 是否随时间变化、`uAspect` 是否约等于窗口宽高比、`uResolution` 是否约等于帧缓冲宽高。若全 0，回查 `glBindBufferBase(GL_UNIFORM_BUFFER, 0, ubo)` 是否调用、`glBufferSubData` 是否绑定了 UBO、C++ 结构体是否 16 字节。

**步骤 3：验证热重载。** 把 `wave.frag` 中的 `sin(dist * 14.0 - uTime * 2.5)` 改成 `sin(dist * 28.0 - uTime * 2.5)` 保存。预期 0.3 秒内终端打印 `[Shader] Hot-reloaded wave.vert + wave.frag`，窗口波纹变密；再次用 RenderDoc 抓帧，Pipeline State 的 FS 源码应显示 `28.0`。再故意写一个语法错误（例如删掉分号）保存，预期打印编译错误、旧画面继续运行；修正后保存恢复。

**预期输出**：Python 输出的 144 字节与 64 字节布局表；程序启动与热重载日志；RenderDoc 中 UBO 数值与 shader 源码变化。

**验收标准**：能解释 `uWeights[1]` 为什么在 48 而不是 36；能说清 `uGain` 为什么能放在 28；能指出“UBO 全 0”的至少两个排查点；热重载失败时旧画面仍在运行。

**可选扩展**：在 `wave.frag` 里把 `FrameParams` 改成 `float uTime; vec2 uResolution; float uAspect;`（不更新 C++ 结构体），重新运行并观察 `uAspect`/`uResolution` 变乱或为 0，用 Python 算一下新布局（`uAspect` 在 16，块大小 24）并解释为什么；再把 C++ 端补齐到 24 字节验证修复。

## 本章小结

- **编译链接**：GLSL 由驱动运行期编译；阶段错误看 `glGetShaderInfoLog`，跨阶段匹配错误看 `glGetProgramInfoLog`；离线 `glslangValidator` 可提前拦截语法/类型问题。
- **插值**：`smooth` 做透视校正（先插值 `属性/w` 与 `1/w` 再相除），`noperspective` 屏幕线性，`flat` 取激发顶点；整型必须 `flat`。屏幕走一半、纹理只走 1/6 的例子要能脱口而出。
- **UBO 对齐**：`std140` 下标量 4、`vec2` 8、`vec3/vec4` 16、数组与嵌套结构体按 16 对齐、`mat4` 64；C++ 结构体必须镜像偏移，别靠自然对齐猜。
- **UBO vs SSBO**：只读共享小块用 UBO（`std140`），可读写大数组/原子操作用 SSBO（`std430`）；`binding` 用 `glBindBufferBase` 挂，和 `glBindBuffer` 不是一回事。
- **热重载**：时间戳轮询 + 临时 program 编译链接成功后再原子替换；失败保留旧画面；`Shader` 删拷贝、留移动，并在 GL 上下文销毁前析构。
- **遇到问题查哪里**：编译/链接错误看日志与 `glslangValidator`；UBO 数值不对看 RenderDoc 的 UBO/Uniform 与 Python 布局脚本；画面怪但无报错先查 VS out / FS in 与 `flat`。下一章进入纹理，处理 UV、Mipmap 与 sRGB 线性工作流。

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

对应 C++ 端可直接写为 `{ uint32_t enabled; float _pad; float range[2]; float color[3]; float intensity; float positions[2][4]; }`，并用 `static_assert(sizeof(...) == 64)` 守卫。注意 `positions[2][4]` 每个元素 16 字节，不能用 `float positions[2][3]`（那会变成 24 字节并破坏后续对齐）；`bool` 在 GLSL 里占 4 字节，C++ 端用 `uint32_t` 更稳妥。也可以用本章的 Python 布局脚本验算。

</details>

2. **透视校正插值计算**：某三角形中一条边投影到屏幕上的两个端点为 `A(z = -2, u = 0.2)` 与 `B(z = -10, u = 1.0)`（设 `w = -z`）。请问在屏幕比例 `t = 0.6`（靠近 B 一侧）处，透视校正插值得到的 u 值是多少？它与错误屏幕线性插值相差多少？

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

而错误的屏幕线性插值为 $0.4 \times 0.2 + 0.6 \times 1.0 = \mathbf{0.6800}$，两者相差高达 **$0.2954$**（接近整张纹理三分之一的宽度！）。这也说明为什么斜向地面的纹理如果不用透视校正会出现明显折痕：靠近远端（B 在屏幕更远）的 u 实际上应该比 0.68 小得多。

</details>

3. **UBO 与 `std430` 对比**：如果在 SSBO 中声明一个包含 1,000 个 `float` 的数组 `float heights[1000];`，对比 `std140` 与 `std430` 各自占用的总显存字节数，以及在片段着色器里修改 `heights[i]` 是否需要考虑内存屏障？

<details>
<summary>参考答案与解题思路</summary>

- `std140`：每个 `float` 元素被强行对齐为 16 字节，总计 $1000 \times 16 = \mathbf{16{,}000}$ 字节（空间利用率仅 25%）。
- `std430`：标量数组按自身对齐（4 字节）紧凑排布，总计 $1000 \times 4 = \mathbf{4{,}000}$ 字节，**直接省下 75% 空间与带宽**。
- 当着色器向 SSBO 写入数据后，如果后续绘制 Pass 或 CPU 马上读取它，**必须显式调用 `glMemoryBarrier(GL_SHADER_STORAGE_BARRIER_BIT)`**（或对应的 `GL_BUFFER_UPDATE_BARRIER_BIT` 等），因为 GPU 缓存与异步管线不会自动为通用存储写入做跨阶段同步。

补充：`std430` 用在 SSBO 上是标准做法；不要把它直接套到 UBO 的 `std140` 结构体上，否则 C++ 偏移会全部对不上。`std140` 的 16 字节数组步长是规范行为，不是驱动 bug；如果只是读取少量标量，不妨把它们打包进 `vec4` 来避免数组步长浪费。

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

还可以更进一步：把“读取到的源码是否为空”也作为判断条件，或者对“编译失败”做退避（例如失败后 1 秒内不重复编译），避免编辑器保存大文件时日志刷屏。另一种更稳的做法是监听文件系统事件（inotify/ReadDirectoryChangesW）并在事件后延迟 50~100 ms 再读文件，但会引入平台相关代码；对教学与大多数工具项目，时间戳 + 空文件重试已经够用。

</details>
