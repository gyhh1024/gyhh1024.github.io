---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 7
series_title: 计算机组成原理
tags: [计算机组成原理, Cache, DRAM, 局部性, AMAT, MESI, 伪共享]
title: 计算机组成原理 07 · 存储器层次、DRAM 与 Cache 底层机制
summary: 从程序员视角吃透 Cache：会拆地址三段、会算 AMAT，能用 C 模拟器复现行/列访问差异，用 perf 定位缓存缺失与伪共享，面试能讲清 3C、写回策略与 MESI。
---

## 本章目标与前置知识

第 6 章结尾我们亲眼目睹：即便 AVX2 算力暴增 8 倍，一旦数组超出片上缓存，性能仍会被死死按在 **DRAM 内存墙（Memory Wall）**上——CPU 算一次加法只需 **0.3 ns**，而跑一趟主存 DRAM 却要干等 **60~100 ns**（相差 200 多拍）。解决这道鸿沟的唯一武器是利用**局部性原理**搭起的多级存储器层次结构。学完本章，你应当能够：

- 能解释 6T SRAM 与 1T1C DRAM 的物理差异，说清 DRAM 为什么慢、为什么要刷新、为什么顺序访问比随机访问快。
- 能熟练拆分物理地址的 `Tag | Set Index | Block Offset` 位宽，手工算出任意 Cache 的组数、标记位，并说清 3C 缺失各怎么缓解。
- 能算清 LRU/PLRU 与写回（Write-Back + Dirty）/写直达（Write-Through）的取舍，能定量计算多层 Cache 的 AMAT。
- 能用 MESI 四态状态机追踪多核一致性，定位并修复多线程代码里的**伪共享（False Sharing）**。
- 能读懂并修改可配置参数（容量、块大小、相联度、LRU、写回）的 C 语言 Cache 模拟器，用 `perf` 和矩阵遍历/分块实验验证局部性。
- 面试能答清：地址拆分、AMAT、3C、写策略、LRU vs PLRU、MESI 状态迁移、伪共享的发现与修复。

**前置知识**：第 1 章的二进制位宽与延迟概念；第 5 章哈佛 L1 I/D-Cache 与流水线停顿概念；会写 C 或 Python，能在 Linux 上跑 `perf`/`gcc` 更佳。

## 程序员视角：这章用在哪

缓存是“为什么同样的算法，换个循环顺序、换个数据布局就快几倍”的底层答案。后端做数据库、缓存服务、检索时，行存/列存、索引页、buffer pool、工作集大小，本质上都是在和 Cache/DRAM 打交道；客户端和游戏里，实体组件系统（ECS）追求连续内存、渲染管线按行处理纹理，都是为了把空间局部性吃满；音视频、图像、推理引擎的 weight/frame 布局也遵循同一套逻辑。你几乎不会手写 Cache，但你会不断做“数据结构怎么排、循环怎么遍历、多线程变量怎么放”的决定，这些决定直接体现在 `cache-misses` 和墙钟时间上。

多线程场景更隐蔽：两个线程各自累加“完全无关”的计数器，逻辑上零共享，物理上却可能挤在同一条 64 字节缓存行里，导致缓存行在核心之间来回弹，四核比单核还慢。这类问题用普通 profiler 往往看不出来，需要 `perf c2c`、硬件计数器或按缓存行隔离变量来验证。Java 的 `@Contended`、Go 运行时的 cache line padding、C++ 的 `alignas(64)`，都是把这条知识写进工程实践的产物。面试里，Cache 地址拆分、AMAT、3C、MESI 和伪共享几乎是体系结构/后端/并发岗位的必问组合；答得出“E 状态为什么重要”“写回什么时候写内存”，比背状态表更有区分度。

可以先跳过的细节：6T SRAM 的晶体管级电路、DRAM 的 RAS/CAS 具体时序参数、MESI 各总线事务的硬件编码、Tree-PLRU 的位图实现。第一轮先把手算地址拆分、AMAT 账本、写策略与 MESI 状态迁移弄熟，再配合 C 模拟器做实验；这些细节调到需要时再展开。

- **后端/数据库/检索**：工作集、行存 vs 列存、索引局部性、缓存行对齐；等价查询的耗时差异可能来自访存模式。
- **客户端/游戏/图形**：ECS/SoA 数据布局、纹理按行访问、对象池；减少指针追逐和随机访存比换语言更有效。
- **音视频/AI 推理**：帧缓冲、卷积/矩阵乘的分块与重排、权重量化后的布局；内存带宽常常比峰值算力更早成为瓶颈。
- **多线程/并发**：每线程计数器填充、锁粒度、无锁队列的 head/tail 分线；`alignas(64)`、线程本地聚合。
- **面试**：地址拆分、AMAT、3C、写策略、MESI、伪共享，是“是否真的理解存储层次”的照妖镜。

## 存储器金字塔：SRAM 与 DRAM 的物理宿命

如果全用最快的存储器造 32 GB 内存，芯片成本足以买下一栋别墅；如果全用最便宜的存储器，CPU 一辈子都在等数据。因此计算机搭出了一座从快到慢、从贵到廉的金字塔：

| 层级 | 介质技术 | 典型容量（每核/系统） | 访问延迟 | 典型角色 |
| --- | --- | :---: | :---: | --- |
| 寄存器堆 | 多端口 DFF | 数百 B ~ KB | 0.25~0.5 ns (1 拍) | 运算操作数暂存 |
| L1 I/D-Cache | 6T SRAM | 32~64 KB / 核 | ~1 ns (3~4 拍) | 指令/数据一级缓存 |
| L2 Cache | 6T SRAM | 256 KB~2 MB / 核 | ~3~5 ns (10~14 拍) | 核内私有统一缓存 |
| L3 Cache (LLC) | 6T SRAM | 16~96 MB（共享） | ~12~20 ns (35~50 拍) | 多核末级共享缓存 |
| 主存 DRAM | 1T1C 电容 | 16~256 GB | ~60~100 ns (180+ 拍) | 物理内存 |
| NVMe SSD | NAND Flash | 1~8 TB | ~50~100 µs | 持久化块存储 |

**为什么 SRAM 快而贵、DRAM 便宜却慢？**

- **SRAM（静态随机存取存储器）**：每个比特由 **6 个晶体管（6T）**构成一对交叉耦合的反相器，只要通电状态就死锁不动，**无需刷新**、读写极快，但 6 个管子占面积大、功耗高，只配做片上 Cache。
- **DRAM（动态随机存取存储器）**：每个比特缩减成**区区 1 个 NMOS 晶体管 + 1 个微小电容（1T1C）**，密度比 SRAM 高出数倍至十倍。代价极其沉重：
  1. **漏电与刷新**：电容电荷几毫秒就会漏光，控制器必须每隔 `tREFI`（如 3.9~7.8 µs，视代际与温度而定）强制逐行读出充电刷新一遍（一般要求每 64 ms 全部刷新一轮）。
  2. **破坏性读出**：读一个比特相当于把微弱电容接到长长的位线上做电荷共享，读完电容就被放空了，必须靠感应放大器（Sense Amplifier）**立刻原样写回**。
  3. **行列地址复用（RAS/CAS）**：为了省封装引脚，地址拆成行地址（`RAS`）和列地址（`CAS`）分两次送入。整行（例如多个 x8 颗粒组成的一个 rank 合计可达数 KB，常见约 8 KB）先被读进 **Row Buffer**——如果下次访存恰好还在同一行（Row Buffer Hit），延迟骤减；如果换了行（Row Conflict），必须先 Precharge 预充电再 Activate 激活新行，延迟暴增。

对程序员最有用的三条推论：**顺序访问比随机访问快**（行缓冲命中 + 预取友好）；**随机指针追逐很贵**（链表、树、哈希冲突链每次都可能换行）；**数据规模跨过缓存层级时性能会断崖**（工作集从 L2 内扩到 DRAM，延迟可能差一个数量级）。这也解释了为什么“换更快的 CPU”常常不如“把访问模式改顺”。

<details>
<summary>数学推导（可选看）：刷新开销与行缓冲的时间账</summary>

设 DRAM 有 $R$ 行、全芯片刷新周期为 $T_{\mathrm{ref}}$（常见 64 ms），则平均每行多久被刷新一次为：

$$
t_{\mathrm{row}} = \frac{T_{\mathrm{ref}}}{R}
$$

不同容量/代际的行数不同，控制器还会把刷新命令分散到 `tREFI` 间隔里。若 $R$ 很大，刷新命令会更频繁，占用内存控制器的命令带宽；这就是为什么“刷新开销”常以百分比出现，而不是“每隔 64 ms 停一下”那么简单。

**行缓冲命中/冲突的账**：一次行缓冲命中只需要列访问（CAS）；行冲突需要 Precharge + Activate + CAS。若把行命中率记为 $h$，平均延迟可粗略写为

