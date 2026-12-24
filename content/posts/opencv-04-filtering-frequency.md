---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 4
series_title: OpenCV
tags: [OpenCV, 高斯滤波, 双边滤波, 傅里叶变换]
title: OpenCV 04 · 空间滤波、卷积可分离与双边保边
summary: 用程序员视角选滤波器：分清相关与卷积、默认边界，写对高斯/中值/双边调用，理解可分离加速与 PSNR，附选型脚本、排错命令与面试速答。
---

## 本章目标与前置知识

上一章把图像“摆正”了，但图像里的噪声和纹理不会自己消失。做去噪时，新手最常见的反应是“随便调个 `GaussianBlur` 试试”，结果要么噪点还在，要么文字和边缘先糊了；更隐蔽的是，手写滤波做对比时忘了 OpenCV 默认边界不是补零，边缘一整圈对不上；或者拿 `uint8` 直接参与卷积，负响应被截成 0，锐化变成单边。本章围绕**选型、调用契约、性能与验收**四件事，把线性滤波、中值/双边滤波和频域直觉串起来。

读完本章你应当能独立做到：

- 能按噪声类型选 `blur`、`GaussianBlur`、`medianBlur`、`bilateralFilter`，并写对每个函数的参数形态（元组还是单个奇数整数）。
- 能解释 `cv2.filter2D` 实际执行的是互相关而非严格卷积，知道何时要翻转核，以及默认边界 `BORDER_REFLECT_101` 的影响。
- 能解释高斯核可分离加速从 O(k²) 到 O(2k) 的原理，能用 `sepFilter2D`/`getGaussianKernel` 核对，并会用 PSNR 比较去噪结果。
- 能解释中值滤波为何抗椒盐、双边滤波为何保边，以及双边为什么去不掉椒盐、中值为什么抹掉细线。
- 能用 NumPy FFT 做一次频域低通、看懂中心化频谱，知道高斯低通与理想/盒式低通在振铃上的差别。
- 面试能答清互相关与卷积、滤波选型、边界模式、PSNR 锚点、`k ≈ 6σ+1` 与双边参数含义。

**前置知识**：第 01 章的采样定理与 `uint8` 饱和；基础概率方差与指数运算（推导可以先跳过，会看结论和手算即可）；能读写 Python 与 NumPy 数组。

## 程序员视角：这章用在哪

滤波是“图像进入算法之前的最后一道预处理”，也是很多产品效果的直接来源：手机美颜/磨皮用双边滤波保边去噪，摄像头夜景/监控用高斯或时域降噪，扫描/条码/文档先中值去椒盐黑点再二值化，医学影像与遥感会用频域滤波做条带去除或平滑，直播推流的降噪（如 FFmpeg 的 `hqdn3d`、`nlmeans`）也是同一类思想。模型侧同样绕不开：PyTorch 的 `Conv2d` 在实现上是互相关，所谓“卷积核”通常并不翻转；数据增强里的模糊、锐化、加噪也都在这一层。理解“滤波在频域做什么”，调参时就不再是碰运气。

常见技术栈里，Python 侧用 OpenCV 或 scikit-image；C++/嵌入式侧把 3×3、5×5 的滤波写成手写核或 SIMD/NEON；视频管线里 OpenCV 与 FFmpeg 混用；游戏/后处理在 shader 里做高斯模糊；工业视觉在相机端做预处理以省带宽。面试里问“会 OpenCV 吗”，滤波这块的高频题是：互相关与卷积的区别、为什么高斯可分离、中值和双边各适合什么噪声、边界默认是什么、PSNR 怎么算、双边为什么慢。

不做算法工程师，为什么还要看这些数学？因为很多参数选择背后就是尺度与频率：`k ≈ 6σ+1` 决定了核要开多大；O(k²) 变成 O(2k) 决定了 4K 视频能不能实时；双边滤波的“空间核 × 值域核”决定了它保边却怕椒盐；PSNR 的 3 dB 锚点让你能判断“提升 2 dB”到底值不值得多花一倍耗时。DFT 的公式与推导可以先跳过，但“中心是低频、外圈是高频、高斯低通不振铃”这条直觉值得记住。

要点：

- **文档/条码/票据**：先中值（3 或 5）去椒盐，再轻度高斯或直接二值化；中值核不能大于细笔画宽度。
- **美颜/美图**：双边滤波保边磨皮，`d` 控制邻域、`sigmaColor` 控制“多大灰度差算同色”、`sigmaSpace` 控制空间范围；`sigmaColor` 过大退化成普通高斯。
- **实时视频/嵌入式**：优先可分离高斯或盒式模糊；大核双边、大核中值会拖垮帧率；预览可先降分辨率。
- **排错顺序**：先看噪声类型（椒盐/高斯/混合）、再确认参数形态和边界、最后用 PSNR/肉眼比较；不要一上来就加核大小。
- **可以先跳过**：高斯公式推导、双边权重展开、DFT 求和式；先跑通完整脚本和选型实验，面试或调参卡住时再点开折叠块。

## 线性滤波：互相关、卷积与边界模式

自然图像的邻近像素高度相关（墙面、皮肤、天空平缓过渡），而噪声往往是高频孤立起伏。空间滤波用邻域像素的组合替换中心像素：**平滑处更平滑，孤立噪声被拉回**，代价是边缘也随之软化。

### 互相关 vs 严格数学卷积

很多教材含糊地把 `cv2.filter2D` 称作卷积，但它在定义上实际执行的是**互相关（Cross-Correlation）**：核不翻转，直接与邻域逐项相乘再求和。严格卷积则要先把核旋转 180°。两者唯一区别就在这个翻转；对于中心对称核（均值、高斯），旋转 180° 后完全不变，二者结果一致；但遇到**不对称方向核**，结论天差地别！

取左侧 3 列全 `0`、右侧 2 列全 `90` 的 5×5 块（中心 `f[2,2]=0`），施加核 `[[0,0,1],[0,0,1],[0,0,1]]/3`：

- **互相关**（`cv2.filter2D` 默认行为）：读取中心右侧一列（三个 `90`）→ 输出 **`90`**；
- **数学卷积**（核翻转 180°）：读取中心左侧一列（三个 `0`）→ 输出 **`0`**。

因此用 `filter2D` 实现严格卷积（如某些模板匹配/信号处理定义）时，务必先执行 `np.flip(kernel, axis=(0, 1))`。反过来，如果你是在实现神经网络里的“卷积层”，记住 PyTorch `Conv2d`、`cv2.filter2D` 做的都是互相关，训练出来的权重本来就是按互相关定义的，不要额外翻转。

### 边界填充模式

当滑动窗口伸出图像边缘时，必须定义界外虚拟像素。以一维序列 `abcdefgh` 左侧补 3 格为例：

| OpenCV 常量 | 左侧填充结果 | 含义与默认使用场景 |
| --- | --- | --- |
| `BORDER_CONSTANT` | `000abcdefgh` | 补常数（默认 0，易造人工暗边） |
| `BORDER_REPLICATE` | `aaaabcdefgh` | 复制边缘像素（`medianBlur` 内部默认） |
| `BORDER_REFLECT` | `cbaabcdefgh` | 镜像且重复边界像素 |
| `BORDER_REFLECT_101` | `dcbabcdefgh` | 镜像且**不重复**边界像素（`BORDER_DEFAULT`） |
| `BORDER_WRAP` | `fghabcdefgh` | 周期环绕 |

> [!WARNING]
> **`cv2.filter2D`、`blur`、`GaussianBlur`、`bilateralFilter` 默认均采用 `BORDER_DEFAULT`（即 `BORDER_REFLECT_101`），绝不是补零！** 若你手写滤波验证时补零，边缘几行几列逐像素比对必然全部对不上。`medianBlur` 内部使用 `BORDER_REPLICATE`，核对中值时又要换成复制边界。

### 均值滤波的噪声方差缩减与振铃缺陷

`k×k` 均值核对零均值、独立同分布、方差为 σ² 的噪声，会把输出标准差降为原来的 `1/k`。标准差 σ=18 时：3×3 后约 `6.0`，5×5 后约 `3.6`，7×7 后约 `2.57`。注意**边际收益递减**：把标准差再砍半需要把 k 翻倍，窗口面积暴增 4 倍！更糟糕的是，盒式核在频域对应二维 `sinc` 函数，具有正负交替的旁瓣，会在高对比度文字与条码边缘产生**振铃伪影（Ringing）**。完整方差推导与频率响应说明放在折叠块里。

<details>
<summary>数学推导（可选看）：互相关/卷积定义、均值滤波方差缩减与盒式核振铃</summary>

#### 互相关与卷积的定义

很多教材含糊地把 `cv2.filter2D` 称作卷积，但它在定义上实际执行的是**互相关（Cross-Correlation）**：

$$
g(x, y) = \sum_{i=-r}^{r}\sum_{j=-r}^{r} w(i, j)\,f(x + i, y + j)
$$

严格卷积（核先翻转 $180^\circ$）为：

$$
g(x, y) = \sum_{i=-r}^{r}\sum_{j=-r}^{r} w(i, j)\,f(x - i, y - j)
$$

两者唯一区别在于**卷积先把核旋转 $180^\circ$**。对于中心对称核（均值、高斯），旋转 $180^\circ$ 后完全不变，二者结果一致；但遇到**不对称方向核**，结论天差地别。取左侧 3 列全 `0`、右侧 2 列全 `90` 的 5×5 块（中心 `f[2,2]=0`），施加核 $w = \frac{1}{3}\begin{bmatrix}0 & 0 & 1\\ 0 & 0 & 1\\ 0 & 0 & 1\end{bmatrix}$：

- **互相关**（原样对齐）：读取中心右侧一列（三个 `90`）→ 输出 **`90`**；
- **数学卷积**（核翻转 $180^\circ$）：读取中心左侧一列（三个 `0`）→ 输出 **`0`**。

