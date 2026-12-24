---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 3
series_title: 操作系统
tags: [操作系统, 中断, 系统调用]
title: 操作系统 03 · 中断、异常、IDT 与系统调用机制
summary: 看懂中断、异常与系统调用如何穿过特权级：亲手配好中断门、时钟与系统调用分派表；线上用 strace、perf、/proc/interrupts 排查中断风暴、EOI 死锁与调用变慢。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 准确区分外部中断、CPU 异常（Fault/Trap/Abort）与系统调用，能用 CPL/DPL/RPL 判断一次跨段或跨门访问会不会触发 `#GP`。
- 读懂 8 字节 IDT 门描述符（`0x8E` 中断门、`0x8F` 陷阱门、`0xEE` 用户软中断门），说清跨特权级时硬件压了哪些字节、为什么 `struct regs` 必须和汇编压栈顺序严丝合缝。
- 解释 8259A 为什么必须重映射到向量 32–47、PIT 分频器怎么算、为什么 EOI 要在调用处理函数之前发；并能看懂 `/proc/interrupts` 与 `/proc/softirqs`。
- 对比 `int 0x80` 与 x86-64 `syscall`/`sysret` 的硬件路径，写出带用户指针校验的系统调用分派表，理解 `swapgs` 与 KPTI 的工程背景。
- 遇到「时钟中断停摆」「系统调用总返回 `EFAULT`」「`sy`/`si` 长期偏高」时，能用 `dmesg`、`strace`、`perf`、`/proc` 定位到具体环节。
- 面试被问到中断处理流程、上下半部、系统调用实现、`syscall` 为什么不换栈时，能讲清机制而非只背结论。

**前置知识**：已掌握 [第 1 章](operating-systems-01-boot-protected-mode.md) 的 GDT 与段选择子、[第 2 章](operating-systems-02-process-threads.md) 的双栈模型与 `ctx_switch`；了解基本位操作与 `outb`/`inb` 端口 I/O。没有写过中断处理程序也可以，本章会把从硬件到 C 函数的每一步串起来。

## 程序员视角：这章用在哪

只要你在 Linux 上做后端、音视频、数据库或性能优化，就绕不开本章。你在 `top` 里看到的 `sy`（内核态 CPU）和 `si`（软中断 CPU），本质就是系统调用与中断处理的开销；高并发服务里网卡每秒几十万包，中断在哪个核、软中断是否均衡、有没有触发 `soft lockup`，直接决定 P99 延迟。`strace`、`perf trace`、`/proc/interrupts`、`/proc/softirqs`、`dmesg` 这些工具，正是本章机制的可观测出口。容器安全里的 `seccomp` 白名单、eBPF 的 kprobe/tracepoint、用户态驱动与嵌入式实时中断，也都是同一套「陷入内核 → 分派 → 返回」的模型。

很多性能问题最后都能归到两类：**系统调用太频繁**（比如每次循环都 `read`/`write`、日志逐行刷盘、`gettimeofday` 调太多，应该用缓冲、批量或 vDSO）和**中断/软中断处理不均衡**（网卡中断全打到 CPU0、单个核 `si` 100%、`NET_RX` 排队）。本章教你从「中断从哪来、怎么进内核、怎么返回」一路看到「怎么用命令确认」。常见对照：Linux 的 `irqdesc`/`softirq`/NAPI、xv6 的 `trap.c`/`vectors.S`、`io_uring` 与 `epoll` 如何减少系统调用次数。

面试里这是高频硬核区：中断与异常的区别、中断上下半部、系统调用如何陷入内核、`int 0x80` 和 `syscall` 的差异、`syscall` 参数寄存器、缺页异常、`copy_from_user` 为什么不能直接解引用。可以先把 8259A 的 ICW 时序、APIC 寄存器布局、Meltdown 论文的微架构细节、KPTI 的页表切换汇编跳过；先建立「向量 → 门 → 压栈 → 分派 → 返回」的主干，需要时再钻。

- **真实场景**：网络/存储高性能服务、容器 seccomp、eBPF 观测、实时/嵌入式中断、驱动开发。
- **常用命令**：`dmesg -T`、`cat /proc/interrupts`、`cat /proc/softirqs`、`strace -c -T`、`perf trace -s`、`perf stat`、`mpstat -P ALL`。
- **开源对照**：Linux `arch/x86/entry/`、`kernel/softirq.c`、xv6 `trap.c`/`vectors.S`、`/proc` 与 tracepoint 生态。
- **面试**：中断流程、上下半部、系统调用实现、`int 0x80` vs `syscall`、用户指针校验、缺页异常。
- **可以先跳过**：8259A ICW 时序细节、APIC 寄存器、Meltdown/KPTI 底层汇编、`vsyscall` 历史；遇到具体平台再查。

## 特权级三件套与 IDT 门描述符

### 中断、异常与系统调用的分类

操作系统平时「躺」在内存里不动，驱动它醒来接管 CPU 的唯一机制是**中断与异常**。按触发源和同步性可分为三类：

| 类别 | 触发源 | 同步/异步 | 返回后 `EIP` 指向 | 典型例子 |
| --- | --- | --- | --- | --- |
| **外部硬件中断** | 芯片引脚（PIC/APIC） | 异步 | 被打断指令的下一条 | PIT 时钟（IRQ0）、键盘（IRQ1）、网卡 |
| **异常：Fault（故障）** | 当前指令执行出错 | 同步 | **出错指令本身**（修复后重试） | 缺页 `#PF`（14）、除零 `#DE`（0） |
| **异常：Trap（陷阱）** | 指令有意触发 | 同步 | 下一条指令 | 断点 `int 3`（3）、系统调用 `int 0x80` |
| **异常：Abort（终止）** | 严重硬件/内核故障 | 同步 | 不可恢复，直接停机 | 双重错误 `#DF`（8）、机器检查 `#MC` |

这张表最值得记住的是 **Fault 的返回地址是出错指令本身**：缺页处理完、页表补好后，CPU 重新执行那条指令；而 Trap 和硬件中断返回后执行下一条。写驱动时如果一个指令反复触发 fault，先检查返回地址和 `CR2`，不要假设「返回就跳过了」。

### CPL、DPL 与 RPL 特权级判定

x86 将代码和数据隔离在 Ring 0（内核）到 Ring 3（用户）四个特权级中，每次跨段访问或触发中断都要接受三元组检查：

- **CPL（Current Privilege Level）**：当前特权级，存于 `CS` 低 2 位（内核为 `0`，用户为 `3`）。
- **DPL（Descriptor Privilege Level）**：目标段或门描述符中写死的门槛权限。
- **RPL（Requested Privilege Level）**：段选择子低 2 位携带的请求权限。

