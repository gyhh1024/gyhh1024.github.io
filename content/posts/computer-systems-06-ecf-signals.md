---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 6
series_title: 计算机系统原理
tags: [进程, 信号, 操作系统]
title: 计算机系统原理 06 · 异常控制流、进程控制与信号机制
summary: 梳理四类硬件异常与进程生命周期，剖析 Linux 信号位图与非排队特性、异步信号安全准则、sigprocmask 竞态修复及非局部跳转。
---

## 本章目标与前置知识

前五章里，控制流只因 `jmp`、`call`、`ret` 这类程序内部指令而改变。但在真实系统中，网卡突然收到数据包、用户按下 `Ctrl+C`、指令触发缺页异常、或者子进程悄悄退出——这些来自处理器外部或内核层面的突变，统称为**异常控制流（Exceptional Control Flow, ECF）**。

学完本章后，你应当能够：

- 精准区分**中断、陷阱、故障、终止**四类异常的同步/异步属性、触发来源与返回行为。
- 清晰描述 `fork()`、`execve()`、`waitpid()` 的语义差异，理解僵尸进程回收与前台作业控制（进程组）的工作方式。
- 借助内核 `pending` 与 `blocked` 位图解释 Linux 信号的递送过程，以及为何**同类型未决信号不排队**。
- 牢记**异步信号安全（Async-Signal-Safe）**准则，在信号处理函数中正确保护 `errno` 并杜绝 `printf`/`malloc` 死锁。
- 用 **`sigprocmask` + `sigsuspend`** 彻底消除 `fork`/`addjob`/`SIGCHLD`/`deletejob` 竞态条件与 `pause()` 丢失唤醒。
- 解释 `setjmp`/`longjmp` 与 `sigsetjmp`/`siglongjmp` 保存寄存器快照的原理及 `volatile` 的必要性。

**前置知识**：第 2 章栈帧与寄存器保存约定、第 3 章可执行文件加载概念。

## 四类异常与系统调用的本质

硬件与操作系统共同实现了 ECF 的最底层机制——**异常（Exception）**。处理器通过**异常表（Exception Table，x86-64 上即中断描述符表 IDT）**把每个异常号映射到内核态的对应处理函数。按触发源和返回方式，异常严格分为四类：

| 类别 | 同步 / 异步 | 触发原因 | 返回行为 | 典型实例 |
| --- | --- | --- | --- | --- |
| **中断（Interrupt）** | 异步 | 来自 CPU 外部硬件引脚信号 | 总是返回到**下一条指令** | 时钟中断、磁盘 I/O 完成、网卡收包 |
| **陷阱（Trap）** | 同步 | 有意执行的指令 | 总是返回到**下一条指令** | 系统调用（`syscall`）、调试断点（`int3`） |
| **故障（Fault）** | 同步 | 潜在可恢复的错误条件 | 修复则**重执行当前指令**；否则终止 | 缺页异常（Page Fault）、除零、段错误 |
| **终止（Abort）** | 同步 | 不可恢复的致命硬件错误 | **永不返回**（直接杀进程/宕机） | DRAM 奇偶校验错误、双重故障 |

从这张表能看出一个极其重要的真相：**操作系统提供的一切系统调用（`read`、`write`、`fork`、`mmap`），在底层不过是一条精心设计的陷阱指令 `syscall`**，它将 CPU 特权级从 Ring 3（用户态）切换进 Ring 0（内核态），按 `%rax` 里的系统调用号查表执行内核代码，再通过 `sysret` 返回用户态。

## 进程控制：`fork`、`execve`、`waitpid` 与作业控制

**进程（Process）**是操作系统给每个运行中程序编织的两大幻觉：仿佛独占了 CPU（**逻辑控制流**，实则通过内核定时器中断和上下文切换轮流复用）以及仿佛独占了整个连续内存（**私有虚拟地址空间**，第 7 章详述）。

POSIX/Linux 通过三个正交原语完成进程全生命周期管理：

