---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 1
series_title: 计算机组成原理
tags: [计算机组成原理, 补码, IEEE754, CMOS, 超前进位加法器]
title: 计算机组成原理 01 · 信息表示、补码、IEEE 754 与逻辑门
summary: 从模运算环出发证明补码与溢出判定，手算拆解 IEEE 754 浮点编码与舍入误差，并深入 CMOS 逻辑门与超前进位加法器延迟推导。
---

## 本章目标与前置知识

计算机内部没有“负号”、没有“小数点”，也没有“加减乘除指令”的天然概念——物理世界里能稳定分辨的只有高电平与低电平两种电压状态。本系列从晶体管开关出发，逐层搭起一整台能够执行高级语言程序的现代 RISC-V 处理器与存储系统。学完本章，你应当能够：

- 用模 $2^n$ 同余环严格证明补码为何能把加减法统一为同一种加法器，并证明溢出判定公式 $V = C_{n-1} \oplus C_n$ 与符号扩展的正确性。
- 独立手算任意十进制实数到 IEEE 754 单/双精度的二进制位串，区分规格化数、非规格化数、$\pm\infty$ 与 $\mathrm{NaN}$，并量化向偶数舍入带来的误差与结合律失效现象。
- 从 PMOS/NMOS 开关特性推导 CMOS 反相器与与非门（NAND）的逻辑行为，并用德摩根律证明 NAND 的功能完备性。
- 推导行波进位加法器（RCA）与超前进位加法器（CLA）的进位展开式和关键路径门延迟，算出 32 位两级 CLA 的加速比。

**前置知识**：高中代数的二进制位权展开、基本同余算术（$a \equiv b \pmod m$）与布尔代数基本定律（交换律、结合律、分配律）。

## 为什么是二进制，以及性能衡量的第一把尺子

现代数字芯片的最小信息载体是 **MOSFET 晶体管**，它工作在饱和导通（低阻开关）或截止（高阻断路）两个极端状态时抗噪声裕度最高、静态功耗最低。如果改用十进制电位（比如把 0~1 V 切成 10 档），热噪声、串扰与电源纹波只需 0.06 V 就会让符号翻转。因此，计算机硬件坚定地选择了二进制位（bit）作为底层字母表，并用 **位权展开** 赋予一串比特以数值含义：

$$
B = \sum_{i=0}^{n-1} b_i \cdot 2^i, \qquad b_i \in \{0, 1\}
$$

同样在开启硬件微架构之旅前，先立下衡量一切硬件设计的 **CPU 铁三角公式**（后续第 4~6 章将反复使用）：

$$
T_{\mathrm{exec}} = \mathrm{IC} \times \mathrm{CPI} \times T_{\mathrm{clk}} = \frac{\mathrm{IC} \times \mathrm{CPI}}{f_{\mathrm{clk}}}
$$

其中 $\mathrm{IC}$ 是程序动态执行的指令总数（Instruction Count），$\mathrm{CPI}$ 是平均每条指令消耗的时钟周期数（Cycles Per Instruction），$T_{\mathrm{clk}}$ 是时钟周期，$f_{\mathrm{clk}} = 1/T_{\mathrm{clk}}$ 是主频。同时，**Amdahl 定律**提醒我们，任何局部优化的全局加速上限受限于不可优化部分：若程序中占比 $p$ 的部分提速 $s$ 倍，则总加速比为

$$
S_{\mathrm{total}} = \frac{1}{(1 - p) + \dfrac{p}{s}}
$$

本章将聚焦最底层的地基：如何用 $n$ 个比特表示整数和实数，以及如何用晶体管拼出第一个决定 $T_{\mathrm{clk}}$ 的关键算术部件——加法器。

## 整数编码：原码、反码、补码与模运算证明

### 原码与反码的历史困境

要用 $n$ 位二进制数表示有符号整数，最直觉的方案是**原码（Sign-Magnitude）**：最高位 $b_{n-1}$ 当作符号位（0 正 1 负），其余 $n-1$ 位表示绝对值。但它带来两个致命工程缺陷：第一，存在 $+0$（`0000...0`）和 $-0$（`1000...0`）两种零，比较相等时必须特判；第二，做加法前要先比对符号和绝对值大小，再决定调用加法器还是减法器。

**反码（One's Complement）**把负数的数值位按位取反（等价于模 $2^n - 1$ 算术）：$-x \equiv (2^n - 1) - x$。它让部分加减法靠“循环进位（end-around carry）”统一了，但仍然保留了 $+0$（全 0）与 $-0$（全 1）两个零编码。

### 补码的模 $2^n$ 同余环本质

**补码（Two's Complement）**一举消灭了双零和独立减法器。其本质是把 $n$ 位无符号整数空间映射到**模 $2^n$ 剩余类环** $\mathbb{Z}/2^n\mathbb{Z}$ 上。就像 12 小时的机械钟表：把指针从 3 点往回拨 4 小时（$3 - 4$），与往前拨 8 小时（$3 + 8$）停在同一个位置 11 点，因为 $-4 \equiv 8 \pmod{12}$。

在 $n$ 位硬件加法器里，丢弃最高位进位 $C_n$ 天然就是在做 $\bmod\; 2^n$ 运算。因此，对于任意正整数 $x \in [1, 2^{n-1}]$, 其在模 $2^n$ 意义下的加法逆元就是：

$$
-x \equiv 2^n - x = (2^n - 1 - x) + 1 = \overline{x} + 1 \pmod{2^n}
$$

这就是教科书上“按位取反加一”口诀的代数来源。更本质地，一个 $n$ 位比特串 $b_{n-1}b_{n-2}\dots b_0$ 的**补码数学定义**只需给最高位赋予负权重 $-2^{n-1}$：

$$
\mathrm{B2T}_n(\vec{b}) = -b_{n-1} \cdot 2^{n-1} + \sum_{i=0}^{n-2} b_i \cdot 2^i
$$

由此立即得到三个关键性质：

1. **唯一零与不对称表示范围**：只有全 `0` 对应数值 `0`；最小值为 `1000...0`，即 $-2^{n-1}$；最大值为 `0111...1`，即 $2^{n-1}-1$。以 $n=8$ 为例，范围是 $[-128, 127]$。**`-(-128)` 会发生溢出并回到 `-128` 自身**，因为 $2^8 - 128 = 128$ 的 8 位编码仍是 `10000000`。
2. **加减统一**：计算 $A - B$ 时，硬件只需把 $B$ 按位取反，并把加法器的最低位进位输入 $C_{\mathrm{in}}$ 设为 `1`，即直接复用加法器算出 $A + \overline{B} + 1 \equiv A - B \pmod{2^n}$。
3. **符号扩展保值性**：将 $n$ 位补码 $b_{n-1}\dots b_0$ 扩展到 $n+1$ 位时，只需复制符号位 $b_{n-1}$。证明非常简单——最高两位的新贡献为：

