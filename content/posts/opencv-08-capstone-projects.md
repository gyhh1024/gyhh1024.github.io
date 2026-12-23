---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 8
series_title: OpenCV
tags: [OpenCV, 图像处理, 计算机视觉]
title: OpenCV 08 · 综合实战：文档扫描仪、车牌定位与视频 DNN 推理
summary: 串联角点排序、单应性矫正与自适应二值化完成文档扫描仪；用颜色/形态学/Otsu 多先验做车牌字符分割；最后实现光流追踪与 cv2.dnn 加载 ONNX 的 NMS 后处理。
---

## 本章目标与前置知识

前七章把 OpenCV 的“零件”拆了个遍。真实项目不会只考一个 API，而是把若干弱先验串成流水线，让每一级只做一件有把握的事，把失败限制在局部。本章用三个项目收束：文档扫描仪、车牌字符分割、视频光流与 ONNX 推理，分别代表“几何优先”“颜色/形态学优先”“学习模型优先”三种路线。

阅读完本章后，你应当能够：

- 独立组装文档扫描仪：找纸边 → 逼近四边形 → 角点排序 → 单应矫正 → 自适应二值化，并手算输出尺寸。
- 设计多先验串联：用 HSV、形态学、最大轮廓、Otsu 与 `RETR_LIST` 把车牌从全图矩形空间压到字符框。
- 识别 OpenCV 4.x 与 5.x 的破坏性差异，写出不依赖单一版本形状的稳健代码。
- 推导 LK 光流的亮度恒定方程与窗口正规方程，手算小窗口速度并解释孔径问题。
- 用 `cv2.dnn` 加载 ONNX，正确完成预处理、`(1,84,8400)` 解码、类别感知 NMS 与坐标回映射。
- 从吞吐、延迟、线程与部署约束出发，对视频流水线做可量化的性能优化。

**前置知识**：第 03 章的单应性、第 05 章的 Canny/形态学、第 06 章的轮廓层级与 `approxPolyDP`、第 07 章的几何直觉。代码按 OpenCV 4.x 验证，5.x 差异在项目二集中说明。

## 项目一：文档扫描仪——从斜拍到扫描件

手机拍一张纸，得到的是梯形：近处边更长，原本平行的纸边向远处收拢。仿射变换保持平行，只能把矩形变成平行四边形；必须用 8 自由度的单应性 $H$。目标可拆成：先把四个角找对，再把四边形映回矩形，最后做成白底黑字。

```svg
<!-- caption: 图 8-1：文档扫描仪七步流水线、角点排序手算与自适应阈值局部窗口 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-8a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">文档扫描仪：找边 → 找角 → 排序 → 单应矫正 → 自适应二值化</text>

  <rect x="23" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="73" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">① 灰度+高斯</text>
  <text x="73" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">gray + blur</text>
  <rect x="132" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="182" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">② Canny</text>
  <text x="182" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">50 / 150 + dilate</text>
  <rect x="241" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="291" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">③ 最大轮廓</text>
  <text x="291" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">RETR_EXTERNAL</text>
  <rect x="350" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">④ 四边形逼近</text>
  <text x="400" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">approxPolyDP</text>
  <rect x="459" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="509" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">⑤ 角点排序</text>
  <text x="509" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">x+y / y−x</text>
  <rect x="568" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="618" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">⑥ 单应矫正</text>
  <text x="618" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">warpPerspective</text>
  <rect x="677" y="48" width="100" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="727" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">⑦ 自适应阈值</text>
  <text x="727" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">adaptiveThreshold</text>

  <line x1="123" y1="77" x2="131" y2="77" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-8a)"/>
  <line x1="232" y1="77" x2="240" y2="77" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-8a)"/>
  <line x1="341" y1="77" x2="349" y2="77" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-8a)"/>
  <line x1="450" y1="77" x2="458" y2="77" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-8a)"/>
  <line x1="559" y1="77" x2="567" y2="77" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-8a)"/>
  <line x1="668" y1="77" x2="676" y2="77" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-8a)"/>

  <rect x="18" y="126" width="390" height="216" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="146" font-size="11" font-weight="600" fill="var(--svg-ink)">角点排序与尺寸（示例）</text>
  <polygon points="70,176 190,161 214,286 55,300" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <circle cx="70" cy="176" r="3.5" fill="var(--svg-ink)"/>
  <circle cx="190" cy="161" r="3.5" fill="var(--svg-ink)"/>
  <circle cx="214" cy="286" r="3.5" fill="var(--svg-ink)"/>
  <circle cx="55" cy="300" r="3.5" fill="var(--svg-ink)"/>
  <text x="62" y="170" text-anchor="end" font-size="10" font-weight="600" fill="var(--svg-ink)">TL</text>
  <text x="198" y="157" font-size="10" font-weight="600" fill="var(--svg-ink)">TR</text>
  <text x="220" y="300" font-size="10" font-weight="600" fill="var(--svg-ink)">BR</text>
  <text x="46" y="306" text-anchor="end" font-size="10" font-weight="600" fill="var(--svg-ink)">BL</text>
  <text x="222" y="180" font-size="10" fill="var(--svg-ink)">s = x + y：300, 630, 1220, 765</text>
  <text x="222" y="202" font-size="10" fill="var(--svg-ink)">d = y − x：−220, −490, 0, 385</text>
  <text x="222" y="226" font-size="10" font-weight="600" fill="var(--svg-green)">TL=min s，BR=max s</text>
  <text x="222" y="246" font-size="10" font-weight="600" fill="var(--svg-green)">TR=min d，BL=max d</text>
  <text x="222" y="270" font-size="10" fill="var(--svg-ink)">W=421，H=542（对边取 max）</text>
  <text x="222" y="292" font-size="10" fill="var(--svg-muted)">45° 菱形并列 → 改极角排序</text>
  <text x="34" y="326" font-size="10" fill="var(--svg-muted)">顺序错位不报错，只会把纸旋转/镜像</text>

  <rect x="420" y="126" width="362" height="216" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="436" y="146" font-size="11" font-weight="600" fill="var(--svg-ink)">输出尺寸与自适应阈值</text>
  <text x="436" y="170" font-size="10" fill="var(--svg-ink)">对边欧氏距离：上 301.5，下 421.5</text>
  <text x="436" y="190" font-size="10" fill="var(--svg-ink)">左 539.6，右 542.3 ⇒ W=421，H=542</text>
  <text x="436" y="212" font-size="10" fill="var(--svg-ink)">dsize=(W,H)；输出 shape=(H,W,3)</text>
  <text x="436" y="238" font-size="10" fill="var(--svg-ink)">5×5 局部：6 个字的 35 + 19 个纸的 215</text>
  <text x="436" y="258" font-size="10" fill="var(--svg-ink)">mean=(6×35+19×215)/25=171.8</text>
  <text x="436" y="278" font-size="10" fill="var(--svg-ink)">T=mean−C=159.8（C=12）；字→0，纸→255</text>
  <text x="436" y="300" font-size="10" fill="var(--svg-ink)">阴影：mean 89.6，T=77.6；纸 110→255，字 25→0</text>
  <text x="436" y="324" font-size="10" fill="var(--svg-muted)">全局阈值会把阴影纸判黑 → 需局部阈值</text>
</svg>
```

### 找纸边：Canny、面积先验与多边形逼近

第一步不是“找矩形”，而是“找纸的轮廓”：灰度化 + $5\times5$ 高斯模糊压掉纸面纹理，Canny 用 50/150 提取边缘；纸边可能被阴影、反光打断，再对边缘图做一次 $3\times3$ 膨胀连接断点。随后：

1. `findContours(edges, RETR_EXTERNAL, CHAIN_APPROX_SIMPLE)` 只取最外层；
2. `max(contours, key=cv2.contourArea)` 选最大者，并设面积下限（如画面 1%）；
3. `arcLength(cnt, True)` 求闭合周长 $P$，在 $\varepsilon\in[0.01P,0.06P]$ 内循环 `approxPolyDP`，直到返回 4 个顶点；
4. 仍不成功则退回 `cv2.boxPoints(cv2.minAreaRect(cnt))`，再重新排序（`boxPoints` 顺序不保证）。

