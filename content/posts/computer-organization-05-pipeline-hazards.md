---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 5
series_title: 计算机组成原理
tags: [计算机组成原理, 五段流水线, 数据冒险, 转发, 分支预测, BTB]
title: 计算机组成原理 05 · 五段流水线、冒险转发与分支预测
summary: 拆解经典五段 RISC 流水线与段间寄存器，推导 EX/MEM 前递布尔方程与 Load-Use 停顿检测，详解两位饱和计数器、BTB 与分支冲刷 CPI 账本。
---

## 本章目标与前置知识

第 4 章的多周期 CPU 把指令拆成了 5 个步骤，却让 4/5 的硬件在每个周期里闲置晒太阳。**流水线（Pipelining）**借用了汽车装配厂的智慧：不同指令同时占据取指、译码、执行、访存、写回五个工位，每拍同时完工一条指令，把吞吐率拉升近 5 倍。学完本章，你应当能够：

- 推导 $k$ 段流水线执行 $n$ 条指令的加速比公式，解释为何流水线**提升吞吐率而不缩短单条指令延迟**。
- 画清 `IF/ID`、`ID/EX`、`EX/MEM`、`MEM/WB` 四个段间寄存器必须锁存的信号，说清为何目的寄存器号 `rd` 必须跟着指令一路漂流到 WB 段。
- 识别结构冒险、数据冒险（RAW/WAR/WAW）与控制冒险，掌握哈佛 Cache 分离与寄存器堆“前半写、后半读”的妙用。
- 默写 EX-to-EX 与 MEM-to-EX 转发（Forwarding）以及 Load-Use 停顿检测的精确布尔方程（含 `rd != 0` 与双冒险优先级规则）。
- 绘制两位饱和计数器四态 FSM，理解 BHT/BTB 的协同工作方式，并定量计算不同预测准确率与冲刷罚时下的有效 CPI。

**前置知识**：第 4 章的 RV32I 单周期/多周期数据通路与主控信号。

## 流水线的本质：用时间换吞吐率

对于一个平衡的 $k$ 段流水线（每段理想耗时 $T_{\mathrm{single}}/k$，计入段间触发器开销 $t_{\mathrm{reg}}$ 后周期为 $T_{\mathrm{pipe}} = T_{\mathrm{single}}/k + t_{\mathrm{reg}}$），执行 $n$ 条互不依赖的指令时：第一条指令花 $k$ 拍填满流水线，此后**每 1 拍吐出 1 条完工指令**，总拍数为 $k + n - 1$。因此理想加速比为：

$$
S(k, n) = \frac{n \cdot T_{\mathrm{single}}}{(k + n - 1) \cdot T_{\mathrm{pipe}}} \xrightarrow{\text{忽略 } t_{\mathrm{reg}}} \frac{k \cdot n}{k + n - 1} \xrightarrow{n \to \infty} k
$$

代入 $k = 5$：$n=10$ 时加速比为 $3.57\times$；$n=100$ 时升至 $4.81\times$；$n=1000$ 时逼近 **$4.98\times$**（接近理论上限 $5\times$）。

但务必牢记两个物理真相：
1. **单条指令延迟不降反升**：若第 4 章单周期 `lw` 耗时 $840\,\text{ps}$，切成 5 段并加上每段 $20\,\text{ps}$ 寄存器开销后，单拍变成 $220\,\text{ps}$，一条 `lw` 从头到尾实际要走 $5 \times 220 = 1100\,\text{ps}$——**变慢了，但系统每 $220\,\text{ps}$ 就能吞吐一条指令**！
2. **段间不平衡与 $t_{\mathrm{reg}}$ 限制最大深度**：流水线越深（如奔腾 4 的 31 级），$t_{\mathrm{reg}}$ 占比越大、分支冲刷代价越惨重，收益很快触顶。

## 五段流水线数据通路与段间寄存器

我们在第 4 章单周期数据通路的四个竖直切面上插入四排**段间流水线寄存器（Pipeline Registers）**：`IF/ID`、`ID/EX`、`EX/MEM`、`MEM/WB`。每条指令的所有上下文必须跟着它一起向右传递，绝不能读取旁边指令的控制信号。

