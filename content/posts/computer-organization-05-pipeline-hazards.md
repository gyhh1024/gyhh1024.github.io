---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 5
series_title: 计算机组成原理
tags: [计算机组成原理, 五段流水线, 数据冒险, 转发, 分支预测, BTB]
title: 计算机组成原理 05 · 五段流水线、冒险转发与分支预测
summary: 把五段流水线落到能跑、能查、能答题：看懂段间寄存器与转发旁路，算清 Load-Use 气泡与分支误预测账本，用 C 仿真预测器、用 perf 定位瓶颈，面试能讲清 CPI 与取舍。
---

## 本章目标与前置知识

第 4 章的多周期 CPU 把指令拆成了 5 个步骤，却让 4/5 的硬件在每个周期里闲置晒太阳。**流水线（Pipelining）**借用了汽车装配厂的智慧：不同指令同时占据取指、译码、执行、访存、写回五个工位，每拍同时完工一条指令，把吞吐率拉升近 5 倍。学完本章，你应当能够：

- 能画出经典五段流水线，说清 `IF/ID`、`ID/EX`、`EX/MEM`、`MEM/WB` 四个段间寄存器各锁存什么，以及目的寄存器号 `rd` 为什么必须跟着指令一路漂到 WB。
- 能拿一段 RV32I 汇编，逐条标出 RAW/WAR/WAW，判断哪条依赖靠转发解决、哪条必须插 1 拍 Load-Use 气泡。
- 能写一个几十行的分支预测与 CPI 估算脚本，解释 1-bit 和 2-bit 饱和计数器在循环边界上的差别。
- 能定位“`x0` 被前递成脏值”“EX/MEM 优先级写反”“分支冲刷漏级”“停顿与冲刷同时触发”等典型流水线 bug。
- 能在 Linux 上结合 `perf`、`objdump`、`llvm-mca` 和自写模拟器，判断分支误预测、依赖链是不是瓶颈，以及优化值不值得做。
- 面试能讲清：流水线为什么不降低单条指令延迟、转发的能力边界、Load-Use 为什么停 1 拍、精确异常怎么保证、深流水线的代价。

**前置知识**：第 4 章的 RV32I 单周期/多周期数据通路与主控信号；会读 RISC-V 汇编、写过 C 或 Python 脚本会更顺。

## 程序员视角：这章用在哪

写业务代码时你很少直接“设计流水线”，但流水线的后果天天在你代码里收账。`if` 不是免费的：循环里一个按随机数据跳转的 `if (arr[i] >= 128)`，可能每几个元素就让 CPU 猜错一次，付出十几个周期的冲刷代价。金融行情分发、游戏物理与渲染、数据库扫描、日志过滤、JSON 解析这些热路径，数据是否有序、分支是否可预测，常常直接决定吞吐。你不需要改成手写汇编，但要能看懂 `perf stat` 里的 `branches`、`branch-misses`，知道什么时候该考虑无分支写法、查表或先排序再处理。

再往上走一层，是性能分析与面试。`perf` 看整体账本，`objdump` 看编译器到底生成了跳转还是条件传送，`llvm-mca` 可以静态估算一段汇编的吞吐瓶颈；嵌入式同学则关心流水线深度、中断响应和最坏执行时间（WCET），不能只按平均 CPI 估。面试里“流水线为什么快但不缩短延迟”“转发能解决所有数据依赖吗”“分支预测错了会怎样”“为什么 L1 要分 I-Cache 和 D-Cache”都是高频题，答得出来，说明你知道硬件的能力边界，而不是只会背概念。

可以先跳过的细节：逐比特的 Verilog 控制逻辑、精确异常在各特权级下的具体保存恢复流程、TAGE 预测器的表结构。第一轮只需掌握数据通路、转发/停顿的判定、分支预测的账本和排错方式；这些长推导都收在折叠块里，想深入再展开。本章所有代码都可以直接运行，建议边跑边改。

- **后端/基础设施**：网关路由、风控规则、序列化/反序列化热路径里，数据分布随机的分支往往比锁和网络更贵；无分支、查表、批量排序是常见优化。
- **客户端/图形/音视频**：像素循环、采样与编解码循环对分支和依赖链极其敏感；自动向量化失败时，先检查循环内分支和指针别名。
- **嵌入式/实时**：中断延迟、流水线冲刷、WCET 估算都绕不开流水线；实时约束下“平均快”不等于“最坏情况可接受”。
- **面试**：体系结构、嵌入式、性能优化岗位必问；通用后端也常问“为什么有序数据比乱序数据快”“`if` 和 `switch` 谁快”。
- **可以先跳过**：TAGE 索引细节、异常向量表的具体寄存器约定；先会算账、会看证据。

## 流水线的本质：用时间换吞吐率

回到装配厂的比喻：一条 5 工位的流水线，第一件产品花 5 拍走完全部工位，之后每拍都有一件成品下线。执行 5 条互不依赖的指令，总共要 5 + 5 - 1 = 9 拍，而不是 25 拍。这就是流水线的核心收益：**提升吞吐率（throughput），而不是缩短单条指令的延迟（latency）**。

把流水线切深，单条指令反而更慢。假设第 4 章单周期 `lw` 要 840 ps，切成 5 段并给每段加 20 ps 的寄存器开销后，单拍变成 220 ps，一条 `lw` 从头走到尾要 5 × 220 = 1100 ps。它变慢了，但系统每 220 ps 就能吞吐一条指令。用 `n` 条指令的加速比来看更直观：

| 指令数 `n` | 总拍数（5 段） | 理想加速比 |
| :---: | :---: | :---: |
| 10 | 14 | 3.57× |
| 100 | 104 | 4.81× |
| 1000 | 1004 | 4.98× |

两条物理真相决定了流水线不能无限加深：

1. **单条指令延迟会上升**：段间触发器要时间，单拍变长后，一条指令走完所有级的总延迟反而增加。
2. **寄存器开销和分支冲刷越来越贵**：奔腾 4 曾把流水线做到 31 级，结果抢频率的收益被误预测冲刷和触发器开销吃光。段间不均衡、`t_reg` 占比、分支罚时，共同限制了最大深度。

<details>
<summary>数学推导（可选看）：k 段流水线的加速比与寄存器开销</summary>

设单周期执行一条指令耗时 $T_{\mathrm{single}}$，切成 $k$ 段、每段插入触发器开销 $t_{\mathrm{reg}}$ 后，流水线周期为：

$$
T_{\mathrm{pipe}}=\frac{T_{\mathrm{single}}}{k}+t_{\mathrm{reg}}
$$

执行 $n$ 条互不依赖的指令：第一条要 $k$ 拍填满流水线，此后每拍完成一条，总拍数为 $k+n-1$。因此加速比为：

$$
S(k,n)=\frac{n\cdot T_{\mathrm{single}}}{(k+n-1)\cdot T_{\mathrm{pipe}}}
=\frac{n\cdot T_{\mathrm{single}}}{(k+n-1)\left(T_{\mathrm{single}}/k+t_{\mathrm{reg}}\right)}
$$

