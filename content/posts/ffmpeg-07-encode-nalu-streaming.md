---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 7
series_title: FFmpeg
tags: [FFmpeg, 音视频, C/C++]
title: FFmpeg 07 · 编码、x264 参数调优、NALU 结构与推流切片
summary: 从码控到推流：用 C 把原始帧编成 H.264 并封装 MP4，讲清码率、画质与延迟的取舍，读懂 Annex-B/AVCC 装箱与参数集，附切片调参、排错命令与面试速查。
---

## 本章目标与前置知识

第 6 章把压缩包还原成原始帧；本章反向把 YUV420p 帧交给 `libx264`，压缩成 H.264 码流，再装进 MP4、RTMP 实时流或 HLS 切片。工程里最烧脑的往往是“**码率为什么压不住、HLS 为什么每片开头黑屏、推流为什么越播越卡**”。读完本章后，你应当能够：

- **能选码控**：面对“要画质”“要体积”“要稳定带宽”“要低延迟”四种需求，选对 CRF / CBR / VBR / ABR，并说清 `-qp` 与 `-crf` 不是一回事。
- **能调参数**：根据场景选 preset/tune，能用 `-profile:v`/`-level` 卡兼容性，用 `-bf`/`-g` 控制延迟与关键帧；能估算 10 秒/1 小时文件的体积和码率。
- **能看懂码流**：区分 Annex-B 的起始码与 MP4 的 AVCC 长度前缀，解析 `avcC` 的 profile/level/lengthSize/SPS 数量，知道 SPS/PPS 在 MP4、TS、FLV 里各自放在哪。
- **能写编码程序**：用 `libavcodec` + `libavformat` 写 `encode_h264_mp4.c`，正确设置 `GLOBAL_HEADER`、收包与排空，并用 `ffprobe`/`xxd` 验收。
- **能配推流切片**：写出 RTMP/FLV 低延迟与 HLS（TS/fMP4）两套参数，理解 HLS 的 GOP–分片对齐与延迟来源，能排查首屏黑屏、分片抖动和 `-c copy` 花屏。
- **面试能答**：CRF 与 CBR 的取舍、Level 的硬约束、Annex-B/AVCC 互换、关键帧与 IDR 的区别、为什么推流切片不能随便 `-c copy`。

**前置知识**：第 3 章的 DCT、QP、I/P/B 帧与 GOP、第 4 章的 `time_base`/负 DTS、第 6 章的 `AVFrame` 与 `linesize`、第 5 章的封装流程，以及 C 语言与 `pkg-config` 构建常识。

## 程序员视角：这章用在哪

**不做算法工程师，学编码参数有什么意义？** 因为线上绝大多数“视频糊、文件大、直播卡、网页打不开”的问题，不是编码算法写错了，而是参数组合错了：拿 CRF 当码率用、把 `-g` 和分片时长对不上、忘了 `faststart`、给只支持 baseline 的盒子推了 High、用 `-c copy` 硬切 HLS。你不需要会写 DCT，但必须知道每个旋钮**牺牲什么、换来什么**，这章就是参数决策表 + 排障手册。

**真实工作场景。** 点播平台：离线转码用 CRF/slow 归档，或用 2-pass ABR 卡文件体积，再用 `-movflags +faststart` 让网页边下边播；直播平台：RTMP 推流用 `-tune zerolatency -bf 0 -g 30`，HLS/CDN 分发用固定 GOP 的 2 秒分片，低延迟场景考虑 LL-HLS；在线教育/会议：录播转 HLS，课件录屏常用低帧率 + 固定关键帧；安防/车载：DVR 录像要按时长切片、按事件抽关键帧，硬件盒子还要卡 profile/level；AI 视频管线：抽帧前用 `-g` 保证每个片段都有 IDR，或用 `-force_key_frames` 在指定时刻插入关键帧。

**常见技术栈。** 服务端常用 FFmpeg CLI 做转码任务（由 Go/Java/Python 调度）、`libavcodec` 做长驻服务；推流侧是 OBS/ffmpeg + SRS/nginx-rtmp/MediaMTX，播放侧是 hls.js/video.js/ExoPlayer/AVPlayer；转码云和 CDN 会提供封装好的 HLS/DASH/CMAF；开源工具链里 `ffmpeg`、`MP4Box`、`Bento4`、`hls.js` 常一起出现。面试时能说清“为什么快手上行 2.5 Mbps、HLS 要用 2 秒片”的人，通常真的在线上处理过事故。

- **面试怎么问**：CRF/CBR/VBR/ABR、preset/tune、profile/level、GOP 与 `hls_time` 对齐、Annex-B vs AVCC、`avcC` 字段、SPS/PPS 可达性、IDR 与普通 I 帧、`faststart`、`-c copy` 的边界，都是音视频/直播/客户端岗位的必问项。面试官常用“1080p60 为什么 Level 4.1 播不了”“HLS 延迟为什么总是 6～9 秒”“MP4 网页端为什么不能边下边播”来区分“背过概念”和“做过项目”。
- **可以先跳过**：码控内部 lookahead/rate factor 的具体算法、PPS 每个字段的完整语法、HRD/VBV 的严格数学模型、FFmpeg muxer 的时间戳重排细节可以先略过；第一次读只需记住“CRF 看画质、CBR 钉带宽、VBR 控峰值、ABR 卡体积”和“GOP 对齐分片、IDR 边界可解码”。
- **为什么值得投入**：编码参数是“画质、体积、延迟、兼容性”四角权衡的旋钮；调参和排查能力直接决定线上视频能不能播、卡不卡、贵不贵。
- **动手顺序**：先跑 `encode_h264_mp4.c` + `ffprobe`/`xxd` 验证两种装箱，再做本章 HLS 2 秒切片任务，最后用 2-pass ABR 与 CRF 做一次实测对比。

## 码控四兄弟：CRF、CBR、VBR、ABR 的本质

视频编码器每编一个块都要在“花多少比特”与“保留多少细节”之间做交易，交易价格由量化参数 QP 决定。第 3 章已经给出结论：**QP 每增加 6，量化步长约翻倍，同样画面所需的残差比特数大致减半**；反过来，QP 减 6，码率约翻倍。码控的任务是根据复杂度、缓冲约束与目标决定每帧乃至每个宏块的 QP；CRF、CBR、VBR、ABR 不是四种算法，而是**四种约束目标**：

| 模式 | 约束对象 | 码率行为 | 画质行为 | 典型用途 |
| --- | --- | --- | --- | --- |
| **CRF**（Constant Rate Factor） | 主观质量目标（rate factor） | 随内容剧烈波动，简单场景很低、复杂场景冲高 | 主观画质尽量恒定，Qp 随复杂度自适应 | 点播、下载、归档、HLS 点播 |
| **CBR**（Constant Bitrate） | 瞬时码率 | 恒定（靠 VBV 与 filler 填满） | 复杂场景画质下降，简单场景浪费比特 | 广电、卫星、严格带宽的直播 |
| **VBR**（Variable Bitrate） | 平均码率 + 最大码率 | 在 `maxrate`/`bufsize` 约束下波动 | 复杂场景多给比特，画质更稳 | 点播、HLS 直播、CDN 分发 |
| **ABR**（Average Bitrate） | 整段平均码率 | 以目标 `b:v` 为平均锚点 | 1-pass 难以预测，2-pass 更接近目标 | 需要控制文件大小的点播 |

### CRF：不是“固定 QP”，而是“固定质量目标”

`-crf` 取 0～51，越小画质越好、码率越高；x264 默认 23，18～23 是高画质甜点区；`-crf 0` 为无损，体积没有实用价值。**CRF 的关键在于“自适应”**：编码器先用 rate factor 推导基础 QP，再按帧内复杂度、参考帧质量与 AQ 微调每个宏块，使主观失真尽量均匀；同样的 CRF 下，新闻播报可能只有 1.5 Mbps，运动大片却可能飙到 8 Mbps。经验上，同一内容、同一 preset 下，CRF 每增加 6 档，码率大约减半；但这只是粗略估计，复杂纹理与场景切换都会让实际落点偏离（推导与适用边界见折叠块）。另一个常被忽略的点是：**CRF 与固定码率参数在语义上互斥**，用它时不必再设 `-b:v`。

### CBR、VBR 与 ABR：三种“码率锚”

- **CBR**：`-b:v 4M -minrate 4M -maxrate 4M -bufsize 8M`，再配合 `-x264-params "nal-hrd=cbr:force-cfr=1"` 声明严格 CBR 的 HRD 模型。若要让每个时间窗口的比特数真的填满，还需要 x264 的 filler（`filler=1`）插入无意义填充数据。代价是：简单画面被 filler 填满，复杂场景却只能硬压，画质被迫起伏。
- **VBR**：`-b:v 4M -maxrate 6M -bufsize 12M`。`bufsize` 是 VBV 缓冲大小（单位 bit），通常取 `maxrate` 的 1～2 倍；它允许瞬时码率冲高，但不得让解码端缓冲溢出或欠载。直播里最常见的组合就是“平均 4M、峰值 6M”。
- **ABR**：只给 `-b:v 4M`，编码器按平均目标分配。1-pass ABR 无法预知后面的剧情，遇到高潮可能先超支、后面再省；**2-pass** 先跑一遍收集复杂度统计，再在第二遍精准分配，文件大小与目标最接近：

```bash
ffmpeg -y -i input.mp4 -c:v libx264 -preset slow -b:v 4M \
       -pass 1 -passlogfile x264_2pass -an -f null /dev/null
ffmpeg -y -i input.mp4 -c:v libx264 -preset slow -b:v 4M \
       -pass 2 -passlogfile x264_2pass -c:a aac -b:a 128k out.mp4
```

码率与体积的换算是每个视频工程师的肌肉记忆：**字节数 = 码率（bit/s）× 时长（s）÷ 8**。几个必须能脱口而出的数：10 秒、4 Mbps 的纯视频约 5,000,000 字节（约 4.77 MiB）；1 小时、8 Mbps 约 3.6 GB；若把 CRF 从 23 调到 29，码率约减半，10 秒文件从约 5 MB 变成 2.5 MB。完整式子和“这些经验值在什么条件下才成立”见折叠块。

<details>
<summary>数学推导（可选看）：QP–步长关系、CRF 经验式与文件体积换算</summary>

**QP 与量化步长。** H.264 的量化步长随 QP 近似指数增长：

$$
Q_{\text{step}} \propto 2^{(\text{QP}-4)/6}
$$

QP 每加 6，指数项乘以 $2$，量化步长翻倍；残差系数量化得更粗，同样画面所需比特数大致减半。乘性关系不是精确等式，因为死区、RDO 与熵编码都在起作用；但“QP +6 ≈ 码率减半”在中等码率区间是可靠的量级估计。

**CRF 的经验关系。** x264 让 CRF 作为“质量目标”去反推每帧的 QP，所以码率对 CRF 的响应近似为：

$$
R(\text{CRF}+6) \approx 0.5 \cdot R(\text{CRF})
$$

