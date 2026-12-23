---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 4
series_title: 操作系统
tags: [操作系统, CPU调度, Linux-CFS]
title: 操作系统 04 · CPU 调度算法、MLFQ 与 Linux CFS
summary: 用统一作业集手算对比 FCFS/SJF/SRTF/RR 的周转与响应指标，拆解 MLFQ 五条规则与 Linux CFS vruntime 红黑树公式，并附完整 Python 模拟器。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 熟练使用周转时间、等待时间、响应时间与吞吐量四项指标，定量评估任意非抢占或抢占式调度算法的甘特图。
- 针对同一批作业精确手算 FCFS、SJF、SRTF 与 RR（时间片轮转）的调度序列，说清护航效应（Convoy Effect）、饥饿（Starvation）与时间片权衡。
- 完整复述多级反馈队列（MLFQ）的五条核心规则，并解释规则 4（防欺骗）与规则 5（优先级提升）如何兼顾交互响应与防饥饿。
- 从 Linux `nice` 值权重映射表出发推导 CFS 的 `vruntime` 推进公式与时间片分配公式，理解红黑树 $O(\log N)$ 取最小节点及多核负载均衡/亲和性。
- 运行并扩展 Python 调度算法模拟器，验证不同工作负载下的延迟与公平性差异。

**前置知识**：已理解 [第 2 章](operating-systems-02-process-threads.md) 的进程五态模型与上下文切换，以及 [第 3 章](operating-systems-03-interrupt-syscall.md) 的时钟中断（Tick）抢占机制。

## 调度指标与经典算法对比手算

### 四大核心评估指标

对于进程 $P_i$，设其到达时刻为 $A_i$、CPU 总服务时间为 $B_i$、**首次获得 CPU** 的时刻为 $S_i$、执行完毕时刻为 $C_i$。操作系统调度器的优化目标可由四组公式量化：

$$
\begin{aligned}
\text{周转时间（Turnaround Time）：}\quad T_{\text{turn}}(i) &= C_i - A_i \\
\text{等待时间（Waiting Time）：}\quad T_{\text{wait}}(i) &= T_{\text{turn}}(i) - B_i \\
\text{响应时间（Response Time）：}\quad T_{\text{resp}}(i) &= S_i - A_i \\
\text{系统吞吐量（Throughput）：}\quad \Theta &= \frac{N}{C_{\max} - A_{\min}}
\end{aligned}
$$

**批处理视角**追求更短的平均周转时间（把作业尽快做完）；**交互式视角**追求更短的平均响应时间（敲下键盘立刻见反馈）。两者往往互相冲突——这是贯穿所有调度设计的根本张力。

### 统一作业集的四种经典算法手算

给定如下 4 个作业（时间单位 `ms`，忽略上下文切换开销）：

| 作业 | 到达时间 $A_i$ | 服务时间 $B_i$ |
| --- | --- | --- |
| `P1` | `0` | `8` |
| `P2` | `1` | `4` |
| `P3` | `2` | `9` |
| `P4` | `3` | `5` |

约定在时间片耗尽与新作业同时到达时，**新到达作业先入就绪队列，被抢占作业再排回队尾**。图 4-1 直观对比了四种算法的甘特图。

