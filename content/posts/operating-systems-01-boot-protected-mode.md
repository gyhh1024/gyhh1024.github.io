---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 1
series_title: 操作系统
tags: [操作系统, 保护模式, GDT]
title: 操作系统 01 · 开机启动、Multiboot 契约与保护模式 GDT
summary: 从按下电源到第一个 C 函数跑起来：手写最小内核、读懂 GDT 与保护模式；遇到镜像识别失败、黑屏或三重故障时，能用静态检查、QEMU 日志与 GDB 一步步定位。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 画出 x86 从通电复位到执行 `kernel_main()` 的完整交接链，说清每个阶段处于什么模式、关键地址在哪、谁负责做什么。
- 拿到一个内核镜像后，能用 `readelf`、`objdump`、`hexdump` 在启动前检查入口地址、段布局和 Multiboot 头，而不是一上来就盲跑 QEMU。
- 能独立写出或修改 6 项 FLAT 平坦模型的 GDT 与段选择子，并说清 `lgdt` 之后为什么必须远跳转 `ljmp`。
- 遇到 `multiboot header not found`、黑屏、三重故障重启时，能按步骤用 QEMU 日志、GDB 和静态检查定位到具体是哪一行。
- 面试被问到「操作系统怎么启动」「实模式和保护模式有什么区别」「内核为什么加载到 1 MB」时，能答出原理、地址和工程取舍。

**前置知识**：了解 C 语言指针、结构体与位运算（`&`, `|`, `<<`, `>>`），能读懂基础的 AT&T 风格 x86 汇编指令（`movl`, `call`, `ret`, `hlt`），熟悉十六进制与二进制换算。本章代码基于 32 位 x86 教学内核（参考 `gcc -m32` + GNU `ld` + GRUB/QEMU Multiboot），并对照真实 Linux 与 xv6 的工程取舍。你不需要提前会写汇编或看过内核源码，遇到不懂的指令查手册即可。

## 程序员视角：这章用在哪

这章看起来离业务很远，其实它在回答一个所有程序员迟早会撞上的问题：**我写的程序，究竟是怎么被 CPU 跑起来的？** 做嵌入式、车载 ECU、RTOS、固件（BIOS/UEFI/coreboot）、Bootloader、板级支持包（BSP）的人，每天打交道的正是「CPU 上电从哪取指」「谁把内核搬到内存」「谁准备好段和栈」。做内核模块、驱动、虚拟化（KVM/QEMU）、安全研究（固件分析、bootkit 检测）或只是想读懂 xv6/Linux 启动代码，本章的地址、模式与描述符概念都是地基。

实际工作里，你几乎不会从零手写 GDT，更常见的是排查「板子不启动」「QEMU 里黑屏重启」「镜像没被 GRUB 认出来」「换了个链接脚本就 triple fault」。这时候真正救命的是 `readelf -h/-l`、`objdump -h/-d`、`hexdump`、`qemu -d int,cpu_reset`、`gdb` 这一套静态加动态的诊断手段。本章会把这套方法完整交给你，并对照真实工程：xv6 的启动代码、Linux 的 `arch/x86/boot`、Rust 的 `blog_os`、GRUB 的 Multiboot 规范，都是同一套逻辑的不同实现。

面试关联也很集中：启动流程、实模式与保护模式、GDT 与段选择子、`ljmp` 的作用、Multiboot 头为什么在前 8 KB、`.bss` 为什么不占文件。这些是考察「你是否真的理解体系结构」的经典题，答案就藏在下面的地址和位域里。可以先把 A20 电路细节、BIOS 中断调用、VGA 滚屏、UEFI 协议栈这些内容放到第二遍再读：它们不影响你跑通第一个内核，遇到具体板子或需求时再查即可。

- **真实场景**：固件/引导加载器开发、RTOS/Zephyr 移植、内核与驱动、虚拟化与仿真、固件安全分析。
- **常用栈**：GCC 交叉/32 位工具链、GNU `ld`、GRUB、QEMU、GDB、`readelf`/`objdump`/`nm`、`hexdump`。
- **开源对照**：xv6 `bootasm.S`/`bootmain.c`、Linux `arch/x86/boot/header.S`、Rust `blog_os`、GRUB Multiboot 规范。
- **面试**：启动流程、实模式 vs 保护模式、GDT/选择子、`ljmp`、1 MB 加载地址、三重故障定位。
- **可以先跳过**：A20 门电路、BIOS 中断、VGA 滚屏与键盘驱动、UEFI 协议细节；等真要用时再回来看。

## 从上电复位到 C 语言世界

### 复位向量与实模式寻址困境

当你按下电源键、主板电源稳压信号（Power Good）就绪的瞬间，CPU 硬件逻辑会把所有寄存器重置为确定的初始值，以兼容 1978 年发布的 Intel 8086。此时 CPU 处于 **16 位实模式（Real Mode）**：

- 代码段寄存器 `CS = 0xF000`，指令指针 `IP = 0xFFF0`，隐藏的段描述符基址被硬连线设为 `0xFFFF0000`。因此第一条指令的实际物理地址是 `0xFFFFFFF0`（位于 4 GB 地址空间顶部以下 16 字节，即 **Reset Vector 复位向量**），主板芯片组将这片地址路由到 ROM/Flash 固件芯片（BIOS 或 UEFI）。
- 实模式下的普通内存访问采用「段基址左移 4 位加偏移量」的拼接规则，也就是：物理地址 = 段基址 × 16 + 偏移量。两个分量都在 `0x0000`–`0xFFFF` 之间，因此最大可寻址到 `0x10FFEF`，约 1 MB + 64 KB − 16 B。

注意到它实际上超出了 20 根地址线能表达的 1 MB 上界。早期 8086 只有 20 根地址线，物理上会丢弃第 21 位（A20）发生**回卷（Wrap-around）**，`0x100000` 悄悄变成 `0x000000`。到了 80286/80386 拥有 24/32 根地址线后，为了兼容依赖回卷的老程序，主板专门增加了一个由键盘控制器等逻辑控制的 **A20 Gate** 开关——进入保护模式访问 1 MB 以上内存之前，引导器必须先打开 A20 线，否则所有奇数兆字节（1–2 MB、3–4 MB……）的地址都会出错。

<details>
<summary>数学推导（可选看）：实模式寻址上界与 A20 回卷的算法</summary>

**1. 寻址上限的推导**

实模式普通访存的物理地址为：

$$
\text{PA} = (\text{Segment} \ll 4) + \text{Offset} = 16 \times \text{Segment} + \text{Offset}
$$

其中 $\text{Segment}, \text{Offset} \in [0, \text{0xFFFF}]$。两项同时取最大值时：

$$
\text{PA}_{\max} = 16 \times \text{0xFFFF} + \text{0xFFFF} = \text{0xFFFF0} + \text{0xFFFF} = \text{0x10FFEF} \approx 1\text{ MB} + 64\text{ KB} - 16\text{ B}
$$

**2. A20 关闭时的回卷行为**

`0x10FFEF` 的第 20 位（从 0 开始计数，对应 `0x100000`）为 `1`。8086 只有 A0–A19 二十根地址线，硬件把 bit 20 丢弃：

$$
\text{PA}_{\text{wrapped}} = \text{PA} \ \& \ \text{0x0FFFFF}
$$

于是 `0x10FFEF` 会变成 `0x00FFEF`，落在 1 MB 以内的低端内存；访问 `0x102200` 会变成 `0x002200`，直接踩到实模式中断向量表附近。

**3. 为什么保护模式前必须开 A20**

8086 时代依赖回卷的程序通常假定「地址超过 1 MB 会绕回低端」。80286 扩展了地址线后若默认不回卷，这些老程序会读到 1 MB 以上的内存而不是预期的低端区域。A20 Gate 就是为此保留的兼容开关：默认关闭以模拟回卷，引导器准备进入保护模式时再显式打开。现代 CPU 上 A20 通常已经常开，但 GRUB 与 Linux 早期启动代码里仍保留开启动作以兼容老机器。

</details>

### BIOS、UEFI 与引导加载器 GRUB

固件完成加电自检（POST）、内存控制器训练和基础外设枚举后，需要把接力棒交给磁盘上的操作系统引导加载器（Bootloader）：

- **传统 BIOS 路径**：按启动顺序读取磁盘第 0 扇区（512 字节的 **MBR**, Master Boot Record），检查末尾两字节是否为魔数 `0x55AA`，将其加载到物理地址 `0x7C00` 并跳转执行。在短短 446 字节的引导代码里处理分区表、FAT/ext 文件系统、A20 开启与实模式到保护模式切换，工程上极为繁琐。
- **现代 UEFI 路径**：固件原生认识 GPT 分区表与 FAT32 文件系统，直接读取 EFI 系统分区（ESP）中 `.efi` 可执行文件（如 `grubx64.efi`），省去 16 位实模式包袱，并直接把控制权移交给引导器。注意 UEFI 与 BIOS 不是「新旧替代」这么简单：大量老服务器和嵌入式板卡仍是 BIOS/CSM，而安全启动（Secure Boot）场景下 UEFI 又有额外签名校验。

