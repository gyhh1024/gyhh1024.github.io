---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 4
series_title: OpenGL
tags: [OpenGL, 纹理, Mipmap, 各向异性过滤, sRGB, Gamma]
title: OpenGL 04 · 纹理系统、Mipmap 与 sRGB 线性工作流
summary: 手算双线性插值与 Mipmap 显存开销，拆解纹理单元槽位绑定机制，用数值证明 Gamma 2.2 失真根源并构建 sRGB 线性渲染管线与多纹理示例。
---

## 本章目标与前置知识

纯色与渐变顶点色远远不足以表现砖墙、木纹、草地和金属划痕。想要在不疯狂堆砌三角面的前提下注入海量表面细节，渲染管线依赖的核心机制就是**纹理映射（Texture Mapping）**。

然而，把一张 PNG 贴到矩形上只是表面功夫；工程里真正拉开新手与老手差距的，是两个隐蔽却致命的问题：远处斜向地面为什么会出现刺眼的摩尔纹闪烁？为什么明明按公式算了光照，画面阴影却发灰发白、怎么调都不像真实照片？学完本章，你应当能够：

- 掌握 UV 坐标规范、纹理像素中心、4 种 ST 环绕模式，并手算 **2×2 双线性插值**的精确数值。
- 说清 **Mipmap 三线性过滤**的屏幕空间导数 `dFdx/dFdy` 选层公式、**各向异性过滤**原理，并定量推导 Mipmap 的 $4/3$ 显存膨胀与压缩纹理（BC7）优势。
- 画清 **纹理单元（`GL_TEXTURE0 + i`）→ 纹理对象 → `sampler2D` uniform** 的三方间接绑定关系。
- 用精确数值证明 **Gamma 2.2 与 sRGB** 的必要性，排查未解码、未编码、双重编码三种失真，正确配置 `GL_SRGB8_ALPHA8` 与 `GL_FRAMEBUFFER_SRGB`。
- 使用 `stb_image` 编写完整的多纹理混合 C++ + GLSL 程序（涵盖 `GL_UNPACK_ALIGNMENT` 对齐与 Y 轴翻转）。

**前置知识**：第 2 章的 VAO/VBO/EBO、第 3 章的透视校正 UV 插值与 RAII `Shader` 类。

## UV 坐标、ST 环绕模式与采样过滤数学

OpenGL 习惯把纹理的两个归一化轴记为 $(s, t)$（等价于 $(u, v)$，三维纹理再加 $r$），范围通常是 $[0, 1]^2$。和窗口坐标一样，OpenGL 的纹理坐标原点 $(0, 0)$ 位于**左下角**，而绝大多数磁盘图像（PNG/JPG/BMP）的第 0 行位于**左上角**——因此使用 `stb_image` 加载纹理时，通常需要提前调用 `stbi_set_flip_vertically_on_load(true)`。

当 UV 超出 $[0, 1]$ 范围时，由 **环绕模式（Wrapping Mode）** 决定采样行为：

| 枚举 | 超界行为 | 典型应用场景 |
| --- | --- | --- |
| `GL_REPEAT`（默认） | 丢弃整数部分循环平铺（`u - floor(u)`） | 砖墙、地板、草地等可无缝平铺纹理 |
| `GL_MIRRORED_REPEAT` | 每跨越整数镜像翻转一次 | 隐藏平铺接缝、对称图案 |
| `GL_CLAMP_TO_EDGE` | 钳制到边缘纹理像素 | **Skybox 天空盒、UI 图标、非平铺后处理**（防接缝渗色！） |
| `GL_CLAMP_TO_BORDER` | 统一返回 `GL_TEXTURE_BORDER_COLOR` | 阴影贴图视锥外部设为纯白（不投射阴影） |

### 最近邻与双线性插值（完整手算算例）

一张纹理被映射到屏幕上时，一个屏幕像素可能只覆盖纹理的一小块（**放大 Magnification**，`GL_TEXTURE_MAG_FILTER`），也可能同时吞下几十个纹理像素（**缩小 Minification**，`GL_TEXTURE_MIN_FILTER`）。放大时常见两种算法：

- **最近邻（`GL_NEAREST`）**：直接四舍五入取离采样点最近的一个纹素（Texel），边缘锐利呈现像素颗粒感，适合复古像素风游戏。
- **双线性插值（`GL_LINEAR`）**：取采样点周围最近的 $2 \times 2$ 个纹素，先沿 $s$ 轴做两次线性插值，再沿 $t$ 轴做一次线性插值。

假设某纹理的局部 $2 \times 2$ 纹素中心（注意纹素中心在整数偏移 $+0.5$ 处）灰度值分别为：左下 $C_{00}=100$、右下 $C_{10}=200$、左上 $C_{01}=50$、右上 $C_{11}=150$。若采样点落在相对纹素坐标 $(f_x, f_y) = (0.3, 0.6)$：

1. 下边沿水平插值：$B = (1 - 0.3) \times 100 + 0.3 \times 200 = 70 + 60 = 130$。
2. 上边沿水平插值：$T = (1 - 0.3) \times 50 + 0.3 \times 150 = 35 + 45 = 80$。
3. 垂直方向插值：$C = (1 - 0.6) \times 130 + 0.6 \times 80 = 52 + 48 = \mathbf{100}$。

