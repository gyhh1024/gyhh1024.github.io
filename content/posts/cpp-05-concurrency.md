---
category: 编程开发实战
date: 2026-11-07
draft: false
series: cpp
series_order: 5
series_title: 现代 C++ 教程
tags: [C++, 现代C++]
title: C++ 05 · 并发编程
---

## 本篇你要学会

- 说清 `std::thread` 从构造到析构的生命周期，知道 join 与 detach 各自的风险
- 用 mutex 配合 lock_guard、unique_lock 保护共享数据，识别常见的死锁写法
- 独立写出基于 condition_variable 的生产者消费者程序
- 用 async、future、promise 传递任务结果，理解 atomic 与几种内存序的直观含义
- 会用 ThreadSanitizer 复现并修复数据竞争

## 并发为什么棘手

上一章我们用 lambda 配合 STL 算法，把"做什么"和"怎么做"分开。这一章，lambda 还会继续出场，只不过它要变成线程的入口函数。C++11 之前标准库没有线程，只能调用平台 API；C++11 把线程、互斥量、条件变量、原子类型收进标准库，一份代码可以编译到各个平台。

并发程序的难点不在开线程，而在共享状态（shared state）。两个线程同时读一个变量没有问题，但只要有一个线程在写、另一个线程在读或写，并且中间没有任何同步，就构成数据竞争（data race）。数据竞争在 C++ 标准里直接属于未定义行为（undefined behavior），结果可能随运行、编译器和优化等级而变。因此并发代码的正确性要靠规则和工具保证，不能靠"跑一遍看看结果对不对"。

## std::thread 的生命周期

`std::thread` 对象构造时线程就开始运行，对象本身只是一个句柄。句柄销毁之前，你必须明确表态：要么 join 等它结束，要么 detach 让它独立运行。如果两件事都没做，析构函数会调用 `std::terminate` 直接终止程序，避免线程还在运行、资源却已销毁。

join 是阻塞调用，调用者会一直等到目标线程执行完毕。多个线程可以放进 vector 里统一 join：

```cpp
#include <iostream>
#include <thread>
#include <vector>

void worker(int id) {
    std::cout << "线程 " << id << " 正在工作\n";
}

int main() {
    std::vector<std::thread> pool;
    for (int i = 0; i < 4; ++i)
        pool.emplace_back(worker, i);   // 构造即启动，参数按值拷贝
    for (auto& t : pool)
        if (t.joinable()) t.join();     // 不 join 就会在析构时 terminate
    std::cout << "全部结束\n";
}
```

有三个细节值得记住。第一，传给线程函数的参数会被拷贝或移动进线程内部的存储，再按值传递；想传引用必须用 `std::ref`，并且自己保证对象活到线程结束。第二，detach 之后的线程无法再等待、也无法取消，它可能在 main 返回后继续运行，访问已经析构的局部变量。第三，C++20 的 `std::jthread` 会在析构时自动 join，还能协作取消；能用 C++20 就优先用它。

## 互斥量与锁

把计数器交给两个线程各加十万次，如果只写 `++counter`，结果几乎一定小于二十万，因为"读—改—写"不是一步完成的。互斥量（mutex）的作用是把这段临界区（critical section）变成同一时刻只有一个线程能进入。

```cpp
#include <iostream>
#include <mutex>
#include <thread>

std::mutex mtx;
int counter = 0;

void add() {
    for (int i = 0; i < 100000; ++i) {
        std::lock_guard<std::mutex> lock(mtx);  // 构造时加锁，析构时解锁
        ++counter;
    }
}

int main() {
    std::thread a(add), b(add);
    a.join();
    b.join();
    std::cout << counter << "\n";               // 稳定输出 200000
}
```

`lock_guard` 是上一章 RAII 思想的直接应用：它没有解锁接口，出了作用域才释放锁，所以不会忘记解锁，也不会因为异常提前返回而把锁留在手里。`unique_lock` 更灵活，可以中途 `unlock()`、`lock()`，还能延迟加锁，代价是稍重一些；它也是条件变量的必需搭档。C++17 的 `std::scoped_lock` 可以一次锁定多个互斥量，内部用避免死锁的算法，需要同时锁两把锁时优先用它。