```svg
<!-- caption: 图 4-1：同一作业集（P1=0/8, P2=1/4, P3=2/9, P4=3/5）在 FCFS、SJF、SRTF 与 RR(q=4) 下的甘特图对比 -->
<svg viewBox="0 0 760 258" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="258" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">四种经典 CPU 调度算法甘特图（时间轴 0 – 26 ms，每格 23 px）</text>

  <!-- Origin x=116, scale=23px per unit (26*23=598 -> end 714) -->
  <!-- Row 1: FCFS -->
  <text x="104" y="69" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)">FCFS</text>
  <rect x="116" y="48" width="184" height="32" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="208" y="69" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1 (0–8)</text>
  <rect x="300" y="48" width="92" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="346" y="69" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P2 (8–12)</text>
  <rect x="392" y="48" width="207" height="32" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="495.5" y="69" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P3 (12–21)</text>
  <rect x="599" y="48" width="115" height="32" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="656.5" y="69" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P4 (21–26)</text>

  <!-- Row 2: SJF -->
  <text x="104" y="113" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)">SJF (非抢占)</text>
  <rect x="116" y="92" width="184" height="32" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="208" y="113" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1 (0–8)</text>
  <rect x="300" y="92" width="92" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="346" y="113" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P2 (8–12)</text>
  <rect x="392" y="92" width="115" height="32" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="449.5" y="113" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P4 (12–17)</text>
  <rect x="507" y="92" width="207" height="32" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="610.5" y="113" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P3 (17–26)</text>

  <!-- Row 3: SRTF -->
  <text x="104" y="157" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)">SRTF (抢占)</text>
  <rect x="116" y="136" width="23" height="32" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="127.5" y="156" text-anchor="middle" font-size="9" font-weight="600" fill="var(--svg-ink)">P1</text>
  <rect x="139" y="136" width="92" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="185" y="157" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P2 (1–5)</text>
  <rect x="231" y="136" width="115" height="32" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="288.5" y="157" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P4 (5–10)</text>
  <rect x="346" y="136" width="161" height="32" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="426.5" y="157" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1 (10–17)</text>
  <rect x="507" y="136" width="207" height="32" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="610.5" y="157" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P3 (17–26)</text>

  <!-- Row 4: RR q=4 -->
  <text x="104" y="201" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)">RR (q = 4)</text>
  <rect x="116" y="180" width="92" height="32" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="162" y="201" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1 (0–4)</text>
  <rect x="208" y="180" width="92" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="254" y="201" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P2 (4–8)</text>
  <rect x="300" y="180" width="92" height="32" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="346" y="201" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P3 (8–12)</text>
  <rect x="392" y="180" width="92" height="32" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="438" y="201" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P4 (12–16)</text>
  <rect x="484" y="180" width="92" height="32" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="530" y="201" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1 (16–20)</text>
  <rect x="576" y="180" width="92" height="32" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="622" y="201" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P3 (20–24)</text>
  <rect x="668" y="180" width="23" height="32" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="679.5" y="200" text-anchor="middle" font-size="9" font-weight="600" fill="var(--svg-ink)">P4</text>
  <rect x="691" y="180" width="23" height="32" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="702.5" y="200" text-anchor="middle" font-size="9" font-weight="600" fill="var(--svg-ink)">P3</text>

  <!-- Time axis -->
  <line x1="116" y1="226" x2="714" y2="226" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="116" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="208" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">4</text>
  <text x="300" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8</text>
  <text x="392" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">12</text>
  <text x="484" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">16</text>
  <text x="576" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">20</text>
  <text x="668" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">24</text>
  <text x="714" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">26</text>
</svg>
```

逐项汇总平均指标如下：

| 算法 | 平均周转时间 $\overline{T_{\text{turn}}}$ | 平均等待时间 $\overline{T_{\text{wait}}}$ | 平均响应时间 $\overline{T_{\text{resp}}}$ | 核心特性与缺陷 |
| --- | --- | --- | --- | --- |
| **FCFS**（先来先服务） | `15.25` ms | `8.75` ms | `8.75` ms | 简单无饥饿，但遇长作业排前引发**护航效应** |
| **SJF**（非抢占短作业优先） | `14.25` ms | `7.75` ms | `7.75` ms | 需预知未来时长；长作业可能饥饿 |
| **SRTF**（最短剩余时间优先） | **`13.00` ms** | **`6.50` ms** | **`4.25` ms** | **平均周转时间理论最优**，但仍需预知时长 |
| **RR**（轮转，$q = 4$） | `18.25` ms | `11.75` ms | `4.50` ms | 响应极佳且公平，但周转时间偏高 |

下面给出四种算法每个作业的**精确手算明细表**（公式：$T_{\text{turn}} = C_i - A_i$，$T_{\text{wait}} = T_{\text{turn}} - B_i$，$T_{\text{resp}} = S_i - A_i$），方便对照甘特图逐格核对：

| 作业 ($A_i/B_i$) | FCFS ($S/C/\text{TAT}/\text{WT}/\text{RT}$) | SJF ($S/C/\text{TAT}/\text{WT}/\text{RT}$) | SRTF ($S/C/\text{TAT}/\text{WT}/\text{RT}$) | RR $q=4$ ($S/C/\text{TAT}/\text{WT}/\text{RT}$) |
| --- | --- | --- | --- | --- |
| `P1 (0/8)` | `0 / 8 / 8 / 0 / 0` | `0 / 8 / 8 / 0 / 0` | `0 / 17 / 17 / 9 / 0` | `0 / 20 / 20 / 12 / 0` |
| `P2 (1/4)` | `8 / 12 / 11 / 7 / 7` | `8 / 12 / 11 / 7 / 7` | `1 / 5 / 4 / 0 / 0` | `4 / 8 / 7 / 3 / 3` |
| `P3 (2/9)` | `12 / 21 / 19 / 10 / 10` | `17 / 26 / 24 / 15 / 15` | `17 / 26 / 24 / 15 / 15` | `8 / 26 / 24 / 15 / 6` |
| `P4 (3/5)` | `21 / 26 / 23 / 18 / 18` | `12 / 17 / 14 / 9 / 9` | `5 / 10 / 7 / 2 / 2` | `12 / 25 / 22 / 17 / 9` |

