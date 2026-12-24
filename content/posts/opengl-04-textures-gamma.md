---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 4
series_title: OpenGL
tags: [OpenGL, 纹理, Mipmap, 各向异性过滤, sRGB, Gamma]
title: OpenGL 04 · 纹理系统、Mipmap 与 sRGB 线性工作流
summary: 学完能正确加载游戏/视频纹理、配好 Mipmap/各向异性，避开黑图与倒置；搞懂 sRGB/Gamma 为何让画面发灰或死黑，可用 RenderDoc 查纹理与帧缓冲，附排错与面试速答。
---

## 本章目标与前置知识

纯色与渐变顶点色远远不足以表现砖墙、木纹、草地和金属划痕。想要在不疯狂堆砌三角面的前提下注入海量表面细节，渲染管线依赖的核心机制就是**纹理映射（Texture Mapping）**。

然而，把一张 PNG 贴到矩形上只是表面功夫；工程里真正拉开新手与老手差距的，是两个隐蔽却致命的问题：远处斜向地面为什么会出现刺眼的摩尔纹闪烁？为什么明明按公式算了光照，画面阴影却发灰发白、怎么调都不像真实照片？学完本章，你应当能够：

- 用 `stb_image` 加载 PNG/JPEG 并正确设置 Y 轴翻转、通道数与 `GL_UNPACK_ALIGNMENT`，能排查“贴图全黑/倒置/斜纹”。
- 说清最近邻、双线性、三线性、Mipmap 与各向异性过滤各自解决什么问题，会手算 2×2 双线性插值，会估算 Mipmap 显存。
- 画清“纹理单元 → 纹理对象 → `sampler2D` uniform”的三方绑定关系，能配好多纹理并定位“两张变一张/其中一张黑”。
- 识别未解码、未编码、双重编码三种 Gamma 失真，正确配置 `GL_SRGB8_ALPHA8` 与 `GL_FRAMEBUFFER_SRGB`，并知道哪些贴图绝不能当 sRGB。
- 用 `glGetError`、`stbi_info`、RenderDoc 的 Texture Viewer / Pipeline State 验证纹理与色彩链路。
- 面试能答：Mipmap 为什么只多 33% 显存、各向异性过滤解决什么、纹理为什么黑、sRGB 工作流怎么配、为什么法线贴图不能设 sRGB。

**前置知识**：第 2 章的 VAO/VBO/EBO、第 3 章的透视校正 UV 插值与 RAII `Shader` 类。

## 程序员视角：这章用在哪

纹理是“用一张图换掉十万个三角形”的工程手段。游戏里的墙砖、皮肤、UI 图标、地形混合、天空盒；地图里的瓦片和标注；医疗影像的切片叠层；工业检测的伪彩图；视频播放器/直播软件把每一帧画面当成纹理上传再经 shader 做滤镜、转场、色彩校正；AI 可视化里把热力图、注意力图、点云颜色贴到几何上。你不需要会写图像压缩算法，但必须知道“这张图有没有被正确解码、采到、以正确的颜色空间显示”。

真实项目里，纹理问题往往比 shader 问题更隐蔽：纹理坐标默认原点在左下角而图片原点在左上角，忘了翻转就会上下颠倒；默认 `GL_UNPACK_ALIGNMENT` 是 4，奇数宽度 RGB 图会斜切；`MIN_FILTER` 默认依赖 mipmap，忘了 `glGenerateMipmap` 就整张黑；多张纹理忘了 `glActiveTexture` 或忘了给 `sampler2D` 赋单元编号，就会出现“两张变同一张”。这些都不是高深算法，而是工程约定与状态管理。

sRGB/Gamma 更是“不修看着还行、修了对不对一眼见分晓”的领域。游戏/影视的 PBR 材质、UI 渐变、直播滤镜、图像处理与数据可视化都可能因为颜色空间用错导致暗部发灰、死黑或过饱和；HDR/ACES 等更复杂的流程也建立在线性空间之上。把线性工作流搞对，是画面质量的地基。面试里常问：Mipmap 显存涨多少、各向异性过滤解决什么问题、为什么法线贴图不能设 sRGB、`GL_FRAMEBUFFER_SRGB` 和手动 `pow` 为什么不能叠加。第一次读可以先跳过 4/3 级数、LOD 公式推导和 sRGB 分段函数的细节；先会配、会查、会解释，再回来补推导。

- **游戏/引擎**：PBR 贴图集（反照率 sRGB、法线/粗糙度/金属度线性）、Mipmap、各向异性过滤、图集边缘 clamp、压缩纹理（BC7/ASTC/BCn）。
- **音视频/直播**：把视频帧上传成纹理做滤镜/转场；色彩管理、YUV/RGB 转换、sRGB/HDR 链路的正确性直接影响观感。
- **数据可视化/工业**：伪彩、热力图、标注叠加；错误颜色空间会让热力分布“看起来偏了”。
- **AI/点云/3D 查看器**：3DGS/点云颜色映射、注意力热力图、医学影像叠加；纹理尺寸与 sRGB 标记同样要管。
- **面试与取舍**：优先掌握 UV/过滤/显存、多纹理绑定、sRGB 链路三块；级数求和、LOD 公式、BC7 压缩算法可以后补，需要时展开折叠块。

## UV 坐标、ST 环绕模式与采样过滤数学

OpenGL 习惯把纹理的两个归一化轴记为 `(s, t)`（等价于 `(u, v)`，三维纹理再加 `r`），范围通常是 `[0, 1]²`。和窗口坐标一样，OpenGL 的纹理坐标原点 `(0, 0)` 位于**左下角**，而绝大多数磁盘图像（PNG/JPG/BMP）的第 0 行位于**左上角**——因此使用 `stb_image` 加载纹理时，通常需要提前调用 `stbi_set_flip_vertically_on_load(true)`。

当 UV 超出 `[0, 1]` 范围时，由 **环绕模式（Wrapping Mode）** 决定采样行为：

| 枚举 | 超界行为 | 典型应用场景 |
| --- | --- | --- |
| `GL_REPEAT`（默认） | 丢弃整数部分循环平铺（`u - floor(u)`） | 砖墙、地板、草地等可无缝平铺纹理 |
| `GL_MIRRORED_REPEAT` | 每跨越整数镜像翻转一次 | 隐藏平铺接缝、对称图案 |
| `GL_CLAMP_TO_EDGE` | 钳制到边缘纹理像素 | **Skybox 天空盒、UI 图标、非平铺后处理**（防接缝渗色！） |
| `GL_CLAMP_TO_BORDER` | 统一返回 `GL_TEXTURE_BORDER_COLOR` | 阴影贴图视锥外部设为纯白（不投射阴影） |

> [!NOTE]
> `GL_REPEAT` 是默认值，意味着“没显式设置”并不等于“不会重复”。如果 UI 图集/图标边缘出现对侧像素渗进来的亮线，先把 `WRAP_S/WRAP_T` 改成 `GL_CLAMP_TO_EDGE`，再检查图集切图时是否留了 2 像素 padding。

### 最近邻与双线性插值（完整手算算例）

一张纹理被映射到屏幕上时，一个屏幕像素可能只覆盖纹理的一小块（**放大 Magnification**，`GL_TEXTURE_MAG_FILTER`），也可能同时吞下几十个纹理像素（**缩小 Minification**，`GL_TEXTURE_MIN_FILTER`）。放大时常见两种算法：

- **最近邻（`GL_NEAREST`）**：直接四舍五入取离采样点最近的一个纹素（Texel），边缘锐利呈现像素颗粒感，适合复古像素风游戏。
- **双线性插值（`GL_LINEAR`）**：取采样点周围最近的 2×2 个纹素，先沿 s 轴做两次线性插值，再沿 t 轴做一次线性插值。

假设某纹理的局部 2×2 纹素中心（注意纹素中心在整数偏移 +0.5 处）灰度值分别为：左下 `C00 = 100`、右下 `C10 = 200`、左上 `C01 = 50`、右上 `C11 = 150`。若采样点落在纹素坐标的小数部分 `(fx, fy) = (0.3, 0.6)`：

