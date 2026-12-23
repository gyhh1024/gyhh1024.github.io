---
category: 编程开发实战
date: 2026-11-04
draft: false
series: cpp
series_order: 2
series_title: 现代 C++ 教程
tags: [C++, 现代C++]
title: C++ 02 · RAII 与智能指针
---

## 本篇你要学会

- 复述内存、文件、锁三类资源的典型泄漏场景，说出它们的共同根源
- 一句话讲清 RAII：把资源生命周期绑定到栈对象的生命周期上
- 正确选择 unique_ptr、shared_ptr、weak_ptr 三种所有权模型
- 亲手实现一个 RAII 文件守卫类，理解智能指针的底层逻辑
- 说清 make_shared 相比 shared_ptr<T>(new T) 的差异

## 资源泄漏：三个熟悉的翻车现场

上一章我们搭好了工具链，并说好"资源控制权在自己手里"。这一章先回答由此而来的第一个问题：手里的资源怎么保证被释放。先看一个"看起来没问题"的函数：

```cpp
#include <iostream>

bool load_config(bool corrupted) {
    auto* data = new int[1000];               // 1. 申请资源
    for (int i = 0; i < 1000; ++i) data[i] = i;
    if (corrupted) {
        std::cout << "数据损坏，提前返回\n";
        return false;                         // 2. 提前返回，跳过了 delete
    }
    delete[] data;                            // 3. 只有"正常路径"才释放
    return true;
}

int main() {
    load_config(true);    // 每调用一次，就永久丢一块内存
    load_config(false);   // 正常路径不泄漏，但这条规则只存在于你的脑子里
}
```

它的 bug 不在语法而在结构：释放动作依赖"程序员记得"，而不是"语言保证"。换三张皮还是同一个 bug：

- 内存：new 之后提前 return、continue，或中途抛异常，delete 被跳过；
- 文件：fopen 之后忘了 fclose，缓冲区没刷新，数据迟迟没有落盘，进程占用的句柄越来越多；
- 锁：lock() 之后临界区里抛了异常，unlock() 永远轮不到，其他线程集体卡死。

三类资源的共同点是"获取与释放必须严格配对"，而手动配对在异常与提前返回面前不堪一击。

### RAII：让析构函数替你干活

RAII（Resource Acquisition Is Initialization，资源获取即初始化）只有一句话：把资源包进对象——构造函数里获取，析构函数（Destructor）里释放。C++ 对栈对象有一条铁律：离开作用域时析构函数一定被调用，无论正常返回、提前返回，还是异常展开（Stack Unwinding）。于是"正确释放"不再依赖记性，而是依赖语言规则本身。

标准库的容器就是 RAII 的模范生：vector 析构时自动释放内部数组。上一章我们敢把 vector 到处传值，靠的正是它。

## 智能指针三件套

### unique_ptr：独占所有权

std::unique_ptr（C++11）表达"这个资源归我独有"：同一时刻只有一个指针持有资源，不可拷贝、只能移动，离开作用域自动调用 delete。它的大小等于裸指针，默认删除器下零运行时开销，应当是默认选项。配合 C++14 引入的 std::make_unique 创建：

```cpp
#include <iostream>
#include <memory>
#include <string>

struct Song {
    std::string title;
    explicit Song(std::string t) : title(std::move(t)) {
        std::cout << "构造: " << title << '\n';
    }
    ~Song() { std::cout << "析构: " << title << '\n'; }
};

int main() {
    auto a = std::make_unique<Song>("晴天");   // 独占所有权
    auto b = std::make_unique<Song>("稻香");
    // auto c(a);                     // 编译错误：unique_ptr 禁止拷贝
    auto c = std::move(a);            // 所有权从 a 转移到 c，a 变为空
    if (!a) std::cout << "a 已交出所有权\n";

    b = std::move(c);                 // 移动赋值：b 原来的《稻香》先析构
}   // 作用域结束，幸存的 unique_ptr 自动释放
```

运行输出依次是：两行构造日志、"a 已交出所有权"、移动赋值处析构《稻香》、main 结束时析构《晴天》——每块资源恰好一次 delete，全程由析构函数完成。

### shared_ptr 与 weak_ptr：共享与观察

std::shared_ptr 用引用计数（Reference Counting）实现共享所有权：拷贝时计数加一、析构时减一，归零才释放资源；计数本身用原子操作实现，多线程增减计数是安全的。但当两个对象互相持有 shared_ptr 时，计数永远无法归零，这就是循环引用（Circular Reference）：

```cpp
#include <iostream>
#include <memory>
#include <string>

struct Owner {
    std::string name;
    std::shared_ptr<Owner> next;   // 双向都用 shared_ptr：制造循环
    ~Owner() { std::cout << name << " 被析构\n"; }
};

int main() {
    {
        auto a = std::make_shared<Owner>();
        auto b = std::make_shared<Owner>();
        a->name = "A";
        b->name = "B";
        a->next = b;   // b 的引用计数变为 2
        b->next = a;   // a 的引用计数也变为 2
    }                  // 局部变量析构：两个计数都从 2 减到 1，永远到不了 0
    std::cout << "作用域结束了，却没有任何析构输出——内存泄漏\n";
}
```

解法是问自己一句：这条边到底是"拥有"还是"知道"？观察者持有被观察对象、孩子拥有父母，都不合理。把"知道"的那条边换成 std::weak_ptr——只观察、不计数的弱引用（Weak Reference），使用时通过 lock() 临时升级为 shared_ptr：

