---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 1
series_title: FFmpeg
tags: [FFmpeg, 采样定理, YUV色彩空间, 容器与编码]
title: FFmpeg 01 · 音视频基础、采样定理与 YUV 色彩空间
summary: 从模拟信号数字化、奈奎斯特采样定理与量化信噪比出发，推导 PCM/原始视频码率、YUV420p 平面布局、BT.601/BT.709 矩阵及容器与编码分工。
---

## 本章目标与前置知识

本系列面向希望从底层原理一路掌握到 C API 工程实战的读者，共 8 章。本章是整条音视频知识链的物理与数学地基——如果连“一秒钟视频到底占多少字节”“为什么绿屏发暗”“MP4 和 H.264 究竟是什么关系”都含混不清，后续调试 FFmpeg 滤镜、排查色彩偏差或编写播放器时就会寸步难行。读完本章后，你应当能够：

- 说清模拟信号转数字信号的三个不可逆步骤：**采样、量化、编码**，并用**奈奎斯特-香农采样定理**精确算出混叠后的虚假频率。
- 推导均匀量化的信噪比公式 $\text{SQNR} \approx 6.02B + 1.76\text{ dB}$，并熟练计算任意采样率、位深、声道数、分辨率与帧率下的未压缩 PCM 及原始视频码率。
- 掌握 **YUV（YCbCr）** 亮度-色度分离思想，准确画出 YUV444、YUV422、YUV420p 的采样网格与内存平面布局（Planar Layout）。
- 推导 **BT.601** 与 **BT.709** 的 RGB↔YUV 变换矩阵，定量解释**矩阵混用偏色**与 **TV/PC Range（Limited vs Full）黑位发灰**这两大高频生产事故。
- 彻底区分**封装容器（MP4/MKV/FLV/TS）**与**编码格式（H.264/HEVC/AV1/AAC/Opus）**的职责边界，理解无损封装转换与重编码的本质差异。

**前置知识**：高中三角函数与对数、基础矩阵向量乘法，以及能够阅读基础 Python 3 脚本。

## 模拟信号到数字信号：采样、量化与编码

真实世界的声音是随时间连续变化的空气压强波 $x(t)$，真实世界的画面是随空间与时间连续变化的光强场 $I(x, y, t)$。计算机只能存储有限个离散的二进制整数，因此数字化（Analog-to-Digital Conversion, ADC）必须经过三道关口：

1. **采样（Sampling）**：在时间轴（对音频）或空间轴与时间轴（对视频）上以固定间隔切分，将连续定义域变为离散序列 $x[n] = x(nT_s)$，其中采样率 $f_s = 1 / T_s$。**损失的是高频变化细节**。
2. **量化（Quantization）**：将每个采样点连续无限精度的幅值映射到有限个离散电平（例如 16 位有符号整数共有 $2^{16} = 65536$ 个台阶）。**引入的是不可逆的量化误差（量化噪声）**。
3. **编码（Coding）**：把离散电平表示成比特流（如无压缩的 PCM，或进一步通过变换与熵编码压缩为 AAC、H.264 等）。

### 奈奎斯特采样定理与混叠算例

“采样率要设多高才不会失真？”答案由奈奎斯特-香农采样定理（Nyquist-Shannon Sampling Theorem）给出：若连续带限信号 $x(t)$ 的最高频率严格小于 $f_{\max}$，则当且仅当采样率满足：

$$
f_s > 2 f_{\max}
$$

时，离散序列 $x[n]$ 才完整保留了原信号的全部信息，并能通过理想低通滤波器（Sinc 插值）无损重构出 $x(t)$。临界频率 $f_N = f_s / 2$ 称为**奈奎斯特频率（Nyquist Frequency）**。

为什么人耳听觉上限约 $20\text{ kHz}$，CD 音频偏偏选 $44.1\text{ kHz}$ 而非 $40\text{ kHz}$？因为在现实硬件里，物理模拟低通抗混叠滤波器（Anti-Aliasing Filter）不可能在 $20\text{ kHz}$ 处像悬崖一样把信号陡降为零，它需要一段从 $20\text{ kHz}$ 到 $22.05\text{ kHz}$ 的**过渡带（Transition Band）**。如果 $f_s = 40\text{ kHz}$，滤波器滚降区间内未滤净的超声分量就会发生**频谱混叠（Aliasing）**。

频域上，理想采样等价于把原信号频谱 $X(f)$ 以周期 $f_s$ 无限周期延拓：

$$
X_s(f) = f_s \sum_{k=-\infty}^{\infty} X(f - k f_s)
$$

当 $f_{\max} > f_s / 2$ 时，相邻副本的高频尾巴会相互重叠，叠入 $[-f_s/2, +f_s/2]$ 主瓣内，与原本的低频信号彻底无法区分——即便事后用再强的数字滤波器也无法分离。

