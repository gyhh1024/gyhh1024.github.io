---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 5
series_title: OpenCV
tags: [OpenCV, 图像处理, 计算机视觉]
title: OpenCV 05 · 梯度边缘、Canny 四步与数学形态学
summary: 用 Canny 与形态学把图变干净：先高斯再 Canny、选对 ddepth 与阈值，再用腐蚀膨胀开闭修掩膜；附可运行脚本、调参经验、溢出与噪点排错，面试能答清四步流程和开闭区别。
---

## 本章目标与前置知识

上一章用滤波压制了高频噪声，但高频里不只有噪声，还有物体轮廓、文字笔画、划痕与裂纹。本章先沿一阶、二阶导数走到 Sobel、Scharr、Laplacian 与 LoG，再解剖 Canny 的四步流水线；随后转向二值掩膜的清理工具——数学形态学。两条主线共享同一思想：先用局部算子估计结构，再用几何约束（非极大值、连通性、集合包含）把像素级响应提升为形状级判断。

读完本章你应当能够：

- 按场景选对 `dx/dy`、`ksize` 与 `ddepth`，写出不会“少一半边”或溢出的 Sobel/Scharr 代码，并解释响应为什么是真实导数的 8 倍。
- 用 `GaussianBlur + Canny` 搭出能用的边缘流水线，按阈值量纲、L1/L2 与 NMS 行为调参，排查“满屏碎点”和“整幅全黑”。
- 用腐蚀、膨胀、开闭、顶帽黑帽清理掩膜，判断先开后闭还是先闭后开，并选对结构元尺寸。
- 能手算阶跃响应、3×3 Sobel 响应与一维滞后连通，用最小脚本核对每一步数值。
- 面试能讲清 Canny 四步、一阶导极大与二阶导过零的关系，以及开闭运算的对偶、幂等和不可交换。
- 知道 Taylor 误差阶、LoG 闭式与频率响应可以先跳过，需要解释“为什么”时再翻折叠块。

**前置知识**：第 04 章的卷积、高斯可分离与边界填充；第 01 章的 `uint8` 饱和算术与灰度公式；微积分中的偏导数与 Taylor 展开（会查公式即可）；集合的交、并、补与包含符号。

## 程序员视角：这章用在哪

文档扫描、发票识别、表格抽取、车牌定位、OCR 前处理、工业质检、监控告警、车载车道线——这些需求的第一步往往不是“训练模型”，而是把图变干净：找到纸边、定位字符区域、圈出缺陷、把粘连的掩膜切开。Canny 负责“哪里像边”，形态学负责“哪些边、哪些点该留下”；两者产出的 0/255 掩膜，是下一章轮廓、霍夫和模板匹配的直接输入。只学 API 不够，真正决定效果的是阈值量纲、核尺寸和算子顺序。

常见技术栈里都有它们的位置：Python 服务端用 `opencv-python` 或 `opencv-python-headless` 做预处理；C++ 侧在工业相机、机器人（ROS/ROS2）和嵌入式板卡上直接调 OpenCV；移动端用 Android/iOS 的 OpenCV SDK 或相机帧流；音视频管线由 FFmpeg 解码出帧，再交给 OpenCV 做边缘和掩膜。OCR（Tesseract、PaddleOCR）、二维码、缺陷检测和部分 YOLO 预处理脚本，也常依赖这些基础算子。面试问“会 OpenCV 吗”，高频落点就是 Canny 四步、Sobel 的方向约定、`CV_16S` 溢出、开闭运算顺序和掩膜噪点清理。

学习策略上可以先抓“用在哪、怎么写、怎么排错”：Taylor 展开、LoG 闭式、频率响应和集合对偶证明，先记结论与手算结果，调参卡住或面试追问“为什么”时再点开折叠块。**不做算法工程师，学这些数学依然有用**：图形里判断旋转、缩放后的边缘方向，性能分析里理解二阶导为什么更吃噪声，文档与车牌项目里做阈值量纲和误差分析，都直接用到导数与尺度直觉；但不需要背推导过程。

要点：

- **OCR/文档**：Canny 找纸边、形态学连断边，再交给四边形拟合；纸边断一截，后面全歪。
- **工业质检**：顶帽提亮缺陷、黑帽提暗缺口；核尺寸要大于缺陷、小于目标。
- **移动端/嵌入式**：先缩分辨率再 Canny，形态学核尽量小；算子耗时和内存都是硬约束。
- **排错优先**：先看 `dtype`、`min/max`、边缘占比和连通域数，再改参数，不要盲调 Canny 的两个数。
- **可以先跳过**：Taylor 误差阶、LoG 闭式、频率响应、对偶证明；先记住 API 契约和手算例子。

## 从连续导数到离散差分：Taylor 误差阶与手算

把图像看成定义在整数格点上的函数 `I(x, y)`。边缘是亮度发生显著变化的位置，“变化快慢”的自然度量是导数。连续情形下，梯度方向和幅值定义为：

$$
\nabla I = \left(\frac{\partial I}{\partial x},\, \frac{\partial I}{\partial y}\right), \qquad
\lVert \nabla I \rVert = \sqrt{I_x^2 + I_y^2}, \qquad
\theta = \operatorname{atan2}(I_y, I_x)
$$

梯度垂直于边缘、指向亮度增加最快的方向。图像 y 轴朝下，所以方向角 +90° 表示“向下”，这一点在后面 NMS 的扇区表和边缘方向判断里会反复用到。现实边缘有阶跃、斜坡、屋顶、脊线等形态，工程上把“检得出、定位准、足够细、连得起来”列为四个互相拉扯的指标，每种算子都在四项之间做取舍。

### 三种差分与 Taylor 误差阶

图像是离散采样的，不能真的让采样间距趋于 0。取像素间距 h=1，最直接的一阶近似是前向差分、后向差分与中心差分。先记结论：前向/后向是一阶精度 `O(h)`，中心差分是二阶精度 `O(h²)`，二阶差分 `I(x+1)-2I(x)+I(x-1)` 给出零交叉。它们各自近似了什么、误差为什么是这个阶数，完整 Taylor 展开放在折叠块里，面试前扫一眼即可，不必手推。

<details>
<summary>数学推导（可选看）：Taylor 展开如何给出三层差分的误差阶</summary>

**三种差分。** 图像是离散采样的，不能真的取 h 趋于 0。取像素间距 h=1，最直接的做法是：

$$
D^+ I(x) = I(x+1)-I(x), \qquad
D^- I(x) = I(x)-I(x-1), \qquad
D I(x) = \frac{I(x+1)-I(x-1)}{2}
$$

**Taylor 展开。** 对光滑函数在 x 处展开：

$$
\begin{aligned}
f(x+h) &= f(x) + h f'(x) + \frac{h^2}{2} f''(x) + \frac{h^3}{6} f'''(x) + O(h^4) \\
f(x-h) &= f(x) - h f'(x) + \frac{h^2}{2} f''(x) - \frac{h^3}{6} f'''(x) + O(h^4)
\end{aligned}
$$

前向差分用第一式减 f(x) 再除以 h：

$$
\frac{f(x+h)-f(x)}{h} = f'(x) + \frac{h}{2} f''(x) + O(h^2)
$$

主误差项正比于 h，所以前向与后向差分都只有一阶精度 `O(h)`；前向误差为 +h f''/2、后向误差为 -h f''/2，符号相反，在边缘两侧会把峰位推向不同侧。

**中心差分。** 把两式相减，偶次项全部抵消：

$$
\frac{f(x+h)-f(x-h)}{2h} = f'(x) + \frac{h^2}{6} f'''(x) + O(h^4)
$$

误差降到 `O(h^2)`，代价是要访问左右两个邻居。Sobel 核中央那一行 `[-1, 0, 1]` 正是这个中心差分的未归一化形式。

**二阶差分。** 把两式相加，得到二阶导数：

$$
\frac{f(x+h)-2f(x)+f(x-h)}{h^2} = f''(x) + \frac{h^2}{12} f^{(4)}(x) + O(h^4)
$$

取 h=1，就是离散二阶差分 `D²I(x) = I(x+1)-2I(x)+I(x-1)`，也是 Laplacian 的原始组件。

**零交叉定位。** 对 10→80 的阶跃，二阶差分在 x=2 为 +70、在 x=3 为 -70，符号由正变负；线性插值零点：

$$
x_0 = 2 + \frac{70}{70 + 70} = 2.5
$$

正好落在真实边界上。一阶导的局部极大值与二阶导的过零点，在理想阶跃上找的是同一批位置。

**梯度为什么垂直于边缘。** 把边缘看成等值线，沿边缘切线方向灰度不变，即方向导数为零；梯度与切线垂直，所以沿法线方向。图像 y 轴朝下，正角在屏幕上是顺时针，方向角 +90° 表示“向下”。

</details>

**手算一条 10→80 的阶跃。** 设一行灰度在 x=2 与 x=3 之间从 10 跳到 80：

| x | 0 | 1 | 2 | 3 | 4 | 5 |
| --- | --- | --- | --- | --- | --- | --- |
| `I(x)` | 10 | 10 | 10 | 80 | 80 | 80 |
| 前向差分 | 0 | 0 | **70** | 0 | 0 | — |
| 中心差分 | — | 0 | **35** | **35** | 0 | — |
| 二阶差分 | — | 0 | **70** | **−70** | 0 | — |

三点观察：

1. 前向差分把峰放在 x=2，后向差分放在 x=3，真实边界在 2.5，两者都偏向一侧。
2. 中心差分把响应平均分摊到相邻两格，出现两个相等的 35；这是边界落在半整数位置加对称差分的必然结果，NMS 必须用“一侧严格大于、另一侧大于等于”只留一个。
3. 二阶差分在 x=2 为 +70、x=3 为 −70，符号由正变负；线性插值零点在 2.5，正好落在真实边界上。一阶导的局部极大与二阶导的过零点，在理想阶跃上找的是同一批位置。

实际代码里通常直接拿两个方向的 Sobel，再用 `arctan2` 求方向。下面这段脚本可以在任意灰度图上跑，用来确认方向约定和响应的正负：

```python
import cv2
import numpy as np

gray = cv2.imread("sample.jpg", cv2.IMREAD_GRAYSCALE)
if gray is None:
    raise SystemExit("读图失败：检查路径、扩展名，或是否装了 opencv-python")

gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)   # 对 x 求导：响应竖直边缘
gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)   # 对 y 求导：响应水平边缘
mag = np.sqrt(gx**2 + gy**2)                       # 浮点幅值，别用 uint8 硬存
angle = np.degrees(np.arctan2(gy, gx))             # 图像坐标：+90° 朝下
print("gx min/max:", round(float(gx.min()), 1), round(float(gx.max()), 1))
print("mag max:", round(float(mag.max()), 1))
print("angle min/max:", round(float(angle.min()), 1), round(float(angle.max()), 1))
```

