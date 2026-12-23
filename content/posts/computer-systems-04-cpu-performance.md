---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 4
series_title: 计算机系统原理
tags: [性能优化, CPU流水线, CPE]
title: 计算机系统原理 04 · 程序性能优化与关键路径分析
summary: 从超标量乱序执行与 CPE 指标出发，拆解编译器优化障碍、循环展开与多路累积打破依赖链，并定量分析分支预测失败惩罚。
---

## 本章目标与前置知识

两个时间复杂度完全相同的 $O(n)$ 函数，在同一台 3 GHz 的机器上处理同一块数组，实测耗时却可能相差 **8～15 倍**。渐近复杂度只告诉你随着 $n$ 趋于无穷的增长趋势，却对常数因子背后正在发生的事情——编译器不敢做的优化、流水线里的写后读依赖链、以及分支预测失败引发的流水线冲刷——一无所知。

学完本章后，你应当能够：

- 准确区分 **CPI**（每指令周期数）与 **CPE**（每元素周期数），并用最小二乘线性拟合从多组实验数据中剥离固定开销。
- 识别并消除两类最经典的编译器优化障碍：**内存别名（Memory Aliasing）**与**函数副作用（Side Effects）**。
- 根据功能单元的**延迟（Latency）**与**发射时间（Issue Time）**计算循环的延迟界限与吞吐量界限。
- 画出循环体的数据流关键路径图，解释为何单纯 $k\times 1$ 循环展开无法突破延迟界限，而 **$k\times k$ 多路累积**与**重新结合变换**却可以。
- 使用期望周期公式定量评估分支预测失败代价，并计算出 `cmov` 无分支化相对条件跳转的盈亏平衡失误率。

**前置知识**：第 2 章 x86-64 寄存器、`cmov` 与条件跳转语义，第 3 章分离编译与基本编译优化概念。

## 现代超标量乱序 CPU 的执行轮廓

今天的 x86-64 核心早已不是教科书里“取指→译码→执行→写回”一次只跑一条指令的标量流水线，而是一台**超标量（Superscalar）、乱序执行（Out-of-Order）、推测执行（Speculative）**的微数据流引擎。每个时钟周期，它都能并行取指、译码并分派多条微操作（$\mu\text{op}$）到不同执行端口，只要这些微操作之间没有真实的数据依赖。

```svg
<!-- caption: 图 4-1：典型 x86-64 超标量乱序执行核心简图——指令流经前端译码与预测后，在执行引擎中按数据就绪顺序并行发射 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrCpu" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
    <marker id="arrRos" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="269" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">超标量乱序 CPU 核心：前端顺序取指译码 → 后端乱序并行执行 → 按序提交</text>

  <!-- Frontend box -->
  <rect x="24" y="54" width="168" height="190" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="108" y="76" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">前端（In-Order）</text>
  <rect x="38" y="88" width="140" height="36" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="108" y="110" text-anchor="middle" font-size="11" fill="var(--svg-ink)">指令 Cache (I-Cache)</text>
  <rect x="38" y="136" width="140" height="38" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="108" y="159" text-anchor="middle" font-size="11" fill="var(--svg-ink)">分支预测器 (TAGE/BTB)</text>
  <rect x="38" y="186" width="140" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="108" y="205" text-anchor="middle" font-size="11" fill="var(--svg-ink)">译码器（4~5 instr/cyc）</text>
  <text x="108" y="221" text-anchor="middle" font-size="10" fill="var(--svg-muted)">拆解为微操作 μops</text>

  <!-- Rename / ROB / RS -->
  <rect x="220" y="54" width="150" height="190" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="295" y="76" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-amber)">乱序调度中心</text>
  <rect x="234" y="90" width="122" height="42" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="295" y="109" text-anchor="middle" font-size="11" fill="var(--svg-ink)">寄存器重命名</text>
  <text x="295" y="124" text-anchor="middle" font-size="10" fill="var(--svg-muted)">消除 WAR / WAW 假依赖</text>
  <rect x="234" y="144" width="122" height="42" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="295" y="163" text-anchor="middle" font-size="11" fill="var(--svg-ink)">保留站 (Scheduler)</text>
  <text x="295" y="178" text-anchor="middle" font-size="10" fill="var(--svg-muted)">操作数就绪即发射</text>
  <rect x="234" y="196" width="122" height="36" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="295" y="218" text-anchor="middle" font-size="11" fill="var(--svg-ink)">重排序缓冲 (ROB)</text>

  <!-- Execution Ports -->
  <rect x="398" y="54" width="212" height="190" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="504" y="76" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">多端口执行单元（并行）</text>
  <rect x="412" y="88" width="184" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="504" y="106" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">Port 0: 整数ALU / FP乘 / 矢量FMA</text>
  <rect x="412" y="121" width="184" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="504" y="139" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">Port 1: 整数ALU / FP加乘 / 乘除</text>
  <rect x="412" y="154" width="184" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="504" y="172" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">Port 5/6: 整数ALU / 分支判断</text>
  <rect x="412" y="187" width="184" height="44" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="504" y="206" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">Port 2/3/4: Load / Store (AGU)</text>
  <text x="504" y="222" text-anchor="middle" font-size="10" fill="var(--svg-muted)">对接 L1 Data Cache（每周期 2 读 1 写）</text>

  <!-- Retire -->
  <rect x="636" y="54" width="100" height="190" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="686" y="114" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">提交单元</text>
  <text x="686" y="133" text-anchor="middle" font-size="11" fill="var(--svg-ink)">Retirement</text>
  <text x="686" y="156" text-anchor="middle" font-size="10" fill="var(--svg-muted)">严格按程序顺序</text>
  <text x="686" y="172" text-anchor="middle" font-size="10" fill="var(--svg-muted)">更新架构状态</text>
  <text x="686" y="188" text-anchor="middle" font-size="10" fill="var(--svg-muted)">与内存写入</text>

  <!-- Connecting arrows -->
  <line x1="192" y1="150" x2="216" y2="150" stroke="var(--svg-muted)" stroke-width="1.8" marker-end="url(#arrCpu)"/>
  <line x1="370" y1="150" x2="394" y2="150" stroke="var(--svg-muted)" stroke-width="1.8" marker-end="url(#arrCpu)"/>
  <line x1="610" y1="150" x2="632" y2="150" stroke="var(--svg-muted)" stroke-width="1.8" marker-end="url(#arrCpu)"/>

  <!-- Mispredict flush feedback -->
  <path d="M 504 244 L 504 264 L 108 264 L 108 248" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="5 3" marker-end="url(#arrRos)"/>
  <text x="306" y="259" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-rose)">分支预测失败：清空 ROB 与流水线，惩罚 ≈ 15～20 个时钟周期！</text>
</svg>
```

