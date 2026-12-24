---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 6
series_title: 计算机系统原理
tags: [进程, 信号, 操作系统]
title: 计算机系统原理 06 · 异常控制流、进程控制与信号机制
summary: 用程序员视角理解 fork/execve/waitpid、信号位图与异步信号安全：能写无竞态的 SIGCHLD 回收与进程组转发，用 ps/strace/gdb 排查僵尸和卡死，答清 fork/信号/竞态面试题，附排错命令与实战任务。
---

## 本章目标与前置知识

前五章里，控制流只因 `jmp`、`call`、`ret` 这类程序内部指令而改变。但在真实系统中，网卡突然收到数据包、用户按下 `Ctrl+C`、指令触发缺页异常、或者子进程悄悄退出——这些来自处理器外部或内核层面的突变，统称为**异常控制流（Exceptional Control Flow, ECF）**。

学完本章后，你应当能够：

- 说清中断、陷阱、故障、终止四类异常的区别；看到 `SIGSEGV`、`SIGALRM`、`SIGINT` 时知道内核大致走了哪条路径。
- 能用 `fork` + `execve` + `waitpid` 写出不会留下僵尸进程的启动器、守护进程或子进程回收逻辑。
- 能在信号处理函数里只调用 async-signal-safe 函数、保存恢复 `errno`，并用 `volatile sig_atomic_t` 与主循环通信。
- 能用 `sigprocmask` + `sigsuspend` 修复 `addjob/deletejob` 竞态和 `pause()` 丢失唤醒，并解释为什么子进程要恢复信号掩码。
- 能用 `ps`、`/proc/<pid>/status`、`strace`、`gdb` 定位僵尸进程、信号丢失、处理函数自死锁。
- 面试能答：`fork` 为什么返回两次、`SIGKILL` 为什么不能捕获、信号为什么不排队、`volatile` 与 `setjmp` 的坑。

**前置知识**：第 2 章栈帧与寄存器保存约定、第 3 章可执行文件加载概念。本章会把信号位图的集合运算和竞态时序放进折叠块，主流程只保留结论、代码和排错动作。

## 程序员视角：这章用在哪

你每天都在和这一章打交道，只是不一定意识到。Nginx 的 master/worker 模型、`systemd` 管理服务、容器里 PID 1 收尸、Python 的 `subprocess`、Node.js 的 `child_process`、Go 的 `os/exec`，底层都绕不开 `fork`/`execve`/`waitpid` 和信号。线上服务“收到 `SIGTERM` 要优雅退出”“`kill -9` 之后日志没落盘”“容器里出现一堆 `<defunct>` 僵尸”“子进程崩了父进程却不知道”，根因往往就在本章：信号不排队、`SIGCHLD` 没循环 `waitpid`、`SIGPIPE` 默认杀进程、容器 PID 1 不负责回收。

客户端和服务端排错也常用到：`Ctrl+C` 为什么杀掉了不该杀的后台任务（进程组）、`timeout` 命令怎么用 `SIGALRM` 打断阻塞调用、崩溃时如何用 `SIGSEGV` 处理器或 core dump 留下现场、为什么在信号处理器里 `printf` 会把程序卡死。你不一定写操作系统内核，但必须能看懂 `/proc/<pid>/status` 里的信号位图、看懂 `strace` 里的 `clone`/`execve`/`wait4`/`rt_sigaction`，并且写出的子进程管理代码不会留下僵尸。

面试方面，这一章是“操作系统/系统编程”岗位的必考区：`fork` 一次调用两次返回、`fork` 与 `execve` 的区别、僵尸与孤儿、信号为什么不排队、异步信号安全、`sigprocmask` 与 `sigsuspend`、`setjmp/longjmp` 的 `volatile` 陷阱。至于异常表/IDT 的位级布局、信号帧构造、`sigreturn` 汇编、内核 `task_struct` 的字段细节，可以先跳过；需要看内核源码时再回来。

- **后端与运维**：Nginx 用 `SIGHUP` 重载、`SIGTERM`/`SIGQUIT` 退出（不同版本语义略有差异，以所用版本文档为准）；`systemd` 先发 `SIGTERM`、超时再发 `SIGKILL`；容器里 PID 1 忘记回收子进程会产生僵尸，常用 `docker run --init` 或 `tini` 解决。
- **客户端与嵌入式**：`Ctrl+C`、超时、看门狗、崩溃现场保护都靠信号；处理函数里只做“记标志/写管道”，复杂逻辑交给主循环。
- **Shell 与工具链**：后台任务独立进程组、`kill -<pgid>` 广播、`nohup`/`setsid`、`timeout` 的 `SIGALRM`/`SIGTERM`。
- **面试关联**：`fork`/`execve`/`waitpid`、僵尸与孤儿、信号不排队、async-signal-safe、`sigprocmask`/`sigsuspend`、`setjmp` 的 `volatile`。
- **可以先跳过**：IDT/异常表的具体布局、信号帧的逐字段结构、`sigreturn` 汇编、内核调度器实现；把“会写、会查、会解释”练熟更重要。

## 四类异常与系统调用的本质

硬件与操作系统共同实现了 ECF 的最底层机制——**异常（Exception）**。处理器通过**异常表（Exception Table，x86-64 上即中断描述符表 IDT）**把每个异常号映射到内核态的对应处理函数。按触发源和返回方式，异常严格分为四类：

| 类别 | 同步 / 异步 | 触发原因 | 返回行为 | 典型实例 |
| --- | --- | --- | --- | --- |
| **中断（Interrupt）** | 异步 | 来自 CPU 外部硬件引脚信号 | 总是返回到**下一条指令** | 时钟中断、磁盘 I/O 完成、网卡收包 |
| **陷阱（Trap）** | 同步 | 有意执行的指令 | 总是返回到**下一条指令** | 系统调用（`syscall`）、调试断点（`int3`） |
| **故障（Fault）** | 同步 | 潜在可恢复的错误条件 | 修复则**重执行当前指令**；否则终止 | 缺页异常（Page Fault）、除零、段错误 |
| **终止（Abort）** | 同步 | 不可恢复的致命硬件错误 | **永不返回**（直接杀进程/宕机） | DRAM 奇偶校验错误、双重故障 |

从这张表能看出一个极其重要的真相：**操作系统提供的一切系统调用（`read`、`write`、`fork`、`mmap`），在底层不过是一条精心设计的陷阱指令 `syscall`**，它将 CPU 特权级从 Ring 3（用户态）切换进 Ring 0（内核态），按 `%rax` 里的系统调用号查表执行内核代码，再通过 `sysret` 返回用户态。

给程序员的速判口诀：

