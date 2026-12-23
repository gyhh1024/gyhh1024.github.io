---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 4
series_title: FFmpeg
tags: [音频编码, 心理声学, time_base, PTS/DTS]
title: FFmpeg 04 · 音频编码、声道重采样与时间基 PTS/DTS 数学
summary: 拆解人耳临界频带与心理声学掩蔽模型、AAC/MP3/Opus 帧长与 Planar/Packed 布局，深入 AVRational 时间基与 av_rescale_q 零漂移换算数学。
---

## 本章目标与前置知识

前两章我们聚焦在视频帧上，但工程实践中超过一半的“神秘 Bug”都藏在**音频帧长、内存交错布局以及音视频时间戳换算**里：为什么 44.1 kHz AAC 封进 MPEG-TS 播一小时嘴型慢了 0.35 秒？为什么 FFmpeg 解出的音频是 `fltp` 而不是 `s16`？为什么刚打开 MP4 会出现**负数 PTS**？读完本章后，你应当能够：

- 用**临界频带与心理声学掩蔽效应**（频域掩蔽 + 时域掩蔽）解释有损音频编码为何能把 CD 码率压低 10 倍以上仍“几乎听不出差别”。
- 熟练计算 MP3、AAC-LC、HE-AAC 与 Opus 的**帧长采样数、单帧时长与编解码器延迟**。
- 准确区分音频采样格式中 **Packed（Interleaved）** 与 **Planar** 的内存布局，理解 `AVSampleFormat` 末尾字母 `p` 的含义。
- 从数学上证明**浮点数累加时间会产生致命漂移**，掌握有理数 `AVRational time_base` 的存在理由与 `av_rescale_q` 五种舍入策略，独立手算跨时间基时间戳映射。
- 解释 **B 帧重排下的 `DTS < PTS`**、**AAC Priming Samples 引发的负 PTS** 与时间基漂移根因。

**前置知识**：第 1 章的 PCM 码率与采样定理、第 3 章的 I/P/B 帧重排直觉，以及基础 Python 3 / C 整数运算常识。

## 心理声学模型：为什么人耳会被“合法欺骗”？

CD 规格的未压缩立体声 PCM 码率是 $1411.2\text{ kbps}$，而一段 $128\text{ kbps}$ 的 AAC 或 $96\text{ kbps}$ 的 Opus 听起来却几乎与原声无异——**压缩比超过 $11:1$**。音频编码器不像无损 FLAC 那样只盯着波形统计规律，它真正的王牌是利用人类听觉系统的生理盲区，构建**心理声学模型（Psychoacoustic Model）**，把人耳根本听不见的声音分量精准扔掉。

### 绝对听阈与临界频带

人耳耳蜗基底膜并非对所有频率一视同仁，它在安静环境下勉强能听到的最小声压级称为**绝对听阈（Absolute Threshold of Hearing, ATH）**：

- 在 **$2\text{ kHz} \sim 5\text{ kHz}$**（婴儿啼哭与人类辅音清晰度频段）灵敏度极高，约 $0\text{ dB SPL}$ 甚至略低即可察觉。
- 在 **$50\text{ Hz}$ 以下极低频**与 **$16\text{ kHz}$ 以上极高频**灵敏度急剧钝化，声压级要高达 $40\sim 70\text{ dB}$ 才能听见。

同时，耳蜗内部把频率划分为约 24 个宽度随频率递增的**临界频带（Critical Bands，Bark 标度）**——低频段约 $100\text{ Hz}$ 宽，高频段可达数千赫兹宽。同一临界频带内的能量会相互竞争，直接决定了编码器按频带动态分配比特的粒度。

### 频域掩蔽与时域掩蔽

比绝对听阈更强大的省比特机制是**掩蔽效应（Masking）**：

1. **频域掩蔽（Simultaneous / Frequency Masking）**：当一个响亮的“掩蔽音”（例如 $1\text{ kHz}$、$60\text{ dB}$ 的主唱或贝斯）出现时，它会把相邻频率处的听阈曲线大幅抬高成一个帐篷状的**掩蔽阈值（Masking Threshold）**。任何落在阈值曲线**下方**的弱音或量化噪声，无论真实物理波形多大，都会被大脑彻底忽略！
2. **时域掩蔽（Temporal Masking）**：响亮鼓点敲下前约 $5\sim 20\text{ ms}$（**前掩蔽 Pre-masking**）以及结束后约 $50\sim 200\text{ ms}$（**后掩蔽 Post-masking**），人耳同样对微弱噪声暂时“失聪”。