因此用 `filter2D` 实现严格卷积时，务必先执行 `np.flip(kernel, axis=(0, 1))`。

#### 均值滤波的方差缩减

$k\times k$ 均值核 $w = \frac{1}{k^2}\mathbf{1}_{k\times k}$ 假设观测值为 $y_t = s + n_t$，其中 $n_t$ 零均值、独立同分布、方差 $\sigma^2$。滤波输出期望 $E[g]=s$（无偏），方差为：

$$
\mathrm{Var}(g) = \left(\frac{1}{k^2}\right)^2 \sum_{t=1}^{k^2} \mathrm{Var}(n_t) = \frac{k^2\sigma^2}{k^4} = \frac{\sigma^2}{k^2} \implies \mathrm{SD}(g) = \frac{\sigma}{k}
$$

对于标准差 $\sigma=18$ 的高斯噪声：3×3 后降至 `6.0`，5×5 后降至 `3.6`，7×7 后降至 `2.57`。注意**边际收益递减**：把标准差再砍半需要把 $k$ 翻倍（窗口面积暴增 4 倍）！

#### 盒式核的振铃

盒式核在频域对应二维 `sinc` 函数（一维连续情形为矩形脉冲的傅里叶变换 $\mathrm{sinc}(u)=\sin(\pi u)/(\pi u)$，有正负交替的旁瓣）。当图像中存在高对比度阶跃（文字笔画、条码、细线）时，这些旁瓣会把能量“漏”到边缘两侧，形成一圈亮暗交替的振铃/光晕。高斯核的傅里叶变换仍是高斯，没有旁瓣，因此在同等平滑尺度下更不容易振铃。

</details>

## 高斯滤波、可分离加速与 `sigma` 经验公式

二维连续高斯核定义为：

$$
G(x, y) = \frac{1}{2\pi\sigma^2}\exp\!\left(-\frac{x^2 + y^2}{2\sigma^2}\right)
$$

离散截断后必须**重新归一化使核权重和严格为 1**，这样整体图像亮度才不会变暗。例如 σ=1 时 1×3 采样为 `[e^-0.5, 1, e^-0.5] = [0.6065, 1, 0.6065]`，和为 `2.2131`，归一化得 `[0.274, 0.452, 0.274]`。当 `cv2.GaussianBlur(img, (k, k), 0)` 传入 `sigmaX=0` 时，OpenCV 按经验公式自动推导：`sigma = 0.3 * ((k - 1) * 0.5 - 1) + 0.8`。

| `ksize` | 自动 σ | 反推经验 `k ≈ 6σ+1` 原理 | 典型视觉现象 |
| --- | --- | --- | --- |
| 3 | `0.8` | 1D 权重接近 `[1,2,1]/4` | 颗粒略减，肉眼几乎无差 |
| 5 | `1.1` | 半径 `r=2 ≈ 2σ` | 噪点变淡，边缘略软 |
| 7 | `1.4` | 半径 `r=3 ≈ 2.1σ` | 明显柔和，细小笔画可辨 |
| 15 | `2.6` | `±3σ` 外仅剩约 0.27% 能量 | 大面积发虚，文字模糊 |
| 31 | `5.0` | `6×5+1 = 31` | 仅剩色块轮廓 |

### 可分离卷积：O(k²) → O(2k)

利用指数律 `e^{-(x²+y²)/(2σ²)} = e^{-x²/(2σ²)} · e^{-y²/(2σ²)}`，二维高斯核可精确分解为两个一维核的外积 `G(x, y) = g(x)·g(y)`。于是可以先对每行做一次水平 1D 卷积写入行缓冲，再对每列做一次垂直 1D 卷积，每像素乘加次数从 **k² 骤降至 2k**。

```svg
<!-- caption: 图 4-1：二维高斯核可分离卷积分解流程与 k² vs 2k 计算量定量加速对比 -->
<svg viewBox="0 0 760 255" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-f4" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="255" rx="8" fill="var(--svg-bg)"/>

  <!-- 左：可分离两阶段流水线 -->
  <rect x="18" y="18" width="440" height="219" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="238" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">二维高斯可分离：1 次 2D → 2 次 1D（数学完全等价）</text>

  <!-- 朴素 2D 路径 -->
  <rect x="34" y="56" width="408" height="58" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="48" y="76" font-size="11" font-weight="600" fill="var(--svg-rose)">朴素 2D 卷积：每像素 k×k 次乘加</text>
  <rect x="48" y="84" width="60" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="78" y="99" text-anchor="middle" font-size="10" fill="var(--svg-ink)">原图 f</text>
  <text x="122" y="99" font-size="12" fill="var(--svg-rose)">∗</text>
  <rect x="136" y="84" width="66" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-rose)"/>
  <text x="169" y="99" text-anchor="middle" font-size="10" fill="var(--svg-rose)">G (k×k)</text>
  <line x1="210" y1="95" x2="242" y2="95" stroke="var(--svg-rose)" stroke-width="1.5" marker-end="url(#arr-f4)"/>
  <text x="336" y="99" text-anchor="middle" font-size="11" fill="var(--svg-ink)">k=31 → 961 次乘加/像素</text>

  <!-- 可分离路径 -->
  <rect x="34" y="128" width="408" height="94" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="48" y="148" font-size="11" font-weight="600" fill="var(--svg-green)">可分离卷积：先水平 1×k，再垂直 k×1（每像素 2k 次）</text>
  <rect x="46" y="164" width="54" height="38" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="73" y="187" text-anchor="middle" font-size="10" fill="var(--svg-ink)">原图 f</text>
  <line x1="104" y1="183" x2="124" y2="183" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-f4)"/>
  <rect x="128" y="170" width="64" height="26" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="160" y="187" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">gᵀ (1×k)</text>
  <line x1="196" y1="183" x2="216" y2="183" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-f4)"/>
  <rect x="220" y="164" width="58" height="38" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="249" y="181" text-anchor="middle" font-size="10" fill="var(--svg-ink)">行缓冲</text>
  <text x="249" y="194" text-anchor="middle" font-size="9" fill="var(--svg-muted)">tmp</text>
  <line x1="282" y1="183" x2="302" y2="183" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-f4)"/>
  <rect x="306" y="159" width="46" height="48" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="329" y="181" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-teal)">g</text>
  <text x="329" y="194" text-anchor="middle" font-size="9" fill="var(--svg-teal)">(k×1)</text>
  <line x1="356" y1="183" x2="376" y2="183" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-f4)"/>
  <rect x="380" y="164" width="48" height="38" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="404" y="187" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">输出</text>

  <!-- 右：每像素乘加数柱状对比 -->
  <rect x="476" y="18" width="266" height="219" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="609" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">每像素乘加次数对比</text>
  <line x1="504" y1="196" x2="726" y2="196" stroke="var(--svg-muted)" stroke-width="1.2"/>

  <!-- k=7: 49 vs 14 -->
  <rect x="520" y="186" width="20" height="10" fill="var(--svg-rose)"/>
  <text x="530" y="181" text-anchor="middle" font-size="9" fill="var(--svg-rose)">49</text>
  <rect x="544" y="193" width="20" height="3" fill="var(--svg-green)"/>
  <text x="554" y="188" text-anchor="middle" font-size="9" fill="var(--svg-green)">14</text>
  <text x="542" y="212" text-anchor="middle" font-size="10" fill="var(--svg-ink)">k=7</text>
  <text x="542" y="226" text-anchor="middle" font-size="9" fill="var(--svg-muted)">3.5×</text>

  <!-- k=15: 225 vs 30 -->
  <rect x="590" y="160" width="20" height="36" fill="var(--svg-rose)"/>
  <text x="600" y="155" text-anchor="middle" font-size="9" fill="var(--svg-rose)">225</text>
  <rect x="614" y="191" width="20" height="5" fill="var(--svg-green)"/>
  <text x="624" y="186" text-anchor="middle" font-size="9" fill="var(--svg-green)">30</text>
  <text x="612" y="212" text-anchor="middle" font-size="10" fill="var(--svg-ink)">k=15</text>
  <text x="612" y="226" text-anchor="middle" font-size="9" fill="var(--svg-muted)">7.5×</text>

  <!-- k=31: 961 vs 62 -->
  <rect x="660" y="64" width="20" height="132" fill="var(--svg-rose)"/>
  <text x="670" y="59" text-anchor="middle" font-size="9" fill="var(--svg-rose)">961</text>
  <rect x="684" y="187" width="20" height="9" fill="var(--svg-green)"/>
  <text x="694" y="182" text-anchor="middle" font-size="9" fill="var(--svg-green)">62</text>
  <text x="682" y="212" text-anchor="middle" font-size="10" fill="var(--svg-ink)">k=31</text>
  <text x="682" y="226" text-anchor="middle" font-size="9" fill="var(--svg-green)">15.5×</text>
</svg>
```

（若任意二维核矩阵 W 的奇异值分解秩为 1，同样可分离；但中值滤波与双边滤波均**不可分离**。）

<details>
<summary>数学推导（可选看）：二维高斯公式、指数分解与 5 抽头外积手算</summary>

#### 二维高斯与可分离性

二维连续高斯核定义为：

$$
G(x, y) = \frac{1}{2\pi\sigma^2}\exp\!\left(-\frac{x^2 + y^2}{2\sigma^2}\right)
$$

离散截断后必须**重新归一化使核权重和严格为 1**，这样整体图像亮度才不会变暗。例如 $\sigma=1$ 时 1×3 采样为 $[e^{-0.5}, 1, e^{-0.5}] = [0.6065, 1, 0.6065]$，和为 `2.2131`，归一化得 `[0.274, 0.452, 0.274]`。当 `cv2.GaussianBlur(img, (k, k), 0)` 传入 `sigmaX=0` 时，OpenCV 按经验公式自动推导：

