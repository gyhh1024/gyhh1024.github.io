---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 7
series_title: OpenCV
tags: [OpenCV, 图像处理, 计算机视觉]
title: OpenCV 07 · 相机标定、对极几何与双目深度
summary: 把像素变成可测量的三维几何：用棋盘格标定求 K 与畸变、用对极几何和 RANSAC 求位姿、用 SGBM 视差算深度；附完整数值脚本、误差表、排错命令与面试速查，重点讲清怎么调、怎么验收。
---

## 本章目标与前置知识

前六章处理的都是已经落在像素网格上的二维数组：滤波、阈值、形态学与轮廓都默认“像素坐标就是全部信息”。但相机不是扫描仪：它把三维世界沿视线压到二维平面上，镜头还会把直线掰弯。要把像素坐标升级为可测量的三维几何，必须先回答三个问题：一个像素对应哪条视线？两颗镜头之间是什么关系？同一物点在左右图中差了多少像素？它们分别对应**相机标定**、**对极几何**与**双目匹配**，也是本章的主线。

读完本章你应当能够：

- 说清“世界→相机→归一化→像素”四步链，手算给定 K、位姿与三维点的像素落点，并知道内参为什么必须跟着分辨率走。
- 跑通棋盘格标定，读懂 `rms`、内参、畸变顺序与逐视图误差，判断标定是否可用、该不该重拍。
- 用 `findEssentialMat`、`recoverPose`、`findFundamentalMat` 估计位姿与极线，能用残差和内点率排查问题。
- 理解 `E` 与 `F` 的区别、退化构型，知道何时该改用单应性、何时该加基线。
- 用 SGBM 得到视差、正确除以 16、换算深度，并解释为什么远距离误差按平方增长、`numDisparities` 怎么定。
- 面试能讲清张正友标定的两条约束、`Z=fB/d` 的误差传播、`t` 的方向约定与标定失败的典型原因。

**前置知识**：第 03 章的单应性、DLT 与齐次坐标；线性代数中的矩阵乘法、SVD 与最小二乘（会查即可）；第 04 章的插值/重采样直觉。本章接口在 OpenCV 4.x/5.x 上基本一致；`CascadeClassifier`、`HoughLinesP` 等版本破坏性差异见第 08 章。

## 程序员视角：这章用在哪

这章对应的是“测量”而不是“识别”。机器人要抓取，需要知道物体在相机坐标系下的三维位置；自动驾驶/AGV 要测距，双目或 RGB-D 是低成本方案；工业相机要量尺寸、做手眼标定，必须先把镜头畸变和像素尺度校正好；AR/VR 要把虚拟物体贴到平面上，靠的是相机位姿与单应性；无人机航拍、三维重建、SLAM 的起点也是这里的内参、对极几何与三角化。只要项目里出现“这个像素对应现实多少米”“这两张图怎么对齐”“相机装歪了多少”，你就需要这一章。

常见技术栈里：OpenCV 的 `calibrateCamera`、`stereoCalibrate`、`stereoRectify`、`StereoSGBM` 是工业与机器人项目的标准组合；ROS 的 `camera_calibration`、`image_proc` 用棋盘格标定并发布去畸变图像；自动驾驶常用“相机 + IMU/GNSS”联合标定；视觉定位、SfM、视觉 SLAM 用本质矩阵/基础矩阵、ORB/SIFT 特征与 RANSAC 做前端；手机多摄、深度相机也会导出内参与畸变参数。更高层的三维重建库（Open3D、COLMAP）同样以这套几何为输入。

面试里这章的高频题很集中：针孔模型四步、`fx` 为什么是像素、畸变系数顺序、张正友为什么至少 3 幅、`E` 和 `F` 的区别与自由度、八点法为什么要归一化、`Z=fB/d` 误差为什么按平方增长、`recoverPose` 的 `t` 方向。**数学推导不是背诵重点**：投影链、误差传播、RANSAC 公式先记结论；面试追问或调参卡住时，再翻折叠块看推导。不做算法工程师，学这些数学的用处是能算量纲、估算误差、设计标定采集方案、判断“数据不够还是参数错了”。

要点：

- **机器人/自动驾驶**：标定 + 双目/深度相机测距；基线、焦距、分辨率决定能测多远、多准。
- **工业测量/手眼标定**：棋盘格标定、去畸变、像素当量换算；标定误差会直接变成尺寸误差。
- **AR/视觉定位**：位姿估计、单应性、极线约束；内点率与重投影误差是验收指标。
- **消费电子/多摄**：每颗镜头单独标定，变焦/换镜头/改分辨率都要重算或缩放内参。
- **可以先跳过**：张正友闭式公式、对极几何推导、误差传播微分；先记结论、手算和 API 行为，需要时再点开。

## 针孔相机模型：四步链与 K[R|t]

针孔相机只保留一个理想化假设：所有光线都穿过同一点（光心），并落在光心后方距离为焦距的平面上。真实镜头复杂得多，但只要畸变被单独建模并校正，剩下的投影关系就完全由这个模型描述。把一次成像拆成四步，每一步只做一件事：世界坐标 → 相机坐标（外参 `R,t`）→ 归一化平面（透视除法）→ 像素坐标（内参 `K` 与畸变）。合并起来就是：

$$
K=\begin{bmatrix}f_x&0&c_x\\0&f_y&c_y\\0&0&1\end{bmatrix}, \qquad
s\begin{bmatrix}u\\v\\1\end{bmatrix}=K[R\mid t]\mathbf{P}_w
$$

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

外参由一个旋转矩阵 R 和一个平移向量 t 组成。世界点用齐次坐标表示，先旋转再平移得到相机坐标；这里的 t 是**世界原点在相机坐标系中的位置**，相机光心满足 `t = -R·C`，所以 `C = -Rᵀt`。旋转 3 个自由度、平移 3 个自由度，合起来是 6 自由度；若 `Zc ≤ 0`，说明点落在相机后方，必须剔除。第二步是透视除法：把所有光线与平面 `Zc=1` 求交，得到归一化坐标 `(x, y)`。它只保留“光线方向”，与深度无关：`(2Xc, 2Yc, 2Zc)` 与 `(Xc, Yc, Zc)` 得到同一个 `(x, y)`。这正是单目相机丢失深度的根源，也解释了为什么一个像素不能唯一确定一个三维点，只能确定一条射线。完整矩阵与公式在折叠块里。

### 归一化→像素（③→④）

传感器把归一化坐标按像素尺寸离散化。x 方向焦距为 `fx`（单位：像素），y 方向为 `fy`，主点为 `(cx, cy)`。`fx`、`fy` 之所以是像素而不是毫米，是因为它们已经把“物理焦距 ÷ 像元尺寸”吸收进去了：全画幅传感器宽 36 mm、图像宽 1920 px 时，像元尺寸 `sx=36/1920=0.01875` mm/px；装 24 mm 镜头时 `fx=24/0.01875=1280` px。若把图像缩小到 960 px 宽，`fx` 必须同步变成 640；**内参永远与分辨率绑定**，这是工程上最常见的错配之一。多数相机 `fx≈fy`，`cx≈W/2`、`cy≈H/2`；OpenCV 的标定模型把倾斜因子（skew）固定为 0，只估计这 4 个内参。轴长、主点与像素当量的完整推导在折叠块里。

### 四步合并：`K[R|t]` 与手算投影

把两步合起来，就得到 OpenCV 文档中的核心等式 `s·[u v 1]ᵀ = K[R|t][Xw Yw Zw 1]ᵀ`。左侧的 `s` 就是 `Zc`。把 K 与 `[R|t]` 乘在一起得到 3×4 投影矩阵，共 11 个自由度：6 个外参、4 个内参、1 个整体尺度。

**手算**：设 `K=[[800,0,320],[0,800,240],[0,0,1]]`，相机光心在 `(100,0,0)` mm，朝向不变，于是 `R=I`、`t=(-100,0,0)` mm。世界点 `Pw=(0,0,400)` mm：相机坐标 `(-100,0,400)`；归一化 `(-0.25,0)`；像素 `u=800×(-0.25)+320=120`、`v=800×0+240=240`。相机右移 100 mm，像点从主点 `(320,240)` 左移到 `(120,240)`，移动量恰好是 `fx·ΔX/Z=800×100/400=200` px。这个“横向位移与深度成反比”的关系，正是双目视差的共同源头。

<details>
<summary>数学推导（可选看）：四步投影链、内参像素化与手算</summary>

**外参。** 世界点用齐次坐标 `P_w=(X_w,Y_w,Z_w,1)ᵀ`，则相机坐标为：

$$
\mathbf{X}_c = R\mathbf{X}_w + \mathbf{t}, \qquad
\begin{bmatrix}X_c\\Y_c\\Z_c\end{bmatrix}
=
\begin{bmatrix}r_{11}&r_{12}&r_{13}\\r_{21}&r_{22}&r_{23}\\r_{31}&r_{32}&r_{33}\end{bmatrix}
\begin{bmatrix}X_w\\Y_w\\Z_w\end{bmatrix}
+
\begin{bmatrix}t_x\\t_y\\t_z\end{bmatrix}
$$

这里的 t 是世界原点在相机坐标系中的位置。相机光心满足 `R C + t = 0`，故 `C = -Rᵀt`；也可写成 `X_c = R(X_w - C)`。旋转 3 个自由度、平移 3 个自由度，合起来是 6 自由度。若 `Zc ≤ 0`，必须剔除。

**透视除法。** 把所有光线与平面 `Zc=1` 求交：

$$
x=\frac{X_c}{Z_c},\qquad y=\frac{Y_c}{Z_c}
$$

