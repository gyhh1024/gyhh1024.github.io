---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: ffmpeg
series_order: 3
series_title: FFmpeg
tags: [H.264, HEVC, AV1, DCT量化, CABAC]
title: FFmpeg 03 · 视频编码核心原理：H.264/HEVC 帧内帧间与量化
summary: 把 H.264 当成工程里的压缩器：I/P/B 与 GOP 如何影响延迟和拖动，CRF 与 QP 怎么取舍，花屏、色带、卡顿如何排查；附带手算折叠的变换量化、Python 实测、排错命令与面试题。
---

## 本章目标与前置知识

第 1 章我们算过一笔账：1080p30 的未压缩 RGB24 视频码率高达 1.493 Gbps，即便转为 YUV420p 仍有 746.5 Mbps；而一条画质出色的 H.264 电影只要 4~6 Mbps，相当于把 150 本书的内容塞进一本书里，翻开却几乎看不出缺页。本章把现代混合视频编码框架（Hybrid Video Coding，贯穿 MPEG-2 / H.264 / HEVC / VVC / AV1 三十年不变的骨架）拆开。

你不是去写编码器，所以本章的落点是：**看到参数知道它在动哪一环，看到现象能判断是哪一环出了问题，面试被追问时能讲清楚为什么**。读完后，你应当能够：

1. **能解释**空间、时间、视觉心理、统计四类冗余，并指出编码器哪个模块负责哪一类、对应哪个常见参数或现象。
2. **能画能读** I/P/B 帧与 GOP 的编码顺序和显示顺序，算清 B 帧、编码前瞻、关键帧间隔对延迟和拖动体验的影响。
3. **能做取舍**：在 CRF、码率模式、preset、`-g`、`-bf` 之间选择，解释 QP 与量化步长、码率、画质的关系。
4. **能跑实验**：用 Python 复现 DCT 量化与运动估计 SAD，用 ffprobe 和 ffmpeg 日志统计帧型、码率与 PSNR/SSIM。
5. **能排查**马赛克、色带、花屏、延迟高、拖动先糊后清、码率降不下来，并给出可执行的修复步骤。
6. **面试能答**为什么先做残差再 DCT、QP 加 6 意味着什么、B 帧为什么带来延迟、RDO 是什么、去块滤波为什么放进环路、CABAC 为什么省码率。

**前置知识**：第 1 章的 YUV420p 与采样、基础矩阵乘法、余弦函数与对数。DCT 的完整定义、整数变换矩阵、RDO 与熵编码的推导都在折叠块里；第一遍只需看懂**手算数字**和**代码结论**。

---

## 程序员视角：这章用在哪

你未必实现编码器，但几乎天天在调它：`ffmpeg -c:v libx264 -preset medium -crf 23 -g 60 -bf 3`。直播要低延迟，点播要省带宽，监控要省存储，剪辑要拖动跟手，AI 数据要保住细节，硬件编码要兼容老设备——这些需求最后都会落到少数几个参数上。参数不是玄学：`-g` 对应关键帧间隔与随机访问，`-bf` 对应 B 帧重排与延迟，`-crf` 对应量化强度与码率，`-preset` 对应搜索/变换/熵编码的算法复杂度，`-tune` 则把一组参数打包成场景预设。懂原理，你才能回答“为什么 CRF 从 23 降到 18 文件大了近一倍”“为什么直播延迟 300 ms”“为什么拖动进度条后先糊一下再清晰”，而不是靠试。

数学在这章主要集中在 DCT 与量化：不需要你手推正交变换，但要知道“能量集中 → 高频系数归零 → 码率下降”这条链，以及“QP 每加 6、量化步长翻倍”。DCT 的定义、整数变换矩阵、RDO 的拉格朗日形式、算术编码与信息熵都折叠着；正文保留手算矩阵、Python 实测和参数实验。真正排障时，你更多会依赖 ffprobe 的帧类型、ffmpeg 的编码统计、小段对照实验和质量指标。面试则高频追问“为什么先残差再变换”“B 帧延迟怎么算”“CABAC 和 CAVLC 差在哪”。

常见技术栈包括：FFmpeg 的 `libx264`/`libx265`、`libaom-av1`/`libsvtav1`、硬件编码器 NVENC/QSV/VideoToolbox，质量评估工具 VMAF/SSIM/PSNR，以及 HLS/DASH 与直播推流链路。哪些可以先跳过？RDO 的完整推导、CABAC 的区间编码细节、HEVC/AV1 的规范级划分与滤波参数；第一遍先建立“参数 → 现象 → 指标”的因果链，能看懂本章的 DCT 手算与实验，再逐步补规范细节。

- **点播/短视频**：CRF + preset 选档、GOP 与切片对齐、首帧起播、码率与画质平衡。
- **直播/会议/云游戏**：低延迟参数（`-tune zerolatency`、`-bf 0`、较小的前瞻）、码率上限与缓冲。
- **监控/存储**：长时间低码率、低帧率、关键帧间隔、GOP 与丢包恢复。
- **数据/AI**：抽帧质量、压缩伪影对检测/识别的影响、避免二次压缩。
- **面试关联**：DCT/量化、QP 与步长、B 帧与 DTS/PTS、RDO、Cabac/CAVLC、H.264/HEVC/AV1 取舍。

---

## 四大冗余与混合编码闭环架构

一切有损视频压缩都在围剿四种冗余：

1. **空间冗余（Spatial Redundancy）**：同一帧内相邻像素高度相似（蓝天、白墙、渐变背景）。武器：**帧内预测 + 二维变换（DCT/DST）**。
2. **时间冗余（Temporal Redundancy）**：相邻两帧之间大部分背景静止，前景只是平移了几个像素。武器：**帧间预测（运动估计 ME + 运动补偿 MC）**。
3. **视觉心理冗余（Perceptual Redundancy）**：人眼对平滑低频亮度敏感，对杂乱高频纹理和剧烈运动细节不敏感。武器：**频率加权量化**——全流程中**唯一真正扔掉信息、制造有损压缩**的环节。
4. **统计/熵冗余（Statistical Redundancy）**：量化后的残差系数中存在海量 `0` 和频繁出现的短符号。武器：**Zig-Zag 扫描 + 熵编码（CAVLC / CABAC / ANS）**。

```svg
<!-- caption: 图 3-1：现代混合视频编码器经典闭环框图（编码器内置解码重建环以防漂移） -->
<svg viewBox="0 0 760 305" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr4" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr4m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="305" rx="10" fill="var(--svg-bg)"/>

  <!-- Forward path label -->
  <text x="380" y="25" fill="var(--svg-muted)" font-size="11" text-anchor="middle">前向编码通路（残差变换 → 量化 → 熵编码）</text>

  <!-- Input frame -->
  <rect x="18" y="54" width="74" height="46" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="55" y="75" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">当前宏块</text>
  <text x="55" y="90" fill="var(--svg-muted)" font-size="10" text-anchor="middle">F_n</text>

  <!-- Minus circle -->
  <circle cx="132" cy="77" r="15" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="132" y="82" fill="var(--svg-accent)" font-size="16" font-weight="bold" text-anchor="middle">−</text>
  <line x1="92" y1="77" x2="115" y2="77" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr4)"/>
  <text x="103" y="69" fill="var(--svg-muted)" font-size="10" text-anchor="middle">+</text>

  <!-- Transform (DCT) -->
  <rect x="180" y="52" width="102" height="50" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="231" y="74" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">变换 T</text>
  <text x="231" y="91" fill="var(--svg-ink)" font-size="10" text-anchor="middle">整数 DCT / DST</text>
  <line x1="147" y1="77" x2="178" y2="77" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr4)"/>
  <text x="162" y="68" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">残差 r</text>

  <!-- Quantization (Q) -->
  <rect x="316" y="52" width="108" height="50" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="370" y="74" fill="var(--svg-rose)" font-size="12" font-weight="bold" text-anchor="middle">量化 Q (有损)</text>
  <text x="370" y="91" fill="var(--svg-ink)" font-size="10" text-anchor="middle">QP 控制步长</text>
  <line x1="282" y1="77" x2="314" y2="77" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr4)"/>

  <!-- Entropy coding (CABAC) -->
  <rect x="488" y="52" width="128" height="50" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="552" y="74" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">熵编码</text>
  <text x="552" y="91" fill="var(--svg-ink)" font-size="10" text-anchor="middle">CAVLC / CABAC</text>
  <line x1="424" y1="77" x2="486" y2="77" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr4)"/>
  <text x="455" y="68" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">量化系数</text>

  <!-- Bitstream output -->
  <rect x="648" y="54" width="94" height="46" rx="6" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="695" y="74" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">压缩码流</text>
  <text x="695" y="90" fill="var(--svg-muted)" font-size="10" text-anchor="middle">NALU Bytes</text>
  <line x1="616" y1="77" x2="646" y2="77" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr4)"/>

  <!-- Local reconstruction loop box -->
  <rect x="112" y="132" width="490" height="150" rx="10" fill="none" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="5,4"/>
  <text x="357" y="274" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">编码器内嵌“本地解码重建环”（保证编码器参考帧与解码器比特级一致，防止累积漂移）</text>

  <!-- Branch down from Q output to IQ -->
  <circle cx="448" cy="77" r="3" fill="var(--svg-accent)"/>
  <path d="M 448 77 L 448 168 L 426 168" fill="none" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>

  <!-- Inverse Q + Inverse T -->
  <rect x="316" y="144" width="108" height="48" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="370" y="165" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">反量化 Q⁻¹ + T⁻¹</text>
  <text x="370" y="181" fill="var(--svg-ink)" font-size="10" text-anchor="middle">重建残差 r̂</text>

  <!-- Plus circle -->
  <circle cx="242" cy="168" r="15" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="242" y="173" fill="var(--svg-amber)" font-size="16" font-weight="bold" text-anchor="middle">+</text>
  <line x1="316" y1="168" x2="259" y2="168" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>

  <!-- Deblocking filter -->
  <rect x="128" y="144" width="84" height="48" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="170" y="165" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">去块滤波</text>
  <text x="170" y="181" fill="var(--svg-ink)" font-size="10" text-anchor="middle">DBF (+SAO)</text>
  <line x1="227" y1="168" x2="214" y2="168" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>

  <!-- DPB (Decoded Picture Buffer) -->
  <rect x="128" y="212" width="114" height="44" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="185" y="232" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">参考帧缓冲 DPB</text>
  <text x="185" y="246" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">已重建帧 F̂_{n-k}</text>
  <line x1="170" y1="192" x2="170" y2="210" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>

  <!-- ME/MC & Intra switch -->
  <rect x="278" y="212" width="146" height="44" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="351" y="232" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">帧内预测 / 运动补偿 MC</text>
  <text x="351" y="246" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">生成预测块 P 与运动矢量 MV</text>
  <line x1="242" y1="234" x2="276" y2="234" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>

  <!-- MV side path to CABAC -->
  <path d="M 424 234 L 552 234 L 552 104" fill="none" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4,3" marker-end="url(#arr4m)"/>
  <text x="492" y="227" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">MV + 预测模式</text>

  <!-- Prediction P back to minus and plus -->
  <path d="M 278 220 L 260 220 L 260 116 L 132 116 L 132 94" fill="none" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>
  <path d="M 242 204 L 242 185" fill="none" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr4)"/>
  <text x="195" y="111" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">预测块 P</text>
  <text x="252" y="198" fill="var(--svg-muted)" font-size="9.5">P</text>
</svg>
```

