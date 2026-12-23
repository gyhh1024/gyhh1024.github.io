---
category: 编程开发实战
date: 2026-10-30
draft: false
series: ffmpeg
series_order: 4
series_title: FFmpeg 音视频开发
tags: [FFmpeg, 音视频]
title: FFmpeg 04 · API 实战：解码并播放视频
---

## 本篇你要学会

- 画出 libavformat、libavcodec、libswscale 与 AVPacket、AVFrame 的职责分工与数据流向。
- 写出完整的 C 程序：打开文件、定位视频流、解码循环、YUV 转 RGB，并把结果保存成图片。
- 用 PPM 文件"看见"解码结果，并知道接入 SDL2 显示只差三步。
- 建立 AVPacket 与 AVFrame 的引用计数纪律，内存不泄漏、不悬挂。

## 四个主角

FFmpeg 把功能拆成了几个库：libavformat 管封装与解封装，libavcodec 管编解码，libswscale 管图像缩放与颜色空间转换，libavutil 提供内存、日志等公共设施。上一章的转码流水线，落到对象上是这幅图：

```text
AVFormatContext（demux 解封装）
   │ av_read_frame() 产出
   ▼
 AVPacket（压缩数据 + 所属流的下标）
   │ avcodec_send_packet() 喂给解码器
   ▼
AVCodecContext（decoder）
   │ avcodec_receive_frame() 产出
   ▼
 AVFrame（解码后的原始帧，视频即 YUV 各平面）
   │ sws_scale()：YUV → RGB24
   ▼
 像素数据 → 写成 PPM 文件 / 交给 SDL2 渲染
```

两个核心结构必须分清：AVPacket 装"压缩后"的数据，AVFrame 装"解码后"的原始数据。它们都是引用计数（Reference Counting）对象：缓冲区可以被多方共享，谁用完谁调用对应的 unref 归还，最后一个持有者释放时内存才真正回收。这不是可选的礼貌，而是写 FFmpeg 程序的第一条纪律。

## 逐步构建解码程序

### 第一步：打开文件，找到视频流

`avformat_open_input` 只读文件头，此时流的宽高、编码参数还没读全，必须再调 `avformat_find_stream_info` 探测。找视频流不必手写循环遍历，`av_find_best_stream` 一步到位。老教程开头必写的 `av_register_all` 从 FFmpeg 4.0 起已经移除，不必再调。解码器的初始化是标准三连：用流的参数创建上下文、把 `AVCodecParameters` 拷进去、`avcodec_open2` 打开。

### 第二步：send/receive 解码循环

现代解码接口是"喂包收帧"的流水线：`avcodec_send_packet` 送进一个压缩包，`avcodec_receive_frame` 尝试取出解码帧。因为存在缓冲与 B 帧重排，送一个包不一定立刻出一帧，反过来看，循环必然是"send 一次、receive 取到空为止"。全部包读完后，再送一个 NULL 包触发 flush，滞留在解码器里的帧才会吐干净——少这一步，片尾会丢帧。

### 完整代码

下面的程序把前 10 帧解码并保存为 PPM 图片，适用于 FFmpeg 4.0 及以上版本：

```c
#include <stdio.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libswscale/swscale.h>
#include <libavutil/imgutils.h>

static int g_count = 0;                            // 已保存帧数

static void save_rgb(const uint8_t *buf, int size, int w, int h)
{
    char name[64];
    snprintf(name, sizeof(name), "frame%03d.ppm", g_count++);
    FILE *f = fopen(name, "wb");
    if (!f) return;
    fprintf(f, "P6\n%d %d\n255\n", w, h);          // PPM 文本头
    fwrite(buf, 1, size, f);
    fclose(f);
}

int main(int argc, char **argv)
{
    if (argc < 2) { printf("用法: %s 输入文件\n", argv[0]); return 1; }

    /* 1. 打开输入并探测流信息 */
    AVFormatContext *ic = NULL;
    if (avformat_open_input(&ic, argv[1], NULL, NULL) < 0) return 1;
    if (avformat_find_stream_info(ic, NULL) < 0) return 1;

    /* 2. 定位视频流，按流参数配置解码器 */
    int vi = av_find_best_stream(ic, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0);
    if (vi < 0) return 1;
    const AVCodec *dec = avcodec_find_decoder(ic->streams[vi]->codecpar->codec_id);
    if (!dec) return 1;
    AVCodecContext *dc = avcodec_alloc_context3(dec);
    avcodec_parameters_to_context(dc, ic->streams[vi]->codecpar);
    if (avcodec_open2(dc, dec, NULL) < 0) return 1;
    printf("video: %dx%d pix_fmt=%s\n", dc->width, dc->height,
           av_get_pix_fmt_name(dc->pix_fmt));

    /* 3. 建 YUV → RGB24 转换器与输出缓冲 */
    struct SwsContext *sws = sws_getContext(
        dc->width, dc->height, dc->pix_fmt,
        dc->width, dc->height, AV_PIX_FMT_RGB24,
        SWS_BILINEAR, NULL, NULL, NULL);
    int size = av_image_get_buffer_size(AV_PIX_FMT_RGB24, dc->width, dc->height, 1);
    uint8_t *buf = av_malloc(size);
    uint8_t *dst[4]; int dst_stride[4];
    av_image_fill_arrays(dst, dst_stride, buf, AV_PIX_FMT_RGB24,
                         dc->width, dc->height, 1);

    /* 4. 解码循环：读包 → 送解码 → 收帧 → 转换 → 存图 */
    AVPacket *pkt = av_packet_alloc();
    AVFrame  *frm = av_frame_alloc();
    while (g_count < 10 && av_read_frame(ic, pkt) >= 0) {
        if (pkt->stream_index != vi) { av_packet_unref(pkt); continue; }
        if (avcodec_send_packet(dc, pkt) >= 0)
            while (avcodec_receive_frame(dc, frm) >= 0) {
                sws_scale(sws, (const uint8_t *const *)frm->data, frm->linesize,
                          0, dc->height, dst, dst_stride);
                save_rgb(buf, size, dc->width, dc->height);
                av_frame_unref(frm);
            }
        av_packet_unref(pkt);                       // 数据已交出，立即归还引用
    }

    /* 5. flush：送空包，取回 B 帧重排等滞留帧（可能再保存几帧） */
    avcodec_send_packet(dc, NULL);
    while (avcodec_receive_frame(dc, frm) >= 0) {
        sws_scale(sws, (const uint8_t *const *)frm->data, frm->linesize,
                  0, dc->height, dst, dst_stride);
        save_rgb(buf, size, dc->width, dc->height);
        av_frame_unref(frm);
    }

    /* 6. 收尾释放 */
    av_frame_free(&frm); av_packet_free(&pkt); av_free(buf);
    sws_freeContext(sws); avcodec_free_context(&dc); avformat_close_input(&ic);
    return 0;
}
```

