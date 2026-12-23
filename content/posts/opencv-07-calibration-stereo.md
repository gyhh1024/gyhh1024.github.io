---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 7
series_title: OpenCV
tags: [OpenCV, 图像处理, 计算机视觉]
title: OpenCV 07 · 相机标定、对极几何与双目深度
summary: 由针孔模型推导 K[R|t] 与径向切向畸变多项式，讲透张正友棋盘格标定、本质/基础矩阵与极线约束，并用视差公式 Z=fB/d 做误差分析。
---

## 本章目标与前置知识

前六章处理的都是已经落在像素网格上的二维数组：滤波、阈值、形态学与轮廓都默认“像素坐标就是全部信息”。但相机不是扫描仪：它把三维世界沿视线压到二维平面上，镜头还会把直线掰弯。要把像素坐标升级为可测量的三维几何，必须先回答三个问题：一个像素对应哪条视线？两颗镜头之间是什么关系？同一物点在左右图中差了多少像素？它们分别对应**相机标定**、**对极几何**与**双目匹配**，也是本章的主线。

阅读完本章后，你应当能够：

- 写出世界→相机→归一化→像素的四步投影链 $s\mathbf{p}=K[R\mid t]\mathbf{P}_w$，并用传感器尺寸与像素数手算 $f_x$。
- 解释径向与切向畸变多项式的物理来源，按 OpenCV 的 $(k_1,k_2,p_1,p_2,k_3)$ 顺序手算畸变后的像素坐标。
- 从平面单应性推出张正友标定的两条正交约束 $h_1^T B h_2=0$ 与 $h_1^T B h_1=h_2^T B h_2$，理解闭合解与非线性细化的分工。
- 推导 $E=[t]_\times R$ 与 $F=K_2^{-T}EK_1^{-1}$，手算极线方程、点线距离并解释退化构型。
- 用归一化八点法估计 $F$，正确使用 `findEssentialMat`、`recoverPose` 与 RANSAC 掩膜。
- 推导 $Z=fB/d$ 并把视差误差传播成深度误差，独立完成 SGBM 匹配与视差到深度的换算。

**前置知识**：第 03 章的单应性、DLT 与齐次坐标；线性代数中的矩阵乘法、SVD 与最小二乘；第 04 章的插值/重采样直觉。本章接口在 OpenCV 4.x/5.x 上基本一致；`CascadeClassifier`、`HoughLinesP` 等版本破坏性差异见第 08 章。

## 针孔相机模型：四步链与 $K[R|t]$

针孔相机只保留一个理想化假设：所有光线都穿过同一点（光心），并落在光心后方距离为焦距的平面上。真实镜头复杂得多，但只要畸变被单独建模并校正，剩下的投影关系就完全由这个模型描述。把一次成像拆成四步，每一步只做一件事，矩阵形式自然浮现。

```svg
<!-- caption: 图 7-1：针孔相机四步链——世界→相机→归一化→像素，以及 K[R|t] 连乘与畸变插入位置 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-7a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">针孔相机四步链：世界 → 相机 → 归一化 → 像素</text>

  <rect x="18" y="46" width="178" height="160" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="107" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">① 世界坐标</text>
  <text x="107" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">P_w = (X_w, Y_w, Z_w, 1)ᵀ</text>
  <text x="107" y="118" text-anchor="middle" font-size="10" fill="var(--svg-muted)">场景 / 标定板坐标系</text>
  <text x="107" y="138" text-anchor="middle" font-size="10" fill="var(--svg-muted)">单位：m 或 mm</text>
  <text x="107" y="168" text-anchor="middle" font-size="10" fill="var(--svg-ink)">3D 坐标已知</text>
  <text x="107" y="188" text-anchor="middle" font-size="10" fill="var(--svg-muted)">例如棋盘格角点</text>

  <rect x="208" y="46" width="178" height="160" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="297" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">② 相机坐标</text>
  <text x="297" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">X_c = R·P_w + t</text>
  <text x="297" y="118" text-anchor="middle" font-size="10" fill="var(--svg-ink)">[R|t]：3×4 外参</text>
  <text x="297" y="138" text-anchor="middle" font-size="10" fill="var(--svg-muted)">R 为旋转，det R = 1</text>
  <text x="297" y="168" text-anchor="middle" font-size="10" fill="var(--svg-muted)">相机中心</text>
  <text x="297" y="188" text-anchor="middle" font-size="10" fill="var(--svg-ink)">C = −Rᵀt</text>

  <rect x="398" y="46" width="178" height="160" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="487" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">③ 归一化平面</text>
  <text x="487" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">x = X_c / Z_c</text>
  <text x="487" y="118" text-anchor="middle" font-size="10" fill="var(--svg-ink)">y = Y_c / Z_c</text>
  <text x="487" y="142" text-anchor="middle" font-size="10" fill="var(--svg-muted)">要求 Z_c &gt; 0</text>
  <text x="487" y="168" text-anchor="middle" font-size="10" fill="var(--svg-muted)">透视除法</text>
  <text x="487" y="188" text-anchor="middle" font-size="10" fill="var(--svg-ink)">无量纲，只保留方向</text>

  <rect x="588" y="46" width="178" height="160" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="677" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">④ 像素坐标</text>
  <text x="677" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">u = f_x·x_d + c_x</text>
  <text x="677" y="118" text-anchor="middle" font-size="10" fill="var(--svg-ink)">v = f_y·y_d + c_y</text>
  <text x="677" y="142" text-anchor="middle" font-size="10" fill="var(--svg-muted)">f_x, f_y：像素焦距</text>
  <text x="677" y="168" text-anchor="middle" font-size="10" fill="var(--svg-muted)">c_x, c_y：主点</text>
  <text x="677" y="188" text-anchor="middle" font-size="10" fill="var(--svg-muted)">K：3×3 内参</text>

  <line x1="198" y1="128" x2="207" y2="128" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-7a)"/>
  <line x1="388" y1="128" x2="397" y2="128" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-7a)"/>
  <line x1="578" y1="128" x2="587" y2="128" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-7a)"/>

  <rect x="18" y="216" width="382" height="76" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="32" y="235" font-size="11" font-weight="600" fill="var(--svg-rose)">③ → ④ 之间：先畸变，再乘 K</text>
  <text x="32" y="252" font-size="10" fill="var(--svg-ink)">径向：x_r = x(1 + k₁r² + k₂r⁴ + k₃r⁶)，y_r 同理</text>
  <text x="32" y="269" font-size="10" fill="var(--svg-ink)">切向：x_d = x_r + 2p₁xy + p₂(r² + 2x²)</text>
  <text x="32" y="285" font-size="10" fill="var(--svg-ink)">y_d = y_r + p₁(r² + 2y²) + 2p₂xy，r² = x² + y²</text>

  <rect x="410" y="216" width="372" height="76" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="424" y="235" font-size="11" font-weight="600" fill="var(--svg-green)">内参 K 与整条投影链</text>
  <text x="424" y="253" font-size="10" fill="var(--svg-ink)">s·[u v 1]ᵀ = K [R|t] [X_w Y_w Z_w 1]ᵀ</text>
  <text x="424" y="270" font-size="10" fill="var(--svg-ink)">K = [[f_x, 0, c_x], [0, f_y, c_y], [0, 0, 1]]</text>
  <text x="424" y="286" font-size="10" fill="var(--svg-muted)">K（3×3）× [R|t]（3×4）= 3×4 投影矩阵</text>

  <rect x="18" y="300" width="764" height="46" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <text x="32" y="319" font-size="10" fill="var(--svg-ink)">手算：P_w = (0,0,400) mm，相机位于 (100,0,0) ⇒ t = (−100,0,0)，X_c = (−100,0,400)</text>
  <text x="32" y="336" font-size="10" fill="var(--svg-ink)">⇒ 归一化 (−0.25, 0) ⇒ 像素 (120, 240)；相机右移 100 mm，像点左移 f·ΔX/Z = 200 px</text>
</svg>
```

### 世界→相机→归一化（①→③）

外参由一个旋转矩阵 $R\in SO(3)$ 和一个平移向量 $\mathbf{t}$ 组成。若世界点用齐次坐标 $\mathbf{P}_w=(X_w,Y_w,Z_w,1)^T$ 表示，则相机坐标系下的坐标为：

$$
\mathbf{X}_c = R\mathbf{X}_w + \mathbf{t}, \qquad
\begin{bmatrix}X_c\\Y_c\\Z_c\end{bmatrix}
=
\begin{bmatrix}r_{11}&r_{12}&r_{13}\\r_{21}&r_{22}&r_{23}\\r_{31}&r_{32}&r_{33}\end{bmatrix}
\begin{bmatrix}X_w\\Y_w\\Z_w\end{bmatrix}
+
\begin{bmatrix}t_x\\t_y\\t_z\end{bmatrix}
$$

这里的 $\mathbf{t}$ 是**世界原点在相机坐标系中的位置**。相机光心 $C$ 满足 $R C+\mathbf{t}=0$，故 $C=-R^T\mathbf{t}$；也可写成 $\mathbf{X}_c=R(\mathbf{X}_w-C)$。旋转 3 个自由度、平移 3 个自由度，合起来是 6 自由度。若 $Z_c\le 0$，必须剔除。

透视除法是**第二步**：把所有光线与平面 $Z_c=1$ 求交，

