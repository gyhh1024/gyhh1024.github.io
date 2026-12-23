---
category: 编程开发实战
date: 2026-10-17
draft: false
series: opencv
series_order: 5
series_title: OpenCV 图像处理
tags: [OpenCV, 图像处理]
title: OpenCV 05 · 相机标定与三维视觉入门
---

## 本篇你要学会

- 理解针孔相机模型：内参、外参各自负责什么
- 认识径向与切向畸变在照片上的长相
- 用棋盘格完整走一遍标定流程，并读懂重投影误差
- 会做去畸变，理解立体视觉测深与"已知尺寸测距"的思路

上一章我们默认像素坐标是可信的；这一章专门处理它什么时候不可信——以及怎么把相机"校准"回来。这是从二维处理迈向三维视觉的第一步。

## 针孔相机模型

### 概念

针孔相机模型（pinhole camera model）是忽略透镜畸变的理想相机：光线沿直线穿过小孔，在像平面上成像。把世界坐标系中的点 P 投影到像素坐标 $(u, v)$，完整链条是：

$$s \begin{bmatrix} u \\ v \\ 1 \end{bmatrix} = K \begin{bmatrix} R & t \end{bmatrix} \begin{bmatrix} X \\ Y \\ Z \\ 1 \end{bmatrix}$$

其中的内参矩阵（camera intrinsics）K 只跟相机本身有关：

$$K = \begin{bmatrix} f_x & 0 & c_x \\ 0 & f_y & c_y \\ 0 & 0 & 1 \end{bmatrix}$$

$f_x$、$f_y$ 是以像素为单位的焦距（理想情况下相等），$(c_x, c_y)$ 是主点（principal point），即光轴与像平面的交点，通常接近图像中心。$[R|t]$ 是外参（extrinsics）：R 是旋转、t 是平移，描述"这一时刻"相机在世界中的位姿。

一句话分工：内参是相机出厂就定下的"体质"，外参是相机此刻"站在哪、朝哪看"。标定的任务就是把 K 和畸变系数求出来。

## 畸变：镜头与理想的偏差

### 直观理解

径向畸变（radial distortion）来自透镜形状，离图像中心越远弯得越厉害，用系数 k1、k2、k3 建模。它有两种典型长相：广角镜头常见的桶形畸变（barrel distortion），画面边缘的直线向外鼓成弧；长焦端偶见的枕形畸变（pincushion distortion），直线向内凹。找一张有门框、格子桌布的照片看边缘，一眼就能认出来。

切向畸变（tangential distortion）来自装配误差——镜头平面与传感器平面没有绝对平行，画面呈现轻微的"梯形化"，用 p1、p2 建模。OpenCV 标定输出的 dist 向量按 (k1, k2, p1, p2, k3) 排列，默认五个系数，足够大多数场景使用。

## 棋盘格标定完整流程

### 准备

打印一张棋盘格标定板，贴平整——贴在硬板上，纸的翘曲是误差的头号来源；再用尺子量好每格边长，比如 20 mm。然后从不同距离、角度、画面位置拍 10~20 张照片。注意 OpenCV 的 pattern 参数指的是内角点数：一张 10×7 个方格的棋盘，内角点是 9×6。

### 代码

```python
import glob
import cv2
import numpy as np

pattern = (9, 6)          # 内角点数（列, 行），不是方格数
square = 20.0             # 每格边长，单位毫米

# 世界坐标：把角点铺在 z=0 的平面上
objp = np.zeros((pattern[0] * pattern[1], 3), np.float32)
objp[:, :2] = np.mgrid[0:pattern[0], 0:pattern[1]].T.reshape(-1, 2) * square

objpoints, imgpoints = [], []
gray = None
for fname in glob.glob("calib/*.jpg"):
    img = cv2.imread(fname)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    ret, corners = cv2.findChessboardCorners(gray, pattern, None)
    if not ret:
        print(f"跳过（未检测到棋盘格）：{fname}")
        continue
    objpoints.append(objp)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.001)
    corners = cv2.cornerSubPix(gray, corners, (11, 11), (-1, -1), criteria)
    imgpoints.append(corners)

rms, mtx, dist, rvecs, tvecs = cv2.calibrateCamera(
    objpoints, imgpoints, gray.shape[::-1], None, None)

print(f"重投影误差 RMS：{rms:.4f} 像素")
np.savez("calib.npz", mtx=mtx, dist=dist)
```

cornerSubPix 在初定位基础上把角点精确到亚像素（sub-pixel），是精度的重要来源。调试阶段可以先用 cv2.drawChessboardCorners 把角点画出来肉眼确认。gray.shape[::-1] 是把 (h, w) 翻成 calibrateCamera 需要的 (w, h)。

