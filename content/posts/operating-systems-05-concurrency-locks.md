---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 5
series_title: 操作系统
tags: [操作系统, 并发同步, 死锁]
title: 操作系统 05 · 并发同步、原子指令、锁与死锁
summary: 从竞态条件与原子指令 xchg/CAS/Ticket Lock 出发，讲透自旋锁缓存代价、Mutex/futex、条件变量与哲学家就餐、银行家算法手算及优先级反转。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 用指令交错序列解释竞态条件（Race Condition），准确陈述临界区保护的三大基本要求（互斥、空闲让进、有限等待）。
- 写出并对比基于 `xchg` / `CAS` 的自旋锁与公平 Ticket Lock，说清它们在多核 MESI 缓存一致性总线下的伪共享与缓存风暴代价。
- 区分 Spinlock（忙等）与 Mutex（休眠唤醒）的适用边界，理解 Linux `futex` “无竞争全用户态、有竞争才陷内核”的混合设计。
- 熟练使用互斥锁 + 条件变量正确实现生产者-消费者模型，说清为何检查条件必须用 `while` 而非 `if`。
- 掌握死锁的四个必要条件、预防/避免策略，能够完整手算**银行家算法**的安全性序列并分析优先级反转与优先级继承。

**前置知识**：已理解 [第 2 章](operating-systems-02-process-threads.md) 的线程共享地址空间与 [第 4 章](operating-systems-04-cpu-scheduling.md) 的抢占式调度机制；熟悉 C 语言与基础多线程概念。

## 竞态条件与临界区三大要求

两个线程同时执行一句看似“原子”的 C 语句 `counter++`，在 x86 汇编里其实被拆成了三条独立指令：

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

## 硬件原子指令、自旋锁与缓存一致性代价

为什么单靠普通 C 变量写 `while (flag == 1); flag = 1;` 无法实现锁？因为“检查 `flag`”和“置位 `flag`”之间仍可被中断或另一核心插队！因此必须依赖 CPU 硬件提供的**读-改-写原子指令**（Read-Modify-Write）：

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

- 在 `xchg` 自旋里，每个等待核都不断发起写操作（即使锁一直是 1！），依据 **MESI 协议**，每次原子写都要向总线/片上网络广播 **Invalidate（无效化）** 消息抢占该缓存行的独占权（Exclusive/Modified）。$N$ 个核空转会产生 $O(N^2)$ 级别的互连流量！
- 工程优化 **TTAS（Test-and-Test-and-Set）**：先用普通**只读**循环 `while (lk->locked == 1)` 在本地 L1 Cache（Shared 状态）安静自旋，仅在观测到 `0` 时才尝试一次原子写；Linux 内核进一步采用 **qspinlock**（基于 MCS 链表节点），让每个等待核只在自己独占的缓存行上自旋，将互连流量降到 $O(1)$。

### 底层硬件真相：`lock` 前缀、Store Buffer 与内存屏障

在多核 x86 处理器上，执行 `lock cmpxchg` 时真的会锁住整条主板物理内存总线吗？早在奔腾 Pro 以后，CPU 就演化出了更精细的**缓存行锁（Cache Locking）**：只要被访问的地址对齐在单个 64 字节缓存行内，硬件只需将该缓存行锁在本地 L1 Cache 并借助 MESI 协议阻止其他核心插队，代价远低于老式总线锁；唯有跨越两个缓存行边界的非对齐原子操作，才被迫退化回慢上数十倍的物理总线锁（Split Lock）。

此外，现代超标量 CPU 为了隐藏写内存延迟，在核心与 L1 Cache 之间安插了 **Store Buffer（写缓冲区）** 和 **Invalidate Queue（失效队列）**。这会导致极反直觉的**乱序可见性问题**：即便没有编译器重排，两个线程在无屏障下各自执行“先写标志位/数据再读对方标志位”，在硬件层面依然可能出现“双方都读到旧值 `0`”的幽灵现象（著名的 Dekker/Peterson 算法在现代乱序多核上直接失效，除非插入 `mfence` 或 `Acquire`/`Release` 语义！）。因此 C11/C++20 与 Linux 内核的同步原语必须同时约束两件事：**防止编译器乱序优化 + 插入匹配架构的内存屏障指令**（在强内存序 x86 上 `Acquire`/`Release` 多数只需编译屏障，而在弱内存序 ARM64 上则生成 `ldar`/`stlr` 硬件指令）。

## Mutex、`futex`、信号量与条件变量

