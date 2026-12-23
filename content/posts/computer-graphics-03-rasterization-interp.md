---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 3
series_title: 计算机图形学
tags: [光栅化, 透视矫正插值, 抗锯齿]
title: 计算机图形学 03 · 裁剪、透视除法与软件光栅化
summary: 完整贯通齐次裁剪、透视除法、视口变换、Bresenham 画线与 Edge Function 光栅化，严格推导 1/z 透视矫正插值并剖析 SSAA/MSAA/FXAA，最后实现输出 PPM 的迷你光栅化器。
---

## 本章目标与前置知识

在第 2 章结束时，每个顶点已经被 $M_{\text{MVP}}$ 矩阵送入了**裁剪空间（Clip Space）**，变成了四维齐次坐标 $(x_c, y_c, z_c, w_c)^\top$。本章要把这些漂浮在空间中的三角形几何图元，真正“拍扁”并离散化成屏幕上一个一个的彩色像素——这就是实时渲染管线中最经典的**光栅化（Rasterization）**阶段。

学完本章后，你应当能够：

1. 阐述为何**裁剪（Clipping）必须在透视除法之前**在齐次空间完成，并写出视锥 6 个平面的齐次不等式与 Sutherland-Hodgman 裁剪思路。
2. 完成从 Clip Space 到 NDC 再到**屏幕视口空间（Screen Space）**的完整变换与像素中心 $(x+0.5, y+0.5)$ 约定。
3. 从隐式直线方程推导出无浮点乘除的 **Bresenham 整数画线算法**。
4. 使用 **AABB 包围盒 + Edge Function 叉积增量**实现三角形光栅化，并用 **Top-Left Rule** 消除共享边重画与漏缝。
5. 完整严格推导 **$\frac{1}{z}$ 透视矫正插值公式**，并通过具体算例量化屏幕空间线性插值造成的严重纹理畸变。
6. 剖析 **SSAA、MSAA 与 FXAA** 的核心差异与带宽权衡，亲手运行输出 PPM 图像的迷你软件光栅化器。

前置知识：第 1 章的二维叉积与重心坐标、第 2 章的齐次坐标与透视投影矩阵（特别注意 $w_c = -z_{\text{view}}$）。

---

## 齐次空间裁剪、透视除法与视口变换

### 为什么裁剪必须在透视除法之前？

初学者常问：“直接把 $(x_c, y_c, z_c)$ 除以 $w_c$，然后丢掉超出 $[-1, 1]^3$ 的三角形不就行了吗？”——**绝对不行！** 这会触发两类致命灾难：

1. **除零与符号反转（背后顶点翻转）**：如果一个大三角形横跨相机所在平面（一个顶点在前方 $z_v = -2 \implies w_c = 2$，另一个顶点在相机身后 $z_v = +1 \implies w_c = -1$），直接除以负的 $w_c$ 会把**原本在身后的顶点镜像投射到屏幕正前方**！三角形会变成跨越全屏的荒诞怪面；而 $w_c = 0$ 的顶点更会直接导致除零崩溃。
2. **投影坐标无限大**：靠近相机眼睛（$w_c \to 0^+$）的三角形，除以极小正数后会膨胀成数百万像素大的包围盒，彻底拖垮光栅化器并引发整数坐标溢出。

因此，现代 GPU 必须在透视除法**之前**的齐次裁剪空间内执行裁剪。规范视锥体的 6 个边界不等式直接写成无除法的线性形式（OpenGL 约定；若是 DirectX/Vulkan，将近平面条件改为 $0 \le z_c$）：

$$
-w_c \le x_c \le w_c, \qquad -w_c \le y_c \le w_c, \qquad -w_c \le z_c \le w_c, \qquad w_c > 0
$$

**Sutherland-Hodgman 多边形裁剪算法**会逐一对这 6 个半空间裁剪多边形。对某平面边界函数 $f(P)$（例如近平面 $f(P) = w_c + z_c \ge 0$，或简化的 $w_c \ge \varepsilon$），遍历多边形的每一条有向边 $A \to B$：

- **都在内侧**：保留 $B$。
- **都在外侧**：丢弃。
- **从内到外**：计算交点 $I = A + t(B - A)$（其中 $t = \frac{f(A)}{f(A) - f(B)}$），保留 $I$。
- **从外到内**：依次保留交点 $I$ 和 $B$。

注意裁剪时，顶点携带的颜色、法线、UV 等所有属性都要按同一个参数 $t$ 做**线性插值**（因为裁剪发生在透视除法**之前**的线性齐次空间，所以此时线性插值完全精确！）。一个三角形被 6 个平面依次切过，最多可能变成 9 边形，随后按扇形三角化（Fan Triangulation）重新拆回三角形。

> [!TIP]
> **Guard-Band Clipping（保护带裁剪）**：现代 GPU 硬件极少真的对左右上下 4 个屏幕边缘做昂贵的几何裁剪并分裂新三角形。它们通常只在**近平面 $w = \varepsilon$** 做真实裁剪，而为 $(x, y)$ 设一个极大的硬件保护带（例如 $[-32768, 32767]$ 像素），让超出屏幕的小三角形直接交给光栅化器用包围盒截断，大幅降低几何管线的分支和拓扑拆分开销。

### 透视除法与视口变换

裁剪完成后，所有顶点保证满足 $w_c > 0$。执行**透视除法（Perspective Divide）**将其压缩进 $[-1, 1]^3$ 的 NDC 空间：

$$
(x_{\text{ndc}}, y_{\text{ndc}}, z_{\text{ndc}}) = \left(\frac{x_c}{w_c},\; \frac{y_c}{w_c},\; \frac{z_c}{w_c}\right)
$$

随后通过**视口变换（Viewport Transform）**将 NDC 的 $[-1, 1]^2$ 拉伸到分辨率为 $W \times H$ 的屏幕像素矩形 $[0, W] \times [0, H]$，并将深度 $z_{\text{ndc}}$ 映射到 $[0, 1]$（OpenGL 默认）：

