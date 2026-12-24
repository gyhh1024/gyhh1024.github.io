---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 1
series_title: FFmpeg
tags: [FFmpeg, 采样定理, YUV色彩空间, 容器与编码]
title: FFmpeg 01 · 音视频基础、采样定理与 YUV 色彩空间
summary: 从程序员视角算清一帧画面与一段音频的体积，读懂 ffprobe 的像素格式与色彩标记，复现并排查发灰、偏绿、红蓝互换等线上事故；附 Python 验证脚本、排错清单与面试速查。
---

## 本章目标与前置知识

本系列面向希望从底层原理一路掌握到 C API 工程实战的读者，共 8 章。本章是整条音视频知识链的物理与数学地基——如果连“一秒钟视频到底占多少字节”“为什么绿屏发暗”“MP4 和 H.264 究竟是什么关系”都含混不清，后续调试 FFmpeg 滤镜、排查色彩偏差或编写播放器时就会寸步难行。

不过这一版不要求你按数学课的方式学。你不需要会证明采样定理，也不需要手推颜色矩阵；你需要的是**看到几个数字和几个 ffprobe 字段时，能判断哪里不对**。读完后，你应当能够：

1. **能估算**任意分辨率、帧率、采样率、位深下的未压缩体积与码率，判断带宽和存储预算是否够用。
2. **能读懂** ffprobe 输出里的 `pix_fmt`、`color_range`、`color_space`、`color_transfer`，定位画面发灰、偏绿、红蓝互换的根因。
3. **能跑代码验证**混叠、量化信噪比、BT.601/BT.709 换算，用数字解释“为什么这个颜色会偏”，而不是凭感觉调参数。
4. **能选对参数**：转码时用什么像素格式、要不要写色彩标签、什么场景能 `-c copy`、什么场景必须重编码。
5. **能排查**“网页起播慢”“奇数宽高编码报错”“录屏文件断电损坏”等高频工程问题。
6. **面试能答**采样定理、位深与动态范围、YUV420 为什么能省一半、颜色矩阵与 Range 混用、容器与编码的区别。

**前置知识**：高中三角函数与对数、基础 Python 3 语法即可；矩阵乘法在折叠块里现学现用，第一遍完全可以跳过。建议的读法是：先看“用在哪”和手算数字，把 Python 脚本跑通，遇到偏色或面试追问时再点开对应的数学推导。

---

## 程序员视角：这章用在哪

你大概率遇到过这样的工单：“用户说上传后的人脸发绿、画面发灰，但设计师说原片没问题。”这类问题通常不是业务代码写错了，而是**色彩元数据或像素格式在链路上丢了、被猜错、或者被别的工具按另一套约定解释**。做短视频上传、直播推流、视频会议、监控回放、网盘转码、浏览器播放器、AI 数据集抽帧，你都会反复遇到同一组数字：码率预算、4:2:0 内存大小、`pix_fmt`、`color_range`、`color_space`。懂这一章，你才能把“看起来不对”翻译成 ffprobe 里可验证的字段，把玄学问题变成有证据的排查。

即使你不打算做算法工程师、也不写编码器或图像算法，这些数学仍然值得学——它的作用是给你一把判断异常的尺子，而不是让你手推证明。采样定理告诉你为什么 48 kHz 够用、为什么 48k 降到 8k 不能直接隔点抽；位深与信噪比告诉你 16 bit 和 24 bit 的差距落在哪里；YUV 的采样率与内存布局决定你手写像素拷贝时的偏移和字节数；BT.601/BT.709 与 TV/PC Range 决定两个工具之间颜色能不能对上。面试里这些也是音视频岗的高频基础题，答得出数字和场景，比背结论更有说服力。

实际技术栈通常长这样：FFmpeg/ffprobe 负责转码与探测，libyuv/OpenCV 负责像素转换，GStreamer 负责管线，Android 的 Camera2/MediaCodec 和 iOS 的 VideoToolbox 负责端上采集与硬解，OBS 负责推流采集，WebCodecs 负责浏览器内处理；AI 数据集则常用 ffmpeg 抽帧，再交给 Pillow/OpenCV/torchvision 读取。哪些可以先跳过？频谱延拓的严格推导、量化噪声的积分、矩阵求逆的代数细节，第一遍都可以折叠；先记住结论、会看字段、会跑本章脚本。等你真的遇到偏色或带宽问题，再回来精读，体验会完全不同。

- **后端/云转码**：上传校验、码率预算、转码参数、H.264/AAC 封装与 `faststart`。
- **客户端/图形**：相机 NV21 预览、YUV 直接渲染、硬解帧格式、水印与贴纸的颜色一致性。
- **数据/AI**：视频抽帧、RGB 与 YUV 互转、数据集体积估算、颜色偏差清洗。
- **嵌入式/监控**：带宽与存储、10 bit 采集、硬件解码器的对齐要求。
- **面试关联**：采样定理、YUV420 体积、色彩矩阵与 Range 事故、容器与编码的区别。

---

## 模拟信号到数字信号：采样、量化与编码

真实世界的声音是随时间连续变化的空气压强波，画面是随空间与时间连续变化的光强场。计算机只能存有限个二进制整数，因此数字化必须过三道关口：

1. **采样（Sampling）**：在时间轴（音频）或空间轴加时间轴（视频）上按固定间隔切一刀，把连续信号变成离散序列。**这一步损失的是高频变化细节**。
2. **量化（Quantization）**：把每个采样点连续的幅值映射到有限个离散电平，例如 16 bit 有符号整数只有 `2^16 = 65536` 个台阶。**这一步引入不可逆的量化误差，也就是底噪**。
3. **编码（Coding）**：把离散电平表示成比特流。最原始的是不压缩的 PCM，进一步可以用 AAC、H.264 这类编码器压缩。

### 采样定理与混叠：先记结论，再看算例

“采样率要设多高才不会失真？”答案是奈奎斯特-香农采样定理：若信号最高频率严格小于 `f_max`，采样率只要满足 **`$f_s > 2 f_{\max}$`**，离散序列就能完整保留原信号，并能通过理想低通滤波器重构。`f_s / 2` 这个临界值叫**奈奎斯特频率**。

人耳上限约 20 kHz，CD 为什么选 44.1 kHz 而不是 40 kHz？因为真实硬件的模拟抗混叠滤波器不可能在 20 kHz 处像悬崖一样陡降，它需要一段过渡带；44.1 kHz 留出了从 20 kHz 到 22.05 kHz 的缓冲。若采样率只有 40 kHz，滤波器没滤干净的高频就会折回可听频段，变成无法消除的假声音。

**手算一遍混叠**：用 8 kHz 采样率去采一个 5.2 kHz 的正弦波，采样值依次是 `1.000, -0.588, -0.309, 0.951, -0.809, 0.000`；而一个真实的 2.8 kHz 正弦波，在同样采样率下得到的前 6 个值一模一样。因为 5.2 kHz 超过了 4 kHz，它会“折叠”成 2.8 kHz——听感上是完全不同的音高，且事后任何数字滤波都救不回来。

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