$$
T_{\mathrm{avg}} = h \cdot T_{\mathrm{cas}} + (1-h)\cdot\left(T_{\mathrm{pre}} + T_{\mathrm{act}} + T_{\mathrm{cas}}\right)
$$

其中 $T_{\mathrm{pre}}$、$T_{\mathrm{act}}$ 分别是预充电与激活时间。具体数值随 DDR 代际/频率/时序参数变化，但定性结论稳定：**$h$ 越低，平均延迟越高**。顺序流式访问能维持高行命中率，随机跨行访问会让 $h$ 下降，所以“同样的字节数，随机读比顺序读慢得多”。

</details>

## 局部性原理与 Cache 地址映射

Cache 之所以在只占主存 0.1% 容量的前提下仍能拿下 **95%~99%** 的命中率，全凭程序与生俱来的两个规律：

- **时间局部性（Temporal Locality）**：刚访问过的数据很快还会再访问（如循环变量、栈顶局部变量）。
- **空间局部性（Spatial Locality）**：刚访问过的地址附近的数据很快也会被访问（如顺序遍历数组）。

因此，Cache 与 DRAM 之间**从不按单个字节搬运**，而是以**缓存行（Cache Line / Block，现代主流为 64 字节）**为单位整体拉取。当你读取 `a[0]` 时，硬件顺手把 `a[0]..a[15]`（16 个 `int`）整块搬进了 Cache——这就是为什么 C 语言二维数组按**行优先**遍历（步长 4B）能吃满空间局部性，而按**列优先**跨行跳跃（步长 = 一整行）会造成几乎每次访存都 Cache Miss。

一个很直观的对照：`a[i][j]` 与 `a[j][i]` 访问的是同一批数据，但前者相邻访问只差 4 字节，后者相差一整行（例如 4096 字节）。在大矩阵上，这个差别能让耗时差出数倍；如果把每行加一点 padding（比如多 16 个 `int`），列访问的步长不再是 4KB 的整数倍，冲突缺失会明显缓解。本章“实战小任务”会用 Python 给你演示这背后的 set 索引计算。

### 物理地址的三段拆分：`Tag | Index | Offset`

设物理地址总位宽 `A` 位，Cache 总数据容量 `C` 字节，每块（缓存行）`B = 2^b` 字节，相联度为 `E` 路（`E = 1` 为**直接映射 Direct-Mapped**；`1 < E < C/B` 为 **E 路组相联 Set-Associative**；所有块全塞进 1 组即 `S = 1` 为**全相联 Fully-Associative**）。于是组数 `S = C / (B × E)`，地址从低到高严格切为三段：

$$
b = \log_2 B,\qquad s = \log_2\frac{C}{B\cdot E},\qquad t = A - s - b
$$

**经典手算算例**：32 位物理地址，**32 KB L1 Cache**，缓存行 **64 B**，**8 路组相联**。

- 块内偏移 `b = log2(64) = 6` 位（`[5:0]`）。
- 组数 `S = 32768 / (64 × 8) = 64` 组，所以组索引 `s = log2(64) = 6` 位（`[11:6]`）。
- 标记位 `t = 32 - 6 - 6 = 20` 位（`[31:12]`）。

> [!TIP]
> 顺带发现一个惊艳的硬件巧合：上面算出的 `Index + Offset = 6 + 6 = 12` 位，恰好对应 **4 KB 虚拟内存页内偏移（2^12 = 4096）**。这意味着低 12 位在虚实地址翻译前后**完全不变**。现代 CPU 正是借此实现 **VIPT（Virtually Indexed, Physically Tagged）**——在查 **TLB（转译后备缓冲器）**把高 20 位虚拟页号 VPN 翻译成物理页号 PPN 的同时，就已经并行用低 12 位把 L1 Cache 那一组的 8 路 Tag 和数据全读出来了，零等待完成对比。
>
> **那如果 `Index + Offset > 12` 位呢？**（例如 64 KB 8 路 L1，`s = 7, b = 6`，合计 13 位）此时第 12 位（虚拟地址的 `VA[12]`）在翻译前后可能会改变，导致同一个物理页帧在不同进程中以两个不同的虚拟地址映射到**两个不同的 Cache Set**，造成**同义别名（Synonym / Aliasing）**数据不一致。操作系统必须靠**页着色（Page Coloring）**约束虚拟页与物理页的低位匹配，或者硬件主动做反向索引检查来彻底消除别名隐患。

```svg
<!-- caption: 图 7-1：4 路组相联 Cache 地址拆分（Tag / Set Index / Block Offset）与组内并行比较通路 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="285" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">4 路组相联 Cache 查找通路（并行比对 4 个 Tag → 路选择 MUX → 字抽取）</text>

  <!-- Address bar at top -->
  <rect x="130" y="42" width="260" height="32" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="260" y="62" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">Tag (t 位)</text>
  <rect x="392" y="42" width="130" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="457" y="62" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">Set Index (s 位)</text>
  <rect x="524" y="42" width="110" height="32" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="579" y="62" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">Offset (b 位)</text>

  <!-- Set Index decoder arrow -->
  <polyline points="457,74 457,96 150,96 150,114" fill="none" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <polygon points="145,110 150,120 155,110" fill="var(--svg-accent)"/>
  <text x="304" y="91" text-anchor="middle" font-size="10.5" fill="var(--svg-accent)">选中唯一 1 组 (Set #k)，同时读出该组 4 路</text>

  <!-- Four Ways inside selected Set -->
  <g font-family="var(--font-mono)" font-size="10.5">
    <!-- Way 0 -->
    <rect x="64" y="122" width="212" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
    <text x="90" y="140" text-anchor="middle" fill="var(--svg-muted)">W0</text>
    <line x1="112" y1="122" x2="112" y2="150" stroke="var(--svg-border)"/>
    <text x="128" y="140" text-anchor="middle" fill="var(--svg-ink)">V|D</text>
    <line x1="146" y1="122" x2="146" y2="150" stroke="var(--svg-border)"/>
    <text x="178" y="140" text-anchor="middle" fill="var(--svg-rose)">Tag0</text>
    <line x1="210" y1="122" x2="210" y2="150" stroke="var(--svg-border)"/>
    <text x="243" y="140" text-anchor="middle" fill="var(--svg-teal)">Data0</text>

    <!-- Way 1 -->
    <rect x="64" y="156" width="212" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="90" y="174" text-anchor="middle" font-weight="700" fill="var(--svg-green)">W1</text>
    <line x1="112" y1="156" x2="112" y2="184" stroke="var(--svg-green)"/>
    <text x="128" y="174" text-anchor="middle" fill="var(--svg-ink)">1|0</text>
    <line x1="146" y1="156" x2="146" y2="184" stroke="var(--svg-green)"/>
    <text x="178" y="174" text-anchor="middle" font-weight="700" fill="var(--svg-green)">Tag1✓</text>
    <line x1="210" y1="156" x2="210" y2="184" stroke="var(--svg-green)"/>
    <text x="243" y="174" text-anchor="middle" font-weight="700" fill="var(--svg-green)">Data1</text>

    <!-- Way 2 -->
    <rect x="64" y="190" width="212" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
    <text x="90" y="208" text-anchor="middle" fill="var(--svg-muted)">W2</text>
    <line x1="112" y1="190" x2="112" y2="218" stroke="var(--svg-border)"/>
    <text x="128" y="208" text-anchor="middle" fill="var(--svg-ink)">V|D</text>
    <line x1="146" y1="190" x2="146" y2="218" stroke="var(--svg-border)"/>
    <text x="178" y="208" text-anchor="middle" fill="var(--svg-rose)">Tag2</text>
    <line x1="210" y1="190" x2="210" y2="218" stroke="var(--svg-border)"/>
    <text x="243" y="208" text-anchor="middle" fill="var(--svg-teal)">Data2</text>

    <!-- Way 3 -->
    <rect x="64" y="224" width="212" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
    <text x="90" y="242" text-anchor="middle" fill="var(--svg-muted)">W3</text>
    <line x1="112" y1="224" x2="112" y2="252" stroke="var(--svg-border)"/>
    <text x="128" y="242" text-anchor="middle" fill="var(--svg-ink)">V|D</text>
    <line x1="146" y1="224" x2="146" y2="252" stroke="var(--svg-border)"/>
    <text x="178" y="242" text-anchor="middle" fill="var(--svg-rose)">Tag3</text>
    <line x1="210" y1="224" x2="210" y2="252" stroke="var(--svg-border)"/>
    <text x="243" y="242" text-anchor="middle" fill="var(--svg-teal)">Data3</text>
  </g>

  <!-- 4 parallel Tag Comparators -->
  <g font-family="var(--font-mono)" font-size="11" font-weight="700" text-anchor="middle">
    <rect x="330" y="122" width="54" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="357" y="140" fill="var(--svg-rose)">== ?</text>
    <rect x="330" y="156" width="54" height="28" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="357" y="174" fill="var(--svg-green)">== 1</text>
    <rect x="330" y="190" width="54" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="357" y="208" fill="var(--svg-rose)">== ?</text>
    <rect x="330" y="224" width="54" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="357" y="242" fill="var(--svg-rose)">== ?</text>
  </g>

  <!-- Tag fanout line -->
  <polyline points="260,74 260,108 357,108 357,122" fill="none" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <line x1="276" y1="136" x2="328" y2="136" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="276" y1="170" x2="328" y2="170" stroke="var(--svg-green)" stroke-width="1.6"/>
  <line x1="276" y1="204" x2="328" y2="204" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="276" y1="238" x2="328" y2="238" stroke="var(--svg-ink)" stroke-width="1.2"/>

  <!-- OR gate for Hit -->
  <rect x="424" y="148" width="76" height="44" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="462" y="167" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">OR 汇总</text>
  <text x="462" y="183" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">Hit = 1</text>
  <line x1="384" y1="136" x2="424" y2="158" stroke="var(--svg-ink)" stroke-width="1.1"/>
  <line x1="384" y1="170" x2="424" y2="170" stroke="var(--svg-green)" stroke-width="1.6"/>
  <line x1="384" y1="204" x2="424" y2="180" stroke="var(--svg-ink)" stroke-width="1.1"/>
  <line x1="384" y1="238" x2="424" y2="186" stroke="var(--svg-ink)" stroke-width="1.1"/>

  <!-- Way Select MUX -->
  <polygon points="530,136 588,154 588,214 530,232" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="559" y="180" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">4:1</text>
  <text x="559" y="196" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">MUX</text>
  <polyline points="500,170 515,170 515,152 530,152" fill="none" stroke="var(--svg-green)" stroke-width="1.5"/>

  <!-- Offset byte select -->
  <rect x="618" y="156" width="114" height="54" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="675" y="178" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">块内字节抽取</text>
  <text x="675" y="196" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">送回 CPU 流水线</text>
  <line x1="588" y1="183" x2="616" y2="183" stroke="var(--svg-teal)" stroke-width="2"/>
  <polyline points="579,74 579,112 675,112 675,154" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="646" y="106" text-anchor="middle" font-size="10" fill="var(--svg-teal)">Offset[b-1:0]</text>

  <text x="380" y="271" text-anchor="middle" font-size="11" fill="var(--svg-muted)">说明：V=Valid 有效位，D=Dirty 脏位（写回策略用）；相联度 E 越大冲突越少，但比较器功耗与 MUX 延迟越高</text>
</svg>
```

