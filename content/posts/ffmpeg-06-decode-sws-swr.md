---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 6
series_title: FFmpeg
tags: [FFmpeg, 音视频, C/C++]
title: FFmpeg 06 · 解码、图像缩放与音频重采样实战
summary: 用 C 跑通解码—缩放—重采样管线：吃透 send/receive 状态机与 NULL 排空，避开 linesize 对齐、色彩范围与重采样尾样本的坑，附可编译程序、验收命令与面试速查。
---

## 本章目标与前置知识

第 5 章把压缩字节流从容器里“拆”了出来，但 `AVPacket` 仍是一堆只能由解码器读懂的语法元素；真正能送进 GPU 纹理、声卡缓冲或 AI 推理张量的，是解码后的 `AVFrame`。从 `AVPacket` 到 `AVFrame` 的这段路上，埋着三类最常见的线上事故：**漏写排空导致末尾丢帧**、**把 `linesize` 当有效宽度导致画面斜切或花屏**、**重采样与定长编码帧对不上导致声音越来越慢或戛然而止**。读完本章后，你应当能够：

- **能写对解码循环**：按 `avcodec_send_packet` / `avcodec_receive_frame` 契约写出“一进多出”的循环，正确区分 `EAGAIN`、`AVERROR_EOF` 与真错误，不把“暂时没帧”当结束。
- **能排空且不丢尾帧**：输入结束后执行“收空 → 发 `NULL` → 收到 EOF”，说清 B 帧再排序为什么让最后 1～2 帧滞留，音频为什么也会少 20～40 ms。
- **能按 `linesize` 正确读写帧**：区分有效行宽与行距，写出不斜切、不越界的逐行拷贝和 PPM 输出；拿到负 `linesize` 时知道怎么处理。
- **能做格式转换**：用 `libswscale` 完成 YUV420p → RGB24，定位“发灰/偏色”是 Range 还是 BT.601/709 矩阵问题，并用 `libswresample` 完成采样率、声道、格式转换。
- **能把音频拼成定长帧**：用 `AVAudioFifo` 把 480 采样输入拼成 1024 采样输出，流结束时冲刷 `swr` 与 FIFO 余量，避免结尾短几十毫秒。
- **能验收并面试**：编译运行 `decode_to_ppm_pcm.c`，用 `xxd`、`ffprobe` 验证帧数、文件大小与时长；面试能答状态机、排空、linesize 和颜色范围四类高频题。

**前置知识**：第 3 章的 I/P/B 帧与 GOP、第 4 章的 `AVRational`、Packed/Planar 与帧长概念、第 5 章的 `AVCodecParameters` 与引用计数，以及 C 语言动态内存与指针运算。

## 程序员视角：这章用在哪

**不做算法工程师，为什么还要懂解码和重采样？** 因为 AI 模型、图形引擎和播放器都不吃“压缩包”，它们吃的是排好格式的像素矩阵和采样数组。你喂给检测模型的是一张 RGB 图，但拿到的是 YUV420p；你要送入声卡或 ASR 的是一段 16 kHz 单声道 PCM，但解码器给的是 48 kHz 浮点立体声。这些转换本身不追求“发明算法”，追求的是**格式对、步长对、时间对、不崩**——这正是工程岗最值钱的部分。

**真实工作场景。** 短视频 App 的编辑与导出：解码成帧后做滤镜、缩放、拼接，再用 `sws_scale` 转成编码器/GPU 纹理需要的格式；监控与录播服务：把摄像头流裁切、缩放到固定分辨率，或把 44.1 kHz 音频转成 48 kHz 统一入库；AI 应用：视频抽帧送目标检测/OCR，音频转写前把 AAC 解成 16 kHz 单声道 PCM，多模态训练数据清洗时批量解码并检查帧数；桌面/嵌入式播放器：解码后的 YUV 直接送 GPU，音频重采样后进 SDL/ALSA 回调；语音会议：重采样、混音、按 20 ms 帧对齐后送 Opus。

**常见技术栈。** C/C++ 侧是 FFmpeg 的 `libavcodec` + `libswscale` + `libswresample`，播放器如 mpv、VLC，跨平台音视频库如 libobs；Python 侧用 PyAV 暴露 `AVFrame`，OpenCV 的 `VideoCapture`/`VideoWriter` 后端通常就是 FFmpeg，NumPy/PyTorch 负责把帧转成张量；音频侧常用 `soundfile`、`torchaudio`、`sox` 做加载与重采样。理解 `linesize` 和 planar 布局后，看这些封装层的“为什么数据是歪的/为什么声道反了”会快很多。

- **面试怎么问**：解码状态机（`EAGAIN`/EOF/排空）、`has_b_frames` 与尾帧、`linesize` 对齐、YUV420p 内存布局、Limited/Full Range 与 BT.601/709、重采样延迟与 `AVAudioFifo`，是音视频客户端、转码服务、AI 数据管线岗位的高频题。面试官常从“300 帧只解出 298 帧”或“1366 宽画面斜切”切入，这两题本章都有完整答案。
- **可以先跳过**：swscale 内部滤波器与 SIMD 实现、色彩矩阵的数值推导、`swr` 重采样滤波器的窗函数设计、完整示例程序中逐行的错误处理，都可以先略过；第一次只需跑通“解码 300 帧 + 写 5 张 PPM + 输出 10 秒 PCM”的主流程，再按报错回来查细节。
- **为什么值得投入**：帧格式、步长、颜色范围、采样率是 AI 预处理与播放器渲染的共同语言；这些细节不搞对，模型输入和屏幕输出都会“看起来怪”，却很难定位。
- **动手顺序**：先跑 `decode_to_ppm_pcm.c` 并用 `xxd`/`ffprobe` 验收，再做本章的 1366×768 小任务，最后把 `sws`/`swr` 复用到自己的项目里。

## 解码状态机：一进多出与 EAGAIN/EOF 的分工

FFmpeg 从 3.1 起用“**发送—接收**”模型取代了 `avcodec_decode_video2` 那种“一个包进、一帧出”的旧接口。新模型把解码器视为一个有内部缓冲的状态机：**喂进去的是压缩包，吐出来的是原始帧，两者不是一一对应**。一次 `send` 之后可以 `receive` 零次到多次；反过来，想继续 `send` 之前，必须先把已经产出的帧收干净。API 的返回值就是这套契约的编码：

| 调用 | 返回值 | 确切含义 | 调用方下一步 |
| --- | --- | --- | --- |
| `avcodec_send_packet(ctx, pkt)` | `0` | 包已被解码器接收（不等于已解出帧） | 立刻循环 `receive` |
| `avcodec_send_packet` | `AVERROR(EAGAIN)` | 输出队列未排空，包**没有被接收** | 先 `receive` 到 `EAGAIN`，再重发同一个包 |
| `avcodec_send_packet` | `AVERROR_EOF` | 解码器已经处于排空完成态 | 不应再喂包 |
| `avcodec_send_packet(ctx, NULL)` | `0` | 送入“输入结束”哨兵，触发内部排空 | 循环 `receive` 到 `AVERROR_EOF` |
| `avcodec_receive_frame(ctx, frame)` | `0` | 成功取出一帧（之后必须 `av_frame_unref`） | 继续 `receive` |
| `avcodec_receive_frame` | `AVERROR(EAGAIN)` | 暂时没有帧，**需要更多输入** | 回到读包循环继续 `send` |
| `avcodec_receive_frame` | `AVERROR_EOF` | 所有缓冲帧已经吐完 | 结束解码循环，调用 `avcodec_flush_buffers` 或销毁上下文 |
| 两者 | 其他负值 | 真正的解码错误（码流损坏、内存不足等） | 记录 `av_strerror` 并走错误清理 |

记住一条极易混淆的边界：**`AVERROR(EAGAIN)` 是“临时没有”，`AVERROR_EOF` 是“永远没有”**。很多初学者在 `receive` 拿到 `EAGAIN` 时直接 `break` 退出整段解码，结果自然帧数不足；也有人把 `EAGAIN` 当成流结束，提前停止读包，后面的视频全部丢失。

```svg
<!-- caption: 图 6-1：avcodec send/receive 解码状态机——正常循环、EAGAIN 回流与 NULL 排空三条路径 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a61" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a61g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="a61r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <text x="24" y="26" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">路径 A：正常解码循环（send 一次，receive 到 EAGAIN）</text>

  <rect x="24" y="40" width="190" height="56" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="119" y="62" fill="var(--svg-accent)" font-size="11.5" font-weight="bold" text-anchor="middle">send_packet(ctx, pkt)</text>
  <text x="119" y="80" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">返回 0：包被接收</text>

  <rect x="250" y="40" width="180" height="56" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="340" y="62" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">解码器内部缓冲</text>
  <text x="340" y="80" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">参考帧 + B 帧再排序</text>

  <rect x="490" y="40" width="270" height="56" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="625" y="62" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">receive_frame(ctx, frame)</text>
  <text x="625" y="80" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">返回 0：取出一帧并处理</text>

  <line x1="214" y1="68" x2="248" y2="68" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#a61)"/>
  <line x1="430" y1="68" x2="488" y2="68" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#a61)"/>
  <text x="232" y="61" fill="var(--svg-muted)" font-size="10" text-anchor="middle">0</text>

  <path d="M 748 96 L 748 122 L 610 122 L 610 98" fill="none" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#a61g)"/>
  <text x="681" y="136" fill="var(--svg-green)" font-size="10" text-anchor="middle">继续 receive 直到返回 EAGAIN</text>

  <rect x="24" y="146" width="736" height="38" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="40" y="162" fill="var(--svg-ink)" font-size="10.8">send 返回 EAGAIN：输出还没排空 → 先 receive 到 EAGAIN，再重发同一包；不要丢弃该包</text>
  <text x="40" y="177" fill="var(--svg-muted)" font-size="10.5">receive 返回 EAGAIN：当前没有帧可出 → 回到外层继续读下一个包；它既不是错误也不是 EOF</text>

  <text x="24" y="210" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">路径 B：流结束排空（每个解码器只做一次，且必须做）</text>

  <rect x="24" y="224" width="220" height="56" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="134" y="246" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">av_read_frame → EOF</text>
  <text x="134" y="264" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">或用户主动结束输入</text>

  <rect x="296" y="224" width="188" height="56" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="390" y="246" fill="var(--svg-accent)" font-size="11.5" font-weight="bold" text-anchor="middle">send_packet(ctx, NULL)</text>
  <text x="390" y="264" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">送入 EOF 哨兵，触发 Flush</text>

  <rect x="536" y="224" width="240" height="56" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="656" y="246" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">receive 直到 AVERROR_EOF</text>
  <text x="656" y="264" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">吐出全部滞留的尾帧</text>

  <line x1="244" y1="252" x2="294" y2="252" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#a61)"/>
  <line x1="484" y1="252" x2="534" y2="252" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#a61)"/>

  <rect x="24" y="294" width="360" height="48" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="38" y="313" fill="var(--svg-rose)" font-size="10.8" font-weight="bold">漏写 NULL：末尾 1～2 帧留在再排序缓冲，永不吐出</text>
  <text x="38" y="331" fill="var(--svg-ink)" font-size="10.5">典型症状：300 帧输入只解出 298 帧，且最后两个 PTS 消失</text>

  <rect x="400" y="294" width="360" height="48" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="414" y="313" fill="var(--svg-teal)" font-size="10.8" font-weight="bold">EOF 之后不能再 send；复用上下文需 avcodec_flush_buffers</text>
  <text x="414" y="331" fill="var(--svg-ink)" font-size="10.5">Seek 后清空的是旧状态，与流结束排空是两回事</text>
</svg>
```