$$
x=\frac{X_c}{Z_c},\qquad y=\frac{Y_c}{Z_c}
$$

$(x,y)$ 称为归一化坐标，或成像平面上的连续坐标。它只保留“光线方向”，与深度无关：$2X_c,2Y_c,2Z_c$ 与 $X_c,Y_c,Z_c$ 得到同一个 $(x,y)$。这正是单目相机丢失深度的根源，也解释了为什么一个像素不能唯一确定一个三维点，只能确定一条射线。

### 归一化→像素（③→④）

传感器把归一化坐标按像素尺寸离散化。设 $x$ 方向焦距为 $f_x$（单位：像素），$y$ 方向为 $f_y$，主点（光轴与图像平面的交点）为 $(c_x,c_y)$，则：

$$
u=f_x x+c_x,\qquad v=f_y y+c_y,\qquad
K=\begin{bmatrix}f_x&0&c_x\\0&f_y&c_y\\0&0&1\end{bmatrix}
$$

$f_x,f_y$ 之所以是像素而不是毫米，是因为它们已经把“物理焦距 ÷ 像元尺寸”吸收进去了：

$$
f_x=\frac{f_{\text{mm}}}{s_x},\qquad s_x=\frac{\text{sensor width}}{\text{image width}}
$$

**手算**：全画幅传感器宽 36 mm，图像宽 1920 px，则像元尺寸 $s_x=36/1920=0.01875$ mm/px。装 24 mm 镜头时，$f_x=24/0.01875=1280$ px。若把图像缩小到 960 px 宽，$f_x$ 必须同步变成 640；**内参永远与分辨率绑定**，这是工程上最常见的错配之一。多数相机 $f_x\approx f_y$，$c_x\approx W/2$、$c_y\approx H/2$；OpenCV 的标定模型把倾斜因子（skew）固定为 0，只估计这 4 个内参。

### 四步合并：$K[R|t]$ 与手算投影

把两步合起来，就得到 OpenCV 文档中的核心等式：

$$
s\begin{bmatrix}u\\v\\1\end{bmatrix}
=
\begin{bmatrix}f_x&0&c_x\\0&f_y&c_y\\0&0&1\end{bmatrix}
\begin{bmatrix}r_{11}&r_{12}&r_{13}&t_x\\r_{21}&r_{22}&r_{23}&t_y\\r_{31}&r_{32}&r_{33}&t_z\end{bmatrix}
\begin{bmatrix}X_w\\Y_w\\Z_w\\1\end{bmatrix}
$$

左侧的 $s$ 就是 $Z_c$。把 $K$ 与 $[R\mid t]$ 乘在一起得到 $3\times4$ 投影矩阵，共 11 个自由度：6 个外参、4 个内参、1 个整体尺度。

**手算**：设 $K=\begin{bmatrix}800&0&320\\0&800&240\\0&0&1\end{bmatrix}$，相机光心在 $(100,0,0)$ mm，朝向不变，于是 $R=I$、$\mathbf{t}=(-100,0,0)$ mm。世界点 $P_w=(0,0,400)$ mm：

- 相机坐标：$X_c=(-100,0,400)$；
- 归一化：$(-0.25,0)$；
- 像素：$u=800\times(-0.25)+320=120$，$v=800\times0+240=240$。

相机右移 100 mm，像点从主点 $(320,240)$ 左移到 $(120,240)$，移动量恰好是 $f_x\Delta X/Z=800\times100/400=200$ px。这个“横向位移与深度成反比”的关系，正是下一章相位视差、本章双目视差的共同源头。

## 镜头畸变：径向与切向多项式

针孔模型预测直线仍然是直线，但真实广角镜头的边角会把直线掰弯：这是**径向畸变**；镜头组与传感器不完全平行时，还会出现**切向畸变**。OpenCV 在归一化坐标上建模，先畸变、再乘 $K$：

$$
r^2=x^2+y^2
$$

$$
x_r=x\left(1+k_1r^2+k_2r^4+k_3r^6\right),\qquad
y_r=y\left(1+k_1r^2+k_2r^4+k_3r^6\right)
$$

$$
x_d=x_r+2p_1xy+p_2\left(r^2+2x^2\right),\qquad
y_d=y_r+p_1\left(r^2+2y^2\right)+2p_2xy
$$

其中 $(x_d,y_d)$ 是畸变后的归一化坐标，最终像素为 $u=f_xx_d+c_x$、$v=f_yy_d+c_y$。物理直觉是：

- **$k_1<0$**：离中心越远，放大率越小，直线向外鼓成“桶形（barrel）”；广角镜头常见。
- **$k_1>0$**：离中心越远，放大率越大，直线向内收成“枕形（pincushion）”；长焦镜头偶见。
- **$p_1,p_2$**：由装配偏心引起，表现为图像沿某个方向轻微“歪斜”，量级通常只有几个像素。

OpenCV 的 `distCoeffs` 顺序是 $(k_1,k_2,p_1,p_2,k_3)$。如果只传 4 个元素，就表示 $k_3=0$；更高阶的模型还可以包含 $(k_4,k_5,k_6)$ 有理项、薄棱镜项 $(s_1,\dots,s_4)$ 与传感器倾斜 $(\tau_x,\tau_y)$，按 4、5、8、12、14 个元素区分。日常标定用 5 参数已经足够，**千万不要把 $(k_1,k_2,k_3,p_1,p_2)$ 当顺序**。

**手算**：取归一化角点 $(0.8,0.6)$，$r^2=1$，$k_1=-0.28$、$k_2=0.08$、$k_3=0$、$p_1=0.002$、$p_2=-0.001$，$f_x=f_y=800$，主点 $(320,240)$。

- 径向因子：$1-0.28+0.08=0.80$，故 $x_r=0.64$、$y_r=0.48$。
- 切向项：$2p_1xy=2\times0.002\times0.8\times0.6=0.00192$，$p_2(r^2+2x^2)=-0.001\times(1+1.28)=-0.00228$，合计 $\Delta x=-0.00036$。
- 同理 $\Delta y=0.002\times(1+0.72)+2\times(-0.001)\times0.48=0.00344-0.00096=0.00248$。
- 畸变坐标：$(0.63964,0.48248)$；像素约 $(831.7,626.0)$。

不做畸变时该角点应落在 $(960,720)$，负 $k_1$ 把它向中心拉回，$x$ 方向约 128 px、$y$ 方向约 94 px，切向项只贡献不到 2 px。广角图去畸变后四角会“展开”出黑边：`cv2.undistort` 用迭代法反解，`cv2.getOptimalNewCameraMatrix` 的 `alpha` 控制保留多少黑边（0 裁剪、1 保留黑边）；工程上常用 `initUndistortRectifyMap` + `remap` 预计算映射表。

## 张正友棋盘格标定：单应性约束解内参

标定的目标是求 $K$ 与畸变系数。张正友方法只需一块已知尺寸的平面棋盘格：令 $Z_w=0$，用 `findChessboardCorners` 找内角点，把“三维标定”降成“平面单应性”问题。