```svg
<!-- caption: 图 1-1：采样率不足引发频谱混叠（f_s=8000 Hz 时 5200 Hz 被折叠为 2800 Hz） -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-ax" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
    <marker id="arr-fold" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="270" rx="10" fill="var(--svg-bg)"/>

  <!-- Panel A: Time domain -->
  <rect x="20" y="20" width="350" height="230" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="195" y="44" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">时域：两根不同频率的正弦波踩中相同采样点</text>

  <!-- Axis -->
  <line x1="42" y1="140" x2="352" y2="140" stroke="var(--svg-muted)" stroke-width="1.2" marker-end="url(#arr-ax)"/>
  <line x1="50" y1="210" x2="50" y2="68" stroke="var(--svg-muted)" stroke-width="1.2" marker-end="url(#arr-ax)"/>
  <text x="348" y="156" fill="var(--svg-muted)" font-size="11" text-anchor="end">t (ms)</text>
  <text x="60" y="76" fill="var(--svg-muted)" font-size="11">x(t)</text>

  <!-- Low freq alias wave (2800 Hz, dashed teal) -->
  <path d="M 50 86 Q 74 86, 86 140 Q 98 194, 122 194 Q 146 194, 158 140 Q 170 86, 194 86 Q 218 86, 230 140 Q 242 194, 266 194 Q 290 194, 302 140 Q 314 86, 338 86" fill="none" stroke="var(--svg-teal)" stroke-width="2.4" stroke-dasharray="6,4"/>

  <!-- High freq original wave (5200 Hz, solid accent, faster oscillation passing through sample dots) -->
  <path d="M 50 86 C 60 86, 62 194, 70 194 C 78 194, 80 86, 88 86 C 96 86, 98 194, 106 194 C 114 194, 118 194, 122 194 C 130 194, 134 86, 142 86 C 150 86, 154 194, 162 194 C 170 194, 174 86, 182 86 C 190 86, 190 86, 194 86 C 202 86, 206 194, 214 194 C 222 194, 226 86, 234 86 C 242 86, 246 194, 254 194 C 262 194, 262 194, 266 194 C 274 194, 278 86, 286 86 C 294 86, 298 194, 306 194 C 314 194, 318 86, 326 86 C 334 86, 335 86, 338 86" fill="none" stroke="var(--svg-accent)" stroke-width="1.4" opacity="0.7"/>

  <!-- Sample points (schematic intersections) -->
  <circle cx="50" cy="86" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="86" cy="140" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="122" cy="194" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="158" cy="140" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="194" cy="86" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="230" cy="140" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="266" cy="194" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="302" cy="140" r="4.5" fill="var(--svg-rose)"/>
  <circle cx="338" cy="86" r="4.5" fill="var(--svg-rose)"/>

  <!-- Legend -->
  <line x1="56" y1="228" x2="80" y2="228" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="86" y="232" fill="var(--svg-ink)" font-size="11">原信号 5200 Hz</text>
  <line x1="176" y1="228" x2="200" y2="228" stroke="var(--svg-teal)" stroke-width="2.2" stroke-dasharray="5,3"/>
  <text x="206" y="232" fill="var(--svg-ink)" font-size="11">混叠 2800 Hz</text>
  <circle cx="292" cy="228" r="4" fill="var(--svg-rose)"/>
  <text x="301" y="232" fill="var(--svg-ink)" font-size="11">采样点</text>

  <!-- Panel B: Frequency domain -->
  <rect x="390" y="20" width="350" height="230" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="565" y="44" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">频域：超界分量绕奈奎斯特频率镜像折叠</text>

  <!-- Nyquist passband box -->
  <rect x="424" y="76" width="144" height="114" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-dasharray="4,3"/>
  <text x="496" y="92" fill="var(--svg-green)" font-size="11" font-weight="bold" text-anchor="middle">第一奈奎斯特区</text>
  <text x="496" y="106" fill="var(--svg-muted)" font-size="10" text-anchor="middle">[0, f_s/2]</text>

  <!-- Axis -->
  <line x1="414" y1="190" x2="722" y2="190" stroke="var(--svg-muted)" stroke-width="1.2" marker-end="url(#arr-ax)"/>
  <text x="718" y="208" fill="var(--svg-muted)" font-size="11" text-anchor="end">f (kHz)</text>

  <!-- Ticks: 0=424, 2.8=525, 4.0=568, 5.2=611, 8.0=712 -->
  <line x1="424" y1="190" x2="424" y2="196" stroke="var(--svg-muted)"/>
  <text x="424" y="210" fill="var(--svg-ink)" font-size="11" text-anchor="middle">0</text>
  <line x1="525" y1="190" x2="525" y2="196" stroke="var(--svg-teal)"/>
  <text x="525" y="210" fill="var(--svg-teal)" font-size="11" font-weight="bold" text-anchor="middle">2.8</text>
  <line x1="568" y1="68" x2="568" y2="196" stroke="var(--svg-green)" stroke-width="1.5" stroke-dasharray="3,3"/>
  <text x="568" y="226" fill="var(--svg-green)" font-size="11" font-weight="bold" text-anchor="middle">f_N = 4.0</text>
  <line x1="611" y1="190" x2="611" y2="196" stroke="var(--svg-accent)"/>
  <text x="611" y="210" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">5.2</text>
  <line x1="712" y1="190" x2="712" y2="196" stroke="var(--svg-muted)"/>
  <text x="712" y="210" fill="var(--svg-ink)" font-size="11" text-anchor="middle">8.0</text>

  <!-- Spectral spikes -->
  <line x1="611" y1="190" x2="611" y2="112" stroke="var(--svg-accent)" stroke-width="3.5"/>
  <text x="620" y="114" fill="var(--svg-accent)" font-size="11" font-weight="bold">原频</text>
  <line x1="525" y1="190" x2="525" y2="112" stroke="var(--svg-teal)" stroke-width="3.5" stroke-dasharray="5,3"/>
  <text x="515" y="128" fill="var(--svg-teal)" font-size="11" font-weight="bold" text-anchor="end">混叠</text>

  <!-- Mirror folding arc -->
  <path d="M 608 106 Q 568 74, 529 106" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr-fold)"/>
  <text x="568" y="84" fill="var(--svg-rose)" font-size="10" text-anchor="middle">镜像折叠</text>
  <text x="565" y="242" fill="var(--svg-muted)" font-size="11" text-anchor="middle">f_alias = |f_0 - k·f_s| = |5200 - 8000| = 2800 Hz</text>
</svg>
```

**手算算例（混叠验证）**：电话语音常用采样率 $f_s = 8000\text{ Hz}$，奈奎斯特频率 $f_N = 4000\text{ Hz}$。假设一段未被滤波的高频啸叫 $x(t) = \cos(2\pi \cdot 5200\,t)$ 直接进入 ADC，第 $n$ 个离散采样值为：

$$
x[n] = \cos\!\left(\frac{2\pi \cdot 5200\,n}{8000}\right) = \cos\!\left(2\pi n - \frac{2\pi \cdot 2800\,n}{8000}\right) = \cos\!\left(\frac{2\pi \cdot 2800\,n}{8000}\right)
$$

因为 $\cos(2\pi n - \theta) = \cos(-\theta) = \cos(\theta)$，这串数字与真实的 $2800\text{ Hz}$ 余弦波在**每一个采样时刻都比特级完全相等**！一般地，任意频率 $f_0$ 经采样率 $f_s$ 采样后，其折叠到 $[0, f_s/2]$ 的表观频率为：

$$
f_{\text{alias}} = \min_{k \in \mathbb{Z}} \left| f_0 - k f_s \right|
$$

视频中同样存在混叠：拍摄细密格子衬衫时出现的**摩尔纹（Moiré Pattern）**是空间混叠；汽车轮毂在 24 fps 电影里看起来“倒转”则是时间混叠（旋转频率略高于帧率或其整数倍）。

### 均匀量化与 SQNR 推导

假设信号幅值落在 $[-A, A]$ 内，使用 $B$ 位进行均匀量化，总共有 $L = 2^B$ 个量化级，量化步长为：

$$
\Delta = \frac{2A}{2^B}
$$

当输入信号足够复杂时，量化误差 $e = \hat{x} - x$ 近似服从区间 $[-\Delta/2, +\Delta/2]$ 上的均匀分布，其均方误差（噪声功率）为：

$$
\sigma_q^2 = \int_{-\Delta/2}^{+\Delta/2} e^2 \cdot \frac{1}{\Delta}\,de = \frac{1}{\Delta}\left[\frac{e^3}{3}\right]_{-\Delta/2}^{+\Delta/2} = \frac{\Delta^2}{12}
$$

