---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 2
series_title: FFmpeg
tags: [FFmpeg, CLI, Filtergraph, ffprobe]
title: FFmpeg 02 · 命令行架构、流选择与复杂滤镜图
summary: 把 ffmpeg 命令当成可复用的工程配方：读懂管线与选项位置，用 -map 保住多音轨，选对 -ss 与 -c copy，写对滤镜图；附画中画与拼接模板、ffprobe 排错和面试速查。
---

## 本章目标与前置知识

掌握了采样定理、YUV 与容器分工之后，这一章我们拿起工程里最锋利的瑞士军刀——`ffmpeg` 与 `ffprobe`。很多人使用 FFmpeg 只停留在“复制粘贴一条参数”，一旦遇到“音频不见了”“切片开头黑屏两秒”“滤镜图报 `has an unconnected output`”就束手无策。这一章不要求你背下所有选项，而是让你具备**读懂一条命令、改出一条新命令、出错时知道去哪查**的能力。读完后，你应当能够：

1. **能读懂** FFmpeg 的 `解封装 → 解码 → 滤镜图 → 编码 → 封装` 五级管线，并指出每个选项是绑在输入还是输出上。
2. **能写对** `-map`：保留多音轨/字幕、排除封面、使用可选映射 `?`、做跨输入混流，不再“转完只剩一条音轨”。
3. **能选对** `-ss` 的位置与重编码策略：解释为什么 `-c copy` 裁出来会多几秒/开头黑屏，知道何时该重编码、何时该用 `-avoid_negative_ts`。
4. **能写** `-filter_complex`：用 `,`、`;`、`[label]` 完成画中画、水印、裁剪缩放、混音与拼接，并用 `-map` 正确接出。
5. **能用** `ffprobe` 查流、查 packet、查 frame，写脚本分析 GOP 与时间戳，把结果用在 CI 检查和排障里。
6. **面试能答** `-c copy` 的边界、`-ss` 前后差异、`-map` 的默认行为、滤镜图分隔符、DTS/PTS 重排等高频问题。

**前置知识**：第 1 章的容器与编码分工、关键帧直觉，以及基础 Bash / Python 3 语法。这一章没有需要手推的定理，唯一的“数学”是时间戳与关键帧的换算，已经折叠在对应小节里，第一遍可跳过。

---

## 程序员视角：这章用在哪

做后端上传转码、短视频剪辑、直播切片、监控回放、课件导出、AI 数据抽帧时，你多数时候不是在“调 FFmpeg 的 C API”，而是在**拼一条命令或一个参数数组**：把用户上传的任意素材转成 H.264/AAC 的 MP4，切出 30 秒片段，加角标，抽封面，或者把两段广告拼到片头。真实工单也大多长一个样：音频轨丢了、切片开头黑屏、画中画少了标签、网页要等整片下载完才起播、`-c copy` 之后播放器不认。这些问题很少是编解码原理没学好，而是**选项位置、流映射、滤镜接线**这三件事没对齐。

学 CLI 的收益是可控与可复现：一条命令就是一份可版本化、可 code review、可放进 CI 的“转换配方”。`filter_complex` 看起来像天书，其实语法只有三个符号：逗号 `,` 串联同一路，分号 `;` 并联多路，方括号 `[label]` 给端点起名字接线。排错则需要三件套：`ffmpeg -v verbose` 看 `Stream mapping` 与真实报错、`ffprobe` 看输入/输出到底有哪些流、把长命令缩到 5 秒小段反复复现。把这三件事练熟，比背 100 个参数更值钱。

常见技术栈包括：命令行 `ffmpeg`/`ffprobe`、Python 的 `ffmpeg-python` 或 `fluent-ffmpeg`、进程封装 `subprocess`、JSON 处理 `jq`、HLS/DASH 打包工具，以及 `OBS`、`MediaInfo` 这类辅助工具。哪些可以先跳过？滤镜图内部的线程调度、帧同步细节、`avfilter` 的 C API 实现，以及本章折叠的关键帧换算推导；第一遍先背住五类模板（转码、切片、抽帧、拼接、水印），会看日志、会查流，遇到具体问题再深入。

- **后端/转码服务**：上传校验、参数模板、切片与封面、HLS 生成、超时与重试。
- **客户端/剪辑工具**：预览即一刀、多轨混音、画中画、水印与字幕烧录。
- **数据/AI 管线**：批量抽帧、按时间切片、把多段素材拼成训练样本。
- **直播/监控**：按关键帧切片、低延迟转码、GOP 与码率巡检。
- **面试关联**：`-c copy` 为什么快、`-ss` 为什么能快、`-map` 如何丢轨、滤镜图怎么读、DTS/PTS 为什么乱序。

---

## FFmpeg 内部处理管线与参数位置铁律

一条 FFmpeg 命令的参数**不是无序的字典**，位置直接决定它绑定到哪一段管线：

```text
ffmpeg [全局选项] {[输入文件选项] -i input_url} ... {[输出文件选项] output_url} ...
```

之所以必须严守“选项写在它所修饰的 `-i` 或输出文件之前”，是因为 FFmpeg 解析 CLI 时按顺序把选项挂到对应的 `InputFile` 或 `OutputFile` 结构体上。例如把 `-ss 10` 写在 `-i in.mp4` 左侧是**输入端跳转**，写在右侧（输出文件前）就变成了**输出端丢帧**，耗时可能相差两个数量级。同样，`-c:v copy` 写在第一个输出文件之前只作用于那个输出；后面的第二个输出有自己的输出选项集。

下面这张架构图完整展现了数据从输入文件流向输出文件的链路，以及五个阶段分别对应 FFmpeg 的哪个核心组件库：

```svg
<!-- caption: 图 2-1：FFmpeg 命令行内部五级处理管线与 -c copy 无损旁路 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr2g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)"/>

  <!-- Input node -->
  <rect x="20" y="102" width="82" height="58" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="61" y="128" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">输入文件</text>
  <text x="61" y="146" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">-i in.mp4</text>

  <!-- Stage 1: Demuxer -->
  <rect x="128" y="96" width="96" height="70" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="176" y="122" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">1. 解封装</text>
  <text x="176" y="139" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Demuxer</text>
  <text x="176" y="154" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">libavformat</text>

  <!-- Bypass path (-c copy) -->
  <path d="M 176 96 L 176 46 L 584 46 L 584 96" fill="none" stroke="var(--svg-green)" stroke-width="2" stroke-dasharray="6,4" marker-end="url(#arr2g)"/>
  <rect x="292" y="29" width="176" height="30" rx="14" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="380" y="48" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">-c copy 无损流拷贝（跳过编解码）</text>

  <!-- Stage 2: Decoder -->
  <rect x="252" y="96" width="90" height="70" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="297" y="122" fill="var(--svg-amber)" font-size="12" font-weight="bold" text-anchor="middle">2. 解码</text>
  <text x="297" y="139" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Decoder</text>
  <text x="297" y="154" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">libavcodec</text>

  <!-- Stage 3: Filtergraph -->
  <rect x="368" y="96" width="96" height="70" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="416" y="122" fill="var(--svg-teal)" font-size="12" font-weight="bold" text-anchor="middle">3. 滤镜图</text>
  <text x="416" y="139" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Filtergraph</text>
  <text x="416" y="154" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">libavfilter</text>

  <!-- Stage 4: Encoder -->
  <rect x="490" y="96" width="90" height="70" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="535" y="122" fill="var(--svg-rose)" font-size="12" font-weight="bold" text-anchor="middle">4. 编码</text>
  <text x="535" y="139" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Encoder</text>
  <text x="535" y="154" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">libavcodec</text>

  <!-- Stage 5: Muxer -->
  <rect x="606" y="96" width="96" height="70" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="654" y="122" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">5. 封装</text>
  <text x="654" y="139" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Muxer</text>
  <text x="654" y="154" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">libavformat</text>

  <!-- Arrows between stages -->
  <line x1="102" y1="131" x2="126" y2="131" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr2)"/>
  <line x1="224" y1="131" x2="250" y2="131" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr2)"/>
  <line x1="342" y1="131" x2="366" y2="131" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr2)"/>
  <line x1="464" y1="131" x2="488" y2="131" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr2)"/>
  <line x1="580" y1="131" x2="604" y2="131" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr2)"/>

  <!-- Output label -->
  <text x="731" y="127" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">输出</text>
  <text x="731" y="143" fill="var(--svg-muted)" font-size="10" text-anchor="middle">out.mkv</text>
  <line x1="702" y1="131" x2="714" y2="131" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr2)"/>

  <!-- Data unit strip -->
  <rect x="20" y="190" width="720" height="70" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="237" y="213" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">AVPacket</text>
  <text x="237" y="230" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">压缩数据包（字节流）</text>
  <text x="355" y="213" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">AVFrame</text>
  <text x="355" y="230" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">原始 YUV / PCM 帧</text>
  <text x="477" y="213" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">AVFrame</text>
  <text x="477" y="230" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">变换/叠加后的帧</text>
  <text x="593" y="213" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">AVPacket</text>
  <text x="593" y="230" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">新编码数据包</text>

  <line x1="296" y1="198" x2="296" y2="238" stroke="var(--svg-border)" stroke-dasharray="3,2"/>
  <line x1="416" y1="198" x2="416" y2="238" stroke="var(--svg-border)" stroke-dasharray="3,2"/>
  <line x1="535" y1="198" x2="535" y2="238" stroke="var(--svg-border)" stroke-dasharray="3,2"/>

  <text x="380" y="251" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">关键洞察：只要使用了 -vf / -af / -filter_complex，该路流就必须经过 2→3→4 全流程，绝不能使用 -c copy！</text>
</svg>
```