1. 下边沿水平插值：`B = (1 - 0.3) × 100 + 0.3 × 200 = 70 + 60 = 130`。
2. 上边沿水平插值：`T = (1 - 0.3) × 50 + 0.3 × 150 = 35 + 45 = 80`。
3. 垂直方向插值：`C = (1 - 0.6) × 130 + 0.6 × 80 = 52 + 48 = 100`。

等价的展开式是：

$$
C = (1-f_x)(1-f_y)C_{00} + f_x(1-f_y)C_{10} + (1-f_x)f_y C_{01} + f_x f_y C_{11}
$$

现代 GPU 纹理单元（TMU）在硬件里一个时钟周期即可并行完成这组乘加运算。需要强调：纹理坐标要先变换到纹素空间（乘以宽高再减 0.5），再取 floor 与小数部分；具体推导与“先垂直后水平是否等价”放在折叠块里。

<details>
<summary>数学推导（可选看）：双线性公式、纹素中心与两步插值为什么可交换</summary>

**纹素中心与采样坐标。** 一张宽 $W$、高 $H$ 的纹理，第 $(i,j)$ 个纹素的中心在归一化坐标 $\left(\frac{i+0.5}{W}, \frac{j+0.5}{H}\right)$。因此给定 UV $(u,v)$，纹素空间坐标为：

$$
x = u W - 0.5, \qquad y = v H - 0.5
$$

设 $i = \lfloor x \rfloor$、$j = \lfloor y \rfloor$、$f_x = x - i$、$f_y = y - j$，则采样点落在 $(i,j)$、$(i+1,j)$、$(i,j+1)$、$(i+1,j+1)$ 四个纹素中心之间。`GL_LINEAR` 用 $f_x$、$f_y$ 做权重；`GL_NEAREST` 等价于取四舍五入后的最近纹素。边界处的四个纹素地址由环绕模式决定：`GL_REPEAT` 对坐标取模，`GL_CLAMP_TO_EDGE` 钳到 `[0, W-1]`。

**双线性公式。** 令 $C_{00}=C(i,j)$、$C_{10}=C(i+1,j)$、$C_{01}=C(i,j+1)$、$C_{11}=C(i+1,j+1)$，双线性结果为：

$$
\begin{aligned}
C &= (1-f_x)(1-f_y)C_{00} + f_x(1-f_y)C_{10} \\
  &\quad + (1-f_x)f_y C_{01} + f_x f_y C_{11}
\end{aligned}
$$

也可以写成“先水平、再垂直”的两步：

$$
B = (1-f_x)C_{00} + f_x C_{10}, \quad T = (1-f_x)C_{01} + f_x C_{11}
$$

$$
C = (1-f_y)B + f_y T
$$

**可交换性。** 双线性是两个一维线性插值算子的张量积。先水平后垂直：

$$
(1-f_y)\big[(1-f_x)C_{00}+f_x C_{10}\big] + f_y\big[(1-f_x)C_{01}+f_x C_{11}\big]
$$

先垂直后水平：

$$
(1-f_x)\big[(1-f_y)C_{00}+f_y C_{01}\big] + f_x\big[(1-f_y)C_{10}+f_y C_{11}\big]
$$

展开后四项系数完全相同，所以结果一致。GPU 选哪种顺序只影响指令调度，不影响数学结果。

**手算校验。** 代入 $C_{00}=100, C_{10}=200, C_{01}=50, C_{11}=150$、$f_x=0.3, f_y=0.6$：

$$
B = 0.7\times100 + 0.3\times200 = 130, \quad T = 0.7\times50 + 0.3\times150 = 80
$$

$$
C = 0.4\times130 + 0.6\times80 = 52 + 48 = 100
$$

注意结果恰好是 100，只是巧合（四角加权平均为 125，采样点偏向左下）。若先垂直：$L = 0.4\times100 + 0.6\times50 = 70$，$R = 0.4\times200 + 0.6\times150 = 170$，$C = 0.7\times70 + 0.3\times170 = 49 + 51 = 100$，一致。

**和 Mipmap 的关系。** 双线性只解决“放大/同尺寸”时的平滑；当屏幕像素覆盖的纹理范围远大于 1 个纹素时，2×2 采样仍会漏掉大量高频信息，需要 Mipmap 先做预滤波。

</details>

## Mipmap 缩略图链、各向异性过滤与显存定量计算

如果在远景上依然只对高分辨率纹理做双线性插值，一个屏幕像素内部可能横跨 16×16 个纹素，采样器却只抓了其中 4 个——这严重违反奈奎斯特采样定理，产生剧烈的**走样锯齿、摩尔纹与镜头移动时的闪烁（Shimmering）**。

**Mipmap（多级渐远纹理）** 在初始化时预生成一系列宽高逐级减半的预滤波纹理：第 0 层为 W×H，第 1 层为 (W/2)×(H/2)，直到 1×1。对于 2048×2048 的正方形纹理，共有 log2(2048) + 1 = 12 层。

### GPU 如何自动选层（LOD 公式）

光栅化时 GPU 总是以 **2×2 像素四元组（Quad）** 为单位并行执行片段着色器，因此它可以免费做相邻像素差分，得到 UV 对屏幕像素坐标的偏导数（GLSL 中对应 `dFdx` / `dFdy`）。定义屏幕每移动 1 像素跨越的最大纹素跨度 ρ，理想层级为 `λ = log2(ρ)`。

例如某像素在横向上覆盖了 4 个纹素、纵向覆盖了 2 个纹素，则 ρ = 4，λ = log2 4 = 2，硬件去读长宽缩小 4 倍的 **Level 2**。若 λ 是小数（如 2.35），**三线性过滤（`GL_LINEAR_MIPMAP_LINEAR`）** 会在 Level 2 和 Level 3 各自做一次双线性插值（共 8 个纹素），再按小数权重 0.35 做第三次线性混合，彻底消除层与层切换的突兀跳变带。

<details>
<summary>数学推导（可选看）：LOD 选层公式、三线性混合与 4/3 显存级数</summary>

**屏幕空间导数与纹素跨度。** 设 UV 对屏幕坐标的偏导为 $\partial u/\partial x$、$\partial v/\partial x$、$\partial u/\partial y$、$\partial v/\partial y$，纹理尺寸为 $W \times H$。屏幕每移动 1 像素，UV 在纹理空间走过的纹素距离分别为：

$$
\left(\frac{\partial u}{\partial x}W, \frac{\partial v}{\partial x}H\right), \qquad
\left(\frac{\partial u}{\partial y}W, \frac{\partial v}{\partial y}H\right)
$$

取两个方向中较大的长度作为所需的分辨率尺度：

$$
\rho = \max\left(
\sqrt{\left(\frac{\partial u}{\partial x}W\right)^2 + \left(\frac{\partial v}{\partial x}H\right)^2},
\sqrt{\left(\frac{\partial u}{\partial y}W\right)^2 + \left(\frac{\partial v}{\partial y}H\right)^2}
\right)
$$

$$
\lambda = \log_2 \rho
$$

**为什么是 $\log_2$。** 第 $k$ 层 Mipmap 每个纹素对应基础层 $2^k \times 2^k$ 个纹素，能覆盖的跨度正是 $2^k$。若屏幕 1 像素跨 $\rho$ 个纹素，选 $k$ 使 $2^k \approx \rho$，即 $k = \log_2 \rho$。

**三线性过滤。** 设 $\lambda = \lfloor \lambda \rfloor + \varepsilon$，其中 $\varepsilon \in [0,1)$。硬件在 $\lfloor \lambda \rfloor$ 层做双线性得到 $C_0$，在 $\lceil \lambda \rceil$ 层做双线性得到 $C_1$，再混合：

$$
C = (1-\varepsilon)C_0 + \varepsilon C_1
$$