$$
-b_{n-1}\cdot 2^n + b_{n-1}\cdot 2^{n-1} = b_{n-1}\cdot(-2^n + 2^{n-1}) = -b_{n-1}\cdot 2^{n-1}
$$

数值严格不变！同理，无符号数扩位则做**零扩展（Zero Extension）**，高位补 0。

### 溢出判定公式 $V = C_{n-1} \oplus C_n$ 的严格证明

有符号补码加法在且仅在“**两正相加得负**”或“**两负相加得正**”时发生溢出（正负相加绝不会越界）。设两操作数最高位（符号位）为 $a_{n-1}, b_{n-1}$，送入最高位的进位为 $C_{n-1}$，最高位输出的进位为 $C_n$，结果的符号位为 $s_{n-1} = a_{n-1} \oplus b_{n-1} \oplus C_{n-1}$。

我们对 $(a_{n-1}, b_{n-1}, C_{n-1})$ 穷举全部两种溢出情形：

| 场景 | $a_{n-1}$ | $b_{n-1}$ | $C_{n-1}$ | $s_{n-1}$ | $C_n = \mathrm{maj}(a_{n-1},b_{n-1},C_{n-1})$ | $C_{n-1} \oplus C_n$ |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| 正+正→负（正溢出） | 0 | 0 | 1 | 1 | 0 | $1 \oplus 0 = 1$ |
| 正+正→正（正常） | 0 | 0 | 0 | 0 | 0 | $0 \oplus 0 = 0$ |
| 负+负→正（负溢出） | 1 | 1 | 0 | 0 | 1 | $0 \oplus 1 = 1$ |
| 负+负→负（正常） | 1 | 1 | 1 | 1 | 1 | $1 \oplus 1 = 0$ |
| 正+负（永不溢出） | 0 | 1 | $c$ | $\overline{c}$ | $c$ | $c \oplus c = 0$ |

表里每一行都严丝合缝地证明了：

$$
V = C_{n-1} \oplus C_n = (\overline{a_{n-1}}\,\overline{b_{n-1}}\,s_{n-1}) \lor (a_{n-1}\,b_{n-1}\,\overline{s_{n-1}})
$$

> [!NOTE]
> 顺带一提，**移码（Excess-$K$ / Biased Representation）**是把补码的符号位取反，等价于给真值加上固定偏置 $K$（例如 IEEE 754 指数域取 $K = 2^{e-1}-1$）。它最大的好处是所有编码按无符号字典序排列后，恰好与真值的大小顺序一致，硬件比较两个浮点数的指数大小只需直接走无符号比较器。

**手算算例（4 位补码）**：计算 $5 + 6$ 与 $(-5) + (-6)$。
- $5 = \texttt{0101}$，$6 = \texttt{0110}$。逐位相加得和 `1011`（解释为补码是 $-5$），其中 $C_3 = 1$（次高位 `1+1=10` 向符号位进位），$C_4 = 0$（符号位 `0+0+1=01`）。于是 $V = C_3 \oplus C_4 = 1 \oplus 0 = 1$，硬件准确捕获正溢出。
- $-5 = \texttt{1011}$，$-6 = \texttt{1010}$。相加得 `1 0101`，舍弃 $C_4=1$ 后结果 `0101`（$+5$），次高位进位 $C_3 = 0$，于是 $V = 0 \oplus 1 = 1$，负溢出同样被精准捕获。

## IEEE 754 浮点数：把科学计数法塞进有限比特

定点数小数点位置固定，既表达不了电子质量（$9.1 \times 10^{-31}\,\text{kg}$），也装不下可观测宇宙直径（$8.8 \times 10^{26}\,\text{m}$）。**IEEE 754 标准**采用二进制科学计数法，将 $32$ 位（`binary32` / `float`）或 $64$ 位（`binary64` / `double`）切为符号位 $S$、阶码（偏置指数）$E$ 和尾数（小数部分）$M$ 三段：

| 格式 | 总位宽 | 符号位 $S$ | 阶码 $E$ | 偏置 $\mathrm{Bias}$ | 尾数 $M$ | 有效十进制位数 | 机器精度 $\epsilon_{\mathrm{mach}}$ |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `binary32` (`float`) | 32 | 1 | 8 | 127 | 23 | 约 7.2 位 | $2^{-23} \approx 1.19 \times 10^{-7}$ |
| `binary64` (`double`) | 64 | 1 | 11 | 1023 | 52 | 约 15.9 位 | $2^{-52} \approx 2.22 \times 10^{-16}$ |

### 五类编码语义与渐进下溢

阶码 $E$ 的全 `0` 和全 `1` 被保留用于特殊语义，构成 IEEE 754 极其精巧的分段设计（设阶码位宽 $k$、尾数位宽 $p$、偏置 $B = 2^{k-1}-1$）：

1. **规格化数（Normalized，$1 \le E \le 2^k - 2$）**：二进制科学计数法的小数点前必为 `1`，因此硬件省掉这个“**隐藏位（implicit leading 1）**”，白赚 1 bit 精度：
   $$
   v = (-1)^S \times \left(1 + \frac{M}{2^p}\right) \times 2^{E - B}
   $$
   单精度最大规格化数为 $(2 - 2^{-23}) \times 2^{127} \approx 3.40 \times 10^{38}$，最小正规格化数为 $2^{-126} \approx 1.18 \times 10^{-38}$。
2. **非规格化数（Subnormal / Denormal，$E = 0, M \ne 0$）**：取消隐藏位 `1`，并把指数**锁死在 $1 - B$**（而非 $0 - B$！）：
   $$
   v = (-1)^S \times \left(0 + \frac{M}{2^p}\right) \times 2^{1 - B}
   $$
   为什么要锁定在 $1 - B$ 而不是 $-B$？为了实现**渐进下溢（Gradual Underflow）**，让最小正规格化数 $2^{-126}$ 与最大非规格化数 $(1 - 2^{-23})\cdot 2^{-126}$ 之间平滑衔接，间隔恰好也是 $2^{-149}$，从而保证著名的工程不等式：对任意有限浮点数 $x, y$，只要不溢出，**$x - y = 0 \iff x = y$**。最小正非规格化单精度数为 $2^{-149} \approx 1.40 \times 10^{-45}$。
