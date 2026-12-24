---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 6
series_title: OpenCV
tags: [OpenCV, 图像处理, 计算机视觉]
title: OpenCV 06 · 轮廓特征、霍夫投票与角点/特征匹配
summary: 从二值图里找轮廓、按层级取外框/孔/字符，用面积、矩与 Hu 矩做形状筛选，再学模板匹配、霍夫找直线/圆、ORB 特征与 RANSAC 求单应；附可运行脚本、NMS 去重、排错命令与面试速查。
---

## 本章目标与前置知识

上一章的 Canny 与形态学产出 0/255 二值图：前景是“一片区域”，不是“一个对象”。本章沿三条路线前进：沿边界跟踪出有序点列（轮廓）并测量面积、质心、矩与形状描述子；用参数空间投票（霍夫）从断裂边缘里找直线、圆；用局部特征匹配（Harris/ORB/RANSAC）在两幅图间建立对应。

读完本章你应当能够：

- 用 `findContours` 的四种检索模式拿到想要的外框、孔与字符，读懂 `hierarchy` 四元组，并知道为什么 `RETR_EXTERNAL` 会漏掉框内文字。
- 用面积、质心、Hu 矩与 `approxPolyDP` 做形状筛选和分类，能解释 `eps` 为什么会让圆变成四边形。
- 用 `matchTemplate` 加贪心 NMS 找出多个目标，能说清 `TM_CCOEFF_NORMED` 为什么抗亮度平移、什么时候会给出假满分。
- 用 `HoughLinesP`、`HoughCircles` 找直线和圆，能根据票数、角度分辨率与距离分辨率解释漏检和假峰。
- 用 ORB、`BFMatcher`、比值检验和 RANSAC 求单应性，能根据内点数判断是纹理、重复结构还是外点比例的问题。
- 面试能讲清轮廓层级、Hu 矩的不变性与局限、霍夫参数空间、Harris 响应和 RANSAC 迭代次数。

**前置知识**：第 05 章的 Canny 与形态学、第 03 章的齐次坐标与单应性、第 04 章的卷积与统计量概念；线性代数中的特征值、特征向量与最小二乘（知道概念即可，本章推导都折叠了）。

## 程序员视角：这章用在哪

这章是“把图变成结构化数据”的第一站。表单、发票、答题卡里要提取表格线和选项框；工业相机要数零件、量尺寸、判断形状；截图工具要框出按钮和图标；监控里要检测车道线、圆孔、矩形标牌；手机全景拼接、AR 标记、SLAM 前端则依赖特征点匹配和单应性。轮廓给你对象的边界与几何量，模板匹配给你“这个图标在哪里”，霍夫给你“哪些线/圆穿过这些边缘”，ORB/RANSAC 给你“两张图怎么对齐”。

常见技术栈与开源项目里，这些算法基本是标配：OpenCV 的 `findContours` + `approxPolyDP` 是票据、OCR 预处理示例的常客；`matchTemplate` 常用于固定 UI、游戏画面、重复图标定位；霍夫变换出现在车道线、表盘、圆孔检测与文档直线校正里；ORB 是 ORB-SLAM 系列、图像拼接与视觉定位的经典前端，配合 RANSAC 做误匹配剔除。更高层的 OCR（Tesseract、PaddleOCR）和检测模型也会把“矩形框/四边形”作为后处理候选。

面试里这一章比第 05 章更容易被追问工程判断：`RETR_EXTERNAL` 和 `RETR_TREE` 怎么选、`contourArea` 和像素数为什么对不上、`matchTemplate` 为什么在纯色区拿满分、霍夫为什么竖线难做、ORB 匹配后为什么还要 RANSAC。**数学推导不是重点，量纲和假设才是**：格林公式、Hu 矩的组合式、Harris 结构张量、RANSAC 概率公式，先记结论；面试追问“为什么”时再翻折叠块。不做算法工程师，学这些数学的价值在于能解释“这个特征对旋转、缩放、遮挡是否可靠”，从而选对方法而不是盲调参数。

要点：

- **票据/文档**：先二值化再 `RETR_TREE` 找表格线与字符框；外框与孔混在一起，靠层级和面积过滤。
- **截图/UI 自动化**：图标大小角度基本不变时用模板匹配 + NMS；有缩放旋转就换 ORB/特征匹配。
- **工业测量**：用轮廓面积、外接矩形、圆度判断零件；先用 `approxPolyDP` 瘦身再分类。
- **视觉定位/拼接**：ORB 提特征、比值检验筛匹配、RANSAC 估单应；内点率是比“匹配数”更可信的指标。
- **可以先跳过**：格林公式证明、Hu 组合式推导、RANSAC 概率推导；先记结论、手算和 API 契约。

## 轮廓与层级树：Suzuki-Abe 边界跟踪

`cv2.findContours` 不是边缘检测器，而是**连通前景区域边界的跟踪器**：输入 8 位单通道二值图（非零即前景），输出若干条有序点列，每条沿一片前景区域的边界走一圈。因此 Canny 的 0/255 输出可以**直接**喂给它；Sobel 幅值图则必须先二值化，否则所有非零灰度像素都会被当前景，得到一大片无意义的连通域。

### Suzuki-Abe：光栅扫描 + 边界跟踪

OpenCV 的实现来自 Suzuki 与 Abe 1985 年的论文《Topological Structural Analysis of Digitized Binary Images by Border Following》。完整算法有不少细节（`NBD`、`LNBD`、扫描方向等），主干可以概括为三步：

1. **光栅扫描**：从上到下、从左到右，关注两类起点——左侧为背景的前景像素（外边界起点）与右侧为背景的前景像素（孔边界起点）；已标号的像素跳过。
2. **沿边界跟踪**：从起点按 8 邻域顺序沿边界走一圈，给经过的像素打上边界编号 `NBD`，回到起点结束。
3. **建立父子关系**：利用扫描中记录的 `LNBD` 判断新边界被哪条已有边界包围，挂到父边界下形成嵌套树。

由此得到两个工程事实：轮廓的**返回顺序由扫描顺序决定**，不保证按面积排序，需自己 `sorted(contours, key=cv2.contourArea, reverse=True)`；外边界与孔边界都会被跟踪，所以 `hierarchy` 能表达“外框—孔—岛”的多层嵌套。

### `hierarchy` 四元组与检索模式

`hierarchy` 的形状是 `(1, N, 4)`、`int32`，每个轮廓对应四个整数：

$$
\text{hierarchy}[0][i] = [\text{next},\ \text{prev},\ \text{first\_child},\ \text{parent}]
$$

`next` / `prev` 是同层兄弟链（无则为 `-1`），`first_child` 是第一个子轮廓，`parent` 是父轮廓。注意索引：`hierarchy[0][i][3]` 才是第 i 条轮廓的父轮廓，中间的 `0` 是 NumPy 的“层”维度。四种检索模式直接决定你能看到什么：

| 模式 | 返回内容 | 层级关系 | 典型用途 |
| --- | --- | --- | --- |
| `RETR_EXTERNAL` | 只返回最外层轮廓 | 只有同层 `next/prev`，父子均为 `-1` | 找物体外框，忽略内部孔洞 |
| `RETR_LIST` | 返回所有轮廓 | 不建树，`next/prev` 串成一条链，`parent/first_child=-1` | 找字符、孔内小目标 |
| `RETR_CCOMP` | 所有轮廓，压成两层 | 外边界在第 0 层，孔在第 1 层；孔内的岛回到第 0 层 | 需要区分外边界与内孔 |
| `RETR_TREE` | 所有轮廓，完整树 | 任意深度的父子关系 | 分析嵌套结构 |

`RETR_LIST` 的 `next/prev` 仍构成平铺链表，只有 `parent/first_child` 为 `-1`；白色边框内的字符位于边框的“孔”里，`RETR_EXTERNAL` 会把它们全部丢掉，应改用 `RETR_LIST` 或 `RETR_TREE` 再按层级过滤。

同一张嵌套图在三种模式下的返回结果可以直接对比：

```python
import cv2
import numpy as np

img = np.zeros((80, 80), np.uint8)
img[10:71, 10:71] = 255      # 外白框
img[25:56, 25:56] = 0        # 黑孔
img[35:46, 35:46] = 255      # 白岛

for mode, name in [(cv2.RETR_EXTERNAL, "EXTERNAL"),
                   (cv2.RETR_LIST, "LIST"),
                   (cv2.RETR_TREE, "TREE")]:
    cnts, hier = cv2.findContours(img, mode, cv2.CHAIN_APPROX_SIMPLE)
    parents = [] if hier is None else hier[0][:, 3].tolist()
    print(f"{name:8s} count={len(cnts)} parent={parents}")
```

预期输出：

```text
EXTERNAL count=1 parent=[-1]
LIST     count=3 parent=[-1, -1, -1]
TREE     count=3 parent=[-1, 0, 1]
```

读法：`TREE` 下 `#0` 是外边界（parent=-1），`#1` 是孔（parent=0），`#2` 是岛（parent=1）；`LIST` 能看到三条，但父子关系全丢；`EXTERNAL` 只剩外框。