等价的展开式是 $C = (1-f_x)(1-f_y)C_{00} + f_x(1-f_y)C_{10} + (1-f_x)f_y C_{01} + f_x f_y C_{11}$，现代 GPU 纹理单元（TMU）在硬件里一个时钟周期即可并行完成这组乘加运算。

## Mipmap 缩略图链、各向异性过滤与显存定量计算

如果在远景上依然只对高分辨率纹理做双线性插值，一个屏幕像素内部可能横跨 $16 \times 16$ 个纹素，采样器却只抓了其中 4 个——这严重违反奈奎斯特采样定理，产生剧烈的**走样锯齿、摩尔纹与镜头移动时的闪烁（Shimmering）**。

**Mipmap（多级渐远纹理）** 在初始化时预生成一系列宽高逐级减半的预滤波纹理：第 0 层为 $W \times H$，第 1 层为 $(W/2) \times (H/2)$，直到 $1 \times 1$。对于 $2048 \times 2048$ 的正方形纹理，共有 $\log_2(2048) + 1 = 12$ 层。

### GPU 如何自动选层（LOD $\lambda$ 公式）

光栅化时 GPU 总是以 **$2 \times 2$ 像素四元组（Quad）** 为单位并行执行片段着色器，因此它可以免费做相邻像素差分，得到 UV 对屏幕像素坐标的偏导数 $(\frac{\partial u}{\partial x}, \frac{\partial v}{\partial x})$ 和 $(\frac{\partial u}{\partial y}, \frac{\partial v}{\partial y})$（GLSL 中对应 `dFdx` / `dFdy`）。定义屏幕每移动 1 像素跨越的最大纹素跨度 $\rho$：

$$
\rho = \max\!\left(\sqrt{\left(\frac{\partial u}{\partial x} W\right)^2 + \left(\frac{\partial v}{\partial x} H\right)^2},\; \sqrt{\left(\frac{\partial u}{\partial y} W\right)^2 + \left(\frac{\partial v}{\partial y} H\right)^2}\right)
$$

理想的连续层级即为：

$$
\lambda = \log_2(\rho)
$$

例如某像素在横向上覆盖了 4 个纹素、纵向覆盖了 2 个纹素，则 $\rho = 4 \implies \lambda = \log_2 4 = 2$，硬件去读长宽缩小 $4\times$ 的 **Level 2**！若 $\lambda$ 是小数（如 $2.35$），**三线性过滤（`GL_LINEAR_MIPMAP_LINEAR`）** 会在 Level 2 和 Level 3 各自做一次双线性插值（共 8 个纹素），再按小数权重 $0.35$ 做第三次线性混合，彻底消除层与层切换的突兀跳变带。

### 各向异性过滤（Anisotropic Filtering）

注意到上式对两个方向取了 `max`：当玩家站在长长的走廊上斜着看地板时，屏幕上 1 个像素在横向可能只覆盖 1 个纹素，在纵深方向却覆盖了 **16 个纹素**！普通各向同性 Mipmap 只能粗暴选择 Level 4，结果纵深方向不闪烁了，**横向却跟着糊成一团泥浆**。

**各向异性过滤**（属于广泛支持的扩展 `EXT_texture_filter_anisotropic`，OpenGL 4.6 起纳入核心查询）会沿着拉长的足迹主轴方向（由偏导数张成）采样多组（如 4×、8×、16×）低层级纹素再求平均，既压制远端闪烁，又让斜向地砖保持惊人的锐利度。

### Mipmap 显存占用精确推导

许多开发者担心开启 Mipmap 会让显存翻倍。其实由等比级数求和可得总面积占比：

$$
1 + \frac{1}{4} + \frac{1}{16} + \frac{1}{64} + \cdots = \frac{1}{1 - \frac{1}{4}} = \frac{4}{3} \approx 1.3333
$$

**Mipmap 永远只额外增加约 $33.3\%$ 的显存**！同时因为它大幅提高了远处纹理读取的缓存命中率，实际渲染帧率反而常常**比不开 Mipmap 更快**。以一张 $2048 \times 2048$ 纹理为例：

| 纹理格式 | 基础层 (Level 0) | 含完整 12 层 Mipmap | 每像素平均位数 (含 Mip) |
| --- | --- | --- | --- |
| `GL_RGBA8` / `GL_SRGB8_ALPHA8` | `16.00 MiB` | **`21.33 MiB`** ($22{,}369{,}620$ B) | `42.67 bpp` |
| `GL_RGBA16F`（HDR 环境贴图） | `32.00 MiB` | **`42.67 MiB`** | `85.33 bpp` |
| 块压缩 **BC7** / **ASTC 4×4**（1 B/px） | `4.00 MiB` | **`5.33 MiB`** | `10.67 bpp` |

可以看到，真实游戏引擎绝少在运行时直接存未压缩 `RGBA8`，而是普遍离线压成 BCn（桌面）或 ASTC（移动）格式，硬件纹理单元可在采样瞬间免费解压，显存与带宽直接省掉 **75%**。

