---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 3
series_title: 计算机系统原理
tags: [ELF, 链接器, 动态链接]
title: 计算机系统原理 03 · 编译流水线、ELF 结构与动态链接
summary: 走通预处理到链接四阶段，剖析 ELF 双视角、强弱符号规则、重定位字节手算、静态库顺序陷阱及 PIC/GOT/PLT 延迟绑定全流程。
---

## 本章目标与前置知识

你一定遇到过 `undefined reference to 'pthread_create'`、把静态库放错顺序突然编译失败、或者两个 `.c` 文件里同名全局变量悄悄互相踩坏内存。这些错误都发生在编译器已经愉快工作完毕、轮到**链接器（Linker, `ld`）**与**动态加载器（Dynamic Linker, `ld-linux.so`）**上场的时候。

学完本章后，你应当能够：

- 说清从 `.c` 源码到可执行文件的预处理、编译、汇编、链接四步产物与对应 GCC 开关。
- 区分 ELF 文件的**链接视图（节表 Section）**与**执行视图（程序头表 Segment）**，并指出 `.text`、`.rodata`、`.data`、`.bss` 的加载属性。
- 熟练应用强/弱符号三条解析规则，理解为何现代 GCC 默认 `-fno-common` 以阻断静默覆盖缺陷。
- 徒手计算 `R_X86_64_PC32` 与 `R_X86_64_32` 重定位项的补丁数值，并按小端序写入目标字节。
- 用 `E/U/D` 集合扫描模型解释静态库 `.a` 的链接顺序陷阱，并掌握 `readelf`、`objdump`、`nm` 的排查组合。
- 完整画出位置无关代码（PIC）下 `PLT` 与 `GOT` 在首次调用和第二次调用时的延迟绑定跳转路径。

**前置知识**：第 1 章小端序与补码表示，第 2 章 x86-64 寄存器、`call`/`jmp` 指令及栈帧概念。

## 编译流水线四阶段

执行一句看似简单的 `gcc main.c sum.c -o prog`，驱动器 `gcc` 实际在后台依次唤醒了四个独立工具：

| 阶段 | 工具 | 输入 → 输出 | 对应 GCC 参数 | 核心工作 |
| --- | --- | --- | --- | --- |
| 1. 预处理 | `cpp` | `main.c` → `main.i` | `-E` | 展开 `#include`、替换宏、剔除注释与未命中条件编译分支 |
| 2. 编译 | `cc1` | `main.i` → `main.s` | `-S` | 词法/语法/语义分析、IR 优化、寄存器分配并生成汇编文本 |
| 3. 汇编 | `as` | `main.s` → `main.o` | `-c` | 将汇编指令翻译为机器码，打包成**可重定位目标文件**（ELF） |
| 4. 链接 | `ld` | `*.o` + 库 → `prog` | 默认 | 合并同类节、执行**符号解析**与**重定位**，输出可执行 ELF |

分离编译的威力在于修改 `sum.c` 时只需重新编译 `sum.o` 再重链接，不必从头编译整个工程；但也正因为编译器每次只能看到**一个翻译单元（Translation Unit）**，所有跨文件的函数与变量地址在 `.o` 文件里都还是待填的“占位符”。

## ELF 文件双视角结构：节表与程序头

Linux 下的可重定位目标文件（`.o`）、可执行文件（无后缀）与共享库（`.so`）全部遵循 **ELF（Executable and Linkable Format）** 二进制格式。ELF 最精巧的设计是它同时向两类读者提供了两张索引表：

- **链接视图（Linking View）—— 节头表（Section Header Table）**：服务于链接器和调试器。它将文件内容细粒度地切分为不同**节（Section）**：
  - `.text`：已编译的机器指令。
  - `.rodata`：只读常量数据（字符串字面量、`switch` 跳转表、`const` 全局常量）。
  - `.data`：已初始化为非零值的全局与 `static` 变量（实打实占用磁盘空间）。
  - `.bss`（Better Save Space）：未初始化或初始化为 `0` 的全局与 `static` 变量。**在磁盘上不占实际数据字节**，仅在节头记录大小，加载时由内核映射零页（Zero Page）！
  - `.symtab`：符号表，记录本模块定义和引用的所有函数、全局变量及 `static` 局部静态变量（不含普通栈局部变量）。
  - `.rela.text` / `.rela.data`：重定位表，列出哪些偏移位置需要在链接时填补真实地址。
  - `.strtab`：字符串表，存放符号名和节名的以 `'\0'` 结尾的字符串。
