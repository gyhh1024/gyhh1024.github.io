---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 7
series_title: 操作系统
tags: [操作系统, 页面置换, 虚拟内存]
title: 操作系统 07 · 页面置换、工作集、mmap 与 OOM
summary: 用 Python 实验跑通四种页面置换算法与 Belady 异常，讲透工作集抖动、Linux 双链表 LRU、mmap 与 OOM 的排查；教你用系统工具定位抖动与缺页，附脚本和面试速查。
---

## 本章目标与前置知识

上一章最后留了一个问题：物理页帧用光、又来了新的缺页异常时，内核该请谁出去？这一章就围着"取舍"展开：选错牺牲页会多缺页，选错回收策略会让系统抖动，而 `mmap`、OOM Killer 和 cgroup 限额，则决定了这套机制在真实服务里以什么形式出现在你面前。

阅读并完成本章练习后，你应当能够：

- 运行并改造页面置换模拟器，手算/验证 OPT、FIFO、LRU、Clock 的缺页次数，解释 Belady 异常与栈属性。
- 说清工作集与抖动的因果关系，用 `vmstat`、`free`、`smaps_rollup` 判断"是真内存不足，还是 Page Cache 看着吓人"。
- 用 `mmap` 做文件映射和匿名映射，区分 `MAP_SHARED` 与 `MAP_PRIVATE`、minor fault 与 major fault，并判断什么场景不适合用 `mmap`。
- 理解 OOM Killer 的打分逻辑与 `oom_score_adj`，能在半夜服务消失、容器被杀时找到证据链。
- 面试时能讲清 LRU 与 Clock 的取舍、Belady 异常、抖动、`mmap` vs `read`、`malloc` 成功却后来被 OOM 杀掉的原因。

**前置知识**：已掌握 [第 6 章](operating-systems-06-paging-vm.md) 的多级页表、PTE `P`/`A`/`D` 标志位、`#PF` 缺页异常与物理页框分配。

## 程序员视角：这章用在哪

**后端与数据库：线上"内存高"和"服务被杀"的多数问题，都能在这一章找到解释。** 运维告诉你服务器内存 90%，你登录一看 `free -h` 里大半是 `buff/cache`，`available` 还很充足——那只是 Page Cache；如果 `vmstat 1` 的 `si`/`so` 持续非零、`wa` 很高、CPU 却很闲，那才是工作集超过物理内存后的抖动。再比如线上容器里一个 Java 服务被突然 `SIGKILL`，日志里没有任何异常，答案通常在 `dmesg` 的 `oom-kill` 或 cgroup 的 `memory.events` 里；Redis、MySQL、PostgreSQL 则关心 `mmap`、大页、`O_DIRECT` 和页缓存之间的取舍。懂这些，你才能在"加内存、限流、调 `swappiness`、改 `oom_score_adj`、换成 `mmap`"之间做出有依据的选择。

**数据、AI、音视频与客户端：`mmap` 是处理大文件和大模型的常用入口，但用错会踩坑。** 把 50 GB 的 Parquet/Arrow 数据集、几 GB 的模型权重、视频帧缓冲或共享内存块用 `mmap` 映射，进程不需要一次性读进内存，内核按访问逐步调入；`MAP_SHARED` 还能让多个进程共享同一份只读页，避免重复占用。但如果你对大文件做一次性顺序写、或者在多线程里频繁创建/销毁映射，`mmap` 的每次缺页、`mmap_lock` 争抢和跨核 TLB Shootdown 可能让性能比批量 `read`/`write` 更差。数据仓库的全表扫描、AI 训练的数据加载、视频编辑器的素材预览，都会遇到"顺序扫描把热点缓存冲掉"的问题——这正是 LRU-K 和 Linux 双链表 LRU 要解决的。

**排错、安全与面试：分得清"缺页"和"错误"是基本功。** 一个 `SIGBUS`、一个 `majflt` 飙升、一次 `mmap` 后进程被 OOM 杀掉，背后可能是文件长度不够、工作集溢出、overcommit 被兑现失败，也可能是容器限额。面试里"LRU 怎么实现""Clock 为什么工程上更常用""抖动是什么""`mmap` 比 `read` 快吗""OOM Killer 怎么选进程"都是高频题；能把它们和 `vmstat`、`/proc`、`dmesg` 的实际输出对上，比背定义更有说服力。

这几类问题，本章能直接帮你：

- 用一张表判断"内存告警"到底该看 `free`、`available`、`AnonPages`、`majflt` 还是 cgroup 的 `memory.current`。
- 在服务突然消失时，从 `dmesg`、`journalctl`、`memory.events`、`oom_score_adj` 还原"谁杀了谁"。
- 在 `mmap` 和传统 I/O 之间做选型，知道 `MAP_PRIVATE` 的 COW 语义和 `SIGBUS` 的触发条件。
- 解释"为什么刚申请的 10 GB 内存没立刻占用、半小时后才被 OOM"，以及为什么不能只看 `malloc` 返回值。
- 面试时把 LRU、Clock、LRU-K、工作集、抖动、OOM 串成一个完整的故事，而不是零散名词。

**哪些细节可以先跳过**：PFF 反馈控制的阈值整定、MGLRU 的多代实现与内核 `vmscan` 源码、OOM 打分公式中每个内核版本的具体字段、以及 `swappiness` 在不同内核上的精确行为。知道"它们解决什么问题、什么时候会带来副作用"就够了；真要调优时，先做压测和观测，再对照 `/proc/sys/vm` 与内核文档。

## 页面置换算法与 Belady 异常

当进程访问 `P=0` 的虚拟页触发 `#PF` 缺页异常，而内核物理页帧池已经耗尽时，操作系统必须在当前常驻内存的页中挑选一个**牺牲页（Victim Page）**：如果该页的 `D`（Dirty 脏位）为 `1`，先异步/同步写回磁盘或 Swap 分区；然后清零旧 PTE、装入新页数据并置新 PTE `P=1`、刷新 TLB。

评估置换算法的核心目标只有一个：**在物理帧数 `m` 固定的前提下，尽量压低缺页率（Page Fault Rate）**。

### 四大算法与 LRU-K 思想

1. **OPT（Belady 最优理论算法）**：淘汰**未来最长时间不会再被访问**的页。它需要预知未来，工程上不可实现，仅作为衡量其他算法的理论下界。
2. **FIFO（先进先出）**：按页装入内存的先后排队，淘汰队头最老的页。实现最简单，但完全忽视访问热点，可能刚把循环体里高频使用的代码页踢出去。
3. **LRU（最近最少使用）**：淘汰**过去最长时间未被访问**的页，用历史局部性预测未来。虽然命中率极接近 OPT，但在每次内存读指令时更新全局链表或时间戳的硬件代价太高！
4. **Clock（二次机会算法）**：工程界对 LRU 的精妙硬件近似。将物理帧串成环形表并配一根时钟指针 `hand`，直接利用 CPU 硬件自动置位的 PTE **`A`（Accessed）标志位**：
   - 缺页找牺牲者时顺时针扫描：若 `A == 1`，给它"第二次机会"，把 `A` 清 `0` 并继续前移；若遇到 `A == 0`，立刻淘汰并填入新页、`A` 置 `1`、`hand` 移向下一槽。
   - **增强型 Clock（考虑脏位）**：优先淘汰 `(A=0, D=0)`（既没用过也不用写回磁盘，代价最小），其次 `(A=0, D=1)`。
5. **LRU-K**：为解决数据库全表扫描等**一次性顺序读冲刷热点缓存（Cache Pollution）**的问题，要求页至少被访问 `K` 次（常用 LRU-2）后才晋升入热点主队列，把只路过一次的冷数据拦在门外。

