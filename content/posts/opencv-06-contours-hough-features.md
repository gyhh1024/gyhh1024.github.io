---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 6
series_title: OpenCV
tags: [OpenCV, 图像处理, 计算机视觉]
title: OpenCV 06 · 轮廓特征、霍夫投票与角点/特征匹配
summary: 解析 Suzuki-Abe 轮廓层级树、格林公式面积与 Hu 矩、Douglas-Peucker 逼近，推导霍夫直线极坐标投票、Harris 结构张量响应与 ORB/RANSAC 特征匹配。
---

## 本章目标与前置知识

上一章的 Canny 与形态学产出 0/255 二值图：前景是“一片区域”，不是“一个对象”。本章沿三条路线前进：沿边界跟踪出有序点列（轮廓）并测量面积、质心、矩与形状描述子；用参数空间投票（霍夫）从断裂边缘里找直线/圆；用局部特征匹配（Harris/ORB/RANSAC）在两幅图间建立对应。

读完本章你应当能够：

- 解释 Suzuki-Abe 边界跟踪与 `hierarchy` 四元组，按需选择四种 `RETR_*` 检索模式。
- 用格林公式推导鞋带公式与多边形矩，手算矩形面积、质心与中心矩，并说明 Hu 矩的不变性来源与局限。
- 写出 Douglas-Peucker 的递归分割过程，理解 `eps` 与顶点数、分类结果的关系。
- 推导 `TM_CCOEFF_NORMED` 的去均值与归一化，手算相关系数，并用贪心 NMS 去重。
- 推导霍夫直线的法线式 $\rho = x\cos\theta + y\sin\theta$，在参数空间中手算投票与峰值。
- 推导 Harris 结构张量与响应 $R=\det M-k(\operatorname{tr} M)^2$，说明 ORB/BFMatcher 匹配流程与 RANSAC 迭代次数公式。

**前置知识**：第 05 章的 Canny 与形态学、第 03 章的齐次坐标与单应性、第 04 章的卷积与统计量概念；线性代数中的特征值、特征向量与最小二乘。

## 轮廓与层级树：Suzuki-Abe 边界跟踪

`cv2.findContours` 不是边缘检测器，而是**连通前景区域边界的跟踪器**：输入 8 位单通道二值图（非零即前景），输出若干条有序点列，每条沿一片前景区域的边界走一圈。因此 Canny 的 0/255 输出可以**直接**喂给它；Sobel 幅值图则必须先二值化，否则所有非零灰度像素都会被当前景，得到一大片无意义的连通域。

### Suzuki-Abe：光栅扫描 + 边界跟踪

OpenCV 的实现来自 Suzuki 与 Abe 1985 年的论文《Topological Structural Analysis of Digitized Binary Images by Border Following》。完整算法有不少细节（`NBD`、`LNBD`、扫描方向等），主干可概括为三步：

1. **光栅扫描**：从上到下、从左到右，关注两类起点——左侧为背景的前景像素（外边界起点）与右侧为背景的前景像素（孔边界起点）；已标号的像素跳过。
2. **沿边界跟踪**：从起点按 8 邻域顺序沿边界走一圈，给经过的像素打上边界编号 `NBD`，回到起点结束。
3. **建立父子关系**：利用扫描中记录的 `LNBD` 判断新边界被哪条已有边界包围，挂到父边界下形成嵌套树。

由此得到两个工程事实：轮廓的**返回顺序由扫描顺序决定**，不保证按面积排序，需自己 `sorted(contours, key=cv2.contourArea, reverse=True)`；外边界与孔边界都会被跟踪，所以 `hierarchy` 能表达“外框—孔—岛”的多层嵌套。

### `hierarchy` 四元组与检索模式

`hierarchy` 的形状是 `(1, N, 4)`、`int32`，每个轮廓对应四个整数：

$$
\text{hierarchy}[0][i] = [\text{next},\ \text{prev},\ \text{first\_child},\ \text{parent}]
$$

`next` / `prev` 是同层兄弟链（无则为 `-1`），`first_child` 是第一个子轮廓，`parent` 是父轮廓。注意索引：`hierarchy[0][i][3]` 才是第 $i$ 条轮廓的父轮廓，中间的 `0` 是 NumPy 的“层”维度。四种检索模式直接决定你能看到什么：

| 模式 | 返回内容 | 层级关系 | 典型用途 |
| --- | --- | --- | --- |
| `RETR_EXTERNAL` | 只返回最外层轮廓 | 只有同层 `next/prev`，父子均为 `-1` | 找物体外框，忽略内部孔洞 |
| `RETR_LIST` | 返回所有轮廓 | 不建树，`next/prev` 串成一条链，`parent/first_child=-1` | 找字符、孔内小目标 |
| `RETR_CCOMP` | 所有轮廓，压成两层 | 外边界在第 0 层，孔在第 1 层；孔内的岛回到第 0 层 | 需要区分外边界与内孔 |
| `RETR_TREE` | 所有轮廓，完整树 | 任意深度的父子关系 | 分析嵌套结构 |

`RETR_LIST` 的 `next/prev` 仍构成平铺链表，只有 `parent/first_child` 为 `-1`；白色边框内的字符位于边框的“孔”里，`RETR_EXTERNAL` 会把它们全部丢掉，应改用 `RETR_LIST` 或 `RETR_TREE` 再按层级过滤。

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

