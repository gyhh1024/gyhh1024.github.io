---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 3
series_title: OpenCV
tags: [OpenCV, 仿射变换, 单应性, 双线性插值]
title: OpenCV 03 · 几何变换、单应性与图像重采样
summary: 用程序员视角做几何变换与透视校正：分清 shape/dsize/坐标，写对旋转扩画布和四点单应性，选对插值并排查矩阵方向与黑边，附扶正脚本、排错命令与面试速答。
---

## 本章目标与前置知识

几何变换是视觉工程里“看起来简单、实际最容易翻车”的一类：旋转 90° 后四个角被裁掉，`dsize` 写成 `(H, W)` 得到一张被挤扁的图，把逆矩阵传给 `warpPerspective` 后画面反向扭曲，标签图用双线性插值凭空多出“不存在的类别”。这些问题 OpenCV 通常**不报错**，只是安静地给你一张错图，然后在 OCR、检测或评测指标上暴雷。

本章把几何变换还原成两个程序员能验证的步骤：**坐标映射**（输出像素对应源图哪里）和**重采样**（源坐标是小数时如何取色），再围绕这两步理解仿射、单应性、旋转扩画布和四种插值。

读完本章你应当能独立做到：

- 能分清 `shape=(H,W,C)`、`dsize=(W,H)`、点坐标 `(x,y)`，在 `warpAffine`、`warpPerspective`、`resize` 中不再写反。
- 能写 `rotate_bound` 一类的旋转扩画布函数，解释外接矩形尺寸与中心平移补偿的来源，避免四角被裁。
- 能用 3 点 `getAffineTransform` 或 4 点 `getPerspectiveTransform` 完成校正，知道何时该改用 `findHomography` 的 RANSAC。
- 能根据反向映射与 `WARP_INVERSE_MAP` 排查“旋转方向反了”“画面平移错位”“出现黑边”等问题。
- 能按用途选 `INTER_NEAREST`、`INTER_LINEAR`、`INTER_CUBIC`、`INTER_AREA`，并知道掩膜/标签图为什么必须最近邻。
- 面试能答清仿射与单应性的自由度、最少点数、退化条件、反向映射原因以及插值选型。

**前置知识**：第 01 章图像坐标系与 `ndarray` 索引约定；矩阵乘法、行列式与齐次坐标的概念（会查公式即可，推导可以先跳过）。

## 程序员视角：这章用在哪

扫描类 App 是最直观的场景：手机斜着拍一张发票，纸面在画面里是梯形，四个角由轮廓或手工点选得到，接着用四点单应性把梯形“拉回”成矩形，再做 OCR。证件识别、车牌矫正、试卷/表格扫描、屏幕拍摄去摩尔纹、二维码定位都是同一套流程。没有这一步，后面的字符切分、版面分析全部会歪；而四面八方的黑边、比例不对、文字被切，也几乎都出在四点顺序、`dsize` 和矩阵方向上。

图形与交互方向同样离不开这些：图片编辑器里的旋转、缩放、裁剪，AR/贴纸里把平面图案贴到相机画面，游戏里相机或 UI 的透视变换，自动驾驶/机器人里的俯视变换（BEV，鸟瞰图），地图与遥感影像配准。技术栈上，Python 服务端用 OpenCV，移动端用 OpenCV SDK、Core Image/GPUImage 或原生相机矩阵，Web/游戏用 Canvas、GLSL、Unity/Three.js 的投影矩阵；FFmpeg 也提供旋转、裁剪与透视滤镜。它们背后的数学是一致的：**一个矩阵描述坐标怎么变，一个重采样器决定小数坐标怎么取色**。

不做算法工程师，学这些数学依然有用：不需要手推 DLT 或消失点，但需要知道 3 点定仿射、4 点定单应性、三点共线会退化，这样调参和查错时能判断“是点给错了还是矩阵病态”；也需要知道反向映射，才能解释为什么 OpenCV 不会出现空洞、为什么传逆矩阵要加标志位。面试问到几何变换，高频就是这几道：仿射 vs 单应性、为什么反向映射、插值怎么选、`dsize` 为什么写反。

要点：

- **扫描/OCR**：四点按“左上、右上、右下、左下”顺序；和源图四角一一对应；先检查 `dsize` 是 `(W, H)`，再看扶正结果是否比例正确。
- **图像编辑/AR**：旋转用 `getRotationMatrix2D`（角度制、正角逆时针），扩画布后补中心平移；平面贴合用单应性，注意 `findHomography` 的 RANSAC 剔除误匹配点。
- **标签/掩膜**：`INTER_NEAREST` 是铁律；分割评估、深度类别图误用线性插值会造出非法类别和评估污染。
- **性能**：大比例缩小用 `INTER_AREA`，它按覆盖区域平均、抗混叠；高质量放大用 `INTER_CUBIC`，但注意边缘过冲；`INTER_LINEAR` 是速度/质量的默认平衡。
- **可以先跳过**：齐次坐标推导、3 点/4 点方程展开、消失点代数、面积放大率；先把 API 契约、代码示例和排错流程跑通。

## 几何变换两步框架：坐标映射与重采样

几何变换不改变像素色值，只改变像素位置。一切变换都可拆为两个正交问题：

1. **坐标映射**：输出像素 `(x', y')` 对应输入图像的哪个坐标 `(x, y)`？
2. **重采样（插值）**：算出的源坐标几乎总是小数，如何利用周围离散像素估计该处颜色？

在深入公式前，必须把本章头号静默坑刻在脑海里：

- `img.shape` 顺序是 **(高 H, 宽 W, 通道 C)**；
- `dsize` 与点坐标 `(x, y)` 顺序是 **(宽 W, 高 H)**（即列在前、行在后）；
- 两者顺序恰好相反，写反了 OpenCV **通常不报错**，只静默吐出一张被裁半或挤扁的黑边图。

### 前向映射空洞 vs 反向映射

如果按直觉遍历输入像素“撒”向输出（**前向映射**）：每个源像素算出输出坐标 `q = T(p)`，再把颜色写到 `dst[q]`。这会带来两大致命缺陷：多个源点取整后撞进同一格（**碰撞覆盖**），而某些输出格没有任何源点落入（**空洞黑点**，放大或旋转时尤其触目惊心）。

因此 OpenCV 的 `warpAffine` 与 `warpPerspective` 均采用**反向映射（Inverse Mapping）**：逐个遍历输出像素 `q = (x', y')`，用逆矩阵反算出源坐标 `p = T⁻¹(q)`，再去源图插值取色。每个输出像素恰好被写入一次，天然杜绝空洞。

需特别注意方向：**你传给 `warpAffine` / `warpPerspective` 的矩阵 M 描述的是 `src → dst`**，OpenCV 会在启动时先对 M 求逆一次再逐像素采样；若你手动传入逆矩阵，务必加上位标志 `cv2.WARP_INVERSE_MAP` 跳过内部求逆，否则画面会朝反方向扭曲且不报错。反算源坐标落在图像外时，由 `borderMode` 填充（默认 `BORDER_CONSTANT`、`borderValue=0`，即黑色）。

```python
import cv2
import numpy as np

# 一个最容易写反的例子：dsize 永远是 (width, height)
img = np.zeros((1080, 1920, 3), np.uint8)          # H=1080, W=1920
small = cv2.resize(img, (960, 540))                 # dsize=(W,H)，不是 (540, 960)
print("img:", img.shape, "-> small:", small.shape)  # (1080,1920,3) -> (540,960,3)
```

如果把 `(960, 540)` 写成 `(540, 960)`，`resize` 不报错，只是把图像横向压扁、纵向拉长——这是“宽高比不对”最常见的来源。`warpAffine` 的 `dsize`、`getRotationMatrix2D` 的 `center` 也遵循 `(x, y)` / `(W, H)` 约定。

## 仿射变换与旋转扩画布公式推导

### 齐次坐标与 OpenCV 2×3 矩阵

任何 2×2 线性矩阵都把原点 `(0,0)` 映射到 `(0,0)`，无法表示**平移**。为此给二维点末尾补 `1` 升入齐次坐标，让第三列承载平移量。OpenCV 直接省去恒为 `[0, 0, 1]` 的第三行，只传递 `(2, 3)` 矩阵（若照搬教科书拼 `3×3` 传给 `warpAffine` 会直接断言失败）。

仿射共有 **6 个自由度**，它保持共线性、平行性（矩形一定变成平行四边形）以及同一直线上的线段分割比，面积统一按线性部分行列式的绝对值缩放；但它不保持任意角度或两条不同方向线段的长度比。因为平行性被保持，仿射**永远无法把梯形扶正为矩形**——这就是需要单应性的原因。

### 3 对点解耦求解与手算算例

每对对应点 `(x_i, y_i) → (x'_i, y'_i)` 给出 2 条线性方程；3 对点给出 6 条方程，恰好解出 6 个未知数，而且 x 方向与 y 方向可以**完全解耦**为两个独立的 3×3 方程组。系数矩阵的行列式等于三点构成三角形的两倍有向面积，因此三点不共线（行列式不为 0）时才有唯一解；三点共线时矩阵奇异，`getAffineTransform` 不保证给出可用矩阵。

**手算算例**：给定 `P1(0,0)→Q1(2,1)`，`P2(4,0)→Q2(10,1)`，`P3(0,2)→Q3(2,5)`：

- 由 `P1` 直接得 `t_x = 2, t_y = 1`；
- 由 `P2` 得 `4a11 + 2 = 10 → a11 = 2`，`4a21 + 1 = 1 → a21 = 0`；
- 由 `P3` 得 `2a12 + 2 = 2 → a12 = 0`，`2a22 + 1 = 5 → a22 = 2`。