这张图揭示了理解本章一切技巧的钥匙：

- **寄存器重命名**自动消除了假依赖（读后写 WAR、写后写 WAW），所以软件层真正卡住 CPU 的只剩**写后读（RAW）真数据依赖**。
- **多个同类执行端口**意味着只要数据彼此独立，CPU 可以同一周期同时启动 2 次浮点乘法或 4 次整数加法。
- **分支预测失败**必须作废整条流水线中所有推测执行的指令，代价极其昂贵。

## 衡量指标：CPI 与 CPE

- **CPI（Cycles Per Instruction）**：平均每条机器指令消耗的时钟周期数，反映指令级并行度（ILP）。但优化时编译器可能把 10 条慢指令换成 3 条快指令，只看 CPI 会误导判断。
- **CPE（Cycles Per Element，每元素周期数）**：针对处理长度为 $n$ 的数组或序列的循环，将总周期数拟合为线性模型：

$$
T(n) = \mathrm{CPE} \cdot n + T_{\text{overhead}}
$$

斜率就是 **CPE**，截距 $T_{\text{overhead}}$ 则是函数调用、循环初始化等固定开销。CPE 直接把算法实现的好坏量化成“每多吃一个数据元素需要多花几个时钟周期”，并且屏蔽了不同 CPU 主频的差异。

## 编译器优化障碍：为什么 `-O3` 救不了你？

很多开发者以为打开 `-O3` 编译器就会完成所有魔法。事实上，编译器必须遵循一条铁律：**绝不能改变程序在任何合法输入下的可观察行为**。以下两个障碍经常迫使编译器放弃优化。

### 障碍一：内存别名（Memory Aliasing）

考虑下面两个意图把 `*yp` 加两次到 `*xp` 的函数：

```c
void twiddle1(long *xp, long *yp) {
    *xp += *yp;
    *xp += *yp;
}

void twiddle2(long *xp, long *yp) {
    *xp += 2 * (*yp);
}
```

直觉上两者等价，且 `twiddle2` 只需 3 次访存而非 6 次。但编译器**不敢**把 `twiddle1` 优化成 `twiddle2`！原因很简单：如果调用者传入 **`xp == yp`**（两个指针互为别名，指向同一块内存），`twiddle1` 会把 `*xp` 变成原值的 **4 倍**（加一次变 2 倍，再加一次变 4 倍），而 `twiddle2` 只会变成 **3 倍**！

同理，把循环累加的结果写回 `*dest`（而非局部寄存器变量 `acc`）也会触发内存别名保守策略：每次循环都必须真的读一次内存、加完再写回内存。解决办法是**在循环前把值读入局部变量 `acc`，循环内纯寄存器累加，循环结束后一次性写回 `*dest`**；或者在 C99/C11 中用 **`restrict`** 关键字向编译器立下军令状——本函数内通过该指针访问的对象绝不会与其它指针重叠。