每条轮廓是 `(N, 1, 2)` 的 `int32` 数组，`cnt[:, 0, :]` 或 `cnt.reshape(-1, 2)` 得到 `(N, 2)` 的 `(x, y)` 点列。`CHAIN_APPROX_NONE` 保存边界上的每个像素，`CHAIN_APPROX_SIMPLE` 把水平/垂直/对角的连续段压成端点：轴对齐矩形在 `NONE` 下约 $2(w+h)-4$ 个点，在 `SIMPLE` 下只剩 4 个；圆则几乎压不掉，因为数字圆几乎每走一两步就转向。`findContours` 在 OpenCV 4.x 返回 `(contours, hierarchy)` 两个值，全黑图返回空 `tuple` 且 `hierarchy` 为 `None`，访问前必须判空。

## 面积、矩、Hu 矩与 Douglas-Peucker 逼近

### 格林公式与鞋带公式

多边形面积可以用鞋带公式计算：

$$
A = \frac{1}{2}\left|\sum_{i=0}^{N-1}\left(x_i y_{i+1} - x_{i+1} y_i\right)\right|, \qquad (x_N, y_N) = (x_0, y_0)
$$

下标必须环绕：最后一个点的下一个点是第 0 个点，漏掉环绕就会少算一条边。它的来源是格林公式：

$$
\iint_D\left(\frac{\partial Q}{\partial x} - \frac{\partial P}{\partial y}\right)dx\,dy = \oint_{\partial D}\left(P\,dx + Q\,dy\right)
$$

取 $P = -y,\ Q = x$，则 $\partial Q/\partial x - \partial P/\partial y = 2$，于是 $2A = \oint_{\partial D}(x\,dy - y\,dx)$，一条边 $(x_i,y_i)\to(x_{i+1},y_{i+1})$ 参数化后积分正好贡献 $x_i y_{i+1}-x_{i+1} y_i$。**为什么只给边界点就能算面积**：格林公式把区域内部的面积分变成了沿边界走一圈的线积分，面积信息完整编码在边界的绕行里。

**手算 4×3 矩形**：顶点 $(0,0)\to(4,0)\to(4,3)\to(0,3)$：

$$
\sum_i (x_i y_{i+1}-x_{i+1}y_i) = (0\cdot 0-4\cdot 0) + (4\cdot 3-4\cdot 0) + (4\cdot 3-0\cdot 3) + (0\cdot 0-0\cdot 3) = 24
$$

故 $A = 24/2 = 12$。`cv2.contourArea` 算的是多边形面积，不是“落在多边形内部的整数像素个数”：小目标、斜边、锯齿边界上两者可能差出几十个像素。`contourArea(cnt, oriented=True)` 返回带符号面积，符号反映绕行方向，但图像 $y$ 轴朝下，外轮廓与孔的方向本就不同，不要拿符号判断形状。

### 图像矩、中心矩与归一化

二维矩定义为：

$$
m_{pq} = \iint x^p y^q f(x,y)\,dx\,dy
$$

对图像，$f$ 是像素值，$m_{pq}=\sum\sum x^p y^q I(x,y)$；对轮廓，$f$ 是轮廓围成的多边形内部（内部为 1、外部为 0），OpenCV 用格林公式做多边形积分。`cv2.moments` 的两个入口语义完全不同：传轮廓时 `m00` 是多边形面积；传图像时 `m00` 是像素值之和（0/255 二值图是 $255\times$ 前景数，只有 `binaryImage=True` 才是前景计数）。质心由一阶矩给出：

$$
c_x = \frac{m_{10}}{m_{00}}, \qquad c_y = \frac{m_{01}}{m_{00}}
$$

对 4×3 矩形，$m_{00}=12$，多边形一阶矩的系数是 $1/6$：

$$
m_{10} = \frac{1}{6}\sum_i (x_i+x_{i+1})\,c_i = \frac{1}{6}\bigl[(0+4)\cdot 0 + (4+4)\cdot 12 + (4+0)\cdot 12 + (0+0)\cdot 0\bigr] = 24
$$

其中 $c_i = x_i y_{i+1}-x_{i+1}y_i$，同理 $m_{01}=18$，于是质心 $(2.0,\,1.5)$。把坐标平移到质心得到中心矩：

$$
\mu_{pq} = \iint (x-c_x)^p (y-c_y)^q f(x,y)\,dx\,dy
$$

对均匀矩形，解析结果为 $\mu_{20}=w^3h/12$、$\mu_{02}=wh^3/12$、$\mu_{11}=0$；代入 $w=4,h=3$ 得 $\mu_{20}=16$、$\mu_{02}=9$、$\mu_{11}=0$。再除以面积的适当幂次得到**归一化中心矩**，它对尺度变化不变：

$$
\nu_{pq} = \frac{\mu_{pq}}{\mu_{00}^{\,\gamma}}, \qquad \gamma = \frac{p+q}{2}+1
$$

### Hu 矩：旋转、尺度与平移不变

Hu 在 1962 年用二阶与三阶归一化中心矩构造了 7 个组合量：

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

它们由中心矩的旋转不变性组合而成，因而对平移、旋转、统一缩放不变；$H_7$ 在镜像下变号，可用于区分手性。**手算 20×20 正方形**：$\mu_{20}=\mu_{02}=20^4/12$，$m_{00}=400$，故 $\nu_{20}=\nu_{02}=1/12$、$\nu_{11}=0$，于是 $H_1 = 1/6 \approx 0.1667$，$H_2 = 0$；所有奇数阶中心矩均为 0，因此 $H_3=\dots=H_7=0$。正方形的 Hu 向量只有第一个分量非零。