- **执行视图（Execution View）—— 程序头表（Program Header Table）**：服务于操作系统内核加载器。运行程序时内核并不关心 `.symtab` 或几十个细分节，它只需按 **段（Segment，`PT_LOAD`）** 把权限相同的节合并起来，用 `mmap` 按 **4 KB 页对齐**直接映射进进程虚拟地址空间！

下图直观展示了两个 `.o` 目标文件经过链接器合并后，如何从“链接视图的节”重组为“执行视图的虚拟内存段”：

```svg
<!-- caption: 图 3-1：可重定位目标文件（链接视图节表）经链接器合并为可执行 ELF（执行视图 PT_LOAD 段） -->
<svg viewBox="0 0 760 325" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrE" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="309" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">ELF 双视角：链接器将多份 .o 的同类节合并，并映射为内存权限一致的加载段</text>

  <!-- Left column: main.o -->
  <text x="108" y="58" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">main.o（链接视图）</text>
  <rect x="34" y="66" width="148" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="108" y="84" text-anchor="middle" font-size="11" fill="var(--svg-muted)">ELF Header</text>
  <rect x="34" y="96" width="148" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="108" y="116" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">.text (main)</text>
  <rect x="34" y="130" width="148" height="26" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="108" y="147" text-anchor="middle" font-size="11" fill="var(--svg-teal)">.rodata</text>
  <rect x="34" y="158" width="148" height="26" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="108" y="175" text-anchor="middle" font-size="11" fill="var(--svg-green)">.data (array)</text>
  <rect x="34" y="186" width="148" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-dasharray="4 2"/>
  <text x="108" y="202" text-anchor="middle" font-size="10" fill="var(--svg-amber)">.bss（磁盘 0B）</text>
  <rect x="34" y="212" width="148" height="44" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="108" y="231" text-anchor="middle" font-size="10" fill="var(--svg-muted)">.symtab / .rela.text</text>
  <text x="108" y="246" text-anchor="middle" font-size="10" fill="var(--svg-muted)">.strtab / Section Table</text>

  <!-- Second object indicator -->
  <rect x="34" y="268" width="148" height="32" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="108" y="288" text-anchor="middle" font-size="11" fill="var(--svg-ink)">sum.o（含 .text sum）</text>

  <!-- Arrows to ld box -->
  <line x1="186" y1="158" x2="232" y2="158" stroke="var(--svg-muted)" stroke-width="1.5" marker-end="url(#arrE)"/>
  <line x1="186" y1="284" x2="232" y2="200" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4 3" marker-end="url(#arrE)"/>

  <!-- Middle: Executable ELF -->
  <text x="336" y="58" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">可执行文件 prog（ELF）</text>
  <rect x="238" y="66" width="196" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="336" y="84" text-anchor="middle" font-size="11" fill="var(--svg-muted)">ELF Header + Program Headers</text>

  <rect x="238" y="96" width="196" height="58" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="336" y="118" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">合并 .text + .init + .plt</text>
  <text x="336" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">含 main, sum 及启动代码 _start</text>

  <rect x="238" y="156" width="196" height="32" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="336" y="176" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-teal)">合并 .rodata（字符串/常量）</text>

  <rect x="238" y="190" width="196" height="36" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="336" y="212" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-green)">合并 .data + .got（已初始化）</text>

  <rect x="238" y="228" width="196" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-dasharray="4 2"/>
  <text x="336" y="246" text-anchor="middle" font-size="11" fill="var(--svg-amber)">合并 .bss（仅记录 memsz）</text>

  <rect x="238" y="260" width="196" height="40" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="336" y="278" text-anchor="middle" font-size="10" fill="var(--svg-muted)">.symtab / .debug（运行时不加载）</text>
  <text x="336" y="292" text-anchor="middle" font-size="10" fill="var(--svg-muted)">可用 strip 命令剔除减体积</text>

  <!-- Arrows to Virtual Memory Segments -->
  <line x1="438" y1="125" x2="494" y2="112" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arrE)"/>
  <line x1="438" y1="172" x2="494" y2="168" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arrE)"/>
  <line x1="438" y1="215" x2="494" y2="228" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arrE)"/>

  <!-- Right column: Virtual Address Space (Execution View) -->
  <text x="614" y="58" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">进程虚拟内存（执行视图段）</text>

  <rect x="498" y="82" width="232" height="58" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="614" y="106" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">PT_LOAD — 代码段 (R-X)</text>
  <text x="614" y="125" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">0x401000（可读可执行，不可写）</text>

  <rect x="498" y="148" width="232" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="614" y="168" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">PT_LOAD — 只读段 (R--)</text>
  <text x="614" y="183" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">0x402000（4KB 页对齐隔离）</text>

  <rect x="498" y="200" width="232" height="68" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="614" y="222" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">PT_LOAD — 数据段 (RW-)</text>
  <text x="614" y="240" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">0x404000（含 .data + 补零 .bss）</text>
  <text x="614" y="256" text-anchor="middle" font-size="10" fill="var(--svg-rose)">不可执行（NX bit = 1）</text>

  <text x="614" y="294" text-anchor="middle" font-size="10" fill="var(--svg-muted)">现代 GCC 默认 -pie，基址由 ASLR 随机化</text>
</svg>
```

