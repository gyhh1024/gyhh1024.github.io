---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 4
series_title: 计算机系统原理
tags: [性能优化, CPU流水线, CPE]
title: 计算机系统原理 04 · 程序性能优化与关键路径分析
summary: 用性能工程师视角拆解 CPE、关键路径与分支预测：能读懂 perf/objdump，写出多路累加与无分支循环，解释为什么 -O3 救不了你；附基准测试、拟合脚本与面试速查。
---

## 本章目标与前置知识

两个时间复杂度完全相同的 `O(n)` 函数，在同一台 3 GHz 的机器上处理同一块数组，实测耗时却可能相差 **8～15 倍**。渐近复杂度只告诉你随着 n 趋于无穷的增长趋势，却对常数因子背后正在发生的事情——编译器不敢做的优化、流水线里的写后读依赖链、以及分支预测失败引发的流水线冲刷——一无所知。

学完本章后，你应当能够：

- 用 CPE 和多组实测数据判断一个循环卡在延迟、吞吐还是访存，并会用最小二乘拟合斜率。
- 识别并消除内存别名与函数副作用，写出让编译器敢优化的代码：局部累加、`restrict`、代码移动。
- 用 `objdump -d` 看循环体、用 `perf stat` 看 cycles/instructions/branch-misses，判断瓶颈类型。
- 通过循环展开、多路累加与重新结合把 CPE 从延迟界限压向吞吐量界限，并说清浮点重结合的精度代价。
- 估算分支预测失败的代价，在条件跳转、`cmov` 和位掩码之间做取舍，而不是“一律无分支”。
- 面试能答 CPI/CPE、数据依赖、分支预测、`-O3` 与 `-ffast-math`、寄存器溢出等高频题。

**前置知识**：第 2 章 x86-64 寄存器、`cmov` 与条件跳转语义，第 3 章分离编译与基本编译优化概念。

## 程序员视角：这章用在哪

你未必需要成为编译器作者，但几乎一定会被问到“这个接口为什么慢”。视频滤镜逐像素处理、图像缩放、音频混音、游戏物理、推荐系统里的向量点积、数据库聚合、JSON/Protobuf 序列化，本质上都是“对一块数据做循环”。两个实现的渐近复杂度一样，常数差 10 倍，机器成本和尾延迟就差 10 倍。`perf`、火焰图、微基准和反汇编不是“底层爱好者玩具”，而是定位线上热点、验证优化是否真的生效的常规手段：先知道 CPU 在等什么，才知道该换算法、改内存布局、拆依赖链还是上并行与 SIMD。

不做算法工程师，学这些也很有用。面试里“为什么循环展开没用”“为什么浮点不能自动多路累加”“分支预测失败多贵”“`-O3` 和 `-ffast-math` 差在哪”都是区分“会调库”和“懂系统”的题；工作里，AI 推理常卡在算子和带宽，客户端卡在帧率，后端卡在热点循环。编译器也不是万能的：别名、函数副作用、浮点结合律都会让它保守。至于 TAGE 预测器内部表结构、具体微架构端口编号、完整上界证明，可以先跳过，先用实验和指标建立直觉——这些推导都收在折叠块里。

- **性能排错工具链**：`perf stat`/`perf record`、火焰图、`objdump -d`、`llvm-mca`、Compiler Explorer、Google Benchmark、`hyperfine`。
- **热点循环优化**：图像/音视频、游戏引擎、数据库聚合、向量检索、ML 算子；常见手段是消除别名、循环展开、多路累加、SIMD、分块。
- **编译选项**：`-O2` 与 `-O3`、`-march=native`、`-fno-tree-vectorize`、`-ffast-math`、`restrict`、PGO；每个选项都在“性能/语义/可移植性”之间取舍。
- **面试关联**：CPI 与 CPE、RAW 依赖、分支预测、`cmov`、寄存器溢出、`volatile` 与基准测试、内存别名。
- **可以先跳过**：具体微架构的端口分配、TAGE 预测器内部实现、完整的最小二乘与上界推导；先学会“测—看—改—再测”的闭环。

## 现代超标量乱序 CPU 的执行轮廓

今天的 x86-64 核心早已不是教科书里“取指→译码→执行→写回”一次只跑一条指令的标量流水线，而是一台**超标量（Superscalar）、乱序执行（Out-of-Order）、推测执行（Speculative）**的微数据流引擎。每个时钟周期，它都能并行取指、译码并分派多条微操作（`μop`）到不同执行端口，只要这些微操作之间没有真实的数据依赖。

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

- **CPI（Cycles Per Instruction）**：平均每条机器指令消耗的时钟周期数，反映指令级并行度（ILP）；它的倒数是 IPC。但优化时编译器可能把 10 条慢指令换成 3 条快指令，只看 CPI 会误导判断。
- **CPE（Cycles Per Element，每元素周期数）**：针对处理长度为 n 的数组或序列的循环，将总周期数拟合为线性模型：

$$
T(n) = \mathrm{CPE} \cdot n + T_{\text{overhead}}
$$

斜率就是 **CPE**，截距是函数调用、循环初始化等固定开销。CPE 直接把算法实现的好坏量化成“每多吃一个数据元素需要多花几个时钟周期”，并且屏蔽了不同 CPU 主频的差异。做性能对比时，尽量统一用**周期数**而不是秒数；秒数会被睿频、热节流和其他进程干扰。

<details>
<summary>数学推导（可选看）：为什么 CPE 是最小二乘拟合的斜率</summary>

总周期和元素个数近似线性：

$$
T(n) = \mathrm{CPE} \cdot n + T_{\text{overhead}}
$$

斜率 CPE 是每多处理一个元素新增的周期数，截距是固定开销。对多组实测点 $(n_i, T_i)$，最小二乘解为

