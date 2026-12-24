---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 7
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 07 · 并发编程与原子内存模型
summary: 多线程不是加个锁就完事：从 thread/jthread 生命周期、锁与条件变量，到 atomic 内存序，再到无锁栈与 TSan 排错。附有界队列实战、面试速查与排错命令。
---

## 本章目标与前置知识

第 2 章的 RAII 解决了“资源何时释放”，但默认只有一个线程在跑。多线程把问题变成三层：**线程与锁**决定谁在何时执行，**条件变量**决定线程等什么、何时被唤醒，**原子与内存模型**决定一个线程的写入何时对另一个线程可见。前两层写错通常表现为死锁或崩溃，第三层写错却可能在 x86 上“测了没问题”，一换 ARM 或一开优化就出错。

这一章面向的是“要在真实项目里写并发、查并发问题”的程序员，而不是“手写无锁队列参赛”的人。读完本章你应当能够：

- 正确管理 `std::thread` 的生命周期，解释 `join`/`detach` 的行为与析构陷阱，并用 `std::jthread` 与 `stop_token` 做协作取消。
- 用 `mutex`、`lock_guard`、`unique_lock`、`scoped_lock` 保护共享状态，能按固定加锁顺序或 `std::lock` 消除死锁。
- 用 `condition_variable` 实现生产者-消费者与线程池，处理虚假唤醒、丢失唤醒、关停与排空。
- 用 `std::atomic` 与 `memory_order` 建立 happens-before 关系，判断 `relaxed`、`acquire`/`release`、`seq_cst` 各自够不够用。
- 读懂 Treiber 无锁栈与 ABA 的成因，知道什么时候该退回有锁实现；能用 TSan 定位数据竞争、读懂报告，并区分 data race 与 race condition。
- 面试能讲清线程生命周期、死锁四条件、条件变量谓词、`atomic` 与 `volatile` 的区别、内存序与无锁的代价。

**前置知识**：第 2 章 RAII 与异常安全、第 5 章模板、第 6 章容器；熟悉 lambda、`std::function` 与 C++17 线程库。`jthread` 与 `stop_token` 需要 C++20 标准库支持（libstdc++ 10+、libc++ 14+ 较完整，MSVC 19.28+；Clang 搭配较老标准库时以标准库版本为准）；TSan 需要 GCC/Clang（MSVC 不提供），在 Linux/macOS 上最方便，Windows 可用 WSL 或 Clang。示例在 4 核以上机器上更容易观察到并发效果；本章命令以 Linux + GCC/Clang 为主，MSVC 用户请把 `-pthread` 换成对应的运行时设置，并注意 MSVC 不支持 TSan。

## 程序员视角：这章用在哪

并发不是“服务端专属”。你在后端写线程池、连接池、异步任务、缓存刷新、定时任务、限流器，都会撞上这一章；客户端和图形/音视频里，渲染线程、UI 线程、解码线程、音频回调之间靠任务队列和条件变量协作，实时音频线程甚至要求“绝不加锁、绝不分配”；游戏引擎的 job system 把一帧拆成很多并行任务；嵌入式 RTOS 里还要处理中断上下文与优先级翻转；AI 应用里，推理服务的请求排队与 batching、CPU 预处理线程、GPU 提交线程、回调线程之间的同步，本质上都是“队列 + 锁/无锁 + 生命周期”。哪怕你只做业务应用，用 Python/Java 时已经习惯了线程池与 `Future`，换到 C++ 后差别只在于：**C++ 不替你兜底**——没有 GC 帮你续命，没有运行时帮你抓数据竞争，一个悬垂引用或一次 `detach` 就能让进程随机崩溃。

常见的开源技术栈都在回答本章的问题：`Boost.Asio`/`libuv` 的 io_context 线程模型、`folly` 的线程池与无锁队列、`moodycamel::ConcurrentQueue` 的批量无锁队列、`absl::Mutex` 的锁设计、`TBB` 的任务调度、gRPC 的同步/异步线程池、推理框架的请求队列与 batching 线程。你不需要会写这些库，但需要能判断“这里该用有锁队列还是有界队列”“为什么 my mutex 在压测下争抢严重”“为什么 TSan 报了数据竞争我却觉得逻辑没错”。面试也是同样的落点：`join`/`detach`、死锁、条件变量虚假唤醒、`atomic` 与 `volatile`、内存序、ABA、TSan，几乎是 C++ 后端岗的标配；回答时给出“使用场景 + 代价 + 怎么验证”，比背定义更有说服力。

对“不做算法工程师”的读者，这一章的价值在于**把并发问题定位到可复现的现象**：延迟抖动、偶发算错、关停卡死、CPU 飙高但吞吐不涨。**可以先跳过的细节**：手写无锁栈/无锁队列的回收协议（hazard pointer、epoch/RCU）、C++20 协程、内存模型的形式化定义与特定 CPU 的汇编细节。第一遍先把“有锁 + 条件变量 + atomic 计数 + 线程池 + TSan”这套能落地的组合练熟；真正遇到性能瓶颈，再带着 `perf` 和 TSan 的证据深入 acquire/release 或更强的内存序。**顺序不能反**：先用正确性把功能做对，再谈无锁优化。

- **后端服务**：线程池、连接池、请求队列、缓存刷新、限流器；压测时重点看锁竞争、上下文切换、P99 抖动与关停路径。
- **客户端/图形/音视频**：UI 线程与工作线程的任务队列、解码/渲染线程协作；实时线程避免锁、分配与阻塞；帧同步与丢帧策略。
- **嵌入式/机器人**：RTOS 任务优先级、中断与线程共享状态、优先级翻转；无锁环形缓冲在采集/回放链路很常见。
- **AI 应用/推理服务**：请求排队与动态 batching、CPU 预处理与 GPU 提交重叠、异步回调的线程归属；要能判断瓶颈在锁、拷贝还是设备同步。
- **面试与选型**：先问“共享了什么、谁写谁读、能不能不共享”；能用消息传递/分片/线程本地化解决的，不要用锁；必须共享时，先有锁正确，再谈优化。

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