它成立的前提是：**同一内容、同一 preset、同一分辨率与帧率**。换内容（新闻 vs 运动）、换 preset、开/关 B 帧，都会让落点偏离；不要拿它当码率控制保证。

**体积换算。**

$$
S = \frac{R \cdot T}{8}, \qquad R = \frac{8S}{T}
$$

其中 $S$ 是字节数、$R$ 是 bit/s、$T$ 是秒。代入：10 秒 × 4 Mbps 得 $4 \times 10^6 \times 10 / 8 = 5{,}000{,}000$ 字节（$5{,}000{,}000 / 1024^2 \approx 4.77$ MiB）；1 小时 × 8 Mbps 得 $8 \times 10^6 \times 3600 / 8 = 3.6 \times 10^9$ 字节 ≈ 3.6 GB（十进制）；CRF 23→29 若码率减半，10 秒从 5 MB 变 2.5 MB。注意 MB 与 MiB、GB 与 GiB 的差别，做容量规划时写清单位。

</details>

```svg
<!-- caption: 图 7-1：同一段 10 秒素材上 CRF、ABR/VBR 与 CBR 的瞬时码率行为对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a71" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- plot frame -->
  <rect x="70" y="36" width="690" height="200" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <line x1="70" y1="236" x2="760" y2="236" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#a71)"/>
  <line x1="70" y1="236" x2="70" y2="36" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <text x="34" y="140" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle" transform="rotate(-90 34 140)">瞬时码率 (Mbps)</text>
  <text x="415" y="264" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">时间 (s)</text>

  <!-- y ticks -->
  <text x="62" y="240" fill="var(--svg-muted)" font-size="10" text-anchor="end">0</text>
  <text x="62" y="190" fill="var(--svg-muted)" font-size="10" text-anchor="end">2</text>
  <text x="62" y="140" fill="var(--svg-muted)" font-size="10" text-anchor="end">4</text>
  <text x="62" y="90" fill="var(--svg-muted)" font-size="10" text-anchor="end">6</text>
  <text x="62" y="40" fill="var(--svg-muted)" font-size="10" text-anchor="end">8</text>
  <g stroke="var(--svg-border)" stroke-dasharray="3,3">
    <line x1="70" y1="190" x2="760" y2="190"/>
    <line x1="70" y1="140" x2="760" y2="140"/>
    <line x1="70" y1="90" x2="760" y2="90"/>
  </g>

  <!-- x ticks -->
  <text x="70" y="252" fill="var(--svg-muted)" font-size="10" text-anchor="middle">0</text>
  <text x="208" y="252" fill="var(--svg-muted)" font-size="10" text-anchor="middle">2</text>
  <text x="346" y="252" fill="var(--svg-muted)" font-size="10" text-anchor="middle">4</text>
  <text x="484" y="252" fill="var(--svg-muted)" font-size="10" text-anchor="middle">6</text>
  <text x="622" y="252" fill="var(--svg-muted)" font-size="10" text-anchor="middle">8</text>
  <text x="752" y="252" fill="var(--svg-muted)" font-size="10" text-anchor="middle">10</text>

  <!-- scene cut -->
  <line x1="346" y1="44" x2="346" y2="236" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="5,4"/>
  <text x="352" y="54" fill="var(--svg-rose)" font-size="10" font-weight="bold">4 s 场景切换（高复杂度）</text>

  <!-- CBR 4Mbps flat -->
  <line x1="70" y1="140" x2="752" y2="140" stroke="var(--svg-green)" stroke-width="2.4"/>
  <text x="712" y="132" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="end">CBR：4.0 Mbps 钉死 + filler</text>

  <!-- ABR irregular -->
  <polyline points="70,160 140,142 208,122 276,132 346,112 380,100 414,160 482,142 550,132 622,118 660,108 690,170 752,158" fill="none" stroke="var(--svg-amber)" stroke-width="2.2" stroke-dasharray="6,3"/>
  <text x="132" y="112" fill="var(--svg-amber)" font-size="10.5" font-weight="bold">ABR / VBR（1-pass，目标平均 4 Mbps）</text>

  <!-- CRF spikes -->
  <polyline points="70,178 140,166 208,158 276,162 330,150 346,64 366,84 400,150 482,166 550,172 610,160 626,74 660,88 700,166 752,172" fill="none" stroke="var(--svg-accent)" stroke-width="2.4"/>
  <text x="640" y="104" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="end">CRF：质量恒定，码率随内容冲高</text>

  <!-- bottom notes -->
  <rect x="24" y="278" width="360" height="62" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="40" y="300" fill="var(--svg-accent)" font-size="11" font-weight="bold">CRF 23 → 29：经验码率约减半</text>
  <text x="40" y="319" fill="var(--svg-ink)" font-size="10.5">同一内容下 QP 上调约 6 档，量化步长翻倍</text>
  <text x="40" y="334" fill="var(--svg-muted)" font-size="10">高复杂度片段若想稳码率，应改用 capped VBR</text>

  <rect x="412" y="278" width="364" height="62" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="428" y="300" fill="var(--svg-green)" font-size="11" font-weight="bold">CBR 的隐性成本：简单画面被 filler 填满</text>
  <text x="428" y="319" fill="var(--svg-ink)" font-size="10.5">省下的比特无法挪给 4 s 处的高复杂度片段</text>
  <text x="428" y="334" fill="var(--svg-muted)" font-size="10">因此直播常用 capped VBR：平均受控、峰值受限</text>
</svg>
```

> [!NOTE]
> `-qp` 固定 QP、不做主观质量自适应，通常只用于码流分析、质量评测或特殊硬件管线；不要把 `-qp 23` 与 `-crf 23` 当成同义词。

## preset、tune、profile、level、bf、g：参数如何量化影响

码控决定“花多少”，编码器工具链决定“同样比特花得值不值”。x264 把工具集打包成 **preset**（速度—压缩率档位）与 **tune**（内容/场景导向），再加上 **profile/level**（兼容性天花板）与 **bf/g**（延迟与随机访问）这四类开关。

### preset 与 tune：时间换码率

`-preset` 从快到慢依次为 `ultrafast`、`superfast`、`veryfast`、`faster`、`fast`、`medium`、`slow`、`slower`、`veryslow`、`placebo`。它同时调整运动搜索、亚像素精度、参考帧、B 帧策略、AQ、去块滤波与 trellis 等工具，因此**“越慢”往往意味着“同画质码率越低”**，但收益递减极快：

| preset | 相对编码速度 | 同主观画质码率 | 典型场景 |
| --- | --- | --- | --- |
| `ultrafast` | 约 8～10× | 约 2.0～2.5× | 只求能出流的极端实时 / 调试 |
| `veryfast` | 约 3× | 约 1.3～1.4× | 直播推流、低算力服务器 |
| `faster` | 约 1.8× | 约 1.2× | 直播、快速转码 |
| `medium` | 1×（默认） | 1× | 通用点播、离线转码 |
| `slow` | 约 0.5× | 约 0.9× | 高质量点播、冷 archive |
| `veryslow` | 约 0.2× | 约 0.75× | 片源母版、离线压制 |
| `placebo` | 极慢 | 收益极小 | 不推荐 |

（速度与码率为同内容、同 CRF 下的近似值；`placebo` 的时间可能再慢数倍，压缩率提升却不到 1%。）

`-tune` 则是“内容与目标的偏置”：

- **`film`**：保留胶片颗粒、适度提高 psy-rd，码率略高；
- **`animation`**：针对平涂色块与线条提高去块/参考帧策略，动画番剧常用；
- **`grain`**：显式保留颗粒，码率显著上升，适合高保真归档；
- **`zerolatency`**：关闭 B 帧、RC lookahead 与同步 lookahead，采用切片线程，**牺牲一点压缩率换取最低编码延迟**，RTMP/WebRTC 推流标配；
- **`fastdecode`**：关闭 CABAC、去块滤波与加权预测，方便低端解码设备，码率通常上升。

### profile 与 level：兼容性天花板

- **profile** 约束工具集：`baseline` 不支持 B 帧与 CABAC；`main` 支持 B 帧与 CABAC；`high` 增加 8×8 变换、自定义量化矩阵等（现代设备默认）；再往上是 `high10`、`high422`、`high444`。只认 `baseline` 的硬解盒子必须用 `-profile:v baseline`，B 帧与 CABAC 都会被禁用，码率上升。
- **level** 约束分辨率、帧率、码率与 DPB 大小，是一组**硬上限**（如 `MaxFS` 最大帧宏块数、`MaxMBPS` 每秒宏块数），不是“越高越好”的档位。1080p30 一帧 8,160 个宏块、每秒 244,800 个宏块，刚好卡进 Level 4.0；1080p60 每秒 489,600 个宏块，必须到 Level 4.2 才放得下。填低了，严格解码器会直接报错或不播；填高了浪费兼容性，完整换算见折叠块。

### bf 与 g：延迟和切片的调节旋钮

- **`-bf N`**：B 帧数量，x264 默认 3。B 帧越多压缩率越好，但再排序延迟越大，`has_b_frames` 与 DTS 负偏移也越大；直播常用 `-bf 0`，点播可用 `-bf 3`，第 6 章 Flush 与第 8 章同步都受它影响。
- **`-g N`**：最大关键帧间隔（GOP）。默认 250；HLS 2 秒切片在 30 fps 下要 `-g 60`；RTMP 低延迟常用 `-g 30` 或 `-g 60`。**`-g` 只是上限**，x264 仍会在场景切换处插关键帧；要严格对齐切片，应同时设 `-keyint_min` 与 `-sc_threshold 0`，或用 `-force_key_frames` 强制每 2 秒一个 IDR。
- **GOP 开销**：I 帧远大于 P/B 帧，GOP 越短，I 帧占比越高、码率越高。按 I 帧 40 KB、P 帧 5 KB、B 帧 2 KB 粗算，GOP 从 250 缩到 60，码率约增 15%（约 756 → 872 kbps），换来更快的起播与稳定的 2 秒切片能力（算式见折叠块）。

<details>
<summary>数学推导（可选看）：宏块数、Level 上限与 GOP 开销手算</summary>

**宏块数与分辨率。** H.264 以 16×16 宏块编码，宽高都要向上取整到 16 的倍数。1920×1080：

- 宽：$1920 / 16 = 120$ 个宏块；
- 高：$1080 / 16 = 67.5$，向上取整为 $68$ 个宏块；
- 每帧宏块数：$120 \times 68 = 8160$。

**宏块速率与 Level。** 每秒宏块数 $= 8160 \times \text{fps}$：

- 1080p30：$8160 \times 30 = 244{,}800$，小于 Level 4.0/4.1 的 `MaxMBPS = 245,760`，且 $8160 < \text{MaxFS} = 8192$，所以刚好放得下。
- 1080p60：$8160 \times 60 = 489{,}600$，比 4.0/4.1 的 245,760 高约一倍；Level 4.2 的 `MaxMBPS = 522{,}240`、`MaxFS = 8704` 才能容纳。

**GOP 开销（按 1 KB = 1000 B 粗算，30 fps）。** 设每 GOP 有 1 个 I 帧（40 KB），其余帧按 P:B = 1:2 分配。

