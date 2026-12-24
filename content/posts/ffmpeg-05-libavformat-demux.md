---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 5
series_title: FFmpeg
tags: [FFmpeg, libavformat, C API, 引用计数]
title: FFmpeg 05 · libavformat 解封装 C API 与引用计数纪律
summary: 用 C 跑通 libavformat 解封装：读懂核心对象与引用计数，处理 EAGAIN 和超时取消，自定义 AVIO 读取内存或加密源，附完整可编译程序、排错命令与面试速查。
---

## 本章目标与前置知识

当你决定把音视频能力真正嵌进自己的桌面软件、游戏引擎、AI 推理服务或移动端播放器时，`ffmpeg` 命令行进程往往不够用了——你需要零拷贝内存对接、毫秒级自定义网络流控制与精准的错误恢复，这时必须直接调用 **FFmpeg C API**。本章聚焦第一道大门 **`libavformat`（解封装与 I/O 层）**。读完本章后，你应当能够：

- **能选型**：说清 FFmpeg 七大核心库各管什么，遇到旧教程里的 `av_register_all`、`st->codec`、`av_init_packet` 能一眼识别并改成 5.x～7.x 的现代写法。
- **能写对所有权**：画出 `AVFormatContext → AVStream → AVCodecParameters` 与 `AVPacket → AVBufferRef` 的关系，正确使用 `av_packet_alloc/ref/move_ref/unref/free`，写出长时间运行不泄漏、不 Double Free 的循环。
- **能处理返回码**：区分 `0`、`EAGAIN`、`AVERROR_EOF`、`AVERROR_EXIT` 与真实 I/O 错误，并给阻塞的网络打开/读包加上可取消的 `interrupt_callback`。
- **能接管数据源**：用自定义 `AVIOContext` 从内存、ZIP、对象存储或解密流解封装，正确实现 `seek` 与 `AVSEEK_SIZE`，按正确顺序释放 `avio->buffer`。
- **能排错**：面对 OOM、Double Free、起播慢、取消失效、时长对不上，能用 ASan/Valgrind、`ffprobe`、日志与 RSS 监控定位到具体调用。
- **面试能答**：讲清 AVPacket 零拷贝、返回码语义、`duration` 与 `pts` 的单位差异，以及“什么时候该用 C API 而不是命令行”。

**前置知识**：C 语言指针/结构体/动态内存管理、Linux 或 MinGW 下的 `gcc`/`pkg-config` 编译常识，以及第 1、4 章的容器与 `time_base` 概念。

## 程序员视角：这章用在哪

**先回答“不做算法工程师，为什么还要学解封装”。** 因为 `libavformat` 不是算法课，它是系统编程课：一堆对象、字节缓冲、引用计数、阻塞 I/O、超时与取消。你做后端转发、客户端播放、嵌入式采集、AI 视频预处理，只要数据是“文件/网络流里的音视频”，入口都是这一层。算法工程师关心“怎么压得更小”，你关心的是“怎么把包稳定、零拷贝、可取消地送到下游”，后者才是工程交付的硬门槛。

**真实工作场景。** 客户端播放器（mpv、VLC、自研播放器）用 `libavformat` 读本地文件、HTTP、RTSP 或 RTMP，再自己管时钟与渲染；转码/切片服务（点播转码、直播录制、监控录像）用它在服务端拉流、探测格式、按时间切包；AI 视频管线（抽帧做检测、多模态训练数据清洗）用它从 MP4/摄像头流里取出压缩包或关键帧，而不是先落盘再跑命令行；嵌入式设备（行车记录仪、无人机图传、智能音箱）常在弱网与受限内存下工作，必须自己控制超时、重连与缓冲上限。对象存储上的视频、CDN 鉴权 URL、加密分片，则需要自定义 `AVIOContext` 或 `io_open` 回调来接管读取。

**常见技术栈与开源项目。** C/C++ 侧有 FFmpeg 自身的 `ffplay`、mpv、VLC、OBS（输出/录制链路会用到 FFmpeg 库）、各家的转码服务；Python 生态的 PyAV 是对 libavformat/libavcodec 的封装，`imageio-ffmpeg`、`decord` 等抽帧工具内部也会调用 FFmpeg；Node.js 的 `fluent-ffmpeg` 多数只是拼 CLI，Go 的 `goav` 是 cgo 薄封装，遇到精细控制仍要回到 C API。Android 的 MediaExtractor、iOS 的 AVFoundation 是平台替代品，但跨平台统一管线常选 FFmpeg。

- **面试怎么问**：为什么不能 `*dst = *src`；`av_read_frame` 返回 `EAGAIN` 和 `AVERROR_EOF` 怎么区分；`fmt_ctx->duration` 和 `pkt->pts` 单位为什么不一致；怎么取消一个卡住的网络打开；`probesize` 调小为什么可能误判；`avformat_close_input` 为什么不用 `avformat_free_context`。答得出来，面试官就知道你真的写过，而不是只会敲命令行。
- **可以先跳过**：`AVFormatContext` 里上百个冷门字段、探测器的内部打分策略、`io_open/io_close` 子 IO 回调、写模式（`write_flag=1`）可以先跳过；1.2 MB 缓冲重填次数的手算也只需知道结论。
- **为什么值得投入**：解封装是音视频链路的入口，也是 C 指针、阻塞 I/O、超时与取消的综合训练；把这层写稳，客户端取流、服务端拉流、AI 抽流都能复用。
- **动手顺序**：先编译跑通 `demux_inspect.c`，再改超时与自定义 `AVIOContext`，最后带着问题回看字段表与手算折叠块。

## FFmpeg 七大核心库与现代 API 演进

FFmpeg 并不是一个铁板一块的巨库，而是由七个职责正交的 C 动态/静态库拼装而成：

| 库名 | 头文件目录 | 核心职责 | 典型高频 API / 结构体 |
| --- | --- | --- | --- |
| **`libavutil`** | `libavutil/` | 底层基础设施：内存对齐、数学/时间基、像素/采样格式、日志、字典、硬件帧池 | `AVRational`, `AVFrame`, `AVBufferRef`, `av_rescale_q` |
| **`libavcodec`** | `libavcodec/` | 音视频编解码器实现与参数描述 | `AVCodec`, `AVCodecContext`, `AVPacket`, `avcodec_send_packet` |
| **`libavformat`** | `libavformat/` | 封装/解封装容器（MP4/MKV/FLV/TS）与网络协议 I/O（File/HTTP/RTMP/HLS） | `AVFormatContext`, `AVStream`, `AVIOContext`, `av_read_frame` |
| **`libavfilter`** | `libavfilter/` | 滤镜图拓扑与音视频帧处理算子 | `AVFilterGraph`, `AVFilterContext`, `buffersrc` / `buffersink` |
| **`libswscale`** | `libswscale/` | 图像缩放、像素格式转换（YUV↔RGB）与色域矩阵变换 | `SwsContext`, `sws_getContext`, `sws_scale` |
| **`libswresample`** | `libswresample/` | 音频采样率重采样、采样格式转换（FLTP↔S16）与声道重混 | `SwrContext`, `swr_alloc_set_opts2`, `swr_convert` |
| **`libavdevice`** | `libavdevice/` | 物理采集与输出设备抽象（V4L2、ALSA、dshow、avfoundation、x11grab） | `avdevice_register_all`, `av_find_input_format` |

网上大量流传于 2015~2019 年的教程充斥着在 FFmpeg 5.x/6.x/7.x 下**直接编译报错**的过时代码。动笔前先把现代 API 对照表刻在脑海里：

| 已废弃/删除的旧 API（3.x~4.x） | 现代替代 API（5.x / 6.x / 7.x） |
| --- | --- |
| `av_register_all()` / `avcodec_register_all()` | **直接删除**，4.0+ 已自动按需初始化 |
| `AVStream->codec`（直接挂解码器上下文） | **`AVStream->codecpar`**（轻量只读 `AVCodecParameters*`） |
| `av_init_packet(&pkt)` / 栈上 `AVPacket pkt;` | **`av_packet_alloc()`**（堆分配，配合 `av_packet_free(&pkt)`） |
| `AVCodec *codec = avcodec_find_decoder(...)` | **`const AVCodec *codec`**（5.0 起全部改为 `const` 指针） |
| `avcodec_decode_video2()` / `avcodec_decode_audio4()` | **`avcodec_send_packet()` + `avcodec_receive_frame()`** |
| `channels` / `channel_layout`（64 位掩码） | **`AVChannelLayout ch_layout`**（5.1+ 引入，7.0 彻底移除旧字段） |