字符串输出顺序由主线程在 join 后统一打印，因此是确定的；若让子线程直接 `std::cout`，行序就会随调度变化。`stopped` 用 `std::array<char, N>` 而不是 `vector<bool>`，也是因为后者的位压缩会让不同线程写同一机器字里的不同位，既不安全也不符合“不同元素是不同内存位置”的常规假设（第 6 章讲过这个特例）。

工程上的三个硬规则：**不要在 `detach` 后访问局部对象**；**不要依赖 `sleep` 来“等线程跑完”**（它只是把问题变成偶发）；**关停要有明确协议**（停止标志、stop_token、关闭队列、join 顺序）。如果你必须用 `detach`，把数据所有权移入线程（如 `std::shared_ptr`），并接受“进程退出时可能被截断、无法等待其结果”的语义；服务端后台任务更推荐线程池 + 可取消任务，而不是散落的 detached 线程。

## 互斥锁与死锁：从 lock_guard 到 scoped_lock

先厘清两个概念。**数据竞争（data race）**是语言层面的未定义行为：两个线程并发访问同一内存位置，至少一个是写、至少一个不是原子操作，且两者之间没有 happens-before 关系。**竞态条件（race condition）**是逻辑层面的问题：结果依赖线程交错，即使每次访问都被锁保护，仍可能因为“检查—修改”不是原子操作而算错。互斥锁消除数据竞争，但不会自动消除竞态条件——加锁的粒度必须覆盖整个不变量。经典例子：两个线程都执行“检查余额足够 → 扣款”，若检查与扣款之间释放了锁，即使每次读写都加锁，余额仍可能变负。

`std::mutex` 提供 `lock`/`unlock`/`try_lock`；手动配对容易在异常路径漏掉 `unlock`，所以用 RAII：`std::lock_guard` 构造即加锁、析构即解锁，不可移动，适合简单临界区；`std::unique_lock` 更灵活，可延迟加锁、提前解锁、转移所有权，也是 `condition_variable::wait` 的必需类型；`std::scoped_lock`（C++17）可一次锁住多个 mutex，内部使用避免死锁的算法。读多写少时可用 `std::shared_mutex` 配 `std::shared_lock`；`std::recursive_mutex` 允许同一线程重复加锁，但往往意味着设计里出现了意外的重入，应优先重构。`std::shared_mutex` 的写者优先/读者优先策略与公平性因实现而异，不要把“读多写少一定更快”当成定律，先在目标负载上测。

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

四个线程各做 2 万次双向转账，总额始终为 2000；若把 `scoped_lock` 换成“先锁 `m`，再手动锁 `to.m`”，当两个线程同时执行 `a.transfer(b)` 与 `b.transfer(a)` 时就会撞上相反顺序，程序有概率卡死。注意 `scoped_lock` 是“全有或全无”地锁住两个 mutex，锁的粒度比单账户操作大，但换来的是不会死锁；若不同账户的并发度更重要，可以给每个账户单独加锁并把转账拆成“先锁小号账户、再锁大号账户”，本质仍是固定顺序。另外，`transfer` 里没有处理 `to` 就是 `this` 的自转账：`scoped_lock` 对同一个 mutex 加两次会出问题，接口上应禁止（`assert(&to != this)`）或在加锁前短路。`std::lock` 同样是一次锁多个 mutex 的算法，`scoped_lock` 是它的 RAII 包装；`std::try_lock` 可在拿不到时回退，适合需要降级而不是阻塞的场景。

## condition_variable 与线程池骨架

条件变量解决“线程要等某个条件成立才继续”的问题。它必须配合 `std::unique_lock` 使用：`wait(lock, pred)` 会原子地释放锁并阻塞，被唤醒后重新加锁，再检查 `pred`；谓词为假就继续等。**必须用谓词或 `while` 循环**，因为存在**虚假唤醒**（操作系统或运行时可能无故唤醒等待者）；只写 `if (!ready) cv.wait(lock);` 的单次检查会被虚假唤醒击穿。另一个坑是**丢失唤醒**：若修改条件时没持有同一把 mutex，或在线程进入 `wait` 之前就 `notify_one()`，等待者可能永久睡眠。标准模式是：在 mutex 保护下修改条件，释放锁后再 `notify_one()`/`notify_all()`。锁内通知本身合法，但被唤醒的线程往往要先抢锁，释放锁后再通知能减少无效竞争；无论如何，**“修改条件”必须在锁内**，否则通知再及时也会丢。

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

16 个任务分别计算 1 到 16 的平方，和为 1496。`packaged_task` 把异常也存进共享状态：任务抛异常时，`future::get()` 会重新抛出，而不是让 worker 线程终止。`std::async(std::launch::async, f)` 也能拿到 `future`，但它每次调用可能新建线程；更隐蔽的是，以 `launch::async` 启动时，返回的 `future` 在析构时会等待任务完成，若把 `future` 临时对象直接丢弃，`async` 可能退化成同步执行。需要“发后不管”时应显式保存 `future` 或使用线程池。`std::promise` 则适合把“异步回调式”的结果桥接成 `future`，例如网络线程收到响应后调用 `promise.set_value()`。

线程池的实现细节决定了它是否可靠：析构必须在所有 worker 退出后才销毁队列与 mutex（成员声明顺序要保证 `workers_` 先于 `m_` 被销毁，或显式 join）；不能在 worker 内部调用会 join 自己的 `shutdown`；`submit` 与析构并发是未定义行为，需要在接口层约定；有界队列要处理阻塞与拒绝策略；任务异常必须被 `packaged_task` 捕获，否则 worker 线程会因未捕获异常而 `std::terminate`。这些点在第 8 章的项目实战里会落实成完整工程。

## atomic 与内存模型：happens-before 与内存序

`std::atomic<T>` 保证对该对象的读写是原子的、不会与同一对象的其他原子操作产生数据竞争，并允许指定内存序。常用操作有 `load`、`store`、`exchange`、`fetch_add`/`fetch_sub`、`compare_exchange_weak/strong`；`is_always_lock_free` 可在编译期判断该类型是否无锁。原子性只保证“不会读到半个值”，**不保证**它前后的普通内存访问按你想要的顺序对其他线程可见——后者由内存序和 happens-before 决定。

