---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 7
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 07 · 并发编程与原子内存模型
summary: 系统掌握 std::thread 生命周期、锁与条件变量，深入 atomic 内存序与 happens-before，手写无锁栈并用 TSan 捕捉数据竞争。
---

## 本章目标与前置知识

第 2 章的 RAII 解决了“资源何时释放”，但默认只有一个线程在跑。多线程把问题变成三层：**线程与锁**决定谁在何时执行，**条件变量**决定线程等什么、何时被唤醒，**原子与内存模型**决定一个线程的写入何时对另一个线程可见。前两层写错通常表现为死锁或崩溃，第三层写错却可能在 x86 上“测了没问题”，一换 ARM 或一开优化就出错。

读完本章你应当能够：

- 管理 `std::thread` 的生命周期，说明 `join`/`detach` 的行为与析构陷阱，并用 C++20 `jthread` 与 `stop_token` 做协作取消。
- 用 `mutex`、`lock_guard`、`unique_lock`、`scoped_lock` 保护共享状态，按加锁顺序与 `std::lock` 消除死锁。
- 用 `condition_variable` 实现生产者-消费者与线程池，处理虚假唤醒、丢失唤醒与关停排空。
- 用 `atomic` 与 `memory_order` 建立 happens-before 关系，解释 `relaxed`、`acquire`、`release`、`seq_cst` 与 store buffering。
- 手写 Treiber 无锁栈，说清 ABA 的成因、危害与带标签指针/hazard pointer 等解法。
- 用 ThreadSanitizer 定位数据竞争、读懂报告，并区分 data race 与 race condition。

**前置知识**：第 2 章 RAII 与异常安全、第 5 章模板、第 6 章容器；熟悉 lambda、`std::function` 与 C++17 线程库。`jthread` 与 `stop_token` 需要 C++20（GCC 10+、Clang 12+、MSVC 19.28+）；TSan 需要 GCC/Clang（MSVC 不提供），在 Linux/macOS 上最方便，Windows 可用 WSL 或 Clang。示例在 4 核以上机器上更容易观察到并发效果。

## std::thread 的生命周期：join、detach 与 jthread

`std::thread` 对象只是操作系统线程的句柄：构造时新线程开始执行，对象不可拷贝、只能移动。只要线程尚未 `join` 或 `detach`，它就是 **joinable** 的；而 joinable 的 `thread` 析构时，标准调用 `std::terminate()`——很多“程序莫名 abort”的根源就在这里。`join()` 阻塞到线程结束并回收资源；`detach()` 让线程脱离句柄在后台继续，之后既无法等待它，也无法知道它何时结束。两者都只能对 joinable 线程调用一次，再次调用会抛 `std::system_error`。

传参时，`std::thread` 默认把实参**拷贝或移动**到线程内部存储，要传引用必须用 `std::ref`。最常见的悬垂是 lambda 按引用捕获局部变量再 `detach`：函数返回后栈帧销毁，线程还在读写那些已经失效的对象。若 `join` 之前抛了异常，`thread` 的析构同样会 `terminate`；正确做法是用 RAII 包装（析构时 join），或者直接用 C++20 的 `std::jthread`。

`jthread` 在析构时自动执行“请求停止 + join”：它把 `stop_token` 传给可调用对象，线程通过轮询 `st.stop_requested()` 或等待 `condition_variable_any` 来响应取消。取消是**协作式**的——`jthread` 不会强行杀死线程，卡在不响应停止信号的循环里的线程仍会拖住析构。`std::thread::hardware_concurrency()` 给出 CPU 核数提示（可能为 0，需要兜底），CPU 密集型任务开到核数附近即可；线程创建要付出栈、调度和 TLS 的成本，大量短任务应交给线程池。

```cpp
#include <array>
#include <chrono>
#include <iostream>
#include <stop_token>
#include <thread>
#include <vector>

int main() {
    constexpr int N = 3;
    std::array<char, N> stopped{};       // 每个线程写独立元素；不要用 vector<bool>
    std::vector<std::jthread> workers;
    for (int id = 0; id < N; ++id) {
        workers.emplace_back([id, &stopped](std::stop_token st) {
            while (!st.stop_requested())
                std::this_thread::sleep_for(std::chrono::milliseconds(10));
            stopped[id] = 1;
        });
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(35));
    for (auto& w : workers) w.request_stop();
    for (auto& w : workers) w.join();    // 也可省略：jthread 析构时自动 request_stop + join
    for (int id = 0; id < N; ++id)
        std::cout << "worker " << id << " stopped=" << int(stopped[id]) << '\n';
}
```

预期输出（若省略显式 `join` 与 `request_stop`，结果相同）：

```text
worker 0 stopped=1
worker 1 stopped=1
worker 2 stopped=1
```

字符串输出顺序由主线程在 join 后统一打印，因此是确定的；若让子线程直接 `std::cout`，行序就会随调度变化。`stopped` 用 `std::array<char, N>` 而不是 `vector<bool>`，也是因为后者的位压缩会让不同线程写同一机器字里的不同位，既不安全也不符合“不同元素是不同内存位置”的常规假设。

## 互斥锁与死锁：从 lock_guard 到 scoped_lock