把上面的契约翻译成代码，规范写法如下（省略错误日志）：

```c
for (;;) {
    int ret = avcodec_send_packet(dec, pkt);
    if (ret == AVERROR(EAGAIN)) {
        drain_frames(dec);          /* 先收空输出，再重试 send */
        ret = avcodec_send_packet(dec, pkt);
    }
    if (ret < 0 && ret != AVERROR_EOF) break;   /* 真错误 */
    drain_frames(dec);              /* 收帧直到 receive 返回 EAGAIN */
}

/* 输入结束后： */
drain_frames(dec);                  /* 确保输出已空 */
avcodec_send_packet(dec, NULL);     /* 触发排空 */
drain_frames(dec);                  /* 收到 AVERROR_EOF 为止 */
```

这段结构背后有几个容易忽略的事实：

1. **一个包可能产出零帧、一帧或多帧**。视频通常一包一帧，但在 B 帧重排下，前几个包往往“只进不出”；音频则可能一包包含多个编码帧（例如某些 MP3/Opus 封装），`receive` 会连续返回多帧。
2. **`send` 返回 `0` 只代表解码器收下了包**，并不代表 `receive` 立刻有帧。因此不要把 `send` 的返回值当成“解出了一帧”，也不要每 `send` 一次就只 `receive` 一次。
3. **解码器上下文不是线程安全的**。一个 `AVCodecContext` 只能由一个线程驱动；要做多路并行解码，就为每一路各开一个上下文。`avcodec_open2` 之前可设置 `thread_count` 与 `thread_type`（如 `FF_THREAD_FRAME | FF_THREAD_SLICE`）开启帧级/片级并行。

一个直观的时间轴算例：某路 30 fps、`GOP = 60`、`bf = 2` 的 H.264 流共 300 个视频包（对应 300 帧）。把解码器看成一条深度为 2 的“再排序滑轨”：前两包只填入滑轨，不产出可显示帧；此后每进一包，滑轨尾部吐出一帧。到第 300 个包喂完，滑轨上仍有 2 帧没有出口——它们的时间戳正是最后两帧 `298/30 ≈ 9.933 s` 与 `299/30 ≈ 9.967 s`。只有送入 `NULL` 让滑轨把剩余物全部推出去，这 2 帧才会出现。**帧数从 300 变 298 不是丢包，而是解码器内部尚未排空。**

## 排空解码器：漏写 NULL Flush 为什么少几帧

“排空”这个词在 FFmpeg 里有两个完全不同的对象：**解码器排空（drain）** 与 **复用器排空（flush）**。本章只谈前者。它的物理根源是第 3 章讲过的 B 帧双向预测：解码顺序按 DTS 递增，显示顺序按 PTS 递增；解码器必须等到“未来参考帧”到达，才能把夹在中间的 B 帧按正确顺序交出来。于是解码器内部天然存在一个**再排序缓冲区（Reorder Buffer / DPB）**，深度通常等于编码器开启的 B 帧数量，即 `AVCodecContext.has_b_frames` 所描述的延迟。

```text
输入包（DTS 顺序）： IDR₀  P₃  B₁  B₂  P₆  B₄  B₅  ...
解码器输出（PTS 顺序）：    IDR₀  B₁  B₂  P₃  B₄  B₅  P₆ ...
                                ↑ 需要等 P₃ 到齐才能输出 B₁、B₂
```

当 `av_read_frame` 返回 `AVERROR_EOF`，只是说明“输入端没有包了”，**并不代表解码器里没有帧**。此时再调用 `avcodec_receive_frame`，它会先吐出缓冲里少量的可用帧，随后返回 `AVERROR(EAGAIN)`——因为还缺“下一包”来推动再排序。正确做法是发送一个 `NULL` 包作为 EOF 哨兵，告诉解码器“后面永远不会有新包了，请把缓冲里所有帧按 PTS 顺序清空”，然后继续 `receive` 直到得到 `AVERROR_EOF`。

漏写 Flush 的典型错误长这样：

```c
/* 错误示范：只处理正常包，没有 NULL 排空 */
while (av_read_frame(fmt, pkt) >= 0) {
    avcodec_send_packet(dec, pkt);
    while (avcodec_receive_frame(dec, frame) == 0)
        handle(frame);
    av_packet_unref(pkt);
}
/* 循环结束，直接 avcodec_free_context：尾帧永远丢失 */
```

它错在把 `av_read_frame` 的 EOF 当成了“解码也结束了”。修复只需在循环后补上三步：**先收空已有输出 → 发送 `NULL` → 继续收到 `AVERROR_EOF`**。完整函数如下：

```c
/* 返回 0 表示排空完成；此时解码器状态为 AVERROR_EOF，不能再喂包 */
static int flush_decoder(DecodeCtx *c, AVCodecContext *dec, int is_video)
{
    int ret = drain_frames(c, dec, is_video);       /* 1. 收掉已产出的帧 */
    if (ret < 0)
        return ret;

    ret = avcodec_send_packet(dec, NULL);           /* 2. 送入 EOF 哨兵 */
    if (ret < 0 && ret != AVERROR_EOF)
        return ret;
    if (ret == AVERROR_EOF)                         /* 已经排空过 */
        return 0;

    return drain_frames(c, dec, is_video);          /* 3. 一直接收到 EOF */
}
```

这里有四个高频误区，值得逐条对照：

- **只发送一次 `NULL`，却不再 `receive`**：`send(NULL)` 只是触发排空，帧仍在队列里；必须配合后续 `receive`。有些解码器在收到 `NULL` 后会立刻输出剩余帧，有些则需要逐个 `receive` 推进，统一写成循环最稳。
- **在 `send(NULL)` 前没有收空输出**：部分解码器会因此返回 `EAGAIN`，导致 `NULL` 根本没送进去。先 `drain` 到 `EAGAIN` 再发 `NULL`，可以规避这一边界。
- **把 `AVERROR(EAGAIN)` 当作 EOF 提前 `break`**：这样在正常播放阶段就会少帧，而且在排空阶段会提前退出，看起来像“随机丢帧”。区分标准是：`EAGAIN` 之后还可以再喂包；`AVERROR_EOF` 之后永远不能再喂。
- **用 `avcodec_flush_buffers` 代替排空**：它会直接丢弃解码器内部缓冲而不交出帧，常用于 Seek 后清理；用它“排空”只会让尾帧彻底消失。

> [!IMPORTANT]
> 对**音频**解码器同样必须排空。AAC 等编码器存在编码延迟（priming samples）与尾部填充，解码器内部同样会滞留最后几个采样块；漏掉 Flush 时，视频可能只少 2 帧，音频却可能少 20～40 ms，表现为“结尾突然被切掉一点”。同一个循环结构对音视频都适用。

另一个易混机制是 **Edit List**：MP4 的 AAC 会带 priming 信息，封装层让解码器跳过开头静音采样（第 5 章首包 `PTS = -0.021 s` 就是 `-1024/48000` 秒的预热）。**Flush 解决“有没有吐出帧”，Edit List 解决“前导采样是否该丢”**，二者层次不同。

## AVFrame 与 linesize：对齐填充字节的隐形坑

`AVFrame` 是解码器交出的原始帧描述符，核心字段如下：

| 字段 | 含义 | 易错点 |
| --- | --- | --- |
| `data[0..7]` | 各平面/各声道的指针 | YUV420p 的 Y/U/V 分居 `data[0]`、`data[1]`、`data[2]`；音频 Planar 每声道一个指针 |
| `linesize[0..7]` | **相邻两行之间的字节跨度**（stride） | 可能大于“有效像素字节数”，多出来的是对齐填充 |
| `width` / `height` | 像素尺寸 | 与 `linesize` 无关；一行的有效字节要自己算 |
| `format` | 像素格式或采样格式 | 常见 `AV_PIX_FMT_YUV420P`、`AV_PIX_FMT_YUVJ420P`、`AV_SAMPLE_FMT_FLTP` |
| `nb_samples` / `ch_layout` | 音频每声道采样数、声道布局 | 有效字节数 = `nb_samples × 声道数 × 每采样字节` |
| `pts` / `best_effort_timestamp` | 显示时间戳 | 旧封装或丢时间戳时用后者兜底 |
| `key_frame` / `pict_type` | 是否关键帧、帧类型 | 渲染/缓存策略常据此决策 |

为什么会有填充？CPU 的 SIMD 指令（SSE/AVX/NEON）执行 `memcpy` 或像素滤波时，喜欢从 16/32/64 字节对齐的地址开始批量读写；如果每一行的起始地址都按 32 字节对齐，就无法紧致排列。FFmpeg 在分配帧缓冲时会把 `linesize` **向上对齐到 32 字节**（`av_frame_get_buffer(frame, 32)` 中的 `align` 参数，解码器则常采用 64/128）。于是出现了两个不同的“宽度”：**有效像素字节数** 与 **行距**。

