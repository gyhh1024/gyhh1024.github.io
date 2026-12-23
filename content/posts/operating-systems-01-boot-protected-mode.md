---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 1
series_title: 操作系统
tags: [操作系统, 保护模式, GDT]
title: 操作系统 01 · 开机启动、Multiboot 契约与保护模式 GDT
summary: 拆解 x86 从上电复位、BIOS/UEFI、GRUB Multiboot 契约到 ELF 1 MB 加载与保护模式 GDT 描述符切换的全链路，并给出可运行的最小内核。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 完整画出 x86 机器从通电复位到执行 `kernel_main()` 的控制权交接链，说清每个阶段的执行模式、典型地址与职责边界。
- 精确验证 Multiboot 1 头部三元组满足模 $2^{32}$ 校验和为零，并解释为什么 `.multiboot` 必须位于镜像文件前 8 KB 内。
- 理解 ELF32 段结构与链接脚本将内核定位在物理地址 `0x00100000`（1 MB）的历史与硬件原因。
- 逐位拆解与手工编码 x86 保护模式 64 位段描述符（GDT Entry）与 16 位段选择子（Selector），解释 FLAT 平坦模型下段寄存器如何工作。
- 说清 `lgdt` 之后为何必须用远跳转 `ljmp` 重载代码段 `CS`，以及在进入 C 代码前设置栈指针 `%esp` 的必要性。

**前置知识**：了解 C 语言指针、结构体与位运算（`&`, `|`, `<<`, `>>`），能读懂基础的 AT&T 风格 x86 汇编指令（`movl`, `call`, `ret`, `hlt`），熟悉十六进制与二进制换算。本章代码基于 32 位 x86 教学内核（参考 `gcc -m32` + GNU `ld` + GRUB/QEMU Multiboot），并对照真实 Linux 与 xv6 的工程取舍。

## 从上电复位到 C 语言世界

### 复位向量与实模式寻址困境

当你按下电源键、主板电源稳压信号（Power Good）就绪的瞬间，CPU 硬件逻辑会把所有寄存器重置为确定的初始值，以兼容 1978 年发布的 Intel 8086。此时 CPU 处于 **16 位实模式（Real Mode）**：

- 代码段寄存器 `CS = 0xF000`，指令指针 `IP = 0xFFF0`，隐藏的段描述符基址被硬连线设为 `0xFFFF0000`。因此第一条指令的实际物理地址是 `0xFFFFFFF0`（位于 4 GB 地址空间顶部以下 16 字节，即 **Reset Vector 复位向量**），主板芯片组将这片地址路由到 ROM/Flash 固件芯片（BIOS 或 UEFI）。
- 实模式下的普通内存访问采用“段基址左移 4 位加偏移量”的拼接规则：

$$
\text{PA} = (\text{Segment} \ll 4) + \text{Offset} = 16 \times \text{Segment} + \text{Offset}
$$

其中 $\text{Segment}, \text{Offset} \in [0, \text{0xFFFF}]$。手算一下它的最大寻址上界：

$$
\text{PA}_{\max} = 16 \times \text{0xFFFF} + \text{0xFFFF} = \text{0xFFFF0} + \text{0xFFFF} = \text{0x10FFEF} \approx 1\text{ MB} + 64\text{ KB} - 16\text{ B}
$$

注意到它实际上超出了 20 根地址线能表达的 $2^{20} = 1\text{ MB}$ 上界。早期 8086 只有 20 根地址线，物理上会丢弃第 21 位（A20）发生**回卷（Wrap-around）**，`0x100000` 悄悄变成 `0x000000`。到了 80286/80386 拥有 24/32 根地址线后，为了兼容依赖回卷的老程序，主板专门增加了一个由键盘控制器等逻辑控制的 **A20 Gate** 开关——进入保护模式访问 1 MB 以上内存之前，引导器必须先打开 A20 线，否则所有奇数兆字节（1–2 MB、3–4 MB……）的地址都会出错。

### BIOS、UEFI 与引导加载器 GRUB

固件完成加电自检（POST）、内存控制器训练和基础外设枚举后，需要把接力棒交给磁盘上的操作系统引导加载器（Bootloader）：

- **传统 BIOS 路径**：按启动顺序读取磁盘第 0 扇区（512 字节的 **MBR**, Master Boot Record），检查末尾两字节是否为魔数 `0x55AA`，将其加载到物理地址 `0x7C00` 并跳转执行。在短短 446 字节的引导代码里处理分区表、FAT/ext 文件系统、A20 开启与实模式到保护模式切换，工程上极为繁琐。
- **现代 UEFI 路径**：固件原生认识 GPT 分区表与 FAT32 文件系统，直接读取 EFI 系统分区（ESP）中 `.efi` 可执行文件（如 `grubx64.efi`），省去 16 位实模式包袱，并直接把控制权移交给引导器。

