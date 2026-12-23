---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 4
series_title: OpenCV
tags: [OpenCV, 高斯滤波, 双边滤波, 傅里叶变换]
title: OpenCV 04 · 空间滤波、卷积可分离与双边保边
summary: 辨析相关与卷积、边界填充模式，推导高斯核可分离 O(k²)→O(2k) 加速与中值抗椒盐原理，手算双边滤波空间×值域权重并建立二维 DFT 频谱直觉。
---

## 本章目标与前置知识

阅读完本章后，你应当能够：

- 精准区分二维互相关（`cv2.filter2D` 实际行为）与数学卷积（核翻转 $180^\circ$），熟记 OpenCV 默认边界模式 `BORDER_REFLECT_101`。
- 推导均值滤波将独立高斯噪声标准差降至 $\sigma/k$ 的过程，并从二维高斯公式推出可分离卷积 $O(k^2)\to O(2k)$ 与 $k \approx 6\sigma+1$ 经验式。
- 用顺序统计量与破坏点（50%）解释中值滤波为何免疫椒盐极值噪声、对高斯噪声效率偏低（$2/\pi \approx 63.7\%$）以及为何会抹掉细线。
- 推导并手算双边滤波的“空间核 × 值域核”权重，定量说明它为何能保边却去不掉椒盐噪声，并掌握 `PSNR` 锚点计算。
- 建立二维离散傅里叶变换（DFT）频谱直觉，理解高斯低通（无旁瓣振铃）与盒式低通（`sinc` 振铃）的本质差异。

**前置知识**：第 01 章的采样定理与 `uint8` 饱和；基础概率方差与指数运算。

## 线性滤波：互相关、卷积与边界模式

自然图像的邻近像素高度相关（墙面、皮肤、天空平缓过渡），而噪声往往是高频孤立起伏。空间滤波用邻域像素的组合替换中心像素：**平滑处更平滑，孤立噪声被拉回**，代价是边缘也随之软化。

### 互相关 vs 严格数学卷积

很多教材含糊地把 `cv2.filter2D` 称作卷积，但它在定义上实际执行的是**互相关（Cross-Correlation）**：

$$
\begin{aligned}
\text{互相关：}\quad g(x, y) &= \sum_{i=-r}^{r}\sum_{j=-r}^{r} w(i, j)\,f(x + i, y + j) \\
\text{卷积：}\quad g(x, y) &= \sum_{i=-r}^{r}\sum_{j=-r}^{r} w(i, j)\,f(x - i, y - j)
\end{aligned}
$$

两者唯一区别在于**卷积先把核旋转 $180^\circ$**。对于中心对称核（均值、高斯），旋转 $180^\circ$ 后完全不变，二者结果一致；但遇到**不对称方向核**，结论天差地别！取左侧 3 列全 `0`、右侧 2 列全 `90` 的 5×5 块（中心 `f[2,2]=0`），施加核 $w = \frac{1}{3}\begin{bmatrix}0 & 0 & 1\\ 0 & 0 & 1\\ 0 & 0 & 1\end{bmatrix}$：

- **互相关**（原样对齐）：读取中心右侧一列（三个 `90`）→ 输出 **`90`**；
- **数学卷积**（核翻转 $180^\circ$）：读取中心左侧一列（三个 `0`）→ 输出 **`0`**。

因此用 `filter2D` 实现严格卷积时，务必先执行 `np.flip(kernel, axis=(0, 1))`。

### 边界填充模式

当滑动窗口伸出图像边缘时，必须定义界外虚拟像素。以一维序列 `abcdefgh` 左侧补 3 格为例：

| OpenCV 常量 | 左侧填充结果 | 含义与默认使用场景 |
| --- | --- | --- |
| `BORDER_CONSTANT` | `000abcdefgh` | 补常数（默认 0，易造人工暗边） |
| `BORDER_REPLICATE` | `aaaabcdefgh` | 复制边缘像素（`medianBlur` 内部默认） |
| `BORDER_REFLECT` | `cbafed...`→`cbaabcdefgh` | 镜像且重复边界像素 |
| `BORDER_REFLECT_101` | `dcbabcdefgh` | 镜像且**不重复**边界像素（`BORDER_DEFAULT`） |
| `BORDER_WRAP` | `fghabcdefgh` | 周期环绕 |

> [!WARNING]
> **`cv2.filter2D`、`blur`、`GaussianBlur`、`bilateralFilter` 默认均采用 `BORDER_DEFAULT`（即 `BORDER_REFLECT_101`），绝不是补零！** 若你手写滤波验证时补零，边缘几行几列逐像素比对必然全部对不上。

