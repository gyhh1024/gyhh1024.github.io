---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 1
series_title: 计算机组成原理
tags: [计算机组成原理, 补码, IEEE754, CMOS, 超前进位加法器]
title: 计算机组成原理 01 · 信息表示、补码、IEEE 754 与逻辑门
summary: 用程序员视角讲透补码、IEEE 754 与逻辑门/加法器：手算位串、写 C/Python 验证、用 UBSan 与位域检查定位溢出和精度问题，附面试高频与 30 分钟实战任务。
---

## 本章目标与前置知识

计算机内部没有“负号”、没有“小数点”，也没有“加减乘除指令”的天然概念——物理世界里能稳定分辨的只有高电平与低电平两种电压状态。本系列从晶体管开关出发，逐层搭起一整台能够执行高级语言程序的现代 RISC-V 处理器与存储系统。这一章是整个系列的地基，也是离业务代码最近的一章：你写的每一个 `int`、`float`、时间戳、颜色通道、金额字段，最后都会落到这里讲的位模式和运算电路上。

学完本章，你应当能够：

- 判断一段整数运算在 C/C++、Java、C#、Rust、Go、Python 里会不会溢出、结果是回绕还是报错，并写出针对 `INT_MIN`、`SIZE_MAX`、无符号下标的边界测试。
- 独立把十进制数编码成 float/double 位串，也能把 `0xC15A0000` 这类十六进制反解成人话；能解释 `0.1 + 0.2`、浮点计时漂移、`NaN` 与 `±0.0`。
- 在金额、时间戳、计数器、图像/音频采样等真实场景里选对数值类型，并写出容差比较、Kahan 求和、整数微秒计时等修复代码。
- 看懂 CMOS/NAND 的工程取舍与 CLA 的关键路径，面试时能说清“为什么 NAND 更省管子”“为什么加法器延迟决定主频”。
- 拿到一个“数值不对”的线上问题，能用 UBSan、位域打印、最小复现和容差对比定位到溢出、精度损失或隐式类型提升。
- 跑通本章的 Python IEEE 754 体检脚本与 4 位 CLA 的 C 仿真，并能把它们改造成自己的排查工具。

**前置知识**：高中代数的二进制位权展开、基本布尔代数（与/或/非、德摩根律）、会用 C 或 Python 写循环并打印结果。位运算不熟也没关系，本章的代码都能直接复制运行，边跑边看即可。

## 程序员视角：这章用在哪

**后端、数据与交易系统**里，数值类型的坑比算法题更常出现在线上。订单金额如果直接写 `float`，对账时就会遇到 `0.1 + 0.2 != 0.3`；库存、点赞数、自增 ID 用 32 位整数，量一大就可能在边界处变成负数；时间戳用秒级 `int32` 会在 2038 年回绕，所以现代系统普遍用 `int64` 毫秒/微秒。更隐蔽的是前端与数据库之间的大整数：JSON 里的订单号一旦超过 JavaScript `Number` 能精确表示的 2 的 53 次方，浏览器就会悄悄改掉最后几位，通常要改成字符串传输。数据库里的金额字段则常用 `DECIMAL`/`NUMERIC`，或者以“分”为单位的 `BIGINT` 存储——这些选择背后都是本章的补码范围、浮点精度和类型宽度。

**客户端、图形、音视频、游戏与嵌入式**更是天天和位打交道的领域。图像像素常用 `uint8` 存 0~255 的通道值，HDR 渲染和线性空间用 `float32`，移动端 GPU 还会用 `float16`；音频 PCM 采样常见 `int16`，进入 DSP 后转成归一化的 `float32`；物理引擎里的坐标、速度、时间几乎都是 `float`，所以才会出现“计时器跑几天后每帧加 0.016 加不动”的经典事故。嵌入式里 ADC 是 12 位无符号、PWM 占空比是定标整数、传感器原始值带符号，协议帧字段的位宽和字节序都是硬约束。你以为在写业务，其实一直在和补码、补码范围、浮点舍入做交易。

**面试与线上排查**同样绕不开这一章：补码为什么能统一加减、`INT_MIN` 取负为什么是未定义行为、`0.1 + 0.2` 为什么不是 0.3、`float` 和 `double` 怎么选、NAND 为什么是标准单元库的万能砖、CLA 为什么比行波进位快，都是高频题。真正的排查也很“章法”：不是盯着数字猜，而是把位模式打出来、用 sanitizer 抓溢出、用 `%a` 看十六进制浮点、用容差比较代替 `==`。本章就是给你一把从 bit 到 bug 的放大镜。

- **真实工作场景**：订单金额与对账、计费、库存/计数器、时间戳、图像与音视频采样、游戏物理时间、嵌入式协议字段、JSON 大整数、缓存/分片哈希。
- **常见技术栈**：C/C++ 的 `int32_t`/`uint64_t`/`memcpy`、Python 的 `struct`/`numpy.float32`、JavaScript 的 `Number`/`BigInt`、SQL 的 `DECIMAL`、OpenCV 的 `uint8` 图像、音视频里的 `int16`/`float32` PCM。
- **面试关联**：补码与溢出判断、`0.1 + 0.2` 与 `NaN`、float/double 选择、NAND 与德摩根律、CLA 进位展开与关键路径、浮点结合律失效。
- **可以先跳过**：模 2 的 n 次方同余环的完整证明、CMOS 载流子迁移率与 33 输入门的扇入算账、CLA 延迟精确到 ps 的每一步；面试前或做硬件设计时再展开折叠块即可。
- **学完产出**：一个能解码 IEEE 754 位串、能复现计时器漂移的 30 行脚本，以及一份 4 位 CLA 的仿真输出。

## 为什么是二进制，以及性能衡量的第一把尺子

现代数字芯片的最小信息载体是 **MOSFET 晶体管**，它工作在饱和导通（低阻开关）或截止（高阻断路）两个极端状态时抗噪声裕度最高、静态功耗最低。如果改用十进制电位（比如把 0~1 V 切成 10 档），热噪声、串扰与电源纹波只需 0.06 V 就会让符号翻转。因此，计算机硬件坚定地选择了二进制位（bit）作为底层字母表，并用**位权展开**赋予一串比特以数值含义。

同样，在开启硬件微架构之旅前，先立下衡量一切硬件设计的 **CPU 铁三角公式**（后续第 4~6 章将反复使用）：

$$
T_{\mathrm{exec}} = \mathrm{IC} \times \mathrm{CPI} \times T_{\mathrm{clk}} = \frac{\mathrm{IC} \times \mathrm{CPI}}{f_{\mathrm{clk}}}
$$

其中 `IC` 是程序动态执行的指令总数（Instruction Count），`CPI` 是平均每条指令消耗的时钟周期数（Cycles Per Instruction），`T_clk` 是时钟周期，`f_clk = 1 / T_clk` 是主频。同时，**Amdahl 定律**提醒我们，任何局部优化的全局加速上限受限于不可优化部分：若程序中占比 `p` 的部分提速 `s` 倍，则总加速比为

$$
S_{\mathrm{total}} = \frac{1}{(1 - p) + \dfrac{p}{s}}
$$

这两条公式会在后面每一章以不同面貌出现。本章先聚焦最底层的地基：如何用 n 个比特表示整数和实数，以及如何用晶体管拼出第一个决定 `T_clk` 的关键算术部件——加法器。

<details>
<summary>数学推导（可选看）：位权展开、CPU 铁三角与 Amdahl 定律</summary>

**位权展开**：n 位无符号二进制串的数值就是各比特乘以其位权再求和：

$$
B = \sum_{i=0}^{n-1} b_i \cdot 2^i, \qquad b_i \in \{0, 1\}
$$

**CPU 铁三角**：程序总耗时等于“指令条数 × 每条指令平均周期数 × 每周期时长”。把每条指令平均耗时写成 `T_clk * CPI`，再乘以指令数：

$$
T_{\mathrm{exec}} = \mathrm{IC} \times \mathrm{CPI} \times T_{\mathrm{clk}} = \frac{\mathrm{IC} \times \mathrm{CPI}}{f_{\mathrm{clk}}}
$$