### 障碍二：函数调用副作用

请看这段在真实工程里屡见不鲜的代码：

```c
void lower_slow(char *s) {
    for (size_t i = 0; i < strlen(s); ++i) {
        if (s[i] >= 'A' && s[i] <= 'Z') {
            s[i] -= ('A' - 'a');
        }
    }
}
```

因为循环体里修改了 `s[i]`，编译器很难跨编译单元证明 `strlen(s)` 不会受副作用影响，于是**每一次循环迭代都重新调用一次 `strlen(s)`**！原本 $O(n)$ 的字符串转小写，瞬间恶化成 **$O(n^2)$**——处理 10 万字符的字符串要扫 50 亿字节！

只需把 `size_t len = strlen(s);` 挪出循环（**代码移动 Code Motion**），时间立刻从数秒暴降至几十微秒。

## 延迟界限与吞吐量界限

当消除内存别名、函数副作用和多余边界检查后，循环体就被压缩成针对单个累加器的核心算术运算。此时决定性能天花板的两个硬件参数是：

- **延迟（Latency, $L$）**：一条运算从操作数就绪开始，到输出结果可供下一条**依赖指令**使用所经历的时钟周期数。
- **发射时间（Issue Time, $I$）**：同一个功能单元连续启动两条**彼此独立**的同类指令之间所需的最短间隔周期数。若处理器有 $C$ 个相同功能单元且完全流水化，则吞吐量（Throughput）为 $C / I$（每周期完成数），倒数 $I / C$ 即**吞吐量界限（Throughput Bound）**——代表绝对物理极限。

下表给出典型现代 x86-64 核心（以 Intel Haswell/Skylake 系列为参考，不同微架构略有差异）常见标量运算的参考值：

| 运算类型 | 延迟 $L$（周期） | 吞吐量界限 $T_{\min}$（周期/操作） | 备注 |
| --- | --- | --- | --- |
| 整数加/减（64 位） | 1 | 0.25（4 个 ALU 端口） | 标量循环通常先卡在取值/循环开销 1.0 |
| 整数乘（64 位 `imul`） | 3 | 1.0（1 个单元） | |
| 浮点加（`double` `addsd`） | 3～4 | 0.5（2 个单元） | 依赖链较长 |
| 浮点乘（`double` `mulsd`） | 4～5 | 0.5（2 个单元） | 本文示例取 $L=4, T=0.5$ |
| 浮点除（`double` `divsd`） | 11～14 | 3.0～5.0（未完全流水化） | 尽量改为乘倒数 |

> [!IMPORTANT]
> 对任意执行可结合运算的循环：
> - **延迟界限（Latency Bound）** = $L$：当存在单条串行依赖链时，你无论怎么改写法，CPE 都无法低于 $L$。
> - **吞吐量界限（Throughput Bound）** = $\max\big(T_{\text{arith}},\; T_{\text{load}}\big)$：若每周期最多执行 2 次 L1 Load，则哪怕算术再快，内存加载也会设下 0.5 周期/元素的底线（未计入 SIMD 向量化指令如 AVX2/AVX-512）。

## 打破关键路径：循环展开、多路累积与重结合

以经典的 `double` 数组连乘归约 `combine` 为例（设所用微架构 `double` 乘法 $L = 4$ 周期、吞吐量界限 $T = 0.5$ 周期/操作）：

1. **`combine4`（基础寄存器累积，1 路）**：
   每次迭代执行 `acc = acc * data[i]`。虽然 `data[i]` 的读取彼此独立，但下一轮的 `mulsd` 必须苦等上一轮的 `acc` 计算完成（RAW 写后读依赖）！数据流关键路径的长度为 **$4n$** 周期，实测 **CPE $\approx 4.0$**（正好撞上延迟界限）。
2. **`combine5`（$2\times 1$ 循环展开，仍 1 个累加器）**：
   每次步进 `i += 2`，写 `acc = (acc * d[i]) * d[i+1]`。它减少了循环计数递增和分支跳转的开销，**却没有改变关键路径！** `acc` 仍串行经过两次乘法（$4 + 4 = 8$ 周期处理 2 个元素），平均下来 **CPE 依然卡在 $4.0$**！
3. **`combine6`（$2\times 2$ 循环展开 + 双路独立累加器）**：
   拆出两个互不依赖的累加器 `acc0`、`acc1`，分别处理偶数下标和奇数下标，循环结束再 `acc0 * acc1`。此时关键路径被劈成**两条长度各为 $n/2$ 的并行链**！总耗时减半，理论上界降为 $\max(L/2, T) = \mathbf{2.0}$！推广到 **$k \times k$**（如 $k=8$）时，理论上界 $\max(4/k, 0.5) = \mathbf{0.5}$——终于触及吞吐量天花板！
