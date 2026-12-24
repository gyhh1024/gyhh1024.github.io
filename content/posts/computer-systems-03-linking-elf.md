---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 3
series_title: 计算机系统原理
tags: [ELF, 链接器, 动态链接]
title: 计算机系统原理 03 · 编译流水线、ELF 结构与动态链接
summary: 用排错视角走通编译链接：看懂 ELF 节与段、强弱符号、重定位和静态库顺序，能定位未定义符号、缺共享库与延迟绑定；附 readelf/objdump/nm 命令与面试速查。
---

## 本章目标与前置知识

你一定遇到过 `undefined reference to 'pthread_create'`、把静态库放错顺序突然编译失败、或者两个 `.c` 文件里同名全局变量悄悄互相踩坏内存。这些错误都发生在编译器已经愉快工作完毕、轮到**链接器（Linker, `ld`）**与**动态加载器（Dynamic Linker, `ld-linux.so`）**上场的时候。

学完本章后，你应当能够：

- 说清预处理、编译、汇编、链接四步的产物与 GCC 开关，区分 `.o`、`.a`、`.so` 和可执行文件。
- 用 `readelf`、`objdump`、`nm`、`ldd` 查节、段、符号、重定位和依赖，独立定位 `undefined reference` 与缺库错误。
- 解释强/弱符号规则和 `-fno-common`，避免跨文件同名变量静默覆盖，知道 C++ name mangling 的处理方式。
- 会计算 `R_X86_64_PC32` 与 `R_X86_64_32` 的补丁值并验算 `call` 目标，理解 `addend = -4` 的来历。
- 用 `E/U/D` 模型解释静态库顺序陷阱并会修；能画出 PIC 下 GOT/PLT 首次与后续调用路径，说明延迟绑定与 Full RELRO。
- 面试能答静态/动态链接、PIC、GOT/PLT、重定位、rpath 与 `LD_LIBRARY_PATH` 等高频题。

**前置知识**：第 1 章小端序与补码表示，第 2 章 x86-64 寄存器、`call`/`jmp` 指令及栈帧概念。

## 程序员视角：这章用在哪

链接错误是日常开发里出现频率最高的“玄学”问题之一：本地好好的，CI 换台机器就 `undefined reference`；静态库调整一下顺序就编不过；容器里 `cannot open shared object file`；给 C++ 库写 C 接口忘了 `extern "C"`，链接器报一串 `_Z...` 符号找不到；想编个 `.so` 又遇到 `relocation R_X86_64_PC32 ... can not be used when making a shared object`。这些都不是“编译器抽风”，而是 ELF 结构、符号解析、重定位和动态加载器在按规则办事。会看 `nm`、`readelf`、`objdump`、`ldd`，再加上 `LD_DEBUG` 和 `-Wl,--trace`，大多数链接问题十分钟内能定位。

不做算法工程师，这一章依然很值钱。面试里“编译四阶段”“静态链接和动态链接怎么选”“为什么共享库要 `-fPIC`”“GOT/PLT 怎么工作”“静态库为什么放后面”是系统方向高频题；工程里，它决定了你的二进制体积、启动速度、容器镜像大小、依赖管理、插件热更新（`dlopen`）、以及安全加固（PIE、RELRO、GOT 劫持）。开源生态里，glibc 的 `ld.so`、Python C 扩展的 manylinux/auditwheel、OpenSSL 的共享库升级、Linux 发行版的 `ldconfig`、以及 `mold`/`lld` 这类新链接器，都建立在本章概念之上。至于 ELF 头部字段偏移、重定位补丁的完整手算、PLT 里的每一条指令，可以先跳过；先学会“出错时看哪张表、用哪个工具”。

- **构建与链接排错**：`nm` 看符号、`objdump -dr` 看重定位、`readelf -S/-l/-d` 看节/段/依赖、`ldd` 看运行时库、`LD_DEBUG` 看加载与绑定。
- **库与依赖管理**：静态库用 `ar` 打包、动态库用 `-fPIC -shared` 构建；`-L/-l`、`-Wl,-rpath`、`LD_LIBRARY_PATH`、`ldconfig`、`NEEDED` 与 `SONAME`。
- **跨语言与插件**：C++ 调 C 用 `extern "C"`；Python `ctypes`/C 扩展、Rust FFI、JNI 都依赖 C ABI 与动态符号；`dlopen`/`dlsym` 是插件系统的基础。
- **安全与性能**：PIE、RELRO、`-z now`、GOT 劫持防护；延迟绑定影响启动时间，`-fno-plt`、静态链接、LTO、`mold`/`lld` 影响体积与链接速度。
- **可以先跳过**：重定位补丁的完整手算、ELF 字段级偏移、GOT/PLT 汇编细节；先记住结论与排查命令，需要时再展开折叠块。

## 编译流水线四阶段

执行一句看似简单的 `gcc main.c sum.c -o prog`，驱动器 `gcc` 实际在后台依次唤醒了四个独立工具：

| 阶段 | 工具 | 输入 → 输出 | 对应 GCC 参数 | 核心工作 |
| --- | --- | --- | --- | --- |
| 1. 预处理 | `cpp` | `main.c` → `main.i` | `-E` | 展开 `#include`、替换宏、剔除注释与未命中条件编译分支 |
| 2. 编译 | `cc1` | `main.i` → `main.s` | `-S` | 词法/语法/语义分析、IR 优化、寄存器分配并生成汇编文本 |
| 3. 汇编 | `as` | `main.s` → `main.o` | `-c` | 将汇编指令翻译为机器码，打包成**可重定位目标文件**（ELF） |
| 4. 链接 | `ld` | `*.o` + 库 → `prog` | 默认 | 合并同类节、执行**符号解析**与**重定位**，输出可执行 ELF |

