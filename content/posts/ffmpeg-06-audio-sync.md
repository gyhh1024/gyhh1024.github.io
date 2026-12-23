---
category: 编程开发实战
date: 2026-11-01
draft: false
series: ffmpeg
series_order: 6
series_title: FFmpeg 音视频开发
tags: [FFmpeg, 音视频]
title: FFmpeg 06 · 音频处理与音画同步
---

## 本篇你要学会

- 用 libswresample 把解码出的音频重采样成目标格式，打通 PCM 到 AAC 的编码链路。
- 算清 PTS、DTS 与 time_base，能自己完成两种刻度之间的换算。
- 说出音画为什么必然漂移，比较三种同步策略并落地"视频贴主时钟"的实现要点。
- 画出 mini 播放器架构，为继续深入画好路线图。

## 音频重采样：swr_convert

上一章编码的是视频，音频一侧流程几乎相同，但多了一个必经环节：解码器吐出的 PCM，其采样率、声道布局、采样格式未必是编码器或声想要的。重采样（Resample）由 libswresample 完成，一次调用同时做三件事：采样率转换、声道布局转换、采样格式转换。

```c
// 目标：fltp / 44100 Hz / 立体声（AAC 编码器的常见口味）
SwrContext *swr = NULL;
AVChannelLayout out_layout = AV_CHANNEL_LAYOUT_STEREO;
swr_alloc_set_opts2(&swr,
    &out_layout, AV_SAMPLE_FMT_FLTP, 44100,             // 输出参数
    &dec->ch_layout, dec->sample_fmt, dec->sample_rate, // 输入 = 解码器实际格式
    0, NULL);
swr_init(swr);

// 准备输出缓冲：planar 格式每个声道一块独立内存
uint8_t **dst = NULL;
int cap = 4096;                       // 单次最多容纳的样本数（每声道）
av_samples_alloc_array_and_samples(&dst, NULL, 2, cap, AV_SAMPLE_FMT_FLTP, 0);

// 转换一帧：输入直接用解码帧的 data 与 nb_samples
int got = swr_convert(swr, dst, cap,
                      (const uint8_t **)frm->data, frm->nb_samples);
// got 为每声道实际输出的样本数；把 dst 各声道前 got 个样本装入新帧送编码器
// 收尾时用 swr_convert(swr, dst, cap, NULL, 0) 冲出内部残留缓冲
```

注意版本：`swr_alloc_set_opts2` 与 `AVChannelLayout`、`ch_layout` 字段自 FFmpeg 5.1 引入；更老的版本对应 `swr_alloc_set_opts` 与 `channel_layout` 字段，思路完全一致。

### 输出 AAC

AAC 每次固定压缩 1024 个样本，这个值就是编码器的 `frame_size`。链路要点有三：

- 编码器参数：`sample_fmt` 用 fltp、`sample_rate` 设 44100、`bit_rate` 给 128000、声道布局与目标一致；
- 每次要凑满 1024 个样本才送一帧，重采样的输出按样本数累积切割；
- 编码器 `time_base` 设为 1/44100，此时 `pts` 直接用"已编码的累计样本数"，最不易错。

送帧收包的循环与上一章的视频编码逐字相同，不再重复。用命令行一行可以验证等价操作：

```bash
ffmpeg -i in.wav -ar 44100 -ac 2 -c:a aac -b:a 128k out.m4a
```

## 时间戳：PTS、DTS 与 time_base

- time_base 是时间戳的计量单位，一个有理数 $\frac{num}{den}$，读作"一格等于 num/den 秒"。
- PTS（Presentation Time Stamp）指定一帧"应当"在何时显示或发声。
- DTS（Decode Time Stamp）指定一帧在何时被解码。没有 B 帧时两者相同；有 B 帧时解码顺序先于显示顺序，DTS 整体不大于 PTS。

换算成秒的公式：

$$t = \mathrm{pts} \times \frac{num}{den}$$

例如 time_base 为 1/90000、pts 为 90000，即第 1 秒。不同容器与流惯用不同刻度：视频常见 1/25 或 1/90000，音频往往是 1/44100。两路流比较时间时，唯一正确做法是各自乘上自己的 time_base 折算成秒——所有同步代码的第一行都是这个换算。AVPacket 携带 pts、dts、duration，AVFrame 侧常用 `best_effort_timestamp`，它是解码器尽力推算出的显示时间。

### 为什么必须做音画同步

音频播放由声卡硬件按采样率匀速"拉走"，它的时钟极稳；视频什么时候显示却由你的渲染循环说了算。两个时钟物理上毫不相干，即使开局对齐，一小时后漂移千分之几也是好几秒，解码耗时的抖动还会放大偏差。所以同步不是修一次就完的 bug，而是持续把视频往主时钟上"贴"的循环。

### 三种策略选一个主时钟

