---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 4
series_title: 计算机组成原理
tags: [计算机组成原理, 单周期处理器, 多周期处理器, 数据通路, 微程序, CPI]
title: 计算机组成原理 04 · 单周期与多周期处理器设计
summary: 从零搭 RISC-V 单周期/多周期处理器：画数据通路、写控制真值表、算关键路径与 CPI 账本，附微程序 C 仿真、perf 实测 CPI 与面试高频。
---

## 本章目标与前置知识

前两章造好了 ALU 和寄存器堆，第 3 章敲定了 RV32I 的二进制指令格式。本章把它们真正连成一颗**能自主取指、译码、执行、访存、写回的完整处理器**，并回答一个经典架构问题：为什么工业界几乎没人卖“单周期 CPU”，而“多周期 CPU”也只是迈向流水线的跳板？这一章也是性能工程师的必修课：你会第一次把“指令条数、CPI、时钟周期、主频”这四个词放在同一张账本上算清楚。

学完本章，你应当能够：

- 独立画出支持 `R-type`/`addi`/`lw`/`sw`/`beq`/`jal` 的 RISC-V 单周期完整数据通路，说出每条指令经过哪些模块、每个 MUX 由哪个控制信号驱动。
- 编写主控单元（Main Control）和两级 `ALUControl` 的精确真值表，解释为什么 `opcode` 与 `funct3/funct7` 要分两级译码，并避开负数 `addi` 被误判为 `sub` 的经典坑。
- 对每类指令逐段累加传播延迟，算出单周期关键路径（木桶效应）与最高主频；能说清单周期为什么“简单但慢”。
- 通过插入非架构中间寄存器（`IR`、`MDR`、`A`、`B`、`ALUOut`）把处理器重构为多周期架构，定量计算混合指令集下的平均 CPI，解释“主频更高”为什么不一定“更快”。
- 对比硬布线控制与微程序控制（Control Store），能算水平/垂直微码的 ROM 宽度，理解现代 CPU 微码更新为什么能修硬件 bug。
- 能用 C 程序/脚本算 CPI 账本，能用 `perf stat` 实测 `cycles`/`instructions` 并换算 CPI/IPC，知道教学模型与真实 CPU 的差别。

**前置知识**：第 2 章的 D 触发器、MUX、ALU 与 2R1W 寄存器堆；第 3 章的 RV32I 六种指令格式、`ImmGen` 重组规则与 ABI 栈帧；第 1 章的 CPU 铁三角与 Amdahl 定律。

## 程序员视角：这章用在哪

**做 CPU/SoC/FPGA 加速器**的人，这一章是数据通路设计的第一课：单周期模型虽然不会直接拿去流片，但它是你理解每一级流水线、每一个转发路径、每一个停顿信号的“参考实现”。你在 RTL 里写的每个 MUX、每个写使能、每个状态机，都能在这张图上找到影子；验证工程师写的指令级测试、随机指令生成、和参考模型对拍，也先要有一个“指令语义正确”的单周期模型作为 golden reference。开源 RISC-V 核（PicoRV32、Ibex、Rocket、CVA6 等）的文档里，数据通路图和控制信号表大多就是从这个层次讲起的。

**做软件性能工程**的人，即使一辈子不写 RTL，也会天天和 `CPI`、`IPC`、`cycles`、`instructions` 打交道。`perf stat` 打印的 `instructions` 就是本章的 `IC`，`cycles` 就是 `IC × CPI`（在真实 CPU 上还可以有更复杂的事件），`IPC = instructions / cycles` 的倒数就是 CPI。老板问“为什么换了个服务器反而慢了”，答案可能在主频、IPC、分支预测、Cache、NUMA，也可能只是编译选项改动了 `IC`；只看 GHz 和核心数，就像只看单周期 CPU 的时钟频率而不看 CPI。本章的“CP 账本”就是帮你建立这种定量直觉：**性能 = 指令数 × 每条指令周期数 × 周期时长**，任何优化都要落到这三项之一。

**面试与工具**方面，“单周期/多周期/流水线有什么区别”“为什么多周期主频高了反而更慢”“CPI 和 IPC 怎么算”“硬布线和微程序怎么选”“为什么单周期要分离 IMem/DMem”“为什么多周期要存 OldPC”“`addi` 负数为什么会被做成减法”都是架构岗高频题；软件岗也常问 `perf` 指标、如何定位 CPU 密集、为什么 IPC 可能大于 1。本章的最后会带你用 `perf stat` 做一次真实的 CPI 对账。

- **真实工作场景**：CPU/SoC RTL 设计、FPGA 软核与加速器、指令集模拟器、编译器后端与指令选择、性能剖析与容量规划、云服务器选型、嵌入式 MCU 选型、微码/固件更新。
- **常见技术栈**：C/C++、Python、`perf stat`/`perf record`、`lscpu`、`objdump`、GVL/Spike 等 ISA 模拟器、Verilog/SystemVerilog、Vivado/Quartus 时序报告、RISC-V 参考模型。
- **面试关联**：单周期 CPI=1 的含义、多周期 CPI 与 `T_clk`、木桶效应、两级译码与 `opcode[5]`、`OldPC`、硬布线 vs 微程序、微程序宽度、`perf` 的 CPI/IPC、超标量下 CPI 可小于 1。
- **可以先跳过**：门级延迟的精确建模、微指令的逐 bit 编码、复杂异常/中断控制在多周期 FSM 里的细节；先把数据通路、控制表和 CPI 账本吃透，再进入第 5 章流水线。
- **学完产出**：一份单周期/多周期性能账本（C + Python 两个版本）、一份微程序逐拍轨迹、一次用 `perf stat` 测出的 CPI/IPC 对账记录。

## 从零组装 RISC-V 单周期处理器

**单周期（Single-Cycle）**设计奉行最直白的哲学：**每条指令都在恰好一个时钟周期内从头到尾全部完成**（因此 CPI 恒为 1）。要把一条 RV32I 指令从二进制变成状态更新，需要五个逻辑步骤：

1. **取指（IF）**：以 `PC` 为地址从指令存储器（IMem）读出 32 位指令 `inst`，同时用独立加法器计算顺序地址 `PC + 4`。
2. **译码与读源（ID）**：将 `inst[19:15]`（`rs1`）、`inst[24:20]`（`rs2`）送入寄存器堆异步读出 `rd1, rd2`；同时 `ImmGen` 按 `opcode` 重组符号扩展立即数 `imm`；主控单元产生控制信号。
3. **执行（EX）**：`ALUSrc` 选择器决定 ALU 的 B 端接 `rd2`（R 型/`beq`）还是 `imm`（`addi`/`lw`/`sw`）；同时另一个独立加法器计算跳转目标地址 `PC + imm`（B/J 型已含最低位 0）。
4. **访存（MEM）**：`lw` 从数据存储器（DMem）读出数据；`sw` 将 `rd2` 写入 DMem 地址 `ALU_Result`；其余指令旁路跳过。
5. **写回（WB）**：`ResultSrc` 多路选择器在 `ALU_Result`、`DMem_Out` 与 `PC + 4`（供 `jal` 保存返回地址）之间三选一，在下一个时钟上升沿写回 `rd`。

> [!IMPORTANT]
> 仔细数一数单周期处理器里**被迫复制了多少套硬件**：指令存储器（IMem）与数据存储器（DMem）必须物理分开（否则同一周期既要取指令又要读写数据）；同时芯片上摆了**三个加法器**——主 ALU、算 `PC+4` 的专用加法器、算 `PC+imm` 的专用加法器。因为在“一拍全干完”的死命令下，任何物理部件在同一周期内都绝不能被使用两次！这就是“用硬件复制换 CPI=1”的代价。