## 纹理单元（Texture Unit）绑定机制

在片段着色器里可能同时需要漫反射贴图、法线贴图、粗糙度贴图与阴影贴图。OpenGL 用**编号的纹理单元（槽位 `GL_TEXTURE0`, `GL_TEXTURE1`, ...，规范保证片段着色器至少可用 16 个）**作为中间人，把 C++ 创建的纹理对象 ID 与 GLSL 中的 `sampler2D` 关联起来。

```svg
<!-- caption: 图 4-1：纹理单元（GL_TEXTURE0+i）到纹理对象与 GLSL sampler2D 的间接映射 -->
<svg viewBox="0 0 760 230" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-t4" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-g4" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="230" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">OpenGL 多纹理绑定机制：GLSL Sampler → 纹理单元 → 纹理对象</text>

  <!-- Column 1: GLSL Uniforms -->
  <rect x="28" y="48" width="194" height="160" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="125" y="69" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">片段着色器 (GLSL)</text>
  <rect x="44" y="88" width="162" height="44" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="125" y="106" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">sampler2D uTexBase</text>
  <text x="125" y="123" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">uniform 值 = 0</text>
  <rect x="44" y="148" width="162" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="125" y="166" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">sampler2D uTexMix</text>
  <text x="125" y="183" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">uniform 值 = 1</text>

  <!-- Column 2: Active Texture Units -->
  <rect x="282" y="48" width="196" height="160" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="69" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">上下文纹理单元槽位</text>
  <rect x="298" y="88" width="164" height="44" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="380" y="106" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">GL_TEXTURE0 (槽 0)</text>
  <text x="380" y="123" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">glActiveTexture(GL_TEXTURE0)</text>
  <rect x="298" y="148" width="164" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="380" y="166" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">GL_TEXTURE1 (槽 1)</text>
  <text x="380" y="183" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">glActiveTexture(GL_TEXTURE1)</text>

  <!-- Column 3: Texture Objects in VRAM -->
  <rect x="538" y="48" width="194" height="160" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="635" y="69" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">VRAM 纹理对象</text>
  <rect x="554" y="88" width="162" height="44" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="635" y="106" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">texWood (id=1)</text>
  <text x="635" y="123" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">GL_SRGB8_ALPHA8 + Mip</text>
  <rect x="554" y="148" width="162" height="44" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="635" y="166" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">texLogo (id=2)</text>
  <text x="635" y="183" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">GL_SRGB8_ALPHA8 + Mip</text>

  <!-- Arrows -->
  <line x1="206" y1="110" x2="294" y2="110" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-t4)"/>
  <line x1="462" y1="110" x2="550" y2="110" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-t4)"/>
  <line x1="206" y1="170" x2="294" y2="170" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr-g4)"/>
  <line x1="462" y1="170" x2="550" y2="170" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr-g4)"/>
</svg>
```

> [!NOTE]
> 在 OpenGL 4.2+ GLSL 中，可以直接在着色器里写 `layout (binding = 0) uniform sampler2D uTexBase;`，从而免去 C++ 端调用 `shader.setInt("uTexBase", 0)`。另外要注意：`glBindTexture` 绑定的对象总是挂到**最近一次 `glActiveTexture` 选中的槽位**上；切槽位不会破坏之前槽位的绑定。

## Gamma 2.2 与 sRGB 线性光照工作流

这是图形学初学者最容易忽视、却直接决定画面是否具有电影质感的核心原理。

历史上的 CRT 显示器有一个物理非线性特性：输入电压值 $x \in [0, 1]$ 与屏幕真正发出的物理光亮度 $L$ 之间不是直线，而近似为幂函数 $L \approx x^{2.2}$。更巧的是，**人眼对暗部亮度变化远比对亮部敏感**——把 8 位图像（0~255）的编码值放在非线性的 **sRGB 空间**（近似 $x^{1/2.2}$）存储，相当于把更多量化码字分配给暗部，避免暗墙出现明显色阶断层（Banding）。

精确的 sRGB 编码（线性 → sRGB）和解码（sRGB → 线性）分段函数为：

$$
C_{\text{srgb}} = \begin{cases} 12.92\,C_{\text{lin}}, & C_{\text{lin}} \le 0.0031308 \\ 1.055\,C_{\text{lin}}^{1/2.4} - 0.055, & C_{\text{lin}} > 0.0031308 \end{cases}
$$

常用工程近似为 $C_{\text{srgb}} \approx C_{\text{lin}}^{1/2.2}$ 与 $C_{\text{lin}} \approx C_{\text{srgb}}^{2.2}$。看一个让人醒悟的数值事实：
- **物理上亮度一半的光（$C_{\text{lin}} = 0.5$）**，编码成 sRGB 后存进 PNG 的数值是 **$0.7354$**（约 `188/255`），而非 `0.5`！
- 反过来，美术师在 Photoshop 里拉出一个肉眼看着“正中灰”的 `128/255`（$C_{\text{srgb}} = 0.5$），它的真实物理反射率其实只有 **$0.2140$**！

### 为什么未校正会导致光照发灰或过暗？