请特别留意图中虚线框里的**本地解码重建环**。初学者常问：“编码器干嘛要把自己刚量化完的系数又反量化、反变换还原回来？”答案很深刻：**解码器手里根本没有原始无损帧，它只有经过量化失真后的重建帧**。如果编码器偷懒用原始帧去做运动预测，每一帧积累的微小误差就会像滚雪球一样在后续数十帧的 P/B 帧中放大成满屏马赛克（称为**预测漂移 Drift**）。只有让编码器与解码器使用**比特级完全一致的参考帧**，漂移才被彻底根除。

把四个模块和工程参数/现象对上号，排查时就不会乱：

| 冗余类型 | 主要模块 | 常见参数/开关 | 出问题时的典型现象 |
| --- | --- | --- | --- |
| 空间冗余 | 帧内预测、变换 | `-g`、`-crf`、`-tune`、编码 profile | 细节糊、纹理被抹平、静止画面也有块效应 |
| 时间冗余 | 运动估计/补偿、B 帧 | `-bf`、`-g`、`-tune zerolatency`、`-preset` | 运动拖影、码率飙升、延迟高、拖动不跟手 |
| 视觉心理冗余 | 量化、自适应量化、psy 优化 | `-crf`、`-x264-params aq-mode=...`、`-tune film/grain` | 色带、暗部糊、皮肤发蜡、噪点被抹 |
| 统计冗余 | Zig-Zag、CAVLC/CABAC、rANS | profile/level、`-x264-params cabac=1` | 码率偏高、极端场景码率不可控 |

> [!NOTE]
> 这套“预测 + 变换 + 量化 + 熵编码 + 环路滤波”的骨架从 H.264 到 HEVC 再到 AV1 一直没变，变化的是块划分粒度、预测模式数、变换/滤波工具和熵编码实现。理解 H.264 的骨架，再看 HEVC/AV1 的新名词就只是“在这个位置上加了更精细的工具”。

## 块划分、I/P/B 帧与 GOP 顺序

视频编码不是把整幅 1080p 画面一口吞下，而是切成规整的小方块独立决策：

- **H.264（AVC）**：以 **16×16 宏块（Macroblock）** 为基本单元，可按需切分为 16×8、8×16、8×8 乃至 4×4 子块。
- **HEVC（H.265）**：引入四叉树递归划分的 **CTU（Coding Tree Unit，最大 64×64）**，平坦背景直接一整块 64×64，精细边缘再细拆；并把**预测单元（PU）**与**变换单元（TU）**解耦。
- **AV1**：进一步扩展到 **128×128 Superblock**，支持非对称矩形与三叉/多形态递归划分。

时间维度上，连续帧被组织成**图像组（GOP, Group of Pictures）**，包含三种帧类型：

- **I 帧（Intra-coded Frame）**：只利用本帧内的空间相关性做帧内预测，**不参考任何其他帧**。其中特殊的 **IDR 帧（Instantaneous Decoding Refresh）** 会强制清空参考帧缓冲 DPB，规定它之后的帧绝不允许跨越它参考更早的帧——Seek 拖动与直播切片切换最好落在 IDR 上。
- **P 帧（Predicted Frame）**：单向预测，只参考**已解码的更早 I/P 帧**。体积通常只有 I 帧的 1/3~1/2。
- **B 帧（Bi-directional Predicted Frame）**：双向预测，同时参考**时间上的过去帧与未来帧**（例如夹在 I0 和 P3 之间的 B1、B2），压缩率最高（常只有 I 帧的 1/10 量级）。

> [!IMPORTANT]
> 由于 B1、B2 要参考未来的 P3，**P3 必须先于 B1、B2 被编码并传输到解码器！** 这就产生了音视频最核心的时序分离：**编码/解码顺序（DTS）≠ 显示顺序（PTS）**。

```svg
<!-- caption: 图 3-2：闭合 GOP（I₀ B₁ B₂ P₃ B₄ B₅ P₆）的参考依赖、显示顺序与编码顺序对比 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr5g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr5a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>

  <!-- Display Order Row -->
  <text x="26" y="42" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">显示顺序</text>
  <text x="26" y="58" fill="var(--svg-muted)" font-size="10.5">(PTS 递增)</text>

  <!-- Reference arcs above -->
  <path d="M 155 72 Q 290 12, 425 72" fill="none" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr5g)"/>
  <path d="M 435 72 Q 565 12, 695 72" fill="none" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr5g)"/>
  <!-- B1 refs -->
  <path d="M 162 118 Q 202 146, 240 118" fill="none" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3,2" marker-end="url(#arr5a)"/>
  <path d="M 418 118 Q 332 152, 246 118" fill="none" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3,2" marker-end="url(#arr5a)"/>
  <!-- B2 refs -->
  <path d="M 166 118 Q 248 162, 330 118" fill="none" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3,2" marker-end="url(#arr5a)"/>
  <path d="M 424 118 Q 382 142, 342 118" fill="none" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3,2" marker-end="url(#arr5a)"/>

  <!-- Frame boxes (Display order: x = 120, 210, 300, 390, 480, 570, 660) -->
  <g transform="translate(0, 74)">
    <rect x="120" y="0" width="70" height="44" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
    <text x="155" y="21" fill="var(--svg-rose)" font-size="13" font-weight="bold" text-anchor="middle">IDR₀</text>
    <text x="155" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 0</text>

    <rect x="210" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="245" y="21" fill="var(--svg-accent)" font-size="13" font-weight="bold" text-anchor="middle">B₁</text>
    <text x="245" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 1</text>

    <rect x="300" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="335" y="21" fill="var(--svg-accent)" font-size="13" font-weight="bold" text-anchor="middle">B₂</text>
    <text x="335" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 2</text>

    <rect x="390" y="0" width="70" height="44" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="425" y="21" fill="var(--svg-green)" font-size="13" font-weight="bold" text-anchor="middle">P₃</text>
    <text x="425" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 3</text>

    <rect x="480" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="515" y="21" fill="var(--svg-accent)" font-size="13" font-weight="bold" text-anchor="middle">B₄</text>
    <text x="515" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 4</text>

    <rect x="570" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="605" y="21" fill="var(--svg-accent)" font-size="13" font-weight="bold" text-anchor="middle">B₅</text>
    <text x="605" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 5</text>

    <rect x="660" y="0" width="70" height="44" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="695" y="21" fill="var(--svg-green)" font-size="13" font-weight="bold" text-anchor="middle">P₆</text>
    <text x="695" y="36" fill="var(--svg-muted)" font-size="10" text-anchor="middle">pts = 6</text>
  </g>

  <!-- Encoding / Decoding Order Row -->
  <text x="26" y="198" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">编码顺序</text>
  <text x="26" y="214" fill="var(--svg-muted)" font-size="10.5">(DTS 递增)</text>

  <g transform="translate(0, 178)">
    <rect x="120" y="0" width="70" height="44" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
    <text x="155" y="21" fill="var(--svg-rose)" font-size="12.5" font-weight="bold" text-anchor="middle">IDR₀</text>
    <text x="155" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=-1, pts=0</text>

    <rect x="210" y="0" width="70" height="44" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="245" y="21" fill="var(--svg-green)" font-size="12.5" font-weight="bold" text-anchor="middle">P₃ (提前!)</text>
    <text x="245" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=0, pts=3</text>

    <rect x="300" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="335" y="21" fill="var(--svg-accent)" font-size="12.5" font-weight="bold" text-anchor="middle">B₁</text>
    <text x="335" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=1, pts=1</text>

    <rect x="390" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="425" y="21" fill="var(--svg-accent)" font-size="12.5" font-weight="bold" text-anchor="middle">B₂</text>
    <text x="425" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=2, pts=2</text>

    <rect x="480" y="0" width="70" height="44" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="515" y="21" fill="var(--svg-green)" font-size="12.5" font-weight="bold" text-anchor="middle">P₆ (提前!)</text>
    <text x="515" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=3, pts=6</text>

    <rect x="570" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="605" y="21" fill="var(--svg-accent)" font-size="12.5" font-weight="bold" text-anchor="middle">B₄</text>
    <text x="605" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=4, pts=4</text>

    <rect x="660" y="0" width="70" height="44" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="695" y="21" fill="var(--svg-accent)" font-size="12.5" font-weight="bold" text-anchor="middle">B₅</text>
    <text x="695" y="36" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">dts=5, pts=5</text>
  </g>

  <text x="380" y="240" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">恒满足解码不变量 DTS ≤ PTS；第 4 章将解释为何起始 DTS 常取负值（如 -1 或 -2 帧周期）以防止提前解码越界</text>
</svg>
```

此外注意 **Closed GOP vs Open GOP**：Closed GOP 下新 GOP 开头的帧严格是 IDR，不跨 GOP 参考，最适合点播 Seek 与 HLS 切片；Open GOP 允许后一个 GOP 头部的 B 帧跨边界参考前一个 GOP 结尾的 P 帧，略微省码率，但随机拖动时开头会出现马赛克。

### 参数与延迟：`-g`、`-bf` 到底在换什么