每层 4 个纹素，共 8 个纹素读取；这是“用带宽换稳定”的典型取舍。若只用 `GL_LINEAR_MIPMAP_NEAREST`（在两层之间硬切），运动时层切换处会出现可见的跳变带。

**各向异性过滤的几何直觉。** 当屏幕像素在纹理空间的足迹被透视拉长（例如斜看地板），两个方向的偏导差异很大：横向可能 1 个纹素、纵向 16 个纹素。各向同性 Mipmap 只能选 $\rho = 16$（Level 4），结果纵向不闪了，横向却被过度模糊。各向异性过滤沿足迹主轴采样多组（4/8/16 次）低层纹素并加权平均，在纵向抗锯齿与横向锐利度之间取更好的平衡；它并非“免费”，采样次数和带宽随倍率上升。

**Mipmap 显存：等比级数。** 每层面积是上一层的 $1/4$，总面积为：

$$
1 + \frac{1}{4} + \frac{1}{16} + \cdots = \frac{1}{1 - 1/4} = \frac{4}{3}
$$

所以完整 Mipmap 链相对基础层只多约 **33.3%** 显存，不是翻倍。以 $2048 \times 2048$、`RGBA8`（4 B/px）为例：

- 基础层：$2048 \times 2048 \times 4 = 16{,}777{,}216\text{ B} = 16\text{ MiB}$。
- 完整 12 层：$16\text{ MiB} \times 4/3 \approx 21.33\text{ MiB}$，精确值 $22{,}369{,}620\text{ B}$（因为第 11 层是 1×1，级数在有限层截断）。
- `RGBA16F`（8 B/px）：基础层 32 MiB，含 Mipmap 约 42.67 MiB。
- BC7/ASTC 4×4（1 B/px）：基础层 4 MiB，含 Mipmap 约 5.33 MiB。

实际工程里，Mipmap 提高远处采样的缓存命中率，省下的带宽常常超过额外的 33% 显存；所以除需要像素级锐利的 UI/像素画之外，**默认开 Mipmap** 几乎总是正确的。

</details>

### 各向异性过滤（Anisotropic Filtering）

注意到上式对两个方向取了 `max`：当玩家站在长长的走廊上斜着看地板时，屏幕上 1 个像素在横向可能只覆盖 1 个纹素，在纵深方向却覆盖了 16 个纹素！普通各向同性 Mipmap 只能粗暴选择 Level 4，结果纵深方向不闪烁了，**横向却跟着糊成一团泥浆**。

**各向异性过滤**（属于广泛支持的扩展 `EXT_texture_filter_anisotropic`，OpenGL 4.6 起纳入核心查询）会沿着拉长的足迹主轴方向（由偏导数张成）采样多组（如 4×、8×、16×）低层级纹素再求平均，既压制远端闪烁，又让斜向地砖保持惊人的锐利度。

### Mipmap 显存占用精确推导

许多开发者担心开启 Mipmap 会让显存翻倍。其实由等比级数求和可得总面积占比为 4/3 ≈ 1.3333——**Mipmap 永远只额外增加约 33.3% 的显存**。同时因为它大幅提高了远处纹理读取的缓存命中率，实际渲染帧率反而常常**比不开 Mipmap 更快**。以一张 2048×2048 纹理为例：

| 纹理格式 | 基础层 (Level 0) | 含完整 12 层 Mipmap | 每像素平均位数 (含 Mip) |
| --- | --- | --- | --- |
| `GL_RGBA8` / `GL_SRGB8_ALPHA8` | `16.00 MiB` | **`21.33 MiB`**（`22,369,620` B） | `42.67 bpp` |
| `GL_RGBA16F`（HDR 环境贴图） | `32.00 MiB` | **`42.67 MiB`** | `85.33 bpp` |
| 块压缩 **BC7** / **ASTC 4×4**（1 B/px） | `4.00 MiB` | **`5.33 MiB`** | `10.67 bpp` |

可以看到，真实游戏引擎绝少在运行时直接存未压缩 `RGBA8`，而是普遍离线压成 BCn（桌面）或 ASTC（移动）格式，硬件纹理单元可在采样瞬间免费解压，显存与带宽直接省掉 **75%**。注意压缩纹理通常以 4×4 像素块为最小单位，尺寸不是 4 的倍数的贴图要补齐，否则边缘或显存计算会出问题；BC7/ASTC 的压缩质量与编码时间也要在资产管线里权衡。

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

三方关系可以浓缩成一张表：

| 角色 | 存什么 | 谁设置 | 常见错误 |
| --- | --- | --- | --- |
| `sampler2D` uniform | 一个整数“纹理单元编号”，不是纹理 ID | `glUniform1i(loc, unit)` 或 GLSL `layout(binding = unit)` | 忘记赋值，默认 0，两张纹理都读槽 0 |
| 纹理单元槽位 | 当前绑定的纹理对象 ID | `glActiveTexture(GL_TEXTURE0 + unit); glBindTexture(GL_TEXTURE_2D, tex);` | 忘了 `glActiveTexture`，绑到了错误的槽 |
| 纹理对象 | 图像数据、过滤/环绕参数 | `glTexImage2D`、`glTexParameteri`、`glGenerateMipmap` | 忘了 mipmap 导致不完整、过滤参数写错 |

最小绑定模板长这样（绑定纹理可以每帧做，给 sampler 赋值通常只需初始化时做一次）：

```cpp
// 每帧绘制前：把两张纹理分别挂到槽 0 和槽 1
glActiveTexture(GL_TEXTURE0);
glBindTexture(GL_TEXTURE_2D, texBase);
glActiveTexture(GL_TEXTURE1);
glBindTexture(GL_TEXTURE_2D, texOverlay);

shader.use();
// sampler uniform 只存“槽位号”，初始化时设置一次即可
shader.setInt("uTexBase", 0);
shader.setInt("uTexOverlay", 1);
```

> [!NOTE]
> 在 OpenGL 4.2+ GLSL 中，可以直接在着色器里写 `layout (binding = 0) uniform sampler2D uTexBase;`，从而免去 C++ 端调用 `shader.setInt("uTexBase", 0)`。另外要注意：`glBindTexture` 绑定的对象总是挂到**最近一次 `glActiveTexture` 选中的槽位**上；切槽位不会破坏之前槽位的绑定。

## Gamma 2.2 与 sRGB 线性光照工作流

这是图形学初学者最容易忽视、却直接决定画面是否具有电影质感的核心原理。

历史上的 CRT 显示器有一个物理非线性特性：输入电压值 x 与屏幕真正发出的物理光亮度 L 之间不是直线，而近似为幂函数 `L ≈ x^2.2`。更巧的是，**人眼对暗部亮度变化远比对亮部敏感**——把 8 位图像（0~255）的编码值放在非线性的 **sRGB 空间**（近似 `x^(1/2.2)`）存储，相当于把更多量化码字分配给暗部，避免暗墙出现明显色阶断层（Banding）。

精确的 sRGB 编码（线性 → sRGB）和解码（sRGB → 线性）是分段函数，不是简单的 `x^(1/2.2)`。看两个让人醒悟的数值事实：

- **物理上亮度一半的光（线性值 0.5）**，编码成 sRGB 后存进 PNG 的数值是 **0.7354**（约 `188/255`），而不是 `0.5`。
- 反过来，美术师在 Photoshop 里拉出一个肉眼看着“正中灰”的 `128/255`（sRGB 值 0.5），它的真实物理反射率其实只有 **0.2140**。

### 为什么未校正会导致光照发灰或过暗？

**所有光照加法、乘法、能量衰减和 Alpha 混合都必须在物理线性空间中进行**（因为现实世界中两盏 0.5 功率的灯泡照在一起亮度就是 1.0）。假设材质基色贴图存的是肉眼看起来的中灰（sRGB 0.5，真实反射率 0.2140），被一盏线性强度为 0.5 的光照亮，**唯一正确的物理输出亮度是 0.2140 × 0.5 = 0.1070**（编码回 sRGB 为 0.3608）。对比以下四种管线配置（按精确 sRGB 分段函数计算）：

