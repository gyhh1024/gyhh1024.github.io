---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 1
series_title: OpenCV
tags: [OpenCV, 图像内存模型, NumPy]
title: OpenCV 01 · 图像数学模型、内存布局与 API 契约
summary: 从连续光场采样量化出发，彻底讲透 BGR 顺序、BT.601 灰度公式、uint8 饱和/回绕、ndarray strides 视图共享、中文路径安全读写与绘图抗锯齿契约。
---

## 本章目标与前置知识

阅读完本章后，你应当能够独立做到以下五件事：

- 从采样定理（Nyquist）与量化误差（SQNR）出发，解释像素为何是有面积的离散采样值，以及 `float`/`uint8`/`uint16` 在动态范围上的差异。
- 准确推导并手算 ITU-R BT.601 灰度亮度值，说明 OpenCV 默认使用 BGR 顺序的历史根源及混用 RGB 的后果。
- 通过 `shape`、`dtype`、`strides` 三个属性画出任意切片视图与 `.copy()` 副本的底层内存布局，零失误规避 ROI 篡改原图的静默 bug。
- 区分 NumPy 的模 256 回绕与 OpenCV `cv2.add` 的饱和算术，并写出在 Windows 中文路径下绝对可靠的读写封装函数。
- 掌握核心绘图图元的坐标约定、抗锯齿（`LINE_AA`）混合公式、`getTextSize` 基线对齐机制以及 OpenCV 4.x 核心 I/O API 契约。

**前置知识**：熟悉 Python 基础语法与 NumPy 切片索引。建议安装 `opencv-python>=4.10,<5`（`opencv-python` 与 `opencv-contrib-python` 切勿同时安装，否则文件相互覆盖会导致模块时有时无；无显示器的服务器环境请选用 `opencv-python-headless`）。

> [!NOTE]
> OpenCV 4.x 与 5.x 在部分 API 上存在破坏性变更（例如 5.x 移除了 `CascadeClassifier`，改变了 `HoughLinesP` 返回形状与 `putText` 字模光栅化细节）。本系列以 **OpenCV 4.x** 为基准口径，并在涉及跨版本差异处显式标注。

## 图像 = 连续光场的离散采样与量化

现实世界中的场景是一幅连续函数 $I(x, y, \lambda)$：空间坐标 $(x, y)$ 连续，光谱波长 $\lambda$ 连续，入射光强连续。相机感光元件（CMOS/CCD）无法记录无穷维信息，它通过**采样（Sampling）**与**量化（Quantization）**两步将其压缩为计算机内存中的有限三维数组。

### 采样、积分与 Nyquist 混叠

传感器并非“用无限细的针在数学点上扎一下”，而是每个像素单元在曝光时间内对一小块矩形感光面积做光强积分。设连续光场为 $f(x, y)$，采样间隔为 $\Delta x, \Delta y$，离散像素值满足：

$$
I[m, n] = \iint_{\text{pixel}(m,n)} f(x, y)\,dx\,dy \approx f(m\Delta x, n\Delta y)
$$

采样间隔越小，分辨率越高，但硬性物理上限由 **Nyquist 采样定理**决定：若信号最高空间频率为 $f_{\max}$，采样率 $f_s$ 必须严格满足：

$$
f_s > 2 f_{\max}
$$

一旦违反该条件（例如把高分辨率条纹图直接抽点缩小），高频成分会“折叠”进低频带，产生无法与真实纹理区分的伪影，即**混叠（Aliasing）**与摩尔纹。因此，工程上缩小图像时必须“先低通滤波，再降采样”——这也是 `cv2.INTER_AREA` 区域平均优于直接隔点抽样的根本原因。

### 量化步长、位深与 SQNR

量化把连续归一化亮度 $[0, 1]$ 切分为 $2^B$ 个离散档位（$B$ 为位深）。对于最常见的 8 位无符号整型（`uint8`），共有 $2^8 = 256$ 档，取值范围 $[0, 255]$，量化步长为：

$$
q = \frac{1}{2^B - 1} = \frac{1}{255} \approx 0.00392
$$

若真实亮度落在两档之间，取整误差 $e \in [-q/2, q/2]$。在均匀分布假设下，量化均方误差为：

$$
\mathrm{MSE}_q = \int_{-q/2}^{q/2} \frac{e^2}{q}\,de = \frac{q^2}{12}
$$

由此可得满幅信号量化信噪比（SQNR）经验公式：

$$
\mathrm{SQNR} \approx 6.02B\ \text{dB}
$$

（对满幅正弦信号精确值为 $6.02B + 1.76\ \text{dB}$）。不同位深的信息容量对比如下：

| 位深 $B$ | NumPy `dtype` | 灰度档数 | 理论 SQNR | 典型应用场景 |
| --- | --- | --- | --- | --- |
| 8 bit | `uint8` | 256 | 约 48 dB | 普通显示、检测、JPEG/PNG |
| 10 bit | `uint16`（高位补零） | 1,024 | 约 60 dB | 电影后期、HDR 视频 |
| 12 bit | `uint16`（高位补零） | 4,096 | 约 72 dB | 工业相机 RAW、天文 |
| 16 bit | `uint16` | 65,536 | 约 96 dB | 医学影像、深度图、线性 HDR |

8 bit 照片在天空、墙面等平滑渐变处强行做对比度拉伸时，有限档位会被拉开成肉眼可见的阶梯，称为**色带（Banding）**。