实际比较时通常取对数 $\tilde{H}_i = \operatorname{sign}(H_i)\log_{10}|H_i|$（`cv2.HuMoments` 返回原始值，需自行取对数），否则高阶矩数量级极小、会被浮点误差淹没。`cv2.matchShapes(cnt1, cnt2, CONTOURS_MATCH_I1, 0)` 直接比较对数 Hu 矩，值越小越相似。Hu 矩在离散化后只是近似旋转不变，也不抗遮挡、噪声和透视：形状被切掉一角时，矩会整体漂移。

### Douglas-Peucker 多边形逼近

轮廓点太多，做形状分类前先简化。Douglas-Peucker（D-P）的目标是：用尽量少的点，让简化折线与原折线的最大垂直偏差不超过 `eps`。点到线段 $AB$ 的距离为：

$$
d(Q, AB) = \frac{\left|(B-A)\times(Q-A)\right|}{\left|B-A\right|}
$$

算法递归进行：连首尾 $AB$，找离 $AB$ 最远的点 $C$；若最大距离不超过 `eps`，丢弃中间所有点；否则保留 $C$，对 $A\cdots C$ 与 $C\cdots B$ 分别递归。**手算折线** $A(0,0), B(1,2), C(2,0), D(3,3), E(4,0)$：

- 先连 $A$-$E$（$y=0$），各点距离 $B:2,\ C:0,\ D:3$。取 $D$。
- `eps=1.0`：$3>1$ 保留 $D$；左段 $A$-$D$（$y=x$）上 $B$ 距 0.707、$C$ 距 1.414，保留 $C$；再分 $A$-$C$ 时 $B$ 距 2，保留 $B$。结果 5 点全留。
- `eps=2.0`：$3>2$ 保留 $D$；左段 $A$-$D$ 上两点距离都 $\le 2$，丢弃；结果 $A,D,E$ 三点。
- `eps=3.5`：$3\le 3.5$，中间点全丢；结果 $A,E$ 两点。

对闭合轮廓，首尾相连，`cv2.approxPolyDP(cnt, eps, True)` 的 `True` 表示闭合。`eps` 是**像素距离**，不是比例；常用取法 `eps = 0.02 * arcLength(cnt, True)`。半径 40 的正 24 边形周长约 250.9：`eps=5.02` 时只剩 8 个顶点，会被“5~8 顶点即圆形”的启发式判成 `round`；`eps=12.55` 时只剩 4 个顶点，被误判成四边形。**顶点数不是几何事实，而是 `eps` 的函数**；应组合圆度 $4\pi A/P^2$、外接矩形长宽比、凸包实心度（`area / convexHullArea`）与 Hu 矩一起判断。

## 模板匹配：CCOEFF_NORMED 归一化与 NMS

模板匹配回答：“场景里哪个窗口最像模板？”设场景 $I$ 为 $H\times W$，模板 $T$ 为 $h\times w$，滑窗只允许完整落在场景内，输出矩阵大小为：

$$
(H-h+1)\times(W-w+1)
$$

输出坐标 `(x, y)` 是匹配框的**左上角**，不是中心；若已知目标中心 $(c_x,c_y)$，左上角是 $(c_x-w/2,\ c_y-h/2)$。把窗口与模板按行优先展平成 $n=hw$ 维向量 $\mathbf{u},\mathbf{v}$，所有度量都变成向量运算。平方差 $R_{\text{SQDIFF}}=\lVert\mathbf{u}-\mathbf{v}\rVert^2$ 对整体亮度平移敏感；互相关 $R_{\text{CCORR}}=\langle\mathbf{u},\mathbf{v}\rangle$ 偏爱又亮又有纹理的区域；去均值相关系数先减去各自均值：

$$
\mathbf{u}' = \mathbf{u}-\mu_u\mathbf{1}, \qquad \mathbf{v}' = \mathbf{v}-\mu_v\mathbf{1}
$$

$$
R_{\text{CCOEFF}} = \langle\mathbf{u}',\mathbf{v}'\rangle = \langle\mathbf{u},\mathbf{v}\rangle - n\mu_u\mu_v
$$

归一化后就是 Pearson 相关系数：

$$
R_{\text{CCOEFF\_NORMED}} = \frac{\langle\mathbf{u}',\mathbf{v}'\rangle}{\lVert\mathbf{u}'\rVert\,\lVert\mathbf{v}'\rVert}
= \frac{\sum_k (u_k-\mu_u)(v_k-\mu_v)}{\sqrt{\sum_k (u_k-\mu_u)^2}\sqrt{\sum_k (v_k-\mu_v)^2}}
$$

由 Cauchy-Schwarz 不等式，它落在 $[-1,1]$，等于 1 表示起伏形状完全一致。对线性光照变化 $J = aI + b$（$a>0$）：均值变为 $\mu_J = a\mu_I+b$，中心化后 $J' = aI'$，分子分母的 $a$ 约去，分数**严格不变**；若 $a<0$（明暗反转），分数变号。这解释了它为何比 `TM_CCORR_NORMED` 更适合光照变化的场景：后者只除了模长、没有去均值，亮度整体平移仍会改变向量方向。

**手算**：模板 $T=[[1,2,3],[4,5,6],[7,8,9]]$，$n=9$，$\mu_T=5$，$T'=[[-4,-3,-2],[-1,0,1],[2,3,4]]$，$\sum T'^2=60$。