```svg
<!-- caption: 图 6-1：Suzuki-Abe 轮廓层级树——外边界、孔与岛的嵌套关系及 hierarchy 四元组 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-h6" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">Suzuki-Abe：外边界 → 孔 → 岛，hierarchy 记录嵌套关系</text>

  <!-- 左：嵌套二值图 -->
  <rect x="18" y="42" width="300" height="298" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="168" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">二值图（白 = 前景）</text>
  <rect x="75" y="82" width="190" height="190" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-dasharray="3 3"/>
  <!-- 外白环 -->
  <rect x="89" y="96" width="162" height="162" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <!-- 孔 -->
  <rect x="124" y="131" width="92" height="92" fill="var(--svg-bg)" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <!-- 岛 -->
  <rect x="148" y="155" width="44" height="44" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <text x="96" y="110" font-size="10" font-weight="600" fill="var(--svg-accent)">#0 外边界</text>
  <text x="160" y="146" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">#1 孔</text>
  <text x="170" y="181" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-teal)">#2 岛</text>
  <text x="168" y="296" text-anchor="middle" font-size="10" fill="var(--svg-muted)">光栅扫描：从上到下、从左到右；8 邻域跟踪</text>
  <text x="168" y="314" text-anchor="middle" font-size="10" fill="var(--svg-muted)">返回顺序由扫描顺序决定，不按面积排序</text>
  <text x="168" y="332" text-anchor="middle" font-size="10" fill="var(--svg-rose)">RETR_EXTERNAL 只看到 #0，岛被漏掉</text>

  <!-- 右：树与四元组 -->
  <rect x="336" y="42" width="446" height="298" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="559" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">层级树与 hierarchy[0][i] = [next, prev, child, parent]</text>

  <rect x="370" y="82" width="84" height="40" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="412" y="99" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">#0 外边界</text>
  <text x="412" y="114" text-anchor="middle" font-size="10" fill="var(--svg-ink)">parent = -1</text>
  <rect x="500" y="82" width="84" height="40" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="542" y="99" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-rose)">#1 孔</text>
  <text x="542" y="114" text-anchor="middle" font-size="10" fill="var(--svg-ink)">parent = 0</text>
  <rect x="630" y="82" width="84" height="40" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="672" y="99" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-teal)">#2 岛</text>
  <text x="672" y="114" text-anchor="middle" font-size="10" fill="var(--svg-ink)">parent = 1</text>
  <line x1="456" y1="102" x2="496" y2="102" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-h6)"/>
  <line x1="586" y1="102" x2="626" y2="102" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-h6)"/>
  <text x="476" y="94" text-anchor="middle" font-size="10" fill="var(--svg-muted)">child</text>
  <text x="606" y="94" text-anchor="middle" font-size="10" fill="var(--svg-muted)">child</text>

  <!-- 表格 -->
  <text x="390" y="158" font-size="10" fill="var(--svg-muted)">轮廓</text>
  <text x="466" y="158" text-anchor="middle" font-size="10" fill="var(--svg-muted)">next</text>
  <text x="536" y="158" text-anchor="middle" font-size="10" fill="var(--svg-muted)">prev</text>
  <text x="614" y="158" text-anchor="middle" font-size="10" fill="var(--svg-muted)">first_child</text>
  <text x="700" y="158" text-anchor="middle" font-size="10" fill="var(--svg-muted)">parent</text>
  <g font-size="11" fill="var(--svg-ink)">
    <rect x="366" y="168" width="386" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="390" y="187">#0</text><text x="466" y="187" text-anchor="middle">-1</text><text x="536" y="187" text-anchor="middle">-1</text><text x="614" y="187" text-anchor="middle">1</text><text x="700" y="187" text-anchor="middle">-1</text>
    <rect x="366" y="200" width="386" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="390" y="219">#1</text><text x="466" y="219" text-anchor="middle">-1</text><text x="536" y="219" text-anchor="middle">-1</text><text x="614" y="219" text-anchor="middle">2</text><text x="700" y="219" text-anchor="middle">0</text>
    <rect x="366" y="232" width="386" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="390" y="251">#2</text><text x="466" y="251" text-anchor="middle">-1</text><text x="536" y="251" text-anchor="middle">-1</text><text x="614" y="251" text-anchor="middle">-1</text><text x="700" y="251" text-anchor="middle">1</text>
  </g>
  <text x="559" y="284" text-anchor="middle" font-size="10" fill="var(--svg-ink)">最外层轮廓的 parent = -1；孔与岛的 parent 不为 -1，需按嵌套深度奇偶区分</text>
  <text x="559" y="304" text-anchor="middle" font-size="10" fill="var(--svg-muted)">RETR_LIST：3 条平铺，parent/child 全为 -1；RETR_CCOMP：压成“外边界—孔”两层</text>
  <text x="559" y="324" text-anchor="middle" font-size="10" fill="var(--svg-muted)">RETR_TREE：保留 #0 → #1 → #2 完整链</text>
</svg>
```

### 轮廓的存储与压缩

每条轮廓是 `(N, 1, 2)` 的 `int32` 数组，`cnt[:, 0, :]` 或 `cnt.reshape(-1, 2)` 得到 `(N, 2)` 的 `(x, y)` 点列。`CHAIN_APPROX_NONE` 保存边界上的每个像素，`CHAIN_APPROX_SIMPLE` 把水平、垂直、对角的连续段压成端点：轴对齐矩形在 `NONE` 下约 `2(w+h)-4` 个点，在 `SIMPLE` 下只剩 4 个；圆则几乎压不掉，因为数字圆几乎每走一两步就转向。`findContours` 在 OpenCV 4.x 和 5.x 都返回 `(contours, hierarchy)` 两个值，全黑图返回空轮廓且 `hierarchy` 为 `None`，访问前必须判空。

```python
import cv2
import numpy as np

rect = np.zeros((60, 100), np.uint8)
cv2.rectangle(rect, (10, 10), (89, 49), 255, -1)   # 宽 80、高 40

for approx, name in [(cv2.CHAIN_APPROX_NONE, "NONE"),
                     (cv2.CHAIN_APPROX_SIMPLE, "SIMPLE")]:
    cnts, _ = cv2.findContours(rect, cv2.RETR_EXTERNAL, approx)
    print(name, "points:", len(cnts[0]))            # NONE 236 / SIMPLE 4
```

预期输出 `NONE points: 236`、`SIMPLE points: 4`；`236` 正是 `2×(80+40)-4` 的边界像素数。后续做形状分类前，通常先用 `SIMPLE` 减少点数，再用 `approxPolyDP` 进一步简化。

## 面积、矩、Hu 矩与 Douglas-Peucker 逼近

### 格林公式与鞋带公式

多边形面积可以用鞋带公式计算：

$$
A = \frac{1}{2}\left|\sum_{i=0}^{N-1}\left(x_i y_{i+1} - x_{i+1} y_i\right)\right|, \qquad (x_N, y_N) = (x_0, y_0)
$$

下标必须环绕：最后一个点的下一个点是第 0 个点，漏掉环绕就会少算一条边。它来自格林公式，把区域内部的面积分变成沿边界走一圈的线积分，所以**只给边界点就能算面积**；完整推导放在折叠块里。

**手算 4×3 矩形**：顶点 `(0,0) → (4,0) → (4,3) → (0,3)`，四项叉积为 0、12、12、0，总和 24，故面积 `A=24/2=12`。`cv2.contourArea` 算的是多边形面积，不是“落在多边形内部的整数像素个数”：小目标、斜边、锯齿边界上两者可能差出几十个像素。`contourArea(cnt, oriented=True)` 返回带符号面积，符号反映绕行方向；但图像 y 轴朝下，外轮廓与孔的方向本就不同，不要拿符号判断形状。

<details>
<summary>数学推导（可选看）：格林公式如何变成鞋带公式</summary>

格林公式：

$$
\iint_D\left(\frac{\partial Q}{\partial x} - \frac{\partial P}{\partial y}\right)dx\,dy = \oint_{\partial D}\left(P\,dx + Q\,dy\right)
$$

取 P=−y、Q=x，则 ∂Q/∂x − ∂P/∂y = 2，于是：

$$
2A = \oint_{\partial D}(x\,dy - y\,dx)
$$

一条边 `(x_i,y_i) → (x_{i+1},y_{i+1})` 参数化后积分，正好贡献 `x_i y_{i+1} − x_{i+1} y_i`；对所有边求和再除以 2，就是鞋带公式。**为什么只给边界点就能算面积**：格林公式把区域内部的面积分变成了沿边界走一圈的线积分，面积信息完整编码在边界的绕行里。

**4×3 矩形手算。** 顶点 `(0,0) → (4,0) → (4,3) → (0,3)`：

$$
\sum_i (x_i y_{i+1}-x_{i+1}y_i) = 0 + 12 + 12 + 0 = 24
$$

故 A=24/2=12。若顶点顺序反过来，每一项变号，带符号面积为 −12，`oriented=True` 会体现这个方向，但绝对值不变。

</details>

### 图像矩、中心矩与归一化

`cv2.moments` 有两个入口，语义完全不同：传轮廓时它是一个多边形积分，`m00` 是多边形面积；传图像时 `m00` 是像素值之和（0/255 二值图是 255 乘前景像素数，只有 `binaryImage=True` 时才是前景计数）。质心由一阶矩与零阶矩的比值给出：

$$
c_x = \frac{m_{10}}{m_{00}}, \qquad c_y = \frac{m_{01}}{m_{00}}
$$

对 4×3 矩形，`m00=12`、`m10=24`、`m01=18`，于是质心 `(2.0, 1.5)`。把坐标平移到质心得到中心矩；对均匀矩形，解析结果为 `μ20=16`、`μ02=9`、`μ11=0`；再除以面积的适当幂次得到归一化中心矩，对尺度变化不变。二维矩的积分定义、多边形一阶矩的系数和归一化公式放在折叠块里；日常用 `cv2.moments` 直接拿 `mu20`、`nu20` 等字段即可。

<details>
<summary>数学推导（可选看）：图像矩、中心矩、归一化与 4×3 矩形算例</summary>

二维矩定义为：

$$
m_{pq} = \iint x^p y^q f(x,y)\,dx\,dy
$$

对图像，f 是像素值，`m_pq = ΣΣ x^p y^q I(x,y)`；对轮廓，f 是轮廓围成的多边形内部（内部为 1、外部为 0），OpenCV 用格林公式做多边形积分。`moments(cnt)` 的 `m00` 是多边形面积；`moments(img)` 的 `m00` 是像素值之和，0/255 二值图是 255 倍前景数。

**质心与多边形一阶矩。** 质心由一阶矩给出 `cx = m10/m00`、`cy = m01/m00`。对 4×3 矩形，`m00=12`，多边形一阶矩的系数是 1/6：

$$
m_{10} = \frac{1}{6}\sum_i (x_i+x_{i+1})\,c_i = \frac{1}{6}\bigl[(0+4)\cdot 0 + (4+4)\cdot 12 + (4+0)\cdot 12 + (0+0)\cdot 0\bigr] = 24
$$

其中 `c_i = x_i y_{i+1} − x_{i+1} y_i`，同理 `m01=18`，于是质心 `(2.0, 1.5)`。

**中心矩。** 把坐标平移到质心：

$$
\mu_{pq} = \iint (x-c_x)^p (y-c_y)^q f(x,y)\,dx\,dy
$$

对均匀矩形，解析结果为 `μ20 = w³h/12`、`μ02 = wh³/12`、`μ11 = 0`；代入 w=4、h=3 得 `μ20=16`、`μ02=9`、`μ11=0`。

**归一化中心矩。** 再除以面积的适当幂次：

$$
\nu_{pq} = \frac{\mu_{pq}}{\mu_{00}^{\,\gamma}}, \qquad \gamma = \frac{p+q}{2}+1
$$

它对尺度变化不变。4×3 矩形上 `ν20 = 16/144 ≈ 0.1111`、`ν02 = 9/144 = 0.0625`。Hu 矩就是用二阶与三阶归一化中心矩组合出来的。

</details>

### Hu 矩：旋转、尺度与平移不变

Hu 在 1962 年用二阶与三阶归一化中心矩构造了 7 个组合量；完整组合式很长，放在折叠块里，日常只需要知道它们是 `cv2.HuMoments` 的输出，并且对平移、旋转、统一缩放不变。`H7` 在镜像下变号，可用于区分手性。**手算 20×20 正方形**：`μ20=μ02=20⁴/12`、`m00=400`，故 `ν20=ν02=1/12`、`ν11=0`，于是 `H1=1/6≈0.1667`、`H2=0`；所有奇数阶中心矩均为 0，因此 `H3` 到 `H7` 全为 0。正方形的 Hu 向量只有第一个分量非零。

实际比较时通常取对数 `sign(H_i) * log10(|H_i|)`（`cv2.HuMoments` 返回原始值，需自行取对数），否则高阶矩数量级极小、会被浮点误差淹没。`cv2.matchShapes(cnt1, cnt2, CONTOURS_MATCH_I1, 0)` 直接比较对数 Hu 矩，值越小越相似。Hu 矩在离散化后只是近似旋转不变，也不抗遮挡、噪声和透视：形状被切掉一角时，矩会整体漂移。

<details>
<summary>数学推导（可选看）：Hu 矩的七个组合量与正方形手算</summary>

Hu 的 7 个组合量（由二阶与三阶归一化中心矩构成）：