死锁（deadlock）的经典写法是：线程 A 先锁 m1 再锁 m2，线程 B 先锁 m2 再锁 m1，双方各持一把、互等对方。除统一加锁顺序外，用 `scoped_lock(m1, m2)` 最省事。还要警惕"持锁期间做慢事"：在锁里做 I/O、睡眠、调用未知回调，都会放大等待时间。

## 条件变量：生产者消费者

线程之间还需要"等某个条件成立再继续"。条件变量（condition variable）负责等待与唤醒，互斥量负责保护条件本身。下面是一份单生产者、双消费者的完整示例，队列空时消费者睡下，生产者放入数据后唤醒它：

```cpp
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <queue>
#include <thread>

std::mutex mtx;
std::condition_variable cv;
std::queue<int> q;
bool done = false;

void producer() {
    for (int i = 0; i < 5; ++i) {
        {
            std::lock_guard<std::mutex> lock(mtx);
            q.push(i);
        }
        cv.notify_one();                       // 先解锁，再通知
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    {
        std::lock_guard<std::mutex> lock(mtx);
        done = true;
    }
    cv.notify_all();                           // 叫醒所有等待者收尾
}

void consumer() {
    while (true) {
        std::unique_lock<std::mutex> lock(mtx);
        cv.wait(lock, [] { return !q.empty() || done; });  // 带谓词的等待
        if (q.empty()) break;                  // done 且队列为空，退出
        int v = q.front();
        q.pop();
        lock.unlock();                         // 拿到数据后尽早放锁
        std::cout << "消费 " << v << "\n";
    }
}

int main() {
    std::thread p(producer);
    std::thread c1(consumer), c2(consumer);
    p.join();
    c1.join();
    c2.join();
}
```

`wait` 必须接收一个 `unique_lock`：它会在睡眠前解锁，被唤醒后重新加锁，这期间别的线程才能改条件。`wait` 不带谓词时可能虚假唤醒（spurious wakeup），即没人调用 notify 也会返回，所以要么写 `while (!条件) cv.wait(lock);`，要么像上面那样直接传谓词，标准库会替你循环检查。通知要在解锁之后发出，否则被唤醒的线程会立刻又卡在锁上。最后的 `done` 标志和 `notify_all` 也不能省，否则生产者退出后，消费者会永远睡在 wait 里。

## async、future 与 promise

如果只关心"算完把结果给我"、不想手动管理线程，`std::async` 更合适。它返回一个 future，调用 `get()` 会阻塞到结果就绪，并且只能取一次；任务里抛出的异常会被保存下来，在 `get()` 时重新抛出。`std::promise` 是显式的结果通道，可以交给任意线程，由对方 `set_value` 交付结果。

```cpp
#include <future>
#include <iostream>
#include <stdexcept>

int compute(int n) {
    if (n < 0) throw std::runtime_error("负数");
    return n * n;
}

int main() {
    auto f1 = std::async(std::launch::async, compute, 7);
    auto f2 = std::async(std::launch::async, compute, -1);

    std::cout << "结果: " << f1.get() << "\n";  // 阻塞等待
    try {
        f2.get();                                // 异常在这里重新抛出
    } catch (const std::exception& e) {
        std::cout << "捕获: " << e.what() << "\n";
    }

    std::promise<int> p;
    std::future<int> f = p.get_future();
    std::thread t([&p] { p.set_value(42); });    // 另一线程交付结果
    std::cout << "promise: " << f.get() << "\n";
    t.join();
}
```

注意 `std::launch::async` 必须写明。不指定策略时标准允许推迟执行，future 的析构还可能阻塞到任务结束。future 不可拷贝、只能移动，需要多个消费者读同一结果时改用 `shared_future`。

## atomic 与内存序

互斥量的开销不低。如果只是对一个整数做计数，用原子类型（atomic）就够了：`std::atomic<int>` 的 `fetch_add` 和自增都是原子的，不会被别的线程打断。

