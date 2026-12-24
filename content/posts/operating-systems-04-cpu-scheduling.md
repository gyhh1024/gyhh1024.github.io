---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 4
series_title: 操作系统
tags: [操作系统, CPU调度, Linux-CFS]
title: 操作系统 04 · CPU 调度算法、MLFQ 与 Linux CFS
summary: 手算四种经典调度算法，理解多级反馈队列与 Linux 公平调度的虚拟时间红黑树；用 nice、taskset、perf sched 排查 CPU 争抢、延迟毛刺与容器限流。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 拿到一组作业，能熟练手算周转、等待、响应、吞吐四项指标，并画出 FCFS、SJF、SRTF、RR 的调度序列与甘特图。
- 说清护航效应、饥饿、时间片大小与上下文切换开销之间的权衡，能解释 RR 的 q 取大/取小时分别退化成什么。
- 完整复述 MLFQ 的五条规则，能解释规则 4（防时间片欺骗）和规则 5（周期 Boost）各自防的是什么问题。
- 讲清 Linux CFS 的 `vruntime`、`nice` 权重、动态时间片与红黑树，会估算两个 nice 值进程的 CPU 份额；知道 6.6 之后 EEVDF 的变化。
- 能用 `nice`、`taskset`、`chrt`、`/proc/<pid>/schedstat`、`perf sched` 和 cgroup `cpu.stat` 观察并排查 CPU 争抢、调度延迟毛刺与容器限流。
- 面试被问到调度算法、CFS、多核负载均衡、实时调度与容器 CPU 限制时，能给出原理和工程判断。

**前置知识**：已理解 [第 2 章](operating-systems-02-process-threads.md) 的进程五态模型与上下文切换，以及 [第 3 章](operating-systems-03-interrupt-syscall.md) 的时钟中断（Tick）抢占机制。会一点 Python 更好，本章的模拟器可以直接运行。

## 程序员视角：这章用在哪

调度器平时「看不见」，但它的决策每天都会以延迟毛刺、CPU 利用率上不去、容器被限流、后台任务拖慢交互的形式出现在你面前。你给服务配的线程池大小、Go runtime 的 `GOMAXPROCS`、Java 虚拟线程的 carrier 数、`tokio` 的 worker 数，最终都是在和调度器打交道。Kubernetes 里的 `requests`/`limits` 背后是 cgroup 的 CPU 权重与 CFS 带宽控制（`cpu.weight` + `cpu.max`），`top` 里看到的 `load average`、`sy`、`iowait`、`%CXT` 都只是调度结果的冰山一角。做音视频、游戏、车载、机器人的人还要关心实时调度（`SCHED_FIFO`/`SCHED_RR`/`SCHED_DEADLINE`）与中断/线程优先级。

线上排障时，本章提供的是一套「从症状到调度器」的诊断路径：延迟高但 CPU 不高，是就绪队列排队长（`schedstat` 的 `runq_wait`、`perf sched latency`、`runqlat`）还是 I/O 卡住（`iowait`、`D` 状态）？CPU 打满却是单核，是中断/线程绑死还是亲和性没配？容器里周期性抖动，是 `cpu.max` 限流导致 `nr_throttled` 飙升？这些都能用本章的命令和指标确认，而不是靠猜。`nice`、`taskset`、`chrt`、`numactl`、`perf`、`pidstat` 是常见工具组合。

面试关联：FCFS/SJF/RR/MLFQ/CFS 的取舍、周转与响应指标、护航效应与饥饿、时间片与切换开销、多核缓存亲和性与 NUMA、实时调度类与 RT throttling、容器 CPU quota。哪些可以先跳过：早期 O(n) 调度器与 CFS 之前的历史实现、Windows/BSD 调度器细节、EEVDF 的论文推导、-rt 实时补丁；先把「周转/响应」「MLFQ 五规则」「CFS 按权重公平」三条主线吃透，再按需深入。

- **真实场景**：Web/网关线程池、Go/Java 协程与虚拟线程、容器 CPU 配额、音视频/游戏主线程、后台批处理降优先级。
- **常用工具**：`nice`、`taskset`、`chrt`、`numactl`、`pidstat`、`perf sched`、`/proc/<pid>/schedstat`、`/sys/fs/cgroup/cpu.stat`。
- **开源对照**：Linux `kernel/sched/fair.c`、CFS 红黑树与 EEVDF、Go GMP、Java ForkJoinPool/虚拟线程、Kubernetes CPU 管理策略。
- **面试**：四指标、FCFS/SJF/RR、MLFQ 五规则、CFS `vruntime`、多核亲和性、实时调度、CPU 限流。
- **可以先跳过**：EEVDF 证明、调度器历史、`sched_domain` 拓扑细节、RT patch；遇到具体问题再查。

## 调度指标与经典算法对比手算

### 四大核心评估指标

对于第 i 个进程，记其到达时刻为 `A_i`、CPU 总服务时间为 `B_i`、**首次获得 CPU** 的时刻为 `S_i`、执行完毕时刻为 `C_i`。操作系统调度器的优化目标可由四组公式量化：

$$
\begin{aligned}
T_{\text{turn}}(i) &= C_i - A_i \\
T_{\text{wait}}(i) &= T_{\text{turn}}(i) - B_i \\
T_{\text{resp}}(i) &= S_i - A_i \\
\Theta &= \frac{N}{C_{\max} - A_{\min}}
\end{aligned}
$$

**批处理视角**追求更短的平均周转时间（把作业尽快做完）；**交互式视角**追求更短的平均响应时间（敲下键盘立刻见反馈）。两者往往互相冲突——这是贯穿所有调度设计的根本张力。注意「等待时间」不包含自己真正占用 CPU 的时间，也不区分就绪队列等待和 I/O 等待；「响应时间」是第一次上核的时间，交互体验主要看它，而不是总周转。

### 统一作业集的四种经典算法手算

给定如下 4 个作业（时间单位 `ms`，忽略上下文切换开销）：

| 作业 | 到达时间 `A_i` | 服务时间 `B_i` |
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

| 算法 | 平均周转时间 | 平均等待时间 | 平均响应时间 | 核心特性与缺陷 |
| --- | --- | --- | --- | --- |
| **FCFS**（先来先服务） | `15.25` ms | `8.75` ms | `8.75` ms | 简单无饥饿，但遇长作业排前引发**护航效应** |
| **SJF**（非抢占短作业优先） | `14.25` ms | `7.75` ms | `7.75` ms | 需预知未来时长；长作业可能饥饿 |
| **SRTF**（最短剩余时间优先） | **`13.00` ms** | **`6.50` ms** | **`4.25` ms** | **平均周转时间理论最优**，但仍需预知时长 |
| **RR**（轮转，`q = 4`） | `18.25` ms | `11.75` ms | `4.50` ms | 响应极佳且公平，但周转时间偏高 |

下面给出四种算法每个作业的**精确手算明细表**（周转 = 完成 − 到达，等待 = 周转 − 服务，响应 = 首次运行 − 到达），方便对照甘特图逐格核对：

