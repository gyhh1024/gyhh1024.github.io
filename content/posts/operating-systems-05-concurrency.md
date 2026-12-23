---
category: 计算机核心课程
date: 2026-09-26
draft: false
series: operating-systems
series_order: 5
series_title: 操作系统
tags: [操作系统, 内核]
title: 操作系统 05 · 并发与同步
---

## 本篇你要学会

- 亲眼看到并从指令层面解释"两个线程对计数器 ++"为什么结果会错。
- 分清互斥锁、自旋锁、信号量、条件变量各自解决什么问题。
- 独立写出生产者-消费者程序。
- 背出死锁的四个必要条件，并知道每个条件对应的破坏策略。
- 说清活锁、优先级反转的现象与对策，理解原子操作和无锁结构解决什么。

上一章说过，同一进程的线程共享地址空间。共享是效率之源，也是混乱之源——多个执行流同时读写同一份数据，会发生什么？

## 竞态条件：++ 不是一步

先看现象。两个线程各对计数器加 10 万次，结果本该是 20 万：

```c
// race.c：两个线程各对计数器加 100000 次
#include <stdio.h>
#include <pthread.h>
#define N 100000
int counter = 0;
void *work(void *arg) {
    for (int i = 0; i < N; i++) counter++;   // 不是原子操作！
    return NULL;
}
int main(void) {
    pthread_t t1, t2;
    pthread_create(&t1, NULL, work, NULL);
    pthread_create(&t2, NULL, work, NULL);
    pthread_join(t1, NULL);
    pthread_join(t2, NULL);
    printf("counter = %d (期望 %d)\n", counter, 2 * N);
    return 0;
}
```

```bash
gcc race.c -o race -pthread && ./race
# 常见输出类似：counter = 128734 (期望 200000)，且每次不同
```

结果不但错，还每次不一样——结果取决于线程交错顺序，这叫竞态条件（Race Condition）。根源要看反汇编：

```asm
; counter++ 的典型编译结果（未优化时）
mov eax, [counter]    ; 1. 读内存到寄存器
add eax, 1            ; 2. 寄存器自增
mov [counter], eax    ; 3. 写回内存
```

一条 ++ 在 CPU 眼里是读、改、写三条指令。灾难剧本：线程 A 读到 5，被切走；线程 B 读到 5，加成 6 写回；线程 A 恢复执行，把自己手里过期的 5 加成 6 写回——两次加法只生效一次，这叫更新丢失（Lost Update）。切换点出现在哪一秒由调度器说了算，所以错误时有时无，最难复现的 bug 都长这样。更糟的是加 -O2 后编译器会把无同步的读改写提出循环，错得更离谱。

## 四把武器：从锁到条件

### 互斥锁与自旋锁

互斥锁（Mutex）保证临界区一次只有一个线程进入：抢不到锁的线程睡眠，由内核唤醒，适合临界区较长、等待时间不可预测的场景。自旋锁（Spinlock）反过来：抢不到就原地循环重试，不睡眠，适合多核加临界区极短的场景——等待成本比两次上下文切换还低；单核或临界区长时，空转就是白烧 CPU。

```c
// 三种最常用的修复方式（节选）
pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
pthread_mutex_lock(&m);      // 方式一：互斥锁，抢不到就睡
counter++;
pthread_mutex_unlock(&m);

atomic_int ac = 0;           // 方式二：C11 原子类型（#include <stdatomic.h>）
ac++;                        // 底层是 lock xadd 这类原子指令

sem_t s;                     // 方式三：二值信号量当互斥锁用
sem_init(&s, 0, 1);
sem_wait(&s);                // P 操作：减 1，减到负就睡
counter++;
sem_post(&s);                // V 操作：加 1，顺带唤醒等待者
```

信号量（Semaphore）不只是互斥：初始值设为 N 就是"N 份资源"的计数器，控制同时进入的线程数。条件变量（Condition Variable）则解决另一个问题——线程要等"某个条件成立"再继续，比如"缓冲区非空"。它必须配互斥锁使用，防止检查条件与进入等待之间被插入别的线程。

### 生产者-消费者完整代码

经典模型：生产者往环形缓冲区放数据，消费者取数据。队列满时生产者等"不满"，空时消费者等"不空"：

```c
// prodcons.c：pthread 版生产者-消费者（互斥锁 + 两个条件变量）
#include <stdio.h>
#include <pthread.h>
#include <unistd.h>
#define CAP 4
int buf[CAP], head = 0, tail = 0, count = 0;
pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
pthread_cond_t not_full  = PTHREAD_COND_INITIALIZER;
pthread_cond_t not_empty = PTHREAD_COND_INITIALIZER;

void *producer(void *arg) {
    for (int i = 1; ; i++) {
        pthread_mutex_lock(&m);
        while (count == CAP)                    // 必须用 while：防虚假唤醒
            pthread_cond_wait(&not_full, &m);   // 睡前解锁，醒来重新持锁
        buf[tail] = i; tail = (tail + 1) % CAP; count++;
        printf("生产 %d（队列 %d 个）\n", i, count);
        pthread_cond_signal(&not_empty);
        pthread_mutex_unlock(&m);
        sleep(1);                               // 故意生产得慢
    }
    return NULL;
}
void *consumer(void *arg) {
    for (;;) {
        pthread_mutex_lock(&m);
        while (count == 0)
            pthread_cond_wait(&not_empty, &m);
        int v = buf[head]; head = (head + 1) % CAP; count--;
        printf("消费 %d（队列 %d 个）\n", v, count);
        pthread_cond_signal(&not_full);
        pthread_mutex_unlock(&m);
    }
    return NULL;
}
int main(void) {
    pthread_t p, c;
    pthread_create(&p, NULL, producer, NULL);
    pthread_create(&c, NULL, consumer, NULL);
    pthread_join(p, NULL);
    pthread_join(c, NULL);
    return 0;
}
```