$$
\begin{aligned}
H_1 &= \nu_{20}+\nu_{02}, \qquad H_2 = (\nu_{20}-\nu_{02})^2 + 4\nu_{11}^2, \\
H_3 &= (\nu_{30}-3\nu_{12})^2 + (3\nu_{21}-\nu_{03})^2, \qquad
H_4 = (\nu_{30}+\nu_{12})^2 + (\nu_{21}+\nu_{03})^2, \\
H_5 &= (\nu_{30}-3\nu_{12})(\nu_{30}+\nu_{12})\bigl[(\nu_{30}+\nu_{12})^2-3(\nu_{21}+\nu_{03})^2\bigr] \\
&\quad + (3\nu_{21}-\nu_{03})(\nu_{21}+\nu_{03})\bigl[3(\nu_{30}+\nu_{12})^2-(\nu_{21}+\nu_{03})^2\bigr], \\
H_6 &= (\nu_{20}-\nu_{02})\bigl[(\nu_{30}+\nu_{12})^2-(\nu_{21}+\nu_{03})^2\bigr] + 4\nu_{11}(\nu_{30}+\nu_{12})(\nu_{21}+\nu_{03}), \\
H_7 &= (3\nu_{21}-\nu_{03})(\nu_{30}+\nu_{12})\bigl[(\nu_{30}+\nu_{12})^2-3(\nu_{21}+\nu_{03})^2\bigr] \\
&\quad - (\nu_{30}-3\nu_{12})(\nu_{21}+\nu_{03})\bigl[3(\nu_{30}+\nu_{12})^2-(\nu_{21}+\nu_{03})^2\bigr]
\end{aligned}
$$

它们由中心矩的旋转不变性组合而成，因而对平移、旋转、统一缩放不变；`H7` 在镜像下变号，可用于区分手性。

**手算 20×20 正方形。** `μ20=μ02=20⁴/12`，`m00=400`，故 `ν20=ν02=1/12`、`ν11=0`，于是：

$$
H_1 = \frac{1}{12}+\frac{1}{12} = \frac{1}{6} \approx 0.1667, \qquad H_2 = 0
$$

所有奇数阶中心矩均为 0，因此 `H3` 到 `H7` 也全为 0。正方形的 Hu 向量只有第一个分量非零，这解释了为什么它常被当作“最规整形状”的基准。

**局限。** 离散化后只是近似旋转不变；遮挡、噪声、透视会显著改变矩；高阶矩数值很小，比较前必须取对数。`matchShapes` 只适合粗筛，不能替代几何验证。

</details>

### Douglas-Peucker 多边形逼近

轮廓点太多，做形状分类前先简化。Douglas-Peucker（D-P）的目标是：用尽量少的点，让简化折线与原折线的最大垂直偏差不超过 `eps`。点到线段 AB 的距离为：

$$
d(Q, AB) = \frac{\left|(B-A)\times(Q-A)\right|}{\left|B-A\right|}
$$

算法递归进行：连首尾 AB，找离 AB 最远的点 C；若最大距离不超过 `eps`，丢弃中间所有点；否则保留 C，对 A…C 与 C…B 分别递归。**手算折线** `A(0,0), B(1,2), C(2,0), D(3,3), E(4,0)`：

- 先连 A–E（y=0），各点距离 B 为 2、C 为 0、D 为 3，取 D。
- `eps=1.0`：3>1 保留 D；左段 A–D（y=x）上 B 距 0.707、C 距 1.414，保留 C；再分 A–C 时 B 距 2，保留 B。结果 5 点全留。
- `eps=2.0`：3>2 保留 D；左段 A–D 上两点距离都 ≤2，丢弃；结果 A、D、E 三点。
- `eps=3.5`：3≤3.5，中间点全丢；结果 A、E 两点。

对闭合轮廓，首尾相连，`cv2.approxPolyDP(cnt, eps, True)` 的 `True` 表示闭合。`eps` 是**像素距离**，不是比例；常用取法 `eps = 0.02 * arcLength(cnt, True)`。半径 40 的正 24 边形周长约 250.9：`eps=5.02` 时只剩 8 个顶点，会被“5~8 顶点即圆形”的启发式判成 `round`；`eps=12.55` 时只剩 4 个顶点，被误判成四边形。**顶点数不是几何事实，而是 `eps` 的函数**；应组合圆度、外接矩形长宽比、凸包实心度（`area / convexHullArea`）与 Hu 矩一起判断。

## 模板匹配：CCOEFF_NORMED 归一化与 NMS

模板匹配回答：“场景里哪个窗口最像模板？”设场景 I 为 H×W、模板 T 为 h×w，滑窗只允许完整落在场景内，输出矩阵大小为：

$$
(H-h+1)\times(W-w+1)
$$

输出坐标 `(x, y)` 是匹配框的**左上角**，不是中心；若已知目标中心 `(cx, cy)`，左上角是 `(cx-w/2, cy-h/2)`。把窗口与模板按行优先展平成 n=hw 维向量，所有度量都变成向量运算。`TM_SQDIFF` 对整体亮度平移敏感；`TM_CCORR` 偏爱又亮又有纹理的区域；去均值相关系数先减去各自均值，再归一化：

$$
R_{\text{CCOEFF\_NORMED}} = \frac{\sum_k (u_k-\mu_u)(v_k-\mu_v)}{\sqrt{\sum_k (u_k-\mu_u)^2}\sqrt{\sum_k (v_k-\mu_v)^2}}
$$

它落在 `[-1, 1]`，等于 1 表示起伏形状完全一致。对线性光照变化 `J = aI + b`（a>0）：均值变为 `aμ+b`，中心化后 `J' = aI'`，分子分母的 a 约去，分数**严格不变**；若 a<0（明暗反转），分数变号。这解释了它为何比 `TM_CCORR_NORMED` 更适合光照变化的场景：后者只除了模长、没有去均值，亮度整体平移仍会改变向量方向。

**手算**：模板 T 为 3×3 的 `[1..9]`，均值 5，中心化后平方和 60，`T'=[[-4,-3,-2],[-1,0,1],[2,3,4]]`。窗口 `W1=2T+10` 的均值 20、`W1'=2T'`、平方和 240、内积 120，故 `R = 120/√(240×60) = 1.0`，验证 `aI+b` 不变性。窗口 `W2=[[20,22,6],[26,28,6],[6,6,6]]` 的中心化平方和 760、内积 −124，故 `R = −124/√(760×60) ≈ −0.581`，表示起伏方向相反。完整向量推导与 `TM_CCORR_NORMED` 对比放在折叠块里。

<details>
<summary>数学推导（可选看）：从 SQDIFF/CCORR 到 CCOEFF_NORMED、光照不变性与手算</summary>

把窗口与模板展平成向量 u、v：

$$
R_{\text{SQDIFF}}=\lVert\mathbf{u}-\mathbf{v}\rVert^2, \qquad
R_{\text{CCORR}}=\langle\mathbf{u},\mathbf{v}\rangle
$$

平方差对整体亮度平移敏感；互相关偏爱又亮又有纹理的区域。去均值：

$$
\mathbf{u}' = \mathbf{u}-\mu_u\mathbf{1}, \qquad \mathbf{v}' = \mathbf{v}-\mu_v\mathbf{1}
$$

$$
R_{\text{CCOEFF}} = \langle\mathbf{u}',\mathbf{v}'\rangle = \langle\mathbf{u},\mathbf{v}\rangle - n\mu_u\mu_v
$$

归一化后就是 Pearson 相关系数：

$$
R_{\text{CCOEFF\_NORMED}} = \frac{\langle\mathbf{u}',\mathbf{v}'\rangle}{\lVert\mathbf{u}'\rVert\,\lVert\mathbf{v}'\rVert}
$$

由 Cauchy-Schwarz 不等式，它落在 `[-1,1]`，等于 1 表示起伏形状完全一致。

**光照不变性。** 对线性光照变化 `J = aI + b`（a>0）：均值变为 `aμ+b`，中心化后 `J' = aI'`，分子分母的 a 约去，分数严格不变；若 a<0（明暗反转），分数变号。`TM_CCORR_NORMED` 只除了模长、没有去均值，亮度整体平移仍会改变向量方向。

**手算细节。** 模板 `T=[[1,2,3],[4,5,6],[7,8,9]]`，n=9，均值 5，`T'=[[-4,-3,-2],[-1,0,1],[2,3,4]]`，平方和 `ΣT'²=60`。

- `W1=2T+10`：均值 20，`W1'=2T'`，平方和 240，内积 120，`R=120/√(240×60)=1.0`。
- `W2=[[20,22,6],[26,28,6],[6,6,6]]`：均值 14，`W2'=[[6,8,-8],[12,14,-8],[-8,-8,-8]]`，内积 −124，平方和 760，`R=−124/√(760×60)≈−0.581`。

若窗口或模板是纯色，分母为 0，公式无定义；OpenCV 对这类退化输入可能返回 0、1 或异常值，应避免纯色模板。`matchTemplate` 输出 `float32`；`TM_SQDIFF` / `TM_SQDIFF_NORMED` 越小越像（取 `minMaxLoc` 的 `minLoc`），其余方法越大越像。模板必须与场景同通道且不大于场景；旋转、缩放、透视会让固定模板失效，此时要枚举角度、尺度或改用特征点。

</details>

### 多目标与贪心 NMS

同一目标常在相邻位置产生多个高分：峰值附近的相关曲面是“小山包”，阈值越低越明显。贪心 NMS 每次取当前最高分位置并记录，再把以它为中心的模板大小邻域（半宽 `w/2`、半高 `h/2`）压成负值，重复到最高分低于阈值。抑制窗口太小会容忍重复框，太大可能吞掉相邻目标；阈值决定“哪些峰值得留”，NMS 决定“同一目标只留一个”，两者解决不同问题。

`cv2.minMaxLoc` 只给全局最大，拿不到多个目标；要自己写 NMS 或先用阈值筛选再聚类。完整实现见后面的 `nms_match` 函数。注意 `matchTemplate` 的结果坐标是左上角，绘制时直接用；若要和已标注的中心点对齐，要加上 `w/2`、`h/2`。

## 霍夫变换：极坐标投票与参数空间

直线用斜截式 `y=kx+b` 做参数空间投票有三个麻烦：竖直线斜率无穷大无法表示；k、b 取值范围无界；接近竖直的线在 (k,b) 平面挤成一团，分辨率分配极不均匀。改用**法线式**：把一般式 `ax+by+c=0` 除以 `sqrt(a²+b²)`，令 θ 为法向量与 x 轴夹角、ρ 为原点到直线的有符号距离，得：

$$
\rho = x\cos\theta + y\sin\theta
$$

其几何含义与推导放在折叠块里。`(ρ, θ)` 与 `(−ρ, θ+π)` 描述同一条直线，故约定 θ 属于 `[0, π)`、ρ 可取负；对 W×H 图像有 `|ρ| ≤ sqrt(W²+H²)`。方向约定：θ=0 是竖直线 `x=ρ`，θ=90° 是水平线 `y=ρ`，最易记反。

### 点 → 正弦曲线 → 共线点交于一点

固定图像点 `(x0, y0)`，过它的所有直线满足 `ρ(θ) = x0 cosθ + y0 sinθ`，可写成 `ρ = R cos(θ−φ)`，其中 `R=sqrt(x0²+y0²)`、`φ=atan2(y0,x0)`：图像空间一个点变成参数空间一条正弦曲线。两个点的曲线交点恰好是“同时经过两点的直线”的法线方向。若 P1、P2、P3 共线于参数 `(ρ0, θ0)`，则三条曲线都经过 `(ρ0, θ0)`；反过来，交于同一点的三条曲线对应的直线经过三个点。把累加器写成计数函数，峰值就是“落在该直线 Δρ 容差条带内的点数”。

