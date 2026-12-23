---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 8
series_title: FFmpeg
tags: [FFmpeg, 音视频, C/C++]
title: FFmpeg 08 · 音视频同步原理与多线程迷你播放器架构
summary: 证明为何自由播放必然不同步，对比 Audio/Video/External Clock 三种同步策略与阈值公式，设计解码/渲染/音频回调三线程与有界安全队列，剖析迷你播放器核心代码。
---

## 本章目标与前置知识

前七章一直在造零件：解封装、解码、缩放、重采样、编码、封装、切片。组装成播放器时，最后一道关卡是**时间**：视频帧有 PTS，音频有采样率，两者凭什么同时出现在眼前与耳边？答案不是“各按自己的节奏跑”，而是**选一个主时钟，让另一条流持续向它靠拢**。读完本章后，你应当能够：

- 用**独立晶振漂移、缓冲延迟、非公度帧长**三件事证明：只按各自 fps 与采样率播放，必然产生可感知的音画不同步，并手算 50 ppm 漂移在多长时间后越过阈值。
- 准确写出 **Audio Master、Video Master、External Clock** 三种同步策略的主时钟公式、比较量与修正动作，并用阈值区间判断何时等待、丢帧或重同步。
- 设计**追赶丢帧、保持上一帧、音频微调**三类平滑手段，理解 24 fps 内容在 60 Hz 屏幕上的 2:3 节奏与 judder 的来历。
- 画出**解封装、视频解码、音频解码、音频回调、渲染**多线程数据流，说明每一条有界队列的容量、阻塞策略、内存开销与关闭顺序。
- 读懂并运行纯 C 同步核心 `sync_core.c`，掌握 `player_core.c` 中 `FrameQueue`、`sdl_audio_callback`、`render_thread` 与 `sync_decide` 的配合。

**前置知识**：第 4 章的 `time_base`、PTS/DTS 与采样率、第 5 章的 `AVPacket` 引用计数、第 6 章的 `AVFrame` 与 `swr`/`FIFO`、第 7 章的 B 帧延迟，以及 C 语言线程、互斥锁与条件变量基础。

## 为什么“各播各的”必然不同步

很多初学者会想：“视频 30 fps 就每 33.33 ms 渲染一帧，音频 48 kHz 就每 21.33 ms 送 1024 个采样，不就同步了吗？”三个物理事实会很快击穿这个方案。

**第一，音视频由两套独立时钟驱动。** 视频的“秒”来自文件里的 PTS 时间基，靠软件定时器等待；音频的“秒”来自声卡晶振，按自己的速率把数字样本变成模拟波形。标称 48000 Hz 的晶振实际可能是 48002.4 Hz 或 47997.6 Hz，误差通常在 20～100 ppm（百万分之一）量级。设音频实际速率相对名义值的偏差为 $\epsilon$，经过时间 $t$ 后，音频时钟与理想时间的差为：

$$
\Delta(t) = \epsilon \cdot t
$$

代入数字：$\epsilon = 50\text{ ppm}$ 时，1 小时累积

$$
\Delta = 50 \times 10^{-6} \times 3600 = 0.18\text{ s} = 180\text{ ms}
$$

180 ms 在 30 fps 下相当于 $180 / 33.33 \approx 5.4$ 帧，早已远超“口型对不上”的阈值。100 ppm 更夸张：1 小时 360 ms。注意这还只是**两端晶振各自偏一点**的保守估计；播放器的系统定时器本身也有抖动与调度误差。

**第二，帧长不是公度的。** 视频帧时长 $T_v = 1/30 \approx 33.33\text{ ms}$，AAC 音频帧时长 $T_a = 1024/48000 \approx 21.33\text{ ms}$；两个周期之比不是有理整数倍，无论用 `sleep(33.33ms)` 还是 `sleep(21.33ms)` 自驱动，都会在若干帧后错位。更糟的是 `sleep()` 会累积调度延迟：线程晚唤醒 2 ms，若仍固定睡 33.33 ms，这 2 ms 就永久损失；连续 1000 帧就是 2 秒。正确做法永远是：**睡到绝对目标时刻**（基于主时钟计算还差多少），而不是“睡固定间隔”。

**第三，缓冲延迟制造初始偏移。** 就算两个晶振绝对精确，起播瞬间也未必对齐：音频设备通常预缓冲 4 个回调周期，$4 \times 1024/48000 \approx 85.3\text{ ms}$，这意味着音频要过 85 ms 才真正出声；视频解码器开启 2 个 B 帧时，第一帧可能要等 2 帧（约 66.7 ms）才吐出；MP4 的 AAC 还带 1024 个 priming 采样（约 21.3 ms）需要被编辑列表跳过。三者叠加，首帧就可能差出几十到上百毫秒。**同步必须在起播时对齐，而不是等播放中途“自然变好”。**

人耳对音画错位的容忍度并非对称。ITU-R BT.1359 给出的大致参考是：声音超前画面约 **45 ms** 即可被察觉，声音滞后画面约 **125 ms** 才明显被察觉；可接受范围约为声音超前 90 ms 到滞后 185 ms。工程上通常把 **±40～80 ms** 作为需要干预的边界。

```svg
<!-- caption: 图 8-1：两套独立时钟的漂移曲线——±50 ppm 下约 13.3 分钟就足以越过 ±40 ms 同步带 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a81" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- plot frame -->
  <rect x="70" y="40" width="690" height="200" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <!-- sync band -->
  <rect x="70" y="120" width="690" height="40" fill="var(--svg-green-soft)"/>
  <line x1="70" y1="120" x2="760" y2="120" stroke="var(--svg-green)" stroke-width="1" stroke-dasharray="4,3"/>
  <line x1="70" y1="160" x2="760" y2="160" stroke="var(--svg-green)" stroke-width="1" stroke-dasharray="4,3"/>

  <!-- axes -->
  <line x1="70" y1="240" x2="760" y2="240" stroke="var(--svg-muted)" stroke-width="1.2" marker-end="url(#a81)"/>
  <line x1="70" y1="240" x2="70" y2="40" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="34" y="140" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle" transform="rotate(-90 34 140)">音频时钟 − 视频 PTS (ms)</text>
  <text x="415" y="276" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">播放时间 (min)</text>

  <!-- y ticks -->
  <g font-size="10" fill="var(--svg-muted)" text-anchor="end">
    <text x="62" y="44">+200</text>
    <text x="62" y="94">+100</text>
    <text x="62" y="144">0</text>
    <text x="62" y="194">−100</text>
    <text x="62" y="244">−200</text>
  </g>
  <g stroke="var(--svg-border)" stroke-dasharray="3,3">
    <line x1="70" y1="90" x2="760" y2="90"/>
    <line x1="70" y1="190" x2="760" y2="190"/>
  </g>

  <!-- x ticks -->
  <g font-size="10" fill="var(--svg-muted)" text-anchor="middle">
    <text x="70" y="258">0</text>
    <text x="185" y="258">10</text>
    <text x="300" y="258">20</text>
    <text x="415" y="258">30</text>
    <text x="530" y="258">40</text>
    <text x="645" y="258">50</text>
    <text x="752" y="258">60</text>
  </g>

  <!-- lines -->
  <line x1="70" y1="140" x2="760" y2="50" stroke="var(--svg-accent)" stroke-width="2.4"/>
  <line x1="70" y1="140" x2="760" y2="230" stroke="var(--svg-amber)" stroke-width="2.4"/>
  <line x1="223" y1="120" x2="223" y2="160" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="223" y="112" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">13.3 min 越界</text>

  <text x="600" y="64" fill="var(--svg-accent)" font-size="10.8" font-weight="bold" text-anchor="end">音频快 50 ppm：视频落后 → DROP</text>
  <text x="700" y="232" fill="var(--svg-amber)" font-size="10.8" font-weight="bold" text-anchor="end">音频慢 50 ppm：视频超前 → WAIT</text>
  <text x="720" y="136" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="end">±40 ms 带内不动作</text>

  <!-- bottom notes -->
  <rect x="24" y="286" width="366" height="58" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="38" y="306" fill="var(--svg-ink)" font-size="10.5" font-weight="bold">越界时间 = 阈值 ÷ 漂移率：40 ms ÷ 50 ppm = 800 s</text>
  <text x="38" y="324" fill="var(--svg-muted)" font-size="10.2">30 fps 下 40 ms ≈ 1.2 帧；丢 1 帧回收 33.3 ms，之后约每 666.7 s 再丢 1 帧</text>
  <text x="38" y="339" fill="var(--svg-muted)" font-size="10.2">50 ppm 的 1 小时约丢 5 帧，而不是“随机卡顿”</text>

  <rect x="410" y="286" width="366" height="58" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="424" y="306" fill="var(--svg-amber)" font-size="10.5" font-weight="bold">初始偏移另算：音频 4×1024 缓冲 ≈ 85.3 ms</text>
  <text x="424" y="324" fill="var(--svg-ink)" font-size="10.2">视频 B 帧延迟 2 帧 ≈ 66.7 ms；AAC priming ≈ 21.3 ms</text>
  <text x="424" y="339" fill="var(--svg-muted)" font-size="10.2">三者可能部分抵消，但绝不能假设会抵消</text>
</svg>
```