### 读懂重投影误差

重投影误差（reprojection error）：用标定出的参数把已知的世界点重新投回图像，与实际检测到的角点位置比较，偏差的均方根（RMS）就是 rms。它是"模型能否自圆其说"的体检指标：低于 1 像素基本可用，0.5 以内相当理想；如果到了几个像素，优先怀疑标定板不平、照片模糊、拍摄角度太单一，而不是急着改代码。

## 去畸变实战

```python
import cv2
import numpy as np

data = np.load("calib.npz")
mtx, dist = data["mtx"], data["dist"]

img = cv2.imread("test.jpg")
h, w = img.shape[:2]
new_mtx, roi = cv2.getOptimalNewCameraMatrix(mtx, dist, (w, h), 1, (w, h))
undistorted = cv2.undistort(img, mtx, dist, None, new_mtx)
cv2.imwrite("undistorted.png", undistorted)
```

getOptimalNewCameraMatrix 的 alpha 参数决定取舍：1 保留完整视野（角落出现黑边），0 裁掉无效区域（视野变小但无黑边）。处理视频时不要每帧都调 undistort——用 initUndistortRectifyMap 先算好两张映射表，之后每帧只做一次 remap，速度快得多。

## 从标定到三维：测距的两条路

### 立体视觉

立体视觉（stereo vision）用两台水平间距为 B（基线，baseline）的相机模拟人眼：同一物体在左右两图中的横向位置差叫视差（disparity）d，深度由

$Z = \frac{f \cdot B}{d}$

给出——视差越大，物体越近。完整流程是：分别标定两台相机 → 双目标定求相对位姿 → cv2.stereoRectify 立体校正（把两幅图的极线对齐成水平行）→ cv2.StereoSGBM_create 之类的匹配器算出稠密视差图 → 换算深度。视差图看起来像一张"近亮远暗"的浮雕，这就是深度估计（depth estimation）最经典的几何方法。

### 已知尺寸测距

单台相机也能测距，只要知道物体的真实尺寸。相似三角形给出：

$d = \frac{f \cdot U}{u}$

U 是物体真实宽度，u 是它在图里占的像素宽度，f 直接取内参里的 $f_x$（像素单位焦距）。例如 f_x = 900 像素，A4 纸宽 210 mm 在图里占 420 像素，距离约为 450 mm。传送带上定尺寸产品的检测、固定机位的停车位检测，用的都是这个思路。前提是物体大致正对相机、且尺寸已知——它本质上是把"标定"从相机搬到了物体上。

## 常见的坑

- 症状：findChessboardCorners 永远失败。原因：pattern 填成了方格数 (10, 7) 而不是内角点数 (9, 6)，或棋盘翘曲、表面反光。
- 症状：重投影误差高达几个像素。原因：标定板不平、照片运动模糊、拍摄角度太单一（全正面拍等于没标定），补 10 张以上多角度照片。
- 症状：标定后图像边缘仍有弯曲。原因：标定与拍摄之间动了焦距或变焦，参数作废，必须重新标定。
- 症状：calibrateCamera 报尺寸相关断言。原因：imageSize 传了 (h, w)，要用 gray.shape[::-1]。
- 症状：去畸变后画面缩了一圈还带黑边。原因：alpha 取 0 或 1 的正常取舍，按需求选择，必要时再按 roi 裁剪。
- 症状：测距结果偏差大。原因：把 f 当成了毫米焦距——公式里的 f 必须是内参中的像素单位焦距，且物体要正对相机。

## 小结

- 内参 K 描述相机体质（像素焦距与主点），外参 [R|t] 描述相机此刻的位姿
- 径向畸变让直线弯曲（桶形/枕形），切向畸变来自装配误差，dist 向量默认五个系数
- 棋盘格标定的 pattern 是内角点数；重投影误差 RMS 低于 1 像素才可信
- 测距两条路：双目用 $Z = \frac{f \cdot B}{d}$，单目已知尺寸用 $d = \frac{f \cdot U}{u}$

## 动手练习

- 标定你手头的摄像头或手机：拍 15 张棋盘格照片，记录 RMS（提示：角度尽量覆盖"左倾、右倾、远近、偏四角"）。
- 找一张广角畸变明显的照片去畸变，分别用 alpha=0 和 alpha=1 处理，对比边缘直线（提示：盯着建筑物边缘或门框看）。
- 用内参 f_x 和一张 A4 纸测相机到纸的距离，再用卷尺验证（提示：把纸正对相机，量它占的像素宽度）。

下一章预告：一切就绪，我们把全系列的积蓄投入一场实战——在视频流里检测移动目标并计数，再让预训练的深度学习模型加入战斗。
