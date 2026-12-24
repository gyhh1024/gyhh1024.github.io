---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 2
series_title: 操作系统
tags: [操作系统, 进程线程, 上下文切换]
title: 操作系统 02 · 进程、线程、PCB 与上下文切换汇编
summary: 从进程、线程到协程：手写 PCB 与五态模型，读懂上下文切换汇编、fork 返回两次与写时复制；用 ps、strace、perf 排查僵尸进程、线程暴涨与切换异常。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 在进程、内核线程、用户线程、协程之间做工程选型，说清地址空间、独立栈、切换代价、崩溃隔离四方面的差异。
- 画出 32 位进程的虚拟地址空间与双栈布局，解释每进程独立内核栈和 `KSTACK_VADDR` 虚拟槽解决了什么踩踏问题。
- 逐行读懂 `ctx_switch` 与 xv6 `swtch.S`，能解释「只保存 callee-saved 寄存器」的依据，以及新线程首次入场时 `IF=0` 的坑和开中断跳板。
- 讲清 `fork()` 为什么「调用一次、返回两次」、COW 如何把整块内存拷贝变成按页复制，并能用 `strace -f` 亲眼看到 `clone/fork → execve → wait4` 的全过程。
- 遇到僵尸进程、孤儿进程、`fork` 报 `EAGAIN`、输出重复、切换异常时，能用 `ps`、`top -H`、`strace`、`perf` 定位。
- 面试被问到「进程和线程的区别」「协程为什么轻」「fork 与 COW」「僵尸进程怎么办」时，答出机制和工程取舍。

**前置知识**：已掌握 [第 1 章](operating-systems-01-boot-protected-mode.md) 的保护模式、GDT 选择子与 x86 栈向下增长模型；熟悉 C 语言指针、函数调用约定（cdecl）与基础汇编（`push`/`pop`/`call`/`ret`）。不熟悉汇编也没关系，本章会逐行解释每条指令在栈上做了什么。

## 程序员视角：这章用在哪

对应用开发者来说，这章是面试和线上排障的「母题」。你在业务里用到的线程池、协程、`fork`、子进程、僵尸进程，全部落在这里：Nginx/Envoy 的 worker 模型、Go 的 goroutine、Python `asyncio`、Java 线程池、Rust `tokio`、容器的 `clone`+namespace 启动、`systemd` 的进程监管、CI 里起子进程跑测试，背后都是本章的「地址空间 + 栈 + 上下文 + 父子回收」。理解了这些，你才能在「线程池开多大」「要不要用协程」「为什么容器里 PID 1 不收拾僵尸」这类问题上有判断。

排查现场也几乎每天都在用：`ps` 看状态和父子关系，`top -H` 看线程级 CPU，`strace -f -e trace=process` 看进程生命线，`perf stat -e context-switches` 看切换是否异常，`/proc/<pid>/status` 看线程数与内存。很多「服务偶发卡死」「CPU 不高但吞吐上不去」「fork 之后随机数重复」的怪问题，答案都在上下文切换、`fork` 继承状态和 COW 这几个点上。

面试关联：进程/线程/协程对比、双栈、fork 返回两次、COW、僵尸与孤儿、上下文切换保存什么、线程池为什么不能无限开。哪些可以先跳过：32 位页目录的位操作（第 6 章）、Linux `task_struct` 每个字段、调度策略（第 4 章）、C++20 协程的 Type Traits 细节。先把「进程是一次运行实例、线程是调度单位、协程是用户态协作式执行流」这条主线建立起来，其余按需展开。

- **真实场景**：Web 服务 worker 模型、容器运行时、守护进程监管、CI/构建系统起子进程、Go/Python 协程库。
- **常用命令**：`ps -eLf`、`top -H`、`strace -f -e trace=process`、`perf stat`、`cat /proc/<pid>/status`、`gdb -p`。
- **开源对照**：xv6 的 `fork`/`swtch.S`、Linux 的 `copy_process` 与 COW、Go runtime 的 M:N 调度、musl/glibc 的 `fork`/`posix_spawn`。
- **面试**：进程 vs 线程、协程轻在哪、fork 返回两次、COW、僵尸/孤儿、切换保存什么。
- **可以先跳过**：`task_struct` 字段细节、页表项位操作、具体调度器的 vruntime（第 4 章）、C++ 协程 ABI。

## 进程抽象与双栈虚拟地址空间

### CPU 虚拟化：一个核心如何「同时」跑多个程序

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

> [!NOTE]
> **用户栈和内核栈的边界在哪里？** 用户栈在用户地址空间里，进程可以做任意读写（包括故意破坏它）；内核栈由内核分配、映射在只有 Ring 0 能访问的页里，并且每个进程一份。中断/系统调用一进内核，CPU 借助 `TSS.esp0` 自动换到内核栈；返回用户态时 `iret` 再切回用户栈。调试用户态崩溃与内核态崩溃（oops/panic）要分清是哪条栈。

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