**3C 缺失模型**帮助我们精准定位性能病根：

| 类型 | 含义 | 缓解手段 | 程序员能做什么 |
| --- | --- | --- | --- |
| 强制缺失（Compulsory / Cold Miss） | 数据第一次被访问，神仙也拦不住 | 增大块大小、硬件预取 | 接受一次冷启动；合并首次访问、复用已加载数据 |
| 容量缺失（Capacity Miss） | 工作集太大，连全相联 Cache 都装不下 | 加大容量或算法分块 Tiling | 缩小工作集、分块、流式处理，别把所有数据同时摊开 |
| 冲突缺失（Conflict Miss） | 总容量明明够，但多个热点地址恰好撞进同一个 Set | 提高相联度或调整数据结构步长避开 2 的幂次对齐 | 给矩阵行加 padding、重排数组、分块；不要用 4KB 整数倍步长扫矩阵 |

面试里，判断一个 miss 属于 3C 哪一类，最实用的方法是做对照实验：把工作集缩小到能放进 L1/L2 看冲突是否消失；把数组步长加 padding 看冲突是否缓解；把数据全量换成更大容量看是否容量缺失。不要一上来就背“提高相联度”，先确认是哪一类。

<details>
<summary>数学推导（可选看）：地址三段拆分、VIPT 的约束与页着色</summary>

设地址 `A` 位，行大小 $B=2^b$，组数 $S$，相联度 $E$，则 $S = C/(B E)$ 且 $S=2^s$。物理地址可写为：

$$
\mathrm{addr} = \bigl(\mathrm{tag} \ll (s+b)\bigr) \;\lor\; \bigl(\mathrm{index} \ll b\bigr) \;\lor\; \mathrm{offset}
$$

- `offset` 选择块内字节；`index` 选择组；`tag` 用于与组内 $E$ 个标记并行比较。
- 命中需要“该路 Valid=1 且 Tag 相等”；没有命中就要分配/替换。
- 直接映射（$E=1$）只需 1 个比较器，但冲突缺失严重；全相联（$S=1$）没有 index 位、冲突缺失最少，但每次要和很多 Tag 并行比较，面积/功耗/延迟高。组相联是折中：$E$ 越大冲突越少，比较器和 MUX 越多。

**VIPT 的约束**：页内偏移固定为 12 位（4 KB 页）。要让“用虚拟地址低位索引 Cache”与“翻译后物理地址对应同一组”同时成立，必须满足

$$
b + s \le 12
$$

这样 index 和 offset 全部落在页内偏移里，虚实地址相同，查 Cache 与查 TLB 可以并行。若 $b+s>12$，index 的最高位来自虚拟页号，而不同虚拟页可能映射到同一物理页（或反之），就会出现同一物理块在 Cache 中有多份副本的别名问题。通用解法有两类：

1. **硬件处理**：限制 L1 的 $b+s\le 12$（例如 32KB 8 路：$6+6=12$；64KB 16 路：$6+6=12$），或做物理索引/反向检查。这也是为什么 L1 容量、行大小、相联度不是随便配的，而是被页大小“卡”住的。
2. **操作系统处理**：页着色让不同虚拟页的索引位在物理上也保持一致，或者采用物理索引的 Cache；具体策略因架构/OS 而异。

**总 SRAM 开销**也常被考到：除了数据阵列，还要存每行的 Valid、Dirty、Tag，以及每组替换元数据（如 Tree-PLRU 的 $E-1$ 位）。以 32 KB、64 B 行、8 路、32 位地址为例：数据 32 KB = 262144 bit；行数 512，每行 Tag 20 + V 1 + D 1 = 22 bit，共 11264 bit；Tree-PLRU 每组 7 bit、共 64 组 = 448 bit；元数据合计 11712 bit = 1464 B，总 SRAM 约 34232 B，元数据占数据容量约 4.5%。容量越大、相联度越高、地址越宽，Tag 和替换位的占比会变，不能只按“数据容量”估算面积。

</details>

## 替换策略、写策略与 AMAT 定量计算

### LRU vs Tree-PLRU

当某组已满且发生缺失时，必须踢掉一个牺牲块（Victim）：

- **LRU（Least Recently Used）**：踢掉最久没被访问的那一路。对 2 路只需 1 bit，但对 8 路精确 LRU 需要维护 `8! = 40320` 种排列（16 bit+ 复杂比较电路）。
- **Tree-PLRU（伪 LRU 二叉树位图）**：工业界最爱。对 8 路只需 **7 个比特**组成 3 层二叉树节点，每个节点只记录“上次走的是左子树还是右子树”，驱逐时顺着“相反方向”走到底即可，开销 `O(E)` 且命中率几乎逼近真 LRU。
- **警惕颠簸（Thrashing）**：若循环顺序访问 `E+1` 个映射到同一组的块，LRU 的命中率会惨跌至 **0%**；这时“相联度更高”也不一定对所有访问模式单调变好，本章的 C 模拟器就会复现一个“2 路输给 1 路”的反直觉现象。

### 写策略两大经典组合

CPU 执行 `sw` 写入时面对两个正交抉择：

1. **命中时**：
   - **写直达（Write-Through）**：同时改 Cache 和下级内存（常配 Write Buffer 异步缓冲），逻辑简单但写带宽消耗大。
   - **写回（Write-Back）**：**只改 Cache 并把脏位 `Dirty = 1`**，直到该块将来被驱逐出组时才一次性写回下级内存。大幅省掉反复写同一局部变量的内存流量（现代 L1/L2/L3 标配）。
2. **缺失时**：
   - **写分配（Write-Allocate）**：先把整块读进 Cache 再修改（通常与 **Write-Back** 搭档）。
   - **非写分配（No-Write-Allocate）**：绕过 Cache 直接写下级内存（通常与 **Write-Through** 搭档）。

注意写回并不“免费”：它省了写流量，却让驱逐路径多一次写回，增加了尾部延迟和一致性复杂度；写直达逻辑简单、数据总是新的，但写多读少的场景会很快打满写带宽。现代通用 CPU 的 L1/L2 几乎都是写回 + 写分配，L3 和 SoC 互联则可能有更多混合策略。

### 多层 AMAT 平均访存时间定量计算

平均访存时间（AMAT）是衡量“一次访存平均要等多久”的核心指标：