分离编译的威力在于修改 `sum.c` 时只需重新编译 `sum.o` 再重链接，不必从头编译整个工程；但也正因为编译器每次只能看到**一个翻译单元（Translation Unit）**，所有跨文件的函数与变量地址在 `.o` 文件里都还是待填的“占位符”。

> [!TIP]
> 想亲眼看每一步，用 `gcc -save-temps -O1 main.c sum.c -o prog` 保留 `.i`/`.s`/`.o` 中间文件；想知道 GCC 实际调用了哪些子命令，用 `gcc -### ...` 打印命令但不执行。排查“到底哪个编译选项/哪条链接命令生效”时，这比读 Makefile 更直接。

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

排查时记住两张表的分工：**`readelf -S` 看节（链接/调试视角），`readelf -l` 看段（运行时内存视角）**。看到 `.bss` 的 `Type` 是 `NOBITS`、`Size` 很大但文件不大，不要以为文件损坏——它本来就不占文件字节。

## 符号解析：强/弱符号规则与踩坑实录

链接器把每个 `.o` 文件里的全局符号分为两类：**强符号（Strong）**包括所有函数定义和**已初始化**（即使初始化为 `0`！）的全局变量；**弱符号（Weak）**包括**未初始化**的全局变量（传统上放在 `COMMON` 伪节中）。

在多个目标文件出现同名全局符号时，传统链接器遵循三条解析规则：

1. **规则 1**：不允许存在多个同名的强符号（报错 `multiple definition`）。
2. **规则 2**：若有一个强符号和多个弱符号同名，**选择强符号**。
3. **规则 3**：若存在多个同名弱符号，**任意选择一个**（通常选体积较大的那个）。

请看一个极具杀伤力的真实踩坑案例。为便于复现相邻覆盖，下面把强符号 `x` 声明在 `y` 前面，并用 `-O0 -fcommon` 编译：

```c
/* foo.c：强符号 x（4 字节），y 紧跟在 x 后面 */
#include <stdio.h>
void f(void);
int x = 15213;
int y = 15212;

int main(void) {
    f();
    printf("x = 0x%x, y = 0x%x\n", x, y);
    return 0;
}
```

```c
/* bar.c：弱符号 double x（8 字节），写入 -0.0 会写 8 字节 */
double x;
void f(void) {
    x = -0.0; /* IEEE 754 编码为 0x8000000000000000，写 8 字节！ */
}
```

```bash
# GCC 10 起默认 -fno-common；用 -fcommon 才能复现旧的“静默合并”行为
gcc -fcommon -O0 foo.c bar.c -o weak_demo
./weak_demo
```

预期输出：

```text
x = 0x0, y = 0x80000000
```

在启用 `-fcommon` 的旧版 GCC（GCC 9 及更早默认）下，上述代码**连一个报错都没有**直接编译通过！按规则 2，链接器选择了 `foo.c` 中 4 字节的强符号 `x`，但在 `bar.c` 的 `f()` 函数里，编译器以为 `x` 是 8 字节的 `double`，于是把 `0x8000000000000000` 写入了 `x` 所在的地址——小端序下前 4 字节 `00 00 00 00` 把 `x` 写成 0，多出来的 4 字节 `0x80000000` 直接无声无息地**覆盖掉了紧挨着它的变量 `y`**！运行结果如上面所示。

> [!WARNING]
> 不同编译器、优化级别或链接脚本可能重新排布全局变量，实际被破坏的可能是 `x` 后面别的对象，不一定总是 `y`；但风险本质不变：**用 8 字节写入一个只有 4 字节的对象，必然越过边界污染相邻存储**。定位实际布局可以看 `objdump -t weak_demo | grep -E ' x$| y$'` 或 `nm -n weak_demo`。

> [!IMPORTANT]
> **GCC 10 起已默认启用 `-fno-common`**：未初始化的全局变量不再放入 `COMMON` 伪节，而是直接视为 `.bss` 中的**强符号**，一旦跨文件重定义立刻报 `multiple definition` 拦截！即便如此，工程上仍应养成两个好习惯：只在 `.c` 内使用的全局符号一律加 `static`；跨文件共享的变量在 `.h` 里用 `extern` 声明且仅在一个 `.c` 里定义。

## 静态重定位公式与字节手算

当符号解析把所有引用绑定到唯一定义后，链接器就给每个节分配最终的运行时虚拟地址，从而也确定了每个符号的虚拟地址。接下来它遍历 `.rela.text` 中的每一条重定位项 `r`（含偏移 `r.offset`、目标符号 `r.symbol`、重定位类型 `r.type`、附加常数 `r.addend`），修改指令里的占位符字节。

在 x86-64 上最常见的两种静态重定位类型如下（记待修正 4 字节在内存中的运行时地址为 `refaddr = ADDR(s) + r.offset`）：

**`R_X86_64_PC32`（PC 相对 32 位地址，用于 `call`/`jmp` 以及 RIP 相对数据访问）**：

$$
\text{patch}_{32} = \mathrm{ADDR}(r.\text{symbol}) + r.\text{addend} - \big(\mathrm{ADDR}(s) + r.\text{offset}\big)
$$

**`R_X86_64_32`（32 位绝对地址，用于非 PIE 程序将全局符号地址作为立即数装入寄存器）**：

$$
\text{patch}_{32} = \mathrm{ADDR}(r.\text{symbol}) + r.\text{addend}
$$

为什么 `PC32` 的 `r.addend` 总是 **`-4`**？因为 x86-64 执行 `call rel32`（指令 `e8 XX XX XX XX`，共 5 字节）时，CPU 已经先把 `%rip` 自增到了**下一条指令的首地址**，也就是 `refaddr + 4`！所以指令里填的偏移量必须满足 `target = (refaddr + 4) + patch`，移项即 `patch = target - 4 - refaddr`——`-4` 正是由此而来。