先厘清两个概念。**数据竞争（data race）**是语言层面的未定义行为：两个线程并发访问同一内存位置，至少一个是写，且两者之间没有 happens-before 关系。**竞态条件（race condition）**是逻辑层面的问题：结果依赖线程交错，即使每次访问都被锁保护，仍可能因为“检查—修改”不是原子操作而算错。互斥锁消除数据竞争，但不会自动消除竞态条件——加锁的粒度必须覆盖整个不变量。

`std::mutex` 提供 `lock`/`unlock`/`try_lock`；手动配对容易在异常路径漏掉 `unlock`，所以用 RAII：`std::lock_guard` 构造即加锁、析构即解锁，不可移动，适合简单临界区；`std::unique_lock` 更灵活，可延迟加锁、提前解锁、转移所有权，也是 `condition_variable::wait` 的必需类型；`std::scoped_lock`（C++17）可一次锁住多个 mutex，内部使用避免死锁的算法。读多写少时可用 `std::shared_mutex` 配 `std::shared_lock`；`std::recursive_mutex` 允许同一线程重复加锁，但往往意味着设计里出现了意外的重入，应优先重构。

死锁的经典场景是加锁顺序不一致：线程 1 先锁 A 再锁 B，线程 2 先锁 B 再锁 A。若两者各自拿到第一把锁后再申请第二把，就形成循环等待。死锁的四个必要条件——互斥、持有并等待、不可抢占、循环等待——只要破坏其一即可：最实用的是**全局加锁顺序**（按地址、按 id 或按固定层级，总是先锁小号再锁大号），或直接用 `std::scoped_lock`/`std::lock` 让标准库做“尝试加锁 + 回退”的死锁规避。另一个常见来源是持锁调用外部代码：回调、日志、`operator new`、甚至 `std::cout` 都可能再次加锁或阻塞，临界区里应只做必要的数据操作，不在锁内做 I/O 与回调。

```cpp
#include <iostream>
#include <mutex>
#include <thread>
#include <vector>

struct Bank {
    std::mutex m;
    long total = 0;

    void transfer(Bank& to, long amount) {
        std::scoped_lock lock(m, to.m);   // 同时锁两个账户，内部避免死锁
        total -= amount;
        to.total += amount;
    }
};

int main() {
    Bank a, b;
    a.total = 1000;
    b.total = 1000;
    std::vector<std::thread> ts;
    for (int i = 0; i < 4; ++i) {
        ts.emplace_back([&a, &b] {
            for (int k = 0; k < 10000; ++k) {
                a.transfer(b, 1);
                b.transfer(a, 1);
            }
        });
    }
    for (auto& t : ts) t.join();
    std::cout << "sum=" << (a.total + b.total) << '\n';
}
```

预期输出：

```text
sum=2000
```

四个线程各做 2 万次双向转账，总额始终为 2000；若把 `scoped_lock` 换成“先锁 `m`，再手动锁 `to.m`”，当两个线程同时执行 `a.transfer(b)` 与 `b.transfer(a)` 时就会撞上相反顺序，程序有概率卡死。注意 `scoped_lock` 是“全有或全无”地锁住两个 mutex，锁的粒度比单账户操作大，但换来的是不会死锁；若不同账户的并发度更重要，可以给每个账户单独加锁并把转账拆成“先锁小号账户、再锁大号账户”，本质仍是固定顺序。

## condition_variable 与线程池骨架

条件变量解决“线程要等某个条件成立才继续”的问题。它必须配合 `std::unique_lock` 使用：`wait(lock, pred)` 会原子地释放锁并阻塞，被唤醒后重新加锁，再检查 `pred`；谓词为假就继续等。**必须用谓词或 `while` 循环**，因为存在**虚假唤醒**（操作系统或运行时可能无故唤醒等待者）；只写 `if (!ready) cv.wait(lock);` 的单次检查会被虚假唤醒击穿。另一个坑是**丢失唤醒**：若修改条件时没持有同一把 mutex，或在线程进入 `wait` 之前就 `notify_one()`，等待者可能永久睡眠。标准模式是：在 mutex 保护下修改条件，释放锁后再 `notify_one()`/`notify_all()`。

线程池把“任务提交”和“线程执行”解耦。它维护一个任务队列、一个 mutex、一个条件变量、若干 worker 和一个停止标志；`submit` 把可调用对象包进 `std::packaged_task`，用 `get_future()` 取出结果，再把任务入队并 `notify_one`；worker 循环等待“停止或队列非空”，取出任务、解锁、执行。析构时先置停止标志、`notify_all`，再 join 所有 worker；worker 在停止且队列为空时才退出，从而把已提交的任务排空。`std::future`、`std::packaged_task` 与 `std::promise` 是这条链上的三件套：`promise` 是手动写结果的端点，`packaged_task` 把“调用 + 写结果”包成任务，`future` 是读结果的端点；`std::async` 是更上层的封装。