两条铁律决定是否放行（否则硬件抛出 `#GP` 通用保护异常）：

<details>
<summary>数学推导（可选看）：CPL、DPL、RPL 的判定式与常见取值</summary>

**1. 数据段访问**

$$
\max(\text{CPL}, \text{RPL}) \le \text{DPL}_{\text{seg}}
$$

也就是说，请求者（CPL）和选择子声称的身份（RPL）里较「特权」的那个，必须至少达到目标段的门槛。用户态 `CPL=3` 即使伪造 `RPL=0`，左边仍是 `3`，无法访问 `DPL=0` 的内核数据段。

**2. 软件 `int n` 访问门**

$$
\text{CPL} \le \text{DPL}_{\text{gate}}
$$

只有门的 DPL 足够宽松，当前特权级才能通过软件中断进入。硬件外部中断和 CPU 异常不受这一条限制，它们由硬件直接触发，才会出现「用户态也能被时钟打断并进入 `DPL=0` 的窗口」。

**3. 常见取值**

| 目标 | CPL | RPL | DPL | 结果 |
| --- | --- | --- | --- | --- |
| 用户态加载内核数据段 `0x10` | 3 | 0 | 0 | 拒绝（`max(3,0)=3 > 0`） |
| 用户态加载带 RPL 的内核数据段 `0x13` | 3 | 3 | 0 | 拒绝 |
| 内核态加载用户数据段 `0x23` | 0 | 3 | 3 | 允许（`max(0,3)=3 <= 3`） |
| 用户态执行 `int 0x80`（门 `0xEE`, DPL=3） | 3 | — | 3 | 允许 |
| 用户态执行 `int 0x20`（时钟门 `0x8E`, DPL=0） | 3 | — | 0 | 拒绝（`#GP`） |

</details>

主流程记住结论即可：这就是为什么系统调用门 **IDT[128]** 必须设为 `DPL = 3`（access = `0xEE`）：用户态 `CPL = 3` 才能 `int 0x80` 敲开内核大门；而硬件 IRQ 与异常门全部设为 `DPL = 0`（`0x8E`），防止恶意用户程序伪造 `int 32` 假冒时钟中断（硬件外部中断本身不受 `CPL <= DPL` 限制）。

### IDT 8 字节门描述符布局

**中断描述符表（IDT）**最多包含 `256` 个表项，由 `IDTR` 寄存器指向（经 `lidt` 加载）。每个表项 8 字节：

- `bytes [1:0]`：处理函数地址低 16 位（`off_low`）
- `bytes [3:2]`：目标代码段选择子（内核为 `0x08`）
- `byte [4]`：保留恒为 `0`
- `byte [5]`：属性字节 `access = [P:1][DPL:2][0:1][Type:4]`
  - **`0x8E`** = `1_00_0_1110`：存在、`DPL=0`、**32 位中断门（`0xE`）**——进入时 CPU **自动清零 `IF` 关中断**，适合硬件中断和异常以保持现场干净。
  - **`0x8F`** = `1_00_0_1111`：存在、`DPL=0`、**32 位陷阱门（`0xF`）**——不自动关 `IF`（xv6 系统调用采用 `DPL=3` 陷阱门 `0xEF`，os-tutorial 采用 `0xEE` 中断门）。
  - **`0xEE`** = `1_11_0_1110`：存在、`DPL=3`、中断门，允许 Ring 3 通过 `int 0x80` 调用。
- `bytes [7:6]`：处理函数地址高 16 位（`off_high`）

> [!TIP]
> **中断门和陷阱门怎么选？** 需要「进处理函数后不被同类型中断打断」就用中断门（自动关 `IF`），例如时钟、键盘；系统调用通常用陷阱门（或中断门），因为内核希望尽快处理、且后续自己会控制中断开关。xv6 的 `SETGATE(idt[T_SYSCALL], 1, ..., DPL_USER)` 第 2 个参数 `istrap=1` 就是陷阱门，最终 access 为 `0xEF`；教学代码用 `0xEE` 也完全合法，只是进内核时短暂关中断。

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

<details>
<summary>数学推导（可选看）：trapframe 的 76 字节是怎么加出来的</summary>

以「Ring 3 触发带错误码的异常（如 `#PF`）」为例，从高地址（`tss.esp0`）向低地址依次压入：

| 压入者 | 内容 | 字节数 | 最终偏移范围 |
| --- | --- | --- | --- |
| CPU | `user_ss`, `user_esp`, `eflags`, `cs`, `eip` | 20 | 56..72 |
| CPU | `err`（错误码） | 4 | 52..56 |
| ISR 桩 | `int_no` | 4 | 48..52 |
| `common_entry` | `ds`, `es`, `fs`, `gs` | 16 | 32..48 |
| `common_entry` | `pushal`：`eax` 到 `edi`（后压者地址更低） | 32 | 0..32 |
| **合计** |  | **76** | `%esp` 即 `tss.esp0 - 76` |

无错误码的异常由 `ISR_NOERR` 先 `pushl $0` 补一个伪 `err`，再 `pushl $num`；带错误码的 `ISR_ERR` 则直接 `pushl $num`。这样两条路径到 `common_entry` 时栈布局完全一致。硬件外部中断（IRQ）不压错误码，所以 IRQ 桩同样要补一个槽，并把 IRQ 号放在那里（本章 `IRQ_STUB` 正是复用 `err` 槽存 IRQ 编号）。

**返回时的字节守恒**：`popal` 恢复 32 字节，`popl %gs/%fs/%es/%ds` 恢复 16 字节，`addl $8, %esp` 跳过 `int_no` 与 `err`，此时 `%esp` 恰好指向 `eip`，`iret` 依次弹出 `eip`、`cs`、`eflags`（跨特权级还会弹出 `user_esp`、`user_ss`）。任何一处多弹或少弹，`iret` 都会把错误的值灌进 `CS/EIP` 或用户栈。

</details>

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

通过四步初始化命令字（ICW1–ICW4），我们把主片 `IRQ0–7` 重映射到 `32–39`（`0x20`），从片 `IRQ8–15` 重映射到 `40–47`（`0x28`），最后写中断屏蔽字（`1=屏蔽`）：`0xFC = 1111_1100` 只放行 IRQ0（时钟）与 IRQ1（键盘）。