> [!NOTE]
> 现代 `objdump` 里经常看到 `R_X86_64_PLT32` 而非 `R_X86_64_PC32`。对于本地函数（如 `sum`），链接器将其直接按 `PC32` 公式处理为相对直跳；对于共享库函数（如 `printf`），则导向 `PLT[n]` 跳板，本质计算完全相同。`-no-pie` 下的绝对引用才会出现 `R_X86_64_32`。

### 完整数值手算算例

假设非 PIE 链接后地址分配如下：`.text` 节起始地址 `0x401120`，函数 `sum` 最终地址 `0x401150`，全局数组 `array` 最终地址 `0x404020`。在 `main.o` 的 `objdump -dr` 输出中看到两条待填指令（占位字节全 `00`）：

```text
0d:  bf 00 00 00 00      mov    $0x0,%edi      # rela: offset=0x0e, R_X86_64_32,   sym=array, addend=0
12:  e8 00 00 00 00      call   17 <main+0x17> # rela: offset=0x13, R_X86_64_PC32, sym=sum,   addend=-4
```

按公式算出的写入值与小端字节如下：

| 指令 | 重定位类型 | 关键输入 | 补丁值 | 写入的 4 字节（小端） |
| --- | --- | --- | --- | --- |
| `mov $array, %edi` | `R_X86_64_32` | `array = 0x404020`，addend 0 | `0x00404020` | `20 40 40 00` |
| `call sum` | `R_X86_64_PC32` | refaddr `0x401133`，`sum = 0x401150`，addend -4 | `0x19` | `19 00 00 00` |

反向验算：运行时执行到 `call` 指令后，`%rip` 指向下一条指令地址 `0x401133 + 4 = 0x401137`，加上偏移 `0x19` 得到 `0x401137 + 0x19 = 0x401150`，分毫不差地命中 `sum` 的入口！

完整的公式推导、`-4` 的来历和逐步手算放在折叠块里：

<details>
<summary>数学推导（可选看）：PC32/32 重定位公式与字节手算</summary>

链接器给每个节分配运行时地址 $\mathrm{ADDR}(s)$，也为每个符号确定地址。对重定位项 $r$（偏移 $r.\text{offset}$、符号 $r.\text{symbol}$、附加常数 $r.\text{addend}$），待修正的 4 字节位于

$$
\text{refaddr} = \mathrm{ADDR}(s) + r.\text{offset}
$$

**PC 相对（`R_X86_64_PC32`）**：

$$
\text{patch}_{32} = \mathrm{ADDR}(r.\text{symbol}) + r.\text{addend} - \big(\mathrm{ADDR}(s) + r.\text{offset}\big)
$$

**为什么 addend 总是 -4？** `call rel32` 共 5 字节（`e8 XX XX XX XX`），执行时 `%rip` 已指向下一条指令，即 `refaddr + 4`。要满足 `target = (refaddr + 4) + patch`，移项得 `patch = target - 4 - refaddr`，所以 addend = -4。

**32 位绝对（`R_X86_64_32`）**：

$$
\text{patch}_{32} = \mathrm{ADDR}(r.\text{symbol}) + r.\text{addend}
$$

**手算**：设 `ADDR(.text) = 0x401120`、`sum = 0x401150`、`array = 0x404020`。

1. `mov $array, %edi`（`R_X86_64_32`，offset `0x0e`，addend 0）：patch = `0x404020 + 0 = 0x00404020`；小端写入 `20 40 40 00`。
2. `call sum`（`R_X86_64_PC32`，offset `0x13`，addend -4）：refaddr = `0x401120 + 0x13 = 0x401133`；patch = `0x401150 - 4 - 0x401133 = 0x19`；小端写入 `19 00 00 00`。

反向验算：下一条指令 `%rip = 0x401133 + 4 = 0x401137`，加上 `0x19` 得到 `0x401150`，命中 `sum`。

注意：PC32 算出来的是**有符号** 32 位偏移，目标在代码段之前时结果为负数（补码）。例如向低地址跳转时，`objdump` 会显示类似 `R_X86_64_PC32 foo-0x4`，最终写入的可能是一个负数（如 `0xFFFFFF7B`）。

</details>

## 静态库链接算法与顺序陷阱

静态库（如 `libvec.a`）本质上是多个 `.o` 文件用 `ar rcs libvec.a addvec.o multvec.o` 打包成的归档文件。链接器**不会**把整个 `.a` 全塞进可执行文件，而是维护三个集合，**从左到右仅扫描命令行参数一遍**：

- **`E`**：最终合并到可执行文件中的目标文件集合。
- **`U`**：当前尚未找到定义的引用符号集合。
- **`D`**：前面已扫描的目标文件中定义过的符号集合。

每遇到一个普通 `.o` 文件，直接加入 `E` 并更新 `U` 和 `D`；每遇到一个 `.a` 静态库，链接器反复遍历库内成员，**仅当某个成员定义了 `U` 中的符号时**，才把该成员拉入 `E` 并更新 `U`、`D`；没被用到的成员会被直接跳过。扫描完命令行所有参数后，若 `U` 仍非空，立刻报错 `undefined reference`！

这就是著名的**静态库顺序陷阱**：

```bash
# 打包静态库
ar rcs libvec.a addvec.o multvec.o

# 正确：调用者在左，被依赖的库在右
gcc main.o libvec.a -o prog
gcc main.o -L. -lvec -o prog

# 错误：先扫库时 U 为空，库成员一个都不会被拉入
gcc libvec.a main.o -o prog        # undefined reference to 'addvec'

# 循环依赖：重复列出或使用分组强制反复扫描
gcc main.o liba.a libb.a liba.a -o prog
gcc main.o -Wl,--start-group liba.a libb.a -Wl,--end-group -o prog
```

