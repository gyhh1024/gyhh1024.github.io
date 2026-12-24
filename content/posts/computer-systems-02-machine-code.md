---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 2
series_title: 计算机系统原理
tags: [x86-64, 汇编, 栈帧]
title: 计算机系统原理 02 · x86-64 机器级表示与栈帧剖析
summary: 从排错视角拆解 x86-64：看懂寄存器与调用约定、会读反汇编和 gdb 栈帧、算对结构体对齐、理解栈溢出与 Canary/NX/ASLR；附可运行 C、objdump/gdb 命令与常用面试速查。
---

## 本章目标与前置知识

高级语言把变量、循环和函数调用包装得井井有条，但在 CPU 眼里只有平坦的字节数组、一组寄存器和一条按顺序（或被跳转打断）前进的指令流。读懂 x86-64 汇编并非为了手写汇编程序，而是为了在面对诡异崩溃、反常性能回退、结构体意外膨胀或安全漏洞时，能够直接看穿编译器与硬件之间的契约。

学完本章后，你应当能够：

- 说出 16 个通用寄存器在 System V ABI 中的分工，分清 caller-saved 与 callee-saved，读懂函数序言和尾声。
- 计算任意 `Imm(rb, ri, s)` 的有效地址，解释编译器为什么爱用 `leaq` 做整数算术。
- 根据 `cmp` 后的条件码判断无符号与有符号大小，知道 `cmov` 在什么场景会引发段错误。
- 用 gdb 看栈帧、用 `objdump -d` 读循环和调用点，定位栈对齐、返回地址和参数传递问题。
- 精确计算结构体偏移、填充和总大小并重排优化；能解释栈溢出与 Canary、NX、ASLR 的作用边界。
- 面试能答调用约定、栈帧布局、结构体对齐、`cmov` 与栈溢出防护等高频题。

**前置知识**：第 1 章的补码表示、无符号与有符号溢出以及字节序概念（本章汇编默认采用 Linux / GCC 生态常用的 AT&T 语法：源操作数在前，目的操作数在后，寄存器带 `%` 前缀，立即数带 `$` 前缀）。

## 程序员视角：这章用在哪

你大概率不会去写汇编，但你一定会遇到：线上 core dump 里一串看不懂的地址、只在 release 出现的段错误、`bt` 里满屏的 `??`、结构体跨进程/跨语言传过去突然变大、Python `ctypes` 或 Rust FFI 调 C 回调时参数错位、以及安全扫描报“栈溢出风险”。这些问题的共同语言就是本章的 ABI、栈帧和内存布局。会读汇编不是为了炫技，而是为了在“源码看起来没问题”时，能顺着寄存器和栈把最后一公里走完。

不做算法工程师，这些同样是硬通货。面试里“函数调用时参数怎么传”“为什么入口栈是 16 字节对齐”“结构体为什么大了一圈”“`cmov` 有什么坑”“Canary/NX/ASLR 各防什么”几乎必问；工作中，结构体布局直接影响内存占用和缓存行利用率，帧指针是否保留决定火焰图好不好看，栈保护与编译选项是安全基线，跨语言调用则要求你理解 C ABI 而不是只会写 `extern "C"`。至于 x86 指令编码、条件码的完整布尔证明、红区与 16 字节对齐的完整账本，可以先跳过，需要时再展开折叠块。

- **崩溃排查**：core dump、`gdb bt`、`info registers`、`x/` 看栈；release 版本崩溃优先怀疑栈越界、野指针、ABI 不一致。
- **性能与内存**：结构体按对齐值降序重排、避免 packed、关注缓存行；`-fno-omit-frame-pointer` 对火焰图和 `bt` 可读性的影响。
- **跨语言与 FFI**：C ABI、Python `ctypes`、Rust FFI、JNI、回调与可变参数；一定要按 ABI 传参，不能“能跑就行”。
- **安全**：栈缓冲区溢出、Canary、NX、ASLR、RELRO、ROP；理解每道防线防什么、绕什么，面试常考。
- **可以先跳过**：指令二进制编码、条件码公式的完整推导、16 字节对齐的地址账本、红区细节；先学会用 `gdb`/`objdump` 和数结构体偏移。

## 16 个通用寄存器与 System V ABI 契约

x86-64 处理器提供了 **16 个 64 位通用整数寄存器**（`%rax` 到 `%r15`），此外还有指令指针 `%rip`、标志寄存器 `%rflags` 以及用于浮点和 SIMD 的 `%xmm0`～`%xmm15`（扩展至 AVX-512 为 `%zmm`）。

每个 64 位通用寄存器都可以按低 32 位、低 16 位和低 8 位独立寻址。这里藏着一条 x86-64 架构极其关键的硬件规则：

> [!IMPORTANT]
> **写入 32 位子寄存器（如 `%eax`）时，硬件会自动把该寄存器的高 32 位清零**；而写入 16 位（`%ax`）或 8 位（`%al`）子寄存器时，高 48 位或高 56 位保持不变！这样做是为了打破假数据依赖（False Dependency），方便乱序执行 CPU 做寄存器重命名。正因如此，编译器哪怕要给 64 位寄存器清零，也总是发 `xorl %eax, %eax`（编码比 `xorq %rax, %rax` 短 1 字节）而非 `movq $0, %rax`。

在 Linux、macOS 与 BSD 共同遵循的 **System V AMD64 ABI** 中，16 个通用寄存器的职责严格规定如下：

| 64 位名 | 32/16/8 位别名 | ABI 约定角色 | 保存责任 |
| --- | --- | --- | --- |
| `%rax` | `%eax` / `%ax` / `%al` | 函数返回值（低 64 位） | Caller-Saved |
| `%rbx` | `%ebx` / `%bx` / `%bl` | 通用被调用者保存 | **Callee-Saved** |
| `%rcx` | `%ecx` / `%cx` / `%cl` | 第 4 个整型参数（兼移位计数 `%cl`） | Caller-Saved |
| `%rdx` | `%edx` / `%dx` / `%dl` | 第 3 个整型参数（兼高 64 位返回/乘除） | Caller-Saved |
| `%rsi` | `%esi` / `%si` / `%sil` | 第 2 个整型参数 | Caller-Saved |
| `%rdi` | `%edi` / `%di` / `%dil` | 第 1 个整型参数 | Caller-Saved |
| `%rbp` | `%ebp` / `%bp` / `%bpl` | 可选栈帧指针（`-fomit-frame-pointer` 可作通用） | **Callee-Saved** |
| `%rsp` | `%esp` / `%sp` / `%spl` | 栈顶指针（始终指向栈的最低已用地址） | 专用（需恢复原值） |
| `%r8` | `%r8d` / `%r8w` / `%r8b` | 第 5 个整型参数 | Caller-Saved |
| `%r9` | `%r9d` / `%r9w` / `%r9b` | 第 6 个整型参数 | Caller-Saved |
| `%r10`～`%r11` | `%r10d` / `%r10w` / `%r10b` | 临时寄存器（`%r10` 在 syscall 替 `%rcx`） | Caller-Saved |
| `%r12`～`%r15` | `%r12d` / `%r12w` / `%r12b` | 通用被调用者保存 | **Callee-Saved** |

除了前 6 个整型/指针参数依次放入 `%rdi, %rsi, %rdx, %rcx, %r8, %r9` 之外，System V ABI 还有三条必须牢记的铁律：

1. **浮点参数与超长参数**：前 8 个浮点参数走 `%xmm0`～`%xmm7`（独立于整型计数）；第 7 个及以上的整型参数通过**栈**传递，调用者把第 7 个参数放到栈顶 `0(%rsp)` 处，第 8 个放到 `8(%rsp)`，依此类推（即从右到左压栈）。注意在**被调用函数入口**，因为 `call` 压入了返回地址，第 7 个参数位于 `8(%rsp)`、第 8 个位于 `16(%rsp)`。
2. **16 字节栈对齐**：在执行 `call` 指令的**前一刻**，`%rsp` 必须是 16 的倍数，因为函数内部常会使用要求 16 字节对齐的 SSE 指令（如 `movaps`）。`call` 本身会把 8 字节返回地址压入栈中，所以**刚进入被调用函数的第一条指令时，`%rsp` 除以 16 余 8**！因此函数序言里常能看到 `subq $8, %rsp` 或 `pushq %rbp`（再减 8 字节）以重新恢复 16 字节对齐。
3. **红区（Red Zone）**：叶子函数（不再调用其他函数的函数）可以合法地使用 `%rsp` 下方（低地址方向）最多 **128 字节**作为临时存储而无需显式移动 `%rsp`。内核中断与信号处理保证不会踩踏这片区域（Linux 内核本身编译时使用 `-mno-red-zone`）。