- 窗口 $W_1=2T+10$：$\mu=20$，$W_1'=2T'$，$\sum W_1'^2=240$，内积 $120$，$R = 120/\sqrt{240\times 60}=1.0$，验证 $aI+b$ 不变性。
- 窗口 $W_2=[[20,22,6],[26,28,6],[6,6,6]]$：$\mu=14$，$W_2'=[[6,8,-8],[12,14,-8],[-8,-8,-8]]$，内积 $-124$，$\sum W_2'^2=760$，$R = -124/\sqrt{760\times 60} \approx -0.581$，表示起伏方向相反。

如果窗口或模板是纯色，分母为 0，公式无定义；OpenCV 对这类退化输入可能返回 0、1 或异常值，应避免纯色模板。`matchTemplate` 输出 `float32`；`TM_SQDIFF` / `TM_SQDIFF_NORMED` 越**小**越像（取 `minMaxLoc` 的 `minLoc`），其余方法越**大**越像。模板必须与场景同通道且不大于场景；旋转、缩放、透视会让固定模板失效，此时要枚举角度/尺度或改用特征点。

### 多目标与贪心 NMS

同一目标常在相邻位置产生多个高分：峰值附近的相关曲面是“小山包”，阈值越低越明显。贪心 NMS 每次取当前最高分位置并记录，再把以它为中心的模板大小邻域（半宽 $w/2, h/2$）压成负值，重复到最高分低于阈值。抑制窗口太小会容忍重复框，太大可能吞掉相邻目标；阈值决定“哪些峰值得留”，NMS 决定“同一目标只留一个”，两者解决不同问题。

## 霍夫变换：极坐标投票与参数空间

直线用斜截式 $y=kx+b$ 做参数空间投票有三个麻烦：竖直线斜率无穷大无法表示；$k$、$b$ 取值范围无界；接近竖直的线在 $(k,b)$ 平面挤成一团，分辨率分配极不均匀。改用**法线式**：把一般式 $ax+by+c=0$ 除以 $\sqrt{a^2+b^2}$，令 $\theta$ 为法向量与 $x$ 轴夹角、$\rho$ 为原点到直线的有符号距离，得：

$$
\rho = x\cos\theta + y\sin\theta
$$

推导：原点在直线上的垂足为 $P_0=\rho(\cos\theta,\sin\theta)$，直线上任意点 $P$ 满足 $(P-P_0)\cdot(\cos\theta,\sin\theta)=0$，展开即得。$(\rho,\theta)$ 与 $(-\rho,\theta+\pi)$ 描述同一条直线，故约定 $\theta\in[0,\pi)$、$\rho$ 可取负；对 $W\times H$ 图像有 $|\rho|\le\sqrt{W^2+H^2}$。方向约定：$\theta=0$ 是竖直线 $x=\rho$，$\theta=90^\circ$ 是水平线 $y=\rho$，最易记反。

### 点 → 正弦曲线 → 共线点交于一点

固定图像点 $(x_0,y_0)$，过它的所有直线满足 $\rho(\theta)=x_0\cos\theta+y_0\sin\theta$，可写成 $\rho = R\cos(\theta-\varphi)$，其中 $R=\sqrt{x_0^2+y_0^2}$、$\varphi=\operatorname{atan2}(y_0,x_0)$：图像空间一个点变成参数空间一条正弦曲线。两个点 $(x_1,y_1)$、$(x_2,y_2)$ 的曲线交点满足两式相减：

$$
(x_1-x_2)\cos\theta + (y_1-y_2)\sin\theta = 0
$$

它恰好是“同时经过两点的直线”的法线方向。若 $P_1,P_2,P_3$ 共线于参数 $(\rho_0,\theta_0)$，则三条曲线都经过 $(\rho_0,\theta_0)$；反过来，交于同一点的三条曲线对应的直线经过三个点。把累加器写成计数函数：

$$
A(\rho,\theta) = \#\{i \mid |x_i\cos\theta + y_i\sin\theta - \rho| \le \Delta\rho/2\}
$$

峰值就是“落在该直线 $\Delta\rho$ 容差条带内的点数”。**手算**：取共线点 $A(0,0),B(1,1),C(2,2)$ 与不共线点 $D(3,0)$，对 $\theta\in\{0^\circ,30^\circ,45^\circ,60^\circ,90^\circ,120^\circ,135^\circ,150^\circ\}$ 计算 $\rho=x\cos\theta+y\sin\theta$：

| $\theta$ | $\rho(A)$ | $\rho(B)$ | $\rho(C)$ | $\rho(D)$ |
| --- | --- | --- | --- | --- |
| $0^\circ$ | 0.000 | 1.000 | 2.000 | 3.000 |
| $30^\circ$ | 0.000 | 1.366 | 2.732 | 2.598 |
| $45^\circ$ | 0.000 | 1.414 | 2.828 | 2.121 |
| $60^\circ$ | 0.000 | 1.366 | 2.732 | 1.500 |
| $90^\circ$ | 0.000 | 1.000 | 2.000 | 0.000 |
| $120^\circ$ | 0.000 | 0.366 | 0.732 | $-1.500$ |
| $135^\circ$ | 0.000 | 0.000 | 0.000 | $-2.121$ |
| $150^\circ$ | 0.000 | $-0.366$ | $-0.732$ | $-2.598$ |

$\theta=135^\circ$ 时 $A,B,C$ 的 $\rho$ 全为 0，同一格得 3 票，对应直线 $y=x$；$\theta=90^\circ$ 时 $A,D$ 的 $\rho$ 同为 0，得 2 票，对应水平线 $y=0$。若把 $\rho$ 四舍五入到整数格，$\theta=120^\circ$ 时 $A$ 与 $B$（0 与 0.366）会并到同一格，$\theta=150^\circ$ 时 $A$ 与 $B$（0 与 $-0.366$）也会并格，产生 2 票的**假峰**；这说明 $\Delta\rho$ 太粗会把不共线的点算成共线。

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