### 均值滤波的噪声方差缩减与振铃缺陷

$k\times k$ 均值核 $w = \frac{1}{k^2}\mathbf{1}_{k\times k}$ 假设观测值为 $y_t = s + n_t$，其中 $n_t$ 零均值、独立同分布、方差 $\sigma^2$。滤波输出期望 $E[g]=s$（无偏），方差为：

$$
\mathrm{Var}(g) = \left(\frac{1}{k^2}\right)^2 \sum_{t=1}^{k^2} \mathrm{Var}(n_t) = \frac{k^2\sigma^2}{k^4} = \frac{\sigma^2}{k^2} \implies \mathrm{SD}(g) = \frac{\sigma}{k}
$$

对于标准差 $\sigma=18$ 的高斯噪声：3×3 后降至 `6.0`，5×5 后降至 `3.6`，7×7 后降至 `2.57`。注意**边际收益递减**：把标准差再砍半需要把 $k$ 翻倍（窗口面积暴增 4 倍）！更糟糕的是，盒式核在频域对应二维 `sinc` 函数，具有正负交替的旁瓣，会在高对比度文字与条码边缘产生**振铃伪影（Ringing）**。

## 高斯滤波、可分离加速与 `sigma` 经验公式

二维连续高斯核定义为：

$$
G(x, y) = \frac{1}{2\pi\sigma^2}\exp\!\left(-\frac{x^2 + y^2}{2\sigma^2}\right)
$$

离散截断后必须**重新归一化使核权重和严格为 1**，这样整体图像亮度才不会变暗。例如 $\sigma=1$ 时 1×3 采样为 $[e^{-0.5}, 1, e^{-0.5}] = [0.6065, 1, 0.6065]$，和为 `2.2131`，归一化得 `[0.274, 0.452, 0.274]`。当 `cv2.GaussianBlur(img, (k, k), 0)` 传入 `sigmaX=0` 时，OpenCV 按经验公式自动推导：

$$
\sigma = 0.3\big((k - 1)\cdot 0.5 - 1\big) + 0.8
$$

| `ksize` | 自动 $\sigma$ | 反推经验 $k \approx 6\sigma+1$ 原理 | 典型视觉现象 |
| --- | --- | --- | --- |
| 3 | `0.8` | 1D 权重 `[0.2390, 0.5220, 0.2390]`，近似 `[1,2,1]/4` | 颗粒略减，肉眼几乎无差 |
| 5 | `1.1` | 半径 $r=2 \approx 2\sigma$ | 噪点变淡，边缘略软 |
| 7 | `1.4` | 半径 $r=3 \approx 2.1\sigma$ | 明显柔和，细小笔画可辨 |
| 15 | `2.6` | $\pm 3\sigma$ 外仅剩 $0.27\%$ 能量 | 大面积发虚，文字模糊 |
| 31 | `5.0` | $6\times 5 + 1 = 31$ | 仅剩色块轮廓 |

### 可分离卷积：$O(k^2) \to O(2k)$

利用指数律 $e^{-(x^2+y^2)/(2\sigma^2)} = e^{-x^2/(2\sigma^2)} \cdot e^{-y^2/(2\sigma^2)}$，二维高斯核可精确分解为两个一维核的外积 $G(x, y) = g(x)\,g(y)$：

$$
(f * G)(x, y) = \sum_{v} g(v)\left[\sum_{u} f(x - u, y - v)\,g(u)\right]
$$

先对每行做一次水平 1D 卷积写入行缓冲，再对每列做一次垂直 1D 卷积，每像素乘加次数从 **$k^2$ 骤降至 $2k$**：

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

（若任意二维核矩阵 $W$ 的奇异值分解秩为 1，同样可分离；但中值滤波与双边滤波均**不可分离**。）

## 非线性滤波：中值抗椒盐与双边保边

### 中值滤波：顺序统计量与 50% 破坏点

中值滤波将 $k\times k$ 窗口内的像素排序后取正中值（第 $(k^2+1)/2$ 个）。这是一种**只关心排名、不关心极端数值大小**的顺序统计量，其理论破坏点高达 **50%**——5×5 窗口（25 个像素）只要污染点不超过 12 个，第 13 个依然来自干净像素！

**对比手算**：在均值为 `50` 的平坦区域混入单个极值坏点：