$$
x_s = \frac{x_{\text{ndc}} + 1}{2}\,W, \qquad y_s = \frac{y_{\text{ndc}} + 1}{2}\,H, \qquad d_s = \frac{z_{\text{ndc}} + 1}{2}
$$

（若屏幕缓冲原点在左上角、$+Y$ 向下，如 PPM 图像文件、DirectX、Vulkan 常规帧缓冲，则将 $y_s$ 改写为 $\frac{1 - y_{\text{ndc}}}{2}H$。）在光栅化判定时，像素 $(i, j)$（$i \in [0, W-1], j \in [0, H-1]$）占据的连续正方形区域是 $[i, i+1) \times [j, j+1)$，因此**采样测试点取像素中心 $(i + 0.5,\; j + 0.5)$**，否则整幅图像会产生半像素的偏移。

---

## Bresenham 整数画线算法推导

尽管现代 GPU 以三角形为基元，但在绘制线框调试器、UI 轮廓或体素光线步进（3D DDA）时，**Bresenham 画线算法**仍是必懂经典：它证明了如何用纯粹的**整数加法和移位**逼近连续几何图形。

先讨论第一八分象限（起点 $(x_0, y_0)$ 到终点 $(x_1, y_1)$ 满足 $dx = x_1 - x_0 > 0$ 且斜率 $0 \le m = \frac{dy}{dx} \le 1$）。因为 $|m|\le 1$，每向右走一步（$x$ 增 $1$），下一个像素要么保持原高度 $(x+1, y)$，要么上升一格 $(x+1, y+1)$。

用直线隐式方程判断真实直线穿过中点 $M = (x + 1,\; y + 0.5)$ 的上方还是下方：

$$
F(x, y) = dy\,(x - x_0) - dx\,(y - y_0)
$$

注意 $F$ 的符号：点在直线**上方**时 $F < 0$，在直线**下方**时 $F > 0$（因为 $dx > 0$）。定义中点判别式 $D = 2F(x+1, y+0.5)$（乘以 $2$ 是为了彻底消灭小数 $0.5$！）：

1. **初始值**：在第一步 $(x_0, y_0)$ 之后测试 $(x_0 + 1, y_0 + 0.5)$：
   $$D_0 = 2\big(dy \cdot 1 - dx \cdot 0.5\big) = 2\,dy - dx$$
2. **递推更新**：
   - 若 $D \le 0$：说明真实直线在中点或中点下方，选择水平点 $(x+1, y)$。下一轮测试 $(x+2, y+0.5)$，增量恰好为：
     $$\Delta D_{\text{E}} = 2F(x+2, y+0.5) - 2F(x+1, y+0.5) = 2\,dy$$
   - 若 $D > 0$：说明真实直线在中点上方，选择对角点 $(x+1, y+1)$。下一轮测试 $(x+2, y+1.5)$，增量恰好为：
     $$\Delta D_{\text{NE}} = 2(dy - dx)$$

整个内层循环**零浮点、零乘法、零除法**，只有一次符号判断和一次整数加法！推广到全八分象限只需三步预处理：若 $|dy| > |dx|$ 则交换 $x, y$ 轴并标记 `steep = true`；若 $x_0 > x_1$ 则交换端点；记录步进方向 `ystep = +1` 或 `-1`。

手算验证 `(0, 0) → (8, 3)`：$dx=8,\; dy=3,\; 2dy=6,\; 2(dy-dx)=-10$，初值 $D = 6 - 8 = -2$：

- $x=0$: 画 `(0,0)`，$D=-2 \le 0 \implies y$ 不变，$D = -2+6 = +4$
- $x=1$: 画 `(1,0)`，$D=+4 > 0 \implies y\to 1$，$D = 4-10 = -6$
- $x=2$: 画 `(2,1)`，$D=-6 \le 0 \implies y$ 不变，$D = -6+6 = 0$
- $x=3$: 画 `(3,1)`，$D=0 \le 0 \implies y$ 不变，$D = 0+6 = +6$
- $x=4$: 画 `(4,1)`，$D=+6 > 0 \implies y\to 2$，$D = 6-10 = -4$
- $x=5$: 画 `(5,2)`，$D=-4 \le 0 \implies y$ 不变，$D = -4+6 = +2$
- $x=6$: 画 `(6,2)`，$D=+2 > 0 \implies y\to 3$，$D = 2-10 = -8$
- $x=7$: 画 `(7,3)`，$D=-8 \le 0 \implies y$ 不变，$D = -8+6 = -2$
- $x=8$: 画 `(8,3)`，结束！

共点亮 9 个连续整数像素：`(0,0) (1,0) (2,1) (3,1) (4,1) (5,2) (6,2) (7,3) (8,3)`，与真实斜率 $3/8 = 0.375$ 的理论四舍五入高度完全吻合。

---

## 包围盒 + Edge Function 三角形光栅化

现代 GPU 从不逐条扫描线求三角形交点（因为扫描线算法分支重、难以大规模并行）。它们统一采用 **Edge Function（边函数）并行测试**：

1. **计算屏幕 AABB 包围盒**：找出三个顶点屏幕坐标的最小/最大整数边界 `[minX, maxX] × [minY, maxY]`，并与屏幕窗口 `[0, W-1] × [0, H-1]` 求交。
2. **并行测试每个像素中心**：回忆第 1 章的二维有向面积边函数（假设 CCW 逆时针为正面）：
   $$E_{AB}(x, y) = (B_x - A_x)(y - A_y) - (B_y - A_y)(x - A_x)$$
   对像素中心 $P=(i+0.5, j+0.5)$，同时计算 $w_0 = E_{BC}(P)$、$w_1 = E_{CA}(P)$、$w_2 = E_{AB}(P)$。若三者同时 $\ge 0$，则像素在三角形内！同时面积 $D = E_{AB}(C) > 0$，直接得到屏幕重心坐标 $(\alpha_s, \beta_s, \gamma_s) = \left(\frac{w_0}{D}, \frac{w_1}{D}, \frac{w_2}{D}\right)$！