1. **`fork()` —— 复制自身，一次调用返回两次**：
   内核为子进程创建几乎与父进程相同的虚拟地址空间副本（借助写时复制 COW 避免真正拷贝物理页）、打开文件描述符表副本和唯一的新 PID。**在父进程中返回子进程 PID（$>0$），在子进程中返回 `0`**，失败返回 `-1`。**父子进程谁先被调度执行是完全不确定的**！
2. **`execve(filename, argv, envp)` —— 换壳不换魂**：
   它**不会创建新进程**，而是在**当前进程 PID 不变**的前提下，清空原有代码段、数据段、堆和栈，把新程序 ELF 映射进来并从 `_start` 重新开始执行。成功时**永不返回**，只有出错（如文件不存在）才返回 `-1`。
3. **`waitpid(pid, &status, options)` —— 回收僵尸进程**：
   子进程退出后并不会立刻消失，内核会保留它的退出状态码和资源统计，直到父进程调用 `wait`/`waitpid` 回收——这种“已死亡但未被收尸”的进程叫**僵尸进程（Zombie）**（若父进程先死，孤儿进程会被 PID 1 如 `systemd` 领养并自动回收）。
   - `pid = -1` 表示等待任意子进程；`options = WNOHANG` 表示无已退出子进程时立刻返回 `0`（不阻塞，**信号处理函数必用**）；`WUNTRACED` 同时报告被停止的子进程。
   - 必须用标准宏解析 `status`：`WIFEXITED(st)` + `WEXITSTATUS(st)`（正常退出码），或 `WIFSIGNALED(st)` + `WTERMSIG(st)`（被信号杀死）。

### 进程组与 Shell 作业控制

在终端里运行管道 `cat file | grep foo` 时，两个进程共同组成一个**进程组（Process Group）**。Shell 在 `fork()` 出子进程后、`execve()` 前，必须调用 **`setpgid(0, 0)`** 把后台作业放进独立的进程组——否则当你在前台按下 `Ctrl+C`（终端驱动向**整个前台进程组**广播 `SIGINT`）或 `Ctrl+Z`（广播 `SIGTSTP`）时，无辜的后台任务也会跟着一起惨遭牵连！

## Linux 信号机制：`pending`、`blocked` 位图与不排队陷阱

**信号（Signal）**是内核发给进程的极简“软件中断”通知，用来表达某类事件发生（如 `SIGINT=2`、`SIGKILL=9`、`SIGSEGV=11`、`SIGPIPE=13`、`SIGALRM=14`、`SIGTERM=15`、`SIGCHLD=17`）。注意 **`SIGKILL` 和 `SIGSTOP` 绝对不可被捕获、阻塞或忽略**。

内核为每个进程维护了两个至关重要的比特位向量（以标准信号 1～31 为例，每位对应一个信号编号）：

- **`pending`（未决位图）**：某信号已经被发送、但目标进程尚未处理时，对应比特位置 `1`。
- **`blocked`（阻塞掩码位图）**：进程通过 `sigprocmask` 显式屏蔽的信号集合，对应比特位置 `1` 时暂缓递送。

当进程从内核态准备切回用户态时（比如系统调用刚返回或时钟中断结束），内核会计算如下交集：

$$
\text{deliverable} = \text{pending} \mathbin{\&} (\sim \text{blocked})
$$

若结果非零，内核选出编号最小的置位信号 $k$，将 `pending` 的第 $k$ 位清零，并在用户栈上构造信号帧，把 `%rip` 重定向到用户注册的信号处理函数 `handler(k)`；处理函数返回时执行 `sigreturn` 系统调用，恢复被中断前的寄存器与控制流继续运行！