- **同步还是异步**：由当前指令自己引发的是同步（`SIGSEGV`、缺页、除零）；外部事件随时插进来的是异步（时钟、网卡、`SIGINT`）。
- **返回下一条还是重执行**：中断和陷阱返回下一条；故障修好后重执行当前指令；终止不返回。
- **信号不是异常**：`SIGKILL`、`SIGTERM` 是内核向进程投递的软件通知，不是 CPU 异常；`SIGSEGV` 通常由故障类异常升级而来，但进程也可以自己 `raise(SIGSEGV)`。

## 进程控制：`fork`、`execve`、`waitpid` 与作业控制

**进程（Process）**是操作系统给每个运行中程序编织的两大幻觉：仿佛独占了 CPU（**逻辑控制流**，实则通过内核定时器中断和上下文切换轮流复用）以及仿佛独占了整个连续内存（**私有虚拟地址空间**，第 7 章详述）。

POSIX/Linux 通过三个正交原语完成进程全生命周期管理：

1. **`fork()` —— 复制自身，一次调用返回两次**：
   内核为子进程创建几乎与父进程相同的虚拟地址空间副本（借助写时复制 COW 避免真正拷贝物理页）、打开文件描述符表副本和唯一的新 PID。**在父进程中返回子进程 PID（大于 0），在子进程中返回 0**，失败返回 `-1`。**父子进程谁先被调度执行是完全不确定的**——不要写“父进程一定先跑”或“子进程一定先跑”的假设。
2. **`execve(filename, argv, envp)` —— 换壳不换魂**：
   它**不会创建新进程**，而是在**当前进程 PID 不变**的前提下，清空原有代码段、数据段、堆和栈，把新程序 ELF 映射进来并从 `_start` 重新开始执行。成功时**永不返回**，只有出错（如文件不存在）才返回 `-1`。常见组合是 `fork()` 后子进程调用 `execve()`；如果子进程 `execve` 失败，务必用 `_exit(127)` 之类的短路径退出，不要 `return` 回父进程的代码继续跑。
3. **`waitpid(pid, &status, options)` —— 回收僵尸进程**：
   子进程退出后并不会立刻消失，内核会保留它的退出状态码和资源统计，直到父进程调用 `wait`/`waitpid` 回收——这种“已死亡但未被收尸”的进程叫**僵尸进程（Zombie）**（若父进程先死，孤儿进程会被 PID 1 如 `systemd` 领养并自动回收）。
   - `pid = -1` 表示等待任意子进程；`options = WNOHANG` 表示无已退出子进程时立刻返回 `0`（不阻塞，**信号处理函数必用**）；`WUNTRACED` 同时报告被停止的子进程。
   - 必须用标准宏解析 `status`：`WIFEXITED(st)` + `WEXITSTATUS(st)`（正常退出码），或 `WIFSIGNALED(st)` + `WTERMSIG(st)`（被信号杀死）。不要自己拿 `status` 做位运算猜，宏会随实现变化。
   - `waitpid(-1, &st, WNOHANG)` 返回 `-1` 且 `errno == ECHILD` 表示没有子进程了，这是正常终止条件，不是错误；循环 `while (waitpid(...) > 0)` 正好自然结束。

### 进程组与 Shell 作业控制

在终端里运行管道 `cat file | grep foo` 时，两个进程共同组成一个**进程组（Process Group）**。Shell 在 `fork()` 出子进程后、`execve()` 前，必须调用 **`setpgid(0, 0)`** 把后台作业放进独立的进程组——否则当你在前台按下 `Ctrl+C`（终端驱动向**整个前台进程组**广播 `SIGINT`）或 `Ctrl+Z`（广播 `SIGTSTP`）时，无辜的后台任务也会跟着一起惨遭牵连。

进程组的关键点：

- 终端的前台进程组 ID 记录在终端驱动里；`Ctrl+C` 是整个组一起收 `SIGINT`，不是只发给“当前那个进程”。
- `kill(pid, sig)` 发正数 PID 只发给单个进程；`kill(-pgid, sig)` 才发给整个进程组。Shell 转发 `Ctrl+C` 给前台作业时，用的就是负数。
- `setsid()` 可以让进程脱离控制终端，成为新会话首进程，这就是“后台守护化”的基础；`nohup` 则主要是忽略 `SIGHUP`。
- `setpgid` 的经典竞态是“父进程和子进程都调一次，谁先跑不确定”：两边都调 `setpgid`（或父进程在子进程 `exec` 前调用）是常见做法；失败时检查 `errno`，不要直接崩溃。

## Linux 信号机制：`pending`、`blocked` 与不排队

**信号（Signal）**是内核发给进程的极简“软件中断”通知，用来表达某类事件发生（如 `SIGINT=2`、`SIGKILL=9`、`SIGSEGV=11`、`SIGPIPE=13`、`SIGALRM=14`、`SIGTERM=15`、`SIGCHLD=17`）。注意 **`SIGKILL` 和 `SIGSTOP` 绝对不可被捕获、阻塞或忽略**。

内核为每个进程维护了两个至关重要的比特位向量（以标准信号 1～31 为例，每位对应一个信号编号）：

- **`pending`（未决位图）**：某信号已经被发送、但目标进程尚未处理时，对应比特位置 `1`。
- **`blocked`（阻塞掩码位图）**：进程通过 `sigprocmask` 显式屏蔽的信号集合，对应比特位置 `1` 时暂缓递送。

当进程从内核态准备切回用户态时（比如系统调用刚返回或时钟中断结束），内核会算出“既已挂起又没被阻塞”的信号集合：

$$
\text{deliverable} = \text{pending} \mathbin{\&} \sim\text{blocked}
$$

若结果非零，内核选出编号最小的置位信号 `k`，将 `pending` 的第 `k` 位清零，并在用户栈上构造信号帧，把 `%rip` 重定向到用户注册的信号处理函数 `handler(k)`；处理函数返回时执行 `sigreturn` 系统调用，恢复被中断前的寄存器与控制流继续运行。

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

另外，务必使用现代 POSIX **`sigaction`**（而非老式不可靠的 `signal()`）安装处理函数，并开启 `SA_RESTART` 标志，以便被信号中断的慢系统调用（如 `read`）能够自动重启。注意 `SA_RESTART` 不是万能的：`poll`/`select`/`epoll_wait`、`nanosleep` 等被信号打断时仍可能返回 `EINTR`，事件循环必须自己处理 `EINTR`。

<details>
<summary>数学推导（可选看）：pending/blocked 的位运算与“为什么不排队”</summary>

把标准信号集合看成 1～31 号比特组成的位图。设 `P` 为 pending 位图、`B` 为 blocked 位图，则可递送集合：

