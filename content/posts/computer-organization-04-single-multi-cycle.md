---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 4
series_title: 计算机组成原理
tags: [计算机组成原理, 单周期处理器, 多周期处理器, 数据通路, 微程序, CPI]
title: 计算机组成原理 04 · 单周期与多周期处理器设计
summary: 从零搭建完整的 RISC-V 单周期数据通路与两级控制真值表，算清关键路径木桶效应，再拆解多周期共享架构、微程序控制与 CPI 定量账本。
---

## 本章目标与前置知识

前两章造好了 ALU 和寄存器堆，第 3 章敲定了 RV32I 的二进制指令格式。本章把它们真正连成一颗**能自主取指、译码、执行、访存、写回的完整处理器**，并回答一个经典架构问题：为什么工业界几乎没人卖“单周期 CPU”，而“多周期 CPU”也只是迈向流水线的跳板？学完本章，你应当能够：

- 独立画出支持 `R-type`/`addi`/`lw`/`sw`/`beq`/`jal` 的 RISC-V 单周期完整数据通路，并写出每一个 MUX 与写使能的控制信号连线。
- 编写主控单元（Main Control）和两级 `ALUControl` 的精确真值表，解释为何 `opcode` 与 `funct3/funct7` 要分两级译码。
- 对每类指令逐段累加传播延迟，算出单周期关键路径（木桶效应）与最高主频。
- 通过插入非架构中间寄存器（`IR`, `MDR`, `A`, `B`, `ALUOut`）将处理器重构为多周期架构，定量计算混合指令集下的平均 CPI，对比硬布线控制与微程序控制（Control Store）的利弊。

**前置知识**：第 2 章的 D 触发器、MUX、ALU 与 2R1W 寄存器堆；第 3 章的 RV32I 六种指令格式与 `ImmGen` 重组规则。

## 从零组装 RISC-V 单周期处理器

**单周期（Single-Cycle）**设计奉行最直白的哲学：**每条指令都在恰好一个时钟周期内从头到尾全部完成**（因此 $\mathrm{CPI} \equiv 1$）。要把一条 RV32I 指令从二进制变成状态更新，需要五个逻辑步骤：

1. **取指（IF）**：以 `PC` 为地址从指令存储器（IMem）读出 32 位指令 `inst`，同时用独立加法器计算顺序地址 `PC + 4`。
2. **译码与读源（ID）**：将 `inst[19:15]`（`rs1`）、`inst[24:20]`（`rs2`）送入寄存器堆异步读出 `rd1, rd2`；同时 `ImmGen` 按 `opcode` 重组符号扩展立即数 `imm`；主控单元产生控制信号。
3. **执行（EX）**：`ALUSrc` 选择器决定 ALU 的 B 端接 `rd2`（R 型/`beq`）还是 `imm`（`addi`/`lw`/`sw`）；同时另一个独立加法器计算跳转目标地址 `PC + imm`（B/J 型已含最低位 `0`）。
4. **访存（MEM）**：`lw` 从数据存储器（DMem）读出数据；`sw` 将 `rd2` 写入 DMem 地址 `ALU_Result`；其余指令旁路跳过。
5. **写回（WB）**：`ResultSrc` 多路选择器在 `ALU_Result`、`DMem_Out` 与 `PC + 4`（供 `jal` 保存返回地址）之间三选一，在下一个时钟上升沿写回 `rd`。

> [!IMPORTANT]
> 仔细数一数单周期处理器里**被迫复制了多少套硬件**：指令存储器（IMem）与数据存储器（DMem）必须物理分开（否则同一周期既要取指令又要读写数据）；同时芯片上摆了**三个加法器**——主 ALU、算 `PC+4` 的专用加法器、算 `PC+imm` 的专用加法器。因为在“一拍全干完”的死命令下，任何物理部件在同一周期内都绝不能被使用两次！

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

## 主控单元与两级 `ALUControl` 真值表

控制逻辑采用**两级译码**以压缩真值表体积：主控单元只看 7 位 `opcode`，输出粗粒度的 `ALUOp[1:0]` 和各路选通/写使能；下级的 `ALUControl` 再结合 `funct3` 与 `funct7[5]`（用来区分 `add/sub` 与 `srl/sra`）精准生成 3 位/4 位 ALU 操作码。