```svg
<!-- caption: 图 6-1：内核维护的 pending 与 blocked 信号位图及信号递送至 handler 再经 sigreturn 返回用户态的完整流程 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrS" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arrG2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="269" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">Linux 信号内核位图与递送时序（仅保留 1 bit → 同类未决信号不排队！）</text>

  <!-- Left panel: Kernel bitmaps -->
  <rect x="24" y="52" width="320" height="206" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="184" y="74" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">内核 task_struct 中的位图（示意低位）</text>

  <!-- Bit headers: SIGINT(2), SIGKILL(9), SIGTERM(15), SIGCHLD(17) -->
  <text x="128" y="96" text-anchor="middle" font-size="10" fill="var(--svg-muted)">INT(2)</text>
  <text x="186" y="96" text-anchor="middle" font-size="10" fill="var(--svg-muted)">USR1(10)</text>
  <text x="244" y="96" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TERM(15)</text>
  <text x="302" y="96" text-anchor="middle" font-size="10" fill="var(--svg-muted)">CHLD(17)</text>

  <!-- pending row -->
  <text x="64" y="122" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-amber)">pending</text>
  <rect x="104" y="104" width="48" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="128" y="122" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-amber)">1</text>
  <rect x="162" y="104" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="186" y="122" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>
  <rect x="220" y="104" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="244" y="122" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>
  <rect x="278" y="104" width="48" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="302" y="122" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-green)">1</text>

  <!-- blocked row -->
  <text x="64" y="160" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-rose)">blocked</text>
  <rect x="104" y="142" width="48" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="128" y="160" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-rose)">1</text>
  <rect x="162" y="142" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="186" y="160" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>
  <rect x="220" y="142" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="244" y="160" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>
  <rect x="278" y="142" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="302" y="160" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>

  <!-- p & ~b row -->
  <line x1="36" y1="181" x2="332" y2="181" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="64" y="206" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">p &amp; ~b</text>
  <rect x="104" y="188" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="128" y="206" text-anchor="middle" font-size="12" fill="var(--svg-muted)">0 (屏蔽)</text>
  <rect x="162" y="188" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="186" y="206" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>
  <rect x="220" y="188" width="48" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="244" y="206" text-anchor="middle" font-size="13" fill="var(--svg-muted)">0</text>
  <rect x="278" y="188" width="48" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="302" y="206" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">1 递送!</text>

  <text x="184" y="242" text-anchor="middle" font-size="10.5" fill="var(--svg-rose)">若 2 个子进程同时退出，SIGCHLD 位只置 1 次！</text>

  <!-- Right panel: Delivery timeline -->
  <rect x="366" y="52" width="370" height="206" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="551" y="74" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">用户态与内核态切换递送路径</text>

  <!-- User main flow -->
  <rect x="386" y="96" width="110" height="44" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="441" y="116" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">主程序执行</text>
  <text x="441" y="131" text-anchor="middle" font-size="10" fill="var(--svg-muted)">I_curr（被中断）</text>

  <!-- Kernel check -->
  <rect x="526" y="96" width="190" height="44" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="621" y="115" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-amber)">内核返回用户态前检查</text>
  <text x="621" y="131" text-anchor="middle" font-size="10" fill="var(--svg-muted)">清 pending[17]；暂阻塞同类信号</text>

  <!-- Signal handler -->
  <rect x="526" y="182" width="190" height="54" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="621" y="203" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-green)">sigchld_handler(17)</text>
  <text x="621" y="220" text-anchor="middle" font-size="10" fill="var(--svg-muted)">while(waitpid(-1,...,WNOHANG)&gt;0)</text>

  <!-- Resume main -->
  <rect x="386" y="182" width="110" height="54" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="441" y="205" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-teal)">恢复主程序</text>
  <text x="441" y="222" text-anchor="middle" font-size="10" fill="var(--svg-muted)">从 I_next 继续执行</text>

  <!-- Arrows -->
  <line x1="496" y1="118" x2="522" y2="118" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arrS)"/>
  <line x1="621" y1="140" x2="621" y2="178" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arrS)"/>
  <text x="676" y="164" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">构造信号帧</text>
  <line x1="526" y1="209" x2="500" y2="209" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arrG2)"/>
  <text x="513" y="176" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-green)">sigreturn</text>
  <path d="M 513 181 L 513 203" fill="none" stroke="var(--svg-green)" stroke-width="1" stroke-dasharray="2 2"/>
</svg>
```