$$
\mathrm{CPE} = \frac{\sum_i (n_i - \bar{n})(T_i - \bar{T})}{\sum_i (n_i - \bar{n})^2}, \qquad
T_{\text{overhead}} = \bar{T} - \mathrm{CPE} \cdot \bar{n}
$$

量纲是“周期/元素”，与主频无关。若固定 n 只看秒数，主频波动、睿频和热节流都会污染结论，所以基准测试要多次运行取最小值或中位数，并尽量固定 CPU 频率、绑核、关闭自动向量化后再对比。

</details>

## 编译器优化障碍：为什么 `-O3` 救不了你？

很多开发者以为打开 `-O3` 编译器就会完成所有魔法。事实上，编译器必须遵循一条铁律：**绝不能改变程序在任何合法输入下的可观察行为**。以下两个障碍经常迫使编译器放弃优化。

### 障碍一：内存别名（Memory Aliasing）

考虑下面两个意图把 `*yp` 加两次到 `*xp` 的函数：

```c
/* alias_demo.c：别名让编译器不敢合并访存 */
void twiddle1(long *xp, long *yp) {
    *xp += *yp;
    *xp += *yp;
}

void twiddle2(long *xp, long *yp) {
    *xp += 2 * (*yp);
}

/* 告诉编译器：xp 与 yp 不重叠。若调用者违反契约，行为未定义 */
void twiddle1_restrict(long *restrict xp, const long *restrict yp) {
    *xp += *yp;
    *xp += *yp;
}
```

直觉上两者等价，且 `twiddle2` 只需 3 次访存而非 6 次。但编译器**不敢**把 `twiddle1` 优化成 `twiddle2`！原因很简单：如果调用者传入 **`xp == yp`**（两个指针互为别名，指向同一块内存），`twiddle1` 会把 `*xp` 变成原值的 **4 倍**（加一次变 2 倍，再加一次变 4 倍），而 `twiddle2` 只会变成 **3 倍**！

同理，把循环累加的结果写回 `*dest`（而非局部寄存器变量 `acc`）也会触发内存别名保守策略：每次循环都必须真的读一次内存、加完再写回内存。解决办法是**在循环前把值读入局部变量 `acc`，循环内纯寄存器累加，循环结束后一次性写回 `*dest`**；或者在 C99/C11 中用 **`restrict`** 关键字向编译器立下军令状——本函数内通过该指针访问的对象绝不会与其它指针重叠。注意 `restrict` 是承诺不是检查，一旦真的传了重叠指针，就是未定义行为。

### 障碍二：函数调用副作用

请看这段在真实工程里屡见不鲜的代码：

```c
/* lower_slow.c：循环条件里反复调用 strlen，字符串转小写退化成 O(n^2) */
#include <stddef.h>
#include <string.h>

void lower_slow(char *s) {
    for (size_t i = 0; i < strlen(s); ++i) {
        if (s[i] >= 'A' && s[i] <= 'Z') {
            s[i] -= ('A' - 'a');
        }
    }
}

/* 修复：把长度提到循环外（代码移动 Code Motion） */
void lower_fast(char *s) {
    size_t len = strlen(s);
    for (size_t i = 0; i < len; ++i) {
        if (s[i] >= 'A' && s[i] <= 'Z') {
            s[i] -= ('A' - 'a');
        }
    }
}
```

因为循环体里修改了 `s[i]`，编译器很难跨编译单元证明 `strlen(s)` 不会受副作用影响，于是**每一次循环迭代都重新调用一次 `strlen(s)`**！原本 O(n) 的字符串转小写，瞬间恶化成 O(n²)——处理 10 万字符的字符串要扫 50 亿字节！把 `size_t len = strlen(s);` 挪出循环后，时间立刻从数秒暴降至几十微秒。

> [!TIP]
> 判断编译器是否真的优化了，最直接的办法是看汇编：`objdump -d` 里如果循环内还出现 `call strlen`，说明长度没有被提出来；如果循环内反复出现 `(%rsp)` 读写，说明寄存器不够用、发生了溢出。不要只看源码猜。

## 延迟界限与吞吐量界限

当消除内存别名、函数副作用和多余边界检查后，循环体就被压缩成针对单个累加器的核心算术运算。此时决定性能天花板的两个硬件参数是：

- **延迟（Latency，L）**：一条运算从操作数就绪开始，到输出结果可供下一条**依赖指令**使用所经历的时钟周期数。它限制的是“串行依赖链”跑多快。
- **发射时间（Issue Time，I）**：同一个功能单元连续启动两条**彼此独立**的同类指令之间所需的最短间隔周期数。若处理器有 C 个相同功能单元且完全流水化，则每周期能完成 C/I 个操作，其倒数 I/C 就是**吞吐量界限**——代表绝对物理极限。

下表给出典型现代 x86-64 核心（以 Intel Haswell/Skylake 系列为参考，不同微架构略有差异）常见标量运算的参考值：

| 运算类型 | 延迟 L（周期） | 吞吐量界限（周期/操作） | 备注 |
| --- | --- | --- | --- |
| 整数加/减（64 位） | 1 | 0.25（4 个 ALU 端口） | 标量循环通常先卡在取值/循环开销 1.0 |
| 整数乘（64 位 `imul`） | 3 | 1.0（1 个单元） | |
| 浮点加（`double` `addsd`） | 3～4 | 0.5（2 个单元） | 依赖链较长 |
| 浮点乘（`double` `mulsd`） | 4～5 | 0.5（2 个单元） | 本文示例取 L=4、吞吐 0.5 |
| 浮点除（`double` `divsd`） | 11～14 | 3.0～5.0（未完全流水化） | 尽量改为乘倒数 |

