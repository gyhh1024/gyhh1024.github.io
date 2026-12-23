---
category: 编程开发实战
date: 2026-10-28
draft: false
series: ffmpeg
series_order: 2
series_title: FFmpeg 音视频开发
tags: [FFmpeg, 音视频]
title: FFmpeg 02 · 命令行实战
---

## 本篇你要学会

- 拆解任何一条 ffmpeg 命令的结构：全局参数、输入参数、输出参数各管什么，顺序为什么重要。
- 收集一套日常高频命令：格式转换、提取音频、剪辑、拼接、加水印、加字幕，每条都可直接运行。
- 分清 CRF 与目标码率两种码率控制思路，知道什么场景该用哪个。
- 认识硬件加速参数的入口，判断什么时候值得启用。

## 解剖一条 ffmpeg 命令

上一章把瓶子与酒的概念捋清了，这一章让工具先跑起来。ffmpeg 的官方语法可以浓缩成一行：

```text
ffmpeg [全局参数] {[输入参数] -i 输入} ... {[输出参数] 输出} ...

示例：ffmpeg -y -i in.mp4 -ss 10 -vf scale=1280:-2 -c:v libx264 -crf 23 out.mp4
  -y                  全局：输出已存在时直接覆盖，不询问
  -i in.mp4           输入文件
  -ss 10              输出参数：丢弃前 10 秒再写
  -vf / -c:v / -crf   输出参数：滤镜、视频编码器、质量模式
  out.mp4             输出文件
```

关键规则只有一条：参数只作用于紧随其后的那个输入或输出——放在 `-i` 之前就是输入参数，放在输出文件名之前就是输出参数。分不清归属时，回到这条规则就明白了。

### 最常用参数速查表

| 参数 | 作用 |
| --- | --- |
| -y | 输出已存在时直接覆盖 |
| -ss / -t | 起点 / 时长 |
| -c:v / -c:a | 视频 / 音频编码器；copy 表示不重编码 |
| -b:v / -b:a | 视频 / 音频目标码率 |
| -crf | 质量模式参数（x264 默认 23） |
| -vf / -af | 简单滤镜链 |
| -r / -s / -ar | 帧率 / 分辨率 / 音频采样率 |
| -f | 强制指定容器格式 |

任何一条 ffmpeg 命令，幕后都在跑同一条流水线：解封装（Demux）、解码（Decode）、滤镜（Filter）、编码（Encode）、封装（Mux）。`-vf`、`-af` 作用在解码之后、编码之前；写 `-c copy` 则整条中段被跳过，只重新打包，快如闪电但什么也改不了。上一章的"瓶子与酒"在这里得到呼应：`-c:v` 在挑酒，`-f` 在挑瓶子。

## 实战清单

以下命令假设输入为 `in.mp4`，均可在装好 FFmpeg 的终端直接运行。

### 格式转换与提取音频

```bash
# 换瓶子：只重新封装，秒级完成，无损
ffmpeg -i in.mp4 -c copy out.mkv
# 真正压缩：视频重编码（CRF 质量模式），音频转 AAC
ffmpeg -i in.mp4 -c:v libx264 -preset medium -crf 23 -c:a aac -b:a 128k out.mp4
# 无损抽出 MP4 里已有的音轨
ffmpeg -i in.mp4 -vn -c:a copy out.m4a
# 转成 MP3（VBR 质量 2 约合 190 kbps 档）
ffmpeg -i in.mp4 -vn -c:a libmp3lame -q:a 2 out.mp3
```

`-vn` 表示丢弃视频流。抽出来的 `m4a` 能否直接 copy，取决于源文件里装的是不是 AAC——用 ffprobe 先确认。

### 剪辑与拼接

```bash
# 从第 10 秒截 30 秒；-ss 放在 -i 之前，先快速定位再解码，速度快
ffmpeg -ss 10 -i in.mp4 -t 30 -c copy cut.mp4
# 拼接：先写清单，再用 concat demuxer（推荐做法）
printf "file 'a.mp4'\nfile 'b.mp4'\n" > list.txt
ffmpeg -f concat -safe 0 -i list.txt -c copy joined.mp4
```

`-c copy` 模式下切口只能落在关键帧上，所以片段开头可能比预想的多出几秒；删掉 `-c copy` 改为重编码，切口就精确了。拼接则要求两个文件编码参数一致，否则 copy 出的成品会花屏或时长错乱。

### 加水印与加字幕

