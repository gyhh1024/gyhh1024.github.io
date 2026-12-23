---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 2
series_title: FFmpeg
tags: [FFmpeg, CLI, Filtergraph, ffprobe]
title: FFmpeg 02 · 命令行架构、流选择与复杂滤镜图
summary: 拆解 FFmpeg 内部解封装-解码-滤镜-编码-封装管线，深入 -c copy、-map 流映射、-ss 双模式 seek 原理、filter_complex 拓扑与 ffprobe 分析。
---

## 本章目标与前置知识

掌握了采样定理、YUV 与容器分工之后，这一章我们拿起工程里最锋利的瑞士军刀——`ffmpeg` 与 `ffprobe` 命令行工具。很多人使用 FFmpeg 只停留在“复制粘贴一条参数”，一旦遇到“音频不见了”“切片开头黑屏两秒”“画中画报 `Filtergraph has unconnected output`”就束手无策。读完本章后，你应当能够：

- 准确画出 FFmpeg 内部 **解封装 → 解码 → 滤镜图 → 编码 → 封装** 五级处理管线，并定位 `-c copy` 的短路旁路。
- 讲清 `-map` 的**默认流选择启发式规则**与显式映射、排除映射、可选映射语法。
- 定量区分 `-ss` 写在 `-i` 前（Input Seeking）与 `-i` 后（Output Seeking）的执行机制，以及它们与关键帧、`-c copy`、`-accurate_seek` 的相互作用。
- 精通滤镜图分隔符（`,` 串联、`;` 并联、方括号标签）与 `-filter_complex`，独立编写**画中画、缩放裁边、水印、拼接与混音**命令。
- 熟练运用 `ffprobe` 的 `-show_streams`、`-show_packets`、`-show_frames` 输出 JSON，并用脚本解析 GOP 结构与码率波动。

**前置知识**：第 1 章的容器与编码分工、关键帧直觉，以及基础 Bash / Python 3 语法。

## FFmpeg 内部处理管线与参数位置铁律

一条 FFmpeg 命令的参数**不是无序的字典**，位置直接决定了它作用域绑定到哪一段管线：

```text
ffmpeg [全局选项] {[输入文件选项] -i input_url} ... {[输出文件选项] output_url} ...
```

之所以必须严守“选项写在它所修饰的 `-i` 或输出文件之前”，是因为 FFmpeg 在解析 CLI 时按顺序把选项挂接到对应 `InputFile` 或 `OutputFile` 结构体上。例如把 `-ss 10` 写在 `-i in.mp4` 左侧是**输入端跳转**，写在右侧（输出文件前）则变成了**输出端丢帧**，两者耗时可能相差两个数量级！

下面这张架构图完整展现了数据从输入文件流向输出文件的全链路，以及五个主要阶段分别对应 FFmpeg 的哪一个核心组件库：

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

### `-c copy` 无损流拷贝 vs 重编码

`-c copy`（等价于 `-codec copy`，或按流类型单独指定 `-c:v copy` / `-c:a copy`）本质上是**换箱子不拆真空袋**：解封装读出 `AVPacket` 后，直接把压缩字节与调整后的时间戳交给封装器写入新容器。

它的三大工程特性如下：
1. **零画质损失与极限吞吐**：CPU 几乎零占用，只受磁盘 I/O 限制，转换一部 10 GiB 的 MKV 到 MP4 往往只需数秒。
2. **与一切滤镜互斥**：滤镜必须操作解码后的像素或 PCM 采样（`AVFrame`），所以 `-c:v copy` 与 `-vf scale=...` 同时指定会直接报错退出。但你可以**混用**——例如 `-c:v copy -c:a aac` 保留原始视频流不动，只把不兼容的 DTS 音频重编码为 AAC，在网页兼容性转码中极度常见。
3. **受目标容器与关键帧约束**：目标容器必须支持源编码格式（例如不能把 `opus` 强塞进传统 FLV），且按时间裁剪时**只能在关键帧（I/IDR 帧）处下刀**。

## 流选择与 `-map` 映射规则

一个真实影片文件往往包含 1 条视频流、2 条音轨（英语/中文）、3 条字幕轨和 1 张封面图片（`attached_pic`）。如果不写任何 `-map`，FFmpeg 会启用一套**容易踩坑的默认启发式规则**：

- **视频**：自动挑分辨率最高的 1 条视频流（封面缩略图优先级最低）。
- **音频**：自动挑声道数最多的 1 条音轨（相同则选序号靠前者）。
- **字幕**：自动挑目标容器支持的第一条字幕流。
- **其余所有轨全部静默丢弃！**