```svg
<!-- caption: 图 4-1：RISC-V RV32I 单周期处理器完整数据通路（覆盖 R-type / addi / lw / sw / beq / jal） -->
<svg viewBox="0 0 760 350" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="350" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="23" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">RISC-V RV32I 单周期处理器数据通路（虚线为控制信号，实线为 32 位数据通路）</text>

  <!-- PC -->
  <rect x="24" y="140" width="44" height="68" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="46" y="178" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">PC</text>

  <!-- PC+4 Adder -->
  <rect x="92" y="48" width="74" height="44" rx="6" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="129" y="67" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">加法器</text>
  <text x="129" y="83" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">PC + 4</text>

  <!-- IMem -->
  <rect x="92" y="130" width="84" height="90" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="134" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">IMem</text>
  <text x="134" y="185" text-anchor="middle" font-size="10" fill="var(--svg-muted)">指令存储器</text>
  <text x="134" y="200" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">200 ps</text>

  <!-- RegFile -->
  <rect x="218" y="122" width="98" height="106" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="267" y="150" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">RegFile</text>
  <text x="267" y="166" text-anchor="middle" font-size="10" fill="var(--svg-muted)">32×32 (2R1W)</text>
  <text x="234" y="188" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">rs1</text>
  <text x="234" y="203" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">rs2</text>
  <text x="234" y="218" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">rd</text>
  <text x="292" y="152" text-anchor="end" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">rd1</text>
  <text x="292" y="192" text-anchor="end" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">rd2</text>

  <!-- ImmGen -->
  <rect x="218" y="246" width="98" height="44" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="267" y="265" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">ImmGen</text>
  <text x="267" y="281" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">符号扩展/重组</text>

  <!-- Main Control -->
  <rect x="218" y="48" width="128" height="52" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="282" y="70" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">主控单元 Control</text>
  <text x="282" y="86" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">opcode[6:0] → 控制字</text>

  <!-- Branch target adder -->
  <rect x="378" y="48" width="84" height="44" rx="6" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="420" y="67" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">目标加法器</text>
  <text x="420" y="83" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">PC + imm</text>

  <!-- ALUSrc MUX -->
  <polygon points="348,176 372,186 372,222 348,232" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="360" y="207" text-anchor="middle" font-size="9" font-weight="700" fill="var(--svg-ink)">M</text>

  <!-- ALU -->
  <polygon points="396,130 464,152 464,206 396,228 396,192 412,179 396,166" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.9"/>
  <text x="434" y="177" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-accent)">ALU</text>
  <text x="434" y="194" text-anchor="middle" font-size="9" fill="var(--svg-muted)" font-family="var(--font-mono)">180 ps</text>

  <!-- ALUControl -->
  <rect x="382" y="252" width="96" height="38" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="430" y="269" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">ALUControl</text>
  <text x="430" y="283" text-anchor="middle" font-size="9" fill="var(--svg-muted)" font-family="var(--font-mono)">ALUOp, f3, f7[5]</text>

  <!-- DMem -->
  <rect x="514" y="140" width="92" height="106" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="560" y="178" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">DMem</text>
  <text x="560" y="195" text-anchor="middle" font-size="10" fill="var(--svg-muted)">数据存储器</text>
  <text x="560" y="211" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">200 ps</text>

  <!-- ResultSrc 3:1 MUX -->
  <polygon points="642,130 676,144 676,226 642,240" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="659" y="181" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">3:1</text>
  <text x="659" y="195" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-green)">MUX</text>

  <!-- PCSrc MUX -->
  <polygon points="642,40 676,50 676,88 642,98" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="659" y="72" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-amber)">PC选</text>

  <!-- Data wires -->
  <line x1="68" y1="174" x2="92" y2="174" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <circle cx="80" cy="174" r="3" fill="var(--svg-ink)"/>
  <polyline points="80,174 80,62 92,62" fill="none" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <text x="85" y="84" font-size="9" fill="var(--svg-muted)" font-family="var(--font-mono)">+4</text>
  <!-- PC to Branch adder -->
  <polyline points="80,36 364,36 364,62 378,62" fill="none" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <line x1="80" y1="62" x2="80" y2="36" stroke="var(--svg-ink)" stroke-width="1.4"/>

  <!-- PC+4 to PCSrc MUX & ResultSrc MUX -->
  <line x1="166" y1="62" x2="206" y2="62" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <polyline points="196,62 196,30 622,30 622,56 642,56" fill="none" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <circle cx="622" cy="56" r="2.8" fill="var(--svg-ink)"/>
  <polyline points="622,56 622,126 642,146" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>

  <!-- Branch target to PCSrc MUX -->
  <line x1="462" y1="70" x2="642" y2="70" stroke="var(--svg-amber)" stroke-width="1.7"/>
  <!-- PCSrc MUX back to PC -->
  <polyline points="676,69 720,69 720,14 10,14 10,174 24,174" fill="none" stroke="var(--svg-amber)" stroke-width="1.6"/>

  <!-- IMem inst fanout -->
  <line x1="176" y1="175" x2="218" y2="175" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <circle cx="196" cy="175" r="3" fill="var(--svg-ink)"/>
  <polyline points="196,175 196,268 218,268" fill="none" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <polyline points="196,175 196,74 218,74" fill="none" stroke="var(--svg-rose)" stroke-width="1.4" stroke-dasharray="3,2"/>
  <polyline points="196,268 196,302 430,302 430,290" fill="none" stroke="var(--svg-rose)" stroke-width="1.3" stroke-dasharray="3,2"/>
  <text x="315" y="299" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)" font-family="var(--font-mono)">funct3, funct7[5]</text>

  <!-- RegFile rd1, rd2 -->
  <line x1="316" y1="150" x2="396" y2="150" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="316" y1="190" x2="348" y2="190" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <!-- rd2 to DMem WriteData -->
  <circle cx="332" cy="190" r="3" fill="var(--svg-ink)"/>
  <polyline points="332,190 332,240 490,240 490,224 514,224" fill="none" stroke="var(--svg-ink)" stroke-width="1.5"/>

  <!-- ImmGen to ALUSrc MUX & Branch Adder -->
  <polyline points="316,268 336,268 336,218 348,218" fill="none" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <circle cx="336" cy="218" r="2.8" fill="var(--svg-amber)"/>
  <polyline points="336,218 336,112 364,112 364,80 378,80" fill="none" stroke="var(--svg-amber)" stroke-width="1.4"/>

  <!-- ALUSrc to ALU -->
  <line x1="372" y1="204" x2="396" y2="204" stroke="var(--svg-ink)" stroke-width="1.7"/>

  <!-- ALU output to DMem addr & ResultSrc bypass -->
  <line x1="464" y1="176" x2="514" y2="176" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <circle cx="486" cy="176" r="3" fill="var(--svg-accent)"/>
  <polyline points="486,176 486,128 628,128 628,185 642,185" fill="none" stroke="var(--svg-accent)" stroke-width="1.5"/>

  <!-- Zero flag to Branch control -->
  <polyline points="464,158 498,158 498,108 659,108 659,93" fill="none" stroke="var(--svg-rose)" stroke-width="1.4" stroke-dasharray="4,2"/>
  <text x="580" y="104" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-rose)">Zero ∧ Branch ∨ Jump</text>

  <!-- DMem ReadData to ResultSrc MUX -->
  <line x1="606" y1="206" x2="642" y2="206" stroke="var(--svg-teal)" stroke-width="1.8"/>

  <!-- ResultSrc writeback bus back to RegFile -->
  <polyline points="676,185 724,185 724,322 204,322 204,218 218,218" fill="none" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="466" y="336" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">WriteBack Data (写入目的寄存器 rd)</text>

  <!-- Control lines (dashed) -->
  <line x1="346" y1="74" x2="360" y2="180" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="3,3" opacity="0.7"/>
  <line x1="430" y1="252" x2="430" y2="218" stroke="var(--svg-rose)" stroke-width="1.4" stroke-dasharray="3,2"/>
  <line x1="282" y1="100" x2="282" y2="122" stroke="var(--svg-rose)" stroke-width="1.3" stroke-dasharray="3,2"/>
  <text x="296" y="114" font-size="8.5" fill="var(--svg-rose)" font-family="var(--font-mono)">RegWr</text>
  <line x1="560" y1="118" x2="560" y2="140" stroke="var(--svg-rose)" stroke-width="1.3" stroke-dasharray="3,2"/>
  <text x="560" y="135" text-anchor="middle" font-size="8.5" fill="var(--svg-rose)" font-family="var(--font-mono)" dy="-20">MemWr</text>
  <text x="688" y="236" font-size="9" fill="var(--svg-rose)" font-family="var(--font-mono)">ResSrc</text>
</svg>
```

> [!TIP]
> 读数据通路图的诀窍：**先找状态元素**（`PC` 和寄存器堆、存储器），再看它们之间的组合逻辑；控制信号只决定 MUX 选哪一路和写使能是否打开。单周期里所有状态更新都发生在时钟上升沿，组合逻辑在一个周期内“摊平”传播；因此只要最慢那条路径稳定了，整个周期才能结束。

## 主控单元与两级 `ALUControl` 真值表

控制逻辑采用**两级译码**以压缩真值表体积：主控单元只看 7 位 `opcode`，输出粗粒度的 `ALUOp[1:0]` 和各路选通/写使能；下级的 `ALUControl` 再结合 `funct3` 与 `funct7[5]`（用来区分 `add/sub` 与 `srl/sra`）精准生成 3 位/4 位 ALU 操作码。

| 指令类别 | `opcode` | `RegWrite` | `ALUSrc` | `MemRead` | `MemWrite` | `ResultSrc` | `Branch` | `Jump` | `ALUOp` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| R-type（`add/sub/and/or/slt`） | `0110011` | `1` | `0`（`rd2`） | `0` | `0` | `00`（ALU） | `0` | `0` | `10` |
| I-ALU（`addi/andi/ori/slti`） | `0010011` | `1` | `1`（`imm`） | `0` | `0` | `00`（ALU） | `0` | `0` | `10` |
| `lw`（加载字） | `0000011` | `1` | `1`（`imm`） | `1` | `0` | `01`（DMem） | `0` | `0` | `00` |
| `sw`（存储字） | `0100011` | `0` | `1`（`imm`） | `0` | `1` | `XX` | `0` | `0` | `00` |
| `beq`（相等分支） | `1100011` | `0` | `0`（`rd2`） | `0` | `0` | `XX` | `1` | `0` | `01` |
| `jal`（跳转并链接） | `1101111` | `1` | `X` | `0` | `0` | `10`（PC+4） | `0` | `1` | `XX` |
| `lui`（高位立即数） | `0110111` | `1` | `1`（`imm`） | `0` | `0` | `00`（Pass B） | `0` | `0` | `11` |

下级 `ALUControl` 真值表（假设 `ALU` 操作码复用第 2 章：`000=ADD, 001=SUB, 010=AND, 011=OR, 101=SLT, 111=PASS_B`）：

| `ALUOp` | 指令类型 | `funct3` | `opcode[5] & funct7[5]` | `alu_ctrl` |
| :---: | --- | :---: | :---: | :---: |
| `00` | `lw` / `sw`（算地址） | `XXX` | `X` | `000`（`ADD`） |
| `01` | `beq`（比相等） | `000` | `X` | `001`（`SUB`，看 `Zero`） |
| `10` | `add` / `addi` | `000` | `0` | `000`（`ADD`） |
| `10` | `sub`（注意 `addi` 无减法！） | `000` | `1` | `001`（`SUB`） |
| `10` | `and` / `andi` | `111` | `X` | `010`（`AND`） |
| `10` | `or` / `ori` | `110` | `X` | `011`（`OR`） |
| `10` | `slt` / `slti` | `010` | `X` | `101`（`SLT`） |
| `11` | `lui` | `XXX` | `X` | `111`（`PASS_B`） |

> [!WARNING]
> 一个极其经典的 RTL 坑：判断 `sub` 时**绝对不能**只看 `funct7[5] == 1`！因为 `addi` 是 I 型指令，它的 `[31:25]` 位其实就是 `imm[11:5]`——一旦你写 `addi x1, x2, -1`，其 `inst[30]`（即 `funct7[5]`）恰好也是 `1`！必须加上 `opcode[5] == 1`（区分 R 型 `0110011` 与 I 型 `0010011`），否则所有负数 `addi` 都会变成减法。这个坑在真实 RTL 里非常常见，写完控制逻辑一定要用 `addi` 负数做定向测试。

<details>
<summary>数学推导（可选看）：主控信号的布尔式与 opcode[5] & funct7[5] 的由来</summary>

**用布尔视角看控制单元**：主控单元是一个 7 输入、多输出的组合逻辑，每个控制信号都是 opcode 各比特的布尔函数。记 `isR` 为 `opcode == 0110011`、`isI` 为 `0010011`、`isLW` 为 `0000011`、`isSW` 为 `0100011`、`isBEQ` 为 `1100011`、`isJAL` 为 `1101111`、`isLUI` 为 `0110111`，则：

```text
RegWrite = isR | isI | isLW | isJAL | isLUI
ALUSrc   = isI | isLW | isSW | isLUI        // jal 可为 X；beq 用 rd2
MemRead  = isLW
MemWrite = isSW
Branch   = isBEQ
Jump     = isJAL
```

