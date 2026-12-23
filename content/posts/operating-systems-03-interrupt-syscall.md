---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 3
series_title: 操作系统
tags: [操作系统, 中断, 系统调用]
title: 操作系统 03 · 中断、异常、IDT 与系统调用机制
summary: 剖析 x86 特权级三件套、IDT 门描述符与 trapframe 压栈现场，配置 8259A/PIT 时钟中断并对比 int 0x80 与 x86-64 快速 syscall/sysret 机制。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 准确区分外部中断（Interrupt）、CPU 异常（Exception：Fault/Trap/Abort）与系统调用（Syscall），并运用特权级三件套（CPL/DPL/RPL）判定某次跨门跳转是否触发 `#GP`。
- 逐位拆解 8 字节 IDT 门描述符（中断门 `0x8E` vs 陷阱门 `0x8F` vs 用户软中断门 `0xEE`），并精确计算同特权级与跨特权级硬件压栈的 `trapframe` 字节数与内存偏移。
- 说明 8259A PIC 为何必须将 IRQ0–15 重映射至向量 `32–47`，计算 PIT 8254 分频器初值，并解释“中断里发生上下文切换时为何必须提前发送 EOI”。
- 对比传统 `int 0x80` 与 x86-64 `syscall`/`sysret` 的硬件执行路径、延迟代价与 MSR 配置，写出带参数校验的 C 系统调用分派表。
- 解释中断上半部（Top Half）与下半部（Bottom Half：softirq/tasklet/workqueue）的职责拆分与工程权衡。

**前置知识**：已掌握 [第 1 章](operating-systems-01-boot-protected-mode.md) 的 GDT 与段选择子、[第 2 章](operating-systems-02-process-threads.md) 的双栈模型与 `ctx_switch`；了解基本位操作与 `outb`/`inb` 端口 I/O。

## 特权级三件套与 IDT 门描述符

### 中断、异常与系统调用的分类

操作系统平时“躺”在内存里不动，驱动它醒来接管 CPU 的唯一机制是**中断与异常**。按触发源和同步性可分为三类：

| 类别 | 触发源 | 同步/异步 | 返回后 `EIP` 指向 | 典型例子 |
| --- | --- | --- | --- | --- |
| **外部硬件中断** | 芯片引脚（PIC/APIC） | 异步 | 被打断指令的下一条 | PIT 时钟（IRQ0）、键盘（IRQ1）、网卡 |
| **异常：Fault（故障）** | 当前指令执行出错 | 同步 | **出错指令本身**（修复后重试） | 缺页 `#PF`（14）、除零 `#DE`（0） |
| **异常：Trap（陷阱）** | 指令有意触发 | 同步 | 下一条指令 | 断点 `int 3`（3）、系统调用 `int 0x80` |
| **异常：Abort（终止）** | 严重硬件/内核故障 | 同步 | 不可恢复，直接停机 | 双重错误 `#DF`（8）、机器检查 `#MC` |

### CPL、DPL 与 RPL 特权级判定公式

x86 将代码和数据隔离在 Ring 0（内核）到 Ring 3（用户）四个特权级中，每次跨段访问或触发中断都要接受三元组检查：

- **CPL（Current Privilege Level）**：当前特权级，存于 `CS` 低 2 位（内核为 `0`，用户为 `3`）。
- **DPL（Descriptor Privilege Level）**：目标段或门描述符中写死的门槛权限。
- **RPL（Requested Privilege Level）**：段选择子低 2 位携带的请求权限。

两条铁律决定是否放行（否则硬件抛出 `#GP` 通用保护异常）：

$$
\begin{aligned}
\text{访问数据段：}\quad &\max(\text{CPL}, \text{RPL}) \le \text{DPL}_{\text{段}} \\
\text{软件指令 }\texttt{int n}\text{ 调用门：}\quad &\text{CPL} \le \text{DPL}_{\text{门}}
\end{aligned}
$$

这就是为什么系统调用门 **IDT[128]** 必须设为 `DPL = 3`（access = `0xEE`）：用户态 `CPL = 3` 才能 `int 0x80` 敲开内核大门；而硬件 IRQ 与异常门全部设为 `DPL = 0`（`0x8E`），防止恶意用户程序伪造 `int 32` 假冒时钟中断（硬件外部中断本身不受 `CPL <= DPL` 限制）。

### IDT 8 字节门描述符布局

**中断描述符表（IDT）**最多包含 `256` 个表项，由 `IDTR` 寄存器指向（经 `lidt` 加载）。每个表项 8 字节：

- `bytes [1:0]`：处理函数地址低 16 位（`off_low`）
- `bytes [3:2]`：目标代码段选择子（内核为 `0x08`）
- `byte [4]`：保留恒为 `0`
- `byte [5]`：属性字节 `access = [P:1][DPL:2][0:1][Type:4]`
  - **`0x8E`** = `1_00_0_1110_2`：存在、`DPL=0`、**32 位中断门（`0xE`）**——进入时 CPU **自动清零 `IF` 关中断**，适合硬件中断和异常以保持现场干净。
  - **`0x8F`** = `1_00_0_1111_2`：存在、`DPL=0`、**32 位陷阱门（`0xF`）**——不自动关 `IF`（xv6 系统调用采用 `DPL=3` 陷阱门 `0xEF`，os-tutorial 采用 `0xEE` 中断门）。
  - **`0xEE`** = `1_11_0_1110_2`：存在、`DPL=3`、中断门，允许 Ring 3 通过 `int 0x80` 调用。