输出随图片变化，正常应看到 gx 有正有负、angle 落在 `[-180, 180]`。如果 gx 全是 0，或范围只有 0 到 255，先查 `ddepth`，再看输入是不是被转成了三通道。

## Sobel/Scharr：可分离核、手算与 CV_16S 溢出

裸的中心差分对噪声极其敏感：若各像素噪声独立同分布、方差为 σ²，未归一化差分 `I(x+1)-I(x-1)` 的方差是 2σ²，即使除以 2 仍为 0.5σ²。Sobel 的思路是：在**垂直于求导方向**的那一维先做一次 `[1, 2, 1]` 平滑，再做差分。把两个一维向量写成外积：

$$
G_x = \begin{bmatrix}1\\2\\1\end{bmatrix}\begin{bmatrix}-1&0&1\end{bmatrix}
= \begin{bmatrix}-1&0&1\\-2&0&2\\-1&0&1\end{bmatrix}, \qquad
G_y = \begin{bmatrix}-1\\0\\1\end{bmatrix}\begin{bmatrix}1&2&1\end{bmatrix}
= \begin{bmatrix}-1&-2&-1\\0&0&0\\1&2&1\end{bmatrix}
$$

注意 `Gx` 在 x 方向差分、在 y 方向平滑；`Gy` 则相反。两个核的系数和都是 0，所以常数区域的响应严格为零；`Gx` 正系数之和为 1+2+1=4，负系数之和为 −4。

**手算一条竖直硬边缘。** 取 3×3 窗口，左两列全 0、右一列全 255。`Gx` 的三行分别贡献 255、510、255，合计 1020；`Gy` 上下权重抵消为 0。反过来，水平硬边缘会让 `Gy=1020`、`Gx=0`。因此：`dx=1, dy=0` 响应**竖直边缘**（灰度沿 x 变化）；`dx=0, dy=1` 响应**水平边缘**。这两个方向约定最常被记反。

### 归一化、噪声与 Scharr

Sobel 核没有除以 8。若想把响应解释成“每像素灰度变化量”，应除以 8；OpenCV 默认**不做**这个除法，所以数值天然是真实导数的 8 倍：0→255 阶跃的 `1020/8 = 127.5`，约等于跨越两格的平均斜率 255/2。写阈值、做物理量换算时务必记住这一点。归一化、噪声方差和 Scharr 的完整推导放在折叠块里。

<details>
<summary>数学推导（可选看）：Sobel 为什么是 8 倍、Scharr 为什么角度更准</summary>

**归一化。** 若想把响应解释成“每像素灰度变化量”，应取：

$$
\frac{G_x}{8} = \left(\frac{1}{4}\begin{bmatrix}1\\2\\1\end{bmatrix}\right)\left(\frac{1}{2}\begin{bmatrix}-1&0&1\end{bmatrix}\right)
$$

前一项是归一化平滑，后一项是归一化中心差分。对 0→255 阶跃，1020/8 = 127.5，约等于跨越两格的平均斜率 255/2。OpenCV 默认不做这个除法。

**噪声方差。** 在同一导数尺度下比较噪声：归一化中心差分 `[-1,0,1]/2` 的方差为 0.5σ²；归一化 Sobel 的方差为：

$$
\left(\frac{1^2+2^2+1^2}{16}\right)\left(\frac{1^2+0^2+1^2}{4}\right)\sigma^2
= \frac{6}{16}\cdot\frac{2}{4}\sigma^2 = 0.1875\sigma^2
$$

约为前者的 37.5%。收益来自垂直方向的 `[1,2,1]` 平滑，代价是边缘在垂直方向被略微抹宽、定位精度下降。

**Scharr。** 它把平滑向量换成 `[3, 10, 3]`，差分仍为 `[-1, 0, 1]`：

$$
G_x^{\text{Scharr}} = \begin{bmatrix}3\\10\\3\end{bmatrix}\begin{bmatrix}-1&0&1\end{bmatrix}
= \begin{bmatrix}-3&0&3\\-10&0&10\\-3&0&3\end{bmatrix}
$$

平滑向量之和为 16，单方向峰值 255×16 = 4080，约为 3×3 Sobel 的 4 倍。Scharr 只支持 3×3，但旋转对称性与角度误差更好，适合方向精度敏感的任务。

</details>

实际使用只需记住三件事：

- OpenCV 的 `Sobel`/`Scharr` 响应未归一化，3×3 Sobel 的峰值量级约 1020（8 位输入），不是 0~255。
- `Scharr` 把平滑向量换成 `[3, 10, 3]`，差分仍是 `[-1, 0, 1]`；单方向峰值 255×16=4080，约为 3×3 Sobel 的 4 倍，但旋转对称性和角度精度更好，只支持 3×3。
- 要比较不同 `ksize` 的梯度强度，先统一除以各自的系数和，或直接用浮点做归一化，否则阈值不可迁移。

### `ddepth` 与 `CV_16S` 溢出坑

Sobel/Scharr 的有符号响应必须用能装下负值的深度接收：`ddepth=-1` 保持 `uint8`，负梯度被饱和成 0，图会“少一半边”却不报错；`CV_16S` 用 16 位有符号整数；`CV_32F`/`CV_64F` 用浮点。问题在于：**核越大，单方向峰值越高**，而 `int16` 只有 `[-32768, 32767]`：

| `ksize` | 平滑向量 | 差分向量 | 单方向峰值（8 位输入） | `int16` 是否装得下 |
| --- | --- | --- | --- | --- |
| 3 | `[1, 2, 1]` | `[-1, 0, 1]` | 255×4×1 = 1,020 | 是 |
| 5 | `[1, 4, 6, 4, 1]` | `[-1, -2, 0, 2, 1]` | 255×16×3 = 12,240 | 是 |
| 7 | `[1, 6, 15, 20, 15, 6, 1]` | `[-1, -4, -5, 0, 5, 4, 1]` | 255×64×10 = 163,200 | **否** |

`ksize=7` 的平滑系数之和为 64、差分正系数之和为 10，理论峰值 163,200，约是 `int16` 上限 32,767 的 5 倍；若用 L1 把两个方向相加还要翻倍。OpenCV 不检查这个范围，也不抛异常：写回 `CV_16S` 时结果会溢出（截断、饱和或按补码回绕，取决于分派路径），都不再等于真实梯度，强边可能突然变负或变成莫名的小正数。

工程规则可以写死：**8 位输入的 3×3、5×5 Sobel 只做展示时 `CV_16S` 够用；只要 `ksize=7`、用 `scale` 放大、或后续要平方/开方/累加，统一改 `CV_32F` 或 `CV_64F`。** 另一个误用是把 `CV_16S` 的 `Gx`、`Gy` 直接平方和：`1020²` 在 `int16` 里同样溢出。显示用 `cv2.convertScaleAbs`，它先取绝对值再饱和到 0~255，会丢掉符号与强弱层次。

```python
import cv2
import numpy as np

# 1) 3×3 竖直阶跃：手算与 cv2 对照
step = np.zeros((3, 3), np.uint8)
step[:, 2] = 255
gx_16s = cv2.Sobel(step, cv2.CV_16S, 1, 0, ksize=3)
gx_32f = cv2.Sobel(step, cv2.CV_32F, 1, 0, ksize=3)
print("3x3 gx int16/float:", gx_16s[1, 1], gx_32f[1, 1])   # 1020 / 1020.0

# 2) 7×7：理论峰值 163200，int16 装不下
big = np.zeros((9, 9), np.uint8)
big[:, 4:] = 255
bad = cv2.Sobel(big, cv2.CV_16S, 1, 0, ksize=7)
good = cv2.Sobel(big, cv2.CV_32F, 1, 0, ksize=7)
peak = 255 * 64 * 10
print("7x7 peak:", peak, "int16 max:", np.iinfo(np.int16).max)
print("7x7 int16 equals theory?", int(bad[4, 4]) == peak, "| float:", good[4, 4])
```

预期输出：

```text
3x3 gx int16/float: 1020 1020.0
7x7 peak: 163200 int16 max: 32767
7x7 int16 equals theory? False | float: 163200.0
```

这里不打印 `int16` 溢出后的具体数值，因为不同构建下可能是截断、饱和或回绕；关键是它不等于理论峰值，而且不会报错。

## Laplacian、二阶导与 LoG

把 x 与 y 两个方向的二阶差分相加，得到 Laplacian：

$$
\nabla^2 I(x,y) \approx I(x+1,y)+I(x-1,y)+I(x,y+1)+I(x,y-1)-4I(x,y),
\qquad
K_4 = \begin{bmatrix}0&1&0\\1&-4&1\\0&1&0\end{bmatrix},
\qquad
K_8 = \begin{bmatrix}1&1&1\\1&-8&1\\1&1&1\end{bmatrix}
$$

对应的四点核与八邻域核分别是 `K4`、`K8`，系数和都为 0，常数区域响应为零。对上一节的阶跃，二阶差分为 `[0, 70, -70, 0]`，在 x=2 与 x=3 之间发生符号变化；线性插值得到的零点 2.5 就是边缘位置。于是有“一阶导的局部极大值对应二阶导的过零点（由正变负）”。严格说，二阶导为零只是一阶导的驻点，要成为极大值还需二阶导由正变负，所以“过零点”比“等于零”更准确。Canny 用一阶导的脊线，Marr-Hildreth 用二阶导的零交叉，在理想阶跃上找的是同一批位置。

### 噪声放大与 LoG

二阶导对高频更敏感：裸 Laplacian 会把噪点放得更大。解决办法是先平滑再求二阶导：

$$
\operatorname{LoG}(I) = \nabla^2 (G_\sigma * I) = (\nabla^2 G_\sigma) * I
$$

高斯的 Laplacian 形似“墨西哥草帽”：中心为负、外围一圈为正，零交叉半径约为 √2σ（σ=1.4 时约 1.98 像素）。这就是 LoG 核，Marr-Hildreth 边缘检测器即“LoG + 零交叉”。σ 控制检测尺度：小 σ 抓细节但噪点多，大 σ 只保留大尺度边缘且定位变粗。频率响应、闭式和零交叉推导放在折叠块里；日常记住“先平滑、再二阶导、σ 管尺度”即可。

<details>
<summary>数学推导（可选看）：Laplacian 的频率响应、LoG 闭式与零交叉半径</summary>

**频率响应。** 把一维二阶差分写成频率响应。对复指数信号：

$$
H_2(\omega) = e^{j\omega} - 2 + e^{-j\omega} = 2\cos\omega - 2 = -4\sin^2\!\left(\frac{\omega}{2}\right)
$$

在 Nyquist 频率 ω=π 处 |H₂|=4；一阶中心差分 H₁(ω)=2j sinω 在 ω=π 处只有 |H₁|=2。二阶导在高频端的增益是一阶导的两倍，而噪声恰恰集中高频，所以裸 Laplacian 会把噪点放得更大。