`(x,y)` 称为归一化坐标，只保留光线方向，与深度无关；这正是单目相机丢失深度的根源。

**内参。** 传感器把归一化坐标按像素尺寸离散化：

$$
u=f_x x+c_x,\qquad v=f_y y+c_y,\qquad
K=\begin{bmatrix}f_x&0&c_x\\0&f_y&c_y\\0&0&1\end{bmatrix}
$$

`fx`、`fy` 把“物理焦距 ÷ 像元尺寸”吸收进去了：

$$
f_x=\frac{f_{\text{mm}}}{s_x},\qquad s_x=\frac{\text{sensor width}}{\text{image width}}
$$

手算：全画幅传感器宽 36 mm、图像宽 1920 px，像元 `sx=36/1920=0.01875` mm/px；24 mm 镜头 `fx=24/0.01875=1280` px；缩到 960 px 宽则 `fx=640`。OpenCV 固定 skew 为 0，只估计 4 个内参。

**四步合并。** 完整矩阵：

$$
s\begin{bmatrix}u\\v\\1\end{bmatrix}
=
\begin{bmatrix}f_x&0&c_x\\0&f_y&c_y\\0&0&1\end{bmatrix}
\begin{bmatrix}r_{11}&r_{12}&r_{13}&t_x\\r_{21}&r_{22}&r_{23}&t_y\\r_{31}&r_{32}&r_{33}&t_z\end{bmatrix}
\begin{bmatrix}X_w\\Y_w\\Z_w\\1\end{bmatrix}
$$

左侧的 s 就是 `Zc`。K 与 `[R|t]` 相乘得 3×4 投影矩阵，共 11 个自由度：6 外参、4 内参、1 整体尺度。

**手算。** `K=[[800,0,320],[0,800,240],[0,0,1]]`，相机光心 `(100,0,0)` mm，朝向不变，`R=I`、`t=(-100,0,0)` mm。世界点 `Pw=(0,0,400)` mm：

- 相机坐标：`Xc=(-100,0,400)`；
- 归一化：`(-0.25,0)`；
- 像素：`u=800×(-0.25)+320=120`、`v=800×0+240=240`。

相机右移 100 mm，像点从主点 `(320,240)` 左移到 `(120,240)`，移动量恰好是 `fx·ΔX/Z=800×100/400=200` px。

</details>

## 镜头畸变：径向与切向多项式

针孔模型预测直线仍然是直线，但真实广角镜头的边角会把直线掰弯：这是**径向畸变**；镜头组与传感器不完全平行时，还会出现**切向畸变**。OpenCV 在归一化坐标上建模，先畸变、再乘 K；`distCoeffs` 的顺序是 `(k1, k2, p1, p2, k3)`，如果只传 4 个元素就表示 `k3=0`；更高阶模型可包含 `(k4,k5,k6)` 有理项、薄棱镜项 `(s1..s4)` 与传感器倾斜 `(τx,τy)`，按 4、5、8、12、14 个元素区分。日常标定用 5 参数已经足够，**千万不要把 `(k1,k2,k3,p1,p2)` 当顺序**。

物理直觉：`k1<0` 时离中心越远放大率越小，直线向外鼓成“桶形（barrel）”，广角镜头常见；`k1>0` 时直线向内收成“枕形（pincushion）”，长焦镜头偶见；`p1,p2` 由装配偏心引起，表现为图像沿某个方向轻微“歪斜”，量级通常只有几个像素。多项式、手算与去畸变细节在折叠块里。

**手算**：取归一化角点 `(0.8,0.6)`，`r²=1`，`k1=-0.28`、`k2=0.08`、`k3=0`、`p1=0.002`、`p2=-0.001`，`fx=fy=800`，主点 `(320,240)`。径向因子 `1-0.28+0.08=0.80`，故 `xr=0.64`、`yr=0.48`；切向项合计约 `(-0.00036, 0.00248)`；畸变坐标约 `(0.63964,0.48248)`，像素约 `(831.7,626.0)`。不做畸变时该角点应落在 `(960,720)`；负 `k1` 把它向中心拉回，x 方向约 128 px、y 方向约 94 px，切向项只贡献不到 2 px。

广角图去畸变后四角会“展开”出黑边：`cv2.undistort` 用迭代法反解，`cv2.getOptimalNewCameraMatrix` 的 `alpha` 控制保留多少黑边（0 裁剪、1 保留黑边）；工程上常用 `initUndistortRectifyMap` + `remap` 预计算映射表，避免每帧重复计算。

<details>
<summary>数学推导（可选看）：径向/切向多项式、参数顺序与手算</summary>

在归一化坐标上建模，先畸变、再乘 K：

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

其中 `(xd,yd)` 是畸变后的归一化坐标，最终像素为 `u=fx·xd+cx`、`v=fy·yd+cy`。

**参数顺序。** OpenCV 的 `distCoeffs` 顺序是 `(k1,k2,p1,p2,k3)`；4 个元素表示 `k3=0`；更高阶可包含 `(k4,k5,k6)`、薄棱镜 `(s1..s4)` 与倾斜 `(τx,τy)`，按 4、5、8、12、14 个元素区分。不要把 `(k1,k2,k3,p1,p2)` 当顺序。

**手算。** 取归一化角点 `(0.8,0.6)`，`r²=1`，`k1=-0.28`、`k2=0.08`、`k3=0`、`p1=0.002`、`p2=-0.001`，`fx=fy=800`，主点 `(320,240)`。

- 径向因子：`1-0.28+0.08=0.80`，故 `xr=0.64`、`yr=0.48`。
- 切向项：`2p1xy=2×0.002×0.8×0.6=0.00192`，`p2(r²+2x²)=-0.001×(1+1.28)=-0.00228`，合计 `Δx=-0.00036`。
- 同理 `Δy=0.002×(1+0.72)+2×(-0.001)×0.48=0.00344-0.00096=0.00248`。
- 畸变坐标：`(0.63964,0.48248)`；像素约 `(831.7,626.0)`。

不做畸变时该角点应落在 `(960,720)`，负 k1 把它向中心拉回，x 方向约 128 px、y 方向约 94 px，切向项只贡献不到 2 px。`cv2.undistort` 用迭代法反解；`getOptimalNewCameraMatrix` 的 `alpha` 控制保留多少黑边（0 裁剪、1 保留黑边）；工程上常用 `initUndistortRectifyMap` + `remap` 预计算映射表。

</details>

## 张正友棋盘格标定：单应性约束解内参

标定的目标是求 K 与畸变系数。张正友方法只需一块已知尺寸的平面棋盘格：令 `Zw=0`，用 `findChessboardCorners` 找内角点，把“三维标定”降成“平面单应性”问题。每个视角先估一个单应性 `H`；旋转矩阵的列向量必须互相正交且长度为 1，这两条性质换成只含 K 的约束：

$$
h_1^T B h_2=0, \qquad h_1^T B h_1=h_2^T B h_2, \qquad B=K^{-T}K^{-1}
$$

B 对称且整体尺度无关，只有 5 个独立自由度；每幅视图提供 2 个线性方程，所以**理论最少 3 幅视图**。求得 B 后可以闭式分解出内参初值，OpenCV 再把内参、畸变与每幅视图的 R、t 一起做非线性重投影优化。实际拍 10~20 幅并覆盖四角，以抵抗噪声与畸变耦合。完整推导、闭式公式与手算例题在折叠块里，日常记住“平面 → 单应 → 两条正交约束 → B → K → LM 细化”这条链即可。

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

棋盘格平面上的点可以写成 `(X,Y,0,1)`，代入投影公式后 `r3` 项消失，得到 `H=λK[r1 r2 t]`。令 `H=[h1 h2 h3]`，由于 H 与 λH 等价，可写成 `[h1 h2 h3]=λK[r1 r2 t]`，于是 `r1=K⁻¹h1/λ`、`r2=K⁻¹h2/λ`。把 `r1`、`r2` 用 `K⁻¹h1`、`K⁻¹h2` 代入“正交”和“等长”两条性质，就得到上面的 `h1ᵀBh2=0` 与 `h1ᵀBh1=h2ᵀBh2`。把 B 的 6 个元素排成向量 b，两条约束对 b 都是线性的；每视图 2 个方程，堆叠 `A·b=0`，SVD 取零空间即可。理论最少 3 幅，实际 10~20 幅并覆盖四角。

### 从 B 闭式解出 K，再非线性细化

在零倾斜（skew 为 0）的 OpenCV 模型下，令 B 的估计值（尺度任意）为已知，可按闭式还原内参：先算 `D=B11·B22−B12²`，再依次得到 `cy`、`λ`、`fx`、`fy`、`cx`；这些公式对 B 的整体缩放不敏感。求得初值后，OpenCV 最小化所有视图、所有角点的重投影误差，`calibrateCamera` 返回的 `rms` 就是该误差的均方根。通常 RMS 小于 0.5 px 已可用；若某幅视图误差明显偏大，多半是角点误检或棋盘格在画面边缘被裁切。闭式公式、非线性目标与完整手算在折叠块里。

### 真实标定流水线

下面是最小可用的棋盘格标定代码。注意 `patternSize` 是**内角点个数**（列数、行数），不是黑白方格数；一块 8×6 格的棋盘，内角点是 7×5。代码额外打印了逐视图重投影误差并保存 `calib.npz`，方便后面的诊断与复现。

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
    if img is None:
        continue
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    ok, corners = cv2.findChessboardCorners(gray, pattern, None)
    if not ok:
        print("跳过未检出棋盘格:", path)
        continue
    corners = cv2.cornerSubPix(gray, corners, (11, 11), (-1, -1), criteria)
    objpoints.append(objp)
    imgpoints.append(corners.reshape(-1, 1, 2))