**所有光照加法、乘法、能量衰减和 Alpha 混合都必须在物理线性空间中进行**（因为现实世界中两盏 0.5 功率的灯泡照在一起亮度就是 1.0）。假设材质基色贴图存的是肉眼看起来的中灰 $C_{\text{srgb}} = 0.5$（真实反射率 $0.2140$），被一盏线性强度为 $0.5$ 的光照亮，**唯一正确的物理输出亮度是 $0.2140 \times 0.5 = 0.1070$**（编码回 sRGB 为 `0.3607`）。对比以下四种管线配置：

| 管线配置 | 纹理采样值 | 着色器计算 ($\times 0.5$) | 写入帧缓冲值 | 显示器最终物理亮度 | 结果评价 |
| --- | --- | --- | --- | --- | --- |
| **正确：sRGB 输入 + sRGB 输出** | `0.2140`（硬件解码） | `0.1070` | `0.3607`（硬件编码） | **`0.1070`** | **物理准确，明暗对比通透** |
| 错误 1：未解码 + 启用 Gamma 输出 | `0.5000`（误当线性） | `0.2500` | `0.5325` | **`0.2500`**（亮 **2.34×**！） | **暗部严重发灰、像蒙了白雾** |
| 错误 2：已解码 + 未编码输出 | `0.2140` | `0.1070` | `0.1070` | **`0.0073`**（死黑一片！） | 暗部压死、细节全丢 |
| 错误 3：双重编码（手动 `pow` + `GL_FRAMEBUFFER_SRGB`） | `0.2140` | `0.1070` | 约 `0.62` | 约 `0.35`（严重泛白） | 灰雾感比错误 1 更夸张 |

特别是极暗材质（比如物理反射率 `0.05` 的黑曜石，在 PNG 里存为 `sRGB = 0.2478`），如果忘记把纹理标成 `GL_SRGB8_ALPHA8` 解码，却在输出端做了 Gamma 编码，屏幕亮度会被凭空放大 **$0.2478 / 0.05 \approx 4.96$ 倍**——难怪新手渲染出来的黑色皮革总是泛着一股廉价的塑料灰！

```svg
<!-- caption: 图 4-2：Gamma 2.2 幂曲线与现代 OpenGL sRGB 线性渲染全链路 -->
<svg viewBox="0 0 760 278" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-l4" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-m4" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="278" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">Gamma 2.2 编解码曲线 与 正确的 sRGB 线性工作流</text>

  <!-- Left: Gamma curve plot x:66..246 (180), y:214..54 (160) -->
  <rect x="24" y="42" width="246" height="214" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="66" y1="214" x2="246" y2="214" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="66" y1="54" x2="66" y2="214" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <!-- Diagonal linear -->
  <line x1="66" y1="214" x2="246" y2="54" stroke="var(--svg-muted)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <!-- Encode x^(1/2.2): x=0,0.1,0.2,0.3,0.5,0.7,1.0 -> y=0,0.351,0.481,0.579,0.730,0.850,1.0 -->
  <polyline fill="none" stroke="var(--svg-green)" stroke-width="2.2"
    points="66,214 84,157.8 102,137 120,121.4 156,97.2 192,78 246,54"/>
  <!-- Decode x^2.2: x=0,0.2,0.4,0.5,0.6,0.8,1.0 -> y=0,0.029,0.133,0.218,0.325,0.612,1.0 -->
  <polyline fill="none" stroke="var(--svg-rose)" stroke-width="2.2"
    points="66,214 102,209.4 138,192.7 156,179.1 174,162 210,116.1 246,54"/>
  <!-- Midpoint dots at x=0.5 (156) -->
  <line x1="156" y1="214" x2="156" y2="97.2" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="2 2"/>
  <circle cx="156" cy="97.2" r="3.5" fill="var(--svg-green)"/>
  <circle cx="156" cy="179.1" r="3.5" fill="var(--svg-rose)"/>
  <text x="148" y="90" font-size="9" text-anchor="end" fill="var(--svg-green)" font-family="var(--font-mono)">0.73</text>
  <text x="163" y="185" font-size="9" fill="var(--svg-rose)" font-family="var(--font-mono)">0.22</text>
  <text x="156" y="232" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">输入 x（中点 0.5）</text>
  <text x="74" y="68" font-size="9.2" fill="var(--svg-green)">编码 x^(1/2.2)</text>
  <text x="172" y="206" font-size="9.2" fill="var(--svg-rose)">解码 x^2.2</text>
  <text x="147" y="248" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">线性 ↔ sRGB 互为逆曲线</text>

  <!-- Right: Linear pipeline flowchart -->
  <rect x="288" y="42" width="448" height="214" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="512" y="65" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">正确的线性渲染数据流（全程无需手动写 pow！）</text>

  <!-- Row 1: Albedo sRGB -> Decode -> Linear Shader -->
  <g font-size="10.2" text-anchor="middle">
    <rect x="306" y="88" width="96" height="50" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
    <text x="354" y="108" font-weight="700" fill="var(--svg-amber)">反照率贴图</text>
    <text x="354" y="124" font-size="9.2" fill="var(--svg-ink)">PNG (sRGB)</text>

    <line x1="402" y1="113" x2="424" y2="113" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-l4)"/>

    <rect x="428" y="82" width="110" height="62" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
    <text x="483" y="102" font-weight="700" fill="var(--svg-accent)">TMU 硬件解码</text>
    <text x="483" y="117" font-size="9" fill="var(--svg-ink)" font-family="var(--font-mono)">GL_SRGB8_ALPHA8</text>
    <text x="483" y="132" font-size="9" fill="var(--svg-muted)">sRGB → 线性</text>

    <line x1="538" y1="113" x2="560" y2="113" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-l4)"/>

    <rect x="564" y="82" width="152" height="62" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
    <text x="640" y="102" font-weight="700" fill="var(--svg-green)">片段着色器 (线性!)</text>
    <text x="640" y="118" font-size="9.3" fill="var(--svg-ink)">光照 / 混合 / 后处理</text>
    <text x="640" y="133" font-size="9" fill="var(--svg-muted)">物理能量守恒</text>
  </g>

  <!-- Vertical arrow down -->
  <line x1="640" y1="144" x2="640" y2="174" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-l4)"/>

  <!-- Row 2: Data textures note + sRGB FBO encode -> Monitor -->
  <g font-size="10.2" text-anchor="middle">
    <rect x="306" y="160" width="208" height="44" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 2"/>
    <text x="410" y="178" font-size="9.6" font-weight="700" fill="var(--svg-ink)">非颜色贴图保持线性 (GL_RGBA8)!</text>
    <text x="410" y="194" font-size="9" fill="var(--svg-muted)">法线 / 粗糙度 / 金属度 / 高度图 禁解码</text>
    <line x1="514" y1="182" x2="538" y2="130" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="3 2" marker-end="url(#arr-m4)"/>

    <rect x="564" y="178" width="152" height="58" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="640" y="198" font-weight="700" fill="var(--svg-teal)">sRGB 帧缓冲编码</text>
    <text x="640" y="213" font-size="8.9" fill="var(--svg-ink)" font-family="var(--font-mono)">GL_FRAMEBUFFER_SRGB</text>
    <text x="640" y="227" font-size="9" fill="var(--svg-muted)">线性 → sRGB → 显示器</text>
  </g>
  <text x="412" y="232" text-anchor="middle" font-size="9.5" fill="var(--svg-accent)">硬件保证先 sRGB 解码再双线性插值过滤，零误差！</text>
</svg>
```