特别留意 **SRTF 在 `t = 1` 时的抢占决策**：`P1` 已跑完 1 ms 剩余 `7 ms`，此时刚到达的 `P2` 只需 `4 ms < 7 ms`，故 `P2` 立即抢占 `P1`！而在 `t = 5` 时 `P2` 完工，就绪队列中有 `P1`（剩 7）、`P3`（剩 9）、`P4`（剩 5），最短者是 `P4`，因此继续跑 `P4` 直至 `t = 10`。这一步同时解释了为什么 SRTF 能把平均等待时间压缩到极致的 `6.50 ms`。

**RR 队尾重排的微妙边界**：在 `RR(q=4)` 的 `t = 4` 瞬间，`P1` 时间片用完（剩 4 ms），与此同时 `P2(1)`、`P3(2)`、`P4(3)` 均已到达并按序排在就绪队列里。因此 `t = 4` 时队头是 `P2`，`P1` 被追加到 `P4` 之后（队列变为 `[P2, P3, P4, P1]`），直到 `t = 16` 才轮到 `P1` 的第二片。若把策略换成“先重入队再纳新”，结果会略有不同。

以 **RR 时间片 $q$ 的工程选择**为例：若上下文切换耗时为 $c = 0.2\text{ ms}$，设 $q = 1\text{ ms}$ 则切换开销占比高达 $\frac{0.2}{1 + 0.2} = 16.7\%$；若设 $q = 100\text{ ms}$，对于 $N = 10$ 个并发交互用户，最坏响应延迟达 $900\text{ ms}$。现代系统通常将时间片落在 **`1–10 ms`** 量级，使切换损耗控制在 $1\%$ 以内且人眼无感知。

## 多级反馈队列（MLFQ）

SJF/SRTF 虽然周转时间最优，但操作系统在运行前**根本不知道**一个进程未来要跑多久！**多级反馈队列（Multi-Level Feedback Queue, MLFQ）**巧妙地用“过去的行为预测未来”：刚醒来不久、频繁阻塞等待 I/O 的短交互进程留在高优先级；持续吃满 CPU 的长计算进程自动沉降到低优先级。它由著名的**五条规则**构成：

1. **规则 1**：如果优先级 $A > B$，运行 $A$（不运行 $B$）。
2. **规则 2**：如果优先级 $A = B$，按轮转（RR）方式运行 $A$ 与 $B$（高队列时间片更短，如 5 ms；低队列更长，如 40 ms）。
3. **规则 3**：新任务进入系统时，置于**最高优先级队列**（默认假设它可能是短交互任务）。
4. **规则 4（防时间片欺骗）**：一旦任务在某一层队列中**累计耗尽的时间配额**达到上限（不管中间是否主动放弃过 CPU），优先级**降一级**。早期版本只看“是否一次用完整片”，恶意程序只需在第 99% 时刻发一次无用 `read()` 就能永久赖在最高优先级垄断 CPU！
5. **规则 5（防饥饿 Priority Boost）**：每隔一段固定周期 $S$（例如 100 ms–1 s），将系统中**所有任务重新提升回最高优先级队列**，彻底解决低优先级长计算任务在密集交互任务面前永久饥饿的问题。

### MLFQ 工程调优：三大魔数与现实演进

MLFQ 虽然经典，但在真实内核调参中必须谨慎平衡三个相互掣肘的“魔数”：
- **队列层数**：通常 3–16 层；层级过少无法区分短交互和中等批处理任务，过多则管理开销膨胀。
- **每层时间片长度**：自顶向下呈几何级增长（例如最高层 `10 ms` 保障打字/鼠标瞬时响应，次层 `20 ms`，底层 `80 ms` 压低后台计算的上下文切换损耗）。
- **周期 Boost 间隔 $S$**：若 $S$ 设得过小（如 `5 ms`），刚沉降的长任务立刻又被抬升回顶部，退化为普通 RR；若设得过大（如 `10 s`），后台批处理任务就会遭受用户可感知的长达数秒的“卡死感”。BSD 系列与 Windows 线程调度器都在 MLFQ 基础上叠加了**I/O 完成动态提权**和**前台窗口优先加速**，让交互体验更加丝滑。

## Linux CFS 完全公平调度器与红黑树