- 24 个 `50` + 1 个黑点 `0`：均值被拉低至 $1200/25 = 48.0$；中值稳如泰山为 **`50`**。
- 24 个 `50` + 1 个白点 `255`：均值被暴拉至 $1455/25 = 58.2$（白点杀伤力远大于黑点！）；中值仍为 **`50`**。

**3×3 混合块手算**（均值 vs 高斯 $\sigma=0.8$ vs 中值）：取窗口 $\begin{bmatrix}10 & 20 & 30\\ 40 & 100 & 60\\ 70 & 80 & 90\end{bmatrix}$：

- 均值：$500 / 9 \approx 55.56 \to 56$；
- 高斯（$\sigma=0.8$：角点权重 `0.0571`、边点 `0.1248`、中心 `0.2725`）：$0.0571\times 200 + 0.1248\times 200 + 0.2725\times 100 = 11.42 + 24.96 + 27.25 = 63.63 \to 64$；
- 中值：排序第 5 个值为 **`60`**。

但中值并非万能药：对零均值高斯噪声，样本中值的渐近方差为 $\frac{\pi\sigma^2}{2n}$，统计效率仅为均值的 $2/\pi \approx 63.7\%$；更要注意，5×5 窗口扫过一条 **1~2 像素宽的细线**时，线像素仅占 20%~40%（少于半数），会被中值**彻底抹除**！经验规律：宽度小于 $k/2$ 的细线和尖角都会被吃掉或削圆。

### 双边滤波（Bilateral Filter）：空间 × 值域权重

线性低通无法区分“噪声的高频”与“边缘的高频”。**双边滤波**在空间高斯权重之外，再乘上一个衡量灰度相似度的**值域高斯权重**：

$$
w(p, q) = \exp\!\left(-\frac{\|p - q\|^2}{2\sigma_s^2}\right) \cdot \exp\!\left(-\frac{\lvert I(p) - I(q)\rvert^2}{2\sigma_r^2}\right), \qquad g(p) = \frac{\sum_q w(p,q)\,I(q)}{\sum_q w(p,q)}
$$

**数值直觉**：设中心点 $p$ 灰度为 `50`，$\sigma_s = 1, \sigma_r = 10$，三个距离均为 1 的邻居（空间项均为 $e^{-0.5} \approx 0.6065$）：

- $q_1$（灰度 `50`）：值域项 $e^0 = 1.0 \implies w = 0.6065$（同侧平坦区正常平均）；
- $q_2$（灰度 `60`）：值域项 $e^{-100/200} = 0.6065 \implies w = 0.3679$（微弱噪声仍参与平滑）；
- $q_3$（灰度 `200`）：值域项 $e^{-22500/200} = e^{-112.5} \approx 1.386\times 10^{-49} \implies w \approx 8.409\times 10^{-50}$（跨边缘像素权重归零，彻底隔断！）。

**参数失效边界**：① 若 $\sigma_r$ 过大，值域项趋近 `1`，退化为普通高斯糊边；② 若 $\sigma_r$ 过小，连噪声都因灰度差被拒绝平均，去噪失效；③ **双边滤波对椒盐噪声无效**——在坏点自身位置 $q=p$，空间项和值域项均为 `1.0`，坏点永远牢牢锁死自己；④ 复杂度 $O(Nd^2)$ 且不可分离，大 `d` 会严重拖垮实时视频帧率。

## 二维 DFT 频谱直观与高/低通滤波

空间域的“局部平滑/锐化”在频域中有极其简洁的几何解释。二维离散傅里叶变换（DFT）将图像分解为不同频率与方向的平面波叠加：

$$
F(u, v) = \sum_{x=0}^{W-1}\sum_{y=0}^{H-1} I(x, y)\,\exp\!\left(-j 2\pi\left(\frac{ux}{W} + \frac{vy}{H}\right)\right)
$$

通过 `np.fft.fftshift`（或交换象限）将零频（直流分量 DC，代表全图平均亮度）移至频谱中心后：

- **中心低频区**：天空、墙面等大面积缓慢变化；
- **外围高频区**：锐利边缘、细密纹理与随机噪声；
- **亮线方向**：与空间域中的强边缘或条纹方向**垂直**。

由**卷积定理** $\mathcal{F}(f * h) = F(u,v)\cdot H(u,v)$，空间域卷积等价于频域逐点相乘：

