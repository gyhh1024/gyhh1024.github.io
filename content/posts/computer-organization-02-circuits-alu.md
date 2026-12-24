---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 2
series_title: 计算机组成原理
tags: [计算机组成原理, 时序逻辑, 建立保持时间, FSM, ALU, Verilog]
title: 计算机组成原理 02 · 组合电路、时序电路、ALU 与寄存器堆
summary: 用 Verilog 与时序预算表讲透 MUX、触发器、建立/保持时间、FSM 与 32 位 ALU：附 iverilog 自检、时序违规排查和面试高频，学完能读能改 RTL。
---

## 本章目标与前置知识

第 1 章的加法器有一个致命局限：**没有记忆**——一旦输入撤掉，输出立刻消失。想要让处理器记住程序计数器 `PC`、暂存中间变量 `x1~x31`，并按固定节奏一步步推进指令，必须引入**反馈环路与时钟同步**。这一章是从“会写软件”跨到“能读懂硬件”的分水岭：你会发现很多软件概念（状态机、锁、竞态、时序预算）在电路里都有直接对应物。

学完本章，你应当能够：

- 看懂并写出多路选择器、译码器、锁存器、边沿触发器与三段式有限状态机的可综合 Verilog，并解释综合器为什么会“凭空”推断出锁存器。
- 读懂时序报告里的建立时间（Setup）与保持时间（Hold）裕量，能估算最高主频，知道哪些时序违例可以靠降频救、哪些降频也没用。
- 实现一个支持加、减、按位与/或/异或、有符号小于置位（`SLT`）并输出 `Z/N/C/V` 四标志位的 32 位 ALU，以及硬连线 `x0=0` 的 2R1W 寄存器堆。
- 写出可自检的 testbench，用 iverilog 跑仿真、用 verilator 做 lint，能定位“仿真过、上板跑飞”的典型原因。
- 面试时能讲清 latch 与 flip-flop 的区别、setup/hold 为什么一个能降频救一个不能、Moore 与 Mealy 怎么选、`SLT` 为什么用 `N XOR V`。
- 能把一个组合逻辑小块改造成时序电路，并写出对应的时钟、复位、使能与测试向量。

**前置知识**：第 1 章的补码减法、溢出判定、德摩根律与 CLA 加法器；会写基本的 Verilog 模块和 `always` 块（不熟也能跟着本章代码跑）。

## 程序员视角：这章用在哪

**做硬件、FPGA、芯片验证或嵌入式**的人，这一章就是日常工作：写 RTL、跑仿真、看波形、读综合与时序报告。脚本语言写得再溜，只要要碰 FPGA 加速卡、ASIC、MCU 外设、传感器接口、高速串行协议，就绕不开“组合逻辑 + 触发器 + 时钟域”这套模型。开源世界里的 Verilator、Icarus Verilog、Yosys、OpenTitan、PicoRV32、Ibex 等项目，代码里全是本章这些积木；你在 GitHub 上读任何一个 RISC-V 核，第一眼看到的就是 ALU、寄存器堆、译码器和状态机。

**不直接写 RTL 的软件工程师**也能学到东西。有限状态机是协议解析、词法分析、游戏 AI、订单状态机、TCP 连接管理的通用建模工具；Moore/Mealy 的取舍会直接出现在“状态多还是输出逻辑多”的设计评审里。Setup/Hold 与“降频救不了 Hold”的直觉，是理解竞态、锁、跨时钟域同步、甚至数据库隔离级别的另一种视角：时间窗口内的数据必须稳定，否则采样到的就是亚稳态。性能工程师熟悉的“帧预算”“关键路径”“流水线”这些词，源头也在这里。

**面试方面**，数字 IC、FPGA、CPU 设计岗位几乎必问：latch 和 flip-flop 区别、为什么用主从结构、setup/hold 违例怎么修、亚稳态怎么处理、Moore 和 Mealy 怎么选、三段式状态机怎么写、`SLT` 为什么是 `N XOR V`、`x0` 为什么硬连线、寄存器堆为什么是 2R1W。即便是软件岗位，状态机设计、竞态条件、`volatile` 与内存屏障的直觉也能和本章建立联系。

- **真实工作场景**：FPGA 加速、ASIC/SoC 模块、MCU 外设与协议控制器、传感器采集、跨时钟域 FIFO、时序收敛（timing closure）、RTL 验证与仿真、面试中的状态机题。
- **常见技术栈**：Verilog-2001 / SystemVerilog、VHDL、Verilator、Icarus Verilog、Yosys、Vivado/Quartus 时序报告、GTKWave 波形、cocotb/Python 验证脚本。
- **面试关联**：latch vs DFF、setup/hold、亚稳态与两级同步、Moore vs Mealy、三段式 FSM、SLT/SLTU、寄存器堆端口与 `x0`、`opcode[5]` 类的控制译码细节。
- **可以先跳过**：晶体管尺寸与驱动强度、器件级的亚稳态 MTBF 计算、综合后的门级网表细节；先能把 RTL 写对、把波形看懂、把时序报告读明白，再往物理实现走。
- **学完产出**：一个能跑的 `alu32` + `regfile32` + `seq_det_101` 工程、一份 setup/hold 预算脚本、一个用 iverilog 验证过的 101 检测器扩展。

## 组合逻辑核心积木：MUX、译码器与延迟模型

在数字系统中，**组合逻辑（Combinational Logic）**满足“任意时刻的输出仅由当前输入决定，不含任何记忆与反馈”。除了第 1 章的加法器，处理器数据通路中出场频率最高的是两个“路由部件”：

1. **多路选择器（Multiplexer, MUX）**：相当于硬件版的 `switch` 语句。2 选 1 MUX 有输入 `D0、D1` 和选择端 `S`，`S=0` 时输出 `D0`，`S=1` 时输出 `D1`。`2^k` 选 1 MUX 可由 `2^k - 1` 个 2 选 1 MUX 拼成树形结构（深度与 k 同阶）。在 RISC-V 处理器里，ALU 的第二个操作数来自寄存器还是立即数、写回寄存器的数据来自 ALU 还是内存，全靠 MUX 拍板。
2. **译码器（Decoder）**：将 k 位二进制编码展开为 `2^k` 根**独热（One-Hot）**输出线，恰有一根为 1。例如 5-to-32 译码器负责在寄存器堆写入时精准选中 32 个寄存器里的唯一一个。

真实物理门存在传输延迟，工程上用两个互补参数刻画任意组合逻辑块：

- **传播延迟 `t_pd`（Propagation Delay）**：从输入发生变化开始，到**所有输出完全稳定**在最终新值所需的最长时间（决定电路最高能跑多快）。
- **污染延迟 `t_cd`（Contamination Delay）**：从输入发生变化开始，到**任何一个输出首次开始改变**（不再保证旧值）的最短时间（决定数据会不会太快冲坏下一级触发器）。

永远有 `0 < t_cd <= t_pd`。忽略 `t_cd` 是初学者在时序违例分析中最常犯的错：Setup 检查看的是 `t_pd` 的最坏值，Hold 检查恰恰看的是 `t_cd` 的最小值。

<details>
<summary>数学推导（可选看）：MUX/译码器的布尔实现、树形结构与延迟定义</summary>

**2 选 1 MUX 的布尔式**：`S=0` 选 `D0`，`S=1` 选 `D1`：

$$
Y = \overline{S}\cdot D_0 + S\cdot D_1
$$

**位宽扩展**：`2^k` 选 1 MUX 可以用 `2^k - 1` 个 2 选 1 MUX 拼成二叉树，关键路径经过 k 级 2 选 1 MUX，延迟为 `k * t_mux`（忽略连线）。也可以按“先译码再与或”的方式实现，面积和延迟的权衡取决于工艺库。

**译码器**：k 位输入对应 `2^k` 个最小项，第 i 根输出满足 `Y_i = 1` 当且仅当输入编码等于 i（独热，即只有被选中的那根线为 1）。

**t_pd 与 t_cd 的定义**：对任意组合逻辑块，给输入一个跳变：

- `t_pd` 是从输入跳变到所有输出稳定到新值的最大时间，用于 Setup 分析。
- `t_cd` 是从输入跳变到任一输出开始偏离旧值的最小时间，用于 Hold 分析。
- 两者满足 `0 < t_cd <= t_pd`；实际单元库还会给出不同输入到输出、不同翻转方向的分别数值，这里用最坏/最好值做预算。

</details>

## 反馈与记忆：从 SR 锁存器到边沿触发 D 触发器

### SR 锁存器与门控 D 锁存器的缺陷

把两个 NOR 门交叉首尾相连，就构成了拥有 1 位记忆能力的 **SR 锁存器**（Set-Reset Latch）。设 `S` 为置位、`R` 为复位：

- `S=1, R=0`：置位，`Q=1`。
- `S=0, R=1`：复位，`Q=0`。
- `S=0, R=0`：**保持**，正反馈环路锁死上一状态。
- `S=1, R=1`：**非法态**，两个输出同时被拉成 0；一旦同时撤回 `0,0`，两门竞争导致最终状态不可预测，甚至进入亚稳态震荡。

