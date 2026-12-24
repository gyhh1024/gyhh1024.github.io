---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 6
series_title: 计算机组成原理
tags: [计算机组成原理, 超标量, Tomasulo, 乱序执行, ROB, 功耗墙, SIMD]
title: 计算机组成原理 06 · 超标量、乱序执行与 SIMD 向量化
summary: 从程序员视角拆开超标量、乱序执行与 SIMD：计算功耗墙与内存墙，用 AVX2 验证 8 倍算力为何只换来不到 2 倍加速，面试能讲清重命名、ROB、精确异常与内存序。
---

## 本章目标与前置知识

第 5 章的经典单发射五段流水线即便做到完美无停顿，平均每周期完成的指令数（IPC）也被死死封顶在 **1.0**。为了把 IPC 推向 3~6 乃至更高，同时应对硅片散热极限，现代 CPU 走出了三条并驾齐驱的技术路线：**超标量乱序执行（ILP）**、**多核并行（TLP）**与 **SIMD 向量化（DLP）**。学完本章，你应当能够：

- 能解释超标量、VLIW、多核与 SIMD 各自挖掘哪种并行，面对一份性能报告时知道该往哪个方向想。
- 能用“架构寄存器 → 物理寄存器”的映射手工演示寄存器重命名，说清它为什么能消灭 WAR/WAW 却动不了 RAW。
- 能画清 Tomasulo 的保留站、`Qj/Qk` 标签、CDB 广播与 ROB 顺序提交，并解释乱序执行下精确异常和推测回滚如何实现。
- 能用功耗公式估算降压降频/超频的代价，解释功耗墙、暗硅危机与“多核 + SIMD + 加速器”的产业选择。
- 能读懂 AVX2 intrinsics 代码的对齐、尾部处理和回退策略，判断一段循环是算力瓶颈还是内存带宽瓶颈。
- 面试能答清：重命名、ROB、精确异常、分支预测失败回滚、`volatile`/原子操作与内存序、SIMD 为什么不总是快 8 倍。

**前置知识**：第 5 章的 RAW/WAR/WAW 依赖分类、Load-Use 停顿、分支预测代价；会写 C 并见过 `-O2`/`-O3` 编译选项会更顺。

## 程序员视角：这章用在哪

你写的代码并不是“一条一条按顺序执行”的。只要没有数据依赖，现代 CPU 会把后面的指令提前拉上来执行，把长延迟的加载藏在算术指令后面；编译器则会把循环展开、把相邻元素塞进向量寄存器。对程序员来说，这不是猎奇知识，而是三条能直接迁移到工作里的判断：**依赖链决定单线程延迟**（`sum += x` 是一条串行链，拆成 4 个累加器常常比“换更快 CPU”有效）；**假依赖由硬件重命名消掉，但内存序仍需软件负责**（`volatile` 不是线程同步，原子操作/锁/内存屏障才负责跨线程可见性）；**SIMD 适合连续、规则、少分支的数据**（图像、音视频、数值计算、特征预处理），而成熟的库通常已经替你写好了。

真实工作里的落点很具体：音视频转码和图像滤波依赖 SIMD 与循环结构；游戏引擎和物理仿真同时吃 ILP、缓存和向量宽度；数据库执行器会讨论“向量化执行”和“分支消除”；数据/AI 应用的预处理里，`-O3 -march=native` 能否自动向量化、数组布局是 AoS 还是 SoA，常常决定数倍差距。另一方面，功耗墙解释了为什么服务器越来越强调每瓦性能、为什么移动端会降频、为什么云上不同实例的 CPU 型号会影响同一份代码的吞吐；也解释了为什么“加核”不是免费的，某些重 AVX-512 负载在部分 Intel 处理器上还会触发降频（具体代际不同）。

面试里，这章是体系结构、嵌入式、性能优化岗的高频区：寄存器重命名和 ROB 几乎必问，Spectre/Meltdown 常作为“乱序推测的副作用”出现，内存序和 `volatile` 则是把硬件和并发编程连起来的桥梁。可以先跳过的是保留站队列深度、CDB 仲裁细节、TAGE 类预测器的表结构，以及 AVX-512 的具体指令集；先把“顺序派发、乱序执行、顺序提交”和“ILP/TLP/DLP 三种并行”讲清，再深挖。本章的 C 代码可以在支持 AVX2 的 x86-64 机器上直接运行，没有 AVX2 时也能编译成标量回退版本验证逻辑。

- **后端/数据/AI 应用**：向量化预处理、特征计算、量化与矩阵乘；瓶颈常在内存带宽而不是算力，先看数据量与字节流量。
- **客户端/图形/音视频**：像素处理、采样、编解码天然适合 SIMD；循环内的数据相关分支会让自动向量化失败。
- **嵌入式/移动**：大小核调度、热降频、功耗预算；看平均性能之外还要看持续负载下的频率。
- **并发编程**：乱序执行和写缓冲让“看起来顺序的赋值”在不同线程眼里可能次序不同；原子操作、锁和内存屏障不是形式主义。
- **面试**：重命名、ROB、精确异常、Spectre、`volatile` 与原子、SIMD 加速比，都是高频追问点。

## 突破 IPC=1：超标量与 ILP 天花板

**超标量（Superscalar）**处理器把取指、译码、执行、写回全部加宽到 `W` 路（例如 4 发射 / 6 发射），在一个周期内同时派发多条独立指令送进不同的功能单元（多个整数 ALU、Load/Store 单元、浮点 FMA 单元）。与其相对的 **VLIW（超长指令字）**架构则把多条操作静态打包进一条超长指令，由编译器负责排调度——但一旦遇到不可预知的 Cache Miss，整包都会僵死，且换代兼容性差，因此通用 CPU 几乎一边倒选择了**硬件动态超标量**。

三条并行的路线，招聘和性能优化里经常混着说，先分清：

| 路线 | 并行来源 | 典型硬件手段 | 程序员能做什么 |
| --- | --- | --- | --- |
| ILP 指令级并行 | 单线程内独立指令 | 超标量、乱序执行、寄存器重命名、分支预测 | 减少依赖链、展开循环、多累加器、暴露独立计算 |
| TLP 线程级并行 | 多线程/多进程 | 多核、SMT 超线程、缓存一致性 | 拆任务、减少共享与伪共享、控制锁粒度 |
| DLP 数据级并行 | 同操作批量数据 | SIMD（SSE/AVX/NEON/SVE/RVV）、GPU | 连续内存布局、消除数据相关分支、用库或自动向量化 |

然而单纯把流水线加宽却维持“顺序发射（In-order Issue）”，很快就撞上了 **ILP（指令级并行）天花板**：

1. **队头阻塞（Head-of-Line Blocking）**：只要一条 `lw` 发生 L3/DRAM 缺失（耗时上百拍），后面 100 条完全不依赖它的算术指令全被堵在 ID 段。乱序执行的核心动机之一，就是让这些独立指令先绕过去干活。
2. **假依赖肆虐**：由于 ISA 只给了 16~32 个架构寄存器（x86-64 只有 16 个通用寄存器），编译器不得不反复复用 `rax`、`t0` 等寄存器名字，凭空制造出海量 **WAR** 和 **WAW** 假依赖。
3. **分支密度高**：平均每 5~7 条指令就有一条条件分支，必须配合高准确率分支预测做**跨基本块的推测执行（Speculative Execution）**才能喂饱宽发射后端。

所以“CPU 很宽”不等于“你的代码就能跑满”。如果循环里是一条 20 级串行依赖链、或者大量不可预测分支、或者数组大到每次访存都缺失，再宽的执行后端也只能干等。下一节的重命名、再下一节的 Tomasulo/ROB，都是在解决“独立指令怎么被找出来、怎么安全地提前执行”的问题。

## 寄存器重命名：彻底消灭 WAR 与 WAW 假依赖

请看下面 4 条指令（`div` 耗时 20 拍，`add/sub` 耗时 1 拍）：

```asm
1: div  x1, x2, x3   ; 慢操作，写 x1
2: add  x4, x1, x5   ; 真依赖 (RAW): 读 (1) 写的 x1
3: sub  x1, x6, x7   ; 反依赖 (WAR): 等 (2) 读完 x1？ 输出依赖 (WAW): 不能比 (1) 先写 x1!
4: mul  x8, x1, x9   ; 真依赖 (RAW): 读 (3) 写的 x1
```

仔细一想：指令 (3) 和 (4) **其实与 (1) 和 (2) 没有任何数学上的数据往来**。它们只是倒霉地共用了一个名字叫 `x1`。硬件在译码/派发阶段维护一张**寄存器别名表（Register Alias Table, RAT）**和一个远大于 32 个（如现代 CPU 的 180~320 个）的**物理寄存器池（PRF）**，每遇到一条写目的寄存器的指令，就从空闲列表抓一个全新的物理寄存器 `P_k` 分给它：