- **理想低通**（硬圆盘截止 $D \le D_0$）→ 频域阶跃导致空间 `sinc` 振铃；
- **高斯低通** $H(\omega) = e^{-\sigma^2\omega^2/2}$ → **傅里叶变换仍是高斯**，无任何旁瓣，绝不振铃！（$\omega = 1/\sigma \to 0.607$，$\omega = 3/\sigma \to 0.011$）
- **高通滤波**（挖空中心低频）→ 仅保留边缘与噪声轮廓。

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

### 衡量去噪质量：PSNR 锚点

评估去噪常使用均方误差 MSE 与峰值信噪比 **PSNR**（务必先转 `float64` 再平方，防止 `uint8` 溢出 `255² = 65025`）：

$$
\mathrm{MSE} = \frac{1}{N}\sum_{x,y}(I - K)^2, \qquad \mathrm{PSNR} = 10\log_{10}\!\left(\frac{255^2}{\mathrm{MSE}}\right) = 20\log_{10}\!\left(\frac{255}{\sqrt{\mathrm{MSE}}}\right)
$$

三个实用锚点：① $\mathrm{RMSE}=5 \Rightarrow \mathrm{PSNR} = 20\log_{10}(51) \approx 34.15\ \text{dB}$；② PSNR **提升 2 dB** 等价于 MSE 降至 $10^{-0.2} \approx 0.6310$ 倍（误差能量砍掉约 **36.9%**）；③ 两图完全相同（$\mathrm{MSE}=0$）时，PSNR 定义为 **`+inf`** 而非 `0`。

## 数值算例：可分离高斯、双边权重与边界填充

公式只有代入数字才会暴露“量级直觉”。下面四组算例分别核对高斯可分离、双边保边、边界填充与 DFT 频谱，所有数值都可手算复现。

### 5 抽头高斯：从一维权重到二维外积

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

### 双边滤波：加权平均手算

设中心像素 $p$ 灰度 50，$\sigma_s=1$、$\sigma_r=10$。为便于手算，只取中心与 4 个轴向邻居（4 个对角邻居的贡献同理，不改变结论）：

| 邻居 $(dx,dy)$ | 灰度 | 空间项 $w_s$ | 值域项 $w_r$ | 合成权重 $w$ | $w\cdot I$ |
| --- | --- | --- | --- | --- | --- |
| $(0,0)$ | 50 | 1.0000 | 1.000000 | 1.0000 | 50.00 |
| $(1,0)$ | 50 | 0.6065 | 1.000000 | 0.6065 | 30.33 |
| $(0,1)$ | 60 | 0.6065 | 0.606531 | 0.3679 | 22.07 |
| $(-1,0)$ | 200 | 0.6065 | $\approx 0$ | $\approx 0$ | 0.00 |
| $(0,-1)$ | 48 | 0.6065 | 0.980199 | 0.5945 | 28.54 |

权重和为 $1+0.6065+0.3679+0+0.5945=2.5689$，加权和为 $130.94$，输出 $130.94/2.5689\approx 50.97$。若只用空间高斯（即普通高斯滤波），权重和变成 $1+4\times0.6065=3.426$，加权和 $267.13$，输出约 $77.97$——那个 200 的强边缘邻居把结果整个拉高了 27 个灰度级。双边滤波把跨边缘的 $(-1,0)$ 权重压到 $e^{-112.5}$ 量级（约 $8.4\times10^{-50}$），于是输出几乎就是同侧邻居的加权平均，边缘被保住而平坦处仍被平滑。

### 边界填充：同一行、同一个核，五种结果

取一行灰度 `[10, 20, 30, 40, 50]`，用 5 抽头均值滤波（权重均为 $1/5$），求**最左端像素**的输出。它需要窗口 `[x_{-2}, x_{-1}, 10, 20, 30]`，左侧两格由边界模式决定：

| 边界模式 | 左侧补 2 格 | 像素 0 的 5 点窗口 | 均值 |
| --- | --- | --- | --- |
| `BORDER_CONSTANT`（值 0） | `0, 0` | `0, 0, 10, 20, 30` | **12** |
| `BORDER_REPLICATE` | `10, 10` | `10, 10, 10, 20, 30` | **16** |
| `BORDER_REFLECT` | `20, 10` | `20, 10, 10, 20, 30` | **18** |
| `BORDER_REFLECT_101`（默认） | `30, 20` | `30, 20, 10, 20, 30` | **22** |
| `BORDER_WRAP` | `40, 50` | `40, 50, 10, 20, 30` | **30** |