```cpp
#include <condition_variable>
#include <functional>
#include <future>
#include <iostream>
#include <memory>
#include <mutex>
#include <queue>
#include <thread>
#include <vector>

class ThreadPool {
public:
    explicit ThreadPool(int n) {
        for (int i = 0; i < n; ++i)
            workers_.emplace_back([this] { workerLoop(); });
    }
    ~ThreadPool() {
        {
            std::lock_guard<std::mutex> lk(m_);
            stop_ = true;
        }
        cv_.notify_all();
        for (auto& t : workers_) t.join();
    }
    template <class F>
    auto submit(F f) -> std::future<decltype(f())> {
        using R = decltype(f());
        auto task = std::make_shared<std::packaged_task<R()>>(std::move(f));
        std::future<R> fut = task->get_future();
        {
            std::lock_guard<std::mutex> lk(m_);
            tasks_.push([task] { (*task)(); });
        }
        cv_.notify_one();
        return fut;
    }

private:
    void workerLoop() {
        for (;;) {
            std::function<void()> task;
            {
                std::unique_lock<std::mutex> lk(m_);
                cv_.wait(lk, [this] { return stop_ || !tasks_.empty(); });
                if (stop_ && tasks_.empty()) return;
                task = std::move(tasks_.front());
                tasks_.pop();
            }
            task();
        }
    }
    std::mutex m_;
    std::condition_variable cv_;
    std::queue<std::function<void()>> tasks_;
    std::vector<std::thread> workers_;
    bool stop_ = false;
};

int main() {
    ThreadPool pool(4);
    std::vector<std::future<long long>> results;
    for (int i = 1; i <= 16; ++i)
        results.push_back(pool.submit([i] { return 1LL * i * i; }));
    long long sum = 0;
    for (auto& f : results) sum += f.get();
    std::cout << "sum=" << sum << '\n';
}
```

预期输出（任务由哪个线程执行、完成顺序都不固定，求和结果是确定的）：

```text
sum=1496
```

16 个任务分别计算 $1^2, 2^2, \dots, 16^2$，和为 $\frac{16 \cdot 17 \cdot 33}{6} = 1496$。`packaged_task` 把异常也存进共享状态：任务抛异常时，`future::get()` 会重新抛出，而不是让 worker 线程终止。`std::async(std::launch::async, f)` 也能拿到 `future`，但它每次调用可能新建线程；更隐蔽的是，以 `launch::async` 启动时，返回的 `future` 在析构时会等待任务完成，若把 `future` 临时对象直接丢弃，`async` 可能退化成同步执行。需要“发后不管”时应显式保存 `future` 或使用线程池。`std::promise` 则适合把“异步回调式”的结果桥接成 `future`，例如网络线程收到响应后调用 `promise.set_value()`。

## atomic 与内存模型：happens-before 与内存序

`std::atomic<T>` 保证对该对象的读写是原子的、不会与同一对象的其他原子操作产生数据竞争，并允许指定内存序。常用操作有 `load`、`store`、`exchange`、`fetch_add`/`fetch_sub`、`compare_exchange_weak/strong`；`is_always_lock_free` 可在编译期判断该类型是否无锁。原子性只保证“不会读到半个值”，**不保证**它前后的普通内存访问按你想要的顺序对其他线程可见——后者由内存序和 happens-before 决定。

C++ 内存模型用三层关系描述可见性：同一线程内，语句按 **sequenced-before** 排列；若线程 A 的 `release` 写被线程 B 的 `acquire` 读读到，则两者建立 **synchronizes-with**；把线程内顺序与 sync-with 传递闭包起来就是 **happens-before**。用符号表示，若同一线程中先后执行 $A \to B$、跨线程有 $B \xrightarrow{\text{sw}} C$、之后同线程有 $C \to D$，则可推出 $A \xrightarrow{\text{hb}} D$。若两个冲突的普通访问之间没有 happens-before，就是数据竞争；有 happens-before，则前者对后者可见。下面的消息传递是理解内存序的最小样板：

```cpp
#include <atomic>
#include <iostream>
#include <thread>

int main() {
    int data = 0;                                    // 普通变量
    std::atomic<bool> ready{false};
    std::atomic<int> counter{0};

    std::thread producer([&] {
        data = 42;                                   // 普通写
        ready.store(true, std::memory_order_release); // 发布
    });
    std::thread consumer([&] {
        while (!ready.load(std::memory_order_acquire)) {} // 获取
        std::cout << "data=" << data << '\n';        // 一定看到 42
    });
    producer.join();
    consumer.join();

    constexpr int N = 100000;
    std::thread t1([&] {
        for (int i = 0; i < N; ++i) counter.fetch_add(1, std::memory_order_relaxed);
    });
    std::thread t2([&] {
        for (int i = 0; i < N; ++i) counter.fetch_add(1, std::memory_order_relaxed);
    });
    t1.join();
    t2.join();
    std::cout << "counter=" << counter.load(std::memory_order_relaxed) << '\n';
}
```

预期输出：

```text
data=42
counter=200000
```

`producer` 中 `data = 42` 在 `ready.store(release)` 之前；`consumer` 的 `acquire` 读到了 `true`，于是 `data` 的写 happens-before 读，`data` 必然为 42。若把两处都改成 `relaxed`，`ready` 仍是原子的、不会发生数据竞争，但 `data` 的写与 `ready` 的写之间没有发布关系，消费者可能看到 `ready == true` 却读到旧的 `data`（在允许重排的架构上，或编译器把 `data` 的写挪到 store 之后）。`counter` 的累加不需要发布其他数据，`relaxed` 足以保证原子性，最终恰为 20 万；若用普通 `int` 自增，两个线程的读—改—写会交错丢失更新，结果小于 20 万且每次不同。