> [!TIP]
> 在 C 代码里编写 `av_err2str(ret)` 需要注意：它是依赖 GCC 复合字面量（compound literal）的 C 宏，在 **C++** 编译器下会报 `taking address of temporary array` 错误！若用 C++ 开发，应自己封装一个以 `char errbuf[AV_ERROR_MAX_STRING_SIZE]` 为局部缓冲并调用 `av_strerror(ret, errbuf, sizeof(errbuf))` 的辅助函数。

## `AVFormatContext` 核心数据结构关系

打开一个媒体文件时，`libavformat` 会在堆上构建一棵清晰的元数据对象树。**最核心的解耦原则是：`AVFormatContext` 只管容器与字节流，绝不直接创建编解码器上下文 `AVCodecContext`！**

```svg
<!-- caption: 图 5-1：libavformat 解封装核心结构体对象关系与数据读取方向 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr7" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr7g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="285" rx="10" fill="var(--svg-bg)"/>

  <!-- AVFormatContext (center-left) -->
  <rect x="24" y="34" width="236" height="178" rx="9" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="142" y="59" fill="var(--svg-accent)" font-size="13" font-weight="bold" text-anchor="middle">AVFormatContext</text>
  <line x1="38" y1="69" x2="246" y2="69" stroke="var(--svg-accent)" opacity="0.4"/>
  <g font-size="11" fill="var(--svg-ink)">
    <text x="40" y="90">iformat : const AVInputFormat*</text>
    <text x="40" y="112">pb      : AVIOContext*</text>
    <text x="40" y="134">nb_streams : unsigned int</text>
    <text x="40" y="156">streams : AVStream**</text>
    <text x="40" y="178">duration / bit_rate (AV_TIME_BASE)</text>
    <text x="40" y="200">metadata : AVDictionary*</text>
  </g>

  <!-- AVIOContext (bottom-left) -->
  <rect x="24" y="232" width="236" height="38" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="142" y="255" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">AVIOContext（底层文件/HTTP/内存缓冲）</text>
  <line x1="142" y1="212" x2="142" y2="230" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr7)"/>

  <!-- AVStream array -->
  <rect x="306" y="34" width="208" height="114" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="410" y="57" fill="var(--svg-green)" font-size="13" font-weight="bold" text-anchor="middle">AVStream (streams[0]: 视频)</text>
  <line x1="320" y1="66" x2="500" y2="66" stroke="var(--svg-border)"/>
  <g font-size="10.8" fill="var(--svg-ink)">
    <text x="320" y="86">index = 0</text>
    <text x="320" y="105">time_base : AVRational (1/15360)</text>
    <text x="320" y="124">avg_frame_rate / start_time</text>
    <text x="320" y="140">codecpar : AVCodecParameters*</text>
  </g>

  <rect x="306" y="160" width="208" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="410" y="183" fill="var(--svg-amber)" font-size="12.5" font-weight="bold" text-anchor="middle">AVStream (streams[1]: 音频)</text>
  <text x="410" y="201" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">time_base={1,48000} · codecpar</text>

  <line x1="260" y1="150" x2="304" y2="95" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr7)"/>
  <line x1="260" y1="154" x2="304" y2="184" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr7)"/>

  <!-- AVCodecParameters -->
  <rect x="554" y="34" width="184" height="114" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="646" y="57" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">AVCodecParameters</text>
  <line x1="566" y1="66" x2="726" y2="66" stroke="var(--svg-border)"/>
  <g font-size="10.5" fill="var(--svg-ink)">
    <text x="566" y="85">codec_type : VIDEO/AUDIO</text>
    <text x="566" y="102">codec_id   : H264 / AAC</text>
    <text x="566" y="119">width/height/format</text>
    <text x="566" y="136">extradata (SPS/PPS/ASC)</text>
  </g>
  <line x1="514" y1="133" x2="552" y2="94" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#arr7g)"/>

  <!-- AVPacket emitted box -->
  <rect x="554" y="166" width="184" height="104" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="646" y="189" fill="var(--svg-rose)" font-size="12.5" font-weight="bold" text-anchor="middle">AVPacket（循环读出）</text>
  <line x1="566" y1="198" x2="726" y2="198" stroke="var(--svg-rose)" opacity="0.4"/>
  <g font-size="10.5" fill="var(--svg-ink)">
    <text x="566" y="216">stream_index : int</text>
    <text x="566" y="233">pts / dts / duration</text>
    <text x="566" y="250">flags (AV_PKT_FLAG_KEY)</text>
    <text x="566" y="264">buf : AVBufferRef* (引用计数)</text>
  </g>
  <path d="M 260 245 L 552 245" fill="none" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="5,3" marker-end="url(#arr7)"/>
  <text x="410" y="239" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">av_read_frame(fmt_ctx, pkt)</text>
</svg>
```

标准解封装调用链非常精炼，牢记每一步的成对释放责任：
1. `avformat_open_input(&fmt_ctx, url, NULL, NULL)`：分配上下文、探测容器格式并读取头部（注意失败时 `fmt_ctx` 会被自动置空释放）。
2. `avformat_find_stream_info(fmt_ctx, NULL)`：往前预读少量数据包，补全 FLV / MPEG-TS 等“头部信息不全”格式的宽高、帧率、像素格式与 SPS/PPS。
3. 循环调用 `av_read_frame(fmt_ctx, pkt)`：每次读出一个压缩数据包（视频通常恰为 1 帧，音频可能含 1 或数帧）。返回值 `< 0`（尤其是 `AVERROR_EOF`）表示读完或出错。
4. **每轮处理完毕立即 `av_packet_unref(pkt)`**，绝不能漏！
5. 退出时：`av_packet_free(&pkt)` + `avformat_close_input(&fmt_ctx)`（注意是 `close_input` 而非 `free_context`，它会自动关闭 `AVIOContext` 并置空指针）。

> [!NOTE]
> `fmt_ctx->duration` 的单位固定是 `AV_TIME_BASE`（即微秒，`1 / 1,000,000` 秒），而每个 `pkt->pts` / `pkt->dts` / `st->duration` 的单位则是该流自己的 `st->time_base`！把两者混为一谈是初学者算错时长的高发区。

### `AVFormatContext` 关键字段速查

`AVFormatContext` 有上百个字段，真正高频且容易踩坑的集中在“时间、IO、探测预算、取消”四类。初学时只看 `streams` 就够用，一旦出现“起播慢、取消不掉、时长不对、EAGAIN 死循环”，就要回来查它们：

| 字段 | 类型 / 单位 | 作用与易错点 |
| --- | --- | --- |
| `iformat` | `const AVInputFormat *` | 命中的解封装器；`name`/`long_name` 可用于日志与白名单校验，`flags` 描述该格式的能力 |
| `pb` | `AVIOContext *` | 底层字节流；自定义内存/加密 IO 时由调用方创建并挂到这里，配合 `AVFMT_FLAG_CUSTOM_IO` |
| `nb_streams` / `streams` | `unsigned int` / `AVStream **` | 流数组；访问前必须检查 `pkt->stream_index < nb_streams`，否则是越界读写 |
| `url` | `char *` | 输入名或 URL；自定义 IO 时可传 `NULL`，但它仍可能出现在日志里 |
| `start_time` | `int64_t`，`AV_TIME_BASE` 微秒 | 容器内最早流的起始时间；直播流常为 `AV_NOPTS_VALUE` 或非零，计算时长前要先看它 |
| `duration` | `int64_t`，`AV_TIME_BASE` 微秒 | 总时长估计值，可能是 `AV_NOPTS_VALUE`；直播/流媒体通常不可靠，不能拿它做精确播放进度 |
| `bit_rate` | `int64_t`，bit/s | 容器总码率估计；可能为 0 或与各流之和有偏差，精确统计应累加 `pkt->size` |
| `packet_size` | `int`，字节 | 解封装器建议的包缓冲上限，仅供 `av_new_packet` 预留参考；不要据此假设包不会更大 |
| `probesize` | `int64_t`，字节 | 探测阶段最多读多少字节（默认约 5 MB）；调大更准，调小起播更快但可能误判格式/参数 |
| `max_analyze_duration` | `int64_t`，微秒 | 流信息分析的时间上限（默认数秒）；低延迟直播要调小，但可能漏掉 SPS/PPS 或算错帧率 |
| `flags` | `int` | `AVFMT_FLAG_CUSTOM_IO`（自带 IO）、`AVFMT_FLAG_NONBLOCK`（非阻塞读）、`AVFMT_FLAG_DISCARD_CORRUPT`（丢弃损坏包）、`AVFMT_FLAG_GENPTS`（缺 PTS 时生成）等 |
| `interrupt_callback` | `AVIOInterruptCB` | 取消/超时钩子；必须在 `avformat_open_input` 之前设置（先用 `avformat_alloc_context()`），否则打开阶段阻塞时无法取消 |
| `io_open` / `io_close` | 回调指针 | 自定义“按 URL 打开子 IO”的钩子（签名 URL、对象存储分片）；不设置时用默认 `avio_open2` |
| `metadata` | `AVDictionary *` | 容器级元数据（标题、艺人、编码器）；用 `av_dict_get(fmt_ctx->metadata, key, NULL, 0)` 读取 |
| `chapters` / `nb_chapters` | 数组 / `unsigned int` | 章节信息；播放器做“跳章”时读取，普通解封装可忽略 |

