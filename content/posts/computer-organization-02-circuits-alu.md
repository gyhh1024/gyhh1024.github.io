---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 2
series_title: 计算机组成原理
tags: [计算机组成原理, 时序逻辑, 建立保持时间, FSM, ALU, Verilog]
title: 计算机组成原理 02 · 组合电路、时序电路、ALU 与寄存器堆
summary: 从多路选择器与锁存器过渡到边沿触发 D 触发器，严格推导建立/保持时间与最高主频，并完成 32 位 ALU、寄存器堆与三段式 FSM 的 Verilog 实现。
---

## 本章目标与前置知识

第 1 章的加法器有一个致命局限：**没有记忆**——一旦输入撤掉，输出立刻消失。想要让处理器记住程序计数器 `PC`、暂存中间变量 `x1~x31`，并按固定节奏一步步推进指令，必须引入**反馈环路与时钟同步**。学完本章，你应当能够：

- 用真值表与门电路构造多路选择器（MUX）与译码器（Decoder），区分组合逻辑的传播延迟 $t_{pd}$ 与污染延迟 $t_{cd}$。
- 解释交叉耦合 SR 锁存器、门控 D 锁存器与主从边沿触发 D 触发器（DFF）如何消除电平空翻（Race-through）。
- 严格推导同步电路的两个核心时序不等式（Setup 约束与 Hold 约束），算出含时钟偏斜 $t_{\mathrm{skew}}$ 时的最高时钟频率 $f_{\max}$。
- 用 Moore/Mealy 有限状态机（FSM）建模控制逻辑，并掌握可综合 Verilog 三段式写法。
- 设计支持加、减、按位与/或/异或、有符号小于置位（`SLT`）并输出 $Z, N, C, V$ 四标志位的 32 位 ALU，以及硬连线 `x0=0` 的 2R1W 寄存器堆。

**前置知识**：第 1 章的补码减法（$A + \overline{B} + 1$）、溢出判定（$V = C_{n-1} \oplus C_n$）、德摩根律与 CLA 加法器概念。

## 组合逻辑核心积木：MUX、译码器与延迟模型

在数字系统中，**组合逻辑（Combinational Logic）**满足“任意时刻的输出仅由当前输入决定，不含任何记忆与反馈”。除了第 1 章的加法器，处理器数据通路中出场频率最高的是两个“路由部件”：

1. **多路选择器（Multiplexer, MUX）**：相当于硬件版的 `switch` 语句。以 2 选 1 MUX（输入 $D_0, D_1$，选择端 $S$）为例，其布尔方程为：
   $$
   Y = \overline{S}\cdot D_0 + S\cdot D_1
   $$
   $2^k$ 选 1 MUX 可由 $2^k - 1$ 个 2 选 1 MUX 拼成树形结构（深度 $O(k)$）。在 RISC-V 处理器里，ALU 的第二个操作数来自寄存器还是立即数、写回寄存器的数据来自 ALU 还是内存，全靠 MUX 拍板。
2. **译码器（Decoder）**：将 $k$ 位二进制编码展开为 $2^k$ 根**独热（One-Hot）**输出线，恰有一根为 `1`（满足 $Y_i = 1 \iff \text{输入编码} = i$）。例如 5-to-32 译码器负责在寄存器堆写入时精准选中 32 个寄存器里的唯一一个。

真实物理门存在传输延迟，工程上用两个互补参数刻画任意组合逻辑块：
- **传播延迟 $t_{pd}$（Propagation Delay）**：从输入发生变化开始，到**所有输出完全稳定**在最终新值所需的最长时间（决定电路最高能跑多快）。
- **污染延迟 $t_{cd}$（Contamination Delay）**：从输入发生变化开始，到**任何一个输出首次开始改变**（不再保证旧值）的最短时间（决定数据会不会太快冲坏下一级触发器）。

永远有 $0 < t_{cd} \le t_{pd}$。忽略 $t_{cd}$ 是初学者在时序违例分析中最常犯的错。

## 反馈与记忆：从 SR 锁存器到边沿触发 D 触发器

### SR 锁存器与门控 D 锁存器的缺陷