$$
\sigma = 0.3\big((k - 1)\cdot 0.5 - 1\big) + 0.8
$$

利用指数律 $e^{-(x^2+y^2)/(2\sigma^2)} = e^{-x^2/(2\sigma^2)} \cdot e^{-y^2/(2\sigma^2)}$，二维高斯核可精确分解为两个一维核的外积 $G(x, y) = g(x)\,g(y)$：

$$
(f * G)(x, y) = \sum_{v} g(v)\left[\sum_{u} f(x - u, y - v)\,g(u)\right]
$$

先对每行做一次水平 1D 卷积写入行缓冲，再对每列做一次垂直 1D 卷积，每像素乘加次数从 $k^2$ 骤降至 $2k$。`cv2.sepFilter2D(img, -1, kx, ky)` 就是显式做这件事的 API。

#### 5 抽头高斯：从一维权重到二维外积

取 $\sigma=1$、$k=5$，一维权重为：

$$
g(x) = \frac{e^{-x^2/2}}{\sum_{t=-2}^{2} e^{-t^2/2}}, \qquad x=-2,-1,0,1,2
$$

分子依次是 $e^{-2}=0.1353$、$e^{-0.5}=0.6065$、$1$、$0.6065$、$0.1353$，和为 2.4838，归一化得 $g=[0.0545,\ 0.2442,\ 0.4026,\ 0.2442,\ 0.0545]$。二维核是外积 $G=g\,g^{T}$：

$$
G = \begin{bmatrix}
0.0030&0.0133&0.0219&0.0133&0.0030\\
0.0133&0.0596&0.0983&0.0596&0.0133\\
0.0219&0.0983&0.1621&0.0983&0.0219\\
0.0133&0.0596&0.0983&0.0596&0.0133\\
0.0030&0.0133&0.0219&0.0133&0.0030
\end{bmatrix}
$$

中心权重 $0.4026^2=0.1621$，四邻 $0.4026\times0.2442=0.0983$，对角 $0.2442^2=0.0596$；把 25 个数加起来严格为 1（归一化保证亮度不漂移）。

**一维脉冲手算**：一行 `[50, 50, 50, 200, 50, 50, 50]`（下标 0~6），5 抽头输出在 $i=2,3,4$ 处分别为：

- $i=2$：$0.0545\times50+0.2442\times50+0.4026\times50+0.2442\times200+0.0545\times50 = 86.63$；
- $i=3$：$0.0545\times50+0.2442\times50+0.4026\times200+0.2442\times50+0.0545\times50 = 110.39$；
- $i=4$：由对称性同样为 $86.63$。

一个 200 的单点被摊到三个位置，峰高从 200 降到 110.39。**二维脉冲**同理：全 50 背景、中心为 200 时，用外积核卷积后，中心输出为 $50+150\times0.1621=74.32$，四邻为 $50+150\times0.0983=64.75$，对角为 $50+150\times0.0596=58.95$。这正是可分离卷积的手算含义：先对每行按 $g$ 加权得到 86.63、110.39、86.63，再对每列按同一组权重加权，两次一维运算的合成权重就是 $G$；每像素由 $k^2=25$ 次乘加降为 $2k=10$ 次。

</details>

## 非线性滤波：中值抗椒盐与双边保边

### 中值滤波：顺序统计量与 50% 破坏点

中值滤波将 `k×k` 窗口内的像素排序后取正中值（第 `(k²+1)/2` 个）。这是一种**只关心排名、不关心极端数值大小**的顺序统计量，其理论破坏点高达 **50%**——5×5 窗口（25 个像素）只要污染点不超过 12 个，第 13 个依然来自干净像素。

**对比手算**：在均值为 `50` 的平坦区域混入单个极值坏点：

- 24 个 `50` + 1 个黑点 `0`：均值被拉低至 `1200/25 = 48.0`；中值稳如泰山为 **`50`**。
- 24 个 `50` + 1 个白点 `255`：均值被暴拉至 `1455/25 = 58.2`（白点杀伤力远大于黑点！）；中值仍为 **`50`**。

**3×3 混合块手算**（均值 vs 高斯 σ=0.8 vs 中值）：取窗口 `[[10,20,30],[40,100,60],[70,80,90]]`：

- 均值：`500/9 ≈ 55.56 → 56`；
- 高斯（σ=0.8：角点权重 `0.0571`、边点 `0.1248`、中心 `0.2725`）：`0.0571×200 + 0.1248×200 + 0.2725×100 = 63.63 → 64`；
- 中值：排序第 5 个值为 **`60`**。

但中值并非万能药：对零均值高斯噪声，样本中值的渐近方差为 `πσ²/(2n)`，统计效率仅为均值的 `2/π ≈ 63.7%`；更要注意，5×5 窗口扫过一条 **1~2 像素宽的细线**时，线像素仅占 20%~40%（少于半数），会被中值**彻底抹除**！经验规律：宽度小于 `k/2` 的细线和尖角都会被吃掉或削圆。

### 双边滤波（Bilateral Filter）：空间核 × 值域核

线性低通无法区分“噪声的高频”与“边缘的高频”：一视同仁地平均，就会把边缘也糊掉。**双边滤波**在空间高斯权重之外，再乘上一个衡量灰度相似度的**值域高斯权重**：

$$
w(p, q) = \exp\!\left(-\frac{\|p - q\|^2}{2\sigma_s^2}\right) \cdot \exp\!\left(-\frac{\lvert I(p) - I(q)\rvert^2}{2\sigma_r^2}\right), \qquad g(p) = \frac{\sum_q w(p,q)\,I(q)}{\sum_q w(p,q)}
$$

**数值直觉**：设中心点 p 灰度为 `50`，`sigma_s = 1, sigma_r = 10`，三个距离均为 1 的邻居（空间项均为 `e^-0.5 ≈ 0.6065`）：

- 邻居灰度 `50`：值域项 `e^0 = 1.0`，合成权重 `0.6065`（同侧平坦区正常平均）；
- 邻居灰度 `60`：值域项 `e^{-100/200} = 0.6065`，合成权重 `0.3679`（微弱噪声仍参与平滑）；
- 邻居灰度 `200`：值域项 `e^{-22500/200} = e^{-112.5} ≈ 1.4×10^-49`，合成权重近似 `0`（跨边缘像素权重归零，彻底隔断！）。

**参数失效边界**：

1. 若 `sigmaColor`（值域 σr）过大，值域项趋近 `1`，退化为普通高斯糊边；
2. 若 `sigmaColor` 过小，连噪声都因灰度差被拒绝平均，去噪失效；
3. **双边滤波对椒盐噪声无效**——在坏点自身位置 `q = p`，空间项和值域项均为 `1.0`，坏点永远牢牢锁死自己；邻域里也没有任何干净点能替换它；
4. 复杂度 `O(N·d²)` 且不可分离，大 `d` 会严重拖垮实时视频帧率。

<details>
<summary>数学推导（可选看）：双边权重公式、权重手算与中值统计效率</summary>

#### 双边滤波公式

线性低通无法区分“噪声的高频”与“边缘的高频”。**双边滤波**在空间高斯权重之外，再乘上一个衡量灰度相似度的**值域高斯权重**：

$$
w(p, q) = \exp\!\left(-\frac{\|p - q\|^2}{2\sigma_s^2}\right) \cdot \exp\!\left(-\frac{\lvert I(p) - I(q)\rvert^2}{2\sigma_r^2}\right), \qquad g(p) = \frac{\sum_q w(p,q)\,I(q)}{\sum_q w(p,q)}
$$

**数值直觉**：设中心点 $p$ 灰度为 `50`，$\sigma_s = 1, \sigma_r = 10$，三个距离均为 1 的邻居（空间项均为 $e^{-0.5} \approx 0.6065$）：

- $q_1$（灰度 `50`）：值域项 $e^0 = 1.0 \implies w = 0.6065$（同侧平坦区正常平均）；
- $q_2$（灰度 `60`）：值域项 $e^{-100/200} = 0.6065 \implies w = 0.3679$（微弱噪声仍参与平滑）；
- $q_3$（灰度 `200`）：值域项 $e^{-22500/200} = e^{-112.5} \approx 1.386\times 10^{-49} \implies w \approx 8.409\times 10^{-50}$（跨边缘像素权重归零，彻底隔断！）。

#### 中值滤波的统计效率与破坏点

中值滤波将 $k\times k$ 窗口内的像素排序后取正中值（第 $(k^2+1)/2$ 个）。这是一个只关心排名、不关心极端数值大小的顺序统计量，其理论破坏点高达 **50%**：对 $n=k^2$ 个样本，要改变中值必须污染超过一半的样本，最多可容忍 $\lfloor (n-1)/2 \rfloor$ 个坏点；25 个像素的 5×5 窗口可容忍 12 个坏点（$12 < 25/2$），第 13 个仍来自干净像素。

对零均值高斯噪声，样本中值的渐近方差为：

$$
\mathrm{Var}(\mathrm{median}) \approx \frac{\pi \sigma^2}{2n}
$$

而样本均值的方差为 $\sigma^2/n$，因此中值相对均值的统计效率为 $2/\pi \approx 63.7\%$：同样长度的窗口，中值对高斯噪声的平滑效果不如均值/高斯。更要注意，5×5 窗口扫过一条 1~2 像素宽的细线时，线像素仅占 20%~40%（少于半数），会被中值彻底抹除；经验规律是宽度小于 $k/2$ 的细线和尖角都会被吃掉或削圆。

#### 参数失效边界