```svg
<!-- caption: 图 5-1：经典五段 RISC 流水线数据通路、段间寄存器与 EX-to-EX / MEM-to-EX 转发旁路 -->
<svg viewBox="0 0 760 310" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="310" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">五段流水线数据通路（IF / ID / EX / MEM / WB）与 Forwarding 旁路</text>

  <defs>
    <marker id="arr5" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr5g" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr5a" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <!-- Stage Headers -->
  <g font-size="12" font-weight="700" fill="var(--svg-muted)" text-anchor="middle">
    <text x="74" y="48">1. IF 取指</text>
    <text x="216" y="48">2. ID 译码/读</text>
    <text x="384" y="48">3. EX 执行</text>
    <text x="536" y="48">4. MEM 访存</text>
    <text x="684" y="48">5. WB 写回</text>
  </g>

  <!-- Hardware blocks -->
  <!-- IF: PC + IMem -->
  <rect x="20" y="114" width="32" height="58" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="36" y="147" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">PC</text>
  <rect x="64" y="102" width="60" height="82" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="94" y="140" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">I-Cache</text>
  <text x="94" y="156" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">IMem</text>

  <!-- Pipeline Reg: IF/ID -->
  <rect x="138" y="64" width="24" height="172" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="150" y="150" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)" transform="rotate(-90 150 150)" font-family="var(--font-mono)">IF / ID</text>

  <!-- ID: RegFile + ImmGen -->
  <rect x="178" y="96" width="76" height="88" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="216" y="135" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">RegFile</text>
  <text x="216" y="151" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">前半写/后半读</text>
  <rect x="182" y="196" width="68" height="34" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="216" y="217" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">ImmGen</text>

  <!-- Pipeline Reg: ID/EX -->
  <rect x="272" y="64" width="24" height="172" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="284" y="150" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)" transform="rotate(-90 284 150)" font-family="var(--font-mono)">ID / EX</text>

  <!-- EX: Forwarding MUXes + ALU -->
  <polygon points="318,96 340,104 340,136 318,144" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="329" y="124" text-anchor="middle" font-size="8.5" font-weight="700" fill="var(--svg-green)">FA</text>
  <polygon points="318,150 340,158 340,190 318,198" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="329" y="178" text-anchor="middle" font-size="8.5" font-weight="700" fill="var(--svg-green)">FB</text>

  <polygon points="360,108 424,128 424,174 360,194 360,162 374,151 360,140" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="396" y="155" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-accent)">ALU</text>

  <!-- Pipeline Reg: EX/MEM -->
  <rect x="444" y="64" width="24" height="172" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="456" y="150" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)" transform="rotate(-90 456 150)" font-family="var(--font-mono)">EX / MEM</text>

  <!-- MEM: D-Cache -->
  <rect x="494" y="110" width="84" height="84" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="536" y="148" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">D-Cache</text>
  <text x="536" y="164" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">DMem</text>

  <!-- Pipeline Reg: MEM/WB -->
  <rect x="604" y="64" width="24" height="172" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="616" y="150" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)" transform="rotate(-90 616 150)" font-family="var(--font-mono)">MEM / WB</text>

  <!-- WB: MUX -->
  <polygon points="656,118 692,132 692,174 656,188" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="673" y="157" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">WB</text>

  <!-- Main forward data wires -->
  <line x1="52" y1="143" x2="62" y2="143" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <line x1="124" y1="143" x2="136" y2="143" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <line x1="162" y1="140" x2="176" y2="140" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <polyline points="170,140 170,213 180,213" fill="none" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr5)"/>
  <line x1="254" y1="120" x2="270" y2="120" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <line x1="254" y1="166" x2="270" y2="166" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <line x1="250" y1="213" x2="270" y2="213" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr5)"/>
  <line x1="296" y1="112" x2="316" y2="112" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <line x1="296" y1="166" x2="316" y2="166" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <line x1="340" y1="120" x2="358" y2="124" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr5)"/>
  <line x1="340" y1="174" x2="358" y2="172" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr5)"/>
  <line x1="424" y1="151" x2="442" y2="151" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr5)"/>
  <line x1="468" y1="151" x2="492" y2="151" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr5)"/>
  <line x1="578" y1="151" x2="602" y2="151" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr5)"/>
  <line x1="628" y1="145" x2="654" y2="145" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>
  <polyline points="628,172 654,172" fill="none" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr5)"/>

  <!-- Forwarding Unit block -->
  <rect x="330" y="252" width="160" height="34" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="410" y="273" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">Forwarding Unit (转发单元)</text>

  <!-- EX-to-EX Forwarding bypass wire (green) -->
  <polyline points="478,151 478,242 308,242 308,132 316,132" fill="none" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr5g)"/>
  <text x="394" y="237" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">EX/MEM → EX 前递 (10)</text>

  <!-- MEM-to-EX Forwarding bypass wire (amber) -->
  <polyline points="712,153 712,296 300,296 300,186 316,186" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5,3" marker-end="url(#arr5a)"/>
  <text x="595" y="290" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-amber)">MEM/WB → EX 前递 (01)  /  同时写回 RegFile[rd]</text>

  <!-- WB back to RegFile -->
  <polyline points="692,153 726,153 726,56 216,56 216,94" fill="none" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="4,3"/>
  <text x="500" y="51" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">WB 写回数据 &amp; MEM/WB.rd（跟随指令一路传到第 5 级）</text>

  <!-- rd pipe label -->
  <text x="150" y="252" text-anchor="middle" font-size="9" fill="var(--svg-muted)">PC, inst</text>
  <text x="284" y="252" text-anchor="middle" font-size="9" fill="var(--svg-muted)">rs1,rs2,rd,ctrl</text>
  <text x="456" y="252" text-anchor="middle" font-size="9" fill="var(--svg-muted)" opacity="0">.</text>
  <text x="616" y="252" text-anchor="middle" font-size="9" fill="var(--svg-muted)">rd, RegWr</text>
</svg>
```

> [!IMPORTANT]
> **新手最容易踩的致命连线 bug**：WB 阶段写回寄存器时，目的寄存器编号 `rd` 绝不能从 `IF/ID` 里读！因为当第一条指令到达 WB 时，后面已经跟进了 3 条完全不同的指令，`IF/ID` 里的 `inst[11:7]` 早就是第 4 条指令的 `rd` 了！**必须把 `rd` 连同 `RegWrite`、`MemtoReg` 一起装进 `ID/EX → EX/MEM → MEM/WB` 一路护送到 WB 段**。