| 管线配置 | 纹理采样值 | 着色器计算（×0.5） | 写入帧缓冲值 | 显示器最终物理亮度 | 结果评价 |
| --- | --- | --- | --- | --- | --- |
| **正确：sRGB 输入 + sRGB 输出** | `0.2140`（硬件解码） | `0.1070` | `0.3608`（硬件编码） | **`0.1070`** | **物理准确，明暗对比通透** |
| 错误 1：未解码 + 启用 Gamma 输出 | `0.5000`（误当线性） | `0.2500` | `0.5371` | **`0.2500`**（亮 **2.34×**！） | **暗部严重发灰、像蒙了白雾** |
| 错误 2：已解码 + 未编码输出 | `0.2140` | `0.1070` | `0.1070` | **`0.0111`**（暗约 **9.6×**！） | 暗部压死、细节全丢 |
| 错误 3：双重编码（手动 Gamma + `GL_FRAMEBUFFER_SRGB`） | `0.2140` | `0.1070` | `0.6349` | `0.3608`（亮 3.37×） | 灰雾感比错误 1 更夸张 |

> [!NOTE]
> 上表按 IEC 61966-2-1 的精确 sRGB 分段函数计算；如果按常见 Gamma 2.2 幂函数近似，错误 2 的显示亮度约 0.0073、错误 1 写入约 0.5325、错误 3 写入约 0.62，数量级与结论完全一致。面试答“约 2.3 倍/约 8~10 倍”即可，不必纠结小数位。

特别是极暗材质（比如物理反射率 0.05 的黑曜石，在 PNG 里存为 sRGB 0.2478），如果忘记把纹理标成 `GL_SRGB8_ALPHA8` 解码，却在输出端做了 Gamma 编码，屏幕亮度会被凭空放大 **0.2478 / 0.05 ≈ 4.96 倍**——难怪新手渲染出来的黑色皮革总是泛着一股廉价的塑料灰。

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

<details>
<summary>数学推导（可选看）：sRGB 分段函数、0.7354/0.2140 的来源与四种管线的数值账</summary>

**为什么不是纯幂函数。** sRGB 标准（IEC 61966-2-1）在极暗部用一段线性函数避免斜率无穷大，其余部分用幂函数拟合 CRT 的约 2.2 gamma。线性值 $C_{\text{lin}}$ 到 sRGB 值 $C_{\text{srgb}}$ 的编码为：

$$
C_{\text{srgb}} =
\begin{cases}
12.92\,C_{\text{lin}}, & C_{\text{lin}} \le 0.0031308 \\
1.055\,C_{\text{lin}}^{1/2.4} - 0.055, & C_{\text{lin}} > 0.0031308
\end{cases}
$$

反变换为：

$$
C_{\text{lin}} =
\begin{cases}
C_{\text{srgb}} / 12.92, & C_{\text{srgb}} \le 0.04045 \\
\left(\dfrac{C_{\text{srgb}} + 0.055}{1.055}\right)^{2.4}, & C_{\text{srgb}} > 0.04045
\end{cases}
$$

**两个关键数值。** 物理亮度 0.5（线性）编码后：

$$
1.055 \times 0.5^{1/2.4} - 0.055 \approx 0.7354
$$

肉眼“正中灰” sRGB 0.5（即 `128/255`）解码后：

$$
\left(\frac{0.5 + 0.055}{1.055}\right)^{2.4} \approx 0.2140
$$

也就是说，PNG 里的 `128` 并不是“物理亮度 50%”，而是约 21.4%；而物理亮度 50% 要存成 `188` 左右。暗部（0~0.2）的 sRGB 码字比线性码字多得多，这正是把更多量化精度留给暗部的原因。

**暗材质例子。** 物理反射率 0.05 编码后：

$$
1.055 \times 0.05^{1/2.4} - 0.055 \approx 0.2478
$$

若忘记解码、把它当线性值 0.2478 使用，再经过输出编码和显示器反变换，屏幕最终物理亮度就约为 0.2478（再乘光照强度），相对正确的 0.05 放大了 $0.2478 / 0.05 \approx 4.96$ 倍。

**四种管线的数值账（受 0.5 线性光）。**

| 配置 | 采样值 | 着色结果 | 写入值 | 显示物理亮度 |
| --- | --- | --- | --- | --- |
| 正确 | $C_{\text{lin}}(0.5)=0.2140$ | $0.2140 \times 0.5 = 0.1070$ | $C_{\text{srgb}}(0.1070)=0.3608$ | $C_{\text{lin}}(0.3608)=0.1070$ |
| 错误 1 | $0.5000$ | $0.2500$ | $C_{\text{srgb}}(0.2500)=0.5371$ | $C_{\text{lin}}(0.5371)=0.2500$（2.34×） |
| 错误 2 | $0.2140$ | $0.1070$ | $0.1070$ | $C_{\text{lin}}(0.1070)=0.0111$（暗 9.6×） |
| 错误 3 | $0.2140$ | $0.1070$ | $C_{\text{srgb}}(C_{\text{srgb}}(0.1070))=0.6349$ | $C_{\text{lin}}(0.6349)=0.3608$（3.37×） |

**Alpha 与混合。** sRGB 只作用于 RGB 三个颜色通道；Alpha 通道始终是线性值，不参与 Gamma 编解码。对 sRGB 帧缓冲启用 `GL_FRAMEBUFFER_SRGB` 时，硬件在混合之后、写入之前把线性 RGB 编码为 sRGB；sRGB 纹理则在采样时先解码为线性，再参与过滤（所以过滤在线性空间进行）。因此“纹理解码一次、shader 内线性运算、输出编码一次”是唯一正确的链路；任何一端多做或漏做都会偏。

**注意 `GL_FRAMEBUFFER_SRGB` 的生效条件。** 它只对 **sRGB 编码的颜色附件**生效。默认帧缓冲需要窗口系统提供 sRGB 能力（代码里通过 `GLFW_SRGB_CAPABLE` 请求），或使用带 `GL_SRGB8_ALPHA8` 附件的 FBO。若驱动没给 sRGB 默认帧缓冲，开了 `GL_FRAMEBUFFER_SRGB` 也可能没有任何变化；可以查询 `GL_FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING` 确认（见“排错命令与定位步骤”）。

</details>

## 完整 C++ 与 GLSL 示例：`stb_image` 双纹理线性混合

`stb_image.h` 是单头文件图像解码神器（仅需在一个 `.cpp` 文件中定义 `STB_IMAGE_IMPLEMENTATION`）。下面的示例展示加载两张纹理（或当文件缺失时优雅回退到程序生成的棋盘格与渐变徽标，保证你克隆后立即可见效果！），分别绑定到 `GL_TEXTURE0` 与 `GL_TEXTURE1`，开启 sRGB 管线与各向异性过滤，在 GLSL 中按键盘上下键动态调整混合比例。

### 着色器：`tex_mix.vert` 与 `tex_mix.frag`

```glsl
// shaders/tex_mix.vert
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec2 aUV;
out vec2 vUV;
void main() {
    gl_Position = vec4(aPos, 1.0);
    vUV = aUV * 2.0; // 平铺 2×2 次，直观检验 GL_REPEAT
}
```

```glsl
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
```

### 主程序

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

// 兼容兜底：检查是否遗留 GL 错误码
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
    pollGlErrors("textures");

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
        pollGlErrors("draw");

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

构建前确保 `stb_image.h` 与 `Shader.hpp` 在工作目录/包含路径里，并把第 3 章的 `Shader.hpp` 放进工程：

```bash
# 把本章 main.cpp 加入你的 CMake 工程（沿用第 1 章模板，target 名自定）后：
cmake --build build -j
# 可执行文件名与你的 CMake target 保持一致；这里假设 target 名为 opengl_04_textures_gamma
./build/opengl_04_textures_gamma
```