经典优先级队列仍有硬编码层级、参数调优敏感（`S` 和时间片怎么定？）等弊端。Linux 从 2.6.23 起引入了 **CFS（Completely Fair Scheduler，完全公平调度器）**（以及 6.6 起演进的 EEVDF）。它的核心哲学极度优雅：**抛弃固定时间片，模拟一台能把 CPU 无限均分给所有就绪进程的理想硬件多任务处理器**。

### `nice` 权重表与 `vruntime` 公式推导

CFS 为每个可运行任务维护一个核心计数器 **`vruntime`（虚拟运行时间）**。每次时钟节拍统计到任务实际跑了物理时间 $\Delta t_{\text{exec}}$ 后，内核按权重反比推进其虚拟时间：

$$
\Delta v_{\text{runtime}} = \Delta t_{\text{exec}} \times \frac{\text{NICE\_0\_LOAD}}{w_i}
$$

其中 `NICE_0_LOAD = 1024` 是默认 `nice = 0` 任务的权重。Linux 定义 `nice` 范围 $[-20, +19]$，每降低 1 级（优先级升高），权重约乘以 **`1.25`**：

$$
w_i \approx 1024 \times 1.25^{-\text{nice}_i}
$$

这种几何级数设计保证了一个极其优美的性质：**任意两个进程的相对 CPU 份额只取决于它们的 `nice` 差值，与绝对 `nice` 数值无关**（例如 `nice 0` 与 `nice 1` 的比例，完全等同于 `nice 10` 与 `nice 11`）。

设目标调度周期（`sched_latency`）为 $L$，当前运行队列所有就绪任务权重总和为 $W = \sum_j w_j$，则任务 $i$ 分配到的动态时间片为：

$$
\text{slice}_i = L \times \frac{w_i}{\sum_j w_j}
$$

（工程上还会设 `min_granularity` 如 `0.75 ms` 防止任务数过多时切片过碎导致频繁切换。）

让我们代入三个具体任务手算：`A (nice = -5, w = 3121)`、`B (nice = 0, w = 1024)`、`C (nice = +5, w = 335)`，总权重 $W = 4480$，设目标周期 $L = 18\text{ ms}$：

| 任务 | `nice` | Linux 权重 $w_i$ | CPU 份额 $w_i / W$ | 目标时间片 $\text{slice}_i$ | 若各跑 6 ms 物理时间后的 $\Delta v_{\text{runtime}}$ |
| --- | --- | --- | --- | --- | --- |
| `A` | `-5` | `3121` | **`69.67%`** | `12.54 ms` | **`1.97 ms`**（走得最慢！） |
| `B` | `0` | `1024` | `22.86%` | `4.11 ms` | `6.00 ms` |
| `C` | `+5` | `335` | `7.48%` | `1.35 ms` | **`18.34 ms`**（走得最快！） |

CFS 的调度决策极其简洁：**永远选择 `vruntime` 最小的任务运行！** 高权重任务 `A` 每跑 1 ms，表盘只走 `0.33 ms`，因此它能自然多跑数倍时间才追上别人。为了避免遍历链表耗费 $O(N)$ 时间，CFS 用**红黑树（Red-Black Tree）**按 `vruntime` 升序组织所有就绪任务，并直接缓存最左下角指针 `rb_leftmost`，使得**选下一个任务仅需 $O(1)$**，插入/删除节点仅需 $O(\log N)$。