> [!IMPORTANT]
> **切记区分数据贴图与颜色贴图**：只有人眼直接观看的**反照率（Albedo/Diffuse）贴图、自发光贴图**才使用 `GL_SRGB8` / `GL_SRGB8_ALPHA8`；而**法线贴图（Normal）、粗糙度（Roughness）、金属度（Metallic）、环境光遮蔽（AO）与高度图**存储的是纯数学向量或系数，本身就是线性数据，**绝不能设为 sRGB 格式**，否则所有光照方向与粗糙度都会彻底算歪！

## 完整 C++ 与 GLSL 示例：`stb_image` 双纹理线性混合

`stb_image.h` 是单头文件图像解码神器（仅需在一个 `.cpp` 文件中定义 `STB_IMAGE_IMPLEMENTATION`）。下面的示例展示加载两张纹理（或当文件缺失时优雅回退到程序生成的棋盘格与渐变徽标，保证你克隆后立即可见效果！），分别绑定到 `GL_TEXTURE0` 与 `GL_TEXTURE1`，开启 sRGB 管线与各向异性过滤，在 GLSL 中按键盘上下键动态调整混合比例。

```cpp
// main.cpp — 双纹理线性 sRGB 混合 + Mipmap + 各向异性过滤
#include <glad/glad.h>
#include <GLFW/glfw3.h>

#define STB_IMAGE_IMPLEMENTATION
#include "stb_image.h"

#include "Shader.hpp" // 复用第 3 章封装

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

namespace {

// 从文件加载纹理（若文件不存在，则生成程序化测试图案便于零依赖复现）
GLuint loadTexture2D(const char* path, bool isSRGB, int fallbackMode) {
    int width = 0, height = 0, channels = 0;
    stbi_set_flip_vertically_on_load(true);
    unsigned char* data = stbi_load(path, &width, &height, &channels, 4);

    std::vector<uint8_t> fallback;
    if (!data) {
        std::cout << "[Tex] '" << path << "' not found, generating procedural fallback\n";
        width = 256;
        height = 256;
        channels = 4;
        fallback.resize(static_cast<size_t>(width) * height * 4);
        for (int y = 0; y < height; ++y) {
            for (int x = 0; x < width; ++x) {
                const size_t i = (static_cast<size_t>(y) * width + x) * 4;
                if (fallbackMode == 0) {
                    // 高对比棋盘格（方便直观观察双线性/各向异性与 sRGB 灰阶）
                    const bool dark = (((x / 32) + (y / 32)) % 2) == 0;
                    const uint8_t v = dark ? 42 : 210;
                    fallback[i + 0] = v;
                    fallback[i + 1] = dark ? 52 : 205;
                    fallback[i + 2] = dark ? 68 : 196;
                    fallback[i + 3] = 255;
                } else {
                    // 温暖琥珀斜向条纹
                    const bool stripe = (((x + y) / 24) % 2) == 0;
                    fallback[i + 0] = stripe ? 235 : 40;
                    fallback[i + 1] = stripe ? 160 : 120;
                    fallback[i + 2] = stripe ? 55  : 220;
                    fallback[i + 3] = 255;
                }
            }
        }
        data = fallback.data();
    }

    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);

    // 关键细节：默认行对齐是 4 字节，RGB 3 通道或奇数宽度纹理若不设 1 会斜切崩坏！
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);

    const GLenum internalFmt = isSRGB ? GL_SRGB8_ALPHA8 : GL_RGBA8;
    glTexImage2D(GL_TEXTURE_2D, 0, internalFmt, width, height, 0,
                 GL_RGBA, GL_UNSIGNED_BYTE, data);
    glGenerateMipmap(GL_TEXTURE_2D);

    // 环绕与三线性 Mipmap 过滤
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);

    // 可选开启各向异性过滤（先查询硬件支持上限）
    if (GLAD_GL_EXT_texture_filter_anisotropic) {
        GLfloat maxAniso = 1.0f;
        glGetFloatv(GL_MAX_TEXTURE_MAX_ANISOTROPY_EXT, &maxAniso);
        glTexParameterf(GL_TEXTURE_2D, GL_TEXTURE_MAX_ANISOTROPY_EXT,
                        std::min(maxAniso, 8.0f));
    }

    if (fallback.empty()) {
        stbi_image_free(data);
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    return tex;
}

} // namespace

// 对应顶点/片段着色器路径：shaders/tex_mix.vert & shaders/tex_mix.frag
/*
// shaders/tex_mix.vert
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec2 aUV;
out vec2 vUV;
void main() {
    gl_Position = vec4(aPos, 1.0);
    vUV = aUV * 2.0; // 平铺 2×2 次，直观检验 GL_REPEAT
}

// shaders/tex_mix.frag
#version 330 core
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uTexBase;
uniform sampler2D uTexOverlay;
uniform float uMix;
void main() {
    // 硬件已将 sRGB 贴图自动解码为线性值，这里 mix() 处于物理线性空间！
    vec3 c0 = texture(uTexBase, vUV).rgb;
    vec3 c1 = texture(uTexOverlay, vUV).rgb;
    FragColor = vec4(mix(c0, c1, uMix), 1.0);
}
*/

int main() {
    if (!glfwInit()) return -1;
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 4);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
    glfwWindowHint(GLFW_SRGB_CAPABLE, GLFW_TRUE); // 向窗口系统请求支持 sRGB 的默认帧缓冲

    GLFWwindow* window = glfwCreateWindow(
        1024, 768, "OpenGL 04 - Textures, Mipmap & sRGB", nullptr, nullptr);
    if (!window) { glfwTerminate(); return -1; }
    glfwMakeContextCurrent(window);
    if (!gladLoadGLLoader(reinterpret_cast<GLADloadproc>(glfwGetProcAddress))) return -1;
    glfwSwapInterval(1);

    // 核心：开启帧缓冲写入时自动 线性 -> sRGB 编码（注意此时切忌再手动 pow！）
    glEnable(GL_FRAMEBUFFER_SRGB);

    Shader shader("shaders/tex_mix.vert", "shaders/tex_mix.frag");

    const float verts[] = {
        // pos               // uv
        -0.75f, -0.75f, 0.0f,  0.0f, 0.0f,
         0.75f, -0.75f, 0.0f,  1.0f, 0.0f,
         0.75f,  0.75f, 0.0f,  1.0f, 1.0f,
        -0.75f,  0.75f, 0.0f,  0.0f, 1.0f,
    };
    const uint32_t idx[] = { 0, 1, 2, 2, 3, 0 };

    GLuint vao = 0, vbo = 0, ebo = 0;
    glGenVertexArrays(1, &vao);
    glGenBuffers(1, &vbo);
    glGenBuffers(1, &ebo);
    glBindVertexArray(vao);
    glBindBuffer(GL_ARRAY_BUFFER, vbo);
    glBufferData(GL_ARRAY_BUFFER, sizeof(verts), verts, GL_STATIC_DRAW);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER, sizeof(idx), idx, GL_STATIC_DRAW);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 5 * sizeof(float), nullptr);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, 5 * sizeof(float),
                          reinterpret_cast<const void*>(3 * sizeof(float)));
    glEnableVertexAttribArray(1);
    glBindVertexArray(0);

    GLuint texBase    = loadTexture2D("assets/checker.png", true, 0);
    GLuint texOverlay = loadTexture2D("assets/stripes.png", true, 1);

    // 绑定一次 sampler 对应的纹理单元编号即可
    shader.use();
    shader.setInt("uTexBase", 0);
    shader.setInt("uTexOverlay", 1);

    float mixRatio = 0.35f;
    while (!glfwWindowShouldClose(window)) {
        if (glfwGetKey(window, GLFW_KEY_ESCAPE) == GLFW_PRESS)
            glfwSetWindowShouldClose(window, GLFW_TRUE);
        if (glfwGetKey(window, GLFW_KEY_UP) == GLFW_PRESS)
            mixRatio = std::min(1.0f, mixRatio + 0.01f);
        if (glfwGetKey(window, GLFW_KEY_DOWN) == GLFW_PRESS)
            mixRatio = std::max(0.0f, mixRatio - 0.01f);

        glClearColor(0.04f, 0.05f, 0.07f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT);

        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, texBase);
        glActiveTexture(GL_TEXTURE1);
        glBindTexture(GL_TEXTURE_2D, texOverlay);

        shader.use();
        shader.setFloat("uMix", mixRatio);
        glBindVertexArray(vao);
        glDrawElements(GL_TRIANGLES, 6, GL_UNSIGNED_INT, nullptr);

        glfwSwapBuffers(window);
        glfwPollEvents();
    }

    glDeleteTextures(1, &texBase);
    glDeleteTextures(1, &texOverlay);
    glDeleteVertexArrays(1, &vao);
    glDeleteBuffers(1, &vbo);
    glDeleteBuffers(1, &ebo);
    glfwDestroyWindow(window);
    glfwTerminate();
    return 0;
}
```