$\varepsilon$ 是“允许多弯的边拉直多少像素”：太小会保留 5、6 个角，太大会削掉纸角或把桌面框进来。按周长比例扫一遍即可。画面有多个矩形时，再加长宽比接近 $1.414$、四角靠内等先验；仍失败就降级为交互式点四角——可手工兜底往往比追求全自动更重要。

### 角点排序：$x+y$ 与 $y-x$ 的几何

`getPerspectiveTransform` 是“第 $i$ 个源点映射到第 $i$ 个目标点”，它不知道哪个角是左上。因此必须把四点排成固定顺序 `[TL, TR, BR, BL]`。图像坐标 $y$ 向下，令

$$
s=x+y,\qquad d=y-x
$$

- $s=c$ 是斜率为 $-1$ 的直线族，法线方向 $(1,1)$：离原点最近的左上角 $s$ 最小，右下角 $s$ 最大。
- $d=c$ 是斜率为 $+1$ 的直线族：右上角“$x$ 大、$y$ 小”，$d$ 最小；左下角“$x$ 小、$y$ 大”，$d$ 最大。

**手算示例**：四点 $(260,40)$、$(560,70)$、$(610,610)$、$(190,575)$。先按给出的顺序算：

| 点 | $(x,y)$ | $s=x+y$ | $d=y-x$ |
| --- | --- | --- | --- |
| $P_1$ | $(260,40)$ | 300 | −220 |
| $P_2$ | $(560,70)$ | 630 | −490 |
| $P_3$ | $(610,610)$ | 1220 | 0 |
| $P_4$ | $(190,575)$ | 765 | 385 |

于是 $s$ 最小的是 $P_1$（TL），最大的是 $P_3$（BR）；$d$ 最小的是 $P_2$（TR），最大的是 $P_4$（BL）。排序结果为 `[TL, TR, BR, BL]`。代码中 `np.diff(pts, axis=1)` 算的是“后一列减前一列”，即 $y-x$；写成 $x-y$ 会把 TR 与 BL 互换，后果是镜像或旋转 180° 且不报错。

这个技巧的边界是**旋转接近 45° 的菱形会并列**：$(100,0),(200,100),(100,200),(0,100)$ 的 $s$ 为 $100,300,300,100$，$d$ 为 $-100,-100,100,100$，`argmin` 选谁取决于数组顺序。稳妥替代是**按质心极角排序**：求均值 $(\bar x,\bar y)$，按 $\theta_i=\operatorname{atan2}(y_i-\bar y,x_i-\bar x)$ 排成循环顺序，再选 $s$ 最小的点作 TL；图像坐标下角度增大对应视觉顺时针。

### 输出尺寸、单应矫正与 `dsize` 约定

目标矩形的宽高要用源四边形的**欧氏边长**估计：

$$
W=\max\left(\lVert BR-BL\rVert,\ \lVert TR-TL\rVert\right),\qquad
H=\max\left(\lVert TR-BR\rVert,\ \lVert TL-BL\rVert\right)
$$

**手算**（沿用上例）：

- 上边 $\lVert TR-TL\rVert=\sqrt{300^2+30^2}=\sqrt{90900}\approx301.5$；
- 下边 $\lVert BR-BL\rVert=\sqrt{420^2+35^2}=\sqrt{177625}\approx421.5$；
- 左边 $\lVert TL-BL\rVert=\sqrt{70^2+535^2}=\sqrt{291125}\approx539.6$；
- 右边 $\lVert TR-BR\rVert=\sqrt{50^2+540^2}=\sqrt{294100}\approx542.3$。

所以 $W=421$、$H=542$（取整），`warpPerspective` 的 `dsize=(421,542)`，返回 `shape=(542,421,3)`。若误用曼哈顿距离 $|\Delta x|+|\Delta y|$：上边 330、下边 455、左边 605、右边 590，会得到 $W=455$、$H=605$——看起来“差不多”，但长宽比和文字形状全错。目标点写成

$$
(0,0),\quad(W-1,0),\quad(W-1,H-1),\quad(0,H-1)
$$

用 $W-1$ 是因为像素中心从 0 开始。取对边较长者是为了不降采样近处；代价是较短边被拉伸。已知 A4 时可用 $W:H=210:297$ 固定比例，但检测框偏大或纸张不是 A4 会把误差一起带进输出，只算可选增强。

### 自适应阈值：局部均值减 $C$

扫描件需要“白纸黑字”。全局 Otsu 只找一个阈值，遇到一侧亮、一侧暗的阴影页会失效：亮区纸面 240、阴影区 110、文字 35，若全局阈值在 140 附近，阴影纸 110 会被判黑。自适应阈值用邻域均值（或高斯加权和）减常数 $C$ 作阈值：

$$
T(x,y)=\operatorname{mean}_{\text{block}}(x,y)-C
$$

`THRESH_BINARY` 在 `src > T` 时取 `maxValue`，否则取 0。**手算**（5×5 便于展开；代码用 21×21）：$5\times5$ 窗口里 6 个文字 35、19 个纸面 215，均值

$$
\frac{6\times35+19\times215}{25}=\frac{4295}{25}=171.8
$$

取 $C=12$ 得 $T=159.8$：文字 35 → 0，纸面 215 → 255。阴影窗口里文字 25、纸面 110，均值 89.6，$T=77.6$：纸面 110 → 255，文字 25 → 0——阈值跟着亮度走。`blockSize` 必须为大于 1 的奇数；太小把噪声当文字，太大在粗笔画周围留白晕。`ADAPTIVE_THRESH_GAUSSIAN_C` 只把均值换成中心权重更高的高斯窗口；$C$ 越大文字越粗。

### 合成文档与完整代码

下面的脚本先合成一张“斜拍文档”——白纸黑字贴到深色桌面上，再把纸面透视成梯形——然后完整跑一遍扫描仪流程。它不依赖任何外部图片，适合直接验证几何与阈值参数。

```python
import cv2
import numpy as np


def build_synthetic_photo():
    """合成斜拍文档：白纸黑字贴到深色桌面上。"""
    page = np.full((700, 500, 3), 245, np.uint8)
    lines = ["OpenCV 08", "Document Scanner", "1. Canny edges", "2. Largest contour",
             "3. Four corners", "4. Homography", "5. Adaptive threshold", "6. Scan output"]
    for i, text in enumerate(lines):
        y = 72 + i * 72
        scale = 1.1 if i < 2 else 0.8
        cv2.putText(page, text, (36, y), cv2.FONT_HERSHEY_SIMPLEX, scale,
                    (25, 25, 25), 3 if i < 2 else 2, cv2.LINE_AA)
        if i >= 1:
            cv2.line(page, (36, y + 22), (464, y + 22), (200, 200, 200), 1)

    src = np.float32([[0, 0], [499, 0], [499, 699], [0, 699]])
    dst = np.float32([[260, 40], [560, 70], [610, 610], [190, 575]])
    H = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(page, H, (800, 640))
    mask = cv2.warpPerspective(np.full((700, 500), 255, np.uint8), H, (800, 640))
    photo = np.full((640, 800, 3), 35, np.uint8)
    photo[mask > 0] = warped[mask > 0]
    return photo


def order_points(pts):
    pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)                   # x + y
    d = np.diff(pts, axis=1).reshape(-1)  # y - x
    return np.float32([pts[np.argmin(s)], pts[np.argmin(d)],
                       pts[np.argmax(s)], pts[np.argmax(d)]])


def find_quad(img):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 50, 150)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        raise RuntimeError("没有找到纸张轮廓")
    cnt = max(contours, key=cv2.contourArea)
    if cv2.contourArea(cnt) < 0.01 * gray.size:
        raise RuntimeError("最大轮廓太小，不像一张纸")
    peri = cv2.arcLength(cnt, True)
    for eps in np.arange(0.01, 0.07, 0.005):
        approx = cv2.approxPolyDP(cnt, eps * peri, True)
        if len(approx) == 4:
            return approx.reshape(4, 2).astype(np.float32)
    return cv2.boxPoints(cv2.minAreaRect(cnt)).astype(np.float32)


def scan_document(img):
    quad = order_points(find_quad(img))
    tl, tr, br, bl = quad
    W = int(max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl)))
    H = int(max(np.linalg.norm(tr - br), np.linalg.norm(tl - bl)))
    dst = np.float32([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]])
    M = cv2.getPerspectiveTransform(quad, dst)
    warped = cv2.warpPerspective(img, M, (W, H))
    gray = cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY)
    scan = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                 cv2.THRESH_BINARY, 21, 12)
    return warped, scan, quad, (W, H)


if __name__ == "__main__":
    photo = build_synthetic_photo()
    warped, scan, quad, size = scan_document(photo)
    print("quad [TL,TR,BR,BL] ≈", np.round(quad, 1).tolist())
    print("scan size (W,H) ≈", size)
    print("warped shape =", warped.shape, "binary unique =", np.unique(scan).tolist())
```