**关键帧间隔决定“拖动粒度”与“丢包恢复速度”。** 帧率 `r`、`-g g` 时，关键帧间隔约 `g / r` 秒。30 fps、`-g 60` 就是每 2 秒一个关键帧；`-g 30` 则是每 1 秒一个。GOP 越长，I 帧开销摊得越薄、同码率下画质略好，但 Seek 要回退更远、丢一个包影响更久；GOP 越短，随机访问和抗丢包更好，但 I 帧占比升高。点播常见 2 秒左右；HLS/DASH 通常让 GOP 与切片时长对齐（如 2 秒切片 + 2 秒 GOP）。

**B 帧换“压缩率”，代价是“重排延迟”。** 30 fps 下，`-bf 3` 意味着编码器要等后面的 P 帧才能决定中间的 B 帧，解码端也要缓存若干帧后按 PTS 重排输出。常见的理论重排延迟约为连续 B 帧数（`bf = 3` 约 3 帧，即 100 ms）；若加上编码器前瞻（lookahead）与层级 B 帧，实际延迟还会更高。`-tune zerolatency` 会关闭 B 帧并缩短前瞻（不同版本/编码器具体项略有差异），是直播、会议、云游戏的常用开关；代价是同码率下压缩效率下降、码率略高。

> [!TIP]
> 不要把“重排延迟 = bf 帧”当成精确公式。解码器实际缓冲由码流的 `has_b_frames`、B 帧层级、编码端 lookahead 共同决定；`ffprobe -show_streams` 里的 `has_b_frames` 是一个可观察的参考值。工程上做端到端延迟预算时，用真实链路实测（编码器 + 网络 + 解码/渲染）比套公式可靠。

**常用组合速查**：

```bash
# 点播：质量优先，固定 2 秒 GOP（30fps -> 60 帧），允许 B 帧
ffmpeg -y -i in.mp4 -c:v libx264 -preset medium -crf 21 -g 60 -bf 3 -pix_fmt yuv420p out_vod.mp4

# 直播/会议：低延迟，禁用 B 帧与前瞻；码率受限时用 capped CRF 或 ABR
ffmpeg -y -i in.mp4 -c:v libx264 -preset veryfast -tune zerolatency -crf 23 \
  -maxrate 2500k -bufsize 5000k -g 60 -pix_fmt yuv420p out_live.mp4

# HLS 切片友好：固定 GOP、关闭场景切换关键帧，确保每个切片都从关键帧开始
ffmpeg -y -i in.mp4 -c:v libx264 -preset medium -crf 21 -g 60 -keyint_min 60 -sc_threshold 0 \
  -force_key_frames "expr:gte(t,n_forced*2)" -pix_fmt yuv420p out_hls.mp4
```

## 帧内预测与帧间运动补偿

### 帧内预测（Intra Prediction）

即便在完全孤立的 I 帧里，编码器也不是直接对原始像素做 DCT，而是利用**当前块上方和左侧已经重建完成的边界像素**，沿不同角度外推（复制或加权插值）出一个预测块，只对差值残差编码：

- **H.264**：亮度 4×4 块支持 **9 种模式**（DC 均值 + 8 个方向，每步约 22.5°），16×16 块支持 4 种模式（垂直、水平、DC、Plane 平面渐变）。
- **HEVC**：大幅细化到 **35 种模式**（DC、Planar + **33 种角度方向**），能贴合斜线屋檐、文字笔画边缘。
- **AV1**：扩展至 **56 种方向预测**，并新增面向屏幕文字/UI 的调色板模式（Palette）和帧内块复制（IBC）。

### 运动估计（ME）、运动矢量（MV）与亚像素精度

对于 P/B 帧，编码器在参考帧的搜索窗口里滑动比对，寻找与当前块 `C(x, y)` 最相似的参考块 `R(x + dx, y + dy)`。偏移量 `(dx, dy)` 即**运动矢量（Motion Vector, MV）**。

衡量“最相似”最常用无需开方、纯整数 SIMD 极快的**绝对误差和（SAD）**，或在变换域更贴近码率的 **SATD（Hadamard 变换后绝对误差和）**。真实编码器通常用菱形/六边形等快速搜索而不是全搜索，全搜索适合教学与离线参考。

但现代编码器不会盲目挑残差最小的 MV：如果一个远处的噪点块残差只少 1 个灰阶，却要多花 20 bit 去编码超长 MV，反而亏本。因此采用**率失真优化（RDO）**联合决策模式与运动矢量：

$$
J = D + \lambda R
$$

其中 `D` 是失真（SSD 或 SAD），`R` 是编码该模式、MV 与残差所需的总比特数，`λ` 是由量化参数 QP 决定的拉格朗日乘子（QP 越大、越追求省码率，`λ` 越大）。

**手算感受一下运动估计**：在 64×64 合成参考帧中取一个 16×16 块，令当前块由参考帧平移 `(dx=+5, dy=-3)` 并叠加轻微噪声。全搜索后：零位移 `(0,0)` 的 SAD 是 `6967`，找到的最佳 MV 是 `(5,-3)`、SAD 仅 `171`，平均每像素残差约 `0.67` 个灰阶。也就是说，只要把“这块内容来自哪里”用一个 MV 记下来，残差几乎归零；而 MV 本身只需几比特到十几比特——这就是时间冗余被消掉的过程。后面 Python 脚本会原样复现这组数字。

同时，物体在真实世界中的位移绝不会恰好是整数像素。H.264 与 HEVC 均支持**四分之一像素（1/4-pel）精度**：H.264 亮度用 6 抽头 FIR 插值半像素、再线性插值到 1/4 像素；HEVC 改用更长的亮度插值滤波器（8 抽头），色度另有插值。最终码流只需记录**预测运动矢量残差（MVD = MV - MVP）**与极小的预测残差，彻底消灭时间冗余。

<details>
<summary>数学推导（可选看）：SAD、RDO 与亚像素插值</summary>

**SAD 与 SATD。** 对 `N×N` 块，SAD 定义为逐像素绝对差之和：

$$
\operatorname{SAD}(\Delta x, \Delta y) = \sum_{i=0}^{N-1} \sum_{j=0}^{N-1} \left| C(x+i, y+j) - R(x+\Delta x+i, y+\Delta y+j) \right|
$$

SAD 只需加减与绝对值，适合 SIMD；SATD 先对差值块做 Hadamard 变换再取绝对值求和，更接近变换域编码后的残差码率，但计算更贵。实际编码器会结合两者：粗搜索用 SAD，精细决策用 SATD/RDO。

**RDO 的直观含义。** 编码一个块的代价 = 失真 + 比特开销。若只最小化 `D`，会选到残差小但 MV/模式编码很贵的候选；若只最小化 `R`，会选到几乎不写残差但画面全糊。于是用拉格朗日乘子把它们合成：

$$
J = D + \lambda R
$$

`λ` 由 QP 决定：QP 大（量化粗、码率贵）时 `λ` 大，编码器更愿意花失真换比特；QP 小（高画质）时 `λ` 小，更愿意花比特换失真。这正是“高码率档位倾向于复杂模式、低码率档位倾向于简单模式”的数学解释。`-preset` 影响的是搜索范围、候选模式数量与 RDO 的近似程度，而不是直接把画质目标改掉。

**1/4 像素插值。** 设半像素位置由 6 个整数像素加权求得（H.264 亮度 6 抽头），1/4 像素位置再由相邻半像素与整像素线性插值。这样运动矢量可以用 1/4 像素为单位表示，MV 的整数部分、分数部分分别编码。分数 MV 使运动补偿对轻微抖动、慢速平移和缩放更精准；代价是插值滤波增加计算量，也会引入轻微模糊。

</details>

## 二维 DCT、量化与去块滤波

残差块里依然散布着空间相关性。**二维离散余弦变换（2D DCT）**像一把棱镜，把空间域 `N×N` 的像素残差投影到频域：左上角 `F(0,0)` 是**直流系数（DC）**，代表整块平均亮度残差；越往右下角，水平/垂直频率越高（AC 交流系数）。对于自然图像残差，**绝大多数能量会塌缩到左上角极少数系数里**。

下面是本章最关键的一次手算。假设一个 4×4 块经变换后得到能量集中的系数矩阵 `F`，再按高频更粗的量化步长矩阵 `Q` 相除取整：

$$
F = \begin{bmatrix} 180 & 42 & 9 & 2 \\ 38 & -16 & 4 & 0 \\ 7 & 3 & -1 & 0 \\ 1 & 0 & 0 & 0 \end{bmatrix}, \quad
Q = \begin{bmatrix} 16 & 20 & 28 & 40 \\ 20 & 24 & 32 & 44 \\ 28 & 32 & 40 & 48 \\ 40 & 44 & 48 & 56 \end{bmatrix}
\implies Z = \begin{bmatrix} 11 & 2 & 0 & 0 \\ 2 & -1 & 0 & 0 \\ 0 & 0 & 0 & 0 \\ 0 & 0 & 0 & 0 \end{bmatrix}
$$

看结果：**16 个系数中足足 12 个直接变成了 0**。如果再沿着**之字形（Zig-Zag）**扫描路线把二维矩阵拉直成一维数组：

```text
[11, 2, 2, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
```

**末尾连续出现 11 个零！** 编码器只需记下“从这里往后全是 EOB（End of Block）”，就能用区区几个比特把整块画完。注意 `F` 不是凭空来的，它是残差经 DCT 得到的；`Z` 里的归零则完全由量化步长决定。