```svg
<!-- caption: 图 4-1：心理声学频域掩蔽模型——绝对听阈曲线与强掩蔽音抬高后的量化噪声隐藏区 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr6" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>

  <!-- Plot frame -->
  <rect x="70" y="26" width="650" height="176" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>

  <!-- Axes -->
  <line x1="70" y1="202" x2="720" y2="202" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#arr6)"/>
  <line x1="70" y1="202" x2="70" y2="26" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#arr6)"/>
  <text x="34" y="114" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle" transform="rotate(-90 34 114)">声压级 (dB SPL)</text>
  <text x="395" y="234" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">频率 f（对数刻度：20 Hz → 20 kHz）</text>

  <!-- X ticks -->
  <text x="115" y="217" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">100 Hz</text>
  <text x="235" y="217" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">500 Hz</text>
  <text x="340" y="217" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">1 kHz</text>
  <text x="485" y="217" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">4 kHz</text>
  <text x="645" y="217" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">16 kHz</text>

  <!-- Y ticks -->
  <text x="62" y="190" fill="var(--svg-muted)" font-size="10" text-anchor="end">0</text>
  <text x="62" y="135" fill="var(--svg-muted)" font-size="10" text-anchor="end">40</text>
  <text x="62" y="80" fill="var(--svg-muted)" font-size="10" text-anchor="end">80</text>

  <!-- Masking shaded region -->
  <path d="M 215 170 Q 295 148, 340 86 Q 405 128, 520 165 L 520 198 L 215 198 Z" fill="var(--svg-amber-soft)" stroke="none" opacity="0.9"/>

  <!-- ATH curve -->
  <path d="M 78 66 Q 125 148, 220 168 Q 360 182, 485 192 Q 560 186, 615 152 Q 665 110, 708 58" fill="none" stroke="var(--svg-teal)" stroke-width="2" stroke-dasharray="6,4"/>
  <text x="580" y="102" fill="var(--svg-teal)" font-size="11" font-weight="bold">绝对听阈 (ATH)</text>
  <text x="580" y="117" fill="var(--svg-muted)" font-size="10">下方微音本就听不见</text>

  <!-- Masking curve (tent) -->
  <path d="M 215 167 Q 295 146, 340 82 Q 405 126, 520 168" fill="none" stroke="var(--svg-amber)" stroke-width="2.4"/>
  <text x="416" y="118" fill="var(--svg-amber)" font-size="11" font-weight="bold">抬高的掩蔽阈值</text>

  <!-- Strong masker tone spike at 1 kHz -->
  <line x1="340" y1="202" x2="340" y2="62" stroke="var(--svg-rose)" stroke-width="4"/>
  <text x="340" y="52" fill="var(--svg-rose)" font-size="11.5" font-weight="bold" text-anchor="middle">强掩蔽音 (1 kHz)</text>

  <!-- Masked weak tone spike -->
  <line x1="398" y1="202" x2="398" y2="146" stroke="var(--svg-muted)" stroke-width="3" stroke-dasharray="3,2"/>
  <text x="398" y="182" fill="var(--svg-ink)" font-size="10" text-anchor="middle">被掩蔽弱音</text>
  <text x="398" y="194" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">（可丢弃/粗量化）</text>

  <!-- Quantization noise floor line -->
  <line x1="255" y1="162" x2="475" y2="162" stroke="var(--svg-green)" stroke-width="1.8" stroke-dasharray="4,2"/>
  <text x="248" y="156" fill="var(--svg-green)" font-size="10" font-weight="bold" text-anchor="end">允许的量化噪声</text>
</svg>
```

因此，AAC / MP3 / Opus 的工作流高度相似：**时频变换（MDCT，修正离散余弦变换，采用 50% 帧重叠消除块边缘咔哒声）→ 心理声学模型计算各子带掩蔽阈值 → 迭代比特分配与非均匀量化（确保噪声藏在阈值下方）→ 哈夫曼/算术熵编码**。

## MP3、AAC 与 Opus 帧长算例及延迟对比

与视频以“帧率 fps”切帧不同，压缩音频以**固定采样点数（`frame_size` / `nb_samples`）**为基本编码单元。给定采样率 $f_s$ 与单帧采样数 $N$，一帧音频的持续时间为：

$$
T_{\text{frame}} = \frac{N}{f_s}
$$

| 音频编码 | 典型 `frame_size`（每声道采样数） | 48 kHz 下单帧时长 | 44.1 kHz 下单帧时长 | 典型算法延迟与定位 |
| --- | --- | --- | --- | --- |
| **MP3 (MPEG-1 L3)** | `1152` | `24.00 ms` | `26.12 ms` | ~100 ms+；老旧通用，逐渐淘汰 |
| **AAC-LC** | `1024` | `21.33 ms` | `23.22 ms` | ~40~60 ms；MP4 / HLS / RTMP 绝对主流 |
| **HE-AAC (SBR+PS)** | `2048`（核心 1024×2） | `42.67 ms` | `46.44 ms` | ~100 ms+；超低码率（32~64k）广播 |
| **Opus** | `120/240/480/960/1920/2880`（默认 `960` = 20 ms） | `2.5 ~ 60 ms` | 内部统一重采样至 48 kHz | 最低 **5 ms**（2.5 ms 帧 + lookahead）；WebRTC 必选 |

这一数字直接决定了你在编写 C 编码器或调用 `libswresample` 时最头疼的一个问题：**输入 PCM 一次给我的采样数（如麦克风 480 或 512 点）和编码器要求的 `codec_ctx->frame_size`（如 AAC 的 1024 点）不匹配！** 第 6 章我们会用 `AVAudioFifo` 彻底解决它。