> [!IMPORTANT]
> **容器里为什么经常看到一堆僵尸？** 容器里你的应用常常就是 PID 1。PID 1 不主动 `wait()`，子进程退出后就没人收尸；即使 PID 1 退出，内核也不会用「过继给 PID 1」的机制替它清理已死的子进程。所以容器实践里要么用 `tini`/`docker run --init` 做 PID 1，要么在应用里注册 `SIGCHLD` 并循环 `waitpid(-1, ..., WNOHANG)`。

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

### 真实内核踩坑：新线程 `IF=0` 与「开中断跳板」

在时钟中断驱动的抢占式调度中，切换路径通常是 `PIT IRQ0 中断门 (CPU 自动关 IF) → sched() → ctx_switch()`。老线程被切回来后，会沿原路返回出 `yield()` 或中断处理函数并执行 `iret`（从栈上恢复原先 `IF=1` 的 `EFLAGS`）。

但**一个刚创建的新线程从来没有进过 `ctx_switch`**！如果直接把 `C 函数入口` 放进预埋栈顶，`ret` 跳进新线程函数体后，**CPU 的 `IF` 标志位依然是 `0`**，时钟中断从此永久被屏蔽，系统死死卡死在第一个线程上！解决之道是在图 2-2 右侧预埋一层极小的汇编跳板：

```asm
.global thread_sti_entry
thread_sti_entry:
    sti                       /* 打开硬件中断，让时钟节拍恢复工作！ */
    ret                       /* 再弹出栈顶真正的 C 入口地址并开始执行 */
```

此外，**`current = next` 必须在调用 `ctx_switch(&prev->ctx, &next->ctx)` 之前完成**：因为一旦切换到 `next` 的栈，`ctx_switch` 返回时代码已经运行在 `next` 的时间线上了。

> [!TIP]
> **怎么判断「切换后卡死」是 IF 的问题？** 在 QEMU/GDB 里看 `eflags`：如果 `IF` 位是 0，且系统停在一个 C 函数里再也不响应时钟，多半就是新线程首次入场没开中断；如果 `IF=1` 但没切换，去查 `current` 更新顺序、`ctx_switch` 的栈指针是否真的换到了新线程的 `kstack`，以及 `TSS.esp0` 是否同步。

## `fork`、`exec`、`wait` 与写时复制（COW）

### `fork()` 为何能「返回两次」？

UNIX 进程创建的精髓是将「复制自己（`fork`）」和「加载新程序（`exec`）」拆成两个正交原语——中间留下的缝隙让 Shell 得以优雅地实现输入/输出重定向、管道与环境变量修改。

当父进程执行 `int 0x80` 调用 `fork()` 时，内核完成四步：

1. 分配新的 PCB 槽位、新物理内核栈与新页目录 `child->pgdir`。
2. 复制用户态地址空间页表映射。
3. 将父进程内核栈顶端的用户态 `trapframe`（保存了 `eip/cs/eflags/user_esp/user_ss` 与通用寄存器）完整拷贝到子进程内核栈顶部，**唯独把子进程 `trapframe->eax` 改为 `0`**。
4. 在子进程 `trapframe` 下方预埋 `fork_child_enter` 跳板（其内部执行 `iret`）和 `pushal` 占位。

父进程从 `syscall_handler` 正常返回 `child->pid`；稍后子进程首次被调度时，经 `ctx_switch → ret → fork_child_enter → iret`，与父进程从**同一条 `int 0x80` 之后的指令**继续运行，但寄存器 `eax` 却读出了 `0`——这就是「返回两次」的底层真相。

在 Linux 上，你可以用 Python 的 `os.fork()` 在几秒内亲眼看到「一次调用、两个返回点」，顺便观察父子 PID 与回收：

```python
# fork_once.py —— 观察 fork 的「调用一次、返回两次」与父子回收
import os
import sys

print(f"[before] pid={os.getpid()}", flush=True)   # 只有父进程打印一次
pid = os.fork()                                   # 从此处起，父子各走各的
if pid == 0:
    print(f"[child ] pid={os.getpid()} ppid={os.getppid()} fork_ret={pid}", flush=True)
    sys.exit(0)                                   # 子进程退出，若不 wait 会变 ZOMBIE
else:
    print(f"[parent] pid={os.getpid()} fork_ret={pid}", flush=True)
    os.waitpid(pid, 0)                            # 父进程收割子进程，避免僵尸
    print("[parent] child reaped", flush=True)
```

```bash
python3 fork_once.py
```

一次运行的输出（父子两行的先后顺序不固定，`pid`/`ppid` 每次不同）：

```text
[before] pid=30112
[parent] pid=30112 fork_ret=30113
[child ] pid=30113 ppid=30112 fork_ret=0
[parent] child reaped
```

注意 `[before]` 只打印一次，而 `fork()` 之后的代码父子都执行；子进程看到的返回值是 `0`，父进程看到的是子进程 PID。这正是 shell 里 `if (fork() == 0) { exec(...); }` 的写法来源。

### `exec()` 与写时复制（COW）