<details>
<summary>数学推导（可选看）：频谱周期延拓与混叠折叠公式</summary>

**频域上发生了什么。** 理想采样相当于把原信号频谱按采样率 `f_s` 无限周期复制，再乘上 `f_s`：

$$
X_s(f) = f_s \sum_{k=-\infty}^{\infty} X(f - k f_s)
$$

只要原信号最高频率小于 `f_s / 2`，这些副本彼此不重叠，用理想低通滤出主瓣就能无损还原（时域对应 Sinc 插值）。一旦某个副本的高频尾巴压进主瓣，叠进去的分量与原本的低频彻底无法区分，这就是混叠。

**5.2 kHz 折叠成 2.8 kHz 的代数。** 用 `f_s = 8000` 采样 `x(t) = cos(2π · 5200 · t)`，第 n 个采样值为：

$$
x[n] = \cos\!\left(\frac{2\pi \cdot 5200\,n}{8000}\right) = \cos\!\left(2\pi n - \frac{2\pi \cdot 2800\,n}{8000}\right) = \cos\!\left(\frac{2\pi \cdot 2800\,n}{8000}\right)
$$

这里只用了 `cos(2πn - θ) = cos(θ)`。所以这串数字与真实的 2.8 kHz 余弦波在每个采样点完全相等。

**一般折叠公式。** 任意频率 `f_0` 经采样率 `f_s` 采样后，落进 `[0, f_s/2]` 的表观频率为：

$$
f_{\text{alias}} = \min_{k \in \mathbb{Z}} \left| f_0 - k f_s \right|
$$

工程上写成代码就是 `min(f0 % fs, fs - f0 % fs)`。注意：公式只说明“混叠后看起来是什么频率”，不意味着混叠可逆——真实的高频分量已经和低频叠加，没有额外信息能把它们分开。

</details>

**工程上怎么用**：采集链路在前端加模拟抗混叠滤波；数字域做降采样时，必须使用带低通滤波的重采样器（FFmpeg 的 `libswresample`、SoX 的 `soxr` 等），绝不能手工“每隔 N 个点取一个”：

```bash
# 48 kHz 降到 16 kHz：让 FFmpeg 走带抗混叠滤波的重采样器
ffmpeg -y -i voice_48k.wav -ar 16000 -c:a pcm_s16le voice_16k.wav
# 错误示范（伪代码）：out[i] = in[i*3] —— 高频直接折回可听频段，出现金属音/嘶声
```

视频里同样有混叠：拍摄细密格子衬衫出现的**摩尔纹（Moiré）**是空间混叠；汽车轮毂在 24 fps 电影里看起来“倒转”是时间混叠。遇到这类问题，先怀疑采样/缩略图抽取方式，再怀疑编码器。

### 量化：位深换来的到底是什么

用 `B` 位量化一个落在 `[-A, A]` 的信号，相当于把这段范围切成 `2^B` 个台阶，台阶宽度是 `2A / 2^B`。位深每增加 1 bit，台阶数量翻倍、宽度减半，量化噪声功率降到原来的四分之一，因此**信噪比约提升 6 dB**。理想均匀量化下，满幅正弦信号的量化信噪比常用这条经验公式：

$$
\text{SQNR} \approx 6.02B + 1.76\,\text{dB}
$$

| 位深 | 理论 SQNR | 典型用途 | 听感/工程含义 |
| --- | --- | --- | --- |
| 8 bit | 约 49.93 dB | 早期电话、老游戏音效 | 安静段落能明显听到“嘶嘶”底噪 |
| 16 bit | 约 98.09 dB | CD、绝大多数消费级音频 | 接近人耳舒适动态范围，做最终分发足够 |
| 24 bit | 约 146.26 dB | 录音棚母带、影视后期 | 远超多数麦克风电路的本底噪声，主要买的是混音余量（Headroom） |

```text
8-bit  -> 49.93 dB
16-bit -> 98.09 dB
24-bit -> 146.26 dB
```

<details>
<summary>数学推导（可选看）：量化噪声功率与 6.02B 公式</summary>

设信号幅值落在 `[-A, A]`，`B` 位均匀量化共有 `L = 2^B` 个电平，量化步长为：

$$
\Delta = \frac{2A}{2^B}
$$

当输入足够复杂时，量化误差 `e` 近似在 `[-Δ/2, +Δ/2]` 上均匀分布，其均方误差（噪声功率）为：

$$
\sigma_q^2 = \int_{-\Delta/2}^{+\Delta/2} e^2 \cdot \frac{1}{\Delta}\,de = \frac{1}{\Delta}\left[\frac{e^3}{3}\right]_{-\Delta/2}^{+\Delta/2} = \frac{\Delta^2}{12}
$$

对满幅正弦信号 `x(t) = A sin(ωt)`，信号平均功率为 `σ_s² = A²/2`。于是量化信噪比为：

$$
\text{SQNR} = 10\log_{10}\!\left(\frac{\sigma_s^2}{\sigma_q^2}\right)
= 10\log_{10}\!\left(\frac{A^2 / 2}{(2A / 2^B)^2 / 12}\right)
= 10\log_{10}\!\left(\frac{3}{2} \cdot 2^{2B}\right)
$$

展开对数：

$$
\text{SQNR} = 20B\log_{10}(2) + 10\log_{10}(1.5) \approx 6.02B + 1.76\,\text{dB}
$$

注意这个结果是“理想均匀量化 + 满幅正弦”的理论值。真实 ADC/DAC 还受电路本底噪声、抖动（dither）、时钟精度影响；24 bit 的 146 dB 在实际设备上几乎不可能全部兑现，所以不要拿它去证明“24 bit 一定听得出差别”。

</details>

### PCM 与原始视频码率：先学会算账

未压缩 PCM 的码率就是三个数的乘积：

$$
R_{\text{PCM}} = f_s \times B \times C
$$

其中 `f_s` 是采样率，`B` 是每采样位深，`C` 是声道数。常见规格：

- **CD 音频（44.1 kHz / 16 bit / 2 声道）**：`44100 × 16 × 2 = 1,411,200 bps`，即 1411.2 kbps；每分钟约 10.09 MiB。
- **广播/视频工程音频（48 kHz / 24 bit / 2 声道）**：`48000 × 24 × 2 = 2,304,000 bps`，即 2304 kbps。

注意单位约定：音视频和网络领域的“速率”用十进制（1 kbps = 1000 bps，1 Mbps = 1,000,000 bps），文件/内存容量用二进制 `MiB`（1 MiB = 2^20 B）。写监控面板时搞混这两个，会出现约 4.8% 的“神秘误差”。

再看未压缩视频。1920×1080、30 fps 的 RGB24 裸视频（每像素 3 字节）：

- 单帧：`1920 × 1080 × 3 = 6,220,800 B`，约 5.93 MiB；
- 码率：`6,220,800 × 30 × 8 ≈ 1.493 Gbps`，每秒要吞吐约 186.6 MB；
- 若换成 YUV420p（每像素平均 1.5 字节）：单帧 `3,110,400 B`，码率约 746.5 Mbps。