把两个 NOR 门交叉首尾相连，就构成了拥有 1 位记忆能力的 **SR 锁存器**（Set-Reset Latch）：$Q = \overline{R + \overline{Q}}$，$\overline{Q} = \overline{S + Q}$。

- $S=1, R=0$：置位（$Q=1, \overline{Q}=0$）。
- $S=0, R=1$：复位（$Q=0, \overline{Q}=1$）。
- $S=0, R=0$：**保持**（正反馈环路锁死上一状态）。
- $S=1, R=1$：**非法态**（$Q = \overline{Q} = 0$；一旦同时撤回 `0,0`，两门竞争导致最终状态不可预测，即亚稳态震荡）。

为了消灭非法态并引入时钟节拍，给 SR 锁存器加装两个 AND 门和反相器使 $S = CLK \cdot D$、$R = CLK \cdot \overline{D}$，得到**门控 D 锁存器（D Latch）**。当 $CLK = 1$ 时它是“透明”的，输出 $Q$ 随 $D$ 实时抖动；当 $CLK = 0$ 时它锁存旧值。

然而在处理器数据通路中，直接用电平敏感的 D 锁存器极其危险：如果某寄存器写回端通过组合逻辑连回自身输入（例如 `PC <= PC + 4`），只要 $CLK$ 保持高电平的时间长于组合逻辑延迟，数据就会在同一拍内绕环路狂奔多圈（**空翻 / Race-through**），`PC` 不再加 4，而是变成一团乱码。

### 主从边沿触发 D 触发器（Edge-Triggered DFF）

解决方案是把两个极性相反的 D 锁存器串联起来：
- **主锁存器（Master）**受 $\overline{CLK}$ 控制：在 $CLK=0$（低电平）时透明采样外部输入 $D$；$CLK$ 刚跳升为 `1` 时立刻关门锁定。
- **从锁存器（Slave）**受 $CLK$ 控制：在 $CLK=0$ 时紧闭大门保持旧值；直到 **$CLK$ 从 `0` 跳升到 `1` 的上升沿瞬间**才打开门，把主锁存器刚刚锁死的稳定值送到外部输出 $Q$。

这样一来，无论高电平持续多久，输入端后续的变化都被关闭的主锁存器彻底挡在外面——状态更新**只发生在时钟上升沿那一刹那**，完美切断了同拍反馈环路！

## 时序分析铁律：建立时间、保持时间与最高主频推导

边沿触发 D 触发器虽好，但不是无限快的。它要求输入数据 $D$ 在时钟上升沿前后一个极窄的“安全窗口”内纹丝不动：

- **建立时间 $t_{su}$（Setup Time）**：时钟上升沿**之前**，输入 $D$ 必须提前保持稳定的最短时间（好让主锁存器内部节点来得及充电至合法电平）。
- **保持时间 $t_h$（Hold Time）**：时钟上升沿**之后**，输入 $D$ 必须继续保持稳定的最短时间（好让主锁存器的传输门彻底断开而不漏入新数据）。
- **时钟到输出延迟 $t_{cq}$（Clock-to-Q Delay）**：上升沿到来后，输出端 $Q$ 切换稳定所需的延迟（有最大值 $t_{cq,\max}$ 和最小值 $t_{cq,\min}$）。
- **时钟偏斜 $t_{\mathrm{skew}}$**：由于 PCB/片上时钟树走线长度不同，接收端触发器 FF2 的时钟沿相对发送端触发器 FF1 到达的偏移量，$t_{\mathrm{skew}} = t_{\mathrm{clk},2} - t_{\mathrm{clk},1}$（正偏斜表示 FF2 的时钟沿更晚到达）。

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

### 两大约束方程推导

盯着图 2-1，一切关系一目了然：