```svg
<!-- caption: 图 1-1：连续光场经空间采样与 8-bit 量化为离散像素，以及 uint8 饱和与回绕对比 -->
<svg viewBox="0 0 760 265" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="265" rx="8" fill="var(--svg-bg)"/>

  <!-- 左侧：采样与量化 -->
  <rect x="18" y="18" width="356" height="229" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="196" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">连续光场 → 采样与量化</text>

  <!-- 坐标轴 -->
  <line x1="56" y1="196" x2="346" y2="196" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="56" y1="196" x2="56" y2="62" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="348" y="200" font-size="11" fill="var(--svg-muted)">x</text>
  <text x="42" y="66" font-size="11" fill="var(--svg-muted)">I</text>
  <text x="44" y="84" text-anchor="end" font-size="10" fill="var(--svg-muted)">255</text>
  <text x="44" y="138" text-anchor="end" font-size="10" fill="var(--svg-muted)">128</text>
  <text x="44" y="198" text-anchor="end" font-size="10" fill="var(--svg-muted)">0</text>

  <!-- 量化横线 -->
  <line x1="56" y1="80" x2="338" y2="80" stroke="var(--svg-border)" stroke-dasharray="4 3" stroke-width="1"/>
  <line x1="56" y1="109" x2="338" y2="109" stroke="var(--svg-border)" stroke-dasharray="4 3" stroke-width="1"/>
  <line x1="56" y1="138" x2="338" y2="138" stroke="var(--svg-border)" stroke-dasharray="4 3" stroke-width="1"/>
  <line x1="56" y1="167" x2="338" y2="167" stroke="var(--svg-border)" stroke-dasharray="4 3" stroke-width="1"/>

  <!-- 连续曲线 -->
  <path d="M56,178 C95,165 110,92 152,88 C194,84 210,162 252,148 C292,134 306,74 336,96"
        fill="none" stroke="var(--svg-accent)" stroke-width="2"/>

  <!-- 阶梯量化采样结果 -->
  <polyline points="56,167 96,167 96,138 136,138 136,80 176,80 176,109 216,109 216,138 256,138 256,138 296,138 296,109 336,109"
            fill="none" stroke="var(--svg-teal)" stroke-width="2"/>
  <circle cx="96" cy="138" r="3.5" fill="var(--svg-teal)"/>
  <circle cx="136" cy="80" r="3.5" fill="var(--svg-teal)"/>
  <circle cx="176" cy="109" r="3.5" fill="var(--svg-teal)"/>
  <circle cx="216" cy="138" r="3.5" fill="var(--svg-teal)"/>
  <circle cx="256" cy="138" r="3.5" fill="var(--svg-teal)"/>
  <circle cx="296" cy="109" r="3.5" fill="var(--svg-teal)"/>

  <!-- 标注 -->
  <text x="196" y="218" text-anchor="middle" font-size="11" fill="var(--svg-muted)">Δx 采样间隔（像素）｜ q 量化步长（256 档）</text>
  <rect x="86" y="226" width="12" height="4" fill="var(--svg-accent)"/>
  <text x="103" y="232" font-size="11" fill="var(--svg-ink)">连续光场 f(x)</text>
  <rect x="206" y="226" width="12" height="4" fill="var(--svg-teal)"/>
  <text x="223" y="232" font-size="11" fill="var(--svg-ink)">量化数组 I[m]</text>

  <!-- 右侧：uint8 饱和 vs 回绕 -->
  <rect x="392" y="18" width="350" height="229" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="567" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">uint8 加法溢出：饱和 vs 模 256 回绕</text>

  <!-- 示例输入条 -->
  <rect x="414" y="58" width="306" height="32" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="567" y="79" text-anchor="middle" font-size="12" fill="var(--svg-ink)">原像素 = 235（浅灰背景）｜提亮 +100 ⇒ 理论值 335</text>

  <!-- 饱和路径 -->
  <rect x="414" y="108" width="306" height="52" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="428" y="128" font-size="12" font-weight="600" fill="var(--svg-green)">cv2.add(img, 100)  → 饱和截断（正确）</text>
  <text x="428" y="148" font-size="11" fill="var(--svg-ink)">min(max(235 + 100, 0), 255) = 255（保持纯白）</text>

  <!-- 回绕路径 -->
  <rect x="414" y="172" width="306" height="58" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="428" y="192" font-size="12" font-weight="600" fill="var(--svg-rose)">img + np.uint8(100) → 模 256 回绕（静默坑）</text>
  <text x="428" y="212" font-size="11" fill="var(--svg-ink)">335 mod 256 = 79（白背景骤变深灰，暗部 30→130</text>
  <text x="428" y="225" font-size="11" fill="var(--svg-ink)">反而比背景更亮，图像亮度反转）</text>
</svg>
```

### 不要忽略 Gamma 编码与 EXIF 方向

数码相机传感器输出近似线性光强，但人眼对暗部亮度变化更敏感。为了让有限的 8 bit 在暗部保留更多层次，JPEG/PNG 普遍经过 **sRGB / Gamma 传递函数**（近似 $I_{\text{enc}} \approx I_{\text{lin}}^{1/2.2}$）编码后存储。这带来两个工程推论：

