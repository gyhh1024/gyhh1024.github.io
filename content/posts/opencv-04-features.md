---
category: 编程开发实战
date: 2026-10-16
draft: false
series: opencv
series_order: 4
series_title: OpenCV 图像处理
tags: [OpenCV, 图像处理]
title: OpenCV 04 · 特征点与图像匹配
---

## 本篇你要学会

- 建立"角点"的直觉，理解 Harris 与 Shi-Tomasi 为什么能找到角
- 用 ORB 完成特征检测与描述子匹配，知道什么时候换 SIFT
- 用 RANSAC 把误匹配剔除干净
- 用单应性矩阵做透视校正，并完成一次简易图像拼接

上一章的轮廓把"这里有个东西"说清楚了；这一章回答另一个问题：两张不同的图里，"同一个东西"分别在哪里。答案藏在特征点里。

## 角点：图像里最好认的地标

### 直观理解

拿一个小窗口在图像上滑动：在平坦区域，怎么滑窗口内容都不变；沿着边缘滑，窗口内容也不变；只有在角点（corner）上，往任何方向滑都会发生明显变化。角点因此成为图像里最稳定、最好认的"地标"，是特征匹配的原料。

数学上，把窗口内"滑动导致的变化"整理成一个 2×2 矩阵 M，它的两个特征值 $\lambda_1$、$\lambda_2$ 分别代表两个主方向上的变化强度。Harris 角点检测用响应函数

$R = \lambda_1 \lambda_2 - k(\lambda_1 + \lambda_2)^2$

衡量角的显著程度，k 通常取 0.04~0.06。Shi-Tomasi 的判据更简单：只要较小的那个特征值够大就是角，$R = \min(\lambda_1, \lambda_2)$。它更稳定，也是后来光流跟踪（optical flow）选点的默认方法。

### 最小示例

```python
import cv2
import numpy as np

img = cv2.imread("building.jpg")
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
gray = np.float32(gray)                        # cornerHarris 要求浮点输入

harris = cv2.cornerHarris(gray, 2, 3, 0.04)    # blockSize、Sobel核、k
harris = cv2.dilate(harris, None)              # 膨胀一下方便标记
img[harris > 0.01 * harris.max()] = [0, 0, 255]

corners = cv2.goodFeaturesToTrack(gray, 200, 0.01, 10)   # Shi-Tomasi
if corners is not None:
    for pt in corners:
        x, y = pt.ravel()
        cv2.circle(img, (int(x), int(y)), 4, (0, 255, 0), -1)

cv2.imshow("corners", img)
cv2.waitKey(0)
cv2.destroyAllWindows()
```

红色是 Harris 找到的角，绿色是 Shi-Tomasi 找到的角，两者大部分重叠——它们本是同一思想的两种打分方式。goodFeaturesToTrack 的参数依次是：最多保留多少个点、质量阈值（相对最强角的分数）、两点间最小距离。

## ORB 与 SIFT：描述子与匹配

### 概念

角点只回答"这里值得看"；要跨图匹配，还得给每个关键点（keypoint）配一段"指纹"——描述子（descriptor）：围绕该点计算出的一个向量，同一物理点在两幅图里的描述子应当接近。ORB（Oriented FAST and Rotated BRIEF）免费、快，描述子是二进制串；SIFT 在尺度与旋转鲁棒性上更强，代价是慢。SIFT 曾因专利放在扩展包里，从 OpenCV 4.4 起回到主仓库，可直接 cv2.SIFT_create() 使用。

### 最小示例：模板定位

```python
import cv2

img1 = cv2.imread("scene.png", cv2.IMREAD_GRAYSCALE)     # 场景图
img2 = cv2.imread("template.png", cv2.IMREAD_GRAYSCALE)  # 小模板

orb = cv2.ORB_create(nfeatures=2000)
kp1, des1 = orb.detectAndCompute(img1, None)
kp2, des2 = orb.detectAndCompute(img2, None)

bf = cv2.BFMatcher(cv2.NORM_HAMMING)
matches = bf.knnMatch(des1, des2, k=2)
good = [m for m, n in matches if m.distance < 0.75 * n.distance]   # Lowe 比值检验
print(f"{len(matches)} 个候选，比值检验后剩 {len(good)} 个")

result = cv2.drawMatches(img1, kp1, img2, kp2, good[:50], None, flags=2)
cv2.imshow("matches", result)
cv2.waitKey(0)
cv2.destroyAllWindows()
```

三步记住流程：detectAndCompute 拿关键点和描述子 → 匹配器配对 → 过滤。比值检验（ratio test）的思想是最优匹配必须显著好于次优才算数，0.75 是经典起点。换 SIFT 只需两处改动：检测器换成 `cv2.SIFT_create()`，匹配距离换成 cv2.NORM_L2——SIFT 描述子是浮点向量，不是二进制串。大幅缩放、旋转、轻微模糊的场景，SIFT 通常明显更稳。

## RANSAC：把错配踢出去