- `bytes [7:6]`：处理函数地址高 16 位（`off_high`）

## 中断完整链路与 `trapframe` 内存布局

图 3-1 串联了从外设拉高 IRQ 线或用户态执行 `int 0x80`，到进入 C 语言处理器的完整控制流。

```svg
<!-- caption: 图 3-1：外部硬件中断（经 8259A/APIC）与 Ring 3 系统调用（经 TSS.esp0）进入 IDT 与 C 处理器的完整路径 -->
<svg viewBox="0 0 760 226" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar3" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ar3g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="226" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">中断与系统调用双路径进入内核机制</text>

  <!-- Hardware IRQ path -->
  <rect x="20" y="48" width="114" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="77" y="72" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">外设 (PIT/键盘)</text>
  <text x="77" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">拉高 IRQ0 / IRQ1</text>

  <line x1="134" y1="77" x2="158" y2="77" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar3)"/>

  <rect x="162" y="48" width="118" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="221" y="72" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">8259A / APIC</text>
  <text x="221" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">重映射 → 向量 32+</text>

  <!-- Syscall path -->
  <rect x="20" y="132" width="114" height="58" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="77" y="156" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">用户态 (Ring 3)</text>
  <text x="77" y="174" text-anchor="middle" font-size="10" fill="var(--svg-muted)">执行 int 0x80</text>

  <line x1="134" y1="161" x2="158" y2="161" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#ar3g)"/>

  <rect x="162" y="132" width="118" height="58" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="221" y="156" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">TSS.esp0 / ss0</text>
  <text x="221" y="174" text-anchor="middle" font-size="10" fill="var(--svg-muted)">切换 Ring 0 内核栈</text>

  <!-- Merge into CPU + IDT -->
  <line x1="280" y1="77" x2="314" y2="105" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar3)"/>
  <line x1="280" y1="161" x2="314" y2="132" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#ar3g)"/>

  <rect x="318" y="66" width="134" height="106" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="385" y="92" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">CPU 查 IDT[vec]</text>
  <text x="385" y="112" text-anchor="middle" font-size="10" fill="var(--svg-muted)">检 DPL / 关 IF</text>
  <text x="385" y="128" text-anchor="middle" font-size="10" fill="var(--svg-muted)">压 ss/esp/eflags</text>
  <text x="385" y="144" text-anchor="middle" font-size="10" fill="var(--svg-muted)">压 cs/eip/(err)</text>
  <text x="385" y="160" text-anchor="middle" font-size="10" fill="var(--svg-accent)">跳汇编桩 isr.S</text>

  <line x1="452" y1="119" x2="478" y2="119" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar3)"/>

  <rect x="482" y="66" width="118" height="106" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="541" y="96" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">common_entry</text>
  <text x="541" y="118" text-anchor="middle" font-size="10" fill="var(--svg-muted)">压 ds/es/fs/gs</text>
  <text x="541" y="136" text-anchor="middle" font-size="10" fill="var(--svg-muted)">pushal 保存 GPR</text>
  <text x="541" y="154" text-anchor="middle" font-size="10" fill="var(--svg-teal)">push %esp 传参</text>

  <line x1="600" y1="119" x2="626" y2="119" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar3)"/>

  <rect x="630" y="66" width="110" height="106" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="685" y="96" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">C 处理器</text>
  <text x="685" y="118" text-anchor="middle" font-size="10" fill="var(--svg-muted)">irq_handler</text>
  <text x="685" y="134" text-anchor="middle" font-size="10" fill="var(--svg-muted)">isr_handler</text>
  <text x="685" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">syscall_handler</text>

  <!-- Return note -->
  <path d="M 685 172 L 685 204 L 385 204 L 385 175" fill="none" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4 3" marker-end="url(#ar3)"/>
  <text x="535" y="198" text-anchor="middle" font-size="10" fill="var(--svg-muted)">popal → 恢复段寄存器 → add $8, %esp → iret 原子返回</text>
</svg>
```

### TSS 的现代职责与 `trapframe` 字节偏移陷阱

在 x86 硬件中，用户态（Ring 3）触发中断或 `int 0x80` 时，CPU 需要切回内核态，但**此时它不知道当前进程的内核栈在哪里**。它必须查询 `TR` 寄存器（由 `ltr` 加载）指向的 **TSS（Task State Segment）**，取出 `tss.ss0` 和 `tss.esp0` 并切换过去。现代 OS 早已弃用 TSS 做硬件任务切换，TSS 的全部核心价值就只剩下提供 `esp0`（x86-64 下为 `RSP0` 与 `IST`）。

