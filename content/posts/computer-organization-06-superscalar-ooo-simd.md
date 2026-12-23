---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 6
series_title: 计算机组成原理
tags: [计算机组成原理, 超标量, Tomasulo, 乱序执行, ROB, 功耗墙, SIMD]
title: 计算机组成原理 06 · 超标量、乱序执行与 SIMD 向量化
summary: 剖析 ILP 瓶颈与假依赖，详解寄存器重命名、Tomasulo 保留站/CDB 与 ROB 精确异常机制，并揭示功耗墙与 AVX2 SIMD 向量加速原理。
---

## 本章目标与前置知识

第 5 章的经典单发射五段流水线即便做到完美无停顿，平均每周期完成的指令数（IPC）也被死死封顶在 **1.0**。为了把 IPC 推向 3~6 乃至更高，同时应对硅片散热极限，现代 CPU 走出了三条并驾齐驱的技术路线：**超标量乱序执行（ILP）**、**多核并行（TLP）**与 **SIMD 向量化（DLP）**。学完本章，你应当能够：

- 说清制约指令级并行（ILP）的三大天花板，区分动态超标量（Superscalar）与静态 VLIW 架构。
- 用架构寄存器（ARF）、物理寄存器（PRF）与映射表（RAT）手工演示**寄存器重命名**如何彻底消灭 WAR/WAW 假依赖。
- 追踪 **Tomasulo 算法**中保留站（RS）、源操作数标签 `Qj/Qk` 与公共数据总线（CDB）如何实现数据流驱动的乱序发射，并解释 **ROB（重排序缓冲）**如何兼顾乱序执行与精确异常。
- 用 CMOS 动态功耗公式 $P = \alpha C V^2 f$ 定量解释 **Dennard 缩放终结**、功耗墙与暗硅危机。
- 理解 AVX2 256 位 SIMD 向量加法的内存对齐、尾部处理与无分支化（Branchless）优化，并看懂完整 intrinsics C 代码。

**前置知识**：第 5 章的 RAW/WAR/WAW 依赖分类、Load-Use 停顿与分支预测代价。

## 突破 IPC=1：超标量与 ILP 天花板

**超标量（Superscalar）**处理器把取指、译码、执行、写回全部加宽到 $W$ 路（例如 4 发射 / 6 发射），在一个周期内同时派发多条独立指令送进不同的功能单元（多个整数 ALU、Load/Store 单元、浮点 FMA 单元）。与其相对的 **VLIW（超长指令字）**架构则把多条操作静态打包进一条超长指令，由编译器负责排调度——但一旦遇到不可预知的 Cache Miss，整包都会僵死，且换代兼容性极差，因此通用 CPU 几乎一边倒选择了**硬件动态超标量**。

然而单纯把流水线加宽却维持“顺序发射（In-order Issue）”很快就撞上了 **ILP（指令级并行）天花板**：
1. **队头阻塞（Head-of-Line Blocking）**：只要一条 `lw` 发生 L3/DRAM 缺失（耗时 150 拍），后面 100 条完全不依赖它的算术指令全被堵死在 ID 段。
2. **假依赖肆虐**：由于 ISA 只给了 16~32 个架构寄存器（x86-64 甚至只有 16 个），编译器不得不反复复用 `rax`、`t0` 等寄存器名字，凭空制造出海量 **WAR** 和 **WAW** 假依赖。
3. **分支密度高**：平均每 5~7 条指令就有一条条件分支，必须配合高准确率分支预测做**跨基本块的推测执行（Speculative Execution）**才能喂饱宽发射后端。

## 寄存器重命名：彻底消灭 WAR 与 WAW 假依赖

请看下面 4 条指令（`div` 耗时 20 拍，`add/sub` 耗时 1 拍）：

```asm
1: div  x1, x2, x3   ; 慢操作，写 x1
2: add  x4, x1, x5   ; 真依赖 (RAW): 读 (1) 写的 x1
3: sub  x1, x6, x7   ; 反依赖 (WAR): 等 (2) 读完 x1？ 输出依赖 (WAW): 不能比 (1) 先写 x1!
4: mul  x8, x1, x9   ; 真依赖 (RAW): 读 (3) 写的 x1
```