忽略 $t_{\mathrm{reg}}$ 时化简为：

$$
S(k,n)=\frac{k\cdot n}{k+n-1}\xrightarrow{n\to\infty}k
$$

代入 $k=5$：$n=10$ 得 $3.57\times$，$n=100$ 得 $4.81\times$，$n=1000$ 得 $4.98\times$。若计入 $t_{\mathrm{reg}}$，分母多出一项 $(k+n-1)t_{\mathrm{reg}}$，深流水线的收益会更快饱和。

**单条延迟的账**：$T_{\mathrm{single}}=840\,\text{ps}$、$k=5$、$t_{\mathrm{reg}}=20\,\text{ps}$ 时，$T_{\mathrm{pipe}}=840/5+20=188+20=220\,\text{ps}$；一条 `lw` 要走 $5\times220=1100\,\text{ps}$，确实比单周期慢。但稳态吞吐从每 $840\,\text{ps}$ 一条变成每 $220\,\text{ps}$ 一条。

注意这仍是理想模型：真实分段的耗时由最慢一段决定，且各段很难完全均衡，所以 $T_{\mathrm{single}}/k$ 只是下界，不是可实现的平均值。

</details>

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

<details>
<summary>数学推导（可选看）：段间寄存器位宽与载荷清单</summary>

下面按 RV32I 五段流水线做一次位宽账本，写 Verilog 或模拟器时可以直接对照。位宽是**实现估算**，具体项目会按“分支提前解析、是否带异常标记、是否带 CSR 数据”增减：

- **`IF/ID`**：`PC` 32 + `PC+4` 32 + `inst` 32 = **96 bit**；译码在 ID 做，所以控制信号在这里还不产生。
- **`ID/EX`**：`PC` 32 + `rd1` 32 + `rd2` 32 + `imm` 32 + `rs1` 5 + `rs2` 5 + `rd` 5 + `EX`(4) + `M`(3) + `WB`(2) = $32\times4+5\times3+9=152$ bit。
- **`EX/MEM`**：`branch_target` 32 + `Zero` 1 + `ALU_res` 32 + `rd2_fwd` 32 + `rd` 5 + `M`(3) + `WB`(2) = **107 bit**。
- **`MEM/WB`**：`ALU_res` 32 + `mem_data` 32 + `rd` 5 + `WB`(`RegWrite`、`MemtoReg`) = **71 bit**。

为什么 `ID/EX` 要特意多存 `rs1`、`rs2` 两个 5 位字段？因为它们要供下一拍 EX 段的 Forwarding Unit 做源操作数碰撞检测；没有它们，前递单元根本不知道当前 ALU 要读谁。同理，`rd` 必须一路出现在 `ID/EX`、`EX/MEM`、`MEM/WB` 中，否则到了 WB 段就会读错目的寄存器。

</details>

> [!IMPORTANT]
> **新手最容易踩的致命连线 bug**：WB 阶段写回寄存器时，目的寄存器编号 `rd` 绝不能从 `IF/ID` 里读！当第一条指令到达 WB 时，后面已经跟进了 3 条完全不同的指令，`IF/ID` 里的 `inst[11:7]` 早就是第 4 条指令的 `rd` 了。**必须把 `rd` 连同 `RegWrite`、`MemtoReg` 一起装进 `ID/EX → EX/MEM → MEM/WB` 一路护送到 WB 段。**

下表给出一份精确到比特位的**四大段间寄存器载荷清单**（RV32I 五段流水线，含完整前递与分支支持）。写模拟器或 Verilog 时对照这张表，能保证一根线不漏：

| 段间寄存器 | 必须锁存的数据信号 | 控制信号载荷 | 估算总位宽 |
| :---: | --- | --- | :---: |
| `IF/ID` | `PC` (32), `PC+4` (32), `inst` (32) | 无（译码在 ID 进行） | **96 bit** |
| `ID/EX` | `PC` (32), `rd1` (32), `rd2` (32), `imm` (32), `rs1` (5), `rs2` (5), `rd` (5) | `EX` (4) + `M` (3) + `WB` (2) | **152 bit** |
| `EX/MEM` | `branch_target` (32), `Zero` (1), `ALU_res` (32), `rd2_fwd` (32), `rd` (5) | `M` (3) + `WB` (2) | **107 bit** |
| `MEM/WB` | `ALU_res` (32), `mem_data` (32), `rd` (5) | `WB` (`RegWrite`, `MemtoReg`, 2) | **71 bit** |

如果你在写 RTL 或周期精确模拟器，建议在每级加一条断言：`MEM/WB.rd == 0` 时禁止写回、`RegWrite` 为真时 `rd` 与指令编码一致。这类断言能把“信号传错级”的问题在仿真一开始就抓出来，而不是等最终寄存器值出错再倒查。

## 三大流水线冒险详解

流水线跑起多条指令后，三大**冒险（Hazards）**会阻止它每拍顺利吐出一条指令。按“硬件资源、数据依赖、控制流”三类来认，基本不会漏。

### 1. 结构冒险（Structural Hazard）——硬件抢座位

同一周期内两条指令试图使用同一块物理部件。经典五段流水线里有两个冲突点：

- **存储器争抢**：第 1 条指令在 MEM 段读写数据，同时第 4 条指令在 IF 段取指令。现代 CPU 的标准解法是**修正的哈佛架构**——片内 L1 Cache 物理分裂为独立的 **L1 I-Cache** 与 **L1 D-Cache**（共享底层的统一 L2/L3 与 DRAM）。
- **寄存器堆读写争抢**：第 1 条指令在 WB 段写回，同时第 4 条指令在 ID 段读源寄存器。解法是**前半个时钟周期执行写，后半个时钟周期执行读**（或硬件写穿透 Bypass），同拍内新值直达读口，零停顿化解。

在写模拟器时，这两条对应两个必须显式处理的顺序：WB 写回要先于 ID 读寄存器执行；取指和访存要分开看，不能假设它们同时读同一块存储。

### 2. 数据冒险（Data Hazard）——数据还没算完就急着用

指令间存在三种数据依赖关系。按序五段流水线里只有 RAW 会真正卡住，WAR/WAW 要到第 6 章乱序执行时才会作妖：

- **RAW（Read After Write，写后读，真依赖）**：后条指令读取前条指令尚未写回的寄存器（例如 `add x3, x1, x2; sub x4, x3, x5`）。
- **WAR（Write After Read，读后写，反依赖）**：后条覆盖前条尚未读走的寄存器（名字冲突）。
- **WAW（Write After Write，写后写，输出依赖）**：两条指令写同一目的寄存器（名字冲突）。

#### 转发（Forwarding / Bypassing）：结果不用等写回

观察一个关键事实：`add x3, x1, x2` 在 **EX 段结束瞬间**就已经算出了 `x3` 的新值，根本没必要等它走到 WB。转发单元只需把最新值直接送回下一条指令的 ALU 输入端，就能做到 **0 周期停顿**。

主流程先记住结论表，具体判定方程收在后面的折叠块里：