$\theta$ 的离散化会把长直线的票摊开。设真实法向角为 $\theta$，离散到 $\theta+\Delta\theta$，对直线上沿切向坐标为 $t$ 的点：

$$
\rho(\theta+\Delta\theta)-\rho(\theta) \approx \Delta\theta\cdot t, \qquad |\Delta\rho| \le D\cdot\Delta\theta
$$

$D$ 为图像对角线。$D=1000$、$\Delta\theta=1^\circ\approx 0.01745\ \text{rad}$ 时，$|\Delta\rho|\le 17.45$ 像素：长线两端的票可能散到十几个 $\rho$ 格，峰值被摊平。提高 $\theta$ 分辨率能让长线更集中，但累加器更大、投票更慢；普通文档用 `theta=np.pi/180` 通常够用。

OpenCV 提供两个直线接口：`HoughLines` 返回满足阈值的 $(\rho,\theta)$ 无限长直线；`HoughLinesP`（概率霍夫）随机采样边缘点、输出线段端点 `(x1,y1,x2,y2)`。OpenCV 4.x 的 `HoughLinesP` 返回形状是 `(N,1,4)`，5.x 改为 `(N,4)`，兼容写法先 `lines.reshape(-1, 4)`；参数务必用关键字，第 5 个位置参数落在 `lines` 出参上，写成位置参数时 `minLineLength` 根本不生效。`threshold` 是最小票数，`minLineLength` 过滤短线，`maxLineGap` 允许断点连接。圆检测把参数空间升到 $(a,b,r)$ 三维；利用边缘梯度方向，圆心被约束在梯度直线上，于是可用二维累加器实现 `HoughCircles`（`HOUGH_GRADIENT`），`param1` 是内部 Canny 高阈值、`param2` 是累加器阈值，`minRadius`/`maxRadius` 限定半径。

## 角点与特征匹配：Harris、ORB 与 RANSAC

### Harris 角点与结构张量

角点是“沿任何方向移动窗口，灰度都剧烈变化”的位置。对窗口内每个像素取梯度 $I_x,I_y$，定义**结构张量**（二阶矩矩阵）：

$$
M = \sum_{(x,y)\in W} w(x,y)
\begin{bmatrix} I_x^2 & I_xI_y \\ I_xI_y & I_y^2 \end{bmatrix}
$$

$M$ 是半正定对称矩阵，两个特征值 $\lambda_1\ge\lambda_2\ge 0$ 描述两个主方向上的“梯度能量”：平坦区 $\lambda_1\approx\lambda_2\approx 0$；边缘 $\lambda_1$ 大、$\lambda_2\approx 0$；角点 $\lambda_1\approx\lambda_2$ 都大。直接算特征值较慢，Harris 用行列式与迹构造响应：

$$
R = \det M - k\left(\operatorname{tr} M\right)^2 = \lambda_1\lambda_2 - k(\lambda_1+\lambda_2)^2, \qquad k\in[0.04,\,0.06]
$$

**手算四种情形**（取 $k=0.04$）：

- 平坦：$M=\begin{bmatrix}0&0\\0&0\end{bmatrix}$，$R=0$；
- 边缘：$M=\begin{bmatrix}1000&0\\0&0\end{bmatrix}$，$\det=0$、$\operatorname{tr}=1000$，$R=-40{,}000<0$；
- 角点：$M=\begin{bmatrix}1000&0\\0&1000\end{bmatrix}$，$\det=10^6$、$\operatorname{tr}=2000$，$R=10^6-0.04\times 4\times 10^6=840{,}000>0$；
- 倾斜角点：$M=\begin{bmatrix}1000&200\\200&600\end{bmatrix}$，$\det=560{,}000$、$\operatorname{tr}=1600$，$R=560{,}000-0.04\times 2{,}560{,}000=457{,}600>0$。

因此 $R>0$ 判角点、$R<0$ 判边缘、$|R|$ 很小判平坦。工程上取 `resp > 0.01 * resp.max()` 后做局部非极大值抑制；`cv2.cornerHarris(gray, blockSize, ksize, k)` 返回浮点响应图，`blockSize` 是求和窗口边长（奇数更对称，偶数会因锚点偏半格）。Shi-Tomasi 直接取 $\min(\lambda_1,\lambda_2)$ 作响应，`cv2.goodFeaturesToTrack` 在其上加了质量阈值与最小间距；亚像素定位用 `cv2.cornerSubPix`。

### ORB：FAST 角点 + 旋转 BRIEF

Harris 只给位置，要匹配两幅图还需要**描述子**。ORB（Oriented FAST and Rotated BRIEF）是 SIFT 的轻量替代，全部基于二进制运算：

1. **FAST 角点**：比较候选像素与圆周 16 个像素的亮度差，连续足够多个更亮/更暗即判角点；再用 Harris 响应排序保留前 $N$ 个并做 NMS。
2. **方向 + 旋转 BRIEF**：用灰度质心法给关键点定方向 $\theta=\operatorname{atan2}(m_{01},m_{10})$；在邻域按固定点对比较 $I(p_1)>I(p_2)$ 得 256 位二进制串，把采样点对按 $\theta$ 旋转后再比较即得旋转不变描述子。