3. **带符号零（$E = 0, M = 0$）**：`+0.0`（`0x00000000`）与 `-0.0`（`0x80000000`），规范要求 `+0.0 == -0.0` 为真，但 `1.0 / -0.0 = -inf`。
4. **无穷大（$E = 2^k - 1, M = 0$）**：正负溢出的安全落点，如 `1.0 / 0.0 = +inf`。
5. **NaN（$E = 2^k - 1, M \ne 0$）**：如 `0.0 / 0.0` 或 `sqrt(-1.0)`，具有传染性，且 IEEE 754 规定 `NaN != NaN`。

### 手算拆解：`-13.625` 与 `0.1`

**算例一（精确可表示）**：把 `-13.625` 编码为 IEEE 754 `binary32`。
1. 符号为负：$S = 1$。
2. 整数部分 $13 = 8 + 4 + 1 = (1101)_2$。
3. 小数部分乘 2 取整：$0.625 \times 2 = 1.25 \to 1$；$0.25 \times 2 = 0.5 \to 0$；$0.5 \times 2 = 1.0 \to 1$。合起来 $13.625 = (1101.101)_2$。
4. 规格化：$1101.101_2 = 1.101101_2 \times 2^3$。
5. 阶码加偏置：$E = 3 + 127 = 130 = (1000\,0010)_2$。
6. 尾数去掉隐藏位 `1.` 并补足 23 位：$M = \texttt{10110100000000000000000}$。
7. 拼接全部 32 位：`1 10000010 10110100000000000000000`，按 4 位一组写成十六进制即 **`0xC15A0000`**。

```svg
<!-- caption: 图 1-1：IEEE 754 单精度（binary32）位域布局与 -13.625 编码拆解 -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="220" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="28" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">IEEE 754 binary32（float）：-13.625 = (-1)^1 × (1.101101)_2 × 2^(130-127)</text>

  <!-- Bit index ruler -->
  <text x="58" y="56" text-anchor="middle" font-size="11" fill="var(--svg-muted)" font-family="var(--font-mono)">31</text>
  <text x="90" y="56" text-anchor="middle" font-size="11" fill="var(--svg-muted)" font-family="var(--font-mono)">30</text>
  <text x="234" y="56" text-anchor="middle" font-size="11" fill="var(--svg-muted)" font-family="var(--font-mono)">23</text>
  <text x="268" y="56" text-anchor="middle" font-size="11" fill="var(--svg-muted)" font-family="var(--font-mono)">22</text>
  <text x="708" y="56" text-anchor="middle" font-size="11" fill="var(--svg-muted)" font-family="var(--font-mono)">0</text>

  <!-- S field (1 bit) -->
  <rect x="40" y="64" width="36" height="48" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="58" y="94" text-anchor="middle" font-size="18" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">1</text>

  <!-- E field (8 bits) -->
  <rect x="80" y="64" width="168" height="48" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="164" y="94" text-anchor="middle" font-size="16" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">1000 0010</text>

  <!-- M field (23 bits) -->
  <rect x="252" y="64" width="468" height="48" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="486" y="94" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">1011010 00000000 00000000</text>

  <!-- Brackets / Labels below -->
  <line x1="58" y1="116" x2="58" y2="132" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="58" y="149" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-rose)">符号 S (1b)</text>
  <text x="58" y="166" text-anchor="middle" font-size="11" fill="var(--svg-muted)">负数取 1</text>

  <line x1="164" y1="116" x2="164" y2="132" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="164" y="149" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">阶码 E (8b)</text>
  <text x="164" y="166" text-anchor="middle" font-size="11" fill="var(--svg-muted)">130 = 3 + 127 (偏置)</text>

  <line x1="486" y1="116" x2="486" y2="132" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="486" y="149" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">尾数 M (23b，省略隐藏前导 1.)</text>
  <text x="486" y="166" text-anchor="middle" font-size="11" fill="var(--svg-muted)">1 + 1/2 + 1/8 + 1/32 + 1/64 = 1.703125，乘 2^3 = 13.625</text>

  <!-- Hex grouping summary -->
  <rect x="190" y="180" width="380" height="28" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="199" text-anchor="middle" font-size="12" fill="var(--svg-ink)" font-family="var(--font-mono)">1100 0001 0101 1010 0000 0000 0000 0000  =  0xC15A0000</text>
</svg>
```

**算例二（无限循环与向偶数舍入）**：把十进制 `0.1` 转为二进制：

$$
0.1_{10} = (0.0\overline{0011})_2 = 1.10011001100110011001100\,1100\dots_2 \times 2^{-4}
$$

它是一个无限循环二进制小数。在 `binary32` 中，阶码 $E = -4 + 127 = 123 = \texttt{01111011}$。尾数第 23 位之后被截掉的残余部分为 `11001100...`，严格大于半个最低有效位（`1000...`），因此触发 IEEE 754 默认的**向最近偶数舍入（Round to Nearest, Ties to Even, RNE）**并向上进 1，尾数变成 `10011001100110011001101`，整串编码为 `0x3DCCCCCD`。其精确十进制真值为 `0.100000001490116119384765625`，引入了约 $+1.49 \times 10^{-9}$ 的表示误差。

为什么默认选用 RNE 而不是“四舍五入”？因为在恰好位于两个相邻可表示数的正中间（halfway tie）时，四舍五入总是朝远离零方向偏，长期累加会产生系统性正偏（drift）；而向偶数舍入保证一半向上、一半向下，期望偏置严格为零。

另一个反直觉但极其关键的事实是**浮点加法不满足结合律**：在 `binary32` 中，`(1e20f + (-1e20f)) + 1.0f = 1.0f`，但 `1e20f + (-1e20f + 1.0f) = 0.0f`！因为在 $10^{20}$ 量级上，相邻两个单精度浮点数的间距（ULP，Unit in the Last Place）高达 $2^{66-23} = 2^{43} \approx 8.8 \times 10^{12}$，加上的 `1.0f` 在对阶右移时直接被全部移出尾数窗口而蒸发。

