---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 5
series_title: 操作系统
tags: [操作系统, 并发同步, 死锁]
title: 操作系统 05 · 并发同步、原子指令、锁与死锁
summary: 从 counter++ 的三条指令讲到自旋锁、futex、条件变量与死锁：手写 Ticket Lock、生产者-消费者与银行家算法；用 TSan、perf、lockdep 排查竞态、伪共享与死锁。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 用指令交错解释竞态条件，写出临界区保护的三大要求，并能判断一段共享内存代码是否真的线程安全。
- 手写基于 `xchg`/`CAS` 的自旋锁与公平 Ticket Lock，说清 TTAS、MCS/qspinlock、MESI 缓存一致性与伪共享带来的性能差异。
- 在 Spinlock、Mutex、futex、读写锁、RCU、条件变量之间做选型，说清各自能睡眠与否、适用临界区长度与多核扩展性。
- 用互斥锁 + 条件变量正确实现生产者-消费者，解释为什么检查条件必须用 `while` 而不是 `if`。
- 掌握死锁四个必要条件、锁排序预防、银行家算法手算、优先级反转与优先级继承；能用 TSan、jstack、pprof、perf lock、lockdep 定位竞态与死锁。
- 面试被问到 CAS/ABA、内存序、自旋锁 vs 互斥锁、条件变量、死锁排查、无锁编程时，能答出原理和工程判断。

**前置知识**：已理解 [第 2 章](operating-systems-02-process-threads.md) 的线程共享地址空间与 [第 4 章](operating-systems-04-cpu-scheduling.md) 的抢占式调度机制；熟悉 C 语言与基础多线程概念（`pthread` 或 Java/Go 的锁都可以）。本章代码可在 Linux 上用 `gcc -pthread` 直接运行，Python 示例零依赖。

## 程序员视角：这章用在哪

并发同步是所有后端与系统工程师的必修课，但真正决定你写不写得对的，往往不是「知不知道 mutex」，而是能不能判断**哪段状态被谁共享、锁保护了什么、有没有第二条访问路径绕过锁**。你每天用的 `ConcurrentHashMap`、Go 的 `sync.Mutex`/`atomic`/channel、Java 的 `ReentrantLock`/AQS、Rust 的 `Mutex`/`Arc`/`Send+Sync`、C++ 的 `std::atomic`/`memory_order`、Linux 内核的 `spinlock`/`futex`/RCU，都是本章原语的不同包装。数据库的 InnoDB 行锁与死锁检测、连接池、缓存刷新、无锁队列、引用计数（`shared_ptr`/`Arc` 的原子计数）也都落在同一套内存模型上。

排障现场同样高频：偶发丢计数、加日志后不复现（Heisenbug）、高并发下某个结构体字段莫名损坏、服务随机卡死、CPU 不高但线程全堵在 `futex`、容器里 Go 服务 goroutine 暴涨、MySQL 报 `Deadlock found`……这些问题的定位工具是本章的另一半：C/C++ 用 ThreadSanitizer（`-fsanitize=thread`）或 Valgrind Helgrind，Java 用 `jstack`/`jcmd Thread.print` 找循环等待，Go 用 `SIGQUIT` 栈转储与 `pprof` 的 mutex/block profile，内核/系统用 `perf lock`、`lockdep`、`/proc/<pid>/task/*/stack`，数据库用 `SHOW ENGINE INNODB STATUS` 或 `pg_locks`。面试里「加锁顺序」「无锁编程」「自旋锁能不能睡眠」「条件变量为什么 while」几乎必考，而且能直接反映你有没有被线上 Bug 毒打过。

可以先把 x86 `lock` 前缀的微架构细节、MESI 完整状态机、无锁队列的 hazard pointer/epoch 回收、银行家算法的形式化证明、RCU 的宽限期实现放到第二遍；先掌握「竞态 → 原子指令 → 锁选型 → 条件变量 → 死锁/优先级反转 → 工具排查」这条主线，足以应付绝大多数开发与面试场景。

- **真实场景**：高并发服务、连接池/线程池、缓存与配置热更新、引用计数、数据库事务锁、嵌入式/内核驱动。
- **常用工具**：ThreadSanitizer、Valgrind Helgrind、`jstack`/`jcmd`、Go `pprof`、`perf lock`、`strace -e futex`、`lockdep`、数据库锁视图。
- **开源对照**：Linux `futex`/`spinlock`/`qspinlock`/`RCU`、glibc `pthread_mutex`、Java AQS、Go `sync`/`runtime`、Rust `parking_lot`、无锁队列（如 `moodycamel::ConcurrentQueue`）。
- **面试**：自旋锁 vs 互斥锁、CAS/ABA、内存序、伪共享、条件变量、死锁、优先级反转、RCU、无锁编程取舍。
- **可以先跳过**：MESI 状态机全图、`lock` 前缀的微架构实现、银行家算法证明、hazard pointer/epoch 细节、RCU 宽限期源码；遇到具体问题再查。

## 竞态条件与临界区三大要求

两个线程同时执行一句看似「原子」的 C 语句 `counter++`，在 x86 汇编里其实被拆成了三条独立指令：

```asm
movl counter(%rip), %eax    ; 1. 读内存到寄存器
addl $1, %eax               ; 2. 寄存器加 1
movl %eax, counter(%rip)    ; 3. 写回内存
```

假设初始 `counter = 0`。线程 A 执行完第 2 步后（`A.%eax = 1`），突然被时钟中断抢占；线程 B 完整跑完 1–3 步把内存写成了 `1`；随后 A 恢复执行第 3 步，把旧的 `1` 覆盖写回内存——**两次自增的结果竟然只有 `1`！** 这种结果随调度交错时序而变化的缺陷称为**竞态条件（Race Condition）**，访问共享可变状态的那段代码称为**临界区（Critical Section）**。

任何合格的同步原语必须同时满足三条准则：

1. **互斥（Mutual Exclusion）**：任意时刻至多一个线程位于临界区内。
2. **空闲让进（Progress）**：若临界区空闲且有线程想进入，只有不在剩余区的线程能参与竞争，且决策必须在有限时间内完成（不能大家互相谦让永远不进）。
3. **有限等待（Bounded Waiting）**：一个线程提出进入请求后，其他线程抢先进入临界区的次数存在确定上界（防止**饥饿**）。

> [!IMPORTANT]
> **「看起来只有一行」不等于原子**：`counter++`、`flag = true`、`if (x == 0) x = 1;` 这类操作在机器层面都可能是多步的；甚至 64 位变量在 32 位平台上的读写都可能是撕裂的。写并发代码时先问：这个状态有没有可能被两个线程同时读写？所有访问路径是否都持同一把锁或走同一个原子操作？只要有一条路径绕过，锁就形同虚设。

## 硬件原子指令、自旋锁与缓存一致性代价

为什么单靠普通 C 变量写 `while (flag == 1); flag = 1;` 无法实现锁？因为「检查 `flag`」和「置位 `flag`」之间仍可被中断或另一核心插队！因此必须依赖 CPU 硬件提供的**读-改-写原子指令**（Read-Modify-Write）：

- **`xchg`**（Test-and-Set）：原子地把寄存器值与内存地址值交换，并返回旧值。
- **`lock cmpxchg`**（Compare-and-Swap, CAS）：仅当 `*addr == expected` 时才把 `*addr` 改为 `desired`，否则失败返回实际值。
- **LL/SC**（Load-Linked / Store-Conditional，ARM/RISC-V）：标记地址缓存行，若期间无其他核心写入则条件存储成功。

### 朴素自旋锁 vs 公平 Ticket Lock

```c
/* 1. 基于 xchg 的基础自旋锁（xv6 spinlock 同款原理） */
typedef struct { volatile int locked; } spinlock_t;

void spin_lock(spinlock_t *lk) {
    /* 持续原子交换 1；只有当旧值为 0 时才说明本线程成功抢锁！ */
    while (__atomic_exchange_n(&lk->locked, 1, __ATOMIC_ACQUIRE) != 0) {
        /* x86 pause 指令：提示超线程让出管线并降低自旋功耗与内存序惩罚 */
        __builtin_ia32_pause();
    }
}

void spin_unlock(spinlock_t *lk) {
    __atomic_store_n(&lk->locked, 0, __ATOMIC_RELEASE);
}

/* 2. Ticket Lock（像银行叫号机一样严格 FIFO，满足有限等待！） */
typedef struct {
    volatile unsigned int next_ticket;
    volatile unsigned int serving;
} ticket_lock_t;

void ticket_lock(ticket_lock_t *lk) {
    unsigned int my = __atomic_fetch_add(&lk->next_ticket, 1, __ATOMIC_RELAXED);
    while (__atomic_load_n(&lk->serving, __ATOMIC_ACQUIRE) != my) {
        __builtin_ia32_pause();
    }
}

void ticket_unlock(ticket_lock_t *lk) {
    __atomic_add_fetch(&lk->serving, 1, __ATOMIC_RELEASE);
}
```