**手算**：取共线点 `A(0,0), B(1,1), C(2,2)` 与不共线点 `D(3,0)`，对 θ 取 `0°、30°、45°、60°、90°、120°、135°、150°` 计算 ρ，得到下表：

| θ | ρ(A) | ρ(B) | ρ(C) | ρ(D) |
| --- | --- | --- | --- | --- |
| 0° | 0.000 | 1.000 | 2.000 | 3.000 |
| 30° | 0.000 | 1.366 | 2.732 | 2.598 |
| 45° | 0.000 | 1.414 | 2.828 | 2.121 |
| 60° | 0.000 | 1.366 | 2.732 | 1.500 |
| 90° | 0.000 | 1.000 | 2.000 | 0.000 |
| 120° | 0.000 | 0.366 | 0.732 | −1.500 |
| 135° | 0.000 | 0.000 | 0.000 | −2.121 |
| 150° | 0.000 | −0.366 | −0.732 | −2.598 |

θ=135° 时 A、B、C 的 ρ 全为 0，同一格得 3 票，对应直线 y=x；θ=90° 时 A、D 的 ρ 同为 0，得 2 票，对应水平线 y=0。若把 ρ 四舍五入到整数格，θ=120° 时 A 与 B（0 与 0.366）会并到同一格，θ=150° 时 A 与 B（0 与 −0.366）也会并格，产生 2 票的**假峰**；这说明 Δρ 太粗会把不共线的点算成共线。

<details>
<summary>数学推导（可选看）：法线式推导、累加器与离散化误差</summary>

**法线式推导。** 原点在直线上的垂足为 `P0=ρ(cosθ, sinθ)`，直线上任意点 P 满足 `(P−P0)·(cosθ, sinθ)=0`，展开即得 `ρ = x cosθ + y sinθ`。`(ρ,θ)` 与 `(−ρ,θ+π)` 描述同一条直线。

**点与共线。** 固定图像点 `(x0,y0)`，过它的直线满足 `ρ(θ)=x0 cosθ+y0 sinθ`，可写成 `ρ=R cos(θ−φ)`，其中 `R=sqrt(x0²+y0²)`、`φ=atan2(y0,x0)`。两个点的曲线交点满足两式相减：

$$
(x_1-x_2)\cos\theta + (y_1-y_2)\sin\theta = 0
$$

它恰好是“同时经过两点的直线”的法线方向。若 P1、P2、P3 共线于 `(ρ0,θ0)`，三条曲线都经过该点；反过来，交于同一点的三条曲线对应的直线经过三个点。

**累加器。** 把累加器写成计数函数：

$$
A(\rho,\theta) = \#\{i \mid |x_i\cos\theta + y_i\sin\theta - \rho| \le \Delta\rho/2\}
$$

峰值就是“落在该直线 Δρ 容差条带内的点数”。

**离散化误差。** 设真实法向角为 θ，离散到 θ+Δθ，对直线上沿切向坐标为 t 的点：

$$
\rho(\theta+\Delta\theta)-\rho(\theta) \approx \Delta\theta\cdot t, \qquad |\Delta\rho| \le D\cdot\Delta\theta
$$

D 为图像对角线。D=1000、Δθ=1°≈0.01745 rad 时，`|Δρ| ≤ 17.45` 像素：长线两端的票可能散到十几个 ρ 格，峰值被摊平。提高 θ 分辨率能让长线更集中，但累加器更大、投票更慢；普通文档用 `theta=np.pi/180` 通常够用。

</details>

```svg
<!-- caption: 图 6-2：霍夫直线参数空间投票——图像空间共线点对应 (θ, ρ) 空间的正弦曲线交于一点 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-hg6" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">霍夫直线：点 → 正弦曲线 → 共线点交于同一参数格</text>

  <!-- 左：图像空间 -->
  <rect x="18" y="42" width="362" height="298" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="199" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">图像空间：4 个边缘点</text>
  <!-- 坐标轴：原点(70,230), 单位42 -->
  <line x1="70" y1="230" x2="250" y2="230" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="70" y1="230" x2="70" y2="84" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="258" y="234" font-size="10" fill="var(--svg-muted)">x</text>
  <text x="62" y="80" font-size="10" fill="var(--svg-muted)">y</text>
  <!-- y=0 水平线 -->
  <line x1="60" y1="230" x2="240" y2="230" stroke="var(--svg-border)" stroke-dasharray="4 3"/>
  <!-- y=x 线 -->
  <line x1="70" y1="230" x2="154" y2="314" stroke="var(--svg-ink)" stroke-width="2"/>
  <!-- 点 A B C D -->
  <circle cx="70" cy="230" r="5.5" fill="var(--svg-green)"/>
  <text x="58" y="226" text-anchor="end" font-size="11" font-weight="600" fill="var(--svg-green)">A(0,0)</text>
  <circle cx="112" cy="272" r="5.5" fill="var(--svg-green)"/>
  <text x="106" y="290" text-anchor="end" font-size="11" font-weight="600" fill="var(--svg-green)">B(1,1)</text>
  <circle cx="154" cy="314" r="5.5" fill="var(--svg-green)"/>
  <text x="164" y="326" font-size="11" font-weight="600" fill="var(--svg-green)">C(2,2)</text>
  <circle cx="196" cy="230" r="5.5" fill="var(--svg-rose)"/>
  <text x="202" y="222" font-size="11" font-weight="600" fill="var(--svg-rose)">D(3,0)</text>
  <text x="199" y="96" text-anchor="middle" font-size="10" fill="var(--svg-green)">A、B、C 共线于 y = x，法线式 (ρ=0, θ=135°)</text>
  <text x="199" y="114" text-anchor="middle" font-size="10" fill="var(--svg-rose)">A、D 共线于 y = 0，法线式 (ρ=0, θ=90°)</text>
  <text x="199" y="150" text-anchor="middle" font-size="10" fill="var(--svg-ink)">每个点对每个 θ 投一票到 round(ρ) 格</text>
  <text x="199" y="168" text-anchor="middle" font-size="10" fill="var(--svg-muted)">θ ∈ [0, π)，ρ 可取负</text>
  <text x="199" y="204" text-anchor="middle" font-size="10" fill="var(--svg-muted)">直线方向：θ=0 竖直，θ=90° 水平</text>
  <text x="199" y="316" text-anchor="middle" font-size="10" fill="var(--svg-muted)">图像坐标 y 轴朝下，屏幕上的 \ 斜线即 y=x</text>

  <!-- 右：参数空间 -->
  <rect x="398" y="42" width="384" height="298" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="590" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">参数空间 (θ, ρ)：共线点的曲线交于一点</text>
  <!-- 轴：x 460..760, y 195=ρ0, 35px/单位 -->
  <line x1="460" y1="90" x2="460" y2="300" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="460" y1="195" x2="770" y2="195" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="450" y="92" text-anchor="end" font-size="10" fill="var(--svg-muted)">ρ=3</text>
  <text x="450" y="199" text-anchor="end" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="450" y="303" text-anchor="end" font-size="10" fill="var(--svg-muted)">−3</text>
  <text x="460" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0°</text>
  <text x="535" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">45°</text>
  <text x="610" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">90°</text>
  <text x="685" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">135°</text>
  <text x="760" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">180°</text>
  <text x="772" y="186" font-size="10" fill="var(--svg-muted)">θ</text>
  <!-- 曲线 -->
  <polyline points="460,195 485,195 510,195 535,195 560,195 585,195 610,195 635,195 660,195 685,195 710,195 735,195 760,195" fill="none" stroke="var(--svg-green)" stroke-width="1.6"/>
  <polyline points="460,160 485,152 510,147 535,146 560,147 585,152 610,160 635,170 660,182 685,195 710,208 735,220 760,230" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <polyline points="460,125 485,109 510,99 535,96 560,99 585,109 610,125 635,146 660,169 685,195 710,221 735,244 760,265" fill="none" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <polyline points="460,90 485,94 510,104 535,121 560,142 585,168 610,195 635,222 660,247 685,269 710,286 735,296 760,300" fill="none" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <!-- 交点与高亮 -->
  <line x1="685" y1="84" x2="685" y2="300" stroke="var(--svg-green)" stroke-width="1" stroke-dasharray="4 3"/>
  <circle cx="685" cy="195" r="6" fill="none" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="678" y="118" text-anchor="end" font-size="10" font-weight="600" fill="var(--svg-green)">A、B、C 交于 (ρ=0, θ=135°) → 3 票</text>
  <circle cx="610" cy="195" r="5" fill="none" stroke="var(--svg-amber)" stroke-width="2"/>
  <text x="602" y="176" text-anchor="end" font-size="10" fill="var(--svg-amber)">A、D → 2 票</text>
  <!-- 图例 -->
  <text x="466" y="338" font-size="10" fill="var(--svg-green)">A</text>
  <text x="490" y="338" font-size="10" fill="var(--svg-teal)">B</text>
  <text x="514" y="338" font-size="10" fill="var(--svg-accent)">C</text>
  <text x="538" y="338" font-size="10" fill="var(--svg-rose)">D</text>
  <text x="560" y="338" font-size="10" fill="var(--svg-ink)">：A(0,0) B(1,1) C(2,2) D(3,0)</text>
  <text x="590" y="302" text-anchor="middle" font-size="10" fill="var(--svg-muted)">峰值票数 = 条带内的点数</text>
</svg>
```

### 离散化误差与霍夫直线接口

θ 的离散化会把长直线的票摊开。D=1000、Δθ=1° 时，长线两端的票可能散到十几个 ρ 格，峰值被摊平；提高 θ 分辨率能集中长线，但累加器更大、投票更慢。普通文档用 `theta=np.pi/180` 通常够用；如果直线总是差一两度，再考虑 `np.pi/360` 并评估耗时。完整误差公式在折叠块里。

OpenCV 提供两个直线接口：`HoughLines` 返回满足阈值的 `(ρ, θ)` 无限长直线；`HoughLinesP`（概率霍夫）随机采样边缘点、输出线段端点 `(x1,y1,x2,y2)`。OpenCV 4.x 的 `HoughLinesP` 返回形状是 `(N,1,4)`，5.x 改为 `(N,4)`，兼容写法先 `lines.reshape(-1, 4)`；参数务必用关键字，第 5 个位置参数落在 `lines` 出参上，写成位置参数时 `minLineLength` 根本不生效。`threshold` 是最小票数，`minLineLength` 过滤短线，`maxLineGap` 允许断点连接。圆检测把参数空间升到 `(a,b,r)` 三维；利用边缘梯度方向，圆心被约束在梯度直线上，于是可用二维累加器实现 `HoughCircles`（`HOUGH_GRADIENT`），`param1` 是内部 Canny 高阈值、`param2` 是累加器阈值，`minRadius`/`maxRadius` 限定半径。