得到 `M = [[2, 0, 2], [0, 2, 1]]`。校验面积：源三角形面积 4，目标三角形面积 16，比值 `16/4 = 4`，等于线性部分行列式 `|2×2 - 0×0| = 4`。完整方程组与行列式推导放在折叠块里。

### 绕任意点旋转与扩画布外接矩形

因为图像 y 轴向下，屏幕上视觉上的**逆时针旋转 θ**（单位：**度**！）对应的 `getRotationMatrix2D(center, angle, scale)` 是“先把旋转中心平移到原点，旋转并缩放，再平移回去”。设缩放为 s、旋转角为 θ，记 `α = s·cosθ`、`β = s·sinθ`，则旋转后图像的宽高都会变化。

若沿用原画布尺寸 `(w, h)`，旋转后四个角必然越界被裁掉。忽略平移，旋转并缩放后的外接矩形尺寸严格等于：

$$
W' = w\lvert\alpha\rvert + h\lvert\beta\rvert, \qquad H' = w\lvert\beta\rvert + h\lvert\alpha\rvert
$$

纯旋转（s=1）时即 `W' = w|cosθ| + h|sinθ|`、`H' = w|sinθ| + h|cosθ|`。同时，原中心 `(w/2, h/2)` 必须移动到新画布中心 `(W'/2, H'/2)`，因此矩阵第三列要补上平移补偿：

```python
M[0, 2] += (new_w - w) / 2.0
M[1, 2] += (new_h - h) / 2.0
```

**真实尺寸算例**（`w=800, h=600`）：

- 旋转 45°：`W' = H' = 800×0.7071068 + 600×0.7071068 = 989.949 → round 得 990`。切忌用 `int()` 截断成 989（会削掉一列边缘像素）。
- 旋转 90°：`W'=600, H'=800`。原始矩阵 `M = [[0,1,100], [-1,0,700]]`（在 `getRotationMatrix2D` 里已经做了绕中心 `(400,300)` 的平移），再补 `Δx = 300-400 = -100`、`Δy = 400-300 = +100`，得到 `M = [[0,1,0], [-1,0,800]]`。左上角几何外角 `(0.5, 0.5)` 恰好落在新画布最底行 `(0.5, 799.5)`，完整保住四角。

<details>
<summary>数学推导（可选看）：齐次坐标、3 点解耦方程、旋转矩阵与外接矩形</summary>

#### 齐次坐标与仿射矩阵

任意 2×2 线性矩阵都把原点 $(0,0)$ 映射到 $(0,0)$，无法表示平移。为此给二维点末尾补 `1` 升入齐次坐标 $(x, y, 1)^T$，让第三列承载平移量：

$$
\begin{bmatrix} x' \\ y' \\ 1 \end{bmatrix} =
\begin{bmatrix} a_{11} & a_{12} & t_x \\ a_{21} & a_{22} & t_y \\ 0 & 0 & 1 \end{bmatrix}
\begin{bmatrix} x \\ y \\ 1 \end{bmatrix}
$$

第三行恒为 $[0, 0, 1]$，这是仿射变换的定义特征。OpenCV 直接省去这一行，只传递 `(2, 3)` 矩阵；仿射共有 6 个自由度，保持共线性、平行性与同一直线上的线段分割比，面积统一按 $\lvert\det A_{2\times 2}\rvert$ 缩放；但不保持任意角度或两条不同方向线段的长度比。

#### 3 对点的解耦线性方程

每对对应点 $(x_i, y_i) \mapsto (x'_i, y'_i)$ 给出 2 条线性方程，且 $x$ 与 $y$ 方向**完全解耦**为两个独立的 $3\times 3$ 方程组：

$$
\begin{bmatrix} x_1 & y_1 & 1 \\ x_2 & y_2 & 1 \\ x_3 & y_3 & 1 \end{bmatrix}
\begin{bmatrix} a_{11} \\ a_{12} \\ t_x \end{bmatrix} =
\begin{bmatrix} x'_1 \\ x'_2 \\ x'_3 \end{bmatrix}, \qquad
\begin{bmatrix} x_1 & y_1 & 1 \\ x_2 & y_2 & 1 \\ x_3 & y_3 & 1 \end{bmatrix}
\begin{bmatrix} a_{21} \\ a_{22} \\ t_y \end{bmatrix} =
\begin{bmatrix} y'_1 \\ y'_2 \\ y'_3 \end{bmatrix}
$$

系数矩阵的行列式等于三点构成三角形的**两倍有向面积**：

$$
D = (x_2 - x_1)(y_3 - y_1) - (x_3 - x_1)(y_2 - y_1)
$$

因此 $D \neq 0$ 当且仅当三点不共线。手算算例见主流程：$P_1(0,0)\to Q_1(2,1)$，$P_2(4,0)\to Q_2(10,1)$，$P_3(0,2)\to Q_3(2,5)$，解得 $M = \begin{bmatrix}2 & 0 & 2\\ 0 & 2 & 1\end{bmatrix}$。源三角形面积 4，目标三角形面积 16，比值 $16/4 = 4 = \lvert\det([[2,0],[0,2]])\rvert$。

#### 绕任意点旋转

因为图像 $y$ 轴向下，屏幕上视觉上的**逆时针旋转 $\theta$**（单位：**度**！）对应的 `getRotationMatrix2D(center, angle, scale)` 为：

$$
M = T(c_x, c_y)\,R(\theta, s)\,T(-c_x, -c_y) =
\begin{bmatrix} \alpha & \beta & (1-\alpha)c_x - \beta c_y \\ -\beta & \alpha & \beta c_x + (1-\alpha)c_y \end{bmatrix}
$$

其中 $\alpha = s\cos\theta$，$\beta = s\sin\theta$。验证 $\theta = +90^\circ, s=1$：$\alpha=0, \beta=1$，线性部分 $\begin{bmatrix}0 & 1\\ -1 & 0\end{bmatrix}$ 把右向量 $(1,0)$ 映到 $(0,-1)$（向上），确为视觉逆时针！

#### 外接矩形与中心补偿

忽略平移，四个角 $(0,0), (w,0), (0,h), (w,h)$ 经线性部分映射到 $(0,0), (\alpha w, -\beta w), (\beta h, \alpha h), (\alpha w + \beta h, \alpha h - \beta w)$。无论 $\alpha, \beta$ 符号如何，外接矩形跨度严格等于：

$$
W' = w\lvert\alpha\rvert + h\lvert\beta\rvert, \qquad H' = w\lvert\beta\rvert + h\lvert\alpha\rvert
$$

纯旋转（$s=1$）时即 $W' = w\lvert\cos\theta\rvert + h\lvert\sin\theta\rvert$、$H' = w\lvert\sin\theta\rvert + h\lvert\cos\theta\rvert$。同时，原中心 $(w/2, h/2)$ 必须移动到新画布中心 $(W'/2, H'/2)$，故需补偿第三列平移：

$$
M_{0,2} \mathrel{+}= \frac{W' - w}{2}, \qquad M_{1,2} \mathrel{+}= \frac{H' - h}{2}
$$

真实尺寸算例：$w=800, h=600$，$\theta=45^\circ$ 得 $W' = H' = 989.949 \to 990$；$\theta=90^\circ$ 得 $W'=600, H'=800$，平移补偿 $\Delta x = 300-400 = -100$、$\Delta y = 400-300 = +100$，最终 $M = \begin{bmatrix}0 & 1 & 0\\ -1 & 0 & 800\end{bmatrix}$。

</details>

