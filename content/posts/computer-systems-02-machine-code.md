---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 2
series_title: 计算机系统原理
tags: [x86-64, 汇编, 栈帧]
title: 计算机系统原理 02 · x86-64 机器级表示与栈帧剖析
summary: 拆解 x86-64 寄存器分工、System V 调用约定、寻址与条件传送、递归栈帧布局、结构体对齐填充及栈溢出防护机制。
---

## 本章目标与前置知识

高级语言把变量、循环和函数调用包装得井井有条，但在 CPU 眼里只有平坦的字节数组、一组寄存器和一条按顺序（或被跳转打断）前进的指令流。读懂 x86-64 汇编并非为了手写汇编程序，而是为了在面对诡异崩溃、反常性能回退、结构体意外膨胀或安全漏洞时，能够直接看穿编译器与硬件之间的契约。

学完本章后，你应当能够：

- 说出 x86-64 全部 16 个通用寄存器在 System V AMD64 ABI 中的分工，分清调用者保存（Caller-Saved）与被调用者保存（Callee-Saved）寄存器。
- 徒手计算任意 `Imm(rb, ri, s)` 内存操作数的有效地址，解释编译器为何偏爱用 `leaq` 做整数算术。
- 从条件码 `CF`、`ZF`、`SF`、`OF` 推导无符号与有符号比较跳转的条件组合，并指出 `cmov` 条件传送在什么场景下会产生致命副作用。
- 画出递归函数的完整运行时栈帧，严格满足 16 字节栈对齐约束。
- 精确计算任意 C 结构体的成员偏移量、填充字节与总大小，并通过重排成员显著压缩内存占用。
- 解释栈缓冲区溢出如何劫持返回地址，以及 Canary、NX、ASLR 三道现代防线的各自原理。

**前置知识**：第 1 章的补码表示、无符号与有符号溢出以及字节序概念（本章汇编默认采用 Linux / GCC 生态常用的 AT&T 语法：源操作数在前，目的操作数在后，寄存器带 `%` 前缀，立即数带 `$` 前缀）。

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

1. **浮点参数与超长参数**：前 8 个浮点参数走 `%xmm0`～`%xmm7`（独立于整型计数）；第 7 个及以上的整型参数通过**栈**传递，调用者把第 7 个参数放到栈顶 `0(%rsp)` 处，第 8 个放到 `8(%rsp)`，依此类推（即从右到左压栈）。
2. **16 字节栈对齐**：在执行 `call` 指令的**前一刻**，`%rsp` 必须满足 **16 字节对齐**（`%rsp % 16 == 0`），因为函数内部常会使用要求 16 字节对齐的 SSE 指令（如 `movaps`）。`call` 指令本身会把 8 字节返回地址压入栈中，所以**刚进入被调用函数的第一条指令时，`%rsp % 16 == 8`**！因此函数序言里常能看到 `subq $8, %rsp` 或 `pushq %rbp`（再减 8 字节）以重新恢复 16 字节对齐。
3. **红区（Red Zone）**：叶子函数（不再调用其他函数的函数）可以合法地使用 `%rsp` 下方（低地址方向）最多 **128 字节**作为临时存储而无需显式移动 `%rsp`。内核中断与信号处理保证不会踩踏这片区域（Linux 内核本身编译时使用 `-mno-red-zone`）。

## 寻址模式与 `leaq` 的双重身份

x86-64 最灵活内存操作数格式是比例变址寻址 `Imm(rb, ri, s)`，其有效地址（Effective Address）计算公式为：

$$
\text{Addr} = \mathrm{Imm} + R[r_b] + R[r_i] \cdot s
$$

其中 $\mathrm{Imm}$ 是有符号常偏移（Displacement），$r_b$ 是基址寄存器，$r_i$ 是变址寄存器，比例因子 $s$ **只能取 $\{1, 2, 4, 8\}$**（恰好对应 `char`, `short`, `int`, `long`/`double` 的字节宽度）。

举例来说，若 `%rdx = 0x1000`、`%rcx = 0x10`，则操作数 `0x100(%rdx, %rcx, 8)` 指向的地址是：

$$
\text{0x100} + \text{0x1000} + \text{0x10} \times 8 = \text{0x1180}
$$

