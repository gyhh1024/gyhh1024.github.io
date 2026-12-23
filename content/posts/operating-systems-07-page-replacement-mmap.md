---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 7
series_title: 操作系统
tags: [操作系统, 页面置换, 虚拟内存]
title: 操作系统 07 · 页面置换、工作集、mmap 与 OOM
summary: 用逐步演示表剖析 OPT/FIFO/LRU/Clock 与 Belady 异常，讲透工作集抖动、Linux 双链表 LRU、mmap 按需分页与 OOM Killer 打分逻辑，附 Python 对比实验。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 用统一引用串逐步手算 OPT、FIFO、LRU 与 Clock（二次机会）四种页面置换算法的缺页次数，解释为何 LRU 满足栈属性（Stack Property）绝不出现 Belady 异常而 FIFO 和 Clock 会。
- 区分局部性原理下的工作集（Working Set）模型与抖动（Thrashing）成因，解释 Linux 为何采用“活跃/非活跃双链表 LRU”近似而非精确时间戳 LRU。
- 说明 `mmap` 文件映射与匿名映射如何配合 Demand Paging 实现懒加载、共享库代码复用以及 `MAP_SHARED` vs `MAP_PRIVATE` 的语义差异。
- 计算 Linux OOM Killer 的核心评分逻辑，知道如何排查与防止容器/服务器被 OOM 误杀。
- 运行完整的 Python 页面置换对比实验，量化评估不同内存帧数与 LRU-K（抗全表扫描污染）的效果。

**前置知识**：已掌握 [第 6 章](operating-systems-06-paging-vm.md) 的多级页表、PTE `P`/`A`/`D` 标志位、`#PF` 缺页异常与物理页框分配。

## 页面置换算法与 Belady 异常

当进程访问 `P=0` 的虚拟页触发 `#PF` 缺页异常，而内核物理页帧池已经耗尽时，操作系统必须在当前常驻内存的页中挑选一个**牺牲页（Victim Page）**：如果该页的 `D`（Dirty 脏位）为 `1`，先异步/同步写回磁盘或 Swap 分区；然后清零旧 PTE、装入新页数据并置新 PTE `P=1`、刷新 TLB。

评估置换算法的核心目标只有一个：**在物理帧数 $m$ 固定的前提下，尽量压低缺页率（Page Fault Rate）**。

### 四大算法与 LRU-K 思想

1. **OPT（Belady 最优理论算法）**：淘汰**未来最长时间不会再被访问**的页。它需要预知未来，工程上不可实现，仅作为衡量其他算法的理论下界。
2. **FIFO（先进先出）**：按页装入内存的先后排队，淘汰队头最老的页。实现最简单，但完全忽视访问热点，可能刚把循环体里高频使用的代码页踢出去。
3. **LRU（最近最少使用）**：淘汰**过去最长时间未被访问**的页，用历史局部性预测未来。虽然命中率极接近 OPT，但在每次内存读指令时更新全局链表或时间戳的硬件代价太高！
4. **Clock（二次机会算法）**：工程界对 LRU 的精妙硬件近似。将物理帧串成环形表并配一根时钟指针 `hand`，直接利用 CPU 硬件自动置位的 PTE **`A`（Accessed）标志位**：
   - 缺页找牺牲者时顺时针扫描：若 `A == 1`，给它“第二次机会”，把 `A` 清 `0` 并继续前移；若遇到 `A == 0`，立刻淘汰并填入新页、`A` 置 `1`、`hand` 移向下一槽。
   - **增强型 Clock（考虑脏位）**：优先淘汰 `(A=0, D=0)`（既没用过也不用写回磁盘，代价最小），其次 `(A=0, D=1)`。
5. **LRU-K**：为解决数据库全表扫描等**一次性顺序读冲刷热点缓存（Cache Pollution）**的问题，要求页至少被访问 $K$ 次（常用 LRU-2）后才晋升入热点主队列，把只路过一次的冷数据拦在门外。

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

统计结果：**Clock 缺页 `14` 次**；同一序列上 **FIFO 缺页 `15` 次**，**LRU 缺页 `12` 次**，**OPT 理论下界 `9` 次**。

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

数学根源在于**栈属性（Inclusion / Stack Property）**：任意时刻 $t$，在容量 $m$ 下驻留内存的集合 $S(t, m)$ 总是满足 $S(t, m) \subseteq S(t, m+1)$。LRU 与 OPT 满足栈属性，因此增加内存绝不可能导致额外缺页；而 FIFO 和单圈 Clock 破坏了该包含关系，便可能发生 Belady 异常。