```svg
<!-- caption: 图 6-2：linesize 对齐填充——RGB24 1366×768 与 YUV420p 1366×768 的实际内存布局 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- Left: RGB24 -->
  <rect x="20" y="16" width="370" height="162" rx="9" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="36" y="40" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">RGB24 · 1366×768（32 B 对齐）</text>

  <rect x="36" y="58" width="270" height="34" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="134" y="79" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">有效像素 1366×3 = 4098 B</text>
  <rect x="306" y="58" width="36" height="34" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="4,2"/>
  <text x="324" y="79" fill="var(--svg-rose)" font-size="10" text-anchor="middle">填充</text>
  <rect x="36" y="106" width="270" height="34" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="134" y="127" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">第 1 行有效像素 4098 B</text>
  <rect x="306" y="106" width="36" height="34" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="4,2"/>

  <line x1="36" y1="150" x2="342" y2="150" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="36" y1="146" x2="36" y2="154" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="342" y1="146" x2="342" y2="154" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="189" y="166" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">linesize[0] = align32(4098) = 4128 B（每行多 30 B）</text>

  <!-- Right: YUV420p -->
  <rect x="410" y="16" width="370" height="162" rx="9" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="426" y="40" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">YUV420p · 1366×768（32 B 对齐）</text>

  <rect x="426" y="58" width="240" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="546" y="77" fill="var(--svg-teal)" font-size="10.8" font-weight="bold" text-anchor="middle">Y 行：1366 → 1376 B（+10）</text>
  <rect x="666" y="58" width="48" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="4,2"/>
  <text x="690" y="77" fill="var(--svg-rose)" font-size="10" text-anchor="middle">pad</text>

  <rect x="426" y="94" width="240" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="546" y="113" fill="var(--svg-amber)" font-size="10.8" font-weight="bold" text-anchor="middle">U 行：683 → 704 B（+21）</text>
  <rect x="666" y="94" width="48" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="4,2"/>

  <rect x="426" y="130" width="240" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="546" y="149" fill="var(--svg-amber)" font-size="10.8" font-weight="bold" text-anchor="middle">V 行：683 → 704 B（+21）</text>
  <rect x="666" y="130" width="48" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="4,2"/>

  <!-- Bottom: numbers -->
  <rect x="20" y="192" width="760" height="72" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="36" y="214" fill="var(--svg-ink)" font-size="11.2" font-weight="bold">RGB24：有效 1366×768×3 = 3,147,264 B；实际分配 4128×768 = 3,170,304 B，浪费 23,040 B / 帧</text>
  <text x="36" y="234" fill="var(--svg-ink)" font-size="11.2" font-weight="bold">YUV420p：实际 1376×768 + 2×704×384 = 1,597,440 B；有效 1366×768×1.5 = 1,573,632 B</text>
  <text x="36" y="254" fill="var(--svg-muted)" font-size="10.6">填充字节不属于图像内容，解码器也不会清零；它们可能残留上一帧数据，直接写出会撕裂或泄露旧画面</text>

  <rect x="20" y="278" width="760" height="66" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="36" y="300" fill="var(--svg-rose)" font-size="11.2" font-weight="bold">错误：fwrite(frame-&gt;data[0], 1, 1366*768*3, fp) —— 把每行 30 B 填充当成像素，且整块长度对不上行距</text>
  <text x="36" y="321" fill="var(--svg-ink)" font-size="11">正确：按行拷贝 fwrite(frame-&gt;data[0] + y*frame-&gt;linesize[0], 1, 1366*3, fp)；或使用 av_image_copy_to_buffer 指定 align=1</text>
  <text x="36" y="338" fill="var(--svg-muted)" font-size="10.2">YUV 平面同理：U/V 的有效宽度是 ceil(width/2)，高度是 ceil(height/2)，务必以 linesize 前进而非 width/2</text>
</svg>
```

把算例拆开看更清楚。记住两个“宽度”：**有效宽度决定拷贝多少，`linesize` 决定下一行从哪里开始**。RGB24 的 1366×768 帧，每行有效 4098 字节，按 32 字节对齐后行距变成 4128，每行多出 30 字节填充；YUV420p 的 Y 行从 1366 对齐到 1376，色度每行从 683 对齐到 704，色度平面高度是 384。若代码写 `fwrite(data[0], 1, width * height * 3, fp)`，从第 1 行开始就整体错位，得到的 PPM 会呈现斜向撕裂。完整算式、整帧浪费字节与“为什么色度行距不能想当然”见折叠块。

<details>
<summary>数学推导（可选看）：linesize 对齐、填充字节与整帧内存手算</summary>

**为什么会有填充。** CPU 的 SIMD 指令（SSE/AVX/NEON）执行批量读写时偏爱 16/32/64 字节对齐的起始地址；如果每行紧致排列，行首地址就会随行号漂移。FFmpeg 在分配帧缓冲时把 `linesize` 向上对齐到 32 字节（`av_frame_get_buffer(frame, 32)` 的 `align` 参数；解码器常采用 64/128）。

**RGB24 · 1366×768，32 字节对齐。**

- 一行有效字节：$1366 \times 3 = 4098$。
- 向上对齐：$4098 = 128 \times 32 + 2$，故行距为 $129 \times 32 = 4128$，每行填充 $4128 - 4098 = 30$ 字节。
- 整帧实际分配：$4128 \times 768 = 3{,}170{,}304$ 字节。
- 有效像素：$1366 \times 768 \times 3 = 3{,}147{,}264$ 字节；填充浪费 $23{,}040$ 字节。

**YUV420p · 1366×768，32 字节对齐。**

- 亮度有效行宽 1366，对齐后 1376；色度每行有效宽度为 $\lceil 1366/2 \rceil = 683$，对齐后 $704$；色度平面高度为 $768/2 = 384$。
- 总分配：$1376 \times 768 + 2 \times 704 \times 384 = 1{,}597{,}440$ 字节。
- 有效数据：$1366 \times 768 \times 1.5 = 1{,}573{,}632$ 字节。

注意色度行距的填充（21 字节）比亮度还大，而且不能假设 `linesize[1] == linesize[2]` 之外的任何关系，也不能用 `width / 2` 当色度行距。对 1280×720 这类“恰好对齐或浪费很少”的尺寸写死假设，换到 1366×768 就会花屏。

</details>

正确的做法永远是：**有效宽度用于“拷贝多少”，`linesize` 用于“下一行在哪里”**。如果要把视频帧交给一个要求紧致排列的库，最省心的是使用 `av_image_copy_to_buffer()` 并指定 `align = 1`，或先经 `libswscale` 转成目标格式与目标行距。下一节的 `sws_scale` 天然按 `linesize` 读写，是绕开手写行指针最安全的路径。

> [!WARNING]
> 有些 FFmpeg 解码路径会返回**负的 `linesize`**（表示从下到上存储，例如某些图像解码器），此时行指针必须写成 `data[0] + linesize[0] * (height - 1 - y)`。拿到帧后先 `assert(linesize[0] > 0)` 或做兼容处理，比事后排查“图像上下颠倒、内存越界”便宜得多。

## libswscale：从 YUV420p 到 RGB24

解码器给出的通常是 `AV_PIX_FMT_YUV420P`（或 10-bit 的 `P010LE`、`YUV420P10LE` 等），而屏幕纹理、OpenCV、PPM 文件要的是 `RGB24`/`RGBA`。`libswscale` 负责像素格式转换、缩放、色域矩阵与色度上采样，核心只有两个函数：

```c
SwsContext *sws = sws_getContext(src_w, src_h, src_fmt,
                                 dst_w, dst_h, dst_fmt,
                                 SWS_BILINEAR, NULL, NULL, NULL);

int rows = sws_scale(sws, (const uint8_t *const *)frame->data,
                     frame->linesize, 0, frame->height,
                     dst_data, dst_linesize);
```

几个参数的含义必须拆清楚：

- **源与目标尺寸可以不同**：`sws_scale` 同时完成缩放；若只做格式转换，两者传相同宽高即可。
- **`srcSliceY` / `srcSliceH`**：支持分片处理大帧；常规用法传 `0` 与 `frame->height`。
- **`SWS_BILINEAR` 等标志**：`SWS_FAST_BILINEAR` 最快但画质一般；`SWS_BILINEAR` 是实时播放默认；`SWS_BICUBIC`/`SWS_LANCZOS` 更锐利但更慢；缩放比例小于 0.5 时建议用 `SWS_AREA`（类似盒式滤波）以避免混叠。若追求可复现的按位稳定，可加 `SWS_ACCURATE_RND`。
- **目标行距由调用方提供**：可以用 `av_image_alloc(dst_data, dst_linesize, dst_w, dst_h, AV_PIX_FMT_RGB24, 32)` 分配带对齐的缓冲，也可以在栈上给出 `dst_linesize[0] = dst_w * 3` 的紧致布局（性能略差）。在写 PPM 的场景下，**按 `linesize` 逐行读取**即可。

> [!CAUTION]
> 颜色问题十有八九出在 **Range（有限/完整）与矩阵（BT.601/BT.709）**：
> - `AV_PIX_FMT_YUV420P` 默认是 **TV Range（Limited）**：亮度 Y 取 16～235，色度 Cb/Cr 取 16～240；
> - `AV_PIX_FMT_YUVJ420P` 是 **PC Range（Full，JPEG 系）**：亮度 Y 取 0～255，常出现在 `mjpeg` 解码与手机照片中。
> 如果误把 Full 数据当 Limited 转换，画面会发灰、对比度被压缩；反之则高光死白、暗部死黑。保留解码器给出的 `frame->format` 与 `frame->color_range`，让 `sws_getContext` 按真实格式处理，通常比手动改格式更安全。

如果源是高清 BT.709 而 swscale 默认按 BT.601 矩阵转换，红/绿会明显偏色。可在 `sws_getContext` 之后显式指定矩阵与范围：

```c
int *inv_table, *table, src_range, dst_range;
sws_getColorspaceDetails(sws, &inv_table, &src_range, &table, &dst_range,
                         NULL, NULL, NULL);
const int *coeffs = sws_getCoefficients(SWS_CS_ITU709);   /* 高清用 709；标清常用 601 */
/* 保留读到的输入范围，只把 YUV→RGB 矩阵换成 709，RGB 输出按 Full 处理 */
sws_setColorspaceDetails(sws, coeffs, src_range, coeffs, 1, 0, 1 << 16, 1 << 16);
```

注意：`sws_setColorspaceDetails` 的 `srcRange`/`dstRange`（0 = Limited，1 = Full）必须与输入输出实际格式一致；如果传入 `AV_PIX_FMT_YUVJ420P`，swscale 已经自动按 Full 处理，再手动改反而会二次变换。实践中更推荐先统一成 `AV_PIX_FMT_YUV420P` 并显式标定矩阵，再交给下游。

PPM（Portable Pixmap）的 P6 格式非常简单：ASCII 头部 `P6\n<宽> <高>\n255\n`，随后紧跟 `RGB24` 紧致像素（每像素 3 字节、行间无填充）。因此写出时必须按行剥离 `linesize` 的填充：

