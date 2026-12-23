---
category: 编程开发实战
date: 2026-10-13
draft: false
series: opencv
series_order: 1
series_title: OpenCV 图像处理
tags: [OpenCV, 图像处理]
title: OpenCV 01 · 环境搭建与图像基础
---

## 本篇你要学会

- 装好 OpenCV，并避开 Python 安装包里几个常见的坑
- 建立"图像就是 NumPy 数组"的核心直觉：shape、dtype 与 BGR 通道顺序
- 用 imread、imshow、imwrite 完成图像的读取、显示与保存
- 打开摄像头、读写视频文件，并解决中文路径与窗口显示的烦人问题

作为系列第一章，先把地基打好。后面五章的所有代码都建立在一个事实上：在 OpenCV 眼里，图像不是什么神秘对象，而是一块规规矩矩的 NumPy 数组。理解了这一点，后面的一切操作都会变得透明。

## OpenCV 是什么，怎么装

OpenCV（Open Source Computer Vision Library）是用 C++ 编写的开源计算机视觉（Computer Vision）库，提供从滤波、几何变换到特征匹配、相机标定、深度学习推理的成套工具。它性能好、跨平台、文档全，是进入视觉领域绕不开的第一站。我们在 Python 里使用它的官方绑定，导入名固定为 cv2（历史遗留命名，与 Python 2 无关）。

安装只需一条命令，顺便验证版本：

```bash
pip install opencv-python
python -c "import cv2; print(cv2.__version__)"
```

三个注意事项：

- PyPI 上的 opencv-python 只包含主模块；opencv-contrib-python 额外带扩展模块（如 ArUco 标记、更多跟踪器等）。两者只能装一个，同时安装会互相覆盖文件，导致某些模块"时有时无"。
- 在没有图形界面的服务器或容器里，请装 opencv-python-headless，它去掉了 GUI 依赖。
- 教程代码以 OpenCV 4.x 为准（4.5 及以上均可运行），Python 3.8+ 即可。

## 图像就是 NumPy 数组

### 直观理解

一张彩色图片在内存里就是一个三维数组：形状 (高, 宽, 通道)。每个元素是 0 到 255 的无符号 8 位整数（dtype 为 uint8）。最容易被新手忽略的一点：OpenCV 的通道顺序是 BGR（蓝、绿、红），不是 RGB。这是历史原因——早期相机厂商与 Windows 位图格式普遍采用 BGR 排列，OpenCV 沿用至今。

灰度图（grayscale image）则没有通道维，形状是 (高, 宽)。彩色转灰度并不是简单平均，而是按人眼对三种颜色的敏感度加权：

$Y = 0.299R + 0.587G + 0.114B$

### 最小示例

```python
import cv2

img = cv2.imread("lena.png")
print(img.shape)    # (512, 512, 3)：高 512、宽 512、3 通道
print(img.dtype)    # uint8
print(img[0, 0])    # 左上角像素，输出形如 [B G R] 的数组

gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
print(gray.shape)   # (512, 512)：二维，没有通道维
```

### 再深一步

下标顺序是 img[行, 列]，也就是 img[y, x]：第一个下标是纵向的 y，第二个才是横向的 x。这个顺序和数学坐标习惯相反，是后面所有切片操作的基础，现在就要刻进脑子里。

另外，保存时 OpenCV 按扩展名自动选择编码器：.png 无损、体积大，.jpg 有损、体积小。若处理过程中出现过浮点运算，记得最后用 np.clip(...) 再 .astype(np.uint8) 转回 8 位，否则显示和保存都会异常。

## 读写图像与窗口显示

读取用 imread，显示用 imshow，保存用 imwrite。下面的最小闭环同时包含了中文路径的对策：

```python
import cv2
import numpy as np

img = cv2.imread("lena.png")
if img is None:
    raise FileNotFoundError("读图失败：路径错误或文件不是有效图片")

cv2.imshow("demo", img)
cv2.waitKey(0)               # 等待按键，参数为毫秒，0 表示一直等
cv2.destroyAllWindows()      # 关闭所有 OpenCV 窗口

# Windows 中文路径的安全读写：绕过 imread/imwrite，走字节流
def imread_cn(path, flags=cv2.IMREAD_COLOR):
    return cv2.imdecode(np.fromfile(path, dtype=np.uint8), flags)

def imwrite_cn(path, img, ext=".png"):
    cv2.imencode(ext, img)[1].tofile(path)
```

三件事要记住：

