---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 1
series_title: 计算机系统原理
tags: [计算机系统, 补码, IEEE754]
title: 计算机系统原理 01 · 信息表示与位级运算艺术
summary: 从字节序、补码代数、整数溢出判定到 IEEE 754 浮点舍入与无分支位运算，彻底打通底层比特世界的编码规则与数值边界。
---

## 本章目标与前置知识

计算机内部没有“负数”“小数”或“字符”，只有一排排处于高电平或低电平的比特（Bit）。程序里几乎所有诡异的数值漏洞——`size_t` 回绕导致的缓冲区越界、`-2147483648` 取反仍然是负数、`0.1 + 0.2 != 0.3`、以及“大数吃小数”引发的财务与仿真误差——本质上都是人类数学直觉与有限比特编码规则错位的结果。

学完本章后，你应当能够：

- 准确判断大端序（Big-Endian）与小端序（Little-Endian）下任意多字节整数的逐字节内存排布，并写出跨平台安全的探测与转换代码。
- 熟练运用无符号编码 $B2U_w$ 与补码编码 $B2T_w$ 的代数定义，解释位级相同的转换、不对称取值范围，并严格证明符号扩展保持数值不变。
- 独立推导整数截断、补码加减溢出与乘法溢出的充要条件，写出不依赖未定义行为（Undefined Behavior）的溢出检测函数。
- 徒手将十进制小数编码为 IEEE 754 单精度 `float`，解释规格化、非规格化、无穷大与 `NaN` 四类区间以及向偶数舍入（Round-to-Even）的统计意义。
- 理解并实现位掩码操作、SWAR 并行汉明重量（Popcount）与无分支绝对值（Branchless Abs），同时清晰标注其在边界值上的失效条件。

**前置知识**：只需熟悉 C 语言的基本数据类型（`int`、`unsigned int`、`float`）、十六进制与二进制换算以及基础的高中指数运算。

## 字节序与信息的基本存储单位

现代通用计算机几乎都以**字节（Byte，8 bit）**作为最小可寻址内存单位。一块 64 位系统的虚拟内存可以被视作一个极其庞大的字节数组，每个字节都有唯一的整数索引，称为**地址（Address）**。当一个对象跨越多个字节时——例如 32 位 `uint32_t` 占 4 字节，64 位 `double` 占 8 字节——硬件必须约定两件事：该对象的地址取哪一个字节的地址，以及这些字节按什么顺序排列。

前一个问题的行业共识是统一的：多字节对象的地址是它所占字节中的**最小地址**。而后一个问题则分裂为两大阵营：

- **小端序（Little-Endian）**：最低有效字节（Least Significant Byte, LSB）存放在低地址，最高有效字节（Most Significant Byte, MSB）存放在高地址。x86-64、ARM（绝大多数现代 Linux/Windows/Android/iOS 配置）与 RISC-V 默认都采用小端序。
- **大端序（Big-Endian）**：最高有效字节存放在低地址，最低有效字节存放在高地址。这与人类从左到右书写十六进制数的习惯一致，因此 TCP/IP 协议栈中的**网络字节序（Network Byte Order）**规定统一使用大端序。

假设 32 位变量 `uint32_t x = 0x12345678` 存放在起始地址 `0x100` 处，其中 `0x12` 是最高有效字节，`0x78` 是最低有效字节。两种字节序在内存中的排布如下图所示：

```svg
<!-- caption: 图 1-1：32 位整数 0x12345678 在起始地址 0x100 处的两种字节序内存排布 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr1" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="254" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="34" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">变量 uint32_t x = 0x12345678（起始地址 0x100，高字节 0x12，低字节 0x78）</text>

  <!-- Address axis label -->
  <text x="200" y="64" text-anchor="middle" font-size="12" fill="var(--svg-muted)">0x100（低地址）</text>
  <text x="330" y="64" text-anchor="middle" font-size="12" fill="var(--svg-muted)">0x101</text>
  <text x="460" y="64" text-anchor="middle" font-size="12" fill="var(--svg-muted)">0x102</text>
  <text x="590" y="64" text-anchor="middle" font-size="12" fill="var(--svg-muted)">0x103（高地址）</text>
  <line x1="165" y1="74" x2="625" y2="74" stroke="var(--svg-muted)" stroke-width="1.2" marker-end="url(#arr1)"/>

  <!-- Little Endian Row -->
  <rect x="26" y="92" width="106" height="58" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="79" y="117" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-accent)">小端序</text>
  <text x="79" y="136" text-anchor="middle" font-size="11" fill="var(--svg-muted)">x86-64 / ARM</text>

  <rect x="148" y="92" width="104" height="58" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="200" y="121" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x78</text>
  <text x="200" y="139" text-anchor="middle" font-size="11" fill="var(--svg-green)">LSB 最低字节</text>

  <rect x="278" y="92" width="104" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="330" y="126" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x56</text>

  <rect x="408" y="92" width="104" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="460" y="126" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x34</text>

  <rect x="538" y="92" width="104" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="590" y="121" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x12</text>
  <text x="590" y="139" text-anchor="middle" font-size="11" fill="var(--svg-amber)">MSB 最高字节</text>

  <text x="695" y="125" text-anchor="middle" font-size="11" fill="var(--svg-muted)">小端地址递增</text>

  <!-- Big Endian Row -->
  <rect x="26" y="176" width="106" height="58" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="79" y="201" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-teal)">大端序</text>
  <text x="79" y="220" text-anchor="middle" font-size="11" fill="var(--svg-muted)">网络字节序</text>

  <rect x="148" y="176" width="104" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="200" y="205" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x12</text>
  <text x="200" y="223" text-anchor="middle" font-size="11" fill="var(--svg-amber)">MSB 最高字节</text>

  <rect x="278" y="176" width="104" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="330" y="210" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x34</text>

  <rect x="408" y="176" width="104" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="460" y="210" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x56</text>

  <rect x="538" y="176" width="104" height="58" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="590" y="205" text-anchor="middle" font-size="15" font-weight="600" fill="var(--svg-ink)">0x78</text>
  <text x="590" y="223" text-anchor="middle" font-size="11" fill="var(--svg-green)">LSB 最低字节</text>

  <text x="695" y="209" text-anchor="middle" font-size="11" fill="var(--svg-muted)">大端直观阅读</text>
</svg>
```

