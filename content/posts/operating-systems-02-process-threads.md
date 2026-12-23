---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 2
series_title: 操作系统
tags: [操作系统, 进程线程, 上下文切换]
title: 操作系统 02 · 进程、线程、PCB 与上下文切换汇编
summary: 解剖进程虚拟地址空间、双栈架构与 PCB 五态模型，逐行分析 ctx_switch 与 xv6 swtch.S 上下文切换汇编，并讲透 fork/exec/wait 与写时复制。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 画出 32 位教学内核与用户进程的典型虚拟地址空间布局，并解释为何每个进程必须拥有**用户态栈 + 内核态栈**两条独立的栈，以及内核栈虚拟槽技巧。
- 区分进程控制块（PCB）中的调度状态、上下文结构与地址空间字段，精确推演进程五态转换及僵尸进程、孤儿进程的成因。
- 逐行解释 `ctx_switch`（os-tutorial `pushal` 版）与 xv6 `swtch.S`（callee-saved 版）的栈帧变化，说清为何 cdecl 下不需要显式保存 `%eax/%ecx/%edx`。
- 手推 `fork()` “调用一次、返回两次”的内核栈构造过程，以及写时复制（COW）如何将 $O(N)$ 内存拷贝延迟为按页触发的 $O(1)$ 写时复制。
- 量化对比进程、内核线程、用户态线程与协程在创建开销、切换代价与崩溃隔离上的本质差异。

**前置知识**：已掌握 [第 1 章](operating-systems-01-boot-protected-mode.md) 的保护模式、GDT 选择子与 x86 栈向下增长模型；熟悉 C 语言指针、函数调用约定（cdecl）与基础汇编（`push`/`pop`/`call`/`ret`）。

## 进程抽象与双栈虚拟地址空间

### CPU 虚拟化：一个核心如何“同时”跑多个程序

单个 CPU 核心在任意时刻只能从 `EIP` 指向处取出并执行一条指令。操作系统之所以能让你一边播放音乐一边编译代码，依赖的是**时分复用（Time-sharing）**配合严格的**状态隔离**：每个程序都独享一份虚拟地址空间和 CPU 寄存器快照，内核通过快速切换快照，在宏观上制造出多个程序并发前进的幻觉。

这个运行中的程序实例就是**进程（Process）**。相比磁盘上静态的 ELF 文件，进程包含四项核心动态资产：

1. **独立的虚拟地址空间**（通过 `CR3` 指向各自专属的页目录实现，详见第 6 章）。
2. **执行上下文（Context）**：被挂起瞬间的 CPU 寄存器、栈指针与指令指针。
3. **内核管理元数据**：PID、父子关系、打开的文件描述符表（FD table）、当前工作目录与权限凭证。
4. **双栈**：用户态栈（User Stack）与内核态栈（Kernel Stack）。

### 为什么每个进程需要用户栈和内核栈？

初学者常问：进程已经有用户栈了，执行系统调用进内核时直接继续往用户栈压栈不行吗？答案是**绝对不行**，原因有二：

- **安全性与特权隔离**：用户栈位于用户态（Ring 3）可读写区域。恶意或带 Bug 的程序可以故意把 `%esp` 改成 `0x0`、未映射地址甚至内核代码地址，或者在多核下用另一条线程在内核执行期间篡改内核栈上的返回地址，直接劫持 Ring 0 控制流。
- **可重入与状态保护**：内核必须在每条控制流上安全地保留用户态中断帧（`trapframe`）和嵌套函数调用帧，即使进程在用户态栈溢出触发 `#PF`，内核处理异常时仍然得有一块完好无损的栈可用。

在参考教学内核（32 位 4 GB 虚拟空间）中，每个进程的虚拟地址布局如图 2-1 所示，其中一个极巧的设计是**内核栈虚拟槽（`KSTACK_VADDR`）**：

```c
#define KSTACK_VADDR(i) (0xFF800000 + (i) * 0x8000)  /* 每进程 32 KB 槽位 */
```

每个进程在 `4 GB - 8 MB`（`0xFF800000`）处独占一个 32 KB 槽位（仅映射 8 KB 物理内核栈，其余空洞留作防溢出保护页 Guard Page）。当进程 A 切换到进程 B 时，切掉 `CR3` 后硬件通过不同页表自然映射到各自独立的物理内核栈，彻底避免多进程共享同一虚拟栈地址引发的内存踩踏。