ORB 描述子是 `uint8` 的 32 字节向量，匹配用汉明距离（`cv2.NORM_HAMMING`），比 SIFT 的欧氏距离快一个数量级。`cv2.ORB_create(nfeatures=1000)` 建检测器，`detectAndCompute` 一次拿到关键点与描述子；`cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)` 暴力匹配，`knnMatch(des1, des2, k=2)` 取最近与次近邻居。Lowe 比值检验：

$$
\frac{d_1}{d_2} < \tau \quad (\tau\approx 0.7\sim 0.8)
$$

即“最近邻明显优于次近邻”才视为可靠匹配；比值太大说明描述子区分度不足（如重复纹理）。`crossCheck=True` 是另一种策略：双向互为最近邻才保留，简单但不如比值检验灵活。

### RANSAC：在误匹配中估计单应性

比值检验后仍会有外点，手工挑 4 对点可能恰好挑到外点。RANSAC（随机抽样一致）反复随机抽 4 对点，用 DLT 估出 $H$，统计满足重投影误差阈值的**内点**数，保留内点最多的模型，最后用全部内点重估。若内点比例为 $w$、最小样本数 $s=4$，一次抽样全为内点的概率是 $w^s$，重复 $N$ 次至少成功一次的概率为：

$$
p = 1 - \left(1 - w^s\right)^N \quad\Longrightarrow\quad N = \frac{\log(1-p)}{\log(1-w^s)}
$$

**代入数字**（$s=4$、$p=0.99$）：

- $w=0.5$：$w^4=0.0625$，$N=\log(0.01)/\log(0.9375)\approx 71.4$，取 72 次；
- $w=0.3$：$w^4=0.0081$，$N\approx 566.2$，取 567 次；
- $w=0.2$：$w^4=0.0016$，$N\approx 2875.9$，取 2876 次。

内点比例从 50% 掉到 20%，迭代次数暴涨约 40 倍——所以要先净化匹配，再交给 RANSAC。`cv2.findHomography(src, dst, cv2.RANSAC, 3.0)` 返回 `(H, mask)`，`mask` 标记内点；已知是刚体/相似变换可用 `estimateAffinePartial2D` 减少自由度；内点重估后用 `cv2.perspectiveTransform` 批量投影点。

### 匹配、模板与投票如何选型

| 场景 | 首选方法 | 原因 |
| --- | --- | --- |
| 目标大小、角度、外观基本不变，只需定位 | 模板匹配 | 实现简单、可解释；对旋转/尺度敏感 |
| 目标被遮挡、边缘断裂，但形状是直线/圆 | 霍夫变换 | 投票对局部缺失鲁棒；参数空间计算量大 |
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

（读法：`RETR_TREE` 得到 3 条轮廓，#0 外边界面积为 $60\times 60=3600$，#2 岛为 $10\times 10=100$；`RETR_EXTERNAL` 只剩 #0。`hierarchy` 第三列是 `first_child`，第四列是 `parent`，与图 6-1 一致。）

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| `findContours` 返回的轮廓全是外围大框，字符丢失 | 白色边框里的字符藏在孔内，`RETR_EXTERNAL` 不返回孔内轮廓 | 改用 `RETR_LIST` 或 `RETR_TREE`，再按层级过滤 |
| `findContours` 返回 0 条，后续 `hierarchy[0]` 崩溃 | 二值图前景反了，或 `hierarchy` 为 `None` | 先 `THRESH_BINARY_INV`；访问前判空 |
| `contourArea` 与像素个数对不上 | 它算多边形面积，不是像素计数 | 要像素数用掩膜 `count_nonzero`，要面积用 `contourArea` |
| 传轮廓给 `moments` 后 `m00` 与预期差 255 倍 | 传图像时 `m00` 是像素值和；传轮廓才是面积 | 明确入口；图像入口加 `binaryImage=True` |
| `approxPolyDP` 把圆形压成四边形 | `eps` 过大；顶点数只是 `eps` 的函数 | 调小 `eps`（如 `0.01 * arcLength`），并组合圆度/凸包特征 |
| `matchTemplate` 在纯色区域得到满分 | `TM_CCOEFF_NORMED` 分母方差为 0，退化输入 | 换有纹理的模板；对结果加方差/纹理校验 |
| 同一目标检出多个框 | 峰值附近相关曲面平缓，阈值过低 | 加 NMS；提高阈值；NMS 抑制半径取模板半宽 |
| `HoughLinesP` 的 `minLineLength` 不生效 | 位置参数错位，第 5 个参数落在 `lines` 出参上 | 全部用关键字参数；4.x/5.x 返回值形状不同，先 `reshape(-1,4)` |
| `cornerHarris` 在方块四角检不出峰值 | `blockSize` 过小或阈值 `0.01*max` 过大；响应图未做 NMS | 用 `blockSize=3` 或更大；先看 `resp.max()`；加局部 NMS |
| `findHomography` 返回 `None` 或内点极少 | 匹配点少于 4、共线或几乎都是外点 | 检查 `good` 数量；先做比值检验；降低 `ransacReprojThreshold` 或增加迭代 |

> [!WARNING]
> 不要把“轮廓数”当成“目标数”：一个目标有孔就至少产生两条轮廓，多个目标接触会合并成一条，噪声与文字笔画也会贡献碎轮廓。工程上应先用形态学与面积/长宽比过滤，再讨论目标计数。

## 本章小结

