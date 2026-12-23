---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 2
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 02 · RAII 与智能指针：控制块内存布局
summary: 从异常安全与资源泄漏出发建立 RAII 心智模型，拆解 unique_ptr/shared_ptr/weak_ptr 的所有权语义、控制块内存布局与引用计数开销，并手写一个简易 shared_ptr。
---

## 本章目标与前置知识

C++ 把内存、文件描述符、互斥锁、网络连接统称为**资源**。手工管理资源最危险的地方不是忘记释放，而是“释放语句写对了，却执行不到”：函数提前 `return`、循环里 `break`、某次 `new` 抛 `bad_alloc`、异常穿过三层调用栈……任何一条路径漏掉 `delete`，资源就泄漏；任何一条路径多执行一次 `delete`，程序就崩溃。RAII（Resource Acquisition Is Initialization）把资源交给对象，让“作用域结束”自动触发析构，把正确性从程序员的自律变成语言规则的约束。

读完本章你应当能够：

- 用 RAII 重写裸资源管理，准确预测局部对象、成员、基类在正常返回与异常栈展开时的构造/析构顺序。
- 区分基本保证、强保证与不抛异常保证，说明为什么移动构造、`swap` 与析构函数应当 `noexcept`。
- 掌握 `unique_ptr` 的独占语义、自定义删除器与数组特化，理解它为何通常是零开销的。
- 画出 `shared_ptr` 的对象指针、控制块、强/弱计数与对象/控制块销毁时序，解释原子计数开销与 `make_shared` 的单次分配优势。
- 用 `weak_ptr` 打破循环引用、正确处理 `enable_shared_from_this`，并独立实现一个带控制块的简易 `shared_ptr`。

**前置知识**：本章第 1 章的翻译单元、链接与 ODR 概念；熟悉构造函数、析构函数、异常与 `noexcept` 基础语法。以下代码以 C++17 为准，`shared_ptr`/`weak_ptr` 均来自标准库。

## RAII：把资源的生命周期交给作用域

先看一段“认真写对”的裸资源代码：打开文件、读取、出错时关闭、成功后关闭、遇到异常还要关闭。每个 `return` 分支前都要补一次清理，一旦中间插入新逻辑，遗漏几乎不可避免。RAII 的做法是把资源封装进对象：

- **构造时获取**：成员初始化列表里打开文件/分配内存/加锁；失败就抛异常，表示“对象没有建成”。
- **析构时释放**：`~File()` 中关闭文件、`~Buffer()` 中 `delete[]`；依赖语言保证“对象离开作用域必然析构”。
- **禁止错误的复制**：资源拥有者不能随意拷贝，否则两个对象析构时释放同一资源；应删除拷贝或实现深拷贝/移动。

### 栈展开与顺序：语言给出的确定性

C++ 对构造与析构顺序有严格规定：

1. 基类按声明顺序构造，再按成员声明顺序构造（**与初始化列表书写顺序无关**），最后执行构造函数体。
2. 作用域内局部对象按定义顺序构造，离开作用域时**逆序析构**；异常抛出时，已完整构造的局部对象会随栈展开逐个析构。
3. 构造函数抛异常时，该对象自身的析构函数**不会执行**，但已构造完成的基类与成员会被析构；因此构造函数若已获取裸资源，必须在抛异常前自行释放，或交给智能指针成员托管。
4. 析构函数按“函数体 → 成员逆序 → 基类逆序”执行。

下面的程序用一个“事务”封装两层资源，故意在两种路径下退出：正常路径调用 `commit()`；异常路径让 `work()` 抛出。注意析构函数在未提交时自动回滚，这就是 RAII 的兜底价值。

```cpp
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

class Resource {
public:
    explicit Resource(std::string name) : name_(std::move(name)) {
        std::cout << "  + acquire " << name_ << '\n';
    }
    ~Resource() { std::cout << "  - release " << name_ << '\n'; }
    Resource(const Resource&) = delete;
    Resource& operator=(const Resource&) = delete;
private:
    std::string name_;
};

class Transaction {
public:
    Transaction() : db_("db-conn"), file_("wal-file") {
        std::cout << "  * begin\n";
    }
    void commit() {
        committed_ = true;
        std::cout << "  * commit\n";
    }
    ~Transaction() {
        std::cout << "  * " << (committed_ ? "closed" : "rollback") << '\n';
    }
private:
    Resource db_;
    Resource file_;
    bool committed_ = false;
};

void work(bool fail) {
    Resource tmp("temp-buffer");
    if (fail) throw std::runtime_error("disk full");
    std::cout << "  * work done\n";
}

int main() {
    std::cout << "[normal]\n";
    {
        Transaction tx;
        work(false);
        tx.commit();
    }
    std::cout << "[exception]\n";
    try {
        Transaction tx;
        work(true);
        tx.commit();
    } catch (const std::exception& e) {
        std::cout << "caught: " << e.what() << '\n';
    }
    std::cout << "[done]\n";
}
```

编译运行（`clang++ -std=c++17 -O1 raii.cpp -o raii`）后输出：

```text
[normal]
  + acquire db-conn
  + acquire wal-file
  * begin
  + acquire temp-buffer
  * work done
  - release temp-buffer
  * commit
  * closed
  - release wal-file
  - release db-conn
[exception]
  + acquire db-conn
  + acquire wal-file
  * begin
  + acquire temp-buffer
  - release temp-buffer
  * rollback
  - release wal-file
  - release db-conn
caught: disk full
[done]
```

异常路径里没有执行 `commit()`，但 `Transaction` 析构时看到 `committed_ == false`，自动回滚；`tmp`、`file_`、`db_` 的释放顺序与构造顺序严格相反。真实工程中的事务、锁、连接池、临时文件都遵循这个模式：**把“必须成对出现的操作”交给构造函数与析构函数，把“正常路径的提交”交给显式方法**。

### 异常安全的三档承诺与 `noexcept`