| 原指令 | 重命名后（假设 `x1` 初始在 `P1`） | 依赖变化 |
| --- | --- | --- |
| `1: div x1, x2, x3` | `div P10, P2, P3`（更新 `RAT[x1]=P10`） | 写 `P10` |
| `2: add x4, x1, x5` | `add P11, P10, P5`（更新 `RAT[x4]=P11`） | **RAW 保留**：读 `P10` |
| `3: sub x1, x6, x7` | `sub P12, P6, P7`（更新 `RAT[x1]=P12`） | **WAR/WAW 瞬间蒸发！** 可与 (1) 同拍乱序执行！ |
| `4: mul x8, x1, x9` | `mul P13, P12, P9`（更新 `RAT[x8]=P13`） | **RAW 保留**：读 `P12`，不必等 (1) 的 20 拍除法！ |

重命名揭示了乱序执行的核心真理：**真依赖（RAW）是计算拓扑，必须遵守；假依赖（WAR/WAW）只是名字碰撞，换张便签纸即可彻底抹除。** 对程序员来说，硬件的 RAT/PRF 是自动的，你无法直接操控；但你能做的是别把“本可并行”的计算写成一条串行链：循环里的 `sum += a[i]` 可以拆成多个局部和，多个独立数组的计算不要强行串行化，给编译器足够的寄存器与优化空间。

`RAT` 记录了“架构寄存器当前对应哪个物理寄存器”。`x1` 在派发 (3) 之后已经指向 `P12`，而 (2) 在派发时拿到的源操作数是 `P10` 的那个旧版本，所以 (2) 仍然读旧值、(3) 写新值，两边互不干扰。这种“按名字分配版本”的机制，正是后面 Tomasulo 的标签思想和 ROB 的物理寄存器回收的基础。

## Tomasulo 算法与 ROB 精确异常

1967 年 Robert Tomasulo 为 IBM 360/91 发明了无需中心化记分板的分布式乱序调度算法；现代 CPU 又在其上加入**重排序缓冲（Reorder Buffer, ROB）**，解决精确异常与推测回滚，构成今天每一颗 x86/ARM/RISC-V 高性能大核的共同骨架：

```svg
<!-- caption: 图 6-1：融合 Tomasulo 保留站、CDB 广播与 ROB 顺序提交的乱序超标量微架构 -->
<svg viewBox="0 0 760 315" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="315" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">Tomasulo + ROB 乱序超标量后端数据流（顺序派发 → 乱序执行 → 顺序提交）</text>

  <defs>
    <marker id="arr6" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr6a" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <!-- Stage 1: Fetch/Decode/Rename -->
  <rect x="24" y="54" width="144" height="68" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="96" y="77" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">前端译码 &amp; 重命名</text>
  <text x="96" y="95" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">IQ 指令队列 (顺序)</text>
  <text x="96" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">查 RAT 分配 ROB/Tag</text>

  <!-- RAT / ARF -->
  <rect x="24" y="150" width="144" height="68" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/>
  <text x="96" y="173" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">RAT 映射表 / ARF</text>
  <text x="96" y="191" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">x1 → ROB#3 (未就绪)</text>
  <text x="96" y="206" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">x2 → 值 42 (就绪)</text>

  <line x1="96" y1="122" x2="96" y2="148" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr6)"/>

  <!-- Dispatch arrows -->
  <line x1="168" y1="88" x2="218" y2="88" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr6)"/>
  <polyline points="196,88 196,174 218,174" fill="none" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr6)"/>
  <polyline points="196,174 196,232 508,232 508,162" fill="none" stroke="var(--svg-teal)" stroke-width="1.4" stroke-dasharray="4,2" marker-end="url(#arr6)"/>
  <text x="355" y="226" text-anchor="middle" font-size="10" fill="var(--svg-teal)">按程序顺序入队尾 (Alloc Tail)</text>

  <!-- Reservation Stations -->
  <rect x="220" y="50" width="166" height="86" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="303" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">ALU 保留站 (RS)</text>
  <text x="303" y="88" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">Op | Vj | Vk | Qj | Qk</text>
  <text x="303" y="105" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">SUB | 8  | 5  | -  | -  [就绪]</text>
  <text x="303" y="121" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">ADD | -  | 7  | #1 | -  [等#1]</text>

  <rect x="220" y="148" width="166" height="60" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="303" y="168" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">Load/Store 队列 &amp; RS</text>
  <text x="303" y="185" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">LD #1 → D-Cache</text>
  <text x="303" y="199" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">仅提交时真正写内存</text>

  <!-- Functional Units -->
  <line x1="386" y1="93" x2="418" y2="93" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr6)"/>
  <line x1="386" y1="178" x2="418" y2="178" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr6)"/>
  <rect x="420" y="54" width="76" height="36" rx="6" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="458" y="76" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">INT ALU</text>
  <rect x="420" y="98" width="76" height="36" rx="6" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="458" y="120" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">FP/MUL</text>
  <rect x="420" y="156" width="76" height="44" rx="6" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="458" y="182" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">AGU/LSU</text>

  <!-- ROB (Reorder Buffer) -->
  <rect x="536" y="48" width="198" height="160" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="635" y="69" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-rose)">ROB 重排序缓冲 (环形FIFO)</text>
  <text x="635" y="88" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">#1 LD  x1 | val=9  | Done ✓</text>
  <rect x="546" y="94" width="178" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="635" y="109" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">#2 ADD x4 | ---    | Exec…</text>
  <rect x="546" y="120" width="178" height="22" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="635" y="135" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">#3 SUB x1 | val=3  | Done ✓</text>
  <text x="635" y="160" text-anchor="middle" font-size="10" fill="var(--svg-muted)">#3 先算完也绝不越过 #2 提交！</text>
  <text x="635" y="181" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">队头 #1 顺序提交 → 写 ARF / 内存</text>
  <text x="635" y="198" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">(若 #2 除零/预测错，丢弃 #3+ 零污染)</text>

  <!-- Common Data Bus (CDB) at bottom broadcasting back! -->
  <line x1="496" y1="72" x2="520" y2="72" stroke="var(--svg-amber)" stroke-width="2"/>
  <line x1="496" y1="116" x2="520" y2="116" stroke="var(--svg-amber)" stroke-width="2"/>
  <line x1="496" y1="178" x2="520" y2="178" stroke="var(--svg-amber)" stroke-width="2"/>
  <line x1="520" y1="72" x2="520" y2="268" stroke="var(--svg-amber)" stroke-width="2.6"/>
  <line x1="520" y1="112" x2="534" y2="112" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arr6a)"/>
  <!-- Horizontal CDB bus -->
  <line x1="520" y1="268" x2="96" y2="268" stroke="var(--svg-amber)" stroke-width="3"/>
  <line x1="303" y1="268" x2="303" y2="210" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arr6a)"/>
  <line x1="96" y1="268" x2="96" y2="220" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arr6a)"/>
  <rect x="200" y="254" width="248" height="26" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="324" y="271" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">CDB 公共数据总线：广播 (ROB#, Value)</text>

  <!-- Commit return arrow to ARF -->
  <polyline points="635,208 635,296 58,296 58,220" fill="none" stroke="var(--svg-rose)" stroke-width="1.7" stroke-dasharray="5,3" marker-end="url(#arr6)"/>
  <text x="380" y="292" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-rose)">In-Order Commit（顺序提交）：更新真实架构状态 ARF，释放物理寄存器</text>
</svg>
```

盯着图 6-1 走完一个完整的生命周期（**三字真言：顺序派发、乱序执行、顺序提交**）：

1. **派发（Issue / Dispatch）**：指令从前端**按程序顺序**进入保留站（RS）和 ROB 队尾（分配唯一标签如 `#3`）。源操作数如果已经就绪，直接拷走值存入 `Vj/Vk`；如果还没算完，就记下将来会产生它的生产商标签 `Qj/Qk`（如 `#1`），**无需停顿等待**。
2. **乱序执行与唤醒（Wakeup & Execute）**：每个保留站时刻“嗅探（Snooping）”**公共数据总线（CDB）**。只要某条指令算完在 CDB 上高喊 `(#1, value=9)`，所有 `Qj == #1` 或 `Qk == #1` 的保留站同时捕获数值并清空等待标签。一旦一条指令的 `Qj, Qk` 全空且执行单元空闲，它立刻**越过前面卡住的老指令**飞进 ALU 执行。
3. **顺序提交与精确异常（In-Order Commit）**：先算完的 `#3` 只是把结果写进 ROB 自己那一格并标记 `Done`，**绝不提前修改真实架构寄存器 ARF 或内存**。只有当 `#3` 熬成 ROB **队头**时，才会正式提交。试想如果 `#2` 执行时发生除零异常或分支预测失败：硬件只需**把 ROB 队头之前已提交的保留，把 `#2` 及后面的 `#3, #4...` 一键清空，恢复 RAT 快照**——对外展现的机器状态就像严格逐条顺序执行并刚好停在 `#2` 门口一样（**精确异常 Precise Exception**）。