准则永远是：**把调用者放在左边，被依赖的库放在右边**。若两个静态库存在循环依赖（`liba.a` 调 `libb.a`，`libb.a` 又调 `liba.a`），可重复列出，或用 `-Wl,--start-group ... -Wl,--end-group` 让链接器在组内反复扫描直到不动点。另有一个容易忽略的细节：如果库只是因为 `--as-needed` 被丢弃，或静态库内部还需要 `-lm`/`-lpthread` 等系统库，也要把对应库放在依赖它的库/对象之后。

## PIC 位置无关代码与 GOT/PLT 延迟绑定

静态链接会造成两大浪费：磁盘和物理内存里每个进程都冗余拷贝了一份 `libc`，修复一个 OpenSSL 安全漏洞要重新编译全系统软件。**共享库（Shared Library, `.so`）** 让多个进程共享同一份只读 `.text` 物理内存页，代价是库在每个进程虚拟地址空间里的加载基址都是**运行时随机确定**的。

如何让同一份机器码加载到任意地址都能正常运行？答案是 **位置无关代码（Position-Independent Code, PIC）**。它的核心不变量是：

> **无论一个模块被加载到虚拟内存的哪个地址，它内部的数据段与代码段之间的相对距离始终是编译/链接期已知的常数！**

因此，访问模块内部全局变量直接用 RIP 相对寻址 `var(%rip)` 即可；而对于**外部共享库全局变量或函数**（例如 `libc` 里的 `printf`），模块在自己的可写数据段里开辟一张 **GOT（Global Offset Table，全局偏移表）**，每项 8 字节存放目标真实地址。代码只需相对 `%rip` 读 `GOT[i]`——指令本身一字节都不用修改，彻底保住了 `.text` 段的只读与多进程共享！

严格说，默认可见性的全局变量在共享库中仍可能被主程序同名符号抢占，编译器可能也让它走 GOT；`static` 变量或加了 `-fvisibility=hidden` 的内部符号，才能稳定用 RIP 相对寻址。这也是大型项目默认收紧符号可见性的原因之一。

<details>
<summary>数学推导（可选看）：PIC 的不变量与 GOT/PLT 间接寻址</summary>

设模块被加载到任意基址 $B$，模块内代码节起始为 $B + o_{\text{text}}$，数据节起始为 $B + o_{\text{data}}$，符号相对模块的偏移为 $o_x$。模块内部 RIP 相对寻址时，指令所在地址与目标地址都含 $B$：

$$
(B + o_x) - (B + o_{\text{instr}}) = o_x - o_{\text{instr}}
$$

$B$ 被消掉，链接期就能确定这个差值，机器码无需修改。这就是 PIC 的不变量：**模块内部代码与数据的相对距离与加载基址无关**。

但外部共享库函数（如 `printf`）的地址在加载前未知，且可能被 `LD_PRELOAD` 或符号抢占替换。于是可写数据段里放一张 GOT，第 n 项 8 字节存真实地址；代码用 RIP 相对寻址读 `GOT[n]`（`jmp *GOT[n](%rip)`），指令本身仍不需要改。首次调用时 `GOT[n]` 先指向 `PLT[n]` 的 `push` 指令，绕到 `PLT[0]` 和动态链接器 `_dl_runtime_resolve`，解析完成后把真实地址写回 `GOT[n]`；下一次直接跳过去。Full RELRO 则在启动时一次性解析并 `mprotect` 把 GOT 设为只读。

另一个推论：如果共享库定义了一个全局函数 `foo`，默认情况下它可能被主程序里的同名符号“抢占”（interposition）；想让库内调用绑定到自身，需要 `-Bsymbolic` 或 `-fvisibility=hidden` 配合版本脚本，这也是很多符号冲突问题的来源。

</details>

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
> 在安全加固选项 **Full RELRO**（`-Wl,-z,relro,-z,now`）下，动态链接器会在进程启动时一次性完成所有 GOT 解析，然后调用 `mprotect` 将 GOT 页改为**只读**。它牺牲了少量启动延迟，换取了彻底杜绝“GOT 覆写劫持控制流”攻击的能力。相应地，`-fno-plt` 让调用点直接 `call *GOT[n](%rip)`、省去 PLT 跳板，但需要与 RELRO/延迟绑定策略一起评估。

## 实操演练：双文件工程与 binutils 工具链解剖

创建两个最简 C 文件体验重定位与符号解析：

```c
/* sum.c：数组求和（链接与重定位演示用） */
int sum(int *a, int n) {
    int s = 0;
    for (int i = 0; i < n; ++i) {
        s += a[i];
    }
    return s;
}
```

```c
/* main.c：调用 sum，观察跨文件引用与 printf 动态链接 */
#include <stdio.h>

extern int sum(int *a, int n);
int array[2] = {10, 20};   /* 已初始化全局数组，进入 .data */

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

# 5. 想保留每一步中间产物，可用 -save-temps
gcc -O1 -save-temps main.c sum.c -o prog_temps
ls -l main.i main.s main.o sum.i sum.s sum.o prog_temps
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
> 不同 GCC/binutils 版本下，`sum` 和 `printf` 的调用点可能显示 `R_X86_64_PLT32` 而非 `R_X86_64_PC32`（现代 GCC 默认对函数调用使用 `PLT32`）。对本地函数链接器仍按 `PC32` 方式解析；对共享库函数则导向 `PLT[n]`。以 `objdump -d -r` 的实际输出为准。

## 面试高频与速查

**Q：编译四阶段分别做什么？`-E`、`-S`、`-c` 各停在哪一步？**
A：预处理（`cpp`，`-E`）处理 `#include`/宏/条件编译，产出 `.i`；编译（`cc1`，`-S`）做语法语义分析、优化、生成汇编 `.s`；汇编（`as`，`-c`）生成可重定位目标文件 `.o`；链接（`ld`）合并节、解析符号、重定位，产出可执行文件或 `.so`。`-save-temps` 可以保留全部中间产物。