$$
D = P \mathbin{\&} (\sim B)
$$

若 `D` 非空，内核取编号最小的置位信号（`ctz`/`ffs` 语义）递送，并把 `P` 中对应位清零；处理函数返回时通过 `sigreturn` 恢复现场。递送一个信号期间，内核自动把该信号加入 `blocked`，避免同一处理函数被自己重入；`sa_mask` 里额外指定的信号也会在处理期间被阻塞，返回后恢复。

**“不排队”是集合语义的直接结果。** 发送一个信号相当于：

$$
P := P \cup \{s\}
$$

如果 `s` 已经在 `P` 中，再发一次仍然是同一个集合，位图不记录“来了几次”。因此两个 `SIGCHLD` 连续到达时，`pending[17]` 只置 1 次；如果第一个 `SIGCHLD` 正在处理且内核自动阻塞它，第二个 `SIGCHLD` 会合并到同一个未决位里。正确做法不是指望“来几次就处理几次”，而是每次收到 `SIGCHLD` 就把**所有已退出子进程一次性回收**：

$$
\text{while } \operatorname{waitpid}(-1, \&st, \mathrm{WNOHANG}) > 0 \;\text{: reap}
$$

**实时信号**是例外：编号 `SIGRTMIN`～`SIGRTMAX`（Linux 通常为 34～64）在内核中由独立队列维护，每个信号实例都入队，`sigqueue` 还可以附带一个整型或指针载荷；它们有排队和顺序保证，但数量也受资源限制。标准信号适合“事件通知”，实时信号适合“每次事件都不能丢”的精密定时/通知，但通常仍需配合 `signalfd` 或自管道把业务逻辑搬到主循环。

`SIGKILL` 和 `SIGSTOP` 不在可阻塞/可捕获范围内：内核在检查 `blocked` 时不会让它们被屏蔽，`sigaction` 也不允许为它们注册处理函数。这是内核保留的最后手段，保证进程总能被强制终止或停止。

</details>

### 信号嵌套、实时信号与 Shell 前台转发

在工程实践里，围绕 `sigaction` 还有三个经常被追问的底层细节：

1. **嵌套阻塞与 `sa_mask`**：内核调用某信号 `sig` 的处理函数期间，会**自动**将 `sig` 加入当前进程的 `blocked` 位图，防止处理函数被自己重入；如果你同时希望屏蔽另一类信号（例如在处理 `SIGINT` 时顺便屏蔽 `SIGCHLD`，避免两者并发操作同一张作业表），只需把 `SIGCHLD` 提前填进 `sa.sa_mask` 集合，处理函数返回时内核会自动恢复原掩码。
2. **标准信号 vs 实时信号**：编号 1～31 的标准信号采用 1-bit 位图记录，**不排队、无固定先后顺序**（Linux 实现通常按小编号优先，但 POSIX 不保证）；而编号 `SIGRTMIN`～`SIGRTMAX`（Linux 通常 34～64）的**实时信号（Real-Time Signals）**在内核中由独立链表队列维护，**支持排队并可借 `sigqueue` 附带一个整型或指针载荷**，适合精密定时器或事件通知。
3. **Shell 信号转发原则**：当你启动一个交互式迷你 Shell 时，Shell 自己始终待在独立进程组里，它捕获 `SIGINT`（`Ctrl+C`）和 `SIGTSTP`（`Ctrl+Z`）后不能自杀，而要找出当前前台作业的进程组 ID（`fgpid`），然后调用 **`kill(-fgpid, SIGINT)`**——注意负号极其关键！传正数 `pid` 只会发给单个进程，传负数 `-fgpid` 才会把信号精准广播给整个前台作业进程组（例如 `cat | grep` 的全部成员）。

## 异步信号安全（Async-Signal-Safe）准则

信号处理函数与主程序**共享同一套全局变量、堆分配器、标准 I/O 缓冲，以及所在线程的 `errno`**，却可能在主程序执行到任意一条机器指令的瞬间强行插队！这带来了极高危的重入（Reentrancy）风险：

1. **禁止在处理器里调用 `printf`、`malloc`、`free`、`exit`、`strerror`**：假设主程序刚拿到 `malloc` 内部堆锁（或 `stdout` 缓冲锁），信号突然打断它，处理器里再调一次 `printf` 或 `malloc` 尝试抢同一把锁——**进程立刻永久死锁或损坏堆结构！**
2. **只调用 POSIX 异步信号安全函数**：例如 `write`、`_exit`、`waitpid`、`sigprocmask`、`kill`、`sigsuspend` 等（本质是直接系统调用或纯寄存器/栈操作，无全局锁）。完整清单见 `man 7 signal-safety`；不确定的函数一律当“不安全”处理。
3. **保存与恢复 `errno`**：处理器内调用 `waitpid` 或 `write` 会覆盖当前线程的 `errno`，必须在函数入口 `int olderrno = errno;`，出口 `errno = olderrno;`。
4. **共享标志位声明为 `volatile sig_atomic_t`**：`volatile` 阻止编译器把它缓存进寄存器导致主循环永远读不到更新（死循环）；`sig_atomic_t` 保证单次读写不可被信号撕裂。注意：`volatile sig_atomic_t` 只适合“单写者、单读者”的标志位；多线程共享计数仍要用原子操作或锁。

**常用替换表**：

| 信号处理器里不要用 | 更安全的做法 |
| --- | --- |
| `printf` / `fprintf` / `puts` | 预先格式化好的字符串 + `write`；或只记标志，交给主循环打印 |
| `malloc` / `free` / `realloc` | 预先分配缓冲区；或只置标志，主循环处理；或改用 `signalfd`/自管道 |
| `exit` | `_exit`（不刷新 stdio、不跑 atexit，避免重入） |
| `strerror` / `strerror_r` | 用静态错误信息，或只记录 `errno` 交给主循环 |
| `pthread_mutex_lock` 等可能阻塞的锁 | 尽量避免；用原子标志或无锁队列，或 `signalfd` 事件化 |
| 业务逻辑、日志、网络发送 | 只做最小的“记事件”动作，主循环统一处理 |

如果处理函数里必须做复杂工作，最稳妥的架构是 **self-pipe / `signalfd`**：处理器只向管道写 1 字节（`write` 是 safe 的），主事件循环从管道读到后，在正常上下文里做日志、回收、关闭连接等操作。这样既保留了信号的通知能力，又避开了重入风险。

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

标准写法可以固化成下面的模板：

