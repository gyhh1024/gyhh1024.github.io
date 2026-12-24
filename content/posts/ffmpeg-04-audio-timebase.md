---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 4
series_title: FFmpeg
tags: [音频编码, 心理声学, time_base, PTS/DTS]
title: FFmpeg 04 · 音频编码、声道重采样与时间基 PTS/DTS 数学
summary: 从听感讲清 AAC/Opus 帧长与音频内存布局，再把有理数时间基换算写成可运行脚本：手算 44.1k 到 90k 映射、定位负 PTS 与音画漂移，附排错清单和面试题。
---

## 本章目标与前置知识

前三章我们聚焦在视频帧上，但工程实践中超过一半的“神秘 Bug”都藏在**音频帧长、内存交错布局以及音视频时间戳换算**里：为什么 44.1 kHz AAC 封进 MPEG-TS 播一小时嘴型慢了 0.35 秒？为什么 FFmpeg 解出的音频是 `fltp` 而不是 `s16`？为什么刚打开 MP4 会出现**负数 PTS**？这些问题不解决，播放器写得再漂亮，用户只会说“音画不同步”。

这一章同样按程序员的用法来组织：先建立听感与编码参数的直觉，再记住帧长、布局和时间基三条硬规则，最后用 Python 复现 `av_rescale_q`，把“为什么不会漂”算给你看。读完后，你应当能够：

1. **能解释**绝对听阈、临界频带与频域/时域掩蔽，说明 AAC/MP3/Opus 为什么能在 128 kbps 左右仍“听不出明显差别”，以及为什么这类编码有固件延迟（priming）。
2. **能算清** MP3、AAC-LC、HE-AAC、Opus 的帧长、单帧时长与典型编解码延迟，并据此为直播/点播选择编码。
3. **能分辨** Packed（交错）与 Planar（平面）布局，写对 `data[]`、`extended_data[]`、`nb_samples` 的遍历与拷贝，不再只拷左声道。
4. **能掌握**有理数 `AVRational time_base` 与 `av_rescale_q`/`av_packet_rescale_ts`，手算 44.1 kHz→90 kHz 映射，解释为什么整数换算不漂移、浮点累加会漂移。
5. **能排查**负 PTS/DTS、音画不同步、花栗鼠/低沉、时间轴快进、结尾咔哒、长时间漂移，用 `ffprobe` 和 `-debug_ts` 定位。
6. **面试能答**为什么不用 `double` 存时间戳、AAC priming 是什么、为什么 `avformat_write_header` 之后时间基会变、Planar 怎么拷贝、Opus 为什么适合 WebRTC。

**前置知识**：第 1 章的 PCM 码率与采样定理、第 3 章的 I/P/B 帧重排直觉，以及基础 Python 3 / C 整数运算常识。数学推导在折叠块里，正文保留手算数字、可运行脚本与排错命令。

---

## 程序员视角：这章用在哪

只要你的产品涉及声音，这章就会找上门：短视频的配乐与口播、直播的连麦、视频会议的实时语音、播客转码、监控回放、语音助手、剪辑软件的波形与导出、播放器的音画同步。用户感知到的“音画不同步”“声音变尖/变慢”“结尾咔哒一声”“播久了口型越来越对不上”，绝大多数不是“音频编码没学好”，而是帧长、布局、时间基和 priming 这四件事在某个环节没有对齐。更麻烦的是，这些问题常常被误判成视频问题：画面明明正常，唇形却慢慢错位，最后查出来是音频 PTS 在浮点累加里漂了 350 ms。

数学在这章的角色是**时间轴工程**：为什么用整数加有理数而不是 `double` 存时间戳；为什么 `av_rescale_q` 每次换算只产生不到半个 tick 的误差，而“每帧加一个取整后的步长”会把误差线性累积；为什么 44.1 kHz 和 48 kHz 之间转换不能简单丢点；为什么 AAC 的第一包会带负 PTS。理解这些，你才能判断“这是编码器正常延迟”还是“我自己的换算写错了”，而不是看到负数就急着修文件。

常见技术栈包括：FFmpeg 的 `libavutil`/`libavformat`/`libswresample`、`AVAudioFifo`、AAC/Opus 编解码器、WebRTC、AudioToolbox/AAudio、Web Audio、soxr。哪些可以先跳过？Bark 标度的精确公式、MDCT 的完整推导、心理声学模型的参数调优、Opus 内部算法；第一遍先掌握**帧长与延迟、Packed/Planar、`time_base` 与 `av_rescale_q`、负 PTS 的三种根因、`ffprobe` 排错**。等你要自己实现编码器或调音质时，再回头看折叠推导。

- **播放器/剪辑器**：音画同步时钟、Seek 后首个音频包、PTS/DTS 重排、长时播放漂移。
- **直播/会议**：Opus 低延迟、AAC 兼容性、帧长与打包延迟、抖动缓冲。
- **后端转码**：AAC 帧长与 `AVAudioFifo`、重采样、MP4/TS 时间基、封面与时长校验。
- **嵌入式/移动端**：`fltp` 与 `s16` 转换、硬解/硬编采样格式、声道布局。
- **面试关联**：`AVRational`、`av_rescale_q` 舍入、负 PTS 根因、AAC priming、Opus 低延迟、Planar 拷贝。

---

## 心理声学模型：为什么人耳会被“合法欺骗”？

CD 规格的未压缩立体声 PCM 码率是 1411.2 kbps，而一段 128 kbps 的 AAC 或 96 kbps 的 Opus 听起来却几乎与原声无异——**压缩比超过 11:1**。音频编码器不像无损 FLAC 那样只盯着波形统计规律，它真正的王牌是利用人类听觉系统的生理盲区，构建**心理声学模型（Psychoacoustic Model）**，把人耳根本听不见的声音分量精准扔掉。

### 绝对听阈与临界频带

人耳耳蜗基底膜并非对所有频率一视同仁，它在安静环境下勉强能听到的最小声压级称为**绝对听阈（Absolute Threshold of Hearing, ATH）**：

- 在 **2 kHz ~ 5 kHz**（婴儿啼哭与人类辅音清晰度频段）灵敏度极高，约 0 dB SPL 甚至略低即可察觉。
- 在 **50 Hz 以下极低频**与 **16 kHz 以上极高频**灵敏度急剧钝化，声压级要高达 40~70 dB 才能听见。

同时，耳蜗内部把频率划分为约 24 个宽度随频率递增的**临界频带（Critical Bands，Bark 标度）**——低频段约 100 Hz 宽，高频段可达数千赫兹宽。同一临界频带内的能量会相互竞争，这直接决定了编码器按频带动态分配比特的粒度。

### 频域掩蔽与时域掩蔽

比绝对听阈更强大的省比特机制是**掩蔽效应（Masking）**：

1. **频域掩蔽（Simultaneous / Frequency Masking）**：当一个响亮的“掩蔽音”（例如 1 kHz、60 dB 的主唱或贝斯）出现时，它会把相邻频率处的听阈曲线大幅抬高成一个帐篷状的**掩蔽阈值（Masking Threshold）**。任何落在阈值曲线**下方**的弱音或量化噪声，无论真实物理波形多大，都会被大脑忽略。
2. **时域掩蔽（Temporal Masking）**：响亮鼓点敲下前约 5~20 ms（**前掩蔽 Pre-masking**）以及结束后约 50~200 ms（**后掩蔽 Post-masking**），人耳同样对微弱噪声暂时“失聪”。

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

<details>
<summary>数学推导（可选看）：掩蔽阈值、SMR 与“噪声藏在阈值下”</summary>