在教学内核与大多数真实 Linux 发行版中，我们选择让 **GRUB**（支持 Multiboot 协议）完成磁盘读取、A20 开启以及实模式到 32 位保护模式的过渡，从而把内核工程的重心放在现代操作系统设计上。你不需要自己写 512 字节的引导扇区，但要理解 GRUB 替你做了哪些事、又交给你哪些状态。

```svg
<!-- caption: 图 1-1：x86 从上电复位、固件自检、GRUB Multiboot 加载到保护模式内核执行的交接链 -->
<svg viewBox="0 0 760 230" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrow1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="230" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="28" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">x86 开机启动全流程：CPU 模式、关键地址与控制权交接</text>

  <!-- Step 1 -->
  <rect x="20" y="54" width="124" height="86" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="82" y="78" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">1. 上电复位</text>
  <text x="82" y="98" text-anchor="middle" font-size="11" fill="var(--svg-muted)">16 位实模式</text>
  <text x="82" y="114" text-anchor="middle" font-size="11" fill="var(--svg-muted)">CS:IP=F000:FFF0</text>
  <text x="82" y="130" text-anchor="middle" font-size="11" fill="var(--svg-accent)">0xFFFFFFF0</text>

  <line x1="144" y1="97" x2="168" y2="97" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arrow1)"/>

  <!-- Step 2 -->
  <rect x="172" y="54" width="124" height="86" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="234" y="78" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">2. BIOS / UEFI</text>
  <text x="234" y="98" text-anchor="middle" font-size="11" fill="var(--svg-muted)">POST 自检 + 枚举</text>
  <text x="234" y="114" text-anchor="middle" font-size="11" fill="var(--svg-muted)">MBR→0x7C00</text>
  <text x="234" y="130" text-anchor="middle" font-size="11" fill="var(--svg-muted)">或 ESP .efi</text>

  <line x1="296" y1="97" x2="320" y2="97" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arrow1)"/>

  <!-- Step 3 -->
  <rect x="324" y="54" width="132" height="86" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="390" y="78" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">3. GRUB 引导器</text>
  <text x="390" y="98" text-anchor="middle" font-size="11" fill="var(--svg-muted)">校验 Multiboot 头</text>
  <text x="390" y="114" text-anchor="middle" font-size="11" fill="var(--svg-muted)">开 A20 + 进保护模式</text>
  <text x="390" y="130" text-anchor="middle" font-size="11" fill="var(--svg-accent)">ELF 段装入 1 MB</text>

  <line x1="456" y1="97" x2="480" y2="97" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arrow1)"/>

  <!-- Step 4 -->
  <rect x="484" y="54" width="124" height="86" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="546" y="78" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">4. entry.S (_start)</text>
  <text x="546" y="98" text-anchor="middle" font-size="11" fill="var(--svg-muted)">存 EAX/EBX 契约</text>
  <text x="546" y="114" text-anchor="middle" font-size="11" fill="var(--svg-muted)">设置内核栈 %esp</text>
  <text x="546" y="130" text-anchor="middle" font-size="11" fill="var(--svg-teal)">call kernel_main</text>

  <line x1="608" y1="97" x2="632" y2="97" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arrow1)"/>

  <!-- Step 5 -->
  <rect x="636" y="54" width="104" height="86" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="688" y="78" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">5. C 内核态</text>
  <text x="688" y="98" text-anchor="middle" font-size="11" fill="var(--svg-muted)">重建 GDT (Ring 0)</text>
  <text x="688" y="114" text-anchor="middle" font-size="11" fill="var(--svg-muted)">初始化 VGA/串口</text>
  <text x="688" y="130" text-anchor="middle" font-size="11" fill="var(--svg-green)">Hello OS!</text>

  <!-- Bottom timeline bar -->
  <rect x="20" y="166" width="276" height="36" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="158" y="189" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">实模式 / 固件期（无分页、无内存保护）</text>

  <rect x="306" y="166" width="434" height="36" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="523" y="189" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">32 位保护模式（CR0.PE = 1，4 GB 平坦寻址，Ring 0 内核接管）</text>
</svg>
```

> [!NOTE]
> **为什么教学内核不直接从 MBR 开始写？** 因为 MBR 只有 512 字节，现实中的 Bootloader 是分阶段的（如 GRUB 的 `boot.img` → `core.img` → 文件系统模块）。把「读盘、开 A20、切保护模式」外包给成熟引导器，你才能把精力集中在 GDT、分页、中断、进程这些真正构成操作系统的部分。真实内核（包括 Linux）同样依赖引导器或 EFI Stub 完成早期过渡。

## Multiboot 契约、ELF32 与 1 MB 链接布局

### Multiboot 1 头部：GRUB 怎么认出你的内核

GRUB 启动前并不知道磁盘上的文件是普通数据还是操作系统内核，它依靠扫描文件**前 8 KB**（8192 字节）内按 4 字节对齐的 **Multiboot 1 Header** 来识别内核。该头部最核心的是三个 32 位无符号整数：

- `MAGIC`：固定为 `0x1BADB002`，表明遵循 Multiboot 1 规范。
- `FLAGS`：请求标志位。常用 `0x00000003`（`bit0 = 1` 要求启动模块按 4 KB 页对齐；`bit1 = 1` 要求引导器在 `EBX` 指向的结构体中提供物理内存容量 `mem_lower` / `mem_upper`）。
- `CHECKSUM`：校验和，规约要求三者在 32 位无符号加法下回绕为 0。「回绕」就是只保留低 32 位，进位直接丢弃。

代入具体数字：当 `MAGIC = 0x1BADB002`、`FLAGS = 0x00000003` 时，`MAGIC + FLAGS = 0x1BADB005`，取 32 位补码的相反数得到 `CHECKSUM = 0xE4524FFB`。反向验证：三者相加结果是 `0x100000000`，截断低 32 位后恰好为 `0`。

<details>
<summary>数学推导（可选看）：Multiboot 校验和的模运算与补码手算</summary>

**1. 规范要求的同余式**

三者按 32 位无符号整数相加，结果对 $2^{32}$ 取模必须为 0：

$$
(\text{MAGIC} + \text{FLAGS} + \text{CHECKSUM}) \equiv 0 \pmod{2^{32}}
$$

因此校验和就是：

$$
\text{CHECKSUM} = -(\text{MAGIC} + \text{FLAGS}) \bmod 2^{32}
$$

在 32 位二补码（Two's Complement）下，求相反数等价于「逐位取反再加 1」。

**2. 手算 `FLAGS = 0x00000003`**

$$
\begin{aligned}
\text{MAGIC} + \text{FLAGS} &= \text{0x1BADB002} + \text{0x00000003} = \text{0x1BADB005} \\
\sim(\text{0x1BADB005}) &= \text{0xE4524FFA} \\
\text{CHECKSUM} &= \text{0xE4524FFA} + 1 = \text{0xE4524FFB}
\end{aligned}
$$

反向验证：`0x1BADB002 + 0x00000003 + 0xE4524FFB = 0x100000000`，截断为 32 位后等于 `0x00000000`。

**3. 汇编里为什么可以直接写 `-(MAGIC + FLAGS)`**

GNU `as` 的表达式求值在目标位宽（这里是 32 位）上完成，`-(MAGIC + FLAGS)` 自动得到低 32 位的二补码结果，与手工计算一致。这比手写魔数更不容易出错，也让改 `FLAGS` 时不必重新算校验和。

</details>

当 GRUB 校验通过并将控制权移交给内核入口 `_start` 时，它承诺遵循如下**机器状态契约**（Multiboot 交接协议）：

1. **`EAX = 0x2BADB002`**：注意与头部魔数 `0x1BADB002` 区分，它用来向内核证明「你确实是被 Multiboot 引导器拉起来的」。
2. **`EBX`**：指向 `multiboot_info_t` 物理地址，其偏移 0 为 `flags`、偏移 4 为 `mem_lower`（KB）、偏移 8 为 `mem_upper`（KB，表示 1 MB 以上可用连续内存规模）。QEMU 默认 128 MB 内存时，`mem_upper = 129920` KB。
3. **`CR0`**：`PE = 1`（保护模式已开启），`PG = 0`（分页尚未开启）。
4. **`EFLAGS`**：`IF = 0`（硬件中断已关闭，内核还没建 IDT 前绝不能开中断）。

> [!IMPORTANT]
> **接力窗口期只有几条指令**：必须在 `_start` 的最开头立刻把 `%eax` 和 `%ebx` 存进 `.bss` 或通过寄存器压栈传给 `kernel_main`。一旦直接 `call` 其他函数，C 调用约定允许被调用者随意覆盖 `EAX`，引导器交接的内存地图指针可能瞬间丢失。

### 为什么内核从 1 MB（`0x00100000`）开始加载

在 PC 的历史包袱里，物理地址 `0x00000000` 到 `0x000FFFFF`（最低 1 MB）早已挤满了固件与设备映射区域，绝不是干净的空闲 RAM。如下表所示：