`ResultSrc` 是三选一：`00` 选 ALU，`01` 选 DMem，`10` 选 PC+4；`sw`/`beq` 不写回，可标为 don't care。`ALUOp` 编码为：`00` 算地址（`lw/sw` 用 ADD）、`01` 比较（`beq` 用 SUB 看 Zero）、`10` 由 `funct3/funct7` 决定、`11` 直通 B（`lui` 的 PASS_B）。

**为什么两级译码**：如果把 `opcode + funct3 + funct7` 全部塞进一个 17 位真值表，表会迅速膨胀；而 RISC-V 的 `funct3/funct7` 只在 R 型和 I-ALU 型里有完整含义，其他指令根本不用。主控只按 `opcode` 产生粗粒度 `ALUOp`，下级 `ALUControl` 只处理 ALU 相关的位，逻辑被拆小，RTL 也好维护。这就是“先分大类、再分小类”的层次化译码。

**`opcode[5] & funct7[5]` 的推导**：

- 对 R 型 `0110011`，`inst[30]` 是 `funct7[5]`：`add` 为 0，`sub` 为 1；`inst[31:25]` 就是 `funct7`。
- 对 I 型 `0010011`，`inst[31:20]` 是 12 位立即数，`inst[30]` 是 `imm[10]`。因此 `addi x1, x2, -1`（`imm = 0xFFF`）的 `inst[30] = 1`，与 `sub` 的 `funct7[5] = 1` 撞车。
- 观察 opcode 第 5 位：R 型 `0110011` 的 bit 5 是 1；I 型 `0010011` 的 bit 5 是 0。于是把条件写成 `opcode[5] & funct7[5]`，就只在 R 型且 `funct7[5]=1` 时判定为 `sub`。
- 注意 `lui` 的 opcode `0110111` 的 bit 5 也是 1，但 `lui` 的 `ALUOp=11`，在 `ALUControl` 里走的是 `PASS_B` 分支，不会进入 `ALUOp=10` 的 `add/sub` 判断；因此该表达式在两级译码的结构下是安全的。

**一个更稳妥的写法**：在 `ALUControl` 里先判断 `ALUOp == 2'b10`，再按 `funct3` 分派；`sub` 条件写成 `funct3 == 3'b000 && opcode[5] && funct7[5]`。若你还想支持 `srl/sra`（R 型）与 `srli/srai`（I 型），按 `funct3=101` 分到移位类，再用 `inst[30]`（R 型里是 `funct7[5]`，I 型里是 `imm[10]`）区分逻辑移位与算术移位；本章数据通路暂不展开移位类指令。

</details>

## 关键路径延迟算账：残酷的木桶效应

给图 4-1 中每个硬件模块赋上典型延迟参数：`PC` 寄存器输出 `t_cq = 20 ps`，指令存储器 `IMem` 200 ps，寄存器堆读/写各 100 ps，`ALU` 180 ps，数据存储器 `DMem` 200 ps，每个 `MUX` 20 ps（忽略更短的控制译码与 `ImmGen` 并发路径）。逐条累加每类指令的最长路径：

| 指令类型 | 关键路径序列 | 总延迟（ps） |
| --- | --- | :---: |
| `lw` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `DMem` → `ResSrc MUX` → `RegW` | **840** |
| `sw` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `DMem` | 720 |
| `R-type` / `addi` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `ResSrc MUX` → `RegW` | 640 |
| `beq` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `PCSrc MUX` | 540 |
| `jal` | `PC` → `IMem` → `ResSrc MUX` → `RegW`（`PC+imm` 并行更快） | 340 |

这就是单周期处理器的致命软肋——**木桶效应**：明明 `jal` 只需 340 ps、`R-type` 只需 640 ps，但为了照顾最慢的 `lw`，所有指令都必须按 **840 ps** 的统一周期慢慢挪步，主频被死死按在 `f_max = 1000 / 840 ≈ 1.19 GHz`。哪怕 `lw` 只占程序的 1%，其余 99% 的指令也要白白干等；这也是为什么单周期 CPU 在真实产品里几乎绝迹，只作为教学模型和微架构验证的起点。

<details>
<summary>数学推导（可选看）：关键路径、木桶效应与 f_max 的账本</summary>

**单周期时钟周期**：所有指令共享同一个时钟周期，周期必须取所有指令路径的最大值：

$$
T_{\mathrm{clk,SC}} = \max_{i \in \text{instructions}} T_i
$$

于是 `T_clk,SC = 840 ps`，`f_max = 1 / T_clk,SC = 1.19 GHz`。每条指令都占用 840 ps，CPI 恒为 1。

**单周期执行时间**：

$$
T_{\mathrm{exec,SC}} = \mathrm{IC} \times 1 \times T_{\mathrm{clk,SC}} = \mathrm{IC} \times 840\,\text{ps}
$$

**木桶效应的量化**：若 `lw` 占比为 `f_lw`，即使把 `lw` 优化到和 `R-type` 一样快，只要它仍是关键路径，时钟周期也不变；反过来，只优化 `jal`/`R-type` 不会降低 `T_clk,SC`，因为 `lw` 的 840 ps 卡住了所有人。有效优化必须砍掉最长路径（例如让 DMem 与 RegW 并行、把写回拆到下一拍，或者做流水线），而不是优化一条本来就短的路径。

**多条路径的并行**：`PC+4` 与 `PC+imm` 由独立加法器计算，与主 ALU 并行；`ImmGen` 与寄存器堆读取并行；控制译码与数据通路并行。关键路径只关心“最慢的串联链”，不关心并行支路。

**与 Amdahl 的关系**：如果程序 99% 的指令是 `R-type`、1% 是 `lw`，单周期下所有指令周期相同，你无法让 99% 跑得更快；到了流水线（第 5 章），虽然 `lw` 仍是最慢阶段，但不同指令的阶段可以重叠，平均 CPI 会接近 1，同时时钟周期降到单个阶段长度，这才是“结构改变”带来的收益。

</details>

## 多周期处理器拆分与控制实现对比

**多周期（Multi-Cycle）**设计的破局思路很直接：**把一条指令拆成若干个时长相近的小步骤**，每个步骤只占 1 个极短的时钟周期。这立刻带来两大好处：

1. **硬件大幅复用**：不再需要分开的 IMem/DMem，合并为单一统一存储器（靠 `IorD` MUX 切换取指与访存）；不再需要 3 个加法器，全部复用同一个主 ALU（`PC+4` 和 `PC+imm` 分别在不同拍内算完）。
2. **指令按需花周期**：快的指令（如 `beq`、`jal`）3 拍就收工，最慢的 `lw` 才花 5 拍。

为此必须在各步骤之间插入 5 个**非架构寄存器**（软件 ISA 看不到它们，仅在周期边界暂存上一步结果）：`IR`（指令寄存器）、`MDR`（内存数据寄存器）、`A`、`B`（读出的源操作数）以及 `ALUOut`（上拍 ALU 输出）。此外还需要 `OldPC` 锁存取指时的 `PC`：因为 `S0_Fetch` 已经把 `PC` 更新为 `PC+4`，后续 `S1_Decode` 要算 `PC+imm` 时得用原始的 `PC`。

```svg
<!-- caption: 图 4-2：多周期处理器共享 ALU/统一存储器抽象与核心有限状态转移（FSM） -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">多周期处理器控制器有限状态转移图（FSM：每步 ≤ 200 ps 逻辑延迟）</text>

  <defs>
    <marker id="arr4" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr4r" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--svg-rose)"/>
    </marker>
  </defs>

  <!-- S0: Fetch -->
  <rect x="30" y="106" width="108" height="62" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="84" y="128" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">S0: Fetch</text>
  <text x="84" y="144" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">IR ← Mem[PC]</text>
  <text x="84" y="159" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">PC ← PC + 4</text>

  <!-- S1: Decode -->
  <rect x="172" y="106" width="108" height="62" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="2"/>
  <text x="226" y="128" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">S1: Decode</text>
  <text x="226" y="144" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">A,B ← RF[rs1,2]</text>
  <text x="226" y="159" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">ALUOut ← PC+imm</text>

  <line x1="138" y1="137" x2="170" y2="137" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr4)"/>

  <!-- Branch S2: MemAdr (lw/sw) -->
  <rect x="330" y="42" width="112" height="50" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="386" y="63" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">S2: MemAdr</text>
  <text x="386" y="79" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">ALUOut ← A + imm</text>

  <!-- S6: Execute R -->
  <rect x="330" y="112" width="112" height="50" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="386" y="133" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">S6: ExecuteR</text>
  <text x="386" y="149" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">ALUOut ← A op B</text>

  <!-- S8: Branch -->
  <rect x="330" y="182" width="112" height="50" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="386" y="203" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">S8: Branch</text>
  <text x="386" y="219" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">if A==B: PC←ALUOut</text>

  <!-- Arrows from S1 -->
  <polyline points="280,122 304,122 304,67 328,67" fill="none" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr4)"/>
  <text x="303" y="61" text-anchor="middle" font-size="9" fill="var(--svg-amber)" font-family="var(--font-mono)">lw/sw</text>
  <line x1="280" y1="137" x2="328" y2="137" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr4)"/>
  <text x="304" y="131" text-anchor="middle" font-size="9" fill="var(--svg-green)" font-family="var(--font-mono)">R-type</text>
  <polyline points="280,152 304,152 304,207 328,207" fill="none" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr4)"/>
  <text x="303" y="220" text-anchor="middle" font-size="9" fill="var(--svg-rose)" font-family="var(--font-mono)">beq</text>

  <!-- S3: MemRead -->
  <rect x="486" y="34" width="108" height="44" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="540" y="53" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">S3: MemRead</text>
  <text x="540" y="68" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">MDR←Mem[ALUOut]</text>

  <!-- S5: MemWrite -->
  <rect x="486" y="88" width="108" height="40" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="540" y="105" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">S5: MemWrite</text>
  <text x="540" y="120" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">Mem[ALUOut]←B</text>

  <!-- S7: ALUWB -->
  <rect x="486" y="138" width="108" height="42" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="540" y="156" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">S7: ALUWB</text>
  <text x="540" y="171" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">RF[rd]←ALUOut</text>

  <!-- S4: MemWB -->
  <rect x="628" y="34" width="102" height="44" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="679" y="53" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">S4: MemWB</text>
  <text x="679" y="68" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)" font-family="var(--font-mono)">RF[rd]←MDR</text>

  <!-- Arrows -->
  <line x1="442" y1="56" x2="484" y2="56" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr4)"/>
  <text x="462" y="50" text-anchor="middle" font-size="8.5" fill="var(--svg-muted)">lw</text>
  <polyline points="442,76 462,76 462,108 484,108" fill="none" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr4)"/>
  <text x="462" y="102" text-anchor="middle" font-size="8.5" fill="var(--svg-muted)">sw</text>
  <line x1="594" y1="56" x2="626" y2="56" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr4)"/>
  <polyline points="442,137 464,137 464,159 484,159" fill="none" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr4)"/>

  <!-- Return arcs to S0 -->
  <polyline points="679,34 679,22 742,22 742,256 84,256 84,170" fill="none" stroke="var(--svg-rose)" stroke-width="1.3" stroke-dasharray="4,3" marker-end="url(#arr4r)"/>
  <polyline points="594,108 742,108" fill="none" stroke="var(--svg-rose)" stroke-width="1.1" stroke-dasharray="4,3"/>
  <polyline points="594,159 742,159" fill="none" stroke="var(--svg-rose)" stroke-width="1.1" stroke-dasharray="4,3"/>
  <polyline points="442,207 742,207" fill="none" stroke="var(--svg-rose)" stroke-width="1.1" stroke-dasharray="4,3"/>

  <!-- Cycle count summary labels -->
  <text x="380" y="270" text-anchor="middle" font-size="11" fill="var(--svg-muted)">指令周期数：lw = 5 拍  |  sw = 4 拍  |  R-type / addi = 4 拍  |  beq / jal = 3 拍（执行完毕统一返回 S0）</text>
</svg>
```