典型运行终端输出：

```text
[Shader] Loaded tex_mix.vert + tex_mix.frag
[Tex] 'assets/checker.png' not found, generating procedural fallback
[Tex] 'assets/stripes.png' not found, generating procedural fallback
```

窗口中会呈现清晰锐利的 2×2 平铺棋盘格与斜向条纹线性融合画面。若把 `glEnable(GL_FRAMEBUFFER_SRGB)` 注释掉再运行对比，会立刻看到整个画面显著变暗、中间灰阶沉闷下去；而如果把 `isSRGB` 改为 `false` 同时保留 `glEnable(GL_FRAMEBUFFER_SRGB)`，画面则会像罩了一层白雾一样发灰发粉！

### 用 RenderDoc 看纹理、采样器与帧缓冲

1. 抓帧后选中 `glDrawElements`，在 **Pipeline State → FS** 里看 `uTexBase`、`uTexOverlay`、`uMix` 的值：两个 sampler 应分别为 0 和 1，`uMix` 应在 0.35 附近。
2. 切到 **Texture Viewer**，选择 `texBase`/`texOverlay` 资源：确认它们是 256×256、格式为 `GL_SRGB8_ALPHA8`（RenderDoc 可能显示为 `R8G8B8A8_SRGB` 或等价名，随版本不同），并直接看图像有没有上下颠倒或斜纹。
3. 看当前 render target/backbuffer：棋盘格应是清晰的黑白/彩色块，而不是一片灰。若此处理想但屏幕黑，查 viewport 与交换；若 Texture Viewer 里纹理就是黑的，查加载、上传和过滤。
4. 对比开关 `GL_FRAMEBUFFER_SRGB` 的两次抓帧：同一个纹理、同一个 shader，写入 backbuffer 的数值应不同（线性→sRGB 编码），但屏幕观感应接近“正确的那一版”。

> [!TIP]
> RenderDoc 的 Texture Viewer 会显示纹理的原始数据，而不是经过显示器 Gamma 后的观感。看 sRGB 纹理时，若工具显示“原始值”与“线性值”两种视图，注意你当前看的是哪一种；对比两张抓帧时保持相同视图，避免被显示器的 2.2 曲线骗了。

## 面试高频与速查

**Q：Mipmap 是什么？为什么能减少远处闪烁？显存增加多少？** A：预先为纹理生成宽高逐级减半的层级链；远处一个屏幕像素覆盖多个纹素时，采样器根据屏幕空间导数选合适层级，相当于先做低通滤波再采样，避免只用 2×2 采样造成的摩尔纹和闪烁。面积是几何级数 1 + 1/4 + ... = 4/3，只多约 33.3% 显存，而且通常因缓存命中提高而更快。

**Q：三线性过滤和双线性过滤差在哪？各向异性过滤解决什么？** A：双线性是在同一层取 2×2 纹素插值；三线性是在相邻两层各做一次双线性，再按层间小数权重混合（共 8 个纹素），消除层切换跳变。各向异性过滤针对斜视时足迹被拉长的情况，沿主轴多次采样，避免“纵向不闪了但横向糊了”。

**Q：纹理为什么全黑？** A：先按链路查：`stbi_load` 是否成功（`stbi_failure_reason`）；`GL_UNPACK_ALIGNMENT` 是否导致数据错位；`glTexImage2D` 的 internal format 与数据是否匹配；`GL_TEXTURE_MIN_FILTER` 默认依赖 mipmap，是否调用了 `glGenerateMipmap`；纹理坐标是否在 `[0,1]` 且 UV 属性已启用；`glActiveTexture`/`sampler` 单元是否配对；最后用 RenderDoc 看纹理内容和绑定。

**Q：两张纹理变成同一张，或其中一张黑？** A：最常见是 `sampler2D` 两个 uniform 都默认 0，或 C++ 端只 `glActiveTexture(GL_TEXTURE0)` 后绑了两张纹理；也可能是 `shader.setInt` 调用在 `use()` 之前/之后搞混。检查：`uTexBase=0`、`uTexOverlay=1`，绑定槽 0/1 分别对应两张纹理；用 RenderDoc 的 Pipeline State 看 sampler 值和纹理资源。

**Q：为什么法线贴图、粗糙度贴图不能设成 sRGB？** A：它们存的是向量/系数（线性数据），不是给人眼看的颜色。若用 `GL_SRGB8_ALPHA8` 上传，硬件采样时会做 sRGB→线性解码，把 0.5 变成约 0.214，法线方向、粗糙度数值全部被扭曲，光照必然错。只有反照率/自发光等“颜色贴图”用 sRGB，数据贴图用 `GL_RGBA8`/`GL_RGBA16F` 等线性格式。

**Q：sRGB 工作流怎么配？会不会重复编码？** A：颜色贴图用 `GL_SRGB8_ALPHA8` 上传（硬件采样解码一次）；shader 内所有光照/混合在线性空间算；默认帧缓冲通过 `GLFW_SRGB_CAPABLE` 请求 sRGB 能力并 `glEnable(GL_FRAMEBUFFER_SRGB)`（或 FBO 用 `GL_SRGB8_ALPHA8` 附件）让硬件在输出时编码一次。**绝不能再手动 `pow(color, 1/2.2)`**，否则双重编码发灰；也不能既不编码也不解码（死黑或发灰）。

**Q：`GL_FRAMEBUFFER_SRGB` 开了但画面没变化，为什么？** A：它只对 sRGB 编码的颜色附件生效。默认帧缓冲可能没拿到 sRGB 能力（`GLFW_SRGB_CAPABLE` 只是请求，不保证）；可用 `glGetFramebufferAttachmentParameteriv(GL_FRAMEBUFFER, GL_BACK_LEFT, GL_FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING, &enc)` 查询，`GL_SRGB` 才生效。FBO 场景要确保颜色附件是 `GL_SRGB8_ALPHA8` 等 sRGB 格式。

**Q：Mipmap 链怎么生成？`GL_TEXTURE_MIN_FILTER` 默认是什么？** A：`glGenerateMipmap(GL_TEXTURE_2D)` 自动生成完整链；`GL_TEXTURE_MIN_FILTER` 默认是 `GL_NEAREST_MIPMAP_LINEAR`，需要完整 mipmap 链，否则纹理“不完整”，采样返回黑色。要么生成 mipmap，要么显式把 `MIN_FILTER` 设为 `GL_LINEAR`/`GL_NEAREST`（不缩小时可用，但会闪烁）。

**Q：纹理坐标/图片上下颠倒怎么处理？** A：OpenGL 纹理原点 `(0,0)` 在左下角，PNG/JPG 第 0 行在左上角；用 `stbi_set_flip_vertically_on_load(true)` 在加载时翻转，或在 UV 上做 `1 - v`。注意只翻转一次，别在 shader 和加载端同时翻。

**Q：一张 4K 纹理很占显存，怎么办？** A：离线压缩成 BC7（桌面）或 ASTC（移动），采样时硬件解压；生成 Mipmap；按需流式加载/降分辨率；避免把大量未压缩 `RGBA8` 同时常驻。做预算时记住 Mipmap 只多 33.3%，但 4K RGBA8 基础层就是 64 MiB，40 张含 Mipmap 会超过 3 GiB。

**一句话记住：**