| 作业（到达/服务） | FCFS（首跑/完成/周转/等待/响应） | SJF（首跑/完成/周转/等待/响应） | SRTF（首跑/完成/周转/等待/响应） | RR `q=4`（首跑/完成/周转/等待/响应） |
| --- | --- | --- | --- | --- |
| `P1 (0/8)` | `0 / 8 / 8 / 0 / 0` | `0 / 8 / 8 / 0 / 0` | `0 / 17 / 17 / 9 / 0` | `0 / 20 / 20 / 12 / 0` |
| `P2 (1/4)` | `8 / 12 / 11 / 7 / 7` | `8 / 12 / 11 / 7 / 7` | `1 / 5 / 4 / 0 / 0` | `4 / 8 / 7 / 3 / 3` |
| `P3 (2/9)` | `12 / 21 / 19 / 10 / 10` | `17 / 26 / 24 / 15 / 15` | `17 / 26 / 24 / 15 / 15` | `8 / 26 / 24 / 15 / 6` |
| `P4 (3/5)` | `21 / 26 / 23 / 18 / 18` | `12 / 17 / 14 / 9 / 9` | `5 / 10 / 7 / 2 / 2` | `12 / 25 / 22 / 17 / 9` |

特别留意 **SRTF 在 `t = 1` 时的抢占决策**：`P1` 已跑完 1 ms 剩余 `7 ms`，此时刚到达的 `P2` 只需 `4 ms < 7 ms`，故 `P2` 立即抢占 `P1`！而在 `t = 5` 时 `P2` 完工，就绪队列中有 `P1`（剩 7）、`P3`（剩 9）、`P4`（剩 5），最短者是 `P4`，因此继续跑 `P4` 直至 `t = 10`。这一步同时解释了为什么 SRTF 能把平均等待时间压缩到极致的 `6.50 ms`。

**RR 队尾重排的微妙边界**：在 `RR(q=4)` 的 `t = 4` 瞬间，`P1` 时间片用完（剩 4 ms），与此同时 `P2(1)`、`P3(2)`、`P4(3)` 均已到达并按序排在就绪队列里。因此 `t = 4` 时队头是 `P2`，`P1` 被追加到 `P4` 之后（队列变为 `[P2, P3, P4, P1]`），直到 `t = 16` 才轮到 `P1` 的第二片。若把策略换成「先重入队再纳新」，结果会略有不同。面试或考试里遇到 RR 一定要先写清楚**入队规则**，否则数字对不上。

> [!TIP]
> **手算防错三件事**：① 先画时间轴，把每个到达时刻标出来；② 每做一个决策就写下当前就绪队列；③ 抢占发生时，把被抢占者的「剩余时间」和「首次运行时刻」记牢，别把中途上核当成响应时间。SJF 非抢占意味着即使 `t=1` 来了更短的 `P2`，也要等 `P1` 跑完。

### RR 时间片 q 的工程账

以 **RR 时间片** 的工程选择为例：若上下文切换耗时为 `0.2 ms`，设 `q = 1 ms` 则切换开销占比高达 `16.7%`；若设 `q = 100 ms`，对于 `10` 个并发交互用户，最坏响应延迟达 `900 ms`。现代系统通常将时间片落在 **`1–10 ms`** 量级，使切换损耗控制在 `1%` 以内且人眼无感知。

<details>
<summary>数学推导（可选看）：时间片、切换开销与响应延迟的取舍</summary>

**1. 切换开销占比**

每次时间片运行 $q$，再花 $c$ 做上下文切换（含缓存/TLB 预热损失），有效 CPU 占比为：

$$
\eta = \frac{q}{q + c}
$$

代入 $c = 0.2\text{ ms}$：

- $q = 1\text{ ms}$：$\eta = 1 / 1.2 \approx 83.3\%$，切换开销占比 $1 - \eta = 16.7\%$。
- $q = 4\text{ ms}$：$\eta = 4 / 4.2 \approx 95.2\%$，开销约 $4.8\%$。
- $q = 10\text{ ms}$：$\eta = 10 / 10.2 \approx 98.0\%$，开销约 $2.0\%$。

**2. 最坏响应延迟**

若系统有 $N$ 个可运行任务、每个都跑满一个时间片，一个新就绪任务最坏要等 $N-1$ 个时间片才能上核：

$$
R_{\max} \approx (N - 1) \cdot q
$$

取 $N = 10$、$q = 100\text{ ms}$，得 $R_{\max} = 900\text{ ms}$，交互上已经明显卡顿；若 $q = 10\text{ ms}$，则约 $90\text{ ms}$。

**3. 给定开销上限反推 q**

要求切换开销不超过 $1\%$：

$$
\frac{c}{q + c} \le 0.01 \implies c \le 0.01 q + 0.01 c \implies q \ge 99 c
$$

取 $c = 0.05\text{ ms}$，得 $q \ge 4.95\text{ ms}$；取 $c = 0.2\text{ ms}$，则需 $q \ge 19.8\text{ ms}$。这就是「时间片不是越小越公平」的原因：小到和切换成本同量级时，CPU 都在保存/恢复现场。

**4. 两个极端**

$q \to \infty$ 时每个任务一次跑完，RR 退化为 **FCFS**；$q \to 0^+$ 且忽略切换开销时，就绪任务以相同速率齐头并进，RR 逼近 **PS（Processor Sharing）** 流体模型。现代 CFS 的按权重份额思想与 PS 同源。

</details>

## 多级反馈队列（MLFQ）

SJF/SRTF 虽然周转时间最优，但操作系统在运行前**根本不知道**一个进程未来要跑多久！**多级反馈队列（Multi-Level Feedback Queue, MLFQ）**巧妙地用「过去的行为预测未来」：刚醒来不久、频繁阻塞等待 I/O 的短交互进程留在高优先级；持续吃满 CPU 的长计算进程自动沉降到低优先级。它由著名的**五条规则**构成：

1. **规则 1**：如果优先级 `A > B`，运行 `A`（不运行 `B`）。
2. **规则 2**：如果优先级 `A = B`，按轮转（RR）方式运行 `A` 与 `B`（高队列时间片更短，如 5 ms；低队列更长，如 40 ms）。
3. **规则 3**：新任务进入系统时，置于**最高优先级队列**（默认假设它可能是短交互任务）。
4. **规则 4（防时间片欺骗）**：一旦任务在某一层队列中**累计耗尽的时间配额**达到上限（不管中间是否主动放弃过 CPU），优先级**降一级**。早期版本只看「是否一次用完整片」，恶意程序只需在第 99% 时刻发一次无用 `read()` 就能永久赖在最高优先级垄断 CPU！
5. **规则 5（防饥饿 Priority Boost）**：每隔一段固定周期 `S`（例如 100 ms–1 s），将系统中**所有任务重新提升回最高优先级队列**，彻底解决低优先级长计算任务在密集交互任务面前永久饥饿的问题。

> [!IMPORTANT]
> **规则 4 和规则 5 是一对**：没有规则 4，交互进程可以靠「用一点就让出」赖在高优先级，长任务被压死；没有规则 5，长任务沉到底部后可能永远轮不到。规则 4 让「真正吃 CPU」的任务降级，规则 5 保证「沉下去的任务迟早被捞回来」。面试只答「MLFQ 有多级队列」而不提这两条，基本会被追问到答不上来。

### MLFQ 工程调优：三大魔数与现实演进

MLFQ 虽然经典，但在真实内核调参中必须谨慎平衡三个相互掣肘的「魔数」：