① 若 $\sigma_r$ 过大，值域项趋近 `1`，退化为普通高斯糊边；② 若 $\sigma_r$ 过小，连噪声都因灰度差被拒绝平均，去噪失效；③ **双边滤波对椒盐噪声无效**——在坏点自身位置 $q=p$，空间项和值域项均为 `1.0`，坏点永远牢牢锁死自己；④ 复杂度 $O(Nd^2)$ 且不可分离，大 `d` 会严重拖垮实时视频帧率。

</details>

## 二维 DFT 频谱直观与高/低通滤波

空间域的“局部平滑/锐化”在频域中有极其简洁的几何解释。二维离散傅里叶变换（DFT）将图像分解为不同频率与方向的平面波叠加：把图像从“像素亮度”变成“每个频率成分的复振幅”。公式放在折叠块里，主流程只需要建立四幅画面：

1. **频谱中心是低频（DC 分量）**：代表全图平均亮度与大面积缓变背景；通过 `np.fft.fftshift`（或交换象限）把零频移到中心。
2. **外围是高频**：锐利边缘、细密纹理与随机噪声。
3. **亮线的方向**：频谱中一条亮线对应空间域中与其**垂直**的强边缘或条纹结构；周期性纹理会在对应频率处出现亮点。
4. **滤波就是给频谱乘掩膜**：低通保留中心、压掉外圈；高通挖掉中心、保留外圈。由卷积定理，空间域卷积等价于频域逐点相乘。

- **理想低通**（硬圆盘截止 `D ≤ D0`）：频域是阶跃，空间域对应 `sinc` 型响应，必然出现**振铃**；
- **高斯低通**：傅里叶变换仍是高斯，没有旁瓣，绝不振铃；在 `ω = 1/σ` 处增益约 `0.607`，`ω = 3/σ` 处只剩约 `0.011`，能量衰减很快；
- **高通滤波**（挖空中心低频）：保留边缘与噪声轮廓，可用于锐化或高频增强。

```svg
<!-- caption: 图 4-2：双边滤波跨边缘截断权重机理与二维 DFT 频谱中心化低/高通滤波示意图 -->
<svg viewBox="0 0 760 255" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="255" rx="8" fill="var(--svg-bg)"/>

  <!-- 左：双边滤波空间 × 值域 -->
  <rect x="18" y="18" width="388" height="219" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="212" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">双边滤波：空间核 × 值域核 = 跨边缘截断</text>

  <!-- 空间核 -->
  <text x="80" y="64" text-anchor="middle" font-size="11" fill="var(--svg-muted)">空间高斯 w_s</text>
  <path d="M36,120 Q56,118 80,68 Q104,118 124,120 Z" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="139" y="99" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">×</text>

  <!-- 阶跃输入与值域核 -->
  <text x="200" y="64" text-anchor="middle" font-size="11" fill="var(--svg-muted)">值域核 w_r（边缘）</text>
  <polyline points="154,116 202,116 202,76 246,76" fill="none" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="3 2"/>
  <path d="M154,74 L202,74 L202,120 L246,120 Z" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="261" y="99" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">=</text>

  <!-- 最终核（右半归零） -->
  <text x="330" y="64" text-anchor="middle" font-size="11" fill="var(--svg-green)">有效权重 w(p,q)</text>
  <path d="M278,120 Q304,118 326,68 L326,120 L378,120 Z" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <circle cx="320" cy="76" r="3.5" fill="var(--svg-rose)"/>
  <text x="310" y="135" text-anchor="middle" font-size="10" fill="var(--svg-green)">同侧正常平滑</text>
  <text x="358" y="113" text-anchor="middle" font-size="10" fill="var(--svg-rose)">权重≈0</text>

  <!-- 底部选型速记 -->
  <rect x="34" y="150" width="356" height="72" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="46" y="169" font-size="11" font-weight="600" fill="var(--svg-ink)">滤波器选型决策速查：</text>
  <text x="46" y="187" font-size="10" fill="var(--svg-ink)">• 孤立黑白点（椒盐） → 中值 medianBlur(img, 5)（不可用双边！）</text>
  <text x="46" y="203" font-size="10" fill="var(--svg-ink)">• 高斯颗粒噪声       → 高斯 GaussianBlur(img, (5,5), 0)</text>
  <text x="46" y="218" font-size="10" fill="var(--svg-ink)">• 高斯噪声 + 强保边  → 双边 bilateralFilter(img, 9, 75, 75)（较慢）</text>

  <!-- 右：二维 DFT 频谱与滤波掩膜 -->
  <rect x="424" y="18" width="318" height="219" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="583" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">二维 DFT 中心化频谱与滤波</text>

  <!-- 低通示意 -->
  <rect x="448" y="64" width="114" height="114" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <circle cx="505" cy="121" r="28" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <circle cx="505" cy="121" r="4" fill="var(--svg-green)"/>
  <text x="505" y="106" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">保留低频</text>
  <text x="505" y="169" text-anchor="middle" font-size="9" fill="var(--svg-muted)">压制高频(边缘/噪声)</text>
  <text x="505" y="196" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">低通滤波 (LPF)</text>
  <text x="505" y="212" text-anchor="middle" font-size="10" fill="var(--svg-muted)">平滑、去噪、模糊</text>

  <!-- 高通示意 -->
  <rect x="598" y="64" width="114" height="114" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <circle cx="655" cy="121" r="28" fill="var(--svg-surface-alt)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <circle cx="655" cy="121" r="4" fill="var(--svg-rose)"/>
  <text x="655" y="125" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">挖空DC</text>
  <text x="655" y="84" text-anchor="middle" font-size="9" fill="var(--svg-accent)">保留高频</text>
  <text x="655" y="196" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">高通滤波 (HPF)</text>
  <text x="655" y="212" text-anchor="middle" font-size="10" fill="var(--svg-muted)">边缘、细节、锐化</text>
</svg>
```

<details>
<summary>数学推导（可选看）：二维 DFT 定义、卷积定理、高斯傅里叶变换与 4 点 DFT 手算</summary>

#### 二维 DFT 与频谱中心化

二维离散傅里叶变换（DFT）将图像分解为不同频率与方向的平面波叠加：

$$
F(u, v) = \sum_{x=0}^{W-1}\sum_{y=0}^{H-1} I(x, y)\,\exp\!\left(-j 2\pi\left(\frac{ux}{W} + \frac{vy}{H}\right)\right)
$$

通过 `np.fft.fftshift`（或交换象限）将零频（直流分量 DC，代表全图平均亮度）移至频谱中心后：

- **中心低频区**：天空、墙面等大面积缓慢变化；
- **外围高频区**：锐利边缘、细密纹理与随机噪声；
- **亮线方向**：与空间域中的强边缘或条纹方向**垂直**。

#### 卷积定理与低通响应

由**卷积定理** $\mathcal{F}(f * h) = F(u,v)\cdot H(u,v)$，空间域卷积等价于频域逐点相乘：

- **理想低通**（硬圆盘截止 $D \le D_0$）→ 频域阶跃导致空间 `sinc` 振铃；
- **高斯低通** $H(\omega) = e^{-\sigma^2\omega^2/2}$ → **傅里叶变换仍是高斯**，无任何旁瓣，绝不振铃！（$\omega = 1/\sigma \to 0.607$，$\omega = 3/\sigma \to 0.011$）
- **高通滤波**（挖空中心低频）→ 仅保留边缘与噪声轮廓。

#### 4 点 DFT 手算

取 $N=4$ 的实序列 $x=[10,20,30,40]$，按定义 $F(k)=\sum_{n=0}^{3}x[n]e^{-j2\pi kn/4}$ 计算：

- $k=0$：指数全为 1，$F(0)=10+20+30+40=100$，即直流分量，等于均值 25 的 4 倍；
- $k=1$：$e^{-j\pi n/2}$ 依次为 $1,-j,-1,j$，故 $F(1)=10-20j-30+40j=-20+20j$，$|F(1)|=\sqrt{20^2+20^2}\approx28.28$；
- $k=2$：$e^{-j\pi n}$ 依次为 $1,-1,1,-1$，故 $F(2)=10-20+30-40=-20$，$|F(2)|=20$；
- $k=3$：$F(3)=-20-20j$，与 $F(1)$ 共轭，$|F(3)|\approx28.28$。

幅度谱为 $[100,\ 28.28,\ 20,\ 28.28]$；实序列满足 $F(N-k)=F^*(k)$，幅度谱关于 Nyquist 对称。作为对照，把输入换成快交替序列 $[40,10,40,10]$，则 $F(0)=100$、$F(1)=0$、$F(2)=60$、$F(3)=0$：能量几乎全落在 $k=2$ 的 Nyquist 频率上。这正是“高频 = 快速交替的纹理/边缘”，做 `fftshift` 后它们对应频谱图的外圈；直流与缓变背景则集中在中心。

</details>

### 衡量去噪质量：PSNR 锚点

评估去噪效果常使用均方误差 MSE 与峰值信噪比 **PSNR**（务必先转 `float64` 再平方，`uint8` 的 `255² = 65025` 会溢出回绕）：

$$
\mathrm{MSE} = \frac{1}{N}\sum_{x,y}(I - K)^2, \qquad \mathrm{PSNR} = 10\log_{10}\!\left(\frac{255^2}{\mathrm{MSE}}\right) = 20\log_{10}\!\left(\frac{255}{\sqrt{\mathrm{MSE}}}\right)
$$

三个实用锚点：① `RMSE=5` 时 PSNR 为 `20log10(51) ≈ 34.15 dB`；② PSNR 提升 2 dB 等价于 MSE 降至 `10^-0.2 ≈ 0.6310` 倍（误差能量砍掉约 36.9%）；③ 两图完全相同（MSE 为 0）时，PSNR 定义为 `+inf` 而非 `0`。反过来，PSNR 提升 3 dB 约等于 MSE 减半、RMSE 降为 0.707 倍——这就是工程上“每 3 dB 能量减半”的来源。注意 PSNR 只看像素误差，不直接代表文字可读性或检测指标，验收时还要结合下游任务和视觉特写。