- 纹理 = 图像数据 + 采样参数；UV 原点在左下，图片原点多在左上，记得翻一次。
- `sampler2D` 存的是**纹理单元编号**，不是纹理 ID；`glActiveTexture` 选槽，`glBindTexture` 挂对象。
- `MIN_FILTER` 默认要 Mipmap；忘了 `glGenerateMipmap` 就是黑图。
- 颜色贴图走 sRGB，数据贴图保持线性；输入解码一次、输出编码一次，绝不手动 `pow` 叠加。
- 3D 里属性插值默认透视校正；2D 全屏 quad 的 UV 若深度相同，`smooth` 也退化为线性——但别忘了 Mipmap 和 sRGB 仍然生效。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 贴图上下颠倒 | 图像文件原点在左上角，OpenGL UV 原点在左下角 | 在 `stbi_load` 前调用 `stbi_set_flip_vertically_on_load(true)`（仅需设置一次，全局状态） |
| 纹理呈纯黑，且未报错 | **忘记调用 `glGenerateMipmap`**，但 `MIN_FILTER` 默认值为 `GL_NEAREST_MIPMAP_LINEAR`（需完整 Mip 链），纹理处于“不完整（Incomplete）”状态 | 调用 `glGenerateMipmap(GL_TEXTURE_2D)`，或显式把 `MIN_FILTER` 改为 `GL_LINEAR` |
| 非 4 字节对齐宽度的 RGB 图像出现斜向条纹撕裂或崩溃 | `GL_UNPACK_ALIGNMENT` 默认值为 `4`，读每行像素时跳过了末尾填充字节 | 上传前显式设置 `glPixelStorei(GL_UNPACK_ALIGNMENT, 1)`，或强制 `stbi_load(..., 4)` 读成 RGBA |
| 两张纹理全部变成同一张，或者其中一张纯黑 | 绑定前漏调 `glActiveTexture(GL_TEXTURE1)`，或忘记用 `shader.setInt` 给第二个 `sampler2D` 赋 `1`（默认全为 `0`） | 严格配对：`glActiveTexture(GL_TEXTURE0 + i)` + `glBindTexture` + `sampler = i` |
| 整个场景暗部像蒙了牛奶白雾 / 高光泛白 | 未将反照率设为 `GL_SRGB8_ALPHA8` 却开了 Gamma 输出；或者同时做了手动 `pow(1/2.2)` 和 `GL_FRAMEBUFFER_SRGB` | 严格保证链路上**输入解码 1 次、输出编码 1 次**，二选一绝不叠加 |
| 天空盒边缘或 Sprite 图集边缘渗出杂色亮线 | 使用默认的 `GL_REPEAT`，边缘双线性插值把对侧纹素混进来了 | 改为 `GL_CLAMP_TO_EDGE`；图集切图时留 2 像素边距（Padding） |
| 纹理文件缺失时程序崩溃或纹理全黑 | `stbi_load` 返回 `nullptr` 后直接传给 `glTexImage2D`，或没处理错误 | 判空并回退到程序化图案/默认白色纹理；用 `stbi_failure_reason()` 打印原因；`stbi_info` 预检 |
| 改了 `GL_FRAMEBUFFER_SRGB` 画面没变化 | 默认帧缓冲没有 sRGB 能力（`GLFW_SRGB_CAPABLE` 只是请求），或颜色附件不是 sRGB 格式 | 查询 `GL_FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING`；改用 `GL_SRGB8_ALPHA8` 的 FBO 做后处理；确认 `glEnable` 在上下文创建后 |
| 法线贴图/粗糙度贴图设成 sRGB 后光照怪异 | 数据贴图被硬件当颜色解码，数值整体偏暗、方向失真 | 数据贴图用 `GL_RGBA8`/`GL_RGBA16F`；只有 albedo/emissive 用 `GL_SRGB8_ALPHA8` |
| 热重载后两张纹理变成同一张 | 新 program 的 `sampler2D` 默认值又回到 0，之前 `setInt` 的设置随旧 program 失效 | 热重载成功后重新给 sampler uniform 赋值；或 shader 里用 `layout(binding = N)` 显式指定 |
| 远景纹理闪烁、摩尔纹 | 未生成 Mipmap 或 `MIN_FILTER` 设为 `GL_LINEAR`/`GL_NEAREST`，远处采样欠采样 | 生成 Mipmap，`MIN_FILTER` 用 `GL_LINEAR_MIPMAP_LINEAR`；斜视严重时开各向异性过滤 |
| 大纹理在旧设备上创建失败 | 超过 `GL_MAX_TEXTURE_SIZE`，或显存不足 | 启动时查询 `GL_MAX_TEXTURE_SIZE`；大图降采样或压缩；检查 `GL_OUT_OF_MEMORY`/调试回调 |

### 排错命令与定位步骤

**第 1 步：先确认“图有没有读进来”。** 怀疑黑图时，先别动 GL，用 `stbi_info` 和 `stbi_failure_reason()` 确认文件路径、尺寸、通道数：

```cpp
// 加载前预检：文件不存在/格式不支持时打印原因，避免把 nullptr 传给 glTexImage2D
int w = 0, h = 0, comp = 0;
if (!stbi_info("assets/checker.png", &w, &h, &comp)) {
    std::cerr << "[Tex] load failed: " << stbi_failure_reason() << '\n';
} else {
    std::cout << "[Tex] " << w << "x" << h << " channels=" << comp << '\n';
}
```

预期：文件存在时打印尺寸与通道数；文件缺失时打印 `can't fopen` 一类原因（不同版本措辞可能不同）。随后用 `glGetError()` 检查 `glTexImage2D`/`glGenerateMipmap` 是否报错；本章示例已经用 `pollGlErrors("textures")` 在加载后做了检查。

**第 2 步：确认纹理“完整”且参数正确。** 在绑定纹理后查询关键状态：

```cpp
// 绑定纹理后查询：宽高、是否生成了 mipmap、当前过滤模式
glBindTexture(GL_TEXTURE_2D, texBase);
GLint tw = 0, th = 0, minFilter = 0;
glGetTexLevelParameteriv(GL_TEXTURE_2D, 0, GL_TEXTURE_WIDTH, &tw);
glGetTexLevelParameteriv(GL_TEXTURE_2D, 0, GL_TEXTURE_HEIGHT, &th);
glGetTexParameteriv(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, &minFilter);
std::cout << "tex " << tw << "x" << th << " minFilter=0x"
          << std::hex << minFilter << std::dec << '\n';
pollGlErrors("tex-state");
```

预期：`tw/th` 与图像一致；`minFilter` 为 `GL_LINEAR_MIPMAP_LINEAR`（0x2703）或你设置的值；若纹理不完整，`glGetError` 可能有错误或采样结果为黑。若 `glGenerateMipmap` 没调用而 `MIN_FILTER` 是 mipmap 模式，这里能看到线索。

**第 3 步：用 RenderDoc 看资源与绑定。** 抓帧后依次查：Texture Viewer 中 `texBase`/`texOverlay` 是否有图像、是否上下颠倒、格式是否 sRGB；Pipeline State → FS 中两个 sampler 的单元号是否为 0/1；Uniforms 中 `uMix` 是否变化；Vertex Input 中 UV 是否在 `[0,2]`（shader 里乘了 2）。如果 Texture Viewer 中纹理正常而 backbuffer 黑，查是否绑定了正确 VAO、是否调用 `glUseProgram`、`GL_FRAMEBUFFER_SRGB` 是否误配。

**第 4 步：验证 sRGB 链路是否真的生效。** 查询默认帧缓冲颜色附件的编码：

```cpp
GLint enc = 0;
glGetFramebufferAttachmentParameteriv(GL_FRAMEBUFFER, GL_BACK_LEFT,
    GL_FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING, &enc);
std::cout << "backbuffer encoding = "
          << (enc == GL_SRGB ? "sRGB" : "linear") << '\n';
```

若输出 `linear`，说明窗口系统没给 sRGB 默认帧缓冲，`glEnable(GL_FRAMEBUFFER_SRGB)` 不会改变写入值。此时要么改用 `GL_SRGB8_ALPHA8` 颜色的 FBO 做后处理，要么确认 `GLFW_SRGB_CAPABLE` 是否设置在窗口创建前、驱动/平台是否支持。再用本章的 `srgb_check.py` 对照画面数值，判断是“没编码”还是“编码了两次”。

**第 5 步：驱动/版本与超大纹理。** 用第 1 章的 `glxinfo -B` 或 `nvidia-smi` 确认 GPU/驱动；若纹理创建失败，查 `GL_MAX_TEXTURE_SIZE` 与显存：