异常安全不是“别抛异常”这么简单，而是函数抛出异常后，对象与资源处于什么状态：

| 保证级别 | 承诺 | 典型实现 |
| --- | --- | --- |
| 基本保证（basic） | 不泄漏、不破坏不变量；对象仍可用，但状态可能已改变 | 先做可能抛异常的操作，再修改状态；析构兜底 |
| 强保证（strong） | 失败则回滚到调用前状态，即“提交或回滚” | copy-and-swap、先构造临时对象再原子替换 |
| 不抛异常保证（nothrow） | 函数承诺不抛异常，标记 `noexcept` | `swap`、移动构造、析构、释放操作 |

**copy-and-swap** 是强保证的经典写法：赋值运算符按值接收一个临时副本，先在副本上完成可能失败的操作，成功后用 `noexcept` 的 `swap` 交换，旧状态随参数析构。交换本身不分配、不抛异常，因此要么完全成功，要么原对象不变。

`noexcept` 不是装饰，而是**可被调用方检测的契约**。例如 `std::vector` 扩容时，如果元素的移动构造是 `noexcept`，它会选择移动；若移动可能抛异常且元素可拷贝，为保证强保证，它会退回复制（第 3 章会定量分析）。析构函数从 C++11 起默认 `noexcept`；若它真的抛出，程序通常直接 `std::terminate`；在栈展开过程中抛出更是灾难。因此：

- 移动构造、移动赋值、`swap` 与析构函数应尽量写成 `noexcept`；
- 不要在析构函数中抛异常；无法避免的错误应记录日志并吞掉；
- 不要给可能抛异常的函数随意标 `noexcept`，否则异常会直接终止程序；
- 若类拥有资源且没有特殊需求，优先“零法则”：不写析构、拷贝、移动，全部交给 `unique_ptr`/`shared_ptr` 成员。

## unique_ptr：独占所有权的零开销抽象

`std::unique_ptr<T>` 表达**独占所有权**：同一时刻只有一个 `unique_ptr` 拥有对象，离开作用域自动 `delete`；不能拷贝，只能移动。它的核心成员只有“一个指针 + 删除器”，当删除器是无状态类型（默认 `std::default_delete<T>`、无捕获 lambda、函数对象）时，通常利用空基类优化，`sizeof(unique_ptr<T>)` 与裸指针相同（x86-64 上为 8 字节），拷贝被编译期禁止，移动只是指针赋值。

```cpp
auto p = std::make_unique<Widget>(42);   // C++14：一次分配，异常安全
std::unique_ptr<Widget> q = std::move(p); // p 变为空，q 接管
if (!p) { /* p 不再拥有对象 */ }
```

### 自定义删除器与数组特化

`unique_ptr<T, Deleter>` 允许把“如何释放”编码进类型。删除器可以是：

- **函数指针**：`void (*)(T*)`，需要传入函数地址，`unique_ptr` 通常变成两个机器字；
- **无状态 lambda / 函数对象**：编译器可把空删除器优化掉，大小仍接近一个指针；
- **有状态删除器**：例如带分配器指针或日志上下文，会真实占用存储。

```cpp
struct FileCloser {
    void operator()(FILE* f) const noexcept {
        if (f) std::fclose(f);
    }
};
using FilePtr = std::unique_ptr<FILE, FileCloser>;
FilePtr fp(std::fopen("data.bin", "rb"));
```

数组特化 `std::unique_ptr<T[]>` 保存由 `new T[n]` 分配的对象，析构时调用 `delete[]`，并提供 `operator[]`。它不会自动记录长度，长度仍需自己管理；现代 C++ 更推荐 `std::vector<T>` 或 `std::array<T, N>`。若用 `unique_ptr<T>` 接管 `new T[n]`，会因调用 `delete` 而非 `delete[]` 产生未定义行为；若用 `unique_ptr<T[]>` 接管单个 `new T`，同样不匹配。**删除器必须与分配方式严格对应**。

## shared_ptr：控制块与引用计数

`std::shared_ptr<T>` 表达**共享所有权**：多个 `shared_ptr` 可以指向同一对象，最后一个持有者销毁时对象才释放。典型实现中，一个 `shared_ptr` 由两个指针组成：

1. **对象指针**：`get()` 返回的地址，用于访问对象；支持别名构造时，它甚至可以不指向控制块所属对象的首地址。
2. **控制块指针**：指向堆上的控制块，里面有强计数、弱计数、删除器/分配器信息，以及对象指针（`make_shared` 时对象直接构造在控制块之后）。

所以 `shared_ptr` 的尺寸满足一个简洁关系：

$$
S_{\text{shared}} = 2 \times S_{\text{ptr}}
$$

在 x86-64 上 $S_{\text{ptr}} = 8$，于是 `sizeof(std::shared_ptr<T>)` 通常为 16 字节，`sizeof(std::weak_ptr<T>)` 也是 16 字节；前者多出的 8 字节不是“对象大小”，而是控制块指针。控制块本身至少包含两个原子计数，常见布局还包括类型擦除用的虚表指针或函数指针、删除器、对象指针，因此通常是几十字节。