### 一条命令的阅读顺序

拿到一条陌生命令，按这个顺序读最快：

1. 先找所有 `-i`，它们把输入分成若干段；第一个 `-i` 之前的选项是全局或输入选项，最后一个 `-i` 之后、输出文件之前的选项属于输出。
2. 看 `-map`：它决定“哪些流进入这个输出”。没有 `-map` 时才会走默认选流。
3. 看 `-c` / `-c:v` / `-c:a`：是 `copy` 还是具体编码器；`copy` 的那一路不能有滤镜。
4. 看滤镜：`-vf`/`-af` 是单输入单输出的简写，`-filter_complex` 是完整图；有滤镜就必须重编码对应的流。
5. 看输出封装选项：`-movflags +faststart`、`-f`、切片参数等，它们只对紧随其后的输出生效。

一个非常实用的自检办法是在命令里加 `-v verbose`，看 FFmpeg 打印的 `Stream mapping:`，它会明确写出哪个输入流被映射到哪个输出、用了什么编码器：

```bash
# 只解码 3 秒并丢弃，同时观察 Stream mapping；适合先小代价验证命令
ffmpeg -v verbose -i in.mp4 -t 3 -f null - 2>&1 | grep -A 10 "Stream mapping"
```

### `-c copy` 无损流拷贝 vs 重编码

`-c copy`（等价于 `-codec copy`，或按流类型单独指定 `-c:v copy` / `-c:a copy`）本质上是**换箱子不拆真空袋**：解封装读出 `AVPacket` 后，直接把压缩字节与调整后的时间戳交给封装器写入新容器。

它的三大工程特性：

1. **零画质损失与极限吞吐**：CPU 几乎零占用，只受磁盘 I/O 限制。把一部 10 GiB 的 MKV 换封装成 MP4，通常只需数秒。
2. **与一切滤镜互斥**：滤镜必须操作解码后的像素或 PCM 采样（`AVFrame`），所以 `-c:v copy` 与 `-vf scale=...` 同时指定会直接报错。但你可以**混用**：例如 `-c:v copy -c:a aac` 保留原始视频流不动，只把不兼容的 DTS 音频重编码为 AAC，这在网页兼容性转码里极度常见。
3. **受目标容器与关键帧约束**：目标容器必须支持源编码（例如不能把 Opus 强塞进传统 FLV），且按时间裁剪时**只能在关键帧（I/IDR 帧）处下刀**。

因此，`-c copy` 适合：换容器（MP4↔MKV、TS→MP4）、无损截取关键帧对齐的片段、把视频流原样保留只改音频编码；不适合：改变分辨率/像素格式/码率、烧字幕、加水印、精确到非关键帧的裁剪，以及源编码不被目标容器支持的情况。

## 流选择与 `-map` 映射规则

一个真实影片文件往往包含 1 条视频流、2 条音轨（英语/中文）、3 条字幕轨和 1 张封面图片（`attached_pic`）。如果不写任何 `-map`，FFmpeg 会启用一套**容易踩坑的默认启发式规则**：

- **视频**：自动挑分辨率最高的 1 条视频流（封面缩略图优先级最低）。
- **音频**：自动挑声道数最多的 1 条音轨（相同则选序号靠前者）。
- **字幕**：自动挑目标容器支持的第一条字幕流。
- **其余所有轨全部静默丢弃！**

这就是新手常抱怨“我把多音轨 MKV 转成 MP4，第二条音轨怎么没了”的根本原因。一旦你显式写出哪怕一条 `-map`，默认自动挑选机制**立即全部关闭**，只有你明确映射的流才会进入输出文件。

动手写 `-map` 前，先看清楚输入里有什么：

```bash
# 列出所有流的序号、类型、编码；jq 可用时顺便看语言和标题
ffprobe -v error -show_streams -of json input.mkv \
  | jq -r '.streams[] | "\(.index) \(.codec_type) \(.codec_name) lang=\(.tags.language // "-") title=\(.tags.title // "-")"'
```

`-map` 的完整语法为 `-map [-]input_file_index[:stream_specifier][?]`：

| 示例命令片段 | 精准语义 |
| --- | --- |
| `-map 0` | 选中第 0 个输入文件的**全部**流（包括所有音轨、字幕、附件） |
| `-map 0:v:0 -map 0:a` | 选中第 0 个输入的第 1 条视频流和**全部**音频流 |
| `-map 0:V`（大写 `V`） | 只选真正的视频流，**排除**作为封面附带的静态图片 `attached_pic` |
| `-map 0:a:m:language:chi` | 按元数据（metadata）选中语言标记为中文的音轨 |
| `-map 0 -map -0:a:1` | 选中全部流，但用负映射 `-` **剔除**第 2 条音轨（索引从 0 开始） |
| `-map 0:s?` | 末尾加 `?` 表示**可选映射**：若源文件没有字幕轨，不报错继续执行 |
| `-map 0:v:0 -map 1:a:0` | 混流：取文件 0 的视频与文件 1 的音频合成为一个新文件 |

> [!TIP]
> 在自动化批处理脚本里，遇到可能含或不含音轨/字幕的输入时，务必加上可选后缀 `?`（如 `-map 0:a?`），否则遇到一段无声屏幕录像时整条流水线就会中断：FFmpeg 常见报错是 `Stream map '0:a' matches no streams`，7.x 也可能在解析阶段先报 `Failed to set value '0:a' for option 'map': Invalid argument`。`-map 0` 看似省事，但会把封面图、数据流、不兼容字幕一起带进来，生产脚本里应当显式列出需要的流。

## `-ss` 精确 Seek 与快速 Seek 的本质区别

视频帧之间存在前后参考依赖（详见第 3 章 GOP），解码 `00:01:23.400` 处的画面，必须从它前面最近的关键帧一路顺序解码到 `00:01:23.400`。`-ss` 放在不同位置，决定了截断与跳转发生在哪个环节：

1. **快速 Seek（Input Seeking：`-ss` 写在 `-i` 前）**：
   `ffmpeg -ss 00:01:23.400 -i input.mp4 -t 10 out.mp4`
   FFmpeg 调用解封装器依据容器索引（如 MP4 `stss` 表）直接跳到前一个关键帧（假设为 `00:01:20.000`）开始读包：
   - **重编码模式下**（现代 FFmpeg 默认开启 `-accurate_seek`）：悄悄解码 `1:20.0 ~ 1:23.4` 这段画面并丢弃，然后从**精确的 `1:23.400`** 开始送入编码器输出。既有毫秒级精度，又几乎瞬间定位。
   - **配合 `-c copy` 时**：由于无法重写 P/B 帧参考链，剪切点会被**强制回吸附到前一个关键帧**（导致多出几秒，或在部分播放器中前几秒处于黑屏/静音状态）。注意此时若输出到 MP4 且同时存在 B 帧，还常伴随音频负时间戳或音画初始偏移，建议配合 `-avoid_negative_ts make_zero`。