```c
static int write_ppm(const char *path, AVFrame *f, SwsContext *sws)
{
    uint8_t *dst[4] = {0};
    int dst_linesize[4] = {0};
    int ret = av_image_alloc(dst, dst_linesize, f->width, f->height,
                             AV_PIX_FMT_RGB24, 32);
    if (ret < 0)
        return ret;

    sws_scale(sws, (const uint8_t *const *)f->data, f->linesize,
              0, f->height, dst, dst_linesize);

    FILE *fp = fopen(path, "wb");
    if (!fp) { av_freep(&dst[0]); return AVERROR(EIO); }

    fprintf(fp, "P6\n%d %d\n255\n", f->width, f->height);
    for (int y = 0; y < f->height; y++)
        fwrite(dst[0] + (size_t)y * dst_linesize[0], 1,
               (size_t)f->width * 3, fp);

    fclose(fp);
    av_freep(&dst[0]);
    return 0;
}
```

这里 `fwrite` 的长度是 `width * 3`，地址按 `dst_linesize[0]` 前进——这正是上一节“有效宽度 vs 行距”原则的落地。若把 `dst_linesize[0]` 直接当字节数写入，PPM 会多出 30 字节/行，播放器会认为图像宽度不对而报错。

## libswresample 与 AVAudioFifo：重采样与定长拼装

把音频从“解码器输出”变成“设备/编码器输入”，要同时解决三件事：**采样格式**（`FLTP` → `S16`）、**声道布局**（单声道 → 立体声、5.1 → 立体声）、**采样率**（44.1 kHz → 48 kHz）。`libswresample` 负责前两件及第三件的连续重采样；而**把不规则帧长拼成编码器要求的固定帧长**，则是 `AVAudioFifo` 的职责。很多教程把两者混为一谈，结果要么输出帧长忽大忽小，要么把重采样延迟算错。

### 一条完整的转换链

```c
AVChannelLayout in_layout = {0}, out_layout = AV_CHANNEL_LAYOUT_STEREO;
av_channel_layout_copy(&in_layout, &frame->ch_layout);
if (in_layout.nb_channels <= 0)
    av_channel_layout_default(&in_layout, 2);

SwrContext *swr = NULL;
swr_alloc_set_opts2(&swr,
                    &out_layout, AV_SAMPLE_FMT_S16, 48000,   /* 输出 */
                    &in_layout,  frame->format,   frame->sample_rate, 0, NULL);
swr_init(swr);

int out_cap = swr_get_out_samples(swr, frame->nb_samples);    /* 上界 */
uint8_t *out = av_malloc_array(out_cap, 2 * sizeof(int16_t)); /* 立体声 S16 */
uint8_t *planes[1] = { out };
int n = swr_convert(swr, planes, out_cap,
                    (const uint8_t **)frame->extended_data,
                    frame->nb_samples);
```

几个关键点：

1. **`swr_get_out_samples()` 是上界而非精确值**。它按最坏情况估算延迟，因此分配缓冲时必须按它来；实际返回的样本数 `n` 可能更小，不能把 `out_cap` 当真实输出长度。
2. **重采样存在滤波器延迟**。即使输入输出采样率相同，若涉及格式/声道转换，某些配置也可能产生少量延迟；流结束时必须用 `swr_convert(swr, out, cap, NULL, 0)` **反复冲刷**，直到返回 0，否则最后几个采样会丢。
3. **`swr_convert` 的输入是“每声道指针数组”**：Packed 格式只使用 `in[0]`，Planar 格式则按声道数依次给出；解码器的 `frame->extended_data` 正好符合这个布局。
4. **输出采样数不是整数倍时要做决策**：44.1 kHz → 48 kHz 时，每 1024 个输入采样对应约 1114.56 个输出采样。`swr` 会在内部维护分数相位，逐帧输出 1115、1114、1115 的抖动序列；这正是不需要自己写“整数倍步进”的原因。

### 用 FIFO 把 480 采样拼成 1024 的帧

第 4 章已经算过：48 kHz 下 AAC-LC 的 `frame_size = 1024`，单帧 21.33 ms；而很多声卡/麦克风以 480 采样（10 ms）为周期交付数据。如果每次只把 480 个采样交给编码器，它要么拒绝、要么自行补零，音质和时长都会出问题。FIFO（先进先出环形队列）的做法是：**来多少写多少，攒够 1024 就切一块出去**。

```c
AVAudioFifo *fifo = av_audio_fifo_alloc(AV_SAMPLE_FMT_S16, 2, 1024 * 4);
/* 写入：fifo_write(planes, out_n) ——— out_n 为本次 swr 产出的每声道采样数 */
/* 读出：while (av_audio_fifo_size(fifo) >= 1024)
            av_audio_fifo_read(fifo, planes, 1024); */
```

```svg
<!-- caption: 图 6-3：480 采样输入经 FIFO 拼装为 1024 采样定长帧——第 3 次输入触发首帧输出 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a63" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a63g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <text x="24" y="28" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">输入：解码/采集帧（每帧 480 采样，10.00 ms）</text>

  <rect x="24" y="42" width="120" height="44" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="84" y="69" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">480</text>
  <rect x="158" y="42" width="120" height="44" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="218" y="69" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">480</text>
  <rect x="292" y="42" width="120" height="44" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="352" y="69" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">480</text>
  <text x="470" y="69" fill="var(--svg-muted)" font-size="11">… 第 n 帧</text>

  <line x1="84" y1="86" x2="84" y2="112" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a63)"/>
  <line x1="218" y1="86" x2="218" y2="112" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a63)"/>
  <line x1="352" y1="86" x2="352" y2="112" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a63)"/>
  <text x="520" y="106" fill="var(--svg-muted)" font-size="10.5">av_audio_fifo_write()</text>

  <rect x="24" y="114" width="500" height="48" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="274" y="136" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">AVAudioFifo（S16 / 2ch）</text>
  <text x="274" y="153" fill="var(--svg-ink)" font-size="10.8" text-anchor="middle">480 → 960 → 1440 → 切走 1024 → 余 416 → 896 → 1376 → 切走 1024 → 余 352 …</text>

  <line x1="160" y1="162" x2="160" y2="194" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#a63g)"/>
  <rect x="24" y="196" width="500" height="46" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="274" y="218" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">输出：固定 1024 采样/帧（21.33 ms）</text>
  <text x="274" y="234" fill="var(--svg-ink)" font-size="10.8" text-anchor="middle">av_audio_fifo_read(fifo, planes, 1024) → 送 AAC 编码器</text>

  <rect x="24" y="258" width="752" height="82" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="40" y="280" fill="var(--svg-ink)" font-size="11.2" font-weight="bold">守恒式：输入 9 帧 × 480 = 4320 采样 = 4 个输出帧 × 1024 + 余 224</text>
  <text x="40" y="301" fill="var(--svg-ink)" font-size="11">时间对账：9 × 10.00 ms = 90.00 ms；4 × 21.33 ms + 224/48000 s = 85.33 + 4.67 = 90.00 ms</text>
  <text x="40" y="323" fill="var(--svg-muted)" font-size="10.6">端到端固定延迟：FIFO 中最多滞留 1023 采样（21.31 ms）。若要低延迟可缩短编码帧长（如 Opus 960 采样 = 20 ms）</text>
</svg>
```

手算一遍最清楚：输入 480 采样/帧、输出 1024 采样/帧，前 9 帧的累积过程如下（`余量 = 累积输入 - 已输出`）：

| 输入帧序号 | 本帧后 FIFO 内采样 | 输出帧数 | 余量 |
| --- | --- | --- | --- |
| 1 | 480 | 0 | 480 |
| 2 | 960 | 0 | 960 |
| 3 | 1440 | 1 | 416 |
| 4 | 896 | 1 | 896 |
| 5 | 1376 | 2 | 352 |
| 6 | 832 | 2 | 832 |
| 7 | 1312 | 3 | 288 |
| 8 | 768 | 3 | 768 |
| 9 | 1248 | 4 | 224 |

9 帧输入总共 4320 采样，输出 4 帧共 4096 采样，余 224 采样，恰好等待后续输入。FIFO 带来的端到端延迟上限是 1023 采样，约 21.31 ms；如果做实时语音，这个延迟必须与编码帧长、网络抖动一起计入总延迟预算。守恒式与时间对账的完整推导见折叠块。

<details>
<summary>数学推导（可选看）：FIFO 守恒式、延迟上限与时间对账</summary>

设输入帧数为 $N_{\text{in}}$、输出帧数为 $N_{\text{out}}$、FIFO 余量为 $R$，则守恒关系为：

$$
N_{\text{in}} \times 480 = N_{\text{out}} \times 1024 + R, \qquad 0 \le R < 1024
$$

- 9 帧输入：$480 \times 9 = 4320$；$N_{\text{out}} = \lfloor 4320 / 1024 \rfloor = 4$；$R = 4320 - 4096 = 224$。
- 第 4 帧首次可输出要求累计 4096 采样，$N_{\text{in}} \ge \lceil 4096 / 480 \rceil = 9$，即至少 9 帧输入。
- 时间对账：9 帧 × 10.00 ms = 90.00 ms；4 个输出帧 × 21.33 ms = 85.33 ms；余量 $224 / 48000 \approx 4.67\text{ ms}$；合计 90.00 ms。
- 延迟上限：FIFO 最多滞留 1023 采样，即 $1023 / 48000 \approx 21.31\text{ ms}$。这是“攒够一帧才发”的固有代价；要降延迟应缩短编码帧长（如 Opus 960 采样 = 20 ms），而不是绕过 FIFO。

**重采样为什么会有分数相位。** 44.1 kHz → 48 kHz 的比例是 $48000/44100 = 160/147$。每 1024 个输入采样对应 $1024 \times 160/147 \approx 1114.56$ 个输出采样，不是整数；`swr` 内部保存分数相位，在相邻帧间输出 1114、1115 交替的样本数，长期平均严格等于 160/147。流结束时相位里可能还压着样本，所以必须用 `NULL` 输入反复冲刷到返回 0。

</details>

流结束时，正确的收尾顺序是：**先冲刷解码器与 `swr`，再把 `swr` 冲出的采样写入 FIFO，最后把 FIFO 中不足 1024 的余量也写出去**。很多实现只读 `FIFO >= 1024` 的整帧，结果丢掉末尾几百个采样，表现为音频比视频短几十毫秒。完整的 `flush_audio()` 会在下一节的程序中给出。

## 完整可编译实战：`decode_to_ppm_pcm.c`