**LoG 闭式。** 先平滑再求二阶导：

$$
\operatorname{LoG}(I) = \nabla^2 (G_\sigma * I) = (\nabla^2 G_\sigma) * I
$$

连续高斯 `G_σ(x,y) = exp(-(x²+y²)/(2σ²)) / (2πσ²)` 的 Laplacian 有闭式：

$$
\nabla^2 G_\sigma(x,y) = -\frac{1}{\pi\sigma^4}\left(1-\frac{x^2+y^2}{2\sigma^2}\right)\exp\!\left(-\frac{x^2+y^2}{2\sigma^2}\right)
$$

它形似“墨西哥草帽”：中心为负、外围一圈为正。令括号为零，得零交叉半径 r=√2σ（σ=1.4 时约 1.98 像素）。

**尺度选择。** σ 小则抓细节但噪点多；σ 大则只保留大尺度边缘，定位变粗。Marr-Hildreth 边缘检测器就是“LoG + 零交叉”，而 Canny 走一阶导脊线路线。

</details>

OpenCV 的 `cv2.Laplacian(src, ddepth, ksize=1)` 有两个容易误解的点：其一，`ksize=1` 使用上面的四点核，而 `ksize=3` 走的是另一条离散化路径，核为 `[[2, 0, 2], [0, -8, 0], [2, 0, 2]]`，不是把 `K4` 简单放大；其二，它不直接给出方向，也不做零交叉细化，输出是带符号的标量响应。零交叉带通常有 1~2 像素宽，工程上若需要单像素边缘，仍应回到 Canny 或做非极大值细化。

下面用带噪阶跃验证“先平滑再求二阶导”是否真的压住平坦区噪声：

```python
import cv2
import numpy as np

rng = np.random.default_rng(0)
img = np.zeros((120, 120), np.uint8)
img[:, 60:] = 220
noisy = np.clip(img.astype(np.float32) + rng.normal(0, 18, img.shape), 0, 255).astype(np.uint8)

raw = cv2.Laplacian(noisy, cv2.CV_32F, ksize=3)
log = cv2.Laplacian(cv2.GaussianBlur(noisy, (0, 0), 1.4), cv2.CV_32F, ksize=3)

# 距离阶跃足够远的平坦区，理想情况下只剩噪声响应
roi = (slice(10, 50), slice(10, 50))
raw_std, log_std = float(raw[roi].std()), float(log[roi].std())
print("flat-region std raw/log:", round(raw_std, 2), round(log_std, 2))
print("blur+lap smaller?", log_std < raw_std)
```

预期输出是第二行 `True`，且前一个标准差明显大于后一个；具体数字随平台和随机种子细节略有浮动。如果两者差不多，检查高斯是否真的生效、`ksize` 是否一致。

## Canny 四步流水线

Canny 在 1986 年提出三个准则：**低错误率**（真边不漏、假边不报）、**高定位精度**（检出位置贴近真实边界）、**单响应**（一条边只产生一个响应）。经典实现分四步，如图 5-1 所示。

```svg
<!-- caption: 图 5-1：Canny 四步流水线——高斯平滑、Sobel 梯度、四方向非极大值抑制、双阈值滞后连通 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-c5" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">Canny 四步：平滑 → 梯度 → NMS 细化 → 双阈值滞后连通</text>

  <!-- ① 高斯 -->
  <rect x="18" y="42" width="178" height="252" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="107" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">① 高斯平滑</text>
  <line x1="38" y1="150" x2="176" y2="150" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="38" y1="150" x2="38" y2="82" stroke="var(--svg-muted)" stroke-width="1"/>
  <polyline points="40,142 70,142 70,102 100,102 100,140 130,140 130,100 160,100 172,100" fill="none" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <path d="M38,142 C70,142 82,140 92,124 C100,110 106,100 124,100 L174,100" fill="none" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <text x="44" y="94" font-size="10" fill="var(--svg-rose)">含噪阶跃</text>
  <text x="118" y="94" font-size="10" font-weight="600" fill="var(--svg-accent)">平滑后</text>
  <text x="107" y="172" text-anchor="middle" font-size="10" fill="var(--svg-ink)">G_σ * I，σ 控制平滑尺度</text>
  <text x="107" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">核宽 k ≈ 6σ + 1（σ=1.4 → k=5）</text>
  <text x="107" y="214" text-anchor="middle" font-size="10" fill="var(--svg-ink)">先压噪声，再求导</text>
  <rect x="34" y="232" width="146" height="44" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="107" y="250" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">cv2.Canny 不含这一步</text>
  <text x="107" y="266" text-anchor="middle" font-size="10" fill="var(--svg-ink)">需自己先 GaussianBlur</text>

  <line x1="198" y1="160" x2="206" y2="160" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-c5)"/>

  <!-- ② Sobel -->
  <rect x="210" y="42" width="178" height="252" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="299" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">② Sobel 梯度</text>
  <text x="299" y="88" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Gx、Gy 分别响应两个方向</text>
  <text x="299" y="108" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">|G| = √(Gx² + Gy²)</text>
  <text x="299" y="128" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">θ = atan2(Gy, Gx)</text>
  <!-- 斜边与法向 -->
  <line x1="238" y1="208" x2="300" y2="160" stroke="var(--svg-ink)" stroke-width="2.4"/>
  <text x="230" y="220" font-size="10" fill="var(--svg-muted)">边缘</text>
  <line x1="270" y1="184" x2="302" y2="207" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#arr-c5)"/>
  <text x="305" y="203" font-size="10" font-weight="600" fill="var(--svg-teal)">∇I</text>
  <text x="299" y="238" text-anchor="middle" font-size="10" fill="var(--svg-ink)">梯度垂直于边缘（法向）</text>
  <text x="299" y="258" text-anchor="middle" font-size="10" fill="var(--svg-muted)">L1 默认：|Gx| + |Gy|</text>
  <text x="299" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">L2：sqrt(Gx² + Gy²)</text>

  <line x1="390" y1="160" x2="398" y2="160" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-c5)"/>

  <!-- ③ NMS -->
  <rect x="402" y="42" width="178" height="252" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="491" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">③ NMS 非极大值抑制</text>
  <text x="491" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">沿梯度方向比较两侧</text>
  <text x="491" y="104" text-anchor="middle" font-size="10" fill="var(--svg-ink)">θ 量化到 0° / 45° / 90° / 135°</text>
  <text x="491" y="122" text-anchor="middle" font-size="10" fill="var(--svg-ink)">两侧幅值做线性插值</text>
  <text x="491" y="140" text-anchor="middle" font-size="10" fill="var(--svg-ink)">保留局部极大，其余置 0</text>
  <!-- 3x3 邻域 -->
  <g>
    <rect x="455" y="164" width="18" height="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="473" y="164" width="18" height="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="491" y="164" width="18" height="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="455" y="182" width="18" height="18" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <rect x="473" y="182" width="18" height="18" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <rect x="491" y="182" width="18" height="18" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <rect x="455" y="200" width="18" height="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="473" y="200" width="18" height="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="491" y="200" width="18" height="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  </g>
  <text x="482" y="196" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">p</text>
  <line x1="455" y1="191" x2="440" y2="191" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-c5)"/>
  <line x1="509" y1="191" x2="524" y2="191" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-c5)"/>
  <text x="434" y="184" text-anchor="middle" font-size="10" fill="var(--svg-amber)">M₋</text>
  <text x="529" y="184" text-anchor="middle" font-size="10" fill="var(--svg-amber)">M₊</text>
  <text x="491" y="238" text-anchor="middle" font-size="10" fill="var(--svg-ink)">若 M(p) 大于两侧插值则保留</text>
  <text x="491" y="256" text-anchor="middle" font-size="10" fill="var(--svg-muted)">边缘细化到约 1 像素</text>
  <text x="491" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">OpenCV 4.x 用四扇区离散比较</text>

  <line x1="582" y1="160" x2="590" y2="160" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-c5)"/>

  <!-- ④ Hysteresis -->
  <rect x="594" y="42" width="188" height="252" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="688" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">④ 双阈值 + 滞后连通</text>
  <text x="688" y="88" text-anchor="middle" font-size="10" fill="var(--svg-ink)">强边：|G| 大于 high → 种子</text>
  <text x="688" y="106" text-anchor="middle" font-size="10" fill="var(--svg-ink)">弱边：位于 low 与 high 之间</text>
  <text x="688" y="124" text-anchor="middle" font-size="10" fill="var(--svg-ink)">丢弃：不大于 low</text>
  <!-- 链 -->
  <line x1="618" y1="164" x2="762" y2="164" stroke="var(--svg-border)" stroke-width="1.6"/>
  <circle cx="618" cy="164" r="11" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="618" y="168" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">170</text>
  <circle cx="650" cy="164" r="11" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="650" y="168" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">100</text>
  <circle cx="682" cy="164" r="11" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="682" y="168" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">60</text>
  <circle cx="714" cy="164" r="11" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="714" y="168" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">110</text>
  <circle cx="746" cy="164" r="11" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="746" y="168" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">60</text>
  <text x="688" y="196" text-anchor="middle" font-size="10" fill="var(--svg-ink)">高阈值 140，低阈值 90</text>
  <text x="688" y="216" text-anchor="middle" font-size="10" fill="var(--svg-green)">170 与 100 连通 → 保留</text>
  <text x="688" y="234" text-anchor="middle" font-size="10" fill="var(--svg-rose)">110 被 60 隔断 → 丢弃</text>
  <text x="688" y="258" text-anchor="middle" font-size="10" fill="var(--svg-ink)">从强边出发做 8 邻域扩展</text>
  <text x="688" y="276" text-anchor="middle" font-size="10" fill="var(--svg-muted)">high : low 常取 2:1 ~ 3:1</text>

  <!-- 底部说明 -->
  <rect x="18" y="306" width="764" height="40" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="400" y="324" text-anchor="middle" font-size="11" fill="var(--svg-ink)">阈值是梯度幅值：3×3 Sobel 单方向上限 1020，L1 合成上限 2040；不是 0~255 的灰度阈值</text>
  <text x="400" y="339" text-anchor="middle" font-size="10" fill="var(--svg-muted)">工程标准组合：先 GaussianBlur，再 Canny；输出只有 0 与 255，可直接交给下一章的 findContours</text>
</svg>
```

### 第一步：高斯平滑

Canny 先做 `G_σ * I`（典型 σ=1.4、5×5）。σ 越大噪声越干净但边缘变宽、峰位可能偏移；越小细节越多但噪点易被放大。**`cv2.Canny` 内部不做高斯平滑**，标准用法是先 `GaussianBlur` 再 `Canny`，这不是“模糊两次”，而是补上经典步骤。