- imread 失败不报错，只返回 None。所有读图代码都应先判断 None，否则报错会推迟到 imshow 才出现，很难排查。
- imshow 之后必须调用 waitKey，窗口才会真正刷新（它在内部驱动 GUI 事件循环）。waitKey 返回按键码，常用 `key & 0xFF == ord('q')` 判断是否按了 q。
- destroyAllWindows 负责收尾；视频循环里不关窗口，界面会越来越卡。

关于中文路径：在 Windows 上，imread/imwrite 底层按系统默认编码处理文件名，包含中文的路径经常静默失败。上面的 imdecode 加 np.fromfile 从 Python 层读入字节流，不受此影响；imencode 返回 (是否成功, 字节缓冲)，取下标 [1] 再 tofile 写盘即可。这两个小函数建议存进工具文件，全系列都会用到。

## 摄像头与视频读写

视频本质上就是一帧帧图像，所以流程仍是"取帧 → 处理 → 显示"。VideoCapture 既能打开摄像头（传设备编号），也能打开视频文件（传路径）：

```python
import cv2

cap = cv2.VideoCapture(0)        # 0 是默认摄像头，外接设备依次是 1、2...
if not cap.isOpened():
    raise RuntimeError("摄像头打开失败")

while True:
    ret, frame = cap.read()      # ret 为 False 表示没有更多帧
    if not ret:
        break
    cv2.imshow("camera", frame)
    if cv2.waitKey(20) & 0xFF == ord('q'):   # 每 20ms 取一次按键
        break

cap.release()                    # 释放设备，必须调用
cv2.destroyAllWindows()
```

写视频用 VideoWriter，构造时需要四样东西：输出文件名、四字符码（FourCC，指定编码器）、帧率、帧尺寸。帧尺寸必须和实际写入的每一帧完全一致，差一个像素都写不出文件：

```python
import cv2

cap = cv2.VideoCapture(0)
w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
writer = cv2.VideoWriter("out.mp4", cv2.VideoWriter_fourcc(*"mp4v"), 30.0, (w, h))

while True:
    ret, frame = cap.read()
    if not ret:
        break
    writer.write(frame)
    cv2.imshow("recording", frame)
    if cv2.waitKey(1) & 0xFF == ord('q'):
        break

writer.release()
cap.release()
cv2.destroyAllWindows()
```

关于编码：opencv-python 自带 FFmpeg，"mp4v"（MPEG-4 Part 2）配合 .mp4 在 Windows 和 macOS 上通常可直接使用；如果生成的文件打不开，换成 "XVID" 加 .avi 后缀是最稳的组合。编码器可用性与操作系统相关，属于环境敏感内容，出问题先换编码再排查代码。

## 常见的坑

- 症状：imshow 报 size.width>0 之类的断言错误。原因：imread 返回了 None 却直接拿去显示。先判断 None，再查路径与文件格式。
- 症状：窗口一闪而过或画面不动。原因：忘记 waitKey，或 waitKey 传 0 导致一直阻塞。循环显示要传小毫秒数如 20。
- 症状：用 matplotlib 显示 OpenCV 图像，颜色发蓝发红。原因：BGR 与 RGB 顺序相反，显示前用 cv2.cvtColor(img, cv2.COLOR_BGR2RGB) 转一下。
- 症状：中文路径的图死活读不到。原因：Windows 下 imread 对非 ASCII 路径支持差，改用本节的 imdecode 方案。
- 症状：import cv2 后某些函数不存在或行为诡异。原因：opencv-python 与 opencv-contrib-python 同时安装，先卸载两者再装其一。
- 症状：视频文件生成后 0 KB 或打不开。原因：帧尺寸与 VideoWriter 初始化不一致，或编码器与扩展名不匹配。

## 小结

- 图像即 NumPy 数组：彩色 (高, 宽, 3)，灰度 (高, 宽)，dtype 几乎总是 uint8
- 下标顺序是 img[y, x]，通道顺序是 BGR，跨库显示前先转换
- 读图写图失败不抛异常，要靠返回值判断；中文路径用 imdecode/imencode 绕过
- 视频 = 图像序列：VideoCapture 读、VideoWriter 写、release 收尾，帧尺寸必须严格一致

## 动手练习

- 给摄像头程序加截图功能：按下 s 键时保存当前帧（提示：把 waitKey 的返回值和 ord('s') 比较，命中时调用 imwrite_cn）。
- 读一张彩色图，分别打印 B、G、R 三个通道的平均值，判断这张图整体偏什么颜色（提示：img[:, :, 0].mean() 是 B 通道均值）。
- 把 imread_cn 和 imwrite_cn 存进 utils.py 并写个自测入口（提示：以后每章都可以 import 它）。

下一章预告：我们把镜头拉近到单个像素——切片、ROI 裁剪、色彩空间，再顺手做一个实时帧率标注小工具。