| 场景 | 结果最新在哪 | 处理方式 | 代价 |
| --- | --- | --- | --- |
| 相邻 ALU → ALU | `EX/MEM` | `EX/MEM → EX` 旁路 | 0 拍 |
| 隔一条指令 | `MEM/WB` | `MEM/WB → EX` 旁路 | 0 拍 |
| 相邻 `lw` → 使用其结果的指令 | `MEM` 段结束才拿到 | 先停 1 拍，再 `MEM/WB → EX` | 1 拍 |
| 相隔 ≥2 条，且前条已走完 WB | 寄存器堆 | 正常读 | 0 拍 |

转发单元只做一件事：当前 EX 段指令要读的源寄存器，恰好是前面还没写回的指令要写的寄存器，就把离它最近的那份新值送进 ALU。这里有三颗价值千金的细节，也是面试常问：

- **必须检查 `rd != 0`**：`x0` 语义上恒为 0。如果 `add x0, x1, x2` 把 `RegWrite` 置 1，转发单元却没屏蔽 `rd == 0`，下一条读 `x0` 的指令会被前递进一个非零脏值。
- **必须让 `EX/MEM` 优先于 `MEM/WB`**：连续两次改写 `x1` 时，第三条指令进 EX 的那一拍，`EX/MEM` 和 `MEM/WB` 可能同时命中 `x1`。必须取更年轻的那份（`EX/MEM`），否则会拿到旧值。
- **`rs2` 的使用要按指令类型判断**：`sw` 的写数据、`beq` 的比较数都来自 `rs2`，漏掉它们就会出现“存进旧值”或“分支比较用旧值”。

<details>
<summary>数学推导（可选看）：转发与停顿的布尔方程、优先级和 rd != 0 的反例</summary>

设当前处于 EX 段的指令源寄存器为 `ID/EX.rs1` 与 `ID/EX.rs2`。转发单元（Forwarding Unit）给出严格的控制判定：

1. **EX-to-EX 转发（相邻指令，优先级最高，编码 `10`）**：

$$
\mathrm{FwdA}_{\mathrm{EX}} = \mathrm{EX/MEM.RegWrite} \;\land\; (\mathrm{EX/MEM.rd} \ne 0) \;\land\; (\mathrm{EX/MEM.rd} = \mathrm{ID/EX.rs1})
$$

2. **MEM-to-EX 转发（相隔一条指令，编码 `01`）**：

$$
\mathrm{FwdA}_{\mathrm{MEM}} = \mathrm{MEM/WB.RegWrite} \;\land\; (\mathrm{MEM/WB.rd} \ne 0) \;\land\; \neg \mathrm{FwdA}_{\mathrm{EX}} \;\land\; (\mathrm{MEM/WB.rd} = \mathrm{ID/EX.rs1})
$$

操作数 B 的 `FwdB` 方程完全对称，只需把 `rs1` 换成 `rs2`。

**为什么 `rd != 0` 不能省**：`add x0, x1, x2` 的 `RegWrite = 1`，但 `x0` 的架构语义恒为 0。如果前递条件不屏蔽 `rd == 0`，紧随其后的 `sub x3, x0, x4` 会把 `x1+x2` 当作 `x0`，算出完全错误的结果。寄存器的写回路径同样要屏蔽 `rd == 0`，两处都要。

**为什么必须加 `¬FwdA_EX`**：考虑连续三次改写 `x1`：`add x1, ...; add x1, ...; sub x4, x1, x2`。当 `sub` 进 EX 时，`EX/MEM` 存的是第 2 条指令的新值，`MEM/WB` 存的是第 1 条指令的旧值，两者同时满足 `rd == x1`。若电路用 `if` 顺序覆盖，后判断的 `MEM/WB` 会把旧值写进 ALU 输入，结果变成“第 1 条 + 第 2 条”的混合。实际实现中要么用优先级编码器，要么写 `else if` 让 `EX/MEM` 永远优先。

**冒险检测单元（Hazard Detection Unit）**站在 ID 段，盯住正处于 EX 段的那条指令是否要读内存：

$$
\mathrm{Stall} = \mathrm{ID/EX.MemRead} \;\land\; (\mathrm{ID/EX.rd} \ne 0) \;\land\; \Bigl((\mathrm{ID/EX.rd} = \mathrm{IF/ID.rs1}) \;\lor\; (\mathrm{UsesRs2} \land \mathrm{ID/EX.rd} = \mathrm{IF/ID.rs2})\Bigr)
$$

其中 `UsesRs2` 必须包含 `sw` 与 `beq`。`Stall = 1` 时，硬件执行三个协同动作：`PCWrite = 0`（冻结 PC）；`IF/ID.Write = 0`（冻结 IF/ID，让消费者原地重做 ID）；把送入 `ID/EX` 的控制信号（`RegWrite`、`MemWrite`、`MemRead`、`Branch`）全部清零，向 EX 注入一个无害的**气泡（Bubble / NOP）**。

**为什么 Load-Use 必须停 1 拍**：看时间轴——`lw x2, 0(x1)` 的 MEM 在 C4，数据要到 C4 结束才被锁进 `MEM/WB`；而紧随其后的 `add x3, x2, x10` 若不停顿，会在 C4 开头就进 EX，需要 C4 开头就拿到 `x2`，信号不能时光倒流。停 1 拍后，`add` 改到 C5 进 EX，此时 `lw` 的结果正好在 `MEM/WB` 里，可以走 `MEM/WB → EX`。这就是“1 拍气泡”的全部来源：不是转发电路不够快，而是生产时间晚于消费时间。

**优先级**：如果同一拍既收到更老指令的分支冲刷，又检测到更年轻指令的 Load-Use 停顿，分支冲刷优先——更老的指令已经决定控制流，年轻指令的错误路径连同停顿一起作废，否则 `PC` 会被新的错误路径覆盖。

</details>

#### Load-Use 冒险：物理上无法靠转发消除的 1 拍气泡

如果前一条指令是 **`lw x2, 0(x1)`**，紧接着就是 `add x3, x2, x10`，转发就彻底失灵了——`lw` 读出的内存数据直到 **MEM 段结束**才拿到，而紧跟其后的 `add` 在**同一个周期的 EX 段开头**就需要 `x2`。**信号不能时光倒流**。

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

一旦 $\mathrm{Stall} = 1$，硬件立刻执行三个协同动作：

1. `PCWrite = 0`（冻结 PC，下拍继续取同一条指令）。
2. `IF/ID.Write = 0`（冻结 `IF/ID`，让 `add` 原地重做一次 ID）。
3. 将送入 `ID/EX` 的控制信号（`RegWrite`, `MemWrite`, `MemRead`, `Branch`）全部清零，向 EX 段注入一个无害的**气泡（Bubble / NOP）**。

下一拍 `lw` 进入 MEM 拿到数据，被推迟一拍的 `add` 进 EX 时，刚好通过 **MEM-to-EX 前递**接走最新数据，化险为夷。在更宽、更深的现代微架构里，可以用专门的 load-to-use 旁路或数据对齐逻辑缩短这段延迟，但“加载结果不能早于 MEM 结束”这一因果顺序不会消失，通常仍有非零的 load-use 延迟。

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