在教学内核与大多数真实 Linux 发行版中，我们选择让 **GRUB**（支持 Multiboot 协议）完成磁盘读取、A20 开启以及实模式到 32 位保护模式的过渡，从而把内核工程的重心放在现代操作系统设计上。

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

## Multiboot 契约、ELF32 与 1 MB 链接布局

### Multiboot 1 头部校验和算例

GRUB 启动前并不知道磁盘上的文件是普通数据还是操作系统内核，它依靠扫描文件**前 8 KB**（8192 字节）内按 4 字节对齐的 **Multiboot 1 Header** 来识别内核。该头部最核心的是三个 32 位无符号整数：

- `MAGIC`：固定为 `0x1BADB002`，表明遵循 Multiboot 1 规范。
- `FLAGS`：请求标志位。常用 `0x00000003`（`bit0 = 1` 要求启动模块按 4 KB 页对齐；`bit1 = 1` 要求引导器在 `EBX` 指向的结构体中提供物理内存容量 `mem_lower` / `mem_upper`）。
- `CHECKSUM`：校验和，规约要求三者在 32 位无符号加法下回绕为 0：

$$
(\text{MAGIC} + \text{FLAGS} + \text{CHECKSUM}) \equiv 0 \pmod{2^{32}}
$$

即在二补码（Two's Complement）表示下：

$$
\text{CHECKSUM} = -(\text{MAGIC} + \text{FLAGS}) \bmod 2^{32}
$$

让我们代入具体数字手算一次。当 `MAGIC = 0x1BADB002`、`FLAGS = 0x00000003` 时：

$$
\begin{aligned}
\text{MAGIC} + \text{FLAGS} &= \text{0x1BADB005} \\
\sim(\text{0x1BADB005}) &= \text{0xE4524FFA} \\
\text{CHECKSUM} &= \text{0xE4524FFA} + 1 = \text{0xE4524FFB}
\end{aligned}
$$

反向验证：`0x1BADB002 + 0x00000003 + 0xE4524FFB = 0x100000000`，截断为 32 位后恰好等于 `0x00000000`。

当 GRUB 校验通过并将控制权移交给内核入口 `_start` 时，它承诺遵循如下**机器状态契约**（Multiboot 交接协议）：

1. **`EAX = 0x2BADB002`**：注意与头部魔数 `0x1BADB002` 区分，它用来向内核证明“你确实是被 Multiboot 引导器拉起来的”。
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

因此，无论 xv6、早期 Linux `bzImage` 还是我们的教学内核，都约定俗成地把链接起点放在 `. = 1M;`（`0x00100000`）。

### 实操视角：用 `objdump`、`readelf` 与 `hexdump` 验证镜像契约

在真机或 QEMU 启动前，专业内核工程师会先在宿主机上做三项静态核查，把“黑屏重启”消灭在启动前：

- **检查入口地址与 ELF 架构**：`readelf -h kernel.bin` 确认 `Class` 为 `ELF32`、`Machine` 为 `Intel 80386`，并且 `Entry point address` 落在 `0x00100000` 略后处（恰好越过 12 字节的 Multiboot 头）。
- **检查段偏移与虚拟/物理地址**：`objdump -h kernel.bin` 核实 `.text` 位于首个可加载段，`VMA` 与 `LMA` 均为 `0x00100000`，且 `.bss` 标记为 `ALLOC`（不含 `CONTENTS`）——证明它不白占磁盘空间。
- **验证 Multiboot 头在文件前 8 KB 内**：`hexdump -C -n 8192 kernel.bin | grep "02 b0 ad 1b"`（小端序排列下 `0x1BADB002` 字节顺序为 `02 b0 ad 1b`）。

补充对照一下**现代 Linux x86-64 的启动路径**：发行版内核 `vmlinuz` 并不是裸 Multiboot ELF，而是一个带自解压桩的 **`bzImage`**，由 GRUB 或 UEFI Stub 按 Linux Boot Protocol 载入内存后，依次完成自解压、建立临时恒等页表、开启 PAE 与长模式（`CR4.PAE = 1`, `IA32_EFER.LME = 1`, `CR0.PG = 1`），最后跳转到高半核虚拟地址 `start_kernel()`。尽管协议字段更多，但“固件 → 引导器传递物理内存地图 → 内核建立自有描述符与页表接管硬件”的核心思想与我们手写的最小内核完全同构。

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

- `bit[15:3]`（13 位）：**Index**，GDT（或 LDT）的数组下标，最多寻址 $2^{13} = 8192$ 个段描述符。
- `bit[2]`（1 位）：**TI**（Table Indicator），`0` 表示查 GDT，`1` 表示查 LDT（现代 OS 基本只用 GDT）。
- `bit[1:0]`（2 位）：**RPL**（Requested Privilege Level），请求特权级（`0` = 内核 Ring 0，`3` = 用户 Ring 3）。