$$
\mathrm{AMAT} = T_{\mathrm{hit},L1} + \mathrm{MR}_{L1} \times \Bigl(T_{\mathrm{hit},L2} + \mathrm{MR}_{L2,\mathrm{local}} \times \bigl(T_{\mathrm{hit},L3} + \mathrm{MR}_{L3,\mathrm{local}} \times T_{\mathrm{DRAM}}\bigr)\Bigr)
$$

注意区分**局部缺失率** `MR_L2_local = L2 缺失 / L2 访问` 与全局缺失率 `MR_L2_global = MR_L1 × MR_L2_local`。代入真实参数手算比较（设 L1 命中 1 拍、L1 缺失率 5%；L2 命中 10 拍、L2 局部缺失率 20%；L3 命中 35 拍、L3 局部缺失率 30%；DRAM 180 拍）：

| 层级组合 | 计算 | AMAT |
| --- | --- | :---: |
| 仅 L1（DRAM 按 100 拍） | `1 + 0.05 × 100` | **6.00 拍** |
| L1 + L2 | `1 + 0.05 × (10 + 0.20 × 180)` | **3.30 拍** |
| L1 + L2 + L3 | `1 + 0.05 × (10 + 0.20 × (35 + 0.30 × 180))` | **2.39 拍** |

硬件还会再叠加两记杀招隐藏缺失延迟：**MSHR（缺失状态保持寄存器，构建非阻塞 Cache）**允许同时飞出多笔 Cache Miss 实现访存级并行（MLP）；**硬件步长预取器（Prefetcher）**识别连续流访问并提前把下一块拉入 L1/L2。

**软件侧大杀器——矩阵乘法分块（Loop Tiling / Blocking）**：当做 `N × N` 矩阵乘法 `C = A × B`（设 `N = 1024`，单个矩阵占 4 MB，远超 L1/L2 Cache）时，朴素 `i-j-k` 循环按列扫 `B` 会导致几乎每次读取 `B[k][j]` 都缺失。改成 `i-k-j` 可修复空间局部性，但若要同时榨干**时间局部性**，必须把大矩阵切成 `T × T` 的小块（例如 `T = 32` 时三块合计 `3 × 32² × 4 = 12 KB`，稳稳塞进 32 KB L1 Cache），让每个搬进来的缓存行在被踢出去前反复参与 32 次乘加运算，访存缺失量从 `O(N³)` 降到约 `O(N³ / (T × 每行元素数))`，量级上降一个 `T` 倍。

<details>
<summary>数学推导（可选看）：AMAT 递推、局部/全局缺失率与分块复杂度的完整账</summary>

**AMAT 的递推**：设 $T_1$ 是 L1 命中时间，$m_1$ 是 L1 缺失率；一次 L1 缺失后，访问 L2 的期望时间记为 $M_2$。则

$$
\mathrm{AMAT} = T_1 + m_1 \cdot M_2
$$

同理 $M_2 = T_2 + m_{2,\mathrm{local}}\cdot M_3$，$M_3 = T_3 + m_{3,\mathrm{local}}\cdot T_{\mathrm{DRAM}}$，逐层代入即得主流程的三层公式。若用全局缺失率 $m_{2,\mathrm{global}} = m_1 m_{2,\mathrm{local}}$，则写成

$$
\mathrm{AMAT} = T_1 + m_1 T_2 + m_1 m_{2,\mathrm{local}} T_3 + m_1 m_{2,\mathrm{local}} m_{3,\mathrm{local}} T_{\mathrm{DRAM}}
$$

这正是“每一层的访问概率 = 前面所有层都缺失的概率”的含义。工程上最常犯的错是把 $m_{2,\mathrm{local}}$ 当成 $m_{2,\mathrm{global}}$ 直接乘，导致 AMAT 偏小。

**用表验证**：L1 only：$1+0.05\times100=6.00$；L1+L2：$1+0.05\times(10+0.2\times180)=1+0.05\times46=3.30$；L1+L2+L3：$1+0.05\times(10+0.2\times(35+0.3\times180))=1+0.05\times(10+0.2\times89)=1+0.05\times27.8=2.39$。注意表里第一行 DRAM 假设 100 拍、后两行 180 拍，是为了让对比更贴近不同年代/配置，不是同一个参数；做题时如果参数一致，数字会不同，但方法相同。

**分块矩阵乘的访存账**：朴素 `i-j-k` 对每个 `i,j,k` 都读 `A[i][k]` 和 `B[k][j]`，共约 $2N^3$ 次元素访问；当 $B$ 按列扫时，每次访问都可能带来一次缓存行缺失。分块后，每个 $T\times T$ 块会被搬到缓存里反复使用：块对数量约为 $(N/T)^3$，每次需要加载两块（$2T^2$ 个元素），总元素加载量约为

$$
\frac{2N^3}{T}
$$

若一行缓存能装 $B_{\mathrm{elems}}$ 个元素（例如 64 B 行 / 4 B int = 16 个），缺失量约为

$$
\frac{2N^3}{T\cdot B_{\mathrm{elems}}}
$$

相比不分块的 $O(N^3)$，量级上降了约 $T$ 倍（严格常数受循环顺序、写分配、预取影响）。**块大小 $T$ 的选择**要满足工作集能放进目标缓存：三块合计约 $3T^2\times4$ 字节；要让它们放进 32 KB L1，需 $12T^2\le 32768$，得 $T\le 52$，取 $T=32$ 时 12 KB 留有余量。若块太大，会从 L1 溢出到 L2/DRAM，收益反而下降；若块太小，块边界和循环开销占比上升。实际还要考虑 TLB、L2 容量和编译器优化，$T$ 往往通过实验扫描确定。

</details>

## 多核 Cache 一致性：MESI 状态机与伪共享

每个 CPU 核心都有私有的 L1/L2 Cache。如果核 0 和核 1 同时缓存了变量 `x = 0`，核 0 把 `x` 改成了 `1`（写回策略只改自己 L1！），核 1 就会永远读到过期的 `0`。**MESI 四态总线嗅探协议（Snooping Protocol）**在每个缓存行上贴一个 2 位状态标签，所有核心时刻监听共享互连总线上的广播事件（`BusRd` 读请求、`BusRdX` 独占写请求、`BusUpgr` 升级独占）：

- **M（Modified，已修改）**：全芯片**唯一副本**，且已被修改（`Dirty`），与主存不一致；若其他核发 `BusRd`，必须先提供/写回数据并降级为 `S`。
- **E（Exclusive，独占）**：全芯片**唯一副本**，与主存**一致（干净）**；本核将来要写它时**无需发任何总线广播**，直接静默升级为 `M`。这是 E 状态存在的最大意义：避免“先读后写”时多发一轮总线事务。
- **S（Shared，共享）**：多个核可能都持有干净副本，与主存一致；本核要写时必须先广播 `BusUpgr/BusRdX` 使其他核的副本全部**失效（I）**。
- **I（Invalid，无效）**：当前槽位数据作废。