1. **建立时间约束（Setup / 最长路径约束）**：第 $k$ 个上升沿在 FF1 发射的新数据，必须赶在 FF2 的第 $k+1$ 个上升沿到来前至少 $t_{su}$ 到达并稳定：
   $$
   t_{cq,\max} + t_{pd,\max} + t_{su} \le T_{\mathrm{clk}} + t_{\mathrm{skew}}
   $$
   整理得到最低安全周期与**最高时钟频率 $f_{\max}$**：
   $$
   T_{\mathrm{clk},\min} = t_{cq,\max} + t_{pd,\max} + t_{su} - t_{\mathrm{skew}}, \qquad f_{\max} = \frac{1}{T_{\mathrm{clk},\min}}
   $$
   如果芯片上出现了 Setup 违例，工程上有个救命稻草：**降频（拉大 $T_{\mathrm{clk}}$）就能让电路恢复正常工作**。

2. **保持时间约束（Hold / 最短路径约束）**：第 $k$ 个上升沿在 FF1 发射的新数据，**不能太快**穿过组合逻辑，以免在同一个上升沿之后立刻覆盖掉 FF2 正在锁存的旧数据：
   $$
   t_{cq,\min} + t_{cd,\min} \ge t_h + t_{\mathrm{skew}}
   $$
   注意一个极度凶险的事实：**这个不等式里根本没有 $T_{\mathrm{clk}}$！** 一旦流片后的芯片出现 Hold 违例，**就算把主频降到 1 Hz 也照样死机**，只能改版插缓冲器（Delay Buffer）拉长最短路径或重做时钟树。

**手算算例**：某数据通路参数为 $t_{cq,\max} = 35\,\text{ps}$，$t_{cq,\min} = 20\,\text{ps}$，$t_{pd,\mathrm{ALU}} = 180\,\text{ps}$，$t_{pd,\mathrm{MUX}} = 30\,\text{ps}$，$t_{cd,\mathrm{comb}} = 15\,\text{ps}$，$t_{su} = 20\,\text{ps}$，$t_h = 25\,\text{ps}$，时钟偏斜 $t_{\mathrm{skew}} = +10\,\text{ps}$。
- **最高主频**：$T_{\mathrm{clk},\min} = 35 + (180 + 30) + 20 - 10 = 255\,\text{ps}$，故 $f_{\max} = 1000 / 255 \approx \mathbf{3.92\,\text{GHz}}$。
- **保持时间检验**：左侧 $t_{cq,\min} + t_{cd,\min} = 20 + 15 = 35\,\text{ps}$，右侧 $t_h + t_{\mathrm{skew}} = 25 + 10 = 35\,\text{ps}$，刚好卡在临界线！倘若温度漂移导致时钟偏斜恶化到 $15\,\text{ps}$，右侧变成 $40\,\text{ps} > 35\,\text{ps}$，就会立刻爆发不可逆的 Hold 违例。

## 有限状态机（FSM）：控制器的数学灵魂

把“状态寄存器（一组 DFF）+ 下一状态组合逻辑 + 输出组合逻辑”组合在一起，就得到**有限状态机（Finite State Machine, FSM）**。处理器中无论是多周期控制器还是总线握手协议，本质都是 FSM。

FSM 分两大流派：
- **Moore 型**：输出**仅**取决于当前状态 `S`。抗毛刺能力强，但响应输入变化通常慢一拍。
- **Mealy 型**：输出同时取决于当前状态 `S` 和当前输入 `X`。响应更快、状态数更少，但输入抖动会直接透传到输出。

以**无重叠序列检测器 `101`**（Moore 型）为例，定义四个状态并采用抗翻转尖峰的**格雷码**或面积略大但译码极快的**独热码（One-Hot，FPGA 首选）**：

| 当前状态 | 编码（二进制） | 含义 | 输入 `x=0` 下一状态 | 输入 `x=1` 下一状态 | 输出 `found` |
| :---: | :---: | --- | :---: | :---: | :---: |
| `S0` | `00` | 初始态 | `S0` | `S1` | `0` |
| `S1` | `01` | 已收到 `1` | `S2` | `S1` | `0` |
| `S2` | `10` | 已收到 `10` | `S0` | `S3` | `0` |
| `S3` | `11` | 成功匹配 `101` | `S0` | `S1` | **`1`** |

（注：若是**可重叠**检测，则 `S3` 收到 `0` 时跳去 `S2` 而非 `S0`，以便继续复用末尾那个 `1`。）