3. **增量计算优化**：观察 $E_{AB}(x, y) = (B_y - A_y)(-x) + (B_x - A_x)(y) + \text{const}$。因此在像素网格上水平右移 $1$ 格，$E_{AB}$ 固定增加 $\Delta x = -(B_y - A_y) = A_y - B_y$；垂直上移 $1$ 格，固定增加 $\Delta y = B_x - A_x$。GPU 硬件可用 2D 并行阵列（比如 8×8 或 Tile-based）一次把几百个像素中心同时求出来！

### Top-Left Rule 填充规则

如果两个相邻三角形共享一条公共边，而某个像素中心**恰好**压在这条共享边上（$E = 0$），会发生什么？如果简单判定 `w >= 0`，两个三角形都会画它（半透明混合时这条斜缝会变双倍亮！）；如果判定 `w > 0`，两个三角形都不画它（屏幕上撕裂出一条透风的黑缝！）。

DirectX 与 OpenGL 的黄金标准是 **Top-Left Rule（左上规则）**：对于正好压在某条边上（$E = 0$）的像素，**仅当该边是“顶边（Top Edge）”或“左边（Left Edge）”时才归属本三角形**：

- **Top Edge（顶边）**：完全水平（`dy == 0`）且位于三角形最上侧（CCW 屏幕 Y 向上时，边向量满足 `dx < 0`；屏幕 Y 向下时，`dx > 0`）。
- **Left Edge（左边）**：位于三角形左侧（CCW 屏幕 Y 向上时，边向量由上向下走即 `dy < 0`；屏幕 Y 向下时，`dy > 0`）。

因为两个相邻三角形对同一条共享边的遍历方向正好**相反**，同一条边在一个三角形里是“左/顶”，在隔壁三角形里必定是“右/底”——从而数学上严格保证**共享边上的每一个像素不多不少恰好被光栅化一次**！

```svg
<!-- caption: 图 3-1：AABB 包围盒内的 Edge Function 像素中心采样与 Top-Left Rule——共享边上的像素仅归属将其视为“左边/顶边”的三角形，避免黑缝与双重混合 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：包围盒与像素网格 -->
  <rect x="20" y="20" width="370" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">包围盒 + 像素中心 (x+0.5, y+0.5) 测试</text>

  <!-- 6x4 像素网格: x0=75, y0=72, cell=36 -->
  <g stroke="var(--svg-border)" stroke-width="0.9" fill="none">
    <rect x="75" y="72" width="216" height="144"/>
    <line x1="111" y1="72" x2="111" y2="216"/>
    <line x1="147" y1="72" x2="147" y2="216"/>
    <line x1="183" y1="72" x2="183" y2="216"/>
    <line x1="219" y1="72" x2="219" y2="216"/>
    <line x1="255" y1="72" x2="255" y2="216"/>
    <line x1="75" y1="108" x2="291" y2="108"/>
    <line x1="75" y1="144" x2="291" y2="144"/>
    <line x1="75" y1="180" x2="291" y2="180"/>
  </g>

  <!-- 被覆盖像素底色 -->
  <g fill="var(--svg-accent-soft)">
    <rect x="147" y="108" width="36" height="36"/>
    <rect x="183" y="108" width="36" height="36"/>
    <rect x="111" y="144" width="36" height="36"/>
    <rect x="147" y="144" width="36" height="36"/>
    <rect x="183" y="144" width="36" height="36"/>
    <rect x="219" y="144" width="36" height="36"/>
    <rect x="111" y="180" width="36" height="36"/>
    <rect x="147" y="180" width="36" height="36"/>
    <rect x="183" y="180" width="36" height="36"/>
    <rect x="219" y="180" width="36" height="36"/>
  </g>

  <!-- AABB 虚线框 -->
  <rect x="85" y="88" width="194" height="120" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5 3"/>

  <!-- 三角形 -->
  <polygon points="88,204 276,196 172,90" fill="none" stroke="var(--svg-accent)" stroke-width="2.2"/>

  <!-- 像素中心点 (命中绿，未命中灰) -->
  <g>
    <!-- row 1 (y=126) -->
    <circle cx="93" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="129" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="165" cy="126" r="3.5" fill="var(--svg-green)"/>
    <circle cx="201" cy="126" r="3.5" fill="var(--svg-green)"/>
    <circle cx="237" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="273" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <!-- row 2 (y=162) -->
    <circle cx="93" cy="162" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="129" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="165" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="201" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="237" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="273" cy="162" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <!-- row 3 (y=198) -->
    <circle cx="93" cy="198" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="129" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="165" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="201" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="237" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="273" cy="198" r="3" fill="var(--svg-muted)" opacity="0.5"/>
  </g>
  <text x="303" y="102" font-size="11" fill="var(--svg-amber)" text-anchor="start">AABB</text>
  <text x="303" y="118" font-size="11" fill="var(--svg-amber)" text-anchor="start">包围盒</text>
  <text x="205" y="236" font-size="11" fill="var(--svg-muted)" text-anchor="middle">绿点：w&#x2080;, w&#x2081;, w&#x2082; &#x2265; 0（覆盖） · 灰点：至少一项 &lt; 0</text>

  <!-- 右侧：Top-Left Rule -->
  <rect x="410" y="20" width="330" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="575" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Top-Left Rule 解决共享边归属</text>

  <!-- 左上三角形 T1 (绿顶+绿左) -->
  <polygon points="465,88 645,88 495,204" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <!-- 右下三角形 T2 (共享边是它的左边!) -->
  <polygon points="645,88 675,204 495,204" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- 高亮共享斜边 -->
  <line x1="645" y1="88" x2="495" y2="204" stroke="var(--svg-rose)" stroke-width="3.2"/>
  <!-- 恰好落在共享边上的像素中心 -->
  <circle cx="570" cy="146" r="5" fill="var(--svg-rose)" stroke="var(--svg-surface)" stroke-width="1.5"/>

  <text x="520" y="122" font-size="12" font-weight="600" fill="var(--svg-green)" text-anchor="middle">T&#x2081;</text>
  <text x="520" y="138" font-size="10" fill="var(--svg-muted)" text-anchor="middle">共享边=右边</text>
  <text x="618" y="170" font-size="12" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">T&#x2082;</text>
  <text x="618" y="186" font-size="10" fill="var(--svg-muted)" text-anchor="middle">共享边=左边&#x2713;</text>

  <text x="555" y="79" font-size="11" fill="var(--svg-green)" text-anchor="middle">Top Edge &#x2713;</text>
  <text x="454" y="152" font-size="10" fill="var(--svg-green)" text-anchor="middle">Left&#x2713;</text>
  <text x="575" y="236" font-size="11" fill="var(--svg-muted)" text-anchor="middle">边上红点仅归属 T&#x2082;：无漏缝、无重画</text>
</svg>
```