把三种误差分清楚：**漂移**是时间的函数，需要持续反馈；**初始偏移**是起播常数，需要对一次；**抖动**是随机波动，需要缓冲与阈值滞回吸收。把漂移当抖动，会写出“越修越乱”的同步逻辑。

## 三种同步策略与阈值公式

同步的本质是选一个**主时钟（Master Clock）**，让另一条流去追它：音频播放进度、视频呈现进度或系统单调时钟，分别对应 Audio Master、Video Master 与 External Clock。

### Audio Master：默认且最常用

以音频为主时钟（ffplay 默认）：音频连续，丢一帧或改速度会被人耳抓住；视频离散，少显示一帧或让上一帧多停 30 ms 往往难以察觉。主时钟由已播放的音频采样数计算：

$$
M(t) = P_0 + \frac{n_{\text{played}}(t)}{f_s}
$$

其中 $P_0$ 是当前音频段首采样的 PTS（秒），$n_{\text{played}}$ 是设备已经消费的采样帧数，$f_s$ 是采样率。若声卡内部还缓冲 $L_{\text{dev}}$ 秒的数据，真正出声时刻要减去 $L_{\text{dev}}$；忽略它会让视频稳定超前 20～80 ms。

对每个视频帧，计算其 PTS 与主时钟的差：

$$
\text{diff} = T_v - M(t)
$$

- $\text{diff} > 0$：**视频超前**（视频帧的呈现时刻晚于主时钟），应把当前帧压住，让上一帧多停留 `diff` 秒；
- $\text{diff} < 0$：**视频落后**，当前帧已经迟到；小落后直接立刻显示，大落后要丢帧追平；
- $\text{diff} = 0$：完美对齐，正常呈现。

具体阈值区间与动作如下（与本章 `sync_core.c` 完全一致）：

| 条件 | 动作 | 公式/说明 |
| --- | --- | --- |
| $\text{diff} > +40\text{ ms}$ | **WAIT**（保持上一帧） | 睡眠 `diff` 秒后再呈现当前帧，残差趋近 0 |
| $-40\text{ ms} \le \text{diff} \le +40\text{ ms}$ | **PLAY** | 带内视为同步，不做任何修正 |
| $-300\text{ ms} \le \text{diff} < -40\text{ ms}$ | **DROP** | 丢弃 $n$ 帧，$n = \left\lceil \frac{|\text{diff}| - 20\text{ ms}}{T_f} \right\rceil$，至少 1 帧 |
| $\text{diff} < -300\text{ ms}$ | **RESYNC** | 已落后太多，丢帧会让画面长时间冻结；跳转/seek 到主时钟附近的关键帧并清队列 |

为什么丢帧目标是 20 ms？视频帧只能以 $T_f$ 为步长回收；阈值 40 ms、目标 20 ms 时，丢 1 帧后残差 6.67 ms；目标设成 0 反而容易在“扔还是不扔”之间抖动。20 ms 是“追平即可”的留白。

```svg
<!-- caption: 图 8-2：以音频为主时钟的差值分区与动作——±40 ms 容差带、−300 ms 重同步线 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a82" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <text x="400" y="28" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">diff = T_video − M_master（视频相对音频主时钟的差值）</text>
  <line x1="40" y1="56" x2="765" y2="56" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#a82)"/>
  <text x="40" y="50" fill="var(--svg-muted)" font-size="10">更小 / 视频落后</text>
  <text x="760" y="50" fill="var(--svg-muted)" font-size="10" text-anchor="end">更大 / 视频超前</text>

  <!-- RESYNC -->
  <rect x="28" y="76" width="138" height="112" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="97" y="98" fill="var(--svg-rose)" font-size="12" font-weight="bold" text-anchor="middle">RESYNC</text>
  <text x="97" y="116" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">diff &lt; −300 ms</text>
  <text x="97" y="138" fill="var(--svg-ink)" font-size="10" text-anchor="middle">seek 到 master 附近</text>
  <text x="97" y="154" fill="var(--svg-ink)" font-size="10" text-anchor="middle">关键帧，清空队列</text>
  <text x="97" y="174" fill="var(--svg-rose)" font-size="10" font-weight="bold" text-anchor="middle">serial++ / 重置时钟</text>

  <!-- DROP -->
  <rect x="176" y="76" width="172" height="112" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="262" y="98" fill="var(--svg-amber)" font-size="12" font-weight="bold" text-anchor="middle">DROP</text>
  <text x="262" y="116" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">−300 ≤ diff &lt; −40 ms</text>
  <text x="262" y="138" fill="var(--svg-ink)" font-size="10" text-anchor="middle">n = ceil((|diff| − 20 ms) / T_f)</text>
  <text x="262" y="156" fill="var(--svg-ink)" font-size="10" text-anchor="middle">丢弃 n 帧，残差落在</text>
  <text x="262" y="174" fill="var(--svg-amber)" font-size="10" font-weight="bold" text-anchor="middle">[−20 ms, 0) 内</text>

  <!-- PLAY -->
  <rect x="358" y="76" width="206" height="112" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="461" y="98" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">PLAY</text>
  <text x="461" y="116" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">−40 ≤ diff ≤ +40 ms</text>
  <text x="461" y="142" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">正常呈现当前帧</text>
  <text x="461" y="164" fill="var(--svg-green)" font-size="10.2" font-weight="bold" text-anchor="middle">带内不折腾：任何修正都是成本</text>

  <!-- WAIT -->
  <rect x="574" y="76" width="198" height="112" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="673" y="98" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">WAIT</text>
  <text x="673" y="116" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">diff &gt; +40 ms</text>
  <text x="673" y="142" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">睡眠 diff 秒后再呈现</text>
  <text x="673" y="164" fill="var(--svg-accent)" font-size="10.2" font-weight="bold" text-anchor="middle">保持上一帧，残差 → 0</text>

  <!-- threshold labels -->
  <text x="170" y="70" fill="var(--svg-muted)" font-size="10" text-anchor="middle">−300 ms</text>
  <text x="352" y="70" fill="var(--svg-muted)" font-size="10" text-anchor="middle">−40 ms</text>
  <text x="568" y="70" fill="var(--svg-muted)" font-size="10" text-anchor="middle">+40 ms</text>

  <!-- pseudo code -->
  <rect x="28" y="202" width="744" height="38" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="400" y="217" fill="var(--svg-ink)" font-size="10.8" font-weight="bold" text-anchor="middle" font-family="monospace">if (diff &gt; 0.040) WAIT; else if (diff &lt; -0.300) RESYNC;</text>
  <text x="400" y="232" fill="var(--svg-ink)" font-size="10.8" font-weight="bold" text-anchor="middle" font-family="monospace">else if (diff &lt; -0.040) DROP(n); else PLAY;</text>

  <!-- hand calc -->
  <rect x="28" y="252" width="744" height="40" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="400" y="268" fill="var(--svg-amber)" font-size="10.5" font-weight="bold" text-anchor="middle">手算：diff = −120 ms、T_f = 33.33 ms → n = ceil((120 − 20) / 33.33) = 3</text>
  <text x="400" y="284" fill="var(--svg-ink)" font-size="10.3" text-anchor="middle">残差 = −120 + 3 × 33.33 = −20 ms，恰好回到带内</text>

  <text x="400" y="318" fill="var(--svg-muted)" font-size="10.3" text-anchor="middle">阈值不是物理常数：互动直播常取 20～40 ms，点播可放宽到 80 ms；关键是带内不动作、带外一次追平、超大误差才重同步</text>
  <text x="400" y="338" fill="var(--svg-muted)" font-size="10.2" text-anchor="middle">滞回原则：开始修正的阈值（40 ms）应大于停止/目标阈值（20 ms），否则会在边界附近反复丢帧与等待</text>
</svg>
```