输出示例如下（Canny 与轮廓取点会让角点有 1~2 px 偏差，故用“≈”）：

```text
quad [TL,TR,BR,BL] ≈ [[260.0, 40.0], [560.0, 70.0], [610.0, 610.0], [190.0, 575.0]]
scan size (W,H) ≈ (421, 542)
warped shape = (542, 421, 3) binary unique = [0, 255]
```

若角点或输出不对，按“Canny 边缘图 → 轮廓 → 近似四边形 → 排序四点”逐级存图排查，不要同时改四处。纸边对比度低时，可先做一次局部阈值或闭运算再找边；桌面有多个矩形时，面积最大不再可靠，需加长宽比与位置约束。

## 项目二：车牌定位与字符分割——多先验串联

如果只用“矩形”这一个条件在全图搜索，一张 $700\times400$ 的图里轴对齐矩形有多少个？左上角有 $W\cdot H$ 种取法，右下角又要在其右下方，总数约为

$$
N_{\text{box}}=\frac{W(W+1)}{2}\cdot\frac{H(H+1)}{2}
=\frac{700\times701}{2}\cdot\frac{400\times401}{2}
=245350\times80200\approx1.97\times10^{10}
$$

人眼找车牌也不是穷举：先扫颜色，再看“牌子是长方形”“字在牌子里”“字从左到右排”。把这些先验串成逐级缩小的漏斗，就是多先验方法。

```svg
<!-- caption: 图 8-2：车牌多先验漏斗 H0→H6 与蓝底白字车牌的轮廓层级 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">车牌定位：颜色 → 连通性 → 形状 → 对比度 → 尺寸 → 排列</text>

  <rect x="18" y="44" width="390" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="64" font-size="11" font-weight="600" fill="var(--svg-ink)">候选空间漏斗（H0 → H6）</text>
  <polygon points="48,76 378,76 300,300 120,300" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1" opacity="0.55"/>

  <rect x="48" y="76" width="330" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H0 全图轴对齐矩形 ≈ 1.97×10¹⁰</text>
  <rect x="64" y="108" width="298" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="126" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H1 蓝色像素（HSV inRange）</text>
  <rect x="80" y="140" width="266" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="158" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H2 闭 → 开：1 个连通域</text>
  <rect x="94" y="172" width="238" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="190" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H3 最大轮廓 + boundingRect</text>
  <rect x="108" y="204" width="210" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="222" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H4 Otsu+RETR_LIST：17 条</text>
  <rect x="122" y="236" width="182" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="254" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H5 尺寸过滤：剩 8 个</text>
  <rect x="138" y="268" width="150" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="213" y="286" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H6 排序 → 字符框</text>
  <text x="34" y="322" font-size="10" fill="var(--svg-muted)">每级只做一件粗事；串联后搜索空间指数级缩小</text>
  <text x="34" y="338" font-size="10" fill="var(--svg-muted)">先验是假设，不是定理：反例见“常见坑”</text>

  <rect x="420" y="44" width="362" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="436" y="64" font-size="11" font-weight="600" fill="var(--svg-ink)">合成车牌：蓝底白字，白框 + 字符各自成轮廓</text>
  <rect x="445" y="76" width="300" height="72" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <rect x="450" y="81" width="290" height="62" rx="2" fill="none" stroke="var(--svg-bg)" stroke-width="2"/>
  <text x="474" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">A</text>
  <text x="505" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">8</text>
  <text x="536" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">B</text>
  <text x="567" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">2</text>
  <text x="598" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">C</text>
  <text x="629" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">9</text>
  <text x="660" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">D</text>
  <text x="691" y="120" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">E</text>

  <text x="436" y="160" font-size="10" fill="var(--svg-muted)">Otsu 后：白框是环，字符在环内，A/8/B/9/D 还有内孔</text>
  <rect x="445" y="166" width="300" height="72" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="474" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">A</text>
  <text x="505" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">8</text>
  <text x="536" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">B</text>
  <text x="567" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">2</text>
  <text x="598" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">C</text>
  <text x="629" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">9</text>
  <text x="660" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">D</text>
  <text x="691" y="210" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">E</text>
  <rect x="462" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="493" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="524" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="555" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="586" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="617" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="648" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <rect x="679" y="184" width="24" height="36" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>

  <text x="436" y="262" font-size="10" fill="var(--svg-ink)">HSV：BGR(200,80,40) → H=113，S=204，V=200</text>
  <text x="436" y="280" font-size="10" fill="var(--svg-ink)">Otsu：蓝底 gray≈82，白字 255；白框成环</text>
  <text x="436" y="298" font-size="10" fill="var(--svg-ink)">RETR_LIST 才见 17 条；高度 0.25–0.85·ROI</text>
  <text x="436" y="316" font-size="10" fill="var(--svg-ink)">宽度下限 5 px，保住窄字符 I；按 x 排序</text>
  <text x="436" y="334" font-size="10" fill="var(--svg-muted)">绿框 = 过滤后字符框；内孔/边框被尺寸滤掉</text>
</svg>
```

### 颜色先验：HSV 范围与手算

OpenCV 读入的是 BGR。设 $V=\max(R,G,B)$、$m=\min(R,G,B)$、$\Delta=V-m$，则

$$
S=255\cdot\frac{V-m}{V},\qquad
H=\begin{cases}
60\left(\dfrac{G-B}{\Delta}\bmod 6\right), & V=R\\[4pt]
60\left(\dfrac{B-R}{\Delta}+2\right), & V=G\\[4pt]
60\left(\dfrac{R-G}{\Delta}+4\right), & V=B
\end{cases}
$$

因为 8 位 `uint8` 放不下 $0\sim359$，OpenCV 把色相压到 $0\sim179$：$H_{\text{uint8}}=H/2$。对车牌蓝底 BGR 为 $(200,80,40)$：

- $V=200$，$m=40$，$\Delta=160$；最大值在 $B$ 通道，$H=60\times((40-80)/160+4)=225^\circ$，压到 $H=112.5\approx113$；
- $S=255\times160/200=204$，$V=200$。

所以像素的 HSV 是 $(113,204,200)$。取 `lower=(100,90,60)`、`upper=(135,255,255)`，三个条件同时成立才进掩膜；`inRange` 为闭区间。$S\ge90$ 排除灰车身与白字（$S=0$），$V\ge60$ 排除暗部；$H$ 太窄会切掉偏紫/偏青车牌，太宽会放进蓝天与蓝车身。颜色先验只能缩小候选，反例要靠后续形状与字符先验兜底。

### 形态学：先闭后开，再取最大外轮廓

掩膜里白色字是**洞**：O、8、B、D 的内孔还包着蓝色小岛。定位只需“车牌是一整块”，所以先**闭运算**（膨胀后腐蚀）把小岛并回主体，再**开运算**（腐蚀后膨胀）去掉车身噪点。顺序取 close → open：先保证连通再清外围；先开可能先腐蚀掉内孔小岛或削薄连接处，后面再闭补不回来。