> [!NOTE]
> 字符串（如 `"12345"`）以及单字节数组在大小端机器上的字节顺序完全相同！字节序只影响**单个多字节数值对象内部**的字节排布，而不影响数组元素的先后顺序；同时它也不改变位运算（如 `x >> 4`）的逻辑语义——右移永远是向数值的最低位方向移动，硬件会自动处理内存字节重排。

为什么小端序在硬件上广受欢迎？一个经典工程原因是**类型截断无需修改指针地址**：把指向 32 位整数 `0x00000042` 的指针强转为 `uint8_t *` 并解引用，在小端机上直接读到低地址处的 `0x42`，而在大端机上会读到 `0x00`；此外，小端机器进行多精度加法时，也天然地从最低地址逐字节向高地址传播进位。

在编写网络协议或二进制文件解析器时，严禁直接通过 `*(uint32_t *)buf` 读取裸字节，而应使用 `htonl`/`ntohl`、`memcpy` 或显式移位拼装（例如 `(b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]`），后者既消除了字节序依赖，也避开了非对齐内存访问的未定义行为。

## 整数编码：无符号、补码与代数边界

给定字长 $w$ 的二进制位向量 $\vec{x} = [x_{w-1}, x_{w-2}, \dots, x_0]$（其中每位 $x_i \in \{0, 1\}$），它本身没有数值含义，含义完全取决于我们赋予每一位怎样的**权重函数**。

### 无符号编码与补码编码的严格定义

**无符号编码（Unsigned Encoding）** 将每一位都赋予正的 2 的幂权重：

$$
B2U_w(\vec{x}) = \sum_{i=0}^{w-1} x_i 2^i
$$

它的取值范围是 $[0, 2^w - 1]$，且该映射是双射（每个整数对应唯一位模式）。例如 $w = 4$ 时，`[1111]` 表示 $8+4+2+1=15$。

**补码编码（Two's Complement Encoding）** 则是现代 CPU 表示有符号整数的绝对标准。它仅仅改变了一个地方——把最高有效位（MSB）$x_{w-1}$ 的权重取为**负号** $-2^{w-1}$：

$$
B2T_w(\vec{x}) = -x_{w-1} 2^{w-1} + \sum_{i=0}^{w-2} x_i 2^i
$$

这个看似微小的改动，带来了三个极为深刻的代数推论：

1. **零有唯一表示**：只有全零向量 `[00...0]` 映射到 $0$，彻底消除了原码与反码中“$+0$ 与 $-0$”的冗余。
2. **范围不对称**：最小值为 $TMin_w = -2^{w-1}$（位模式 `100...0`），最大值为 $TMax_w = 2^{w-1} - 1$（位模式 `011...1`）。满足 $|TMin_w| = TMax_w + 1$。对 32 位 `int` 而言，范围是 $[-2147483648,\; 2147483647]$。
3. **加法器统一**：无符号加法与补码加法在硬件上共享**完全相同的一套二进制加法电路**！这正是补码击败原码和反码、统治所有现代 ALU 的根本原因。

### 位级不变的强转：T2U 与 U2T

在 C 语言中，把一个 `int` 强转为 `unsigned int`（相同位宽 $w$）并不会修改寄存器里的任何比特，只是把解读规则从 $B2T_w$ 切换为 $B2U_w$。对比两者公式，低 $w-1$ 位完全一致，唯一差异只在最高位 $x_{w-1}$：

$$
T2U_w(x) = B2U_w(T2B_w(x)) = x + x_{w-1} \cdot 2^w = \begin{cases} x + 2^w, & x < 0 \\ x, & x \ge 0 \end{cases}
$$

反过来，从无符号转补码：

$$
U2T_w(u) = B2T_w(U2B_w(u)) = u - u_{w-1} \cdot 2^w = \begin{cases} u, & u \le TMax_w \\ u - 2^w, & u > TMax_w \end{cases}
$$

以 $w = 32$ 为例，`-1` 的补码位模式是 `0xFFFFFFFF`，当作无符号数解释时就是 $2^{32} - 1 = 4294967295$。在 C 语言中，当二元运算符一侧是有符号数、另一侧是无符号数时，编译器会**隐式将有符号数强转为无符号数**。因此，表达式 `-1 < 0U` 的求值过程其实是 `4294967295U < 0U`，结果为**假（0）**！

### 截断、扩展与值保持证明

当我们在不同位宽的整数之间转换时，底层发生的是**扩展（Extension）**或**截断（Truncation）**。

**零扩展（Zero Extension）** 用于无符号数扩宽：在高位补 $0$，显然不改变求和结果。

**符号扩展（Sign Extension）** 用于补码数扩宽：从 $w$ 位扩到 $w+k$ 位时，在高位重复填充原最高位 $x_{w-1}$。为什么填符号位能严格保持补码值不变？我们可以用数学归纳法验证只需证明扩展 1 位（$w \to w+1$）不变即可：