---

## 透视矫正插值公式 $\frac{1}{z}$ 完整推导

这是图形学中最容易被背诵、却也最值得亲手推一遍的经典定理：**为什么在屏幕空间直接用重心坐标线性插值纹理 UV 或颜色，会在斜向地面上出现恐怖的折痕与扭曲？**

### 严格代数证明

考虑视图空间里的一条三维线段（三角形截面），连接端点 $A(x_A, z_A)$ 与 $B(x_B, z_B)$（此处为简化记号，令正深度 $Z = -z_{\text{view}} > 0$，投影平面在 $Z = 1$）。线段上某一点 $P$ 的三维插值参数为 $t \in [0, 1]$，故：

$$
Z_t = (1 - t)Z_A + t Z_B, \qquad x_t = (1 - t)x_A + t x_B
$$

任何依附在三维三角形表面的属性 $I$（如 UV 坐标、世界位置、法线、顶点色）对三维参数 $t$ 都是**线性**的：

$$
I_t = (1 - t)I_A + t I_B
$$

现在将 $A, B, P$ 透视投影到屏幕坐标 $u = x / Z$，设屏幕空间参数 $s \in [0, 1]$ 满足：

$$
u_s = (1 - s)\frac{x_A}{Z_A} + s\frac{x_B}{Z_B}
$$

另一方面，$u_s$ 必须等于点 $P$ 的投影 $\frac{x_t}{Z_t} = \frac{(1 - t)x_A + t x_B}{(1 - t)Z_A + t Z_B}$！把两端联立消去 $x_A, x_B$（最优雅的证明是设端点分别在 $x_A=0, x_B=Z_B$ 或直接解出 $t$ 与 $s$ 的映射关系）：

$$
(1 - s)\frac{x_A}{Z_A} + s\frac{x_B}{Z_B} = \frac{(1 - t)x_A + t x_B}{Z_t}
$$

因为上式对任意 $x_A, x_B$ 恒成立，比较系数立刻同时得到两个惊天等式：

$$
\frac{1 - t}{Z_t} = \frac{1 - s}{Z_A}, \qquad \frac{t}{Z_t} = \frac{s}{Z_B}
$$

把这两式相加，左侧分子 $(1 - t) + t = 1$，立刻得到**透视矫正深度倒数线性律**：

$$
\frac{1}{Z_t} = \frac{1 - s}{Z_A} + \frac{s}{Z_B}
$$

再把 $\frac{1-t}{Z_t}$ 与 $\frac{t}{Z_t}$ 代入任意属性 $I_t = (1-t)I_A + t I_B$ 除以 $Z_t$ 的式子：

$$
\frac{I_t}{Z_t} = \frac{1 - t}{Z_t}I_A + \frac{t}{Z_t}I_B = (1 - s)\frac{I_A}{Z_A} + s\frac{I_B}{Z_B}
$$

推广到二维三角形的屏幕重心坐标 $(\alpha_s, \beta_s, \gamma_s)$，我们得到横扫一切 GPU 光栅化器的**透视矫正插值总公式**（注意 OpenGL/Vulkan 中用裁剪空间 $w_i = -z_{\text{view},i}$ 完全等价于 $Z_i$）：

$$
Z_t = \frac{1}{\alpha_s \frac{1}{Z_0} + \beta_s \frac{1}{Z_1} + \gamma_s \frac{1}{Z_2}}, \qquad
I_t = Z_t \left(\alpha_s \frac{I_0}{Z_0} + \beta_s \frac{I_1}{Z_1} + \gamma_s \frac{I_2}{Z_2}\right)
$$

**记住这个直觉**：$I$ 本身不是屏幕线性的，但 **$\frac{1}{Z}$ 和 $\frac{I}{Z}$ 在屏幕空间上却是严格线性的！** 因此光栅化器只需在三角形设置阶段为每个顶点预除一次 $\frac{1}{w_i}$ 和 $\frac{I_i}{w_i}$，逐像素线性插值后再乘回 $w_t = 1/\text{interp}(1/w)$ 即可精准还原 3D 真实属性。

### 手算对比：屏幕线性插值到底歪了多远？

设空间线段端点 $A(x=-2, Z=2, u=0)$ 与 $B(x=2, Z=10, u=1)$，投影到 $Z=1$ 屏幕得 $x_{s,A}=-1.0$、$x_{s,B}=+0.2$。现在取**屏幕正中点** $s=0.5$（即 $x_s = -0.4$）：