```svg
<!-- caption: 图 2-1：32 位进程虚拟地址空间布局与跨进程双栈（用户栈 + 每进程内核栈虚拟槽）隔离模型 -->
<svg viewBox="0 0 760 286" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="286" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">进程虚拟地址空间（32 位 4 GB）与双栈隔离映射</text>

  <!-- Process A Virtual Space -->
  <text x="150" y="54" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-accent)">进程 A（CR3 → 页目录 A）</text>
  <rect x="50" y="64" width="200" height="36" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="150" y="86" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">内核栈槽 A (0xFF800000)</text>

  <rect x="50" y="100" width="200" height="32" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="150" y="120" text-anchor="middle" font-size="11" fill="var(--svg-muted)">未映射保护区 / 留空</text>

  <rect x="50" y="132" width="200" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="150" y="154" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">用户栈 A (0x20000000 ↓)</text>

  <rect x="50" y="168" width="200" height="44" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="150" y="187" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">用户 ELF (.text/.data/.bss)</text>
  <text x="150" y="203" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0x01000000（U/S = 1）</text>

  <rect x="50" y="212" width="200" height="44" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="150" y="231" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">内核恒等映射区 (0–4 MB+)</text>
  <text x="150" y="247" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0x00100000（U/S = 0 共享）</text>

  <!-- Physical RAM in center -->
  <text x="380" y="54" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">物理内存帧（DRAM）</text>
  <rect x="315" y="68" width="130" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="380" y="87" text-anchor="middle" font-size="11" fill="var(--svg-ink)">物理内核栈 A</text>

  <rect x="315" y="106" width="130" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="380" y="125" text-anchor="middle" font-size="11" fill="var(--svg-ink)">物理内核栈 B</text>

  <rect x="315" y="148" width="130" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="380" y="166" text-anchor="middle" font-size="11" fill="var(--svg-ink)">物理用户页 A</text>

  <rect x="315" y="182" width="130" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="380" y="200" text-anchor="middle" font-size="11" fill="var(--svg-ink)">物理用户页 B</text>

  <rect x="315" y="220" width="130" height="36" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="380" y="242" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">唯一内核代码/数据</text>

  <!-- Process B Virtual Space -->
  <text x="610" y="54" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-green)">进程 B（CR3 → 页目录 B）</text>
  <rect x="510" y="64" width="200" height="36" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="610" y="86" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">内核栈槽 B (0xFF808000)</text>

  <rect x="510" y="100" width="200" height="32" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="610" y="120" text-anchor="middle" font-size="11" fill="var(--svg-muted)">未映射保护区 / 留空</text>

  <rect x="510" y="132" width="200" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="610" y="154" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">用户栈 B (0x20000000 ↓)</text>

  <rect x="510" y="168" width="200" height="44" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="610" y="187" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">用户 ELF (.text/.data/.bss)</text>
  <text x="610" y="203" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0x01000000（独立物理帧）</text>

  <rect x="510" y="212" width="200" height="44" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="610" y="231" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">内核恒等映射区 (0–4 MB+)</text>
  <text x="610" y="247" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0x00100000（U/S = 0 共享）</text>

  <!-- Mapping lines -->
  <line x1="250" y1="82" x2="315" y2="82" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <line x1="250" y1="162" x2="315" y2="162" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <line x1="250" y1="238" x2="315" y2="238" stroke="var(--svg-teal)" stroke-width="1.5"/>

  <line x1="510" y1="82" x2="445" y2="120" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <line x1="510" y1="186" x2="445" y2="196" stroke="var(--svg-green)" stroke-width="1.5"/>
  <line x1="510" y1="238" x2="445" y2="238" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="380" y="274" text-anchor="middle" font-size="11" fill="var(--svg-muted)">相同虚拟地址 0x01000000 映射到不同物理帧实现隔离；内核区映射同一份代码确保 syscall 无需换栈外指令</text>
</svg>
```

## PCB 解剖与进程五态状态机

操作系统用一张结构体记录每个进程的全部生命信息，教材统称为 **PCB（Process Control Block，进程控制块）**：在 xv6 中叫 `struct proc`，在 Linux 中叫极其庞大的 `struct task_struct`（超过 6 KB，包含调度实体、内存描述符 `mm_struct`、文件表 `files_struct`、命名空间指针等）。教学内核的简化 PCB 则极其清爽：