| 指令类别 | `opcode` | `RegWrite` | `ALUSrc` | `MemRead` | `MemWrite` | `ResultSrc` | `Branch` | `Jump` | `ALUOp` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| R-type (`add/sub/and/or/slt`) | `0110011` | `1` | `0` (`rd2`) | `0` | `0` | `00` (ALU) | `0` | `0` | `10` |
| I-ALU (`addi/andi/ori/slti`) | `0010011` | `1` | `1` (`imm`) | `0` | `0` | `00` (ALU) | `0` | `0` | `10` |
| `lw`（加载字） | `0000011` | `1` | `1` (`imm`) | `1` | `0` | `01` (DMem) | `0` | `0` | `00` |
| `sw`（存储字） | `0100011` | `0` | `1` (`imm`) | `0` | `1` | `XX` | `0` | `0` | `00` |
| `beq`（相等分支） | `1100011` | `0` | `0` (`rd2`) | `0` | `0` | `XX` | `1` | `0` | `01` |
| `jal`（跳转并链接） | `1101111` | `1` | `X` | `0` | `0` | `10` (PC+4) | `0` | `1` | `XX` |
| `lui`（高位立即数） | `0110111` | `1` | `1` (`imm`) | `0` | `0` | `00` (Pass B) | `0` | `0` | `11` |

下级 `ALUControl` 真值表（假设 `ALU` 操作码复用第 2 章：`000=ADD, 001=SUB, 010=AND, 011=OR, 101=SLT, 111=PASS_B`）：

| `ALUOp` | 指令类型 | `funct3` | `opcode[5] & funct7[5]` | `alu_ctrl` |
| :---: | --- | :---: | :---: | :---: |
| `00` | `lw` / `sw`（算地址） | `XXX` | `X` | `000` (`ADD`) |
| `01` | `beq`（比相等） | `000` | `X` | `001` (`SUB`，看 `Zero`) |
| `10` | `add` / `addi` | `000` | `0` | `000` (`ADD`) |
| `10` | `sub`（注意 `addi` 无减法！） | `000` | `1` | `001` (`SUB`) |
| `10` | `and` / `andi` | `111` | `X` | `010` (`AND`) |
| `10` | `or` / `ori` | `110` | `X` | `011` (`OR`) |
| `10` | `slt` / `slti` | `010` | `X` | `101` (`SLT`) |
| `11` | `lui` | `XXX` | `X` | `111` (`PASS_B`) |

> [!WARNING]
> 一个极其经典的 RTL 坑：判断 `sub` 时**绝对不能**只看 `funct7[5] == 1`！因为 `addi` 是 I 型指令，它的 `[31:25]` 位其实就是 `imm[11:5]`——一旦你写 `addi x1, x2, -1`，其 `inst[30]`（即 `funct7[5]`）恰好也是 `1`！必须加上 `opcode[5] == 1`（区分 R 型 `0110011` 与 I 型 `0010011`），否则所有负数 `addi` 都会变成减法。

## 关键路径延迟算账：残酷的木桶效应

给图 4-1 中每个硬件模块赋上典型延迟参数：`PC` 寄存器输出 $t_{cq} = 20\,\text{ps}$，指令存储器 `IMem` $200\,\text{ps}$，寄存器堆读/写各 $100\,\text{ps}$，`ALU` $180\,\text{ps}$，数据存储器 `DMem` $200\,\text{ps}$，每个 `MUX` $20\,\text{ps}$（忽略更短的控制译码与 `ImmGen` 并发路径）。逐条累加每类指令的最长路径：

| 指令类型 | 关键路径序列 | 总延迟（ps） |
| --- | --- | :---: |
| `lw` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `DMem` → `ResSrc MUX` → `RegW` | **840** |
| `sw` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `DMem` | 720 |
| `R-type` / `addi` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `ResSrc MUX` → `RegW` | 640 |
| `beq` | `PC` → `IMem` → `RegR` → `ALUSrc MUX` → `ALU` → `PCSrc MUX` | 540 |
| `jal` | `PC` → `IMem` → `ResSrc MUX` → `RegW`（`PC+imm` 并行更快） | 340 |

这就是单周期处理器的致命软肋——**木桶效应**：明明 `jal` 只需 340 ps、`R-type` 只需 640 ps，但为了照顾最慢的 `lw`，所有指令都必须按 **840 ps** 的统一周期慢慢挪步，主频被死死按在 $f_{\max} = 1000 / 840 \approx \mathbf{1.19\,\text{GHz}}$。哪怕 `lw` 只占程序的 1%，其余 99% 的指令也要白白干等。