2. **慢速/逐帧解码 Seek（Output Seeking：`-ss` 写在 `-i` 后）**：
   `ffmpeg -i input.mp4 -ss 00:01:23.400 -t 10 out.mp4`
   解封装器从文件头顺读，**把前面 1 分 23 秒全部完整解码并丢弃**，直到时间戳抵达 `23.400s` 才开始送后续帧。优点是即便对于索引损坏的裸流或时间戳奇怪的 TS 文件也绝对精确；缺点是文件一长就慢如蜗牛。

> [!WARNING]
> 在精确裁剪重编码场景下，**推荐把 `-ss` 放在 `-i` 前**（兼得速度与精确度）。如果使用 `-ss` 在 `-i` 前配合 `-to`（绝对结束时间）而非 `-t`（持续时长），需牢记现代 FFmpeg 会把 `-ss` 重置输出时间轴零点，若希望 `-to` 按原视频绝对时间解释，需显式加 `-copyts` 或改用相对时长 `-t`（计算 `t = end - start`）。

下面这张表把常见组合和适用场景放在一起，排查时先对号入座：

| 写法 | 是否重编码 | 起始位置 | 精准度 | 典型用途 |
| --- | --- | --- | --- | --- |
| `-ss T -i in -t D`（默认） | 是 | 关键帧起解码，丢弃到 T | 精确到帧/帧内时间 | 精确切片、二次创作 |
| `-ss T -i in -t D -c copy` | 否 | 前一个关键帧 | 关键帧对齐，可能多出 0~GOP 秒 | 无损粗切、直播回放快速切片 |
| `-i in -ss T -t D` | 是 | 从文件头解码丢弃 | 精确 | 索引损坏、时间戳异常的文件 |
| `-ss T -to E -i in` | 是 | 关键帧起，按输入时间裁到 E | 精确 | 用原片绝对时间描述区间 |

<details>
<summary>数学推导（可选看）：关键帧吸附、-to 坐标系与解码帧数</summary>

**关键帧网格与回退量。** 设帧率 `r`，关键帧间隔 `g` 帧，则理想情况下每 `G = g / r` 秒一个关键帧（例如 `r = 30 fps`、`-g 60` 时 `G = 2 s`）。目标时间 `t` 落在两个关键帧之间，`-c copy` 能开始的最早位置是前一个关键帧 `K = floor(t / G) · G`，也就是被迫回退：

$$
e = t - K < G
$$

例如 `-ss 2.5`、GOP 为 2 秒时，`K = 2.0`，回退 `e = 0.5 s`，于是 `-t 4 -c copy` 会从 2.0 s 开始写约 4.5 s；本次实测（30 fps、2 秒 GOP）输出时长 4.65 s，多出的 0.15 s 左右来自音频包/交错尾部。开头多出的那 0.5 秒就是被回退的片段，业务上要么接受，要么改用重编码。`-ss 83.4`、关键帧网格为 2 秒时，`K = 82.0`，回退 1.4 秒。

**需要解码多少帧。** 精确 seek 时，从关键帧 `K` 解码到目标 `t`，送入编码器前需要丢弃的帧数约为：

$$
N_{\text{drop}} \approx (t - K) \cdot r
$$

仍以上例计算：`t = 2.5`、`K = 2.0`、`r = 30`，需解码丢弃 `0.5 × 30 = 15` 帧；`t = 83.4`、`K = 82.0` 则需要丢弃约 `42` 帧。这就是“Input Seeking 快，但不是零成本”的定量原因：解封装可以 O(1) 跳转，解码仍要付出一个 GOP 内回退段的代价。GOP 越长，seek 越快省索引，但每次重编码精确 seek 要丢弃的帧越多；GOP 越短，随机访问越精准，但关键帧开销越大。

**`-to` 的坐标系。** 设原片时间轴为 `t_src`，`-ss S` 写在 `-i` 前时，现代 FFmpeg 默认把输出时间轴重定为 `t_out = t_src - S`（从 0 开始）。

- 命令 `ffmpeg -ss 10 -to 25 -i in.mp4 ...`：两个选项都在输入侧，`-to` 按输入时间解释，读取 `[10, 25]`，输出 15 秒。
- 命令 `ffmpeg -ss 10 -i in.mp4 -to 25 ...`：`-to` 在输出侧，按输出时间解释，`t_out` 到 25 对应 `t_src = S + 25 = 35`，输出 25 秒。
- 若加 `-copyts`，输出仍保留原时间轴，此时输出侧的 `-to 25` 又回到输入时间语义，输出 15 秒。

所以“`-ss` 放前放后、`-to` 放前放后”有四种组合，记住一条：**看 `-to` 属于输入还是输出，以及输出时间轴有没有被重置**，就不会算错时长。

</details>

## 滤镜图语法：`,`、`;` 与 `-filter_complex`

FFmpeg 的滤镜系统（`libavfilter`）是一个**有向无环图（DAG）**，由三个层次构成：

- **滤镜（Filter）**：最小算子，如 `scale=1280:720`、`crop=640:360:0:0`、`overlay=20:20`、`amix=inputs=2`。
- **滤镜链（Filterchain）**：用**逗号 `,`** 连接的一串首尾相接的滤镜，上一算子的输出直接喂给下一算子的输入。
- **滤镜图（Filtergraph）**：用**分号 `;`** 分隔的多条滤镜链，通过 `[label]` 方括号命名端点（Pad）完成分流、汇合与跨输入关联。

简单滤镜（`-vf` 修饰视频、`-af` 修饰音频）只适用于**单输入单输出**的直通场景。一旦出现以下任一需求——画中画（2 个视频输入）、跨流音频混音、单路解码拆分成多个不同分辨率同时输出（`split`）、多段带特效拼接（`concat`）——就必须升级为 **`-filter_complex`**。

下面这张拓扑图展示了一个典型的生产级 `-filter_complex`：把主视频缩放裁切到 1280×720 并打上文字角标，把第二路画面缩小为 320×180 贴在右下角做画中画，同时把主音频降音至 60% 与解说音轨混音输出：