如果一条 5 Mbps 的 H.264 在线电影做到同样分辨率和帧率，压缩比约 `1492.992 / 5 ≈ 298.6 : 1`。这就是整个视频编码产业存在的理由，也是下一步从 RGB 转向 YUV 的第一刀“无痛瘦身”。

## 为什么视频不用 RGB 而用 YUV？

显示器确实是红、绿、蓝三原色发光，但**人眼并不均等地感知它们**。视网膜对亮度细节极度敏感，对色度（蓝色差与红色差）的变化相对迟钝。把 RGB 拆成“亮度 + 两个色差”后，可以保留全部亮度像素、大幅丢弃色度像素，人眼几乎察觉不到清晰度下降，体积却立竿见影地砍半。

> [!NOTE]
> 严格来说，模拟视频用 `YUV`，数字视频标准（ITU-R BT.601 / BT.709 / BT.2020）用的是经伽马校正并偏移量化后的 **`Y'CbCr`**。工程与 FFmpeg 源码里习惯统称 `YUV`（如 `AV_PIX_FMT_YUV420P`），下文沿用这个习惯。

### 色度子采样：4:4:4、4:2:2 与 4:2:0

记号 `J:a:b` 描述一个 `J × 2` 的亮度参考矩形（通常 `J = 4`，即 4 列 2 行共 8 个亮度像素）：

- `J`：参考区域宽度，恒取 4；
- `a`：第一行保留的色度采样点对数（每对含 1 个 U 和 1 个 V）；
- `b`：第二行相对第一行“额外变化”的色度采样点对数；若第二行直接复用第一行，则 `b = 0`。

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

三种主流格式的开销（8 bit）：

- **4:4:4（24 bpp）**：无子采样，每像素独立 Y、U、V，体积与 RGB24 相同；用于调色、绿幕抠像、无损中间片。
- **4:2:2（16 bpp）**：水平方向色度减半、垂直不变，每 4 个亮度像素共用 2 对 UV；见于广播级采集、ProRes 422。
- **4:2:0（12 bpp）**：水平与垂直色度都减半，每 `2×2` 个亮度像素共用 1 对 UV，体积相对 RGB24 直接省 50%。H.264/HEVC/AV1、流媒体与 MP4 默认都用它。

### 内存布局：yuv420p、yv12、nv12、nv21

FFmpeg 的像素格式后缀暴露了内存组织方式：

- **`yuv420p`（I420）**：三平面（Planar），先存完所有 Y，再存所有 U，最后存所有 V，分别挂在 `data[0]`、`data[1]`、`data[2]`。
- **`yv12`**：同样三平面，但 U 和 V 的顺序对调（Y→V→U）。把 YV12 当 I420 渲染，红蓝会瞬间互换，人脸变“阿凡达蓝”。
- **`nv12` / `nv21`**：半平面（Semi-Planar），Y 独立一平面，UV 交错放在 `data[1]`。NV12 是 `U0 V0 U1 V1...`，Android 相机常见的 NV21 是 `V0 U0 V1 U1...`。GPU 硬解偏爱 NV12，因为一次缓存行读取就能拿到一对色度值。

> [!IMPORTANT]
> 4:2:0 的色度宽高是亮度的一半，所以 `W` 和 `H` 强烈建议为偶数（很多编码器进一步要求 16 对齐）。宽度为奇数时，色度平面向上取整、裁边和编码器步长会对不上，libx264 会直接报 `width not divisible by 2`；即便勉强编码，边缘也容易出现黑线或色块。
>
> 另外，`AVFrame` 的 `linesize[0]` 表示每行实际占用的字节数，可能大于 `width`（为了 SIMD/缓存对齐）。手写拷贝时**必须按 `linesize` 逐行搬，不能直接 `memcpy(width * height)`**，否则高分辨率或奇数宽高素材会出现斜切。

### BT.601 与 BT.709：颜色为什么会偏

YUV 并不是唯一的转换公式。不同电视标准对亮度权重 `(K_R, K_G, K_B)` 的定义不同，且权重和为 1：

| 标准 | 典型场景 | K_R | K_G | K_B |
| --- | --- | --- | --- | --- |
| **BT.601** | 标清 480p/576p、JPEG | `0.2990` | `0.5870` | `0.1140` |
| **BT.709** | 高清 720p/1080p、蓝光与网页视频 | `0.2126` | `0.7152` | `0.0722` |
| **BT.2020** | 4K/8K UHD、HDR 广色域 | `0.2627` | `0.6780` | `0.0593` |

正变换的直觉是：先把归一化的 R、G、B 按权重加权平均得到亮度 Y，再把 B 与 Y、R 与 Y 的差值分别缩放成色差 U、V（8 bit 时中心偏置到 128）。反向还原时，用同一个权重组合把 Y、U、V 变回 RGB。

**手算一遍“绿屏偏色”**：纯绿 `(R,G,B) = (0,255,0)`，按 BT.709 编码得到 `Y=182, U=30, V=12`；如果播放器没有拿到 BT.709 标签，按 BT.601 解码，则算出：

```text
R = 182 + 1.4020 × (12 - 128)  = 19.37  -> 19
G = 182 - 0.3441 × (30 - 128) - 0.7141 × (12 - 128) = 298.57 -> 截断 255
B = 182 + 1.7720 × (30 - 128)  = 8.34   -> 8
```

纯绿变成了发黄且高光溢出的 `(19, 255, 8)`。真实画面里，肤色、红旗与草坪会整体发生肉眼可见的色相偏移。这正是“缺 VUI 标签的视频在某平台偏色”的根因：播放器只能猜，猜错就是 BT.601。

<details>
<summary>数学推导（可选看）：RGB↔YCbCr 的系数与矩阵来源</summary>

**正变换定义。** 令归一化后的非线性分量 `R', G', B' ∈ [0, 1]`，色差 `C_b, C_r ∈ [-0.5, +0.5]`：

$$
\begin{aligned}
Y' &= K_R R' + K_G G' + K_B B' \\
C_b &= \frac{1}{2} \cdot \frac{B' - Y'}{1 - K_B} \\
C_r &= \frac{1}{2} \cdot \frac{R' - Y'}{1 - K_R}
\end{aligned}
$$

**反变换为什么长那样。** 由后两式解出 `B'` 与 `R'`：

$$
B' = Y' + 2(1 - K_B) C_b, \qquad R' = Y' + 2(1 - K_R) C_r
$$

再代回第一式，利用 `K_R + K_G + K_B = 1`，解出 `G'`：

$$
G' = Y' - \frac{2 K_B (1 - K_B)}{K_G} C_b - \frac{2 K_R (1 - K_R)}{K_G} C_r
$$

**代入 8 bit Full Range（Y/U/V 都在 0..255，U、V 以 128 为中心）**，就得到工程里两张常用矩阵。注意矩阵第二列对应 `U-128`（即 Cb），第三列对应 `V-128`（即 Cr）：

$$
\begin{bmatrix} R \\ G \\ B \end{bmatrix}_{\text{BT.601}} =
\begin{bmatrix} 1 & 0 & 1.4020 \\ 1 & -0.3441 & -0.7141 \\ 1 & 1.7720 & 0 \end{bmatrix}
\begin{bmatrix} Y \\ U - 128 \\ V - 128 \end{bmatrix}
$$