```c
enum proc_state { UNUSED, EMBRYO, RUNNABLE, RUNNING, SLEEPING, ZOMBIE };

struct context {
    uint32_t esp;            /* 教学版：全寄存器压栈后仅需保存栈顶指针 */
};

struct proc {
    int             pid;          /* 进程唯一标识符 */
    int             parent_pid;   /* 父进程 PID（用于 wait 与孤儿过继） */
    enum proc_state state;        /* 当前状态 */
    int             exit_code;    /* 退出码，留待父进程 wait 收割 */
    uint32_t       *pgdir;        /* 页目录物理地址，直接装载进 CR3 */
    uint8_t        *kstack;       /* 内核栈物理页基址 */
    uint32_t        kstack_vaddr; /* 该进程在 0xFF800000 起的虚拟栈槽 */
    struct context  ctx;          /* 上下文切换现场 */
    char            name[16];     /* 调试用进程名 */
};
```

经典的进程五态模型包含：**创建（New/EMBRYO）→ 就绪（Ready/RUNNABLE）→ 运行（Running）→ 阻塞（Blocked/SLEEPING）→ 终止（Terminated/ZOMBIE）**。结合 xv6 与教学内核的真实实现，重点区分两个常被混淆的终止态细节：

- **僵尸进程（Zombie）**：进程调用 `exit()` 主动终止后，内核立即释放它占用的大部分用户态内存页与打开文件，但**不能立刻释放 PCB 和退出码槽位**——因为父进程稍后可能调用 `wait(&status)` 来读取它的 `exit_code`。直到父进程完成 `wait()` 收尸，状态才从 `ZOMBIE` 变回 `UNUSED`。大量僵尸进程会耗尽 PID 与内核 `procs[]` 槽位。
- **孤儿进程（Orphan）**：如果父进程先于子进程退出，内核会在父进程 `exit()` 时将其所有活着的子女过继给 **PID 1（`init` / `systemd`）**。`init` 的主循环会持续调用 `wait()`，保证孤儿进程不会永久滞留为僵尸。

## 上下文切换汇编逐行剖析

进程调度器在内核态将 CPU 从 `prev` 移交给 `next` 的核心动作只有几行汇编。我们先看教学内核最直观的 `ctx_switch` 版本，再对照 xv6 经典的 `swtch.S`，看清工程优化与 ABI 契约的威力。

### 对比一：`pushal` 全保存版 vs xv6 `swtch.S` 极简版

```asm
/* 方式 A：os-tutorial 风格 —— 把 8 个通用寄存器全部压栈，context 只存 %esp */
.global ctx_switch
ctx_switch:
    pushl %ebp
    movl %esp, %ebp
    pushal                    /* 依次压入 eax,ecx,edx,ebx,old_esp,ebp,esi,edi (32B) */
    movl 8(%ebp), %eax        /* 参数 1: struct context *old */
    movl %esp, (%eax)         /* 保存旧栈顶指针到 old->esp */
    movl 12(%ebp), %edx       /* 参数 2: struct context *new */
    movl (%edx), %esp         /* ★ 魔法时刻：此刻 CPU 栈已切入新进程世界！ */
    popal                     /* 从新栈弹出新进程的 8 个通用寄存器 */
    popl %ebp
    ret                       /* 弹出新栈上的返回地址，跳转到 next 上次离开处 */
```

再对照 xv6（x86-32）经典的 `swtch.S`——它甚至不需要 `struct context` 只存指针，而是把 `edi/esi/ebx/ebp` 放进 `context` 结构体并直接用 `struct context **old` 交换：

```asm
/* 方式 B：xv6 swtch.S —— void swtch(struct context **old, struct context *new) */
.global swtch
swtch:
    movl 4(%esp), %eax        /* old 指针的地址 (**old) */
    movl 8(%esp), %edx        /* new 指针 (*new) */

    /* 仅保存 callee-saved（被调用者保存）寄存器；eip 已由 call 自动压栈！ */
    pushl %ebp
    pushl %ebx
    pushl %esi
    pushl %edi

    movl %esp, (%eax)         /* *old = 当前 esp */
    movl %edx, %esp           /* 切换到 new->esp */

    popl %edi
    popl %esi
    popl %ebx
    popl %ebp
    ret                       /* 弹出新栈顶的 eip 并继续执行 */
```

**为什么 xv6 不用保存 `eax`、`ecx`、`edx` 和 `eflags`？** 因为 `swtch` 是作为一个普通 C 函数被调用的。依据 **x86 cdecl ABI 调用约定**，`eax/ecx/edx` 属于 **caller-saved（调用者保存）**寄存器——调用 `swtch` 的 C 函数（`sched()`）早就在需要时自己把它们保存到栈上，或者默认它们会在函数返回后被破坏；唯有 `ebp/ebx/esi/edi` 必须由被调用方保持不变。而 **`%eip` 根本不需要手动读出来**：CPU 执行 `call swtch` 那一刻就已经把返回地址（下一条指令的 `%eip`）自动压在了当前栈顶，`ret` 时从新栈顶弹出的正是新线程上次离开时的 `%eip`！