```svg
<!-- caption: 图 3-3：4×4 DCT 系数能量左上角集中、量化归零与 Zig-Zag 扫描一维化 -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-zz" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-step" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="220" rx="10" fill="var(--svg-bg)"/>

  <!-- Grid 1: DCT coefficients F -->
  <text x="118" y="28" fill="var(--svg-ink)" font-size="12.5" font-weight="bold" text-anchor="middle">1. DCT 频域系数 F</text>
  <g transform="translate(30, 42)" font-size="11.5" text-anchor="middle">
    <!-- Row 0 -->
    <rect x="0" y="0" width="44" height="36" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/><text x="22" y="22" fill="var(--svg-rose)" font-weight="bold">180</text>
    <rect x="44" y="0" width="44" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-border)"/><text x="66" y="22" fill="var(--svg-ink)">42</text>
    <rect x="88" y="0" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="110" y="22" fill="var(--svg-muted)">9</text>
    <rect x="132" y="0" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="154" y="22" fill="var(--svg-muted)">2</text>
    <!-- Row 1 -->
    <rect x="0" y="36" width="44" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-border)"/><text x="22" y="58" fill="var(--svg-ink)">38</text>
    <rect x="44" y="36" width="44" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-border)"/><text x="66" y="58" fill="var(--svg-ink)">-16</text>
    <rect x="88" y="36" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="110" y="58" fill="var(--svg-muted)">4</text>
    <rect x="132" y="36" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="154" y="58" fill="var(--svg-muted)">0</text>
    <!-- Row 2 -->
    <rect x="0" y="72" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="22" y="94" fill="var(--svg-muted)">7</text>
    <rect x="44" y="72" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="66" y="94" fill="var(--svg-muted)">3</text>
    <rect x="88" y="72" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="110" y="94" fill="var(--svg-muted)">-1</text>
    <rect x="132" y="72" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="154" y="94" fill="var(--svg-muted)">0</text>
    <!-- Row 3 -->
    <rect x="0" y="108" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="22" y="130" fill="var(--svg-muted)">1</text>
    <rect x="44" y="108" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="66" y="130" fill="var(--svg-muted)">0</text>
    <rect x="88" y="108" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="110" y="130" fill="var(--svg-muted)">0</text>
    <rect x="132" y="108" width="44" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="154" y="130" fill="var(--svg-muted)">0</text>
  </g>
  <text x="118" y="204" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">DC 与低频集中左上角</text>

  <!-- Arrow 1 -->
  <line x1="214" y1="114" x2="256" y2="114" stroke="var(--svg-muted)" stroke-width="1.6" marker-end="url(#arr-step)"/>
  <text x="235" y="104" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">÷ Q</text>

  <!-- Grid 2: Quantized Z + Zig-Zag overlay -->
  <text x="352" y="28" fill="var(--svg-ink)" font-size="12.5" font-weight="bold" text-anchor="middle">2. 量化取整 Z 与 Zig-Zag 扫描</text>
  <g transform="translate(264, 42)" font-size="12" text-anchor="middle">
    <!-- Row 0 -->
    <rect x="0" y="0" width="44" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="22" y="23" fill="var(--svg-green)" font-weight="bold">11</text>
    <rect x="44" y="0" width="44" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="66" y="23" fill="var(--svg-green)" font-weight="bold">2</text>
    <rect x="88" y="0" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="110" y="23" fill="var(--svg-muted)">0</text>
    <rect x="132" y="0" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="154" y="23" fill="var(--svg-muted)">0</text>
    <!-- Row 1 -->
    <rect x="0" y="36" width="44" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="22" y="59" fill="var(--svg-green)" font-weight="bold">2</text>
    <rect x="44" y="36" width="44" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="66" y="59" fill="var(--svg-green)" font-weight="bold">-1</text>
    <rect x="88" y="36" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="110" y="59" fill="var(--svg-muted)">0</text>
    <rect x="132" y="36" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="154" y="59" fill="var(--svg-muted)">0</text>
    <!-- Row 2 -->
    <rect x="0" y="72" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="22" y="95" fill="var(--svg-muted)">0</text>
    <rect x="44" y="72" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="66" y="95" fill="var(--svg-muted)">0</text>
    <rect x="88" y="72" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="110" y="95" fill="var(--svg-muted)">0</text>
    <rect x="132" y="72" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="154" y="95" fill="var(--svg-muted)">0</text>
    <!-- Row 3 -->
    <rect x="0" y="108" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="22" y="131" fill="var(--svg-muted)">0</text>
    <rect x="44" y="108" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="66" y="131" fill="var(--svg-muted)">0</text>
    <rect x="88" y="108" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="110" y="131" fill="var(--svg-muted)">0</text>
    <rect x="132" y="108" width="44" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="154" y="131" fill="var(--svg-muted)">0</text>
    <!-- Zig-zag path -->
    <polyline points="22,12 66,12 22,48 22,84 66,48 110,12 154,12 110,48 66,84 22,120 66,120 110,84 154,48 154,84 110,120 154,120" fill="none" stroke="var(--svg-accent)" stroke-width="1.5" opacity="0.72" marker-end="url(#arr-zz)"/>
  </g>
  <text x="352" y="204" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">75% 系数直接归零（稀疏化）</text>

  <!-- Arrow 2 -->
  <line x1="448" y1="114" x2="486" y2="114" stroke="var(--svg-muted)" stroke-width="1.6" marker-end="url(#arr-step)"/>
  <text x="467" y="104" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">展平</text>

  <!-- 1D sequence box -->
  <rect x="494" y="54" width="244" height="120" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="616" y="79" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">3. 一维序列 → 游程/熵编码</text>

  <rect x="510" y="96" width="110" height="34" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="565" y="117" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">11, 2, 2, 0, -1</text>

  <rect x="626" y="96" width="96" height="34" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-dasharray="4,2"/>
  <text x="674" y="117" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">0×11 (EOB)</text>

  <text x="616" y="154" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">仅前 5 项含非零能量，尾随长零串</text>
  <text x="616" y="204" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">H.264 整数 QP∈[0,51]：每+6 步长翻倍</text>
</svg>
```

在 H.264 中，全局量化参数 `QP` 在 `[0, 51]` 内控制量化步长，**QP 每增加 6，量化步长精确翻倍**（码率大致减半）：例如某处 `QP=22` 时 `Q_step=8`，则 `QP=28` 时约 `16`，`QP=34` 时约 `32`，`QP=40` 时约 `64`。反过来，把 `QP` 从 28 降到 22，步长减半，非零高频系数显著增多，自然复杂视频的码率通常会大幅上升（常见约 +70%~+100%，视内容而定）。

**CRF 与 QP 不是一回事**。H.264 的 QP 是编码器内部的量化参数；x264/libx264 的 `-crf`（Constant Rate Factor）是一个“目标质量”封装：编码器按帧/块复杂度动态调整 QP，让观感质量尽量恒定，而不是死守某个 QP 或码率。工程上的经验：

- `-crf 18~20`：高质量，文件明显更大，适合母版/归档/二次剪辑；`-crf 0` 是 x264 的无损模式（文件极大）。
- `-crf 21~24`：点播常用档，1080p 内容通常能兼顾体积与观感；默认值是 23。
- `-crf 26~30`：弱网/低码率/预览，细节和纹理容易糊，暗部可能出现色带。
- 直播如果既要控延迟又要控码率，常用 capped CRF（`-crf` 配合 `-maxrate` / `-bufsize`）或 ABR/VBV；纯 CRF 在复杂场景可能瞬时冲高码率。
- `-qp` 是固定 QP，通常只用于实验或特殊硬件场景；`-preset` 只改变编码速度/算法复杂度，不直接改变 CRF 这个质量目标，但在同一 CRF 下越慢的 preset 通常压缩效率更高、码率更低。

<details>
<summary>数学推导（可选看）：2D DCT、整数变换与量化归零</summary>

**2D DCT 定义。** 对 `N×N` 残差块，二维 DCT 把空间域投影到余弦基上：

$$
F(u, v) = \frac{2}{N} C(u) C(v) \sum_{x=0}^{N-1} \sum_{y=0}^{N-1} r(x, y)
\cos\!\left[\frac{(2x + 1) u \pi}{2N}\right]
\cos\!\left[\frac{(2y + 1) v \pi}{2N}\right]
$$

其中 `C(0) = 1/√2`，其余 `C(k) = 1`。基函数是一组正交的余弦波：`(u,v)` 越小，空间频率越低；`(0,0)` 是整块的平均（DC）。正交性保证能量守恒——变换本身不丢信息，只是把能量重新分布到不同频率上。

**为什么能量会集中。** 自然图像/残差在空间上高度相关，相邻像素变化平缓，因此信号的大部分能量落在低频基函数上；少数高频系数只描述边缘与噪声。正因为能量集中在左上角，后面的量化才能“按频率给不同粗细的步长”，把高频大量归零而不引起明显视觉损失。如果直接对原始像素做 DCT，像素幅值跨度大、方差高，中高频 AC 系数会铺满整个矩阵，难以归零——这也是“先预测、再对残差做变换”的根本原因。

**H.264 的整数近似。** H.264 抛弃了浮点余弦，改用纯整数移位即可完成的 4×4 近似整数变换：

$$
H = \begin{bmatrix} 1 & 1 & 1 & 1 \\ 2 & 1 & -1 & -2 \\ 1 & -1 & -1 & 1 \\ 1 & -2 & 2 & -1 \end{bmatrix}, \qquad Y = H X H^T
$$

它的行向量近似正交，配合后续的缩放/量化矩阵，可在整数域完成变换，彻底消除不同 CPU 平台上的浮点舍入差异（避免长期预测漂移）。HEVC 则在帧内 4×4 亮度块上额外引入整数 DST，更贴合帧内残差的统计特性。

**量化与稀疏。** 量化把每个系数除以对应的量化步长再四舍五入：

$$
Z(u, v) = \operatorname{round}\!\left(\frac{F(u, v)}{Q_{\text{step}}(u, v)}\right)
$$

高频步长更大（因为人眼对高频误差不敏感），于是高频系数很容易被舍入到 0。QP 与步长是近似指数关系：

$$
Q_{\text{step}} \propto 2^{(\text{QP} - 4)/6}
$$

QP 每加 6，`2^{6/6} = 2`，步长翻倍；每加 1，步长约变为原来的 `2^{1/6} ≈ 1.122`。反量化再用步长乘回去，得到的是 `F̂` 而不是原始 `F`，这个差距就是有损的来源。

**环路去块为什么在环内。** 分块独立量化后，相邻块在边界处可能出现不连续的阶跃。去块滤波器根据边界两侧像素梯度与边界强度（BS=0..4）判断“真边缘”还是“量化假块缝”：真边缘保留，假块缝做低通平滑。因为它作用在重建帧上、且重建帧会进入 DPB 作为后续 P/B 的参考，所以它既改善当前帧观感，也提升后续预测精度——这就是“环路内（in-loop）”的含义。HEVC 在此之上加入 SAO（样点自适应偏移）压制振铃，AV1 又加入 CDEF 与环路恢复滤波。

</details>

### 环路去块滤波（Deblocking Filter）