硬件与汇编桩先后压栈的顺序**必须**和 C 语言 `struct regs`（又称 `trapframe`）的定义严丝合缝。下面展示精确到字节偏移的完整内存布局（低地址在左/顶，高地址在右/底）：

- **CPU 硬件自动压栈**：
  - **跨特权级**（Ring 3 → Ring 0）：压入 `user_ss`, `user_esp`, `eflags`, `cs`, `eip`（共 **20 字节**）。
  - **同特权级**（Ring 0 → Ring 0）：仅压入 `eflags`, `cs`, `eip`（共 **12 字节**，不切栈）。
  - **特定异常附带错误码**（如 `#DF`(8), `#TS`(10), `#NP`(11), `#SS`(12), `#GP`(13), `#PF`(14), `#AC`(17)）：再多压 **4 字节** `err`。因此无错误码的桩必须在汇编里手动 `pushl $0` 凑齐结构！
- **汇编公共入口 `common_entry`**：先逐个压入 `ds, es, fs, gs`（16 字节），再执行一条 `pushal`（32 字节，按 `eax, ecx, edx, ebx, esp, ebp, esi, edi` 顺序压栈，所以 **`edi` 处于最低地址**）。

> [!WARNING]
> **真实内核踩坑实录**：参考 `os-tutorial` 在第 4–7 章曾将 `struct regs` 顶部写成了 `gs, fs, es, ds` 在前、`edi..eax` 在后，但 `isr.S` 实际上是**先压段寄存器、再 `pushal`**！由于栈向下增长，后压入的 `pushal` 块反而位于更低地址，导致异常蓝屏打印出来的寄存器值整整错位了 16 字节。写好 `struct regs` 后，务必对着汇编的压栈反序核对每一个字段偏移。

```svg
<!-- caption: 图 3-2：跨特权级中断时内核栈上 struct regs (trapframe) 的精确内存布局（共 76 字节，低地址→高地址） -->
<svg viewBox="0 0 760 222" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="222" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">struct regs（trapframe）精确内存布局：低地址 (%esp) → 高地址 (tss.esp0)</text>

  <!-- Direction label -->
  <text x="26" y="64" font-size="11" font-weight="700" fill="var(--svg-accent)">低地址 ←</text>
  <text x="734" y="64" text-anchor="end" font-size="11" font-weight="700" fill="var(--svg-rose)">→ 高地址（先压栈）</text>

  <!-- Block 1: pushal (32B) -->
  <rect x="26" y="76" width="234" height="72" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="143" y="98" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">pushal 通用寄存器（32 B）</text>
  <text x="143" y="118" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">edi | esi | ebp | esp | ebx | edx | ecx | eax</text>
  <text x="143" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">偏移 0 .. 28（eax 在 +28）</text>

  <!-- Block 2: seg regs (16B) -->
  <rect x="266" y="76" width="144" height="72" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="338" y="98" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">段寄存器（16 B）</text>
  <text x="338" y="118" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">gs | fs | es | ds</text>
  <text x="338" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">偏移 32 .. 44</text>

  <!-- Block 3: header (8B) -->
  <rect x="416" y="76" width="106" height="72" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="469" y="98" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">桩头区（8 B）</text>
  <text x="469" y="118" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">int_no | err</text>
  <text x="469" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">偏移 48 .. 52</text>

  <!-- Block 4: CPU pushed (20B) -->
  <rect x="528" y="76" width="206" height="72" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="631" y="98" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">CPU 硬件自动压栈（20 B）</text>
  <text x="631" y="118" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">eip | cs | eflags | user_esp | user_ss</text>
  <text x="631" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">偏移 56 .. 72（Ring0→0 无后两项）</text>

  <!-- Brackets indicating pusher -->
  <line x1="26" y1="164" x2="410" y2="164" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="218" y="182" text-anchor="middle" font-size="11" fill="var(--svg-ink)">common_entry 压入（48 B）</text>

  <line x1="416" y1="164" x2="522" y2="164" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="469" y="182" text-anchor="middle" font-size="11" fill="var(--svg-ink)">ISR 宏桩</text>

  <line x1="528" y1="164" x2="734" y2="164" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="631" y="182" text-anchor="middle" font-size="11" fill="var(--svg-ink)">硬件自动（iret 弹出）</text>

  <text x="380" y="206" text-anchor="middle" font-size="11" fill="var(--svg-muted)">返回前必须执行 addl $8, %esp 跳过 int_no 与 err，使 %esp 精确对齐 eip 供 iret 恢复</text>
</svg>
```

## 8259A PIC 重映射、APIC 与 PIT 时钟中断

### 为什么必须重映射 8259A PIC？

PC 兼容机默认配备两片级联的 **8259A 可编程中断控制器（PIC）**（主片端口 `0x20/0x21` 管 IRQ0–7，从片端口 `0xA0/0xA1` 挂在主片 IRQ2 上管 IRQ8–15）。开机后 BIOS 沿用 8086 时代习惯，把主片 IRQ0 映射到**中断向量 8**——但在保护模式下，向量 **`0–31` 已被 CPU 保留给异常**，其中 8 号恰好是致命的 `#DF` 双重错误！若不重映射，系统每隔 10 ms 响一次时钟都会被内核误判成双重错误。