| 物理地址范围 | 大小 | 硬件 / 固件用途 | 能否放置内核 |
| --- | --- | --- | --- |
| `0x00000000 – 0x000003FF` | 1 KB | 实模式中断向量表（IVT） | 否（保留） |
| `0x00000400 – 0x000004FF` | 256 B | BIOS 数据区（BDA） | 否（保留） |
| `0x00000500 – 0x00007BFF` | ~30 KB | 传统可用低端内存 | 太小 |
| `0x00007C00 – 0x00007DFF` | 512 B | MBR 引导扇区默认加载位置 | 否 |
| `0x000A0000 – 0x000BFFFF` | 128 KB | VGA 显存（文本模式 `0xB8000`） | 否（设备 MMIO） |
| `0x000C0000 – 0x000FFFFF` | 256 KB | Video BIOS / 主板 ROM 影射区 | 否（只读 ROM） |
| **`0x00100000` 以上** | 剩余 RAM | **连续干净的扩展内存** | **是（内核起点）** |

因此，无论 xv6、早期 Linux `bzImage` 还是我们的教学内核，都约定俗成地把链接起点放在 `. = 1M;`（`0x00100000`）。注意这里的 1 MB 是**物理地址**，不是虚拟地址：此时分页还没开，虚拟地址等于物理地址，所以链接脚本里的 VMA 与 LMA 都是 `0x00100000`。

### 实操视角：用 `objdump`、`readelf` 与 `hexdump` 验证镜像契约

在真机或 QEMU 启动前，专业内核工程师会先在宿主机上做三项静态核查，把「黑屏重启」消灭在启动前：

- **检查入口地址与 ELF 架构**：`readelf -h kernel.bin` 确认 `Class` 为 `ELF32`、`Machine` 为 `Intel 80386`，并且 `Entry point address` 落在 `0x00100000` 略后处（恰好越过 12 字节的 Multiboot 头）。
- **检查段偏移与虚拟/物理地址**：`objdump -h kernel.bin` 核实 `.text` 位于首个可加载段，`VMA` 与 `LMA` 均为 `0x00100000`，且 `.bss` 标记为 `ALLOC`（不含 `CONTENTS`）——证明它不白占磁盘空间。
- **验证 Multiboot 头在文件前 8 KB 内**：`hexdump -C -n 8192 kernel.bin | grep "02 b0 ad 1b"`（小端序排列下 `0x1BADB002` 字节顺序为 `02 b0 ad 1b`）。

把这三项检查写成一个零依赖 Python 脚本，以后每次改链接脚本都能一键回归：

```python
#!/usr/bin/env python3
# audit_kernel.py —— 零依赖核查 ELF32 内核镜像的启动契约（适用于 Multiboot 内核）
import struct
import sys

MAGIC = 0x1BADB002

def u16(b, o):
    return struct.unpack_from("<H", b, o)[0]

def u32(b, o):
    return struct.unpack_from("<I", b, o)[0]

def audit(path):
    b = open(path, "rb").read()
    if b[:4] != b"\x7fELF":
        raise SystemExit("not an ELF file")
    if b[4] != 1 or u16(b, 18) != 3:          # EI_CLASS=ELF32, e_machine=EM_386
        raise SystemExit("need ELF32 / i386")
    print(f"entry = 0x{u32(b, 24):08x}")
    phoff, phentsize, phnum = u32(b, 28), u16(b, 42), u16(b, 44)
    for i in range(phnum):
        p = phoff + i * phentsize
        p_type, p_offset, p_vaddr, p_paddr, p_filesz, p_memsz = struct.unpack_from("<IIIIII", b, p)
        if p_type != 1:                        # PT_LOAD
            continue
        print(f"PT_LOAD file=0x{p_offset:x} vaddr=0x{p_vaddr:x} paddr=0x{p_paddr:x} "
              f"filesz={p_filesz} memsz={p_memsz}")
        if p_memsz > p_filesz:
            print(f"  .bss delta = {p_memsz - p_filesz} bytes (loader must zero it)")
    head = b[:8192]
    for off in range(0, len(head) - 11, 4):    # 规范：前 8 KB、4 字节对齐
        if u32(head, off) == MAGIC:
            flags, csum = u32(head, off + 4), u32(head, off + 8)
            ok = ((MAGIC + flags + csum) & 0xFFFFFFFF) == 0
            print(f"multiboot @file+0x{off:x}: flags=0x{flags:08x} csum=0x{csum:08x} valid={ok}")
            return ok
    print("multiboot header NOT in first 8 KB")
    return False

if __name__ == "__main__":
    sys.exit(0 if audit(sys.argv[1]) else 1)
```

在构建出 `kernel.bin` 后运行 `python3 audit_kernel.py kernel.bin`，预期看到类似下面的输出（文件偏移与段大小随链接脚本变化，核对的是结构而非某个固定数字）：

```text
entry = 0x0010000c
PT_LOAD file=0x1000 vaddr=0x00100000 paddr=0x00100000 filesz=1752 memsz=18160
  .bss delta = 16408 bytes (loader must zero it)
multiboot @file+0x1000: flags=0x00000003 csum=0xe4524ffb valid=True
```

补充对照一下**现代 Linux x86-64 的启动路径**：发行版内核 `vmlinuz` 并不是裸 Multiboot ELF，而是一个带自解压桩的 **`bzImage`**，由 GRUB 或 UEFI Stub 按 Linux Boot Protocol 载入内存后，依次完成自解压、建立临时恒等页表、开启 PAE 与长模式（`CR4.PAE = 1`, `IA32_EFER.LME = 1`, `CR0.PG = 1`），最后跳转到高半核虚拟地址 `start_kernel()`。尽管协议字段更多，但「固件 → 引导器传递物理内存地图 → 内核建立自有描述符与页表接管硬件」的核心思想与我们手写的最小内核完全同构。

### ELF32 段结构与链接脚本的关键陷阱

GRUB 直接解析的 `kernel.bin` 是标准的 **ELF32**（Executable and Linkable Format）可执行文件，核心包含四个运行期段：

- `.text`：只读可执行机器指令。
- `.rodata`：字符串字面量、只读常量表。
- `.data`：已初始化的非零全局变量与静态变量（占用磁盘文件空间）。
- `.bss`：未初始化或初始为 0 的全局变量（**不占用磁盘文件空间**，ELF Program Header 中 `p_memsz > p_filesz`，加载器按差值在内存清零）。

在链接脚本 `link.ld` 中，一个极其隐蔽的工程坑是：**如果把 `.multiboot` 写成独立输出段，GNU `ld` 可能因页对齐或段属性排序把它推到文件偏移 8 KB 之外**，导致 QEMU 报 `multiboot header not found`。最稳妥的做法是用 `KEEP(*(.multiboot))` 将它合并进首个 `.text` 段的最开头：

```text
/* link.ld —— 内核 ELF32 链接脚本 */
ENTRY(_start)

SECTIONS {
    /* 内核从物理地址 1 MB 开始排布，避开低端 BIOS 与显存保留区 */
    . = 1M;

    .text ALIGN(4K) : {
        /* 强制把 Multiboot 头锁在首个可加载段最开头（一定在文件前 8 KB 内） */
        KEEP(*(.multiboot))
        *(.text*)
        *(.rodata*)
    }

    .data ALIGN(4K) : {
        *(.data*)
    }

    .bss ALIGN(4K) : {
        *(COMMON)
        *(.bss*)
    }

    /* 导出内核镜像末尾符号，供第 6 章物理页帧分配器作为空闲内存起点 */
    _end = .;
}
```

不用担心 CPU 会把 `.multiboot` 里的 12 字节数据当成指令执行：ELF 头中的 `e_entry` 指向的是 `_start` 符号（位于 `.multiboot` 之后），GRUB 解析完成后直接跳向 `_start`。

## 保护模式、GDT 描述符位域与 `CR0.PE` 切换

即使 GRUB 已经把 `CR0.PE` 置 1 切进了保护模式，它临时建立的那套 GDT 往往并不包含我们所需的**用户态段（DPL=3）**和**任务状态段（TSS）**，不同引导器版本的布局也有差异。内核必须亲手建立并接管自己的 **GDT（Global Descriptor Table，全局描述符表）**。

### 段选择子（16 位）与特权级检查

保护模式下，`CS/DS/ES/FS/GS/SS` 中装载的不再是物理基址，而是 16 位的**段选择子（Segment Selector）**：

- `bit[15:3]`（13 位）：**Index**，GDT（或 LDT）的数组下标，最多寻址 8192 个段描述符。
- `bit[2]`（1 位）：**TI**（Table Indicator），`0` 表示查 GDT，`1` 表示查 LDT（现代 OS 基本只用 GDT）。
- `bit[1:0]`（2 位）：**RPL**（Requested Privilege Level），请求特权级（`0` = 内核 Ring 0，`3` = 用户 Ring 3）。