> [!IMPORTANT]
> 对任意执行可结合运算的循环：
> - **延迟界限** = L：当存在单条串行依赖链时，无论怎么改写法，CPE 都无法低于 L。
> - **吞吐量界限** = max(算术吞吐界限, 加载吞吐界限)：若每周期最多执行 2 次 L1 Load，则哪怕算术再快，内存加载也会设下 0.5 周期/元素的底线（未计入 SIMD 向量化指令如 AVX2/AVX-512）。

换句话说，循环的 CPE 至少是**延迟界限与吞吐量界限中的较大者**。下面这组推导说明为什么 2×1 展开救不了串行累加，而 k 路独立累加和重结合可以：

<details>
<summary>数学推导（可选看）：关键路径、延迟界限与多路累积的上界</summary>

以 `double` 连乘为例，设延迟 L=4、吞吐量界限 T=0.5（2 个乘法单元）。

- **1 路累加（combine4）**：每轮把上一轮 `acc` 乘一个新元素，关键路径是 4n 周期，CPE=4，正好撞延迟界限。
- **2×1 展开（combine5）**：每轮处理 2 个元素，但仍是串行 `(acc*d[i])*d[i+1]`，每 2 个元素等 2 次乘法，即 8 周期/2 元素，CPE 仍是 4。展开只省循环计数与分支，没有改变依赖链。
- **2×2 多路（combine6）**：拆出两条独立链，各处理 n/2 个元素，各自耗时 4·(n/2)=2n；总时间 2n，CPE=2。一般地，k 路累加把延迟界限降到 L/k，但不可能低于吞吐量界限 T，所以

$$
\mathrm{CPE}_{\min} = \max\left(\frac{L}{k},\, T\right)
$$

- **2×1a 重结合（combine7）**：把 `(acc*d[i])*d[i+1]` 改成 `acc*(d[i]*d[i+1])`，右边两个元素先并行乘好，关键路径每 2 个元素只等一次 `acc` 乘法，CPE=2。

k=8 时 max(4/8, 0.5)=0.5，正好触及吞吐量天花板；再大就受限于寄存器数量与加载端口，通常 k=4~8 是甜蜜点。若有 AVX2/AVX-512，一条指令处理多个 `double`，吞吐量界限还会再除以向量宽度，直到撞上内存带宽。

</details>

## 打破关键路径：循环展开、多路累积与重结合

以经典的 `double` 数组连乘归约 `combine` 为例（设所用微架构 `double` 乘法 L=4 周期、吞吐量界限 0.5 周期/操作）。同样是“把 n 个数乘起来”，四种写法的关键路径完全不同：

```c
/* combine_variants.c：同一归约的四种累加顺序，结果都应为 24.0 */
#include <stddef.h>
#include <stdio.h>

static double combine4(const double *d, size_t n) {
    double acc = 1.0;
    for (size_t i = 0; i < n; ++i) acc = acc * d[i];
    return acc;
}

static double combine5_2x1(const double *d, size_t n) {
    double acc = 1.0;
    size_t i = 0;
    for (; i + 1 < n; i += 2) acc = (acc * d[i]) * d[i + 1]; /* 仍是一条串行链 */
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

static double combine6_2x2(const double *d, size_t n) {
    double a0 = 1.0, a1 = 1.0;
    size_t i = 0;
    for (; i + 1 < n; i += 2) { a0 *= d[i]; a1 *= d[i + 1]; } /* 两条独立链 */
    double acc = a0 * a1;
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

static double combine7_2x1a(const double *d, size_t n) {
    double acc = 1.0;
    size_t i = 0;
    for (; i + 1 < n; i += 2) acc = acc * (d[i] * d[i + 1]); /* 括号改变结合顺序 */
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

int main(void) {
    double d[4] = {1.0, 2.0, 3.0, 4.0};
    printf("combine4=%.1f combine5=%.1f combine6=%.1f combine7=%.1f\n",
           combine4(d, 4), combine5_2x1(d, 4), combine6_2x2(d, 4), combine7_2x1a(d, 4));
    return 0;
}
```

```text
combine4=24.0 combine5=24.0 combine6=24.0 combine7=24.0
```

| 版本 | 写法核心 | 每轮处理元素 | 关键路径（摊到每元素） | 实测 CPE | 说明 |
| --- | --- | --- | --- | --- | --- |
| `combine4`（1×1） | 单累加器 | 1 | 4 周期 | ≈4.0 | 正好撞延迟界限 |
| `combine5`（2×1） | 展开但仍共用累加器 | 2 | 4 周期 | ≈4.0 | 只省循环开销，关键路径没变 |
| `combine7`（2×1a） | 括号重结合 | 2 | 2 周期 | ≈2.0 | `d[i]*d[i+1]` 可提前并行算 |
| `combine6`（4×4） | 4 路独立累加 | 4 | 1 周期 | ≈1.0 | 逼近吞吐量天花板 |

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
> **浮点重结合与精度权衡**：整数加法/乘法（模 2^w）严格满足结合律，编译器敢自动做并行归约；但第 1 章讲过**浮点数不满足结合律**（`(a + b) + c` 与 `a + (b + c)` 可能末位不同），因此 GCC 在默认 `-O2`/`-O3` 下**绝不会**自动把浮点累加改造成多路并行，除非你手动重写或显式开启 `-ffast-math`（后者还会牺牲 `NaN`/`Inf` 规范，慎用）。