## 数值算例：可分离高斯、双边权重与边界填充

公式只有代入数字才会暴露“量级直觉”。下面几组算例分别核对高斯可分离、双边保边、边界填充与 DFT 频谱，所有数值都可手算复现。

### 5 抽头高斯：从一维权重到二维外积

取 σ=1、k=5，一维权重为 `[0.0545, 0.2442, 0.4026, 0.2442, 0.0545]`，二维核是外积（完整矩阵与归一化过程见折叠块）。**一维脉冲手算**：一行 `[50,50,50,200,50,50,50]`（下标 0~6），5 抽头输出在 `i=2,3,4` 处分别为：

- `i=2`：`0.0545×50 + 0.2442×50 + 0.4026×50 + 0.2442×200 + 0.0545×50 = 86.63`；
- `i=3`：`0.0545×50 + 0.2442×50 + 0.4026×200 + 0.2442×50 + 0.0545×50 = 110.39`；
- `i=4`：由对称性同样为 `86.63`。

一个 200 的单点被摊到三个位置，峰高从 200 降到 110.39。**二维脉冲**同理：全 50 背景、中心为 200 时，中心输出 `74.32`，四邻 `64.75`，对角 `58.95`。这正是可分离卷积的手算含义：先对每行按一维权重加权，再对每列按同一组权重加权；每像素由 `k²=25` 次乘加降为 `2k=10` 次。

### 双边滤波：加权平均手算

设中心像素 p 灰度 50，`sigma_s=1`、`sigma_r=10`。为便于手算，只取中心与 4 个轴向邻居（4 个对角邻居的贡献同理，不改变结论）：

| 邻居 (dx,dy) | 灰度 | 空间项 | 值域项 | 合成权重 | 权重×灰度 |
| --- | --- | --- | --- | --- | --- |
| (0,0) | 50 | 1.0000 | 1.000000 | 1.0000 | 50.00 |
| (1,0) | 50 | 0.6065 | 1.000000 | 0.6065 | 30.33 |
| (0,1) | 60 | 0.6065 | 0.606531 | 0.3679 | 22.07 |
| (-1,0) | 200 | 0.6065 | 约 0 | 约 0 | 0.00 |
| (0,-1) | 48 | 0.6065 | 0.980199 | 0.5945 | 28.54 |

权重和为 `1 + 0.6065 + 0.3679 + 0 + 0.5945 = 2.5689`，加权和为 `130.94`，输出 `130.94/2.5689 ≈ 50.97`。若只用空间高斯（即普通高斯滤波），权重和变成 `1 + 4×0.6065 = 3.426`，加权和 `267.13`，输出约 `77.97`——那个 200 的强边缘邻居把结果整个拉高了 27 个灰度级。双边滤波把跨边缘的邻居权重压到 `e^-112.5` 量级（约 `8.4×10^-50`），于是输出几乎就是同侧邻居的加权平均，边缘被保住而平坦处仍被平滑。

### 边界填充：同一行、同一个核，五种结果

取一行灰度 `[10, 20, 30, 40, 50]`，用 5 抽头均值滤波（权重均为 `1/5`），求**最左端像素**的输出。它需要窗口 `[x_-2, x_-1, 10, 20, 30]`，左侧两格由边界模式决定：

| 边界模式 | 左侧补 2 格 | 像素 0 的 5 点窗口 | 均值 |
| --- | --- | --- | --- |
| `BORDER_CONSTANT`（值 0） | `0, 0` | `0, 0, 10, 20, 30` | **12** |
| `BORDER_REPLICATE` | `10, 10` | `10, 10, 10, 20, 30` | **16** |
| `BORDER_REFLECT` | `20, 10` | `20, 10, 10, 20, 30` | **18** |
| `BORDER_REFLECT_101`（默认） | `30, 20` | `30, 20, 10, 20, 30` | **22** |
| `BORDER_WRAP` | `40, 50` | `40, 50, 10, 20, 30` | **30** |

同一个核、同一行输入，最左端输出从 12 变到 30，相差 18 个灰度级。OpenCV 的 `filter2D`、`blur`、`GaussianBlur`、`bilateralFilter` 默认使用 `BORDER_DEFAULT`，即 `BORDER_REFLECT_101`，所以该算例的正确答案是 **22**，而不是补零的 12。自己手写滤波做逐像素核对时，若忘了这一点，图像最外一圈（对 k=5 是上下左右各 2 行/列）必然对不上；`medianBlur` 内部则使用 `BORDER_REPLICATE`，核对中值滤波时又该换成 16。二维时两个方向分别填充，例如左上角像素会同时用到行、列两次镜像。

### 4 点 DFT 手算

对 `x=[10,20,30,40]`，按 DFT 定义手算得到：

| `k` | 0 | 1 | 2 | 3 |
| --- | --- | --- | --- | --- |
| `F(k)` | `100` | `-20+20j` | `-20` | `-20-20j` |
| 幅度 | `100` | `28.28` | `20` | `28.28` |

直流分量等于均值 25 的 4 倍；`F(3)` 与 `F(1)` 共轭，幅度谱关于 Nyquist 对称。把输入换成快交替序列 `[40,10,40,10]`，则 `F(0)=100`、`F(1)=0`、`F(2)=60`、`F(3)=0`：能量几乎全落在 `k=2` 的 Nyquist 频率上，直观说明“高频 = 快速交替的纹理/边缘”。逐项计算过程见折叠块。

## 完整可运行代码与预期输出

```python
import cv2
import numpy as np


def psnr_db(a: np.ndarray, b: np.ndarray) -> float:
    diff = a.astype(np.float64) - b.astype(np.float64)
    mse = float(np.mean(diff ** 2))
    if mse == 0.0:
        return float("inf")
    return float(20.0 * np.log10(255.0 / np.sqrt(mse)))


def main() -> None:
    # 1. 验证不对称核下“相关 (filter2D)”与“严格卷积”的差异
    step = np.zeros((5, 5), dtype=np.float32)
    step[:, 3:] = 90.0
    asym_k = np.array([[0, 0, 1], [0, 0, 1], [0, 0, 1]], dtype=np.float32) / 3.0
    corr_val = cv2.filter2D(step, -1, asym_k)[2, 2]
    conv_val = cv2.filter2D(step, -1, np.flip(asym_k))[2, 2]
    print(f"asym kernel at center: correlation={corr_val:.1f}, convolution={conv_val:.1f}")

    # 2. 验证高斯核可分离性与手动 3×3 块计算
    k1d = cv2.getGaussianKernel(5, 1.1)
    k2d = k1d @ k1d.T
    print(f"Gaussian 5x5 sum={k2d.sum():.6f}, center={k2d[2, 2]:.4f}")

    patch = np.array([[10, 20, 30], [40, 100, 60], [70, 80, 90]], dtype=np.uint8)
    print(f"patch mean={cv2.blur(patch, (3,3))[1,1]}, gauss={cv2.GaussianBlur(patch, (3,3), 0)[1,1]}, median={cv2.medianBlur(patch, 3)[1,1]}")

    # 3. 验证混合噪声（σ=18 高斯 + 2% 椒盐）下不同滤波器 PSNR
    rng = np.random.default_rng(42)
    clean = np.full((240, 320), 120, dtype=np.uint8)
    cv2.rectangle(clean, (80, 60), (240, 180), 210, -1)

    noisy = np.clip(clean.astype(np.float32) + rng.normal(0, 18, clean.shape), 0, 255).astype(np.uint8)
    sp = rng.random(clean.shape)
    noisy[sp < 0.01] = 0
    noisy[sp > 0.99] = 255

    g_out = cv2.GaussianBlur(noisy, (5, 5), 0)
    m_out = cv2.medianBlur(noisy, 5)
    b_out = cv2.bilateralFilter(noisy, 9, 75, 75)
    print(f"PSNR(dB) -> noisy={psnr_db(clean, noisy):.2f}, gauss={psnr_db(clean, g_out):.2f}, "
          f"median={psnr_db(clean, m_out):.2f}, bilateral={psnr_db(clean, b_out):.2f}")

    # 4. 二维 DFT 频域高斯低通滤波
    f = np.fft.fftshift(np.fft.fft2(noisy.astype(np.float32)))
    h, w = noisy.shape
    yy, xx = np.ogrid[:h, :w]
    d2 = (yy - h / 2.0) ** 2 + (xx - w / 2.0) ** 2
    lpf = np.exp(-d2 / (2.0 * 35.0 ** 2))
    restored = np.clip(np.real(np.fft.ifft2(np.fft.ifftshift(f * lpf))), 0, 255).astype(np.uint8)
    print(f"DFT Gauss LPF PSNR={psnr_db(clean, restored):.2f} dB, DC_mag={np.abs(f[h//2, w//2]):.0f}")

    # 5. 可分离卷积与原 GaussianBlur 一致性检查
    sep_out = cv2.sepFilter2D(clean, -1, k1d, k1d)
    g5 = cv2.GaussianBlur(clean, (5, 5), 1.1)
    print(f"sepFilter2D == GaussianBlur max_diff={int(np.max(np.abs(sep_out.astype(int)-g5.astype(int))))}")


if __name__ == "__main__":
    main()
```

预期输出如下（下列数值为原稿参考值；OpenCV/NumPy 版本、随机流与核生成规则都可能让 `center` 与 PSNR 有出入，复跑请以本机为准，重点核对行为）：

```text
asym kernel at center: correlation=90.0, convolution=0.0
Gaussian 5x5 sum=1.000000, center=0.1322
patch mean=56, gauss=64, median=60
PSNR(dB) -> noisy=19.86, gauss=26.32, median=30.08, bilateral=21.14
DFT Gauss LPF PSNR=25.91 dB, DC_mag=11202840
sepFilter2D == GaussianBlur max_diff=0
```