自旋锁只适合保护**极短（纳秒~微秒级）且绝不休眠**的临界区（比如内核修改运行队列、中断上下文）。如果持锁期间要去读磁盘或等网络包（毫秒级），忙等会白白烧光整个 CPU 核心，此时必须使用**互斥锁（Mutex）**——抢不到锁时主动进入 `BLOCKED` 状态让出 CPU。

### Linux `futex`：鱼与熊掌兼得

如果每次 `pthread_mutex_lock` 都要陷入内核态，哪怕完全没竞争也会平白付出上百周期的 `syscall` 开销。Linux 的 **`futex`（Fast Userspace Mutex）** 采用优雅的双路径设计：

- **快速路径（无竞争，占 99% 场景）**：完全在用户态执行一条原子 `CAS(0 → 1)`，成功就直接进入临界区，**零系统调用**！
- **慢速路径（发生竞争）**：若发现锁已被占，用户态把状态改为 `2`（表示有等待者）并调用 `syscall(SYS_futex, FUTEX_WAIT)` 陷进内核睡眠；解锁者先 `CAS(1 → 0)`，只有观测到原先是 `2` 才调用 `FUTEX_WAKE` 唤醒等待队列。

这里藏着一个极其容易写错的**丢唤醒（Lost Wakeup）竞态**：假设线程 A 发现锁值为 `1` 准备去调用 `FUTEX_WAIT` 睡眠，就在它刚刚陷进内核但还没把自己挂入等待队列的瞬间，线程 B 解锁把锁改成了 `0` 并调用 `FUTEX_WAKE`（此时队列空，唤醒打空！），紧接着 A 睡死再也无人唤醒！`futex` 的精妙之处在于内核态挂队前会**原子地再次核验用户态内存值 `*uaddr == expected_val`**（比如仍为 `2`）；若值已变成 `0`，`FUTEX_WAIT` 直接返回 `-EAGAIN` 让线程 A 重试抢锁，彻底消灭丢唤醒窗口。

### 读多写少场景：读写锁（RWLock）与 RCU

对于配置表、路由表或 Linux 的 `dentry` 缓存这类“**99.9% 时间在读、极少写入**”的共享数据，普通互斥锁会让并发读者彼此串行阻塞。常见的进阶同步工具是：
- **读写锁（RWLock）**：允许任意多个读者同时进入临界区，但写者独占互斥。工程上需注意**写者饥饿**：如果源源不断的读者接力重叠进入，读计数永不归零，写者可能被无限饿死（需采用写优先策略）。
- **RCU（Read-Copy-Update）**：Linux 内核广泛使用的高性能无锁读机制。读者进入读临界区几乎零开销（仅禁用抢占，无原子写、无缓存行弹跳！）；写者不原地修改旧对象，而是**先克隆出一份新副本修改，再原子替换全局指针**；最后等待所有“在指针替换前进入读临界区的老读者”全部离开（称为一个**宽限期 Grace Period**）后，再安全释放旧副本内存！

### 信号量与条件变量（为何必须用 `while`？）

- **信号量（Semaphore）**：内部包含一个整数计数器 $S$ 与等待队列，`P()` / `wait()` 执行 $S \leftarrow S - 1$（若 $<0$ 则睡眠），`V()` / `post()` 执行 $S \leftarrow S + 1$（若有等待者则唤醒）。它既可用于 $S=1$ 的互斥，也可用于资源池限流（$S=K$）。
- **条件变量（Condition Variable）**：配合互斥锁实现“等待某个业务谓词成立”。其黄金铁律是**等待端必须用 `while` 循环检查条件，绝不能用 `if`！** 原因有二：
  1. **Mesa 语义下的“被插队”**：`cond_signal()` 仅把等待线程放到就绪队列，在它真正重新拿到锁之前，另一个线程可能已经先抢到锁并把缓冲区再次取空！
  2. **虚假唤醒（Spurious Wakeup）**：POSIX 与 Linux `futex` 实现允许线程在没有任何人调用 `signal` 时偶尔从等待中醒来。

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
4. **循环等待（Circular Wait）**：存在环状等待链 $T_1 \to T_2 \to \dots \to T_k \to T_1$。

图 5-1 以经典的**哲学家就餐**为例，展示了打破“循环等待”的工程金律——**锁排序（Lock Ordering）**。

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

### 银行家算法（死锁避免）完整手算推导

与工程里最常用的“锁排序预防”不同，Dijkstra 提出的**银行家算法**要求进程提前声明最大需求矩阵 `Max`，每次分配前试探性地假设放贷，检查系统是否仍处于**安全状态**（存在至少一条让所有进程依次完成并释放资源的**安全序列**）。