```svg
<!-- caption: 图 2-1：shared_ptr / weak_ptr 的双指针结构、控制块字段与 make_shared 单次分配布局 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">shared_ptr 的双指针结构与控制块（x86-64 典型布局）</text>

  <!-- shared_ptr object -->
  <rect x="26" y="48" width="228" height="74" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="140" y="68" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">std::shared_ptr&lt;T&gt;（16 B）</text>
  <rect x="40" y="78" width="96" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="88" y="98" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T* ptr</text>
  <rect x="144" y="78" width="96" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="192" y="98" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">CB* cb</text>

  <!-- weak_ptr -->
  <rect x="26" y="140" width="228" height="58" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="140" y="160" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">std::weak_ptr&lt;T&gt;（16 B）</text>
  <text x="140" y="180" text-anchor="middle" font-size="10" fill="var(--svg-ink)">只有对象指针 + 控制块指针，不增加强计数</text>

  <!-- control block -->
  <rect x="310" y="48" width="240" height="150" rx="8" fill="var(--svg-surface)" stroke="var(--svg-surface-alt)" stroke-width="1.5"/>
  <text x="430" y="70" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">控制块（堆上，类型擦除）</text>
  <rect x="324" y="82" width="212" height="26" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="430" y="99" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">vptr / dispose + destroy</text>
  <rect x="324" y="114" width="102" height="26" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="375" y="131" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">strong count</text>
  <rect x="434" y="114" width="102" height="26" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="485" y="131" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">weak count</text>
  <rect x="324" y="146" width="212" height="26" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="430" y="163" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">deleter / allocator / T*</text>
  <text x="430" y="188" text-anchor="middle" font-size="10" fill="var(--svg-muted)">强计数归零：析构对象；弱计数归零：释放控制块</text>

  <!-- object -->
  <rect x="620" y="60" width="154" height="66" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="697" y="83" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">对象 T（堆上）</text>
  <text x="697" y="102" text-anchor="middle" font-size="10" fill="var(--svg-ink)">由 shared_ptr 拥有</text>

  <!-- arrows -->
  <line x1="254" y1="96" x2="308" y2="96" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <polygon points="302,91 310,96 302,101" fill="var(--svg-accent)"/>
  <line x1="254" y1="166" x2="308" y2="166" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <polygon points="302,161 310,166 302,171" fill="var(--svg-teal)"/>
  <line x1="550" y1="116" x2="618" y2="92" stroke="var(--svg-green)" stroke-width="1.6"/>
  <polygon points="611,87 621,91 612,97" fill="var(--svg-green)"/>

  <!-- bottom: make_shared vs two allocations -->
  <rect x="26" y="218" width="354" height="122" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="203" y="238" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">make_shared：一次分配</text>
  <rect x="44" y="252" width="150" height="58" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="119" y="273" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">控制块</text>
  <text x="119" y="290" text-anchor="middle" font-size="10" fill="var(--svg-ink)">counts + deleter</text>
  <rect x="194" y="252" width="160" height="58" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="274" y="273" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">对象 T 紧邻构造</text>
  <text x="274" y="290" text-anchor="middle" font-size="10" fill="var(--svg-ink)">同一块 malloc 内存</text>
  <text x="203" y="330" text-anchor="middle" font-size="10" fill="var(--svg-muted)">weak_ptr 仍存活时，整块内存（含对象槽位）不能提前释放</text>

  <rect x="404" y="218" width="370" height="122" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="589" y="238" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">shared_ptr&lt;T&gt;(new T)：两次分配</text>
  <rect x="422" y="252" width="128" height="58" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="486" y="275" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-amber)">控制块（堆）</text>
  <text x="486" y="293" text-anchor="middle" font-size="10" fill="var(--svg-ink)">另一块 malloc</text>
  <rect x="594" y="252" width="158" height="58" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="673" y="275" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-amber)">对象 T（堆）</text>
  <text x="673" y="293" text-anchor="middle" font-size="10" fill="var(--svg-ink)">先 new，再建控制块</text>
  <text x="589" y="330" text-anchor="middle" font-size="10" fill="var(--svg-muted)">支持自定义删除器，但多一次分配与一次间接访问</text>
</svg>
```

### 引用计数何时增减

设对象 `T` 被 `n` 个 `shared_ptr` 强引用、`m` 个 `weak_ptr` 弱引用，控制块中的强计数为 `n`，弱计数通常为 `m + 1`（那个 `+1` 是“强引用存在期间的隐式弱引用”，用于保证强计数归零时还能安全析构对象并释放控制块）：

- 拷贝一个 `shared_ptr`：强计数原子加 1；拷贝 `weak_ptr`：弱计数原子加 1。
- 销毁一个 `shared_ptr`：强计数原子减 1；若从 1 变 0，析构对象，并释放“隐式弱引用”（弱计数减 1）。
- 销毁一个 `weak_ptr`：弱计数原子减 1；若强计数已为 0 且弱计数也到 0，释放控制块。
- `weak_ptr::lock()`：若强计数大于 0，则原子地尝试加 1 并返回 `shared_ptr`；否则返回空。

因此对象与**控制块的生命周期不同步**：对象在强计数归零时销毁；控制块必须等到所有 `weak_ptr` 也消失才释放。`weak_ptr::expired()` 在对象销毁后返回 `true`，但 `lock()` 才是可用的安全入口；`use_count()` 只提供瞬时快照，多线程下不要用它做同步判断。

### 原子计数开销与线程边界

`shared_ptr` 的拷贝不是普通指针复制，而是一次原子读改写（`fetch_add`）；销毁是一次原子减。无竞争时，x86 的 `lock xadd` 也要十几到几十个周期，并带来内存屏障语义，远贵于 `unique_ptr` 的移动；高并发下多个线程频繁拷贝同一控制块的 `shared_ptr`，会在同一缓存行上产生激烈争用。需要注意：

- **计数线程安全，对象不线程安全**：多个线程可以各自持有 `shared_ptr` 副本并安全地拷贝/销毁，但它们同时读写 `*p` 仍需要锁或其他同步。
- **同一个 `shared_ptr` 实例被多线程同时修改**（如一个线程 `reset`、另一个线程拷贝）不是线程安全的，需要外部互斥；C++20 可用 `std::atomic<std::shared_ptr<T>>`，C++11 可用 `std::atomic_load/atomic_store` 自由函数。
- `shared_ptr` 的构造/析构不是实时操作；在硬实时或火焰图热点上频繁拷贝应改用引用、裸指针或 `intrusive_ptr` 思路。

## weak_ptr：打破循环与观察者语义

