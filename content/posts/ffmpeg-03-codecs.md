---
category: 编程开发实战
date: 2026-10-29
draft: false
series: ffmpeg
series_order: 3
series_title: FFmpeg 音视频开发
tags: [FFmpeg, 音视频]
title: FFmpeg 03 · 封装与编解码原理
---

## 本篇你要学会

- 理解视频压缩的两大支柱：帧内压缩与帧间预测，说清 I、P、B 三种帧的分工。
- 用 GOP 解释两个日常现象：为什么视频可以随机 seek、为什么网络丢帧会花屏。
- 建立 MP4（moov/mdat）与 TS/FLV 两类容器的结构直觉，分清软解与硬解。
- 认识 H.264 的 NALU 与 AAC 帧的样子，串起完整的转码流水线。

## 压缩的两大支柱

命令行里写下的 `-c:v libx264`，背后是一整套压缩哲学。先算一笔账：1080p30 的 yuv420p 原始码率约 90 MB/s，而在线视频往往只有 2 到 8 Mbps，差了三个数量级。这靠两招补齐：

- 空间冗余：同一帧内相邻像素高度相似，用帧内预测（Intra Prediction）加变换量化压掉，思路与 JPEG 同源。
- 时间冗余：相邻两帧画面变化很小，帧间预测（Inter Prediction）只需记录"参考之前的画面、整体向某方向偏移了多少"，也就是运动矢量（Motion Vector）加残差（Residual）。

### I、P、B 帧

- I 帧（Intra-coded Frame）：完全自包含，不参考任何别的帧，是码流里的锚点，体积最大。
- P 帧（Predicted Frame）：参考它前面已解码的帧，只存差异。
- B 帧（Bi-directional Predicted Frame）：同时参考前面与后面的帧，压缩率最高，代价是解码顺序与显示顺序不再一致。

```text
显示顺序:  I0  B1  B2  P3  B4  B5  P6 ...
解码顺序:  I0  P3  B1  B2  P6  B4  B5 ...
           └ B 帧必须等它两边的参考帧都解出来才能轮到自己 ┘┘
GOP:       [I0 ··············· P6)  由一个 I 帧领头的完整图像组
```

### GOP：随机 seek 与花屏

GOP（Group of Pictures，图像组）指从一个 I 帧开始、到下一个 I 帧之前的一段。两个日常现象都由它解释：

- 随机 seek：拖动进度条时，播放器必须从最近的一个 I 帧开始解码——P、B 帧全是差分，没有锚点就是天书。I 帧越密，起播越快。
- 花屏：网络丢掉一个 P 帧后，后续所有依赖它的帧都拿错误的参考画面做减法，错误一路传播，直到下一个 I 帧才被"止血"。直播里偶发的马赛克、绿屏，多半是丢包破坏了参考链。

I 帧体积大，GOP 越长整体压缩率越高、seek 越迟钝。直播常取 1 到 2 秒，点播可以放宽到几秒甚至更长，这是延迟与压缩率的经典权衡。

```bash
# 亲手数出一个 GOP：强制每 25 帧一个 I 帧、两个连续 B 帧
ffmpeg -f lavfi -i testsrc2=duration=3:size=320x180:rate=25 \
  -c:v libx264 -g 25 -bf 2 -pix_fmt yuv420p gop.mp4
ffprobe -select_streams v:0 -show_entries frame=pict_type \
  -read_intervals "%+#30" -of csv gop.mp4
```

输出的一串 I、P、B 就是上图的现实版：开头必然是 I，之后每隔 25 帧再出现一个。

## 容器内部：两种性格

### MP4：一本带目录的书

MP4 由一个个"盒子"（Box）组成：`ftyp` 是签名，`moov` 是索引，`mdat` 装真正的编码数据。`moov` 记录每帧的位置与时间戳，相当于书的目录；`mdat` 是正文。

麻烦在默认顺序：ffmpeg 写完 `mdat` 才知道完整索引，`moov` 因此落在文件尾部。本地文件无所谓，网页边下边播就要等下载完才能定位。解法是把目录挪到开头：

```bash
ffmpeg -i in.mp4 -c copy -movflags +faststart web-ready.mp4
```

### TS/FLV：为流而生的卷轴

MPEG-TS 与 FLV 没有全局索引，每个包自带时间戳，中途掐断、中途加入都能继续，天然适合直播，代价是逐包头的重复开销让体积略大。选择口诀：存档与点播用 MP4/MKV，直播与不可靠传输用 TS/FLV。录像监控偏爱 TS 还有第二个原因：进程被强杀时，MP4 因 moov 缺失整文件报废，TS 已写的部分仍可播放。