`exec(path, argv)` 并不创建新进程，它保持原 `PID` 与打开文件描述符不变，解析磁盘上的 ELF 文件头与 `PT_LOAD` 程序头表，释放旧用户页（保留内核栈映射），将新程序段映射并装入，修改内核栈 `trapframe` 中的 `eip = elf.e_entry` 与 `user_esp = 新栈顶`。执行 `iret` 时，旧进程就脱胎换骨成了新程序。

> [!NOTE]
> **FD 继承与 `lsof`**：`exec` 默认保留所有没有 `FD_CLOEXEC` 标志的文件描述符——这正是 shell 重定向、管道和「子进程继承监听 socket」的工作机制，也是 FD 泄漏与连接串用的常见来源。排查时用 `lsof -p <pid>`（或 `ls -l /proc/<pid>/fd`）看进程打开了哪些文件/套接字；需要子进程不继承的 FD，创建时加 `O_CLOEXEC` 或 `fcntl(fd, F_SETFD, FD_CLOEXEC)`。

早期的朴素 `fork()`（如教学内核第一版）会立刻把父进程所有用户态物理页逐页 `memcpy` 复制一遍。假如一个占用 2 GB 内存的数据库进程只是 `fork()` 出来马上 `exec("/bin/gzip")`，这 2 GB 物理拷贝 99.9% 都是白费！**写时复制（Copy-on-Write, COW）**通过分页权限巧妙化解这一浪费：

1. `fork()` 时只拷贝页表（占内存比例极小），令父子页表项都指向同一批物理页帧，并把可写页的 PTE **`R/W` 位清 0（标为只读）**，同时在内核元数据里将该物理页的引用计数加 1（由 1 变为 2），刷新 TLB。
2. 只要父子仅做读取，共享畅通无阻。
3. 一旦任一方尝试写入该页，CPU 触发 `#PF` 页错误异常（错误码表明写访问违例且页存在 `P=1`）。内核查出该页是 COW 页：若引用计数大于 1，则新分配一页、执行 `memcpy` 复制 4 KB 数据、把当前进程 PTE 指向新页并置 `R/W = 1`，原物理页引用计数减 1；若引用计数等于 1（说明对方早已退出或先复制走了），直接把原页改回 `R/W = 1`，**零拷贝**！

<details>
<summary>数学推导（可选看）：一次 fork 到底拷了多少字节——朴素拷贝 vs COW</summary>

设父进程驻留用户内存 $M = 1\text{ GB}$，页大小 4 KB，fork 后子进程只写 $k = 100$ 个页便调用 `exec`。

**1. 页数与页表规模**

$$
N = \frac{1\text{ GB}}{4\text{ KB}} = \frac{2^{30}}{2^{12}} = 2^{18} = 262{,}144 \text{ pages}
$$

32 位两级页表中，每张叶页表覆盖 $512 \times 4\text{ KB} = 2\text{ MB}$，因此 1 GB 至少需要：

$$
\frac{262{,}144}{512} = 512 \text{ leaf page tables} \implies 512 \times 4\text{ KB} = 2\text{ MB}
$$

（若只映射 512 MB 用户页，则叶页表为 256 张、1 MB；再加页目录与高层结构，量级仍在 1–2 MB。）

**2. 朴素 fork 的拷贝量**

$$
M_{\text{naive}} \approx 1\text{ GB} + 2\text{ MB} \approx 1.002\text{ GB}
$$

按内存带宽 $20\text{ GB/s}$ 估算，仅数据搬运就至少：

$$
t_{\text{naive}} \ge \frac{1\text{ GB}}{20\text{ GB/s}} = 50\text{ ms}
$$

这还没算 TLB/Cache 冲刷和分配新页的开销。

**3. COW fork 的拷贝量**

只复制页表，加上子进程写入的 $k$ 个 4 KB 页：

$$
M_{\text{COW}} \approx 2\text{ MB} + 100 \times 4\text{ KB} = 2\text{ MB} + 400\text{ KB} \approx 2.4\text{ MB}
$$

**4. 节省比例**

$$
\frac{M_{\text{naive}} - M_{\text{COW}}}{M_{\text{naive}}} \approx \frac{1002 - 2.4}{1002} \approx 99.76\%
$$

即便把页表规模估大、实际写入页数更多，只要子进程很快 `exec`，节省仍稳定在 99% 以上。这就是为什么现代 Linux 的 `fork()` 在「大进程 + 立刻 exec」的常见场景下依然便宜。

</details>

一句话结论：**fork 时只复制页表和页表项权限，物理页共享；真正写入时才按页复制 4 KB。** 对 `fork + exec` 型负载，拷贝量从「整个进程内存」降到「页表 + 少量写时页」，节省 99% 以上。

> [!WARNING]
> **COW 的引用计数必须精确**：如果页表项被复制了但引用计数忘了加 1，某一方 `exec`/退出时会把共享页提前释放，另一方访问就会踩到已分配给别人的物理页；如果引用计数只增不减，物理页永远回收不了。调试 COW 泄漏时先看 `/proc/meminfo` 的 `Cached`/`AnonPages` 与内核 COW 相关计数器，再检查 `page->_refcount` 的增减是否成对。