为了消灭非法态并引入时钟节拍，给 SR 锁存器加装两个 AND 门和反相器使 `S = CLK & D`、`R = CLK & ~D`，得到**门控 D 锁存器（D Latch）**。当 `CLK = 1` 时它是“透明”的，输出 `Q` 随 `D` 实时抖动；当 `CLK = 0` 时它锁存旧值。

然而在处理器数据通路中，直接用电平敏感的 D 锁存器极其危险：如果某寄存器写回端通过组合逻辑连回自身输入（例如 `PC <= PC + 4`），只要 `CLK` 保持高电平的时间长于组合逻辑延迟，数据就会在同一拍内绕环路狂奔多圈（**空翻 / Race-through**），`PC` 不再加 4，而是变成一团乱码。

### 主从边沿触发 D 触发器（Edge-Triggered DFF）

解决方案是把两个极性相反的 D 锁存器串联起来：

- **主锁存器（Master）**受 `~CLK` 控制：在 `CLK=0`（低电平）时透明采样外部输入 `D`；`CLK` 刚跳升为 1 时立刻关门锁定。
- **从锁存器（Slave）**受 `CLK` 控制：在 `CLK=0` 时紧闭大门保持旧值；直到 **`CLK` 从 0 跳升到 1 的上升沿瞬间**才打开门，把主锁存器刚刚锁死的稳定值送到外部输出 `Q`。

这样一来，无论高电平持续多久，输入端后续的变化都被关闭的主锁存器彻底挡在外面——状态更新**只发生在时钟上升沿那一刹那**，完美切断了同拍反馈环路。现代标准单元库里的 DFF 未必真的是两个透明锁存器串联，但“边沿采样、输出只在时钟沿更新”的语义是一样的；写 RTL 时你只需要关心这个语义，不必手搭主从锁存器。

<details>
<summary>数学推导（可选看）：SR 锁存器的交叉耦合方程与主从触发过程</summary>

**SR 锁存器的状态方程**：两个 NOR 门交叉耦合，输出 `Q` 与 `~Q` 互相反馈：

$$
Q = \overline{R + \overline{Q}}, \qquad \overline{Q} = \overline{S + Q}
$$

按输入组合列出真值：

| S | R | Q（下一状态） | 含义 |
| :---: | :---: | :---: | --- |
| 0 | 0 | Q（保持） | 正反馈锁存 |
| 1 | 0 | 1 | 置位 |
| 0 | 1 | 0 | 复位 |
| 1 | 1 | 不确定（两输出同时 0，撤回后竞争） | 非法态 |

**门控 D 锁存器**：令 `S = CLK & D`，`R = CLK & ~D`，于是 `S` 与 `R` 不会同时为 1。`CLK=1` 时，`D=1` 置位、`D=0` 复位，输出透明跟随 `D`；`CLK=0` 时 `S=R=0`，保持。

**空翻（Race-through）**：设 `CLK` 高电平持续 `T_high`，组合逻辑延迟为 `t_pd`。若 `T_high > t_pd`，同一个高电平内信号可以绕反馈环路传播多次，寄存器的下一状态取决于环路里跑了多少圈，而不是一个确定的函数。这就是电平触发不能直接用于反馈数据通路的原因。

**主从结构**：主锁存器在 `CLK=0` 时采样、在上升沿关闭；从锁存器在 `CLK=0` 时保持、在上升沿打开。两个锁存器永远不会同时透明，因此一个时钟周期内最多发生一次状态更新；从外部看，采样时刻就是 `CLK` 上升沿。

</details>

## 时序分析铁律：建立时间、保持时间与最高主频推导

边沿触发 D 触发器虽好，但不是无限快的。它要求输入数据 `D` 在时钟上升沿前后一个极窄的“安全窗口”内纹丝不动：

- **建立时间 `t_su`（Setup Time）**：时钟上升沿**之前**，输入 `D` 必须提前保持稳定的最短时间（好让内部节点来得及充电到合法电平）。
- **保持时间 `t_h`（Hold Time）**：时钟上升沿**之后**，输入 `D` 必须继续保持稳定的最短时间（好让采样通路彻底断开而不漏入新数据）。
- **时钟到输出延迟 `t_cq`（Clock-to-Q Delay）**：上升沿到来后，输出端 `Q` 切换稳定所需的延迟（有最大值 `t_cq,max` 和最小值 `t_cq,min`）。
- **时钟偏斜 `t_skew`**：由于 PCB/片上时钟树走线长度不同，接收端触发器 FF2 的时钟沿相对发送端触发器 FF1 到达的偏移量，`t_skew = t_clk,2 - t_clk,1`（正偏斜表示 FF2 的时钟沿更晚到达）。

```svg
<!-- caption: 图 2-1：双触发器同步路径与建立时间 t_su / 保持时间 t_h 时序约束波形 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">同步寄存器间路径（FF1 → 组合逻辑 → FF2）与时序安全窗口</text>

  <!-- Top block diagram -->
  <rect x="64" y="42" width="110" height="54" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="119" y="65" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-accent)">FF1</text>
  <text x="119" y="83" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">t_cq</text>

  <line x1="174" y1="69" x2="236" y2="69" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <polygon points="236,64 246,69 236,74" fill="var(--svg-ink)"/>

  <rect x="246" y="42" width="268" height="54" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="380" y="65" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-teal)">组合逻辑网络（如 ALU + MUX）</text>
  <text x="380" y="83" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">最小 t_cd  /  最大 t_pd</text>

  <line x1="514" y1="69" x2="576" y2="69" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <polygon points="576,64 586,69 576,74" fill="var(--svg-ink)"/>
  <text x="548" y="61" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)" font-family="var(--font-mono)">D2</text>

  <rect x="586" y="42" width="110" height="54" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="641" y="65" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-accent)">FF2</text>
  <text x="641" y="83" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">t_su / t_h</text>

  <!-- Waveform section -->
  <!-- CLK waveform -->
  <text x="56" y="138" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">CLK</text>
  <polyline points="72,146 130,146 130,118 330,118 330,146 530,146 530,118 710,118" fill="none" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <!-- Vertical dashed edge guides -->
  <line x1="130" y1="112" x2="130" y2="250" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="4,3"/>
  <line x1="530" y1="112" x2="530" y2="250" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="4,3"/>

  <!-- T_clk arrow -->
  <line x1="132" y1="110" x2="528" y2="110" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <polygon points="138,107 130,110 138,113" fill="var(--svg-ink)"/>
  <polygon points="522,107 530,110 522,113" fill="var(--svg-ink)"/>
  <rect x="290" y="99" width="80" height="16" fill="var(--svg-bg)"/>
  <text x="330" y="111" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">T_clk</text>

  <!-- Q1 waveform -->
  <text x="56" y="182" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">Q1</text>
  <polygon points="72,166 174,166 188,180 174,194 72,194" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="122" y="184" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">旧值</text>
  <polygon points="196,166 710,166 710,194 196,194 182,180" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="380" y="184" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-green)">新数据已发出 (t_cq 之后)</text>
  <!-- t_cq label -->
  <line x1="130" y1="160" x2="184" y2="160" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="157" y="156" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">t_cq</text>

  <!-- D2 waveform -->
  <text x="56" y="226" text-anchor="end" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">D2</text>
  <!-- Safe hold region after edge 1 -->
  <rect x="72" y="210" width="144" height="28" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="110" y="228" text-anchor="middle" font-size="10" fill="var(--svg-muted)">稳定旧值</text>
  <!-- Transition/uncertain region -->
  <rect x="216" y="210" width="234" height="28" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4" stroke-dasharray="4,2"/>
  <text x="333" y="228" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-amber)">信号跳变区间 (t_cd ~ t_pd)</text>
  <!-- Stable new region -->
  <rect x="450" y="210" width="260" height="28" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="615" y="228" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">必须在上升沿前 t_su 稳定</text>

  <!-- t_h window around edge 1 -->
  <rect x="130" y="206" width="54" height="36" fill="var(--svg-rose)" fill-opacity="0.16" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="157" y="256" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">t_h</text>
  <!-- t_su window before edge 2 -->
  <rect x="456" y="206" width="74" height="36" fill="var(--svg-rose)" fill-opacity="0.16" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="493" y="256" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">t_su</text>
  <!-- t_pd label -->
  <line x1="184" y1="246" x2="450" y2="246" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="317" y="262" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">t_pd,max (决定最高频率 f_max)</text>
  <line x1="184" y1="201" x2="216" y2="201" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <text x="200" y="198" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)" font-family="var(--font-mono)">t_cd</text>
</svg>
```

### 两大约束方程

盯着图 2-1，一切关系一目了然：

1. **建立时间约束（Setup / 最长路径约束）**：第 k 个上升沿在 FF1 发射的新数据，必须赶在 FF2 的第 k+1 个上升沿到来前至少 `t_su` 到达并稳定：