```svg
<!-- caption: 图 2-2：-filter_complex 有向无环图（DAG）拓扑——画中画、水印与双轨混音 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr3" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr3a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="285" rx="10" fill="var(--svg-bg)"/>

  <!-- Inputs column -->
  <rect x="20" y="34" width="84" height="38" rx="6" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="62" y="57" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">[0:v]</text>

  <rect x="20" y="114" width="84" height="38" rx="6" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="62" y="137" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">[1:v]</text>

  <rect x="20" y="192" width="84" height="34" rx="6" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="62" y="213" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">[0:a]</text>

  <rect x="20" y="236" width="84" height="34" rx="6" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="62" y="257" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">[1:a]</text>

  <!-- Video chain 0 -->
  <rect x="140" y="30" width="128" height="46" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="204" y="50" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">scale=1280:720</text>
  <text x="204" y="66" fill="var(--svg-muted)" font-size="10" text-anchor="middle">统一主画面尺寸</text>

  <rect x="292" y="30" width="106" height="46" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="345" y="50" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">setsar=1</text>
  <text x="345" y="66" fill="var(--svg-muted)" font-size="10" text-anchor="middle">复位像素宽高比</text>

  <!-- Video chain 1 -->
  <rect x="140" y="110" width="128" height="46" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="204" y="130" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">scale=320:180</text>
  <text x="204" y="146" fill="var(--svg-muted)" font-size="10" text-anchor="middle">缩放画中画角标</text>

  <!-- Overlay merge -->
  <rect x="444" y="60" width="144" height="62" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="516" y="84" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">overlay=W-w-20:H-h-20</text>
  <text x="516" y="101" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">, drawtext=...水印</text>
  <text x="516" y="115" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">以主画面时间戳为基准</text>

  <!-- Audio chain -->
  <rect x="140" y="190" width="128" height="38" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="204" y="213" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">volume=0.6</text>

  <rect x="330" y="205" width="150" height="54" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="405" y="228" fill="var(--svg-amber)" font-size="12" font-weight="bold" text-anchor="middle">amix=inputs=2</text>
  <text x="405" y="246" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">duration=first</text>

  <!-- Outputs column -->
  <rect x="640" y="72" width="96" height="38" rx="6" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="688" y="95" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">[vout]</text>

  <rect x="640" y="213" width="96" height="38" rx="6" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="688" y="236" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">[aout]</text>

  <!-- Edges video -->
  <line x1="104" y1="53" x2="138" y2="53" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3)"/>
  <line x1="268" y1="53" x2="290" y2="53" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3)"/>
  <text x="279" y="45" fill="var(--svg-muted)" font-size="9" text-anchor="middle">,</text>
  <path d="M 398 53 L 420 53 L 420 79 L 442 79" fill="none" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3)"/>
  <text x="421" y="43" fill="var(--svg-teal)" font-size="10" text-anchor="middle">[bg]</text>

  <path d="M 104 133 L 138 133" fill="none" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3)"/>
  <path d="M 268 133 L 420 133 L 420 103 L 442 103" fill="none" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3)"/>
  <text x="346" y="127" fill="var(--svg-teal)" font-size="10" text-anchor="middle">[pip]</text>

  <line x1="588" y1="91" x2="638" y2="91" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3)"/>

  <!-- Edges audio -->
  <line x1="104" y1="209" x2="138" y2="209" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arr3a)"/>
  <path d="M 268 209 L 302 209 L 302 222 L 328 222" fill="none" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arr3a)"/>
  <text x="299" y="201" fill="var(--svg-amber)" font-size="10" text-anchor="middle">[a0]</text>
  <path d="M 104 253 L 302 253 L 302 242 L 328 242" fill="none" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arr3a)"/>
  <line x1="480" y1="232" x2="638" y2="232" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arr3a)"/>

  <!-- Legend bar -->
  <text x="380" y="177" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">语法分隔符：  逗号 , 表示同一链内串联    |    分号 ; 表示多条独立滤镜链并联    |    [tag] 显式绑定输出端点到 -map "[tag]"</text>
</svg>
```

读滤镜图的一个小技巧：**从输入端点开始，顺着箭头走。** `[0:v]` 是第一个输入的视频，经过 `scale`、`setsar` 后起名为 `[bg]`；`[1:v]` 经缩放后叫 `[pip]`；`[bg][pip]overlay=...` 把两路汇合；最后输出 `[vout]`，再由 `-map "[vout]"` 接进输出文件。每个 `[label]` 都必须被使用一次（作为下游输入或 `-map` 的目标），否则就会报 `Filtergraph has unconnected output`。没有标签的端点由 FFmpeg 按顺序隐式连接；多输入/多输出场景下强烈建议全部显式命名。

### 实战命令集：生成测试源、画中画、裁剪缩放、拼接与分析

下面这组完整可复现的 Bash 命令不依赖任何外部素材，直接用 FFmpeg 内置的 `testsrc2` / `smptebars` / `sine` 合成源跑通从切片、画中画到拼接的全部日常高频操作。先准备素材：

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. 生成两段合成测试视频（主画面 10s + 副画面 10s，固定 2 秒 GOP=60 帧）
ffmpeg -y -v error -f lavfi -i testsrc2=size=1280x720:rate=30:duration=10 \
  -f lavfi -i sine=frequency=440:sample_rate=48000:duration=10 \
  -c:v libx264 -pix_fmt yuv420p -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k main.mp4

ffmpeg -y -v error -f lavfi -i smptebars=size=640x360:rate=30:duration=10 \
  -f lavfi -i sine=frequency=880:sample_rate=48000:duration=10 \
  -c:v libx264 -pix_fmt yuv420p -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k pip.mp4

# 确认素材就绪
ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,r_frame_rate -of csv=p=0 main.mp4
# 预期：video,h264,1280,720,30/1  和  audio,aac（顺序以实际流为准）
```

接下来是操作部分（在同一个目录继续执行）：

```bash
# 2. 快速无损切片（注意 -ss 在 -i 前且使用 -c copy，起始点会吸附到 2.0s 关键帧）
ffmpeg -y -v error -ss 2.5 -i main.mp4 -t 4 -c copy -avoid_negative_ts make_zero clip_copy.mp4

# 3. 精确帧级裁剪（-ss 在 -i 前 + 重编码，默认启用 -accurate_seek）
ffmpeg -y -v error -ss 2.5 -i main.mp4 -t 4 -c:v libx264 -crf 20 -preset fast \
  -c:a aac -b:a 128k clip_exact.mp4

# 4. 缩放 + 保持宽高比居中裁剪为 1080x1080 方形（强制偶数维度）
ffmpeg -y -v error -i main.mp4 \
  -vf "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1" \
  -c:v libx264 -crf 22 -c:a copy square.mp4

# 5. 复杂滤镜图：右下角画中画 + 文字水印 + 双轨音量混合
ffmpeg -y -v error -i main.mp4 -i pip.mp4 -filter_complex "\
  [0:v]scale=1280:720,setsar=1[bg]; \
  [1:v]scale=320:180,setsar=1[sub]; \
  [bg][sub]overlay=W-w-20:H-h-20,drawtext=text='FFmpeg Demo':x=24:y=24:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.45[vout]; \
  [0:a]volume=0.6[a0]; \
  [a0][1:a]amix=inputs=2:duration=first[aout]" \
  -map "[vout]" -map "[aout]" -c:v libx264 -crf 21 -c:a aac -movflags +faststart out_pip.mp4

# 6. 同参数无损拼接（concat demuxer：要求编码、分辨率、帧率、时间基严格一致）
printf "file 'main.mp4'\nfile 'clip_exact.mp4'\n" > list.txt
ffmpeg -y -v error -f concat -safe 0 -i list.txt -c copy merged_copy.mp4

# 7. 异构参数拼接（concat filter：自动重编码统一规格，n=2 表示 2 段，v=1:a=1）
ffmpeg -y -v error -i main.mp4 -i pip.mp4 -filter_complex "\
  [0:v]scale=1280:720,fps=30,setsar=1[v0]; \
  [1:v]scale=1280:720,fps=30,setsar=1[v1]; \
  [v0][0:a][v1][1:a]concat=n=2:v=1:a=1[v][a]" \
  -map "[v]" -map "[a]" -c:v libx264 -crf 22 -c:a aac merged_reencode.mp4
```

> [!NOTE]
> 几个容易踩的细节：`concat` 滤镜输入顺序必须严格成对排列（`[v0][a0][v1][a1]`），别写成 `[v0][v1][a0][a1]`；`concat` 解封装器（`-f concat`）速度快，但两段素材的 SPS/PPS、像素格式或音频采样率哪怕有一项不同，拼接点就可能花屏或静音。`drawtext` 在 Windows 上需要显式指定字体，路径写成 `fontfile='C\:/Windows/Fonts/arial.ttf'`（转义冒号、用正斜杠）；没有 fontconfig 的精简构建也会报找不到字体。`amix` 在 FFmpeg 4.4 及以后默认 `normalize=1`，会按输入路数把总音量压低，需要原音量时显式加 `normalize=0` 并自行防削波。

## 使用 `ffprobe` 穿透容器看本质

盲调参数不如直接打开 X 光机。`ffprobe` 能把容器头、每个压缩数据包（Packet）以及解码后的每一帧（Frame）精准导出为 JSON，特别适合嵌入 CI 自动化质检：

```bash
# 查看流元数据（色彩空间、像素格式、time_base、编码 profile、时长）
ffprobe -v error -show_format -show_streams -of json main.mp4

# 查看前 10 个压缩数据包（注意编码顺序 DTS vs PTS；flags 以 K 开头代表关键帧）
ffprobe -v error -select_streams v:0 -read_intervals "%+#10" \
  -show_entries packet=pts_time,dts_time,size,flags -of csv=p=0 main.mp4