设系统有 3 类资源 `(A, B, C)`，当前可用资源 `Available = [3, 3, 2]`，5 个进程的分配矩阵 `Allocation` 与最大需求 `Max` 如下。由核心公式 $\text{Need}[i] = \text{Max}[i] - \text{Allocation}[i]$ 计算出尚需矩阵 `Need`：

| 进程 | `Allocation` (A,B,C) | `Max` (A,B,C) | **`Need = Max - Alloc`** |
| --- | --- | --- | --- |
| `P0` | `(0, 1, 0)` | `(7, 5, 3)` | `(7, 4, 3)` |
| `P1` | `(2, 0, 0)` | `(3, 2, 2)` | `(1, 2, 2)` |
| `P2` | `(3, 0, 2)` | `(9, 0, 2)` | `(6, 0, 0)` |
| `P3` | `(2, 1, 1)` | `(2, 2, 2)` | `(0, 1, 1)` |
| `P4` | `(0, 0, 2)` | `(4, 3, 3)` | `(4, 3, 1)` |

**安全性算法逐步演练**（初始 `Work = Available = [3, 3, 2]`）：
1. 扫描发现 `P1` 的 `Need = [1,2,2] ≤ [3,3,2]`，运行完毕释放资源 → `Work = [3,3,2] + [2,0,0] = [5,3,2]`。
2. 接着 `P3` 的 `Need = [0,1,1] ≤ [5,3,2]`，完成释放 → `Work = [5,3,2] + [2,1,1] = [7,4,3]`。
3. 此时 `P0` 的 `Need = [7,4,3] ≤ [7,4,3]`，完成释放 → `Work = [7,4,3] + [0,1,0] = [7,5,3]`。
4. `P2` 的 `Need = [6,0,0] ≤ [7,5,3]`，完成释放 → `Work = [7,5,3] + [3,0,2] = [10,5,5]`。
5. `P4` 的 `Need = [4,3,1] ≤ [10,5,5]`，完成释放 → `Work = [10,5,5] + [0,0,2] = [10,5,7]`。

找到安全序列 **`⟨P1, P3, P0, P2, P4⟩`**，故当前状态**安全**。

再检验动态请求：若 `P1` 请求资源 `Request = (1, 0, 2)`：
1. 检查 `Request ≤ Need[1]`：`[1,0,2] ≤ [1,2,2]` ✓
2. 检查 `Request ≤ Available`：`[1,0,2] ≤ [3,3,2]` ✓
3. 试分配：`Available' = [2,3,0]`，`Alloc'[1] = [3,0,2]`，`Need'[1] = [0,2,0]`。
4. 重跑安全性算法：仍能找到安全序列 **`⟨P1, P3, P0, P2, P4⟩`**（`P1` 结束后 `Work = [2,3,0]+[3,0,2]=[5,3,2]`，与上完全一致），因此**批准分配**！

### 优先级反转与优先级继承（火星探路者号教训）

1997 年著名的“火星探路者号”频繁重启事故就是由**优先级反转（Priority Inversion）**酿成的：低优先级任务 `L` 持有了总线互斥锁；高优先级任务 `H` 启动等待该锁而被阻塞；此时一个**毫不相干的中优先级任务 `M`** 就绪并抢占了 `L`！结果 `L` 拿不到 CPU 释放不了锁，`H` 反而被 `M` 间接饿死并触发看门狗复位。

标准解法是 **优先级继承（Priority Inheritance，Linux `PI-futex` / RT-Mutex）**：当 `H` 阻塞在 `L` 持有的锁上时，内核**临时把 `L` 的优先级抬升到 `H` 的高度**，阻止 `M` 插队；一旦 `L` 解锁释放临界区，其优先级立刻恢复原状。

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