因此内核代码段（GDT[1], RPL=0）选择子为 `(1 << 3) | 0 = 0x08`；内核数据段（GDT[2], RPL=0）为 `(2 << 3) | 0 = 0x10`；用户代码段（GDT[3], RPL=3）必须写成 `(3 << 3) | 3 = 0x1B`；用户数据段（GDT[4], RPL=3）为 `(4 << 3) | 3 = 0x23`。若遗漏 `| 3` 直接写 `0x18`，将来通过 `iret` 返回用户态时 CPU 会立刻触发 `#GP` 通用保护异常。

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

- **Access 字节 `0x9A = 1001_1010_2`**：`P = 1`（段存在）、`DPL = 00`（Ring 0 内核态）、`S = 1`（代码/数据段，非系统段 TSS）、`Type = 1010`（可执行 `E=1`、非一致代码段 `C=0`、可读 `R=1`、未访问 `A=0`）。
- **Flags 半字节 `0xC = 1100_2`**：`G = 1`（粒度为 4 KB 页）、`D/B = 1`（32 位默认操作数与地址宽度）、`L = 0`（非 64 位长模式段）、`AVL = 0`。
- **段实际字节上限**：

$$
\text{Limit}_{\text{bytes}} = (\text{0xFFFFF} + 1) \times 4096 - 1 = 2^{20} \times 2^{12} - 1 = 2^{32} - 1 = \text{0xFFFFFFFF} \text{（4 GB）}
$$

- **最终 8 字节（小端内存序）**：`FF FF 00 00 00 9A CF 00`，即 64 位整数 `0x00CF9A000000FFFF`。

同理，我们构造出现代 32 位 OS 经典的 **FLAT（平坦）模型**描述符表——所有代码/数据段都覆盖完整 `0–4 GB`，分段只保留“特权级标签”的角色，真正的内存隔离交给第 6 章的**分页机制**（xv6 与 32 位 Linux 均采用此策略）：

| 索引 | 选择子 | Base | Limit | Access | Flags | 角色说明 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | `0x00` | `0` | `0` | `0x00` | `0x0` | 空描述符（CPU 硬规定必须全零） |
| 1 | `0x08` | `0` | `0xFFFFF` | `0x9A` | `0xC` | 内核代码段（DPL=0, 可执行可读） |
| 2 | `0x10` | `0` | `0xFFFFF` | `0x92` | `0xC` | 内核数据段（DPL=0, 可读写） |
| 3 | `0x1B` | `0` | `0xFFFFF` | `0xFA` | `0xC` | 用户代码段（DPL=3, 选择子带 RPL=3） |
| 4 | `0x23` | `0` | `0xFFFFF` | `0xF2` | `0xC` | 用户数据段（DPL=3, 选择子带 RPL=3） |
| 5 | `0x28` | `&tss` | `sizeof(tss)-1` | `0x89` | `0x0` | 32 位可用 TSS（第 3 章用户态进内核取 `esp0` 用） |

### 为什么 `CR0.PE` 切换与 `lgdt` 后必须用远跳转 `ljmp`

如果你像 Linux 早期引导器那样从实模式亲自进入保护模式，需要依次执行：`cli` 关中断 → 打开 A20 → `lgdt gdtr` → 把 `CR0` 的 `bit 0`（PE 位）置 1 → 执行**远跳转 `ljmp $0x08, $flush`**。

为什么即使在 GRUB 已经开启保护模式后，重载我们自己的 GDT 仍然**不能**用 `mov %ax, %cs`，而必须使用 `ljmp`？原因有二：

1. **硬件权限与指令约束**：x86 指令集中根本不存在写入 `CS` 的 `mov` 编码，`CS` 只能随控制流转移指令（`ljmp`、`lcall`、`lret`、`iret`）同步更新，避免代码在半修改状态下从错误的段取指。
2. **隐藏描述符缓存（Shadow Register）与流水线刷新**：每次加载段选择子时，CPU 会自动查表并把该段的 `Base`、`Limit`、`Access` 缓存在不可见的内部高速寄存器里。`lgdt` 仅仅更新了 `GDTR`，并没有刷新 `CS` 的缓存，且流水线里可能还预取着按旧段译码的指令。远跳转会**清空预取队列、强制重查新的 GDT[1] 并刷新 CS 缓存**。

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

```text
[ch01] multiboot magic = 0x2badb002
[ch01] mem_upper = 129920 KB
[ch01] GDT reloaded, CS = 0x00000008
[ch01] Hello OS from kernel!
```