```cpp
#include <atomic>
#include <iostream>
#include <thread>

std::atomic<int> counter{0};

int main() {
    std::thread a([] {
        for (int i = 0; i < 100000; ++i)
            counter.fetch_add(1, std::memory_order_relaxed);
    });
    std::thread b([] {
        for (int i = 0; i < 100000; ++i)
            counter.fetch_add(1, std::memory_order_relaxed);
    });
    a.join();
    b.join();
    std::cout << counter.load() << "\n";        // 200000
}
```

原子操作除了原子性，还有"顺序"问题，这就是内存序（memory order）参数要回答的。`memory_order_relaxed` 只保证这一条操作本身不可分割、读到的是某个合法值，不保证它和别的变量的读写之间的先后；单纯计数用它最快。`memory_order_release` 配合 `memory_order_acquire` 构成发布—订阅关系：线程 A 先把数据写好，再 `release` 地写一个标志；线程 B 用 `acquire` 读到这个标志为真，就能保证看到 A 在写标志之前的所有写入。`memory_order_acq_rel` 用于读改写，兼具两边效果；默认的 `memory_order_seq_cst` 最严格，拿不准时先用它。

例如 `data` 是普通 `std::string`，`ready` 是 `std::atomic<bool>`：线程一先写 `data`，再用 `release` 写 `ready`；线程二用 `acquire` 读到 `ready` 为 true 后再读 `data` 就是安全的。如果两边都换成 `relaxed`，即便读到 true，也可能看到空的 `data`，因为普通变量和原子变量之间没有建立顺序。

## 用 TSan 抓数据竞争

规则讲得再多，也不如工具直接指出冲突的地址。ThreadSanitizer（TSan）随 GCC 和 Clang 提供，编译时加上 `-fsanitize=thread -g` 并链接线程库即可：`g++ -std=c++20 -g -O1 -fsanitize=thread main.cpp -o main -pthread`。运行后它会报告两个线程在同一内存上的读写、调用栈以及冲突发生的先后关系。TSan 与 AddressSanitizer 不能同时开启，要分两次编译；它依赖实际发生过的交错，没覆盖到的路径不会报，所以没报不等于没问题。

## 常见的坑

- 忘记 join 或 detach：`std::thread` 析构时调用 `std::terminate`，程序直接崩溃。
- detach 后访问局部变量：线程持有引用或指针，函数返回后对象已销毁，表现为随机崩溃或读到垃圾值。
- 条件变量 wait 不带谓词：虚假唤醒让线程在条件不成立时继续执行，可能 pop 空队列或读到非法下标。
- 持锁时调用可能阻塞的函数：日志、网络、回调里再取同一把锁，轻则变慢，重则死锁。
- 用 relaxed 做发布—订阅：原子变量本身没问题，但被它"保护"的普通变量缺少同步，依然构成数据竞争。
- 认为容器操作"看起来原子"：`push_back`、`find` 都不是原子的，多线程访问同一个容器必须整体加锁。

## 小结

- 线程对象必须显式 join 或 detach；C++20 的 jthread 让 join 自动化，并支持协作取消。
- 互斥量保护临界区，lock_guard 负责自动解锁，scoped_lock 一次锁多把更安全。
- 条件变量要配合 unique_lock、谓词和通知后的解锁使用，并设置退出条件。
- async/future 适合作业式任务，promise 适合显式传递结果，异常会随 future 一起传递。
- atomic 只保证单条操作的原子性，跨变量顺序要靠 acquire/release；TSan 是定位数据竞争的首选工具。

## 动手练习

- 把上面的计数器改成四个线程各加五十万次，分别用 mutex 和 atomic 实现并比较耗时。提示：每轮加锁开销很大，可以先在局部累加、最后一次性加回共享变量。
- 实现一个有界队列（队列满时生产者等待），支持两个生产者和两个消费者。提示：除了 `not_empty` 再加一个 `not_full`，并区分"没有更多数据"和"队列为空"。
- 故意写一个无锁计数器，用 TSan 编译运行，观察报告中的冲突位置并修复。提示：报告会给出线程的创建栈和访问栈，对照行号即可定位。

下一章我们跳出语言本身，看看一个真实的 C++ 工程如何组织：用 CMake 拆分目录、接入 GoogleTest 和第三方库，用 sanitizer 和性能剖析工具守住质量底线。