```svg
<!-- caption: 图 7-2：张正友标定闭环——平面单应性给出两条正交约束，多视图求解 B 再分解出 K -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">张正友标定：平面单应性 → 正交约束 → 内参 K</text>

  <rect x="18" y="46" width="214" height="238" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="125" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">① 棋盘格平面 Z_w = 0</text>
  <polygon points="48,96 190,76 206,214 64,232" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <line x1="48" y1="96" x2="64" y2="232" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="76.4" y1="92" x2="92.4" y2="228.4" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="104.8" y1="88" x2="120.8" y2="224.8" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="133.2" y1="84" x2="149.2" y2="221.2" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="161.6" y1="80" x2="177.6" y2="217.6" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="190" y1="76" x2="206" y2="214" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="48" y1="96" x2="190" y2="76" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="52" y1="130" x2="194" y2="110.5" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="56" y1="164" x2="198" y2="145" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="60" y1="198" x2="202" y2="179.5" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="64" y1="232" x2="206" y2="214" stroke="var(--svg-border)" stroke-width="1"/>
  <circle cx="76.4" cy="92" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="133.2" cy="84" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="92.4" cy="228.4" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="149.2" cy="221.2" r="2.6" fill="var(--svg-rose)"/>
  <text x="125" y="252" text-anchor="middle" font-size="10" fill="var(--svg-muted)">世界点 (X, Y, 0) 已知，方格边长已知</text>
  <text x="125" y="270" text-anchor="middle" font-size="10" fill="var(--svg-ink)">每个视角估计一个 H：平面 → 像素</text>

  <rect x="246" y="46" width="280" height="238" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="386" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">② 旋转正交性 → 两个约束</text>
  <text x="262" y="94" font-size="10" fill="var(--svg-ink)">H = [h₁ h₂ h₃] = λ·K·[r₁ r₂ t]</text>
  <text x="262" y="116" font-size="10" fill="var(--svg-ink)">r₁ = K⁻¹h₁ / λ，r₂ = K⁻¹h₂ / λ</text>
  <rect x="262" y="130" width="248" height="48" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.1"/>
  <text x="386" y="150" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-green)">r₁ᵀr₂ = 0 ⇒ h₁ᵀ B h₂ = 0</text>
  <text x="386" y="169" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-green)">‖r₁‖ = ‖r₂‖ ⇒ h₁ᵀ B h₁ = h₂ᵀ B h₂</text>
  <text x="262" y="198" font-size="10" fill="var(--svg-ink)">B = K⁻ᵀK⁻¹：对称，6 个元素</text>
  <text x="262" y="217" font-size="10" fill="var(--svg-ink)">整体尺度冗余 1 个 ⇒ 实际 5 个未知数</text>
  <text x="262" y="240" font-size="10" fill="var(--svg-ink)">每视图 2 个线性方程；≥3 视图解 b</text>
  <text x="262" y="262" font-size="10" fill="var(--svg-muted)">b = (B₁₁, B₁₂, B₂₂, B₁₃, B₂₃, B₃₃)ᵀ</text>

  <rect x="540" y="46" width="242" height="238" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="661" y="68" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">③ 从 B 到 K 与畸变</text>
  <text x="556" y="94" font-size="10" fill="var(--svg-ink)">1. 每视图求 H（DLT / RANSAC）</text>
  <text x="556" y="114" font-size="10" fill="var(--svg-ink)">2. 堆叠 A·b = 0，SVD 取零空间</text>
  <text x="556" y="134" font-size="10" fill="var(--svg-ink)">3. 由 B 闭式分解出 f_x, f_y, c_x, c_y</text>
  <text x="556" y="154" font-size="10" fill="var(--svg-ink)">4. 加入畸变，LM 联合优化</text>
  <text x="556" y="174" font-size="10" fill="var(--svg-ink)">5. 检查重投影 RMS 与每视图误差</text>
  <rect x="556" y="190" width="210" height="68" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.1"/>
  <text x="661" y="210" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">实践口径</text>
  <text x="661" y="228" text-anchor="middle" font-size="10" fill="var(--svg-ink)">10–20 张，倾斜且覆盖四角</text>
  <text x="661" y="246" text-anchor="middle" font-size="10" fill="var(--svg-ink)">只正对拍中心 ⇒ 内参病态</text>

  <rect x="18" y="300" width="764" height="46" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <text x="32" y="319" font-size="10" fill="var(--svg-ink)">算例：K = [[1000,0,500],[0,1000,300],[0,0,1]]，R_y(30°)，t = (0,0,2)</text>
  <text x="32" y="336" font-size="10" fill="var(--svg-ink)">⇒ H = [[616,0,1000],[−150,1000,600],[−0.5,0,2]]；验算 h₁ᵀBh₂ = 0，h₁ᵀBh₁ = h₂ᵀBh₂ = 1</text>
</svg>
```

### 单应性从哪里来

棋盘格平面上的点可以写成 $(X,Y,0,1)^T$，代入投影公式：

$$
s\begin{bmatrix}u\\v\\1\end{bmatrix}
=K\begin{bmatrix}r_1&r_2&r_3&t\end{bmatrix}
\begin{bmatrix}X\\Y\\0\\1\end{bmatrix}
=K\begin{bmatrix}r_1&r_2&t\end{bmatrix}
\begin{bmatrix}X\\Y\\1\end{bmatrix}
=H\begin{bmatrix}X\\Y\\1\end{bmatrix}
$$

记 $H=[h_1\ h_2\ h_3]$，由于 $H$ 与 $\lambda H$ 等价，可写成

$$
[h_1\ h_2\ h_3]=\lambda K[r_1\ r_2\ t],\qquad
r_1=\frac{1}{\lambda}K^{-1}h_1,\quad r_2=\frac{1}{\lambda}K^{-1}h_2
$$

旋转矩阵的列向量必须满足两条性质：**互相正交** $r_1^Tr_2=0$，且**长度均为 1** $\lVert r_1\rVert=\lVert r_2\rVert=1$。把 $r_1,r_2$ 用 $K^{-1}h_1,K^{-1}h_2$ 代入，得到两条只含 $K$ 的约束：

$$
h_1^T K^{-T}K^{-1}h_2=0,\qquad
h_1^T K^{-T}K^{-1}h_1=h_2^T K^{-T}K^{-1}h_2
$$

令 $B=K^{-T}K^{-1}$。$B$ 对称且整体尺度无关，只有 5 个独立自由度。把其 6 个元素排成 $\mathbf{b}=(B_{11},B_{12},B_{22},B_{13},B_{23},B_{33})^T$，两条约束对 $\mathbf{b}$ 都是线性的。每视图 2 个方程，所以**理论最少 3 幅视图**；实际拍 10~20 幅并覆盖四角，以抵抗噪声与畸变耦合。

### 从 B 闭式解出 K，再非线性细化

在零倾斜（skew 为 0）的 OpenCV 模型下，令 $B$ 的估计值（尺度任意）为已知，可按下面闭式还原内参。先记

$$
D=B_{11}B_{22}-B_{12}^2
$$

则

$$
c_y=\frac{B_{12}B_{13}-B_{11}B_{23}}{D},\qquad
\lambda=B_{33}-\frac{B_{13}^2+c_y\left(B_{12}B_{13}-B_{11}B_{23}\right)}{B_{11}}
$$

$$
f_x=\sqrt{\frac{\lambda}{B_{11}}},\qquad
f_y=\sqrt{\frac{\lambda B_{11}}{D}},\qquad
c_x=-\frac{B_{13}f_x^2}{\lambda}
$$

这些公式可直接从 $B=K^{-T}K^{-1}$ 的展开式反解得到；注意它们对 $B$ 的整体缩放不敏感：$B$ 放大 $s$ 倍，$\lambda$ 也放大 $s$ 倍，比值不变。求得初值后，OpenCV 会把内参、畸变系数与每幅视图的 $R,t$ 一起做**最大似然估计**，最小化重投影误差：

$$
\min_{K,\{k_i,p_i\},\{R_j,t_j\}}\ \sum_{j}\sum_{i}\left\lVert \mathbf{p}_{ij}-\pi\!\left(K,\text{dist},R_j,t_j,\mathbf{P}_i\right)\right\rVert^2
$$

其中 $\pi$ 是含畸变的投影函数。最终 `calibrateCamera` 返回的 `rms` 就是该误差的均方根。通常 RMS 小于 0.5 px 已可用；若某幅视图误差明显偏大，多半是角点误检或棋盘格在画面边缘被裁切。

**手算**：取 $K=\begin{bmatrix}1000&0&500\\0&1000&300\\0&0&1\end{bmatrix}$，棋盘格绕 $y$ 轴转 $30^\circ$，平移 $\mathbf{t}=(0,0,2)$。旋转列 $r_1=(\cos30^\circ,0,-\sin30^\circ)^T=(0.8660,0,-0.5)^T$，$r_2=(0,1,0)^T$，于是

$$
h_1=Kr_1=(616,-150,-0.5)^T,\quad
h_2=Kr_2=(0,1000,0)^T,\quad
h_3=K\mathbf{t}=(1000,600,2)^T
$$

$B=K^{-T}K^{-1}=\begin{bmatrix}10^{-6}&0&-5\times10^{-4}\\0&10^{-6}&-3\times10^{-4}\\-5\times10^{-4}&-3\times10^{-4}&1.34\end{bmatrix}$。验证正交约束：

- $h_1^TBh_2=616\times0+(-150)\times0.001+(-0.5)\times(-0.3)=-0.15+0.15=0$；
- $h_1^TBh_1\approx0.99996$，$h_2^TBh_2=1000\times0.001=1$，两者在数值误差内相等。

再按闭式公式反解：$D=10^{-12}$，$c_y=(0+3\times10^{-10})/10^{-12}=300$，$\lambda=1.34-(2.5\times10^{-7}+9\times10^{-8})/10^{-6}=1$，于是 $f_x=f_y=1000$，$c_x=-(-5\times10^{-4})\times10^6=500$，与设定的 $K$ 完全一致。这个例子同时说明了约束为什么成立、公式为什么能还原参数。

### 真实标定流水线

下面是最小可用的棋盘格标定代码。注意 `patternSize` 是**内角点个数**（列数、行数），不是黑白方格数；一块 8×6 格的棋盘，内角点是 7×5。

```python
import glob
import cv2
import numpy as np

pattern = (7, 5)                      # 内角点：列 7、行 5
objp = np.zeros((pattern[0] * pattern[1], 3), np.float32)
objp[:, :2] = np.mgrid[0:pattern[0], 0:pattern[1]].T.reshape(-1, 2) * 0.03  # 方格 30 mm
objpoints, imgpoints = [], []
criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.001)

for path in sorted(glob.glob("board_*.jpg")):     # 准备 10~20 张不同姿态的照片
    img = cv2.imread(path)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    ok, corners = cv2.findChessboardCorners(gray, pattern, None)
    if not ok:
        print("跳过未检出棋盘格:", path)
        continue
    corners = cv2.cornerSubPix(gray, corners, (11, 11), (-1, -1), criteria)
    objpoints.append(objp)
    imgpoints.append(corners.reshape(-1, 1, 2))

rms, K, dist, rvecs, tvecs = cv2.calibrateCamera(
    objpoints, imgpoints, gray.shape[::-1], None, None)
print("RMS(px):", round(float(rms), 4))
print("K:\n", np.round(K, 2))
print("dist:", np.round(dist.ravel(), 3))
```

标定完成后保存 $K$ 与畸变向量，后续去畸变、位姿估计与双目校正都复用；变焦或换镜头需重标，仅改分辨率时按比例缩放内参、畸变系数不变。

