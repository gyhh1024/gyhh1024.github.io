---
category: 编程开发实战
date: 2026-10-18
draft: false
series: opencv
series_order: 6
series_title: OpenCV 图像处理
tags: [OpenCV, 图像处理]
title: OpenCV 06 · 视频处理与 DNN 实战
---

## 本篇你要学会

- 用帧间差分和 MOG2 背景减除把运动目标从画面里"抠"出来
- 掌握 cv2.dnn 加载 ONNX 模型做推理的通用四步
- 完成"移动目标计数器"综合项目，把整条流水线串起来
- 记住视频处理里最见效的几个性能优化手段

上一章我们把相机的参数摸清了；这一章回到最常见的工作形态——对着一段持续到来的视频流稳定地干活。这也是全系列的收官章：读帧、绘图、滤波、轮廓、跟踪的思路，将全部串进同一条流水线。

## 运动检测：帧差与背景减除

### 帧间差分

最朴素的想法：相邻两帧相减。没动的地方差值接近 0，动过的地方差值很大。帧间差分（frame differencing）的核心就一行：`diff = cv2.absdiff(gray_prev, gray_curr)`，再阈值化。它快得飞起，但有两个天生缺陷：目标一动不动就从画面里"消失"，慢速移动也几乎检不出来。

### 背景减除：MOG2

背景减除（background subtraction）维护一个会自我更新的"背景模型"，把当前帧与背景模型相比，差异明显的前景像素标出来。MOG2（Mixture of Gaussians v2）给每个像素建立若干高斯分布的混合模型，能适应光照的缓慢变化，还能顺手标注阴影：

```python
import cv2

cap = cv2.VideoCapture("street.mp4")
backsub = cv2.createBackgroundSubtractorMOG2(history=300, varThreshold=40,
                                             detectShadows=True)

while True:
    ret, frame = cap.read()
    if not ret:
        break
    fg = backsub.apply(frame)
    # 阴影像素值是 127，前景是 255；阈值 200 一刀切掉阴影
    _, fg = cv2.threshold(fg, 200, 255, cv2.THRESH_BINARY)
    cv2.imshow("frame", frame)
    cv2.imshow("foreground", fg)
    if cv2.waitKey(30) & 0xFF == ord('q'):
        break

cap.release()
cv2.destroyAllWindows()
```

两个参数的心法：history 是背景学习的记忆长度，太小会把静止的目标"吸进背景"；varThreshold 决定判定前景的灵敏度。原始掩码总是毛毛糙糙，后面都要接一轮形态学清理——开运算去孤立噪点，闭运算把目标身上的洞补上：

```python
kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, kernel)
fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, kernel)
```

## DNN 模块：让预训练模型上工

### 概念

cv2.dnn 是 OpenCV 内置的推理（inference）引擎，能直接加载 ONNX、TensorFlow 等主流格式训练好的模型，不需要任何深度学习框架在场，CPU 就能跑中小模型。无论分类还是检测，流程固定四步：读模型 → blobFromImage 预处理 → setInput 加 forward → 按模型的输出格式解析结果。

### 最小示例：ONNX 分类

```python
import cv2

net = cv2.dnn.readNetFromONNX("mobilenet.onnx")
img = cv2.imread("test.jpg")

# scalefactor、mean、swapRB 必须与模型训练时的预处理一致
blob = cv2.dnn.blobFromImage(img, scalefactor=1.0 / 255, size=(224, 224),
                             mean=(0, 0, 0), swapRB=True, crop=False)
net.setInput(blob)
out = net.forward()
print(out.shape)    # 分类模型通常是 (1, 类别数)，每列是各类得分
```

blob（NCHW 四维张量）这个词不用怕，它就是"给神经网络喂的标准化图像批"。三个预处理参数是精度生死线：blobFromImage 内部先减 mean 再乘 scalefactor；swapRB 负责 BGR 转 RGB——OpenCV 读图是 BGR，而多数模型按 RGB 训练，忘了传 True 是"模型能跑但结果离谱"的头号原因。

目标检测模型的输出布局各不相同（YOLO 系尤其爱变），通用后处理是：按置信度过滤候选框，再用 `cv2.dnn.NMSBoxes` 做非极大值抑制（Non-Maximum Suppression，把同一物体的重叠框只留最好的那个），最后画框标注。具体解析代码要以所用模型的文档为准。

### 换后端与加速

net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV) 与 net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU) 是默认组合；安装了带 CUDA 支持的 OpenCV 构建后，可以切到 DNN_BACKEND_CUDA 加 DNN_TARGET_CUDA，检测帧率常有数倍提升。后端可用性取决于你的 OpenCV 构建方式，属于环境敏感配置。

## 综合项目：移动目标计数器

### 需求与设计

在视频里画一条计数线，目标从上往下越过它就计一次数。流水线：MOG2 前景 → 阈值去阴影 → 形态学清理 → findContours → 面积过滤 → 取质心；质心跟踪用最朴素的最近邻配对——当前帧质心落在上一帧质心 60 像素内就算同一个目标，跨线即计数。