### Video Master 与 External Clock

**Video Master** 以视频呈现时刻为主时钟：$M_v$ 为当前显示帧的 PTS 加自该帧呈现以来的时间。音频向视频靠拢只有两类手段：

1. **微调速度**：用 `swr_set_compensation(swr, sample_delta, compensation_distance)` 在接下来的 `compensation_distance` 个输出采样内均匀增删 `sample_delta` 个采样，把误差摊薄，听感只是轻微变调。限度是：速度变化 1% 约带来 $1200\log_2(1.01) \approx 17.2$ 音分（cents）的音高偏移，已经接近可察觉；工程上通常把瞬时调整限制在 0.5% 以内（约 8.6 音分）。
2. **粗调丢/插**：误差超过几十毫秒时，直接丢弃或插入整帧音频（AAC 一帧 21.33 ms）。整帧丢弃会有“咔哒”声，需要交叉淡入淡出；插入静音会被听成小停顿。因此 Video Master 更适合无音频或视频必须绝对准时的场景（录屏、监视器、逐帧分析）。

**External Clock** 以系统单调时钟为主时钟：

$$
M_{\text{ext}}(t) = \frac{\text{now}_{\mu s} - t_0}{10^6} + \text{offset}
$$

`av_gettime_relative()` 提供单调时间，不受系统校时跳变影响；`av_gettime()` 返回墙上时间，可能被 NTP 前后调整，不适合做播放主时钟。External Clock 适合无音频直播、多路同步与 PTP/NTP 对齐，音频与视频都作为从流；offset 起播时用首帧 PTS 对齐一次，运行中若发现流与墙钟漂移（如采集卡与服务器差 50 ppm），应缓慢调整 offset 或重新采样，不能频繁跳变。

| 策略 | 主时钟公式 | 视频如何追 | 音频如何追 | 典型场景 |
| --- | --- | --- | --- | --- |
| **Audio Master** | $M = P_0 + n_{\text{played}}/f_s$ | 等待（保持帧）或丢帧 | 不追（主时钟） | 点播、直播、默认方案 |
| **Video Master** | $M_v = T_{\text{frame}} + \text{elapsed}$ | 不追（主时钟） | `swr_set_compensation` 微调或整帧丢/插 | 无音频、录屏、逐帧分析 |
| **External Clock** | $M = (\text{now} - t_0)/10^6 + \text{offset}$ | 等待/丢帧 | 重采样或丢/插 | 多路同步、专业直播、PTP/NTP 对齐 |

> [!NOTE]
> 真实播放器常混合使用：默认 Audio Master；音频欠载时临时切 External Clock 或冻结时钟；落后超过 300 ms 直接 seek 重同步；直播宁可丢帧保延迟。**策略可切换，但同一时刻只能有一个主时钟。**

## 追赶丢帧与重复帧平滑

同步修正最怕“修过头”：每帧都把误差压到 0，会得到一帧丢、一帧等的“抽搐”。平滑的关键是**阈值滞回 + 批量追平 + 至少保持一个帧周期**。

### 视频落后：丢帧追赶

当 $\text{diff} < -40\text{ ms}$ 时，当前帧已经晚了，继续正常显示只会让滞后累积。按

$$
n = \left\lceil \frac{|\text{diff}| - 20\text{ ms}}{T_f} \right\rceil
$$

丢弃 $n$ 帧（至少 1 帧），使残差落入 $[-20\text{ ms}, 0)$。例如 30 fps 下：

- $\text{diff} = -50\text{ ms}$：$n = \lceil 30/33.33 \rceil = 1$，残差 $-16.7\text{ ms}$；
- $\text{diff} = -120\text{ ms}$：$n = \lceil 100/33.33 \rceil = 3$，残差 $-20\text{ ms}$；
- $\text{diff} = -400\text{ ms}$：$n = \lceil 380/33.33 \rceil = 12$，但 12 帧 = 400 ms 的画面空白已经不可接受，应直接走 RESYNC。

丢帧应发生在**渲染层**，而不是解码层：B/P 帧是后续帧的参考，随便不解码会破坏参考链；解码线程仍要完整解出，渲染线程选择不显示即可。落后极多时可跳过解码到下一个关键帧，但那是性能优化，不是同步正确性的前提。

### 视频超前：保持上一帧（显示意义上的重复）

当 $\text{diff} > +40\text{ ms}$ 时，视频帧还没到该显示的时刻。最简单也最稳的做法是**保持上一帧**，等待 `diff` 秒后再呈现当前帧；上一帧多停 50 ms，通常只是极轻微停顿，远好于丢帧的跳跃。

这也回答了“重复帧”的定位：**在 Audio Master 下，重复帧主要用于吸收视频超前；在显示刷新节奏下，重复帧用于把低帧率内容适配到高刷新率**。例如 24 fps 电影在 60 Hz 屏幕上，每帧平均要占 $60/24 = 2.5$ 个刷新周期，只能按 2、3、2、3……交替分配；某些帧显示 2 个刷新（33.3 ms），某些帧显示 3 个刷新（50 ms）。帧间节奏在 2:3 之间摇摆，这就是 **2:3 pulldown 与 judder**。`sync_core.c` 的 `cadence_demo()` 会打印这个序列；它不是音画同步错误，而是内容帧率与刷新率不公度的固有现象，VRR 或 24p 模式才能消除。

### 音频侧：能不动就不动

在 Audio Master 下音频不动；在 Video Master 或 External Clock 下，音频的修正优先级是：**小幅重采样补偿 > 整帧丢/插 > 静音插入**。音频欠载时，声卡回调只能用静音填满；若时钟照样前进，视频会跟着“听到的静音”走，等数据恢复时音频已经落后。正确做法是把欠载计入统计，并在连续欠载时暂停视频渲染、重新预缓冲，或做一次小范围重同步。**永远不要在音频回调里补零后假装什么都没发生。**

## 播放器线程架构：解码、渲染、音频回调与有界安全队列

把策略落成播放器，核心是**视频解码、渲染、音频回调**三线程；解封装与音频解码作为上游工作线程，通过有界队列与核心解耦，任何一环变慢都不会瞬间压垮全系统。