如果 `A` 的 `shared_ptr` 成员指向 `B`，`B` 的 `shared_ptr` 成员又指回 `A`，就形成**循环引用**：`a.use_count()` 与 `b.use_count()` 都至少为 2。即使外部已经没有变量持有它们，`A` 仍被 `B` 的成员强引用，`B` 仍被 `A` 的成员强引用，两个对象永远无法析构，控制块与对象一起泄漏。`weak_ptr` 不增加强计数，只“观察”对象是否还活着：

- 观察者（父节点、缓存索引、回调上下文）用 `weak_ptr` 指向目标；
- 访问目标时调用 `lock()` 得到临时 `shared_ptr`，若目标已销毁则得到空指针；
- 需要长期持有目标所有权时才用 `shared_ptr`，其余一律 `weak_ptr`。

下面的程序用双向链表演示：`next` 是强引用，`prev` 是弱引用。输出里可以看到 `b.use_count()` 为 2，而 `a.use_count()` 为 1；`a.reset()` 后 `A` 立刻析构，并释放它持有的 `B`，随后 `b.use_count()` 降为 1。若把 `prev` 改成 `shared_ptr`，两个 `reset()` 之后计数都会停在 1，两个析构函数都不会执行。

```cpp
#include <iostream>
#include <memory>
#include <string>
#include <utility>

struct Node {
    std::string name;
    std::shared_ptr<Node> next;
    std::weak_ptr<Node> prev;
    explicit Node(std::string n) : name(std::move(n)) {}
    ~Node() { std::cout << "~Node(" << name << ")\n"; }
};

struct Session : std::enable_shared_from_this<Session> {
    int id;
    explicit Session(int i) : id(i) {}
    std::shared_ptr<Session> keep_alive() { return shared_from_this(); }
    ~Session() { std::cout << "~Session(" << id << ")\n"; }
};

int main() {
    std::cout << "sizeof(shared_ptr)=" << sizeof(std::shared_ptr<Node>)
              << ", sizeof(weak_ptr)=" << sizeof(std::weak_ptr<Node>) << '\n';

    std::cout << "[weak_ptr breaks cycle]\n";
    {
        auto a = std::make_shared<Node>("A");
        auto b = std::make_shared<Node>("B");
        a->next = b;
        b->prev = a;
        std::cout << "a.use_count=" << a.use_count()
                  << ", b.use_count=" << b.use_count() << '\n';
        {
            auto locked = b->prev.lock();
            std::cout << "b->prev=" << (locked ? locked->name : "expired") << '\n';
        }
        std::cout << "after lock released: a.use_count=" << a.use_count() << '\n';
        a.reset();
        std::cout << "after a.reset: b.use_count=" << b.use_count() << '\n';
        b.reset();
        std::cout << "after b.reset\n";
    }

    std::cout << "[enable_shared_from_this]\n";
    auto s = std::make_shared<Session>(7);
    auto s2 = s->keep_alive();
    std::cout << "s.use_count=" << s.use_count() << '\n';
    s.reset();
    std::cout << "after s.reset: s2.use_count=" << s2.use_count() << '\n';
    s2.reset();
    std::cout << "end\n";
}
```

预期输出（x86-64，libstdc++/libc++）：

```text
sizeof(shared_ptr)=16, sizeof(weak_ptr)=16
[weak_ptr breaks cycle]
a.use_count=1, b.use_count=2
b->prev=A
after lock released: a.use_count=1
~Node(A)
after a.reset: b.use_count=1
~Node(B)
after b.reset
[enable_shared_from_this]
s.use_count=2
after s.reset: s2.use_count=1
~Session(7)
end
```

注意 `locked` 的作用域：`lock()` 返回的临时 `shared_ptr` 只要还活着，就会把 `A` 的强计数维持在 2，`a.reset()` 便不会立刻析构 `A`。这就是“观察者拿到强引用后，目标被延寿”的正常语义，也是排查“为什么对象还没释放”时首先要看的点。

```svg
<!-- caption: 图 2-2：shared_ptr 循环引用导致泄漏，weak_ptr 打断强引用环并把对象生命周期交回外部 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">循环引用与 weak_ptr：强引用决定对象生死</text>

  <!-- Left panel cycle -->
  <rect x="24" y="46" width="356" height="290" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="202" y="68" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">A ⇄ B 都用 shared_ptr：循环泄漏</text>

  <rect x="58" y="92" width="116" height="58" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="116" y="115" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">Node A</text>
  <text x="116" y="133" text-anchor="middle" font-size="10" fill="var(--svg-ink)">prev / next</text>
  <rect x="228" y="92" width="116" height="58" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="286" y="115" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">Node B</text>
  <text x="286" y="133" text-anchor="middle" font-size="10" fill="var(--svg-ink)">prev / next</text>

  <!-- strong arrows A->B and B->A -->
  <path d="M174,108 C194,84 210,84 226,108" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <polygon points="220,103 230,109 219,113" fill="var(--svg-rose)"/>
  <text x="201" y="82" text-anchor="middle" font-size="10" fill="var(--svg-rose)">next (strong)</text>
  <path d="M226,136 C206,160 190,160 174,136" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <polygon points="180,131 170,137 181,141" fill="var(--svg-rose)"/>
  <text x="201" y="166" text-anchor="middle" font-size="10" fill="var(--svg-rose)">prev (strong)</text>

  <text x="202" y="205" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">a.reset(); b.reset();</text>
  <text x="202" y="226" text-anchor="middle" font-size="10" fill="var(--svg-muted)">A 的强计数：2 → 1（B 仍持有 A）</text>
  <text x="202" y="246" text-anchor="middle" font-size="10" fill="var(--svg-muted)">B 的强计数：2 → 1（A 仍持有 B）</text>
  <rect x="58" y="266" width="286" height="52" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="201" y="287" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">两个对象都不会析构 → 内存与资源泄漏</text>
  <text x="201" y="305" text-anchor="middle" font-size="10" fill="var(--svg-ink)">计数无法归零，控制块也永远无法释放</text>

  <!-- Right panel weak -->
  <rect x="420" y="46" width="356" height="290" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="598" y="68" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">prev 改为 weak_ptr：由外部决定生死</text>

  <rect x="454" y="92" width="116" height="58" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="512" y="115" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">Node A</text>
  <text x="512" y="133" text-anchor="middle" font-size="10" fill="var(--svg-ink)">shared + weak</text>
  <rect x="624" y="92" width="116" height="58" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="682" y="115" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">Node B</text>
  <text x="682" y="133" text-anchor="middle" font-size="10" fill="var(--svg-ink)">shared + weak</text>

  <!-- A->B strong, B->A weak -->
  <path d="M570,108 C590,84 606,84 622,108" fill="none" stroke="var(--svg-green)" stroke-width="2"/>
  <polygon points="616,103 626,109 615,113" fill="var(--svg-green)"/>
  <text x="597" y="82" text-anchor="middle" font-size="10" fill="var(--svg-green)">next (strong)</text>
  <path d="M622,136 C602,160 586,160 570,136" fill="none" stroke="var(--svg-teal)" stroke-width="2" stroke-dasharray="5 3"/>
  <polygon points="576,131 566,137 577,141" fill="var(--svg-teal)"/>
  <text x="597" y="166" text-anchor="middle" font-size="10" fill="var(--svg-teal)">prev (weak)</text>

  <text x="598" y="205" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">a.reset();  → A 强计数归零，立即析构</text>
  <text x="598" y="226" text-anchor="middle" font-size="10" fill="var(--svg-muted)">A 析构时释放 next，B 的强计数降为 1</text>
  <text x="598" y="246" text-anchor="middle" font-size="10" fill="var(--svg-muted)">b.reset();  → B 强计数归零，B 析构</text>
  <rect x="454" y="266" width="286" height="52" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="597" y="287" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">对象按时析构；weak 计数归零后控制块释放</text>
  <text x="597" y="305" text-anchor="middle" font-size="10" fill="var(--svg-ink)">观察者用 lock() 临时升级，失败则视为对象已消失</text>
</svg>
```