> [!NOTE]
> **从 8259A 到 APIC**：现代多核服务器不再使用单核瓶颈的 8259A，而是使用 **Local APIC**（每核内置，负责本地时钟、IPI 核间中断与接收分发）配合 **I/O APIC**（负责把外设中断精准路由到指定 CPU 核心），并通过禁用 8259A 避免冲突。但其「向量号重映射 + EOI 确认」的抽象完全一致。

深入多核工程再看一步，**Local APIC** 除替代 8259A 收发设备中断外，还承担着多核操作系统的两项关键职能：

1. **每核独立高精度定时器（LAPIC Timer）**：摆脱老式 PIT 全局共享频率受限于 1.193 MHz 的精度瓶颈，并支持按需 `TSC-Deadline` 无滴答（Tickless / `NO_HZ`）模式——当某核空闲睡眠时彻底停掉时钟中断以极大省电。
2. **核间中断（IPI, Inter-Processor Interrupt）**：向目标核或所有其他核写入 ICR 寄存器发出异步中断。后续第 4 章的「多核负载均衡抢占唤醒（`RESCHEDULE_IPI`）」以及第 6 章的「多核页表撤销同步（`TLB Shootdown IPI`）」全靠它跨核传话。

### PIT 8254 时钟分频计算与 EOI 死锁实录

**8254 PIT（可编程间隔定时器）**采用历史经典的 NTSC 彩色副载波三分频基准时钟 `1193182 Hz`。控制字 `0x34 = 00_11_010_0` 表示通道 0、先写低字节再写高字节、模式 2（周期性脉冲自动重装）、二进制计数。若目标中断频率为 `100 Hz`（每 `10 ms` 触发一次调度检查），则 16 位分频初值约为 `1193182 / 100 ≈ 11931`，实际产生 `100.00686 Hz`，相对误差仅 `0.0069%`（每运行一天约快 5.9 秒）。

<details>
<summary>数学推导（可选看）：PIT 分频初值、实际频率与误差</summary>

**1. 分频初值**

8254 的计数时钟为 $f_{\text{base}} = 1{,}193{,}182\text{ Hz}$，输出频率 $f = f_{\text{base}} / D$，因此：

$$
D = \left\lfloor \frac{1{,}193{,}182}{100} \right\rfloor = 11{,}931
$$

$D$ 必须落在 1..65535 之间；`11931` 的十六进制是 `0x2E9B`，按控制字 `0x34`（先低后高）应先写 `0x9B` 再写 `0x2E`。

**2. 实际频率与误差**

$$
f_{\text{real}} = \frac{1{,}193{,}182}{11{,}931} \approx 100.00686\text{ Hz}
$$

绝对误差约 $+0.00686\text{ Hz}$，相对误差：

$$
\frac{100.00686 - 100}{100} \approx 6.86 \times 10^{-5} = 0.00686\%
$$

一天累计偏差约 $0.00686\% \times 86400\text{ s} \approx 5.9\text{ s}$。

**3. 常见 HZ 的初值**

| 目标 HZ | 分频初值 D | 十六进制 | 实际频率 | 相对误差 |
| --- | --- | --- | --- | --- |
| 100 | 11931 | `0x2E9B` | 100.0069 Hz | 0.0069% |
| 250 | 4772 | `0x12A4` | 250.0381 Hz | 0.0153% |
| 1000 | 1193 | `0x04A9` | 1000.1526 Hz | 0.0153% |

注意 PIT 的 16 位计数器和 1.193 MHz 基准决定了它**无法精确产生整数 HZ**；现代内核更多依赖 LAPIC Timer/TSC 做高精度计时，PIT 常退居校准或兼容角色。

</details>

还记得 [第 2 章](operating-systems-02-process-threads.md) 的调度器吗？这里藏着另一个教科书级真实死锁 Bug：**如果在 `irq_handler()` 返回之后才向 PIC 发送 `EOI (0x20)`**，一旦 `pit_irq()` 内部调用了 `yield() → ctx_switch()` 切换到另一个线程，旧线程的 `irq_handler()` 返回路径就被无限期挂起！PIC 的在服役寄存器（ISR）未清零，认为 IRQ0 还没处理完，**从此扣住一切后续时钟中断**，整个系统彻底卡死。因为进入中断门时 `IF = 0` 不会重入，正确做法是**在调用注册的 `irq_handlers[irq]` 之前先发 EOI**！

> [!IMPORTANT]
> **「先 EOI 再 handler」的代价与前提**：中断门已经关了 `IF`，同核不会重入；先 EOI 只是提前告诉 PIC「这次中断已受理」，让后续中断可以排队。代价是如果 handler 里发生异常/长耗时，PIC 可能继续送新中断（但 `IF=0` 时 CPU 不会响应，直到开中断）。如果你把中断改成陷阱门（不关 `IF`），就必须重新评估这个顺序，否则可能重入。教学代码固定用中断门 + 先 EOI，简单且安全。

## `int 0x80` vs 快速 `syscall`/`sysret` 与下半部

### 传统软中断的开销与 x86-64 `syscall` 演化

在 32 位教学内核里，`int 0x80` 简洁清晰，但在高频系统调用（如 `getpid`、短 `read`/`write`）下很慢：CPU 必须查 IDT 表、检段描述符权限、读 TSS 切换栈、压入 5 个寄存器并刷新流水线（在现代 Intel/AMD 处理器上约需 **150–300+ 时钟周期**）。

因此，Intel 在 32 位引入 `sysenter`/`sysexit`，AMD 与 Intel 在 64 位长模式下统一采用 **`syscall`/`sysret`**：

| 对比维度 | 32 位 `int 0x80` | x86-64 `syscall` / `sysret` |
| --- | --- | --- |
| 入口定位方式 | 访存查 `IDT[128]` 门描述符 | 直接读 MSR 寄存器 **`IA32_LSTAR`**（零访存查表） |
| 段选择子来源 | 查 GDT 描述符并做特权检查 | 硬编码偏移，硬件按 **`IA32_STAR`** 直接装载 |
| `EFLAGS` 屏蔽 | 仅中断门自动清 `IF` | 由 **`IA32_FMASK`** 任意位掩码自动清零 |
| 返回地址保存 | 自动压内核栈 `eip/cs/eflags` | 直接写入寄存器 **`RCX` (`RIP`)** 与 **`R11` (`RFLAGS`)** |
| **是否自动换栈** | **是（读 `TSS.esp0`）** | **否！** 内核入口第一行需执行 `swapgs` 并手动切换 `RSP` |
| 典型单次往返开销 | ~200+ 周期（含 Meltdown/KPTI 更高） | ~60–120 周期（KPTI 下仍需切页表） |