```cpp
#include <iostream>
#include <memory>
#include <string>

struct Owner {
    std::string name;
    std::shared_ptr<Owner> next;   // 正向：拥有
    std::weak_ptr<Owner> prev;     // 反向：只观察，不计数
    ~Owner() { std::cout << name << " 被析构\n"; }
};

int main() {
    auto a = std::make_shared<Owner>();
    auto b = std::make_shared<Owner>();
    a->name = "A";
    b->name = "B";
    a->next = b;   // b 的计数为 2
    b->prev = a;   // a 的计数仍是 1

    if (auto shared_prev = b->prev.lock())   // 先升级成 shared_ptr 再访问
        std::cout << "b 看到 " << shared_prev->name << '\n';
}   // 作用域结束：a 计数归零先析构，b 随之归零，两条析构日志齐全
```

经验法则：默认 unique_ptr；确实需要共享才上 shared_ptr；共享出现回环时用 weak_ptr 打破。weak_ptr 指向的对象可能已死，lock() 得到的可能是空指针，必须判空再用。

### 自己写一个 RAII 文件守卫

理解了思想，亲手造一次轮子，顺带看清智能指针的底层逻辑：

```cpp
#include <cstdio>
#include <iostream>
#include <stdexcept>

class FileGuard {
public:
    explicit FileGuard(const char* path, const char* mode)
        : file_(std::fopen(path, mode)) {
        if (!file_) throw std::runtime_error("无法打开文件");
    }
    ~FileGuard() {
        if (file_) {
            std::fclose(file_);   // 正常返回、提前 return、异常展开，三条路都会走到
            file_ = nullptr;
        }
    }
    FileGuard(const FileGuard&) = delete;             // 独占资源，禁止拷贝
    FileGuard& operator=(const FileGuard&) = delete;
    std::FILE* get() const { return file_; }          // 需要时借用裸指针
private:
    std::FILE* file_;
};

int main() {
    FileGuard guard("note.txt", "w");
    std::fputs("RAII 在看守这行字\n", guard.get());
    std::cout << "写入了 note.txt\n";
}   // 离开作用域自动关闭文件
```

留意三个设计决定：拷贝被 = delete 明确禁止——资源独占，拷贝会带来双份释放；构造失败立刻抛异常——杜绝"半初始化对象"流落到外面；get() 只借用裸指针、绝不转移所有权。unique_ptr 的行为逻辑与此如出一辙，只是把资源类型与删除器做成了模板参数，并替你写好了这套样板。

### make_shared 与 new 的差异

std::make_shared<T>(...) 与 std::shared_ptr<T>(new T(...)) 都能用，差异在幕后：

- 分配次数：后者两次堆分配——对象一次、引用计数的控制块（Control Block）一次；make_shared 把两者打包成一次分配，更快、对缓存更友好。
- 异常安全：C++17 之前，shared_ptr<T>(new T) 作为实参与其他求值交错时可能泄漏；make_shared 天然免疫这类问题。
- 代价：所有 weak_ptr 死光之前，对象那块内存不能提前归还（要与控制块同生共死）；make_shared 不能指定自定义删除器，构造函数为私有时也无法直接使用。

结论：优先 make_shared 与 make_unique，需要自定义删除器等特殊手段时再退回显式 new。

## 常见的坑

- 两个 shared_ptr 由同一个裸指针构造：各自建一套计数，资源被释放两次。症状：崩溃点漂移到毫不相干的代码。改法：从 make_shared 出发，其余拷贝一律基于已有 shared_ptr。
- 循环引用让计数无法归零：症状是析构函数不执行、内存随时间缓慢上涨。把"知道"而非"拥有"的那条边换成 weak_ptr。
- 误以为 shared_ptr 的对象本身线程安全：计数是原子的，但两个线程同时写同一个对象仍是数据竞争。共享的只是生命周期，不是写权限。
- lock() 不判空：weak_ptr 指向的对象可能已死，返回空 shared_ptr 直接解引用就是空指针崩溃。先判空，或用 expired() 预判。
- 把 get() 的返回值用来构造另一个智能指针或手动 delete：两套管理权打架，重复释放。get() 只用于借用，绝不转交所有权。

## 小结

- 三类资源泄漏同源：配对靠人记。RAII 把配对交给编译器：构造获取、析构释放，异常路径同样覆盖。
- unique_ptr 零开销、独占所有权，是默认答案；转移所有权的唯一方式是移动。
- shared_ptr 靠原子计数共享所有权；weak_ptr 只观察不计数，专治循环引用，使用前先 lock()。
- 手写 RAII 类的要点：构造即获取、失败即抛异常、禁止拷贝、析构无条件释放。
- 优先 make_shared/make_unique：少一次分配、异常安全；要自定义删除器时再退回显式 new。

## 动手练习

1. 给 FileGuard 加"以追加模式记录日志"的用法，并在写入中途抛出异常，验证文件仍被正确关闭。提示：异常无论是否被 catch，析构函数都会执行。
2. 用 std::vector<int> 改写 load_config，让泄漏根本不可能发生。提示：容器本身就是 RAII，不需要 new。
3. 模拟缓存：map<std::string, std::weak_ptr<int>> 存若干条目，重置某条目的全部 shared_ptr 后再遍历缓存逐个 lock()。提示：expired() 为真说明对象已死，应从缓存移除。

移动语义是所有权转移背后的机制。下一章我们把 std::move 的真面目与五个特殊成员函数彻底讲清楚。