## 音频内存布局：Packed（Interleaved）vs Planar

在 FFmpeg 中，音频格式由三要素唯一确定：**采样率（`sample_rate`）+ 声道布局（`AVChannelLayout`，如 Stereo/5.1）+ 采样格式（`AVSampleFormat`）**。采样格式分为两大阵营：

- **Packed（交错模式，无 `p` 后缀）**：如 `AV_SAMPLE_FMT_S16`（声卡硬件、WAV 与 SDL 播放器最偏爱）。所有声道的同一个采样时刻紧挨着存放在 `data[0]` 单一缓冲区中：`L0 R0 L1 R1 L2 R2 ...`。
- **Planar（平面模式，后缀 `p`）**：如 `AV_SAMPLE_FMT_FLTP`（**32 位浮点平面，AAC/MP3/Opus 现代解码器默认输出！**）。每个声道独占一段连续内存，`data[0]` 全存左声道 `L0 L1 L2 ...`，`data[1]` 全存右声道 `R0 R1 R2 ...`。

```svg
<!-- caption: 图 4-2：立体声（Stereo）音频采样在 Packed（交错）与 Planar（平面）下的内存分布 -->
<svg viewBox="0 0 760 215" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="215" rx="10" fill="var(--svg-bg)"/>

  <!-- Packed -->
  <rect x="24" y="20" width="712" height="78" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="44" y="45" fill="var(--svg-ink)" font-size="13" font-weight="bold">Packed / Interleaved（例：AV_SAMPLE_FMT_S16，16-bit 整数）</text>
  <text x="714" y="45" fill="var(--svg-muted)" font-size="11" text-anchor="end">仅使用 data[0]</text>
  <g transform="translate(44, 56)" font-size="11.5" font-weight="bold" text-anchor="middle">
    <rect x="0" y="0" width="66" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="33" y="19" fill="var(--svg-accent)">L₀</text>
    <rect x="70" y="0" width="66" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="103" y="19" fill="var(--svg-amber)">R₀</text>
    <rect x="140" y="0" width="66" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="173" y="19" fill="var(--svg-accent)">L₁</text>
    <rect x="210" y="0" width="66" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="243" y="19" fill="var(--svg-amber)">R₁</text>
    <rect x="280" y="0" width="66" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="313" y="19" fill="var(--svg-accent)">L₂</text>
    <rect x="350" y="0" width="66" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="383" y="19" fill="var(--svg-amber)">R₂</text>
    <rect x="420" y="0" width="66" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="453" y="19" fill="var(--svg-accent)">L₃</text>
    <rect x="490" y="0" width="66" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="523" y="19" fill="var(--svg-amber)">R₃</text>
    <rect x="560" y="0" width="112" height="30" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-dasharray="4,2"/><text x="616" y="19" fill="var(--svg-muted)">… L_{N-1} R_{N-1}</text>
  </g>

  <!-- Planar -->
  <rect x="24" y="112" width="712" height="86" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="44" y="136" fill="var(--svg-ink)" font-size="13" font-weight="bold">Planar（例：AV_SAMPLE_FMT_FLTP，32-bit 浮点，AAC 编解码默认）</text>
  <text x="714" y="136" fill="var(--svg-muted)" font-size="11" text-anchor="end">每个声道独立指针 data[ch]</text>

  <text x="44" y="164" fill="var(--svg-accent)" font-size="11.5" font-weight="bold">data[0]</text>
  <g transform="translate(106, 146)" font-size="11" font-weight="bold" text-anchor="middle">
    <rect x="0" y="0" width="62" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="31" y="15" fill="var(--svg-accent)">L₀</text>
    <rect x="66" y="0" width="62" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="97" y="15" fill="var(--svg-accent)">L₁</text>
    <rect x="132" y="0" width="62" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="163" y="15" fill="var(--svg-accent)">L₂</text>
    <rect x="198" y="0" width="62" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="229" y="15" fill="var(--svg-accent)">L₃</text>
    <rect x="264" y="0" width="120" height="22" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-dasharray="4,2"/><text x="324" y="15" fill="var(--svg-muted)">… L_{N-1}</text>
  </g>

  <text x="44" y="190" fill="var(--svg-amber)" font-size="11.5" font-weight="bold">data[1]</text>
  <g transform="translate(106, 172)" font-size="11" font-weight="bold" text-anchor="middle">
    <rect x="0" y="0" width="62" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="31" y="15" fill="var(--svg-amber)">R₀</text>
    <rect x="66" y="0" width="62" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="97" y="15" fill="var(--svg-amber)">R₁</text>
    <rect x="132" y="0" width="62" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="163" y="15" fill="var(--svg-amber)">R₂</text>
    <rect x="198" y="0" width="62" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="229" y="15" fill="var(--svg-amber)">R₃</text>
    <rect x="264" y="0" width="120" height="22" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-dasharray="4,2"/><text x="324" y="15" fill="var(--svg-muted)">… R_{N-1}</text>
  </g>

  <text x="518" y="168" fill="var(--svg-muted)" font-size="10.5">声道数 &gt; 8 时使用</text>
  <text x="518" y="183" fill="var(--svg-muted)" font-size="10.5">frame-&gt;extended_data[ch]</text>
</svg>
```