### 生产系统进阶：PFF 调控、Swap/zRAM 与 MGLRU

为了把工作集理论真正落地为可运行的反馈控制系统，现代内核围绕三项技术持续迭代：
- **缺页率频率反馈（PFF, Page Fault Frequency）**：实时监测每个进程的缺页率曲线——若超过上限阈值，说明分配的物理帧数小于工作集，立刻增配帧数（或挂起部分低优先级进程缓解全局压力）；若低于下限阈值，说明分配过剩，回收部分冷帧腾给他人。
- **Swap、`swappiness` 与 zRAM**：在无硬盘移动设备或高密容器节点上，直接把匿名页写到 SSD 会严重磨损闪存且延迟偏高。Linux 支持 **zRAM**（在 RAM 里划分压缩块设备，用 LZ4/ZSTD 以 2:1~3:1 压缩冷匿名页），并用 `/proc/sys/vm/swappiness`（默认 `60`）调节内核在“丢弃/回收文件 Page Cache”与“交换匿名页”之间的倾向权衡。
- **MGLRU（Multi-Gen LRU，Linux 6.1+）**：经典双链表只有两代（`active`/`inactive`），面对超大内存（数百 GB）上的复杂多周期访问模式时容易发生过早回收或无效扫描；MGLRU 将页面按访问新旧划分为多代（Generation，如 4 代），周期性扫描页表 `A` 位将活跃页晋升到最新代，大幅降低了缺页次数与 `kswapd` 的 CPU 开销（在 Android 与大型数据中心广泛实测降低 30%+ 后台被杀率）。

## 工作集模型、抖动与 Linux 双链表 LRU

### 工作集（Working Set）与抖动（Thrashing）

一个程序在某段时间窗口 $\Delta$ 内真正活跃访问的不重复页面集合称为**工作集 $W(t, \Delta)$**，其大小为 $WSS_i$。设机器总可用物理页帧数为 $M$，当并发进程的工作集总和超出物理内存时：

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

## `mmap` 按需分页与 OOM Killer 打分逻辑

### `mmap`：将文件与内存统一为同一种抽象

调用 `mmap(addr, len, prot, flags, fd, offset)` **并不会立刻把文件读进内存，也不会立刻分配物理页！** 它仅仅在进程地址空间里登记一条新的 `vm_area_struct`（VMA）记录。直到程序首次解引用其中某个字节时，才触发 `#PF` **按需分页（Demand Paging）**：
- **匿名映射（`MAP_ANONYMOUS`）**：`malloc()` 大于 `128 KB`（glibc `MMAP_THRESHOLD`）时底层调用它；首次写入时内核分配一页清零物理页填进 PTE。注意 Linux 还有一个极巧的**零页共享优化（Zero Page）**：如果进程 `mmap` 了 `1 GB` 匿名内存但**只读不写**，内核甚至不分配 1 GB 物理 RAM，而是让全部 PTE 共享指向同一张只读全零物理页；直到写入瞬间才触发 COW 分配真实物理页。
- **文件映射（`MAP_SHARED` vs `MAP_PRIVATE`）**：共享动态库 `.so`（如 `libc.so`）被 100 个进程以 `MAP_PRIVATE | PROT_READ | PROT_EXEC` 映射，物理内存中只需留存**一份**只读代码页；若某进程写入 `MAP_PRIVATE` 页，则触发 COW 私有复制而不修改磁盘文件；若是 `MAP_SHARED`，修改会直接反映在 Page Cache 中供其他进程立即可见并最终回写磁盘。

**`mmap` 真的总是比 `read`/`write` 更快吗？** 这是系统面试中的经典陷阱。对于**随机频繁访问热文件且单次读取很小**的场景，`mmap` 省掉了“内核缓冲 → 用户缓冲”的 `memcpy` 与 `syscall` 切换开销，性能确实更优；但在**大文件一次性顺序读取**或者**高并发频繁映射/解除映射（`munmap`）**时，`mmap` 每跨过一个 4 KB 边界就要触发一次昂贵的 `#PF` 异常（比批量 `read(fd, buf, 1MB)` 一次陷入内核搬回 256 页反而慢！），且多线程 `munmap` 会引发沉重的 **`mmap_lock` 写锁争抢与跨核 TLB Shootdown IPI**。此外，用 `mmap` 写文件若遇到磁盘 I/O 错误无法像 `write()` 那样干净返回 `-EIO`，而会直接向进程投递难以优雅捕获的 `SIGBUS` 信号。因此大型数据库（如 PostgreSQL、MySQL InnoDB）仍倾向于自行管理用户态缓冲池 + 异步直接 I/O（`O_DIRECT`）。