因此内核代码段（GDT[1], RPL=0）选择子为 `(1 << 3) | 0 = 0x08`；内核数据段（GDT[2], RPL=0）为 `(2 << 3) | 0 = 0x10`；用户代码段（GDT[3], RPL=3）必须写成 `(3 << 3) | 3 = 0x1B`；用户数据段（GDT[4], RPL=3）为 `(4 << 3) | 3 = 0x23`。若遗漏 `| 3` 直接写 `0x18`，将来通过 `iret` 返回用户态时 CPU 会立刻触发 `#GP` 通用保护异常。

> [!TIP]
> **记住一个反直觉的点**：选择子的低 2 位是 RPL，不是「第几个段」。调试时如果发现段寄存器值是 `0x1b` 却怎么也进不了用户态，先检查 `iret` 压入的 `cs` 是否带了 RPL=3；如果发现 `mov %ds` 报 `#GP`，先检查 RPL 与 DPL 的匹配关系。

### GDT 64 位段描述符拆解与 FLAT 模型

出于 80286 → 80386 的历史兼容性考虑，Intel 将一个 64 位（8 字节）段描述符里的 32 位 `Base` 拆成三段、20 位 `Limit` 拆成两段，排列颇为奇特。图 1-2 完整展示了每一个位域的精确位置。

```svg
<!-- caption: 图 1-2：x86 保护模式 64 位 GDT 段描述符（分高/低 32 位展示）与 16 位段选择子位域结构 -->
<svg viewBox="0 0 760 286" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="286" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">64 位 GDT 段描述符（字节 0–7）与 16 位段选择子位域布局</text>

  <!-- Selector Section -->
  <text x="36" y="54" font-size="12" font-weight="700" fill="var(--svg-ink)">段选择子（16 位）：</text>
  <rect x="190" y="40" width="330" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="355" y="61" text-anchor="middle" font-size="12" fill="var(--svg-ink)">Index（13 位：bit 15..3）</text>
  <rect x="520" y="40" width="54" height="32" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="547" y="61" text-anchor="middle" font-size="12" fill="var(--svg-ink)">TI</text>
  <rect x="574" y="40" width="90" height="32" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="619" y="61" text-anchor="middle" font-size="12" fill="var(--svg-ink)">RPL (1..0)</text>
  <text x="690" y="61" font-size="11" fill="var(--svg-muted)">bit 2 / 1..0</text>

  <!-- High 32 bits (Bytes 4..7) -->
  <text x="36" y="106" font-size="12" font-weight="700" fill="var(--svg-ink)">高 32 位（字节 7–4）：</text>
  <text x="36" y="122" font-size="10" fill="var(--svg-muted)">bit 63</text>
  <text x="724" y="122" text-anchor="end" font-size="10" fill="var(--svg-muted)">bit 32</text>

  <!-- Base 31..24 (8 bits: 176px) -->
  <rect x="36" y="128" width="172" height="44" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="122" y="147" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">Base [31:24]</text>
  <text x="122" y="163" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 位（63..56）</text>

  <!-- Flags G D/B L AVL (4 bits: 108px) -->
  <rect x="208" y="128" width="27" height="44" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="221.5" y="150" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">G</text>
  <text x="221.5" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">55</text>

  <rect x="235" y="128" width="27" height="44" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="248.5" y="150" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-ink)">D/B</text>
  <text x="248.5" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">54</text>

  <rect x="262" y="128" width="27" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="275.5" y="150" text-anchor="middle" font-size="11" fill="var(--svg-ink)">L</text>
  <text x="275.5" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">53</text>

  <rect x="289" y="128" width="27" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="302.5" y="150" text-anchor="middle" font-size="9" fill="var(--svg-ink)">AVL</text>
  <text x="302.5" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">52</text>

  <!-- Limit 19..16 (4 bits: 88px) -->
  <rect x="316" y="128" width="88" height="44" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="360" y="147" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">Limit [19:16]</text>
  <text x="360" y="163" text-anchor="middle" font-size="10" fill="var(--svg-muted)">51..48</text>

  <!-- Access Byte (8 bits: 176px) -->
  <rect x="404" y="128" width="28" height="44" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="418" y="150" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P</text>
  <text x="418" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">47</text>

  <rect x="432" y="128" width="44" height="44" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="454" y="150" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">DPL</text>
  <text x="454" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">46..45</text>

  <rect x="476" y="128" width="28" height="44" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="490" y="150" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">S</text>
  <text x="490" y="164" text-anchor="middle" font-size="9" fill="var(--svg-muted)">44</text>

  <rect x="504" y="128" width="76" height="44" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="542" y="147" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">Type (4)</text>
  <text x="542" y="163" text-anchor="middle" font-size="9" fill="var(--svg-muted)">43..40</text>

  <!-- Base 23..16 (8 bits: 144px) -->
  <rect x="580" y="128" width="144" height="44" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="652" y="147" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">Base [23:16]</text>
  <text x="652" y="163" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 位（39..32）</text>

  <!-- Low 32 bits (Bytes 0..3) -->
  <text x="36" y="200" font-size="12" font-weight="700" fill="var(--svg-ink)">低 32 位（字节 3–0）：</text>
  <text x="36" y="216" font-size="10" fill="var(--svg-muted)">bit 31</text>
  <text x="724" y="216" text-anchor="end" font-size="10" fill="var(--svg-muted)">bit 0</text>

  <rect x="36" y="222" width="344" height="44" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="208" y="241" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">Base [15:0]</text>
  <text x="208" y="257" text-anchor="middle" font-size="10" fill="var(--svg-muted)">16 位（31..16）</text>

  <rect x="380" y="222" width="344" height="44" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="552" y="241" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">Limit [15:0]</text>
  <text x="552" y="257" text-anchor="middle" font-size="10" fill="var(--svg-muted)">16 位（15..0）</text>
</svg>
```

我们手算内核代码段描述符（`Base = 0x00000000`, `Limit = 0xFFFFF`, `Access = 0x9A`, `Flags = 0xC`）的实际含义：

- **Access 字节 `0x9A = 1001_1010`**：`P = 1`（段存在）、`DPL = 00`（Ring 0 内核态）、`S = 1`（代码/数据段，非系统段 TSS）、`Type = 1010`（可执行 `E=1`、非一致代码段 `C=0`、可读 `R=1`、未访问 `A=0`）。
- **Flags 半字节 `0xC = 1100`**：`G = 1`（粒度为 4 KB 页）、`D/B = 1`（32 位默认操作数与地址宽度）、`L = 0`（非 64 位长模式段）、`AVL = 0`。
- **段实际字节上限**：`Limit` 字段是 20 位的 `0xFFFFF`，配合 `G=1` 的 4 KB 粒度，展开后正好是 4 GB，所以 FLAT 模型里所有段都覆盖整个 32 位地址空间。

<details>
<summary>数学推导（可选看）：20 位 Limit 与 G 位如何展开成 4 GB</summary>

x86 对大段（G=1）的字节上限定义是：

$$
\text{Limit}_{\text{bytes}} = (\text{Limit}_{20} + 1) \times 4096 - 1
$$

代入 $\text{Limit}_{20} = \text{0xFFFFF}$：

$$
\text{Limit}_{\text{bytes}} = (\text{0xFFFFF} + 1) \times 4096 - 1 = 2^{20} \times 2^{12} - 1 = 2^{32} - 1 = \text{0xFFFFFFFF}
$$

也就是 4 GB 全空间。若 `G = 0`，则粒度退化为 1 字节，同样 `Limit = 0xFFFFF` 只能覆盖约 1 MB；若 `G = 1` 而 `Limit = 0`，段只有 4 KB。这也是「Limit 字段少写 1 或 G 位填错」会让内核在访问栈或全局变量时立刻 `#GP` 的原因。

**最终 8 字节（小端内存序）** 的拼装：低 32 位为 `Limit[15:0]` 与 `Base[15:0]`，高 32 位依次是 `Base[31:24]`、`Flags`、`Limit[19:16]`、`Access`、`Base[23:16]`。代码段 `Base=0`、`Limit=0xFFFFF`、`Access=0x9A`、`Flags=0xC` 最终得到 `FF FF 00 00 00 9A CF 00`，即 64 位整数 `0x00CF9A000000FFFF`。

</details>

同理，我们构造出现代 32 位 OS 经典的 **FLAT（平坦）模型**描述符表——所有代码/数据段都覆盖完整 `0–4 GB`，分段只保留「特权级标签」的角色，真正的内存隔离交给第 6 章的**分页机制**（xv6 与 32 位 Linux 均采用此策略）：

| 索引 | 选择子 | Base | Limit | Access | Flags | 角色说明 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | `0x00` | `0` | `0` | `0x00` | `0x0` | 空描述符（CPU 硬规定必须全零） |
| 1 | `0x08` | `0` | `0xFFFFF` | `0x9A` | `0xC` | 内核代码段（DPL=0, 可执行可读） |
| 2 | `0x10` | `0` | `0xFFFFF` | `0x92` | `0xC` | 内核数据段（DPL=0, 可读写） |
| 3 | `0x1B` | `0` | `0xFFFFF` | `0xFA` | `0xC` | 用户代码段（DPL=3, 选择子带 RPL=3） |
| 4 | `0x23` | `0` | `0xFFFFF` | `0xF2` | `0xC` | 用户数据段（DPL=3, 选择子带 RPL=3） |
| 5 | `0x28` | `&tss` | `sizeof(tss)-1` | `0x89` | `0x0` | 32 位可用 TSS（第 3 章用户态进内核取 `esp0` 用） |