### 逐步手算演练：经典 20 次引用串（`m = 3` 帧）

考察教材经典引用串 `7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2, 0, 1, 7, 0, 1`（共 20 次访问，分配 3 个物理页帧）。下表完整展示了 **Clock 算法**的每一步变化（括号内为 `A` 访问位，`hand` 指向下次开始扫描的槽位下标）：

| 步 | 引用页 | 命中? | 帧 0 | 帧 1 | 帧 2 | `hand` | 动作说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1–3 | `7, 0, 1` | 缺/缺/缺 | `7(1)` | `0(1)` | `1(1)` | `0` | 冷启动依次填满 3 帧 |
| 4 | `2` | **缺** | **`2(1)`** | `0(0)` | `1(0)` | `1` | 扫完一圈清零 `7,0,1`，替换 `7` |
| 5 | `0` | 命中 | `2(1)` | `0(1)` | `1(0)` | `1` | `0` 硬件置 `A=1` |
| 6 | `3` | **缺** | `2(1)` | `0(0)` | **`3(1)`** | `0` | 跳过 `0`(清0)，替换 `A=0` 的 `1` |
| 7 | `0` | 命中 | `2(1)` | `0(1)` | `3(1)` | `0` | `0` 重新置 `A=1` |
| 8 | `4` | **缺** | **`4(1)`** | `0(0)` | `3(0)` | `1` | 清零一圈后替换 `2` |
| 9 | `2` | **缺** | `4(1)` | **`2(1)`** | `3(0)` | `2` | 直接替换 `A=0` 的 `0` |
| 10 | `3` | 命中 | `4(1)` | `2(1)` | `3(1)` | `2` | `3` 置 `A=1` |
| 11 | `0` | **缺** | `4(0)` | `2(0)` | **`0(1)`** | `0` | 从槽 2 扫一圈清零，替换 `3` |
| 12 | `3` | **缺** | **`3(1)`** | `2(0)` | `0(1)` | `1` | 直接替换槽 0 的 `4` |
| 13 | `2` | 命中 | `3(1)` | `2(1)` | `0(1)` | `1` | `2` 置 `A=1` |
| 14 | `1` | **缺** | `3(0)` | **`1(1)`** | `0(0)` | `2` | 扫过 `2,0,3` 全清零，替换 `2` |
| 15 | `2` | **缺** | `3(0)` | `1(1)` | **`2(1)`** | `0` | 直接替换槽 2 的 `0` |
| 16 | `0` | **缺** | **`0(1)`** | `1(1)` | `2(1)` | `1` | 直接替换槽 0 的 `3` |
| 17 | `1` | 命中 | `0(1)` | `1(1)` | `2(1)` | `1` | `1` 维持 `A=1` |
| 18 | `7` | **缺** | `0(0)` | **`7(1)`** | `2(0)` | `2` | 扫一圈清零后替换槽 1 的 `1` |
| 19 | `0` | 命中 | `0(1)` | `7(1)` | `2(0)` | `2` | `0` 置 `A=1` |
| 20 | `1` | **缺** | `0(1)` | `7(1)` | **`1(1)`** | `0` | 直接替换槽 2 的 `2` |

统计结果：**Clock 缺页 `14` 次**；同一序列上 **FIFO 缺页 `15` 次**，**LRU 缺页 `12` 次**，**OPT 理论下界 `9` 次**。手算时最容易错的是第 4 步：Clock 第一次扫描会把三个 `A=1` 全部清成 0，然后才替换；这也是不同教材/实现结果对不上的常见原因——**先把规则（hand 初始位置、命中是否直接推进 hand、扫描范围）统一，再对答案**。

### Belady 异常：给更多内存，缺页反而更多？

直觉上物理内存越多缺页越少，但 **FIFO**（以及上面朴素的 **Clock**）却违背直觉！在引用串 `[1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5]` 上：

- 分配 `3` 帧时：FIFO 缺页 **`9`** 次（Clock 也是 `9` 次），LRU 缺页 `10` 次。
- 分配 `4` 帧时：FIFO 缺页竟暴涨到 **`10`** 次（Clock 也是 `10` 次）！而 LRU 严格下降为 **`8`** 次！

下表并排展示 `m = 3` 与 `m = 4` 的 FIFO 队列演化，让你亲眼看见第 7–12 步的多米诺连环缺页：

| 步 | 引用页 | `m = 3` FIFO 队列（缺=×, 中=✓） | `m = 4` FIFO 队列（缺=×, 中=✓） |
| --- | --- | --- | --- |
| 1–4 | `1, 2, 3, 4` | ×× × `[2,3,4]`（4 次缺页） | ×××× `[1,2,3,4]`（4 次缺页） |
| 5 | `1` | × `[3,4,1]` | ✓ `[1,2,3,4]`（此时领先 2 次！） |
| 6 | `2` | × `[4,1,2]` | ✓ `[1,2,3,4]` |
| 7 | `5` | × `[1,2,5]`（淘汰最老 `4`） | × `[2,3,4,5]`（**致命错误：淘汰 `1`！**） |
| 8 | `1` | ✓ `[1,2,5]` | × `[3,4,5,1]`（连环缺页开始） |
| 9 | `2` | ✓ `[1,2,5]` | × `[4,5,1,2]` |
| 10 | `3` | × `[2,5,3]` | × `[5,1,2,3]` |
| 11 | `4` | × `[5,3,4]` | × `[1,2,3,4]` |
| 12 | `5` | ✓ `[5,3,4]`（**合计 9 次**） | × `[2,3,4,5]`（**合计 10 次！**） |

数学根源在于**栈属性（Inclusion / Stack Property）**：任意时刻 `t`，在容量 `m` 下驻留内存的集合 `S(t, m)` 总是满足 `S(t, m) ⊆ S(t, m+1)`。LRU 与 OPT 满足栈属性，因此增加内存绝不可能导致额外缺页；而 FIFO 和单圈 Clock 破坏了该包含关系，便可能发生 Belady 异常。

<details>
<summary>数学推导（可选看）：栈属性（包含关系）为何能保证"加内存不会更差"</summary>

记 $S(t, m)$ 为前 $t$ 次访问结束后、容量为 $m$ 时驻留内存的页集合。若对任意 $t$ 都有

$$
S(t, m) \subseteq S(t, m+1)
$$

就称算法满足栈属性。此时第 $t+1$ 次访问的页若在容量 $m$ 下命中，则它也在容量 $m+1$ 的集合里，必然命中；容量 $m$ 缺页时，容量 $m+1$ 可能命中。因此缺页数随容量单调不增，Belady 异常不可能发生。

- **LRU**：$S(t,m)$ 是"最近访问过的 $m$ 个不同页"，显然是"最近访问过的 $m+1$ 个不同页"的子集。
- **OPT**：$S(t,m)$ 是"未来最早会被再次访问的 $m$ 个页"，同样是 $m+1$ 集合的子集。
- **FIFO**：驻留集合由装入顺序决定，而装入顺序受容量影响，$S(t,m)$ 不一定是 $S(t,m+1)$ 的子集。
- **单圈 Clock**：淘汰位置取决于指针相位与 `A` 位清零历史，容量变化会改变整个扫描节奏，同样不满足包含关系。

反例就是正文的 `[1,2,3,4,1,2,5,1,2,3,4,5]`：3 帧与 4 帧下 FIFO 的驻留集合在中间步骤不再包含，导致 4 帧反而多缺页。

</details>

> **面试怎么答**：不要只背"LRU 有栈属性、FIFO 没有"，要补一句——栈属性保证了"命中集合随容量单调扩大"，所以缺页数单调不增；FIFO/Clock 的驻留集合不满足包含关系，才给了反例可乘之机。