**Q：静态链接和动态链接怎么选？**
A：静态链接把所有库代码复制进可执行文件，部署简单、启动无加载依赖、运行时没有 PLT/符号解析开销，但体积大、库升级要重链，且 glibc 全静态在 NSS/dlopen 等场景有已知限制；动态链接共享内存页、库可独立升级，但依赖运行时库、有加载与绑定开销，需要管理 `rpath`/`SONAME`/版本。容器里的单文件 CLI 常用静态或 musl，插件系统、大型服务端常用动态库。

**Q：ELF 的节（Section）和段（Segment）有什么区别？**
A：节是链接/调试视角的细粒度划分（`.text`、`.rodata`、`.data`、`.bss`、`.symtab` 等），由节头表描述；段是加载视角，由程序头表描述，内核按 `PT_LOAD` 用 `mmap` 把权限相同的节合并映射，且以 4 KB 页为权限粒度。`readelf -S` 看节，`readelf -l` 看段。

**Q：`.bss` 为什么不占磁盘空间？**
A：`.bss` 存放未初始化或零初始化的全局/静态变量，文件里只需要记录大小（`NOBITS` 节），加载时由内核映射零页并分配内存；`.data` 存放非零初始化数据，必须真实写进文件。可以用 `ls -l`、`size`、`readelf -S` 对照验证。

**Q：强符号、弱符号的三条规则是什么？`-fno-common` 改变了什么？**
A：多个强符号报错；强+弱选强；多个弱任意选（常见选大的）。GCC 10 起默认 `-fno-common`，未初始化全局变量变成强符号，跨文件重定义会直接报 `multiple definition`，从而拦截旧版的静默覆盖。工程上内部符号加 `static`，跨文件用 `extern` 声明、单点定义。

**Q：为什么静态库要放在调用者后面？循环依赖怎么处理？**
A：链接器从左到右单遍扫描，维护 `E`（已合并）、`U`（未定义）、`D`（已定义）；扫描 `.a` 时只拉入能定义当前 `U` 中符号的成员。把库放在 `.o` 左边时 `U` 尚为空，库成员不会被拉入，最终 `U` 非空报错。循环依赖可重复列库或使用 `-Wl,--start-group ... --end-group`。

**Q：`undefined reference` 常见原因有哪些？**
A：库顺序不对；忘了链接对应库（如 `-lm`、`-lpthread`/`-pthread`）；C++ 符号被 name mangling 而 C 侧没加 `extern "C"`；源文件没加入构建；符号被 `static`/`hidden` 隐藏；目标文件与库的 ABI/架构不匹配。用 `nm -u` 看缺什么、`nm -C` 看库提供了什么、`gcc -Wl,--trace` 看链接器实际扫了哪些库。

**Q：什么是重定位？`R_X86_64_PC32` 的 `addend` 为什么是 -4？**
A：链接器为节和符号分配运行时地址后，把指令里的占位字节改成实际地址或相对偏移。`call rel32` 执行时 `%rip` 已指向下一条指令（`refaddr + 4`），所以填入值必须满足 `target = refaddr + 4 + patch`，即 `patch = target - 4 - refaddr`；`-4` 就是返回地址那 4 字节偏移的体现。本地的函数调用也可能显示为 `R_X86_64_PLT32`，解析方式相同。

**Q：PIC 是什么？为什么共享库必须 `-fPIC`？GOT/PLT 分别解决什么问题？**
A：PIC 保证模块内部代码/数据相对距离与加载基址无关，机器码无需因基址变化而修改。共享库加载地址随机且多进程共享只读 `.text`，若使用绝对地址会产生文本重定位，所以必须 `-fPIC`。GOT 提供外部符号真实地址的间接层（数据段可写，代码只读）；PLT 是延迟绑定跳板，首次调用触发 `_dl_runtime_resolve` 回写 GOT，之后直接跳转。`-z now`/Full RELRO 则在启动时解析并把 GOT 设为只读。

**Q：运行时报 `cannot open shared object file` 怎么排查？`ldd` 一定安全吗？**
A：先用 `ldd prog` 看缺哪个库、解析到哪；用 `readelf -d prog | grep -E 'NEEDED|RPATH|RUNPATH'` 看依赖与搜索路径；用 `LD_DEBUG=libs ./prog` 看动态链接器搜索过程。修复：把库放到标准路径并 `ldconfig`，编译时加 `-Wl,-rpath,'$ORIGIN/lib'`（或 `RUNPATH`），必要时用 `patchelf --set-rpath`；`LD_LIBRARY_PATH` 只建议临时调试，生产环境慎用。注意 `ldd` 在不少实现上会以运行加载器的方式工作，对不可信二进制存在风险；分析来源不明的文件时，优先用 `readelf -d`、`objdump -p` 查看 `NEEDED`/`RPATH`/`RUNPATH`，或在隔离环境/沙箱中做动态分析。

**一句话记住**：