> [!IMPORTANT]
> **分段并没有「消失」**：平坦模型下段基址都是 0、Limit 都是 4 GB，看起来像没分段，但 CPU 仍然用段描述符检查特权级（DPL）和访问权限（可读/可写/可执行）。把 `Access` 写错一个 bit，表现可能就是「一写全局变量就重启」。这也是本章故障实验要你亲手改错一次的原因。

### 为什么 `CR0.PE` 切换与 `lgdt` 后必须用远跳转 `ljmp`

如果你像 Linux 早期引导器那样从实模式亲自进入保护模式，需要依次执行：`cli` 关中断 → 打开 A20 → `lgdt gdtr` → 把 `CR0` 的 `bit 0`（PE 位）置 1 → 执行**远跳转 `ljmp $0x08, $flush`**。

为什么即使在 GRUB 已经开启保护模式后，重载我们自己的 GDT 仍然**不能**用 `mov %ax, %cs`，而必须使用 `ljmp`？原因有二：

1. **硬件权限与指令约束**：x86 指令集中根本不存在写入 `CS` 的 `mov` 编码，`CS` 只能随控制流转移指令（`ljmp`、`lcall`、`lret`、`iret`）同步更新，避免代码在半修改状态下从错误的段取指。
2. **隐藏描述符缓存（Shadow Register）与流水线刷新**：每次加载段选择子时，CPU 会自动查表并把该段的 `Base`、`Limit`、`Access` 缓存在不可见的内部高速寄存器里。`lgdt` 仅仅更新了 `GDTR`，并没有刷新 `CS` 的缓存，且流水线里可能还预取着按旧段译码的指令。远跳转会**清空预取队列、强制重查新的 GDT[1] 并刷新 CS 缓存**。

数据段寄存器则可以用普通的 `mov` 重载：在 `gdt_reload_asm` 里，`ljmp` 之后我们才用 `movw $0x10, %ax` 依次装入 `ds/es/fs/gs/ss`，因为它们没有「旧代码段预取」的问题。

## 完整可运行代码：最小保护模式内核

下面给出能直接用 `gcc -m32` + `ld -m elf_i386` 构建并被 `qemu-system-i386 -kernel kernel.bin -nographic` 启动的最小内核核心源码。同时保留 VGA 文本显存（`0xB8000`）与 COM1 串口（`0x3F8`）双输出通道。

### 1. 入口汇编 `entry.S` 与 `kernel/gdt_asm.S`

```asm
/* entry.S —— Multiboot 契约头 + 栈初始化 + 跳转 C 入口 */
.set MAGIC,    0x1BADB002
.set FLAGS,    0x00000003               /* bit0: 页对齐; bit1: 请求内存信息 */
.set CHECKSUM, -(MAGIC + FLAGS)         /* 0xE4524FFB */

.section .multiboot
.align 4
.long MAGIC
.long FLAGS
.long CHECKSUM

.section .bss
.align 16
stack_bottom:
    .skip 16384                         /* 预留 16 KB 内核引导栈 */
stack_top:

.section .text
.global _start
.type _start, @function
_start:
    /* x86 栈向下增长，先设立栈顶，否则后续 call 会破坏未知内存 */
    movl $stack_top, %esp

    /* 趁 EAX/EBX 未被污染，按 cdecl 从右向左压入 kernel_main 的两个参数 */
    pushl %ebx                          /* 参数 2: multiboot_info_t* */
    pushl %eax                          /* 参数 1: magic (期望 0x2BADB002) */
    call kernel_main

1:  cli
    hlt                                 /* 若 kernel_main 意外返回，安全挂起 */
    jmp 1b
```

```asm
/* kernel/gdt_asm.S —— 载入新 GDT 并通过远跳转刷新 CS */
.section .text
.global gdt_reload_asm
.extern gdt_ptr

gdt_reload_asm:
    lgdt (gdt_ptr)                      /* 加载 48 位伪描述符（limit:16 + base:32） */
    ljmp $0x08, $1f                     /* 远跳转：重载 CS = 0x08 并清空流水线 */
1:
    movw $0x10, %ax                     /* 内核数据段选择子（GDT[2], RPL=0） */
    movw %ax, %ds
    movw %ax, %es
    movw %ax, %fs
    movw %ax, %gs
    movw %ax, %ss
    ret
```

### 2. GDT 初始化、端口 I/O 与 VGA/串口驱动

```c
/* kernel/types.h —— 裸机环境无标准库，显式定义定宽整型 */
#ifndef TYPES_H
#define TYPES_H
typedef unsigned char  uint8_t;
typedef unsigned short uint16_t;
typedef unsigned int   uint32_t;
#endif

/* kernel/x86.h —— 端口 I/O 与基础控制指令封装 */
#ifndef X86_H
#define X86_H
#include "types.h"

static inline void outb(uint16_t port, uint8_t val) {
    asm volatile("outb %0, %1" : : "a"(val), "Nd"(port));
}
static inline uint8_t inb(uint16_t port) {
    uint8_t r;
    asm volatile("inb %1, %0" : "=a"(r) : "Nd"(port));
    return r;
}
static inline uint16_t read_cs(void) {
    uint16_t cs;
    asm volatile("push %%cs; pop %0" : "=r"(cs));
    return cs;
}
static inline void hlt(void) { asm volatile("hlt"); }
#endif
```

```c
/* kernel/gdt.c —— 构造 6 项 FLAT GDT（预留 TSS 槽位） */
#include "types.h"

struct gdt_entry {
    uint16_t limit_low;
    uint16_t base_low;
    uint8_t  base_mid;
    uint8_t  access;
    uint8_t  limit_flags;               /* 高 4 位 flags + 低 4 位 limit[19:16] */
    uint8_t  base_high;
} __attribute__((packed));              /* 严禁编译器填充，必须恰好 8 字节 */

struct gdt_ptr {
    uint16_t limit;                     /* GDT 总字节数 - 1 */
    uint32_t base;                      /* GDT 线性基地址 */
} __attribute__((packed));              /* 必须恰好 6 字节（48 位） */

static struct gdt_entry gdt[6];
struct gdt_ptr gdt_ptr;
extern void gdt_reload_asm(void);

void gdt_set_gate(int i, uint32_t base, uint32_t limit,
                  uint8_t access, uint8_t flags) {
    gdt[i].limit_low   = limit & 0xFFFF;
    gdt[i].base_low    = base & 0xFFFF;
    gdt[i].base_mid    = (base >> 16) & 0xFF;
    gdt[i].access      = access;
    gdt[i].limit_flags = ((limit >> 16) & 0x0F) | ((flags & 0x0F) << 4);
    gdt[i].base_high   = (base >> 24) & 0xFF;
}

void gdt_init(void) {
    gdt_set_gate(0, 0, 0,       0x00, 0x0);   /* Null 描述符 */
    gdt_set_gate(1, 0, 0xFFFFF, 0x9A, 0xC);   /* 0x08: 内核代码段 DPL=0 */
    gdt_set_gate(2, 0, 0xFFFFF, 0x92, 0xC);   /* 0x10: 内核数据段 DPL=0 */
    gdt_set_gate(3, 0, 0xFFFFF, 0xFA, 0xC);   /* 0x1B: 用户代码段 DPL=3 */
    gdt_set_gate(4, 0, 0xFFFFF, 0xF2, 0xC);   /* 0x23: 用户数据段 DPL=3 */
    gdt_set_gate(5, 0, 0,       0x00, 0x0);   /* 0x28: 留给第 3 章 TSS */

    gdt_ptr.limit = sizeof(gdt) - 1;          /* 6 * 8 - 1 = 47 */
    gdt_ptr.base  = (uint32_t)gdt;
    gdt_reload_asm();
}
```