用 `gcc prodcons.c -o prodcons -pthread` 编译后运行，能看到两个线程通过缓冲区默契配合。三个细节：判断条件用 while 不用 if，因为线程可能被虚假唤醒（Spurious Wakeup）或被别人抢先，醒来必须重查；两个条件变量分开，不然会唤醒错人；pthread_cond_wait 睡前自动解锁、醒来重新加锁，这是它必须带锁参数的原因。

## 死锁、活锁与优先级反转

### 死锁四个必要条件

死锁（Deadlock）：一组线程互相持有对方要的资源，全部永远等待。成立必须同时满足四个条件，破坏任意一个即可拆局：

| 必要条件 | 含义 | 破坏策略 |
|---|---|---|
| 互斥 | 资源一次只能一人用 | 用无锁或只读数据替代 |
| 占有并等待 | 抱着已有资源再去要新的 | 一次性申请全部资源 |
| 不可剥夺 | 别人不能抢走已持有的 | 拿不到就全释放重来（trylock 回滚）|
| 循环等待 | 等待链绕成一个环 | 全项目统一加锁顺序（最常用）|

数据库里的银行家算法是另一条路线——避免：每次分配前模拟，确认系统仍存在安全序列才放行，代价是保守。

### 活锁与优先级反转

活锁（Livelock）：谁都没阻塞，都在"礼貌地"让路重试，结果谁也走不成——走廊里两人互相闪避就是活景象。对策是加入随机退避，让重试时机错开。

优先级反转（Priority Inversion）：高优先级线程在等低优先级线程持有的锁，而中等优先级线程不碰锁、抢走了 CPU，低优先级线程反而跑不动，锁迟迟不释放。1997 年火星探路者号在火星上就栽过这个跟头。对策：优先级继承（Priority Inheritance）——持锁者临时继承等待者的最高优先级，尽快出临界区；或用优先级天花板协议。

## 原子操作与无锁结构

所有锁的地基都是 CPU 提供的原子指令：x86 给指令加 lock 前缀（如 lock xadd 完成原子的读改写），更通用的是比较并交换（Compare-And-Swap, CAS）——"内存值还是旧值吗？是就换成新值并返回成功"。C11 的 atomic_int 这类原子类型直接映射到这些指令。

无锁结构（Lock-free）更进一步：完全不用锁，线程把"等"换成 CAS 失败就重试，保证系统整体总有进展，典型如无锁队列、Linux 内核的 RCU（Read-Copy-Update）。CAS 有著名的 ABA 问题（值从 A 变 B 又变回 A，CAS 察觉不了），工程上靠附加版本号解决——知道有这回事即可，深入留给进阶读物。

## 常见的坑

- 觉得"程序小不会撞车"就不加锁：循环千万次时交错不是概率问题而是必然事件；无同步的共享变量在 -O2 下还可能被优化进寄存器，错误更隐蔽。
- 用 volatile 代替锁：volatile 只禁止编译器缓存这个变量，不保证多步操作原子、不提供内存屏障，治不了竞态，这是最经典的误解。
- 条件变量用 if 检查条件：被虚假唤醒或被抢先之后，条件可能已经不成立，直接往下走就操作了非法状态；必须 while 循环重查。
- 生产和消费者共用同一个条件变量：一边等"不空"一边等"不满"却用同一个变量，唤醒的常常是错的人，要么各用各的变量，要么 broadcast 后靠 while 过滤。
- 两把锁 A、B，一个线程先 A 后 B，另一个先 B 后 A：偶发卡死且概率极低、难复现；全项目规定统一加锁顺序即可根治。
- 在信号处理函数里调用 pthread_mutex_lock：信号处理函数要求可重入，绝大多数带锁操作都不是，会直接死锁或未定义行为。

## 小结

- 竞态条件源于"读-改-写"三步被打断，++ 三条指令就是铁证，症状是结果既错又不稳定。
- 互斥锁睡觉等，自旋锁原地转；信号量管资源计数，条件变量管"条件成立"的通知。
- 生产者-消费者的要害：while 重查条件、条件变量分开、wait 自带解锁加锁。
- 死锁四条件破坏其一即可，统一加锁顺序是最实用的预防；活锁靠随机退避，优先级反转靠优先级继承。
- 原子指令是所有同步的地基，无锁结构用 CAS 把"等待"变成"重试"。

## 动手练习

1. 跑 race.c 十次记录输出，再加 -O2 编译重跑，观察结果变化并解释。提示：对比两次输出与期望值的差距，想想编译器可能对循环做了什么。
2. 用 atomic_int 修复 race.c，再写一个互斥锁版本，各跑五次对比耗时。提示：原子版通常快一个数量级，注意编译要链接 -pthread 与 C11。
3. 给 prodcons.c 再加一个消费者，观察输出如何交错并思考为什么不会取错数据。提示：互斥锁保护的其实是"head/tail/count 三者一致"这个不变量。

最后一章预告：CPU 和内存都理顺了，还差最后一环——数据怎么落盘、怎么高效进出：文件系统与 I/O 见。