这条式子的工程含义是：想跑得快，只能分别动三件事——少执行指令（编译优化、算法）、降低每条指令的周期数（流水线、超标量）、缩短时钟周期（更深流水、更好的电路）。任何只提“主频高”的说法都不完整。

**Amdahl 定律**：设程序可优化部分占 `p`、该部分提速 `s` 倍，不可优化部分仍占 `1 - p`，则总加速比为：

$$
S_{\mathrm{total}} = \frac{1}{(1 - p) + \dfrac{p}{s}}
$$

当 `s` 趋于无穷大时，加速比上限是 `1 / (1 - p)`。例如 `p = 0.9`、`s = 10` 时总加速约 5.26 倍；把 `s` 继续提到 100，也只到约 9.17 倍。所以性能优化要先找占比最大的热点，而不是把某个只占 1% 的函数优化到极致。

</details>

## 整数编码：原码、反码、补码与模运算证明

### 原码与反码的历史困境

要用 n 位二进制数表示有符号整数，最直觉的方案是**原码（Sign-Magnitude）**：最高位 `b[n-1]` 当作符号位（0 正 1 负），其余 n-1 位表示绝对值。但它带来两个致命工程缺陷：第一，存在 `+0`（全 0）和 `-0`（最高位为 1、其余全 0）两种零，比较相等时必须特判；第二，做加法前要先比对符号和绝对值大小，再决定调用加法器还是减法器，硬件控制会变复杂。

**反码（One's Complement）**把负数的数值位按位取反（等价于模 `2^n - 1` 算术）。它让部分加减法靠“循环进位（end-around carry）”统一起来，但仍然保留了 `+0`（全 0）与 `-0`（全 1）两个零编码。

### 补码的模 2 的 n 次方同余环本质

**补码（Two's Complement）**一举消灭了双零和独立减法器。它的本质是把 n 位无符号整数空间映射到模 `2^n` 的剩余类环上，就像 12 小时的机械钟表：把指针从 3 点往回拨 4 小时（3 减 4），与往前拨 8 小时（3 加 8）停在同一个位置 11 点，因为 -4 与 8 在模 12 下同余。

在 n 位硬件加法器里，丢弃最高位进位天然就是在做模 `2^n` 运算。因此，`-x` 的表示就是 `~x + 1`（按位取反再加一）；而计算 `A - B` 时，硬件只需把 `B` 按位取反，并把加法器的最低位进位输入设为 1，即直接复用加法器算出 `A + ~B + 1`。这正是一句口诀“按位取反加一”的工程价值。

对 8 位来说，`-5 == ((~5) + 1) & 0xFF == 251`；对 32 位来说，`-5u == 0xFFFFFFFB`。CPU 里不需要一条独立的“减法电路”，只需要一个能做加法并丢弃最高位进位的加法器。

### 三个必须记住的性质

1. **唯一零与不对称表示范围**：只有全 0 对应数值 0；最小值为 `1000...0`，即 `-2^(n-1)`；最大值为 `0111...1`，即 `2^(n-1) - 1`。以 n = 8 为例，范围是 -128 到 127。`-(-128)` 会发生溢出并回到 -128 自身，因为 128 的 8 位编码仍是 `10000000`。C 里的 `INT_MIN` 就是这个边界。
2. **加减统一**：计算 `A - B` 时，硬件直接复用加法器算出 `A + ~B + 1`，不需要额外减法器；这也是为什么补码能让 ALU 面积和延迟都降下来。
3. **符号扩展保值性**：把 n 位补码扩展到 n+1 位时，只需复制符号位 `b[n-1]`；数值严格不变。同理，无符号数扩位则做**零扩展（Zero Extension）**，高位补 0。C 里把 `int8_t` 赋给 `int32_t` 走符号扩展，把 `uint8_t` 赋给 `uint32_t` 走零扩展，两类转换不能混。

> [!NOTE]
> 顺带一提，**移码（Excess-K / Biased Representation）**是把补码的符号位取反，等价于给真值加上固定偏置 `K`（例如 IEEE 754 指数域取 `K = 2^(e-1) - 1`）。它最大的好处是所有编码按无符号字典序排列后，恰好与真值的大小顺序一致，硬件比较两个浮点数的指数大小只需直接走无符号比较器。

### 算一算：4 位补码的 `5 + 6` 与 `(-5) + (-6)`

- `5 = 0101`，`6 = 0110`。逐位相加得和 `1011`（解释为补码是 -5），其中 `C3 = 1`（次高位 `1+1=10` 向符号位进位），`C4 = 0`（符号位 `0+0+1=01`）。于是 `V = C3 XOR C4 = 1`，硬件准确捕获正溢出。
- `-5 = 1011`，`-6 = 1010`。相加得 `1 0101`，舍弃 `C4 = 1` 后结果 `0101`（+5），次高位进位 `C3 = 0`，于是 `V = 0 XOR 1 = 1`，负溢出同样被精准捕获。

硬件用两个不同的标志区分“无符号越界”和“有符号越界”：进位标志 `C` 看最高位有没有进位，溢出标志 `V` 看符号位是否被两正相加得负或两负相加得正。C 语言里的 `-fwrapv`、Java 的 `int` 回绕、Rust 的 `wrapping_add` 都是在补码回绕这件事上做文章，但“溢出了”这个事实本身要靠 `V` 或语言运行时来发现。

**一个必须知道的细节**：有符号溢出在 C/C++ 里是**未定义行为（UB）**，不是“回绕”这么简单；编译器可以假设它不发生，进而做出让排查怀疑人生的优化。C/C++ 的无符号溢出则是定义良好的模 `2^n` 回绕。Java 的 `int` 定义为首补码回绕；C# 默认 `unchecked` 也回绕，`checked` 上下文会抛 `OverflowException`；Rust 调试构建溢出会 panic，发布构建默认回绕，可用 `wrapping_*` / `checked_*` / `overflowing_*` 明确意图；Go 的有符号整数溢出也是回绕；Python 的 `int` 是任意精度，但一旦交给 `numpy.int32` 或 C 扩展就可能被截断。

<details>
<summary>数学推导（可选看）：补码的模运算证明、符号扩展与溢出判定</summary>

**补码的模运算来源**：在模 `2^n` 的同余环里，加法器丢弃最高位进位 `C_n` 天然就是在做模 `2^n` 运算。对于任意正整数 `x`（范围 1 到 `2^(n-1)`），它在模 `2^n` 意义下的加法逆元就是：

$$
-x \equiv 2^n - x = (2^n - 1 - x) + 1 = \overline{x} + 1 \pmod{2^n}
$$

这就是“按位取反加一”口诀的代数来源。

**补码的负权定义**：一个 n 位补码比特串的数学定义只需给最高位赋予负权重 `-2^(n-1)`：

$$
\mathrm{B2T}_n(\vec{b}) = -b_{n-1} \cdot 2^{n-1} + \sum_{i=0}^{n-2} b_i \cdot 2^i
$$

**符号扩展保值性证明**：把 n 位补码 `b_{n-1}...b_0` 扩展到 n+1 位时，只需复制符号位 `b_{n-1}`。新增的最高两位的贡献为：

$$
-b_{n-1}\cdot 2^n + b_{n-1}\cdot 2^{n-1} = b_{n-1}\cdot(-2^n + 2^{n-1}) = -b_{n-1}\cdot 2^{n-1}
$$

正好等于原来最高位的贡献，因此数值严格不变。无符号扩充位时高位补 0，做的则是零扩展。

**溢出判定公式的证明**：有符号补码加法在且仅在“两正相加得负”或“两负相加得正”时发生溢出（一正一负相加绝不会越界）。设两操作数最高位（符号位）为 `a[n-1]`、`b[n-1]`，送入最高位的进位为 `C[n-1]`，最高位输出的进位为 `C[n]`，结果的符号位为 `s[n-1] = a[n-1] XOR b[n-1] XOR C[n-1]`。对 `(a[n-1], b[n-1], C[n-1])` 穷举所有溢出情形：