> [!NOTE]
> 以上是 Linux/macOS/BSD 的 System V ABI。**Windows x64 不同**：前 4 个整型参数在 `%rcx/%rdx/%r8/%r9`，调用者还要预留 32 字节 shadow space，callee-saved 寄存器集合也不同；ARM64 又是另一套（前 8 个参数在 `x0`～`x7`）。做跨平台 FFI 时不要假设一套 ABI 通吃。

## 寻址模式与 `leaq` 的双重身份

x86-64 最灵活内存操作数格式是比例变址寻址 `Imm(rb, ri, s)`，其有效地址（Effective Address）计算公式为：

$$
\mathrm{Addr} = \mathrm{Imm} + R[r_b] + R[r_i] \cdot s
$$

其中 `Imm` 是有符号常偏移（Displacement），`rb` 是基址寄存器，`ri` 是变址寄存器，比例因子 `s` **只能取 `{1, 2, 4, 8}`**（恰好对应 `char`、`short`、`int`、`long`/`double` 的字节宽度）。

举例来说，若 `%rdx = 0x1000`、`%rcx = 0x10`，则操作数 `0x100(%rdx, %rcx, 8)` 指向的地址是 `0x100 + 0x1000 + 0x10 * 8 = 0x1180`。

这一寻址硬件原本是为了加速数组元素 `a[i]` 与结构体字段 `ptr->field` 访问而设计的。但指令 **`leaq S, D`**（Load Effective Address）巧妙地复用了地址计算单元（AGU），却**根本不访问内存**——它只是把源操作数的有效地址值直接写入目的寄存器 `D`！因此编译器热衷于用 `leaq` 完成乘以 3、5、9 以及带偏置的加法：

```asm
; 假设 %rdi 存放变量 x
leaq  (%rdi,%rdi,2), %rax    ; %rax = x + 2*x = 3*x（1 周期完成，不碰内存）
leaq  7(%rax,%rax,4), %rax   ; %rax = 5*(3*x) + 7 = 15*x + 7
```

相比之下，`movq 8(%rdi), %rax` 会真的去读地址 `%rdi + 8` 处的 8 字节内存，而 `leaq 8(%rdi), %rax` 只是算 `%rdi + 8` 的数值，且**不改变任何条件码**。这也是为什么反汇编里看到 `leaq` 不要条件反射地认为它在“取地址”——它经常只是在做算术。

## 条件码、跳转指令与 `cmov` 无分支化

CPU 内部有一组单比特状态位（位于 `%rflags` 中），称为**条件码（Condition Codes）**，算术逻辑指令会顺带更新它们：

- **`CF`（Carry Flag，进位标志）**：最近一次操作最高位产生了进位或借位，用来检测**无符号溢出**。
- **`ZF`（Zero Flag，零标志）**：最近一次结果恰好为 `0`。
- **`SF`（Sign Flag，符号标志）**：最近一次结果的最高有效位为 `1`（补码视角为负）。
- **`OF`（Overflow Flag，溢出标志）**：最近一次操作发生了**补码有符号溢出**。

比较指令 `cmpq b, a`（注意 AT&T 顺序计算的是 **`a - b`**！）和 `testq b, a`（计算 `a & b`）只更新条件码而丢弃结果。随后的 `set*`、`j*` 或 `cmov*` 组合读取这些标志得出大小关系：

| 助记后缀 | 语义（针对 `cmp b, a`） | 条件码逻辑 | 适用类型 |
| --- | --- | --- | --- |
| `e` / `z` | `a = b` | `ZF` | 通用 |
| `ne` / `nz` | `a != b` | `!ZF` | 通用 |
| `l` | `a < b` | `SF ^ OF` | 有符号 |
| `le` | `a <= b` | `(SF ^ OF) \| ZF` | 有符号 |
| `g` | `a > b` | `!(SF ^ OF) && !ZF` | 有符号 |
| `ge` | `a >= b` | `!(SF ^ OF)` | 有符号 |
| `b` | `a < b` | `CF` | 无符号 |
| `be` | `a <= b` | `CF \| ZF` | 无符号 |
| `a` | `a > b` | `!CF && !ZF` | 无符号 |
| `ae` | `a >= b` | `!CF` | 无符号 |

直观验证：`a = -5, b = 3` 时无溢出，`a - b = -8` 为负，`SF ^ OF = 1` 判为小于；`a = INT64_MIN, b = 1` 时负溢出回绕成 `INT64_MAX`，`SF = 0, OF = 1`，异或后仍然判为小于。完整的布尔定义见折叠块：

<details>
<summary>数学推导（可选看）：OF 的布尔定义与 SF^OF 为何能判定有符号大小</summary>

设 ALU 执行 `a - b` 得到结果 $t$。有符号溢出 $OF$ 发生在两个操作数异号、且结果的符号与 $a$ 不同的时候：

$$
\mathrm{OF} = \big((a < 0) \neq (b < 0)\big) \land \big((t < 0) \neq (a < 0)\big)
$$

其中 $t$ 是 $w$ 位回绕后的结果。为什么有符号小于要看 $SF \oplus OF$？设 `a = -5, b = 3`，无溢出（$OF=0$），`a - b = -8`（$SF=1$），$1 \oplus 0 = 1$ 为真。再设 `a = INT64_MIN, b = 1`，`a - b` 负溢出回绕为 `INT64_MAX`（$SF=0, OF=1$），$0 \oplus 1 = 1$ 依然为真：异或恰好抵消了溢出导致的符号翻转。无符号比较则只看借位 $CF$，因为无符号减法的借位就是“不够减”。

`testq b, a` 计算 `a & b` 并更新 `ZF/SF`，常用于判零、判符号位与位掩码判断；`cmpq` 与 `testq` 都不会保存结果，只留下标志供 `set*`/`j*`/`cmov*` 使用。

</details>

### 条件传送 `cmov` 与副作用陷阱

传统 `if-else` 翻译为条件跳转 `jl .L_else`。一旦分支结果难以预测，流水线推测执行错误会浪费 15～20 个时钟周期（详见第 4 章）。**条件传送指令 `cmov*`** 把控制依赖转化为**数据依赖**：先同时算出两条分支的值，再根据条件码决定是否覆盖目标寄存器，彻底消灭分支！

```c
long absdiff_branchless(long x, long y) {
    return (x < y) ? (y - x) : (x - y);
}
```

GCC 在 `-O2` 下会生成无跳转代码：

```asm
absdiff_branchless:
    movq    %rsi, %rdx      ; %rdx = y
    subq    %rdi, %rdx      ; %rdx = y - x（分支 1，提前算好）
    movq    %rdi, %rax      ; %rax = x
    subq    %rsi, %rax      ; %rax = x - y（分支 2，提前算好）
    cmpq    %rsi, %rdi      ; 比较 x 与 y
    cmovl   %rdx, %rax      ; 若 x < y，则把 %rdx 覆盖进 %rax
    ret
```

> [!WARNING]
> **切勿对带副作用或可能崩溃的分支强行改写成条件传送思维**！比如 `long val = p ? *p : 0;`。如果编译器愚蠢地提前执行 `movq (%rdi), %rdx` 再用 `cmov`，当 `p == NULL` 时程序会立刻触发段错误 `SIGSEGV`！同样，如果两条分支分别包含耗时 100 周期的复杂计算或除零风险，编译器会主动放弃 `cmov` 而退回条件跳转。`cmov` 只是“把控制依赖变数据依赖”的工具，不是“所有 if 都该消灭”。

## 过程调用与递归栈帧剖析

进程的用户态栈从**高地址向低地址生长**。每次发生函数调用，CPU 会遵循一套极简而优雅的协议来创建和销毁**栈帧（Stack Frame）**：