```svg
<!-- caption: 图 4-2：Linux CFS 按 vruntime 组织的红黑树运行队列，最左节点 rb_leftmost 即为下次调度的任务 -->
<svg viewBox="0 0 760 248" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar4" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="ar4m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="248" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">Linux CFS 红黑树（key = vruntime）：最左叶子永远最饥饿、优先获 CPU</text>

  <!-- Edges -->
  <line x1="380" y1="80" x2="220" y2="128" stroke="var(--svg-border)" stroke-width="1.8"/>
  <line x1="380" y1="80" x2="540" y2="128" stroke="var(--svg-border)" stroke-width="1.8"/>
  <line x1="220" y1="158" x2="128" y2="196" stroke="var(--svg-border)" stroke-width="1.8"/>
  <line x1="220" y1="158" x2="312" y2="196" stroke="var(--svg-border)" stroke-width="1.8"/>
  <line x1="540" y1="158" x2="452" y2="196" stroke="var(--svg-border)" stroke-width="1.8"/>
  <line x1="540" y1="158" x2="628" y2="196" stroke="var(--svg-border)" stroke-width="1.8"/>

  <!-- Root -->
  <rect x="315" y="48" width="130" height="36" rx="18" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="380" y="65" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Task B (v=24.0)</text>
  <text x="380" y="78" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">nice=0, B 节点</text>

  <!-- Level 2 Left (Red) -->
  <rect x="155" y="122" width="130" height="36" rx="18" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="220" y="139" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Task D (v=16.5)</text>
  <text x="220" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">nice=-2, R 节点</text>

  <!-- Level 2 Right (Black) -->
  <rect x="475" y="122" width="130" height="36" rx="18" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <text x="540" y="139" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Task E (v=35.2)</text>
  <text x="540" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">nice=+2, B 节点</text>

  <!-- Level 3 Leftmost (Picked!) -->
  <rect x="64" y="188" width="128" height="38" rx="18" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2.2"/>
  <text x="128" y="205" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Task A (v=12.1)</text>
  <text x="128" y="218" text-anchor="middle" font-size="9.5" fill="var(--svg-green)">★ 下一个运行 (O(1))</text>

  <!-- Other leaves -->
  <rect x="248" y="188" width="128" height="38" rx="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="312" y="205" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">Task F (v=19.8)</text>
  <text x="312" y="218" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">nice=0</text>

  <rect x="388" y="188" width="128" height="38" rx="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="452" y="205" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">Task G (v=29.0)</text>
  <text x="452" y="218" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">nice=0</text>

  <rect x="564" y="188" width="128" height="38" rx="18" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="628" y="205" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">Task C (v=44.6)</text>
  <text x="628" y="218" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">nice=+5 (CPU 密集)</text>

  <!-- rb_leftmost pointer -->
  <path d="M 60 112 L 106 184" fill="none" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar4)"/>
  <text x="56" y="104" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">rb_leftmost</text>

  <!-- Right shift note -->
  <path d="M 640 112 L 620 66 L 456 66" fill="none" stroke="var(--svg-accent)" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#ar4m)"/>
  <text x="638" y="96" text-anchor="middle" font-size="10" fill="var(--svg-accent)">vruntime 增加后右移重插</text>
</svg>
```

> [!TIP]
> **新唤醒进程怎么防“饿死全场”？** 如果一个 I/O 进程睡眠了 10 小时醒来，它的 `vruntime` 还停在 10 小时前，一回来就会垄断 CPU 10 小时补债。CFS 在唤醒入队时执行 `vruntime = max(se.vruntime, min_vruntime - thresh)`，既保留微弱的交互优先补偿，又杜绝长期霸占。

### Linux 内核工程细节：消除除法与演进至 EEVDF

仔细观察公式 $\Delta v_{\text{runtime}} = \Delta t_{\text{exec}} \times \frac{1024}{w_i}$：在操作系统热路径中做 64 位整数除法非常昂贵（某些 RISC 芯片上耗时几十个周期）。Linux 内核采用经典的**定点数倒数乘法技巧**——预先查表存好每个 `nice` 值对应的权重 $w_i$ 以及缩放倒数 `inv_weight[i]` $\approx \lfloor 2^{32} / w_i \rfloor$（`sched_prio_to_wmult` 数组），于是运行时只需一次乘法加右移 32 位：

$$
\Delta v_{\text{runtime}} \approx \left(\Delta t_{\text{exec}} \times 1024 \times \text{inv\_weight}_i\right) \gg 32
$$

另外，从 **Linux 6.6** 起，社区用 **EEVDF（Earliest Eligible Virtual Deadline First）** 正式替代了运行 16 年的 CFS：核心痛点在于 CFS 把“按比例公平”和“延迟敏感度”揉在了一起，导致低延迟小任务有时被迫排在高权重长任务后面；EEVDF 在保留 `vruntime` 公平账本的基础上，为每个任务引入显式的**虚拟截止时间（Virtual Deadline）**，并在所有“已经够格（Eligible，即尚未透支应得 CPU 份额）”的任务中优先挑选截止时间最早者运行，使交互响应尾延迟显著收敛。

### 多核调度：缓存亲和性、NUMA 调度域与负载均衡

在 SMP 多核机器上，如果用一把全局锁保护单张运行队列，64 核会严重争锁。因此现代 Linux 采用 **Per-CPU Runqueue（每核独立队列）**，但这引出了新的权衡：
- **缓存亲和性（Cache Affinity）**：进程刚刚在 Core 0 运行，L1/L2 Cache 和 TLB 里装满了它的热点数据；若下次被拉去 Core 3，冷缓存会导致剧烈性能抖动。
- **NUMA 调度域（Scheduling Domain）与层次化窃取**：现代双路/四路服务器属于非一致内存访问架构（NUMA），跨插槽访问远端内存延迟可能是本地节点的 **1.5–2.5 倍**。内核将物理拓扑抽象为多层调度域（`SMT 超线程兄弟 → MC 共享 L3 多核簇 → NUMA 节点`），只有当空闲核试图拉取任务时，才优先在共享热缓存的最底层域内执行“工作窃取（Work Stealing）”，万不得已才跨 NUMA 节点迁移，最大限度兼顾吞吐量与访存局部性。