## 多周期处理器拆分与控制实现对比

**多周期（Multi-Cycle）**设计的破局思路很直接：**把一条指令拆成若干个时长相近的小步骤**，每个步骤只占 1 个极短的时钟周期。这立刻带来两大好处：
1. **硬件大幅复用**：不再需要分开的 IMem/DMem，合并为单一统一存储器（靠 `IorD` MUX 切换取指与访存）；不再需要 3 个加法器，全部复用同一个主 ALU（`PC+4` 和 `PC+imm` 分别在不同拍内算完）。
2. **指令按需花周期**：快的指令（如 `beq`、`jal`）3 拍就收工，最慢的 `lw` 才花 5 拍。

为此必须在各步骤之间插入 5 个**非架构寄存器**（软件 ISA 看不到它们，仅在周期边界暂存上一步结果）：`IR`（指令寄存器）、`MDR`（内存数据寄存器）、`A`、`B`（读出的源操作数）以及 `ALUOut`（上拍 ALU 输出）。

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

### 定量 CPI 计算：多周期一定比单周期快吗？

假设一段典型整数基准程序的指令占比为：`lw` 25%，`sw` 10%，`R-type`/`addi` 45%，`beq` 15%，`jal` 5%。多周期各指令拍数为 `lw=5, sw=4, R=4, beq=3, jal=3`，于是平均 CPI 为：

$$
\mathrm{CPI}_{\mathrm{MC}} = 0.25 \times 5 + 0.10 \times 4 + 0.45 \times 4 + 0.15 \times 3 + 0.05 \times 3 = 1.25 + 0.40 + 1.80 + 0.45 + 0.15 = \mathbf{4.05}
$$

现在算最关键的一笔账——**平均每条指令耗时 $T_{\mathrm{inst}} = \mathrm{CPI} \times T_{\mathrm{clk}}$**：
- **单周期处理器**：$T_{\mathrm{SC}} = 840\,\text{ps}$，$\mathrm{CPI}=1$，每条指令耗时 **$840.0\,\text{ps}$**。
- **理想多周期（忽略中间寄存器开销）**：每拍取最慢单步 `Mem = 200 ps`（主频高达 5.0 GHz！），每条指令平均耗时 $4.05 \times 200 = \mathbf{810.0\,\text{ps}}$，仅仅比单周期快 **1.037 倍**！
- **计入真实寄存器开销（$t_{cq} + t_{su} = 20\,\text{ps}$）**：每拍被迫拉长到 $220\,\text{ps}$，每条指令平均耗时 $4.05 \times 220 = \mathbf{891.0\,\text{ps}}$，**反而比单周期慢了 6%！**

这揭示了体系结构里一条发人深省的真理：**“主频更高”绝不等于“跑得更快”**！多周期最大的真正贡献是省掉重复硬件、为变长指令（如浮点除法 20 拍）留出弹性，以及自然催生了下一章的**五段流水线**（让 5 个步骤在不同指令间**重叠并行**，同时拿到 220 ps 高主频和接近 1.0 的 CPI）。

顺带补充两个经常被追问的设计细节：
1. **`jal` 与 `lui` 在多周期里各花几拍？** 在 `S1_Decode` 中硬件已利用 `OldPC` 算好 `ALUOut = OldPC + imm`，因此 `jal` 只需在新增的第 3 拍 `S9_Jump` 里同时完成 `RF[rd] = PC`（注意此时 `PC` 已是 `OldPC + 4`！）与 `PC = ALUOut`，合计 **3 拍**即可收工；`lui` 更简单，从 `S1` 直达 `S10_LUI` 将 `imm` 写回 `rd`，仅需 **3 拍**。
2. **为什么不直接给单周期做“动态变长时钟”（`lw` 走 840 ps、`jal` 走 340 ps）？** 理论上的确可行，称为**异步/自定时数据通路**；但在真实数字芯片里，动态切换时钟频率需要锁相环（PLL）稳定时间或复杂的多相脉冲门控网络，跨时钟域静态时序分析（STA）与片外总线同步都会成倍复杂化。因此工业界宁愿坚持单一固定时钟周期，再用多周期或流水线把每个周期切均匀。

### 硬布线控制 vs 微程序控制