仔细一想：指令 (3) 和 (4) **其实与 (1) 和 (2) 没有任何数学上的数据往来！** 它们只是倒霉地共用了一个名字叫 `x1`！硬件在译码/派发阶段维护一张**寄存器别名表（Register Alias Table, RAT）**和一个远大于 32 个（如现代 CPU 的 180~320 个）的**物理寄存器池（PRF）**，每遇到一条写目的寄存器的指令，就从空闲列表抓一个全新的物理寄存器 `P_k` 分给它：

| 原指令 | 重命名后（假设 `x1` 初始在 `P1`） | 依赖变化 |
| --- | --- | --- |
| `1: div x1, x2, x3` | `div P10, P2, P3`（更新 `RAT[x1]=P10`） | 写 `P10` |
| `2: add x4, x1, x5` | `add P11, P10, P5`（更新 `RAT[x4]=P11`） | **RAW 保留**：读 `P10` |
| `3: sub x1, x6, x7` | `sub P12, P6, P7`（更新 `RAT[x1]=P12`） | **WAR/WAW 瞬间蒸发！** 可与 (1) 同拍乱序执行！ |
| `4: mul x8, x1, x9` | `mul P13, P12, P9`（更新 `RAT[x8]=P13`） | **RAW 保留**：读 `P12`，不必等 (1) 的 20 拍除法！ |

重命名揭示了乱序执行的核心真理：**真依赖（RAW）是计算拓扑，必须遵守；假依赖（WAR/WAW）只是名字碰撞，换张便签纸即可彻底抹除。**

## Tomasulo 算法与 ROB 精确异常

1967 年 Robert Tomasulo 为 IBM 360/91 发明了无需中心化记分板的分布式乱序调度算法，并在现代 CPU 中加上**重排序缓冲（Reorder Buffer, ROB）**以解决精确异常与推测回滚，构成今天每一颗 x86/ARM/RISC-V 高性能大核的共同骨架：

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
1. **派发（Issue / Dispatch）**：指令从前端**按程序顺序**进入保留站（RS）和 ROB 队尾（分配唯一标签如 `#3`）。源操作数如果已经就绪，直接拷走值存入 `Vj`/`Vk`；如果还没算完，就记下将来会产生它的生产商标签 `Qj`/`Qk`（如 `#1`），**无需停顿等待**！
2. **乱序执行与唤醒（Wakeup & Execute）**：每个保留站时刻“嗅探（Snooping）”**公共数据总线（CDB）**。只要某条指令算完在 CDB 上高喊 `(#1, value=9)`，所有 `Qj == #1` 或 `Qk == #1` 的保留站同时捕获数值 `9` 并清空等待标签！一旦一条指令的 `Qj, Qk` 全空且执行单元空闲，它立刻**越过前面卡住的老指令**飞进 ALU 执行。
3. **顺序提交与精确异常（In-Order Commit）**：先算完的 `#3` 只是把结果写进 ROB 自己那一格并标记 `Done`，**绝不提前修改真实架构寄存器 ARF 或内存**。只有当 `#3` 熬成 ROB **队头**时，才会正式提交！试想如果 `#2` 执行时发生除零异常或分支预测失败：硬件只需**把 ROB 队头指针之前的提交全部保留，把 `#2` 及后面的 `#3, #4...` 一键全部清空，恢复 RAT 快照**——对外展现的机器状态就像严格逐条顺序执行并刚好停在 `#2` 门口一样（**精确异常 Precise Exception**）！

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
| **C8~C10** | 按严格程序顺序依次提交 `#2 (x4=36)` → `#3 (x1=3)` → `#4 (x5=11)` | 提交清空 | 全部退役，架构状态丝毫不差！ |

注意 `C4` 那一瞬间简直是微架构艺术的高潮：`#1` 刚写完 `ARF[x1]=9`，`#3` 早已带着新值 `3` 稳坐 ROB 里，而 `#2` 正在算着 `9 * 4 = 36`，`#4` 等着 `3 + 8 = 11`——**没有任何一条指令因为假依赖白等，没有任何一次寄存器覆写错位！**