- **队列层数**：通常 3–16 层；层级过少无法区分短交互和中等批处理任务，过多则管理开销膨胀。
- **每层时间片长度**：自顶向下呈几何级增长（例如最高层 `10 ms` 保障打字/鼠标瞬时响应，次层 `20 ms`，底层 `80 ms` 压低后台计算的上下文切换损耗）。
- **周期 Boost 间隔 `S`**：若 `S` 设得过小（如 `5 ms`），刚沉降的长任务立刻又被抬升回顶部，退化为普通 RR；若设得过大（如 `10 s`），后台批处理任务就会遭受用户可感知的长达数秒的「卡死感」。BSD 系列与 Windows 线程调度器都在 MLFQ 基础上叠加了**I/O 完成动态提权**和**前台窗口优先加速**，让交互体验更加丝滑。

> [!NOTE]
> **MLFQ 的思想今天还在**：Linux 的 `SCHED_NORMAL` 虽然不是多级队列，但 CFS 同样用「睡眠/运行比例」来给交互任务补偿（唤醒时限制 `vruntime` 不让它被落得太远）；Windows 的优先级 + 动态提升、macOS 的 QoS 类别，都能看到「用历史行为猜未来」的影子。理解五条规则，比背某个具体实现更有迁移价值。

## Linux CFS 完全公平调度器与红黑树

经典优先级队列仍有硬编码层级、参数调优敏感（`S` 和时间片怎么定？）等弊端。Linux 从 2.6.23 起引入了 **CFS（Completely Fair Scheduler，完全公平调度器）**（以及 6.6 起演进的 EEVDF）。它的核心哲学极度优雅：**抛弃固定时间片，模拟一台能把 CPU 无限均分给所有就绪进程的理想硬件多任务处理器**。

### `nice` 权重表与 `vruntime`

CFS 为每个可运行任务维护一个核心计数器 **`vruntime`（虚拟运行时间）**。每次时钟节拍统计到任务实际跑了物理时间 `dt` 后，内核按权重反比推进其虚拟时间（公式里记作 Δt_exec）：

$$
\Delta v_{\text{runtime}} = \Delta t_{\text{exec}} \times \frac{1024}{w_i}
$$

其中 `NICE_0_LOAD = 1024` 是默认 `nice = 0` 任务的权重。Linux 定义 `nice` 范围 `[-20, +19]`，每降低 1 级（优先级升高），权重约乘以 **`1.25`**。这种几何级数设计保证了一个极其优美的性质：**任意两个进程的相对 CPU 份额只取决于它们的 `nice` 差值，与绝对 `nice` 数值无关**（例如 `nice 0` 与 `nice 1` 的比例，完全等同于 `nice 10` 与 `nice 11`）。

设目标调度周期（`sched_latency`）为 `L`，当前运行队列所有就绪任务权重总和为 `W`，则任务 i 分配到的动态时间片为：

$$
\text{slice}_i = L \times \frac{w_i}{\sum_j w_j}
$$

（工程上还会设 `min_granularity` 如 `0.75 ms` 防止任务数过多时切片过碎导致频繁切换。）

让我们代入三个具体任务手算：`A (nice = -5, w = 3121)`、`B (nice = 0, w = 1024)`、`C (nice = +5, w = 335)`，总权重 `W = 4480`，设目标周期 `L = 18 ms`：

| 任务 | `nice` | Linux 权重 | CPU 份额 | 目标时间片 | 若各跑 6 ms 物理时间后的 `vruntime` 增量 |
| --- | --- | --- | --- | --- | --- |
| `A` | `-5` | `3121` | **`69.67%`** | `12.54 ms` | **`1.97 ms`**（走得最慢！） |
| `B` | `0` | `1024` | `22.86%` | `4.11 ms` | `6.00 ms` |
| `C` | `+5` | `335` | `7.48%` | `1.35 ms` | **`18.34 ms`**（走得最快！） |

CFS 的调度决策极其简洁：**永远选择 `vruntime` 最小的任务运行！** 高权重任务 `A` 每跑 1 ms，表盘只走 `0.33 ms`，因此它能自然多跑数倍时间才追上别人。为了避免遍历链表耗费 O(N) 时间，CFS 用**红黑树（Red-Black Tree）**按 `vruntime` 升序组织所有就绪任务，并直接缓存最左下角指针 `rb_leftmost`，使得**选下一个任务仅需 O(1)**，插入/删除节点仅需 O(log N)。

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

<details>
<summary>数学推导（可选看）：1.25 权重、nice 份额与定点数倒数乘法</summary>

**1. 权重公式与误差**

$$
w_i \approx 1024 \times 1.25^{-\text{nice}_i}
$$

代入几组 nice 值（与内核 `sched_prio_to_weight[]` 的实际值对比）：

| `nice` | 公式估算 $1024 \times 1.25^{-\text{nice}}$ | 内核实际权重 | 备注 |
| --- | --- | --- | --- |
| `-10` | `1024 × 1.25^10 ≈ 9537` | `9548` | 偏低约 0.12% |
| `-5` | `1024 × 1.25^5 ≈ 3125` | `3121` | 本章算例，偏高约 0.13% |
| `0` | `1024` | `1024` | 基准 |
| `+5` | `1024 / 1.25^5 ≈ 335.5` | `335` | 本章算例，偏高约 0.16% |
| `+10` | `1024 / 1.25^10 ≈ 110.0` | `110` | 练习算例，约等于查表值 |
| `+19` | `1024 / 1.25^19 ≈ 14.8` | `15` | 最低权重，偏低约 1.6% |

内核不是用浮点公式实时算，而是查静态表 `sched_prio_to_weight[40]`（下标 0 对应 nice=-20，下标 39 对应 nice=19），保证一致性和速度。`1.25` 只是便于记忆的近似倍数，真实表值是工程调参后的整数。

**2. 份额只取决于 nice 差值**

$$
\frac{w_i}{w_j} \approx \frac{1024 \times 1.25^{-\text{nice}_i}}{1024 \times 1.25^{-\text{nice}_j}} = 1.25^{\text{nice}_j - \text{nice}_i}
$$

分母的 1024 与绝对 nice 值都消掉了。因此 nice 0 对 nice 10 的份额约 `1024 : 110 ≈ 90.3% : 9.7%`；nice 10 对 nice 11 的比例同样是 `1.25 : 1`。

**3. 为什么用「倒数乘法」而不是除法**

每 tick 都要更新 `vruntime`，64 位整数除法在部分架构上要几十个周期。内核预先存好每个 nice 的缩放倒数：

$$
\text{inv\_weight}_i \approx \left\lfloor \frac{2^{32}}{w_i} \right\rfloor
$$

于是公式变成一次乘法加右移：

$$
\Delta v_{\text{runtime}} \approx \left(\Delta t_{\text{exec}} \times 1024 \times \text{inv\_weight}_i\right) \gg 32
$$

以 `nice=0` 为例，$w=1024$，$\text{inv\_weight}=2^{32}/1024=2^{22}$，乘 1024 后右移 32 位恰好等于 $\Delta t_{\text{exec}}$，与公式一致。`sched_prio_to_wmult[40]` 就是这张倒数表。

</details>