分块变换与独立量化会造成一个肉眼非常刺眼的副作用：**方块效应（Blocking Artifacts）**——相邻两个 4×4 或 16×16 块在交界处出现不连续的亮度阶跃。H.264 设计了置于重建环路内部的**自适应去块滤波器（DBF）**：它逐条检测块边界两侧像素梯度，根据 **Boundary Strength（BS = 0..4）** 区分“真边缘”（如黑衣边缘配白墙，不模糊）和“量化假块缝”（平滑梯度上的小阶跃，做低通平滑）。因为去块滤波后的图像直接进入 DPB 当参考帧，它不仅改善主观观感，还客观提升了后续 P/B 帧的预测精度（HEVC 还追加 **SAO 样点自适应偏移**，AV1 追加 CDEF 与 Loop Restoration 进一步压制振铃与色带）。

工程上要注意：去块滤波是**编码器/解码器共同遵守的环路工具**，不是“后期滤镜”。不要试图在播放端用锐化/模糊替代；调低码率导致块效应后，正确做法是提高码率/降低 CRF、调整 `-tune`，或在编码前做适度降噪，而不是指望播放器修。

## CABAC 熵编码与三大标准对比

量化后的残差系数、MV 与模式信息最后进入**无损熵编码器**。H.264 提供两档方案：低算力的 **CAVLC**（自适应变长编码，用于 Baseline Profile）和效率高出约 **10%~15%** 的 **CABAC**（Context-based Adaptive Binary Arithmetic Coding，Main/High Profile 标配）。CABAC 包含三步精密流水线：

1. **二值化（Binarization）**：把多值语法元素（如残差幅值 `11`、帧类型）映射成 0/1 比特串（Bins），常用一元码、截断莱斯码或指数哥伦布码。
2. **上下文建模（Context Modeling）**：依据**左邻块与上邻块的状态**挑选概率模型（例如相邻块几乎全是 0，则当前 bin 为 0 的预测概率可高达 0.95），并随已编码样本动态在线更新。
3. **二进制算术编码（Arithmetic Coding）**：不再像哈夫曼编码那样受制于“每个符号至少占 1 bit”，而是把整条 bin 序列映射为区间 `[0, 1)` 内的子区间。若当前 bin 概率 `p0 = 0.95`，输出一个 `0` 仅消耗约 `0.074 bit`——**用 1 个字节编码一百个高频零**不足为奇。

代价也很直观：CABAC 存在强前后状态依赖，很难大规模并行，这也是硬件解码器里专门设有独立 CABAC 引擎的原因。HEVC 用 WPP（波前并行处理）缓解并行问题；AV1 则引入基于 **rANS（非对称数系）** 的多符号算术编码器（一次编码最高 16 选 1 符号，比二值 CABAC 更易加速），但多符号 rANS 对随机访问与并行也有自己的工程取舍。

| 维度 | H.264 (AVC, 2003) | H.265 (HEVC, 2013) | AV1 (2018) |
| --- | --- | --- | --- |
| **最大编码块** | 16×16 宏块 | 64×64 CTU | 128×128 Superblock |
| **帧内预测角度** | 9 种（4×4 亮度） | 35 种 | 56 种 + Palette / IBC |
| **环路滤波** | DBF 去块 | DBF + SAO | DBF + CDEF + Loop Restoration |
| **熵编码** | CAVLC / CABAC | CABAC（WPP 并行） | 多符号 rANS |
| **同画质相对码率** | 基准 `100%` | 约 `50% ~ 65%` | 约 `35% ~ 50%` |
| **软编相对耗时** | 基准 `1x` | 约 `3x ~ 8x` | 约 `10x ~ 40x`（SVT-AV1 可压至 `3x~6x`） |
| **专利与生态** | 极佳，全平台硬解 | 良好，但存在多专利池费用 | 免版税，新一代芯片逐步普及硬解 |

> [!NOTE]
> 表中的码率与耗时为经验区间，随内容、分辨率、preset、编码器版本变化很大（例如 SVT-AV1 的 `preset` 跨度本身就很大）。做技术选型时，应当用自己业务素材做小规模对照，测 VMAF/SSIM、码率、编码耗时、首帧与延迟，而不是直接拿表格数字拍板。兼容性方面，H.264 仍是“兜底”格式；HEVC 在 4K/HDR 与苹果生态常见；AV1 适合新一代浏览器/移动端与带宽敏感场景。

<details>
<summary>数学推导（可选看）：算术编码、信息熵与 CABAC 的三步</summary>

**信息熵下界。** 对离散符号分布 `p_i`，单符号平均信息量（香农熵）为：

$$
H = -\sum_{i} p_i \log_2 p_i
$$

若 `0` 出现概率 0.95、`1` 出现 0.05，则：

$$
H = -0.95\log_2(0.95) - 0.05\log_2(0.05)
\approx 0.0703 + 0.2161 = 0.2864\ \text{bit/symbol}
$$

1000 个这样的符号理论最短编码约 286.4 bit（约 36 字节）。固定 1 bit 存储要 1000 bit；单个符号独立做哈夫曼编码也至少每个符号 1 bit，同样没有压缩效果。要让码长接近 0.2864 bit/symbol，必须跨符号联合编码，让“高概率符号”真正只花零点几比特——这正是算术编码做的事。

**算术编码的区间视角。** 维护当前区间 `[low, high)`，初始为 `[0, 1)`。每来一个符号，按它的概率把当前区间按比例切分，并把区间更新为对应子区间：

$$
\text{width}' = \text{width} \cdot p(\text{symbol}), \qquad
\text{bits} \approx -\log_2(\text{width}) = \sum_i -\log_2 p_i
$$

若某符号概率 `0.95`，它单独消耗 `-log2(0.95) ≈ 0.074 bit`；概率 `0.05` 的符号消耗 `-log2(0.05) ≈ 4.32 bit`。整个序列编码完后，区间宽度是各符号概率的乘积，所以总码长逼近 `-log2(width)`，也就是信息熵下界加上 1~2 个收尾比特。解码端只要拿到一个落在该区间的数，就能逐步反推符号序列。

**CABAC 与 CAVLC 的差距来源。** CAVLC 用变长码表+游程编码，整数码长、上下文简单、解码快；CABAC 用二值化 + 自适应上下文 + 算术编码，能逼近非整数码长并利用邻块相关性，代价是串行依赖和更高复杂度。H.264 的实测差距常在 10%~15% 量级（内容相关）；HEVC 的 CABAC 进一步引入更多上下文与 WPP 并行；AV1 的多符号 rANS 则试图在压缩率、并行度和实现复杂度之间取另一组平衡。

</details>

## 用 Python 实测 8×8 DCT 量化与运动估计 SAD

下面这份独立 Python 脚本手写了完整的 **8×8 正/反 2D DCT、JPEG 亮度量化矩阵压缩与稀疏率/PSNR 计算**，以及一个简单的 **16×16 宏块运动估计 SAD 全搜索**（验证能否找回人工注入的真实位移 `(dx=+5, dy=-3)`）。它只依赖标准库，保存为 `ch03_dct_me.py` 即可运行：

```python
import math


def dct_matrix(n: int = 8):
    M = []
    for k in range(n):
        alpha = math.sqrt(1.0 / n) if k == 0 else math.sqrt(2.0 / n)
        row = [alpha * math.cos((2 * x + 1) * k * math.pi / (2 * n)) for x in range(n)]
        M.append(row)
    return M


def matmul(A, B):
    n = len(A)
    return [[sum(A[i][k] * B[k][j] for k in range(n)) for j in range(n)] for i in range(n)]


def transpose(A):
    n = len(A)
    return [[A[j][i] for j in range(n)] for i in range(n)]


# 标准 JPEG 8x8 亮度量化表 (质量因子 ~50)
Q_LUMA = [
    [16, 11, 10, 16, 24, 40, 51, 61],
    [12, 12, 14, 19, 26, 58, 60, 55],
    [14, 13, 16, 24, 40, 57, 69, 56],
    [14, 17, 22, 29, 51, 87, 80, 62],
    [18, 22, 37, 56, 68, 109, 103, 77],
    [24, 35, 55, 64, 81, 104, 113, 92],
    [49, 64, 78, 87, 103, 121, 120, 101],
    [72, 92, 95, 98, 112, 100, 103, 99],
]


def test_dct_quant(q_scale: float = 1.0):
    # 构造带斜向渐变与轻微高频波纹的 8x8 亮度块（减去 128 中心化）
    block = [
        [round(128 + 38 * math.sin(0.35 * x + 0.25 * y) + 6 * ((x + y) % 2) - 3) - 128
         for x in range(8)]
        for y in range(8)
    ]
    C = dct_matrix(8)
    Ct = transpose(C)
    F = matmul(matmul(C, block), Ct)

    # 量化 & 反量化
    Z = [[round(F[r][c] / (Q_LUMA[r][c] * q_scale)) for c in range(8)] for r in range(8)]
    F_hat = [[Z[r][c] * (Q_LUMA[r][c] * q_scale) for c in range(8)] for r in range(8)]
    rec = matmul(matmul(Ct, F_hat), C)

    zeros = sum(1 for r in range(8) for c in range(8) if Z[r][c] == 0)
    mse = sum((block[r][c] - rec[r][c]) ** 2 for r in range(8) for c in range(8)) / 64.0
    psnr = 10.0 * math.log10((255.0 ** 2) / mse)
    return zeros, mse, psnr, Z


def block_me_sad():
    # 64x64 合成参考帧，当前帧某 16x16 宏块由参考帧平移 (dx=+5, dy=-3) 并叠加微弱噪声产生
    def ref_px(x: int, y: int) -> int:
        v = 128 + 60 * math.sin(x * 0.21) * math.cos(y * 0.17) + 25 * math.sin((x + y) * 0.13)
        return max(0, min(255, round(v)))

    ref = [[ref_px(x, y) for x in range(64)] for y in range(64)]
    cx, cy, true_dx, true_dy = 24, 24, 5, -3
    cur = [[max(0, min(255, ref[cy + true_dy + j][cx + true_dx + i] + ((i + j) % 3 - 1)))
            for i in range(16)] for j in range(16)]

    best_sad, best_mv = 10 ** 9, (0, 0)
    for dy in range(-8, 9):
        for dx in range(-8, 9):
            sad = sum(abs(cur[j][i] - ref[cy + dy + j][cx + dx + i])
                      for j in range(16) for i in range(16))
            if sad < best_sad:
                best_sad, best_mv = sad, (dx, dy)
    zero_sad = sum(abs(cur[j][i] - ref[cy + j][cx + i]) for j in range(16) for i in range(16))
    return best_mv, best_sad, zero_sad


if __name__ == "__main__":
    print("=== 8x8 DCT + 量化稀疏性与画质权衡 ===")
    for qs in (0.5, 1.0, 2.5):
        zeros, mse, psnr, _ = test_dct_quant(qs)
        print(f"  q_scale={qs:.1f} -> 零系数={zeros:2d}/64 ({zeros/64*100:5.1f}%), MSE={mse:6.2f}, PSNR={psnr:5.2f} dB")

    print("\n=== 16x16 块运动估计 SAD 搜索 ===")
    mv, best_sad, zero_sad = block_me_sad()
    print(f"  零位移 MV=(0,0)  SAD={zero_sad}")
    print(f"  最优匹配 MV={mv} SAD={best_sad} (残差平均每像素仅 {best_sad/256:.2f} 灰阶!)")
```