4. **`combine7`（$2\times 1a$ 重新结合变换）**：
   哪怕只保留一个变量 `acc`，只要把括号位置从 `(acc * d[i]) * d[i+1]` 改成 **`acc * (d[i] * d[i+1])`**！右边的 `d[i] * d[i+1]` 不依赖上一轮的 `acc`，可以提前并行计算！关键路径上每两个元素只需等一次 `acc` 乘法（4 周期 / 2 元素 = **2.0**）！

下图精确对比了 `combine4` 与 `combine6` 的指令数据流关键路径差异：

```svg
<!-- caption: 图 4-2：combine4 串行关键路径 vs combine6（2×2）双路并行累积数据流图（设 double 乘法延迟 L=4 周期） -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrD" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arrG" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arrM" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="269" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">处理 4 个元素（d[0]..d[3]）的数据流关键路径对比</text>

  <!-- Left panel: combine4 -->
  <rect x="24" y="50" width="336" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="192" y="74" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--svg-rose)">combine4（1×1 串行依赖链）— 总延迟 16 周期</text>

  <!-- Horizontal timeline nodes -->
  <circle cx="62" cy="145" r="20" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="62" y="149" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">acc</text>

  <circle cx="132" cy="145" r="19" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="132" y="149" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-rose)">×</text>
  <text x="132" y="101" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">d[0]</text>
  <line x1="132" y1="107" x2="132" y2="123" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#arrM)"/>

  <circle cx="202" cy="145" r="19" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="202" y="149" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-rose)">×</text>
  <text x="202" y="101" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">d[1]</text>
  <line x1="202" y1="107" x2="202" y2="123" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#arrM)"/>

  <circle cx="272" cy="145" r="19" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="272" y="149" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-rose)">×</text>
  <text x="272" y="101" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">d[2]</text>
  <line x1="272" y1="107" x2="272" y2="123" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#arrM)"/>

  <circle cx="332" cy="145" r="19" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="332" y="149" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-rose)">×</text>
  <text x="332" y="101" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">d[3]</text>
  <line x1="332" y1="107" x2="332" y2="123" stroke="var(--svg-muted)" stroke-width="1.3" marker-end="url(#arrM)"/>

  <!-- Serial critical path arrows -->
  <line x1="82" y1="145" x2="109" y2="145" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arrD)"/>
  <line x1="151" y1="145" x2="179" y2="145" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arrD)"/>
  <line x1="221" y1="145" x2="249" y2="145" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arrD)"/>
  <line x1="291" y1="145" x2="309" y2="145" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arrD)"/>

  <text x="132" y="191" text-anchor="middle" font-size="10" fill="var(--svg-muted)">+4 cyc</text>
  <text x="202" y="191" text-anchor="middle" font-size="10" fill="var(--svg-muted)">+4 cyc</text>
  <text x="272" y="191" text-anchor="middle" font-size="10" fill="var(--svg-muted)">+4 cyc</text>
  <text x="332" y="191" text-anchor="middle" font-size="10" fill="var(--svg-muted)">+4 cyc</text>
  <line x1="62" y1="205" x2="332" y2="205" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="192" y="226" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-rose)">关键路径 = 4 × 4 = 16 周期 ⇒ CPE ≈ 4.0</text>
  <text x="192" y="246" text-anchor="middle" font-size="10" fill="var(--svg-muted)">第 2 个乘法单元长期闲置，ILP 利用率低</text>

  <!-- Right panel: combine6 2x2 -->
  <rect x="384" y="50" width="352" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="560" y="74" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--svg-green)">combine6（2×2 双路累积）— 循环内延迟减半</text>

  <!-- Top chain: acc0 -->
  <circle cx="430" cy="122" r="19" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="430" y="126" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">acc0</text>
  <circle cx="516" cy="122" r="18" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="516" y="126" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-green)">×</text>
  <text x="516" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">d[0]</text>
  <circle cx="604" cy="122" r="18" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="604" y="126" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-green)">×</text>
  <text x="604" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">d[2]</text>
  <line x1="449" y1="122" x2="494" y2="122" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arrG)"/>
  <line x1="534" y1="122" x2="582" y2="122" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arrG)"/>

  <!-- Bottom chain: acc1 -->
  <circle cx="430" cy="184" r="19" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="430" y="188" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">acc1</text>
  <circle cx="516" cy="184" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="516" y="188" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-teal)">×</text>
  <text x="516" y="213" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">d[1]</text>
  <circle cx="604" cy="184" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="604" y="188" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-teal)">×</text>
  <text x="604" y="213" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">d[3]</text>
  <line x1="449" y1="184" x2="494" y2="184" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arrG)"/>
  <line x1="534" y1="184" x2="582" y2="184" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arrG)"/>

  <!-- Parallel indicator + final combine -->
  <circle cx="688" cy="153" r="19" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="688" y="157" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-accent)">×</text>
  <line x1="622" y1="126" x2="668" y2="146" stroke="var(--svg-muted)" stroke-width="1.4" stroke-dasharray="3 2" marker-end="url(#arrM)"/>
  <line x1="622" y1="180" x2="668" y2="160" stroke="var(--svg-muted)" stroke-width="1.4" stroke-dasharray="3 2" marker-end="url(#arrM)"/>
  <text x="690" y="190" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">循环外合并</text>

  <text x="560" y="232" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-green)">关键路径 = 2 × 4 = 8 周期 ⇒ CPE ≈ 2.0（翻倍！）</text>
  <text x="560" y="248" text-anchor="middle" font-size="10" fill="var(--svg-muted)">两条链独立发射；注意浮点数不满足严格结合律（第 1 章）</text>
</svg>
```