一分钱硬件没多花，仅仅挪动了一行无关的 `lw t4, 8(s0)` 的位置，就把这段代码的稳态吞吐耗时从 **9 拍**压至 **7 拍**（不计末尾 4 拍排空），直接提速约 **28.6%**。这正是现代编译器 `-O2` 优化阶段里 Instruction Scheduler 的看家本领。

这也是写 C 代码时值得养成的习惯：把长延迟的加载尽量提前、把互不依赖的计算交错开、让编译器有东西可填。`-O2` 会做一部分，但跨函数、跨指针别名的场景它未必敢动，这时手动调整循环结构、把只读数据放成 `const`/`restrict`、拆循环，往往比“再调高优化等级”有效。

#### 精确异常：乱序之前先保证不乱套

假设同一个周期里，处于 MEM 段的较老指令 `lw` 发生了**缺页异常**，而处于 EX 段的较年轻指令 `add` 刚算完，处于 IF 段的更年轻指令又遇到了**非法指令**。硬件绝不能在异常冒出来的瞬间就立刻冲去执行异常处理程序——否则“更年轻的异常会抢在更老的异常前面被响应”，现场彻底乱套。

标准五段流水线的解法是：给 `ID/EX`、`EX/MEM`、`MEM/WB` 各自挂上一个微小的 `exc_code` 异常标记字段，各段只负责**登记而不中断**；直到指令排着队走到 **MEM/WB 边界（提交点）**时，硬件才检查最老的那条指令是否带伤。如果是，立刻清空比它年轻的所有流水线级、把它的 `PC` 存入 `mepc`、跳转到操作系统异常向量。这样操作系统看到的现场，就像严格按程序顺序执行、刚好停在出错指令门口一样，这就是**精确异常（Precise Exception）**。

面试里常追问“为什么需要精确异常”：因为操作系统要能修复现场后重新执行出错指令，或者打印出可信的寄存器状态；如果更年轻的指令已经改写了寄存器或内存，恢复就无从谈起。五段按序流水线靠“异常随指令走、到提交点再响应”实现，乱序处理器则靠第 6 章的 ROB 实现——思想一致，都是把“执行”和“提交”分开。

### 3. 控制冒险（Control Hazard）与分支预测

当 `beq` 进入 IF 段时，真正的跳转决定与目标地址要等到 **EX 段**（或提前到 ID 段加专用比较器）才知道。这中间已经误取进流水线的 1~3 条指令（五段在 EX 解析时是 2 条；提前到 ID 或拖到 MEM 分别是 1 条或 3 条）若猜错了方向，必须全部**冲刷（Flush）**成 NOP——这就是现代深流水线处理器（冲刷代价可达 15~20 拍）最凶残的性能杀手。

**分支预测（Branch Prediction）**分三个层级进化：

1. **静态预测**：零硬件状态，例如 `Always Not Taken`（总猜不跳，仅顺着 `PC+4` 取指），或 **BTFN（Backward Taken, Forward Not Taken）**——向低地址跳多半是循环回边，猜跳；向高地址跳多半是 `if` 跳出，猜不跳。
2. **动态预测——一位 vs 两位饱和计数器**：
   - **1-bit 预测器**（记上次结果）：遇到一个 4 次循环（行为序列 `T, T, T, N`），**每次出循环猜错 1 次，下次再进循环又被刚才的 `N` 骗错 1 次**——稳态每轮固定错 2 次。
   - **2-bit 饱和计数器（Bimodal）**：维护 4 个状态——强不跳 `00 (SN)`、弱不跳 `01 (WN)`、弱跳 `10 (WT)`、强跳 `11 (ST)`。**必须连续错两次才会翻面**。在稳定循环 `T, T, T, N` 中，出循环仅从 `ST` 退到 `WT`，下次进循环依然准确预测 `T` 并回到 `ST`，误预测次数直接减半。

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

用本章后面的 C 程序实际跑两轮 `T,T,T,N`，结果与上面的分析一致：

| 预测器 | 8 次分支的误预测 | 稳态每轮误预测 | 关键原因 |
| :---: | :---: | :---: | --- |
| 1-bit（初值 T） | 3/8 | 2 次 | 出循环错一次；再进循环时仍按上次的 N 预测 |
| 2-bit（初值 ST） | 2/8 | 1 次 | 出循环 `ST→WT`；再进循环猜 T 正确，回到 `ST` |

3. **BHT 与 BTB 协同**：光猜“跳还是不跳”还不够——在 IF 阶段，连指令本身是不是分支、要跳到哪儿都还不知道。所以硬件配备两张小型 SRAM 表：
   - **BHT（Branch History Table / PHT）**：用 `PC` 低位索引，存储该分支的 2-bit 饱和计数器（决定**方向**）。
   - **BTB（Branch Target Buffer）**：以 `PC` 作为 Tag 的高速小缓存，存储已见分支的跳转**目标地址**。一旦命中 BTB 且 BHT 预测 `T`，IF 段下一拍立刻直扑目标地址，实现**零气泡分支（0-cycle taken branch）**。
4. **更进一步的关联预测与 TAGE**：局部 2-bit 计数器只看“这条分支自己过去的历史”，但真实程序里往往存在**强关联分支**（例如 `if (a == 2) ...; if (b == 2) ...; if (a == b) ...`）。因此现代 CPU 会引入全局历史移位寄存器（GHR，记录最近若干条分支的 `T/N` 序列），把它和 `PC` 异或后去索引 PHT（即 **gshare 预测器**），乃至维护多张不同历史长度的表（**TAGE 预测器**），把通用基准测试的分支准确率推高到 **98%~99%**。

<details>
<summary>数学推导（可选看）：1-bit 与 2-bit 的循环边界行为、饱和计数器转移和 gshare 索引</summary>

**1-bit 的状态机**只有一个状态位 `S`，预测值就是 `S`，观测到实际结果后 `S ← outcome`。

对序列 `T, T, T, N` 连续两轮、初值 `S = T`：

| 轮次 | 位置 | 实际 | 预测 | 是否错 | 新状态 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 1 | 1–3 | T | T | 命中 | T |
| 1 | 4 | N | T | 错 | N |
| 2 | 1 | T | N | 错 | T |
| 2 | 2–3 | T | T | 命中 | T |
| 2 | 4 | N | T | 错 | N |

稳态每轮在第 4 个位置错一次、下一轮第 1 个位置再错一次，共 2 次。一个很自然的改进是“上次错了一次，不代表这次还会错”，这就是 2-bit 计数器的动机。

**2-bit 饱和计数器**有四个状态：

| 状态编码 | 名称 | 预测 | 收到 `T` 后 | 收到 `N` 后 |
| :---: | :---: | :---: | :---: | :---: |
| `11` | ST（强跳） | T | `11` | `10` |
| `10` | WT（弱跳） | T | `11` | `01` |
| `01` | WN（弱不跳） | N | `10` | `00` |
| `00` | SN（强不跳） | N | `01` | `00` |

