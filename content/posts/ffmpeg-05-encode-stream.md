---
category: 编程开发实战
date: 2026-10-31
draft: false
series: ffmpeg
series_order: 5
series_title: FFmpeg 音视频开发
tags: [FFmpeg, 音视频]
title: FFmpeg 05 · API 实战：编码与推流
---

## 本篇你要学会

- 打开 H.264 编码器并配置像素格式、码率、GOP、preset 等关键参数。
- 串起"造帧 → 编码 → 封装写 MP4"的完整循环，理解 av_interleaved_write_frame 的交错职责。
- 把同一条流水线改造成 RTMP 推流，掌握命令行推流与降延迟的常用手段。

## 编码器参数速览

解码是"包进帧出"，编码恰好反过来：AVFrame（原始 YUV）进，AVPacket（压缩数据）出。上一章解码程序里，参数全部来自文件；编码器的参数则完全由你决定，每一项都直接影响画质与体积：

```c
const AVCodec *enc = avcodec_find_encoder_by_name("libx264"); // 按名指定，结果确定
AVCodecContext *ec = avcodec_alloc_context3(enc);

ec->width  = 640;  ec->height = 360;          // 分辨率
ec->pix_fmt = AV_PIX_FMT_YUV420P;             // 输入像素格式：兼容性最好
ec->time_base = (AVRational){1, 25};           // 一帧 1/25 秒
ec->framerate  = (AVRational){25, 1};
ec->bit_rate = 400000;                         // 目标码率 400 kbps（ABR）
ec->gop_size = 50;                             // 每 50 帧一个 I 帧（合 2 秒）
ec->max_b_frames = 2;                          // 最多两个连续 B 帧
/* 想改用 CRF 质量模式：ec->bit_rate = 0; 并设 x264 私有选项 crf */
av_opt_set(ec->priv_data, "preset", "veryfast", AV_OPT_SEARCH_CHILDREN);
avcodec_open2(ec, enc, NULL);                  // 打开后参数即固定

// 编码输入帧：格式与宽高必须和编码器上下文完全一致
AVFrame *f = av_frame_alloc();
f->format = ec->pix_fmt; f->width = ec->width; f->height = ec->height;
av_frame_get_buffer(f, 0);                     // 为像素数据分配缓冲
```

参数选择速记：pix_fmt 用 yuv420p 保兼容；bit_rate 决定体积；gop_size 越大压缩率越高，但 seek 粒度变粗、直播延迟变大；preset 是"用 CPU 换画质"的旋钮，从 ultrafast 到 placebo 越慢越精。CRF 模式的设置方式也一并写在注释里。

### 造一帧测试画面

真实项目里，编码帧通常由 `sws_scale` 从某个 RGB 来源转换而来；演示用生成图案就够了：

```c
// 画一个向右下移动的灰度斜纹（Y 分量），色度给个渐变
static void fill_frame(AVFrame *f, int idx)
{
    for (int y = 0; y < f->height; y++)
        for (int x = 0; x < f->width; x++)
            f->data[0][y * f->linesize[0] + x] = (uint8_t)(x + y + idx);
    for (int y = 0; y < f->height / 2; y++)
        for (int x = 0; x < f->width / 2; x++) {
            f->data[1][y * f->linesize[1] + x] = (uint8_t)(128 + idx);      // U
            f->data[2][y * f->linesize[2] + x] = (uint8_t)(64 + idx * 2);   // V
        }
}
```

注意 yuv420p 的 U、V 平面宽高都是 Y 的一半，所以循环上界要除以二。

### 编码循环骨架

```c
for (int i = 0; i < 250; i++) {              // 250 帧 = 10 秒
    av_frame_make_writable(f);                // 编码器可能还持着上一帧的引用
    fill_frame(f, i);
    f->pts = i;                              // 时间戳按 time_base 单位线性递增

    avcodec_send_frame(ec, f);               // 送一帧
    while (avcodec_receive_packet(ec, pkt) >= 0)
        mux_write(oc, st, ec, pkt);          // 收包即写容器，见下一节
}
avcodec_send_frame(ec, NULL);                 // flush：编码缓存的帧全部吐出
while (avcodec_receive_packet(ec, pkt) >= 0)
    mux_write(oc, st, ec, pkt);
```

与解码不同，编码器会主动攒帧：开头几轮收不到包是正常的（缓冲与 B 帧排序），flush 时它们才会全部吐出。pts 必须严格递增且单位正确——错单位是"倍速播放"的头号成因。

## 封装输出到 MP4

输出的套路固定为五步：建上下文、建流、拷参数、写头、写包，最后写尾收场：