> [!WARNING]
> **浮点重结合与精度权衡**：整数加法/乘法（模 $2^w$）严格满足结合律，编译器敢自动做并行归约；但第 1 章讲过**浮点数不满足结合律**（`(a + b) + c` 与 `a + (b + c)` 可能末位不同），因此 GCC 在默认 `-O2`/`-O3` 下**绝不会**自动把浮点累加改造成多路并行，除非你手动重写或显式开启 `-ffast-math`（后者还会牺牲 `NaN`/`Inf` 规范，慎用）。

另外也不要盲目把 $k$ 拉到 32 或 64！x86-64 只有 16 个 XMM 寄存器，当活跃累加器数量超过物理架构寄存器数时，编译器被迫把多出来的变量**溢出到栈内存（Register Spilling）**，每次迭代凭空增加大量 `Load`/`Store` 指令，CPE 反而急剧恶化。一般经验上 $k = 4 \sim 8$ 就是甜蜜点。

## 分支预测失败定量分析

即使算术关键路径拉到极致，一条难以预测的 `if` 分支也足以瞬间毁掉全部努力。现代分支预测器（如 TAGE）对高度规律的分支（例如总是走同一边，或简单周期模式）命中率可达 99% 以上；但遇到**均匀随机数据**上的条件判断时，失误率高达 **$p_{\text{miss}} = 0.5$**。

每次预测失误需要清空 ROB 与流水线，引入约 $T_{\text{mp}} \approx 15 \sim 20$ 个时钟周期的惩罚（下文取典型值 18）。于是单次循环分支的平均周期代价为：

$$
T_{\text{avg}} = T_{\text{hit}} + p_{\text{miss}} \cdot T_{\text{mp}}
$$

代入 $T_{\text{hit}} = 1.5$、$T_{\text{mp}} = 18$ 看看有多残酷：

- 有序数组（$p_{\text{miss}} \approx 0$）：$T_{\text{avg}} = 1.50$ 周期/元素。
- 10% 随机失误（$p_{\text{miss}} = 0.1$）：$T_{\text{avg}} = 3.30$ 周期/元素（慢超过 2 倍）。
- 纯随机数据（$p_{\text{miss}} = 0.5$）：$T_{\text{avg}} = \mathbf{10.50}$ 周期/元素（**足足慢了 7 倍！**）。

那什么时候该把分支改写成无分支 `cmov`（或位掩码 `-(cond) & val`）？设 `cmov` 固定代价为 $T_{\text{cmov}} = 4.0$ 周期（因为它总要算出两条路的结果），条件跳转预测命中代价为 $T_{\text{hit}} = 1.0$ 周期，求解盈亏平衡失误率 $p^*$：

$$
T_{\text{hit}} + p^* \cdot T_{\text{mp}} = T_{\text{cmov}} \implies p^* = \frac{4.0 - 1.0}{18.0} \approx \mathbf{16.7\%}
$$

结论非常清晰：如果某分支高度偏向一侧（失误率远低于 16.7%），**条件跳转其实比 `cmov` 更快**；只有在数据分布随机、失误率居高不下且两条分支都无崩溃副作用时，`cmov` 才是性能大杀器。

## 完整可运行基准测试与 CPE 拟合脚本

下面的 C 程序 `perf_bench.c` 实现了 `combine4`（1×1）、`combine5`（2×1）、`combine6`（4×4）和 `combine7`（2×1a），并对比了有序数组与随机数组上的条件过滤求和（跳转版 vs 无分支版）。用 `gcc -std=c11 -O2 -Wall perf_bench.c -o perf_bench && ./perf_bench` 运行（注：在不支持 `-mno-avx` 时关闭自动向量化可用 `-fno-tree-vectorize` 观察纯标量关键路径规律）：