```svg
<!-- caption: 图 7-2：多核 MESI 缓存一致性四态状态转移图（实线为本核读写 PrRd/PrWr，虚线为总线嗅探 BusRd/BusRdX） -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">MESI 缓存一致性四态协议状态机（每条 64B Cache Line 独立维护）</text>

  <defs>
    <marker id="arr7" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr7r" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr7g" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <!-- 4 States in Diamond/Square Layout -->
  <!-- M (top-left) -->
  <rect x="96" y="54" width="164" height="58" rx="10" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="2.2"/>
  <text x="178" y="79" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">M (Modified)</text>
  <text x="178" y="99" text-anchor="middle" font-size="11" fill="var(--svg-ink)">唯一且脏 (与主存不同)</text>

  <!-- E (top-right) -->
  <rect x="500" y="54" width="164" height="58" rx="10" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2.2"/>
  <text x="582" y="79" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">E (Exclusive)</text>
  <text x="582" y="99" text-anchor="middle" font-size="11" fill="var(--svg-ink)">唯一且干净 (可静默写)</text>

  <!-- S (bottom-right) -->
  <rect x="500" y="182" width="164" height="58" rx="10" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <text x="582" y="207" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">S (Shared)</text>
  <text x="582" y="227" text-anchor="middle" font-size="11" fill="var(--svg-ink)">多核只读共享且干净</text>

  <!-- I (bottom-left) -->
  <rect x="96" y="182" width="164" height="58" rx="10" fill="var(--svg-surface-alt)" stroke="var(--svg-muted)" stroke-width="2"/>
  <text x="178" y="207" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-muted)" font-family="var(--font-mono)">I (Invalid)</text>
  <text x="178" y="227" text-anchor="middle" font-size="11" fill="var(--svg-ink)">无效 (未缓存/被作废)</text>

  <!-- E -> M: PrWr (silent, no bus traffic!) -->
  <line x1="500" y1="74" x2="262" y2="74" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr7g)"/>
  <text x="380" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">PrWr（静默升级，零总线流量！）</text>

  <!-- I -> M: PrWr / BusRdX -->
  <line x1="158" y1="182" x2="158" y2="114" stroke="var(--svg-ink)" stroke-width="1.8" marker-end="url(#arr7)"/>
  <text x="148" y="144" text-anchor="end" font-size="10" font-weight="600" fill="var(--svg-ink)">PrWr /</text>
  <text x="148" y="158" text-anchor="end" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">BusRdX</text>

  <!-- M -> I: BusRdX (flush) -->
  <line x1="198" y1="112" x2="198" y2="180" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <text x="206" y="142" font-size="10" font-weight="600" fill="var(--svg-rose)">BusRdX</text>
  <text x="206" y="156" font-size="9.5" fill="var(--svg-muted)">(写回/转发)</text>

  <!-- I -> E: PrRd (no other sharer) -->
  <line x1="252" y1="182" x2="508" y2="108" stroke="var(--svg-green)" stroke-width="1.7" marker-end="url(#arr7g)"/>
  <rect x="336" y="122" width="124" height="18" rx="3" fill="var(--svg-bg)"/>
  <text x="398" y="135" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-green)">PrRd (他核无副本)</text>

  <!-- M -> S: BusRd (flush) -->
  <line x1="260" y1="98" x2="506" y2="184" stroke="var(--svg-rose)" stroke-width="1.7" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <rect x="320" y="154" width="118" height="18" rx="3" fill="var(--svg-bg)"/>
  <text x="379" y="167" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-rose)">BusRd (提供数据降级)</text>

  <!-- I -> S: PrRd (other sharer exists) -->
  <line x1="260" y1="202" x2="498" y2="202" stroke="var(--svg-ink)" stroke-width="1.7" marker-end="url(#arr7)"/>
  <text x="380" y="196" text-anchor="middle" font-size="10" fill="var(--svg-ink)">PrRd / BusRd (他核有副本)</text>

  <!-- S -> I: BusRdX / BusUpgr -->
  <line x1="500" y1="224" x2="262" y2="224" stroke="var(--svg-rose)" stroke-width="1.7" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <text x="380" y="239" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">嗅探 BusRdX / BusUpgr（作废本核副本）</text>

  <!-- S -> M: PrWr / BusUpgr -->
  <polyline points="500,192 480,192 480,92 262,92" fill="none" stroke="var(--svg-ink)" stroke-width="1.4" opacity="0.65" marker-end="url(#arr7)"/>
  <text x="415" y="103" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-ink)">S→M: PrWr / BusUpgr</text>

  <!-- E -> S: BusRd -->
  <line x1="582" y1="112" x2="582" y2="180" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <text x="590" y="150" font-size="10" font-weight="600" fill="var(--svg-rose)">BusRd (降级共享)</text>

  <!-- Legend -->
  <text x="380" y="267" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">提示：S→I 还有 BusRdX；E→I 为嗅探 BusRdX（无须写回主存，因数据本就干净）</text>
</svg>
```

下表汇总了 MESI 全部状态 × 事件的精确转移矩阵，方便手推一致性考题与硬件验证时逐格查表：

| 当前状态 | `PrRd`（本核读） | `PrWr`（本核写） | 嗅探 `BusRd` | 嗅探 `BusRdX` | 嗅探 `BusUpgr` |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **`M`** | 命中 → `M` | 命中 → `M` | 写回/转发数据 → **`S`** | 写回/转发数据 → **`I`** | 不可能（唯一副本） |
| **`E`** | 命中 → `E` | **静默写** → **`M`** | 降级 → **`S`** | 作废（无需写回）→ **`I`** | 不可能（唯一副本） |
| **`S`** | 命中 → `S` | 发 `BusUpgr` → **`M`** | 保持 → `S` | 作废 → **`I`** | 作废 → **`I`** |
| **`I`** | 发 `BusRd` → `E`/`S` | 发 `BusRdX` → **`M`** | 无操作 → `I` | 无操作 → `I` | 无操作 → `I` |

**伪共享（False Sharing）——多线程隐形杀手**：因为 MESI 的追踪粒度是**整条 64 字节缓存行**，而非单个 `int` 变量！如果线程 0 疯狂累加 `counters[0]`、线程 1 疯狂累加 `counters[1]`，两者逻辑上毫无关系，却**物理上挤在同一条 64B 缓存行里**。于是核 0 一写就把核 1 的行打成 `I`，核 1 一写又把核 0 的行打成 `I`——缓存行在两核 L1 之间疯狂“乒乓（Ping-Pong）”，多线程反而可能比单线程慢 5~10 倍。修复办法很干脆：在 C11/C++17 中用 **`alignas(64)`** 把热点每线程变量隔开在不同的缓存行上；Java 可用 `@Contended`，Go 运行时用 cache line padding，核心思想相同。

> [!TIP]
> 伪共享的排查关键是“看缓存行归属”，而不是看源码里变量是不是同一个。把结构体按字段拆开看大小、用 `offsetof` 打印偏移、用 `perf c2c` 看 cache-to-cache 迁移，往往比猜快得多。修复时也别把所有结构体都按 64 字节对齐——那会浪费内存、破坏空间局部性；只对**高频写且跨线程**的变量做隔离。

**排错小提示**：线程间共享的只读数据不会触发伪共享（大家都停在 S，读是并行的）；痛点在于“同一缓存行上有多个线程在写”。所以每线程计数器、无锁队列的 head/tail、任务池的统计字段，是最常见的高发区。

## 完整可运行 C 程序：组相联 LRU 写回 Cache 模拟器与 AMAT

下面这份 C 程序用约 100 行模拟一个 256 B、16 B 行、可配 1/2/4 路的写回 + LRU Cache，并同时计算 AMAT。它把“地址拆分 → 组内查找 → 缺失替换 → 脏块写回 → 命中率/写回次数”的账全部显式写出来，适合改参数做实验：

```c
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>

typedef struct {
    int valid, dirty;
    uint32_t tag;
    uint64_t last_used; /* 时间戳模拟精确 LRU */
} CacheLine;

typedef struct {
    int num_sets, ways, line_bytes;
    int off_bits, idx_bits;
    uint64_t clock, hits, misses, evictions, writebacks;
    CacheLine *lines;
} Cache;

static int log2_int(int x) { int k = 0; while ((1 << k) < x) k++; return k; }

static Cache cache_create(int size_b, int line_b, int ways) {
    Cache c = {0};
    c.line_bytes = line_b;
    c.ways = ways;
    c.num_sets = size_b / (line_b * ways);
    c.off_bits = log2_int(line_b);
    c.idx_bits = log2_int(c.num_sets);
    c.lines = (CacheLine *)calloc((size_t)(c.num_sets * ways), sizeof(CacheLine));
    return c;
}

static void cache_access(Cache *c, char op, uint32_t addr) {
    c->clock++;
    uint32_t idx = (addr >> c->off_bits) & (uint32_t)(c->num_sets - 1);
    uint32_t tag = addr >> (c->off_bits + c->idx_bits);
    CacheLine *set = &c->lines[idx * (uint32_t)c->ways];

    /* 1. 查找命中 */
    for (int w = 0; w < c->ways; w++) {
        if (set[w].valid && set[w].tag == tag) {
            c->hits++;
            set[w].last_used = c->clock;
            if (op == 'W') set[w].dirty = 1; /* 写回：仅置脏位 */
            return;
        }
    }
    /* 2. 缺失：优先找空槽，否则淘汰 LRU */
    c->misses++;
    int victim = -1;
    for (int w = 0; w < c->ways; w++) {
        if (!set[w].valid) { victim = w; break; }
    }
    if (victim == -1) {
        victim = 0;
        for (int w = 1; w < c->ways; w++) {
            if (set[w].last_used < set[victim].last_used) victim = w;
        }
        c->evictions++;
        if (set[victim].dirty) c->writebacks++; /* 脏块驱逐触发写回 */
    }
    set[victim].valid = 1;
    set[victim].tag = tag;
    set[victim].dirty = (op == 'W') ? 1 : 0; /* 写分配 */
    set[victim].last_used = c->clock;
}

static void run_trace(const char *label, int ways) {
    typedef struct { char op; uint32_t addr; } Access;
    static const Access trace[] = {
        {'R',0x0000},{'R',0x0004},{'R',0x0080},{'R',0x0100},
        {'W',0x0000},{'R',0x0080},{'R',0x0180},{'R',0x0000},
        {'W',0x0200},{'R',0x0204},{'R',0x0280},{'R',0x0000},
        {'R',0x0010},{'W',0x0014},{'R',0x0090},{'R',0x0110},
    };
    Cache c = cache_create(256, 16, ways);
    int n = (int)(sizeof(trace) / sizeof(trace[0]));
    for (int i = 0; i < n; i++) cache_access(&c, trace[i].op, trace[i].addr);
    printf("%-10s: hits=%llu misses=%llu evict=%llu wb=%llu hit_rate=%.2f%%\n",
           label, (unsigned long long)c.hits, (unsigned long long)c.misses,
           (unsigned long long)c.evictions, (unsigned long long)c.writebacks,
           100.0 * (double)c.hits / (double)n);
    free(c.lines);
}

int main(void) {
    puts("=== 256B Cache / 16B Line / Write-Back + LRU 模拟 ===");
    run_trace("1-way DM", 1);
    run_trace("2-way SA", 2);
    run_trace("4-way SA", 4);

    puts("\n=== 多层 Cache AMAT 定量算账 ===");
    printf("仅 L1 (1c, 5%%, DRAM 100c):             %.2f cycles\n", 1 + 0.05 * 100);
    printf("L1+L2 (L2 10c/20%%, DRAM 180c):         %.2f cycles\n", 1 + 0.05 * (10 + 0.20 * 180));
    printf("L1+L2+L3 (L3 35c/30%%, DRAM 180c):      %.2f cycles\n",
           1 + 0.05 * (10 + 0.20 * (35 + 0.30 * 180)));
    return 0;
}
```