下面给出一份精确到比特位的**四大段间寄存器载荷清单**（RV32I 五段流水线，含完整前递与分支支持），写 Verilog 时对照这张表就能保证一根线不漏：

| 段间寄存器 | 必须锁存的数据信号 | 控制信号载荷 | 估算总位宽 |
| :---: | --- | --- | :---: |
| `IF/ID` | `PC` (32), `PC+4` (32), `inst` (32) | 无（译码在 ID 进行） | **96 bit** |
| `ID/EX` | `PC` (32), `rd1` (32), `rd2` (32), `imm` (32), `rs1` (5), `rs2` (5), `rd` (5) | `EX` (4) + `M` (3) + `WB` (2) | **152 bit** |
| `EX/MEM` | `branch_target` (32), `Zero` (1), `ALU_res` (32), `rd2_fwd` (32), `rd` (5) | `M` (3) + `WB` (2) | **107 bit** |
| `MEM/WB` | `ALU_res` (32), `mem_data` (32), `rd` (5) | `WB` (`RegWrite`, `MemtoReg`, 2) | **71 bit** |

注意 `ID/EX` 中特意多存了 `rs1` 和 `rs2` 两个 5 位字段——这正是为了给下一拍 EX 段的 **Forwarding Unit** 做源操作数碰撞检测用的；如果没把它们放进 `ID/EX`，前递单元根本不知道当前 ALU 正在算谁！

## 三大流水线冒险详解

流水线一旦跑起多条指令，三大**冒险（Hazards）**就会阻止它每拍顺利吐出一条指令：

### 1. 结构冒险（Structural Hazard）——硬件抢座位

同一周期内两条指令试图使用同一块物理部件。经典五段流水线里有两个冲突点：
- **存储器争抢**：第 1 条指令在 MEM 段读写数据，同时第 4 条指令在 IF 段取指令。现代 CPU 的标准解法是**修正的哈佛架构**——片内 L1 Cache 物理分裂为独立的 **L1 I-Cache** 与 **L1 D-Cache**（共享底层的统一 L2/L3 与 DRAM）。
- **寄存器堆读写争抢**：第 1 条指令在 WB 段写回，同时第 4 条指令在 ID 段读源寄存器。解法极其优雅：**前半个时钟周期执行写，后半个时钟周期执行读**（或硬件写穿透 Bypass），同拍内新值直达读口，零停顿化解！

### 2. 数据冒险（Data Hazard）——数据还没算完就急着用

指令间存在三种数据依赖关系（其中只有 RAW 会真正卡住按序发射的五段流水线，WAR/WAW 则在第 6 章乱序执行时才会作妖）：
- **RAW（Read After Write，写后读，真依赖）**：后条指令读取前条指令尚未写回的寄存器（例如 `add x3, x1, x2; sub x4, x3, x5`）。
- **WAR（Write After Read，读后写，反依赖）**：后条覆盖前条尚未读走的寄存器（名冲突）。
- **WAW（Write After Write，写后写，输出依赖）**：两条指令写同一目的寄存器（名冲突）。

#### 转发（Forwarding / Bypassing）布尔条件方程

观察一个绝妙事实：`add x3, x1, x2` 其实在 **EX 段结束瞬间**就已经算出了 `x3` 的新值，根本没必要傻等两拍走到 WB！只需拉两条飞线直接送回 ALU 输入端 `FA / FB` 选择器，即可做到 **0 周期停顿**！

设当前处于 EX 段的指令源寄存器为 `ID/EX.rs1` 与 `ID/EX.rs2`，转发单元（Forwarding Unit）给出严格的控制判定方程：

1. **EX-to-EX 转发（相邻指令，优先级最高！编码 `10`）**：
   $$
   \mathrm{FwdA}_{\mathrm{EX}} = \mathrm{EX/MEM.RegWrite} \;\land\; (\mathrm{EX/MEM.rd} \ne 0) \;\land\; (\mathrm{EX/MEM.rd} == \mathrm{ID/EX.rs1})
   $$
2. **MEM-to-EX 转发（相隔一条指令，编码 `01`）**：
   $$
   \mathrm{FwdA}_{\mathrm{MEM}} = \mathrm{MEM/WB.RegWrite} \;\land\; (\mathrm{MEM/WB.rd} \ne 0) \;\land\; \neg \mathrm{FwdA}_{\mathrm{EX}} \;\land\; (\mathrm{MEM/WB.rd} == \mathrm{ID/EX.rs1})
   $$

（操作数 B 的 `FwdB` 方程完全对称，仅把 `rs1` 换为 `rs2`。）

这两个条件里藏着两颗价值千金的细节：
- **为什么要检查 `rd != 0`？** 假设某条指令写了 `x0`（如 `add x0, x1, x2`），它虽然把 `RegWrite` 设为 `1`，但 `x0` 在语义上恒等于 `0`！如果不屏蔽 `rd == 0`，下条读取 `x0` 的指令就会被误转发进一个非零脏值！
- **为什么要加 $\neg \mathrm{FwdA}_{\mathrm{EX}}$（EX/MEM 优先于 MEM/WB）？** 考虑连续三次改写 `x1`：`add x1, ...; add x1, ...; sub x4, x1, x2`。当 `sub` 进 EX 时，**EX/MEM 和 MEM/WB 同时满足 `rd == x1`**！此时必须听离 `sub` 更近的那条新值（EX/MEM），绝不能被更老的 MEM/WB 覆盖！