- GOP 60（2 秒）：20 个 P、39 个 B，

$$
40 + 20 \times 5 + 39 \times 2 = 218\ \text{KB}, \qquad
R = \frac{218{,}000 \times 8}{2} = 872\ \text{kbps}
$$

- GOP 250（约 8.33 秒）：83 个 P、166 个 B，

$$
40 + 83 \times 5 + 166 \times 2 = 787\ \text{KB}, \qquad
R = \frac{787{,}000 \times 8}{250/30} \approx 756\ \text{kbps}
$$

- 代价：$872 / 756 - 1 \approx 15.3\%$ 的码率增量。这组数字用于建立“短 GOP 更贵”的量级感，实际帧大小随内容和 QP 波动，应以编码实测为准。

</details>

## H.264 码流结构：NALU、Annex-B 与 AVCC

H.264 的压缩结果不是一整块裸字节，而是由一个个 **NALU（Network Abstraction Layer Unit）** 组成。每个 NALU 以 1 字节头开始：

```text
 bit 7    bits 6-5       bits 4-0
+------+--------------+----------------+
| 0    | nal_ref_idc  | nal_unit_type  |
+------+--------------+----------------+
  禁止位    参考优先级       单元类型
```

- `forbidden_zero_bit` 必须为 0；`nal_ref_idc` 为 0 表示不作参考（如可丢弃 B 帧、SEI），非 0 表示参考帧；`nal_unit_type` 常见值：**1** 非 IDR、**5** IDR、**6** SEI、**7** SPS、**8** PPS、**9** AUD、**12** filler。按 `(nal_ref_idc << 5) | type` 组合：SPS `0x67`、PPS `0x68`、IDR `0x65`、普通 P 切片 `0x41`、非参考 B 可为 `0x01`。
- SPS/PPS 是参数集，切片 NALU 里才是宏块/运动矢量/残差的熵编码数据。

问题在于：**网络和文件系统不会自动告诉你一个 NALU 到哪里结束**。于是出现了两种装箱方式：

1. **Annex-B（字节流格式）**：每个 NALU 前放一个起始码 `00 00 00 01`（或 3 字节 `00 00 01`），解码器靠扫描起始码切分 NALU。MPEG-TS、FLV 中的 H.264 与 `.h264` 裸流都采用这种形式。由于载荷内部可能出现 `00 00 01`，编码器会插入**防竞争字节**：出现 `00 00` 且下一字节为 `00`～`03` 时，在中间插入 `03`；例如 `00 00 00 01` 写成 `00 00 03 00 01`，解码端再删去。
2. **AVCC（长度前缀格式）**：每个 NALU 前放 `lengthSize` 字节的大端长度（通常 4 字节），MP4/MOV 的 `avc1` 样本就是这种形式。长度字段只数 NALU 自身，不含长度字段；一个样本可以由多个 `[长度][NALU]` 拼接而成。此时 SPS/PPS 通常不放在样本里，而是**带外**存进 `avcC` 配置盒。

```svg
<!-- caption: 图 7-2：同一组 SPS/PPS/IDR 在 Annex-B（起始码）与 MP4 AVCC（长度前缀 + avcC）中的两种装箱 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- Annex-B row -->
  <text x="20" y="27" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">Annex-B：每个 NAL 前加起始码（TS / FLV / .h264）</text>
  <g font-size="10.8" text-anchor="middle">
    <rect x="20" y="38" width="80" height="42" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="60" y="63" fill="var(--svg-accent)" font-weight="bold">00 00 00 01</text>
    <rect x="100" y="38" width="40" height="42" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="120" y="63" fill="var(--svg-green)" font-weight="bold">67</text>
    <rect x="140" y="38" width="120" height="42" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="200" y="63" fill="var(--svg-ink)">SPS 载荷</text>

    <rect x="280" y="38" width="80" height="42" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="320" y="63" fill="var(--svg-accent)" font-weight="bold">00 00 00 01</text>
    <rect x="360" y="38" width="40" height="42" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="380" y="63" fill="var(--svg-amber)" font-weight="bold">68</text>
    <rect x="400" y="38" width="70" height="42" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="435" y="63" fill="var(--svg-ink)">PPS</text>

    <rect x="490" y="38" width="80" height="42" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="530" y="63" fill="var(--svg-accent)" font-weight="bold">00 00 00 01</text>
    <rect x="570" y="38" width="40" height="42" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="590" y="63" fill="var(--svg-rose)" font-weight="bold">65</text>
    <rect x="610" y="38" width="170" height="42" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="695" y="63" fill="var(--svg-ink)">IDR 切片载荷</text>
  </g>
  <text x="20" y="101" fill="var(--svg-muted)" font-size="10.4">起始码 3 或 4 字节；参数集随流重复，每个 IDR 前都应可见 SPS/PPS；解码端靠扫描 00 00 01 切分</text>

  <!-- AVCC sample row -->
  <text x="20" y="137" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">AVCC：每个 NAL 前放 4 字节大端长度（MP4 样本）</text>
  <g font-size="10.8" text-anchor="middle">
    <rect x="20" y="148" width="66" height="42" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="53" y="173" fill="var(--svg-teal)" font-weight="bold">00 00 00 7C</text>
    <rect x="86" y="148" width="40" height="42" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="106" y="173" fill="var(--svg-rose)" font-weight="bold">65</text>
    <rect x="126" y="148" width="160" height="42" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="206" y="173" fill="var(--svg-ink)">IDR 切片（不含长度）</text>

    <rect x="306" y="148" width="66" height="42" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="339" y="173" fill="var(--svg-teal)" font-weight="bold">00 00 00 2A</text>
    <rect x="372" y="148" width="40" height="42" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="392" y="173" fill="var(--svg-accent)" font-weight="bold">41</text>
    <rect x="412" y="148" width="120" height="42" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="472" y="173" fill="var(--svg-ink)">P 切片</text>

    <rect x="552" y="148" width="66" height="42" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="585" y="173" fill="var(--svg-teal)" font-weight="bold">00 00 00 1E</text>
    <rect x="618" y="148" width="40" height="42" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="638" y="173" fill="var(--svg-accent)" font-weight="bold">41</text>
    <rect x="658" y="148" width="122" height="42" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="719" y="173" fill="var(--svg-ink)">P 切片</text>
  </g>
  <text x="20" y="211" fill="var(--svg-muted)" font-size="10.4">长度字段只数 NAL 自身字节；样本中通常只有 slice / SEI / AUD，SPS/PPS 不在样本内</text>

  <!-- avcC box -->
  <rect x="20" y="228" width="470" height="112" rx="8" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.3"/>
  <text x="36" y="250" fill="var(--svg-ink)" font-size="11.5" font-weight="bold">avcC（stsd → avc1 → avcC，位于 extradata，带外参数集）</text>
  <text x="36" y="275" fill="var(--svg-accent)" font-size="12" font-weight="bold" font-family="monospace">01 64 00 1F FF E1 00 1A 67 … 01 00 05 68 …</text>
  <text x="36" y="297" fill="var(--svg-ink)" font-size="10.4">01=version · 64=High · 00=compat · 1F=Level 3.1 · FF→lengthSize=4 · E1→1 个 SPS</text>
  <text x="36" y="315" fill="var(--svg-muted)" font-size="10.4">随后是 2 字节 SPS 长度 + SPS、1 字节 PPS 数量、2 字节 PPS 长度 + PPS</text>
  <text x="36" y="332" fill="var(--svg-muted)" font-size="10.4">High 档还会追加 4 字节扩展（chroma_format / bit_depth 等）</text>

  <!-- note box -->
  <rect x="508" y="228" width="272" height="112" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="522" y="250" fill="var(--svg-amber)" font-size="11.2" font-weight="bold">两种装箱如何互换</text>
  <text x="522" y="271" fill="var(--svg-ink)" font-size="10.4">MP4 → TS：h264_mp4toannexb</text>
  <text x="522" y="288" fill="var(--svg-ink)" font-size="10.4">把 4 字节长度改成 00 00 00 01</text>
  <text x="522" y="305" fill="var(--svg-muted)" font-size="10.4">并把 avcC 里的 SPS/PPS</text>
  <text x="522" y="321" fill="var(--svg-muted)" font-size="10.4">插到每个 IDR 之前</text>
  <text x="522" y="336" fill="var(--svg-muted)" font-size="10.4">反过来由 MP4 muxer 完成</text>
</svg>
```

`avcC` 的字节结构值得逐字段拆解（以上图 `01 64 00 1F FF E1` 为例）：

- 字节 0～3：`configurationVersion = 1`、`AVCProfileIndication = 0x64`（High）、`profile_compatibility = 0x00`、`AVCLevelIndication = 0x1F`（Level 3.1）；
- 字节 4：高 6 位保留为 1，低 2 位 `lengthSizeMinusOne`，`0xFF` 表示低两位为 `11`，即长度前缀占 4 字节；
- 字节 5：高 3 位保留为 1，低 5 位 `numOfSequenceParameterSets`，`0xE1` 表示 1 个 SPS；
- 之后是 `[2 字节 SPS 长度][SPS NAL]`、`[1 字节 PPS 数量]`、`[2 字节 PPS 长度][PPS NAL]`；High 档末尾还有 4 字节扩展。

解析代码能帮你排查“MP4 在浏览器里不播、硬件盒子不认”的参数集问题：

```c
#include <libavutil/intreadwrite.h>

static void dump_avcc(const uint8_t *d, int size)
{
    if (size < 7 || d[0] != 1)          /* 不是 avcC，可能是 Annex-B extradata */
        return;

    int length_size = (d[4] & 0x03) + 1;
    int nsps        = d[5] & 0x1F;
    int off         = 6;

    printf("avcC: profile=%d compat=0x%02X level=%d lengthSize=%d SPS=%d\n",
           d[1], d[2], d[3], length_size, nsps);

    for (int i = 0; i < nsps && off + 2 <= size; i++) {
        int n = AV_RB16(d + off);       /* 2 字节大端 SPS 长度 */
        off += 2;
        if (off + n > size) break;
        printf("  SPS[%d]: %d B, 首字节=0x%02X\n", i, n, d[off]);
        off += n;
    }
    if (off < size) {
        int npps = d[off++];
        for (int i = 0; i < npps && off + 2 <= size; i++) {
            int n = AV_RB16(d + off);
            off += 2;
            if (off + n > size) break;
            printf("  PPS[%d]: %d B, 首字节=0x%02X\n", i, n, d[off]);
            off += n;
        }
    }
}
```

若要把一个 AVCC 样本改写成 Annex-B，只需把每个 4 字节长度换成 `00 00 00 01`：

```c
/* 把一个 AVCC 样本（lengthSize=4）写入 Annex-B 文件 */
static int avcc_to_annexb(FILE *fp, const uint8_t *data, int size)
{
    int off = 0;
    while (off + 4 <= size) {
        uint32_t n = AV_RB32(data + off);
        off += 4;
        if (n == 0 || off + (int)n > size)
            return AVERROR_INVALIDDATA;
        static const uint8_t start_code[4] = { 0, 0, 0, 1 };
        fwrite(start_code, 1, 4, fp);
        fwrite(data + off, 1, n, fp);
        off += (int)n;
    }
    return off == size ? 0 : AVERROR_INVALIDDATA;
}
```