if len(objpoints) < 3:
    raise SystemExit("有效视图不足 3 张；检查 patternSize、棋盘清晰度与遮挡")

rms, K, dist, rvecs, tvecs = cv2.calibrateCamera(
    objpoints, imgpoints, gray.shape[::-1], None, None)
print("RMS(px):", round(float(rms), 4))
print("K:\n", np.round(K, 2))
print("dist:", np.round(dist.ravel(), 3))

# 逐视图重投影误差：某张明显偏大，多半是角点误检或被裁切
for i, (op, ip) in enumerate(zip(objpoints, imgpoints)):
    proj, _ = cv2.projectPoints(op, rvecs[i], tvecs[i], K, dist)
    err = cv2.norm(ip, proj, cv2.NORM_L2) / np.sqrt(len(proj))
    print(f"view {i:02d}: {err:.3f} px")

np.savez("calib.npz", K=K, dist=dist,
         rvecs=np.array(rvecs), tvecs=np.array(tvecs))
```

标定完成后保存 K 与畸变向量，后续去畸变、位姿估计与双目校正都复用；变焦或换镜头需重标，仅改分辨率时按比例缩放内参、畸变系数不变。若棋盘格检出困难，可检查光照/反光、换 `findChessboardCornersSB`（先确认当前 OpenCV 版本提供该函数；较新 4.x 有，对模糊与大角度更稳），或改用圆点标定板。

<details>
<summary>数学推导（可选看）：张正友标定的单应性、两条约束、闭式解与手算</summary>

**单应性。** 棋盘格平面上的点写成 `(X,Y,0,1)ᵀ`，代入投影公式：

$$
s\begin{bmatrix}u\\v\\1\end{bmatrix}
=K\begin{bmatrix}r_1&r_2&r_3&t\end{bmatrix}
\begin{bmatrix}X\\Y\\0\\1\end{bmatrix}
=K\begin{bmatrix}r_1&r_2&t\end{bmatrix}
\begin{bmatrix}X\\Y\\1\end{bmatrix}
=H\begin{bmatrix}X\\Y\\1\end{bmatrix}
$$

记 `H=[h1 h2 h3]`，由于 H 与 λH 等价，可写成：

$$
[h_1\ h_2\ h_3]=\lambda K[r_1\ r_2\ t],\qquad
r_1=\frac{1}{\lambda}K^{-1}h_1,\quad r_2=\frac{1}{\lambda}K^{-1}h_2
$$

旋转矩阵的列向量互相正交且长度均为 1，代入得：

$$
h_1^T K^{-T}K^{-1}h_2=0,\qquad
h_1^T K^{-T}K^{-1}h_1=h_2^T K^{-T}K^{-1}h_2
$$

令 `B=K⁻ᵀK⁻¹`。B 对称且整体尺度无关，只有 5 个独立自由度；把 6 个元素排成 `b=(B11,B12,B22,B13,B23,B33)ᵀ`，两条约束对 b 线性。每视图 2 个方程，理论最少 3 幅；实际拍 10~20 幅并覆盖四角。

**闭式解。** 零倾斜模型下，令 B 的估计值（尺度任意）已知。记：

$$
D=B_{11}B_{22}-B_{12}^2
$$

则：

$$
c_y=\frac{B_{12}B_{13}-B_{11}B_{23}}{D},\qquad
\lambda=B_{33}-\frac{B_{13}^2+c_y\left(B_{12}B_{13}-B_{11}B_{23}\right)}{B_{11}}
$$

$$
f_x=\sqrt{\frac{\lambda}{B_{11}}},\qquad
f_y=\sqrt{\frac{\lambda B_{11}}{D}},\qquad
c_x=-\frac{B_{13}f_x^2}{\lambda}
$$

它们对 B 的整体缩放不敏感：B 放大 s 倍，λ 也放大 s 倍，比值不变。

**非线性细化。** 求得初值后，OpenCV 最小化重投影误差：

$$
\min_{K,\{k_i,p_i\},\{R_j,t_j\}}\ \sum_{j}\sum_{i}\left\lVert \mathbf{p}_{ij}-\pi\!\left(K,\text{dist},R_j,t_j,\mathbf{P}_i\right)\right\rVert^2
$$

其中 π 是含畸变的投影函数。`rms` 是该误差的均方根；通常小于 0.5 px 已可用。

**手算。** 取 `K=[[1000,0,500],[0,1000,300],[0,0,1]]`，棋盘格绕 y 轴转 30°，平移 `t=(0,0,2)`。旋转列 `r1=(cos30°,0,−sin30°)=(0.8660,0,−0.5)`、`r2=(0,1,0)`，于是：

$$
h_1=Kr_1=(616,-150,-0.5)^T,\quad
h_2=Kr_2=(0,1000,0)^T,\quad
h_3=K\mathbf{t}=(1000,600,2)^T
$$

`B=K⁻ᵀK⁻¹` 为 `[[1e-6,0,-5e-4],[0,1e-6,-3e-4],[-5e-4,-3e-4,1.34]]`。验证正交约束：

- `h1ᵀBh2 = 616×0 + (-150)×0.001 + (-0.5)×(-0.3) = -0.15 + 0.15 = 0`；
- `h1ᵀBh1 ≈ 0.99996`，`h2ᵀBh2 = 1000×0.001 = 1`，两者在数值误差内相等。

再按闭式反解：`D=1e-12`、`cy=300`、`λ=1`，于是 `fx=fy=1000`、`cx=500`，与设定的 K 完全一致。这个例子同时说明了约束为什么成立、公式为什么能还原参数。

</details>

## 对极几何：本质矩阵与基础矩阵

单目图像丢失深度，但两颗相机从不同位置观察同一场景时，匹配点之间会被一个几何约束联系起来。**对极几何**描述的就是这种约束：左图一个像素的匹配点，一定落在右图的一条直线上。它把二维搜索降为一维，是 SfM、SLAM、双目校正与立体匹配的共同基础。矩阵形式与核心关系：

$$
E=[\mathbf{t}]_\times R, \qquad
F=K_2^{-T}EK_1^{-1}, \qquad
\mathbf{x}_2^T F\,\mathbf{x}_1=0
$$

E 只依赖相对位姿：`det E=0`（秩为 2），两个非零奇异值相等（形如 `(σ,σ,0)`）；自由度从 9 降到 5（旋转 3 + 平移方向 2，平移长度不可观）。F 把像素点映成另一幅图中的极线：`l2=F·x1`、`l1=Fᵀ·x2`；F 同样秩为 2、`det F=0`，自由度是 7（8 个矩阵元素减尺度，再减一个秩约束）。极点是零空间向量：`F·e1=0`、`Fᵀ·e2=0`；所有极线分别经过 e1 或 e2。点 `(u,v)` 到极线 `au+bv+c=0` 的像素距离必须除以 `sqrt(a²+b²)`，否则 F 的整体缩放会改变距离。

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

**手算**：设 `R=I`、`t=(-1,0,0)`，两台相机内参相同，`K=[[500,0,320],[0,500,240],[0,0,1]]`。则 `E=[t]×R` 只有 `(2,3)` 与 `(3,2)` 两项非零；`F=K⁻ᵀEK⁻¹` 变为 `[[0,0,0],[0,0,0.002],[0,-0.002,0]]`。相机 2 的光心在相机 1 系中为 `(1,0,0)`，基线与 x 轴平行，两个极点都是 x 方向的无穷远点，所以极线是水平的。取左图像素 `(420,340)`，其极线为 `0.002v-0.68=0`，即 `v=340`。对应三维点 `X1=(1,1,5)` 在右图投到 `(320,340)`，恰好落在 `v=340` 上。若右图候选点是 `(320,350)`，它到极线的距离为 10 px：虽然只差 10 px，但已经明显偏离极线；八点法与 RANSAC 正是用这种几何残差来筛选匹配。完整推导与算例在折叠块里。

### 从共面约束推出 `E=[t]×R`

设相机 1 为参考系，相机 2 的位姿为 R、t，同一物点满足 `X2=R·X1+t`。于是 `X2-t=R·X1`：向量 t、X2、R·X1 三者共面，都躺在极平面 `O1O2X` 内。用叉积表示共面条件，得到 `X2ᵀ[t]×R·X1=0`（其中 `[t]×` 是 t 的反对称矩阵）。对归一化坐标 `x1=X1/Z1`、`x2=X2/Z2`，有 `x2ᵀE·x1=0`。这就是本质矩阵 E 的来历；完整展开与像素化推导在折叠块里。

### 像素化：基础矩阵 F

实际拿到的是像素坐标 `x1px=K1·x1`、`x2px=K2·x2`。代入并左乘 `K2⁻ᵀ`、右乘 `K1⁻¹`，得到 `x2pxᵀF·x1px=0`、`F=K2⁻ᵀEK1⁻¹`。F 把像素点映成另一幅图中的极线：`l2=F·x1px`、`l1=Fᵀ·x2px`。若极线在齐次坐标下写成 `l=(a,b,c)`，则直线方程为 `au+bv+c=0`，点到直线的像素距离为 `|au+bv+c|/sqrt(a²+b²)`。极点是零空间向量：`F·e1=0`、`Fᵀ·e2=0`；所有极线分别经过 e1 或 e2。F 秩为 2、`det F=0`，自由度 7。

<details>
<summary>数学推导（可选看）：共面约束、E/F 关系、极线距离与平行双目手算</summary>

**共面约束。** 设相机 1 为参考系，相机 2 的位姿为 R、t，同一物点满足：

$$
\mathbf{X}_2=R\mathbf{X}_1+\mathbf{t}
$$

于是 `X2−t=R·X1`：向量 t、X2、R·X1 三者共面，都躺在极平面 `O1O2X` 内。用叉积表示共面条件，`t×X2` 与 X2 和 R·X1 都垂直，因此：

$$
(R\mathbf{X}_1)^T\left([\mathbf{t}]_\times\mathbf{X}_2\right)=0
$$

又因为 `R·X1=X2−t`，代入得：

$$
\mathbf{X}_2^T[\mathbf{t}]_\times R\,\mathbf{X}_1=0,\qquad
[\mathbf{t}]_\times=
\begin{bmatrix}0&-t_z&t_y\\t_z&0&-t_x\\-t_y&t_x&0\end{bmatrix}
$$

定义本质矩阵：

$$
E=[\mathbf{t}]_\times R
$$

对归一化坐标 `x1=X1/Z1`、`x2=X2/Z2`，有：

$$
\mathbf{x}_2^T E\,\mathbf{x}_1=0
$$

E 只依赖相对位姿：`det E=0`（秩为 2），两个非零奇异值相等（形如 `(σ,σ,0)`）；自由度 5（旋转 3 + 平移方向 2，平移长度不可观）。`findEssentialMat` 用 5 点算法配合 RANSAC 估计 E。

**基础矩阵。** 实际拿到像素坐标 `x1px=K1·x1`、`x2px=K2·x2`。代入并左乘 `K2⁻ᵀ`、右乘 `K1⁻¹`：

$$
\mathbf{x}_{2,\text{px}}^T F\,\mathbf{x}_{1,\text{px}}=0,\qquad
F=K_2^{-T}E K_1^{-1}
$$

F 把像素点映成另一幅图中的极线：

$$
l_2=F\mathbf{x}_{1,\text{px}},\qquad l_1=F^T\mathbf{x}_{2,\text{px}}
$$

若极线写成 `l=(a,b,c)`，直线方程为 `au+bv+c=0`，点到直线的像素距离为：

$$
\mathrm{dist}=\frac{\lvert au+bv+c\rvert}{\sqrt{a^2+b^2}}
$$

F 秩为 2、`det F=0`，自由度 7；极点是零空间向量 `F e1=0`、`Fᵀe2=0`。

**平行双目手算。** 设 `R=I`、`t=(-1,0,0)`，两台相机内参相同，`K=[[500,0,320],[0,500,240],[0,0,1]]`。则：

$$
E=[\mathbf{t}]_\times R=\begin{bmatrix}0&0&0\\0&0&1\\0&-1&0\end{bmatrix}
$$

相机 2 的光心在相机 1 系中为 `C2=-Rᵀt=(1,0,0)`，基线与 x 轴平行；两个极点都是 x 方向的无穷远点，所以极线水平。计算 F：

$$
F=K^{-T}EK^{-1}=\begin{bmatrix}0&0&0\\0&0&0.002\\0&-0.002&0\end{bmatrix}
$$

取左图像素 `(420,340)`，其归一化坐标为 `(0.2,0.2)`。极线：

$$
l_2=F\begin{bmatrix}420\\340\\1\end{bmatrix}
=\begin{bmatrix}0\\0.002\\-0.68\end{bmatrix}
\ \Rightarrow\ 0.002v-0.68=0\ \Rightarrow\ v=340
$$

对应三维点 `X1=(1,1,5)`，则 `X2=X1+t=(0,1,5)`，投到右图为 `(320,340)`，恰好落在 `v=340` 上。若右图候选点是 `(320,350)`，它到极线的距离为：

$$
\frac{\lvert 0.002\times350-0.68\rvert}{\sqrt{0.002^2}}=10\ \text{px}
$$

距离计算必须除以 `sqrt(a²+b²)`：F 的整体缩放会改变分子，却不应改变几何距离。

</details>

## 归一化八点法与鲁棒估计

### 八点线性方程

把 `x1=(u1,v1,1)`、`x2=(u2,v2,1)` 展开 `x2ᵀF·x1=0`，每对匹配点得到一条线性方程，F 的 9 个元素拉成向量 f，每对点贡献一行 `A_i·f=0`；8 对点得到 8×9 的 A，零空间给出初始解（多于 8 点用最小奇异向量）。对水平极线那组 F，方程退化为 `v2−v1=0`：这正是“校正后同名点纵坐标相等”。展开式在折叠块里。

### 为什么必须归一化

像素坐标常在几百量级，二次项达到 10⁵，而常数项只有 10⁰；A 的各列尺度相差五个数量级，条件数极差，直接做 SVD 会在数值噪声下得到毫无意义的 F。**Hartley 归一化**的做法是：对每幅图的点集先减去质心，再除以平均距离，使平均距离变为 √2；用归一化坐标估计 `F~` 后还原 `F=T2ᵀF~T1`。最后把 F 的奇异值做 `diag(σ1,σ2,0)` 截断，强制满足 `det F=0` 与秩 2。OpenCV 的 `findFundamentalMat` 在内部已经做了归一化与秩约束；如果你手写八点法，这两步必须补上。完整公式在折叠块里。

### 退化构型与鲁棒估计

- **所有匹配点共面**：平面上的点可由一个单应性 H 解释，F 不唯一，应改用单应性估计。
- **纯旋转（t=0）**：E=0，没有基线，无法恢复深度。
- **小基线 / 远距离**：三角化条件差，深度误差大；应增加基线或改用其他传感器。
- **前向运动**：极点在图像中心附近、极线呈放射状，匹配方向不稳定。
- **外点比例高**：普通最小二乘会被带偏，应使用 RANSAC：随机抽 8 点（或 5 点求 E）拟合、统计内点、迭代取优、再用内点重估；`ransacReprojThreshold` 与 `threshold` 以像素为单位，通常从 1~3 px 起步。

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

`recoverPose` 返回的 R、t 满足 `X2=R·X1+t`，且 `||t||=1`；它用手性检查从四个候选解中选出物点位于两相机前方的那个。若 t 方向与预期相反，先检查是否把“相机 1 在相机 2 系中的位置”记反了。工程上可用 `cv2.triangulatePoints` 三角化高置信匹配，检查 `Z>0` 作为方向自检。`findEssentialMat` 用归一化坐标，必须传 K；`findFundamentalMat` 用像素坐标，不传 K。两者都要配合 RANSAC 和掩膜。

<details>
<summary>数学推导（可选看）：八点法线性方程、Hartley 归一化与秩 2 约束</summary>

把 `x1=(u1,v1,1)`、`x2=(u2,v2,1)` 展开 `x2ᵀF x1=0`，得到每对匹配点的一条线性方程：

$$
u_2u_1f_{11}+u_2v_1f_{12}+u_2f_{13}
+v_2u_1f_{21}+v_2v_1f_{22}+v_2f_{23}
+u_1f_{31}+v_1f_{32}+f_{33}=0
$$

把 F 的 9 个元素拉成 f，每对点贡献一行 `A_i f=0`；8 对点得到 8×9 的 A，零空间给出初始解（多于 8 点用最小奇异向量）。对水平极线的 F，方程退化为 `v2−v1=0`：这正是“校正后同名点纵坐标相等”。

**为什么必须归一化。** 像素坐标常在几百量级，二次项达到 10⁵，而常数项只有 10⁰；A 的各列尺度相差五个数量级，条件数极差，直接做 SVD 会在数值噪声下得到毫无意义的 F。**Hartley 归一化**：对每幅图的点集先减去质心，再除以平均距离，使平均距离变为 √2；用归一化坐标估计 `F~` 后还原：

$$
\tilde{\mathbf{x}}=T\mathbf{x},\qquad
\tilde F=\text{eight-point}(\tilde{\mathbf{x}}_1,\tilde{\mathbf{x}}_2),\qquad
F=T_2^T\tilde F T_1
$$

最后把 F 的奇异值做 `diag(σ1,σ2,0)` 截断，强制满足 `det F=0` 与秩 2。OpenCV 的 `findFundamentalMat` 在内部已经做了归一化与秩约束；手写八点法时这两步必须补上。

**退化构型。** 所有匹配点共面时，平面上的点可由一个单应性 H 解释，F 不唯一；纯旋转（t=0）时 E=0，没有基线；小基线/远距离时三角化条件差；前向运动时极线呈放射状，匹配方向不稳定。外点比例高时使用 RANSAC，随机抽 8 点（或 5 点求 E）拟合、统计内点、迭代取优、再用内点重估。

</details>

## 双目视差与深度：`Z=fB/d` 与误差传播

对极几何告诉我们“同名点落在哪条线上”；双目立体匹配则把这条线进一步压缩成一个搜索区间。当两台相机经过**极线校正**、光轴平行、基线沿 x 方向且图像行对齐时，同名点的纵坐标相同，只剩一个未知量：视差 d。这时深度有极其简洁的闭式解：

$$
Z=\frac{fB}{d}, \qquad
\delta Z\approx\frac{Z^2}{fB}\,\delta d, \qquad
\frac{\delta Z}{Z}=\frac{\delta d}{d}
$$

其中 f 必须用**像素焦距**，B 用与 Z 相同的长度单位，d 用像素。若 `f=800` px、`B=0.12` m，则 `fB=96` px·m；`d=48` px 时 `Z=96/48=2` m。注意远近关系是反比：视差越大越近，视差越小越远。当物点在无穷远时 `d→0`；因此**远距离目标只占极少的视差像素**，这是双目测距距离分辨率的根本限制。相对深度误差等于相对视差误差：要让 8 m 与 2 m 处相对误差相同，视差精度需提高 4 倍；而 d 随距离反比缩小，故绝对误差按 `Z²` 增长。推导与 `numDisparities` 的定量关系在折叠块里。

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

`Z=fB/d` 对 d 求导得 `∂Z/∂d=-fB/d²=-Z²/(fB)`，所以视差误差 `δd` 会被放大为 `δZ≈Z²δd/(fB)`；相对误差更直观：`δZ/Z=δd/d`。**相对深度误差等于相对视差误差**。要让 8 m 与 2 m 处相对误差相同，视差精度需提高 4 倍；而 d 随距离反比缩小，故绝对误差按 `Z²` 增长。**手算表**：取 `f=800` px、`B=0.12` m，故 `fB=96` px·m，取 `δd=0.25` px（SGBM 输出以 1/16 px 为定点步长，但真实匹配误差远大于量化步长，0.25~0.5 px 是较乐观的工程值）：

| 深度 Z / m | 视差 d=fB/Z / px | δZ（δd=0.25 px） | δZ（δd=0.5 px） | 相对误差（0.25 px） |
| --- | --- | --- | --- | --- |
| 1 | 96 | 2.6 mm | 5.2 mm | 0.26% |
| 2 | 48 | 1.04 cm | 2.08 cm | 0.52% |
| 4 | 24 | 4.17 cm | 8.33 cm | 1.04% |
| 8 | 12 | 16.7 cm | 33.3 cm | 2.08% |
| 16 | 6 | 66.7 cm | 1.33 m | 4.17% |

同一公式也指导硬件选型：基线 B 或焦距 f 加倍，误差减半，但前者增大设备、后者缩小视场。远距离测距需在基线、视场、分辨率与成本间折中。

### 视差搜索范围与 `numDisparities`

SGBM 的搜索范围由 `minDisparity` 与 `numDisparities` 决定：视差 d 落在 `[minDisparity, minDisparity+numDisparities)`。若已知最近可测深度 `Zmin`，则 `dmax=fB/Zmin`，`numDisparities` 必须严格大于 `dmax−minDisparity`，且必须是 16 的倍数。注意搜索范围左闭右开，末端取不到。以 `fB=96` px·m 为例：测到 0.5 m 需 `dmax=192`，应取 208（覆盖到 207）；若只取 128，0.76 m 以内会超出搜索范围。该值越大耗时与内存越高，应按最近距离选取。真实双目流水线依次为：单目标定 → 双目标定 → 极线校正 → 匹配 → 视差转深度：

| 阶段 | 关键 API | 要点 |
| --- | --- | --- |
| 单目标定 | `cv2.calibrateCamera` | 两相机分别得到 K1、d1 与 K2、d2 |
| 双目标定 | `cv2.stereoCalibrate` | 固定内参（`CALIB_FIX_INTRINSIC`），求 R、T、E、F |
| 极线校正 | `cv2.stereoRectify` | 返回 R1、R2、P1、P2、Q；常用 `CALIB_ZERO_DISPARITY` |
| 生成映射 | `cv2.initUndistortRectifyMap` + `cv2.remap` | 左右图分别重映射，确保同一行对应同一物点 |
| 立体匹配 | `cv2.StereoSGBM_create().compute` | 输出定点视差，除以 16 得到像素 |
| 深度换算 | `Z=fB/d` 或 `cv2.reprojectImageTo3D` | 单位一致；先剔除无效视差 |

<details>
<summary>数学推导（可选看）：Z=fB/d、误差传播与 numDisparities 的推导</summary>

**视差公式。** 设左相机光心为原点，右相机光心在 `(B,0,0)`，两相机内参相同、R=I。空间点 `(X,Y,Z)` 在左右图中的横坐标分别为：

$$
u_L=f\frac{X}{Z}+c_x,\qquad
u_R=f\frac{X-B}{Z}+c_x
$$

两式相减，主点项与 X 项都抵消：

$$
d=u_L-u_R=f\frac{B}{Z}\qquad\Longrightarrow\qquad
Z=\frac{fB}{d}
$$

f 必须用像素焦距，B 用与 Z 相同的长度单位，d 用像素。`f=800` px、`B=0.12` m 时 `fB=96` px·m；`d=48` px 时 `Z=2` m。视差越大越近，视差越小越远；物点在无穷远时 `d→0`。

**误差传播。** `Z=fB/d` 对 d 求导：

$$
\frac{\partial Z}{\partial d}=-\frac{fB}{d^2}=-\frac{Z^2}{fB}
$$

若视差存在不确定度 `δd`（匹配误差、亚像素插值、噪声、遮挡等），忽略高阶项：

$$
\delta Z\approx\frac{Z^2}{fB}\,\delta d
$$

相对误差：

$$
\frac{\delta Z}{Z}=\frac{Z}{fB}\,\delta d=\frac{\delta d}{d}
$$

相对深度误差等于相对视差误差。f 或 B 加倍，误差减半；但基线增大设备、焦距缩小视场。

**搜索范围。** `d` 落在 `[minDisparity, minDisparity+numDisparities)`；若最近可测深度为 `Zmin`：

$$
d_{\max}=\frac{fB}{Z_{\min}},\qquad
\text{numDisparities}>d_{\max}-\text{minDisparity}
$$

且 `numDisparities` 必须是 16 的倍数。以 `fB=96` px·m 为例：测到 0.5 m 需 `dmax=192`，取 208（覆盖到 207）；若只取 128，0.76 m 以内会超出搜索范围。

</details>

## SGBM 匹配实战与代码

SGBM（Semi-Global Block Matching）在局部块匹配的代价上加入沿多个方向的平滑约束：相邻像素视差变化 1 的惩罚是 `P1`，变化超过 1 的惩罚是 `P2`，且要求 `P2>P1`。这样，弱纹理区域的视差会被邻域“传播”过来，而强边缘处的视差跳变只要付出一次 `P2` 的代价即可保留，比纯局部块匹配稳健得多。

| 参数 | 建议值 | 作用与失效边界 |
| --- | --- | --- |
| `numDisparities` | 16 的倍数，按 Zmin 计算 | 太小 → 近处无匹配；太大 → 慢且误匹配多 |
| `blockSize` | 奇数 3~11，常用 5 | 越大越平滑；太小对噪声敏感，太大丢细节 |
| `P1` | `8·c·k²` | 小跳变惩罚；c 是通道数（1 或 3），k 是 `blockSize` |
| `P2` | `32·c·k²` | 大跳变惩罚，必须大于 P1；越大越平滑 |
| `disp12MaxDiff` | 1 | 左右一致性检查；设为非正值会关闭检查 |
| `uniquenessRatio` | 5~15，常用 10 | 最优代价必须比次优好这个百分比，否则判无效 |
| `speckleWindowSize` | 50~200，常用 100 | 小连通块当散斑剔除；设 0 关闭 |
| `speckleRange` | 1~2 | 连通块内允许的视差差；内部会乘以 16 |

`compute` 返回 `CV_16S` 视差图，**数值已经乘了 16**；换算深度前必须除以 16.0。无效像素通常为负值或低于 `minDisparity`，不能直接代入 `Z=fB/d`。下面的脚本用合成双目对验证整条链路：生成纹理图，按 d=48 左移得到右图，SGBM 反求视差并核对 Z=2 m，同时验证前文投影、标定与对极几何的手算结果。

## 完整可运行代码与预期输出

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

说明：`calibrateCamera` 的 `rms` 是重投影误差均方根；12 个视角全部由真值投影生成，因此恢复出的内参应与真值一致。SGBM 输出在合成对上为 48 px（±0.1 px 内均属正常），验证了 `d=fB/Z` 与“视差图先除以 16”的约定。

## 面试高频与速查

**Q：针孔相机模型有哪四步？`fx` 为什么是像素而不是毫米？**
A：世界 → 相机（外参 R、t）→ 归一化平面（透视除法）→ 像素（内参 K 与畸变）。`fx=f_mm/sx`，其中 `sx` 是像元尺寸（传感器宽 ÷ 图像宽），所以 `fx` 已经把物理焦距换算成像素；改分辨率时 `fx`、`fy`、`cx`、`cy` 要同步缩放，畸变系数不变。

**Q：畸变系数的顺序是什么？桶形和枕形怎么对应 `k1` 的正负？**
A：OpenCV 顺序是 `(k1,k2,p1,p2,k3)`；只传 4 个表示 `k3=0`。`k1<0` 是桶形（广角，边缘被向内拉），`k1>0` 是枕形（长焦，边缘被向外推）；`p1,p2` 是切向畸变，来自镜头与传感器不平行，量级通常只有几像素。去畸变是逆映射，`undistort` 用迭代法，`alpha` 控制保留多少黑边。

**Q：张正友标定为什么理论最少 3 幅、实际要 10~20 幅？拿到什么结果算标定成功？**
A：平面棋盘格令 `Zw=0`，每幅视图给一个单应性；旋转列的正交与等长给出两条只含 K 的约束；B 有 5 个未知数，每视图 2 个方程，所以至少 3 幅。实际需要覆盖画面四角、倾斜姿态，抵抗噪声与畸变耦合；只正对拍中心会让内参病态。看 `rms`（一般 <0.5 px 可用）与逐视图误差，再看重投影残差分布；某幅误差明显大就剔除重拍。

**Q：`E` 和 `F` 有什么区别？为什么一个 5 自由度、一个 7 自由度？**
A：E 在归一化坐标下，只依赖相对位姿 `E=[t]×R`；平移长度不可观（整体尺度），旋转 3 + 平移方向 2 = 5 自由度。F 在像素坐标下，`F=K2⁻ᵀEK1⁻¹`，额外吸收两相机内参，9 个元素减 1 个尺度再减 1 个秩约束 = 7。两者都秩 2、`det=0`；`findEssentialMat` 要传 K，`findFundamentalMat` 不传。

**Q：`recoverPose` 返回的 `t` 方向怎么理解？方向反了怎么办？**
A：`recoverPose` 返回的 R、t 满足 `X2=R·X1+t`，即“相机 2 相对相机 1 的位姿”；`t` 是相机 1 光心在相机 2 系中的位置方向，不是相机 2 的世界坐标。用手性检查从四个候选解中选正深度解。若方向与预期相反，先检查是否把“相机 1 在相机 2 系中的位置”记反；用 `triangulatePoints` 检查 `Z>0` 可自检。

**Q：八点法为什么要 Hartley 归一化？为什么最后要强制秩 2？**
A：像素坐标量级大，展开后二次项到 10⁵、常数项到 10⁰，A 的条件数极差，直接 SVD 的零空间会被数值噪声带偏；Hartley 归一化先平移到质心、缩放到平均距离 √2，估完再还原。F 的理论秩是 2，估计值受噪声影响可能是满秩，需把奇异值截成 `(σ1,σ2,0)` 才满足极线几何。OpenCV 内部已经做了这两步。

**Q：哪些构型会让对极几何退化？为什么纯旋转恢复不了深度？**
A：所有匹配点共面（应由单应性解释）、纯旋转（t=0，E=0）、小基线/远距离（三角化条件差）、前向运动（极线呈放射状，匹配不稳）。纯旋转没有基线，两个视图之间只有旋转，射线方向不变，无法三角化出深度。工程上要保证场景有深度变化、有足够平移，并用 RANSAC 选内点。

**Q：双目 `Z=fB/d` 里单位怎么统一？为什么远距离误差按平方增长？**
A：f 用像素焦距，B 用与 Z 相同的长度单位，d 用像素；`f=800` px、`B=0.12` m 时 `fB=96` px·m，得到米。`Z` 对 `d` 的导数是 `-Z²/(fB)`，所以 `δZ≈Z²δd/(fB)`，绝对误差随 Z² 增长；相对误差等于 `δd/d`。远距离测距需要更大基线或更长焦距，或者更高分辨率的视差。

**Q：`numDisparities` 怎么定？SGBM 输出为什么要除以 16？**
A：先由最近可测深度算 `dmax=fB/Zmin`，`numDisparities` 要严格大于 `dmax` 且取 16 的倍数（搜索范围左闭右开，留余量）。SGBM 输出 `CV_16S`，数值是视差的 16 倍定点表示，必须 `disp=raw/16.0`；无效像素是负值或低于 `minDisparity`，不能直接代入 `Z=fB/d`。

**Q：标定 RMS 很小，但去畸变后画面边缘还是弯的，可能是什么原因？**
A：棋盘格姿态太单一，只覆盖中心、缺少倾斜与四角；径向畸变与焦距耦合，小 RMS 只说明对已采集角点拟合好，不代表全图正确。增加视图、覆盖边缘、检查每视图误差，必要时用 `findChessboardCornersSB` 或圆点板；变焦/换镜头要重标。

**一句话记住**：

- 四步链：世界 → 相机 → 归一化 → 像素；`fx` 是像素焦距，随分辨率缩放；畸变顺序 `(k1,k2,p1,p2,k3)`，`k1<0` 桶形、`k1>0` 枕形，去畸变黑边用 `alpha` 控制。
- 张正友：平面单应 + 两条正交约束，3 幅理论、10~20 幅实践，看 RMS 与逐视图误差。
- E 是归一化坐标、5 DoF；F 是像素坐标、7 DoF；`recoverPose` 的 t 是相机 2 相对相机 1。
- 双目先校正再匹配；`Z=fB/d`，误差按 Z² 增长；SGBM 视差记得除以 16。
- 先标定、再去畸变、再对极/双目；单位、坐标系、版本三件事先对齐。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 标定 RMS 很小，但去畸变后四角仍有弯曲 | 棋盘格全正对、只覆盖画面中心，径向畸变与焦距耦合 | 增加到 10~20 张，含明显倾斜与画面四角；查看每幅视图误差 |
| 极线完全不对、E 无法恢复位姿 | 用了未去畸变的点、内参错误、纯旋转或全部点共面 | 先用标定结果去畸变；确认场景有深度变化；用 RANSAC 内点重估并用三角化检查正深度 |
| `recoverPose` 的 t 方向反了 | 混淆 `X2=R·X1+t` 与 `X1=R·X2+t'` | 记住 t 是相机 1 光心在相机 2 系中的位置；用正深度检查 |
| 双目匹配整片错误或视差呈斜纹 | 左右图未做极线校正，同名点不在同一行 | 用 `stereoRectify` + `initUndistortRectifyMap` + `remap`；检查同一行匹配 |
| 视差图近处无效、远处大片孔洞 | `numDisparities` 不足、纹理弱、`uniquenessRatio` 过严 | 按 Zmin 增大 `numDisparities`（16 的倍数）；调 `blockSize` 与 `speckleWindowSize` |
| 深度出现负数或巨大值 | 把无效负视差直接代入 `Z=fB/d`，或忘记除以 16 | 先 `disp=raw/16.0`，只保留 `disp>0` 且落入搜索范围的像素 |
| 深度单位差 1000 倍 | f 用 mm 而 B 用 m，或视差与焦距单位不匹配 | 统一单位：f 用像素、B 用米，得到米；写完公式先量纲检查 |
| `findChessboardCorners` 总返回 False | `patternSize` 填了方格数而非内角点数；棋盘反光/模糊/被裁切 | 内角点数 = 方格数减 1；改善光照；试 `findChessboardCornersSB`（先确认版本提供）；先手工确认角点数 |
| 畸变去完边缘出现黑边或裁掉内容 | `alpha` 选 0 裁得太多，或 1 保留黑边 | `getOptimalNewCameraMatrix` 调 `alpha`；用 `initUndistortRectifyMap`+`remap` 并记录新 K |
| 标定后 K 的 `fx/fy` 离谱或主点偏得远 | 视图太少、姿态单一、角点误检；或图像尺寸传错 | 至少 10 幅、多倾斜；检查 `gray.shape[::-1]`；逐视图误差与角点可视化 |
| 8 点法手写结果不稳定 | 未做 Hartley 归一化、未强制秩 2、坐标未用 float | 归一化 + 奇异值截断；或直接用 `findFundamentalMat`；匹配先做比值检验 |
| ORB/特征内点率极低 | 重复纹理、遮挡、纯旋转、小基线、曝光差异过大 | 换 SIFT/AKAZE、限制 ROI、调整比值阈值、增加基线或改单应性场景 |
| `stereoCalibrate` 结果乱 | 双目标定没有固定内参，或左右棋盘格对应顺序错 | 用 `CALIB_FIX_INTRINSIC` 并传单目标定的 K、dist；确认左右图都检出同样角点顺序 |
| 视差转深度全部偏一倍 | 基线单位、`f` 单位或 `numDisparities` 余量错 | 打印 `f`、`B`、`raw.min()/max()`、有效视差中位数；用已知距离物体验证 |
| 升级 OpenCV 后代码行为变化 | 4.x/5.x API 或返回形状差异 | 锁定版本；关键路径做单元测试；启动打印 `cv2.__version__` |