```bash
# 查看 GPU 与驱动；Linux 下 glxinfo 可确认当前 GL 版本与渲染器
nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv
glxinfo -B 2>/dev/null | grep -E "OpenGL renderer|OpenGL version"
```

示例输出（随机器不同）：

```text
name, driver_version, memory.total [MiB]
NVIDIA GeForce RTX 4070, 560.94, 12282 MiB
OpenGL renderer string: NVIDIA GeForce RTX 4070/PCIe/SSE2
OpenGL version string: 4.6.0 NVIDIA 560.94
```

如果显存吃紧，优先考虑压缩纹理与按需加载，而不是继续堆 4K 未压缩贴图。

### 工程实践建议

- **资产加载统一入口**：加载时明确标记“颜色贴图 / 数据贴图”，由加载器选择 `GL_SRGB8_ALPHA8` 或 `GL_RGBA8`；不要靠调用方随手传 bool，容易漏。
- **默认开 Mipmap + 三线性**：除像素画/UI 需要锐利外，`MIN_FILTER = GL_LINEAR_MIPMAP_LINEAR`、`MAG_FILTER = GL_LINEAR`，并按场景开启 4×/8× 各向异性。
- **图集边缘留 padding + clamp**：图集/UI 用 `GL_CLAMP_TO_EDGE` 并给 2 像素边距，避免相邻 tile 渗色；3D 平铺材质才用 `GL_REPEAT`。
- **颜色空间写进资产规范**：albedo/emissive 标 sRGB，normal/roughness/metallic/AO/height 标 linear；渲染管线只在一个地方做输出编码，禁止 shader 里随手 `pow`。
- **纹理完整性检查**：上传后 `glGenerateMipmap`，Debug 下查 `glGetTexLevelParameteriv` 与 `glGetError`；用 RenderDoc 看实际格式与像素。
- **显存预算**：4K RGBA8 单张基础 64 MiB，含 Mip 约 85 MiB；上压缩纹理或流式加载前先算账。超大纹理查 `GL_MAX_TEXTURE_SIZE`。
- **热重载注意 sampler**：重载后新 program 的 sampler 默认全 0，记得重新 `setInt`；或者直接用 `layout(binding = N)` 减少状态。

## 实战小任务：复算 sRGB 账，并用 RenderDoc 抓一次纹理采样

**目标**（15–30 分钟）：用 Python 复现四种 sRGB 管线的物理亮度；跑通双纹理程序，用 RenderDoc 验证纹理、sampler 与 backbuffer；亲手切换 sRGB 配置观察画面变化。

**步骤 1：跑 sRGB 数值脚本。** 新建 `srgb_check.py`：

```python
# srgb_check.py — 用精确 sRGB 分段函数复算四种管线与暗材质的物理亮度

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def linear_to_srgb(c):
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1 / 2.4)) - 0.055

def display(label, written_srgb):
    # 显示器把写入值按 sRGB 反变换还原为物理亮度
    print(f"{label}: 写入 {written_srgb:.4f} -> 物理亮度 {srgb_to_linear(written_srgb):.4f}")

print("== 中灰材质（sRGB 0.5 -> 线性 0.2140），受 0.5 线性光 ==")
lit = srgb_to_linear(0.5) * 0.5                    # 正确线性结果 0.1070
display("正确: 解码输入 + 编码输出", linear_to_srgb(lit))
display("错误1: 未解码 + 编码输出", linear_to_srgb(0.5 * 0.5))
display("错误2: 已解码 + 不编码", lit)
display("错误3: 手动编码 + 硬件编码", linear_to_srgb(linear_to_srgb(lit)))

print("\n== 暗材质：线性反射率 0.05 -> sRGB 0.2478，受 0.5 线性光 ==")
lin = srgb_to_linear(0.2478)                      # 0.0500
correct = lin * 0.5                               # 0.0250
wrong = 0.2478 * 0.5                              # 未解码，误当线性
display("正确: 解码后再算", linear_to_srgb(correct))
display("错误: 未解码直接算", linear_to_srgb(wrong))
print(f"错误/正确 = {srgb_to_linear(linear_to_srgb(wrong)) / correct:.2f}x")
```

预期输出：

```text
== 中灰材质（sRGB 0.5 -> 线性 0.2140），受 0.5 线性光 ==
正确: 解码输入 + 编码输出: 写入 0.3608 -> 物理亮度 0.1070
错误1: 未解码 + 编码输出: 写入 0.5371 -> 物理亮度 0.2500
错误2: 已解码 + 不编码: 写入 0.1070 -> 物理亮度 0.0111
错误3: 手动编码 + 硬件编码: 写入 0.6349 -> 物理亮度 0.3608

== 暗材质：线性反射率 0.05 -> sRGB 0.2478，受 0.5 线性光 ==
正确: 解码后再算: 写入 0.1718 -> 物理亮度 0.0250
错误: 未解码直接算: 写入 0.3869 -> 物理亮度 0.1239
错误/正确 = 4.96x
```

**步骤 2：跑程序并抓帧。** 编译运行，确认终端有 `[Shader] Loaded ...` 与两条 `[Tex] ... fallback` 或正常加载日志。用 RenderDoc 启动并抓帧，选中 `glDrawElements`，记录：① `uTexBase`、`uTexOverlay`、`uMix` 的值；② Texture Viewer 中两张纹理的尺寸/格式、是否上下颠倒；③ backbuffer 中的棋盘格与条纹是否清晰、颜色是否正常。

**步骤 3：切换色彩配置做对照。** 依次做两次单变量实验（每次只改一处，重新构建运行并抓帧）：

1. 注释掉 `glEnable(GL_FRAMEBUFFER_SRGB);`，保持 `isSRGB = true` → 画面应整体变暗、暗部明显压死；对照步骤 1 的“错误 2”。
2. 保留 `glEnable(GL_FRAMEBUFFER_SRGB);`，把两处 `loadTexture2D(..., true, ...)` 改成 `false` → 画面应整体发灰发白，像蒙了一层雾；对照步骤 1 的“错误 1”。

做完恢复正确配置。若两次实验画面几乎没变化，优先查 sRGB 默认帧缓冲是否真的启用（见“排错命令与定位步骤”第 4 步）。

**预期输出**：`srgb_check.py` 的 4 + 2 行数值；程序加载日志；RenderDoc 中 sampler/纹理/backbuffer 记录；两种错误配置下肉眼可见的变暗/发灰。

**验收标准**：能解释为什么“忘记解码”会让中灰变亮 2.34×、让暗材质亮 4.96×；能说出 `GL_FRAMEBUFFER_SRGB` 生效的两个前提（sRGB 附件 + 未手动重复编码）；能在 RenderDoc 中定位 sampler 单元号与纹理格式。

**可选扩展**：用 Pillow 生成一张 256×256 的灰阶图（0、32、64、…、255 共 8 级竖条）存为 `assets/gray.png`，替换 fallback，观察开关 sRGB 时哪几级变化最大；再用 `glGetTexLevelParameteriv` 查询纹理内部格式，确认上传时用的是 `GL_SRGB8_ALPHA8` 还是 `GL_RGBA8`。

## 本章小结