### OOM Killer：绝境下的“弃车保帅”

当物理 RAM 和 Swap 双双耗尽、且 `kswapd` 回收不到足够页帧时，Linux 启动 **OOM Killer（Out-of-Memory Killer）**，遍历所有进程计算灾难得分 `oom_badness`（大致按总物理内存与 Swap 占用比例归一到 `[0, 1000]`，再加上管理员配置的微调项 `oom_score_adj ∈ [-1000, +1000]`）：

$$
\text{Score}(p) = \frac{\text{RSS}(p) + \text{Swap}(p) + \text{PGT}(p)}{\text{Total\_RAM} + \text{Total\_Swap}} \times 1000 + \text{oom\_score\_adj}(p)
$$

其中 `oom_score_adj = -1000`（如 `sshd`、`systemd` 或核心监控代理）表示免疫被杀；得分最高者将收到不可捕获的 **`SIGKILL (9)`**，在几毫秒内归还巨量物理页救活整台主机。

> [!NOTE]
> **为何 `malloc(10GB)` 成功返回后程序却在半小时后被 OOM 杀掉？** Linux 默认开启 **Memory Overcommit（超额承诺）**——只要虚拟地址空间够用，`malloc` 只是记账画大饼；直到真正逐页写入触发 `#PF` 时内核才兑现物理帧，一旦透支超出总内存，就会唤醒 OOM Killer。

### 内存映射的工程诊断：`mincore` 与 `pagefault` 指标

排查线上程序是否因为缺页引发延迟毛刺时，务必区分两种本质不同的缺页事件（可用 `/usr/bin/time -v` 或 `ps -o min_flt,maj_flt` 观察）：
- **次要缺页（Minor Page Fault / Soft Fault）**：目标物理页其实**已经在内存中**（例如 `fork` 后的 COW 写入、共享库 `.so` 已在 Page Cache、或匿名零页初次兑现），内核仅需改写 PTE 建立映射即可完成，耗时通常在微秒级；
- **主要缺页（Major Page Fault / Hard Fault）**：目标页不在物理内存中，内核必须挂起线程发起**真正的磁盘/Swap I/O** 把数据读回 RAM，耗时飙升至毫秒级（慢 3–4 个数量级！）。生产服务若持续出现高 `maj_flt`，基本等同于正在遭受工作集溢出或抖动攻击。

## 完整可运行代码：Python 页面置换算法与 Belady 异常实验

下面的脚本零依赖运行，同时对比 `FIFO`、`LRU`、`Clock`、`OPT` 以及简化版 `LRU-2` 在 Belady 反例、经典 20 次访问串以及模拟“全表扫描污染热点”场景下的缺页率。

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 服务器内存刚满但 `free` 显示 `buff/cache` 很高，误以为发生内存泄漏 | Linux 会把空闲物理页积极用作 Page Cache 加速文件读写，随时可无痛回收 | 看 `free -h` 中的 **`available`** 列而非 `free` 列；必要时用 `smem` / `slabtop` 细分匿名页与内核 Slab |
| 磁盘 I/O 飙到 100%、系统 SSH 都敲不进字，CPU 却显示很闲 | 典型内存抖动（Thrashing）：工作集大于物理内存，全员卡在 Swap 换入换出 | 用 `vmstat 1` 检查 `si`/`so`（swap in/out）；扩容内存、下调 `vm.swappiness` 或限流并发度 |
| 机器重启/半夜服务突然消失，应用日志没有任何异常报错 | 被内核 **OOM Killer** 发出 `SIGKILL` 瞬间杀灭 | 排查 `dmesg -T \| grep -i "killed process"`；给关键服务设置适当 `oom_score_adj` 或启用 cgroup 内存限额 |
| `mmap` 文件后超过文件当前长度访问报 **`SIGBUS`** 而非 `SIGSEGV` | 地址落在合法 VMA 内但磁盘文件本身没有对应的后备块（与未映射的 `SIGSEGV` 不同） | 写 `MAP_SHARED` 文件前务必先 `ftruncate()` 扩充文件大小 |

## 本章小结

本章回答了物理内存耗尽时的“取舍与生存”难题：经典置换算法中 OPT 给出理论下界，LRU 满足栈属性免疫 Belady 异常，而硬件友好的 Clock（利用 `A` 位）与 Linux 活跃/非活跃双链表 LRU（抗顺序扫描污染）奠定了现代系统的页面回收基石；工作集模型精准刻画了抖动相变点；`mmap` 与按需分页让内存与文件合二为一，最后 OOM Killer 在极端超卖场景下保住系统全局可用。