结构元用 $7\times7$ 椭圆，半径约 3 px，能跨约 6 px 的缝隙，足以把内孔小岛并回。核太大会吞字符、撑大外轮廓，`boundingRect` 变差；太小则连通域仍碎裂。关键是**字符分割要在原始 ROI 上重新做 Otsu**，不能沿用闭运算后的掩膜。

形态学后，`findContours(mask, RETR_EXTERNAL, CHAIN_APPROX_SIMPLE)` 取最外层，`max(contours, key=cv2.contourArea)` 选最大块，`boundingRect` 得 `(x,y,w,h)`，四周留 8 px 裁 ROI。“最大块 = 车牌”隐含：车牌是最大蓝色块、蓝底对比足够、车牌基本正立、无更大蓝色干扰。蓝天、蓝车身、倾斜 30°、被遮挡成两半都会失效；可加长宽比（约 $3\sim4$）、矩形度 `contourArea/(w*h)`、位置与面积先验，或改用检测模型。

### 字符分割：Otsu 双峰、`RETR_LIST` 与尺寸过滤

ROI 里蓝底白字，灰度图上白字 255、蓝底约 82，直方图近似双峰。Otsu 最大化类间方差

$$
\sigma_b^2(t)=\omega_0(t)\omega_1(t)\left(\mu_0(t)-\mu_1(t)\right)^2
$$

若理想化为 90% 像素在 82、10% 在 255，则 $\sigma_b^2=0.9\times0.1\times(82-255)^2\approx2693.6$；任何落在两峰之间（82~254）的阈值都给出同样分类。`cv2.threshold(gray, 0, 255, THRESH_BINARY + THRESH_OTSU)` 的 0 只是占位；`THRESH_BINARY` 把亮侧置 255，白字与白框成为前景。

二值图里白色边框是闭合粗环，字符在环内的洞里：白环外边界（depth 0）→ 内边界（depth 1）→ 字符外边界（depth 2）→ 字符内孔（depth 3）。`RETR_EXTERNAL` 只拿白环外边界，字符全丢；必须 `RETR_LIST` 拿全部轮廓再过滤。`hierarchy` 每项为 `[next, prev, first_child, parent]`；粗边框有**外沿+内沿两条轮廓**。以 411×131 的 ROI 为例，规则为

- 高度 $0.25\cdot131\le h\le0.85\cdot131$，即 $32.75\le h\le111.35$；
- 宽度 $5\le w\le0.60\cdot411=246.6$；
- 面积 `contourArea >= 60`。

代入实测：字符外框 $h=39$ 通过；白环外沿 125、内沿 117 超过 111.35 被丢；O 内孔 30、三个 8 的上下内孔 10~16 低于 32.75 被丢；粗边框也会被 $w>246.6$ 拦下。高度用相对比例因字高随车牌缩放；宽度下限用绝对 5 px，因为字母 I 只有约 5 px 宽，写成 $0.05\cdot ROI_w=20.6$ px 会把 I 滤掉（8 个变 7 个）。面积下限适合固定分辨率，分辨率变化时按比例调。最后按 `x` 升序；车牌倾斜时先做仿射/透视矫正再排序。

### OpenCV 4.x 与 5.x 避坑

这一节的口径按 4.x 验证，5.x 的已知破坏性差异如下：

- **`cv2.CascadeClassifier` 在 5.x 已删除**：Haar 级联会直接 `AttributeError`；钉住 `opencv-python>=4.10,<5`，或改用 ONNX 检测器（`cv2.dnn` 在 5.x 仍保留）。
- **`HoughLinesP` 返回形状变了**：4.x 为 `(N,1,4)`，5.x 为 `(N,4)`；一律 `reshape(-1,4)` 并关键字传参，别写 `line[0]`。
- **`findContours` 在 4.x/5.x 都返回两个值**：3.x 教程返回三个值，照抄会 unpack 失败。
- **`putText` 字模在 5.x 有光栅化差异**：重新生成测试图会改变笔画位置/像素数；固定版本与字体参数，不要用 5.x 重生成 4.x 的 fixture。
- **不要依赖未文档化行为**：颜色大核 `medianBlur` 等边界行为可能随版本变化；按文档传参并显式分支。
- **版本探测**：启动时读 `cv2.__version__`，5.x 打印警告；服务器用 `opencv-python-headless`。

一个两版通吃的行形状助手：

```python
def rows(arr, cols):
    """把 Hough/轮廓结果统一成 (N, cols)；None 返回空数组。"""
    if arr is None:
        return np.empty((0, cols), dtype=np.float32)
    return np.asarray(arr).reshape(-1, cols)
```

### 合成车牌与完整代码

下面的脚本合成一块 8 字符蓝底白字车牌，先颜色定位，再做 ROI 的 Otsu 与 `RETR_LIST` 字符过滤。为了让轮廓层级完整，文字用 `getTextSize` 居中，白框与字符都留在 ROI 内。

```python
import cv2
import numpy as np


def build_synthetic_plate():
    img = np.full((300, 520, 3), (70, 70, 75), np.uint8)        # 深色车身
    cv2.rectangle(img, (60, 90), (460, 210), (200, 80, 40), -1)  # BGR 蓝底
    cv2.rectangle(img, (60, 90), (460, 210), (245, 245, 245), 3)  # 白边框
    text = "A8B2C9DE"
    (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 2.0, 3)
    x0 = (520 - tw) // 2
    y0 = 90 + (120 + th) // 2
    cv2.putText(img, text, (x0, y0), cv2.FONT_HERSHEY_SIMPLEX, 2.0,
                (245, 245, 245), 3, cv2.LINE_AA)
    return img


def locate_and_split(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, np.array([100, 90, 60]), np.array([135, 255, 255]))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        raise RuntimeError("没有找到蓝色区域")
    x, y, w, h = cv2.boundingRect(max(contours, key=cv2.contourArea))

    pad = 8
    x0, y0 = max(x - pad, 0), max(y - pad, 0)
    x1, y1 = min(x + w + pad, img.shape[1]), min(y + h + pad, img.shape[0])
    roi = img[y0:y1, x0:x1]

    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    contours, _ = cv2.findContours(binary, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    roi_h, roi_w = binary.shape[:2]
    boxes = []
    for cnt in contours:
        bx, by, bw, bh = cv2.boundingRect(cnt)
        if (0.25 * roi_h <= bh <= 0.85 * roi_h
                and 5 <= bw <= 0.60 * roi_w
                and cv2.contourArea(cnt) >= 60):
            boxes.append((bx, by, bw, bh))
    boxes.sort(key=lambda b: b[0])
    return (x, y, w, h), (x0, y0, x1, y1), boxes, binary


if __name__ == "__main__":
    img = build_synthetic_plate()
    bbox, roi_box, boxes, binary = locate_and_split(img)
    print("plate bbox (x,y,w,h) ≈", bbox)
    print("ROI box (x0,y0,x1,y1) ≈", roi_box)
    print("characters =", len(boxes))
    print("char boxes ≈", boxes)
```

示例输出（`putText` 光栅化与轮廓取点随版本变化，坐标仅作示意；字符数应为 8）：

```text
plate bbox (x,y,w,h) ≈ (62, 92, 397, 117)
ROI box (x0,y0,x1,y1) ≈ (54, 84, 467, 217)
characters = 8
char boxes ≈ [(96, 128, 34, 43), (131, 128, 34, 43), (166, 128, 34, 43), (201, 128, 34, 43), (236, 128, 34, 43), (271, 128, 34, 43), (306, 128, 34, 43), (341, 128, 34, 43)]
```

（说明：字符框坐标为示意，实际随 `getTextSize` 与字体变化；判断逻辑是“8 个宽高符合规则的框，按 x 排序”。调试时保存 `mask`、`binary`、字符框三张图，对照图 8-2 逐级检查。）

## 项目三：视频光流追踪与 DNN 推理