#### Load-Use 冒险：物理上无法靠转发消除的 1 拍气泡

如果前一条指令是 **`lw x2, 0(x1)`**，紧接着就是 `add x3, x2, x10`，转发就彻底失灵了——因为 `lw` 读出的内存数据直到 **MEM 段结束**才拿到，而紧跟其后的 `add` 在**同一个周期的 EX 段开头**就需要 `x2`！**信号不能时光倒流**。

```svg
<!-- caption: 图 5-2：EX-to-EX 零停顿转发 vs Load-Use 冒险强制插入 1 周期气泡（Bubble）时空甘特图 -->
<svg viewBox="0 0 760 245" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="245" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>

  <defs>
    <marker id="arr5b" markerWidth="6" markerHeight="5" refX="5" refY="2.5" orient="auto">
      <polygon points="0 0, 6 2.5, 0 5" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr5ok" markerWidth="6" markerHeight="5" refX="5" refY="2.5" orient="auto">
      <polygon points="0 0, 6 2.5, 0 5" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <!-- Cycle header -->
  <g font-family="var(--font-mono)" font-size="11.5" font-weight="700" fill="var(--svg-muted)" text-anchor="middle">
    <text x="235" y="28">C1</text>
    <text x="315" y="28">C2</text>
    <text x="395" y="28">C3</text>
    <text x="475" y="28">C4</text>
    <text x="555" y="28">C5</text>
    <text x="635" y="28">C6</text>
    <text x="715" y="28">C7</text>
  </g>

  <!-- Case A: EX-to-EX -->
  <text x="22" y="54" font-size="12" font-weight="700" fill="var(--svg-green)">A. R-type → R-type（EX-to-EX 转发，0 气泡）</text>
  <text x="22" y="81" font-size="11.5" fill="var(--svg-ink)" font-family="var(--font-mono)">add x3, x1, x2</text>
  <g font-family="var(--font-mono)" font-size="11.5" font-weight="700" text-anchor="middle">
    <rect x="202" y="62" width="66" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="235" y="81" fill="var(--svg-accent)">IF</text>
    <rect x="282" y="62" width="66" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="315" y="81" fill="var(--svg-teal)">ID</text>
    <rect x="362" y="62" width="66" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="395" y="81" fill="var(--svg-green)">EX</text>
    <rect x="442" y="62" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="475" y="81" fill="var(--svg-muted)">MEM</text>
    <rect x="522" y="62" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="555" y="81" fill="var(--svg-muted)">WB</text>
  </g>
  <text x="22" y="117" font-size="11.5" fill="var(--svg-ink)" font-family="var(--font-mono)">sub x4, x3, x5</text>
  <g font-family="var(--font-mono)" font-size="11.5" font-weight="700" text-anchor="middle">
    <rect x="282" y="98" width="66" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="315" y="117" fill="var(--svg-accent)">IF</text>
    <rect x="362" y="98" width="66" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="395" y="117" fill="var(--svg-teal)">ID</text>
    <rect x="442" y="98" width="66" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="475" y="117" fill="var(--svg-green)">EX</text>
    <rect x="522" y="98" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="555" y="117" fill="var(--svg-muted)">MEM</text>
    <rect x="602" y="98" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="635" y="117" fill="var(--svg-muted)">WB</text>
  </g>
  <!-- Forward arrow C3 EX end -> C4 EX start -->
  <path d="M 426 76 C 436 76, 434 112, 442 112" fill="none" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr5ok)"/>

  <line x1="20" y1="138" x2="740" y2="138" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4,3"/>

  <!-- Case B: Load-Use -->
  <text x="22" y="159" font-size="12" font-weight="700" fill="var(--svg-rose)">B. lw → R-type（Load-Use 冒险：必须停顿 1 拍气泡再做 MEM→EX 前递）</text>
  <text x="22" y="186" font-size="11.5" fill="var(--svg-ink)" font-family="var(--font-mono)">lw  x2, 0(x1)</text>
  <g font-family="var(--font-mono)" font-size="11.5" font-weight="700" text-anchor="middle">
    <rect x="202" y="167" width="66" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="235" y="186" fill="var(--svg-accent)">IF</text>
    <rect x="282" y="167" width="66" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="315" y="186" fill="var(--svg-teal)">ID</text>
    <rect x="362" y="167" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="395" y="186" fill="var(--svg-muted)">EX</text>
    <rect x="442" y="167" width="66" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.8"/>
    <text x="475" y="186" fill="var(--svg-amber)">MEM</text>
    <rect x="522" y="167" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="555" y="186" fill="var(--svg-muted)">WB</text>
  </g>
  <text x="22" y="222" font-size="11.5" fill="var(--svg-ink)" font-family="var(--font-mono)">add x3, x2, x10</text>
  <g font-family="var(--font-mono)" font-size="11.5" font-weight="700" text-anchor="middle">
    <rect x="282" y="203" width="66" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="315" y="222" fill="var(--svg-accent)">IF</text>
    <rect x="362" y="203" width="66" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="395" y="222" fill="var(--svg-teal)">ID</text>
    <!-- Bubble -->
    <rect x="442" y="203" width="66" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,2"/>
    <text x="475" y="222" fill="var(--svg-rose)">bubble</text>
    <rect x="522" y="203" width="66" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="555" y="222" fill="var(--svg-green)">EX</text>
    <rect x="602" y="203" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="635" y="222" fill="var(--svg-muted)">MEM</text>
    <rect x="682" y="203" width="66" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="715" y="222" fill="var(--svg-muted)">WB</text>
  </g>
  <!-- Forward arrow C4 MEM end -> C5 EX start -->
  <path d="M 506 181 C 516 181, 514 217, 522 217" fill="none" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr5b)"/>
</svg>
```