$$
t_{cq,\max} + t_{pd,\max} + t_{su} \le T_{\mathrm{clk}} + t_{\mathrm{skew}}
$$

整理得到最低安全周期与**最高时钟频率**：`T_clk,min = t_cq,max + t_pd,max + t_su - t_skew`，`f_max = 1 / T_clk,min`。如果芯片上出现了 Setup 违例，工程上有个救命稻草：**降频（拉大 `T_clk`）就能让电路恢复正常工作**。

2. **保持时间约束（Hold / 最短路径约束）**：第 k 个上升沿在 FF1 发射的新数据，**不能太快**穿过组合逻辑，以免在同一个上升沿之后立刻覆盖掉 FF2 正在锁存的旧数据：

$$
t_{cq,\min} + t_{cd,\min} \ge t_h + t_{\mathrm{skew}}
$$

注意一个极度凶险的事实：**这个不等式里根本没有 `T_clk`！** 一旦流片后的芯片出现 Hold 违例，**就算把主频降到 1 Hz 也照样死机**，只能改版插缓冲器（Delay Buffer）拉长最短路径或重做时钟树；在 FPGA 上则要调整布局布线约束、插入逻辑延迟或修改时钟关系。

### 算一算：某数据通路的最高主频与 Hold 余量

某数据通路参数为：`t_cq,max = 35 ps`，`t_cq,min = 20 ps`，`t_pd(ALU) = 180 ps`，`t_pd(MUX) = 30 ps`，`t_cd(comb) = 15 ps`，`t_su = 20 ps`，`t_h = 25 ps`，时钟偏斜 `t_skew = +10 ps`。

- **最高主频**：`T_clk,min = 35 + (180 + 30) + 20 - 10 = 255 ps`，故 `f_max = 1000 / 255 ≈ 3.92 GHz`。
- **保持时间检验**：左侧 `t_cq,min + t_cd,min = 20 + 15 = 35 ps`，右侧 `t_h + t_skew = 25 + 10 = 35 ps`，刚好卡在临界线。倘若温度漂移导致时钟偏斜恶化到 15 ps，右侧变成 40 ps，大于 35 ps，就会立刻爆发不可逆的 Hold 违例。

下面这个 10 行 Python 脚本把上面的算账固化下来，改参数就能复用；后面“排错命令”里还会用到它。

```python
# timing_budget.py：简化版 Setup/Hold 预算（单位 ps）
t_cq_max, t_cq_min = 35, 20
t_pd_comb, t_cd_comb = 180 + 30, 15
t_su, t_h, skew = 20, 25, 10

t_clk_min = t_cq_max + t_pd_comb + t_su - skew
print(f"T_clk_min = {t_clk_min} ps -> f_max = {1000 / t_clk_min:.2f} GHz")

hold_lhs = t_cq_min + t_cd_comb
hold_rhs = t_h + skew
print(f"hold: arrival {hold_lhs} ps vs required {hold_rhs} ps, slack = {hold_lhs - hold_rhs} ps")
if hold_lhs < hold_rhs:
    print(f"Hold 违例，至少需要插入 {hold_rhs - hold_lhs} ps 的延迟缓冲")
```

预期输出：

```text
T_clk_min = 255 ps -> f_max = 3.92 GHz
hold: arrival 35 ps vs required 35 ps, slack = 0 ps
```

<details>
<summary>数学推导（可选看）：Setup/Hold 约束的推导、最高主频与亚稳态</summary>

**Setup 约束推导**：FF1 在时刻 0 的时钟沿发射数据，经过 `t_cq,max` 后 Q 稳定，再经过组合逻辑最坏延迟 `t_pd,max` 到达 FF2 的 D 端，到达时间为 `t_cq,max + t_pd,max`。FF2 的下一个采样沿在 `T_clk + t_skew` 时刻（正偏斜表示接收端更晚到），要求数据在采样沿前 `t_su` 就稳定，于是：

$$
t_{cq,\max} + t_{pd,\max} + t_{su} \le T_{\mathrm{clk}} + t_{\mathrm{skew}}
$$

移项得到：

$$
T_{\mathrm{clk},\min} = t_{cq,\max} + t_{pd,\max} + t_{su} - t_{\mathrm{skew}}, \qquad f_{\max} = \frac{1}{T_{\mathrm{clk},\min}}
$$

**Hold 约束推导**：同一个发射沿（时刻 0）发出的新数据，最快在 `t_cq,min + t_cd,min` 后到达 FF2 的 D 端。它不能早于 FF2 当前采样所需的保持窗口结束，因此：

$$
t_{cq,\min} + t_{cd,\min} \ge t_h + t_{\mathrm{skew}}
$$

这里没有 `T_clk`：拉长时钟周期只会把下一个采样沿推后，不会改变“同一个沿之后数据来得太快”的事实。这就是 Hold 违例不能靠降频解决的原因。

**正偏斜的双刃剑**：正偏斜 `t_skew > 0` 让接收端更晚采样，对 Setup 是好事（可用时间变多），但对 Hold 是坏事（保持要求更高）；负偏斜反之。工程上要在时钟树综合时同时照顾两个方向。

**亚稳态**：如果数据在 `t_su`/`t_h` 窗口内变化，触发器可能进入既非 0 也非 1 的亚稳态，输出在不确定时间内振荡或停在中间电平；如果下一个采样沿到来前还没恢复，就会采到不可预测值。跨时钟域的单比特信号通常用两级（或三级）同步触发器降低亚稳态传播概率，多比特数据则用异步 FIFO、握手或格雷码。MTBF 与工艺、时钟频率、同步级数有关，RTL 阶段能做的是“该同步的地方一定同步，不要用组合逻辑跨时钟域”。

</details>

## 有限状态机（FSM）：控制器的数学灵魂

把“状态寄存器（一组 DFF）+ 下一状态组合逻辑 + 输出组合逻辑”组合在一起，就得到**有限状态机（Finite State Machine, FSM）**。处理器中无论是多周期控制器还是总线握手协议，本质都是 FSM；软件里的词法分析器、TCP 状态机、订单状态机、游戏 AI 状态切换，也是同一套思想。

FSM 分两大流派：

- **Moore 型**：输出**仅**取决于当前状态。抗毛刺能力强，但响应输入变化通常慢一拍。
- **Mealy 型**：输出同时取决于当前状态和当前输入。响应更快、状态数更少，但输入抖动会直接透传到输出。

以**无重叠序列检测器 `101`**（Moore 型）为例，定义四个状态并采用抗翻转尖峰的**格雷码**或面积略大但译码极快的**独热码（One-Hot，FPGA 首选）**：

| 当前状态 | 编码（二进制） | 含义 | 输入 `x=0` 下一状态 | 输入 `x=1` 下一状态 | 输出 `found` |
| :---: | :---: | --- | :---: | :---: | :---: |
| `S0` | `00` | 初始态 | `S0` | `S1` | `0` |
| `S1` | `01` | 已收到 `1` | `S2` | `S1` | `0` |
| `S2` | `10` | 已收到 `10` | `S0` | `S3` | `0` |
| `S3` | `11` | 成功匹配 `101` | `S0` | `S1` | **`1`** |

（注：若是**可重叠**检测，则 `S3` 收到 `0` 时跳去 `S2` 而非 `S0`，以便继续复用末尾那个 `1`。这道题在“动手练习”里还会出现。）

“三段式”写法是工业界写 FSM 的黄金范式：第一段用 `always @(posedge clk)` 只更新状态寄存器；第二段用 `always @(*)` 算 next_state；第三段用 `always @(*)` 或 `assign` 算输出。这样状态存储、转移逻辑、输出译码在物理和阅读上都分开了，综合器也更容易识别。

<details>
<summary>数学推导（可选看）：Moore/Mealy 状态数对比、独热码与状态编码代价</summary>

**Mealy 型可重叠 101 检测器只需要 3 个状态**（相比 Moore 省掉专用于输出的 `S3`）：

| 当前状态 | 输入 `x=0` →（下一状态/输出） | 输入 `x=1` →（下一状态/输出） |
| :---: | :---: | :---: |
| `S0`（无匹配前缀） | `S0 / 0` | `S1 / 0` |
| `S1`（末尾是 1） | `S2 / 0` | `S1 / 0` |
| `S2`（末尾是 10） | `S0 / 0` | `S1 / 1` |

关键在于 `S2` 收到 1 时**立刻在当前周期输出 1**，同时转入 `S1`，把刚到的 1 作为下一次匹配的开头，因此输入 `10101` 会输出两次。

**状态数与输出延迟的权衡**：Moore 的输出只依赖状态，输入毛刺不会直接传到输出，但检测结果要等状态更新后才出现，晚一拍；Mealy 输出组合依赖输入，响应快一拍、状态少，但输入上的毛刺会直接冒到输出，需要下游同步采样。选择取决于接口时序和毛刺容忍度。

**状态编码代价**：