> [!WARNING]
> 标定不是“跑一次就完事”：镜头变焦、对焦、换分辨率、换安装方式都会让内参/外参失效。把标定结果与分辨率、镜头型号、采集日期一起保存，并在启动时校验；否则后面所有测距与三维计算都不可信。

### 排错命令与定位步骤

```bash
# 1) 版本与标定产物：先看跑的是哪个 OpenCV、标定文件里是什么
python -c "import cv2; print(cv2.__version__)"
python -c "import numpy as np; d=np.load('calib.npz'); print('K=', d['K'].round(2)); print('dist=', d['dist'].ravel().round(4))"
```

如果 `calib.npz` 不存在，回到标定脚本重新生成；如果 `K` 与图像分辨率不匹配（例如 1920 宽的内参用在 960 宽图上），后面的去畸变和测距都会系统性偏移。

```python
# 2) 标定体检：逐视图重投影误差；异常视图用可视化确认
# 在标定脚本中已打印；也可从 calib.npz 读取 K/dist 后单独检查角点
# 关键指标：总 RMS < 0.5 px；单视图误差不超过中位数的 2~3 倍
```

实际项目中建议把“逐视图误差”写进日志，并在 UI/命令行标出异常视图；不要只看总 RMS。总 RMS 很小时，个别坏视图仍可能把外参带偏。

