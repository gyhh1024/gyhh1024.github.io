---
category: 编程开发实战
date: 2026-11-05
draft: false
series: cpp
series_order: 3
series_title: 现代 C++ 教程
tags: [C++, 现代C++]
title: C++ 03 · 类设计、移动语义与值类别
---

## 本篇你要学会

- 数出类的五个特殊成员函数，说出"五法则"与"零法则"分别适用什么情况
- 用直观语言区分左值（lvalue）与右值（rvalue）
- 说穿 std::move 的本质：一次类型转换，本身不搬动任何字节
- 通过 vector 增长与字符串传参的实测，体会拷贝与移动的数量级差距
- 理解完美转发与 emplace_back 的关系

上一章我们把资源交给了析构函数；这一章研究对象被"转移"时发生了什么——它决定了你的程序在拷贝上是花大钱还是花零钱。

## 特殊成员函数与五法则

### 编译器在背后替你写了什么

C++ 的类有五个特殊成员函数（Special Member Functions）：析构函数、拷贝构造（Copy Constructor）、拷贝赋值（Copy Assignment）、移动构造（Move Constructor）、移动赋值（Move Assignment）。你没写时，编译器会生成默认版本：拷贝版本逐成员拷贝，移动版本逐成员移动，析构版本逆序析构成员。

默认版本的问题在于它只懂"逐成员"，不懂你类里的裸资源。类直接持有裸指针时，默认拷贝会让两个对象指向同一块内存，析构时释放两次。于是有两条法则：

- 零法则（Rule of Zero）：尽量让每个成员都是 RAII 类型（string、vector、智能指针），让默认版本天然正确，五个函数一个都不写；
- 五法则（Rule of Five）：一旦类真的管理裸资源、需要手写其中一个（通常是析构），就把五个一起考虑到位——该手写的手写，能 = default 的 = default，不该存在的 = delete。

还有一条容易漏的规则：只要你手写了析构或任一拷贝操作，编译器就不再隐式生成移动构造与移动赋值（拷贝倒是照旧生成）。症状是"我以为在移动，其实一直在深拷贝"，性能悄悄掉一个数量级。

### 手写五件套：一个 Buffer 类

```cpp
#include <cstddef>
#include <cstring>
#include <iostream>
#include <utility>

class Buffer {
public:
    explicit Buffer(std::size_t n) : size_(n), data_(new int[n]{}) {
        std::cout << "分配 " << n << " 个 int\n";
    }

    ~Buffer() { delete[] data_; std::cout << "析构释放\n"; }

    // 拷贝构造：深拷贝
    Buffer(const Buffer& other)
        : size_(other.size_), data_(new int[other.size_]) {
        std::memcpy(data_, other.data_, size_ * sizeof(int));
        std::cout << "拷贝构造（深拷贝）\n";
    }

    // 拷贝赋值：先造好副本，再释放旧的——自赋值安全、异常安全
    Buffer& operator=(const Buffer& other) {
        if (this == &other) return *this;                 // 同一对象直接返回
        int* fresh = new int[other.size_];                // 1. 先拷贝出副本
        std::memcpy(fresh, other.data_, other.size_ * sizeof(int));
        delete[] data_;                                   // 2. 再释放旧内存
        data_ = fresh;
        size_ = other.size_;
        std::cout << "拷贝赋值\n";
        return *this;
    }

    // 移动构造：偷走指针，把来源置空——零拷贝
    Buffer(Buffer&& other) noexcept
        : size_(other.size_), data_(other.data_) {
        other.data_ = nullptr;
        other.size_ = 0;
        std::cout << "移动构造（零拷贝）\n";
    }

    // 移动赋值：释放自己的资源，再偷
    Buffer& operator=(Buffer&& other) noexcept {
        if (this == &other) return *this;
        delete[] data_;
        data_ = std::exchange(other.data_, nullptr);   // 取走并顺手置空
        size_ = std::exchange(other.size_, 0);
        std::cout << "移动赋值\n";
        return *this;
    }

private:
    std::size_t size_;
    int* data_;
};

int main() {
    Buffer a(4);
    Buffer b = a;             // 拷贝构造
    Buffer c = std::move(a);  // 移动构造：a 被搬空
    b = std::move(c);         // 移动赋值：c 被搬空
}   // 三个对象各析构一次；被搬空的 a、c 析构时 delete 空指针，安全
```

逐条解读：