$$
\begin{aligned}
B2T_{w+1}([x_{w-1}, x_{w-1}, x_{w-2}, \dots, x_0])
&= -x_{w-1} 2^w + x_{w-1} 2^{w-1} + \sum_{i=0}^{w-2} x_i 2^i \\
&= -x_{w-1} (2^w - 2^{w-1}) + \sum_{i=0}^{w-2} x_i 2^i \\
&= -x_{w-1} 2^{w-1} + \sum_{i=0}^{w-2} x_i 2^i = B2T_w(\vec{x})
\end{aligned}
$$

核心恒等式就是 $-2^w + 2^{w-1} = -2^{w-1}$。举例来说，16 位补码 `-12345` 的十六进制是 `0xCFC7`（最高位为 1），扩展为 32 位后变成 `0xFFFFCFC7`，值依然严格等于 `-12345`。

**截断（Truncation）** 则是直接丢弃高位，仅保留低 $k$ 位。对于无符号数相当于对 $2^k$ 取模：

$$
B2U_k([x_{k-1}, \dots, x_0]) = B2U_w(\vec{x}) \bmod 2^k
$$

对于补码数，则是先取模再按 $k$ 位补码重新解释：$U2T_k(B2U_w(\vec{x}) \bmod 2^k)$。例如 32 位 `int x = 53191`（`0x0000CFC7`）截断为 16 位 `short`，保留 `0xCFC7`，解释为无符号是 `53191`，解释为 16 位补码则是 $53191 - 65536 = -12345$。

### 补码加减溢出、乘法溢出与严格判定

两个 $w$ 位补码数相加，精确数学和 $x + y$ 落入 $[-2^w,\; 2^w - 2]$，比 $w$ 位补码可表示范围大了一倍。硬件上的模 $2^w$ 加法结果 $s = (x + y) \bmod_t 2^w$ 只有三种情形：

1. **正溢出**：$x > 0, y > 0$ 且 $s \le 0$（精确和 $\ge 2^{w-1}$，回绕到负数，如 `TMax + 1 == TMin`）。
2. **负溢出**：$x < 0, y < 0$ 且 $s \ge 0$（精确和 $< -2^{w-1}$，回绕到非负数，如 `TMin + (-1) == TMax`）。
3. **正常**：其余所有情况（异号相加永远不会溢出）。

> [!WARNING]
> 在 C 语言标准中，**有符号整数溢出属于未定义行为（UB）**。如果你写 `int s = x + y; if (x > 0 && y > 0 && s <= 0)`，激进的编译器（`-O2`/`-O3`）有权假设 `x + y` 永远不会溢出，从而把整个 `if` 判断优化掉！工程上检测补码溢出，必须转成**无符号运算**执行回绕，再把结果解释为补码（或直接用编译器内建函数 `__builtin_add_overflow`）。

再来看**补码取反**：对任意 $x \ne TMin_w$，$-x$ 的精确表示是 `~x + 1`；但对 $x = TMin_w$（`100...0`），按位取反得 `011...1`，加 1 后回绕成 `100...0`——即在模 $2^w$ 算术下 **`-TMin == TMin`**！这是无数 `abs(x)` 与比较器实现出错的根源。

最后来看**补码乘法溢出判定** `tmult_ok(int32_t x, int32_t y)`。两个 32 位补码数相乘的精确积最多占 64 位。

- **方法一（宽类型法，推荐）**：强制转换到 64 位 `int64_t p = (int64_t)x * y;`，判断 `p == (int32_t)p` 是否成立。简洁、无分支、绝对安全。
- **方法二（同位宽除法判定）**：设无符号回绕乘积截断回 `int32_t` 为 $p$。CSAPP 证明了如下充要条件：

$$
\text{不溢出} \iff (x = 0) \lor (p / x = y)
$$

让我们验证其证明核心。精确乘积可写为 $x \cdot y = p + t \cdot 2^w$（$t \in \mathbb{Z}$），且截断余数满足 $|r| < |x|$。当 $x \ne 0$ 时，设 $p = x \cdot q + r$（若 C 截断除法得 $q = p/x$），代入得 $x \cdot (y - q) = r - t \cdot 2^w$。若发生溢出，则 $t \ne 0$，由于 $p$ 是 $w$ 位补码数且 $|x| \le 2^{w-1}$，数学上必然有 $q \ne y$；反之若未溢出，则 $t = 0$，故 $p = x \cdot y$，从而 $p / x = y$ 且余数为 0。

```c
/* 安全的 32 位补码乘法溢出检测（避免有符号溢出 UB） */
static int tmult_ok_wide(int32_t x, int32_t y) {
    int64_t p = (int64_t)x * (int64_t)y;
    return p == (int32_t)p;
}

static int tmult_ok_div(int32_t x, int32_t y) {
    int32_t p = (int32_t)((uint32_t)x * (uint32_t)y);
    /* 注意：当 x == -1 且 y == INT32_MIN 时，p == INT32_MIN，
       p / (-1) 会触发硬件除溢出异常 SIGFPE！因此必须先判 x == 0 或直接判 y */
    if (x == 0 || y == 0) return 1;
    if (x == -1 && y == INT32_MIN) return 0;
    return (p / x) == y;
}
```

请格外留意 `tmult_ok_div` 中注释的那一行：当 `x = -1, y = INT32_MIN` 时，模截断积 `p` 仍为 `INT32_MIN`，而 `INT32_MIN / -1` 在 x86-64 上会直接触发 `SIGFPE` 崩溃！这也是工程上优先使用宽类型法或 `__builtin_mul_overflow` 的原因。

## IEEE 754 浮点数：科学计数法的二进制化身

固定点小数无法兼顾极大的天文尺度与极小的原子尺度，因此现代硬件采用 IEEE 754 二进制浮点标准，用类似科学计数法的格式编码实数：

$$
V = (-1)^s \times M \times 2^E
$$