Linux x86-64 ABI 约定：`rax` 放系统调用号，前 6 个参数依次放在 **`rdi, rsi, rdx, r10, r8, r9`**（注意第 4 个参数用 `r10` 而非函数调用的 `rcx`，因为 `syscall` 指令自身占用了 `rcx` 保存返回地址！）。

### 深入本质：`syscall` 入口的 `swapgs` 契约与 Meltdown/KPTI 双页表

在 x86-64 上，`syscall` 虽然省掉了查 IDT 与 GDT 的开销，但它**刻意不替内核切换栈指针 `%rsp`**，这就带来了一个极其微妙的安全难题：刚进入 `entry_SYSCALL_64` 的瞬间，CPU 虽然已经处于 Ring 0，但 `%rsp` 仍指向用户态伪造的任意地址，内核连一个安全用来暂存寄存器的临时变量位置都没有！

x86-64 的优雅解法是 **`swapgs` 指令**：在 Ring 3 下，`GS.base` 指向用户线程本地存储（TLS）；而内核预先把本 CPU 核心专属数据结构 `per_cpu`（里面存着当前进程内核栈顶 `tss_sp0`）的物理/虚拟基址写进 MSR 寄存器 **`IA32_KERNEL_GS_BASE`**。于是 `entry_SYSCALL_64` 的第一条指令执行 `swapgs`，原子互换两个基址寄存器，紧接着就能用 `%gs:offset` 暂存用户 `%rsp` 并换入真正的内核栈！

更进一步，2018 年曝光的 **Meltdown（熔断）硬件侧信道漏洞**揭示了现代乱序执行 CPU 在用户态投机读内核地址时虽会最终触发 `#PF` 回滚，却会在 L1 Cache 里留下时间痕迹泄露内核秘密。为此 Linux 部署了 **KPTI（Kernel Page-Table Isolation）**：为每个进程维护**影子双页表**——用户态运行在只映射了极小内核跳板桩（`trampoline`）的精简页表里，真正进入 `syscall` 或中断入口后再立刻切换 `CR3` 到完整内核页表。代价是每次系统调用多付约 100–300 个时钟周期的开销（若硬件带 PCID 则大幅减轻）。

> [!NOTE]
> **这对应用开发者意味着什么？** 系统调用不是「免费函数调用」。高频小调用（逐字节 `read`/`write`、每条日志 `fsync`、循环里 `getpid`）累积起来很可观；现代内核提供 vDSO（如 `gettimeofday`/`clock_gettime` 无需真正陷入）、`io_uring`（批量提交/完成，减少往返）、`epoll`（一次等待多个 fd）来摊薄陷入成本。另一方面，KPTI 开启时你会看到 `perf` 里内核态开销变高，这是安全与性能的权衡，不是代码写错了。

### 安全边界与中断上半部 / 下半部

系统调用分派表绝不能无条件信任用户传入的指针：如果用户传了一个内核地址 `0xC0000000` 给 `sys_write(1, ptr, 100)`，内核若直接解引用读取，就能把内核密码或私钥泄露到用户屏幕。生产级内核必须检查 `[buf, buf + len)` 全部位于合法用户空间范围并借助 `copy_from_user` 配合缺页异常表捕获非法地址（返回 `-EFAULT`）。注意「检查完再用」还有 TOCTOU 风险：多核下另一个线程可以在检查后把页表改掉，所以内核是在访问时用带异常表的拷贝函数兜底，而不是只靠范围检查。

另一方面，当网卡每秒涌入几十万个数据包时，如果把协议栈解析和 TCP 校验和全塞在关中断的硬件 ISR 里，鼠标会卡顿、时钟会丢拍。Linux 将中断处理拆分为两半：

- **上半部（Top Half / HardIRQ）**：在关中断状态下极速完成，只做「应答硬件、拷出状态字节、发送 EOI、标记待办位图」，耗时通常在微秒级。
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

> [!NOTE]
> **TSS 还没配？** 本章代码聚焦中断与系统调用分派；若要让 Ring 3 用户程序真正执行 `int 0x80`，还需要按第 1 章的 GDT[5] 填好 TSS：`ss0 = 0x10`、`esp0 = 该进程内核栈顶`，并用 `ltr` 加载选择子 `0x28`；每次进程切换时同步更新 `tss.esp0`。少了这一步，用户态进内核时 CPU 读不到合法 `esp0`，会直接 `#GP` 或三重故障。完整的用户态流程需要配合第 2 章的进程与第 6 章的页表一起跑。

在内核中接入上述模块，触发一次除零测试或用户态 `int 0x80`（`eax=1, ebx=1, ecx=buf, edx=14`）时，串口预期输出如下：

```text
[ch03] IDT loaded, PIC remapped (IRQ0->32, IRQ1->33), PIT=100Hz
[ch03] ticks=10 (100ms elapsed)
[ch03] syscall write(1, "hello ring3!\n", 13) -> ret=13
[PANIC] exception=0x00000000 err=0x00000000 eip=0x0010142a
```

为了在用户态直观看到「系统调用号、参数寄存器、返回值与 errno」的对应关系，再写一个不依赖 `strace` 的小程序：直接发起系统调用，故意触发「不存在的系统调用号」和「非法用户指针」，观察内核怎么返回值。

```c
/* syscall_probe.c —— 直接发起系统调用，观察 ENOSYS / EFAULT（Linux x86-64） */
#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

int main(void) {
    long pid = syscall(SYS_getpid);                    /* 系统调用号放在 rax */
    printf("getpid -> %ld\n", pid);

    const char *msg = "hello from raw syscall\n";
    ssize_t n = syscall(SYS_write, 1, msg, strlen(msg));
    printf("write -> %zd\n", n);

    errno = 0;
    long bad = syscall(9999);                          /* 不存在的系统调用号 */
    printf("syscall(9999) -> %ld errno=%d (%s)\n", bad, errno, strerror(errno));

    errno = 0;
    n = syscall(SYS_write, 1, (void *)0x10, 16);       /* 非法用户指针 */
    printf("write(bad ptr) -> %zd errno=%d (%s)\n", n, errno, strerror(errno));
    return 0;
}
```

```bash
gcc -Wall -Wextra -O2 syscall_probe.c -o syscall_probe
./syscall_probe
strace -T ./syscall_probe 2>&1 | tail -n 15
```

预期输出（`getpid` 每次不同；`write` 的返回值为实际写入字节数）：

```text
getpid -> 40123
hello from raw syscall
write -> 23
syscall(9999) -> -1 errno=38 (Function not implemented)
write(bad ptr) -> -1 errno=14 (Bad address)
```