```svg
<!-- caption: 图 3-1：旋转扩画布外接矩形 W'、H' 与中心平移补偿 Δx,Δy，以及前向空洞 vs 反向映射对比 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-g3" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-r3" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="270" rx="8" fill="var(--svg-bg)"/>

  <!-- 左半：旋转扩画布几何 -->
  <rect x="18" y="18" width="356" height="234" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="196" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">旋转扩大画布与中心平移补偿</text>

  <!-- 新外接矩形 W' × H' -->
  <rect x="106" y="58" width="180" height="156" fill="var(--svg-surface-alt)" stroke="var(--svg-green)" stroke-width="1.8" stroke-dasharray="5 3"/>
  <!-- 旋转后的原图 -->
  <g transform="translate(196,136) rotate(-32)">
    <rect x="-72" y="-48" width="144" height="96" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
    <text x="0" y="4" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">w × h（θ=32°）</text>
  </g>
  <!-- 原尺寸虚线框（示意若不扩画布被裁四角） -->
  <rect x="124" y="88" width="144" height="96" fill="none" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="3 3"/>
  <!-- 中心点 -->
  <circle cx="196" cy="136" r="3.5" fill="var(--svg-ink)"/>
  <!-- W' / H' 标注 -->
  <text x="196" y="54" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">W' = w|cosθ| + h|sinθ|</text>
  <text x="97" y="136" text-anchor="end" font-size="10" font-weight="600" fill="var(--svg-green)" transform="rotate(-90 97 136)">H' = w|sinθ| + h|cosθ|</text>
  <!-- 底部说明 -->
  <text x="196" y="230" text-anchor="middle" font-size="11" fill="var(--svg-rose)">红虚线：不扩画布 → 四角裁掉</text>
  <text x="196" y="245" text-anchor="middle" font-size="11" fill="var(--svg-green)">平移补偿：Δx=(W'−w)/2，Δy=(H'−h)/2</text>

  <!-- 右半：前向空洞 vs 反向映射 -->
  <rect x="392" y="18" width="350" height="234" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="567" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">前向映射空洞 vs OpenCV 反向映射</text>

  <!-- 前向 -->
  <rect x="410" y="56" width="314" height="86" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="424" y="75" font-size="11" font-weight="600" fill="var(--svg-rose)">前向映射 q = T(p)（从 src 撒向 dst）</text>
  <!-- 源网格 -->
  <rect x="432" y="84" width="44" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <circle cx="443" cy="95" r="3" fill="var(--svg-ink)"/><circle cx="465" cy="95" r="3" fill="var(--svg-ink)"/>
  <circle cx="443" cy="117" r="3" fill="var(--svg-ink)"/><circle cx="465" cy="117" r="3" fill="var(--svg-ink)"/>
  <line x1="484" y1="106" x2="546" y2="106" stroke="var(--svg-rose)" stroke-width="1.6" marker-end="url(#arr-r3)"/>
  <text x="515" y="99" text-anchor="middle" font-size="10" fill="var(--svg-rose)">T(p)</text>
  <!-- 目标网格（有空洞） -->
  <rect x="556" y="84" width="54" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <circle cx="567" cy="95" r="3.2" fill="var(--svg-ink)"/>
  <circle cx="598" cy="116" r="3.2" fill="var(--svg-ink)"/>
  <rect x="577" y="87" width="12" height="12" fill="none" stroke="var(--svg-rose)" stroke-dasharray="2 2"/>
  <text x="668" y="103" text-anchor="middle" font-size="10" fill="var(--svg-rose)">碰撞重叠</text>
  <text x="668" y="118" text-anchor="middle" font-size="10" fill="var(--svg-rose)">+ 漏填黑洞</text>

  <!-- 反向 -->
  <rect x="410" y="152" width="314" height="86" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="424" y="171" font-size="11" font-weight="600" fill="var(--svg-green)">反向映射 p = T⁻¹(q)（OpenCV 默认）</text>
  <!-- 源网格（小数点） -->
  <rect x="432" y="180" width="44" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <circle cx="443" cy="191" r="2.5" fill="var(--svg-muted)"/><circle cx="465" cy="191" r="2.5" fill="var(--svg-muted)"/>
  <circle cx="443" cy="213" r="2.5" fill="var(--svg-muted)"/><circle cx="465" cy="213" r="2.5" fill="var(--svg-muted)"/>
  <circle cx="452" cy="204" r="3.5" fill="var(--svg-accent)"/>
  <line x1="546" y1="202" x2="484" y2="202" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-g3)"/>
  <text x="515" y="195" text-anchor="middle" font-size="10" fill="var(--svg-accent)">T⁻¹(q)</text>
  <!-- 目标网格（全满） -->
  <rect x="556" y="180" width="54" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <circle cx="567" cy="191" r="3" fill="var(--svg-green)"/><circle cx="583" cy="191" r="3" fill="var(--svg-green)"/><circle cx="599" cy="191" r="3" fill="var(--svg-green)"/>
  <circle cx="567" cy="213" r="3" fill="var(--svg-green)"/><circle cx="583" cy="213" r="3" fill="var(--svg-green)"/><circle cx="599" cy="213" r="3" fill="var(--svg-green)"/>
  <text x="668" y="199" text-anchor="middle" font-size="10" fill="var(--svg-green)">每格恰好写 1 次</text>
  <text x="668" y="214" text-anchor="middle" font-size="10" fill="var(--svg-ink)">小数交由插值</text>
</svg>
```

## 透视单应性（Homography）：8 自由度与 DLT 推导

斜拍文档时，原本平行的纸边会向远处收拢成一个梯形。仿射变换强制平行线保持平行，**永远无法把梯形扶正为矩形**。必须释放第三行，引入允许“近大远小”的 **3×3 单应性矩阵（Homography）**：先用矩阵乘出三个分量 X、Y、S，再除以 S 得到像素坐标 `u = X/S`、`v = Y/S`。

由于矩阵 H 与 `λH`（λ 非零）在除法后完全等价，9 个元素只含 **8 个独立自由度**。通常归一化令 `h33 = 1`（若 `h33 = 0` 则换其他非零项）。几何上，单应性把“无穷远点”拉回有限位置形成**消失点**：方向为 `(dx, dy)` 的平行线原本交于无穷远 `(dx, dy, 0)`，经 H 作用后第三分量变为 `h31·dx + h32·dy`，只要不为 0，除以它就得到一个有限的像素坐标。这也是“近大远小”的代数来源。

### 4 点 DLT 与退化条件

把 `h33 = 1` 代入并交叉相乘，每对对应点给出 2 条关于 8 个未知数的线性方程；四对点正好堆叠成一个 8×8 线性方程组，用高斯消元或 SVD 求解，这种方法叫 **DLT（直接线性变换）**。完整方程与手算见折叠块。

**为什么任意三点不能共线？** 因为单应性保持共线性：若三个源点共线，它们的像必须共线，8 条方程里会出现线性相关，系数矩阵降秩（秩不超过 7）；若源三点共线而目标不共线，方程组直接矛盾。近共线时矩阵条件数爆炸，OpenCV 的 `getPerspectiveTransform` 可能**不报错**却吐出一个把整页拉飞到画布外的病态矩阵。

**可心算的透视与逆映射验算**：取 `S = 0.001x + 1`，则 `x=1000` 的竖线被压到 `u=500`，`y` 从 600 压到 300；水平方向 `(1,0,0)` 的消失点位于 `(1000, 0)`。逆矩阵 `S' = 1 - 0.001x` 又把输出 `(500, 300)` 还原成 `(1000, 600)`，验证了反向映射的正确性。

（注：多于 4 对且含误匹配外点时，应改用 `cv2.findHomography(src, dst, cv2.RANSAC)` 做归一化 DLT 与鲁棒估计，这将在第 06 章展开。）

<details>
<summary>数学推导（可选看）：单应性投影公式、4 点 DLT 方程与消失点</summary>

#### 投影公式与自由度

斜拍文档时，原本平行的纸边会向远处收拢成一个梯形。仿射变换强制平行线保持平行，**永远无法把梯形扶正为矩形**。必须释放第三行，引入允许“近大远小”的 **3×3 单应性矩阵（Homography）**：

$$
\begin{bmatrix} X \\ Y \\ S \end{bmatrix} =
\begin{bmatrix} h_{11} & h_{12} & h_{13} \\ h_{21} & h_{22} & h_{23} \\ h_{31} & h_{32} & h_{33} \end{bmatrix}
\begin{bmatrix} x \\ y \\ 1 \end{bmatrix}, \qquad
u = \frac{X}{S}, \quad v = \frac{Y}{S}
$$

由于 $H$ 与 $\lambda H$（$\lambda \neq 0$）在除法后完全等价，9 个元素只含 **8 个独立自由度**。通常归一化令 $h_{33} = 1$（若 $h_{33}=0$ 则换其他非零项）。

#### 消失点的代数来源

方向向量 $(d_x, d_y)$ 对应的无穷远点是齐次点 $(d_x, d_y, 0)^T$。经 $H$ 作用后，第三分量为 $h_{31}d_x + h_{32}d_y$：仿射中 $h_{31}=h_{32}=0$，无穷远点仍在无穷远；透视中该分量非零，除法将其拉回图像平面上的**有限消失点**！

#### 4 点 DLT 方程

将 $h_{33}=1$ 代入并交叉相乘，得到每对点 $(x,y)\mapsto(u,v)$ 的 2 条线性方程：

$$
\begin{aligned}
x h_{11} + y h_{12} + h_{13} - u x h_{31} - u y h_{32} &= u \\
x h_{21} + y h_{22} + h_{23} - v x h_{31} - v y h_{32} &= v
\end{aligned}
$$

四对对应点堆叠成一个 $8\times 8$ 线性方程组 $A\mathbf{h} = \mathbf{b}$。若三个源点共线，它们的像必须共线，8 条方程里会出现线性相关，系数矩阵降秩（秩 $\le 7$）；若源三点共线而目标不共线，方程组直接矛盾。近共线时矩阵条件数爆炸，`getPerspectiveTransform` 可能不报错却给出病态矩阵。

#### 手算透视与逆映射验算

取 $H = \begin{bmatrix}1 & 0 & 0\\ 0 & 1 & 0\\ 0.001 & 0 & 1\end{bmatrix}$（即分母 $S = 0.001x + 1$），矩形四顶点变换为：

- $(0, 0),\ (0, 600)$：$S = 1 \implies (0, 0),\ (0, 600)$；
- $(1000, 0),\ (1000, 600)$：$S = 2 \implies (500, 0),\ (500, 300)$。

矩形变成了右半边高 300 的梯形，水平方向 $(1,0,0)^T$ 的消失点位于 $(1, 0, 0.001)^T \to (1000, 0)$。而其逆矩阵 $H^{-1} = \begin{bmatrix}1 & 0 & 0\\ 0 & 1 & 0\\ -0.001 & 0 & 1\end{bmatrix}$ 将输出 $(500, 300)$ 反向算回：$S = 1 - 0.5 = 0.5 \implies (500/0.5, 300/0.5) = (1000, 600)$，严丝合缝！

</details>

## 仿射还是单应性：四角算例与选型

取源四边形为单位正方形 `(0,0),(1,0),(1,1),(0,1)`，目标四边形为梯形 `(0,0),(2,0),(3,1),(0,1)`：底边长 2、顶边长 3，左腰竖直、右腰外扩。对照两种变换：

| 对比维度 | 仿射变换（OpenCV 2×3） | 单应性（3×3） |
| --- | --- | --- |
| 自由度与最少点 | 6 个自由度，3 对对应点 | 8 个自由度，4 对对应点（任意三点不共线） |
| 矩阵形式 | `(2, 3)` 矩阵 | `(3, 3)` 矩阵 |
| 平行线 | 严格保持平行 | 一般不再平行，交于消失点 |
| 无穷远线 | 映射到无穷远线 | 可被拉回有限位置 |
| 面积缩放 | 全局常数，等于线性部分行列式绝对值 | 逐点变化，局部放大率随位置改变 |
| 典型 API | `getAffineTransform` + `warpAffine` | `getPerspectiveTransform` / `findHomography` + `warpPerspective` |
| 退化条件 | 三点共线 | 任意三点共线，或四点中有三点重合 |
| 典型任务 | 旋转、缩放、剪切、斜切 | 斜拍文档扶正、AR 平面贴合、视角合成 |