下面这份程序兼容 FFmpeg 5.x / 6.x / 7.x：它打开任意音视频文件，用 `av_find_best_stream` 选择最佳视频流与音频流，按“发送—接收”状态机解码；将前 5 个视频帧经 `libswscale` 转成 RGB24 并写成 PPM；将音频经 `libswresample` 统一成 48 kHz / 双声道 / S16LE，并用 `AVAudioFifo` 拼成 1024 采样定长块后写入 `audio_48k_stereo.pcm`；结尾完整执行解码器与重采样器排空。

```c
/* decode_to_ppm_pcm.c —— FFmpeg 5.x/6.x/7.x
 * 构建：gcc -O2 -Wall -Wextra -std=c11 decode_to_ppm_pcm.c \
 *       $(pkg-config --cflags --libs libavformat libavcodec libavutil libswscale libswresample) \
 *       -o decode_to_ppm_pcm
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/avutil.h>
#include <libavutil/imgutils.h>
#include <libavutil/channel_layout.h>
#include <libavutil/audio_fifo.h>
#include <libavutil/mem.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>
#include <libswresample/swresample.h>

#define PPM_LIMIT   5
#define OUT_RATE    48000
#define OUT_CHANNELS 2
#define FIFO_FRAME  1024

typedef struct {
    AVFormatContext *fmt;
    AVCodecContext  *vdec, *adec;
    int vidx, aidx;

    /* 视频输出 */
    SwsContext *sws;
    int sws_w, sws_h, sws_fmt;
    int64_t v_frames;
    int ppm_saved;

    /* 音频输出 */
    SwrContext   *swr;
    AVAudioFifo  *fifo;
    uint8_t      *chunk;          /* FIFO_FRAME * 2ch * 2B */
    FILE         *pcm;
    int64_t       a_frames;
    int64_t       a_samples;
} DecodeCtx;

static void print_err(const char *what, int err)
{
    char buf[AV_ERROR_MAX_STRING_SIZE];
    av_strerror(err, buf, sizeof(buf));
    fprintf(stderr, "[ERROR] %s: %s\n", what, buf);
}

static int open_decoder(AVFormatContext *fmt, int idx, AVCodecContext **out)
{
    AVStream *st = fmt->streams[idx];
    const AVCodec *codec = avcodec_find_decoder(st->codecpar->codec_id);
    if (!codec) {
        fprintf(stderr, "[ERROR] 找不到解码器: %s\n",
                avcodec_get_name(st->codecpar->codec_id));
        return AVERROR_DECODER_NOT_FOUND;
    }
    AVCodecContext *dec = avcodec_alloc_context3(codec);
    if (!dec)
        return AVERROR(ENOMEM);

    int ret = avcodec_parameters_to_context(dec, st->codecpar);
    if (ret < 0) {
        avcodec_free_context(&dec);
        return ret;
    }
    dec->pkt_timebase = st->time_base;
    ret = avcodec_open2(dec, codec, NULL);
    if (ret < 0) {
        avcodec_free_context(&dec);
        return ret;
    }
    *out = dec;
    return 0;
}

/* 按需创建/重建 sws 上下文（分辨率或像素格式变化时重建） */
static int ensure_sws(DecodeCtx *c, const AVFrame *f)
{
    if (c->sws && c->sws_w == f->width && c->sws_h == f->height &&
        c->sws_fmt == f->format)
        return 0;

    if (c->sws)
        sws_freeContext(c->sws);

    c->sws = sws_getContext(f->width, f->height, f->format,
                            f->width, f->height, AV_PIX_FMT_RGB24,
                            SWS_BILINEAR, NULL, NULL, NULL);
    if (!c->sws)
        return AVERROR(EINVAL);

    c->sws_w = f->width;
    c->sws_h = f->height;
    c->sws_fmt = f->format;
    return 0;
}

static int write_ppm(const char *path, AVFrame *f, SwsContext *sws)
{
    uint8_t *dst[4] = { 0 };
    int dst_linesize[4] = { 0 };
    int ret = av_image_alloc(dst, dst_linesize, f->width, f->height,
                             AV_PIX_FMT_RGB24, 32);
    if (ret < 0)
        return ret;

    sws_scale(sws, (const uint8_t *const *)f->data, f->linesize,
              0, f->height, dst, dst_linesize);

    FILE *fp = fopen(path, "wb");
    if (!fp) {
        av_freep(&dst[0]);
        return AVERROR(EIO);
    }
    fprintf(fp, "P6\n%d %d\n255\n", f->width, f->height);
    for (int y = 0; y < f->height; y++)
        fwrite(dst[0] + (size_t)y * dst_linesize[0], 1,
               (size_t)f->width * 3, fp);
    fclose(fp);
    av_freep(&dst[0]);
    return 0;
}

static int process_video(DecodeCtx *c, AVFrame *f)
{
    c->v_frames++;

    if (c->ppm_saved >= PPM_LIMIT)
        return 0;

    int ret = ensure_sws(c, f);
    if (ret < 0)
        return ret;

    char path[64];
    snprintf(path, sizeof(path), "frame_%03d.ppm", c->ppm_saved);
    ret = write_ppm(path, f, c->sws);
    if (ret < 0)
        return ret;

    char ptsbuf[32];
    if (f->best_effort_timestamp != AV_NOPTS_VALUE)
        snprintf(ptsbuf, sizeof(ptsbuf), "%.3f s",
                 f->best_effort_timestamp * av_q2d(c->vdec->pkt_timebase));
    else
        snprintf(ptsbuf, sizeof(ptsbuf), "N/A");

    printf("[视频] 帧 #%lld (pts=%s) → %s (%dx%d)\n",
           (long long)c->v_frames, ptsbuf, path, f->width, f->height);
    c->ppm_saved++;
    return 0;
}

static int init_audio(DecodeCtx *c, AVFrame *f)
{
    if (c->swr)
        return 0;

    AVChannelLayout in_layout = { 0 };
    int in_ch = f->ch_layout.nb_channels > 0 ? f->ch_layout.nb_channels
                                             : c->adec->ch_layout.nb_channels;
    if (f->ch_layout.order != AV_CHANNEL_ORDER_UNSPEC &&
        f->ch_layout.nb_channels > 0)
        av_channel_layout_copy(&in_layout, &f->ch_layout);
    else if (c->adec->ch_layout.order != AV_CHANNEL_ORDER_UNSPEC &&
             c->adec->ch_layout.nb_channels > 0)
        av_channel_layout_copy(&in_layout, &c->adec->ch_layout);
    else
        av_channel_layout_default(&in_layout, in_ch > 0 ? in_ch : 2);

    AVChannelLayout out_layout = AV_CHANNEL_LAYOUT_STEREO;
    int ret = swr_alloc_set_opts2(&c->swr,
                                  &out_layout, AV_SAMPLE_FMT_S16, OUT_RATE,
                                  &in_layout, f->format, f->sample_rate,
                                  0, NULL);
    av_channel_layout_uninit(&in_layout);
    if (ret < 0)
        return ret;

    ret = swr_init(c->swr);
    if (ret < 0)
        return ret;

    c->fifo  = av_audio_fifo_alloc(AV_SAMPLE_FMT_S16, OUT_CHANNELS,
                                   FIFO_FRAME * 4);
    c->chunk = av_malloc_array(FIFO_FRAME, OUT_CHANNELS * sizeof(int16_t));
    c->pcm   = fopen("audio_48k_stereo.pcm", "wb");
    if (!c->fifo || !c->chunk || !c->pcm)
        return AVERROR(ENOMEM);

    printf("[音频] 输入 %d Hz / %d 声道 / %s → 输出 %d Hz / %d 声道 / s16\n",
           f->sample_rate, f->ch_layout.nb_channels,
           av_get_sample_fmt_name(f->format), OUT_RATE, OUT_CHANNELS);
    return 0;
}

/* 从 FIFO 读出整帧（或收尾时的余量）写入 PCM 文件 */
static int drain_fifo(DecodeCtx *c, int drain_all)
{
    for (;;) {
        int avail = av_audio_fifo_size(c->fifo);
        int n;
        if (drain_all)
            n = avail < FIFO_FRAME ? avail : FIFO_FRAME;
        else
            n = avail >= FIFO_FRAME ? FIFO_FRAME : 0;
        if (n <= 0)
            break;

        void *planes[1] = { c->chunk };
        int got = av_audio_fifo_read(c->fifo, planes, n);
        if (got <= 0)
            break;

        size_t bytes = (size_t)got * OUT_CHANNELS * sizeof(int16_t);
        if (fwrite(c->chunk, 1, bytes, c->pcm) != bytes)
            return AVERROR(EIO);
        c->a_samples += got;
    }
    return 0;
}

static int process_audio(DecodeCtx *c, AVFrame *f)
{
    int ret = init_audio(c, f);
    if (ret < 0)
        return ret;

    c->a_frames++;

    int cap = swr_get_out_samples(c->swr, f->nb_samples);
    if (cap < 0)
        return cap;
    if (cap < 64)
        cap = f->nb_samples + 64;

    uint8_t *tmp = av_malloc_array((size_t)cap, OUT_CHANNELS * sizeof(int16_t));
    if (!tmp)
        return AVERROR(ENOMEM);

    uint8_t *planes[1] = { tmp };
    int n = swr_convert(c->swr, planes, cap,
                        (const uint8_t **)f->extended_data, f->nb_samples);
    if (n < 0) {
        av_free(tmp);
        return n;
    }
    if (n > 0 && av_audio_fifo_write(c->fifo, (void **)planes, n) < n) {
        av_free(tmp);
        return AVERROR(ENOMEM);
    }
    av_free(tmp);
    return drain_fifo(c, 0);
}

/* 循环 receive 直到 EAGAIN/EOF；返回 0 表示“暂无更多帧”，负值为真错误 */
static int process_available(DecodeCtx *c, AVCodecContext *dec, int is_video)
{
    AVFrame *frame = av_frame_alloc();
    if (!frame)
        return AVERROR(ENOMEM);

    int ret;
    for (;;) {
        ret = avcodec_receive_frame(dec, frame);
        if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) {
            ret = 0;
            break;
        }
        if (ret < 0)
            break;

        int pr = is_video ? process_video(c, frame)
                          : process_audio(c, frame);
        av_frame_unref(frame);
        if (pr < 0) {
            ret = pr;
            break;
        }
    }
    av_frame_free(&frame);
    return ret;
}

/* 收空 → 发送 NULL → 一直接收到 EOF */
static int flush_decoder(DecodeCtx *c, AVCodecContext *dec, int is_video)
{
    int ret = process_available(c, dec, is_video);
    if (ret < 0)
        return ret;

    ret = avcodec_send_packet(dec, NULL);
    if (ret < 0 && ret != AVERROR_EOF)
        return ret;
    if (ret == AVERROR_EOF)
        return 0;

    return process_available(c, dec, is_video);
}

/* 冲刷 swr 延迟 → 写入 FIFO → 把不足 1024 的余量也写出去 */
static int flush_audio(DecodeCtx *c)
{
    if (!c->swr || !c->fifo)
        return 0;

    for (;;) {
        int cap = swr_get_out_samples(c->swr, 0);
        if (cap < 0)
            return cap;
        if (cap < 64)
            cap = 64;

        uint8_t *tmp = av_malloc_array((size_t)cap,
                                       OUT_CHANNELS * sizeof(int16_t));
        if (!tmp)
            return AVERROR(ENOMEM);

        uint8_t *planes[1] = { tmp };
        int n = swr_convert(c->swr, planes, cap, NULL, 0);
        if (n <= 0) {
            av_free(tmp);
            break;
        }
        av_audio_fifo_write(c->fifo, (void **)planes, n);
        av_free(tmp);
    }
    return drain_fifo(c, 1);
}

static void cleanup(DecodeCtx *c)
{
    if (c->pcm) {
        fclose(c->pcm);
        c->pcm = NULL;
    }
    if (c->swr)
        swr_free(&c->swr);
    if (c->fifo) {
        av_audio_fifo_free(c->fifo);
        c->fifo = NULL;
    }
    av_freep(&c->chunk);
    if (c->sws)
        sws_freeContext(c->sws);
    if (c->vdec)
        avcodec_free_context(&c->vdec);
    if (c->adec)
        avcodec_free_context(&c->adec);
    if (c->fmt)
        avformat_close_input(&c->fmt);
}

int main(int argc, char **argv)
{
    if (argc < 2) {
        fprintf(stderr, "用法: %s <媒体文件>\n", argv[0]);
        return 1;
    }

    DecodeCtx c;
    memset(&c, 0, sizeof(c));
    AVPacket *pkt = NULL;
    int ret;

    if ((ret = avformat_open_input(&c.fmt, argv[1], NULL, NULL)) < 0) {
        print_err("avformat_open_input", ret);
        goto done;
    }
    if ((ret = avformat_find_stream_info(c.fmt, NULL)) < 0) {
        print_err("avformat_find_stream_info", ret);
        goto done;
    }

    c.vidx = av_find_best_stream(c.fmt, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0);
    c.aidx = av_find_best_stream(c.fmt, AVMEDIA_TYPE_AUDIO, -1, -1, NULL, 0);
    if (c.vidx < 0 && c.aidx < 0) {
        fprintf(stderr, "[ERROR] 未找到可解码的音视频流\n");
        ret = AVERROR_STREAM_NOT_FOUND;
        goto done;
    }
    if (c.vidx >= 0 && (ret = open_decoder(c.fmt, c.vidx, &c.vdec)) < 0) {
        print_err("open video decoder", ret);
        goto done;
    }
    if (c.aidx >= 0 && (ret = open_decoder(c.fmt, c.aidx, &c.adec)) < 0) {
        print_err("open audio decoder", ret);
        goto done;
    }

    pkt = av_packet_alloc();
    if (!pkt) {
        ret = AVERROR(ENOMEM);
        goto done;
    }

    while (1) {
        int r = av_read_frame(c.fmt, pkt);
        if (r == AVERROR(EAGAIN))
            continue;                    /* 非阻塞源：稍后重试 */
        if (r < 0) {
            if (r != AVERROR_EOF) {
                print_err("av_read_frame", r);
                ret = r;
            }
            break;
        }

        AVCodecContext *dec = NULL;
        int is_video = 0;
        if (pkt->stream_index == c.vidx) {
            dec = c.vdec;
            is_video = 1;
        } else if (pkt->stream_index == c.aidx) {
            dec = c.adec;
            is_video = 0;
        }

        if (dec) {
            /* send 可能返回 EAGAIN：先收空再重发，不能丢包 */
            while ((r = avcodec_send_packet(dec, pkt)) == AVERROR(EAGAIN)) {
                if ((r = process_available(&c, dec, is_video)) < 0)
                    break;
            }
            if (r < 0 && r != AVERROR_EOF) {
                print_err("avcodec_send_packet", r);
                ret = r;
                av_packet_unref(pkt);
                break;
            }
            if ((r = process_available(&c, dec, is_video)) < 0) {
                print_err("avcodec_receive_frame", r);
                ret = r;
                av_packet_unref(pkt);
                break;
            }
        }
        av_packet_unref(pkt);            /* 每轮必须归还 AVBufferRef */
    }
    av_packet_unref(pkt);

    /* 输入结束后，依次排空视频、音频解码器与重采样器 */
    if (ret == 0) {
        if (c.vdec)
            ret = flush_decoder(&c, c.vdec, 1);
        if (ret == 0 && c.adec)
            ret = flush_decoder(&c, c.adec, 0);
        if (ret == 0)
            ret = flush_audio(&c);
    }

    printf("\n=== 输出汇总 ===\n");
    printf("视频解码帧数: %lld, 保存 PPM: %d 张\n",
           (long long)c.v_frames, c.ppm_saved);
    if (c.a_samples > 0)
        printf("音频解码帧数: %lld, 写出采样/声道: %lld, 字节: %lld (%.3f s)\n",
               (long long)c.a_frames, (long long)c.a_samples,
               (long long)(c.a_samples * OUT_CHANNELS * 2),
               (double)c.a_samples / OUT_RATE);

done:
    av_packet_free(&pkt);
    cleanup(&c);
    return ret < 0 ? 1 : 0;
}
```