图 2-2 展示了五态流转及切换瞬间两个内核栈的内存布局变化。

```svg
<!-- caption: 图 2-2：进程五态状态机转换（左）与 ctx_switch 执行栈指针切换时的双栈帧布局（右） -->
<svg viewBox="0 0 760 284" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ar2g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="284" rx="10" fill="var(--svg-bg)"/>
  <text x="195" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">进程五态状态机转换</text>
  <text x="560" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">新线程首次入场栈构造（高→低地址）</text>

  <!-- Divider -->
  <line x1="380" y1="18" x2="380" y2="268" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>

  <!-- State nodes (Left) -->
  <rect x="26" y="72" width="84" height="38" rx="18" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="68" y="96" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">NEW 创建</text>

  <rect x="148" y="72" width="90" height="38" rx="18" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="193" y="96" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">READY 就绪</text>

  <rect x="274" y="72" width="88" height="38" rx="18" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="318" y="96" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">RUNNING 运行</text>

  <rect x="148" y="182" width="94" height="38" rx="18" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="195" y="206" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">BLOCKED 阻塞</text>

  <rect x="274" y="182" width="88" height="38" rx="18" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="318" y="206" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">ZOMBIE 僵尸</text>

  <!-- Transitions -->
  <line x1="110" y1="91" x2="144" y2="91" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar2)"/>
  <text x="127" y="83" text-anchor="middle" font-size="10" fill="var(--svg-muted)">fork</text>

  <line x1="238" y1="84" x2="270" y2="84" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#ar2g)"/>
  <text x="254" y="75" text-anchor="middle" font-size="10" fill="var(--svg-muted)">调度</text>

  <line x1="274" y1="99" x2="242" y2="99" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar2)"/>
  <text x="256" y="122" text-anchor="middle" font-size="10" fill="var(--svg-muted)">时间片/yield</text>

  <line x1="296" y1="110" x2="225" y2="179" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar2)"/>
  <text x="242" y="148" text-anchor="middle" font-size="10" fill="var(--svg-muted)">I/O / sleep</text>

  <line x1="193" y1="182" x2="193" y2="114" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar2)"/>
  <text x="166" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">wakeup</text>

  <line x1="318" y1="110" x2="318" y2="178" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar2)"/>
  <text x="340" y="148" text-anchor="middle" font-size="10" fill="var(--svg-muted)">exit()</text>

  <text x="318" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">父 wait() 后释放</text>
  <text x="195" y="264" text-anchor="middle" font-size="11" fill="var(--svg-muted)">阻塞态让出 CPU；僵尸态等待父进程回收退出码</text>

  <!-- Stack Frame Layout (Right) -->
  <rect x="422" y="48" width="218" height="36" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="531" y="70" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">C 函数入口 (entry) 或 iret 帧</text>
  <text x="650" y="70" font-size="10" fill="var(--svg-muted)">← top - 4</text>

  <rect x="422" y="84" width="218" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="531" y="106" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">跳板 thread_sti_entry</text>
  <text x="650" y="106" font-size="10" fill="var(--svg-muted)">← 第 1 次 ret</text>

  <rect x="422" y="120" width="218" height="32" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="531" y="140" text-anchor="middle" font-size="11" fill="var(--svg-ink)">saved %ebp (= 0)</text>
  <text x="650" y="140" font-size="10" fill="var(--svg-muted)">← popl %ebp</text>

  <rect x="422" y="152" width="218" height="66" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="531" y="180" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">pushal 占用的 32 字节全零块</text>
  <text x="531" y="198" text-anchor="middle" font-size="10" fill="var(--svg-muted)">(edi,esi,ebp,esp,ebx,edx,ecx,eax=0)</text>
  <text x="650" y="212" font-size="10" fill="var(--svg-accent)">← ctx.esp</text>

  <rect x="422" y="218" width="218" height="28" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="531" y="236" text-anchor="middle" font-size="10" fill="var(--svg-muted)">空闲栈空间（向下生长 ↓）</text>

  <text x="560" y="264" text-anchor="middle" font-size="11" fill="var(--svg-muted)">若为 fork 子进程：跳板先 iret 回用户态，且 eax=0</text>
</svg>
```

### 真实内核踩坑：新线程 `IF=0` 与“开中断跳板”

在时钟中断驱动的抢占式调度中，切换路径通常是 `PIT IRQ0 中断门 (CPU 自动关 IF) → sched() → ctx_switch()`。老线程被切回来后，会沿原路返回出 `yield()` 或中断处理函数并执行 `iret`（从栈上恢复原先 `IF=1` 的 `EFLAGS`）。