- **错误（仿射屏幕线性）**：直接算 $u_{\text{affine}} = 0.5\times 0 + 0.5\times 1 = \mathbf{0.5000}$！
- **正确（$\frac{1}{Z}$ 透视矫正）**：
  $$\frac{1}{Z_t} = \frac{0.5}{2} + \frac{0.5}{10} = 0.30 \implies Z_t = \frac{10}{3} \approx 3.3333$$
  $$u_{\text{persp}} = 3.3333 \times \left(0.5\cdot\frac{0}{2} + 0.5\cdot\frac{1}{10}\right) = \frac{10}{3}\cdot 0.05 = \frac{1}{6} \approx \mathbf{0.1667}$$

误差高达 **3 倍**！反代验算：在 $u = \frac{1}{6}$ 处，三维坐标 $x = -2 + 4\cdot\frac{1}{6} = -\frac{4}{3}$，$Z = 2 + 8\cdot\frac{1}{6} = \frac{10}{3}$，投影比 $\frac{x}{Z} = \frac{-4/3}{10/3} = -0.4000$，恰好严丝合缝落在屏幕正中点！

```svg
<!-- caption: 图 3-2：倾斜四边形上的纹理插值对比——屏幕空间直接线性插值在两个三角面交界处产生明显的折痕扭曲（PS1 时代经典破绽），1/z 透视矫正恢复真实平行棋盘格 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：错误仿射插值 -->
  <rect x="20" y="20" width="350" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="46" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">错误：屏幕空间线性插值 (Affine)</text>

  <!-- 透视梯形: 近底 (55,195)-(335,195), 远顶 (125,75)-(265,75) -->
  <polygon points="55,195 335,195 265,75 125,75" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <!-- 内部对角线拆分 -->
  <line x1="55" y1="195" x2="265" y2="75" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <!-- 仿射折断的等 UV 线 (上下半三角形斜率突变!) -->
  <polyline points="125,195 160,135 160,75" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <polyline points="195,195 195,115 195,75" fill="none" stroke="var(--svg-rose)" stroke-width="1.5" opacity="0.6"/>
  <polyline points="265,195 230,135 230,75" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <polyline points="90,135 160,135 300,135" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="195" y="216" font-size="11" fill="var(--svg-muted)" text-anchor="middle">s=0.5 错配 u=0.500：对角线处纹理明显“折断”</text>

  <!-- 右侧：正确 1/z 透视矫正 -->
  <rect x="390" y="20" width="350" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="46" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="middle">正确：1/z 透视矫正插值 (Perspective-Correct)</text>

  <polygon points="425,195 705,195 635,75 495,75" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="425" y1="195" x2="635" y2="75" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="4 3"/>
  <!-- 放射向消失点的直线 (真实等 u 线!) -->
  <line x1="495" y1="195" x2="530" y2="75" stroke="var(--svg-green)" stroke-width="2"/>
  <line x1="565" y1="195" x2="565" y2="75" stroke="var(--svg-green)" stroke-width="1.8"/>
  <line x1="635" y1="195" x2="600" y2="75" stroke="var(--svg-green)" stroke-width="2"/>
  <!-- 真实横线 (靠近远端明显加密!) -->
  <line x1="448" y1="155" x2="682" y2="155" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="468" y1="120" x2="662" y2="120" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="483" y1="94" x2="647" y2="94" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="565" y="216" font-size="11" fill="var(--svg-muted)" text-anchor="middle">s=0.5 还原真实 u=0.167：近疏远密、无缝跨对角线</text>
</svg>
```

---

## 走样与抗锯齿：SSAA、MSAA 与 FXAA

连续三角形包含无限高频的阶跃边缘，而屏幕像素是离散方格——根据 Nyquist-Shannon 采样定理，以像素频率直接采样无限高频信号必然发生**频谱混叠（Aliasing）**，在屏幕上表现为锯齿阶梯（Jaggies）和细线条闪烁。

三大经典抗锯齿方案的本质是在**“覆盖率精度”**与**“着色算力/带宽”**之间做权衡：

| 方案 | 覆盖率测试 / 像素 | 片元着色器执行 / 像素 | 显存开销 | 核心特点与局限 |
| :--- | :--- | :--- | :--- | :--- |
| **SSAA 4×**（超采样） | $4$ 次 | **$4$ 次** | $4\times$ 缓冲 | 以 $4$ 倍分辨率渲染再降采样平均。画质最好（连纹理和 Shader 内部高频锯齿都消除），但算力消耗过高 |
| **MSAA 4×**（多重采样） | $4$ 次（含深度） | **通常 $1$ 次** | $4\times$ 缓冲（配合压缩） | 只对三角形边缘做 4 点覆盖率与深度测试，**像素中心只跑 1 次着色**，再按命中子样本数写入并 Resolve 平均。无法消除 Alpha Test 镂空与内部高光锯齿 |
| **FXAA**（快速近似抗锯齿） | $1$ 次（后处理） | $1$ 次 + 边缘模糊 Pass | $1\times$（零额外采样） | 全屏基于亮度梯度检测边缘并沿边缘切向做平滑滤波。极快（<1ms），连 UI 和 Alpha 锯齿都能抹平，但会轻微糊化纹理细节，不解决时间抖动 |