### Tomasulo + ROB 逐周期手工追踪示例

以一个经典四指令片段（假设单发射派发，每拍最多提交 1 条；`LD` 执行 2 拍、`MUL` 执行 4 拍、`SUB` 执行 1 拍、`ADD` 执行 1 拍；初始 `x2=10, x3=4, x6=8, x7=5, Mem[10]=9`）：

```asm
I1: lw  x1, 0(x2)     ; ROB#1, 耗时 2 拍产出 x1 = 9
I2: mul x4, x1, x3    ; ROB#2, 真依赖 I1 (x1), 耗时 4 拍
I3: sub x1, x6, x7    ; ROB#3, 对 I1 WAW、对 I2 WAR! 耗时 1 拍产出 x1 = 3
I4: add x5, x1, x6    ; ROB#4, 真依赖 I3 (x1), 耗时 1 拍产出 x5 = 11
```

| 周期 | 关键动作（派发 / 执行 / CDB 广播 / ROB 提交） | `RAT[x1]` | `ROB` 状态快照（`#1,#2,#3,#4`） |
| :---: | --- | :---: | --- |
| **C1** | 派发 `I1` → `#1`（立即进 LSU）；派发无 | `#1` | `#1:Exec(1/2)` |
| **C2** | 派发 `I2` → `#2`（`Qj=#1, Vk=4` 等待）；`I1` 访存第 2 拍 | `#1` | `#1:Exec(2/2)` `#2:Wait(#1)` |
| **C3** | **CDB 广播 `(#1, 9)`**，唤醒 `#2`！同时派发 `I3` → `#3`（`Vj=8,Vk=5` 就绪，覆盖 `RAT[x1]`！） | **`#3`** | `#1:Done(9)` `#2:Ready` `#3:Ready` |
| **C4** | **`#1` 提交写入 `ARF[x1]=9`!** `#2` 开始乘法(1/4)；**`#3` 乱序超车执行得出 `3`!** 派发 `I4` → `#4`（`Qj=#3`） | `#3` | `#2:Exec(1/4)` `#3:Done(3)` `#4:Wait(#3)` |
| **C5** | CDB 广播 `(#3, 3)` 唤醒 `#4`！**但 `#3` 不能提交（`#2` 还在算！）** | `#3` | `#2:Exec(2/4)` `#3:Done(3)` `#4:Ready` |
| **C6** | `#4` 执行得出 `11` 写入 ROB；`#2` 继续乘法(3/4) | `#3` | `#2:Exec(3/4)` `#3:Done(3)` `#4:Done(11)` |
| **C7** | `#2` 完成乘法得出 `36` 广播 CDB | `#3` | `#2:Done(36)` `#3:Done(3)` `#4:Done(11)` |
| **C8~C10** | 按严格程序顺序依次提交 `#2 (x4=36)` → `#3 (x1=3)` → `#4 (x5=11)` | 提交清空 | 全部退役，架构状态丝毫不差 |

注意 `C4` 那一瞬间：`#1` 刚写完 `ARF[x1]=9`，`#3` 早已带着新值 `3` 稳坐 ROB 里，而 `#2` 正在算着 `9 * 4 = 36`，`#4` 等着 `3 + 8 = 11`——**没有任何一条指令因为假依赖白等，没有任何一次寄存器覆写错位**。这个表建议自己盖住右半边重推一遍，是检验是否真懂 Tomasulo 的最快方法。

**工程两大流派**：早期 Intel P6 把结果数据直接塞进 ROB 槽位（提交时从 ROB 拷进 ARF）；现代高性能微架构（MIPS R10000、AMD Zen、Apple M 系列、Intel Sandy Bridge 以后）全面转向 **统一物理寄存器堆（Unified PRF）**——ROB 只存轻量的标签指针而非宽 64/256 位的数据，提交时只需改写一张极小的“提交态映射表（ARAT）”并将旧物理寄存器放回空闲链表，省掉提交拷贝功耗与额外布线。实现细节不同，但“顺序提交、按标签唤醒、按程序顺序回收资源”的骨架一致。

<details>
<summary>数学推导（可选看）：Tomasulo 的唤醒条件与 ROB 提交约束</summary>

把保留站第 $i$ 项的源操作数状态记为 $(Q_j, V_j)$ 与 $(Q_k, V_k)$：$Q$ 为“等待哪个生产者标签”，$V$ 为“已就绪的值”。一条指令进入 RS 时：

- 若源寄存器对应的 RAT 项指向“已提交的值”，把值写入 $V_j$ 或 $V_k$，令 $Q_j=\varnothing$ 或 $Q_k=\varnothing$；
- 若指向一个尚未提交的 ROB 项 $t$，则令 $Q_j=t$（或 $Q_k=t$），等待 CDB 广播。

执行条件可以写成：

$$
\mathrm{Ready}(i) = (Q_j(i) = \varnothing) \land (Q_k(i) = \varnothing) \land \mathrm{UnitFree}(i)
$$

CDB 每一拍广播 $(t, v)$ 时，对所有保留站 $i$ 与源槽 $s\in\{j,k\}$ 做匹配：

$$
(Q_s(i) = t) \implies (V_s(i) \leftarrow v,\; Q_s(i) \leftarrow \varnothing)
$$

ROB 的提交条件是“该 ROB 项位于队头且状态为 Done”：

$$
\mathrm{Commit}(h) = \mathrm{Head}(\mathrm{ROB}) = h \land \mathrm{Done}(h) \land \neg \mathrm{Exception}(h)
$$

若队头发生异常，则提交停止、清空该表项及更年轻的 ROB 项，并按快照恢复 RAT；这解释了为什么“先算完”不能直接改 ARF——架构状态必须按程序顺序一次只推进一条。若 ROB 满或保留站满，派发会停顿，这就是宽发射后端常见的“后端压力”来源。

</details>

**程序员视角再补一刀**：乱序执行和写缓冲是硬件行为，但它会穿透到语言层。C/C++ 的普通变量读写允许编译器重排，也允许 CPU 重排；`volatile` 只保证“每次真的访问内存、不被优化掉”，**不保证原子性，也不提供线程间同步**。跨线程共享数据要用原子操作、锁或内存屏障（如 C++ 的 `std::atomic`、`std::mutex`，Java 的 `volatile` 则是 JMM 定义的同步语义，和 C 的 `volatile` 不是一回事）。遇到 MMIO 寄存器（第 8 章）时，`volatile` 加内存屏障才是正确的组合。

> [!CAUTION]
> 乱序推测执行带来了一个震惊世界的副产品：**Spectre（幽灵）与 Meltdown（熔断）侧信道漏洞**。虽然 ROB 丢弃错误分支时把架构寄存器擦得一干二净，但推测执行期间顺手搬进 **L1/L2 Cache** 的微架构痕迹并没有被抹掉，攻击者靠测缓存命中时间差就能偷出内核机密。后续的缓解措施（如内核页表隔离、retpoline、IBRS、浏览器站点隔离等）本质上是在“保留推测执行的性能”和“切断侧信道”之间做取舍；不要在生产环境里随意关闭厂商的安全缓解，除非你明确知道风险。

## 功耗墙、Dennard 缩放终结与暗硅危机

为什么 2004 年 CPU 主频轻松飙到 3.8 GHz，而二十年后的今天桌面处理器日常全核频率依然徘徊在 4~5.5 GHz？答案写在 CMOS 门电路的**动态功耗公式**里：

$$
P_{\mathrm{dyn}} = \alpha \cdot C \cdot V^2 \cdot f
$$

其中 `α` 是翻转活跃因子，`C` 是芯片负载电容，`V` 是供电电压，`f` 是时钟频率。注意电压是平方项：**降压比降频的收益大得多**，这也是为什么“降压降频”在能效上常常比“同压超频”划算。

- **黄金时代（Dennard 缩放定律，1974–2005）**：晶体管尺寸每代缩小 `k` 倍（如 0.7×），电容 `C` 降为 `C/k`、电压 `V` 同步降为 `V/k`、频率升为 `kf`，功率密度奇迹般保持恒定。
- **撞上物理极限（2005 年后）**：一旦电压压到 0.7~1.0 V 附近，晶体管阈值电压无法再降，否则漏电电流（静态功耗 `P_static = I_leak × V`）呈指数级飙升。**电压再也降不动了**，而频率继续拉高会让动态功耗线性上升、漏电也更严重。

几个常被引用的账面（按 `α = 0.5`、`C = 1 nF`、相对各自基线）：