（注：`unsafe_cnt` 每次运行都会是一个小于 `800000` 的随机值，而 `safe_cnt` 与 `cons_sum` 恒为确定精确值。）

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 偶发崩溃、丢计数，加日志打印后反而不再复现（Heisenbug） | 共享变量存在数据竞争，日志的 I/O 延时恰好改变线程交错时序 | 使用 `-fsanitize=thread`（ThreadSanitizer）静态/动态捕捉未同步读写 |
| 持有自旋锁时调用 `sleep()` 或 `kmalloc(GFP_KERNEL)` 导致死锁 | 中断/抢占被关闭，线程睡去后别人一直忙等该锁，CPU 全部锁死 | 自旋锁内禁睡、禁耗时 I/O；长临界区换用可睡眠的 Mutex |
| 两个变量分属不同线程高频更新，性能却随核数增加急剧下降 | **伪共享（False Sharing）**：两个变量挤在同一条 64 B 缓存行内反复 Invalid | 使用 `__attribute__((aligned(64)))` 或 `alignas(64)` 独占缓存行 |
| 条件变量偶发空读数组越界 | 使用了 `if (qcount == 0)` 而非 `while (qcount == 0)` | 始终用 `while` 重验谓词，防止虚假唤醒与 Mesa 语义插队 |
| 线程 A 锁 `m1→m2`，线程 B 锁 `m2→m1` 偶发系统永久卡死 | 违反全局锁顺序，形成死锁循环等待 | 对所有多锁路径强制按锁地址或固定编号升序加锁，或用 `lockdep` 检测 |

## 本章小结

本章从 `counter++` 三条非原子指令揭示竞态本质，构建了自底向上的并发同步栈：底层靠硬件 `xchg`/`CAS` 与缓存友好型锁（TTAS、Ticket、MCS/qspinlock）实现短临界区互斥；中层用混合态 `futex` 与 `while` 守卫的条件变量支撑长阻塞同步；顶层则以锁排序破除死锁循环、用银行家算法理解安全序列、以优先级继承消除高优先级任务被间接饿死的风险。

掌握了多核与多进程的安全同步后，我们转向操作系统的另一根支柱——**内存虚拟化**。**第 6 章** 将深入**物理内存分配器（Buddy/Slab）、x86-32/64 多级页表硬件翻译、TLB 与 PCID 优化**。

## 动手练习与思考题

1. **Ticket Lock 的内存序问题**：如果在 `ticket_unlock()` 中用普通非原子的写配合 `__ATOMIC_RELAXED` 而非 `__ATOMIC_RELEASE`，在弱内存序架构（如 ARM64）上可能发生什么故障？

<details>
<summary>参考答案与解题思路</summary>

ARM64 与 RISC-V 允许 CPU 对无依赖的普通内存写操作做乱序重排。如果解锁端 `serving++` 使用 `RELAXED`，处理器可能先把 `serving++` 暴露给下一个线程，而**临界区内部对共享数据 `safe_cnt` 的修改还滞留在写缓冲区里**。新线程拿到锁读到旧的 `safe_cnt`，直接击穿互斥保护。配对的 `RELEASE`（解锁）+ `ACQUIRE`（加锁）语义保证了释放前的全部写入严格对获取后的全部读取可见（Happens-Before 关系）。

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

因此**仍然安全**（安全序列 `⟨P3, P1, P0, P2, P4⟩`），可以批准！若 `P4` 请求 `(3,3,0)`，则 `Available'=[0,0,2]` 连最小需求的 `P3([0,1,1])` 都满足不了，必须**拒绝**。

</details>

3. **死锁条件判断与预防开销**：为什么绝大多数通用操作系统（如 Linux、Windows）在生产环境中**并不**采用银行家算法避免死锁？

<details>
<summary>参考答案与解题思路</summary>

原因有三：(1) 银行家算法要求每个进程启动前**静态声明未来可能需要的最大资源量 `Max`**，动态应用程序（如数据库、浏览器、Web 服务）根本无法预知；(2) 进程数与锁数量动态变化且规模上万，每次加锁都做 $O(m n^2)$ 安全性检测在性能上不可接受；(3) 现实工程中更青睐代价极低的**静态锁排序规范** + 调试期的 `lockdep` 环检测，以及对极端情况（如数据库事务死锁）的“允许发生 + 检测回滚（鸵鸟/检测策略）”。

</details>

4. **中断上下文能否用 Mutex？** 假设键盘中断 `IRQ1` 的上半部需要把扫描码写入全局环形缓冲区，能否用 `pthread_mutex_lock` 类似的休眠锁保护该缓冲区？如果不能，应该怎么同步？

<details>
<summary>参考答案与解题思路</summary>

绝对不能。中断上半部借用了当时恰好被打断的某个倒霉进程的内核栈，且没有独立的 `task_struct` 调度身份；一旦它在拿锁失败时尝试休眠，就会把无辜进程挂起甚至直接引发内核恐慌（`scheduling while atomic`）。正确做法是：在内核进程上下文访问该缓冲区时使用 **`spin_lock_irqsave()`**（先关本核中断再加自旋锁，防止被同一核心的 `IRQ1` 打断重入导致单核自死锁），而中断处理程序仅做极短的无阻塞自旋入队（或单生产者单消费者无锁环形缓冲）。

</details>