> [!NOTE]
> 你会注意到执行视图中不同权限段之间被按 **4 KB 页**隔离（例如从 `0x401000` 跳到 `0x402000` 乃至 `0x404000`）。这是因为硬件 MMU 只能以“页”为粒度设置 `R/W/X` 权限，同一页内的字节无法既可写又只读。

## 符号解析：强/弱符号规则与踩坑实录

链接器把每个 `.o` 文件里的全局符号分为两类：**强符号（Strong）**包括所有函数定义和**已初始化**（即使初始化为 `0`！）的全局变量；**弱符号（Weak）**包括**未初始化**的全局变量（传统上放在 `COMMON` 伪节中）。

在多个目标文件出现同名全局符号时，传统链接器遵循三条解析规则：

1. **规则 1**：不允许存在多个同名的强符号（报错 `multiple definition`）。
2. **规则 2**：若有一个强符号和多个弱符号同名，**选择强符号**。
3. **规则 3**：若存在多个同名弱符号，**任意选择一个**（通常选体积较大的那个）。

请看一个极具杀伤力的真实踩坑案例：

```c
/* foo.c */
#include <stdio.h>
void f(void);
int y = 15212;
int x = 15213;    /* 强符号：4 字节 int */

int main(void) {
    f();
    printf("x = 0x%x, y = 0x%x\n", x, y);
    return 0;
}

/* bar.c */
double x;         /* 弱符号：8 字节 double（若开启 -fcommon！） */
void f(void) {
    x = -0.0;     /* IEEE 754 编码为 0x8000000000000000，写 8 字节！ */
}
```

在启用 `-fcommon` 的旧版 GCC（GCC 9 及更早默认）下，上述代码**连一个报错都没有**直接编译通过！按规则 2，链接器选择了 `foo.c` 中 4 字节的强符号 `x`，但在 `bar.c` 的 `f()` 函数里，编译器以为 `x` 是 8 字节的 `double`，于是把 `0x8000000000000000` 写入了 `x` 所在的地址——多出来的 4 字节 `0x80000000` 直接无声无息地**覆盖掉了紧挨着它的变量 `y`**！运行结果 `y` 变成了 `0x80000000`。

> [!IMPORTANT]
> **GCC 10 起已默认启用 `-fno-common`**：未初始化的全局变量不再放入 `COMMON` 伪节，而是直接视为 `.bss` 中的**强符号**，一旦跨文件重定义立刻报 `multiple definition` 拦截！即便如此，工程上仍应养成两个好习惯：只在 `.c` 内使用的全局符号一律加 `static`；跨文件共享的变量在 `.h` 里用 `extern` 声明且仅在一个 `.c` 里定义。

## 静态重定位公式与字节手算

当符号解析把所有引用绑定到唯一定义后，链接器就给每个节分配最终的运行时虚拟地址 $\mathrm{ADDR}(s)$，从而也确定了每个符号的虚拟地址 $\mathrm{ADDR}(\text{sym})$。接下来它遍历 `.rela.text` 中的每一条重定位项 `r`（含偏移 `r.offset`、目标符号 `r.symbol`、重定位类型 `r.type`、附加常数 `r.addend`），修改指令里的占位符字节。

在 x86-64 上最常见的两种静态重定位类型如下（记待修正 4 字节在内存中的运行时地址为 $\text{refaddr} = \mathrm{ADDR}(s) + r.\text{offset}$）：

1. **`R_X86_64_PC32`（PC 相对 32 位地址，用于 `call` / `jmp` 以及 RIP 相对数据访问）**：

$$
\text{patch}_{32} = \mathrm{ADDR}(r.\text{symbol}) + r.\text{addend} - \big(\mathrm{ADDR}(s) + r.\text{offset}\big)
$$

2. **`R_X86_64_32`（32 位绝对地址，用于非 PIE 程序将全局符号地址作为立即数装入寄存器）**：