为了看清多周期如何用更少的硅片跑完同样的指令，先列出它相比单周期增删的核心硬件与逐拍信号激活清单：

| 部件 / 控制信号 | 单周期处理器 | 多周期处理器 | 关键设计意图 |
| --- | --- | --- | --- |
| 存储器 | IMem + DMem（2 块独立） | 单一统一 Memory | `IorD=0` 取指，`IorD=1` 访存 |
| 加法器 | 主 ALU + `PC+4` + `PC+imm`（共 3 个） | 仅 1 个主 ALU | `ALUSrcA`/`ALUSrcB` 分拍切换操作数 |
| 中间锁存器 | 仅 `PC` | 新增 `OldPC, IR, MDR, A, B, ALUOut` | 跨周期传递非架构中间结果 |
| `PCWrite` / `PCWriteCond` | 每拍无条件更新 | 仅 `S0_Fetch`（`PC+4`）或 `S8_Branch`（且 `Zero=1`）更新 | 防止多拍期间反复改写 `PC` |
| `IRWrite` | 无（组合线直驱） | 仅 `S0_Fetch` 置 `1` | 保护指令字不被 `S3` 访存数据冲掉 |

下面追踪一条 `lw` 在多周期控制器里的完整 5 拍微操作控制信号表（`ALUSrcB`: `00=B, 01=4, 10=imm`；`ALUSrcA`: `00=PC, 01=OldPC, 10=A`）：

| 状态 | 动作 (RTL) | `IorD` | `IRWrite` | `PCWrite` | `ALUSrcA` | `ALUSrcB` | `ALUOp` | `RegWrite` |
| :---: | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `S0_Fetch` | `IR←Mem[PC]; OldPC←PC; PC←PC+4` | `0` | `1` | `1` | `00` | `01` (`4`) | `00` (`+`) | `0` |
| `S1_Decode` | `A,B←RF; ALUOut←OldPC+imm` | `X` | `0` | `0` | `01` | `10` (`imm`) | `00` (`+`) | `0` |
| `S2_MemAdr` | `ALUOut←A+imm` | `X` | `0` | `0` | `10` (`A`) | `10` (`imm`) | `00` (`+`) | `0` |
| `S3_MemRead` | `MDR←Mem[ALUOut]` | `1` | `0` | `0` | `X` | `X` | `X` | `0` |
| `S4_MemWB` | `RF[rd]←MDR` | `X` | `0` | `0` | `X` | `X` | `X` | `1` |

实现图 4-2 中的多周期控制器有两条经典技术路线：

| 维度 | 硬布线控制（Hardwired） | 微程序控制（Microprogrammed） |
| --- | --- | --- |
| 实现载体 | 纯组合逻辑门 + FSM 状态触发器（第 2 章三段式） | 控制存储器（ROM/SRAM Control Store）里的“微指令”表 |
| 速度 | 极快（仅数级门延迟） | 较慢（需读控制存储器并推进微 PC `µPC`） |
| 复杂度与可维护性 | 指令一多逻辑爆炸，改指令需重新综合布线 | 像写查表软件一样新增微码即可修复复杂指令 Bug |
| 水平 vs 垂直微码 | — | **水平微码**每位直连一根控制线（快、宽）；**垂直微码**高度编码后再译码（省 ROM、慢） |
| 典型应用 | RISC（RISC-V / ARM）与现代高性能核心主力 | CISC（如早期 x86/IBM S/360）及极少数复杂冷门指令微码 ROM |

**微程序控制存储器宽度算账**：假设一颗复杂处理器一共有 30 根独立控制线、控制存储器共有 256 条微指令（地址 8 bit）：
- 若用**完全水平微码**（零译码）：每条微指令需 $30\text{ (控制位)} + 8\text{ (下址字段)} + 2\text{ (跳转模式)} = 40$ 位，总 ROM 容量 $= 256 \times 40 = 10{,}240$ bit。优点是微指令读出后**零译码延迟**直驱数据通路！
- 若用**垂直微码**（按互斥控制组做编码，例如把 8 个互斥的 ALU 操作压成 3 位）：微指令宽度可缩减到 16~20 位，ROM 省掉一半以上面积，代价是每根控制线前多插一层译码器延迟。现代 x86 CPU（如 Intel/AMD）甚至保留了一小块**可打补丁的微码 RAM（Microcode Update）**，操作系统开机时加载 CPU 微码更新就能在不换芯片的情况下修复硬件勘误表（Errata）甚至缓解部分安全漏洞！