其中 $s$ 是符号位（1 bit），$M$ 是尾数/有效数字（Significand），$E$ 是阶码（Exponent）。对于常用的 32 位单精度 `float` 和 64 位双精度 `double`，位宽分配如下：

| 格式 | 总位宽 | 符号位 $s$ | 阶码位 $k$（`exp`） | 尾数位 $n$（`frac`） | 偏置 $\text{Bias} = 2^{k-1}-1$ | 有效十进制数字 |
| --- | --- | --- | --- | --- | --- | --- |
| `float`（FP32） | 32 | 1 | 8 | 23 | 127 | 约 6～7 位 |
| `double`（FP64） | 64 | 1 | 11 | 52 | 1023 | 约 15～17 位 |
| `half`（FP16） | 16 | 1 | 5 | 10 | 15 | 约 3～4 位 |

### 三类编码与非规格化的平滑渐近零

根据阶码字段 `exp`（解释为无符号整数 $e$）的取值，IEEE 754 把所有比特模式划分为三大类：

1. **规格化数（Normalized，$1 \le e \le 2^k - 2$）**：
   阶码 $E = e - \text{Bias}$。尾数隐含前导 `1`，即 $M = 1 + f$（其中 $f = \text{frac} / 2^n$）。因为二进制科学计数法首位非零数字一定是 `1`，省去它白白赚回 1 位精度！对 `float` 而言，$E \in [-126, 127]$，最大正数是 $(2 - 2^{-23}) \times 2^{127} \approx 3.402823 \times 10^{38}$。
2. **非规格化数（Denormalized / Subnormal，$e = 0$）**：
   阶码固定为 $E = 1 - \text{Bias}$（而不是 $0 - \text{Bias}$！），且尾数不再隐含前导 `1`，而是 $M = f$。这样做实现了**渐近下溢（Gradual Underflow）**：最小非规格化正数是 $2^{-149} \approx 1.401 \times 10^{-45}$，最大非规格化数是 $(1 - 2^{-23}) \times 2^{-126}$，紧挨着最小规格化数 $1.0 \times 2^{-126}$，中间没有任何断崖式的空洞。同时 `exp=0, frac=0` 编码了 $+0.0$ 与 $-0.0$（取决于符号位 $s$）。
3. **特殊值（Special，$e = 2^k - 1$，全 1）**：
   当 `frac == 0` 时表示 $+\infty$ 或 $-\infty$（如 `1.0 / 0.0`）；当 `frac != 0` 时表示 `NaN`（Not a Number，如 `0.0 / 0.0` 或 $\sqrt{-1}$）。`NaN` 满足反直觉性质 **`x != x` 为真**。

下面这张矢量图展示了 `float` 的 32 位字段拆解，以及随着指数增大，可表示浮点数在数轴上间隙（ULP, Unit in the Last Place）逐段倍增的几何分布：

```svg
<!-- caption: 图 1-2：IEEE 754 单精度 float 的 32 位字段结构与数轴上的区间分布（非规格化均匀过渡到规格化间隙倍增） -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="744" height="269" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="33" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">IEEE 754 单精度浮点（float, 32 位）位布局：V = (-1)^s × M × 2^E</text>

  <!-- Bit field diagram -->
  <!-- Total width 680: x from 40 to 720. s: 1 bit (36px), exp: 8 bits (184px), frac: 23 bits (460px) -->
  <text x="58" y="57" text-anchor="middle" font-size="11" fill="var(--svg-muted)">31</text>
  <text x="150" y="57" text-anchor="middle" font-size="11" fill="var(--svg-muted)">30 · · · · · · · 23</text>
  <text x="490" y="57" text-anchor="middle" font-size="11" fill="var(--svg-muted)">22 · · · · · · · · · · · · · · · · · · · · · · · · 0</text>

  <rect x="40" y="64" width="36" height="48" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="58" y="90" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-rose)">s</text>
  <text x="58" y="106" text-anchor="middle" font-size="10" fill="var(--svg-muted)">1b</text>

  <rect x="80" y="64" width="180" height="48" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="170" y="88" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-accent)">exp（阶码字段）</text>
  <text x="170" y="105" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 bit, Bias = 127</text>

  <rect x="264" y="64" width="456" height="48" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="492" y="88" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-green)">frac（小数字段，规格化时隐含前导 1）</text>
  <text x="492" y="105" text-anchor="middle" font-size="10" fill="var(--svg-muted)">23 bit, 精度 2^-23</text>

  <!-- Example 12.375 -->
  <text x="58" y="131" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">0</text>
  <text x="170" y="131" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">10000010 (130)</text>
  <text x="492" y="131" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">10001100000000000000000   ⇒  12.375 = 0x41460000</text>

  <!-- Divider -->
  <line x1="40" y1="150" x2="720" y2="150" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>
  <text x="380" y="172" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">非负实数轴上的编码区间与间隙（ULP）变化示意图</text>

  <!-- Number line regions -->
  <rect x="40" y="188" width="160" height="40" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="120" y="206" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-amber)">非规格化数 (e=0)</text>
  <text x="120" y="221" text-anchor="middle" font-size="10" fill="var(--svg-muted)">M = 0.f, E = -126</text>

  <rect x="206" y="188" width="350" height="40" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="381" y="206" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">规格化数 (1 ≤ e ≤ 254)</text>
  <text x="381" y="221" text-anchor="middle" font-size="10" fill="var(--svg-muted)">M = 1.f, E = e - 127（每过一个 2^k，相邻点间距翻倍）</text>

  <rect x="562" y="188" width="76" height="40" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="600" y="206" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">+∞</text>
  <text x="600" y="221" text-anchor="middle" font-size="10" fill="var(--svg-muted)">f = 0</text>

  <rect x="644" y="188" width="76" height="40" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="682" y="206" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-rose)">NaN</text>
  <text x="682" y="221" text-anchor="middle" font-size="10" fill="var(--svg-muted)">f ≠ 0</text>

  <!-- Ticks showing increasing gap -->
  <line x1="40" y1="246" x2="556" y2="246" stroke="var(--svg-ink)" stroke-width="1.3"/>
  <!-- Denorm dense ticks -->
  <line x1="46" y1="240" x2="46" y2="252" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <line x1="66" y1="241" x2="66" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="86" y1="241" x2="86" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="106" y1="241" x2="106" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="126" y1="241" x2="126" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="146" y1="241" x2="146" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="166" y1="241" x2="166" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <line x1="186" y1="241" x2="186" y2="251" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <!-- Normalized widening ticks -->
  <line x1="206" y1="239" x2="206" y2="253" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <line x1="230" y1="241" x2="230" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="254" y1="241" x2="254" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="286" y1="241" x2="286" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="318" y1="241" x2="318" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="364" y1="241" x2="364" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="410" y1="241" x2="410" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="476" y1="241" x2="476" y2="251" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="546" y1="239" x2="546" y2="253" stroke="var(--svg-accent)" stroke-width="1.5"/>

  <text x="46" y="268" text-anchor="middle" font-size="10" fill="var(--svg-muted)">+0.0</text>
  <text x="206" y="268" text-anchor="middle" font-size="10" fill="var(--svg-muted)">2^-126</text>
  <text x="530" y="268" text-anchor="middle" font-size="10" fill="var(--svg-muted)">≈3.4×10^38</text>
  <text x="640" y="268" text-anchor="middle" font-size="10" fill="var(--svg-muted)">e = 255（全 1 保留）</text>
</svg>
```