通过四步初始化命令字（ICW1–ICW4），我们把主片 `IRQ0–7` 重映射到 `32–39`（`0x20`），从片 `IRQ8–15` 重映射到 `40–47`（`0x28`），最后写中断屏蔽字（`1=屏蔽`）：`0xFC = 1111_1100_2` 只放行 IRQ0（时钟）与 IRQ1（键盘）。

> [!NOTE]
> **从 8259A 到 APIC**：现代多核服务器不再使用单核瓶颈的 8259A，而是使用 **Local APIC**（每核内置，负责本地时钟、IPI 核间中断与接收分发）配合 **I/O APIC**（负责把外设中断精准路由到指定 CPU 核心），并通过禁用 8259A 避免冲突。但其“向量号重映射 + EOI 确认”的抽象完全一致。

深入多核工程再看一步，**Local APIC** 除替代 8259A 收发设备中断外，还承担着多核操作系统的两项关键职能：
1. **每核独立高精度定时器（LAPIC Timer）**：摆脱老式 PIT 全局共享频率受限于 1.193 MHz 的精度瓶颈，并支持按需 `TSC-Deadline` 无滴答（Tickless / `NO_HZ`）模式——当某核空闲睡眠时彻底停掉时钟中断以极大省电。
2. **核间中断（IPI, Inter-Processor Interrupt）**：向目标核或所有其他核写入 ICR 寄存器发出异步中断。后续第 4 章的“多核负载均衡抢占唤醒（`RESCHEDULE_IPI`）”以及第 6 章的“多核页表撤销同步（`TLB Shootdown IPI`）”全靠它跨核传话。

### PIT 8254 时钟分频计算与 EOI 死锁实录

**8254 PIT（可编程间隔定时器）**采用历史经典的 NTSC 彩色副载波三分频基准时钟 $f_{\text{base}} = 1{,}193{,}182\text{ Hz}$。控制字 `0x34 = 00_11_010_0_2` 表示通道 0、先写低字节再写高字节、模式 2（周期性脉冲自动重装）、二进制计数。若目标中断频率为 $f = 100\text{ Hz}$（每 $10\text{ ms}$ 触发一次调度检查），则 16 位分频初值为：

$$
D = \left\lfloor \frac{1{,}193{,}182}{100} \right\rfloor = 11{,}931
$$

实际产生的频率为 $\frac{1{,}193{,}182}{11{,}931} \approx 100.00686\text{ Hz}$，相对误差仅 $0.0069\%$（每运行一天仅快约 5.9 秒）。

还记得 [第 2 章](operating-systems-02-process-threads.md) 的调度器吗？这里藏着另一个教科书级真实死锁 Bug：**如果在 `irq_handler()` 返回之后才向 PIC 发送 `EOI (0x20)`**，一旦 `pit_irq()` 内部调用了 `yield() → ctx_switch()` 切换到另一个线程，旧线程的 `irq_handler()` 返回路径就被无限期挂起！PIC 的在服役寄存器（ISR）未清零，认为 IRQ0 还没处理完，**从此扣住一切后续时钟中断**，整个系统彻底卡死。因为进入中断门时 `IF = 0` 不会重入，正确做法是**在调用注册的 `irq_handlers[irq]` 之前先发 EOI**！

## `int 0x80` vs 快速 `syscall`/`sysret` 与下半部

### 传统软中断的开销与 x86-64 `syscall` 演化

在 32 位教学内核里，`int 0x80` 简洁清晰，但在高频系统调用（如 `getpid`、短 `read`/`write`）下很慢：CPU 必须查 IDT 表、检段描述符权限、读 TSS 切换栈、压入 5 个寄存器并刷新流水线（在现代 Intel/AMD 处理器上约需 **150–300+ 时钟周期**）。

因此，Intel 在 32 位引入 `sysenter`/`sysexit`，AMD 与 Intel 在 64 位长模式下统一采用 **`syscall`/`sysret`**：

| 对比维度 | 32 位 `int 0x80` | x86-64 `syscall` / `sysret` |
| --- | --- | --- |
| 入口定位方式 | 访存查 `IDT[128]` 门描述符 | 直接读 MSR 寄存器 **`IA32_LSTAR`**（零访存查表） |
| 段选择子来源 | 查 GDT 描述符并做特权检查 | 硬编码偏移，读 **`IA32_STAR`** 毫秒级直装 |
| `EFLAGS` 屏蔽 | 仅中断门自动清 `IF` | 由 **`IA32_FMASK`** 任意位掩码自动清零 |
| 返回地址保存 | 自动压内核栈 `eip/cs/eflags` | 直接写入寄存器 **`RCX` (`RIP`)** 与 **`R11` (`RFLAGS`)** |
| **是否自动换栈** | **是（读 `TSS.esp0`）** | **否！** 内核入口第一行需执行 `swapgs` 并手动切换 `RSP` |
| 典型单次往返开销 | ~200+ 周期（含 Meltdown/KPTI 更高） | ~60–120 周期（KPTI 下仍需切页表） |