```bash
# 右下角叠加 png：先把 logo 缩到宽 120，再叠加并留 20 像素边距
ffmpeg -i in.mp4 -i logo.png -filter_complex \
  "[1:v]scale=120:-1[wm];[0:v][wm]overlay=W-w-20:H-h-20" -c:a copy out.mp4
# 硬字幕：烧进画面（subtitles 滤镜依赖编译时的 libass）
ffmpeg -i in.mp4 -vf "subtitles=subs.srt" -c:a copy out.mp4
# 软字幕：作为可开关的字幕轨塞进 MP4
ffmpeg -i in.mp4 -i subs.srt -map 0 -c copy -c:s mov_text out.mp4
```

多输入时，各路流要在 `filter_complex` 里用 `[0:v]`、`[1:v]` 编号引用；`W`、`H` 是主画面宽高，`w`、`h` 是水印宽高。烧录字幕必然触发重编码，软字幕则可以全程 copy。

## 码率控制：画质与体积的天平

### CRF：先定质量，码率自己浮

CRF（Constant Rate Factor）是 x264 的质量模式：给出 0 到 51 的质量目标，编码器据此决定每个片段用多少码率——动作复杂的镜头多花，静止的少花。经验值：18 近乎视觉无损，23 是默认值，28 起明显有损。x265 的默认 CRF 是 28，VP9 同样用 `-crf` 但取值范围是 0 到 63（不同编码器的默认值随版本略有差异，用前查一下）。压片存档用 CRF 最省心。

### 目标码率：先定体积，质量自己浮

直播与带宽敏感场景需要码率可预测：`-b:v 2M` 是单 pass 平均码率（ABR）；two-pass 则先完整分析一遍复杂度再精编码，同码率下画质分布更均匀。体积估算只取决于码率：

$$\text{size} \approx \frac{\text{bitrate} \times t}{8}$$

以 2 Mbps 压 10 分钟视频，结果约 150 MB。两条路线一句话总结：存档选 CRF，直播与限带宽选目标码率。

### 硬件加速一瞥

```bash
# 看这份构建里有哪些硬件编码器（输出取决于编译选项）
ffmpeg -hide_banner -encoders | grep -iE "nvenc|qsv|videotoolbox"
# NVIDIA 显卡编码一例；Intel/Apple 平台对应 h264_qsv / h264_videotoolbox
ffmpeg -i in.mp4 -c:v h264_nvenc -preset p5 -b:v 4M -c:a copy out.mp4
```

硬件编码把 CPU 换成专用电路，速度高、功耗低，适合实时任务；同码率下画质通常略逊于 x264 的 medium 档。NVENC 的预设值与画质表现随显卡代次与驱动版本变化，启用前先用自己的素材做 A/B 对比。

## 常见的坑

- 症状：剪辑出的片段开头有黑场或提前几秒。原因：`-c copy` 只能从关键帧切起，需要精确就允许重编码。
- 症状：报错提示滤镜与流复制不能同时使用。原因：滤镜需要解码后的原始帧，与 `-c copy` 互斥，二选一。
- 症状：用 concat 协议直接拼 MP4，成品时长错乱。原因：协议拼接只适合极简单场景，MP4 有全局索引，应改用 concat demuxer。
- 症状：批处理脚本卡住不动。原因：输出文件已存在，ffmpeg 在等人工确认；脚本里统一加 `-y`。
- 症状：subtitles 滤镜报找不到文件或字体。原因：Windows 路径的反斜杠与冒号需要转义，改用相对路径最省心。
- 症状：同时写了 `-b:v` 与 `-crf`，体积与画质都不符预期。原因：两者是两种模式，后者覆盖前者，只留一个。

## 小结

- 命令行骨架是"全局 + 输入 + 输出"，参数归属看它贴在谁身上。
- 六个日常任务本质上只有两招：换瓶子（copy）与重编码（编码器 + 滤镜）。
- CRF 定质量、bitrate 定体积：存档选前者，直播与带宽受限选后者。
- 硬件加速换来速度与功耗优势，画质决策前先在自己的卡上实测。

## 动手练习

- 用 CRF 从 18 到 28 每隔 2 压一版，对比体积与单帧截图画质，找到自己的"肉眼可接受"点。提示：截单帧用 `-ss` 配合 `-frames:v 1`。
- 用 concat demuxer 与整体重编码两种方式拼接同两段素材，比较速度与画质。提示：前者要求源参数一致，后者更稳。
- 查出你机器上可用的硬件编码器名，用它压一段视频与 x264 结果对比。提示：`-encoders` 输出里搜 nvenc、qsv、videotoolbox。

命令行是把原理握在手里的最快方式，但黑盒里到底发生了什么？下一章拆开看：I/P/B 帧、GOP，以及 MP4 文件的内部结构。