### 手算算例：编码 `12.375` 与精度丢失真相

先算一个能**精确表示**的数：$12.375$。

1. 整数部分 $12 = 1100_2$，小数部分 $0.375 = \frac{3}{8} = 0.011_2$，合起来是 $1100.011_2$。
2. 规格化科学计数法：$1.100011_2 \times 2^3$，故 $s = 0$，$E = 3$。
3. 偏置阶码：$e = E + \text{Bias} = 3 + 127 = 130 = 10000010_2$。
4. 小数字段去掉隐含的 `1.`，右侧补零至 23 位：`10001100000000000000000`。
5. 拼接 32 位：`0 10000010 10001100000000000000000`，按 4 位分组即十六进制 **`0x41460000`**。

再看为什么 **`0.1f + 0.2f != 0.3f`**。十进制的 $0.1 = \frac{1}{10}$ 在二进制中是无限循环小数 $0.0001100110011\dots_2$，截断到 23 位尾数并舍入后：

- `0.1f` 实际存储为 `0x3dcccccd` $= 0.100000001490\dots$
- `0.2f` 实际存储为 `0x3e4ccccd` $= 0.200000002980\dots$
- 二者相加再舍入后为 `0x3e99999a` $= 0.300000011921\dots$

甚至连**加法结合律**在浮点世界都会失效！考虑 `1e20f + 1.0f - 1e20f`：`1e20f` 的阶码 $E = 66$（位模式 `0x60ad78ec`），其相邻两个可表示 `float` 之间的最小步长是 $2^{66-23} = 2^{43} \approx 8.8 \times 10^{12}$。此时加上 `1.0f` 连最低有效位的半个间距都够不着，对齐阶码后直接被舍入抹平，结果 `(1e20f + 1.0f) - 1e20f == 0.0f`！而 `1e20f - 1e20f + 1.0f == 1.0f`。

### 四种舍入模式与“向偶数舍入”

IEEE 754 定义了四种舍入模式：

| 舍入模式 | 规则简介 | 典型用途 |
| --- | --- | --- |
| **向偶数舍入（Round-to-Even，默认）** | 找最接近的可表示数；若恰好处于正中，选最低有效位为 `0`（偶数）的一侧 | 通用计算默认，消除长期累加的统计偏倚 |
| 向零舍入（Round-toward-Zero） | 直接截断尾数 | C 语言浮点强转整数 `(int)x` |
| 向下舍入（Round-down） | 向 $-\infty$ 方向取整 | 区间算术下界 |
| 向上舍入（Round-up） | 向 $+\infty$ 方向取整 | 区间算术上界 |

如果像小学“四舍五入”那样遇到 `.5` 总是向上进位，在一组包含大量 `.5` 的平均数计算中结果会被系统性地拉高。向偶数舍入把正中间的 `10.110`（尾数末位看作 `1`）进位到 `11.00`，把 `10.100`（末位为 `0`）舍去到 `10.10`，使进位与舍去概率长期各占一半。

> [!TIP]
> IEEE 754 有一个极其精巧的设计：如果把任意两个非负浮点数（非 NaN）的比特模式重新解释为**无符号整数**，它们的大小顺序与浮点数值顺序**完全一致**！这是因为符号位在最高位、阶码在高位且采用偏置无符号码、尾数在低位。这也是基数排序（Radix Sort）可以直接对浮点数做线性时间排序的原理。

## 经典位级运算艺术

理解了比特编码，我们就可以直接操控位模式，写出极其紧凑且避免分支预测失败的代码。

### 位掩码三板斧

给定无符号变量 `x` 和目标位索引 `k`（`0 <= k < 32`），最基本的掩码操作是：

- **置位（Set）**：`x |= (1U << k)`
- **清零（Clear）**：`x &= ~(1U << k)`
- **翻转（Toggle）**：`x ^= (1U << k)`
- **提取位域 `[lo, hi]`**：`(x >> lo) & ((1U << (hi - lo + 1)) - 1U)`