```c
/* 临界区模板：fork + addjob 期间屏蔽 SIGCHLD */
sigset_t mask, prev;
sigemptyset(&mask);
sigaddset(&mask, SIGCHLD);

sigprocmask(SIG_BLOCK, &mask, &prev);   /* 进入临界区 */
pid_t pid = fork();
if (pid == 0) {
    sigprocmask(SIG_SETMASK, &prev, NULL); /* 子进程恢复掩码！ */
    execve(...);
    _exit(127);                             /* exec 失败用 _exit，避免刷新父进程 stdio */
}
addjob(pid);                            /* 此时 SIGCHLD 被阻塞，不会插队 */
sigprocmask(SIG_SETMASK, &prev, NULL);  /* 离开临界区 */
```

父进程等待某个标志时，正确做法是**先阻塞信号，再用 `sigsuspend` 原子地放开并等待**：

```c
sigprocmask(SIG_BLOCK, &mask, &prev);
while (!done) {
    sigsuspend(&prev);   /* 临时用 prev 替换当前掩码并休眠，返回时恢复阻塞 */
}
sigprocmask(SIG_SETMASK, &prev, NULL);
```

这里的关键语义是：`sigsuspend(&prev)` 会在**一个原子操作**里把当前信号掩码临时换成 `prev`（其中 `SIGCHLD` 是未阻塞的）并挂起进程；信号到达后处理函数运行，`sigsuspend` 返回，掩码恢复成调用前的阻塞状态。这样“检查条件”和“进入休眠”之间不存在可被信号插入的窗口，丢失唤醒就被消除了。

> [!CAUTION]
> **子进程继承父进程的 `blocked` 信号掩码！** 因此 `fork()` 之后，子进程分支在调用 `execve()` **之前**，必须调用 `sigprocmask(SIG_SETMASK, &prev_mask, NULL)` 恢复原来的信号掩码，否则新程序启动后会诡异地屏蔽掉 `SIGCHLD`！另外，在多线程程序里，信号掩码是每线程的，应该用 `pthread_sigmask` 并通常让专用线程处理信号；`fork()` 后子进程只应调用 async-signal-safe 函数，直到 `execve`。

<details>
<summary>数学推导（可选看）：竞态窗口、丢失唤醒的时序与“为什么不能靠 sleep”</summary>

**1. 竞态窗口模型**

设 `fork()` 在父进程返回的时刻为 `t_f`，父进程执行 `addjob(pid)` 的时刻为 `t_a`，子进程退出并被递送 `SIGCHLD`、处理函数执行 `deletejob(pid)` 的时刻为 `t_d`。不安全的条件是：

$$
t_d < t_a
$$

由于调度器可以在 `t_f` 与 `t_a` 之间任意抢占父进程，只要子进程足够快，就可能出现 `t_d < t_a`。`sleep(1)` 只是把窗口“赌”小，不能消除它：高负载、CPU 争抢、不同机器速度都会让 `t_a` 延后。多个作业循环执行时，只要每次都有非零概率踩中，长期运行就会暴露。

用 `sigprocmask(SIG_BLOCK, {SIGCHLD})` 把 `fork` 与 `addjob` 包起来后，`SIGCHLD` 在临界区内只能挂到 `pending`，处理函数不可能执行；解除阻塞时，若 `SIGCHLD` 已挂起，内核才递送，于是必然有：

$$
t_{\text{addjob}} < t_{\text{deletejob}}
$$

`deletejob` 一定能看到已登记的 `pid`。这个结论与子进程跑多快无关，是顺序保证而不是概率保证。

**2. 丢失唤醒的时序**

错误代码 `while (!flag) pause();` 的指令顺序是“读 `flag` → 判断 → 调用 `pause` → 睡眠”。设读 `flag` 的时刻为 `t_1`，进入 `pause` 的时刻为 `t_2`，信号到达的时刻为 `t_s`。若：

$$
t_1 < t_s < t_2
$$

则信号处理函数在 `t_s` 把 `flag` 置为 1，但主程序尚未进入 `pause`；随后在 `t_2` 调用 `pause`，此时已没有新的信号，进程永远睡下去。`pause` 的“检查后睡眠”不是原子的，这就是丢失唤醒的本质。

`sigsuspend(&prev)` 把“换掩码 + 睡眠”做成原子操作：在 `SIGCHLD` 仍被阻塞时，把掩码临时换成 `prev` 并进入睡眠。信号要么在换掩码之前到达而保持 pending，要么在换掩码之后唤醒 `sigsuspend`；无论哪种，`while (!flag)` 都会再次检查并由处理函数推进状态。用状态机的话说，临界区把“检查条件”与“等待事件”合并成了一个不可分割的等待原语。

**3. 为什么子进程要恢复掩码**

`fork()` 复制父进程的 `blocked` 掩码；`execve()` 保留信号掩码（被捕获的函数会重置为默认，但阻塞掩码不会自动清空）。如果父进程在临界区里 `fork` 后不恢复掩码，新程序的 `SIGCHLD` 可能被永久屏蔽，表现为“子进程退出后父进程永远收不到通知”。所以子进程在 `execve` 前必须恢复 `prev`；这既是正确性要求，也是排查“新程序行为诡异”时的一个检查点。

</details>

## 非局部跳转：`setjmp` / `longjmp` 与 `sigsetjmp`

在需要从深层递归解析器立刻跳回顶层错误恢复点（类似 C 语言里的“异常机制”）时，可以使用 `<setjmp.h>`：

- `setjmp(jmp_buf env)` 将当前的 `%rip`、`%rsp`、所有 callee-saved 寄存器快照存入 `env`，**首次调用返回 `0`**。
- `longjmp(jmp_buf env, int val)` 直接恢复那份寄存器快照并跳回 `setjmp` 的位置，令那一次 `setjmp` 像**返回 `val`**（若 `val == 0` 则返回 `1`）一样再次恢复执行——注意 **`setjmp` 永不返回一次，而是可能返回多次**！
- **关键坑点**：在 `setjmp` 与 `longjmp` 之间被修改过的普通局部变量，若编译器优化时放进了 callee-saved 寄存器，回跳时会被**还原成旧值**！只有声明为 **`volatile`** 的变量才能保证读到最新内存值。
- **信号处理函数里跳转**：务必使用 **`sigsetjmp`/`siglongjmp`**（第二个参数非 0 时保存信号掩码），以恢复被内核自动屏蔽的信号掩码；普通 `setjmp`/`longjmp` 不会恢复信号掩码。让处理函数 `siglongjmp` 回主循环是一种“从信号中逃生”的技巧，但要非常小心资源清理与重入。
- **不要把它当通用错误处理**：C++ 对象、RAII、锁、堆内存不会因 `longjmp` 自动析构/释放；跨函数跳转前必须保证资源状态可恢复。能用返回码、错误上下文、`goto cleanup` 解决的，不要用 `longjmp`。