> [!TIP]
> 在 `double`（`binary64`）中，`0.1` 是 `0x3FB999999999999A`，`0.2` 是 `0x3FC999999999999A`，两者相加后经 RNE 舍入为 `0x3FD3333333333334`（$0.3000000000000000444\dots$），而直接写下的 `0.3` 是 `0x3FD3333333333333`，所以 `0.1 + 0.2 == 0.3` 为**假**。有趣的是，在单精度 `float` 下，`float(0.1f + 0.2f)` 与 `0.3f` 恰好都舍入到 `0x3E99999A`，结果为**真**——千万别把这当成“float 更准”，纯粹是两次误差恰巧同向抵消了。

## CMOS 晶体管与组合逻辑门

整数与浮点运算归根结底要在硅片上由电压信号驱动。现代处理器采用 **CMOS（互补金属氧化物半导体）**工艺，把两种互补开关配对使用：

- **NMOS 管（下拉网络 PDN）**：栅极给**高电平（1）**时导通，把输出拉向地线 `GND`（0）；它善于传输强 `0`。
- **PMOS 管（上拉网络 PUN）**：栅极给**低电平（0）**时导通，把输出拉向电源 `VDD`（1）；它善于传输强 `1`。

把一个 PMOS 放在上方、一个 NMOS 放在下方，输入同时接到两个栅极，就构成最基础的 **CMOS 反相器（NOT 门）**：
- 输入 $A = 0$：PMOS 导通、NMOS 截止，输出 $Y$ 被拉高至 `VDD`（1）。
- 输入 $A = 1$：PMOS 截止、NMOS 导通，输出 $Y$ 被拉低至 `GND`（0）。
- 稳态下总有一个管子完全断开，从 `VDD` 到 `GND` 没有直流通路，这就是 CMOS **静态功耗极低**的物理秘密。

要构建两输入**与非门（NAND）**：上方两个 PMOS **并联**（只要任一输入为 0 就上拉输出为 1），下方两个 NMOS **串联**（只有两个输入同时为 1 才下拉输出为 0）。于是逻辑方程天然就是 $Y = \overline{A \cdot B}$。正因为 CMOS 拓扑天生带反相，**NAND 门只需 4 个晶体管**，而正逻辑的 AND 门反而要在 NAND 后再接一个反相器（共 6 个晶体管）！同理，**NOR 门**（PMOS 串联、NMOS 并联）也只需 4 个晶体管。

```svg
<!-- caption: 图 1-2：CMOS 反相器（NOT，2 管）与两输入与非门（NAND，4 管）开关拓扑 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="270" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>

  <!-- Left panel: Inverter -->
  <rect x="28" y="20" width="280" height="230" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="168" y="44" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">CMOS 反相器 (NOT): Y = Ā</text>

  <!-- VDD rail -->
  <line x1="128" y1="68" x2="208" y2="68" stroke="var(--svg-rose)" stroke-width="2.5"/>
  <text x="168" y="62" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">VDD (逻辑 1)</text>
  <!-- Wire down to PMOS -->
  <line x1="168" y1="68" x2="168" y2="88" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <!-- PMOS box -->
  <rect x="148" y="88" width="40" height="36" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="168" y="110" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">PMOS</text>
  <!-- Bubble on gate -->
  <circle cx="143" cy="106" r="4" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <!-- Wire to output node -->
  <line x1="168" y1="124" x2="168" y2="164" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <circle cx="168" cy="144" r="3.5" fill="var(--svg-accent)"/>
  <line x1="168" y1="144" x2="255" y2="144" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="268" y="148" font-size="13" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">Y</text>
  <!-- NMOS box -->
  <rect x="148" y="164" width="40" height="36" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="168" y="186" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">NMOS</text>
  <!-- Wire to GND -->
  <line x1="168" y1="200" x2="168" y2="218" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="150" y1="218" x2="186" y2="218" stroke="var(--svg-ink)" stroke-width="2.2"/>
  <line x1="156" y1="224" x2="180" y2="224" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="162" y1="230" x2="174" y2="230" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <text x="168" y="244" text-anchor="middle" font-size="11" fill="var(--svg-muted)">GND (逻辑 0)</text>
  <!-- Input A -->
  <line x1="88" y1="144" x2="112" y2="144" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="72" y="148" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">A</text>
  <polyline points="112,144 112,106 139,106" fill="none" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <polyline points="112,144 112,182 148,182" fill="none" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <circle cx="112" cy="144" r="3" fill="var(--svg-ink)"/>

  <!-- Right panel: 2-input NAND -->
  <rect x="332" y="20" width="400" height="230" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="532" y="44" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">两输入与非门 (NAND): Y = ¬(A·B)</text>

  <!-- VDD rail -->
  <line x1="460" y1="66" x2="604" y2="66" stroke="var(--svg-rose)" stroke-width="2.5"/>
  <text x="532" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">VDD (上拉网络: PMOS 并联)</text>
  <!-- Parallel branches -->
  <line x1="484" y1="66" x2="484" y2="82" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="580" y1="66" x2="580" y2="82" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <rect x="464" y="82" width="40" height="32" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="484" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">P(A)</text>
  <circle cx="459" cy="98" r="3.5" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.5"/>

  <rect x="560" y="82" width="40" height="32" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="580" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">P(B)</text>
  <circle cx="555" cy="98" r="3.5" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.5"/>

  <!-- Merge to Y -->
  <line x1="484" y1="114" x2="484" y2="132" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="580" y1="114" x2="580" y2="132" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="484" y1="132" x2="580" y2="132" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <circle cx="532" cy="132" r="3.5" fill="var(--svg-accent)"/>
  <line x1="532" y1="132" x2="664" y2="132" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="678" y="136" font-size="13" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">Y</text>

  <!-- Series NMOS -->
  <line x1="532" y1="132" x2="532" y2="146" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <rect x="512" y="146" width="40" height="28" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="532" y="164" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">N(A)</text>
  <line x1="532" y1="174" x2="532" y2="184" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <rect x="512" y="184" width="40" height="28" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="532" y="202" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">N(B)</text>
  <line x1="532" y1="212" x2="532" y2="224" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="514" y1="224" x2="550" y2="224" stroke="var(--svg-ink)" stroke-width="2.2"/>
  <line x1="520" y1="230" x2="544" y2="230" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="532" y="244" text-anchor="middle" font-size="11" fill="var(--svg-muted)">GND (下拉网络: NMOS 串联)</text>

  <!-- Labels for A & B inputs -->
  <line x1="398" y1="98" x2="455" y2="98" stroke="var(--svg-ink)" stroke-width="1.4" stroke-dasharray="3,2"/>
  <polyline points="424,98 424,160 512,160" fill="none" stroke="var(--svg-ink)" stroke-width="1.4" stroke-dasharray="3,2"/>
  <circle cx="424" cy="98" r="2.8" fill="var(--svg-ink)"/>
  <text x="383" y="102" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">A</text>

  <line x1="398" y1="198" x2="512" y2="198" stroke="var(--svg-ink)" stroke-width="1.4" stroke-dasharray="3,2"/>
  <polyline points="546,198 546,98 551,98" fill="none" stroke="var(--svg-ink)" stroke-width="1.4" stroke-dasharray="3,2"/>
  <text x="383" y="202" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)" font-family="var(--font-mono)">B</text>
  <text x="646" y="182" text-anchor="middle" font-size="11" fill="var(--svg-muted)">仅 A=1,B=1 时</text>
  <text x="646" y="198" text-anchor="middle" font-size="11" fill="var(--svg-muted)">Y 被下拉至 0</text>
</svg>
```