| 场景 | a[n-1] | b[n-1] | C[n-1] | s[n-1] | C[n] = maj(a,b,C) | C[n-1] XOR C[n] |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| 正+正→负（正溢出） | 0 | 0 | 1 | 1 | 0 | 1 XOR 0 = 1 |
| 正+正→正（正常） | 0 | 0 | 0 | 0 | 0 | 0 XOR 0 = 0 |
| 负+负→正（负溢出） | 1 | 1 | 0 | 0 | 1 | 0 XOR 1 = 1 |
| 负+负→负（正常） | 1 | 1 | 1 | 1 | 1 | 1 XOR 1 = 0 |
| 正+负（永不溢出） | 0 | 1 | c | 非 c | c | c XOR c = 0 |

于是得到：

$$
V = C_{n-1} \oplus C_n = (\overline{a_{n-1}}\,\overline{b_{n-1}}\,s_{n-1}) \lor (a_{n-1}\,b_{n-1}\,\overline{s_{n-1}})
$$

**移码的说明**：移码是把补码的符号位取反（等价于加偏置 `K`），所以指数域可以按无符号数直接比较大小；代价是加减法要额外处理偏置，因此它只用于指数这类“只需要排序和比较”的字段。

</details>

## IEEE 754 浮点数：把科学计数法塞进有限比特

定点数小数点位置固定，既表达不了电子质量（约 `9.1e-31 kg`），也装不下可观测宇宙直径（约 `8.8e26 m`）。**IEEE 754 标准**采用二进制科学计数法，将 32 位（`binary32` / C 的 `float`）或 64 位（`binary64` / `double`）切为符号位 S、阶码（偏置指数）E 和尾数（小数部分）M 三段：

| 格式 | 总位宽 | 符号位 S | 阶码 E | 偏置 Bias | 尾数 M | 有效十进制位数 | 机器精度 |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `binary32`（`float`） | 32 | 1 | 8 | 127 | 23 | 约 7.2 位 | 约 `1.19e-7` |
| `binary64`（`double`） | 64 | 1 | 11 | 1023 | 52 | 约 15.9 位 | 约 `2.22e-16` |

### 五类编码语义与渐进下溢

阶码 E 的全 0 和全 1 被保留用于特殊语义，构成 IEEE 754 极其精巧的分段设计（设阶码位宽 k、尾数位宽 p、偏置 B）：

1. **规格化数（Normalized）**：二进制科学计数法的小数点前必为 1，因此硬件省掉这个“**隐藏位（implicit leading 1）**”，白赚 1 bit 精度。数值写成 `(-1)^S × (1 + M/2^p) × 2^(E-B)`。单精度最大规格化数约 `3.40e38`，最小正规格化数约 `1.18e-38`。
2. **非规格化数（Subnormal / Denormal，E = 0，M 非 0）**：取消隐藏位 1，并把指数**锁死在 `1 - B`**（而不是 `0 - B`）。单精度最小正非规格化数约 `1.40e-45`。锁定在 `1 - B` 是为了实现**渐进下溢（Gradual Underflow）**：让最小正规格化数与最大非规格化数之间平滑衔接，从而保证工程上常用的性质——对任意有限浮点数 x、y，只要不溢出，`x - y == 0` 当且仅当 `x == y`。
3. **带符号零（E = 0，M = 0）**：`+0.0` 的位模式是 `0x00000000`，`-0.0` 是 `0x80000000`。规范要求 `+0.0 == -0.0` 为真，但 `1.0 / -0.0` 得到负无穷，符号位仍然有物理意义（例如 `atan2`、极限方向、保留舍入方向）。
4. **无穷大（E 全 1，M = 0）**：正负溢出的安全落点，例如在常见 IEEE 754 平台上 `1.0 / 0.0` 得到正无穷。
5. **NaN（E 全 1，M 非 0）**：例如 `0.0 / 0.0` 或 `sqrt(-1.0)`。NaN 有传染性（参与运算通常仍得 NaN），且 IEEE 754 规定 `NaN != NaN`；判断要用 `isnan()` / `math.isnan()`，不能写 `x == x` 之外的花活。

### 算一算：把 `-13.625` 编码成 `binary32`

1. 符号为负：S = 1。
2. 整数部分 `13 = 8 + 4 + 1`，即 `1101`。
3. 小数部分乘 2 取整：`0.625 × 2 = 1.25 → 1`；`0.25 × 2 = 0.5 → 0`；`0.5 × 2 = 1.0 → 1`。合起来 `13.625 = 1101.101`（二进制）。
4. 规格化：`1101.101 = 1.101101 × 2^3`。
5. 阶码加偏置：`E = 3 + 127 = 130`，即 `1000 0010`。
6. 尾数去掉隐藏位 `1.` 并补足 23 位：`10110100000000000000000`。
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

### 算一算：`0.1`、`0.1 + 0.2` 与结合律失效

十进制 `0.1` 转成二进制是无限循环小数 `0.0001100110011...`，单精度只能保留 23 位尾数，截掉的残余严格大于半个最低有效位，因此按 IEEE 754 默认的**向最近偶数舍入（Round to Nearest, Ties to Even, RNE）**向上进 1，尾数变成 `10011001100110011001101`，整串编码为 `0x3DCCCCCD`。它的精确十进制真值是 `0.100000001490116119384765625`，引入了约 `+1.49e-9` 的表示误差。

为什么默认用 RNE 而不是“四舍五入”？因为在恰好位于两个相邻可表示数正中间（halfway tie）时，四舍五入总是朝远离零方向偏，长期累加会产生系统性正偏（drift）；向偶数舍入保证一半向上、一半向下，期望偏置严格为零。

另一个反直觉但极其关键的事实是**浮点加法不满足结合律**：在 `binary32` 中，`(1e20f + (-1e20f)) + 1.0f = 1.0f`，但 `1e20f + (-1e20f + 1.0f) = 0.0f`。因为 `1e20` 量级上相邻两个单精度数的间距（ULP，Unit in the Last Place）高达 `2^43` 左右（约 `8.8e12`），加上的 `1.0f` 在对阶右移时直接被全部移出尾数窗口而蒸发。并行归约、`std::accumulate`、GPU 上的 float 求和因此可能和串行结果不同；做可复现实验或高精度统计时，要用 `double`、整数定点、Kahan 求和或固定归约顺序。

> [!TIP]
> 在 `double`（`binary64`）中，`0.1` 是 `0x3FB999999999999A`，`0.2` 是 `0x3FC999999999999A`，两者相加后经 RNE 舍入为 `0x3FD3333333333334`（约 `0.3000000000000000444`），而直接写下的 `0.3` 是 `0x3FD3333333333333`，所以 `0.1 + 0.2 == 0.3` 为**假**。有趣的是，在单精度 `float` 下，`0.1f + 0.2f` 与 `0.3f` 恰好都舍入到 `0x3E99999A`，结果为**真**——千万别把这当成“float 更准”，纯粹是两次误差恰巧同向抵消了。

**语言与栈的对应关系**：Python 的 `float` 是 C 的 `double`；NumPy 的 `float32` 才是单精度；JavaScript 的 `Number` 是双精度；Java 的 `float`/`double` 分别是 32/64 位；C 的 `float` 在常见平台也是 32 位，但标准只保证至少能表示到某个范围。做接口对齐、模型推理、GPU 计算时，`float32` 与 `double` 的差别往往就是精度 bug 的来源。

<details>
<summary>数学推导（可选看）：IEEE 754 编码公式、渐进下溢与舍入误差</summary>

**规格化数**（1 到 `2^k - 2`，k 为阶码位宽，p 为尾数位宽，B 为偏置）：

$$
v = (-1)^S \times \left(1 + \frac{M}{2^p}\right) \times 2^{E-B}
$$

单精度最大规格化数为 `(2 - 2^-23) × 2^127 ≈ 3.40e38`，最小正规格化数为 `2^-126 ≈ 1.18e-38`。

**非规格化数**（E = 0，M 非 0）：取消隐藏位 1，指数锁死在 `1 - B`：

$$
v = (-1)^S \times \left(0 + \frac{M}{2^p}\right) \times 2^{1-B}
$$