```c
#define _POSIX_C_SOURCE 200809L
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

static double now_sec(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

/* 防止编译器把纯计算循环作为死代码消除 (DCE) */
static volatile double g_sink_d;
static volatile long long g_sink_i;

/* 1×1 单累加器（卡在 double 乘法延迟界限 L=4） */
static double combine4(const double *d, size_t n) {
    double acc = 1.0;
    for (size_t i = 0; i < n; ++i) {
        acc = acc * d[i];
    }
    return acc;
}

/* 2×1 展开但仍共用一个累加器（延迟链未缩短！） */
static double combine5_2x1(const double *d, size_t n) {
    double acc = 1.0;
    size_t i = 0;
    for (; i + 1 < n; i += 2) {
        acc = (acc * d[i]) * d[i + 1];
    }
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

/* 4×4 展开 + 4 路独立累加器（关键路径缩短为 1/4） */
static double combine6_4x4(const double *d, size_t n) {
    double a0 = 1.0, a1 = 1.0, a2 = 1.0, a3 = 1.0;
    size_t i = 0;
    for (; i + 3 < n; i += 4) {
        a0 *= d[i];
        a1 *= d[i + 1];
        a2 *= d[i + 2];
        a3 *= d[i + 3];
    }
    double acc = (a0 * a1) * (a2 * a3);
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

/* 2×1a 重新结合变换：括号改写打破循环携带依赖 */
static double combine7_2x1a(const double *d, size_t n) {
    double acc = 1.0;
    size_t i = 0;
    for (; i + 1 < n; i += 2) {
        acc = acc * (d[i] * d[i + 1]);
    }
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

static long long sum_gt_branch(const int *a, size_t n, int th) {
    long long s = 0;
    for (size_t i = 0; i < n; ++i) {
        if (a[i] >= th) s += a[i];
    }
    return s;
}

static long long sum_gt_branchless(const int *a, size_t n, int th) {
    long long s = 0;
    for (size_t i = 0; i < n; ++i) {
        /* 编译器通常生成 cmp + cmovge 或算术掩码，消除分支预测 */
        int mask = -(a[i] >= th);
        s += (long long)(a[i] & mask);
    }
    return s;
}

static int cmp_int(const void *p, const void *q) {
    int x = *(const int *)p, y = *(const int *)q;
    return (x > y) - (x < y);
}

int main(void) {
    const size_t N = 20000000;
    const double CPU_GHZ = 3.0; /* 仅作参考估算 CPE，精确值请以实测主频替换 */

    double *d = malloc(N * sizeof(double));
    int *rnd = malloc(N * sizeof(int));
    int *srt = malloc(N * sizeof(int));
    if (!d || !rnd || !srt) return 1;

    uint32_t seed = 123456789U;
    for (size_t i = 0; i < N; ++i) {
        seed = seed * 1664525U + 1013904223U;
        d[i] = 1.00000001; /* 避免溢出成 Inf 或下溢成 0 */
        rnd[i] = (int)(seed % 256U);
        srt[i] = rnd[i];
    }
    qsort(srt, N, sizeof(int), cmp_int);

    struct { const char *name; double (*fn)(const double *, size_t); } tests[] = {
        {"combine4 (1x1)",  combine4},
        {"combine5 (2x1)",  combine5_2x1},
        {"combine7 (2x1a)", combine7_2x1a},
        {"combine6 (4x4)",  combine6_4x4},
    };
    printf("=== Double Multiply Reduction (N=%zu, ref %.1f GHz) ===\n", N, CPU_GHZ);
    for (size_t k = 0; k < 4; ++k) {
        double t0 = now_sec();
        double r = tests[k].fn(d, N);
        double dt = now_sec() - t0;
        g_sink_d = r;
        printf("%-18s: %6.2f ms | est CPE ≈ %.2f\n",
               tests[k].name, dt * 1e3, (dt * CPU_GHZ * 1e9) / (double)N);
    }

    printf("\n=== Branch Prediction Test (threshold = 128) ===\n");
    const struct { const char *label; const int *arr; long long (*fn)(const int*, size_t, int); } btests[] = {
        {"random + if",       rnd, sum_gt_branch},
        {"sorted + if",       srt, sum_gt_branch},
        {"random + mask",     rnd, sum_gt_branchless},
        {"sorted + mask",     srt, sum_gt_branchless},
    };
    for (size_t k = 0; k < 4; ++k) {
        double t0 = now_sec();
        long long s = btests[k].fn(btests[k].arr, N, 128);
        double dt = now_sec() - t0;
        g_sink_i = s;
        printf("%-18s: %6.2f ms | est CPE ≈ %.2f\n",
               btests[k].label, dt * 1e3, (dt * CPU_GHZ * 1e9) / (double)N);
    }

    free(d); free(rnd); free(srt);
    return 0;
}
```