- 编译四步：预处理 `.i` → 编译 `.s` → 汇编 `.o` → 链接；`-save-temps` 看全过程。
- 节看链接与调试（`readelf -S`），段看加载与权限（`readelf -l`）；`.bss` 是 `NOBITS`，不占文件。
- 强符号不能撞；同名未初始化全局是历史坑，GCC 10 起 `-fno-common` 默认拦截。
- 静态库顺序：调用者在左、库在右；循环依赖用 `--start-group`；`nm`/`objdump -dr` 是证据。
- PIC + GOT/PLT 让共享库“只读可共享、按需解析”，PIE/RELRO/`-z now` 是安全基线；运行时缺库用 `ldd`/`readelf -d`/`LD_DEBUG` 查，不可信文件别直接 `ldd`。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `undefined reference to 'func'`，但确定 `.a` 里有该符号 | 静态库放在了依赖它的 `.o` **左边**，单遍扫描时 `U` 集为空被跳过 | 把 `-lfoo` 移到依赖者右边；循环依赖用 `-Wl,--start-group ... --end-group`；用 `-Wl,--trace` 确认扫描顺序 |
| `error while loading shared libraries: libfoo.so: cannot open` | 动态库不在 `/lib`、`/usr/lib` 或 `ldconfig` 缓存路径中 | 编译时加 `-Wl,-rpath,'$ORIGIN/lib'` 或运行前设 `LD_LIBRARY_PATH`（慎用生产环境）；用 `ldd`/`LD_DEBUG=libs` 定位 |
| C++ 调用 C 函数报 `undefined reference`（符号名带 `_Z3foo`） | C++ 对函数名做了**名字修饰（Name Mangling）**以支持重载 | 在 C 头文件里用 `#ifdef __cplusplus extern "C" { #endif` 包裹声明；用 `nm -C` 反修饰确认 |
| 两个文件都写了 `int global;` 导致 GCC 10+ 报 `multiple definition` | GCC 10 起默认 **`-fno-common`**，未初始化全局变量也算强符号 | 仅在一个 `.c` 定义，其余文件改为 `extern int global;` 或加 `static` 私有化 |
| 编译共享库报 `relocation R_X86_64_PC32 ... can not be used when making a shared object` | 链接进 `.so` 的 `.o` 文件编译时漏加了 **`-fPIC`** | 为所有要打入 `.so` 的源文件加上 `-fPIC` 重新编译；检查汇编里是否有绝对地址重定位 |
| `undefined reference to 'pthread_create'` | 链接命令缺少线程库/线程编译选项（老工具链），或库顺序不对 | 编译和链接都加 `-pthread`（旧系统可能还需 `-lpthread` 且放在对象之后）；现代 glibc 2.34+ 已将 libpthread 合入 libc，但 `-pthread` 仍是推荐写法 |
| 程序在开发机正常，容器里启动报缺 `.so` | 容器基础镜像缺少运行时库，或 `rpath` 指向了构建机路径 | 用 `ldd` 检查依赖并安装对应运行时包；用 `$ORIGIN` 相对路径或把库随镜像打包；不要把构建机绝对路径写进 `RPATH` |
| 静态库改了源码但行为没变 | `ar` 归档中的旧 `.o` 未更新，或 Makefile 没有重建依赖 | 重新编译并 `ar rcs` 更新；让构建系统显式依赖 `.o` 与头文件；用 `nm`/时间戳核对 |
| 链接器报某个库“未被使用”并把它丢掉，导致间接依赖缺失 | 链接器默认 `--as-needed` 会丢弃没有直接符号引用的库 | 调整顺序；必要时 `-Wl,--no-as-needed`；把真正直接依赖的库显式列出 |
| 升级 libc 后旧二进制起不来 | 系统 ABI/符号版本不兼容（如 GLIBC_2.38 符号在旧系统不存在） | 在目标最低版本系统上构建；使用容器或 musl 静态；检查 `objdump -T` 的符号版本需求 |
| `strip` 后崩溃日志全是指针地址，没法查 | strip 删除 `.symtab`/调试信息，且没保留符号文件 | 发布时用 `objcopy --only-keep-debug` 拆分调试符号并归档；用 `addr2line`/`gdb` 配合符号文件还原；保留构建 ID（`--build-id`） |

### 排错命令与定位步骤

链接与加载问题，按“先看符号、再看重定位与顺序、最后看运行库”的顺序定位：

```bash
# 1) 符号层：谁引用了什么、库里有什么
nm -u main.o                      # 未定义符号
nm -C sum.o                       # 目标文件/静态库里定义/未定义符号（-C 反修饰 C++）
nm -n prog | head                 # 按地址排序看最终布局

# 2) 重定位层：.o 里哪些位置待填、可执行里填成了什么
objdump -dr main.o                # 反汇编 + 重定位项
readelf -r main.o                 # 只看重定位表
objdump -d prog | sed -n '/<main>:/,/^$/p'

# 3) 链接顺序层：链接器到底扫了哪些库、按什么顺序
#    libsum.a 由本章实战小任务生成；只做实操时可把静态库换成 sum.o
gcc -no-pie main.o libsum.a -o prog -Wl,--trace
# 或看详细搜索路径：gcc -no-pie main.o libsum.a -o prog -Wl,--verbose
```

```bash
# 4) 运行库层：依赖、搜索路径、实际加载与符号绑定
readelf -d prog | grep -E 'NEEDED|RPATH|RUNPATH|SONAME'
ldd prog
LD_DEBUG=libs ./prog 2>&1 | head -n 40
LD_DEBUG=bindings ./prog 2>&1 | grep -m1 printf
# 没有 strace 时可用 LD_DEBUG；有 strace 时可看 openat 尝试了哪些路径
strace -f -e trace=openat,access ./prog 2>&1 | grep -E 'lib|\.so' | head

# 5) PLT/GOT 与安全属性
objdump -d -j .plt prog | head -n 40
objdump -R prog | head            # 动态重定位 / GOT 项
readelf -r prog | grep -E 'JUMP_SLOT|GLOB_DAT'
readelf -lW prog | grep GNU_STACK
readelf -d prog | grep -E 'BIND_NOW|FLAGS'
```

定位时记住四个信号：`nm -u` 缺的符号和 `nm` 库里提供的符号对不上 → 顺序/库/名字修饰；`.o` 有重定位但可执行里调用目标不对 → 解引用/链接脚本/`-fPIC`；`ldd` 显示 `not found` → 运行库路径；`LD_DEBUG=bindings` 显示解析到意外库 → 符号抢占或 `LD_LIBRARY_PATH`/`RPATH` 干扰。`LD_DEBUG` 输出很多，先 `grep` 目标符号或 `head`；在容器里注意动态链接器与库版本是否匹配。