- 二进制编码用 `ceil(log2(N))` 个触发器，状态译码需要组合逻辑。
- 独热码用 `N` 个触发器，每个状态对应一位，下一状态逻辑通常更简单、译码几乎为零，适合 FPGA（触发器资源相对丰富）。
- 格雷码让相邻状态只翻一位，降低翻转功耗和跨时钟域风险，但状态转移不一定是简单计数时收益有限。

**用 DFF 实现状态机的本质**：状态寄存器就是一组 DFF，下一状态组合逻辑的输入是“当前状态 + 外部输入”，输出逻辑的输入是“当前状态（Moore）或当前状态 + 外部输入（Mealy）”。因此任何 FSM 都能机械地翻译成“触发器 + 真值表/卡诺图”，再综合成门电路。

</details>

## 32 位 ALU 设计与标志位 Z, N, C, V

**算术逻辑单元（ALU）**是处理器的数据加工心脏。为了让同一块硬件电路通吃有符号/无符号加减、位运算与大小比较，我们在 32 位超前进位加法器外围包裹输入反相开关、位逻辑单元与多路选择器：

```svg
<!-- caption: 图 2-2：32 位 RISC ALU 内部数据通路与 Z, N, C, V 四标志位生成电路 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">32 位 ALU 核心架构（复用同一加法器实现 ADD / SUB / SLT）</text>

  <!-- Inputs A, B -->
  <rect x="28" y="64" width="68" height="32" rx="5" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="62" y="84" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">A [31:0]</text>

  <rect x="28" y="138" width="68" height="32" rx="5" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="62" y="158" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">B [31:0]</text>

  <!-- B XOR invert for subtraction -->
  <line x1="96" y1="154" x2="152" y2="154" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <rect x="152" y="134" width="84" height="40" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="194" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">B ⊕ sub</text>
  <text x="194" y="166" text-anchor="middle" font-size="10" fill="var(--svg-muted)">减法按位取反</text>

  <!-- Control input sub = ALUControl[2] -->
  <line x1="194" y1="224" x2="194" y2="174" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="4,2"/>
  <line x1="194" y1="224" x2="310" y2="224" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="4,2"/>
  <line x1="310" y1="224" x2="310" y2="178" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="4,2"/>
  <text x="252" y="242" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">sub (= Cin, 1=减法)</text>

  <!-- A bus splits to Logic and Adder -->
  <line x1="96" y1="80" x2="270" y2="80" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <circle cx="126" cy="80" r="3" fill="var(--svg-ink)"/>
  <polyline points="126,80 126,204 270,204" fill="none" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <!-- B bus to Logic -->
  <circle cx="116" cy="154" r="3" fill="var(--svg-ink)"/>
  <polyline points="116,154 116,222 270,222" fill="none" stroke="var(--svg-ink)" stroke-width="1.5"/>

  <!-- B_eff to Adder -->
  <polyline points="236,154 252,154 252,140 270,140" fill="none" stroke="var(--svg-ink)" stroke-width="1.6"/>

  <!-- 32-bit CLA Adder block -->
  <rect x="270" y="64" width="128" height="114" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="334" y="96" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-accent)">32 位 CLA 加法器</text>
  <text x="334" y="116" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">S = A + (B⊕sub) + sub</text>
  <text x="334" y="140" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">输出 C31, C32</text>
  <text x="334" y="160" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">V = C31 ⊕ C32</text>

  <!-- Bitwise logic block -->
  <rect x="270" y="190" width="128" height="46" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="334" y="210" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">位逻辑阵列</text>
  <text x="334" y="226" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">AND / OR / XOR</text>

  <!-- SLT generator -->
  <rect x="430" y="48" width="94" height="42" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="477" y="66" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">SLT 扩展</text>
  <text x="477" y="81" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">{31'b0, N⊕V}</text>

  <!-- Sum wire & N^V wire -->
  <line x1="398" y1="114" x2="546" y2="114" stroke="var(--svg-accent)" stroke-width="2"/>
  <circle cx="414" cy="114" r="3" fill="var(--svg-accent)"/>
  <polyline points="414,114 414,69 430,69" fill="none" stroke="var(--svg-green)" stroke-width="1.5"/>
  <polyline points="524,69 536,69 536,96 546,96" fill="none" stroke="var(--svg-green)" stroke-width="1.5"/>
  <line x1="398" y1="212" x2="546" y2="164" stroke="var(--svg-teal)" stroke-width="1.8"/>

  <!-- Result MUX trapezoid -->
  <polygon points="546,72 596,94 596,176 546,198" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="2"/>
  <text x="571" y="139" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">MUX</text>
  <line x1="571" y1="220" x2="571" y2="187" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="571" y="236" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">ALUOp[2:0]</text>

  <!-- Output Result & Flags -->
  <line x1="596" y1="135" x2="646" y2="135" stroke="var(--svg-ink)" stroke-width="2.2"/>
  <rect x="646" y="114" width="90" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="691" y="139" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">Y [31:0]</text>

  <!-- Flag block -->
  <circle cx="622" cy="135" r="3" fill="var(--svg-ink)"/>
  <polyline points="622,135 622,208 646,208" fill="none" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <rect x="646" y="182" width="90" height="74" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="691" y="200" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">标志位 Flags</text>
  <text x="691" y="218" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">Z = (Y == 0)</text>
  <text x="691" y="233" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">N = Y[31]</text>
  <text x="691" y="248" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">C = C32, V = ovf</text>
</svg>
```

**极其巧妙的 `SLT`（Set Less Than）判据**：如何判断两个 32 位有符号补码 `A < B`？初学者会直接计算 `A - B` 再看符号位 `N`——错！如果发生溢出（例如 `A = -2147483648`，`B = 1`），`A - B` 溢出成正数（`N = 0, V = 1`），直接看 `N` 会把 `-2147483648 < 1` 误判为假。真正的数学判据是 **`N XOR V`**：无溢出时（`V=0`），`N=1` 意味着真负数；有溢出时（`V=1`），符号位恰好反转了一次，再异或 1 便扳正回来。

四种标志位的全部条件分支用法汇总如下：

| 标志 / 布尔式 | 名称 | 精确条件含义 |
| --- | --- | --- |
| `Z = (Y == 0)` | Zero（零标志） | 结果全 0（减法时表示 `A == B`） |
| `N = Y[31]` | Negative（负标志） | 结果最高位为 1 |
| `C = C32` | Carry（进位标志） | 加法无符号越界；减法（`A + ~B + 1`）中 `C=0` 表示产生借位（无符号 `A < B`） |
| `V = C31 XOR C32` | Overflow（溢出标志） | 有符号补码加减法越界 |
| `N XOR V` | 有符号小于（`SLT`） | 有符号 `A < B` |
| `~C` | 无符号小于（`SLTU`） | 减法时无符号 `A < B` |

**算一算：`INT_MIN - 1`**。`A = 0x80000000`，`B = 0x00000001`，减法得到 `0x7FFFFFFF`；最高位进位 `C32 = 1`，次高位进位 `C31 = 0`，所以 `V = 1`、`N = 0`。此时 `N` 看起来是“非负”，但 `N XOR V = 1`，`SLT` 正确判断 `INT_MIN < 1`。这就是为什么只看 `N` 会在边界值上翻车。

<details>
<summary>数学推导（可选看）：SLT 的 N XOR V 判据、标志位布尔式与 SLTU</summary>

**为什么 `SLT` 用 `N XOR V`**：做 `A - B` 后，硬件得到结果的符号位 `N` 和溢出标志 `V`。

- 若 `V = 0`，减法没有溢出，`N = 1` 当且仅当 `A - B < 0`，即 `A < B`。
- 若 `V = 1`，真实结果超出了 32 位补码范围，硬件算出的符号位 `N` 是被翻转过的：`N = 1` 时真实结果其实是正（例如 `INT_MIN - 1` 溢出为正），`N = 0` 时真实结果其实是负（例如 `INT_MAX + 1` 溢出为负）。所以有溢出时要读 `~N`。

把两种情况合并：`SLT = N XOR V`。验证 `A = INT_MIN, B = 1`：`N = 0, V = 1`，`N XOR V = 1`，判断成立。验证 `A = INT_MIN, B = INT_MIN`：`N = 0, V = 0`，结果为 0，判断不成立。

**四个标志位的布尔式**：

$$
Z = \overline{\bigvee_{i=0}^{31} Y_i}, \qquad N = Y_{31}, \qquad C = C_{32}, \qquad V = C_{31} \oplus C_{32}
$$

其中 `Z` 是 32 位结果或非，`N` 就是最高位，`C` 是最终进位，`V` 是最高位进位与次高位进位异或。

**SLTU 的无符号判据**：做 `A - B` 等价于计算 `A + (2^32 - B) = 2^32 + (A - B)`。当 `A >= B` 时结果至少是 `2^32`，最高进位 `C32 = 1`；当 `A < B` 时结果小于 `2^32`，`C32 = 0`。所以无符号小于就是 `~C32`。注意实现 `SLTU` 时也要像 `SUB` 一样翻转 B 端并令 `Cin = 1`，否则算的不是减法。