$$
\begin{bmatrix} R \\ G \\ B \end{bmatrix}_{\text{BT.709}} =
\begin{bmatrix} 1 & 0 & 1.5748 \\ 1 & -0.1873 & -0.4681 \\ 1 & 1.8556 & 0 \end{bmatrix}
\begin{bmatrix} Y \\ U - 128 \\ V - 128 \end{bmatrix}
$$

**绿屏算例的代入。** BT.709 编码纯绿：

$$
Y = \operatorname{round}(0.7152 \times 255) = 182, \quad
U = \operatorname{round}\!\left(128 - \frac{182.376}{1.8556}\right) = 30, \quad
V = \operatorname{round}\!\left(128 - \frac{182.376}{1.5748}\right) = 12
$$

再拿 BT.601 矩阵反解，即得 `(19, 255, 8)`。如果两端都用 BT.709，结果应回到 `(0, 255, 0)`。

</details>

修复方式不是“调饱和度”，而是让链路上的两端使用同一套矩阵，并把标签写全。下面是在 **FFmpeg 7.1** 实测能稳定写全四个色彩字段的写法：先在 `scale` 里做真实的 RGB→YUV 矩阵转换，再用 `setparams` 把属性写到帧上：

```bash
# 转码时把色彩元数据写进 H.264 VUI；先在滤镜里做矩阵转换，再声明属性
ffmpeg -y -i in.mp4 -c:v libx264 -crf 20 -pix_fmt yuv420p \
  -vf "scale=out_color_matrix=bt709:out_range=limited,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709" \
  -c:a copy out_bt709.mp4

# 写完后一定用 ffprobe 验证标签真的进了文件（而不是只写了命令）
ffprobe -v error -select_streams v:0 -show_entries stream=color_range,color_space,color_transfer,color_primaries -of default=nw=1 out_bt709.mp4
```

为什么不用输出侧的 `-colorspace ... -color_primaries ... -color_trc ...` 就完事？这些选项在多数版本上有效，但我们在 FFmpeg 7.1 实测发现：只写输出侧选项时，`color_space`、`color_range` 能写入，`color_primaries`、`color_transfer` 可能仍是 `unknown`；用 `setparams` 或在 libx264 上加 `-x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709` 才稳定写全。不同版本/编码器行为有差异，所以**验收标准是 ffprobe 的字段，而不是命令行里写了什么**。如果源素材的矩阵或范围确实不同，必须先用 `scale` 滤镜**转换像素值**，再写标签；只改标签属于“给错数据贴新标签”，播放器照样偏色。

### TV Range 与 PC Range：发灰与死黑

除了矩阵，另一半偏色灾难来自**数值范围**。模拟电视时代为了给同步脉冲留安全垫（Footroom / Headroom），8 bit 数字视频不占满 `0..255`，而是压缩在 Limited/TV/MPEG Range：

- 亮度 `Y` 在 `16..235`（有效跨度 219，纯黑 16、纯白 235）；
- 色度 `Cb/Cr` 在 `16..240`（有效跨度 224，无色中心仍是 128）。

电脑显示器、JPEG、部分手机录屏则用占满字节的 Full/PC/JPEG Range：`0..255`。两者的线性映射为：

$$
Y_{\text{TV}} = 16 + \frac{219}{255} Y_{\text{PC}}
$$

后果非常典型：

- **TV 当作 PC 显示**（播放器或截图工具没做缩放）：纯黑 16 被直接当成 RGB `(16,16,16)`，纯白 235 变成 `(235,235,235)`，画面像蒙了一层雾，俗称“发灰”。
- **PC 当作 TV 显示**：`0..15` 被压成死黑、`236..255` 全部过曝（Shadow Crush / Highlight Clip），暗部细节永久丢失。

<details>
<summary>数学推导（可选看）：Range 线性映射与 16/235 的由来</summary>

模拟时代，8 bit 采样空间需要预留同步脉冲、过冲（overshoot）和振铃（ringing）的余量。ITU-R BT.601 规定：亮度黑电平设在 16，白电平设在 235，中间 219 级承载有效画面；色度黑/白对称，范围 16..240，中心 128 表示无色。这样同步头不会顶到数字满量程，滤波过冲也有地方落。

若 PC 端的 `Y_PC` 是 `0..255`，要压进 TV 的 `16..235`，就是一条线性映射：

$$
Y_{\text{TV}} = 16 + \frac{219}{255} Y_{\text{PC}}
$$

反方向（播放器把 Limited 展开成 Full）是：

$$
Y_{\text{PC}} = \frac{255}{219}\left(Y_{\text{TV}} - 16\right)
$$

代入三个关键点可自检：`0 -> 16`、`128 -> 126`（约等于中灰）、`255 -> 235`。如果 YUV 是 10 bit，同样的比例按 `16..235` 的 10 bit 对应值（`64..940`）缩放，而不是简单乘 4 就完事——这是 HDR/10 bit 转 8 bit 时另一个常见坑。

</details>

FFmpeg 里既可以用 `scale` 做真正的范围转换，也可以只写标签（**只建议在确认像素值已经匹配时使用标签**）：

```bash
# 把 Limited 像素真正展开成 Full（例如导出 PNG/JPEG 截图）
ffmpeg -y -i in.mp4 -vf "scale=in_range=limited:out_range=full,format=rgb24" -frames:v 1 frame.png
# 把 Full 像素压缩到 TV Range 再交给编码器
ffmpeg -y -i in.mp4 -vf "scale=in_range=full:out_range=limited" -c:v libx264 -pix_fmt yuv420p -color_range tv out.mp4
```

写完同样用 `ffprobe -show_entries stream=color_range` 验证；如果源文件本身没有色彩标签，建议在滤镜尾部补 `setparams=range=tv`，并在编码后确认字段已写入（不要假设命令里的 `-color_range` 一定生效）。

## 容器与编码的本质分工

初学者最容易把“把 `.avi` 改成 `.mp4`”当成转码，或者把“这个 MP4 的编码太差”挂在嘴边。实际上，**扩展名只标识封装容器（Container/Muxer），容器里面装的才是压缩后的音视频基本流（Elementary Stream）**。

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

用生活类比：**容器是快递纸箱，编码是真空压缩袋**。纸箱不关心里面是羽绒服还是书，它负责贴快递单（元数据）、按顺序码放（音视频交错 Interleaving）、标好取件页码（Seek 索引与时间戳）。

| 容器 | 结构机制 | 随机拖动/抗中断 | 常见搭配编码 | 典型场景与局限 |
| --- | --- | --- | --- | --- |
| **MP4** | Box（Atom）树：`ftyp`/`moov`/`mdat` | 需完整 `moov` 才可播；断电易损坏 | H.264/HEVC/AV1 + AAC | 点播通用王者；网页起播需 `-movflags +faststart` 前置 `moov` |
| **MKV** | EBML 可变长标签树 | 弹性极强，断电仅损失尾部少量包 | 几乎所有编码与多国字幕 | 本地高清归档、多音轨多字幕；浏览器原生支持不如 MP4 |
| **FLV** | 连续 Tag 流（Audio/Video/Script） | 无需收尾索引，天然适合流式推送 | 传统 H.264 + AAC | 传统 RTMP 直播推流；不支持多音轨与复杂字幕 |
| **MPEG-TS** | 固定 188 B 传输包（含 `0x47` 同步头） | 抗丢包、任意位置可重新同步 | H.264/HEVC + AAC/MP2 | 广播电视、HLS 切片；固定包头约 5%~10% 封装开销 |