预测规则是“最高位为 1 就猜 T”（即状态码 ≥ 2）。对同样的 `T,T,T,N` 序列、初值 `ST`：前三个 T 保持在 `ST`；第一个 N 只把它打到 `WT`（仍预测 T，错 1 次）；下一轮第一个 T 直接推回 `ST`（预测 T，命中）。因此稳态每轮只错 1 次。代价是多 1 bit 状态、需要更多训练；对于分支模式频繁翻转的程序，2-bit 也可能比 1-bit 更慢地跟上新方向。

**gshare 的简化索引**：设取分支指令的 PC 低位为 $P$，全局历史寄存器为 $G$，表项索引可以写成

$$
\mathrm{idx} = P \oplus G
$$

这样“同一条分支 + 相同历史”映射到同一表项，能学到分支之间的相关性。真实实现还会对 PC 做哈希/折叠、加 Tag 做别名保护、用多张不同历史长度的表（TAGE）并按最长匹配选择，不能简单等同于“PC 异或历史就万事大吉”。这也是为什么面试里更适合讲“用全局历史增加上下文”而不是背某个具体索引公式。

</details>

### 有效 CPI：把误预测折算成时间

设程序中分支指令占比为 `f_b`，预测准确率为 `a`，猜错冲刷罚时为 `p` 个周期（忽略其他停顿），则有效 CPI 为：

$$
\mathrm{CPI}_{\mathrm{eff}} = 1 + f_b \cdot (1 - a) \cdot p
$$

取分支占比 `f_b = 20%`，不同组合的账面如下：

| 预测准确率 `a` | 冲刷罚时 `p` | 有效 CPI | 相对理想 CPI=1 的损失 |
| :---: | :---: | :---: | :---: |
| 50% | 3 拍 | 1.300 | +30.0% |
| 85% | 3 拍 | 1.090 | +9.0% |
| 95% | 3 拍 | 1.030 | +3.0% |
| 95% | 15 拍 | 1.150 | +15.0% |

五段流水线（`p = 3`）里，把准确率从 50% 提到 95%，CPI 从 1.300 降到 1.030，几乎榨干分支损失；但现代深流水线（`p = 15`）即使准确率 95%，那 5% 的误预测仍吃掉 15% 的算力。这解释了为什么现代 CPU 不惜砸下数 KB 面积去实现 TAGE 等顶级分支预测器，也解释了为什么“无分支化”在随机数据上收益巨大。

<details>
<summary>数学推导（可选看）：CPI 账本的期望值推导与“分支占比”的陷阱</summary>

按每条指令结算期望停顿：程序有 $N$ 条指令，其中 $f_b N$ 条分支；准确率为 $a$，则误预测的期望次数为 $(1-a) f_b N$。每次误预测带来 $p$ 拍额外停顿，总周期数为

$$
T = N + (1-a) f_b N \cdot p
$$

两边除以指令数 $N$，得到

$$
\mathrm{CPI}_{\mathrm{eff}} = 1 + f_b (1-a) p
$$

这只计算了分支误预测这一项。完整 CPI 还应加上 Load-Use 气泡、其他数据停顿、Cache 缺失、结构冲突等，写成

$$
\mathrm{CPI} = 1 + \mathrm{CPI}_{\mathrm{stall}} + \mathrm{CPI}_{\mathrm{branch}} + \mathrm{CPI}_{\mathrm{cache}}
$$

其中各项可以叠加近似；如果多种停顿会在同一拍重叠，实际值会小于简单相加。

**“分支占比”有两个口径**：$f_b$ 是分支指令占总指令数的比例（per-instruction），不是分支指令占“总执行时间”的比例。`perf stat` 的 `branches` 与 `instructions` 相除可以得到近似 $f_b$，`branch-misses / branches` 给出误预测率，但 `p` 不能直接从 `perf` 读出，需要结合微架构的分支解析位置或用微基准测量。因此用公式估算可以判断量级，不能替代实测。

**举一反例**：若分支占比只有 2%，即使误预测率 20%、罚时 15 拍，CPI 也只增加 0.06；此时把精力放在分支优化上，收益远不如解决一处 Cache 缺失或锁竞争。反过来，分支占比 25% 的解析器热循环，误预测率从 10% 降到 2% 就能省下可观的周期。

</details>

## 完整可运行 C 程序：分支预测器与 CPI 对比仿真

下面的 C 程序把一套 1-bit、一套 2-bit 预测器放在同一段 `T,T,T,N` 循环上跑，并打印不同准确率/罚时下的有效 CPI。它只用标准 C 库，可以直接与本章的表格对照：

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

编译并运行：