`strace` 中会看到 `getpid() = 40123`、`write(1, "hello from raw syscall\n", 23) = 23`，以及形如 `syscall_0x270f(...) = -1 ENOSYS`、`write(1, 0x10, 16) = -1 EFAULT` 的记录（`9999` 的十六进制是 `0x270f`）。注意：`write` 传非法地址时收到的是 `EFAULT`，进程不会被 `SIGSEGV` 杀掉，因为内核用异常表捕获了拷贝时的缺页；而在用户态自己解引用 `0x10` 会直接 `SIGSEGV`。

## 面试高频与速查

**Q：中断、异常、系统调用有什么区别？**
A：中断是外部硬件异步触发（时钟、网卡），与当前指令无关，返回后执行下一条；异常是 CPU 执行当前指令同步触发，Fault 修好后重试当前指令（缺页、除零），Trap 返回下一条（断点、`int 3`），Abort 不可恢复（双重错误）；系统调用是用户态主动通过 `int 0x80`/`syscall` 陷入内核请求服务，本质是受控的 Trap。三者最终都走「保存现场 → 查表/入口 → 内核处理 → 恢复现场 → iret/sysret」。

**Q：一次硬件中断从触发到 C 处理函数要经历什么？**
A：设备拉 IRQ → PIC/APIC 给出向量 → CPU 完成当前指令，检查 `IF` 与中断控制器 → 查 IDT 对应门，做权限检查 → 若跨特权级，从 TSS 取 `ss0/esp0` 切内核栈 → 压 `ss/esp/eflags/cs/eip`（带错误码异常再压 `err`）→ 跳汇编桩，补 `int_no`、压段寄存器、`pushal` → 调用 C 分派器 → 处理完恢复现场、`iret` 回被中断点。关键点：切换栈只对跨特权级发生；中断门会清 `IF`。

**Q：为什么中断处理要分上半部和下半部？各自能做什么？**
A：上半部在中断上下文、通常关中断，必须极短：应答设备、读状态、发 EOI、标记待办；不能睡眠、不能做耗时协议栈。下半部在开中断后执行：softirq/tasklet 仍不能睡眠但可短暂延迟；workqueue 是内核线程，能睡眠、能拿 mutex，适合刷盘、枚举等慢活。核心目标是缩短关中断时间，避免丢中断和交互卡顿。

**Q：中断处理函数里为什么不能睡眠？**
A：中断上下文没有独立的进程调度身份，借的是被打断进程的内核栈；一旦睡眠，调度器没有办法把「这个中断」切回来，轻则拖死被打断的进程，重则触发 `scheduling while atomic` 或死锁。中断里只能做非阻塞操作、用自旋锁（且要 `irqsave` 防同核重入），要睡眠就丢给 workqueue。

**Q：`int 0x80` 和 `syscall`/`sysret` 的差别是什么？为什么后者快？第 4 个参数为什么用 `r10`？**
A：`int 0x80` 走 IDT 查表、做段/门权限检查、读 TSS 自动换栈、压 5 个寄存器并刷新流水线；`syscall` 从 MSR（`IA32_LSTAR`/`STAR`/`FMASK`）直接拿入口和掩码，返回地址放 `RCX`、标志放 `R11`，不查表也不自动换栈，因此快很多；代价是内核入口要自己 `swapgs` 并切 `RSP`。也正因为 `syscall` 硬件会把返回地址 `RIP` 写入 `RCX`、把 `RFLAGS` 写入 `R11` 供 `sysret` 恢复，第 4 个参数若还放 `rcx` 会被瞬间覆盖，所以 ABI 约定用 `r10`；前三个参数 `rdi/rsi/rdx` 与 C 调用约定一致，后两个是 `r8/r9`。

**Q：`swapgs` 和 KPTI 是什么？跟普通应用有什么关系？**
A：`syscall` 不换栈，内核靠 `swapgs` 把 `GS.base` 从用户 TLS 切到每核的 `per_cpu` 数据，从中拿到内核栈顶；回用户态再 `swapgs` 换回去。KPTI 是应对 Meltdown 的页表隔离：用户态只映射极小的内核跳板，进内核再切完整内核页表，代价是每次陷入多几十到几百周期（有 PCID 时减轻）。应用侧的感受是系统调用更贵，所以要用 vDSO、批量 I/O、`io_uring` 等手段减少陷入次数。

**Q：用户态传一个内核地址给 `read`/`write` 会怎样？为什么 `copy_from_user` 不能省？**
A：内核不能直接解引用用户指针，必须做范围检查并用 `copy_from_user`/`copy_to_user` 这类带异常表（extable）的拷贝函数；遇到非法地址时由缺页处理捕获并返回 `-EFAULT`，而不是让内核 oops。仅做范围检查还不够，多核下可能发生 TOCTOU（检查后页表被改），异常表兜底才是根本保障。

**Q：缺页异常（`#PF`）是 Fault 还是 Trap？返回地址和错误码分别是什么？**
A：`#PF` 是 Fault，返回地址指向触发缺页的那条指令，处理完补上映射后会重新执行它。`CR2` 保存出错线性地址，错误码的 `P` 位表示「页是否存在」（0=不存在，1=权限违例）、`W/R` 位表示读还是写、`U/S` 位表示用户还是内核访问。COW、按需分页、mmap 文件页都靠它实现。

**Q：线上看到 `si`（软中断）很高或 `ksoftirqd` 吃满 CPU，怎么查？**
A：先看 `cat /proc/softirqs` 哪类（`NET_RX`、`TIMER`、`RCU`、`BLOCK`）涨得快，`mpstat -P ALL 1` 看是否单核；网络类再看 `/proc/interrupts` 网卡中断是否集中在单核、`ethtool -l` 队列数、RPS/RPS flow 配置、`nstat -az` 丢包重传。必要时用 `perf top` 看协议栈热点、`bpftrace`/`perf trace` 看软中断耗时；确认后再调 IRQ affinity、开启 RPS、增大 NAPI 预算或换多队列网卡。

**Q：为什么 8259A 要重映射？多核机器现在用什么？**
A：BIOS 默认把 IRQ0–7 映射到向量 8–15，而 0–31 被 CPU 保留给异常，8 号是双重错误；不重映射会把时钟当异常处理。多核用 Local APIC + I/O APIC，支持把中断路由到指定核、发 IPI 做核间通知，LAPIC Timer 还能做 tickless；8259A 一般被禁用或仅作兼容。

**一句话记住**