| 内存序 | 语义 | 典型用途 |
| --- | --- | --- |
| `memory_order_relaxed` | 只保证原子性与该对象修改顺序的一致性，不建立跨线程顺序 | 统计计数、自增、标志位之外无依赖的场景 |
| `memory_order_acquire` | 读操作；读到 release 写的值后，与之同步，之后的本线程读写不被重排到它前面 | 消费者读取“发布标志”、锁的获取、引用计数增加 |
| `memory_order_release` | 写操作；之前的读写不会被重排到它之后，读者 acquire 到它即同步 | 生产者发布数据、锁的释放、引用计数减少 |
| `memory_order_acq_rel` | 读—改—写操作兼具 acquire 与 release | CAS 成功路径、引用计数递减 |
| `memory_order_seq_cst` | 默认；在 acquire/release 之上，所有 seq_cst 操作存在单一全局总序 | 需要“所有线程看到同一顺序”的算法、简单正确优先 |
| `memory_order_consume` | 依赖顺序；实践中几乎被编译器提升为 acquire | 已被 C++26 弃用，不建议使用 |

一个经典反例是 **store buffering**：初始 `x = y = 0`；线程 1 执行 `x = 1; r1 = y;`，线程 2 执行 `y = 1; r2 = x;`。在 `relaxed` 下，`r1 == 0 && r2 == 0` 是允许的结果——每个线程都先把自己的写放入 store buffer，再从内存读对方变量。x86 的 TSO 模型允许 store-load 重排，因此这个结果在 x86 上也能出现；`seq_cst` 通过全局总序禁止它。x86 上 acquire/release 大多“免费”（普通 load 带 acquire、普通 store 带 release），`seq_cst` 的 store 则要 `xchg` 或 `mfence`；ARM/POWER 的弱内存序需要显式屏障，所以只在 x86 上测试过的无锁代码并不可靠。

```svg
<!-- caption: 图 7-1：release/acquire 消息传递建立 happens-before，relaxed 则缺少同步关系 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">release / acquire：用 ready 发布 data，建立跨线程 happens-before</text>

  <!-- thread A lane -->
  <rect x="24" y="42" width="752" height="96" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="40" y="62" font-size="11" font-weight="700" fill="var(--svg-teal)">线程 A（生产者）</text>
  <rect x="52" y="76" width="184" height="46" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="144" y="97" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">data = 42</text>
  <text x="144" y="113" text-anchor="middle" font-size="10" fill="var(--svg-muted)">普通写（非原子）</text>
  <line x1="236" y1="99" x2="296" y2="99" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="290,94 300,99 290,104" fill="var(--svg-muted)"/>
  <text x="266" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">sb</text>
  <rect x="300" y="76" width="254" height="46" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="427" y="97" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">ready.store(true, release)</text>
  <text x="427" y="113" text-anchor="middle" font-size="10" fill="var(--svg-accent)">发布：之前的写不得重排到它之后</text>
  <text x="574" y="90" font-size="10" fill="var(--svg-muted)">release 像“盖章”：</text>
  <text x="574" y="105" font-size="10" fill="var(--svg-muted)">盖章前的写随值一起</text>
  <text x="574" y="120" font-size="10" fill="var(--svg-muted)">被 acquire 的读者看到</text>

  <!-- sync-with arrow -->
  <line x1="427" y1="124" x2="427" y2="182" stroke="var(--svg-accent)" stroke-width="2"/>
  <polygon points="420,176 427,186 434,176" fill="var(--svg-accent)"/>
  <text x="440" y="158" font-size="10" font-weight="700" fill="var(--svg-accent)">synchronizes-with（读者读到 true）</text>

  <!-- thread B lane -->
  <rect x="24" y="164" width="752" height="96" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="40" y="184" font-size="11" font-weight="700" fill="var(--svg-teal)">线程 B（消费者）</text>
  <rect x="300" y="190" width="254" height="46" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="427" y="211" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">ready.load(acquire) == true</text>
  <text x="427" y="227" text-anchor="middle" font-size="10" fill="var(--svg-accent)">获取：之后的读写不得重排到它之前</text>
  <text x="256" y="212" text-anchor="end" font-size="10" fill="var(--svg-muted)">自旋直到读到 true</text>
  <line x1="554" y1="213" x2="604" y2="213" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="598,208 608,213 598,218" fill="var(--svg-muted)"/>
  <rect x="608" y="190" width="154" height="46" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="685" y="211" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">读 data → 42</text>
  <text x="685" y="227" text-anchor="middle" font-size="10" fill="var(--svg-green)">一定可见</text>

  <!-- bottom panel -->
  <rect x="24" y="276" width="752" height="72" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="40" y="296" font-size="10" fill="var(--svg-ink)">happens-before：data 写 ─sb→ store(release) ─sw→ load(acquire) ─sb→ 读 data，所以 B 一定读到 42</text>
  <text x="40" y="315" font-size="10" fill="var(--svg-rose)">若两处都改为 relaxed：没有 sw 关系，编译器/CPU 可重排，B 可能看到 ready=true 而 data 仍为旧值</text>
  <text x="40" y="334" font-size="10" fill="var(--svg-muted)">store buffering：x=y=0，两线程各写一个变量再读对方；relaxed 允许 r1=r2=0，seq_cst 禁止</text>
</svg>
```

## 无锁栈、CAS 与 ABA

无锁栈的经典实现是 **Treiber stack**：链表头用 `std::atomic<Node*>` 保存，`push` 先让新节点的 `next` 指向当前 head，再用 CAS 把 head 从旧值换成新节点；失败就重读 head 重试。`pop` 先读 head 与 `head->next`，再用 CAS 把 head 从旧 head 换成 `head->next`。整个结构没有 mutex，因此一个线程挂起不会阻塞其他线程；但 CAS 可能反复失败，所以它是 **lock-free** 而非 **wait-free**（后者要求每一步都在有限步内完成）。`push` 用 `release` 发布节点内容，`pop` 用 `acquire` 读取，才能保证弹出的节点里看到完整的 `value` 与 `next`。