## 32 位 ALU 设计与标志位 $Z, N, C, V$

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

**极其巧妙的 `SLT`（Set Less Than）判据推导**：如何判断两个 32 位有符号补码 $A < B$？初学者会直接计算 $A - B$ 再看符号位 $N$——错！如果发生溢出（例如 $A = -2^{31}, B = 1$），$A - B$ 溢出成正数（$N = 0, V = 1$），直接看 $N$ 会把 $-2^{31} < 1$ 误判为假！真正的数学判据是 **`N ⊕ V`**：无溢出时（$V=0$），$N=1$ 意味真负数；有溢出时（$V=1$），符号位恰好反转了一次，再异或 `1` 便扳正回来！

四种标志位的全部条件分支用法汇总如下：

| 标志 / 布尔式 | 名称 | 精确条件含义 |
| --- | --- | --- |
| $Z = \overline{\bigvee_{i=0}^{31} Y_i}$ | Zero（零标志） | 结果全 0（减法时表示 $A == B$） |
| $N = Y_{31}$ | Negative（负标志） | 结果最高位为 1 |
| $C = C_{32}$ | Carry（进位标志） | 加法无符号越界；减法（$A+\overline{B}+1$）中 $C=0$ 表示产生借位（$A <_u B$） |
| $V = C_{31} \oplus C_{32}$ | Overflow（溢出标志） | 有符号补码加减法越界 |
| $N \oplus V$ | 有符号小于（`SLT`） | 有符号 $A <_s B$ |
| $\overline{C}$ | 无符号小于（`SLTU`） | 减法时无符号 $A <_u B$ |

## 双读单写（2R1W）寄存器堆

在 RISC-V RV32I 中，几乎每条算术指令都要**在同一个周期内同时读取两个源寄存器**（`rs1`, `rs2`），并在上升沿**写入一个目的寄存器**（`rd`），这要求寄存器堆是一个**双读单写（2R1W）32×32 位存储阵列**。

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
1. **`x0` 根本不需要 32 个触发器**：直接把两个读 MUX 的第 0 路硬连线接地（`32'b0`），且写控制门屏蔽 `wd == 5'd0`，这样无论哪条指令试图写 `x0` 都悄无声息地被丢弃，永远读出 `0`。
2. **异步读 vs 同步写**：单周期和经典五段流水线里，读端口是纯组合逻辑（给地址就出数据），写端口在时钟上升沿生效，保证同一拍内读写互不踩踏。
3. **芯片里为什么不用 64 个读写端口**？每多加一个读端口，就需要一套完整的 32:1 32 位多路复用布线，寄存器堆面积近似按端口数的平方 $O(P^2)$ 膨胀！因此超标量宽发射 CPU（第 6 章）不得不靠物理寄存器堆分库（Banking）或副本复制来扛住端口压力。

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

配套的仿真测试激励 `tb_ch02.v` 验证 `SLT` 在有符号溢出下的边界正确性、`x0` 写保护以及输入串 `1 1 0 1 0 1` 的状态机响应：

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

使用 Icarus Verilog（`iverilog -o sim alu32.v regfile32.v seq_det_101.v tb_ch02.v && vvp sim`）运行后的预期输出：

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