### 进程、内核线程、用户线程与协程对比

| 维度 | 进程（Process） | 内核线程（Kthread / pthread） | 协程（Coroutine / Goroutine） |
| --- | --- | --- | --- |
| 调度者 | 内核调度器 | 内核调度器 | 用户态运行时 / 程序员主动让出 |
| 地址空间 | **独立**（不同 `CR3`） | 共享进程地址空间 | 共享进程地址空间 |
| 独立栈 | 用户栈 + 内核栈 | 各自独立用户栈 + 内核栈 | 极小可增长用户栈（如 2 KB–8 KB） |
| 切换代价 | 最高（Trap + 寄存器 + 换 `CR3` + TLB 失效） | 中等（Trap + 寄存器，无换 `CR3`） | 最低（纯用户态几条寄存器 `mov`） |
| 多核并行 | 支持 | 支持 | 需依赖 M:N 调度器映射到多 OS 线程 |
| 故障隔离 | 强（单进程崩溃不波及其他） | 弱（任一线程越界拖垮整进程） | 弱（无硬件隔离） |

选型上记住三句话：**要隔离就用进程；要并行计算、共享数据用线程；要海量并发 I/O 等待用协程。** 线程不是越多越好：每个线程都有独立栈（Linux 默认 8 MB 虚拟、按需提交）和内核调度开销，线程数超过「核数 × 每核可承受的阻塞因子」后，切换与缓存抖动会把收益吃光。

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

## 面试高频与速查

**Q：进程和线程有什么区别？各自适合什么场景？**
A：进程是资源分配单位，拥有独立虚拟地址空间、文件表等；线程是调度单位，同一进程内的线程共享地址空间和文件表，但有独立栈和寄存器上下文。切换代价：进程要换页表（TLB 失效），线程只需换栈/寄存器。隔离性：进程崩了不影响别人，线程崩了拖垮整进程。场景：需要强隔离/独立生命周期用进程（容器、守护进程）；需要共享内存并行计算用线程；海量 I/O 并发用协程。

**Q：为什么每个进程要有独立内核栈？只用用户栈不行吗？**
A：不行。用户栈在 Ring 3 可写，进程可以伪造 `%esp`、篡改返回地址，直接把内核控制流劫持到 Ring 0；而且用户栈溢出或触发缺页时，内核处理异常必须有一块完好栈可用。内核栈由内核分配、只有 Ring 0 可访问，每进程一份，靠 `TSS.esp0` 在跨特权级进入时切换。

**Q：`fork()` 为什么能返回两次？子进程为什么返回 0？**
A：fork 把父进程的 `trapframe` 复制到子进程内核栈，只把子进程的 `eax` 改成 0；两者都从 `int 0x80` 之后的同一条用户指令继续执行，但一条走父进程返回路径（`eax=child pid`），一条走子进程首次调度路径（`eax=0`）。所以用户态看到「一次调用、两个返回点」。

**Q：写时复制（COW）的原理是什么？什么时候会真的复制？**
A：fork 时父子共享物理页，把可写页 PTE 的 `R/W` 清 0、引用计数加 1；任一方写该页触发 `#PF`，内核发现是 COW 页：计数大于 1 就分配新页、复制 4 KB、更新页表并恢复可写；计数等于 1 则直接恢复可写、零拷贝。只读访问永远不复制。

**Q：僵尸进程和孤儿进程有什么区别？线上怎么处理？**
A：僵尸是已退出但父进程还没 `wait()` 的进程，PCB/退出码还在，`ps` 显示 `Z`/`<defunct>`；孤儿是父进程先退出、被过继给 PID 1 的子进程，通常由 init 收养并回收。处理僵尸：让父进程 `wait`/`waitpid`，注册 `SIGCHLD` 或用 `tini`/`--init` 做容器 PID 1，必要时重启父进程（僵尸本身杀不掉，因为它已经死了）。

**Q：协程为什么比线程轻？它能利用多核吗？**
A：协程的上下文只有少量寄存器 + 用户态栈，切换在用户态由运行时代码完成，不进内核、不换页表；线程切换要走内核调度器、可能换 `CR3` 并冲刷 TLB。协程默认是协作式的，单个协程不会自动并行；要利用多核需要 M:N 调度（如 Go 的 GMP、Java 虚拟线程绑定 carrier thread），把大量协程映射到少量 OS 线程上。

**Q：上下文切换到底保存哪些寄存器？为什么 xv6 的 `swtch` 不保存 `eax/ecx/edx`？**
A：切换必须保存「被调用者保存」寄存器（x86-32：`ebp/ebx/esi/edi`）和栈指针；`eip` 已由 `call` 压栈。`eax/ecx/edx` 是 caller-saved，C 编译器在调用 `swtch` 时已经假定它们会被破坏，调用方会自行保存所需值，所以不需要在切换函数里保存。中断上下文切换还涉及 `eflags`、`cs`、`eip` 等，由中断入口和 `iret` 处理。