1. sRGB 数值 `100` 和 `200` 的算术平均 `150`，在物理光强上并非亮度的中点；普通检测/分割可以接受，但精确颜色测量或物理渲染必须先解码回线性空间。
2. `cv2.imread` 默认不做色彩管理（ICC Profile），但默认会按照片 **EXIF Orientation** 元数据自动旋转像素（可用 `cv2.IMREAD_IGNORE_ORIENTATION` 关闭）。如果同一张手机照片在 OpenCV 与其他库里宽高相反，先排查 EXIF，而非怀疑 `shape` 约定。

## 色彩顺序、灰度公式与 `uint8` 算术

### 为什么 OpenCV 默认是 BGR

早期桌面相机采集库与 Windows BMP 文件格式沿用小端字节序思维，将三通道顺序定为 **B（蓝）、G（绿）、R（红）**。OpenCV 保留了这一历史约定：`img[y, x]` 返回的三个分量依次是 `[B, G, R]`。当你把 OpenCV 读入的图像直接交给 `matplotlib.pyplot.imshow`（期望 RGB）或深度学习模型（多数训练管线为 RGB）时，画面红蓝通道会静默互换——人物肤色发蓝、警告红框变青，且**完全不报错**。

### ITU-R BT.601 灰度加权公式

很多初学者会把灰度化写成三通道等权平均 $(R+G+B)/3$，但人眼视锥细胞对不同波长的敏感度极不均衡：绿光最强，红光次之，蓝光最弱。等权平均会让纯绿图和纯蓝图变成同一亮度，明显违背感知。

OpenCV 的 `cv2.IMREAD_GRAYSCALE` 与 `cv2.COLOR_BGR2GRAY` 均采用 **ITU-R BT.601** 亮度公式：

$$
Y = 0.299R + 0.587G + 0.114B
$$

**手算算例**：设某像素为 BGR `(30, 120, 240)`（注意顺序：蓝 $B=30$，绿 $G=120$，红 $R=240$）：

$$
Y = 0.114 \times 30 + 0.587 \times 120 + 0.299 \times 240 = 3.42 + 70.44 + 71.76 = 145.62 \rightarrow 146
$$

（若误按等权平均计算得 $(30+120+240)/3 = 130$，整整偏暗 16 级。OpenCV 底层使用定点整数系数近似以加速 SIMD 吞吐，与浮点结果最多差 $\pm 1$ 级。）

此外，灰度图的 `shape` 是二维 `(H, W)`，而非 `(H, W, 1)`。后续诸如 `Canny`、`adaptiveThreshold`、`findContours` 等单通道算子都以此为前提。

### `uint8` 饱和算术 vs 模 256 回绕

图像处理中的“提亮”“叠加”绝不能直接写 NumPy 加减法（当两端都是 `uint8` 时）。对比两种算术行为：

- **NumPy `uint8` `+` / `-`**：严格按 CPU 无符号整数指令执行模 256 回绕（如 `235 + 100 = 335 mod 256 = 79`；`10 - 30 = -20 mod 256 = 236`）。
- **OpenCV `cv2.add` / `cv2.subtract` / `cv2.addWeighted`**：执行**饱和截断（Saturation Cast）**，超出 `[0, 255]` 时钳制到边界 `0` 或 `255`（如 `235 + 100 = 255`）。

如图 1-1 右侧所示，给浅灰背景（235）上带有暗部物体（30）的图像提亮 100：用 `cv2.add` 后背景变为纯白 255、物体变为 130，视觉自然；若误用 NumPy `uint8` 回绕，背景崩塌为深灰 79，暗部物体 130 反而比背景更亮，整幅画面出现严重伪影。

> [!WARNING]
> 在 Python 标量与 NumPy 2.0 之前，写 `img + 100` 的结果还可能因 NumPy 版本不同而在 `uint8` 回绕与 `int16`/`int64` 升格之间变化（NumPy 2.0 起严格遵循 NEP 50 弱类型提升规则）。做图像算术时**永远显式使用** `cv2.add`、`cv2.addWeighted` 或先 `.astype(np.float32)` 再 `np.clip(..., 0, 255).astype(np.uint8)`。

## `ndarray` 内存布局、Strides 与 ROI 视图共享

理解 OpenCV 的性能与内存坑，关键在于看清图像在内存中的一维扁平排布。图像坐标系与数学直角坐标系不同：**原点 $(0, 0)$ 在左上角，$x$ 轴向右递增（列），$y$ 轴向下递增（行）**。因此索引永远是**先 `y`（行）后 `x`（列）**：

$$
\text{img}[y, x] = [B, G, R]
$$

对于一张 `shape = (H, W, C)`、`dtype = uint8` 的 C 连续（行优先）图像，元素 `(y, x, c)` 相对于首地址 `base_ptr` 的字节偏移为：

$$
\text{offset}(y, x, c) = y \cdot s_0 + x \cdot s_1 + c \cdot s_2
$$

其中步长元组 $\text{strides} = (s_0, s_1, s_2)$ 分别为：

$$
s_0 = W \cdot C \cdot \text{itemsize}, \qquad s_1 = C \cdot \text{itemsize}, \qquad s_2 = \text{itemsize}
$$

**具体算例**：设 `img` 为 `(600, 800, 3)` 的 `uint8` 图像（`itemsize = 1`）：