两张时间语义要分清：`fmt_ctx->start_time` / `duration` 以 `AV_TIME_BASE`（微秒）计，而 `pkt->pts` / `dts` 与 `st->duration` 以 `st->time_base` 计；`AV_NOPTS_VALUE`（`INT64_MIN`）参与任何算术都会溢出，先判空再算。探测预算也是工程取舍：`probesize` 与 `max_analyze_duration` 是低延迟启动的“第一刀”，但切得太狠会让 MP4/FLV 的 `moov`/SPS 还没被读全就下结论；稳妥做法是先保正确，再按场景逐步收紧。

### `av_read_frame` 的返回码语义与退出条件

`av_read_frame` 不是“返回非 0 就结束”的简单函数，它的返回值至少分五类，处理方式完全不同：

| 返回值 | 语义 | 正确处理 |
| --- | --- | --- |
| `0` | 成功读到一个包 | 检查 `stream_index` 是否合法，处理完 `av_packet_unref(pkt)`；若 `pkt->flags & AV_PKT_FLAG_CORRUPT`，说明该包已损坏，可丢弃或交给解码器容错 |
| `AVERROR(EAGAIN)` | 当前无数据，稍后重试（常见于 `AVFMT_FLAG_NONBLOCK`、RTSP/RTMP、管道的非阻塞读） | **继续循环重试**，不要当 EOF，也不要在没有新数据时忙等；应结合协议超时或 `poll`/`select`，并检查 `interrupt_callback` |
| `AVERROR_EOF` | 输入正常结束 | 停止读包，按第 6 章流程排空解码器；点播可随后 `av_seek_frame` 重播，直播流则重连 |
| `AVERROR_EXIT` | `interrupt_callback` 返回非 0（超时、用户取消、程序退出） | 此时 `pkt` 不可再用，先 `av_packet_unref(pkt)`，再决定重连或退出；不要把它当成 EOF 去 flush 解码器 |
| `AVERROR_INVALIDDATA` | 容器/码流损坏，或探测到不认识的格式 | 记录并尝试重开/重连；在原上下文上无限重试通常无济于事 |
| `AVERROR(ENOMEM)`、`AVERROR(EINVAL)` | 内存不足或参数/状态错误 | 属于编程或资源错误，检查 `fmt_ctx`、`pkt` 与内存占用；不要循环重试 |
| 其他 I/O 错误（`ECONNRESET`、`ETIMEDOUT` 等） | 网络/磁盘层失败 | 按业务做指数退避重连；重连后需要重新 `avformat_open_input` 并重建流状态 |

其中最容易写错的是 `EAGAIN` 与 `AVERROR_EXIT`：前者是“还没好”，后者是“被叫停了”。二者都不是流结束；只有 `AVERROR_EOF` 才表示“输入端永远没有新包了”。另外，`av_read_frame` 可能在阻塞 I/O 上无限等待，所以网络场景必须设置取消钩子。注意 `interrupt_callback` 要在打开**之前**挂上：

```c
/* 需 #include <libavutil/time.h> */
static int interrupt_cb(void *opaque)
{
    int64_t *deadline = (int64_t *)opaque;
    return av_gettime_relative() > *deadline;   /* 非 0：请求中断 */
}

AVFormatContext *fmt = avformat_alloc_context();   /* 先分配，才能设回调 */
if (!fmt)
    return AVERROR(ENOMEM);

int64_t deadline = av_gettime_relative() + 5 * AV_TIME_BASE;  /* 5 秒 */
fmt->interrupt_callback.callback = interrupt_cb;
fmt->interrupt_callback.opaque   = &deadline;

int ret = avformat_open_input(&fmt, "rtmp://127.0.0.1:1935/live/stream", NULL, NULL);
if (ret < 0) { /* AVERROR_EXIT 表示超时/取消 */ }
```

这段只演示**打开阶段**的 5 秒超时；进入播放循环后，应把 deadline 改成“最近一次成功读包时间 + 超时”，并在每次成功读到包后刷新，否则 5 秒后所有读操作都会被取消。

> [!TIP]
> 对网络流，轮询等待 `EAGAIN` 时不要写成 `while (av_read_frame(...) == AVERROR(EAGAIN)) ;` 这种空转：它会吃满一个核，还可能让同一个包被反复探测。应结合协议自身的超时、`interrupt_callback` 或外部的 `poll` 循环，把“等待”交给系统。

## `AVPacket` 引用计数与零拷贝纪律

多线程播放器中，解封装线程读出的一个 `AVPacket` 往往高达数十 KB（一个 4K I 帧可达数百 KB），如果每次推入队列都 `memcpy` 整块数据，CPU 缓存与内存带宽会被无谓烧光。FFmpeg 从 2.x 起引入了类似 `std::shared_ptr` 的 **`AVBufferRef` 引用计数机制**：

```svg
<!-- caption: 图 5-2：AVPacket 与 AVBufferRef 引用计数零拷贝生命周期（ref vs move_ref vs unref） -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr8" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr8a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="220" rx="10" fill="var(--svg-bg)"/>

  <!-- Shared Heap Buffer -->
  <rect x="275" y="132" width="210" height="66" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="380" y="156" fill="var(--svg-green)" font-size="12.5" font-weight="bold" text-anchor="middle">AVBuffer（堆上真实压缩数据）</text>
  <text x="380" y="176" fill="var(--svg-ink)" font-size="11" text-anchor="middle">data: [00 00 01 65 …] (18 KB)</text>
  <text x="380" y="191" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">atomic refcount = 2 → 1 → 0 (自动 free)</text>

  <!-- Packet A -->
  <rect x="44" y="28" width="186" height="72" rx="8" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="137" y="51" fill="var(--svg-teal)" font-size="12.5" font-weight="bold" text-anchor="middle">AVPacket *pkt_demux</text>
  <text x="137" y="70" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">data, size, pts, dts</text>
  <text x="137" y="87" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">buf → AVBufferRef #1</text>

  <!-- Packet B -->
  <rect x="530" y="28" width="186" height="72" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="623" y="51" fill="var(--svg-amber)" font-size="12.5" font-weight="bold" text-anchor="middle">AVPacket *pkt_queue</text>
  <text x="623" y="70" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">data, size, pts, dts</text>
  <text x="623" y="87" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">buf → AVBufferRef #2</text>

  <!-- Arrows to buffer -->
  <path d="M 137 100 L 137 165 L 273 165" fill="none" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr8)"/>
  <path d="M 623 100 L 623 165 L 487 165" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" marker-end="url(#arr8a)"/>

  <!-- Action arrow between A and B -->
  <line x1="232" y1="54" x2="528" y2="54" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr8)"/>
  <rect x="266" y="24" width="228" height="24" rx="12" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="380" y="40" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">av_packet_ref(dst, src)：仅 refcount++</text>

  <text x="380" y="74" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">或 av_packet_move_ref(dst, src)：转移所有权，清空 src，零原子操作！</text>
  <text x="380" y="96" fill="var(--svg-rose)" font-size="10.5" text-anchor="middle">严禁 *dst = *src 裸结构体浅拷贝（必导致 Double Free！）</text>
</svg>
```

三条黄金纪律必须刻进肌肉记忆：
1. **`av_packet_ref(dst, src)`**：让 `dst` 共享 `src` 的底层缓冲，原子引用计数 `+1`，**零字节内存拷贝**；适用于需要把同一个包同时广播给解码器和录制线程的场景。
2. **`av_packet_move_ref(dst, src)`**：把 `src` 的字段和缓冲所有权**完整移交**给 `dst`，并把 `src` 重置为干净空状态（`buf = NULL, data = NULL, size = 0`）。这是队列入队/出队（如第 8 章 `PacketQueue`）最快、最安全的做法！
3. **`av_packet_unref(pkt)`**：将引用计数 `-1` 并清空 `pkt` 自身字段；当计数归零时底层 `AVBuffer` 才真正 `av_free`。对已经 `unref` 的空包重复调用 `av_packet_unref` 是安全幂等的（不会 Double Free）。