**Verilog 实现里为什么用 `a[31] == b_eff[31] && sum[31] != a[31]` 判 V**：这等价于“两操作数同号（经翻转后的 `b_eff`）而结果异号”，也就是正+正得负或负+负得正，不需要显式访问内部进位 C31，逻辑更短。`flag_z` 用的是 `y == 0`；对 `SLT` 来说，`y` 是 0/1，不是减法结果本身，这一点要小心——如果控制单元用 `Z` 判分支，需要确认它看的是哪个结果，不能把 `SLT` 的 `Z` 当成比较相等。

</details>

## 双读单写（2R1W）寄存器堆

在 RISC-V RV32I 中，几乎每条算术指令都要**在同一个周期内同时读取两个源寄存器**（`rs1`、`rs2`），并在上升沿**写入一个目的寄存器**（`rd`），这要求寄存器堆是一个**双读单写（2R1W）32×32 位存储阵列**。

```svg
<!-- caption: 图 2-3：RISC-V 32×32 双读单写寄存器堆内部结构（异步读 MUX + 同步写使能 + x0 硬连线为 0） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">32×32 位双读单写寄存器堆（2R1W Register File）</text>

  <!-- Left: Write Decoder -->
  <text x="58" y="64" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">wd [4:0]</text>
  <line x1="94" y1="60" x2="128" y2="60" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="58" y="100" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">we (RegWrite)</text>
  <line x1="106" y1="96" x2="128" y2="96" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <rect x="128" y="46" width="96" height="68" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="176" y="76" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-rose)">5-to-32</text>
  <text x="176" y="94" text-anchor="middle" font-size="11" fill="var(--svg-ink)">写译码器</text>

  <!-- Write Data & CLK -->
  <text x="58" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">wdata [31:0]</text>
  <line x1="106" y1="158" x2="292" y2="158" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="58" y="200" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-muted)" font-family="var(--font-mono)">CLK ↑</text>
  <line x1="92" y1="196" x2="292" y2="196" stroke="var(--svg-muted)" stroke-width="1.6" stroke-dasharray="4,2"/>

  <!-- Enable lines -->
  <line x1="224" y1="62" x2="292" y2="62" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="3,2"/>
  <text x="258" y="55" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">en0 忽略</text>
  <line x1="224" y1="84" x2="292" y2="84" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <line x1="224" y1="102" x2="292" y2="102" stroke="var(--svg-rose)" stroke-width="1.5"/>

  <!-- Center: 32 Registers -->
  <rect x="292" y="44" width="166" height="34" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.6"/>
  <text x="375" y="65" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-muted)" font-family="var(--font-mono)">x0 ≡ 32'h0000_0000</text>

  <rect x="292" y="84" width="166" height="32" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="375" y="104" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">x1 (ra)  [32-bit DFF]</text>

  <rect x="292" y="122" width="166" height="32" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="375" y="142" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">x2 (sp)  [32-bit DFF]</text>

  <text x="375" y="171" text-anchor="middle" font-size="13" fill="var(--svg-muted)">⋮</text>

  <rect x="292" y="180" width="166" height="32" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="375" y="200" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">x31 (t6) [32-bit DFF]</text>

  <!-- Wires to Read MUXes -->
  <line x1="458" y1="61" x2="540" y2="61" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="458" y1="100" x2="540" y2="100" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="458" y1="138" x2="540" y2="138" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="458" y1="196" x2="540" y2="196" stroke="var(--svg-ink)" stroke-width="1.2"/>

  <!-- Two 32-to-1 Read MUXes -->
  <polygon points="540,46 616,66 616,112 540,132" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="576" y="93" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">32:1 MUX</text>
  <line x1="576" y1="142" x2="576" y2="122" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="576" y="154" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">rs1[4:0]</text>
  <line x1="616" y1="89" x2="660" y2="89" stroke="var(--svg-teal)" stroke-width="2"/>
  <text x="704" y="93" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">rdata1 [31:0]</text>

  <polygon points="540,138 616,158 616,204 540,224" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="576" y="185" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">32:1 MUX</text>
  <line x1="576" y1="234" x2="576" y2="214" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="576" y="244" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">rs2[4:0]</text>
  <line x1="616" y1="181" x2="660" y2="181" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="704" y="185" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">rdata2 [31:0]</text>

  <!-- Note -->
  <text x="375" y="236" text-anchor="middle" font-size="11" fill="var(--svg-muted)">读端口纯组合异步输出；写端口在 CLK 上升沿且 we=1 ∧ wd≠0 时同步锁存</text>
</svg>
```

三个关键硬件细节值得刻在脑子里：

1. **`x0` 根本不需要 32 个触发器**：直接把两个读 MUX 的第 0 路硬连线接地（`32'b0`），且写控制门屏蔽 `wd == 5'd0`，这样无论哪条指令试图写 `x0` 都悄无声息地被丢弃，永远读出 0。
2. **异步读 vs 同步写**：单周期和经典五段流水线里，读端口是纯组合逻辑（给地址就出数据），写端口在时钟上升沿生效，保证同一拍内读写互不踩踏。有些设计还会采用“前半周期写、后半周期读”的半周期约定，以消除同拍读写竞争。
3. **芯片里为什么不用 64 个读写端口**？每多加一个读端口，就需要一套完整的 32:1 32 位多路复用布线，寄存器堆面积近似按端口数的平方膨胀。因此超标量宽发射 CPU（第 6 章）不得不靠物理寄存器堆分库（Banking）或副本复制来扛住端口压力。

<details>
<summary>数学推导（可选看）：寄存器堆的端口面积、读多路器与写译码代价</summary>

**读端口**：每个读端口需要一套 `32:1 × 32 bit` 的 MUX，两个读端口就是两套；如果读端口数是 `R`，组合逻辑面积大致按 `R` 线性增长，但布线拥塞和输入负载会显著上升。

**写端口**：每个写端口需要一个 5-to-32 译码器 + 32 组带写使能的 DFF。如果写端口数是 `W`，每个寄存器单元要接收 `W` 路写数据与写使能，单元面积随 `W` 增长；整体面积近似按 `O(P^2)` 膨胀（`P` 为总端口数）。这就是“多端口寄存器堆很贵”的根源。

**为什么 x0 不占触发器**：x0 的读值恒为 0，写操作无效。它可以用常量 0 直接接到读 MUX 的第 0 路，不需要寄存器；写使能还要额外屏蔽 `wd == 0`，否则译码器会试图写一个不存在的寄存器。很多 RISC-V 实现把寄存器堆数组做成 `regs[1:31]`，读 `rs=0` 时用条件表达式返回 0，正是这个思路。

**端口与冒险的关系**：2R1W 能在一个周期内完成“读两个源 + 写一个目的”，但流水线里 WB 写和 ID 读仍可能在同一周期发生。若采用“前半周期写、后半周期读”的约定，ID 在周期后半段读到的就是 WB 刚写回的新值，能减少一部分转发需求；代价是写数据必须在前半周期算完，对单周期/长组合路径不友好。这类半周期约定要结合具体时序和工艺来选。

</details>

## 可综合 Verilog 完整实现与仿真验证

下面给出三个完全可综合的 Verilog-2001 模块——`alu32`、`regfile32` 与严格遵守“三段式规范”的 `seq_det_101`（Moore FSM），以及一个最小自检 testbench：

```verilog
// alu32.v — 32 位 ALU（含 Z, N, C, V 四标志位）
module alu32 (
    input  wire [31:0] a,
    input  wire [31:0] b,
    input  wire [2:0]  alu_ctrl, // 000:ADD 001:SUB 010:AND 011:OR 100:XOR 101:SLT
    output reg  [31:0] y,
    output wire        flag_z,
    output wire        flag_n,
    output wire        flag_c,
    output wire        flag_v
);
    wire        is_sub = (alu_ctrl == 3'b001) || (alu_ctrl == 3'b101);
    wire [31:0] b_eff  = is_sub ? ~b : b;
    wire [32:0] sum_ext = {1'b0, a} + {1'b0, b_eff} + {32'b0, is_sub};
    wire [31:0] sum    = sum_ext[31:0];

    // 等价于 C31 ^ C32：两操作数（经取反后的 b_eff）同号而结果异号
    assign flag_c = sum_ext[32];
    assign flag_v = (a[31] == b_eff[31]) && (sum[31] != a[31]);

    always @(*) begin
        case (alu_ctrl)
            3'b000:  y = sum;                               // ADD
            3'b001:  y = sum;                               // SUB
            3'b010:  y = a & b;                             // AND
            3'b011:  y = a | b;                             // OR
            3'b100:  y = a ^ b;                             // XOR
            3'b101:  y = {31'b0, sum[31] ^ flag_v};         // SLT (有符号 A < B)
            default: y = 32'b0;
        endcase
    end

    assign flag_z = (y == 32'b0);
    assign flag_n = y[31];
endmodule

// regfile32.v — RISC-V 32x32 双读单写寄存器堆（x0 硬连线为 0）
module regfile32 (
    input  wire        clk,
    input  wire        we,
    input  wire [4:0]  rs1,
    input  wire [4:0]  rs2,
    input  wire [4:0]  wd,
    input  wire [31:0] wdata,
    output wire [31:0] rdata1,
    output wire [31:0] rdata2
);
    reg [31:0] regs [1:31]; // 只需 31 个物理寄存器，x0 不占 DFF

    assign rdata1 = (rs1 == 5'd0) ? 32'b0 : regs[rs1];
    assign rdata2 = (rs2 == 5'd0) ? 32'b0 : regs[rs2];

    always @(posedge clk) begin
        if (we && (wd != 5'd0))
            regs[wd] <= wdata;
    end
endmodule

// seq_det_101.v — 三段式 Moore 型 "101" 无重叠序列检测器
module seq_det_101 (
    input  wire clk,
    input  wire rst_n,
    input  wire x,
    output reg  found
);
    localparam [1:0] S0 = 2'b00, S1 = 2'b01, S2 = 2'b10, S3 = 2'b11;
    reg [1:0] state, next_state;

    // 第一段：同步时序状态寄存器
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) state <= S0;
        else        state <= next_state;
    end

    // 第二段：组合下一状态转移逻辑
    always @(*) begin
        next_state = state;
        case (state)
            S0: next_state = x ? S1 : S0;
            S1: next_state = x ? S1 : S2;
            S2: next_state = x ? S3 : S0;
            S3: next_state = x ? S1 : S0;
            default: next_state = S0;
        endcase
    end

    // 第三段：Moore 输出逻辑（仅依赖当前状态）
    always @(*) begin
        found = (state == S3);
    end
endmodule
```