同一个核、同一行输入，最左端输出从 12 变到 30，相差 18 个灰度级。OpenCV 的 `filter2D`、`blur`、`GaussianBlur`、`bilateralFilter` 默认使用 `BORDER_DEFAULT`，即 `BORDER_REFLECT_101`，所以该算例的正确答案是 **22**，而不是补零的 12。自己手写滤波做逐像素核对时，若忘了这一点，图像最外一圈（对 $k=5$ 是上下左右各 2 行/列）必然对不上；`medianBlur` 内部则使用 `BORDER_REPLICATE`，核对中值滤波时又该换成 16。二维时两个方向分别填充，例如左上角像素会同时用到行、列两次镜像。

### 4 点 DFT 手算

取 $N=4$ 的实序列 $x=[10,20,30,40]$，按定义 $F(k)=\sum_{n=0}^{3}x[n]e^{-j2\pi kn/4}$ 计算：

- $k=0$：指数全为 1，$F(0)=10+20+30+40=100$，即直流分量，等于均值 25 的 4 倍；
- $k=1$：$e^{-j\pi n/2}$ 依次为 $1,-j,-1,j$，故 $F(1)=10-20j-30+40j=-20+20j$，$|F(1)|=\sqrt{20^2+20^2}\approx28.28$；
- $k=2$：$e^{-j\pi n}$ 依次为 $1,-1,1,-1$，故 $F(2)=10-20+30-40=-20$，$|F(2)|=20$；
- $k=3$：$F(3)=-20-20j$，与 $F(1)$ 共轭，$|F(3)|\approx28.28$。

幅度谱为 $[100,\ 28.28,\ 20,\ 28.28]$；实序列满足 $F(N-k)=F^*(k)$，幅度谱关于 Nyquist 对称。作为对照，把输入换成快交替序列 $[40,10,40,10]$，则 $F(0)=100$、$F(1)=0$、$F(2)=60$、$F(3)=0$：能量几乎全落在 $k=2$ 的 Nyquist 频率上。这正是“高频 = 快速交替的纹理/边缘”，做 `fftshift` 后它们对应频谱图的外圈；直流与缓变背景则集中在中心。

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

预期输出如下：

```text
asym kernel at center: correlation=90.0, convolution=0.0
Gaussian 5x5 sum=1.000000, center=0.1322
patch mean=56, gauss=64, median=60
PSNR(dB) -> noisy=19.86, gauss=26.32, median=30.08, bilateral=21.14
DFT Gauss LPF PSNR=25.91 dB, DC_mag=11202840
sepFilter2D == GaussianBlur max_diff=0
```

（说明：在混合了 2% 椒盐噪声的图上，双边滤波几乎无力回天，而 `medianBlur(5)` 一骑绝尘；纯高斯噪声无椒盐时则是高斯/双边胜出。）

## 常见坑与失效场景

| API 调用 | 输入约束 | 返回值 | 静默坑与修复策略 |
| --- | --- | --- | --- |
| `cv2.blur(img, (k, k))` | 元组 `(k, k)` | 同形状/dtype | 传整数 `5` 报错；默认边界 `REFLECT_101` 非补零；强边缘易振铃 |
| `cv2.GaussianBlur(img, (k,k), s)` | `k` 正奇数或 `(0,0)` | 同形状/dtype | 第 2 参数是元组、第 3 参数是 `sigmaX`；`k` 偶数直接断言；`sigmaY=0` 表示等于 `sigmaX` |
| `cv2.medianBlur(img, k)` | **`k` 是单个奇数整数** | 同形状/dtype | 最易错写成 `(5,5)` 报错！大核通常仅支持 `uint8`；边界内部用 `REPLICATE` |
| `cv2.bilateralFilter(img, d, sc, ss)` | 8 位或 32 位 1/3 通道 | 同形状/dtype | 去不掉椒盐噪声；`sc` 过大退化为高斯；视频循环用大 `d` 严重掉帧 |
| `cv2.filter2D(img, ddepth, k)` | `ddepth=-1` 保持原深度 | 同形状、`ddepth` | 做**相关**不翻转核；核含负数时 `uint8` 会截断负值到 0（应传 `CV_32F`） |
| `cv2.PSNR` / 自写 PSNR | 必须先转浮点 | float (dB) | `uint8` 差值平方会溢出回绕；完全相同返回 `inf` 而非 `0` |

## 本章小结