Linux x86-64 ABI 约定：`rax` 放系统调用号，前 6 个参数依次放在 **`rdi, rsi, rdx, r10, r8, r9`**（注意第 4 个参数用 `r10` 而非函数调用的 `rcx`，因为 `syscall` 指令自身占用了 `rcx` 保存返回地址！）。

### 深入本质：`syscall` 入口的 `swapgs` 契约与 Meltdown/KPTI 双页表

在 x86-64 上，`syscall` 虽然省掉了查 IDT 与 GDT 的开销，但它**刻意不替内核切换栈指针 `%rsp`**，这就带来了一个极其微妙的安全难题：刚进入 `entry_SYSCALL_64` 的瞬间，CPU 虽然已经处于 Ring 0，但 `%rsp` 仍指向用户态伪造的任意地址，内核连一个安全用来暂存寄存器的临时变量位置都没有！

x86-64 的优雅解法是 **`swapgs` 指令**：在 Ring 3 下，`GS.base` 指向用户线程本地存储（TLS）；而内核预先把本 CPU 核心专属数据结构 `per_cpu`（里面存着当前进程内核栈顶 `tss_sp0`）的物理/虚拟基址写进 MSR 寄存器 **`IA32_KERNEL_GS_BASE`**。于是 `entry_SYSCALL_64` 的第一条指令执行 `swapgs`，原子互换两个基址寄存器，紧接着就能用 `%gs:offset` 暂存用户 `%rsp` 并换入真正的内核栈！

更进一步，2018 年曝光的 **Meltdown（熔断）硬件侧信道漏洞**揭示了现代乱序执行 CPU 在用户态投机读内核地址时虽会最终触发 `#PF` 回滚，却会在 L1 Cache 里留下时间痕迹泄露内核秘密。为此 Linux 部署了 **KPTI（Kernel Page-Table Isolation）**：为每个进程维护**影子双页表**——用户态运行在只映射了极小内核跳板桩（`trampoline`）的精简页表里，真正进入 `syscall` 或中断入口后再立刻切换 `CR3` 到完整内核页表。代价是每次系统调用多付约 100–300 个时钟周期的开销（若硬件带 PCID 则大幅减轻）。

### 安全边界与中断上半部 / 下半部

系统调用分派表绝不能无条件信任用户传入的指针：如果用户传了一个内核地址 `0xC0000000` 给 `sys_write(1, ptr, 100)`，内核若直接解引用读取，就能把内核密码或私钥泄露到用户屏幕。生产级内核必须检查 `[buf, buf + len)` 全部位于合法用户空间范围并借助 `copy_from_user` 配合缺页异常表捕获非法地址（返回 `-EFAULT`）。

另一方面，当网卡每秒涌入几十万个数据包时，如果把协议栈解析和 TCP 校验和全塞在关中断的硬件 ISR 里，鼠标会卡顿、时钟会丢拍。Linux 将中断处理拆分为两半：
- **上半部（Top Half / HardIRQ）**：在关中断状态下极速完成，只做“应答硬件、拷出状态字节、发送 EOI、标记待办位图”，耗时通常在微秒级。
- **下半部（Bottom Half）**：在开中断后延迟执行耗时逻辑——包括运行在软中断上下文且禁止休眠的 **softirq**（如网络 `NET_RX_SOFTIRQ`）和 **tasklet**，以及作为内核线程调度、**允许睡眠与加互斥锁**的 **workqueue（工作队列）**。

下表总结了三种下半部机制的工程选型差异：

| 机制 | 执行上下文 | 能否休眠/加 Mutex | 同类型多核并发 | 典型内核用途 |
| --- | --- | --- | --- | --- |
| **`softirq`** | 软中断上下文 | **否** | 允许（需自旋锁） | 网卡收发包（NAPI）、块设备完成回调 |
| **`tasklet`** | 基于 softirq | **否** | **同一 tasklet 串行** | 早期字符/外设驱动延迟处理 |
| **`workqueue`** | 普通内核线程 | **是** | 支持线程池并发 | 文件系统元数据刷盘、USB 热插拔枚举 |

## 完整可运行代码：`isr.S`、`idt.c`、`pit.c` 与系统调用表

下面给出参考 32 位内核（配合第 1 章 `gdt.c` 与 `x86.h`）可直接汇编链接的完整核心模块，涵盖宏生成异常桩、先 EOI 防死锁、`struct regs` 精确对齐、`int 0x80` 系统调用分派表。