### 德摩根律与 NAND 的功能完备性

布尔代数中最实用的桥梁是**德摩根律（De Morgan's Laws）**：

$$
\overline{A \cdot B} = \overline{A} + \overline{B}, \qquad \overline{A + B} = \overline{A} \cdot \overline{B}
$$

仅用两输入 NAND 门就能拼出任意布尔函数（**功能完备性**）：
- **NOT**：$\mathrm{NAND}(A, A) = \overline{A \cdot A} = \overline{A}$。
- **AND**：$\mathrm{NAND}(\mathrm{NAND}(A, B), \mathrm{NAND}(A, B)) = \overline{\overline{A \cdot B}} = A \cdot B$。
- **OR**：先取反再与非，利用德摩根律得 $\mathrm{NAND}(\overline{A}, \overline{B}) = \overline{\overline{A} \cdot \overline{B}} = A + B$。

这意味着理论上整颗 CPU 都可以用同一种 4 管 NAND 门堆出来，硬件标准单元库（Standard Cell Library）的底层物理综合也正是大量依赖 NAND/NOR 与德摩根化简来压低晶体管数量和关键路径延迟。

## 从半加器到超前进位加法器（CLA）的延迟推导

### 半加器、全加器与行波进位瓶颈

**半加器（Half Adder, HA）**把两个 1 位比特相加，产生和 $S$ 与进位 $C$：$S = A \oplus B$，$C = A \cdot B$。因为没有接收低位进位 $C_{\mathrm{in}}$，它只能放在最低位。**全加器（Full Adder, FA）**加入 $C_{\mathrm{in}}$：

$$
S_i = A_i \oplus B_i \oplus C_i, \qquad C_{i+1} = A_i B_i + (A_i \oplus B_i) C_i
$$

如果把 32 个全加器首尾串联，就得到**行波进位加法器（Ripple-Carry Adder, RCA）**。每一级进位必须等上一级算完，就像多米诺骨牌。设每个基础门（AND/OR）延迟为 $1\tau$，XOR 延迟为 $2\tau$（或简化模型下每级全加器产生进位需 2 级门延迟 $2\tau$），则 $n$ 位 RCA 最坏延迟是：

$$
T_{\mathrm{RCA}}(n) = 2n\,\tau
$$

对 $n = 32$ 位，最坏情况（如 `0xFFFFFFFF + 1`）需要 $64\tau$，这在几 GHz 主频下完全不可接受。

### 超前进位加法器（CLA）的核心洞察

打破串行依赖的钥匙在于把全加器的进位公式改写为只依赖输入位 $(A_i, B_i)$ 的两个本地信号：

- **进位产生信号（Generate）**：$G_i = A_i \cdot B_i$（无论低位是否进位，本位一定产生进位 1）。
- **进位传播信号（Propagate）**：$P_i = A_i \oplus B_i$（有时也取 $P_i = A_i + B_i$，两者对进位等效；取 XOR 的好处是和位直接等于 $P_i \oplus C_i$，省一个门）。

于是 $C_{i+1} = G_i + P_i C_i$。神奇的是，我们可以**在时间零点把递归彻底展开**：

$$
\begin{aligned}
C_1 &= G_0 + P_0 C_0 \\
C_2 &= G_1 + P_1 G_0 + P_1 P_0 C_0 \\
C_3 &= G_2 + P_2 G_1 + P_2 P_1 G_0 + P_2 P_1 P_0 C_0 \\
C_4 &= G_3 + P_3 G_2 + P_3 P_2 G_1 + P_3 P_2 P_1 G_0 + P_3 P_2 P_1 P_0 C_0
\end{aligned}
$$

仔细观察等式右侧：所有 $G_i$ 和 $P_i$ 在第 1 级门延迟后**同时**就绪（各 1 级 AND/OR 或 XOR）；接着一个两级“与-或”阵列（SOP，积之和）在**恒定 2 级门延迟**内并行算出 $C_1, C_2, C_3, C_4$！根本不用等 $C_1$ 出来才能算 $C_2$！