$$
\text{patch}_{32} = \mathrm{ADDR}(r.\text{symbol}) + r.\text{addend}
$$

为什么 `PC32` 的 `r.addend` 总是 **`-4`**？因为 x86-64 执行 `call rel32`（指令 `e8 XX XX XX XX`，共 5 字节）时，CPU 已经先把 `%rip` 自增到了**下一条指令的首地址**，也就是 `refaddr + 4`！所以指令里填的偏移量必须满足 `target = (refaddr + 4) + patch`，移项即 `patch = target - 4 - refaddr`——`-4` 正是由此而来。

### 完整数值手算算例

假设非 PIE 链接后地址分配如下：

- `main` 所在的 `.text` 节起始地址：$\mathrm{ADDR}(\text{.text}) = \text{0x401120}$
- 函数 `sum` 最终地址：$\mathrm{ADDR}(\text{sum}) = \text{0x401150}$
- 全局数组 `array` 最终地址：$\mathrm{ADDR}(\text{array}) = \text{0x404020}$

在 `main.o` 的反汇编中看到两条待填指令（占位字节全 `00`）：

```text
0d:  bf 00 00 00 00      mov    $0x0,%edi      # rela: offset=0x0e, R_X86_64_32,   sym=array, addend=0
12:  e8 00 00 00 00      call   17 <main+0x17> # rela: offset=0x13, R_X86_64_PC32, sym=sum,   addend=-4
```

逐条手算写入的 4 字节（小端序）：

1. **`mov $array, %edi`（`R_X86_64_32`）**：
   $$\text{patch}_{32} = \text{0x404020} + 0 = \text{0x00404020}$$
   按小端序写入偏移 `0x0e` 处：`20 40 40 00`。
2. **`call sum`（`R_X86_64_PC32`）**：
   $$\text{refaddr} = \text{0x401120} + \text{0x13} = \text{0x401133}$$
   $$\text{patch}_{32} = \text{0x401150} + (-4) - \text{0x401133} = \text{0x19}\; (\text{十进制 } 25)$$
   按小端序写入偏移 `0x13` 处：`19 00 00 00`。

**反向验算**：运行时执行到 `call` 指令后，`%rip` 指向下一条指令地址 `0x401133 + 4 = 0x401137`，加上偏移 `0x19` 得到 `0x401137 + 0x19 = 0x401150`，分毫不差地命中 `sum` 的入口！

## 静态库链接算法与顺序陷阱

静态库（如 `libvec.a`）本质上是多个 `.o` 文件用 `ar rcs libvec.a addvec.o multvec.o` 打包成的归档文件。链接器**不会**把整个 `.a` 全塞进可执行文件，而是维护三个集合，**从左到右仅扫描命令行参数一遍**：

- **`E`**：最终合并到可执行文件中的目标文件集合。
- **`U`**：当前尚未找到定义的引用符号集合。
- **`D`**：前面已扫描的目标文件中定义过的符号集合。

每遇到一个普通 `.o` 文件，直接加入 `E` 并更新 `U` 和 `D`；每遇到一个 `.a` 静态库，链接器反复遍历库内成员，**仅当某个成员定义了 `U` 中的符号时**，才把该成员拉入 `E` 并更新 `U`、`D`；没被用到的成员会被直接跳过。扫描完命令行所有参数后，若 `U` 仍非空，立刻报错 `undefined reference`！

这就是著名的**静态库顺序陷阱**：

- `gcc libvec.a main.o -o prog` → **失败！** 扫 `libvec.a` 时 `U` 是空的，一个成员都不会拉入；扫 `main.o` 时 `addvec` 才进入 `U`，但链接器不会回头重扫。
- `gcc main.o libvec.a -o prog` → **成功！** 准则永远是：**把调用者放在左边，被依赖的库放在右边**。
- 若两个静态库存在循环依赖（`liba.a` 调 `libb.a`，`libb.a` 又调 `liba.a`），可写成 `liba.a libb.a liba.a` 或使用 `-Wl,--start-group -la -lb -Wl,--end-group` 强制循环扫描至不动点。

## PIC 位置无关代码与 GOT/PLT 延迟绑定

静态链接会造成两大浪费：磁盘和物理内存里每个进程都冗余拷贝了一份 `libc`，修复一个 OpenSSL 安全漏洞要重新编译全系统软件。**共享库（Shared Library, `.so`）** 让多个进程共享同一份只读 `.text` 物理内存页，代价是库在每个进程虚拟地址空间里的加载基址都是**运行时随机确定**的。