**Q：线程越多吞吐越高吗？线程池大小怎么定？**
A：不是。线程切换、栈内存、调度与缓存竞争都有成本；线程数超过核数后，CPU 密集任务反而变慢。经验公式：CPU 密集用「核数」或「核数 + 1」；I/O 密集用「核数 ×（1 + 平均等待时间/平均计算时间）」，再结合压测与 `perf stat -e context-switches`、`pidstat -wt` 调。协程/事件循环适合大量长等待连接。

**Q：为什么多线程程序里 `fork()` 很危险？**
A：fork 只复制调用线程，其他线程在子进程里消失，但它们持有的锁、内存分配器状态、连接池、日志缓冲仍处于「可能被锁住」的状态；子进程若调用非 async-signal-safe 的函数（如 `malloc`、`printf`）可能死锁。实践：多线程程序 fork 后尽快 `exec`；需要继续跑逻辑时用 `posix_spawn`/`execve`，或提前用 `pthread_atfork` 处理锁。

**Q：协程、线程、进程的崩溃影响范围一样吗？**
A：不一样。进程崩溃只影响自己，父进程可 `wait` 到退出码；同进程内任一线程段错误/越界会杀掉整个进程（共享地址空间）；协程没有硬件隔离，一个协程里的野指针同样拖垮整个进程。需要故障隔离时用进程边界（或至少独立进程 + IPC）。

**一句话记住**

- 进程管资源与隔离，线程管调度与共享，协程管海量并发等待。
- 每个进程有用户栈 + 内核栈；进内核靠 `TSS.esp0` 换栈，用户栈不可信。
- 上下文切换的本质：保存 callee-saved 寄存器 + 换栈指针 + `ret`；`eip` 由 `call` 压栈。
- `fork` 复制 `trapframe` 并改 `eax=0`，配合 COW 实现「一次调用、两次返回、按页复制」；僵尸要父进程 `wait`，孤儿交给 PID 1，容器里记得 `--init`。
- 排障顺序：`ps` 看状态父子 → `top -H` 看线程 → `strace -f` 看系统调用 → `perf` 看切换与缓存。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 调度器切换到第二个线程后 `current` 仍指向旧线程，后续异常或退出误杀错进程 | 把 `current = next;` 写在了 `ctx_switch(&prev->ctx, &next->ctx);` 之后 | `ctx_switch` 返回后执行流已经是新线程的；必须在切换指令之前更新 `current` |
| 首个内核线程运行起来后再也不发生时钟抢占 | 线程在关中断（`IF=0`）的中断上下文被首次调度，入口缺少开中断跳板 | 在预埋栈帧中增加 `thread_sti_entry` 跳板先执行 `sti` 再 `ret` 到真实 C 入口 |
| `fork` 之后父子进程内存互相踩坏并触发软复位 | 多个进程页表把同一个 `KSTACK_VADDR` 共享映射到同一物理页，或 `ctx_switch` 时忘了切换 `CR3` | 每个进程分配独立物理内核栈并按 `0xFF800000 + i * 0x8000` 错开虚拟槽；切换栈时同步更新 `CR3` 与 `TSS.esp0` |
| 父进程输出重定向到文件时，同一行 `"hello"` 被打印了两次 | `fork()` 复制了用户态 `stdio` 尚未 `fflush` 的缓冲块，父子退出时各自刷新一遍 | 在 `fork()` 前显式调用 `fflush(stdout)`，或直接使用无缓冲系统调用 `write()` |
| 系统长期运行后无法 `fork`，报错 `EAGAIN` | 子进程退出变为 `ZOMBIE`，父进程从未调用 `wait()` 回收 PCB 槽位；也可能是 `RLIMIT_NPROC`、cgroup `pids.max` 或 `pid_max` 到顶 | 使用 `waitpid(-1, &st, WNOHANG)` 或 `SIGCHLD` 处理器及时收尸；再查 `ulimit -u`、`/sys/fs/cgroup/pids.current`、`/proc/sys/kernel/pid_max` |
| 容器里进程不断增多、僵尸堆积，但宿主机一切正常 | 容器内 PID 1 不回收子进程，僵尸占住容器 cgroup 的 PID 配额 | 用 `docker run --init`/`tini`，或应用自己 `SIGCHLD` + `waitpid`；`ps -eo pid,ppid,stat,comm` 找 `<defunct>` 的父进程 |
| 服务线程数上千，CPU 不高但延迟抖动大 | 线程过多导致频繁上下文切换、栈内存与缓存抖动；线程池/协程无界增长 | `top -H`、`perf stat -e context-switches,cpu-migrations` 看切换；给线程池设上限，I/O 并发改用协程/事件循环 |
| 多线程服务 `fork` 后偶发卡死或输出重复 | 子进程只继承调用线程，其他线程持有的锁/缓冲状态不一致；`stdio` 缓冲被复制 | 多线程场景用 `posix_spawn` 或 fork 后立刻 `exec`；fork 前 `fflush`；避免在子进程里调用 `malloc`/`printf` |
| 用户态栈溢出导致段错误，日志却指向神秘地址 | 递归过深/大局部数组；未开栈保护或栈限制过小 | `ulimit -s` 查看栈上限；用 `-fstack-protector-strong`；`gdb` 看 `bt` 与 `info proc mappings`；协程栈要单独设大小并加 guard page |
| 线程崩溃后整个服务退出，与预期「只挂一个请求」不符 | 线程共享地址空间，任一线程的 `SIGSEGV` 默认终止整个进程 | 需要隔离就拆进程；进程内用异常/错误码而非越界；必要时用 supervisor 拉起并记录 core dump |