比值检验后仍会剩少量错配，它们足以把几何估计带偏。RANSAC（Random Sample Consensus，随机抽样一致）的思路很糙但很有效：随机抽最小数量的点对算一个模型，统计有多少点对支持它（内点，inlier），重复多次，留下内点最多的模型。

```python
import numpy as np

src_pts = np.float32([kp1[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
dst_pts = np.float32([kp2[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)

M, mask = cv2.findHomography(src_pts, dst_pts, cv2.RANSAC, 5.0)
print(f"内点比例 {mask.mean():.2f}")

# 只保留内点重新画匹配线，观感立竿见影
good_inliers = [good[i] for i in range(len(good)) if mask[i]]
```

findHomography 同时干了两件事：估计单应性矩阵（Homography），并用 RANSAC 顺手标出内点，返回的 mask 里 1 是内点、0 是外点。输入点必须是 float32、形状 (N, 1, 2)，这是新手最常见的报错来源。想框出模板在场景中的位置，把参数顺序反过来再调一次得到反向变换，用 cv2.perspectiveTransform 把模板四角投到场景里画框即可。

## 单应性矩阵：透视校正与简易拼接

### 概念

单应性是一个 3×3 矩阵 H，描述同一平面在两个视角之间的坐标变换。两个经典用途：把斜拍的名片、文档拉正（透视校正）；把两张有重叠的照片对齐拼起来。

### 透视校正

四对对应点即可解出 H：

```python
import numpy as np

src = np.float32([[58, 65], [368, 52], [392, 390], [36, 407]])   # 图中四个角
dst = np.float32([[0, 0], [300, 0], [300, 400], [0, 400]])       # 目标矩形
H = cv2.getPerspectiveTransform(src, dst)
warped = cv2.warpPerspective(img, H, (300, 400))
```

getPerspectiveTransform 处理"恰好四点"的情况；点更多、带噪声时用上一节的 findHomography 加 RANSAC。四点的顺序要按"左上、右上、右下、左下"一一对应，乱了校正结果会拧成麻花。

### 简易拼接

思路：求 img2 到 img1 坐标系的单应性，把 img2 整体 warp 到加宽的画布上。假设你已经对两张重叠图跑完匹配，pts1、pts2 分别是 img1、img2 上的对应点：

```python
h1, w1 = img1.shape[:2]
warp_w = w1 + img2.shape[1]
H, _ = cv2.findHomography(pts2, pts1, cv2.RANSAC, 5.0)   # 方向：img2 -> img1

canvas = np.zeros((h1, warp_w), np.uint8)
canvas[:, :w1] = img1
warped2 = cv2.warpPerspective(img2, H, (warp_w, h1))
overlap = warped2 > 0
canvas[overlap] = warped2[overlap]
cv2.imshow("stitch", canvas)
cv2.waitKey(0)
```

这里假设两图大致是"绕光轴转动拍全景"的关系；存在近景视差时，单应性只能对齐某个平面，重叠区会有鬼影，直接覆盖也会留下亮度接缝。严肃的拼接用 cv2.Stitcher_create()，它内置了配准、融合与曝光补偿，本节的例子用于理解原理刚刚好。

## 常见的坑

- 症状：detectAndCompute 报类型断言错误。原因：特征检测器要 8 位单通道灰度图，先 cvtColor 成 GRAY 再喂进去。
- 症状：knnMatch 解包报错。原因：描述子数量不足 k 个时，返回的子列表长度不足 2，先判断 len 再取 m, n。
- 症状：匹配线一片混乱。原因：忘了比值检验，或者距离度量用错——ORB 配 NORM_HAMMING，SIFT 才配 NORM_L2。
- 症状：findHomography 报错或结果荒谬。原因：点集不是 float32 或形状不是 (N, 1, 2)；匹配对太少（少于几十对）时 RANSAC 结果也不稳定。
- 症状：拼接结果错位、有鬼影。原因：两图存在近景视差，单应性无法完全对齐；教学版直接覆盖还有亮度接缝，正式场合交给 cv2.Stitcher。

## 小结

- 角点是"各方向滑动都变化"的位置；Shi-Tomasi 用最小特征值打分，goodFeaturesToTrack 就是它的封装
- 特征匹配三步：检测描述子 → 匹配 → 比值检验；ORB 用汉明距离，SIFT 用 L2 距离
- RANSAC 靠"随机抽点算模型、数内点"剔除错配，findHomography 一步返回矩阵和内点掩码
- 单应性描述平面到平面的变换：四点做透视校正，两图做简易拼接

## 动手练习

- 对同一场景拍两张照片，跑通 ORB 匹配加 RANSAC，只画内点连线（提示：用 mask 过滤 good 后再 drawMatches）。
- 斜拍一张书页或名片做透视校正（提示：交互取点可以用 cv2.selectROI 或鼠标回调）。
- 把 ORB 换成 SIFT，对比匹配数量和耗时（提示：cv2.getTickCount 除以 cv2.getTickFrequency 计时）。

下一章预告：特征匹配一切顺利的前提，是相机没有"说谎"。畸变、焦距、安装位置都会让像素坐标失真——相机标定就是给相机做一次全面体检。