- 拷贝构造：分配新内存再整块复制，即深拷贝（Deep Copy）；
- 拷贝赋值：先造好完整副本、再释放旧内存，即使 new 抛异常对象也完好（强异常安全）；开头必须处理自赋值；
- 移动构造：直接偷走指针，把来源置空，成本只有几个字段的赋值；
- 移动赋值：先释放自己的旧内存，再偷；
- 移动构造与移动赋值都标了 noexcept：vector 扩容时只有 noexcept 的移动构造才敢用移动搬运元素，否则为了强异常保证退回逐个拷贝。

## 左值、右值与 std::move 的本质

先建立直观：左值（lvalue）是"有名字、能取地址、还要活一阵子"的东西，比如变量；右值（rvalue）是"临时的、说没就没"的东西，比如 x + 1、字面量 42、按值返回的临时对象。C++11 把值类别（Value Category）分得更细（纯右值、将亡值等），入门阶段记住这组直观区别就够用。

std::move 的真面目：只是把表达式转换成右值引用的一次类型转换（cast），相当于举手声明"这东西我不要了，你可以搬空"。它一个字节都不搬动——真正干活的是随后被重载决议选中的移动构造或移动赋值。被搬空的对象进入"有效但未指定"（valid but unspecified）状态：可以析构、可以重新赋值，但别假设它的内容。

```cpp
#include <iostream>
#include <string>
#include <utility>

int main() {
    std::string s(64, 'x');   // 64 个 'x'，超出小字符串优化（SSO）容量，必在堆上
    std::cout << "移动前 s: 长度=" << s.size() << '\n';

    std::string t = std::move(s);   // move 只负责转换，真正的搬运由移动构造完成
    std::cout << "移动后 s: 长度=" << s.size() << '\n';  // 主流实现为 0，但标准只保证"有效但未指定"
    std::cout << "t: 长度=" << t.size() << '\n';

    std::string u = s;              // 被搬空的 s 仍可正常使用，不会崩溃
    std::cout << "u: 长度=" << u.size() << '\n';
    return 0;
}
```

## 性能实测：拷贝与移动差多远

```cpp
#include <chrono>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    auto dur = [](auto a, auto b) {   // 两个时间点相差多少毫秒
        return std::chrono::duration<double, std::milli>(b - a).count();
    };
    using Clock = std::chrono::steady_clock;

    // 场景一：vector 增长——同样 20 万次 push，左值逐个深拷贝，右值只搬指针
    const std::string base(64, 'x');
    auto t0 = Clock::now();
    std::vector<std::string> slow;
    for (int i = 0; i < 200000; ++i) slow.push_back(base);                  // 左值 → 拷贝
    auto t1 = Clock::now();
    std::vector<std::string> fast;
    for (int i = 0; i < 200000; ++i) fast.push_back(std::string(64, 'x')); // 右值 → 移动
    auto t2 = Clock::now();

    // 场景二：大容器搬家——拷贝构造逐个深拷贝，移动构造只偷内部指针
    std::vector<std::string> source;
    for (int i = 0; i < 100000; ++i) source.push_back(std::string(64, 'y'));
    auto t3 = Clock::now();
    std::vector<std::string> copy_of = source;               // 拷贝构造
    auto t4 = Clock::now();
    std::vector<std::string> moved_of = std::move(source);   // 移动构造
    auto t5 = Clock::now();

    std::cout << "push 左值增长: " << dur(t0, t1) << " ms\n";
    std::cout << "push 右值增长: " << dur(t1, t2) << " ms\n";
    std::cout << "容器拷贝构造: " << dur(t3, t4) << " ms\n";
    std::cout << "容器移动构造: " << dur(t4, t5) << " ms\n";
    return 0;
}
```

在我的机器上，拷贝侧通常以百毫秒计，移动侧不足一毫秒：vector 的拷贝要逐个深拷贝几十万个字符串，移动只是把每个字符串内部的指针、长度、容量"三件套"偷过来。同理作用于两个高频场景：

- vector 增长：容量不足时申请新内存、把旧元素搬家。元素的移动构造若不是 noexcept，扩容就退化为逐个深拷贝，成本放大一个数量级；
- 字符串传参：给"要存进成员"的参数怎么设计接口？设函数会把参数保存进成员 name_，对比一下：

| 接口写法 | 传左值 | 传右值 |
| --- | --- | --- |
| void set(std::string s) 再 move 进成员 | 1 次拷贝 + 1 次移动 | 2 次移动 |
| void set(const std::string&) 再赋值进成员 | 1 次拷贝 | 1 次拷贝 |