```c
/* kernel/main.c —— VGA 文本模式 + COM1 串口验证输出 */
#include "types.h"
#include "x86.h"

extern void gdt_init(void);

#define COM1 0x3F8
static volatile uint16_t *const VGA = (volatile uint16_t *)0xB8000;

static void serial_init(void) {
    outb(COM1 + 1, 0x00);    /* 关闭串口中断 */
    outb(COM1 + 3, 0x80);    /* 开启 DLAB 设置波特率分频器 */
    outb(COM1 + 0, 0x03);    /* 115200 / 3 = 38400 bps (低字节) */
    outb(COM1 + 1, 0x00);    /* 分频器高字节 */
    outb(COM1 + 3, 0x03);    /* 8N1：8 数据位、无校验、1 停止位 */
    outb(COM1 + 2, 0xC7);    /* 启用并清空 FIFO（14 字节阈值） */
}

static void serial_putc(char c) {
    while ((inb(COM1 + 5) & 0x20) == 0) {}  /* 忙等发送保持寄存器空 */
    outb(COM1, (uint8_t)c);
}

static void serial_puts(const char *s) {
    for (; *s; s++) serial_putc(*s);
}

static void serial_hex32(uint32_t v) {
    static const char hex[] = "0123456789abcdef";
    serial_puts("0x");
    for (int i = 28; i >= 0; i -= 4)
        serial_putc(hex[(v >> i) & 0xF]);
}

static void serial_u32(uint32_t v) {
    char buf[12];
    int n = 0;
    if (v == 0) { serial_putc('0'); return; }
    while (v > 0) { buf[n++] = (char)('0' + (v % 10)); v /= 10; }
    while (n > 0) serial_putc(buf[--n]);
}

static void vga_print_row0(const char *s, uint8_t attr) {
    for (int i = 0; i < 80; i++) VGA[i] = ((uint16_t)attr << 8) | ' ';
    for (int i = 0; s[i] && i < 80; i++)
        VGA[i] = ((uint16_t)attr << 8) | (uint8_t)s[i];
}

struct multiboot_info {
    uint32_t flags;
    uint32_t mem_lower;
    uint32_t mem_upper;
};

void kernel_main(uint32_t magic, struct multiboot_info *mbi) {
    serial_init();
    vga_print_row0("Hello OS! (Protected Mode + Custom GDT)", 0x0F);

    serial_puts("[ch01] multiboot magic = "); serial_hex32(magic); serial_putc('\n');
    if (mbi && (mbi->flags & 1)) {
        serial_puts("[ch01] mem_upper = "); serial_u32(mbi->mem_upper); serial_puts(" KB\n");
    }

    gdt_init();
    serial_puts("[ch01] GDT reloaded, CS = "); serial_hex32(read_cs()); serial_putc('\n');
    serial_puts("[ch01] Hello OS from kernel!\n");

    for (;;) hlt();
}
```

### 3. 裸机编译参数与 QEMU 预期输出

编译裸机内核不能带宿主机的 libc 与栈保护，核心标志与运行命令如下：

```bash
gcc -m32 -ffreestanding -fno-pic -fno-stack-protector -fno-builtin \
    -Wall -Wextra -O2 -c entry.S -o entry.o
gcc -m32 -ffreestanding -fno-pic -fno-stack-protector -fno-builtin \
    -Wall -Wextra -O2 -c kernel/gdt_asm.S -o gdt_asm.o
gcc -m32 -ffreestanding -fno-pic -fno-stack-protector -fno-builtin \
    -Wall -Wextra -O2 -c kernel/gdt.c -o gdt.o
gcc -m32 -ffreestanding -fno-pic -fno-stack-protector -fno-builtin \
    -Wall -Wextra -O2 -c kernel/main.c -o main.o
ld -m elf_i386 -T link.ld -o kernel.bin entry.o gdt_asm.o gdt.o main.o

# 验证内核 ELF 在 128 MB 内存虚拟机中的串口日志
qemu-system-i386 -kernel kernel.bin -m 128 -nographic -no-reboot
```

宏展开后串口应输出：

```text
[ch01] multiboot magic = 0x2badb002
[ch01] mem_upper = 129920 KB
[ch01] GDT reloaded, CS = 0x00000008
[ch01] Hello OS from kernel!
```

这里 `mem_upper = 129920 KB` 约等于 `126.875 MB`，再加上低 1 MB 与保留的 ACPI/BIOS 表区恰好凑满 `128 MB`。若没有 `-fno-stack-protector`，链接时会报 `undefined reference to '__stack_chk_fail'`；若没有 `-ffreestanding`，编译器可能把简单循环自动优化成对 libc `memset`/`memcpy` 的调用。另外 `-fno-pic` 避免生成依赖 GOT 的寻址，`-m32` 保证生成 32 位代码，`ld -m elf_i386` 保证输出 ELF32。

> [!TIP]
> **VGA 属性字节与双通道调试**：`0xB8000` 处每个屏幕单元格占 2 字节，低字节是 ASCII 码，高字节 `[7:4]` 为背景色、`[3:0]` 为前景色，`0x0F` 代表黑底亮白字。但真正做内核调试时一定要优先依赖 COM1 串口：它能被重定向到终端日志文件并支持脚本自动化回归，而屏幕一滚屏就丢失现场。

## 面试高频与速查

**Q：按下电源键后，CPU 执行的第一条指令在哪个地址？为什么不是 `0x00000000`？**
A：`CS = 0xF000`、`IP = 0xFFF0`，且复位时 `CS` 隐藏基址被硬连线为 `0xFFFF0000`，所以首条指令物理地址是 `0xFFFFFFF0`。该地址由芯片组路由到 ROM/Flash 中的复位向量，固件入口必须在非易失存储里，不能假设低端 RAM 已有代码。

**Q：实模式和保护模式最本质的区别是什么？保护模式一定要开分页吗？**
A：实模式是 16 位、段基址左移 4 位、无特权级、最多寻址 1 MB（A20 回卷）；保护模式支持 32 位寻址与指令、通过 GDT/LDT 描述符定义段的基址/界限/权限、有 CPL/DPL/RPL 特权检查。保护模式**不等于**分页：`CR0.PE` 管保护模式，`CR0.PG` 才管分页，二者独立；本章内核就只开了 PE 没开 PG。

**Q：为什么内核通常链接到 1 MB（`0x00100000`）？**
A：最低 1 MB 里分布着 IVT、BDA、EBDA、VGA 显存、BIOS ROM 等，不连续也不适合放内核；1 MB 以上是连续可用的扩展内存。`1M` 是约定俗成的安全起点，xv6、早期 Linux 与教学内核都这么做。

**Q：为什么 `lgdt` 之后必须 `ljmp`？为什么不能 `mov %ax, %cs`？**
A：x86 没有写 `CS` 的 `mov` 指令，`CS` 只能由远跳转/远调用/`iret` 等控制流指令更新；更重要的是 `CS` 有隐藏描述符缓存，`lgdt` 只更新 `GDTR` 不刷新缓存，也不清空预取流水线。远跳转会强制用新 GDT 重新加载 `CS` 并清空流水线。数据段 `DS/ES/FS/GS/SS` 可以用 `mov` 重载。

**Q：段选择子 `0x08`、`0x10`、`0x1B`、`0x23` 是怎么算出来的？用户段漏掉 RPL=3 会怎样？**
A：选择子 = `Index << 3 | TI << 2 | RPL`。GDT[1] 内核代码 = `0x08`，GDT[2] 内核数据 = `0x10`，GDT[3] 用户代码 = `0x18 | 3 = 0x1B`，GDT[4] 用户数据 = `0x20 | 3 = 0x23`。用户态通过 `iret` 或加载 `SS` 时硬件要求 RPL 与新 CPL 一致，漏掉 `| 3` 会触发 `#GP`。

**Q：Multiboot 头为什么必须放在文件前 8 KB 内？校验和怎么算？**
A：Multiboot 1 规范要求引导器只扫描文件前 8192 字节、按 4 字节对齐查找魔数 `0x1BADB002`，这样 GRUB 不必理解 ELF 就能识别内核。三是 `MAGIC`、`FLAGS`、`CHECKSUM` 按 32 位无符号相加回绕为 0；`CHECKSUM` 就是它们和的 32 位补码相反数。用 `KEEP(*(.multiboot))` 把它钉在首个可加载段最前最稳。

**Q：`.bss` 不占磁盘空间，那运行时的全零内存是谁给的？**
A：ELF 的 `PT_LOAD` 段中 `p_memsz > p_filesz`。引导器按 `p_filesz` 从文件拷数据到内存，再把紧随其后的 `p_memsz - p_filesz` 字节清零，所以 `.bss` 里的全局变量和引导栈在进入 `_start` 时就是可用的。若把大数组初始化为非零，它会落入 `.data`，镜像立刻变大。

**Q：内核一启动就重启，怎么定位三重故障（Triple Fault）？**
A：先加 `-no-reboot -d int,cpu_reset -D qemu.log` 跑一次，看异常向量序列和第一次复位前的最后状态；常见根因是 `_start` 没设 `%esp`、GDT 结构体没 `packed`、`lgdt` 后没 `ljmp`、GDT[0] 没清零、段 Limit 写错或数据段权限写错。再用 `-s -S` 配合 GDB 断在 `_start`/`kernel_main`，检查 `cs/eip/esp/cr0` 和 GDT 内容。

**Q：BIOS 和 UEFI 启动的主要差别是什么？为什么教学内核还选 GRUB + Multiboot？**
A：BIOS 从 MBR 读 512 字节到 `0x7C00`，在实模式下运行，靠中断和分区表；UEFI 识别 GPT/FAT32，加载 ESP 中的 PE/COFF `.efi`，可用 32/64 位、可直接进长模式，还带 Secure Boot。教学内核选 GRUB + Multiboot 是因为它替我们完成读盘、开 A20、切保护模式，接口稳定、QEMU 支持好，让我们专注内核本体。