另外也不要盲目把 k 拉到 32 或 64！x86-64 基础只有 16 个 XMM 寄存器（AVX-512 扩展到 32 个向量寄存器），当活跃累加器数量超过物理架构寄存器数时，编译器被迫把多出来的变量**溢出到栈内存（Register Spilling）**，每次迭代凭空增加大量 `Load`/`Store` 指令，CPE 反而急剧恶化。一般经验上 k=4~8 就是甜蜜点。想确认有没有溢出，直接在 `objdump -d` 里搜循环体内的 `(%rsp)` 读写。

## 分支预测失败定量分析

即使算术关键路径拉到极致，一条难以预测的 `if` 分支也足以瞬间毁掉全部努力。现代分支预测器（如 TAGE）对高度规律的分支（例如总是走同一边，或简单周期模式）命中率可达 99% 以上；但遇到**均匀随机数据**上的条件判断时，失误率高达 **0.5**。

每次预测失误需要清空 ROB 与流水线，引入约 15～20 个时钟周期的惩罚（下文取典型值 18）。于是单次循环分支的平均周期代价为：

$$
T_{\text{avg}} = T_{\text{hit}} + p_{\text{miss}} \cdot T_{\text{mp}}
$$

代入基础命中代价 1.5 周期、失误惩罚 18 周期，不同数据分布下的差距非常残酷：

| 数据分布 | 预测失误率 | 平均周期/元素 | 相对有序数组 |
| --- | --- | --- | --- |
| 有序数组 | 接近 0 | 1.5 | 1× |
| 10% 随机失误 | 0.1 | 3.3 | 2.2× |
| 均匀随机数据 | 0.5 | 10.5 | 7× |

那什么时候该把分支改写成无分支 `cmov`（或位掩码 `-(cond) & val`）？设 `cmov` 固定代价为 4.0 周期（因为它总要算出两条路的结果），条件跳转命中代价为 1.0 周期，求解盈亏平衡失误率：大约 **16.7%**。结论非常清晰：如果某分支高度偏向一侧（失误率远低于 16.7%），**条件跳转其实比 `cmov` 更快**；只有在数据分布随机、失误率居高不下且两条分支都无崩溃副作用时，`cmov` 才是性能大杀器。

<details>
<summary>数学推导（可选看）：分支预测失败的期望代价与 cmov 盈亏平衡点</summary>

设预测命中时的基础代价为 $T_{\text{hit}}$、失误概率为 $p_{\text{miss}}$、每次失误清空流水线的惩罚为 $T_{\text{mp}}$，则平均每元素周期为

$$
T_{\text{avg}} = T_{\text{hit}} + p_{\text{miss}} \cdot T_{\text{mp}}
$$

取 $T_{\text{hit}} = 1.5$、$T_{\text{mp}} = 18$：$p_{\text{miss}} = 0$ 时 1.5；$p_{\text{miss}} = 0.1$ 时 3.3；$p_{\text{miss}} = 0.5$ 时 10.5，后者是前者的 7 倍。

把分支改成 `cmov` 时，两条路径都要计算，设固定代价 $T_{\text{cmov}} = 4.0$、条件跳转命中代价 $T_{\text{hit}} = 1.0$。令两者相等：

$$
T_{\text{hit}} + p^* \cdot T_{\text{mp}} = T_{\text{cmov}}
\implies p^* = \frac{T_{\text{cmov}} - T_{\text{hit}}}{T_{\text{mp}}} = \frac{3.0}{18.0} \approx 16.7\%
$$

所以失误率低于约 16.7% 时条件跳转更划算；高于它且两条分支都安全、无昂贵计算时，`cmov`/位掩码才值得。注意 $T_{\text{hit}}$、$T_{\text{mp}}$、$T_{\text{cmov}}$ 都随微架构变化，面试里说清“取决于失误率与分支代价”比背一个固定数字更重要。

</details>

> [!NOTE]
> `cmov` 并非万能：如果一条分支可能解引用空指针、访问非法地址或做昂贵计算，编译器会主动退回条件跳转。比如 `long v = p ? *p : 0;` 不能无条件提前读 `*p`。这类“有副作用/可能崩溃”的分支，无论失误率多高都不能强行无分支化。

## 完整可运行基准测试与 CPE 拟合脚本

下面的 C 程序 `perf_bench.c` 实现了 `combine4`（1×1）、`combine5`（2×1）、`combine6`（4×4）和 `combine7`（2×1a），并对比了有序数组与随机数组上的条件过滤求和（跳转版 vs 无分支版）。用 `gcc -std=c11 -O2 -Wall -Wextra perf_bench.c -o perf_bench && ./perf_bench` 运行（注：观察纯标量关键路径规律时建议加 `-fno-tree-vectorize` 关闭自动向量化；不同 CPU 与主频下数值会有差异，但比例关系高度稳定）：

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

## 面试高频与速查

**Q：CPI 和 CPE 有什么区别？为什么优化循环更常看 CPE？**
A：CPI 是每条指令的平均周期数，受指令条数和编译器优化影响；CPE 是每个数据元素的平均周期数，直接对应“处理 n 个元素要多久”。循环优化时减少指令数不一定更快（可能拆掉了 ILP 或引入依赖），CPE 更能反映真实吞吐；两者结合看：CPE 高而 CPI 低，说明在等内存或分支，不是指令不够少。

**Q：为什么两个 O(n) 循环实测能差 10 倍？**
A：常见原因按出现频率排序：串行 RAW 依赖链撞延迟界限、分支预测失败、编译器不敢优化（别名/副作用）、寄存器溢出、访问模式不缓存友好。先看 `objdump` 确认循环体，再看 `perf stat` 的 `branch-misses`、IPC 和 cache 指标，最后才怀疑算法。

**Q：循环展开为什么有时完全没用？**
A：展开只减少循环计数和分支，不改变数据依赖。`combine5` 仍是 `(acc*d[i])*d[i+1]` 一条串行链，CPE 不动；要拆依赖必须用多路独立累加（k 路）或重结合（改变括号/运算顺序）。另外展开过度会导致寄存器溢出，反而更慢。