对比二者特性：基础 `xchg` 锁**不保证公平**，高竞争下刚解锁的核心因为还缓存着锁所在的缓存行，往往反复抢赢，导致远端核心饥饿；而 **Ticket Lock** 彻底实现了先来先服务。但它们在多核下的致命弱点在于**缓存一致性风暴（Cache Coherence Storm）**：

- 在 `xchg` 自旋里，每个等待核都不断发起写操作（即使锁一直是 1！），依据 **MESI 协议**，每次原子写都要抢占该缓存行的独占权，使其他核的副本失效（多核上用监听/目录协议完成，不一定是字面意义的广播）。N 个核空转会产生 O(N²) 级别的互连流量！
- 工程优化 **TTAS（Test-and-Test-and-Set）**：先用普通**只读**循环 `while (lk->locked == 1)` 在本地 L1 Cache（Shared 状态）安静自旋，仅在观测到 `0` 时才尝试一次原子写；Linux 内核进一步采用 **qspinlock**（基于 MCS 链表节点），让每个等待核只在自己独占的缓存行上自旋，将互连流量降到 O(1)。

<details>
<summary>数学推导（可选看）：N 个核争抢同一把自旋锁为何会到 O(N²) 互连流量</summary>

下面是一个**简化量级模型**，用来说明为什么「忙等写锁」在多核上扩展性差，不是某款 CPU 的精确性能模型。

**1. 一次成功获取的失效代价**

锁变量（以及紧挨着它的数据）通常落在同一条 64 字节缓存行。N 个核都读过它，各自缓存行处于 Shared 状态。某个核执行原子 `xchg` 或 `lock cmpxchg` 时，必须把该行升级为独占（Modified），硬件向其余 N-1 个核发出 Invalidate，使它们的副本失效。

**2. 一轮争抢的失效消息数**

假设某一轮中 N 个核都尝试了一次原子写。每次尝试都要抢独占权并打掉别人的副本，最坏情况下产生约 N-1 条失效消息。N 个核合起来：

$$
M_{\text{inval}} \approx N \times (N - 1) = O(N^2)
$$

更糟的是，失败的尝试并不会让等待者「安静下来」：下一个周期它们又发起原子写，继续互相打掉缓存行。临界区越长、等待核越多，互连流量越接近平方级增长，锁本身的吞吐反而下降。

**3. TTAS 与 qspinlock 怎么破坏这个平方项**

- **TTAS**：等待者在锁被占用时只做普通读（本地 Shared 副本，不产生失效消息），只有观察到锁变成 `0` 才发一次原子写。这样「空转」的 N-1 个核不再互相制造流量；但所有等待者仍共享同一缓存行，解锁瞬间可能一起冲上来，存在惊群与缓存行弹跳。
- **qspinlock / MCS**：每个等待者在**自己的链表节点**（独立缓存行）上自旋，前驱解锁时只写后继节点的标志，其他核完全不碰同一行。每次 handoff 的失效消息是 O(1)，总流量随 N 线性增长。

**4. 工程结论**

临界区极短（几十到几百纳秒）且竞争不激烈时，自旋锁避免上下文切换，划算；临界区长、等待者多、核数多时，自旋锁会烧 CPU 与互连带宽，应该换成可休眠的 Mutex 或减少共享。Linux 从 4.2 起用 `qspinlock` 取代了 `ticket_spinlock`，正是这个权衡的结果。

</details>

### 底层硬件真相：`lock` 前缀、Store Buffer 与内存屏障

在多核 x86 处理器上，执行 `lock cmpxchg` 时真的会锁住整条主板物理内存总线吗？早在奔腾 Pro 以后，CPU 就演化出了更精细的**缓存行锁（Cache Locking）**：只要被访问的地址对齐在单个 64 字节缓存行内，硬件只需将该缓存行锁在本地 L1 Cache 并借助 MESI 协议阻止其他核心插队，代价远低于老式总线锁；唯有跨越两个缓存行边界的非对齐原子操作，才被迫退化回慢上数十倍的物理总线锁（Split Lock）。写结构体里的原子变量时顺手 `alignas(64)` 或确认自然对齐，能省掉这类暗坑。

此外，现代超标量 CPU 为了隐藏写内存延迟，在核心与 L1 Cache 之间安插了 **Store Buffer（写缓冲区）** 和 **Invalidate Queue（失效队列）**。这会导致极反直觉的**乱序可见性问题**：即便没有编译器重排，两个线程在无屏障下各自执行「先写标志位/数据再读对方标志位」，在硬件层面依然可能出现「双方都读到旧值 `0`」的幽灵现象（著名的 Dekker/Peterson 算法在现代乱序多核上直接失效，除非插入 `mfence` 或 `Acquire`/`Release` 语义！）。因此 C11/C++20 与 Linux 内核的同步原语必须同时约束两件事：**防止编译器乱序优化 + 插入匹配架构的内存屏障指令**（在强内存序 x86 上 `Acquire`/`Release` 多数只需编译屏障，而在弱内存序 ARM64 上则生成 `ldar`/`stlr` 硬件指令）。

> [!WARNING]
> **`volatile` 不是同步原语**：它只阻止编译器把访问优化掉/合并，既不保证 64 位读写的原子性，也不保证多核可见顺序。C/C++ 里共享状态的同步要用 `std::atomic`/`_Atomic` 或锁；Java 的 `volatile` 有 happens-before 语义，但 `count++` 依然不是原子的。看到代码里用 `volatile int flag` 做「先写数据再置 flag」的双检锁，优先怀疑内存序问题，而不是加更多 `volatile`。

## Mutex、`futex`、信号量与条件变量

自旋锁只适合保护**极短（纳秒~微秒级）且绝不休眠**的临界区（比如内核修改运行队列、中断上下文）。如果持锁期间要去读磁盘或等网络包（毫秒级），忙等会白白烧光整个 CPU 核心，此时必须使用**互斥锁（Mutex）**——抢不到锁时主动进入 `BLOCKED` 状态让出 CPU。

### Linux `futex`：鱼与熊掌兼得

如果每次 `pthread_mutex_lock` 都要陷入内核态，哪怕完全没竞争也会平白付出上百周期的 `syscall` 开销。Linux 的 **`futex`（Fast Userspace Mutex）** 采用优雅的双路径设计：

- **快速路径（无竞争，占 99% 场景）**：完全在用户态执行一条原子 `CAS(0 → 1)`，成功就直接进入临界区，**零系统调用**！
- **慢速路径（发生竞争）**：若发现锁已被占，用户态把状态改为 `2`（表示有等待者）并调用 `syscall(SYS_futex, FUTEX_WAIT)` 陷进内核睡眠；解锁者先 `CAS(1 → 0)`，只有观测到原先是 `2` 才调用 `FUTEX_WAKE` 唤醒等待队列。

这里藏着一个极其容易写错的**丢唤醒（Lost Wakeup）竞态**：假设线程 A 发现锁值为 `1` 准备去调用 `FUTEX_WAIT` 睡眠，就在它刚刚陷进内核但还没把自己挂入等待队列的瞬间，线程 B 解锁把锁改成了 `0` 并调用 `FUTEX_WAKE`（此时队列空，唤醒打空！），紧接着 A 睡死再也无人唤醒！`futex` 的精妙之处在于内核态挂队前会**原子地再次核验用户态内存值 `*uaddr == expected_val`**（比如仍为 `2`）；若值已变成 `0`，`FUTEX_WAIT` 直接返回 `-EAGAIN` 让线程 A 重试抢锁，彻底消灭丢唤醒窗口。

> [!NOTE]
> **「先检查再睡眠」是并发里的经典陷阱**：不止 futex，条件变量、信号量、事件循环里的 `epoll` 注册、甚至你自己写的「队列为空就睡」都有同样窗口。通用解法是：**把「改状态」和「进入睡眠」放在同一个原子/持有同一把锁的临界区内**，或者像 futex 那样由内核在挂队前重验条件。写并发代码时看到 `if (empty) sleep();` 就要警觉。

### 读多写少场景：读写锁（RWLock）与 RCU

对于配置表、路由表或 Linux 的 `dentry` 缓存这类「**99.9% 时间在读、极少写入**」的共享数据，普通互斥锁会让并发读者彼此串行阻塞。常见的进阶同步工具是：

- **读写锁（RWLock）**：允许任意多个读者同时进入临界区，但写者独占互斥。工程上需注意**写者饥饿**：如果源源不断的读者接力重叠进入，读计数永不归零，写者可能被无限饿死（需采用写优先策略）。
- **RCU（Read-Copy-Update）**：Linux 内核广泛使用的高性能无锁读机制。读者进入读临界区几乎零开销（仅禁用抢占，无原子写、无缓存行弹跳！）；写者不原地修改旧对象，而是**先克隆出一份新副本修改，再原子替换全局指针**；最后等待所有「在指针替换前进入读临界区的老读者」全部离开（称为一个**宽限期 Grace Period**）后，再安全释放旧副本内存！