对一个满幅正弦信号 $x(t) = A\sin(\omega t)$，其信号平均功率为 $\sigma_s^2 = A^2 / 2$。因此量化信噪比（Signal-to-Quantization-Noise Ratio, SQNR）为：

$$
\text{SQNR} = 10\log_{10}\!\left(\frac{\sigma_s^2}{\sigma_q^2}\right) = 10\log_{10}\!\left(\frac{A^2 / 2}{(2A / 2^B)^2 / 12}\right) = 10\log_{10}\!\left(\frac{3}{2} \cdot 2^{2B}\right)
$$

展开对数即得音视频工程中最著名的经验公式：

$$
\text{SQNR} = 20B\log_{10}(2) + 10\log_{10}(1.5) \approx 6.02B + 1.76\text{ dB}
$$

**每增加 1 bit 位深，动态范围与量化信噪比就提升约 $6.02\text{ dB}$**（能量放大 4 倍，电压幅值精度翻倍）：

- **8 bit（电话/早期游戏）**：$\text{SQNR} \approx 49.93\text{ dB}$，安静段落能清晰听到“嘶嘶”底噪。
- **16 bit（CD 与绝大多数消费级音频）**：$\text{SQNR} \approx 98.09\text{ dB}$，逼近人类舒适听觉动态范围（约 100~120 dB）。
- **24 bit（录音棚母带与影视后期）**：$\text{SQNR} \approx 146.26\text{ dB}$，远超目前绝大多数物理麦克风电路的本底噪声极限，留出充裕的混音余量（Headroom）。

### PCM 与原始视频码率算例

脉冲编码调制（PCM）是不经过压缩的裸数字音频，其恒定码率（Bitrate）严格等于三要素乘积：

$$
R_{\text{PCM}} = f_s \times B \times C
$$

其中 $f_s$ 为采样率（Hz），$B$ 为采样位深（bit），$C$ 为声道数。常用规格计算如下：

- **CD 音频（44.1 kHz / 16 bit / 2 声道）**：$44100 \times 16 \times 2 = 1{,}411{,}200\text{ bps} = 1411.2\text{ kbps}$，每分钟占 $1{,}411{,}200 \times 60 / 8 = 10{,}584{,}000\text{ B} \approx 10.09\text{ MiB}$。
- **广播/视频工程音频（48 kHz / 24 bit / 2 声道）**：$48000 \times 24 \times 2 = 2{,}304{,}000\text{ bps} = 2304\text{ kbps}$。

注意音视频领域与网络领域一致：**速率单位采用十进制**（$1\text{ kbps} = 10^3\text{ bps}$，$1\text{ Mbps} = 10^6\text{ bps}$），而文件/内存容量常用二进制 `MiB`（$1\text{ MiB} = 2^{20}\text{ B}$）。

再看未压缩视频的体量。一条 1080p（$1920 \times 1080$）、30 fps 的 RGB24 裸视频（每像素 R/G/B 各 8 bit，共 24 bpp）：

$$
\text{单帧字节数} = 1920 \times 1080 \times 3 = 6{,}220{,}800\text{ B} \approx 5.93\text{ MiB}
$$

$$
R_{\text{RGB24}} = 6{,}220{,}800 \times 30 \times 8 = 1{,}492{,}992{,}000\text{ bps} \approx 1.493\text{ Gbps}
$$

每秒要吞吐 $186.6\text{ MB}$！如果一条 5 Mbps 的 H.264 在线电影呈现同样的分辨率与帧率，端到端压缩比高达 $1492.992 / 5 \approx 298.6 : 1$。这正是整个视频编码产业存在的全部理由——也是本章下一步从 RGB 转向 YUV 的第一道“无痛瘦身”刀法。

## 为什么视频不用 RGB 而用 YUV？

显示器发光单元确实是红、绿、蓝（R、G、B）三原色，但**人类视觉系统（HVS）并不均等地感知它们**。视网膜上的视杆细胞远多于视锥细胞，导致人眼对**亮度（Luma，记作 $Y'$）**的空间细节极度敏感，却对**色度（Chroma，蓝色差 $C_b$ 与红色差 $C_r$）**的变化相对迟钝。