配套的仿真测试激励 `tb_ch02.v` 验证 `SLT` 在有符号溢出下的边界正确性以及输入串 `1 1 0 1 0 1` 的状态机响应；`x0` 的写保护由 `regfile32` 里的 `we && (wd != 5'd0)` 保证，你可以仿照练习自行加一条“向 `x0` 写入后读出仍为 0”的用例：

```verilog
`timescale 1ns/1ps
module tb_ch02;
    reg  [31:0] a, b;
    reg  [2:0]  ctrl;
    wire [31:0] y;
    wire z, n, c, v;
    alu32 u_alu (.a(a), .b(b), .alu_ctrl(ctrl), .y(y), .flag_z(z), .flag_n(n), .flag_c(c), .flag_v(v));

    reg clk = 0, rst_n = 0, x = 0;
    wire found;
    seq_det_101 u_fsm (.clk(clk), .rst_n(rst_n), .x(x), .found(found));
    always #5 clk = ~clk;

    initial begin
        a = 32'h8000_0000; b = 32'h0000_0001; ctrl = 3'b001; #1; // INT_MIN - 1
        $display("SUB INT_MIN-1: y=0x%08h Z=%b N=%b C=%b V=%b", y, z, n, c, v);
        ctrl = 3'b101; #1;                                       // SLT(INT_MIN, 1)
        $display("SLT INT_MIN<1: y=0x%08h (expect 1)", y);

        @(negedge clk); rst_n = 1;
        // 逐拍送入序列 1, 1, 0, 1, 0, 1
        x = 1; @(posedge clk); #1; $display("in=%b state=%b found=%b", x, u_fsm.state, found);
        x = 1; @(posedge clk); #1; $display("in=%b state=%b found=%b", x, u_fsm.state, found);
        x = 0; @(posedge clk); #1; $display("in=%b state=%b found=%b", x, u_fsm.state, found);
        x = 1; @(posedge clk); #1; $display("in=%b state=%b found=%b", x, u_fsm.state, found);
        x = 0; @(posedge clk); #1; $display("in=%b state=%b found=%b", x, u_fsm.state, found);
        x = 1; @(posedge clk); #1; $display("in=%b state=%b found=%b", x, u_fsm.state, found);
        $finish;
    end
endmodule
```

使用 Icarus Verilog 编译运行：

```bash
# 三个设计文件 + 一个 testbench；-g2012 也可换成 -g2005
iverilog -g2012 -Wall -o sim alu32.v regfile32.v seq_det_101.v tb_ch02.v && vvp sim
```

预期输出：

```text
SUB INT_MIN-1: y=0x7fffffff Z=0 N=0 C=1 V=1
SLT INT_MIN<1: y=0x00000001 (expect 1)
in=1 state=01 found=0
in=1 state=01 found=0
in=0 state=10 found=0
in=1 state=11 found=1
in=0 state=00 found=0
in=1 state=01 found=0
```

注意第一、二行完美印证了理论推导：`INT_MIN - 1` 算得 `0x7FFFFFFF`（`N=0, V=1`），而 `SLT` 依赖 `N XOR V = 0 XOR 1 = 1`，丝毫没有被溢出欺骗！同时因为是**无重叠** Moore 状态机，第四拍输入 1 命中 `S3` 拉高 `found=1` 后，第五拍收到 0 回到 `S0`，第六拍收到 1 进入 `S1`，不会把 `10101` 重复计数。

> [!TIP]
> 仿真时最容易被“波形看起来对”骗到：testbench 在 `@(posedge clk)` 之后立刻 `$display`，可能采到非阻塞赋值更新前的旧值。上面用 `#1` 避开竞争；更工程化的写法是用 clocking block，或者用 `$strobe` 在时间步末尾打印。

## 面试高频与速查

**Q：锁存器（Latch）和触发器（Flip-Flop）有什么区别？为什么数据通路用 DFF？** A：Latch 是电平敏感，使能期间输出透明跟随输入；DFF 是边沿触发，只在时钟沿采样。电平透明会让反馈环路在同一个时钟高电平内多次翻转（空翻），而 DFF 把更新限制在沿上，天然切断同拍环路，便于做同步时序分析。

**Q：Setup 和 Hold 违例分别怎么修？为什么 Hold 违例降频没用？** A：Setup 是“数据来得太晚”，可以降频、缩短组合路径（插流水线、优化逻辑、减少扇出）、改善时钟偏斜；Hold 是“数据来得太早”，与时钟周期无关，只能插延迟缓冲、调整时钟树或改布局布线。流片后 Hold 违例不能靠降频救。

**Q：什么是亚稳态？跨时钟域怎么处理？** A：数据在 `t_su`/`t_h` 窗口内变化时，触发器内部节点可能停在中间电平并振荡一段时间，输出不可预测。单比特控制信号用两级（或三级）同步触发器；多比特数据用异步 FIFO、握手或格雷码；不要用组合逻辑跨时钟域。

**Q：Moore 和 Mealy 怎么选？** A：输出只跟状态走、要求抗输入毛刺、时序好约束，选 Moore（多一个状态、输出晚一拍）；要求响应快、状态少，选 Mealy（输出组合依赖输入，需注意毛刺和下游采样）。协议控制器通常更看重输出稳定，常选 Moore 或“Moore + 输出寄存器”。

**Q：三段式状态机为什么是“黄金写法”？** A：状态寄存器、下一状态组合逻辑、输出逻辑分开写，综合器容易识别状态机，人也容易读；组合块开头给默认值可以避免推断出 latch；输出用 `assign` 或单独的 `always @(*)`，不会把输出误当状态。

**Q：`SLT` 为什么用 `N XOR V`，直接用 `N` 不行吗？** A：`A - B` 溢出时符号位会翻转。例如 `INT_MIN - 1` 得到 `0x7FFFFFFF`，`N=0` 但实际是负溢出；`N XOR V = 1` 才是“小于”。无溢出时 `V=0`，退化为看 `N`。

**Q：为什么 `SLTU` 可以用 `~C32`？** A：无符号减法 `A - B = A + (2^32 - B)`，若 `A >= B` 则结果至少 `2^32`，最高进位为 1；若 `A < B` 则进位为 0。所以 `C32` 的反就是无符号“小于”。别忘了 `SLTU` 也要把 B 取反并令 `Cin=1`。

**Q：为什么 `x0` 硬连线为 0 能省硬件？** A：`x0` 不占触发器，读端直接接常量 0，写端屏蔽 `wd==0`；同时它还能白嫖出 `nop`、`mv`、`li`、`neg`、`ret`、`beqz` 等伪指令，减少冗余操作码。

**Q：为什么寄存器堆是 2R1W，而不是更多端口？** A：每条指令最多读两个源寄存器、写一个目的寄存器，2R1W 刚好够用；每多一个读端口就多一套 32:1 MUX 和布线，每多一个写端口就多一套译码和寄存器写入口，面积近似按端口数平方增长。超标量 CPU 要更多端口，只能分库或复制寄存器堆。

**Q：`always @(*)` 里漏写 `else` 为什么会生成 latch？** A：组合逻辑需要覆盖所有输入组合，输出应有确定值；漏写 `else` 时综合器理解为“其他情况保持旧值”，于是推断出电平锁存器。块开头先给所有输出赋默认值、补全 `case` 的 `default` 即可避免。

**一句话记住**：