> [!TIP]
> **RWLock 与 RCU 怎么选？** 读多写少且读临界区很短，RWLock 够用、语义直观；读极多、写极少、对读延迟极敏感且能接受「读者看到旧版本一会儿」的最终一致语义，用 RCU 更合适。注意 RCU 的读侧临界区**不能睡眠**（经典 RCU；可睡眠场景要用 SRCU），读者拿到的对象在读期间不能被释放；写者侧要处理宽限期与内存回收，复杂度不低，别在业务代码里随手造轮子。

### 信号量与条件变量（为何必须用 `while`？）

- **信号量（Semaphore）**：内部包含一个整数计数器 `S` 与等待队列，`P()` / `wait()` 把 `S` 减 1（若小于 0 则睡眠），`V()` / `post()` 把 `S` 加 1（若有等待者则唤醒）。它既可用于 `S=1` 的互斥，也可用于资源池限流（`S=K`，例如限制同时访问数据库的连接数）。
- **条件变量（Condition Variable）**：配合互斥锁实现「等待某个业务谓词成立」。其黄金铁律是**等待端必须用 `while` 循环检查条件，绝不能用 `if`！** 原因有二：
  1. **Mesa 语义下的「被插队」**：`cond_signal()` 仅把等待线程放到就绪队列，在它真正重新拿到锁之前，另一个线程可能已经先抢到锁并把缓冲区再次取空！
  2. **虚假唤醒（Spurious Wakeup）**：POSIX 与 Linux `futex` 实现允许线程在没有任何人调用 `signal` 时偶尔从等待中醒来。

<details>
<summary>数学推导（可选看）：为什么条件变量必须用 while——丢失唤醒与插队的时序推演</summary>

**场景 A：Mesa 语义下被第三方插队（用 `if` 会越界）**

假设缓冲区容量为 1，消费者 C1、C2 都用 `if (count == 0) wait()`，当前 `count = 1`：

1. C1 拿到锁，`if (count == 0)` 不成立，准备取数据，但还没执行 `count--` 就被抢占（或调度器切走）。
2. C2 拿到锁，同样看到 `count == 1`，取走数据并 `count--`（变为 0），再 `signal` 唤醒 C1。
3. C1 重新拿到锁，从 `wait()` 返回。因为它用的是 `if`，不再检查 `count`，直接 `buf[tail]` 读取——此时队列已空，越界/读到脏数据。

用 `while` 时，C1 醒来会重新检查 `count == 0`，发现条件不满足就继续睡，避免越界。

**场景 B：虚假唤醒**

POSIX 允许 `pthread_cond_wait` 在没有 `signal` 的情况下返回（实现或硬件原因）。用 `if` 时线程会直接往下走，把「被唤醒」误当成「条件成立」；用 `while` 则会重新检查谓词，条件不成立就继续等。

**场景 C：`signal` 丢失 / 忘记在锁内检查**

经典的错误写法是「先检查条件，再在锁外睡」：

```text
生产者：锁内 count++ → 锁外 signal
消费者：锁外 if (count == 0) { 加锁; wait; 解锁; }
```

若消费者在 `if (count == 0)` 之后、真正进入 `wait` 之前，生产者完成 `count++` 并 `signal`（此时等待队列为空），消费者随后进入 `wait` 就会永久睡眠。正确做法是：**检查谓词与 `wait` 在同一个互斥锁保护下完成**，`pthread_cond_wait` 内部会原子地释放锁并挂入等待队列。

**结论**：`while (predicate) wait(cond, mutex);` 是唯一稳妥的写法；`if` 只在「唤醒后一定轮到自己且不会虚假唤醒」的极强假设下才成立，而 POSIX 不提供这个假设。

</details>

```c
/* 生产者-消费者正确范式：有界环形缓冲区 */
pthread_mutex_lock(&mu);
while (count == 0) {                /* ★ 必须是 while，防虚假唤醒与插队！ */
    pthread_cond_wait(&not_empty, &mu); /* 原子释放 mu 并睡眠，醒来自动重获 mu */
}
int item = buf[tail];
tail = (tail + 1) % CAP;
count--;
pthread_cond_signal(&not_full);
pthread_mutex_unlock(&mu);
```

## 死锁、哲学家就餐与银行家算法手算

### 死锁的四个必要条件（Coffman 条件）

当一组线程中的每一个都在等待组内另一个线程持有的资源时，系统陷入永久停滞，即**死锁（Deadlock）**。死锁产生**当且仅当**以下四个条件同时成立：

1. **互斥（Mutual Exclusion）**：资源一次只能被一个线程独占。
2. **占有并等待（Hold and Wait）**：已持有至少一个资源，同时还在等待其他被占资源。
3. **不可剥夺（No Preemption）**：不能强行从持有者手中抢走资源，只能等其主动释放。
4. **循环等待（Circular Wait）**：存在环状等待链 T1 → T2 → … → Tk → T1。

图 5-1 以经典的**哲学家就餐**为例，展示了打破「循环等待」的工程金律——**锁排序（Lock Ordering）**。

```svg
<!-- caption: 图 5-1：哲学家就餐死锁环路（左：每人先拿左筷形成循环等待）与资源编号排序破环（右：P4 反序先拿低编号筷子） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar5r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="ar5g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>
  <line x1="380" y1="20" x2="380" y2="232" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>

  <!-- Left: Deadlock cycle -->
  <text x="190" y="28" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-rose)">死锁场景：循环等待环路（全先拿低→高失败）</text>
  <!-- 4 Philosophers & 4 Chopsticks for crystal clarity -->
  <rect x="148" y="48" width="84" height="32" rx="16" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="190" y="68" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P0 (持 F0)</text>

  <rect x="274" y="112" width="84" height="32" rx="16" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="316" y="132" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1 (持 F1)</text>

  <rect x="148" y="176" width="84" height="32" rx="16" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="190" y="196" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P2 (持 F2)</text>

  <rect x="22" y="112" width="84" height="32" rx="16" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="64" y="132" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P3 (持 F3)</text>

  <!-- Cycle arrows -->
  <line x1="232" y1="68" x2="296" y2="108" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#ar5r)"/>
  <text x="276" y="82" font-size="10" fill="var(--svg-rose)">等 F1</text>

  <line x1="296" y1="146" x2="232" y2="186" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#ar5r)"/>
  <text x="276" y="176" font-size="10" fill="var(--svg-rose)">等 F2</text>

  <line x1="148" y1="186" x2="84" y2="146" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#ar5r)"/>
  <text x="86" y="176" font-size="10" fill="var(--svg-rose)">等 F3</text>

  <line x1="84" y1="108" x2="148" y2="68" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#ar5r)"/>
  <text x="86" y="82" font-size="10" fill="var(--svg-rose)">等 F0</text>

  <text x="190" y="232" text-anchor="middle" font-size="11" fill="var(--svg-muted)">Wait-For Graph 存在有向环 → 永久卡死</text>

  <!-- Right: Lock Ordering breaks cycle -->
  <text x="570" y="28" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-green)">全局锁排序破环：恒先拿编号小的资源</text>

  <rect x="528" y="48" width="84" height="32" rx="16" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="570" y="68" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P0: F0→F1</text>

  <rect x="652" y="112" width="84" height="32" rx="16" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="694" y="132" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">P1: F1→F2</text>

  <rect x="528" y="176" width="84" height="32" rx="16" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="570" y="196" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">P2: F2→F3</text>

  <rect x="404" y="112" width="84" height="32" rx="16" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="446" y="132" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">P3: F0→F3</text>

  <line x1="612" y1="68" x2="674" y2="108" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#ar5g)"/>
  <line x1="674" y1="146" x2="612" y2="186" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#ar5g)"/>
  <line x1="468" y1="108" x2="528" y2="68" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar5g)"/>
  <text x="480" y="80" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-accent)">争抢 F0!</text>

  <rect x="482" y="116" width="176" height="24" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="570" y="132" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">F3 空出，P2 必定吃上饭</text>
  <text x="570" y="232" text-anchor="middle" font-size="11" fill="var(--svg-muted)">方向严格沿编号递增，数学上不可能成环</text>
</svg>
```

> [!IMPORTANT]
> **打破任意一个条件即可破死锁**：破坏互斥（只读共享/无锁结构）、破坏占有并等待（一次性申请全部资源，或拿不到就释放已有）、破坏不可剥夺（`trylock` 超时回退、数据库锁等待超时）、破坏循环等待（全局锁排序）。生产代码里最常见、成本最低的是**锁排序**：给所有锁定义全局顺序，任何线程按升序加锁。不要同时拿两把以上锁；非要拿，就写清楚顺序并让 `lockdep`/代码评审兜底。

### 银行家算法（死锁避免）完整手算

与工程里最常用的「锁排序预防」不同，Dijkstra 提出的**银行家算法**要求进程提前声明最大需求矩阵 `Max`，每次分配前试探性地假设放贷，检查系统是否仍处于**安全状态**（存在至少一条让所有进程依次完成并释放资源的**安全序列**）。

设系统有 3 类资源 `(A, B, C)`，当前可用资源 `Available = [3, 3, 2]`，5 个进程的分配矩阵 `Allocation` 与最大需求 `Max` 如下。由核心公式 `Need = Max - Allocation` 计算出尚需矩阵 `Need`：