> [!TIP]
> **新唤醒进程怎么防「饿死全场」？** 如果一个 I/O 进程睡眠了 10 小时醒来，它的 `vruntime` 还停在 10 小时前，一回来就会垄断 CPU 10 小时补债。CFS 在唤醒入队时执行 `vruntime = max(se.vruntime, min_vruntime - thresh)`，既保留微弱的交互优先补偿，又杜绝长期霸占。调优时如果发现交互延迟高，可以查 `sched_wakeup_granularity_ns` 与任务的睡眠/运行比例，而不是盲目加线程。

### Linux 内核工程细节：消除除法与演进至 EEVDF

Linux 内核采用经典的**定点数倒数乘法**做 `vruntime` 更新——预先查表存好每个 `nice` 值对应的权重与缩放倒数（`sched_prio_to_wmult` 数组），运行时只需一次乘法加右移 32 位（公式见上面的折叠块）。

另外，从 **Linux 6.6** 起，社区用 **EEVDF（Earliest Eligible Virtual Deadline First）** 正式替代了运行 16 年的 CFS：核心痛点在于 CFS 把「按比例公平」和「延迟敏感度」揉在了一起，导致低延迟小任务有时被迫排在高权重长任务后面；EEVDF 在保留 `vruntime` 公平账本的基础上，为每个任务引入显式的**虚拟截止时间（Virtual Deadline）**，并在所有「已经够格（Eligible，即尚未透支应得 CPU 份额）」的任务中优先挑选截止时间最早者运行，使交互响应尾延迟显著收敛。概念上你可以先理解为：CFS 只按「谁欠得最多」排队，EEVDF 额外看「谁最急」。面试若被问到版本差异，答「6.6 起 fair class 默认 EEVDF，仍保留 vruntime/权重思想，增加虚拟截止时间做延迟敏感选择」即可，不必背源码。

### 多核调度：缓存亲和性、NUMA 调度域与负载均衡

在 SMP 多核机器上，如果用一把全局锁保护单张运行队列，64 核会严重争锁。因此现代 Linux 采用 **Per-CPU Runqueue（每核独立队列）**，但这引出了新的权衡：

- **缓存亲和性（Cache Affinity）**：进程刚刚在 Core 0 运行，L1/L2 Cache 和 TLB 里装满了它的热点数据；若下次被拉去 Core 3，冷缓存会导致剧烈性能抖动。
- **NUMA 调度域（Scheduling Domain）与层次化窃取**：现代双路/四路服务器属于非一致内存访问架构（NUMA），跨插槽访问远端内存延迟可能是本地节点的 **1.5–2.5 倍**。内核将物理拓扑抽象为多层调度域（`SMT 超线程兄弟 → MC 共享 L3 多核簇 → NUMA 节点`），只有当空闲核试图拉取任务时，才优先在共享热缓存的最底层域内执行「工作窃取（Work Stealing）」，万不得已才跨 NUMA 节点迁移，最大限度兼顾吞吐量与访存局部性。

> [!NOTE]
> **应用侧的三个旋钮**：`taskset`/`sched_setaffinity` 绑核（减少迁移、隔离关键线程）、`numactl`/`numa_balancing` 控制 NUMA 亲和、cgroup `cpuset` 给容器/服务划分 CPU 集合。绑核不是越多越好：把关键线程和中断绑在同一核会互相抢；把顺序计算线程拆到多个 NUMA 节点会放大远端访存。先量化（`perf stat` 的 `cpu-migrations`、`numastat`、`/proc/interrupts`），再调。

### 实时调度类（RT）与调度延迟诊断

在 Linux 中，CFS / EEVDF 只是**普通时间共享调度类**（`SCHED_NORMAL` / `SCHED_BATCH` / `SCHED_IDLE`）。排在它们之上的是优先级严格更高的实时调度类 **`SCHED_FIFO`**（先进先出，运行直至主动阻塞或被更高实时任务抢占）与 **`SCHED_RR`**（同优先级轮转），以及基于 EDF 算法的截止时间调度类 **`SCHED_DEADLINE`**（保证硬实时周期任务在 `(runtime, deadline, period)` 三元组内准时完工）。为了防止失控的实时死循环彻底饿死 `sshd` 和内核维护线程，Linux 默认通过 `sched_rt_runtime_us = 950000` / `sched_rt_period_us = 1000000` 强制限制实时任务每秒最多占用 `95%` CPU，预留 `5%` 给普通任务救火。**不要把这个限流改掉**：它常常是系统在实时任务失控时还能让你 SSH 上去救火的最后一道保险。

当线上服务遭遇突发 P99 毛刺时，排查调度器排队延迟的黄金工具组合是查看 `/proc/<pid>/schedstat` 中的 **`runq_wait`（就绪队列累计等待时间）**，或使用 `perf sched latency` / eBPF `runqlat` 统计从进程被唤醒（`RUNNABLE`）到真正上核执行（`RUNNING`）的直方图延迟。下面这个小脚本可以直接采样一个 CPU 密集进程的 `schedstat`，估算它「在就绪队列里干等」的比例：

```python
#!/usr/bin/env python3
# schedstat_watch.py —— 采样 /proc/<pid>/schedstat，估计就绪队列等待占比
# 字段（纳秒）：on_cpu 时间、runq 等待时间、被调度上核的次数（内核版本不同略异）
import sys
import time

def read(pid):
    with open(f"/proc/{pid}/schedstat") as f:
        return [int(x) for x in f.read().split()]

if len(sys.argv) < 2:
    sys.exit("usage: schedstat_watch.py <pid> [interval_sec] [count]")
pid = sys.argv[1]
interval = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
count = int(sys.argv[3]) if len(sys.argv) > 3 else 5
prev = read(pid)
print("on_cpu(s)  runq_wait(s)  wait_ratio  timeslices")
for _ in range(count):
    time.sleep(interval)
    cur = read(pid)
    d = [b - a for a, b in zip(prev, cur)]
    total = d[0] + d[1]
    ratio = d[1] / total * 100 if total else 0.0
    print(f"{d[0]/1e9:8.3f}  {d[1]/1e9:10.3f}  {ratio:8.1f}%  {d[2]:8d}")
    prev = cur
```

> [!WARNING]
> **`schedstat` 可能默认关闭**：如果 `runq_wait` 一直是 0，先看 `cat /proc/sys/kernel/sched_schedstats`；若该文件存在且值为 `0`，可用 root 执行 `echo 1 > /proc/sys/kernel/sched_schedstats`（或启动参数加 `schedstats=enable`）再测；部分内核/容器可能不提供该文件或默认已开启。开启统计会有少量性能开销，测完可关回去。没权限或无法开启时，改用 `perf sched latency` 或 `pidstat -w` 观察上下文切换与等待。

## 完整可运行代码：Python CPU 调度算法对比模拟器

下面的脚本零依赖运行，同时模拟并验证本章的 FCFS、SJF、SRTF、RR（`q=4`）以及简化 CFS 的运行过程和统计指标。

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
    print("\nCFS 1000ms 仿真（权重 3121 / 1024 / 335）:")
    for name, w in tasks:
        print(f"  {name} (w={w:>4}): 获 CPU {ran[name]:2d} ms ({ran[name]/total_ms*100:5.1f}%)")