**冒险检测单元（Hazard Detection Unit）**只需站在 ID 段，盯住正处于 EX 段的那条指令是否是 `lw`：

$$
\mathrm{Stall} = \mathrm{ID/EX.MemRead} \;\land\; (\mathrm{ID/EX.rd} \ne 0) \;\land\; \bigl((\mathrm{ID/EX.rd} == \mathrm{IF/ID.rs1}) \lor (\mathrm{UsesRs2} \land \mathrm{ID/EX.rd} == \mathrm{IF/ID.rs2})\bigr)
$$

一旦 $\mathrm{Stall} = 1$，硬件立刻执行三个协同动作：
1. `PCWrite = 0`（冻结 PC，下拍继续取同一条指令）。
2. `IF/ID.Write = 0`（冻结 `IF/ID`，让 `add` 原地重做一次 ID）。
3. 将送入 `ID/EX` 的控制信号（`RegWrite`, `MemWrite`, `MemRead`, `Branch`）全部清零，向 EX 段注入一个无害的**气泡（Bubble / NOP）**！

下一拍 `lw` 进入 MEM 拿到数据，被推迟一拍的 `add` 进 EX 时，刚好通过 **MEM-to-EX 前递**接走最新数据，化险为夷。

**编译器协同——指令调度（Instruction Scheduling）消除气泡**：硬件虽然能靠气泡保正确性，但白白损失了吞吐。看一段对 C 语句 `a = b + c; d = b + e;` 的编译结果对比：

```asm
; 调度前（2 个 Load-Use 气泡！共 9 拍）    ; 调度后（0 个气泡！共 7 拍！）
lw  t1, 0(s0)    ; 加载 b                  lw  t1, 0(s0)    ; 加载 b
lw  t2, 4(s0)    ; 加载 c                  lw  t2, 4(s0)    ; 加载 c
add t3, t1, t2   ; [气泡 1!] 等 c          lw  t4, 8(s0)    ; 提前加载 e，填平气泡!
sw  t3, 12(s0)   ; 存 a                    add t3, t1, t2   ; t1,t2 均已就绪!
lw  t4, 8(s0)    ; 加载 e                  sw  t3, 12(s0)   ; 存 a
add t5, t1, t4   ; [气泡 2!] 等 e          add t5, t1, t4   ; t4 早已就绪!
sw  t5, 16(s0)   ; 存 d                    sw  t5, 16(s0)   ; 存 d
```

一分钱硬件没多花，仅仅挪动了一行无关的 `lw t4, 8(s0)` 的位置，就把这段代码吞吐耗时从 **9 拍**压至 **7 拍**（不计末尾 4 拍排空），直接提速约 **28.6%**！这正是现代编译器 `-O2` 优化阶段里 Instruction Scheduler 的看家本领。

**流水线里的精确异常（Precise Exception）如何收场？** 假设在同一个周期里，处于 MEM 段的较老指令 `lw` 发生了**缺页异常**，而处于 EX 段的较年轻指令 `add` 刚算完，处于 IF 段的更年轻指令又遇到了**非法指令**。硬件绝不能在异常冒出来的瞬间就立刻冲去执行异常处理程序——否则“更年轻的异常会抢在更老的异常前面被响应”，彻底乱套！标准五段流水线的优雅解法是：给 `ID/EX`、`EX/MEM`、`MEM/WB` 各自挂上一个微小的 `exc_code` 异常标记字段，各段只负责**登记而不中断**；直到指令排着队走到 **MEM/WB 边界（提交点）**时，硬件才检查最老的那条指令是否带伤，如果是，立刻清空比它年轻的所有流水线级、把它的 `PC` 存入 `mepc`、跳转到操作系统异常向量！

### 3. 控制冒险（Control Hazard）与分支预测

当 `beq` 进入 IF 段时，真正的跳转决定与目标地址要等到 **EX 段**（或提前到 ID 段加专用比较器）才知道。这中间已经误取进流水线的 1~3 条指令若猜错了方向，必须全部**冲刷（Flush）**成 NOP——这就是现代深流水线处理器（冲刷代价可达 15~20 拍！）最凶残的性能杀手。

**分支预测（Branch Prediction）**分三个层级进化：
1. **静态预测**：零硬件状态，例如 `Always Not Taken`（总猜不跳，仅顺着 `PC+4` 取指），或 **BTFN（Backward Taken, Forward Not Taken）**——向低地址跳多半是循环回边，猜跳！
2. **动态预测——一位 vs 两位饱和计数器**：
   - **1-bit 预测器**（记上次结果）：遇到一个 4 次循环（行为序列 `T, T, T, N`），**每次出循环猜错 1 次，下次再进循环又被刚才的 `N` 骗错 1 次！**——固定双倍误预测（每轮错 2 次）。
   - **2-bit 饱和计数器（Bimodal）**：维护 4 个状态——强不跳 `00 (SN)`、弱不跳 `01 (WN)`、弱跳 `10 (WT)`、强跳 `11 (ST)`。**必须连续错两次才会翻面！** 在稳定循环 `T, T, T, N` 中，出循环仅从 `ST` 退到 `WT`，下次进循环依然准确预测 `T` 并回到 `ST`，误预测次数直接减半！