我们已经深入聊到“缺页要从磁盘读入文件页、`mmap` 映射磁盘文件”。磁盘上的文件到底是怎么从一块扁平的 0/1 扇区组织成目录与文件的？宕机断电会不会把文件系统写坏？这就是 **第 8 章（文件系统、inode、日志崩溃一致性与块 I/O）** 的核心内容。

## 动手练习与思考题

1. **Belady 异常的直觉判定**：为什么 **LRU** 和 **OPT** 绝不会出现 Belady 异常，而 **FIFO** 和朴素 **Clock** 却可能出现？请用集合包含关系严格说明。

<details>
<summary>参考答案与解题思路</summary>

判断准则为**栈属性（Stack Property）**：对于任意引用序列与任意时刻 $t$，若容量为 $m$ 时驻留内存的页集合 $M(t, m)$ 始终满足 $M(t, m) \subseteq M(t, m+1)$，则增加帧数只能让原本缺页的访问变成命中，绝不可能增加缺页。

LRU 总是保留“最近访问过的 $m$ 个不同页面”，它显然是“最近访问过的 $m+1$ 个不同页面”的子集；OPT 总是保留“未来最早会被再次访问的 $m$ 个页面”，也是 $m+1$ 集合的子集。而 FIFO（按装入时间）和单圈 Clock（取决于指针扫描时序与清零相位）都不满足该包含性质，故均存在增加帧数反而多缺页的反例。

</details>

2. **增强型 Clock 优先级判断**：在考虑脏位 `D` 的增强型 Clock 算法中，当前有 4 个候选页：`A(A=0, D=1)`、`B(A=1, D=0)`、`C(A=0, D=0)`、`D(A=1, D=1)`。请写出它们的合理淘汰优先级顺序并说明理由。

<details>
<summary>参考答案与解题思路</summary>

淘汰优先级从最优先到最后：
1. **`C (A=0, D=0)`**：近期未访问且**干净**——直接丢弃无需磁盘写回，代价最低。
2. **`A (A=0, D=1)`**：近期未访问但为**脏页**——需写回磁盘，但至少近期不热。
3. **`B (A=1, D=0)`**：近期用过但干净——经第一圈清零 `A` 后可免回写淘汰。
4. **`D (A=1, D=1)`**：近期既用过又是脏页——代价最高，最有可能马上再被访问并再次变脏，应最后淘汰。

</details>

3. **Page Fault 服务耗时对整体性能的影响**：某系统正常内存访问（含 TLB）平均耗时 `100 ns`；若发生一次从 SSD 换入的缺页中断，服务耗时为 `200 μs`（`200,000 ns`）。若要求缺页带来的平均减速不超过 `10%`（即有效访问时间 $\le 110\text{ ns}$），最大可容忍的缺页率 $p$ 是多少？

<details>
<summary>参考答案与解题思路</summary>

列式：

$$
\text{EAT} = (1 - p) \times 100 + p \times 200{,}000 \le 110
$$

$$
199{,}900 \, p \le 10 \implies p \le \frac{10}{199{,}900} \approx \mathbf{5.0 \times 10^{-5}}
$$

也就是说，**每 20,000 次内存访问最多只能出现 1 次缺页**！一旦缺页率升至 $1\%$，有效访问时间就会暴涨 20 倍变为 `2,099 ns`——这就是抖动灾难的可怕量化体现。

</details>

4. **`mmap` `MAP_PRIVATE` 与 `fork` 的共通点**：如果进程 A 用 `mmap(..., MAP_PRIVATE, fd, 0)` 映射了一个 100 MB 的只读数据文件并修改了其中 1 个字节，磁盘上的原文件会被改动吗？内核在这个写入瞬间动用了哪项和 `fork()` 完全相同的机制？

<details>
<summary>参考答案与解题思路</summary>

磁盘上的原文件**完全不会被改动**。这动用的正是我们在 [第 2 章](operating-systems-02-process-threads.md) 讲透的**写时复制（COW）**：初始映射到进程页表时内核把 `R/W` 位清零，共享只读的 Page Cache 物理页；写入那 1 个字节的瞬间触发 `#PF`，内核新分配一页匿名物理页并拷贝原页内容、改写该进程 PTE 指向新匿名页并置 `R/W=1`，此后该页脱离原文件并可在必要时换出至 Swap。

</details>