# 统计每帧类型（I/P/B）与解码后时间戳，导出 JSON 分析 GOP
ffprobe -v error -select_streams v:0 -read_intervals "%+#125" \
  -show_entries frame=pict_type,pts_time,pkt_size,key_frame -of json main.mp4 > frames.json
```

上述第二条 `-show_entries packet=...` 对 `main.mp4` 的前 6 个包输出如下（第 1 列 `pts_time`、第 2 列 `dts_time`、第 3 列 `size` 字节数、第 4 列 `flags`；FFmpeg 7.1 实测，体积随内容变化）：

```text
0.000000,-0.066667,24347,K__
0.100000,-0.033333,15917,___
0.033333,0.000000,11626,___
0.066667,0.033333,10705,___
0.166667,0.066667,13403,___
0.133333,0.100000,10491,___
```

一眼就能发现两个宝贵信息：其一，第 0 个包以 `K` 开头（Keyframe），体积 24,347 B，明显大于后续多数 B 帧；其二，**`dts_time` 严格单调递增（-0.066667, -0.033333, 0, 0.033333, ...），而 `pts_time` 发生跳跃（0.000 → 0.100 → 0.033 → 0.067 → 0.167 → 0.133）**，这正是 B 帧重排留下的指纹，还出现了负 `dts_time = -0.066667`（两帧 B 帧延迟带来的起始偏移）。注意 FFmpeg 7.x 的 `flags` 是 3 个字符（`K__`/`___`），旧版本可能只显示 `K_`/`__`；判断关键帧看首字符是否为 `K` 即可。

下面配合一段精短的 Python 脚本，读取 `ffprobe` 导出的 `frames.json`，自动汇总每个 GOP 的长度与各帧型平均字节数：

```python
import json
import sys
from collections import defaultdict


def analyze_gop(json_path: str) -> None:
    with open(json_path, "r", encoding="utf-8") as f:
        frames = json.load(f)["frames"]

    gops = []
    cur_gop = []
    size_by_type = defaultdict(list)

    for fr in frames:
        ptype = fr.get("pict_type", "?")
        sz = int(fr.get("pkt_size", 0))
        size_by_type[ptype].append(sz)
        if fr.get("key_frame") == 1 and cur_gop:
            gops.append(cur_gop)
            cur_gop = []
        cur_gop.append(ptype)
    if cur_gop:
        gops.append(cur_gop)

    print(f"总帧数: {len(frames)}, 检测到 GOP 数: {len(gops)}")
    for idx, g in enumerate(gops):
        pattern = "".join(g[:12]) + ("..." if len(g) > 12 else "")
        print(f"  GOP #{idx}: 长度={len(g):3d} 帧, 起始模式={pattern}")

    print("按帧型平均大小:")
    for t in ("I", "P", "B"):
        vals = size_by_type.get(t, [])
        if vals:
            print(f"  {t} 帧: 数量={len(vals):3d}, 平均={sum(vals)/len(vals):8.1f} B")


if __name__ == "__main__":
    analyze_gop(sys.argv[1])
```

针对前 125 帧（`-g 60` 固定 2 秒 GOP，30 fps）的预期输出为（本机 FFmpeg 7.1 / libx264 实测）：

```text
总帧数: 125, 检测到 GOP 数: 3
  GOP #0: 长度= 60 帧, 起始模式=IBBPBPPPBPBP...
  GOP #1: 长度= 60 帧, 起始模式=IBBPBBBPBBBP...
  GOP #2: 长度=  5 帧, 起始模式=IBBPP
按帧型平均大小:
  I 帧: 数量=  3, 平均= 28430.7 B
  P 帧: 数量= 45, 平均= 16117.2 B
  B 帧: 数量= 77, 平均= 11248.5 B
```

这里的 `testsrc2` 运动与纹理较复杂，P/B 帧也不小，所以 I 帧平均体积只有 B 帧的约 **2.5 倍**；换成静态或慢运动素材，I 帧相对 B 帧会贵得多（10 倍以上很常见）。帧型的具体排列与字节数还会随 x264 版本、B 帧自适应策略与线程数变化，但 **GOP 长度由 `-g`、`-keyint_min`、`-sc_threshold` 决定**，应当稳定为 60/60/5。关键帧过密会让码率暴涨，关键帧过疏又会导致首帧起播慢、Seek 卡顿，这一矛盾在第 3 章与第 7 章会给出量化解法。

**把 ffprobe 用进 CI**：不要解析人类可读日志，优先用 `-of json` 或 `-of csv=p=0` 加 `-v error`，再用脚本断言。例如检查输出是否真的有音频、时长是否落在容差内：

```bash
# 音频流缺失就直接失败（-select_streams 找不到流时输出为空）
if ! ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,channels,sample_rate \
     -of csv=p=0 out.mp4 | grep -q .; then
  echo "ERROR: output has no audio stream"; exit 1