```asm
/* kernel/isr.S —— 异常 0-31、IRQ 32-47 与 int 0x80 统一汇编入口 */
.macro ISR_NOERR num
.global isr\num
isr\num:
    pushl $0                  /* 手动补齐伪错误码，与硬件压错误码异常对齐 */
    pushl $\num
    jmp common_entry
.endm

.macro ISR_ERR num
.global isr\num
isr\num:
    /* CPU 已自动压入错误码，此处直接压入中断号 */
    pushl $\num
    jmp common_entry
.endm

.macro IRQ_STUB irq vec
.global irq\vec
irq\vec:
    pushl $\irq               /* 复用 err 槽存放 irq 编号 (0..15) */
    pushl $\vec
    jmp common_entry
.endm

ISR_NOERR 0                   /* #DE 除零 */
ISR_NOERR 3                   /* #BP 断点 */
ISR_ERR   8                   /* #DF 双重错误（带错误码） */
ISR_ERR   13                  /* #GP 通用保护（带错误码） */
ISR_ERR   14                  /* #PF 页错误（带错误码，CR2 存出错地址） */
ISR_NOERR 128                 /* int 0x80 系统调用软中断 */
IRQ_STUB  0 32                /* PIT 时钟中断 */
IRQ_STUB  1 33                /* PS/2 键盘中断 */

.extern interrupt_dispatch
common_entry:
    /* 1. 先压段寄存器（高地址），再执行 pushal（低地址），与 struct regs 严格一致 */
    pushl %ds
    pushl %es
    pushl %fs
    pushl %gs
    pushal

    /* 2. 切入内核数据段 0x10，防止用户态伪造 DS/ES */
    movw $0x10, %ax
    movw %ax, %ds
    movw %ax, %es
    movw %ax, %fs
    movw %ax, %gs

    /* 3. 把当前栈顶指针作为 struct regs *r 传给 C 统一分派器 */
    pushl %esp
    call interrupt_dispatch
    addl $4, %esp

    /* 4. 逆序恢复现场，跳过 int_no 与 err（8B），执行 iret 原子返还控制流 */
    popal
    popl %gs
    popl %fs
    popl %es
    popl %ds
    addl $8, %esp
    iret
```

```c
/* kernel/idt_syscall.c —— IDT 初始化、8259A 重映射、PIT、先 EOI 与系统调用表 */
#include "types.h"
#include "x86.h"

struct regs {
    /* 必须严格对应 isr.S 压栈反序（低地址 → 高地址） */
    uint32_t edi, esi, ebp, esp, ebx, edx, ecx, eax;  /* 0..28 */
    uint32_t gs, fs, es, ds;                          /* 32..44 */
    uint32_t int_no, err;                             /* 48..52 */
    uint32_t eip, cs, eflags, user_esp, user_ss;      /* 56..72 */
} __attribute__((packed));

struct idt_entry {
    uint16_t off_low;
    uint16_t sel;
    uint8_t  zero;
    uint8_t  access;
    uint16_t off_high;
} __attribute__((packed));

struct idt_ptr {
    uint16_t limit;
    uint32_t base;
} __attribute__((packed));

static struct idt_entry idt[256];
static struct idt_ptr   idtr;
static void (*irq_handlers[16])(struct regs *);
volatile uint32_t ticks = 0;

extern void isr0(void), isr3(void), isr8(void), isr13(void), isr14(void), isr128(void);
extern void irq32(void), irq33(void);
extern void serial_puts(const char *s);
extern void serial_hex32(uint32_t v);
extern int  sys_write(uint32_t fd, uint32_t buf, uint32_t len);
extern int  sys_getpid(uint32_t a, uint32_t b, uint32_t c);

static void idt_set_gate(int vec, uint32_t fn, uint16_t sel, uint8_t access) {
    idt[vec].off_low  = fn & 0xFFFF;
    idt[vec].sel      = sel;
    idt[vec].zero     = 0;
    idt[vec].access   = access;
    idt[vec].off_high = (fn >> 16) & 0xFFFF;
}

static void pic_remap(void) {
    outb(0x20, 0x11); outb(0xA0, 0x11);   /* ICW1: 边沿触发 + 级联 */
    outb(0x21, 0x20); outb(0xA1, 0x28);   /* ICW2: 主片 32..39，从片 40..47 */
    outb(0x21, 0x04); outb(0xA1, 0x02);   /* ICW3: 从片接入主片 IRQ2 */
    outb(0x21, 0x01); outb(0xA1, 0x01);   /* ICW4: 8086 模式 */
    outb(0x21, 0xFC); outb(0xA1, 0xFF);   /* OCW1: 仅放行 IRQ0(时钟) 与 IRQ1(键盘) */
}

static void pit_irq(struct regs *r) {
    (void)r;
    ticks++;
    /* 抢占式调度入口：if (ticks % 1 == 0) yield(); */
}

void pit_init(uint32_t hz) {
    uint32_t divisor = 1193182U / hz;
    outb(0x43, 0x34);                      /* 通道 0, 低/高字节, 模式 2 */
    outb(0x40, divisor & 0xFF);
    outb(0x40, (divisor >> 8) & 0xFF);
    irq_handlers[0] = pit_irq;
}

/* 系统调用分派表：下标即系统调用号，返回结果写回 r->eax */
typedef int (*syscall_fn)(uint32_t, uint32_t, uint32_t);
#define MAX_SYSCALL 12
static syscall_fn syscall_table[MAX_SYSCALL] = {
    [1]  = sys_write,
    [10] = sys_getpid,
};

/* 基础用户指针边界检查（真实 OS 需结合页表 U/S 位与缺页捕获） */
static int is_valid_user_buf(uint32_t addr, uint32_t len) {
    if (len == 0) return 1;
    if (addr < 0x01000000U || addr + len < addr) return 0; /* 防回绕与内核区窥探 */
    if (addr + len > 0xC0000000U) return 0;
    return 1;
}

static void syscall_dispatch(struct regs *r) {
    uint32_t num = r->eax;
    if (num >= MAX_SYSCALL || !syscall_table[num]) {
        r->eax = (uint32_t)-1;
        return;
    }
    if (num == 1 && !is_valid_user_buf(r->ecx, r->edx)) {
        r->eax = (uint32_t)-14;            /* -EFAULT */
        return;
    }
    r->eax = (uint32_t)syscall_table[num](r->ebx, r->ecx, r->edx);
}

void interrupt_dispatch(struct regs *r) {
    if (r->int_no == 128) {
        syscall_dispatch(r);
        return;
    }
    if (r->int_no >= 32 && r->int_no < 48) {
        int irq = (int)r->err;
        /* ★ 关键工程铁律：先发 EOI 再调 handler，防止 handler 内切换导致 PIC 死锁 */
        if (irq >= 8) outb(0xA0, 0x20);
        outb(0x20, 0x20);
        if (irq_handlers[irq]) irq_handlers[irq](r);
        return;
    }
    /* 0..31: CPU 异常蓝屏现场转储 */
    serial_puts("[PANIC] exception="); serial_hex32(r->int_no);
    serial_puts(" err="); serial_hex32(r->err);
    serial_puts(" eip="); serial_hex32(r->eip);
    if (r->int_no == 14) {
        uint32_t cr2;
        asm volatile("mov %%cr2, %0" : "=r"(cr2));
        serial_puts(" cr2="); serial_hex32(cr2);
    }
    serial_puts("\n");
    for (;;) { asm volatile("cli; hlt"); }
}

void idt_init(void) {
    idt_set_gate(0,   (uint32_t)isr0,   0x08, 0x8E);
    idt_set_gate(3,   (uint32_t)isr3,   0x08, 0x8E);
    idt_set_gate(8,   (uint32_t)isr8,   0x08, 0x8E);
    idt_set_gate(13,  (uint32_t)isr13,  0x08, 0x8E);
    idt_set_gate(14,  (uint32_t)isr14,  0x08, 0x8E);
    idt_set_gate(32,  (uint32_t)irq32,  0x08, 0x8E);
    idt_set_gate(33,  (uint32_t)irq33,  0x08, 0x8E);
    idt_set_gate(128, (uint32_t)isr128, 0x08, 0xEE); /* DPL=3，放行 Ring 3 系统调用 */

    pic_remap();
    pit_init(100);
    idtr.limit = sizeof(idt) - 1;
    idtr.base  = (uint32_t)idt;
    asm volatile("lidt (%0)" : : "r"(&idtr));
    asm volatile("sti");
}
```