运行 `python ch03_dct_me.py`，预期输出如下（已在本机 CPython 实测；浮点末位可能随 Python 版本有 1e-12 级差异）：

```text
=== 8x8 DCT + 量化稀疏性与画质权衡 ===
  q_scale=0.5 -> 零系数=52/64 ( 81.2%), MSE= 11.20, PSNR=37.64 dB
  q_scale=1.0 -> 零系数=55/64 ( 85.9%), MSE= 15.62, PSNR=36.20 dB
  q_scale=2.5 -> 零系数=57/64 ( 89.1%), MSE= 23.10, PSNR=34.49 dB

=== 16x16 块运动估计 SAD 搜索 ===
  零位移 MV=(0,0)  SAD=6967
  最优匹配 MV=(5, -3) SAD=171 (残差平均每像素仅 0.67 灰阶!)
```

两个结论可以直接背下来：其一，量化步长越大（`q_scale` 从 0.5 到 2.5），零系数比例从 81.2% 升到 89.1%，MSE 上升、PSNR 下降——**压缩率与失真就是同一枚硬币的两面**；其二，运动估计用 SAD 全搜索准确找回了 `(5, -3)`，残差几乎消失，定量解释了时间冗余为什么能被消掉。

## 面试高频与速查

**Q：现代视频编码器主要消除哪四类冗余？各对应什么模块？**
A：空间冗余→帧内预测+变换；时间冗余→运动估计/补偿与 B 帧；视觉心理冗余→频率加权量化与心理视觉优化（量化是唯一有损环节）；统计冗余→Zig-Zag + 熵编码（CAVLC/CABAC/ANS）。此外还有环路去块/SAO/CDEF 等后处理提升参考帧质量。

**Q：为什么先做预测、再对残差做 DCT，而不是直接对原始像素做 DCT？**
A：原始像素幅值跨度大、方差高，能量分散，直接 DCT 后中高频系数很多，难以量化归零；并且单帧 2D DCT 完全无法利用时间相关性。先做帧内/帧间预测后，残差均值趋近 0、方差小一到两个数量级，能量高度集中，量化才能高效归零；静止块甚至可以直接用 Skip 模式。

**Q：QP 每加 6 会发生什么？CRF 和 QP 什么关系？**
A：H.264 的量化步长近似按 `2^{(QP-4)/6}` 增长，QP 加 6 步长翻倍，码率大致减半、失真上升。QP 是内部量化参数；CRF 是 x264 的质量目标模式，动态调整各帧 QP 以维持观感质量。`-crf` 越小质量越高、文件越大；`-preset` 主要影响编码速度与压缩效率，不直接改变质量目标。

**Q：B 帧为什么带来延迟？直播怎么降延迟？**
A：B 帧要参考未来的 P 帧，编码端得等后续帧、解码端要缓存后按 PTS 重排，因此有重排延迟（约 `bf` 帧，另加编码前瞻）。直播/会议/云游戏可设 `-tune zerolatency`（关闭 B 帧与前瞻）、`-bf 0`、减小 lookahead，并配合合适的 `-g` 与码率上限；代价是压缩效率下降、码率略升。

**Q：GOP 是长好还是短好？关键帧为什么影响码率和拖动？**
A：GOP 长，I 帧开销摊薄、同码率画质略好，但 Seek 回退远、丢包恢复慢、切片难对齐；GOP 短，随机访问与抗丢包好，但 I 帧占比升高、码率上升。点播常见 2 秒左右；HLS/DASH 让 GOP 与切片时长对齐；直播切片通常固定 GOP 并禁用场景切换关键帧（`-sc_threshold 0`）。

**Q：RDO 是什么？为什么编码器不选“残差最小”的运动矢量？**
A：RDO（率失真优化）最小化 `J = D + λR`，同时考虑失真和编码比特。残差最小的 MV 可能离预测 MV 很远，MV 本身要花很多比特编码；把 MV 的比特成本算进去，才可能选到真正划算的模式。`λ` 随 QP 增大而增大，码率越紧张越偏向省比特。

**Q：环路去块滤波为什么必须放在编码环路里？**
A：量化会让块边界出现假阶跃，重建帧如果直接当参考，后续 P/B 帧会继承并放大这些伪影。把去块放在重建环内，编解码双方对参考帧的处理一致，既能改善当前帧观感，也能提升后续预测精度。它根据边界强度区分真边缘与量化块缝，不是无脑模糊。

**Q：CAVLC 和 CABAC 有什么区别？为什么算术编码能更省？**
A：CAVLC 用变长码表+游程，整数码长、并行友好但效率一般；CABAC 先二值化，再按邻块上下文自适应估计概率，最后用算术编码把整个比特序列映射到区间，能逼近非整数码长，H.264 中通常省 10%~15% 码率（内容相关）。代价是串行依赖强、硬件实现复杂；HEVC/AV1 用 WPP、多符号 rANS 等方式改善并行。

**Q：H.264、HEVC、AV1 怎么选？**
A：先看兼容性与硬解：H.264 是兜底与直播默认；HEVC 在 4K/HDR、苹果生态与部分监控场景常用，但要考虑专利与老设备；AV1 免版税、同画质码率最低，适合新一代浏览器/移动端与带宽敏感点播，但软编耗时长、设备支持参差。最终用业务素材实测码率、VMAF/SSIM、编码耗时、延迟与兼容性再定。

**Q：线上出现马赛克/花屏/色带/卡顿，怎么快速分类？**
A：先看是“持续存在”还是“从某点开始”：持续糊/色带多与码率/CRF、量化、8 bit、暗部有关；从某帧开始花屏/绿屏，优先怀疑丢包、缺关键帧、参考链断裂或文件损坏；拖动先糊后清多与 Open GOP、非 IDR 起点、GOP 过长有关；延迟高查 B 帧、lookahead、preset 与缓冲；码率异常查 `-crf/-maxrate/-bufsize`、内容噪声与 preset。用 ffprobe 看帧型、首包时间戳，用编码日志看 QP 与帧型分布。

**一句话记住：**

- **预测去冗余，变换聚能量，量化丢信息，熵编码省比特**；量化是唯一有损环节。
- QP 加 6 步长翻倍；CRF 越小画质越高、文件越大；preset 主要影响速度与压缩效率。
- B 帧换压缩率、欠延迟；直播要低延迟就 `-tune zerolatency`、`-bf 0`。
- 编码器里必须有重建环，否则误差滚雪球；参考帧必须编解码一致。
- 故障分流：**持续糊/色带 → 码率与量化；突然花屏 → 丢包、参考链、文件损坏；延迟 → B 帧与前瞻；码率失控 → 内容噪声与码控参数**。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 暗部渐变墙面/夜空出现**一圈圈水波纹色带（Color Banding）** | 8 bit 量化步长过粗 + 缺少抖动，平滑梯度被归零合并成大块等值阶梯 | 升到 10 bit 编码（`yuv420p10le`），或提高暗部码率分配（如 `-x264-params aq-mode=3`）并适当降低 CRF；源头噪声可保留少量颗粒或编码前加抖动 |
| 直播/实时通话**画面延迟莫名高出 100~300 ms** | 默认开启 B 帧与编码前瞻，解码器要缓存未来参考帧才能重排输出 | 低延迟场景设置 `-bf 0 -tune zerolatency`，必要时进一步减小 `rc-lookahead`；确认 `-preset` 不是过慢的档位，并检查 `has_b_frames` |
| 拖动进度条时**先出现半秒严重马赛克再突然清晰** | Open GOP 中新片段首帧不是严格 IDR，或解码器从非关键帧开始强解；GOP 过长 | 转码切片时固定 GOP 并要求闭合 GOP（如 `-g 60 -keyint_min 60 -sc_threshold 0 -flags +cgop`），验证首帧为 IDR；客户端 Seek 逻辑对齐关键帧 |
| 快速平移、雪花噪点画面下**码率飙升却依然糊成一片** | 高频随机噪点经 DCT 无法集中能量，量化前系数均匀铺满全频带；CRF 对复杂/噪声内容会推高码率 | 编码前做轻度时域/空域降噪（如 `hqdn3d`），或对噪声内容放宽 CRF/使用 capped CRF；别把噪点当细节硬保 |
| 编码端与解码端长时间播放后**画面逐渐花屏裂开** | 自研编码器省去重建环，误用原始帧而非反量化重建帧作参考；或硬件/软件参考帧不一致 | 严格保证编码器预测模块只读取经 `Q⁻¹ + T⁻¹ + DBF` 后的 DPB 帧；参考帧格式、profile/level 保持一致 |
| 直播**首帧慢、拖动卡** | GOP 过长、关键帧太少；或 HLS 切片边界未对齐关键帧 | 缩短 GOP/增加关键帧；让切片时长是 GOP 的整数倍，并用 `-force_key_frames` 强制边界关键帧 |
| 转码后**文件比预期大很多** | CRF 过低；`-tune grain` 或高 `aq-mode` 保留过多噪点；误用高码率 CBR/ABR；`-b:v` 设得过高；分辨率/帧率没降 | 先看实际码率与各帧型占比，再调 CRF/preset；对弱网场景降低分辨率/帧率；比较 `-crf` 与目标码率方案的取舍 |
| 编码后**皮肤发蜡、纹理糊成一片** | CRF 过高、降噪过重、缩放后再锐化、或 preset 过快去掉了太多细节；也可能是 8 bit + 低码率 | 降低 CRF、改用更慢 preset 或更好编码器；对比 VMAF/SSIM 与主观观感；保留源分辨率，不要盲目降码率 |
| 编码报错 `width not divisible by 2` / `height not divisible by 2` | yuv420p 要求宽高为偶数（很多编码器进一步要求对齐） | 用 `scale=trunc(iw/2)*2:trunc(ih/2)*2`；或改用 4:4:4（兼容性差）；同时检查 SAR 与裁剪 |
| 硬件编码（NVENC/QSV/VideoToolbox）画质明显差于 `libx264`/`libx265` | 硬件编码器码控/预设/工具集与软件不同，低码率下更明显；部分硬编不支持 B 帧/某些工具 | 提高码率或调整硬编 preset/quality 参数；关键场景用软件编码或两段式；上线前用业务素材对比 VMAF/SSIM |
| 老设备/浏览器无法播放 HEVC/AV1 文件 | 设备/浏览器不支持该编码或对应 profile/level；硬解能力不同 | 提供 H.264 兜底或转码分支；检查 `profile`、`level`、`pix_fmt`；用 `ffprobe` 与目标设备实测，别只看桌面 Chrome |
| 转码后**音画不同步、开头几帧错位** | B 帧重排 + 起始负时间戳处理不当；`-c copy` 裁剪吸附关键帧；音频 priming | 精确剪裁用重编码；检查 `-avoid_negative_ts`、`-copyts` 与 `-ss` 位置；用 ffprobe 看首包 PTS/DTS 与 `start_time` |
| 以为 `-g 60` 就是“每 60 秒一个关键帧” | 单位是帧不是秒；帧率变化后间隔随之变化 | 记住 `GOP 秒数 = g / fps`；30 fps 下 `-g 60` 是 2 秒；HLS 切片要按实际帧率换算 |