**从听阈到掩蔽阈值。** 绝对听阈记作 `ATH(f)`；一个或多个强音（掩蔽音）会在频率轴上抬高听阈，形成掩蔽阈值 `T(f)`。对编码器而言，目标是让每个频带内的量化噪声 `N(f)` 满足：

$$
N(f) < T(f)
$$

只要满足这个不等式，噪声在感知上就“听不见”。这个判据解释了为什么低码率下高频和弱音可以更粗地量化，而强音附近必须留足比特——因为强音把附近的 `T(f)` 抬高了，反而可以在它旁边隐藏更多噪声。

**掩蔽曲线与临界频带。** 频域掩蔽的曲线不是对称的：在掩蔽音频率附近迅速升高，向高频侧缓慢下降（高频侧掩蔽范围通常更宽）。耳蜗约 24 个临界频带把频率分成不等宽的子带，同一频带内的能量相互掩蔽；编码器通常以临界频带（或更细的子带）为单位估计信号能量 `S_b` 与掩蔽阈值 `T_b`。

**SMR 与比特分配。** 定义信号掩蔽比（Signal-to-Mask Ratio）：

$$
\operatorname{SMR}_b = \frac{S_b}{T_b}
$$

`SMR_b` 越大，说明该频带“信号远高于掩蔽阈值”，量化噪声更容易被听出来，需要分配更多比特；`SMR_b` 越小（甚至小于 1），噪声本来就藏在阈值下，可以粗量化或直接丢弃。于是比特分配变成一个迭代优化问题：给各频带分配比特，使量化噪声尽量低于掩蔽阈值，同时总码率不超过目标。这也是为什么“好码率下调参数”往往不是线性关系：不同内容、不同频段的 SMR 差异很大。

**50% 重叠与 priming。** MDCT 的窗长通常为 `2N`，每次只前进 `N` 个采样，相邻帧重叠 50%；这样块边缘的混叠可以被抵消，避免咔哒声。第一帧需要“前后文”，编码器通常会在真实音频前补一段静音/预热样本（AAC 常见 1024 个）；解码端按 `priming`/edit list 跳过，于是时间轴上就可能出现负 PTS（见后文）。这也说明为什么压缩音频的“帧长”和“有效音频长度”并不总相等。

</details>

> [!NOTE]
> 你不需要会实现心理声学模型。工程上要记住三件事：**低码率下高频/弱音先崩，瞬态（鼓点、齿音）对延迟与预回声敏感；编码器有 priming/算法延迟；码率高低与听感不是线性关系，Opus 在低码率语音上通常优于同码率 AAC。** 面试若只问“为什么 AAC 比 MP3 省”，答“更精细的时频分析、更好的心理声学模型、更大的帧/窗灵活性与熵编码”即可，不必背参数表。

## MP3、AAC 与 Opus 帧长算例及延迟对比

与视频以“帧率 fps”切帧不同，压缩音频以**固定采样点数（`frame_size` / `nb_samples`）**为基本编码单元。给定采样率 `f_s` 与单帧采样数 `N`，一帧音频的持续时间为：

$$
T_{\text{frame}} = \frac{N}{f_s}
$$

| 音频编码 | 典型 `frame_size`（每声道采样数） | 48 kHz 下单帧时长 | 44.1 kHz 下单帧时长 | 典型算法延迟与定位 |
| --- | --- | --- | --- | --- |
| **MP3 (MPEG-1 L3)** | `1152` | `24.00 ms` | `26.12 ms` | ~100 ms+；老旧通用，逐渐淘汰 |
| **AAC-LC** | `1024` | `21.33 ms` | `23.22 ms` | ~40~60 ms（含 priming/双端缓冲）；MP4 / HLS / RTMP 主流 |
| **HE-AAC (SBR+PS)** | `2048`（核心 1024×2） | `42.67 ms` | `46.44 ms` | ~100 ms+；超低码率（32~64k）广播 |
| **Opus** | `120/240/480/960/1920/2880`（默认 `960` = 20 ms） | `2.5 ~ 60 ms` | 内部统一重采样至 48 kHz | 最低 **5 ms**（2.5 ms 帧 + lookahead）；WebRTC 必选 |

手算几个关键值：AAC-LC 48 kHz 一帧 `1024 / 48000 ≈ 21.33 ms`；44.1 kHz 一帧 `1024 / 44100 ≈ 23.22 ms`；MP3 44.1 kHz 一帧 `1152 / 44100 ≈ 26.12 ms`；Opus 20 ms 帧在 48 kHz 下是 960 个采样。注意这里的“单帧时长”只是打包/处理粒度，**不等于端到端算法延迟**：还要加编码器 priming/lookahead、解码器缓冲、抖动缓冲与网络。Opus 最小 5 ms 延迟来自 2.5 ms 帧 + 2.5 ms lookahead；AAC-LC 通常按约 2 帧（~42.67 ms）估算编码侧算法延迟，实际链路常到 60~120 ms。

这一数字直接决定了你在写 C 编码器或调用 `libswresample` 时最头疼的问题：**输入 PCM 一次给你的采样数（麦克风 480 或 512 点）和编码器要求的 `frame_size`（如 AAC 的 1024 点）不匹配！** 解决办法是 `AVAudioFifo`：先把输入 PCM 按采样格式写入 FIFO，再在 FIFO 里攒够 `frame_size` 个采样后取出一帧编码；结束时还要把不足一帧的尾部补零编码。第 6 章会完整实现它。

> [!TIP]
> 用 `ffprobe` 看音频包时，重点看**包间隔**和**首包时间戳**。AAC 包间隔通常接近 `frame_size / sample_rate`；如果包间隔忽长忽短、或首包 PTS 为负，先别急着判文件损坏，按后面的“负 PTS 三大根因”逐条对。

```bash
# 查看前 6 个音频包的 PTS/DTS/时长/大小；AAC 包时长应约等于 1024 / 采样率
ffprobe -v error -select_streams a:0 -read_intervals "%+#6" \
  -show_entries packet=pts_time,dts_time,duration_time,size,flags \
  -of csv=p=0 audio.m4a
# 输出示例（44.1 kHz AAC，FFmpeg 7.1 实测；字段顺序：pts_time,dts_time,duration_time,size,flags）
# 0.000000,0.000000,0.023220,302,K__
# 0.023220,0.023220,0.023220,367,K__
# 包大小随内容变化；新版 FFmpeg 音频包 flags 也常显示 K__，判断视频关键帧要用视频流
```

### 帧长不对齐：AudioFifo 与重采样

如果你自己写 C/C++ 或使用底层 API，下面三条经验能省掉大量调试：

- **不要把“读到的采样数”当作“编码器一帧”**：麦克风/声卡一次可能给 480、512、1024 点；AAC 要 1024，Opus 可为 120/240/480/960/1920/2880。用 FIFO 攒帧，尾部补零，并记录真实有效采样数。
- **重采样不要手工丢点/插值**：44.1 kHz ↔ 48 kHz 的比值是 `147:160`（44.1k→48k 乘 160/147），不是整数倍；必须用带抗混叠滤波的多相重采样器（`libswresample`/soxr），并处理末尾延迟/对齐。手工线性插值会有混叠与高频损失。
- **区分采样率与时间基**：48 kHz 音频的时间基可能是 `{1, 48000}`，也可能是 MPEG-TS 的 `{1, 90000}`；包的时间戳单位由 `stream->time_base` 决定，不是由采样率直接决定。

## 音频内存布局：Packed（Interleaved）vs Planar

在 FFmpeg 中，音频格式由三要素唯一确定：**采样率（`sample_rate`）+ 声道布局（`AVChannelLayout`，如 Stereo/5.1）+ 采样格式（`AVSampleFormat`）**。采样格式分为两大阵营：