### 生产系统进阶：PFF 调控、Swap/zRAM 与 MGLRU

为了把工作集理论真正落地为可运行的反馈控制系统，现代内核围绕三项技术持续迭代：

- **缺页率频率反馈（PFF, Page Fault Frequency）**：实时监测每个进程的缺页率曲线——若超过上限阈值，说明分配的物理帧数小于工作集，立刻增配帧数（或挂起部分低优先级进程缓解全局压力）；若低于下限阈值，说明分配过剩，回收部分冷帧腾给他人。PFF 是"用观测反馈代替静态配额"的经典思路。
- **Swap、`swappiness` 与 zRAM**：在无硬盘移动设备或高密容器节点上，直接把匿名页写到 SSD 会严重磨损闪存且延迟偏高。Linux 支持 **zRAM**（在 RAM 里划分压缩块设备，用 LZ4/ZSTD 以 2:1~3:1 压缩冷匿名页），并用 `/proc/sys/vm/swappiness`（常见默认值 `60`）调节内核在"丢弃/回收文件 Page Cache"与"交换匿名页"之间的倾向权衡。
- **MGLRU（Multi-Gen LRU，Linux 6.1+ 合入）**：经典双链表只有两代（`active`/`inactive`），面对超大内存（数百 GB）上的复杂多周期访问模式时容易发生过早回收或无效扫描；MGLRU 将页面按访问新旧划分为多代（Generation），周期性扫描页表 `A` 位把活跃页晋升到最新代，目标是降低缺页次数和 `kswapd` 的 CPU 开销。它在 Android 与部分云厂商有落地，但收益强烈依赖负载与内存规模，**不要直接套用别人的百分比，应该在自己的业务上压测**。

## 工作集模型、抖动与 Linux 双链表 LRU

### 工作集（Working Set）与抖动（Thrashing）

一个程序在某段时间窗口 `Δ` 内真正活跃访问的不重复页面集合称为**工作集 `W(t, Δ)`**，其大小为 `WSS_i`。设机器总可用物理页帧数为 `M`，当并发进程的工作集总和超出物理内存时：

$$
\sum_{i=1}^{N} WSS_i > M
$$

灾难性的**抖动（Thrashing）**立刻爆发：每个进程都在疯狂缺页、把刚换进来的页又挤回磁盘；由于几乎所有进程都堵在磁盘 I/O 队列里，CPU 利用率反而暴跌到接近 0%，调度器若不知情又盲目拉起更多进程，系统彻底瘫痪！

```svg
<!-- caption: 图 7-1：系统吞吐/CPU 利用率随多道程序度攀升的抖动（Thrashing）相变曲线（左）与工作集窗口模型（右） -->
<svg viewBox="0 0 760 232" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="232" rx="10" fill="var(--svg-bg)"/>
  <line x1="395" y1="18" x2="395" y2="214" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>

  <!-- Left: Thrashing curve -->
  <text x="195" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">抖动（Thrashing）相变曲线</text>
  <!-- Axes -->
  <line x1="56" y1="184" x2="360" y2="184" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="56" y1="184" x2="56" y2="48" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="208" y="206" text-anchor="middle" font-size="11" fill="var(--svg-muted)">并发进程数（多道程序度 N）</text>
  <text x="24" y="116" text-anchor="middle" font-size="11" fill="var(--svg-muted)" transform="rotate(-90 24 116)">CPU 利用率</text>

  <!-- Safe vs Thrash shaded zone -->
  <rect x="234" y="50" width="124" height="134" fill="var(--svg-rose-soft)" opacity="0.65"/>
  <line x1="234" y1="50" x2="234" y2="184" stroke="var(--svg-rose)" stroke-width="1.3" stroke-dasharray="4 3"/>
  <text x="296" y="70" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">抖动区</text>
  <text x="296" y="86" text-anchor="middle" font-size="10" fill="var(--svg-muted)">ΣWSS &gt; M</text>

  <!-- Curve -->
  <path d="M 56 184 Q 110 100 185 78 Q 222 68 234 74 Q 252 94 274 150 Q 306 174 352 178" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <circle cx="234" cy="74" r="4.5" fill="var(--svg-green)"/>
  <text x="150" y="64" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">最优负载甜点</text>

  <!-- Right: Working set window -->
  <text x="578" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">工作集滑动窗口 W(t, Δ=5)</text>

  <!-- Reference string boxes -->
  <g transform="translate(420, 74)">
    <rect x="0" y="0" width="38" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="19" y="21" text-anchor="middle" font-size="12" fill="var(--svg-muted)">1</text>
    <rect x="40" y="0" width="38" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="59" y="21" text-anchor="middle" font-size="12" fill="var(--svg-muted)">2</text>
    <rect x="80" y="0" width="38" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <text x="99" y="21" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">5</text>
    <rect x="120" y="0" width="38" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <text x="139" y="21" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">3</text>
    <rect x="160" y="0" width="38" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <text x="179" y="21" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">5</text>
    <rect x="200" y="0" width="38" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <text x="219" y="21" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">4</text>
    <rect x="240" y="0" width="38" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <text x="259" y="21" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">3</text>
    <rect x="280" y="0" width="38" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
    <text x="299" y="21" text-anchor="middle" font-size="12" fill="var(--svg-muted)">…</text>
  </g>
  <rect x="498" y="68" width="202" height="44" rx="6" fill="none" stroke="var(--svg-accent)" stroke-width="2" stroke-dasharray="5 3"/>
  <text x="599" y="130" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">Δ = 5 个最近访问 → 当前时刻 t</text>
  <rect x="434" y="148" width="286" height="50" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="577" y="170" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">W(t, 5) = { 3, 4, 5 }  ⇒  WSS = 3 帧</text>
  <text x="577" y="188" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">只要挂起部分进程使 ΣWSS ≤ M，即可消除抖动</text>
</svg>
```

<details>
<summary>数学推导（可选看）：工作集、缺页率与有效访问时间的数量级</summary>

工作集 $W(t, \Delta)$ 是时刻 $t$ 之前 $\Delta$ 次（或 $\Delta$ 时间窗）访问过的不同页面集合，大小记为 $WSS$。若并发进程 $i$ 的工作集为 $WSS_i$，物理页帧总数为 $M$，当

$$
\sum_{i=1}^{N} WSS_i > M
$$

时，任何时刻都至少有一个进程拿不到它需要的页，于是反复缺页、换入换出，形成抖动。

再算缺页的代价：设正常访存（含 TLB）耗时 $100\text{ ns}$，一次从 SSD/Swap 换入的缺页耗时 $200\,\mu\text{s}$（$200{,}000\text{ ns}$）。则有效访问时间为

$$
\text{EAT} = (1-p)\times 100 + p \times 200{,}000
$$

若要求平均减速不超过 10%（即 $\text{EAT} \le 110\text{ ns}$），解得 $p \le 10 / 199{,}900 \approx 5.0 \times 10^{-5}$，也就是大约每 2 万次访存最多 1 次缺页。缺页率到 1% 时，EAT 会涨到约 $2099\text{ ns}$，慢了 20 倍。这就是为什么抖动时系统看起来"CPU 很闲但彻底卡死"。

</details>

### Linux 活跃/非活跃双链表 LRU（本质是 LRU-2 + Clock）

真实 Linux 内核（`mm/vmscan.c`）并不维护一条精确的全排序 LRU，而是把**匿名页（Anon，如堆/栈，无后备文件，只能换入 Swap）**和**文件页（File，如可执行代码与 Page Cache，可直接丢弃或回写）**各自拆成两张链表：`active_list` 与 `inactive_list`（如图 7-2）：