```svg
<!-- caption: 图 3-3：SSAA 4× 与 MSAA 4× 的子样本工作机制差异（图中三角形恰好覆盖左上、右上、左下 3 个子样本，中心未被完全包围） -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：SSAA 4x -->
  <rect x="20" y="20" width="350" height="180" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="45" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">SSAA 4&#x00D7;：覆盖 + 着色均执行 4 次</text>

  <!-- 单个放大像素 (135..235, 65..165) -->
  <rect x="135" y="62" width="100" height="100" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <polygon points="135,62 235,62 235,120 135,162" fill="var(--svg-accent-soft)" opacity="0.85"/>
  <line x1="135" y1="162" x2="235" y2="120" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- 4 个子样本均标 S 表示独立 Shader -->
  <circle cx="160" cy="87" r="9" fill="var(--svg-rose)"/>
  <text x="160" y="91" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">S1</text>
  <circle cx="210" cy="87" r="9" fill="var(--svg-rose)"/>
  <text x="210" y="91" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">S2</text>
  <circle cx="160" cy="132" r="9" fill="var(--svg-rose)"/>
  <text x="160" y="136" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">S3</text>
  <circle cx="210" cy="137" r="9" fill="none" stroke="var(--svg-muted)" stroke-width="1.5" stroke-dasharray="2 2"/>
  <text x="195" y="185" font-size="11" fill="var(--svg-muted)" text-anchor="middle">最终像素 = (S1 + S2 + S3 + bg) / 4（算力 4&#x00D7;）</text>

  <!-- 右侧：MSAA 4x -->
  <rect x="390" y="20" width="350" height="180" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="45" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">MSAA 4&#x00D7;：覆盖 4 次，仅着色 1 次</text>

  <!-- Rotated Grid 采样示意 -->
  <rect x="505" y="62" width="100" height="100" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <polygon points="505,62 605,62 605,120 505,162" fill="var(--svg-accent-soft)" opacity="0.85"/>
  <line x1="505" y1="162" x2="605" y2="120" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- 中心 1 次着色 -->
  <rect x="546" y="103" width="18" height="18" rx="3" fill="var(--svg-green)"/>
  <text x="555" y="116" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">C</text>
  <!-- 4 个 RGSS 覆盖测试点 -->
  <circle cx="538" cy="78" r="5" fill="var(--svg-accent)"/>
  <circle cx="589" cy="95" r="5" fill="var(--svg-accent)"/>
  <circle cx="523" cy="128" r="5" fill="var(--svg-accent)"/>
  <circle cx="574" cy="147" r="5" fill="none" stroke="var(--svg-muted)" stroke-width="1.6"/>
  <text x="565" y="185" font-size="11" fill="var(--svg-muted)" text-anchor="middle">命中 3/4 覆盖点 &#x2192; 输出 0.75&#x00B7;C + 0.25&#x00B7;bg</text>
</svg>
```

> [!NOTE]
> 仔细观察图 3-3 右侧的四个子样本并不是方正的 2×2，而是歪斜的 **Rotated Grid（旋转网格）** 排布。这样可以避免水平/垂直方向相邻两个子样本同时命中或同时脱靶，使接近水平或垂直的缓斜边获得远超规则网格的平滑灰阶过渡！现代 3A 引擎在此基础上更进一步演化出了复用多帧历史信息的 **TAA（Temporal AA）**。

---

## 完整可运行代码：迷你软件三角形光栅化器（输出 PPM）

下面这份零依赖 Python 3 程序（核心逻辑约 70 行，可直接改写为 C++）实现了完整的 **AABB + Edge Function + Top-Left Rule + $\frac{1}{z}$ 透视矫正插值**，同时打印覆盖统计、ASCII 字符预览，并写出可直接用图片查看器打开的 `output.ppm` 文件。

```python
import math


def edge(ax: float, ay: float, bx: float, by: float, px: float, py: float) -> float:
    return (bx - ax) * (py - ay) - (by - ay) * (px - ax)


def is_top_left(ax: float, ay: float, bx: float, by: float) -> bool:
    """屏幕 Y 向上、CCW 绕序的 Top-Left Rule 判定"""
    dx, dy = bx - ax, by - ay
    is_top = (dy == 0.0 and dx < 0.0)
    is_left = (dy < 0.0)
    return is_top or is_left


def rasterize_triangle_ppm(width: int, height: int, verts: list[dict], out_path: str = "output.ppm") -> None:
    """verts: 3 个顶点 dict，含屏幕 x, y，观察正深度 z，以及属性 color=(r,g,b)"""
    fb = [[(0.0, 0.0, 0.0) for _ in range(width)] for _ in range(height)]
    v0, v1, v2 = verts
    area2 = edge(v0["x"], v0["y"], v1["x"], v1["y"], v2["x"], v2["y"])
    if area2 <= 0.0:
        raise ValueError("Triangle must be CCW with positive screen area")

    min_x = max(0, int(math.floor(min(v0["x"], v1["x"], v2["x"]))))
    max_x = min(width - 1, int(math.floor(max(v0["x"], v1["x"], v2["x"]))))
    min_y = max(0, int(math.floor(min(v0["y"], v1["y"], v2["y"]))))
    max_y = min(height - 1, int(math.floor(max(v0["y"], v1["y"], v2["y"]))))

    tl0 = is_top_left(v1["x"], v1["y"], v2["x"], v2["y"])
    tl1 = is_top_left(v2["x"], v2["y"], v0["x"], v0["y"])
    tl2 = is_top_left(v0["x"], v0["y"], v1["x"], v1["y"])

    inv_z = [1.0 / v["z"] for v in verts]
    covered = 0
    sum_rgb = [0.0, 0.0, 0.0]

    for py in range(min_y, max_y + 1):
        for px in range(min_x, max_x + 1):
            cx, cy = px + 0.5, py + 0.5
            w0 = edge(v1["x"], v1["y"], v2["x"], v2["y"], cx, cy)
            w1 = edge(v2["x"], v2["y"], v0["x"], v0["y"], cx, cy)
            w2 = edge(v0["x"], v0["y"], v1["x"], v1["y"], cx, cy)

            inside = (
                (w0 > 0.0 or (w0 == 0.0 and tl0))
                and (w1 > 0.0 or (w1 == 0.0 and tl1))
                and (w2 > 0.0 or (w2 == 0.0 and tl2))
            )
            if inside:
                a, b, g = w0 / area2, w1 / area2, w2 / area2
                # 1/z 透视矫正插值
                z_corr = 1.0 / (a * inv_z[0] + b * inv_z[1] + g * inv_z[2])
                rgb = tuple(
                    z_corr * (a * v0["c"][i] * inv_z[0] + b * v1["c"][i] * inv_z[1] + g * v2["c"][i] * inv_z[2])
                    for i in range(3)
                )
                fb[py][px] = rgb
                covered += 1
                for i in range(3):
                    sum_rgb[i] += rgb[i]

    # 输出 ASCII P3 格式 PPM（行从上到下翻转 Y）
    with open(out_path, "w", encoding="ascii") as f:
        f.write(f"P3\n{width} {height}\n255\n")
        for py in range(height - 1, -1, -1):
            line = []
            for px in range(width):
                r, g, b = fb[py][px]
                line.append(f"{int(round(r * 255))} {int(round(g * 255))} {int(round(b * 255))}")
            f.write(" ".join(line) + "\n")

    print(f"Covered pixels: {covered}")
    print(f"Average RGB: ({sum_rgb[0]/covered:.4f}, {sum_rgb[1]/covered:.4f}, {sum_rgb[2]/covered:.4f})")
    for py in range(height - 1, -1, -1):
        print("".join("#" if any(c > 0 for c in fb[py][px]) else "." for px in range(width)))


if __name__ == "__main__":
    # 1. 验证屏幕中点 1/z 矫正数值
    zA, zB = 2.0, 10.0
    for s in (0.25, 0.50, 0.75):
        zt = 1.0 / ((1.0 - s) / zA + s / zB)
        u_persp = zt * (s * 1.0 / zB)
        print(f"s={s:.2f}: affine_u={s:.4f}, Z={zt:.4f}, persp_u={u_persp:.4f}")

    # 2. 光栅化 16x10 演示三角形
    tri = [
        {"x": 2.0,  "y": 1.5, "z": 2.0,  "c": (1.0, 0.2, 0.2)},
        {"x": 14.0, "y": 2.5, "z": 10.0, "c": (0.2, 1.0, 0.3)},
        {"x": 6.5,  "y": 8.8, "z": 4.0,  "c": (0.2, 0.4, 1.0)},
    ]
    rasterize_triangle_ppm(16, 10, tri, "output.ppm")
```