注意第一、二行完美印证了理论推导：`INT_MIN - 1` 算得 `0x7FFFFFFF`（$N=0, V=1$），而 `SLT` 依赖 $N \oplus V = 0 \oplus 1 = 1$，丝毫没有被溢出欺骗！同时因为是**无重叠** Moore 状态机，第四拍输入 `1` 命中 `S3` 拉高 `found=1` 后，第五拍收到 `0` 回到 `S0`，第六拍收到 `1` 进入 `S1`，不会把 `10101` 重复计数。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| Verilog 综合后无意中冒出一堆锁存器（Latch） | `always @(*)` 组合块里 `if` 漏写 `else` 或 `case` 漏写 `default`，综合器推断“保持旧值” | 块开头先给所有输出赋默认值（如 `next_state = state;`），补全 `default` |
| 时序仿真通过，上板或高温下偶发状态跑飞 | 忽略 Hold 违例或异步外部信号未打两拍同步，引发**亚稳态（Metastability）** | 跨时钟域单比特信号加两级 DFF 同步器；检查 STA 静态时序报告的 Worst Negative Slack (WNS) 与 Hold Slack |
| `SLT` 比较在负数减正数时返回错误结果 | 直接用减法符号位 `sum[31]` 当成小于结果，未考虑有符号溢出 | 改为 `sum[31] ^ flag_v`，并用 `INT_MIN` 与 `INT_MAX` 写边界测试 |
| Verilog 里组合块误用非阻塞赋值 `<=` 或时序块误用 `=` | 仿真事件队列竞争，导致前后级同一拍穿透或行为与综合网表不一致 | 铁律：**组合逻辑一律 `=`，同步时序逻辑一律 `<=`** |
| 出现 Hold 违例时试图靠“降低主频”解决 | Hold 不等式 $t_{cq,\min}+t_{cd,\min} \ge t_h + t_{\mathrm{skew}}$ 与 $T_{\mathrm{clk}}$ 无关 | 在最短路径上插入 Buffer 增大 $t_{cd,\min}$，或调整时钟树偏斜 |

## 本章小结

- 组合逻辑（MUX、译码器）用 $t_{pd}$ 限制最长路径、用 $t_{cd}$ 守卫最短路径；边沿触发 DFF 用主从反向门控彻底根除电平锁存器的同拍空翻。
- Setup 约束决定最高主频 $f_{\max} = 1/(t_{cq,\max}+t_{pd,\max}+t_{su}-t_{\mathrm{skew}})$，Hold 约束 $t_{cq,\min}+t_{cd,\min} \ge t_h+t_{\mathrm{skew}}$ 与时钟周期无关，流片后不可降频补救。
- 三段式 FSM 将状态存储、转移逻辑与输出译码物理隔离，是编写处理器控制器的黄金范式。
- 32 位 ALU 借用 `B ^ sub` 与 `Cin = sub` 统一加减，用 $N \oplus V$ 抗溢出实现 `SLT`；寄存器堆将 `x0` 硬连线接地，提供异步双读与同步单写。

至此，我们已经造齐了处理器的所有核心零件（加法器、ALU、寄存器堆、触发器、FSM）。下一章（第 3 章）将站在软硬件交界处，深入剖析 **RISC-V 与 x86-64 指令集架构（ISA）**、编码位域、ABI 调用约定与手推递归函数机器码。

## 动手练习与思考题

**练习 1（Setup 与 Hold 综合计算）**：某同步流水线中，两级触发器间的关键路径依次经过 1 个 32 位加法器（$t_{pd}=210\,\text{ps}, t_{cd}=40\,\text{ps}$）和 1 个 2:1 MUX（$t_{pd}=25\,\text{ps}, t_{cd}=10\,\text{ps}$），最短旁路路径仅经过该 MUX。已知触发器 $t_{cq,\max}=40\,\text{ps}$、$t_{cq,\min}=20\,\text{ps}$、$t_{su}=25\,\text{ps}$、$t_h=30\,\text{ps}$、$t_{\mathrm{skew}}=+15\,\text{ps}$。求最高工作频率 $f_{\max}$，并判定最短路径是否发生 Hold 违例。若违例，至少需插入多少 ps 的缓冲延迟？

<details>
<summary>参考答案与解题思路</summary>

1. **Setup 与最高主频**：
   - 最长路径 $t_{pd,\max} = 210 + 25 = 235\,\text{ps}$。
   - $T_{\mathrm{clk},\min} = t_{cq,\max} + t_{pd,\max} + t_{su} - t_{\mathrm{skew}} = 40 + 235 + 25 - 15 = 285\,\text{ps}$。
   - $f_{\max} = 1000 / 285 \approx \mathbf{3.51\,\text{GHz}}$。