- **轮廓**是连通前景区域的边界跟踪结果；Suzuki-Abe 用光栅扫描与 8 邻域跟踪建立外边界/孔边界，`hierarchy` 的四个整数编码 `next/prev/first_child/parent`；`RETR_EXTERNAL` 丢孔内目标，`RETR_LIST` 平铺，`RETR_TREE` 保留完整嵌套。
- **格林公式**把区域面积化为沿边界的线积分，得到鞋带公式；轮廓矩用多边形积分，图像矩用像素加权和；归一化中心矩对尺度不变，Hu 的 7 个组合量对平移、旋转、缩放近似不变，但怕遮挡与噪声。
- **Douglas-Peucker** 以最大垂直偏差 `eps` 递归分割，`eps` 是像素距离；圆被压成几个顶点是 `eps` 的必然结果，不能只靠顶点数分类。
- **模板匹配**：`TM_CCOEFF_NORMED` 是先减均值再余弦归一化，对 $aI+b$（$a>0$）不变；纯色窗口分母为零；多目标用 NMS 去重。
- **霍夫变换**把直线写成 $\rho=x\cos\theta+y\sin\theta$；图像点 → 正弦曲线，共线点 → 共同交点；$\Delta\rho$、$\Delta\theta$ 的离散化会造成假峰与峰值摊平。
- **Harris** 用结构张量特征值判角点，$R=\det M-k(\operatorname{tr}M)^2$；**ORB** 用 FAST + 旋转 BRIEF，汉明距离匹配后做比值检验；**RANSAC** 以 $N=\log(1-p)/\log(1-w^s)$ 控制迭代次数，内点比例越低迭代越爆炸。

**下一章承接**：轮廓、霍夫与特征匹配给出了几何与对应关系。下一章将把颜色分割、形态学、最大轮廓、轮廓层级与模板匹配按“先验逐级缩小假设空间”的方式串成完整流水线。

## 动手练习与思考题

1. **鞋带公式与矩手算**：三角形顶点为 $(0,0)$、$(6,0)$、$(0,4)$。求 `contourArea`；求质心 $(c_x,c_y)$；求中心矩 $\mu_{20}$、$\mu_{02}$、$\mu_{11}$。再说明为什么 `moments(img)` 与 `moments(cnt)` 的 `m00` 含义不同。

<details>
<summary>参考答案与解题思路</summary>

鞋带公式：顶点顺序 $(0,0)\to(6,0)\to(0,4)\to(0,0)$：

$$
\sum_i (x_i y_{i+1}-x_{i+1}y_i) = (0\cdot 0-6\cdot 0) + (6\cdot 4-0\cdot 0) + (0\cdot 0-0\cdot 4) = 24
$$

故 $A = 24/2 = 12$。质心公式 $c_i = x_i y_{i+1}-x_{i+1}y_i$ 得 $c=[0,24,0]$：

$$
m_{10} = \frac{1}{6}\bigl[(0+6)\cdot 0 + (6+0)\cdot 24 + (0+0)\cdot 0\bigr] = 24, \qquad
m_{01} = \frac{1}{6}\bigl[(0+0)\cdot 0 + (0+4)\cdot 24 + (4+0)\cdot 0\bigr] = 16
$$

所以 $c_x = 24/12 = 2$，$c_y = 16/12 = 4/3 \approx 1.333$。直角三角形的均匀分布中心正是 $(2, 4/3)$。

中心矩可由积分得到（$x$ 从 0 到 $6$，$y$ 从 0 到 $4(1-x/6)$）：该三角形关于 $x$ 的边缘分布是 $f_X(x) = 4(1-x/6)/12 = (1-x/6)/3$，均值 2、方差 $\mathrm{Var}(X) = 6^2/18 = 2$，故 $\mu_{20} = A\cdot 2 = 24$；同理 $\mathrm{Var}(Y) = 4^2/18 = 8/9$，$\mu_{02} = 12 \times 8/9 = 32/3 \approx 10.67$。$\mu_{11}$ 可由 $E[XY]=2$ 得到 $\mathrm{Cov}(X,Y)=2-2\cdot\frac{4}{3}=-\frac{2}{3}$，于是 $\mu_{11}=12\times(-\frac{2}{3})=-8$（负值表示长轴斜率为负，与三角形向右下收拢一致）。

`moments(cnt)` 中 `m00` 是多边形面积；`moments(img)` 中 `m00` 是像素值之和，0/255 二值图是 $255\times$ 前景像素数，只有传 `binaryImage=True` 时才是前景计数。要面积用轮廓入口，要像素数用 `count_nonzero` 或 `binaryImage=True`。

</details>

2. **模板匹配手算**：模板 $T=[[1,2],[3,4]]$，场景窗口 $W=[[10,20],[30,40]]$。求 `TM_SQDIFF`、`TM_CCORR`、`TM_CCOEFF_NORMED`；再把场景整体加 100，重新算三个量，说明哪个指标对亮度平移不变。

<details>
<summary>参考答案与解题思路</summary>

$n=4$，$\mu_T = 2.5$，$\mu_W = 25$，$T'=[[-1.5,-0.5],[0.5,1.5]]$，$W'=[[-15,-5],[5,15]]=10T'$。

- `TM_SQDIFF`：$(10-1)^2+(20-2)^2+(30-3)^2+(40-4)^2 = 81+324+729+1296 = 2430$。
- `TM_CCORR`：$10\cdot 1+20\cdot 2+30\cdot 3+40\cdot 4 = 10+40+90+160 = 300$。
- `TM_CCOEFF_NORMED`：$\sum T'^2 = 5$，$\sum W'^2 = 500$，$\sum W'T' = 22.5+2.5+2.5+22.5 = 50$，故 $R = 50/\sqrt{500\times 5} = 50/50 = 1.0$。这里 $W=10T$ 正是 $aI+b$（$a=10,b=0$）的特例，起伏形状完全一致。
- 对照 `TM_CCORR_NORMED`：$\sum T^2=30$、$\sum W^2=3000$，也为 $300/\sqrt{30\times 3000}=1.0$。