但**一个刚创建的新线程从来没有进过 `ctx_switch`**！如果直接把 `C 函数入口` 放进预埋栈顶，`ret` 跳进新线程函数体后，**CPU 的 `IF` 标志位依然是 `0`**，时钟中断从此永久被屏蔽，系统死死卡死在第一个线程上！解决之道是在图 2-2 右侧预埋一层极小的汇编跳板：

```asm
.global thread_sti_entry
thread_sti_entry:
    sti                       /* 打开硬件中断，让时钟节拍恢复工作！ */
    ret                       /* 再弹出栈顶真正的 C 入口地址并开始执行 */
```

此外，**`current = next` 必须在调用 `ctx_switch(&prev->ctx, &next->ctx)` 之前完成**：因为一旦切换到 `next` 的栈，`ctx_switch` 返回时代码已经运行在 `next` 的时间线上了。

## `fork`、`exec`、`wait` 与写时复制（COW）

### `fork()` 为何能“返回两次”？

UNIX 进程创建的精髓是将“复制自己（`fork`）”和“加载新程序（`exec`）”拆成两个正交原语——中间留下的缝隙让 Shell 得以优雅地实现输入/输出重定向、管道与环境变量修改。

当父进程执行 `int 0x80` 调用 `fork()` 时，内核完成四步：
1. 分配新的 PCB 槽位、新物理内核栈与新页目录 `child->pgdir`。
2. 复制用户态地址空间页表映射。
3. 将父进程内核栈顶端的用户态 `trapframe`（保存了 `eip/cs/eflags/user_esp/user_ss` 与通用寄存器）完整拷贝到子进程内核栈顶部，**唯独把子进程 `trapframe->eax` 改为 `0`**。
4. 在子进程 `trapframe` 下方预埋 `fork_child_enter` 跳板（其内部执行 `iret`）和 `pushal` 占位。

父进程从 `syscall_handler` 正常返回 `child->pid`；稍后子进程首次被调度时，经 `ctx_switch → ret → fork_child_enter → iret`，与父进程从**同一条 `int 0x80` 之后的指令**继续运行，但寄存器 `eax` 却读出了 `0`——这就是“返回两次”的底层真相。

### `exec()` 与写时复制（COW）定量分析

`exec(path, argv)` 并不创建新进程，它保持原 `PID` 与打开文件描述符不变，解析磁盘上的 ELF 文件头与 `PT_LOAD` 程序头表，释放旧用户页（保留内核栈映射），将新程序段映射并装入，修改内核栈 `trapframe` 中的 `eip = elf.e_entry` 与 `user_esp = 新栈顶`。执行 `iret` 时，旧进程就脱胎换骨成了新程序。

早期的朴素 `fork()`（如教学内核第一版）会立刻把父进程所有用户态物理页逐页 `memcpy` 复制一遍。假如一个占用 2 GB 内存的数据库进程只是 `fork()` 出来马上 `exec("/bin/gzip")`，这 2 GB 物理拷贝 99.9% 都是白费！**写时复制（Copy-on-Write, COW）**通过分页权限巧妙化解这一浪费：

1. `fork()` 时只拷贝页表（占内存比例极小），令父子页表项都指向同一批物理页帧，并把可写页的 PTE **`R/W` 位清 0（标为只读）**，同时在内核元数据里将该物理页的引用计数 $r$ 加 1（由 1 变为 2），刷新 TLB。
2. 只要父子仅做读取，共享畅通无阻。
3. 一旦任一方尝试写入该页，CPU 触发 `#PF` 页错误异常（错误码表明写访问违例且页存在 `P=1`）。内核查出该页是 COW 页：若 $r > 1$，则新分配一页、执行 `memcpy` 复制 4 KB 数据、把当前进程 PTE 指向新页并置 `R/W = 1`，原物理页引用计数 $r \leftarrow r - 1$；若 $r = 1$（说明对方早已退出或先复制走了），直接把原页改回 `R/W = 1`，**零拷贝**！

算一笔数量账：设父进程驻留内存 $M = 1\text{ GB}$（$262{,}144$ 个 4 KB 页），若 `fork` 后子进程仅写入 $k = 100$ 个页便调用 `exec`：
- **朴素拷贝**：拷贝数据量为 $1\text{ GB}$，按内存带宽 $20\text{ GB/s}$ 估算至少耗时 $50\text{ ms}$（还不计 TLB/Cache 冲刷）。
- **COW 机制**：拷贝二级/四级页表约 $2\text{ MB}$（约 $0.1\text{ ms}$）+ 写时按需拷贝 $100 \times 4\text{ KB} = 400\text{ KB}$，总拷贝量下降超过 **99.7%**！