命令行里不必手写这段逻辑，FFmpeg 提供了标准位流过滤器（BSF）：

```bash
# 把 MP4 中的 H.264 转成 Annex-B 裸流，便于观察起始码或用 TS 封装
ffmpeg -i out_h264.mp4 -c copy -bsf:v h264_mp4toannexb -f h264 out.h264
xxd -l 48 out.h264          # 开头可能是 SEI(06)，也可能是 SPS(67)
xxd -p out.h264 | tr -d '\n' | grep -o "0000016764001f"   # 确认 SPS 存在
```

注意 `h264_mp4toannexb` 是**单向**的：它把长度前缀改成起始码，并在每个 IDR 前插入 SPS/PPS；TS→MP4 不需要再用它，MP4 muxer 会反向转换。

## SPS/PPS 参数集：解码器的“开机配置”

**SPS（Sequence Parameter Set）** 描述整段序列的全局参数，**PPS（Picture Parameter Set）** 描述单幅图像/切片的默认语法配置。解码任何 slice 之前必须先拿到对应的 SPS 与 PPS，否则连宏块尺寸、参考帧数量、熵编码方式都不知道。

| 参数集 | 关键字段 | 作用 |
| --- | --- | --- |
| **SPS** | `profile_idc`、`constraint_set*_flag`、`level_idc` | 声明工具集与 Level 天花板 |
| | `seq_parameter_set_id` | 参数集编号，供 PPS 引用 |
| | `chroma_format_idc`、`bit_depth_luma/chroma_minus8` | 色度格式（4:2:0/4:2:2/4:4:4）与位深 |
| | `log2_max_frame_num_minus4`、`pic_order_cnt_type` | 帧号与 POC 计算方式，影响 B 帧排序 |
| | `max_num_ref_frames` | DPB 中最多保留多少参考帧 |
| | `pic_width_in_mbs_minus1`、`pic_height_in_map_units_minus1` | 以宏块为单位的分辨率 |
| | `frame_mbs_only_flag`、`frame_cropping_flag` 及偏移 | 逐行/隔行、裁剪到真实宽高 |
| | `vui_parameters_present_flag` 及 VUI | 宽高比、色彩空间、帧率/时序、HRD 等 |
| **PPS** | `pic_parameter_set_id`、`seq_parameter_set_id` | 自身编号与所引用的 SPS |
| | `entropy_coding_mode_flag` | 0=CAVLC，1=CABAC |
| | `num_ref_idx_l0/l1_default_active_minus1` | 默认参考帧数 |
| | `pic_init_qp_minus26`、`chroma_qp_index_offset` | 初始 QP 与色度 QP 偏移 |
| | `deblocking_filter_control_present_flag` | 切片级去块滤波控制 |

### 手算 1920×1080 的分辨率与裁剪

SPS 里的宽高不是直接写 `1920` 和 `1080`，而是以 16×16 宏块为单位。1080 不能被 16 整除，所以编码器实际按 1088 行编码，再通过 `frame_cropping_flag` 与裁剪偏移把底部 8 行裁掉。若手写 SPS 忘了裁剪，播放器会多出 8 行边缘。完整算式见折叠块。

<details>
<summary>数学推导（可选看）：1920×1080 的宏块编码与 SPS 裁剪偏移</summary>

- 宽度：`pic_width_in_mbs_minus1 = 119`，宽度为 $(119 + 1) \times 16 = 1920$。
- 高度：`pic_height_in_map_units_minus1 = 67`，先得到 $68 \times 16 = 1088$；真实高度是 1080，差 8 行。
- 在逐行 4:2:0 下，`frame_crop_bottom_offset` 的裁剪单位是 2 个亮度采样：设偏移为 4，则裁掉 $4 \times 2 = 8$ 行，$1088 - 8 = 1080$。
- 也可以从“宏块对齐”直接理解：$\lceil 1080 / 16 \rceil = 68$，$68 \times 16 = 1088$，多出的 8 行必须靠 SPS 裁剪声明，否则解码器会按 1088 输出。

**顺带解释 Level 4.0 的“卡线”**：1080p30 每帧 8160 个宏块、每秒 244,800 个宏块，刚好低于 4.0 的 8192 与 245,760；1080p60 翻倍到 489,600，因此必须 Level 4.2。

</details>

### 为什么参数集必须可达

- **MP4/MOV**：SPS/PPS 放在 `avcC`（`extradata`）里，样本只带 slice；`extradata` 丢失则整个文件无法解码。`AV_CODEC_FLAG_GLOBAL_HEADER` 正是让编码器把参数集写进 `extradata`。
- **MPEG-TS / HLS**：TS 没有 `avcC` 这种全局配置盒，SPS/PPS 必须**带内**出现在每个 IDR 之前，否则中途加入或切档的播放器无法解码。TS muxer 与 `h264_mp4toannexb` 会自动插入，但 `-c copy` 搬运损坏流时仍可能缺失。
- **RTMP/FLV**：FLV 用 `AVCPacketType = 0` 的序列头承载 `avcC`，之后的关键帧（`AVCPacketType = 1`）才带 slice；若第一帧不是关键帧或序列头丢失，观众端会黑屏到下一个 IDR。
- **IDR 与普通 I 帧的区别**：IDR 会清空参考帧缓冲，HLS 切片与 RTMP 新观众都必须从 IDR 开始；普通 I 帧可能仍被后续帧跨过它参考，不保证干净边界。

> [!IMPORTANT]
> **不要用 `-c copy` 把「切了一半的 GOP」直接切成 HLS 分片，也不要在关键帧之前启动新分片。** 枚举“关键帧对齐”比“平均码率”更能决定直播首屏时间和拖动体验。

## 用 C API 编码 H.264 并封装 MP4

下面的 `encode_h264_mp4.c` 合成 90 帧（3 秒、30 fps、640×360）渐变加移动亮块的 YUV420p 画面，以 CRF 23、`preset=medium`、High@3.1、GOP 60、B 帧 2、`+faststart` 封装为 `out_h264.mp4`，并打印 `avcC` 头部与上一节字段对照。

```c
/* encode_h264_mp4.c —— FFmpeg 5.x/6.x/7.x + libx264
 * 构建：gcc -O2 -Wall -Wextra -std=c11 encode_h264_mp4.c \
 *       $(pkg-config --cflags --libs libavformat libavcodec libavutil) -o encode_h264_mp4
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/avutil.h>
#include <libavutil/opt.h>
#include <libavutil/imgutils.h>

#define WIDTH   640
#define HEIGHT  360
#define FPS     30
#define FRAMES  90
#define OUT_MP4 "out_h264.mp4"

static void print_err(const char *what, int err)
{
    char buf[AV_ERROR_MAX_STRING_SIZE];
    av_strerror(err, buf, sizeof(buf));
    fprintf(stderr, "[ERROR] %s: %s\n", what, buf);
}

/* 生成一帧 YUV420p：渐变背景 + 60×60 移动亮块 */
static void fill_frame(AVFrame *f, int idx)
{
    int shift = idx * 4;
    int w = f->width, h = f->height;

    for (int y = 0; y < h; y++) {
        uint8_t *row = f->data[0] + (size_t)y * f->linesize[0];
        for (int x = 0; x < w; x++) {
            int v = (x + y + shift) & 0xFF;          /* 0..255 的斜向渐变 */
            row[x] = (uint8_t)(40 + (v * 170) / 255); /* 落在 TV Range 内 */
        }
    }

    int bx = (idx * 6) % (w - 64);
    int by = h / 2 - 32;
    for (int y = by; y < by + 64; y++)
        memset(f->data[0] + (size_t)y * f->linesize[0] + bx, 235, 64);

    for (int y = 0; y < h / 2; y++) {
        uint8_t *u = f->data[1] + (size_t)y * f->linesize[1];
        uint8_t *v = f->data[2] + (size_t)y * f->linesize[2];
        for (int x = 0; x < w / 2; x++) {
            u[x] = (uint8_t)(96 + ((x + shift) % 64));
            v[x] = (uint8_t)(160 + ((y + shift) % 48));
        }
    }
}

/* 打印 avcC 头部关键字段（完整解析见上一节） */
static void dump_avcc(const uint8_t *d, int size)
{
    if (size < 7 || d[0] != 1)
        return;
    printf("[封装] avcC: profile=%d, compat=0x%02X, level=%d, "
           "lengthSize=%d, SPS=%d\n",
           d[1], d[2], d[3], (d[4] & 0x03) + 1, d[5] & 0x1F);
}

/* 把编码器输出的包从 enc 时间基换算到 muxer 时间基并写出 */
static int write_packet(AVFormatContext *out, AVStream *st,
                        AVCodecContext *enc, AVPacket *pkt, int64_t *npkts)
{
    pkt->stream_index = st->index;
    if (pkt->duration <= 0)
        pkt->duration = 1;               /* 编码器时间基下 1 帧 */
    av_packet_rescale_ts(pkt, enc->time_base, st->time_base);

    int ret = av_interleaved_write_frame(out, pkt);
    if (ret < 0)
        return ret;
    (*npkts)++;
    return 0;
}

/* 收空编码器输出；返回 0 表示当前没有更多包（或已到 EOF），负值为错误 */
static int drain_encoder(AVCodecContext *enc, AVFormatContext *out,
                         AVStream *st, AVPacket *pkt, int64_t *npkts)
{
    for (;;) {
        int ret = avcodec_receive_packet(enc, pkt);
        if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF)
            return 0;
        if (ret < 0)
            return ret;

        ret = write_packet(out, st, enc, pkt, npkts);
        av_packet_unref(pkt);
        if (ret < 0)
            return ret;
    }
}

static int encode_one(AVCodecContext *enc, AVFrame *frame,
                      AVFormatContext *out, AVStream *st,
                      AVPacket *pkt, int64_t *npkts)
{
    int ret;
    /* send 返回 EAGAIN 表示输出未排空：先收包，再重发同一帧 */
    while ((ret = avcodec_send_frame(enc, frame)) == AVERROR(EAGAIN)) {
        if ((ret = drain_encoder(enc, out, st, pkt, npkts)) < 0)
            return ret;
    }
    if (ret < 0)
        return ret;
    return drain_encoder(enc, out, st, pkt, npkts);
}

int main(void)
{
    int ret = 0;
    int header_written = 0;
    int64_t npkts = 0;
    AVCodecContext *enc = NULL;
    AVFormatContext *out = NULL;
    AVStream *st = NULL;
    AVFrame *frame = NULL;
    AVPacket *pkt = NULL;
    AVDictionary *opts = NULL;

    const AVCodec *codec = avcodec_find_encoder_by_name("libx264");
    if (!codec) {
        fprintf(stderr, "[ERROR] 当前 FFmpeg 未启用 libx264，请安装带 x264 的构建\n");
        return 1;
    }

    enc = avcodec_alloc_context3(codec);
    if (!enc) { ret = AVERROR(ENOMEM); goto done; }

    enc->width           = WIDTH;
    enc->height          = HEIGHT;
    enc->pix_fmt         = AV_PIX_FMT_YUV420P;
    enc->time_base       = (AVRational){ 1, FPS };
    enc->framerate       = (AVRational){ FPS, 1 };
    enc->gop_size        = FPS * 2;      /* 2 秒一个 GOP，对齐 HLS 2s 分片 */
    enc->max_b_frames    = 2;
    enc->bit_rate        = 0;            /* CRF 模式不需要固定码率 */
    enc->flags          |= AV_CODEC_FLAG_GLOBAL_HEADER; /* SPS/PPS 进 extradata */

    if ((ret = av_opt_set(enc->priv_data, "preset", "medium", 0)) < 0 ||
        (ret = av_opt_set(enc->priv_data, "crf", "23", 0)) < 0 ||
        (ret = av_opt_set(enc->priv_data, "profile", "high", 0)) < 0 ||
        (ret = av_opt_set(enc->priv_data, "level", "3.1", 0)) < 0) {
        print_err("av_opt_set", ret);
        goto done;
    }

    if ((ret = avcodec_open2(enc, codec, NULL)) < 0) {
        print_err("avcodec_open2", ret);
        goto done;
    }

    if ((ret = avformat_alloc_output_context2(&out, NULL, "mp4", OUT_MP4)) < 0) {
        print_err("avformat_alloc_output_context2", ret);
        goto done;
    }

    st = avformat_new_stream(out, NULL);
    if (!st) { ret = AVERROR(ENOMEM); goto done; }

    st->time_base = enc->time_base;      /* 期望值；write_header 后可能被 muxer 改写 */
    if ((ret = avcodec_parameters_from_context(st->codecpar, enc)) < 0) {
        print_err("avcodec_parameters_from_context", ret);
        goto done;
    }

    if ((ret = avio_open(&out->pb, OUT_MP4, AVIO_FLAG_WRITE)) < 0) {
        print_err("avio_open", ret);
        goto done;
    }

    av_dict_set(&opts, "movflags", "+faststart", 0);
    if ((ret = avformat_write_header(out, &opts)) < 0) {
        print_err("avformat_write_header", ret);
        goto done;
    }
    header_written = 1;

    printf("[编码] libx264 %dx%d@%d, preset=medium, crf=23, gop=%d, bf=%d\n",
           WIDTH, HEIGHT, FPS, enc->gop_size, enc->max_b_frames);
    dump_avcc(enc->extradata, enc->extradata_size);

    frame = av_frame_alloc();
    pkt = av_packet_alloc();
    if (!frame || !pkt) { ret = AVERROR(ENOMEM); goto done; }

    frame->format = enc->pix_fmt;
    frame->width  = WIDTH;
    frame->height = HEIGHT;
    if ((ret = av_frame_get_buffer(frame, 32)) < 0) {
        print_err("av_frame_get_buffer", ret);
        goto done;
    }

    for (int i = 0; i < FRAMES; i++) {
        if ((ret = av_frame_make_writable(frame)) < 0) {
            print_err("av_frame_make_writable", ret);
            goto done;
        }
        fill_frame(frame, i);
        frame->pts = i;                  /* 单位：enc->time_base = 1/30 s */

        if ((ret = encode_one(enc, frame, out, st, pkt, &npkts)) < 0) {
            print_err("encode_one", ret);
            goto done;
        }
    }

    /* 送入 NULL 触发编码器排空，把 B 帧延迟持有的包全部取出 */
    if ((ret = encode_one(enc, NULL, out, st, pkt, &npkts)) < 0) {
        print_err("encode flush", ret);
        goto done;
    }
    if ((ret = av_write_trailer(out)) < 0) {
        print_err("av_write_trailer", ret);
        goto done;
    }
    printf("[完成] 输入 %d 帧 → 写出 %lld 个 AVPacket\n",
           FRAMES, (long long)npkts);

done:
    av_dict_free(&opts);
    av_packet_free(&pkt);
    av_frame_free(&frame);
    if (out) {
        if (out->pb)
            avio_closep(&out->pb);
        avformat_free_context(out);
    }
    avcodec_free_context(&enc);
    (void)header_written;
    return ret < 0 ? 1 : 0;
}
```