### `enable_shared_from_this`：从对象内部取回 `shared_ptr`

有时对象需要把“指向自己的 `shared_ptr`”交给异步任务、回调或容器，例如 `Session::keep_alive()`。若直接写 `return std::shared_ptr<Session>(this);`，会创建**第二个控制块**：外部已有 `shared_ptr` 管理该对象，新的 `shared_ptr` 也认为自己拥有它，最终引用计数各归零、两次 `delete`，直接崩溃。`std::enable_shared_from_this<T>` 的做法是在基类里埋一个 `weak_ptr<T>`；当对象首次被 `shared_ptr` 接管时，标准库把该 `weak_ptr` 绑定到正确的控制块，之后 `shared_from_this()` 就是 `weak_ptr::lock()`。

使用规则：

- 对象必须已经由 `shared_ptr`/`make_shared` 拥有，才能调用 `shared_from_this()`；在构造函数里调用会抛 `std::bad_weak_ptr`，因为此时基类里的弱引用尚未绑定。
- 不要对栈对象或由 `unique_ptr` 管理的对象调用 `shared_from_this()`。
- 若类本身已继承其他基类，`enable_shared_from_this` 通常放在最前面或作为公共基类；多重继承时注意 `shared_from_this()` 的 `T` 与基类模板参数一致。
- 若只需“观察自己”，不一定非要共享所有权；可以用 `weak_ptr` 或回调参数传入。

`shared_from_this()` 返回强引用，会延长对象寿命；如果把它存进对象自己的成员，又可能制造新的循环，需对照上一节的规则检查。

## 手写简易 shared_ptr：把控制块摊开来看

理解控制块最好的方式是亲手实现一个最小版本。下面的 `SharedPtr<T>` 支持默认构造、从裸指针接管、拷贝、移动、赋值、`use_count` 与解引用；控制块里放两个原子计数与对象指针，用“强计数归零析构对象、弱计数归零释放控制块”的规则模拟标准库的核心逻辑。

```cpp
#include <atomic>
#include <cstddef>
#include <iostream>
#include <utility>

template <typename T>
class SharedPtr {
public:
    struct ControlBlock {
        std::atomic<int> strong{1};
        std::atomic<int> weak{1};   // 强引用存在期间的隐式弱引用
        T* object;
        explicit ControlBlock(T* p) : object(p) {}
    };

private:
    T* ptr_ = nullptr;
    ControlBlock* cb_ = nullptr;

    void release() noexcept {
        if (!cb_) return;
        if (cb_->strong.fetch_sub(1, std::memory_order_acq_rel) == 1) {
            delete cb_->object;
            cb_->object = nullptr;
            if (cb_->weak.fetch_sub(1, std::memory_order_acq_rel) == 1) {
                delete cb_;
            }
        }
        ptr_ = nullptr;
        cb_ = nullptr;
    }

public:
    SharedPtr() noexcept = default;
    explicit SharedPtr(T* p) : ptr_(p), cb_(p ? new ControlBlock(p) : nullptr) {}

    SharedPtr(const SharedPtr& other) noexcept : ptr_(other.ptr_), cb_(other.cb_) {
        if (cb_) cb_->strong.fetch_add(1, std::memory_order_relaxed);
    }

    SharedPtr(SharedPtr&& other) noexcept : ptr_(other.ptr_), cb_(other.cb_) {
        other.ptr_ = nullptr;
        other.cb_ = nullptr;
    }

    SharedPtr& operator=(SharedPtr other) noexcept {
        swap(other);
        return *this;
    }

    ~SharedPtr() { release(); }

    void swap(SharedPtr& other) noexcept {
        std::swap(ptr_, other.ptr_);
        std::swap(cb_, other.cb_);
    }

    T* get() const noexcept { return ptr_; }
    T& operator*() const noexcept { return *ptr_; }
    T* operator->() const noexcept { return ptr_; }
    explicit operator bool() const noexcept { return ptr_ != nullptr; }

    int use_count() const noexcept {
        return cb_ ? cb_->strong.load(std::memory_order_relaxed) : 0;
    }

    static std::size_t control_block_bytes() noexcept {
        return sizeof(ControlBlock);
    }
};

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) {
        std::cout << "  + Tracked(" << id << ")\n";
    }
    ~Tracked() { std::cout << "  - Tracked(" << id << ")\n"; }
};

int main() {
    std::cout << "sizeof(SharedPtr)=" << sizeof(SharedPtr<Tracked>)
              << ", sizeof(ControlBlock)="
              << SharedPtr<Tracked>::control_block_bytes() << '\n';

    SharedPtr<Tracked> p(new Tracked(1));
    std::cout << "use_count=" << p.use_count() << '\n';
    {
        SharedPtr<Tracked> q = p;
        std::cout << "after copy: p=" << p.use_count()
                  << ", q=" << q.use_count() << '\n';
        SharedPtr<Tracked> r = std::move(q);
        std::cout << "after move: p=" << p.use_count()
                  << ", q=" << q.use_count()
                  << ", r=" << r.use_count() << '\n';
        std::cout << "r->id=" << r->id << '\n';
    }
    std::cout << "after scope: p=" << p.use_count() << '\n';

    p = SharedPtr<Tracked>(new Tracked(2));
    std::cout << "after assignment: p=" << p.use_count()
              << ", id=" << p->id << '\n';
    std::cout << "leaving main\n";
}
```