- 组合逻辑看 `t_pd`，时序逻辑看 `t_cq` 与 `t_su`/`t_h`；Setup 靠降频能救，Hold 不能。
- DFF 是“边沿采样”，Latch 是“电平透明”；反馈环路里不要用 Latch。
- Moore 输出稳但慢一拍，Mealy 快但怕毛刺；三段式 FSM 是最稳的写法。
- ALU 的 `SLT` 用 `N XOR V`，`SLTU` 用 `~C`；`INT_MIN` 是必测边界。
- 寄存器堆 2R1W、`x0` 硬连线、读异步写同步；多端口是面积杀手。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| Verilog 综合后无意中冒出一堆锁存器（Latch） | `always @(*)` 组合块里 `if` 漏写 `else` 或 `case` 漏写 `default`，综合器推断“保持旧值” | 块开头先给所有输出赋默认值（如 `next_state = state;`），补全 `default` |
| 时序仿真通过，上板或高温下偶发状态跑飞 | 忽略 Hold 违例或异步外部信号未打两拍同步，引发**亚稳态（Metastability）** | 跨时钟域单比特信号加两级 DFF 同步器；检查 STA 静态时序报告的 Worst Negative Slack (WNS) 与 Hold Slack |
| `SLT` 比较在负数减正数时返回错误结果 | 直接用减法符号位 `sum[31]` 当成小于结果，未考虑有符号溢出 | 改为 `sum[31] ^ flag_v`，并用 `INT_MIN` 与 `INT_MAX` 写边界测试 |
| Verilog 里组合块误用非阻塞赋值 `<=` 或时序块误用 `=` | 仿真事件队列竞争，导致前后级同一拍穿透或行为与综合网表不一致 | 铁律：**组合逻辑一律 `=`，同步时序逻辑一律 `<=`** |
| 出现 Hold 违例时试图靠“降低主频”解决 | Hold 不等式与 `T_clk` 无关 | 在最短路径上插入 Buffer 增大 `t_cd,min`，或调整时钟树偏斜；FPGA 上调整布局布线 |
| testbench 打印的状态总慢一拍或对不上 | 在 `@(posedge clk)` 后立即 `$display`，采样时非阻塞赋值还没生效；或把激励和采样放在同一时刻竞争 | 采样加 `#1`、用 `$strobe` 或 clocking block；激励尽量在 `negedge` 或延迟后给 |
| 仿真里寄存器读出 `x`，功能全乱 | 未复位、未初始化，或读到了越界索引（如 `regs[0]` 未定义） | 给状态/控制寄存器加复位；数组索引做范围保护；testbench 先复位再运行 |
| `x0` 被意外写入了非 0 值 | 寄存器堆实现里漏了 `wd != 0` 的写保护，或直接用 0 下标访问了数组 | 写使能加 `wd != 5'd0`；读端对 `rs==0` 返回常量 0 |
| 上板后偶尔“多算一拍”或少算一拍 | 复位释放与时钟沿关系不满足 recovery/removal；或异步复位释放毛刺 | 异步复位、同步释放；复位路径加同步器；检查复位树的时序约束 |
| Verilator lint 报宽度/未驱动/多驱动警告，仿真却没报错 | 位宽不匹配被隐式截断/扩展，或组合逻辑存在多驱动 | 把警告当错误处理（`-Wall -Werror`），显式写位宽和默认赋值；用 `logic`/`always_comb` 让工具多检查 |

### 排错命令与定位步骤

1. **先让仿真跑起来并看到输出**：`iverilog -g2012 -Wall -o sim alu32.v regfile32.v seq_det_101.v tb_ch02.v && vvp sim`。如果输出和预期不符，先在 testbench 里加 `$monitor` 或 `$display` 打出输入、状态、输出；`-Wall` 能提前暴露端口未连接、隐式线网等问题。
2. **看波形而不是只盯打印**：在 testbench 里加 `$dumpfile("tb.vcd"); $dumpvars(0, tb_ch02);`，跑完用 `gtkwave tb.vcd` 看时钟沿、`state`、`found` 的精确关系；很多“打印慢一拍”其实是采样时机问题。
3. **用 lint 抓组合逻辑/锁存器/位宽问题**：`verilator --lint-only -Wall alu32.v regfile32.v seq_det_101.v`，重点关注 `LATCH`、`WIDTH`、`UNOPTFLAT`、`UNDRIVEN`；更严格的工程会用 `-Werror` 让警告直接失败。
4. **用综合工具确认有没有 latch/组合环**：`yosys -p "read_verilog alu32.v regfile32.v seq_det_101.v; proc; opt; stat"`，在 `stat` 里看是否出现 `$dlatch`/`$adlatch` 一类锁存单元；`check -assert` 可以发现组合环与多驱动。
5. **时序预算先用脚本对账，再上看板报告**：运行上面的 `timing_budget.py`，检查 Setup 与 Hold 的 slack 是否为正；在 Vivado/Quartus 里看 `WNS/TNS` 与 `Hold Slack`，对不上时检查约束里的时钟周期、输入输出延迟、`set_false_path` 是否误设。监控指标：WNS（最差负裕量）、TNS（总负裕量）、Hold Slack、latch 数量、关键路径上的逻辑级数。

### 工程实践建议

- **组合逻辑给默认值，时序逻辑用非阻塞**：`always @(*)` 开头给所有输出赋默认值，`case` 补 `default`；`always @(posedge clk)` 统一用 `<=`。这是避免 latch 和仿真/综合不一致的最低成本习惯。
- **复位策略要统一**：控制状态、FSM、输出寄存器用异步复位/同步释放或同步复位，团队内统一风格；数据通路寄存器如果不复位，要在仿真里初始化，避免 `x` 传播。
- **跨时钟域必须显式处理**：单比特控制用两级同步器，多比特数据用异步 FIFO/握手/格雷码；不要用组合逻辑做 CDC，也不要在复位释放路径上留毛刺。
- **testbench 要能自检**：不要只打印波形靠人眼；把期望值写成断言/`$fatal`，覆盖边界（`INT_MIN`、`INT_MAX`、`x0` 写入、连续序列 `10101`、复位中途、跨时钟域）。
- **把 lint 和简单仿真放进 CI**：Verilator lint + iverilog 回归跑一次只需几秒，能在提交阶段抓掉大部分宽度、锁存器、未驱动问题。
- **时序收敛留裕量**：预算时不要卡着 0 slack 设计，给工艺、电压、温度（PVT）和时钟偏斜留余量；Hold 用最小路径检查，Setup 用最大路径检查，别只看典型值。

## 实战小任务

**任务：给 `101` 检测器加一个“可重叠/无重叠”切换开关，并写自检 testbench（约 25–30 分钟）**

**目标**：在现有 `seq_det_101` 基础上，增加输入 `overlap`：`overlap=0` 时保持无重叠检测（`10101` 只报一次），`overlap=1` 时可重叠（`10101` 报两次）。用 iverilog 跑两种模式，验证状态转移。

**步骤**：

1. 新建 `seq_det_101_mode.v`。状态机与原来相同，只把 `S3` 的下一状态改成按模式选择；`overlap=1` 时，匹配完 `101` 后末尾的 `1` 可复用，等价于从 `S1` 继续：

```verilog
module seq_det_101_mode (
    input  wire clk,
    input  wire rst_n,
    input  wire x,
    input  wire overlap, // 1=可重叠，0=无重叠
    output reg  found
);
    localparam [1:0] S0 = 2'b00, S1 = 2'b01, S2 = 2'b10, S3 = 2'b11;
    reg [1:0] state, next_state;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) state <= S0;
        else        state <= next_state;
    end

    always @(*) begin
        next_state = state;
        case (state)
            S0: next_state = x ? S1 : S0;
            S1: next_state = x ? S1 : S2;
            S2: next_state = x ? S3 : S0;
            S3: next_state = overlap ? (x ? S1 : S2) : (x ? S1 : S0);
            default: next_state = S0;
        endcase
    end

    always @(*) found = (state == S3);
endmodule
```

2. 新建 `tb_mode.v`，用 task 逐拍送数并打印；两种模式各送 `1,0,1,0,1`：

```verilog
`timescale 1ns/1ps
module tb_mode;
    reg clk = 0, rst_n = 0, x = 0, overlap = 0;
    wire found;
    seq_det_101_mode dut (.clk(clk), .rst_n(rst_n), .x(x), .overlap(overlap), .found(found));
    always #5 clk = ~clk;

    task step(input [0:0] v);
        begin
            x = v; @(posedge clk); #1;
            $display("overlap=%b in=%b state=%b found=%b", overlap, v, dut.state, found);
        end
    endtask

    initial begin
        #12 rst_n = 1;
        overlap = 1; $display("--- overlap=1 ---");
        step(1); step(0); step(1); step(0); step(1);
        rst_n = 0; #12 rst_n = 1;
        overlap = 0; $display("--- overlap=0 ---");
        step(1); step(0); step(1); step(0); step(1);
        $finish;
    end
