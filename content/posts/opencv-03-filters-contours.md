---
category: 编程开发实战
date: 2026-10-15
draft: false
series: opencv
series_order: 3
series_title: OpenCV 图像处理
tags: [OpenCV, 图像处理]
title: OpenCV 03 · 滤波、边缘与轮廓分析
---

## 本篇你要学会

- 分清均值、高斯、中值、双边四种滤波各自对付什么噪声
- 理解 Sobel 梯度与 Canny 双阈值的参数含义
- 用霍夫变换在画面里找出直线和圆
- 走通"二值化 → 找轮廓 → 几何分析 → 分类"的完整流程，完成形状识别小项目

上一章我们能在画面里涂涂画画、按颜色抠图了；这一章处理更本质的问题：从嘈杂的像素里提取"结构"——先去噪，再找边缘，最后把边缘围成的区域当成对象来分析。

## 滤波：先把噪声压下去

### 概念

滤波（filtering）就是用邻域像素的加权组合替换中心像素，那个小方阵叫卷积核（kernel）。常见的噪声有两类：椒盐噪声（salt-and-pepper noise，随机黑白点）和高斯噪声（Gaussian noise，每个像素叠加小幅随机扰动）。

四种常用滤波的性格：

- 均值滤波：核内取平均。实现最简单，但把边缘一起抹平，只适合轻度高斯噪声。
- 高斯滤波：越靠近中心权重越大，去噪同时相对照顾边缘，是绝大多数流水线的默认预处理。
- 中值滤波：取邻域像素的中位数。对椒盐噪声是特效药——孤立的黑白点根本进不了中位数，边缘也不糊。
- 双边滤波：同时考虑空间距离和像素值差异，"皮肤磨平、轮廓保留"，典型的保边去噪，代价是慢。

### 最小示例

```python
import cv2

img = cv2.imread("noisy.png")
mean      = cv2.blur(img, (5, 5))                  # 均值滤波
gauss     = cv2.GaussianBlur(img, (5, 5), 0)       # 高斯，sigmaX=0 时按核大小自动推算
median    = cv2.medianBlur(img, 5)                 # 中值，核必须是奇数
bilateral = cv2.bilateralFilter(img, 9, 75, 75)    # 双边：直径、颜色sigma、空间sigma

cv2.imshow("gauss", gauss)
cv2.imshow("median", median)
cv2.waitKey(0)
cv2.destroyAllWindows()
```

核越大去噪越强、画面越糊、速度越慢，5×5 或 7×7 是常用起点；高斯核尺寸必须为奇数。

## 边缘：Sobel 与 Canny

### Sobel：给图像求导

边缘是像素值剧烈变化的地方，"变化率"就是梯度（gradient）。Sobel 算子分别沿水平和竖直方向求一阶导：dx=1 找竖直走向的边缘（左右亮度突变），dy=1 找水平走向的边缘。

一个必须知道的细节：梯度有正有负（从暗到亮、从亮到暗），如果直接用默认的 8 位输出，负值会被截断成 0，一半边缘直接消失。所以要指定 64 位浮点，再取绝对值：

```python
import cv2

img = cv2.imread("lena.png", cv2.IMREAD_GRAYSCALE)
sx = cv2.Sobel(img, cv2.CV_64F, 1, 0, ksize=3)
sy = cv2.Sobel(img, cv2.CV_64F, 0, 1, ksize=3)
edges = cv2.addWeighted(cv2.convertScaleAbs(sx), 0.5,
                        cv2.convertScaleAbs(sy), 0.5, 0)
cv2.imshow("sobel", edges)
cv2.waitKey(0)
cv2.destroyAllWindows()
```

### Canny：一步到位的边缘检测器

Canny（Canny edge detector）不是单个算子，而是一条流水线：高斯平滑 → Sobel 求梯度 → 非极大值抑制（Non-Maximum Suppression，把梯度方向上不是局部最大的点删掉，让边缘变细成一条线）→ 双阈值滞后连接。

两个阈值这样分工：梯度低于 threshold1 的像素直接丢弃；高于 threshold2 的算强边缘，保留；夹在中间的，只有连着某个强边缘时才保留。经验上 threshold1 : threshold2 取 1:2 到 1:3：

```python
edges = cv2.Canny(img, 100, 200)
cv2.imshow("canny", edges)
cv2.waitKey(0)
```

阈值偏低则满屏碎线，偏高则该有的边断掉，先用这两组值感受一下再往中间调。

### 霍夫变换：从边缘点里找几何形状

边缘只是一堆离散的点，霍夫变换（Hough Transform）把它们映射到参数空间"投票"，票数高的参数组合就是直线或圆。直线检测里最常用的是概率霍夫 HoughLinesP，直接输出线段端点：

```python
import numpy as np

edges = cv2.Canny(img, 100, 200)
lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=80,
                        minLineLength=50, maxLineGap=10)
if lines is not None:
    for l in lines[:20]:
        x1, y1, x2, y2 = l[0]
        cv2.line(img, (x1, y1), (x2, y2), (0, 0, 255), 2)
cv2.imshow("lines", img)
cv2.waitKey(0)
```