### 进程、内核线程、用户线程与协程对比

| 维度 | 进程（Process） | 内核线程（Kthread / pthread） | 协程（Coroutine / Goroutine） |
| --- | --- | --- | --- |
| 调度者 | 内核调度器 | 内核调度器 | 用户态运行时 / 程序员主动让出 |
| 地址空间 | **独立**（不同 `CR3`） | 共享进程地址空间 | 共享进程地址空间 |
| 独立栈 | 用户栈 + 内核栈 | 各自独立用户栈 + 内核栈 | 极小可增长用户栈（如 2 KB–8 KB） |
| 切换代价 | 最高（Trap + 寄存器 + 换 `CR3` + TLB 失效） | 中等（Trap + 寄存器，无换 `CR3`） | 最低（纯用户态几条寄存器 `mov`） |
| 多核并行 | 支持 | 支持 | 需依赖 M:N 调度器映射到多 OS 线程 |
| 故障隔离 | 强（单进程崩溃不波及其他） | 弱（任一线程越界拖垮整进程） | 弱（无硬件隔离） |

## 完整可运行代码：用户态极简协程上下文切换实验

为了让你亲手在 Linux x86-64（不需要 QEMU）上编译并亲眼见证 `swapcontext` 级别寄存器栈切换的魔法，下面给出一段零第三方依赖的 C + 内联汇编实验：它精准复现了 **xv6 `swtch.S` 仅保存 callee-saved 寄存器并靠 `ret` 移交指令流**的核心原理。

```c
/* mini_switch.c —— 在 Linux x86-64 复现 xv6 风格上下文切换与首次入场跳板 */
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>

#define STACK_SIZE 16384

/* x86-64 System V ABI 的 callee-saved 寄存器：rbx, rbp, r12-r15 + rsp */
struct context {
    uint64_t rsp;
};

enum state { READY, RUNNING, DONE };

struct task {
    int            id;
    enum state     state;
    void         (*entry)(void);
    struct context ctx;
    uint8_t        stack[STACK_SIZE] __attribute__((aligned(16)));
};

static struct task main_task;
static struct task tasks[2];
static struct task *current = &main_task;

/* 汇编核心：保存 6 个 callee-saved 寄存器到当前栈，换 rsp 后弹出新任务现场 */
extern void ctx_switch(struct context *old, struct context *new_ctx);
__asm__(
    ".text\n"
    ".globl ctx_switch\n"
    "ctx_switch:\n"
    "    pushq %rbp\n"
    "    pushq %rbx\n"
    "    pushq %r12\n"
    "    pushq %r13\n"
    "    pushq %r14\n"
    "    pushq %r15\n"
    "    movq %rsp, (%rdi)\n"      /* old->rsp = 当前 %rsp */
    "    movq (%rsi), %rsp\n"      /* ★ 切换栈指针到 new->rsp */
    "    popq %r15\n"
    "    popq %r14\n"
    "    popq %r13\n"
    "    popq %r12\n"
    "    popq %rbx\n"
    "    popq %rbp\n"
    "    ret\n"                    /* 弹出目标任务的返回地址（RIP） */
);

static void task_yield_to(struct task *next) {
    struct task *prev = current;
    current = next;                /* 铁律：必须在 ctx_switch 之前更新 current！ */
    ctx_switch(&prev->ctx, &next->ctx);
}

static void task_trampoline(void) {
    current->state = RUNNING;
    current->entry();
    current->state = DONE;
    task_yield_to(&main_task);     /* 任务完成后必须显式切回主调度器 */
}

static void task_create(struct task *t, int id, void (*fn)(void)) {
    t->id    = id;
    t->state = READY;
    t->entry = fn;

    /* 按 16 字节对齐栈顶，并在栈上伪造一份 ctx_switch 刚挂起时的栈帧 */
    uint64_t *sp = (uint64_t *)(t->stack + STACK_SIZE);
    sp = (uint64_t *)((uintptr_t)sp & ~0xFUL);
    *--sp = 0;                          /* 对齐填充，保证进入 C 函数时 rsp%16==8 */
    *--sp = (uint64_t)task_trampoline;  /* ret 弹出的首条指令地址 */
    for (int i = 0; i < 6; i++) *--sp = 0; /* rbp, rbx, r12, r13, r14, r15 初始为 0 */
    t->ctx.rsp = (uint64_t)sp;
}

static void worker_a(void) {
    for (int i = 1; i <= 3; i++) {
        printf("[task A] step %d (rsp=%p)\n", i, __builtin_frame_address(0));
        task_yield_to(&tasks[1]);
    }
}

static void worker_b(void) {
    for (int i = 1; i <= 3; i++) {
        printf("[task B] step %d (rsp=%p)\n", i, __builtin_frame_address(0));
        task_yield_to(&tasks[0]);
    }
}

int main(void) {
    task_create(&tasks[0], 0, worker_a);
    task_create(&tasks[1], 1, worker_b);

    printf("[main] start round-robin switching\n");
    task_yield_to(&tasks[0]);
    printf("[main] all tasks finished cleanly\n");
    return 0;
}
```