| 主时钟 | 视频侧怎么跟 | 音频侧怎么跟 | 特点 |
| --- | --- | --- | --- |
| 音频时钟 | 丢帧或重复帧、调节播放间隔 | 原样匀速播 | 最常用，画面小动作无人在意 |
| 视频时钟 | 原样播 | 微调重采样率、略做变速 | 有变调风险，实现更绕 |
| 外部时钟 | 双向贴 | 双向贴 | 直播与多流场景的兜底 |

以视频时钟为主时，音频侧要么按微量变速重采样（相当于把 44100 Hz 当 44100 上下偏一点用），要么跳过或重复少量样本，幅度稍大就能听出变调与咔哒声。多数播放器反而选音频为主：画面快慢几十毫秒无人在意，声音的破绽人人听得出来。无论选谁，实现要点都是同一套：先折算成秒、再求差、再限制每帧的最大修正幅度。

### 视频贴时钟的实现要点

下面是 ffplay 同步逻辑的教学简化版，`master_clock` 取自被选定的主时钟：

```c
double vtb  = av_q2d(vstream->time_base);            // 视频刻度（秒）
double cur  = frm->best_effort_timestamp * vtb;      // 本帧应显示的时刻
double diff = cur - master_clock;                    // 正 = 视频超前
double delay = cur - last_pts;                       // 距上一帧的间隔
if (delay <= 0 || delay > 1.0) delay = last_delay;   // 异常值兜底

if (diff > 0.01)       delay += FFMIN(diff, 0.3);    // 超前：多等一会儿
else if (diff < -0.01) delay = FFMAX(diff, -0.1);    // 落后：尽快追
if (delay < 0.01) delay = 0.01;                      // 下限保护
last_pts = cur; last_delay = delay;
av_usleep((int)(delay * 1000000));                   // 睡到该显示为止
```

三条铁律：修正永远小步渐进（每帧最多动几十毫秒），绝不对齐跳变；误差一旦超过秒级就放弃渐进、跳帧重对齐；把 usleep 换成渲染节拍加丢帧逻辑，播放器就立起来了。

## 综合：mini 播放器架构

把六章内容拼成一台最小可用的播放器：

```text
          ┌────── demux 线程：av_read_frame 按包读出 ──────┐
 input ─► │  video packet 队列 ─┐       audio packet 队列 │
          └─────────────────────┼────────────────────────┘
                                ▼                        ▼
                        视频解码线程              音频解码线程
                                ▼                        ▼
                     sws → RGB 帧队列         swr → PCM 帧队列
                                │                        │
                        视频渲染循环               SDL 音频回调
                  （按主时钟贴、丢帧/重复）   （声卡匀速消费 = 主时钟）
                                └────── 同步控制器 ──────┘
```

各章的贡献一目了然：第 4 章的解码与显示、第 5 章的编码与刻度观、本章的重采样与同步策略。继续深入的建议路线：先通读 ffplay.c（约四千行），把这套架构逐一对号；再学滤镜图（filtergraph）与 lavfi；然后攻硬件解码零拷贝（nv12 直通渲染）；协议层看 HLS 与 SRT；最后挑个项目收口——录屏工具、批量压制脚本或直播小客户端都很合适。

## 常见的坑

- 症状：转换后的音频爆音或截断。原因：`swr_convert` 返回的是每声道样本数，被当成字节数用了；planar 格式每个声道是独立内存块。
- 症状：音频结尾丢一小截。原因：swr 内部有残留缓冲，结束时没做最后一次空输入转换。
- 症状：同步代码里 diff 值大得离谱。原因：两路流的 pts 直接相减，没有各自折算成秒。
- 症状：读 `best_effort_timestamp` 得到无效值。原因：个别流没有可靠时间戳，需要用帧序号乘帧间隔兜底。
- 症状：音频回调设小了 CPU 占用飙升，设大了延迟明显。原因：回调一次搬运的样本数就是延迟粒度，1024 是常见折中。
- 症状：同步后画面偶尔抽搐。原因：单帧修正幅度没设上限，渐进修正被跳变取代。

## 小结

- 重采样三合一：采样率、声道、格式一次转换；`swr_convert` 管好输出容量，收尾要冲缓冲。
- time_base 是刻度，PTS/DTS 是格子数；跨流比较先折算成秒，这是同步的地基。
- 音画漂移是必然：主时钟选音频最实用，视频贴时钟靠"小步修正、上限保护"。
- mini 播放器 = demux 队列 + 双解码线程 + 双时钟 + 同步控制器，ffplay.c 是它的完全体。

## 动手练习

- 用命令行把 48 kHz 音频压成 44.1 kHz AAC，再用 ffprobe 对比前后的采样率与码率。提示：`-ar` 触发的正是 swr 的活。
- 给第 4 章的解码程序加上音频流解码，把两路帧的时间戳都折算成秒打印。提示：`av_find_best_stream` 换成找音频流。
- 把同步示例里的 usleep 换成"落后超过半帧就丢帧"，观察画面追赶时的观感。提示：丢帧判定放在 diff 落后侧。

到这里入门六讲全部收束：概念、命令行、原理、解码、编码推流、同步播放已连成一条完整的学习线。接下来最重要的不是读更多教程，而是挑一个自己的项目，把这条线焊死。