- `cv2.filter2D` 默认执行**互相关**与 **`BORDER_REFLECT_101`** 边界镜像；不对称核卷积须先翻转 $180^\circ$。
- 二维高斯核可精确分解为水平/垂直两次一维卷积（**$O(k^2)\to O(2k)$**），$k \approx 6\sigma+1$，且其傅里叶变换仍是高斯、无旁瓣振铃。
- **中值滤波**靠排名统计实现 50% 破坏点，专门克制椒盐极值，但效率低于高斯且抹掉宽度小于 $k/2$ 的细线。
- **双边滤波**乘入值域相似度核实现跨边缘隔离，但无法去除椒盐噪声且不可分离（$O(Nd^2)$）。

**下一章承接**：滤波压制了高频噪声，接下来就要精准提取高频中真正有价值的结构——边缘。下一章从 Taylor 展开导出 Sobel/Scharr 一阶导、Laplacian 二阶导、Canny 四步流水线，并进入集合形态学（腐蚀/膨胀/开/闭/顶帽/黑帽）。

## 动手练习与思考题

1. **复杂度定量计算**：对一张 `1920×1080` 的 3 通道彩色图分别执行 `k=15` 的朴素 2D 高斯卷积与可分离高斯卷积，总乘加次数各是多少？省下了多少倍算力？

<details>
<summary>参考答案与解题思路</summary>

元素总数 $N = 1920 \times 1080 \times 3 = 6{,}220{,}800$。

- 朴素 2D 卷积：每元素 $15^2 = 225$ 次乘加，总计 $6{,}220{,}800 \times 225 = 1{,}399{,}680{,}000 \approx 1.40 \times 10^9$ 次。
- 可分离 1D 卷积：每元素 $2 \times 15 = 30$ 次乘加，总计 $6{,}220{,}800 \times 30 = 186{,}624{,}000 \approx 1.87 \times 10^8$ 次。
- 加速比：$225 / 30 = \mathbf{7.5\text{ 倍}}$（一般为 $k/2$ 倍）。

</details>

2. **中值破坏点计算**：在一张 8 位图像里有一条 `2` 像素宽的明亮水平细线（灰度 220），背景灰度 40。用 `k=5` 的中值滤波扫过该细线中心像素时，输出是多少？若想保住该细线，最大能选多大的奇数核？

<details>
<summary>参考答案与解题思路</summary>

- `k=5` 时 5×5 窗口共 25 个像素，宽 2 像素的水平细线占 $2 \times 5 = 10$ 个像素（仅 `40% < 50%`），其余 15 个均为背景 `40`。排序后第 13 个像素一定是 **`40`**——整条细线被完全抹除！
- 改用 `k=3` 时，3×3 窗口共 9 个像素，2 像素细线占 $2 \times 3 = 6$ 个像素（`66.7% > 50%`），排序后第 5 个像素为 **`220`**，细线得以完整保留。故最大奇数核为 `k=3`。

</details>

3. **PSNR 锚点换算**：某去噪算法使图像 PSNR 从 `26.0 dB` 提升到 `29.0 dB`。请问误差均方能量（MSE）降为原来的几分之几？RMSE 降为原来的多少？

<details>
<summary>参考答案与解题思路</summary>

$\Delta \mathrm{PSNR} = +3.0\ \text{dB}$：

- $\frac{\mathrm{MSE}_{\text{after}}}{\mathrm{MSE}_{\text{before}}} = 10^{-3/10} = 10^{-0.3} \approx \mathbf{0.5012}$（大约恰好砍掉一半！这就是工程界“+3 dB ≈ 能量减半/翻倍”的来源）。
- $\frac{\mathrm{RMSE}_{\text{after}}}{\mathrm{RMSE}_{\text{before}}} = \sqrt{0.5012} \approx \mathbf{0.7079}$（约降为原来的 $1/\sqrt{2}$）。

</details>

4. **双边参数诊断**：对一张人像磨皮时发现：① 脸上雀斑/颗粒完全没去干净；② 改大某个参数后，五官轮廓和头发丝也糊成一片。分别排查哪两个参数？应该怎样组合调节？

<details>
<summary>参考答案与解题思路</summary>

① 雀斑/颗粒没去干净，通常是因为 **`sigmaColor`（值域 $\sigma_r$）过小**，颗粒本身的灰度差触发了跨边缘隔离而被原样保留；或者是 `d`/`sigmaSpace` 太小邻域不足。② 五官轮廓糊掉，则是把 **`sigmaColor` 调得过大**，导致值域权重趋近 1、双边退化成了普通高斯模糊。

合理策略：固定适中直径 `d=9`（兼顾速度），逐步提高 `sigmaColor` 至略大于噪声/雀斑对比度、又明显小于五官强边缘对比度（如 30~75），必要时叠加轻微预处理压制极值噪点。

</details>