```svg
<!-- caption: 图 8-3：迷你播放器多线程数据流——PacketQueue、FrameQueue、AudioRing 与音频主时钟 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a83" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a83g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="a83m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <text x="16" y="42" fill="var(--svg-muted)" font-size="10.5" font-weight="bold">① 视频链路</text>

  <rect x="16" y="50" width="100" height="46" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="66" y="69" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">解封装线程</text>
  <text x="66" y="85" fill="var(--svg-muted)" font-size="10" text-anchor="middle">av_read_frame</text>

  <rect x="136" y="50" width="120" height="46" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="196" y="69" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">PacketQueue</text>
  <text x="196" y="85" fill="var(--svg-ink)" font-size="10" text-anchor="middle">≤256 包 / 2 s</text>

  <rect x="276" y="50" width="110" height="46" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="331" y="69" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">视频解码线程</text>
  <text x="331" y="85" fill="var(--svg-muted)" font-size="10" text-anchor="middle">send/receive</text>

  <rect x="406" y="50" width="110" height="46" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="461" y="69" fill="var(--svg-teal)" font-size="10.5" font-weight="bold" text-anchor="middle">FrameQueue</text>
  <text x="461" y="85" fill="var(--svg-ink)" font-size="10" text-anchor="middle">4 帧</text>

  <rect x="536" y="50" width="100" height="46" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="586" y="69" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">渲染线程</text>
  <text x="586" y="85" fill="var(--svg-muted)" font-size="10" text-anchor="middle">wait / drop</text>

  <rect x="656" y="50" width="124" height="46" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="718" y="69" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">屏幕 / 纹理</text>
  <text x="718" y="85" fill="var(--svg-muted)" font-size="10" text-anchor="middle">vsync 呈现</text>

  <line x1="116" y1="73" x2="134" y2="73" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>
  <line x1="256" y1="73" x2="274" y2="73" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>
  <line x1="386" y1="73" x2="404" y2="73" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>
  <line x1="516" y1="73" x2="534" y2="73" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>
  <line x1="636" y1="73" x2="654" y2="73" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>

  <text x="16" y="142" fill="var(--svg-muted)" font-size="10.5" font-weight="bold">② 音频链路</text>

  <rect x="276" y="150" width="110" height="46" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="331" y="169" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">音频解码线程</text>
  <text x="331" y="185" fill="var(--svg-muted)" font-size="10" text-anchor="middle">send/receive</text>

  <rect x="406" y="150" width="110" height="46" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="461" y="169" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">SwrContext</text>
  <text x="461" y="185" fill="var(--svg-muted)" font-size="10" text-anchor="middle">FLTP→S16 48k</text>

  <rect x="536" y="150" width="110" height="46" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="591" y="169" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">AudioRing</text>
  <text x="591" y="185" fill="var(--svg-ink)" font-size="10" text-anchor="middle">200 ms</text>

  <rect x="666" y="150" width="110" height="46" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="721" y="169" fill="var(--svg-amber)" font-size="10.5" font-weight="bold" text-anchor="middle">音频回调 → 声卡</text>
  <text x="721" y="185" fill="var(--svg-ink)" font-size="10" text-anchor="middle">1024 帧 / 21.3 ms</text>

  <path d="M 196 96 L 196 120 L 300 120 L 300 148" fill="none" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a83)"/>
  <text x="246" y="114" fill="var(--svg-muted)" font-size="10">音频包</text>
  <line x1="386" y1="173" x2="404" y2="173" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>
  <line x1="516" y1="173" x2="534" y2="173" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>
  <line x1="646" y1="173" x2="664" y2="173" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a83)"/>

  <text x="16" y="252" fill="var(--svg-muted)" font-size="10.5" font-weight="bold">③ 控制与主时钟</text>

  <rect x="16" y="260" width="220" height="46" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="126" y="279" fill="var(--svg-ink)" font-size="10.5" font-weight="bold" text-anchor="middle">主线程：seek / 暂停 / 退出</text>
  <text x="126" y="295" fill="var(--svg-muted)" font-size="10" text-anchor="middle">serial++ · flush · abort</text>

  <path d="M 226 260 L 226 100" fill="none" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4,3" marker-end="url(#a83m)"/>

  <rect x="640" y="260" width="140" height="46" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="710" y="279" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">音频时钟 M(t)</text>
  <text x="710" y="295" fill="var(--svg-ink)" font-size="10" text-anchor="middle">P₀ + samples / 48000</text>

  <path d="M 721 196 L 721 258" fill="none" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#a83g)"/>
  <text x="714" y="240" fill="var(--svg-green)" font-size="10" text-anchor="end">samples_played</text>
  <path d="M 650 260 L 650 120 L 590 120 L 590 98" fill="none" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#a83g)"/>
  <text x="608" y="136" fill="var(--svg-green)" font-size="10.2" font-weight="bold" text-anchor="middle">master clock</text>

  <rect x="24" y="318" width="752" height="36" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="400" y="333" fill="var(--svg-ink)" font-size="10.2" text-anchor="middle">满队列阻塞生产者，把压力反推给上游；音频回调只做 ring_read + 补静音 + 推进时钟，绝不 malloc 或调用 FFmpeg</text>
  <text x="400" y="347" fill="var(--svg-muted)" font-size="10" text-anchor="middle">seek 顺序：暂停音频 → 清 Packet/Frame 队列与 AudioRing → avcodec_flush_buffers → 重置时钟与 serial → 从关键帧重新解码</text>
</svg>
```

### 每条队列的容量与职责

| 队列 | 元素 | 建议容量 | 满时策略 | 作用与代价 |
| --- | --- | --- | --- | --- |
| **PacketQueue** | `AVPacket`（引用计数） | 256 包或约 2 s | demux 线程阻塞等待 | 削峰解耦；2 s @ 10 Mbps ≈ 2.5 MB |
| **FrameQueue** | `AVFrame`（解码后原始帧） | 4 帧 | 解码线程阻塞等待 | 平滑渲染抖动；1080p YUV420p 单帧约 3.0 MiB，4 帧约 12 MiB |
| **AudioRing** | S16 / 2ch 采样帧 | 200 ms（48 kHz 下 9600 帧） | 音频解码线程短暂等待 | 吸收回调抖动；9600 × 2 × 2 = 38,400 B |
| **设备缓冲** | 声卡内部 | 由 `SDL_OpenAudioDevice` 决定 | 硬件消费 | 增加输出延迟，时钟需扣除 |

这些容量不是拍脑袋定的，而是**延迟预算**的一部分：未消费的数据就是端到端延迟。2 秒的包缓冲、133 ms 的帧缓冲、200 ms 的音频环，再加设备缓冲，总延迟可能接近 2.5 秒——点播无所谓，互动直播就太迟。直播场景应把 PacketQueue 压到 0.3～0.5 秒、FrameQueue 压到 2～3 帧，并接受更高的欠载风险。

### 队列安全与锁纪律

1. **入队/出队用 `move_ref`，不做结构体浅拷贝**：`av_packet_move_ref`/`av_frame_move_ref` 零拷贝转移所有权，避免 Double Free；元素预分配，锁内不 `malloc`。
2. **锁内只做指针搬运与计数**，绝不在持锁时解码、缩放、写文件或 `fwrite`；否则消费者会被生产者拖死。
3. **`abort` + `pthread_cond_broadcast`**：退出或 seek 时置位并唤醒所有等待者，让 `pop/push` 立即返回；只设标志不广播，线程可能卡死在 `cond_wait`。
4. **`serial` 代际号**：seek 后 `serial++`，旧代帧即使在队列里残留，也会被渲染线程识别并丢弃；配合清队列，二者缺一不可（清队列防内存堆积，serial 防竞态漏网）。
5. **音频回调是硬实时区**：不能 `malloc`、`fwrite`、拿大锁或调用 `swr_convert`；只做 `ring_read`、补静音与短锁/原子更新时钟；环用 SPSC 无锁实现。
6. **时钟读写的可见性**：`samples_played`、`clock_base` 由回调与 seek 线程修改，视频线程频繁读取。用互斥锁保护（临界区只做加法）或 C11 原子；不要用普通 `double` 裸读写，数据竞争是未定义行为。

### Seek、EOF 与退出顺序

一次正确的 seek 大致是：**暂停音频设备 → 置 abort/serial → 清空 PacketQueue、FrameQueue → `avcodec_flush_buffers` → 清空 AudioRing、重置音频时钟基准与累计采样 → `av_seek_frame`（或 `avformat_seek_file`）到目标前最近的关键帧 → 恢复解码与音频设备**。seek 后从关键帧开始解码，但渲染线程要等到 PTS 接近目标时间才显示，否则会先闪出“目标之前”的画面。

EOF 的收尾则相反：解封装读到 `AVERROR_EOF`，解码线程发送 `NULL` 排空；视频帧队列排空后渲染线程退出；音频环播放完后关闭设备；最后统一 `join` 线程、释放队列与 FFmpeg 上下文。**关闭顺序错了（先释放队列再停线程）就会在退出瞬间崩溃**。

## 迷你播放器核心代码剖析

为了验证同步逻辑，先把平台无关部分抽成 `sync_core.c`：阈值决策 `sync_decide()`、音频 SPSC 环形缓冲 `AudioRing`、一小时漂移仿真、24 fps/60 Hz 节奏与环形缓冲满/欠载测试；它不依赖 FFmpeg/SDL，任何 C11 环境可运行。