- **Packed（交错模式，无 `p` 后缀）**：如 `AV_SAMPLE_FMT_S16`（声卡硬件、WAV 与 SDL 播放器最偏爱）。所有声道的同一个采样时刻紧挨着存放在 `data[0]` 单一缓冲区中：`L0 R0 L1 R1 L2 R2 ...`。
- **Planar（平面模式，后缀 `p`）**：如 `AV_SAMPLE_FMT_FLTP`（**32 位浮点平面；FFmpeg 的 AAC 解码器固定输出 `fltp`，MP3/Vorbis 也常见 `fltp`**）。每个声道独占一段连续内存，`data[0]` 全存左声道 `L0 L1 L2 ...`，`data[1]` 全存右声道 `R0 R1 R2 ...`。
- **别把格式写死**：Opus 是反例——FFmpeg 的 libopus 解码器输出 `flt`（Packed 浮点）或 `s16`，而不是 `fltp`；不同解码器、不同版本可能给出不同 `AVSampleFormat`。所以处理前先看 `frame->format`，或用 `swr` 统一转换。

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

写 C 代码时，统一遍历 Packed 与 Planar 的核心循环如下（省略了帧分配与错误处理；FFmpeg 5.1+ 用 `ch_layout.nb_channels`，旧版本用 `channels`）：

```c
// 统一读取 packed / planar 音频帧：逐采样、逐声道取数据
// 这是示例函数，需要由你的 main 调用并传入已解码的 AVFrame；
// 编译提示：链接 libavutil，例如 gcc demo.c $(pkg-config --cflags --libs libavutil)
#include <stdint.h>
#include <string.h>
#include <libavutil/samplefmt.h>
#include <libavutil/channel_layout.h>
#include <libavutil/frame.h>

void walk_samples(const AVFrame *frame)
{
    const int bps = av_get_bytes_per_sample(frame->format);   // 每采样字节数：FLTP=4, S16=2
    const int planar = av_sample_fmt_is_planar(frame->format);
    const int nb_ch = frame->ch_layout.nb_channels;           // FFmpeg 5.1+；旧版用 frame->channels

    for (int i = 0; i < frame->nb_samples; i++) {
        for (int ch = 0; ch < nb_ch; ch++) {
            const uint8_t *p;
            if (planar) {
                // Planar：第 ch 声道独立缓冲，data[ch]（>8 声道时在 extended_data[ch]）
                p = frame->extended_data[ch] + (size_t)i * bps;
            } else {
                // Packed：单缓冲内按 [采样][声道] 交错
                p = frame->extended_data[0] + ((size_t)i * nb_ch + ch) * bps;
            }
            float sample = 0.0f;
            if (frame->format == AV_SAMPLE_FMT_FLTP || frame->format == AV_SAMPLE_FMT_FLT) {
                memcpy(&sample, p, sizeof(float));   // 仅演示读取；实际应统一格式或走 swr
            }
            // 在这里处理 sample；注意 sample 的语义取决于实际 format
            (void)sample;
        }
    }
}
```

如果只是要把 `FLTP` 转成 `S16` Packed 写 WAV/裸 PCM，不要手写这个循环——直接交给 `libswresample`，它同时负责格式转换、声道布局转换与重采样。手写循环只适合你已经确定格式、且只做轻量处理（如音量包络、静音检测）的场景。

## 为什么 FFmpeg 死磕有理数 `AVRational time_base`？

终于来到音视频开发中最精妙的数学设计：**时间戳为什么不用 `double seconds` 表示，而要用一个 `int64_t` 整数搭配分数 `AVRational { num, den }`？**

原因有二：

1. **IEEE 754 二进制浮点无法精确表达绝大多数视频与音频周期**：NTSC 电视帧率不是 29.97 而是严格分数 `30000/1001`（每帧时长 `1001/30000` 秒），44.1 kHz 的倒数是循环小数，`1/30` 在二进制浮点里也是无限循环。
2. **长期播放会产生不可逆的累加漂移**：假设播放器每帧用 `t += 0.033333` 累加，播放 108000 帧（约 1 小时，30 fps 素材），真实物理时间是 `108000 × 1001/30000 = 3603.6 s`，而累加只得到 `3599.964 s`——**差了 3.636 秒**。即便按 30 fps 算，一小时也差 3.6 秒。

FFmpeg 的解法无比优雅：定义**时间基（Time Base）**为有理数分数 `b = num/den`（单位：秒/刻度），任何时间戳（`pts` / `dts` / `duration`）都是精确的 64 位整数计数 `k`，对应真实物理时刻为：

$$
t = k \cdot \frac{b.\text{num}}{b.\text{den}}
$$

常见容器与流的时间基各不相同：

- **MPEG-TS / FLV**：视频常用 `{1, 90000}`（90 kHz 时钟；90000 能同时整除 24、25、30、50、60 以及 NTSC 的 30000/1001）或 `{1, 1000}`（毫秒，FLV）。
- **MP4**：视频轨常见 `{1, 15360}`（512×30）或 `{1, 90000}`，音频轨常直接是采样率倒数 `{1, 44100}` 或 `{1, 48000}`。
- **AVCodecContext**：编解码器内部可能使用 `{1, 25}`、`{1001, 30000}` 等帧率倒数。

### `av_rescale_q` 精确换算与零漂移手算

当一个 `AVPacket` 从解码器 `{1, 44100}` 搬运到 MPEG-TS 复用器 `{1, 90000}` 时，必须把整数 `pts_src` 无损重标定到新时间基 `pts_dst`。FFmpeg 提供了 `av_rescale_q(a, bq, cq)`：按两个时间基的比值缩放并四舍五入，内部用 128 位模拟运算避免 64 位中间乘法溢出。常用舍入标志是 `AV_ROUND_NEAR_INF | AV_ROUND_PASS_MINMAX`（半值远离零取整，并透传 `AV_NOPTS_VALUE`）。

**手算算例**：以 44.1 kHz AAC 音频（每帧 1024 采样）封装进 `{1, 90000}` 的 MPEG-TS 为例。单帧在 90 kHz 下的精确刻度增量为：

```text
1024 × 90000 / 44100 = 92,160,000 / 44,100 ≈ 2089.7959 ticks
```

- **错误写法（每帧增量提前取整累加）**：`pts += 2090`。每帧多塞约 `0.2041 tick`；播放 1 小时共 `155,039` 帧后，累积误差达到 `+31,641 ticks ≈ +351.56 ms`——远超嘴型同步容忍极限（通常 80~100 ms）。
- **正确写法（始终保存原整数 `k × 1024` 并每次调用 `av_rescale_q`）**：前 6 帧映射为 `0, 2090, 4180, 6269, 8359, 10449`。帧间差自动呈现 `2090, 2090, 2089, 2090, 2090` 的均衡抖动，**任意时刻误差被锁在 ±0.5 tick = ±5.56 μs 以内，播一百年也不累积漂移**。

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

<details>
<summary>数学推导（可选看）：有理数换算、舍入误差界与 128 位中间运算</summary>

**换算公式。** 源时间基 `b_src = num_s / den_s`，目标时间基 `b_dst = num_d / den_d`。同一物理时刻对应的刻度数满足 `k_src · b_src = k_dst · b_dst`，因此：

$$
k_{\text{dst}} = \operatorname{round}\!\left(k_{\text{src}} \cdot \frac{b_{\text{src}}}{b_{\text{dst}}}\right)
= \operatorname{round}\!\left(k_{\text{src}} \cdot \frac{\text{num}_s \cdot \text{den}_d}{\text{den}_s \cdot \text{num}_d}\right)
$$

这正是 `av_rescale_q(a, bq, cq)` 做的事：`b = bq.num * cq.den`、`c = cq.num * bq.den`，再算 `round(a * b / c)`。