- 中断异步、异常同步；Fault 返回原指令，Trap 返回下一条；系统调用是用户态主动 Trap。
- 跨特权级进内核：CPU 用 `TSS.esp0` 换栈，压 `ss/esp/eflags/cs/eip`；错误码异常多压 4 字节；`struct regs` 必须严格反序对齐。
- 中断门清 `IF`、陷阱门不清；`0x8E` 内核中断门、`0xEE` 用户系统调用门；8259A 必须重映射到 32–47。
- PIT 分频 `1193182 / HZ`；**先 EOI 再调用 handler**，否则调度切换会导致时钟停摆；`syscall` 靠 MSR，快但需要 `swapgs` 与手动换栈。
- 线上排查：`dmesg` 看异常/soft lockup，`/proc/interrupts` 看中断均衡，`/proc/softirqs` 看软中断类型，`strace -c`/`perf trace` 看系统调用开销。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 用户态执行 `int 0x80` 立刻触发 `#GP`（向量 13） | IDT[128] 的 `access` 错填成 `0x8E`（`DPL=0`），用户 `CPL=3 > DPL=0` | 改为 `0xEE`（中断门 `DPL=3`）或 `0xEF`（陷阱门 `DPL=3`） |
| 异常现场打印的 `eax`、`eip` 全部乱序 | `struct regs` 字段顺序与 `isr.S` 压栈反序不一致，或 `ISR_NOERR` 忘记补压 `$0` | 在编译期用 `offsetof(struct regs, eip) == 56` 断言校验；确认 `pushal` 在低地址 |
| 时钟触发几下后永久停摆、系统假死 | `EOI` 写在 `irq_handler()` 调用之后，而时钟回调里触发了 `ctx_switch` | 在调用 `irq_handlers[irq]` 之前先向主/从 PIC 发送 `0x20` EOI |
| 开中断后一碰时钟就误报双重错误 `#DF` | 未执行 `pic_remap()`，IRQ0 默认映射至向量 8 | 使用 ICW1–ICW4 将主片偏移至 `0x20`（32）、从片偏移至 `0x28`（40） |
| 系统调用返回后用户栈崩溃或重启 | 汇编返回前忘记 `addl $8, %esp` 清理 `int_no` 与 `err` | `iret` 严格要求栈顶依次为 `eip/cs/eflags`；核对所有弹出字节与压入字节完全守恒 |
| 时钟中断正常，但 `struct regs` 里的 `eip` 读出来总偏 4 字节 | IRQ 桩复用 `err` 槽存 IRQ 号，但 `struct regs` 或分派器多读/少读了一个字段 | 统一约定：IRQ 桩 `push $irq; push $vec`，`err` 槽存 IRQ 编号；用 `_Static_assert` 锁死偏移 |
| 用户态程序调用 `write` 传坏指针，进程直接崩溃或内核 oops | 内核直接解引用用户指针，或 `copy_from_user` 没有异常表兜底 | 用 `copy_from_user`/`copy_to_user` 并检查返回值，失败返回 `-EFAULT`；用户态自己解引用才会 `SIGSEGV` |
| `strace`/`perf` 里系统调用数异常多，`sy` 很高 | 循环里逐字节 `read`/`write`、频繁 `gettimeofday`/`fsync`，或日志同步刷盘 | `strace -c`、`perf trace -s` 找热点；改缓冲/批量、vDSO、`io_uring`、异步日志；区分 `strace` 自身开销与真实开销 |
| 网卡吞吐上不去，单核 `si` 打满，`NET_RX` 集中 | 网卡中断全落 CPU0、RPS/RSS 未配、NAPI 预算或队列不足 | 看 `/proc/interrupts`、`/proc/softirqs`、`ethtool -l`；调 `/proc/irq/N/smp_affinity_list`、RPS `rps_cpus`、多队列/RSS、`napi`/`gro` 参数 |
| 容器内 `strace` 报 `Operation not permitted` 或 `ptrace: Operation not permitted` | 容器缺 `CAP_SYS_PTRACE`、seccomp 拦截 `ptrace`，或宿主机 `yama/ptrace_scope` 限制 | 加 `--cap-add=SYS_PTRACE --security-opt seccomp=unconfined`（仅调试）、或改在宿主机/特权调试容器抓；检查 `/proc/sys/kernel/yama/ptrace_scope` |
| 中断计数看似正常，但业务偶发卡顿；`dmesg` 有 `soft lockup`/`rcu_sched detected stalls` | 中断或软中断里耗时过长、关中断太久、或某核被实时任务占满 | 看 `dmesg -T`、`/proc/softirqs`、`mpstat -P ALL`、`perf top`；把耗时逻辑移出中断/缩短关中断区间；检查 `SCHED_FIFO` 任务与 `sched_rt_runtime_us` |

### 排错命令与定位步骤

1. **先看内核日志有没有异常/锁死/设备中断问题**：

   ```bash
   dmesg -T | tail -n 80
   dmesg -T | grep -Ei "BUG|GPF|general protection|page fault|soft lockup|rcu.*stall|irq .*nobody cared|watchdog"
   cat /proc/interrupts
   cat /proc/softirqs
   ```

   `dmesg` 里 `BUG: unable to handle page fault for address ...` 会给出出错地址、`RIP` 与调用栈；`soft lockup` 表示某核长时间不调度；`irq N: nobody cared` 往往是没有正确注册/应答的设备中断。`/proc/interrupts` 每行一个 IRQ，每列一个 CPU，对比各核计数是否严重偏斜。

2. **看中断/软中断在 CPU 间的分布与变化**：

   ```bash
   mpstat -P ALL 1 3                # 看每核 %usr/%sys/%soft/%irq
   awk 'NR==1 || /NET_RX|TIMER|RCU|BLOCK/' /proc/softirqs
   watch -n1 'grep -E "eth|enp|wlp|timer|LOC" /proc/interrupts'
   cat /proc/irq/*/smp_affinity_list 2>/dev/null | head
   ```

   网卡设备名可能是 `eth0`/`enp3s0`/`wlp2s0`；`/proc/softirqs` 的 `NET_RX` 单核暴涨通常对应中断集中或协议栈处理重。`smp_affinity_list` 可看每个 IRQ 当前允许的 CPU 列表（需要 root 读取部分文件）。

3. **系统调用级定位：次数、耗时、返回值**：

   ```bash
   strace -c -f ./myapp                 # 只出统计：哪个 syscall 调用最多、耗时最多
   strace -T -f -e trace=network,read,write ./myapp   # 看具体参数与每次耗时
   ltrace -c ./myapp 2>/dev/null || true               # 库函数级（若安装 ltrace）
   perf trace -s ./myapp                # 汇总系统调用（较新 perf；无权限时改用 strace）
   ```

   `strace -c` 的 `% time` 含 `strace` 自身 ptrace 开销，**不能当作生产精确耗时**，但用来找「谁被调用了几万次」非常有效。生产上更推荐 `perf trace`、eBPF（`bpftrace`/`bcc`）或应用内指标；`strace -f` 会显著拖慢目标，务必短时使用。