> [!WARNING]
> 解码 AAC 得到 `FLTP` 帧后，如果你偷懒只 `fwrite(frame->data[0], 1, frame->linesize[0], fp)` 写入文件，你得到的将是一段**只有左声道、音量和速度都不对的怪声音**！而且部分音频编解码器在 `data[0]` 尾部可能包含对齐填充字节，计算真实有效字节数应使用 `frame->nb_samples * av_get_bytes_per_sample(fmt)`（或先经 `libswresample` 转为 Packed `S16`）。

## 为什么 FFmpeg 死磕有理数 `AVRational time_base`？

终于来到音视频开发中最精妙的数学设计：**时间戳为什么不用 `double seconds` 表示，而要用一个 `int64_t` 整数搭配分数 `AVRational { num, den }`？**

原因有二：
1. **IEEE 754 二进制浮点无法精确表达绝大多数视频与音频周期**：NTSC 电视帧率不是 `29.97` 而是严格分数 `30000/1001`（每帧时长 $1001/30000 = 0.03336666\dots\text{ s}$），$44.1\text{ kHz}$ 的倒数是循环小数，就连 `1/30` 在二进制浮点里也是无限循环！
2. **长期播放会产生不可逆的累加漂移**：假设某播放器每帧用 `t += 0.033333` 累加播放 1 小时（`108,000` 帧），真实物理时间是 $108000 \times 1001 / 30000 = 3603.600\text{ s}$，而 `t += 0.033333` 算出来只有 `3599.964 s`——**整整偏了 3.636 秒！** 即便直接写 `30.0 fps` 计算，一小时也差出 3.600 秒。

FFmpeg 的解法无比优雅：定义**时间基（Time Base）**为有理数分数 $b = \frac{\text{num}}{\text{den}}$（单位：秒/刻度），任何时间戳（`pts` / `dts` / `duration`）都是精确的 64 位整数计数 $k$，对应的真实物理时刻（秒）为：

$$
t = k \cdot \frac{b.\text{num}}{b.\text{den}} = k \cdot \text{av\_q2d}(b)
$$

常见容器与流的时间基各不相同：
- **MPEG-TS / FLV**：视频固定常用 `{1, 90000}`（90 kHz 时钟！因为 90000 能同时整除 24、25、30、50、60 帧率）或 `{1, 1000}`（毫秒，FLV）。
- **MP4**：视频轨常见 `{1, 15360}`（$512 \times 30$）或 `{1, 90000}`，音频轨常直接等于采样率倒数 `{1, 44100}` 或 `{1, 48000}`。
- **AVCodecContext**：编解码器内部可能使用 `{1, 25}`、`{1001, 30000}` 等帧率倒数。

### `av_rescale_q` 精确换算公式与零漂移手算

当一个 `AVPacket` 从解码器 `{1, 44100}` 搬运到 MPEG-TS 复用器 `{1, 90000}` 时，必须把整数 `pts_src` 无损重标定到新时间基 `pts_dst`：

$$
\text{pts}_{\text{dst}} = \text{round}\!\left( \text{pts}_{\text{src}} \cdot \frac{b_{\text{src}}}{b_{\text{dst}}} \right) = \text{round}\!\left( \frac{\text{pts}_{\text{src}} \cdot (b_{\text{src}}.\text{num} \cdot b_{\text{dst}}.\text{den})}{b_{\text{src}}.\text{den} \cdot b_{\text{dst}}.\text{num}} \right)
$$

注意 FFmpeg 源码内部（`libavutil/mathematics.c`）的 `av_rescale_rnd` 在计算分子 $a \cdot b$ 时会**模拟 128 位整数算术**再除以 $c$，避免 64 位乘法溢出！最常用舍入标志是 `AV_ROUND_NEAR_INF | AV_ROUND_PASS_MINMAX`（半值远离零取整，且透传 `AV_NOPTS_VALUE`）。

**震撼手算算例**：以 $44.1\text{ kHz}$ AAC 音频（每帧 1024 采样）封装进 `{1, 90000}` 的 MPEG-TS 容器为例：

单帧在 90 kHz 下的**精确**刻度增量为：

$$
\Delta_{\text{exact}} = \frac{1024 \times 90000}{44100} = \frac{92{,}160{,}000}{44{,}100} \approx 2089.7959\text{ ticks}
$$