下面追踪一条 `lw` 在多周期控制器里的完整 5 拍微操作控制信号表（`ALUSrcB`: `00=B, 01=4, 10=imm`；`ALUSrcA`: `00=PC, 01=OldPC, 10=A`）：

| 状态 | 动作 (RTL) | `IorD` | `IRWrite` | `PCWrite` | `ALUSrcA` | `ALUSrcB` | `ALUOp` | `RegWrite` |
| :---: | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `S0_Fetch` | `IR←Mem[PC]; OldPC←PC; PC←PC+4` | `0` | `1` | `1` | `00` | `01`（`4`） | `00`（`+`） | `0` |
| `S1_Decode` | `A,B←RF; ALUOut←OldPC+imm` | `X` | `0` | `0` | `01` | `10`（`imm`） | `00`（`+`） | `0` |
| `S2_MemAdr` | `ALUOut←A+imm` | `X` | `0` | `0` | `10`（`A`） | `10`（`imm`） | `00`（`+`） | `0` |
| `S3_MemRead` | `MDR←Mem[ALUOut]` | `1` | `0` | `0` | `X` | `X` | `X` | `0` |
| `S4_MemWB` | `RF[rd]←MDR` | `X` | `0` | `0` | `X` | `X` | `X` | `1` |

### 定量 CPI 计算：多周期一定比单周期快吗？

假设一段典型整数基准程序的指令占比为：`lw` 25%，`sw` 10%，`R-type`/`addi` 45%，`beq` 15%，`jal` 5%。多周期各指令拍数为 `lw=5, sw=4, R=4, beq=3, jal=3`，于是平均 CPI 为：

```text
CPI_MC = 0.25*5 + 0.10*4 + 0.45*4 + 0.15*3 + 0.05*3
       = 1.25 + 0.40 + 1.80 + 0.45 + 0.15
       = 4.05
```

现在算最关键的一笔账——**平均每条指令耗时 = CPI × 时钟周期**：

- **单周期处理器**：`T_SC = 840 ps`，`CPI=1`，每条指令耗时 **840.0 ps**。
- **理想多周期（忽略中间寄存器开销）**：每拍取最慢单步 `Mem = 200 ps`（主频高达 5.0 GHz），每条指令平均耗时 `4.05 × 200 = 810.0 ps`，仅仅比单周期快 **1.037 倍**！
- **计入真实寄存器开销（`t_cq + t_su = 20 ps`）**：每拍被迫拉长到 220 ps，每条指令平均耗时 `4.05 × 220 = 891.0 ps`，**反而比单周期慢了 6%！**

这揭示了体系结构里一条发人深省的真理：**“主频更高”绝不等于“跑得更快”**！多周期最大的真正贡献是省掉重复硬件、为变长指令（如浮点除法 20 拍）留出弹性，以及自然催生了下一章的**五段流水线**（让 5 个步骤在不同指令间**重叠并行**，同时拿到 220 ps 高主频和接近 1.0 的 CPI）。

下面把不同指令分布下的账本写成可复用的 Python 脚本 `cpi_ledger.py`，改一改占比就能看趋势：

```python
# cpi_ledger.py：单周期 vs 多周期账本（单位 ps）
SINGLE = 840.0        # 单周期 lw 关键路径
T_MC_IDEAL = 200.0    # 多周期最慢单步（内存）
T_MC_REAL = 220.0     # 计入中间寄存器 t_cq + t_su
CYC = {"lw": 5, "sw": 4, "r": 4, "beq": 3, "jal": 3}

MIXES = {
    "典型整数": {"lw": 0.25, "sw": 0.10, "r": 0.45, "beq": 0.15, "jal": 0.05},
    "计算密集": {"lw": 0.10, "sw": 0.05, "r": 0.65, "beq": 0.15, "jal": 0.05},
    "访存密集": {"lw": 0.40, "sw": 0.20, "r": 0.25, "beq": 0.10, "jal": 0.05},
}

for name, mix in MIXES.items():
    cpi = sum(mix[k] * CYC[k] for k in CYC)
    t_ideal = cpi * T_MC_IDEAL
    t_real = cpi * T_MC_REAL
    print(f"{name}: CPI={cpi:.2f}  T_inst(理想)={t_ideal:.1f} ps  "
          f"T_inst(真实)={t_real:.1f} ps  相对单周期={SINGLE / t_real:.3f}x")

# 只有 R 与 beq 时，解 (4 - p) * 220 < 840
threshold = 4 - SINGLE / T_MC_REAL
print(f"若程序只有 R 与 beq：beq 占比 > {threshold * 100:.2f}% 时，真实多周期才反超单周期")
```

预期输出：

```text
典型整数: CPI=4.05  T_inst(理想)=810.0 ps  T_inst(真实)=891.0 ps  相对单周期=0.943x
计算密集: CPI=3.90  T_inst(理想)=780.0 ps  T_inst(真实)=858.0 ps  相对单周期=0.979x
访存密集: CPI=4.25  T_inst(理想)=850.0 ps  T_inst(真实)=935.0 ps  相对单周期=0.898x
若程序只有 R 与 beq：beq 占比 > 18.18% 时，真实多周期才反超单周期
```

> [!TIP]
> 在 Windows 的旧控制台里，Python 中文输出可能显示乱码；先执行 `chcp 65001`，或在 PowerShell 里设置 `$env:PYTHONUTF8=1` 再运行即可。账本数值不受编码影响。

顺带补充两个经常被追问的设计细节：

1. **`jal` 与 `lui` 在多周期里各花几拍？** 在 `S1_Decode` 中硬件已利用 `OldPC` 算好 `ALUOut = OldPC + imm`，因此 `jal` 只需在新增的第 3 拍 `S9_Jump` 里同时完成 `RF[rd] = PC`（注意此时 `PC` 已是 `OldPC + 4`！）与 `PC = ALUOut`，合计 **3 拍**即可收工；`lui` 更简单，从 `S1` 直达 `S10_LUI` 将 `imm` 写回 `rd`，仅需 **3 拍**。
2. **为什么不直接给单周期做“动态变长时钟”（`lw` 走 840 ps、`jal` 走 340 ps）？** 理论上的确可行，称为**异步/自定时数据通路**；但在真实数字芯片里，动态切换时钟频率需要锁相环（PLL）稳定时间或复杂的多相脉冲门控网络，跨时钟域静态时序分析（STA）与片外总线同步都会成倍复杂化。因此工业界宁愿坚持单一固定时钟周期，再用多周期或流水线把每个周期切均匀。

<details>
<summary>数学推导（可选看）：平均 CPI、每条指令耗时与多周期反超阈值</summary>

**平均 CPI**：设指令类型 i 的占比为 `f_i`、周期数为 `c_i`，则：

$$
\mathrm{CPI}_{\mathrm{MC}} = \sum_i f_i \cdot c_i
$$

代入典型分布：`0.25*5 + 0.10*4 + 0.45*4 + 0.15*3 + 0.05*3 = 4.05`。

**每条指令平均耗时**：

$$
T_{\mathrm{inst}} = \mathrm{CPI} \times T_{\mathrm{clk}}
$$

单周期：`1 × 840 ps = 840 ps`；理想多周期：`4.05 × 200 ps = 810 ps`，加速比 `840/810 ≈ 1.037`；真实多周期：`4.05 × 220 ps = 891 ps`，加速比 `840/891 ≈ 0.943`，即反而慢约 6%。

**反超阈值**：设程序只含 `R-type` 与 `beq`，`beq` 占比为 `p`，则 `R` 占比为 `1-p`，`CPI = 3p + 4(1-p) = 4 - p`。要求多周期耗时低于单周期：

$$
(4 - p) \times 220 < 840
$$

解得 `4 - p < 3.818`，即 `p > 0.182`（约 18.2%）。也就是说，只有分支占比足够高、把平均 CPI 从 4 拉低到 3.8 附近时，真实多周期才可能反超单周期；访存和算术密集型程序下，CPI 的上升会吃掉主频红利。

**为什么不能直接用主频比较**：两个设计的执行时间比是：

$$
\frac{T_{\mathrm{MC}}}{T_{\mathrm{SC}}} = \frac{\mathrm{CPI}_{\mathrm{MC}}}{\mathrm{CPI}_{\mathrm{SC}}} \cdot \frac{T_{\mathrm{clk,MC}}}{T_{\mathrm{clk,SC}}}
$$

只有当 CPI 的增长倍数小于时钟周期的缩小倍数时，多周期才更快。本例中周期缩小 `840/220 ≈ 3.82` 倍，CPI 增大 `4.05/1 = 4.05` 倍，所以反而略慢。这个式子对“换 CPU”“开超线程”“加核”“提频”同样成立：别只看一个因子。

**流水线为什么能破局**：流水线把单条指令拆成 5 段，但让不同指令的段重叠。理想情况下 `CPI ≈ 1`，而 `T_clk` 接近单段（约 220 ps），于是 `T_inst ≈ 220 ps`，比单周期快约 3.8 倍；当然真实流水线还有冒险、气泡和 Cache 停顿，后面章节会算。

</details>

### 硬布线控制 vs 微程序控制

为了看清多周期如何用更少的硅片跑完同样的指令，先列出它相比单周期增删的核心硬件与逐拍信号激活清单：