### 排错命令与定位步骤

1. **看进程与父子关系、状态、线程数**：

   ```bash
   ps -eo pid,ppid,stat,etime,wchan:24,comm --forest | less
   ps -eLf | grep -E "myapp|COMMAND"           # -L 显示每个线程（LWP）
   cat /proc/<pid>/status | grep -E "State|Threads|VmRSS|Sig"
   ls /proc/<pid>/task                          # 每个 TID 一个目录
   ```

   重点：`STAT` 里的 `Z` 是僵尸、`D` 是不可中断睡眠（可能卡在 I/O）、`R/S` 是运行/可中断睡眠；`wchan` 看内核等待点；`Threads` 异常大说明线程泄漏。`ps -eLf` 里 `NLWP` 是线程数。

2. **用 `strace` 看进程生命线**（`fork`/`clone`/`exec`/`wait`）：

   ```bash
   strace -f -e trace=process -T -o /tmp/proc.log ./myapp
   # 或跟踪已有进程（需 ptrace 权限）
   strace -f -p <pid> -e trace=futex,clone,execve,wait4 -T
   ```

   `-f` 跟随子进程/线程，`-T` 打印每个调用耗时。看 `clone(... SIGCHLD ...)` 或 `fork()` 创建子进程、`execve` 替换镜像、`wait4` 回收；大量 `futex` 且耗时高，说明锁竞争/唤醒频繁。容器内常因 seccomp/缺 `CAP_SYS_PTRACE` 失败，需 `--cap-add=SYS_PTRACE` 或改在宿主机抓；`/proc/sys/kernel/yama/ptrace_scope` 也会限制 attach。

3. **线程级 CPU 与切换**：

   ```bash
   top -H -p <pid>                              # 按线程看 CPU
   pidstat -t -p <pid> 1 5                      # 线程级 %CPU / 切换
   perf stat -e context-switches,cpu-migrations,page-faults -p <pid> sleep 5
   perf top -p <pid>                            # 看热点函数
   ```

   切换次数随线程数线性上涨而吞吐不涨，是线程过多的典型信号；`cpu-migrations` 高说明任务在核间搬来搬去；`page-faults` 异常高可能是频繁 `fork`/COW 触发。

4. **看内核栈与阻塞点**（需要 root/相应权限）：

   ```bash
   cat /proc/<pid>/stack        # 内核态调用栈（若可见）
   cat /proc/<pid>/wchan
   gdb -q -p <pid> -ex "thread apply all bt" -ex "detach" -ex "quit"
   ```

   线程全部卡在 `futex_wait`/`mutex_lock` 时查锁顺序与持有者；卡在 `D` 状态且 `stack` 指向 I/O 时查磁盘/网络；用户态栈用 `pstack`（若安装）或 `gdb` 抓。

5. **`fork` 失败专项**：

   ```bash
   ulimit -u                                   # 用户进程数上限
   cat /proc/sys/kernel/pid_max                # 系统 PID 上限
   cat /sys/fs/cgroup/pids.current /sys/fs/cgroup/pids.max   # cgroup v2
   ps -eo stat | grep -c '^Z'                  # 僵尸数量
   ```

   依次排除：僵尸堆积、`RLIMIT_NPROC`、cgroup `pids.max`、`pid_max`、内存不足（COW 页表或栈分配失败）。

### 工程实践建议

- **子进程必须有明确归宿**：父进程统一走 `waitpid` 循环或 `SIGCHLD` 处理；容器 PID 1 用 `tini`/`--init`；不要在业务代码里「只 fork 不 wait」。
- **多线程程序尽量不 fork 后跑逻辑**：需要起子进程就用 `posix_spawn` 或 `fork` 后立刻 `execve`；确实要 `fork` 时先 `fflush`，并用 `pthread_atfork` 处理锁。
- **线程池/协程池要设上限并监控**：CPU 密集按核数配，I/O 密集按等待比配；把线程数、`context-switches`、`runqlat`、`VmRSS` 纳入监控告警，而不是等 OOM。
- **区分用户态栈与内核栈的排障工具**：用户态崩溃看 core/`bt`/`info proc mappings`；内核态看 `/proc/<pid>/stack`、dmesg、`perf`；不要拿用户 `gdb` 的栈去解释内核卡死。
- **内核练习里的自检顺序**：先单线程 `ctx_switch` 往返（`A → B → A`），再加时钟抢占，再加 `fork`；每加一层都用串口日志确认 `current`、`IF`、`esp`、`CR3` 四个值。
- **版本说明**：`strace -e trace=process`、`pidstat -t` 来自 `strace`/`sysstat` 软件包，各发行版参数一致；`/sys/fs/cgroup/pids.current` 是 cgroup v2 路径，cgroup v1 需查 `/sys/fs/cgroup/pids/<...>/pids.current`；容器内 `strace` 需要 ptrace 权限。`perf` 在部分云主机/容器因 `perf_event_paranoid` 受限，可调低该值或改用 `pidstat`。