为什么锁定在 `1 - B` 而不是 `-B`？因为要让最小正规格化数 `2^-126` 与最大非规格化数 `(1 - 2^-23) × 2^-126` 之间平滑衔接，间隔恰好也是 `2^-149`。这样最小正非规格化数是 `2^-149 ≈ 1.40e-45`，任意两个相邻可表示数之间的间隔不会在 0 附近突然变成 0，从而保证“不溢出时 `x - y = 0` 当且仅当 `x = y`”。

**`0.1` 的二进制展开**：

$$
0.1_{10} = (0.0\overline{0011})_2 = 1.10011001100110011001100\,1100\dots_2 \times 2^{-4}
$$

在 `binary32` 中，阶码 `E = -4 + 127 = 123 = 01111011`。尾数第 23 位之后被截掉的残余部分为 `11001100...`，严格大于半个最低有效位（`1000...`），因此触发 RNE 并向上进 1，尾数变成 `10011001100110011001101`，整串编码为 `0x3DCCCCCD`，真值为 `0.100000001490116119384765625`，误差约 `+1.49e-9`。

**RNE 的偏置分析**：设待舍入的尾数残余恰好落在两个可表示数的正中间。若总是向远离零方向进位，正数累加会有系统正偏，负数累加会有系统负偏；向偶数舍入时，若最低保留位为 0 则舍弃、为 1 则进位，使两个方向各占一半，长期期望偏置为零。

**结合律失效的 ULP 算账**：`1e20` 的二进制阶码约为 66，单精度 ULP 为 `2^(66-23) = 2^43 ≈ 8.8e12`；`1.0` 相对于这个间距小于半个 ULP，因此在 `1e20 + 1.0` 时被舍掉，`(-1e20 + 1.0)` 仍等于 `-1e20`，再加 `1e20` 得到 0。反过来先算 `1e20 + (-1e20)` 得到 0，再加 `1.0` 得到 1。这就是结合律失效的完整账本。

</details>

## CMOS 晶体管与组合逻辑门

整数与浮点运算归根结底要在硅片上由电压信号驱动。现代处理器采用 **CMOS（互补金属氧化物半导体）**工艺，把两种互补开关配对使用：

- **NMOS 管（下拉网络 PDN）**：栅极给**高电平（1）**时导通，把输出拉向地线 `GND`（0）；它善于传输强 0。
- **PMOS 管（上拉网络 PUN）**：栅极给**低电平（0）**时导通，把输出拉向电源 `VDD`（1）；它善于传输强 1。

把一个 PMOS 放在上方、一个 NMOS 放在下方，输入同时接到两个栅极，就构成最基础的 **CMOS 反相器（NOT 门）**：输入为 0 时 PMOS 导通、NMOS 截止，输出被拉高到 1；输入为 1 时 PMOS 截止、NMOS 导通，输出被拉低到 0。稳态下总有一个管子完全断开，从 `VDD` 到 `GND` 没有直流通路，这就是 CMOS **静态功耗极低**的物理秘密。

要构建两输入**与非门（NAND）**：上方两个 PMOS **并联**（只要任一输入为 0 就上拉输出为 1），下方两个 NMOS **串联**（只有两个输入同时为 1 才下拉输出为 0）。于是逻辑方程天然就是“A 与 B 再取反”。正因为 CMOS 拓扑天生带反相，**NAND 门只需 4 个晶体管**，而正逻辑的 AND 门反而要在 NAND 后再接一个反相器（共 6 个晶体管）；同理，**NOR 门**（PMOS 串联、NMOS 并联）也只需 4 个晶体管。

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

- **NOT**：把两个输入并在一起，`NAND(A, A) = NOT A`。
- **AND**：把 NAND 的输出再反相，`NAND(NAND(A, B), NAND(A, B)) = A AND B`。
- **OR**：先取反再与非，利用德摩根律得 `NAND(NOT A, NOT B) = A OR B`。

这意味着理论上整颗 CPU 都可以用同一种 4 管 NAND 门堆出来，硬件标准单元库（Standard Cell Library）的底层物理综合也正是大量依赖 NAND/NOR 与德摩根化简来压低晶体管数量和关键路径延迟。这也是为什么数字 IC 面试里经常问“给你 NAND，怎么搭 XOR/加法器/多路选择器”：因为 NAND 是最贴近硅片的“通用积木”。

<details>
<summary>数学推导（可选看）：CMOS 开关网络、德摩根律与 NAND/NOR 的取舍</summary>

**开关网络**：CMOS 门的上拉网络由 PMOS 组成，输入为 0 时导通；下拉网络由 NMOS 组成，输入为 1 时导通。为了避免稳态直流通路，上下网络必须是互为对偶的串并联结构：

- 反相器：1 个 PMOS 上拉、1 个 NMOS 下拉，共 2 管。
- NAND：PMOS 并联（任一输入 0 即上拉）、NMOS 串联（两输入 1 才下拉），共 4 管。
- NOR：PMOS 串联、NMOS 并联，也是 4 管。
- AND = NAND + NOT，共 6 管；OR = NOR + NOT，共 6 管。

**德摩根律**：

$$
\overline{A \cdot B} = \overline{A} + \overline{B}, \qquad \overline{A + B} = \overline{A} \cdot \overline{B}
$$

**NAND 功能完备性**：

- NOT：$\mathrm{NAND}(A, A) = \overline{A \cdot A} = \overline{A}$。
- AND：$\mathrm{NAND}(\mathrm{NAND}(A, B), \mathrm{NAND}(A, B)) = \overline{\overline{A \cdot B}} = A \cdot B$。
- OR：$\mathrm{NAND}(\overline{A}, \overline{B}) = \overline{\overline{A} \cdot \overline{B}} = A + B$。

这三条已经覆盖了 NOT、AND、OR，而任意布尔函数都能写成与或式（SOP），所以 NAND 是功能完备的；NOR 同理。

**为什么标准单元库通常更偏爱 NAND**：硅中空穴（PMOS 载流子）的迁移率大约只有电子（NMOS 载流子）的 1/2 到 1/3。NAND 把较慢的 PMOS 并联、较快的 NMOS 串联；NOR 则把慢速 PMOS 串联在上拉网络，为了匹配上升/下降延迟，往往要把 PMOS 的沟道宽度加粗 2~4 倍。结果是同样 4 个管子，NOR 的面积更大、输入栅电容更高、开关也更慢。当然这只是一般规律，具体库会按工艺和驱动强度做取舍。

</details>

## 从半加器到超前进位加法器（CLA）的延迟推导

### 半加器、全加器与行波进位瓶颈

**半加器（Half Adder, HA）**把两个 1 位比特相加，产生和与进位：`S = A ^ B`，`C = A & B`。因为没有接收低位进位 `Cin`，它只能放在最低位。**全加器（Full Adder, FA）**加入 `Cin`：`S = A ^ B ^ Cin`，`Cout = (A & B) | ((A ^ B) & Cin)`。

如果把 32 个全加器首尾串联，就得到**行波进位加法器（Ripple-Carry Adder, RCA）**。每一级进位必须等上一级算完，就像多米诺骨牌。设每个基础门（AND/OR）延迟为 1 个门延迟（记作 `τ`），简化模型下每级全加器产生进位需 2 级门延迟，则 n 位 RCA 最坏延迟是 `2nτ`。对 n = 32 位，最坏情况（如 `0xFFFFFFFF + 1`）需要 `64τ`，这在几 GHz 主频下完全不可接受。

### 超前进位加法器（CLA）的核心洞察

打破串行依赖的钥匙在于把全加器的进位公式改写为只依赖输入位 `(A[i], B[i])` 的两个本地信号：

- **进位产生信号（Generate）**：`G[i] = A[i] & B[i]`（无论低位是否进位，本位一定产生进位 1）。
- **进位传播信号（Propagate）**：`P[i] = A[i] ^ B[i]`（有时也取 `A[i] | B[i]`，两者对进位等效；取异或的好处是和位直接等于 `P[i] ^ C[i]`，省一个门）。

于是有递推关系：