**Q：为什么整数可以自动多路累加，`double` 不行？**
A：无符号整数加减乘在模 2^w 下严格满足结合律与交换律，重排结果逐比特一致；IEEE 754 浮点有舍入，不满足结合律，编译器默认不能改变运算顺序。要并行归约浮点，需手写多路累加并接受精度变化，或显式使用 `-ffast-math`（会放弃 NaN/Inf 语义，慎用）。

**Q：什么是内存别名？`restrict` 起什么作用？**
A：两个指针可能指向同一块内存时，编译器必须假设写一个会影响读另一个，因此无法把 `*xp += *yp; *xp += *yp;` 合并，也无法把 `*dst` 缓存进寄存器。`restrict` 是程序员给出的“本函数内这些指针不重叠”的承诺，编译器据此优化；若承诺不成立，行为未定义。不确定时用局部累加器并明确接口契约。

**Q：分支预测失败代价多大？什么时候该用 `cmov`？**
A：典型 15～20 周期，随机分支（失误率约 50%）可能让每个元素多花 10 周期以上。`cmov` 要算两条路径，固定成本更高；盈亏平衡点取决于失误率和分支代价（常见估算在 15%～20% 附近）。分支高度可预测时保留跳转；数据随机、两条路径安全且便宜时才无分支化。先看 `branch-misses` 再决定。

**Q：`-O3` 和 `-ffast-math` 分别改变了什么？风险是什么？**
A：`-O3` 在 `-O2` 基础上增加更强的循环优化、自动向量化、内联等，仍遵守语言标准；`-ffast-math` 放宽浮点语义（允许重结合、假设无 NaN/Inf、刷新非规格化等），可能改变数值结果和边界行为。科学计算、金融、涉及 NaN 判断的代码不要盲目开；开了就要单独做数值回归测试。

**Q：怎么判断瓶颈是 CPU 算力还是内存？**
A：用 `perf stat` 结合 IPC、`LLC-load-misses`、`dTLB-load-misses` 和字节/周期估算；再对照 Roofline 的算术强度。若 IPC 低且 cache 缺失高，先优化访问模式/分块/预取；若 IPC 高但循环有长依赖链，才做展开多路累加；若分支失误高，先做无分支或数据重排。工具比直觉可靠。

**Q：什么是寄存器溢出？怎么发现？**
A：活跃变量超过架构寄存器数时，编译器把变量存到栈上，循环内多出 `mov (%rsp)`/`mov %rax, (%rsp)`。用 `objdump -d` 看热点循环体，或 `perf stat` 看 load/store 指令数是否随展开因子上升；把展开因子降到 4～8 再测。

**Q：基准测试为什么要写 `volatile` 或打印结果？**
A：如果结果没被使用，编译器会做死代码消除（DCE），循环可能整个消失，测出“0 ms”。把结果写入 `volatile` 全局变量、返回给调用者或打印出来，才能保证循环真的执行；同时用足够大的 N 和多次运行取最小值/中位数，避免计时误差和频率波动。

**一句话记住**：

- 先测量再优化：`perf stat` 看分支/缓存/IPC，`objdump` 看循环体，CPE 看每元素成本。
- 消除别名与副作用，再谈展开；`restrict` 是承诺，不是免费午餐。
- 串行依赖撞延迟，独立操作撞吞吐；k 路累加与重结合是在两者之间找平衡。
- 分支不是越少越好，`cmov` 有固定代价；随机数据才值得无分支化。
- 浮点重结合会改结果；`-ffast-math` 是语义取舍，不是免费加速开关。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 基准测试跑出“0.00 ms”或快到违背物理规律 | 返回值未被使用，编译器把整段循环作为**死代码消除（DCE）** | 把结果写入 `volatile` 全局变量或打印输出；避免只用 `-O0` 测速 |
| 写了 2×1 或 4×1 循环展开后性能纹丝不动 | 依然共用单个累加器，写后读关键路径长度完全没变 | 改用 k×k 多路独立累加器或重新结合括号变换 |
| 展开因子拉到 32 后速度反而骤降 | 活跃变量超出架构寄存器个数，触发**寄存器溢出到栈内存** | 通过 `objdump -d` 检查循环内是否多了 `(%rsp)` 读写；将 k 控在 4～8 |
| 给所有 `if` 都强行改成位掩码后反而变慢 | 原分支命中率极高（例如 99%），`cmov`/掩码多出的依赖开销得不偿失 | 用 `perf stat` 查 `branch-misses` 失误率，仅针对高失误热分支做无分支化 |
| 忘了 `d[i] = 1.00000001` 而随机填 `[0, 10]` 导致乘积秒变 `Inf`/`NaN` | 非规格化数和特殊值在某些老架构上触发**微码慢路径（100+ 周期）** | 基准测试选稳定非溢出输入，并核对结果未退化为 `0`/`Inf`/`NaN` |
| 测出来 CPE 小于 1，和理论对不上 | 开 `-O3` 后编译器自动向量化了（AVX2 一条指令算 4 个 `double`） | 对比标量时加 `-fno-tree-vectorize`；若要看向量化收益，则单独说明并修正“每元素”口径 |
| 同一段代码每次测出来波动 20% 以上 | 睿频、热节流、后台进程、数据未预热、单次计时噪声 | 绑核 `taskset -c 0`、多次运行取最小值/中位数、先预热、固定 CPU 频率，并记录 CPU 型号与编译选项 |
| 加了 `restrict` 后结果偶尔错 | 调用者实际传入了重叠指针，违反 `restrict` 契约，属于 UB | 检查调用点是否真的无别名；公共接口不要把 `restrict` 当默认选项 |
| 用 `-ffast-math` 后出现 `NaN` 判断失效或结果变化 | 该选项放宽浮点语义（允许重结合、假设无 NaN/Inf 等） | 只在对结果不敏感且已做数值回归的模块使用；否则手写多路累加并控制精度 |
| 分支版本在随机数据上慢，换有序数据又“正常”了 | 分支预测器对规律模式命中率高，对随机模式失误率约 50% | 这是正常现象；测试必须覆盖线上真实数据分布，不能只拿有序数据下结论 |