如何让同一份机器码加载到任意地址都能正常运行？答案是 **位置无关代码（Position-Independent Code, PIC）**。它的核心不变量是：

> **无论一个模块被加载到虚拟内存的哪个地址，它内部的数据段与代码段之间的相对距离始终是编译/链接期已知的常数！**

因此，访问模块内部全局变量直接用 RIP 相对寻址 `var(%rip)` 即可；而对于**外部共享库全局变量或函数**（例如 `libc` 里的 `printf`），模块在自己的可写数据段里开辟一张 **GOT（Global Offset Table，全局偏移表）**，每项 8 字节存放目标真实地址。代码只需相对 `%rip` 读 `GOT[i]`——指令本身一字节都不用修改，彻底保住了 `.text` 段的只读与多进程共享！

### PLT 与延迟绑定（Lazy Binding）全流程

一个大型程序可能引用上千个动态库函数，但一次运行也许只调用了其中几十个。如果在启动时就把所有函数地址解析完，会显著拖慢启动速度。为此 Linux 引入了 **PLT（Procedure Linkage Table，过程链接表）** 配合 GOT 实现**按需延迟绑定**：

```svg
<!-- caption: 图 3-2：动态链接 GOT/PLT 延迟绑定双路径——首次调用触发解析回写 GOT，第二次起直接零开销跳转 -->
<svg viewBox="0 0 760 330" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrRed" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
    <marker id="arrGrn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arrBlu" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="314" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">PIC 共享函数调用：PLT 与 GOT 延迟绑定（Lazy Binding）全流程</text>

  <!-- Legend -->
  <line x1="170" y1="53" x2="205" y2="53" stroke="var(--svg-amber)" stroke-width="2.2" marker-end="url(#arrRed)"/>
  <text x="212" y="57" font-size="11" fill="var(--svg-ink)">首次调用（慢路径，解析并回写）</text>
  <line x1="425" y1="53" x2="460" y2="53" stroke="var(--svg-green)" stroke-width="2.2" marker-end="url(#arrGrn)"/>
  <text x="467" y="57" font-size="11" fill="var(--svg-ink)">第二次及以后（快路径，直接跳转）</text>

  <!-- Caller -->
  <rect x="28" y="102" width="132" height="58" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="94" y="126" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">main (.text)</text>
  <text x="94" y="145" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-accent)">call printf@plt</text>

  <!-- PLT[n] -->
  <rect x="206" y="78" width="212" height="90" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="312" y="99" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">PLT[n]（代码段 R-X）</text>
  <text x="218" y="120" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">jmp  *GOT[n](%rip)</text>
  <text x="218" y="139" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">push $reloc_index</text>
  <text x="218" y="156" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">jmp  PLT[0]</text>

  <!-- GOT -->
  <rect x="488" y="78" width="234" height="90" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="605" y="99" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">GOT 表（数据段 RW-）</text>
  <rect x="502" y="108" width="206" height="24" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="605" y="124" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">GOT[1]: link_map | GOT[2]: resolver</text>
  <rect x="502" y="137" width="206" height="24" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="605" y="153" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">GOT[n]: 初始指向 push → 后覆写为真实地址</text>

  <!-- PLT[0] -->
  <rect x="206" y="218" width="212" height="72" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="312" y="240" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-amber)">PLT[0]（公共跳板）</text>
  <text x="218" y="260" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">push GOT[1](%rip)</text>
  <text x="218" y="277" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">jmp  *GOT[2](%rip)</text>

  <!-- _dl_runtime_resolve & libc -->
  <rect x="488" y="206" width="234" height="44" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="605" y="226" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-rose)">_dl_runtime_resolve</text>
  <text x="605" y="241" text-anchor="middle" font-size="10" fill="var(--svg-muted)">查找符号真实地址并回写 GOT[n]</text>

  <rect x="488" y="266" width="234" height="42" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="605" y="286" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">libc.so：printf 真实代码</text>
  <text x="605" y="300" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">例：0x7f12a4060770</text>

  <!-- Flow arrows -->
  <!-- main -> PLT[n] -->
  <line x1="160" y1="126" x2="202" y2="126" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arrBlu)"/>
  <text x="181" y="118" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">①</text>

  <!-- PLT[n] jmp *GOT[n] -> GOT[n] -->
  <path d="M 418 118 L 484 146" fill="none" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arrRed)"/>
  <text x="453" y="123" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">② 查表</text>

  <!-- GOT[n] initially jumps back to push in PLT[n] -->
  <path d="M 502 154 C 460 176, 445 142, 422 140" fill="none" stroke="var(--svg-amber)" stroke-width="1.7" stroke-dasharray="4 3" marker-end="url(#arrRed)"/>
  <text x="456" y="177" text-anchor="middle" font-size="9.5" fill="var(--svg-amber)">③ 首次弹回</text>

  <!-- PLT[n] -> PLT[0] -->
  <line x1="312" y1="168" x2="312" y2="214" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arrRed)"/>
  <text x="295" y="196" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">④</text>

  <!-- PLT[0] -> _dl_runtime_resolve -->
  <line x1="418" y1="242" x2="484" y2="229" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arrRed)"/>
  <text x="452" y="226" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">⑤</text>

  <!-- _dl_runtime_resolve writes back GOT[n] -->
  <path d="M 722 225 C 744 205, 744 152, 712 149" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="4 2" marker-end="url(#arrRed)"/>
  <text x="734" y="188" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-amber)" transform="rotate(-90 734 188)">⑥ 覆写</text>

  <!-- Fast path: GOT[n] -> printf directly -->
  <path d="M 605 161 L 605 190 L 668 190 L 668 262" fill="none" stroke="var(--svg-green)" stroke-width="2.1" marker-end="url(#arrGrn)"/>
  <text x="646" y="185" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-green)">⑦ 快路径</text>

  <!-- Also first call tail-jumps into printf -->
  <line x1="605" y1="250" x2="605" y2="262" stroke="var(--svg-amber)" stroke-width="1.7" marker-end="url(#arrRed)"/>
</svg>
```