窗口整体加 100 后 $W_2 = [[110,120],[130,140]] = 10T+100$，$\mu=125$，中心化向量 $W_2' = 10T' = W'$ 不变。

- `TM_SQDIFF`：$(110-1)^2+(120-2)^2+(130-3)^2+(140-4)^2 = 11881+13924+16129+18496 = 60430$，大幅变化。
- `TM_CCORR`：$110+240+390+560 = 1300$，大幅变化。
- `TM_CCOEFF_NORMED`：中心化向量不变，仍为 1.0。
- `TM_CCORR_NORMED`：$\sum W_2^2=110^2+120^2+130^2+140^2=63000$，$1300/\sqrt{30\times 63000}\approx 0.9456$，已经偏离 1。

因此对**亮度平移** $I+b$，只有去均值的 `TM_CCOEFF_NORMED` 严格不变，`TM_CCORR_NORMED` 仍会变化；对**对比度缩放** $aI$（$a>0$，无平移），两者都能把 $a$ 约掉而不变；$a<0$ 时 CCOEFF_NORMED 变号，对应“明暗反转”。

</details>

3. **霍夫投票与离散化**：对点 $A(0,0)$、$B(2,0)$、$C(2,2)$、$D(0,2)$ 与 $E(1,0)$，$\theta\in\{0^\circ,45^\circ,90^\circ,135^\circ\}$，列出 $\rho$ 表并找出峰值；若把 $\rho$ 四舍五入到整数，$\theta=45^\circ$ 时哪些点会并格？并格会不会制造假峰？

<details>
<summary>参考答案与解题思路</summary>

$\rho = x\cos\theta+y\sin\theta$：

| $\theta$ | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| $0^\circ$ | 0 | 2 | 2 | 0 | 1 |
| $45^\circ$ | 0 | 1.414 | 2.828 | 1.414 | 0.707 |
| $90^\circ$ | 0 | 0 | 2 | 2 | 0 |
| $135^\circ$ | 0 | $-1.414$ | 0 | 1.414 | $-0.707$ |

精确值下的峰值：

- $\theta=90^\circ$：$A,B,E$ 的 $\rho$ 都是 0，得 **3 票**，对应真实直线 $y=0$；$C,D$ 在 $\rho=2$ 得 2 票（$y=2$）。
- $\theta=0^\circ$：$A,D$ 在 0（$x=0$）、$B,C$ 在 2（$x=2$），各 2 票；$E$ 在 $\rho=1$ 单票。
- $\theta=45^\circ$：$B,D$ 在 $1.414$ 各 1 票，恰好都在 $x+y=2$ 上；$C$ 在 $2.828$，$E$ 在 $0.707$，$A$ 在 0，都不共线。
- $\theta=135^\circ$：$A,C$ 在 0 得 2 票（$y=x$）；$D$ 在 $1.414$，$E$ 在 $-0.707$，$B$ 在 $-1.414$。

若把 $\rho$ 四舍五入到整数，$\theta=45^\circ$ 时 $E$ 的 $0.707$、$B$ 与 $D$ 的 $1.414$ 全部落到 $\rho=1$，该格收到 **3 票**。但 $B(2,0)$、$D(0,2)$ 满足 $x+y=2$，$E(1,0)$ 满足 $x+y=1$，三者并不共线：四舍五入把两条相距 $0.707$ 的平行线并成了一条，制造出与真实峰值并列的**假峰**。这说明 $\Delta\rho$ 不能明显大于“相邻候选直线的最小间距”；细网格（如 $\Delta\rho=0.5$）或对每个峰值做几何验证，是避免假峰的必要手段。

</details>

4. **Harris 与 RANSAC 定量**：① 已知 $M=\begin{bmatrix}900&300\\300&500\end{bmatrix}$，$k=0.05$，求 $R$ 并判断平坦/边缘/角点。② 若匹配内点率 $w=0.25$、最小样本 $s=4$、要求成功率 $p=0.995$，RANSAC 至少需要多少次迭代？

<details>
<summary>参考答案与解题思路</summary>

① $\det M = 900\times 500 - 300^2 = 450{,}000 - 90{,}000 = 360{,}000$；$\operatorname{tr} M = 1400$；$(\operatorname{tr}M)^2 = 1{,}960{,}000$。于是

$$
R = 360{,}000 - 0.05\times 1{,}960{,}000 = 360{,}000 - 98{,}000 = 262{,}000 > 0
$$

$R$ 为正且数值大，判为角点。用特征值看：$\lambda_{1,2} = 700 \pm \sqrt{200^2+300^2} = 700 \pm 360.56$，即 $\lambda_1\approx 1060.56$、$\lambda_2\approx 339.44$，两个方向梯度能量都大，确实是角点；若 $R<0$ 且 $|R|$ 大则是边缘。

② $w^4 = 0.25^4 = 0.00390625$，$1-w^4 = 0.99609375$。由 $1-(1-w^4)^N \ge p$：

$$
N \ge \frac{\log(1-0.995)}{\log(0.99609375)} = \frac{\log(0.005)}{\log(0.99609375)} \approx \frac{-5.2983}{-0.003914} \approx 1353.7
$$

向上取整 $N=1354$ 次。内点率只有 25% 时，需要上千次抽样；这再次说明先用比值检验、描述子筛选把外点压下去，再让 RANSAC 收尾，比单纯堆迭代次数更划算。

</details>