| 部件 / 控制信号 | 单周期处理器 | 多周期处理器 | 关键设计意图 |
| --- | --- | --- | --- |
| 存储器 | IMem + DMem（2 块独立） | 单一统一 Memory | `IorD=0` 取指，`IorD=1` 访存 |
| 加法器 | 主 ALU + `PC+4` + `PC+imm`（共 3 个） | 仅 1 个主 ALU | `ALUSrcA`/`ALUSrcB` 分拍切换操作数 |
| 中间锁存器 | 仅 `PC` | 新增 `OldPC, IR, MDR, A, B, ALUOut` | 跨周期传递非架构中间结果 |
| `PCWrite` / `PCWriteCond` | 每拍无条件更新 | 仅 `S0_Fetch`（`PC+4`）或 `S8_Branch`（且 `Zero=1`）更新 | 防止多拍期间反复改写 `PC` |
| `IRWrite` | 无（组合线直驱） | 仅 `S0_Fetch` 置 `1` | 保护指令字不被 `S3` 访存数据冲掉 |

实现图 4-2 中的多周期控制器有两条经典技术路线：

| 维度 | 硬布线控制（Hardwired） | 微程序控制（Microprogrammed） |
| --- | --- | --- |
| 实现载体 | 纯组合逻辑门 + FSM 状态触发器（第 2 章三段式） | 控制存储器（ROM/SRAM Control Store）里的“微指令”表 |
| 速度 | 极快（仅数级门延迟） | 较慢（需读控制存储器并推进微 PC `µPC`） |
| 复杂度与可维护性 | 指令一多逻辑爆炸，改指令需重新综合布线 | 像写查表软件一样新增微码即可修复复杂指令 Bug |
| 水平 vs 垂直微码 | — | **水平微码**每位直连一根控制线（快、宽）；**垂直微码**高度编码后再译码（省 ROM、慢） |
| 典型应用 | RISC（RISC-V / ARM）与现代高性能核心主力 | CISC（如早期 x86/IBM S/360）及极少数复杂冷门指令微码 ROM |

**微程序控制存储器宽度算账**：假设一颗复杂处理器一共有 30 根独立控制线、控制存储器共有 256 条微指令（地址 8 bit）：

- 若用**完全水平微码**（零译码）：每条微指令需 30 位控制位 + 8 位下址字段 + 2 位跳转模式 = 40 位，总 ROM 容量 `256 × 40 = 10,240 bit`。优点是微指令读出后**零译码延迟**直驱数据通路！
- 若用**垂直微码**（按互斥控制组做编码，例如把 8 个互斥的 ALU 操作压成 3 位）：微指令宽度可缩减到 16~20 位，ROM 省掉一半以上面积，代价是每根控制线前多插一层译码器延迟。现代 x86 CPU（如 Intel/AMD）甚至保留了一小块**可打补丁的微码 RAM（Microcode Update）**，操作系统开机时加载 CPU 微码更新就能在不换芯片的情况下修复硬件勘误表（Errata）甚至缓解部分安全漏洞！当然，微码更新也带来攻击面，微码作为“硬件补丁”的签名与加载策略是安全研究的热点。

<details>
<summary>数学推导（可选看）：微程序控制存储器宽度、水平/垂直微码与可补丁微码</summary>

**水平微码的宽度**：若控制线 `C` 根、微指令数 `M = 2^a`（`a` 位下址）、跳转模式 `b` 位，则每条微指令宽度为 `C + a + b`，总容量：

$$
\text{ROM bits} = M \times (C + a + b)
$$

代入 `C=30, M=256 (a=8), b=2`：`256 × (30+8+2) = 10,240 bit`。

**垂直微码的宽度**：把互斥的控制信号分组编码。例如 8 个互斥的 ALU 操作压成 3 位、4 个寄存器写端口选择压成 2 位，再加上少量必须独立控制的位（如 `MemRead`、`MemWrite`、`PCWrite`），总宽度可降到 16~20 位。容量变为 `256 × 16 ≈ 4,096 bit` 到 `256 × 20 = 5,120 bit`，比水平微码省一半以上；代价是每条控制线前加一级译码，关键路径增加若干门延迟，且微码可读性变差（需要查编码表）。

**水平 vs 垂直的取舍**：水平微码“宽而快”，适合控制信号多、时序紧、指令集简单的机器；垂直微码“窄而慢”，适合微指令多、控制复杂、面积敏感的 CISC。实际设计常混合使用：把关键、互斥少的信号直接下放，把成组的操作编码。

**可补丁微码的工程含义**：微码 ROM/RAM 在芯片内，CPU 启动时可由 BIOS/OS 加载更新。这样硬件勘误（Errata）或某些安全缓解（例如对特定指令序列的微码级联）、甚至新指令的“软扩展”都能在不大改硅片的情况下完成。代价是：微码更新必须有签名校验、版本匹配和回滚机制；攻击者若能让 CPU 执行恶意微码，影响在指令集之下，传统安全边界会失效。

**CPI 与流水线的区别**：多周期是“一条指令串行占用多个周期”，流水线是“多条指令的多个阶段重叠”。多周期 `CPI > 1`，流水线理想 `CPI ≈ 1`；两者都把 `T_clk` 降到单步/单段，但只有流水线能同时保持低 CPI。这是第 5 章的核心。

</details>

## 完整可运行 C 程序：性能账本与微程序状态机仿真

下面的零依赖 C 程序同时做了两件事：（1）定量计算单周期与多周期在不同指令分布下的吞吐对比；（2）用一张**微指令控制表（Control Store）**模拟多周期处理器逐拍执行一条 `lw`、`sw`、`add` 和 `beq`：

```c
#include <stdio.h>
#include <stdint.h>

/* 水平微指令结构体：每个字段直接对应一根硬件控制线 */
typedef struct {
    const char *name;
    uint8_t iord;      /* 0: PC, 1: ALUOut */
    uint8_t mem_read;
    uint8_t ir_write;
    uint8_t reg_write;
    uint8_t alu_op;    /* 0: ADD, 1: SUB, 2: FUNCT */
    uint8_t next_mode; /* 0: +1, 1: dispatch(opcode), 2: back to S0 */
} MicroInst;

static const MicroInst control_store[] = {
    [0] = {"S0_Fetch",   0, 1, 1, 0, 0, 0},
    [1] = {"S1_Decode",  0, 0, 0, 0, 0, 1},
    [2] = {"S2_MemAdr",  0, 0, 0, 0, 0, 0},
    [3] = {"S3_MemRead", 1, 1, 0, 0, 0, 0},
    [4] = {"S4_MemWB",   0, 0, 0, 1, 0, 2},
    [5] = {"S5_MemWr",   1, 0, 0, 0, 0, 2},
    [6] = {"S6_ExecR",   0, 0, 0, 0, 2, 0},
    [7] = {"S7_ALUWB",   0, 0, 0, 1, 0, 2},
    [8] = {"S8_Branch",  0, 0, 0, 0, 1, 2},
};

static int dispatch_opcode(uint8_t opcode) {
    if (opcode == 0x03 || opcode == 0x23) return 2; /* lw / sw */
    if (opcode == 0x33) return 6;                   /* R-type */
    if (opcode == 0x63) return 8;                   /* beq */
    return 0;
}

static void trace_inst(const char *label, uint8_t opcode) {
    int upc = 0, cycles = 0;
    printf("执行 %-8s (opcode=0x%02x): ", label, opcode);
    while (1) {
        const MicroInst *m = &control_store[upc];
        cycles++;
        printf("%s%s", m->name, m->next_mode == 2 ? "" : " -> ");
        if (m->next_mode == 0) {
            if (upc == 2 && opcode == 0x23) upc = 5; /* sw 分支 */
            else upc = upc + 1;
        } else if (m->next_mode == 1) {
            upc = dispatch_opcode(opcode);
        } else {
            break;
        }
    }
    printf("  [共 %d 拍]\n", cycles);
}

int main(void) {
    /* 1. 关键路径与性能对比 */
    const double t_sc = 840.0; /* lw 最慢路径 ps */
    const double cpi_mc = 0.25*5 + 0.10*4 + 0.45*4 + 0.15*3 + 0.05*3;
    const double t_mc_ideal = 200.0;
    const double t_mc_real  = 220.0; /* 计入 20ps 非架构寄存器开销 */

    puts("=== 单周期 vs 多周期定量对比 ===");
    printf("单周期:   CPI=1.00, T_clk=%.0f ps (%.2f GHz), T_inst=%.1f ps\n",
           t_sc, 1000.0 / t_sc, t_sc);
    printf("理想多周期: CPI=%.2f, T_clk=%.0f ps (%.2f GHz), T_inst=%.1f ps (加速 %.3fx)\n",
           cpi_mc, t_mc_ideal, 1000.0 / t_mc_ideal, cpi_mc * t_mc_ideal,
           t_sc / (cpi_mc * t_mc_ideal));
    printf("真实多周期: CPI=%.2f, T_clk=%.0f ps (%.2f GHz), T_inst=%.1f ps (加速 %.3fx)\n",
           cpi_mc, t_mc_real, 1000.0 / t_mc_real, cpi_mc * t_mc_real,
           t_sc / (cpi_mc * t_mc_real));

    puts("\n=== 微程序控制存储器逐拍轨迹 ===");
    trace_inst("lw",     0x03);
    trace_inst("sw",     0x23);
    trace_inst("add",    0x33);
    trace_inst("beq",    0x63);
    return 0;
}
```

编译运行：

```bash
gcc -O2 -Wall -Wextra -std=c11 ch04_perf.c -o ch04_perf && ./ch04_perf
```

预期输出：

```text
=== 单周期 vs 多周期定量对比 ===
单周期:   CPI=1.00, T_clk=840 ps (1.19 GHz), T_inst=840.0 ps
理想多周期: CPI=4.05, T_clk=200 ps (5.00 GHz), T_inst=810.0 ps (加速 1.037x)
真实多周期: CPI=4.05, T_clk=220 ps (4.55 GHz), T_inst=891.0 ps (加速 0.943x)

=== 微程序控制存储器逐拍轨迹 ===
执行 lw       (opcode=0x03): S0_Fetch -> S1_Decode -> S2_MemAdr -> S3_MemRead -> S4_MemWB  [共 5 拍]
执行 sw       (opcode=0x23): S0_Fetch -> S1_Decode -> S2_MemAdr -> S5_MemWr  [共 4 拍]
执行 add      (opcode=0x33): S0_Fetch -> S1_Decode -> S6_ExecR -> S7_ALUWB  [共 4 拍]
执行 beq      (opcode=0x63): S0_Fetch -> S1_Decode -> S8_Branch  [共 3 拍]
```