1. **`call target`**：将紧随 `call` 的下一条指令地址（返回地址）压栈（`%rsp -= 8; *%rsp = %rip`），然后跳转至 `target`。
2. **序言（Prologue）**：被调用函数保存它将修改的 callee-saved 寄存器（如 `%rbx`, `%rbp`），并为局部数组或溢出到栈上的寄存器分配空间（`subq $N, %rsp`），保证进一步 `call` 之前 `%rsp` 回到 16 字节对齐。
3. **函数体**：执行计算；若需传递第 7+ 参数，写到栈顶偏移 `0(%rsp), 8(%rsp)...` 处。
4. **尾声（Epilogue）**：恢复 callee-saved 寄存器，释放栈空间（`addq $N, %rsp`），最后执行 **`ret`**——从栈顶弹出 8 字节返回地址装入 `%rip`，控制权精准回归调用者。

考虑经典的非尾递归阶乘函数（为了清楚展示栈帧状态保存，关闭尾调用优化并观察 `%rbx` 保存）：

```c
long fact(long n) {
    if (n <= 1) return 1;
    return n * fact(n - 1);
}
```

当 `main` 调用 `fact(3)` 时，递归展开至基准情况 `fact(1)` 的那一瞬间，栈内存从高地址到低地址的真实快照如下图所示：

```svg
<!-- caption: 图 2-1：调用 fact(3) 展开至 fact(1) 时的 x86-64 运行时栈帧布局（高地址向低地址生长） -->
<svg viewBox="0 0 760 365" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrDown" viewBox="0 0 10 10" refX="5" refY="8" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 1 1 L 5 9 L 9 1 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arrPtr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="349" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">递归调用 fact(3) → fact(2) → fact(1) 时的栈帧快照（System V ABI）</text>

  <!-- Growth direction arrow on left -->
  <line x1="56" y1="68" x2="56" y2="322" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arrDown)"/>
  <text x="56" y="57" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-muted)">高地址</text>
  <text x="56" y="340" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-muted)">低地址</text>
  <text x="36" y="195" text-anchor="middle" font-size="11" fill="var(--svg-accent)" transform="rotate(-90 36 195)">栈增长方向 (push / sub)</text>

  <!-- Stack column x=200..520 (width 320) -->
  <!-- Caller: main -->
  <rect x="200" y="52" width="320" height="44" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="360" y="79" text-anchor="middle" font-size="12" fill="var(--svg-muted)">main 栈帧（含第 7+ 参数区域、局部变量等）</text>
  <text x="188" y="96" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x100</text>

  <!-- fact(3) frame -->
  <rect x="200" y="96" width="320" height="34" rx="0" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="360" y="117" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">返回地址 → main 内 call 后下一条指令 (8B)</text>
  <text x="188" y="118" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x0F8</text>

  <rect x="200" y="130" width="320" height="34" rx="0" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="360" y="151" text-anchor="middle" font-size="12" fill="var(--svg-ink)">保存的调用者 %rbx（callee-saved，8B）</text>
  <text x="188" y="152" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x0F0</text>

  <!-- Brace for fact(3) -->
  <path d="M 530 100 L 542 100 L 542 160 L 530 160" fill="none" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="554" y="126" font-size="12" font-weight="600" fill="var(--svg-accent)">fact(3) 帧 (16B)</text>
  <text x="554" y="143" font-size="11" fill="var(--svg-muted)">此时 %rbx = 3，16B 已对齐</text>

  <!-- fact(2) frame -->
  <rect x="200" y="164" width="320" height="34" rx="0" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="360" y="185" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">返回地址 → fact(3) 内 mulq 处 (8B)</text>
  <text x="188" y="186" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x0E8</text>

  <rect x="200" y="198" width="320" height="34" rx="0" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="360" y="219" text-anchor="middle" font-size="12" fill="var(--svg-ink)">保存的 fact(3) 的 %rbx = 3 (8B)</text>
  <text x="188" y="220" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x0E0</text>

  <path d="M 530 168 L 542 168 L 542 228 L 530 228" fill="none" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="554" y="194" font-size="12" font-weight="600" fill="var(--svg-teal)">fact(2) 帧 (16B)</text>
  <text x="554" y="211" font-size="11" fill="var(--svg-muted)">此时 %rbx = 2，16B 已对齐</text>

  <!-- fact(1) frame -->
  <rect x="200" y="232" width="320" height="34" rx="0" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="360" y="253" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">返回地址 → fact(2) 内 mulq 处 (8B)</text>
  <text x="188" y="254" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x0D8</text>

  <rect x="200" y="266" width="320" height="34" rx="0" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="360" y="287" text-anchor="middle" font-size="12" fill="var(--svg-ink)">保存的 fact(2) 的 %rbx = 2 (8B)</text>
  <text x="188" y="288" text-anchor="end" font-size="11" font-family="monospace" fill="var(--svg-muted)">...0x0D0</text>

  <path d="M 530 236 L 542 236 L 542 296 L 530 296" fill="none" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="554" y="262" font-size="12" font-weight="600" fill="var(--svg-green)">fact(1) 帧 (16B)</text>
  <text x="554" y="279" font-size="11" fill="var(--svg-muted)">命中 n ≤ 1，设 %rax = 1 返回</text>

  <!-- Red Zone below %rsp -->
  <rect x="200" y="300" width="320" height="38" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="5 3"/>
  <text x="360" y="323" text-anchor="middle" font-size="11" fill="var(--svg-muted)">未分配区域（含 128B Red Zone，仅叶子函数可用）</text>

  <!-- %rsp pointer -->
  <text x="115" y="304" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-rose)">%rsp</text>
  <line x1="138" y1="300" x2="196" y2="300" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arrPtr)"/>
  <text x="360" y="352" text-anchor="middle" font-size="11" fill="var(--svg-muted)">说明：每个 frame 恰好 16B（8B 返回地址 + 8B saved %rbx），所以进入函数后压一次 %rbx 即恢复 16B 对齐！</text>
</svg>
```

请留意图中 `0x0F8 -> 0x0F0 -> 0x0E8 -> 0x0E0 -> 0x0D8 -> 0x0D0` 这组地址变化！因为 `main` 调用 `fact(3)` 前 `%rsp = 0x100`（16 的倍数），`call` 压入返回地址后 `%rsp = 0x0F8`（模 16 余 8），接着 `pushq %rbx` 再减 8 恰好回到 `0x0F0`（重新 16 字节对齐）。若编译器开启**尾递归优化**（Tail Call Optimization），它甚至会在函数末尾直接用 `jmp` 跳回函数入口复用当前栈帧，把 O(n) 栈空间压成 O(1)。

<details>
<summary>数学推导（可选看）：16 字节栈对齐的地址账本与红区</summary>

System V AMD64 ABI 规定：`call` 指令执行前 `%rsp` 必须是 16 的倍数。`call` 本身把 8 字节返回地址压栈，所以刚进入被调用函数时 `%rsp` 模 16 余 8。若函数序言执行 `pushq %rbp`，`%rsp` 再减 8，恰好回到 16 的倍数；否则需要 `subq $8, %rsp` 补一次减法。之后每分配 16 字节的倍数，对齐都保持不变；若分配了非 16 倍数的局部空间，还要再做一次调整，保证下一次 `call` 前 `%rsp` 仍是 16 的倍数。

以 `main` 调用 `fact(3)` 为例（`main` 调用前 `%rsp = 0x100`）：

- `call fact(3)` 压入返回地址，`%rsp = 0x0F8`（模 16 余 8）；
- `fact(3)` 序言 `pushq %rbx`，`%rsp = 0x0F0`（16 的倍数）；
- 递归 `call fact(2)` 前不改变对齐，入口 `%rsp = 0x0E8`，`pushq %rbx` 后 `0x0E0`；
- 递归 `call fact(1)` 同理，入口 `0x0D8`，`pushq %rbx` 后 `0x0D0`。

这就是图 2-1 中每个 fact 帧恰好占 16 字节（8 字节返回地址 + 8 字节 saved `%rbx`）的原因。

**红区（Red Zone）**：ABI 允许叶子函数（不再调用其他函数）使用 `%rsp` 下方最多 128 字节做临时存储而不移动 `%rsp`；信号处理和内核保证不踩踏这片区域。Linux 内核自身用 `-mno-red-zone` 编译。注意：一旦函数里还要 `call` 别的函数，红区就不再安全。

**尾调用优化**：若函数末尾是 `return f(...)` 且没有额外收尾工作，编译器可能用 `jmp` 复用当前栈帧，把 O(n) 栈空间压到 O(1)。`-O0` 下通常看不到，调试递归时不要假设它会生效。