C++ 内存模型用三层关系描述可见性：同一线程内，语句按 **sequenced-before** 排列；若线程 A 的 `release` 写被线程 B 的 `acquire` 读读到，则两者建立 **synchronizes-with**；把线程内顺序与 sync-with 传递闭包起来就是 **happens-before**。若两个冲突访问中至少一个不是原子操作、且彼此之间没有 happens-before，就是数据竞争；有 happens-before，则前者对后者可见。下面的消息传递是理解内存序的最小样板：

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

`producer` 中 `data = 42` 在 `ready.store(release)` 之前；`consumer` 的 `acquire` 读到了 `true`，于是 `data` 的写 happens-before 读，`data` 必然为 42。若把两处都改成 `relaxed`，`ready` 仍是原子的、不会发生数据竞争，但 `data` 的写与 `ready` 的写之间没有发布关系，消费者可能看到 `ready == true` 却读到旧的 `data`（在允许重排的架构上，或编译器把 `data` 的写挪到 store 之后）。`counter` 的累加不需要发布其他数据，`relaxed` 足以保证原子性，最终恰为 20 万；若用普通 `int` 自增，两个线程的读—改—写会交错丢失更新，结果小于 20 万且每次不同。注意 `relaxed` 的“原子读—改—写”本身不会丢更新，丢更新是普通变量被拆成“读 + 写”两步导致的；别把两件事混为一谈。

| 内存序 | 语义 | 典型用途 |
| --- | --- | --- |
| `memory_order_relaxed` | 只保证原子性与该对象修改顺序的一致性，不建立跨线程顺序 | 统计计数、自增、标志位之外无依赖的场景 |
| `memory_order_acquire` | 读操作；读到 release 写的值后，与之同步，之后的本线程读写不被重排到它前面 | 消费者读取“发布标志”、锁的获取、引用计数增加 |
| `memory_order_release` | 写操作；之前的读写不会被重排到它之后，读者 acquire 到它即同步 | 生产者发布数据、锁的释放、引用计数减少 |
| `memory_order_acq_rel` | 读—改—写操作兼具 acquire 与 release | CAS 成功路径、引用计数递减 |
| `memory_order_seq_cst` | 默认；在 acquire/release 之上，所有 seq_cst 操作存在单一全局总序 | 需要“所有线程看到同一顺序”的算法、简单正确优先 |
| `memory_order_consume` | 依赖顺序；实践中几乎被编译器提升为 acquire | 从 C++26 起被弃用，不建议使用 |

一个经典反例是 **store buffering**：两个线程各写一个共享原子变量、再读对方，在 `relaxed` 下，两个读都得到 0 是允许的结果——每个线程都先把自己的写放入 store buffer，再从内存读对方变量。x86 的 TSO 模型允许 store-load 重排，因此这个结果在 x86 上也能出现；`seq_cst` 通过全局总序禁止它。x86 上 acquire/release 大多“免费”（普通 load 带 acquire、普通 store 带 release），`seq_cst` 的 store 则要 `xchg` 或 `mfence`；ARM/POWER 的弱内存序需要显式屏障，所以只在 x86 上测试过的无锁代码并不可靠。工程建议：**默认用 `seq_cst`，确认正确后再降级**；只有在性能证据充分、且能说明“哪些数据依赖这条同步边”时，才改成 `acq_rel`/`relaxed`。

<details>
<summary>数学推导（可选看）：happens-before 的传递闭包与 store buffering 的结果集合</summary>

**1. 三层关系。** 记同一线程内的先后关系为 $\text{sb}$（sequenced-before），跨线程的 release→acquire 配对为 $\text{sw}$（synchronizes-with）。happens-before 记为 $\text{hb}$，它是 $\text{sb}\cup\text{sw}$ 的传递闭包。例如：

$$
A \xrightarrow{\text{sb}} B \xrightarrow{\text{sw}} C \xrightarrow{\text{sb}} D
\quad\Longrightarrow\quad A \xrightarrow{\text{hb}} D
$$

若线程 1 写普通变量 `data`（$A$）、随后 `ready.store(true, release)`（$B$），线程 2 的 `ready.load(acquire)` 读到 `true`（$C$）、随后读 `data`（$D$），则 $A \xrightarrow{\text{hb}} D$，读 `data` 必然看到 42。若 `ready` 的操作都是 `relaxed`，则 $B$ 与 $C$ 之间没有 $\text{sw}$，链条断开，$A$ 与 $D$ 之间不存在 $\text{hb}$；此时对 `data` 的读与写之间若没有其他同步，就是数据竞争（未定义行为）；即使 `data` 本身也是原子变量，也允许读到旧值。

**2. Store buffering 的可能结果。** 设 `x`、`y` 是原子变量，初值均为 0：

- 线程 1：`x.store(1, relaxed); r1 = y.load(relaxed);`
- 线程 2：`y.store(1, relaxed); r2 = x.load(relaxed);`

在允许 store-load 重排的执行中，每个线程的读都可能发生在自己的写对其他线程可见之前，因此 $(r_1,r_2)$ 的四种组合 $(0,0),(0,1),(1,0),(1,1)$ 在 `relaxed` 下都可能出现。$(0,0)$ 对应的执行是：两个 store 都还在各自 store buffer，两个 load 都先读了旧值。这不是“读到了半个值”，而是**顺序没有被强制**。

若改为 `seq_cst`，所有 seq_cst 操作存在一个全局总序。$(0,0)$ 要求“线程 1 的 load 先于线程 2 的 store，线程 2 的 load 先于线程 1 的 store”，合起来与总序矛盾，因此被禁止。x86 的 TSO 允许 store 后接 load 的重排，所以 $(0,0)$ 在 x86 上实际可观测（需要用 `mfence`/`xchg` 才能禁止）；ARM/POWER 更弱，连 load-load、store-store 都可能重排。这里的“可能”取决于硬件与编译器，不是“每次都会发生”，所以这类 bug 用压力测试很难稳定复现，必须靠对 happens-before 的推理与 TSan/形式化工具。

**3. 为什么“计数器用 relaxed”是安全的。** `fetch_add(1, relaxed)` 是原子的读—改—写，所有增量按该原子对象的修改顺序串行化，不会丢失更新；由于最终只读 `counter` 本身、不发布其他数据，不需要跨线程顺序。若自增还要“发布此前写入的配置”，则需要 `release`；读取侧需要 `acquire`，否则配置的可见性没有保证。