参数直觉：threshold 是"至少多少个点投一条直线"的票数门槛；minLineLength 滤掉短碎段；maxLineGap 允许线段中间有小缺口。圆检测用 `cv2.HoughCircles(gray, cv2.HOUGH_GRADIENT, dp=1, minDist=30, param1=120, param2=40, minRadius=10, maxRadius=120)`：param1 是内部 Canny 的高阈值，param2 是圆心的投票门槛，调小会多报假圆，返回值是每个圆的 (x, y, r)。

## 轮廓分析完整流程

### 概念

轮廓（contour）是二值图中连通前景区域的边界点序列，是"把像素团当成对象"的第一步。标准流程五步走：灰度化 → 二值化（binarization）→ findContours 找轮廓 → 对每个轮廓算几何量 → 按规则分类。

### 最小示例：形状识别小项目

```python
import cv2

img = cv2.imread("shapes.png")
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
# 大津法自动选阈值；前景是深色时加 THRESH_BINARY_INV 反相
_, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL,
                               cv2.CHAIN_APPROX_SIMPLE)

for cnt in contours:
    area = cv2.contourArea(cnt)
    if area < 500:                        # 过滤噪声小块
        continue
    peri = cv2.arcLength(cnt, True)       # 周长，True 表示轮廓闭合
    approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)   # 多边形逼近
    x, y, w, h = cv2.boundingRect(cnt)    # 正外接矩形

    if len(approx) == 3:
        shape = "triangle"
    elif len(approx) == 4:
        shape = "rectangle"
    elif len(approx) >= 6:
        shape = "circle"
    else:
        shape = "polygon"

    cv2.drawContours(img, [cnt], -1, (0, 255, 0), 2)
    cv2.putText(img, shape, (x, y - 8),
                cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 0, 0), 2)

cv2.imshow("shapes", img)
cv2.waitKey(0)
cv2.destroyAllWindows()
```

### 再深一步

多边形逼近（polygon approximation）用 Douglas-Peucker 算法把轮廓压成尽量少的顶点，epsilon 是"允许偏离原轮廓的最大距离"，取周长的 2%~3% 是常见起点：太小顶点一大堆，太大角都被削圆。只靠边数分类，圆和正方形偶尔会混淆，可以加一个圆度判据 $\frac{4\pi A}{P^2}$（A 为面积，P 为周长）：圆接近 1，正方形约 0.785。

两个进阶工具：RETR_EXTERNAL 只取最外层轮廓，要处理孔洞、嵌套结构就换 RETR_TREE 并利用返回的 hierarchy；cv2.minAreaRect 给出带旋转角的最小面积矩形，配 cv2.boxPoints 取出四个角点，定位倾斜物体时很好用。

还有个版本差异要记住：OpenCV 4.x 的 findContours 返回两个值（轮廓、层级），3.x 返回三个值（多一个二值图），网上老教程直接拿来会解包报错。

## 常见的坑

- 症状：findContours 解包报 "too many values to unpack"。原因：OpenCV 3.x 的老代码，4.x 只返回两个值。
- 症状：Canny 结果全是碎线或几乎没边。原因：两个阈值写反（它是低在前、高在后）或比例失调，保持 1:2 到 1:3 再微调。
- 症状：Sobel 结果一半边缘是黑的。原因：默认 8 位输出截断了负梯度，要用 CV_64F 再取绝对值。
- 症状：轮廓找不到。原因：二值化极性反了——findContours 找的是白色（非零）区域，深色前景要加 THRESH_BINARY_INV。
- 症状：一大堆小噪声被当成了目标。原因：没做面积过滤，contourArea 低于阈值直接跳过。
- 症状：medianBlur 报错。原因：核大小不是奇数。

## 小结

- 去噪对号入座：高斯噪声用高斯滤波，椒盐噪声用中值滤波，要保边用双边
- Sobel 求梯度要用浮点再取绝对值；Canny 双阈值比例取 1:2 到 1:3
- 霍夫变换把边缘点投票成直线和圆，HoughLinesP 直接输出端点最好用
- 轮廓流程五步走，approxPolyDP 的顶点数是最简单的形状特征，圆度可做补充判据

## 动手练习

- 给一张照片手工撒上椒盐噪声（提示：用 np.random.randint 随机把少量像素置 0 或 255），再用中值和高斯分别修复，对比效果。
- 在形状识别项目里加入圆度判据，把"歪歪扭扭的手画圆"和正方形区分开（提示：$\frac{4\pi A}{P^2}$ 大于 0.85 判为圆）。
- 对实时画面跑 Canny 加 HoughLinesP，做一个简化的"车道线"演示（提示：先用上一章的 ROI 切片只处理画面下半部分）。

下一章预告：轮廓解决了"这里有个东西"，却回答不了"两张图里的它是不是同一个它"。接下来登场的是特征点与匹配。