编译运行：

```bash
gcc -O2 ch07.c -o ch07 && ./ch07
```

预期输出：

```text
=== 256B Cache / 16B Line / Write-Back + LRU 模拟 ===
1-way DM  : hits=5 misses=11 evict=7 wb=3 hit_rate=31.25%
2-way SA  : hits=3 misses=13 evict=9 wb=3 hit_rate=18.75%
4-way SA  : hits=7 misses=9 evict=2 wb=0 hit_rate=43.75%

=== 多层 Cache AMAT 定量算账 ===
仅 L1 (1c, 5%, DRAM 100c):             6.00 cycles
L1+L2 (L2 10c/20%, DRAM 180c):         3.30 cycles
L1+L2+L3 (L3 35c/30%, DRAM 180c):      2.39 cycles
```

> [!IMPORTANT]
> 仔细看第一组模拟输出里一个极其反直觉但千真万确的教科书奇观：**`2-way SA`（18.75%）反而输给了 `1-way DM`（31.25%）！** 原因在于测试序列的访问步长恰好是 `0x80`（128 字节）：在 256 B 2 路 Cache 中只有 8 个组（组索引占 3 位），`0x0000, 0x0080, 0x0100, 0x0180, 0x0200, 0x0280` 全部挤进 Set 0，把 LRU 彻底触发成乒乓颠簸；而 1 路 Cache 有 16 个组，同样的地址会分散到 Set 0 与 Set 8，冲突反而没那么集中。直到升至 **4 路**（每组能同时兜住 4 个冲突块），命中率才一举跃升至 43.75% 且零写回！这证明了“相联度更高不一定对所有病态访问模式都严格单调变好”。

这个模拟器刻意做了简化：假定命中 1 拍、只模拟一级 Cache、不做 MSHR/预取/多级，写缺失按写分配处理。它不适合预测真实 CPU 的绝对性能，但非常适合验证“地址拆分、LRU、写回、冲突缺失”的机制。你可以这样改着玩：

- 把 `cache_create(256, 16, ways)` 改成 `cache_create(1024, 64, 4)`，观察组数、索引位和命中率怎么变。
- 把 trace 里的 `0x0080` 改成 `0x0040`，看 2 路是不是就不再全部撞 Set 0。
- 把 `ways` 改成 8，观察 8 路是否能把这一组冲突全兜住（还要看总容量是否够）。
- 在访问循环里加一条 `if (op == 'W') ...` 的统计，对比写直达模拟（每次写都写回）与写回的写回次数差异。

## 面试高频与速查

**Q：为什么需要多级 Cache，而不做一块很大的 L1？**
A：越靠近核心的 Cache 要求命中时间越短，而大容量 SRAM 的面积、功耗、布线延迟都会上升；小 L1 保证低延迟，大 L2/L3 提高容量命中率，DRAM 兜底。多级结构是在“命中时间、命中率、成本/功耗”之间做折中。

**Q：32 位地址、32 KB L1、64 B 行、8 路组相联，地址怎么拆？**
A：`Offset = log2(64) = 6`；组数 `= 32768 / (64 × 8) = 64`，所以 `Index = 6`；`Tag = 32 - 6 - 6 = 20`。若换 64 KB、64 B 行、16 路，组数仍是 64（`6 + 6 + 20`）；若地址是 64 位，Tag 变成 `64 - 12 = 52`。别背数字，记住“offset 看行大小，index 看组数，tag 补足地址位宽”。

**Q：3C 缺失分别是什么？怎么优化？**
A：Compulsory（第一次访问，靠预取/增大块缓解）、Capacity（工作集超过缓存，靠分块/缩小工作集/加大容量）、Conflict（多个地址撞同一组，靠 padding/提高相联度/调整步长）。排查时做对照实验：缩小工作集、加 padding、换大缓存，看命中率怎么变。

**Q：写回和写直达怎么选？写分配和非写分配呢？**
A：写回只在驱逐脏块时写内存，省带宽，但要维护 Dirty 位，且一致性/恢复更复杂；写直达每次都写下级，逻辑简单但写带宽压力大，常配写缓冲。写分配用于局部写、后续还会读写的场景，与写回搭配；非写分配用于写一次就不再用、或写带宽敏感的场景，常与写直达搭配。现代 L1/L2 绝大多数是写回 + 写分配。

**Q：AMAT 怎么算？局部缺失率和全局缺失率有什么区别？**
A：`AMAT = 命中时间 + 缺失率 × 缺失代价`，多层时逐级展开。局部缺失率是“到达这一层后还缺的比例”，全局缺失率是“从最外层看，最终落到这一层的概率”。L2 的全局缺失率 = L1 缺失率 × L2 局部缺失率；把局部率当全局率用会低估 AMAT。

**Q：LRU 和 Tree-PLRU 有什么区别？为什么 8 路不用精确 LRU？**
A：精确 LRU 要记录所有路的使用顺序，8 路有 `8! = 40320` 种排列；Tree-PLRU 用 `E-1` 位二叉树记录“上次走哪边”，驱逐时往反边走，硬开销小、命中率接近 LRU。病态访问模式下两者都可能颠簸，别把“高相联度”当万能药。

**Q：MESI 里的 E 状态为什么重要？M 状态被别的核读会怎样？**
A：E 表示“唯一且干净”：本核之后要写时无需发总线广播，直接静默升 M，省掉一轮总线事务。M 表示“唯一且脏”：别的核发 `BusRd` 时，M 核必须提供/写回最新数据并降级为 S；发 `BusRdX` 时则写回/转发后降为 I。理解“谁有副本、是否脏、谁要写”三件事，状态迁移就能推。

**Q：伪共享是什么？怎么发现、怎么修？**
A：多个线程写同一缓存行上的不同变量，逻辑无关但 MESI 按行失效，导致缓存行来回弹。发现：看变量地址/偏移是否落在同一 64B 行，用 `perf c2c` 看跨核迁移（HITM），或做“加 padding 前后”的 A/B。修复：`alignas(64)`/`@Contended`/padding 把热点写变量分到不同行，或线程本地聚合后归并。只读共享不会伪共享。

**Q：为什么缓存行常见是 64 字节？**
A：在空间局部性、突发传输效率、Tag/元数据开销之间折中：行太小，标签开销和突发次数上升；行太大，会带来更多“搬了但没用”的污染和冲突。64B 是 x86/ARM 等长期形成的工程惯例，具体架构可有不同（如 32B/128B），但思路一致。

**Q：VIPT 是什么？为什么 L1 的 index+offset 常常要 ≤ 12 位？**
A：VIPT 用虚拟地址低位直接索引 Cache、同时用 TLB 翻译高位做 Tag 比较，从而把查 Cache 与查 TLB 并行。若 index+offset 超过 4 KB 页内偏移的 12 位，索引位会包含需要翻译的虚页号，可能产生同义别名；所以 L1 的参数常被设计成 `b + s ≤ 12`，或由硬件/OS 做别名处理。

**一句话记住**：