</details>

## 结构体内存对齐与填充字节计算

在 x86-64 上，虽然部分非对齐访存不会直接崩溃，但会带来跨缓存行（Cache Line）甚至跨页分裂的性能惩罚，且某些 SIMD 指令和原子操作强制要求地址对齐。因此 C 编译器遵循严格的两条**对齐规则（Alignment Rules）**：

1. **成员内部对齐**：每个标量成员的对齐值通常等于其大小：`char` 为 1、`short` 为 2、`int` 为 4、`long`/`double`/指针为 8。成员的起始偏移量必须是其对齐值的整数倍；数组按元素类型对齐，嵌套结构体按其内部最大成员对齐值对齐。
2. **结构体整体尾填充**：整个结构体的总大小必须是**所有成员中最大对齐值**的整数倍。这样才能保证在结构体数组 `arr[i]` 中，**每一个元素**的每一个成员都依然对齐。

假设我们粗心写下 `struct Bad` 与经过**按对齐值降序重排**的 `struct Good`：

```c
struct Bad {
    char  a;   /* 1B */
    long  b;   /* 8B */
    char  c;   /* 1B */
    int   d;   /* 4B */
    short e;   /* 2B */
};

struct Good {
    long  b;   /* 8B */
    int   d;   /* 4B */
    short e;   /* 2B */
    char  a;   /* 1B */
    char  c;   /* 1B */
};
```

两者包含的**完全相同的有效数据只有 1+8+1+4+2 = 16 字节**，但逐成员对齐后的真实内存布局差异高达 **2 倍**：

| 结构体 | 各成员偏移（字节） | `sizeof` | 有效数据 | 填充 |
| --- | --- | --- | --- | --- |
| `struct Bad` | `a=0, b=8, c=16, d=20, e=24` | 32 | 16 | 16 |
| `struct Good` | `b=0, d=8, e=12, a=14, c=15` | 16 | 16 | 0 |

```svg
<!-- caption: 图 2-2：结构体成员重排前后的字节布局对比（struct Bad 占 32B，浪费 16B 填充；struct Good 占 16B，零浪费） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="744" height="234" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">结构体对齐与填充字节对比（每格 = 1 字节，总刻度 0..31）</text>

  <!-- Byte ruler: x starts at 40, each byte = 21px, 32 bytes = 672px (40..712) -->
  <text x="50" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">0</text>
  <text x="134" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">4</text>
  <text x="218" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">8</text>
  <text x="302" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">12</text>
  <text x="386" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">16</text>
  <text x="470" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">20</text>
  <text x="554" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">24</text>
  <text x="638" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">28</text>
  <text x="702" y="57" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">31</text>

  <!-- struct Bad label -->
  <text x="40" y="77" font-size="12" font-weight="600" fill="var(--svg-rose)">struct Bad — sizeof = 32B（有效 16B，填充 16B，利用率 50%）</text>
  <!-- a: 0 (1B = 21px) -->
  <rect x="40" y="84" width="21" height="42" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="50.5" y="109" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">a</text>
  <!-- pad: 1..7 (7B = 147px) -->
  <rect x="61" y="84" width="147" height="42" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="134.5" y="109" text-anchor="middle" font-size="11" fill="var(--svg-muted)">pad (7B)</text>
  <!-- b: 8..15 (8B = 168px) -->
  <rect x="208" y="84" width="168" height="42" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="292" y="109" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">long b (8B)</text>
  <!-- c: 16 (1B = 21px) -->
  <rect x="376" y="84" width="21" height="42" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="386.5" y="109" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">c</text>
  <!-- pad: 17..19 (3B = 63px) -->
  <rect x="397" y="84" width="63" height="42" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="428.5" y="109" text-anchor="middle" font-size="10" fill="var(--svg-muted)">pad(3)</text>
  <!-- d: 20..23 (4B = 84px) -->
  <rect x="460" y="84" width="84" height="42" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="502" y="109" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">int d (4)</text>
  <!-- e: 24..25 (2B = 42px) -->
  <rect x="544" y="84" width="42" height="42" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="565" y="109" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">e(2)</text>
  <!-- tail pad: 26..31 (6B = 126px) -->
  <rect x="586" y="84" width="126" height="42" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="649" y="109" text-anchor="middle" font-size="11" fill="var(--svg-muted)">尾填充 (6B)</text>

  <!-- struct Good label -->
  <text x="40" y="159" font-size="12" font-weight="600" fill="var(--svg-green)">struct Good — sizeof = 16B（按对齐值降序重排，填充 0B，利用率 100%！）</text>
  <!-- b: 0..7 -->
  <rect x="40" y="166" width="168" height="42" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="124" y="191" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">long b (8B)</text>
  <!-- d: 8..11 -->
  <rect x="208" y="166" width="84" height="42" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="250" y="191" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">int d (4)</text>
  <!-- e: 12..13 -->
  <rect x="292" y="166" width="42" height="42" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="313" y="191" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">e(2)</text>
  <!-- a: 14 -->
  <rect x="334" y="166" width="21" height="42" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="344.5" y="191" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">a</text>
  <!-- c: 15 -->
  <rect x="355" y="166" width="21" height="42" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="365.5" y="191" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">c</text>
  <!-- Saved space indicator -->
  <rect x="380" y="166" width="332" height="42" rx="4" fill="none" stroke="var(--svg-green)" stroke-width="1.2" stroke-dasharray="6 4"/>
  <text x="546" y="191" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">节省 16 字节（每个 64B Cache 行可多装一倍对象！）</text>

  <text x="380" y="230" text-anchor="middle" font-size="11" fill="var(--svg-muted)">提示：除非定义硬件寄存器或网络线协议报文，尽量避免 __attribute__((packed))，因为它会导致非对齐访存变慢。</text>
</svg>
```

在一个拥有 1000 万个节点的内存索引或高频交易订单簿里，仅仅调整成员声明顺序，就能直接省下 160 MB 内存并让 CPU Cache 命中率飙升！完整的逐字节账本如下：

<details>
<summary>数学推导（可选看）：结构体偏移、填充与数组步长的完整账本</summary>

对齐规则可以写成两条递推：

- 成员 $i$ 的偏移量 = 把“上一个成员结束位置”向上取整到该成员对齐值 $a_i$ 的倍数；
- 结构体总大小 = 把“最后一个成员结束位置”向上取整到最大对齐值 $A_{\max}$ 的倍数。

对 `struct Bad`（`char a; long b; char c; int d; short e;`）：

- `a`：偏移 0，占 1 字节；当前结束位置 1。
- `b`（对齐 8）：把 1 向上取整到 8，偏移 8，占 8 字节；结束位置 16。
- `c`（对齐 1）：偏移 16，占 1 字节；结束位置 17。
- `d`（对齐 4）：把 17 向上取整到 20，偏移 20，占 4 字节；结束位置 24。
- `e`（对齐 2）：偏移 24，占 2 字节；结束位置 26。
- 尾部：最大对齐值 $A_{\max}=8$，把 26 向上取整到 32；总大小 32 字节。

对 `struct Good`（`long b; int d; short e; char a; char c;`）：`b` 偏移 0，`d` 偏移 8，`e` 偏移 12，`a` 偏移 14，`c` 偏移 15，结束位置 16，恰好是 8 的倍数，总大小 16 字节。

**为什么尾部必须填充？** 结构体数组的元素间隔就是 `sizeof(struct)`。若总大小不是 $A_{\max}$ 的倍数，第二个元素的 `long` 成员就会落在非 8 的倍数地址上。把总大小向上取整到 $A_{\max}$ 的倍数，才能保证数组中每个元素的每个成员都满足对齐。

**为什么不建议 `__attribute__((packed))`？** 它会取消填充，让成员落在非对齐地址；x86-64 上通常能跑但可能跨缓存行、某些 SIMD/原子指令直接异常，ARM 等架构上可能触发对齐故障或由内核慢速模拟。只有协议报文/硬件寄存器这类必须逐字节对齐的场景才用，并配合显式序列化。

</details>

## 栈缓冲区溢出原理与现代三大缓解机制