- 刚读入的新文件页先放到 **`inactive_list` 头部**，避免顺序大文件扫描把热页挤出内存！
- 若某页在 `inactive_list` 期间再次被访问（`PG_referenced` / PTE `A=1`），它才会被**晋升**至 `active_list` 头部；
- 当 `kswapd` 内核线程发现空闲内存低于低水位线（`WMARK_LOW`）时，从 `active_list` 尾部把冷掉的页降级回 `inactive_list` 头部，并从 `inactive_list` 尾部真正回收释放（脏页先异步回写）。

```svg
<!-- caption: 图 7-2：Linux 活跃/非活跃双链表 LRU 页面回收机制与抗顺序扫描污染路径 -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar7g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="ar7a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
    <marker id="ar7r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="220" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">Linux Active / Inactive 双链表 LRU（近似 LRU-2 + 硬件 A 位扫描）</text>

  <!-- Active list -->
  <rect x="52" y="54" width="290" height="58" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="197" y="75" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">Active List（热页保护区）</text>
  <text x="197" y="96" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">Head（最热） ← [P4] [P8] [P2] [P7] → Tail</text>

  <!-- Inactive list -->
  <rect x="408" y="54" width="290" height="58" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="553" y="75" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">Inactive List（新入/候选淘汰）</text>
  <text x="553" y="96" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">Head ← [P9] [P3] [P1] [P6] → Tail（先回收）</text>

  <!-- Promote arrow: Inactive -> Active -->
  <path d="M 424 112 Q 375 150 326 112" fill="none" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar7g)"/>
  <text x="375" y="150" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">再次访问 (A=1) → 晋升</text>

  <!-- Demote arrow: Active -> Inactive -->
  <path d="M 326 54 Q 375 26 424 54" fill="none" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#ar7a)"/>
  <text x="375" y="42" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-amber)">变冷降级</text>

  <!-- New page entry -->
  <rect x="444" y="160" width="128" height="36" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="508" y="182" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">新文件页 / 顺序扫描</text>
  <line x1="508" y1="160" x2="508" y2="116" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar7a)"/>

  <!-- Reclaim output -->
  <rect x="614" y="160" width="120" height="36" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="674" y="182" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-rose)">kswapd 回收/Swap</text>
  <line x1="664" y1="112" x2="664" y2="156" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#ar7r)"/>

  <text x="197" y="180" text-anchor="middle" font-size="11" fill="var(--svg-muted)">单次全表扫描仅在 Inactive 头尾穿行，不污染 Active 热页</text>
</svg>
```

这套设计是"工程近似"的典型：精确 LRU 要给每次访存打时间戳或在链表里移动节点，代价高且需要锁；双链表把"是否被再次访问"压缩成一次 `A` 位/`PG_referenced` 检查，既便宜又能抗顺序扫描。代价是它并非严格的 LRU，某些访问模式（比如反复扫描略大于内存的工作集）下表现不如理论 LRU；Linux 后续用 MGLRU 在多代结构上继续改进。

## `mmap` 按需分页与 OOM Killer 打分逻辑

### `mmap`：将文件与内存统一为同一种抽象

调用 `mmap(addr, len, prot, flags, fd, offset)` **并不会立刻把文件读进内存，也不会立刻分配物理页！** 它仅仅在进程地址空间里登记一条新的 `vm_area_struct`（VMA）记录。直到程序首次解引用其中某个字节时，才触发 `#PF` **按需分页（Demand Paging）**：

- **匿名映射（`MAP_ANONYMOUS`）**：`malloc()` 大于一定阈值（glibc 默认约 `128 KB`，实际会随分配历史动态调整，可通过 `mallopt` 调）时底层调用它；首次写入时内核分配一页清零物理页填进 PTE。注意 Linux 还有一个极巧的**零页共享优化（Zero Page）**：如果进程 `mmap` 了 `1 GB` 匿名内存但**只读不写**，内核甚至不分配 1 GB 物理 RAM，而是让全部 PTE 共享指向同一张只读全零物理页；直到写入瞬间才触发 COW 分配真实物理页。
- **文件映射（`MAP_SHARED` vs `MAP_PRIVATE`）**：共享动态库 `.so`（如 `libc.so`）被 100 个进程以 `MAP_PRIVATE | PROT_READ | PROT_EXEC` 映射，物理内存中只需留存**一份**只读代码页；若某进程写入 `MAP_PRIVATE` 页，则触发 COW 私有复制而不修改磁盘文件；若是 `MAP_SHARED`，修改会直接反映在 Page Cache 中供其他进程立即可见并最终回写磁盘。

**`mmap` 真的总是比 `read`/`write` 更快吗？** 这是系统面试中的经典陷阱。对于**随机频繁访问热文件且单次读取很小**的场景，`mmap` 省掉了"内核缓冲 → 用户缓冲"的 `memcpy` 与 `syscall` 切换开销，性能确实更优；但在**大文件一次性顺序读取**或者**高并发频繁映射/解除映射（`munmap`）**时，`mmap` 每跨过一个 4 KB 边界就要触发一次昂贵的 `#PF` 异常（比批量 `read(fd, buf, 1MB)` 一次陷入内核搬回 256 页反而慢！），且多线程 `munmap` 会引发沉重的 **`mmap_lock` 写锁争抢与跨核 TLB Shootdown IPI**。此外，用 `mmap` 写文件若遇到磁盘 I/O 错误无法像 `write()` 那样干净返回 `-EIO`，而会直接向进程投递难以优雅捕获的 `SIGBUS` 信号。因此大型数据库（如 PostgreSQL、MySQL InnoDB）仍倾向于自行管理用户态缓冲池 + 异步直接 I/O（`O_DIRECT`）。另外两个实用参数：`MAP_POPULATE` 可以在映射时预读并预分配页，减少运行期缺页；`madvise(MADV_SEQUENTIAL)` / `MADV_DONTNEED` 可以提示内核访问模式、主动释放冷页，但要结合具体内核版本与访问模式验证。

### 小实验：`MAP_PRIVATE` 与 `MAP_SHARED` 的差别

用 Python 的 `mmap` 模块（`ACCESS_WRITE` 对应 `MAP_SHARED`，`ACCESS_COPY` 对应 `MAP_PRIVATE`）就能直观看到"改内存会不会改文件"：

```python
# mmap_visibility.py —— ACCESS_WRITE(MAP_SHARED) 写回文件，ACCESS_COPY(MAP_PRIVATE) 只改私有副本
import mmap, os, tempfile

path = os.path.join(tempfile.gettempdir(), "mmap_demo.txt")
with open(path, "wb") as f:
    f.write(b"ORIGINAL-DATA")

# 1) 共享映射：修改会写回文件
with open(path, "r+b") as f:
    mm = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_WRITE)
    mm[0:1] = b"S"                      # ORIGINAL -> SRIGINAL
    mm.flush()
    mm.close()
print("after MAP_SHARED :", open(path, "rb").read())

# 2) 私有映射：只修改进程内副本，文件保持原样
with open(path, "r+b") as f:
    mm = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_COPY)
    mm[0:1] = b"P"
    print("in-memory copy   :", bytes(mm[:5]))
    mm.close()
print("after MAP_PRIVATE:", open(path, "rb").read())
os.remove(path)
```

预期输出（Windows/Linux 行为一致）：

```text
after MAP_SHARED : b'SRIGINAL-DATA'
in-memory copy   : b'PRIGI'
after MAP_PRIVATE: b'SRIGINAL-DATA'
```