4. **看某进程到底卡在哪个系统调用/内核等待点**：

   ```bash
   cat /proc/<pid>/syscall        # 当前正在执行的 syscall 号、参数、返回地址
   cat /proc/<pid>/stack          # 内核态调用栈（需权限）
   cat /proc/<pid>/wchan          # 等待的内核函数名
   ```

   `syscall` 文件里若长期停在 `futex`/`read`/`epoll_wait`/`poll`，结合业务判断是锁竞争、等 I/O 还是空转；`stack` 能进一步看到 `do_syscall_64`、`tcp_recvmsg`、`futex_wait_queue` 这类函数。

5. **区分「应用慢」和「内核/中断慢」**：

   ```bash
   pidstat -u -w -p <pid> 1 5       # 用户态/内核态 CPU、上下文切换
   perf stat -e cycles,instructions,context-switches,cpu-migrations -p <pid> sleep 5
   perf top -p <pid>                # 热点函数（用户+内核）
   ```

   如果 `%sys`/`%soft` 高而业务 CPU 不高，回到第 1、2 步查中断/软中断与系统调用；如果 `%usr` 高，转 `perf record -g` 做用户态热点分析。`perf` 受 `perf_event_paranoid` 与容器权限限制，必要时在宿主机运行或调低该值。

### 工程实践建议

- **中断里只做「必须现在做」的事**：应答设备、取状态、发 EOI、入队/标记；协议栈、校验、复杂解析放到软中断或 workqueue。关中断区间越短，系统越稳。
- **不要信任任何来自用户态的指针、长度、索引**：系统调用/驱动入口统一用 `copy_from_user`/`copy_to_user` 与 `access_ok` 风格检查，失败返回 `-EFAULT`/`-EINVAL`；注意 `len` 溢出与 TOCTOU。
- **系统调用是昂贵边界**：应用侧优先批量 I/O、缓冲写、vDSO、`io_uring`、`epoll`；日志不要逐条同步刷盘；`perf trace`/`strace -c` 先量化再优化。
- **容器与安全**：用 seccomp 白名单收窄可调用的系统调用；不要依赖 `int 0x80` 兼容路径；eBPF 观测需要相应权限，生产环境走只读/受限挂载。
- **中断均衡作为上线检查项**：多队列网卡确认 RSS 生效、必要时配 RPS/IRQ affinity；监控 `/proc/softirqs` 的 `NET_RX` 与 `/proc/interrupts` 的每核分布；单核 `si` 100% 是明确的容量/配置问题。
- **教学代码的自检**：`struct regs` 用 `_Static_assert(offsetof(struct regs, eip) == 56, ...)`；`ISR_NOERR` 与 `ISR_ERR` 路径必须得到相同布局；先测 `int 0x80` 返回、再测时钟、再测带错误码的缺页；串口打印 `int_no/err/eip/cs/eflags` 五项便于对照。
- **版本说明**：`perf trace` 需要较新的 `perf`（老发行版可能没有，用 `strace -c` 替代）；`/proc/<pid>/syscall` 与 `/proc/<pid>/stack` 需要相应权限；容器里 `strace` 需 ptrace 能力，`perf` 受 `perf_event_paranoid` 限制；KPTI 在受 Meltdown 影响的 Intel CPU 上默认开启，AMD 及部分新 CPU 上可能默认关闭，具体看内核配置与 `lscpu`/`dmesg`。

## 实战小任务

**目标**：用 20–30 分钟，亲手触发并解释 `ENOSYS` 与 `EFAULT` 两个系统调用返回值，并观察本机中断/软中断计数随负载的变化。

**步骤**：

1. 把本章的 `syscall_probe.c` 保存到本地，编译并运行：

   ```bash
   gcc -Wall -Wextra -O2 syscall_probe.c -o syscall_probe
   ./syscall_probe
   strace -T ./syscall_probe 2>&1 | tail -n 15
   ```

2. 记录：不存在的系统调用号 9999 返回什么？`errno` 是多少？`write` 传 `0x10` 返回什么？为什么进程没被 `SIGSEGV` 杀掉？再写几行 C 验证：用户态直接读 `*(int*)0x10` 会收到 `SIGSEGV`（shell 显示 `Segmentation fault`），而系统调用 `write` 传同一地址只返回 `EFAULT`。

3. 观察中断：

   ```bash
   awk 'NR==1 || /LOC|timer|eth|enp|wlp/' /proc/interrupts > /tmp/irq1.txt
   cat /proc/softirqs > /tmp/soft1.txt
   sleep 3
   awk 'NR==1 || /LOC|timer|eth|enp|wlp/' /proc/interrupts > /tmp/irq2.txt
   cat /proc/softirqs > /tmp/soft2.txt
   diff -u /tmp/irq1.txt /tmp/irq2.txt
   diff -u /tmp/soft1.txt /tmp/soft2.txt
   ```

4. 制造一点网络和系统调用负载再观察（例如 `curl -s https://example.com > /dev/null`，或 `ls -lR /usr > /dev/null 2>&1`），对照 `NET_RX` 与 `TIMER` 的变化；用 `mpstat -P ALL 1 3` 看各核 `%soft` 是否均衡。

**预期输出**：

- `syscall_probe` 输出与本章示例一致：`syscall(9999) -> -1 errno=38 (Function not implemented)`、`write(bad ptr) -> -1 errno=14 (Bad address)`。
- `strace` 里能看到 `write(1, 0x10, 16) = -1 EFAULT` 与 `syscall_0x270f(...) = -1 ENOSYS`。
- `diff` 显示本地定时器中断（`LOC`）或 `timer` 行（及各 CPU 列）计数增加，`softirqs` 的 `TIMER` 增加；联网后 `NET_RX` 增加。具体行名与数值随机器/内核版本变化，不要求固定值。

**验收标准**：

- 能解释 `ENOSYS`（系统调用号无效）与 `EFAULT`（用户地址非法/不可写）分别由哪一层产生、为什么 `write` 传坏地址不杀进程而用户态解引用会 `SIGSEGV`。
- 能指出 `/proc/interrupts` 的列对应 CPU、`TIMER`/网卡中断落在哪些核；能说清 `softirqs` 的 `NET_RX` 与 `TIMER` 分别代表什么工作。
- 能说明为什么 `strace -c` 的耗时不能直接当生产数据，以及你会用什么替代（`perf trace`/eBPF/应用指标）。
- 能说出至少两种减少系统调用开销的工程手段（缓冲/批量、vDSO、`io_uring`、`epoll` 等）。