| 场景 | 基线 | 新设置 | 功耗比 |
| --- | --- | --- | :---: |
| 同压翻频 | 1.0 V, 2.0 GHz | 1.0 V, 4.0 GHz | 2.00× |
| 加压超频 | 1.0 V, 2.0 GHz | 1.3 V, 4.0 GHz | 3.38× |
| 降压降频 | 1.2 V, 5.0 GHz | 0.9 V, 3.5 GHz | 0.394× |

这就是**功耗墙（Power Wall）**与**暗硅（Dark Silicon）危机**：今天一颗芯片上能塞进几百亿颗晶体管，但受制于散热包络（TDP），**任意时刻最多只能点亮其中一部分硅片**，其余区域必须轮流断电休眠。于是架构师彻底放弃“拼命拉高单核频率”，全面转向**多核 + SIMD 宽向量 + 专用 AI/视频加速器**——用极低的单核频率与电压换取极高的能效比（Performance/Watt）。

这对程序员的实际影响：云上选型时，同代不同型号的 CPU 可能有不同频率、缓存、AVX 支持与功耗策略；移动端持续负载会热降频，短时基准测试的分数不能代表长时间性能；多核扩展受 Amdahl 定律和内存带宽约束，“买更多核”并不会让所有程序线性变快。

<details>
<summary>数学推导（可选看）：Dennard 缩放的指数账本与功耗数字验算</summary>

设工艺代际缩小因子为 $k>1$：器件尺寸与电容按 $1/k$ 缩小，即 $C' = C/k$；同时电压按 $1/k$ 降低，$V' = V/k$；频率提高 $k$ 倍，$f' = kf$。代入动态功耗：

$$
P' = \alpha C' V'^2 f' = \alpha \frac{C}{k}\left(\frac{V}{k}\right)^2 kf = \frac{\alpha C V^2 f}{k^2} = \frac{P}{k^2}
$$

单位面积上的晶体管数量增加 $k^2$ 倍，因此功率密度 $P'/A' = (P/k^2)/(A/k^2) = P/A$ 保持恒定。这就是 Dennard 缩放能长期维持“更快但不更热”的数学原因。

但电压不能无限下降。阈值电压附近，亚阈值漏电随电压降低而恶化，静态功耗 $P_{\mathrm{static}} = I_{\mathrm{leak}}V$ 占比上升；一旦 $V$ 停在 0.7~1.0 V 附近，继续提高 $f$ 就只剩线性增长的动态功耗和更严重的漏电，功率密度开始失控。

**数字验算**：取 $\alpha = 0.5$、$C = 1\,\text{nF}$、$V = 1.0\,\text{V}$、$f = 2.0\,\text{GHz}$，则 $P = 0.5\times10^{-9}\times1.0^2\times2.0\times10^9 = 1.0\,\text{W}$。

- 同压提到 4.0 GHz：$P = 0.5\times10^{-9}\times1^2\times4\times10^9 = 2.0\,\text{W}$（翻倍）。
- 为了高频加压到 1.3 V、4.0 GHz：$P = 0.5\times10^{-9}\times1.3^2\times4\times10^9 = 3.38\,\text{W}$。
- 从 1.2 V / 5.0 GHz 降到 0.9 V / 3.5 GHz：功耗比为
$$
\frac{P_2}{P_1}=\frac{0.9^2\times3.5}{1.2^2\times5.0}=\frac{2.835}{7.2}\approx0.394
$$
即降到原来的 39.4%，而频率只降到 70%——这就是“降压降频换能效”的定量依据，也是移动端/服务器做 DVFS 调度的基础。

注意：上式只算动态功耗，真实芯片还要叠加漏电、时钟树、I/O 与电压调节器损耗；`α` 也随负载变化。所以它适合做量级判断和方案对比，不适合当作精确功耗预测。

</details>

## SIMD 向量化与无分支优化

**SIMD（Single Instruction, Multiple Data，单指令多数据）**是挖掘**数据级并行（DLP）**的利器：取指/译码/发射只需花 **1 次**控制开销（省电），却能同时驱动 8 条甚至 16 条浮点通道并行运算。

```svg
<!-- caption: 图 6-2：SISD 标量循环（一次 1 对）与 AVX2 256-bit SIMD 向量加法（一次 8 对 float）对比 -->
<svg viewBox="0 0 760 225" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="225" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>

  <!-- Left: SISD -->
  <rect x="24" y="20" width="218" height="185" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="133" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">SISD 标量执行 (需 8 次循环)</text>
  <rect x="64" y="64" width="54" height="30" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="91" y="83" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">a[i]</text>
  <text x="133" y="84" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">+</text>
  <rect x="148" y="64" width="54" height="30" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="175" y="83" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">b[i]</text>
  <line x1="133" y1="98" x2="133" y2="128" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <polygon points="128,124 133,134 138,124" fill="var(--svg-ink)"/>
  <rect x="96" y="136" width="74" height="32" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="133" y="156" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">c[i]</text>
  <text x="133" y="188" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">取指/译码/分支开销重复 8 次</text>

  <!-- Right: AVX2 256-bit SIMD -->
  <rect x="266" y="20" width="470" height="185" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="501" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-accent)">AVX2 256-bit SIMD (_mm256_add_ps)：1 条指令并行 8 个 float</text>

  <!-- ymm0 lanes -->
  <g font-family="var(--font-mono)" font-size="10" text-anchor="middle">
    <text x="292" y="74" font-size="10.5" font-weight="700" fill="var(--svg-accent)">ymm0</text>
    <rect x="318" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="342" y="74" fill="var(--svg-accent)">a[7]</text>
    <rect x="369" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="393" y="74" fill="var(--svg-accent)">a[6]</text>
    <rect x="420" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="444" y="74" fill="var(--svg-accent)">a[5]</text>
    <rect x="471" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="495" y="74" fill="var(--svg-accent)">a[4]</text>
    <rect x="522" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="546" y="74" fill="var(--svg-accent)">a[3]</text>
    <rect x="573" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="597" y="74" fill="var(--svg-accent)">a[2]</text>
    <rect x="624" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="648" y="74" fill="var(--svg-accent)">a[1]</text>
    <rect x="675" y="56" width="49" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="699" y="74" fill="var(--svg-accent)">a[0]</text>

    <!-- + symbols -->
    <g font-size="13" font-weight="700" fill="var(--svg-amber)">
      <text x="342" y="100">+</text><text x="393" y="100">+</text><text x="444" y="100">+</text><text x="495" y="100">+</text>
      <text x="546" y="100">+</text><text x="597" y="100">+</text><text x="648" y="100">+</text><text x="699" y="100">+</text>
    </g>

    <!-- ymm1 lanes -->
    <text x="292" y="123" font-size="10.5" font-weight="700" fill="var(--svg-teal)">ymm1</text>
    <rect x="318" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="342" y="123" fill="var(--svg-teal)">b[7]</text>
    <rect x="369" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="393" y="123" fill="var(--svg-teal)">b[6]</text>
    <rect x="420" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="444" y="123" fill="var(--svg-teal)">b[5]</text>
    <rect x="471" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="495" y="123" fill="var(--svg-teal)">b[4]</text>
    <rect x="522" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="546" y="123" fill="var(--svg-teal)">b[3]</text>
    <rect x="573" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="597" y="123" fill="var(--svg-teal)">b[2]</text>
    <rect x="624" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="648" y="123" fill="var(--svg-teal)">b[1]</text>
    <rect x="675" y="105" width="49" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="699" y="123" fill="var(--svg-teal)">b[0]</text>

    <!-- Arrows down -->
    <g stroke="var(--svg-green)" stroke-width="1.5">
      <line x1="342" y1="133" x2="342" y2="152"/><line x1="393" y1="133" x2="393" y2="152"/>
      <line x1="444" y1="133" x2="444" y2="152"/><line x1="495" y1="133" x2="495" y2="152"/>
      <line x1="546" y1="133" x2="546" y2="152"/><line x1="597" y1="133" x2="597" y2="152"/>
      <line x1="648" y1="133" x2="648" y2="152"/><line x1="699" y1="133" x2="699" y2="152"/>
    </g>

    <!-- ymm2 lanes -->
    <text x="292" y="171" font-size="10.5" font-weight="700" fill="var(--svg-green)">ymm2</text>
    <rect x="318" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="342" y="171" fill="var(--svg-green)">c[7]</text>
    <rect x="369" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="393" y="171" fill="var(--svg-green)">c[6]</text>
    <rect x="420" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="444" y="171" fill="var(--svg-green)">c[5]</text>
    <rect x="471" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="495" y="171" fill="var(--svg-green)">c[4]</text>
    <rect x="522" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="546" y="171" fill="var(--svg-green)">c[3]</text>
    <rect x="573" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="597" y="171" fill="var(--svg-green)">c[2]</text>
    <rect x="624" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="648" y="171" fill="var(--svg-green)">c[1]</text>
    <rect x="675" y="153" width="49" height="28" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="699" y="171" fill="var(--svg-green)">c[0]</text>
  </g>
  <text x="521" y="196" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">仅 1 条 vaddps 指令完成 256 位 (32 字节) 并行运算；SSE 为 128 位 (4 float)，AVX-512 为 512 位 (16 float)</text>
</svg>
```