这一寻址硬件原本是为了加速数组元素 `a[i]` 与结构体字段 `ptr->field` 访问而设计的。但指令 **`leaq S, D`**（Load Effective Address）巧妙地复用了地址计算单元（AGU），却**根本不访问内存**——它只是把源操作数的有效地址值直接写入目的寄存器 `D`！因此编译器热衷于用 `leaq` 完成乘以 3、5、9 以及带偏置的加法：

```asm
; 假设 %rdi 存放变量 x
leaq  (%rdi,%rdi,2), %rax    ; %rax = x + 2*x = 3*x（1 周期完成，不碰内存）
leaq  7(%rax,%rax,4), %rax   ; %rax = 5*(3*x) + 7 = 15*x + 7
```

相比之下，`movq 8(%rdi), %rax` 会真的去读地址 `%rdi + 8` 处的 8 字节内存，而 `leaq 8(%rdi), %rax` 只是算 `%rdi + 8` 的数值，且**不改变任何条件码**。

## 条件码、跳转指令与 `cmov` 无分支化

CPU 内部有一组单比特状态位（位于 `%rflags` 中），称为**条件码（Condition Codes）**，算术逻辑指令会顺带更新它们：

- **`CF`（Carry Flag，进位标志）**：最近一次操作最高位产生了进位或借位，用来检测**无符号溢出**。
- **`ZF`（Zero Flag，零标志）**：最近一次结果恰好为 `0`。
- **`SF`（Sign Flag，符号标志）**：最近一次结果的最高有效位为 `1`（补码视角为负）。
- **`OF`（Overflow Flag，溢出标志）**：最近一次操作发生了**补码有符号溢出**。

设 ALU 执行 `a - b` 得到结果 $t$，硬件按纯布尔逻辑生成四个标志：

$$
\text{OF} = \big((a < 0) \neq (b < 0)\big) \land \big((t < 0) \neq (a < 0)\big)
$$

比较指令 `cmpq b, a`（注意 AT&T 顺序计算的是 **`a - b`**！）和 `testq b, a`（计算 `a & b`）只更新条件码而丢弃结果。随后的 `set*`、`j*` 或 `cmov*` 组合读取这些标志得出大小关系：

| 助记后缀 | 语义（针对 `cmp b, a`） | 条件码逻辑表达式 | 适用类型 |
| --- | --- | --- | --- |
| `e` / `z` | $a = b$ | $\mathrm{ZF}$ | 通用 |
| `ne` / `nz` | $a \ne b$ | $\neg \mathrm{ZF}$ | 通用 |
| `l` | $a < b$ | $\mathrm{SF} \oplus \mathrm{OF}$ | 有符号 |
| `le` | $a \le b$ | $(\mathrm{SF} \oplus \mathrm{OF}) \lor \mathrm{ZF}$ | 有符号 |
| `g` | $a > b$ | $\neg(\mathrm{SF} \oplus \mathrm{OF}) \land \neg \mathrm{ZF}$ | 有符号 |
| `ge` | $a \ge b$ | $\neg(\mathrm{SF} \oplus \mathrm{OF})$ | 有符号 |
| `b` | $a < b$ | $\mathrm{CF}$ | 无符号 |
| `be` | $a \le b$ | $\mathrm{CF} \lor \mathrm{ZF}$ | 无符号 |
| `a` | $a > b$ | $\neg \mathrm{CF} \land \neg \mathrm{ZF}$ | 无符号 |
| `ae` | $a \ge b$ | $\neg \mathrm{CF}$ | 无符号 |

为什么有符号小于要判 `SF ^ OF`？验证一下就豁然开朗：假设 `a = -5, b = 3`，无溢出（`OF=0`），`a - b = -8`（`SF=1`），`1 ^ 0 = 1` 为真；假设 `a = INT64_MIN, b = 1`，`a - b` 发生负溢出回绕为 `INT64_MAX`（`SF=0, OF=1`），此时依然 `0 ^ 1 = 1` 为真！异或恰好抵消了有符号溢出导致的符号翻转。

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
> **切勿对带副作用或可能崩溃的分支强行改写成条件传送思维**！比如 `long val = p ? *p : 0;`。如果编译器愚蠢地提前执行 `movq (%rdi), %rdx` 再用 `cmov`，当 `p == NULL` 时程序会立刻触发段错误 `SIGSEGV`！同样，如果两条分支分别包含耗时 100 周期的复杂计算或除零风险，编译器会主动放弃 `cmov` 而退回条件跳转。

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