## 对极几何：本质矩阵与基础矩阵

单目图像丢失深度，但两颗相机从不同位置观察同一场景时，匹配点之间会被一个几何约束联系起来。**对极几何**描述的就是这种约束：左图一个像素 $x_1$ 的匹配点，一定落在右图的一条直线 $l_2$ 上。它把二维搜索降为一维，是 SfM、SLAM、双目校正与立体匹配的共同基础。

```svg
<!-- caption: 图 7-3：对极几何——基线、极平面、极线与极点的关系，以及 E=F 的矩阵形式 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">对极几何：两颗相机、极平面与极线约束</text>

  <rect x="18" y="44" width="520" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="36" y="64" font-size="11" font-weight="600" fill="var(--svg-muted)">三维示意（侧视）</text>

  <polygon points="70,285 470,285 270,70" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="70" y1="285" x2="470" y2="285" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="70" y1="285" x2="270" y2="70" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="470" y1="285" x2="270" y2="70" stroke="var(--svg-ink)" stroke-width="1.6"/>

  <polygon points="135,110 205,98 215,285 150,285" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4" opacity="0.85"/>
  <polygon points="335,110 405,98 415,285 350,285" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4" opacity="0.85"/>
  <text x="160" y="93" font-size="10" font-weight="600" fill="var(--svg-accent)">图像平面 I₁</text>
  <text x="374" y="93" font-size="10" font-weight="600" fill="var(--svg-teal)">图像平面 I₂</text>

  <line x1="146" y1="120" x2="215" y2="285" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <line x1="381" y1="120" x2="350" y2="285" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <circle cx="215" cy="285" r="3.6" fill="var(--svg-rose)"/>
  <circle cx="350" cy="285" r="3.6" fill="var(--svg-rose)"/>
  <circle cx="170" cy="178" r="4" fill="var(--svg-ink)"/>
  <circle cx="370" cy="178" r="4" fill="var(--svg-ink)"/>
  <text x="205" y="304" font-size="10" font-weight="600" fill="var(--svg-rose)">e₁</text>
  <text x="342" y="304" font-size="10" font-weight="600" fill="var(--svg-rose)">e₂</text>
  <text x="152" y="173" font-size="10" font-weight="600" fill="var(--svg-ink)">p₁</text>
  <text x="378" y="173" font-size="10" font-weight="600" fill="var(--svg-ink)">p₂</text>
  <text x="101" y="280" font-size="11" font-weight="600" fill="var(--svg-ink)">O₁</text>
  <text x="440" y="280" font-size="11" font-weight="600" fill="var(--svg-ink)">O₂</text>
  <text x="270" y="62" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">X</text>
  <text x="270" y="316" text-anchor="middle" font-size="10" fill="var(--svg-muted)">基线 B</text>
  <text x="300" y="220" font-size="10" fill="var(--svg-amber)">极平面 O₁O₂X</text>
  <text x="178" y="228" font-size="10" fill="var(--svg-rose)">l₁</text>
  <text x="372" y="228" font-size="10" fill="var(--svg-rose)">l₂</text>

  <rect x="552" y="44" width="230" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="667" y="66" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">矩阵形式</text>
  <text x="566" y="94" font-size="11" fill="var(--svg-ink)">X₂ = R X₁ + t</text>
  <text x="566" y="118" font-size="11" font-weight="600" fill="var(--svg-accent)">E = [t]× R</text>
  <text x="566" y="142" font-size="11" fill="var(--svg-ink)">x₂ᵀ E x₁ = 0</text>
  <text x="566" y="166" font-size="11" font-weight="600" fill="var(--svg-teal)">F = K₂⁻ᵀ E K₁⁻¹</text>
  <text x="566" y="190" font-size="11" fill="var(--svg-ink)">l₂ = F x₁</text>
  <text x="566" y="212" font-size="11" fill="var(--svg-ink)">l₁ = Fᵀ x₂</text>
  <text x="566" y="236" font-size="10" fill="var(--svg-muted)">F e₁ = 0，Fᵀ e₂ = 0</text>
  <text x="566" y="260" font-size="10" fill="var(--svg-muted)">rank(E) = rank(F) = 2</text>
  <text x="566" y="282" font-size="10" fill="var(--svg-ink)">E：5 DoF，归一化坐标</text>
  <text x="566" y="302" font-size="10" fill="var(--svg-ink)">F：7 DoF，像素坐标</text>
  <text x="566" y="328" font-size="10" fill="var(--svg-green)">匹配点必落在对应极线上</text>
</svg>
```

### 从共面约束推出 $E=[t]_\times R$

设相机 1 为参考系，相机 2 的位姿为 $R,\mathbf{t}$，同一物点满足

$$
\mathbf{X}_2=R\mathbf{X}_1+\mathbf{t}
$$

其中 $\mathbf{X}_1,\mathbf{X}_2$ 分别是物点在两个相机坐标系下的坐标。于是 $\mathbf{X}_2-\mathbf{t}=R\mathbf{X}_1$：向量 $\mathbf{t}$、$\mathbf{X}_2$、$R\mathbf{X}_1$ 三者共面，它们都躺在极平面 $O_1O_2X$ 内。用叉积表示共面条件：$\mathbf{t}\times\mathbf{X}_2$ 与 $\mathbf{X}_2$ 和 $R\mathbf{X}_1$ 都垂直，因此

$$
(R\mathbf{X}_1)^T\left([\mathbf{t}]_\times\mathbf{X}_2\right)=0
$$

又因为 $R\mathbf{X}_1=\mathbf{X}_2-\mathbf{t}$，直接代入可得更常用的形式：

$$
\mathbf{X}_2^T[\mathbf{t}]_\times R\,\mathbf{X}_1=0,\qquad
[\mathbf{t}]_\times=
\begin{bmatrix}0&-t_z&t_y\\t_z&0&-t_x\\-t_y&t_x&0\end{bmatrix}
$$

定义**本质矩阵**

$$
E=[\mathbf{t}]_\times R
$$

对归一化坐标 $\mathbf{x}_1=\mathbf{X}_1/Z_1$、$\mathbf{x}_2=\mathbf{X}_2/Z_2$，有

$$
\mathbf{x}_2^T E\,\mathbf{x}_1=0
$$

$E$ 只依赖相对位姿：$\det E=0$（秩为 2），两个非零奇异值相等（形如 $(\sigma,\sigma,0)$）。自由度从 9 降到 5（旋转 3 + 平移方向 2，平移长度不可观）。`findEssentialMat` 用 5 点算法配合 RANSAC 估计 $E$。

### 像素化：基础矩阵 $F$

实际拿到的是像素坐标 $\mathbf{x}_{1,\text{px}}=K_1\mathbf{x}_1$、$\mathbf{x}_{2,\text{px}}=K_2\mathbf{x}_2$。代入并左乘 $K_2^{-T}$、右乘 $K_1^{-1}$：

$$
\mathbf{x}_{2,\text{px}}^T F\,\mathbf{x}_{1,\text{px}}=0,\qquad
F=K_2^{-T}E K_1^{-1}
$$

$F$ 称为**基础矩阵**，它把像素点映成另一幅图中的极线：

$$
l_2=F\mathbf{x}_{1,\text{px}},\qquad l_1=F^T\mathbf{x}_{2,\text{px}}
$$

若极线在齐次坐标下写成 $l=(a,b,c)^T$，则直线方程为 $au+bv+c=0$，点到直线的像素距离为

$$
\mathrm{dist}=\frac{\lvert au+bv+c\rvert}{\sqrt{a^2+b^2}}
$$

$F$ 同样秩为 2、$\det F=0$，自由度是 7（8 个矩阵元素减尺度，再减一个秩约束）。极点是零空间向量：$F\mathbf{e}_1=0$、$F^T\mathbf{e}_2=0$；所有极线分别经过 $\mathbf{e}_1$ 或 $\mathbf{e}_2$。

**手算**：设 $R=I$，$\mathbf{t}=(-1,0,0)$，两台相机内参相同，$K=\begin{bmatrix}500&0&320\\0&500&240\\0&0&1\end{bmatrix}$。则

$$
E=[\mathbf{t}]_\times R=\begin{bmatrix}0&0&0\\0&0&1\\0&-1&0\end{bmatrix}
$$

相机 2 的光心在相机 1 系中为 $C_2=-R^T\mathbf{t}=(1,0,0)$，即基线与 $x$ 轴平行；两个极点都是 $x$ 方向的无穷远点，所以极线是水平的。计算 $F$：

$$
F=K^{-T}EK^{-1}=\begin{bmatrix}0&0&0\\0&0&0.002\\0&-0.002&0\end{bmatrix}
$$

取左图像素 $(420,340)$，其归一化坐标为 $(0.2,0.2)$。极线：

$$
l_2=F\begin{bmatrix}420\\340\\1\end{bmatrix}
=\begin{bmatrix}0\\0.002\\-0.68\end{bmatrix}
\ \Rightarrow\ 0.002v-0.68=0\ \Rightarrow\ v=340
$$

对应三维点若为 $X_1=(1,1,5)$，则 $X_2=X_1+\mathbf{t}=(0,1,5)$，投到右图为 $(320,340)$，恰好落在 $v=340$ 上。若右图候选点是 $(320,350)$，它到极线的距离为