相比传统定长向量（SSE 128b / AVX2 256b 每次升级 ISA 都要加一批新指令），新一代 **RISC-V Vector (RVV)** 与 ARM SVE 采用**向量长度无关（VLA）**设计，同一份（按向量长度无关方式编写的）二进制无需针对每种宽度重编译即可适配不同硬件，由硬件向量长度和指令里的长度控制完成分段处理。x86 这边，SSE2 是 x86-64 的基线，AVX2 在近十年的桌面/服务器上很常见，AVX-512 则要看具体型号与厂商策略（不是所有 CPU 都有，部分场景还有降频争议）。**写可移植代码时，先查目标机器的指令集，再决定用哪一级向量。**

另外，在乱序 CPU 上遇到**不可预测的随机数据分支**（如 `if (arr[i] >= 128) sum += arr[i];`），每次猜错都要冲刷十几拍。把它改写成**无分支位掩码或 `CMOV` 条件传送**（例如 `int mask = -(arr[i] >= 128); sum += arr[i] & mask;`），既能消除 100% 冲刷代价，还更容易被编译器自动向量化。但“无分支”不是教条：如果分支 99% 可预测，或者两边计算都很重，无分支把两边都做一遍反而更慢。先看 `perf stat` 的误预测率，再对热点做 A/B。

判断一段代码是“算力不够”还是“喂数据不够”，最实用的是 Roofline 模型：

$$
\mathrm{Perf} \le \min\left(\mathrm{Peak}_{\mathrm{compute}},\; \mathrm{BW}\times I\right)
$$

其中 `I` 是计算强度（每字节内存流量换多少浮点运算，单位 FLOP/Byte）。对 `c[i] = a[i] + b[i]`，每个元素读 2 个 float、写 1 个 float，共 12 字节，只做 1 次加法，计算强度约 0.083 FLOP/Byte；而现代 CPU 的峰值算力远高于“带宽 × 0.083”，所以**大数组的向量加法几乎注定是内存带宽受限**，不是 ALU 受限。这也解释了本章示例里 AVX2 只快了不到 2 倍的现象。

<details>
<summary>数学推导（可选看）：AVX2 的 8 倍算力为何只换来不到 2 倍墙钟——Roofline 与字节流量账</summary>

**先把问题摆清楚**。示例程序里 $N = 16\times1024\times1024+5\approx 16.78\times10^6$ 个 `float`。三个数组 `a, b, c` 各占约 64 MiB，合计约 192 MiB（按十进制约 201 MB）。每个元素执行 1 次浮点加法，读写合计 12 字节；因此计算强度约为

$$
I = \frac{1\ \text{FLOP}}{12\ \text{Byte}} \approx 0.083\ \text{FLOP/Byte}
$$

**Roofline 判据**：若机器峰值算力为 $P_{\mathrm{peak}}$、可持续内存带宽为 $B$，则可达性能上界为

$$
\mathrm{Perf} \le \min\left(P_{\mathrm{peak}},\; B \times I\right)
$$

由于 $I$ 很小，$B\times I$ 通常远小于 $P_{\mathrm{peak}}$：即使把 8 个 float 的加法合成 1 条 `vaddps`，每个元素仍要搬 12 字节，瓶颈在数据搬运，不在指令条数。

**用示例输出验算**：AVX2 版耗时 19.65 ms，按 201 MB 有效流量折算，等效带宽约

$$
\frac{201\times10^6\ \text{B}}{0.01965\ \text{s}} \approx 10.2\ \text{GB/s}
$$

标量版 34.18 ms 对应约 5.9 GB/s。注意这不是说“10.2 GB/s 就是内存极限”——不同 CPU、通道数、频率、是否写分配都会改变该值；它只说明：**当计算被降到每元素几次操作后，继续加宽向量不会让时间按 8 倍下降**。标量版既受指令/循环开销限制，也受冒泡与加载延迟影响；AVX2 版则更接近访存路径的可持续吞吐。

**一个可自行验证的实验**：保持代码不变，把 $N$ 从 16M 逐步降到 1M、256K（三个数组合计从 192 MiB 降到 12 MiB、3 MiB，能放进 L3/L2），再测一次。如果小数组下 AVX2 的加速比明显接近 8 倍，而大数组只有不到 2 倍，就说明大数组卡在内存；如果小数组仍然只有 2 倍，检查标量基线是否已经被编译器自动向量化、数组是否对齐、尾循环是否占比过高，以及重 AVX 负载是否触发了降频。**只用大数组测一次就下结论，是最常见的误判。**

</details>

## 完整可运行 C 代码：AVX2 向量加法与无分支性能对比

下面这份 C 程序展示了生产级 AVX2 向量加法（含未对齐安全加载与尾部标量收尾），以及分支与无分支求和对比（在不支持 AVX2 的平台编译时自动回退至标量实现）。程序同时用同一份随机数据验证两种求和结果一致：

```c
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <time.h>

#if defined(__AVX2__)
#include <immintrin.h>
#endif

static double now_ms(void) {
    struct timespec ts;
    timespec_get(&ts, TIME_UTC);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

static void vec_add_scalar(const float *a, const float *b, float *c, size_t n) {
    for (size_t i = 0; i < n; i++) c[i] = a[i] + b[i];
}

static void vec_add_avx2(const float *a, const float *b, float *c, size_t n) {
    size_t i = 0;
#if defined(__AVX2__)
    /* 主循环：每次处理 8 个 float（256 位）；loadu/storeu 不强制 32B 对齐 */
    for (; i + 8 <= n; i += 8) {
        __m256 va = _mm256_loadu_ps(a + i);
        __m256 vb = _mm256_loadu_ps(b + i);
        __m256 vc = _mm256_add_ps(va, vb);
        _mm256_storeu_ps(c + i, vc);
    }
#endif
    /* 尾部标量处理：应对 n 不是 8 的整数倍 */
    for (; i < n; i++) c[i] = a[i] + b[i];
}

static long long sum_branchy(const uint8_t *data, size_t n) {
    long long s = 0;
    for (size_t i = 0; i < n; i++) {
        if (data[i] >= 128) s += data[i];
    }
    return s;
}

static long long sum_branchless(const uint8_t *data, size_t n) {
    long long s = 0;
    for (size_t i = 0; i < n; i++) {
        /* 无分支掩码：条件为真 mask=-1 (0xFFFFFFFF)，否则 mask=0 */
        int mask = -(data[i] >= 128);
        s += (data[i] & mask);
    }
    return s;
}

int main(void) {
    const size_t N = 16 * 1024 * 1024 + 5; /* 故意 +5 测试尾部处理 */
    float *a = (float *)malloc(N * sizeof(float));
    float *b = (float *)malloc(N * sizeof(float));
    float *c = (float *)malloc(N * sizeof(float));
    uint8_t *d = (uint8_t *)malloc(N);
    uint32_t rng = 0x12345678u;
    for (size_t i = 0; i < N; i++) {
        a[i] = (float)(i % 100);
        b[i] = 0.5f;
        rng = rng * 1664525u + 1013904223u;
        d[i] = (uint8_t)(rng >> 24); /* 均匀随机，分支预测器约 50% 猜错 */
    }

    double t0 = now_ms();
    vec_add_scalar(a, b, c, N);
    double t1 = now_ms();
    vec_add_avx2(a, b, c, N);
    double t2 = now_ms();
    printf("Scalar add: %.2f ms | AVX2 add: %.2f ms | tail c[N-1]=%.1f\n",
           t1 - t0, t2 - t1, c[N - 1]);

    double t3 = now_ms();
    long long s1 = sum_branchy(d, N);
    double t4 = now_ms();
    long long s2 = sum_branchless(d, N);
    double t5 = now_ms();
    printf("Branchy:    %.2f ms (sum=%lld)\nBranchless: %.2f ms (sum=%lld)\n",
           t4 - t3, s1, t5 - t4, s2);

    free(a); free(b); free(c); free(d);
    return 0;
}
```

编译运行（x86-64 Linux，GCC/Clang；关闭自动向量化以便观察手写 AVX2 与标量基线的差距）：

```bash
gcc -O2 -std=c11 -mavx2 -fno-tree-vectorize ch06.c -o ch06 && ./ch06
```