| 进程 | `Allocation` (A,B,C) | `Max` (A,B,C) | **`Need = Max - Alloc`** |
| --- | --- | --- | --- |
| `P0` | `(0, 1, 0)` | `(7, 5, 3)` | `(7, 4, 3)` |
| `P1` | `(2, 0, 0)` | `(3, 2, 2)` | `(1, 2, 2)` |
| `P2` | `(3, 0, 2)` | `(9, 0, 2)` | `(6, 0, 0)` |
| `P3` | `(2, 1, 1)` | `(2, 2, 2)` | `(0, 1, 1)` |
| `P4` | `(0, 0, 2)` | `(4, 3, 3)` | `(4, 3, 1)` |

**安全性算法逐步演练**（初始 `Work = Available = [3, 3, 2]`）：

1. 扫描发现 `P1` 的 `Need = [1,2,2]` ≤ `[3,3,2]`，运行完毕释放资源 → `Work = [3,3,2] + [2,0,0] = [5,3,2]`。
2. 接着 `P3` 的 `Need = [0,1,1]` ≤ `[5,3,2]`，完成释放 → `Work = [5,3,2] + [2,1,1] = [7,4,3]`。
3. 此时 `P0` 的 `Need = [7,4,3]` ≤ `[7,4,3]`，完成释放 → `Work = [7,4,3] + [0,1,0] = [7,5,3]`。
4. `P2` 的 `Need = [6,0,0]` ≤ `[7,5,3]`，完成释放 → `Work = [7,5,3] + [3,0,2] = [10,5,5]`。
5. `P4` 的 `Need = [4,3,1]` ≤ `[10,5,5]`，完成释放 → `Work = [10,5,5] + [0,0,2] = [10,5,7]`。

找到安全序列 **`⟨P1, P3, P0, P2, P4⟩`**，故当前状态**安全**。

再检验动态请求：若 `P1` 请求资源 `Request = (1, 0, 2)`：

1. 检查 `Request ≤ Need[1]`：`[1,0,2] ≤ [1,2,2]` ✓
2. 检查 `Request ≤ Available`：`[1,0,2] ≤ [3,3,2]` ✓
3. 试分配：`Available' = [2,3,0]`，`Alloc'[1] = [3,0,2]`，`Need'[1] = [0,2,0]`。
4. 重跑安全性算法：仍能找到安全序列 **`⟨P1, P3, P0, P2, P4⟩`**（`P1` 结束后 `Work = [2,3,0]+[3,0,2]=[5,3,2]`，与上完全一致），因此**批准分配**！

把上面的手算写成可运行脚本，既能验算，也方便你改数据做练习：

```python
#!/usr/bin/env python3
# banker.py —— 银行家算法安全性检查（验算本章算例，可直接改数据）
def is_safe(avail, alloc, need):
    n = len(alloc)
    work = list(avail)
    done = [False] * n
    seq = []
    while len(seq) < n:
        picked = False
        for i in range(n):
            if not done[i] and all(need[i][k] <= work[k] for k in range(len(work))):
                work = [work[k] + alloc[i][k] for k in range(len(work))]
                done[i] = True
                seq.append(f"P{i}")
                picked = True
                break                      # 选一个就重新从头扫，得到下标靠前的安全序列
        if not picked:                     # 找不到可完成的进程 → 不安全
            return None, work
    return seq, work

avail = [3, 3, 2]
alloc = [[0, 1, 0], [2, 0, 0], [3, 0, 2], [2, 1, 1], [0, 0, 2]]
maxm  = [[7, 5, 3], [3, 2, 2], [9, 0, 2], [2, 2, 2], [4, 3, 3]]
need  = [[maxm[i][k] - alloc[i][k] for k in range(3)] for i in range(5)]

print("Need =", need)
print("initial safe sequence:", is_safe(avail, alloc, need)[0])

# 模拟 P1 请求 (1, 0, 2)：先检查，再试分配
req = [1, 0, 2]
if all(req[k] <= need[1][k] and req[k] <= avail[k] for k in range(3)):
    avail2 = [avail[k] - req[k] for k in range(3)]
    alloc2 = [row[:] for row in alloc]
    need2  = [row[:] for row in need]
    alloc2[1] = [alloc[1][k] + req[k] for k in range(3)]
    need2[1]  = [need[1][k] - req[k] for k in range(3)]
    seq, _ = is_safe(avail2, alloc2, need2)
    print("grant P1(1,0,2):", "safe ->" if seq else "unsafe, reject", seq)
```

运行 `python3 banker.py`，预期输出：

```text
Need = [[7, 4, 3], [1, 2, 2], [6, 0, 0], [0, 1, 1], [4, 3, 1]]
initial safe sequence: ['P1', 'P3', 'P0', 'P2', 'P4']
grant P1(1,0,2): safe -> ['P1', 'P3', 'P0', 'P2', 'P4']
```

### 优先级反转与优先级继承（火星探路者号教训）

1997 年著名的「火星探路者号」频繁重启事故就是由**优先级反转（Priority Inversion）**酿成的：低优先级任务 `L` 持有了总线互斥锁；高优先级任务 `H` 启动等待该锁而被阻塞；此时一个**毫不相干的中优先级任务 `M`** 就绪并抢占了 `L`！结果 `L` 拿不到 CPU 释放不了锁，`H` 反而被 `M` 间接饿死并触发看门狗复位。

标准解法是 **优先级继承（Priority Inheritance，Linux `PI-futex` / RT-Mutex）**：当 `H` 阻塞在 `L` 持有的锁上时，内核**临时把 `L` 的优先级抬升到 `H` 的高度**，阻止 `M` 插队；一旦 `L` 解锁释放临界区，其优先级立刻恢复原状。另一种思路是**优先级天花板（Priority Ceiling）**：给锁设定一个「天花板优先级」，任何持锁者自动继承该优先级，适合锁集合固定的实时系统。

```svg
<!-- caption: 图 5-2：优先级反转（上：中优先级 M 抢占持锁的 L 拖死高优先级 H）与优先级继承（下：L 临时抬升至 H 快速解锁） -->
<svg viewBox="0 0 760 226" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="226" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">优先级反转 vs 优先级继承时间轴对比</text>

  <!-- Upper panel: Inversion -->
  <text x="26" y="54" font-size="12" font-weight="700" fill="var(--svg-rose)">① 未启用继承（发生反转）</text>
  <rect x="26" y="64" width="110" height="28" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="81" y="82" text-anchor="middle" font-size="11" fill="var(--svg-ink)">L 持锁运行</text>

  <rect x="136" y="64" width="84" height="28" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="178" y="82" text-anchor="middle" font-size="11" fill="var(--svg-ink)">H 等锁阻塞</text>

  <rect x="220" y="64" width="260" height="28" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="350" y="82" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">中优先级 M 抢占 L（H 被无辜拖延！）</text>

  <rect x="480" y="64" width="110" height="28" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="535" y="82" text-anchor="middle" font-size="11" fill="var(--svg-ink)">L 继续并解锁</text>

  <rect x="590" y="64" width="144" height="28" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="662" y="82" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">H 终于获锁执行</text>

  <!-- Lower panel: Inheritance -->
  <text x="26" y="132" font-size="12" font-weight="700" fill="var(--svg-green)">② 启用优先级继承（PI Mutex）</text>
  <rect x="26" y="142" width="110" height="28" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="81" y="160" text-anchor="middle" font-size="11" fill="var(--svg-ink)">L 持锁运行</text>

  <rect x="136" y="142" width="124" height="28" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="198" y="160" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">L 继承 H 优先级</text>

  <rect x="260" y="142" width="144" height="28" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="332" y="160" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">H 立即获锁完成</text>

  <rect x="404" y="142" width="260" height="28" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="534" y="160" text-anchor="middle" font-size="11" fill="var(--svg-ink)">M 正常在 H 之后运行</text>

  <rect x="664" y="142" width="70" height="28" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="699" y="160" text-anchor="middle" font-size="11" fill="var(--svg-ink)">L 收尾</text>

  <text x="380" y="206" text-anchor="middle" font-size="11" fill="var(--svg-muted)">启用继承后，M 无法抢占临时拥有 H 优先级的 L；锁一释放，L 立刻退回原优先级，H 零延误</text>
</svg>
```

> [!NOTE]
> **普通 `pthread_mutex` 默认不做优先级继承**：Linux 上要显式用 `PTHREAD_PRIO_INHERIT` 属性创建互斥锁（`pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)`），或在内核里用 `rt_mutex`。实时/音视频/机器人项目如果混用实时线程和普通锁，一定要检查锁的 PI 属性，否则可能偶发「高优先级线程卡住、低优先级线程在跑」的诡异延迟——而且普通性能分析工具往往看不出来。

## 完整可运行代码：pthread 竞态复现、Ticket Lock 与银行家算法

下面给出可在 Linux 直接 `gcc -pthread -O2` 运行的 C 实验程序：分别演示无锁竞态丢计数、公平 Ticket Lock 零误差修正，以及生产-消费者条件变量同步。