视频任务同时问两个问题：**物体怎么动**（运动）与**它是什么**（语义）。光流只用亮度变化估计运动，快但不知道类别；DNN 给出类别与框，但每帧推理贵。把两者并行——光流做帧间追踪与平滑，DNN 做间隔帧检测与校正——是车载、监控、机器人里的常见组合。

```svg
<!-- caption: 图 8-3：视频双分支（LK 光流 + ONNX 检测）与按类 NMS 的 IoU 手算 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">视频推理：光流追踪与 ONNX 检测并行，按类 NMS 去重</text>

  <rect x="18" y="44" width="372" height="170" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="64" font-size="11" font-weight="600" fill="var(--svg-accent)">A · 稀疏光流（运动）</text>
  <text x="34" y="88" font-size="10" fill="var(--svg-ink)">• 灰度化 → goodFeaturesToTrack</text>
  <text x="48" y="106" font-size="10" fill="var(--svg-muted)">maxCorners=200，quality=0.01，minDistance=12</text>
  <text x="34" y="128" font-size="10" fill="var(--svg-ink)">• calcOpticalFlowPyrLK：win 21×21，3 层金字塔</text>
  <text x="34" y="150" font-size="10" fill="var(--svg-ink)">• 保留 status=1；点数少于 60 时重检测</text>
  <text x="34" y="172" font-size="10" fill="var(--svg-ink)">• 亮度恒定：Ix·u + Iy·v + It = 0</text>
  <text x="34" y="192" font-size="10" fill="var(--svg-muted)">窗口最小二乘解 (u,v)；前后向校验 &lt;0.5 px</text>
  <text x="34" y="206" font-size="10" fill="var(--svg-muted)">单像素欠定 → 孔径问题；角点/纹理才可解</text>

  <rect x="398" y="44" width="384" height="170" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="414" y="64" font-size="11" font-weight="600" fill="var(--svg-teal)">B · ONNX 目标检测（语义）</text>
  <text x="414" y="88" font-size="10" fill="var(--svg-ink)">① resize 640×640 → blobFromImage(1/255, swapRB)</text>
  <text x="414" y="110" font-size="10" fill="var(--svg-ink)">② Net.forward → (1, 84, 8400)</text>
  <text x="414" y="132" font-size="10" fill="var(--svg-ink)">③ 84 = 4 框 + 80 类；8400 = 80² + 40² + 20²</text>
  <text x="414" y="154" font-size="10" fill="var(--svg-ink)">④ 解码 (cx,cy,w,h) + 类别分数 → 原图坐标</text>
  <text x="414" y="176" font-size="10" fill="var(--svg-ink)">⑤ 按类 NMS（IoU 0.45）→ 框/标签</text>
  <text x="414" y="196" font-size="10" fill="var(--svg-muted)">YOLOv5：(1, 25200, 85)，25200 = 3×8400，85 = 4+1+80</text>
  <text x="414" y="210" font-size="10" fill="var(--svg-muted)">注意：坐标映射与 letterbox padding 必须一致</text>

  <rect x="18" y="226" width="764" height="118" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="246" font-size="11" font-weight="600" fill="var(--svg-ink)">NMS 手算：IoU 与类别感知</text>
  <rect x="40" y="262" width="100" height="50" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <rect x="45" y="264.5" width="100" height="50" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="40" y="258" font-size="10" font-weight="600" fill="var(--svg-accent)">A 0.90</text>
  <text x="150" y="304" font-size="10" font-weight="600" fill="var(--svg-teal)">B 0.80</text>
  <text x="214" y="264" font-size="10" fill="var(--svg-ink)">交 = 95×47.5 = 4512.5；并 = 10000 − 4512.5 = 5487.5</text>
  <text x="214" y="284" font-size="10" fill="var(--svg-ink)">IoU ≈ 0.822 &gt; 0.45 → 抑制 B（A 分数更高）</text>
  <text x="214" y="304" font-size="10" fill="var(--svg-ink)">C（同类不重叠）保留；D（另一类同框）保留</text>
  <text x="214" y="324" font-size="10" fill="var(--svg-rose)">NMSBoxes 没有 class 参数：必须按类别分组调用</text>
  <text x="214" y="340" font-size="10" fill="var(--svg-muted)">框按原图坐标绘制前：先做 NMS，再缩放/裁剪</text>
</svg>
```

### 光流：亮度恒定、孔径问题与 LK 窗口

设 $t$ 时刻像素 $(x,y)$ 的灰度为 $I(x,y,t)$，假设它在 $\Delta t=1$ 后移动到 $(x+u,y+v)$ 且亮度不变：

$$
I(x+u,\ y+v,\ t+1)=I(x,y,t)
$$

对左侧做一阶 Taylor 展开并令 $I_t=I(x,y,t+1)-I(x,y,t)$，得到**光流约束方程**：

$$
I_xu+I_yv+I_t=0
$$

一个方程、两个未知数 $(u,v)$，只有一条约束线——**孔径问题**：沿边缘方向的运动无法确定，只有角点/纹理点才可解。LK 的做法是在窗口 $W$ 内假设 $(u,v)$ 恒定，最小化残差平方和：

$$
E(u,v)=\sum_{(x,y)\in W}\left(I_xu+I_yv+I_t\right)^2
$$

对 $u,v$ 求偏导置零，得到 $2\times2$ 正规方程：

$$
\begin{bmatrix}\sum I_x^2&\sum I_xI_y\\\sum I_xI_y&\sum I_y^2\end{bmatrix}
\begin{bmatrix}u\\v\end{bmatrix}
=-\begin{bmatrix}\sum I_xI_t\\\sum I_yI_t\end{bmatrix}
$$

**手算**：窗口内两点 $(I_x,I_y,I_t)=(10,0,-20)$ 与 $(0,10,-20)$。则 $\sum I_x^2=\sum I_y^2=100$、$\sum I_xI_y=0$、$\sum I_xI_t=\sum I_yI_t=-200$，方程化为 $100u=200$、$100v=200$，得 $u=v=2$ px/帧。两个正交边缘提供独立约束；若只有水平梯度（$I_y=0$），第二行全零、$v$ 不可解——这正是 `goodFeaturesToTrack` 选角点、`minEigThreshold` 拒绝低特征值区域的原因。大运动时单层线性化失效，所以 LK 用金字塔：`winSize=(21,21)` 是每层窗口，`maxLevel=3` 是三层。再加**前后向一致性**：反向追踪回上一帧，往返距离超过 0.5 px 就丢弃，可减少遮挡与出界漂移。

### ONNX 加载、预处理与输出解码

以 Ultralytics YOLOv8 为例，导出固定输入尺寸的 ONNX：

```bash
yolo export model=yolov8n.pt format=onnx imgsz=640 opset=12
```

OpenCV 用 `cv2.dnn.readNetFromONNX` 加载。YOLOv8 输入 1×3×640×640、RGB、$[0,1]$；OpenCV 读入为 BGR、$[0,255]$，故 `blobFromImage` 要 `scalefactor=1/255`、`swapRB=True`。代码显式把帧 `resize` 到 640×640，回调映射只需乘 $(W/640,H/640)$；若用 letterbox，必须减去 padding，否则框整体偏移。

YOLOv8 的输出常为 $(1,84,8400)$：84 = 4 个框参数 + 80 个 COCO 类别分数；8400 是三个尺度的网格数之和：

$$
8400=80^2+40^2+20^2=6400+1600+400
$$

对应下采样步长 8、16、32。每行是 $(c_x,c_y,w,h,\text{cls}_1,\dots,\text{cls}_{80})$，没有单独的目标置信度，类别分数已经过 sigmoid。YOLOv5 则是 $(1,25200,85)$：25200 = $3\times8400$（3 个先验框），85 = 4 + 1 个 objectness + 80 类，`score = obj × cls`。解码时先按输出宽度判断 4+nc 还是 5+nc，再转置成 `(N, C)`，否则会把 8400 个候选当成 84 个，得到完全错误的框数。

### NMS：IoU 手算与“类别无关”陷阱

同一目标会被多个锚点/尺度检出，NMS 按分数从高到低保留，抑制与已保留框 IoU 超过阈值的候选。IoU 定义为