- SRAM 快而贵、DRAM 密而慢；Cache 的全部魔法建立在局部性上。
- 地址三段：`Offset` 看行大小，`Index` 看组数，`Tag` 补地址位宽。
- AMAT 看“命中时间 + 缺失率 × 缺失代价”；局部缺失率别当全局用。
- 写回 + 写分配 + Dirty 位是 L1/L2 的标配；逐出时才写内存。
- MESI 看三件事：谁有副本、是否脏、谁要写；伪共享按缓存行隔离。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 二维数组按列遍历比按行遍历慢 10 倍以上 | C 数组按行主序存储，跨列跳跃导致每读一个 `int` 都浪费其余 60B 缓存行，空间局部性归零 | 调换内外层循环顺序，或对矩阵乘法实施 **Block Tiling 分块** |
| 多线程加锁/无锁计数，开 4 核反而比单核慢好几倍 | 相邻线程变量挤进同一条 64B Cache Line 触发 **MESI 伪共享乒乓失效** | 用 `alignas(64)` 或显式 padding 将每线程热变量隔离到独立缓存行；或线程本地聚合 |
| 计算 32 KB L1 缓存实际占用面积时少算了开销 | 忘了算入 Valid/Dirty/Tag/LRU 元数据位阵列 | 总 SRAM = 数据区 + 组数 × 路数 × (V + D + Tag) + 组数 × 替换位；见本章练习 1 |
| 混淆局部缺失率与全局缺失率算错 AMAT | 在 L1+L2 公式中误用了 L2 全局缺失率而非条件缺失率 | 牢记 `MR_L2_local = L2 缺失 / L2 访问`；全局率 = `MR_L1 × MR_L2_local` |
| 用 `0x80`/`0x1000` 大步长数组导致性能断崖下跌 | 2 的幂次步长让所有元素精准撞入同一个 Set（冲突缺失风暴） | 给数组列宽加一点奇数 padding 或提高 Cache 相联度；先算 set index 验证 |
| 认为“相联度越高越好”，换 4 路/8 路后反而变慢 | 病理步长下高相联度可能让冲突集中到更少的组；或更大 Cache 拉长命中时间 | 用 trace 做实验，不要只看相联度；同时看 AMAT 与墙钟，而非只看命中率 |
| 命中率差不多，但程序明显变慢 | L1 命中时间被拉长（如容量翻倍导致关键路径变慢），或缺失集中在少数热点、写回/一致性代价高 | 比较 AMAT 与每指令周期，而不只是 hit rate；用练习 3 的 A/B 方法 |
| 在共享云主机/容器里测 Cache 行为，结果每次都不一样 | 邻居负载、CPU 迁移、频率/Turbo、虚拟化缓存与性能计数器限制 | 绑核（`taskset`）、预热、多次取中位数、记录 CPU 型号与频率；必要时换独占实例验证 |

### 排错命令与定位步骤

```bash
# 1) 看机器缓存层级与容量（L1d/L2/L3 大小、核心数）
lscpu | grep -E 'Model name|CPU\(s\)|L1d|L1i|L2|L3'

# 2) 编译带调试信息，跑遍历实验；绑核减少迁移噪声
gcc -O2 -g cache_demo.c -o cache_demo
taskset -c 0 perf stat -e cycles,instructions,cache-references,cache-misses ./cache_demo

# 3) 定位是哪些源码行/函数在缺缓存
perf record -e cache-misses -g -- ./cache_demo
perf report --stdio | head -30
perf annotate --stdio -s <热点函数名> | less

# 4) 多线程缓存行乒乓（perf c2c 需内核/平台支持，不支持时会报错）
perf c2c record -g -- ./thread_demo
perf c2c report --stdio
```

定位顺序与判读：

1. **先判断是不是 Cache 问题**：`cache-misses / cache-references` 高、IPC 低、且热点在数组/哈希/链表访问上，才优先查缓存。如果 `cycles` 高但 `cache-misses` 很低，先看依赖链、分支、锁或 IO。
2. **做工作集对照**：把数组规模从几十 MB 缩到几百 KB/几 MB（能进 L2/L3），若耗时和 `cache-misses` 明显下降，基本确认是缓存/带宽问题；再对比行优先、列优先、分块三种写法。
3. **算出冲突点**：按本章公式手算几条热点地址的 `Index`，看它们是否落在同一组；如果步长是 4 KB 的整数倍，基本可判冲突缺失，改 padding 或循环顺序再测。
4. **看多核迁移**：`perf c2c` 报出的 HITM/cache-to-cache 迁移集中在某几个变量，说明有伪共享或真实共享写；用 `alignas(64)`/线程本地聚合做 A/B，对比 `cycles`、`cache-misses` 与墙钟。
5. **排除环境噪声**：绑核、预热、多次运行、记录频率与 CPU 型号；虚拟机/容器里硬件计数器可能被禁用或不准，此时用时间与对照实验交叉验证。

### 工程实践建议

- **数据布局优先**：能连续就连续——数组优于链表、SoA 优于 AoS（当按字段批量处理时）、热字段与冷字段分开；给大矩阵行加 padding 避开 4KB 步长冲突。
- **循环顺序与分块**：按行遍历、把最内层循环做成连续访问；矩阵乘、卷积、图遍历用分块/批处理提高复用；不要把“算法复杂度更低”当成“一定更快”，常数里的访存模式可能反过来。
- **并发隔离**：每线程计数器/统计量用 `alignas(64)` 隔离，或用线程本地聚合后一次归并；只读共享数据可以放心共享，但共享写要算清缓存行归属。
- **减少指针追逐**：链表、树、哈希链在随机访问下会频繁换行；能用紧凑数组 + 索引/开放寻址就尽量用。
- **测量规范**：固定 CPU、输入规模、编译选项与线程数；预热后取中位数；同时记录 `cycles`、`cache-misses`、墙钟，别只报一个命中率；结论注明机器与版本。
- **别盲目上大页/NUMA 调优**：这些手段对特定负载有效，但会改变内存占用、可移植性和延迟分布；先用 `perf`/对照实验确认瓶颈（TLB、远程 NUMA、缺页），再决定。

## 实战小任务：20 分钟复现 4KB 步长冲突与 padding 修复

**目标**：用约 60 行 Python 模拟一个 32 KB、8 路、64 B 行的 L1，访问 64 行数组的行首缓存行两轮，对比“无 padding 的 4096 B 步长”和“加 64 B/128 B padding”的命中率，亲眼看到 4 KB 步长为什么把所有行撞进同一个 Set。

**步骤**：

1. 保存为 `conflict_demo.py` 并运行。它只统计每条行首所在缓存行的命中/缺失，不模拟矩阵列遍历的每个元素，但 set 冲突的机制完全一致。
2. 找到三行输出的差异：4096 B 步长下 0 命中；加 64 B padding 后，第二轮 64 行全部命中。
3. 手算验证：`0x0000`、`0x1000`、`0x2000` 的 `Index` 都是多少？为什么 4096 B 步长下 64 行全在 Set 0？把 `stride` 改成 `4160` 后，`Index` 每行加几？
4. 把 `rows` 从 64 改成 512 和 513，观察 8 路容量边界与 LRU 颠簸；再把 `WAYS` 改成 4，看看 64 行还能不能全命中。

```python
#!/usr/bin/env python3
"""conflict_demo.py - 复现 4KB 步长冲突与 padding 修复（32KB 8 路 L1 模型）"""
CACHE_BYTES = 32 * 1024
LINE = 64
WAYS = 8
SETS = CACHE_BYTES // (LINE * WAYS)   # 64 组
IDX_MASK = SETS - 1

def split(addr):
    """返回 (tag, set_index, offset)，32KB/64B/8-way 的 6/6/20 拆分。"""
    return addr >> 12, (addr >> 6) & IDX_MASK, addr & (LINE - 1)

def run(stride, rows=64, passes=2):
    sets = [[] for _ in range(SETS)]  # 每组存 tag，索引 0 为最近使用
    hits = misses = 0
    for _ in range(passes):
        for r in range(rows):
            tag, idx, _ = split(r * stride)
            s = sets[idx]
            if tag in s:
                hits += 1
                s.remove(tag)
                s.insert(0, tag)
            else:
                misses += 1
                if len(s) == WAYS:
                    s.pop()            # 8 路满，淘汰 LRU
                s.insert(0, tag)
    return hits, misses

print("32KB L1 / 64B line / 8-way / 64 sets；每行只访问行首 1 个 cache line，共 2 轮 64 行")
cases = [
    (4096, "stride=4096B（1024 个 int，无 padding）"),
    (4160, "stride=4160B（+16 个 int，+64B padding）"),
    (4224, "stride=4224B（+32 个 int，+128B padding）"),
]
for stride, label in cases:
    h, m = run(stride)
    print(f"{label}: hits={h}, misses={m}, hit_rate={h / (h + m):.1%}")
```

**预期输出**：

```text
32KB L1 / 64B line / 8-way / 64 sets；每行只访问行首 1 个 cache line，共 2 轮 64 行
stride=4096B（1024 个 int，无 padding）: hits=0, misses=128, hit_rate=0.0%
stride=4160B（+16 个 int，+64B padding）: hits=64, misses=64, hit_rate=50.0%
stride=4224B（+32 个 int，+128B padding）: hits=64, misses=64, hit_rate=50.0%
```

**验收标准**：

- 能解释 `4096 = 64 × 64`：步长是 64 行的整数倍，`Index` 位（`[11:6]`）完全不变，64 行全映射到 Set 0；8 路只能装 8 行，第二轮从第 1 行开始就逐行缺失，最终 0 命中。
- 能解释 `4160 = 65 × 64`：步长是 65 行，`Index` 每行加 1，64 行刚好铺满 64 个 Set，每个 Set 只有 1 行，第二轮全部命中。
- 能解释为什么“加 128 B padding”也行：步长 66 行，`Index` 每行加 2，每 Set 最多 2 行，8 路照样装得下。
- 改 `rows=512` 后，padding 版本仍能全命中（512 行 = 64 Set × 8 路）；改成 513 后开始颠簸。能说出这和 LRU 的容量边界/淘汰顺序有关。