```python
# 3) 极线残差与位姿方向自检（基于已有匹配 pts1/pts2 与 K）
import cv2
import numpy as np

# pts1、pts2: (N,2) float32 像素匹配；K: 3×3
E, mask = cv2.findEssentialMat(pts1, pts2, K, cv2.RANSAC, 0.999, 1.0)
n_in, R, t, mask_pose = cv2.recoverPose(E, pts1, pts2, K, mask=mask)
inl = mask_pose.ravel() > 0
print("E inliers:", int(mask.sum()), "| pose inliers:", int(inl.sum()),
      "| ratio:", round(float(inl.sum()) / max(len(pts1), 1), 3))
print("t:", np.round(t.ravel(), 3), "| ||t||:", round(float(np.linalg.norm(t)), 3))
```

读法：内点率低于 0.5 通常要回头查匹配、场景共面/纯旋转、内参或去畸变；`t` 的符号可用 `triangulatePoints` 检查 `Z>0`。若 `E` 估计不稳定，先打印匹配的比值检验分布再调阈值。

```python
# 4) 双目自检：视差有效比例、分位数与深度；再用 ORB 检查行对齐
import cv2
import numpy as np

left = cv2.imread("left_rect.png", cv2.IMREAD_GRAYSCALE)
right = cv2.imread("right_rect.png", cv2.IMREAD_GRAYSCALE)
if left is None or right is None:
    raise SystemExit("读不到校正后的左右图")

sgbm = cv2.StereoSGBM_create(
    minDisparity=0, numDisparities=96, blockSize=5,
    P1=8 * 1 * 5 * 5, P2=32 * 1 * 5 * 5,
    disp12MaxDiff=1, uniquenessRatio=10,
    speckleWindowSize=100, speckleRange=2)
raw = sgbm.compute(left, right)          # 记得除以 16
disp = raw.astype(np.float32) / 16.0
valid = disp > 0
print("raw dtype/min/max:", raw.dtype, int(raw.min()), int(raw.max()))
print("valid ratio:", round(float(valid.mean()), 3),
      "| p10/p50/p90:", np.percentile(disp[valid], [10, 50, 90]).round(1).tolist())
print("Z median:", round(float(800 * 0.12 / np.median(disp[valid])), 2) if valid.any() else None)

# 行对齐检查：校正良好时同名点 |dy| 应接近 0
orb = cv2.ORB_create(1000)
k1, d1 = orb.detectAndCompute(left, None)
k2, d2 = orb.detectAndCompute(right, None)
if d1 is not None and d2 is not None:
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    good = [m for m, n in bf.knnMatch(d1, d2, k=2) if m.distance < 0.75 * n.distance]
    dy = [abs(k1[m.queryIdx].pt[1] - k2[m.trainIdx].pt[1]) for m in good]
    print("matches:", len(dy), "| median |dy|:", round(float(np.median(dy)), 2) if dy else None)
```