### 排错命令与定位步骤

**第 1 步：先看文件与参数，确认“它到底是什么码流”。**

```bash
ffprobe -v error -show_entries format=format_name,duration,bit_rate,size:stream=index,codec_type,codec_name,profile,level,width,height,pix_fmt,r_frame_rate,has_b_frames -of default=noprint_wrappers=1 in.mp4
```

重点看：`codec_name`、`profile/level`、`pix_fmt`、`has_b_frames`、`r_frame_rate`、`bit_rate`。先确认是不是“用 H.264 播了一个 HEVC 文件”或“像素格式/level 不兼容”，再谈画质。

**第 2 步：统计帧型与关键帧分布，验证 GOP 与 B 帧行为。** `-show_frames` 能给出每帧的 `pict_type`、`key_frame`、`pkt_size`，适合定位“开头为什么没有关键帧”：

```bash
# 前 30 帧的帧型序列（I/P/B）；nk=1 只输出值，tr 去掉换行后拼成一行
ffprobe -v error -select_streams v:0 -read_intervals "%+#30" \
  -show_entries frame=pict_type -of default=nw=1:nk=1 in.mp4 | tr -d '\n'; echo
# 所有关键帧的时间点与包大小（flags 以 K 开头），用来核对 GOP 间隔
ffprobe -v error -select_streams v:0 -show_entries packet=pts_time,size,flags -of csv=p=0 in.mp4 \
  | awk -F, '$3 ~ /^K/ {print $1, $2}'
```

对 2 秒 GOP 的 30 fps 素材，第二条命令应输出类似 `0.000000 24347`、`2.000000 30684`、`4.000000 30261` 的关键帧列表（FFmpeg 7.1 实测，字节数随内容变化）。如果关键帧间隔远大于预期，检查 `-g`、`-keyint_min`、`-sc_threshold`、`-force_key_frames` 是否被其他选项覆盖；如果开头没有关键帧，检查 `-ss` 与 `-c copy` 是否把起点切到了非关键帧。

**第 3 步：完整解码一遍，区分“码流坏”与“码率低”。** 画质糊但解码无报错，通常是码率/量化问题；解码报错、局部绿屏/花屏，优先查码流损坏或参考帧缺失：

```bash
ffmpeg -v error -i in.mp4 -f null -
# 无输出说明解码顺利；出现 "Invalid NAL unit"、"error while decoding MB"、"concealing" 等
# 要优先怀疑丢包、文件截断、参考帧缺失或硬件/软件不匹配
```

**第 4 步：让编码器自己交代参数与码率。** `libx264` 在 info 日志里会打印 profile、帧型数量、QP 与码率统计，是判断 “CRF 是否生效、B 帧有没有被关掉、preset 是否被覆盖” 的第一手证据：

```bash
ffmpeg -y -v info -i in.mp4 -c:v libx264 -preset medium -crf 23 -g 60 -bf 3 -pix_fmt yuv420p -f null - 2>&1 \
  | grep -E "profile|frame [IPB]:|kb/s|QP"
# 关注：frame I/P/B 的数量、平均 QP、实际 kb/s；与 ffprobe 的 bit_rate 对照
```

**第 5 步：做“同源、单变量”的小实验与质量度量。** 改一个参数（CRF、preset、GOP、B 帧）编 5~10 秒，比较文件大小、PSNR/SSIM 与主观观感；不要一次改五个参数。PSNR/SSIM 需要同分辨率、同帧数、同像素格式，第一个输入是失真视频，第二个是参考视频：

```bash
# 先用无损参考（crf=0）当基准；再把待测视频与它比较
ffmpeg -y -v error -i ref_1080p.mp4 -c:v libx264 -preset ultrafast -crf 0 ref_lossless.mp4
ffmpeg -hide_banner -i test_crf23.mp4 -i ref_lossless.mp4 -lavfi "[0:v][1:v]ssim" -f null - 2>&1 | grep "SSIM"
ffmpeg -hide_banner -i test_crf23.mp4 -i ref_lossless.mp4 -lavfi "[0:v][1:v]psnr" -f null - 2>&1 | grep "PSNR"
```

**第 6 步：测端到端延迟与首帧。** 直播/会议场景不要只算公式：在编码端打时间戳、在解码渲染端打时间戳，或用带时间码的测试源做端到端测量；同时看 `has_b_frames`、编码 lookahead、网络抖动与播放器缓冲。把“编码延迟、传输、解码、渲染/缓冲”拆开记录，才能知道该关 B 帧还是该调播放器缓冲。

**监控指标**：输出码率与峰值码率、QP 分布、I/P/B 帧占比、关键帧间隔、编码耗时与速度（fps）、队列/延迟、解码错误数、卡顿率、VMAF/SSIM（离线）。出现“码率涨了但画质没涨”时，先看帧型占比与内容噪声，再看码控参数。

### 工程实践建议

- **VOD 起步配方**：`-c:v libx264 -preset medium -crf 20~23 -pix_fmt yuv420p -g 60 -bf 3 -movflags +faststart`；先用默认值跑通，再按码率/画质/耗时调一到两个参数。
- **直播配方**：`-preset veryfast/faster -tune zerolatency -g 2*fps -bf 0`，加 `-maxrate/-bufsize` 控峰值；不要直接照抄点播参数。
- **GOP 与切片对齐**：HLS/DASH 让 GOP 与切片时长成整数倍；用 `-force_key_frames` 或固定 `-g` 保证边界；提交前用 ffprobe 检查关键帧时间点。
- **按“内容”选参数**：动画（`-tune animation`）、电影（`-tune film`）、噪点/颗粒（`-tune grain`，注意码率）、静态图视频（`-tune stillimage`）；先用业务素材跑对照。
- **别盲目追新**：H.264 兼容性最好；HEVC/AV1 上线前做设备矩阵与兜底策略；硬件编码要实测画质，不要只看编码速度。
- **质量验证**：用 VMAF/SSIM 加人工看片；尤其关注暗部、肤色、快速运动、文字/UI 与细小纹理。8 bit 暗部色带可考虑 10 bit 或降 CRF/AQ 优化。
- **避免反复重编码**：每次有损编码都累积失真；能保留母版就保留，剪辑/合成尽量在高质量中间片或无损/高码率素材上做。
- **记录版本与参数**：编码器版本、`preset`、`crf`、`g`、`bf`、`tune`、像素格式写进任务元数据；升级 FFmpeg/x264 后做回归对比。
- **不要用黑盒“优化”替代排查**：码率高先看内容与帧型，再调 CRF；花屏先看码流与关键帧，再换编码器。

## 实战小任务

**任务：做一次“CRF × B 帧”编码参数对照实验（约 20 分钟）**

**目标**：从同一段合成视频生成无损参考，编码三档 CRF（18/23/28，`-bf 3`）与一档低延迟（`-tune zerolatency`，`-bf 0`）；写一个 Python 脚本统计每档的文件大小、PSNR、B 帧数量，并自动断言“CRF 越低文件越大、PSNR 越高；低延迟档没有 B 帧”。

**步骤**：

1. 准备目录与 6 秒 720p 测试源，先生成无损参考：

```bash
mkdir -p ffmpeg-lab && cd ffmpeg-lab
ffmpeg -y -v error -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=6" \
  -c:v libx264 -preset ultrafast -crf 0 -pix_fmt yuv420p ref.mp4
```

2. 生成四档待测视频（三档固定 GOP=60、允许 3 个 B 帧；一档低延迟）：

```bash
for crf in 18 23 28; do
  ffmpeg -y -v error -i ref.mp4 -c:v libx264 -preset medium -crf $crf -g 60 -bf 3 \
    -pix_fmt yuv420p crf$crf.mp4
done
ffmpeg -y -v error -i ref.mp4 -c:v libx264 -preset veryfast -crf 23 -g 60 -bf 0 \
  -tune zerolatency -pix_fmt yuv420p lowlat.mp4
```

3. 保存分析脚本 `compare_enc.py`（默认只打印断言结果，加 `--verbose` 才打印具体数值）：