编译运行并观察栈地址切换（注意两次打印的 `rsp` 完全落在两个不同的静态栈数组上）：

```bash
gcc -Wall -Wextra -O2 mini_switch.c -o mini_switch
./mini_switch
```

```text
[main] start round-robin switching
[task A] step 1 (rsp=0x55a8c4a05ff0)
[task B] step 1 (rsp=0x55a8c4a0a010)
[task A] step 2 (rsp=0x55a8c4a05ff0)
[task B] step 2 (rsp=0x55a8c4a0a010)
[task A] step 3 (rsp=0x55a8c4a05ff0)
[task B] step 3 (rsp=0x55a8c4a0a010)
[main] all tasks finished cleanly
```

> [!WARNING]
> **16 字节栈对齐细节**：x86-64 System V ABI 要求在执行 `call` 前 `%rsp` 是 16 的倍数，因此被调用函数入口处 `%rsp % 16 == 8`。上面的 `*--sp = 0;` 正是为了满足这一点；否则在 `printf` 内执行 `movaps` SIMD 指令时会立刻触发 `SIGSEGV` 段错误！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 调度器切换到第二个线程后 `current` 仍指向旧线程，后续异常或退出误杀错进程 | 把 `current = next;` 写在了 `ctx_switch(&prev->ctx, &next->ctx);` 之后 | `ctx_switch` 返回后执行流已经是新线程的；必须在切换指令之前更新 `current` |
| 首个内核线程运行起来后再也不发生时钟抢占 | 线程在关中断（`IF=0`）的中断上下文被首次调度，入口缺少开中断跳板 | 在预埋栈帧中增加 `thread_sti_entry` 跳板先执行 `sti` 再 `ret` 到真实 C 入口 |
| `fork` 之后父子进程内存互相踩坏并触发软复位 | 多个进程页表把同一个 `KSTACK_VADDR` 共享映射到同一物理页，或 `ctx_switch` 时忘了切换 `CR3` | 每个进程分配独立物理内核栈并按 `0xFF800000 + i * 0x8000` 错开虚拟槽；切换栈时同步更新 `CR3` 与 `TSS.esp0` |
| 父进程输出重定向到文件时，同一行 `"hello"` 被打印了两次 | `fork()` 复制了用户态 `stdio` 尚未 `fflush` 的缓冲块，父子退出时各自刷新一遍 | 在 `fork()` 前显式调用 `fflush(stdout)`，或直接使用无缓冲系统调用 `write()` |
| 系统长期运行后无法 `fork`，报错 `EAGAIN` | 子进程退出变为 `ZOMBIE`，父进程从未调用 `wait()` 回收 PCB 槽位 | 使用 `waitpid(-1, &st, WNOHANG)` 或 `SIGCHLD` 处理器及时收尸 |

## 本章小结

本章揭开了操作系统“同时运行多任务”的底层机制：每个进程拥有独立的虚拟地址空间和**用户栈 + 内核栈**双栈（教学内核通过 `KSTACK_VADDR(i)` 虚拟槽防串栈）；PCB 维护五态生命周期与 `ZOMBIE` 收割契约；上下文切换的本质就是**保存被调用者保存寄存器 + 交换栈指针 `%esp`/`%rsp` + `ret` 弹出新指令地址**；而 `fork` 借助预埋 `eax=0` 的返回帧与写时复制（COW）实现了几乎零开销的地址空间克隆。

在上下文切换已经跑通的背景下，下一步要回答：**CPU 是如何被硬件时钟强行打断并安全进入内核调度器的？用户态又是怎么穿过 Ring 3/0 特权墙发起 `fork`、`write` 的？** 这正是 **第 3 章（中断、异常、IDT 与系统调用机制）** 的核心主题。

## 动手练习与思考题

1. **cdecl ABI 寄存器分析**：在 32 位 xv6 的 `swtch.S` 中，假设把 `pushl %edi` 和 `popl %edi` 删掉，程序大概率还能运行几秒但最终会出现难以复现的诡异崩溃。请从编译器寄存器分配的角度解释为什么。