### 第二步：Sobel 梯度与 L1/L2 幅值

用 Sobel 得到 `Gx`、`Gy` 后，幅值为 `sqrt(Gx² + Gy²)`、方向为 `atan2(Gy, Gx)`。OpenCV 默认 `L2gradient=False`，实际用 L1 范数 `|Gx| + |Gy|`；为 `True` 时计算平方和并把阈值平方后比较，用户仍按线性幅值理解。3×3 Sobel 单方向上限 1020，L1 上限 2040，L2 约 1442。普通照片的真实边缘幅值常在几十到几百，`high=300` 会让画面大面积全黑却不报错——这是量纲错配。

### 第三步：四方向非极大值抑制

Sobel 的响应在一条边上通常持续 3~5 个像素，边缘是“宽带”。NMS 只保留沿梯度方向的局部极大值，把其余位置压成 0，从而把边缘细化到约一像素。梯度方向被量化到四个扇区：

| 梯度方向 θ | 归入扇区 | 比较的两个邻居 | 边缘走向 |
| --- | --- | --- | --- |
| (−22.5°, 22.5°] | 0° | (x−1, y) 与 (x+1, y) | 竖直 |
| (22.5°, 67.5°] | 45° | (x−1, y−1) 与 (x+1, y+1) | 左下–右上（`/`） |
| (67.5°, 112.5°] | 90° | (x, y−1) 与 (x, y+1) | 水平 |
| (112.5°, 157.5°] | 135° | (x−1, y+1) 与 (x+1, y−1) | 左上–右下（`\`） |

**手写插值版**：取两侧邻居做线性插值再比较。例如 p 处幅值 100、方向 30°（介于 0° 与 45° 之间，t=2/3），正侧邻居 E 幅值 80、SE 幅值 60，负侧 W 幅值 70、NW 幅值 50，则两侧插值约 66.7 与 56.7；100 同时大于两者，p 保留。若幅值只有 60 则被抑制为 0。插值公式与完整算例在折叠块里。

<details>
<summary>数学推导（可选看）：NMS 沿梯度方向插值的手算与 OpenCV 扇区实现</summary>

设 p 处 `|G(p)|=100`，梯度角 θ=30°（介于 0° 与 45° 之间，t=30/45=2/3）。正侧邻居 E=(x+1,y) 幅值 80、SE=(x+1,y+1) 幅值 60；负侧 W=(x-1,y) 幅值 70、NW=(x-1,y-1) 幅值 50。沿梯度方向插值：

$$
M_+ = (1-t)\cdot 80 + t\cdot 60 \approx 66.67, \qquad
M_- = (1-t)\cdot 70 + t\cdot 50 \approx 56.67
$$

因为 100 同时大于 M₊ 与 M₋，p 保留；若幅值只有 60 则被抑制为 0。注意 45° 指图像坐标中的右下（y 轴朝下），扇区表与坐标约定必须一致。

**OpenCV 4.x 的实现差异。** `canny_nms_row` 不做插值，而是用 `|Gx|` 与 `|Gy|` 的比值同 `tan 22.5°`、`tan 67.5°` 比较归入四扇区，再直接比较离散邻居，并用“一侧严格大于、另一侧大于等于”在平顶中只留一个。因此手写插值版与 `cv2.Canny` 不会逐像素一致，但目标相同：抑制宽带、保留脊线。

</details>

下面这版脚本只演示 0° 扇区，用来验证“沿梯度方向取局部极大”的含义；它不替代 `cv2.Canny`：

```python
import cv2
import numpy as np

img = np.zeros((80, 80), np.uint8)
img[:, 40:] = 255
img = cv2.GaussianBlur(img, (5, 5), 0)
gx = cv2.Sobel(img, cv2.CV_32F, 1, 0, ksize=3)
gy = cv2.Sobel(img, cv2.CV_32F, 0, 1, ksize=3)
mag, ang = cv2.cartToPolar(gx, gy, angleInDegrees=True)

keep = np.zeros_like(mag, dtype=bool)
for y in range(1, mag.shape[0] - 1):
    for x in range(1, mag.shape[1] - 1):
        # 0° 扇区：梯度近似水平，比较左右邻居；一侧严格大、一侧大于等于
        if (ang[y, x] <= 22.5 or ang[y, x] > 157.5) and mag[y, x] > 0:
            if mag[y, x] > mag[y, x - 1] and mag[y, x] >= mag[y, x + 1]:
                keep[y, x] = True
print("kept pixels:", int(keep.sum()), "| max mag:", round(float(mag.max()), 1))
```

一条竖直边只会留下约一列像素；输出的具体个数取决于边缘位置，重点看 `kept pixels` 远小于非零幅值像素数。

### 第四步：双阈值与滞后连通

NMS 后的幅值图仍含噪声与弱边。Canny 用两个阈值把点分成三类：

| 类别 | 条件 | 处理 |
| --- | --- | --- |
| 强边 | `|G| > high` | 保留，作为种子 |
| 弱边 | `low < |G| ≤ high` | 只有与强边连通才保留 |
| 丢弃 | `|G| ≤ low` | 直接置 0 |

从所有强边出发，在 8 邻域内做广度或深度优先扩展：遇到弱边就标记为边缘并继续入栈；扩展不到的弱边（孤立、或只与丢弃点相连）最终被删掉。高阈值负责找可靠的“种子”，低阈值负责把种子的“尾巴”接上，这就是**滞后（hysteresis）**。

**手算一段**：沿一条边取 6 个点，幅值为 `[170, 100, 60, 110, 60, 150]`，取 `high=140`、`low=90`：

- `170 > 140`：强边，保留，作为种子；`100` 位于 (90, 140]，与 170 相邻，接通保留。
- `60 ≤ 90`：丢弃，链在此断开；`110` 是弱边，但两侧的 60 都被丢弃，它接不到任何种子，最终丢弃。
- 第二个 `60` 丢弃；`150 > 140`：另一颗强边种子，保留。

最终只保留 `[170, 100, 150]` 三个点。`110` 被丢不是因为幅值不够，而是**连通链断了**；想救回它，要么降低 `low`（噪声也会进来），要么减轻前置模糊让中段幅值别塌下去。经验上 `high : low ≈ 2:1 ~ 3:1`；中位数启发式取 `low=0.66v`、`high=1.33v`（v 为整图或梯度幅值的中位数，v=128 时得 84 与 170），它只是让阈值随亮度或对比度平移的起点，不是普适阈值。

### OpenCV 的 `cv2.Canny` 契约

```python
edges = cv2.Canny(image, threshold1, threshold2, apertureSize=3, L2gradient=False)
```

- 输入必须是**8 位单通道** `CV_8U`；彩色图先 `cvtColor`，16 位或浮点会断言失败。
- 两个阈值是梯度幅值；源码自动把较小者当 `low`、较大者当 `high`，写反不影响结果；`apertureSize` 取 3/5/7。
- 输出与输入同形状、`uint8`，只有 0 与 255，可直接作为 `findContours` 的输入；若从 Sobel 幅值图出发，必须先 `threshold` 二值化。
- 它不做高斯平滑；等亮度但色相不同的彩色边缘会被灰度化抹掉，需要按通道检测或改用彩色梯度。

一个可直接复制的标准起始写法：

```python
import cv2
import numpy as np

gray = cv2.imread("sample.jpg", cv2.IMREAD_GRAYSCALE)
if gray is None:
    raise SystemExit("读图失败")
blur = cv2.GaussianBlur(gray, (5, 5), 0)      # 补上 Canny 规范里的第一步
edges = cv2.Canny(blur, 60, 160, apertureSize=3, L2gradient=False)
print("shape/dtype/unique:", edges.shape, edges.dtype, np.unique(edges).tolist())
print("edge ratio:", round(float((edges > 0).mean()), 4))