```python
import cv2

LINE_Y = 240                       # 计数线的 y 坐标，按视频分辨率调
MIN_AREA = 1200                    # 小于此面积的轮廓视为噪声
backsub = cv2.createBackgroundSubtractorMOG2(history=300, varThreshold=40)
kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))

cap = cv2.VideoCapture("street.mp4")
prev_centers = {}                  # 目标id -> 上一帧质心 (x, y)
next_id = 0
count = 0

while True:
    ret, frame = cap.read()
    if not ret:
        break

    fg = backsub.apply(frame)
    _, fg = cv2.threshold(fg, 200, 255, cv2.THRESH_BINARY)
    fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, kernel)
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, kernel)

    contours, _ = cv2.findContours(fg, cv2.RETR_EXTERNAL,
                                   cv2.CHAIN_APPROX_SIMPLE)
    detections = []
    for cnt in contours:
        if cv2.contourArea(cnt) < MIN_AREA:
            continue
        x, y, w, h = cv2.boundingRect(cnt)
        detections.append((x + w // 2, y + h // 2, (x, y, w, h)))

    # 最近邻配对：把当前帧质心挂到上一帧的目标 id 上
    new_centers = {}
    for cx, cy, box in detections:
        matched = None
        for oid, (px, py) in prev_centers.items():
            if abs(px - cx) < 60 and abs(py - cy) < 60:
                matched = oid
                break
        if matched is None:            # 新目标登场
            matched = next_id
            next_id += 1
        new_centers[matched] = (cx, cy)
        # 上一帧在线上方、这一帧到了线下方：完成一次跨越
        if prev_centers and matched in prev_centers \
                and prev_centers[matched][1] < LINE_Y <= cy:
            count += 1
        cv2.rectangle(frame, box[:2],
                      (box[0] + box[2], box[1] + box[3]), (0, 255, 0), 2)

    prev_centers = new_centers
    cv2.line(frame, (0, LINE_Y), (frame.shape[1], LINE_Y), (0, 0, 255), 2)
    cv2.putText(frame, f"Count: {count}", (10, 40),
                cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 255, 255), 2)
    cv2.imshow("counter", frame)
    if cv2.waitKey(1) & 0xFF == ord('q'):
        break

cap.release()
cv2.destroyAllWindows()
```

这个跟踪逻辑在目标交叉时会串号、遮挡时会分裂出重复 id，教学版够用；生产环境要换成更完善的跟踪方案（IoU 匹配、SORT 一类），思路不变：检测负责位置，跟踪负责身份。

### 性能优化要点

- 降采样：处理前把帧缩小一半，像素量降到四分之一，滤波和轮廓分析都受益；结果坐标乘回去即可。
- ROI：只处理业务关心的区域，比如计数线附近的一条横带，画面其余部分直接跳过。
- 通道与精度：全程用灰度 uint8 运算，能不转彩色就不转。
- 读写分离：把 cap.read() 放进独立线程，用 queue.Queue 缓冲，解码慢就不再拖累处理循环（下面是接在计数器脚本里用的读取线程）：

```python
import queue
import threading

def reader(cap, q):
    while True:
        ret, frame = cap.read()
        if not ret:
            break
        q.put(frame)
    q.put(None)                    # 结束标记

q = queue.Queue(maxsize=8)
threading.Thread(target=reader, args=(cap, q), daemon=True).start()
```

- 检测降频：DNN 检测不必每帧都跑，每 N 帧跑一次，中间帧用便宜的质心跟踪维持目标身份。
- 后端加速：有余力时把 DNN 切到 CUDA 后端，或用 OpenVINO 后端提升 CPU 推理速度。

## 常见的坑

- 症状：前景掩码里目标周围有一圈灰影。原因：那是 MOG2 标注的阴影（像素值 127），后续步骤前先用 threshold(…, 200, …) 切掉。
- 症状：静止的目标越停越"消失"。原因：history 太短，背景模型把目标学了进去；参数要贴合场景节奏。
- 症状：DNN 输出乱七八糟但程序不报错。原因：blobFromImage 的 mean、scalefactor、swapRB 或 size 与训练预处理不一致，对照模型文档逐项核对。
- 症状：同一物体被框出一堆重叠框。原因：没做 NMS，或置信度阈值给得太低。
- 症状：VideoWriter 生成的文件打不开。原因：fps、帧尺寸与实际不符，或编码器不支持（第一章的老朋友，在长视频项目里更常见）。
- 症状：多线程读帧后偶尔卡死。原因：有界 Queue 满时 put 会阻塞，消费端必须每帧 get；队列要有界以防内存膨胀。

## 小结

- 帧差最便宜但对静止目标无效；MOG2 自适应背景且标注阴影，是运动检测的默认选择
- cv2.dnn 四步固定流程：读模型、blobFromImage、setInput、forward；预处理参数必须对齐训练配置
- 计数器项目的骨架：背景减除 → 形态学 → 轮廓 → 质心跟踪 → 跨线判定
- 提速三板斧：降采样、ROI、检测降频；再配合读写分离与硬件后端

## 动手练习

- 把计数器改成双向统计：上行、下行各一个数（提示：记录跨越方向，比较 prev_centers 里 y 的变化方向）。
- 用手机拍 10 秒门口视频完整跑通项目（提示：LINE_Y 和 MIN_AREA 要按视频分辨率和目标大小重新标定）。
- 把 DNN 检测接进流水线：只统计"人"这一类跨线（提示：解析输出时保留类别索引，计数前按类别过滤）。

全系列到这里收官了。六章从一块数组出发，走过滤波、轮廓、特征、标定，最后汇入视频与深度学习的实战。想继续深入，有两个方向值得走：一是把 cv2.dnn 换成完整的深度学习工作流，二是钻研多相机几何与 SLAM——无论选哪条路，这一系列打下的地基都在脚下。