</details>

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

两个线程各 push 5 万个节点，再从栈里弹出全部节点；所有值之和为 0 到 99999 的和，即 4,999,950,000，最终栈空。这个示例特意用预分配的 `pool` 且**节点出栈后不再复用**，所以不会触发 ABA；若把节点改为 `new`/`delete` 或在出栈后重新 `push`，ABA 与 use-after-free 都会出现——而且 TSan 不会报告 ABA，因为它本质是算法协议错误，不是数据竞争。工程上的解法有几类：给 head 加版本号做 **tagged pointer**（x86-64 可用 128 位 CAS，例如 `cmpxchg16b` 指令及借助编译器扩展/内建封装的实现，需 16 字节对齐）；用 **hazard pointer** 声明“我正在读哪个节点”，回收方等所有 hazard 清除后再释放；用 **epoch/RCU** 批量延迟回收；C++20 的 `std::atomic<std::shared_ptr<T>>` 则把引用计数纳入原子协议。无锁结构写对极难，业务里优先用有锁队列、`std::atomic` 计数或无锁环形缓冲；只有性能剖析证明锁是瓶颈时，才值得引入这些机制。

<details>
<summary>数学推导（可选看）：ABA 的交错推演与 CAS 成功条件</summary>

用 $H$ 表示共享的 `head`，初始链表为 $A \to B \to C$，记为 $(H=A, A.\text{next}=B, B.\text{next}=C)$。考虑两个线程的交错：

| 步骤 | 线程 1 | 线程 2 | 共享状态 |
| --- | --- | --- | --- |
| 1 | 读 `old = H`，得到 A；读 `old->next` 得 B | — | $H=A$ |
| 2 | — | `pop()`：CAS($H$, A, B) 成功 | $H=B$ |
| 3 | — | `pop()`：CAS($H$, B, C) 成功 | $H=C$ |
| 4 | — | `push(A)`：$A.\text{next}=C$，CAS($H$, C, A) 成功 | $H=A$，$A.\text{next}=C$ |
| 5 | CAS($H$, A, B)：当前 $H=A$，比较成功 → $H=B$ | — | $H=B$，但 B 已不在栈中 |

步骤 5 之后，`head` 指向已经出栈的节点 B（其内存可能已被释放），而真正的栈顶 C 被丢掉，形成“丢失节点 + 悬垂指针”。线程 1 的 CAS 语义只检查“$H$ 的当前值是否等于 A”，不检查 A 是否仍是同一个逻辑节点、也不检查中间发生过多少次修改。

**CAS 成功条件**：`compare_exchange_weak(expected, desired)` 在“当前值等于 expected”时写入 desired 并返回 true；否则把当前值写入 expected 并返回 false。ABA 说明这个“等于”是**值相等**，不是“版本相等”。若把 head 扩展为 $(ptr, tag)$ 的 128 位原子，每次修改把 tag 加一，那么步骤 4 之后 head 变为 $(A, tag+2)$，线程 1 读到的旧值是 $(A, tag)$，步骤 5 比较失败，必须重试，从而避免 ABA。代价是每次操作都要双字 CAS，且需要对齐与平台支持；hazard pointer 与 epoch 回收则从“内存何时能复用”入手，防止 A 的地址在读者仍持有引用时被复用。

**lock-free 与 wait-free**：lock-free 只保证“系统整体总在推进”（至少一个线程在有限步内完成操作），某个线程可能一直失败重试；wait-free 要求**每个**线程的操作都在有限步内完成，不受其他线程速度影响。Treiber 栈的 CAS 循环在竞争下可能重试任意多次，因此是 lock-free 而非 wait-free。高竞争下 CAS 重试本身会浪费 CPU，甚至比 mutex 更慢。

</details>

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
#include <iostream>
#include <thread>

int counter = 0;   // 非原子全局变量

void work() {
    for (int i = 0; i < 100000; ++i) ++counter;
}

int main() {
    std::thread t1(work), t2(work);
    t1.join();
    t2.join();
    std::cout << counter << '\n';
}
// 编译：g++ -std=c++20 -g -O1 -fsanitize=thread -pthread race.cpp -o race
```

预期报告（地址、线程号与行号随构建变化）：

```text
WARNING: ThreadSanitizer: data race (pid=27431)
  Write of size 4 at 0x7b0c00000000 by thread T2:
    #0 work() race.cpp:7 (race+0x…)
  Previous write of size 4 at 0x7b0c00000000 by thread T1:
    #0 work() race.cpp:7 (race+0x…)
  Location is global 'counter' of size 4 at 0x7b0c00000000 (race+0x…)
  Thread T2 (tid=27434, running) created by main thread at:
    #0 pthread_create …
    #1 std::thread::_M_start_thread …
    #2 main race.cpp:11 (race+0x…)
  Thread T1 (tid=27433, running) created by main thread at:
    #0 pthread_create …
    #1 std::thread::_M_start_thread …
    #2 main race.cpp:11 (race+0x…)