- 总内存占用：$600 \times 800 \times 3 = 1{,}440{,}000\ \text{B} \approx 1.37\ \text{MiB}$。
- `img.strides` 为 `(2400, 3, 1)`：跳到下一行跨越 $800 \times 3 = 2400$ 字节，跳到下一列跨越 3 字节，通道间相隔 1 字节。
- 执行切片 `roi = img[100:300, 200:500]`：
  - NumPy **不会复制任何像素**，仅创建一个轻量级视图头（View Header），把数据指针指向偏移 $100 \times 2400 + 200 \times 3 = 240{,}600$ 字节处。
  - `roi.shape = (200, 300, 3)`，但 **`roi.strides` 依然是 `(2400, 3, 1)`**！因为它每走完 300 列后，必须跳过原图剩余的 500 列才能到达下一行。
  - 此时 `roi.base is img` 为 `True`，`roi.flags['C_CONTIGUOUS']` 为 `False`。
- 执行深拷贝 `patch = roi.copy()`：
  - NumPy 新分配一块紧凑内存：$200 \times 300 \times 3 = 180{,}000$ 字节。
  - `patch.strides` 缩紧为 `(900, 3, 1)`（因为每行仅 $300 \times 3 = 900$ 字节），`patch.base is None` 为 `True`。

```svg
<!-- caption: 图 1-2：ndarray 形状 (600,800,3) 的 ROI 零拷贝视图偏移与 .copy() 独立连续内存对比 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-b1" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-g1" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="8" fill="var(--svg-bg)"/>

  <!-- 左侧：原图逻辑二维视图 -->
  <rect x="24" y="24" width="210" height="160" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="129" y="16" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">img (600, 800, 3)</text>
  <!-- 原图上的 ROI 高亮块 -->
  <rect x="76" y="52" width="78" height="54" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="115" y="76" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-amber)">ROI</text>
  <text x="115" y="91" text-anchor="middle" font-size="10" fill="var(--svg-ink)">200×300</text>
  <text x="32" y="42" font-size="10" fill="var(--svg-muted)">(0,0)</text>
  <text x="228" y="42" text-anchor="end" font-size="10" fill="var(--svg-muted)">x→800</text>
  <text x="32" y="176" font-size="10" fill="var(--svg-muted)">y↓600</text>
  <!-- 属性框 -->
  <rect x="24" y="198" width="210" height="62" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="34" y="216" font-size="11" fill="var(--svg-ink)">shape   = (600, 800, 3)</text>
  <text x="34" y="233" font-size="11" fill="var(--svg-ink)">strides = (2400, 3, 1)</text>
  <text x="34" y="250" font-size="11" fill="var(--svg-muted)">连续内存：1,440,000 B</text>

  <!-- 右上：共享物理缓冲（视图） -->
  <text x="515" y="20" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">一维物理内存缓冲（行优先连续排布）</text>
  <rect x="275" y="34" width="460" height="36" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="308" y="56" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Row 0..99</text>
  <!-- ROI 行段 -->
  <rect x="348" y="34" width="90" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="393" y="56" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">Row 100 ROI</text>
  <rect x="438" y="34" width="76" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="476" y="56" text-anchor="middle" font-size="10" fill="var(--svg-muted)">跳过 500×3</text>
  <rect x="514" y="34" width="90" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="559" y="56" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">Row 101 ROI</text>
  <rect x="604" y="34" width="131" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="670" y="56" text-anchor="middle" font-size="10" fill="var(--svg-muted)">... Row 599</text>

  <!-- 指针：roi 视图 -->
  <line x1="348" y1="108" x2="348" y2="74" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-b1)"/>
  <rect x="275" y="108" width="225" height="62" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="287" y="127" font-size="12" font-weight="600" fill="var(--svg-accent)">roi = img[100:300, 200:500]</text>
  <text x="287" y="144" font-size="11" fill="var(--svg-ink)">偏移 +240,600 B ｜ strides=(2400,3,1)</text>
  <text x="287" y="160" font-size="11" fill="var(--svg-rose)">共享内存：修改 roi 直接篡改 img！</text>

  <!-- 行跨度括号 -->
  <line x1="348" y1="84" x2="514" y2="84" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="348" y1="80" x2="348" y2="88" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="514" y1="80" x2="514" y2="88" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="431" y="96" text-anchor="middle" font-size="10" fill="var(--svg-amber)">s₀ = 2400 B</text>

  <!-- 右下：深拷贝独立缓冲 -->
  <line x1="560" y1="108" x2="560" y2="188" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr-g1)" stroke-dasharray="4 3"/>
  <text x="615" y="152" font-size="11" fill="var(--svg-green)">.copy() 复制像素</text>

  <rect x="275" y="192" width="460" height="68" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="287" y="212" font-size="12" font-weight="600" fill="var(--svg-green)">patch = roi.copy()（独立连续新内存：180,000 B）</text>
  <rect x="287" y="222" width="120" height="26" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="347" y="239" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Row 0 (900 B)</text>
  <rect x="409" y="222" width="120" height="26" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="469" y="239" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Row 1 (900 B)</text>
  <rect x="531" y="222" width="192" height="26" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="627" y="239" text-anchor="middle" font-size="10" fill="var(--svg-ink)">... strides=(900,3,1) | base is None</text>

  <!-- 原图指向缓冲连接 -->
  <path d="M234,90 C252,90 250,52 271,52" fill="none" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-b1)"/>
</svg>
```