典型运行终端输出：

```text
[Shader] Loaded tex_mix.vert + tex_mix.frag
[Tex] 'assets/checker.png' not found, generating procedural fallback
[Tex] 'assets/stripes.png' not found, generating procedural fallback
```

窗口中会呈现清晰锐利的 `2×2` 平铺棋盘格与斜向条纹线性融合画面。若把 `glEnable(GL_FRAMEBUFFER_SRGB)` 注释掉再运行对比，会立刻看到整个画面显著变暗、中间灰阶沉闷下去；而如果把 `isSRGB` 改为 `false` 同时保留 `glEnable(GL_FRAMEBUFFER_SRGB)`，画面则会像罩了一层白雾一样发灰发粉！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 贴图上下颠倒 | 图像文件原点在左上角，OpenGL UV 原点在左下角 | 在 `stbi_load` 前调用 `stbi_set_flip_vertically_on_load(true)`（仅需设置一次，全局状态） |
| 纹理呈纯黑，且未报错 | **忘记调用 `glGenerateMipmap`**，但 `MIN_FILTER` 默认值为 `GL_NEAREST_MIPMAP_LINEAR`（需完整 Mip 链），纹理处于“不完整（Incomplete）”状态 | 调用 `glGenerateMipmap(GL_TEXTURE_2D)`，或显式把 `MIN_FILTER` 改为 `GL_LINEAR` |
| 非 4 字节对齐宽度的 RGB 图像出现斜向条纹撕裂或崩溃 | `GL_UNPACK_ALIGNMENT` 默认值为 `4`，读每行像素时跳过了末尾填充字节 | 上传前显式设置 `glPixelStorei(GL_UNPACK_ALIGNMENT, 1)`，或强制 `stbi_load(..., 4)` 读成 RGBA |
| 两张纹理全部变成同一张，或者其中一张纯黑 | 绑定前漏调 `glActiveTexture(GL_TEXTURE1)`，或忘记用 `shader.setInt` 给第二个 `sampler2D` 赋 `1`（默认全为 `0`） | 严格配对：`glActiveTexture(GL_TEXTURE0 + i)` + `glBindTexture` + `sampler = i` |
| 整个场景暗部像蒙了牛奶白雾 / 高光泛白 | 未将反照率设为 `GL_SRGB8_ALPHA8` 却开了 Gamma 输出；或者同时做了手动 `pow(1/2.2)` 和 `GL_FRAMEBUFFER_SRGB` | 严格保证链路上**输入解码 1 次、输出编码 1 次**，二选一绝不叠加 |
| 天空盒边缘或 Sprite 图集边缘渗出杂色亮线 | 使用默认的 `GL_REPEAT`，边缘双线性插值把对侧纹素混进来了 | 改为 `GL_CLAMP_TO_EDGE`；图集切图时留 2 像素边距（Padding） |