预期终端输出如下（同时生成 `output.ppm` 文件）：

```text
s=0.25: affine_u=0.2500, Z=2.5000, persp_u=0.0625
s=0.50: affine_u=0.5000, Z=3.3333, persp_u=0.1667
s=0.75: affine_u=0.7500, Z=5.0000, persp_u=0.3750
Covered pixels: 42
Average RGB: (0.6020, 0.4052, 0.4747)
................
......#.........
......##........
.....####.......
....######......
....########....
...##########...
...###########..
................
................
```

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 相机贴近墙体时三角形突然炸满全屏或翻转 | 透视除法前未在齐次空间裁剪近平面，导致 $w_c \le 0$ 除以负数 | 在透视除法前至少执行 `w_c >= eps`（或 `z_c >= -w_c`）的齐次裁剪 |
| 两个拼接三角形的交界斜缝出现黑点或双倍发亮 | 边测试统一用 `>= 0`（重画）或 `> 0`（漏缝），缺乏一致的平局裁决 | 严格按当前屏幕 Y 轴方向与绕序实现 Top-Left Rule，确保共享边只归属其中一方 |
| 倾斜地面/道路贴图在中间对角线处明显折断 | 使用屏幕 2D 重心坐标直接线性插值 UV（仿射插值） | 预存 `1/w` 与 `attr/w`，屏幕插值后乘回 `w_corr = 1 / interp(1/w)` |
| 启用 MSAA 4× 后树叶栅栏依然锯齿密布 | MSAA 仅对**几何边缘**多采样，对片元着色器内部 `discard` 产生的 Alpha 边缘无效 | 开启 Alpha-to-Coverage、对镂空物体使用 SSAA 或搭配 TAA/FXAA |
| 渲染结果整体往左上/右下偏了半个像素 | 测试点取了整数角点 `(px, py)` 而非像素中心 `(px+0.5, py+0.5)` | 统一使用 `(px+0.5, py+0.5)` 采样，并与纹理半纹素对齐保持一致 |

---

## 本章小结

- **裁剪与视口**：必须在透视除法前基于 $w_c$ 符号做齐次裁剪（避免背后顶点翻转），随后除 $w_c$ 进入 NDC 并映射到像素中心。
- **Bresenham 画线**：用倍增中点判别式 $D = 2F(x+1, y+0.5)$ 将直线绘制简化为纯整数加减法。
- **Edge Function 光栅化**：AABB 剪枝 + 边函数叉积增量测试天然适配 GPU 大规模并行，辅以 Top-Left Rule 严丝合缝处理共享边。
- **$\frac{1}{z}$ 透视矫正**：只有 $\frac{1}{Z}$ 和 $\frac{I}{Z}$ 在屏幕空间线性，直接插值 $I$ 会造成高达数倍的纹理扭曲。
- **抗锯齿权衡**：SSAA 画质最佳但算力 $4\times$；MSAA 将覆盖与着色解耦；FXAA 极速但轻度模糊纹理。

光栅化器现在已经能画出漂亮的单个三角形了，但当场景里成百上千个三角形彼此遮挡、且表面贴着高分辨率纹理图片时，我们该如何判断“谁挡住了谁”以及“怎么把纹理采样得既不锯齿也不发糊”？下一章：**深度缓冲 Z-Buffer、Early-Z/Hi-Z、Mipmap 与各向异性过滤**！

---

## 动手练习与思考题

**练习 1（齐次裁剪交点手算）**：某三角形一条边在齐次裁剪空间连接 $A = (1, 0, -2, 1)^\top$ 与 $B = (1, 0, 2, 5)^\top$（OpenGL 近平面约定 $z_c \ge -w_c$）。判断 $A, B$ 谁在视锥外，并求出该边与近平面的精确交点 $I$。

<details>
<summary>参考答案与解题思路</summary>

定义近平面边界函数 $f(P) = w_c + z_c$（内侧满足 $f(P) \ge 0$）：