> [!TIP]
> 视图并非坏事：在原图上原地叠加水印或遮罩时，切片视图实现了零拷贝高速写入；但凡函数契约要求“返回独立裁剪块”，**必须显式调用 `.copy()`**。另外，通道拆分 `b, g, r = cv2.split(img)` 会返回新拷贝的三个二维数组，而切片 `img[:, :, 0]` 是零拷贝视图（但步长不连续，若需传给 C 扩展连续缓冲，再 `np.ascontiguousarray`）。

## 编解码、中文路径安全读写与绘图图元契约

### `imread` 三种常用 `flags` 与编解码差异

图像文件是压缩后的字节流，并非原始像素矩阵。不同格式的损失特性差异显著：

| 格式 | 核心压缩算法 | 有损/无损 | 典型伪影 | Alpha 与位深 |
| --- | --- | --- | --- | --- |
| JPEG | 8×8 DCT + 量化 + 熵编码 + 4:2:0 色度下采样 | 有损 | 块效应、蚊子噪声、红蓝边缘模糊 | 无 Alpha，通常 8 bit |
| PNG | 行滤波（Sub/Up/Avg/Paeth）+ DEFLATE | 无损 | 无 | 支持 Alpha、8/16 bit |
| BMP | 通常不压缩 | 无损 | 无（体积大） | 支持多位深 |
| WebP | 帧内预测/变换 + 熵编码 | 有损或无损 | 有损似 JPEG | 支持 Alpha |

调用 `cv2.imread(path, flags)` 时，不同 `flags` 决定了返回数组的确定性：

| `flags` | 典型 `shape` | 典型 `dtype` | 说明 |
| --- | --- | --- | --- |
| `cv2.IMREAD_COLOR`（默认） | `(H, W, 3)` | `uint8` | 强制三通道 BGR，静默丢弃 PNG 透明通道，16 bit 降为 8 bit |
| `cv2.IMREAD_GRAYSCALE` | `(H, W)` | `uint8` | 解码阶段直接按 BT.601 降维成单通道 |
| `cv2.IMREAD_UNCHANGED` | `(H, W, 3/4)` | `uint8` 或 `uint16` | **形状与位深不确定**，读 16 bit PNG 若按 8 bit 写阈值会彻底失效 |

### Windows 中文路径静默失败与安全封装

OpenCV 底层使用传统 C 接口 `fopen` 打开文件，在 Windows 默认 GBK/ANSI 代码页下遇到中文路径会直接失败，且 `cv2.imread` **不抛异常、静默返回 `None`**。报错往往延迟到几十行之后的 `cv2.cvtColor` 才炸出 `Assertion failed (!_src.empty())`。同理，`cv2.imwrite` 失败时只返回 `False`，不抛异常。

标准工业级封装是使用 `np.fromfile` 读裸字节 + `cv2.imdecode` 解码；保存时用 `cv2.imencode` 编码 + `.tofile` 写盘，并在失败时主动抛异常：

```python
import os
import cv2
import numpy as np


def cv_imread(path: str, flags: int = cv2.IMREAD_COLOR) -> np.ndarray:
    """支持中文路径的安全读图函数，失败立即抛异常。"""
    if not os.path.exists(path):
        raise FileNotFoundError(f"图像文件不存在: {path}")
    raw = np.fromfile(path, dtype=np.uint8)
    img = cv2.imdecode(raw, flags)
    if img is None:
        raise ValueError(f"图像解码失败（非合法图片或已损坏）: {path}")
    return img


def cv_imwrite(path: str, img: np.ndarray, params: list | None = None) -> None:
    """支持中文路径的安全写图函数，依据扩展名选择编码器。"""
    ext = os.path.splitext(path)[1]
    if not ext:
        raise ValueError(f"路径缺少图像扩展名: {path}")
    ok, buf = cv2.imencode(ext, img, params or [])
    if not ok:
        raise IOError(f"图像编码失败: {path}")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    buf.tofile(path)
```

### 绘图图元、抗锯齿（`LINE_AA`）与 `getTextSize`

OpenCV 的绘图函数（`line`、`rectangle`、`circle`、`ellipse`、`fillPoly`、`putText`）本质上是**原地修改 `uint8` 数组的光栅化器**，返回值均为 `None`——千万别写成 `img = cv2.circle(img, ...)`，那会把整张画布覆盖成 `None`！

关键机制与约定如下：

1. **坐标裁剪与顺序**：所有绘图 API 的点都是 `(x, y)`，必须是 Python `int`；画到画布 `[0, W) × [0, H)` 外的部分会被静默裁剪，不报错。`rectangle` 的两个参数是对角点且**两端都包含**，因此 `(100, 100)` 到 `(200, 200)` 填充后的像素数是 $101 \times 101 = 10{,}201$。
2. **连通方式 vs 抗锯齿**：`LINE_4` / `LINE_8` 描述 1 像素细线的邻域连通性；`LINE_AA` 则根据图元覆盖像素的面积比例 $\alpha \in [0, 1]$ 做前景背景混合：
   $$
   C_{\text{out}} = \alpha C_{\text{fg}} + (1 - \alpha) C_{\text{bg}}
   $$
   例如把白色文字 `(255, 255, 255)` 画在背景 `(30, 30, 30)` 上，覆盖一半（$\alpha=0.5$）的边缘像素值为 $0.5 \times 255 + 0.5 \times 30 = 142.5 \rightarrow 143$。因此抗锯齿边缘不再是纯色，做单元测试取样时务必避开边缘 1~2 像素。