读法：`valid ratio` 太低说明纹理弱、`numDisparities` 不够或 `uniquenessRatio` 太严；`raw.min()/max()` 帮助确认是否忘了除 16；`median |dy|` 明显大于 1 px 说明极线校正/`stereoRectify` 有问题，深度会整体不可信。

### 工程实践建议

- **采集**：10~20 张不同姿态，包含倾斜、画面四角与不同距离；固定焦距与变焦环，避免反光与运动模糊；棋盘格打印尺寸要实际测量。
- **标定检查**：总 RMS 与逐视图误差一起看；保存 `K`、`dist`、`rvecs`、`tvecs`、图像尺寸、镜头型号与标定日期；分辨率变化时按比例缩放 K。
- **对极几何**：先用标定结果去畸变，再提特征；保证场景有足够深度变化与平移；`findEssentialMat` 传 K、`findFundamentalMat` 不传；内点重估后再恢复位姿。
- **双目**：必须 `stereoRectify` + `remap`；用行对齐指标验收；`numDisparities` 按最近可测距离设，`P1/P2` 按 `blockSize` 推导；无效视差做掩膜，不参与统计。
- **单位与坐标**：统一用米或毫米；记录相机坐标系定义（光心、朝向、手性）；`recoverPose` 的 t 方向用正深度校验。
- **部署**：锁定 OpenCV 版本；服务器用 headless；标定文件随模型发布并校验哈希；启动检查图像尺寸与标定分辨率是否匹配。
- **可观测**：监控标定 RMS、极线残差中位数、内点率、视差有效比例、深度分位数、单帧耗时；异常时保存输入与中间图，而不是只打日志。