请务必写作 `1U << k` 而非 `1 << k`：当 `k == 31` 时，有符号 `1 << 31` 溢出进符号位，在 C 标准下是未定义行为！

### 汉明重量（Popcount）：从 Kernighan 法到 SWAR 并行

**汉明重量（Hamming Weight）** 指一个无符号整数的二进制表示中 `1` 的个数。最直观的逐位扫描需要固定 32 次循环；**Brian Kernighan 算法**利用了恒等式 `x & (x - 1)` 总是精确清除 `x` 最右侧的那个 `1`：循环次数等于 `1` 的个数而非位宽。

而如果你不想写任何循环，**SWAR（SIMD Within A Register）并行归约**把一个 32 位寄存器视作并行向量，用 5 步分治在常数时间内完成求和：

1. 每 2 位一组统计 `1` 的个数：原 2 位值 $2a + b$ 减去右移 1 位后的 $a$，正好等于 $a + b$！掩码是 `0x55555555`（`0101...`）。
2. 每 4 位一组将相邻两个 2 位计数相加：掩码 `0x33333333`（`0011...`）。
3. 每 8 位一组将相邻两个 4 位计数相加：此时每个字节的值在 `0..8` 之间，不会进位溢出，因此可以把掩码 `0x0F0F0F0F` 挪到加法之后。
4. 乘以 `0x01010101` 将四个字节的值累加到最高字节（因为总和 $\le 32 < 256$，字节间绝不会产生进位干扰），再右移 24 位取出结果！

> [!NOTE]
> 在现代 x86-64（支持 SSE4.2 / POPCNT）上，GCC/Clang 提供了 `__builtin_popcount(x)`，会直接编译为单条硬件指令 `popcnt`。学习 SWAR 的价值在于理解分治并行思维——在没有专用指令的 MCU 或 SIMD 字节变换里同样适用。

### 无分支绝对值（Branchless `abs`）与 `TMin` 陷阱

常规 `x < 0 ? -x : x` 若分支结果随机，可能触发 CPU 分支预测失败（第 4 章详述）。假设算术右移填符号位，定义掩码 `mask = x >> 31`：当 $x \ge 0$ 时 `mask = 0x00000000`；当 $x < 0$ 时 `mask = 0xFFFFFFFF`（即补码 $-1$）。于是：

$$
\text{babs}(x) = (x + \text{mask}) \oplus \text{mask}
$$

我们来验证两个分支：

- 若 $x \ge 0$：`(x + 0) ^ 0 == x`。
- 若 $x < 0$：`(x + (-1)) ^ (-1) == ~(x - 1) == -x`（因为补码恒等式 `-x == ~x + 1 == ~(x - 1)`）。

但必须记住：**对 `x = INT32_MIN (-2147483648)`**，`x + (-1)` 在模 $2^{32}$ 下回绕成 `0x7FFFFFFF`，再异或 `0xFFFFFFFF` 又回到 `0x80000000`（还是 `-2147483648`）！这与补码数学上不存在 $+2^{31}$ 的事实一致。而且严格按 C 标准，对负整数右移是实现定义行为，实际工程应使用无符号转换 `uint32_t ux = (uint32_t)x; uint32_t m = -(ux >> 31); return (int32_t)((ux + m) ^ m);`，彻底规避标准争议。

## 完整可运行 C 示例与验证输出

下面的程序完整演示字节序探测、补码与无符号转换、截断与扩展、安全的乘法溢出检查、IEEE 754 比特模式打印、浮点精度丢失、以及 SWAR `popcount` 和安全版无分支 `abs`。保存为 `bits_demo.c`，用 `gcc -std=c11 -O2 -Wall -Wextra bits_demo.c -o bits_demo && ./bits_demo` 编译运行：

```c
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <limits.h>

/* 1. 探测主机字节序（使用 uint8_t* 按字节检查低地址） */
static void print_bytes(const void *ptr, size_t len) {
    const uint8_t *b = (const uint8_t *)ptr;
    for (size_t i = 0; i < len; ++i) {
        printf("0x%02x%s", b[i], (i + 1 < len) ? " " : "");
    }
    printf("\n");
}

/* 2. 安全检测 32 位补码乘法溢出（宽类型法） */
static int tmult_ok_wide(int32_t x, int32_t y) {
    int64_t p = (int64_t)x * (int64_t)y;
    return p == (int32_t)p;
}

/* 3. 通过 memcpy 安全提取 float 的 IEEE 754 位模式，避免 strict aliasing UB */
static void print_float_bits(const char *label, float v) {
    uint32_t u = 0;
    memcpy(&u, &v, sizeof(u));
    uint32_t s = u >> 31;
    uint32_t e = (u >> 23) & 0xFFU;
    uint32_t f = u & 0x7FFFFFU;
    printf("%-10s = %14.9g | hex=0x%08x | s=%u e=%3u(E=%4d) f=0x%06x\n",
           label, (double)v, u, s, e, (e == 0) ? -126 : (int)e - 127, f);
}

/* 4. SWAR 无循环并行汉明重量（32 位 popcount） */
static unsigned popcount_swar(uint32_t x) {
    x = x - ((x >> 1) & 0x55555555U);
    x = (x & 0x33333333U) + ((x >> 2) & 0x33333333U);
    x = (x + (x >> 4)) & 0x0F0F0F0FU;
    return (x * 0x01010101U) >> 24;
}

/* 5. 标准合规的无分支绝对值（注：INT32_MIN 按模 2^32 回绕仍为 INT32_MIN） */
static int32_t branchless_abs(int32_t x) {
    uint32_t ux = (uint32_t)x;
    uint32_t mask = 0U - (ux >> 31); /* 非负得 0，负数得 0xFFFFFFFF */
    return (int32_t)((ux + mask) ^ mask);
}

int main(void) {
    uint32_t val = 0x12345678U;
    printf("[Endianness] 0x12345678 bytes: ");
    print_bytes(&val, sizeof(val));

    int32_t sx = -12345;
    int16_t trunc_s = (int16_t)53191;
    uint16_t trunc_u = (uint16_t)53191;
    printf("[Cast/Trunc] -1 as u32 = %u, 53191->i16 = %d, 53191->u16 = %u, -12345 hex16 = 0x%04x\n",
           (uint32_t)-1, trunc_s, trunc_u, (uint16_t)sx);

    printf("[tmult_ok]   50000 * 50000 -> %d (wrapped=%d)\n",
           tmult_ok_wide(50000, 50000), (int32_t)(50000U * 50000U));
    printf("[tmult_ok]   INT32_MIN * -1 -> %d\n",
           tmult_ok_wide(INT32_MIN, -1));

    printf("[IEEE 754]\n");
    print_float_bits("12.375f", 12.375f);
    print_float_bits("0.1f", 0.1f);
    print_float_bits("0.2f", 0.2f);
    print_float_bits("0.1f+0.2f", 0.1f + 0.2f);
    float big = 1e20f;
    printf("[FloatAssoc] (1e20f + 1.0f) - 1e20f = %.1f\n", (double)((big + 1.0f) - big));

    uint32_t samples[] = {0U, 0x12345678U, 0xDEADBEEFU, 0xFFFFFFFFU};
    for (size_t i = 0; i < 4; ++i) {
        printf("[Popcount]   0x%08x -> %u\n", samples[i], popcount_swar(samples[i]));
    }

    int32_t nums[] = {0, 42, -42, INT32_MAX, INT32_MIN};
    for (size_t i = 0; i < 5; ++i) {
        printf("[Branchless] abs(%11d) = %11d\n", nums[i], branchless_abs(nums[i]));
    }
    return 0;
}
```