把引用计数摊到时间轴上，就能看清“谁在什么时候多拿了一份引用、什么时候必须还”：

```svg
<!-- caption: 图 5-3：AVPacket 跨线程引用计数时序——move_ref 入队、send_packet 取引用、逐次 unref 归零 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a53" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a53g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="a53r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- lanes -->
  <text x="100" y="28" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">解封装线程</text>
  <text x="390" y="28" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">PacketQueue</text>
  <text x="680" y="28" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">视频解码线程</text>
  <line x1="100" y1="38" x2="100" y2="282" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
  <line x1="390" y1="38" x2="390" y2="282" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
  <line x1="680" y1="38" x2="680" y2="282" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>

  <!-- read packet -->
  <rect x="10" y="50" width="180" height="42" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="100" y="67" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">av_read_frame(fmt, pkt)</text>
  <text x="100" y="83" fill="var(--svg-ink)" font-size="10.2" text-anchor="middle">AVBuffer ref = 1</text>

  <!-- move to queue -->
  <line x1="100" y1="120" x2="388" y2="120" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a53)"/>
  <text x="245" y="110" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">av_packet_move_ref(q, pkt)</text>
  <text x="245" y="138" fill="var(--svg-muted)" font-size="10.2" text-anchor="middle">src 清空，队列接管；ref 仍 = 1</text>

  <!-- send to decoder -->
  <line x1="390" y1="168" x2="678" y2="168" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a53)"/>
  <text x="535" y="158" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">avcodec_send_packet(dec, pkt)</text>
  <text x="535" y="186" fill="var(--svg-ink)" font-size="10.2" text-anchor="middle">解码器取一份引用：ref 1 → 2</text>

  <!-- queue unref -->
  <rect x="318" y="206" width="144" height="34" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="390" y="227" fill="var(--svg-green)" font-size="10.4" font-weight="bold" text-anchor="middle">unref 队列引用：2 → 1</text>

  <!-- decoder release -->
  <rect x="570" y="246" width="218" height="40" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="679" y="262" fill="var(--svg-rose)" font-size="10.2" font-weight="bold" text-anchor="middle">解码完成 / 下次 send 前 unref</text>
  <text x="679" y="278" fill="var(--svg-ink)" font-size="10.2" text-anchor="middle">ref 1 → 0：AVBuffer 自动释放</text>

  <!-- bottom note -->
  <rect x="24" y="300" width="752" height="46" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="400" y="318" fill="var(--svg-ink)" font-size="10.4" text-anchor="middle">fan-out：先 av_packet_ref 给录像线程（ref +1），再 move_ref 入队；两个消费者各自 unref，最后一个归零</text>
  <text x="400" y="337" fill="var(--svg-rose)" font-size="10.4" font-weight="bold" text-anchor="middle">严禁 *dst = *src 裸结构体浅拷贝：两个线程各 unref 同一个 AVBufferRef，必 Double Free</text>
</svg>
```

时序图里有两个关键交接点：**入队时用 `move_ref`**，队列入队后源包被清空，所有权只存在于队列节点；**`avcodec_send_packet` 内部会再取一份引用**，因此调用方在 `send` 返回后立即 `unref` 是安全的——解码器仍握着它需要的数据。图里的引用计数 `1 → 1 → 2 → 1 → 0` 正好对应“读取—入队—送入解码—队列释放—解码完成释放”五步；任何一步漏 `unref` 都会让计数停在 1，整块压缩数据永久泄漏。

fan-out 到多个消费者时，规则是“**先 `ref`，后各管各的**”：给录像线程 `av_packet_ref(record_pkt, pkt)`，计数变 2；再把原包 `move_ref` 给解码队列；录像与解码各自处理完调用 `unref`。如果 `av_packet_ref` 失败（返回负值），就不要继续 `move_ref`，否则原包的所有权状态无法预测。队列出队后到 `send` 之间也要明确谁负责 `unref`：本系列播放器的约定是“**出队者拥有，送进解码器后立即归还**”，与图 5-3 一致。

## 自定义 `AVIOContext`：从内存或加密流解封装

有时你的视频并不躺在本地硬盘上，而是已经被放进了一块内存数组、ZIP 包、对象存储分段或者自定义 AES 加密流。此时无需落盘临时文件，只需替换 `fmt_ctx->pb` 为自定义 **`AVIOContext`** 即可：

```c
#include <libavformat/avformat.h>
#include <libavformat/avio.h>
#include <libavutil/mem.h>
#include <string.h>

typedef struct {
    const uint8_t *ptr;
    size_t size;
    size_t pos;
} BufferData;

/* read_packet 回调：返回实际读取字节数，到达末尾必须返回 AVERROR_EOF！ */
static int mem_read_packet(void *opaque, uint8_t *buf, int buf_size) {
    BufferData *bd = (BufferData *)opaque;
    size_t remaining = bd->size - bd->pos;
    if (remaining == 0)
        return AVERROR_EOF;
    int to_copy = (remaining < (size_t)buf_size) ? (int)remaining : buf_size;
    memcpy(buf, bd->ptr + bd->pos, (size_t)to_copy);
    bd->pos += (size_t)to_copy;
    return to_copy;
}

/* seek 回调：对于 MP4（需跳至文件尾找 moov）必不可少！ */
static int64_t mem_seek(void *opaque, int64_t offset, int whence) {
    BufferData *bd = (BufferData *)opaque;
    if (whence == AVSEEK_SIZE)
        return (int64_t)bd->size;   /* 返回流总长度，便于容器探测 */

    int64_t new_pos = -1;
    switch (whence & ~AVSEEK_FORCE) {
        case SEEK_SET: new_pos = offset; break;
        case SEEK_CUR: new_pos = (int64_t)bd->pos + offset; break;
        case SEEK_END: new_pos = (int64_t)bd->size + offset; break;
        default: return AVERROR(EINVAL);
    }
    if (new_pos < 0 || (size_t)new_pos > bd->size)
        return AVERROR(EINVAL);
    bd->pos = (size_t)new_pos;
    return new_pos;
}

/* 挂载方法概要：
 * uint8_t *avio_buf = av_malloc(32768);
 * AVIOContext *avio = avio_alloc_context(avio_buf, 32768, 0, &bd, mem_read_packet, NULL, mem_seek);
 * AVFormatContext *fmt_ctx = avformat_alloc_context();
 * fmt_ctx->pb = avio;
 * fmt_ctx->flags |= AVFMT_FLAG_CUSTOM_IO;
 * avformat_open_input(&fmt_ctx, NULL, NULL, NULL);
 * 注意释放顺序：avformat_close_input(&fmt_ctx); 后手动 av_freep(&avio->buffer); avio_context_free(&avio);
 */
```

> [!CAUTION]
> FFmpeg 在内部**可能会悄悄重新分配并替换 `avio->buffer`**（例如探测大头部时）！所以退出清理阶段**绝对不能**去 `av_free` 你当初传进去的旧指针 `avio_buf`，必须释放 **`avio->buffer`**，否则必然引发堆损坏崩溃！另外，在 FFmpeg 7.0 中若开启 `write_flag = 1`，`write_packet` 回调参数类型变为 `const uint8_t *buf`。

### 算例：1.2 MB 内存缓冲的一次完整解封装

假设某个 MP4 已被整体读入内存（1,200,000 字节），`moov` 位于文件尾部约 1,140,000 处，`avio_alloc_context` 使用 32,768 字节缓冲。按调用顺序走一遍，就能理解两个回调各在什么时候被触发、读写位置如何变化：

| 阶段 | 触发调用 | 回调行为 | 位置 / 读次数 |
| --- | --- | --- | --- |
| 1. 打开探测 | `avformat_open_input` | `read_packet` 填满 32 KB，识别 `ftyp`/`mdat` 并判断为 MP4 | `pos = 32768`；读 1 次 |
| 2. 定位 `moov` | mov demuxer 调 `avio_size` / `avio_seek` | `AVSEEK_SIZE` 返回 1,200,000；`SEEK_SET` 到 1,140,000，读入 `moov` 及索引 | 若干次读，`pos > 1,140,000` |
| 3. 补齐流信息 | `avformat_find_stream_info` | 跳回开头预读前若干包，补 SPS/PPS、帧率、音频参数 | `pos` 约 65,536 |
| 4. 顺序读包 | `av_read_frame` 循环 | 缓冲耗尽即重填，每次最多 32 KB；末尾为短读 | 剩余约 1,134,464 B，约需 35 次重填 |
| 5. 输入结束 | 下一次 `av_read_frame` | `read_packet` 发现 `remaining == 0`，返回 `AVERROR_EOF` | 返回 `AVERROR_EOF` |