```python
import cv2
import numpy as np

doc = np.zeros((120, 160), np.uint8)
cv2.line(doc, (20, 30), (140, 30), 255, 2)    # 水平线
cv2.line(doc, (40, 10), (40, 110), 255, 2)    # 竖直线

# 关键字传参：位置参数容易错位；返回值形状在 4.x/5.x 不同
segs = cv2.HoughLinesP(doc, 1, np.pi / 180, threshold=40,
                       minLineLength=30, maxLineGap=5)
rows = np.empty((0, 4)) if segs is None else np.asarray(segs).reshape(-1, 4)

has_h = any(abs(int(y1) - int(y2)) <= 3 and abs(int(x2) - int(x1)) >= 25
            for x1, y1, x2, y2 in rows)
has_v = any(abs(int(x1) - int(x2)) <= 3 and abs(int(y2) - int(y1)) >= 25
            for x1, y1, x2, y2 in rows)
print("segments:", len(rows), "| horizontal/vertical:", has_h, has_v)
```

预期输出 `horizontal/vertical: True True`；`segments` 的数量可能大于 2（一条线可被拆成多段），不要拿它当“直线条数”。要统计直线，先按角度和截距聚类，或改用 `HoughLines` 后按峰值间距去重。

## 角点与特征匹配：Harris、ORB 与 RANSAC

### Harris 角点与结构张量

角点是“沿任何方向移动窗口，灰度都剧烈变化”的位置。对窗口内每个像素取梯度 `Ix`、`Iy`，定义结构张量（二阶矩矩阵）；它是半正定对称矩阵，两个特征值描述两个主方向上的“梯度能量”：平坦区都接近 0；边缘一个方向大、另一个接近 0；角点两个方向都大。直接算特征值较慢，Harris 用行列式与迹构造响应：

$$
R = \det M - k\left(\operatorname{tr} M\right)^2 = \lambda_1\lambda_2 - k(\lambda_1+\lambda_2)^2, \qquad k\in[0.04,\,0.06]
$$

取 `k=0.04`，四种情形的手算结果：平坦 R=0；边缘（`M=diag(1000,0)`）R=−40000<0；角点（`M=1000I`）R=840000>0；倾斜角点（`M=[[1000,200],[200,600]]`）R=457600>0。因此 `R>0` 判角点、`R<0` 判边缘、`|R|` 很小判平坦。工程上取 `resp > 0.01 * resp.max()` 后做局部非极大值抑制；`cv2.cornerHarris(gray, blockSize, ksize, k)` 返回浮点响应图，`blockSize` 是求和窗口边长（奇数更对称，偶数会因锚点偏半格）。Shi-Tomasi 直接取两个特征值中较小者作响应，`cv2.goodFeaturesToTrack` 在其上加了质量阈值与最小间距；亚像素定位用 `cv2.cornerSubPix`。

<details>
<summary>数学推导（可选看）：结构张量、Harris 响应与四种情形的手算</summary>

结构张量：

$$
M = \sum_{(x,y)\in W} w(x,y)
\begin{bmatrix} I_x^2 & I_xI_y \\ I_xI_y & I_y^2 \end{bmatrix}
$$

它是半正定对称矩阵，两个特征值 `λ1 ≥ λ2 ≥ 0` 描述两个主方向上的梯度能量：平坦区都接近 0；边缘 `λ1` 大、`λ2` 接近 0；角点两者都大。直接算特征值较慢，Harris 用行列式与迹构造响应：

$$
R = \det M - k\left(\operatorname{tr} M\right)^2 = \lambda_1\lambda_2 - k(\lambda_1+\lambda_2)^2, \qquad k\in[0.04,\,0.06]
$$

**四种情形（k=0.04）。**

- 平坦：`M=[[0,0],[0,0]]`，R=0。
- 边缘：`M=[[1000,0],[0,0]]`，det=0、tr=1000，R=−40000<0。
- 角点：`M=[[1000,0],[0,1000]]`，det=10⁶、tr=2000，R=10⁶−0.04×4×10⁶=840000>0。
- 倾斜角点：`M=[[1000,200],[200,600]]`，det=560000、tr=1600，R=560000−0.04×2560000=457600>0。

取 `resp > 0.01*resp.max()` 后做局部非极大值抑制。Shi-Tomasi 直接取 `min(λ1,λ2)` 作响应，省去 k 的选择；`goodFeaturesToTrack` 再加质量阈值与最小间距。

</details>

### ORB：FAST 角点 + 旋转 BRIEF

Harris 只给位置，要匹配两幅图还需要**描述子**。ORB（Oriented FAST and Rotated BRIEF）是 SIFT 的轻量替代，全部基于二进制运算：

1. **FAST 角点**：比较候选像素与圆周 16 个像素的亮度差，连续足够多个更亮或更暗即判角点；再用 Harris 响应排序保留前 N 个并做 NMS。
2. **方向 + 旋转 BRIEF**：用灰度质心法给关键点定方向；在邻域按固定点对比较 `I(p1) > I(p2)` 得 256 位二进制串，把采样点对按方向旋转后再比较即得旋转不变描述子。

ORB 描述子是 `uint8` 的 32 字节向量，匹配用汉明距离（`cv2.NORM_HAMMING`），比 SIFT 的欧氏距离快一个数量级。`cv2.ORB_create(nfeatures=1000)` 建检测器，`detectAndCompute` 一次拿到关键点与描述子；`cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)` 暴力匹配，`knnMatch(des1, des2, k=2)` 取最近与次近邻居。Lowe 比值检验：最近邻距离与次近邻距离之比小于阈值（常用 0.7~0.8）才视为可靠匹配；比值太大说明描述子区分度不足（如重复纹理）。`crossCheck=True` 是另一种策略：双向互为最近邻才保留，简单但不如比值检验灵活。`knnMatch` 返回的是列表的列表，遍历时先判断 `len(pair) == 2`，否则小图或描述子不足时会解包失败。

### RANSAC：在误匹配中估计单应性

比值检验后仍会有外点，手工挑 4 对点可能恰好挑到外点。RANSAC（随机抽样一致）反复随机抽 4 对点，用 DLT 估出 H，统计满足重投影误差阈值的**内点**数，保留内点最多的模型，最后用全部内点重估。若内点比例为 w、最小样本数 s=4，一次抽样全为内点的概率是 `w^s`，重复 N 次至少成功一次的概率为：

$$
p = 1 - \left(1 - w^s\right)^N \quad\Longrightarrow\quad N = \frac{\log(1-p)}{\log(1-w^s)}
$$

代入 s=4、p=0.99：w=0.5 时 N≈72；w=0.3 时 N≈567；w=0.2 时 N≈2876。内点比例从 50% 掉到 20%，迭代次数暴涨约 40 倍——所以要先净化匹配，再交给 RANSAC。`cv2.findHomography(src, dst, cv2.RANSAC, 3.0)` 返回 `(H, mask)`，`mask` 标记内点；已知是刚体/相似变换可用 `estimateAffinePartial2D` 减少自由度；内点重估后用 `cv2.perspectiveTransform` 批量投影点。

<details>
<summary>数学推导（可选看）：RANSAC 迭代次数公式与内点率对照表</summary>

若内点比例为 w、最小样本数 s=4，一次抽样全为内点的概率是 `w^4`；重复 N 次至少成功一次的概率为：

$$
p = 1 - \left(1 - w^4\right)^N
$$

反解：

$$
N = \frac{\log(1-p)}{\log(1-w^4)}
$$

代入 p=0.99：

- w=0.5：w⁴=0.0625，N=log(0.01)/log(0.9375)≈71.4，取 72 次。
- w=0.3：w⁴=0.0081，N≈566.2，取 567 次。
- w=0.2：w⁴=0.0016，N≈2875.9，取 2876 次。

内点比例从 50% 掉到 20%，迭代次数暴涨约 40 倍。实际 `findHomography` 的内部实现还会自适应更新迭代次数，但“先做比值检验、再 RANSAC”的原则不变；`ransacReprojThreshold` 与 `threshold` 以像素为单位，通常从 1~3 px 起步。

</details>

### 匹配、模板与投票如何选型

| 场景 | 首选方法 | 原因 |
| --- | --- | --- |
| 目标大小、角度、外观基本不变，只需定位 | 模板匹配 | 实现简单、可解释；对旋转/尺度敏感 |
| 目标被遮挡、边缘断裂，但形状是直线或圆 | 霍夫变换 | 投票对局部缺失鲁棒；参数空间计算量大 |
| 两幅图有旋转、尺度、视角变化，需要求对应 | ORB/SIFT + RANSAC | 描述子对视角/光照鲁棒；依赖纹理 |
| 已知区域分割结果，需要面积、质心、形状 | 轮廓 + 矩/Hu | 精确、可解释；依赖二值图质量 |

## 完整可运行代码与预期输出

脚本不依赖外部图片，依次验证：嵌套轮廓的层级与面积、10×10 方块的矩与 Hu 矩、Douglas-Peucker 顶点数、模板匹配与 NMS、霍夫手算投票，以及 Harris 与 ORB/RANSAC 的端到端流程。