```c
AVFormatContext *oc = NULL;
avformat_alloc_output_context2(&oc, NULL, NULL, "out.mp4"); // 按扩展名猜格式
AVStream *st = avformat_new_stream(oc, NULL);               // 容器里的新流
avcodec_parameters_from_context(st->codecpar, ec);          // 参数拷进流
if (!(oc->oformat->flags & AVFMT_NOFILE))
    avio_open(&oc->pb, "out.mp4", AVIO_FLAG_WRITE);         // 自己打开输出目标
avformat_write_header(oc, NULL);                            // 写文件头

/* mux_write：每个收到的包写盘前的三件事 */
static void mux_write(AVFormatContext *oc, AVStream *st,
                      AVCodecContext *ec, AVPacket *pkt)
{
    av_packet_rescale_ts(pkt, ec->time_base, st->time_base); // 刻度换算
    pkt->stream_index = st->index;
    av_interleaved_write_frame(oc, pkt);   // 所有权移交，内部已 unref，勿重复释放
}

/* 循环结束后收尾，moov 在此刻才写完整 */
av_write_trailer(oc, NULL);
```

### interleaving 在干什么

一个输出文件通常有音频与视频两路包，它们到达的顺序不保证按时间轴交错。`av_interleaved_write_frame` 内部为每条流维护队列，把包按 DTS 排好再写，保证播放器流式读取时"边读边有得播"。它的表亲 `av_write_frame` 直写不缓冲，多流时容易写出时间轴抖动的文件。一句话：永远用 interleaved 版本，并且在调用之后不要手动 unref——所有权已经移交，二次释放会直接崩溃。

## 推流实战

### 先用命令行跑通

```bash
# 把本地文件按原速推给 RTMP 服务器（-re 是关键，否则一秒读完狂推）
ffmpeg -re -i input.mp4 -c:v libx264 -preset veryfast -tune zerolatency \
  -g 50 -c:a aac -f flv rtmp://localhost/live/streamkey
# 拉流端低延迟播放
ffplay -fflags nobuffer -flags low_delay rtmp://localhost/live/streamkey
```

rtmp 地址背后走的是 FLV 封装，生态基本只认 H.264 加 AAC——第 1 章瓶子与酒的约束在直播协议上再次显灵。本地可以用 nginx-rtmp 或 SRS 起一个服务器练手。

### API 侧只改三处

1. 全局初始化网络：调用 `avformat_network_init()`；
2. 输出上下文换成流地址，格式建议显式给 `flv`：`avformat_alloc_output_context2(&oc, NULL, "flv", "rtmp://…")`；
3. `avio_open` 的目标参数换成同一个 rtmp 地址——avio 层会自动按网络协议处理。

其余代码一行不改，这正是封装器抽象的好处。要注意推流是实时消费：上行带宽跟不上编码码率时，`av_interleaved_write_frame` 会阻塞，外在表现是延迟越推越大。

### 延迟从哪来、怎么压

延迟的三个大头全在编码参数里：B 帧要攒前后参考帧才能输出、GOP 太长导致画面落后 I 帧就出不来、播放器默认缓冲几秒。三板斧：`max_b_frames` 设 0 或 `tune` 用 zerolatency、GOP 缩到 1 到 2 秒、拉流端关缓冲。再往下抠就是换协议（SRT、WebRTC）的领域，超出 RTMP 的能力范围了。

## 常见的坑

- 症状：`avcodec_find_encoder` 返回 NULL。原因：这份构建没编 libx264；各发行版裁剪不同，先看 `-encoders`。
- 症状：导出的 MP4 呈倍速播放。原因：pts 单位与 time_base 不匹配，或忘了 rescale_ts。
- 症状：write_header 崩溃或文件为空。原因：忘了 `avio_open`，或编码器未 open 就拷参数。
- 症状：程序被强杀后 MP4 打不开。原因：moov 在 `av_write_trailer` 才写，录像类程序要么做恢复，要么改用 TS。
- 症状：`av_interleaved_write_frame` 后再手动 unref 崩溃。原因：所有权已移交，二次释放。
- 症状：推流画面越推越卡。原因：上行带宽不足或链路太远，先降码率验证再谈优化。

## 小结

- 编码参数四件套：像素格式保兼容、码率保体积、GOP 保 seek、preset 保速度。
- 编码是攒帧的流水线：早期收不到包属正常，flush 收尾不可省。
- 封装记住五步曲；写包永远用 interleaved 版本并让出所有权。
- RTMP 推流只是把"写文件"换成"写网络"，降延迟先动 B 帧、GOP 与播放缓冲。

## 动手练习

- 把 preset 从 ultrafast 逐步换到 medium，对比同码率下的画质与编码耗时。提示：抽同一帧放大对比最容易看出差距。
- 把 gop_size 从 50 改到 300，观察文件大小变化。提示：I 帧是码率的大头，间隔翻倍压缩率随之上升。
- 本地起一个 RTMP 服务器，把示例程序从写 MP4 改成推流。提示：只动封装器初始化那三处。

视频方向的流水线已完整，下一章补上音频这一半：重采样、AAC 输出，以及让声画真正对齐的同步策略。