在 x86-64 上运行上述代码，输出为：

```text
sizeof(SharedPtr)=16, sizeof(ControlBlock)=16
  + Tracked(1)
use_count=1
after copy: p=2, q=2
after move: p=2, q=0, r=2
r->id=1
after scope: p=1
  + Tracked(2)
  - Tracked(1)
after assignment: p=1, id=2
leaving main
  - Tracked(2)
```

控制块大小在 x86-64 上为 16 字节（两个 `atomic<int>` 各 4 字节 + 一个 8 字节指针），`SharedPtr` 本身为 16 字节（`T*` 与 `ControlBlock*`）；移动后 `q.use_count()` 为 0，因为 `q` 已被置空；赋值时先构造 `Tracked(2)`，再释放旧对象 `Tracked(1)`。

这个简易版本的 `weak` 计数只是“对象销毁后释放控制块”的占位语义，没有配套的 `WeakPtr`；标准库的 `weak_ptr` 还会额外增加弱计数并支持 `lock()`。它也不支持自定义删除器、数组、别名构造与不完整类型；`use_count` 仅用于教学观察，真实多线程程序不应依赖它做控制流。

## make_shared、开销与选型

### 一次分配与两次分配

`std::make_shared<T>(args...)` 把控制块与对象分配在同一块内存里，只调用一次 `operator new`；`std::shared_ptr<T>(new T(args...))` 则先 `new T`，再为控制块分配一次。前者的优势：

- **分配次数减半**：两次 `malloc`/`free` 变成一次；对象与控制块相邻，缓存局部性更好，控制块访问少一次指针追逐。
- **异常安全更简单**：`new T` 与共享指针构造在单个表达式内完成，减少了“裸指针已分配但尚未交给智能指针”的窗口（不过 `f(std::shared_ptr<T>(new T), g())` 这类多参数表达式仍可能因求值顺序泄漏，应直接 `make_shared` 或先构造到局部变量）。
- **弱引用存续期更省内存**：`weak_ptr` 存在时，`make_shared` 的整块内存（含对象槽位）要等弱计数归零才能释放；对象本身在强计数归零时已析构，但其内存暂不归还。若对象很大而 `weak_ptr` 长期存在，可能造成延迟释放；此时 `shared_ptr<T>(new T)` 的两次分配反而能让对象内存更早归还。

`make_shared` 也有边界：**不能指定自定义删除器**（需要自定义删除时只能传 `new T` 或用 `allocate_shared` 配分配器）；不能直接管理数组（C++20 起有 `make_shared<T[]>(n)`，此前用 `shared_ptr<T[]>(new T[n])` 或 `unique_ptr<T[]>`）；对象构造函数的访问权限仍受 `make_shared` 内部访问规则约束（私有构造需友元或工厂）。`std::allocate_shared` 则允许使用自定义分配器，把控制块与对象一起分配。

### 选型表与成本对照

| 维度 | `unique_ptr<T>` | `shared_ptr<T>` | `weak_ptr<T>` |
| --- | --- | --- | --- |
| 所有权 | 独占 | 共享 | 不拥有，仅观察 |
| 拷贝 | 禁止 | 允许（强计数 +1） | 允许（弱计数 +1） |
| 移动 | 指针转移，常数时间 | 指针转移 | 指针转移 |
| 典型大小（x86-64） | 8 B（无状态删除器） | 16 B | 16 B |
| 额外分配 | 无（对象单独分配） | 控制块，`make_shared` 合并为一次 | 无 |
| 运行时开销 | 几乎为零（可完全内联） | 原子计数、控制块间接访问 | 原子计数、`lock()` 尝试 |
| 自定义删除器 | 支持，删除器在类型中 | 支持，删除器在控制块中 | 不适用 |
| 数组支持 | `unique_ptr<T[]>` | `shared_ptr<T[]>`（C++17） | 视拥有者而定 |
| 典型场景 | 工厂返回值、Pimpl、RAII 成员、热路径 | 缓存、共享配置、异步任务生命周期 | 观察者、父指针、打破循环 |

**选型原则**：

1. 默认用 `unique_ptr`，需要转移所有权时 `std::move`；只有确实存在多个所有者时才升级为 `shared_ptr`。
2. 用 `shared_ptr` 时优先 `make_shared`，需要自定义删除器/数组/延迟释放对象内存时再用 `shared_ptr<T>(new T, deleter)`。
3. 任何“只是看看、不负责延长生命周期”的引用，都优先 `T*`、`T&` 或 `weak_ptr`，不要图省事拷贝 `shared_ptr`。
4. 组件之间若形成图结构，先画出强引用环，再决定哪个方向改成 `weak_ptr`；通常让“子 → 父”或“缓存 → 被缓存对象”为弱引用。
5. 性能敏感的热路径（每帧数百万次对象传递）避免按值传递 `shared_ptr`；用 `const T&`、`T*` 或 `shared_ptr<T> const&`，并检查引用计数是否在热点中被反复原子修改。