if __name__ == "__main__":
    print("=== 四种经典调度算法对比 ===")
    summarize("FCFS",    JOBS, run_fcfs(JOBS))
    summarize("SJF",     JOBS, run_sjf(JOBS))
    summarize("SRTF",    JOBS, run_srtf(JOBS))
    summarize("RR(q=4)", JOBS, run_rr(JOBS, 4))
    demo_cfs([("A(nice=-5)", 3121), ("B(nice=0)", 1024), ("C(nice=+5)", 335)], total_ms=1000)
```

预期输出（四种算法与图 4-1、手算表完全吻合；CFS 部分在 1000 ms 上收敛到目标份额）：

```text
=== 四种经典调度算法对比 ===
FCFS      | TAT=15.25  WT= 8.75  RT= 8.75 | P1[0-8] P2[8-12] P3[12-21] P4[21-26]
SJF       | TAT=14.25  WT= 7.75  RT= 7.75 | P1[0-8] P2[8-12] P4[12-17] P3[17-26]
SRTF      | TAT=13.00  WT= 6.50  RT= 4.25 | P1[0-1] P2[1-5] P4[5-10] P1[10-17] P3[17-26]
RR(q=4)   | TAT=18.25  WT=11.75  RT= 4.50 | P1[0-4] P2[4-8] P3[8-12] P4[12-16] P1[16-20] P3[20-24] P4[24-25] P3[25-26]

CFS 1000ms 仿真（权重 3121 / 1024 / 335）:
  A(nice=-5) (w=3121): 获 CPU 696 ms ( 69.6%)
  B(nice=0) (w=1024): 获 CPU 229 ms ( 22.9%)
  C(nice=+5) (w= 335): 获 CPU  75 ms (  7.5%)