按 32 KB 缓冲和 1.2 MB 的文件粗算，第 4 步大约要重填 35 次。这个数字只用来建立“缓冲区被反复填满”的直觉，精确重填次数以实际格式与探测策略为准（推导见下方折叠块）。这里要强调三点：

1. **这只是示意**。FFmpeg 的探测策略、索引读取与预读包数随格式、版本和输入内容变化；`read_packet` 的 `buf_size` 也可能小于 32 KB（例如探测阶段只请求几百字节），回调必须按 `buf_size` 截断，并在末尾返回实际字节数，绝不能假设“每次都要填满”。
2. **`moov` 在尾部时最考验 `seek`**：`AVSEEK_SIZE` 要在 `whence` 分派前单独判断，随后 `SEEK_SET`/`SEEK_CUR`/`SEEK_END` 都要按 `BufferData` 的位置正确换算并检查越界；只实现顺序读的话，MP4 往往直接打开失败，或被迫用极慢的“边读边找尾部”策略。
3. **释放时管的是 `avio->buffer` 而不是原始指针**：把 `AVIOContext *avio` 另存一个局部变量，`avformat_close_input(&fmt_ctx)` 之后执行 `av_freep(&avio->buffer); avio_context_free(&avio);`。如果内存源是加密块，可以在 `read_packet` 里边读边解密，但 `seek` 落到某块时必须重新解密；更稳妥的做法是先把所需范围解密到临时缓冲，再交给自定义 `AVIOContext`。

<details>
<summary>数学推导（可选看）：缓冲重填次数、时长与码率口径的手算</summary>

**重填次数为什么是 35 次。** 已知 `find_stream_info` 结束时读位置约在第 65,536 字节，剩余待读字节为

$$
1{,}200{,}000 - 65{,}536 = 1{,}134{,}464
$$

每次缓冲最多装 32,768 字节，因此需要向上取整：

$$
\left\lceil \frac{1{,}134{,}464}{32{,}768} \right\rceil = \left\lceil 34.625 \right\rceil = 35
$$

最后一次只读到剩余字节，属于“短读”，`read_packet` 返回实际字节数而不是 `buf_size`。

**解封装统计里的三类口径。**

- 容器时长：`fmt_ctx->duration` 以 `AV_TIME_BASE`（微秒）计，换算成秒是 $T = \text{duration} / 10^6$；它取所有流覆盖范围的最大值，可能比某一条流更长。
- 流内时间：`pkt->pts`、`pkt->dts` 以该流 `st->time_base` 计，换算成秒是 $t = \text{pts} \times \text{num} / \text{den}$；`AV_NOPTS_VALUE` 要先判空，不能直接参与乘法。
- 流码率：按首尾 PTS 跨度统计时，$R = \frac{8 \times \text{bytes}}{T_{\text{span}} \times 1000}$，单位 kbps；跨度接近 0（直播、只有一包）时必须跳过除法，否则会得到无穷大或 NaN。

**为什么总时长 10.022 s 比视频 10.000 s 长。** 音频共 480,000 个采样，AAC-LC 每帧 1024 采样，有效帧数向上取整：

$$
\left\lceil \frac{480{,}000}{1024} \right\rceil = 469
$$

再加 1 帧编码预热（priming），共 470 帧，覆盖 $470 \times 1024 / 48000 \approx 10.0267\text{ s}$；经 Edit List 裁掉开头预热后落在 10.022 s 左右。所以“容器时长 ÷ 帧数”不能当每帧精确时长，VFR 素材更是如此。

</details>

## 完整可编译实战：`demux_inspect.c`

下面这份完整的 C 程序兼容 FFmpeg 5.x / 6.x / 7.x，打开任意视频文件后打印容器格式、总时长、每条音视频流的编码参数与 `time_base`，然后遍历全部 `AVPacket`，统计各流包数、关键帧数、总字节数、首尾 PTS/DTS 以及平均码率，同时严守零泄漏引用计数纪律：

```c
/* demux_inspect.c - FFmpeg 5.x/6.x/7.x 解封装与数据包统计器 */
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/avutil.h>
#include <libavutil/mathematics.h>

typedef struct {
    int64_t packets;
    int64_t keyframes;
    int64_t bytes;
    int64_t first_pts;
    int64_t last_pts;
    int64_t min_dts;
    int has_pts;
    int bframe_reorders;
    int64_t prev_pts;
} StreamStat;

static void print_err(const char *ctx, int err) {
    char buf[AV_ERROR_MAX_STRING_SIZE];
    av_strerror(err, buf, sizeof(buf));
    fprintf(stderr, "[ERROR] %s: %s\n", ctx, buf);
}

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "用法: %s <媒体文件路径>\n", argv[0]);
        return 1;
    }

    const char *url = argv[1];
    AVFormatContext *fmt_ctx = NULL;
    AVPacket *pkt = NULL;
    StreamStat *stats = NULL;
    int ret = 0;

    /* 1. 打开输入文件并读取容器头部 */
    if ((ret = avformat_open_input(&fmt_ctx, url, NULL, NULL)) < 0) {
        print_err("avformat_open_input", ret);
        return 1;
    }

    /* 2. 预读若干包补全流信息（对 FLV/TS 尤为关键） */
    if ((ret = avformat_find_stream_info(fmt_ctx, NULL)) < 0) {
        print_err("avformat_find_stream_info", ret);
        goto cleanup;
    }

    printf("=== 容器信息 ===\n");
    printf("文件: %s\n", url);
    printf("格式: %s (%s)\n", fmt_ctx->iformat->name, fmt_ctx->iformat->long_name);
    if (fmt_ctx->duration != AV_NOPTS_VALUE) {
        printf("时长: %.3f s  |  总码率: %.1f kbps  |  流数: %u\n",
               (double)fmt_ctx->duration / AV_TIME_BASE,
               fmt_ctx->bit_rate / 1000.0,
               fmt_ctx->nb_streams);
    }

    printf("\n=== 流详情 ===\n");
    for (unsigned int i = 0; i < fmt_ctx->nb_streams; i++) {
        AVStream *st = fmt_ctx->streams[i];
        AVCodecParameters *cp = st->codecpar;
        const char *codec_name = avcodec_get_name(cp->codec_id);
        printf("  Stream #%u [%s] codec=%s, time_base=%d/%d",
               i, av_get_media_type_string(cp->codec_type), codec_name,
               st->time_base.num, st->time_base.den);
        if (cp->codec_type == AVMEDIA_TYPE_VIDEO) {
            printf(", %dx%d, fps=%.3f, extradata=%d B\n",
                   cp->width, cp->height, av_q2d(st->avg_frame_rate),
                   cp->extradata_size);
        } else if (cp->codec_type == AVMEDIA_TYPE_AUDIO) {
            printf(", %d Hz, %d ch, frame_size=%d\n",
                   cp->sample_rate, cp->ch_layout.nb_channels, cp->frame_size);
        } else {
            printf("\n");
        }
    }

    stats = calloc(fmt_ctx->nb_streams, sizeof(StreamStat));
    if (!stats) { ret = AVERROR(ENOMEM); goto cleanup; }
    for (unsigned int i = 0; i < fmt_ctx->nb_streams; i++) {
        stats[i].first_pts = AV_NOPTS_VALUE;
        stats[i].last_pts  = AV_NOPTS_VALUE;
        stats[i].prev_pts  = AV_NOPTS_VALUE;
        stats[i].min_dts   = INT64_MAX;
    }

    pkt = av_packet_alloc();
    if (!pkt) { ret = AVERROR(ENOMEM); goto cleanup; }

    /* 3. 遍历全量 AVPacket（严格遵守每轮 av_packet_unref 纪律） */
    while ((ret = av_read_frame(fmt_ctx, pkt)) >= 0) {
        int idx = pkt->stream_index;
        if (idx >= 0 && (unsigned int)idx < fmt_ctx->nb_streams) {
            StreamStat *s = &stats[idx];
            s->packets++;
            s->bytes += pkt->size;
            if (pkt->flags & AV_PKT_FLAG_KEY)
                s->keyframes++;
            if (pkt->dts != AV_NOPTS_VALUE && pkt->dts < s->min_dts)
                s->min_dts = pkt->dts;
            if (pkt->pts != AV_NOPTS_VALUE) {
                if (!s->has_pts) {
                    s->first_pts = pkt->pts;
                    s->has_pts = 1;
                } else if (pkt->pts < s->prev_pts) {
                    s->bframe_reorders++;   /* 检测到 PTS 回退：存在 B 帧重排！ */
                }
                if (pkt->pts > s->last_pts)
                    s->last_pts = pkt->pts;
                s->prev_pts = pkt->pts;
            }
        }
        av_packet_unref(pkt);   /* 关键：归还 AVBufferRef 引用计数 */
    }
    if (ret != AVERROR_EOF)
        print_err("av_read_frame", ret);
    else
        ret = 0;

    printf("\n=== 数据包统计 ===\n");
    for (unsigned int i = 0; i < fmt_ctx->nb_streams; i++) {
        AVStream *st = fmt_ctx->streams[i];
        StreamStat *s = &stats[i];
        double tb = av_q2d(st->time_base);
        double first_s = (s->first_pts != AV_NOPTS_VALUE) ? s->first_pts * tb : 0.0;
        double last_s  = (s->last_pts  != AV_NOPTS_VALUE) ? s->last_pts  * tb : 0.0;
        double span_s  = (last_s > first_s) ? (last_s - first_s) : 0.0;
        double kbps    = (span_s > 0.0) ? (s->bytes * 8.0 / 1000.0 / span_s) : 0.0;
        printf("  Stream #%u: pkts=%lld, key=%lld, bytes=%lld, avg=%.1f kbps, "
               "PTS=[%.3fs..%.3fs], PTS回退=%d\n",
               i, (long long)s->packets, (long long)s->keyframes,
               (long long)s->bytes, kbps, first_s, last_s, s->bframe_reorders);
    }

cleanup:
    free(stats);
    av_packet_free(&pkt);
    avformat_close_input(&fmt_ctx);
    return ret < 0 ? 1 : 0;
}
```