（说明：在混合了 2% 椒盐噪声的图上，`medianBlur(5)` 的 PSNR 通常最高；双边对椒盐不敏感、高斯也会被极值拖累，具体领先幅度取决于参数与图像内容。去掉椒盐、只留高斯噪声后排名还会变化，建议本地复跑观察并记录，不要背具体数字。`DFT Gauss LPF` 用来演示频域低通：它不知道哪里是边缘，PSNR 通常不如保边/中值方法；频域滤波的价值在于“按频率设计”，不是通用去噪银弹。）

## 面试高频与速查

**Q：`cv2.filter2D` 是卷积还是互相关？深度学习里的卷积呢？**
A：`cv2.filter2D` 按定义执行互相关（核不翻转）；数学卷积要把核旋转 180°。对称核（均值、高斯）两者结果相同，不对称核必须先 `np.flip(kernel, axis=(0,1))` 才能得到严格卷积。PyTorch `Conv2d` 也是互相关，训练权重按这个定义学得，不需要也不会翻转。

**Q：均值/高斯/中值/双边，各自适合什么噪声？**
A：高斯颗粒噪声用 `GaussianBlur`（或 `blur` 求快）；椒盐（孤立黑白点）用 `medianBlur`；需要保边的高斯噪声用 `bilateralFilter`；混合噪声里若有明显椒盐，先中值再考虑轻度高斯；双边不能去椒盐（坏点自身权重为 1），中值对高斯噪声效率只有均值的大约 63.7%。没有“最好”的滤波器，只有和噪声类型、边缘要求、耗时预算匹配的滤波器。

**Q：`filter2D`、`blur`、`GaussianBlur`、`bilateralFilter` 的默认边界是什么？手写滤波为什么边缘对不上？**
A：默认是 `BORDER_DEFAULT`，即 `BORDER_REFLECT_101`（镜像但不重复边界像素）；`medianBlur` 内部用 `BORDER_REPLICATE`。手写滤波通常下意识补零（`BORDER_CONSTANT`），于是最外 `k/2` 圈结果全错。验证时用同样的 `borderType`，或直接调用 `cv2.copyMakeBorder` 显式填充。

**Q：高斯滤波为什么能加速？能加速多少？**
A：二维高斯核可分解为两个一维核的外积（指数函数把 x²+y² 拆成 x² 与 y² 的乘积），先水平 1D 再垂直 1D，每像素乘加从 `k²` 降到 `2k`，加速比约为 `k/2`：k=7 约 3.5 倍、k=15 约 7.5 倍、k=31 约 15.5 倍。`cv2.GaussianBlur` 内部就按可分离实现，`sepFilter2D` 可显式做；双边和中值不可分离。

**Q：`GaussianBlur` 的 `sigma=0` 是什么意思？核该开多大？**
A：`sigmaX=0` 时按 `sigma = 0.3*((k-1)*0.5 - 1) + 0.8` 自动推导：k=3→0.8、k=5→1.1、k=7→1.4、k=15→2.6。反过来想让 `±3σ` 的截断误差够小，通常取 `k ≈ 6σ+1`（向上取奇数），例如 σ=5 时 k=31。`ksize=(0,0)` 则必须显式给 `sigmaX`/`sigmaY`，否则报错；ksize 为偶数直接断言失败。

**Q：中值滤波为什么能抗椒盐？核是不是越大越好？**
A：中值是顺序统计量，只看排名不看极端值；5×5 窗口需要超过一半（≥13 个）被污染才能改变中值，所以破坏点高达 50%。但核越大，细线、尖角、小目标越容易被当噪声抹掉（宽度小于 k/2 的线条会被吃掉），且计算量随 k² 增长；文档/条码通常 k=3 或 5，按笔画宽度选。

**Q：双边滤波为什么保边？为什么去不掉椒盐？参数怎么调？**
A：双边权重 = 空间高斯 × 值域高斯；跨边缘的邻居灰度差大，值域项趋近 0，不参与平均，所以边缘保留。椒盐坏点在 `q=p` 处两项权重都是 1，无法被替换；邻域中若用坏点去平均也会污染他人。`d` 是邻域直径，`sigmaColor` 决定“多大灰度差算同色”，`sigmaSpace` 决定空间范围；`sigmaColor` 过大退化为高斯、过小去噪失效，`d` 越大越慢。

**Q：PSNR 怎么定义？+3 dB 意味着什么？**
A：`MSE = mean((I-K)²)`（先转浮点，避免 `uint8` 平方溢出），`PSNR = 10·log10(255²/MSE) = 20·log10(255/RMSE)`。PSNR 每提升 3 dB，MSE 约降为原来的一半（`10^-0.3 ≈ 0.501`），RMSE 降为约 0.708；RMSE=5 时 PSNR≈34.15 dB；两图完全相同时 PSNR 定义为 `+inf`。PSNR 只看像素误差，不直接代表 OCR/检测效果，需结合下游指标。

**Q：二维 DFT 频谱中心为什么是低频？亮线方向代表什么？为什么理想低通会振铃而高斯低通不会？**
A：`fftshift` 把零频（DC，全图平均亮度）移到中心，大面积缓变背景因此集中在中心，外圈是边缘/纹理/噪声等高频率。空间域中与某方向垂直的强边缘会在频谱中形成垂直于边缘方向的亮线；周期纹理会在对应频率位置出现亮点。低通就是保留中心、压外圈，高通反之。理想低通在频域是硬截断（矩形/圆盘），其空间域响应是 `sinc` 型，有正负交替旁瓣，卷积后会在高对比边缘两侧产生亮暗波纹；高斯函数的傅里叶变换仍是高斯，频域平滑过渡、没有旁瓣，所以不振铃。盒式均值核同样有 `sinc` 旁瓣，也容易在文字/条码边缘振铃。

**Q：手写/自定义核时，`ddepth` 和核的 dtype 要注意什么？**
A：`filter2D` 的 `ddepth=-1` 表示输出与输入同深度；`uint8` 输入配带负数的核时，负响应会被饱和成 0（例如 `[-1,0,1]` 边缘响应只剩一侧），所以锐化/求导要用 `cv2.CV_32F` 或 `CV_64F`，显示时再 `convertScaleAbs`。核本身用 `np.float32`；`GaussianBlur` 的核由函数生成、自动归一化，手写核要保证和为 1。

**一句话记住**：

- `filter2D` 是互相关；要严格卷积先翻转核；默认边界 `BORDER_REFLECT_101`，不是补零。
- 椒盐用中值、高斯用高斯、保边用双边、混合先中值；中值怕细线，双边怕椒盐且慢。
- 高斯可分离 `O(k²)→O(2k)`，`k ≈ 6σ+1`；`sigma=0` 走自动经验式。
- PSNR +3 dB ≈ MSE 减半；`uint8` 算 MSE 要先转浮点；`-1` 深度配负核会截断负值。
- DFT：中心低频、外圈高频；理想/盒式低通有 sinc 旁瓣会振铃，高斯低通不振铃。

## 常见坑与失效场景

| API 调用 | 输入约束 | 返回值 | 静默坑与修复策略 |
| --- | --- | --- | --- |
| `cv2.blur(img, (k, k))` | 元组 `(k, k)` | 同形状/dtype | 传整数 `5` 报错；默认边界 `REFLECT_101` 非补零；强边缘易振铃 |
| `cv2.GaussianBlur(img, (k,k), s)` | `k` 正奇数或 `(0,0)`；`s` 为 `sigmaX` | 同形状/dtype | 第 2 参数是元组、第 3 参数是 `sigmaX`；`k` 偶数直接断言；`(0,0)` 且 `s=0` 报错；`sigmaY=0` 表示等于 `sigmaX` |
| `cv2.medianBlur(img, k)` | **`k` 是单个奇数整数** | 同形状/dtype | 最易错写成 `(5,5)` 报错！大核通常仅支持 `uint8`；边界内部用 `REPLICATE`；核大于细线宽度会吃掉线条 |
| `cv2.bilateralFilter(img, d, sc, ss)` | 8 位或 32 位 1/3 通道 | 同形状/dtype | 去不掉椒盐噪声；`sc` 过大退化为高斯；视频循环用大 `d` 严重掉帧；`d=0` 时由 `sigmaSpace` 推直径 |
| `cv2.filter2D(img, ddepth, k)` | `ddepth=-1` 保持原深度 | 同形状、`ddepth` | 做**相关**不翻转核；核含负数时 `uint8` 会截断负值到 0（应传 `CV_32F`）；核量纲/归一化要自己保证 |
| `cv2.sepFilter2D(img, ddepth, kx, ky)` | `kx`、`ky` 为 1D 核 | 同形状、`ddepth` | 两个核都要传；边界默认 `REFLECT_101`；手写 `ky` 维度反了会报错或结果异常；结果与 `GaussianBlur` 对照可验证 |
| `cv2.getGaussianKernel(ksize, sigma)` | 奇数 `ksize`；`sigma≤0` 自动 | `(k, 1)` 列向量 | 返回一维列向量，拼二维要 `k @ k.T`；`ksize` 偶数断言；`sigma=0` 用自动经验式 |
| `cv2.copyMakeBorder(src, top, bottom, left, right, bt)` | 四边顺序 `top,bottom,left,right` | 新数组 | 参数顺序写成 `left,right,top,bottom` 常见；`BORDER_CONSTANT` 需 `value`；手写滤波核对时与 API 的 `borderType` 保持一致 |
| `cv2.PSNR` / 自写 PSNR | 必须先转浮点 | float (dB) | `uint8` 差值平方会溢出回绕；完全相同返回 `inf` 而非 `0`；`cv2.PSNR` 要求两图同尺寸同类型 |
| `cv2.filter2D` 的核尺寸 | 奇数尺寸（锚点在中心） | 同形状 | 偶数核默认锚点偏半格，边界不对称；核未归一化会让整体亮度漂移 |
| `cv2.medianBlur` 与 `float32` | 大核通常仅支持 `uint8` | 同形状/dtype | 对浮点图用大核可能断言；先缩放/转 `uint8` 或改用其他保边滤波 |