# 用梯度幅值分位数给阈值一个“随图变化”的起点，而不是硬编码 300
gx = cv2.Sobel(blur, cv2.CV_32F, 1, 0, ksize=3)
gy = cv2.Sobel(blur, cv2.CV_32F, 0, 1, ksize=3)
mag = np.sqrt(gx**2 + gy**2)
lo, hi = np.percentile(mag, [70, 95])
print("gradient p70/p95:", round(float(lo), 1), round(float(hi), 1))
```

预期输出里 `unique` 只可能是 `[0, 255]`；`edge ratio` 和分位数随图变化，用来判断阈值是否落在合理量级。分位数法只是起点，最终仍要看业务图上的漏检与误检。

## 数学形态学：集合、结构元与开闭顶帽黑帽

二值掩膜很少干净：目标内部有反光黑洞、背景里有白色碎点、边缘有毛刺、相邻目标被细线粘连。数学形态学（mathematical morphology）的核心动作只有两个：把一个小模板 `B`（**结构元，structuring element**）在图上滑动，判断它能否“装进”前景，或者是否“碰到”前景。它不做加权求和，而是做包含判断（二值）或取最小/最大（灰度）。

约定与 OpenCV 一致：**白色（非零）是前景集合 A，黑色是背景**。结构元 B 有一个原点（anchor），把原点对齐到 p 后得到平移集合 `B_p`；对称核（矩形、椭圆、十字）的反射等于自身，所以公式里常直接写 `B_p`。真实项目里最常见的失误是前景/背景反了：代码腐蚀的是黑色背景，看起来却像“目标变大”。

### 腐蚀与膨胀的集合定义

$$
A \ominus B = \{p \mid B_p \subseteq A\}, \qquad
A \oplus B = \{p \mid \hat{B}_p \cap A \neq \varnothing\}
$$

白话：**腐蚀**是“图章盖在 p 上，盖住的每一格都是白，p 才留白”；**膨胀**是“图章盖在 p 上，只要盖到任意一格白，p 就变白”。对对称核，膨胀可简化为“存在 b 属于 B，使 p+b 属于 A”。灰度图把包含、相交换成取最小、最大；对偶、灰度定义与逐点验证放在折叠块里。

一维情形最能看清“包含”和“相交”。取 `B={-1,0,1}`、`A=(0,0,1,0,0,1,1,0,0,0)`：

- 腐蚀：x=2 的邻域是 (0,1,0)，x=5 是 (0,1,1)，x=6 是 (1,1,0)，没有位置三邻域全为 1，结果全 0；孤立点与长度 2 的短段都“装不下” B。
- 膨胀：x=2 扩为 1..3，x=5、6 扩为 4..7，并集 1..7，结果为 `0 1 1 1 1 1 1 1 0 0`。

二维手算：5×5 菱形（曼哈顿半径 2）配 3×3 全 1 矩形核，腐蚀只剩正中心一点（边上任何位置都放不下 3×3 方块），膨胀则 25 个像素全白（每个白点换成 3×3 方块取并集再裁回 5×5）。腐蚀与膨胀互为对偶，“对前景腐蚀 = 对背景膨胀”；很多库只写一个方向，另一个方向用补图加反射核完成。

<details>
<summary>数学推导（可选看）：灰度 min/max 定义、对偶恒等式与一维逐点验证</summary>

**灰度定义。** 灰度图把集合的包含/相交换成取最小/最大：

$$
(A \ominus B)(p) = \min_{b\in B} A(p+b), \qquad
(A \oplus B)(p) = \max_{b\in B} A(p+b)
$$

**对偶。** 腐蚀与膨胀互为对偶：

$$
(A \ominus B)^c = A^c \oplus \hat{B}, \qquad
(A \oplus B)^c = A^c \ominus \hat{B}
$$

即“对前景腐蚀 = 对背景膨胀”。实现上很多库只写一个方向，另一个方向用补图加反射核完成。对矩形、椭圆、十字这些对称核，反射等于自身。

**一维验证。** 取 `B={-1,0,1}`、`A=(0,0,1,0,0,1,1,0,0,0)`。腐蚀：x=2 的邻域是 (0,1,0)，x=5 是 (0,1,1)，x=6 是 (1,1,0)，没有位置三邻域全为 1，结果全 0。膨胀：x=2 扩为 1..3，x=5、6 扩为 4..7，并集 1..7，结果为 `0 1 1 1 1 1 1 1 0 0`，与主流程一致。

**贴边语义。** OpenCV 默认 `erode` 把界外当前景、`dilate` 把界外当背景，所以贴边白块不会被腐蚀，膨胀也不会长到图外；要统一行为需显式传 `borderType` 与 `borderValue`，或先填充图像。

</details>

### 开运算、闭运算与顺序

开运算与闭运算把腐蚀、膨胀组合起来，在清理的同时尽量保持目标尺寸：

$$
A \circ B = (A \ominus B) \oplus B, \qquad
A \bullet B = (A \oplus B) \ominus B
$$

开运算先腐蚀再膨胀：任何“装不下 B”的白色结构（孤立小白点、细毛刺、比核窄的连接）在腐蚀阶段就消失，第二步膨胀只能恢复大目标，没有“中心”的小点长不回来。闭运算先膨胀再腐蚀：比 B 小的黑洞被四周白区吞掉，再腐蚀时洞已填死，收不回去；它等价于“对背景做开运算再取反”。两者都**幂等**（同核反复做不再变化），但**不可交换**。

对一维 `A=0,0,1,0,0,1,1,0,0,0`：`open(A)` 全 0；`close(A)` 先膨胀得 1..7 再腐蚀得 2..6；`open(close(A))` 仍为 2..6，而 `close(open(A))` 全 0。先开还是先闭，取决于**这一步主要想修什么**：背景白点为主就先开，目标内部黑洞或断裂为主就先闭；两类错误都有且噪点靠近目标时，通常先开去点、再闭补洞，否则先闭会把白点“糊”到目标上。注意对称核闭运算对完全孤立的单像素白点会原样保留，真正的问题是它会连接靠近目标的白点。

<details>
<summary>数学推导（可选看）：开闭的并集刻画、对偶、幂等与不可交换</summary>

**开运算的并集刻画。** 开运算等价于所有能完全放进 A 的 B 平移副本的并集：

$$
A \circ B = \bigcup \{ B_p \mid B_p \subseteq A \}
$$

这解释了为什么小点长不回来：腐蚀删掉的是所有“装不下 B”的结构，剩下的部分再膨胀，只能从真正装得下 B 的位置还原。

**闭运算的对偶。** 闭运算的对偶形式为：

$$
A \bullet B = \bigl(A^c \circ \hat{B}\bigr)^c
$$

即“对背景做开运算再取反”。

**幂等与不可交换。** 两者都幂等（同核反复做不再变化），但不可交换。对一维 `A=0,0,1,0,0,1,1,0,0,0`：`open(A)` 全 0；`close(A)` 先膨胀得 1..7 再腐蚀得 2..6；`open(close(A))` 仍为 2..6，而 `close(open(A))` 全 0。先开还是先闭取决于“这一步主要想修什么”。

**对称核与孤立白点。** 对称核闭运算对完全孤立的单像素白点会原样保留；真正的问题是它会连接靠近目标的白点。因此“先开后闭”通常更稳妥：先开清除背景白点，再闭补目标内的小洞，避免先闭把白点粘到目标上。

</details>

```svg
<!-- caption: 图 5-2：集合视角下的腐蚀/膨胀，以及开、闭、顶帽、黑帽在一维信号上的作用 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="8" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">形态学：B 滑过 A 做包含/相交判定；开闭顶帽黑帽只改小尺度结构</text>

  <!-- 左面板 -->
  <rect x="18" y="42" width="366" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="201" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">集合视角：白 = 前景 A，B = {−1, 0, 1}</text>
  <text x="42" y="88" font-size="11" fill="var(--svg-ink)">A ⊖ B = { p | B_p ⊆ A }　（三格全白才留）</text>
  <text x="42" y="106" font-size="11" fill="var(--svg-ink)">A ⊕ B = { p | B̂_p ∩ A ≠ ∅ }　（碰到一格白就留）</text>

  <!-- 行标签 -->
  <text x="34" y="152" font-size="10" fill="var(--svg-muted)">A</text>
  <text x="34" y="184" font-size="10" fill="var(--svg-muted)">A ⊖ B</text>
  <text x="34" y="216" font-size="10" fill="var(--svg-muted)">A ⊕ B</text>

  <!-- A: 0 0 1 0 0 1 1 0 0 0 -->
  <g>
    <rect x="58" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="86" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="114" y="138" width="28" height="22" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="142" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="170" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="198" y="138" width="28" height="22" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="226" y="138" width="28" height="22" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="254" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="282" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="310" y="138" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  </g>
  <!-- erode all zero -->
  <g>
    <rect x="58" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="86" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="114" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="142" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="170" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="198" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="226" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="254" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="282" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="310" y="170" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  </g>
  <!-- dilate 1..7 -->
  <g>
    <rect x="58" y="202" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="86" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="114" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="142" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="170" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="198" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="226" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="254" y="202" width="28" height="22" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="282" y="202" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="310" y="202" width="28" height="22" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  </g>
  <text x="201" y="250" text-anchor="middle" font-size="10" fill="var(--svg-rose)">腐蚀：x=2 孤立点与长度 2 的段都装不下 B → 全 0</text>
  <text x="201" y="268" text-anchor="middle" font-size="10" fill="var(--svg-teal)">膨胀：x=2 与 x=5,6 各向两侧扩一格 → 1..7 连成一段</text>
  <text x="201" y="294" text-anchor="middle" font-size="10" fill="var(--svg-ink)">开 = 先腐蚀后膨胀（删小白点）；闭 = 先膨胀后腐蚀（补小黑洞）</text>
  <text x="201" y="314" text-anchor="middle" font-size="10" fill="var(--svg-muted)">开闭不可交换：open(close(A)) ≠ close(open(A))；同核下各自幂等</text>
  <text x="201" y="332" text-anchor="middle" font-size="10" fill="var(--svg-muted)">贴边时 erode 把界外当前景、dilate 把界外当背景</text>

  <!-- 右面板 -->
  <rect x="402" y="42" width="380" height="300" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="592" y="64" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">一维信号：开去亮毛刺，闭补暗缺口</text>
  <line x1="566" y1="76" x2="566" y2="296" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="672" y1="76" x2="672" y2="296" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>

  <text x="414" y="100" font-size="10" fill="var(--svg-ink)">原图</text>
  <polyline points="466,100 548,100 558,78 574,78 584,100 644,100 654,122 670,122 680,100 762,100" fill="none" stroke="var(--svg-ink)" stroke-width="1.8"/>

  <text x="414" y="142" font-size="10" fill="var(--svg-green)">开运算</text>
  <polyline points="466,142 644,142 654,164 670,164 680,142 762,142" fill="none" stroke="var(--svg-green)" stroke-width="1.8"/>

  <text x="414" y="184" font-size="10" fill="var(--svg-amber)">顶帽</text>
  <polyline points="466,184 548,184 558,162 574,162 584,184 762,184" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>

  <text x="414" y="226" font-size="10" fill="var(--svg-teal)">闭运算</text>
  <polyline points="466,226 548,226 558,204 574,204 584,226 762,226" fill="none" stroke="var(--svg-teal)" stroke-width="1.8"/>

  <text x="414" y="268" font-size="10" fill="var(--svg-rose)">黑帽</text>
  <polyline points="466,268 644,268 654,290 670,290 680,268 762,268" fill="none" stroke="var(--svg-rose)" stroke-width="1.8"/>

  <text x="502" y="312" text-anchor="middle" font-size="10" fill="var(--svg-amber)">亮毛刺被提取</text>
  <text x="700" y="312" text-anchor="middle" font-size="10" fill="var(--svg-rose)">暗缺口被提取</text>
  <text x="592" y="332" text-anchor="middle" font-size="10" fill="var(--svg-muted)">顶帽 = I − open(I)；黑帽 = close(I) − I</text>
</svg>
```

### 顶帽与黑帽：提取比核小的亮/暗细节

$$
\text{TopHat}(I) = I - \operatorname{open}(I), \qquad
\text{BlackHat}(I) = \operatorname{close}(I) - I
$$

图 5-2 右侧的一维算例：9×9 全 10 平面中心放一个 50 的亮尖峰，5×5 矩形核开运算把尖峰抹平，顶帽只在中心留下 `50-10=40`；全 50 平面中心放 10 的暗缺口，闭运算把缺口填成 50，黑帽只在中心留下 `50-10=40`。顶帽取“比核小的亮细节”，黑帽取“比核小的暗细节”，常用于光照不均与细小缺陷检测。形态学梯度 `(A⊕B)-(A⊖B)` 给出边界附近约 2r 宽的带（r 为核半径），它依赖排序而非差分。

```python
import cv2
import numpy as np