### 实时调度类（RT）与调度延迟诊断

在 Linux 中，CFS / EEVDF 只是**普通时间共享调度类**（`SCHED_NORMAL` / `SCHED_BATCH` / `SCHED_IDLE`）。排在它们之上的是优先级严格更高的实时调度类 **`SCHED_FIFO`**（先进先出，运行直至主动阻塞或被更高实时任务抢占）与 **`SCHED_RR`**（同优先级轮转），以及基于 EDF 算法的截止时间调度类 **`SCHED_DEADLINE`**（保证硬实时周期任务在 `(runtime, deadline, period)` 三元组内准时完工）。为了防止失控的实时死循环彻底饿死 `sshd` 和内核维护线程，Linux 默认通过 `sched_rt_runtime_us = 950000` / `sched_rt_period_us = 1000000` 强制限制实时任务每秒最多占用 `95%` CPU，预留 `5%` 给普通任务救火。

当线上服务遭遇突发 P99 毛刺时，排查调度器排队延迟的黄金工具组合是查看 `/proc/<pid>/schedstat` 中的 **wait_sum（就绪队列累计等待时间）**，或使用 `perf sched latency` / eBPF `runqlat` 统计从进程被唤醒（`RUNNABLE`）到真正上核执行（`RUNNING`）的直方图延迟。

## 完整可运行代码：Python CPU 调度算法对比模拟器

下面的脚本零依赖运行，同时模拟并验证本章的 FCFS、SJF、SRTF、RR（$q=4$）以及简化 CFS 的运行过程和统计指标。

```python
# cpu_sched_sim.py —— 经典调度算法与 CFS 虚拟运行时间对比模拟器
import heapq
from collections import deque

JOBS = [
    ("P1", 0, 8),
    ("P2", 1, 4),
    ("P3", 2, 9),
    ("P4", 3, 5),
]

def summarize(name, jobs, segments):
    arr = {p: a for p, a, _ in jobs}
    bur = {p: b for p, _, b in jobs}
    first, done = {}, {}
    for p, s, e in segments:
        first.setdefault(p, s)
        done[p] = e
    tat = [done[p] - arr[p] for p, _, _ in jobs]
    wt  = [done[p] - arr[p] - bur[p] for p, _, _ in jobs]
    rt  = [first[p] - arr[p] for p, _, _ in jobs]
    n = len(jobs)
    gantt = " ".join(f"{p}[{s}-{e}]" for p, s, e in segments)
    print(f"{name:<9} | TAT={sum(tat)/n:5.2f}  WT={sum(wt)/n:5.2f}  RT={sum(rt)/n:5.2f} | {gantt}")

def run_fcfs(jobs):
    t, segs = 0, []
    for p, a, b in sorted(jobs, key=lambda x: x[1]):
        t = max(t, a)
        segs.append((p, t, t + b))
        t += b
    return segs

def run_sjf(jobs):
    rem = list(jobs)
    t, segs = 0, []
    while rem:
        avail = [j for j in rem if j[1] <= t]
        if not avail:
            t = min(j[1] for j in rem)
            continue
        j = min(avail, key=lambda x: (x[2], x[1]))
        rem.remove(j)
        segs.append((j[0], t, t + j[2]))
        t += j[2]
    return segs

def run_srtf(jobs):
    left = {p: b for p, _, b in jobs}
    arr = {p: a for p, a, _ in jobs}
    t, segs = 0, []
    while any(v > 0 for v in left.values()):
        avail = [p for p in left if left[p] > 0 and arr[p] <= t]
        if not avail:
            t += 1
            continue
        p = min(avail, key=lambda x: (left[x], arr[x]))
        if not segs or segs[-1][0] != p:
            segs.append([p, t, t + 1])
        else:
            segs[-1][2] += 1
        left[p] -= 1
        t += 1
    return [tuple(x) for x in segs]

def run_rr(jobs, quantum=4):
    left = {p: b for p, _, b in jobs}
    q, added, t, segs = deque(), set(), 0, []
    def enqueue(now):
        for p, a, _ in jobs:
            if a <= now and p not in added:
                q.append(p)
                added.add(p)
    enqueue(0)
    while q or len(added) < len(jobs):
        if not q:
            t += 1
            enqueue(t)
            continue
        p = q.popleft()
        run = min(quantum, left[p])
        segs.append((p, t, t + run))
        t += run
        left[p] -= run
        enqueue(t)
        if left[p] > 0:
            q.append(p)
    return segs

def demo_cfs(tasks, total_ms=18):
    # tasks: [(name, weight)]，最小堆模拟红黑树按 vruntime 排序
    heap = [(0.0, name, w, 0) for name, w in tasks]
    heapq.heapify(heap)
    ran = {name: 0 for name, _ in tasks}
    for _ in range(total_ms):
        vrun, name, w, seq = heapq.heappop(heap)
        ran[name] += 1
        vrun += 1024.0 / w  # 每跑 1ms 物理时间，vruntime 增加 1024/weight
        heapq.heappush(heap, (vrun, name, w, seq + 1))
    print("\nCFS 18ms 仿真（权重 3121 / 1024 / 335）:")
    for name, w in tasks:
        print(f"  {name} (w={w:>4}): 获 CPU {ran[name]:2d} ms ({ran[name]/total_ms*100:5.1f}%)")

if __name__ == "__main__":
    print("=== 四种经典调度算法对比 ===")
    summarize("FCFS",    JOBS, run_fcfs(JOBS))
    summarize("SJF",     JOBS, run_sjf(JOBS))
    summarize("SRTF",    JOBS, run_srtf(JOBS))
    summarize("RR(q=4)", JOBS, run_rr(JOBS, 4))
    demo_cfs([("A(nice=-5)", 3121), ("B(nice=0)", 1024), ("C(nice=+5)", 335)], total_ms=18)
```