**误差为什么不会累积。** 每次换算 `k_dst = round(exact)`，单点误差满足 `|e| ≤ 0.5 tick`。下一个点仍然从原始采样计数 `k_src` 重新计算，而不是在上一个结果上累加，所以误差不会随帧数增长，只会在 `±0.5 tick` 内抖动。代入 90 kHz：`0.5 / 90000 s ≈ 5.56 μs`。

**错误累加为什么线性漂移。** 设每帧精确增量为 `Δ = 2089.7959...`，若提前取整为 `2090`，每帧引入 `+0.2041` tick 的偏差，`N` 帧后：

$$
E(N) = N \cdot (2090 - \Delta) \approx N \cdot 0.2041\ \text{ticks}
$$

`N = 155039` 时 `E ≈ +31641 ticks`，即 `+351.56 ms`。同理，用 `t += 0.033333` 的浮点累加在 108000 帧后偏 `-3.636 s`。关键区别不是“浮点还是整数”，而是**误差是否随累积量线性增长**：每次从原始计数重算，误差有界；每步取整后再累加，误差累加。

**为什么模拟 128 位。** 若 `a` 已经很大（例如 64 位时间戳），`a * b` 可能溢出 `int64_t`；直接乘再除会得到错误结果。`av_rescale_rnd` 用 128 位中间值（或等价的分解算法）完成 `a * b / c` 再舍入，避免溢出。`av_rescale_q_rnd` 允许指定舍入模式：

| 标志 | 舍入方式 | 何时用 |
| --- | --- | --- |
| `AV_ROUND_ZERO` | 向零截断 | 需要向下保守、不向上越界时 |
| `AV_ROUND_INF` | 远离零 | 需要保守放大时 |
| `AV_ROUND_DOWN` | 向负无穷 | 时间轴取整、避免负数变正时 |
| `AV_ROUND_UP` | 向正无穷 | 保证覆盖区间终点时 |
| `AV_ROUND_NEAR_INF` | 半值远离零（四舍五入） | `av_rescale_q` 默认，最贴近真实时间 |

实际调用优先用 `av_rescale_q`（默认 `NEAR_INF`）；需要特殊舍入时用 `av_rescale_q_rnd`；`av_packet_rescale_ts` 会按包内 `pts/dts/duration` 分别换算，并自动处理 `AV_NOPTS_VALUE`。

**起始时间偏移。** 有理数保证“换算不漂移”，但不保证“从 0 开始”。封装器可能加固定偏移（如 MPEG-TS 常见的 1.4 s 起始 PTS，即 126000 ticks），或由 edit list/priming 产生负起始时间。**误差可累积**与**起始偏移**是两件事：前者是算法错误，后者常是容器/编码器约定。

</details>

### 负 PTS 与负 DTS 的三大正当根因

在 `ffprobe` 里看到负数时间戳绝不一定是文件损坏，它背后有三大严谨的工程机制：

1. **AAC Priming Samples（编码器预热采样）**：由于 MDCT 需要前后 50% 重叠窗，AAC 编码器会引入 **1024（甚至 2048）个采样的编码延迟/预热样本**（常见表现为前导零填充或重叠窗的前半段）。为了使第一帧有效音频精确对齐 `t = 0.000 s`，编码器/封装器可能把首个含预热样本的包打上负 PTS（如 48 kHz 下 `-1024` 采样 = `-21.333 ms`，换算到 90 kHz 为 `-1920` ticks），并在 MP4 的 **`edts/elst`（Edit List）** 盒里告知解码器跳过这 1024 个前导样本。不同封装器/FFmpeg 版本的表现不同：有的显示负 PTS，有的显示 `start_time=0` 但靠 edit list 跳过，不能只看一个字段下结论。
2. **B 帧重排导致起始负 DTS**：正如第 3 章图 3-2 所示，首帧 `IDR0` 的显示时间必须为 `pts = 0`，而它后面的 `P3` 必须提前解码以供 `B1`/`B2` 参考，因此封装器会把 `IDR0` 的 `dts` 平移为负值（如 `-1` 或 `-2` 帧周期）；这样既满足 `DTS ≤ PTS`，又保证解码器先拿到参考帧。
3. **非关键帧 Seek 后的 `-c copy` 裁剪**：使用 `-ss` 跳到前一个关键帧后，被回溯的那段前导包相对于目标切点处于负时间位置，封装时可能出现负 PTS/DTS 或开头时间戳为负。

> [!IMPORTANT]
> 判断“负时间戳是否正常”的方法不是看符号，而是看**一致性**：音频负 PTS 是否与 priming 时长吻合；视频首包 DTS 是否约等于 `-bf` 帧周期；`start_time` 与 `duration` 是否符合容器约定；播放器是否能借助 edit list/时间基稳定输出。只有“负得离谱、音画起点对不上、时长异常”才需要修。

```bash
# 看流的起始时间与时间基；MP4 里 start_time 为 0 不代表没有 priming，可能由 edit list 处理
ffprobe -v error -select_streams a:0 \
  -show_entries stream=codec_name,sample_rate,time_base,start_time,start_pts,duration \
  -of default=nw=1 audio.m4a

# 看前几个音频包；负 PTS 或与帧长不匹配的间隔都值得继续追
ffprobe -v error -select_streams a:0 -read_intervals "%+#5" \
  -show_entries packet=pts_time,dts_time,duration_time,size -of csv=p=0 audio.m4a
```

## Python 精确复现 `av_rescale_q` 与漂移实验

下面这段脚本复刻了 FFmpeg 的 `AVRational` 与 `av_rescale_rnd`（半值远离零取整）逻辑，定量对比三种常见时间计算写法的 1 小时漂移量，并列出主流音频编码的帧长数据。保存为 `ch04_timebase.py`，只用标准库：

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

    n_vid = 108000  # 108000 帧 @ 30000/1001 fps（约 1 小时）
    t_exact = n_vid * 1001 / 30000
    t_naive = 0.0
    for _ in range(n_vid):
        t_naive += 0.033333
    print(f"  NTSC 108000 帧累加 0.033333 : {(t_naive - t_exact) * 1000:+.2f} ms")
    print(f"  NTSC 108000 帧误用 30fps    : {(n_vid / 30.0 - t_exact) * 1000:+.2f} ms")
    print(f"  AAC priming(-1024@48k): {av_rescale_q(-1024, AVRational(1, 48000), tb_dst)} ticks "
          f"= {-1024/48000*1000:.3f} ms")
```

预期输出如下（已在本机 CPython 实测；不同 Python 版本浮点末位可能有 1e-12 级差异，不影响结论）：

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
  AAC 1h av_rescale_q   : -0.0043 ms
  NTSC 108000 帧累加 0.033333 : -3636.00 ms
  NTSC 108000 帧误用 30fps    : -3600.00 ms
  AAC priming(-1024@48k): -1920 ticks = -21.333 ms
```

`+351.56 ms` 对比 `-0.0043 ms`——误差直接缩小了约 **8 万倍**（这里 `-0.0043 ms` 是最后一个点相对“连续精确值”的舍入误差，仍远小于半个 90 kHz tick）。这就是 FFmpeg 在 20 多年演进中从未向浮点数妥协的原因：**用整数保存“采样计数/帧计数”，只在跨时间基换算时做一次带舍入的有理数缩放**。

## 面试高频与速查

**Q：为什么音频有 44.1 kHz 和 48 kHz 两种标准？AAC 和 Opus 怎么选？**
A：44.1 kHz 来自 CD 时代（20 kHz 人耳上限 + 抗混叠过渡带），48 kHz 来自视频/广播工程并与 24/25/30/60 fps 对齐方便；两者都能覆盖 20 kHz 带宽。点播/MP4/HLS/RTMP 用 AAC 兼容性最好；直播、会议、WebRTC 优先 Opus（低帧长、低延迟、低码率语音强）。44.1↔48 转换需要带抗混叠滤波的重采样器，不能丢点或简单线性插值。