> [!NOTE]
> 严格来说，模拟视频中使用 `YUV`，数字视频标准（ITU-R BT.601 / BT.709 / BT.2020）中使用的是经伽马校正（Gamma-corrected，带撇号 $Y'$）与偏移量化后的 **`Y'CbCr`**。但工程与 FFmpeg 源码中习惯统称为 `YUV`（如 `AV_PIX_FMT_YUV420P`），下文遵从工程惯例写作 YUV，并在矩阵处给出严格符号。

把三原色拆解成“亮度 + 色差”后，我们可以保留全部亮度像素，同时大幅丢弃色度像素——人眼几乎察觉不到清晰度下降，体积却立竿见影地砍半。

### 色度子采样：4:4:4、4:2:2 与 4:2:0

色度子采样通常用记号 `J:a:b` 描述一个 $J \times 2$ 像素参考矩形（通常 $J = 4$，即 4 列 2 行共 8 个亮度像素）：

- $J$：参考区域宽度（水平亮度采样点数，恒取 4）。
- $a$：第一行保留的色度采样点对数（每对包含 1 个 U 和 1 个 V）。
- $b$：第二行发生**额外变化**（相对第一行）的色度采样点对数；若第二行复用第一行的色度值，则 $b = 0$。

因此三大主流格式的含义与字节开销一目了然（以 8 bit 位深为例）：

- **YUV 4:4:4（24 bpp）**：无子采样，每像素都有独立的 Y、U、V，与 RGB24 体积相同，用于专业后期调色、绿幕抠像与无损中间片。
- **YUV 4:2:2（16 bpp）**：水平方向色度分辨率减半、垂直方向保持不变；每 4 个亮度像素共用 2 个 U 与 2 个 V，常见于广播级采集卡与 ProRes 422。
- **YUV 4:2:0（12 bpp）**：水平与垂直方向色度分辨率**均减半**；每 $2 \times 2 = 4$ 个亮度像素共用 1 个 U 与 1 个 V，**相比 RGB24 直接省去 50% 数据量**！几乎所有面向终端分发的视频（H.264/HEVC/AV1、流媒体、MP4）默认都采用 YUV 4:2:0。

```svg
<!-- caption: 图 1-2：YUV 4:4:4、4:2:2、4:2:0 采样网格与 YUV420p Planar 三平面内存布局 -->
<svg viewBox="0 0 760 320" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="320" rx="10" fill="var(--svg-bg)"/>

  <!-- Top row: 3 sampling grids (4x2 luma block) -->
  <!-- 4:4:4 -->
  <rect x="24" y="18" width="220" height="140" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="134" y="40" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">YUV 4:4:4 (24 bpp)</text>
  <text x="134" y="56" fill="var(--svg-muted)" font-size="11" text-anchor="middle">每像素独立 Y, U, V (100%)</text>
  <!-- 4x2 cells -->
  <g transform="translate(54, 68)">
    <!-- Row 0 -->
    <rect x="0" y="0" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <rect x="40" y="0" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <rect x="80" y="0" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <rect x="120" y="0" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <!-- Row 1 -->
    <rect x="0" y="38" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <rect x="40" y="38" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <rect x="80" y="38" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <rect x="120" y="38" width="38" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/>
    <!-- UV dots at every pixel -->
    <circle cx="19" cy="18" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="19" y="22" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="59" cy="18" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="59" y="22" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="99" cy="18" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="99" y="22" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="139" cy="18" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="139" y="22" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="19" cy="56" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="19" y="60" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="59" cy="56" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="59" y="60" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="99" cy="56" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="99" y="60" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
    <circle cx="139" cy="56" r="10" fill="var(--svg-teal)" opacity="0.85"/><text x="139" y="60" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">YUV</text>
  </g>

  <!-- 4:2:2 -->
  <rect x="270" y="18" width="220" height="140" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="40" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">YUV 4:2:2 (16 bpp)</text>
  <text x="380" y="56" fill="var(--svg-muted)" font-size="11" text-anchor="middle">水平 2 像素共享 UV (66.7%)</text>
  <g transform="translate(300, 68)">
    <rect x="0" y="0" width="78" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
    <rect x="80" y="0" width="78" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
    <rect x="0" y="38" width="78" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
    <rect x="80" y="38" width="78" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
    <text x="19" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₀</text>
    <text x="59" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₁</text>
    <text x="99" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₂</text>
    <text x="139" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₃</text>
    <text x="19" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₄</text>
    <text x="59" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₅</text>
    <text x="99" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₆</text>
    <text x="139" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₇</text>
    <circle cx="39" cy="18" r="9" fill="var(--svg-amber)"/><text x="39" y="21" fill="var(--svg-bg)" font-size="8" font-weight="bold" text-anchor="middle">UV</text>
    <circle cx="119" cy="18" r="9" fill="var(--svg-amber)"/><text x="119" y="21" fill="var(--svg-bg)" font-size="8" font-weight="bold" text-anchor="middle">UV</text>
    <circle cx="39" cy="56" r="9" fill="var(--svg-amber)"/><text x="39" y="59" fill="var(--svg-bg)" font-size="8" font-weight="bold" text-anchor="middle">UV</text>
    <circle cx="119" cy="56" r="9" fill="var(--svg-amber)"/><text x="119" y="59" fill="var(--svg-bg)" font-size="8" font-weight="bold" text-anchor="middle">UV</text>
  </g>

  <!-- 4:2:0 -->
  <rect x="516" y="18" width="220" height="140" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="626" y="40" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">YUV 4:2:0 (12 bpp)</text>
  <text x="626" y="56" fill="var(--svg-muted)" font-size="11" text-anchor="middle">2×2 像素共享 1 对 UV (50%)</text>
  <g transform="translate(546, 68)">
    <rect x="0" y="0" width="78" height="74" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
    <rect x="80" y="0" width="78" height="74" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
    <line x1="0" y1="37" x2="158" y2="37" stroke="var(--svg-border)" stroke-dasharray="3,2"/>
    <line x1="39" y1="0" x2="39" y2="74" stroke="var(--svg-border)" stroke-dasharray="3,2"/>
    <line x1="119" y1="0" x2="119" y2="74" stroke="var(--svg-border)" stroke-dasharray="3,2"/>
    <text x="19" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₀</text>
    <text x="59" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₁</text>
    <text x="99" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₂</text>
    <text x="139" y="22" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₃</text>
    <text x="19" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₄</text>
    <text x="59" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₅</text>
    <text x="99" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₆</text>
    <text x="139" y="60" fill="var(--svg-ink)" font-size="11" text-anchor="middle">Y₇</text>
    <circle cx="39" cy="37" r="10" fill="var(--svg-green)"/><text x="39" y="40" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">UV</text>
    <circle cx="119" cy="37" r="10" fill="var(--svg-green)"/><text x="119" y="40" fill="var(--svg-bg)" font-size="9" font-weight="bold" text-anchor="middle">UV</text>
  </g>

  <!-- Bottom: Planar vs Semi-planar memory layout -->
  <rect x="24" y="176" width="712" height="128" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="199" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">一帧 W×H 图像的 4:2:0 线性内存布局（按连续字节地址排列）</text>

  <!-- YUV420p (I420) -->
  <text x="44" y="232" fill="var(--svg-ink)" font-size="12" font-weight="bold">yuv420p (I420)</text>
  <rect x="155" y="213" width="360" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="335" y="232" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">Y 平面：W × H 字节 (占 4/6)</text>
  <rect x="519" y="213" width="90" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="564" y="232" fill="var(--svg-teal)" font-size="11" font-weight="bold" text-anchor="middle">U：WH/4</text>
  <rect x="613" y="213" width="90" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="658" y="232" fill="var(--svg-rose)" font-size="11" font-weight="bold" text-anchor="middle">V：WH/4</text>

  <!-- NV12 (Semi-planar) -->
  <text x="44" y="276" fill="var(--svg-ink)" font-size="12" font-weight="bold">nv12 (半平面)</text>
  <rect x="155" y="257" width="360" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="335" y="276" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">Y 平面：W × H 字节 (硬件解码器常见)</text>
  <rect x="519" y="257" width="184" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="611" y="276" fill="var(--svg-amber)" font-size="11" font-weight="bold" text-anchor="middle">UV 交错：U₀ V₀ U₁ V₁ … (WH/2)</text>

  <text x="429" y="299" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">总字节数均为 1.5 × W × H；若 W=1920, H=1080，则 Y = 2,073,600 B，U = V = 518,400 B，合计 3,110,400 B</text>