## 实战小任务

### 任务：20 分钟做一次“标定体检”

**目标**：用 12 个合成视角（其中 1 个视角有 3 个角点被错误偏移）跑 `calibrateCamera`，打印总 RMS、逐视图误差、恢复的 K 与畸变，自动标记异常视图；剔除异常视图后重标，比较 RMS 是否下降。

**步骤**：

1. 新建 `calib_check.py`：7×5 内角点、方格 30 mm；真实 `K` 为 f=700、主点 `(320,240)`，dist 为 `(-0.25, 0.08, 0.001, -0.0005, 0)`。
2. 生成 12 组位姿并投影；给每个角点加 0.5 px 高斯噪声；第 7 个视角的 3 个角点额外偏移 `(12,-9)` px，模拟误检。
3. 跑 `calibrateCamera`，用 `projectPoints` 计算逐视图 RMS；把超过中位数 2 倍的视图标记为异常。
4. 去掉异常视图重标，对比总 RMS 与恢复的 K；保存 `calib_check.npz`。
5. 把噪声调到 2 px、坏点数改成 10 个，观察 RMS 与标记结果如何变化。

```python
# calib_check.py
import cv2
import numpy as np

IMAGE_SIZE = (640, 480)
K_TRUE = np.array([[700.0, 0.0, 320.0],
                   [0.0, 700.0, 240.0],
                   [0.0, 0.0, 1.0]])
DIST_TRUE = np.array([-0.25, 0.08, 0.001, -0.0005, 0.0])


def make_object_points():
    xs = (np.arange(7) - 3) * 0.03
    ys = (np.arange(5) - 2) * 0.03
    return np.float32([[x, y, 0.0] for y in ys for x in xs])


def make_views(objp, rng):
    rvec_list = [
        (0.00, 0.00, 0.00), (0.45, 0.00, 0.00), (-0.45, 0.00, 0.00),
        (0.00, 0.45, 0.00), (0.00, -0.45, 0.00), (0.32, 0.32, 0.00),
        (-0.32, 0.32, 0.00), (0.32, -0.32, 0.00), (-0.32, -0.32, 0.00),
        (0.00, 0.00, 0.35), (0.40, 0.20, 0.00), (-0.40, -0.20, 0.00),
    ]
    views = []
    for k, rv in enumerate(rvec_list):
        rvec = np.float64(rv).reshape(3, 1)
        tvec = np.float64([[-0.01 + 0.01 * (k % 3),
                            -0.01 + 0.01 * ((k // 3) % 3), 0.5]])
        proj, _ = cv2.projectPoints(objp, rvec, tvec, K_TRUE, DIST_TRUE)
        uv = proj.reshape(-1, 2)
        uv += rng.normal(0.0, 0.5, uv.shape)
        if k == 7:                       # 模拟 3 个角点误检
            uv[[3, 8, 14]] += np.array([12.0, -9.0])
        views.append(uv.astype(np.float32).reshape(-1, 1, 2))
    return views


def view_rms(objp, imgp, rvec, tvec, K, dist):
    proj, _ = cv2.projectPoints(objp, rvec, tvec, K, dist)
    err = imgp.reshape(-1, 2) - proj.reshape(-1, 2)
    return float(np.sqrt(np.mean(np.sum(err ** 2, axis=1))))


def calibrate(objp, views, label):
    objpoints = [objp] * len(views)
    rms, K, dist, rvecs, tvecs = cv2.calibrateCamera(
        objpoints, views, IMAGE_SIZE, None, None)
    errs = np.array([view_rms(objp, views[i], rvecs[i], tvecs[i], K, dist)
                     for i in range(len(views))])
    median = float(np.median(errs))
    flagged = [int(i) for i in np.where(errs > 2.0 * median)[0]]
    print(f"[{label}] rms={rms:.2f} px | per-view={np.round(errs, 2).tolist()}")
    print(f"[{label}] flagged views (>2x median): {flagged}")
    return rms, K, dist, errs, flagged


def main() -> None:
    objp = make_object_points()
    views = make_views(objp, np.random.default_rng(0))

    rms_all, K_all, dist_all, errs, flagged = calibrate(objp, views, "all")
    print("K recovered:\n", np.round(K_all, 1))
    print("dist recovered:", np.round(dist_all.ravel(), 3))

    keep = [i for i in range(len(views)) if i not in flagged]
    if len(keep) >= 3:
        rms_clean, K_clean, _, _, _ = calibrate(objp, [views[i] for i in keep], "clean")
        print("RMS drop:", round(float(rms_all - rms_clean), 2), "px")
        print("K clean:\n", np.round(K_clean, 1))

    np.savez("calib_check.npz", K=K_all, dist=dist_all, rms=rms_all)


if __name__ == "__main__":
    main()
```

**预期输出（形式与验收范围）**：

```text
[all] rms=<约 1.0~1.8> px | per-view=[...] 
[all] flagged views (>2x median): [7]
K recovered:
 [[<接近 700> 0. 320.]
  [0. <接近 700> 240.]
  [0. 0. 1.]]
[clean] rms=<约 0.5~0.9> px | per-view=[...]
[clean] flagged views (>2x median): []
RMS drop: <正数> px
```

具体数字随随机种子与 OpenCV 版本略有变化；关键现象是：第 7 个视角的误差明显高于其他视角，`flagged` 应包含 `7`；剔除后总 RMS 下降；恢复的 `fx/fy` 在 700 附近（5% 以内）、主点在 `(320,240)` 附近。

**验收标准**：

- 全量标定总 RMS 在 2 px 以内；逐视图 RMS 全量打印；`flagged` 包含第 7 个视角。
- 剔除异常视图后总 RMS 小于全量 RMS；恢复的 `fx/fy` 与真值误差小于 5%，主点误差小于 10 px。
- 能解释“为什么看逐视图误差比只看总 RMS 更可靠”，并能说出坏点如何把外参带偏。
- 把噪声或坏点数调大后，能预测 RMS 与异常检测的变化，并实际验证。