**Q：AAC 一帧多长？为什么会有 1024 个 priming 样本？**
A：AAC-LC 每帧 1024 采样（48 kHz 下约 21.33 ms，44.1 kHz 下约 23.22 ms）。MDCT 使用 50% 重叠窗，第一帧需要前导/预热样本，所以编码器会补 1024 个 priming 采样；解码端靠 priming 信息/edit list 跳过，使有效音频从 0 开始。它带来约 20 ms 级算法延迟，也让“首包负 PTS/时长多出一点”成为正常现象。

**Q：解码出来是 `fltp`，直接 `fwrite(frame->data[0], ...)` 为什么只有左声道？怎么转成 `s16`？**
A：AAC 等解码器会输出 Planar（如 `FLTP`；Opus 可能是 `flt`/`s16`，以 `frame->format` 为准），每个声道独立缓冲（`extended_data[ch]`），`data[0]` 只存第 0 声道，`data[1]` 才是右声道（>8 声道时必须用 `extended_data[ch]`）；而 `s16` 是 16 位整数 Packed，左右声道交错在 `data[0]`。最稳妥是用 `libswresample` 做格式+声道布局+采样率转换；手写时按 `av_sample_fmt_is_planar` 分支、按 `nb_samples * av_get_bytes_per_sample` 计算有效字节，再按 `nb_samples × 声道数 × 字节数` 写出交错数据，不要只拷 `data[0]`。

**Q：为什么 FFmpeg 不用 `double` 存 PTS？**
A：`double` 无法精确表示 `1/30`、`1001/30000`、`1/44100` 等周期；逐帧累加还会让误差线性累积（一小时可偏几秒）。`AVRational {num, den}` 用整数保存时间基，`int64_t` 保存刻度计数，`av_rescale_q` 只在换算时按有理数比例做一次四舍五入，误差有界（≤0.5 tick），不会随播放时长增长。

**Q：`av_rescale_q` 和直接 `a * b / c` 有什么区别？**
A：`av_rescale_q` 用 128 位中间运算避免 `int64` 溢出，按指定舍入模式取整，默认 `AV_ROUND_NEAR_INF`；直接乘除既可能溢出，也可能因截断产生系统性偏差。换算 AVPacket 时间戳优先用 `av_packet_rescale_ts`，它内部处理 `AV_NOPTS_VALUE`。

**Q：为什么在 `avformat_write_header` 之前设的 `out_stream->time_base` 不生效？**
A：写头之前它只是给 muxer 的“期望值/hint”。很多封装器会在 `avformat_write_header()` 内部按容器规范改写 `out_stream->time_base`（如 MPEG-TS → `1/90000`，MP4 视频 → `1/12800` 或 `1/15360` 等，视版本/配置而定）。必须在写头**之后**读取实际的 `out_stream->time_base`，再用 `av_packet_rescale_ts` 换算，否则时间轴会整体缩放（常见表现是快进/慢放几百倍）。

**Q：AAC priming、B 帧重排、`-c copy` 裁剪切点，分别怎么造成负 PTS/DTS？**
A：AAC priming 在音频开头引入前导样本，封装器用负 PTS 或 edit list 标记跳过；B 帧让参考帧提前解码，首帧 DTS 被平移为负以满足 `DTS ≤ PTS`；`-c copy` 从关键帧回退裁剪，被回溯的前导包相对切点为负。判断正常与否看是否与帧长/帧周期/容器约定一致，而不是只看符号。

**Q：音画不同步怎么定位？**
A：先分“固定偏移”还是“随时间漂移”：固定偏移查首包 PTS/start_time、`-ss`/`-c copy`、封装器起始偏移、播放器时钟初始化；漂移查时间戳是否用浮点累加、是否每帧重新 rescale、音频重采样是否丢失/多出采样、是否把 `sample_rate` 当时间基。用 `ffprobe -show_packets` 对首尾包做线性拟合，或用 `ffmpeg -debug_ts` 看时间戳流。修复优先“整数时间戳 + 统一 rescale + 重采样器”，而不是在播放端硬塞延迟。

**Q：44.1k→48k 的比值为什么是 147:160？**
A：`44100 / 48000 = 147 / 160`（都除以 300）。多相重采样器用这个有理数比例生成插值相位，并用低通滤波器抑制上采样/下采样带来的镜像与混叠；不是“每 160 个点丢 13 个”那么简单。正因比例不是整数，手工丢点会引入节拍性失真与混叠。

**Q：`AVAudioFifo` 解决什么问题？**
A：声卡/网络一次给的采样数（如 480、512）与编码器帧长（AAC 1024、Opus 960）不一致。FIFO 负责缓存、按编码器 `frame_size` 取帧、结束时把不足一帧的尾部补零；同时可以顺带处理格式/声道转换（配合 swresample）。没有它，要么喂不满帧报错，要么自己写易错的环形缓冲。

**一句话记住：**