```svg
<!-- caption: 图 1-3：4 位超前进位加法器（CLA）的 G/P 本地生成与并行进位网络 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="270" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">4 位超前进位加法器 (4-bit CLA)：进位链被展平为 O(1) 两级与或逻辑</text>

  <!-- Stage 1: Bit P/G generators (left to right: bit 3 to bit 0) -->
  <g font-family="var(--font-mono)" font-size="11.5">
    <!-- Bit 3 -->
    <rect x="64" y="48" width="110" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="119" y="66" text-anchor="middle" font-weight="700" fill="var(--svg-teal)">A3, B3 → PG</text>
    <text x="119" y="83" text-anchor="middle" fill="var(--svg-ink)">G3=A3·B3 P3=A3⊕B3</text>
    <!-- Bit 2 -->
    <rect x="210" y="48" width="110" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="265" y="66" text-anchor="middle" font-weight="700" fill="var(--svg-teal)">A2, B2 → PG</text>
    <text x="265" y="83" text-anchor="middle" fill="var(--svg-ink)">G2=A2·B2 P2=A2⊕B2</text>
    <!-- Bit 1 -->
    <rect x="356" y="48" width="110" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="411" y="66" text-anchor="middle" font-weight="700" fill="var(--svg-teal)">A1, B1 → PG</text>
    <text x="411" y="83" text-anchor="middle" fill="var(--svg-ink)">G1=A1·B1 P1=A1⊕B1</text>
    <!-- Bit 0 -->
    <rect x="502" y="48" width="110" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="557" y="66" text-anchor="middle" font-weight="700" fill="var(--svg-teal)">A0, B0 → PG</text>
    <text x="557" y="83" text-anchor="middle" fill="var(--svg-ink)">G0=A0·B0 P0=A0⊕B0</text>
  </g>

  <!-- Cin box -->
  <rect x="648" y="54" width="76" height="32" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="686" y="74" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">C0 (Cin)</text>

  <!-- Wires down into CLA network -->
  <line x1="119" y1="92" x2="119" y2="122" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="265" y1="92" x2="265" y2="122" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="411" y1="92" x2="411" y2="122" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="557" y1="92" x2="557" y2="122" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <polyline points="686,86 686,152 630,152" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>

  <!-- Stage 2: CLA Lookahead Logic block -->
  <rect x="52" y="122" width="578" height="62" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="341" y="146" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--svg-accent)">超前进位逻辑阵列 (CLA Logic：两级 AND-OR，延迟 2τ)</text>
  <text x="341" y="168" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)" font-family="var(--font-mono)">并行输出：C4, C3, C2, C1  以及组级信号  PG = P3·P2·P1·P0,  GG = G3+P3G2+P3P2G1+P3P2P1G0</text>

  <!-- Outputs from CLA -->
  <!-- C4 / PG / GG to left -->
  <line x1="52" y1="152" x2="18" y2="152" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="35" y="144" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">C4</text>
  <text x="686" y="176" text-anchor="middle" font-size="11" fill="var(--svg-muted)">级联至上层</text>
  <text x="686" y="191" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)" font-family="var(--font-mono)">PG, GG →</text>

  <!-- Stage 3: Sum XORs -->
  <line x1="119" y1="184" x2="119" y2="206" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <line x1="265" y1="184" x2="265" y2="206" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <line x1="411" y1="184" x2="411" y2="206" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <line x1="557" y1="184" x2="557" y2="206" stroke="var(--svg-accent)" stroke-width="1.6"/>

  <rect x="64" y="206" width="110" height="36" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="119" y="229" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">S3 = P3 ⊕ C3</text>
  <rect x="210" y="206" width="110" height="36" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="265" y="229" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">S2 = P2 ⊕ C2</text>
  <rect x="356" y="206" width="110" height="36" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="411" y="229" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">S1 = P1 ⊕ C1</text>
  <rect x="502" y="206" width="110" height="36" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="557" y="229" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">S0 = P0 ⊕ C0</text>

  <!-- Delay column -->
  <text x="720" y="74" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" opacity="0">.</text>
  <rect x="640" y="206" width="94" height="36" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="687" y="221" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">关键路径总计</text>
  <text x="687" y="236" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">≈ 4~5 τ</text>
</svg>
```

**扇入限制与分层 CLA**：为什么不直接把 32 位 CLA 全部展平？因为展开到 $C_{32}$ 时，最后一项需要一个 **33 输入 AND 门**和 **33 输入 OR 门**，CMOS 串联 33 个晶体管的寄生电容与延迟会直接爆炸（实际标准单元扇入一般不超过 4~5）。工程解法是**分组超前**：
1. 4 位为一个块，块内对外输出组传播 $P_G = P_3 P_2 P_1 P_0$ 和组产生 $G_G = G_3 + P_3 G_2 + P_3 P_2 G_1 + P_3 P_2 P_1 G_0$（与单元级 $P_i, G_i$ 形式完全同构！）。
2. 4 个 4 位块组成一个 16 位 CLA（延迟仅在块级增加 2 级门延迟）；用 2 个 16 位块或一层 8 组超前网络即可组成 32 位甚至 64 位加法器。
3. 在经典门延迟模型下（设 1 级基础门为 $1\tau$，$G/P$ 算 $1\tau$，组内/组间两级 AND-OR 各算 $2\tau$，最终求和 XOR 算 $1\tau$，总计约 $O(\log_4 n)$）：
   - 32 位 RCA 进位关键路径：$2 \times 32 = 64\tau$。
   - 32 位三级分层（4 → 16 → 32）CLA：$1\tau$（位 PG）+ $2\tau$（4 位组 PG）+ $2\tau$（组间进位）+ $2\tau$（块内进位）+ $1\tau$（求和，计入 XOR 约 $2\tau$）$\approx 8\sim 12\tau$，**提速约 5~8 倍**，这正是 ALU 能跑上 GHz 的底层密码。

## 动手验证：IEEE 754 解剖与 4 位 CLA C 语言仿真

下面这份零依赖 C 程序用 `memcpy` 安全地把浮点数比特重新解释为 `uint32_t`（避免违反 C 的严格别名规则 Strict Aliasing），逐位打印 `-13.625f`、`0.1f`、`0.2f` 与结合律失效现场，同时用位运算验证 4 位 CLA 逻辑网络与补码溢出公式：