在内核中接入上述模块，触发一次除零测试或用户态 `int 0x80`（`eax=1, ebx=1, ecx=buf, edx=14`）时，串口预期输出如下：

```text
[ch03] IDT loaded, PIC remapped (IRQ0->32, IRQ1->33), PIT=100Hz
[ch03] ticks=10 (100ms elapsed)
[ch03] syscall write(1, "hello ring3!\n", 13) -> ret=13
[PANIC] exception=0x00000000 err=0x00000000 eip=0x0010142a
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 用户态执行 `int 0x80` 立刻触发 `#GP`（向量 13） | IDT[128] 的 `access` 错填成 `0x8E`（`DPL=0`），用户 `CPL=3 > DPL=0` | 改为 `0xEE`（中断门 `DPL=3`）或 `0xEF`（陷阱门 `DPL=3`） |
| 异常现场打印的 `eax`、`eip` 全部乱序 | `struct regs` 字段顺序与 `isr.S` 压栈反序不一致，或 `ISR_NOERR` 忘记补压 `$0` | 在编译期用 `offsetof(struct regs, eip) == 56` 断言校验；确认 `pushal` 在低地址 |
| 时钟触发几下后永久停摆、系统假死 | `EOI` 写在 `irq_handler()` 调用之后，而时钟回调里触发了 `ctx_switch` | 在调用 `irq_handlers[irq]` 之前先向主/从 PIC 发送 `0x20` EOI |
| 开中断后一碰时钟就误报双重错误 `#DF` | 未执行 `pic_remap()`，IRQ0 默认映射至向量 8 | 使用 ICW1–ICW4 将主片偏移至 `0x20`（32）、从片偏移至 `0x28`（40） |
| 系统调用返回后用户栈崩溃或重启 | 汇编返回前忘记 `addl $8, %esp` 清理 `int_no` 与 `err` | `iret` 严格要求栈顶依次为 `eip/cs/eflags`；核对所有弹出字节与压入字节完全守恒 |