示例输出（耗时随 CPU、内存、编译器和数据规模波动，重点是看数量级）：

```text
Scalar add: 34.18 ms | AVX2 add: 19.65 ms | tail c[N-1]=4.5
Branchy:    62.40 ms (sum=2047183412)
Branchless: 11.85 ms (sum=2047183412)
```

解读：

- 第一行里 AVX2 一次处理 8 个 `float`，但墙钟只从约 34 ms 降到约 20 ms（不到 2 倍）。这不是 AVX2 没生效，而是大数组把瓶颈推到了内存带宽（见上面的折叠推导）。
- 第二、三行里分支版约 62 ms、无分支版约 12 ms，且 `sum` 完全相同。随机字节让条件约 50% 概率成立、分支预测器持续猜错；无分支把条件变成掩码计算，消除了冲刷，循环也更容易被向量化。
- 如果你的数据本来就高度可预测（比如 99% 都小于 128），分支版可能反而更快；请用 `perf stat` 和 A/B 测试说话。
- 示例没有对 AVX2 路径做“运行时检测 CPU 是否支持”，所以用 `-mavx2` 编出的二进制只能在支持 AVX2 的机器上运行；发布版应做运行时派发（见工程实践建议）。

## 面试高频与速查

**Q：超标量、超流水线、VLIW、多核，这四个词怎么区分？**
A：超标量是“每周期发射多条指令”（加宽）；超流水线是“把流水线切得更深”（加长、提频）；VLIW 是把多条操作静态打包进一条长指令、由编译器排调度；多核是多个核心做 TLP。它们解决的是不同维度的并行，现代 CPU 往往是“多核 + 宽发射乱序 + SIMD”的组合。

**Q：乱序执行能突破 RAW 真依赖吗？**
A：不能。重命名只能消除 WAR/WAW 这类名字冲突；RAW 是计算拓扑，必须等生产者。乱序能做的是：把不依赖的指令提前、把长延迟操作（load、除法、乘加）藏在别的指令后面，从而减少停顿暴露。

**Q：寄存器重命名用什么结构？为什么它能消除假依赖？**
A：RAT（架构寄存器到物理寄存器的映射）+ PRF（更大的物理寄存器池）+ 空闲列表。每条写目的寄存器的指令分配一个新物理寄存器；后续读同一架构寄存器时读 RAT 中当前映射，于是不同版本互不覆盖。提交时释放旧物理寄存器，并更新提交态映射。

**Q：Tomasulo 的保留站和 CDB 如何配合？**
A：指令顺序派发到保留站，源操作数就绪就直接取值，否则记录生产者标签 `Qj/Qk`；功能单元算完后通过 CDB 广播 `(标签, 值)`，所有等待该标签的保留站同时捕获，就绪后乱序执行。它把“等待”从流水线停顿变成了分布式标签匹配。

**Q：为什么不能只用 Tomasulo 而不要 ROB？**
A：Tomasulo 算完就直接写 ARF/内存，年轻指令可能比老的出错指令先改状态，异常就不精确；分支预测失败也回滚不了。ROB 强制按程序顺序提交，把“执行完”和“生效”分开，才同时得到乱序性能与精确异常。

**Q：什么是精确异常？异常标记为什么要跟着指令走？**
A：异常发生时，架构状态必须等于“严格按序执行到出错指令为止”，更年轻指令不能留下寄存器/内存副作用。做法是给流水线级或 ROB 项挂异常标记，到提交点才响应，并冲刷更年轻的项；否则年轻异常可能先于老异常被处理。

**Q：Spectre/Meltdown 和乱序执行什么关系？**
A：它们利用推测执行留下的微架构副作用（如 Cache 状态），即使架构状态被 ROB 回滚，缓存痕迹仍在，攻击者可借时间差推断数据。缓解手段（页表隔离、retpoline、IBRS、站点隔离等）会带来性能开销，是“性能 vs 安全”的工程取舍。

**Q：功耗墙是怎么回事？对写代码的人有什么影响？**
A：动态功耗约正比于 `α C V² f`；电压降到阈值附近后无法继续下降，漏电又上升，于是频率和单核宽度都不能再随意堆，芯片转向多核、SIMD 和专用加速器（暗硅）。影响：持续负载可能降频、云实例 CPU 型号会改变表现、多线程收益受 Amdahl 定律和带宽约束。

**Q：AVX2 一次算 8 个 float，为什么我的程序只快了 1.3 倍？**
A：先判断是算力还是带宽/其它瓶颈：大数组是否远超 L3、是否有写分配；标量基线是否已被自动向量化；尾循环/对齐/运行时检查是否占比高；是否重 AVX 负载降频；是否被锁、分支、IO 掩盖。用 `perf stat`、缩小数组到缓存内、检查反汇编（`vaddps`、`cmov`）来逐步排除。

**Q：`volatile` 能保证多线程安全吗？**
A：不能。C/C++ 的 `volatile` 只防止编译器把访问优化掉，不保证原子性，也不建立线程间 happens-before；多线程共享要用原子操作、锁或内存屏障（`std::atomic`/mutex）。MMIO 寄存器是另一回事：需要 `volatile` 确保每次访问真的落到设备，再加屏障保证次序。

**一句话记住**：

- 重命名消假依赖，RAW 是物理事实；乱序能藏延迟，不能创造不存在的独立性。
- “顺序派发、乱序执行、顺序提交”：ROB 是精确异常和推测回滚的保险箱。
- 功耗看电压平方，性能看“算力 / 带宽 / 依赖链”三者谁先到顶。
- SIMD 喜欢连续、规则、少分支；先 profile 再手写，优先用成熟库与自动向量化。
- `volatile` 不是同步原语；原子操作、锁与内存屏障才是并发正确性的基础。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 使用 `_mm256_load_ps`（无 `u`）直接触发段错误（SIGSEGV / GP Fault） | 该指令强制要求指针 **32 字节对齐**，普通 `malloc` 只保证 8/16 字节对齐 | 改用 `aligned_alloc(32, ...)` 或在现代 CPU 上直接使用几乎无罚时的 `_mm256_loadu_ps` |
| AVX2 循环越界读写出 Segmentation Fault 或踩坏堆尾 | 数组长度 `n` 不是 8 的整数倍，最后一次仍强行加载 8 个 float | 务必用 `i + 8 <= n` 作循环条件，并补齐标量尾部循环（或使用 RVV/AVX-512 掩码加载） |
| 盲目把所有 `if` 改成无分支代码反而变慢 | 当分支高度可预测（如 99% 为真）时，无分支把两边计算都做一遍，增加了真依赖链长度 | **仅对预测率低（50%~80%）且分支体很小的热点**做无分支化，先用 `perf stat` 看 `branch-misses` |
| 手写 AVX2 计算大数组加法后发现加速比远低于 8× | 受限于 DRAM 内存带宽而非算力（Compute-bound vs Memory-bound） | 用 Roofline 模型判断计算强度（FLOP/Byte）；缩小数组做对照实验，优先做分块（Tiling）提高缓存复用 |
| 以为乱序执行能让单线程把 `a = b+c; d = a*e` 也并行起来 | 乱序只消除 **WAR/WAW 假依赖**，绝不可能突破 **RAW 真依赖链** | 降低延迟依赖链高度（如循环展开 + 多累加器打破单变量 `sum += x` 串行依赖） |
| 用 `-mavx2` 编译的二进制在旧机器/旧云实例上报 `SIGILL` 或非法指令 | 目标 CPU 不支持 AVX2，编译器却按 AVX2 生成了指令 | 发布版用基线指令集编译 + 运行时检测（`__builtin_cpu_supports("avx2")`）分派到带 `target("avx2")` 的函数，或使用多版本库 |
| 用 `volatile` 做多线程标志位，出现丢更新或死循环 | `volatile` 不保证原子性，也不建立跨线程可见性/顺序；编译器与 CPU 仍可重排周围普通访存 | 改为 `std::atomic` / 互斥锁；MMIO 场景才用 `volatile` + 内存屏障，两者不要混用 |
| 用“多线程翻倍”估算性能，结果开 8 核只快 1.5 倍 | Amdahl 定律（串行部分）、内存带宽、锁竞争、伪共享、NUMA 都会限制扩展 | 先测单线程与多线程的 cycles/带宽/锁等待，再决定是拆任务、减少共享、绑定 NUMA 还是换并行粒度和算法 |

### 排错命令与定位步骤

下面命令默认 Linux + GCC/Clang + 支持 AVX2 的 x86-64；Windows/macOS 的对应工具类似（例如 `sysctl -a | grep machdep.cpu` 或任务管理器看频率）。