**工程两大流派对比**：早期 Intel P6 把结果数据直接塞进 ROB 槽位（提交时从 ROB 拷进 ARF）；现代高性能微架构（MIPS R10000、AMD Zen、Apple M 系列、Intel Sandy Bridge 以后）全面转向 **统一物理寄存器堆（Unified PRF）**——ROB 只存轻量的标签指针而非宽 64/256 位的数据，提交时只需改写一张极小的“提交态映射表（ARAT）”并将旧物理寄存器放回空闲链表，彻底省掉提交拷贝功耗与额外布线！

> [!CAUTION]
> 乱序推测执行带来了一个震惊世界的副产品：**Spectre（幽灵）与 Meltdown（熔断）侧信道漏洞**！虽然 ROB 丢弃错误分支时把架构寄存器擦得一干二净，但推测执行期间顺手搬进 **L1/L2 Cache** 的微架构痕迹却没有被抹掉，攻击者靠测缓存命中时间差就能偷出内核机密！

## 功耗墙、Dennard 缩放终结与暗硅危机

为什么 2004 年 CPU 主频轻松飙到 3.8 GHz，而二十年后的今天桌面处理器日常全核频率依然徘徊在 4~5.5 GHz？答案写在 CMOS 门电路的**动态功耗公式**里：

$$
P_{\mathrm{dyn}} = \alpha \cdot C \cdot V^2 \cdot f
$$

其中 $\alpha$ 是翻转活跃因子，$C$ 是芯片负载电容，$V$ 是供电电压，$f$ 是时钟频率。

- **黄金时代（Dennard 缩放定律，1974–2005）**：晶体管尺寸每代缩小 $k$ 倍（如 $0.7\times$），电容 $C$ 降为 $C/k$、**电压 $V$ 同步降为 $V/k$**、频率升为 $kf$——代入公式：$P \propto (C/k)(V/k)^2(kf) = P / k^2$，正好抵消单位面积晶体管数量增加 $k^2$ 倍，**功率密度奇迹般保持恒定！**
- **撞上物理极限（2005 年后）**：一旦电压 $V$ 压到 $0.7\sim 1.0\,\text{V}$ 附近，晶体管阈值电压无法再降，否则漏电电流（静态功耗 $P_{\mathrm{static}} = I_{\mathrm{leak}} V$）呈指数级飙升！**电压再也降不动了！**
- **残酷算账**：假设固定电容 $C = 1\,\text{nF}$、活跃因子 $\alpha = 0.5$：在 $1.0\,\text{V}, 2.0\,\text{GHz}$ 下功耗为 $1.0\,\text{W}$；若电压降不动、强行超频到 $4.0\,\text{GHz}$，功耗直接翻倍至 **$2.0\,\text{W}$**；若为了稳住高频被迫加压到 $1.3\,\text{V}$，功耗暴涨到 **$3.38\,\text{W}$**！反之，把频率从 $5\,\text{GHz}@1.2\,\text{V}$ 降至 $3.5\,\text{GHz}@0.9\,\text{V}$，功耗骤降到原来的 **39.4%**（$\frac{0.9^2 \times 3.5}{1.2^2 \times 5} = 0.394$）！

这就是**功耗墙（Power Wall）**与**暗硅（Dark Silicon）危机**：今天一颗芯片上能塞进几百亿颗晶体管，但受制于散热包络（TDP），**任意时刻最多只能点亮其中一部分硅片**，其余区域必须轮流断电休眠！于是架构师彻底放弃“拼命拉高单核频率”，全面转向**多核 + SIMD 宽向量 + 专用 AI/视频加速器**——用极低的单核频率与电压换取极高的能效比（Performance/Watt）。

## SIMD 向量化与无分支优化

**SIMD（Single Instruction, Multiple Data，单指令多数据）**是挖掘**数据级并行（DLP）**的利器：取指/译码/发射只需花 **1 次**控制开销（省电！），却能同时驱动 8 条甚至 16 条浮点通道并行运算。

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

相比传统定长向量（SSE 128b / AVX2 256b 每次升级 ISA 都要加一批新指令），新一代 **RISC-V Vector (RVV)** 与 ARM SVE 采用**向量长度无关（VLA）**设计，同一份二进制无需重编译即可自动吃满不同硬件的向量宽度！