ABA 是 CAS 的经典陷阱：线程 1 读到 `head = A`、`A->next = B`，准备执行 `CAS(head, A, B)`；此时线程 2 连续执行 `pop A`、`pop B`、再把 A（或复用了 A 地址的新节点）压回栈顶，head 又从 A 变成了 A。线程 1 的 CAS 比较“当前值是否等于 A”，看到相等便成功，把 head 改成 B——但 B 已经不在栈里（甚至已被释放），真正的栈顶 C 丢失，head 指向悬垂内存。ABA 的本质是“值相同不代表版本相同”，CAS 只比较地址，看不出中间发生过变化。

```cpp
#include <array>
#include <atomic>
#include <iostream>
#include <thread>
#include <vector>

struct Node {
    int value;
    Node* next;
};

std::atomic<Node*> head{nullptr};

void push(Node* n) {
    n->next = head.load(std::memory_order_relaxed);
    while (!head.compare_exchange_weak(n->next, n,
                std::memory_order_release, std::memory_order_relaxed)) {}
}

Node* pop() {
    Node* old = head.load(std::memory_order_acquire);
    while (old && !head.compare_exchange_weak(old, old->next,
                std::memory_order_acquire, std::memory_order_relaxed)) {}
    return old;
}

int main() {
    constexpr int T = 2, N = 50000;
    static std::array<std::array<Node, N>, T> pool{};   // 预分配节点，运行期不 new/delete
    for (int t = 0; t < T; ++t)
        for (int i = 0; i < N; ++i) pool[t][i].value = t * N + i;

    std::atomic<long long> sum{0};
    std::vector<std::thread> ts;
    for (int t = 0; t < T; ++t) {
        ts.emplace_back([&, t] {
            for (int i = 0; i < N; ++i) push(&pool[t][i]);
            long long local = 0;
            while (Node* n = pop()) local += n->value;
            sum.fetch_add(local, std::memory_order_relaxed);
        });
    }
    for (auto& th : ts) th.join();
    std::cout << "pushed=" << (T * N) << " popped_sum=" << sum.load()
              << " empty=" << (head.load() == nullptr) << '\n';
}
```

预期输出：

```text
pushed=100000 popped_sum=4999950000 empty=1
```

两个线程各 push 5 万个节点，再从栈里弹出全部节点；所有值之和为 $\sum_{i=0}^{99999} i = 4{,}999{,}950{,}000$，最终栈空。这个示例特意用预分配的 `pool` 且**节点出栈后不再复用**，所以不会触发 ABA；若把节点改为 `new`/`delete` 或在出栈后重新 `push`，ABA 与 use-after-free 都会出现——而且 TSan 不会报告 ABA，因为它本质是算法协议错误，不是数据竞争。工程上的解法有几类：给 head 加版本号做 **tagged pointer**（x86-64 可用 128 位 CAS，例如 `cmpxchg16b` 指令及借助编译器扩展/内建封装的实现，需 16 字节对齐）；用 **hazard pointer** 声明“我正在读哪个节点”，回收方等所有 hazard 清除后再释放；用 **epoch/RCU** 批量延迟回收；C++20 的 `std::atomic<std::shared_ptr<T>>` 则把引用计数纳入原子协议。无锁结构写对极难，业务里优先用有锁队列、`std::atomic` 计数或无锁环形缓冲；只有性能剖析证明锁是瓶颈时，才值得引入这些机制。