```bash
# 1) 确认目标机是否支持 AVX2/AVX-512/FMA（没有 avx2 就别用 -mavx2 编发布版）
lscpu | grep -E 'Model name|MHz|Flags' | head -5
grep -m1 -o -E 'sse4_2|avx2|avx512f|fma' /proc/cpuinfo

# 2) 编译并让编译器报告“哪些循环向量化了、哪些没”
gcc -O3 -march=native -fopt-info-vec-optimized -fopt-info-vec-missed ch06.c -o ch06 2>&1 | head -40

# 3) 跑示例并看分支/指令/周期（需 perf 权限；数值随机器波动）
perf stat -e cycles,instructions,branches,branch-misses ./ch06

# 4) 看热点和关键指令：是否出现 vaddps、cmov，还是大量 jcc
objdump -d ./ch06 | grep -n -E 'vaddps|vaddss|cmov|j[a-z]+' | head -40
```

定位顺序：

1. **先确认指令集与运行环境**：在目标机器上 `grep avx2 /proc/cpuinfo`，确认没有被虚拟机/容器隐藏；确认编译选项确实带 `-mavx2` 且宏 `__AVX2__` 生效（可在程序里 `#ifdef __AVX2__` 打印一行）。
2. **判断瓶颈类型**：`perf stat` 看 IPC（`instructions / cycles`）与缓存缺失；如果 IPC 不低但墙钟仍长，或缩小数组后加速比立刻上去，优先怀疑内存带宽。可用 STREAM 类 microbenchmark 或 `perf` 平台相关的内存事件进一步确认（事件名因架构而异）。
3. **判断代码生成**：`objdump` 或 `perf annotate` 看热点循环里有没有 `vaddps`、`cmov`、`setcc`；若标量基线也被自动向量化，记得用 `-fno-tree-vectorize` 做公平对比，或对比 `-O2`/`-O3` 的差异。
4. **判断测量是否可信**：运行多次取中位数，预热缓存/线程，避免把首次分配、页错误、CPU 降频算进结果；用相同输入和相同编译选项做 A/B。
5. **判断并发是否正确**：若优化后偶发错误结果，优先检查 `volatile`/原子、别名（`restrict` 是否误用）、数据竞争和越界；SIMD 写路径要特别检查尾部与对齐。

### 工程实践建议

- **优先用库和自动向量化**：矩阵乘、图像缩放、音视频编解码、数值计算先用 Eigen/oneDNN/FFmpeg/NumPy 等成熟实现；手写 intrinsics 只留给 profile 证明的热点，并保留标量回退路径。
- **可移植的 SIMD 分派**：发布二进制用基线指令集，运行时用 `__builtin_cpu_supports("avx2")` 检测，再调用 `__attribute__((target("avx2")))` 的函数；不要默认 `-march=native` 的二进制能跨机器跑。
- **数据布局优先于指令选择**：把 AoS 改成 SoA、把连续访问做成主循环、减少随机跳转和指针别名，往往比换一条指令收益更大；分块（tiling）可以同时改善缓存和向量化。
- **分开测“缓存内”和“内存外”**：同一段向量代码，小数组测算力、大数组测带宽，两个加速比要分开报告；不要用大数组的 1.5× 断言“AVX2 没优化”。
- **慎用 `-ffast-math`**：它可能改变 NaN/Inf、舍入和结合律语义，数值结果需要严格复现时不要随手打开。
- **并发与安全**：共享状态用原子/锁/内存屏障，别用 `volatile`；安全缓解不要为了跑分随意关闭，先确认业务风险。

## 实战小任务：20 分钟写一个寄存器重命名与依赖图生成器

**目标**：用 50 行左右的 Python 实现“RAT + 物理寄存器分配 + RAW 依赖图 + 最早发射拍”，把练习 2 的 4 条指令重命名，看清哪些依赖是真依赖、哪些被重命名消掉了。

**步骤**：

1. 新建 `rename_check.py`，粘贴下面代码。它假设每条指令都是 R 型（读两个源、写一个目的），`r0..r3` 当普通架构寄存器；真实 RISC-V 的 `x0` 需要额外屏蔽写回，本章末尾会提到。
2. 运行并对照预期输出：4 条指令共分配 `P4..P7`；RAW 边只有 `1→2`、`2→4`、`3→4`；`1` 和 `3` 可以在同一拍发射。
3. 把第 3 条改成 `("add","r1","r0","r3")` 之外的写法（比如让四条都写 `r1`），确认 WAR/WAW 仍为 0，但 RAW 边会随真实数据流变化；再给一条读 `r0` 的指令，体会 `r0` 只是普通寄存器。
4. 把“所有指令 1 拍、执行单元充足”的假设改成“乘法 4 拍、除法 20 拍”，观察最早发射拍如何变化（这就是第 5 章依赖链和后端延迟的来源）。

```python
#!/usr/bin/env python3
"""rename_check.py - 教学版寄存器重命名 + RAW 依赖图 + 最早发射拍"""
PROG = [
    ("add", "r1", "r2", "r3"),
    ("sub", "r2", "r1", "r0"),
    ("add", "r1", "r0", "r3"),
    ("mul", "r3", "r1", "r2"),
]
LATENCY = {"add": 1, "sub": 1, "mul": 1}   # 改成 4/20 可观察延迟对调度的影响

rat = {f"r{i}": f"P{i}" for i in range(4)}  # 架构寄存器 -> 物理寄存器
next_p = 4
writer = {}       # 物理寄存器 -> 生产者指令号
renamed = []
edges = []

for i, (op, rd, rs1, rs2) in enumerate(PROG, 1):
    src1, src2 = rat[rs1], rat[rs2]
    for src in (src1, src2):                 # 只有 RAW 真依赖会留下
        if src in writer:
            edges.append((writer[src], i, src))
    p_dst = f"P{next_p}"; next_p += 1
    old = rat[rd]
    rat[rd] = p_dst
    writer[p_dst] = i
    renamed.append((i, op, rd, src1, src2, p_dst, old))

print("== 重命名结果 ==")
for i, op, rd, s1, s2, pd, old in renamed:
    print(f"{i}: {op:<3} {rd}, {s1}, {s2} -> {op:<3} {pd}, {s1}, {s2}   (RAT[{rd}]: {old} -> {pd})")

print("\n== 剩余 RAW 依赖（真依赖，必须保留） ==")
for p, c, reg in edges:
    print(f"  {p} -> {c}  via {reg}")

print("\n== 假依赖 ==")
print("  WAR/WAW: 0（每次写目的寄存器都换了新物理寄存器）")

# 假设执行单元充足，按依赖关系求最早发射拍
cycle = {}
for i, op, *_ in renamed:
    deps = [p for p, c, _ in edges if c == i]
    cycle[i] = 1 if not deps else max(cycle[p] + LATENCY[PROG[p - 1][0]] for p in deps)

groups = {}
for i, c in cycle.items():
    groups.setdefault(c, []).append(i)
print("\n== 最早发射拍（执行单元充足） ==")
for c in sorted(groups):
    print(f"  C{c}: 指令 {groups[c]}")

print("\n依赖链长度 =", max(cycle.values()), "拍")
```

**预期输出**：

```text
== 重命名结果 ==
1: add r1, P2, P3 -> add P4, P2, P3   (RAT[r1]: P1 -> P4)
2: sub r2, P4, P0 -> sub P5, P4, P0   (RAT[r2]: P2 -> P5)
3: add r1, P0, P3 -> add P6, P0, P3   (RAT[r1]: P4 -> P6)
4: mul r3, P6, P5 -> mul P7, P6, P5   (RAT[r3]: P3 -> P7)

== 剩余 RAW 依赖（真依赖，必须保留） ==
  1 -> 2  via P4
  3 -> 4  via P6
  2 -> 4  via P5

== 假依赖 ==
  WAR/WAW: 0（每次写目的寄存器都换了新物理寄存器）

== 最早发射拍（执行单元充足） ==
  C1: 指令 [1, 3]
  C2: 指令 [2]
  C3: 指令 [4]

依赖链长度 = 3 拍
```

**验收标准**：

- 4 条指令分别得到 `P4`、`P5`、`P6`、`P7`，源操作数使用重命名后的物理寄存器；`RAT[r1]` 经历了 `P1 → P4 → P6`。
- 只剩 3 条 RAW 边，`1` 与 `3` 无直接依赖，能在同一拍发射；能解释 `2→4` 与 `3→4` 为什么必须等。
- 把 `mul` 改成 4 拍延迟后，`4` 的最早发射拍变为 C6（`2` 在 C2 发射、4 拍后 C6 就绪；`3` 在 C1 发射、1 拍后 C2 就绪；取较晚者）。如果输出不是这样，检查 `LATENCY` 是否用在了生产者的输出上。

**可选扩展**：让脚本支持 `lw`（读 1 个源、写 1 个目的、延迟 2）和 `sw`（读 2 个源、不写回），并处理 RISC-V 的 `x0` 恒零；再对照本章 Tomasulo 表，尝试在不改顺序的前提下，为“含一条长延迟 `div`”的序列手算乱序执行时间，看看能省多少拍。