```c
/* sync_lab.c —— 演示无锁竞态条件、Ticket Lock 修复与有界缓冲区条件变量 */
#include <stdio.h>
#include <pthread.h>

#define NTHREADS 4
#define ITERS    200000

static volatile long unsafe_cnt = 0;
static volatile long safe_cnt = 0;

typedef struct {
    volatile unsigned int next_ticket __attribute__((aligned(64))); /* 避免伪共享 */
    volatile unsigned int serving     __attribute__((aligned(64)));
} ticket_lock_t;

static ticket_lock_t tlock = {0, 0};

static void ticket_lock(ticket_lock_t *lk) {
    unsigned int my = __atomic_fetch_add(&lk->next_ticket, 1, __ATOMIC_RELAXED);
    while (__atomic_load_n(&lk->serving, __ATOMIC_ACQUIRE) != my) {
        __builtin_ia32_pause();
    }
}

static void ticket_unlock(ticket_lock_t *lk) {
    __atomic_add_fetch(&lk->serving, 1, __ATOMIC_RELEASE);
}

static void *worker(void *arg) {
    (void)arg;
    for (int i = 0; i < ITERS; i++) {
        unsafe_cnt++;                 /* 无锁：多线程交错读改写必丢更新 */

        ticket_lock(&tlock);
        safe_cnt++;                   /* 公平自旋锁保护临界区 */
        ticket_unlock(&tlock);
    }
    return NULL;
}

/* 生产者-消费者共享队列 */
#define QCAP 4
static int ring[QCAP];
static int head = 0, tail = 0, qcount = 0, produced_sum = 0, consumed_sum = 0;
static pthread_mutex_t qmu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t  not_full = PTHREAD_COND_INITIALIZER;
static pthread_cond_t  not_empty = PTHREAD_COND_INITIALIZER;

static void *producer(void *arg) {
    (void)arg;
    for (int i = 1; i <= 100; i++) {
        pthread_mutex_lock(&qmu);
        while (qcount == QCAP) pthread_cond_wait(&not_full, &qmu);
        ring[head] = i;
        head = (head + 1) % QCAP;
        qcount++;
        produced_sum += i;
        pthread_cond_signal(&not_empty);
        pthread_mutex_unlock(&qmu);
    }
    return NULL;
}

static void *consumer(void *arg) {
    (void)arg;
    for (int i = 1; i <= 100; i++) {
        pthread_mutex_lock(&qmu);
        while (qcount == 0) pthread_cond_wait(&not_empty, &qmu);
        int v = ring[tail];
        tail = (tail + 1) % QCAP;
        qcount--;
        consumed_sum += v;
        pthread_cond_signal(&not_full);
        pthread_mutex_unlock(&qmu);
    }
    return NULL;
}

int main(void) {
    pthread_t th[NTHREADS];
    for (int i = 0; i < NTHREADS; i++) pthread_create(&th[i], NULL, worker, NULL);
    for (int i = 0; i < NTHREADS; i++) pthread_join(th[i], NULL);

    printf("expected=%d  unsafe_cnt=%ld  safe_cnt=%ld\n",
           NTHREADS * ITERS, unsafe_cnt, safe_cnt);

    pthread_t p, c;
    pthread_create(&p, NULL, producer, NULL);
    pthread_create(&c, NULL, consumer, NULL);
    pthread_join(p, NULL);
    pthread_join(c, NULL);
    printf("prod_sum=%d  cons_sum=%d\n", produced_sum, consumed_sum);
    return 0;
}
```

```bash
gcc -Wall -Wextra -O2 -pthread sync_lab.c -o sync_lab
./sync_lab
```

```text
expected=800000  unsafe_cnt=438219  safe_cnt=800000
prod_sum=5050  cons_sum=5050
```

（注：`unsafe_cnt` 每次运行都会是一个小于 `800000` 的随机值，而 `safe_cnt` 与 `cons_sum` 恒为确定精确值。若你的机器核数少/调度不巧，`unsafe_cnt` 可能接近 800000，多跑几次即可看到差异；要稳定复现竞态，可把 `ITERS` 调大或加 `-O0`。）

## 面试高频与速查

**Q：什么是竞态条件？临界区保护有哪三个要求？**
A：多个线程并发读写共享状态，最终结果取决于调度交错，就叫竞态条件。临界区保护需满足：互斥（同一时刻最多一个线程进入）、空闲让进（临界区空闲时等待者能进入，决策有限时间完成）、有限等待（不能无限被插队，防饥饿）。三大要求对应「安全性、活性、公平性」，缺一不可；只用 `flag` 检查再置位无法同时满足互斥与空闲让进。

**Q：自旋锁和互斥锁（Mutex）怎么选？自旋锁能睡眠吗？**
A：自旋锁忙等，不切上下文，适合极短临界区（几十到几百纳秒）、多核、且绝不能在持锁时睡眠；Mutex 抢不到就睡眠让出 CPU，适合较长临界区、可能阻塞的代码（I/O、分配内存、调回调）。中断上下文只能用自旋锁（且要 `_irqsave` 关本核中断防重入），因为在中断里睡眠会死。单核上自旋锁还必须关抢占，否则持锁线程被抢占会让另一个线程原地空转。经验：临界区里只要可能出现「等待/睡眠/不确定耗时」，就用 Mutex。

**Q：CAS 是什么？ABA 问题怎么解决？无锁一定比加锁快吗？**
A：CAS（Compare-And-Swap）原子地比较内存值与期望值，相等才写入新值并返回成功，否则失败。它实现了无锁更新（如原子自增、无锁栈）。ABA 是值从 A 变成 B 又变回 A，CAS 只看当前值会误以为没变过；在链表/栈里可能导致「基于旧快照继续操作」的错误。解法：带版本号的 CAS（128 位 tagged pointer）、指针 + 引用计数/epoch、避免直接复用的内存池、或改用锁/RCU。无锁编程不是「不用锁就更快」：低竞争、临界区短时，一把好锁（甚至自旋锁/Ticket）往往更快、更好维护；高竞争、临界区含复杂逻辑或有阻塞时，CAS 重试、缓存行弹跳和内存回收（ABA/hazard pointer/epoch）会让复杂度与 Bug 率飙升。无锁适合简单原子状态更新（计数器、标志位、引用计数、单生产者单消费者环形缓冲）；复杂结构通常用锁 + 分片/批处理或成熟库。先基准测试（`perf stat`、P99 延迟）再决定，别为了「看起来高级」上无锁。

**Q：`volatile` 能当同步用吗？`memory_order` 怎么理解？**
A：不能。`volatile` 只防编译器优化掉访问，不保证原子性也不保证多核可见顺序（Java 的 `volatile` 有 happens-before，但 `count++` 仍非原子）。C/C++ 用 `std::atomic`；默认 `memory_order_seq_cst` 最安全，性能敏感时用 `acquire/release` 配对（写侧 release、读侧 acquire）建立 happens-before，计数器等独立变量可用 `relaxed`。x86 强内存序下 acquire/release 多为编译屏障，ARM64 上会生成 `ldar`/`stlr`；禁止用普通变量 + 自行插入 `mfence` 的土办法替代原子操作。

**Q：什么是伪共享（False Sharing）？怎么避免？**
A：两个线程频繁写不同变量，但变量落在同一条 64B 缓存行，缓存一致性协议会不停让对方的缓存行失效、来回搬运，性能随核数增加反而下降。典型场景是数组元素/计数器数组、线程各自的状态结构挨着放。解决：用 `alignas(64)`、`__attribute__((aligned(64)))` 或 `std::hardware_destructive_interference_size` 对齐/填充，让热点变量独占缓存行；或把按线程的数据聚合到局部变量最后再合并（减少共享写）。排查：`perf stat` 的缓存失效/`perf c2c`（若有）。

**Q：Linux futex 是怎么工作的？什么是丢唤醒？**
A：futex 是「用户态快速路径 + 内核态等待队列」的混合体：无竞争时原子 CAS 直接拿锁，零系统调用；有竞争时改状态位并 `FUTEX_WAIT` 睡进内核，解锁者发现有人等才 `FUTEX_WAKE`。丢唤醒是「检查条件」与「进入睡眠」之间有窗口：线程看到锁被占准备睡，另一线程恰好解锁并唤醒（此时队列为空），前者再睡就没人叫醒。futex 在内核挂队前会原子重验用户态值，若已变化则返回 `EAGAIN` 让线程重试；条件变量则要求检查和等待在同一把锁内完成。

**Q：条件变量为什么必须用 `while` 而不是 `if`？`signal` 和 `broadcast` 怎么选？**
A：两个原因：Mesa 语义下 `signal` 只把等待者移到就绪队列，它重新拿锁前可能被别的线程插队把条件改回不成立；另外 POSIX 允许虚假唤醒。用 `while (predicate)` 醒来后重新检查，两个问题都能兜住。`signal` 唤醒一个等待者（有多个同类等待者时可能唤错/唤醒后条件仍不满足，但 `while` 会再睡；若等待者条件不同，用 `broadcast` 更稳）；`broadcast` 唤醒全部，适合「状态变化影响多个等待者」或不同谓词共用一个条件变量的场景，代价是惊群，要配合 `while` 重检。实际工程中优先让每个条件变量只对应一个谓词。