```svg
<!-- caption: 图 7-2：ABA 时序——head 从 A 变回 A，CAS 误以为栈未变化 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">ABA 时序：地址从 A 变回 A，CAS 却以为“栈没变”</text>

  <!-- step 1 -->
  <text x="30" y="58" font-size="10.5" font-weight="700" fill="var(--svg-muted)">① 初始</text>
  <rect x="112" y="46" width="52" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="138" y="65" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">A</text>
  <rect x="190" y="46" width="52" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="216" y="65" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">B</text>
  <rect x="268" y="46" width="52" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="294" y="65" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">C</text>
  <line x1="164" y1="60" x2="186" y2="60" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <polygon points="181,55 191,60 181,65" fill="var(--svg-muted)"/>
  <line x1="242" y1="60" x2="264" y2="60" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <polygon points="259,55 269,60 259,65" fill="var(--svg-muted)"/>
  <text x="86" y="65" text-anchor="end" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">head →</text>
  <text x="344" y="65" font-size="10" fill="var(--svg-muted)">栈顶 A，A-&gt;next = B</text>

  <!-- step 2 -->
  <text x="30" y="112" font-size="10.5" font-weight="700" fill="var(--svg-muted)">② 线程 1 读取</text>
  <rect x="150" y="100" width="150" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="225" y="119" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">old = A，old-&gt;next = B</text>
  <text x="322" y="119" font-size="10" fill="var(--svg-amber)">准备 CAS：head 从 A 换成 B（尚未执行）</text>

  <!-- step 3 -->
  <text x="30" y="168" font-size="10.5" font-weight="700" fill="var(--svg-muted)">③ 线程 2 操作</text>
  <text x="150" y="168" font-size="10" fill="var(--svg-muted)">pop A（head=B）→ pop B（head=C）→ 把 A 重新压栈（复用同一地址）</text>
  <rect x="112" y="180" width="52" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="138" y="199" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">A</text>
  <rect x="190" y="180" width="52" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="216" y="199" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">C</text>
  <line x1="164" y1="194" x2="186" y2="194" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <polygon points="181,189 191,194 181,199" fill="var(--svg-muted)"/>
  <text x="86" y="199" text-anchor="end" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">head →</text>
  <text x="268" y="199" font-size="10" fill="var(--svg-rose)">head 又等于 A，但 A-&gt;next 已是 C</text>

  <!-- step 4 -->
  <text x="30" y="250" font-size="10.5" font-weight="700" fill="var(--svg-muted)">④ 线程 1 的 CAS</text>
  <text x="150" y="250" font-size="10" fill="var(--svg-ink)">CAS(head, A, B) 比较“当前值 == A”成立 → head 被写成 B</text>
  <rect x="112" y="262" width="52" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="3 2"/>
  <text x="138" y="281" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">B</text>
  <line x1="118" y1="266" x2="158" y2="286" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <line x1="158" y1="266" x2="118" y2="286" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <rect x="190" y="262" width="52" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="3 2"/>
  <text x="216" y="281" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">C</text>
  <text x="260" y="280" font-size="10" fill="var(--svg-rose)">→ head 指向已出栈的 B；B 可能已释放，C 丢失，形成悬垂</text>

  <!-- bottom panel -->
  <rect x="24" y="302" width="752" height="48" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="40" y="322" font-size="10" fill="var(--svg-ink)">ABA 条件：A 被弹出后，又以“同一地址”回到栈顶；CAS 只比较地址，不比较版本。</text>
  <text x="40" y="340" font-size="10" fill="var(--svg-muted)">解法：带版本号的 tagged pointer（双字 CAS）｜hazard pointer｜epoch/RCU 延迟回收｜C++20 atomic&lt;shared_ptr&gt;</text>
</svg>
```

## ThreadSanitizer：用运行时工具捕捉数据竞争

ThreadSanitizer（TSan）通过给每个内存访问记录“哪个线程、在什么同步关系下访问”，在运行时检测数据竞争。编译时加 `-fsanitize=thread -g -O1 -pthread`（`-O1` 保留足够调试信息又不至于过度内联），运行程序即可；GCC/Clang 都支持，MSVC 不支持。TSan 的典型报告会指出读写位置、两个线程的调用栈、变量地址以及创建线程的位置，最后给出 `SUMMARY`。它能识别 `std::atomic`、mutex、`std::condition_variable` 等同步，所以不会把规范使用原子变量的代码误报为竞争；它还会报告锁序反转类的潜在死锁。

```cpp
int counter = 0;   // 非原子全局变量

void work() {
    for (int i = 0; i < 100000; ++i) ++counter;
}

// main 中：std::thread t1(work), t2(work); t1.join(); t2.join();
// 编译：g++ -std=c++20 -g -O1 -fsanitize=thread -pthread race.cpp -o race
```

预期报告（地址、线程号与行号随构建变化）：

```text
WARNING: ThreadSanitizer: data race (pid=27431)
  Write of size 4 at 0x7b0c00000000 by thread T2:
    #0 work() race.cpp:4 (race+0x…)
  Previous write of size 4 at 0x7b0c00000000 by thread T1:
    #0 work() race.cpp:4 (race+0x…)
  Location is global 'counter' of size 4 at 0x7b0c00000000 (race+0x…)
  Thread T2 (tid=27434, running) created by main thread at:
    #0 pthread_create …
    #1 std::thread::_M_start_thread …
    #2 main race.cpp:9 (race+0x…)
  Thread T1 (tid=27433, running) created by main thread at:
    #0 pthread_create …
    #1 std::thread::_M_start_thread …
    #2 main race.cpp:9 (race+0x…)
SUMMARY: ThreadSanitizer: data race race.cpp:4 in work()
```