这里的 `ACCESS_COPY` 在底层就是 `MAP_PRIVATE`：写入触发 COW，只在当前进程的页表里换成新物理页，磁盘文件和其他映射者都看不到。`MAP_SHARED` 的修改则先进入 Page Cache，再由内核回写到文件；`msync`/`mmap.flush` 只是要求把脏页同步刷盘，并不是"写了才生效"。

### OOM Killer：绝境下的"弃车保帅"

当物理 RAM 和 Swap 双双耗尽、且 `kswapd` 回收不到足够页帧时，Linux 启动 **OOM Killer（Out-of-Memory Killer）**，遍历所有进程计算灾难得分 `oom_badness`（大致按总物理内存与 Swap 占用比例归一到 `[0, 1000]`，再加上管理员配置的微调项 `oom_score_adj ∈ [-1000, +1000]`）：

<details>
<summary>数学推导（可选看）：OOM Killer 的 oom_badness 打分口径</summary>

Linux 的 OOM 打分（`oom_badness()`）会把进程占用的物理内存折算成一个 $[0, 1000]$ 的基础分，再叠加 `oom_score_adj`。一个便于理解的近似是：

$$
\text{score}(p) \approx \frac{\text{RSS}(p) + \text{Swap}(p) + \text{PageTables}(p)}{\text{Total RAM} + \text{Total Swap}} \times 1000 + \text{oom\_score\_adj}(p)
$$

内核实际计算还会考虑页表字节数、进程是否已经被 OOM 过、以及调度相关字段，不同版本的细节略有差异；但"占得越多越容易被杀、`oom_score_adj` 越低越安全"这个结论是稳定的。`oom_score_adj = -1000` 表示免疫，`+1000` 表示优先被杀。容器场景下 cgroup 还有自己的 OOM 域，第 9 章会讲。

</details>

其中 `oom_score_adj = -1000`（如 `sshd`、`systemd` 或核心监控代理）表示免疫被杀；得分最高者将收到不可捕获的 **`SIGKILL (9)`**，在几毫秒内归还巨量物理页救活整台主机。注意：`oom_score_adj` 只是**调整**而不是魔法，父进程的分数、进程名等也会影响内核选择；线上给核心服务设 `-1000` 要谨慎，搞不好会让真正该被杀的进程活着、把系统拖死。

> [!NOTE]
> **为何 `malloc(10GB)` 成功返回后程序却在半小时后被 OOM 杀掉？** Linux 默认开启 **Memory Overcommit（超额承诺）**——只要虚拟地址空间够用，`malloc` 只是记账画大饼；直到真正逐页写入触发 `#PF` 时内核才兑现物理帧，一旦透支超出总内存，就会唤醒 OOM Killer。这也是为什么"申请成功"不等于"内存到手"，压测时要用真实写入（`memset`/逐页 touch）而不是只调用 `malloc`。

### 内存映射的工程诊断：`mincore` 与 `pagefault` 指标

排查线上程序是否因为缺页引发延迟毛刺时，务必区分两种本质不同的缺页事件（可用 `/usr/bin/time -v` 或 `ps -o min_flt,maj_flt` 观察）：

- **次要缺页（Minor Page Fault / Soft Fault）**：目标物理页其实**已经在内存中**（例如 `fork` 后的 COW 写入、共享库 `.so` 已在 Page Cache、或匿名零页初次兑现），内核仅需改写 PTE 建立映射即可完成，耗时通常在微秒级；
- **主要缺页（Major Page Fault / Hard Fault）**：目标页不在物理内存中，内核必须挂起线程发起**真正的磁盘/Swap I/O** 把数据读回 RAM，耗时飙升至毫秒级（慢 3–4 个数量级！）。生产服务若持续出现高 `maj_flt`，基本等同于正在遭受工作集溢出或抖动攻击。

补充两个常用观测点：`/proc/pressure/memory`（PSI，内核需开启 `CONFIG_PSI`，较新发行版默认有）能给出"因为内存压力而 stall 的时间占比"，比单看 `free` 更贴近用户体验；`mincore()` 系统调用可以查询一段映射中哪些页当前常驻内存，适合做 mmap 缓存命中率诊断。

## 完整可运行代码：Python 页面置换算法与 Belady 异常实验

下面的脚本零依赖运行，同时对比 `FIFO`、`LRU`、`Clock`、`OPT` 以及简化版 `LRU-2` 在 Belady 反例、经典 20 次访问串以及模拟"全表扫描污染热点"场景下的缺页率。

```python
# page_replace_sim.py —— FIFO/LRU/Clock/OPT/LRU-2 与 Belady 异常对比实验
from collections import deque

def fifo(seq, cap):
    frames, q, faults = [], deque(), 0
    for p in seq:
        if p not in frames:
            faults += 1
            if len(frames) < cap:
                frames.append(p)
                q.append(p)
            else:
                victim = q.popleft()
                frames[frames.index(victim)] = p
                q.append(p)
    return faults

def lru(seq, cap):
    frames, faults = [], 0
    for p in seq:
        if p in frames:
            frames.remove(p)
            frames.append(p)
        else:
            faults += 1
            if len(frames) >= cap:
                frames.pop(0)
            frames.append(p)
    return faults

def clock(seq, cap):
    frames, ref, hand, faults = [], [], 0, 0
    for p in seq:
        if p in frames:
            ref[frames.index(p)] = 1
        else:
            faults += 1
            if len(frames) < cap:
                frames.append(p)
                ref.append(1)
            else:
                while ref[hand] == 1:
                    ref[hand] = 0
                    hand = (hand + 1) % cap
                frames[hand] = p
                ref[hand] = 1
                hand = (hand + 1) % cap
    return faults

def opt(seq, cap):
    frames, faults = [], 0
    for i, p in enumerate(seq):
        if p not in frames:
            faults += 1
            if len(frames) < cap:
                frames.append(p)
            else:
                def next_use(x):
                    try:
                        return seq.index(x, i + 1)
                    except ValueError:
                        return float("inf")
                victim = max(frames, key=next_use)
                frames[frames.index(victim)] = p
    return faults

def lru2_active_inactive(seq, cap):
    # 模拟 Linux 双链表：新页入 inactive，二次命中晋升 active
    active_cap = max(1, cap // 2)
    inactive_cap = cap - active_cap
    active, inactive, faults = [], [], 0
    for p in seq:
        if p in active:
            active.remove(p); active.append(p)
        elif p in inactive:
            inactive.remove(p); active.append(p)
            if len(active) > active_cap:
                inactive.append(active.pop(0))
        else:
            faults += 1
            if len(active) + len(inactive) >= cap:
                if inactive: inactive.pop(0)
                else: active.pop(0)
            inactive.append(p)
            if len(inactive) > inactive_cap and len(active) < active_cap:
                active.append(inactive.pop(0))
    return faults

if __name__ == "__main__":
    belady = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5]
    print("=== Belady 异常验证 [1,2,3,4,1,2,5,1,2,3,4,5] ===")
    for cap in (3, 4):
        print(f"  帧数={cap}: FIFO={fifo(belady,cap):2d}  Clock={clock(belady,cap):2d}  LRU={lru(belady,cap):2d}  OPT={opt(belady,cap):2d}")

    classic = [7,0,1,2,0,3,0,4,2,3,0,3,2,1,2,0,1,7,0,1]
    print("\n=== 经典 20 次引用串 (帧数=3) ===")
    print(f"  FIFO={fifo(classic,3)}  Clock={clock(classic,3)}  LRU={lru(classic,3)}  OPT={opt(classic,3)}")

    # 抗全表扫描污染实验：热点 {1,2} 交替，中间穿插一次性顺序扫描 100..105
    scan = [1, 2, 1, 2, 100, 101, 102, 103, 104, 105, 1, 2, 1, 2]
    print("\n=== 顺序扫描污染对比 (帧数=4) ===")
    print(f"  纯 LRU={lru(scan,4)}  双链表 LRU-2={lru2_active_inactive(scan,4)}  OPT={opt(scan,4)}")
```