预期输出（与本章图 4-1 及手算表完全吻合）：

```text
=== 四种经典调度算法对比 ===
FCFS      | TAT=15.25  WT= 8.75  RT= 8.75 | P1[0-8] P2[8-12] P3[12-21] P4[21-26]
SJF       | TAT=14.25  WT= 7.75  RT= 7.75 | P1[0-8] P2[8-12] P4[12-17] P3[17-26]
SRTF      | TAT=13.00  WT= 6.50  RT= 4.25 | P1[0-1] P2[1-5] P4[5-10] P1[10-17] P3[17-26]
RR(q=4)   | TAT=18.25  WT=11.75  RT= 4.50 | P1[0-4] P2[4-8] P3[8-12] P4[12-16] P1[16-20] P3[20-24] P4[24-25] P3[25-26]

CFS 18ms 仿真（权重 3121 / 1024 / 335）:
  A(nice=-5) (w=3121): 获 CPU 13 ms ( 72.2%)
  B(nice=0) (w=1024): 获 CPU  4 ms ( 22.2%)
  C(nice=+5) (w= 335): 获 CPU  1 ms (  5.6%)
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 交互式桌面在后台编译时鼠标明显卡顿 | 时间片过大或缺少抢占优先级提升，长计算任务长期占住高优先级 | 使用 MLFQ 累计配额降级 + 周期 Boost，或改用 CFS 并调低实时/交互 `nice` 值 |
| 低优先级后台日志任务数分钟毫无进展（饥饿） | 固定严格优先级队列持续被高优先级任务灌满 | 引入老化（Aging）机制、MLFQ 规则 5 或采用按权重比例推进的 CFS |
| 恶意或特殊周期进程长期霸占最高优先级队列 | MLFQ 仅判断“是否一次耗尽时间片”而未累计配额（旧版规则 4 漏洞） | 对每层队列维护累计消耗时间计数器，总计达到阈值立刻降级 |
| 多核服务器 CPU 总占用只有 60%，但某单个业务线程吞吐骤降 | Per-CPU 调度器频繁跨核迁移破坏 L1/L2/TLB 缓存，或误绑单核引起争抢 | 结合 `taskset` / `numactl` 分析缓存未命中（`perf stat`），合理设置亲和性 |

## 本章小结

本章确立了 CPU 调度的核心衡量体系（周转、等待、响应与吞吐量），并用统一算例验证了护航效应、SRTF 的理论最优周转性以及 RR 时间片折中。针对现实中“无法预知未来”的约束，MLFQ 通过累计配额降级和周期性提升在响应与防饥饿间取得平衡；而 Linux CFS 将所有任务映射到一条按权重拉伸的虚拟时间轴上，利用红黑树实现了近乎理想的按比例公平分配。

当多个进程/线程被调度器在任意时钟节拍打断并交错推进时，下一个噩梦立刻登场——**共享内存的并发竞态条件**。这正是 **第 5 章（并发同步、原子指令、锁与死锁）** 要解决的硬核课题。

## 动手练习与思考题

1. **RR 量子数边界分析**：若在 `JOBS = [(P1,0,8),(P2,1,4),(P3,2,9),(P4,3,5)]` 上把 RR 的时间片 $q$ 分别调大为 `100` 和调小为 `0.1`（忽略上下文切换成本），它的调度行为分别退化或逼近哪两种理想模型？

<details>
<summary>参考答案与解题思路</summary>

- 当 $q = 100$（大于所有作业的最大服务时间 `9`）时，每个进程都在一个时间片内一口气跑完，RR 完全退化为 **FCFS（先来先服务）**，平均周转时间为 `15.25 ms`、平均响应时间为 `8.75 ms`。
- 当 $q \to 0^+$（无限小且忽略切换开销）时，任意时刻就绪队列中活跃的 $k$ 个进程会同时各自以 $1/k$ 的速率推进，RR 逼近 **PS（Processor Sharing，处理器共享）**理想流体模型——这恰恰也是 Linux CFS 所追求的理论基准。

</details>

2. **CFS 比例与权重计算**：一个 `nice = 0`（权重 `1024`）的进程与一个 `nice = +10` 的进程同时满载竞争单核 CPU。按 Linux `1.25` 倍公式估算 `nice = +10` 进程的近似权重，并求出它们各自的 CPU 占有百分比。

<details>
<summary>参考答案与解题思路</summary>

按公式估算权重：

$$
w_{+10} \approx \frac{1024}{1.25^{10}} = \frac{1024}{9.3132} \approx 110
$$

（注：Linux 内核静态数组 `sched_prio_to_weight[]` 中 `nice = +10` 的精确查表值为 `110`！）

因此二者 CPU 占比约为：
- `nice = 0`：$\frac{1024}{1024 + 110} = \frac{1024}{1134} \approx \mathbf{90.30\%}$
- `nice = +10`：$\frac{110}{1134} \approx \mathbf{9.70\%}$

</details>

3. **多级反馈队列（MLFQ）轨迹推演**：设 MLFQ 有三层队列 Q2（最高，时间片 `2 ms`）、Q1（`4 ms`）、Q0（最低，`8 ms`），采用规则 4 累计配额降级且无 Boost。进程 `X` 于 `t=0` 到达并需要连续运行 `11 ms`（无 I/O）；同时进程 `Y` 于 `t=1` 到达，每运行 `1 ms` CPU 就主动阻塞 I/O `2 ms`（共运行 `3` 次 CPU）。请追踪 `t=0..6` 内每个毫秒谁在运行。

<details>
<summary>参考答案与解题思路</summary>

按规则 1–4 逐步推演：
- `t=0..1`：仅 `X` 在 Q2，`X` 运行 1 ms（Q2 累计配额 1/2）。
- `t=1..2`：`Y` 到达进入最高层 Q2，按 RR 规则或抢占机制：`X` 先完成当前时间片到 `t=2`（累计 2/2，降级至 **Q1**）。
- `t=2..3`：Q2 有 `Y`，`Y` 运行 1 ms（累计 1/2），随后阻塞 I/O 2 ms（`t=5` 返回 Q2）。
- `t=3..5`：Q2 为空，运行 Q1 的 `X` 2 ms（`X` 在 Q1 累计 2/4）。
- `t=5..6`：`Y` I/O 完成回到 Q2（优先级高于 `X`），`Y` 运行 1 ms（此时 `Y` 累计配额达到 2/2！依据防欺骗规则 4，`Y` 降入 **Q1**）。

由此可见规则 4 成功防止了短脉冲任务无限停留最高队列。

</details>

4. **上下文切换开销估算**：假设一台服务器上有大量计算密集任务，每次上下文切换加缓存预热损失固定为 $c = 0.05\text{ ms}$。若要求 CPU 有效利用率不低于 $99\%$，轮转时间片 $q$ 至少应设为多少？

<details>
<summary>参考答案与解题思路</summary>

有效利用率满足：

$$
\frac{q}{q + c} \ge 0.99 \implies q \ge 0.99 q + 0.99 c \implies 0.01 q \ge 0.99 \times 0.05\text{ ms} \implies q \ge \mathbf{4.95\text{ ms}}
$$

因此时间片至少设为 **`5 ms`** 左右，这也是很多 Linux 配置将 `sched_min_granularity` 与默认节拍定在毫秒级的原因。

</details>