编译并在第 2 章生成的 10 秒 1280×720、48 kHz 单声道 AAC 测试文件 `main.mp4` 上运行：

```bash
gcc -O2 -Wall -Wextra -std=c11 decode_to_ppm_pcm.c \
    $(pkg-config --cflags --libs libavformat libavcodec libavutil libswscale libswresample) \
    -o decode_to_ppm_pcm
./decode_to_ppm_pcm main.mp4
```

预期输出（时间戳打印做了简化，实际会逐帧列出前 5 帧）：

```text
[音频] 输入 48000 Hz / 1 声道 / fltp → 输出 48000 Hz / 2 声道 / s16
[视频] 帧 #1 (pts=0.000 s) → frame_000.ppm (1280x720)
[视频] 帧 #2 (pts=0.033 s) → frame_001.ppm (1280x720)
[视频] 帧 #3 (pts=0.067 s) → frame_002.ppm (1280x720)
[视频] 帧 #4 (pts=0.100 s) → frame_003.ppm (1280x720)
[视频] 帧 #5 (pts=0.133 s) → frame_004.ppm (1280x720)

=== 输出汇总 ===
视频解码帧数: 300, 保存 PPM: 5 张
音频解码帧数: 469, 写出采样/声道: 480256, 字节: 1921024 (10.005 s)
```

验证三件事，缺一不可：

1. **PPM 头部与行长度**：`head -c 16 frame_000.ppm | xxd` 应得到 `50 36 0a 31 32 38 30 20 37 32 30 0a 32 35 35 0a`，即 `P6\n1280 720\n255\n`；图像文件大小应为 16 字节头部 + 1280×720×3 像素 = 2,764,816 字节。若大小不符，多半是按 `linesize` 写多了；若画面斜切，则是行指针用错了 stride。
2. **音频时长与尾填充**：`ffprobe -v error -f s16le -ar 48000 -ac 2 -show_entries format=duration,size -of default=nw=1 audio_48k_stereo.pcm` 应显示 `size=1921024`、`duration=10.005333`。AAC 按 1024 采样一帧，编码器会在头尾加入 priming/padding；本例 470 个包解出 469 帧 × 1024 = 480,256 采样，比 10.000 s 的 480,000 多出 256 个尾填充，而本例的 FFmpeg 解码/输出路径没有自动按容器时长裁掉它。若需精确 10.000 s，应在写 PCM 时按容器时长截断，或依据 `discard_padding` 自行裁剪。
3. **帧数闭合**：`视频解码帧数` 必须等于容器内视频帧数（本例 300）。如果只有 298，优先检查 `flush_decoder` 是否漏了 `NULL` 或漏了最后一次 `receive`。

## 面试高频与速查

**Q：300 帧的 H.264 视频只解出 298 帧，最后两个 PTS 不见了，为什么？**
A：`av_read_frame` 返回 EOF 只说明输入端没包了，解码器内部还有 B 帧再排序缓冲。必须发 `avcodec_send_packet(ctx, NULL)` 触发排空，再循环 `receive` 到 `AVERROR_EOF`。漏掉的话，`has_b_frames` 为 2 时通常少最后 2 帧；若开了 B 帧金字塔，可能少 1～3 帧。用 `ffprobe -count_frames` 对照 `nb_read_frames` 可以快速确认。

**Q：`send_packet` 和 `receive_frame` 返回 `EAGAIN` 分别意味着什么？**
A：`send` 返回 `EAGAIN` 表示输出队列没排空、这个包**还没被接收**，应先 `receive` 到 `EAGAIN` 再重发同一个包；`receive` 返回 `EAGAIN` 表示暂时没有帧、需要更多输入，应回到外层继续读包/送包。`AVERROR_EOF` 才是“所有缓冲已清空”，且之后不能再 send。

**Q：能不能每 `send` 一次只 `receive` 一次？**
A：不能。解码是“一进多出”：一个包可能产出 0 帧、1 帧或多帧（音频尤其明显，某些封装一个包含多个编码帧），B 帧场景下前几个包还可能只进不出。规范写法是 `send` 后循环 `receive` 直到 `EAGAIN`；收到 EOF 后 `send(NULL)` 再循环 `receive` 到 EOF。

**Q：`linesize` 和 `width` 是什么关系？为什么不能直接 `fwrite(frame->data[0], width*height*3)`？**
A：`width` 是一行有效像素数，`linesize` 是相邻两行起始地址的字节跨度，通常大于有效字节数（SIMD 对齐填充）。直接按 `width*height*3` 连续写，会把每行尾部填充当像素、且从第二行起整体错位，结果是斜切/花屏/越界读。正确做法是按 `linesize` 定位每行，只写有效字节；或者用 `av_image_copy_to_buffer(..., align=1)`。若 `linesize` 为负，表示从下到上存储，行指针要按 `height-1-y` 反算。