```svg
<!-- caption: 图 5-3：两位饱和计数器（2-bit Saturating Counter）四态有限状态转移图 -->
<svg viewBox="0 0 760 190" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="190" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">两位饱和计数器 FSM（左侧两态预测 Not Taken，右侧两态预测 Taken）</text>

  <defs>
    <marker id="arr5s" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr5n" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-rose)"/>
    </marker>
  </defs>

  <!-- Dividing line between Predict N and Predict T -->
  <line x1="380" y1="42" x2="380" y2="176" stroke="var(--svg-border)" stroke-width="1.5" stroke-dasharray="5,4"/>
  <text x="200" y="172" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">预测：不跳转 (Not Taken)</text>
  <text x="560" y="172" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">预测：跳转 (Taken)</text>

  <!-- Four states -->
  <circle cx="115" cy="106" r="36" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="115" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">00 SN</text>
  <text x="115" y="119" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">强不跳</text>

  <circle cx="290" cy="106" r="36" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="4,2"/>
  <text x="290" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">01 WN</text>
  <text x="290" y="119" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">弱不跳</text>

  <circle cx="470" cy="106" r="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6" stroke-dasharray="4,2"/>
  <text x="470" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">10 WT</text>
  <text x="470" y="119" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">弱跳转</text>

  <circle cx="645" cy="106" r="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="645" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">11 ST</text>
  <text x="645" y="119" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">强跳转</text>

  <!-- Taken transitions (top arcs, green) -->
  <path d="M 145 84 Q 202 52 258 84" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr5s)"/>
  <text x="202" y="62" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">T</text>
  <path d="M 320 84 Q 380 50 438 84" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr5s)"/>
  <text x="380" y="61" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">T</text>
  <path d="M 500 84 Q 558 52 613 84" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr5s)"/>
  <text x="558" y="62" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">T</text>

  <!-- Not Taken transitions (bottom arcs, rose) -->
  <path d="M 613 128 Q 558 158 500 128" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr5n)"/>
  <text x="558" y="154" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">N</text>
  <path d="M 438 128 Q 380 158 320 128" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr5n)"/>
  <text x="380" y="154" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">N</text>
  <path d="M 258 128 Q 202 158 145 128" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr5n)"/>
  <text x="202" y="154" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">N</text>

  <!-- Self loops at ends -->
  <path d="M 85 88 C 46 66, 46 146, 85 124" fill="none" stroke="var(--svg-rose)" stroke-width="1.6" marker-end="url(#arr5n)"/>
  <text x="44" y="110" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">N</text>
  <path d="M 675 88 C 714 66, 714 146, 675 124" fill="none" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr5s)"/>
  <text x="716" y="110" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">T</text>
</svg>
```

3. **BHT 与 BTB 协同**：光猜“跳还是不跳”还不够——在 IF 阶段，连指令本身是不是分支、要跳到哪儿都还不知道！所以硬件配备两张小型 SRAM 表：
   - **BHT（Branch History Table / PHT）**：用 `PC` 低位索引，存储该分支的 2-bit 饱和计数器（决定**方向**）。
   - **BTB（Branch Target Buffer）**：以 `PC` 作为 Tag 的高速小缓存，存储已见分支的跳转**目标地址**。一旦命中 BTB 且 BHT 预测 `T`，IF 段下一拍立刻直扑目标地址，实现**零气泡分支（0-cycle taken branch）**！
4. **更进一步的关联预测与 TAGE**：局部 2-bit 计数器只看“这条分支自己过去的历史”，但真实程序里往往存在**强关联分支**（例如 `if (a == 2) ...; if (b == 2) ...; if (a == b) ...`）。因此现代 CPU 会引入一个全局历史移位寄存器（GHR，记录最近 $k$ 条分支的 `T/N` 序列），把它和 `PC` 异或后去索引 PHT（即 **gshare 预测器**），乃至维护多张不同历史长度的表（**TAGE 预测器**），把通用基准测试的分支准确率硬生生推高到 **98%~99%**！

### 有效 CPI 定量公式

设程序中分支指令占比为 $f_b$，预测准确率为 $a$，猜错冲刷罚时为 $p$ 个周期（忽略其他停顿），则有效 CPI 为：

$$
\mathrm{CPI}_{\mathrm{eff}} = 1 + f_b \cdot (1 - a) \cdot p
$$

取分支占比 $f_b = 20\%$：
- 五段流水线（$p = 3$ 拍）：瞎猜 $a = 50\%$ 时 $\mathrm{CPI} = 1.300$；升至 $a = 95\%$ 时骤降至 **$1.030$**。
- 现代深流水线（$p = 15$ 拍）：即便准确率高达 $95\%$，$\mathrm{CPI} = 1 + 0.20 \times 0.05 \times 15 = \mathbf{1.150}$——那仅剩 5% 的误预测就吃掉了 15% 的算力！这解释了为什么现代 CPU 不惜砸下数 KB 面积去实现 TAGE 等顶级分支预测器。