</svg>
```

在 FFmpeg 像素格式命名中，后缀字母暴露了内存组织方式：
- **`yuv420p`（即 I420）**：三平面（Planar），先存完所有 Y，再存所有 U，最后存所有 V（`data[0]`/`data[1]`/`data[2]` 三个独立指针）。
- **`yv12`**：同样三平面，但 U 和 V 顺序对调（Y→V→U）。如果把 YV12 当成 I420 渲染，画面上所有红色和蓝色会瞬间互换（人脸变“阿凡达蓝”）。
- **`nv12` / `nv21`**：半平面（Semi-Planar），Y 独立一平面，UV 交错存在 `data[1]` 平面（NV12 是 `U0 V0 U1 V1...`，Android 相机常用的 NV21 则是 `V0 U0 V1 U1...`）。GPU 硬解（NVDEC、VideoToolbox、VAAPI）偏爱 NV12，因为硬件同时读取一对色度值只需一次缓存行访问。

> [!IMPORTANT]
> 只要使用 YUV420p 格式，视频的宽高 `W` 和 `H` **强烈建议为偶数**（工程编码中甚至常要求为 16 的倍数）。若 `W` 或 `H` 为奇数，色度平面尺寸的向上取整与裁边规则在 libx264 等编码器中会直接触发报错或边缘黑线。

### BT.601 与 BT.709 矩阵推导及偏色定量算例

YUV 并不是唯一的转换公式，历史上不同电视标准定义了不同的亮度权重 $(K_R, K_G, K_B)$（满足 $K_R + K_G + K_B = 1$）：

| 标准 | 典型适用场景 | $K_R$ | $K_G$ | $K_B$ |
| --- | --- | --- | --- | --- |
| **BT.601** | 标清 SD（480p / 576p）、JPEG 图片 | `0.2990` | `0.5870` | `0.1140` |
| **BT.709** | 高清 HD（720p / 1080p）、蓝光与网页视频 | `0.2126` | `0.7152` | `0.0722` |
| **BT.2020** | 超高清 UHD 4K/8K、HDR 广色域 | `0.2627` | `0.6780` | `0.0593` |

给定归一化的非线性 $R', G', B' \in [0, 1]$，标准色度差 $C_b, C_r \in [-0.5, +0.5]$ 的正向定义统一为：

$$
\begin{aligned}
Y' &= K_R R' + K_G G' + K_B B' \\
C_b &= \frac{1}{2} \cdot \frac{B' - Y'}{1 - K_B} \\
C_r &= \frac{1}{2} \cdot \frac{R' - Y'}{1 - K_R}
\end{aligned}
$$

展开成矩阵形式，就能看清反向解码（YUV→RGB）的每一项系数从何而来：由后两式解出 $B' = Y' + 2(1 - K_B) C_b$ 与 $R' = Y' + 2(1 - K_R) C_r$，再代回第一式解出 $G'$：

$$
G' = Y' - \frac{2 K_B (1 - K_B)}{K_G} C_b - \frac{2 K_R (1 - K_R)}{K_G} C_r
$$

将 **BT.601** 与 **BT.709** 参数代入（8 bit Full/PC Range 下 $Y \in [0,255]$，$U,V$ 中心偏置 $+128$）：

$$
\begin{bmatrix} R \\ G \\ B \end{bmatrix}_{\text{BT.601}} = \begin{bmatrix} 1 & 0 & 1.4020 \\ 1 & -0.3441 & -0.7141 \\ 1 & 1.7720 & 0 \end{bmatrix} \begin{bmatrix} Y \\ U - 128 \\ V - 128 \end{bmatrix}
$$

$$
\begin{bmatrix} R \\ G \\ B \end{bmatrix}_{\text{BT.709}} = \begin{bmatrix} 1 & 0 & 1.5748 \\ 1 & -0.1873 & -0.4681 \\ 1 & 1.8556 & 0 \end{bmatrix} \begin{bmatrix} Y \\ U - 128 \\ V - 128 \end{bmatrix}
$$

现在算一笔震撼的账：把一块纯正绿色 $(R, G, B) = (0, 255, 0)$ 用 **BT.709** 编码为 Full Range YUV，再**错误地**交给按 **BT.601** 解码的播放器还原（很多老旧渲染器或缺失 VUI 元数据的视频会默认回退到 BT.601！）。

1. 按 BT.709 编码：$Y = \text{round}(0.7152 \times 255) = 182$，$U = \text{round}(128 - 182.376 / 1.8556) = 30$，$V = \text{round}(128 - 182.376 / 1.5748) = 12$。
2. 误用 BT.601 解码：
   - $R = 182 + 1.4020 \times (12 - 128) = 19.37 \to 19$
   - $G = 182 - 0.3441 \times (30 - 128) - 0.7141 \times (12 - 128) = 298.57 \xrightarrow{\text{clamp}} 255$
   - $B = 182 + 1.7720 \times (30 - 128) = 8.34 \to 8$

原本纯粹的 `(0, 255, 0)` 变成了发黄且溢出截断的 `(19, 255, 8)`！而在真实画面中，肉眼最敏感的肤色、红旗与草坪绿色会整体发生不可忽视的色相偏移。

### TV Range（Limited）与 PC Range（Full）陷阱

除了色彩矩阵，另一半偏色灾难来自**量化数值范围（Color Range）**。历史上的模拟电视为了给同步脉冲留出防溢出“安全垫”（Footroom / Headroom），规定 8 bit 数字视频不占满 `[0, 255]`，而是压缩在 **Limited / TV / MPEG Range**：

- $Y_{\text{TV}} \in [16, 235]$（有效跨度 219，纯黑是 16，纯白是 235）
- $C_{b,\text{TV}}, C_{r,\text{TV}} \in [16, 240]$（有效跨度 224，无色灰中心仍是 128）

而电脑显示器、JPEG 与部分手机录屏使用占满整个字节的 **Full / PC / JPEG Range**：$Y, C_b, C_r \in [0, 255]$。两者之间的线性映射关系为：

$$
Y_{\text{TV}} = 16 + \frac{219}{255} Y_{\text{PC}}, \qquad C_{\text{TV}} = 128 + \frac{224}{255} (C_{\text{PC}} - 128)
$$

误判的后果极为典型：
- **TV 当作 PC 显示**（最常见于播放器/截帧未缩放 Range）：原本的纯黑 $Y=16$ 被映射成灰蒙蒙的 RGB `(16, 16, 16)`，纯白 $Y=235$ 变成暗淡的 `(235, 235, 235)`，**整片对比度发灰、像蒙了一层雾**。
- **PC 当作 TV 显示**：`[0, 15]` 全部被粗暴压扁为死黑，`[236, 255]` 全部爆白过曝（Shadow Crush / Highlight Clip），暗部细节永久消失。

## 容器与编码的本质分工

初学者最常把“把 `.avi` 改成 `.mp4`”误以为是“视频转码”，或者说“这个 MP4 文件的编码太差”。实际上，**文件扩展名往往只标识封装容器（Container / Muxer），容器内部装载的才是压缩编码后的音视频基本流（Elementary Stream, ES）**。

```svg
<!-- caption: 图 1-3：封装容器（外盒）与音视频编码流（内容）的正交分工及跨层关系 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>

  <!-- Outer Container box -->
  <rect x="26" y="20" width="708" height="210" rx="12" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="50" y="47" fill="var(--svg-accent)" font-size="14" font-weight="bold">封装容器 Container（例：MP4 / MKV / FLV / MPEG-TS）</text>
  <text x="710" y="47" fill="var(--svg-muted)" font-size="11" text-anchor="end">职责：交错打包 · 时间戳索引 · 元数据</text>

  <!-- Header/Index bar -->
  <rect x="46" y="64" width="668" height="32" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="380" y="84" fill="var(--svg-ink)" font-size="12" text-anchor="middle">全局头与索引（如 MP4 的 ftyp + moov / mfra，MKV 的 EBML Header + Cues）：时长、宽高、time_base、关键帧偏移表</text>

  <!-- Tracks inside container -->
  <rect x="46" y="110" width="212" height="100" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="152" y="133" fill="var(--svg-green)" font-size="13" font-weight="bold" text-anchor="middle">视频轨 Video Stream #0</text>
  <text x="152" y="156" fill="var(--svg-ink)" font-size="11.5" text-anchor="middle">编码：H.264 / HEVC / AV1</text>
  <rect x="64" y="168" width="54" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="91" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">I-Pkt</text>
  <rect x="124" y="168" width="54" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="151" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">P-Pkt</text>
  <rect x="184" y="168" width="54" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="211" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">B-Pkt</text>

  <rect x="274" y="110" width="212" height="100" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="380" y="133" fill="var(--svg-amber)" font-size="13" font-weight="bold" text-anchor="middle">音频轨 Audio Stream #1</text>
  <text x="380" y="156" fill="var(--svg-ink)" font-size="11.5" text-anchor="middle">编码：AAC / Opus / MP3</text>
  <rect x="292" y="168" width="54" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="319" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">A-Pkt₀</text>
  <rect x="352" y="168" width="54" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="379" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">A-Pkt₁</text>
  <rect x="412" y="168" width="54" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="439" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">A-Pkt₂</text>

  <rect x="502" y="110" width="212" height="100" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="608" y="133" fill="var(--svg-teal)" font-size="13" font-weight="bold" text-anchor="middle">字幕/附件/元数据 #2</text>
  <text x="608" y="156" fill="var(--svg-ink)" font-size="11.5" text-anchor="middle">SRT / ASS / WebVTT / 封面</text>
  <rect x="530" y="168" width="74" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-teal)"/>
  <text x="567" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Sub-Pkt</text>
  <rect x="614" y="168" width="74" height="26" rx="4" fill="var(--svg-surface)" stroke="var(--svg-teal)"/>
  <text x="651" y="185" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Chapters</text>