**仿射为什么不够。** 只用 `(0,0)→(0,0)`、`(1,0)→(2,0)`、`(0,1)→(0,1)` 三点求解仿射，得到 `M = [[2,0,0],[0,1,0]]`：它把 `(1,1)` 送到 `(2,1)`，而目标是 `(3,1)`，误差 1 像素。更本质的障碍是：仿射把源正方形的上边 `(0,1)–(1,1)` 映成 `(0,1)–(2,1)`，长度为 2，而目标上边长度为 3；仿射保持平行线段长度比，源正方形两底之比为 1:1、目标梯形为 2:3，因此**不存在任何仿射解**。单应性多出的两个自由度 `h31, h32` 正是用来表达“远处缩得更多”的。

**四点 DLT 手算与面积放大率** 放在折叠块里：它把 `(0,0),(1,0),(1,1),(0,1)` 映射到 `(0,0),(2,0),(3,1),(0,1)`，解出 `H`，并验证局部面积从底边的 1.33 倍变到顶边的 4.5 倍。

**数值稳定性提醒。** 单应性在分母 S 接近 0 时会把点抛向无穷远：上面的 `S = 1 - y/3` 在 `y=3` 附近透视放大急剧上升。四点 DLT 的系数矩阵直接由像素坐标构成，坐标范围在 `[0,1000]` 时，形如 `u·x` 的项可达 10⁶ 而常数项只有 1，列量级悬殊会让条件数变差。工程实现（包括 `findHomography`）通常先做 Hartley 归一化——把点平移到质心、缩放到平均距离为 √2，解线性系统后再反归一化。若四点中有三点接近共线，系数矩阵接近降秩，`getPerspectiveTransform` 不保证抛错，却可能给出量级异常的矩阵；使用前应检查矩阵元素量级与角点覆盖面积，必要时改用带 RANSAC 的 `findHomography`。

<details>
<summary>数学推导（可选看）：四角 DLT 手算、逆矩阵验算与局部面积放大率</summary>

#### 4 点 DLT 手算

令 $h_{33}=1$，未知量按 $(h_{11},h_{12},h_{13},h_{21},h_{22},h_{23},h_{31},h_{32})$ 排列。这里让原点保持不动，方程中不少项为零，便于手算；一般四点会得到一个 $8\times 8$ 线性方程组，用高斯消元或 SVD 求解，步骤相同。代入四条对应点：

- $(0,0)\to(0,0)$：$h_{13}=0$，$h_{23}=0$；
- $(1,0)\to(2,0)$：$h_{11}-2h_{31}=2$，$h_{21}=0$；
- $(0,1)\to(0,1)$：$h_{12}=0$，$h_{22}-h_{32}=1$；
- $(1,1)\to(3,1)$：$h_{11}-3h_{31}-3h_{32}=3$，$h_{22}-h_{31}-h_{32}=1$。

由第二组得 $h_{11}=2+2h_{31}$，代入第四组的 $x$ 方程得 $h_{31}+3h_{32}=-1$；由第三组得 $h_{22}=1+h_{32}$，代入第四组的 $y$ 方程得 $h_{31}=0$。于是 $h_{32}=-1/3$、$h_{11}=2$、$h_{22}=2/3$，其余为 0：

$$
H = \begin{bmatrix}2&0&0\\0&2/3&0\\0&-1/3&1\end{bmatrix}, \qquad
H^{-1} = \begin{bmatrix}1&0&0\\0&3&0\\0&1&2\end{bmatrix}
$$

逐点验算 $(x,y)\mapsto (X/S,\ Y/S)$：$(1,1)$ 得 $(2,\,2/3,\,2/3)\to(3,1)$；$(0,1)$ 得 $(0,\,2/3,\,2/3)\to(0,1)$；$(1,0)$ 得 $(2,0,1)\to(2,0)$；$(0,0)$ 得 $(0,0,1)\to(0,0)$。反向用 $H^{-1}$：目标点 $(3,1)$ 得 $(3,3,3)\to(1,1)$，且 $H H^{-1}=2I$，验证了逆映射。若把 $H$ 整体乘 3，得到整数矩阵 $\begin{bmatrix}6&0&0\\0&2&0\\0&-1&3\end{bmatrix}$，投影结果完全不变——这正是“单应性只确定到非零尺度因子”的具体体现。

#### 局部面积放大率

该单应性的 $\det H=2\times\frac{2}{3}\times 1=\frac{4}{3}$。对任意点，局部面积缩放为：

$$
J(x,y) = \frac{\det H}{S(x,y)^3}, \qquad S(x,y) = -\frac{1}{3}y+1
$$

在 $(0,0)$ 处 $S=1$、$J=4/3$；在 $(1,1)$ 处 $S=2/3$、$J=(4/3)/(8/27)=4.5$。源正方形面积为 1，目标梯形面积为 $\frac{1}{2}(2+3)\times 1=2.5$，恰好是 $J$ 在源区域上的积分——底边只放大 1.33 倍、顶边放大 4.5 倍，这就是“近大远小”的定量含义，也是仿射的常数面积缩放无法表达的。实际工程中四点往往来自角点检测或匹配，含外点时应交给 `findHomography` 的 RANSAC（见第 06 章），而不是直接调用只接受 4 点的 `getPerspectiveTransform`。

</details>

## 图像重采样：四种插值核与二维手算

反向映射算出的源坐标分解为整数角点与小数偏移：`x = x0 + dx`、`y = y0 + dy`，其中 `x0 = floor(x)`、`y0 = floor(y)`，`dx, dy` 在 `[0, 1)` 内。接下来决定 `x0` 周围几个像素、以什么权重参与，就是插值核的选择。

### 最近邻、双线性、双三次与区域平均

1. **最近邻（`INTER_NEAREST`）**：取 `I(round(x), round(y))`。速度最快，放大呈锯齿，**但绝不捏造新像素值**，因此分割掩膜、类别标签图**必须**用最近邻。
2. **双线性（`INTER_LINEAR`，默认）**：在 2×2 邻域内先沿 x 做两次一维线性插值，再沿 y 做一次线性插值，展开即按对角面积加权：
   $$
   I(x,y) = (1-dx)(1-dy)I_{00} + dx(1-dy)I_{10} + (1-dx)dy\,I_{01} + dx\,dy\,I_{11}
   $$
   权重和恒为 1，无过冲伪影，但会轻度软化锐利边缘。
3. **双三次（`INTER_CUBIC`）**：采样 4×4 = 16 个邻点，OpenCV 取三次卷积核参数 `a = -0.75`（常见教材取 `-0.5`）。负瓣能锐化细节，但在陡峭黑白边缘可能产生**过冲振铃**（截断成白边或黑边），计算量约 16 倍于最近邻。
4. **区域平均（`INTER_AREA`）**：把输出像素覆盖的源矩形区域求平均，相当于**自带盒式低通滤波器再降采样**，是大幅缩小、抵抗摩尔纹混叠的首选；但在放大图像时它会退化为近似最近邻。

```svg
<!-- caption: 图 3-2：双线性插值二维单位方格面积加权示意（手算例 dx=0.25, dy=0.75） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="250" rx="8" fill="var(--svg-bg)"/>

  <!-- 左：单位方格面积权重图 -->
  <rect x="20" y="18" width="320" height="214" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="180" y="39" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">单位方格对角面积 = 对应顶点权重</text>

  <!-- 四块矩形：方格左上 (85,62), 边长 180×140; 分割点 x=85+45=130 (dx=0.25), y=62+105=167 (dy=0.75) -->
  <!-- 左上角块：宽 45 高 105，权重给 I11 -->
  <rect x="85" y="62" width="45" height="105" fill="var(--svg-accent-soft)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <!-- 右上角块：宽 135 高 105，权重给 I01（最大！） -->
  <rect x="130" y="62" width="135" height="105" fill="var(--svg-green-soft)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <!-- 左下角块：宽 45 高 35，权重给 I10 -->
  <rect x="85" y="167" width="45" height="35" fill="var(--svg-amber-soft)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <!-- 右下角块：宽 135 高 35，权重给 I00 -->
  <rect x="130" y="167" width="135" height="35" fill="var(--svg-teal-soft)" stroke="var(--svg-border)" stroke-width="1.1"/>

  <!-- 面积文字 -->
  <text x="197" y="112" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">w₀₁ = 0.5625</text>
  <text x="197" y="128" text-anchor="middle" font-size="10" fill="var(--svg-ink)">(1−dx)·dy</text>
  <text x="107" y="118" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">w₁₁</text>
  <text x="107" y="131" text-anchor="middle" font-size="9" fill="var(--svg-ink)">0.1875</text>
  <text x="197" y="188" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-teal)">w₀₀ = 0.1875</text>
  <text x="107" y="188" text-anchor="middle" font-size="9" font-weight="600" fill="var(--svg-amber)">0.0625</text>

  <!-- 四个顶点与目标点 -->
  <circle cx="85" cy="62" r="5" fill="var(--svg-teal)"/>
  <text x="76" y="59" text-anchor="end" font-size="11" font-weight="600" fill="var(--svg-ink)">I₀₀=100</text>
  <circle cx="265" cy="62" r="5" fill="var(--svg-amber)"/>
  <text x="273" y="59" font-size="11" font-weight="600" fill="var(--svg-ink)">I₁₀=150</text>
  <circle cx="85" cy="202" r="5" fill="var(--svg-green)"/>
  <text x="76" y="212" text-anchor="end" font-size="11" font-weight="600" fill="var(--svg-ink)">I₀₁=200</text>
  <circle cx="265" cy="202" r="5" fill="var(--svg-accent)"/>
  <text x="273" y="212" font-size="11" font-weight="600" fill="var(--svg-ink)">I₁₁=250</text>
  <!-- 采样点 P -->
  <circle cx="130" cy="167" r="5.5" fill="var(--svg-rose)" stroke="var(--svg-surface)" stroke-width="1.5"/>
  <text x="130" y="223" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-rose)">P (dx=0.25, dy=0.75)</text>

  <!-- 右：逐步手算分解 -->
  <rect x="358" y="18" width="382" height="214" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="549" y="39" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">双线性插值手算验算（两条等价路径）</text>

  <rect x="378" y="54" width="342" height="72" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="392" y="73" font-size="11" font-weight="600" fill="var(--svg-accent)">路径一：按对角面积权重直接求和</text>
  <text x="392" y="92" font-size="11" fill="var(--svg-ink)">0.1875×100 + 0.0625×150 + 0.5625×200 + 0.1875×250</text>
  <text x="392" y="112" font-size="11" font-weight="600" fill="var(--svg-ink)">= 18.75 + 9.375 + 112.5 + 46.875 = 187.5</text>

  <rect x="378" y="138" width="342" height="78" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="392" y="157" font-size="11" font-weight="600" fill="var(--svg-green)">路径二：可分离（先横向两次，再纵向一次）</text>
  <text x="392" y="176" font-size="11" fill="var(--svg-ink)">R₁ = 0.75×100 + 0.25×150 = 112.5（上边）</text>
  <text x="392" y="193" font-size="11" fill="var(--svg-ink)">R₂ = 0.75×200 + 0.25×250 = 212.5（下边）</text>
  <text x="392" y="209" font-size="11" font-weight="600" fill="var(--svg-ink)">P  = 0.25×112.5 + 0.75×212.5 = 187.5 ✓</text>
</svg>
```