把 `counter` 改成 `std::atomic<int>` 并用 `fetch_add(1, std::memory_order_relaxed)`，TSan 不再报告；若这里还存在“先读标志、再写数据”的发布关系，则要把 `relaxed` 换成 `release`/`acquire`，否则 TSan 也不会替你检查可见性顺序。TSan 的局限要认清：它只检查**实际执行到**的交错，低概率路径可能漏报；它检测的是语言层面的数据竞争，不是所有逻辑竞态；它不能与 ASan 同时开启（两套运行时冲突），且通常带来 5–15 倍性能开销与 5–10 倍内存开销。正确用法是在测试与 CI 中单独跑一组 TSan 构建，而不是把它当日常运行配置。`volatile` 不是同步原语：它只阻止编译器优化掉访问，不提供原子性与 happens-before，用它“修”竞争是错的。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 程序在 `main` 返回或局部对象析构时 `std::terminate` | joinable 的 `std::thread` 析构时没有 `join`/`detach` | 所有路径都 `join`；用 RAII 包装或 `std::jthread`；不要在异常路径遗漏 |
| `detach` 后线程访问已销毁的局部变量，崩溃或读到垃圾 | 线程按引用捕获局部变量，函数返回后引用悬垂 | 避免 `detach`；必须后台运行时改为值捕获或转移所有权，并保证对象生命周期 |
| 两个线程交替转账时程序卡死 | 加锁顺序相反，形成循环等待 | 固定全局加锁顺序；用 `std::scoped_lock`/`std::lock` 同时加锁；`try_lock` 回退 |
| 条件变量偶尔永久卡住，或醒来后状态不对 | 丢失唤醒（未持锁修改谓词/过早 notify）或虚假唤醒（单次 `if`） | 谓词在 mutex 保护下修改；`wait(lock, pred)` 或 `while` 循环；释放锁后再通知 |
| 用 `relaxed` 的 `ready` 发布 `data`，消费者偶尔读到旧数据 | 没有 release/acquire 建立 happens-before | 发布标志用 `release`、读取用 `acquire`；或用 `seq_cst`；不要用 `volatile` |
| 很“正确”的自旋锁/无锁队列偶尔崩溃，TSan 却无报告 | ABA、内存回收顺序或缺失屏障，属于协议错误而非数据竞争 | 用 tagged pointer/hazard pointer/epoch；先用 ASan 查悬垂；必要时退回有锁实现 |
| 多线程各加一个 `atomic<int>` 却越跑越慢 | 计数器位于同一缓存行，核间反复争抢同一缓存行（伪共享） | 每线程独立计数、按 64 字节对齐或用 `alignas(64)`；最后汇总；减少共享写 |
| `std::async` 的结果 `future` 被丢弃后，调用变成同步阻塞 | 以 `launch::async` 启动时，`future` 析构会等待任务结束 | 显式保存 `future`；需要后台执行时用线程池或 `std::thread` |
| 单线程逻辑正确、多线程偶发算错，加锁后仍偶发 | 竞态条件：检查与修改不在同一临界区，或锁未覆盖全部不变量 | 扩大临界区覆盖不变量；用 `atomic` 的 CAS 表达复合操作；用 TSan 找数据竞争 |
| TSan 与 ASan 同时开启时报运行时冲突 | 两套 sanitizer 不能同时链接 | 分开构建：TSan 构建跑并发测试，ASan/UBSan 构建跑内存测试 |

## 本章小结

- `std::thread` 是句柄而非线程本身，joinable 对象析构不 join 会 `terminate`；`join` 等待、`detach` 放任，二者只能做一次；`jthread` 析构自动请求停止并 join，`stop_token` 提供协作取消。
- 互斥锁消除数据竞争，但不会自动消除竞态条件；`lock_guard` 管简单临界区，`unique_lock` 配条件变量，`scoped_lock` 多锁防死锁；固定加锁顺序或 `std::lock` 破坏循环等待，别在锁内调用不可控代码。
- `condition_variable` 必须配 mutex 与谓词，`wait(lock, pred)` 同时处理虚假唤醒与条件检查；线程池 = 任务队列 + worker + 停止标志，`packaged_task`/`promise`/`future` 负责结果与异常传递；`async` 的 `future` 析构可能阻塞。
- 原子性不等于可见性：`release` 写与 `acquire` 读建立 synchronizes-with，进而形成 happens-before；`relaxed` 只保证原子性，适合计数；`seq_cst` 提供全局总序但代价更高；store buffering 说明弱内存序下“先写后读”可被重排。
- Treiber 无锁栈用 CAS 维护 head，是 lock-free 而非 wait-free；ABA 源于“地址复用 + 只比较值”，需 tagged pointer、hazard pointer 或 epoch 回收解决；无锁代码正确性极难，优先有锁方案与性能证据。
- TSan 用运行期记录发现数据竞争与锁序问题，需单独构建、不能与 ASan 合用；它不替代对 happens-before 的推理，也不会报告所有逻辑竞态。

## 动手练习与思考题

**练习 1（线程生命周期）**：下面程序想在新线程里打印局部字符串，指出问题并给出两种修法（至少一种不用 `detach`）：

```cpp
void run() {
    std::string msg = "hello";
    std::thread t([&] { std::cout << msg << '\n'; });
    t.detach();
}
int main() { run(); std::this_thread::sleep_for(std::chrono::seconds(1)); }
```

<details>
<summary>参考答案与解题思路</summary>

`run()` 返回后局部 `std::string msg` 已析构，新线程按引用捕获 `msg`，`detach` 后仍在后台运行，访问的是悬垂引用，属于未定义行为；`sleep_for` 不能保证线程在 `msg` 生命周期内完成，只是把问题变得“偶尔不崩”。`detach` 还让线程无法被等待，程序退出时可能被直接终止。

修法一（推荐）：不 detach，让 `run` 等待线程结束：

```cpp
void run() {
    std::string msg = "hello";
    std::jthread t([msg] { std::cout << msg << '\n'; });  // 值捕获 + 自动 join
    // 或 std::thread t([msg] { ... }); t.join();
}
```

修法二：必须后台运行时，把数据所有权移入线程，例如 `auto p = std::make_shared<std::string>("hello"); std::thread([p]{ std::cout << *p << '\n'; }).detach();`，并接受“无法等待、进程退出可能截断”的语义。通常应优先 `join`/`jthread`，只有在生命周期与关停策略都明确时才 `detach`。

</details>

**练习 2（条件变量修复）**：下面等待队列的代码可能永久阻塞或在虚假唤醒后处理空队列，指出问题并修正：