$$
\frac{\lvert 0.002\times350-0.68\rvert}{\sqrt{0.002^2}}=10\ \text{px}
$$

虽然它离正确匹配只差 10 px，但已经明显偏离极线；八点法与 RANSAC 正是用这种几何残差来筛选匹配。注意距离计算必须除以 $\sqrt{a^2+b^2}$：$F$ 的整体缩放会改变分子，却不应改变几何距离。

## 归一化八点法与鲁棒估计

### 八点线性方程

把 $\mathbf{x}_1=(u_1,v_1,1)^T$、$\mathbf{x}_2=(u_2,v_2,1)^T$ 展开 $\mathbf{x}_2^TF\mathbf{x}_1=0$，得到每对匹配点的一条线性方程：

$$
u_2u_1f_{11}+u_2v_1f_{12}+u_2f_{13}
+v_2u_1f_{21}+v_2v_1f_{22}+v_2f_{23}
+u_1f_{31}+v_1f_{32}+f_{33}=0
$$

把 $F$ 的 9 个元素拉成 $\mathbf{f}$，每对点贡献一行 $A_i\mathbf{f}=0$；8 对点得到 $8\times9$ 的 $A$，零空间给出初始解（多于 8 点用最小奇异向量）。对上面那组水平极线的 $F$，方程退化为 $v_2-v_1=0$：这正是“校正后同名点纵坐标相等”。

### 为什么必须归一化

像素坐标常在几百量级，二次项达到 $10^5$，而常数项只有 $10^0$；$A$ 的各列尺度相差五个数量级，条件数极差，直接做 SVD 会在数值噪声下得到毫无意义的 $F$。**Hartley 归一化**的做法是：对每幅图的点集先减去质心，再除以平均距离，使平均距离变为 $\sqrt{2}$；用归一化坐标估计 $\tilde F$ 后还原：

$$
\tilde{\mathbf{x}}=T\mathbf{x},\qquad
\tilde F=\text{eight-point}(\tilde{\mathbf{x}}_1,\tilde{\mathbf{x}}_2),\qquad
F=T_2^T\tilde F T_1
$$

最后把 $F$ 的奇异值做 $\operatorname{diag}(\sigma_1,\sigma_2,0)$ 截断，强制满足 $\det F=0$ 与秩 2。OpenCV 的 `findFundamentalMat` 在内部已经做了归一化与秩约束；如果你手写八点法，这两步必须补上。

### 退化构型与鲁棒估计

- **所有匹配点共面**：平面上的点可由一个单应性 $H$ 解释，$F$ 不唯一，应改用单应性估计。
- **纯旋转（$\mathbf{t}=0$）**：$E=0$，没有基线，无法恢复深度。
- **小基线 / 远距离**：三角化条件差，深度误差大；应增加基线或改用其他传感器。
- **前向运动**：极点在图像中心附近、极线呈放射状，匹配方向不稳定。
- **外点比例高**：普通最小二乘会被带偏，应使用 RANSAC：随机抽 8 点（或 5 点求 $E$）拟合、统计内点、迭代取优、再用内点重估。`ransacReprojThreshold` 与 `threshold` 以像素为单位，通常从 1~3 px 起步。

### OpenCV 调用与位姿恢复

```python
# 假设 pts1、pts2 是 (N,2) float32 的像素匹配；K 为 3×3 内参
E, mask_e = cv2.findEssentialMat(
    pts1, pts2, K, cv2.RANSAC, 0.999, 1.0)

n_inliers, R, t, mask_pose = cv2.recoverPose(
    E, pts1, pts2, K, mask=mask_e)

# 只用内点重新估计，再检查极线残差
inliers = (mask_pose.ravel() > 0)
E2, mask2 = cv2.findEssentialMat(
    pts1[inliers], pts2[inliers], K, cv2.RANSAC, 0.999, 1.0)

# 也可以直接估计 F（像素坐标），用于画极线
F, mask_f = cv2.findFundamentalMat(
    pts1, pts2, cv2.FM_RANSAC, 1.0, 0.999, 1000)
lines = cv2.computeCorrespondEpilines(
    pts1.reshape(-1, 1, 2), 1, F).reshape(-1, 3)   # pts1 在左图 → 右图极线
```

`recoverPose` 返回的 $R,\mathbf{t}$ 满足 $\mathbf{X}_2=R\mathbf{X}_1+\mathbf{t}$，且 $\lVert\mathbf{t}\rVert=1$；它用手性检查从四个候选解中选出物点位于两相机前方的那个。若 $\mathbf{t}$ 方向与预期相反，先检查是否把“相机 1 在相机 2 系中的位置”记反了。工程上可用 `cv2.triangulatePoints` 三角化高置信匹配，检查 $Z>0$ 作为方向自检。

## 双目视差与深度：$Z=fB/d$ 与误差传播

对极几何告诉我们“同名点落在哪条线上”；双目立体匹配则把这条线进一步压缩成一个搜索区间。当两台相机经过**极线校正**、光轴平行、基线沿 $x$ 方向且图像行对齐时，同名点的纵坐标相同，只剩一个未知量：视差 $d$。这时深度有极其简洁的闭式解。

### 公式推导

设左相机光心为原点，右相机光心在 $(B,0,0)$，两相机内参相同、$R=I$。空间点 $(X,Y,Z)$ 在左右图中的横坐标分别为

$$
u_L=f\frac{X}{Z}+c_x,\qquad
u_R=f\frac{X-B}{Z}+c_x
$$

两式相减，主点项与 $X$ 项都抵消：

$$
d=u_L-u_R=f\frac{B}{Z}\qquad\Longrightarrow\qquad
Z=\frac{fB}{d}
$$

其中 $f$ 必须用**像素焦距**，$B$ 用与 $Z$ 相同的长度单位，$d$ 用像素。若 $f=800$ px、$B=0.12$ m，则 $fB=96$ px·m；$d=48$ px 时 $Z=96/48=2$ m。注意远近关系是反比：视差越大越近，视差越小越远。当物点在无穷远时 $d\to0$；因此**远距离目标只占极少的视差像素**，这是双目测距距离分辨率的根本限制。

```svg
<!-- caption: 图 7-4：双目视差 d=u_L−u_R 与深度 Z=fB/d；同一视差误差下深度误差随 Z² 增长 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-7b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">双目视差与深度：d = u_L − u_R，Z = fB/d，误差按 Z² 增长</text>

  <rect x="18" y="44" width="410" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="64" font-size="11" font-weight="600" fill="var(--svg-muted)">俯视：基线与物点（f = 800 px，B = 0.12 m）</text>
  <line x1="70" y1="140" x2="170" y2="140" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="70" y1="140" x2="330" y2="60" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <line x1="170" y1="140" x2="330" y2="60" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <line x1="330" y1="140" x2="330" y2="60" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <circle cx="70" cy="140" r="4.5" fill="var(--svg-accent)"/>
  <circle cx="170" cy="140" r="4.5" fill="var(--svg-teal)"/>
  <circle cx="330" cy="60" r="4.5" fill="var(--svg-rose)"/>
  <text x="70" y="132" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">左相机</text>
  <text x="170" y="132" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-teal)">右相机</text>
  <text x="330" y="52" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">X</text>
  <text x="120" y="156" text-anchor="middle" font-size="10" fill="var(--svg-ink)">B</text>
  <text x="337" y="104" font-size="10" fill="var(--svg-muted)">Z</text>

  <text x="34" y="190" font-size="10" fill="var(--svg-ink)">同一物点在左右图扫描线上的位置：</text>
  <line x1="60" y1="216" x2="360" y2="216" stroke="var(--svg-border)" stroke-width="1.3"/>
  <line x1="60" y1="256" x2="360" y2="256" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="34" y="220" text-anchor="end" font-size="10" fill="var(--svg-muted)">左图</text>
  <text x="34" y="260" text-anchor="end" font-size="10" fill="var(--svg-muted)">右图</text>
  <circle cx="220" cy="216" r="4" fill="var(--svg-accent)"/>
  <circle cx="148" cy="256" r="4" fill="var(--svg-teal)"/>
  <text x="220" y="206" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">u_L = 420</text>
  <text x="148" y="246" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-teal)">u_R = 372</text>
  <line x1="148" y1="262" x2="148" y2="276" stroke="var(--svg-rose)" stroke-width="1.1"/>
  <line x1="220" y1="262" x2="220" y2="276" stroke="var(--svg-rose)" stroke-width="1.1"/>
  <line x1="150" y1="270" x2="218" y2="270" stroke="var(--svg-rose)" stroke-width="1.3" marker-end="url(#arr-7b)"/>
  <text x="184" y="288" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">d = 48 px（图中横轴已放大）</text>
  <text x="34" y="318" font-size="10" fill="var(--svg-ink)">fB = 800 × 0.12 = 96 px·m</text>
  <text x="34" y="336" font-size="10" font-weight="600" fill="var(--svg-green)">d = 48 px ⇒ Z = 96 / 48 = 2.0 m</text>

  <rect x="442" y="44" width="340" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="612" y="64" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">Z = 96/d 的反比曲线（d 为像素）</text>
  <line x1="500" y1="280" x2="770" y2="280" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="500" y1="280" x2="500" y2="70" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="492" y="284" text-anchor="end" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="492" y="242" text-anchor="end" font-size="10" fill="var(--svg-muted)">2</text>
  <text x="492" y="200" text-anchor="end" font-size="10" fill="var(--svg-muted)">4</text>
  <text x="492" y="158" text-anchor="end" font-size="10" fill="var(--svg-muted)">6</text>
  <text x="492" y="116" text-anchor="end" font-size="10" fill="var(--svg-muted)">8</text>
  <text x="492" y="74" text-anchor="end" font-size="10" fill="var(--svg-muted)">10</text>
  <text x="492" y="62" font-size="10" fill="var(--svg-muted)">Z(m)</text>
  <text x="500" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="552.8" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">24</text>
  <text x="605.6" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">48</text>
  <text x="658.4" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">72</text>
  <text x="711.2" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">96</text>
  <text x="764" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">120</text>
  <text x="770" y="312" text-anchor="end" font-size="10" fill="var(--svg-muted)">d(px)</text>

  <polyline points="522,78.4 526.4,112 530.8,136 535.2,154 539.6,168 544,179.2 552.8,196 561.6,208 570.4,217 583.6,226.9 596.8,234.2 614.4,241.2 636.4,247.5 667.2,253.5 711.2,259 764,263.2" fill="none" stroke="var(--svg-accent)" stroke-width="2"/>
  <circle cx="526.4" cy="112" r="4" fill="var(--svg-rose)"/>
  <circle cx="552.8" cy="196" r="4" fill="var(--svg-rose)"/>
  <circle cx="605.6" cy="238" r="4" fill="var(--svg-rose)"/>
  <circle cx="711.2" cy="259" r="4" fill="var(--svg-rose)"/>
  <text x="534" y="106" font-size="10" font-weight="600" fill="var(--svg-ink)">8 m / d=12</text>
  <text x="562" y="190" font-size="10" font-weight="600" fill="var(--svg-ink)">4 m / d=24</text>
  <text x="614" y="232" font-size="10" font-weight="600" fill="var(--svg-ink)">2 m / d=48</text>
  <text x="716" y="252" font-size="10" font-weight="600" fill="var(--svg-ink)">1 m / d=96</text>
  <text x="452" y="326" font-size="10" fill="var(--svg-ink)">δd=0.25 px：Z=2 m → δZ≈1.0 cm</text>
  <text x="452" y="340" font-size="10" fill="var(--svg-ink)">Z=4 m → 4.2 cm；Z=8 m → 16.7 cm</text>
</svg>
```