### 工程实践建议

- **构建系统里固化顺序**：用 CMake 的 `target_link_libraries` 按依赖关系声明，避免手工拼 `-l`；确实需要循环依赖时用 `--start-group` 并写注释说明；用 `-Wl,--trace` 检查实际顺序。
- **符号可见性**：默认 `-fvisibility=hidden`，只显式导出 API（`__attribute__((visibility("default")))`/版本脚本）；内部符号加 `static`，减少符号冲突与截获面。
- **动态库规范**：共享库统一 `-fPIC -shared`，设置 `-Wl,-soname`，版本化文件名；优先用 `$ORIGIN` 相对 rpath，避免写死构建机路径；生产环境不依赖 `LD_LIBRARY_PATH`。
- **安全基线**：`-fPIE -pie`、`-Wl,-z,relro,-z,now`、`-D_FORTIFY_SOURCE=2`、`-Wl,-z,noexecstack`；核查 GOT/PLT 保护与导入符号，避免不必要的全局符号。
- **C/C++ 互操作**：C 头文件加 `extern "C"` 保护；不要跨 ABI 暴露 STL/异常/内联实现；固定编译器与标准库版本，注意 libstdc++/libc++ 差异。
- **发布与调试**：保留带 `-g` 的符号文件（或拆分 debuginfo）和 build-id，支持 `addr2line`/`gdb` 还原线上堆栈；`strip` 只针对发布副本。
- **可复现构建**：固定工具链与库版本，记录 `gcc -v`、链接命令与 `-Wl,-Map=prog.map`；跨发行版发布优先在最低目标版本系统上构建，或用容器/静态 musl。
- **排查安全**：对来源不明的二进制不要直接 `ldd`/运行；用 `readelf -d`/`objdump -p` 静态查看依赖，在隔离环境中实验。

## 实战小任务

**目标（约 25 分钟）**：把上一节的 `sum.c` 与 `main.c` 做成静态库，亲手制造并修复“静态库顺序陷阱”；再用 `readelf`/`size` 验证 `.bss` 不占磁盘，用 `objdump -dr` 对照 `.o` 与可执行文件里的重定位结果。

**步骤 1：准备文件**。沿用上一节的 `sum.c`、`main.c`，再新建 `big_bss.c`：

```c
/* big_bss.c：4 MiB 未初始化数组，用来观察 .bss 不占文件空间 */
int big_bss[1 << 20];

int touch_big(int i) {
    big_bss[i] = i;
    return big_bss[i];
}
```

**步骤 2：编译、归档、看符号**：

```bash
gcc -O1 -c sum.c main.c big_bss.c
ar rcs libsum.a sum.o
nm libsum.a
nm -u main.o
```

预期输出（`nm libsum.a` 显示成员 `sum.o` 中 `sum` 为 `T`；`nm -u main.o` 列出外部引用）：

```text
libsum.a:
sum.o:
0000000000000000 T sum

                 U printf
                 U sum
```

**步骤 3：制造顺序陷阱并修复**：

```bash
# 正确顺序：main.o 在前，静态库在后
gcc -no-pie main.o libsum.a -o prog_ok
./prog_ok

# 错误顺序：静态库在 main.o 前面，扫描库时 U 为空
gcc -no-pie libsum.a main.o -o prog_bad

# 另一种修复：用分组让链接器反复扫描（main.o 仍要在组前或组内）
gcc -no-pie main.o -Wl,--start-group libsum.a -Wl,--end-group -o prog_ok2
```

预期结果：`prog_ok` 输出 `sum = 30`；`prog_bad` 链接失败，典型报错：

```text
/usr/bin/ld: main.o: in function `main':
main.c:(.text+0x...): undefined reference to `sum'
collect2: error: ld returned 1 exit status
```

**步骤 4：观察 `.bss` 不占文件空间**：

```bash
gcc -no-pie main.o sum.o big_bss.o -o prog_bss
ls -l prog_bss libsum.a
size prog_bss
readelf -S prog_bss | grep -E 'Name|\.text|\.data|\.bss'
```

预期规律：`size` 的 `bss` 列约为 4 MiB（`big_bss` 占 4,194,304 字节）；`ls -l` 显示 `prog_bss` 只有约 16～20 KB；`readelf -S` 中 `.bss` 的 `Type` 为 `NOBITS`。说明 `.bss` 只在内存中分配零页，不在文件里存 4 MiB 的零。

**步骤 5：对照重定位**：

```bash
objdump -dr main.o | sed -n '/<main>:/,/^$/p'
objdump -d prog_ok | sed -n '/<main>:/,/^$/p'
```

预期：`main.o` 中能看到 `R_X86_64_32 array` 与 `R_X86_64_PLT32 sum-0x4`（或 `PC32`）；`prog_ok` 中这些占位已经变成真实地址/相对偏移，`call` 的目标显示为 `<sum>`。`readelf -d prog_ok | grep NEEDED` 应显示 `libc.so.6`。

**验收标准**：

- 能复现 `undefined reference to 'sum'`，并用 `E/U/D` 解释为什么错误顺序会失败。
- 能用两种方式修好：调整顺序、使用 `--start-group`（且 `main.o` 在组前）。
- 能用 `size`/`readelf -S`/`ls -l` 证明 `.bss` 的 4 MiB 不在文件里，并解释 `NOBITS`。
- 能在 `main.o` 与 `prog_ok` 的反汇编里指出重定位从“占位”到“已解析”的变化。
- 能说出 `R_X86_64_PLT32` 与 `PC32` 在本地函数/共享库函数上的区别。

**可选扩展**：把 `sum.c` 编译成共享库并让 `main` 动态链接：