> [!CAUTION]
> 不要用“看起来更平滑”来判断去噪好坏：过度平滑会把小目标、细线、文字笔画一起抹掉，PSNR 可能更高但业务指标更差。测试集里至少要放一张有文字/边缘/小目标的图，并同时记录 PSNR、耗时和下游任务指标。

### 排错命令与定位步骤

遇到“去噪没效果、边缘全糊、PSNR 不升反降、手写滤波边缘对不上”，按“参数形态 → 核与边界 → 噪声类型 → 指标与视觉”的顺序定位：

```bash
# 1) 版本与核形态：确认 1D 高斯核的形状、归一化与自动 sigma
python -c "import cv2, numpy as np; print('cv2', cv2.__version__); g=cv2.getGaussianKernel(5, 0); print('gauss:', g.shape, 'sum=', round(float(g.sum()), 6)); print('auto sigma for k=5:', 0.3*((5-1)*0.5-1)+0.8)"
```

预期看到 `gauss: (5, 1) sum= 1.0` 与 `auto sigma for k=5: 1.1`。若你打印出的核 `sum` 不是 1，手写卷积时忘了归一化，输出亮度会整体漂移（变亮或变暗）。

```python
# 2) 边界探针：同一行、同一个 5 抽头均值核，比较四种边界的左右端输出
import cv2
import numpy as np

row = np.array([[10, 20, 30, 40, 50]], dtype=np.float32)
k = np.ones((1, 5), np.float32) / 5.0
for name, bt in [("DEFAULT", cv2.BORDER_DEFAULT), ("CONSTANT", cv2.BORDER_CONSTANT),
                 ("REPLICATE", cv2.BORDER_REPLICATE), ("REFLECT", cv2.BORDER_REFLECT)]:
    out = cv2.filter2D(row, -1, k, borderType=bt)
    print(f"{name:9s} left={out[0,0]:.1f} right={out[0,-1]:.1f}")
```

预期输出：

```text
DEFAULT   left=22.0 right=38.0
CONSTANT  left=12.0 right=24.0
REPLICATE left=16.0 right=44.0
REFLECT   left=18.0 right=42.0
```

如果你的手写实现算出 12，而 OpenCV 给出 22，差异就来自 `REFLECT_101` 而非算法本身。若右侧数值不同，检查核是否翻转、锚点是否居中。

```python
# 3) 负响应与 dtype：ddepth=-1 时 uint8 会把负值截成 0
import cv2
import numpy as np

row = np.array([[100, 100, 100, 10, 10]], dtype=np.uint8)
k = np.array([[-1, 0, 1]], dtype=np.float32)          # 高通/差分核，含负数
out_u8 = cv2.filter2D(row, -1, k)
out_f32 = cv2.filter2D(row, cv2.CV_32F, k)
print("ddepth=-1 ->", int(out_u8[0, 2]), "| ddepth=CV_32F ->", round(float(out_f32[0, 2]), 1))
```

预期 `ddepth=-1 -> 0 | ddepth=CV_32F -> -90.0`。锐化、边缘、导数类核一律用 `CV_32F`/`CV_64F`；只想要绝对值可视化时再 `cv2.convertScaleAbs`。

```python
# 4) PSNR 探针：验证公式与 uint8 溢出风险
import numpy as np


def psnr(a, b):
    d = a.astype(np.float64) - b.astype(np.float64)
    mse = float(np.mean(d * d))
    return float("inf") if mse == 0 else float(20 * np.log10(255.0 / np.sqrt(mse)))


clean = np.full((64, 64), 120, dtype=np.uint8)
noisy = np.clip(clean.astype(np.int16) + 10, 0, 255).astype(np.uint8)
print("MSE:", round(float(np.mean((clean.astype(np.float64) - noisy.astype(np.float64)) ** 2)), 1),
      "| PSNR:", round(psnr(clean, noisy), 2), "| identical:", psnr(clean, clean))
```

预期 `MSE: 100.0 | PSNR: 28.13 | identical: inf`。如果先把差值留在 `uint8` 再平方，`255²` 会溢出回绕，算出的 PSNR 完全是错的。

5. **噪声诊断、固定对照与核核对**：先保存原图、直方图和局部放大图，判断是椒盐（孤立 0/255 点）、高斯颗粒还是混合；不要拿一张椒盐图去调高斯参数，或拿高斯噪声图只调中值。同一张图、同一组参数、同一随机种子，对比 `blur`/`GaussianBlur`/`medianBlur`/`bilateralFilter` 的 PSNR、耗时和关键区域（文字、边缘）特写，并把 `median` 的核、`bilateral` 的 `d/sigmaColor/sigmaSpace` 写进日志。最后用 `k1d = cv2.getGaussianKernel(k, sigma)` 与 `cv2.GaussianBlur(img, (k,k), sigma)` 做差，`max_diff` 应接近 0；若明显不为 0，检查核是否转置、是否传了错误 sigma 或边界模式。

### 工程实践建议

- **先诊断噪声，再选滤波器**：椒盐 → 中值；高斯 → 高斯或双边；混合 → 先中值去极值，再轻度高斯；不要指望一个滤波器解决所有噪声。
- **参数从“物理尺度”出发**：高斯用 `k ≈ 6σ+1`、σ 按噪声/边缘尺度选；中值核按“最小笔画宽度”约束；双边先定 `d`（3~9 常规，大图可更大），再调 `sigmaColor` 使噪声被平均、强边缘被隔断，`sigmaSpace` 控制平滑范围。
- **边界模式显式化**：自定义滤波/手写核对时显式传 `borderType`；用 `copyMakeBorder` 先填充再滤波时，注意四边参数顺序和填充模式，与 API 默认保持一致。
- **性能按场景优化**：优先可分离高斯/盒式；大核高斯用 `GaussianBlur` 走内部优化；双边尽量缩小 `d` 或先降采样；视频按帧率预算选算法，不要每帧都开 `d=25` 的双边。
- **PSNR 只是入门指标**：配合视觉特写、SSIM/下游指标（OCR、检测、识别）与耗时；对含文字/小目标的图，PSNR 高的方案可能已经把关键结构糊掉。
- **保留原图与中间结果**：去噪是预处理，务必保留原始图；调试时写出 `noisy.png`、`gauss.png`、`median.png`、`bilateral.png`，便于定位是噪声判断错了还是参数选错了。
- **版本与数值稳定**：固定 OpenCV 版本；`uint8` 差值先转 `float64`；自定义核用 `float32`，需要更大动态范围用 `CV_64F`；测试断言 PSNR 区间与关键像素，不要依赖极限精度。

## 实战小任务

### 任务：20 分钟做一次“混合噪声下的去噪选型”小实验

**目标**：生成一张带椒盐 + 高斯混合噪声的合成图，比较 `GaussianBlur`、`medianBlur`、`bilateralFilter` 的 PSNR，写出一句选型结论；再切换到纯椒盐/纯高斯噪声，观察排名如何随噪声类型与图像内容变化。

**步骤**：

1. 新建 `denoise_lab.py`，粘贴下面的代码。
2. 直接运行，记录 `noisy` 与三种滤波器的 PSNR，核对 `median wins` 是否为 `True`。
3. 改成“纯椒盐”（去掉高斯噪声，只保留 1% 黑点 + 1% 白点）再运行，记录排名；观察中值的优势是否进一步扩大。
4. 改成“纯高斯”（注释掉两行椒盐赋值）再运行，记录排名；在本图和一张纹理/文字更多的图上各跑一次，比较排名差异，并解释为什么 PSNR 排名会随图像内容与参数变化。
5. 给脚本加 `time.perf_counter()` 记录每个滤波器的耗时（多跑几次取平均），把 PSNR 与耗时放在一起比较，给出“你的场景”推荐。

```python
import cv2
import numpy as np


def psnr(a: np.ndarray, b: np.ndarray) -> float:
    diff = a.astype(np.float64) - b.astype(np.float64)
    mse = float(np.mean(diff ** 2))
    return float("inf") if mse == 0 else float(20.0 * np.log10(255.0 / np.sqrt(mse)))


def make_clean() -> np.ndarray:
    """240x320 的浅灰底 + 亮色矩形，保留一条清晰边缘。"""
    clean = np.full((240, 320), 120, dtype=np.uint8)
    cv2.rectangle(clean, (80, 60), (240, 180), 210, -1)
    return clean


def main() -> None:
    clean = make_clean()
    rng = np.random.default_rng(42)

    # 混合噪声：σ=18 高斯 + 1% 黑点 + 1% 白点
    noisy = np.clip(clean.astype(np.float32) + rng.normal(0, 18, clean.shape), 0, 255).astype(np.uint8)
    sp = rng.random(clean.shape)
    noisy[sp < 0.01] = 0
    noisy[sp > 0.99] = 255

    results = {
        "gauss(5,5)": cv2.GaussianBlur(noisy, (5, 5), 0),
        "median(5)": cv2.medianBlur(noisy, 5),
        "bilateral(9,75,75)": cv2.bilateralFilter(noisy, 9, 75, 75),
    }

    print(f"noisy PSNR={psnr(clean, noisy):.2f} dB")
    for name, out in results.items():
        print(f"{name}: PSNR={psnr(clean, out):.2f} dB")
    print("median wins:", psnr(clean, results["median(5)"]) > psnr(clean, results["gauss(5,5)"]))

    cv2.imwrite("noisy_mixed.png", noisy)
    for name, out in results.items():
        cv2.imwrite("denoise_" + name.split("(")[0] + ".png", out)
    print("saved: noisy_mixed.png, denoise_gauss.png, denoise_median.png, denoise_bilateral.png")


if __name__ == "__main__":
    main()
```