在典型 3.0 GHz x86-64 核心（禁用自动向量化以观察标量规律）下的典型实测规律如下（具体毫秒数因 CPU 型号、睿频波动会有差异，但比例关系高度稳定）：

```text
=== Double Multiply Reduction (N=20000000, ref 3.0 GHz) ===
combine4 (1x1)    :  26.80 ms | est CPE ≈ 4.02
combine5 (2x1)    :  26.40 ms | est CPE ≈ 3.96
combine7 (2x1a)   :  13.50 ms | est CPE ≈ 2.03
combine6 (4x4)    :   6.95 ms | est CPE ≈ 1.04

=== Branch Prediction Test (threshold = 128) ===
random + if       :  68.50 ms | est CPE ≈ 10.28
sorted + if       :  10.10 ms | est CPE ≈ 1.52
random + mask     :  13.60 ms | est CPE ≈ 2.04
sorted + mask     :  13.55 ms | est CPE ≈ 2.03
```

配合一小段 Python 最小二乘法脚本，你可以精确把多组规模 `(n, cycles)` 拟合成 `CPE * n + overhead`：

```python
# cpe_fit.py：用最小二乘法拟合总周期 T(n) = CPE * n + T_overhead
ns = [10_000, 20_000, 40_000, 80_000, 160_000]
cycles = [30_285, 60_490, 120_880, 241_695, 483_270]

mean_n = sum(ns) / len(ns)
mean_c = sum(cycles) / len(cycles)
cov = sum((n - mean_n) * (c - mean_c) for n, c in zip(ns, cycles))
var = sum((n - mean_n) ** 2 for n in ns)
cpe = cov / var
overhead = mean_c - cpe * mean_n
print(f"Fitted model: T(n) = {cpe:.4f} * n + {overhead:.2f} cycles")
```

预期输出：