```bash
gcc -O1 -fPIC -c sum.c -o sum_pic.o
gcc -shared -Wl,-soname,libsum.so -o libsum.so sum_pic.o
gcc -no-pie main.o -L. -lsum -Wl,-rpath,'$ORIGIN' -o prog_shared
./prog_shared
LD_DEBUG=libs ./prog_shared 2>&1 | grep -m2 libsum
readelf -d prog_shared | grep -E 'NEEDED|RPATH|RUNPATH'
```

观察 `libsum.so` 被加载、`printf` 仍来自 `libc`，并尝试用 `LD_DEBUG=bindings` 看延迟绑定；再把 `-Wl,-z,now` 加上，对比 GOT 页权限与启动行为。

## 本章小结

- **编译到链接的四步**：预处理 `.i`、编译 `.s`、汇编 `.o`、链接；`.o` 里跨文件地址都是占位，靠链接器解析与重定位。
- **ELF 两张表**：节（Section）服务链接/调试，段（Segment）服务内核加载；`PT_LOAD` 按 4 KB 页合并权限，`.bss` 是 `NOBITS`，不占文件空间。
- **符号解析**：强符号不能重复，强+弱选强，多弱任选；GCC 10+ 默认 `-fno-common` 拦截历史覆盖坑；跨文件共享用 `extern`，内部用 `static`。
- **重定位与静态库**：PC32 填“目标 − 下一条指令地址”（addend -4），R_X86_64_32 填绝对地址；静态库从左到右单遍扫描，调用者在左、库在右，循环依赖用 `--start-group`；`nm`/`objdump -dr`/`-Wl,--trace` 是证据。
- **PIC 与 GOT/PLT**：模块内 RIP 相对地址与加载基址无关；外部符号经 GOT 间接、PLT 延迟绑定；`-fPIC` 是共享库前提，Full RELRO/`-z now` 提升安全。
- **查哪里**：先看“常见坑”表和“排错命令”，按“符号 → 重定位/顺序 → 依赖/搜索路径 → 安全属性”的顺序排查；运行时用 `ldd`、`readelf -d`、`LD_DEBUG`，不可信文件别直接 `ldd`。

至此程序已经被正确加载并开始执行。但两份语义完全相同的 C 代码，为何有的每秒跑 10 亿次循环，有的却慢上 10 倍？下一章我们将深入 **CPU 超标量流水线、CPI/CPE 指标、编译器优化障碍、循环展开打破关键路径与分支预测惩罚定量分析**。

## 动手练习与思考题

**练习 1**：已知某非 PIE 可执行文件链接后，`.text` 段起始地址为 `0x401200`，`.data` 段起始地址为 `0x404040`，函数 `foo` 的最终地址为 `0x4011a0`，全局变量 `g` 的最终地址为 `0x404050`。在 `main.o` 中有两条重定位记录（均位于 `.text` 节）：
1. `offset = 0x21`，类型 `R_X86_64_PC32`，符号 `foo`，`addend = -4`（`call foo`）。
2. `offset = 0x12`，类型 `R_X86_64_PC32`，符号 `g`，`addend = -4`（`mov g(%rip), %eax`）。

请计算两条指令处需写入的 32 位有符号补码值（十进制与十六进制）及小端序 4 字节序列，并反向验算目标地址。

<details>
<summary>参考答案与解题思路</summary>

1. **`call foo`（向低地址跳转）**：
   - refaddr = `0x401200 + 0x21 = 0x401221`
   - patch = `0x4011a0 + (-4) - 0x401221 = -133 = 0xFFFFFF7B`
   - 小端序 4 字节：**`7b ff ff ff`**
   - 验算：下一条指令 `%rip = 0x401221 + 4 = 0x401225`，`0x401225 + (-133) = 0x4011a0`（精确命中 `foo`！）。
2. **`mov g(%rip), %eax`（向高地址访问数据段）**：
   - refaddr = `0x401200 + 0x12 = 0x401212`
   - patch = `0x404050 + (-4) - 0x401212 = 0x2E3A = 11834`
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

思考：为什么不能只写 `gcc main.o libx.a liby.a` 指望链接器“回头再扫”？因为单遍扫描是链接器控制内存与速度的设计；`--start-group` 正是显式要求“组内反复扫描到不动点”。另外 `--whole-archive` 会强制拉入归档全部成员，通常只用于注册表/插件等特殊场景，不适合作为顺序问题的默认修复。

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

补充：即使某个编译器“恰好”选了符合你预期的那个，也不能依赖这种未指定行为；跨模块共享变量应单点定义、其余 `extern` 声明，并给内部变量加 `static`。

</details>

**练习 4**：为什么在开启 **Full RELRO**（`-Wl,-z,relro,-z,now`）的情况下，ELF 文件里依然可能存在 PLT/GOT 表项，只是运行时不再进行延迟绑定？

<details>
<summary>参考答案与解题思路</summary>

因为共享库被加载到随机虚拟地址时，主程序和 `.so` 的 `.text` 段必须保持 **PIC（位置无关且只读共享）**，编译器生成机器码时不能把动态符号地址硬编码进指令里。因此 `.text` 依然通过 `call sym@plt` → `jmp *GOT[n](%rip)` 间接跳转（或通过 `-fno-plt` 直接 `call *GOT[n](%rip)` 省去跳板！）。Full RELRO 改变的只是**填充 `GOT[n]` 的时机和页权限**：它让动态链接器在进入 `main` 之前一次性把所有 `GOT[n]` 填成真实地址，然后 `mprotect` 设为只读（`R--`），从而彻底消除延迟绑定窗口期的 GOT 篡改风险。

进一步的工程判断：Full RELRO 并不意味着 PLT 可以删除（除非用 `-fno-plt` 等调用方式改变）；它的代价是启动时解析全部符号，启动会稍慢，换来的是 GOT 不可写。对启动时间敏感的服务可以评估 partial RELRO 与 `-z lazy` 的取舍，但涉及高安全场景应优先 Full RELRO。

</details>