### 排错命令与定位步骤

性能问题不要靠猜，按“编译选项 → 计时 → 硬件计数器 → 汇编”的顺序排查：

```bash
# 1) 先固定编译选项，关闭自动向量化，观察纯标量规律
gcc -std=c11 -O2 -Wall -Wextra -fno-tree-vectorize perf_bench.c -o perf_bench
./perf_bench

# 2) 用 perf stat 看周期、指令、分支与缓存；先跑分支受限的用例
#    某些虚拟机/容器不支持 LLC-load-misses 事件，报 invalid event 时先删掉它
perf stat -e cycles,instructions,branches,branch-misses,LLC-load-misses ./perf_bench

# 3) 看关键循环的汇编：是否有串行 mulsd、是否出现 (%rsp) 溢出、循环是否被展开
objdump -d --no-show-raw-insn perf_bench | sed -n '/<combine4>:/,/^$/p'
objdump -d --no-show-raw-insn perf_bench | sed -n '/<combine6_4x4>:/,/^$/p'

# 4) 找热点函数（需要 perf 权限；生产环境先确认合规）
perf record -g ./perf_bench
perf report --stdio | head -n 40
```

```bash
# 5) 想要更稳定的对照实验：绑核、清空环境噪声、重复运行
taskset -c 0 ./perf_bench
for i in 1 2 3 4 5; do ./perf_bench | grep -E 'combine4|random \+ if'; done
```

定位时重点看四个信号：`branch-misses / branches` 高 → 控制流问题；IPC 低且 `LLC-load-misses` 高 → 内存/缓存问题；循环体有串行 `mulsd`/`addsd` 长链 → 依赖链问题；循环内出现 `(%rsp)` 读写 → 寄存器溢出。`perf` 在容器或云主机上可能受 `perf_event_paranoid` 限制，此时可用 `time`、`taskset`、`rdtsc` 或语言自带基准库做相对比较。

### 工程实践建议

- **先测量再优化**：明确目标是延迟、吞吐还是内存带宽；用火焰图找热点，用微基准验证单个循环，别对冷代码做“优化”。
- **先扫清编译器障碍**：检查别名（`restrict`/局部累加）、循环内函数调用（代码移动）、越界检查与虚函数/回调；这些不改算法就能带来数量级收益。
- **基准测试要可复现**：固定数据分布与规模、防 DCE、多次取最小值/中位数、记录 CPU 型号/主频/编译选项、必要时绑核；随机数据与有序数据都要测。
- **先拆依赖再上 SIMD/多线程**：单路串行链不拆，向量化也救不了；多路累加后再考虑 AVX2/AVX-512，并检查内存带宽是否成为新瓶颈。
- **浮点优化单独评估**：默认保持运算顺序；手写多路累加或开启 `-ffast-math` 时，准备数值回归与边界用例（NaN、Inf、非规格化）。
- **分支优化看数据分布**：用 `perf stat` 确认失误率；有副作用、可能缺页或计算昂贵的分支不要强改 `cmov`。
- **关注可读性与可移植性**：微架构相关的手工优化封装在局部热点，保留标量参考实现与测试；升级编译器/CPU 后重新测量。

## 实战小任务

**目标（约 25 分钟）**：在自己的 Linux x86-64 机器上复现本章两个核心结论：① `combine4` 的 CPE 接近 4，而 4 路累加能把 CPE 降到约 1；② 随机数据上的 `if` 分支失误率接近 50%，而位掩码版本几乎没有数据分支失误。全程用 `perf stat` 作为证据，而不是“感觉快了”。

**步骤 1：写基准程序**。保存为 `cpe_demo.c`：