### 误差传播：为什么远距离误差平方增长

$Z=fB/d$ 对 $d$ 求导：

$$
\frac{\partial Z}{\partial d}=-\frac{fB}{d^2}=-\frac{Z^2}{fB}
$$

若视差存在不确定度 $\delta d$（匹配误差、亚像素插值、噪声、遮挡等），忽略高阶项，深度误差为

$$
\delta Z\approx\frac{Z^2}{fB}\,\delta d
$$

相对误差更直观：

$$
\frac{\delta Z}{Z}=\frac{Z}{fB}\,\delta d=\frac{\delta d}{d}
$$

**相对深度误差等于相对视差误差**。要让 8 m 与 2 m 处相对误差相同，视差精度需提高 4 倍；而 $d$ 随距离反比缩小，故绝对误差按 $Z^2$ 增长。

**手算表**：取 $f=800$ px、$B=0.12$ m，故 $fB=96$ px·m，取 $\delta d=0.25$ px（SGBM 输出以 $1/16$ px 为定点步长，但真实匹配误差远大于量化步长，0.25~0.5 px 是较乐观的工程值）：

| 深度 $Z$ / m | 视差 $d=fB/Z$ / px | $\delta Z$（$\delta d=0.25$ px） | $\delta Z$（$\delta d=0.5$ px） | 相对误差（0.25 px） |
| --- | --- | --- | --- | --- |
| 1 | 96 | 2.6 mm | 5.2 mm | 0.26% |
| 2 | 48 | 1.04 cm | 2.08 cm | 0.52% |
| 4 | 24 | 4.17 cm | 8.33 cm | 1.04% |
| 8 | 12 | 16.7 cm | 33.3 cm | 2.08% |
| 16 | 6 | 66.7 cm | 1.33 m | 4.17% |

同一公式也指导硬件选型：基线 $B$ 或焦距 $f$ 加倍，误差减半，但前者增大设备、后者缩小视场。远距离测距需在基线、视场、分辨率与成本间折中。

### 视差搜索范围与 `numDisparities`

SGBM 的搜索范围由 `minDisparity` 与 `numDisparities` 决定：$d\in[\text{minDisparity},\ \text{minDisparity}+\text{numDisparities})$。若已知最近可测深度 $Z_{\min}$，则

$$
d_{\max}=\frac{fB}{Z_{\min}},\qquad
\text{numDisparities}>d_{\max}-\text{minDisparity}
$$

且 `numDisparities` 必须是 16 的倍数。注意搜索范围是左闭右开区间，末端 $d=\text{minDisparity}+\text{numDisparities}$ 取不到。以 $fB=96$ px·m 为例：测到 0.5 m 需 $d_{\max}=192$，应取 208（覆盖到 207）；若只取 128，0.76 m 以内会超出搜索范围。该值越大耗时与内存越高，应按最近距离选取。真实双目流水线依次为：单目标定 → 双目标定 → 极线校正 → 匹配 → 视差转深度：

| 阶段 | 关键 API | 要点 |
| --- | --- | --- |
| 单目标定 | `cv2.calibrateCamera` | 两相机分别得到 $K_1,d_1$ 与 $K_2,d_2$ |
| 双目标定 | `cv2.stereoCalibrate` | 固定内参（`CALIB_FIX_INTRINSIC`），求 $R,T,E,F$ |
| 极线校正 | `cv2.stereoRectify` | 返回 $R_1,R_2,P_1,P_2,Q$；常用 `CALIB_ZERO_DISPARITY` |
| 生成映射 | `cv2.initUndistortRectifyMap` + `cv2.remap` | 左右图分别重映射，确保同一行对应同一物点 |
| 立体匹配 | `cv2.StereoSGBM_create().compute` | 输出定点视差，除以 16 得到像素 |
| 深度换算 | $Z=fB/d$ 或 `cv2.reprojectImageTo3D` | 单位一致；先剔除无效视差 |

## SGBM 匹配实战与代码

SGBM（Semi-Global Block Matching）在局部块匹配的代价上加入沿多个方向的平滑约束：相邻像素视差变化 1 的惩罚是 $P_1$，变化超过 1 的惩罚是 $P_2$，且要求 $P_2>P_1$。这样，弱纹理区域的视差会被邻域“传播”过来，而强边缘处的视差跳变只要付出一次 $P_2$ 的代价即可保留，比纯局部块匹配稳健得多。

| 参数 | 建议值 | 作用与失效边界 |
| --- | --- | --- |
| `numDisparities` | 16 的倍数，按 $Z_{\min}$ 计算 | 太小 → 近处无匹配；太大 → 慢且误匹配多 |
| `blockSize` | 奇数 3~11，常用 5 | 越大越平滑；太小对噪声敏感，太大丢细节 |
| `P1` | $8\cdot c\cdot k^2$ | 小跳变惩罚；$c$ 是通道数（1 或 3），$k$ 是 `blockSize` |
| `P2` | $32\cdot c\cdot k^2$ | 大跳变惩罚，必须大于 $P_1$；越大越平滑 |
| `disp12MaxDiff` | 1 | 左右一致性检查；设为非正值会关闭检查 |
| `uniquenessRatio` | 5~15，常用 10 | 最优代价必须比次优好这个百分比，否则判无效 |
| `speckleWindowSize` | 50~200，常用 100 | 小连通块当散斑剔除；设 0 关闭 |
| `speckleRange` | 1~2 | 连通块内允许的视差差；内部会乘以 16 |

`compute` 返回 `CV_16S` 视差图，**数值已经乘了 16**；换算深度前必须除以 16.0。无效像素通常为负值或低于 `minDisparity`，不能直接代入 $Z=fB/d$。下面的脚本用合成双目对验证整条链路：生成纹理图，按 $d=48$ 左移得到右图，SGBM 反求视差并核对 $Z=2$ m，同时验证前文投影、标定与对极几何的手算结果。