<details>
<summary>参考答案与解题思路</summary>

`%edi` 在 x86 cdecl ABI 中属于 **callee-saved（被调用者保存）寄存器**。调用 `swtch` 的 C 代码（如 `scheduler()` 与 `sched()`）有权把循环变量、结构体指针 `struct proc *p` 长期缓存在 `%edi` 中，并坚信调用 `swtch()` 返回后 `%edi` 的值与调用前完全一致。删除对 `%edi` 的保存/恢复后，新切回的进程可能从 `%edi` 读到另一个进程遗留的指针或计数，导致跨进程数据损坏、野指针解引用等延迟爆雷的隐蔽 Bug。

</details>

2. **写时复制（COW）内存开销计算**：某服务器进程驻留内存 `512 MB`（页大小 `4 KB`），使用四级页表（忽略大页，仅统计实际叶节点 PTE，每项 8 字节，每张 4 KB 页表含 512 项）。该进程执行 `fork()` 后，子进程仅修改了 `256` 个分散在不同页的字节便调用 `_exit(0)`。若忽略高层 PGD/PUD/PMD 表，比较朴素拷贝与 COW 各自需要复制的物理内存量（以 MB 计）及节省比例。

<details>
<summary>参考答案与解题思路</summary>

- 进程总数据页数：$\frac{512 \times 1024}{4} = 131{,}072$ 页。
- 最小叶节点页表数（每表 512 项覆盖 2 MB）：$\frac{131{,}072}{512} = 256$ 张页表，总大小 $256 \times 4\text{ KB} = 1\text{ MB}$。
- **朴素 `fork`**：复制全部数据页 $512\text{ MB}$ + 叶页表 $1\text{ MB}$ = **$513\text{ MB}$**。
- **COW `fork`**：仅复制叶页表 $1\text{ MB}$ + 子进程实际写入触发缺页的 256 个数据页（$256 \times 4\text{ KB} = 1\text{ MB}$）= **$2\text{ MB}$**。
- **节省比例**：$\frac{513 - 2}{513} \approx \mathbf{99.61\%}$。

</details>

3. **`fork` 树与进程数量追踪**：阅读下面代码（假设每次 `fork` 都成功且 `stdout` 设为行缓冲 `\n`）：
   ```c
   for (int i = 0; i < 3; i++) {
       if (fork() == 0) {
           printf("C%d\n", i);
       }
   }
   ```
   请问包括初始父进程在内，总共产生了多少个进程？`printf` 一共会输出多少行？其中 `"C0\n"`、`"C1\n"`、`"C2\n"` 各几行？

<details>
<summary>参考答案与解题思路</summary>

每轮循环中，当时存活的**每一个**进程都会执行一次 `fork()` 使进程总数翻倍（因为子进程没有 `break` 或 `exit`，也会继续跑下一轮循环）：
- 初始：1 个进程。
- `i = 0`：`1` 次 `fork`，新增 `1` 个子进程（打印 `C0`），总数 `2`。
- `i = 1`：`2` 次 `fork`，新增 `2` 个子进程（打印 `C1`），总数 `4`。
- `i = 2`：`4` 次 `fork`，新增 `4` 个子进程（打印 `C2`），总数 **`8` 个进程**（$2^3 = 8$）。

行缓冲下每次 `printf` 带 `\n` 会立刻 `write` 刷出，因此共输出 $1 + 2 + 4 = \mathbf{7}$ 行：`C0` 1 行，`C1` 2 行，`C2` 4 行。

</details>

4. **代码改造思考**：在上面的 `mini_switch.c` 中，为什么 `worker_a` 退出前不能直接写 `return;` 而不调 `task_yield_to(&main_task)`？实际代码通过 `task_trampoline` 包裹了 `entry()`，这带来什么好处？

<details>
<summary>参考答案与解题思路</summary>

若没有 `task_trampoline` 而直接把 `worker_a` 的地址压作首次 `ret` 目标，则 `worker_a` 执行 `ret` 返回时，栈上已经没有任何合法返回地址，CPU 会弹出越界垃圾值并直接 `SIGSEGV` 段错误。通过 `task_trampoline` 作为统一外层壳，`worker_a` 的 `return` 会正常返回到 `task_trampoline` 内部，随即把状态标记为 `DONE` 并主动 `task_yield_to(&main_task)` 安全归还控制权。真实 OS 内核也采用完全相同的手法：新建用户进程返回前统一落入 `forkret` / `ret_from_fork` 跳板完成锁释放与 `iret`。

</details>