```

CFS 仿真中每 1 ms 选一次 `vruntime` 最小的任务，权重 3121/1024/335 的份额约为 69.7%/22.9%/7.5%。跑 1000 ms 后结果收敛到 69.6/22.9/7.5，与理论份额吻合。若只跑 18 ms，离散的 1 ms 粒度会得到 12/4/2（66.7/22.2/11.1），和按比例估算的 12.54/4.11/1.35 有取整偏差——这本身也说明真实调度器需要 `min_granularity` 与更细的时钟来保证长期公平。

## 面试高频与速查

**Q：调度器的四个指标是什么？为什么它们会冲突？**
A：周转时间 = 完成 − 到达；等待时间 = 周转 − 服务；响应时间 = 首次运行 − 到达；吞吐量 = 完成作业数 / 总时间。批处理看周转（尽快清空作业），交互看响应（尽快第一次上核）。SJF/SRTF 缩短周转但可能饿死长作业；RR 缩短响应但拉长周转；吞吐量还受上下文切换开销影响。优化目标不同，没有「全能最优」算法。

**Q：FCFS 的护航效应是什么？SJF/SRTF 的优缺点？**
A：FCFS 里一个长作业排在前面，会让后面一堆短作业一起等，平均周转和响应被拖垮，这就是护航效应（Convoy Effect）。SJF 非抢占，平均周转优于 FCFS，但需要预知服务时间，长作业可能饥饿；SRTF 允许抢占，平均周转理论最优、平均等待也很好，但同样需要预知未来且抢占更频繁。操作系统无法预知未来，所以现实用「用历史行为近似」的 MLFQ 或按权重的 CFS。

**Q：RR 时间片怎么选？q 太大会怎样、太小会怎样？**
A：q 太大退化成 FCFS，交互响应变差；q 太小时切换开销占比 `c/(q+c)` 变高，CPU 都在保存/恢复现场，吞吐下降。经验上取 1–10 ms，使切换开销在几个百分点内，同时最坏响应 `(N-1)q` 可接受。还要看负载：交互多、任务多时偏小；CPU 密集、任务少时可偏大。现代内核用动态时间片/`min_granularity` 适应任务数。

**Q：MLFQ 五条规则是什么？规则 4 和规则 5 分别解决什么问题？**
A：规则 1 高优先级先跑；规则 2 同优先级 RR，高层时间片短；规则 3 新任务进最高层；规则 4 在某一层累计用满配额就降级（防「用一下就让出」骗取高优先级）；规则 5 周期性把所有任务提升回最高层（防长任务饥饿）。规则 4 让真正吃 CPU 的任务下沉，规则 5 保证沉底的任务定期被捞起。早期只看「一次是否用完整片」可被恶意 `read()` 绕过，所以改成累计配额。

**Q：CFS 的 `vruntime` 是什么？nice 0 和 nice 10 同时跑，CPU 份额大约多少？**
A：`vruntime` 是按权重拉伸的虚拟运行时间：物理运行 `Δt` 后，`vruntime` 增加 `Δt × 1024 / w`；调度器总选 `vruntime` 最小的任务，并用红黑树按 `vruntime` 排序、缓存最左下角的 `rb_leftmost`，因此选下一个任务与判断抢占都是 O(1)，插入/删除是 O(log N)（`vruntime` 更新后节点会重新插入）。nice 0 权重 1024，nice 10 权重 110，份额约 `1024/(1024+110) ≈ 90.3% : 9.7%`。因为权重按 1.25 的几何级数设计，份额只取决于 nice 差值；实际还受 `min_granularity`、负载、cgroup 配额影响。顺带记住 nice 范围是 `-20`（最高）到 `+19`（最低），nice 19 权重 15，与 nice 0 竞争时仍有约 1.4% 份额，不会完全停止——要几乎不用 CPU 应使用 `SCHED_IDLE` 或 cgroup 限权，而不是指望 nice 19。

**Q：CFS 和 EEVDF 有什么区别？**
A：CFS 只按 `vruntime`（谁欠得多谁先跑）做公平；EEVDF 在保留 `vruntime` 公平账本的基础上，为任务计算虚拟截止时间（virtual deadline），在所有「eligible（还没透支应得份额）」任务里优先选截止时间最早的，从而更好照顾延迟敏感的小任务、收敛尾延迟。Linux 6.6 起 fair class 默认用 EEVDF；面试答出「公平账本 + 虚拟截止时间」这层即可。

**Q：多核调度为什么要缓存亲和性？NUMA 是什么？**
A：任务刚在某个核跑过，L1/L2 和 TLB 有它的热数据；随意迁移会让缓存失效、性能下降。Linux 用 per-CPU runqueue + 调度域层级做负载均衡，尽量在同 L3/同 NUMA 节点内迁移；NUMA 架构下访问远端内存延迟更高（约 1.5–2.5 倍），所以还要尽量让线程在本地节点分配/访问内存，必要时用 `numactl` 绑节点。

**Q：Linux 的实时调度类有哪些？为什么默认限制实时任务占 95% CPU？**
A：`SCHED_FIFO`（同优先级先到先跑，不轮转）、`SCHED_RR`（同优先级轮转）、`SCHED_DEADLINE`（按 runtime/deadline/period 的 EDF）。实时任务优先级高于所有普通任务，一个死循环就会饿死系统；`sched_rt_runtime_us=950000`/`sched_rt_period_us=1000000` 每秒留 5% 给普通任务（包括你的 SSH 和内核线程）救火，所以不要随意设为 -1。

**Q：线上 CPU 不高但延迟毛刺，怎么判断是不是调度问题？**
A：先看 `vmstat`/`mpstat`：`r`（就绪队列长度）大、`us+sy` 不高而延迟高，多半是调度排队；看 `/proc/<pid>/schedstat` 的 `runq_wait`、`perf sched latency`、eBPF `runqlat`，再看 `/proc/pressure/cpu`（PSI）的 `some`/`full`。若 `iowait` 高或任务处于 `D` 状态，则是 I/O 阻塞；若容器内周期性抖动，查 `/sys/fs/cgroup/cpu.stat` 的 `nr_throttled`/`throttled_usec`，那是 CPU quota 限流，不是调度算法本身。

**Q：容器 CPU limit 对调度有什么影响？`requests` 和 `limits` 分别对应什么？**
A：cgroup v2 用 `cpu.weight` 做按权重分配（对应 Kubernetes `requests`，通过 CPU shares/权重让容器按比例竞争），用 `cpu.max` 做带宽限制（对应 `limits`，`quota/period`，超过就 throttle 到下一个周期）。限流表现为 `cpu.stat` 里 `nr_throttled` 增长、应用出现周期性停顿；请求值太低会抢不过别人，限值太低会频繁 throttle。排查时两者都要看，别只盯 `top` 的 CPU%。

**一句话记住**

- 周转看完成、等待看排队、响应看首跑、吞吐看总量；FCFS 怕护航，SJF/SRTF 怕预知未来与饥饿，RR 怕时间片选错（约 1–10 ms）。
- MLFQ：新任务进高层、用满配额降级、周期 Boost 防饥饿；规则 4 防欺骗、规则 5 防饿死。
- CFS：`vruntime` 按 `1024/权重` 推进，永远选最小；权重每 nice 差 1 约 1.25 倍；红黑树 + `rb_leftmost`；6.6 起 EEVDF 增加虚拟截止时间。
- 多核看亲和性、NUMA 与负载均衡；实时类优先于普通任务，但受 `sched_rt_runtime_us` 限流保护。
- 排障：`runq_wait`/`perf sched latency` 看排队，`iowait`/`D` 看 I/O，`nr_throttled` 看限流，`nice`/`taskset`/`chrt` 是手段而非目的。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 交互式桌面在后台编译时鼠标明显卡顿 | 时间片过大或缺少抢占优先级提升，长计算任务长期占住高优先级 | 使用 MLFQ 累计配额降级 + 周期 Boost，或改用 CFS 并调低实时/交互 `nice` 值 |
| 低优先级后台日志任务数分钟毫无进展（饥饿） | 固定严格优先级队列持续被高优先级任务灌满 | 引入老化（Aging）机制、MLFQ 规则 5 或采用按权重比例推进的 CFS；极端场景下把后台任务放入低权重 cgroup |
| 恶意或特殊周期进程长期霸占最高优先级队列 | MLFQ 仅判断「是否一次耗尽时间片」而未累计配额（旧版规则 4 漏洞） | 对每层队列维护累计消耗时间计数器，总计达到阈值立刻降级 |
| 多核服务器 CPU 总占用只有 60%，但某单个业务线程吞吐骤降 | Per-CPU 调度器频繁跨核迁移破坏 L1/L2/TLB 缓存，或误绑单核引起争抢 | 结合 `taskset` / `numactl` 分析缓存未命中（`perf stat`），合理设置亲和性 |
| 容器里服务周期性出现百毫秒级停顿，`top` 看 CPU 没跑满 | cgroup `cpu.max` 配额用尽被 throttle，下一个 period 才恢复；或 CPU 竞争激烈导致 runqueue 排队 | 查 `/sys/fs/cgroup/cpu.stat` 的 `nr_throttled`、`throttled_usec` 与 `cpu.max`；调大 limit 或降低并发；区分是限流还是调度排队（`runq_wait`） |
| 单核 100%、其他核空闲，整体吞吐上不去 | 线程数少于核数、任务被 `taskset`/cpuset 绑死、中断集中在单核，或单线程瓶颈 | 看 `mpstat -P ALL 1`、`ps -eo psr,pcpu,comm`、`/proc/interrupts`；放开亲和性、增加并发或把中断/RPS 打散；先确认是否真能并行 |
| 实时线程一跑，SSH 卡住甚至整机假死 | `SCHED_FIFO` 死循环且 RT throttling 被关/太宽，或实时优先级配得过高 | 不要改 `sched_rt_runtime_us`；实时任务必须有阻塞点；用 `chrt -p` 检查策略与优先级；给系统/关键线程留出 CPU（cpuset/isolcpus 需谨慎）；准备看门狗 |
| `nice -n 19` 跑了但日志任务还是抢到不少 CPU | CFS 按权重而非绝对优先级，nice 19 仍有约 1.5% 份额；若对方也降了 nice，份额还会上升 | 用 `SCHED_IDLE`、cgroup `cpu.weight` 调低、或限制线程数；真正需要停就用暂停/限流 |
| `perf sched latency`/`runqlat` 无输出或报权限错误 | `perf_event_paranoid` 限制、容器缺权限、内核未开相应 tracepoint/eBPF 支持 | 宿主机运行或调低 `kernel.perf_event_paranoid`（仅调试）；容器加 `--cap-add=SYS_ADMIN`/`PERFMON` 等；无 perf 时退回 `schedstat`/`pidstat -w` |
| 按 `(N-1)q` 算出的最坏响应和实测差很多 | 忽略了动态时间片（CFS 的 `min_granularity`、EEVDF 的 deadline）、多核并行、唤醒抢占与 cgroup 限流 | 手算只用于理解 RR；真实系统用 `schedstat`/`perf sched`/`runqlat` 看分布（P50/P99），不要拿固定 q 公式硬套 |

### 排错命令与定位步骤

1. **先分清「CPU 不够」还是「在等」**：

   ```bash
   uptime; vmstat 1 5
   mpstat -P ALL 1 3
   pidstat -u -w -t 1 5
   cat /proc/pressure/cpu            # PSI：some/full 的平均等待与累计时间
   ```

   `vmstat` 的 `r` 是就绪队列长度、`b` 是阻塞任务数、`wa` 是 I/O 等待；`mpstat -P ALL` 看每核 `%usr/%sys/%iowait/%soft/%idle`；`pidstat -w` 的 `%CPU`、`cswch/s`（主动切换）、`nvcswch/s`（被动抢占）能区分「等锁/等 I/O 主动让出」和「被抢占/等 CPU」。PSI 的 `some` 高说明有任务在等资源，`full` 高说明全体都被卡住；没有 PSI 就退回 `vmstat`/`schedstat`。

2. **看单个线程的调度行为**：

   ```bash
   chrt -p <pid>                     # 当前调度策略与优先级
   taskset -pc <pid>                 # 当前 CPU 亲和性
   cat /proc/<pid>/schedstat         # on_cpu / runq_wait / timeslices
   cat /proc/<pid>/sched | grep -E "nr_switches|se.sum_exec_runtime|se.avg|policy|prio"
   cat /proc/<pid>/status | grep -E "Cpus_allowed_list|voluntary_ctxt_switches|nonvoluntary"
   ```

   `chrt -p` 输出 `policy: SCHED_OTHER`/`SCHED_FIFO` 等；`/proc/<pid>/sched` 里 `se.avg.wait_sum` 类字段随内核版本变化（字段名以本机为准），重点看 `nr_switches`、`se.sum_exec_runtime`、`policy`、`prio`。`nonvoluntary_ctxt_switches` 增长快通常是被抢占/时间片用完，`voluntary` 增长快是主动睡眠（等 I/O/锁）。

3. **用 `perf sched` 看排队延迟**（需要 perf 与权限）：

   ```bash
   perf sched record -- sleep 5
   perf sched latency                 # 每个任务的 runtime、switch 次数、平均/最大调度延迟
   perf sched timehist                # 可选：时间线视图，看谁在等、等了多久
   perf stat -e context-switches,cpu-migrations -p <pid> sleep 5
   ```

   关注 `Maximum delay` 和 `Average delay` 高的任务；若某个 CPU 密集任务平均延迟大，说明就绪队列拥挤；若某线程被迁来迁去，`cpu-migrations` 会偏高。`perf sched` 需要内核符号/权限条件，容器里可能要先在宿主机抓。

4. **查容器 CPU 限流（Kubernetes/Compose 场景）**：

   ```bash
   cat /sys/fs/cgroup/cpu.max                                             # cgroup v2: 如 "50000 100000"
   cat /sys/fs/cgroup/cpu.stat                                            # nr_periods / nr_throttled / throttled_usec
   cat /sys/fs/cgroup/cpu.pressure                                        # PSI
   ```

   cgroup v1 路径在 `/sys/fs/cgroup/cpu,cpuacct/...`，`cpu.stat` 字段为 `nr_periods`、`nr_throttled`、`throttled_time`（单位不同，v1 是纳秒，v2 `throttled_usec` 是微秒）。`nr_throttled` 在采样周期内持续增长，结合应用周期性延迟，基本可判定限额过低；同时看 `/proc/pressure/cpu` 区分竞争与限额。

5. **调优/复现手段**（改完一定回归对比）：

   ```bash
   nice -n 10 ./bg_task &                        # 降优先级
   taskset -c 2,3 ./worker &                     # 绑核（先看 Cpus_allowed_list，容器 cpuset 外会失败）
   chrt -f 10 ./rt_worker                        # 实时 FIFO（危险，仅在可丢弃环境测试）
   numactl --cpunodebind=0 --membind=0 ./app     # NUMA 绑定（需要相应权限/工具）
   ```

   调 `nice`/亲和性/`chrt` 前先留基线（`pidstat`、`perf stat`、P99 延迟），每次只改一个变量；`chrt` 实时任务务必加超时/看门狗，并确认 `sched_rt_runtime_us` 没被改成不合理值。

### 工程实践建议

- **优先用 cgroup/cpuset 做资源隔离，别把 `nice` 当硬限制**：`nice` 只调权重；要硬隔离用 CPU quota（`cpu.max`）、cpuset、`isolcpus`（需谨慎）；Kubernetes 里 `requests` 影响权重、`limits` 触发 quota，两个都要压测。
- **线程/协程池大小按负载模型定**：CPU 密集 ≈ 核数；I/O 密集 ≈ 核数 × (1 + 等待/计算)；协程适合大量长等待连接。超过核数后收益递减，切换、栈内存和缓存竞争都会反噬；把线程数、`cswch/s`、`runq_wait`、`nr_throttled` 纳入监控。
- **关键线程的优先级与亲和性要成对考虑**：如音频/网络收包线程既要低延迟（优先级、CPU 隔离），又要避免和中断/其他关键线程抢同一核；调完用 `perf sched latency` 与业务 P99 验证，而不是只看 `top`。
- **实时调度是最后手段**：`SCHED_FIFO`/`SCHED_RR`/`SCHED_DEADLINE` 只在有明确截止时间分析时使用；保留 RT throttling；实时线程必须有阻塞点；做好看门狗/降级，避免「一跑就 SSH 不进去」。
- **区分观测工具的开销**：`perf`/eBPF 比 `strace` 轻，但仍有开销；生产上优先用 `/proc` 指标、PSI、cgroup 统计与采样式 profiling；`strace`/`perf record` 只做短时定位。
- **版本与平台说明**：CFS 自 Linux 2.6.23，6.6 起 fair class 默认 EEVDF；`/proc/<pid>/schedstat` 需要 `sched_schedstats` 开启（默认可能为 0）；`/proc/sched_debug` 需要 `CONFIG_SCHED_DEBUG` 且不一定可读；`perf sched` 需要 perf 与权限；cgroup v2 与 v1 的 `cpu.stat` 字段名/单位不同；`SCHED_DEADLINE` 与 `cpu.max` 在较新内核才稳定支持，老内核需先确认。

## 实战小任务

**目标**：用 20–30 分钟，在单核上实测 nice 0 与 nice 10 的 CPU 份额，用 `schedstat` 观察「低优先级任务的等待时间」，并理解 Linux 的调度不是按「绝对优先级」而是按权重。

**步骤**：

1. 保存并运行下面的脚本（自动选当前允许的第一个 CPU 并绑核，约 10 秒后清理进程）：

   ```bash
   #!/usr/bin/env bash
   # cfs_nice_demo.sh —— 单核上对比 nice=0 与 nice=10 的 CFS CPU 份额
   set -u
   cpu=$(awk '/Cpus_allowed_list/ {print $2}' /proc/self/status | cut -d, -f1 | cut -d- -f1)
   echo "pin to CPU $cpu (allowed: $(awk '/Cpus_allowed_list/ {print $2}' /proc/self/status))"
   taskset -c "$cpu" bash -c 'while :; do :; done' &
   p0=$!
   taskset -c "$cpu" nice -n 10 bash -c 'while :; do :; done' &
   p10=$!
   echo "p0=$p0 (nice=0)  p10=$p10 (nice=10)  sampling 10s..."
   sleep 10
   awk '{ut=$14+$15; printf "pid=%s nice=%s cpu_ticks=%s\n", $1, $19, ut}' /proc/$p0/stat /proc/$p10/stat
   t0=$(awk '{print $14+$15}' /proc/$p0/stat)
   t10=$(awk '{print $14+$15}' /proc/$p10/stat)
   awk -v a="$t0" -v b="$t10" 'BEGIN {tot=a+b; printf "share nice0=%.1f%% nice10=%.1f%%\n", a*100/tot, b*100/tot}'
   kill "$p0" "$p10" 2>/dev/null
   wait 2>/dev/null || true
   ```

2. 在脚本运行期间，另开终端用 `schedstat_watch.py` 采样 nice 10 的进程（用脚本刚打印的 `p10=...`；也可以用 `ps -eo pid,ni,pcpu,comm --sort=-ni | head` 找）：

   ```bash
   cat /proc/sys/kernel/sched_schedstats      # 若为 0，可 sudo sh -c 'echo 1 > /proc/sys/kernel/sched_schedstats'
   python3 schedstat_watch.py <nice10 的 pid> 1 5
   ```

3. 记录：nice 0 与 nice 10 的 `cpu_ticks` 比例；nice 10 的 `runq_wait` 占 `on_cpu + runq_wait` 的比例。思考这两个比例为什么互为镜像。

4. 对照实验：把 nice 10 改成 `nice -n 5` 或 `nice -n 19` 重跑，观察份额如何按权重变化；再试 `nice 0` 对 `nice 0`（应约 50:50）。

**预期输出**：

```text
pin to CPU 2 (allowed: 2-15)
p0=23451 (nice=0)  p10=23452 (nice=10)  sampling 10s...
pid=23451 nice=0 cpu_ticks=902
pid=23452 nice=10 cpu_ticks=98
share nice0=90.2% nice10=9.8%
```

```text
on_cpu(s)  runq_wait(s)  wait_ratio  timeslices
   0.098       0.902       90.2%        96
   0.099       0.901       90.1%        97