```bash
gcc -O2 ch05.c -o ch05 && ./ch05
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

盯着输出里的 `s3`、`s2` 就能读懂 2-bit 的行为：前三个 `T` 把状态焊在 `s3`；第一次 `N` 只降到 `s2`（仍然预测 T，记为 `Tx`）；下一次 `T` 把状态推回 `s3`。这就是“多错一次才翻面”的工程价值。

## 面试高频与速查

**Q：流水线为什么能提高吞吐，却不缩短单条指令延迟？**
A：多条指令重叠在不同工位，稳态每拍完成一条，所以吞吐上升；但单条指令仍要走完所有级，且段间寄存器带来额外开销，单拍变长，延迟通常反而增加。回答时先区分 throughput 与 latency。

**Q：转发能解决所有 RAW 吗？Load-Use 为什么必须停？**
A：不能。ALU 结果在 EX 结束就可用，可 `EX/MEM → EX` 或 `MEM/WB → EX`；加载结果要等 MEM 结束，紧邻消费者在同一个周期开头就要用，只能停 1 拍再 `MEM/WB → EX`。更远的依赖等写回后从寄存器堆读。

**Q：为什么前递方程一定要检查 `rd != 0`？为什么 `EX/MEM` 要优先？**
A：`x0` 恒为 0，不屏蔽会把 `add x0,...` 的结果当成 `x0` 前递出去。连续写同一寄存器时，`EX/MEM` 是更年轻的生产者，`MEM/WB` 更老；优先级写反就会读到旧值。写硬件用优先级编码器，写模拟器用 `else if`。

**Q：1-bit 和 2-bit 饱和计数器怎么选？**
A：1-bit 记上次结果，循环退出和重入各错一次；2-bit 连续两次反向才翻面，稳态循环误预测减半。代价是多 1 bit 状态和更慢的方向切换；分支模式剧烈变化的场景不一定占优。工程上通常 2-bit 起步。

**Q：分支预测 95% 准确率够不够？**
A：要看分支占比和冲刷罚时。`CPI = 1 + f_b(1-a)p`；`f_b=20%`、`a=95%`、`p=3` 时 CPI≈1.03，`p=15` 时 CPI≈1.15。深流水线更怕误预测，所以更依赖 TAGE 这类高精度预测器。

**Q：结构冒险在经典五段里怎么消除？**
A：指令和数据分 L1 I-Cache / D-Cache；寄存器堆“前半周期写、后半周期读”，让同拍的 WB 写回对 ID 读可见。更深/更宽的设计还会复制执行单元、增加端口或拆多体。

**Q：什么是精确异常？为什么异常标记要随流水线走？**
A：异常发生时，架构状态必须像严格按序执行到出错指令一样，更年轻的指令不能留下寄存器或内存副作用。做法是让异常标记跟着指令到提交点（WB/ROB）再响应，并冲刷更年轻的流水级；否则年轻异常可能抢在更老异常前被处理。

**Q：编译器指令调度和硬件乱序执行有什么区别？**
A：编译器在静态指令流里重排，受基本块、别名和寄存器数量限制；硬件动态调度在运行时跨基本块、跨等待重排，能隐藏缓存缺失，但要付出面积、功耗和验证成本（第 6 章 Tomasulo/ROB）。

**Q：`perf` 显示 `branch-misses` 很高，就该改成无分支吗？**
A：先确认三点：这段代码是否占大头 `cycles`；`branch-misses / branches` 是否真的高；误预测罚时是否被内存/IO 掩盖。改完用相同输入、相同编译选项做 A/B，比较墙钟时间与 `cycles`/`branch-misses` 是否同时下降。

**Q：CPI 和 IPC 是什么关系？为什么 CPI 会大于 1？**
A：`IPC = 1 / CPI`。经典五段无停顿 CPI=1；Load-Use 气泡、分支冲刷、Cache 缺失都会让 CPI 变大。超标量处理器理想 CPI 可以小于 1（IPC>1），所以比较 CPU 时要同时看宽度、频率和实际负载的 IPC。

**一句话记住**：

- 转发省的是“等写回”，省不了“数据还没生产出来”。
- `rd != 0` 和 `EX/MEM` 优先，是转发单元的两条保命规则。
- 分支预测的收益等于“分支占比 × 误预测率 × 冲刷罚时”。
- 流水线提升吞吐，不缩短延迟；深流水线赌的是预测准确率。
- 先测量再优化：`perf stat` 的 `cycles` 与 `branch-misses` 比“感觉”可靠。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 写 `add x0, x1, x2` 后紧跟 `sub x3, x0, x4` 算出诡异非零结果 | 转发条件漏写 `rd != 0`，把本该丢弃的 `x0` 计算结果前递给了下条指令 | 所有前递与停顿检测方程一律强制 AND 上 `rd != 5'd0` |
| 连续两条指令都写 `x1`、第三条读 `x1`，结果读到了第一条的旧值 | `MEM/WB` 转发覆盖了更新的 `EX/MEM` 转发（优先级写反） | `else if` 结构确保 `EX/MEM` 永远优先于 `MEM/WB` |
| `sw x2, 4(x1)` 紧跟在 `lw x2, 0(x1)` 后面，存进内存的是旧值 | 以为 `sw` 只用 `rs1` 算地址而漏检 `rs2`（Store Data）；其实还需支持 MEM-to-MEM 转发或 Load-Use 停顿 | `UsesRs2` 必须包含 `sw` 与 `beq`；若无 MEM-to-MEM 旁路则统一停顿 1 拍 |
| `beq` 预测失败冲刷时，只清零 `IF/ID` 却忘了清零 `ID/EX` 或 `EX/MEM` | 取决于分支在哪一段解析——EX 段解析需冲刷 2 条（IF 和 ID），MEM 段则需冲刷 3 条 | 画清时空图，逐拍检查从解析级到 IF 之间的每一个段间寄存器 |
| 分支目标恰逢紧邻指令刚被 IF 取回，误把新 `PC` 也写丢 | 停顿 `PCWrite=0` 与冲刷 `PCSrc` 同时触发时的优先级错误 | 分支冲刷来自更老的指令，其优先级必须高于来自更年轻指令的 Load-Use 停顿 |
| 逐拍追踪时把 `add` 的 `x2` 也算成 `MEM/WB` 转发，结果和模拟器对不上 | 忽略了 Load-Use 停顿会把 `add` 的 ID 推迟到 `lw` 写回之后，此时 `x2` 已从寄存器堆读到 | 按“停顿后的实际拍”判断结果来源；写脚本时把停顿计入 `EX` 拍再算距离 |
| 看到 `branch-misses` 高就盲改无分支，结果性能变差或没变化 | 误预测分支不在热点、被访存延迟掩盖；或无条件计算两边、拉长依赖链 | 先用 `perf record` 找热点，再对热点做 A/B；无分支只对“误预测高且分支体小”的循环尝试 |
| 只按“平均 CPI”估算嵌入式实时任务，现场偶尔超时 | 最坏情况可能连续误预测、缓存缺失叠加，平均 CPI 掩盖尾部延迟 | 关注 WCET、最坏中断延迟和抖动；必要时锁缓存、减少不可预测分支、留足预算 |

### 排错命令与定位步骤

下面是一套从“哪里慢”到“为什么慢”的排查顺序，Linux 上可直接套用（命令参数在不同发行版/权限下略有差异）：

```bash
# 1) 编译出带调试信息的可执行文件，便于把热点映射回源码行
gcc -O2 -g ch05.c -o ch05

# 2) 先看全局账本：周期、指令数、分支数与分支误预测、缓存缺失
perf stat -e cycles,instructions,branches,branch-misses,cache-misses ./ch05

# 3) 定位到热点函数/调用栈（需要 perf 采样权限）
perf record -e branch-misses -g -- ./ch05
perf report --stdio --sort symbol | head -30
perf annotate --stdio -s <热点函数名> | less

# 4) 看编译器生成了条件跳转还是条件传送/向量指令
objdump -d ./ch05 | grep -n -E 'j[a-z]+|cmov|set[a-z]+' | head -40

# 5) 静态估算热点循环的吞吐（需安装 LLVM；建议把热点循环单独抽成 hot_loop.s，-mcpu 按目标 CPU 调整）
llvm-mca -mcpu=skylake -iterations=100 hot_loop.s | head -40
```

判读顺序建议：

1. 先看 `cycles` 与 `instructions` 的比值。如果 CPI 接近 1 且 `branch-misses` 绝对值很小，分支不是主要矛盾。
2. 算 `branch-misses / branches`，再问“这些分支有多少在热点里”。用 `perf report`/`perf annotate` 把误预测映射到具体指令行；若热点函数不在这几行，换优化目标。
3. 反汇编确认编译器是否已经生成 `cmov`、`setcc` 或向量化代码；如果已经是无分支，再改 C 代码通常没有收益。
4. 对自写模拟器：检查每拍事件日志与总拍数。理想账本是“指令数 + 4 拍排空 + Load-Use 气泡数 + 冲刷罚时”，对不上就逐拍看 `ID*`、`IFx/IDx` 和转发事件（第 8 章的完整模拟器可直接对照）。

### 工程实践建议