```python
import cv2
import numpy as np


def nms_match(result, template_shape, threshold=0.9, suppress_radius=None):
    """对 matchTemplate 结果做贪心 NMS，返回 [(x, y, score), ...]。"""
    h, w = template_shape
    rx, ry = suppress_radius if suppress_radius else (w // 2, h // 2)
    work = result.copy()
    picks = []
    while True:
        _, max_val, _, max_loc = cv2.minMaxLoc(work)
        if max_val < threshold:
            break
        x, y = max_loc
        picks.append((x, y, float(max_val)))
        x0, y0 = max(0, x - rx), max(0, y - ry)
        x1, y1 = min(work.shape[1], x + rx + 1), min(work.shape[0], y + ry + 1)
        work[y0:y1, x0:x1] = -1.0
    return picks


def main() -> None:
    # 1. 嵌套轮廓：外白框 -> 黑孔 -> 白岛
    img = np.zeros((80, 80), dtype=np.uint8)
    img[10:71, 10:71] = 255
    img[25:56, 25:56] = 0
    img[35:46, 35:46] = 255
    cnts, hier = cv2.findContours(img, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    ext, _ = cv2.findContours(img, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    print("RETR_TREE count:", len(cnts), "| RETR_EXTERNAL count:", len(ext))
    print("hierarchy:", hier[0].tolist())
    print("outer area:", cv2.contourArea(cnts[0]), "island area:", cv2.contourArea(cnts[2]))

    # 2. 岛（10×10 方形）的矩、质心与 Hu 矩
    M = cv2.moments(cnts[2])
    cx, cy = M["m10"] / M["m00"], M["m01"] / M["m00"]
    hu = cv2.HuMoments(M).ravel()
    print("island m00/centroid:", M["m00"], (round(cx, 2), round(cy, 2)))
    print("mu20:", round(M["mu20"], 2), "nu20:", round(M["nu20"], 4))
    print("Hu[0..1]:", round(float(hu[0]), 4), round(abs(float(hu[1])), 6))

    # 3. Douglas-Peucker：闭合方形轮廓压成 4 个顶点
    peri = cv2.arcLength(cnts[2], True)
    approx = cv2.approxPolyDP(cnts[2], 0.02 * peri, True)
    print("perimeter:", round(peri, 1), "approx vertices:", len(approx))

    # 4. 模板匹配 + NMS：把同一块随机纹理贴到两个已知位置
    rng = np.random.default_rng(7)
    scene = rng.integers(0, 256, size=(80, 100), dtype=np.uint8)
    tmpl = rng.integers(0, 256, size=(16, 16), dtype=np.uint8)
    scene[10:26, 10:26] = tmpl
    scene[30:46, 50:66] = tmpl
    res = cv2.matchTemplate(scene, tmpl, cv2.TM_CCOEFF_NORMED)
    picks = nms_match(res, tmpl.shape, threshold=0.9)
    print("match result shape:", res.shape)
    print("detections:", [(x, y, round(s, 4)) for x, y, s in sorted(picks)])

    # 5. 手算霍夫投票：4 个点，θ 取 8 个离散值
    pts = [(0, 0), (1, 1), (2, 2), (3, 0)]
    acc = {}
    for th in [0, 30, 45, 60, 90, 120, 135, 150]:
        t = np.deg2rad(th)
        for x, y in pts:
            rho = int(round(x * np.cos(t) + y * np.sin(t)))
            acc[(rho, th)] = acc.get((rho, th), 0) + 1
    print("manual Hough peak:", max(acc.items(), key=lambda kv: kv[1]))

    # 5b. OpenCV 概率霍夫：一条水平线与一条竖直线
    doc = np.zeros((120, 160), dtype=np.uint8)
    cv2.line(doc, (20, 30), (140, 30), 255, 2)
    cv2.line(doc, (40, 10), (40, 110), 255, 2)
    segs = cv2.HoughLinesP(doc, 1, np.pi / 180, threshold=40,
                           minLineLength=30, maxLineGap=5)
    flat = segs.reshape(-1, 4) if segs is not None else np.empty((0, 4))
    has_h = any(abs(int(y1) - int(y2)) <= 3 and abs(int(x2) - int(x1)) >= 25
                for x1, y1, x2, y2 in flat)
    has_v = any(abs(int(x1) - int(x2)) <= 3 and abs(int(y2) - int(y1)) >= 25
                for x1, y1, x2, y2 in flat)
    print("HoughLinesP horizontal/vertical:", has_h, has_v)

    # 6. Harris：100×100 图上放一个 51×51 白方块
    sq = np.zeros((100, 100), dtype=np.uint8)
    cv2.rectangle(sq, (20, 20), (70, 70), 255, -1)
    resp = cv2.cornerHarris(sq, 3, 3, 0.04)
    ys, xs = np.nonzero(resp > 0.01 * resp.max())
    order = np.argsort(resp[ys, xs])[::-1]
    peaks = []
    for idx in order:
        x, y = int(xs[idx]), int(ys[idx])
        if all(abs(x - px) > 5 or abs(y - py) > 5 for px, py, _ in peaks):
            peaks.append((x, y, float(resp[y, x])))
    print("Harris peaks:", len(peaks), sorted((x, y) for x, y, _ in peaks))

    # 7. ORB + BFMatcher + 比值检验 + RANSAC 单应性
    rng = np.random.default_rng(3)
    base = np.full((240, 320), 40, dtype=np.uint8)
    for _ in range(60):
        x0, y0 = int(rng.integers(0, 290)), int(rng.integers(0, 210))
        x1, y1 = x0 + int(rng.integers(10, 34)), y0 + int(rng.integers(10, 34))
        cv2.rectangle(base, (x0, y0), (x1, y1), int(rng.integers(90, 256)), -1)
    for _ in range(40):
        cv2.circle(base, (int(rng.integers(0, 320)), int(rng.integers(0, 240))),
                   int(rng.integers(4, 14)), int(rng.integers(90, 256)), -1)
    rot = cv2.getRotationMatrix2D((160, 120), 8, 1.0)
    warped = cv2.warpAffine(base, rot, (320, 240), flags=cv2.INTER_LINEAR,
                            borderMode=cv2.BORDER_REPLICATE)

    orb = cv2.ORB_create(nfeatures=1000)
    kp1, des1 = orb.detectAndCompute(base, None)
    kp2, des2 = orb.detectAndCompute(warped, None)
    bf = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)
    good = [pair[0] for pair in bf.knnMatch(des1, des2, k=2)
            if len(pair) == 2 and pair[0].distance < 0.75 * pair[1].distance]
    pts1 = np.float32([kp1[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    pts2 = np.float32([kp2[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    H, mask = (cv2.findHomography(pts1, pts2, cv2.RANSAC, 3.0)
               if len(good) >= 4 else (None, None))
    inliers = int(mask.sum()) if mask is not None else 0
    print("ORB keypoints >= 50:", len(kp1) >= 50 and len(kp2) >= 50)
    print("ratio-test good matches >= 20:", len(good) >= 20)
    print("RANSAC inliers >= 20:", inliers >= 20)
    print("H is not None:", H is not None)


if __name__ == "__main__":
    main()
```

预期输出如下（ORB 的关键点与匹配数随 OpenCV 版本、图像内容与构建选项浮动，因此只断言下界；其余数值由定义与手算严格确定）：

```text
RETR_TREE count: 3 | RETR_EXTERNAL count: 1
hierarchy: [[-1, -1, 1, -1], [-1, -1, 2, 0], [-1, -1, -1, 1]]
outer area: 3600.0 island area: 100.0
island m00/centroid: 100.0 (40.0, 40.0)
mu20: 833.33 nu20: 0.0833
Hu[0..1]: 0.1667 0.0
perimeter: 40.0 approx vertices: 4
match result shape: (65, 85)
detections: [(10, 10, 1.0), (50, 30, 1.0)]
manual Hough peak: ((0, 135), 3)
HoughLinesP horizontal/vertical: True True
Harris peaks: 4 [(20, 20), (20, 70), (70, 20), (70, 70)]
ORB keypoints >= 50: True
ratio-test good matches >= 20: True
RANSAC inliers >= 20: True
H is not None: True
```

读法：`RETR_TREE` 得到 3 条轮廓，#0 外边界面积为 60×60=3600，#2 岛为 10×10=100；`RETR_EXTERNAL` 只剩 #0。`hierarchy` 第三列是 `first_child`，第四列是 `parent`，与图 6-1 一致；`Hu[0..1]` 对应 10×10 正方形，H1=1/6、H2=0 与前面的手算一致。

## 面试高频与速查

**Q：`findContours` 的输入输出是什么？`RETR_EXTERNAL`、`RETR_LIST`、`RETR_TREE` 怎么选？**
A：输入是 8 位单通道二值图，非零即前景；返回 `(contours, hierarchy)`。`RETR_EXTERNAL` 只要最外层，`RETR_LIST` 要全部但不建树，`RETR_TREE` 要完整嵌套。白色边框内的字符在“孔”里，用 `RETR_EXTERNAL` 会全丢，应改用 `RETR_LIST` 或 `RETR_TREE`。

**Q：`hierarchy` 的四个数是什么？怎么找孔和子轮廓？**
A：`[next, prev, first_child, parent]`，形状 `(1, N, 4)`。`parent == -1` 的是顶层；`first_child != -1` 可用它向下遍历。要找“孔”，在 `RETR_TREE` 下看 `parent != -1` 且父轮廓是外边界；`RETR_CCOMP` 则把外边界与孔压成两层。

**Q：`contourArea` 为什么和像素个数对不上？`moments` 的 `m00` 为什么差 255 倍？**
A：`contourArea` 算的是多边形面积，不是像素计数；斜边、锯齿边界上差异明显。`moments(cnt)` 的 `m00` 是面积；`moments(img)` 的 `m00` 是像素值之和，0/255 二值图是 255 倍前景数，传 `binaryImage=True` 才是前景计数。要像素数用 `count_nonzero`。

**Q：Hu 矩有什么不变性？为什么比较前要取对数？**
A：由二阶、三阶归一化中心矩组合，对平移、旋转、统一缩放近似不变；`H7` 镜像变号。`cv2.HuMoments` 返回原始值，高阶分量极小，直接比较会被浮点误差淹没，通常取 `sign(H)*log10(|H|)`；`matchShapes` 内部就是这么做的。它对遮挡、噪声、透视不鲁棒。

**Q：`approxPolyDP` 的 `eps` 怎么选？为什么圆会被判成四边形？**
A：`eps` 是允许的最大垂直偏差，单位是像素，不是比例；常用 `0.02 * arcLength`。`eps` 太大就只剩几个顶点，圆会被压成多边形甚至四边形；顶点数不是几何事实，而是 `eps` 的函数，分类要结合圆度、长宽比、实心度。

**Q：`TM_CCOEFF_NORMED` 和 `TM_CCORR_NORMED` 有什么区别？纯色区域为什么会满分？**
A：前者先减均值再归一化，对 `aI+b`（a>0）的线性光照变化不变；后者只除模长，亮度整体平移仍会改变向量方向。纯色窗口的中心化方差为 0，分母为 0，公式退化，OpenCV 可能给出 0、1 或异常值；用有纹理的模板，并对结果做方差校验。

**Q：模板匹配检出多个框怎么办？结果坐标是中心还是左上角？**
A：加贪心 NMS：按分数取最大，把模板大小邻域压成负值，重复到低于阈值。`matchTemplate` 输出坐标是匹配框左上角，`minMaxLoc` 给的是全局最大；抑制半径取模板半宽、半高。注意阈值决定“保留哪些峰”，NMS 决定“同一目标留一个”。

**Q：霍夫直线为什么不用 `y=kx+b`？θ 的方向怎么记？**
A：竖直线斜率无穷大、k/b 无界、近竖直直线在参数空间挤成一团。法线式 `ρ=x cosθ+y sinθ` 有界且对称；θ=0 表示竖直线 `x=ρ`，θ=90° 表示水平线 `y=ρ`（图像 y 轴朝下）。`(ρ,θ)` 与 `(−ρ,θ+π)` 是同一条线，所以 θ 取 `[0, π)`、ρ 可取负。

**Q：`HoughLinesP` 的 `minLineLength` 不生效、4.x/5.x 结果形状不同，怎么处理？**
A：参数全部用关键字，第 5 个位置参数落在 `lines` 出参上，写成位置参数会让后面的参数错位；返回值先 `np.asarray(lines).reshape(-1, 4)` 再遍历，不要写 `line[0]`。`threshold` 是最小票数，`minLineLength` 过滤短线，`maxLineGap` 连接断点。

**Q：ORB 匹配后为什么要做比值检验和 RANSAC？内点率低说明什么？**
A：比值检验过滤描述子区分度不足的匹配；RANSAC 再从剩余匹配中找单应性内点。内点率低通常说明纹理重复、遮挡严重、视角/尺度变化超出描述子能力、匹配区域重叠不足，或误把不同区域配在一起。先看 `good` 数量，再看内点比例；内点率低时硬堆 RANSAC 迭代次数不划算，应该先净化匹配或换特征/换方法。

**一句话记住**：