## 完整可运行 C 示例：无竞态多子进程回收

保存为 `sig_demo.c`，用 `gcc -std=c11 -O2 -Wall -Wextra sig_demo.c -o sig_demo && ./sig_demo` 在 Linux 上编译运行：

```c
#define _DEFAULT_SOURCE          /* 让 usleep 在严格 POSIX 宏下仍可见；也可改用 nanosleep */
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

代码走读：

- **`fork` 前先阻塞 `SIGCHLD`**：把 `fork` 与 `g_jobs[i] = pid` 包在临界区里，子进程再快也不会在登记前被回收。
- **子进程恢复掩码后再 `_exit`**：`sigprocmask(SIG_SETMASK, &prev_mask, NULL)` 是子进程在 `execve` 前必须做的动作；这里子进程没 `exec`，但恢复掩码同样是好习惯。
- **处理器里 `while` 回收 + 保存 `errno`**：`waitpid(-1, ..., WNOHANG)` 可能一次回收多个；`sio_puts` 只用 `write`，不碰 stdio。
- **主循环用 `sigsuspend` 等待**：避免 `while (!g_reaped) pause();` 的丢失唤醒；`g_reaped` 是 `volatile sig_atomic_t`。

> [!NOTE]
> 这个示例是单线程的。多线程程序里，信号通常只由一个线程处理；在 `fork()` 之后、`execve()` 之前，子进程只能调用 async-signal-safe 函数（`execve`、`_exit`、`sigprocmask` 等），否则可能死锁在父进程其他线程持有的锁上。

## 面试高频与速查

**Q：`fork()` 为什么“一次调用、两次返回”？子进程从哪里继续执行？**
A：`fork()` 复制了父进程的地址空间、文件描述符表等，创建子进程；父子都从 `fork()` 返回，父进程得到子 PID，子进程得到 0。子进程继续执行 `fork()` 之后的代码，而不是从头开始；返回值是区分父子分支的唯一可靠方式（也可用 `getpid()` 对比）。注意调度顺序不确定。

**Q：`fork()` 和 `execve()` 有什么区别？`execve` 之后 PID 变吗？**
A：`fork` 创建新进程，复制地址空间；`execve` 不创建进程，只在当前进程里装载新程序、替换代码/数据/堆/栈，PID 保持不变。`execve` 成功不返回，失败返回 -1；子进程 `execve` 失败后应 `_exit`，避免继续跑父进程逻辑。

**Q：僵尸进程和孤儿进程的区别？怎么排查和避免？**
A：僵尸是子进程退出但父进程未 `wait`，内核保留其状态，`ps` 显示 `<defunct>`/`Z`；孤儿是父进程先退出，被 PID 1（或 subreaper）领养。避免僵尸要保证父进程回收：`while (waitpid(-1, &st, WNOHANG) > 0)`；容器里 PID 1 要负责收尸，常用 `--init`/`tini`；父进程退出前清理。排查看 `ps -eo pid,ppid,stat,comm | awk '$3 ~ /^Z/'` 和 `/proc/<pid>/status`。

**Q：`SIGKILL`、`SIGTERM`、`SIGINT` 有什么区别？为什么 `kill -9` 有风险？**
A：`SIGTERM` 是请求终止，进程可捕获、阻塞或忽略，适合优雅退出（落盘、关闭连接）；`SIGINT` 通常由 `Ctrl+C` 触发，多数程序默认终止；`SIGKILL` 不可捕获/阻塞/忽略，进程立即被内核终止，无法清理临时文件、刷缓冲或通知上下游。线上优先 `SIGTERM` 并留足退出时间，超时才 `SIGKILL`。

**Q：信号为什么不排队？两个 `SIGCHLD` 连续到达会怎样？**
A：标准信号在 `pending` 位图里只有 1 bit，多个同类型信号合并为 1 个未决位；正在处理该类信号时内核还会自动阻塞它，所以最多再处理一次。正确做法是每次 `SIGCHLD` 都用 `while (waitpid(-1, &st, WNOHANG) > 0)` 回收所有已退出子进程，而不是假设“一个信号对应一个子进程”。实时信号有队列，可排队，但需要 `sigqueue` 等接口。

**Q：为什么不能在信号处理函数里调用 `printf` 或 `malloc`？**
A：它们不是 async-signal-safe：`printf` 可能持有 `stdout` 的锁，`malloc`/`free` 可能持有堆锁；如果信号恰好打断主程序在锁内的操作，处理器再次进入同一把锁就会自死锁或破坏堆。处理器只应调用 `write`、`waitpid`、`kill`、`sigprocmask` 等安全函数，或只置标志交给主循环；复杂工作可用 self-pipe/`signalfd` 转成事件处理。

**Q：`volatile sig_atomic_t` 解决了什么？为什么 `volatile` 不能替代锁？**
A：`volatile` 防止编译器把标志缓存进寄存器，确保主循环能读到处理器写入的新值；`sig_atomic_t` 保证单次读写是原子的、不会被信号撕裂。但 `volatile` 不提供内存屏障、不保证复合操作原子，也不能保护多线程共享计数；多线程正确性要用 `_Atomic`、互斥锁或条件变量。`volatile sig_atomic_t` 的典型用途是“单写者标志位”。

**Q：`sigprocmask` + `sigsuspend` 如何消除竞态？`pause()` 为什么会丢失唤醒？**
A：`pause()` 在检查条件之后进入睡眠，中间有窗口；信号落在窗口里会被处理完，随后 `pause` 永远睡下去。`sigsuspend(&prev)` 原子地“临时换成未阻塞掩码并睡眠”，信号要么在换掩码前保持 pending，要么唤醒睡眠，不会丢；`sigprocmask` 的临界区保证 `addjob` 一定先于 `deletejob`。注意子进程 `execve` 前要恢复掩码。

**Q：`setjmp`/`longjmp` 有什么坑？`sigsetjmp` 与 `setjmp` 的区别？**
A：`longjmp` 回跳后，`setjmp` 局部变量若被编译器放进 callee-saved 寄存器，可能被恢复成旧值；只保证 `volatile` 局部变量正确。`setjmp` 可能返回多次，不能依赖局部变量状态；C++ 对象/锁/堆不会自动清理。信号处理器里要用 `sigsetjmp`/`siglongjmp` 保存和恢复信号掩码，普通版本不恢复。`longjmp(env, 0)` 实际返回 1，不要传 0 当“正常返回”。

**Q：`Ctrl+C` 为什么有时候会杀掉后台任务？Shell 怎么把信号转发给整个作业？**
A：终端把 `Ctrl+C` 发给**前台进程组**；如果后台任务没 `setpgid` 独立成组，就会和前台作业一起收到 `SIGINT`。Shell 自己捕获 `SIGINT` 后，用 `kill(-fgpid, SIGINT)` 向整个前台进程组广播；负号不能少，否则只发给单个进程。排查进程组用 `ps -o pid,ppid,pgid,sid,tpgid,stat,comm`。

**一句话记住：**

- `fork` 复制进程，`execve` 换程序，`waitpid` 收尸；三件事各管一段。
- 僵尸不是“没死透”，是“父进程没 `wait`”；处理函数必须 `while` 回收。
- 标准信号只有一位，**不排队**；收到事件就清空全部同类事件。
- 处理器里只做“记标志/写管道”，别碰 `printf` 和 `malloc`。
- 竞态用“阻塞 + `sigsuspend`”一次解决，别用 `sleep` 赌时间。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `fork()` 前 `printf("hi")`（无 `\n`）结果屏幕打印了两份 `"hi"` | `fork` 复制了用户态 `stdout` 全缓冲/行缓冲副本，父子退出时各刷一次 | `fork` 前先 `fflush(stdout)`；子进程异常退出用 `_exit` 而非 `exit` |
| 并发拉起 10 个子进程后 `ps` 里残留几个 `<defunct>` 僵尸 | `SIGCHLD` 不排队，处理函数只调用了一次 `waitpid` | 必须改为 `while ((pid = waitpid(-1, &st, WNOHANG)) > 0)` |
| 压测时程序偶发彻底卡死（无 CPU 占用） | 在信号处理函数里调用了 `printf`/`malloc`/`syslog` 导致**自死锁** | 只使用 POSIX async-signal-safe 函数；或使用 `signalfd` 转成事件循环处理 |
| `while (!done) pause();` 偶尔永久挂起 | `SIGCHLD` 发生在判断 `!done` 和进入 `pause` 之间的竞态窗口 | 改用 `sigprocmask` 阻塞 + `while (!done) sigsuspend(&prev)` |
| Shell 后台命令 `sleep 10 &` 被 `Ctrl+C` 一并杀掉 | 未调用 `setpgid(0, 0)` 把子进程独立出前台进程组 | `fork` 后子进程立即执行 `setpgid(0, 0)`；父进程也可补一次并容忍竞争 |
| 容器里出现 `<defunct>`，重启后才消失 | 容器 PID 1（应用进程）没有回收子进程，内核不会自动收养 | 使用 `docker run --init`/`tini`，或在应用里安装 `SIGCHLD` 回收；检查 `ps` |
| 服务端客户端断开后进程莫名退出 | 向已关闭 socket 写数据触发 `SIGPIPE`，默认动作是终止进程 | 启动时忽略 `SIGPIPE`（`signal(SIGPIPE, SIG_IGN)` 或 `sigaction`），写 socket 用 `MSG_NOSIGNAL` 并检查返回值 |
| 子进程 `execve` 失败后把父进程逻辑又跑了一遍 | `execve` 返回只表示失败，子进程继续执行了父进程 `fork` 之后的代码 | 子进程分支在 `execve` 后必须 `_exit(127)`；父进程也检查子进程退出码 |
| `fork()` 后子进程在 `execve` 前调用 `malloc`/`printf` 偶发死锁 | 多线程父进程的锁被子进程继承；`fork` 后只有调用 `execve` 的线程存在 | `fork` 与 `execve` 之间只调用 async-signal-safe 函数；复杂准备放到 `fork` 之前或 `exec` 之后 |
| `SA_RESTART` 设了，`epoll_wait`/`poll` 仍返回 `EINTR` | `SA_RESTART` 只重启部分慢系统调用，并非所有接口都自动重启 | 事件循环显式处理 `EINTR`：检查停止标志后 `continue`；读/写循环同样处理 `EINTR` |
| 用 `signal()` 装处理器，跨平台行为不一致 | `signal()` 的语义在不同系统/标准下不同（是否自动重置、是否重启系统调用） | 统一用 `sigaction` 显式设置 `sa_mask` 与 `sa_flags` |

### 排错命令与定位步骤

1. **看进程树与僵尸**：`ps -eo pid,ppid,stat,comm | awk '$3 ~ /^Z/'` 找 `<defunct>`；`ps -o pid,ppid,pgid,sid,tpgid,stat,comm -p <pid>` 看进程组；`pstree -p <pid>` 看父子关系。僵尸的 `PPID` 指向没回收它的父进程，先找父进程。容器里先看 PID 1 是谁（`ps -p 1 -o comm`）以及是否装了 init 进程；`PPID=1` 的进程可能是孤儿或已被 init 领养。
2. **看信号状态**：`cat /proc/<pid>/status | grep -E 'State|SigPnd|ShdPnd|SigBlk|SigIgn|SigCgt'`。`SigPnd`/`ShdPnd` 是挂起信号，`SigBlk` 是阻塞掩码，`SigIgn`/`SigCgt` 是忽略/捕获集合；`kill -l` 查编号。若发现 `SigBlk` 里 `SIGCHLD` 被置位，检查是不是 `fork` 后忘了恢复掩码。
3. **用 `strace` 看系统调用与信号**：`strace -f -e trace=clone,fork,vfork,execve,wait4,setpgid,getpgid,kill,rt_sigaction,rt_sigprocmask,rt_sigreturn -o trace.log ./sig_demo`，重点看 `clone`/`fork`、`execve`、`wait4`、`rt_sigaction`、`rt_sigprocmask`、`rt_sigreturn`。`strace -f -p <pid>` 可附加运行中进程；容器/云主机若提示 `ptrace` 权限不足，检查 `kernel.yama.ptrace_scope` 或容器 `CAP_SYS_PTRACE`。
4. **确认进程组与广播**：`ps -o pid,ppid,pgid,sid,tpgid,stat,comm` 找到作业的 PGID；`kill -INT -<pgid>` 测试向整组发信号；`kill -0 <pid>` 只检查进程是否存在，不发信号。
5. **卡死时看调用栈**：`gdb -p <pid>`，`thread apply all bt`；若栈停在 `futex`/`malloc`/`printf` 且处于信号上下文，优先怀疑 async-signal-safety。`gdb` 里 `info signals` 可看信号处理策略，`handle SIGCHLD nostop noprint pass` 避免调试器拦截；`ulimit -c unlimited` 可让崩溃留下 core，再 `gdb ./prog core` 看现场。

### 工程实践建议

- **统一用 `sigaction`**：显式设置 `sa_mask`、`sa_flags`；需要重启慢系统调用时加 `SA_RESTART`，事件循环则自己处理 `EINTR`。
- **处理器只做最小通知**：置 `volatile sig_atomic_t` 标志、写 self-pipe、或 `signalfd`；业务处理、日志、内存分配放主循环。
- **回收子进程要循环**：`SIGCHLD` 处理函数里 `while (waitpid(-1, &st, WNOHANG) > 0)`；父进程退出前也主动清理。
- **进程组与信号转发**：Shell/管理器用 `setpgid` 隔离作业，转发 `SIGINT` 用 `kill(-pgid, SIGINT)`；服务管理器先 `SIGTERM` 后 `SIGKILL`，留出优雅退出时间。
- **忽略 `SIGPIPE` 并检查写返回**：网络服务常用 `signal(SIGPIPE, SIG_IGN)` 或 `MSG_NOSIGNAL`；对 `EAGAIN`、`EINTR`、短写分别处理。
- **多线程程序注意信号掩码**：用 `pthread_sigmask` 在启动线程前统一屏蔽，指定一个线程处理；`fork` 后到 `exec` 前只调用 async-signal-safe 函数。

## 实战小任务：让子进程独立成组，并用 strace 验收信号转发

**目标**：用 20～30 分钟写一个 `jobctl_demo.c`，验证“子进程独立成组 + 向整个组发 `SIGTERM` + SIGCHLD 回收 + `sigsuspend` 等待”这条链路，并用 `strace` 确认系统调用。

**步骤 1：写 `jobctl_demo.c`**。关键点有三个：`fork` 前阻塞 `SIGCHLD`；子进程 `setpgid(0, 0)` 后 `exec` `sleep`；父进程用 `kill(-pid, SIGTERM)` 给整个组发信号，并等待回收。

```c
#define _DEFAULT_SOURCE          /* 让 usleep 在严格 POSIX 宏下仍可见；也可改用 nanosleep */
#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static volatile sig_atomic_t g_reaped = 0;
static volatile sig_atomic_t g_status = 0;
static volatile sig_atomic_t g_child_pid = 0;