- **先有证据再优化**：保存优化前的 `perf stat` 输出、输入数据和编译选项；在相同 CPU、相同输入上做 A/B，不要只凭一次运行或“感觉”。
- **优先处理热点**：把不可预测分支改成无分支/查表/排序分桶，只对热点循环做，并确认编译器没有把两边都算一遍导致依赖链变长。
- **让编译器看得懂**：循环边界清晰、少用指针别名（必要时 `restrict`）、只读数据加 `const`，都有助于调度和向量化；不要为了微架构细节把业务代码写成汇编。
- **注意平台差异**：`perf` 在容器/云主机上可能受权限限制，`llvm-mca` 的 `-mcpu` 要按目标 CPU 指定（不同版本支持的 CPU 名不同）；把结论标注在“哪个 CPU/编译器版本/输入规模”下成立。
- **实时系统换指标**：平均 CPI 不足以描述最坏情况；用示波器/GPIO 打点测量中断延迟，给 WCET 留余量，并减少关中断时间。

## 实战小任务：20 分钟写一个转发与停顿检查器

**目标**：把练习 1 的 5 条指令交给一个 60 行左右的 Python 脚本，自动打印每条指令的 `IF/ID/EX/WB` 拍点、Load-Use 气泡和每条源操作数的转发路径，并与手算结果对账。

**步骤**：

1. 新建 `hazard_check.py`，粘贴下面的代码。它按经典五段模型计数：Load-Use 气泡只推迟本条 EX 及其后指令的 IF，第一条指令 IF 记为第 1 拍，WB 记为 `EX + 2`。
2. 运行 `python3 hazard_check.py`，对照“预期输出”。
3. 把第 3 条指令改成 `addi x4, x2, 1`（不再读 `x3`），重新运行；再在开头插入一条写 `x0` 的指令，确认 `x0` 既不会触发气泡，也不会触发转发。

```python
#!/usr/bin/env python3
"""hazard_check.py - RV32I 子集转发/停顿检查器（经典五段模型）"""
PROG = [
    # (op, rd, rs1, rs2, text)
    ("lw",  2, 1, 0, "lw   x2, 0(x1)"),
    ("lw",  3, 1, 0, "lw   x3, 4(x1)"),
    ("add", 4, 2, 3, "add  x4, x2, x3"),
    ("sw",  0, 1, 4, "sw   x4, 8(x1)"),
    ("sub", 5, 2, 3, "sub  x5, x2, x3"),
]
USES_RS2 = {"add", "sub", "and", "or", "sw", "beq"}

def reads(ins, reg):
    """该指令是否真的读取 reg；x0 恒为 0，不参与转发/停顿。"""
    if reg == 0:
        return False
    op, _, rs1, rs2, _ = ins
    return rs1 == reg or (op in USES_RS2 and rs2 == reg)

def main():
    n = len(PROG)
    ex = [0] * n
    prior_bubbles = 0
    for i, ins in enumerate(PROG):
        op, rd, rs1, rs2, text = ins
        # 1) Load-Use：紧邻的前一条是 lw，且本条要读它的 rd
        bubble = int(i > 0 and PROG[i - 1][0] == "lw" and reads(ins, PROG[i - 1][1]))
        if_cycle = i + 1 + prior_bubbles       # 气泡会推迟后续指令的 IF
        ex[i] = if_cycle + 2 + bubble          # 本条自己的气泡把 EX 再推后 1 拍
        wb = if_cycle + 4 + bubble
        prior_bubbles += bubble
        note = f"  <-- Load-Use: 停 1 拍等 x{PROG[i - 1][1]}" if bubble else ""
        print(f"[inst{i}] {text:<18} IF={if_cycle:<2} ID={if_cycle + 1}{'*' if bubble else ' '} EX={ex[i]:<2} WB={wb}{note}")

        # 2) 对每个源寄存器找最近的更老生产者，按 EX 拍差判断路径
        for reg in (rs1, rs2 if op in USES_RS2 else None):
            if reg in (None, 0):
                continue
            prod = next((j for j in range(i - 1, -1, -1)
                         if PROG[j][1] == reg and PROG[j][0] != "sw"), None)
            if prod is None:
                continue
            dist = ex[i] - ex[prod]
            if PROG[prod][0] == "lw":
                path = "MEM/WB -> EX" if dist == 2 else "register file"
            elif dist == 1:
                path = "EX/MEM -> EX"
            elif dist == 2:
                path = "MEM/WB -> EX"
            else:
                path = "register file"
            print(f"          x{reg} <- inst{prod} ({PROG[prod][0]}), EX 相差 {dist} 拍, {path}")

    total = max(ex[i] + 2 for i in range(n))
    print(f"\n总周期 = {total} (={n} 条指令 + 4 拍排空 + {prior_bubbles} 个气泡)")

if __name__ == "__main__":
    main()
```

**预期输出**：

```text
[inst0] lw   x2, 0(x1)     IF=1  ID=2  EX=3  WB=5
[inst1] lw   x3, 4(x1)     IF=2  ID=3  EX=4  WB=6
[inst2] add  x4, x2, x3    IF=3  ID=4* EX=6  WB=8  <-- Load-Use: 停 1 拍等 x3
          x2 <- inst0 (lw), EX 相差 3 拍, register file
          x3 <- inst1 (lw), EX 相差 2 拍, MEM/WB -> EX
[inst3] sw   x4, 8(x1)     IF=5  ID=6  EX=7  WB=9
          x4 <- inst2 (add), EX 相差 1 拍, EX/MEM -> EX
[inst4] sub  x5, x2, x3    IF=6  ID=7  EX=8  WB=10
          x2 <- inst0 (lw), EX 相差 5 拍, register file
          x3 <- inst1 (lw), EX 相差 4 拍, register file

总周期 = 10 (=5 条指令 + 4 拍排空 + 1 个气泡)
```

**验收标准**：

- 输出中 `add` 有 `ID*` 标记，总周期为 10，只有 1 个气泡。
- 能解释为什么 `add` 的 `x2` 走寄存器堆而不是 `MEM/WB`：气泡把 `add` 的 ID 推到 C5，此时 `lw` 已完成 WB；而 `x3` 在 C6 才就绪，走 `MEM/WB → EX`。
- 能把 `add` 改成 `addi x4, x2, 1` 后得到“0 个气泡、总周期 9”；此时 `x2` 改为 `MEM/WB → EX`。
- 插入 `add x0, x1, x1` 后，脚本不会把 `x0` 当成依赖；如果你用真实电路/模拟器验证，`x0` 也始终为 0。

**可选扩展**：给脚本增加分支指令 `beq` 的静态“总猜不跳”模型，在 EX 解析跳转成立时给后续 2 条指令记 `IFx/IDx` 并把总周期加上 2 拍；再与第 8 章的完整 Python 模拟器对照结果。做完这个扩展，你对“气泡、冲刷、转发”三类事件的计数就基本闭环了。

## 本章小结

- 五段流水线靠重叠执行把稳态吞吐提升到接近 5 倍，但单条延迟不降反升；段间寄存器开销、段间不均衡和分支罚时限制了流水线深度。
- 四个段间寄存器是数据通路的“接力棒”：`rd`、写回控制和源寄存器号必须跟着指令走到 WB/EX，缺失或错级是最常见的 bug 来源。
- 转发解决“结果已产生但尚未写回”的依赖，核心规则是 `rd != 0`、`EX/MEM` 优先、`sw/beq` 也算读 `rs2`；Load-Use 是生产时间晚于消费时间，只能停 1 拍。
- 分支预测从静态走向 2-bit 饱和计数器、BHT/BTB、gshare 和 TAGE；CPI 账本 `1 + f_b(1-a)p` 说明深流水线为什么愿意为预测器花面积。
- 精确异常靠“异常标记随指令走、到提交点再响应”；这也是第 6 章 ROB 的前置动机。
- 遇到性能问题，顺序是：`perf stat` 看 cycles/instructions/branch-misses → `perf record/report` 找热点 → `objdump` 看代码生成 → 小步改动并 A/B；模拟器对不上就逐拍看甘特图与事件日志。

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