### 编译配置：`Makefile` 与 `CMakeLists.txt`

```makefile
CC      := gcc
CFLAGS  := -Wall -Wextra -O2 -std=c11 $(shell pkg-config --cflags libavformat libavcodec libavutil)
LDFLAGS := $(shell pkg-config --libs libavformat libavcodec libavutil)

demux_inspect: demux_inspect.c
	$(CC) $(CFLAGS) $< -o $@ $(LDFLAGS)

clean:
	rm -f demux_inspect
```

```cmake
cmake_minimum_required(VERSION 3.16)
project(demux_inspect C)
set(CMAKE_C_STANDARD 11)

find_package(PkgConfig REQUIRED)
pkg_check_modules(FFMPEG REQUIRED IMPORTED_TARGET libavformat libavcodec libavutil)

add_executable(demux_inspect demux_inspect.c)
target_link_libraries(demux_inspect PRIVATE PkgConfig::FFMPEG)
```

> [!NOTE]
> 在 FFmpeg 5.x（`libavutil < 57.28`）上 `cp->ch_layout.nb_channels` 需要 FFmpeg 5.1+ 才存在；若需同时兼容 4.x，可通过 `#if LIBAVUTIL_VERSION_MAJOR >= 57` 条件编译分支回退到 `cp->channels`。

执行 `make && ./demux_inspect main.mp4`（第 2 章生成的 10 秒 720p30 测试视频），预期输出为：

```text
=== 容器信息 ===
文件: main.mp4
格式: mov,mp4,m4a,3gp,3g2,mj2 (QuickTime / MOV)
时长: 10.022 s  |  总码率: 1412.6 kbps  |  流数: 2

=== 流详情 ===
  Stream #0 [video] codec=h264, time_base=1/15360, 1280x720, fps=30.000, extradata=46 B
  Stream #1 [audio] codec=aac, time_base=1/48000, 48000 Hz, 1 ch, frame_size=1024

=== 数据包统计 ===
  Stream #0: pkts=300, key=5, bytes=1596420, avg=1281.4 kbps, PTS=[0.000s..9.967s], PTS回退=101
  Stream #1: pkts=470, key=470, bytes=158310, avg=126.4 kbps, PTS=[-0.021s..10.005s], PTS回退=0
```

注意最后两行输出与前四章理论完全严丝合缝：视频 10 秒 300 帧、GOP=60 所以恰好 5 个关键帧、因开启 B 帧出现了 101 次 PTS 回退、`extradata = 46 B` 正是 H.264 MP4 的 `avcC`（SPS+PPS 参数集）；音频 470 包中 `PTS` 从 **`-0.021s`**（正是 `-1024/48000` 的 AAC Priming Samples！）起步，且每一帧 AAC 都能独立解码，因此全部 470 包都标记为关键包。

## 面试高频与速查

**Q：解封装时为什么推荐 `av_packet_move_ref`，而不是 `*dst = *src`？**
A：`AVPacket` 里的 `buf` 指向带原子引用计数的 `AVBufferRef`。裸结构体赋值只是浅拷贝指针，两个包各自 `unref` 时会对同一块缓冲减两次引用，直接 Double Free；`move_ref` 转移所有权并把源包置空，零拷贝且不会重复释放。一对多分发时才先用 `ref` 给副本加一次引用。

**Q：`av_read_frame` 返回 `AVERROR(EAGAIN)` 和 `AVERROR_EOF` 有什么区别？**
A：`EAGAIN` 是“现在没数据，稍后再试”，常见于非阻塞、RTSP/RTMP 或自定义 IO；`AVERROR_EOF` 是“输入端永久结束”。两者都不是错误。`AVERROR_EXIT` 表示被 `interrupt_callback` 叫停，应按取消/超时处理，不能当 EOF 去 flush 解码器；只有 `EOF` 才进入排空流程。

**Q：怎么取消一个卡在 `avformat_open_input` 或 `av_read_frame` 上的网络请求？**
A：先 `avformat_alloc_context()`，在 `avformat_open_input` **之前**设置 `fmt_ctx->interrupt_callback.callback` 与 `opaque`，回调返回非 0 即中断。读包阶段要把 deadline 做成“最近一次成功读包时间 + 超时”，每次成功读到包就刷新；只在打开前设一次，播放几秒后就会把正常读取也取消掉。

**Q：`fmt_ctx->duration` 和 `pkt->pts` 能直接相加比较吗？**
A：不能。`duration`、`start_time` 的单位是 `AV_TIME_BASE`（微秒）；`pkt->pts/dts` 与 `st->duration` 的单位是 `st->time_base`。比较前统一用 `av_rescale_q` 或分别换算成秒；还要先处理 `AV_NOPTS_VALUE`，它参与算术会溢出。

**Q：为什么自定义 `AVIOContext` 一定要实现 `seek` 和 `AVSEEK_SIZE`？**
A：MP4/MOV 常把 `moov` 放在文件尾部，解封装器需要跳到末尾读索引并校验边界；`AVSEEK_SIZE` 返回总长度，`SEEK_SET/CUR/END` 负责换算位置。只实现顺序读，常见结果是打开失败、起播极慢或无法 seek。清理时还要释放 `avio->buffer`，因为 FFmpeg 可能内部重新分配过它。

**Q：什么时候继续用 `ffmpeg` 命令行，什么时候必须上 C API？**
A：一次性转码、批量脚本、运维排查优先命令行，开发快、参数透明；需要内存零拷贝、自定义鉴权/解密 IO、毫秒级取消、精细进度回调、多路复用或嵌入客户端时，才值得承担 C API 的复杂度。用 `system("ffmpeg ...")` 拼参数还有命令注入与路径转义风险。

**Q：旧教程在 5.x/6.x/7.x 下编译失败，最常见的迁移点有哪些？**
A：`av_register_all`/`avcodec_register_all` 已删；`st->codec` 换成 `st->codecpar`，解码上下文要自行 `avcodec_alloc_context3`；`av_init_packet` 换成 `av_packet_alloc`；解码 API 换成 `send_packet/receive_frame`；声道字段换成 `AVChannelLayout`（5.1+，7.0 移除旧字段）；编码器指针改为 `const AVCodec *`。

**Q：线上 OOM 或偶发段错误，怎么快速定位是引用计数问题？**
A：先看是否在 `continue/break/goto` 前漏了 `av_packet_unref`；再看是否裸赋值了 `AVPacket`；用 ASan 或 Valgrind 跑一遍最短复现，泄漏会指出分配栈，Double Free 会指出第二次释放的调用点；同时监控进程 RSS 是否随包数线性上涨。修完后把“每轮无条件 unref、所有权只用 ref/move_ref 转移”写进代码评审清单。

**Q：`probesize` 和 `max_analyze_duration` 怎么调？**
A：它们是“起播速度 vs 探测准确度”的旋钮。默认值更准；低延迟直播可逐步调小，但可能漏掉 SPS/PPS、误判格式或算错帧率。正确顺序是先用默认值确认功能正确，再按场景做 A/B 压测，同时准备“探测失败后重开/等待更多数据”的兜底。

**一句话记住：**