```c
/* sync_core.c —— 同步决策、音频环形队列与漂移仿真（纯 C11，无 FFmpeg/SDL 依赖）
 * 构建：gcc -O2 -std=c11 -Wall -Wextra sync_core.c -lm -o sync_core
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <stdatomic.h>
#include <math.h>

#define SYNC_BAND       0.040   /* |diff| ≤ 40 ms：视为同步 */
#define SYNC_DROP_BAND  0.020   /* 追帧后希望残差落在 ±20 ms 内 */
#define SYNC_RESYNC_LIMIT 0.300 /* 落后超过 300 ms：就地重同步 */
#define RING_SECONDS    0.200   /* 音频环形缓冲目标容量：200 ms */
#define RING_FRAMES     9600    /* 0.2 s × 48000 Hz，立体声 */

typedef enum {
    SYNC_PLAY, SYNC_WAIT, SYNC_DROP, SYNC_RESYNC
} SyncAction;

typedef struct {
    SyncAction action;
    double sleep_s;     /* SYNC_WAIT：呈现当前帧前应等待的秒数 */
    int drop;           /* SYNC_DROP：应丢弃的帧数 */
    double diff;        /* 诊断：video_pts - master_clock */
} SyncDecision;

/* video_pts 与 master_clock 均为秒；frame_dur 为当前帧的显示时长 */
static SyncDecision sync_decide(double video_pts, double master_clock, double frame_dur)
{
    SyncDecision d;
    memset(&d, 0, sizeof(d));
    d.action = SYNC_PLAY;
    d.diff = video_pts - master_clock;

    if (d.diff > SYNC_BAND) {
        d.action = SYNC_WAIT;
        d.sleep_s = d.diff;
    } else if (d.diff < -SYNC_RESYNC_LIMIT) {
        d.action = SYNC_RESYNC;
    } else if (d.diff < -SYNC_BAND) {
        d.action = SYNC_DROP;
        d.drop = (int)ceil((-d.diff - SYNC_DROP_BAND) / frame_dur);
        if (d.drop < 1)
            d.drop = 1;
    }
    return d;
}

/* ---------- 音频环形缓冲：单生产者（音频线程）单消费者（声卡回调） ---------- */
typedef struct {
    int16_t *buf;       /* 立体声交错：L R L R ... */
    size_t   cap;       /* 容量，单位：帧（每帧 2 个 int16） */
    _Atomic size_t rd;  /* 已消费帧计数（单调递增；只由消费者写） */
    _Atomic size_t wr;  /* 已生产帧计数（单调递增；只由生产者写） */
} AudioRing;

static int ring_init(AudioRing *r, size_t cap_frames)
{
    memset(r, 0, sizeof(*r));
    r->buf = calloc(cap_frames * 2, sizeof(int16_t));
    if (!r->buf)
        return -1;
    r->cap = cap_frames;
    atomic_init(&r->rd, 0);
    atomic_init(&r->wr, 0);
    return 0;
}

static void ring_free(AudioRing *r)
{
    free(r->buf);
    memset(r, 0, sizeof(*r));
}

static size_t ring_avail(const AudioRing *r)
{
    size_t w = atomic_load_explicit(&r->wr, memory_order_acquire);
    size_t d = atomic_load_explicit(&r->rd, memory_order_acquire);
    return w - d;
}

/* 返回实际写入帧数；空间不足时只写一部分，由调用方决定阻塞/丢弃 */
static size_t ring_write(AudioRing *r, const int16_t *src, size_t frames)
{
    size_t w = atomic_load_explicit(&r->wr, memory_order_relaxed);
    size_t d = atomic_load_explicit(&r->rd, memory_order_acquire);
    size_t space = r->cap - (w - d);
    size_t n = frames < space ? frames : space;
    for (size_t i = 0; i < n; i++) {
        size_t idx = ((w + i) % r->cap) * 2;
        r->buf[idx]     = src[2 * i];
        r->buf[idx + 1] = src[2 * i + 1];
    }
    atomic_store_explicit(&r->wr, w + n, memory_order_release);
    return n;
}

/* 声卡回调读取：数据不足时补静音，返回实际读到的有效帧数（未填满部分为 0） */
static size_t ring_read(AudioRing *r, int16_t *dst, size_t frames)
{
    size_t w = atomic_load_explicit(&r->wr, memory_order_acquire);
    size_t d = atomic_load_explicit(&r->rd, memory_order_relaxed);
    size_t avail = w - d;
    size_t n = frames < avail ? frames : avail;
    for (size_t i = 0; i < n; i++) {
        size_t idx = ((d + i) % r->cap) * 2;
        dst[2 * i]     = r->buf[idx];
        dst[2 * i + 1] = r->buf[idx + 1];
    }
    if (n < frames)
        memset(dst + 2 * n, 0, (frames - n) * 2 * sizeof(int16_t));
    atomic_store_explicit(&r->rd, d + n, memory_order_release);
    return n;
}

/* ---------- 仿真：音频主时钟下，30 fps 视频播放 1 小时 ---------- */
typedef struct {
    const char *name;
    int    fps;
    double seconds;
    double ppm;         /* 音频时钟相对理想帧率的漂移：+50 表示快 50 ppm */
    double stall_at;    /* 在该视频时间注入一次卡顿；< 0 表示不注入 */
    double stall_s;
} SimConfig;

static void simulate(const SimConfig *cfg)
{
    const double frame_dur = 1.0 / cfg->fps;
    const double rate = 1.0 + cfg->ppm * 1e-6;   /* 音频时钟每墙钟秒走过的秒数 */
    const long long total = (long long)llround(cfg->seconds * cfg->fps);

    double master = 0.0;
    long long k = 0, presented = 0, dropped = 0, waits = 0, resyncs = 0;
    double wait_total = 0.0;
    int stall_done = 0;

    printf("\n[场景] %s（%.0f ppm, %.0f s, %d fps）\n",
           cfg->name, cfg->ppm, cfg->seconds, cfg->fps);

    while (k < total) {
        double pts = k * frame_dur;

        if (!stall_done && cfg->stall_at >= 0.0 && pts >= cfg->stall_at) {
            master += cfg->stall_s;
            stall_done = 1;
            printf("  [注入] 视频线程卡顿 %.0f ms，音频时钟继续前进\n",
                   cfg->stall_s * 1000.0);
        }

        SyncDecision d = sync_decide(pts, master, frame_dur);

        switch (d.action) {
        case SYNC_WAIT:
            waits++;
            wait_total += d.sleep_s;
            master += d.sleep_s;
            presented++; k++;
            master += frame_dur * rate;
            break;

        case SYNC_DROP:
            dropped += d.drop;
            printf("  [DROP] t=%.3f s：丢弃 %d 帧，diff=%.1f ms\n",
                   master, d.drop, d.diff * 1000.0);
            k += d.drop;
            break;

        case SYNC_RESYNC:
            resyncs++;
            printf("  [RESYNC] t=%.3f s：diff=%.1f ms，跳转对齐\n",
                   master, d.diff * 1000.0);
            k = (long long)ceil(master / frame_dur);
            if (k < 0)
                k = 0;
            break;

        case SYNC_PLAY:
        default:
            presented++; k++;
            master += frame_dur * rate;
            break;
        }
    }

    printf("  => 呈现 %ld 帧，丢弃 %ld 帧，WAIT %ld 次（共 %.1f ms），RESYNC %ld 次\n",
           (long)presented, (long)dropped, (long)waits,
           wait_total * 1000.0, (long)resyncs);
}

/* ---------- 24 fps 内容在 60 Hz 屏幕上的 2:3 节奏 ---------- */
static void cadence_demo(void)
{
    int acc = 0;
    printf("\n[场景] 24 fps 内容在 60 Hz 屏幕上的每帧刷新次数（2:3 pulldown）\n  ");
    for (int i = 0; i < 12; i++) {
        acc += 60;
        printf("%d%s", acc / 24, i == 11 ? "\n" : " ");
        acc %= 24;
    }
}

int main(void)
{
    SimConfig a = { "音频时钟快 50 ppm", 30, 3600.0,  50.0, -1.0, 0.0 };
    SimConfig b = { "音频时钟慢 50 ppm", 30, 3600.0, -50.0, -1.0, 0.0 };
    SimConfig c = { "音频时钟 0 ppm + 视频卡顿 400 ms", 30, 60.0, 0.0, 10.0, 0.400 };

    simulate(&a);
    simulate(&b);
    simulate(&c);
    cadence_demo();

    printf("\n[场景] 音频环形缓冲（%d 帧 = %.0f ms）满/欠载行为\n",
           RING_FRAMES, RING_SECONDS * 1000.0);
    AudioRing ring;
    if (ring_init(&ring, RING_FRAMES) != 0)
        return 1;

    int16_t in[2 * 1024];
    for (int i = 0; i < 1024; i++) {
        in[2 * i]     = (int16_t)(i * 8);
        in[2 * i + 1] = (int16_t)(-i * 8);
    }
    size_t w1 = ring_write(&ring, in, 1024);
    size_t w2 = ring_write(&ring, in, 1024);
    int16_t out[2 * 2048];
    size_t r1 = ring_read(&ring, out, 512);
    size_t r2 = ring_read(&ring, out, 2048);   /* 只剩 1536 帧，缺的 512 帧补静音 */
    printf("  写入 %lu + %lu 帧；读 512 帧得 %lu；再读 2048 帧得 %lu（欠载 512 帧已补静音）\n",
           (unsigned long)w1, (unsigned long)w2,
           (unsigned long)r1, (unsigned long)r2);
    printf("  队列剩余 %lu 帧；容量 9600 帧 × 2ch × 2B = %d B\n",
           (unsigned long)ring_avail(&ring), RING_FRAMES * 2 * 2);
    ring_free(&ring);
    return 0;
}
```