**从这段输出你应该读出三件事**：

1. 单周期尽管 CPI=1，但 `T_clk` 被 840 ps 锁死，`T_inst=840 ps`；多周期把周期压到 200/220 ps，却因为 CPI=4.05，平均每条指令耗时并没有显著下降，真实情况下还更慢。
2. 微程序的“程序计数器”是 `µPC`，每条微指令执行时驱动一组控制线；`S1_Decode` 之后根据 opcode **分派**到不同状态，这就是微程序里的“分支”。
3. 不同指令的拍数不同：`lw` 5 拍、`sw` 4 拍、`R` 4 拍、`beq` 3 拍；这解释了为什么平均 CPI 是各指令 CPI 的加权和，而不是某个固定值。

<details>
<summary>数学推导（可选看）：从 C 程序到 CPI/IPC 与 perf 计数器换算</summary>

**C 程序里的账本**：`cpi_mc = Σ f_i × cycles_i = 4.05`；`T_inst = CPI × T_clk`；`加速比 = T_sc / T_mc`。程序输出中 `1.037x` 是理想多周期，`0.943x` 是真实多周期；注意加速比大于 1 表示“比单周期快”，小于 1 表示“更慢”。

**用 perf 实测 CPI/IPC**：在真实 CPU 上运行一段程序，`perf stat` 会给出 `cycles`（时钟周期数）和 `instructions`（退休指令数），于是：

$$
\mathrm{CPI}_{\mathrm{measured}} = \frac{\text{cycles}}{\text{instructions}}, \qquad \mathrm{IPC} = \frac{\text{instructions}}{\text{cycles}} = \frac{1}{\mathrm{CPI}}
$$

例如测得 `cycles = 3.0e9`、`instructions = 1.0e9`，则 CPI ≈ 3.0、IPC ≈ 0.33；若测得 `cycles = 1.0e9`、`instructions = 2.0e9`，则 CPI ≈ 0.5、IPC ≈ 2.0——这并不矛盾，说明 CPU 每个周期退休了约 2 条指令（超标量/乱序，第 6 章）。

**与铁三角对账**：若程序执行时间为 `T` 秒、平均有效频率为 `f_eff`，则 `cycles = T × f_eff`；`instructions` 就是 `IC`。于是：

$$
T = \frac{\mathrm{cycles}}{f_{\mathrm{eff}}} = \frac{\mathrm{IC} \times \mathrm{CPI}}{f_{\mathrm{eff}}}
$$

这和教材的 `T_exec = IC × CPI × T_clk` 完全同构，只不过真实 CPU 的 `f_eff` 会受频率调节、Turbo、温度、其他负载影响，`cycles` 也可能被 `perf` 以多路复用方式估算。比较两次测量时，要保证相同程序、相同输入、相同编译选项、相近机器状态，最好固定 CPU 核（`taskset`）并重复多次。

**为什么实测 CPI 不能直接和单周期 CPI=1、多周期 CPI=4.05 比**：单周期/多周期是教学模型；真实 CPU 可能每个周期发射多条指令，IPC 可大于 1；同时 Cache miss、分支预测失败、内存延迟会造成停顿，让 CPI 远大于流水线理想值。`perf stat` 的 `instructions` 还包括内核/动态链接器等额外指令，做精细分析时要用 `perf stat -e instructions:u` 只看用户态，或对同一进程做差分。

**测量噪声**：共享机器上 `cycles` 会受邻居、Turbo、频率调节影响；用 `taskset -c N` 固定核、`-r 3` 重复、比较中位数、先预热（warm-up）再测；对短程序放大工作量，避免启动开销占主导。`perf stat` 的 `task-clock` 与 `seconds time elapsed` 可以帮你判断是不是被调度/IO 拖慢。

</details>

## 面试高频与速查

**Q：单周期处理器为什么 CPI=1，却仍然很慢？** A：CPI=1 意味着每条指令占一个周期，但周期长度必须等于最慢指令（`lw`）的最长组合路径，且一个周期内串行完成 IF/ID/EX/MEM/WB；其他快指令也得等满 840 ps。所以“CPI 低”不等于“时间短”，还要看 `T_clk`。

**Q：为什么单周期要分离 IMem 和 DMem，还要三个加法器？** A：单周期内同一时刻既要取指令又要读写数据，单个存储器端口不够，只能物理分开；`PC+4`、`PC+imm`、主 ALU 的运算在同一周期都可能发生，不能复用同一个加法器，只能各配一个。多周期把这些操作分到不同拍，就能复用。

**Q：多周期主频更高，为什么不一定更快？** A：多周期把每拍压到最慢单步（约 200 ps），但一条指令要串行占 3~5 拍，CPI 升到 4 左右；若每拍还有 20 ps 的寄存器开销，`CPI × T_clk` 可能反而大于单周期。记住 `T_inst = CPI × T_clk`，不能只看主频。

**Q：多周期里的 `OldPC`、`IR`、`MDR`、`A`、`B`、`ALUOut` 是干什么的？为什么 `S0_Fetch` 已经更新 `PC`，还要 `OldPC`？** A：`IR` 保存当前指令；`MDR` 暂存内存读出的数据；`A`、`B` 保存读出的两个源操作数；`ALUOut` 保存上一步 ALU 结果；它们都是**非架构寄存器**，软件看不到，只在多周期边界传递中间值。`OldPC` 保存取指前的 PC：`S0_Fetch` 取指后把 `PC` 更新为 `PC+4` 是顺序执行的基础，但 `beq`/`jal` 目标是 `OldPC+imm`，必须用旧 PC，否则会多 4 字节。

**Q：控制单元为什么分两级译码？`sub` 的条件为什么不能只看 `funct7[5]`？** A：两级译码让主控只看 opcode 产生 `ALUOp`，下级只看 `funct3/funct7`，真值表更小、RTL 更清晰。`addi` 的 `inst[30]` 是立即数 `imm[10]`，负数时为 1，和 `sub` 的 `funct7[5]=1` 撞车；用 `opcode[5] & funct7[5]` 才能只在 R 型里识别 `sub`。

**Q：硬布线控制和微程序控制怎么选？水平微码和垂直微码有什么区别？** A：硬布线用组合逻辑+FSM，快、面积小，适合指令少而规整的 RISC；微程序把控制信号存成微指令表，改指令/修 bug 只需改 ROM，适合指令复杂、需要兼容性或可打补丁的 CISC。水平微码每一位直接对应一根控制线，宽而快、零译码；垂直微码把互斥的控制信号编码成少量位，窄、省 ROM，但要多一级译码、速度慢。现代 CPU 常混合：核心指令硬布线，复杂/冷门指令走微码，按控制线数量、微指令条数和时序预算折中。

**Q：CPI 和 IPC 是什么？怎么用 `perf` 测？** A：CPI = cycles / instructions，IPC = instructions / cycles = 1/CPI。用 `perf stat -e cycles,instructions` 采集两个计数，相除即可；还可以加上 `branches,branch-misses` 看分支、`cache-references,cache-misses` 看缓存，定位是“指令多”还是“每条指令慢”。注意事件名/可用性随 CPU 架构和内核版本不同，用 `perf list` 查。

**Q：为什么实测 IPC 可能大于 1、CPI 小于 1？** A：现代 CPU 是超标量、乱序执行，一个周期可以发射/退休多条指令（第 6 章），所以指令数可以大于周期数；而单周期/多周期的 CPI 是教学模型，不要直接套到真实 CPU 上。Cache miss、分支错误、依赖链会让 CPI 上升，可能远大于 1。

**Q：如果要给单周期加 `jalr`，需要改什么？** A：`jalr` 目标是 `(R[rs1] + sext(imm)) & ~1`，正好可复用主 ALU（`ALUSrc=1`、`ALUOp=ADD`）；把 `PCSrc` 从 2:1 扩成 3:1，新增 ALU 结果（最低位清零）这一路；`ResultSrc` 仍选 `PC+4`、`RegWrite=1` 写回 `rd`。几乎零额外加法器成本。

**Q：单周期、多周期、流水线怎么选？** A：教学/极简嵌入式可用单周期，但主频低；多周期省硬件、适合复杂多拍指令，但 CPI 高；真实高性能 CPU 用流水线（再加超标量/乱序），把“阶段重叠”与“低 CPI”同时拿到。看下表速查：

| 维度 | 单周期 | 多周期 | 五段流水线（第 5 章） |
| --- | --- | --- | --- |
| CPI | 恒为 1 | 3~5（按指令） | 理想 ≈1，有冒险时 >1 |
| 时钟周期 | 最慢整条指令路径（如 840 ps） | 最慢单步 + 寄存器开销（如 220 ps） | 最慢阶段 + 寄存器开销 |
| 硬件 | 复制 IMem/DMem、3 个加法器 | 复用存储器/ALU，加中间寄存器 | 阶段寄存器 + 转发/冒险控制 |
| 主要问题 | 木桶效应、主频低 | CPI 高、指令串行 | 冒险、气泡、分支预测、Cache |
| 典型用途 | 教学、极简 MCU | 教学、早期 CISC、复杂多拍指令 | 现代通用 CPU 基础 |

**一句话记住**：