另外，在乱序 CPU 上遇到**不可预测的随机数据分支**（如 `if (arr[i] >= 128) sum += arr[i];`），每次猜错都要冲刷 15+ 拍！把它改写成**无分支位掩码或 `CMOV` 条件传送**（`int mask = -(arr[i] >= 128); sum += arr[i] & mask;`），既能消除 100% 冲刷代价，还能顺带被编译器自动向量化！

## 完整可运行 C 代码：AVX2 向量加法与无分支性能对比

下面这份 C 程序展示了生产级 AVX2 向量加法（含未对齐安全加载与尾部标量收尾）、以及分支 vs 无分支求和对比（在不支持 AVX2 的平台编译时自动回退至标量实现）：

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

典型现代 x86-64 处理器上使用 `gcc -O2 -mavx2 -fno-tree-vectorize ch06.c -o ch06`（关闭自动向量化以观察手写对比；注：实际耗时随内存带宽与 CPU 型号波动）的输出特征示例：

```text
Scalar add: 34.18 ms | AVX2 add: 19.65 ms | tail c[N-1]=4.5
Branchy:    62.40 ms (sum=2047183412)
Branchless: 11.85 ms (sum=2047183412)
```

> [!NOTE]
> 仔细看第一行输出一个极其发人深省的现象：AVX2 一次算 8 个 `float`，理论上算力翻 **8 倍**，为什么实际墙钟时间只从 34 ms 降到 19 ms（不到 2 倍）？因为数组 `a, b, c` 合计占 $3 \times 64\,\text{MB} = 192\,\text{MB}$，远超 L3 Cache，瓶颈早已不在 ALU 计算，而卡死在 **DRAM 内存带宽墙（Memory Wall）**上！这恰恰把我们引入第 7 章的主题！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 使用 `_mm256_load_ps`（无 `u`）直接触发段错误（SIGSEGV / GP Fault） | 该指令强制要求指针 **32 字节对齐**，普通 `malloc` 只保证 8/16 字节对齐 | 改用 `aligned_alloc(32, ...)` 或在现代 CPU 上直接使用几乎无罚时的 `_mm256_loadu_ps` |
| AVX2 循环越界读写出 Segmentation Fault 或踩坏堆尾 | 数组长度 `n` 不是 8 的整数倍，最后一次仍强行加载 8 个 float | 务必用 `i + 8 <= n` 作循环条件，并补齐标量尾部循环（或使用 RVV/AVX-512 掩码加载） |
| 盲目把所有 `if` 改成无分支代码反而变慢 | 当分支高度可预测（如 99% 为真）时，无分支把两边计算都做一遍，增加了真依赖链长度 | **仅对预测率低（50%~80%）且分支体很小的热点**做无分支化，先用 `perf stat` 看 `branch-misses` |
| 手写 AVX2 计算大数组加法后发现加速比远低于 8× | 受限于 DRAM 内存带宽而非算力（Compute-bound vs Memory-bound） | 通过 Roofline 模型判断计算强度（FLOP/Byte）；优先做分块（Tiling）提高缓存复用 |
| 以为乱序执行能让单线程把 `a = b+c; d = a*e` 也并行起来 | 乱序只消除 **WAR/WAW 假依赖**，绝不可能突破 **RAW 真依赖链** | 降低延迟依赖链高度（如循环展开 + 多累加器打破单变量 `sum += x` 串行依赖） |

## 本章小结

- 寄存器重命名靠 RAT 与物理寄存器池抹除 WAR/WAW 假依赖；Tomasulo 保留站通过监听 CDB 广播实现数据流驱动的乱序发射。
- ROB（重排序缓冲）坚守“顺序提交”底线，把乱序算完的结果按程序顺序写回真实架构状态，从而完美实现精确异常与分支预测失败回滚。
- 功耗墙 $P_{\mathrm{dyn}} = \alpha C V^2 f$ 与漏电限制终结了 Dennard 缩放，催生出暗硅危机，迫使 CPU 转向多核 + SIMD + 专用加速器。
- AVX2 等 SIMD 指令用单条译码驱动 8 通道并行运算，无分支化可根除随机数据上的 15 拍冲刷代价；但大规模流式计算很快会撞上内存墙。