在标准 x86-64 小端 Linux 环境下的预期输出如下：

```text
[Endianness] 0x12345678 bytes: 0x78 0x56 0x34 0x12
[Cast/Trunc] -1 as u32 = 4294967295, 53191->i16 = -12345, 53191->u16 = 53191, -12345 hex16 = 0xcfc7
[tmult_ok]   50000 * 50000 -> 0 (wrapped=-1794967296)
[tmult_ok]   INT32_MIN * -1 -> 0
[IEEE 754]
12.375f    =         12.375 | hex=0x41460000 | s=0 e=130(E=   3) f=0x460000
0.1f       =    0.100000001 | hex=0x3dcccccd | s=0 e=123(E=  -4) f=0x4ccccd
0.2f       =    0.200000003 | hex=0x3e4ccccd | s=0 e=124(E=  -3) f=0x4ccccd
0.1f+0.2f  =    0.300000012 | hex=0x3e99999a | s=0 e=124(E=  -3) f=0x19999a
[FloatAssoc] (1e20f + 1.0f) - 1e20f = 0.0
[Popcount]   0x00000000 -> 0
[Popcount]   0x12345678 -> 13
[Popcount]   0xdeadbeef -> 24
[Popcount]   0xffffffff -> 32
[Branchless] abs(          0) =           0
[Branchless] abs(         42) =          42
[Branchless] abs(        -42) =          42
[Branchless] abs( 2147483647) =  2147483647
[Branchless] abs(-2147483648) = -2147483648
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `if (i < strlen(s) - 1)` 当 `s` 为空串时死循环或越界 | `strlen` 返回无符号 `size_t`，`0 - 1` 回绕成 `SIZE_MAX`（$2^{64}-1$） | 改写为 `i + 1 < strlen(s)`，避免无符号减法下溢 |
| `-1 < 0U` 或 `sizeof(int) > -1` 求值为假 | C 隐式整数提升将有符号数强转为无符号数比较 | 避免有符号与无符号混比，开启 `-Wsign-compare` 告警 |
| `int32_t x = -2147483648;` 在旧版 C90/MSVC 发出告警或变成 `long` | `-2147483648` 被词法解析为负号作用于正字面量 `2147483648` | 使用 `<limits.h>` 中的 `INT32_MIN`（定义为 `(-2147483647 - 1)`） |
| `x << 32` 并没有得到 `0`，而是原值 `x` | 移位量 $\ge$ 类型位宽是 UB；x86-64 的 `shl` 只取移位量的低 5 位（模 32） | 移位前显式守卫 `if (k >= 32) return 0;` |
| `x ^= y; y ^= x; x ^= y;` 把两个变量全清零了 | 当 `x` 和 `y` 指向**同一内存地址**（别名）时，第一步 `x ^= x` 直接归零 | 永远优先用临时变量交换，现代编译器优化为零开销寄存器重命名 |
| 用 `a == b` 判断浮点数或未察觉 `NaN` 传染 | 二进制舍入误差，且 `NaN` 与任何值（包括自身）比较均为假 | 误差比较用 `fabs(a - b) <= eps`（或相对误差），判断 NaN 用 `isnan(x)` |

## 本章小结

本章完成了从物理电平到数值语义的第一次抽象跃迁：多字节对象遵循小端或大端字节序；补码通过赋予最高位负权重 $-2^{w-1}$，用同一套二进制加法器统一了有符号与无符号运算，代价是范围不对称与 `TMin` 取反等于自身的边界特例；IEEE 754 用符号、偏置阶码与隐含前导 `1` 的尾数编码实数，以非规格化数实现渐近下溢，并通过向偶数舍入降低长期误差；位掩码、SWAR 并行归约和无分支技法展示了直接操作比特表达力的极限。

下一章我们将站到这一堆比特的“执行者”视角——深入 **x86-64 指令集、16 个通用寄存器、System V 调用约定、递归栈帧与结构体内存对齐**，看 CPU 究竟如何把 C 语句翻译成一条条操控字节的机器指令。

## 动手练习与思考题

**练习 1**：已知某 16 位值在内存地址 `0x200` 和 `0x201` 处存放的字节分别是 `0xA2` 和 `0x8F`。假设该系统为**小端序**，请写出这个 16 位数值的十六进制表示、无符号十进制值、补码十进制值，以及将其符号扩展为 32 位 `int32_t` 后的十六进制表示。

<details>
<summary>参考答案与解题思路</summary>

1. 小端序下低地址存放最低有效字节（LSB），高地址存放最高有效字节（MSB），因此该 16 位数的十六进制表示是 **`0x8FA2`**。
2. 无符号值：
   $$
   8 \times 16^3 + 15 \times 16^2 + 10 \times 16^1 + 2 = 32768 + 3840 + 160 + 2 = 36770
   $$
3. 最高位 `0x8` 的二进制是 `1000`，符号位 $x_{15} = 1$，因此补码值为：
   $$
   U2T_{16}(36770) = 36770 - 2^{16} = 36770 - 65536 = -28766
   $$
4. 符号扩展到 32 位时，高 16 位全部复制原符号位 `1`，故结果为 **`0xFFFF8FA2`**。

</details>

**练习 2**：请徒手将十进制数 `12.625` 和 `-0.75` 编码为 IEEE 754 单精度 `float`，写出各自的 `s`、`exp`、`frac` 二进制字段及完整 8 位十六进制表示。

<details>
<summary>参考答案与解题思路</summary>

1. **`12.625`**：
   - $12 = 1100_2$，$0.625 = \frac{5}{8} = 0.101_2$，合并为 $1100.101_2 = 1.100101_2 \times 2^3$。
   - $s = 0$，$e = 3 + 127 = 130 = 10000010_2$。
   - `frac` 去掉前导 `1.` 后补零至 23 位：`10010100000000000000000`。
   - 组合得 `0 10000010 10010100000000000000000` $\Rightarrow$ **`0x414a0000`**。

2. **`-0.75`**：
   - $0.75 = \frac{3}{4} = 0.11_2 = 1.1_2 \times 2^{-1}$。
   - $s = 1$，$e = -1 + 127 = 126 = 01111110_2$。
   - `frac` 为 `10000000000000000000000`。
   - 组合得 `1 01111110 10000000000000000000000` $\Rightarrow$ **`0xbf400000`**。

</details>

**练习 3**：设计一个无分支函数 `int32_t sat_add(int32_t x, int32_t y)` 实现 **32 位补码饱和加法**：当发生正溢出时返回 `INT32_MAX`，发生负溢出时返回 `INT32_MIN`，未溢出时返回正常和。注意不能触发有符号溢出 UB！

<details>
<summary>参考答案与解题思路</summary>

先通过无符号加法获得回绕后的结果 `s`，再仅凭三个数的符号位（第 31 位）判断正溢出与负溢出：

- 正溢出：`(x >= 0) && (y >= 0) && (s < 0)`
- 负溢出：`(x < 0) && (y < 0) && (s >= 0)`

```c
#include <stdint.h>
#include <limits.h>