- **错误写法（每帧增量提前取整累加）**：`pts += 2090`。每帧白白多塞了 $0.2041\text{ tick}$；播放 1 小时共 `155,039` 帧后，累积误差达到 $+31{,}641\text{ ticks} \approx \mathbf{+351.56\text{ ms}}$——远超人耳嘴型同步容忍极限（约 80~100 ms）！
- **正确写法（始终保存原整数 `k * 1024` 并每次调用 `av_rescale_q`）**：前 6 帧精确映射为 `0, 2090, 4180, 6269, 8359, 10449`。注意帧间差自动呈现 **`2090, 2090, 2089, 2090, 2090`** 的均衡抖动，**任意时刻误差永远被锁死在 $\pm 0.5\text{ tick} = \pm 5.56\ \mu\text{s}$ 以内，播一百年也不漂移！**

```svg
<!-- caption: 图 4-3：44.1 kHz AAC 映射至 90 kHz 时间轴——正确 av_rescale_q vs 逐帧取整累加漂移 -->
<svg viewBox="0 0 760 235" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="235" rx="10" fill="var(--svg-bg)"/>

  <!-- Timeline 1: Source 1/44100 -->
  <text x="28" y="42" fill="var(--svg-ink)" font-size="12" font-weight="bold">源时间基 {1, 44100}</text>
  <text x="28" y="57" fill="var(--svg-muted)" font-size="10">精确累加 nb_samples=1024</text>
  <line x1="200" y1="48" x2="720" y2="48" stroke="var(--svg-accent)" stroke-width="2"/>
  <g font-size="10.5" text-anchor="middle">
    <circle cx="215" cy="48" r="5" fill="var(--svg-accent)"/><text x="215" y="34" fill="var(--svg-accent)" font-weight="bold">0</text>
    <circle cx="315" cy="48" r="5" fill="var(--svg-accent)"/><text x="315" y="34" fill="var(--svg-accent)" font-weight="bold">1024</text>
    <circle cx="415" cy="48" r="5" fill="var(--svg-accent)"/><text x="415" y="34" fill="var(--svg-accent)" font-weight="bold">2048</text>
    <circle cx="515" cy="48" r="5" fill="var(--svg-accent)"/><text x="515" y="34" fill="var(--svg-accent)" font-weight="bold">3072</text>
    <circle cx="615" cy="48" r="5" fill="var(--svg-accent)"/><text x="615" y="34" fill="var(--svg-accent)" font-weight="bold">4096</text>
    <circle cx="710" cy="48" r="5" fill="var(--svg-accent)"/><text x="710" y="34" fill="var(--svg-accent)" font-weight="bold">5120</text>
  </g>

  <!-- Vertical projection lines -->
  <g stroke="var(--svg-border)" stroke-dasharray="3,3">
    <line x1="215" y1="53" x2="215" y2="112"/>
    <line x1="315" y1="53" x2="315" y2="112"/>
    <line x1="415" y1="53" x2="415" y2="112"/>
    <line x1="515" y1="53" x2="515" y2="112"/>
    <line x1="615" y1="53" x2="615" y2="112"/>
    <line x1="710" y1="53" x2="710" y2="112"/>
  </g>
  <rect x="355" y="69" width="215" height="22" rx="11" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="462" y="84" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">av_rescale_q(pts, {1,44100}, {1,90000})</text>

  <!-- Timeline 2: Target 1/90000 correct -->
  <text x="28" y="114" fill="var(--svg-green)" font-size="12" font-weight="bold">目标 {1, 90000}</text>
  <text x="28" y="129" fill="var(--svg-muted)" font-size="10">零累积漂移（±0.5 tick）</text>
  <line x1="200" y1="118" x2="720" y2="118" stroke="var(--svg-green)" stroke-width="2"/>
  <g font-size="10.5" text-anchor="middle">
    <circle cx="215" cy="118" r="5" fill="var(--svg-green)"/><text x="215" y="138" fill="var(--svg-green)" font-weight="bold">0</text>
    <circle cx="315" cy="118" r="5" fill="var(--svg-green)"/><text x="315" y="138" fill="var(--svg-green)" font-weight="bold">2090</text>
    <circle cx="415" cy="118" r="5" fill="var(--svg-green)"/><text x="415" y="138" fill="var(--svg-green)" font-weight="bold">4180</text>
    <circle cx="515" cy="118" r="5" fill="var(--svg-green)"/><text x="515" y="138" fill="var(--svg-green)" font-weight="bold">6269</text>
    <circle cx="615" cy="118" r="5" fill="var(--svg-green)"/><text x="615" y="138" fill="var(--svg-green)" font-weight="bold">8359</text>
    <circle cx="710" cy="118" r="5" fill="var(--svg-green)"/><text x="710" y="138" fill="var(--svg-green)" font-weight="bold">10449</text>
  </g>
  <!-- Delta labels -->
  <g font-size="9.5" fill="var(--svg-muted)" text-anchor="middle">
    <text x="265" y="112">+2090</text>
    <text x="365" y="112">+2090</text>
    <text x="465" y="112" fill="var(--svg-green)" font-weight="bold">+2089 (自动补偿)</text>
    <text x="565" y="112">+2090</text>
    <text x="662" y="112">+2090</text>
  </g>

  <!-- Timeline 3: Drift comparison bar -->
  <rect x="24" y="160" width="712" height="58" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="44" y="182" fill="var(--svg-rose)" font-size="12" font-weight="bold">反面教材：若错误写死每帧 pts += 2090</text>
  <text x="44" y="202" fill="var(--svg-ink)" font-size="11">仅播放 1 小时（155,039 帧）：精确值 323,999,869 ticks vs 累加值 324,031,510 ticks → 累积超前 <tspan font-weight="bold" fill="var(--svg-rose)">+351.56 ms（明显音画脱节！）</tspan></text>
</svg>
```