结论：接收"要保存的字符串"，按值接收再 move 进成员，是右值场景的标准答案；const 引用在"只是看看、不保存"的场合最合适。

## 完美转发与 emplace_back

模板参数写成 T&& 时它未必是右值引用：对"正在推导的 T"，T&& 是转发引用（Forwarding Reference）——左值进来它就是左值引用，右值进来就是右值引用。std::forward<Args>(args...) 的任务是在转发时保留调用方的左/右值属性，这就是完美转发（Perfect Forwarding）。

emplace_back 正是受益者：它把构造参数原封不动转发到容器内部，直接在最终位置构造对象，跳过"先造临时对象、再移动进去"：

```cpp
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

struct User {
    std::string name;
    int age;
    User(std::string n, int a) : name(std::move(n)), age(a) {
        std::cout << "构造 User(" << name << ", " << age << ")\n";
    }
};

// 完美转发小工厂：Args&& 是转发引用，std::forward 把参数原样送达构造函数
template <typename T, typename... Args>
std::unique_ptr<T> make_one(Args&&... args) {
    return std::unique_ptr<T>(new T(std::forward<Args>(args)...));
}

int main() {
    std::vector<User> users;
    users.reserve(3);

    users.push_back(User("小明", 17));   // 先构造实参（临时对象），再移动进容器
    users.emplace_back("小刚", 18);      // 参数直达容器内部，原地构造

    auto u = make_one<User>("小华", 19);
    std::cout << "工厂产出: " << u->name << '\n';
    return 0;
}   // vector 与 unique_ptr 各自自动清理
```

两个 push 的输出各只有一行构造日志，差别在幕后：push_back 版本要先构造实参（临时对象），再把它移动进容器；emplace_back 版本直接在容器里构造。对 User 这样的类这点开销无感，但当对象不可移动、或构造本身昂贵时，原地构造是决定性的优势。

## 常见的坑

- 对 const 对象用 std::move：转换结果是 const 右值引用，匹配不到移动构造，编译器默默退回深拷贝。症状：加了 move 性能毫无起色；原因：const 承诺在先，谁也搬不动。
- 移动后的对象继续读取内容：状态是"有效但未指定"，多数实现里字符串为空，但依赖这一点就是在赌实现。move 之后只做析构或重新赋值。
- 手写了析构函数，却指望编译器生成移动构造：移动操作被抑制，类悄悄退回拷贝行为。要么按五法则补齐，要么用 RAII 成员彻底不写。
- return std::move(local)：亲手禁用了命名返回值优化（Named Return Value Optimization，NRVO），还可能多付一次移动。直接 return local，编译器比你聪明。
- 移动构造忘标 noexcept：vector 扩容时不敢用移动，退化为逐元素深拷贝，扩容成本瞬间放大。
- 拷贝赋值不查自赋值：a = a 时先释放自己的内存再从"自己"拷贝，读到的已是释放后的垃圾。开头的 if (this == &other) 一行保平安。

## 小结

- 五个特殊成员函数的默认版本只懂逐成员；类持有裸资源就必须五件套一起考虑，否则尽量零法则、一个都不写。
- 左值有名字、右值是临时；std::move 只是类型转换，搬动发生在移动构造与移动赋值里，完成后来源"有效但未指定"。
- 移动的成本是几个指针字段的赋值，拷贝是整块内存的复制，两者相差数量级；扩容、传参、返回值都受这条规律支配。
- noexcept 是移动的"入场券"：vector 只信任标了 noexcept 的移动构造。
- emplace_back 用完美转发把构造参数直接送进容器，省掉临时对象与搬运。

## 动手练习

1. 给 Buffer 补上 size() 与 operator[]，写一个 main 依次触发五种操作，核对每条日志恰好出现一次。提示：留意局部对象与临时对象的析构顺序。
2. 只用 std::vector<int> 当成员重写 Buffer，实现零法则：五个函数一个都不写。提示：对照行为是否与手写版完全一致。
3. 写一个带拷贝/移动计数的 MyString 类，对"按值接收 + move"与"const 引用"两种 set 接口分别传入左值与右值，验证本篇的对比表。提示：计数器做成静态成员最省事。

预告：把类型本身变成参数，让容器和算法替你干活——模板与 STL 泛型编程是下一章的主题。