### 软解与硬解

- 软解（Software Decoding）：CPU 跑通用代码。兼容性最好、行为可控，新编码器特性全靠它；缺点是高分辨率下 CPU 与功耗吃紧。
- 硬解（Hardware Decoding）：GPU 或专用解码电路干活，功耗低、并发高，是手机长续航播放的基础。命令行入口是 `-hwaccel cuda`、`-hwaccel d3d11va`、`-hwaccel qsv`、`-hwaccel videotoolbox` 等，具体可用项取决于构建与平台。

硬解的坑：输出帧常躺在显存里、格式多为 nv12，与渲染管线对接需要额外搬运；某些老硬件不支持的编码特性（如特定 10 bit 档次）会触发静默回退或失败。

## 走近码流：NALU 与 AAC 帧

### H.264 的 NALU

编码器吐出的 H.264 码流由一个个 NALU（Network Abstraction Layer Unit，网络抽象层单元）串成：1 字节头标明类型与重要性，后面跟有效载荷。最常见的类型：SPS/PPS 携带分辨率、档次等全局参数，IDR 帧是真正开启新 GOP 的那个 I 帧。裸流解析还有一个现实分歧：Annex-B 格式用 0x000001 起始码分界，MP4 里却用 4 字节长度前缀。从 MP4 抽裸流给某些设备时，要过一遍 h264_mp4toannexb 比特流滤镜做转换。

### AAC 帧

音频侧简单得多：AAC 每次固定压缩 1024 个样本，称为一帧。裸 AAC 流没有边界信息，靠 ADTS 头（7 字节，记录采样率与帧长）切分；放进 MP4 时边界交给容器索引，不需要 ADTS。

```bash
# 从 MP4 抽出带 ADTS 头的 AAC 裸流
ffmpeg -i in.mp4 -vn -c:a copy -f adts out.aac
```

用十六进制查看器打开 out.aac，能看到每个帧以 0xFF 0xF1 开头——那就是 ADTS 同步头。

## 转码流水线全景图

把前面的概念串成一条线，这正是 ffmpeg 命令行与后面两章 API 代码共用的骨架：

```text
in.mp4
  │ demux 解封装：按时间轴交错读出各流的 AVPacket
  ▼
AVPacket ─► decode 解码 ─► AVFrame（YUV 像素）
                              │ filter 滤镜：缩放 / 裁剪 / 水印 / 变速
                              ▼
                            AVFrame
                              │ encode 编码 ─► AVPacket
                              ▼
  mux 封装：按 DTS 把多路包交错写回容器 ─► out.flv
```

解码、滤镜、编码可以软硬混搭：解码用硬解、滤镜用 CPU、编码用 NVENC，每一环都是可插拔的。下一章开始，我们逐段把这条流水线写成代码。

## 常见的坑

- 症状：自己解码 B 帧视频，输出顺序错乱或播放变速。原因：解码顺序按 DTS 走，显示要按 PTS 排，两套顺序不能混用。
- 症状：网页播放 MP4 必须等下载完才能起播。原因：moov 在文件尾，压片时忘了加 faststart。
- 症状：硬解程序黑屏或花屏。原因：硬解帧还在显存、格式是 nv12，被当成普通系统内存里的 yuv420p 读。
- 症状：直播偶发马赛克，数秒后自愈。原因：丢包打断参考链，直到下一个 IDR 帧才恢复。
- 症状：从 MP4 抽的 H.264 裸流设备端解不了。原因：长度前缀与起始码两种格式没做转换。

## 小结

- I 帧是锚点、P 帧向前差分、B 帧双向差分：三种帧换来数量级的压缩率，代价是解码依赖与顺序问题。
- GOP 长短决定 seek 快慢与延迟大小，花屏的边界永远停在下一个 I 帧。
- MP4 靠 moov 索引适合点播，TS/FLV 靠逐包时间戳适合直播；软解通用、硬解省电。
- NALU 与 ADTS 帧是码流世界的基本颗粒，容器负责把它们按时间轴排列。

## 动手练习

- 数出 gop.mp4 前 100 帧里 I 帧的间距，验证 `-g` 的效果。提示：把 pict_type 输出接 `uniq -c` 统计。
- 把同一素材分别压成 gop 25 与 gop 250 两版，对比文件大小与拖动进度条时的起播速度。提示：两版使用相同 CRF 才公平。
- 给一个 MP4 加 faststart，用 ffprobe 观察两文件头部结构的差异。提示：重点看 moov 相对 mdat 的位置。

流水线每一环都拆过了，下一章开始写代码：用 C 调用 FFmpeg API，亲手跑通"打开、解码、显示"。
