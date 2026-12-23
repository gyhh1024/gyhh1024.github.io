---
category: 编程开发实战
date: 2026-10-14
draft: false
series: opencv
series_order: 2
series_title: OpenCV 图像处理
tags: [OpenCV, 图像处理]
title: OpenCV 02 · 像素操作、色彩空间与绘图
---

## 本篇你要学会

- 用 NumPy 切片高效地访问像素和裁剪 ROI，彻底告别逐像素循环
- 分清 BGR、灰度、HSV 三种色彩空间各自适合干什么
- 用 HSV 阈值分割完整实现一个"蓝色物体追踪器"
- 用 line、rectangle、circle、putText 做一个实时帧率标注小工具

上一章我们把图像读进了内存，也确认了它就是一个 NumPy 数组。这一章开始真正动手：直接操作像素、切换色彩空间、在画面上作图——这些都是后面所有章节的基本功。

## 像素访问与 ROI 裁剪

### 概念与写法

单像素读写用 img[y, x]；一片矩形区域用切片语法 img[y1:y2, x1:x2]，这块区域叫 ROI（Region of Interest，感兴趣区域）。

```python
import cv2

img = cv2.imread("lena.png")
print(img[10, 20])             # 第 10 行、第 20 列的像素 [B, G, R]
img[10, 20] = (255, 0, 0)      # 把这个像素涂成纯蓝（BGR 顺序）

roi = img[100:200, 300:400]    # y 从 100 到 199，x 从 300 到 399
roi[:, :] = (0, 255, 0)        # 注意：这会直接改掉原图的这块区域！
patch = img[100:200, 300:400].copy()   # 想要独立副本，加 .copy()
```

切片返回的是视图（view）而非副本：变量 roi 和原图共享同一块内存，改 roi 就是改原图。这一点和"复制粘贴"的直觉相反，却正是切片高效的原因。

### 为什么不能用循环

Python 层的 for 循环逐像素处理，比 NumPy 的向量化（vectorized）操作慢两到三个数量级。把"所有偏暗的像素置黑"两种写法对比一下：

```python
import numpy as np

# 慢：双层循环，几十万像素要转几十万圈 Python 解释器
# for y in range(img.shape[0]):
#     for x in range(img.shape[1]):
#         if img[y, x].sum() < 150:
#             img[y, x] = 0

# 快：布尔掩码（boolean mask），一行搞定
dark = img.sum(axis=2) < 150
img[dark] = 0
```

sum(axis=2) 把每个像素 BGR 三个值加起来，得到一张"亮度总和图"；img[dark] = 0 用掩码一次性赋值。记住这个模式：能写成数组运算的，绝不写循环。

## 色彩空间：BGR、灰度与 HSV

### 概念

色彩空间（color space）就是"用哪几个数描述一个颜色"。BGR 是机器存储的习惯；灰度只保留亮度；HSV（Hue-Saturation-Value，色相-饱和度-明度）最贴近人的直觉："什么色、多鲜艳、多亮"。

做基于颜色的分割时 HSV 是首选：光照变化主要影响 V（明度），H（色相）相对稳定。OpenCV 为了把色相塞进 8 位整型，把 H 压到 0~179（正常 360 度除以 2），S 和 V 都是 0~255，这与很多教材直接冲突，务必记住。

### 最小示例：追踪蓝色物体

```python
import cv2
import numpy as np

cap = cv2.VideoCapture(0)
kernel = np.ones((5, 5), np.uint8)

while True:
    ret, frame = cap.read()
    if not ret:
        break
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    # OpenCV 里蓝色的 H 大约在 100~130
    mask = cv2.inRange(hsv, (100, 90, 80), (130, 255, 255))
    # 开运算去掉孤立小白点，闭运算填补目标里的小黑洞
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    result = cv2.bitwise_and(frame, frame, mask=mask)

    cv2.imshow("mask", mask)
    cv2.imshow("result", result)
    if cv2.waitKey(20) & 0xFF == ord('q'):
        break

cap.release()
cv2.destroyAllWindows()
```

inRange 输出一张 0/255 掩码：落在阈值区间内的像素是白，其余是黑。bitwise_and 配合 mask 参数，等于"只保留掩码为白的地方"。如果掩码全是噪点或全黑，几乎都是阈值问题——先写个小脚本打印目标物体几个采样点的 HSV 值，再据此设区间。