如图 3-2 所示：越靠近哪个顶点，**它对角的矩形面积越大**，权重也就越大！当处于正中心 `dx=dy=0.5` 时，四个权重均为 `0.25`，结果为 `(100+150+200+250)/4 = 175.0`。同时留意像素中心约定：`cv2.resize` 采用 `(x_dst + 0.5)/scale - 0.5` 的半像素对齐映射，使同尺寸缩放严格等于恒等变换，不会整体漂移半个像素。

**手算核对**：邻域 `[[100, 150], [200, 250]]`（左上、右上、左下、右下），取 `dx=0.25, dy=0.75`。水平两次：上边 `0.75×100 + 0.25×150 = 112.5`，下边 `0.75×200 + 0.25×250 = 212.5`；再纵向 `0.25×112.5 + 0.75×212.5 = 187.5`。换成先纵向再横向结果完全一致——双线性核可分离，因此实现中可以先算行再算列，和双线性采样器一样属于“两次一维”的结构。

<details>
<summary>数学推导（可选看）：双线性权重的面积解释、可分离性与插值缺陷</summary>

#### 面积权重从何而来

把 2×2 邻域归一化到单位方格，四个顶点为 $I_{00}, I_{10}, I_{01}, I_{11}$，采样点 $P=(dx, dy)$。点在方格内沿 x 方向按 $dx$ 左右分割，沿 y 方向按 $dy$ 上下分割，形成四块矩形。对角的矩形面积恰好是“离该顶点越远、面积越大”：

- 左上 $I_{00}$ 对面的矩形面积 $(1-dx)(1-dy)$，对应权重 $(1-dx)(1-dy)$；
- 右上 $I_{10}$ 对面的矩形面积 $dx(1-dy)$；
- 左下 $I_{01}$ 对面的矩形面积 $(1-dx)dy$；
- 右下 $I_{11}$ 对面的矩形面积 $dx\,dy$。

四块面积之和为 1，所以权重和为 1，插值不会整体变亮或变暗。代入 $dx=0.25, dy=0.75$：权重分别为 $3/16=0.1875$、$1/16=0.0625$、$9/16=0.5625$、$3/16=0.1875$，与图 3-2 一致。

#### 可分离性

先沿 x 方向做两次一维线性插值：

$$
R_0 = (1-dx)I_{00} + dx I_{10}, \qquad R_1 = (1-dx)I_{01} + dx I_{11}
$$

再沿 y 方向做一次：

$$
P = (1-dy)R_0 + dy R_1 = (1-dx)(1-dy)I_{00} + dx(1-dy)I_{10} + (1-dx)dy I_{01} + dx\,dy I_{11}
$$

先 y 后 x 展开后得到同一式子——实数乘法满足结合律与分配律，两个方向的插值顺序可交换。这也是双线性核为两个一维三角核张量积的直接结果。

#### 各向异性：为什么 INTER_AREA 更抗混叠

双线性插值在缩小时只取 2×2 邻域，相当于用一个很窄的低通核；当缩小倍率较大时，大量高频信息在采样前没有被平均掉，就会折回低频产生摩尔纹。`INTER_AREA` 计算输出像素覆盖的源区域（通常是 $s \times s$ 的块）的均值，等效于先做盒式低通再降采样，所以在大比例缩小时更稳。代价是放大时退化（源区域不足 1 像素），且边缘会略显阶梯。若缩小的倍率不大且更在意速度，`INTER_LINEAR` 仍是默认选择。

</details>

## 完整可运行代码与预期输出

```python
import cv2
import numpy as np


def rotate_bound(img: np.ndarray, angle_deg: float, scale: float = 1.0) -> np.ndarray:
    """绕图像中心逆时针旋转并自动扩大画布，保证四角不被裁切。"""
    h, w = img.shape[:2]
    center = (w / 2.0, h / 2.0)
    M = cv2.getRotationMatrix2D(center, angle_deg, scale)

    abs_cos = abs(M[0, 0])  # |scale * cos(theta)|
    abs_sin = abs(M[0, 1])  # |scale * sin(theta)|
    new_w = int(round(w * abs_cos + h * abs_sin))
    new_h = int(round(w * abs_sin + h * abs_cos))

    # 中心平移补偿：把旧中心映射到新画布中心
    M[0, 2] += new_w / 2.0 - w / 2.0
    M[1, 2] += new_h / 2.0 - h / 2.0
    return cv2.warpAffine(img, M, (new_w, new_h), flags=cv2.INTER_LINEAR)


def bilinear_sample(patch2x2: np.ndarray, dx: float, dy: float) -> float:
    """2×2 邻域双线性插值手算核对函数。"""
    i00, i10 = float(patch2x2[0, 0]), float(patch2x2[0, 1])
    i01, i11 = float(patch2x2[1, 0]), float(patch2x2[1, 1])
    return ((1 - dx) * (1 - dy) * i00 + dx * (1 - dy) * i10
            + (1 - dx) * dy * i01 + dx * dy * i11)


def main() -> None:
    # 1. 构造 600×800 测试图，左上角放置红色矩形便于核对旋转方向
    img = np.full((600, 800, 3), 235, dtype=np.uint8)
    cv2.rectangle(img, (60, 50), (220, 170), (0, 0, 220), -1)

    rot45 = rotate_bound(img, 45)
    rot90 = rotate_bound(img, 90)
    print(f"orig={img.shape}, rot45={rot45.shape}, rot90={rot90.shape}")

    # 验证逆时针 90° 后红色矩形质心移至左下象限 (cx < 300, cy > 400)
    red_mask = (rot90[:, :, 2] > 180) & (rot90[:, :, 0] < 50)
    ys, xs = np.nonzero(red_mask)
    print(f"rot90 red centroid: cx={xs.mean():.1f}, cy={ys.mean():.1f}, px={red_mask.sum()}")

    # 2. 验证 3 点仿射矩阵求解与面积比
    src3 = np.float32([[0, 0], [4, 0], [0, 2]])
    dst3 = np.float32([[2, 1], [10, 1], [2, 5]])
    M_aff = cv2.getAffineTransform(src3, dst3)
    print(f"affine M=\n{np.round(M_aff, 3)}")

    # 3. 验证透视单应性及其反向映射（与 WARP_INVERSE_MAP 等价）
    H = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.001, 0.0, 1.0]])
    pt = H @ np.array([1000.0, 600.0, 1.0])
    print(f"forward (1000,600) -> ({pt[0]/pt[2]:.1f}, {pt[1]/pt[2]:.1f})")

    H_inv = np.linalg.inv(H)
    w1 = cv2.warpPerspective(img, H, (800, 600))
    w2 = cv2.warpPerspective(img, H_inv, (800, 600), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    print(f"warp vs WARP_INVERSE_MAP equal={np.array_equal(w1, w2)}")

    # 4. 验证双线性插值与 INTER_AREA 抑制棋盘格混叠
    patch = np.array([[100, 150], [200, 250]], dtype=np.uint8)
    print(f"bilinear (0.5,0.5)={bilinear_sample(patch, 0.5, 0.5):.1f}, (0.25,0.75)={bilinear_sample(patch, 0.25, 0.75):.1f}")

    checker = np.kron([[0, 255], [255, 0]], np.ones((2, 2), dtype=np.uint8))  # 4×4 棋盘
    # 细密 1px 棋盘缩小一半对比
    fine = np.indices((4, 4)).sum(axis=0) % 2 * 255
    fine = fine.astype(np.uint8)
    nn_small = cv2.resize(fine, (2, 2), interpolation=cv2.INTER_NEAREST)
    area_small = cv2.resize(fine, (2, 2), interpolation=cv2.INTER_AREA)
    print(f"fine 4x4->2x2 NEAREST:\n{nn_small}\nINTER_AREA:\n{area_small}")


if __name__ == "__main__":
    main()
```