一步一步核对这 7 个步骤：

- **首次调用**：`main` 跳进 `PLT[n]` → 执行 `jmp *GOT[n](%rip)` → 此时 `GOT[n]` 里填的正是 `PLT[n]` 下一条指令 `push $reloc_index` 的地址，所以控制权又绕回 `PLT[n]` → 压入重定位索引后跳进公共跳板 `PLT[0]` → 压入模块句柄 `GOT[1]` 后跳进动态链接器入口 `GOT[2]`（即 `_dl_runtime_resolve`）→ 动态链接器在已加载的共享库符号表中找出 `printf` 真实地址，**覆写进 `GOT[n]`**，并把控制权交给 `printf`。
- **第二次及以后**：`main` 跳进 `PLT[n]` → `jmp *GOT[n](%rip)` **一步直接飞进 `libc.so` 里的 `printf`**！开销仅仅是一次间接跳转。

> [!TIP]
> 在安全加固选项 **Full RELRO**（`-Wl,-z,relro,-z,now`）下，动态链接器会在进程启动时一次性完成所有 GOT 解析，然后调用 `mprotect` 将 GOT 页改为**只读**。它牺牲了少量启动延迟，换取了彻底杜绝“GOT 覆写劫持控制流”攻击的能力。

## 实操演练：双文件工程与 binutils 工具链解剖

创建两个最简 C 文件体验重定位与符号解析：

```c
/* sum.c */
int sum(int *a, int n) {
    int s = 0;
    for (int i = 0; i < n; ++i) {
        s += a[i];
    }
    return s;
}
```

```c
/* main.c */
#include <stdio.h>

extern int sum(int *a, int n);
int array[2] = {10, 20};

int main(void) {
    int val = sum(array, 2);
    printf("sum = %d\n", val);
    return 0;
}
```

在 Linux 下依次执行下列命令，用 `gcc`、`nm`、`readelf`、`objdump`、`ldd` 把 ELF 剥开来看：

```bash
# 编译为非 PIE 可重定位与可执行文件，便于对照绝对地址与 PC32 重定位
gcc -O1 -c main.c sum.c
gcc -O1 -no-pie main.o sum.o -o prog

# 1. 查看符号表（T=代码段全局, U=未定义外部引用, D=已初始化数据段）
nm main.o

# 2. 查看可重定位目标文件的重定位表与反汇编
objdump -d -r main.o

# 3. 查看 ELF 节头表与程序头段映射
readelf -S prog | head -n 20
readelf -l prog

# 4. 查看最终可执行文件依赖哪些动态共享库
ldd prog
./prog
```

典型的关键输出摘录如下：