## 本章小结

- 双线性插值在 $2 \times 2$ 纹素间做两次水平、一次垂直加权混合；Mipmap 根据屏幕空间导数 `dFdx/dFdy` 自动按 $\lambda = \log_2 \rho$ 选层，仅多花 **33.3% 显存**就根治了远处走样闪烁；各向异性过滤则拯救了斜视表面的锐利度。
- `sampler2D` uniform 存的是整数槽位编号而非纹理 ID，通过纹理单元 `GL_TEXTURE0 + i` 与 VRAM 纹理对象解耦映射。
- 物理光照必须在**线性空间**运算：反照率等颜色贴图以 `GL_SRGB8_ALPHA8` 上传由硬件免费解码，非颜色数据贴图保持线性，帧缓冲启用 `GL_FRAMEBUFFER_SRGB` 完成唯一一次输出编码。

掌握了平面几何、着色器与纹理之后，下一章我们终于要迈进真正的三维世界——推导 **6 空间坐标变换管线、LookAt 摄像机矩阵、透视投影非线性深度与 Z-Fighting 量化**，拆解欧拉角万向锁，并写出完整的自由摄像机 `Camera` 类渲染旋转 3D 立方体！

## 动手练习与思考题

1. **双线性插值手算**：某 $2 \times 2$ 纹素区域的四个红色通道值为 $C_{00} = 20$、$C_{10} = 100$、$C_{01} = 180$、$C_{11} = 220$。若采样点的局部小数偏移为 $(f_x, f_y) = (0.25, 0.75)$，请分步计算双线性插值结果。如果先垂直插值再水平插值，结果是否相同？