> [!WARNING]
> **因为 `pending` 里每种标准信号只有 1 个比特，所以同类型未决信号绝不排队！** 若当前正在处理一个 `SIGCHLD`（内核默认阻塞同类信号），此时又同时有 3 个子进程退出，`pending[17]` 只会被反复置 `1`，处理器最多再运行 1 次！如果处理器里只写了一句 `waitpid(-1, &status, 0)` 而非 `while` 循环，另外两个子进程就会**永久沦为僵尸进程**。所以正确写法永远是 **`while ((pid = waitpid(-1, &status, WNOHANG)) > 0)`**！

另外，务必使用现代 POSIX **`sigaction`**（而非老式不可靠的 `signal()`）安装处理函数，并开启 `SA_RESTART` 标志，以便被信号中断的慢系统调用（如 `read`）能够自动重启。

### 信号嵌套、实时信号与 Shell 前台转发

在工程实践里，围绕 `sigaction` 还有三个经常被追问的底层细节：

1. **嵌套阻塞与 `sa_mask`**：内核调用某信号 `sig` 的处理函数期间，会**自动**将 `sig` 加入当前进程的 `blocked` 位图，防止处理函数被自己重入；如果你同时希望屏蔽另一类信号（例如在处理 `SIGINT` 时顺便屏蔽 `SIGCHLD`，避免两者并发操作同一张作业表），只需把 `SIGCHLD` 提前填进 `sa.sa_mask` 集合，处理函数返回时内核会自动恢复原掩码。
2. **标准信号 vs 实时信号**：编号 1～31 的标准信号采用 1-bit 位图记录，**不排队、无固定先后顺序**（仅按小编号优先）；而编号 `SIGRTMIN`～`SIGRTMAX`（Linux 通常 34～64）的**实时信号（Real-Time Signals）**在内核中由独立链表队列维护，**支持排队并可借 `sigqueue` 附带一个整型或指针载荷**，适合精密定时器或事件通知。
3. **Shell 信号转发原则**：当你启动一个交互式迷你 Shell 时，Shell 自己始终待在独立进程组里，它捕获 `SIGINT`（`Ctrl+C`）和 `SIGTSTP`（`Ctrl+Z`）后不能自杀，而要找出当前前台作业的进程组 ID（`fgpid`），然后调用 **`kill(-fgpid, SIGINT)`**——注意负号极其关键！传正数 `pid` 只会发给单个进程，传负数 `-fgpid` 才会把信号精准广播给整个前台作业进程组（例如 `cat | grep` 的全部成员）。

## 异步信号安全（Async-Signal-Safe）准则

信号处理函数与主程序**共享同一套全局变量、堆分配器、标准 I/O 缓冲和 `errno`**，却可能在主程序执行到任意一条机器指令的瞬间强行插队！这带来了极高危的重入（Reentrancy）风险：

1. **禁止在处理器里调用 `printf`、`malloc`、`free`、`exit`、`strerror`**：假设主程序刚拿到 `malloc` 内部堆锁（或 `stdout` 缓冲锁），信号突然打断它，处理器里再调一次 `printf` 或 `malloc` 尝试抢同一把锁——**进程立刻永久死锁或损坏堆结构！**
2. **只调用 POSIX 异步信号安全函数**：例如 `write`、`_exit`、`waitpid`、`sigprocmask`、`kill`、`sigsuspend` 等（本质是直接系统调用或纯寄存器/栈操作，无全局锁）。
3. **保存与恢复 `errno`**：处理器内调用 `waitpid` 或 `write` 会覆盖全局 `errno`，必须在函数入口 `int olderrno = errno;`，出口 `errno = olderrno;`。
4. **共享标志位声明为 `volatile sig_atomic_t`**：`volatile` 阻止编译器把它缓存进寄存器导致主循环永远读不到更新（死循环）；`sig_atomic_t` 保证单次读写不可被信号撕裂。

## 消除并发竞态：`sigprocmask` 与 `sigsuspend`