### 编译运行

```bash
# Linux / macOS（Windows 可在 MSYS2 环境用同样命令）
gcc decode.c -o decode $(pkg-config --cflags --libs libavformat libavcodec libswscale libavutil)
./decode test.mp4      # 当前目录生成 frame000.ppm 起的图片
```

PPM 是最简单的图片格式：三行文本头加原始 RGB 字节，GIMP、IrfanView 等看图软件都能直接打开。选它当输出，是为了把"解码"和"显示"彻底解耦——先确保解码正确，再考虑播放。打开生成的图片，上一章的像素格式、这一章的解码循环，全都变成了看得见的东西。

### 接上 SDL2

显示只差三步：建纹理、更新纹理、呈现。渲染部分骨架如下（窗口与渲染器初始化略）：

```c
SDL_Texture *tex = SDL_CreateTexture(ren, SDL_PIXELFORMAT_RGB24,
    SDL_TEXTUREACCESS_STREAMING, w, h);
SDL_UpdateTexture(tex, NULL, rgb_data, rgb_stride);  // 上传本帧像素
SDL_RenderCopy(ren, tex, NULL, NULL);                // 铺满画布
SDL_RenderPresent(ren);                              // 呈现
SDL_Delay(1000 / 30);                                // 按 30 fps 粗略节拍
```

真正意义上的播放还差按时间戳精确节拍、事件循环与音频，节奏问题留到最后一章用时钟的概念统一解决。

## 内存与引用计数注意事项

- AVPacket 的缓冲属于解封装器，`av_read_frame` 每次都会覆盖式填充，必须先 unref 再读下一包，否则既泄漏又可能读到被改写的内存。
- 送进解码器的包，解码器只是引用它，`send_packet` 返回后立即 unref 是标准姿势。
- 解码器扣住若干帧做 B 帧重排是正常行为；`receive_frame` 得到的帧完全归你，用完 `av_frame_unref`。
- 组合拳口诀：alloc 放循环外、unref 放循环内、free 放收尾，适用于所有 FFmpeg 程序。
- 网上 2015 年前的示例代码用 `avcodec_decode_video2`、`av_free_packet` 等老接口，FFmpeg 5.0 起已删除，需按 send/receive 模型重写。

## 常见的坑

- 症状：视频尾部丢了几帧。原因：没有送 flush（NULL 包），滞留的 B 帧没被吐出。
- 症状：程序跑得越久内存越大。原因：packet 或 frame 忘了 unref，引用计数不归零。
- 症状：画面呈碎条状错位。原因：`sws_scale` 的源 linesize 传了自算值，必须用 `frame->linesize`；linesize 含对齐填充，不是简单的宽乘字节数。
- 症状：编译报一大串"未定义的引用"。原因：只链接了 libavcodec，漏了 libavformat、libswscale 或 libavutil。
- 症状：人脸发蓝发绿。原因：YUV 与 RGB 互转时矩阵与源不一致（bt601 与 bt709），或把 planar 当 packed 读。
- 症状：只送包收不到帧。原因：只调 send 不调 receive，解码器输入队列满后返回 EAGAIN，必须先把帧取走。

## 小结

- 四个库各管一段：avformat 出包、avcodec 出帧、swscale 换颜色空间、avutil 打杂。
- 解码固定三拍：打开并找流，send 喂包、receive 收帧，最后 NULL 包 flush 收尾。
- AVPacket/AVFrame 是引用计数对象，"循环外 alloc、循环内 unref、结尾 free"是铁的纪律。
- 显示从 PPM 起步最稳，SDL2 三步（建纹理、更新、呈现）即可升级为实时渲染。

## 动手练习

- 把保存上限从 10 帧改成 100 帧，快速翻看图片是否构成连续动画。提示：静止素材看不出差别，换 testsrc2 试。
- 把 `sws_getContext` 的目标宽高设成一半，实现"解码即缩放"。提示：转换器同时负责缩放与换色，一步完成。
- 打印每帧的 pts 与流的平均帧率。提示：`AVStream->avg_frame_rate` 配合 `av_q2d` 折算。

显示有了雏形，下一章把流水线倒过来跑：编码原始帧、封装成 MP4，再把它推上直播流。