这里 `mem_upper = 129920 KB` 约等于 `126.875 MB`，再加上低 1 MB 与保留的 ACPI/BIOS 表区恰好凑满 `128 MB`。若没有 `-fno-stack-protector`，链接时会报 `undefined reference to '__stack_chk_fail'`；若没有 `-ffreestanding`，编译器可能把简单循环自动优化成对 libc `memset`/`memcpy` 的调用。

> [!TIP]
> **VGA 属性字节与双通道调试**：`0xB8000` 处每个屏幕单元格占 2 字节，低字节是 ASCII 码，高字节 `[7:4]` 为背景色、`[3:0]` 为前景色，`0x0F` 代表黑底亮白字。但真正做内核调试时一定要优先依赖 COM1 串口：它能被重定向到终端日志文件并支持脚本自动化回归，而屏幕一滚屏就丢失现场。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| QEMU 报错 `Error: multiboot header not found` | `.multiboot` 独立成段后被 `ld` 放在文件 8 KB 之外，或缺少 `KEEP()` 被优化丢弃 | 在 `link.ld` 中将 `KEEP(*(.multiboot))` 放在首个 `.text` 段最前；用 `objdump -h kernel.bin` 与 `hexdump -C` 确认 `02 b0 ad 1b` 出现在前 8192 字节内 |
| 刚执行 `call kernel_main` 就发生三重故障（Triple Fault）重启 | `_start` 中未初始化 `%esp`，返回地址写入随机物理地址或只读 ROM 区 | 在任何 `call`/`push` 之前先执行 `movl $stack_top, %esp` |
| `gdt_init()` 后立即崩溃或内存访问全乱 | `struct gdt_entry` 或 `struct gdt_ptr` 缺少 `__attribute__((packed))`，编译器在 `uint16_t` 与 `uint32_t` 之间插入 2 字节对齐填充 | 用 `_Static_assert(sizeof(struct gdt_entry) == 8, "")` 和 `sizeof(struct gdt_ptr) == 6` 在编译期锁死尺寸 |
| `lgdt` 后 `CS` 依然是 GRUB 的旧值，甚至后续用户态切换失败 | 仅调用 `lgdt` 没有执行远跳转，CPU 的 `CS` 隐藏描述符缓存未刷新 | 执行 `ljmp $0x08, $1f` 同时加载 `CS` 并清空预取流水线 |
| `grub_magic` 打印为随机值而非 `0x2badb002` | 进入 `_start` 后先执行了清零 `.bss` 的 C 函数或带破坏 `EAX` 的指令 | 在 `_start` 最初两条指令就 `pushl %ebx; pushl %eax` 保存交接值 |
| 多核或新 CPU 在 `lgdt` 后加载段寄存器报 `#GP` | GDT 第 0 项没有全清零，违背 x86 硬件要求 | 确保 `gdt[0]` 的 8 个字节全部为 0 |

## 本章小结

本章走完了裸机内核的“第一公里”：上电复位从 `0xFFFFFFF0` 启动固件，GRUB 校验文件前 8 KB 的 Multiboot 头并将 ELF32 镜像装入 `1 MB` 处干净内存，通过 `EAX = 0x2BADB002` 与 `EBX` 交接物理内存信息；内核在 `entry.S` 中抢在一切 C 代码之前保存交接寄存器并设立 16 KB 引导栈，随后构造 6 项 FLAT 平坦模型的 64 位 GDT 并借助 `ljmp` 完成接管，通过 VGA 与 COM1 串口打出了第一声心跳。

接下来的 **第 2 章**，我们将在这个干净的 32 位保护模式地基之上，建立进程、线程、PCB 与双栈结构，并逐行拆解上下文切换汇编 `ctx_switch` 与 `fork`/`exec`/`wait`。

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

验证：`0x1BADB002 + 0x00000007 + 0xE4524FF7 = 0x100000000 ≡ 0 (mod 2^32)`。

</details>

3. **手动编码 GDT 描述符**：已知 32 位内核用户数据段（GDT[4]）满足 `Base = 0x00000000`, `Limit = 0xFFFFF`, `Access = 0xF2`, `Flags = 0xC`。请写出它的 64 位十六进制值，以及在内存按小端序排布的 8 个字节；并解释为什么它对应的段选择子必须是 `0x23` 而非 `0x20`。

<details>
<summary>参考答案与解题思路</summary>

逐字段填入图 1-2：
- `Base[31:24] = 0x00`（bits 63..56）
- `Flags = 0xC`（bits 55..52），`Limit[19:16] = 0xF`（bits 51..48），合为一字节 `0xCF`
- `Access = 0xF2 = 1111_0010_2`（P=1, DPL=3, S=1, 可读写数据段，bits 47..40）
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