```c
#include <stdio.h>
#include <stdint.h>
#include <string.h>

static void inspect_f32(const char *label, float x) {
    uint32_t u = 0;
    memcpy(&u, &x, sizeof(u));
    uint32_t s = (u >> 31) & 1u;
    uint32_t e = (u >> 23) & 0xFFu;
    uint32_t m = u & 0x7FFFFFu;
    printf("%-16s val=%-24.17g hex=0x%08X  S=%u E=%3u M=0x%06X\n",
           label, (double)x, u, s, e, m);
}

static void cla4_add(uint8_t a, uint8_t b, uint8_t cin) {
    uint8_t g[4], p[4], c[5];
    c[0] = cin & 1u;
    for (int i = 0; i < 4; i++) {
        uint8_t ai = (a >> i) & 1u;
        uint8_t bi = (b >> i) & 1u;
        g[i] = ai & bi;
        p[i] = ai ^ bi;
    }
    /* 并行超前进位公式：直接由 G/P 与 C0 展开 */
    c[1] = g[0] | (p[0] & c[0]);
    c[2] = g[1] | (p[1] & g[0]) | (p[1] & p[0] & c[0]);
    c[3] = g[2] | (p[2] & g[1]) | (p[2] & p[1] & g[0])
         | (p[2] & p[1] & p[0] & c[0]);
    c[4] = g[3] | (p[3] & g[2]) | (p[3] & p[2] & g[1])
         | (p[3] & p[2] & p[1] & g[0])
         | (p[3] & p[2] & p[1] & p[0] & c[0]);

    uint8_t sum = 0;
    for (int i = 0; i < 4; i++) {
        sum |= (uint8_t)((p[i] ^ c[i]) << i);
    }
    uint8_t ovf = c[3] ^ c[4]; /* 4 位补码溢出标志 V = C3 ^ C4 */
    printf("CLA4(%2u, %2u, cin=%u) => sum=%2u (signed %2d) cout=%u C3=%u V=%u\n",
           a, b, cin, sum, (int8_t)(sum << 4) >> 4, c[4], c[3], ovf);
}

int main(void) {
    puts("=== IEEE 754 binary32 拆解 ===");
    inspect_f32("-13.625f", -13.625f);
    inspect_f32("0.1f", 0.1f);
    inspect_f32("0.2f", 0.2f);
    inspect_f32("0.1f + 0.2f", 0.1f + 0.2f);
    inspect_f32("0.3f", 0.3f);
    inspect_f32("(1e20-1e20)+1", (1e20f + (-1e20f)) + 1.0f);
    inspect_f32("1e20+(-1e20+1)", 1e20f + (-1e20f + 1.0f));

    puts("\n=== 4 位 CLA 加法与补码溢出检验 ===");
    cla4_add(5, 6, 0);    /* +5 + (+6) = +11，4 位补码正溢出 */
    cla4_add(11, 10, 0);  /* -5 + (-6) = -11，4 位补码负溢出 */
    cla4_add(11, 7, 0);   /* -5 + (+7) = +2，无溢出 */
    cla4_add(15, 1, 0);   /* -1 + (+1) = 0，cout=1 但 V=0 */
    return 0;
}
```

编译运行（如 `gcc -O2 -Wall -Wextra ch01_demo.c -o ch01_demo && ./ch01_demo`）后的预期输出：

```text
=== IEEE 754 binary32 拆解 ===
-13.625f         val=-13.625                  hex=0xC15A0000  S=1 E=130 M=0x5A0000
0.1f             val=0.10000000149011612      hex=0x3DCCCCCD  S=0 E=123 M=0x4CCCCD
0.2f             val=0.20000000298023224      hex=0x3E4CCCCD  S=0 E=124 M=0x4CCCCD
0.1f + 0.2f      val=0.30000001192092896      hex=0x3E99999A  S=0 E=125 M=0x19999A
0.3f             val=0.30000001192092896      hex=0x3E99999A  S=0 E=125 M=0x19999A
(1e20-1e20)+1    val=1                        hex=0x3F800000  S=0 E=127 M=0x000000
1e20+(-1e20+1)   val=0                        hex=0x00000000  S=0 E=000 M=0x000000

=== 4 位 CLA 加法与补码溢出检验 ===
CLA4( 5,  6, cin=0) => sum=11 (signed -5) cout=0 C3=1 V=1
CLA4(11, 10, cin=0) => sum= 5 (signed  5) cout=1 C3=0 V=1
CLA4(11,  7, cin=0) => sum= 2 (signed  2) cout=1 C3=1 V=0
CLA4(15,  1, cin=0) => sum= 0 (signed  0) cout=1 C3=1 V=0
```

注意最后一行：`(-1) + 1 = 0` 产生了最高位进位 `cout = 1`（无符号意义下是 15+1=16 越界），但因为 $C_3 = 1$ 与 $C_4 = 1$ 相等，有符号溢出标志 $V = 0$。硬件正是借由区分 $C$（无符号进位/借位）和 $V$（有符号溢出），才能让同一套补码加法器同时服务 `int32_t` 与 `uint32_t`。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| `if (x < 0) x = -x;` 对 `INT_MIN` 仍返回负数 | 补码范围不对称，$-(-2^{n-1}) = 2^{n-1}$ 溢出回自身；在 C 中还属于**有符号溢出未定义行为（UB）** | 转 `uint32_t` 后再取补，或直接拦截 `INT_MIN` 边界 |
| 循环 `for (size_t i = n-1; i >= 0; i--)` 死循环 | 无符号数 `0u - 1u` 按模 $2^n$ 回绕为 `SIZE_MAX`，条件恒真 | 改用 `for (size_t i = n; i-- > 0; )` 或有符号下标 |
| 浮点比较 `if (a == b)` 偶尔失真，或 `NaN` 分支漏判 | `0.1` 等十进制小数二进制无限循环；IEEE 754 规定 `NaN != NaN` | 相对/绝对容差 `fabs(a-b) <= eps * fmax(1, fmax(fabs(a),fabs(b)))`，并用 `isnan()` 显式检测 |
| 大量小数累加到大总数上“加不动”（大数吃小数） | 对阶时小数尾数右移超过 $p+1$ 位直接丢失 | 采用 **Kahan 求和算法** 维护补偿项，或先按绝对值从小到大排序再累加 |
| 用 `union` 或 `*(uint32_t*)&f` 强转读取浮点位 | 违反 C/C++ Strict Aliasing 规则，`-O2` 可能误优化 | 始终使用 `memcpy`（现代编译器会优化为单条零开销寄存器传送） |

## 本章小结

- 补码本质是模 $2^n$ 同余环，唯一零编码、加减统一、符号扩展保值，溢出精确等价于 $V = C_{n-1} \oplus C_n$。
- IEEE 754 以“符号 + 移码指数 + 隐藏位尾数”编码实数，靠非规格化数锁死指数 $1 - B$ 实现渐进下溢，靠向偶数舍入消除系统偏置，但不满足结合律。
- CMOS 反相器靠互补开关消除稳态直流通路；4 管 NAND 天生反相且功能完备，德摩根律是任意布尔网表到 NAND/NOR 综合的桥梁。
- 超前进位加法器（CLA）通过 $G_i, P_i$ 把串行进位依赖展平为两级 AND-OR，再配合分层分组克服扇入限制，将加法延迟从 $O(n)$ 压至 $O(\log n)$。

有了逻辑门与高速加法器，下一章（第 2 章）我们将引入**反馈与时钟**，构建锁存器、边沿触发器、有限状态机，并亲手拼出能做加减比较的 32 位 ALU 与双读单写寄存器堆。

## 动手练习与思考题

**练习 1（补码与溢出）**：在 8 位补码下，手算 `(-75) - (+60)` 的完整二进制加法过程（转化为加法器执行的 $A + \overline{B} + 1$），并分别给出进位标志 $C_8$、次高位进位 $C_7$ 和有符号溢出标志 $V$。