**可选扩展**：

- 把“坏点”改成“整幅图多出 1 个像素的随机平移”，观察它是否还能被标记（提示：整体平移可能被位姿吸收）。
- 加入一对真实棋盘格照片，用 `findChessboardCorners` 检测并跑同一套体检流程。
- 对比 `CALIB_FIX_K3`、不同视图数（6/10/20）对内参稳定性的影响。
- 练习用 `stereoCalibrate` + `stereoRectify` 处理合成双目数据，输出行对齐误差与视差有效比例。

## 本章小结

- 针孔模型是一条四步链：世界→相机→归一化→像素（畸变插在归一化与像素之间），合并为 `s·p=K[R|t]Pw`；K 的焦距以像素为单位，随分辨率缩放。畸变在归一化坐标上建模：径向 `(k1,k2,k3)` 随 `r²` 增长，切向 `(p1,p2)` 来自装配偏心；OpenCV 系数顺序是 `(k1,k2,p1,p2,k3)`，去畸变是逆映射。
- 张正友标定把平面棋盘格的单应性转成两条正交约束 `h1ᵀBh2=0` 与 `h1ᵀBh1=h2ᵀBh2`；3 视图可解闭式初值，实践中用 10~20 张并做非线性重投影优化，逐视图误差比总 RMS 更能暴露坏图。
- 对极几何用 `E=[t]×R` 与 `F=K2⁻ᵀEK1⁻¹` 把匹配搜索降到一条极线；极线 `l2=F·x1`，点线距离要除以 `sqrt(a²+b²)`；平面、纯旋转、小基线都是退化构型。
- 八点法用 8 对点线性求解 F，Hartley 归一化与秩 2 截断缺一不可；工程上用 RANSAC 选内点，再以 `recoverPose` 恢复 R、t 并做正深度校验。
- 极线校正后 `Z=fB/d`，且 `δZ≈Z²δd/(fB)`、相对误差等于相对视差误差；远距离误差按平方增长，`numDisparities` 必须按最近测量距离设足。SGBM 输出 `CV_16S` 定点视差（除以 16），经左右一致性、唯一性、散斑过滤后得到可用视差；f 用像素、B 用米时，`Z=fB/d` 的单位就是米。
- 遇到问题先查：标定分辨率与 K 是否匹配、去畸变是否做、单位是否统一、极线是否校正、视差是否除 16、无效视差是否被排除。

**下一章承接**：下一章把这些零件组装成三个项目：文档扫描仪、车牌字符分割，以及光流追踪与 ONNX 推理；工程化、性能优化与验收标准会放到项目实战里。

## 动手练习与思考题

1. **投影与畸变手算**：设 K 的 `fx=fy=1000`，主点 `(640,360)`。世界点 `Pw=(0.05,-0.03,0.5)` m，相机在原点且 `R=I`。① 求像素坐标；② 若径向系数 `k1=-0.2`、`k2=0.02`，归一化点 `(0.8,0)` 畸变后落在哪里？与理想像素相差多少？③ 为什么去畸变时不能直接把 x 减去同一个偏移量？

<details>
<summary>参考答案与解题思路</summary>

① 归一化：`x=0.05/0.5=0.1`，`y=-0.03/0.5=-0.06`。像素：`u=1000×0.1+640=740`，`v=1000×(-0.06)+360=300`。

② 在 `(0.8,0)` 处 `r²=0.64`，`r⁴=0.4096`，径向因子：

$$
1-0.2\times0.64+0.02\times0.4096=1-0.128+0.008192=0.880192
$$

所以 `xd=0.8×0.880192=0.704154`（`yd=0`），像素 `u=1000×0.704154+640=1344.15`。理想位置为 `1000×0.8+640=1440`，相差约 95.85 px，方向朝中心。切向项为零（`y=0` 且 `p1=p2=0`）。

③ 畸变偏移随 `r²` 变化，不是常数；同一条畸变图上不同位置的偏移量不同。反解时必须对每个目标像素迭代求“畸变前坐标”，或使用 `initUndistortRectifyMap` 预计算映射表；直接减常数会把中心修过头、把边缘修不够。

</details>

2. **从 B 反解内参**：某次标定得到 B（忽略尺度）为

$$
B=\begin{bmatrix}6.9444\times10^{-7}&0&-4.4444\times10^{-4}\\0&6.9444\times10^{-7}&-2.5\times10^{-4}\\-4.4444\times10^{-4}&-2.5\times10^{-4}&1.37444\end{bmatrix}
$$

求 `fx`、`fy`、`cx`、`cy`，并说明 B 整体乘以 100 后结果是否改变。

<details>
<summary>参考答案与解题思路</summary>

记 `B11=B22=6.9444e-7`，`B12=0`，`B13=-4.4444e-4`，`B23=-2.5e-4`，`B33=1.37444`。

- `D=B11·B22−B12²≈4.8225e-13`。
- `cy=(B12B13−B11B23)/D=(0+1.7361e-10)/4.8225e-13≈360`。
- `λ=B33−[B13²+cy(B12B13−B11B23)]/B11`。`B13²≈1.9753e-7`，`cy×1.7361e-10≈6.25e-8`，括号内约 `2.6003e-7`，除以 `B11` 得 `0.37444`，故 `λ≈1`。
- `fx=√(λ/B11)=√(1.44e6)=1200`。
- `fy=√(λB11/D)=√(6.9444e-7/4.8225e-13)=1200`。
- `cx=−B13·fx²/λ=4.4444e-4×1.44e6≈640`。

所以 `K≈[[1200,0,640],[0,1200,360],[0,0,1]]`。把 B 整体乘以 100：D 乘 10⁴，cy 不变；λ 乘 100，B11 乘 100，故 λ/B11 不变，fx 不变；fy 中分子 λB11 乘 10⁴、分母 D 乘 10⁴，也不变；cx 中 B13 乘 100、λ 乘 100，仍不变。因此闭式结果对 B 的整体尺度不敏感，但估计时应把 B 归一化到数值稳定的量级。

</details>

3. **极线、极线与距离**：设某对相机的 `F=[[0,0,0.001],[0,0,-0.002],[0.001,0.002,0]]`。① 求左图点 `(300,200)` 在右图中的极线；② 判断右图点 `(300,500)` 是否在极线上；③ 求右图点 `(320,480)` 到该极线的像素距离；④ 求两个极点。

<details>
<summary>参考答案与解题思路</summary>

① 用齐次坐标 `x1=(300,200,1)`：

$$
l_2=F\mathbf{x}_1=
\begin{bmatrix}0.001\\-0.002\\0.001\times300+0.002\times200\end{bmatrix}
=\begin{bmatrix}0.001\\-0.002\\0.7\end{bmatrix}
$$

即 `0.001u−0.002v+0.7=0`（等价于 `u−2v+700=0`）。

② 代入 `(300,500)`：`0.001×300−0.002×500+0.7=0.3−1+0.7=0`，所以在极线上。

③ 代入 `(320,480)`：`0.001×320−0.002×480+0.7=0.32−0.96+0.7=0.06`。法线长度 `√(0.001²+(-0.002)²)=√(5e-6)≈0.002236`，距离为 `0.06/0.002236≈26.8` px，不在极线上，偏差明显。

④ 求 `F·e1=0`：由前两行得 `e1z=0`，第三行给出 `0.001e1x+0.002e1y=0`，故 `e1∝(-2,1,0)`。求 `Fᵀ·e2=0`：`Fᵀ=[[0,0,0.001],[0,0,0.002],[0.001,-0.002,0]]`，得 `e2z=0`、`0.001e2x−0.002e2y=0`，故 `e2∝(2,1,0)`。两个极点都是无穷远点，说明极线彼此平行；这也意味着该场景的极线方向固定，但不能据此直接当作已校正双目（水平极线要求极点沿 x 轴方向）。

</details>

4. **双目参数与误差设计**：某双目系统 `f=1200` px、`B=0.10` m。① 若要求最近测到 0.5 m，`numDisparities` 至少取多少（16 的倍数）？② 匹配视差不确定度 `δd=0.3` px，求 `Z=2` m 与 `Z=8` m 处的视差、深度误差与相对误差。③ 若想把 8 m 处的深度误差减半，列出两种硬件或参数层面的做法。

<details>
<summary>参考答案与解题思路</summary>

`fB=1200×0.10=120` px·m。

① `Zmin=0.5` m 时 `dmax=120/0.5=240` px；搜索范围是 `[0,numDisparities)`，末端取不到，故 `numDisparities` 必须严格大于 240，再取 16 的倍数，最小为 **256**（覆盖到 255；若取 240 只能到 239，差 1 px）。

② `Z=2` m：`d=120/2=60` px；`δZ=Z²δd/(fB)=4×0.3/120=0.01` m `=1` cm；相对误差 `0.01/2=0.5%`。

`Z=8` m：`d=120/8=15` px；`δZ=64×0.3/120=0.16` m；相对误差 `0.16/8=2%`（也可用 `δd/d=0.3/15=2%` 验证）。

③ 误差公式 `δZ=Z²δd/(fB)`：把基线 B 加倍到 0.20 m，或把焦距 f 加倍到 2400 px，都能使误差减半；工程上还可提高匹配亚像素精度（减小 δd，如提高纹理、改用更精细的匹配/后处理），但效果受限于噪声与遮挡。注意加基线会扩大设备尺寸，加焦距会缩小视场，需要折中。

</details>