编码层的分工可以这样记：

- **视频**：H.264（AVC）兼容性与硬解生态最强，是直播与跨端默认底线；H.265（HEVC）同画质约省 35%~50% 码率，广泛用于 4K 与监控，但专利授权碎片化；AV1 免版税，同画质相对 HEVC 再省约 20%~30%，代价是软编码复杂度高（SVT-AV1 已明显改善）。
- **音频**：AAC 是 MP4/HLS/RTMP 的绝对主力；Opus 在低码率（32~64 kbps 语音）和极低算法延迟（最低 5 ms）上占优，是 WebRTC 强制标配，也被 YouTube 等用于新一代点播。

**怎么在一分钟内看清一个文件**：不要看扩展名，用 ffprobe 读容器与流：

```bash
# 容器、时长、总码率 + 每条流的编码/像素格式/色彩标签
ffprobe -v error -show_entries \
  format=format_name,duration,bit_rate:stream=index,codec_type,codec_name,pix_fmt,color_range,color_space,width,height,r_frame_rate,sample_rate,channels \
  -of default=noprint_wrappers=1 input.mp4
```

如果 `format_name` 是 `mov,mp4,m4a,3gp,3g2,mj2`，说明是 MP4 家族；`codec_name=h264` 才是视频编码。`.mp4` 里当然可以装 HEVC 或 AV1，`.mkv` 里也可以装 H.264；容器和编码是正交的，能不能装取决于封装器是否支持该编码。

## 用 Python 脚本定量验证全部核心公式

纸上推导不如跑一遍代码眼见为实。下面这份零第三方依赖的 Python 脚本同时验证本章四类计算：**混叠等价性、SQNR 与 PCM/原始视频码率、BT.601 与 BT.709 错配偏色，以及 TV/PC Range 黑白位偏移**。把它保存为 `ch01_media_math.py`：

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
    # 加 0.0 避免出现 -0.0 的显示差异
    s_hi = [round(math.cos(2 * math.pi * f_hi * n / fs), 6) + 0.0 for n in range(6)]
    s_al = [round(math.cos(2 * math.pi * f_al * n / fs), 6) + 0.0 for n in range(6)]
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

运行 `python ch01_media_math.py`，预期输出如下（Python 3 实测）：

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

可以看到，5200 Hz 与 2800 Hz 的前 6 个采样值完全重合，最大绝对差为 0；绿色错配解码的 `(19, 255, 8)` 也与手算一致。把 `BT709` 换成 `BT601` 再跑一次，可以验证正确解码会还原成 `(0, 255, 0)`。

## 面试高频与速查

**Q：奈奎斯特采样定理是什么？CD 为什么用 44.1 kHz，视频为什么常用 48 kHz？**
A：采样率必须大于信号最高频率的两倍，否则高频会折叠成假频。人耳上限约 20 kHz，44.1 kHz 留出 2.05 kHz 给抗混叠滤波器过渡带；48 kHz 是视频/广播工程的标准，同样满足 20 kHz 带宽并方便与 24/25/30/60 fps 的时长对齐。

**Q：16 bit 和 24 bit 差多少？24 bit 一定更好吗？**
A：理想均匀量化下每 bit 约 6 dB，16 bit 约 98 dB、24 bit 约 146 dB。24 bit 买的是后期混音余量与低电平细节，但真实设备受麦克风与电路底噪限制，未必能兑现 146 dB；分发端 16 bit 通常足够。

**Q：YUV420 为什么能比 RGB24 省一半？一帧 1080p 多大？**
A：人眼对色度空间细节不敏感，Y 保持全分辨率，U/V 各在水平和垂直方向减半，平均每像素 1.5 B 对比 RGB 的 3 B。1080p 单帧 Y 为 2,073,600 B，U、V 各 518,400 B，合计 3,110,400 B。

**Q：BT.601 和 BT.709 混用为什么偏色？怎么修？**
A：两者亮度权重不同，同一个 YUV 三元组按另一套矩阵反解，RGB 会整体偏移，纯绿甚至会变成 `(19, 255, 8)`。修法是全链路统一矩阵，编码时用 `setparams`（或输出侧 `-colorspace/-color_primaries/-color_trc`，写完用 ffprobe 验证）写全属性，必要时用 `scale` 做真实转换。

**Q：画面发灰、黑不黑，是编码器坏了吗？**
A：先查 `color_range`。TV Range 的 Y=16 代表纯黑，如果被当作 Full Range 直接显示就是 `(16,16,16)` 的灰；反过来 Full 当 TV 会死黑与过曝。用 `ffprobe` 看标签，用 `scale=in_range=...:out_range=...` 做转换；只改标签不转像素是无效的。

**Q：YUV420p 渲染出来红蓝互换，问题在哪？**
A：大概率不是矩阵，而是平面顺序：`yuv420p` 是 Y-U-V，`yv12` 是 Y-V-U；`nv12` 是 U-V 交错，`nv21` 是 V-U 交错。核对 `AVFrame::data[0..2]` 与像素格式名，别把 U/V 指针接反。

**Q：MP4 和 H.264 是什么关系？为什么改扩展名没用？**
A：MP4 是容器，H.264 是视频编码。容器负责轨道、时间戳、索引与元数据，编码负责压缩像素。改扩展名不改变内部码流；要让浏览器/设备兼容，通常需要转成 H.264 + AAC 的 MP4，并加 `-movflags +faststart` 把索引前置。

**Q：1080p 裸视频码率 1.49 Gbps，为什么 5 Mbps 的在线视频还能看？**
A：先把 RGB24 转成 YUV420p 直接省一半，再靠帧内/帧间预测、DCT 变换、量化、熵编码把残差压到很小，整体约 300:1。代价是有损：高频纹理、噪声和快速运动处最容易出现马赛克与色带。

**Q：为什么 4:2:0 素材要求宽高为偶数？**
A：色度平面每个采样对应 2×2 亮度像素，宽高为奇数时色度尺寸要向上取整、裁边和编码器对齐规则就会冲突，libx264 直接报 `width not divisible by 2`。用 `scale=trunc(iw/2)*2:trunc(ih/2)*2` 补齐。

**Q：`ffprobe` 里 `pix_fmt=yuvj420p` 有什么特殊？**
A：`yuvj*` 是旧的 JPEG Full Range 标记格式，等价于 `yuv420p` + `color_range=pc`。现代 FFmpeg 更推荐用 `yuv420p` 加显式 `color_range`；遇到 `yuvj420p` 要注意播放器是否真的按 Full Range 解释，必要时用 `scale` 或 `format` 统一。

**一句话记住：**