<details>
<summary>参考答案与解题思路</summary>

1. 先写出 8 位补码：
   - $+75 = 64 + 8 + 2 + 1 = \texttt{0100\_1011}$，按位取反加一得 $-75 = \texttt{1011\_0101}$。
   - $+60 = 32 + 16 + 8 + 4 = \texttt{0011\_1100}$，按位取反得 $\overline{B} = \texttt{1100\_0011}$。
2. 硬件加法器计算 $A + \overline{B} + C_0$（其中 $C_0 = 1$）：
   - $\texttt{1011\_0101} + \texttt{1100\_0011} + 1$
   - 第 0~6 位相加：`011_0101 + 100_0011 + 1 = 111_1001`（无向第 7 位进位，因此 $C_7 = 0$）。
   - 第 7 位（符号位）相加：`1 + 1 + C_7(0) = 10`（写 `0`，输出 $C_8 = 1$）。
   - 结果为 `0111_1001`（十进制 $+121$）。
3. 核对数学真值：$-75 - 60 = -135 < -128$，确实越界！且 $-135 + 256 = +121$，完全吻合。
4. 溢出标志：$V = C_7 \oplus C_8 = 0 \oplus 1 = 1$，硬件准确报出负溢出。

</details>

**练习 2（IEEE 754 极值与精度）**：求 `binary32` 中紧邻 `1.0f` 右侧的下一个可表示数，以及 `8388608.0f`（$2^{23}$）与 `16777216.0f`（$2^{24}$）之间的相邻数间距（ULP）。据此解释为什么用 `float` 给一个游戏世界的秒数计时器每帧累加 `0.016f` 会在几天后彻底卡死。

<details>
<summary>参考答案与解题思路</summary>

1. `1.0f` 的阶码 $e = 0$（$E=127$），尾数全 0。紧邻右侧的数最低有效位 $b_0$ 变为 1，增量为 $2^{-23} \approx 1.192 \times 10^{-7}$（即 `1.0000001192092896f`）。
2. 在区间 $[2^{23}, 2^{24})$ 上，指数 $e = 23$，尾数最低有效位对应的真实间距为 $\mathrm{ULP} = 2^{23 - 23} = 2^0 = 1.0$！而在 $[2^{24}, 2^{25})$ 上，间距跳升到 $2.0$。
3. 当单精度秒表计数超过 $2^{24} \approx 1677$ 万秒（或者每帧累加 `0.016f` 只需在计数超过 $2^{23} \times 0.032 \approx 268{,}435$ 秒，即约 **3.1 天**！此时 $\mathrm{ULP} = 2^{18-23} = 0.03125$，`0.016f` 刚过半个 ULP 尚能进位；一旦超过 $2^{19} = 524{,}288$ 秒 ≈ **6.1 天**，$\mathrm{ULP} = 0.0625$，`0.016f` 小于半个 ULP，向最近偶数舍入后结果永远停在原值！）。
4. 工程修复：时间累积器永远用 `double` 或 64 位整数微秒/纳秒计数器（如 `uint64_t`）。

</details>

**练习 3（CMOS 与德摩根律）**：请用且仅用 2 输入 **NOR 门**构造 NOT、OR 和 AND 三个基本门（写出逻辑表达式），并说明为什么在串联管数相同的情况下，CMOS 标准单元库里 NAND 门通常比 NOR 门更快、面积更小。

<details>
<summary>参考答案与解题思路</summary>

1. 用 NOR 门（$\mathrm{NOR}(X,Y) = \overline{X+Y}$）实现：
   - **NOT**：$\mathrm{NOR}(A, A) = \overline{A+A} = \overline{A}$。
   - **OR**：$\mathrm{NOR}(\mathrm{NOR}(A, B), \mathrm{NOR}(A, B)) = \overline{\overline{A+B}} = A+B$。
   - **AND**：利用德摩根律，$\mathrm{NOR}(\overline{A}, \overline{B}) = \overline{\overline{A}+\overline{B}} = A \cdot B$。
2. 速度与面积原因：硅中**空穴（PMOS 载流子）迁移率只有电子（NMOS 载流子）的约 $1/2 \sim 1/3$**。NAND 门把慢速 PMOS 并联、快速 NMOS 串联，电阻小；NOR 门恰恰把慢速 PMOS 串联在上拉网络，为匹配上升/下降延迟，不得不把 PMOS 沟道宽度加粗 2~4 倍，导致面积更大、输入栅电容更高，开关更慢。

</details>

**练习 4（CLA 组级延迟扩展）**：如果将 4 位 CLA 模块视为一个黑盒，并扩展为 64 位三级超前进位加法器（第一级 16 个 4 位 CLA，第二级 4 个 4 位组级超前进位块，第三级 1 个顶层超前进位块）。在基础门延迟为 $\tau$、忽略连线电阻电容的理想模型下，请计算 $C_{64}$ 与 $S_{63}$ 所需的总门延迟，并与 64 位 RCA 对比。

<details>
<summary>参考答案与解题思路</summary>

沿最关键路径逐层累加（`G/P` 生成 $1\tau$，每个 CLA 两级 AND-OR 为 $2\tau$，求和 XOR 记 $1\tau$）：
1. 位级 $G_i, P_i$ 生成：$1\tau$。
2. 第一级 4 位 CLA 并行算出各 4 位组的 $(P_G, G_G)$：$+2\tau$（累计 $3\tau$）。
3. 第二级 16 位 CLA 并行算出各 16 位超组的 $(P_{GG}, G_{GG})$：$+2\tau$（累计 $5\tau$）。
4. 第三级顶层 CLA 算出 16 位边界进位 $C_{16}, C_{32}, C_{48}, C_{64}$：$+2\tau$（**$C_{64}$ 在 $7\tau$ 就绪**）。
5. 进位回填第二级，算出 4 位边界进位（如 $C_{60}$）：$+2\tau$（累计 $9\tau$）。
6. 进位回填第一级，算出位进位（如 $C_{63}$）：$+2\tau$（累计 $11\tau$）。
7. 最后 $S_{63} = P_{63} \oplus C_{63}$：$+1\tau$（累计 **$12\tau$**；若按 XOR 算 $2\tau$ 则为 $13\tau$）。

相比之下，64 位 RCA 进位串行延迟为 $2 \times 64 = 128\tau$，三级 CLA 把延迟压低了一个数量级（加速约 **10 倍**）。

</details>