看一个经典的 Shell 作业管理**竞态条件（Race Condition）**：

```c
/* 错误示范：存在致命竞态！ */
pid = fork();
if (pid == 0) { execve(...); }
addjob(pid);     /* 父进程把子进程加入作业表 */
```

假设子进程运行极快，在父进程刚从 `fork()` 返回、**还没来得及执行 `addjob(pid)` 之前**，内核切到子进程跑完了任务并退出！内核向父进程递送 `SIGCHLD`，处理器立刻调 `deletejob(pid)`——此时作业表里根本还没有 `pid`，删除扑了个空！随后父进程恢复执行 `addjob(pid)`，**这个早已死去的僵尸任务就永远赖在作业表里泄漏了！**

同样经典的还有等待信号时的 **`pause()` 丢失唤醒**：写 `while (!flag) pause();`，若 `SIGCHLD` 恰好落在检查 `!flag` 之后、调用 `pause()` 之前的纳秒级缝隙里，信号已经处理完了，`pause()` 却会**永久睡死**！

解决这两大顽疾的唯一正确范式是：**用 `sigprocmask` 构造临界区原子化顺序，用 `sigsuspend` 原子地“解除阻塞并休眠”**。下面对比竞态时序与修复后时序：

```svg
<!-- caption: 图 6-2：addjob/deletejob 竞态条件时序 vs 使用 sigprocmask 阻塞 SIGCHLD 后的无竞态时序 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrT" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
    <marker id="arrR2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="254" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">经典父子进程竞态条件与 sigprocmask 临界区保护对比</text>

  <!-- Left: Buggy Race -->
  <rect x="24" y="50" width="340" height="196" rx="8" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="194" y="72" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-rose)">❌ 错误时序：无 sigprocmask 保护</text>

  <line x1="110" y1="88" x2="110" y2="230" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="3 3"/>
  <line x1="278" y1="88" x2="278" y2="230" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="3 3"/>
  <text x="110" y="90" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">父进程</text>
  <text x="278" y="90" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">子进程 / Handler</text>

  <rect x="52" y="100" width="116" height="24" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="110" y="116" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">1. fork()</text>

  <rect x="220" y="122" width="116" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="278" y="138" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">2. 秒退 → SIGCHLD</text>

  <rect x="44" y="152" width="132" height="26" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="110" y="169" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">3. deletejob(空操作!)</text>
  <line x1="220" y1="138" x2="178" y2="160" stroke="var(--svg-rose)" stroke-width="1.6" marker-end="url(#arrR2)"/>

  <rect x="52" y="188" width="116" height="24" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-rose)"/>
  <text x="110" y="204" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">4. addjob(幽灵!)</text>
  <text x="194" y="234" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-rose)">结果：死去任务永久泄漏在作业表中！</text>

  <!-- Right: Fixed with sigprocmask -->
  <rect x="388" y="50" width="348" height="196" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="562" y="72" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">✅ 正确时序：阻塞 SIGCHLD 包裹 fork + addjob</text>

  <line x1="478" y1="88" x2="478" y2="230" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="3 3"/>
  <line x1="650" y1="88" x2="650" y2="230" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="3 3"/>
  <text x="478" y="90" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">父进程</text>
  <text x="650" y="90" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">子进程 / Handler</text>

  <!-- Blocked shade -->
  <rect x="406" y="98" width="144" height="90" rx="6" fill="var(--svg-green-soft)" opacity="0.45" stroke="var(--svg-green)" stroke-dasharray="4 2"/>
  <rect x="414" y="102" width="128" height="22" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="478" y="117" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-green)">block(SIGCHLD)</text>

  <rect x="424" y="128" width="108" height="22" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="478" y="143" text-anchor="middle" font-size="10" fill="var(--svg-ink)">fork() + addjob()</text>

  <rect x="588" y="130" width="124" height="26" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="650" y="147" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">退出 → pending 挂起</text>

  <rect x="414" y="158" width="128" height="22" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="478" y="173" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-teal)">unblock(SIGCHLD)</text>

  <rect x="414" y="192" width="128" height="24" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="478" y="208" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">递送 → deletejob ✓</text>
  <line x1="650" y1="156" x2="544" y2="200" stroke="var(--svg-muted)" stroke-width="1.5" marker-end="url(#arrT)"/>

  <text x="562" y="234" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">结果：子进程退出再早，也必等 addjob 完成后才删除！</text>
</svg>
```