## 完整可运行 C 程序：性能账本与微程序状态机仿真

下面的零依赖 C 程序同时做了两件事：（1）定量计算单周期与多周期在不同指令分布下的吞吐对比；（2）用一张**微指令控制表（Control Store）**模拟多周期处理器逐拍执行一条 `lw` 和一条 `beq`：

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

编译运行预期输出：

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 执行 `addi x1, x2, -1` 却算出了 `x2 - (-1)` 或错误减法 | `ALUControl` 只用 `funct7[5]`（即 `inst[30]`）区分 `add/sub`，忘了负数立即数该位恰好也是 `1` | 条件写死为 `opcode[5] & funct7[5]`（仅当确实是 R 型指令时才看 `funct7[5]`） |
| 单周期仿真里 `lw`/`sw` 读出了错位地址 | 忘记 `IMem`/`DMem` 按字节编址而内部数组按 32 位字索引，把 `PC` 直接当数组下标 | 传给字数组时使用 `addr[31:2]`（右移 2 位），并检查低 2 位是否为 `00` |
| 多周期 CPU 执行 `beq` 时跳转目标算成 `PC+4+imm` 而非 `PC+imm` | `S0_Fetch` 结束时已经把 `PC` 改写为 `PC+4`，`S1_Decode` 再用 `PC` 就多加了 4 | 在 `S0` 额外用 `OldPC` 寄存器锁存原 `PC`，供 `S1` 计算分支目标 |
| 多周期控制器 `IR` 在 `S3_MemRead` 阶段被读出来的内存数据冲掉 | 忘记关闭 `IRWrite` 使能，数据存储器返回的值同时写进了 `IR` 与 `MDR` | 严格保证 `IRWrite=1` **仅**在 `S0_Fetch` 状态有效 |
| 盲目把“高主频”等同于“高性能” | 忽视 `CPI` 暴涨与非架构寄存器延迟开销，多周期反而输给单周期 | 永远用 CPU 铁三角 $T_{\mathrm{exec}} = \mathrm{IC} \times \mathrm{CPI} \times T_{\mathrm{clk}}$ 做端到端算账 |

## 本章小结

- 单周期处理器靠“硬件复制”（分离 IMem/DMem、三个独立加法器）换取 $\mathrm{CPI}=1$ 与极简控制，但被最慢的 `lw`（840 ps）拖累产生严重木桶效应。
- 主控与 `ALUControl` 两级译码能显著精简逻辑；必须警惕 `opcode[5]` 与 `funct7[5]` 的联合判断。
- 多周期处理器引入 `IR`/`MDR`/`A`/`B`/`ALUOut` 复用单一存储器与 ALU，将每拍压缩至 200~220 ps；但由于指令串行推进、$\mathrm{CPI}=4.05$，考虑寄存器开销后未必比单周期快。
- 硬布线控制快而紧凑（RISC 主力），微程序控制易扩展易打补丁（复杂 CISC 指令救星）。

下一章（第 5 章），我们终于要把多周期里那 5 个干瞪眼排队的阶段**重叠起来**——构建经典的 **五段流水线**，正面迎战结构、数据、控制三大冒险，推导前递（Forwarding）布尔方程、Load-Use 气泡检测与两位饱和分支预测器！

## 动手练习与思考题

**练习 1（拓展 `jalr` 指令数据通路）**：在图 4-1 的单周期数据通路中，如果要新增无条件间接跳转指令 `jalr rd, offset(rs1)`（语义：`R[rd] = PC + 4; PC = (R[rs1] + sext(imm)) & ~1`），需要改动哪些多路选择器与控制连线？它能否复用主 ALU 算目标地址？

<details>
<summary>参考答案与解题思路</summary>

1. **完全可以复用主 ALU**！`jalr` 的目标是 `R[rs1] + sext(imm)`，正好就是 `ALUSrc = 1`、`ALUOp = 00 (ADD)` 时的主 ALU 输出！
2. 只需在 **`PCSrc` 多路选择器**上从 2:1 扩充为 **3:1**，新增第三路输入：`{ALU_Result[31:1], 1'b0}`（注意规范强制把最低位清零以保证 2 字节对齐）。
3. `ResultSrc` 继续选 `10`（`PC + 4`），`RegWrite = 1`，把返回地址写入 `rd`。因此新增 `jalr` 几乎零额外加法器成本！