- 轮廓看层级（外边界/孔/岛靠 `parent`，框内字符用 `RETR_LIST`/`RETR_TREE`）；面积用 `contourArea`、像素用 `count_nonzero`，`moments` 传图与传轮廓的 `m00` 差 255 倍。
- `approxPolyDP` 的顶点数是 `eps` 的函数；圆被压成四边形先查 `eps`。
- 模板匹配先减均值再归一化才抗亮度；纯色模板会退化；多目标一定加 NMS。
- 霍夫投的是 `(ρ, θ)`；θ=0 竖直、θ=90° 水平；`HoughLinesP` 全用关键字参数。
- Harris 看 R 的正负，ORB 看比值检验，RANSAC 看内点率；内点率低先净化匹配。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| `findContours` 返回的轮廓全是外围大框，字符丢失 | 白色边框里的字符藏在孔内，`RETR_EXTERNAL` 不返回孔内轮廓 | 改用 `RETR_LIST` 或 `RETR_TREE`，再按层级过滤 |
| `findContours` 返回 0 条，后续 `hierarchy[0]` 崩溃 | 二值图前景反了，或 `hierarchy` 为 `None` | 先 `THRESH_BINARY_INV`；访问前判空 |
| `findContours` 报断言错误或结果满屏噪点 | 输入是彩色图、浮点图，或未二值化 | 先转 8 位单通道并 `threshold`/`inRange`；Canny 输出可直接用 |
| `contourArea` 与像素个数对不上 | 它算多边形面积，不是像素计数 | 要像素数用掩膜 `count_nonzero`，要面积用 `contourArea` |
| 传轮廓给 `moments` 后 `m00` 与预期差 255 倍 | 传图像时 `m00` 是像素值和；传轮廓才是面积 | 明确入口；图像入口加 `binaryImage=True` |
| `approxPolyDP` 把圆形压成四边形 | `eps` 过大；顶点数只是 `eps` 的函数 | 调小 `eps`（如 `0.01 * arcLength`），并组合圆度/凸包特征 |
| `matchTemplate` 在纯色区域得到满分 | `TM_CCOEFF_NORMED` 分母方差为 0，退化输入 | 换有纹理的模板；对结果加方差/纹理校验 |
| 同一目标检出多个框 | 峰值附近相关曲面平缓，阈值过低 | 加 NMS；提高阈值；NMS 抑制半径取模板半宽 |
| 模板匹配框都偏半个模板 | 把结果坐标当中心，或把中心当左上角 | 统一用左上角；已知中心时减去 `w/2`、`h/2` |
| `HoughLinesP` 的 `minLineLength` 不生效 | 位置参数错位，第 5 个参数落在 `lines` 出参上 | 全部用关键字参数；4.x/5.x 返回值形状不同，先 `reshape(-1,4)` |
| 霍夫长直线“断成很多条”或出现平行假线 | θ/ρ 分辨率过粗，或 `threshold` 过低、`maxLineGap` 过大 | 提高 θ 分辨率（如 `np.pi/360`）、提高票数阈值、按角度/截距聚类 |
| 霍夫圆检测漏检或参数难调 | 半径范围不对、`param2` 过高、边缘梯度弱 | 限制 `minRadius/maxRadius`；先看 `param1` 边缘质量；逐步降低 `param2` |
| `cornerHarris` 在方块四角检不出峰值 | `blockSize` 过小或阈值 `0.01*max` 过大；响应图未做 NMS | 用 `blockSize=3` 或更大；先看 `resp.max()`；加局部 NMS |
| `findHomography` 返回 `None` 或内点极少 | 匹配点少于 4、共线或几乎都是外点 | 检查 `good` 数量；先做比值检验；调整 `ransacReprojThreshold` 或增加迭代 |
| ORB 匹配数量多但内点率极低 | 重复纹理（格子、砖墙、文字）、遮挡或视角超出能力 | 换 SIFT/AKAZE、加几何/颜色校验、提高比值阈值严格度、限制 ROI |
| 4.x 教程代码在 5.x 上 `HoughLinesP` 结果索引报错 | 5.x 返回 `(N,4)` 而教程按 4.x `(N,1,4)` 写 | 用 `reshape(-1,4)` 统一；锁定版本并做兼容测试 |

> [!WARNING]
> 不要把“轮廓数”当成“目标数”：一个目标有孔就至少产生两条轮廓，多个目标接触会合并成一条，噪声与文字笔画也会贡献碎轮廓。工程上应先用形态学与面积/长宽比过滤，再讨论目标计数。

### 排错命令与定位步骤

轮廓、匹配、霍夫的问题，80% 在“输入不是你以为的二值图”或“坐标/形状没对齐”。按下面顺序查：

```bash
# 1) 版本与图像基本信息
python -c "import cv2; print(cv2.__version__)"
python -c "import cv2; im=cv2.imread('sample.jpg', cv2.IMREAD_GRAYSCALE); print(None if im is None else (im.shape, im.dtype, int(im.min()), int(im.max())))"
```

```python
# 2) 轮廓诊断：看二值图、轮廓数、面积分布、层级和近似顶点
import cv2
import numpy as np

gray = cv2.imread("sample.jpg", cv2.IMREAD_GRAYSCALE)
if gray is None:
    raise SystemExit("读图失败")
mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
cnts, hier = cv2.findContours(mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
print("mask unique:", np.unique(mask).tolist())
print("contours:", len(cnts), "| hierarchy:", None if hier is None else hier.shape)
areas = sorted((cv2.contourArea(c) for c in cnts), reverse=True)[:10]
print("top areas:", [round(float(a), 1) for a in areas])

for i, cnt in enumerate(cnts[:6]):
    x, y, w, h = cv2.boundingRect(cnt)
    peri = cv2.arcLength(cnt, True)
    approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)
    print(i, "bbox:", (x, y, w, h), "area:", round(cv2.contourArea(cnt), 1),
          "vertices:", len(approx), "parent:", None if hier is None else int(hier[0][i][3]))
```

读法：`mask unique` 应该只有 `[0, 255]`；轮廓数很少、面积都很大 → 目标粘连或阈值过低；轮廓数上千、面积都很小 → 噪声或纹理太碎，先形态学开运算；`vertices` 普遍 3~6 → `eps` 过大或形状本身简单；`parent` 能告诉你哪些是孔、哪些是字符。

3. **匹配诊断**：打印 `res.shape`、`res.max()`、`minMaxLoc` 坐标，以及 `res > 0.8` 的像素数。若 `res.max() < 0.5`，先查模板与场景是否同通道、模板是否比场景大、是否被缩放过；若高分点成片，加 NMS。
4. **Hough 诊断**：先用 `HoughLinesP` 打印线段角度分布与长度，确认票数阈值是否过高；长线断裂就调 `maxLineGap`，杂线多就提高 `threshold` 或 `minLineLength`。
5. **ORB/RANSAC 诊断**：打印 `len(kp1)`、`len(kp2)`、`len(good)`、`inliers` 和 `inliers / max(len(good), 1)`。没有关键点 → 纹理不足/对比度低；`good` 少 → 比值阈值过严或视角差异大；`good` 多但内点少 → 重复纹理或外点多，先净化匹配。
6. **固定参数与中间结果**：保存 `mask`、`contours`、`match_res`、`hough_vis`、`matches_vis`；日志记录 OpenCV 版本、参数、轮廓数/高分点数/内点率，方便回归。

### 工程实践建议

- **先二值化再找轮廓**：确认输入 8 位单通道、前景白色；阈值不稳定就换自适应阈值/`inRange`，不要直接把灰度图丢给 `findContours`。
- **过滤先于分类**：面积、宽高比、矩形度、圆度、凸包实心度先筛掉明显噪声，再用 `approxPolyDP`/Hu 做细分；阈值按分辨率设相对比例。
- **`approxPolyDP` 多试几个 `eps`**：分类器不要只依赖顶点数；把圆度、长宽比、Hu 或模板分数一起用，并保留可视化。
- **模板匹配要同尺度**：模板与目标分辨率必须一致；多尺度就做图像金字塔或枚举缩放；旋转目标改用特征匹配。
- **NMS 参数按模板尺寸设**：抑制半径通常取模板半宽/半高；阈值和 NMS 是两个独立旋钮，先调阈值再调 NMS。
- **霍夫按分辨率调参**：`theta` 越细越慢；长直线用粗 θ 容易断，先用 `HoughLinesP` 看线段，再决定是否上细网格。
- **ORB 先看内点率**：`good` 数量不是成功标准，RANSAC 内点比例和 reprojection error 才是；`findHomography` 后做正深度/几何校验。
- **版本与部署**：锁定 OpenCV 版本；`HoughLinesP`、`findContours` 返回值在 4.x/5.x 有差异；服务器用 headless 包，测试图做回归。

## 实战小任务

### 任务：20 分钟做“形状计数器”：轮廓 + 近似 + 矩

**目标**：给一张合成图（矩形、圆、三角形各一个），用轮廓层级、面积、质心与 `approxPolyDP` 分类并计数，输出每个目标的类型、面积、中心，最后在图上标注。

**步骤**：

1. 新建 `shape_counter.py`，在 640×360 黑底上画三个白色图形：矩形 `(40,80)-(200,200)`、圆 `(330,140)` 半径 60、三角形 `(450,220),(580,220),(515,80)`。
2. 用 Otsu 二值化，`findContours(..., RETR_EXTERNAL, CHAIN_APPROX_SIMPLE)`；过滤面积小于 500 的轮廓。
3. 对每个轮廓用 `eps=0.02*arcLength` 做 `approxPolyDP`；按顶点数分类：3 个 → 三角形，4 个 → 矩形，≥6 个 → 圆形。
4. 用 `cv2.moments` 求中心、`cv2.contourArea` 求面积，按中心 x 排序输出。
5. 把分类结果画回图上，保存 `shapes_result.png`；替换成自己的零件图再跑。

```python
# shape_counter.py
import cv2
import numpy as np


def build_shapes() -> np.ndarray:
    img = np.zeros((360, 640), np.uint8)
    cv2.rectangle(img, (40, 80), (200, 200), 255, -1)       # 160×120
    cv2.circle(img, (330, 140), 60, 255, -1)
    pts = np.array([[450, 220], [580, 220], [515, 80]], np.int32)
    cv2.fillPoly(img, [pts], 255)                            # 底 130、高 140
    return img


def classify(cnt) -> str:
    peri = cv2.arcLength(cnt, True)
    approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)
    n = len(approx)
    if n == 3:
        return "triangle"
    if n == 4:
        return "rect"
    if n >= 6:
        return "circle"
    return f"unknown({n})"


def main() -> None:
    img = build_shapes()
    _, mask = cv2.threshold(img, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cnts = [c for c in cnts if cv2.contourArea(c) >= 500]

    rows = []
    for cnt in cnts:
        m = cv2.moments(cnt)
        cx, cy = m["m10"] / m["m00"], m["m01"] / m["m00"]
        rows.append((cx, classify(cnt), cv2.contourArea(cnt), cy))

    rows.sort(key=lambda r: r[0])
    print("found:", len(rows))
    for cx, kind, area, cy in rows:
        print(f"{kind:8s} center=({cx:6.1f}, {cy:6.1f}) area={area:8.1f}")

    vis = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    for cnt in cnts:
        cv2.drawContours(vis, [cnt], -1, (0, 255, 0), 2)
    for cx, kind, _, cy in rows:
        cv2.putText(vis, kind, (int(cx) - 22, int(cy) - 8),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 200, 255), 2, cv2.LINE_AA)
    cv2.imwrite("shapes_result.png", vis)
    print("saved shapes_result.png")


if __name__ == "__main__":
    main()
```

**预期输出（形式与确定性部分）**：

```text
found: 3
rect     center=( 120.0,  140.0) area= 19200.0
circle   center=( 330.0,  140.0) area≈ 1.1e4
triangle center=( 515.0,  173.3) area=  9100.0
saved shapes_result.png
```