> [!CAUTION]
> **子进程继承父进程的 `blocked` 信号掩码！** 因此 `fork()` 之后，子进程分支在调用 `execve()` **之前**，必须调用 `sigprocmask(SIG_SETMASK, &prev_mask, NULL)` 恢复原来的信号掩码，否则新程序启动后会诡异地屏蔽掉 `SIGCHLD`！

## 非局部跳转：`setjmp` / `longjmp` 与 `sigsetjmp`

在需要从深层递归解析器立刻跳回顶层错误恢复点（类似 C 语言里的“异常机制”）时，可以使用 `<setjmp.h>`：

- `setjmp(jmp_buf env)` 将当前的 `%rip`、`%rsp`、所有 callee-saved 寄存器快照存入 `env`，**首次调用返回 `0`**。
- `longjmp(jmp_buf env, int val)` 直接恢复那份寄存器快照并跳回 `setjmp` 的位置，令那一次 `setjmp` 像**返回 `val`**（若 `val==0` 则返回 `1`）一样再次恢复执行——注意 **`setjmp` 永不返回一次，而是可能返回多次**！
- **关键坑点**：在 `setjmp` 与 `longjmp` 之间被修改过的普通局部变量，若编译器优化时放进了 callee-saved 寄存器，回跳时会被**还原成旧值**！只有声明为 **`volatile`** 的变量才能保证读到最新内存值。此外，在信号处理函数里执行跳转务必使用 **`sigsetjmp`/`siglongjmp`**，以同步恢复被内核自动屏蔽的信号掩码。

## 完整可运行 C 示例：无竞态多子进程回收

保存为 `sig_demo.c`，用 `gcc -std=c11 -O2 -Wall -Wextra sig_demo.c -o sig_demo && ./sig_demo` 在 Linux 上编译运行：

```c
#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

/* 异步信号安全的字符串输出 helper（只调用 write，不碰 stdio 缓冲锁） */
static void sio_puts(const char *s) {
    size_t len = 0;
    while (s[len] != '\0') len++;
    (void)!write(STDOUT_FILENO, s, len);
}

#define MAX_CHILDREN 3
static volatile sig_atomic_t g_reaped = 0;
static volatile pid_t g_jobs[MAX_CHILDREN];

/* SIGCHLD 处理函数：保存 errno + while 非阻塞循环回收所有已退出子进程 */
static void sigchld_handler(int sig) {
    (void)sig;
    int old_errno = errno;
    int status;
    pid_t pid;

    while ((pid = waitpid(-1, &status, WNOHANG)) > 0) {
        for (int i = 0; i < MAX_CHILDREN; ++i) {
            if (g_jobs[i] == pid) {
                g_jobs[i] = 0;
                break;
            }
        }
        g_reaped++;
        sio_puts("[handler] reaped a child safely\n");
    }
    errno = old_errno;
}

int main(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = sigchld_handler;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_RESTART;
    if (sigaction(SIGCHLD, &sa, NULL) < 0) {
        perror("sigaction");
        return 1;
    }

    sigset_t mask_chld, prev_mask;
    sigemptyset(&mask_chld);
    sigaddset(&mask_chld, SIGCHLD);

    for (int i = 0; i < MAX_CHILDREN; ++i) {
        /* 1. fork 前先阻塞 SIGCHLD，杜绝子进程秒退引发竞态 */
        sigprocmask(SIG_BLOCK, &mask_chld, &prev_mask);
        pid_t pid = fork();
        if (pid < 0) {
            perror("fork");
            sigprocmask(SIG_SETMASK, &prev_mask, NULL);
            return 1;
        }
        if (pid == 0) {
            /* 2. 子进程务必恢复原信号掩码后再干活或 execve */
            sigprocmask(SIG_SETMASK, &prev_mask, NULL);
            usleep((useconds_t)(10000 * (MAX_CHILDREN - i)));
            _exit(i); /* 子进程退出建议用 _exit，避免重复刷新父进程 stdio 缓冲 */
        }
        /* 3. 父进程安全登记作业表，再解除阻塞 */
        g_jobs[i] = pid;
        sigprocmask(SIG_SETMASK, &prev_mask, NULL);
    }

    /* 4. 用 sigsuspend 原子地“解除阻塞并等待”，彻底消除 pause() 丢失唤醒 */
    sigprocmask(SIG_BLOCK, &mask_chld, &prev_mask);
    while (g_reaped < MAX_CHILDREN) {
        sigsuspend(&prev_mask);
    }
    sigprocmask(SIG_SETMASK, &prev_mask, NULL);

    printf("[main] all %d children reaped cleanly!\n", (int)g_reaped);
    return 0;
}
```