**可选扩展**：把模型换成真实的 `int a[64][1024]` 和 `int b[64][1024+16]`，用 C 写列遍历求和，`gcc -O2` 后绑核跑 `perf stat -e cache-misses,cycles` 对比，验证 padding 的真实收益。注意真实程序还受 TLB、预取和编译器优化影响，数字不会和 Python 模型完全一致，但方向通常一致。

## 本章小结

- 6T SRAM 无刷新、快而贵（片上 Cache）；1T1C DRAM 密而廉，但需要破坏性读写、周期刷新和行列地址复用；顺序访问与随机访问的差距来自行缓冲和预取。
- Cache 把地址拆为 `Tag | Index | Offset`；32 KB/64 B/8 路的低 12 位恰好落在 4 KB 页内，催生 VIPT 并行查找；索引位超出页内偏移就要处理别名。
- 3C 缺失是排查地图；写回 + 写分配 + Dirty 位是 L1/L2 标配；AMAT 要把每一层的缺失概率乘对，局部/全局缺失率不能混。
- Tree-PLRU 用少量位逼近 LRU；相联度并非对所有访问模式单调变好，步长冲突会让 2 路输给 1 路。
- MESI 以 `M/E/S/I` 四态和总线嗅探守护多核一致性，`E` 态支持零流量静默升级；伪共享按缓存行对齐（`alignas(64)`），只读共享不触发。
- 排查顺序：先看 `cache-misses`/IPC 与工作集，再算 set index、调循环/布局/padding，最后才考虑相联度与硬件参数；多线程用 `perf c2c` 找缓存行乒乓。

## 动手练习与思考题

**练习 1（Cache 位宽与总 SRAM 开销计算）**：一台 64 位物理地址的机器配备了 **64 KB、64 B 行大小、16 路组相联、写回策略**的 L1 数据 Cache，采用 Tree-PLRU（每组 `E - 1 = 15` 位）与每块 1 位 Valid、1 位 Dirty。请计算 `Offset/Index/Tag` 位宽以及该 Cache **包含所有元数据后的精确总比特数（与字节数）**。

<details>
<summary>参考答案与解题思路</summary>

1. **地址拆分**：`Offset = log2(64) = 6` 位；组数 `S = 65536 / (64 × 16) = 64`，所以 `Index = log2(64) = 6` 位；`Tag = 64 - 6 - 6 = 52` 位。
2. **元数据精确统计**：
   - 总行数 = `64 × 16 = 1024` 行。
   - 每行 Tag + V + D = `52 + 1 + 1 = 54` bit，共 `1024 × 54 = 55296` bit。
   - 每组 Tree-PLRU 15 bit，64 组共 `64 × 15 = 960` bit。
   - 元数据合计 `55296 + 960 = 56256` bit = **7032 Byte**。
3. **总存储开销**：数据阵列 `65536 Byte`（`524288` bit）+ 元数据 `7032 Byte` = **72568 Byte**（`580544` bit）。元数据额外约占数据容量的 **10.7%**。

注意：这里只算存储位，不含 Tag 比较器、MUX、译码器、写使能等外围电路；若做面积估算还要加这些逻辑。若地址是 32 位，Tag 会变成 20 位，元数据占比会小得多。

</details>

**练习 2（MESI 状态转移追踪）**：初始核 0 和核 1 的 Cache 均为空（变量 `X = 10` 位于主存，地址 `0x1000`）。请逐步写出下面 5 个动作后**核 0 与核 1 各自该行的 MESI 状态、发送的总线事务及数据来源**：

1. 核 0 读 `X`
2. 核 1 读 `X`
3. 核 1 写 `X = 20`
4. 核 0 读 `X`
5. 核 0 写 `X = 30`

<details>
<summary>参考答案与解题思路</summary>

1. **核 0 读 `X`**：核 0 发 `BusRd`，无人响应 → 从主存读 `10`，核 0 = **`E`**，核 1 = `I`。
2. **核 1 读 `X`**：核 1 发 `BusRd`，核 0 嗅探到并拉高共享线、降级为 `S` → 从主存/核 0 得 `10`，核 0 = **`S`**，核 1 = **`S`**。
3. **核 1 写 `X = 20`**：核 1 发 `BusUpgr`（或 `BusRdX`）作废其他核 → 核 0 嗅探后置 **`I`**，核 1 改写本地为 `20` 并升为 **`M`**（主存仍是旧值 `10`）。
4. **核 0 读 `X`**：核 0 发 `BusRd`，核 1 嗅探命中 `M` → 核 1 把最新 `20` 转发给核 0（并回写主存或保持待写），降级为 **`S`**，核 0 得到 `20` 置 **`S`**。
5. **核 0 写 `X = 30`**：核 0 发 `BusUpgr` → 核 1 置 **`I`**，核 0 改写 `30` 并升为 **`M`**。

关键点：第 1 步无人共享时得到 `E` 而不是 `S`，于是如果第 2 步是“核 0 写”，就能静默升 `M`，省一次 `BusUpgr`；第 3 步 `M` 是唯一脏副本，主存不是最新值；第 4 步由 `M` 核提供数据，而不是主存。考题常把顺序换成“核 0 读、核 0 写、核 1 读”，此时第 2 步是 E→M 静默升级，可以重点观察总线事务数。

</details>

**练习 3（AMAT 权衡设计）**：某芯片设计面临二选一：

- **方案 A**：32 KB L1，`T_hit = 1` 拍，缺失率 `5%`。
- **方案 B**：64 KB L1，由于容量翻倍导致读延迟增至 `T_hit = 1.25` 拍（拖慢关键路径），缺失率降至 `3.5%`。

若下级 L2 缺失代价（L2 延迟 + L2 缺失期望）为 20 拍，请定量选出更快的方案。

<details>
<summary>参考答案与解题思路</summary>

直接代入 AMAT 公式比较：

- **方案 A**：`1.00 + 0.05 × 20 = 2.00` 拍。
- **方案 B**：`1.25 + 0.035 × 20 = 1.25 + 0.70 = 1.95` 拍。

方案 B 略胜（约快 2.5%）。但如果 L2 优化后缺失代价降到 10 拍：方案 A 变成 `1.50` 拍，方案 B 变成 `1.60` 拍，**小而快的 L1 反而赢了**。这正是现代 CPU 的 L1 长期死守 32~64 KB、不盲目膨胀的原因：容量带来的命中率收益，必须能覆盖命中时间变长和功耗/面积上升的代价。工程上要做的是“在目标负载的缺失代价下比较 AMAT”，而不是只看缺失率。

</details>

**练习 4（伪共享排查与修复）**：某服务用 4 个线程各自累加独立的计数器 `long counters[4]`，每个线程只写自己的 `counters[tid]`，没有任何锁，也没有其他共享写。上线后发现 4 线程版本比单线程还慢。请给出最可能的原因、如何确认、两种修复方案，并说明为什么“加锁”可能让情况更糟。

<details>
<summary>参考答案与解题思路</summary>

最可能的原因是**伪共享**：`long counters[4]` 只占 32 字节，4 个计数器落在同一条（或两条）64B 缓存行上。线程 0 写 `counters[0]` 会让其他核的该行失效，线程 1 写 `counters[1]` 又要重新拉取并再失效，MESI 的 `M/S/I` 在核间来回乒乓，写放大远大于有效工作。

**确认方法**：
- 打印/检查 `&counters[0]` 到 `&counters[3]` 的地址，计算是否在同一 64B 行（`addr >> 6` 相同）。
- 用 `perf c2c record -g -- ./app` 与 `perf c2c report --stdio` 观察 cache-to-cache 迁移/`HITM` 是否集中在这些变量上（需要内核/平台支持）。
- 做 A/B：把 `counters` 改成每线程一个带 `alignas(64)` 的结构，或先做线程本地累加，比较 `cycles`、墙钟与线程扩展性。

**修复方案**：
1. 按缓存行隔离：`struct alignas(64) Padded { long v; }; Padded counters[4];`（C11/C++17），或显式填充到 64B，确保每个线程写的变量在不同行。
2. 线程本地聚合：每线程在自己的栈/线程局部变量里累加，结束时再合并到全局计数器，把跨线程写降到最低。

**为什么加锁可能更糟**：锁本身会把写入串行化并引入原子操作/缓存行争用；本来各线程只是写在同一条缓存行上，加锁后还会多出锁变量的缓存行乒乓与线程阻塞，问题从“伪共享”变成“伪共享 + 锁竞争”。修复应该先消除共享写，而不是用锁掩盖。

</details>