</svg>
```

用生活类比：**容器是快递纸箱，编码是真空压缩袋**。纸箱不管里面装的是羽绒服还是书籍，它只关心贴好快递单（元数据）、按送达顺序码放（音视频交错 Interleaving）、标上取件页码（Seek 索引与 PTS/DTS 时间戳）。

下表对照了四大主流封装容器的工程取舍：

| 容器 | 结构机制 | 随机拖动/抗中断 | 常见搭配编码 | 典型场景与局限 |
| --- | --- | --- | --- | --- |
| **MP4** | Box（Atom）树：`ftyp`/`moov`/`mdat` | 需完整 `moov` 才可播；断电易损坏 | H.264/HEVC/AV1 + AAC | 点播通用王者；网页起播需 `-movflags +faststart` 前置 `moov` |
| **MKV** | EBML 可变长标签树 | 弹性极强，断电仅损失尾部少量包 | 几乎所有编码与多国字幕 | 本地高清归档、多音轨多字幕；浏览器原生支持不如 MP4 |
| **FLV** | 连续 Tag 流（Audio/Video/Script） | 无需收尾索引，天然适合流式推送 | 传统 H.264 + AAC（Enhanced FLV 扩展支持 HEVC/AV1） | 传统 RTMP 直播推流；不支持多音轨与复杂字幕 |
| **MPEG-TS** | 固定 **188 B** 传输包（含 `0x47` 同步头） | 抗丢包、任意位置均可重新同步 | H.264/HEVC + AAC/MP2 | 广播电视、HLS 切片；固定包头带来约 5%~10% 封装开销 |

而在编码层（Codec）上，各格式的核心分工如下：

- **视频编码**：**H.264 (AVC)** 兼容性与硬件解码生态无人能敌，是直播与跨端默认底线；**H.265 (HEVC)** 在同等主观画质下比 H.264 节省约 35%~50% 码率，广泛用于 4K 与监控，但存在专利授权碎片化；**AV1** 由 AOMedia 推出且免版税，同等画质下相对 HEVC 再省约 20%~30% 码率，代价是软编码复杂度高出数倍。
- **音频编码**：**AAC** 是 MP4/HLS/RTMP 的绝对主流；**Opus** 在低码率（如 32~64 kbps 语音）与极低算法延迟（最低 5 ms）上全面碾压 AAC 与 MP3，是 WebRTC 强制标配与 YouTube/B 站新一代点播音频方案。

## 用 Python 脚本定量验证全部核心公式

纸上推导不如跑一遍代码眼见为实。下面这份零第三方依赖的 Python 脚本同时验证本章四大计算：**奈奎斯特混叠等价性、SQNR 与 PCM/原始视频码率、BT.601 vs BT.709 矩阵错配色差，以及 TV/PC Range 黑白位偏移**。

```python
import math


def alias_frequency(f0: float, fs: float) -> float:
    """计算频率 f0 在采样率 fs 下折叠到 [0, fs/2] 的表观混叠频率"""
    rem = f0 % fs
    return min(rem, fs - rem)


def sqnr_db(bits: int) -> float:
    """理想均匀量化下满幅正弦信号的理论信噪比 (dB)"""
    return 10.0 * math.log10(1.5 * (2 ** (2 * bits)))


def rgb_to_yuv_full(r: int, g: int, b: int, kr: float, kb: float):
    """按给定 ITU-R 权重将 Full Range RGB(0..255) 转为 Full Range YCbCr"""
    kg = 1.0 - kr - kb
    y = kr * r + kg * g + kb * b
    u = 128.0 + (b - y) / (2.0 * (1.0 - kb))
    v = 128.0 + (r - y) / (2.0 * (1.0 - kr))
    return round(y), round(u), round(v)


def yuv_to_rgb_full(y: int, u: int, v: int, kr: float, kb: float):
    """按给定权重将 Full Range YCbCr 还原为 RGB(0..255) 并做截断"""
    kg = 1.0 - kr - kb
    c_u = u - 128.0
    c_v = v - 128.0
    r = y + 2.0 * (1.0 - kr) * c_v
    b = y + 2.0 * (1.0 - kb) * c_u
    g = y - (2.0 * kb * (1.0 - kb) / kg) * c_u - (2.0 * kr * (1.0 - kr) / kg) * c_v
    clamp = lambda x: max(0, min(255, round(x)))
    return clamp(r), clamp(g), clamp(b)