## 本章小结

本章打通了硬件、用户态与内核态之间的“通信总闸”：特权级公式保证 Ring 3 只能经由 `DPL=3` 的门进入内核，TSS 的 `esp0` 负责提供安全的内核栈切换目标；`struct regs` 必须与硬件及 `isr.S` 压栈顺序严丝合缝；8259A 重映射避开了向量 `0–31`，提前发送 EOI 消除了调度器死锁；而在现代 x86-64 上，`syscall`/`sysret` 通过 MSR 寄存器与 `RCX/R11` 取代了沉重的 `int 0x80` 查表路径，并依靠上半部/下半部拆分兼顾了中断低延迟与复杂协议处理。

有了 100 Hz 时钟中断作为“心跳节拍器”，接下来在 **第 4 章** 中，我们将深入操作系统最经典的决策大脑：**CPU 调度算法、MLFQ 多级反馈队列与 Linux CFS 完全公平调度器**。

## 动手练习与思考题

1. **硬件压栈字节数计算**：当用户态（`CPL = 3`）执行一条空指针写入触发缺页异常 `#PF`（向量 14，带错误码）时，CPU 硬件本身向 `tss.esp0` 指向的内核栈压入了多少字节？依次是什么？进入 `interrupt_dispatch()` 时，指针 `r` 距离 `tss.esp0` 共有多少字节？

<details>
<summary>参考答案与解题思路</summary>

跨特权级（Ring 3 → Ring 0）且带错误码时，CPU 硬件自动压入 6 个 32 位字（共 **24 字节**），按先后顺序为：`user_ss`、`user_esp`、`eflags`、`cs`、`eip`、`err`。

随后 `isr14` 压入 `int_no`（4 B），`common_entry` 压入 `ds/es/fs/gs`（16 B）与 `pushal`（32 B），因此结构体 `struct regs` 总大小为 `24 + 4 + 16 + 32 = 76` 字节，参数指针 `r` 恰好位于 `tss.esp0 - 76`（与图 3-2 吻合）。

</details>

2. **PIT 时钟频率与误差**：如果希望内核心跳提升到 `250 Hz`（每 `4 ms` 一次中断，Linux 常见配置 `CONFIG_HZ=250`），请计算写入 PIT 端口 `0x40` 的分频初值 `divisor`（高/低字节各为多少）以及实际频率误差。

<details>
<summary>参考答案与解题思路</summary>

$$
D = \left\lfloor \frac{1{,}193{,}182}{250} \right\rfloor = 4{,}772 = \text{0x12A4}
$$

按照控制字 `0x34`（先低后高）：先向 `0x40` 写低字节 `0xA4`，再写高字节 `0x12`。实际频率：

$$
f_{\text{real}} = \frac{1{,}193{,}182}{4772} \approx 250.03814\text{ Hz}
$$

绝对误差约 $+0.038\text{ Hz}$，相对误差约 $0.0153\%$。

</details>

3. **特权级判定**：某用户态进程（`CPL = 3`）把一段指向 GDT 内核数据段（`DPL = 0`）的选择子 `0x13`（`Index=2, RPL=3`）强行装入 `%ds`，这是否允许？如果改用 `0x10`（`RPL=0`）呢？如果是内核态（`CPL = 0`）加载用户数据段 `0x23`（`DPL = 3, RPL = 3`）读写用户缓冲区呢？

<details>
<summary>参考答案与解题思路</summary>

套用数据段访问判定式 $\max(\text{CPL}, \text{RPL}) \le \text{DPL}$：
1. 用户态装 `0x13`：$\max(3, 3) = 3 \le 0$ 不成立 → **禁止**（`#GP`）。
2. 用户态装 `0x10`：$\max(3, 0) = 3 \le 0$ 不成立 → **禁止**（`#GP`，哪怕伪造 `RPL=0` 也没用）。
3. 内核态装 `0x23`：$\max(0, 3) = 3 \le 3$ 成立 → **允许**！内核可以安全地以用户特权声明（`RPL=3`）去读写 `DPL=3` 的用户段（但仍受页表 `U/S` 位与现代 SMAP 硬件防护约束）。

</details>

4. **`syscall` 参数寄存器的细节**：为什么 x86-64 Linux 系统调用约定前 4 个整数参数使用 `rdi, rsi, rdx, r10`，而普通 C 函数调用约定（System V AMD64 ABI）使用 `rdi, rsi, rdx, rcx`？

<details>
<summary>参考答案与解题思路</summary>

因为 x86-64 硬件执行 `syscall` 指令时，**会自动将用户态下一条指令地址 `RIP` 覆写进 `RCX` 寄存器**（并将 `RFLAGS` 覆写进 `R11`），供随后的 `sysret` 恢复现场。如果系统调用也用 `rcx` 传第 4 个参数，在进入内核的瞬间第 4 个参数就被硬件抹掉了，因此 Linux 内核入口和 glibc syscall 封装统一约定在发起 `syscall` 前把第 4 个参数移入 `r10`。

</details>