## 完整可运行 C 程序：分支预测器与 CPI 对比仿真

```c
#include <stdio.h>
#include <stdint.h>

static void run_1bit(const char *name, const int *seq, int n, int init) {
    int state = init, miss = 0;
    printf("[1-bit %-10s] ", name);
    for (int i = 0; i < n; i++) {
        int pred = state, act = seq[i];
        int ok = (pred == act);
        if (!ok) miss++;
        printf("%c/%c%c ", pred ? 'T' : 'N', act ? 'T' : 'N', ok ? '+' : 'x');
        state = act;
    }
    printf(" => 误预测 %d/%d (%.1f%%)\n", miss, n, 100.0 * miss / n);
}

static void run_2bit(const char *name, const int *seq, int n, int init) {
    int state = init, miss = 0;
    printf("[2-bit %-10s] ", name);
    for (int i = 0; i < n; i++) {
        int pred = (state >= 2) ? 1 : 0, act = seq[i];
        int ok = (pred == act);
        if (!ok) miss++;
        printf("s%d:%c%c ", state, pred ? 'T' : 'N', ok ? '+' : 'x');
        if (act) state = (state < 3) ? state + 1 : 3;
        else     state = (state > 0) ? state - 1 : 0;
    }
    printf(" => 误预测 %d/%d (%.1f%%)\n", miss, n, 100.0 * miss / n);
}

int main(void) {
    /* 稳态 4 次循环序列：T,T,T,N 连续跑两轮 */
    const int loop_seq[] = {1, 1, 1, 0, 1, 1, 1, 0};
    puts("=== 稳态循环 (T,T,T,N) x 2 预测对比 (预测/实际 +=命中 x=猜错) ===");
    run_1bit("init T",  loop_seq, 8, 1);
    run_2bit("init ST", loop_seq, 8, 3);

    puts("\n=== 分支占比 f_b=20% 下的有效 CPI ===");
    const double acc[] = {0.50, 0.85, 0.95, 0.95};
    const int pen[]    = {3, 3, 3, 15};
    for (int i = 0; i < 4; i++) {
        double cpi = 1.0 + 0.20 * (1.0 - acc[i]) * pen[i];
        printf("准确率=%.0f%%  冲刷罚时=%2d 拍  =>  CPI_eff = %.3f\n",
               acc[i] * 100.0, pen[i], cpi);
    }
    return 0;
}
```

预期输出：

```text
=== 稳态循环 (T,T,T,N) x 2 预测对比 (预测/实际 +=命中 x=猜错) ===
[1-bit init T    ] T/T+ T/T+ T/T+ T/Nx N/Tx T/T+ T/T+ T/Nx  => 误预测 3/8 (37.5%)
[2-bit init ST   ] s3:T+ s3:T+ s3:T+ s3:Tx s2:T+ s3:T+ s3:T+ s3:Tx  => 误预测 2/8 (25.0%)

=== 分支占比 f_b=20% 下的有效 CPI ===
准确率=50%  冲刷罚时= 3 拍  =>  CPI_eff = 1.300
准确率=85%  冲刷罚时= 3 拍  =>  CPI_eff = 1.090
准确率=95%  冲刷罚时= 3 拍  =>  CPI_eff = 1.030
准确率=95%  冲刷罚时=15 拍  =>  CPI_eff = 1.150
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 写 `add x0, x1, x2` 后紧跟 `sub x3, x0, x4` 算出诡异非零结果 | 转发条件漏写 `rd != 0`，把本该丢弃的 `x0` 计算结果前递给了下条指令 | 所有前递与停顿检测方程一律强制 AND 上 `rd != 5'd0` |
| 连续两条指令都写 `x1`、第三条读 `x1`，结果读到了第一条的旧值 | `MEM/WB` 转发覆盖了更新的 `EX/MEM` 转发（优先级写反） | `else if` 结构确保 `EX/MEM` 永远优先于 `MEM/WB` |
| `sw x2, 4(x1)` 紧跟在 `lw x2, 0(x1)` 后面，存进内存的是旧值 | 以为 `sw` 只用 `rs1` 算地址而漏检 `rs2`（Store Data）；其实还需支持 MEM-to-MEM 转发或 Load-Use 停顿 | `UsesRs2` 必须包含 `sw` 与 `beq`；若无 MEM-to-MEM 旁路则统一停顿 1 拍 |
| `beq` 预测失败冲刷时，只清零 `IF/ID` 却忘了清零 `ID/EX` 或 `EX/MEM` | 取决于分支在哪一段解析——EX 段解析需冲刷 2 条（IF 和 ID），MEM 段则需冲刷 3 条 | 画清时空图，逐拍检查从解析级到 IF 之间的每一个段间寄存器 |
| 分支目标恰逢紧邻指令刚被 `IF` 取回，误把新 `PC` 也写丢 | 停顿 `PCWrite=0` 与冲刷 `PCSrc` 同时触发时的优先级错误 | 分支冲刷来自更老的指令，其优先级必须高于来自更年轻指令的 Load-Use 停顿 |

## 本章小结