## 实战小任务

**目标**：用 20–30 分钟，用 `strace` 观察一条 shell 命令的「fork → exec → wait」全过程，并亲手制造、观察、清理一个僵尸进程。

**步骤**：

1. 观察 shell 起子进程的系统调用：

   ```bash
   strace -f -e trace=process -o /tmp/proc.log sh -c '/bin/echo hello'
   ```

   打开 `/tmp/proc.log`，找出 `clone`/`fork`/`vfork`、`execve`、`wait4` 三类调用，标出 PID 变化。

2. 制造一个僵尸：运行下面的程序，父进程 fork 出子进程后子进程立刻退出，但父进程故意 30 秒不 `wait`：

   ```python
   # zombie_lab.py —— 父进程不 wait，制造 ZOMBIE 供观察
   import os, time
   pid = os.fork()
   if pid == 0:
       os._exit(0)                 # 子进程立即退出
   print(f"parent={os.getpid()} child={pid}", flush=True)
   time.sleep(30)                  # 30 秒内子进程是 ZOMBIE
   ```

   运行 `python3 zombie_lab.py`，在**另一个终端**执行：

   ```bash
   ps -eo pid,ppid,stat,comm | awk '$3 ~ /^Z/'
   ps -o pid,ppid,stat,wchan:20,comm --ppid <上面打印的 parent pid>
   ```

3. 观察 30 秒后父进程退出，僵尸被谁回收？如果父进程一直不退出且不断 fork，会发生什么（用 `ulimit -u` 和 `fork` 返回值验证）？

4. 修复：在父进程里加 `os.waitpid(pid, 0)` 后再 sleep，重复步骤 2，确认 `ps` 里不再出现 `Z`。

**预期输出**：

- `strace` 日志中能看到类似（PID/参数随环境不同）：

  ```text
  clone(child_stack=NULL, flags=CLONE_CHILD_CLEARTID|...|SIGCHLD, ...) = 12346
  execve("/bin/echo", ["/bin/echo", "hello"], ...) = 0
  write(1, "hello\n", 6) = 6
  exit_group(0) = ?
  wait4(12346, [{WIFEXITED(s) && WEXITSTATUS(s) == 0}], 0, NULL) = 12346
  ```

- 僵尸观察窗口内：

  ```text
  12345 12345 Z    python3
  ```

  `STAT` 为 `Z`，`COMMAND` 可能显示 `<defunct>`；`ps -o ... --ppid` 能看到该子进程的 `ppid` 正是父进程。

**验收标准**：

- 能在 `strace` 日志里指出哪一行创建子进程、哪一行替换程序、哪一行回收退出码，并解释三者与 `fork`/`exec`/`wait` 的对应关系。
- 能复现 `Z` 状态并说明为什么 `kill -9` 杀不掉僵尸（进程已死，只剩 PCB/退出码等父进程收割）。
- 修复后 `ps` 里不再出现僵尸，且父进程正常结束。
- 能说清「父进程先退出」时子进程会变成什么、由谁回收。

**可选扩展**：

- 用 `strace -f -e trace=process` 跑 `python3 fork_once.py`，对比 `os.fork()` 与 `os.waitpid()` 产生的系统调用。
- 写一个 `SIGCHLD` 处理器 + `waitpid(-1, &st, WNOHANG)` 循环的 C 小程序，用 `strace` 观察僵尸被及时回收。
- 用 `gcc -pthread` 写 16 线程与 4 线程两个版本做同样计算，`perf stat -e context-switches` 对比切换次数与耗时。

## 本章小结

- 进程是「独立地址空间 + 执行上下文 + 内核元数据 + 双栈」的运行实例；线程共享地址空间但有独立栈与寄存器上下文；协程是用户态协作式执行流，切换最便宜但默认不并行。
- 每个进程必须有独立内核栈：用户栈不可信、异常处理需要完好栈；教学内核用 `KSTACK_VADDR(i)` 把各进程内核栈错开，靠切 `CR3` 隔离。
- 上下文切换的本质是「保存被调用者保存寄存器 + 换栈指针 + `ret`」；`eip` 由 `call` 压栈，caller-saved 寄存器由调用方负责。新线程首次入场要补 `sti` 跳板，`current` 必须在切换前更新。
- `fork` 复制 `trapframe` 并把子进程 `eax` 置 0，所以返回两次；`exec` 换掉用户地址空间但保留 PID；COW 让 `fork+exec` 只复制页表与少量写时页。
- 僵尸是已退出未收割，父进程用 `wait`/`SIGCHLD` 处理；孤儿交给 PID 1；容器里 PID 1 不自动收尸是高频线上问题。
- 排障工具箱：`ps -eo ...`/`ps -eLf`、`top -H`、`strace -f -e trace=process`、`perf stat`、`/proc/<pid>/status`；先确认状态与父子，再抓系统调用与线程栈。