- 音频以**固定采样数**分帧：AAC `1024`、MP3 `1152`、Opus 默认 `960`；帧时长 = 采样数 / 采样率，端到端延迟还要加 priming/lookahead。
- **Planar 每声道一个指针，Packed 每采样交错**；AAC 解码常见 `FLTP`、Opus 可能是 `FLT`/`S16`，先看 `frame->format`；播放要 `S16` 就交给 swresample 转换。
- 时间戳用**整数 + 有理数时间基**；`av_rescale_q` 每次从原计数重算，误差有界；逐帧累加取整会线性漂移。
- 写头**之后**读真实 `time_base`；先 `av_packet_rescale_ts` 再 `av_interleaved_write_frame`。
- 负 PTS/DTS 先查 **AAC priming、B 帧重排、`-c copy` 回退**；音画不一致先分“固定偏移”与“累积漂移”，分别查起始时间与时间戳换算/重采样缓冲。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 封装输出后**播放速度变成 10 倍快进或慢动作** | 误把 `avformat_write_header` 之前的预期时间基（如 `{1, 30}`）当作写入时间基，忘记 **muxer 会私自改写 `out_stream->time_base`** | 必须在 `avformat_write_header()` **之后**读取实际的 `out_stream->time_base`，再调用 `av_packet_rescale_ts()`；检查是否把毫秒/微秒直接当刻度 |
| 解码音频播出来像**花栗鼠尖声或低沉慢放** | 未处理 Planar（`FLTP`）布局直接按交错 `S16` 播放；或输出采样率与声卡打开采样率不一致；或把 `nb_samples` 当字节数 | 用 `libswresample` 统一转换为目标设备的采样格式（如 `S16`）、采样率与声道数；核对 `frame->format`、`sample_rate`、`ch_layout` |
| 拼接多段 AAC 后**接缝处有轻微“咔哒”声或越往后声音越超前** | 每段 AAC 首尾都带 1024 个 priming 静音样本与尾部填充，简单裸拼未处理 `edit list`/priming | 用 FFmpeg `concat` filter（解码到 PCM 后拼接再重编码）或在封装层保留精确 `start_time`/edit list；不要直接拼压缩包 |
| 用 `av_rescale_q` 换算后时间戳变成**诡异巨大负数** | 未判空 `AV_NOPTS_VALUE`（即 `INT64_MIN`），直接拿它做乘法运算 | 先判断 `if (pkt->pts != AV_NOPTS_VALUE)`；或使用 `av_packet_rescale_ts()`（内部已处理）；需要自定义换算时用带 `AV_ROUND_PASS_MINMAX` 的 API |
| 忽略 `stream->time_base` 写死 `{1, 1000}` 计算时长 | 不同容器时间基截然不同（MP4 常用 `1/15360`，TS 为 `1/90000`，音频常为 `1/44100`） | 永远通过 `pts * av_q2d(st->time_base)` 或 `av_rescale_q(pts, st->time_base, {1, 1000000})` 动态换算，禁止硬编码常数 |
| 音画**固定偏移**几十到几百毫秒 | 起始时间不一致：AAC priming/edit list、B 帧初始 DTS 为负、`-ss` 回退、封装器起始偏移、播放器时钟初始化 | 用 `ffprobe` 对齐两路 `start_time`/首包 PTS；检查 `-ss` 位置与 `-c copy`；读 edit list/priming；在播放端按真实起始时间对齐，而不是硬编码延迟 |
| 播放越久**音画越不同步**（漂移） | 浮点累加、逐帧取整累加、每帧重新换算但用了错误时间基、重采样缓冲处理不当、丢帧/补帧策略不一致 | 用整数计数 + `av_rescale_q`；对比首尾 PTS 做线性拟合；检查 swresample 输出采样数（`swr_get_out_samples`）与 FIFO 尾部补零；排查是否每帧把 `pts` 当 `double` 累加 |
| 处理 Planar 时只听到一个声道或左右串音 | 只读了 `data[0]`；或把 `extended_data` 与 `data` 的关系搞错；或 `ch_layout` 声道数取错 | 按 `av_sample_fmt_is_planar` 分支，使用 `extended_data[ch]`；>8 声道必须用 `extended_data`；用 `swr` 转换可避开大部分坑 |
| `swr_convert` 输出缓冲不足，音频被截断 | 只按输入采样数分配输出，未考虑重采样比例与延迟；或固定缓冲太小 | 用 `swr_get_out_samples(swr, in_samples)` 计算上界并分配；循环调用直到输入耗尽；末尾 `swr_convert(..., NULL, 0)` flush 延迟样本 |
| 音频时长比预期多 21 ms/少 21 ms，或开头有“噗”声 | AAC priming 与尾部 padding 未按 edit list 裁剪；或把压缩包直接当 PCM 拼接/截断 | 用容器 edit list/`skip_samples` 逻辑；或解码到 PCM 后按真实时间裁剪；编码端保留完整帧，播放端按时间戳输出 |
| 用 44.1k 素材配 48k 音轨，**音画逐渐漂移或变调** | 没有重采样，直接按采样数播放；或采样率元数据写错 | 必须用重采样器统一到 48 kHz（或全链路 44.1 kHz）；核对 `sample_rate` 与 `time_base`；音频与视频分别按秒对齐 |
| 多声道音频在播放器里声道错位/丢失 | 声道布局（`AVChannelLayout`）未设置或与数据不匹配；旧 API `channel_layout` 与 5.1/7.1 顺序差异 | 明确设置 `ch_layout`；使用 `AVChannelLayout` API（FFmpeg 5.1+）；转换声道布局交给 swresample，不要手搬平面 |
| 封装时 `av_write_frame` 导致音视频交错异常/播放器卡顿 | 未按 DTS 交错写入，或时间戳未 rescale 就写；MP4 需要合理的交错与索引 | 用 `av_interleaved_write_frame` 写音视频包；写前 `av_packet_rescale_ts`；确认输出流 time_base |
| 看到首包负 PTS 就手工把时间戳全加偏移，结果**时长/Seek 出错** | 把 priming/B 帧的正常负时间戳当损坏；粗暴加偏移破坏时间基与 edit list 语义 | 先按“负 PTS 三大根因”判断；需要规避负时间时用封装器选项（如 `-avoid_negative_ts make_zero`）并验证 seek/时长，不要直接改二进制/硬加常数 |

### 排错命令与定位步骤

**第 1 步：读流元数据，先确认时间基、采样率、起始时间。** 不同容器/流的时间基不同，任何“时间戳算错”的怀疑都先从这里开始：

```bash
ffprobe -v error -show_entries \
  format=format_name,start_time,duration,bit_rate:stream=index,codec_type,codec_name,time_base,start_time,start_pts,duration,sample_rate,channels,channel_layout,has_b_frames \
  -of default=noprint_wrappers=1 input.mp4
```

重点看：音频 `time_base` 是否为 `1/44100` 或 `1/48000`（MP4）或 `1/90000`（TS）；`start_time` 是否为负/接近 0；`has_b_frames` 是否非零；时长是否与预期吻合。

**第 2 步：看前几个音频包的 PTS 间隔与负值。** 包间隔应围绕 `frame_size / sample_rate` 波动；若间隔成倍、漂移或符号异常，继续追：

```bash
ffprobe -v error -select_streams a:0 -read_intervals "%+#8" \
  -show_entries packet=pts_time,dts_time,duration_time,size,flags -of csv=p=0 audio.m4a
# 输出字段：pts_time,dts_time,duration_time,size,flags
# 例：0.000000,0.000000,0.023220,302,K__
#     0.023220,0.023220,0.023220,367,K__
```

**第 3 步：用 `-debug_ts` 看解封装/解码时间戳流。** 当 ffprobe 的包级信息不足以解释播放端行为时，让 FFmpeg 打印时间戳处理过程（日志很多，只看前几十行）：

```bash
ffmpeg -v info -debug_ts -i input.mp4 -t 2 -f null - 2>&1 | grep -E "demuxer|decoder|filter" | head -n 30
# 观察：demuxer 行的 pkt_pts/pkt_dts（输入包）与 filter_raw/encoder 行的 pts（解码/过滤后的时间戳）；
# 是否出现负值或跳变，再与播放器日志对照
```

**第 4 步：做“首尾时间戳”线性检查，区分固定偏移与累积漂移。** 固定偏移的特征是“任意时刻的差值都近似常数”；漂移的特征是“差值随时间增大”。用 `ffprobe -show_packets` 导出音频/视频首尾时间戳，做一次 `(last_pts - first_pts) / expected_duration` 的对比；或用本章 `ch04_timebase.py` 的思路检查每帧换算误差是否被锁在 ±0.5 tick。若漂移，优先查浮点累加与逐帧取整；若固定偏移，查 `start_time`、priming、`-ss` 与封装器。

**第 5 步：验证重采样与帧长对齐。** 如果是“声卡采样数 ≠ 编码器帧长”导致的卡顿/爆音，记录每次 `swr_convert` 返回的采样数、FIFO 水位与补零次数；对输出做短时 FFT 或听感检查是否有混叠/节拍失真。需要快速修复异步时，可临时用 `-af aresample=async=1:first_pts=0` 让 FFmpeg 按时间戳补/丢采样，但这只是修复手段，根因仍应从时间戳和重采样链路上查。

**第 6 步：长时回归。** 对“播放久了才漂”的问题，跑 30~60 分钟稳定性测试：记录首尾 PTS 差、播放器音画偏移、丢帧/补帧计数；把 `pts` 的累计方式、时间基换算、重采样比例、FIFO 处理全部纳入回归用例。

### 工程实践建议