- 五段流水线通过重叠执行将吞吐率提升至接近 $5\times$，但受段间寄存器开销和冒险制约，且不缩短单条指令绝对延迟。
- 哈佛 L1 I/D-Cache 与寄存器堆半周期读写消除结构冒险；`rd` 和控制信号必须随段间寄存器同步右移至 WB。
- EX/MEM 与 MEM/WB 前递零代价解决绝大部分 RAW 冒险（切记 `rd != 0` 与 EX 优先）；唯有 Load-Use 必须停顿 1 拍气泡再接 MEM→EX 转发。
- 两位饱和计数器用“滞后双错翻面”把稳态循环误预测率减半，配合 BHT + BTB 可实现零气泡跳转。

即使做到了极致的五段流水线，理想 IPC（每拍指令数）也被锁死在 **1.0**。下一章（第 6 章）我们将冲破标量天花板，深入**超标量乱序执行（Tomasulo + ROB 精确异常）、功耗墙与 SIMD 向量化**，看看现代 CPU 如何在每周期里同时吞下 4~8 条指令！

## 动手练习与思考题

**练习 1（手画冒险与气泡追踪）**：对下列 RV32I 序列（假设支持完整 EX/MEM 与 MEM/WB 前递、无分支、寄存器堆前半写后半读），请逐条指出存在的所有数据冒险类型、靠哪条前递路径解决，以及一共需要多少个 Load-Use 停顿气泡和总时钟周期数：
```asm
1: lw   x2, 0(x1)
2: lw   x3, 4(x1)
3: add  x4, x2, x3
4: sw   x4, 8(x1)
5: sub  x5, x2, x3
```

<details>
<summary>参考答案与解题思路</summary>

1. 逐对分析 RAW 依赖：
   - `(1)→(3)` 对 `x2`：中间隔了 `(2)`，当 `(3)` 进 EX 时 `(1)` 在 MEM/WB → 走 **MEM→EX 前递，0 气泡**。
   - `(2)→(3)` 对 `x3`：紧邻的 **Load-Use 冒险** → 强制插入 **1 个气泡**！停顿后 `(3)` 进 EX 时 `(2)` 在 MEM/WB → 走 **MEM→EX 前递**。
   - `(3)→(4)` 对 `x4`：紧邻 R-type→`sw`，走 **EX→EX 前递，0 气泡**（或若无 Store Data EX 前递则走 MEM→MEM）。
   - `(1)→(5)`、`(2)→(5)` 对 `x2, x3`：均早在 WB 完成写入寄存器堆（`lw` 在 C5/C6 写完，`(5)` 在 C7 才进 ID），直接读寄存器堆即可！
2. 总时钟周期数：5 条指令 + 4 拍排空 + 1 拍气泡 = **10 个周期**（`lw1` C1~C5，`lw2` C2~C6，`add` C3~C8，`sw` C4~C9，`sub` C6~C10——注：气泡使 `add` 推迟 1 拍，连带 `sw` 在 ID 等 1 拍、`sub` 在 IF 等 1 拍！）。

</details>

**练习 2（双冒险优先级校验）**：执行如下三条连续指令时，当第 3 条指令 `sub` 进入 EX 段，请写出 `FwdA` 单元同时看到的 `EX/MEM` 与 `MEM/WB` 字段值，并解释如果漏写 $\neg \mathrm{FwdA}_{\mathrm{EX}}$ 项会发生什么灾难。
```asm
add x1, x2, x3   ; 产生 x1 = 10
add x1, x4, x5   ; 产生 x1 = 20
sub x6, x1, x7   ; 应算出 20 - x7
```

<details>
<summary>参考答案与解题思路</summary>

当 `sub` 进入 EX 段时：
- `EX/MEM` 保存的是第 2 条指令（`rd=x1, RegWrite=1, aluRes=20`）。
- `MEM/WB` 保存的是第 1 条指令（`rd=x1, RegWrite=1, aluRes=10`）。

两者同时命中 `rd == ID/EX.rs1 (x1)`！如果漏写 $\neg \mathrm{FwdA}_{\mathrm{EX}}$ 且电路用后执行的 `if` 覆盖先执行的 `if`（例如先判断 EX/MEM 再判断 MEM/WB），就会把第 1 条的过期值 `10` 送进 ALU，算出完全错误的 `10 - x7`！必须让 `EX/MEM` 拥有绝对最高优先级。

</details>

**练习 3（把 `beq` 提前到 ID 段解析的利弊）**：教科书常把 `beq` 的相等比较器从 EX 段提前到 ID 段（只增加 1 拍冲刷代价而非 2~3 拍）。请分析这对数据冒险和主频 $f_{\max}$ 会带来哪些新代价？

<details>
<summary>参考答案与解题思路</summary>

1. **新数据冒险（Load-Use 加倍）**：如果 `beq` 前紧跟一条 `add`（需要结果），`add` 在 EX 结束才有结果，而 `beq` 在 ID 就要比，必须停顿 **1 拍**（再加 ID 前递）；如果前紧跟一条 `lw`，甚至要被迫停顿 **2 拍**（直到 MEM 结束）！
2. **拖慢主频**：ID 段原本只需读寄存器堆（约 100 ps），现在串行加上“前递 MUX + 32 位相等比较器 + `PCSrc` MUX”，很可能成为整条流水线的新关键路径！现代高性能 CPU 因此通常维持 EX 段解析，靠高精度分支预测器来隐藏冲刷罚时。

</details>