<details>
<summary>参考答案与解题思路</summary>

- **先水平后垂直**：
  - 下边 $B = 0.75 \times 20 + 0.25 \times 100 = 15 + 25 = 40$
  - 上边 $T = 0.75 \times 180 + 0.25 \times 220 = 135 + 55 = 190$
  - 结果 $C = 0.25 \times 40 + 0.75 \times 190 = 10 + 142.5 = \mathbf{152.5}$
- **先垂直后水平**：
  - 左边 $L = 0.25 \times 20 + 0.75 \times 180 = 5 + 135 = 140$
  - 右边 $R = 0.25 \times 100 + 0.75 \times 220 = 25 + 165 = 190$
  - 结果 $C = 0.75 \times 140 + 0.25 \times 190 = 105 + 47.5 = \mathbf{152.5}$

结果完全相同，因为双线性插值是两个一维线性算子的张量积（满足可交换性）。

</details>

2. **显存预算计算**：一款 3D 场景需要加载 40 张 $4096 \times 4096$ 的 PBR 材质贴图（包含完整 Mipmap 链）。如果全部以未压缩 `RGBA8` 存储，共占多少 GiB 显存？如果离线压缩为 BC7（每像素 1 字节，含 Mipmap），总显存降至多少 MiB？

<details>
<summary>参考答案与解题思路</summary>

单张 $4096 \times 4096$ 未压缩 `RGBA8` 基础层大小：

$$
4096 \times 4096 \times 4 = 67{,}108{,}864\text{ B} = 64\text{ MiB}
$$

加上完整 Mipmap（乘 $4/3$）：单张约 $85.33\text{ MiB}$。40 张总计：

$$
40 \times 64 \times \frac{4}{3} \approx 3413.33\text{ MiB} \approx \mathbf{3.33\text{ GiB}}
$$

改为 **BC7**（每像素 1 字节，即缩小 4 倍）：总显存降至 $3413.33 / 4 \approx \mathbf{853.33\text{ MiB}}$（约 **0.83 GiB**），对 4GB/8GB 显存显卡来说往往是“爆显存 vs 流畅运行”的生死线。

</details>

3. **sRGB 与线性混合偏差**：美术师想把纯红 `(1.0, 0.0, 0.0)` 与纯绿 `(0.0, 1.0, 0.0)` 以 $50\% : 50\%$ 混合，并期望屏幕显示物理意义上的半亮纯黄（线性 `(0.5, 0.5, 0.0)`）。如果错误地在 sRGB 空间里直接线性插值并直接显示，显示器实际输出的黄色亮度是正确物理亮度的百分之几？

<details>
<summary>参考答案与解题思路</summary>

纯红 `(1, 0, 0)` 与纯绿 `(0, 1, 0)` 在端点处 sRGB 与线性值恰好相等，在 sRGB 空间直接 `mix(..., 0.5)` 得到 `(0.5, 0.5, 0.0)`。显示器对它执行约 $x^{2.2}$ 的硬件解码后，实际发出的红、绿光物理亮度只有：

$$
0.5^{2.2} \approx \mathbf{0.2176}
$$

而正确物理亮度应该是 `0.5`，因此实际亮度只有正确值的 $0.2176 / 0.5 \approx \mathbf{43.5\%}$！这就是为什么很多未启用线性混合的 2D 软件在红绿渐变中段总会出现一条肮脏发暗的“泥黄色带”，而线性工作流中正确的 `0.5` 编码后应为 `(0.735, 0.735, 0.0)`。

</details>

4. **实践题**：在本章 `tex_mix.frag` 中添加一个 `uniform int uShowSRGBBug;`，实现按键盘 `1`、`2`、`3` 切换：`(1)` 正确线性管线；`(2)` 故意关掉 `GL_FRAMEBUFFER_SRGB` 模拟过暗；`(3)` 故意在 shader 里再叠一次 `pow(color, vec3(1.0/2.2))` 模拟双重编码发灰。亲眼对比三种模式下灰阶棋盘格的差异。

<details>
<summary>参考答案与解题思路</summary>

核心着色器分支逻辑：

```glsl
vec3 col = mix(c0, c1, uMix);
if (uMode == 3) {
    // 故意叠加手动 Gamma 编码（配合 GL_FRAMEBUFFER_SRGB 触发双重编码发灰）
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
}
FragColor = vec4(col, 1.0);
```

C++ 端按 `1` / `3` 调用 `glEnable(GL_FRAMEBUFFER_SRGB)`，按 `2` 调用 `glDisable(GL_FRAMEBUFFER_SRGB)` 并同步设置 `uMode`。你会直观看到：模式 1 的暗格深邃自然、中灰通透；模式 2 暗格几乎压成纯黑；模式 3 整个棋盘格蒙上了一层明显的乳白灰雾。

</details>