### 常见泄漏与悬垂场景

- **循环引用**：`A` 与 `B` 互相持有 `shared_ptr`，外部计数归零后仍各自被对方持有。把一方改成 `weak_ptr`，或在关闭时显式 `reset`/断链。
- **同一裸指针构造两个 `shared_ptr`**：`shared_ptr<T> a(p); shared_ptr<T> b(p);` 产生两个控制块，两个计数各自归零，`p` 被 `delete` 两次。始终只用 `make_shared` 或只从一个 `shared_ptr` 拷贝。
- **用 `this` 构造 `shared_ptr`**：`shared_ptr<T>(this)` 同样产生第二个控制块；应继承 `enable_shared_from_this` 并用 `shared_from_this()`。
- **`enable_shared_from_this` 使用过早**：构造函数中调用 `shared_from_this()` 会抛 `bad_weak_ptr`；对象尚未被 `shared_ptr` 接管时也一样。
- **删除器与分配方式不匹配**：`new[]` 配 `delete`、`fopen` 配 `delete`、C 分配器配 `delete` 都会崩溃或泄漏；删除器必须与获取方式成对。
- **`weak_ptr` 未判空**：`lock()` 可能返回空，直接解引用会崩溃；`expired()` 只是瞬时判断，应先 `lock()` 再检查。
- **悬垂引用**：`shared_ptr` 只保护被它拥有的对象；若它指向的对象内部又保存了指向其他对象的裸引用/引用，而那个对象先被销毁，访问仍会悬垂。智能指针不解决所有生命周期问题，所有权边界仍要设计。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 程序退出时对象析构函数不执行，内存持续增长 | `shared_ptr` 循环引用，强计数无法归零 | 画出所有权图；把回指/观察方向改为 `weak_ptr`；必要时显式 `reset` 断链 |
| 随机崩溃，ASan 报 `double-free` 或 `free(): invalid pointer` | 同一裸指针给了两个 `shared_ptr`，或 `shared_ptr(this)` 另建控制块 | 统一用 `make_shared`；用 `enable_shared_from_this`；检查所有构造来源 |
| `shared_from_this()` 抛 `bad_weak_ptr` | 对象不是由 `shared_ptr` 管理，或在构造函数中调用 | 用 `make_shared`/`shared_ptr` 创建后再调用；不要在构造函数里取回自身 |
| 一个线程修改同一 `shared_ptr`，另一个线程拷贝它时崩溃 | 计数原子，但 `shared_ptr` 实例本身的读写不是原子的 | 外部加锁，或使用 `std::atomic<std::shared_ptr<T>>` / `atomic_load` |
| `unique_ptr` 自定义删除器后大小从 8 字节膨胀 | 有状态删除器增加了存储，或函数指针多占一个指针 | 用无捕获 lambda/无状态函数对象；检查 `sizeof` 与热点传递方式 |
| 用 `unique_ptr<T>` 管理 `new T[n]`，ASan 报分配/释放不匹配 | 删除器类型与分配方式不一致 | 改用 `unique_ptr<T[]>`、`std::vector` 或 `std::array` |
| 构造函数抛出后资源泄漏 | 构造过程中已获取裸资源，但对象析构函数不会执行 | 用智能指针成员托管；构造失败时成员会自动析构；避免在构造函数体里裸 `new` |
| `weak_ptr` 对象已失效但代码仍解引用 | `lock()` 返回空未检查，或缓存了裸指针 | 每次用 `lock()` 取临时 `shared_ptr` 并判空；不要长期缓存 `get()` |

## 本章小结

- RAII 将资源的获取绑定到构造、释放绑定到析构；C++ 保证已构造对象在正常返回与异常栈展开时逆序析构，这是异常安全的基础。
- 区分基本保证、强保证与不抛异常保证；`copy-and-swap` 用 `noexcept` 的 `swap` 实现强保证；移动、交换、析构应尽量避免抛异常。
- `unique_ptr` 是独占所有权、仅可移动、通常与裸指针同大小的零开销抽象；自定义删除器要匹配分配方式，数组用 `unique_ptr<T[]>`。
- `shared_ptr` 由对象指针与控制块指针组成；控制块维护强/弱原子计数，对象在强计数归零时销毁，控制块在弱计数归零后释放；拷贝 `shared_ptr` 有原子 RMW 开销。
- `make_shared` 合并控制块与对象为单次分配；`weak_ptr` 不增加强计数，用 `lock()` 安全升级，是打破循环引用与观察者模式的首选；`enable_shared_from_this` 解决“从对象内部取回正确 `shared_ptr`”。

## 动手练习与思考题

**练习 1（析构顺序追踪）**：下面程序在没有异常时输出什么？若 `work()` 在构造 `tmp` 之后抛出异常，输出又是什么？请解释 `Transaction` 的析构函数为何不会在构造 `db_` 抛异常时执行。

```cpp
struct Tx {
    Resource db{"db"}, file{"file"};
    Tx() { std::cout << "begin\n"; }
    ~Tx() { std::cout << "end\n"; }
};
void work() {
    Resource tmp{"tmp"};
    throw std::runtime_error("boom");
}
int main() {
    try { Tx tx; work(); } catch (...) {}
}
```

<details>
<summary>参考答案与解题思路</summary>

正常路径不会到达：`work()` 必定抛出，因此输出为构造 `db`、`file`、`begin`、`tmp`，然后异常触发栈展开：`tmp` 析构，接着 `Tx` 析构（`end`），再按成员逆序析构 `file`、`db`，最后异常被 `catch (...)` 捕获。