编译并运行：

```bash
gcc -O2 -Wall -Wextra -std=c11 encode_h264_mp4.c \
    $(pkg-config --cflags --libs libavformat libavcodec libavutil) \
    -o encode_h264_mp4
./encode_h264_mp4
```

预期输出：

```text
[编码] libx264 640x360@30, preset=medium, crf=23, gop=60, bf=2
[封装] avcC: profile=100, compat=0x00, level=31, lengthSize=4, SPS=1
[完成] 输入 90 帧 → 写出 90 个 AVPacket
```

用 `ffprobe` 验证关键事实：

```bash
ffprobe -v error -select_streams v:0 \
  -show_entries stream=codec_name,profile,level,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames \
  -of default=nw=1 out_h264.mp4
```

```text
codec_name=h264
profile=High
level=31
width=640
height=360
pix_fmt=yuv420p
r_frame_rate=30/1
avg_frame_rate=30/1
nb_frames=90
```

再验证两种装箱：

```bash
# MP4 内部：用 avcC 的 4 字节长度前缀；抽 Annex-B 后可看到起始码
ffmpeg -i out_h264.mp4 -c copy -bsf:v h264_mp4toannexb -f h264 out.h264
xxd -l 48 out.h264
# 开头可能是 00 00 00 01 06 05 ...（x264 的 SEI）或 00 00 00 01 67 64 00 1F（SPS）
xxd -p out.h264 | tr -d '\n' | grep -o "0000016764001f"   # 确认 SPS 存在
ffprobe -v error -show_entries format=duration,size,bit_rate -of default=nw=1 out_h264.mp4
```

这里有四个容易踩的实现细节：

1. **`AV_CODEC_FLAG_GLOBAL_HEADER`**：不设则 SPS/PPS 可能被写进每个关键帧，`avcC` 缺失或为空；写 MP4/HLS fMP4 时务必打开。
2. **`av_packet_rescale_ts` 必须在 `avformat_write_header` 之后**：muxer 可能在写头部时改写 `st->time_base`；本程序在写包时读取**当时的** `st->time_base`，PTS/DTS 依然正确。
3. **收包循环不能漏**：`avcodec_send_frame` 返回 0 只表示帧被接收，真正的包要由 `avcodec_receive_packet` 取出；B 帧会让前几帧“只进不出”，必须持续 `drain_encoder`，最后再用 `NULL` 排空。只发不收会让 `send_frame` 返回 `EAGAIN`，处理不当就死循环或丢帧。
4. **`av_interleaved_write_frame` 接管包的所有权**：写出后 `pkt` 会被重置为空包；不要把同一个 `AVPacket` 同时交给两个 muxer，否则会 Double Free 或数据损坏。

## 推流与切片：RTMP/FLV 的低延迟 vs HLS 的确定性延迟

编码完成后，**RTMP/FLV** 追求“来一帧发一帧”的实时性，**HLS** 则以分片与 CDN 缓存换取可靠性与确定性延迟。

### RTMP/FLV：单连接、连续流

RTMP 基于 TCP 1935，握手后用 AMF 命令建连、发布（publish），媒体打成 FLV tag 连续传输。视频 tag 可简化为：

```text
[11 字节 Tag Header] + [VideoTagHeader] + [AVCPacketType + CompositionTime] + [AVCC NALU...]
```

- 第一个视频 tag 必须是 **AVC sequence header**（`AVCPacketType = 0`），载荷是 `avcC`，用来传 SPS/PPS；
- 后续帧为 `AVCPacketType = 1`，带 3 字节 `CompositionTime`（即 PTS 与 DTS 之差，B 帧时非零），后面是长度前缀的 NALU；
- 第一个音频 tag 是 AAC sequence header（AudioSpecificConfig），之后是裸 AAC 帧。FLV 传统以 H.264/AAC 为主，H.265/AV1 依赖 Enhanced RTMP 等扩展。

RTMP 延迟来自：**编码器缓冲 + TCP 拥塞/重传 + 播放器抖动缓冲 + GOP 首帧等待**；常规约 1～3 秒，GOP 压到 1 秒并关 B 帧/lookahead 可逼近 0.5～1.5 秒。常用参数：

```bash
ffmpeg -re -i out_h264.mp4 \
  -c:v libx264 -preset veryfast -tune zerolatency \
  -profile:v high -level 4.0 \
  -bf 0 -g 30 -keyint_min 30 -sc_threshold 0 \
  -b:v 2500k -maxrate 2500k -bufsize 5000k \
  -c:a aac -b:a 128k -ar 44100 -ac 2 \
  -flvflags no_duration_filesize \
  -f flv rtmp://127.0.0.1:1935/live/stream
```

- `-re` 让 ffmpeg 按原始帧率“实时”读输入；不加它会把 3 秒文件瞬间灌完，直播服务器会判为异常突发。
- `-tune zerolatency` 关闭 B 帧、lookahead 与同步 lookahead，并切到切片线程，**编码延迟最低**；代价是压缩率略降。
- `-g 30`（30 fps 下 1 秒一个关键帧）让新观众最多等 1 秒就能从 IDR 开始解码；`-sc_threshold 0` 避免场景切换把 GOP 切碎，便于稳定的切片/缓冲规划。
- 带宽严格受限时用 CBR（四个码率参数一致）并加 `nal-hrd=cbr`；普通直播用 capped VBR 更划算。
- `-flvflags no_duration_filesize` 让 FLV 元数据不写总时长/文件大小，避免服务器等待元数据。

### HLS：m3u8 + 分片 + CDN

HLS 用 `m3u8` 描述独立分片。传统分片是 **MPEG-TS**：188 字节包，复用 PAT/PMT/PES，音频为 ADTS AAC，SPS/PPS 随每个 IDR 重复；较新的 **fMP4** 用 `init.mp4`（含 `avcC`）加 `seg_xxx.m4s`（`moof`+`mdat`），播放列表以 `#EXT-X-MAP` 指向 init。fMP4 更贴近 CMAF/DASH，初始化只发一次；TS 兼容性更广。

```bash
# TS 分片（兼容性优先），2 秒一片、保留最近 6 片、删除旧片
ffmpeg -i out_h264.mp4 -c:v libx264 -preset veryfast -crf 23 \
  -profile:v high -level 4.0 \
  -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -f hls -hls_time 2 -hls_list_size 6 \
  -hls_flags delete_segments+independent_segments \
  -hls_segment_filename "ts_%03d.ts" live_ts.m3u8

# fMP4 分片（CMAF 风格）：init.mp4 + m4s_xxx.m4s，均在当前目录
ffmpeg -i out_h264.mp4 -c:v libx264 -preset veryfast -crf 23 \
  -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -f hls -hls_time 2 -hls_list_size 6 \
  -hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 \
  -hls_flags delete_segments+independent_segments \
  -hls_segment_filename "m4s_%03d.m4s" live_fmp4.m3u8
```