k5 = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
bright = np.full((9, 9), 10, np.uint8)
bright[4, 4] = 50
dark = np.full((9, 9), 50, np.uint8)
dark[4, 4] = 10
tophat = cv2.morphologyEx(bright, cv2.MORPH_TOPHAT, k5)
blackhat = cv2.morphologyEx(dark, cv2.MORPH_BLACKHAT, k5)
print("tophat center/count:", int(tophat[4, 4]), int(np.count_nonzero(tophat)))
print("blackhat center/count:", int(blackhat[4, 4]), int(np.count_nonzero(blackhat)))
```

预期输出两行都是 `40 1`，与手算一致。

### 结构元的选择

```python
kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
```

| `ksize` | `MORPH_RECT` | `MORPH_ELLIPSE` | `MORPH_CROSS` |
| --- | --- | --- | --- |
| 3×3 | 9 | 5 | 5 |
| 5×5 | 25 | 17 | 9 |
| 7×7 | 49 | 33 | 13 |

- `MORPH_RECT`：全 1 矩形，力度最大、边角最硬；
- `MORPH_ELLIPSE`：近似圆盘，对角线方向温和；3×3 的椭圆其实就是十字；
- `MORPH_CROSS`：只保留上下左右，适合水平/垂直细结构，对角线方向探测弱。

尺寸选择的核心矛盾是：**核必须大于要删除的噪声尺度，又必须小于要保留的目标尺度**。核太小清不干净，核太大会把小目标、细笔画一起腐蚀掉；例如直径 40 的硬币用 51×51 椭圆核做开运算会整枚消失。

还有三个实现细节。第一，`iterations=2` 不是“核大一号”：膨胀重复等价于结构元的 Minkowski 和，3×3 矩形做两次等于 5×5 矩形做一次，但 3×3 椭圆做两次（13 点）不等于 5×5 椭圆（17 点）。第二，奇数尺寸才有唯一中心，偶数核的锚点偏半格、行为不对称。第三，`erode` 与 `dilate` 默认边界语义相反：腐蚀把界外当成前景，膨胀把界外当成背景，因此贴边白块不会被腐蚀，膨胀也不会长到图外；要统一行为就显式传 `borderType` 与 `borderValue`，或先填充图像。

## 完整可运行代码与预期输出

下面的脚本不依赖外部图片，把本章关键数值串成一条可复现的验证链。建议先整段跑一遍，再对照输出逐条理解；改参数时只动一处，避免同时改四个地方。

```python
import cv2
import numpy as np


def hysteresis_1d(mag, high, low):
    """一维滞后连通：强边做种子，弱边只有连到种子才保留。"""
    strong = [m > high for m in mag]
    weak = [(low < m <= high) for m in mag]
    kept = strong[:]
    changed = True
    while changed:
        changed = False
        for i in range(len(mag)):
            if weak[i] and not kept[i] and (
                (i > 0 and kept[i - 1]) or (i + 1 < len(mag) and kept[i + 1])
            ):
                kept[i] = True
                changed = True
    return [mag[i] for i in range(len(mag)) if kept[i]]