这就是新手常抱怨“我把多音轨 MKV 转成 MP4，第二条音轨怎么没了”的根本原因。一旦你显式写出哪怕一条 `-map`，默认自动挑选机制**立即全部关闭**，只有你明确映射的流才会进入输出文件。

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
> 在自动化批处理脚本里，遇到可能含或不含音轨/字幕的输入时，务必加上可选后缀 `?`（如 `-map 0:a?`），否则遇到一段无声屏幕录像时整条流水线就会因 `Stream map '0:a' matches no streams` 中断。

## `-ss` 精确 Seek 与快速 Seek 的本质区别

视频帧之间存在前后参考依赖（详见第 3 章 GOP），解码第 `00:01:23.400` 处的画面，必须从它前面最近的关键帧（假设位于 `00:01:20.000`）一路顺序解码到 `00:01:23.400`。`-ss` 放在不同位置，决定了截断与跳转发生在哪个环节：

1. **快速 Seek（Input Seeking：`-ss` 写在 `-i` 前）**：
   `ffmpeg -ss 00:01:23.400 -i input.mp4 -t 10 out.mp4`
   FFmpeg 调用解封装器依据容器索引（如 MP4 `stss` 表）直接跳到 `00:01:20.000` 的关键帧处开始读包：
   - **重编码模式下**（现代 FFmpeg 默认开启 `-accurate_seek`）：悄悄解码 `20.0s ~ 23.4s` 这段画面并丢弃，然后从**精确的 `23.400s`** 开始送入编码器输出。既有毫秒级精度，又几乎瞬间定位！
   - **配合 `-c copy` 时**：由于无法重写 P/B 帧参考链，剪切点会被**强制回吸附到前一个关键帧 `20.000s`**（导致多出 3.4 秒，或在部分播放器中前 3.4 秒处于黑屏/静音状态）。注意此时若输出到 MP4 且同时存在 B 帧，还常伴随音频负时间戳或音画初始偏移，建议配合 `-avoid_negative_ts make_zero`。

2. **慢速/逐帧解码 Seek（Output Seeking：`-ss` 写在 `-i` 后）**：
   `ffmpeg -i input.mp4 -ss 00:01:23.400 -t 10 out.mp4`
   解封装器从文件头 `00:00:00` 顺读，**把前面 1 分 23 秒全部完整解码并丢弃**，直到时间戳抵达 `23.400s` 才开始往后送。优点是即便对于索引损坏的裸流或奇怪时间戳的 TS 文件也绝对精确；缺点是文件一长就慢如蜗牛。

> [!WARNING]
> 在精确裁剪重编码场景下，**推荐把 `-ss` 放在 `-i` 前**（兼得速度与精确度）。如果使用 `-ss` 在 `-i` 前配合 `-to`（绝对结束时间）而非 `-t`（持续时长），需牢记现代 FFmpeg 会把 `-ss` 重置输出时间轴零点，若希望 `-to` 按原视频绝对时间解释，需显式加 `-copyts` 或改用相对时长 `-t`（计算 `t = end - start`）。

## 滤镜图语法：`,`、`;` 与 `-filter_complex`

FFmpeg 的滤镜系统（`libavfilter`）是一个**有向无环图（DAG）**，由三个层次构成：
- **滤镜（Filter）**：最小算子，如 `scale=1280:720`、`crop=640:360:0:0`、`overlay=20:20`、`amix=inputs=2`。
- **滤镜链（Filterchain）**：用**逗号 `,`** 连接的一串首尾相接的滤镜，上一算子的输出直接喂给下一算子的输入。
- **滤镜图（Filtergraph）**：用**分号 `;`** 分隔的多条滤镜链，通过 `[label]` 方括号命名端点（Pad）完成分流、汇合与跨输入关联。

简单滤镜（`-vf` 修饰视频、`-af` 修饰音频）只适用于**单输入单输出**的直通场景。一旦出现以下任一需求——画中画（2 个视频输入）、跨流音频混音、单路解码拆分成多个不同分辨率同时输出（`split`）、多段带特效拼接（`concat`）——就必须升级为 **`-filter_complex`**。

下面这张拓扑图展示了一个典型的生产级 `-filter_complex`：把主视频缩放裁切到 1280×720 并打上文字角标，把第二路摄像头画面缩小为 320×180 贴在右下角做画中画，同时把主音频降音至 60% 与解说音轨混音输出：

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