- **整数时间戳纪律**：内部一律用 `int64_t` 计数 + `AVRational` 时间基；不要用 `double` 累加；跨时间基统一 `av_rescale_q`/`av_packet_rescale_ts`；每次从原始计数重算，而不是在上一次结果上累加。
- **写头顺序**：`avformat_write_header()` 之后再读 `out_stream->time_base`；写包前 `av_packet_rescale_ts`；用 `av_interleaved_write_frame` 保证交错。
- **显式处理特殊值**：所有时间戳读写都考虑 `AV_NOPTS_VALUE`；`duration` 可能为 0 或未知；不要对 `INT64_MIN` 做算术。
- **采样格式与布局**：用 `AVChannelLayout`（5.1+）或兼容封装；统一用 `libswresample` 做格式/布局/采样率转换；手写遍历用 `av_sample_fmt_is_planar` + `extended_data`。
- **FIFO 与尾部**：用 `AVAudioFifo` 吸收帧长差；尾部补零并记录有效样本数；重采样时 flush 延迟样本；输出总时长要算上 priming/padding 并与容器 edit list 对齐。
- **编码选型**：文件/点播/兼容优先 AAC；实时语音/WebRTC 优先 Opus；低码率语音可评估 HE-AAC/Opus；任何选型都用真实素材测延迟、码率、音质与设备支持。
- **测试**：准备 1 kHz 正弦、扫频、语音、音乐四种素材；做 1 分钟与 1 小时漂移测试；断言首包时间戳、包间隔、总时长、声道顺序；把 `ffprobe` 输出纳入 CI。
- **版本与 API 迁移**：FFmpeg 5.1 起 `AVChannelLayout`/`swr_alloc_set_opts2` 取代旧的 `channel_layout`/`swr_alloc_set_opts`；旧代码升级时别只改编译错误，声道顺序与布局语义也要回归。
- **不要靠“加延迟”掩盖同步问题**：先定位是起始偏移、时间戳换算、重采样还是缓冲策略；临时 `-af aresample=async=1` 只能算应急。

## 实战小任务

**任务：给一条 44.1 kHz AAC 时间轴做“零漂移”体检（约 20 分钟）**

**目标**：把 8 秒 44.1 kHz AAC 封进 MPEG-TS（时间基 `1/90000`），用 `ffprobe` 导出音频包时间戳，写 Python 脚本验证每个包的相对 PTS 是否等于 `av_rescale_q(k × 1024, 1/44100, 1/90000)`；要求最大误差不超过 1 tick，并顺便算出“逐帧 +2090”写法在 1 小时后的漂移量。

**步骤**：

1. 生成测试音频并封装为 MPEG-TS：

```bash
mkdir -p ffmpeg-lab && cd ffmpeg-lab
ffmpeg -y -v error -f lavfi -i "sine=frequency=1000:sample_rate=44100:duration=8" \
  -c:a aac -b:a 96k -f mpegts aac44k.ts
```

2. 确认时间基与包信息：

```bash
ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,sample_rate,time_base -of default=nw=1 aac44k.ts
# 预期：codec_name=aac / sample_rate=44100 / time_base=1/90000
```

3. 保存体检脚本 `check_ts_ticks.py`：

```python
import json
import subprocess
import sys


def run(cmd):
    return subprocess.check_output(cmd, text=True)


def rescale_near_inf(a: int, bq_num: int, bq_den: int, cq_num: int, cq_den: int) -> int:
    """半值远离零取整的 a * bq / cq；本任务时间戳非负，等价于 round(a*b/c)"""
    num = a * bq_num * cq_den
    den = bq_den * cq_num
    return (num + den // 2) // den


def main(path: str) -> int:
    st = json.loads(run([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=time_base,sample_rate,codec_name", "-of", "json", path,
    ]))["streams"][0]
    tb_num, tb_den = map(int, st["time_base"].split("/"))
    sr = int(st["sample_rate"])
    pk = json.loads(run([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "packet=pts", "-of", "json", path,
    ]))["packets"]
    pts = [int(p["pts"]) for p in pk if "pts" in p]
    if len(pts) < 100:
        print("not enough audio packets")
        return 1

    # 本任务假设 AAC-LC 帧长 1024；TS 封装器会给所有包加固定起始偏移，
    # 所以先减去首包，比较“相对时间”与 1024 采样/帧的换算。
    frame = 1024
    exp = [rescale_near_inf(k * frame, 1, sr, tb_num, tb_den) for k in range(len(pts))]
    base_p, base_e = pts[0], exp[0]
    errs = [abs((p - base_p) - (e - base_e)) for p, e in zip(pts, exp)]
    max_err = max(errs)

    # 对照：若每帧硬加 2090 tick，1 小时会偏多少？
    n_1h = int(3600 * 44100 // 1024)
    exact = n_1h * 1024 * 90000 / 44100
    naive_err_ms = (n_1h * 2090 - exact) / 90.0

    print(f"codec={st['codec_name']} sample_rate={sr} time_base={st['time_base']} packets={len(pts)}")
    print("expected ticks k=0..5:", [rescale_near_inf(k * frame, 1, sr, tb_num, tb_den) for k in range(6)])
    print(f"max |Δpts - expected| = {max_err} ticks (tolerance <= 1)")
    print(f"1h naive +2090 drift = {naive_err_ms:+.2f} ms")
    ok = max_err <= 1
    print("PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "aac44k.ts"))
```

4. 运行：

```bash
python check_ts_ticks.py aac44k.ts; echo "exit=$?"
```

**预期输出**（FFmpeg 7.1 实测：包数 346，TS 首包 PTS 从 1.4 s 起；包数会随编码器尾部填充在 345~346 间波动，TS 封装器取整会让相对误差为 1 tick 左右，均属正常）：

```text
codec=aac sample_rate=44100 time_base=1/90000 packets=346
expected ticks k=0..5: [0, 2090, 4180, 6269, 8359, 10449]
max |Δpts - expected| = 1 ticks (tolerance <= 1)
1h naive +2090 drift = +351.56 ms
PASS
exit=0
```

**验收标准**：

- `ffprobe` 确认 TS 音频流 `time_base=1/90000`、`sample_rate=44100`、`codec_name=aac`。
- k=0..5 的期望 tick 为 `0, 2090, 4180, 6269, 8359, 10449`，与正文手算一致。
- 脚本输出 `max |Δpts - expected|` 不超过 1 tick（本次实测 1，约 11 μs），退出码 0；若看到数十 tick 以上的误差或随时间线性增长，才说明时间戳换算或封装有问题。
- 能解释：为什么 TS 首包 PTS 是 1.4 s 而不是 0（封装器起始偏移），但相对时间仍然正确；为什么“每帧 +2090”一小时会偏约 351.56 ms。

**可选扩展**：

- 用 `ffmpeg -i aac44k.ts -c copy aac44k.mp4` 转封装后重跑脚本：实测 MP4 音频流 `time_base` 变为 `1/44100`，期望 tick 变成 `0, 1024, 2048, 3072, 4096, 5120`，`max error` 仍为 1 tick，首个音频包 `pts_time` 从 0 开始（实测输出 `codec=aac sample_rate=44100 time_base=1/44100 packets=346`）。这能直观看到“同一个物理时间，在不同容器里用不同刻度表示”。
- 把 `sine` 换成 48 kHz，验证 `1024/48000` 帧长与时间基换算；再把音频编码换成 `libopus`（`-c:a libopus -f mpegts` 是否支持需视构建，或封装为 MKV/WebM），比较包间隔与延迟。
- 写一个错误示范脚本：用 `pts += 2090` 模拟 1 小时并打印每 10 分钟的累计误差曲线，直观看到线性漂移。
- 用 `ffprobe -show_packets` 检查一条带 B 帧的视频，验证首包 DTS 为负、PTS 跳变，并尝试用 3 帧/4 帧公式估算重排延迟。

## 本章小结