```text
$ nm main.o
0000000000000000 D array
0000000000000000 T main
                 U printf
                 U sum

$ objdump -d -r main.o
0000000000000000 <main>:
   0:  48 83 ec 08           sub    $0x8,%rsp
   4:  be 02 00 00 00        mov    $0x2,%esi
   9:  bf 00 00 00 00        mov    $0x0,%edi
                        a: R_X86_64_32   array
   e:  e8 00 00 00 00        call   13 <main+0x13>
                        f: R_X86_64_PC32 sum-0x4
  13:  89 c6                 mov    %eax,%esi
  15:  48 8d 3d 00 00 00 00  lea    0x0(%rip),%rdi
                       18: R_X86_64_PC32 .rodata.str1.1-0x4
  1c:  b8 00 00 00 00        mov    $0x0,%eax
  21:  e8 00 00 00 00        call   26 <main+0x26>
                       22: R_X86_64_PLT32 printf-0x4

$ ./prog
sum = 30
```

> [!NOTE]
> 你可能会在现代 `objdump` 输出里看到 `R_X86_64_PLT32` 而非 `R_X86_64_PC32`。对于本地函数（如 `sum`），链接器将其直接按 `PC32` 公式处理为相对直跳；对于共享库函数（如 `printf`），则导向 `PLT[n]` 跳板，本质计算完全相同。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `undefined reference to 'func'`，但确定 `.a` 里有该符号 | 静态库放在了依赖它的 `.o` **左边**，单遍扫描时 `U` 集为空被跳过 | 把 `-lfoo` 移到依赖者右边；循环依赖用 `-Wl,--start-group ... --end-group` |
| `error while loading shared libraries: libfoo.so: cannot open` | 动态库不在 `/lib`、`/usr/lib` 或 `ldconfig` 缓存路径中 | 编译时加 `-Wl,-rpath,'$ORIGIN/lib'` 或运行前设 `LD_LIBRARY_PATH`（慎用生产环境） |
| C++ 调用 C 函数报 `undefined reference`（符号名带 `_Z3foo`） | C++ 对函数名做了**名字修饰（Name Mangling）**以支持重载 | 在 C 头文件里用 `#ifdef __cplusplus extern "C" { #endif` 包裹声明 |
| 两个文件都写了 `int global;` 导致 GCC 10+ 报 `multiple definition` | GCC 10 起默认 **`-fno-common`**，未初始化全局变量也算强符号 | 仅在一个 `.c` 定义，其余文件改为 `extern int global;` 或加 `static` 私有化 |
| 编译共享库报 `relocation R_X86_64_PC32 ... can not be used when making a shared object` | 链接进 `.so` 的 `.o` 文件编译时漏加了 **`-fPIC`** | 为所有要打入 `.so` 的源文件加上 `-fPIC` 重新编译 |

## 本章小结

本章揭开了程序从散落的 `.c` 源码变为运行中进程的完整黑箱：ELF 同时提供细粒度节视图（服务链接与调试）与按 4 KB 页权限对齐的段视图（服务内核 `mmap` 加载）；强弱符号规则解释了跨文件命名冲突，重定位公式 `R_X86_64_PC32` 与 `R_X86_64_32` 把占位字节精确替换成小端序地址差或绝对地址；静态库 `E/U/D` 单遍扫描模型说明了库顺序为何生死攸关；而 PIC 与 GOT/PLT 延迟绑定则以精妙的间接跳转兼顾了共享库只读复用、ASLR 随机化与按需解析速度。

至此程序已经被正确加载并开始执行。但两份语义完全相同的 C 代码，为何有的每秒跑 10 亿次循环，有的却慢上 10 倍？下一章我们将深入 **CPU 超标量流水线、CPI/CPE 指标、编译器优化障碍、循环展开打破关键路径与分支预测惩罚定量分析**。

## 动手练习与思考题

**练习 1**：已知某非 PIE 可执行文件链接后，`.text` 段起始地址为 `0x401200`，`.data` 段起始地址为 `0x404040`，函数 `foo` 的最终地址为 `0x4011a0`，全局变量 `g` 的最终地址为 `0x404050`。在 `main.o` 中有两条重定位记录（均位于 `.text` 节）：
1. `offset = 0x21`，类型 `R_X86_64_PC32`，符号 `foo`，`addend = -4`（`call foo`）。
2. `offset = 0x12`，类型 `R_X86_64_PC32`，符号 `g`，`addend = -4`（`mov g(%rip), %eax`）。

请计算两条指令处需写入的 32 位有符号补码值（十进制与十六进制）及小端序 4 字节序列，并反向验算目标地址。

<details>
<summary>参考答案与解题思路</summary>

1. **`call foo`（向低地址跳转）**：
   - $\text{refaddr} = \text{0x401200} + \text{0x21} = \text{0x401221}$
   - $\text{patch}_{32} = \text{0x4011a0} + (-4) - \text{0x401221} = -133 = \text{0xFFFFFF7B}$
   - 小端序 4 字节：**`7b ff ff ff`**
   - 验算：下一条指令 `%rip = 0x401221 + 4 = 0x401225`，`0x401225 + (-133) = 0x4011a0`（精确命中 `foo`！）。