```cpp
std::mutex m;
std::condition_variable cv;
std::queue<int> q;

void consume() {
    std::unique_lock<std::mutex> lk(m);
    if (q.empty()) cv.wait(lk);
    int x = q.front(); q.pop();
}
void produce(int x) {
    std::lock_guard<std::mutex> lk(m);
    q.push(x);
    cv.notify_one();       // 在锁内通知
}
```

<details>
<summary>参考答案与解题思路</summary>

两个问题：其一，`wait` 只检查一次 `q.empty()`，虚假唤醒后会跳过等待直接访问空队列，`q.front()` 是未定义行为；其二，虽然这里在锁内 `notify_one` 不会造成“通知丢失”，但被唤醒的线程重新拿锁后仍应与谓词配合。正确写法是用带谓词的 `wait`：

```cpp
void consume() {
    std::unique_lock<std::mutex> lk(m);
    cv.wait(lk, [] { return !q.empty(); });
    int x = q.front();
    q.pop();
}
void produce(int x) {
    {
        std::lock_guard<std::mutex> lk(m);
        q.push(x);
    }
    cv.notify_one();       // 释放锁后通知，减少唤醒者的无效等待
}
```

`wait(lk, pred)` 等价于 `while (!pred()) wait(lk);`，虚假唤醒时谓词仍为假就继续睡。若队列有容量上限，还需第二个条件变量 `not_full`，`produce` 在满时等待、`consume` 在取走后 `notify_one`；关闭时用 `notify_all` 唤醒所有等待者，并用带谓词的 `wait_for` 配合停止标志。锁内 `notify_one` 本身合法，但会增加“被唤醒线程抢不到锁”的调度开销，释放锁后再通知更常见。

</details>

**练习 3（TSan 报错解读）**：用 TSan 编译运行下面的程序，说明报告会指出什么、为什么会发生，并给出两种修复（一种用 `atomic`，一种用 `mutex`）；再解释为什么把 `counter` 声明为 `volatile int` 不能解决问题。

```cpp
#include <iostream>
#include <thread>

int counter = 0;

int main() {
    auto work = [&] { for (int i = 0; i < 100000; ++i) ++counter; };
    std::thread t1(work), t2(work);
    t1.join();
    t2.join();
    std::cout << counter << '\n';
}
```

<details>
<summary>参考答案与解题思路</summary>

TSan 会报 `WARNING: ThreadSanitizer: data race`，指出某个线程对全局 `counter` 的写与另一个线程此前的写冲突，并给出两边的调用栈与线程创建位置。根因：`counter` 是非原子变量，`++counter` 是“读—改—写”三步；两个线程的读与写之间没有 happens-before，构成数据竞争，属于未定义行为，最终值小于 200000 且不可预测。

修复一（原子）：

```cpp
std::atomic<int> counter{0};
auto work = [&] { for (int i = 0; i < 100000; ++i) counter.fetch_add(1, std::memory_order_relaxed); };
std::cout << counter.load() << '\n';   // 200000
```

修复二（互斥）：

```cpp
int counter = 0;
std::mutex m;
auto work = [&] {
    for (int i = 0; i < 100000; ++i) { std::lock_guard<std::mutex> lk(m); ++counter; }
};
```

`volatile` 只告诉编译器“每次都真的读写内存、不要缓存到寄存器”，它不提供原子性（读—改—写仍可能被打断），也不建立任何 happens-before；C++ 的 `volatile` 不是线程同步工具。若计数器只是统计，用 `atomic` 的 `relaxed` 即可；若自增代表“发布其他数据”，则要在前后加入 `release`/`acquire` 或改用锁。

</details>

**练习 4（无锁栈与性能取舍）**：8 个线程各执行 100 万次自增，比较“所有线程共享一个 `atomic<int>`”与“每线程一个按 64 字节对齐的计数器，最后求和”两种方案，说明哪一种更快、为什么；再说明为什么无锁栈通常不满足 wait-free，以及什么情况下应当放弃无锁改用 mutex。

<details>
<summary>参考答案与解题思路</summary>

共享一个 `atomic<int>` 时，8 个线程的 `fetch_add` 都落在一个缓存行上；每次原子 RMW 需要独占该缓存行，核心之间不断把缓存行“抢来抢去”（cache-line bouncing / 伪共享），吞吐被串行化。总自增量固定为 $8 \times 10^6$，但每次操作的有效延迟被核间一致性协议放大，线程越多越明显。每线程一个 `alignas(64) std::atomic<long long>` 计数器时，各线程写各自缓存行，无核间争抢，最后把 8 个值相加；总工作量相同，吞吐通常高出一个量级（具体倍数取决于核数、NUMA 与实现，应在目标机器上实测）。注意“每次自增都是全局可见的单一计数”才必须共享，若只需要最终总数，分片计数是标准优化。

无锁栈不满足 wait-free，因为 `push`/`pop` 的 CAS 在竞争下可能反复失败，线程要重试任意多次才能完成一次操作；它只保证系统整体在推进（lock-free）。若某个线程被调度器挂起并持有“旧 head”，其他线程仍可推进，所以不是 wait-free。放弃无锁的情形：竞争激烈导致 CAS 重试成本超过 mutex；需要复杂的 ABA/回收协议而团队难以验证；业务对尾部延迟有硬性上界（可考虑有界队列 + 批处理）；或剖析显示锁不是瓶颈。工程上先用简单正确的有锁结构，再用 `perf`/benchmark 证明临界区是热点，才值得换成无锁，并用 TSan + 压力测试验证。

</details>