HLS 的延迟确定性来自分片长度：播放器至少拿到一个**完整**分片才能起播；直播还要预留 2～3 个分片的安全距离与播放列表刷新。粗算：分片 2 秒、缓冲 3 片、编码/网络/播放器缓冲合计约 1 秒，端到端约 7 秒——这就是“HLS 延迟 6～9 秒”的来源。把 `hls_time` 减到 1 秒并保持 `-g 30`，延迟可压到 3～5 秒，但分片数、请求数与码率切换开销都会上升。标准 LL-HLS 通过 0.2～0.5 秒的 part、阻塞式播放列表刷新把延迟压到 1～3 秒；FFmpeg 的 HLS muxer 以完整分片为主，若需要严格的 LL-HLS，通常要配合专门的打包器或服务器。延迟分解与取值边界见折叠块。

<details>
<summary>数学推导（可选看）：HLS 端到端延迟分解与分片对齐</summary>

设分片时长为 $T_{\text{seg}}$、播放器稳态落后 $N_{\text{seg}}$ 个分片，其余开销（编码、网络、播放器缓冲）合计 $T_{\text{other}}$，则

$$
L_{\text{HLS}} \approx N_{\text{seg}} \cdot T_{\text{seg}} + T_{\text{other}}
$$

- 取 $T_{\text{seg}} = 2\text{ s}$、$N_{\text{seg}} = 3$、$T_{\text{other}} \approx 1\text{ s}$，得 $L \approx 7\text{ s}$。
- 取 $T_{\text{seg}} = 1\text{ s}$、仍落后 3 片，则约 $4\text{ s}$；代价是分片数量翻倍、请求与切换开销上升。
- 关键帧对齐：30 fps 下要 2 秒分片，必须每 60 帧一个 IDR。若 `-g 90`，分片被拖到 3 秒；若保留场景切换检测，激烈片段会在任意时刻插 IDR，造成分片时长抖动。注意 `-hls_list_size 6` 只是播放列表保留窗口，不代表起播要等 6 片。

</details>

```svg
<!-- caption: 图 7-3：RTMP/FLV、HLS（2 s 分片）与 LL-HLS 的端到端延迟结构对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a73" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a73r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- timeline axis -->
  <line x1="70" y1="300" x2="760" y2="300" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#a73)"/>
  <g font-size="10" fill="var(--svg-muted)" text-anchor="middle">
    <text x="70" y="318">0 s</text>
    <text x="208" y="318">2 s</text>
    <text x="346" y="318">4 s</text>
    <text x="484" y="318">6 s</text>
    <text x="622" y="318">8 s</text>
    <text x="752" y="318">10 s</text>
  </g>
  <g stroke="var(--svg-border)" stroke-dasharray="3,4">
    <line x1="208" y1="60" x2="208" y2="300"/>
    <line x1="346" y1="60" x2="346" y2="300"/>
    <line x1="484" y1="60" x2="484" y2="300"/>
    <line x1="622" y1="60" x2="622" y2="300"/>
  </g>

  <!-- RTMP row -->
  <text x="20" y="86" fill="var(--svg-ink)" font-size="11.5" font-weight="bold">RTMP / FLV</text>
  <text x="20" y="102" fill="var(--svg-muted)" font-size="10">逐帧发送</text>
  <rect x="70" y="68" width="345" height="34" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="242" y="90" fill="var(--svg-green)" font-size="10.6" font-weight="bold" text-anchor="middle">编码 → 立即推流 → 播放（无分片边界）</text>
  <line x1="70" y1="58" x2="70" y2="64" stroke="var(--svg-green)" stroke-width="2"/>
  <line x1="70" y1="52" x2="132" y2="52" stroke="var(--svg-green)" stroke-width="1.4" marker-end="url(#a73)"/>
  <text x="140" y="56" fill="var(--svg-green)" font-size="10" font-weight="bold">端到端约 0.8～2 s</text>

  <!-- HLS row -->
  <text x="20" y="160" fill="var(--svg-ink)" font-size="11.5" font-weight="bold">HLS（TS / fMP4）</text>
  <text x="20" y="176" fill="var(--svg-muted)" font-size="10">2 s 分片</text>
  <g font-size="10.2" text-anchor="middle">
    <rect x="70" y="132" width="136" height="34" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="138" y="153" fill="var(--svg-ink)">S0 0–2 s</text>
    <rect x="208" y="132" width="136" height="34" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="276" y="153" fill="var(--svg-ink)">S1 2–4 s</text>
    <rect x="346" y="132" width="136" height="34" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="414" y="153" fill="var(--svg-amber)" font-weight="bold">S2 4–6 s</text>
    <rect x="484" y="132" width="136" height="34" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="552" y="153" fill="var(--svg-ink)">S3 6–8 s</text>
    <rect x="622" y="132" width="138" height="34" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="691" y="153" fill="var(--svg-ink)">S4 8–10 s</text>
  </g>
  <line x1="414" y1="106" x2="414" y2="126" stroke="var(--svg-rose)" stroke-width="1.4" marker-end="url(#a73r)"/>
  <text x="500" y="120" fill="var(--svg-rose)" font-size="10" font-weight="bold" text-anchor="middle">S2 完整后才可稳定起播 / 切档</text>
  <line x1="346" y1="178" x2="484" y2="178" stroke="var(--svg-rose)" stroke-width="1.4" marker-end="url(#a73r)"/>
  <text x="414" y="192" fill="var(--svg-rose)" font-size="10" text-anchor="middle">稳态落后约 2～3 个分片 → 端到端 6～9 s</text>

  <!-- LL-HLS row -->
  <text x="20" y="244" fill="var(--svg-ink)" font-size="11.5" font-weight="bold">LL-HLS</text>
  <text x="20" y="260" fill="var(--svg-muted)" font-size="10">0.5 s part</text>
  <g text-anchor="middle" font-size="10">
    <rect x="70" y="222" width="32" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="104" y="222" width="32" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="138" y="222" width="32" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="172" y="222" width="32" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="206" y="222" width="32" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <rect x="240" y="222" width="32" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  </g>
  <text x="290" y="242" fill="var(--svg-teal)" font-size="10.2" font-weight="bold">part 级别发布 + 阻塞式刷新</text>
  <text x="70" y="276" fill="var(--svg-teal)" font-size="10" font-weight="bold">端到端约 1.5～3 s；需要专用打包器 / 服务器支持</text>

  <!-- bottom notes -->
  <rect x="24" y="324" width="752" height="32" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="400" y="339" fill="var(--svg-ink)" font-size="10" text-anchor="middle">关键帧边界决定分片边界：30 fps × 2 s = 60 帧；GOP=90 → 3 s 分片；</text>
  <text x="400" y="352" fill="var(--svg-ink)" font-size="10" text-anchor="middle">场景切换插帧会打乱对齐，需 scenecut=0 或 force_key_frames</text>
</svg>
```

| 方案 | 传输 | 分片/边界 | 典型端到端延迟 | 关键帧要求 | 适用 |
| --- | --- | --- | --- | --- | --- |
| **RTMP/FLV** | TCP 长连接 | 无分片，逐帧 | 0.8～2 s（低延迟配置） | 新观众从最近 IDR 开始 | 直播互动、OBS 推流、低延迟监控 |
| **HLS + TS** | HTTP/CDN | 2～6 s 分片 | 6～9 s（2 s × 3） | 每个分片以 IDR 开头，SPS/PPS 随 IDR 重复 | 通用直播、点播、电视端 |
| **HLS + fMP4** | HTTP/CDN | 2～6 s 分片 | 6～9 s | 每个分片以 IDR 开头，init 带 avcC | CMAF/DASH 共用、现代浏览器 |
| **LL-HLS** | HTTP/CDN | 0.2～0.5 s part | 1.5～3 s | part 边界无需 IDR，但分片需可独立解码 | 低延迟直播、体育赛事 |

关键帧对齐的算例很直接：30 fps 配 `-hls_time 2` 需要 `-g 60`；若误写 `-g 90`，每 3 秒才有一个 IDR，实际分片变成 3 秒，延迟同比例增加；`-g 250` 更会被拖到约 8.3 秒。若保留场景切换检测，激烈片段可能在 1.2 秒处插入 IDR，导致分片抖动；因此直播切片常设 `scenecut=0`，或改用 `-force_key_frames` 精确控制。

> [!CAUTION]
> 推流与切片场景一律不要用 `-c copy` 直接把任意输入转成 HLS/RTMP：输入的关键帧间隔、SPS/PPS 位置、时间戳连续性未必满足目标协议；轻则首屏黑屏、切片时长抖动，重则连不上或花屏。必须重编码时，确保 `-g`/`-keyint_min`/`-sc_threshold`、SPS/PPS 与音频编码参数成套配置。

## 面试高频与速查

**Q：CRF、CBR、VBR、ABR 怎么选？**
A：CRF 盯主观质量，码率随内容波动，适合点播/归档/画质优先；CBR 钉死瞬时码率并用 filler 填充，适合广电、卫星、严格带宽；VBR 在平均与峰值间分配（`-b:v` + `-maxrate` + `-bufsize`），直播最常用；ABR 以目标平均码率为锚，1-pass 不可控，2-pass 才能把体积压准，适合要控文件大小的点播。

**Q：`-crf 23` 和 `-qp 23` 是一回事吗？**
A：不是。CRF 是质量目标，编码器按帧复杂度自适应调整 QP（并考虑 AQ、psy 等）；`-qp` 是固定 QP，不做主观质量自适应，容易在简单帧浪费比特、复杂帧画质塌方，通常只用于码流分析、质量评测或特殊硬件管线。`-crf 0` 是无损，同样不等于“固定 QP 0”。

**Q：1080p60 为什么在只支持 Level 4.1 的设备上播不了？**
A：Level 是硬上限。1080p60 每帧 8,160 个宏块、每秒 489,600 个宏块，超过 Level 4.1 的 `MaxMBPS = 245,760`；Level 4.2 的 `MaxMBPS = 522,240` 才放得下。1080p30 每秒 244,800 个宏块，刚好卡进 4.0/4.1。填错 level 时，严格解码器会直接拒播。

**Q：Annex-B 和 AVCC 有什么区别？怎么互换？**
A：Annex-B 在每个 NALU 前放 `00 00 00 01`（或 3 字节）起始码，靠扫描切分，TS/FLV/裸流常用；AVCC 用 4 字节（由 `lengthSizeMinusOne` 决定）大端长度前缀，MP4 样本常用，参数集放在 `avcC`。MP4→Annex-B 用 `-bsf:v h264_mp4toannexb`（或自己把长度换起始码）；反方向由 MP4 muxer 完成，**这个 BSF 是单向的**。

**Q：为什么 TS/FLV 里 SPS/PPS 要反复出现，而 MP4 只放一次？**
A：MP4 有 `avcC` 全局配置盒（`AV_CODEC_FLAG_GLOBAL_HEADER` 让编码器把参数集写进 `extradata`），解码器打开文件就能拿到；TS 没有这种全局盒，观众可能中途加入或切档，所以 SPS/PPS 必须在每个 IDR 前带内可达；FLV 用第一个 `AVCPacketType=0` 的序列头承载 `avcC`，丢失序列头会黑屏到下一个 IDR。