$$
C_{i+1} = G_i + P_i C_i
$$

神奇的是，我们可以**在时间零点把递归彻底展开**：`C1` 只依赖 `G0、P0、C0`；`C2` 只依赖 `G1、G0、P1、P0、C0`；`C3` 只依赖更低位……所有 `G[i]` 和 `P[i]` 在第 1 级门延迟后**同时**就绪（各 1 级 AND/OR 或 XOR）；接着一个两级“与-或”阵列（SOP，积之和）在**恒定 2 级门延迟**内并行算出 `C1` 到 `C4`，根本不用等 `C1` 出来才能算 `C2`。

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

### 算一算：4 位 CLA 计算 `5 + 6`

`A = 0101`，`B = 0110`，`C0 = 0`。先算 `G = A & B = 0100`（只有第 2 位产生进位），`P = A ^ B = 0011`。把它们代入展开式：`C1 = 0`，`C2 = 0`，`C3 = 1`（第 2 位产生进位并向上传播），`C4 = 0`。和位 `S[i] = P[i] ^ C[i]`，得到 `S = 1011`，即 4 位补码的 -5；溢出标志 `V = C3 ^ C4 = 1`，正确报出正溢出。这个例子会出现在下面的 C 程序输出里，你可以对照检查每一位。

### 扇入限制与分层 CLA

为什么不直接把 32 位 CLA 全部展平？因为展开到 `C32` 时，最后一项需要一个 **33 输入 AND 门**和 **33 输入 OR 门**，CMOS 串联 33 个晶体管的寄生电容与延迟会直接爆炸（实际标准单元扇入一般不超过 4~5）。工程解法是**分组超前**：

1. 4 位为一个块，块内对外输出组传播 `PG = P3 & P2 & P1 & P0` 和组产生 `GG = G3 | (P3 & G2) | (P3 & P2 & G1) | (P3 & P2 & P1 & G0)`（与单元级形式完全同构）。
2. 4 个 4 位块组成一个 16 位 CLA（延迟仅在块级增加 2 级门延迟）；用 2 个 16 位块或一层 8 组超前网络即可组成 32 位甚至 64 位加法器。
3. 在经典门延迟模型下（1 级基础门为 1τ，G/P 算 1τ，组内/组间两级 AND-OR 各算 2τ，最终求和 XOR 算 1τ，总计约 `O(log_4 n)`）：32 位 RCA 进位关键路径为 `64τ`，32 位三级分层（4 → 16 → 32）CLA 约 `8~12τ`，**提速约 5~8 倍**——这正是 ALU 能跑上 GHz 的底层密码。

<details>
<summary>数学推导（可选看）：RCA/CLA 进位展开、组级超前与延迟算账</summary>

**全加器方程**：

$$
S_i = A_i \oplus B_i \oplus C_i, \qquad C_{i+1} = A_i B_i + (A_i \oplus B_i) C_i
$$

**RCA 延迟**：设每个基础门延迟为 `τ`，XOR 为 `2τ`；简化模型下每级全加器产生进位需 2 级门延迟，n 位 RCA 最坏延迟为：

$$
T_{\mathrm{RCA}}(n) = 2n\,\tau
$$

**CLA 展开**：令 `G[i] = A[i]·B[i]`，`P[i] = A[i] XOR B[i]`，则 `C[i+1] = G[i] + P[i]·C[i]`。逐级展开：

$$
\begin{aligned}
C_1 &= G_0 + P_0 C_0 \\
C_2 &= G_1 + P_1 G_0 + P_1 P_0 C_0 \\
C_3 &= G_2 + P_2 G_1 + P_2 P_1 G_0 + P_2 P_1 P_0 C_0 \\
C_4 &= G_3 + P_3 G_2 + P_3 P_2 G_1 + P_3 P_2 P_1 G_0 + P_3 P_2 P_1 P_0 C_0
\end{aligned}
$$

所有 `G[i]`、`P[i]` 在第 1 级门延迟后同时就绪；每个 `C[i]` 都是“若干乘积项之和”，用两级 AND-OR 在恒定 2 级门延迟内并行算出。因此 4 位 CLA 的进位路径约 3 级门延迟，而 4 位 RCA 需要 8 级门延迟。

**组级信号**：把 4 个位看成一组，组传播和组产生与单元级同构：

$$
P_G = P_3 P_2 P_1 P_0, \qquad G_G = G_3 + P_3 G_2 + P_3 P_2 G_1 + P_3 P_2 P_1 G_0
$$

**32 位三级分层延迟**：位 PG 1τ + 4 位组 PG 2τ + 组间进位 2τ + 块内进位 2τ + 求和（XOR 约 1~2τ），约 `8~12τ`；与 RCA 的 `64τ` 相比提速 5~8 倍。这也是最早期的“用面积和布线换延迟”的经典权衡：CLA 的门数比 RCA 多得多，但关键路径从 `O(n)` 降到 `O(log n)`。

</details>

## 动手验证：IEEE 754 解剖与 4 位 CLA C 语言仿真

先跑一个不依赖第三方库的 Python 脚本，它用 `struct` 把 float 的位模式打出来，并演示 `binary32` 的非结合律。把它保存为 `ieee754_probe.py`：

```python
import struct

def f32(x):
    """把 Python 的 double 按 IEEE 754 单精度做一次舍入。"""
    return struct.unpack("<f", struct.pack("<f", x))[0]

def bits(x):
    return struct.unpack("<I", struct.pack("<f", f32(x)))[0]

def show(label, x):
    x = f32(x)
    u = bits(x)
    print(f"{label:22s} hex=0x{u:08X} S={(u >> 31) & 1} E={(u >> 23) & 0xFF:3d} "
          f"M=0x{u & 0x7FFFFF:06X} val={x!r}")

show("-13.625f", -13.625)
show("0.1f", 0.1)
show("0.2f", 0.2)
show("0.1f + 0.2f", f32(0.1) + f32(0.2))
show("0.3f", 0.3)

# 每一步都先舍入回 float32，才是在模拟单精度硬件
a, b, c = f32(1e20), f32(-1e20), f32(1.0)
show("(1e20-1e20)+1", f32(f32(a + b) + c))
show("1e20+(-1e20+1)", f32(a + f32(b + c)))

# 额外打印 float32 的 ULP：相邻可表示数的间距
print("ULP(1.0)  =", f32(1.0 + 2.0**-23) - 1.0)
print("ULP(2^23) =", f32(2.0**23 + 1.0) - 2.0**23)
print("ULP(2^24) =", f32(2.0**24 + 2.0) - 2.0**24)
```

预期输出：

```text
-13.625f               hex=0xC15A0000 S=1 E=130 M=0x5A0000 val=-13.625
0.1f                   hex=0x3DCCCCCD S=0 E=123 M=0x4CCCCD val=0.10000000149011612
0.2f                   hex=0x3E4CCCCD S=0 E=124 M=0x4CCCCD val=0.20000000298023224
0.1f + 0.2f            hex=0x3E99999A S=0 E=125 M=0x19999A val=0.30000001192092896
0.3f                   hex=0x3E99999A S=0 E=125 M=0x19999A val=0.30000001192092896
(1e20-1e20)+1          hex=0x3F800000 S=0 E=127 M=0x000000 val=1.0
1e20+(-1e20+1)         hex=0x00000000 S=0 E=  0 M=0x000000 val=0.0
ULP(1.0)  = 1.1920928955078125e-07
ULP(2^23) = 1.0
ULP(2^24) = 2.0
```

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

编译运行命令：

```bash
# Linux / macOS / WSL；Windows 下把输出文件名改成 ch01_demo.exe 即可
gcc -O2 -Wall -Wextra -std=c11 ch01_demo.c -o ch01_demo && ./ch01_demo
python3 ieee754_probe.py
```

C 程序的预期输出：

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