fi
# 时长检查（示例容差：5.9~6.1 秒）；awk 读取 format=duration
dur=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 out.mp4)
awk -v d="$dur" 'BEGIN { if (d < 5.9 || d > 6.1) { print "duration out of range:", d; exit 1 } }'
```

## 面试高频与速查

**Q：`-c copy` 为什么快？会损失画质吗？哪些场景不能用？**
A：它在 `AVPacket` 层直接把压缩字节和改写后的时间戳交给新封装器，跳过解码、滤镜、编码，所以几乎不占 CPU，也不引入新的有损步骤。不能用的情况：要加滤镜/水印/裁切/改像素格式/改码率、目标容器不支持源编码、需要精确到非关键帧裁剪。常见坑是“视频 copy 但音频重编码”可以混用，只要那一路没有滤镜。

**Q：为什么多音轨 MKV 转 MP4 后只剩一条音轨？**
A：`-map` 缺失时 FFmpeg 只自动选“分辨率最高的视频 + 声道数最多的音频 + 第一条兼容字幕”，其余全部静默丢弃。显式写 `-map 0:v:0 -map 0:a` 即可保留全部，且一旦写了任意 `-map`，默认选流机制就整体关闭。

**Q：`-ss` 放在 `-i` 前和 `-i` 后有什么区别？**
A：放前面走 Input Seeking，按容器索引跳到前一关键帧再解码到目标点，重编码模式下配合 `-accurate_seek` 仍精确；放后面从文件头逐帧解码丢弃，精确但很慢。配合 `-c copy` 时，前面那种只能从关键帧下刀，会多出至多一个 GOP 的时长。

**Q：`-c copy` 裁剪后开头多出几秒或黑屏，怎么处理？**
A：根因是关键帧吸附和音视频起点对齐。要帧级精确就重编码；必须无损切就接受关键帧对齐，或把切点选在关键帧上，并加 `-avoid_negative_ts make_zero` 处理负时间戳；业务侧记录实际偏移，别假设 `-t` 就是净时长。

**Q：滤镜图里的 `,`、`;`、`[]` 分别是什么意思？**
A：`,` 表示同一条链内串联，上一滤镜输出接下一滤镜输入；`;` 表示多条独立链（并联或跨输入）；`[label]` 给端点命名，供下游滤镜或 `-map "[label]"` 引用。把图从输入端点顺箭头读，每个标签只能消费一次。

**Q：报 `Filter ... has an unconnected output`（或旧版的 `Filtergraph has unconnected output`）怎么查？**
A：说明图里定义了输出 pad 但没有被下游或 `-map` 消费。逐个核对：每个 `[vout]`/`[aout]` 是否都被 `-map`；中间标签是否都接到下游；`split` 出来的每个分支是否都有去处；有没有多余的匿名输出。FFmpeg 7.1 的完整报错通常是 `[fc#0] Filter xxx:default has an unconnected output` 加 `Error binding filtergraph inputs/outputs: Invalid argument`。把命令缩成最小图，用 `-v verbose` 看实际连接关系。

**Q：`-vf` 和 `-c:v copy` 能一起用吗？为什么报错？**
A：不能。滤镜必须解码成 `AVFrame` 才能处理，而 `-c copy` 要求原样输出压缩包。FFmpeg 7.1 的典型报错是 `Filtergraph '...' was specified, but codec copy was selected. Filtering and streamcopy cannot be used together.`（旧版本可能显示 `was defined for video output stream 0:0 but codec copy was selected`）。二选一：去掉滤镜，或把这一路改成 `-c:v libx264`（其他流仍可 copy）。

**Q：为什么用 `-filter_complex` + `split` 同时生成 1080p 和 720p？**
A：`split` 让同一套解码帧在滤镜图里显式分流到多条缩放支路，配合 `-map` 分别接到两个输出，语义清晰、参数集中。注意同一个输出流上只能有一个 `-vf`，重复写会后者覆盖前者；多路场景也不要靠“多跑几条 ffmpeg 命令”硬凑，否则输入会被反复打开、时间线也更难对齐。

**Q：`concat` 解封装器和 `concat` 滤镜怎么选？**
A：参数完全一致（编码、分辨率、像素格式、帧率、时间基）时用 `-f concat -c copy`，快且无损；有一项不一致就用 `concat` 滤镜，先统一缩放/帧率/音频参数再拼接，代价是必须重编码。偷懒对异构素材用 demuxer 直接拼，常见后果是拼接点花屏、音画不同步。

**Q：怎么用 ffprobe 判断一段视频有没有 B 帧、GOP 多长？**
A：看 packet 的 `dts_time` 与 `pts_time`：DTS 单调递增而 PTS 跳跃说明有重排；`flags` 里的 `K` 标记关键帧，连续两个关键帧之间的帧数就是 GOP 长度。帧级可用 `frame=pict_type,key_frame` 统计 I/P/B 数量；`-show_streams` 里的 `has_b_frames` 也能给重排延迟一个参考。

**一句话记住：**

- 位置即作用域：**选项写在哪，就作用在哪一段**；先找 `-i`，再看 `-map` 和 `-c`。
- `-c copy` 是换箱子不转码，与滤镜互斥、裁剪只能从关键帧下刀；`-ss` 前快后准，`-to` 属于输入还是输出决定时间轴怎么算。
- 显式 `-map` 会关掉自动选流；要“能留则留”就用 `0:V:0`、`0:a?`、`0:s?`。
- 滤镜图先找输入，再顺箭头走；**每个 `[label]` 必须被消费一次**，排错先查标签和 `-map`。
- 排错顺序：`-v verbose` 看 Stream mapping → 缩到 5 秒复现 → `ffprobe` 验证输出流 → 再改参数。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `Filter ... has an unconnected output` / `Error binding filtergraph inputs/outputs`（旧版可能报 `Filtergraph has unconnected output`） | `-filter_complex` 中产生了带标签或匿名输出却未被 `-map` 消费 | 核对每个 `[label]` 是否都连到下游滤镜或 `-map "[label]"`；用最小图复现 |
| `-c copy` 裁剪后**开头多出几秒黑屏/画面定格** | Input seek 回吸附到前一个关键帧，音视频轨对齐起点不一致 | 需要帧级精确切点时去掉 `-c copy` 改用重编码；必须无损切时把切点放到关键帧，并加 `-avoid_negative_ts make_zero`，业务侧记录偏移 |
| 多音轨 MKV 转 MP4 后**仅剩一条音轨** | 未显式指定 `-map`，FFmpeg 自动只选“最优”的一条 | 添加 `-map 0:v:0 -map 0:a`（若含不兼容格式如 DTS 则 `-c:a aac`）；用 `ffprobe` 先列流 |
| `Stream map '0:a' matches no streams`（7.x 也可能先报 `Failed to set value '0:a' for option 'map'`） | 输入确实没有音频，或流类型/索引写错；批处理中遇到无声录屏 | 用 `-map 0:a?` 可选映射；或用 `ffprobe -select_streams a` 先判断；不要用 `-map 0:a` 硬编码 |
| `Output file does not contain any stream`（旧版可能带 `#0`） | 所有输出流都被过滤掉，或滤镜输出没有 `-map`；常见于只写了 `-filter_complex` 却忘了接输出 | 显式 `-map "[vout]"`；确认 `-map` 指向的标签确实存在；检查是否误用了负映射把流全删了 |
| `Filtergraph '...' was specified, but codec copy was selected`（旧版可能是 `was defined for video output stream 0:0 but codec copy was selected`） | 同时指定了 `-vf`/`-filter_complex` 与 `-c:v copy` | 去掉滤镜，或把视频编码器改成 `libx264` 等；音频/字幕仍可单独 copy |
| `drawtext` 在 Windows 上报路径解析错 | 冒号 `:` 与反斜杠 `\` 被滤镜参数解析器当成键值对分隔符 | 字体路径写成 `fontfile='C\:/Windows/Fonts/arial.ttf'`（转义冒号并改用正斜杠）；精简构建先确认有字体与 drawtext |
| `overlay` 输出画面**瞬间冻结或时长翻倍** | 两路输入帧率或起始 PTS 差值大，副画面提前结束或时间基错位 | 在 `overlay` 前对两路同时加 `setpts=PTS-STARTPTS,fps=30`，并设置 `overlay=eof_action=pass` 或 `shortest=1` |
| `amix` 混音后**总音量突然变小一半** | FFmpeg 4.4+ 中 `amix` 默认开启 `normalize=1`，按输入路数除以 N 归一化 | 显式设置 `amix=inputs=2:normalize=0` 后再用 `volume` 或 `alimiter` 防止削波；老版本行为不同，脚本里最好写死 |
| 异构素材 `concat` demuxer 拼接后**拼接点花屏/静音/音画不同步** | 编码参数、SPS/PPS、像素格式、帧率或采样率不一致，demuxer 只是按包拼接 | 统一参数后重编码，或改用 `concat` 滤镜（`n=2:v=1:a=1`）；拼接前用 `ffprobe` 对比两段素材 |
| `Codec xxx not supported in ... format` / `Could not find tag for codec ... in stream #...: codec not currently supported in container`（不同封装器/版本措辞不同） | 目标容器不支持该编码（如 WAV 里塞 Opus、FLV 里塞某些编码、MP4 里塞某些字幕） | 换容器（如 MKV）或重编码成容器支持的编码；字幕按容器转 `mov_text`/`webvtt` |
| `Non-monotonous DTS in output stream ...` 警告，音画轻微错位 | 选流/裁剪/时间戳重排导致 DTS 不单调，封装器被迫修正 | 用重编码并加 `-avoid_negative_ts make_zero`；检查 `-ss` 位置；少数情况下需加 `-vsync`/`-fps_mode` 或回退为逐帧重编码 |
| 网页播放要等整片下完才起播 | `moov` 在文件尾部；或像素格式/编码不兼容 | `-movflags +faststart`；视频 `-pix_fmt yuv420p`；音频 AAC；确认 profile/level 在目标浏览器支持范围 |
| 同一条命令里写了两个 `-vf`，只有最后一个生效 | 简单滤镜按输出文件生效，同一输出重复给 `-vf` 会覆盖 | 用 `-filter_complex` 加 `split` 显式分流；不同输出各自写 `-vf` 时核对对应输出段 |

### 排错命令与定位步骤

排查 FFmpeg 问题时，建议固定按“**先看输入有什么 → 小段复现 → 看 Stream mapping → 验输出 → 再谈画质**”的顺序，避免一上来就改码率。

**第 1 步：列清输入流与语言。** 很多“音频丢了”其实是源里根本没有对应轨道，或者索引看错：

```bash
ffprobe -v error -show_streams -of json input.mkv \
  | jq -r '.streams[] | "#\(.index) \(.codec_type) \(.codec_name) lang=\(.tags.language // "-")"'
# 没有 jq 时可用：ffprobe -v error -show_entries stream=index,codec_type,codec_name -of csv=p=0 input.mkv
```

**第 2 步：把长命令缩成 3~5 秒的小复现。** 保留 `-map`、滤镜和编码器，只把 `-t` 改小、把输入换成测试素材；确认参数逻辑后再放到全片跑：

```bash
# 5 秒复现 + 完整报错；-v error 只看错误，-v verbose 看 Stream mapping
ffmpeg -v error -ss 2.5 -i main.mp4 -t 5 \
  -filter_complex "[0:v]scale=640:360[v]" -map "[v]" -map 0:a? \
  -c:v libx264 -crf 23 -c:a aac out_test.mp4
```

**第 3 步：看 Stream mapping 与真实报错。** 不要只盯最后一行错误，FFmpeg 的关键信息常在前面几行：

```bash
ffmpeg -v verbose -i input.mp4 -t 3 -f null - 2>&1 | grep -A 12 "Stream mapping"
# 重点看：输入流被映射到哪个输出、用了什么编码器、是否有 "codec copy"、是否有 "dropping" 或 "Error"
```

**第 4 步：验证输出文件而不是相信命令返回值。** 命令成功只代表封装完成，不代表内容正确：

```bash
# 输出流清单 + 时长/码率
ffprobe -v error -show_entries format=duration,bit_rate,format_name:stream=index,codec_type,codec_name,width,height,r_frame_rate -of default=nw=1 out.mp4
# 完整解码一遍，确认没有坏帧/截断
ffmpeg -v error -i out.mp4 -f null -
```

**第 5 步：检查退出码与日志。** 脚本里用 `set -euo pipefail`，`ffmpeg` 加 `-nostdin`（避免后台进程抢终端输入），生产环境加 `-hide_banner -nostats` 减少日志噪声；把完整命令和 stderr 尾部记录到任务日志，便于复现。退出码非 0 时先看 stderr 第一处 `Error`，而不是最后一行。

**监控指标**：转码任务建议采集输入/输出流的数量与类型、`-map` 结果、输出时长与预期时长差、输出首帧时间戳、转码耗时、CPU/内存、失败日志分类（参数错、源文件坏、编码器不支持、超时）。批量任务还要记录“被丢弃的流”，防止静默丢音轨。

### 工程实践建议

- **显式映射，禁止依赖默认选流**：生产命令一律写清 `-map`；可选流加 `?`，批次任务先 `ffprobe` 探测再构造参数。
- **命令即代码**：把转码配方存成模板或配置，记录 FFmpeg 版本；命令里的路径用参数数组传递，不要拼接 shell 字符串，避免空格/引号/注入问题。本文命令按 Bash（Git Bash/WSL/Linux/macOS）编写，Windows 原生 PowerShell 下请注意 `printf`、`tr`、`awk`、`grep` 等工具的可用性，或统一在 Git Bash 中执行。
- **先小后大**：新命令先裁 3~5 秒跑通，再放到全片；长任务加超时、临时文件与原子重命名，失败可重试。
- **输出必须验收**：检查流数量、时长、分辨率、像素格式、音频采样率与语言标签；`-c copy` 场景额外检查关键帧对齐与首包时间戳。
- **日志分级**：交互调试用 `-v verbose`，生产用 `-v error` 并可加 `-stats` 记录进度；不要把“有输出文件”当作成功。
- **注意版本差异**：`amix` 的 `normalize` 默认值（4.4+）、`-ss`/`-to` 的现代时间轴语义、`-vsync` 与 `-fps_mode` 的迁移，跨版本部署时用 `ffmpeg -version` 固定行为并回归。
- **对直播/切片单独设计**：GOP 与切片时长对齐，切片点落在关键帧；低延迟链路慎用 B 帧与过长的编码前瞻。

## 实战小任务

**任务：搭一条“多音轨源 → 保留双音轨转码 → 自动体检”的小流水线（约 20 分钟）**

**目标**：用合成源生成一段带英语/中文两条音轨的视频，用显式 `-map` 转码为网页友好的 MP4，再写一个 Python 脚本调用 `ffprobe` 校验“视频 1 条、音频 2 条、中文轨存在、时长正确”，不满足就返回非零退出码。

**步骤**：

1. 生成带两条音轨的源文件（6 秒，视频 30 fps，音频 48 kHz）：

```bash
mkdir -p ffmpeg-lab && cd ffmpeg-lab
ffmpeg -y -v error \
  -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=6" \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=6" \
  -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=6" \
  -map 0:v:0 -map 1:a:0 -map 2:a:0 \
  -c:v libx264 -pix_fmt yuv420p -g 60 -bf 2 -crf 23 \
  -ac 2 -c:a aac -b:a 128k \
  -metadata:s:a:0 language=eng -metadata:s:a:1 language=chi \
  multi_audio.mp4
```

2. 写出转码命令并执行：视频流原样 copy，第一条音轨 copy，第二条音轨重编码为 96 kbps AAC，确保两条音轨都进输出：

```bash
ffmpeg -y -v error -nostdin -i multi_audio.mp4 \
  -map 0:v:0 -map 0:a:0 -map 0:a:1 \
  -c:v copy -c:a:0 copy -c:a:1 aac -b:a:1 96k \
  -metadata:s:a:1 language=chi \
  -movflags +faststart final.mp4
```

3. 保存校验脚本 `verify_streams.py`：

```python
import json
import subprocess
import sys


def probe(path: str) -> dict:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path],
        text=True,
    )
    return json.loads(out)


def main(path: str) -> int:
    data = probe(path)
    streams = data["streams"]
    duration = float(data["format"]["duration"])
    video = [s for s in streams if s["codec_type"] == "video"]
    audio = [s for s in streams if s["codec_type"] == "audio"]

    print(f"{path}: streams={len(streams)} (video={len(video)}, audio={len(audio)})")
    for s in streams:
        lang = s.get("tags", {}).get("language", "-")
        lang = "-" if lang in ("und", "UNK") else lang   # 视频没有语言标签时显示为 -
        extra = f'{s.get("width")}x{s.get("height")}' if s["codec_type"] == "video" else f'{s.get("channels")}ch'
        print(f'  #{s["index"]} {s["codec_type"]} {s["codec_name"]} {extra} lang={lang}')

    errors = []
    if len(video) != 1 or video[0]["codec_name"] != "h264":
        errors.append("expect exactly 1 h264 video stream")
    if len(audio) != 2 or any(a["codec_name"] != "aac" for a in audio):
        errors.append("expect exactly 2 aac audio streams")
    if not any(a.get("tags", {}).get("language") == "chi" for a in audio):
        errors.append("missing chi audio track")
    if not (5.8 <= duration <= 6.2):
        errors.append(f"duration out of range: {duration:.2f}s")

    print(f"duration={duration:.2f}s")
    print("verify:", "PASS" if not errors else "FAIL: " + "; ".join(errors))
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
```

4. 运行并检查退出码：

```bash
python verify_streams.py final.mp4; echo "exit=$?"
```

**预期输出**（FFmpeg 7.1 实测时长 6.02 s；AAC 帧对齐/尾部填充可能带来几十毫秒误差，验收容差 0.2 秒）：

```text
final.mp4: streams=3 (video=1, audio=2)
  #0 video h264 1280x720 lang=-
  #1 audio aac 2ch lang=eng
  #2 audio aac 2ch lang=chi
duration=6.02s
verify: PASS
exit=0
```

**验收标准**：

- 源文件 `multi_audio.mp4` 确实有 3 条流；`final.mp4` 仍是 1 视频 + 2 音频，且中文轨 `language=chi` 保留。
- 视频流未重编码：`ffprobe` 显示 `codec_name=h264`，转码耗时明显小于重编码（可对比 `-c:v libx264` 版本）。
- 校验脚本通过时退出码 0；把 `-map 0:a:1` 删掉重跑，脚本应报 `expect exactly 2 aac audio streams` 并退出 1。
- 用 `ffprobe -v error -show_entries format=start_time,duration -of default=nw=1 final.mp4` 核对 `start_time` 接近 0、时长在容差内。

**可选扩展**：

- 增加一条 SRT 字幕轨，转 MP4 时用 `-c:s mov_text` 并 `-map 0:s?`，脚本断言字幕流存在。
- 把脚本改成“输入是任意视频”，先探测有没有音频，再决定是否加 `-map 0:a?`，输出体检报告 JSON。
- 给转码步骤加 `-ss 2 -t 3`，对比“重编码”与“`-c copy`”实际输出时长，验证关键帧吸附。

## 本章小结

- **管线与参数位置**：FFmpeg 按顺序把选项绑定到输入/输出文件，`-i` 前后决定作用域；`-c copy` 在 `AVPacket` 层旁路编解码，快、无损，但与滤镜互斥、只能从关键帧切。
- **流选择**：不写 `-map` 只留“最优”一条音轨；写了任意 `-map` 就关闭默认选流；`0:V:0` 排除封面、`0:a?` 可选映射、`-0:a:1` 剔除、`0:a:m:language:chi` 按元数据选。
- **Seek 与时间轴**：`-ss` 在 `-i` 前快、配合重编码与 `-accurate_seek` 精确；`-c copy` 会吸附关键帧并可能引入音画初始偏移；`-to` 的语义取决于它属于输入还是输出、以及输出时间轴是否被重置。
- **滤镜图**：`,` 串联、`;` 并联、`[label]` 接线；从输入端点顺箭头读图；每个标签必须被消费一次；简单滤镜解决不了多输入/多输出时用 `-filter_complex`。
- **ffprobe 是排障第一入口**：先列流（`-show_streams`）、再看包/帧（`packets`/`frames`、`pict_type`、`flags=K`、DTS/PTS），最后用 `-of json` 写 CI 断言。
- **常用模板**：转码、精确/无损切片、缩放裁剪、画中画水印、混音、同构/异构拼接都收在本章命令集里；遇到新需求先找最接近的模板再改，别从零拼参数。

## 动手练习与思考题

**练习 1（管线与 `-map` 诊断）**：现有 `movie.mkv`，内部包含 0 号视频流（H.264 1080p）、1 号音轨（日语 AAC）、2 号音轨（中文 AC3）、3 号字幕（SRT）和 4 号封面图片（MJPEG `attached_pic`）。请写出一条 FFmpeg 命令：无损保留视频与日语音轨、将中文音轨重编码为 192 kbps AAC、丢弃封面图片，保留 SRT 字幕并转为 MP4 兼容的 `mov_text`，且支持网页边下边播。

<details>
<summary>参考答案与解题思路</summary>

```bash
ffmpeg -y -i movie.mkv \
  -map 0:V:0 -map 0:a:0 -map 0:a:1 -map 0:s:0? \
  -c:v copy \
  -c:a:0 copy \
  -c:a:1 aac -b:a:1 192k \
  -c:s mov_text \
  -movflags +faststart \
  output.mp4
```

关键点拆解：`-map 0:V:0`（大写 `V`）排除 MJPEG 封面图；因为写了显式 `-map`，所以必须同时列出视频与两条音轨；流索引 specifier 如 `-c:a:0`、`-c:a:1` 针对的是**输出文件中的音频流序号**（从 0 起算，而非输入流总序号 1、2）；字幕加 `?` 防止源文件无字幕时报错；MP4 不支持原样封装 SRT，因此转成 `mov_text`；最后 `-movflags +faststart` 前置 `moov` 盒支持网页起播。若执行时报 `Codec ... not supported` 或字幕类型不兼容，先确认目标容器能力并检查字幕编码。

</details>

**练习 2（`-ss` 与 `-to` 的时间坐标陷阱）**：对一段 60 秒的视频，执行下面两条命令分别会输出多少秒视频？为什么？

1. `ffmpeg -ss 10 -to 25 -i in.mp4 -c:v libx264 out1.mp4`
2. `ffmpeg -ss 10 -i in.mp4 -to 25 -c:v libx264 out2.mp4`

<details>
<summary>参考答案与解题思路</summary>

- **命令 1 输出约 15 秒（原片 10s ~ 25s）**：`-to` 写在 `-i` 前作为**输入选项**，与 `-ss 10` 同属原始输入时间坐标系，因此在读到原片 25 秒处停止读取。
- **命令 2 输出约 25 秒（原片 10s ~ 35s）**：`-ss 10` 写在 `-i` 前时，现代 FFmpeg 默认把输出时间轴重置为从 `0` 开始；而 `-to 25` 写在 `-i` 后作为**输出选项**，限制的是输出文件的时间戳到达 25 秒，等价于 `-t 25`，于是截取了原片的 `10s ~ 35s`。若想让命令 2 也截 `10s ~ 25s`，应改为 `-t 15`（或同时添加 `-copyts`）。

补充：两条命令都使用重编码，所以开始点仍能精确到 10 秒；若把 `-c:v libx264` 换成 `-c copy`，开始点会吸附到 10 秒前最近的关键帧。

</details>

**练习 3（滤镜图 `split` 并行输出）**：如何用**一次解码**（只写一个 `-i input.mp4`）同时生成 1080p 与 720p 两份 MP4 视频？写出完整 `-filter_complex` 命令并解释为何不要在一条命令里写两个独立 `-vf`。

<details>
<summary>参考答案与解题思路</summary>

```bash
ffmpeg -y -i input.mp4 \
  -filter_complex "[0:v]split=2[v1][v2];[v1]scale=1920:1080[out1080];[v2]scale=1280:720[out720]" \
  -map "[out1080]" -map 0:a? -c:v libx264 -b:v 4500k -c:a aac out_1080p.mp4 \
  -map "[out720]"  -map 0:a? -c:v libx264 -b:v 2200k -c:a aac out_720p.mp4
```

`split=2` 把同一路解码帧显式分成两条支路，分别缩放后由 `-map` 接到两个输出文件；解码只做一次，同一帧直接被分发给两条缩放链，适合做多档位转码（ABR 梯队）。关于 `-vf`：一个输出流只能挂一个简单滤镜图，若在同一个输出段重复写两个 `-vf`，后一个会覆盖前一个；多路输出各自写 `-vf` 虽然语法上可能成立，但参数分散、很难共享中间结果，标准做法是用一次 `-filter_complex` + `split` 把拓扑写清楚。注意：如果输出里还想要音频，需显式 `-map 0:a?`；上面的命令会对两路输出都做音频重编码，若想只重编码一次音频、两路复用，可以先把音频也放进滤镜图或接受两次编码开销。

</details>

**练习 4（`ffprobe` GOP 判读）**：某直播流用 `ffprobe -show_entries packet=pts_time,dts_time,size,flags` 查出前 5 个视频包为：`(0.00, -0.04, 52KB, K__)`、`(0.16, 0.00, 14KB, ___)`、`(0.08, 0.04, 4KB, ___)`、`(0.04, 0.08, 2KB, ___)`、`(0.12, 0.12, 2KB, ___)`（flags 以首字符 `K` 表示关键帧；旧版 FFmpeg 可能显示 `K_`/`__`）。请推断该视频的帧率 `fps`、两个参考帧之间连续 B 帧个数 `bf`，以及第 0 个包之后第 1 个被**显示**的是哪一个数据包（写出其 `pts_time`）。

<details>
<summary>参考答案与解题思路</summary>

1. **帧率**：观察单调递增的 `dts_time` 序列 `-0.04, 0.00, 0.04, 0.08, 0.12`，相邻帧间距严格为 `0.04 s`，故帧率 `1 / 0.04 = 25 fps`。
2. **连续 B 帧数**：第 0 帧 `I`（`pts=0.00`）之后立即跳到了 `pts=0.16`（第 4 帧 `P`），随后才送入 `pts=0.08`、`0.04`、`0.12`（第 2、1、3 帧，均为需要前后参考的 B 帧，且可能采用了层级 B 帧 `b-pyramid` 参考结构），因此连续 B 帧数 `bf = 3`。
3. **显示顺序**：按 `pts_time` 升序排列，第 0 包（`0.00`）之后第 1 个被显示的是 `pts_time = 0.04` 的第 3 个压缩包（体积 `2KB`）。这恰好说明为什么解码器输出必须经过重排缓冲区（DPB），不能读一包就立刻显示一包。

补充：首包 DTS 为负值，是因为编码顺序里 P 帧要先于 B 帧送入，而显示从 `pts=0` 开始；负 DTS 是正常现象，不是文件损坏。

</details>