预期输出：

```text
=== Belady 异常验证 [1,2,3,4,1,2,5,1,2,3,4,5] ===
  帧数=3: FIFO= 9  Clock= 9  LRU=10  OPT= 7
  帧数=4: FIFO=10  Clock=10  LRU= 8  OPT= 6

=== 经典 20 次引用串 (帧数=3) ===
  FIFO=15  Clock=14  LRU=12  OPT= 9

=== 顺序扫描污染对比 (帧数=4) ===
  纯 LRU=10  双链表 LRU-2= 8  OPT= 8
```

在"顺序扫描污染"实验里，纯 LRU 会被 `100..105` 的一次性扫描冲掉热点，后面再访问 `1,2` 时重新缺页；双链表 LRU-2 把新页先放进 inactive，只有第二次访问才晋升，因此扫描页基本停留在 inactive 并被优先淘汰，缺页数从 10 降到 8，接近 OPT 的 8。

## 面试高频与速查

- **Q：LRU 和 Clock 怎么选？** A：LRU 命中率好、满足栈属性，但每次访存都要更新顺序（链表/时间戳），硬件实现代价大；Clock 用 PTE 的 `A` 位做"二次机会"，一次扫描就能近似 LRU，工程上便宜得多。真实系统常用的是"近似 LRU"，不是教科书里的严格 LRU。
- **Q：什么是 Belady 异常？为什么 LRU 没有？** A：给更多物理帧，缺页反而增加。LRU 和 OPT 满足栈属性（容量 `m` 的驻留集合总是容量 `m+1` 的子集），所以缺页数随容量单调不增；FIFO 和单圈 Clock 不满足，存在反例。
- **Q：工作集和抖动是什么关系？** A：工作集是进程在当前时间窗内真正活跃访问的页面集合；当所有并发进程的工作集之和超过物理帧数时，进程反复缺页换入换出，CPU 大量时间耗在 I/O 等待上，这就是抖动。对策是降低并发度、加内存、限流，或调整回收策略。
- **Q：`free` 里 `buff/cache` 很高，是内存泄漏吗？** A：不一定。Page Cache 是内核用空闲内存缓存文件页，可随时回收。看 `available` 而不是 `free`；如果 `available` 持续走低、`majflt`/`si`/`so` 上升，才更可能是真实压力。容器里还要看 cgroup 的 `memory.current`/`memory.stat`。
- **Q：`mmap` 比 `read` 快吗？** A：看场景。随机访问热文件、小粒度读时，`mmap` 省掉一次内核到用户态的拷贝和系统调用，通常更快；大文件一次性顺序读、或频繁映射/解除映射时，缺页开销、`mmap_lock` 争抢和 TLB Shootdown 会让它不如批量 `read`/`write`，数据库/日志系统常选后者或 `O_DIRECT`。
- **Q：`MAP_SHARED` 与 `MAP_PRIVATE` 的区别？** A：`MAP_SHARED` 的写入对其他映射者可见并会回写文件（Page Cache）；`MAP_PRIVATE` 写入触发 COW，只改本进程副本，不影响文件。`fork` 后的父子页也是 COW，和 `MAP_PRIVATE` 是同一套机制。
- **Q：为什么 `malloc` 成功，进程后来却被 OOM 杀掉？** A：Linux 默认 overcommit，`malloc` 只承诺虚拟地址空间；真正逐页写入触发缺页时才分配物理页。写入总量超过可用内存/Swap 或 cgroup 限额时，OOM Killer 才会出手。
- **Q：minor fault 和 major fault 的区别？** A：minor 是页已在内存（零页、Page Cache、COW），只需建立映射；major 需要从磁盘/Swap 读入。线上延迟毛刺更应关注 `majflt`，`minflt` 高更多是"分配/映射"的正常成本。
- **Q：`mmap` 一个文件，访问超过文件长度的区域为什么会 `SIGBUS` 而不是 `SIGSEGV`？** A：映射本身是合法的 VMA，但对应的文件偏移没有后备数据块，内核无法把这一页填进来，于是发 `SIGBUS`。用 `ftruncate` 先扩文件、或确保访问范围不超过文件大小即可避免。
- **Q：OOM Killer 怎么选进程？** A：按 `oom_badness` 打分（占用内存越多分越高），再叠加 `oom_score_adj`；最高分进程通常收到 `SIGKILL`。生产上给关键进程设负分、给可牺牲的批处理设正分，比"祈祷别杀我"靠谱。

### 一句话记住

- 缺页不是 bug，是内存管理的正常工作方式；`majflt` 才是延迟杀手。
- LRU 是理想，Clock 是工程，双链表 LRU 是 Linux 的折中；栈属性是判断"加内存会不会更差"的钥匙。
- 工作集总和超过物理内存，就会从"跑得慢"掉进"抖动"；先降并发，再谈加内存。
- `mmap` 省的是拷贝，不是缺页；顺序大文件用批量 I/O，随机热文件才考虑映射。
- 看到"服务突然消失"，先查 `dmesg`/`memory.events` 是不是 OOM，再谈代码。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 服务器内存刚满但 `free` 显示 `buff/cache` 很高，误以为发生内存泄漏 | Linux 会把空闲物理页积极用作 Page Cache 加速文件读写，随时可无痛回收 | 看 `free -h` 中的 **`available`** 列而非 `free` 列；必要时用 `smem` / `slabtop` 细分匿名页与内核 Slab |
| 磁盘 I/O 飙到 100%、系统 SSH 都敲不进字，CPU 却显示很闲 | 典型内存抖动（Thrashing）：工作集大于物理内存，全员卡在 Swap 换入换出 | 用 `vmstat 1` 检查 `si`/`so`（swap in/out）；扩容内存、下调 `vm.swappiness` 或限流并发度 |
| 机器重启/半夜服务突然消失，应用日志没有任何异常报错 | 被内核 **OOM Killer** 发出 `SIGKILL` 瞬间杀灭 | 排查 `dmesg -T \| grep -i "killed process"`；给关键服务设置适当 `oom_score_adj` 或启用 cgroup 内存限额 |
| `mmap` 文件后超过文件当前长度访问报 **`SIGBUS`** 而非 `SIGSEGV` | 地址落在合法 VMA 内但磁盘文件本身没有对应的后备块（与未映射的 `SIGSEGV` 不同） | 写 `MAP_SHARED` 文件前务必先 `ftruncate()` 扩充文件大小 |
| 容器内存没超 `memory.max`，但 cgroup 却触发 OOM | cgroup 的 `memory.current` 同时统计匿名页 **和** Page Cache（文件页）；缓存虽可回收，但在压力下仍可能触发 reclaim/OOM | 看 `memory.stat` 里的 `anon`/`file`/`slab`；给容器留余量，或对可回收文件页用 `MADV_DONTNEED`/限制缓存 |
| `mmap` 大文件后 RSS 快速上涨，以为泄漏 | 文件映射的常驻页会体现在 RSS/`Shared` 里，但可回收，不一定代表匿名内存泄漏 | 用 `smaps_rollup` 看 `Shared_Clean`/`Private_Dirty`/`Anonymous`；用 `mincore` 或 `MADV_DONTNEED` 验证 |
| 自己算的 Clock 缺页数与教材/脚本对不上 | hand 初始位置、命中后是否推进、`A` 位何时清零、扫描范围等实现细节不同 | 固定规则再对比；用本章脚本逐步打印帧状态，别只盯最终数字 |
| 业务做了大量 `mmap`/`munmap` 后 P99 抖动，CPU 不高 | `mmap_lock` 争抢、TLB Shootdown、缺页集中在少数线程 | 复用映射（内存池/连接池）、批量映射；用 `perf`/`strace` 定位；考虑 `MAP_POPULATE` 预热 |