- **UV 与采样**：OpenGL 图像原点在左下，磁盘图多在左上，加载时翻转一次；`GL_REPEAT` 是默认，UI/图集要 `GL_CLAMP_TO_EDGE` 并留边；双线性在 2×2 纹素间做三次线性插值，`GL_UNPACK_ALIGNMENT` 不对会让奇数宽度 RGB 斜切。
- **Mipmap 与各向异性**：GPU 用 2×2 quad 的屏幕空间导数估计纹素跨度，选 `λ = log2 ρ` 层；三线性在相邻层间再混合；Mipmap 只多约 33.3% 显存，却能显著减少闪烁与带宽；各向异性过滤解决斜视方向模糊。
- **纹理单元**：`sampler2D` 存的是纹理单元编号而非纹理 ID；`glActiveTexture` 选槽 + `glBindTexture` 挂对象 + `setInt`/`layout(binding=)` 配对，三者缺一不可。
- **sRGB 工作流**：颜色贴图 `GL_SRGB8_ALPHA8`（采样时硬件解码），数据贴图保持线性；shader 内在物理线性空间计算；输出用 `GL_FRAMEBUFFER_SRGB`/sRGB FBO 编码一次；绝不手动 `pow` 叠加。128 不是 50% 亮度，0.5 线性要存成约 0.735。
- **排错顺序**：先 `stbi_info`/`stbi_failure_reason` 确认图读进来；再查 `glGenerateMipmap`、`MIN_FILTER`、`UNPACK_ALIGNMENT`、纹理单元与 sampler；然后查 sRGB 附件与开关；最后用 RenderDoc 的 Texture Viewer / Pipeline State 对照。下一章进入三维相机与坐标空间。

## 动手练习与思考题

1. **双线性插值手算**：某 2×2 纹素区域的四个红色通道值为 `C00 = 20`、`C10 = 100`、`C01 = 180`、`C11 = 220`。若采样点的局部小数偏移为 `(0.25, 0.75)`，请分步计算双线性插值结果。如果先垂直插值再水平插值，结果是否相同？

<details>
<summary>参考答案与解题思路</summary>

- **先水平后垂直**：
  - 下边 `B = 0.75 × 20 + 0.25 × 100 = 15 + 25 = 40`
  - 上边 `T = 0.75 × 180 + 0.25 × 220 = 135 + 55 = 190`
  - 结果 `C = 0.25 × 40 + 0.75 × 190 = 10 + 142.5 = 152.5`
- **先垂直后水平**：
  - 左边 `L = 0.25 × 20 + 0.75 × 180 = 5 + 135 = 140`
  - 右边 `R = 0.25 × 100 + 0.75 × 220 = 25 + 165 = 190`
  - 结果 `C = 0.75 × 140 + 0.25 × 190 = 105 + 47.5 = 152.5`

结果完全相同，因为双线性插值是两个一维线性算子的张量积，满足可交换性。用展开式验证：`0.75×0.25×20 + 0.25×0.25×100 + 0.75×0.75×180 + 0.25×0.75×220 = 3.75 + 6.25 + 101.25 + 41.25 = 152.5`。注意权重顺序：左下 `C00` 的权重是 `(1-fx)(1-fy)`，右下 `C10` 是 `fx(1-fy)`，左上 `C01` 是 `(1-fx)fy`，右上 `C11` 是 `fx fy`。

</details>

2. **显存预算计算**：一款 3D 场景需要加载 40 张 4096×4096 的 PBR 材质贴图（包含完整 Mipmap 链）。如果全部以未压缩 `RGBA8` 存储，共占多少 GiB 显存？如果离线压缩为 BC7（每像素 1 字节，含 Mipmap），总显存降至多少 MiB？

<details>
<summary>参考答案与解题思路</summary>

单张 4096×4096 未压缩 `RGBA8` 基础层大小：

$$
4096 \times 4096 \times 4 = 67{,}108{,}864 \ \text{B} = 64 \ \text{MiB}
$$

加上完整 Mipmap（乘 $4/3$）：单张约 $85.33 \ \text{MiB}$。40 张总计：

$$
40 \times 64 \times \frac{4}{3} \approx 3413.33 \ \text{MiB} \approx \mathbf{3.33 \ \text{GiB}}
$$

改为 **BC7**（每像素 1 字节，即缩小 4 倍）：总显存降至 $3413.33 / 4 \approx \mathbf{853.33 \ \text{MiB}}$（约 **0.83 GiB**），对 4GB/8GB 显存显卡来说往往是“爆显存 vs 流畅运行”的生死线。注意 BC7 通常按 4×4 块压缩，4096 是 4 的倍数，不会浪费块；若尺寸不是 4 的倍数要向上补齐并重算。如果 40 张包括 albedo、normal、roughness、metallic、AO 等多张贴图，应按实际贴图数量重算；颜色贴图用 BC7、法线可用 BC5 等，具体格式按项目管线选。

</details>

3. **sRGB 与线性混合偏差**：美术师想把纯红 `(1.0, 0.0, 0.0)` 与纯绿 `(0.0, 1.0, 0.0)` 以 50% : 50% 混合，并期望屏幕显示物理意义上的半亮纯黄（线性 `(0.5, 0.5, 0.0)`）。如果错误地在 sRGB 空间里直接线性插值并直接显示，显示器实际输出的黄色亮度是正确物理亮度的百分之几？

<details>
<summary>参考答案与解题思路</summary>

纯红 `(1, 0, 0)` 与纯绿 `(0, 1, 0)` 在端点处 sRGB 与线性值恰好相等，在 sRGB 空间直接 `mix(..., 0.5)` 得到 `(0.5, 0.5, 0.0)`。显示器对它执行 sRGB 解码后，实际发出的红、绿光物理亮度只有：

$$
C_{\text{lin}}(0.5) = \left(\frac{0.5 + 0.055}{1.055}\right)^{2.4} \approx 0.2140
$$

而正确物理亮度应该是 `0.5`，因此实际亮度只有正确值的 $0.2140 / 0.5 \approx \mathbf{42.8\%}$（若用纯 Gamma 2.2 近似则是 $0.5^{2.2} \approx 0.2176$，约 43.5%）。

正确做法是在线性空间混合：红、绿端点在混合前先解码为 `(1,0,0)` 与 `(0,1,0)`（端点恰好还是 1/0），线性混合得到 `(0.5, 0.5, 0)`，再编码输出为 sRGB `(0.7354, 0.7354, 0)`，显示器解码后才是物理 0.5。这就是为什么未启用线性混合的 2D 软件在红绿渐变中段总会出现一条肮脏发暗的“泥黄色带”。

</details>

4. **实践题**：在本章 `tex_mix.frag` 中添加一个 `uniform int uShowSRGBBug;`，实现按键盘 `1`、`2`、`3` 切换：`(1)` 正确线性管线；`(2)` 故意关掉 `GL_FRAMEBUFFER_SRGB` 模拟过暗；`(3)` 故意在 shader 里再叠一次 `pow(color, vec3(1.0/2.2))` 模拟双重编码发灰。亲眼对比三种模式下灰阶棋盘格的差异。

<details>
<summary>参考答案与解题思路</summary>

核心着色器分支逻辑：

```glsl
uniform int uShowSRGBBug; // 1=正确 2=缺输出编码 3=双重编码
...
vec3 col = mix(c0, c1, uMix);
if (uShowSRGBBug == 3) {
    // 故意叠加手动 Gamma 编码（配合 GL_FRAMEBUFFER_SRGB 触发双重编码发灰）
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
}
FragColor = vec4(col, 1.0);
```

C++ 端维护一个 `int mode`（1/2/3），每帧 `shader.setInt("uShowSRGBBug", mode)`：模式 1、3 调用 `glEnable(GL_FRAMEBUFFER_SRGB)`，模式 2 调用 `glDisable(GL_FRAMEBUFFER_SRGB)`。需注意：模式 2 是关闭硬件输出编码（不是改 shader），模式 3 是开启硬件输出编码并让 shader 手动再编码一次。你会直观看到：模式 1 的暗格深邃自然、中灰通透；模式 2 暗格几乎压成纯黑；模式 3 整个棋盘格蒙上一层明显的乳白灰雾。

如果希望把“错误 1（未解码输入）”也一起演示，可以把贴图加载参数 `isSRGB` 做成可切换，或在 shader 里对采样值手动做 `pow(c, vec3(2.2))` 再参与混合（注意这会改变纹理语义，仅用于演示）。更推荐在 C++ 端切换 `GL_SRGB8_ALPHA8`/`GL_RGBA8` 并重建纹理，避免把演示逻辑混进正式 shader。

</details>