编译运行：

```bash
gcc -O2 -std=c11 -Wall -Wextra sync_core.c -lm -o sync_core
./sync_core
```

预期输出如下（关键数字都能由公式复算）：

```text
[场景] 音频时钟快 50 ppm（50 ppm, 3600 s, 30 fps）
  [DROP] t=800.073 s：丢弃 1 帧，diff=-40.0 ms
  [DROP] t=1466.740 s：丢弃 1 帧，diff=-40.0 ms
  [DROP] t=2133.440 s：丢弃 1 帧，diff=-40.0 ms
  [DROP] t=2800.140 s：丢弃 1 帧，diff=-40.0 ms
  [DROP] t=3466.840 s：丢弃 1 帧，diff=-40.0 ms
  => 呈现 107995 帧，丢弃 5 帧，WAIT 0 次（共 0.0 ms），RESYNC 0 次

[场景] 音频时钟慢 50 ppm（-50 ppm, 3600 s, 30 fps）
  => 呈现 108000 帧，丢弃 0 帧，WAIT 4 次（共 160.0 ms），RESYNC 0 次

[场景] 音频时钟 0 ppm + 视频卡顿 400 ms（0 ppm, 60 s, 30 fps）
  [注入] 视频线程卡顿 400 ms，音频时钟继续前进
  [RESYNC] t=10.400 s：diff=-400.0 ms，跳转对齐
  => 呈现 1788 帧，丢弃 0 帧，WAIT 0 次（共 0.0 ms），RESYNC 1 次

[场景] 24 fps 内容在 60 Hz 屏幕上的每帧刷新次数（2:3 pulldown）
  2 3 2 3 2 3 2 3 2 3 2 3

[场景] 音频环形缓冲（9600 帧 = 200 ms）满/欠载行为
  写入 1024 + 1024 帧；读 512 帧得 512；再读 2048 帧得 1536（欠载 512 帧已补静音）
  队列剩余 0 帧；容量 9600 帧 × 2ch × 2B = 38400 B
```

50 ppm 时音频时钟变快，视频相对落后，第一次在 800 s 越过 −40 ms，丢 1 帧回收 33.33 ms；追平后残差约 −6.67 ms，之后每累积 33.33 ms（约 666.7 s）再丢 1 帧，1 小时共 5 帧。−50 ppm 时视频超前，1 小时出现 4 次等待，累计 160 ms。卡顿 400 ms 超过 −300 ms 重同步线，直接跳到 10.4 s 附近；60 秒流因此呈现 1788 帧（跳过 12 帧）。

### 线程骨架：队列、音频回调与渲染线程

下面的 `player_core.c` 是核心节选：复用 `AudioRing` 与 `sync_decide()`，补上 `FrameQueue`、音频回调、时钟与渲染线程。SDL 纹理与 FFmpeg 解码循环省略，但同步和队列主干完整；`PacketQueue` 与 `FrameQueue` 同构，元素换成 `AVPacket`、用 `av_packet_move_ref`，故不再重复。