由于栈上局部数组（如 `char buf[64]`）位于**低地址**，向高地址方向顺序写入，而**保存的 `%rbp` 和返回地址**恰好就紧挨在它的**高地址**上方。一旦使用不检查长度的函数（经典的 `gets()`、`strcpy()` 或未限制宽度的 `scanf("%s", buf)`）输入超过 64 字节的数据，多余字节就会一路向上覆盖返回地址。

当该函数执行 `ret` 时，CPU 盲目地把被攻击者篡改过的 8 字节当成合法返回地址装入 `%rip`。在早期没有防护的年代，攻击者只需把一段恶意机器码（Shellcode）写入 `buf`，再把返回地址改写成 `buf` 的栈地址，即可完成任意代码执行（即 Stack Smashing）。即便不允许栈执行，也可以把返回地址改成程序自身或 `libc` 中的现有函数（`ret2libc` / ROP 面向返回编程）。

下面这个最小示例只用于本地观察防护效果（不要用它写攻击代码）。它故意用 `strcpy` 把命令行参数拷进 16 字节的栈缓冲区：

```c
/* stack_demo.c：越界写入观察 Canary/ASan 如何拦截；仅用于本地实验 */
#include <stdio.h>
#include <string.h>

static void copy_name(const char *name) {
    char buf[16];
    strcpy(buf, name); /* 危险：不检查长度；应改为 snprintf(buf, sizeof buf, "%s", name) */
    printf("name = %s\n", buf);
}

int main(int argc, char **argv) {
    const char *name = (argc > 1) ? argv[1] : "alice";
    copy_name(name);
    return 0;
}
```

```bash
# 正常输入 + 超长输入，观察栈保护/ASan 的反应
gcc -std=c11 -O0 -g -fstack-protector-strong stack_demo.c -o stack_demo
./stack_demo alice
./stack_demo AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA   # 32 个 A，超过 buf[16]

gcc -std=c11 -O0 -g -fsanitize=address stack_demo.c -o stack_demo_asan
./stack_demo_asan AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
```

预期现象：`./stack_demo alice` 正常打印 `name = alice`；超长输入时，只开 Canary 的版本通常会在函数返回前触发 `*** stack smashing detected ***: terminated`（或直接 `SIGSEGV`），开了 ASan 的版本则会报 `stack-buffer-overflow` 并给出写入地址与调用栈。具体表现随编译器/内核略有差异，但都不会“静默成功”。

现代操作系统与编译器构建了纵深防御体系，其中最核心的三道防线是：

| 缓解机制 | 工作层级 | 核心原理 | 失效/绕过风险 |
| --- | --- | --- | --- |
| **Stack Canary（栈金丝雀）** | 编译器（`-fstack-protector-strong`） | 在局部缓冲区与保存的返回地址之间插入随机 8 字节守护值（取自 TLS `%fs:0x28`）；函数返回前校验是否改变，若变则立刻调 `__stack_chk_fail` 中止 | 若存在格式化字符串漏洞泄露 Canary，或通过指针越界直接跳写返回地址，则被绕过 |
| **NX / DEP（不可执行栈）** | 硬件页表（`NX` bit）+ OS | 强制执行 **W^X（可写与可执行互斥）**，栈与堆页表项标记为不可执行，向栈上 Shellcode 跳转立刻触发 `SIGSEGV` | 无法阻止复用已有可执行代码片段的 ROP（Return-Oriented Programming）攻击 |
| **ASLR（地址空间随机化）** | 操作系统内核（配合 `-fPIE -pie`） | 每次启动进程时随机化栈基址、堆基址、共享库加载基址及 PIE 可执行文件基址，令攻击者无法硬编码跳转地址 | 32 位熵值不足可暴力猜解；若程序自身存在地址泄露漏洞，也可被算穿 |

> [!TIP]
> 在 Linux 上还常配合 **RELRO（Relocation Read-Only）** 使用：通过 `-Wl,-z,relro,-z,now` 在启动阶段完成动态符号绑定并把 GOT 表页设为只读，堵死劫持全局偏移表的后路。这正是第 3 章要剖析的动态链接核心数据结构。

## 完整可运行 C 示例与预期输出

下面的程序打印 `struct Bad` 与 `struct Good` 的每个字段偏移量与总大小，演示递归函数栈帧地址逐层向低地址递减（并检验 16 字节步长对齐），同时包含适合编译器生成 `cmov` 的无分支差值函数：

```c
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

struct Bad {
    char  a;
    long  b;
    char  c;
    int   d;
    short e;
};

struct Good {
    long  b;
    int   d;
    short e;
    char  a;
    char  c;
};

/* 编译器在 -O2 下通常会将其编译为 cmpq + cmovl 无分支指令 */
__attribute__((noinline))
static long absdiff_cmov(long x, long y) {
    return (x < y) ? (y - x) : (x - y);
}

/* 通过 volatile 变量地址直观观察递归调用栈帧向低地址生长 */
__attribute__((noinline))
static long trace_fact(long n) {
    volatile long marker = n;
    printf("  fact(%ld): &marker = %p\n", n, (const void *)&marker);
    if (n <= 1) return 1;
    return n * trace_fact(n - 1);
}

int main(void) {
    printf("[struct Bad]  sizeof = %zu, alignof = %zu\n",
           sizeof(struct Bad), _Alignof(struct Bad));
    printf("  offsets: a=%zu, b=%zu, c=%zu, d=%zu, e=%zu\n",
           offsetof(struct Bad, a), offsetof(struct Bad, b),
           offsetof(struct Bad, c), offsetof(struct Bad, d),
           offsetof(struct Bad, e));

    printf("[struct Good] sizeof = %zu, alignof = %zu\n",
           sizeof(struct Good), _Alignof(struct Good));
    printf("  offsets: b=%zu, d=%zu, e=%zu, a=%zu, c=%zu\n",
           offsetof(struct Good, b), offsetof(struct Good, d),
           offsetof(struct Good, e), offsetof(struct Good, a),
           offsetof(struct Good, c));

    printf("[cmov demo] absdiff(10, 27) = %ld, absdiff(27, 10) = %ld\n",
           absdiff_cmov(10, 27), absdiff_cmov(27, 10));

    printf("[stack growth]\n");
    long r = trace_fact(3);
    printf("  fact(3) = %ld\n", r);
    return 0;
}
```

编译与反汇编验证命令（在 Linux x86-64 上运行，栈具体基址因 ASLR 每次不同，但相邻帧差值固定）：

```bash
gcc -std=c11 -O2 -Wall -Wextra abi_demo.c -o abi_demo
./abi_demo
objdump -d abi_demo | awk '/<absdiff_cmov>:/,/^$/'
```

预期输出（栈地址示意其 16/32 字节递减规律，以实际机器为准）：

```text
[struct Bad]  sizeof = 32, alignof = 8
  offsets: a=0, b=8, c=16, d=20, e=24
[struct Good] sizeof = 16, alignof = 8
  offsets: b=0, d=8, e=12, a=14, c=15
[cmov demo] absdiff(10, 27) = 17, absdiff(27, 10) = 17
[stack growth]
  fact(3): &marker = 0x7ffc8a1b43e0
  fact(2): &marker = 0x7ffc8a1b43c0
  fact(1): &marker = 0x7ffc8a1b43a0
  fact(3) = 6
```

可见每次递归调用 `trace_fact` 的局部变量地址恰好严格下降了 `0x20`（32 字节，是 16 字节对齐的整数倍）！

## 面试高频与速查

**Q：函数调用时参数怎么传递？超过 6 个整型参数怎么办？浮点参数呢？**
A：System V AMD64 下前 6 个整型/指针参数依次放 `%rdi, %rsi, %rdx, %rcx, %r8, %r9`；前 8 个浮点参数走 `%xmm0`～`%xmm7`；超过的部分放栈上，调用者从右到左压栈。被调用函数入口时第 7 个整型参数在 `8(%rsp)`（返回地址占了 `0(%rsp)`），带帧指针时在 `16(%rbp)`。

**Q：caller-saved 和 callee-saved 有什么区别？为什么需要？**
A：caller-saved 寄存器（`%rax, %rcx, %rdx, %rsi, %rdi, %r8~%r11`）调用者若想在调用后继续使用，必须在调用前自己保存；callee-saved（`%rbx, %rbp, %r12~%r15`）由被调用函数负责恢复，调用者可以假设它们跨调用不变。这样约定后，双方都能少保存寄存器，兼顾性能与正确性。