3. **多边形奇偶规则**：`cv2.fillPoly(img, [pts], color)` 的点集必须为 `np.int32` 的 `(N, 2)` 数组并**外层再套一个 list**；它采用奇偶规则（射线穿过边界奇数次为内部），所以自相交五角星正中央的重叠区会被挖空（OpenCV 无 nonzero winding 选项）。
4. **文字基线（Baseline）对齐**：`putText` 仅支持 ASCII Hershey 矢量笔画字体（中文变 `?????` 不报错），且 `org=(x0, y0)` 是**基线左端点**而非左上角。调用 `(w, h), base = cv2.getTextSize(...)`（注意返回值套了两层！）后，文字实际占据的包围盒是左上 `(x0, y0 - h)`、右下 `(x0 + w, y0 + base)`。

## 完整可运行代码与预期输出

下面这段完整脚本在内存中构造一张 `(600, 800, 3)` 的测试画布，依次验证 BT.601 灰度公式、`uint8` 饱和与回绕对比、`strides` 与 ROI 视图共享、安全读写往返以及带 `LINE_AA` 和 `getTextSize` 顶对齐的绘图流程：

```python
import os
import tempfile
import cv2
import numpy as np


def cv_imread(path: str, flags: int = cv2.IMREAD_COLOR) -> np.ndarray:
    if not os.path.exists(path):
        raise FileNotFoundError(f"文件不存在: {path}")
    img = cv2.imdecode(np.fromfile(path, dtype=np.uint8), flags)
    if img is None:
        raise ValueError(f"解码失败: {path}")
    return img


def cv_imwrite(path: str, img: np.ndarray) -> None:
    ext = os.path.splitext(path)[1]
    ok, buf = cv2.imencode(ext, img)
    if not ok:
        raise IOError(f"编码失败: {path}")
    buf.tofile(path)


def main() -> None:
    # 1. 创建浅灰背景画布 (600, 800, 3) uint8
    canvas = np.full((600, 800, 3), (235, 235, 235), dtype=np.uint8)
    print(f"canvas shape={canvas.shape}, dtype={canvas.dtype}, strides={canvas.strides}")

    # 2. 验证 uint8 饱和 vs 模 256 回绕
    bg_pixel = np.array([[[235, 235, 235]]], dtype=np.uint8)
    sat = cv2.add(bg_pixel, np.array([[[100, 100, 100]]], dtype=np.uint8))
    wrap = bg_pixel + np.uint8(100)
    print(f"uint8 235+100 -> cv2.add={sat[0, 0, 0]}, numpy wrap={wrap[0, 0, 0]}")

    # 3. 验证 BT.601 灰度公式: BGR=(30, 120, 240)
    bgr_px = np.array([[[30, 120, 240]]], dtype=np.uint8)
    gray_cv = cv2.cvtColor(bgr_px, cv2.COLOR_BGR2GRAY)[0, 0]
    gray_formula = 0.114 * 30 + 0.587 * 120 + 0.299 * 240
    print(f"BT.601 BGR(30,120,240) -> formula={gray_formula:.2f}, cv2={gray_cv}")

    # 4. 验证 ROI 视图共享内存与 .copy() 独立副本
    roi_view = canvas[100:300, 200:500]
    roi_copy = roi_view.copy()
    print(f"roi_view strides={roi_view.strides}, shares_mem={roi_view.base is canvas}")
    print(f"roi_copy strides={roi_copy.strides}, shares_mem={roi_copy.base is canvas}")

    roi_view[:] = (30, 120, 240)
    print(f"改写 roi_view 后原图 canvas[100,200]={canvas[100, 200].tolist()}")
    roi_copy[:] = (0, 255, 0)
    print(f"改写 roi_copy 后原图 canvas[100,200]={canvas[100, 200].tolist()}")

    # 5. 绘制图元：实心圆、空心矩形、多边形与 getTextSize 顶对齐文字
    cv2.rectangle(canvas, (100, 100), (200, 200), (0, 180, 0), 3)
    cv2.circle(canvas, (600, 200), 60, (0, 0, 220), -1, lineType=cv2.LINE_AA)
    tri = np.array([[520, 420], [680, 420], [600, 310]], dtype=np.int32)
    cv2.fillPoly(canvas, [tri], (220, 80, 40))

    label = "OPENCV 01"
    (tw, th), baseline = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 1.2, 2)
    # 顶对齐到左上角 (40, 40) -> 基线 y 应为 40 + th
    cv2.putText(canvas, label, (40, 40 + th), cv2.FONT_HERSHEY_SIMPLEX,
                1.2, (30, 30, 30), 2, cv2.LINE_AA)
    print(f"text size: w={tw}, ascent={th}, descent={baseline}")

    # 6. 中文路径安全读写往返（无损 PNG）
    with tempfile.TemporaryDirectory() as tmp:
        zh_path = os.path.join(tmp, "测试图像_示例.png")
        cv_imwrite(zh_path, canvas)
        reloaded = cv_imread(zh_path, cv2.IMREAD_COLOR)
        gray_reloaded = cv_imread(zh_path, cv2.IMREAD_GRAYSCALE)
        print(f"roundtrip exact_equal={np.array_equal(canvas, reloaded)}, gray_shape={gray_reloaded.shape}")


if __name__ == "__main__":
    main()
```