矩形和三角形的面积是精确的（160×120=19200、130×140/2=9100）；圆形的面积由数字化轮廓决定，约为 1.1 万，近似顶点数通常在 8~12 之间，随 OpenCV 版本和 `eps` 略有浮动。中心坐标最后一位允许 0.1~0.5 的像素化误差；分类结果应稳定为 `rect/circle/triangle` 各一个。

**验收标准**：

- 三个目标全部被找到并正确分类，按中心 x 排序输出。
- 矩形面积 19200、三角形面积 9100，误差在 1 像素以内；圆形中心误差不超过 1 像素。
- 把圆形半径改成 35 或 80，仍能分类为 `circle`；把 `eps` 改成 `0.05*peri`，能解释为什么圆可能被分错。
- `shapes_result.png` 上每个轮廓有绿色描边和类别标签。

**可选扩展**：

- 加入“圆形度” `4πA/P²` 作为第二判据，比较只靠顶点数的误判。
- 在场景里加一个带孔的矩形，改用 `RETR_TREE` 查看孔与岛的层级，并只统计外轮廓。
- 给圆形加高斯噪声，比较 `blockSize`、`eps` 对分类稳定性的影响。
- 把任务改造成“表格线检测”：用霍夫找横竖线，再统计单元格数量。

## 本章小结

- **轮廓**是连通前景区域的边界跟踪结果；Suzuki-Abe 用光栅扫描与 8 邻域跟踪建立外边界、孔边界，`hierarchy` 的四个整数编码 `next/prev/first_child/parent`；`RETR_EXTERNAL` 丢孔内目标，`RETR_LIST` 平铺，`RETR_TREE` 保留完整嵌套。
- **格林公式**把区域面积化为沿边界的线积分，得到鞋带公式；轮廓矩用多边形积分，图像矩用像素加权和；归一化中心矩对尺度不变，Hu 的 7 个组合量对平移、旋转、缩放近似不变，但怕遮挡与噪声。
- **Douglas-Peucker** 以最大垂直偏差 `eps` 递归分割，`eps` 是像素距离；圆被压成几个顶点是 `eps` 的必然结果，不能只靠顶点数分类。
- **模板匹配**：`TM_CCOEFF_NORMED` 是先减均值再余弦归一化，对 `aI+b`（a>0）不变；纯色窗口分母为零；多目标用 NMS 去重，结果坐标是左上角。
- **霍夫变换**把直线写成 `ρ=x cosθ+y sinθ`；图像点变成正弦曲线，共线点交于共同参数格；`Δρ`、`Δθ` 的离散化会造成假峰与峰值摊平；`HoughLinesP` 返回线段，参数要用关键字。
- **Harris** 用结构张量特征值判角点，`R=det M−k(tr M)²`；**ORB** 用 FAST + 旋转 BRIEF，汉明距离匹配后做比值检验；**RANSAC** 以 `N=log(1−p)/log(1−w^s)` 控制迭代次数，内点比例越低迭代越爆炸；排查时先看二值图与通道、`hierarchy`、`m00` 入口、`eps`、匹配分数、霍夫票数与 ORB 内点率。

**下一章承接**：轮廓、霍夫与特征匹配给出了几何与对应关系。下一章将把颜色分割、形态学、最大轮廓、轮廓层级与模板匹配按“先验逐级缩小假设空间”的方式串成完整流水线。

## 动手练习与思考题

1. **鞋带公式与矩手算**：三角形顶点为 `(0,0)`、`(6,0)`、`(0,4)`。求 `contourArea`；求质心 `(cx, cy)`；求中心矩 `μ20`、`μ02`、`μ11`。再说明为什么 `moments(img)` 与 `moments(cnt)` 的 `m00` 含义不同。

<details>
<summary>参考答案与解题思路</summary>

鞋带公式：顶点顺序 `(0,0) → (6,0) → (0,4) → (0,0)`：

$$
\sum_i (x_i y_{i+1}-x_{i+1}y_i) = (0\cdot 0-6\cdot 0) + (6\cdot 4-0\cdot 0) + (0\cdot 0-0\cdot 4) = 24
$$

故 A=24/2=12。质心公式中用 `ci = x_i y_{i+1} − x_{i+1} y_i`，得 c=[0,24,0]：

$$
m_{10} = \frac{1}{6}\bigl[(0+6)\cdot 0 + (6+0)\cdot 24 + (0+0)\cdot 0\bigr] = 24, \qquad
m_{01} = \frac{1}{6}\bigl[(0+0)\cdot 0 + (0+4)\cdot 24 + (4+0)\cdot 0\bigr] = 16
$$

所以 `cx=24/12=2`、`cy=16/12=4/3≈1.333`。直角三角形的均匀分布中心正是 `(2, 4/3)`。

中心矩可由积分得到（x 从 0 到 6，y 从 0 到 `4(1−x/6)`）：该三角形关于 x 的边缘分布是 `fX(x)=4(1−x/6)/12=(1−x/6)/3`，均值 2、方差 `6²/18=2`，故 `μ20=A·2=24`；同理 `Var(Y)=4²/18=8/9`，`μ02=12×8/9=32/3≈10.67`。`μ11` 可由 `E[XY]=2` 得到 `Cov(X,Y)=2−2×(4/3)=−2/3`，于是 `μ11=12×(−2/3)=−8`（负值表示长轴斜率为负，与三角形向右下收拢一致）。

`moments(cnt)` 中 `m00` 是多边形面积；`moments(img)` 中 `m00` 是像素值之和，0/255 二值图是 255 倍前景像素数，只有传 `binaryImage=True` 时才是前景计数。要面积用轮廓入口，要像素数用 `count_nonzero` 或 `binaryImage=True`。

</details>

2. **模板匹配手算**：模板 `T=[[1,2],[3,4]]`，场景窗口 `W=[[10,20],[30,40]]`。求 `TM_SQDIFF`、`TM_CCORR`、`TM_CCOEFF_NORMED`；再把场景整体加 100，重新算三个量，说明哪个指标对亮度平移不变。

<details>
<summary>参考答案与解题思路</summary>

n=4，`μT=2.5`、`μW=25`，`T'=[[-1.5,-0.5],[0.5,1.5]]`、`W'=[[-15,-5],[5,15]]=10T'`。

- `TM_SQDIFF`：`(10−1)²+(20−2)²+(30−3)²+(40−4)² = 81+324+729+1296 = 2430`。
- `TM_CCORR`：`10×1+20×2+30×3+40×4 = 10+40+90+160 = 300`。
- `TM_CCOEFF_NORMED`：`ΣT'²=5`，`ΣW'²=500`，`ΣW'T'=22.5+2.5+2.5+22.5=50`，故 `R=50/√(500×5)=50/50=1.0`。这里 `W=10T` 正是 `aI+b`（a=10,b=0）的特例，起伏形状完全一致。
- 对照 `TM_CCORR_NORMED`：`ΣT²=30`、`ΣW²=3000`，也为 `300/√(30×3000)=1.0`。

窗口整体加 100 后 `W2=[[110,120],[130,140]]=10T+100`，`μ=125`，中心化向量 `W2'=10T'=W'` 不变。

- `TM_SQDIFF`：`(110−1)²+(120−2)²+(130−3)²+(140−4)² = 11881+13924+16129+18496 = 60430`，大幅变化。
- `TM_CCORR`：`110+240+390+560 = 1300`，大幅变化。
- `TM_CCOEFF_NORMED`：中心化向量不变，仍为 1.0。
- `TM_CCORR_NORMED`：`ΣW2²=110²+120²+130²+140²=63000`，`1300/√(30×63000)≈0.9456`，已经偏离 1。

因此对**亮度平移** `I+b`，只有去均值的 `TM_CCOEFF_NORMED` 严格不变，`TM_CCORR_NORMED` 仍会变化；对**对比度缩放** `aI`（a>0，无平移），两者都能把 a 约掉而不变；a<0 时 CCOEFF_NORMED 变号，对应“明暗反转”。

</details>

3. **霍夫投票与离散化**：对点 `A(0,0)`、`B(2,0)`、`C(2,2)`、`D(0,2)` 与 `E(1,0)`，θ 取 `0°、45°、90°、135°`，列出 ρ 表并找出峰值；若把 ρ 四舍五入到整数，θ=45° 时哪些点会并格？并格会不会制造假峰？

<details>
<summary>参考答案与解题思路</summary>

`ρ = x cosθ + y sinθ`：

| θ | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| 0° | 0 | 2 | 2 | 0 | 1 |
| 45° | 0 | 1.414 | 2.828 | 1.414 | 0.707 |
| 90° | 0 | 0 | 2 | 2 | 0 |
| 135° | 0 | −1.414 | 0 | 1.414 | −0.707 |

精确值下的峰值：

- θ=90°：A、B、E 的 ρ 都是 0，得 **3 票**，对应真实直线 y=0；C、D 在 ρ=2 得 2 票（y=2）。
- θ=0°：A、D 在 0（x=0）、B、C 在 2（x=2），各 2 票；E 在 ρ=1 单票。
- θ=45°：B、D 在 1.414 各 1 票，恰好都在 x+y=2 上；C 在 2.828，E 在 0.707，A 在 0，都不共线。
- θ=135°：A、C 在 0 得 2 票（y=x）；D 在 1.414，E 在 −0.707，B 在 −1.414。

若把 ρ 四舍五入到整数，θ=45° 时 E 的 0.707、B 与 D 的 1.414 全部落到 ρ=1，该格收到 **3 票**。但 B(2,0)、D(0,2) 满足 x+y=2，E(1,0) 满足 x+y=1，三者并不共线：四舍五入把两条相距 0.707 的平行线并成了一条，制造出与真实峰值并列的**假峰**。这说明 Δρ 不能明显大于“相邻候选直线的最小间距”；细网格（如 Δρ=0.5）或对每个峰值做几何验证，是避免假峰的必要手段。

</details>

4. **Harris 与 RANSAC 定量**：① 已知 `M=[[900,300],[300,500]]`，k=0.05，求 R 并判断平坦/边缘/角点。② 若匹配内点率 w=0.25、最小样本 s=4、要求成功率 p=0.995，RANSAC 至少需要多少次迭代？

<details>
<summary>参考答案与解题思路</summary>

① `det M = 900×500 − 300² = 450000 − 90000 = 360000`；`tr M = 1400`；`(tr M)² = 1960000`。于是：

$$
R = 360{,}000 - 0.05\times 1{,}960{,}000 = 360{,}000 - 98{,}000 = 262{,}000 > 0
$$

R 为正且数值大，判为角点。用特征值看：`λ1,2 = 700 ± √(200²+300²) = 700 ± 360.56`，即 `λ1≈1060.56`、`λ2≈339.44`，两个方向梯度能量都大，确实是角点；若 R<0 且 |R| 大则是边缘。

② `w⁴=0.25⁴=0.00390625`，`1−w⁴=0.99609375`。由 `1−(1−w⁴)^N ≥ p`：

$$
N \ge \frac{\log(1-0.995)}{\log(0.99609375)} = \frac{\log(0.005)}{\log(0.99609375)} \approx \frac{-5.2983}{-0.003914} \approx 1353.7
$$

向上取整 N=1354 次。内点率只有 25% 时，需要上千次抽样；这再次说明先用比值检验、描述子筛选把外点压下去，再让 RANSAC 收尾，比单纯堆迭代次数更划算。

</details>