## 动手练习与思考题

1. **cdecl ABI 寄存器分析**：在 32 位 xv6 的 `swtch.S` 中，假设把 `pushl %edi` 和 `popl %edi` 删掉，程序大概率还能运行几秒但最终会出现难以复现的诡异崩溃。请从编译器寄存器分配的角度解释为什么。

<details>
<summary>参考答案与解题思路</summary>

`%edi` 在 x86 cdecl ABI 中属于 **callee-saved（被调用者保存）寄存器**。调用 `swtch` 的 C 代码（如 `scheduler()` 与 `sched()`）有权把循环变量、结构体指针 `struct proc *p` 长期缓存在 `%edi` 中，并坚信调用 `swtch()` 返回后 `%edi` 的值与调用前完全一致。删除对 `%edi` 的保存/恢复后，新切回的进程可能从 `%edi` 读到另一个进程遗留的指针或计数，导致跨进程数据损坏、野指针解引用等延迟爆雷的隐蔽 Bug。

顺着这条线还可以追问：如果把 `%ebx`、`%esi`、`%ebp` 的保存也删了会怎样？通常崩溃会来得更快（`%ebp` 被用来做栈帧寻址，返回后立刻踩错栈）。原则是：ABI 只要求 callee-saved 寄存器在函数返回时保持不变，任何绕过 ABI 的「省事」都会以跨函数、跨进程的状态污染形式报复。

</details>

2. **写时复制（COW）内存开销计算**：某服务器进程驻留内存 `512 MB`（页大小 `4 KB`），使用四级页表（忽略大页，仅统计实际叶节点 PTE，每项 8 字节，每张 4 KB 页表含 512 项）。该进程执行 `fork()` 后，子进程仅修改了 `256` 个分散在不同页的字节便调用 `_exit(0)`。若忽略高层 PGD/PUD/PMD 表，比较朴素拷贝与 COW 各自需要复制的物理内存量（以 MB 计）及节省比例。

<details>
<summary>参考答案与解题思路</summary>

- 进程总数据页数：`512 MB / 4 KB = 131072` 页。
- 最小叶节点页表数（每表 512 项覆盖 `512 × 4 KB = 2 MB`）：`131072 / 512 = 256` 张页表，总大小 `256 × 4 KB = 1 MB`。
- **朴素 fork**：复制全部数据页 `512 MB` + 叶页表 `1 MB` = **`513 MB`**。
- **COW fork**：仅复制叶页表 `1 MB` + 子进程实际写入触发缺页的 256 个数据页（`256 × 4 KB = 1 MB`）= **`2 MB`**。
- **节省比例**：`(513 - 2) / 513 ≈ 99.61%`。

注意 256 个字节若落在同一页只会触发一次复制；题目特意说「分散在不同页」，就是 `256` 次 4 KB 复制。真实系统还要算 PTE 本身（每页 8 字节、每页表 4 KB）与页表项清零，但量级不变。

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
- `i = 2`：`4` 次 `fork`，新增 `4` 个子进程（打印 `C2`），总数 **`8` 个进程**（`2^3 = 8`）。

行缓冲下每次 `printf` 带 `\n` 会立刻 `write` 刷出，因此共输出 `1 + 2 + 4 = 7` 行：`C0` 1 行，`C1` 2 行，`C2` 4 行。

**延伸**：如果输出重定向到文件（全缓冲），缓冲区里未刷出的 `C0\n` 会被后续 `fork` 复制到子进程，最终行数可能多于 7 行，这正是「fork 前要 `fflush`」的原因。

</details>

4. **代码改造思考**：在上面的 `mini_switch.c` 中，为什么 `worker_a` 退出前不能直接写 `return;` 而不调 `task_yield_to(&main_task)`？实际代码通过 `task_trampoline` 包裹了 `entry()`，这带来什么好处？

<details>
<summary>参考答案与解题思路</summary>

若没有 `task_trampoline` 而直接把 `worker_a` 的地址压作首次 `ret` 目标，则 `worker_a` 执行 `ret` 返回时，栈上已经没有任何合法返回地址，CPU 会弹出越界垃圾值并直接 `SIGSEGV` 段错误。通过 `task_trampoline` 作为统一外层壳，`worker_a` 的 `return` 会正常返回到 `task_trampoline` 内部，随即把状态标记为 `DONE` 并主动 `task_yield_to(&main_task)` 安全归还控制权。真实 OS 内核也采用完全相同的手法：新建用户进程返回前统一落入 `forkret` / `ret_from_fork` 跳板完成锁释放与 `iret`。

另一个细节：`task_trampoline` 本身也是通过 `ret` 进入的，它需要 `current` 已经指向目标任务（由 `task_yield_to` 在切换前更新），并在结束时切回主任务；否则会出现「任务完成了但 `current` 还指着它」的状态错乱。

</details>