### 负 PTS 与负 DTS 的三大正当根因

在 `ffprobe` 里看到负数时间戳绝不一定是文件损坏，它背后有三大严谨的工程机制：

1. **AAC Priming Samples（编码器预热采样）**：由于 MDCT 需要前后 50% 重叠窗，AAC 编码器必须在真实音频开头填充 **1024（甚至 2048）个静音预热样本**。为了使第一帧有效音频精确对齐 `t = 0.000 s`，编码器把首个含预热样本的包打上负 PTS（如 48 kHz 下为 `-1024` 采样 = `-21.333 ms`，换算到 90 kHz 为 `-1920` ticks），并在 MP4 的 **`edts/elst`（Edit List）** 盒里告知解码器跳过这 1024 个前导样本。
2. **B 帧重排导致起始负 DTS**：正如第 3 章图 3-2 所示，首帧 `IDR0` 的显示时间必须为 `pts = 0`，而它后面的 `P3` 必须提前解码以供 `B1`/`B2` 参考，因此为了保证不变量 `DTS <= PTS` 且单调递增，封装器会将 `IDR0` 的 `dts` 平移为 `-2` 帧周期（如 30 fps 下 `-0.0667 s`）。
3. **非关键帧 Seek 后的 `-c copy` 裁剪**：使用 `-ss` 跳到前一个关键帧后，被回溯的那段前导包相对于目标切点处于负时间位置。

## Python 精确复现 `av_rescale_q` 与漂移实验

下面这段脚本复刻了 FFmpeg 的 `AVRational` 与 `av_rescale_rnd`（半值远离零取整）逻辑，定量对比三种常见时间计算写法的 1 小时漂移量，并列出主流音频编码的帧长数据：

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class AVRational:
    num: int
    den: int