```python
import cv2
import numpy as np


def part1_projection() -> None:
    """验证 K[R|t] 与畸变多项式的手算结果。"""
    K = np.array([[800.0, 0.0, 320.0],
                  [0.0, 800.0, 240.0],
                  [0.0, 0.0, 1.0]])
    dist = np.array([-0.28, 0.08, 0.002, -0.001, 0.0])

    # 世界点 (0,0,400) mm；相机位于 (100,0,0) mm，故 t = -C
    Pw = np.float32([[0.0, 0.0, 400.0]])
    uv, _ = cv2.projectPoints(Pw, np.zeros((3, 1)),
                              np.float64([[-100.0, 0.0, 0.0]]), K, dist)
    print("plane point ->", np.round(uv.reshape(-1), 1))

    # 归一化角点 (0.8, 0.6) 对应相机点 (0.8, 0.6, 1)
    Pc = np.float32([[0.8, 0.6, 1.0]])
    uv2, _ = cv2.projectPoints(Pc, np.zeros((3, 1)), np.zeros((3, 1)), K, dist)
    print("corner (0.8,0.6) ->", np.round(uv2.reshape(-1), 1))


def part2_calibration() -> None:
    """用已知 K 与畸变合成 12 个视角，再让 calibrateCamera 反解。"""
    image_size = (640, 480)
    K_true = np.array([[700.0, 0.0, 320.0],
                       [0.0, 700.0, 240.0],
                       [0.0, 0.0, 1.0]])
    dist_true = np.array([-0.25, 0.08, 0.001, -0.0005, 0.0])

    xs = (np.arange(7) - 3) * 0.03
    ys = (np.arange(5) - 2) * 0.03
    objp = np.float32([[x, y, 0.0] for y in ys for x in xs])

    rvec_list = [
        (0.00, 0.00, 0.00), (0.45, 0.00, 0.00), (-0.45, 0.00, 0.00),
        (0.00, 0.45, 0.00), (0.00, -0.45, 0.00), (0.32, 0.32, 0.00),
        (-0.32, 0.32, 0.00), (0.32, -0.32, 0.00), (-0.32, -0.32, 0.00),
        (0.00, 0.00, 0.35), (0.40, 0.20, 0.00), (-0.40, -0.20, 0.00),
    ]
    objpoints, imgpoints = [], []
    for k, rv in enumerate(rvec_list):
        rvec = np.float64(rv).reshape(3, 1)
        tvec = np.float64([[-0.01 + 0.01 * (k % 3), -0.01 + 0.01 * ((k // 3) % 3), 0.45]])
        proj, _ = cv2.projectPoints(objp, rvec, tvec, K_true, dist_true)
        objpoints.append(objp)
        imgpoints.append(proj.reshape(-1, 1, 2))

    rms, K, dist, rvecs, tvecs = cv2.calibrateCamera(
        objpoints, imgpoints, image_size, None, None)
    print("calib RMS(px):", round(float(rms), 2))
    print("K recovered:\n", np.round(K, 1))
    print("dist recovered:", np.round(dist.ravel(), 4))


def part3_epipolar() -> None:
    """合成两视图，验证 E/F、极线残差与 recoverPose。"""
    rng = np.random.default_rng(3)
    K = np.array([[700.0, 0.0, 320.0],
                  [0.0, 700.0, 240.0],
                  [0.0, 0.0, 1.0]])
    R_gt, _ = cv2.Rodrigues(np.float64([0.0, 0.2, 0.0]))   # 绕 y 轴约 11.5°
    C2 = np.float64([0.2, 0.0, 0.0])
    t_gt = (-R_gt @ C2).reshape(3, 1)
    rvec_gt, _ = cv2.Rodrigues(R_gt)

    X = np.column_stack([
        rng.uniform(-0.5, 0.5, 60),
        rng.uniform(-0.35, 0.35, 60),
        rng.uniform(2.0, 4.0, 60),
    ]).astype(np.float64)
    pts1, _ = cv2.projectPoints(X, np.zeros((3, 1)), np.zeros((3, 1)), K, None)
    pts2, _ = cv2.projectPoints(X, rvec_gt, t_gt, K, None)
    p1 = pts1.reshape(-1, 2).astype(np.float32)
    p2 = pts2.reshape(-1, 2).astype(np.float32)

    E, mask = cv2.findEssentialMat(p1, p2, K, cv2.RANSAC, 0.999, 1.0)
    n_in, R_est, t_est, _ = cv2.recoverPose(E, p1, p2, K, mask=mask)

    angle = np.degrees(np.arccos(np.clip(
        (np.trace(R_est.T @ R_gt) - 1.0) / 2.0, -1.0, 1.0)))
    t_est = t_est.ravel() / np.linalg.norm(t_est)
    t_gt_dir = t_gt.ravel() / np.linalg.norm(t_gt)
    print("R error(deg):", round(float(angle), 2),
          "t dot:", round(float(t_est @ t_gt_dir), 2),
          "inliers:", int(n_in))

    F, _ = cv2.findFundamentalMat(p1, p2, cv2.FM_RANSAC, 1.0, 0.999, 1000)
    x1 = np.hstack([p1, np.ones((len(p1), 1), np.float32)])
    x2 = np.hstack([p2, np.ones((len(p2), 1), np.float32)])
    lines = (F @ x1.T).T
    residual = np.abs(np.sum(x2 * lines, axis=1)) / np.hypot(lines[:, 0], lines[:, 1])
    print("epipolar median residual(px):", round(float(np.median(residual)), 2))


def part4_stereo() -> None:
    """合成视差 d=48 的校正双目对，用 SGBM 反求视差与深度。"""
    W, H = 640, 480
    f, B, d_true = 800.0, 0.12, 48
    rng = np.random.default_rng(7)
    coarse = rng.integers(0, 256, (24, 32), dtype=np.uint8)
    left = cv2.GaussianBlur(
        cv2.resize(coarse, (W, H), interpolation=cv2.INTER_CUBIC), (0, 0), 1.2)

    right = np.zeros_like(left)
    right[:, : W - d_true] = left[:, d_true:]      # 右图 = 左图左移 d_true

    sgbm = cv2.StereoSGBM_create(
        minDisparity=0, numDisparities=96, blockSize=5,
        P1=8 * 1 * 5 * 5, P2=32 * 1 * 5 * 5,
        disp12MaxDiff=1, uniquenessRatio=10,
        speckleWindowSize=100, speckleRange=2,
        mode=cv2.STEREO_SGBM_MODE_SGBM_3WAY,
    )
    raw = sgbm.compute(left, right)               # CV_16S，视差 = raw / 16
    disp = raw.astype(np.float32) / 16.0
    region = disp[100:380, 100:560]
    valid = region[region > 0.0]
    d_med = float(np.median(valid))
    print("SGBM median disparity(px):", round(d_med, 1),
          "Z(m):", round(f * B / d_med, 1))


if __name__ == "__main__":
    part1_projection()
    part2_calibration()
    part3_epipolar()
    part4_stereo()
```

预期输出如下（合成数据无噪声，浮点末位随 OpenCV 版本与平台略有差异）：

```text
plane point -> [120. 240.]
corner (0.8,0.6) -> [831.7 626.0]
calib RMS(px): 0.0
K recovered:
 [[700.   0. 320.]
  [  0. 700. 240.]
  [  0.   0.   1.]]
dist recovered: [-0.25   0.08   0.001 -0.0005  0.   ]
R error(deg): 0.0 t dot: 1.0 inliers: 60
epipolar median residual(px): 0.0
SGBM median disparity(px): 48.0 Z(m): 2.0
```

（说明：`calibrateCamera` 的 `rms` 是重投影误差均方根；12 个视角全部由真值投影生成，因此恢复出的内参应与真值一致。SGBM 输出在合成对上为 48 px（±0.1 px 内均属正常），验证了 $d=fB/Z$ 与“视差图先除以 16”的约定。）

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 标定 RMS 很小，但去畸变后四角仍有弯曲 | 棋盘格全正对、只覆盖画面中心，径向畸变与焦距耦合 | 增加到 10~20 张，含明显倾斜与画面四角；查看每幅视图误差 |
| 极线完全不对、$E$ 无法恢复位姿 | 用了未去畸变的点、内参错误、纯旋转或全部点共面 | 先用标定结果去畸变；确认场景有深度变化；用 RANSAC 内点重估并用三角化检查正深度 |
| `recoverPose` 的 $\mathbf{t}$ 方向反了 | 混淆 $X_2=RX_1+\mathbf{t}$ 与 $X_1=RX_2+\mathbf{t}'$ | 记住 $\mathbf{t}$ 是相机 1 光心在相机 2 系中的位置；用正深度检查 |
| 双目匹配整片错误或视差呈斜纹 | 左右图未做极线校正，同名点不在同一行 | 用 `stereoRectify` + `initUndistortRectifyMap` + `remap`；检查同一行匹配 |
| 视差图近处无效、远处大片孔洞 | `numDisparities` 不足、纹理弱、`uniquenessRatio` 过严 | 按 $Z_{\min}$ 增大 `numDisparities`（16 的倍数）；调 `blockSize` 与 `speckleWindowSize` |
| 深度出现负数或巨大值 | 把无效负视差直接代入 $Z=fB/d$，或忘记除以 16 | 先 `disp = raw / 16.0`，只保留 `disp > 0` 且落入搜索范围的像素 |
| 深度单位差 1000 倍 | $f$ 用 mm 而 $B$ 用 m，或视差与焦距单位不匹配 | 统一单位：$f$ 用像素、$B$ 用米，得到米；写完公式先量纲检查 |

## 本章小结