</details>

**练习 2（多周期反超阈值计算）**：在本章“真实多周期”假设下（`T_mc = 220 ps`，各指令拍数为 `lw=5, sw=4, R=4, beq=3, jal=3`，单周期 `T_sc = 840 ps`），如果一个程序没有 `lw` 和 `sw`，只包含 `R-type` 与条件分支 `beq`，那么 `beq` 占比至少达到多少时，真实多周期的平均每条指令耗时才能反超单周期？

<details>
<summary>参考答案与解题思路</summary>

设 `beq` 占比为 $p$，则 `R-type` 占比为 $1 - p$。多周期平均 CPI 为：
$$\mathrm{CPI} = 3p + 4(1 - p) = 4 - p$$
要求多周期耗时低于单周期耗时：
$$(4 - p) \times 220 < 840 \implies 4 - p < \frac{840}{220} \approx 3.818 \implies p > \mathbf{0.182\;(18.2\%)}$$
也就是说，只要 `beq` 占比超过 18.2%，多周期就能追平并反超单周期；反之，访存和算术密集型代码下，多周期的固定周期量化损耗会吞噬主频红利。

</details>

**练习 3（为什么单周期处理器中 `sw` 的关键路径是 720 ps 而非 640 ps）**：如果把 `DMem` 的延迟从 200 ps 进一步拉长到 400 ps（例如模拟极慢的片外 SRAM），单周期时钟周期和多周期（保持寄存器开销 20 ps、ALU 为 180 ps）的平均每条指令耗时分别是多少？（仍用 25% `lw`, 10% `sw`, 45% `R`, 15% `beq`, 5% `jal`。）

<details>
<summary>参考答案与解题思路</summary>

1. **单周期**：`IMem` 与 `DMem` 分别拉长 200 ps（若同材质），则 `lw` 关键路径 = $20 + 400 + 100 + 20 + 180 + 400 + 20 + 100 = \mathbf{1240\,\text{ps}}$（仅 `DMem` 变慢 200 ps 则是 `1040 ps`）。
2. **多周期**：最慢单步变成 `Mem = 400 ps`（加 20 ps 开销为 $T_{\mathrm{mc}} = 420\,\text{ps}$）。$\mathrm{CPI}$ 仍是 $4.05$，平均耗时 $= 4.05 \times 420 = \mathbf{1701\,\text{ps}}$！
3. **深刻结论**：单拍等长多周期面对极慢内存时反而极其吃亏——连不碰内存的 `beq`/`R-type` 也被迫拖着 420 ps 的龟速拍子跑！真正解法是**多拍等待握手**（让 `S0/S3/S5` 在内存未返回前自旋停顿 `Ready` 信号，其余拍仍跑 220 ps），这就是现代 CPU 应对 Cache Miss 停顿（Stall）的真实机制。

</details>

**练习 4（把 `S1_Decode` 的投机分支目标计算算明白）**：观察图 4-2 的 `S1_Decode` 状态——此时主控单元**甚至还没有判断当前指令到底是不是 `beq`**，就已经顺手让闲着的 ALU 算出了 `ALUOut = OldPC + imm`！请问这样做会不会对 `lw`/`sw`/`R-type` 产生任何副作用？它又为 `beq` 省下了什么？

<details>
<summary>参考答案与解题思路</summary>

1. **零副作用**：`ALUOut` 是一个**非架构中间寄存器**，且在 `S1_Decode` 中 `PCWrite=0`、`RegWrite=0`、`MemWrite=0`。如果译码后发现指令是 `lw` 或 `R-type`，下一步 `S2_MemAdr` 或 `S6_ExecuteR` 直接把 `ALUOut` 覆盖掉即可，完全不影响任何程序员可见状态！
2. **省下整整 1 个时钟周期**：如果等到 `S8_Branch` 才去算 `OldPC + imm`，而 ALU 同时还要做 `A - B` 判相等，单一 ALU 一拍干不了两件事，就必须把 `beq` 拆成 **4 拍**（多出一拍算跳转目标）！借助 `S1` 空闲 ALU **提前投机计算**，直接把 `beq` 压缩成 3 拍——在典型 15% 分支占比的程序中直接砍掉 $0.15$ 的平均 CPI！

</details>