### 排错命令与定位步骤

下面这套顺序适合"内存告警/延迟毛刺/服务消失"三类问题。不同发行版的 `free`、`vmstat` 列名略有差异，以本机 `--help`/man page 为准：

```bash
# 1) 全局视角：available、cache、anon、swap 各占多少？
free -h
grep -E 'MemAvailable|Cached|AnonPages|SwapTotal|SwapFree' /proc/meminfo

# 2) 是否有换入换出与抖动？si/so 持续非零 + wa 高 + r 高，是典型信号
vmstat 1 5
cat /proc/pressure/memory 2>/dev/null   # PSI：some/full 的 avg10/avg60 是否飙升

# 3) 找内存大户，并看它的匿名页/文件页/共享页构成
ps -eo pid,comm,rss,vsz --sort=-rss | head -n 15
cat /proc/<pid>/smaps_rollup
grep -E 'VmRSS|VmSwap|RssAnon|RssFile|VmPTE' /proc/<pid>/status

# 4) 确认是不是 OOM Killer 干的
dmesg -T | grep -Ei 'oom|killed process|out of memory' | tail -n 20
cat /sys/fs/cgroup/<path>/memory.events 2>/dev/null   # 容器/cgroup 场景

# 5) 缺页与 mmap 行为：看 major/minor fault 与映射系统调用
/usr/bin/time -v <command> 2>&1 | grep -Ei 'page faults|maximum resident'
strace -e trace=mmap,munmap,brk,madvise,mincore -p <pid> 2>&1 | head -n 30
```

排查时先回答三个问题：**有没有真实内存压力（`si`/`so`、PSI、`majflt`）？内存花在匿名页还是文件页（`smaps_rollup`、`memory.stat`）？有没有 OOM 记录（`dmesg`、`memory.events`）？** 三个答案定下来，修复方向基本就清楚了：匿名页涨是泄漏/工作集过大，文件页涨多半是缓存，OOM 记录则直接指向"谁被杀了、为什么"。

### 工程实践建议

- **监控看 `available`、`majflt`、`si`/`so` 和 PSI，而不是单看 `free` 或 RSS**；容器里同时采集 `memory.current` 与 `memory.stat`。
- **给关键进程设置合理的 `oom_score_adj` 与资源限额**：数据库/接入层可适当负分，批处理/离线任务正分；但别把整机杀不死的进程堆满，否则系统可能卡死而无人被回收。
- **`mmap` 选型先做基准测试**：随机热读、共享只读大文件适合；顺序大文件、频繁映射/解除映射、写文件要慎用。写 `MAP_SHARED` 前先 `ftruncate`，并处理 `SIGBUS`。
- **降低运行时缺页与映射抖动**：热数据预取（`MAP_POPULATE`/`readahead`）、复用缓冲、避免在请求路径上 `munmap`；大量小对象用内存池，而不是不断 `mmap`。
- **调 `swappiness`/zRAM/大页前先量化**：没有压测数据就不要改默认值；改动后观察 `si`/`so`、延迟分位、CPU 和 OOM 次数是否真的改善。

## 实战小任务

**目标**：用 20–30 分钟观察一次"Page Cache 上涨"与"匿名内存上涨"的区别，并在有 cgroup/容器的环境里复现一次 OOM 被杀；把 `free`、`vmstat`、`smaps`、`dmesg` 的输出和本章概念对上号。

### 步骤

1. 准备一个 256 MB 的临时文件并读一遍，观察 Page Cache；再运行匿名内存脚本，观察 RSS 与 minor fault。
2. 在另一个终端运行 `vmstat 1` 或反复 `free -h`，对比两种"内存上涨"时 `available`、`buff/cache`、`AnonPages` 的变化。
3. 可选（推荐）：用 `systemd-run` 或 Docker 给进程限制 128 MB 内存，运行同一个脚本申请 256 MB，观察 OOM 记录。

`anon_touch.py`（Linux；`ru_maxrss` 在 Linux 上单位是 KB）：

```python
# anon_touch.py —— 分配并逐页写入 N MB 匿名内存，打印 minor fault 与 RSS
import resource, sys, time

mb = int(sys.argv[1]) if len(sys.argv) > 1 else 128
hold = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0
before = resource.getrusage(resource.RUSAGE_SELF).ru_minflt
buf = bytearray(mb * 1024 * 1024)          # 只拿到虚拟地址空间，尚未逐页兑现
for off in range(0, len(buf), 4096):       # 每 4 KB 写一个字节，触发缺页
    buf[off] = 1
after = resource.getrusage(resource.RUSAGE_SELF).ru_minflt
rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
print(f"allocated={mb} MB, minor_fault_delta={after - before}, maxrss≈{rss_mb:.0f} MB")
if hold > 0:
    print(f"holding {hold}s ...")
    time.sleep(hold)
```

实验命令：

```bash
# A. 先看 Page Cache：读一个 256 MB 文件
dd if=/dev/zero of=/tmp/cache-test.bin bs=1M count=256 status=none
free -h
cat /tmp/cache-test.bin > /dev/null       # 把文件读进 Page Cache
free -h                                   # 观察 buff/cache 上升、available 仍较充足

# B. 再看匿名页：申请并逐页写入 256 MB，后台保持 10 秒
python3 anon_touch.py 256 10 &
sleep 2
free -h                                   # AnonPages 上升，RSS 约 256 MB
vmstat 1 2                                # 看 si/so 是否非零（没有 Swap 压力时应接近 0）
cat /proc/pressure/memory 2>/dev/null
wait

# C. 可选：在 128 MB 限额下重跑，观察 OOM（需要 cgroup v2 用户委托或 Docker）
systemd-run --user --scope -p MemoryMax=128M python3 anon_touch.py 256
# 或者：docker run --rm --memory=128m -v "$PWD":/w -w /w python:3.12-slim python3 anon_touch.py 256
# 若被 OOM：查看 dmesg -T | grep -i oom，或 docker inspect 的 OOMKilled 字段
```

### 预期输出

`anon_touch.py 256` 的典型输出（具体数字随环境略有差异）：

```text
allocated=256 MB, minor_fault_delta=65536, maxrss≈262 MB
holding 10s ...
```

`free -h` 在 A、B 两步的示意对比（列名因发行版而异）：

```text
# A 之后：文件页进入 cache
               total        used        free      shared  buff/cache   available
Mem:           15Gi        1.5Gi       10.2Gi        30Mi       3.3Gi        13Gi
Swap:         2.0Gi          0B       2.0Gi

# B 之后：匿名页上涨，buff/cache 可能被回收一部分
               total        used        free      shared  buff/cache   available
Mem:           15Gi        2.4Gi       7.3Gi        30Mi       5.3Gi        11Gi
Swap:         2.0Gi          0B       2.0Gi
```

> 数字只用于说明趋势：`available` 同时考虑可回收的 Page Cache，所以它比 `free` 更能反映"还能给新进程用多少"。

### 验收标准