预期输出如下（三个子进程退出时机交错，但每次都会完整、安全地全部回收，绝不会泄漏僵尸进程或死锁）：

```text
[handler] reaped a child safely
[handler] reaped a child safely
[handler] reaped a child safely
[main] all 3 children reaped cleanly!
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `fork()` 前 `printf("hi")`（无 `\n`）结果屏幕打印了两份 `"hi"` | `fork` 复制了用户态 `stdout` 全缓冲/行缓冲副本，父子退出时各刷一次 | `fork` 前先 `fflush(stdout)`；子进程异常退出用 `_exit` 而非 `exit` |
| 并发拉起 10 个子进程后 `ps` 里残留几个 `<defunct>` 僵尸 | `SIGCHLD` 不排队，处理函数只调用了一次 `waitpid` | 必须改为 `while ((pid = waitpid(-1, &st, WNOHANG)) > 0)` |
| 压测时程序偶发彻底卡死（无 CPU 占用） | 在信号处理函数里调用了 `printf`/`malloc`/`syslog` 导致**自死锁** | 只使用 POSIX async-signal-safe 函数；或使用 `signalfd` 转成事件循环处理 |
| `while (!done) pause();` 偶尔永久挂起 | `SIGCHLD` 发生在判断 `!done` 和进入 `pause` 之间的竞态窗口 | 改用 `sigprocmask` 阻塞 + `while (!done) sigsuspend(&prev)` |
| Shell 后台命令 `sleep 10 &` 被 `Ctrl+C` 一并杀掉 | 未调用 `setpgid(0, 0)` 把子进程独立出前台进程组 | `fork` 后子进程立即执行 `setpgid(0, 0)` |

## 本章小结

本章走完了操作系统对控制流最惊心动魄的干预机制：中断、陷阱、故障、终止四类异常构成了内核接管硬件的唯一入口；`fork`、`execve`、`waitpid` 和进程组管理勾勒出 Unix 进程模型；Linux 信号用 `pending`/`blocked` 位图实现极轻量异步通知，却也带来了“不排队”“重入死锁”“`errno` 污染”“`addjob/deletejob` 竞态”等经典工程挑战——而 `sigaction`、`while(waitpid(..., WNOHANG))`、异步信号安全函数、`sigprocmask` 临界区与 `sigsuspend` 共同组成了铁桶般的防御组合。

在讨论 `fork()` 时我们反复提到了一个词——**写时复制（COW）与私有虚拟地址空间**。下一章我们将揭开现代操作系统最宏伟的魔术之一：**x86-64 四级页表地址翻译、TLB、`mmap` 与从零手写一个带边界标记和即时合并的 C 动态内存分配器（`malloc`/`free`/`realloc`）**！

## 动手练习与思考题

**练习 1**：下面这段程序（假设 `fork` 均成功且 `stdout` 实时刷新）一共会打印多少行 `"hello"`？请画出进程树说明。

```c
int main(void) {
    for (int i = 0; i < 3; ++i) {
        fork();
    }
    printf("hello\n");
    return 0;
}
```

<details>
<summary>参考答案与解题思路</summary>

共打印 **`8`** 行（$2^3 = 8$）。进程树演化如下：
- 初始（$i=0$ 前）：1 个进程（P0）。
- $i=0$ 后：P0 → 分裂出 P1，共 2 个进程。
- $i=1$ 后：P0、P1 各分裂一次，新增 P2、P3，共 4 个进程。
- $i=2$ 后：4 个进程各分裂一次，共 **8 个进程**。
每个进程都会走出循环并执行一次 `printf("hello\n")`。

</details>

**练习 2**：为什么不能把主循环里的等待逻辑写成下面这样？请构造一个精确的线程/信号交错时序让它彻底失效。

```c
volatile sig_atomic_t ready = 0;
/* 假设 SIGCHLD 处理函数把 ready 置为 1 */
while (!ready) {
    pause();
}
```

<details>
<summary>参考答案与解题思路</summary>

构造**丢失唤醒（Lost Wakeup）**时序：
1. 主程序检查条件 `!ready`，此时 `ready == 0`，判断为真，准备进入 `while` 循环体。
2. **恰好在 `cmp` 结束、调用 `pause()` 之前**，CPU 发生上下文切换，子进程退出，`SIGCHLD` 被递送！
3. `sigchld_handler` 执行完毕，把 `ready` 置为 `1`。
4. 主程序恢复执行，盲目进入 `pause()` 休眠！由于之后再也没有新的信号到来，**主程序将永久卡死，哪怕 `ready` 早已变成了 `1`！**

修复：用 `sigprocmask` 提前阻塞 `SIGCHLD`，然后在 `while (!ready) sigsuspend(&prev_mask);` 中由内核**原子地**解除阻塞并挂起进程。

</details>

**练习 3**：在 `sigaction` 信号处理函数中，若不小心修改了一个需要长久保留的全局错误状态，为什么说“哪怕处理函数只是调用 `waitpid` 然后直接 `return`”，也可能导致主程序里的 `perror("read")` 打印出错误的原因？

<details>
<summary>参考答案与解题思路</summary>

因为 `errno` 是线程/进程共享状态（在单线程下即全局槽位）。当主程序刚经历一次失败的系统调用并设好了 `errno = EAGAIN`，**还没来得及读取 `errno`** 时信号插队进来，处理函数循环调 `waitpid(-1, &st, WNOHANG)` 直到没有子进程时，`waitpid` 返回 `-1` 并把 **`errno` 覆写成 `ECHILD`**！信号返回后主程序读到的就是被污染的 `ECHILD`。因此任何可能触发系统调用的信号处理函数，都必须在首行 `int old_errno = errno;`，在所有出口前 `errno = old_errno;`。

</details>

**练习 4**：在 `setjmp`/`longjmp` 示例中，假设有 `int a = 1; volatile int b = 2;`。在 `setjmp` 返回 `0` 之后修改为 `a = 10; b = 20;`，再触发 `longjmp(buf, 1)`。开启 **`-O2`** 优化编译后，在 `setjmp` 返回 `1` 的分支里打印 `a` 和 `b`，可能看到什么值？为什么？

<details>
<summary>参考答案与解题思路</summary>

开启 `-O2` 后，极可能打印出 **`a = 1, b = 20`**（而在 `-O0` 下则是 `a = 10, b = 20`）！
原因在于：
- 普通变量 `a` 在 `-O2` 下被分配进了 **callee-saved 寄存器**（例如 `%rbx`）。调用 `setjmp` 时它保存了当时的寄存器快照 `%rbx = 1`；后来 `a = 10` 只改了寄存器，没碰栈内存；`longjmp` 恢复现场时直接把 `%rbx` 强行还原成了 `1`。
- `volatile int b` 强制编译器把所有读写都落盘到**栈内存**里，`longjmp` 不会回滚已经写进栈内存的值（只要栈帧未被覆盖），因此 `b` 保留了最新的 **`20`**。

</details>