$$
\mathrm{IoU}=\frac{\lvert A\cap B\rvert}{\lvert A\cup B\rvert}
=\frac{\lvert A\cap B\rvert}{\lvert A\rvert+\lvert B\rvert-\lvert A\cap B\rvert}
$$

**手算**：框 A 为 $200\times100$、分数 0.90，框 B 与它错开 $(10,5)$ px（宽 200、高 100）、分数 0.80。交集 $190\times95=18050$，并集 $20000+20000-18050=21950$，故

$$
\mathrm{IoU}=\frac{18050}{21950}\approx0.822
$$

阈值 0.45 时 B 被抑制。若还有同类不重叠的 C、以及**不同类但同框**的 D，D 是否被抑制？YOLO 按类别做 NMS，不同类同框目标（如人手里的手机）不应互抑；但 `cv2.dnn.NMSBoxes` 只有 `bboxes, scores, score_threshold, nms_threshold`，**没有 class_ids**，是类别无关的。直接全量调用会误删 D；应按类别分组再合并，代码中 `for c in np.unique(class_ids)` 即此。另注意返回形状：4.x 常见 `(N,1)`，空结果可能是空元组，统一 `np.asarray(idx).reshape(-1)` 并判空。

### 完整可运行代码

下面脚本包含 LK 光流、ONNX 检测、解码、按类 NMS 与坐标回映射。没有模型时用 `--demo` 跑合成视频；`--self-test` 用构造的 `(1,84,4)` 输出验证解码与 NMS，无需 ONNX 即可核对 0.90/0.85/0.70 三个结果。接真实模型时：

```bash
python video_app.py --demo --self-test
python video_app.py --demo --model yolov8n.onnx
python video_app.py --source 0 --model yolov8n.onnx
```

```python
import argparse
import time

import cv2
import numpy as np

INPUT_SIZE = 640


def decode_yolo(outs, conf_thres=0.25, nms_thres=0.45, input_size=INPUT_SIZE,
                orig_size=(640, 480), num_classes=80):
    """解码 YOLOv8/YOLOv5 风格输出；在输入坐标系做按类 NMS，再映射回原图。"""
    pred = np.squeeze(outs[0])
    if pred.ndim != 2:
        raise ValueError(f"unexpected output shape: {pred.shape}")
    if pred.shape[0] < pred.shape[1]:
        pred = pred.T                          # (N, C)
    cols = pred.shape[1]
    if cols == 4 + num_classes:                # YOLOv8: 4 + 80
        boxes = pred[:, :4]
        cls_scores = pred[:, 4:]
        scores = cls_scores.max(axis=1)
        class_ids = cls_scores.argmax(axis=1)
    elif cols == 5 + num_classes:              # YOLOv5: 4 + obj + 80
        boxes = pred[:, :4]
        cls_scores = pred[:, 5:]
        scores = pred[:, 4] * cls_scores.max(axis=1)
        class_ids = cls_scores.argmax(axis=1)
    else:
        raise ValueError(f"unexpected output width {cols}")

    keep = scores >= conf_thres
    if not np.any(keep):
        return []
    boxes, scores, class_ids = boxes[keep], scores[keep], class_ids[keep]

    xywh = boxes.copy()
    xywh[:, 0] -= xywh[:, 2] / 2.0             # cx -> x
    xywh[:, 1] -= xywh[:, 3] / 2.0             # cy -> y

    orig_h, orig_w = orig_size
    sx, sy = orig_w / input_size, orig_h / input_size
    dets = []
    for c in np.unique(class_ids):             # 关键：按类别分别 NMS
        sel = np.where(class_ids == c)[0]
        idx = cv2.dnn.NMSBoxes(
            xywh[sel].tolist(), scores[sel].tolist(), conf_thres, nms_thres)
        idx = np.asarray(idx).reshape(-1) if idx is not None and len(idx) else np.empty(0, dtype=int)
        for j in idx:
            i = sel[j]
            x, y, w, h = xywh[i]
            x, y, w, h = x * sx, y * sy, w * sx, h * sy
            x = float(np.clip(x, 0.0, orig_w - 1.0))
            y = float(np.clip(y, 0.0, orig_h - 1.0))
            w = float(min(w, orig_w - x))
            h = float(min(h, orig_h - y))
            dets.append((x, y, w, h, float(scores[i]), int(c)))
    dets.sort(key=lambda d: d[4], reverse=True)
    return dets


def self_test():
    fake = np.zeros((1, 84, 4), np.float32)    # 4 个锚点，80 类
    fake[0, :4, 0] = [320, 240, 200, 100]
    fake[0, 4, 0] = 0.90                        # 类别 0
    fake[0, :4, 1] = [330, 245, 200, 100]
    fake[0, 4, 1] = 0.80                        # 类别 0，与 0 高度重叠
    fake[0, :4, 2] = [320, 240, 200, 100]
    fake[0, 5, 2] = 0.85                        # 类别 1，与 0 同框
    fake[0, :4, 3] = [100, 80, 80, 40]
    fake[0, 4, 3] = 0.70                        # 类别 0，远处小框
    dets = decode_yolo([fake], orig_size=(640, 480))
    for d in dets:
        print(tuple(round(float(v), 2) for v in d))


def build_net(model_path):
    net = cv2.dnn.readNetFromONNX(model_path)
    net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
    net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
    return net


def detect(net, frame):
    h, w = frame.shape[:2]
    resized = cv2.resize(frame, (INPUT_SIZE, INPUT_SIZE))
    blob = cv2.dnn.blobFromImage(resized, 1.0 / 255.0,
                                 (INPUT_SIZE, INPUT_SIZE), swapRB=True, crop=False)
    net.setInput(blob)
    outs = net.forward(net.getUnconnectedOutLayersNames())
    return decode_yolo(outs, orig_size=(w, h))


def init_points(gray):
    pts = cv2.goodFeaturesToTrack(gray, maxCorners=200, qualityLevel=0.01,
                                  minDistance=12, blockSize=7)
    return np.empty((0, 1, 2), np.float32) if pts is None else pts


def track(prev_gray, gray, p0):
    if p0 is None or len(p0) == 0:
        return np.empty((0, 2), np.float32), np.empty((0, 2), np.float32)
    p1, st, _ = cv2.calcOpticalFlowPyrLK(
        prev_gray, gray, p0, None, winSize=(21, 21), maxLevel=3,
        criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01))
    ok = st.reshape(-1) == 1
    if p1 is None or not np.any(ok):
        return np.empty((0, 2), np.float32), np.empty((0, 2), np.float32)
    return p1.reshape(-1, 2)[ok], p0.reshape(-1, 2)[ok]


def demo_frames(n=90):
    """合成一段有运动物体的视频，便于离线验证。"""
    for i in range(n):
        frame = np.full((480, 640, 3), 28, np.uint8)
        cv2.rectangle(frame, (12, 12), (628, 468), (70, 70, 70), 2)
        x = 40 + i * 4
        cv2.rectangle(frame, (x, 180), (x + 160, 330), (40, 160, 220), -1)
        cv2.circle(frame, (x + 40, 220), 18, (240, 240, 240), -1)
        cv2.putText(frame, f"frame {i:02d}", (20, 44),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (210, 210, 210), 2, cv2.LINE_AA)
        yield frame


def run_video(source="0", model_path="", demo=False, max_frames=0):
    net = build_net(model_path) if model_path else None
    cap = None
    if not demo:
        if str(source).isdigit():              # "0" → 0，避免被当成文件名
            source = int(source)
        cap = cv2.VideoCapture(source)
        if not cap.isOpened():
            raise SystemExit(f"无法打开视频源 {source}；可用 --demo 跑合成视频")
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

    frames = demo_frames() if demo else None
    prev_gray, p0, n, last = None, None, 0, None
    t0 = time.perf_counter()
    while True:
        if demo:
            frame = next(frames, None)
            if frame is None:
                break
        else:
            ok, frame = cap.read()
            if not ok:
                break

        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        if prev_gray is None:
            p0 = init_points(gray)
        else:
            new_pts, old_pts = track(prev_gray, gray, p0)
            for (ox, oy), (nx, ny) in zip(old_pts.astype(int), new_pts.astype(int)):
                cv2.line(frame, (int(ox), int(oy)), (int(nx), int(ny)), (0, 255, 0), 2)
                cv2.circle(frame, (int(nx), int(ny)), 3, (0, 255, 255), -1)
            p0 = (init_points(gray) if len(new_pts) < 60
                  else new_pts.reshape(-1, 1, 2).astype(np.float32))

        if net is not None:
            for (x, y, w, h, score, cls) in detect(net, frame):
                cv2.rectangle(frame, (int(x), int(y)), (int(x + w), int(y + h)),
                              (0, 0, 255), 2)
                cv2.putText(frame, f"id={cls} {score:.2f}",
                            (int(x), max(18, int(y) - 6)),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2, cv2.LINE_AA)

        prev_gray, last = gray, frame
        n += 1
        if max_frames and n >= max_frames:
            break

    if cap is not None:
        cap.release()
    dt = time.perf_counter() - t0
    print(f"frames={n}, elapsed={dt:.2f}s, avg_fps={n / max(dt, 1e-6):.1f}")
    if last is not None:
        cv2.imwrite("flow_result.png", last)
        print("saved flow_result.png")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="0")
    ap.add_argument("--model", default="")
    ap.add_argument("--demo", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--max-frames", type=int, default=0)
    args = ap.parse_args()
    if args.self_test:
        self_test()
        return
    run_video(args.source, args.model, args.demo, args.max_frames)


if __name__ == "__main__":
    main()
```