预期输出如下：

```text
orig=(600, 800, 3), rot45=(990, 990, 3), rot90=(800, 600, 3)
rot90 red centroid: cx=110.0, cy=660.0, px=19481
affine M=
[[2. 0. 2.]
 [0. 2. 1.]]
forward (1000,600) -> (500.0, 300.0)
warp vs WARP_INVERSE_MAP equal=True
bilinear (0.5,0.5)=175.0, (0.25,0.75)=187.5
fine 4x4->2x2 NEAREST:
[[  0   0]
 [  0   0]]
INTER_AREA:
[[128 128]
 [128 128]]
```

说明：原红色矩形像素数 `(220-60+1)×(170-50+1) = 161×121 = 19,481`；逆时针旋转 90° 后几何中心 `(140, 110)` 映射至 `(110, 800-140) = (110, 660)`，与实测完全吻合。`warp vs WARP_INVERSE_MAP equal=True` 说明：传入正向 H 让 OpenCV 内部求逆，与手动传入 `H_inv` 并加 `WARP_INVERSE_MAP` 完全等价。

## 面试高频与速查

**Q：仿射变换和单应性（透视）有什么区别？分别需要几对点？**
A：仿射是 2×3 矩阵、6 个自由度，需要 3 对不共线对应点，保持平行线、共线性和线段分割比，只能做旋转/缩放/剪切/平移；单应性是 3×3 矩阵、8 个自由度（齐次尺度等价，差一个尺度因子），需要 4 对点且任意三点不共线，允许平行线交于消失点，能处理梯形/近大远小。斜拍文档扶正必须用单应性。

**Q：为什么三点共线时 `getAffineTransform`/`getPerspectiveTransform` 会出问题？OpenCV 会报错吗？**
A：仿射的 3×3 系数矩阵行列式等于三点构成三角形面积的两倍，三点共线时行列式为 0、方程无唯一解；单应性保持共线性，三点共线会让 8×8 系数矩阵降秩。`getPerspectiveTransform` 不保证抛异常，可能返回病态矩阵，把整页拉飞到画布外。工程上应检查角点覆盖面积与矩阵元素量级；点更多或含外点时改用 `findHomography(..., cv2.RANSAC)`。

**Q：OpenCV 的几何变换为什么用反向映射？和 `WARP_INVERSE_MAP` 什么关系？**
A：前向映射把源像素“撒”到输出，多个源点可能撞到同一输出格（覆盖），也会有输出格没人写（空洞）；反向映射逐个输出像素反算源坐标再插值，每个输出像素恰好写一次，无空洞。你传给 `warpAffine`/`warpPerspective` 的 M 是 `src→dst`，OpenCV 内部先求逆；若你手里已经是 `dst→src` 的逆矩阵，必须加 `cv2.WARP_INVERSE_MAP`，否则会被再求逆一次、方向反掉。

**Q：`rotate_bound` 的 `W'`、`H'` 怎么来的？为什么还要补中心平移？**
A：旋转缩放后的外接矩形宽高是 `W' = w|α| + h|β|`、`H' = w|β| + h|α|`，其中 `α = s·cosθ`、`β = s·sinθ`。`getRotationMatrix2D` 是绕原中心旋转，旋转后中心仍在原中心附近，而新画布中心是 `(W'/2, H'/2)`；不补平移就会出现整体偏移，甚至四角被裁。补 `Δx = (W'-w)/2`、`Δy = (H'-h)/2` 后，旧中心正好落在新画布中心。用 `round` 而不是 `int`，否则 45° 的 989.949 会被截成 989 丢一列。

**Q：`cv2.resize(img, (w, h))` 和 `cv2.warpAffine(img, M, (w, h))` 里的 `(w, h)` 到底哪个是宽？**
A：两者都是 `dsize = (width, height)`，而 `img.shape` 是 `(height, width, channels)`。所以从 `img.shape[:2]` 取 `(h, w)` 后，传给 `dsize` 前必须写成 `(w, h)`。写反不会报错，只会得到被横向压扁、纵向拉长的图。

**Q：插值方式怎么选？为什么标签图不能用双线性？**
A：掩膜/标签/类别图必须 `INTER_NEAREST`；普通缩放、旋转、透视默认 `INTER_LINEAR`（速度与观感平衡）；高质量放大用 `INTER_CUBIC`，但高对比边缘可能出现白边/黑边过冲；大比例缩小用 `INTER_AREA` 抗混叠。标签图用双线性时，类别 0 和 2 的边界会被平均成 1，凭空造出不存在的类别；双三次的负瓣还可能产生负值/越界类别。

**Q：透视校正后为什么四周出现黑边或画面被裁？**
A：反算源坐标落到了原图外，默认 `borderMode=BORDER_CONSTANT` 填 0（黑色）。要么目标画布/源四元组没覆盖完整目标区域，要么 `dsize` 太小或四点顺序/坐标不对。可适当扩大 `dsize`、把源四边形选得贴边一点、或换 `BORDER_REPLICATE` 观察（但通常应让目标点覆盖完整纸面）。如果黑边出现在图像内部而不是四周，优先查四点顺序是否自交、矩阵是否病态。

**Q：`getPerspectiveTransform` 和 `findHomography` 怎么选？**
A：已经精确点选/检测到 4 个角点、没有外点时用 `getPerspectiveTransform`（4 点、快、无鲁棒估计）；有更多对应点或存在误匹配时用 `findHomography(src, dst, cv2.RANSAC)`，它会做归一化 DLT + RANSAC 剔除外点。`findHomography` 通常至少需要 4 对点，建议给 10 对以上并检查内点数量。

**Q：双线性插值的权重为什么是 $(1-dx)(1-dy)$ 这类乘积？**
A：把 2×2 邻域看成单位方格，采样点把方格分成四块，顶点对角的矩形面积就是该顶点的权重，四块面积和为 1。先沿 x 插值两次、再沿 y 插值一次，展开后正好是四个乘积项；两个方向可交换。中心点 `dx=dy=0.5` 时四个权重都是 0.25。

**Q：旋转 90°、缩放和平移组合时，矩阵顺序怎么定？**
A：矩阵按“先作用在右边”的约定组合：`M = T(c) · R(θ) · S(s) · T(-c)` 表示先把中心移到原点、旋转缩放、再移回并平移到新中心。`getRotationMatrix2D(center, angle, scale)` 已经帮你算好绕 `center` 的旋转，之后只需在第三列加新画布的中心补偿；“绕左上角旋转”则把 center 设为 `(0,0)`，会得到完全不同的结果。

**一句话记住**：

- 形状三件套：`shape` 是 `(H,W,C)`，`dsize` 和坐标是 `(W,H)`/`(x,y)`，写反不报错只出歪图。
- 仿射 2×3、6 自由度、3 点、保平行；单应性 3×3、8 自由度、4 点、出消失点；三点共线就退化。
- 矩阵写 `src→dst`，OpenCV 内部求逆做反向映射；手里是逆矩阵就加 `WARP_INVERSE_MAP`。
- 旋转扩画布：`W' = w|α|+h|β|`、`H' = w|β|+h|α|`，用 `round`，再补 `(W'-w)/2`、`(H'-h)/2`。
- 插值铁律：标签/掩膜用 `NEAREST`，默认 `LINEAR`，高质量放大 `CUBIC`（防过冲），大比例缩小 `AREA`。

## 常见坑与失效场景

| API 调用 | 输入约束 | 返回值 | 静默坑与修复策略 |
| --- | --- | --- | --- |
| `cv2.getRotationMatrix2D(c, ang, s)` | `c=(x,y)`；`ang` 为**度** | `(2, 3)` `float64` | 把 `ang` 当弧度传 `1.57` 只转 1.57°；`c` 写成 `(y,x)` 绕错中心；正角是屏幕逆时针 |
| `cv2.warpAffine(img, M, dsize)` | `M` 为 `(2,3)`；`dsize=(W,H)` | `(H, W, C)` | `dsize` 写成 `(H,W)` 静默裁剪/黑边；忘加 Δx、Δy 补偿导致画面偏角；越界默认填黑 0 |
| `cv2.getPerspectiveTransform(s, d)` | `s,d` 为 `float32/64` 的 `(4,2)` | `(3, 3)` `float64` | 点序不一致不报错，静默翻转或拉扭；传 `int32` 会断言失败；三点共线病态求解不保证抛错 |
| `cv2.warpPerspective(img, H, dsize)` | `H` 为 `(3,3)`；`dsize=(W,H)` | `(H, W, C)` | 误传 `2×3` 仿射阵报错；忘加 `WARP_INVERSE_MAP` 时传逆矩阵会把图反向扭曲；`dsize` 写反挤扁 |
| `cv2.resize(img, dsize, fx=, fy=)` | `dsize` 与 `fx/fy` 二选一 | 新尺寸数组 | **`fx/fy` 必须写关键字**（第 3 位置参数是 `dst`！）；标签图误用双线性产生非法中间类别值；`dsize` 写反宽高互换 |
| `cv2.flip(img, flipCode)` | `1` 左右 / `0` 上下 / `-1` 双向 | 独立新数组 | 误以为 `1` 是沿 x 轴上下翻转；`flip` 返回拷贝而非切片视图 |
| `cv2.getAffineTransform(src, dst)` | 两参数均为 `(3,2)` 的 `float32/64` | `(2, 3)` `float64` | 传入 `int32`/`float64` 混合或点不足会报错；点共线或顺序错乱导致翻转/拉伸；不要传 3×3 给 `warpAffine` |
| `cv2.warpAffine(..., flags=WARP_INVERSE_MAP)` | 传入矩阵应已是 `dst→src` | 同形状 | 传正向矩阵再加该标志会把画面反向扭曲；`warpPerspective` 同理 |
| `cv2.perspectiveTransform(pts, M)` | 点形状 `(1,N,2)` 或 `(N,1,2)`，`float32/64` | 变换后的点 | 传 `(N,2)` 可能报断言；`M` 不能是 `int`；结果 dtype 跟输入，注意精度 |
| `cv2.INTER_*` 用于标签图 | 类别/掩膜图 | 同形状 | `INTER_LINEAR`/`CUBIC` 会造出不存在类别；`INTER_CUBIC` 还可能有负值/过冲；必须用 `INTER_NEAREST` |
| `findHomography` 的点数 | 至少 4 对，建议更多 | `(3,3)` + 掩膜 | 点少/近共线时结果不稳；未设 `method=cv2.RANSAC` 时外点会污染解；检查 `inliers` 数量与矩阵量级 |