```c
/* player_core.c —— 迷你播放器核心：有界帧队列、音频回调与视频同步线程（节选）
 * 复用 sync_core.c 的 AudioRing、ring_read、ring_write 与 sync_decide()；
 * 省略 SDL 窗口/纹理、FFmpeg 解码循环与事件循环。
 */
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <SDL2/SDL.h>
#include <libavcodec/avcodec.h>
#include <libavutil/time.h>

#define FRAMEQ_CAP 4

typedef struct {
    AVFrame *frames[FRAMEQ_CAP];
    int      serial[FRAMEQ_CAP];
    int      rd, wr, size;
    int      abort;
    pthread_mutex_t mtx;
    pthread_cond_t  cond;
} FrameQueue;

static void frameq_init(FrameQueue *q)
{
    memset(q, 0, sizeof(*q));
    for (int i = 0; i < FRAMEQ_CAP; i++)
        q->frames[i] = av_frame_alloc();
    pthread_mutex_init(&q->mtx, NULL);
    pthread_cond_init(&q->cond, NULL);
}

static void frameq_abort(FrameQueue *q)
{
    pthread_mutex_lock(&q->mtx);
    q->abort = 1;
    pthread_cond_broadcast(&q->cond);
    pthread_mutex_unlock(&q->mtx);
}

static void frameq_flush(FrameQueue *q)
{
    pthread_mutex_lock(&q->mtx);
    while (q->size > 0) {
        av_frame_unref(q->frames[q->rd]);
        q->rd = (q->rd + 1) % FRAMEQ_CAP;
        q->size--;
    }
    pthread_cond_broadcast(&q->cond);
    pthread_mutex_unlock(&q->mtx);
}

/* 阻塞入队：队列满时等消费者腾位；abort 时返回 -1 */
static int frameq_push(FrameQueue *q, AVFrame *src, int serial)
{
    pthread_mutex_lock(&q->mtx);
    while (q->size == FRAMEQ_CAP && !q->abort)
        pthread_cond_wait(&q->cond, &q->mtx);
    if (q->abort) {
        pthread_mutex_unlock(&q->mtx);
        return -1;
    }
    av_frame_unref(q->frames[q->wr]);
    av_frame_move_ref(q->frames[q->wr], src);
    q->serial[q->wr] = serial;
    q->wr = (q->wr + 1) % FRAMEQ_CAP;
    q->size++;
    pthread_cond_signal(&q->cond);
    pthread_mutex_unlock(&q->mtx);
    return 0;
}

/* 阻塞出队：dst 取得帧所有权，调用方用完需 av_frame_unref */
static int frameq_pop(FrameQueue *q, AVFrame *dst, int *serial)
{
    pthread_mutex_lock(&q->mtx);
    while (q->size == 0 && !q->abort)
        pthread_cond_wait(&q->cond, &q->mtx);
    if (q->size == 0 && q->abort) {
        pthread_mutex_unlock(&q->mtx);
        return -1;
    }
    av_frame_unref(dst);
    av_frame_move_ref(dst, q->frames[q->rd]);
    *serial = q->serial[q->rd];
    q->rd = (q->rd + 1) % FRAMEQ_CAP;
    q->size--;
    pthread_cond_signal(&q->cond);
    pthread_mutex_unlock(&q->mtx);
    return 0;
}

/* 音频输出状态：AudioRing 与 ring_read/ring_write 来自 sync_core.c */
typedef struct {
    AudioRing ring;          /* 解码线程写，声卡回调读（SPSC） */
    int       sample_rate;   /* 48000 */
    double    clock_base;    /* 当前音频段首采样的 PTS（秒） */
    int64_t   samples_played;
    int       underruns;
    pthread_mutex_t clock_mtx;
} AudioOut;

static double audio_clock(AudioOut *a)
{
    pthread_mutex_lock(&a->clock_mtx);
    double t = a->clock_base + (double)a->samples_played / a->sample_rate;
    pthread_mutex_unlock(&a->clock_mtx);
    return t;
}

/* SDL2 音频回调：不 malloc、不阻塞、不调用 FFmpeg；只读环 + 推进时钟 */
static void sdl_audio_callback(void *userdata, Uint8 *stream, int len)
{
    AudioOut *a = userdata;
    int16_t *out = (int16_t *)stream;
    size_t frames = (size_t)len / (2 * sizeof(int16_t));  /* S16 / 2ch */
    size_t got = ring_read(&a->ring, out, frames);        /* 不足部分补 0 */

    pthread_mutex_lock(&a->clock_mtx);
    a->samples_played += (int64_t)frames;                 /* 静音也占用设备时间 */
    if (got < frames)
        a->underruns++;
    pthread_mutex_unlock(&a->clock_mtx);
}

typedef struct {
    FrameQueue videoq;
    AudioOut   audio;
    AVStream  *video_st;
    atomic_int video_serial;
    atomic_int abort;
    int64_t    dropped;
    void      *render_ctx;    /* SDL 纹理等平台资源 */
} Player;

static void render_frame(Player *p, AVFrame *f)
{
    /* 实际工程：sws_scale → SDL_UpdateTexture → SDL_RenderCopy → SDL_RenderPresent */
    (void)p;
    (void)f;
}

static void *render_thread(void *arg)
{
    Player *p = arg;
    AVFrame *frame = av_frame_alloc();
    const double frame_dur = 1.0 / 30.0;   /* 可由 avg_frame_rate 精确算出 */

    if (!frame)
        return NULL;

    for (;;) {
        int serial = 0;
        if (frameq_pop(&p->videoq, frame, &serial) < 0)
            break;
        if (serial != atomic_load(&p->video_serial)) {   /* seek 遗留的旧帧 */
            av_frame_unref(frame);
            continue;
        }

        double pts = frame->best_effort_timestamp != AV_NOPTS_VALUE
                   ? frame->best_effort_timestamp * av_q2d(p->video_st->time_base)
                   : audio_clock(&p->audio);
        SyncDecision d = sync_decide(pts, audio_clock(&p->audio), frame_dur);

        if (d.action == SYNC_DROP) {
            int need = d.drop;
            while (need > 0) {
                p->dropped++;
                need--;
                av_frame_unref(frame);
                if (need == 0)
                    break;
                int s2 = 0;
                if (frameq_pop(&p->videoq, frame, &s2) < 0)
                    goto out;
                if (s2 != serial)
                    need++;               /* 旧代帧不计入本次追赶 */
            }
            continue;
        }

        if (d.action == SYNC_WAIT) {
            av_usleep((unsigned)(d.sleep_s * 1e6));
            if (atomic_load(&p->abort)) {
                av_frame_unref(frame);
                break;
            }
        } else if (d.action == SYNC_RESYNC) {
            p->dropped++;                  /* 生产环境：置 seek 请求并重置 serial */
            av_frame_unref(frame);
            continue;
        }

        render_frame(p, frame);            /* 在音频主时钟允许的时刻呈现 */
        av_frame_unref(frame);
    }

out:
    av_frame_free(&frame);
    return NULL;
}
```

把这段代码与前面的架构图对照，几个设计点就落了地：

- **`frameq_pop` 在队列空时阻塞**，渲染线程不需要忙等；`frameq_push` 在满时阻塞，解码线程自然形成背压。两者都用 `pthread_cond`，`abort` 时 `broadcast` 唤醒。
- **`serial` 过滤旧代帧**：seek 后主线程把 `video_serial` 加一，旧帧即使还在队列里也会被渲染线程丢掉；同时 `frameq_flush` 清空队列，防止内存堆积与“旧画面闪回”。
- **音频时钟由回调推进**，视频线程每帧读取 `audio_clock()`；`samples_played` 按设备实际消费的 `frames` 增加（包括补的静音），所以欠载不会让时钟停住。
- **`SYNC_WAIT` 在呈现前睡眠**，等价于让上一帧多停留；`SYNC_DROP` 批量丢帧并用 `need++` 跳过旧代帧；`SYNC_RESYNC` 在节选中简化为丢帧，生产实现应当通知主线程执行一次 seek。
- **`render_frame` 只做“呈现”**，不参与同步决策；同步逻辑在渲染前算好，渲染本身应尽量短（纹理更新 + 一次 `Present`），否则又会引入新的抖动。

实际工程还需要补齐三块胶水：**音频解码线程**把 PCM 重采样到 48 kHz / S16 / 2ch 后 `ring_write`，环满时等待，并在起播或 seek 后设置 `clock_base`；**PacketQueue** 用 `av_packet_move_ref` 与 `pthread_cond` 实现与 `FrameQueue` 同构的阻塞队列；**主线程**负责事件、seek 与退出，按“暂停音频 → 置 abort/serial → 清队列与环 → flush 解码器 → 重置时钟 → seek → 恢复”的顺序执行。这些与第 5、6 章的内存纪律一脉相承：谁 `move_ref` 谁拥有，谁 `alloc` 谁释放。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 一开始就差 80～100 ms，之后一直如此 | 起播未对齐：音频设备预缓冲、AAC priming、B 帧延迟叠加 | 起播先测设备延迟（`SDL_GetQueuedAudioSize` 或设备帧数），把视频首帧延迟或音频起点补偿到同一时间轴；用 `audio_clock` 基准对齐 |
| 越播越不同步，1 小时差出半秒 | 没有主时钟反馈，只按各自 fps/采样率自由运行；或音频时钟未按实际设备采样数推进 | 改用 Audio Master + 每帧 `sync_decide`；确认 `samples_played` 按设备消费帧数推进，而非按解码出的样本数 |
| 画面每隔几秒“顿一下”或“跳一下” | 固定 `sleep(33.33ms)` 累积调度误差；或阈值过小导致反复丢/等 | 用绝对主时钟计算等待量，而非固定睡眠；阈值取 40 ms、目标 20 ms 并加滞回；避免在 0 附近修正 |
| 丢帧后画面明显跳跃、口型更乱 | 一次性丢太多；或丢帧阈值/目标设置不当（如目标 0） | 用 $n = \lceil(|\text{diff}| - 20\text{ms})/T_f\rceil$ 且残差留在 ±20 ms；超过 300 ms 直接 RESYNC，而不是连丢十几帧 |
| seek 后先闪一下旧画面，或声音从旧位置继续 | `serial` 未递增、队列/环未清、解码器未 `avcodec_flush_buffers`、音频时钟未重置 | 按固定 seek 顺序执行，缺一不可；`serial++` 与清队列同时做；`AudioRing` 重置后重新设置 `clock_base` |
| 音频回调里偶尔卡死或爆音 | 回调里 `malloc`/加锁/调 FFmpeg，或与解码线程抢同一把大锁 | 回调只 `ring_read` + 补静音 + 短锁/原子更新时钟；环用 SPSC 无锁实现；解码线程不在回调的临界区里工作 |
| 退出时偶发崩溃/卡住 | 先释放队列或上下文，再停线程；`abort` 后未 `broadcast` | 退出顺序：置 abort → broadcast → join 所有线程 → 关音频设备 → 释放队列/环/解码器；所有 `cond_wait` 都要检查 abort |

## 本章小结