- 谁 `alloc` 谁 `free`，每读一包必 `unref`，跨线程转移所有权只认 `move_ref`。
- `EAGAIN` 是“还没好”，`EOF` 是“永远没有了”，`EXIT` 是“被叫停了”。
- `duration` 看微秒，`pts` 看流自己的 `time_base`。
- 网络 I/O 没有取消钩子，就等于没有超时。
- 自定义 IO 三件套：`read`、`seek`、`AVSEEK_SIZE`；释放认 `avio->buffer`。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 长跑程序**内存每秒上涨几十 MB 直到 OOM** | `av_read_frame` 循环中忘记调用 `av_packet_unref(pkt)` | 确保 `continue`/`break` 提前跳出前也必然执行 `av_packet_unref(pkt)` |
| 多线程消费 `AVPacket` 报 **Double Free 或随机段错误** | 用 `*dst = *src` 裸赋值浅拷贝 `AVPacket`，两线程分别 `unref` 释放同一 `AVBufferRef` | 一律改用 `av_packet_ref()` 或 `av_packet_move_ref()` |
| `avformat_open_input` 报错却继续调用 `avformat_close_input` | 打开失败时 FFmpeg 已自动释放上下文，通常仅置空，但自定义 `pb` 的情况下释放顺序极易出错 | 统一使用 `goto cleanup` 并在 `avformat_close_input` 内部判空（它自身对 `NULL` 安全） |
| 打开无扩展名内存 MP4 失败，报 `Invalid data` | 自定义 `AVIOContext` 未实现 `seek` 回调（无法跳到末尾找 `moov`），或 `read_packet` 返回 `0` 而非 `AVERROR_EOF` | 实现完整 `SEEK_SET/CUR/END/AVSEEK_SIZE` 并确保 EOF 返回 `AVERROR_EOF` |
| 网络源偶发无数据时 CPU 占满，或把卡顿当流结束 | 把 `AVERROR(EAGAIN)` 当 EOF，或用空 `while` 忙等重试 | 分型处理返回码；用协议超时、`interrupt_callback` 或外部 `poll` 等待，不要空转 |
| 取消播放/超时后线程仍卡在打开或读包十几秒 | 没有设置 `interrupt_callback`，I/O 阻塞期间无法被叫停 | 先 `avformat_alloc_context()`，设置回调后再 `avformat_open_input`；`AVERROR_EXIT` 按取消处理 |
| 编译旧教程报 `error: 'AVStream' has no member named 'codec'` | FFmpeg 5.0+ 已彻底移除 `AVStream::codec` | 改用 `st->codecpar` 获取参数，独立 `avcodec_alloc_context3` 创建解码上下文 |

### 排错命令与定位步骤

以下命令在 Linux / WSL / MSYS2 下执行；Windows 原生环境可把 `./demux_inspect` 换成 `demux_inspect.exe`，`ffprobe`/`ffmpeg` 命令不变。

1. **泄漏与越界先上 sanitizer**：用 `-g -O1 -fsanitize=address,undefined` 重编译，再跑一遍能复现问题的最短输入。ASan 会在退出时列出泄漏分配栈，UBSan 会指出溢出位置。
   ```bash
   gcc -g -O1 -fsanitize=address,undefined -std=c11 demux_inspect.c \
       $(pkg-config --cflags --libs libavformat libavcodec libavutil) -o demux_inspect_asan
   ASAN_OPTIONS=detect_leaks=1 ./demux_inspect_asan main.mp4
   ```
2. **用 `ffprobe` 建立“标准答案”**：先拿到容器与各流的真实 `format_name`、`time_base`、`start_time`、`duration`、包数，再和程序输出逐项对账。
   ```bash
   ffprobe -v error -show_entries format=format_name,duration,start_time,bit_rate \
     -show_entries stream=index,codec_name,codec_type,time_base,start_time,duration,nb_frames \
     -of default=nw=1 main.mp4
   ffprobe -v error -select_streams v:0 -count_packets \
     -show_entries stream=nb_read_packets -of default=nw=1 main.mp4
   ```
3. **查包级异常与关键帧位置**：首尾 PTS、关键帧间隔、时间戳回退都能直接从 packet 列表看出来；如果程序统计和 `ffprobe` 不一致，先确认是不是把 `AV_NOPTS_VALUE` 算进了首尾。
   ```bash
   ffprobe -v error -select_streams v:0 -show_entries packet=pts_time,dts_time,flags,size \
     -of csv=p=0 main.mp4 | head -20
   ffprobe -v error -select_streams v:0 -show_entries packet=flags -of csv=p=0 main.mp4 \
     | grep -c 'K'
   ```
4. **查“卡住/取消失效”与内存上涨**：看进程是否阻塞在 `read/poll/recv`，看 RSS 是否随包数线性增长，看取消后是否返回 `AVERROR_EXIT`。网络问题用 `strace` 与 `ss` 交叉验证；线上环境至少记录“最近成功读包时间 + 重连次数 + 当前 RSS”。
   ```bash
   timeout 10s strace -f -tt -e trace=network,read,poll -o demux.strace ./demux_inspect input.flv
   /usr/bin/time -v ./demux_inspect main.mp4 2>&1 | grep -E "Maximum resident|Elapsed"
   valgrind --leak-check=full --show-leak-kinds=all ./demux_inspect main.mp4
   ```
5. **查“起播慢/格式误判”**：`ffmpeg -v debug -i input` 会打印探测与读包过程；对比调小 `probesize`/`max_analyze_duration` 前后的输出差异，确认是探测不足还是网络本身慢。

### 工程实践建议

- **清理统一走 `cleanup:` 或 C++ RAII**：`open`、`find_stream_info` 任一步失败都跳到同一个出口，`av_packet_free`、`avformat_close_input` 对 `NULL` 安全，不必写多套分支。
- **错误信息用 `av_strerror` 落日志**：`av_err2str` 是 GCC 复合字面量宏，C++ 下会编译失败；日志里同时带返回码与可读串，便于检索。
- **超时是“活动截止时间”而非固定总时长**：打开阶段给 5 秒；读包阶段用“最近一次成功读包 + 超时”并在每次成功后刷新。重连做指数退避与最大次数，不要原地无限重试。
- **边界与配额**：先校验 `pkt->stream_index < nb_streams`；服务端要限制单包大小、队列长度和总码率，防止恶意/损坏输入把内存打满。
- **把 ASan 和 `ffprobe` 对账纳入 CI**：每个样本跑一遍无泄漏检查与包数/关键帧数断言，比上线后看 OOM 便宜得多。

## 实战小任务：给 `demux_inspect` 加“时长对账 + 泄漏体检”

**目标（15～30 分钟）**：用一份自己生成的 5 秒 H.264+AAC MP4，扩展 `demux_inspect.c` 打印流级 `start_time/duration` 与“容器时长 − 视频 PTS 跨度”，用 `ffprobe` 对账，并在 ASan 下确认零泄漏。做完你能独立回答“为什么容器时长和视频时长对不上”。

**步骤 1：生成可复现素材（固定 GOP，避免场景切换插帧）**

```bash
ffmpeg -y -f lavfi -i testsrc2=size=640x360:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 5 \
  -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -g 60 -keyint_min 60 -sc_threshold 0 -bf 2 \
  -c:a aac -b:a 96k -movflags +faststart sample.mp4
```

**步骤 2：在流详情里补充流级时间字段**

在打印 `Stream #%u ...` 的循环里加一行（保留原有字段）：

```c
/* 插在流详情循环内：流时间基下的 start_time / duration，以及平均帧率 */
printf("    start_time=%lld, stream_duration=%lld, tb=%d/%d, avg_fps=%.3f\n",
       (long long)st->start_time, (long long)st->duration,
       st->time_base.num, st->time_base.den, av_q2d(st->avg_frame_rate));
```

**步骤 3：在统计循环里做“容器 vs 视频”对账**

```c
/* 插在打印 Stream #%u 统计之后（容器时长以微秒计） */
double container_s = fmt_ctx->duration != AV_NOPTS_VALUE
                   ? fmt_ctx->duration / (double)AV_TIME_BASE : 0.0;
for (unsigned int i = 0; i < fmt_ctx->nb_streams; i++) {
    StreamStat *s = &stats[i];
    double tb = av_q2d(fmt_ctx->streams[i]->time_base);
    double span = (s->has_pts && s->last_pts != AV_NOPTS_VALUE)
                ? (s->last_pts - s->first_pts) * tb : 0.0;
    printf("  [对账] Stream #%u: pts_span=%.3fs, container=%.3fs, diff=%+.1f ms\n",
           i, span, container_s, (container_s - span) * 1000.0);
}
```

**步骤 4：编译、运行、对账**