> [!CAUTION]
> 不要把“点对了、图也扶正了”当成结束：还要核对输出尺寸是否符合原始物理比例、四角是否贴边、文字有没有被抗锯齿/插值糊掉。对 OCR 来说，透视校正后适度放大（如 1.5~2 倍 `INTER_CUBIC`）常比原分辨率更容易识别，但放大不能弥补失焦或运动模糊。

### 排错命令与定位步骤

遇到“旋转方向反了、画面偏移、黑边、比例不对”，按“尺寸约定 → 矩阵内容 → 角点映射 → 输出观感”的顺序定位：

```bash
# 1) 环境与尺寸约定：先把 shape 与 dsize 对齐
python -c "import cv2, numpy as np; img=np.zeros((600,800,3), np.uint8); print('shape(H,W,C):', img.shape); out=cv2.resize(img,(400,300)); print('resize dsize=(400,300) -> shape:', out.shape)"
```

预期输出 `shape(H,W,C): (600, 800, 3)` 与 `resize dsize=(400,300) -> shape: (300, 400, 3)`。如果业务里传入的 `dsize` 是从 `img.shape` 直接取的 `(600, 800)`，输出就会是 `(800, 600, 3)`——宽高互换但不报错。

```python
# 2) 打印矩阵与角点：用数值验证“我传的 M 到底把点送到哪”
import cv2
import numpy as np

H = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.001, 0.0, 1.0]], dtype=np.float64)
src = np.array([[0, 0], [400, 0], [400, 300], [0, 300]], dtype=np.float64)
dst = cv2.perspectiveTransform(src.reshape(1, -1, 2), H).reshape(-1, 2)
print("H:\n", np.round(H, 6))
print("src corners ->", src.tolist())
print("dst corners ->", np.round(dst, 2).tolist())
print("H det:", round(float(np.linalg.det(H)), 6), "| H[2,2]:", H[2, 2])
```

对于正向 H，四个源角点应落到目标四边形的合理范围内；若某个点飞到几千、几万像素外，说明 H 病态或点序错了。`H[2,2]` 接近 0（若你归一化时没令 h33=1）也要警惕，投影分量会异常放大。

```python
# 3) 检查扶正/旋转后的黑边与内容覆盖
import cv2
import numpy as np

out = cv2.imread("rectified.png")
if out is None:
    raise SystemExit("读图失败，先确认输出文件已写入")
gray = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
print("shape:", out.shape, "| dtype:", out.dtype, "| black ratio:", round(float((gray == 0).mean()), 4))
print("edge rows black ratio:", round(float((gray[0] == 0).mean()), 3), round(float((gray[-1] == 0).mean()), 3))
print("edge cols black ratio:", round(float((gray[:, 0] == 0).mean()), 3), round(float((gray[:, -1] == 0).mean()), 3))
```

黑边若只出现在最外几行几列，通常是 `dsize` 未覆盖完整目标区域或角点太靠内；若黑色区域呈三角形/斜边，检查四点顺序是否自交（例如把右下和左下写反）；若整幅全黑，先确认 `warpPerspective` 的 `dsize` 合法且 H 不是把点投到图外。

4. **保存对照图**：把原图、`warpAffine`/`warpPerspective` 结果、角点可视化图分别存盘；四个角点用 `cv2.circle` 画在原图上，肉眼确认顺序与位置，比对着日志猜矩阵快得多。
5. **标签图专项检查与日志记录**：对掩膜/标签 resize 后打印 `np.unique(out)`，确认没有出现原图中不存在的中间值；一旦出现（如 0 和 2 之间冒出 1），立即换 `INTER_NEAREST`。同时记录四个角点坐标、`dsize`、`M`/`H`、`flags`、输出 shape；线上出问题时能直接复现矩阵，而不是只看到一张歪图。

### 工程实践建议

- **四点顺序固定为“左上、右上、右下、左下”**：源图与目标图使用同一顺序，写成常量或配置校验；对点做顺序自动排序时，用“x+y 最小/最大、y-x 最小/最大”的思路找四角，但要处理旋转与长宽比极端的情况。
- **优先 `findHomography` + RANSAC**：检测/匹配来的点常含外点，先用 RANSAC 估 H、看内点数与重投影误差，再 `warpPerspective`；只有手工精确点选 4 点时采用 `getPerspectiveTransform`。
- **尺寸按物理比例给**：扶正目标尺寸应取纸面宽高比（可由 A4、证件规格或原图估算），不要直接把斜拍四边形外接框塞给 `dsize`；需要更高 OCR 精度时可适度放大并用 `INTER_CUBIC`，同时输出膨胀系数。
- **旋转用 `rotate_bound` 统一封装**：角度用度、扩画布用 `round`、中心补偿别漏；对 90°/180°/270° 可优先 `cv2.rotate`（无插值、精确、快），一般角度才走 `warpAffine`。
- **缩小先低通**：大比例缩略图用 `INTER_AREA`；若图像先旋转再缩小，顺序与插值会影响锐度，先做几何校正再缩放通常更省算力。
- **保持 ROI 与全图坐标可追溯**：如果为了性能在 ROI 上做变换，把偏移量记录下来，最后映射回全图坐标；否则检测框会整体偏移。
- **测试断言形状、角点与标签唯一值**：对旋转断言 `shape` 与关键点位置；对透视断言四角映射误差、输出尺寸；对标签断言 `unique` 集合不变。

## 实战小任务

### 任务：25 分钟写一个“四点透视扶正”小工具

**目标**：合成一张带文字和中心标记块的“票据”，先用已知透视矩阵把它变成斜拍图，再用四个角点反解单应性把票据扶正；用矩阵往返误差、平坦区取色和保存图片验证结果。

**步骤**：

1. 新建 `perspective_rectify_lab.py`，粘贴下面的代码并运行。
2. 核对输出：`warped` 与 `rectified` 的形状、四个投影角点、中心块与纸面取色、角点往返 `allclose`。
3. 故意把 `dst_corners` 的顺序改成 `[0,1,3,2]`（交换右下与左下）再运行，观察 `rectified` 的形状和取色如何变化，并说明原因。
4. 把 `H` 的 `h31` 从 `0.001` 改成 `0.0`（退化为仿射，此处即恒等变换），看角点与扶正结果有什么变化；再改成 `0.004`，观察斜拍图右侧被压缩得更厉害（400 宽压到约 154），思考若希望斜拍图保留更多右侧内容，目标画布应如何调整。
5. 把 `cv2.INTER_LINEAR` 换成 `cv2.INTER_NEAREST` 做一次扶正，比较文字边缘与 `INTER_CUBIC` 的差异（可另存两张图肉眼对比）。

```python
import cv2
import numpy as np


def main() -> None:
    # 1) 造一张 400x300 的“票据”：浅色底 + 纸边框 + 中心黑块 + 一行文字
    doc = np.full((300, 400, 3), 240, dtype=np.uint8)
    cv2.rectangle(doc, (20, 20), (380, 280), (60, 60, 60), 2)
    cv2.rectangle(doc, (120, 100), (280, 200), (20, 20, 20), -1)
    cv2.putText(doc, "INVOICE 2026", (70, 60), cv2.FONT_HERSHEY_SIMPLEX,
                0.8, (30, 30, 30), 2, cv2.LINE_AA)

    # 2) 已知透视矩阵 H：原图 -> “斜拍”图（S = 1 + 0.001x）
    H = np.array([[1.0, 0.0, 0.0],
                  [0.0, 1.0, 0.0],
                  [0.001, 0.0, 1.0]], dtype=np.float64)
    warped = cv2.warpPerspective(doc, H, (420, 320))
    print("warped:", warped.shape, warped.dtype)

    # 3) 用四个角点求“斜拍图 -> 原图”的单应性，再扶正
    src_corners = np.array([[0, 0], [400, 0], [400, 300], [0, 300]], dtype=np.float64)
    dst_corners = cv2.perspectiveTransform(src_corners.reshape(1, -1, 2), H).reshape(-1, 2)
    print("projective corners:", np.round(dst_corners, 1).tolist())

    H_back = cv2.getPerspectiveTransform(dst_corners, src_corners)
    rectified = cv2.warpPerspective(warped, H_back, (400, 300))
    print("rectified:", rectified.shape, rectified.dtype)

    # 4) 矩阵验证：角点 src -> 斜拍 -> 扶正 应回到原处
    back = cv2.perspectiveTransform(dst_corners.reshape(1, -1, 2), H_back).reshape(-1, 2)
    print("corner roundtrip allclose:", bool(np.allclose(back, src_corners, atol=1e-3)))

    # 5) 平坦区取色：中心黑块应为 [20,20,20]，纸面背景应为 [240,240,240]
    print("center patch:", rectified[150, 200].tolist(), "| paper area:", rectified[260, 40].tolist())

    cv2.imwrite("rectified_invoice.png", rectified)
    print("saved: rectified_invoice.png")


if __name__ == "__main__":
    main()
```