**可选扩展**：

- 用 `perf trace -s` 或 `perf stat -e cycles,instructions` 对比 1000 次 `getpid()` 与 1000 次 `write(1, "x", 1)` 的开销，估算单次系统调用的量级。
- 用 `taskset -c 0` 把负载绑到单核，观察 `/proc/interrupts` 与 `%soft` 是否更集中，再尝试调 `smp_affinity_list`（需要 root，虚拟机/容器内可能不允许）。
- 写一个 `mmap(PROT_NONE)` 的区域传给 `write`，确认同样得到 `EFAULT`；再 `mprotect` 成可写后重试，观察返回值变化。

## 本章小结

- 中断、异常、系统调用最终都走「向量 → 门/入口 → 压栈 → 分派 → 恢复 → 返回」；中断异步、异常同步，Fault 返回原指令、Trap 返回下一条。
- CPL/DPL/RPL 决定跨段与跨门是否放行：数据段看 `max(CPL,RPL) <= DPL`，`int n` 看 `CPL <= 门 DPL`；用户系统调用门必须 `DPL=3`（`0xEE` 或 `0xEF`）。
- 跨特权级进入内核由硬件用 `TSS.esp0` 换栈并压 20 字节（+错误码 4 字节），`common_entry` 再压段寄存器与 `pushal`，合计 76 字节；`struct regs` 必须按压栈反序定义。
- 8259A 要重映射到 32–47 避开异常向量；PIT 分频按 `1193182 / HZ` 计算；**先 EOI 再调用 handler**，避免调度切换导致 PIC 死锁。
- `syscall`/`sysret` 用 MSR 直取入口、不自动换栈，需要 `swapgs`+手动切栈；`rcx` 被占导致第 4 参数用 `r10`；KPTI 是安全与性能的权衡。
- 线上排障：`dmesg` 找异常/锁死，`/proc/interrupts` 与 `/proc/softirqs` 找不均衡，`strace -c`/`perf trace` 找系统调用热点；记住 `strace` 本身有开销。

## 动手练习与思考题

1. **硬件压栈字节数计算**：当用户态（`CPL = 3`）执行一条空指针写入触发缺页异常 `#PF`（向量 14，带错误码）时，CPU 硬件本身向 `tss.esp0` 指向的内核栈压入了多少字节？依次是什么？进入 `interrupt_dispatch()` 时，指针 `r` 距离 `tss.esp0` 共有多少字节？

<details>
<summary>参考答案与解题思路</summary>

跨特权级（Ring 3 → Ring 0）且带错误码时，CPU 硬件自动压入 6 个 32 位字（共 **24 字节**），按先后顺序为：`user_ss`、`user_esp`、`eflags`、`cs`、`eip`、`err`。

随后 `isr14` 压入 `int_no`（4 B），`common_entry` 压入 `ds/es/fs/gs`（16 B）与 `pushal`（32 B），因此结构体 `struct regs` 总大小为 `24 + 4 + 16 + 32 = 76` 字节，参数指针 `r` 恰好位于 `tss.esp0 - 76`（与图 3-2 吻合）。

可以用同样方式验证无错误码路径：硬件 20 B + `ISR_NOERR` 补的 `err` 4 B + `int_no` 4 B + 16 B + 32 B = 76 B，两条路径必须严格相等，否则 `struct regs` 偏移会错。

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

绝对误差约 $+0.038\text{ Hz}$，相对误差约 $0.0153\%$。一天累计约 `13.2 s` 偏差，这也是为什么高精度计时更依赖 LAPIC Timer/TSC，而不是 PIT。

</details>

3. **特权级判定**：某用户态进程（`CPL = 3`）把一段指向 GDT 内核数据段（`DPL = 0`）的选择子 `0x13`（`Index=2, RPL=3`）强行装入 `%ds`，这是否允许？如果改用 `0x10`（`RPL=0`）呢？如果是内核态（`CPL = 0`）加载用户数据段 `0x23`（`DPL = 3, RPL = 3`）读写用户缓冲区呢？

<details>
<summary>参考答案与解题思路</summary>

套用数据段访问判定式 $\max(\text{CPL}, \text{RPL}) \le \text{DPL}$：

1. 用户态装 `0x13`：`max(3, 3) = 3 <= 0` 不成立 → **禁止**（`#GP`）。
2. 用户态装 `0x10`：`max(3, 0) = 3 <= 0` 不成立 → **禁止**（`#GP`，哪怕伪造 `RPL=0` 也没用）。
3. 内核态装 `0x23`：`max(0, 3) = 3 <= 3` 成立 → **允许**！内核可以安全地以用户特权声明（`RPL=3`）去读写 `DPL=3` 的用户段（但仍受页表 `U/S` 位与现代 SMAP 硬件防护约束）。

补充：现代 64 位模式下 `DS/ES/SS` 的基址通常被忽略（除 `FS/GS` 用于 TLS），但访问权限检查仍按段描述符进行；Linux 内核用 `stac`/`clac`（SMAP）显式开关对用户页的访问，防止内核意外解引用用户指针。

</details>

4. **`syscall` 参数寄存器的细节**：为什么 x86-64 Linux 系统调用约定前 4 个整数参数使用 `rdi, rsi, rdx, r10`，而普通 C 函数调用约定（System V AMD64 ABI）使用 `rdi, rsi, rdx, rcx`？

<details>
<summary>参考答案与解题思路</summary>

因为 x86-64 硬件执行 `syscall` 指令时，**会自动将用户态下一条指令地址 `RIP` 覆写进 `RCX` 寄存器**（并将 `RFLAGS` 覆写进 `R11`），供随后的 `sysret` 恢复现场。如果系统调用也用 `rcx` 传第 4 个参数，在进入内核的瞬间第 4 个参数就被硬件抹掉了，因此 Linux 内核入口和 glibc syscall 封装统一约定在发起 `syscall` 前把第 4 个参数移入 `r10`。

顺带记住：`syscall` 不自动换栈，内核入口要用 `swapgs` 拿到每核数据、再换到当前进程内核栈；返回用户态用 `sysretq`，它依赖 `RCX`/`R11` 恢复 `RIP`/`RFLAGS`，所以内核必须保证这两个寄存器在返回前已被正确设置。

</details>