- `T_exec = IC × CPI × T_clk`：性能是三笔账，不是 GHz 一个数。
- 单周期用硬件复制换 CPI=1，但周期被 `lw` 卡死；多周期用复用换高主频，但 CPI 涨到 4 左右。
- 多周期“高主频不一定快”：`T_inst = CPI × T_clk`，真实情况下可能比单周期还慢。
- 控制译码分两级；`sub` 条件用 `opcode[5] & funct7[5]`，否则负数 `addi` 会变减法。
- 硬布线快、微码活；水平微码宽而快、垂直微码窄而慢；真实 CPU 的 CPI/IPC 要用 `perf stat` 实测。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 执行 `addi x1, x2, -1` 却算出了 `x2 - (-1)` 或错误减法 | `ALUControl` 只用 `funct7[5]`（即 `inst[30]`）区分 `add/sub`，忘了负数立即数该位恰好也是 1 | 条件写死为 `opcode[5] & funct7[5]`（仅当确实是 R 型指令时才看 `funct7[5]`） |
| 单周期仿真里 `lw`/`sw` 读出了错位地址 | 忘记 `IMem`/`DMem` 按字节编址而内部数组按 32 位字索引，把 `PC` 直接当数组下标 | 传给字数组时使用 `addr[31:2]`（右移 2 位），并检查低 2 位是否为 `00` |
| 多周期 CPU 执行 `beq` 时跳转目标算成 `PC+4+imm` 而非 `PC+imm` | `S0_Fetch` 结束时已经把 `PC` 改写为 `PC+4`，`S1_Decode` 再用 `PC` 就多加了 4 | 在 `S0` 额外用 `OldPC` 寄存器锁存原 `PC`，供 `S1` 计算分支目标 |
| 多周期控制器 `IR` 在 `S3_MemRead` 阶段被读出来的内存数据冲掉 | 忘记关闭 `IRWrite` 使能，数据存储器返回的值同时写进了 `IR` 与 `MDR` | 严格保证 `IRWrite=1` **仅**在 `S0_Fetch` 状态有效 |
| 盲目把“高主频”等同于“高性能” | 忽视 `CPI` 暴涨与非架构寄存器延迟开销，多周期反而输给单周期 | 永远用 CPU 铁三角 `T_exec = IC × CPI × T_clk` 做端到端算账，并用 `perf` 验证 |
| 加了 `bge`/`slt`/`mul` 后仿真结果不对 | 本章数据通路只实现了 `beq` 的相等比较，`bge` 需要 `SLT`/`N XOR V`；`mul` 属于 RV32M，不在 RV32I 数据通路里 | 扩展 ALU 支持 `SLT`，增加 `bge` 控制（`funct3=101`）；`mul` 加乘法器或复用迭代乘法；先跑指令级测试 |
| `jal`/`lui` 写回的值不对 | `ResultSrc` 接错：`jal` 应选 `PC+4`，`lui` 应选立即数/Pass B；`lui` 若走 ALU ADD 会把 `rs1` 加进去 | 按控制表逐项核对：`jal` 的 `ResultSrc=10`、`lui` 的 `ALUOp=11`、`RegWrite=1`；用单指令定向测试 |
| `sw` 后寄存器堆被莫名改写 | `sw` 的 `RegWrite` 误设为 1，或 `ResultSrc` 的 don't care 被实现成写回 | `sw` 的 `RegWrite=0`、`MemWrite=1`；X 状态在 RTL 里显式置 0 或按安全默认值处理 |
| 分支不跳转/总是跳转，或 `PC` 停在原地 | `PCSrc` 的“`Zero` 与 `Branch` 相或、再与 `Jump` 相或”的逻辑写错；`PCWrite` 在分支未命中时也被错误使能；或 `Branch` 与 `beq` 的 `funct3` 不匹配 | 在仿真里打印 `PC`、`Zero`、`Branch`、`Jump`、`PCSrc` 逐拍值；确认 `beq` 用 SUB 后 `Zero=1` 表示相等；核对 `PCWrite` 条件 |
| 用 `perf stat` 测 CPI/IPC 波动很大、无法对账 | 未固定 CPU/未预热/短程序启动开销大/CPU 频率调节/Turbo/其他负载；`perf` 计数器被多路复用缩放 | `taskset -c N` 固定核、`-r 3` 重复、预热后测、放大工作量；用 `task-clock`/`seconds time elapsed` 判断是否被调度干扰；比较同一程序的不同版本而非跨机绝对数 |
| 把 `perf stat` 的 `instructions` 当成程序的 `IC` 做精确比较 | 计数器包含动态链接器、内核、库函数指令；不同编译选项/不同输入会改变指令数 | 用 `instructions:u` 只看用户态，或用同一进程/同一输入的差分；明确测量边界，别把“整个进程”和“热点函数”混为一谈 |

### 排错命令与定位步骤

1. **先把账本跑起来，确认逻辑自洽**：`gcc -O2 -Wall -Wextra -std=c11 ch04_perf.c -o ch04_perf && ./ch04_perf`（或运行 `cpi_ledger.py`）。检查 `CPI=4.05`、`T_inst=891 ps`、微程序轨迹拍数是否与预期一致；如果拍数不对，先查 FSM 状态转移，而不是查性能。
2. **用 `perf stat` 采集真实计数**：`perf stat -e cycles,instructions,branches,branch-misses ./app`；用 `instructions/cycles` 得 IPC、`cycles/instructions` 得 CPI。若报 `Permission denied`，说明 `perf_event_paranoid` 限制或容器权限不足；换有权限的主机/容器，或在得到授权后由管理员调整 `kernel.perf_event_paranoid`，不要在生产机上随意改。
3. **重复、固定核、看噪声**：`taskset -c 0 perf stat -r 3 -e cycles,instructions,branches,branch-misses -- ./app`；若 `-r` 报告方差很大（方差百分比高），检查 Turbo/频率调节、其他进程、NUMA、是否命中同一 Cache；先跑热身循环再测。
4. **拆分瓶颈并对底层指令**：加 `cache-references,cache-misses` 看内存；加 `branches,branch-misses` 看分支；用 `perf record -g -- ./app` + `perf report` 找热点函数；用 `perf stat -e instructions:u` 排除内核/动态链接器噪声；再用 `objdump -d` 看热点循环有没有被向量化、有没有意外函数调用或慢指令，比较 `-O0`/`-O1`/`-O2` 的指令数与 CPI，判断优化是减少了 `IC`、降低了 `CPI`，还是只是换了频率。同时对照 `lscpu` 的主频/缓存/Turbo 信息，解释“为什么这台机器 CPI 不同”。
5. **确认模型边界**：教学单周期/多周期不是真实 CPU；如果你用 `perf` 测到 CPI 小于 1 或 IPC 大于 1，不要怀疑计数器坏了，先想到“超标量/乱序”。若用 RTL 仿真器，统计“周期数”与“退休指令数”时要注意仿真器是否把停顿、流水线冲刷算进去。

### 工程实践建议

- **先量后调**：CPU 密集问题先用 `perf stat` 看 `instructions` 与 `cycles`，判断是 `IC` 大还是 `CPI` 大；算法/编译优化降 `IC`，数据布局/分支/缓存优化降 `CPI`；不要一上来就“加机器/提频”。
- **固定实验条件**：同一程序、同一输入、同一编译选项、同一 CPU 核（`taskset`）、预热、多次重复取中位数；记录 `perf stat` 的方差与机器负载。跨代/跨云比较时同时看 GHz、IPC、Cache、内存带宽，而不是只看核心数。
- **理解教学模型与真实 CPU 的差距**：单周期/多周期的 CPI 不能直接套到真实 CPU；真实 CPU 超标量、乱序、多级 Cache、分支预测、TLB、NUMA 都会影响 `CPI`。用 `perf` 的事件解释差异，而不是硬套 4.05。
- **多核与 Cache 线索**：`perf stat -e cache-references,cache-misses` 能看出访存是否在拖 `CPI`；多线程程序若指令数不多但 `CPI` 偏高，可用 `perf c2c`（较新内核/perf 支持，具体可用性用 `perf list` 或 `perf c2c --help` 确认）查缓存行争用/伪共享，再用按 Cache 行对齐的 padding 或线程局部累加修复；第 7 章会展开 MESI 与伪共享。
- **微码与可维护性**：硬布线适合指令少、时序紧的 RISC；微码适合复杂指令、需要勘误修复或兼容旧指令的 CISC；微码更新要有签名与回滚策略，别把“可打补丁”当成免费的安全红利。
- **性能预算要留余量**：教学模型的 `840 ps` 只是 illustrative；真实设计要处理工艺角（PVT）、时钟偏斜、布线延迟、功耗与散热。做架构评估时先建立“周期级账本”，再用 RTL/模拟器验证，别用单点数值下结论。
- **从单周期到流水线**：单周期图是理解流水线的基础；把 IF/ID/EX/MEM/WB 的中间寄存器加进去，就得到五段流水线。先把本章的数据通路和控制表吃透，第 5 章的冒险与转发会容易很多。

## 实战小任务

**任务：用 `perf stat` 给一个 C 循环算 CPI/IPC，判断它是“指令多”还是“每条指令慢”（约 25–30 分钟）**

**目标**：编译一个分支版和一个无分支版循环，用 `perf stat` 采集 `cycles/instructions/branches/branch-misses`，计算 CPI、IPC、分支错误率，解释结果与教学模型（单周期 CPI=1、多周期 CPI=4.05）的差异。

**步骤**：

1. 新建 `branchy.c`：用伪随机数据做“大于阈值就累加”，`mode=0` 走分支，`mode=1` 走位掩码无分支；两个函数都加 `noinline`，避免被优化掉/内联。

```c
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>

#define N (1u << 20)
static uint32_t a[N];

__attribute__((noinline))
uint64_t sum_branchy(const uint32_t *p, size_t n, uint32_t th) {
    uint64_t s = 0;
    for (size_t i = 0; i < n; i++) {
        if (p[i] >= th) s += p[i];
    }
    return s;
}

__attribute__((noinline))
uint64_t sum_branchless(const uint32_t *p, size_t n, uint32_t th) {
    uint64_t s = 0;
    for (size_t i = 0; i < n; i++) {
        uint32_t x = p[i];
        uint32_t mask = (uint32_t)-(int32_t)(x >= th); /* 真则全 1，假则全 0 */
        s += (uint64_t)(x & mask);
    }
    return s;
}

int main(int argc, char **argv) {
    int mode = (argc > 1) ? atoi(argv[1]) : 0;
    for (uint32_t i = 0; i < N; i++) {
        a[i] = (uint32_t)((i * 2654435761u) >> 8); /* 高位伪随机 */
    }
    uint32_t th = 1u << 23;
    volatile uint64_t sink = 0;
    for (int r = 0; r < 50; r++) {
        sink += (mode == 0) ? sum_branchy(a, N, th) : sum_branchless(a, N, th);
    }
    printf("mode=%d result=%llu\n", mode, (unsigned long long)sink);
    return 0;
}
```

2. 编译；为避免编译器把分支转成条件传送/向量化，GCC 上用 `-O2` 显式关闭 if-conversion 与向量化（其他编译器可退回 `-O1`，并用 `objdump -d` 确认 `sum_branchy` 里确实有条件分支）：

```bash
gcc -O2 -fno-tree-vectorize -fno-if-conversion -fno-if-conversion2 -std=c11 branchy.c -o branchy
./branchy 0   # 预期 mode=0 result=329852821721350
./branchy 1   # 预期 mode=1 result=329852821721350（两个结果必须一致）
objdump -d branchy | sed -n '/<sum_branchy>/,/^$/p' | head -30   # 确认看到条件跳转
```

3. 用 `perf stat` 分别测两种模式（数值随机器不同，重点看趋势和计算出的 CPI/IPC）。`taskset` 固定核、`-r 3` 重复：

```bash
taskset -c 0 perf stat -r 3 -e cycles,instructions,branches,branch-misses -- ./branchy 0
taskset -c 0 perf stat -r 3 -e cycles,instructions,branches,branch-misses -- ./branchy 1
```