- 采样看两倍，位深每 bit 约 6 dB；**混叠不可逆，降采样必须先低通**。
- YUV 省体积靠色度子采样，**1.5 B/像素**；平面顺序与 `linesize` 是手写拷贝的两大坑。
- 颜色事故先分两类：**矩阵错（BT.601/709）**还是**范围错（TV/PC）**，再看标签，最后才调参数。
- 编码决定画质与体积，容器决定封装与索引；**改后缀不等于转码，`-c copy` 不等于转换格式**。
- 遇到问题回到 `ffprobe` 的 `pix_fmt`、`color_range`、`color_space` 三个字段，90% 的颜色问题能定位。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 录屏或转码后的视频**整体发灰、黑不纯黑** | 源是 TV Range `16..235`，但渲染器或导出工具误标记为 PC Range `0..255` | 用 `ffprobe -show_streams` 检查 `color_range`；转码时用 `setparams=range=tv` 写标签（或输出侧 `-color_range tv` 后验证是否真的写入），或通过 `scale=in_range=limited:out_range=full` 正确展开 |
| 1080p 视频在网页/剪辑软件里**人脸偏绿或红衣变橙** | 缺少 BT.709 标签，解码器默认按标清 BT.601 矩阵还原 | 编码时写全 VUI：滤镜链末尾 `setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709`，或加 `-x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709`；写完用 `ffprobe` 确认字段不是 `unknown`；源本身标错时先用 `scale=in_color_matrix=...` 纠正 |
| 用 OpenCV/自研代码播 YUV420p 时**红蓝彻底互换** | 混淆 `yuv420p`（Y-U-V）与 `yv12`（Y-V-U），或 `nv12` 与 `nv21` | 核对像素格式四字符码与 `AVFrame->data[1]`、`data[2]` 的指针顺序；NV12/NV21 看 `data[1]` 里是 UV 还是 VU |
| 画面**暗部死黑、亮部过曝**，细节丢失 | 源为 Full Range `0..255`，被当成 TV Range 压缩后再次裁切 | 用 `scale=in_range=full:out_range=limited` 转换，再用 `setparams=range=tv` 写标签并用 `ffprobe` 验证；不要只改标签 |
| 音频经降采样（如 48k→8k）后出现**刺耳金属杂音** | 直接抽取隔点样本，未做低通抗混叠滤波，高频折叠回低频 | 使用带抗混叠滤波的重采样库（`libswresample`/`soxr`），禁止手工丢点 |
| MP4 在网页端需要**下载完整个文件才能起播** | `moov` 索引盒位于文件末尾（流式写入默认行为） | 封装时加 `-movflags +faststart`，让 FFmpeg 把 `moov` 搬到文件头部 |
| 奇数宽高转 YUV420p 报错 `width not divisible by 2` | 4:2:0 色度宽高需除以 2，编码器要求偶数分辨率 | 在滤镜链中用 `scale=trunc(iw/2)*2:trunc(ih/2)*2` 强制偶数对齐；分辨率要求更严时对齐到 16 |
| 用 OpenCV 读取后送进“RGB 输入”的模型，颜色偏蓝/偏红 | OpenCV 默认 BGR 顺序，模型或编码器按 RGB 解释 | 显式 `cv2.cvtColor(img, cv2.COLOR_BGR2RGB)`；或在管线入口统一约定并写测试图核对 |
| 相同 YUV 素材在浏览器、VLC、剪辑软件里颜色不一致 | 一端按 BT.601、一端按 BT.709；或一端按 Limited、一端按 Full；或缺少标签由播放器猜 | 三端对齐 `color_space/color_range/color_transfer`；用纯色测试图做逐端比对；转码时写全参数 |
| 手写 `memcpy(width * height)` 拷贝 YUV 画面出现斜切/错位 | `linesize` 因对齐大于 `width`，按紧致宽度拷贝会错行 | 按 `linesize` 逐行拷贝；对 10 bit/高分辨率尤其注意；必要时用 `av_image_copy` |
| 转码后文件“颜色标签写着 full，画面却还是灰的” | 只写了 `-color_range full` 标签，没有真正转换像素值 | 区分“转换像素”和“声明属性”：转换用 `scale`，声明用 `setparams`（或经 ffprobe 验证的输出选项）；确认像素值后再贴标签 |

### 排错命令与定位步骤

颜色与格式问题建议按“**先看元数据 → 再验解码 → 再做对照实验**”的顺序查，不要一上来就改编码参数。

**第 1 步：读流元数据，先确认标签是否存在。** 重点看 `pix_fmt`、`color_range`、`color_space`、`color_transfer`：

```bash
ffprobe -v error -select_streams v:0 \
  -show_entries stream=codec_name,profile,pix_fmt,width,height,color_range,color_space,color_transfer,color_primaries,r_frame_rate \
  -of default=noprint_wrappers=1 input.mp4
```

若输出里出现 `color_range=unknown`、`color_space=unknown`，说明文件没带标签，播放器只能按经验猜——这时“在不同播放器里颜色不同”是预期行为，不是播放器 bug。

**第 2 步：确认能正常解码，排除码流损坏。** 只解码不输出，静默模式看有没有报错：

```bash
ffmpeg -v error -i input.mp4 -f null -
# 无输出 = 解码过程没有报错；若出现 "Invalid NAL unit" 或 "error while decoding MB"，
# 先解决码流/参考帧缺失问题，再谈颜色
```

**第 3 步：自己生成带标签的测试片，验证参数有没有写进文件。** 很多“偏色”其实是转码时标签丢了。下面这段在 FFmpeg 7.1 实测能写全四个字段（先按 BT.709 转换像素，再写属性）：

```bash
ffmpeg -y -f lavfi -i color=c=0x00FF00:s=1280x720:r=30:d=2 \
  -vf "scale=out_color_matrix=bt709:out_range=limited,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709" \
  -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart green709.mp4

ffprobe -v error -show_entries stream=color_range,color_space,color_primaries,color_transfer \
  -of default=nw=1 green709.mp4
```

预期输出：

```text
color_range=tv
color_space=bt709
color_transfer=bt709
color_primaries=bt709
```

如果某一行是 `unknown` 或干脆不出现，说明标签没写进去。注意：“缺标签”有两种原因——只写了输出侧选项却没生效，或根本没做标签；先用 `setparams`/`-x264-params` 试，实在不行检查该版本编码器是否支持写入 VUI。

**第 4 步：做“只差一个变量”的对照实验。** 固定同一段素材，分别用 BT.601/BT.709 或 Limited/Full 导出，比较结果。重点不是“哪个好看”，而是确认差异确实由矩阵/范围造成：

```bash
# 同一帧，分别按“BT.709 + TV”与“BT.601 + TV”解释并转成 PNG
ffmpeg -y -v error -i in.mp4 -frames:v 1 \
  -vf "scale=in_color_matrix=bt709:in_range=tv:out_range=full,format=rgb24" frame_709.png
ffmpeg -y -v error -i in.mp4 -frames:v 1 \
  -vf "scale=in_color_matrix=bt601:in_range=tv:out_range=full,format=rgb24" frame_601.png
# 用 Pillow 取中心像素对比（pip install pillow）
python -c "from PIL import Image; a=Image.open('frame_709.png'); b=Image.open('frame_601.png'); print(a.getpixel((a.width//2,a.height//2)), b.getpixel((b.width//2,b.height//2)))"
```