def main() -> None:
    # 1. 一维阶跃：前向/中心/二阶差分
    row = np.array([10, 10, 10, 80, 80, 80], dtype=np.float64)
    print("forward :", np.diff(row).astype(int).tolist())
    print("central :", ((row[2:] - row[:-2]) / 2).astype(int).tolist())
    print("second  :", (row[2:] - 2 * row[1:-1] + row[:-2]).astype(int).tolist())

    # 2. 3×3 Sobel 手算与 OpenCV 对照（中心点，不触及边界）
    step = np.array([[0, 0, 255], [0, 0, 255], [0, 0, 255]], dtype=np.uint8)
    gx = cv2.Sobel(step, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(step, cv2.CV_64F, 0, 1, ksize=3)
    print("sobel center:", gx[1, 1], gy[1, 1])

    # 3. ddepth=-1 的负值截断，以及 convertScaleAbs 的饱和
    rev = np.array([[255, 255, 0], [255, 255, 0], [255, 255, 0]], dtype=np.uint8)
    gx_f = cv2.Sobel(rev, cv2.CV_64F, 1, 0, ksize=3)
    gx_u8 = cv2.Sobel(rev, -1, 1, 0, ksize=3)
    print("negative edge:", gx_f[1, 1], "-> uint8", gx_u8[1, 1],
          "| convertScaleAbs", cv2.convertScaleAbs(gx_f)[1, 1])

    # 4. 不同核尺寸的理论峰值与 int16 上限
    print("peak k=5:", 255 * 16 * 3, "peak k=7:", 255 * 64 * 10,
          "int16 max:", np.iinfo(np.int16).max)

    # 5. Laplacian 四点核在脉冲处的响应
    impulse = np.zeros((5, 5), dtype=np.uint8)
    impulse[2, 2] = 100
    lap = cv2.Laplacian(impulse, cv2.CV_64F, ksize=1)
    print("Laplacian center:", lap[2, 2])

    # 6. NMS 手算：梯度方向均为 0°，沿水平方向比较左右邻居
    mag = np.array([
        [0, 40, 80, 20],
        [0, 60, 120, 30],
        [0, 50, 100, 20],
        [0, 30, 60, 10],
    ], dtype=np.float64)
    kept = []
    for y in range(mag.shape[0]):
        for x in range(1, mag.shape[1] - 1):
            if mag[y, x] > mag[y, x - 1] and mag[y, x] >= mag[y, x + 1]:
                kept.append(int(mag[y, x]))
    print("NMS kept:", kept)

    # 7. 双阈值滞后：high=140, low=90
    chain = [170, 100, 60, 110, 60, 150]
    print("hysteresis kept:", hysteresis_1d(chain, high=140, low=90))

    # 8. Canny API：先高斯再 Canny；输出恒为 0/255
    canvas = np.zeros((60, 80), dtype=np.uint8)
    cv2.rectangle(canvas, (20, 20), (60, 40), 255, -1)
    edges = cv2.Canny(cv2.GaussianBlur(canvas, (5, 5), 0), 100, 200)
    print("Canny:", edges.shape, edges.dtype, sorted(np.unique(edges).tolist()))

    # 9. 形态学：5×5 菱形被 3×3 矩形核腐蚀/膨胀
    diamond = np.array([
        [0, 0, 1, 0, 0],
        [0, 1, 1, 1, 0],
        [1, 1, 1, 1, 1],
        [0, 1, 1, 1, 0],
        [0, 0, 1, 0, 0],
    ], dtype=np.uint8)
    k3 = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    er = cv2.erode(diamond, k3)
    di = cv2.dilate(diamond, k3)
    print("diamond erode/dilate pixels:", int(np.count_nonzero(er)), int(np.count_nonzero(di)))

    # 10. 一维开/闭不可交换
    a1 = np.array([[0, 0, 1, 0, 0, 1, 1, 0, 0, 0]], dtype=np.uint8)
    opening = cv2.morphologyEx(a1, cv2.MORPH_OPEN, k3)
    closing = cv2.morphologyEx(a1, cv2.MORPH_CLOSE, k3)
    oc = cv2.morphologyEx(closing, cv2.MORPH_OPEN, k3)
    co = cv2.morphologyEx(opening, cv2.MORPH_CLOSE, k3)
    print("open :", opening[0].tolist())
    print("close:", closing[0].tolist())
    print("open(close) sum:", int(np.count_nonzero(oc)), "close(open) sum:", int(np.count_nonzero(co)))

    # 11. 顶帽提取亮尖峰、黑帽提取暗缺口
    k5 = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    bright = np.full((9, 9), 10, dtype=np.uint8)
    bright[4, 4] = 50
    dark = np.full((9, 9), 50, dtype=np.uint8)
    dark[4, 4] = 10
    tophat = cv2.morphologyEx(bright, cv2.MORPH_TOPHAT, k5)
    blackhat = cv2.morphologyEx(dark, cv2.MORPH_BLACKHAT, k5)
    print("tophat center/count:", int(tophat[4, 4]), int(np.count_nonzero(tophat)))
    print("blackhat center/count:", int(blackhat[4, 4]), int(np.count_nonzero(blackhat)))


if __name__ == "__main__":
    main()
```

预期输出如下（`Sobel`、`Laplacian` 的数值与手算严格一致；换用 OpenCV 5.x 时这些输出不变）：

```text
forward : [0, 0, 70, 0, 0]
central : [0, 35, 35, 0]
second  : [0, 70, -70, 0]
sobel center: 1020.0 0.0
negative edge: -1020.0 -> uint8 0 | convertScaleAbs 255
peak k=5: 12240 peak k=7: 163200 int16 max: 32767
Laplacian center: -400.0
NMS kept: [80, 120, 100, 60]
hysteresis kept: [170, 100, 150]
Canny: (60, 80) uint8 [0, 255]
diamond erode/dilate pixels: 1 25
open : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
close: [0, 0, 1, 1, 1, 1, 1, 0, 0, 0]
open(close) sum: 5 close(open) sum: 0
tophat center/count: 40 1
blackhat center/count: 40 1
```

## 面试高频与速查

**Q：Canny 的四步是什么？为什么 `cv2.Canny` 之前通常还要 `GaussianBlur`？**
A：高斯平滑 → Sobel 梯度（L1/L2 幅值与方向）→ 四方向非极大值抑制 → 双阈值滞后连通。`cv2.Canny` 内部没有高斯平滑，所以要先自己补上；直接喂原图会让噪声产生大量碎边。典型组合是 `GaussianBlur(gray, (5,5), 0)` 再 `Canny(blur, low, high)`。

**Q：`Sobel(gray, ddepth, 1, 0)` 检测的是竖直边还是水平边？**
A：响应竖直边缘。`dx=1` 表示对 x 求导，亮度沿 x 变化的位置就是竖直边；`dx=0, dy=1` 响应水平边。记忆方法：导数方向与边缘走向垂直。

**Q：为什么 Sobel 要用 `CV_16S` 或 `CV_32F`，什么时候必须换成浮点？**
A：梯度有正有负，`uint8` 会把负值截成 0，导致“少一半边”。8 位输入下 3×3、5×5 的单方向峰值 1020/12240，`CV_16S` 装得下；`ksize=7` 峰值 163200，超过 `int16` 上限 32767，必须用 `CV_32F`/`CV_64F`。后续要平方、开方、累加时也建议直接用浮点。

**Q：Canny 的 100/200 阈值是什么量纲？为什么我设 300 会整幅全黑？**
A：阈值是梯度幅值，不是 0~255 的灰度。3×3 Sobel 单方向上限 1020，L1 合成上限 2040；普通照片边缘幅值多在几十到几百，`high=300` 对很多图过大。先打印梯度幅值的分位数，或从 `low=50/high=150` 左右起调，再结合 `L2gradient` 确认量纲。

**Q：开运算和闭运算有什么区别？白点和黑洞同时存在，先做哪个？**
A：开 = 先腐蚀后膨胀，删掉装不下结构元的白色小点、毛刺、细连接；闭 = 先膨胀后腐蚀，填掉比结构元小的黑色孔洞、连接断口。两者幂等、不可交换。通常先开去背景白点、再闭补目标内洞；先闭可能把靠近目标的白点粘上去，后续开运算未必清得干净。

**Q：`cv2.Canny` 的输出能直接交给 `findContours` 吗？**
A：可以。`cv2.Canny` 输出与输入同形状的 `uint8`，只有 0 和 255，`findContours` 会把非零当前景。若你手里是 Sobel 幅值图，必须先阈值化；另外 Canny 输出不是概率图，别当灰度图做加权。

**Q：一阶导极大值和二阶导过零点是什么关系？LoG 为什么先平滑？**
A：理想阶跃上，一阶导的局部极大对应二阶导的过零点（由正变负），Canny 用前者、Marr-Hildreth 用后者。二阶导对高频增益更高，会把噪声放大；所以先与高斯卷积再求二阶导，得到 LoG，σ 控制检测尺度。

**Q：腐蚀后目标反而变大、或者贴边目标腐蚀不掉，是怎么回事？**
A：前者通常是前景/背景反了：白色才是前景，腐蚀让白色区域变小；黑底白目标没有问题，白底黑目标要先 `THRESH_BINARY_INV` 或取反。后者是 `erode` 默认把界外当前景，贴边白块不会被削；显式设置 `borderType=BORDER_CONSTANT, borderValue=0` 或先做边界填充。

**Q：形态学核怎么选？`iterations=2` 和换大一号核一样吗？**
A：核要大于噪点尺度、小于目标尺度，奇数尺寸优先，常用 `MORPH_ELLIPSE`。`iterations=2` 对矩形核重复膨胀近似等价于 Minkowski 和，3×3 矩形两次接近 5×5 矩形一次；但对椭圆核，两次 3×3（13 点）不等于一次 5×5（17 点），不能简单类比。

**Q：Canny 边缘断成几截，怎么调？**
A：先看是不是 `high`/`low` 都偏高，或高斯过度让中段幅值塌下去；适当降低 `high` 或 `low`、减轻模糊；如果断口只有 1~2 像素，可以在 Canny 后做一次小核闭运算连接，但注意别把相邻目标连起来。

**一句话记住**：

- 先平滑再求导；一阶看极大，二阶看过零。
- Sobel 有符号：3×3/5×5 可 16 位，7×7 换浮点；阈值是梯度幅值不是灰度。
- Canny 四步：平滑、梯度、NMS、滞后；`cv2.Canny` 不含高斯，输出只有 0/255。
- 开去小白点、闭补小黑洞；先开后闭更稳，核尺寸夹在噪声和目标之间。
- 形态学默认白色是前景；腐蚀让白变小，膨胀让白变大，反了就是前景反了。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| Sobel 图“少了一半边”，负梯度位置全黑 | `ddepth=-1` 保持 `uint8`，负值被饱和成 0 | 用 `CV_32F`/`CV_64F` 求导，显示时再 `convertScaleAbs` |
| 7×7 Sobel 强边出现负值、跳变或莫名小正数 | `CV_16S` 装不下 163,200 的理论峰值，溢出且不报错 | `ksize=7` 或放大 `scale` 时改用 `CV_32F`/`CV_64F` |
| Canny 满屏碎点 | 跳过了前置高斯；或 `low` 太低；或 `apertureSize` 过小 | 先 `GaussianBlur(gray, (5,5), 0)`，提高 `low`，适当加大 `apertureSize` |
| Canny 轮廓断成几截 | `high`/`low` 偏高，或平滑过度使中段幅值塌陷 | 降 `high` 或 `low`，减轻模糊；必要时小核闭运算连接 |
| Canny 整幅几乎全黑却不报错 | 阈值是梯度幅值，`high=300` 对普通照片过大 | 从 `100/200` 或分位数法起调；确认 Sobel 量纲 |
| 掩膜腐蚀后目标反而变大，效果与预期相反 | 前景是黑色，腐蚀的是背景 | 先 `THRESH_BINARY_INV` 或 `bitwise_not`，保证目标是白色 |
| 开运算后字符笔画断裂、细线消失 | 核尺寸大于笔画宽度 | 减小核，优先 `MORPH_ELLIPSE`，或改用连通域面积过滤 |
| 贴边目标没有被腐蚀掉 | `erode` 默认把界外当成前景 | 显式设置 `borderType=BORDER_CONSTANT, borderValue=0`，或先做边界填充 |
| 顶帽/黑帽提取到的是反的细节 | 顶帽对应 `src - open`（亮细节），黑帽对应 `close - src`（暗细节） | 按目标明暗选 `MORPH_TOPHAT` 或 `MORPH_BLACKHAT`，不要混用 |
| `iterations=2` 没达到预期“大核”效果 | 不同形状结构元重复运算不等于同尺寸大核 | 需要精确形状就直接换核；先看核的系数形态再决定迭代 |
| 掩膜边缘出现一圈毛糙或颜色怪边 | 在彩色图上逐通道做形态学，或矩形核直角太硬 | 先转灰度/二值再处理；边缘要求高时用椭圆核 |
| 偶数尺寸结构元结果不对称 | 偶数核没有唯一中心，锚点偏半格 | 用奇数尺寸，或显式指定 `anchor` 并做对称性测试 |

> [!WARNING]
> 边缘检测没有“语义”：纹理、阴影边界、反光都会被 Canny 报成边。通常在前加 ROI 或颜色约束，在后接形态学清理与轮廓面积过滤。参数不是越“干净”越好，漏掉真实边缘同样致命。

### 排错命令与定位步骤

遇到“边缘不对、掩膜不对”，不要先改参数，按“环境 → 输入 → 中间量 → 可视化”的顺序定位：

```bash
# 1) 版本与读图：先排除环境问题
python -c "import cv2; print(cv2.__version__, cv2.__file__)"
python -c "import cv2; im=cv2.imread('sample.jpg', cv2.IMREAD_GRAYSCALE); print(None if im is None else (im.shape, im.dtype, int(im.min()), int(im.max())))"
```

如果第二条打印 `None`，后面所有调参都没有意义：先查路径、扩展名、中文路径和你是否装了带图像解码的 OpenCV 构建。

```python
# 2) 诊断脚本：把“感觉不对”变成可比较的数字
import cv2
import numpy as np

name = "sample.jpg"
gray = cv2.imread(name, cv2.IMREAD_GRAYSCALE)
if gray is None:
    raise SystemExit(f"读图失败: {name}")

blur = cv2.GaussianBlur(gray, (5, 5), 0)
edges = cv2.Canny(blur, 50, 150)
gx = cv2.Sobel(blur, cv2.CV_32F, 1, 0, ksize=3)
gy = cv2.Sobel(blur, cv2.CV_32F, 0, 1, ksize=3)
mag = np.sqrt(gx**2 + gy**2)

n, labels, stats, _ = cv2.connectedComponentsWithStats(edges, 8)
tiny = int((stats[1:, cv2.CC_STAT_AREA] < 10).sum())
print("gray:", gray.shape, gray.dtype, "| min/max:", int(gray.min()), int(gray.max()))
print("gradient p50/p95/p99:", np.percentile(mag, [50, 95, 99]).round(1).tolist())
print("edge ratio:", round(float((edges > 0).mean()), 4),
      "| components:", n - 1, "| tiny(<10px):", tiny)
```

读法：`gradient p95` 远小于 150，说明阈值偏高、画面发黑；`p95` 很大而 `edge ratio` 超过 0.2，通常是纹理太碎或阈值太低；`tiny` 占比高说明满屏碎点，先加高斯或用开运算。把 `blur`、`edges`、`mag` 分别 `cv2.imwrite` 存盘，亏损排查时逐张看比在日志里猜快得多。

3. **保存中间图**：固定文件名 `dbg_gray.png`、`dbg_blur.png`、`dbg_edges.png`、`dbg_clean.png`；只在调试开关打开时写盘，避免线上每帧 IO。
4. **记录可回归的指标**：`edge_ratio`、连通域数量、`tiny` 占比、单帧耗时；上线后和基线比，指标突然翻倍通常来自分辨率、曝光或阈值被改。
5. **固定参数与版本**：日志里同时打印 OpenCV 版本、`ksize`、`sigma`、`low/high`、核形状与尺寸；同一张图同一组参数必须能复现。

### 工程实践建议

- **先 ROI 再算子**：4K 全图做 Canny 和形态学既慢又引入无关纹理；先裁 ROI 或降采样，坐标最后再映射回原图。
- **灰度/二值优先**：Canny 只吃单通道；形态学多数场景也应在二值掩膜上做，避免逐通道产生色边。
- **阈值跟着数据走**：从梯度幅值分位数或中位数启发式起步，按业务图的漏检/误检调；不要照抄 `300/500`。
- **平滑与阈值联合调**：σ 变大后梯度峰值会下降，阈值要同步调整；改一处、看一处。
- **形态学顺序与尺度**：先去背景小白点（开），再补目标黑洞/断口（闭）；核尺寸取噪声和目标之间，奇数优先，少用超大核。
- **版本与部署**：固定 `opencv-python`/`opencv-python-headless` 版本；服务器无 GUI，别依赖 `imshow`；把测试图和期望指标纳入回归。
- **失败可观测**：保存关键中间结果、记录参数与指标；对空轮廓、空边缘、单通道/三通道错误做显式分支。

## 实战小任务

### 任务：15 分钟做出“Canny 参数扫描 + 掩膜清理”报告

**目标**：对一张（可合成的）文档图扫描 3 组 Canny 阈值，统计边缘占比与连通域数；再按“先开后闭”清理碎点和断口，产出两张对比图与一句选参结论。

**步骤**：

1. 新建 `edge_lab.py`，用 `make_scene()` 合成 640×480 的白底黑字文档，并撒 400 个 1 像素黑点模拟纸面噪点。
2. 用 3 组阈值 `(30, 90)`、`(50, 150)`、`(80, 240)` 跑 Canny，打印 `edge_ratio` 与连通域数。
3. 固定一组参数，先 `MORPH_OPEN` 再 `MORPH_CLOSE`，核用 3×3 椭圆，打印清理前后指标。
4. 保存 `edges_raw.png` 与 `edges_clean.png`，肉眼确认碎点和断口的变化。
5. 把 `make_scene()` 换成 `cv2.imread("你的发票.jpg")`，重跑并记录哪组参数最适合你的图。

```python
# edge_lab.py
import cv2
import numpy as np


def make_scene() -> np.ndarray:
    """合成一张带噪点的文档：白底、黑框、两行文字、400 个黑点。"""
    img = np.full((480, 640, 3), 240, np.uint8)
    cv2.rectangle(img, (60, 60), (580, 420), (30, 30, 30), 3)
    cv2.putText(img, "INVOICE 2026", (110, 170), cv2.FONT_HERSHEY_SIMPLEX,
                1.6, (20, 20, 20), 4, cv2.LINE_AA)
    cv2.putText(img, "TOTAL 128.00", (110, 270), cv2.FONT_HERSHEY_SIMPLEX,
                1.2, (20, 20, 20), 3, cv2.LINE_AA)
    rng = np.random.default_rng(1)
    for _ in range(400):
        x, y = int(rng.integers(0, 640)), int(rng.integers(0, 480))
        cv2.circle(img, (x, y), 1, (0, 0, 0), -1)
    return img


def edge_metrics(edges: np.ndarray):
    """返回（边缘占比, 连通域数）；背景标签 0 不计。"""
    n, _ = cv2.connectedComponents(edges, connectivity=8)
    return float((edges > 0).mean()), n - 1


def main() -> None:
    img = make_scene()
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)

    print("thresholds -> edge_ratio, components")
    for low, high in [(30, 90), (50, 150), (80, 240)]:
        edges = cv2.Canny(blur, low, high)
        ratio, comps = edge_metrics(edges)
        print(f"  low={low:3d}, high={high:3d} -> {ratio:.4f}, {comps}")

    edges = cv2.Canny(blur, 50, 150)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    opened = cv2.morphologyEx(edges, cv2.MORPH_OPEN, k)     # 去掉孤立小白点
    clean = cv2.morphologyEx(opened, cv2.MORPH_CLOSE, k)    # 连接 1~2 px 断口
    print("raw  ->", edge_metrics(edges))
    print("open ->", edge_metrics(opened))
    print("open+close ->", edge_metrics(clean))

    cv2.imwrite("edges_raw.png", edges)
    cv2.imwrite("edges_clean.png", clean)
    print("saved edges_raw.png, edges_clean.png")