```c
/* cpe_demo.c：复现 CPE 与分支预测实验；无参数跑计时，if/mask 参数供 perf stat 单独观测 */
#define _POSIX_C_SOURCE 200809L
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static double now_sec(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static volatile double g_sink_d;
static volatile long long g_sink_i;

static double combine4(const double *d, size_t n) {
    double acc = 1.0;
    for (size_t i = 0; i < n; ++i) acc = acc * d[i];
    return acc;
}

static double combine6_4x4(const double *d, size_t n) {
    double a0 = 1.0, a1 = 1.0, a2 = 1.0, a3 = 1.0;
    size_t i = 0;
    for (; i + 3 < n; i += 4) {
        a0 *= d[i]; a1 *= d[i + 1]; a2 *= d[i + 2]; a3 *= d[i + 3];
    }
    double acc = (a0 * a1) * (a2 * a3);
    for (; i < n; ++i) acc *= d[i];
    return acc;
}

static long long sum_if(const int *a, size_t n, int th) {
    long long s = 0;
    for (size_t i = 0; i < n; ++i) {
        if (a[i] >= th) s += a[i];
    }
    return s;
}

static long long sum_mask(const int *a, size_t n, int th) {
    long long s = 0;
    for (size_t i = 0; i < n; ++i) {
        int mask = -(a[i] >= th);
        s += (long long)(a[i] & mask);
    }
    return s;
}

static double best_d(double (*fn)(const double *, size_t), const double *d, size_t n) {
    double best = 1e9;
    for (int r = 0; r < 3; ++r) {
        double t0 = now_sec();
        g_sink_d = fn(d, n);
        double dt = now_sec() - t0;
        if (dt < best) best = dt;
    }
    return best;
}

static double best_i(long long (*fn)(const int *, size_t, int), const int *a, size_t n) {
    double best = 1e9;
    for (int r = 0; r < 3; ++r) {
        double t0 = now_sec();
        g_sink_i = fn(a, n, 128);
        double dt = now_sec() - t0;
        if (dt < best) best = dt;
    }
    return best;
}

int main(int argc, char **argv) {
    const size_t N = 5000000;
    const double GHZ = 3.0; /* 若 CPU 主频不同，请替换成自己的实测主频 */

    double *d = malloc(N * sizeof(double));
    int *a = malloc(N * sizeof(int));
    if (!d || !a) return 1;

    uint32_t seed = 123456789U;
    for (size_t i = 0; i < N; ++i) {
        seed = seed * 1664525U + 1013904223U;
        d[i] = 1.00000001;
        a[i] = (int)(seed % 256U); /* 0..255 均匀分布，th=128 时约 50% 命中 */
    }

    if (argc > 1 && strcmp(argv[1], "if") == 0) {
        g_sink_i = sum_if(a, N, 128);
        return 0;
    }
    if (argc > 1 && strcmp(argv[1], "mask") == 0) {
        g_sink_i = sum_mask(a, N, 128);
        return 0;
    }

    double t1 = best_d(combine4, d, N);
    double t2 = best_d(combine6_4x4, d, N);
    double t3 = best_i(sum_if, a, N);
    double t4 = best_i(sum_mask, a, N);

    printf("=== multiply reduction (N=%zu, ref %.1f GHz) ===\n", N, GHZ);
    printf("combine4 (1x1)   : %6.2f ms | est CPE ≈ %.2f\n", t1 * 1e3, t1 * GHZ * 1e9 / N);
    printf("combine6 (4x4)   : %6.2f ms | est CPE ≈ %.2f\n", t2 * 1e3, t2 * GHZ * 1e9 / N);
    printf("=== branch test (random data, th=128) ===\n");
    printf("if-branch        : %6.2f ms | est CPE ≈ %.2f\n", t3 * 1e3, t3 * GHZ * 1e9 / N);
    printf("mask-branchless  : %6.2f ms | est CPE ≈ %.2f\n", t4 * 1e3, t4 * GHZ * 1e9 / N);
    free(d); free(a);
    return 0;
}
```

**步骤 2：编译并看计时**。必须加 `-fno-tree-vectorize`，否则编译器可能把归约向量化，`combine4` 的 CPE 会明显小于 4。另外，不同 GCC 版本可能把短 `if` 转成 `cmov`，导致 `if` 版本也没有分支失误；用 `-fno-if-conversion -fno-if-conversion2` 可以稳定复现条件分支版本（若你的编译器不识别这两个选项，去掉后先用 `objdump` 确认循环里确实有 `j*` 分支，或换回普通 `-O2` 对比）：

```bash
gcc -std=c11 -O2 -Wall -Wextra -fno-tree-vectorize \
    -fno-if-conversion -fno-if-conversion2 cpe_demo.c -o cpe_demo
./cpe_demo
./cpe_demo
```

典型输出（CPU 型号、主频、内存不同会有波动，重点看比例）：

```text
=== multiply reduction (N=5000000, ref 3.0 GHz) ===
combine4 (1x1)   :   6.80 ms | est CPE ≈ 4.08
combine6 (4x4)   :   1.90 ms | est CPE ≈ 1.14
=== branch test (random data, th=128) ===
if-branch        :  17.40 ms | est CPE ≈ 10.44
mask-branchless  :   4.80 ms | est CPE ≈ 2.88
```

**步骤 3：用 `perf stat` 验证分支**。只跑 `if` 或只跑 `mask` 模式，避免其他循环干扰计数：

```bash
perf stat -e cycles,instructions,branches,branch-misses ./cpe_demo if
perf stat -e cycles,instructions,branches,branch-misses ./cpe_demo mask
```

预期规律：`./cpe_demo if` 的数据分支约 50% 失误，但 `perf` 的 `branch-misses / branches` 会把大量可预测的循环分支（初始化数组的循环、`sum_if` 的循环回边）也算进分母，所以这个比值通常在 15%～25%（约 250 万次失误、约 1500 万次分支）；更直观的是看 `branch-misses` 的绝对量——应在 250 万上下。`./cpe_demo mask` 的失误数应该低几个数量级。若你的机器上 `perf` 报权限错误，先用 `sudo sysctl kernel.perf_event_paranoid=1`（或联系运维）再跑；不能改内核参数时，用 `if` 与 `mask` 的耗时对比作为交叉验证。

**步骤 4：看汇编确认**。确认 `combine4` 循环里确实有一条串行的 `mulsd` 链，`combine6` 有四条独立链：

```bash
objdump -d --no-show-raw-insn cpe_demo | sed -n '/<combine4>:/,/^$/p'
objdump -d --no-show-raw-insn cpe_demo | sed -n '/<combine6_4x4>:/,/^$/p'
```

**验收标准**：

- `combine4` 的估算 CPE 明显高于 `combine6`（典型 3.5～4.5 对 1.0～1.5）；若都小于 1，说明自动向量化没关掉，回到步骤 2 加 `-fno-tree-vectorize`。
- `perf stat` 显示 `if` 模式的 `branch-misses` 在百万量级，`mask` 模式显著更低；能用“每元素期望周期”解释 `if` 与 `mask` 的耗时差。
- 能指出汇编里 `combine4` 的串行乘法链，说明为什么 2×1 展开不能改善它。
- 能说明该实验的局限：主频是假设值、包含少量循环/函数开销、未测内存带宽。