**Q：为什么函数入口处 `%rsp` 不是 16 字节对齐？什么时候会因此崩？**
A：ABI 要求 `call` 前 `%rsp` 是 16 的倍数，`call` 压入 8 字节返回地址，所以入口时 `%rsp` 除以 16 余 8。序言里 `push %rbp` 或 `sub $8, %rsp` 是为了恢复对齐。若手写汇编/跳板函数在调用 `printf` 前没对齐，`printf` 内部的 `movaps` 访问非对齐栈地址会触发 GP 异常，表现为莫名其妙的 `SIGSEGV`。

**Q：`leaq` 和 `movq` 有什么区别？为什么编译器爱用 `leaq` 做算术？**
A：`movq 8(%rdi), %rax` 会真的读内存；`leaq 8(%rdi), %rax` 只计算地址 `%rdi + 8` 并写入寄存器，不访存、不改条件码。它能在一个周期内完成“基址 + 变址 × {1,2,4,8} + 常数”的线性组合，所以编译器用 `leaq (%rdi,%rdi,2), %rax` 算 `3*x`，用 `leaq` 做数组寻址和带偏置的加法。

**Q：`cmp` 之后 `jl` 和 `jb` 有什么区别？为什么有符号比较要判 `SF ^ OF`？**
A：`jl` 用于有符号小于，条件是 `SF ^ OF`；`jb` 用于无符号小于，条件是 `CF`。有符号减法可能溢出并翻转符号位，异或 `OF` 正好抵消这次翻转；无符号减法只看借位。搞混两者会导致比较结果在负数或大于 2^63 时出错。

**Q：`cmov` 不是能消除分支吗？为什么不能无脑用？**
A：`cmov` 要同时算两条路径，两条路径的输入/计算都必须安全、无副作用；若一条路径会解引用空指针、越界、除零或非常昂贵，编译器会退回条件跳转。`cmov` 也有固定代价，分支高度可预测时反而更慢。是否使用要看失误率与分支代价（参见第 4 章）。

**Q：结构体为什么会有填充？怎么优化？`packed` 有什么风险？**
A：成员要满足各自对齐，结构体总大小还要是最大对齐值的倍数（保证数组步长），所以编译器插入内部填充和尾部填充。把成员按对齐值从大到小排列通常能消除填充；`packed` 取消填充会带来非对齐访问，可能触发 SIMD/原子指令异常或在 ARM 上变慢，只适合协议/硬件寄存器等必须逐字节布局的场景。

**Q：栈溢出是怎么发生的？Canary、NX、ASLR 各防什么？**
A：局部数组向高地址写越界，覆盖保存的 `%rbp` 和返回地址，`ret` 时控制流被劫持。Canary 在返回前校验守护值，防连续写覆盖返回地址；NX 让栈不可执行，防直接执行 Shellcode；ASLR 随机化栈/库基址，防硬编码跳转。它们各自都能被信息泄露、ROP、直接跳写等绕过，所以需要组合使用，再加上 PIE、RELRO、FORTIFY。

**Q：为什么 release 版本崩溃难查？怎么保留可排查性？**
A：`-O2` 会内联、重排、省略帧指针，变量和行号可能对不上；strip 掉符号后 `bt` 只有地址。发布构建保留 `-g` 的符号文件（单独归档）、开启 `-fno-omit-frame-pointer` 便于栈回溯、打开 core dump；崩溃后用对应符号文件 + `gdb ./prog core` 还原。不要用 `-O0` 发布，也不要为了体积把符号全部丢掉且不留备份。

**Q：`%eax` 写 32 位会清零高 32 位，写 `%al` 呢？为什么编译器清零用 `xorl %eax, %eax`？**
A：写 32 位子寄存器会把高 32 位清零；写 8/16 位只改低位，保留其余位。32 位清零指令编码更短，且 `xor` 对寄存器自身做异或会打破对旧值的依赖，有利于乱序执行和寄存器重命名，所以编译器常用 `xorl %eax, %eax` 清 64 位寄存器。

**一句话记住**：

- 前 6 个整型参数进寄存器、第 7 个起进栈；入口 `%rsp` 余 8，序言 `push %rbp` 或 `sub $8` 补对齐。
- 读汇编先找 `call`/`ret`、`push`/`sub $N, %rsp`、`(%rbp)`/`(%rsp)`；`leaq` 可能只是算术。
- 结构体按最大对齐值收尾，按对齐值降序排成员；序列化别直接 `fwrite` 整个结构体。
- 栈溢出靠 Canary + NX + ASLR + PIE/RELRO 组合防；`packed` 是协议特例，不是常规优化。
- 崩溃排查：调试构建 `-g -fno-omit-frame-pointer`，保留符号，开 core dump，用 `bt`、`info registers`、`x/` 看栈。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 手写内联汇编或跳板函数内调 `printf` 莫名其妙 `SIGSEGV` | 进入目标函数前未满足 **16 字节栈对齐**，`movaps` 访问非对齐栈地址触发 GP 异常 | 在 `call` 之前确保 `%rsp` 是 16 的倍数（入口处 `%rsp` 余 8） |
| 64 位寄存器写高字节或 8 位子寄存器后残留脏数据 | 写 `%al`/`%ax` **不会清零高位**，只有写 32 位寄存器（如 `%eax`）才会零扩展高 32 位 | 用 `movzbl`/`movzbq` 显式零扩展，或先 `xorl %eax, %eax` |
| 用 `sizeof(struct)` 手算网络包或持久化文件格式失败 | 编译器按成员自然对齐插入了隐藏填充字节，且不同 ABI 对齐可能不同 | 序列化时逐字段按字节编码，禁止直接 `fwrite(&s, sizeof(s), 1, fp)` |
| 跨栈帧返回局部变量指针 `return buf;` 读到乱码 | 函数返回后栈帧被释放，后续任何函数调用都会复用并覆盖该地址 | 返回堆分配内存、调用者传入的缓冲区或值返回结构体 |
| 用 `strncpy(dst, src, n)` 以为绝对安全却导致无 `'\0'` 越界 | 当 `strlen(src) >= n` 时，`strncpy` **不会自动追加末尾空字符** | 改用 `snprintf(dst, n, "%s", src)` 或显式补 `dst[n - 1] = '\0'` |
| release 版崩溃但 `bt` 全是 `??`，线上无法复现 | 编译时未保留符号/帧指针，或 core dump 被关闭 | 发布构建保留 `-g` 符号文件，加 `-fno-omit-frame-pointer`，确认 `ulimit -c` 与 core 保存路径；用 `addr2line` 还原地址 |
| gdb 里变量显示 `<optimized out>`，单步跳来跳去 | `-O2` 内联、重排和寄存器分配改变了变量生命周期 | 调试用 `-Og -g`（或 `-O0 -g`），必要时对目标函数加 `__attribute__((noinline))`；不要用 `-O0` 的结果推断性能 |
| 结构体直接 `memcmp` 比较两个对象偶尔不相等 | 填充字节未初始化，内容不确定 | 逐字段比较；或先用 `memset(&obj, 0, sizeof obj)` 并明确填充语义，但跨平台仍不可靠 |
| 递归/大局部数组导致 `SIGSEGV`，栈很小 | 栈大小受限（`ulimit -s`，默认常见 8 MB），深递归或大数组耗尽栈 | 改迭代/显式栈结构，或把大数组放堆/静态区；检查 `ulimit -s` 与 `pthread_attr_setstacksize` |
| 调用可变参数函数（如 `printf`）时浮点参数错乱 | 调用者未按 ABI 设置 `%al` 表示用了多少 XMM 寄存器，或缺少函数原型 | 包含正确头文件、开启 `-Wstrict-prototypes`；不要自己声明 `printf` 的错原型，也不要省略 `#include` |
| 栈保护没生效，明明开了 `-fstack-protector-strong` | 函数没有局部数组/缓冲区，或编译选项被覆盖；也可能被 `-fno-stack-protector` 关掉 | 用 `readelf -s ./prog | grep stack_chk` 与 `objdump` 看是否插入 `%fs:0x28` 校验；确认最终编译命令 |
| 在 `-O2` 下用 `volatile` 看递归栈地址发现地址重复 | 编译器复用栈帧/尾调用优化，或变量被优化 | 调试时加 `-O0 -fno-omit-frame-pointer`，或对函数加 `noinline`；研究栈帧不要用 `-O2` |