## 本章小结

- 单发射的 IPC 上限是 1；超标量把发射宽度加宽，乱序执行把独立指令从长延迟操作后面“捞”出来执行，二者共同挖掘 ILP。
- 寄存器重命名用 RAT + 物理寄存器池消除 WAR/WAW 假依赖；RAW 真依赖必须保留，只能靠提前计算、减少依赖链或乱序隐藏来降低暴露。
- Tomasulo 的顺序派发、标签等待、CDB 广播、乱序执行，加上 ROB 的顺序提交，既提高了 ILP，又保证精确异常和分支预测失败回滚；代价是面积、功耗、验证复杂度和 Spectre 类侧信道风险。
- 功耗公式里电压是平方项，Dennard 缩放结束后电压降不动、漏电上升，带来功耗墙和暗硅；产业转向多核、SIMD 与专用加速器，程序员要关注持续负载下的频率、带宽与能效。
- SIMD 是 DLP 的直接体现，连续规则的数据才能吃满；大数组常常瓶颈在内存带宽。先判断算力/带宽/依赖链，再决定自动向量化、手写 intrinsics 还是换库。
- 并发正确性要靠原子操作、锁、内存屏障和语言内存模型；`volatile` 既不是原子也不是同步。性能优化同理：先测量，再改，再验证。

## 动手练习与思考题

**练习 1（动态功耗与能效比计算）**：某处理器在 `V1 = 1.2 V`、`f1 = 4.0 GHz` 下单核动态功耗为 `16 W`。现改为**双核并行**设计：将频率降至 `f2 = 2.5 GHz`、电压降至 `V2 = 0.8 V`（每核负载电容 `C` 与活跃因子 `α` 不变）。若双核理想并行吞吐提升为单核的 `2 × 2.5 / 4.0 = 1.25` 倍，求双核总动态功耗以及相比单核的能耗变化。

<details>
<summary>参考答案与解题思路</summary>

单核新设置与原设置的功耗比只由电压平方和频率比决定：

$$
\frac{P_{\mathrm{new,1}}}{P_1} = \left(\frac{0.8}{1.2}\right)^2 \times \frac{2.5}{4.0} = \frac{4}{9}\times\frac{5}{8} \approx 0.2778
$$

所以每核约 `16 × 0.2778 ≈ 4.44 W`，双核合计 **8.89 W**，比原来的 16 W 低约 44.4%。

**能耗与能效**：若完成同样的工作量，新设计吞吐为 1.25 倍，耗时变为原来的 `1/1.25 = 0.8`；能耗 = 功率 × 时间，因此新设计完成同一任务的能耗约为 `8.89 × 0.8 ≈ 7.11`（相对原 16 的单位），约为原来的 **44.4%**。能效比（性能/功率）为 `1.25 / 0.5556 ≈ 2.25×`。

这解释了 Dennard 缩放结束后厂商为什么转向多核：**在功耗预算内用“多核 + 降压降频”换吞吐和能效**。但注意这是理想并行模型，真实应用受 Amdahl 定律、内存带宽、锁竞争限制，未必能拿到 1.25 倍。

</details>

**练习 2（手工追踪寄存器重命名）**：假设只有 4 个架构寄存器 `r0..r3`（初始映射到 `P0..P3`）和空闲物理寄存器池 `P4, P5, P6, P7...`。请写出下列指令重命名后的序列，并指出哪几条指令在理想多发射后端里可以**同周期并行发射**：

```asm
1: add r1, r2, r3
2: sub r2, r1, r0
3: add r1, r0, r3
4: mul r3, r1, r2
```

<details>
<summary>参考答案与解题思路</summary>

初始 `RAT`: `r0→P0, r1→P1, r2→P2, r3→P3`。逐条分配新目的物理寄存器：

- `1: add P4, P2, P3`（`RAT[r1] = P4`）
- `2: sub P5, P4, P0`（`RAT[r2] = P5`，真依赖 `1` 的 `P4`）
- `3: add P6, P0, P3`（`RAT[r1] = P6`，消除了对 `1` 的 WAW 和对 `2` 的 WAR）
- `4: mul P7, P6, P5`（`RAT[r3] = P7`，真依赖 `2` 的 `P5` 和 `3` 的 `P6`）

**并行度分析**（假设每指令 1 拍、执行单元充足）：

- 周期 1：`(1)` 与 `(3)` 完全无依赖，可同周期并行发射。
- 周期 2：`(2)` 拿到 `P4` 后执行。
- 周期 3：`(4)` 等 `P5` 与 `P6`，在 `(2)` 与 `(3)` 之后发射。
- 依赖链长度为 3 拍；若顺序执行则 4 条指令至少 4 拍，且 `(2)` 还要等 `(1)`、`(4)` 要等 `(2)(3)`，重命名把 `(3)` 从“排在第 2 条后面”解放出来与 `(1)` 并行。

注意：`r0` 在这里被当成普通寄存器（映射到 `P0`）；RISC-V 的 `x0` 恒为 0，写 `x0` 的结果必须丢弃，读 `x0` 直接得 0，不需要也不应该参与重命名转发。

</details>

**练习 3（为什么不能省掉 ROB，只用 Tomasulo 跑精确异常）**：如果只有原始 1967 年的 Tomasulo（算完通过 CDB 直接更新寄存器堆 ARF），当 `div` 指令（`#1`）在执行 15 拍后才发现除数为 0，而比它年轻的 `add x5, x6, x7`（`#2`）早在第 2 拍就已经算完并覆写了 `x5`，此时操作系统陷入异常处理程序看到的状态会出现什么问题？

<details>
<summary>参考答案与解题思路</summary>

1. **现场遭到永久破坏（不精确异常）**：异常处理程序看到的是“`#2` 已经改写了 `x5`”的状态，但按程序顺序 `#2` 根本不该在 `#1` 之前生效。如果 `#2` 是 `add x5, x5, 1` 这类自增指令，原值已经被覆写，修复后重执行 `#1`、`#2` 就会重复计数，程序状态无法恢复。
2. **Store 副作用无法撤回**：若年轻指令已经把数据写进共享内存，甚至触发了 MMIO 写操作，更是覆水难收；异常处理程序无法“把世界恢复原样”。
3. **ROB 的解法**：所有算完的值先存在 ROB 的隔离区，等该指令成为队头（证明前方所有更老指令都无异常、分支全猜对）才写入 ARF 和内存；异常时清空出错项及更年轻的 ROB 项，按快照恢复映射。这样对外状态总能对应“严格顺序执行到出错指令”。

</details>

**练习 4（AVX2 只快了 1.3 倍，怎么排查）**：你把一个“大数组逐元素乘加”的循环改写成 AVX2 intrinsics，数组规模约 1 GB，实测只快了 1.3 倍；同事说“AVX2 能快 8 倍，肯定是你代码写错了”。请给出至少三条可能原因，以及一个能在 30 分钟内做完的验证方案。

<details>
<summary>参考答案与解题思路</summary>

可能原因：

1. **内存带宽受限**：1 GB 数组远超 L3，每次元素都要搬运数据；计算强度很低时，加宽向量只减少指令数，减少不了字节流量。可把数组缩小到 L2/L3 能容纳（如 1M float）再测，若加速比显著上升，基本确认。
2. **标量基线已被自动向量化**：如果基线用 `-O3 -march=native` 编译，编译器可能已生成 AVX2 版本，手写版自然只快 1.3 倍；应使用相同编译选项或显式 `-fno-tree-vectorize` 做公平对比。
3. **尾部/对齐/运行时开销**：如果循环每轮处理的元素太少，函数调用、对齐检查、尾循环可能摊薄收益；检查 `n` 是否很大、尾循环是否可忽略。
4. **降频/功耗限制**：部分 CPU 在重 AVX 负载下降频，抵消一部分收益；观察运行频率（`perf stat` 或 turbostat 等工具，视平台而定）。
5. **瓶颈根本不在计算**：如锁竞争、IO、页错误、随机访存、分支误预测，这些不会被 AVX2 改善；用 `perf stat`/`perf record` 确认热点是否真在这段循环。

**30 分钟验证方案**：先跑 `perf stat -e cycles,instructions,branches,branch-misses` 对比基线与 AVX2 版；再把数组从 1 GB 缩到 1M/64K 元素，用同一输入测两版；检查反汇编是否有 `vfmadd`/`vaddps`，并用 `-fno-tree-vectorize` 重编基线；最后做多次运行取中位数，排除噪声与首次分配影响。把这些结果记下来，就能判断该继续优化内存（分块、减少流量、SoA），还是该回退到更简单的实现。

</details>