若两张 PNG 中心像素差异明显，说明素材确实依赖矩阵解释；回到源文件补标签或做转换。

**第 5 步：检查编码器与封装器能力。** 遇到 `Unknown encoder` 或容器不支持某编码时，先查本机能力，再决定换编码还是换容器：

```bash
ffmpeg -hide_banner -encoders | grep -E "264|hevc|av1|aac|opus"
ffmpeg -hide_banner -h muxer=mp4 | head -n 20
ffmpeg -version | head -n 3
```

**监控指标**：转码服务建议记录每个 job 的 `pix_fmt`、`color_range`、`color_space`、输入/输出宽高、编码器与版本；颜色类客诉出现时先按这些维度聚合，能快速判断是某一批素材还是某次参数变更引入的。

### 工程实践建议

- **色彩元数据写全并验证**：生产转码用 `setparams`/`-x264-params`（或经 ffprobe 验证有效的输出选项）写 `colorspace/primaries/trc/range`，把四个字段记进数据库；不要依赖播放器猜。我们实测过“命令里写了 `-color_primaries` 但文件里仍是 `unknown`”，所以验收必须看 ffprobe。
- **区分“转换”与“声明”**：像素值不匹配时先 `scale=in_...:out_...` 转换再打标签；只改标签是给自己埋雷。
- **固定像素格式**：面向网页/移动端分发统一 `-pix_fmt yuv420p`；不要输出 `yuvj420p` 这类废弃的全范围标记格式。
- **宽高与对齐**：入口统一校验偶数宽高，必要时对齐到 16；手写缓冲处理永远按 `linesize`。
- **用测试图做回归**：准备一张纯色 + 灰阶 + 肤色 + 高饱和红绿的“色彩测试片”，每次改转码参数都跑一遍，和基线比对像素/元数据。
- **建立体积预算**：在需求评审阶段就用本章公式估算未压缩体积、目标码率和存储成本；不要让“转码后怎么这么大”成为上线后才发现的问题。
- **保留原始素材与参数版本**：偏色问题往往需要回放对比；同时记录 FFmpeg 版本，版本升级可能改变默认的滤镜/重采样行为。

## 实战小任务

**任务：给转码链路做一次“颜色体检”（约 20 分钟）**

**目标**：生成一个带完整色彩标签的绿幕测试片和一个不带任何色彩标签的“缺标签”版本，写一个 Python 审计脚本读取 ffprobe JSON，检查像素格式、宽高与色彩标签；能自动对缺标签文件给出 WARN，并算出单帧原始大小。

**步骤**：

1. 准备目录与两段测试素材（无外部依赖，只用 lavfi 合成源）：

```bash
mkdir -p ffmpeg-lab && cd ffmpeg-lab
# A. 标签齐全：先按 BT.709 转换像素，再用 setparams 写属性（FFmpeg 7.1 实测四字段齐全）
ffmpeg -y -v error -f lavfi -i color=c=0x00FF00:s=1280x720:r=30:d=2 \
  -vf "scale=out_color_matrix=bt709:out_range=limited,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709" \
  -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart green709.mp4
# B. 不写任何色彩属性：模拟“上游没带标签”
ffmpeg -y -v error -f lavfi -i color=c=0x00FF00:s=1280x720:r=30:d=2 \
  -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart green_untagged.mp4
```

2. 保存审计脚本 `audit_color.py`：

```python
import json
import subprocess
import sys


def probe(path: str) -> dict:
    """调用 ffprobe 读取第一条视频流的元数据，返回 JSON 中的 stream 字典"""
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries",
        "stream=width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,r_frame_rate",
        "-of", "json", path,
    ], text=True)
    return json.loads(out)["streams"][0]


def audit(path: str) -> bool:
    s = probe(path)
    w, h = s["width"], s["height"]
    pix = s.get("pix_fmt", "?")
    # yuv420p / nv12 约 1.5 B/像素；rgb24 为 3 B/像素
    raw_bytes = w * h * (3.0 if pix.startswith("rgb") else 1.5)
    warns = []
    if pix not in ("yuv420p", "nv12"):
        warns.append(f"pix_fmt={pix} 不是常见分发格式")
    if w % 2 or h % 2:
        warns.append(f"odd dimensions {w}x{h}")
    # ffprobe 的 JSON 里，未知色彩字段可能整个键都不存在；统一归一化成 "unknown"
    tags = {k: (s.get(k) or "unknown") for k in
            ("color_range", "color_space", "color_transfer", "color_primaries")}
    for k, v in tags.items():
        if v in ("unknown", "N/A", ""):
            warns.append(f"{k}=unknown")
    print(f"{path}: {w}x{h} {pix} raw_frame={raw_bytes:,.0f} B")
    print("  tags:", tags)
    print("AUDIT:", "PASS" if not warns else "WARN: " + "; ".join(warns))
    return not warns


if __name__ == "__main__":
    results = [audit(p) for p in sys.argv[1:]]
    sys.exit(0 if all(results) else 1)
```

3. 运行并观察退出码：

```bash
python audit_color.py green709.mp4 green_untagged.mp4; echo "exit=$?"
```

**预期输出**（ffprobe 的 JSON 对未知字段可能整个键都不返回，脚本已把缺失统一成 `unknown`；标签齐全的文件必须全部命中）：

```text
green709.mp4: 1280x720 yuv420p raw_frame=1,382,400 B
  tags: {'color_range': 'tv', 'color_space': 'bt709', 'color_transfer': 'bt709', 'color_primaries': 'bt709'}
AUDIT: PASS
green_untagged.mp4: 1280x720 yuv420p raw_frame=1,382,400 B
  tags: {'color_range': 'unknown', 'color_space': 'unknown', 'color_transfer': 'unknown', 'color_primaries': 'unknown'}
AUDIT: WARN: color_range=unknown; color_space=unknown; color_transfer=unknown; color_primaries=unknown
exit=1
```

**验收标准**：

- `green709.mp4` 输出 `AUDIT: PASS`，四个标签分别为 `tv / bt709 / bt709 / bt709`。
- `green_untagged.mp4` 输出 `AUDIT: WARN`，四个字段全部为 `unknown`，脚本退出码为 `1`。
- 单帧原始大小计算正确：`1280 × 720 × 1.5 = 1,382,400 B`。
- 用 `ffprobe` 手工核对标签与脚本输出一致；把 `green709.mp4` 的标签去掉后，脚本能从 PASS 变成 WARN。
- 用同一份 `green709.mp4` 分别按 BT.709 和 BT.601 解码成 PNG 取中心像素，能观察到明显的绿色差异（实测 BT.601 解码约 `(18, 255, 7)`，与前面手算的 `(19, 255, 8)` 同量级）。

**可选扩展**：