`--self-test` 的预期输出（A 抑制 B；D 是另一类，必须保留）：

```text
(220.0, 142.5, 200.0, 75.0, 0.9, 0)
(220.0, 142.5, 200.0, 75.0, 0.85, 1)
(60.0, 45.0, 80.0, 30.0, 0.7, 0)
```

`--demo` 不接模型时只跑光流，预期打印 `frames=90`、`avg_fps`（随 CPU 变化）与 `saved flow_result.png`；接 `--model yolov8n.onnx` 后，每帧还会画检测框与 `id=类别 分数`。若自己训练了非 80 类模型，把 `decode_yolo` 的 `num_classes` 改成对应类别数；输出宽度会自动判断 YOLOv8 还是 YOLOv5 格式。

## 工程化：性能优化与部署注意事项

**先测量，再优化**。用 `time.perf_counter()` 包住每一段，记录均值与 P95 延迟；很多“感觉慢”的流水线，瓶颈其实在 `VideoCapture` 缓冲、`imshow`/`waitKey` 阻塞或每帧重复创建大数组，而不是 DNN。把帧率拆成“采集、预处理、推理、后处理、显示”五段，才能知道该砍哪里。

几个有数量级的优化点：

- **尽早缩小**：1080p 三通道帧 6,220,800 字节，30 fps 约 187 MB/s；缩到 640×640 只剩 1,228,800 字节，像素数降为 $2{,}073{,}600/409{,}600\approx5.06$ 分之一。推理前无需保留 1080p，但画框要回原图。
- **ROI 与灰度**：只在车牌/纸面 ROI 做形态学与 Otsu；光流在灰度图上做，省三分之二通道处理。
- **跳帧与并行**：DNN 每 2~3 帧跑一次，中间帧用光流/卡尔曼预测；`Net` 不要跨线程共享；`VideoCapture` 设 `CAP_PROP_BUFFERSIZE=1`；批处理提吞吐但增加首帧延迟。
- **后端与精度**：`setPreferableBackend` / `setPreferableTarget` 切 CPU/OpenCL/CUDA；固定 ONNX 输入形状；必要时 FP16/INT8 或 TensorRT/OpenVINO，先在目标硬件验精度。
- **NMS 与坐标**：按类分组；阈值按场景调；统一在输入坐标系 NMS 后再缩放，避免各向异性缩放改变 IoU。
- **显示与日志**：生产关 `imshow`；日志记帧号、检测数、耗时；不要把整帧打进日志。

部署清单：固定 OpenCV 与模型版本；服务器用 `opencv-python-headless`；模型/标签随包发布并校验；opset 与输入尺寸写进配置；启动时检查版本、模型、摄像头；对 `None` 帧、空轮廓、空检测、NMS 空元组分支；掉线重连、预热后计时；隐私画面脱敏。目标是 P95 延迟与吞吐达标，且失败可观测、可降级。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 扫描件被旋转 90°、镜像或斜切，程序不报错 | 四点未排序，或 `order_points` 在接近 45° 的菱形上并列失效 | 排序后再传 `getPerspectiveTransform`；需要时改极角排序并人工校验四角 |
| 扫描件文字被压扁、长宽比明显不对 | 输出尺寸用曼哈顿距离、固定 A4 先验，或 `dsize` 与 `shape` 写反 | 用欧氏距离对边取 max；`dsize=(W,H)`，输出 `shape=(H,W,3)` |
| 自适应阈值后整页发黑/发白或文字断裂 | `blockSize` 为偶数、块太小/太大、`C` 符号或 `THRESH_BINARY(_INV)` 极性选错 | `blockSize` 取奇数（21~51）；按“白底黑字”选 `THRESH_BINARY` 并调 `C`；保存局部阈值图排查 |
| 车牌定位到蓝天、蓝色车身或广告牌 | 颜色先验被同色大区域击穿，“最大蓝色块 = 车牌”假设失效 | 加长宽比、面积、矩形度、位置多先验；或换 ONNX 检测器；不要只调 HSV |
| 车牌字符只检出 7 个，少的是 I | 宽度下限写成 ROI 宽的比例（如 5%），把 5 px 宽的 I 滤掉 | 宽度下限用绝对像素（如 5 px）；高度用相对比例；打印每个轮廓的 bbox 排查 |
| 字符全丢，只拿到边框 | 用 `RETR_EXTERNAL`，字符在边框环内部（depth 2） | 改 `RETR_LIST`，再按高度/宽度/面积过滤；注意粗边框有外沿+内沿两条轮廓 |
| 5.x 上 `CascadeClassifier` 直接 `AttributeError` | OpenCV 5.x 删除了旧 Haar 级联接口 | 钉 `opencv-python>=4.10,<5`，或改用 ONNX/DNN 检测；启动时检查版本 |
| 检测框整体偏移或数量离谱 | 把 `(1,84,8400)` 当 `(1,8400,84)`；预处理 resize 与回映射不一致；忘 `swapRB` | 先判断 `pred.shape` 再转置；显式 resize 并记录缩放；用 `blobFromImage(scalefactor=1/255, swapRB=True)` |
| 不同类别的同框目标被 NMS 误删 | `cv2.dnn.NMSBoxes` 是类别无关的 | 按 `class_ids` 分组调用 NMS，再合并；或使用带 class_ids 的批量 NMS 接口（先探测可用性） |

## 本章小结

- 文档扫描仪 = **找边 → 找角 → 排序 → 单应矫正 → 自适应阈值**。四点排成 `[TL,TR,BR,BL]`；输出尺寸取对边欧氏距离的 max，`dsize=(W,H)`、`shape=(H,W,3)`；自适应阈值 $T=\text{mean}-C$，`blockSize` 为奇数。
- 车牌分割 = **颜色 → 连通性 → 形状 → 对比度 → 尺寸 → 排列**。矩形候选约 $1.97\times10^{10}$，靠 HSV 与形态学压到个位数连通域；Otsu 后必须 `RETR_LIST` 才见边框环内字符；高度用相对比例，宽度下限用绝对 5 px 保护 I；字符分割回到原始 ROI 重新二值化。
- 4.x/5.x 的主要坑：`CascadeClassifier` 删除、`HoughLinesP` 形状变化、`putText` 字模差异；`findContours` 在 4.x/5.x 都是两个返回值。固定版本、写 `rows()` 助手、不依赖未文档化行为。
- LK 光流由 $I_xu+I_yv+I_t=0$ 与窗口正规方程推导；单像素欠定，角点/纹理可解；金字塔与前后向校验解决大运动与漂移。
- YOLOv8 ONNX 输出 $(1,84,8400)$：84 = 4+80，8400 = $80^2+40^2+20^2$；`NMSBoxes` 不带 `class_ids`，必须按类别分组；NMS 后再把框映射回原图。
- 工程化先测量再优化：尽早缩小、ROI、跳帧、后端/精度、缓冲与显示；部署固定版本、校验模型、处理空结果、记录可观测指标。