**Q：HLS 延迟为什么总在 6～9 秒？怎么降？**
A：播放器要拿到完整分片才能起播，还要落后 2～3 片防抖；2 秒片 × 3 片 + 约 1 秒开销 ≈ 7 秒。降延迟靠缩短分片/使用 LL-HLS 的 part 与阻塞式刷新，同时 `-g` 必须等于 `hls_time × fps`（30 fps × 2 s = 60 帧），并关掉场景切换插帧，否则分片被拖长、延迟更糟。

**Q：为什么推流/HLS 不能随便 `-c copy`？**
A：`-c copy` 不改码流，只重新封装。如果输入的关键帧间隔、SPS/PPS 位置、时间戳连续性不满足目标协议，就会出现首屏黑屏、分片抖动、花屏或连不上。只有当你确认输入已经按目标 GOP/参数集/时间基生产（例如自己编的 `-g 60` 源），才适合 copy；否则必须重编码，并把 `-g/-keyint_min/-sc_threshold` 与音频参数成套配置。

**Q：MP4 网页端为什么不能边下边播？`+faststart` 做了什么？**
A：MP4 的索引在 `moov` 盒里。普通封装把 `moov` 写在文件末尾，浏览器必须拿到末尾才能开始播放；`-movflags +faststart` 会在写完后把 `moov` 前移到 `mdat` 之前（需要二次读写），于是拿到头部即可起播。

**Q：`-preset` 和 `-tune` 怎么选？`zerolatency` 牺牲了什么？**
A：preset 用编码时间换压缩率，越慢通常同画质码率越低但收益递减；tune 是内容/目标偏置，`film`/`animation` 针对内容，`zerolatency` 关闭 B 帧、lookahead 并改用切片线程，牺牲压缩率换最低编码延迟；`fastdecode` 关 CABAC/去块/加权预测，方便低端解码设备但码率上升。

**一句话记住：**

- 要画质用 CRF，要体积用 2-pass ABR，要稳定带宽用 CBR/capped VBR，不要把 CRF 当码率用。
- `-g` 对齐分片，`-keyint_min` 固定最短 GOP，`-sc_threshold 0` 防场景切换打乱；新观众从 IDR 开始。
- MP4 参数集在 `avcC`；TS/FLV 参数集随 IDR 带内；MP4→TS 用 `h264_mp4toannexb`。
- `+faststart` 把 `moov` 前移；`-tune zerolatency` 关 B 帧与 lookahead。
- 推流切片先保证关键帧、参数集、时间戳三件事，再谈码率和画质。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 指定 `-b:v 4M` 后文件大小仍与目标差很多 | 用了 CRF 却同时给了码率，或 ABR 只跑 1-pass，遇到复杂内容超支 | 明确目标：要体积用 2-pass ABR 或 capped VBR；要画质用 CRF 并接受码率波动 |
| 直播网络稍抖就卡顿、码率峰值打满上行 | 只设了平均码率，没有 `-maxrate`/`-bufsize` 约束 | 用 capped VBR：`-b:v 4M -maxrate 6M -bufsize 12M`；CBR 则四参数一致 + `nal-hrd=cbr` |
| 1080p60 在 4.0 播放器上报错或不播 | Level 4.0 的 `MaxMBPS=245,760` 容不下 489,600 | 设 `-level 4.2`（或让编码器自动选），并用 `ffprobe` 检查 `level` |
| 硬件盒子播不了编码结果 | 用了 `high` 的 8×8 变换/CABAC，或 B 帧，而设备只支持 baseline/main | 目标设备优先：`-profile:v baseline -level 3.1`（禁 B 帧/CABAC）；确认 H.264 而非 HEVC |
| HLS 分片时长忽长忽短、起播慢 | GOP 与 `-hls_time` 不匹配，或场景切换/关键帧间隔引入了额外 IDR | `-g` 与 `hls_time × fps` 对齐；`-keyint_min` 固定；`scenecut=0` 或 `force_key_frames`；用 `ffprobe -show_packets` 检查关键帧位置 |
| 从 MP4 抽 Annex-B 后开头缺 SPS/PPS | `extradata` 丢失（如错误转封装），或 `h264_mp4toannexb` 未插入参数集 | 检查 `-bsf:v h264_mp4toannexb`；确认 MP4 的 `extradata` 以 `01` 开头且含 `67`/`68` |
| MP4 生成后网页端不能边下边播 | `moov` 在文件末尾，需下载完整文件才能起播 | 加 `-movflags +faststart`（二次写入把 `moov` 前移）；本程序已设置 |
| 推流延迟始终 2 秒以上，设 `-tune zerolatency` 也没用 | 只改了编码器，但没关 B 帧/lookahead，或 GOP 过大；播放器缓冲也在拖后腿 | 同时设 `-tune zerolatency -bf 0 -g 30 -keyint_min 30`；检查播放器缓冲与服务器 GOP 缓存 |
| 视频用 `-c copy` 转 TS 后花屏 | MP4 的 AVCC 样本被直接 TS 封装，缺少起始码与参数集 | 使用 `-bsf:v h264_mp4toannexb`；或重编码 |

### 排错命令与定位步骤

1. **先核对编码参数是否符合预期**：`profile`、`level`、分辨率、像素格式、帧率、总帧数、码率，一条命令全部拿到；与 `-g`、`-bf`、`-crf` 的预期对照。
   ```bash
   ffprobe -v error -select_streams v:0 \
     -show_entries stream=codec_name,profile,level,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames,bit_rate \
     -of default=nw=1 out_h264.mp4
   ffprobe -v error -show_entries format=duration,size,bit_rate -of default=nw=1 out_h264.mp4
   ```
2. **查关键帧位置与 GOP 是否符合切片要求**：列出所有带 `K` 的包的时间戳，间隔应约等于 `hls_time`；如果间隔忽长忽短，优先查 `-sc_threshold` 与 `-keyint_min`。
   ```bash
   ffprobe -v error -select_streams v:0 -show_entries packet=pts_time,flags \
     -of csv=p=0 out_h264.mp4 | awk -F, '$2 ~ /K/ {print $1}'
   ffprobe -v error -select_streams v:0 -count_frames \
     -show_entries stream=nb_read_frames -of default=nw=1 out_h264.mp4
   ```
3. **查两种装箱与 SPS/PPS**：把 MP4 抽成 Annex-B 后看起始码与 NAL 头；开头是 `06`（SEI）还是 `67`（SPS）都正常，但 SPS 必须最终可达。
   ```bash
   ffmpeg -y -v error -i out_h264.mp4 -c copy -bsf:v h264_mp4toannexb -f h264 out.h264
   xxd -l 64 out.h264
   xxd -p out.h264 | tr -d '\n' | grep -o "0000016764001f" | head -3
   ```
4. **查 HLS 分片时长与首帧**：逐片打印时长并检查首包是否关键帧；`TARGETDURATION` 是播放列表对最大分片时长的取整声明，`hls_time=2` 时通常为 2，若某版本/素材实测分片略超 2.0 s 而显示 3，先以实测为准并在验收记录里注明。
   ```bash
   for f in seg_*.ts; do
     dur=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$f")
     first=$(ffprobe -v error -select_streams v:0 -show_entries packet=flags -of csv=p=0 "$f" | head -1)
     printf '%s duration=%s first_flags=%s\n' "$f" "$dur" "$first"
   done
   grep -E 'EXT-X-(TARGETDURATION|MEDIA-SEQUENCE|ENDLIST)' live.m3u8
   ffmpeg -v error -i live.m3u8 -f null -
   ```
5. **查“码率/体积对不上”与推流异常**：先看单遍/两遍日志中的实际输出码率，再用 `ffprobe` 验文件；推流卡顿用 `-v verbose` 与 `-stats` 观察 `speed`、丢帧和重连，必要时用 `ffprobe` 分析录制下来的 FLV 时间戳与关键帧间隔。
   ```bash
   ffmpeg -v info -i src.mp4 -c:v libx264 -preset fast -b:v 2M -pass 1 -passlogfile x264log -an -f null /dev/null
   ffmpeg -v info -i src.mp4 -c:v libx264 -preset fast -b:v 2M -pass 2 -passlogfile x264log -c:a aac -b:a 128k out_2m.mp4
   ffprobe -v error -show_entries format=duration,size,bit_rate -show_entries stream=codec_name,bit_rate -of default=nw=1 out_2m.mp4
   ```

### 工程实践建议

- **码控按交付目标选**：画质优先用 CRF（可配 `-maxrate`/`-bufsize` 做 capped CRF）；体积优先用 2-pass ABR；带宽硬约束用 CBR 并接受 filler 与画质起伏。不要把 CRF 与 `-b:v` 混着当“保险”。
- **GOP 与分片时长做成一个配置项**：`gop = hls_time × fps`，同时固定 `-keyint_min`、关场景切换，或直接 `-force_key_frames "expr:gte(t,n_forced*2)"`；改帧率时记得同步改 GOP。
- **兼容性清单**：目标设备支持什么 profile/level、是否支持 B 帧与 CABAC、容器是 TS 还是 fMP4、音频是 AAC-LC 还是别的、分辨率/像素格式是否 `yuv420p`，上线前在真实设备上抽测。
- **封装细节**：MP4 点播加 `-movflags +faststart`；TS 注意 SPS/PPS 与时间戳连续性；HLS 点播加 `-hls_playlist_type vod`；RTMP 推流加 `-flvflags no_duration_filesize` 并确认服务器支持。
- **可观测性**：记录输出帧率、实际码率、关键帧间隔、分片时长、`ffmpeg` 的 `speed` 与丢帧数；HLS 额外看播放列表刷新与 404/首片耗时。事故复盘时这些指标比“感觉卡”有用得多。
- **不要用 shell 拼不可信输入**：URL、文件名、滤镜参数都可能来自用户；服务端用参数数组调用（如 Python `subprocess.run([...])`），限制协议与重定向，避免命令注入。

## 实战小任务：HLS 2 秒切片与关键帧对齐验收

**目标（20～30 分钟）**：自己生成 6 秒、30 fps、GOP 60 的素材，切成 3 个 2 秒 TS 分片，逐片验证“首帧是关键帧、时长约 2 秒、播放列表合法、端到端可解码”，再亲手制造一次 `-g` 与 `hls_time` 不匹配的分片抖动。

**步骤 1：生成受控源**

```bash
ffmpeg -y -f lavfi -i testsrc2=size=1280x720:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 6 \
  -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p \
  -g 60 -keyint_min 60 -sc_threshold 0 -bf 2 \
  -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -movflags +faststart src.mp4
```

**步骤 2：按 2 秒分片做 VOD HLS**

```bash
ffmpeg -y -i src.mp4 -c:v libx264 -preset veryfast -crf 23 \
  -profile:v high -level 4.0 -pix_fmt yuv420p \
  -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -f hls -hls_time 2 -hls_playlist_type vod \
  -hls_segment_filename "seg_%03d.ts" live.m3u8
```