**预期输出**（混合噪声；`noisy` 由 NumPy 随机流决定，应在 19~20 dB 量级；其余数值随 OpenCV 版本与参数浮动，用占位符表示）：

```text
noisy PSNR=<约 19~20> dB
gauss(5,5): PSNR=<gauss> dB
median(5): PSNR=<median> dB
bilateral(9,75,75): PSNR=<bilateral> dB
median wins: True
saved: noisy_mixed.png, denoise_gauss.png, denoise_median.png, denoise_bilateral.png
```

验收看关系而不是死记数值：`median wins` 必须为 `True`，混合噪声下 `median(5)` 的 PSNR 明显高于 `gauss(5,5)` 与 `bilateral(9,75,75)`（通常高出 2~4 dB 或更多）；保存的四张 PNG 可打开，能肉眼看出 `denoise_median.png` 的黑白点被清掉、矩形边缘保留得最好。

**验收标准**：

- 脚本可独立运行，`median wins: True`，`noisy` 在 19~20 dB 量级，中值 PSNR 领先；四张输出图可打开，中值结果的黑白点最少、边缘最清晰。具体 PSNR 数值随 OpenCV/NumPy 版本与随机流变化，不要拿具体小数卡死测试。
- 能解释：混合噪声里既有高斯颗粒又有极端黑白点，均值类滤波会被极值拉动，双边对椒盐不敏感，中值靠排序同时压住两类噪声，所以在该图上 PSNR 最高。
- 切到纯椒盐后，中值优势应进一步扩大；切到纯高斯后，在本图（平坦背景 + 一个强边缘）上保边类/中值类也可能反超高斯，换一张纹理或文字更丰富的图排名又会变化。能用“统计效率 vs 边缘保持 vs 图像内容”解释这种变化，不预设谁一定赢。
- 能说出 `bilateral` 的 `d`、`sigmaColor`、`sigmaSpace` 各控制什么，以及它为什么在混合噪声下不如中值（椒盐坏点自身权重为 1、无法被替换；`sigmaColor` 过小则噪声也被拒绝平均）。
- 能解释 `noisy` 的 PSNR 是怎么从 `clean` 与 `noisy` 算出来的，并说明为什么不能直接用 `uint8` 求平方差。

**可选扩展**：

- 用 `cv2.GaussianBlur` 与 `cv2.sepFilter2D` 做同一组实验，验证结果一致（`max_diff` 接近 0）。
- 换 `medianBlur` 核为 3、7、9，记录 PSNR 与细边/小目标的变化，找出“去噪收益开始低于结构损失”的拐点。
- 加入 `cv2.blur` 与 `cv2.bilateralFilter` 的不同 `sigmaColor`（20、75、150），观察“保边”如何逐渐退化成“高斯糊边”。
- 用 `np.fft` 做高斯低通/高通滤波，比较频域方法与空间域 `GaussianBlur` 的结果和耗时，并观察理想低通在矩形边缘的振铃。

## 本章小结

- `cv2.filter2D` 默认做**互相关**（核不翻转），而数学卷积要先翻转 180°；均值/高斯等对称核无差别，方向核有差别。默认边界是 `BORDER_REFLECT_101`，`medianBlur` 内部用 `REPLICATE`，手写核对时边界对不上先查这里。
- 均值/高斯都把噪声标准差按窗口尺度压低（均值 σ/k，高斯由 σ 控制）；盒式核与理想低通在频域有 `sinc` 旁瓣，会在文字/条码边缘振铃，高斯低通无旁瓣。
- 二维高斯可分解为两个一维核，`O(k²)→O(2k)`，`k ≈ 6σ+1`；`GaussianBlur(..., sigma=0)` 走自动经验式；`sepFilter2D` 可显式验证。
- 中值靠顺序统计获得 50% 破坏点，专克椒盐，但对高斯噪声效率仅约 63.7%，且宽度小于 `k/2` 的细线会被吃掉；双边用“空间 × 值域”权重保边，但坏点自身权重为 1，去不掉椒盐，且 `O(Nd²)` 较慢。
- 频域视角：中心低频、外圈高频；低通保留中心、压高频，高通反之；高斯低通不振铃，理想/盒式低通会振铃；`PSNR +3 dB ≈ MSE 减半`，`uint8` 算 MSE 前必须先转浮点。
- 排错顺序：噪声类型 → 参数形态（元组/单个整数、`d`、sigma）→ 边界与核归一化 → dtype 与溢出 → 指标与视觉对照；不要只凭“看起来更平滑”判断去噪好坏。

**下一章承接**：滤波压制了高频噪声，接下来就要精准提取高频中真正有价值的结构——边缘。下一章从一阶/二阶导出发，讲清 Sobel/Scharr、Laplacian 与 Canny 四步流水线，并进入集合形态学（腐蚀/膨胀/开/闭/顶帽/黑帽）清理掩膜。

## 动手练习与思考题

1. **复杂度定量计算**：对一张 `1920×1080` 的 3 通道彩色图分别执行 `k=15` 的朴素 2D 高斯卷积与可分离高斯卷积，总乘加次数各是多少？省下了多少倍算力？

<details>
<summary>参考答案与解题思路</summary>

元素总数 $N = 1920 \times 1080 \times 3 = 6{,}220{,}800$。

- 朴素 2D 卷积：每元素 $15^2 = 225$ 次乘加，总计 $6{,}220{,}800 \times 225 = 1{,}399{,}680{,}000 \approx 1.40 \times 10^9$ 次。
- 可分离 1D 卷积：每元素 $2 \times 15 = 30$ 次乘加，总计 $6{,}220{,}800 \times 30 = 186{,}624{,}000 \approx 1.87 \times 10^8$ 次。
- 加速比：$225 / 30 = \mathbf{7.5}$ 倍（一般为 $k/2$ 倍）。

若用 4K（3840×2160）三通道，可分离仍需约 $7.5 \times 10^8$ 次乘加；这也是为什么实时视频通常选小核高斯或用 GPU/可分离/盒式近似，而不是朴素大核 2D 卷积。

</details>

2. **中值破坏点计算**：在一张 8 位图像里有一条 `2` 像素宽的明亮水平细线（灰度 220），背景灰度 40。用 `k=5` 的中值滤波扫过该细线中心像素时，输出是多少？若想保住该细线，最大能选多大的奇数核？

<details>
<summary>参考答案与解题思路</summary>

- `k=5` 时 5×5 窗口共 25 个像素，宽 2 像素的水平细线占 $2 \times 5 = 10$ 个像素（仅 `40% < 50%`），其余 15 个均为背景 `40`。排序后第 13 个像素一定是 **`40`**——整条细线被完全抹除！
- 改用 `k=3` 时，3×3 窗口共 9 个像素，2 像素细线占 $2 \times 3 = 6$ 个像素（`66.7% > 50%`），排序后第 5 个像素为 **`220`**，细线得以完整保留。故最大奇数核为 `k=3`。

一般规律：宽度为 $w$ 的细线在 $k\times k$ 窗口中占 $w \cdot k$ 个像素，需要 $w k > k^2/2$，即 $w > k/2$ 才能保住；所以中值核必须小于细线宽度的 2 倍。

</details>

3. **PSNR 锚点换算**：某去噪算法使图像 PSNR 从 `26.0 dB` 提升到 `29.0 dB`。请问误差均方能量（MSE）降为原来的几分之几？RMSE 降为原来的多少？

<details>
<summary>参考答案与解题思路</summary>

$\Delta \mathrm{PSNR} = +3.0\ \text{dB}$：

- $\frac{\mathrm{MSE}_{\text{after}}}{\mathrm{MSE}_{\text{before}}} = 10^{-3/10} = 10^{-0.3} \approx \mathbf{0.5012}$（大约恰好砍掉一半！这就是工程界“+3 dB ≈ 能量减半/翻倍”的来源）。
- $\frac{\mathrm{RMSE}_{\text{after}}}{\mathrm{RMSE}_{\text{before}}} = \sqrt{0.5012} \approx \mathbf{0.7079}$（约降为原来的 $1/\sqrt{2}$）。

反过来，PSNR 提升 6 dB 对应 MSE 降为原来的 1/4、RMSE 减半；提升 2 dB 对应 MSE 约为原来的 0.631 倍（下降约 36.9%）。

</details>

4. **双边参数诊断**：对一张人像磨皮时发现：① 脸上雀斑/颗粒完全没去干净；② 改大某个参数后，五官轮廓和头发丝也糊成一片。分别排查哪两个参数？应该怎样组合调节？

<details>
<summary>参考答案与解题思路</summary>

① 雀斑/颗粒没去干净，通常是因为 **`sigmaColor`（值域 σr）过小**，颗粒本身的灰度差触发了跨边缘隔离而被原样保留；或者是 `d`/`sigmaSpace` 太小、邻域不足。② 五官轮廓糊掉，则是把 **`sigmaColor` 调得过大**，导致值域权重趋近 1、双边退化成了普通高斯模糊。

合理策略：固定适中直径 `d=9`（兼顾速度），逐步提高 `sigmaColor` 至略大于噪声/雀斑对比度、又明显小于五官强边缘对比度（如 30~75），必要时叠加轻微预处理压制极值噪点。若调整后仍有零星椒盐状斑点，先用 3×3 中值清掉极值再双边，而不是继续加大 `sigmaColor`。同时固定 `sigmaSpace`（如 30~75）控制平滑范围，避免一次改三个参数无法归因。

</details>