请留意图中 `0x0F8 -> 0x0F0 -> 0x0E8 -> 0x0E0` 这组地址变化！因为 `main` 调用 `fact(3)` 前 `%rsp = 0x100`（16 的倍数），`call` 压入返回地址后 `%rsp = 0x0F8`（模 16 余 8），接着 `pushq %rbx` 再减 8 恰好回到 `0x0F0`（重新 16 字节对齐）。若编译器开启**尾递归优化**（Tail Call Optimization），它甚至会在函数末尾直接用 `jmp` 跳回函数入口复用当前栈帧，把 $O(n)$ 栈空间压成 $O(1)$。

## 结构体内存对齐与填充字节计算

在 x86-64 上，虽然部分非对齐访存不会直接崩溃，但会带来跨缓存行（Cache Line）甚至跨页分裂的性能惩罚，且某些 SIMD 指令和原子操作强制要求地址对齐。因此 C 编译器遵循严格的两条**对齐规则（Alignment Rules）**：

1. **成员内部对齐**：每个标量成员（大小 $K$ 字节）的起始偏移量必须是其对齐值（通常等于 $K$，如 `char`=1、`short`=2、`int`=4、`long`/`double`/指针=8）的整数倍。数组按其元素类型对齐，嵌套结构体按其内部最大成员对齐值对齐。
2. **结构体整体尾填充**：整个结构体的总大小必须是**所有成员中最大对齐值** $A_{\max}$ 的整数倍！这样才能保证在结构体数组 `arr[i]` 中，**每一个元素**的每一个成员都依然对齐。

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

两者包含的**完全相同的有效数据只有 $1+8+1+4+2 = 16$ 字节**。但逐成员对齐后的真实内存布局差异高达 **2 倍**！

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

在一个拥有 1000 万个节点的内存索引或高频交易订单簿里，仅仅调整成员声明顺序，就能直接省下 160 MB 内存并让 CPU Cache 命中率飙升！

## 栈缓冲区溢出原理与现代三大缓解机制

由于栈上局部数组（如 `char buf[64]`）位于**低地址**，向高地址方向顺序写入，而**保存的 `%rbp` 和返回地址**恰好就紧挨在它的**高地址**上方。一旦使用不检查长度的函数（经典的 `gets()`、`strcpy()` 或未限制宽度的 `scanf("%s", buf)`）输入超过 64 字节的数据，多余字节就会一路向上覆盖返回地址。

当该函数执行 `ret` 时，CPU 盲目地把被攻击者篡改过的 8 字节当成合法返回地址装入 `%rip`。在早期没有防护的年代，攻击者只需把一段恶意机器码（Shellcode）写入 `buf`，再把返回地址改写成 `buf` 的栈地址，即可完成任意代码执行（即 Stack Smashing）。即便不允许栈执行，也可以把返回地址改成程序自身或 `libc` 中的现有函数（`ret2libc` / ROP 面向返回编程）。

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 手写内联汇编或跳板函数内调 `printf` 莫名其妙 `SIGSEGV` | 进入目标函数前未满足 **16 字节栈对齐**，`movaps` 访问非对齐栈地址触发 GP 异常 | 在 `call` 之前确保 `%rsp % 16 == 0`（入口处 `%rsp % 16 == 8`） |
| 64 位寄存器写高字节或 8 位子寄存器后残留脏数据 | 写 `%al`/`%ax` **不会清零高位**，只有写 32 位寄存器（如 `%eax`）才会零扩展高 32 位 | 用 `movzbl`/`movzbq` 显式零扩展，或先 `xorl %eax, %eax` |
| 用 `sizeof(struct)` 手算网络包或持久化文件格式失败 | 编译器按成员自然对齐插入了隐藏填充字节，且不同 ABI 对齐可能不同 | 序列化时逐字段按字节编码，禁止直接 `fwrite(&s, sizeof(s), 1, fp)` |
| 跨栈帧返回局部变量指针 `return buf;` 读到乱码 | 函数返回后栈帧被释放，后续任何函数调用都会复用并覆盖该地址 | 返回堆分配内存、调用者传入的缓冲区或值返回结构体 |
| 用 `strncpy(dst, src, n)` 以为绝对安全却导致无 `'\0'` 越界 | 当 `strlen(src) >= n` 时，`strncpy` **不会自动追加末尾空字符** | 改用 `snprintf(dst, n, "%s", src)` 或显式补 `dst[n - 1] = '\0'` |

## 本章小结