**Q：死锁的四个必要条件是什么？实际项目怎么防、怎么查？**
A：互斥、占有并等待、不可剥夺、循环等待，四者同时成立才死锁。预防：全局锁排序（最常用）、拿不到就释放重试（破坏占有并等待）、`trylock` 超时（破坏不可剥夺）、一次性申请（破坏占有并等待）、数据库按固定顺序更新行/加锁。银行家算法是「避免」而非「预防」，要求预知 `Max`、每次分配做安全性检查，通用 OS 和业务系统基本不用，但考试与理解安全状态很有价值：安全状态保证存在让所有进程完成的序列，不安全状态不一定立刻死锁，但可能。排查：C/C++ 看 `gdb thread apply all bt` 是否有互相等待；Java `jstack`/`jcmd Thread.print` 会直接报 `Found one Java-level deadlock`；Go 用 SIGQUIT 栈转储；数据库看 `SHOW ENGINE INNODB STATUS` 的 `LATEST DETECTED DEADLOCK` 或 `pg_locks`/`pg_stat_activity`；内核开 `lockdep` 看 `possible circular locking dependency`，或 `perf lock` 找热点锁。

**Q：读写锁和 RCU 的区别？RCU 的宽限期是什么？**
A：读写锁允许多读者并发，但读者要写计数/原子操作，写者独占并可能饿死；RCU 读者几乎零开销（只禁用抢占），写者克隆新对象、原子替换指针，等所有「替换前进入读临界区」的老读者退出（这就是宽限期 Grace Period）后才释放旧对象。RCU 适合读极多写极少、读侧短小且不睡眠的场景；写侧与回收复杂，宽限期长短影响内存占用。经典 RCU 读侧不能睡眠；要睡眠读用 SRCU。RWLock 更通用，注意写者饥饿与公平性。

**Q：优先级反转是什么？优先级继承怎么解决？**
A：低优先级 L 持锁，高优先级 H 等锁，此时无关的中优先级 M 抢占 L，导致 L 无法释放锁、H 间接被 M 饿死，即优先级反转。优先级继承让 L 在 H 等待其锁期间临时继承 H 的优先级，阻止 M 插队，L 解锁后恢复。Linux 用 `PI-futex`/`rt_mutex`，`pthread_mutex` 需显式 `PTHREAD_PRIO_INHERIT`；实时系统还可能用优先级天花板。火星探路者号（1997）是经典案例。普通 mutex 不做 PI，实时项目要专门检查。

**一句话记住**

- `counter++` 不是原子；临界区要互斥、空闲让进、有限等待；`volatile` 不是同步，CAS 要防 ABA，无锁不等于更快。
- 自旋锁忙等只管极短临界区；Mutex 睡眠；中断上下文只能自旋且要关中断；`futex` 无竞争零系统调用。
- 条件变量一律 `while (predicate) wait(...)`；检查条件与等待必须在同一把锁内，`if` 会被插队和虚假唤醒击穿。
- 死锁四条件：互斥、占有等待、不可剥夺、循环等待；最实用的是全局锁排序；银行家算法要求预知 `Max`，工程少用；优先级反转用 PI Mutex。
- 排障：TSan/Helgrind 抓竞态，`jstack`/`pprof`/`gdb` 抓锁等待，`perf lock`/`lockdep` 抓内核锁问题，`strace -e futex` 看用户态等待。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 偶发崩溃、丢计数，加日志打印后反而不再复现（Heisenbug） | 共享变量存在数据竞争，日志的 I/O 延时恰好改变线程交错时序 | 使用 `-fsanitize=thread`（ThreadSanitizer）静态/动态捕捉未同步读写；不要用「加日志/加 sleep」来验证修复 |
| 持有自旋锁时调用 `sleep()` 或 `kmalloc(GFP_KERNEL)` 导致死锁 | 中断/抢占被关闭，线程睡去后别人一直忙等该锁，CPU 全部锁死 | 自旋锁内禁睡、禁耗时 I/O；长临界区换用可睡眠的 Mutex |
| 两个变量分属不同线程高频更新，性能却随核数增加急剧下降 | **伪共享（False Sharing）**：两个变量挤在同一条 64 B 缓存行内反复 Invalid | 使用 `__attribute__((aligned(64)))` 或 `alignas(64)` 独占缓存行；减少共享写的频率 |
| 条件变量偶发空读数组越界 | 使用了 `if (qcount == 0)` 而非 `while (qcount == 0)` | 始终用 `while` 重验谓词，防止虚假唤醒与 Mesa 语义插队 |
| 线程 A 锁 `m1→m2`，线程 B 锁 `m2→m1` 偶发系统永久卡死 | 违反全局锁顺序，形成死锁循环等待 | 对所有多锁路径强制按锁地址或固定编号升序加锁，或用 `lockdep` 检测 |
| 用 `volatile int flag` 做「先写数据再置 flag」的双检锁，偶发读到半初始化对象 | `volatile` 只防编译器优化，不保证原子性与 acquire/release 顺序 | 用 `std::atomic` 的 release 写 + acquire 读，或直接用锁；不要自造内存序 |
| 自旋锁在单核上偶发卡死、多核上抢不到 | 单核未关抢占导致持锁线程被切走；或 `xchg` 自旋导致缓存行风暴/不公平 | 内核用 `spin_lock_irqsave`/关抢占；高竞争用 Ticket/qspinlock/TTAS；临界区长就换 Mutex |
| 业务里锁粒度太大，吞吐随线程数增加不升反降 | 临界区里做了 I/O、日志、回调、分配内存、甚至等网络；锁竞争把并发串行化 | 缩小临界区，锁内只做状态更新；把 I/O/回调移到锁外；考虑读写锁、分片锁、无锁原子或消息传递 |
| 持锁时调用外部回调/虚函数/插件，偶发死锁 | 回调内部又去拿同一把锁（非递归）或按相反顺序拿锁，形成死锁/自死锁 | 明确锁的所有权边界，持锁不调外部代码；必须回调时先释放锁，或使用可重入锁并严格文档化 |
| Go/Java 服务线程/协程暴涨，内存与切换飙升，最终 OOM 或卡死 | 在锁内阻塞（网络/数据库）、无界队列、协程泄漏；读写锁写者饥饿或条件变量误用 | `jstack`/`pprof` 看栈与锁等待；给队列/线程池设上限与超时；Go 用 `go tool pprof` 的 block/mutex profile；区分阻塞在锁、网络还是 GC |
| 实时线程偶发延迟数百毫秒，普通线程却在跑 | 优先级反转：低优先级线程持锁被中优先级抢占；或用了非 PI 的普通 Mutex | 用 PI Mutex（`PTHREAD_PRIO_INHERIT`）或 `rt_mutex`；检查 `chrt -p` 与锁属性；必要时用优先级天花板 |
| ThreadSanitizer 报 `unexpected memory mapping` 或与 ASan 冲突 | 新版内核高 ASLR 与 TSan 运行时兼容问题；ASan 与 TSan 不能同时链接 | 尝试 `setarch $(uname -m) -R ./app` 关闭 ASLR，或升级编译器/内核；TSan 与 ASan 分开构建、分开跑 |
| 加了 `alignas(64)` 仍看到伪共享/缓存抖动 | 只对齐了单个变量，但同线程访问的多个热点仍在同一行，或相邻结构体跨行 | 观察 `perf c2c`/缓存失效计数；把线程私有数据整体对齐或按缓存行填充；用局部聚合减少共享写 |

### 排错命令与定位步骤

1. **C/C++ 数据竞争：先用 TSan（或 Helgrind）**

   ```bash
   gcc -fsanitize=thread -g -O1 -pthread sync_lab.c -o sync_lab_tsan
   ./sync_lab_tsan
   # 备选：Valgrind（更慢，适合小用例）
   valgrind --tool=helgrind --history-level=approx ./sync_lab
   ```

   TSan 会打印 `WARNING: ThreadSanitizer: data race`，带上读写地址、线程号与两边调用栈（`#0 worker sync_lab.c:...`）；`SUMMARY` 行能直接定位到竞争变量所在源码行。注意 TSan 不能与 ASan 同时链接，需要单独构建；若报 `unexpected memory mapping`，试 `setarch $(uname -m) -R ./app`。它抓不到「锁内逻辑错误」与死锁，只能抓数据竞争和部分锁顺序问题；`helgrind` 更慢但无需重编译，适合小规模验证。