- 不同步不是偶发 Bug，而是**独立晶振漂移、非公度帧长与缓冲延迟**共同作用的必然结果：50 ppm 在 1 小时累积 180 ms，13.3 分钟就会越过 40 ms 阈值。
- 三种主时钟各有位置：**Audio Master** 让视频等待/丢帧（默认）；**Video Master** 用 `swr_set_compensation` 微调或整帧丢/插音频；**External Clock** 用 `av_gettime_relative()`，适合无音频或多路同步。同一时刻只能有一个主时钟。
- 同步公式是 $\text{diff} = T_v - M$：$>+40\text{ ms}$ 等待、$\in[-40,+40]\text{ ms}$ 不动作、$<-40\text{ ms}$ 丢帧、$<-300\text{ ms}$ 重同步；丢帧数 $n=\lceil(|\text{diff}|-20\text{ ms})/T_f\rceil$，用滞回避免边界抖动。
- 追赶靠**丢帧**，超前靠**保持上一帧**；24 fps 在 60 Hz 上的 2:3 节奏属于显示节奏问题，不是音画同步问题；音频侧能微调就不整帧丢插。
- 播放器采用**解封装/视频解码/音频解码/渲染 + 音频回调**的多线程结构，用有界 `PacketQueue`、`FrameQueue`、`AudioRing` 解耦与背压；`abort` + `broadcast`、`serial` 代际号与固定 seek/退出顺序是线程安全的关键。
- `sync_core.c` 可独立验证阈值、漂移、重同步与环形缓冲；`player_core.c` 展示带 `move_ref` 的阻塞队列、回调推进时钟、渲染线程等待/丢帧的完整主干。

到这里，FFmpeg 系列从数学基础、CLI、编解码原理、时间基、解封装、解码/缩放/重采样、编码/封装/推流，一直走到播放器同步与多线程架构。工程能力不是背下 API，而是在码率、延迟、画质、内存与兼容性之间做出有依据的取舍——愿你在下一次“音画不同步”或“切片首屏黑屏”的现场，能直接定位到时钟、队列或关键帧。

## 动手练习与思考题

**练习 1（漂移与丢帧频率）**：某设备音频晶振快 25 ppm，视频 30 fps。忽略初始偏移，求 2 小时后的累计漂移、首次越过 40 ms 阈值的时间，以及“每次丢 1 帧”策略在 2 小时内大约丢多少帧。

<details>
<summary>参考答案与解题思路</summary>

- 2 小时漂移：$\Delta = 25 \times 10^{-6} \times 7200 = 0.18\text{ s} = 180\text{ ms}$。
- 首次越过 +40 ms（音频超前、视频落后）：$t = 40\text{ ms} / 25\text{ ppm} = 0.040 / (25 \times 10^{-6}) = 1600\text{ s} \approx 26.7\text{ min}$。此时 30 fps 下 40 ms 约相当于 1.2 帧，丢 1 帧回收 33.33 ms，残差约 $-6.67\text{ ms}$。
- 之后每再累积 $33.33\text{ ms} / 25\text{ ppm} = 1333.3\text{ s}$ 丢 1 帧。丢帧时刻约为 1600、2933、4267、5600、6933 s，共 **5 帧**（2 小时 = 7200 s）。这再次说明漂移修正是“稀疏事件”，不是每帧都动。

</details>

**练习 2（阈值决策手算）**：主时钟 $M = 20.500\text{ s}$，30 fps 帧周期 $T_f = 33.33\text{ ms}$。分别对以下视频 PTS 求 `diff`、动作与丢帧后的残差：(a) $T_v = 20.360\text{ s}$；(b) $T_v = 20.220\text{ s}$；(c) $T_v = 20.180\text{ s}$；(d) $T_v = 20.540\text{ s}$。

<details>
<summary>参考答案与解题思路</summary>

- **(a)** $\text{diff} = 20.360 - 20.500 = -0.140\text{ s} = -140\text{ ms}$。落在 $[-300, -40)$ → **DROP**。$n = \lceil(140 - 20)/33.33\rceil = \lceil 3.6 \rceil = 4$；残差 $= -140 + 4 \times 33.33 = -6.67\text{ ms}$，回到带内。
- **(b)** $\text{diff} = -280\text{ ms}$。仍大于 $-300$，**DROP**：$n = \lceil(280 - 20)/33.33\rceil = \lceil 7.8 \rceil = 8$；残差 $= -280 + 8 \times 33.33 = -13.3\text{ ms}$。虽然一次丢 8 帧（267 ms）看似多，但比继续冻结更可取。
- **(c)** $\text{diff} = -320\text{ ms} < -300\text{ ms}$ → **RESYNC**：seek 到主时钟 20.500 s 附近的关键帧并清队列，而不是继续丢帧。
- **(d)** $\text{diff} = +40\text{ ms}$，正好在带边界，按“$|diff| \le 40$ 不动作”的约定为 **PLAY**；边界值取决于实现，但比较方向必须一致，避免抖动。
- 注意：丢帧数取整必须 **向上取整**，否则残差仍会落在带外；追平后残差**不必为 0**，落在 ±20 ms 即可。

</details>

**练习 3（Video Master 的音频微调代价）**：某播放器切到 Video Master，检测到音频领先画面 60 ms，想在 4 秒内用重采样追平。以 48 kHz 立体声计，需要增删多少采样？占 4 秒总采样的比例是多少？听感代价多大？给出比“纯重采样”更稳妥的方案。

<details>
<summary>参考答案与解题思路</summary>

- 60 ms 对应 $0.060 \times 48000 = 2880$ 个采样（每声道）。4 秒共 $4 \times 48000 = 192{,}000$ 个输出采样；需要调整的比例为 $2880 / 192{,}000 = 1.5\%$。
- 1.5% 的速度变化对应约 $1200\log_2(1.015) \approx 25.8$ 音分（cents）的音高偏移，已经比较可闻。若限制在 0.5% 以内（约 8.6 音分），则需要把 60 ms 的误差摊到约 12 秒，修正太慢。
- 因此工程上更稳妥的是：**先切回 Audio Master**（让视频丢 2 帧，约 66.7 ms，直接落在带内）；若必须保持 Video Master，则用一小段重采样兜住几毫秒的细差，再用**带交叉淡化的整帧音频丢/插**处理这 60 ms 的粗差（约 3 帧 AAC 21.33 ms），避免长时间变调。
- 对应 API 是 `swr_set_compensation(swr, sample_delta, compensation_distance)`：`compensation_distance` 取 192,000，`sample_delta` 按需增删 2880（正负号取决于增/删方向），让误差均匀摊到 4 秒，而不是一次性跳变。

</details>

**练习 4（队列容量与内存预算）**：1080p、YUV420p、30 fps、10 Mbps 的视频，播放器设置 PacketQueue 2 秒、FrameQueue 4 帧、AudioRing 200 ms（48 kHz、S16、双声道）。请计算三项的内存占用，并说明为什么“队列越大越稳”是错的；再写出 24 fps 内容在 60 Hz 屏幕上前 8 帧的刷新次数序列。

<details>
<summary>参考答案与解题思路</summary>

- **FrameQueue**：单帧 Y 平面 $1920 \times 1080$，色度各 $960 \times 540$，合计 $1920 \times 1080 \times 1.5 = 3{,}110{,}400$ 字节（约 2.97 MiB，未计 `linesize` 对齐）。4 帧约 **12,441,600 字节（11.87 MiB）**；实际会因 `linesize` 对齐略高。
- **AudioRing**：$0.2 \times 48000 \times 2\text{ ch} \times 2\text{ B} = 38{,}400$ 字节。
- **PacketQueue**：2 秒 × 10 Mbps $= 20\text{ Mbit} = 2{,}500{,}000$ 字节（约 2.38 MiB）；若按“256 包”限制，则以实际包平均大小估算。
- “队列越大越稳”错在：队列深度直接加进端到端延迟；2 秒包缓冲 + 133 ms 帧缓冲 + 200 ms 音频环 + 设备缓冲，延迟可达 2.5 秒以上，互动直播不可接受；且内存翻倍、seek 时清空代价更大。正确做法是按延迟预算反向选择容量：点播可深、直播要浅，并接受偶发欠载。
- **24 fps / 60 Hz**：$60/24 = 2.5$，刷新次数序列为 **2, 3, 2, 3, 2, 3, 2, 3**（与 `cadence_demo` 输出一致）；每 2 帧合计 5 个刷新周期，平均 2.5 次/帧。交替的 33.3/50 ms 显示时长就是 judder 的来源，与音频时钟无关。

</details>