```python
import os
import re
import subprocess
import sys

REF = "ref.mp4"
VARIANTS = ["crf18.mp4", "crf23.mp4", "crf28.mp4", "lowlat.mp4"]


def b_frames(path: str) -> int:
    """用 ffprobe 统计视频帧中的 B 帧数量；pict_type 在帧级输出为 I/P/B"""
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "frame=pict_type", "-of", "csv=p=0", path],
        text=True,
    )
    return out.split().count("B")


def psnr(path: str) -> float:
    """以无损 ref.mp4 为参考，调用 FFmpeg psnr 滤镜并解析 average 字段"""
    p = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", path, "-i", REF,
         "-lavfi", "[0:v][1:v]psnr", "-f", "null", "-"],
        capture_output=True, text=True,
    )
    m = re.search(r"average:([0-9.]+)", p.stderr)
    if not m:
        raise RuntimeError("cannot parse PSNR: " + p.stderr[-500:])
    return float(m.group(1))


def main() -> int:
    sizes = {v: os.path.getsize(v) for v in VARIANTS}
    psnrs = {v: psnr(v) for v in VARIANTS}
    bcounts = {v: b_frames(v) for v in VARIANTS}

    ok_size = sizes["crf18.mp4"] > sizes["crf23.mp4"] > sizes["crf28.mp4"]
    ok_psnr = psnrs["crf18.mp4"] > psnrs["crf23.mp4"] > psnrs["crf28.mp4"]
    ok_b = bcounts["crf23.mp4"] > 0 and bcounts["lowlat.mp4"] == 0

    if "--verbose" in sys.argv:
        print("sizes(KB):", {k: round(v / 1024, 1) for k, v in sizes.items()})
        print("psnr(dB): ", {k: round(v, 2) for k, v in psnrs.items()})
        print("B-frames: ", bcounts)

    print("[1/3] CRF 越低文件越大 (crf18 > crf23 > crf28):", "PASS" if ok_size else "FAIL")
    print("[2/3] CRF 越低 PSNR 越高 (crf18 > crf23 > crf28):", "PASS" if ok_psnr else "FAIL")
    print("[3/3] B 帧：crf23 > 0 且 lowlat == 0:          ", "PASS" if ok_b else "FAIL")
    all_ok = ok_size and ok_psnr and ok_b
    print("ALL PASS" if all_ok else "ALL FAIL")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
```

4. 运行：

```bash
python compare_enc.py
# 想看具体大小/PSNR/B 帧数量时：
python compare_enc.py --verbose
```

**预期输出**：

```text
[1/3] CRF 越低文件越大 (crf18 > crf23 > crf28): PASS
[2/3] CRF 越低 PSNR 越高 (crf18 > crf23 > crf28): PASS
[3/3] B 帧：crf23 > 0 且 lowlat == 0:           PASS
ALL PASS
```

具体文件大小与 PSNR 数值随 FFmpeg/x264 版本和素材变化，不要求逐字节一致；`--verbose` 会打印它们，便于你观察差距。

**验收标准**：

- 四条命令都成功生成文件，`ref.mp4` 为无损参考（`-crf 0`，文件明显大于其他档）。
- 三个断言全部 PASS：大小排序、PSNR 排序、B 帧断言。
- 用 `ffprobe -show_frames` 或 `--verbose` 能解释 `lowlat.mp4` 的 B 帧数为 0；把 `lowlat` 的 `-tune zerolatency -bf 0` 去掉后重跑，断言应能变成 FAIL（或 `B-frames` 明显增加）。
- 记录 `--verbose` 输出，口头解释“为什么 CRF 18 又大又清楚、CRF 28 又小又糊”。

**可选扩展**：

- 把 `-preset medium` 改成 `ultrafast` / `slow`，比较同 CRF 下的文件大小与编码耗时，验证“更慢通常压缩效率更高”。
- 增加 `-g 30` 与 `-g 120` 两档，统计关键帧数量与首帧/Seek 体验，验证 GOP 与码率/随机访问的取舍。
- 把低延迟档的 `-g 60` 改成 `-g 30`，统计关键帧占比与码率变化；或给 `crf23` 加 `-maxrate 1500k -bufsize 3000k`，观察峰值码率约束对画质的影响。
- 用 10 bit（`-pix_fmt yuv420p10le`）重编暗场渐变素材，比较色带改善与兼容性代价。

## 本章小结

- **编码骨架**：预测去空间/时间冗余，变换聚能量，量化丢信息（唯一有损环节），熵编码省比特，环路滤波修块效应；编码器必须内嵌重建环，保证参考帧比特级一致，防止漂移。
- **帧与顺序**：I 帧随机访问、P 帧单向参考、B 帧双向参考但带来重排延迟；IDR 清空参考缓冲，适合 Seek/切片；DTS 单调递增、PTS 可跳变。GOP 长度 = `g / fps`。
- **参数取舍**：QP 每 +6 步长翻倍；CRF 是质量目标，越小文件越大；preset 影响速度与压缩效率；`-g` 换随机访问与码率；`-bf` 换压缩率与延迟；`-tune zerolatency` 用压缩效率换低延迟。
- **量化与失真**：DCT 把能量集中到左上角，高频步长更大，大量系数归零后靠 Zig-Zag + 熵编码压缩；QP 越大码率越低、失真越大。CRF 下暗部/噪点/快速运动最容易出问题。
- **排错路径**：先看 `ffprobe` 的 profile/level/pix_fmt/has_b_frames/bit_rate → 再统计帧型与关键帧 → 完整解码分流“码流坏/码率低” → 看编码日志与单变量实验 → 用 PSNR/SSIM 和主观观感验证。
- **选型原则**：H.264 兼容兜底，HEVC 适合 4K/HDR 与部分生态，AV1 省码率但看设备支持；硬件编码先实测画质；业务素材 + 指标 + 兼容矩阵，比表格数字可靠。

## 动手练习与思考题

**练习 1（QP 与步长指数关系）**：在 H.264 中，已知 `QP = 22` 时的某处量化步长为 `Q_step = 8`。请问 `QP = 28`、`QP = 34` 和 `QP = 40` 时对应的步长大约分别是多少？如果某画质敏感段落把 `QP` 从 28 降到 22，大致会带来什么码率变化？

<details>
<summary>参考答案与解题思路</summary>

依据 H.264 量化指数规则 `Q_step(QP + 6) = 2 · Q_step(QP)`：

- `QP = 28`：`16`
- `QP = 34`：`32`
- `QP = 40`：`64`

将 `QP` 从 28 降到 22，量化步长直接减半，留下的非零高频系数显著增多；对于自然复杂视频，输出码率通常大约翻倍（经验约 +70% ~ +100%，内容相关），画面细节锐利度上升，噪声颗粒也会被更多保留。如果只想改善暗部/纹理而不是全局提码率，可优先试 AQ 优化、降噪或局部码率分配。

</details>

**练习 2（GOP 延迟计算）**：一段 30 fps 的 H.264 视频，编码参数设为 `bf = 3` 且未启用多帧前瞻以外的额外延迟。仅从 B 帧重排（显示顺序 vs 解码顺序）角度计算，为了让解码器持续平滑输出，**最少**需要引入多少毫秒的缓冲延迟？如果改为 `bf = 0`（IPPP...）呢？再说明实际端到端延迟还要额外考虑哪些因素。

<details>
<summary>参考答案与解题思路</summary>

30 fps 下每帧间隔约 `1000 / 30 ≈ 33.33 ms`。以 `I0 P4 B1 B2 B3` 到达为例，解码顺序与显示顺序不同：至少需要覆盖约 `bf = 3` 个帧槽位的重排缓冲，理论最小重排延迟约：

$$
D_{\text{reorder}} \approx 3 \times 33.33\ \text{ms} = 100\ \text{ms}
$$

实际工程中按 `3~4` 帧估计更稳妥：`ffprobe -show_streams` 的 `has_b_frames`、B 帧金字塔层级、编码器 lookahead（常再加数帧）、解码器输出缓冲与渲染队列都会叠加；端到端还要加编码前瞻（约 `bf` 帧或更多）、网络抖动、播放器缓冲。注：本次 FFmpeg 7.1、`-bf 3` 实测写出的 `has_b_frames` 为 2（不同 x264 配置/版本可能为 2~3），说明“重排深度”与 B 帧金字塔和编码顺序有关；面试回答“理论约 bf 帧、工程按 3~4 帧预留，并可用 ffprobe 实测”最稳妥。改为 `bf = 0` 后编码顺序与显示顺序一致，重排延迟降为 0；若配合 `-tune zerolatency` 关闭 lookahead，端到端延迟可再降，代价是压缩效率下降。

</details>

**练习 3（为什么不能直接对原像素做 DCT？）**：为什么视频编码器要先减去预测块得到残差，再对残差做 DCT，而不是直接对 I/P/B 的原始像素做 DCT 变换？

<details>
<summary>参考答案与解题思路</summary>

两个核心原因：

1. **能量集中度天差地别**：原始像素幅值跨度大（0~255）、方差高，直接 DCT 会产生大量难以归零的中高频 AC 系数。经过帧内预测或运动补偿后，残差块均值趋近 0、绝大多数像素落在很小的范围内，方差降低一到两个数量级，量化后高频系数大量归零，熵编码效率高得多。
2. **时间冗余无法靠单帧 2D DCT 消除**：二维 DCT 只处理单帧内的空间相关性。如果画面静止 10 秒，逐帧 2D DCT 等于把同一张图反复编码 300 次；运动补偿把时间上的相似性直接抵消成近零残差，静止块甚至可以触发 Skip 模式（只花极少比特表示“照抄参考帧”）。

补充：变换本身是可逆的、不省比特；真正省比特的是“残差能量集中 + 量化归零 + 熵编码”这条组合拳。

</details>

**练习 4（算术编码信息熵下界计算）**：假设一段二值比特串包含 1000 个符号，其中 `0` 出现 950 次（`p0 = 0.95`），`1` 出现 50 次（`p1 = 0.05`）。请计算香农信息熵 `H` 与理论最短总比特数，并对比“逐符号固定 1 bit 存储”与“简单哈夫曼编码”的局限。

<details>
<summary>参考答案与解题思路</summary>

单符号香农信息熵：

$$
H = -0.95 \log_2(0.95) - 0.05 \log_2(0.05) \approx 0.0703 + 0.2161 = 0.2864\ \text{bit/symbol}
$$

1000 个符号的理论最短总长度约 `286.4 bit`（约 36 字节）。固定 1 bit 需要 1000 bit；单个符号独立做哈夫曼编码时，每个符号至少分配 1 bit 整数码长，同样需要 1000 bit，没有压缩效果。算术编码把整条序列联合映射到 `[0, 1)` 的子区间，可以逼近非整数的 `0.2864 bit/symbol`，总码长只比理论值多 1~2 个收尾比特。CABAC 在 H.264 中先做二值化，再用上下文概率驱动二进制算术编码，正是为了吃到这部分非整数码长的收益。

</details>