下一章（第 7 章），我们就来正面拆解**内存墙（Memory Wall）**：从 SRAM/DRAM 电容物理差异出发，深入 Cache 映射拆分、LRU/PLRU 替换、写策略、AMAT 定量算账，直到多核伪共享与 **MESI 缓存一致性四态状态机**！

## 动手练习与思考题

**练习 1（动态功耗与能效比计算）**：某处理器在 $V_1 = 1.2\,\text{V}$、$f_1 = 4.0\,\text{GHz}$ 下单核动态功耗为 $16\,\text{W}$。现改为**双核并行**设计：将频率降至 $f_2 = 2.5\,\text{GHz}$、电压降至 $V_2 = 0.8\,\text{V}$（每核负载电容 $C$ 与活跃因子 $\alpha$ 不变）。若双核理想并行吞吐提升为单核的 $2 \times \frac{2.5}{4.0} = 1.25$ 倍，求双核总动态功耗以及相比单核的能耗变化。

<details>
<summary>参考答案与解题思路</summary>

1. 单核在 $(0.8\,\text{V}, 2.5\,\text{GHz})$ 下的功耗与原单核之比为：
   $$\frac{P_{\mathrm{new,1}}}{P_1} = \left(\frac{0.8}{1.2}\right)^2 \times \frac{2.5}{4.0} = \frac{4}{9} \times \frac{5}{8} = \frac{20}{72} \approx 0.278$$
   即每核功耗仅 $16 \times 0.2778 \approx \mathbf{4.44\,\text{W}}$。
2. 双核总动态功耗：$2 \times 4.44 = \mathbf{8.89\,\text{W}}$（比原来单核 **16 W** 低了近一半！）。
3. 这就是为什么 **Dennard 缩放终结后所有厂商疯狂堆多核**：在相同甚至更低的功耗预算内，适度降压降频换双核/多核能白赚巨大吞吐量与能效比（本例性能 $1.25\times$、功耗 $0.556\times$、能效比提升 **$2.25\times$**！）。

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
- `3: add P6, P0, P3`（`RAT[r1] = P6`，消除了对 `1` 的 WAW 和对 `2` 的 WAR！）
- `4: mul P7, P6, P5`（`RAT[r3] = P7`，真依赖 `2` 的 `P5` 和 `3` 的 `P6`）

**并行度分析**：
- 周期 1：**(1) 与 (3) 完全无依赖**，可同周期并行执行！
- 周期 2：(2) 在拿到 `P4` 后执行。
- 周期 3：(4) 在拿到 `P5` 与 `P6` 后执行（注意若 `2` 与 `3` 同拍跑也行，实际 3 拍完，比顺序 4 拍更快）。

</details>

**练习 3（为什么不能省掉 ROB 只用 Tomasulo 跑精确异常）**：如果只有原始 1967 年的 Tomasulo（算完通过 CDB 直接更新寄存器堆 ARF），当 `div` 指令（`#1`）在执行 15 拍后才发现除数为 0，而比它年轻的 `add x5, x6, x7`（`#2`）早在第 2 拍就已经算完并覆写了 `x5`，此时操作系统陷入异常处理程序看到的状态会出现什么问题？

<details>
<summary>参考答案与解题思路</summary>

1. **现场遭到永久破坏（不精确异常）**：异常处理程序打印寄存器上下文时，会发现明明在 `#1` 后面的 `#2` 已经提前修改了 `x5`！如果此时修复错误并试图重新执行 `#1` 和 `#2`，而 `#2` 恰好是自增指令 `add x5, x5, 1`（原值已被覆写），程序状态就永远错乱，无法恢复。
2. **Store 副作用无法撤回**：若 `#2` 已经把数据写进了共享内存甚至触发了 I/O 设备写操作，更是覆水难收。
3. **ROB 解决方案**：所有算完的值先关在 ROB 的“隔离区”里，直到成为队头（证明前方所有更老指令都无异常、分支全猜对）才正式放行写入 ARF 和内存。

</details>