**可选扩展**：把 `combine6_4x4` 改成 8 路，观察 CPE 是否接近 0.5 或反而因寄存器溢出变慢；或对有序数组重复分支实验，验证 `branch-misses` 降到接近 0。

## 本章小结

- **先指标后手段**：CPI 看指令效率，CPE 看每元素成本；`perf stat` 的 cycles/instructions/branches/branch-misses 和 `objdump` 的循环体是两把主尺子。
- **编译器障碍**：内存别名与函数副作用会阻止优化；用局部累加、`restrict`、代码移动和提前计算边界来清障，但 `restrict` 是必须遵守的契约。
- **延迟与吞吐**：串行 RAW 依赖链的下限是延迟 L，独立操作的下限是吞吐量界限；k 路独立累加把延迟界限降到 L/k，重结合改变括号也能拆链。
- **展开不是万能**：2×1/4×1 仍共用累加器，关键路径不变；展开过度会寄存器溢出，k 通常取 4～8，并优先确认没有别名的干扰。
- **分支与 cmov**：随机分支失误率约 50%，惩罚 15～20 周期；`cmov`/掩码有固定成本和副作用限制，是否值得取决于失误率与分支代价，先看 `branch-misses`。
- **查哪里**：先看“常见坑”表与“排错命令”，用 `perf stat`、`objdump -d`、`perf record` 定位；基准测试按“实战小任务”的模板固定数据、防 DCE、多次取最小值。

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
   还可以先检查区间是否相交，不相交再走快速路径、相交走保守路径；但注意指针比较与不同对象之间的比较在 C 标准里也有细节约束。

</details>

**练习 2**：某新款处理器的双精度浮点乘法延迟 5 周期，配有 2 个完全流水化的浮点乘法器（每周期可发射 2 条，即吞吐量界限 0.5 周期/操作）。忽略取指/Load 限制，请问要让 `combine` 连乘循环的理论上界达到吞吐量界限，至少需要展开成几路独立累加器？此时单元素最低 CPE 是多少？

<details>
<summary>参考答案与解题思路</summary>

使用 k 路独立累加器时，每条关键路径每轮处理 1 个元素耗时 5 周期，因此平均到单元素的延迟界限为 5/k。要使延迟界限不高于吞吐量界限 0.5，需满足：

$$
\frac{L}{k} \le T \implies k \ge \frac{5}{0.5} = 10
$$

因此至少需要 **k=10 路独立累加器**（10×10 展开），此时理论最低 CPE 为 **0.50** 周期/元素。若机器同时支持 256 位 AVX2 SIMD（每条指令并行算 4 个 `double`），则吞吐量界限还会进一步压低到 0.5/4=0.125 周期/元素（直到撞上内存带宽墙！）。实际工程还要考虑寄存器数量：10 个累加器加临时变量可能接近或超过 XMM 寄存器数，需要结合 `objdump` 检查溢出。

</details>

**练习 3**：一个处理 N=1,000,000 个整数的过滤循环运行在 3.0 GHz CPU 上。已知单次循环基础执行耗时 1.5 周期，分支预测失败惩罚 18 周期。请分别估算当输入数据为**完全有序**（失误率接近 0）和**均匀随机**（失误率 0.5）时的总耗时（毫秒）及二者的加速比。

<details>
<summary>参考答案与解题思路</summary>

1. **完全有序**（失误率为 0）：
   - 平均 1.5 周期/元素
   - 总耗时 = $10^6 \times 1.5 / (3 \times 10^9) = 0.0005$ 秒 = **0.50 ms**。
2. **均匀随机**（失误率 0.5）：
   - 平均 $1.5 + 0.5 \times 18 = 10.5$ 周期/元素
   - 总耗时 = $10^6 \times 10.5 / (3 \times 10^9) = 0.0035$ 秒 = **3.50 ms**。
3. **加速比**：$3.50 / 0.50 = \mathbf{7.00\times}$。

说明：这是只计分支代价的简化模型，真实程序还受内存访问、循环开销和 CPU 主频影响；另外这里假设“有序”意味着分支几乎全命中，若有序数据本身周期性交替则不一定。

</details>

**练习 4**：为什么对于 `unsigned` 整数数组的循环求和，`sum += a[i]` 在只写单路代码的情况下，有时 GCC `-O3` 会**自动**帮你做展开和 SIMD 向量化（类似多路累积），而对于 `double` 数组连乘或求和，GCC 默认 `-O3` 却**不敢**这样做？

<details>
<summary>参考答案与解题思路</summary>

关键在于**代数结合律**！

- 无符号整数加法与乘法本质上是模 $2^w$ 环上的运算，**严格满足交换律与结合律**：$((a + b) + c) + d \equiv (a + c) + (b + d) \pmod{2^w}$，无论如何重排与分组，结果逐比特完全一致。
- 浮点数（IEEE 754）存在舍入误差，**不满足严格结合律**（回忆第 1 章 `(1e20f + 1.0f) - 1e20f == 0` 而 `1e20f - 1e20f + 1.0f == 1`）。因此遵守 IEEE 规范的编译器在默认 `-O3` 下绝不敢改变浮点运算的分组顺序；只有当你显式传递 `-ffast-math` 或手工拆成多路累加器，编译器才会放手执行多路归约与 SIMD 向量化。

补充：即使开启了 `-ffast-math`，自动向量化还取决于目标指令集（`-march=native`/`-mavx2`）、数据对齐和别名分析，未必一定发生；用 `objdump` 确认比看编译选项更可靠。

</details>