若 `db_` 的构造函数本身抛出，则 `Tx` 的构造函数没有完成，`~Tx()` 不会执行；但 `db_` 构造失败时它自身也没有完整构造，已经构造完成的成员才被析构，未构造的成员没有析构义务。这也是为什么构造函数内不能依赖“反正析构会清理”：只有完整构造的对象才拥有析构保证。

</details>

**练习 2（引用计数追踪）**：执行下列代码，写出每一行输出，并解释为什么 `use_count()` 在 `b` 处是 2、在 `a` 处是 1；若把 `prev` 改成 `shared_ptr<Node>`，最后会输出什么？

```cpp
auto a = std::make_shared<Node>("A");
auto b = std::make_shared<Node>("B");
a->next = b;
b->prev = a;
std::cout << a.use_count() << ' ' << b.use_count() << '\n';
{
    auto locked = b->prev.lock();
    std::cout << locked->name << '\n';
}
a.reset();
std::cout << b.use_count() << '\n';
b.reset();
```

<details>
<summary>参考答案与解题思路</summary>

输出为 `1 2`、`A`、`1`。`A` 只由 `a` 强引用，所以计数为 1；`B` 同时由 `b` 与 `a->next` 强引用，计数为 2。`locked` 在作用域结束时释放，不改变 `a` 的长期计数；`a.reset()` 后 `A` 强计数归零，析构 `A` 并释放 `next`，于是 `B` 计数从 2 降为 1；`b.reset()` 后 `B` 析构。

若 `prev` 也是 `shared_ptr`，则 `A` 还由 `b->prev` 强引用，`B` 还由 `a->next` 强引用；两次 `reset` 后计数都为 1，两个对象都不会析构，形成循环泄漏。此时应把其中一个方向改为 `weak_ptr`，并在需要访问时 `lock()`。

</details>

**练习 3（修 bug）**：指出下面代码中的至少三处问题，并给出修正：

```cpp
struct Session : std::enable_shared_from_this<Session> {
    std::shared_ptr<Session> self() { return std::shared_ptr<Session>(this); }
};
int main() {
    Session local;
    auto p = local.self();
    auto q = std::shared_ptr<Session>(new Session());
    auto r = q->self();
}
```

<details>
<summary>参考答案与解题思路</summary>

1. `std::shared_ptr<Session>(this)` 绕过 `enable_shared_from_this`，会为 `local` 创建独立控制块；`local` 是栈对象，离开作用域还会自动析构，`shared_ptr` 再 `delete` 一次，必然崩溃。应改用 `shared_from_this()`，且必须确保对象由 `shared_ptr` 管理。
2. 对栈对象 `local` 调用 `shared_from_this()` 也不合法：`local` 没有被 `shared_ptr` 接管，内部 `weak_this` 未绑定，会抛 `bad_weak_ptr`。应通过 `std::make_shared<Session>()` 创建对象。
3. `q->self()` 应返回 `shared_from_this()`；若 `Session` 的 `self()` 仍返回 `shared_ptr<Session>(this)`，会与 `q` 形成两个控制块，导致 double free。此外，`q` 与 `r` 同时持有对象时，应正确共享同一控制块。

修正版：

```cpp
struct Session : std::enable_shared_from_this<Session> {
    std::shared_ptr<Session> self() { return shared_from_this(); }
};
int main() {
    auto p = std::make_shared<Session>();
    auto q = p->self();   // 共享同一控制块
}
```

若在构造函数中调用 `self()`，同样会抛 `bad_weak_ptr`；需要延后到对象完全构造并被 `shared_ptr` 接管之后。

</details>

**练习 4（手写 weak_ptr 扩展）**：在上文 `SharedPtr` 的控制块基础上，增加 `WeakPtr<T>`，要求支持默认构造、从 `SharedPtr` 构造、`lock()` 返回 `SharedPtr`、`expired()` 判断，并保证对象强计数归零后控制块仍被弱引用保活。请描述需要修改的计数协议，并写出 `lock()` 的关键代码（伪代码即可）。

<details>
<summary>参考答案与解题思路</summary>

计数协议：

- 创建 `SharedPtr` 时：`strong = 1`，`weak = 1`（隐式弱引用，保证控制块在对象存活期间有效）。
- `SharedPtr` 拷贝：`strong++`；销毁：`strong--`，若变为 0 则析构对象并执行一次“隐式弱引用释放”（`weak--`）。
- `WeakPtr` 构造：`weak++`（不改变 `strong`）；销毁：`weak--`，若变为 0 且 `strong == 0` 则释放控制块。
- 对象强计数归零后，控制块仍保留，`WeakPtr::lock()` 通过检查 `strong > 0` 决定是否成功升级。

`lock()` 必须避免竞态：先读取强计数，若大于 0 再尝试原子加 1；由于对象可能在其间被销毁，单靠“先读后加”不够，常见简化做法是用 `compare_exchange` 循环或对计数操作使用 `memory_order_acq_rel` 并配合“强计数为 0 后不再增加”的协议。教学实现可以这样写：

```cpp
std::shared_ptr<T> lock() const {
    if (!cb_) return {};
    int count = cb_->strong.load(std::memory_order_relaxed);
    while (count > 0) {
        if (cb_->strong.compare_exchange_weak(count, count + 1,
                std::memory_order_acq_rel, std::memory_order_relaxed)) {
            return SharedPtr<T>(cb_); // 内部接管已加的一次强引用
        }
    }
    return {};
}
```

真实标准库在对象析构后仍允许 `weak_ptr` 存在，但会通过“强计数为 0 时不再允许新增强引用”以及释放顺序保证 `lock()` 不会复活对象；同时 `weak` 计数包含隐式弱引用，最后一个 `WeakPtr` 释放时才释放控制块。若只增加 `WeakPtr` 而不处理隐式弱引用，控制块可能在 `SharedPtr` 仍存在时被错误释放。

</details>