预期输出如下（不同平台字体度量可能使 `tw` 浮动 1~2 像素，其余数值严格确定）：

```text
canvas shape=(600, 800, 3), dtype=uint8, strides=(2400, 3, 1)
uint8 235+100 -> cv2.add=255, numpy wrap=79
BT.601 BGR(30,120,240) -> formula=145.62, cv2=146
roi_view strides=(2400, 3, 1), shares_mem=True
roi_copy strides=(900, 3, 1), shares_mem=False
改写 roi_view 后原图 canvas[100,200]=[30, 120, 240]
改写 roi_copy 后原图 canvas[100,200]=[30, 120, 240]
text size: w=206, ascent=27, descent=11
roundtrip exact_equal=True, gray_shape=(600, 800)
```

## 常见坑与失效场景

下表汇总本章最核心的 **API 契约与不报错的静默坑**：

| API 调用 | 输入约束 | 返回值（shape / dtype） | 静默坑与修复策略 |
| --- | --- | --- | --- |
| `cv2.imread(path, flags)` | 路径存在且合法 | `(H,W,3)` / `(H,W)` / `(H,W,4)` | 中文路径或缺失时静默返回 `None`；统一改用 `imdecode(np.fromfile(...))` 并主动判空抛异常 |
| `cv2.imwrite(path, img)` | 扩展名合法、位深兼容 | `bool`（成功 `True`/失败 `False`） | 失败不抛异常；扩展名错则静默换编码器；浮点图或 `uint16` 直接写 JPG 会失真/失败 |
| `cv2.imshow(win, img)` | `uint8` / `uint16` / `float32` | `None` | `float` 图被假定值域 `[0, 1]`，传 `[0, 255]` 会显示成一片纯白；漏写 `waitKey` 窗口不刷新；`-1 & 0xFF == 255` |
| `img[y0:y1, x0:x1]` | 先行 `y` 后列 `x` | 共享内存视图 | 修改切片直接篡改原图；越界或负索引不报错（负索引会从数组末尾回绕！）；需要独立副本必须 `.copy()` |
| `cv2.line/circle/rectangle` | 坐标必须 Python `int` | **`None`**（原地修改） | 写成 `img = cv2.circle(img, ...)` 把画布覆写为 `None`；画到画布外被静默裁剪 |
| `cv2.fillPoly(img, [pts], c)` | `pts` 为 `np.int32` `(N,2)` 且外层套 list | **`None`** | 漏写外层 `[]` 或误传 `float64` 会解析异常；自相交多边形中心被奇偶规则挖空 |
| `cv2.putText` / `getTextSize` | ASCII 字符串，`org` 为基线左端 | `None` / `((w, h), baseline)` | 中文变 `?????` 不报错；`getTextSize` 返回双层元组，解包须写 `(w, h), bl = ...` |
| `np.full((H, W, 3), c, np.uint8)` | 务必显式指定 `dtype` | `(H, W, 3)` `uint8` | 漏写 `np.uint8` 默认变 `int64`，后续 `imshow`/`imwrite` 深度不支持直接崩溃 |

> [!CAUTION]
> 切勿混用 `cv2.add` 与 `+`，也切勿在未判空的情况下对 `imread` 返回值做 `.shape` 或 `cvtColor`。另一个高频隐患是 `cv2.split`/`cv2.merge` 顺序：拆分后若误把 `(r, g, b)` 传回后续期望 BGR 的算子，所有下游颜色阈值会静默全废。

## 本章小结

- 图像是连续光场经**空间积分采样**（受限于 Nyquist 定理 $f_s > 2f_{\max}$）与**有限档位量化**（$B$ bit 对应约 $6.02B\ \text{dB}$ SQNR）得到的 `ndarray`，像素并非无限小的点。
- OpenCV 默认通道为 **BGR**，灰度转换遵循 **BT.601**（$Y = 0.299R + 0.587G + 0.114B$），图像运算必须采用**饱和算术**（`cv2.add` / `addWeighted`）防止模 256 回绕。
- NumPy 数组按行优先排布，切片返回共享底层内存的**视图**（`strides` 不变、仅偏移首指针），独立数据必须显式 `.copy()`。
- Windows 下必须用 `np.fromfile` + `imdecode` / `imencode` + `tofile` 实现中文路径安全 I/O，并将绘图函数视为原地修改返回 `None` 的光栅化器。

**下一章承接**：我们已经在 BGR 空间建立起数组直觉，但 RGB/BGR 的三个通道同时与光照强度耦合，一遇到阴影阈值立刻崩溃。下一章将通过严谨的数学推导拆解 HSV/Lab 颜色空间、直方图均衡化（CDF）以及 Otsu/局部自适应阈值分割。

## 动手练习与思考题

1. **内存与步长手算**：一张 `1080p`（高 $1080$、宽 $1920$）的 4 通道 BGRA `uint16` 图像，占多少字节？其 `strides` 是多少？执行 `sub = img[200:500, 100:700]` 后，`sub.strides` 与 `sub.copy().strides` 各是多少？起始字节偏移是多少？

<details>
<summary>参考答案与解题思路</summary>

`uint16` 的 `itemsize = 2` 字节，通道数 $C = 4$，故每像素占 $4 \times 2 = 8$ 字节。