按“停顿发生在消费者处于 ID、前一条 `lw` 处于 EX”的经典五段模型逐拍排：

| 指令 | IF | ID | EX | MEM | WB | 说明 |
| :---: | :---: | :---: | :---: | :---: | :---: | --- |
| `lw x2` | C1 | C2 | C3 | C4 | C5 | |
| `lw x3` | C2 | C3 | C4 | C5 | C6 | |
| `add x4` | C3 | C4–C5 | C6 | C7 | C8 | C4 检测到 Load-Use，插 1 拍气泡 |
| `sw x4` | C5 | C6 | C7 | C8 | C9 | C4 冻结 PC，C5 才重新取指 |
| `sub x5` | C6 | C7 | C8 | C9 | C10 | |

逐对分析：

- `(1)→(3)` 对 `x2`：中间隔了 `(2)`，但 `add` 因 `x3` 被停 1 拍，等到 C6 才进 EX；此时 `lw x2` 已在 C5 完成 WB，所以 `add` 在 C5 的 ID 阶段直接从寄存器堆读到 `x2`（前半周期写、后半周期读），**不是** `MEM/WB → EX`。这是手算最容易错的一处。
- `(2)→(3)` 对 `x3`：紧邻 Load-Use，必须插 **1 个气泡**；C6 `add` 进 EX 时 `lw x3` 在 `MEM/WB`，走 **`MEM/WB → EX`** 前递。
- `(3)→(4)` 对 `x4`：紧邻 R-type → `sw`，`sw` 在 EX 既算地址又要准备写数据，`x4` 走 **`EX/MEM → EX.B`**；`rs1 = x1` 没有生产者，正常读寄存器堆。
- `(1)→(5)`、`(2)→(5)` 对 `x2, x3`：`sub` 在 C7 进入 ID 时，`lw x2`（C5 WB）和 `lw x3`（C6 WB）都已写回，直接从寄存器堆读。
- 总计：5 条指令 + 4 拍排空 + 1 拍气泡 = **10 个周期**。注意 `sw` 的 IF 是 C5 而不是 C4，因为 C4 检测到停顿后冻结了 PC/IF-ID。

</details>

**练习 2（双冒险优先级校验）**：执行如下三条连续指令时，当第 3 条指令 `sub` 进入 EX 段，请写出 `FwdA` 单元同时看到的 `EX/MEM` 与 `MEM/WB` 字段值，并解释如果漏写“`EX/MEM` 优先”会发生什么灾难。

```asm
add x1, x2, x3   ; 产生 x1 = 10
add x1, x4, x5   ; 产生 x1 = 20
sub x6, x1, x7   ; 应算出 20 - x7
```

<details>
<summary>参考答案与解题思路</summary>

当 `sub` 进入 EX 段时：

- `EX/MEM` 保存的是第 2 条指令（`rd=x1`、`RegWrite=1`、`aluRes=20`）。
- `MEM/WB` 保存的是第 1 条指令（`rd=x1`、`RegWrite=1`、`aluRes=10`）。

两者同时命中 `rd == ID/EX.rs1 (x1)`。如果漏写“`EX/MEM` 优先”且电路用后执行的 `if` 覆盖先执行的 `if`（例如先判断 `EX/MEM`、再判断 `MEM/WB`），就会把第 1 条的过期值 `10` 送进 ALU，算出 `10 - x7`。修法是优先级编码，或写 `if (fwd_ex) ... else if (fwd_mem) ...`，让 `EX/MEM` 拥有绝对最高优先级；Hazard Detection 与最终写回也同样要遵循这一规则。

</details>

**练习 3（把 `beq` 提前到 ID 段解析的利弊）**：教科书常把 `beq` 的相等比较器从 EX 段提前到 ID 段（只增加 1 拍冲刷代价而非 2~3 拍）。请分析这对数据冒险和主频会带来哪些新代价？

<details>
<summary>参考答案与解题思路</summary>

1. **新数据冒险（Load-Use 加倍）**：如果 `beq` 前紧跟一条 `add`（需要结果），`add` 在 EX 结束才有结果，而 `beq` 在 ID 就要比，必须停顿 **1 拍**（再加 ID 前递）；如果前紧跟一条 `lw`，甚至要被迫停顿 **2 拍**（直到 MEM 结束）。
2. **拖慢主频**：ID 段原本只需读寄存器堆（约 100 ps），现在串行加上“前递 MUX + 32 位相等比较器 + `PCSrc` MUX”，很可能成为整条流水线的新关键路径。
3. **工程取舍**：现代高性能 CPU 因此通常维持 EX 或更晚解析，靠高精度分支预测器隐藏冲刷罚时；只有在低功耗、浅流水线或专门优化的核里，才更愿意为“减少误预测代价”去换关键路径。

</details>

**练习 4（随机数据上的分支成本与无分支改写）**：某热点循环对 1 亿个随机字节做 `if (a[i] >= 128) sum += a[i];`，分支占比约 25%，误预测率约 50%，误预测罚时按 15 拍估算。请估算分支带来的每元素额外成本；再给出两种不改变结果的改写方案，并说明如何验证收益（提示：注意访存带宽可能成为新瓶颈）。

<details>
<summary>参考答案与解题思路</summary>

1. **成本估算**：每条分支期望额外停顿 = `(1-0.5) × 15 = 7.5` 拍；平均每个元素 0.25 条分支，所以每元素约 `0.25 × 7.5 ≈ 1.875` 拍。若按 3 GHz 粗算，1 亿元素约 0.06 秒的分支损失量级；但若数据来自 DRAM，访存延迟可能把它盖住，所以必须实测。
2. **改写方案 A（无分支掩码）**：`int mask = -(a[i] >= 128); sum += a[i] & mask;`（注意 `a[i]` 是 `uint8_t` 时先转成更宽整数再按位与）。编译器可能生成 `cmov`/`setcc`，从而消除数据相关的条件跳转。
3. **改写方案 B（向量化友好或先排序/分桶）**：把条件改写为无分支后，简单的循环更容易被 `-O3` 自动向量化；如果数据允许重排，先排序再处理可让分支高度可预测。也可以用查表/分桶先聚合。
4. **验证**：`perf stat -e cycles,instructions,branches,branch-misses` 对比改写前后；`objdump -d` 或 `gcc -O3 -fopt-info-vec` 检查是否生成 `cmov`/向量指令；用相同输入做 A/B，关注墙钟时间是否真的下降。如果 `cycles` 没降甚至上升，说明瓶颈在带宽或依赖链，应停手。

</details>