**Q：有了分页之后，分段还有意义吗？**
A：有。平坦模型下分段不再做地址重定位，但仍提供 CPL 特权级、段级访问权限（可读/可写/可执行）与兼容性；现代 OS 的地址空间隔离、按页权限、COW 主要由分页完成，两者各管一层。

**一句话记住**

- 上电第一条指令在 `0xFFFFFFF0`；实模式靠 `段 × 16 + 偏移` 寻址，低 1 MB 是固件和设备的保留区，内核从 `0x00100000` 起步。
- GDT 是 8 字节描述符数组，段选择子 = 索引左移 3 位 + TI + RPL；用户段必须带 RPL=3。
- `lgdt` 只换表，`ljmp` 才刷新 `CS` 缓存；数据段可以用 `mov` 加载。
- Multiboot 头必须在前 8 KB、4 字节对齐、三者相加为 0；`.bss` 由引导器按 `p_memsz` 清零。
- 启动失败先静态三连（`readelf`/`objdump`/`hexdump`），再动态看 `-d int,cpu_reset`，最后 GDB。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| QEMU 报错 `Error: multiboot header not found` | `.multiboot` 独立成段后被 `ld` 放在文件 8 KB 之外，或缺少 `KEEP()` 被优化丢弃 | 在 `link.ld` 中将 `KEEP(*(.multiboot))` 放在首个 `.text` 段最前；用 `objdump -h kernel.bin` 与 `hexdump -C` 确认 `02 b0 ad 1b` 出现在前 8192 字节内 |
| 刚执行 `call kernel_main` 就发生三重故障（Triple Fault）重启 | `_start` 中未初始化 `%esp`，返回地址写入随机物理地址或只读 ROM 区 | 在任何 `call`/`push` 之前先执行 `movl $stack_top, %esp` |
| `gdt_init()` 后立即崩溃或内存访问全乱 | `struct gdt_entry` 或 `struct gdt_ptr` 缺少 `__attribute__((packed))`，编译器在 `uint16_t` 与 `uint32_t` 之间插入 2 字节对齐填充 | 用 `_Static_assert(sizeof(struct gdt_entry) == 8, "")` 和 `sizeof(struct gdt_ptr) == 6` 在编译期锁死尺寸 |
| `lgdt` 后 `CS` 依然是 GRUB 的旧值，甚至后续用户态切换失败 | 仅调用 `lgdt` 没有执行远跳转，CPU 的 `CS` 隐藏描述符缓存未刷新 | 执行 `ljmp $0x08, $1f` 同时加载 `CS` 并清空预取流水线 |
| `grub_magic` 打印为随机值而非 `0x2badb002` | 进入 `_start` 后先执行了清零 `.bss` 的 C 函数或带破坏 `EAX` 的指令 | 在 `_start` 最初两条指令就 `pushl %ebx; pushl %eax` 保存交接值 |
| 多核或新 CPU 在 `lgdt` 后加载段寄存器报 `#GP` | GDT 第 0 项没有全清零，违背 x86 硬件要求 | 确保 `gdt[0]` 的 8 个字节全部为 0 |
| 写全局变量或压栈时立刻 `#GP`/重启 | 内核数据段 `Access` 写成只读/只执行（如把 `0x92` 写成 `0x9A`），或 `Limit` 没覆盖 4 GB | 对照 FLAT 表逐字节核对 `0x92` 与 `0xCF`；用 GDB 读 `gdt` 内存并手算描述符 |
| 链接报 `undefined reference to '__stack_chk_fail'` 或莫名调用 `memcpy` | 编译参数漏了 `-fno-stack-protector` / `-ffreestanding` | 固定编译参数，用 Makefile 管理；`nm kernel.bin` 检查是否混入 libc 符号 |
| `gcc -m32` 报找不到 32 位头文件或库 | 宿主机缺 32 位 multilib | Debian/Ubuntu 安装 `gcc-multilib`；或在本章这种不引标准头的工程里只编译 `-c` 再用 `ld -m elf_i386` 链接；用 `gcc -m32 -print-libgcc-file-name` 确认工具链状态 |
| QEMU 启动后终端没有任何输出，但 CPU 在跑 | 没加 `-nographic`（串口没接到终端）、串口未初始化，或根本没进 `kernel_main` | 用 `-nographic -serial mon:stdio`；先看 `-d int,cpu_reset` 日志；用 `-s -S` + GDB 断点确认执行位置 |

### 排错命令与定位步骤

1. **启动前静态验收**（每次改链接脚本/入口都跑）：

   ```bash
   readelf -h kernel.bin | grep -E "Class|Machine|Entry"
   objdump -h kernel.bin
   hexdump -C -n 8192 kernel.bin | grep "02 b0 ad 1b"
   python3 audit_kernel.py kernel.bin
   ```

   期望：`ELF32`/`Intel 80386`/入口在 `0x0010000c` 附近；`.text` 的 VMA=LMA=`0x00100000`；魔数出现在前 8 KB；校验和 `valid=True`。若用 `grub-file`，可加 `grub-file --is-x86-multiboot kernel.bin; echo $?`，返回 0 表示 Multiboot 头合法。

2. **捕获异常与复位**（黑屏/重启时第一件事）：

   ```bash
   qemu-system-i386 -kernel kernel.bin -m 128 -nographic -no-reboot \
       -d int,cpu_reset -D qemu.log
   # 另开终端观察日志尾部
   tail -n 60 qemu.log
   ```

   重点看：是否出现 `new 0xd`（#GP）、`new 0x8`（#DF）、`Triple fault`；最后一条 `cpu_reset` 之前停在哪个 `RIP`。有 `#PF` 时同时关注 `CR2`（出错地址）。

3. **GDB 单步定位第一条指令之后的问题**：

   ```bash
   qemu-system-i386 -kernel kernel.bin -m 128 -nographic -no-reboot -s -S &
   gdb -q kernel.bin -ex "target remote :1234" \
       -ex "hbreak _start" -ex "c" \
       -ex "info registers cs eip esp cr0" \
       -ex "x/8i \$eip" -ex "c"
   ```

   在 `_start` 确认 `%esp` 指向 `stack_top`；在 `kernel_main` 断点确认 `EAX=0x2badb002`、`EBX` 是合法物理地址；崩溃时用 `bt`/`info registers` 看是哪条指令、哪个段。

4. **反汇编确认入口与指令**：

   ```bash
   objdump -d -M intel kernel.bin | head -n 40
   nm -n kernel.bin | head -n 20
   ```

   确认 `_start` 紧跟 `.multiboot`、第一条指令是 `mov esp, 0x...`（不能是 `call` 或 `push` 先出现），并确认没有把数据段当代码执行。

5. **串口输出与 VGA 对照**：如果 VGA 有字但串口没输出，检查 `serial_init()` 是否执行、`-nographic` 是否把 COM1 接到 stdio；如果两处都没输出，优先怀疑压根没进 `kernel_main`（回到第 2、3 步），而不是显示驱动。

### 工程实践建议

- **把编译参数收进 Makefile**：`-m32 -ffreestanding -fno-pic -fno-stack-protector -fno-builtin` 一个都不能少；手敲命令迟早会漏。可用 `-Wl,--build-id=none` 让镜像更稳定（若你的链接器默认生成 build-id）。
- **编译期断言代替运行时惊喜**：在 `gdt.c` 加 `_Static_assert(sizeof(struct gdt_entry) == 8, "GDT entry must be 8 bytes");` 与 `_Static_assert(sizeof(struct gdt_ptr) == 6, "GDTR must be 6 bytes");`，把结构体布局错误拦在编译期。
- **串口是内核的唯一事实来源**：调试输出统一走 COM1，VGA 只做演示；把 QEMU 的 `-D qemu.log` 纳入每次回归，异常和复位一眼可见。
- **改 GDT 就做一次「读写验证」**：进 C 后读一个全局变量、写一个全局变量、压一次栈，确认 `0x92` 数据段和 `0x9A` 代码段真能工作，再继续加功能。
- **版本与平台说明**：本章的 `qemu-system-i386 -kernel` 直接加载 Multiboot 内核，现代 QEMU 的 x86 目标支持该用法（可用 `qemu-system-i386 --help` 确认本机选项）；如果你改用 OVMF/UEFI 或 `-bios` 走固件启动，需要 `.efi` 镜像。`gcc -m32` 依赖 32 位 multilib，`grub-file` 来自 `grub-common`，不同发行版包名可能不同。教学 GDT 与引导流程仅用于理解，不要直接照搬到生产固件。

## 实战小任务

**目标**：用 20–30 分钟把本章内核真正构建起来，用脚本验证启动契约，并亲手制造一次数据段权限故障，学会从 QEMU 日志定位 `#GP`。

**步骤**：

1. 建工程目录，把本章的 `link.ld`、`entry.S`、`kernel/gdt_asm.S`、`kernel/types.h`、`kernel/x86.h`、`kernel/gdt.c`、`kernel/main.c` 按原路径放好（`entry.S` 与 `link.ld` 在根目录，其余在 `kernel/`），把上面的 `audit_kernel.py` 也放进去。
2. 用本章的 `gcc`/`ld` 命令构建 `kernel.bin`，运行：

   ```bash
   python3 audit_kernel.py kernel.bin
   ```