2. **`mov g(%rip), %eax`（向高地址访问数据段）**：
   - $\text{refaddr} = \text{0x401200} + \text{0x12} = \text{0x401212}$
   - $\text{patch}_{32} = \text{0x404050} + (-4) - \text{0x401212} = \text{0x2E3A} = 11834$
   - 小端序 4 字节：**`3a 2e 00 00`**
   - 验算：下一条指令 `%rip = 0x401212 + 4 = 0x401216`，`0x401216 + 0x2e3a = 0x404050`（精确命中 `g`！）。

</details>

**练习 2**：假设有两个静态库和目标文件：
- `main.o` 定义 `main`，引用 `f`。
- `libx.a` 包含两个成员：`x1.o`（定义 `f`，引用 `g`）和 `x2.o`（定义 `h`）。
- `liby.a` 包含一个成员：`y1.o`（定义 `g`，引用 `h`）。

请逐个追踪 `E`、`U`、`D` 集合，判断命令 `gcc main.o libx.a liby.a` 能否链接成功；若失败，请给出至少两种修复命令。

<details>
<summary>参考答案与解题思路</summary>

追踪命令 `gcc main.o libx.a liby.a`：
1. 扫 `main.o`：`E={main.o}`, `D={main}`, `U={f}`。
2. 扫 `libx.a`：`x1.o` 定义了 `f`（在 `U` 中！），拉入 `x1.o` → `E={main.o, x1.o}`, `D={main, f}`, `U={g}`。`x2.o` 定义的 `h` 此时不在 `U` 中，跳过。
3. 扫 `liby.a`：`y1.o` 定义了 `g`（在 `U` 中！），拉入 `y1.o` → `E={main.o, x1.o, y1.o}`, `D={main, f, g}`, `U={h}`。
4. 扫描结束，**`U = {h}` 非空**，报错 `undefined reference to 'h'`，**链接失败！**

修复方案（任选其一）：
- 重复列出依赖库：`gcc main.o libx.a liby.a libx.a`（第二遍扫 `libx.a` 会拉入 `x2.o` 补齐 `h`）。
- 使用分组参数：`gcc main.o -Wl,--start-group libx.a liby.a -Wl,--end-group`。

</details>

**练习 3**：在传统 `-fcommon` 语义下（强/弱符号规则生效），分别判断以下三组模块声明是报错还是选中哪个定义：
- (a) 模块 1：`int x = 1;`；模块 2：`int x = 2;`
- (b) 模块 1：`int x;`；模块 2：`int x = 2;`
- (c) 模块 1：`int x;`；模块 2：`double x;`

<details>
<summary>参考答案与解题思路</summary>

- (a) 两个都是强符号 → 违反规则 1，**链接报错**（`multiple definition of 'x'`）。
- (b) 模块 1 为弱符号，模块 2 为强符号 → 依据规则 2，**选择模块 2 的 `int x = 2`**（在 GCC 10+ 默认 `-fno-common` 下则会报错）。
- (c) 两个都是弱符号 → 依据规则 3，**任意选择一个**（GNU `ld` 传统上选体积较大的 8 字节 `double x` 并发出 `-Wl,--warn-common` 警告），这极其危险，因为在模块 1 看来 `x` 只是 4 字节 `int`；而在现代 GCC 10+ `-fno-common` 下会直接报错拦截。

</details>

**练习 4**：为什么在开启 **Full RELRO**（`-Wl,-z,relro,-z,now`）的情况下，ELF 文件里依然可能存在 PLT/GOT 表项，只是运行时不再进行延迟绑定？

<details>
<summary>参考答案与解题思路</summary>

因为共享库被加载到随机虚拟地址时，主程序和 `.so` 的 `.text` 段必须保持 **PIC（位置无关且只读共享）**，编译器生成机器码时不能把动态符号地址硬编码进指令里。因此 `.text` 依然通过 `call sym@plt` → `jmp *GOT[n](%rip)` 间接跳转（或通过 `-fno-plt` 直接 `call *GOT[n](%rip)` 省去跳板！）。Full RELRO 改变的只是**填充 `GOT[n]` 的时机和页权限**：它让动态链接器在进入 `main` 之前一次性把所有 `GOT[n]` 填成真实地址，然后 `mprotect` 设为只读（`R--`），从而彻底消除延迟绑定窗口期的 GOT 篡改风险。

</details>