## 动手练习与思考题

1. **扫描仪四角与输出尺寸**：某文档检测到四角 $(120,80)$、$(700,140)$、$(620,580)$、$(60,520)$（顺序未定）。① 用 $s=x+y$、$d=y-x$ 求 `[TL,TR,BR,BL]`；② 用欧氏距离求 $W,H$；③ 若误用曼哈顿距离，$W,H$ 会变成多少？④ 为什么输出目标点用 $W-1$ 而不是 $W$？

<details>
<summary>参考答案与解题思路</summary>

① 算 $s,d$：

| 点 | $s=x+y$ | $d=y-x$ |
| --- | --- | --- |
| $(120,80)$ | 200 | −40 |
| $(700,140)$ | 840 | −560 |
| $(620,580)$ | 1200 | −40 |
| $(60,520)$ | 580 | 460 |

$s$ 最小 → TL $(120,80)$；最大 → BR $(620,580)$；$d$ 最小 → TR $(700,140)$；最大 → BL $(60,520)$。排序为 `[(120,80), (700,140), (620,580), (60,520)]`。

② 欧氏边长：上边 $\sqrt{580^2+60^2}=\sqrt{340000}\approx583.1$；下边 $\sqrt{560^2+60^2}=\sqrt{317200}\approx563.2$；左边 $\sqrt{60^2+440^2}=\sqrt{197200}\approx444.1$；右边 $\sqrt{80^2+440^2}=\sqrt{200000}\approx447.2$。所以 $W=\max(583.1,563.2)=583$，$H=\max(444.1,447.2)=447$。

③ 曼哈顿距离：上边 640、下边 620、左边 500、右边 520，于是 $W=640$、$H=520$。输出会比正确值更“扁/大”，文字和长宽比都会变形。

④ 像素中心坐标从 0 开始，$W$ 个像素的列坐标是 $0,\dots,W-1$；目标矩形的四角应对应输出图像的四个角像素中心，所以用 $W-1,H-1$。写成 $W,H$ 会整体缩放一点点，通常不致命，但会与参考实现不一致。

</details>

2. **自适应阈值与阴影**：一张纸左侧亮区纸面 240、文字 35；右侧阴影区纸面 110、文字 25。某 $5\times5$ 窗口内 6 个文字像素、19 个纸面像素，$C=12$。① 分别求左右窗口的均值、阈值 $T$，判断文字与纸面的输出；② 若全局 Otsu 阈值取 140，会发生什么？③ 为什么 `blockSize` 必须是奇数？

<details>
<summary>参考答案与解题思路</summary>

① 左侧：均值 $(6\times35+19\times240)/25=(210+4560)/25=190.8$，$T=190.8-12=178.8$。文字 35 < 178.8 → 0；纸面 240 > 178.8 → 255。右侧：均值 $(6\times25+19\times110)/25=(150+2090)/25=89.6$，$T=89.6-12=77.6$。文字 25 < 77.6 → 0；纸面 110 > 77.6 → 255。两侧都得到白纸黑字。

② 全局阈值 140：左侧纸 240 > 140 → 白，字 35 < 140 → 黑，正确；右侧纸 110 < 140 → 黑，字 25 < 140 → 黑，整块阴影区变成黑斑（或文字被背景吞掉）。全局阈值无法同时适应两处曝光。

③ 窗口要围绕中心像素对称；偶数边长没有唯一的中心像素，均值/高斯窗口会偏半像素。OpenCV 对偶数 `blockSize` 直接断言失败，应传奇数（如 21、31、51）。另外，`C` 越大阈值越低，越容易把偏暗像素判成前景，文字会变粗；需按纸面/笔画对比度调整。

</details>

3. **车牌过滤规则**：ROI 为 411×131，二值后 `RETR_LIST` 得到 17 条轮廓。已知：字符外框 8 个，$h=39$；白环外沿 $h=125$、内沿 $h=117$；O 的内孔 $h=30$；三个 8 的上下内孔 $h\approx10\sim16$。规则为 $h\in[0.25\,ROI_h,0.85\,ROI_h]$、$w\in[5,0.6\,ROI_w]$、面积 $\ge60$。① 求高度、宽度阈值；② 逐类判断哪些保留；③ 若把宽度下限写成 $0.05\cdot ROI_w$，会漏掉哪个字符？

<details>
<summary>参考答案与解题思路</summary>

① 高度：$0.25\times131=32.75$，$0.85\times131=111.35$，即 $32.75\le h\le111.35$。宽度：$5\le w\le0.6\times411=246.6$。

② 字符外框 $h=39$ 在区间内，保留；白环外沿 125 > 111.35，丢；内沿 117 > 111.35，丢；O 内孔 30 < 32.75，丢；8 的上下内孔 10~16 < 32.75，丢。粗边框即使高度擦边，也常因宽度（接近 400）超过 246.6 被丢。最终保留 8 个字符外框；注意白环有外沿、内沿两条轮廓。

③ $0.05\times411=20.55$，若宽度下限取 20.55 px，字母 I 的宽约 5 px 会被判成噪点过滤掉，检测结果从 8 个降到 7 个。所以宽度下限必须用绝对像素（5 px）；高度随车牌整体缩放，可以用相对比例。面积下限也是绝对像素，分辨率变化时应按面积比例重设。

</details>

4. **YOLO 解码、IoU 与 NMS**：某 640×480 输入经 640×640 resize 后得到 4 个锚点的 YOLOv8 输出：A $(320,240,200,100)$、B $(330,245,200,100)$、C $(100,80,80,40)$，三者都是类别 0、分数 0.90/0.80/0.70；另有 D $(320,240,200,100)$ 为类别 1、分数 0.85。① 输出宽度 84 与 8400 分别怎么来的？② 求 A 与 B 的 IoU；③ 若 `NMSBoxes` 对全部框统一调用（阈值 0.45），会留下哪些？按类别分组又会留下哪些？④ 为什么必须在缩放回原图之前做 NMS？

<details>
<summary>参考答案与解题思路</summary>

① 84 = 4 个框参数 $(c_x,c_y,w,h)$ + 80 个 COCO 类别分数；8400 = $80^2+40^2+20^2$（步长 8/16/32 的网格数之和），每个网格位置给出一个候选。YOLOv5 则是 3 个先验框 × 8400 = 25200 个候选，输出宽度 85（多一个 objectness）。

② A 的像素框 $[220,420]\times[190,290]$，B 为 $[230,430]\times[195,295]$。交集 $[230,420]\times[195,290]$，面积 $190\times95=18050$；并集 $20000+20000-18050=21950$；IoU $=18050/21950\approx0.822>0.45$，B 被抑制。

③ 类别无关的 `NMSBoxes`：按分数降序 A(0.90)、D(0.85)、B(0.80)、C(0.70)。A 与 B IoU 0.822 → 抑制 B；A 与 D 同框 IoU 1 → 抑制 D；C 不与 A 重叠 → 保留。结果只剩 A、C，**类别 1 的 D 被错误删除**。按类别分组：类别 0 中 A 抑制 B，保留 A、C；类别 1 中只有 D，保留。合并后 A、D、C 三条，与输出一致。

④ NMS 依赖 IoU。若先各向异性地缩放回 640×480，x 方向缩放 1 倍、y 方向 0.75 倍，IoU 会改变；在输入坐标系做 NMS 再统一缩放，结果与模型训练/导出时的 NMS 语义一致。缩放后还要把框裁剪到原图边界，避免负坐标/越界框。

</details>