2. **卡死/死锁：看所有线程到底卡在哪把锁**

   ```bash
   # C/C++：gdb 抓全线程栈；pstack 需要单独安装
   gdb -q -p <pid> -ex "thread apply all bt" -ex "detach" -ex "quit"
   # 或
   pstack <pid> 2>/dev/null || eu-stack -p <pid>
   # 只想知道谁在等 futex
   strace -f -p <pid> -e trace=futex -T
   # 看内核等待点（需权限）
   ps -eLo pid,tid,stat,wchan:24,comm | grep -E "futex|mutex|D"
   ```

   典型死锁栈：线程 A 停在 `pthread_mutex_lock`/`futex` 等锁 L2、线程 B 等锁 L1，而 A 持有 L1、B 持有 L2。`gdb` 输出里看 `__lll_lock_wait`/`pthread_mutex_lock` 的调用链与持有的锁；注意识别「真死锁」与「只是慢」：死锁的等待图成环且长时间不变，慢可能是锁竞争、I/O 或调度。

3. **Java / Go 的锁等待与死锁**

   ```bash
   # Java：jstack 自带死锁检测；jcmd 是更推荐的入口
   jstack <pid> | grep -A 20 "Found one Java-level deadlock"
   jcmd <pid> Thread.print
   # Go：SIGQUIT 打印全部 goroutine 栈，找 semacquire/mutex 等待
   kill -QUIT <pid>
   # Go 的锁/阻塞 profile（需在服务里开启）
   # import _ "net/http/pprof"
   # runtime.SetMutexProfileFraction(1); runtime.SetBlockProfileRate(1)
   go tool pprof http://127.0.0.1:6060/debug/pprof/mutex
   go tool pprof http://127.0.0.1:6060/debug/pprof/block
   ```

   Java 的 `Found one Java-level deadlock` 会列出「线程 A 等锁 X，被线程 B 持有；线程 B 等锁 Y，被线程 A 持有」；没有报告但请求卡住，看线程栈里大量 `BLOCKED`/`WAITING` 与具体锁对象。Go 的 `SIGQUIT` 输出很长，用 grep 找 `semacquire`、`sync.(*Mutex).Lock`、`chan receive`；mutex/block profile 适合看累积热点，线上采样注意开销。

4. **内核/系统锁与 futex 竞争**

   ```bash
   # 用户态 futex 竞争概览（-c 汇总）
   strace -f -c -e trace=futex ./app
   # perf lock：内核锁 contention（按需开启，开销不小）
   sudo perf lock record -- ./app
   sudo perf lock report | head -n 30
   # 内核死锁检测（CONFIG_PROVE_LOCKING 开启时）
   dmesg -T | grep -iE "possible circular locking|lockdep|deadlock"
   cat /proc/lockdep 2>/dev/null | head
   # 排查 D 状态任务（需 root；sysrq 会打印所有阻塞任务栈）
   echo w | sudo tee /proc/sysrq-trigger && dmesg -T | tail -n 80
   ```

   `perf lock` 需要内核支持锁事件追踪（相关调试配置）与 root 权限，不同内核版本可用的子命令/字段可能不同，很多生产内核默认未开启；没有条件时先用 `strace -c -e futex` 与 `gdb`/`jstack` 定位。`lockdep` 同样需要开启 `CONFIG_PROVE_LOCKING` 的调试内核，部分发行版/调试内核提供，很多桌面/云内核默认没有；没有时就靠 `gdb`/`perf lock`/代码审查锁顺序。`/proc/sysrq-trigger` 的 `w` 只打印阻塞任务，不会修复问题。

5. **数据库与业务层死锁**

   ```sql
   -- MySQL / InnoDB：看最近一次死锁的两个事务、持有/等待的锁
   SHOW ENGINE INNODB STATUS\G
   -- PostgreSQL：死锁后查锁与活动会话（需 pg_locks/pg_stat_activity 权限）
   SELECT pid, wait_event_type, wait_event, state, query FROM pg_stat_activity;
   SELECT locktype, relation, mode, granted, pid FROM pg_locks WHERE NOT granted;
   ```

   MySQL 看 `LATEST DETECTED DEADLOCK` 段落；PostgreSQL 在 `deadlock_timeout` 后检测并中止其中一个事务，日志会提示 `deadlock detected`，再用 `pg_locks` 看谁等谁。业务侧常见根因是「更新多行/多表顺序不一致」「先查后改的事务隔离级别问题」「大事务持锁太久」；解决成按主键顺序更新、缩短事务、降低隔离级别或加锁粒度，而不是简单重试掩盖。

### 工程实践建议

- **锁顺序写进规范，并用工具兜底**：任何需要同时持有多把锁的路径，按固定全局顺序（如锁地址、业务 ID、表名排序）加锁；代码评审高亮多锁函数；内核/大型 C++ 项目引入 `lockdep`/TSan/静态分析；业务层优先「一把锁只保护一个状态」。
- **临界区只做内存状态更新**：不要在锁内做 I/O、日志刷盘、`malloc`、回调、`sleep`、等网络；必须做的先拷贝快照到锁外处理。锁粒度用 benchmark 调，不是越细越好（过细会导致多次加锁、状态不一致窗口）。
- **条件变量封装成「等待谓词」**：统一 `while (!pred) wait(...)`，每次 `signal` 前先在锁内改状态并确认有等待者；多用 `broadcast` 前想清楚是否真的需要唤醒全部；给等待加超时用于排障（但业务上不要用超时掩盖死锁）。
- **线程安全测试进 CI**：TSan/Helgrind 跑并发单测；Java 用 `ThreadMXBean.findDeadlockedThreads` 或 `jcmd`；Go 用 `-race`（`go test -race`）和 mutex profile；C++ 的 `-fsanitize=thread` 与单元测试结合。注意 `-race`/TSan 有性能开销，只用于测试构建。
- **无锁/原子操作慎用**：先写锁版本、测出瓶颈，再考虑 CAS/TTAS/无锁队列；无锁内存回收（hazard pointer/epoch/RCU）是独立难题；`std::atomic` 默认 `seq_cst` 更安全，优化内存序前先理解 happens-before。
- **实时与优先级**：实时线程使用的锁要启用优先级继承（`PTHREAD_PRIO_INHERIT`/`rt_mutex`），避免优先级反转；持锁时间要短；`SCHED_FIFO` + 普通 mutex 的组合是经典事故素材。
- **版本与平台说明**：TSan 在 GCC/Clang 可用，不能与 ASan 同时链接，部分内核 ASLR 配置需 `setarch -R`；`perf lock`/`lockdep` 需要内核配置与权限；`PTHREAD_PRIO_INHERIT` 需要 glibc 支持且线程以 `SCHED_FIFO`/`SCHED_RR` 等实时策略运行才有意义；`parking_lot` 等库的实现细节随版本变化，选型以基准测试为准。

## 实战小任务

**目标**：用 20–30 分钟复现一次「锁顺序相反」的死锁，用 `faulthandler` 打印线程栈看清谁等谁，再用锁排序修复；同时用 ThreadSanitizer 抓出无锁计数的数据竞争。

**步骤**：

1. 保存并运行死锁复现脚本：

   ```python
   # deadlock_demo.py —— 复现两个锁顺序相反的死锁，并用 faulthandler 打印线程栈
   import faulthandler
   import threading
   import time

   a = threading.Lock()
   b = threading.Lock()

   def worker(name, first, second):
       with first:
           print(f"{name}: got first lock", flush=True)
           time.sleep(0.2)                 # 放大交错窗口，确保两个线程都拿到第一把锁
           with second:
               print(f"{name}: got second lock", flush=True)
               time.sleep(1.0)

   ta = threading.Thread(target=worker, args=("A", a, b), name="worker-A")
   tb = threading.Thread(target=worker, args=("B", b, a), name="worker-B")
   ta.start()
   tb.start()
   faulthandler.dump_traceback_later(3, exit=True)  # 3 秒后打印所有线程栈并退出
   ta.join()
   tb.join()
   ```

   ```bash
   python3 deadlock_demo.py
   ```

2. 观察输出：两个线程各拿到第一把锁后互相等第二把锁，3 秒后 `faulthandler` 打印所有线程栈并退出。指出哪一行在等哪把锁，画出等待图（A 持 a 等 b，B 持 b 等 a），说明它满足死锁四条件中的哪几条。

3. 修复：让两个线程按同一顺序加锁（例如都先 `a` 后 `b`，把参数改成 `("B", a, b)`，或改成按 `id()` 排序加锁的辅助函数），重跑确认两个线程都能打印 `got second lock` 并正常结束。思考：修复后并发度发生了什么变化？如何在不死锁的前提下保留并发？

4. 用 TSan 抓 `sync_lab.c` 的竞态，再修好它：

   ```bash
   gcc -fsanitize=thread -g -O1 -pthread sync_lab.c -o sync_lab_tsan
   ./sync_lab_tsan 2>&1 | head -n 40
   ```

   找到 `WARNING: ThreadSanitizer: data race` 指向的变量（应为 `unsafe_cnt`），把 `unsafe_cnt++` 也放进 `ticket_lock`/`ticket_unlock` 之间（或改成原子加），重新编译运行，确认 TSan 不再报该竞争、且计数与 `expected` 一致。

**预期输出**：