### 再深一步

红色是特例：它的 H 从 0 附近一直绕到 179 附近，横跨色环两端。所以追踪红色要建两个掩码（例如 0~10 与 170~179）再相加。另外 S、V 的下限别设成 0，否则黑白灰会统统混进来。

## 绘图与实时帧率标注

OpenCV 的绘图函数直接修改传入的图像（就地修改），想保留原图要先 copy()。四个最常用的函数：line 画线段，rectangle 画矩形（厚度传 -1 表示实心填充），circle 画圆，putText 写文字。注意 putText 只支持 ASCII 字符，写中文会变成问号。

把它们组合成一个帧率标注小工具：

```python
import time
import cv2

cap = cv2.VideoCapture(0)
prev = time.time()
fps = 0.0

while True:
    ret, frame = cap.read()
    if not ret:
        break
    now = time.time()
    fps = 0.9 * fps + 0.1 / max(now - prev, 1e-6)   # 指数滑动平均，数字不抖
    prev = now

    h, w = frame.shape[:2]
    # 中心十字准星：两条短线加一个圆
    cv2.line(frame, (w // 2 - 20, h // 2), (w // 2 + 20, h // 2), (0, 255, 0), 1)
    cv2.line(frame, (w // 2, h // 2 - 20), (w // 2, h // 2 + 20), (0, 255, 0), 1)
    cv2.circle(frame, (w // 2, h // 2), 30, (0, 255, 0), 2)
    # 左上角黑底信息框 + 帧率文字
    cv2.rectangle(frame, (10, 10), (150, 46), (0, 0, 0), -1)
    cv2.putText(frame, f"FPS: {fps:.1f}", (16, 38),
                cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 255, 0), 2, cv2.LINE_AA)

    cv2.imshow("fps demo", frame)
    if cv2.waitKey(20) & 0xFF == ord('q'):
        break

cap.release()
cv2.destroyAllWindows()
```

帧率用指数滑动平均（exponential moving average）而不是每帧直接算，否则数字会剧烈跳动。也可以用 cv2.getTickCount() 除以 cv2.getTickFrequency() 计时，效果相同且不依赖 time 模块。cv2.LINE_AA 是抗锯齿线型，文字和细线加上它观感明显更好。

## 常见的坑

- 症状：取到的像素位置总不对。原因：写成了 img[x, y]。NumPy 行在前，永远是 img[y, x]。
- 症状：改了 ROI，原图莫名其妙也变了。原因：切片返回视图，要独立副本必须 .copy()。
- 症状：HSV 阈值怎么调都不对。原因：把 H 当成 0~359 调了，OpenCV 里是 0~179；另外 inRange 的区间包含两端，上下界顺序 (lower, upper) 不能反。
- 症状：putText 想写中文，显示成一串问号。原因：它不支持非 ASCII 字符，需要用 Pillow 在数组上绘制中文再转回来。
- 症状：img = img * 0.5 之后 imshow 报错或图像全黑全白。原因：运算把 dtype 变成了 float，显示前要 np.clip(img, 0, 255).astype(np.uint8)。

## 小结

- ROI 切片是视图，改它就是改原图；要独立副本用 .copy()
- 批量像素操作用布尔掩码和数组运算，性能比 Python 循环高几个数量级
- HSV 把颜色直觉参数化，H 范围是 0~179；inRange + bitwise_and 是颜色分割的固定套路
- 绘图函数就地修改图像；putText 只能画 ASCII；帧率显示用滑动平均更稳

## 动手练习

- 在摄像头画面四角画 L 形取景框（提示：每个角画两条 line，坐标从 frame.shape 算出）。
- 把蓝色追踪器改成可调阈值：用 cv2.createTrackbar 给 H、S、V 各建滑条，实时观察掩码变化（提示：cv2.getTrackbarPos 读取当前值）。
- 统计掩码里前景像素占整幅画面的比例（提示：np.count_nonzero(mask) 除以 mask.size）。

下一章预告：画面太脏看不清？我们请出滤波家族，然后沿着边缘一路摸到轮廓，完成一个形状识别小项目。