```bash
gcc -g -O1 -fsanitize=address -std=c11 demux_inspect.c \
  $(pkg-config --cflags --libs libavformat libavcodec libavutil) -o demux_inspect_asan
ASAN_OPTIONS=detect_leaks=1 ./demux_inspect_asan sample.mp4
ffprobe -v error -show_entries format=duration:stream=index,codec_type,time_base,start_time,duration \
  -of default=nw=1 sample.mp4
ffprobe -v error -select_streams v:0 -count_packets -show_entries stream=nb_read_packets \
  -of default=nw=1 sample.mp4
```

**预期输出（示意，毫秒数随 FFmpeg 版本略有差异，以实测为准）**

```text
=== 数据包统计 ===
  Stream #0: pkts=150, key=3, ..., PTS=[0.000s..4.967s], PTS回退=...
  Stream #1: pkts≈236, ..., PTS=[-0.021s..约 5.0s], PTS回退=0
  [对账] Stream #0: pts_span=4.967s, container≈5.02s, diff≈+50 ms
  [对账] Stream #1: pts_span≈5.0s, container≈5.02s, diff≈0 ms
```

音频包数与末包 PTS 会随编码器的 priming/padding 略有差异；验收看的是“容器时长取各流覆盖的最大值、音频起点为负、视频 PTS 跨度约 4.967 s”这三条关系，而不是死背某个毫秒数。

**验收标准**

- ASan 输出没有 `LeakSanitizer` 报告、没有 heap-use-after-free；程序正常退出码为 0。
- 视频包数 = 150，关键帧数 = 3（IDR 在 0/60/120 帧），与 `ffprobe -count_packets` 一致。
- 容器时长略大于视频 PTS 跨度（差异约为 1～2 帧量级），且音频 PTS 起点为负（AAC priming），能口头解释这两个现象。
- 能说出 `fmt_ctx->duration` 与 `st->duration` 的单位差异，以及为什么不能拿容器时长除以帧数算单帧时长。

**可选扩展**：把 `sample.mp4` 整体读入内存，用自定义 `AVIOContext` 重跑同一程序，确认包数一致、ASan 不报 `avio->buffer` 释放错误；再对比带/不带 `-movflags +faststart` 时 `moov` 盒的位置，用 `python -c` 查找 `b"moov"` 的文件偏移，解释为什么尾部 `moov` 更依赖 `seek`。

## 本章小结

- **选库与版本**：`libavformat` 只负责容器与 I/O，编解码归 `libavcodec`，转换归 `libswscale`/`libswresample`；新代码统一用 `codecpar`、`const AVCodec*`、`AVChannelLayout` 和 `send/receive` 体系。
- **所有权纪律**：`AVFormatContext → AVStream → AVCodecParameters` 只是只读描述，解码上下文要自己建；`AVPacket` 的数据在 `AVBufferRef` 里，跨线程只用 `ref`/`move_ref` 传递，每轮读完无条件 `unref`。
- **返回码纪律**：`0` 成功、`EAGAIN` 稍后重试、`AVERROR_EOF` 输入结束、`AVERROR_EXIT` 被取消；只有 EOF 才排空解码器，取消和 I/O 错误按重连或退出处理。
- **工程化要点**：网络打开/读包都要有可刷新的超时回调；自定义 IO 实现 `read` + `seek` + `AVSEEK_SIZE`，退出释放 `avio->buffer`；探测参数先保正确再收紧。
- **排错入口**：泄漏/越界先跑 ASan/Valgrind，统计对不上先跑 `ffprobe`，卡住先看 `strace`/日志里的最近成功读包时间与 RSS。
- **面试落点**：能解释零拷贝、返回码、时间基、取消与 CLI/C API 取舍，基本就覆盖了解封装岗位的核心追问。

**下一章预告**：下一章我们把本章读出的 `AVPacket` 送进 **`libavcodec`**，亲手处理 `EAGAIN`/EOF 状态机、B 帧 Flush 丢帧、`linesize` 对齐填充、`libswscale` 转换与 `libswresample` + `AVAudioFifo` 重采样实战。

## 动手练习与思考题

**练习 1（内存泄漏追踪）**：下面这段解封装代码在运行 10 分钟后触发了 OOM，请找出**两处**内存问题并给出修复：

```c
AVPacket *pkt = av_packet_alloc();
while (av_read_frame(fmt_ctx, pkt) >= 0) {
    if (pkt->stream_index != video_idx)
        continue;                 /* 处 A */
    process_packet(pkt);
    av_packet_unref(pkt);
}
/* 退出函数，未释放 pkt */        /* 处 B */
```

<details>
<summary>参考答案与解题思路</summary>

1. **处 A（严重高频泄漏）**：当遇到非视频流（如音频包、字幕包）执行 `continue` 时，直接跳过了循环末尾的 `av_packet_unref(pkt)`。下一轮 `av_read_frame` 会直接覆盖 `pkt` 里的指针，导致刚才那包音频/字幕的 `AVBufferRef` 永久泄漏！修复：在 `continue;` 之前也调用 `av_packet_unref(pkt);`，或把处理逻辑包进 `if (pkt->stream_index == video_idx) { ... }` 分支，确保 `av_packet_unref(pkt);` 位于循环末尾无条件执行。
2. **处 B（结构体泄漏）**：循环结束后未调用 `av_packet_free(&pkt);`，泄漏了一个 `AVPacket` 对象本身（虽仅数十字节，但在频繁开关视频的服务端也会积少成多）。

</details>

**练习 2（`av_packet_ref` vs `av_packet_move_ref` 性能与语义）**：在一个“单解封装线程 → 音频/视频双线程队列”的播放器中，入队操作应该用 `av_packet_ref` 还是 `av_packet_move_ref`？如果还想把同一个视频包同时送往“解码线程”和“本地录像线程”，又该如何选择？

<details>
<summary>参考答案与解题思路</summary>

- **一对一转移到单队列**：优先使用 **`av_packet_move_ref(dst, src)`**。它直接把结构体指针与所有权“搬”到队列节点并将 `src` 清空，连一次原子增减（atomic fetch_add/sub）和一次 `AVBufferRef` 包装结构体分配都不需要，性能最优。
- **一对多分发给多个消费者**：必须先对第一个副本调用 **`av_packet_ref(record_pkt, src)`**（使引用计数变为 2），然后再对解码队列调用 `av_packet_move_ref(decode_pkt, src)`（或两次 `ref` 后 `unref(src)`）。这样两线程共享同一块压缩数据内存，零拷贝且互不干扰，谁后处理完谁触发最终释放。

</details>

**练习 3（为什么不能用 `fmt_ctx->duration` 除以帧数估算精确帧时长？）**：上述 `demux_inspect.c` 输出中 `fmt_ctx->duration = 10.022 s`，视频流 300 帧且 30 fps（`10.000 s`）。为什么总时长多了 `22 ms`？

<details>
<summary>参考答案与解题思路</summary>

`fmt_ctx->duration` 取的是容器内**所有流的最大覆盖时长**。查看音频流输出：10 秒音频（`480,000` 采样）按 AAC-LC 每帧 `1024` 采样向上取整，需编码 $\lceil 480000 / 1024 \rceil = 469$ 帧有效帧 + 1 帧 priming 预热帧 = 470 帧（覆盖时间 $470 \times 1024 / 48000 = 10.0267\text{ s}$，扣去尾部截断或起始偏移后约 `10.022 s`），略微长于视频的 `10.000 s`！此外对于 VFR（可变帧率）屏幕录像，每帧间隔本就不相等，绝不能用总时长 ÷ 总帧数计算单帧 PTS。

</details>

**练习 4（自定义 `AVIOContext` 与 `AVFMT_FLAG_CUSTOM_IO`）**：为什么挂载自定义 `AVIOContext` 读取 MP4 文件时，若忘记实现 `AVSEEK_SIZE` 分支，部分 MP4 仍然能播但大文件或某些容器会打开极慢甚至失败？

<details>
<summary>参考答案与解题思路</summary>

当解封装器（尤其是 MP4/MOV 与 MKV）遇到 `moov` 位于文件末尾的情况时，需要调用 `avio_size()` 探测总字节数以便定位末尾并校验偏移边界。如果 `seek` 回调对 `AVSEEK_SIZE` 返回错误（如 `-1`），FFmpeg 无法得知流总长度，就只能把该源当成“不可随机跳动的管道流”或反复试探 `SEEK_END`，导致无法解析尾部 `moov` 或丧失 Seek 索引能力。因此自定义可随机访问源时，`AVSEEK_SIZE`、`SEEK_SET`、`SEEK_CUR`、`SEEK_END` 缺一不可。

</details>