### 实战命令集：生成测试源、画中画、裁剪缩放、拼接与分析

下面这组完整可复现的 Bash 命令不依赖任何外部素材，直接用 FFmpeg 内置的 `testsrc2` / `smptebars` / `sine` 合成源跑通从切片、画中画到拼接的全部日常高频操作：

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. 生成两段合成测试视频（主画面 10s + 副画面 10s，固定 2 秒 GOP=60 帧）
ffmpeg -y -f lavfi -i testsrc2=size=1280x720:rate=30:duration=10 \
  -f lavfi -i sine=frequency=440:sample_rate=48000:duration=10 \
  -c:v libx264 -pix_fmt yuv420p -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k main.mp4

ffmpeg -y -f lavfi -i smptebars=size=640x360:rate=30:duration=10 \
  -f lavfi -i sine=frequency=880:sample_rate=48000:duration=10 \
  -c:v libx264 -pix_fmt yuv420p -g 60 -keyint_min 60 -sc_threshold 0 \
  -c:a aac -b:a 128k pip.mp4

# 2. 快速无损切片（注意 -ss 在 -i 前且使用 -c copy，将吸附到 t=2.0s 或 4.0s 关键帧）
ffmpeg -y -ss 2.5 -i main.mp4 -t 4 -c copy -avoid_negative_ts make_zero clip_copy.mp4

# 3. 精确帧级裁剪（-ss 在 -i 前 + 重编码，默认启用 -accurate_seek）
ffmpeg -y -ss 2.5 -i main.mp4 -t 4 -c:v libx264 -crf 20 -preset fast \
  -c:a aac -b:a 128k clip_exact.mp4

# 4. 缩放 + 保持宽高比居中裁剪为 1080x1080 方形（强制偶数维度）
ffmpeg -y -i main.mp4 \
  -vf "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1" \
  -c:v libx264 -crf 22 -c:a copy square.mp4

# 5. 复杂滤镜图：右下角画中画 + 文字水印 + 双轨音量混合
ffmpeg -y -i main.mp4 -i pip.mp4 -filter_complex "\
  [0:v]scale=1280:720,setsar=1[bg]; \
  [1:v]scale=320:180,setsar=1[sub]; \
  [bg][sub]overlay=W-w-20:H-h-20,drawtext=text='FFmpeg Demo':x=24:y=24:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.45[vout]; \
  [0:a]volume=0.6[a0]; \
  [a0][1:a]amix=inputs=2:duration=first[aout]" \
  -map "[vout]" -map "[aout]" -c:v libx264 -crf 21 -c:a aac -movflags +faststart out_pip.mp4

# 6. 同参数无损拼接（concat demuxer：要求编码、分辨率、帧率、时间基严格一致）
printf "file 'main.mp4'\nfile 'clip_exact.mp4'\n" > list.txt
ffmpeg -y -f concat -safe 0 -i list.txt -c copy merged_copy.mp4

# 7. 异构参数拼接（concat filter：自动重编码统一规格，n=2 表示 2 段，v=1:a=1）
ffmpeg -y -i main.mp4 -i pip.mp4 -filter_complex "\
  [0:v]scale=1280:720,fps=30,setsar=1[v0]; \
  [1:v]scale=1280:720,fps=30,setsar=1[v1]; \
  [v0][0:a][v1][1:a]concat=n=2:v=1:a=1[v][a]" \
  -map "[v]" -map "[a]" -c:v libx264 -crf 22 -c:a aac merged_reencode.mp4
```

> [!NOTE]
> `concat` 滤镜输入顺序必须严格成对排列：`[v0][a0][v1][a1]`，千万别写成 `[v0][v1][a0][a1]`！而 `concat` 解封装器（`-f concat`）虽然速度快百倍，但一旦两段素材的 SPS/PPS、像素格式或音频采样率哪怕有一项不同，播放到拼接点就会立刻花屏或静音。

## 使用 `ffprobe` 穿透容器看本质

盲调参数不如直接打开 X 光机。`ffprobe` 能把容器头、每个压缩数据包（Packet）以及解码后的每一帧（Frame）精准导出为 JSON，特别适合嵌入 CI 自动化质检：

```bash
# 查看流元数据（色彩空间、像素格式、time_base、编码 profile、时长）
ffprobe -v error -show_format -show_streams -of json main.mp4

# 查看前 10 个压缩数据包（注意编码顺序 DTS vs PTS、flags="K_" 代表关键帧）
ffprobe -v error -select_streams v:0 -read_intervals "%+#10" \
  -show_entries packet=pts_time,dts_time,size,flags -of csv=p=0 main.mp4