这一章我们把 C 程序的静态抽象翻译成了 x86-64 处理器上实实在在的字节与控制流：16 个通用寄存器按 System V ABI 各司其职，`%rdi..%r9` 与 `%xmm0..%xmm7` 负责高速传参，callee-saved 与 caller-saved 划分了跨函数保存责任；比例变址寻址公式 `Imm(rb, ri, s)` 让 `leaq` 成为高效算术工具；条件码 `CF/ZF/SF/OF` 将无符号与有符号比较统一为布尔组合，而 `cmov` 则以数据依赖消除分支惩罚；递归栈帧与结构体对齐揭示了字节排布与性能/安全之间的深刻联系，Canary、NX 与 ASLR 则共同构筑了现代进程栈安全底座。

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
有效数据 $8 + 20 + 2 + 1 + 1 = 32$ 字节，正好是 8 的倍数，**重排后 `sizeof = 32`（零填充）！**

</details>

**练习 3**：某函数执行 `cmpq %rsi, %rdi`（计算 `%rdi - %rsi`），得到条件码 `CF=1, ZF=0, SF=0, OF=1`。请判断：
1. 若把 `%rdi` 与 `%rsi` 当作**无符号数**，哪个更大？
2. 若把它们当作**有符号补码数**，哪个更大？
并举出一组具体的 8 位整数例子说明这种情况确实存在。

<details>
<summary>参考答案与解题思路</summary>

1. 无符号比较看 `CF`：`CF = 1` 表示产生借位，即无符号 **`%rdi < %rsi`**（`jb` 成立）。
2. 有符号比较看 `SF ^ OF`：`0 ^ 1 = 1`，即有符号 **`%rdi < %rsi`**（`jl` 成立）。
3. 8 位具体例子：取 `a = -128 (0x80)`，`b = 127 (0x7F)`，尝试 `a - b`：无符号角度 $128 \ge 127$ 所以 `CF=0`，不符合本例 `CF=1`。我们需要 `a < b` 同时无符号和有符号都成立且产生有符号溢出！取 **`a = 0x80 (-128 / 128)`**？不，需要 $a$（负数，高位 1）$< b$（正数，高位 0）在有符号下成立，同时在无符号下 $a < b$ 不可能因为高位 1 大于高位 0！
   **关键检验**：如果 `a` 是负数且 `b` 是正数，那么无符号 `a >= 2^{w-1} > b`，所以 `CF` 必为 0；反之若 `a` 是正数且 `b` 是负数，那么无符号 `a < b`（`CF = 1`），此时 `a - b` 发生**正溢出**得负数（`SF = 1, OF = 1`）！
   因此 **在 x86-64 的单次 `cmp` 减法中，`CF=1, ZF=0, SF=0, OF=1` 在数学上根本不可能同时出现！** 验证了有符号溢出 `OF=1` 时，`a` 和 `b` 必异号：若 `a>=0, b<0`，减法结果必为负（`SF=1`）；若 `a<0, b>=0`，无符号无借位（`CF=0`）。这是一道检验是否真正理解补码与标志位硬件逻辑的绝佳陷阱题！

</details>

**练习 4**：假设一个程序开启了 **Stack Canary** 和 **NX**，但**关闭了 ASLR**。为什么攻击者即便无法向栈注入并执行 Shellcode，依然可能通过一次信息泄露或漏洞达成控制流劫持？请简述核心思路。

<details>
<summary>参考答案与解题思路</summary>

关闭 ASLR 意味着 `libc.so` 和主可执行文件的基地址每次启动完全固定：
1. **针对 NX**：攻击者不再把代码写在栈上，而是采用 **ROP（Return-Oriented Programming）** 或 **`ret2libc`**——在已知固定地址的 `.text` 段与 `libc` 里寻找以 `ret` 结尾的短指令序列（Gadgets），把这些地址连同参数按顺序拼接成伪造调用链覆盖到栈上，每执行完一个 `ret` 就自动弹出下一个 gadget 地址，完全不需要栈具备可执行权限。
2. **针对 Canary**：单纯栈溢出覆盖返回地址一定会先破坏 Canary，但若存在**格式化字符串漏洞**（如 `printf(user_input)` 用 `%p` 打印栈内容）或**任意相对地址写漏洞**（直接跳过 Canary 修改返回地址），攻击者就可以原样写回 Canary 或彻底绕开它。因此现代加固必须把 Canary、NX、ASLR/PIE 和 RELRO 组合启用，缺一不可。

</details>