- 死锁版本：

  ```text
  A: got first lock
  B: got first lock
  Timeout (0:00:03)!
  Thread 0x0000... (most recent call first):
    File "deadlock_demo.py", line 13 in worker
    ...
  Thread 0x0000... (most recent call first):
    File "deadlock_demo.py", line 13 in worker
    ...
  ```

  （两个线程栈都会停在 `with second:` 对应的等待处；行号/线程地址随环境变化。）

- TSan 版本会输出形如：

  ```text
  WARNING: ThreadSanitizer: data race (pid=...)
    Write of size 8 at 0x... by thread T2:
      #0 worker sync_lab.c:...
    Previous write of size 8 at 0x... by thread T1:
      #0 worker sync_lab.c:...
  SUMMARY: ThreadSanitizer: data race sync_lab.c:... in worker
  ```

**验收标准**：

- 能指出死锁版本中两个线程各自持有什么、等待什么，说明「循环等待」与「占有并等待」如何同时成立。
- 修复版本能正常结束且两个线程都拿到第二把锁；能解释「统一锁顺序」牺牲了部分并行度，但换来无死锁。
- 能说清 TSan 报告里 `Write`/`Previous write` 两边调用栈的含义，并指出为什么 `safe_cnt` 没有报竞争而 `unsafe_cnt` 报了。
- 修复后 `sync_lab_tsan` 无该 data race 警告，`safe_cnt == expected`。

**可选扩展**：

- 用 `valgrind --tool=helgrind ./sync_lab` 对比 TSan 的输出（更慢，但不需要重新编译）。
- 给 `deadlock_demo.py` 加超时锁：用 `threading.Lock.acquire(timeout=0.5)` 实现「拿不到就释放已持有的锁并重试」，观察不再死锁但可能活锁；讨论公平性。
- 把 `sync_lab.c` 中的 `ticket_lock` 改成 TTAS 自旋（先普通读 `serving`，再原子读/写），用 `perf stat` 对比高竞争下的缓存/指令数与耗时；或用 `strace -f -c -e futex` 观察条件变量在生产-消费者里触发了多少次 futex。

## 本章小结

- 竞态的本质是「非原子的读-改-写」被调度交错；临界区必须满足互斥、空闲让进、有限等待，任何绕过锁的访问路径都会破坏保护。
- 硬件提供 `xchg`/`CAS`/LL-SC 作为原子基础；自旋锁适合极短临界区，高竞争下会产生 O(N²) 缓存一致性流量，TTAS/qspinlock 分别用「只读自旋」和「独立缓存行节点」降低扩展性开销；`volatile` 不能替代原子操作与内存屏障。
- Mutex/`futex` 用「无竞争用户态、有竞争才陷内核」兼顾性能与阻塞；条件变量必须 `while` 重检谓词，检查条件与等待必须在同一把锁内；读写锁与 RCU 适合读多写少，RCU 的读侧不睡眠、写侧要等宽限期。
- 死锁四条件（互斥、占有等待、不可剥夺、循环等待）同时成立才发生；工程上最实用的是全局锁排序，银行家算法用于理解安全状态但要求预知 `Max`，通用系统很少采用；优先级反转用优先级继承/PI Mutex 解决。
- 工具链：TSan/Helgrind 抓竞态，`gdb`/`jstack`/`SIGQUIT`/`pprof` 抓锁等待与死锁，`perf lock`/`lockdep` 抓内核锁竞争，`strace -e futex` 看用户态等待；把线程安全测试（TSan、`go test -race`）放进 CI。
- 写出正确并发代码的顺序：先识别共享状态与访问路径 → 用锁/原子/消息传递建立明确的 happens-before → 条件变量用 `while` → 锁顺序写进规范 → 用工具验证。不要用「加日志/加 sleep/多跑几次」来证明线程安全。

## 动手练习与思考题

1. **Ticket Lock 的内存序问题**：如果在 `ticket_unlock()` 中用普通非原子的写配合 `__ATOMIC_RELAXED` 而非 `__ATOMIC_RELEASE`，在弱内存序架构（如 ARM64）上可能发生什么故障？

<details>
<summary>参考答案与解题思路</summary>

ARM64 与 RISC-V 允许 CPU 对无依赖的普通内存写操作做乱序重排。如果解锁端 `serving++` 使用 `RELAXED`，处理器可能先把 `serving++` 暴露给下一个线程，而**临界区内部对共享数据 `safe_cnt` 的修改还滞留在写缓冲区里**。新线程拿到锁读到旧的 `safe_cnt`，直接击穿互斥保护。配对的 `RELEASE`（解锁）+ `ACQUIRE`（加锁）语义保证了释放前的全部写入严格对获取后的全部读取可见（Happens-Before 关系）。

更一般地：锁的「解锁」必须是 release 语义，「加锁成功」必须是 acquire 语义；如果加锁用的是普通读而非 acquire 读，同样可能读到临界区更新前的数据。`RELAXED` 只适合计数、统计等与其它内存访问无同步关系的独立原子变量。

</details>

2. **银行家算法反例判断**：接续本章银行家算法算例（`Available = [3,3,2]`，`Need` 不变）。假设此刻进程 `P0` 突然请求 `Request0 = (0, 2, 0)`，系统应该批准还是拒绝？请写出推导过程。

<details>
<summary>参考答案与解题思路</summary>

1. `Request0 = [0,2,0] ≤ Need[0] = [7,4,3]` ✓
2. `Request0 = [0,2,0] ≤ Available = [3,3,2]` ✓
3. 试分配后：`Available' = [3,1,2]`，`Alloc'[0] = [0,3,0]`，`Need'[0] = [7,2,3]`。
4. 试跑安全性算法：
   - 扫描全部进程：`P0` 需 `[7,2,3]`（缺 A）、`P1` 需 `[1,2,2]`（**缺 B！**）、`P2` 需 `[6,0,0]`（缺 A）、`P3` 需 `[0,1,1] ≤ [3,1,2]` ✓！
   - `P3` 先完成释放 `[2,1,1]` → `Work = [5,2,3]`。
   - 此时 `P1` 需 `[1,2,2] ≤ [5,2,3]` ✓，完成释放 `[2,0,0]` → `Work = [7,2,3]`。
   - 此时 `P0` 需 `[7,2,3] ≤ [7,2,3]` ✓，完成释放 `[0,3,0]` → `Work = [7,5,3]`。
   - 后续依次可完成 `P2` 和 `P4`。

因此**仍然安全**（安全序列 `⟨P3, P1, P0, P2, P4⟩`），可以批准！若 `P4` 请求 `(3,3,0)`，则 `Available'=[0,0,2]`，`P3` 需要 `[0,1,1]`（B 不够）、`P4` 自身还差 `[1,0,1]`（A 不够），没有任何进程能完成，必须**拒绝**。可用 `banker.py` 改 `req` 与请求进程验证这两组结论。

</details>

3. **死锁条件判断与预防开销**：为什么绝大多数通用操作系统（如 Linux、Windows）在生产环境中**并不**采用银行家算法避免死锁？

<details>
<summary>参考答案与解题思路</summary>

原因有三：(1) 银行家算法要求每个进程启动前**静态声明未来可能需要的最大资源量 `Max`**，动态应用程序（如数据库、浏览器、Web 服务）根本无法预知；(2) 进程数与锁数量动态变化且规模上万，每次加锁都做 $O(m n^2)$ 安全性检测在性能上不可接受；(3) 现实工程中更青睐代价极低的**静态锁排序规范** + 调试期的 `lockdep` 环检测，以及对极端情况（如数据库事务死锁）的「允许发生 + 检测回滚（鸵鸟/检测策略）」。

补充：银行家算法是「死锁避免」，它保证系统始终停留在安全状态，但可能过度保守、降低资源利用率；而锁排序是「死锁预防」，直接破坏循环等待条件，成本低、可静态检查，因此成为工程主流。

</details>

4. **中断上下文能否用 Mutex？** 假设键盘中断 `IRQ1` 的上半部需要把扫描码写入全局环形缓冲区，能否用 `pthread_mutex_lock` 类似的休眠锁保护该缓冲区？如果不能，应该怎么同步？

<details>
<summary>参考答案与解题思路</summary>

绝对不能。中断上半部借用了当时恰好被打断的某个倒霉进程的内核栈，且没有独立的 `task_struct` 调度身份；一旦它在拿锁失败时尝试休眠，就会把无辜进程挂起甚至直接引发内核恐慌（`scheduling while atomic`）。正确做法是：在内核进程上下文访问该缓冲区时使用 **`spin_lock_irqsave()`**（先关本核中断再加自旋锁，防止被同一核心的 `IRQ1` 打断重入导致单核自死锁），而中断处理程序仅做极短的无阻塞自旋入队（或单生产者单消费者无锁环形缓冲）。

如果生产者（中断）与消费者（进程）都想用「休眠/唤醒」模型，应把耗时处理下放到 workqueue/线程，在中断里只做 `spin_lock_irqsave` 保护的最小入队和唤醒；用户态程序则不存在这种限制，但信号处理函数里同样只能调用 async-signal-safe 函数（不能在信号处理里 `malloc`/`printf`/拿普通 mutex）。

</details>