4. 记录两个模式的值，按下面公式手算或写脚本算：

```text
CPI = cycles / instructions        IPC = instructions / cycles
分支错误率 = branch-misses / branches
```

**预期输出**：

- 程序 stdout 固定为 `mode=0 result=329852821721350` 与 `mode=1 result=329852821721350`（结果一致说明无分支版本语义正确）。
- `perf stat` 的计数器数值因 CPU 型号、频率、内核、编译器版本不同而不同；应观察到的趋势是：
  - `mode=0`（分支版）的 `branches` 明显更多（每次迭代一个数据相关分支 + 循环分支），`branch-misses` 与分支错误率显著高于 `mode=1`；随机数据下数据分支错误率可能达到 20%~50%。
  - `mode=1`（无分支版）的 `branches` 少得多，`branch-misses` 主要来自循环分支（通常很低，常见小于 1%），`cycles` 通常更低、IPC 通常更高。
- 报告模板（把 `<...>` 换成实测值）：

```text
模式       cycles        instructions   CPI        IPC        branch-miss rate
branchy    <...>         <...>          <...>      <...>      <...>
branchless <...>         <...>          <...>      <...>      <...>
```

**验收标准**：

- 两个模式输出 `result` 相同，说明用位掩码代替分支没有改变语义。
- 能正确计算 CPI、IPC、分支错误率；能解释 `branchy` 的 `CPI` 为什么可能高于 `branchless`（分支预测失败导致流水线冲刷、重取指），以及 `branchless` 的 IPC 为什么可能大于 1（超标量、循环可并行/乱序执行）。
- 能把实测 CPI 与教学模型对照：单周期 `CPI=1` 是“一条指令占一个 840 ps 周期”，多周期 `CPI=4.05` 是“一条指令串行占多拍”，真实 CPU 的 CPI 是“多发射 + 停顿 + Cache/分支”综合结果，三者不能直接等同。
- 能说出至少一个让测量更可信的措施（固定核、重复、预热、放大工作量、`instructions:u`）。

**可选扩展**：

- 把数据改成“排序后”或“全大于阈值/全小于阈值”，看分支错误率如何变化；理解分支预测对规律的依赖。
- 加 `perf stat -e cache-references,cache-misses`，把数组大小从 1M 扩大到 64M，观察 Cache 未命中上升、CPI 上升，理解“每条指令慢”不一定是分支。
- 用 `perf record -g -- ./branchy 0` + `perf report` 看热点落在 `sum_branchy` 还是分配/输出；用 `objdump -d` 检查两个函数的汇编差异。
- 把真实的 `branchless` 思路改写成 `cmov`/掩码，和编译器自动生成的条件传送版本对比。

## 本章小结

- **单周期 CPU 用硬件复制换 CPI=1**：IMem/DMem 分离、3 个加法器、每条指令一拍完成；但时钟周期被最慢的 `lw`（840 ps）锁死，主频约 1.19 GHz，木桶效应严重。
- **控制逻辑用两级译码**：主控按 `opcode` 出 `ALUOp` 与控制字，`ALUControl` 再看 `funct3/funct7`；`sub` 必须用 `opcode[5] & funct7[5]`，否则负数 `addi` 会误判。
- **多周期 CPU 用复用换高主频**：统一存储器、单个 ALU、5 个非架构寄存器（`IR/MDR/A/B/ALUOut`）加 `OldPC`；`lw` 5 拍、`sw`/`R` 4 拍、`beq`/`jal` 3 拍，平均 CPI 约 4.05。
- **主频高不等于快**：`T_inst = CPI × T_clk`；多周期理想情况仅比单周期快 1.037 倍，计入 20 ps 寄存器开销后反而慢约 6%。只有 CPI 增幅小于周期降幅时，多周期才赢。
- **硬布线 vs 微程序**：硬布线快而紧凑，适合 RISC；微程序把控制信号存表，易扩展、可打补丁，适合复杂 CISC 指令；水平微码宽而快，垂直微码窄而慢。
- **实测与教学模型要分开看**：用 `perf stat` 测 `cycles/instructions/branches/cache` 计算 CPI/IPC；真实 CPU 超标量、乱序、Cache、分支预测会让 CPI 与 4.05 完全不同，甚至小于 1。

下一章（第 5 章），我们终于要把多周期里那 5 个干瞪眼排队的阶段**重叠起来**——构建经典的 **五段流水线**，正面迎战结构、数据、控制三大冒险，推导前递（Forwarding）布尔方程、Load-Use 气泡检测与两位饱和分支预测器！

## 动手练习与思考题

**练习 1（拓展 `jalr` 指令数据通路）**：在图 4-1 的单周期数据通路中，如果要新增无条件间接跳转指令 `jalr rd, offset(rs1)`（语义：`R[rd] = PC + 4; PC = (R[rs1] + sext(imm)) & ~1`），需要改动哪些多路选择器与控制连线？它能否复用主 ALU 算目标地址？

<details>
<summary>参考答案与解题思路</summary>

1. **完全可以复用主 ALU**！`jalr` 的目标是 `R[rs1] + sext(imm)`，正好就是 `ALUSrc = 1`、`ALUOp = 00 (ADD)` 时的主 ALU 输出。
2. 只需在 **`PCSrc` 多路选择器**上从 2:1 扩充为 **3:1**，新增第三路输入：`{ALU_Result[31:1], 1'b0}`（注意规范强制把最低位清零以保证 2 字节对齐）。
3. `ResultSrc` 继续选 `10`（`PC + 4`），`RegWrite = 1`，把返回地址写入 `rd`；`Jump` 控制信号对应 `jalr` 也要置位（或由 `PCSrc` 的独热编码直接控制）。因此新增 `jalr` 几乎零额外加法器成本。
4. 注意立即数字段：`jalr` 是 I 型，`imm = sext(inst[31:20])`；`rs1 = inst[19:15]`、`rd = inst[11:7]`，控制单元需识别 opcode `0x67` 与 `funct3=000`。

</details>

**练习 2（多周期反超阈值计算）**：在本章“真实多周期”假设下（`T_mc = 220 ps`，各指令拍数为 `lw=5, sw=4, R=4, beq=3, jal=3`，单周期 `T_sc = 840 ps`），如果一个程序没有 `lw` 和 `sw`，只包含 `R-type` 与条件分支 `beq`，那么 `beq` 占比至少达到多少时，真实多周期的平均每条指令耗时才能反超单周期？

<details>
<summary>参考答案与解题思路</summary>

设 `beq` 占比为 `p`，则 `R-type` 占比为 `1 - p`。多周期平均 CPI 为：

$$
\mathrm{CPI} = 3p + 4(1 - p) = 4 - p
$$

要求多周期耗时低于单周期耗时：

$$
(4 - p) \times 220 < 840 \implies 4 - p < \frac{840}{220} \approx 3.818 \implies p > \mathbf{0.182\;(18.2\%)}
$$

也就是说，只要 `beq` 占比超过 18.2%，多周期就能追平并反超单周期；反之，访存和算术密集型代码下，多周期的固定周期量化损耗会吞噬主频红利。

</details>

**练习 3（为什么单周期处理器中 `sw` 的关键路径是 720 ps 而非 640 ps）**：如果把 `DMem` 的延迟从 200 ps 进一步拉长到 400 ps（例如模拟极慢的片外 SRAM），单周期时钟周期和多周期（保持寄存器开销 20 ps、ALU 为 180 ps）的平均每条指令耗时分别是多少？（仍用 25% `lw`, 10% `sw`, 45% `R`, 15% `beq`, 5% `jal`。）

<details>
<summary>参考答案与解题思路</summary>

1. **单周期**：`sw` 的路径到 DMem 结束，比 `lw` 少了 `ResSrc MUX` 与 `RegW` 两段；所以 `sw` 是 720 ps 而非 640 ps。若只有 DMem 变慢 200 ps（IMem 仍 200 ps），`lw` 关键路径 = `20 + 200 + 100 + 20 + 180 + 400 + 20 + 100 = 1040 ps`；若 IMem 与 DMem 同材质都变慢（同到 400 ps），则 `lw = 20 + 400 + 100 + 20 + 180 + 400 + 20 + 100 = 1240 ps`。
2. **多周期**：最慢单步变成 `Mem = 400 ps`（加 20 ps 开销为 `T_mc = 420 ps`）。CPI 仍是 4.05，平均耗时 `= 4.05 × 420 = 1701 ps`。
3. **深刻结论**：单拍等长多周期面对极慢内存时反而极其吃亏——连不碰内存的 `beq`/`R-type` 也被迫拖着 420 ps 的龟速拍子跑。真正解法是**多拍等待握手**（让 `S0/S3/S5` 在内存未返回前自旋停顿 `Ready` 信号，其余拍仍跑 220 ps），这就是现代 CPU 应对 Cache Miss 停顿（Stall）的真实机制；再进一步就是流水线 + 非阻塞 Cache/预取。

</details>

**练习 4（把 `S1_Decode` 的投机分支目标计算算明白）**：观察图 4-2 的 `S1_Decode` 状态——此时主控单元**甚至还没有判断当前指令到底是不是 `beq`**，就已经顺手让闲着的 ALU 算出了 `ALUOut = OldPC + imm`！请问这样做会不会对 `lw`/`sw`/`R-type` 产生任何副作用？它又为 `beq` 省下了什么？

<details>
<summary>参考答案与解题思路</summary>

1. **零副作用**：`ALUOut` 是一个**非架构中间寄存器**，且在 `S1_Decode` 中 `PCWrite=0`、`RegWrite=0`、`MemWrite=0`。如果译码后发现指令是 `lw` 或 `R-type`，下一步 `S2_MemAdr` 或 `S6_ExecuteR` 直接把 `ALUOut` 覆盖掉即可，完全不影响任何程序员可见状态。
2. **省下整整 1 个时钟周期**：如果等到 `S8_Branch` 才去算 `OldPC + imm`，而 ALU 同时还要做 `A - B` 判相等，单一 ALU 一拍干不了两件事，就必须把 `beq` 拆成 **4 拍**（多出一拍算跳转目标）。借助 `S1` 空闲 ALU **提前投机计算**，直接把 `beq` 压缩成 3 拍——在典型 15% 分支占比的程序中直接砍掉 `0.15` 的平均 CPI。
3. 这也体现了微架构设计中的常见套路：**利用空闲硬件做投机计算**，只要结果写在非架构寄存器、不影响提交状态，失败时覆盖即可。后面的分支预测、乱序执行、预取都是同一思想的不同层次。

</details>