**Q：画面发灰、对比度低，是 `sws_scale` 的 Bug 吗？**
A：多数是 Range/矩阵不匹配。`YUV420P` 默认 Limited（Y 16～235、Cb/Cr 16～240），`YUVJ420P` 是 Full（Y 0～255，常见于 MJPEG/手机照片）。把 Full 当 Limited 转会发灰；反过来会死白/死黑。保留 `frame->format` 与 `color_range`，必要时用 `sws_setColorspaceDetails` 显式指定输入输出范围与 BT.601/709 系数；不要手动硬改 `format`。

**Q：重采样后结尾总是短几十毫秒，问题在哪？**
A：`swr` 内部有滤波器延迟和分数相位，流结束时要反复用 `swr_convert(swr, out, cap, NULL, 0)` 冲刷到返回 0，再把冲出的采样写进 FIFO，并处理 FIFO 里不足一帧的余量。只按 `>= 帧长` 取整帧、或漏掉 `swr` 冲刷，都会截掉尾部。另外 AAC 有 priming/tail padding，若要求精确时长还要按容器时长或 `discard_padding` 裁剪。

**Q：为什么 AAC 编码前要用 `AVAudioFifo`，不能直接把解码出来的 480 采样送进去？**
A：编码器有固定帧长（AAC-LC 常见 1024 采样/帧），解码器/采集设备输出的帧长却不固定（480、960、各种大小）。FIFO 负责“来多少写多少，攒够 1024 切一块”，保证输入帧长稳定；`swr` 只负责格式/采样率/声道转换和连续重采样，不负责拼帧。两者职责别混。

**Q：一个 `AVCodecContext` 能被多个线程同时解码吗？**
A：不能。解码器上下文不是线程安全的，一个上下文只能由一个线程驱动；多路并行就每路各建一个上下文。上下文内部可以用 `thread_count`/`thread_type` 开帧级或片级并行，那是解码器自己的线程，不是调用方并发同一个 `send/receive`。

**一句话记住：**

- 解码是状态机：`send` 一次、`receive` 多次；`EAGAIN`=暂时没有，EOF=永远没有。
- 输入结束三件套：收空 → `send(NULL)` → receive 到 EOF；音频同样要排空。
- `linesize` 是行距不是宽度；有效字节数限制写多少，`linesize` 决定下一行在哪。
- 颜色先看 Range 与矩阵；`YUVJ420P` 是 Full，`YUV420P` 是 Limited。
- 音频收尾三件套：冲刷 `swr` → 写入 FIFO → 连不足一帧的余量一起读出。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 300 帧视频只解出 298 帧，结尾两个 PTS 消失 | 漏写 `send_packet(NULL)` 排空，B 帧再排序缓冲里的尾帧没有吐出 | 输入结束后补“收空 → `send(NULL)` → receive 到 `AVERROR_EOF`”；检查 `flush_decoder` 是否被跳过 |
| 正常播放阶段帧数偏少、偶发卡顿 | 把 `receive_frame` 的 `AVERROR(EAGAIN)` 当 EOF 直接 `break` | `EAGAIN` 仅表示当前无帧；继续读包/喂包，直到 `AVERROR_EOF` 才收工 |
| 解码循环偶发死循环、CPU 100% | `send` 返回 `EAGAIN` 后未收帧就原地重试 | 先调用 `receive` 排空输出，再重发同一个包；`send` 返回 `EAGAIN` 时包未被消费 |
| 保存的 PPM 画面斜切、错位、越界 | 用 `width*height*3` 或 `y*width*3` 代替 `linesize` 前进，把行尾填充当像素 | 逐行 `fwrite(data[0] + y*linesize[0], 1, width*3, fp)`；或 `av_image_copy_to_buffer(..., align=1)` |
| 1280×720 正常，1366×768 花屏 | 写死对齐假设（以为 1280 无填充就永远无填充）；1366 对齐后每行多 30 B | 用 `av_frame_get_buffer`/解码器返回的真实 `linesize`；临时缓冲用 `av_image_alloc` 并按其 `linesize` 读取 |
| 输出图像发灰、对比度低或高光死白 | 把 `YUVJ420P`（Full）与 `YUV420P`（Limited）混用，范围未对齐 | 保留 `frame->format` / `color_range`；必要时用 `sws_setColorspaceDetails` 显式设置 `srcRange`/`dstRange` 与 BT.601/709 矩阵 |
| 音频比视频短几十毫秒，结尾被截断 | 只输出整帧 FIFO，忘了冲刷 `swr` 延迟和不足 1024 的余量 | 流结束依次 `swr_convert(NULL)` 循环、写入 FIFO、以 `drain_all=1` 读出全部剩余；再按需对编码器补静音 |
| 音频变成尖声/慢放，或左右声道错位 | 声道布局与采样率未参与重采样，或 Planar 数据被当成 Packed 直接写文件 | 用 `swr_alloc_set_opts2` 明确输入/输出的 `AVChannelLayout`、格式与采样率；按 `extended_data` 传输入指针 |
| `avcodec_send_packet(NULL)` 返回错误 | 输入尚未排空就发 NULL，或解码器已处于 EOF；也可能误把 `avcodec_flush_buffers` 当排空 | 发 NULL 前先 `receive` 到 `EAGAIN`；收到 `AVERROR_EOF` 后不再喂包，也不重复发 NULL |

### 排错命令与定位步骤

1. **先核对“应该多少帧/多少采样”**：用 `ffprobe` 的计数模式建立基准，再和程序输出对比；差 1～3 帧优先怀疑排空，差很多优先怀疑 `EAGAIN` 被当 EOF。
   ```bash
   ffprobe -v error -select_streams v:0 -count_frames -count_packets \
     -show_entries stream=nb_read_frames,nb_read_packets -of default=nw=1 main.mp4
   ffprobe -v error -select_streams v:0 -show_entries frame=pts_time,pict_type,color_range,pix_fmt \
     -of csv=p=0 main.mp4 | head -10
   ```
2. **PPM 先看头部与大小，再看画面**：`xxd` 确认 `P6` 与宽高，`stat` 确认大小等于“头部 + 宽×高×3”；若大小对但画面斜切，基本是读 PPM 的查看器或生成端 stride 用错；若大小多出几十 KB，通常是按 `linesize` 逐行整段写了。
   ```bash
   xxd -l 16 frame_000.ppm
   stat -c '%n %s bytes' frame_000.ppm
   # 1366×768 的 PPM 应为 16 + 1366×768×3 = 3147280 字节（头部长度以实际为准）
   ```
3. **跟参考帧对比颜色/内容**：用 `ffmpeg` 直接导出一帧 PNG 作为基准，再和 PPM 做 SSIM 或像素差；发灰通常是 Range，偏红/偏绿通常是 BT.601/709 矩阵。
   ```bash
   ffmpeg -y -v error -i main.mp4 -frames:v 1 ref.png
   ffmpeg -hide_banner -i frame_000.ppm -i ref.png -lavfi "[0:v][1:v]ssim" -f null - 2>&1 | grep -i ssim
   ```
4. **音频结尾对账**：`ffprobe` 直接读裸 PCM 的时长与字节数，和“解码帧数 × 1024 × 声道 × 2”对照；差几百采样优先查 `swr` 冲刷与 FIFO 余量，差整帧优先查 `flush_decoder`。
   ```bash
   ffprobe -v error -f s16le -ar 48000 -ac 2 -show_entries format=duration,size \
     -of default=nw=1 audio_48k_stereo.pcm
   ffmpeg -v error -f s16le -ar 48000 -ac 2 -i audio_48k_stereo.pcm -f null -
   ```
5. **内存与越界用 sanitizer**：`-fsanitize=address,undefined` 重跑最短样例；PPM 越界、`av_frame_unref` 漏调、排空阶段重复 `send(NULL)` 都容易被抓出来。

### 工程实践建议

- **把解码循环封装成函数**：正常阶段返回“需要更多输入/已到 EOF/真错误”三态，排空单独一个函数；`send(NULL)` 前先收空输出，`AVERROR_EOF` 后不再喂包。
- **不要手写 stride 运算**：能不手写就不手写，用 `av_image_copy_to_buffer(..., align=1)` 或 `sws_scale`；必须手写时，用“有效字节数做长度、`linesize` 做步进”。
- **颜色参数显式化**：保留解码器给的 `format`/`color_range`，需要时查 `frame->colorspace` 决定 601 还是 709；只改 `sws_setColorspaceDetails` 的输入输出范围，别反复叠加。
- **重采样器与 FIFO 复用**：`SwsContext`/`SwrContext` 是重对象，按流创建一次并复用；每帧新建会让 CPU 飙高且延迟抖动。音频统一落到 48 kHz/S16/固定声道后再进后续链路。
- **把验收写成断言**：帧数、PPM 字节数、PCM 采样数、0 泄漏都进自动化测试；每次升级 FFmpeg 大版本先跑一遍。

## 实战小任务：1366×768 非对齐帧的 PPM 验收

**目标（15～30 分钟）**：用一条 1366×768（不是 32 字节对齐的“漂亮宽度”）的 2 秒测试视频跑通 `decode_to_ppm_pcm`，验证输出 PPM 的头部、字节数、画面内容与音频尾样本都正确，亲手踩一次 `linesize` 填充。

**步骤 1：生成非对齐测试素材**

```bash
ffmpeg -y -f lavfi -i testsrc2=size=1366x768:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 \
  -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -g 30 -keyint_min 30 -sc_threshold 0 -bf 2 \
  -c:a aac -b:a 96k -ar 48000 -ac 1 -movflags +faststart small_1366.mp4
```

**步骤 2：编译并运行本章程序**

```bash
gcc -O2 -Wall -Wextra -std=c11 decode_to_ppm_pcm.c \
  $(pkg-config --cflags --libs libavformat libavcodec libavutil libswscale libswresample) \
  -o decode_to_ppm_pcm
./decode_to_ppm_pcm small_1366.mp4
```

**步骤 3：用 Python 做文件级验收**

```python
# check_ppm.py：校验 PPM 头与像素字节数，并与“宽×高×3”对账
from pathlib import Path
raw = Path("frame_000.ppm").read_bytes()
parts = raw.split(b"\n", 3)          # [b'P6', b'1366 768', b'255', pixels]
assert parts[0] == b"P6" and parts[2] == b"255", parts[:3]
w, h = map(int, parts[1].split())
pixels = parts[3]
assert len(pixels) == w * h * 3, (len(pixels), w * h * 3)
print(f"OK: {w}x{h}, pixels={len(pixels)} B, total={len(raw)} B")
```