```text
Fitted model: T(n) = 3.0199 * n + 89.79 cycles
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 基准测试跑出“0.00 ms”或快到违背物理规律 | 返回值未被使用，编译器把整段循环作为**死代码消除（DCE）** | 把结果写入 `volatile` 全局变量或打印输出；避免只用 `-O0` 测速 |
| 写了 `2×1` 或 `4×1` 循环展开后性能纹丝不动 | 依然共用单个累加器，写后读关键路径长度完全没变 | 改用 **$k \times k$ 多路独立累加器**或重新结合括号变换 |
| 展开因子拉到 32 后速度反而骤降 | 活跃变量超出架构寄存器个数，触发**寄存器溢出到栈内存** | 通过 `objdump -d` 检查循环内是否多了 `(%rsp)` 读写；将 $k$ 控在 4～8 |
| 给所有 `if` 都强行改成位掩码后反而变慢 | 原分支命中率极高（例如 99%），`cmov`/掩码多出的依赖开销得不偿失 | 用 `perf stat` 查 `branch-misses` 失误率，仅针对高失误热分支做无分支化 |
| 忘了 `d[i] = 1.00000001` 而随机填 `[0, 10]` 导致乘积秒变 `Inf`/`NaN` | 非规格化数和特殊值在某些老架构上触发**微码慢路径（100+ 周期）** | 基准测试选稳定非溢出输入，并核对结果未退化为 `0`/`Inf`/`NaN` |

## 本章小结

本章站在 CPU 微架构视角建立了一套定量的程序性能优化方法论：超标量乱序执行核心通过寄存器重命名消除假依赖，但无法突破**写后读（RAW）关键路径**；先通过消除内存别名（`restrict` / 局部累加）和外提无副作用函数调用扫清编译器障碍，再利用多路累积（$k \times k$）和重新结合变换把 CPE 从延迟界限 $L$ 一路压向吞吐量界限 $T_{\min}$；对于控制流，分支预测失误惩罚高达 15～20 周期，只有定量对比失误率与盈亏平衡阈值才能理性选择条件跳转还是 `cmov`。

然而，即便我们把 CPU 执行核心压榨到了每周期 4 条指令，如果数据根本不在手边的寄存器和 L1 Cache 里，CPU 就只能干瞪着眼等几百个周期的主存读取。下一章我们将深入 **存储器山、Cache 缺失率精确手算、矩阵乘法分块（Tiling）、多核伪共享与 Roofline 算术强度模型**！

## 动手练习与思考题

**练习 1**：在函数 `void copy_sum(long *src, long *dst, long n)` 中，开发者这样写：`for (long i = 0; i < n; i++) *dst += src[i];`。
1. 为何编译器在 `-O2` 下**无法**把 `*dst` 缓存在寄存器里、循环结束再写回？
2. 请给出两种既保持语义等价又允许寄存器累加的改写方法。

<details>
<summary>参考答案与解题思路</summary>

1. 根本原因是**内存别名（Memory Aliasing）**：如果调用者传入的 `dst` 恰好指向 `src[k]`（数组内部某元素），每次修改 `*dst` 都会改变后续迭代读到的 `src[k]` 的值。编译器在无法证明区间不重叠时必须保守地每次循环都执行 Load → Add → Store。
2. 两种改写方案：
   - **手动引入局部累加器**（注意：这会在 `dst` 指向 `src` 内部时改变原语义，所以要求调用契约确认无重叠，或者明确就是求原数组和）：`long acc = *dst; for (long i = 0; i < n; i++) acc += src[i]; *dst = acc;`
   - **使用 C99/C11 `restrict` 限定符**：`void copy_sum(const long *restrict src, long *restrict dst, long n)`，明确告知编译器两块内存互不重叠，编译器即可自动把 `*dst` 提升进寄存器。

</details>

**练习 2**：某新款处理器的双精度浮点乘法延迟 $L = 5$ 周期，配有 2 个完全流水化的浮点乘法器（每周期可发射 2 条，即吞吐量界限 $T = 0.5$ 周期/操作）。忽略取指/Load 限制，请问要让 `combine` 连乘循环的理论上界达到吞吐量界限，至少需要展开成几路独立累加器（$k \times k$）？此时单元素最低 CPE 是多少？

<details>
<summary>参考答案与解题思路</summary>

使用 $k$ 路独立累加器时，每条关键路径每轮处理 1 个元素耗时 $L = 5$ 周期，因此平均到单元素的延迟界限为 $L / k = 5 / k$。要使延迟界限不高于吞吐量界限 $T = 0.5$，需满足：

$$
\frac{L}{k} \le T \implies k \ge \frac{5}{0.5} = \mathbf{10}
$$

因此至少需要 **$k = 10$ 路独立累加器**（$10 \times 10$），此时理论最低 CPE 为 **`0.50`** 周期/元素。若机器同时支持 256 位 AVX2 SIMD（每条指令并行算 4 个 `double`），则吞吐量界限还会进一步压低到 $0.5 / 4 = 0.125$ 周期/元素（直到撞上内存带宽墙！）。

</details>

**练习 3**：一个处理 $N = 10^6$ 个整数的过滤循环运行在 3.0 GHz CPU 上。已知单次循环基础执行耗时 $T_{\text{hit}} = 1.5$ 周期，分支预测失败惩罚 $T_{\text{mp}} = 18$ 周期。请分别估算当输入数据为**完全有序**（$p_{\text{miss}} \approx 0$）和**均匀随机**（$p_{\text{miss}} = 0.5$）时的总耗时（毫秒）及二者的加速比。

<details>
<summary>参考答案与解题思路</summary>

1. **完全有序**（$p_{\text{miss}} = 0$）：
   - $T_{\text{avg}} = 1.5$ 周期/元素
   - 总耗时 $= \frac{10^6 \times 1.5}{3 \times 10^9\text{ Hz}} = 0.0005\text{ s} = \mathbf{0.50\text{ ms}}$。

2. **均匀随机**（$p_{\text{miss}} = 0.5$）：
   - $T_{\text{avg}} = 1.5 + 0.5 \times 18 = 10.5$ 周期/元素
   - 总耗时 $= \frac{10^6 \times 10.5}{3 \times 10^9\text{ Hz}} = 0.0035\text{ s} = \mathbf{3.50\text{ ms}}$。

3. **加速比**：$3.50 / 0.50 = \mathbf{7.00\times}$。

</details>

**练习 4**：为什么对于 `unsigned` 整数数组的循环求和，`sum += a[i]` 在只写单路代码的情况下，有时 GCC `-O3` 会**自动**帮你做展开和 SIMD 向量化（类似多路累积），而对于 `double` 数组连乘或求和，GCC 默认 `-O3` 却**不敢**这样做？

<details>
<summary>参考答案与解题思路</summary>

关键在于**代数结合律**！
- 无符号整数加法与乘法本质上是模 $2^w$ 环上的运算，**严格满足交换律与结合律**：$((a + b) + c) + d \equiv (a + c) + (b + d) \pmod{2^w}$，无论如何重排与分组，结果逐比特完全一致。
- 浮点数（IEEE 754）存在舍入误差，**不满足严格结合律**（回忆第 1 章 `(1e20f + 1.0f) - 1e20f == 0` 而 `1e20f - 1e20f + 1.0f == 1`）。因此遵守 IEEE 规范的编译器在默认 `-O3` 下绝不敢改变浮点运算的分组顺序；只有当你显式传递 `-ffast-math` 或手工拆成多路累加器，编译器才会放手执行多路归约与 SIMD 向量化。

</details>