# 统计每帧类型（I/P/B）与解码后时间戳，导出 JSON 分析 GOP
ffprobe -v error -select_streams v:0 -read_intervals "%+#125" \
  -show_entries frame=pict_type,pts_time,pkt_size,key_frame -of json main.mp4 > frames.json
```

上述第二条 `-show_entries packet=...` 的典型输出格式如下（第 1 列 `pts_time`、第 2 列 `dts_time`、第 3 列 `size` 字节数、第 4 列 `flags`）：

```text
0.000000,-0.066667,18421,K_
0.133333,-0.033333,7642,__
0.066667,0.000000,2915,__
0.033333,0.033333,1488,__
0.100000,0.066667,1512,__
```

一眼就能发现两个宝贵信息：其一，第 0 个包标记为 `K_`（Keyframe，体积高达 `18,421 B`，远大于后续 B 帧的 `1.5 KB`）；其二，**`dts_time` 严格单调递增，而 `pts_time` 发生跳跃（`0.000 → 0.133 → 0.067 → 0.033 → 0.100`）**，这正是 B 帧重排留下的指纹，还出现了负 `dts_time = -0.066667`（两帧 B 帧延迟带来的起始偏移）。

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

针对前 125 帧（`-g 60` 固定 2 秒 GOP，30 fps）的预期输出为：

```text
总帧数: 125, 检测到 GOP 数: 3
  GOP #0: 长度= 60 帧, 起始模式=IBBBPBBBPBBB...
  GOP #1: 长度= 60 帧, 起始模式=IBBBPBBBPBBB...
  GOP #2: 长度=  5 帧, 起始模式=IBBBP
按帧型平均大小:
  I 帧: 数量=  3, 平均= 18342.0 B
  P 帧: 数量= 31, 平均=  7410.5 B
  B 帧: 数量= 91, 平均=  1588.2 B