- 总字节数：$1080 \times 1920 \times 8 = 16{,}588{,}800\ \text{B} \approx 15.82\ \text{MiB}$。
- `img.strides`：$s_0 = 1920 \times 8 = 15{,}360$，$s_1 = 8$，$s_2 = 2$，即 `(15360, 8, 2)`。
- 切片 `sub = img[200:500, 100:700]` 的形状为 `(300, 600, 4)`，但视图仍共享原缓冲，`sub.strides` 不变，仍为 `(15360, 8, 2)`。
- 起始字节偏移：$200 \times 15{,}360 + 100 \times 8 = 3{,}072{,}000 + 800 = 3{,}072{,}800\ \text{B}$。
- 深拷贝 `sub.copy()` 重新按行宽度 600 紧凑排布，`strides` 为 `(600 × 8, 8, 2) = (4800, 8, 2)`。

</details>

2. **混叠与量化分析**：一张 `uint8` 灰度图在暗部像素值为 `40` 和 `60`，经过 sRGB 近似 gamma 2.2 编码存储。如果直接对这两个编码值做算术平均得到 `50`，物理线性光强是偏亮还是偏暗？请代入计算说明。

<details>
<summary>参考答案与解题思路</summary>

假设归一化编码值 $v \in [0, 1]$，近似线性光强 $L = v^{2.2}$：

- $40/255 \approx 0.1569 \Rightarrow L_1 \approx 0.1569^{2.2} \approx 0.0170$
- $60/255 \approx 0.2353 \Rightarrow L_2 \approx 0.2353^{2.2} \approx 0.0414$
- 物理光强的真实平均值：$(0.0170 + 0.0414)/2 = 0.0292$，对应正确的编码值 $0.0292^{1/2.2} \times 255 \approx 51.0$（或更高对比度如 `0` 与 `255` 时差别极其惊人：线性均值 $0.5 \Rightarrow 0.5^{1/2.2}\times 255 \approx 186$，而非直接平均的 `127.5`！）。

由于 $f(v) = v^{2.2}$ 是严格凸函数，由 Jensen 不等式 $\big(\frac{v_1+v_2}{2}\big)^{2.2} < \frac{v_1^{2.2}+v_2^{2.2}}{2}$，直接在 sRGB 编码值上平均得到的物理光强**系统性偏暗**。

</details>

3. **编程实现与边界校验**：请编写函数 `safe_crop_with_pad(img, x, y, w, h, pad=8)`，从图像中按目标框 `(x, y, w, h)` 四周外扩 `pad` 像素裁剪出**独立副本**，并保证即便目标贴着图像边缘也不会发生负索引回绕或越界。同时返回实际裁剪左上角偏移 `(x0, y0)`。

<details>
<summary>参考答案与解题思路</summary>

```python
import numpy as np


def safe_crop_with_pad(
    img: np.ndarray, x: int, y: int, w: int, h: int, pad: int = 8
) -> tuple[np.ndarray, tuple[int, int]]:
    img_h, img_w = img.shape[:2]
    x0 = max(0, int(x) - pad)
    y0 = max(0, int(y) - pad)
    x1 = min(img_w, int(x) + int(w) + pad)
    y1 = min(img_h, int(y) + int(h) + pad)
    if x1 <= x0 or y1 <= y0:
        raise ValueError(f"裁剪区域为空: ({x0}, {y0}) -> ({x1}, {y1})")
    return img[y0:y1, x0:x1].copy(), (x0, y0)
```

核心要点有三：① 分别用 `max(0, ...)` 与 `min(img_w/img_h, ...)` 夹取，避免 Python 负索引从尾部静默回绕；② `shape[0]` 是高、`shape[1]` 是宽，切勿写反；③ 末尾调用 `.copy()` 切断与原图的内存共享。

</details>

4. **绘图排错**：某开发者写出以下代码想在画布上画一个红色实心三角形并在顶部加标题，结果报错或画面异常。请逐一指出其中的 4 处缺陷并给出修正：
   ```python
   canvas = np.zeros((400, 600, 3))
   pts = np.array([[100, 300], [200, 150], [300, 300]])
   canvas = cv2.fillPoly(canvas, pts, (255, 0, 0))
   (w, h) = cv2.getTextSize("标题", cv2.FONT_HERSHEY_SIMPLEX, 1.0, 2)
   ```

<details>
<summary>参考答案与解题思路</summary>

1. **漏写 `dtype=np.uint8`**：`np.zeros((400, 600, 3))` 默认生成 `float64`，导致后续绘图与保存行为异常；应加 `dtype=np.uint8`。
2. **颜色通道反了 + `fillPoly` 缺外层方括号与 `int32` + 覆写 `canvas`**：红色 BGR 应为 `(0, 0, 255)` 而非 `(255, 0, 0)`；`pts` 必须为 `np.int32` 且套成 `[pts]`；`fillPoly` 原地修改返回 `None`，不能 `canvas = cv2.fillPoly(...)`。
3. **`getTextSize` 解包错误**：它返回双层元组 `((w, h), baseline)`，直接写 `(w, h) = ...` 会抛出解包或类型语义错误。
4. **`putText` 不支持中文**：`"标题"` 会被渲染成 `??`（不报错），需改用 ASCII 字符串或通过 Pillow 加载 TrueType 字体绘制后再转回 NumPy 数组。

</details>