```bash
python3 check_ppm.py
ffmpeg -y -v error -i small_1366.mp4 -frames:v 1 ref.png
ffmpeg -hide_banner -i frame_000.ppm -i ref.png -lavfi "[0:v][1:v]ssim" -f null - 2>&1 | grep -i ssim
stat -c '%s' frame_000.ppm
```

**预期输出（示意）**

```text
OK: 1366x768, pixels=3147264 B, total=3147280 B
SSIM ... All:0.98xxxx（或更高；若明显偏低，先核对两边的颜色矩阵/范围）
3147280
视频解码帧数: 60, 保存 PPM: 5 张
音频解码帧数: ..., 写出采样/声道: ...
```

**验收标准**

- PPM 头部严格为 `P6\n1366 768\n255\n`，文件总大小为 3,147,280 字节；若得到 3,170,320 字节左右，说明把行尾 30 字节填充也写进去了。
- 与 `ffmpeg` 参考帧的 SSIM 不低于 0.95（编码损失与色彩转换会有细微差异；不应出现斜切、整幅错位或明显偏色。若 SSIM 异常低，先核对两边的像素格式与 BT.601/709 矩阵是否一致，再怀疑 `linesize`）。
- 视频总帧数 = 60；音频时长落在 2.000～2.030 秒（AAC priming/尾填充会带来几十毫秒差异），且 `ffprobe` 的 `size` 等于“写出采样数 × 2 声道 × 2 字节”。
- 再用 ASan 跑一次（`-g -O1 -fsanitize=address`），无泄漏、无越界。

**可选扩展**：把 `frame->format` 强制改成 `AV_PIX_FMT_YUV420P` 前的错误版本与正确版本各跑一次，比较 SSIM 与肉眼观感，记录“发灰”的量化差异；再把输出改成 1280×720，观察 `linesize` 填充变化对文件大小与 SSIM 的影响。

## 本章小结

- **解码循环模板**：`send` 后循环 `receive` 到 `EAGAIN`；`send` 返回 `EAGAIN` 时先收空再重发同一包；输入结束做“收空 → `send(NULL)` → 收到 EOF”。`EAGAIN` 不是结束，`EOF` 才是。
- **排空与音频**：B 帧再排序会让最后 1～2 帧滞留；音频解码器同样要排空，否则结尾短 20～40 ms。`avcodec_flush_buffers` 用于 seek 后丢弃旧状态，不能替代排空。
- **`linesize` 是行距**：有效宽度决定写多少，`linesize` 决定下一行从哪开始；负 `linesize` 要按 `height-1-y` 反算；不手写就用 `av_image_copy_to_buffer(..., align=1)` 或 `sws_scale`。
- **颜色与缩放**：`YUV420P` 是 Limited、`YUVJ420P` 是 Full，矩阵看 BT.601/709；保留 `frame->format`/`color_range`，只按真实参数设置 `sws_setColorspaceDetails`，别硬改格式。
- **重采样与拼帧**：`swr` 管格式/声道/采样率与分数相位，`AVAudioFifo` 管把不规则帧长攒成 1024；流结束按“冲刷 `swr` → 写 FIFO → 读出余量”收尾，否则结尾丢采样。
- **验收与排查**：用 `ffprobe -count_frames` 对帧数、用 PPM 大小对 stride、用裸 PCM 的 `size` 对采样数、用 ASan 对内存；几项数字自洽，链路才算真的通。

下一章我们将反向走完同一条管线：把原始帧送入 `libx264`，调好 CRF、preset、GOP 与 B 帧，理解 SPS/PPS 与 NALU 字节流结构，并把生成的 H.264 封装成 MP4、RTMP 推流或 HLS 切片。

## 动手练习与思考题

**练习 1（排空与 `EAGAIN` 的边界）**：某路 300 帧、30 fps、`bf = 2` 的 H.264 视频，`has_b_frames` 为 2。若代码在 `av_read_frame` 返回 `AVERROR_EOF` 后直接退出循环并释放解码器，会输出多少帧？缺少哪几个 PTS？如果排空循环中 `receive` 返回 `AVERROR(EAGAIN)`，应如何判定它不是流结束？

<details>
<summary>参考答案与解题思路</summary>

在 `bf = 2` 的典型配置下，解码器需要 2 帧的再排序深度，因此不排空会少输出最后 2 帧，得到 **298 帧**；缺失的 PTS 是第 298、299 帧，即 $298/30 \approx 9.933\text{ s}$ 与 $299/30 \approx 9.967\text{ s}$（以 0 起始的帧序号计）。若开启 B 帧金字塔或额外参考重排，滞留帧数可能再多 1 帧，表现为少 1～3 帧。

`EAGAIN` 与 EOF 的判定不能靠“循环结束”这种位置信息，而要看**是否已经发送过 `NULL` 哨兵**：
- 未发送 `NULL` 时，`EAGAIN` 只说明“还缺输入”，应继续 `av_read_frame` 并 `send`；
- 已发送 `NULL` 后，`receive` 应当最终返回 `AVERROR_EOF`；若在此之前短暂出现 `EAGAIN`，应继续重试而不是当作结束；
- 只有在**收到 `AVERROR_EOF`** 时，才说明解码器的全部缓冲已经清空，且此后不能再 `send`。

</details>

**练习 2（`linesize` 与 PPM 行拷贝）**：一段 1366×768 的 RGB24 视频，`av_frame_get_buffer(frame, 32)` 分配帧缓冲。下面这段写 PPM 的代码错在哪里？请算出正确的 `linesize[0]`、每行填充字节、整帧实际字节数，并给出修正后的循环。

```c
for (int y = 0; y < h; y++)
    fwrite(frame->data[0] + y * w * 3, 1, w * 3, fp);
```

<details>
<summary>参考答案与解题思路</summary>

- 有效行字节：$1366 \times 3 = 4098$。
- 32 字节对齐：$4098 = 128 \times 32 + 2$，向上取整到 $129 \times 32 = 4128$，故 `linesize[0] = 4128`，每行填充 $4128 - 4098 = 30$ 字节。
- 整帧实际分配：$4128 \times 768 = 3{,}170{,}304$ 字节；有效像素数据 $1366 \times 768 \times 3 = 3{,}147{,}264$ 字节。
- 错误在于第 $y$ 行的起始地址用了 `y * w * 3 = y * 4098`，而从第 1 行起真实起点是 `y * 4128`，每行漏掉 30 字节，导致整幅图逐行错位并向缓冲区尾部越界读取（最后几行读到不属于本帧的内存）。
- 修正：

```c
for (int y = 0; y < h; y++)
    fwrite(frame->data[0] + (size_t)y * frame->linesize[0],
           1, (size_t)w * 3, fp);
```

若希望一次性拷贝到紧致缓冲，可用 `av_image_copy_to_buffer(buf, buf_size, frame->data, frame->linesize, AV_PIX_FMT_RGB24, w, h, 1)`，其中最后的 `align = 1` 表示不做行对齐。注意 PPM 每行仍只写 `w * 3` 字节，绝不能把填充写进去。

</details>

**练习 3（FIFO 拼帧与时间守恒）**：采样率 48 kHz，输入帧每帧 480 采样，输出固定 1024 采样。求：前 9 帧输入后共输出几帧、FIFO 余多少采样？至少需要多少帧输入才能首次输出第 4 帧？用时间守恒检验结果。

<details>
<summary>参考答案与解题思路</summary>

设输入帧数为 $N$，输出帧数为 $M$，余量为 $R$，则

$$
480N = 1024M + R, \qquad 0 \le R < 1024.
$$

- $N = 9$：$480 \times 9 = 4320$；$M = \lfloor 4320 / 1024 \rfloor = 4$，$R = 4320 - 4096 = 224$ 采样。
- 首次输出第 4 帧要求 $1024 \times 4 = 4096$ 采样已累积，$N \ge \lceil 4096 / 480 \rceil = 9$，故至少 9 帧输入。
- 时间守恒：9 帧 × 10.00 ms = 90.00 ms；4 个输出帧 × 21.33 ms = 85.33 ms，余量 $224 / 48000 = 4.67\text{ ms}$，合计 $85.33 + 4.67 = 90.00\text{ ms}$，严丝合缝。
- 设计含义：FIFO 最多滞留 1023 采样，端到端固定延迟上限约 21.31 ms；要降低延迟应缩短编码帧长，而不是绕过 FIFO。

</details>

**练习 4（`sws_scale` 颜色发灰）**：用 `ffmpeg` 从一张手机拍摄的 JPEG 生成视频，再经 `mjpeg` 解码后交给 `sws_scale` 转成 RGB24 写成 PPM，发现画面整体发灰、黑色不够黑、对比度偏低。请从 `AVFrame::format` 与 `color_range` 的角度解释原因，并给出两种修复思路。

<details>
<summary>参考答案与解题思路</summary>

手机 JPEG 与 `mjpeg` 解码通常输出 **`AV_PIX_FMT_YUVJ420P`（PC / Full Range）**：$Y \in [0, 255]$，$C_b/C_r$ 也覆盖 $[0, 255]$。若代码把像素格式强行改写成 `AV_PIX_FMT_YUV420P`（TV / Limited Range，$Y \in [16, 235]$），或调用 `sws_setColorspaceDetails` 时把输入范围标成 Limited，swscale 会把 16～235 的窄范围拉伸到 0～255，于是原始 Full Range 的低对比度数据被再次“压缩 → 错误扩展”，黑位抬升、白位下压，视觉上就是发灰、发蒙。

两种修复思路：

1. **保留真实格式，让 swscale 自动判断**：`sws_getContext(..., frame->format, ..., AV_PIX_FMT_RGB24, ...)`，不要手工把 `frame->format` 改成 `AV_PIX_FMT_YUV420P`；同时检查 `frame->color_range` 是否为 `AVCOL_RANGE_JPEG`。
2. **显式标定范围与矩阵**：用 `sws_getColorspaceDetails` 读取当前设置，再用 `sws_setColorspaceDetails(sws, coeffs, srcRange, coeffs, dstRange, ...)` 将输入标成 Full（`1`）、输出 RGB 标成 Full（`1`），并按源内容选择 BT.601（标清/JPEG 常用）或 BT.709（高清）系数。

另外，PPM 的 RGB 本身没有范围元数据，查看时应使用支持全范围的看图工具；如果 PPM 看上去仍是“灰蒙蒙”，先确认源到底是不是 Full Range，而不是盲目在 `sws` 里反复加减 16。

</details>