注意最后一行：`(-1) + 1 = 0` 产生了最高位进位 `cout = 1`（无符号意义下是 15 + 1 = 16 越界），但因为 `C3 = 1` 与 `C4 = 1` 相等，有符号溢出标志 `V = 0`。硬件正是借由区分 `C`（无符号进位/借位）和 `V`（有符号溢出），才能让同一套补码加法器同时服务 `int32_t` 与 `uint32_t`。C 语言里 `-fwrapv`、Java 里 `int` 的回绕、Rust 的 `wrapping_add` 都是在利用这种“模 2^n”语义，而“要不要报告溢出”则交给语言运行时或 `V` 标志。

## 面试高频与速查

**Q：为什么计算机用补码，而不是原码或反码？** A：原码/反码有 `+0` 和 `-0` 两个零，加减前还要比较符号和绝对值；补码把 n 位映射到模 `2^n` 环，唯一零、加减法统一成同一种加法器、符号扩展只需复制最高位，硬件最省。本质上“减去 B”就是“加上 B 的补数”。

**Q：补码加法怎么判断溢出？CF 和 OF 有什么区别？** A：无符号进位标志 `C` 看最高位有没有向外进位；有符号溢出标志 `V` 看“两正得负”或“两负得正”，等价于最高位进位与次高位进位异或。`0xFFFFFFFF + 1` 的 `C = 1`、`V = 0`（-1 + 1 = 0 没溢出）；`0x7FFFFFFF + 1` 的 `C = 0`、`V = 1`（正溢出）。

**Q：`abs(INT_MIN)` 或 `-INT_MIN` 为什么会出问题？** A：32 位补码范围是 `-2147483648` 到 `2147483647`，`-INT_MIN` 等于 `2147483648`，超出范围。C/C++ 里有符号溢出是 UB；Java 里会回绕回 `INT_MIN`；Rust 调试构建 panic；Go 回绕。工程上先判断边界，或转无符号/用更宽类型再取绝对值。

**Q：`0.1 + 0.2 != 0.3`，业务代码里怎么比较浮点？** A：不要写 `==`。用“绝对容差 + 相对容差”：`fabs(a - b) <= max(absTol, relTol * max(fabs(a), fabs(b)))`；Python 用 `math.isclose`，NumPy 用 `numpy.isclose`。金额别用浮点，改用整数分或 `Decimal`/`BigDecimal`。还要显式处理 `NaN` 与 `inf`。

**Q：float 和 double 怎么选？游戏里用 float 累加时间为什么几天后会卡死？** A：默认用 `double`；只有在明确知道精度够、且要省带宽/内存/算力时才用 `float`（图形、推理、大规模数组）。float 的 ULP 随数值指数增长：计时值到 2 的 19 次方秒（524288 秒）后，相邻可表示数间距是 0.0625，每帧加 0.016 会小于半个 ULP，RNE 后值不再变化。时间用整数微秒/纳秒计数器，或 `double` 并定期归零。

**Q：非规格化数有什么用？为什么有 `-0.0` 和 `NaN != NaN`？** A：非规格化数让 0 附近保持渐进下溢，避免两个不同很小的数相减突然变成 0；`-0.0` 保留符号信息，`1.0 / -0.0` 得到负无穷；`NaN` 是“无效运算”的传播标记，语义上不等于任何值（包括它自己），必须用 `isnan()` 判断。

**Q：为什么 NAND 比 AND/NOR 更受标准单元库欢迎？** A：CMOS 天生反相，反相器 2 管、NAND/NOR 4 管，而 AND/OR 要 NAND/NOR 再加一级反相器（6 管）。NAND 把慢速 PMOS 并联、快速 NMOS 串联；NOR 把慢速 PMOS 串联，为匹配上升/下降延迟要把 PMOS 加宽，面积和输入电容更大。加上 NAND 功能完备，所以综合库常以 NAND 为主力。

**Q：行波进位和超前进位差在哪？为什么 32 位加法器不直接全展平？** A：RCA 进位逐级串行，延迟随位宽线性增长（32 位约 64τ）；CLA 用 G/P 把进位写成积之和，恒定 2 级 AND-OR 并行算出进位，延迟降到对数级。全展平到 32 位需要 33 输入门，CMOS 串联太多管子会拖慢并吃面积，所以要 4 位分组、组间再超前，做 4 → 16 → 32 的分层。

**Q：浮点不满足结合律，对并行归约有什么影响？** A：`(a + b) + c` 与 `a + (b + c)` 结果可能不同，OpenMP、GPU、Spark、NumPy 的并行求和因为分组顺序不同，结果可能与串行版本有细微差异。需要可复现时用 `double`、固定归约顺序、Kahan/Neumaier 补偿求和，或整数定点；否则要接受容差范围内的差异并写进测试。

**Q：JSON 里的大整数为什么在 JS 里会变？** A：JavaScript 的 `Number` 是 IEEE 754 双精度，只能精确表示到 2 的 53 次方以内的整数；订单号、雪花 ID 超过这个范围后低位会被舍入。接口里用字符串传大整数，或在前端用 `BigInt` 解析/比较。

**一句话记住**：

- 补码就是模 `2^n`：减法等于加补数；无符号看 `C`，有符号看 `V`。
- 浮点数 = 符号 + 偏置指数 + 尾数；`float` 精度约 7 位，`double` 约 16 位。
- 比较浮点用容差，金额用整数或 `Decimal`，时间用整数计数。
- 位模式别肉眼猜，用 `memcpy`/`struct`/`%a` 打出来；类型转换先问“会不会溢出、会不会丢精度”。
- NAND 功能完备且 4 管，是标准单元库的万能砖；加法器关键路径是主频的物理下限。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| `if (x < 0) x = -x;` 对 `INT_MIN` 仍返回负数 | 补码范围不对称，`-(-2^(n-1)) = 2^(n-1)` 溢出回自身；在 C 中还属于**有符号溢出未定义行为（UB）** | 转 `uint32_t` 后再取补，或直接拦截 `INT_MIN` 边界 |
| 循环 `for (size_t i = n-1; i >= 0; i--)` 死循环 | 无符号数 `0u - 1u` 按模 `2^n` 回绕为 `SIZE_MAX`，条件恒真 | 改用 `for (size_t i = n; i-- > 0; )` 或有符号下标 |
| 浮点比较 `if (a == b)` 偶尔失真，或 `NaN` 分支漏判 | `0.1` 等十进制小数二进制无限循环；IEEE 754 规定 `NaN != NaN` | 相对/绝对容差 `fabs(a-b) <= eps * fmax(1, fmax(fabs(a),fabs(b)))`，并用 `isnan()` 显式检测 |
| 大量小数累加到大总数上“加不动”（大数吃小数） | 对阶时小数尾数右移超过 `p+1` 位直接丢失；ULP 随数值指数增长 | 用 **Kahan 求和算法** 维护补偿项，或先按绝对值从小到大排序再累加；金额用整数 |
| 用 `union` 或 `*(uint32_t*)&f` 强转读取浮点位 | 违反 C/C++ Strict Aliasing 规则，`-O2` 可能误优化 | 始终使用 `memcpy`（现代编译器会优化为单条零开销寄存器传送）；C++20 可用 `std::bit_cast` |
| 跨语言移植后负数除法/取模结果对不上 | C/C++ 的 `/` 向零截断，Python 的 `//` 向下取整；`-7 / 2` 在 C 中是 -3，Python 是 -4；取模符号也随之不同 | 先明确“向零”还是“向下”语义，必要时用 `trunc`/`floor` 显式写清；测试用负数用例 |
| 混合 `int` 与 `size_t` 比较时负数被当成巨大正数 | 算术转换把有符号 `int` 提升为无符号，`i < v.size()` 中 `-1` 变成 `SIZE_MAX` | 打开 `-Wsign-compare`，统一用同一类型下标；遍历用范围 for 或反向迭代器模式 |
| 游戏/模拟器计时器跑几天后卡死或时间跳变 | 用 `float` 累加小步长，ULP 随计时值增大，步长小于半个 ULP 后被舍掉；或跨帧累加导致漂移 | 用 `int64` 纳秒/微秒计数 + 单调时钟；需要浮点时用 `double`，或定期把相对时间归零 |
| 订单号/用户 ID 在 JS 里末尾几位被改 | JSON 数字走双精度，超过 2 的 53 次方无法精确表示 | 大整数用字符串传输，前端用 `BigInt` 或专用库解析；服务端按字符串比较 |
| UBSan 没报错但结果确实不对 | 未定义行为只在执行到的路径上被捕获；或者 bug 是逻辑/精度问题而非 UB | 配合断言、边界用例、位域打印和最小复现；开启更多告警（`-Wconversion`、`-Wsign-conversion`） |