### 排错命令与定位步骤

崩溃、栈帧、结构体和安全问题，建议按“可调试构建 → gdb/core → 安全属性 → ASan”的顺序处理：

```bash
# 1) 调试构建：保留符号与帧指针，打开栈保护（abi_demo.c 来自本章完整示例）
gcc -std=c11 -Og -g -fno-omit-frame-pointer -fstack-protector-strong abi_demo.c -o abi_demo_dbg

# 2) 用 gdb 看调用栈与栈帧（断在 trace_fact 入口，尚未执行序言）
gdb -q ./abi_demo_dbg
# (gdb) break trace_fact
# (gdb) run
# (gdb) bt                 # 看调用栈
# (gdb) info registers rsp rbp rdi
# (gdb) x/16gx $rsp        # 看栈内容（返回地址、保存的 rbp/rbx、局部变量）
# (gdb) disassemble /m     # 源码与汇编对照

# 3) 若程序崩溃：确认 core 已打开，复现后把 core 交给 gdb（把 ./your_prog 换成实际程序）
ulimit -c unlimited
./your_prog                # 触发崩溃，core 路径见 /proc/sys/kernel/core_pattern
gdb -q ./your_prog core
# (gdb) bt                 # 看调用栈
# (gdb) frame 2            # 切到崩溃帧
# (gdb) info locals        # 局部变量
# (gdb) info registers rsp rbp rip
# (gdb) x/16gx $rsp        # 看栈内容（返回地址、保存的 rbp、参数）
```

```bash
# 4) 检查安全属性与结构体布局：Canary、NX、PIE、ASLR
gcc -O0 -g -fstack-protector-strong stack_demo.c -o stack_demo_dbg
readelf -s ./stack_demo_dbg | grep stack_chk       # 应看到 __stack_chk_fail 引用
readelf -lW ./stack_demo_dbg | grep GNU_STACK      # 标志为 RW（无 E）表示 NX；RWE 表示可执行栈
readelf -h ./stack_demo_dbg | grep Type            # ET_DYN（PIE）还是 ET_EXEC
cat /proc/sys/kernel/randomize_va_space            # 2 表示 ASLR 开启
checksec --file=./stack_demo_dbg 2>/dev/null || true # 需要 pwntools

# 结构体布局：pahole 需要 dwarves，且程序带 -g；也可以自己写 offsetof 程序
gcc -O0 -g abi_demo.c -o abi_demo_dbg
pahole -C Bad ./abi_demo_dbg 2>/dev/null || true
```

```bash
# 5) 栈/堆越界优先用 ASan；注意它会改变栈布局，不要用它研究真实栈帧
gcc -std=c11 -g -O1 -fsanitize=address -fno-omit-frame-pointer stack_demo.c -o stack_demo_asan
./stack_demo_asan AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA   # 应报 stack-buffer-overflow
```

定位时看四个信号：`bt` 里返回地址是否落在预期函数；栈上是否出现被覆盖的返回地址/Canary；`objdump` 里 `call` 前 `%rsp` 是否对齐、循环是否异常；安全属性里 Canary/NX/PIE/RELRO 是否缺失。若 `gdb` 报无法打开 core，先确认 core 生成路径（`/proc/sys/kernel/core_pattern`）和 `ulimit -c`；容器里可能被限制，需要改宿主配置。

### 工程实践建议

- **跨 ABI 只传明确类型**：用 `int32_t`/`uint64_t`/`size_t` 等固定宽度类型，避免 `long` 在 Windows/Linux 宽度不同；跨语言接口显式声明调用约定，别依赖“碰巧能跑”。
- **序列化不要直接写结构体**：逐字段编码（或使用 Protobuf/FlatBuffers 等格式），并固定字节序与对齐；结构体内存布局是 ABI/编译器相关的，不是协议。
- **接口设计减少栈风险**：不返回局部指针、不把大数组放栈上、优先值返回结构体；拷贝接口明确长度与截断语义，用 `snprintf`/`memcpy` 显式处理 `'\0'`。
- **调试与发布构建分离**：调试用 `-Og -g`；发布保留符号文件、开 `-fno-omit-frame-pointer`、配置 core dump 与符号服务器；不要用 `-O0` 发布。
- **安全基线**：启用 `-fstack-protector-strong`、`-D_FORTIFY_SOURCE=2`、`-fPIE -pie`、`-Wl,-z,relro,-z,now`；禁用 `gets`、`strcpy`、无宽度 `scanf("%s")`；高危路径加 ASan/UBSan 回归。
- **性能优化先看布局**：结构体按对齐降序排、关注热点对象是否跨缓存行；谨慎使用 `packed`，先测量非对齐访问的代价。
- **可观测性**：崩溃日志记录构建版本、符号文件映射、寄存器与栈快照；线上能拿到 core 或至少 `bt` + 模块基址，别只打一句“segfault”。

## 实战小任务

**目标（约 25 分钟）**：用 `objdump` 和 `gdb` 亲手验证一次 8 参数函数调用，确认“前 6 个整型参数走寄存器、第 7/8 个走栈”，并找到返回地址与保存的帧指针。

**步骤 1：写调用程序**。保存为 `call_demo.c`：

```c
/* call_demo.c：8 个 long 参数，验证 System V 参数传递与栈帧 */
#include <stdio.h>

__attribute__((noinline))
long sum8(long a, long b, long c, long d, long e, long f, long g, long h) {
    return a + b + c + d + e + f + g + h;
}

int main(void) {
    long r = sum8(1, 2, 3, 4, 5, 6, 7, 8);
    printf("sum8 = %ld\n", r);
    return 0;
}
```

**步骤 2：编译并运行**。用 `-O0 -g -fno-omit-frame-pointer -no-pie` 让帧结构最直观、地址固定：

```bash
gcc -std=c11 -O0 -g -fno-omit-frame-pointer -no-pie call_demo.c -o call_demo
./call_demo
```

预期输出：

```text
sum8 = 36
```

**步骤 3：看反汇编**。观察前 6 个参数如何写入局部变量、第 7/8 个参数如何从 `0x10(%rbp)`、`0x18(%rbp)` 读出：

```bash
objdump -d --no-show-raw-insn call_demo | sed -n '/<sum8>:/,/^$/p'
```

典型输出（GCC 版本不同，指令顺序可能略有差异，但偏移关系一致）：

```text
0000000000401126 <sum8>:
  401126: push   %rbp
  401127: mov    %rsp,%rbp
  40112a: mov    %rdi,-0x8(%rbp)     # a
  40112e: mov    %rsi,-0x10(%rbp)    # b
  401132: mov    %rdx,-0x18(%rbp)    # c
  401136: mov    %rcx,-0x20(%rbp)    # d
  40113a: mov    %r8,-0x28(%rbp)     # e
  40113e: mov    %r9,-0x30(%rbp)     # f
  ...
  401152: mov    0x10(%rbp),%rax     # g：第 7 个参数
  ...
  40115b: mov    0x18(%rbp),%rax     # h：第 8 个参数
```

**步骤 4：用 gdb 在函数入口看寄存器和栈**：

```bash
gdb -q ./call_demo
# (gdb) break *sum8        # 停在第一条指令，尚未执行序言
# (gdb) run
# (gdb) info registers rdi rsi rdx rcx r8 r9
# (gdb) x/4gx $rsp
# (gdb) continue
```

预期输出（地址因机器/环境不同而不同）：

```text
(gdb) info registers rdi rsi rdx rcx r8 r9
rdi            0x1                 1
rsi            0x2                 2
rdx            0x3                 3
rcx            0x4                 4
r8             0x5                 5
r9             0x6                 6
(gdb) x/4gx $rsp
0x7fffffffe3a8: 0x00000000004011c9      0x0000000000000007
0x7fffffffe3b8: 0x0000000000000008      0x0000000000000000
(gdb) continue
sum8 = 36
```

解释：`$rsp` 指向返回地址（`0x4011c9`，`main` 中 `call` 的下一条指令）；`$rsp+8` 是第 7 个参数 `g=7`，`$rsp+16` 是第 8 个参数 `h=8`。若在函数序言执行后看，保存的 `%rbp` 也压栈，`g` 就在 `0x10(%rbp)`、`h` 在 `0x18(%rbp)`。

**验收标准**：