- 针孔模型是一条四步链：世界→相机→归一化→像素（畸变插在归一化与像素之间），合并为 $s\mathbf{p}=K[R\mid t]\mathbf{P}_w$；$K$ 的焦距以像素为单位，随分辨率缩放。
- 畸变在归一化坐标上建模：径向 $(k_1,k_2,k_3)$ 随 $r^2$ 增长，切向 $(p_1,p_2)$ 来自装配偏心；OpenCV 系数顺序是 $(k_1,k_2,p_1,p_2,k_3)$，去畸变是逆映射。
- 张正友标定把平面棋盘格的单应性 $H=\lambda K[r_1\ r_2\ \mathbf{t}]$ 转成两条正交约束 $h_1^TBh_2=0$ 与 $h_1^TBh_1=h_2^TBh_2$；3 视图即可解闭式初值，实践中用 10~20 张并做非线性重投影优化。
- 对极几何用 $E=[\mathbf{t}]_\times R$ 与 $F=K_2^{-T}EK_1^{-1}$ 把匹配搜索降到一条极线；极线 $l_2=Fx_1$，点线距离要除以 $\sqrt{a^2+b^2}$。平面、纯旋转、小基线都是退化构型。
- 八点法用 8 对点线性求解 $F$，Hartley 归一化与秩 2 截断缺一不可；工程上用 RANSAC 选内点，再以 `recoverPose` 恢复 $R,\mathbf{t}$ 并做正深度校验。
- 极线校正后 $Z=fB/d$，且 $\delta Z\approx Z^2\delta d/(fB)$、相对误差等于相对视差误差；远距离误差按平方增长，`numDisparities` 必须按最近测量距离设足。
- SGBM 输出 `CV_16S` 定点视差（除以 16），经左右一致性、唯一性、散斑过滤后得到可用视差；`f` 用像素、`B` 用米时，$Z=fB/d$ 的单位就是米。

**下一章承接**：下一章把这些零件组装成三个项目：文档扫描仪、车牌字符分割，以及光流追踪与 ONNX 推理。

## 动手练习与思考题

1. **投影与畸变手算**：设 $K$ 的 $f_x=f_y=1000$，主点 $(640,360)$。世界点 $P_w=(0.05,-0.03,0.5)$ m，相机在原点且 $R=I$。① 求像素坐标；② 若径向系数 $k_1=-0.2$、$k_2=0.02$，归一化点 $(0.8,0)$ 畸变后落在哪里？与理想像素相差多少？③ 为什么去畸变时不能直接把 $x$ 减去同一个偏移量？

<details>
<summary>参考答案与解题思路</summary>

① 归一化：$x=0.05/0.5=0.1$，$y=-0.03/0.5=-0.06$。像素：$u=1000\times0.1+640=740$，$v=1000\times(-0.06)+360=300$。

② 在 $(0.8,0)$ 处 $r^2=0.64$，$r^4=0.4096$，径向因子

$$
1-0.2\times0.64+0.02\times0.4096=1-0.128+0.008192=0.880192
$$

所以 $x_d=0.8\times0.880192=0.704154$（$y_d=0$），像素 $u=1000\times0.704154+640=1344.15$。理想位置为 $1000\times0.8+640=1440$，相差约 $95.85$ px，方向朝中心。切向项为零（$y=0$ 且 $p_1=p_2=0$）。

③ 畸变偏移随 $r^2$ 变化，不是常数；同一条畸变图上不同位置的偏移量不同。反解时必须对每个目标像素迭代求“畸变前坐标”，或使用 `initUndistortRectifyMap` 预计算映射表；直接减常数会把中心修过头、把边缘修不够。

</details>

2. **从 $B$ 反解内参**：某次标定得到 $B=K^{-T}K^{-1}$（忽略尺度）为

$$
B=\begin{bmatrix}6.9444\times10^{-7}&0&-4.4444\times10^{-4}\\0&6.9444\times10^{-7}&-2.5\times10^{-4}\\-4.4444\times10^{-4}&-2.5\times10^{-4}&1.37444\end{bmatrix}
$$

求 $f_x,f_y,c_x,c_y$，并说明 $B$ 整体乘以 100 后结果是否改变。

<details>
<summary>参考答案与解题思路</summary>

记 $B_{11}=B_{22}=6.9444\times10^{-7}$，$B_{12}=0$，$B_{13}=-4.4444\times10^{-4}$，$B_{23}=-2.5\times10^{-4}$，$B_{33}=1.37444$。

- $D=B_{11}B_{22}-B_{12}^2\approx4.8225\times10^{-13}$。
- $c_y=(B_{12}B_{13}-B_{11}B_{23})/D=(0+1.7361\times10^{-10})/4.8225\times10^{-13}\approx360$。
- $\lambda=B_{33}-[B_{13}^2+c_y(B_{12}B_{13}-B_{11}B_{23})]/B_{11}$。$B_{13}^2\approx1.9753\times10^{-7}$，$c_y\times1.7361\times10^{-10}\approx6.25\times10^{-8}$，括号内约 $2.6003\times10^{-7}$，除以 $B_{11}$ 得 $0.37444$，故 $\lambda\approx1$。
- $f_x=\sqrt{\lambda/B_{11}}=\sqrt{1.44\times10^6}=1200$。
- $f_y=\sqrt{\lambda B_{11}/D}=\sqrt{6.9444\times10^{-7}/4.8225\times10^{-13}}=1200$。
- $c_x=-B_{13}f_x^2/\lambda=4.4444\times10^{-4}\times1.44\times10^6\approx640$。

所以 $K\approx\begin{bmatrix}1200&0&640\\0&1200&360\\0&0&1\end{bmatrix}$。把 $B$ 整体乘以 100：$D$ 乘 $10^4$，$c_y$ 不变；$\lambda$ 乘 100，$B_{11}$ 乘 100，故 $\lambda/B_{11}$ 不变，$f_x$ 不变；$f_y$ 中分子 $\lambda B_{11}$ 乘 $10^4$、分母 $D$ 乘 $10^4$，也不变；$c_x$ 中 $B_{13}$ 乘 100、$\lambda$ 乘 100，仍不变。因此闭式结果对 $B$ 的整体尺度不敏感，但估计时应把 $B$ 归一化到数值稳定的量级。

</details>

3. **极线、极线与距离**：设某对相机的 $F=\begin{bmatrix}0&0&0.001\\0&0&-0.002\\0.001&0.002&0\end{bmatrix}$。① 求左图点 $(300,200)$ 在右图中的极线；② 判断右图点 $(300,500)$ 是否在极线上；③ 求右图点 $(320,480)$ 到该极线的像素距离；④ 求两个极点。

<details>
<summary>参考答案与解题思路</summary>

① 用齐次坐标 $\mathbf{x}_1=(300,200,1)^T$：

$$
l_2=F\mathbf{x}_1=
\begin{bmatrix}0.001\\-0.002\\0.001\times300+0.002\times200\end{bmatrix}
=\begin{bmatrix}0.001\\-0.002\\0.7\end{bmatrix}
$$

即 $0.001u-0.002v+0.7=0$（等价于 $u-2v+700=0$）。

② 代入 $(300,500)$：$0.001\times300-0.002\times500+0.7=0.3-1+0.7=0$，所以在极线上。

③ 代入 $(320,480)$：$0.001\times320-0.002\times480+0.7=0.32-0.96+0.7=0.06$。法线长度 $\sqrt{0.001^2+(-0.002)^2}=\sqrt{5\times10^{-6}}\approx0.002236$，距离为 $0.06/0.002236\approx26.8$ px，不在极线上，偏差明显。

④ 求 $F\mathbf{e}_1=0$：由前两行得 $e_{1z}=0$，第三行给出 $0.001e_{1x}+0.002e_{1y}=0$，故 $\mathbf{e}_1\propto(-2,1,0)$。求 $F^T\mathbf{e}_2=0$：$F^T=\begin{bmatrix}0&0&0.001\\0&0&0.002\\0.001&-0.002&0\end{bmatrix}$，得 $e_{2z}=0$、$0.001e_{2x}-0.002e_{2y}=0$，故 $\mathbf{e}_2\propto(2,1,0)$。两个极点都是无穷远点，说明极线彼此平行；这也意味着该场景的极线方向固定，但不能据此直接当作已校正双目（水平极线要求极点沿 $x$ 轴方向）。

</details>

4. **双目参数与误差设计**：某双目系统 $f=1200$ px、$B=0.10$ m。① 若要求最近测到 0.5 m，`numDisparities` 至少取多少（16 的倍数）？② 匹配视差不确定度 $\delta d=0.3$ px，求 $Z=2$ m 与 $Z=8$ m 处的视差、深度误差与相对误差。③ 若想把 8 m 处的深度误差减半，列出两种硬件或参数层面的做法。

<details>
<summary>参考答案与解题思路</summary>

$fB=1200\times0.10=120$ px·m。

① $Z_{\min}=0.5$ m 时 $d_{\max}=120/0.5=240$ px；搜索范围是 $[0,\text{numDisparities})$，末端取不到，故 `numDisparities` 必须严格大于 240，再取 16 的倍数，最小为 **256**（覆盖到 255；若取 240 只能到 239，差 1 px）。

② $Z=2$ m：$d=120/2=60$ px；$\delta Z=Z^2\delta d/(fB)=4\times0.3/120=0.01$ m $=1$ cm；相对误差 $0.01/2=0.5\%$。

$Z=8$ m：$d=120/8=15$ px；$\delta Z=64\times0.3/120=0.16$ m；相对误差 $0.16/8=2\%$（也可用 $\delta d/d=0.3/15=2\%$ 验证）。

③ 误差公式 $\delta Z=Z^2\delta d/(fB)$：把基线 $B$ 加倍到 0.20 m，或把焦距 $f$ 加倍到 2400 px，都能使误差减半；工程上还可提高匹配亚像素精度（减小 $\delta d$，如提高纹理、改用更精细的匹配/后处理），但效果受限于噪声与遮挡。注意加基线会扩大设备尺寸，加焦距会缩小视场，需要折中。

</details>