SUMMARY: ThreadSanitizer: data race race.cpp:7 in work()
```

把 `counter` 改成 `std::atomic<int>` 并用 `fetch_add(1, std::memory_order_relaxed)`，TSan 不再报告；若这里还存在“先读标志、再写数据”的发布关系，则要把 `relaxed` 换成 `release`/`acquire`，否则 TSan 也不会替你检查可见性顺序。TSan 的局限要认清：它只检查**实际执行到**的交错，低概率路径可能漏报；它检测的是语言层面的数据竞争，不是所有逻辑竞态；它不能与 ASan 同时开启（两套运行时冲突），且通常带来 5–15 倍性能开销与 5–10 倍内存开销。正确用法是在测试与 CI 中单独跑一组 TSan 构建，而不是把它当日常运行配置。`volatile` 不是同步原语：它只阻止编译器优化掉访问，不提供原子性与 happens-before，用它“修”竞争是错的。

TSan 报告怎么读：先看第一行是 `data race` 还是 `lock-order-inversion`（潜在死锁）；再找“当前访问”和“先前访问”两条栈，定位到具体源码行；`Location is global/stack/heap` 告诉你冲突对象在哪；最后看线程创建位置，确认是哪两个线程。若是 `heap-use-after-free` 类问题（TSan 只报竞争，不报内存错误），改用 ASan 构建复现；两者要分开跑。压力测试时用 `TSAN_OPTIONS=halt_on_error=1` 让首次报告立即失败，便于 CI 定位；再用循环多跑几轮扩大交错覆盖。

## 面试高频与速查

**Q：进程和线程的区别？什么时候用多进程、多线程、协程？**
A：进程有独立地址空间与资源，隔离好、崩溃不互相影响，但创建/切换/通信成本高；线程共享地址空间，通信方便、开销小，但一个线程踩内存会拖垮整个进程。CPU 密集多核并行常用多线程；需要强隔离或绕过 GIL/崩溃隔离时用多进程；大量 I/O 等待、高并发连接可考虑事件循环/协程。C++ 里没有标准协程调度器，C++20 协程是语言设施，生产上用 Asio/folly 等；面试答“场景 + 代价”，别只背定义。

**Q：`std::thread` 析构时为什么会 `terminate`？`join`、`detach`、`jthread` 怎么选？**
A：joinable 的 `thread` 析构时若未 `join`/`detach`，标准调用 `std::terminate`，因为无法决定是等它还是丢弃它。`join` 等线程结束并回收；`detach` 放任后台运行，之后无法等待、无法知道结束时间，容易访问悬垂对象。`jthread` 析构自动 `request_stop + join`，配合 `stop_token` 做协作取消。生产代码优先 RAII/jthread/线程池，避免 `detach`；必须后台运行时转移所有权并设计关停协议。

**Q：`lock_guard`、`unique_lock`、`scoped_lock`、`shared_lock` 的区别？**
A：`lock_guard` 构造加锁、析构解锁，简单临界区、不可移动；`unique_lock` 可延迟加锁、提前解锁、转移所有权，是 `condition_variable::wait` 所需；`scoped_lock`（C++17）一次锁多个 mutex，内部用死锁避免算法；`shared_lock` 配 `shared_mutex` 做读锁。`recursive_mutex` 允许同线程重入，但常是设计异味，优先重构。不要手动 `lock`/`unlock`，异常路径容易漏。

**Q：死锁的必要条件与排查方法？**
A：互斥、持有并等待、不可抢占、循环等待，破坏任一即可。工程上最实用是固定全局加锁顺序；多把锁用 `scoped_lock`/`std::lock`；尽量减少持锁时间；不在锁内做 I/O、回调、分配；用 `try_lock` 做降级。排查：卡死时用 `gdb -p` 看所有线程栈（`thread apply all bt`），找每个线程持有哪些锁、等哪把锁；`TSan` 能报告锁序反转；`helgrind` 可作备选；`perf`/`strace -e futex` 可辅助看阻塞热点。死锁往往在压力下才出现，必须在 CI 里做并发压力测试。

**Q：条件变量为什么必须用谓词？虚假唤醒与丢失唤醒分别怎么发生？**
A：`wait(lock, pred)` 等价 `while (!pred()) wait(lock);`，被唤醒后重新检查；虚假唤醒是运行时无故唤醒，单次 `if` 会放过。丢失唤醒是修改条件时没持锁，或在线程进入 `wait` 前就 `notify`；标准写法是持锁修改条件、释放锁后通知（锁内通知也合法，只是可能增加无效竞争）。多消费者用 `notify_one` 时，若唤醒的线程发现条件不满足又睡回去，可能有其他等待者错过通知——通常由谓词循环与正确持锁保证，必要时用 `notify_all`。关闭时用 `notify_all` 唤醒所有等待者，并用谓词退出。

**Q：`std::atomic` 和 `volatile` 有什么区别？`atomic` 能保证什么、不能保证什么？**
A：`volatile` 只要求编译器不优化掉访问（每次真的读写），不保证原子性、不建立 happens-before，不能用于线程同步；`atomic` 保证该对象的读写原子、有修改顺序、可指定内存序，并能建立同步。`atomic` 只保证“这个对象”的原子性，不自动保护它前后的普通数据；要发布其他数据，需要 release/acquire 或锁。`atomic<bool>` 的 `is_always_lock_free` 可查是否无锁；大对象可能退化为锁实现。

**Q：`memory_order` 有哪几种？release/acquire 什么时候够用？`relaxed` 什么时候安全？**
A：`relaxed` 只保证原子性与修改顺序；`acquire`（读）与 `release`（写）配对建立 synchronizes-with；`acq_rel` 用于读—改—写；`seq_cst` 额外提供全局总序；`consume` 已从 C++26 弃用。发布“数据 + 标志”时用 release 写标志、acquire 读标志；纯计数用 relaxed；需要多个原子变量在所有线程中看到同一顺序时用 seq_cst。不确定时先用 seq_cst，验证正确后再按性能证据降级。

**Q：什么是 happens-before？data race 和 race condition 的区別？**
A：同一线程内的 sequenced-before 加上跨线程 release/acquire 的 synchronizes-with，取传递闭包就是 happens-before；它决定一个写是否对另一个读可见。data race 是语言层面的未定义行为：两个线程并发访问同一内存位置、至少一个写、且没有 happens-before；race condition 是逻辑结果依赖交错，即使无数据竞争也可能算错（如检查余额与扣款分离）。锁消除 data race，但不自动消除 race condition。TSan 查前者，不查后者。

**Q：什么是 ABA？为什么 TSan 抓不到？无锁一定比锁快吗？**
A：ABA 是 CAS 的“值相等但中间被改过又改回”问题：head 从 A 弹出、又被压回同一地址，CAS 只看地址便成功，导致丢失节点/悬垂指针。TSan 只检测数据竞争，ABA 是算法协议错误，不会报；需用 ASan 查悬垂，或靠设计（tagged pointer、hazard pointer、epoch 回收、不回收）避免。无锁不一定更快：高竞争下 CAS 重试、缓存行争抢、回收协议成本都可能超过 mutex；只有 profile 证明锁是瓶颈，且团队能验证无锁正确性时才值得。lock-free 不是 wait-free，某个线程可能长期重试。

**Q：TSan 能查什么、不能查什么？在 CI 里怎么用？**
A：TSan 查运行时实际执行到的 data race、锁序反转等，能识别 atomic/mutex/cv；不查未初始化读（用 Valgrind/MSan）、内存越界（用 ASan）、逻辑竞态、低概率路径。不能与 ASan 同链接；有 5–15 倍 CPU/5–10 倍内存开销，适合单独的 CI job 与压力测试，不适合日常运行。CI 里建 TSan 构建、用 `halt_on_error=1`、多跑几轮；ASan/UBSan 另建一组；发布前两者都要过。

**一句话记住**：

- 可 join 的 `thread` 析构会 `terminate`；用 `jthread` 或 RAII，别裸 `detach`。
- 锁保护“不变量”，不是保护“检查—修改”之间的空隙；锁内不做 I/O 与回调。
- 条件变量必须配谓词；持锁改条件、锁外通知；关停用 `notify_all`。
- `atomic` 只保证原子性；跨线程可见性靠 release/acquire 或 seq_cst，`volatile` 不参与同步。
- 无锁先别写；先有锁正确，再 profile；TSan 抓竞争不抓逻辑，也不能和 ASan 同开。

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
| 线程序列化运行正常，换到 ARM 或开 `-O3` 后偶发错误 | 代码依赖 x86 的强内存序或编译器未重排的假设 | 按内存模型补齐 release/acquire 或 seq_cst；在目标架构上用 TSan/压力测试；不要只看 x86 |
| 线程池析构偶发卡死或崩溃 | worker 仍访问队列/mutex 时成员已析构；或在 worker 内 join 自己；析构期间仍有 `submit` | 先置停止标志并 `notify_all`，在销毁队列前 join；析构函数声明与成员顺序保证依赖后销毁；接口约定析构期间不 `submit`；禁止 worker 内 join 自己 |
| `condition_variable` 用 `notify_one` 唤醒多个等待者之一，结果其他等待者永久睡眠 | 被唤醒者的谓词不满足又睡回去，而真正的目标等待者没被选中；或关闭时用了 `notify_one` | 关闭/状态剧变用 `notify_all`；确保谓词覆盖所有等待条件；必要时用多个条件变量；压测复现 |
| 线程数开得比核数多很多，CPU 打满但吞吐不涨 | 过度订阅导致上下文切换、缓存抖动与锁争抢 | 用 `hardware_concurrency` 附近的值；线程池限流；压测看上下文切换与锁等待；I/O 密集可适当多开但要测 |

### 排错命令与定位步骤

1. **TSan 复现数据竞争**：单独建 TSan 构建，`-g -O1 -pthread`；程序本身要覆盖并发路径。首次报告就失败便于 CI 定位；用循环多跑几轮提高交错覆盖。阅读顺序：报告类型 → 当前访问栈 → 先前访问栈 → 变量位置 → 线程创建栈。

```bash
g++ -std=c++20 -g -O1 -fsanitize=thread -pthread race.cpp -o race
TSAN_OPTIONS="halt_on_error=1" ./race
for i in $(seq 1 50); do ./race >/dev/null 2>&1 || { echo "fail at $i"; break; }; done
```

2. **gdb 看卡死/崩溃现场**：进程卡死时先看每个线程在等什么锁；用 `thread apply all bt` 拿到全部栈，`frame N` + `info locals` 看上下文。若是 `terminate`，通常能在栈顶看到 `std::thread::~thread`，说明某个路径漏了 join。附加 gdb 会让进程暂停，生产环境慎用，优先在复现环境抓。

```bash
pid=$(pgrep -n server)                 # 找到进程；或 ps -ef | grep server
ps -L -p "$pid" -o pid,tid,stat,pcpu,comm | head -20   # 看各线程状态与 CPU
gdb -batch -ex 'thread apply all bt' -p "$pid" 2>/dev/null | head -100
# 对 core 文件：gdb ./server core -batch -ex 'thread apply all bt'
```

3. **看锁竞争与上下文切换**：`perf stat` 的 `context-switches`、`cpu-migrations`、`cycles`、`instructions` 能反映“线程多但有效工作少”；`strace -f -c -e trace=futex` 统计 futex 调用次数，锁竞争重时数量明显偏高；`perf record -g` 看热点是否落在 `pthread_mutex_lock`/`futex`/条件变量等待上。注意 `perf` 需要权限，容器/云主机可能受限。

```bash
perf stat -e context-switches,cpu-migrations,cycles,instructions,cache-misses ./server
strace -f -c -e trace=futex ./server          # 线程多时加 -f 跟踪子线程
perf record -g -F 99 ./server && perf report --stdio --no-children | head -40
```

4. **TSan 不可用时用 Helgrind/DRD**：某些平台（如部分 macOS/旧工具链）TSan 支持不完整；Valgrind 的 `helgrind` 能检测数据竞争与锁序问题，但慢很多且误报率更高。只把它当备选，不要替代 TSan。`valgrind --tool=drd` 是另一条路线。同时用 ASan 单独构建查 UAF：无锁结构出问题时，ASan 往往先抓到悬垂访问。

```bash
valgrind --tool=helgrind ./race 2>&1 | head -60
g++ -std=c++20 -g -O1 -fsanitize=address,undefined -pthread race.cpp -o race_asan
./race_asan
```

5. **验证硬件/调度假设**：把线程绑到固定核、限制核数，观察是否复现；对比单核与多核、x86 与 ARM（如有条件）的结果。`perf c2c` 可用于排查伪共享（需要系统 perf 支持 c2c）；如果没有，就用 `alignas(64)` 做对照实验并看耗时变化。不要只凭“我这台机器上没复现”下结论。

```bash
nproc
taskset -c 0,1 ./race          # 限定在 2 个核上，改变交错
perf c2c record -- ./server && perf c2c report --stdio | head -50   # 若系统支持 c2c
```

### 工程实践建议

- **能不做共享就不做共享**：优先消息传递、线程本地存储、分片（每个线程/每个 key 一段）、不可变数据；共享状态越少，锁与内存序问题越少。
- **锁的设计先于实现**：写清“锁保护哪个不变量、持锁期间允许做什么、加锁顺序”；临界区只做内存操作，不在锁内做 I/O、日志、回调、`operator new` 或 `std::cout`。
- **用 RAII 管理线程与锁**：`jthread`、`lock_guard`、`unique_lock`、`scoped_lock`；线程池封装关停协议；析构顺序保证 worker 先退出、共享数据后销毁。
- **条件变量统一模板**：持锁改状态、谓词等待、锁外通知、关闭 `notify_all`；有界队列同时管理“不满”和“不空”两个条件；关闭时明确“先排空还是立即丢弃”。
- **原子变量少而精**：计数用 `relaxed`；发布数据用 release/acquire；复杂状态优先锁或消息队列；不要用 `volatile`、`memory_order_consume`（C++26 弃用）或“加个屏障应该就好了”。
- **把并发测试放进 CI**：ASan/UBSan 一组、TSan 一组、压力循环与关停测试；锁序与关停路径要专门写用例；无锁代码额外做随机化压力与 ASan 检查。
- **性能优化要有证据**：先用 `perf`/`strace` 确认瓶颈是锁竞争、伪共享、上下文切换还是内存分配；无锁只作为“证明有收益”后的选择，并保留有锁实现作为对照与回退。

## 实战小任务

**目标（约 20–30 分钟）**：实现一个有界阻塞队列（容量固定、满时阻塞生产者、空时阻塞消费者），支持 `close()` 优雅关停；用 3 个生产者、2 个消费者并发跑，再用 TSan 验证没有数据竞争。完成后你应能说清“两个条件变量 + 关闭标志”的配合，以及为什么关停时必须 `notify_all`。

**步骤**：

1. 定义 `BoundedQueue<T>`：`std::deque<T>` 存数据，`mutex` + `not_empty` + `not_full` 两个条件变量，`closed_` 标志。
2. `push`：等 `closed_ || 队列未满`；若已关闭返回 `false`；入队后 `not_empty.notify_one()`。`pop`：等 `closed_ || 队列非空`；若空返回 `std::nullopt`；否则取出并 `not_full.notify_one()`。
3. `close()`：持锁置 `closed_ = true`，然后 `notify_all()` 唤醒两个条件变量上的所有等待者。
4. 写 `main`：启动生产者与消费者，等生产者结束再 `close()`，等消费者排空退出；验证 `produced` 与 `sum`。
5. 用 TSan 构建并循环运行；再用 ASan 构建跑一遍；思考如果容量设为 1、或消费者数量多于生产者，会发生什么。

```cpp
#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>
#include <vector>