endmodule
```

3. 编译运行：`iverilog -g2012 -Wall -o sim_mode seq_det_101_mode.v tb_mode.v && vvp sim_mode`。

**预期输出**：

```text
--- overlap=1 ---
overlap=1 in=1 state=01 found=0
overlap=1 in=0 state=10 found=0
overlap=1 in=1 state=11 found=1
overlap=1 in=0 state=10 found=0
overlap=1 in=1 state=11 found=1
--- overlap=0 ---
overlap=0 in=1 state=01 found=0
overlap=0 in=0 state=10 found=0
overlap=0 in=1 state=11 found=1
overlap=0 in=0 state=00 found=0
overlap=0 in=1 state=01 found=0
```

**验收标准**：

- 两种模式下前 3 拍状态一致，第 3 拍 `found=1`；第 4 拍 `overlap=1` 进入 `S2`，`overlap=0` 回到 `S0`；第 5 拍 `overlap=1` 再次 `found=1`，`overlap=0` 停在 `S1`。
- `iverilog` 无 warning（或你能解释每条 warning）；`found` 是 Moore 输出，不随输入当拍毛刺变化（可另加一个 `x` 在 `S3` 时抖动的用例观察）。
- 能说明为什么 `overlap=1` 时 `S3` 收到 0 要去 `S2` 而不是 `S0`：因为匹配串 `101` 的末尾 1 可以和新输入的 0 组成 `10` 前缀。

**可选扩展**：

- 改成 Mealy 型可重叠检测器，对比状态数与输出时序（`10101` 的第二次输出会提前一拍）。
- 增加 `rst_n` 中途拉低、连续 `1010101`、全 0、全 1 的回归用例，并加 `$fatal` 自检。
- 把模块接到 `alu32` 的一个输入上，用 `found` 控制 `SLT` 分支，做一个“小控制器 + 数据通路”的联调。

## 本章小结

- **组合逻辑用 `t_pd` 限制最长路径、用 `t_cd` 守卫最短路径**；MUX 是硬件 `switch`，译码器是独热选择；忽略 `t_cd` 是 Hold 违例的常见根因。
- **边沿触发 DFF 用主从结构消除电平空翻**：状态只在时钟沿更新，反馈环路才可控。Latch 透明、DFF 边沿采样，两者在时序分析里完全不是一回事。
- **Setup 决定最高主频，Hold 与主频无关**：Setup 可以降频、缩短关键路径；Hold 违例只能插缓冲/调时钟树，流片后降频救不了。看到 `WNS/TNS` 和 `Hold Slack` 要知道分别对应什么。
- **三段式 FSM 是最稳的写法**：状态寄存器、下一状态逻辑、输出逻辑分开；Moore 稳定但慢一拍，Mealy 快但怕毛刺；默认赋值能避免 latch。
- **ALU 的 `SLT` 用 `N XOR V`、`SLTU` 用 `~C`**；寄存器堆 2R1W、`x0` 硬连线、读异步写同步；`INT_MIN`、`x0` 写保护、连续序列是必测 case。
- **排错顺序**：先看仿真输出 → 看波形 → 用 lint/综合确认锁存器与组合环 → 再用时序预算和 STA 报告对账；跨时钟域先问“有没有同步”。

至此，我们已经造齐了处理器的所有核心零件（加法器、ALU、寄存器堆、触发器、FSM）。下一章（第 3 章）将站在软硬件交界处，深入剖析 **RISC-V 与 x86-64 指令集架构（ISA）**、编码位域、ABI 调用约定与手推递归函数机器码。

## 动手练习与思考题

**练习 1（Setup 与 Hold 综合计算）**：某同步流水线中，两级触发器间的关键路径依次经过 1 个 32 位加法器（`t_pd=210 ps, t_cd=40 ps`）和 1 个 2:1 MUX（`t_pd=25 ps, t_cd=10 ps`），最短旁路路径仅经过该 MUX。已知触发器 `t_cq,max=40 ps`、`t_cq,min=20 ps`、`t_su=25 ps`、`t_h=30 ps`、`t_skew=+15 ps`。求最高工作频率 `f_max`，并判定最短路径是否发生 Hold 违例。若违例，至少需插入多少 ps 的缓冲延迟？

<details>
<summary>参考答案与解题思路</summary>

1. **Setup 与最高主频**：
   - 最长路径 `t_pd,max = 210 + 25 = 235 ps`。
   - `T_clk,min = t_cq,max + t_pd,max + t_su - t_skew = 40 + 235 + 25 - 15 = 285 ps`。
   - `f_max = 1000 / 285 ≈ 3.51 GHz`。
2. **Hold 检查（针对最短旁路路径）**：
   - 最小到达时间 `t_cq,min + t_cd,min = 20 + 10 = 30 ps`。
   - 所需保持阈值 `t_h + t_skew = 30 + 15 = 45 ps`。
   - 因为 30 ps 小于 45 ps，**发生严重 Hold 违例**（缺口 15 ps），且降频无效。
3. **修复**：至少需在该最短旁路路径上串联插入 **15 ps** 的缓冲延迟（实际工程需留裕度，通常插入 20~25 ps）。

</details>

**练习 2（可重叠 Mealy vs Moore FSM）**：若把本章 `seq_det_101` 改为**可重叠**序列检测器（如输入 `10101` 输出两次 1），且采用 Mealy 型状态机，最少需要几个状态？请画出转移表，并指出相比 Moore 型少掉的状态是什么。

<details>
<summary>参考答案与解题思路</summary>

最少只需 **3 个状态**（比 Moore 少掉专用于输出 1 的 `S3` 态）：

- `S0`：无匹配前缀（初态）。
- `S1`：末尾刚收到 `1`。
- `S2`：末尾刚收到 `10`。

| 当前状态 | 输入 `x=0` →（下一状态 / 输出） | 输入 `x=1` →（下一状态 / 输出） |
| :---: | :---: | :---: |
| `S0` | `S0 / 0` | `S1 / 0` |
| `S1` | `S2 / 0` | `S1 / 0` |
| `S2` | `S0 / 0` | **`S1 / 1`** |

关键在于 `S2` 收到 1 时**立刻在当前周期输出 1**，同时直接转入 `S1`（把刚到的 1 作为下一次匹配的开头），完美支持 `10101` 的连续重叠匹配，响应也比 Moore 早一个时钟周期。

</details>

**练习 3（无符号 `SLTU` 扩展）**：如果要给本章 `alu32.v` 增加 RISC-V 的无符号小于置位指令 `SLTU`（编码 `3'b110`），仅利用已有加法器输出 `sum_ext[32]`，请写出 `y` 的赋值表达式并用 `A = 3, B = 5` 和 `A = 5, B = 3` 验证。注意同时要修改 `is_sub` 的判断。

<details>
<summary>参考答案与解题思路</summary>

在减法 `A + ~B + 1` 中，等价于无符号计算 `A + (2^32 - B) = 2^32 + (A - B)`：

- 当且仅当 `A >= B` 时，`A - B >= 0`，总和至少是 `2^32`，最高进位 `flag_c = sum_ext[32] = 1`。
- 当且仅当 `A < B` 时，总和小于 `2^32`，最高进位 `flag_c = 0`。

因此赋值式极其简洁：`3'b110: y = {31'b0, ~flag_c};`。同时必须把 `is_sub` 改成包含 `3'b110`：`is_sub = (alu_ctrl == 3'b001) || (alu_ctrl == 3'b101) || (alu_ctrl == 3'b110);`，否则 `b_eff` 没有取反，算出的不是减法。

- 验证 `A=3, B=5`：`3 + (2^32 - 5) = 2^32 - 2 < 2^32`，`C32 = 0`，`~C32 = 1`（真）。
- 验证 `A=5, B=3`：`5 + (2^32 - 3) = 2^32 + 2 >= 2^32`，`C32 = 1`，`~C32 = 0`（假）。

</details>

**练习 4（寄存器堆 `we` 与同拍读写）**：如果把 `regfile32` 的写操作改为 `negedge clk`（下降沿写入），读操作保持异步组合读，在单周期 CPU 与五段流水线 CPU 中分别会带来什么变化？

<details>
<summary>参考答案与解题思路</summary>

- **在经典五段流水线中是优势**：ID 段在后半周期读寄存器，WB 段在前半周期写寄存器（下降沿写让写值在周期中点生效），从而让“WB 与 ID 同拍”的读操作能看到刚写回的新值，减少寄存器堆读写竞争和一部分转发需求。注意它并不能替代所有旁路逻辑，EX/MEM 的数据冒险仍需转发或停顿。
- **在单周期 CPU 中会有风险**：如果仍按上升沿作为周期边界，写入提前到半周期会导致**写数据必须赶在半个周期内算完**（直接把 ALU/DMem 可用时间腰斩），反而严重拉低最高主频；而且同一周期内“读—算—写”若共享寄存器，半周期写入可能让正在读的源寄存器值中途变化。因此单周期处理器一般严格维持上升沿同步写。
- 结论：下降沿写不是“更快的写”，而是用半周期时序换取同拍读写可见性；是否采用取决于流水线阶段划分和时序预算，不能无条件套用。

</details>