- **听感与编码**：有损音频利用绝对听阈、临界频带与频域/时域掩蔽，把量化噪声藏进听觉盲区；MDCT 50% 重叠带来 priming 与算法延迟。低码率下高频/弱音与瞬态最先出问题。
- **帧长与延迟**：AAC-LC `1024` 采样/帧（48k 约 21.33 ms）、MP3 `1152`、HE-AAC `2048`、Opus 默认 `960`（20 ms）；端到端延迟 = 帧长 + priming/lookahead + 解码/抖动缓冲。帧长不匹配用 FIFO 攒帧、尾部补零。
- **内存布局**：`FLTP` 是 32 位浮点 Planar，每声道独立指针；`S16` 是 16 位整数 Packed，交错在 `data[0]`。写多声道数据用 `extended_data`/`av_sample_fmt_is_planar`，转换交给 `libswresample`。
- **时间基与写头顺序**：整数计数 + `AVRational`；`av_rescale_q` 每次从原始计数换算、误差 ≤0.5 tick，逐帧取整累加会线性漂移（44.1k→90k 一小时 +351.56 ms）；`avformat_write_header()` 之后 `out_stream->time_base` 才是真实值，写包前 `av_packet_rescale_ts`，不同容器禁止硬编码时间基。
- **负 PTS 三根因**：AAC priming、B 帧重排、`-c copy` 回退；先看一致性再决定是否修。音画不同步先分“固定偏移”与“累积漂移”。
- **排错入口**：`ffprobe` 看 `time_base/start_time/包间隔`，`-debug_ts` 看时间戳流，首尾 PTS 对比分偏移/漂移；详细清单见“常见坑与排错命令”。

## 动手练习与思考题

**练习 1（时间基手算与无漂移校验）**：某视频流时间基为 `bq = {1001, 30000}`（NTSC 29.97 fps 帧计数），现需封入 MPEG-TS 容器（`cq = {1, 90000}`）。请手算第 `k = 0, 1, 2, 3, 4` 帧经 `av_rescale_q` 换算后的精确整数 PTS，并指出它是否发生循环取整误差。

<details>
<summary>参考答案与解题思路</summary>

代入换算公式：

$$
k_{\text{dst}} = k \cdot \frac{1001 \times 90000}{30000 \times 1} = k \cdot 3003
$$

90 kHz 恰好能被 30000 整除，商是完全精确的整数 `3003`，没有任何舍入误差：

- `k=0` → `0`
- `k=1` → `3003`
- `k=2` → `6006`
- `k=3` → `9009`
- `k=4` → `12012`

顺便一提：这正是当年 MPEG-TS 把系统时钟选在 **90 kHz** 的精妙之处——90000 同时是 24、25、30、50、60 的整数倍（对应 90 kHz tick 增量 3750、3600、3000、1800、1500）；对 NTSC 的 `30000/1001` 恰好给出整数 3003 ticks/帧，对 `60000/1001` 则是 1501.5 ticks/帧，无法用整数 tick 精确表示，只能按帧序号重新取整（常见 1501/1502 交替）。而 44.1 kHz 音频映射到 90 kHz 时，每一帧都要靠“从原始采样计数重新 rescale”来摊平舍入误差，不能逐帧加固定增量——这与上面 1024 采样映射到 90 kHz 是同一个道理。

</details>

**练习 2（AAC vs Opus 实时语音延迟对比）**：在 WebRTC 实时对讲中，若使用 AAC-LC（48 kHz，`frame_size=1024`，假设编解码各需缓冲 1 帧）与 Opus（48 kHz，`frame_size=480` 即 10 ms，附加 2.5 ms lookahead）进行对比，单看帧长打包与编解码器算法延迟，两者相差多少毫秒？

<details>
<summary>参考答案与解题思路</summary>

- **AAC-LC**：每帧 `1024 / 48000 ≈ 21.33 ms`。由于 MDCT 50% 重叠窗与双端缓冲，常见算法延迟至少约 `2 × 21.33 ≈ 42.67 ms`（实际工程实现常达 60~120 ms，还要加 priming 与抖动缓冲）。
- **Opus（10 ms 帧模式）**：单帧打包等待 `10.0 ms` + 算法 lookahead `2.5 ms` = **`12.5 ms`**（若切到 2.5 ms 帧模式，算法延迟可压到约 **5 ms**）。

仅编解码这一环，Opus 就比 AAC-LC 省去约 **30 ms 以上**（在往返 RTT 要求 `< 150 ms` 的实时通话中非常宝贵），还不算 Opus 在 24~32 kbps 人声下对丢包隐藏（PLC）的原生优势。注意“哪个编码更好”要看场景：文件/点播/兼容选 AAC，实时语音/WebRTC 选 Opus。

</details>

**练习 3（为什么不能在 `avformat_write_header` 前做 `av_packet_rescale_ts`？）**：假设你新建输出流时手动写了一行 `out_stream->time_base = (AVRational){1, 25};`，随后直接开始在循环里按 `{1, 25}` 写时间戳，结果播出来的 MP4 文件时间轴全乱了。解释底层原因，并给出正确写法。

<details>
<summary>参考答案与解题思路</summary>

在 FFmpeg 封装规范中，`out_stream->time_base` 在调用 `avformat_write_header()` **之前**仅仅是调用方提交给 muxer 的“期望值（hint）”。许多封装器（最典型的是 MP4/MOV 和 MPEG-TS）为了满足容器规范或高分辨率时钟要求，会在 `avformat_write_header()` 内部**强行覆盖修改 `out_stream->time_base`**（例如 MPEG-TS 会改成 `{1, 90000}`，MP4 视频常改成 `{1, 12800}` 或 `{1, 15360}`，具体取决于版本与参数；音频常为采样率倒数）。如果你按旧的 `{1, 25}` 写 PTS，**写入的刻度数会被按新时间基解释**，时间戳就会缩水或放大数百至数千倍（瞬间播完或极端慢放）。

正确顺序：

1. 打开输出、照常设置编码参数；`out_stream->time_base` 可以作为 hint 设置（也可以不设）。
2. `avformat_write_header()`。
3. **读取** `out_stream->time_base` 得到真实值。
4. 对每个包 `av_packet_rescale_ts(pkt, enc_time_base_or_src, out_stream->time_base)`（源时间基用编码器/输入流的真实时间基）。
5. `av_interleaved_write_frame()` 写入。
6. 循环结束后 `av_write_trailer()`。

自己记录日志时，把 `write_header` 前后的两个 `time_base` 都打出来，能一眼看出 muxer 改了什么。

</details>

**练习 4（字节大小与 `linesize` 计算）**：一帧 `FLTP` 格式、48 kHz、双声道、`nb_samples = 1024` 的 `AVFrame` 音频，有效音频总字节数是多少？它存储在哪几个指针里？若要将其转换为 `S16` Packed 格式写入裸 PCM 文件，转换后的单帧字节数是多少？

<details>
<summary>参考答案与解题思路</summary>

- **`FLTP`（32 位浮点，每采样 4 B）**：单声道有效字节数 `1024 × 4 = 4096 B`。双声道总有效字节数 `4096 × 2 = 8192 B`。因是 Planar 格式，左声道在 `frame->data[0]`（前 4096 B），右声道在 `frame->data[1]`（前 4096 B）；>8 声道时用 `frame->extended_data[ch]`。注意不要用 `linesize` 当有效字节数，可能有对齐填充。
- **转换为 `S16` Packed（16 位整数，每采样 2 B）**：总有效字节数 `1024 × 2 × 2 = 4096 B`，全部交错存放在单一缓冲区 `data[0]`（`L0 R0 L1 R1 ...`）中，可以直接一次 `fwrite` 写入裸 PCM 文件（WAV 还需按 WAV 头与对齐要求写出）。
- **补充**：转换用 `libswresample` 更稳；若手写，注意 `S16` 是整数范围、`FLTP` 是 `[-1, 1]` 浮点，要做饱和/钳制，不能直接 `memcpy`。另外 `frame->nb_samples` 是每声道有效采样数，不是总采样数。

</details>