- 给脚本加 `--fix` 打印建议的 FFmpeg 命令（给缺标签文件补 `setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709`，或 `-x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709`）。
- 增加宽高为奇数的测试文件（如 `s=1279x721`），观察 libx264 的真实报错，并把 `odd dimensions` 检查提前到编码之前。
- 把本章脚本里的 `rgb_to_yuv_full` 接入审计：用纯绿 `(0,255,0)` 模拟 BT.709 编码、BT.601 解码，断言结果是 `(19,255,8)`。

## 本章小结

- **采样与量化**：`f_s > 2f_max` 避免不可逆混叠；每增加 1 bit 约多 6 dB 动态范围。降采样必须走带低通的重采样器，不能手工丢点。
- **体积账本**：PCM 码率是 `采样率 × 位深 × 声道数`；1080p30 RGB24 约 1.49 Gbps，转 YUV420p 后约 746 Mbps，这是后面所有压缩的前提。
- **YUV 布局**：4:2:0 平均 1.5 B/像素，`yuv420p` 是 Y-U-V 三平面，`nv12` 是 Y + UV 交错；`linesize` 可能大于 `width`，宽高尽量偶数。
- **颜色两大事故源**：BT.601/BT.709 矩阵混用会偏色（纯绿变 `(19,255,8)`）；TV/PC Range 误判会发灰或死黑。先查标签，再决定是转换像素还是补写元数据。
- **容器与编码正交**：容器管轨道、索引和元数据，编码管压缩；`.mp4` 不等于 H.264，改后缀不等于转码，`-c copy` 只换箱子不拆压缩袋。
- **排错入口**：`ffprobe` 看 `pix_fmt/color_range/color_space`，`ffmpeg -v error -i ... -f null -` 验码流，对照实验定位是矩阵还是范围；记不清时回到本章“常见坑与排错命令”。

## 动手练习与思考题

**练习 1（混叠频率计算）**：某工业设备产生频率为 27 kHz 的超声噪声，若用 44.1 kHz 的声卡直接采集且未加模拟抗混叠滤波器，数字频谱中会在哪一个可听频率处出现虚假峰？如果换用 48 kHz 呢？

<details>
<summary>参考答案与解题思路</summary>

用折叠公式 `f_alias = min(f0 % fs, fs - f0 % fs)`：

- 44.1 kHz：`27 % 44.1 = 27`，`min(27, 17.1) = 17.1 kHz`。原本听不见的超声噪声会混叠成 17.1 kHz 的高频尖啸。
- 48 kHz：`min(27, 21) = 21 kHz`，仍处在人耳高频敏感区边缘，只是被推远了 3.9 kHz。

要彻底避免混叠，必须在 ADC 前端加截止频率低于奈奎斯特频率的模拟低通滤波器，或把采样率提高到严格大于 54 kHz（例如 96 kHz）。这个例子说明“采样率够高”不等于“可以省掉抗混叠滤波”。

</details>

**练习 2（存储与内存估算）**：一条 4K（3840×2160）、60 fps、时长 10 秒的裸视频，以及配套的 48 kHz / 24 bit / 6 声道（5.1 环绕）未压缩 PCM 音频，分别计算（a）YUV420p（8 bit）总字节数与码率，（b）`yuv420p10le`（内存中每采样占 2 字节存储 10 bit 有效位）总字节数，（c）音频总字节数。

<details>
<summary>参考答案与解题思路</summary>

总帧数 `N = 60 × 10 = 600` 帧，音频时长 10 秒。

- （a）8 bit YUV420p 每像素 1.5 B：单帧 `3840 × 2160 × 1.5 = 12,441,600 B ≈ 11.87 MiB`；600 帧共 `7,464,960,000 B ≈ 6.95 GiB`。码率 `12,441,600 × 60 × 8 = 5,971,968,000 bps ≈ 5.972 Gbps`。
- （b）`yuv420p10le` 在内存里每个分量用 `uint16_t`（2 B）承载，体积恰好翻倍：单帧 `24,883,200 B ≈ 23.73 MiB`，600 帧 `14,929,920,000 B ≈ 13.90 GiB`。（若在传输码流里按 10 bit 紧打包，码率约为 `5.972 × 10/8 = 7.465 Gbps`。）
- （c）音频 `48000 × (24/8) × 6 × 10 = 8,640,000 B ≈ 8.24 MiB`，与视频相比不到千分之二。这也解释了为什么“省带宽”要先盯视频。

</details>

**练习 3（矩阵反演手算）**：在 Full Range 8 bit BT.601 下，将纯白 `(255,255,255)`、纯红 `(255,0,0)` 转为 YUV；并说明为什么把 RGB `(16,16,16)` 当作 Full Range 解码后，画面最明显的观感变化是什么。

<details>
<summary>参考答案与解题思路</summary>

1. **纯白**：`Y = 0.299×255 + 0.587×255 + 0.114×255 = 255`；`B-Y = 0`、`R-Y = 0`，所以 `U = V = 128`。任意无彩灰阶都满足 `U = V = 128`。
2. **纯红**：`Y = 0.299 × 255 = 76.245 → 76`；`U = 128 + (0 - 76.245) / 1.772 ≈ 128 - 43.03 = 84.97 → 85`；`V = 128 + (255 - 76.245) / 1.402 ≈ 128 + 127.50 = 255.5 → 截断为 255`。
3. **灰阶误判**：TV Range 中 `Y=16` 代表纯黑，若显示端不做 `(Y-16) × 255/219` 的展开，而是直接输出 RGB `(16,16,16)`，暗场会被抬亮成灰；同时白点 235 达不到 255，整幅画面动态范围被压缩，观感就是“蒙了一层雾、对比度下降”。这也说明“黑位发灰”不一定是显示设备问题，先查 `color_range`。

</details>

**练习 4（容器行为分析）**：你把一段正在录制的视频分别写入 `.mp4` 与 `.mkv`，录制到第 5 分钟时直接拔掉电源。重新通电后，哪一个文件更有可能直接播放出前 5 分钟的大部分内容？结合封装结构解释原因，并说明如果想让 MP4 也具备抗断电能力，应该使用什么模式。

<details>
<summary>参考答案与解题思路</summary>

**`.mkv` 更有可能恢复播放**。传统 MP4 依赖收尾阶段集中写入的 `moov` 索引盒（保存每帧偏移、大小、解码时间戳与 SPS/PPS 等参数），录制中断意味着 `moov` 缺失，播放器只看到一堆裸 `mdat` 字节，通常会报 `moov atom not found`。MKV 基于 EBML 簇（Cluster）流式写入，每个簇内部自带时间戳与帧头，断电最多损坏当前正在写入的最后一个未闭合簇，前面已落盘的簇仍可顺序解码。

要让 MP4 也抗断电，应使用 **Fragmented MP4（fMP4）** 模式，例如 `-movflags frag_keyframe+empty_moov+default_base_moof`：把索引分散到每个 GOP 片段头部的 `moof` 盒里，即使尾部没写完也能播放已完成的片段（具体可播放范围取决于播放器对 fMP4 的支持）。代价是文件结构与处理复杂度上升，点播场景仍以普通 MP4 + `faststart` 为主。

</details>