```

数值随内核 HZ、时钟精度、宿主机干扰变化，**关注比例而非绝对值**：nice 0 : nice 10 应接近 `1024 : 110`，即约 90% : 10%；nice 10 的 `runq_wait` 占比应接近它没拿到 CPU 的那部分（约 90%）。若 `runq_wait` 恒为 0，先按上面的方法开启 `sched_schedstats`，或改用 `perf sched latency`。

**验收标准**：

- 能解释 `cpu_ticks` 来自 `/proc/<pid>/stat` 的 `utime+stime`，以及为什么两进程份额接近 1024:110 而不是 1:1。
- 能解释 nice 10 的 `runq_wait` 为什么高：它大部分时间在就绪队列里等 nice 0 让出 CPU，而不是在睡 I/O。
- 能说出如果加 `taskset` 到不同 CPU、或系统上还有别的繁忙任务，结果会怎么变；`schedstat` 的数值受哪些因素影响。
- 能说明 `sched_schedstats` 开关的作用与副作用，以及没有权限时的替代工具（`perf sched latency`、`pidstat -w`）。

**可选扩展**：

- 把两个进程分别绑到同一核 vs 不同核，对比份额与 `cpu-migrations`；不同核应接近各占 50% 的核，无争抢。
- 用 cgroup v2 起一个 `cpu.max` 为 `20000 100000`（20% 配额）的子 cgroup，把 busy loop 放进去，观察 `cpu.stat` 的 `nr_throttled` 与任务实际 CPU 份额（需要 root 与 cgroup 委派；容器里可能无权限）。
- 在**可丢弃的虚拟机**里试用 `chrt -f 10` 起一个短时 busy loop，观察普通任务被饿住的窗口与 `sched_rt_runtime_us` 的 95% 限流；切勿在共享/生产机器上做，可能造成 SSH 卡顿。

## 本章小结

- 调度衡量指标是周转、等待、响应与吞吐：批处理看周转，交互看响应；FCFS 有护航效应，SJF/SRTF 周转最优但需预知未来，RR 用时间片换取响应与公平。
- 时间片选择是「响应延迟」与「切换开销」的平衡：q 约 1–10 ms，过大退化为 FCFS，过小被 `c/(q+c)` 开销吞噬。
- MLFQ 用五条规则近似 SJF：新任务进高层、累计配额用满降级、周期 Boost 防饥饿；规则 4 防欺骗、规则 5 防饿死，二者缺一不可。
- Linux CFS 用 `vruntime = 物理时间 × 1024 / 权重` 做公平账本，选 `vruntime` 最小者，红黑树 + `rb_leftmost` 保证 O(log N)/O(1)；nice 每差 1 权重约 1.25 倍；6.6 起 EEVDF 增加虚拟截止时间。
- 多核看缓存亲和性、NUMA 调度域与负载均衡；实时调度类（FIFO/RR/DEADLINE）优先于普通任务，靠 `sched_rt_runtime_us` 限流保命；容器 CPU 由 `cpu.weight`（requests）与 `cpu.max`（limits）共同决定。
- 排障顺序：`vmstat`/`mpstat`/`pidstat` 看现象 → `schedstat`/`perf sched latency`/PSI 看排队 → `cgroup cpu.stat` 看限流 → 调整 nice/亲和性/quota 并用业务 P99 验证。

## 动手练习与思考题

1. **RR 量子数边界分析**：若在 `JOBS = [(P1,0,8),(P2,1,4),(P3,2,9),(P4,3,5)]` 上把 RR 的时间片 q 分别调大为 `100` 和调小为 `0.1`（忽略上下文切换成本），它的调度行为分别退化或逼近哪两种理想模型？

<details>
<summary>参考答案与解题思路</summary>

- 当 `q = 100`（大于所有作业的最大服务时间 `9`）时，每个进程都在一个时间片内一口气跑完，RR 完全退化为 **FCFS（先来先服务）**，平均周转时间为 `15.25 ms`、平均响应时间为 `8.75 ms`。
- 当 `q → 0+`（无限小且忽略切换开销）时，任意时刻就绪队列中活跃的 `k` 个进程会同时各自以 `1/k` 的速率推进，RR 逼近 **PS（Processor Sharing，处理器共享）**理想流体模型——这恰恰也是 Linux CFS 所追求的理论基准。

补充：真实系统里 `q → 0+` 不可行，因为每次切换都有固定成本 `c`，有效利用率会被 `c/(q+c)` 拉低；CFS 的做法是「按权重分配份额、用 `min_granularity` 托底」，而不是把时间片无限缩小。

</details>

2. **CFS 比例与权重计算**：一个 `nice = 0`（权重 `1024`）的进程与一个 `nice = +10` 的进程同时满载竞争单核 CPU。按 Linux `1.25` 倍公式估算 `nice = +10` 进程的近似权重，并求出它们各自的 CPU 占有百分比。

<details>
<summary>参考答案与解题思路</summary>

按公式估算权重：

$$
w_{+10} \approx \frac{1024}{1.25^{10}} = \frac{1024}{9.3132} \approx 110
$$

（注：Linux 内核静态数组 `sched_prio_to_weight[]` 中 `nice = +10` 的精确查表值为 `110`，两者一致。）

因此二者 CPU 占比约为：

- `nice = 0`：$\frac{1024}{1024 + 110} = \frac{1024}{1134} \approx \mathbf{90.30\%}$
- `nice = +10`：$\frac{110}{1134} \approx \mathbf{9.70\%}$

这就解释了为什么「nice 19 也不是完全不跑」：nice 19 权重 15，与 nice 0 竞争时仍有约 1.4% 的份额。要更强地压制需要 cgroup 权重/配额或 `SCHED_IDLE`。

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

由此可见规则 4 成功防止了短脉冲任务无限停留最高队列。注意这里的关键假设是「`Y` 回来时仍在 Q2 的旧配额上累计」，因为 I/O 阻塞不会清零配额；如果没有 Boost，`Y` 之后会在 Q1 与 `X` 竞争。

</details>

4. **上下文切换开销估算**：假设一台服务器上有大量计算密集任务，每次上下文切换加缓存预热损失固定为 `c = 0.05 ms`。若要求 CPU 有效利用率不低于 `99%`，轮转时间片 `q` 至少应设为多少？

<details>
<summary>参考答案与解题思路</summary>

有效利用率满足：

$$
\frac{q}{q + c} \ge 0.99 \implies q \ge 0.99 q + 0.99 c \implies 0.01 q \ge 0.99 \times 0.05\text{ ms} \implies q \ge \mathbf{4.95\text{ ms}}
$$

因此时间片至少设为 **`5 ms`** 左右，这也是很多 Linux 配置将 `sched_min_granularity` 与默认节拍定在毫秒级的原因。

补充：这还没算缓存/TLB 冷启动之外的开销（调度器决策、锁、队列操作），实际建议留裕量到 6–10 ms；如果负载是交互式且任务多，则需要在「响应延迟」和「有效利用率」之间再权衡。

</details>