def pc_to_tv_luma(y_pc: int) -> int:
    return round(16.0 + (219.0 / 255.0) * y_pc)


if __name__ == "__main__":
    # 1. 混叠验证：比较 5200 Hz 与 2800 Hz 在 fs=8000 Hz 下的前 6 个采样点
    fs, f_hi = 8000.0, 5200.0
    f_al = alias_frequency(f_hi, fs)
    s_hi = [round(math.cos(2 * math.pi * f_hi * n / fs), 6) for n in range(6)]
    s_al = [round(math.cos(2 * math.pi * f_al * n / fs), 6) for n in range(6)]
    print(f"[混叠] f0={f_hi:.0f} Hz, fs={fs:.0f} Hz -> f_alias={f_al:.0f} Hz")
    print(f"  5200 Hz 采样: {s_hi}")
    print(f"  2800 Hz 采样: {s_al}")
    print(f"  最大绝对差  : {max(abs(a - b) for a, b in zip(s_hi, s_al)):.6f}")

    # 2. SQNR 与码率
    for b in (8, 16, 24):
        print(f"[SQNR] {b:2d}-bit -> {sqnr_db(b):6.2f} dB")

    pcm_cd_bps = 44100 * 16 * 2
    yuv1080_bytes = 1920 * 1080 * 3 // 2
    rgb1080_bps = 1920 * 1080 * 3 * 30 * 8
    print(f"[PCM ] CD 44.1kHz/16b/2ch = {pcm_cd_bps / 1000:.1f} kbps, "
          f"1 min = {pcm_cd_bps * 60 / 8 / (1024 ** 2):.2f} MiB")
    print(f"[视频] 1080p YUV420p 单帧 = {yuv1080_bytes:,} B "
          f"(Y={1920*1080:,}, U=V={1920*1080//4:,})")
    print(f"[视频] 1080p30 RGB24 码率 = {rgb1080_bps / 1e9:.3f} Gbps "
          f"(相对 5 Mbps 压缩比 {rgb1080_bps / 5e6:.1f}:1)")

    # 3. BT.709 编码纯绿，误用 BT.601 解码
    BT601 = (0.2990, 0.1140)
    BT709 = (0.2126, 0.0722)
    yuv_709 = rgb_to_yuv_full(0, 255, 0, *BT709)
    rgb_ok = yuv_to_rgb_full(*yuv_709, *BT709)
    rgb_bad = yuv_to_rgb_full(*yuv_709, *BT601)
    print(f"[色域] 纯绿(0,255,0) -> BT.709 YUV={yuv_709}")
    print(f"  正确 BT.709 解码: {rgb_ok}")
    print(f"  误用 BT.601 解码: {rgb_bad}")

    # 4. TV Range 映射
    print(f"[Range] PC 黑(0)->TV({pc_to_tv_luma(0)}), "
          f"PC 灰(128)->TV({pc_to_tv_luma(128)}), "
          f"PC 白(255)->TV({pc_to_tv_luma(255)})")
```

运行 `python ch01_media_math.py`，预期输出如下：

```text
[混叠] f0=5200 Hz, fs=8000 Hz -> f_alias=2800 Hz
  5200 Hz 采样: [1.0, -0.587785, -0.309017, 0.951057, -0.809017, 0.0]
  2800 Hz 采样: [1.0, -0.587785, -0.309017, 0.951057, -0.809017, 0.0]
  最大绝对差  : 0.000000
[SQNR]  8-bit ->  49.93 dB
[SQNR] 16-bit ->  98.09 dB
[SQNR] 24-bit -> 146.26 dB
[PCM ] CD 44.1kHz/16b/2ch = 1411.2 kbps, 1 min = 10.09 MiB
[视频] 1080p YUV420p 单帧 = 3,110,400 B (Y=2,073,600, U=V=518,400)
[视频] 1080p30 RGB24 码率 = 1.493 Gbps (相对 5 Mbps 压缩比 298.6:1)
[色域] 纯绿(0,255,0) -> BT.709 YUV=(182, 30, 12)
  正确 BT.709 解码: (0, 255, 0)
  误用 BT.601 解码: (19, 255, 8)