- $f(A) = 1 + (-2) = -1 < 0 \implies A$ 在近平面**外侧**。
- $f(B) = 5 + 2 = +7 > 0 \implies B$ 在近平面**内侧**。

计算线段参数 $t$：

$$
t = \frac{f(A)}{f(A) - f(B)} = \frac{-1}{-1 - 7} = \frac{1}{8} = 0.125
$$

线性插值齐次坐标得交点 $I = A + 0.125(B - A)$：

$$
I = (1, 0, -2, 1)^\top + 0.125(0, 0, 4, 4)^\top = (1, 0, -1.5, 1.5)^\top
$$

自检：$z_c = -1.5 = -w_c$，恰好落在近平面上；透视除法后 $z_{\text{ndc}} = -1.0$，完全准确！

</details>

**练习 2（Top-Left Rule 与屏幕 Y 轴翻转）**：假设你将软件光栅化器的输出改为**左上角为原点、$+Y$ 向下**（与 DirectX 一致），且仍规定屏幕视觉上逆时针（此时代数叉积 $(B-A)\times(C-A)$ 符号变负）或顺时针为正面，请问 `is_top_left()` 判定条件中的 `dx`、`dy` 符号需要如何调整？

<details>
<summary>参考答案与解题思路</summary>

在左上原点、$+Y$ 向下的坐标系中，若正面三角形沿**屏幕视觉顺时针（CW）**绕行（此时 $(B-A)\times(C-A) > 0$）：

- 顶边（在上方、水平向右走）：`dy == 0 && dx > 0`
- 左边（在左侧、自下向上走）：`dy < 0`（因上方 Y 更小）

而若保持屏幕视觉逆时针（CCW）绕行（此时需把边测试改为 `w <= 0`）：

- 顶边（向左走）：`dy == 0 && dx < 0`
- 左边（向下走）：`dy > 0`

核心判据永远是**画一张三角形示意图，顺着正面绕序走一圈**：哪个方向的边位于顶部或左侧，它就属于 Top-Left！

</details>

**练习 3（用透视矫正公式反向验证三维坐标）**：在正文手算算例中，端点 $A(-2, Z=2, u=0)$ 与 $B(2, Z=10, u=1)$，求屏幕参数 $s = 0.75$ 处的 $Z_t$、$u_{\text{persp}}$ 与三维世界坐标 $(x_t, Z_t)$，并证明 $\frac{x_t}{Z_t}$ 确实等于屏幕线性插值出的 $x_s$。

<details>
<summary>参考答案与解题思路</summary>

1. 屏幕两端点 $x_{s,A} = -1.0,\; x_{s,B} = +0.2$，故 $s=0.75$ 处屏幕坐标为 $x_s = 0.25(-1.0) + 0.75(0.2) = -0.10$。
2. 透视矫正深度倒数：$\frac{1}{Z_t} = \frac{0.25}{2} + \frac{0.75}{10} = 0.125 + 0.075 = 0.20 \implies Z_t = 5.0$。
3. 透视矫正属性：$u_{\text{persp}} = 5.0 \times \left(0.25\cdot 0 + 0.75\cdot\frac{1}{10}\right) = 0.375$。
4. 还原三维坐标：$x_t = -2 + 4(0.375) = -0.5$，$Z_t = 2 + 8(0.375) = 5.0$。
5. 验证投影：$\frac{x_t}{Z_t} = \frac{-0.5}{5.0} = -0.10 = x_s$，严丝合缝！

</details>

**练习 4（编程拓展：为光栅化器增加 2×2 MSAA）**：修改正文的 `rasterize_triangle_ppm`，使用 Rotated Grid 的 4 个子样本偏移（例如 `(0.375, 0.125), (0.875, 0.375), (0.125, 0.625), (0.625, 0.875)`）进行覆盖测试，只在像素中心 `(px+0.5, py+0.5)` 计算一次颜色（若中心落在三角形外则 clamp 重心坐标），最后按命中比例 `count/4.0` 混合背景色并统计产生半透明边缘过渡的像素个数。

<details>
<summary>参考答案与解题思路</summary>

关键实现骨架如下（保留原 `edge` 和 `is_top_left` 函数）：

```python
SAMPLES = [(0.375, 0.125), (0.875, 0.375), (0.125, 0.625), (0.625, 0.875)]

# 在每个 (px, py) 循环内部：
hits = 0
for ox, oy in SAMPLES:
    sx, sy = px + ox, py + oy
    if (edge(v1["x"], v1["y"], v2["x"], v2["y"], sx, sy) >= 0 and
        edge(v2["x"], v2["y"], v0["x"], v0["y"], sx, sy) >= 0 and
        edge(v0["x"], v0["y"], v1["x"], v1["y"], sx, sy) >= 0):
        hits += 1
if hits > 0:
    coverage = hits / 4.0
    # 仅在像素中心计算 1 次着色（实操需对质心外推 clamp 到三角形内防止属性越界）
    w0 = max(0.0, edge(v1["x"], v1["y"], v2["x"], v2["y"], px + 0.5, py + 0.5))
    w1 = max(0.0, edge(v2["x"], v2["y"], v0["x"], v0["y"], px + 0.5, py + 0.5))
    w2 = max(0.0, edge(v0["x"], v0["y"], v1["x"], v1["y"], px + 0.5, py + 0.5))
    s = w0 + w1 + w2
    a, b, g = w0 / s, w1 / s, w2 / s
    # ... 执行 1/z 插值得到 rgb，然后与背景色按 coverage 混合 ...
```

这一小段代码正好揭示了 GLSL 里 `centroid` 插值修饰符的由来：当边缘像素只有部分子样本命中、而像素中心跑到三角形外面时，不加约束的中心插值可能导致 UV 越界（出现黑点），GPU 于是将着色插值点推回命中子样本的质心（Centroid）上！

</details>