if __name__ == "__main__":
    main()
```

**预期输出（形式）**：

```text
thresholds -> edge_ratio, components
  low= 30, high= 90 -> <ratio>, <components>
  low= 50, high=150 -> <ratio>, <components>
  low= 80, high=240 -> <ratio>, <components>
raw  -> (<ratio>, <components>)
open -> (<ratio>, <components>)
open+close -> (<ratio>, <components>)
saved edges_raw.png, edges_clean.png
```

具体数字取决于 OpenCV 版本与字体光栅化，但应满足：阈值升高时 `edge_ratio` 总体下降；`edges_raw.png`/`edges_clean.png` 只有 0 与 255 两种像素；`open` 后孤立碎点对应的连通域减少；`open+close` 后主要轮廓更连续。

**验收标准**：

- 脚本可直接运行，打印三组阈值和清理前后两组指标，并写出两张 PNG。
- 报告里写清你最终选的 `low/high`、核形状与尺寸，以及为什么（不是“看起来还行”）。
- 能解释一个反例：如果开运算把文字笔画切断了，应该减小核还是换形态学方案。
- 如果某组参数 `edge_ratio` 接近 0 或大于 0.3，能指出是阈值量纲、纹理还是分辨率问题。

**可选扩展**：

- 给脚本加 `--low`、`--high`、`--image` 参数，做成可复用的小工具。
- 对比 `L2gradient=True/False` 对同一张图边缘的影响。
- 用 `cv2.connectedComponentsWithStats` 过滤小于 20 像素的碎边，并比较它和开运算的差异。
- 换一张真实发票/文档，记录 3 组阈值下的漏检与误检。

## 本章小结

- 前向/后向差分是一阶精度 `O(h)`，中心差分通过奇偶抵消达到 `O(h²)`；二阶差分 `I(x+1)-2I(x)+I(x-1)` 给出零交叉，是 Laplacian 的起点。
- Sobel/Scharr 核是“平滑向量 × 差分向量”的外积；`ksize=3/5` 的 8 位 Sobel 峰值 1020/12240 可放入 `CV_16S`，`ksize=7` 的 163,200 必然溢出，应改用 `CV_32F`。
- Laplacian 对高频更敏感，通常先高斯再求导（LoG）；`ksize=1` 与 `ksize>1` 是不同离散化路径。
- Canny 四步：高斯平滑 → Sobel 梯度（L1/L2）→ 四方向 NMS（插值或扇区量化）→ 双阈值滞后连通；`cv2.Canny` 不含高斯、阈值为梯度幅值、输出只有 0/255。
- 形态学以集合包含/相交（灰度下为 min/max）定义腐蚀与膨胀；开运算删小白点、闭运算补小黑洞，二者幂等但不可交换；顶帽取亮细节、黑帽取暗细节，结构元尺寸必须落在噪声尺度与目标尺度之间。
- 遇到问题先查：`ddepth` 与 dtype、灰度/单通道、阈值量纲与梯度分位数、核尺寸与前景极性；再保存中间图与指标做对比。

**下一章承接**：Canny 输出的是 0/255 二值图，形态学也产出干净掩膜，下一章将沿白色区域的边界跟踪出有序点列——从 Suzuki-Abe 轮廓层级树、格林公式面积与 Hu 矩、Douglas-Peucker 逼近，一路走到模板匹配、霍夫投票与 Harris/ORB/RANSAC 特征匹配。

## 动手练习与思考题

1. **Sobel 与 `CV_16S` 量程**：3×3 图像左两列灰度 30、右列灰度 230，求中心点的 `Gx`、`Gy`；若改用 7×7 Sobel 处理 0→255 的阶跃，单方向理论峰值是多少？它是 `int16` 上限的多少倍？给出修复方案。

<details>
<summary>参考答案与解题思路</summary>

由 `Gx` 核：

$$
G_x = (-1\cdot 30+1\cdot 230) + (-2\cdot 30+2\cdot 230) + (-1\cdot 30+1\cdot 230) = 200\times 4 = 800
$$

三行相同，`Gy=0`。归一化后 800/8=100，正是阶跃两侧灰度差 230−30=200 除以两格间距 2 的平均斜率，说明“核未除以 8”只差一个固定比例。

7×7 Sobel 的平滑向量之和为 64、差分正系数之和为 10，峰值：

$$
255 \times 64 \times 10 = 163{,}200
$$

而 `int16` 上限为 32,767，163,200/32,767 ≈ 4.98，约 5 倍；若用 L1 合成两个方向还要再翻倍。`CV_16S` 写回时会溢出（截断、饱和或回绕），且不抛异常。修复：用 `cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=7)`（或 `CV_64F`），显示时 `cv2.convertScaleAbs`，需要方向信息则保留两个浮点分量分别处理。

</details>

2. **NMS 与滞后连通**：给定 5×5 梯度幅值图（所有像素的梯度方向均为 0°，即沿水平方向比较左右邻居），取 `high=100`、`low=30`：

```text
M = [[0, 30, 70, 20, 0],
     [0, 40, 110, 50, 0],
     [0, 35, 90, 45, 0],
     [0, 25, 60, 30, 0],
     [0, 10, 20, 10, 0]]
```

求 NMS 保留的像素，以及双阈值滞后后最终保留的像素。

<details>
<summary>参考答案与解题思路</summary>

因为方向都是 0°，只比较左右邻居，且只可能保留每行第 2 列（从 0 起）的像素：

- 第 0 行：70 与左 30、右 20 比，70 > 30 且 70 ≥ 20，保留 70；
- 第 1 行：110 与 40、50 比，保留 110；
- 第 2 行：90 与 35、45 比，保留 90；
- 第 3 行：60 与 25、30 比，保留 60；
- 第 4 行：20 与 10、10 比，保留 20（NMS 先保留，阈值阶段再淘汰）。

其余列都不是局部极大，置 0。NMS 结果为 `[70, 110, 90, 60, 20]`。

滞后：`|G| > 100` 的只有 110，作为唯一强种子；`30 < |G| ≤ 100` 的弱边为 70、90、60；20 不大于 30，直接丢弃。四条弱边沿列方向首尾相邻：70 与 110 相邻，90 与 110 相邻，60 与 90 相邻，因此全部接通保留。最终保留 `[70, 110, 90, 60]` 四个像素，20 被丢弃。

</details>

3. **形态学开闭顺序**：一维前景 `A=0,0,1,0,1,1,0,0,1,0,0,0`，结构元 `B={-1,0,1}`，一维边界两侧补 0。求 `A⊖B`、`A⊕B`、`open(A)`、`close(A)`、`open(close(A))` 与 `close(open(A))`；若一张掩膜同时含 1 像素白点和 1 像素黑洞，应如何选择顺序？

<details>
<summary>参考答案与解题思路</summary>

A 的 1 位于 x=2、x=4,5、x=8，没有连续三个 1，因此腐蚀全 0。膨胀：x=2 扩为 1..3，x=4,5 扩为 3..6，x=8 扩为 7..9，并集 1..9，即 `0 1 1 1 1 1 1 1 1 1 0 0`。于是：

- `open(A)`：腐蚀全 0，膨胀仍全 0。
- `close(A)`：对 1..9 再腐蚀，两端各缩一格，得 2..8，即 `0 0 1 1 1 1 1 1 1 0 0 0`。
- `open(close(A))`：2..8 腐蚀为 3..7，再膨胀回 2..8，保持不变。
- `close(open(A))`：全 0 仍是全 0。

所以 `open(close(A))` 为 2..8，`close(open(A))` 全 0，验证了开闭不可交换。

顺序选择：背景 1 像素白点为主就先开清除、再闭补洞；目标内部断裂/小洞为主就先闭连通、再开清噪。两类错误同时存在时通常“先开后闭”更稳妥，因为先闭可能把靠近目标的白点粘上去，后续开运算未必清得干净。

</details>

4. **调参与排错**：某文档图经 `GaussianBlur(5,5)` 后 Canny 得到 `edge_ratio=0.35`、连通域 1200 个，且轮廓断成多段。请给出排查顺序和至少两组可执行的参数调整方案，并说明为什么不能同时改高斯、阈值和形态学核。

<details>
<summary>参考答案与解题思路</summary>

先定位，不要同时改三处：

1. 确认输入是单通道灰度、`dtype=uint8`，并打印梯度幅值的 p50/p95/p99；`edge_ratio=0.35` 说明边太多，通常是阈值相对梯度幅值偏低，或图像纹理/噪点太重。
2. 先只动阈值：提高 `low` 与 `high`（例如从 50/150 提到 80/200 或 100/220），看 `edge_ratio` 和连通域数是否下降。
3. 再只动高斯：加大 `sigma` 或核（如 7×7、σ=1.5），看噪声碎边是否减少；注意峰值下降后阈值要重新对应。
4. 最后才动形态学：用 3×3 椭圆开运算去孤立碎点，再用小核闭运算连接 1~2 px 断口；核太大会把文字笔画切碎。
5. 若轮廓仍断，回到 Canny 降低 `high` 或 `low`，而不是继续加大闭运算。

两组示例方案：

- 方案 A（噪声/纹理多）：`GaussianBlur(7,7,1.5)` + `Canny(80, 200)`，`edge_ratio` 应明显下降；若细节丢失过多，再降到 `Canny(60, 180)`。
- 方案 B（边缘弱、断裂）：`GaussianBlur(5,5,1.0)` + `Canny(40, 120)`，然后 `MORPH_CLOSE`（3×3 椭圆）连接断口；观察是否把相邻文字粘在一起。

不能同时改三处，是因为 `edge_ratio` 与连通域数会一起变化，无法归因；工程上调参应一次只改一个变量，并保存对应中间图（blur、edges、clean）做 A/B 对比。

</details>