3. 启动 QEMU，确认串口输出包含 `0x2badb002`、`mem_upper` 与 `CS = 0x00000008`：

   ```bash
   qemu-system-i386 -kernel kernel.bin -m 128 -nographic -no-reboot
   ```

4. **故障注入**：把 `gdt.c` 中内核数据段的 `Access` 从 `0x92` 改成 `0x9A`（只执行、不可写），重新构建并启动，同时打开异常日志：

   ```bash
   qemu-system-i386 -kernel kernel.bin -m 128 -nographic -no-reboot \
       -d int,cpu_reset -D qemu.log
   tail -n 40 qemu.log
   ```

5. 解释现象并把 `0x92` 改回去：为什么 `CS=0x08` 还能取指，但一写栈或全局变量就 `#GP`？

**预期输出**：

```text
[ch01] multiboot magic = 0x2badb002
[ch01] mem_upper = 129920 KB
[ch01] GDT reloaded, CS = 0x00000008
[ch01] Hello OS from kernel!
```

故障注入后，串口可能在打印 `GDT reloaded` 附近中断，`qemu.log` 中出现形如 `check_exception old: 0xffffffff new 0xd` 的 #GP 记录，随后触发三重故障或复位（`-no-reboot` 下 QEMU 退出）。

**验收标准**：

- `audit_kernel.py` 输出 `valid=True`，且 `.bss delta` 大于 0（说明引导栈在 `.bss` 里、不占文件空间）。
- 正常镜像在 QEMU 中稳定输出四行日志，`CS` 打印为 `0x00000008`。
- 故障镜像能复现 `#GP`/复位，并且你能指着 `qemu.log` 说明是哪条指令、哪个段权限导致的。
- 你能用自己的话解释：`CS`、`DS` 的 `Access` 各自控制什么；为什么改 `DS` 不影响取指却影响压栈。

**可选扩展**：

- 把 `FLAGS` 改成 `0x00000007`（额外请求视频模式信息）。`CHECKSUM` 保持 `.set CHECKSUM, -(MAGIC + FLAGS)` 让它自动重算；重建后确认 `audit_kernel.py` 仍输出 `valid=True`，再用 Python 手算 `CHECKSUM` 核对（答案见练习 2），观察 GRUB/QEMU 行为是否变化。
- 在 `kernel_main` 里解析 `multiboot_info.flags` 的 `bit0`、`bit1`，把 `mem_lower`/`mem_upper` 都打印出来。
- 把 `entry.S` 里的栈大小改成 4 MB 后重建，用 `ls -l kernel.bin` 与 `audit_kernel.py` 的输出验证「镜像没变大，但 `.bss delta` 变大了」。

## 本章小结

- 上电复位从 `0xFFFFFFF0` 的复位向量开始，BIOS/UEFI 做完自检后把控制权交给 GRUB；GRUB 校验前 8 KB 的 Multiboot 头，把 ELF32 内核装到 1 MB 以上的连续内存，再通过 `EAX=0x2BADB002` 与 `EBX` 交接。
- 1 MB 以下被 IVT/BDA/VGA/ROM 等占满，内核链接起点 `0x00100000` 是历史与硬件的共同选择；`.bss` 不占文件空间，由引导器按 `p_memsz` 清零。
- GDT 每项 8 字节，`Base`、`Limit` 被拆散存放；段选择子由 Index、TI、RPL 拼成，用户段必须带 RPL=3。FLAT 模型把地址翻译交给分页，但分段的特权检查仍在工作。
- `lgdt` 只更新 `GDTR`，`CS` 的隐藏缓存只能靠 `ljmp` 刷新；数据段寄存器可以用 `mov` 重载。
- 启动失败按「静态三连 → QEMU 异常日志 → GDB」的顺序排查，不要盲猜；本章的 `audit_kernel.py` 和 `qemu -d int,cpu_reset` 是最小可用工具集。
- 想继续深入，查：GRUB Multiboot 规范、xv6 `bootasm.S`、Linux `arch/x86/boot/header.S`、Intel SDM Vol.3A 的 GDT 与保护模式章节。

## 动手练习与思考题

1. **实模式地址与 A20 回卷计算**：假设实模式下 `CS = 0xF800`、`IP = 0xA200`，请计算其线性物理地址；若 A20 地址线处于关闭状态（bit 20 被强制拉低为 0），CPU 实际访问的物理地址是多少？

<details>
<summary>参考答案与解题思路</summary>

按实模式寻址公式 $\text{PA} = (\text{Segment} \ll 4) + \text{Offset}$：

$$
\text{PA} = \text{0xF8000} + \text{0xA200} = \text{0x102200}
$$

该地址的第 20 位（从 0 开始计，`0x100000`）为 `1`。若 A20 Gate 关闭，硬件将 bit 20 屏蔽为 0，即 `0x102200 & 0x0FFFFF = 0x002200`，恰好回卷到低端内存 8.5 KB 处，破坏实模式中断向量表附近区域。

</details>

2. **Multiboot 校验和手算**：如果某内核希望在 Multiboot 1 头部额外启用 `bit 2`（请求视频模式信息，即 `FLAGS = 0x00000007`），且 `MAGIC = 0x1BADB002`，求 `CHECKSUM` 的精确十六进制值并验证同余式。

<details>
<summary>参考答案与解题思路</summary>

计算 $\text{MAGIC} + \text{FLAGS}$：

$$
\text{0x1BADB002} + \text{0x00000007} = \text{0x1BADB009}
$$

取其 32 位二补码相反数（逐位取反加 1）：

$$
\begin{aligned}
\sim(\text{0x1BADB009}) &= \text{0xE4524FF6} \\
\text{CHECKSUM} &= \text{0xE4524FF6} + 1 = \text{0xE4524FF7}
\end{aligned}
$$

验证：`0x1BADB002 + 0x00000007 + 0xE4524FF7 = 0x100000000 ≡ 0 (mod 2^32)`。在汇编里直接写 `.set CHECKSUM, -(MAGIC + FLAGS)` 也能得到同一结果。

</details>

3. **手动编码 GDT 描述符**：已知 32 位内核用户数据段（GDT[4]）满足 `Base = 0x00000000`, `Limit = 0xFFFFF`, `Access = 0xF2`, `Flags = 0xC`。请写出它的 64 位十六进制值，以及在内存按小端序排布的 8 个字节；并解释为什么它对应的段选择子必须是 `0x23` 而非 `0x20`。

<details>
<summary>参考答案与解题思路</summary>

逐字段填入图 1-2：

- `Base[31:24] = 0x00`（bits 63..56）
- `Flags = 0xC`（bits 55..52），`Limit[19:16] = 0xF`（bits 51..48），合为一字节 `0xCF`
- `Access = 0xF2 = 1111_0010`（P=1, DPL=3, S=1, 可读写数据段，bits 47..40）
- `Base[23:16] = 0x00`（bits 39..32）
- `Base[15:0] = 0x0000`（bits 31..16）
- `Limit[15:0] = 0xFFFF`（bits 15..0）

因此 64 位十六进制值为 `0x00CFF2000000FFFF`。x86 为小端序，从低地址字节 0 到字节 7 依次为：`FF FF 00 00 00 F2 CF 00`。

选择子公式为 $(\text{Index} \ll 3) \mid (\text{TI} \ll 2) \mid \text{RPL}$。Index = 4、TI = 0 时基值为 `0x20`；因为这是供 Ring 3 使用的段，当用户态执行 `iret` 或加载 `SS` 时，CPU 要求 `RPL == 3`（与新 `CPL` 一致），故必须写成 `0x20 | 3 = 0x23`。

</details>

4. **`.bss` 不占磁盘空间的工程分析**：假如我们在 `entry.S` 中将内核引导栈的大小从 `16 KB` 改为 `4 MB`（仍在 `.bss` 段内），编译出的 `kernel.bin` 文件大小会增长 4 MB 吗？如果不会，GRUB 是怎么处理这 4 MB 空间的？

<details>
<summary>参考答案与解题思路</summary>

不会增长 4 MB，文件大小几乎保持不变。因为 `.bss` 段的 ELF 属性是 `SHT_NOBITS`，只在 Program Header（`PT_LOAD`）中令 `p_memsz` 比 `p_filesz` 大出 `4 MB`，磁盘文件里并不真正保存 4 MB 的零字节。

GRUB 根据 ELF `PT_LOAD` 段加载内核时，先从磁盘拷贝 `p_filesz` 字节到 `p_paddr`，再把紧随其后的 `p_memsz - p_filesz`（即整个 `.bss` 区）用 `0` 填充清零，因此内核镜像加载到内存后依然拥有完整的 4 MB 全零栈空间。若你把同样的数组写成 `char buf[4*1024*1024] = {1};`，它就会落入 `.data` 段并使 `kernel.bin` 暴增 4 MB。

</details>