- 能在 `sum8` 的反汇编里指出 6 个寄存器参数与 2 个栈参数，并解释为什么栈参数偏移是 `0x10`/`0x18(%rbp)`。
- gdb 中 `info registers` 显示 `rdi..r9` 分别为 1..6；`x/4gx $rsp` 第一项是返回地址，第二、三项是 7 和 8。
- 能解释 `push %rbp; mov %rsp, %rbp` 后栈帧的形状，以及 `call` 压入返回地址如何影响入口 `%rsp` 对齐。
- 能说出至少一个“第 7/8 个参数在栈上”引发的真实坑（如手写跳板、FFI 参数错位、可变参数）。

**可选扩展**：再加一个 `double` 参数函数，验证浮点参数走 `%xmm0`～`%xmm7`；或用 `gcc -O2` 重新编译，观察帧指针被省略、局部变量不再落栈，以及 `gdb bt` 的表现差异。

## 本章小结

- **ABI 是编译器与硬件的契约**：前 6 个整型参数进 `%rdi..%r9`，前 8 个浮点参数进 `%xmm0..%xmm7`，其余走栈；caller-saved 与 callee-saved 划清保存责任。
- **读汇编抓主线**：`call`/`ret`、`push`/`sub $N, %rsp`、`(%rbp)`/`(%rsp)`、`leaq`、`cmp` + `j*`/`cmov*`；看懂这些就能还原栈帧和参数。
- **栈对齐与红区**：`call` 前 `%rsp` 是 16 的倍数，入口余 8；序言补对齐；叶子函数可用 128 字节红区，但调用了其他函数就不能用。
- **结构体对齐**：成员按各自对齐值放置，总大小向上取整到最大对齐值的倍数；按对齐值降序排成员可消除填充，`packed` 只在协议/寄存器场景使用。
- **安全防线**：栈溢出靠 Canary（检测返回地址前的守护值）、NX（栈不可执行）、ASLR+PIE（随机基址）、RELRO（保护 GOT）组合防御；单靠一项都能被绕过。
- **查哪里**：崩溃先找“常见坑”表，用 `gdb bt`/`info registers`/`x/` 看现场，用 `objdump -d` 看调用与序言，用 `readelf`/`checksec` 看安全属性；调试构建用 `-Og -g -fno-omit-frame-pointer`。

然而，单个 `.c` 文件编译出来的机器码里，遇到 `printf` 这样的外部函数调用时，它还不知道目标地址在哪。下一章我们将深入 **编译流水线、ELF 文件双视角结构、强弱符号解析、重定位手算以及动态链接的 GOT/PLT 延迟绑定全流程**！

## 动手练习与思考题

**练习 1**：已知某段 x86-64 寄存器状态为 `%rax = 0x100`，`%rcx = 0x04`，`%rdx = 0x2000`。请计算下列指令执行后目标寄存器的值（或访问的内存地址）：
1. `leaq 0x18(%rdx, %rcx, 8), %rbx`
2. `leaq (%rax, %rax, 4), %rsi`
3. `movq 8(%rdx, %rcx, 4), %rdi`（只需写出访存地址）

<details>
<summary>参考答案与解题思路</summary>

1. `0x18 + 0x2000 + 0x04 * 8 = 0x18 + 0x2000 + 0x20 = 0x2038`。`leaq` 不访存，直接将 **`0x2038`** 写入 `%rbx`。
2. `0x100 + 0x100 * 4 = 5 * 0x100 = 0x500`，因此 `%rsi` = **`0x500`**。
3. 访存有效地址为 `8 + 0x2000 + 0x04 * 4 = 0x2018`，`movq` 从内存地址 **`0x2018`** 处读取连续 8 字节（小端序）存入 `%rdi`。

</details>

**练习 2**：请计算下列结构体在 64 位 Linux（System V AMD64 ABI）下每个成员的偏移量、内部与尾部填充字节数、`sizeof(struct Mix)`，并给出重排后的最小 `sizeof`：

```c
struct Mix {
    void *p;
    char  c;
    short s;
    int   arr[5];
    char  x;
};
```

<details>
<summary>参考答案与解题思路</summary>

最大成员对齐值为 `sizeof(void *) = 8`。逐项推算：

- `p`（8B，对齐 8）：偏移 `0`～`7`
- `c`（1B，对齐 1）：偏移 `8`
- 填充 **1B**（偏移 `9`），使 `s` 对齐到 2
- `s`（2B，对齐 2）：偏移 `10`～`11`
- `arr`（20B，元素 `int` 对齐 4；`12` 已是 4 的倍数，无需填充）：偏移 `12`～`31`
- `x`（1B，对齐 1）：偏移 `32`
- 尾部填充 **7B**（偏移 `33`～`39`），使总大小对齐到 8 的倍数

因此原结构 `sizeof(struct Mix) = 40`（内部填充 1B + 尾填充 7B = 8B）。

**重排优化**：将两个 `char`（`c`, `x`）移到 `short s` 附近：
`void *p;` (0..7) → `int arr[5];` (8..27) → `short s;` (28..29) → `char c;` (30) → `char x;` (31)。
有效数据 `8 + 20 + 2 + 1 + 1 = 32` 字节，正好是 8 的倍数，**重排后 `sizeof = 32`（零填充）！**

</details>

**练习 3**：某函数执行 `cmpq %rsi, %rdi`（计算 `%rdi - %rsi`），得到条件码 `CF=1, ZF=0, SF=0, OF=1`。请判断：
1. 若把 `%rdi` 与 `%rsi` 当作**无符号数**，哪个更大？
2. 若把它们当作**有符号补码数**，哪个更大？
3. 这样的条件码组合在单次减法中可能出现吗？请给出推理。

<details>
<summary>参考答案与解题思路</summary>

1. 无符号比较看 `CF`：`CF = 1` 表示产生借位，即无符号 **`%rdi < %rsi`**（`jb` 成立）。
2. 有符号比较看 `SF ^ OF`：`0 ^ 1 = 1`，即有符号 **`%rdi < %rsi`**（`jl` 成立）。
3. **`CF=1, ZF=0, SF=0, OF=1` 在单次 `cmp` 减法中不可能同时出现！** 推理：有符号溢出 `OF=1` 意味着两个操作数异号。若 `a >= 0, b < 0`，则无符号下 `a < b`、`CF=1`，但 `a - b` 是正溢出，结果应为负数（`SF=1`）；若 `a < 0, b >= 0`，则无符号下 `a >= b`、`CF=0`，且结果为负（`SF=1`）。两种情形都得不到 `SF=0`。因此不存在同时满足 `CF=1, SF=0, OF=1` 的减法。这是一道检验是否真正理解补码与标志位硬件逻辑的陷阱题；顺便说明：无符号与有符号比较结果不同是可能的（例如 `a` 为负数、`b` 为正数时），只是具体的标志组合要受硬件逻辑约束。

</details>

**练习 4**：假设一个程序开启了 **Stack Canary** 和 **NX**，但**关闭了 ASLR**。为什么攻击者即便无法向栈注入并执行 Shellcode，依然可能通过一次信息泄露或漏洞达成控制流劫持？请简述核心思路。

<details>
<summary>参考答案与解题思路</summary>

关闭 ASLR 意味着 `libc.so` 和主可执行文件的基地址每次启动完全固定：

1. **针对 NX**：攻击者不再把代码写在栈上，而是采用 **ROP（Return-Oriented Programming）** 或 **`ret2libc`**——在已知固定地址的 `.text` 段与 `libc` 里寻找以 `ret` 结尾的短指令序列（Gadgets），把这些地址连同参数按顺序拼接成伪造调用链覆盖到栈上，每执行完一个 `ret` 就自动弹出下一个 gadget 地址，完全不需要栈具备可执行权限。
2. **针对 Canary**：单纯栈溢出覆盖返回地址一定会先破坏 Canary，但若存在**格式化字符串漏洞**（如 `printf(user_input)` 用 `%p` 打印栈内容）或**任意相对地址写漏洞**（直接跳过 Canary 修改返回地址），攻击者就可以原样写回 Canary 或彻底绕开它。

因此现代加固必须把 Canary、NX、ASLR/PIE 和 RELRO 组合启用，缺一不可；同时要消除信息泄露（格式化字符串、越界读、未初始化内存）这类“先手”漏洞。

</details>