[Range] PC 黑(0)->TV(16), PC 灰(128)->TV(126), PC 白(255)->TV(235)
```

可以看到，5200 Hz 与 2800 Hz 采样出的前 6 个点在小数点后 6 位内完全重合，且只需 12 行代码就能复现生产中最常见的 BT.709/BT.601 混用偏色现象。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 录屏或转码后的视频**整体发灰、黑不纯黑** | 源是 TV Range `[16,235]`，但渲染器或导出工具误标记为 PC Range `[0,255]` | 用 `ffprobe -show_streams` 检查 `color_range`；转码时显式指定 `-color_range tv` 或通过 `scale=in_range=limited:out_range=full` 正确转换 |
| 1080p 视频在网页/剪辑软件里**人脸偏绿或红衣变橙** | 缺少 BT.709 标签，解码器默认按标清 BT.601 矩阵还原 | 编码时写全 VUI 三要素：`-colorspace bt709 -color_primaries bt709 -color_trc bt709` |
| 用 OpenCV/自研代码播 YUV420p 时**红蓝彻底互换** | 混淆了 `yuv420p`（Y-U-V）与 `yv12`（Y-V-U）或 `nv12`（Y-UV）与 `nv21`（Y-VU） | 核对像素格式四字符码与 `AVFrame->data[1]`、`data[2]` 指针顺序 |
| 音频经降采样（如 48k→8k）后出现**刺耳金属杂音** | 直接抽取隔点样本而未先做低通抗混叠滤波，高频能量折叠回低频 | 使用带抗混叠滤波器的重采样库（如 `libswresample` / `soxr`），禁止手工丢点 |
| MP4 在网页端需要**下载完整个文件才能起播** | `moov` 索引盒位于文件末尾（流式写入默认行为） | 封装时加上 `-movflags +faststart`，让 FFmpeg 把 `moov` 搬移到文件头部 |
| 奇数宽高转 YUV420p 报错 `height not divisible by 2` | 4:2:0 色度宽高需除以 2，编码器要求偶数分辨率 | 在滤镜链中用 `scale=trunc(iw/2)*2:trunc(ih/2)*2` 强制偶数对齐 |

## 本章小结

本章搭建了音视频工程最底层的定量坐标系：

- 模拟信号经采样、量化、编码进入数字世界；**奈奎斯特条件 $f_s > 2f_{\max}$** 决定能否避免不可逆的频谱混叠，**$\text{SQNR} \approx 6.02B + 1.76\text{ dB}$** 量化了位深与底噪的交换关系。
- 未压缩 1080p30 RGB24 码率高达 $1.493\text{ Gbps}$，利用人眼对色度迟钝的特性转换为 **YUV420p（12 bpp）** 可在几乎无感知损失下立即减半。
- **BT.601 / BT.709** 矩阵差异与 **TV / PC Range** 偏移是色彩失真的两大根源，任何跨工具管线都必须显式传递色彩元数据。
- **容器负责组织与索引，编码负责压缩还原**——理解这一正交分离，下一章我们才能精准驾驭 FFmpeg 命令行的 `-c copy` 与复杂滤镜图。

## 动手练习与思考题

**练习 1（混叠频率计算）**：某工业设备产生频率为 $27\text{ kHz}$ 的超声噪声，若用 $f_s = 44.1\text{ kHz}$ 的声卡直接采集且未加模拟抗混叠滤波器，数字频谱中会在哪一个可听频率处出现虚假峰？如果换用 $48\text{ kHz}$ 呢？

<details>
<summary>参考答案与解题思路</summary>

根据折叠公式 $f_{\text{alias}} = \min_{k \in \mathbb{Z}} |f_0 - k f_s|$：

- 在 $f_s = 44.1\text{ kHz}$ 下，奈奎斯特频率为 $22.05\text{ kHz}$。取 $k = 1$ 得 $|27 - 44.1| = 17.1\text{ kHz}$，这个原本听不见的超声噪声会混叠为 $17.1\text{ kHz}$ 的高频尖啸。
- 在 $f_s = 48\text{ kHz}$ 下，奈奎斯特频率为 $24\text{ kHz}$。取 $k = 1$ 得 $|27 - 48| = 21\text{ kHz}$，仍处于人耳敏感区边缘，只是向高频推远了 $3.9\text{ kHz}$。要彻底避免混叠，必须在 ADC 前端放置截止频率低于 $f_s / 2$ 的模拟低通滤波器，或将采样率提高至严格大于 $54\text{ kHz}$（如 $96\text{ kHz}$）。

</details>

**练习 2（存储与内存估算）**：一条 4K（$3840 \times 2160$）、60 fps、时长 10 秒的裸视频，以及配套的 48 kHz / 24 bit / 6 声道（5.1 环绕）未压缩 PCM 音频，分别计算（a）YUV420p（8 bit）总字节数与码率，（b）`yuv420p10le`（FFmpeg 内存中每采样占 2 字节存储 10 bit 有效位）总字节数，（c）音频总字节数。

<details>
<summary>参考答案与解题思路</summary>

总帧数 $N = 60 \times 10 = 600$ 帧。

- （a）8 bit YUV420p 每像素占 $1.5\text{ B}$：单帧 $= 3840 \times 2160 \times 1.5 = 12{,}441{,}600\text{ B} \approx 11.87\text{ MiB}$。600 帧总计 $7{,}464{,}960{,}000\text{ B} \approx 6.95\text{ GiB}$。码率 $= 12{,}441{,}600 \times 60 \times 8 = 5{,}971{,}968{,}000\text{ bps} \approx 5.972\text{ Gbps}$。
- （b）`yuv420p10le` 在内存中未做比特紧凑打包，每个 Y/U/V 分量均用 `uint16_t`（2 B）承载，因此体积恰好翻倍：单帧 $= 24{,}883{,}200\text{ B} \approx 23.73\text{ MiB}$，600 帧总计 $14{,}929{,}920{,}000\text{ B} \approx 13.90\text{ GiB}$。（若在传输码流里按 10 bit 紧打包，则为 $5.972 \times 10/8 = 7.465\text{ Gbps}$。）
- （c）音频字节数 $= 48000 \times (24 / 8) \times 6 \times 10 = 8{,}640{,}000\text{ B} \approx 8.24\text{ MiB}$，与视频相比不到千分之二。

</details>

**练习 3（矩阵反演手算）**：在 Full Range 8 bit BT.601 下，将纯白 `(255, 255, 255)`、纯红 `(255, 0, 0)` 转为 YUV；并说明为什么把 **RGB `(16, 16, 16)`** 的电视黑位错误当成 Full Range 解码后，画面最明显的观感变化是什么。

<details>
<summary>参考答案与解题思路</summary>

1. **纯白 `(255, 255, 255)`**：$Y = 0.299(255) + 0.587(255) + 0.114(255) = 255$；$B - Y = 0, R - Y = 0$，因此 $U = 128, V = 128$。任意无彩灰阶都满足 $U = V = 128$。
2. **纯红 `(255, 0, 0)`**：$Y = 0.299 \times 255 = 76.245 \to 76$；$U = 128 + (0 - 76.245) / 1.772 \approx 128 - 43.03 = 84.97 \to 85$；$V = 128 + (255 - 76.245) / 1.402 \approx 128 + 127.50 = 255.5 \xrightarrow{\text{clamp}} 255$。
3. **TV Range 黑位误判**：在 TV Range 里 $Y=16$ 代表绝对纯黑（$0\%$ 亮度）。若显示端未做 $(Y - 16) \times 255 / 219$ 的拉伸，而是直接输出 RGB `(16, 16, 16)`，则屏幕暗场会明显抬高发灰（LCD 上尤其刺眼，OLED 甚至无法熄灭像素），同时峰值白 $Y=235$ 无法达到满分亮度 255，整幅画面动态范围损失约 $(16 + 20) / 256 \approx 14\%$，呈现典型的“低对比度雾感”。

</details>

**练习 4（容器行为分析）**：你把一段正在录制的视频文件分别写入 `.mp4` 与 `.mkv`，在录制进行到第 5 分钟时直接拔掉电源。重新通电后，哪一个文件更有可能直接播放出前 5 分钟的大部分内容？结合两者封装结构解释原因，并说明如果想让 MP4 也具备抗断电能力，应该使用什么模式。

<details>
<summary>参考答案与解题思路</summary>

**`.mkv`（MKV）更有可能恢复播放**。传统 MP4 依赖收尾阶段集中写入的 `moov` 索引盒（保存了每一帧的偏移量、大小、解码时间戳和解码参数 SPS/PPS），录制中断意味着 `moov` 缺失，播放器只面对一堆无结构裸字节 `mdat`，通常直接报 `moov atom not found`。而 MKV 基于 EBML 簇（Cluster）流式写入，每个 Cluster 内部自含时间戳与帧头，断电最多损坏当前正在写入的最后一个未闭合簇，前面已落盘的簇仍可顺序解码。若要让 MP4 同样抗断电，应使用 **Fragmented MP4（fMP4）** 模式（FFmpeg 参数如 `-movflags frag_keyframe+empty_moov+default_base_moof`），将索引分散到每个 GOP 片段头部的 `moof` 盒中。

</details>