**预期输出**：

```text
warped: (320, 420, 3) uint8
projective corners: [[0.0, 0.0], [285.7, 0.0], [285.7, 214.3], [0.0, 300.0]]
rectified: (300, 400, 3) uint8
corner roundtrip allclose: True
center patch: [20, 20, 20] | paper area: [240, 240, 240]
saved: rectified_invoice.png
```

**验收标准**：

- 脚本从零运行、无需外部素材，`warped`/`rectified` 形状、投影角点、取色与 `allclose` 均符合预期；`rectified_invoice.png` 能打开，文字和中心块位置与原始 `doc` 基本一致。
- 能解释 `projective corners` 中 `(400,0)` 为什么变成 `(285.7,0)`、`(400,300)` 为什么变成 `(285.7,214.3)`（分母 `S = 1 + 0.001x`）。
- 交换右下/左下角点后，能指出输出会出现交叉/镜像或明显变形，并说明四点必须按“左上、右上、右下、左下”一一对应。
- 能解释为什么“正向 warp + 反向 warp”不能保证逐像素完全相等（两次重采样都有插值误差），但平坦区颜色应基本保持；`allclose` 验证的是几何，不是像素。
- 把 `h31` 改成 0 时能说明此时单应性退化为可被仿射表达的变换；改成 0.004 时能解释斜拍图右侧被压缩得更厉害、目标画布可能需要更大。

**可选扩展**：

- 给脚本加 `--image` 参数：用 `cv2.goodFeaturesToTrack` 或手工点选得到四角，按“左上、右上、右下、左下”排序后扶正。
- 用 `findHomography(..., cv2.RANSAC)` 估计 H，故意加入 2 个错误角点，观察内点掩膜与结果差异。
- 对比 `INTER_NEAREST`、`INTER_LINEAR`、`INTER_CUBIC` 对文字识别的影响（可用 OCR 或肉眼），并记录耗时。
- 对同一张图分别用“先旋转再裁剪”和 `rotate_bound` 生成缩略图，检查四角是否被裁。

## 本章小结

- 一切几何变换都是“坐标映射 + 重采样”：`shape` 是 `(H,W,C)`，`dsize` 与点坐标是 `(W,H)`/`(x,y)`；写反不报错，是高频静默坑。
- 仿射是 2×3 矩阵、6 自由度、3 对点，保持平行性；单应性是 3×3 矩阵、8 自由度、4 对点，允许消失点，能扶正梯形；任意三点共线会退化，含外点时用 `findHomography` 的 RANSAC。
- OpenCV 采用反向映射消除空洞；传给 `warp*` 的矩阵是 `src→dst`，手动传逆矩阵时加 `WARP_INVERSE_MAP`。
- 旋转扩画布：`W' = w|α| + h|β|`、`H' = w|β| + h|α|`（`α=s·cosθ`、`β=s·sinθ`），尺寸用 `round`，第三列补 `(W'-w)/2`、`(H'-h)/2`。
- 插值：标签/掩膜必须 `INTER_NEAREST`，默认 `INTER_LINEAR`，高质量放大 `INTER_CUBIC`（防过冲），大比例缩小 `INTER_AREA`（自带低通抗混叠）；双线性权重可按 2×2 方格面积手算，两条路径结果都是 187.5。
- 遇到歪图、黑边、方向反：先查 `dsize` 与点序，再打印矩阵和角点映射，最后看黑边分布与标签唯一值；保存中间图比盯日志快。

**下一章承接**：几何校正解决了“位置对不齐”，但图像里还有噪声与高频纹理。下一章进入滤波与频域：区分互相关与卷积、推导高斯可分离加速、比较中值/双边滤波、建立二维 DFT 频谱直觉，最后用 PSNR 做客观对比。

## 动手练习与思考题

1. **旋转画布与坐标手算**：一张宽 `w=1200`、高 `h=800` 的图像，以中心为轴逆时针旋转 30°、缩放 `scale=0.5`。求扩大后的画布尺寸 `(W', H')`（精确到整数），以及补偿平移后的 `M` 第三列 `(t_x, t_y)`。

<details>
<summary>参考答案与解题思路</summary>

$\alpha = 0.5\cos 30^\circ \approx 0.43301$，$\beta = 0.5\sin 30^\circ = 0.25$。

- $W' = 1200\times 0.43301 + 800\times 0.25 = 519.62 + 200 = 719.62 \xrightarrow{\text{round}} 720$。
- $H' = 1200\times 0.25 + 800\times 0.43301 = 300 + 346.41 = 646.41 \xrightarrow{\text{round}} 646$。
- 原中心 $(c_x, c_y) = (600, 400)$：
  - $t_x^{\text{raw}} = (1 - 0.43301)\times 600 - 0.25\times 400 = 340.19 - 100 = 240.19$
  - $t_y^{\text{raw}} = 0.25\times 600 + (1 - 0.43301)\times 400 = 150 + 226.79 = 376.79$
- 加上新画布中心补偿 $\Delta x = 720/2 - 600 = -240$、$\Delta y = 646/2 - 400 = -77$：
  - $t_x \approx 240.19 - 240 = 0.19$，$t_y \approx 376.79 - 77 = 299.79$。

验算旧中心 $(600, 400)$：$x' = 0.43301\times 600 + 0.25\times 400 + 0.19 \approx 360.0$，$y' = -0.25\times 600 + 0.43301\times 400 + 299.79 \approx 323.0$，正好是新画布 $(720, 646)$ 的正中心！代码里用 `round` 得 720 与 646，再用 `(new_w - w)/2`、`(new_h - h)/2` 补偿即可。

</details>

2. **DLT 与消失点推导**：给定单应性矩阵 $H = \begin{bmatrix}2 & 0 & 10\\ 0 & 1 & 20\\ 0.002 & 0.001 & 1\end{bmatrix}$，求原图中所有竖直平行线（方向 `(0,1)`）经变换后的消失点像素坐标。若把 `h31`、`h32` 都改为 0，消失点去向何处？

<details>
<summary>参考答案与解题思路</summary>

竖直平行线共享无穷远点 $\mathbf{p}_\infty = (0, 1, 0)^T$。左乘 $H$：

$$
H\mathbf{p}_\infty = \begin{bmatrix}0 \\ 1 \\ 0.001\end{bmatrix} \implies (u, v) = \left(\frac{0}{0.001},\, \frac{1}{0.001}\right) = (0,\, 1000)
$$

所有竖直线变换后将相交于 $(0, 1000)$。若将 $h_{31} = h_{32} = 0$（退化为仿射），则 $H\mathbf{p}_\infty = (0, 1, 0)^T$，第三分量为 0，点仍留在无穷远处——平行线保持严格平行。注意方向 `(0,1)` 的无穷远点第三分量由 $h_{32}=0.001$ 决定；若只把 $h_{31}$ 置 0 而保留 $h_{32}$，消失点仍在 $(0, 1000)$。

</details>

3. **插值缺陷分析**：在语义分割任务中，一张 `uint8` 类别标签图只包含 `{0: 背景, 1: 道路, 2: 汽车}`。如果将其尺寸缩小一半时错误使用 `INTER_LINEAR` 或 `INTER_CUBIC`，会出现什么灾难性后果？如何修正？

<details>
<summary>参考答案与解题思路</summary>

在背景（`0`）与汽车（`2`）交界处，双线性插值会算出 `(0+2)/2 = 1`——**凭空捏造出一个根本不存在的“道路”类别边界**！双三次插值甚至可能因负瓣过冲产出 `-1`（`uint8` 截断为 `0`）或 `3`（未知非法标签），直接污染后续 IoU 评估或训练损失计算。若在训练前对标签做缩放，错误类别会永久进入数据集。

必须显式传入 `interpolation=cv2.INTER_NEAREST`。另外要注意：`cv2.resize` 的第 2 个位置参数是 `dsize`，`fx/fy` 必须写关键字；缩小标签时 `dsize` 用 `(W//2, H//2)`，并断言 `set(np.unique(out)) <= {0, 1, 2}`。

</details>

4. **双线性边界推导**：设 2×2 邻域为 `[[10, 50], [30, 90]]`，请用先纵向再横向的顺序计算 `dx=0.6, dy=0.2` 处的插值结果，并证明它与先横向再纵向完全一致。

<details>
<summary>参考答案与解题思路</summary>

- **先纵向再横向**：
  - 左列：$C_0 = (1-0.2)\times 10 + 0.2\times 30 = 8 + 6 = 14$
  - 右列：$C_1 = (1-0.2)\times 50 + 0.2\times 90 = 40 + 18 = 58$
  - 横向：$P = (1-0.6)\times 14 + 0.6\times 58 = 5.6 + 34.8 = \mathbf{40.4}$
- **先横向再纵向**：
  - 上行：$R_0 = 0.4\times 10 + 0.6\times 50 = 34$
  - 下行：$R_1 = 0.4\times 30 + 0.6\times 90 = 66$
  - 纵向：$P = 0.8\times 34 + 0.2\times 66 = 27.2 + 13.2 = \mathbf{40.4}$

一般地，展开两边均得到 $\sum_{a,b\in\{0,1\}} w_x(a) w_y(b) I_{ab}$，由于实数乘法满足结合律与分配律，两个方向的插值顺序完全可交换（双线性核本身就是两个 1D 三角核的张量积）。也可直接按面积权重核对：$(1-0.6)(1-0.2)\times10 + 0.6(1-0.2)\times50 + (1-0.6)0.2\times30 + 0.6\times0.2\times90 = 3.2 + 24 + 2.4 + 10.8 = 40.4$。

</details>