2. **Hold 检查（针对最短旁路路径）**：
   - 最小到达时间 $t_{cq,\min} + t_{cd,\min} = 20 + 10 = 30\,\text{ps}$。
   - 所需保持阈值 $t_h + t_{\mathrm{skew}} = 30 + 15 = 45\,\text{ps}$。
   - 因为 $30\,\text{ps} < 45\,\text{ps}$，**发生严重 Hold 违例**（缺口 $15\,\text{ps}$），且降频无效！
3. **修复**：至少需在该最短旁路路径上串联插入 **$15\,\text{ps}$** 的缓冲延迟（实际工程需留裕度，通常插入 $20\sim 25\,\text{ps}$）。

</details>

**练习 2（可重叠 Mealy vs Moore FSM）**：若把本章 `seq_det_101` 改为**可重叠**序列检测器（如输入 `10101` 输出两次 `1`），且采用 Mealy 型状态机，最少需要几个状态？请画出转移表，并指出相比 Moore 型少掉的状态是什么。

<details>
<summary>参考答案与解题思路</summary>

最少只需 **3 个状态**（比 Moore 少掉专用于输出 `1` 的 `S3` 态）：
- `S0`：无匹配前缀（初态）
- `S1`：末尾刚收到 `1`
- `S2`：末尾刚收到 `10`

| 当前状态 | 输入 `x=0` → (下一状态 / 输出) | 输入 `x=1` → (下一状态 / 输出) |
| :---: | :---: | :---: |
| `S0` | `S0 / 0` | `S1 / 0` |
| `S1` | `S2 / 0` | `S1 / 0` |
| `S2` | `S0 / 0` | **`S1 / 1`** |

关键在于 `S2` 收到 `1` 时**立刻在当前周期输出 `1`**，同时直接转入 `S1`（把刚到的 `1` 作为下一次匹配的开头），完美支持 `10101` 的连续重叠匹配，响应也比 Moore 早一个时钟周期。

</details>

**练习 3（无符号 `SLTU` 扩展）**：如果要给本章 `alu32.v` 增加 RISC-V 的无符号小于置位指令 `SLTU`（编码 `3'b110`），仅利用已有加法器输出 `sum_ext[32]`，请写出 `y` 的赋值表达式并用 $A = 3, B = 5$ 和 $A = 5, B = 3$ 验证。

<details>
<summary>参考答案与解题思路</summary>

在减法 $A + \overline{B} + 1$ 中，等价于无符号计算 $A + (2^{32} - B) = 2^{32} + (A - B)$：
- 当且仅当 $A \ge B$ 时，$A - B \ge 0$，总和 $\ge 2^{32}$，最高进位 `flag_c = sum_ext[32] = 1`。
- 当且仅当 $A < B$ 时，总和 $< 2^{32}$，最高进位 `flag_c = 0`。

因此赋值式极其简洁：**`3'b110: y = {31'b0, ~flag_c};`**。
- 验证 $A=3, B=5$：$3 + (2^{32} - 5) = 2^{32} - 2 < 2^{32} \implies C_{32} = 0 \implies \sim C_{32} = 1$（真）。
- 验证 $A=5, B=3$：$5 + (2^{32} - 3) = 2^{32} + 2 \ge 2^{32} \implies C_{32} = 1 \implies \sim C_{32} = 0$（假）。

</details>

**练习 4（寄存器堆 `we` 与同拍读写）**：如果把 `regfile32` 的写操作改为 `negedge clk`（下降沿写入），读操作保持异步组合读，在单周期 CPU 与五段流水线 CPU 中分别会带来什么变化？

<details>
<summary>参考答案与解题思路</summary>

- **在经典五段流水线中是巨大优势**：ID 段在后半周期读寄存器，WB 段在前半周期写寄存器（上升沿触发写或下降沿写让写值提前半个周期生效），从而天然消除了“间隔两条指令（WB 与 ID 重叠同一拍）”的**寄存器堆结构冒险**，省掉一套额外的旁路逻辑。
- **在单周期 CPU 中会有风险**：如果仍按常规上升沿作为周期边界，写入提前到半周期会导致**写数据必须赶在半个周期内算完**（直接把 ALU/DMem 可用时间腰斩），反而严重拉低最高主频！因此单周期处理器一般严格维持上升沿同步写。

</details>