template <class T>
class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : cap_(capacity) {}

    // 队列满时阻塞；关闭后返回 false，不再接受新元素
    bool push(T value) {
        std::unique_lock<std::mutex> lk(m_);
        not_full_.wait(lk, [this] { return closed_ || q_.size() < cap_; });
        if (closed_) return false;
        q_.push_back(std::move(value));
        not_empty_.notify_one();
        return true;
    }

    // 队列空时阻塞；关闭且已排空时返回 nullopt
    std::optional<T> pop() {
        std::unique_lock<std::mutex> lk(m_);
        not_empty_.wait(lk, [this] { return closed_ || !q_.empty(); });
        if (q_.empty()) return std::nullopt;   // 已关闭且排空
        T value = std::move(q_.front());
        q_.pop_front();
        not_full_.notify_one();
        return value;
    }

    void close() {
        {
            std::lock_guard<std::mutex> lk(m_);
            closed_ = true;
        }
        not_empty_.notify_all();
        not_full_.notify_all();
    }

private:
    std::size_t cap_;
    std::deque<T> q_;
    bool closed_ = false;
    std::mutex m_;
    std::condition_variable not_empty_;
    std::condition_variable not_full_;
};

int main() {
    BoundedQueue<int> q(4);                 // 容量 4，满时生产者阻塞
    std::atomic<long long> sum{0};
    std::atomic<int> produced{0};
    constexpr int P = 3, C = 2, N = 200;

    std::vector<std::jthread> producers;
    for (int p = 0; p < P; ++p) {
        producers.emplace_back([&, p] {
            for (int i = 0; i < N; ++i) {
                int v = p * N + i;
                if (!q.push(v)) return;      // 已关闭：放弃剩余生产
                produced.fetch_add(1, std::memory_order_relaxed);
            }
        });
    }
    std::vector<std::jthread> consumers;
    for (int c = 0; c < C; ++c) {
        consumers.emplace_back([&] {
            while (auto v = q.pop())
                sum.fetch_add(*v, std::memory_order_relaxed);
        });
    }

    for (auto& t : producers) t.join();      // 生产者全部结束后再关闭
    q.close();
    for (auto& t : consumers) t.join();      // 消费者排空队列后退出

    std::cout << "produced=" << produced.load()
              << " sum=" << sum.load() << '\n';
}
```

编译并运行：

```bash
# 1) TSan：并发正确性主检查
g++ -std=c++20 -g -O1 -fsanitize=thread -pthread bq.cpp -o bq_tsan
./bq_tsan
for i in $(seq 1 50); do ./bq_tsan >/dev/null || { echo "fail at $i"; break; }; done