### 排错命令与定位步骤

1. **抓有符号溢出 UB**：用 UBSan 重新编译并运行，先确认是不是“编译器优化后行为变了”。命令：`gcc -O1 -g -fsanitize=undefined -fno-sanitize-recover=all ch01_demo.c -o ch01_ubsan && ./ch01_ubsan`。典型报错会指出 `runtime error: signed integer overflow` 以及行号；注意 UBSan 只检查实际执行到的路径，单测要覆盖 `INT_MIN`、`INT_MAX` 和 0。
2. **把位模式打出来**：不要只打印十进制值。C 里用 `printf("%a\n", 0.1f)` 看十六进制浮点表示，或用上面的 `memcpy` 检查器；Python 里用 `struct.unpack`；想看 double 的位可以用 `struct.pack('>d', x).hex()`。先确认“值到底是不是你以为的那个位串”。
3. **打开隐式转换告警**：`gcc -O2 -Wall -Wextra -Wconversion -Wsign-conversion -fsyntax-only your.c`，重点看 `int` 与 `size_t`、`int` 与 `unsigned` 的混合比较和窄化赋值；这类告警经常直接指向负数被提升成无符号的 bug。
4. **复现精度问题时缩小规模**：用本章 `ieee754_probe.py` 逐步打印每一帧的 `f32` 结果和相邻差值，定位“从哪一帧开始增量不再等于预期”。如果是累加误差，把同一批数据分别用 `float32`、`double`、Kahan 求和跑一遍，看误差随规模的变化。
5. **线上/嵌入式加监控指标**：给计数器记录“期望值 vs 实际值”的差值、浮点累加值的 `ULP` 或相邻帧增量、以及 `NaN`/`inf` 出现的次数；一旦增量持续为 0，基本可以判定是“步长小于半个 ULP”的浮点饱和，而不是业务逻辑没触发。

### 工程实践建议

- **金额与计费**：用整数“分/厘”或 `Decimal`/`BigDecimal`，不要用 `float`/`double` 做货币运算；需要百分比、税率时明确舍入规则（银行家舍入还是四舍五入）并写单测。
- **时间与计时**：用单调时钟（`clock_gettime(CLOCK_MONOTONIC)`、`std::chrono::steady_clock`、`performance.now()` 这类）和整数单位；不要用浮点秒数无限累加。跨进程/跨机时间戳用 `int64` 毫秒或微秒。
- **比较策略**：浮点比较优先用相对容差，必要时叠加绝对容差；对 `NaN`、`inf`、`-0.0` 写专门用例。单测里不要断言“恰好等于”，除非你验证过精确可表示。
- **类型边界**：在公共接口处做范围校验；内部计数尽量用 `uint64_t`；涉及负数时统一用有符号类型再转；打开 `-Wconversion`、`-Wsign-conversion` 和 UBSan，别依赖“回绕”这种未定义行为。
- **位操作与序列化**：跨平台读写二进制用显式字节序和 `memcpy`；C++20 用 `std::bit_cast`，Rust 用 `f32::to_bits()`/`f32::from_bits()`，Python 用 `struct`；不要在 C/C++ 里用 `union` 做类型双关。
- **性能与精度取舍**：GPU/推理/图像可以用 `float32` 甚至 `float16`，但要清楚 ULP 和累加误差；并行归约、长时间积分、金融统计优先 `double` 或定点，并用 Kahan 补偿。

## 实战小任务

**任务：给 IEEE 754 做一张“体检卡”，并定位 float32 计时器在哪一步停住（约 20–30 分钟）**

**目标**：写一个 40 行左右的 Python 脚本，输入十进制数就能输出 S/E/M 三段、分类（规格化/非规格化/零/无穷/NaN）和特定位模式；然后回答“0.016 每帧累加，计时值到多少会加不动”。

**步骤**：

1. 新建 `ieee_check.py`，先写 `f32()`、`bits()` 与 `decode()`，跑通下面的骨架：

```python
import struct

def f32(x):
    return struct.unpack("<f", struct.pack("<f", x))[0]

def bits(x):
    return struct.unpack("<I", struct.pack("<f", f32(x)))[0]

def decode(x):
    u = bits(x)
    s, e, m = (u >> 31) & 1, (u >> 23) & 0xFF, u & 0x7FFFFF
    if e == 0xFF:
        kind = "NaN" if m else ("-inf" if s else "+inf")
    elif e == 0:
        kind = "zero" if m == 0 else "subnormal"
    else:
        kind = "normal"
    return u, s, e, m, kind

for x in [-13.625, 0.1, 0.2, 2.0**-149, 3.4e38, float("inf"), float("nan")]:
    u, s, e, m, kind = decode(x)
    print(f"{x!r:>15} -> 0x{u:08X} S={s} E={e:3d} M=0x{m:06X} {kind}")
```

2. 加上 ULP 观察与“加不动”实验：

```python
print("ULP(1.0)  =", f32(1.0 + 2.0**-23) - 1.0)
print("ULP(2^23) =", f32(2.0**23 + 1.0) - 2.0**23)
print("ULP(2^24) =", f32(2.0**24 + 2.0) - 2.0**24)

for t in (2.0**18, 2.0**19, 2.0**20):
    before, after = f32(t), f32(t + 0.016)
    delta = after - before
    print(f"t={before:>10.0f}  delta={delta:.5f}  {'卡死' if after == before else '仍在走'}")
```

3. 运行 `python3 ieee_check.py`，对照下面的预期输出。

**预期输出**（节选，浮点 `repr` 可能因 Python 版本略有格式差异）：

```text
       -13.625 -> 0xC15A0000 S=1 E=130 M=0x5A0000 normal
          0.1 -> 0x3DCCCCCD S=0 E=123 M=0x4CCCCD normal
          0.2 -> 0x3E4CCCCD S=0 E=124 M=0x4CCCCD normal
1.401298464324817e-45 -> 0x00000001 S=0 E=  0 M=0x000001 subnormal
        3.4e+38 -> 0x7F7FC99E S=0 E=254 M=0x7FC99E normal
          inf -> 0x7F800000 S=0 E=255 M=0x000000 +inf
          nan -> 0x7FC00000 S=0 E=255 M=0x400000 NaN
ULP(1.0)  = 1.1920928955078125e-07
ULP(2^23) = 1.0
ULP(2^24) = 2.0
t=    262144  delta=0.03125  仍在走
t=    524288  delta=0.00000  卡死
t=   1048576  delta=0.00000  卡死
```

**验收标准**：

- `-13.625` 必须输出 `0xC15A0000`，`0.1` 必须输出 `0x3DCCCCCD`，`2.0**-149` 必须被识别为 `subnormal`，`nan` 必须被识别为 `NaN`。
- 能解释为什么 `ULP(2^23) = 1.0` 而 `ULP(2^24) = 2.0`：指数每加 1，尾数最低位代表的实际间距翻倍；到 `2^19` 秒后 `0.016` 小于半个 ULP，所以加法停止改变结果。
- 把“0.016 每帧、60fps”换算成实际运行时间，说出为什么“计时器读数停在约 6 天”不等于“实际跑了 6 天”（读数在 2^18 到 2^19 区间已经按 0.03125 的步长走了，实际帧数约 2500 万帧、约 4.9 天；不同帧率按比例换算）。

**可选扩展**：

- 用 `numpy.float32` 对 100 万个数做累加，与 `float64`、Kahan 求和对比误差；把结果写进一张小表。
- 给解码器加一个“ULP 距离”函数：给定两个 float，计算它们之间隔了多少个可表示数。
- 用 C 写一个 `for` 循环真的累加 0.016f 到 2^20 秒，观察日志里从哪一帧开始增量突变（C 里跑 2500 万次循环通常不到 1 秒）。