int32_t sat_add(int32_t x, int32_t y) {
    uint32_t ux = (uint32_t)x;
    uint32_t uy = (uint32_t)y;
    uint32_t us = ux + uy;
    /* 提取符号位（0 或 1），构造全 0 或全 1 的掩码 */
    uint32_t sig = 0x80000000U;
    uint32_t pos_over = ((~(ux | uy) & us) & sig) ? 0xFFFFFFFFU : 0U;
    uint32_t neg_over = ((ux & uy & ~us) & sig) ? 0xFFFFFFFFU : 0U;
    /* 也可写为 0U - (((~(ux | uy) & us) >> 31)) 做到严格零分支 */
    uint32_t res = (pos_over & (uint32_t)INT32_MAX)
                 | (neg_over & (uint32_t)INT32_MIN)
                 | (~(pos_over | neg_over) & us);
    return (int32_t)res;
}
```

代入测试：`sat_add(2000000000, 1000000000)` 返回 `2147483647`；`sat_add(-2000000000, -1000000000)` 返回 `-2147483648`。由于正溢出与负溢出互斥，三项掩码按位或彼此绝无干扰。

</details>

**练习 4**：假设某个自定义函数需要判断无符号整数 `uint32_t x` 是否恰好是 2 的幂（即 $1, 2, 4, \dots, 2^{31}$），很多人写成 `(x & (x - 1)) == 0`，它有什么漏洞？请写出修复版并解释 `x & (-x)` 的位级含义。

<details>
<summary>参考答案与解题思路</summary>

1. 漏洞：当 `x == 0` 时，`0 & 0xFFFFFFFF == 0`，会把 **`0` 误判为 2 的幂**！正确写法必须排除 0：`x != 0U && (x & (x - 1U)) == 0U`。
2. `x & (0U - x)`（即 `x & (-x)`）的含义是**仅保留 `x` 最低位的那个 `1`（isolate lowest set bit）**。原因是补码 `-x = ~x + 1`：假设 `x` 从右向左看有连续 $k$ 个 `0`、然后是一个 `1`、再往左是任意前缀 $P$；取反后得到 $\bar{P}01^k$，加 1 产生连续进位变成 $\bar{P}10^k$。与原值 $P10^k$ 按位与后，前缀 $P \land \bar{P} = 0$，低位全 0，唯有第 $k$ 位的 `1` 保留下来！这正是树状数组（Fenwick Tree）中经典的 `lowbit(x)` 操作。

</details>