/* 只在信号处理函数里用 write，避免碰 stdio 锁 */
static void sio_puts(const char *s) {
    size_t n = 0;
    while (s[n] != '\0') n++;
    (void)!write(STDOUT_FILENO, s, n);
}

static void on_sigchld(int sig) {
    (void)sig;
    int saved = errno;
    int st;
    pid_t pid;
    while ((pid = waitpid(-1, &st, WNOHANG)) > 0) {
        g_status = st;
        g_reaped = 1;
        g_child_pid = 0;
        sio_puts("[handler] child reaped\n");
    }
    errno = saved;
}

/* 父进程收到 Ctrl+C 时，把它转发给子进程组 */
static void on_sigint(int sig) {
    (void)sig;
    if (g_child_pid > 0) (void)kill(-(pid_t)g_child_pid, SIGINT);
}

int main(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = on_sigchld;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_RESTART;
    if (sigaction(SIGCHLD, &sa, NULL) < 0) { perror("sigaction SIGCHLD"); return 1; }

    struct sigaction si;
    memset(&si, 0, sizeof(si));
    si.sa_handler = on_sigint;
    sigemptyset(&si.sa_mask);
    si.sa_flags = 0; /* 不设 SA_RESTART，让 sigsuspend 能被 Ctrl+C 唤醒 */
    if (sigaction(SIGINT, &si, NULL) < 0) { perror("sigaction SIGINT"); return 1; }

    sigset_t mask, prev;
    sigemptyset(&mask);
    sigaddset(&mask, SIGCHLD);
    sigprocmask(SIG_BLOCK, &mask, &prev);      /* 先屏蔽 SIGCHLD，再 fork */

    pid_t pid = fork();
    if (pid < 0) { perror("fork"); return 1; }

    if (pid == 0) {
        /* 子进程：恢复掩码 → 独立进程组 → 换程序；exec 失败用 _exit */
        signal(SIGINT, SIG_DFL);
        sigprocmask(SIG_SETMASK, &prev, NULL);
        (void)setpgid(0, 0);
        execlp("sleep", "sleep", "30", (char *)NULL);
        perror("execlp");
        _exit(127);
    }

    /* 父进程：也尝试设置一次，容忍子进程已经 exec 的竞态 */
    (void)setpgid(pid, pid);
    g_child_pid = pid;

    for (int i = 0; i < 50; ++i) {             /* 等子进程把进程组建好 */
        if (getpgid(pid) == pid) break;
        usleep(10000);
    }
    printf("[parent] child pid=%ld pgid=%ld\n", (long)pid, (long)getpgid(pid));

    /* 关键：负号！给整个进程组发 SIGTERM，而不是只发给 sleep 一个进程 */
    if (kill(-pid, SIGTERM) < 0) perror("kill(-pgid)");

    /* 等待期间保持 SIGCHLD 阻塞；sigsuspend(&prev) 原子地临时放开并休眠 */
    while (!g_reaped) {
        sigsuspend(&prev);
    }
    sigprocmask(SIG_SETMASK, &prev, NULL);

    int st = g_status;
    printf("[parent] reaped: exited=%d signaled=%d sig=%d\n",
           WIFEXITED(st), WIFSIGNALED(st), WIFSIGNALED(st) ? WTERMSIG(st) : 0);
    return 0;
}
```

编译运行：

```bash
gcc -std=c11 -O2 -Wall -Wextra jobctl_demo.c -o jobctl_demo
./jobctl_demo
```

预期输出（PID 会变）：

```text
[parent] child pid=12345 pgid=12345
[handler] child reaped
[parent] reaped: exited=0 signaled=1 sig=15
```

**步骤 2：用 strace 验收系统调用**：

```bash
strace -f -e trace=clone,fork,vfork,execve,wait4,setpgid,getpgid,kill,rt_sigaction,rt_sigprocmask,rt_sigreturn -o job.log ./jobctl_demo
grep -E 'setpgid|clone|execve|kill\(|wait4' job.log
```

预期能看到（顺序和具体参数因 libc/内核略有差异）：`clone(...)` 创建子进程、子进程 `setpgid(12345, 12345)`、`execve("/usr/bin/sleep", ...)`、父进程 `kill(-12345, SIGTERM)`、`wait4(...)` 回收，以及 `rt_sigreturn` 从处理函数返回。`strace` 日志里应有负的 PID，这是“发给整个进程组”的直接证据。

**步骤 3（可选）：验证 Ctrl+C 转发**。注释掉 `kill(-pid, SIGTERM)`，把 `sleep` 改成 30 秒，运行后按 `Ctrl+C`；父进程的 `on_sigint` 会把 `SIGINT` 转发给子进程组，子进程 `sleep` 被中断，父进程回收后输出 `sig=2`。观察 `strace` 里的 `kill(-..., SIGINT)`。

**验收标准**：

- 正常路径输出 `signaled=1 sig=15`，且 `[handler] child reaped` 只出现一次；没有残留 `sleep` 或 `<defunct>`（`ps -ef | grep '[s]leep 30'` 为空）。
- `kill(-pid, SIGTERM)` 中的负号确实生效：`strace` 日志显示负 PID，且子进程终止。
- 父进程用 `sigsuspend` 等待、`SIGCHLD` 保持阻塞；不是 `while (!g_reaped) pause()`。
- 处理函数里只调用 `write`/`waitpid`/`errno` 保存恢复；没有 `printf`/`malloc`。
- `echo $?` 输出 0，说明父进程正常结束；`ps -ef | grep '[s]leep 30'` 为空，说明没有残留子进程。
- 按 `Ctrl+C` 时，子进程组也能收到 `SIGINT`（可选扩展）。

**可选扩展**：

- 用 `signalfd` + `poll` 替代 `SIGCHLD` 处理函数，把回收逻辑放进主循环；对比两种写法的可读性与安全性。
- 把父进程改成“作业管理器”：循环启动 3 个 `sleep 30`，记录 PGID；收到 `SIGINT` 时向所有组转发，收到 `SIGTERM` 时优雅退出。这就是 `systemd`/supervisor 的迷你版。
- 用 `posix_spawn` 替代 `fork` + `exec`，查阅它如何处理文件描述符与信号掩码（注意它不适用于所有需要复杂子进程初始化的场景）。

## 本章小结

- **异常是内核接管硬件的入口**：中断/陷阱/故障/终止的同步性与返回行为不同；系统调用是陷阱，缺页是故障，`SIGSEGV` 常由故障升级而来。
- **进程三板斧**：`fork` 复制、`execve` 换程序、`waitpid` 收尸；PID 在 `execve` 后不变；`fork` 返回两次，调度顺序不确定。
- **僵尸是可回收的状态**：父进程必须 `wait`；`SIGCHLD` 处理函数要 `while` 回收；容器里 PID 1 要能收尸。
- **信号不排队**：标准信号一位代表一种信号，多个同类事件合并；实时信号才排队。处理函数只做最小通知，`volatile sig_atomic_t` 用于标志位。
- **异步信号安全**：处理器里不要 `printf`/`malloc`/`exit`；保存恢复 `errno`；复杂逻辑交给 self-pipe/`signalfd`/主循环。
- **两类经典竞态**：`addjob/deletejob` 用 `sigprocmask` 包临界区；`pause` 丢失唤醒用 `sigsuspend`；子进程 `exec` 前恢复掩码。排错先看 `/proc/<pid>/status` 的信号字段，再用 `strace`/`gdb`。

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

共打印 **8** 行（$2^3 = 8$）。进程树演化如下：

- 初始（$i=0$ 前）：1 个进程（P0）。
- $i=0$ 后：P0 分裂出 P1，共 2 个进程。
- $i=1$ 后：P0、P1 各分裂一次，新增 P2、P3，共 4 个进程。
- $i=2$ 后：4 个进程各分裂一次，共 **8 个进程**。
- 每个进程都会走出循环并执行一次 `printf("hello\n")`。

注意：如果 `printf` 不带 `\n` 且 `stdout` 是全缓冲，`fork` 可能把未刷新的缓冲复制给子进程，导致重复输出；本题假设实时刷新（或先 `fflush`）。另外，如果某个 `fork` 失败，进程数会少于 8；真实代码要检查返回值。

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
2. **恰好在判断结束、调用 `pause()` 之前**，CPU 发生上下文切换，子进程退出，`SIGCHLD` 被递送。
3. `sigchld_handler` 执行完毕，把 `ready` 置为 `1`。
4. 主程序恢复执行，盲目进入 `pause()` 休眠！由于之后再也没有新的信号到来，**主程序将永久卡死，哪怕 `ready` 早已变成了 `1`！**

修复：用 `sigprocmask` 提前阻塞 `SIGCHLD`，然后在 `while (!ready) sigsuspend(&prev_mask);` 中由内核**原子地**解除阻塞并挂起进程。这样可以保证“检查 `ready`”与“进入睡眠”之间没有信号插入的窗口。

</details>

**练习 3**：在 `sigaction` 信号处理函数中，若不小心修改了一个需要长久保留的全局错误状态，为什么说“哪怕处理函数只是调用 `waitpid` 然后直接 `return`”，也可能导致主程序里的 `perror("read")` 打印出错误的原因？

<details>
<summary>参考答案与解题思路</summary>

因为 `errno` 是线程局部存储（每个线程一份），但同一个线程上的信号处理函数与主程序共享该线程的 `errno`。当主程序刚经历一次失败的系统调用并设好了 `errno = EAGAIN`，**还没来得及读取 `errno`** 时信号插队进来，处理函数循环调 `waitpid(-1, &st, WNOHANG)` 直到没有子进程时，`waitpid` 返回 `-1` 并把 **`errno` 覆写成 `ECHILD`**！信号返回后主程序读到的就是被污染的 `ECHILD`。因此任何可能触发系统调用的信号处理函数，都必须在首行 `int old_errno = errno;`，在所有出口前 `errno = old_errno;`。

</details>

**练习 4**：在 `setjmp`/`longjmp` 示例中，假设有 `int a = 1; volatile int b = 2;`。在 `setjmp` 返回 `0` 之后修改为 `a = 10; b = 20;`，再触发 `longjmp(buf, 1)`。开启 **`-O2`** 优化编译后，在 `setjmp` 返回 `1` 的分支里打印 `a` 和 `b`，可能看到什么值？为什么？

<details>
<summary>参考答案与解题思路</summary>

开启 `-O2` 后，极可能打印出 **`a = 1, b = 20`**（而在 `-O0` 下则是 `a = 10, b = 20`）！

原因在于：

- 普通变量 `a` 在 `-O2` 下被分配进了 **callee-saved 寄存器**（例如 `%rbx`）。调用 `setjmp` 时它保存了当时的寄存器快照 `%rbx = 1`；后来 `a = 10` 只改了寄存器，没碰栈内存；`longjmp` 恢复现场时直接把 `%rbx` 强行还原成了 `1`。
- `volatile int b` 强制编译器把所有读写都落盘到**栈内存**里，`longjmp` 不会回滚已经写进栈内存的值（只要栈帧未被覆盖），因此 `b` 保留了最新的 **`20`**。

所以规则是：在 `setjmp` 和 `longjmp` 之间被修改、且 `longjmp` 后还要读取的局部变量，必须声明为 `volatile`；更推荐把状态放进结构体并通过指针传递，或干脆不用 `longjmp`。

</details>