- 能说明 A 步中 `buff/cache` 上涨为什么不是内存泄漏：文件页可回收，`available` 没有等比例下降。
- 能解释 B 步的 `minor_fault_delta` 约等于 `256 × 1024 / 4 = 65536`：每个 4 KB 页首次写入触发一次 minor fault，不需要磁盘 I/O。
- 能指出 B 步 `vmstat` 的 `si`/`so` 接近 0 说明没有发生 Swap 抖动；如果持续非零且 `wa` 高，才需要考虑降并发/加内存。
- 可选 C 步中，进程被 OOM 杀掉且宿主机其他进程存活；能从 `dmesg`/`memory.events`/`docker inspect` 找到证据，并解释"限制只作用于该 cgroup"。
- 能区分 `SIGKILL`（OOM，不可捕获）与本任务中 Python 正常退出；能说清 `oom_score_adj` 在其中起什么作用。

### 可选扩展

- 给 `page_replace_sim.py` 增加一个 `lru_k(seq, cap, k=2)`：只有第 `k` 次访问才进入活跃队列，然后在 `[1,2,3,4,1,2,5,...]` 与扫描序列上对比 LRU、LRU-K 与 OPT。
- 在 `anon_touch.py` 里用 `mmap.mmap(-1, size)` 替代 `bytearray`，并尝试 `madvise(MADV_DONTNEED)` 主动释放部分页，观察 `minflt` 与 `VmRSS` 变化。
- 用 `systemd-run --user --scope -p MemoryHigh=... -p MemoryMax=...` 观察 `memory.high` 的柔性节流与 `memory.max` 的硬杀区别（若系统支持）。
- 把 `page_replace_sim.py` 改成逐 step 打印 `frames/ref/hand`，与正文的 Clock 手算表逐步对照。

## 本章小结

- 页面置换在"物理帧有限"时选择牺牲页：OPT 是理论下界，LRU 满足栈属性、命中率高但实现贵，Clock 用 `A` 位做二次机会，是工程折中；LRU-K 用来抵抗全表扫描等一次性访问污染。
- Belady 异常的本质是"驻留集合不满足包含关系"；LRU/OPT 因为满足栈属性，增加内存不会让缺页变多。
- 工作集是进程当前真正需要的页面集合；工作集总和超过物理内存时进入抖动，表现为 CPU 利用率下降、I/O 飙升、`si`/`so` 持续非零。
- Linux 用匿名/文件两类页面 + 活跃/非活跃双链表近似 LRU-2；`kswapd` 按水位线回收，`swappiness` 调节文件页与匿名页的取舍，MGLRU 是更新一代的改进。
- `mmap` 把文件和匿名内存统一成 VMA + 按需缺页；`MAP_SHARED` 写回文件，`MAP_PRIVATE` 走 COW；随机热读有利，顺序大文件/频繁映射要谨慎。
- OOM Killer 在内存耗尽时按占用打分并参考 `oom_score_adj` 杀进程；`malloc` 成功不等于物理页到手，真正写入才兑现；查 OOM 先看 `dmesg`、`memory.events`、`smaps`。

下一章会接着往下走：`mmap` 映射的文件页、Swap 换出的页最终都落在磁盘上；磁盘上的文件又是怎么从扇区组织成 inode、目录和日志，断电时又靠什么保住一致性。

## 动手练习与思考题

1. **Belady 异常的直觉判定**：为什么 **LRU** 和 **OPT** 绝不会出现 Belady 异常，而 **FIFO** 和朴素 **Clock** 却可能出现？请用集合包含关系严格说明。

<details>
<summary>参考答案与解题思路</summary>

判断准则为**栈属性（Stack Property）**：对于任意引用序列与任意时刻 `t`，若容量为 `m` 时驻留内存的页集合 `M(t, m)` 始终满足 `M(t, m) ⊆ M(t, m+1)`，则增加帧数只能让原本缺页的访问变成命中，绝不可能增加缺页。

LRU 总是保留"最近访问过的 `m` 个不同页面"，它显然是"最近访问过的 `m+1` 个不同页面"的子集；OPT 总是保留"未来最早会被再次访问的 `m` 个页面"，也是 `m+1` 集合的子集。而 FIFO（按装入时间）和单圈 Clock（取决于指针扫描时序与清零相位）都不满足该包含性质，故均存在增加帧数反而多缺页的反例。

面试时可以补一句：栈属性是"充分条件"，满足它的一定没有 Belady 异常；不满足的算法未必对所有序列都异常，但一定存在反例。

</details>

2. **增强型 Clock 优先级判断**：在考虑脏位 `D` 的增强型 Clock 算法中，当前有 4 个候选页：`A(A=0, D=1)`、`B(A=1, D=0)`、`C(A=0, D=0)`、`D(A=1, D=1)`。请写出它们的合理淘汰优先级顺序并说明理由。

<details>
<summary>参考答案与解题思路</summary>

淘汰优先级从最优先到最后：

1. **`C (A=0, D=0)`**：近期未访问且**干净**——直接丢弃无需磁盘写回，代价最低。
2. **`A (A=0, D=1)`**：近期未访问但为**脏页**——需写回磁盘，但至少近期不热。
3. **`B (A=1, D=0)`**：近期用过但干净——经第一圈清零 `A` 后可免回写淘汰。
4. **`D (A=1, D=1)`**：近期既用过又是脏页——代价最高，最有可能马上再被访问并再次变脏，应最后淘汰。

思路：先按"是否近期访问过"筛，再按"是否需要写回"筛；增强型 Clock 通常先找 `(A=0, D=0)`，找不到再找 `(A=0, D=1)`，把 `A=1` 的页留到下一轮。

</details>

3. **Page Fault 服务耗时对整体性能的影响**：某系统正常内存访问（含 TLB）平均耗时 `100 ns`；若发生一次从 SSD 换入的缺页中断，服务耗时为 `200 μs`（`200,000 ns`）。若要求缺页带来的平均减速不超过 `10%`（即有效访问时间 ≤ `110 ns`），最大可容忍的缺页率 `p` 是多少？

<details>
<summary>参考答案与解题思路</summary>

列式：

$$
\text{EAT} = (1 - p) \times 100 + p \times 200{,}000 \le 110
$$

$$
199{,}900 \, p \le 10 \implies p \le \frac{10}{199{,}900} \approx \mathbf{5.0 \times 10^{-5}}
$$

也就是说，**每 20,000 次内存访问最多只能出现 1 次缺页**！一旦缺页率升至 `1%`，有效访问时间就会暴涨 20 倍变为 `2,099 ns`——这就是抖动灾难的可怕量化体现。

思路：缺页代价比正常访问高约 2000 倍，所以可容忍的缺页率必须非常低；实际系统靠局部性和 Page Cache 把 major fault 压到极低水平。

</details>

4. **`mmap` `MAP_PRIVATE` 与 `fork` 的共通点**：如果进程 A 用 `mmap(..., MAP_PRIVATE, fd, 0)` 映射了一个 100 MB 的只读数据文件并修改了其中 1 个字节，磁盘上的原文件会被改动吗？内核在这个写入瞬间动用了哪项和 `fork()` 完全相同的机制？

<details>
<summary>参考答案与解题思路</summary>

磁盘上的原文件**完全不会被改动**。这动用的正是我们在 [第 2 章](operating-systems-02-process-threads.md) 讲透的**写时复制（COW）**：初始映射到进程页表时内核把 `R/W` 位清零，共享只读的 Page Cache 物理页；写入那 1 个字节的瞬间触发 `#PF`，内核新分配一页匿名物理页并拷贝原页内容、改写该进程 PTE 指向新匿名页并置 `R/W=1`，此后该页脱离原文件并可在必要时换出至 Swap。

补充：`MAP_SHARED` 则不会走 COW，写入直接进 Page Cache 并最终回写文件；若文件偏移没有后备块，还会触发 `SIGBUS`。

</details>