## 本章小结

- **补码是模 `2^n` 的算术**：唯一零、加减统一、符号扩展保值；`C` 管无符号进位，`V` 管有符号溢出。C/C++ 的有符号溢出是 UB，Java/Rust/Go/C# 各有自己的回绕或检查策略，写跨语言代码时要明确语义。
- **IEEE 754 用“符号 + 偏置指数 + 隐藏位尾数”编码实数**：注意规格化/非规格化/±0/inf/NaN 五类语义；RNE 降低长期偏置，但浮点加法不满足结合律，ULP 随指数增长。
- **数值类型要跟业务走**：金额用整数分或 `Decimal`，时间用整数计数器，浮点比较用容差；不要用 `==` 比较浮点，也不要用 `float` 无限累加时间。
- **位模式要打出来看**：`memcpy`/`struct`/`%a`/`std::bit_cast`/`f32::to_bits`，配合 UBSan 和 `-Wconversion`，比盯着十进制值猜快得多。
- **CMOS 与 NAND**：互补开关消除稳态直流通路，4 管 NAND 天生反相且功能完备，是标准单元库的“万能砖”。
- **加法器延迟是主频的物理下限**：RCA 延迟随位宽线性增长，CLA 用 G/P 展开把进位链压到对数级，再靠 4 位分组解决扇入；这就是 ALU 能上 GHz 的原因。

有了逻辑门与高速加法器，下一章（第 2 章）我们将引入**反馈与时钟**，构建锁存器、边沿触发器、有限状态机，并亲手拼出能做加减比较的 32 位 ALU 与双读单写寄存器堆。

## 动手练习与思考题

**练习 1（补码与溢出）**：在 8 位补码下，手算 `(-75) - (+60)` 的完整二进制加法过程（转化为加法器执行的 `A + ~B + 1`），并分别给出进位标志 `C8`、次高位进位 `C7` 和有符号溢出标志 `V`。

<details>
<summary>参考答案与解题思路</summary>

1. 先写出 8 位补码：
   - `+75 = 64 + 8 + 2 + 1 = 0100_1011`，按位取反加一得 `-75 = 1011_0101`。
   - `+60 = 32 + 16 + 8 + 4 = 0011_1100`，按位取反得 `~B = 1100_0011`。
2. 硬件加法器计算 `A + ~B + 1`（最低位进位 `C0 = 1`）：
   - `1011_0101 + 1100_0011 + 1`。
   - 第 0~6 位相加：`011_0101 + 100_0011 + 1 = 111_1001`，没有向第 7 位进位，因此 `C7 = 0`。
   - 第 7 位（符号位）相加：`1 + 1 + C7(0) = 10`，写 `0`，输出 `C8 = 1`。
   - 结果为 `0111_1001`（十进制 +121）。
3. 核对数学真值：`-75 - 60 = -135`，小于 -128，确实越界；而 `-135 + 256 = +121`，完全吻合。
4. 溢出标志：`V = C7 XOR C8 = 0 XOR 1 = 1`，硬件准确报出负溢出。

</details>

**练习 2（IEEE 754 极值与精度）**：求 `binary32` 中紧邻 `1.0f` 右侧的下一个可表示数，以及 `8388608.0f`（2 的 23 次方）与 `16777216.0f`（2 的 24 次方）之间的相邻数间距（ULP）。据此解释为什么用 `float` 给游戏世界计时器每帧累加 `0.016f` 会在几天后停住。

<details>
<summary>参考答案与解题思路</summary>

1. `1.0f` 的阶码 `E = 127`（真实指数 0），尾数全 0。紧邻右侧的数最低有效位变为 1，增量为 `2^-23 ≈ 1.192e-7`，即 `1.0000001192092896f`。
2. 在区间 `[2^23, 2^24)` 上，真实指数为 23，尾数最低有效位对应的间距为 `2^(23-23) = 1.0`；在 `[2^24, 2^25)` 上，间距跳升到 `2.0`。
3. 计时器的阈值：当计时值进入 `[2^19, 2^20)`，即 `524288` 秒（约 6.07 天的读数）之后，ULP 为 `2^(19-23) = 0.0625`，而 `0.016 < 0.0625 / 2 = 0.03125`，向最近偶数舍入后 `t + 0.016` 仍等于 `t`，计时器读数停住。在这之前，`t` 进入 `[2^14, 2^15)` 后每帧增量约为 `0.015625`，进入 `[2^18, 2^19)` 后每帧增量变为 `0.03125`。
4. 按 60fps 估算：从 0 走到 `2^18` 秒约需 1678 万帧，再从 `2^18` 走到 `2^19` 秒约需 839 万帧，合计约 2517 万帧，约 4.9 天；所以“读数约 6 天”和“实际运行天数”不是同一个量，关键是看帧数和每帧实际增量。
5. 工程修复：时间累积器用 `int64` 纳秒/微秒计数器，或 `double` 并在合适时机归零；不要用 `float` 无限累加小步长。

</details>

**练习 3（CMOS 与德摩根律）**：请用且仅用 2 输入 **NOR 门**构造 NOT、OR 和 AND 三个基本门（写出逻辑表达式），并说明为什么在串联管数相同的情况下，CMOS 标准单元库里 NAND 门通常比 NOR 门更快、面积更小。

<details>
<summary>参考答案与解题思路</summary>

1. 用 NOR 门（`NOR(X, Y) = NOT(X OR Y)`）实现：
   - **NOT**：`NOR(A, A) = NOT(A OR A) = NOT A`。
   - **OR**：`NOR(NOR(A, B), NOR(A, B)) = NOT(NOT(A OR B)) = A OR B`。
   - **AND**：利用德摩根律，`NOR(NOT A, NOT B) = NOT(NOT A OR NOT B) = A AND B`。
2. 速度与面积原因：硅中**空穴（PMOS 载流子）迁移率只有电子（NMOS 载流子）的约 1/2~1/3**。NAND 门把慢速 PMOS 并联、快速 NMOS 串联，电阻小；NOR 门把慢速 PMOS 串联在上拉网络，为匹配上升/下降延迟，不得不把 PMOS 沟道宽度加粗 2~4 倍，导致面积更大、输入栅电容更高、开关更慢。标准单元库因此常以 NAND 为主力，再用德摩根律改写逻辑。

</details>

**练习 4（CLA 组级延迟扩展）**：如果将 4 位 CLA 模块视为一个黑盒，并扩展为 64 位三级超前进位加法器（第一级 16 个 4 位 CLA，第二级 4 个 4 位组级超前进位块，第三级 1 个顶层超前进位块）。在基础门延迟为 `τ`、忽略连线电阻电容的理想模型下，请计算 `C64` 与 `S63` 所需的总门延迟，并与 64 位 RCA 对比。

<details>
<summary>参考答案与解题思路</summary>

沿最关键路径逐层累加（`G/P` 生成 1τ，每个 CLA 两级 AND-OR 为 2τ，求和 XOR 记 1τ）：

1. 位级 `G[i]、P[i]` 生成：1τ。
2. 第一级 4 位 CLA 并行算出各 4 位组的组信号 `(PG, GG)`：+2τ（累计 3τ）。
3. 第二级 16 位 CLA 并行算出各 16 位超组的组信号：+2τ（累计 5τ）。
4. 第三级顶层 CLA 算出 16 位边界进位 `C16、C32、C48、C64`：+2τ（`C64` 在 7τ 就绪）。
5. 进位回填第二级，算出 4 位边界进位（如 `C60`）：+2τ（累计 9τ）。
6. 进位回填第一级，算出位进位（如 `C63`）：+2τ（累计 11τ）。
7. 最后 `S63 = P63 XOR C63`：+1τ（累计 12τ；若按 XOR 算 2τ 则为 13τ）。

相比之下，64 位 RCA 进位串行延迟为 `2 × 64 = 128τ`，三级 CLA 把延迟压低了一个数量级（加速约 10 倍）。代价是更多门数、更大面积和更复杂的布线，这正是“用面积换延迟”的经典权衡。

</details>