# 2) ASan/UBSan：查内存与 UB（与 TSan 分开构建）
g++ -std=c++20 -g -O1 -fsanitize=address,undefined -pthread bq.cpp -o bq_asan
./bq_asan
```

预期输出（两种构建一致）：

```text
produced=600 sum=179700
```

其中 600 = 3 × 200，总和 179700 是 0 到 599 的和；输出的顺序确定，因为只在 join 后打印一次。TSan 50 轮均无 `WARNING: ThreadSanitizer`，ASan 无报告。

**验收标准**：

- [ ] `produced=600 sum=179700` 稳定输出；TSan 连续 50 次运行无数据竞争报告；ASan/UBSan 无报告。
- [ ] 队列满时生产者确实阻塞（可通过把容量改成 1、打印短暂等待来观察），消费者取走元素后生产者继续；队列空时消费者阻塞，不会忙等烧 CPU。
- [ ] `close()` 后：等待中的生产者返回 `false`，等待中的消费者在排空后返回 `std::nullopt` 并退出；不会丢已入队元素，也不会永久阻塞。
- [ ] 用 TSan 报告格式说明：为什么 `q_`/`closed_` 的访问都在 `m_` 保护下、为什么 `notify_all` 在关闭时是必要的。
- [ ] 能说出一个潜在改进点（如：支持超时 `wait_for`、`push` 返回是否成功的原因、容量为 0 的处理）。

**可选扩展**：

- 增加 `try_push`/`try_pop`（非阻塞版本）与 `push_for`/`pop_for`（超时版本）；思考超时返回时如何区分“关闭”和“超时”。
- 把 `std::jthread` 的 `stop_token` 接入生产者循环，让 `close()` 也能协作取消正在生产的任务；比较两种取消方式的适用场景。
- 实现一个简单线程池，用这个有界队列做任务队列；对比“拒绝策略（抛异常/阻塞/丢弃最旧）”对尾延迟的影响。
- 把容量改成 1 与 64，用 `perf stat -e context-switches` 和 `strace -f -c -e trace=futex` 对比阻塞次数与吞吐，写下你的观察。

## 本章小结

- `std::thread` 是句柄而非线程本身，joinable 对象析构不 join 会 `terminate`；`join` 等待、`detach` 放任，二者只能做一次；`jthread` 析构自动请求停止并 join，`stop_token` 提供协作取消。
- 互斥锁消除数据竞争，但不会自动消除竞态条件；`lock_guard` 管简单临界区，`unique_lock` 配条件变量，`scoped_lock` 多锁防死锁；固定加锁顺序或 `std::lock` 破坏循环等待，别在锁内调用不可控代码。
- `condition_variable` 必须配 mutex 与谓词，`wait(lock, pred)` 同时处理虚假唤醒与条件检查；线程池 = 任务队列 + worker + 停止标志，`packaged_task`/`promise`/`future` 负责结果与异常传递；`async` 的 `future` 析构可能阻塞。
- 原子性不等于可见性：`release` 写与 `acquire` 读建立 synchronizes-with，进而形成 happens-before；`relaxed` 只保证原子性，适合计数；`seq_cst` 提供全局总序但代价更高；store buffering 说明弱内存序下“先写后读”可被重排。
- Treiber 无锁栈用 CAS 维护 head，是 lock-free 而非 wait-free；ABA 源于“地址复用 + 只比较值”，需 tagged pointer、hazard pointer 或 epoch 回收解决；无锁代码正确性极难，优先有锁方案与性能证据。
- TSan 用运行期记录发现数据竞争与锁序问题，需单独构建、不能与 ASan 合用；它不替代对 happens-before 的推理，也不会报告所有逻辑竞态。先用有锁 + 条件变量 + atomic 计数把功能做对，再用 TSan 与压力测试验证，最后才谈优化。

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

修法二：必须后台运行时，把数据所有权移入线程，例如 `auto p = std::make_shared<std::string>("hello"); std::thread([p]{ std::cout << *p << '\n'; }).detach();`，并接受“无法等待、进程退出可能截断”的语义。通常应优先 `join`/`jthread`，只有在生命周期与关停策略都明确时才 `detach`。思路要点：**捕获方式就是生命周期契约；`detach` 等于放弃等待，就必须放弃对栈对象的引用。**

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

`wait(lk, pred)` 等价于 `while (!pred()) wait(lk);`，虚假唤醒时谓词仍为假就继续睡。若队列有容量上限，还需第二个条件变量 `not_full`，`produce` 在满时等待、`consume` 在取走后 `notify_one`；关闭时用 `notify_all` 唤醒所有等待者，并用带谓词的 `wait_for` 配合停止标志。锁内 `notify_one` 本身合法，但会增加“被唤醒线程抢不到锁”的调度开销，释放锁后再通知更常见。思路要点：**谓词是防虚假唤醒的，持锁改状态是防丢失唤醒的，二者缺一不可。**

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

`volatile` 只告诉编译器“每次都真的读写内存、不要缓存到寄存器”，它不提供原子性（读—改—写仍可能被打断），也不建立任何 happens-before；C++ 的 `volatile` 不是线程同步工具。若计数器只是统计，用 `atomic` 的 `relaxed` 即可；若自增代表“发布其他数据”，则要在前后加入 `release`/`acquire` 或改用锁。思路要点：**`volatile` 解决的是“编译器优化”，`atomic` 解决的是“并发语义”；两者不是同一层的东西。**

</details>

**练习 4（无锁栈与性能取舍）**：8 个线程各执行 100 万次自增，比较“所有线程共享一个 `atomic<int>`”与“每线程一个按 64 字节对齐的计数器，最后求和”两种方案，说明哪一种更快、为什么；再说明为什么无锁栈通常不满足 wait-free，以及什么情况下应当放弃无锁改用 mutex。

<details>
<summary>参考答案与解题思路</summary>

共享一个 `atomic<int>` 时，8 个线程的 `fetch_add` 都落在一个缓存行上；每次原子 RMW 需要独占该缓存行，核心之间不断把缓存行“抢来抢去”（cache-line bouncing / 伪共享），吞吐被串行化。总自增量固定为 800 万次，但每次操作的有效延迟被核间一致性协议放大，线程越多越明显。每线程一个 `alignas(64) std::atomic<long long>` 计数器时，各线程写各自缓存行，无核间争抢，最后把 8 个值相加；总工作量相同，吞吐通常高出一个量级（具体倍数取决于核数、NUMA 与实现，应在目标机器上实测）。注意只有“每次自增都要全局可见的单一计数”才必须共享；若只需要最终总数，分片计数是标准优化。

无锁栈不满足 wait-free，因为 `push`/`pop` 的 CAS 在竞争下可能反复失败，线程要重试任意多次才能完成一次操作；它只保证系统整体在推进（lock-free）。若某个线程被调度器挂起并持有“旧 head”，其他线程仍可推进，所以不是 wait-free。放弃无锁的情形：竞争激烈导致 CAS 重试成本超过 mutex；需要复杂的 ABA/回收协议而团队难以验证；业务对尾部延迟有硬性上界（可考虑有界队列 + 批处理）；或剖析显示锁不是瓶颈。工程上先用简单正确的有锁结构，再用 `perf`/benchmark 证明临界区是热点，才值得换成无锁，并用 TSan + 压力测试验证。思路要点：**无锁优化的是“线程被挂起时不阻塞别人”，不是“无竞争时一定更快”；先看争抢程度，再选方案。**

</details>