```

注意上述 I 帧单帧体积是 B 帧的 **11.5 倍**——如果做直播或弱网切片，关键帧过密会让码率暴涨，关键帧过疏又会导致首帧起播慢、Seek 卡顿，这一矛盾在第 3 章与第 7 章会给出量化解法。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `Filtergraph has unconnected output` | `-filter_complex` 中产生了带标签或匿名输出却未被 `-map` 消费 | 核对每个 `[label]` 是否都连到了下游滤镜或 `-map "[label]"` |
| `-c copy` 裁剪后**开头多出几秒黑屏/画面定格** | Input seek 回吸附到前一个关键帧，音视频轨对齐起点不一致 | 需要帧级精确切点时去掉 `-c copy` 改用重编码；必须无损切时加 `-avoid_negative_ts make_zero` 并在业务侧记录偏移 |
| 多音轨 MKV 转 MP4 后**仅剩一条音轨** | 未显式指定 `-map`，FFmpeg 自动只选“最优”的一条 | 添加 `-map 0:v:0 -map 0:a`（若含不兼容格式如 DTS 则 `-c:a aac`） |
| `drawtext` 在 Windows 上报路径解析错 | 冒号 `:` 与反斜杠 `\` 被滤镜参数解析器当成键值对分隔符 | 字体路径写成 `fontfile='C\:/Windows/Fonts/arial.ttf'`（转义冒号并改用正斜杠） |
| `overlay` 输出画面**瞬间冻结或时长翻倍** | 两路输入帧率或起始 PTS 差值大，副画面提前结束或时间基错位 | 在 `overlay` 前对两路同时加 `setpts=PTS-STARTPTS,fps=30`，并设置 `overlay=eof_action=pass` 或 `shortest=1` |
| `amix` 混音后**总音量突然变小一半** | FFmpeg 4.4+ 中 `amix` 默认开启 `normalize=1`，按输入路数除以 `N` 归一化 | 显式设置 `amix=inputs=2:normalize=0` 后再用 `volume` 或 `alimiter` 防止削波 |

## 本章小结

- FFmpeg CLI 是一条严格的五级数据流管线：**选项位置决定作用在输入端还是输出端**；`-c copy` 在 `AVPacket` 层直接旁路编解码器，既无损又受关键帧和滤镜互斥制约。
- 显式 `-map` 会关闭默认选流启发式规则，用好 `V`/`?`/`-` 修饰符是写健壮批处理脚本的前提。
- `-ss` 放 `-i` 前利用索引快跳并配合默认 `-accurate_seek` 可同时兼顾速度与精确裁剪。
- `-filter_complex` 用 `,` 串联、`;` 并联、`[label]` 接线，足以拼装任意画中画、水印、拼接与混音拓扑；`ffprobe` 则是分析 packet/frame、验证 GOP 与色彩元数据的第一排障工具。

下一章我们将钻进管道中央最神秘的“黑盒”——编码器与解码器，从数学本质拆解 H.264、HEVC 与 AV1 究竟是如何把 1.49 Gbps 的裸视频压扁 300 倍的。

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

关键点拆解：`-map 0:V:0`（大写 `V`）排除 MJPEG 封面图；因为写了显式 `-map`，所以必须同时列出视频与两条音轨；流索引 specifier 如 `-c:a:0`、`-c:a:1` 针对的是**输出文件中的音频流序号**（从 0 起算，而非输入流总序号 1、2）；字幕加 `?` 防止源文件无字幕时报错；MP4 不支持原样封装 SRT，因此转成 `mov_text`；最后 `-movflags +faststart` 前置 `moov` 盒支持网页起播。

</details>

**练习 2（`-ss` 与 `-to` 的时间坐标陷阱）**：对一段 60 秒的视频，执行下面两条命令分别会输出多少秒视频？为什么？

1. `ffmpeg -ss 10 -to 25 -i in.mp4 -c:v libx264 out1.mp4`
2. `ffmpeg -ss 10 -i in.mp4 -to 25 -c:v libx264 out2.mp4`

<details>
<summary>参考答案与解题思路</summary>

- **命令 1 输出 15 秒（原片 `10s ~ 25s`）**：`-to` 写在 `-i` 前作为**输入选项**，与 `-ss 10` 同属原输入时间坐标系，因此在读到原片 25 秒处停止读取。
- **命令 2 输出 25 秒（原片 `10s ~ 35s`）**：`-ss 10` 写在 `-i` 前时，现代 FFmpeg 默认把输出时间轴重置为从 `0` 开始；而 `-to 25` 写在 `-i` 后作为**输出选项**，限制的是输出文件的时间戳到达 25 秒，等价于 `-t 25`，于是截取了原片的 `10s ~ 35s`！若想让命令 2 也截 `10s ~ 25s`，应改为 `-t 15`（或同时添加 `-copyts`）。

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

使用 `split=2` 让解码器仅工作一次，把同一帧 `AVFrame` 拷贝/引用分发给两条缩放支路，再分别映射到不同输出文件，极大节省了多档位转码（ABR 梯队）的解封装与解码 CPU 开销。另外在旧写法中，若误给同一个输入在单输出里重复挂 `-vf`，后一个 `-vf` 会覆盖前一个；多路独立输出且共用一套解码帧时，`-filter_complex` 配 `split` 是标准最佳实践。

</details>

**练习 4（`ffprobe` GOP 判读）**：某直播流用 `ffprobe -show_entries packet=pts_time,dts_time,size,flags` 查出前 5 个视频包为：`(0.00, -0.04, 52KB, K_)`、`(0.16, 0.00, 14KB, __)`、`(0.08, 0.04, 4KB, __)`、`(0.04, 0.08, 2KB, __)`、`(0.12, 0.12, 2KB, __)`。请推断该视频的帧率 `fps`、两个参考帧之间连续 B 帧个数 `bf`，以及第 0 个包之后第 1 个被**显示**的是哪一个数据包（写出其 `pts_time`）。

<details>
<summary>参考答案与解题思路</summary>

1. **帧率**：观察单调递增的 `dts_time` 序列 `-0.04, 0.00, 0.04, 0.08, 0.12`，相邻帧间距严格为 $\Delta t = 0.04\text{ s}$，故帧率 $f = 1 / 0.04 = 25\text{ fps}$。
2. **连续 B 帧数**：第 0 帧 `I`（`pts=0.00`）之后立即跳到了 `pts=0.16`（第 4 帧 `P`），随后才送入 `pts=0.08`、`0.04`、`0.12`（第 2、1、3 帧，均为需要前后参考的 B 帧，且采用了层级 B 帧 `b-pyramid` 参考结构！），因此连续 B 帧数 `bf = 3`。
3. **显示顺序**：按 `pts_time` 升序排列，第 0 包（`0.00`）之后第 1 个被显示的是 `pts_time = 0.04` 的第 3 个压缩包（体积 `2KB`）。这恰好说明为什么解码器输出必须经过重排缓冲区（DPB），不能读一包就立刻显示一包。

</details>