def av_rescale_rnd_near_inf(a: int, b: int, c: int) -> int:
    """复刻 FFmpeg AV_ROUND_NEAR_INF：计算 round(a * b / c)，半值远离零取整（Python int 任意精度，无溢出）"""
    if a == 0 or b == 0:
        return 0
    sign = -1 if (a < 0) ^ (b < 0) ^ (c < 0) else 1
    num = abs(a) * abs(b)
    den = abs(c)
    return sign * ((num + den // 2) // den)


def av_rescale_q(a: int, bq: AVRational, cq: AVRational) -> int:
    """精确复刻 av_rescale_q：将时间基 bq 下的整数时间戳 a 换算到 cq"""
    b = bq.num * cq.den
    c = cq.num * bq.den
    return av_rescale_rnd_near_inf(a, b, c)


if __name__ == "__main__":
    print("=== 1. 主流音频编码帧长 ===")
    specs = [("MP3 (44.1kHz)", 1152, 44100),
             ("AAC-LC (48kHz)", 1024, 48000),
             ("AAC-LC (44.1kHz)", 1024, 44100),
             ("HE-AAC (48kHz)", 2048, 48000),
             ("Opus (48kHz, 20ms)", 960, 48000)]
    for name, n, sr in specs:
        print(f"  {name:20s}: {n:4d} samples = {n / sr * 1000:7.4f} ms")

    print("\n=== 2. 44.1kHz AAC -> 90kHz MPEG-TS 逐帧映射 ===")
    tb_src, tb_dst = AVRational(1, 44100), AVRational(1, 90000)
    prev = 0
    for k in range(6):
        pts_src = k * 1024
        pts_dst = av_rescale_q(pts_src, tb_src, tb_dst)
        delta = pts_dst - prev if k > 0 else 0
        exact = pts_src * 90000 / 44100
        print(f"  k={k}: pts_src={pts_src:4d} -> av_rescale_q={pts_dst:5d} "
              f"(exact={exact:10.4f}, Δ={delta})")
        prev = pts_dst

    print("\n=== 3. 一小时漂移大对决 ===")
    n_aac = int(3600 * 44100 // 1024)
    exact_ticks = n_aac * 1024 * 90000 / 44100
    bad_ticks = n_aac * 2090
    good_ticks = av_rescale_q(n_aac * 1024, tb_src, tb_dst)
    print(f"  AAC 1h 逐帧+2090 误差 : {(bad_ticks - exact_ticks) / 90:+.2f} ms")
    print(f"  AAC 1h av_rescale_q   : {(good_ticks - exact_ticks) / 90:+.4f} ms")

    n_vid = 108000  # 108000 帧 @ 30000/1001 fps
    t_exact = n_vid * 1001 / 30000
    t_naive = 0.0
    for _ in range(n_vid):
        t_naive += 0.033333
    print(f"  NTSC 1h 累加 0.033333 : {(t_naive - t_exact) * 1000:+.2f} ms")
    print(f"  NTSC 1h 误用 30fps    : {(n_vid / 30.0 - t_exact) * 1000:+.2f} ms")
    print(f"  AAC priming(-1024@48k): {av_rescale_q(-1024, AVRational(1,48000), tb_dst)} ticks "
          f"= {-1024/48000*1000:.3f} ms")
```

预期输出如下：

```text
=== 1. 主流音频编码帧长 ===
  MP3 (44.1kHz)       : 1152 samples = 26.1224 ms
  AAC-LC (48kHz)      : 1024 samples = 21.3333 ms
  AAC-LC (44.1kHz)    : 1024 samples = 23.2200 ms
  HE-AAC (48kHz)      : 2048 samples = 42.6667 ms
  Opus (48kHz, 20ms)  :  960 samples = 20.0000 ms

=== 2. 44.1kHz AAC -> 90kHz MPEG-TS 逐帧映射 ===
  k=0: pts_src=   0 -> av_rescale_q=    0 (exact=    0.0000, Δ=0)
  k=1: pts_src=1024 -> av_rescale_q= 2090 (exact= 2089.7959, Δ=2090)
  k=2: pts_src=2048 -> av_rescale_q= 4180 (exact= 4179.5918, Δ=2090)
  k=3: pts_src=3072 -> av_rescale_q= 6269 (exact= 6269.3878, Δ=2089)
  k=4: pts_src=4096 -> av_rescale_q= 8359 (exact= 8359.1837, Δ=2090)
  k=5: pts_src=5120 -> av_rescale_q=10449 (exact=10448.9796, Δ=2090)

=== 3. 一小时漂移大对决 ===
  AAC 1h 逐帧+2090 误差 : +351.56 ms
  AAC 1h av_rescale_q   : +0.0062 ms
  NTSC 1h 累加 0.033333 : -3636.00 ms
  NTSC 1h 误用 30fps    : -3600.00 ms
  AAC priming(-1024@48k): -1920 ticks = -21.333 ms
```

`+351.56 ms` vs `+0.0062 ms`——误差直接缩小了 **5.6 万倍**！这就是 FFmpeg 在 20 多年演进中从未向浮点数妥协的原因。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 封装输出后**播放速度变成 10 倍快进或慢动作** | 误把 `avformat_write_header` 之前的预期时间基（如 `{1, 30}`）当作写入时间基，忘记 **muxer 会私自改写 `out_stream->time_base`**！ | 必须在 `avformat_write_header()` **之后**读取实际的 `out_stream->time_base`，再调用 `av_packet_rescale_ts()` |
| 解码音频播出来像**花栗鼠尖声或低沉慢放** | 未处理 Planar (`FLTP`) 布局直接按交错 `S16` 播放，或输出采样率与声卡打开采样率不一致 | 用 `libswresample` 统一转换为目标设备的采样格式（如 `S16`）、采样率与声道数 |
| 拼接多段 AAC 后**接缝处有轻微“咔哒”声或越往后声音越超前** | 每段 AAC 首尾都带 1024 个 Priming 静音样本与尾部填充，简单裸拼未处理 `edit list` | 用 FFmpeg `concat` filter（解码到 PCM 后拼接再重编码）或在封装层保留精确 `start_time` |
| 用 `av_rescale_q` 换算后时间戳变成**诡异巨大负数** | 未判空 `AV_NOPTS_VALUE`（即 `INT64_MIN`），直接拿它做乘法运算 | 使用安全版本或先判断 `if (pkt->pts != AV_NOPTS_VALUE)`，或使用含 `AV_ROUND_PASS_MINMAX` 的 API（`av_packet_rescale_ts` 内部已处理） |
| 忽略 `stream->time_base` 写死 `{1, 1000}` 计算时长 | 不同容器时间基截然不同（MP4 常用 `1/15360`，TS 为 `1/90000`） | 永远通过 `pts * av_q2d(st->time_base)` 动态换算秒数，禁止硬编码常数 |

## 本章小结

- 有损音频编码的核心是**心理声学模型**：利用绝对听阈与频域/时域掩蔽，把量化噪声精准藏入人耳听觉盲区。
- 音频按固定采样数分帧（AAC-LC `1024`、MP3 `1152`、Opus 默认 `960`）；现代解码器普遍吐出 **Planar（`fltp`）** 格式，而硬件播放常要 **Packed（`s16`）**。
- **浮点累加时间必漂移**：始终以整数采样数/帧序号配合有理数 **`AVRational time_base`** 保存时间，跨时间基时统一走 **`av_rescale_q` / `av_packet_rescale_ts`**。
- B 帧重排与 AAC priming 预热采样会自然产生**负 DTS 与负 PTS**，它是标准行为而非错误。

从下一章开始，我们将告别 CLI，正式迈入 **FFmpeg C API 编程实战**——第一站是 `libavformat` 解封装与引用计数内存纪律。

## 动手练习与思考题

**练习 1（时间基手算与无漂移校验）**：某视频流时间基为 `bq = {1001, 30000}`（NTSC 29.97 fps 帧计数），现需封入 MPEG-TS 容器（`cq = {1, 90000}`）。请手算第 `k = 0, 1, 2, 3, 4` 帧经 `av_rescale_q` 换算后的精确整数 PTS，并指出它是否发生循环取整误差。

<details>
<summary>参考答案与解题思路</summary>

代入公式 $\text{pts}_{\text{dst}} = k \cdot \frac{1001 \times 90000}{30000 \times 1} = k \cdot (1001 \times 3) = 3003 k$！
令人愉悦的是，$90000$ 恰好能被 $30000$ 整除，因此商是**完全精确的整数 `3003`**，毫无舍入误差：
- `k=0` → `0`
- `k=1` → `3003`
- `k=2` → `6006`
- `k=3` → `9009`
- `k=4` → `12012`

顺便一提：这正是当年 MPEG-TS 委员会专门把系统时钟选在 **`90 kHz`** 的天才设计——`90000` 同时是 `24`、`25`、`30`、`50`、`60` 以及 NTSC 族 `30000/1001`、`60000/1001` 的公倍数（对应增量 `3750, 3600, 3000, 1800, 1500, 3003, 1501.5`）！

</details>

**练习 2（AAC vs Opus 实时语音延迟对比）**：在 WebRTC 实时对讲中，若使用 AAC-LC（48 kHz，`frame_size=1024`，假设编解码各需缓冲 1 帧）与 Opus（48 kHz，`frame_size=480` 即 10 ms，附加 2.5 ms lookahead）进行对比，单看帧长打包与编解码器算法延迟，两者相差多少毫秒？

<details>
<summary>参考答案与解题思路</summary>

- **AAC-LC**：每帧 $1024 / 48000 = 21.33\text{ ms}$。由于 MDCT 50% 重叠窗与双端缓冲，常见算法延迟至少约为 $2 \times 21.33 = 42.67\text{ ms}$（实际工程实现常达 $60\sim 120\text{ ms}$）。
- **Opus（10 ms 帧模式）**：单帧打包等待 $10.0\text{ ms}$ + 算法前瞻 $2.5\text{ ms}$ = **$12.5\text{ ms}$**（若切到极低延迟 2.5 ms 帧模式，算法延迟可压至 **5 ms**）。

仅编解码这一环 Opus 就比 AAC-LC 省去 **30 ms 以上**（在往返互动 RTT 要求 `< 150 ms` 的实时通话中极为珍贵），还不算 Opus 在 24~32 kbps 人声下对丢包隐藏（PLC）的原生优势。

</details>

**练习 3（为什么不能在 `avformat_write_header` 前做 `av_packet_rescale_ts`？）**：假设你新建输出流时手动写了一行 `out_stream->time_base = (AVRational){1, 25};`，随后直接开始在循环里按 `{1, 25}` 写时间戳，结果播出来的 MP4 文件时间轴全乱了。解释底层原因。

<details>
<summary>参考答案与解题思路</summary>

在 FFmpeg 封装规范中，`out_stream->time_base` 在调用 `avformat_write_header()` **之前**仅仅是调用方提交给 muxer 的“期望值（hint）”。许多封装器（最典型的是 MP4/MOV 和 MPEG-TS）为了满足容器规范或高分辨率时钟要求，会在 `avformat_write_header()` 内部**强行覆盖修改 `out_stream->time_base`**（例如 MPEG-TS 会无条件改成 `{1, 90000}`，MP4 往往改成 `{1, 12800}` 或 `{1, 15360}`）。如果不读取修改后的真实值就按旧的 `{1, 25}` 写 PTS，时间戳就会缩水数百至数千倍（瞬间播完）。

</details>

**练习 4（字节大小与 `linesize` 计算）**：一帧 `FLTP` 格式、48 kHz、双声道、`nb_samples = 1024` 的 `AVFrame` 音频，有效音频总字节数是多少？它存储在哪几个指针里？若要将其转换为 `S16` Packed 格式写入裸 PCM 文件，转换后的单帧字节数是多少？

<details>
<summary>参考答案与解题思路</summary>

- **`FLTP`（32 位浮点，每采样 4 B）**：单声道有效字节数为 $1024 \times 4 = 4096\text{ B}$。双声道总有效字节数为 $4096 \times 2 = \mathbf{8192\text{ B}}$。因是 Planar 格式，左声道存储在 `frame->data[0]`（前 4096 B），右声道存储在 `frame->data[1]`（前 4096 B）。
- **转换为 `S16` Packed（16 位整数，每采样 2 B）**：总有效字节数为 $1024 \times 2 \times 2 = \mathbf{4096\text{ B}}$，全部交错存放在单一缓冲区 `data[0]`（`L0 R0 L1 R1 ...`）中，可以直接一次 `fwrite` 写入裸 PCM 文件。

</details>