**步骤 3：逐片验收**

```bash
ls -lh seg_*.ts live.m3u8
grep -E 'EXT-X-(TARGETDURATION|MEDIA-SEQUENCE|ENDLIST)' live.m3u8
for f in seg_*.ts; do
  dur=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$f")
  first=$(ffprobe -v error -select_streams v:0 -show_entries packet=flags -of csv=p=0 "$f" | head -1)
  printf '%s duration=%s first_flags=%s\n' "$f" "$dur" "$first"
done
ffprobe -v error -show_entries format=duration -of default=nw=1 live.m3u8
ffmpeg -v error -i live.m3u8 -f null -
```

**预期输出（示意，TS 时长与 flags 字符串随版本略有差异）**

```text
seg_000.ts  duration=2.000000  first_flags=K__
seg_001.ts  duration=2.000000  first_flags=K__
seg_002.ts  duration=2.000000  first_flags=K__
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-ENDLIST
duration≈6.0
# 最后一条 ffmpeg 命令无错误输出即通过
```

若实测最大分片略超 2.0 s，个别版本会把 `TARGETDURATION` 写成 3；以 `grep` 到的值和实测时长为准，关键是“每个分片都以关键帧开头、时长稳定在 2 秒附近”，并在验收记录里写明版本与取值。

**验收标准**

- 通常 3 个分片，每个时长在 1.9～2.1 秒之间；每个分片的首个视频包 flags 含 `K`（IDR 开头）；播放列表以 `ENDLIST` 结束，`TARGETDURATION` 与实测最大分片时长一致（2 秒片通常为 2，超出时见上注）。
- `ffmpeg -v error -i live.m3u8 -f null -` 无报错；整条播放列表时长约 6 秒；关键帧位置为 0/2/4 秒（30 fps × 2 s = 60 帧）。
- 能解释：为什么这里用 `-g 60` 而不是默认 250；`-keyint_min` 与 `-sc_threshold 0` 各自防的是什么；为什么 `-hls_playlist_type vod` 会补 `ENDLIST`。

**可选扩展（挑一个）**：① 把源改成 `-g 90 -keyint_min 90` 再打包，观察分片变成约 3 秒、`TARGETDURATION` 随之增大到约 3，记录延迟变化；② 用同一素材做 CRF 23 与 2-pass `-b:v 2M` 两版，比较体积、码率与主观画质，回答“固定体积该选哪个”；③ 改成 fMP4 分片（`-hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4`），检查 `init.mp4` 与 `#EXT-X-MAP`。

## 本章小结

- **码控是选约束**：CRF 盯主观质量、码率随内容波动；CBR 钉死瞬时码率并用 filler 填充；VBR 在平均与峰值间分配；ABR 用 2-pass 统计逼近平均目标。体积换算就是“字节 = 码率 × 时长 ÷ 8”。
- **参数各管一段**：preset 用时间换压缩率，tune 做内容/延迟偏置；profile/level 是兼容性硬上限（1080p30 卡 Level 4.0，1080p60 需 4.2）；bf 影响压缩率与重排延迟，g 决定关键帧间隔与切片能力。
- **两种装箱**：Annex-B 用 `00 00 00 01` 起始码和 `03` 防竞争，TS/FLV/裸流常用；AVCC 用长度前缀，参数集放 `avcC`，MP4 常用。MP4→TS 用 `h264_mp4toannexb`，反方向由 muxer 完成。
- **参数集必须可达**：MP4 带外（`avcC`/`GLOBAL_HEADER`）、TS 随 IDR 重复、RTMP 走 FLV 序列头；随机访问点要从 IDR 开始，普通 I 帧不保证干净边界。
- **编码程序纪律**：`AV_CODEC_FLAG_GLOBAL_HEADER` 写 `avcC`；`send_frame` 后持续 `receive_packet` 并在末尾 `NULL` 排空；`av_packet_rescale_ts` 用写头后的实际 `st->time_base`；`av_interleaved_write_frame` 会接管包所有权。
- **推流切片**：RTMP/FLV 逐帧低延迟（约 0.8～2 s），HLS 用分片换可靠（2 s × 3 片约 6～9 s）；`-g` 必须与分片时长对齐，用 `-keyint_min` 与 `-sc_threshold 0` 或 `force_key_frames` 消除抖动；`faststart` 让 MP4 网页端可边下边播。

下一章我们把编码后的包、解码后的帧与音频采样全部接入时间轴：为什么各自播放必然失步？Audio/Video/External 三种主时钟如何选择？解码线程、渲染线程与音频回调如何用有界安全队列协作？我们将在迷你播放器核心代码中把同步公式与队列一一兑现。

## 动手练习与思考题

**练习 1（CRF 与文件体积）**：1080p30 的一段 10 秒素材在 CRF 23、preset medium 下测得视频码率 4.0 Mbps。若改为 CRF 29，估算视频码率与 10 秒文件大小；若要压到 2.5 MB 以内且画质尽量稳定，应优先考虑 CRF 还是 2-pass ABR？说明理由。

<details>
<summary>参考答案与解题思路</summary>

- 经验规则：CRF 每增加 6，码率约减半。CRF 23 → 29 正好 +6，故码率约 $4.0 / 2 = 2.0\text{ Mbps}$。
- 10 秒体积：$S = (2.0 \times 10^6 \times 10) / 8 = 2{,}500{,}000$ 字节，约 2.38 MiB（按 4 Mbps 算则是 5 MB）。
- 若目标是“2.5 MB 以内且画质尽量稳定”，**优先 2-pass ABR**（配合 capped VBR，例如 `-b:v 2M -maxrate 2.8M -bufsize 4M`）。原因：CRF 只能预测“大概减半”，遇到复杂片段仍可能超出 2.5 MB；2-pass 通过第一遍统计复杂度，在第二遍把总比特精确分配到各帧，体积可控。若允许体积浮动、只追求主观质量，CRF 29 更省事；10 秒样本太短，CRF 半规则误差大，应以实测为准。

</details>

**练习 2（Annex-B 与 AVCC 转换）**：某 MP4 视频样本的十六进制为 `00 00 00 1A 65 88 84 00 33 FF ...`。写出它对应的 Annex-B 字节序列；如果该样本长度为 38 字节，说明 `1A` 的含义与边界如何校验。再把 `00 00 00 01 67 ...` 与 AVCC 头部 `01 64 00 1F FF E1` 对应起来。

<details>
<summary>参考答案与解题思路</summary>

- 第 1～4 字节 `00 00 00 1A` 是大端长度，$0x1A = 26$，表示其后的 NALU 长 26 字节；整个样本长度应为 $4 + 26 = 30$ 字节。若样本总长 38 字节，则后面还应有更多 `[长度][NALU]`；所有长度字段与载荷之和必须恰好等于 38，否则样本损坏或 `lengthSize` 不是 4。
- 转换为 Annex-B：把 4 字节长度换成起始码 `00 00 00 01`，得到 `00 00 00 01 65 88 84 00 33 FF ...`（后续为 26 字节 NALU）。若 NALU 载荷里出现 `00 00 00/01/02/03`，Annex-B 写入端会插入 `03` 防竞争；从 AVCC 转 Annex-B 时通常是由编码端已做好防竞争的 EBSP 直接搬运（`h264_mp4toannexb` 处理参数集并转换长度）。
- `00 00 00 01 67 ...` 是 Annex-B 下的 SPS 起始码 + NAL 头 `0x67`；在 MP4 中对应 `avcC` 内 `[2 字节 SPS 长度][67 ...]` 的条目。`01 64 00 1F FF E1`：version=1、profile=0x64（High）、compat=0、level=0x1F（3.1）、`FF` 表示 lengthSize=4、`E1` 表示 1 个 SPS。二者描述同一套 SPS/PPS，只是“带内起始码”与“带外 avcC + 样本长度前缀”的装箱不同。

</details>

**练习 3（GOP、切片与延迟）**：30 fps 直播，HLS 目标分片 2 秒，`-hls_list_size 6`。若编码器实际 `-g 90`，且未关闭场景切换关键帧，请分析分片时长、端到端延迟与切档行为；应如何修改参数使分片稳定在 2 秒？如果改用 LL-HLS 0.5 秒 part，延迟大致降到多少？

<details>
<summary>参考答案与解题思路</summary>

- `-g 90` 表示最长 3 秒才出现一个关键帧（30 fps）。HLS muxer 只能在关键帧处切分片，因此即使 `hls_time=2`，实际分片也会被拖到约 3 秒；场景切换在 1.2 秒处插 IDR 时，分片还会在 1.2/1.8 秒间抖动。
- 延迟：$L \approx N_{\text{seg}} \cdot T_{\text{seg}} + T_{\text{encode}} + T_{\text{net}} + T_{\text{buf}}$。分片 3 秒、落后 2～3 片，即约 $6 \sim 9$ 秒再加开销，且 `-hls_list_size 6` 只是保留窗口，不代表起播要等 6 片。
- 修正：`-g 60 -keyint_min 60 -sc_threshold 0`（或 `-x264-params "keyint=60:min-keyint=60:scenecut=0"`）使每 2 秒一个 IDR；也可用 `-force_key_frames "expr:gte(t,n_forced*2)"` 强制。音频保持 AAC、`-ar 48000`，避免音视频时长漂移。
- LL-HLS 用 0.2～0.5 秒 part 并阻塞式刷新播放列表，延迟可降到约 1.5～3 秒；但需要播放器与服务器支持部分分片，FFmpeg 的默认 HLS muxer 并非完整 LL-HLS 实现。

</details>

**练习 4（Level 与宏块算例）**：一台设备最高只支持 H.264 Level 4.1，另一台支持 Level 4.2。现要输出 1920×1080@60 fps，帧结构为逐行 4:2:0、GOP 60。请用 `MaxFS` 与 `MaxMBPS` 判断哪台设备能承载，并说明 1080p 为什么要编码 1088 行再裁剪。

<details>
<summary>参考答案与解题思路</summary>

- 1080p 的宏块数：宽 $1920/16 = 120$，高按宏块对齐为 $68$，共 $120 \times 68 = 8160$ 个宏块。Level 4.0/4.1 的 `MaxFS = 8192`，8160 可以放下；但 60 fps 的宏块速率为 $8160 \times 60 = 489{,}600$。
- Level 4.0/4.1 的 `MaxMBPS = 245{,}760`，489,600 超出约一倍，**不支持**；Level 4.2 的 `MaxMBPS = 522{,}240`，489,600 可以容纳，且 `MaxFS = 8704` 也满足，因此**只有 Level 4.2 的设备能承载**。
- 1080 不能被 16 整除（$1080 / 16 = 67.5$），而宏块必须整块编码，所以高度向上取整到 $68 \times 16 = 1088$ 行；SPS 中设置 `frame_cropping_flag=1`、`frame_crop_bottom_offset=4`（4:2:0 逐行下每单位 2 行），解码显示时裁掉底部 8 行得到 1080。若不裁剪，播放器会多显示 8 行边缘。

</details>
