---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 3
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 03 · 值类别、移动语义与完美转发
summary: 把 std::move 还原成一次 static_cast，从值类别、noexcept、返回值优化讲到引用折叠与完美转发；附构造计数、性能实测、排错命令、面试速查和二十分钟实战。
---

## 本章目标与前置知识

“移动”经常被误解成一种特殊操作：似乎 `std::move(x)` 会执行搬家，返回语句会自动调用移动构造，转发只需要一路 `std::move`。真相更朴素：C++11 先定义了表达式的**值类别**，再规定“用右值初始化对象时可以调用移动构造”；`std::move` 只做一次到右值引用的类型转换，真正的搬不搬、搬几次，取决于重载决议、`noexcept` 与编译器是否省略临时对象。把这些规则串起来，才能解释为什么有时“明明写了 move 却还是拷贝”，为什么 `return std::move(x)` 反而更慢，以及为什么 `emplace_back` 能少一次构造。工程里传大 buffer、搬容器、做工厂函数、排查“为什么扩容时性能掉了一半”，都绕不开这章。

读完本章你应当能够：

- 用“有无身份、能否被移动”判断表达式的值类别，能预测 `decltype` 结果与重载选择。
- 说清 `std::move` 只是 `static_cast<T&&>`，手写正确的移动构造/赋值并标 `noexcept`，判断容器扩容为什么会拷贝。
- 复述五法则/零法则，预判 RVO/NRVO 与 C++17 强制复制省略下到底发生几次构造。
- 推导引用折叠四条规则，识别万能引用，用 `std::forward` 写对完美转发，避开重复转发与误用 `move`。
- 用构造计数与微基准比较 `push_back`/`emplace_back`、vector 扩容与字符串传参的成本，并解释实测结果。
- 面试时讲清移动后源对象的状态、`noexcept` 对容器的影响、`return std::move` 的坑和万能引用的识别条件。

**前置知识**：第 1 章的翻译单元与 ODR；第 2 章的 RAII、析构顺序与 `noexcept` 基础。示例以 C++17 为准，性能数据在 x86-64 + Clang 17 `-O2` 下测得。

## 程序员视角：这章用在哪

**最常见的工作场景是“少拷一次大对象”。** 图像/音视频帧、网络包、大 `std::string`、`std::vector` 缓冲区、数据库查询结果，动辄几十 KB 到几十 MB。函数按值接收参数、容器扩容、工厂返回对象，每一次拷贝都可能是 `memcpy` 级别的成本。移动语义让“把指针/句柄交给下一个对象”成为可能：`unique_ptr` 在函数间转移、`std::vector<std::string>` 扩容只搬指针、`push_back(std::move(buf))` 把大 buffer 直接过户。理解这套规则后，你会自然写出“只读传 `const&`、接管所有权按值接收再 move、返回局部对象不写 move”的代码。

**第二个场景是性能调优与“反直觉”排查。** 线上 profile 发现 `std::vector` 扩容时大量 `memcpy`，或者 `push_back` 的耗时远超预期；原因可能只是自定义类型的移动构造忘了 `noexcept`，导致 vector 为了保证强异常安全退回复制。反过来，给一个 8 字节的小结构体写移动构造、在热点里到处 `std::move`，收益几乎为零甚至更慢：对 trivially copyable 类型，移动就是拷贝；短字符串走 SSO 时，移动也要搬内部小缓冲。移动不是免费午餐，收益来自“转移堆资源”而不是“语法上写了 move”。

**第三个场景是面试与代码评审。** 值类别、万能引用、引用折叠、完美转发、`return std::move`、`emplace_back` 与 `push_back`、移动后源对象状态，是 C++ 面试区分度最高的一组题。评审里也常看到“转发函数里顺手写了 `std::move(arg)`，结果把调用方的左值搬空”“给移动构造标了 `noexcept`，但内部 `push_back` 可能抛，异常直接 terminate”这类问题。能结合构造计数和一张值类别图讲清楚，比背“移动就是右值转换”有说服力。

- **后端/基础架构**：消息/请求对象在队列与线程间转移、配置与缓存的大块数据传递、`unique_ptr` 工厂与 PImpl；性能瓶颈常在拷贝与扩容。
- **音视频/图形/客户端**：帧缓冲、纹理、顶点数组、解码后的 `std::vector` 用移动过户；渲染热路径避免按值传 `shared_ptr`/大对象；帧率掉一半时先看拷贝与分配。
- **数据/推理应用**：张量/特征向量、批量数据缓冲区在预处理与模型入口间移动；大对象返回用 RVO，少写无谓的 `std::move`。
- **面试**：值类别、`std::move` 语义、`noexcept` 与 vector、NRVO、万能引用识别、`std::forward`、五法则/零法则几乎必问。
- **可以先跳过**：标准里值类别的精确条款措辞（如 `throw` 表达式的类别）、`std::move_if_noexcept` 的实现源码、内存序与微基准统计细节；先抓住“move 只是转换、noexcept 决定容器策略、转发按 T 还原类别”。

## 值类别：表达式除了类型还有“值类别”

每个 C++ 表达式都有两个属性：**类型**与**值类别**。类型描述“它是什么”，值类别描述“它指向哪个对象、能否被移动”。C++11 把值类别分成三层：

- **lvalue（左值）**：有身份（可取地址、能定位到某个对象），通常不能直接从它“搬走”资源；如变量名 `x`、`*p`、`a[0]`、字符串字面量 `"abc"`（类型是 `const char[4]` 的左值）。
- **xvalue（将亡值）**：有身份，但被标记为“可以搬走”；如 `std::move(x)`、`static_cast<T&&>(x)`、返回 `T&&` 的函数调用。
- **prvalue（纯右值）**：没有身份，代表一个待初始化的值；如 `x + 1`、`T{}`、返回 `T` 的函数调用（C++17 起 non-reference 返回都是 prvalue）。

两组上位概念：**glvalue** 强调“有身份”（能取地址、能绑定到引用），**rvalue** 强调“可作为移动来源”。xvalue 同时属于两者；prvalue 在 C++17 的“保证复制省略”下不再是一个临时对象，而是“初始化目标对象的配方”，但它仍是 rvalue。这个细节解释了为什么 `T x = T(T())` 在 C++17 可以零拷贝/零移动。

<details>
<summary>数学推导（可选看）：glvalue、rvalue 与三种值类别的集合关系</summary>

C++11 用两个集合描述值类别，lvalue / xvalue / prvalue 是三个互不相交的基本类别：

$$
\text{glvalue} = \text{lvalue} \cup \text{xvalue}, \qquad
\text{rvalue} = \text{prvalue} \cup \text{xvalue}
$$

- **glvalue** 的共同点是“有身份”：能取地址、能绑定到非 `const` 左值引用。lvalue 与 xvalue 都有身份，所以都属于 glvalue。
- **rvalue** 的共同点是“可作为移动来源”：prvalue 与 xvalue 都可以绑定到右值引用，也都能触发移动构造的重载选择。
- **xvalue** 是两者的交集：它既有身份（能定位到对象），又被显式标记为“可以搬走”，因此 `std::move(x)` 的结果既能绑定 `T&&`，也仍然描述原来的那个对象。
- **prvalue** 只有“值”没有身份。C++17 之前，`T{}` 会先物化一个临时对象再拷贝/移动到目标；C++17 的保证复制省略规定，用 prvalue 初始化同类型目标时直接在目标存储中构造，不再需要可访问的拷贝/移动构造函数。

把这张集合图记住，就能判断 `decltype` 与重载：表达式是 lvalue 还是 xvalue 决定 `decltype` 得到 `T&` 还是 `T&&`；prvalue 得到 `T`。

</details>

```svg
<!-- caption: 图 3-1：C++ 值类别分类（glvalue / rvalue）与 lvalue / xvalue / prvalue 的典型表达式 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">表达式值类别：先分类，再谈移动</text>

  <!-- bracket labels -->
  <line x1="70" y1="58" x2="510" y2="58" stroke="var(--svg-accent)" stroke-width="2"/>
  <line x1="70" y1="50" x2="70" y2="66" stroke="var(--svg-accent)" stroke-width="2"/>
  <line x1="510" y1="50" x2="510" y2="66" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="290" y="44" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">glvalue：有身份，可取地址</text>

  <line x1="310" y1="80" x2="750" y2="80" stroke="var(--svg-rose)" stroke-width="2"/>
  <line x1="310" y1="72" x2="310" y2="88" stroke="var(--svg-rose)" stroke-width="2"/>
  <line x1="750" y1="72" x2="750" y2="88" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="530" y="103" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">rvalue：可作为移动来源</text>

  <!-- 3 cards -->
  <rect x="50" y="112" width="240" height="112" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="170" y="136" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">lvalue（左值）</text>
  <text x="170" y="158" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">x, *p, a[0], "abc"</text>
  <text x="170" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">有名字、有稳定地址</text>
  <text x="170" y="198" text-anchor="middle" font-size="10" fill="var(--svg-muted)">不能自动作为移动来源</text>
  <text x="170" y="216" text-anchor="middle" font-size="10" fill="var(--svg-ink)">T&amp; / const T&amp; 绑定</text>

  <rect x="296" y="112" width="216" height="112" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="404" y="136" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-amber)">xvalue（将亡值）</text>
  <text x="404" y="158" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">std::move(x)</text>
  <text x="404" y="176" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">static_cast&lt;T&amp;&amp;&gt;(x)</text>
  <text x="404" y="198" text-anchor="middle" font-size="10" fill="var(--svg-muted)">有身份，但被标记为可搬走</text>
  <text x="404" y="216" text-anchor="middle" font-size="10" fill="var(--svg-ink)">T&amp;&amp; 优先绑定</text>

  <rect x="518" y="112" width="232" height="112" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="634" y="136" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">prvalue（纯右值）</text>
  <text x="634" y="158" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">x + 1, T{}, f()</text>
  <text x="634" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">没有身份，是待初始化的值</text>
  <text x="634" y="198" text-anchor="middle" font-size="10" fill="var(--svg-muted)">C++17 起直接初始化目标</text>
  <text x="634" y="216" text-anchor="middle" font-size="10" fill="var(--svg-ink)">T&amp;&amp; / const T&amp; 绑定</text>

  <!-- bottom notes -->
  <rect x="50" y="246" width="700" height="88" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="268" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">两个高频混淆点</text>
  <text x="70" y="290" font-size="10.5" fill="var(--svg-ink)">• decltype(x) 对未加括号的 id-expression 特殊处理：得到声明类型 int；decltype((x)) 得到 int&amp;。</text>
  <text x="70" y="312" font-size="10.5" fill="var(--svg-ink)">• std::move(x) 只是 static_cast&lt;T&amp;&amp;&gt;(x)，不执行任何成员搬迁；真正搬运发生在重载决议选中移动构造/赋值后。</text>
</svg>
```

### `decltype` 的两套规则

`decltype` 的推导结果取决于表达式写法，规则只有两条，但必须记牢：

1. 若表达式是**未加括号的 id-expression**（变量名、成员名）或未加括号的类成员访问，`decltype` 得到该实体声明时的类型：`decltype(x)` 为 `int`，`decltype(std::move(x))` 为 `int&&`（`std::move(x)` 是函数调用，不适用 id-expression 特例，按表达式值类别推导）。
2. 其余表达式：若值类别为 lvalue，得到 `T&`；若为 xvalue，得到 `T&&`；若为 prvalue，得到 `T`。加一对括号，`(x)` 就变成 lvalue 表达式，因此 `decltype((x))` 为 `int&`。

下面的程序用重载决议验证值类别，并用 `static_assert` 验证 `decltype`。对 `int` 与 `const int` 分别提供 `T&`、`const T&`、`T&&`、`const T&&` 四个重载，绑定优先级会直接暴露表达式属于哪一类。

```cpp
#include <iostream>
#include <type_traits>
#include <utility>

void show(const char* tag, int&) { std::cout << tag << " -> int&\n"; }
void show(const char* tag, const int&) { std::cout << tag << " -> const int&\n"; }
void show(const char* tag, int&&) { std::cout << tag << " -> int&&\n"; }
void show(const char* tag, const int&&) { std::cout << tag << " -> const int&&\n"; }

int main() {
    int x = 10;
    const int cx = 20;

    show("x", x);
    show("cx", cx);
    show("std::move(x)", std::move(x));
    show("std::move(cx)", std::move(cx));
    show("x + 1", x + 1);

    static_assert(std::is_same_v<decltype(x), int>);
    static_assert(std::is_same_v<decltype((x)), int&>);
    static_assert(std::is_same_v<decltype(std::move(x)), int&&>);
    static_assert(std::is_same_v<decltype(x + 1), int>);
    std::cout << "decltype checks passed\n";
}
```

预期输出：

```text
x -> int&
cx -> const int&
std::move(x) -> int&&
std::move(cx) -> const int&&
x + 1 -> int&&
decltype checks passed
```

注意 `std::move(cx)`：`cx` 是 `const int`，`std::move` 把它转换成 `const int&&`，因此只能匹配 `const int&&` 重载；后续若用它构造对象，会选中 `const T&` 拷贝构造而不是移动构造。**`std::move` 不会移除 `const`**，对 `const` 对象“移动”通常退化成拷贝。字符串字面量、函数名、数组名在多数表达式里会退化（decay），但在 `decltype`、`sizeof`、绑定引用等语境下仍保留原类型，这也是模板推导里要留意的边界。

## `std::move` 只是转换：移动构造与五法则

标准库中 `std::move` 的实现等价于 `return static_cast<std::remove_reference_t<T>&&>(t);`（模板参数与 `noexcept` 略）。

它不访问对象、不修改成员，只返回一个右值引用。真正“搬走资源”的是随后被调用的**移动构造**或**移动赋值**：典型实现把 `other` 的指针/句柄复制给自己，再把 `other` 置为可析构的空状态。因此移动一个对象至少要满足两条契约：

- **资源转移后，源对象仍处于有效但未指定的状态**：可以析构、可以赋值、可以调用不带前提条件的成员函数（如 `empty()`），但不要假设它仍是原值，更不要读它的业务数据。
- **移动操作应尽量 `noexcept`**：它通常只复制指针/整数、不分配内存，没有理由抛异常；标记 `noexcept` 后，`std::vector` 扩容、`std::sort` 重排等算法才敢放心使用移动。

### 为什么 `noexcept` 会改变容器行为

`std::vector` 扩容时要把旧元素搬到新缓冲区。若元素的移动构造被编译器判定为“可能抛异常”，而元素又支持拷贝构造，标准库为保持**强异常安全保证**，会选择**拷贝**旧元素：因为拷贝中途抛出时，旧缓冲区还在，可以回滚；移动中途抛出则源元素可能已被破坏，难以恢复。于是出现一个反直觉现象：**你写了移动构造，但 vector 扩容仍然拷贝**，只因为忘了 `noexcept`。`std::move_if_noexcept` 正是这一决策的具象化：对“移动可能抛且可拷贝”的类型返回 `const T&`，否则返回 `T&&`。

下面的程序用三种类型验证：`Tracked` 统计 `emplace_back` 与 `push_back` 的构造次数；`CopyFallback` 的移动构造不标 `noexcept` 且拷贝可用，扩容时被拷贝；`MoveNothrow` 删除拷贝并给移动构造标 `noexcept`，扩容时只能移动。

```cpp
#include <iostream>
#include <utility>
#include <vector>

struct Tracked {
    int id;
    explicit Tracked(int i) : id(i) { std::cout << "  ctor " << id << '\n'; }
    Tracked(const Tracked& o) : id(o.id) { std::cout << "  copy " << id << '\n'; }
    Tracked(Tracked&& o) noexcept : id(o.id) {
        o.id = -1;
        std::cout << "  move " << id << '\n';
    }
    ~Tracked() = default;
};

struct CopyFallback {
    int id;
    explicit CopyFallback(int i) : id(i) {}
    CopyFallback(const CopyFallback& o) : id(o.id) {
        std::cout << "  copy-fallback " << id << '\n';
    }
    CopyFallback(CopyFallback&& o) : id(o.id) {
        std::cout << "  move-throwing " << id << '\n';
    }
};

struct MoveNothrow {
    int id;
    explicit MoveNothrow(int i) : id(i) {}
    MoveNothrow(const MoveNothrow&) = delete;
    MoveNothrow(MoveNothrow&& o) noexcept : id(o.id) {
        o.id = -1;
        std::cout << "  move-noexcept " << id << '\n';
    }
};

int main() {
    std::cout << "[emplace_back vs push_back]\n";
    {
        std::vector<Tracked> v;
        v.reserve(4);
        std::cout << "emplace_back(1):\n";
        v.emplace_back(1);
        std::cout << "push_back(std::move(temp)):\n";
        Tracked temp(2);
        v.push_back(std::move(temp));
        std::cout << "  temp.id after move=" << temp.id << '\n';
        std::cout << "  size=" << v.size() << ", capacity=" << v.capacity() << '\n';
    }

    std::cout << "[relocation: throwing move + copy available]\n";
    {
        std::vector<CopyFallback> v;
        v.reserve(1);
        v.emplace_back(10);
        v.reserve(2);
    }

    std::cout << "[relocation: noexcept move, copy deleted]\n";
    {
        std::vector<MoveNothrow> v;
        v.reserve(1);
        v.emplace_back(20);
        v.reserve(2);
    }
}
```

预期输出：

```text
[emplace_back vs push_back]
emplace_back(1):
  ctor 1
push_back(std::move(temp)):
  ctor 2
  move 2
  temp.id after move=-1
  size=2, capacity=4
[relocation: throwing move + copy available]
  copy-fallback 10
[relocation: noexcept move, copy deleted]
  move-noexcept 20
```

`emplace_back(1)` 直接在 vector 的存储里构造 `Tracked`，只调用一次构造函数；`push_back(std::move(temp))` 先把 `temp` 移动构造到容器里，源 `temp` 的 `id` 变为 -1，随后 `temp` 析构。两者都只发生一次移动/构造，但 `push_back(Tracked(2))` 还会先构造一个临时对象，再移动进容器，多一次构造与析构（上面的 `temp` 版本把构造拆开演示，便于观察源对象）。`reserve(1)` 后 `reserve(2)` 强制发生重定位：`CopyFallback` 的移动构造未标 `noexcept`，vector 选择拷贝；`MoveNothrow` 没有拷贝可用，只能移动，且因为移动 `noexcept`，容器能保持强保证。

### 五法则与零法则

**五法则（Rule of Five）**：如果类需要自定义析构函数、拷贝构造、拷贝赋值、移动构造、移动赋值中的任何一个，通常需要把五个都审视一遍。原因在于这些操作共同定义“资源归谁所有、如何复制、如何转移、何时释放”；只写析构不写拷贝会导致浅拷贝与 double free，只写移动不写拷贝会让拷贝静默失效，移动构造不 `noexcept` 又会让容器退回复制。

**零法则（Rule of Zero）**：更好的做法是让资源由 `std::unique_ptr`、`std::shared_ptr`、`std::vector`、`std::string` 等 RAII 成员托管，类本身不写析构/拷贝/移动，由编译器生成正确的默认实现。零法则不是“逃避五法则”，而是把资源管理下沉到已经验证过的组件；只有实现自定义容器、句柄或性能敏感的资源包装时才手写五件套。

手写移动赋值时注意三点：先处理自赋值（`if (this != &other)` 或先构造临时对象再交换），避免释放自身资源后读到已失效的 `other`；释放当前资源；把 `other` 置为合法空状态。若用 copy-and-swap（第 2 章），按值传参再 `swap` 可同时正确处理自赋值与异常安全，但会多一次移动；是否采用取决于类型成本与是否追求强保证。一个常见的小技巧是用 `std::exchange` 在移动赋值里“取走并置空”指针：

```cpp
Widget& operator=(Widget&& other) noexcept {
    if (this != &other) {
        delete[] data_;
        data_ = std::exchange(other.data_, nullptr);
        size_ = std::exchange(other.size_, 0);
    }
    return *this;
}
```

## 复制省略：RVO、NRVO 与 C++17 的保证

返回一个对象时，编译器可以在调用方目标存储中直接构造它，跳过拷贝/移动。这类优化分两种：

- **RVO（Return Value Optimization）**：返回 prvalue，如 `return T(args...);` 或 `return T{};`，直接在目标位置构造，C++17 起对“用 prvalue 初始化同类型对象”是**强制省略**，不再要求类型可拷贝/可移动。
- **NRVO（Named Return Value Optimization）**：返回具名局部变量，如 `return local;`。这是**可选优化**，编译器可能省略，也可能不省略；若不省略，则用移动（若可用）或拷贝构造返回值。

把几种写法放在一张表里：

| 写法 | C++17 下的规则 | 构造/移动次数 |
| --- | --- | --- |
| `return T{};`（返回 prvalue） | 直接用 prvalue 初始化返回目标，强制省略 | 0 次拷贝/移动 |
| `T x = T(T());` | 同上，直接用 prvalue 初始化 `x` | 0 次拷贝/移动 |
| `return local;`（具名局部变量） | NRVO 可选；若省略则 0 次，否则隐式移动（无移动时退回拷贝），均要求可访问 | 0 或 1 次 |
| `return std::move(local);` | 显式把局部变量变成 xvalue，阻止 NRVO | 1 次移动 |
| `T x = std::move(y);` | 显式移动构造，不适用省略 | 1 次移动 |

例如把拷贝与移动都删除的 `NonMovable`，在 C++17 下写 `NonMovable make() { return NonMovable{}; }` 与 `NonMovable x = make();` 仍然合法，因为 `make()` 返回 prvalue，直接初始化 `x`，不调用拷贝/移动；在 C++14 中则因缺少可用的拷贝/移动构造而编译失败。C++17 的强制省略针对的是 prvalue 直接初始化目标对象，而不是“函数返回一定会省略具名变量”。

需要特别注意 NRVO 的可访问性检查：标准要求先按“把局部变量当右值”做一次重载决议，再按左值做一次；**即使编译器最终省略了拷贝，所选构造函数也必须可访问**。所以 `NonMovable x; return x;` 按标准是 ill-formed，不能指望“编译器会帮我省略”。因此：

- `return NonMovable{};`（prvalue）可靠地零拷贝；`return std::move(local);` 会阻止 NRVO，若局部变量是具名对象，返回类型需可移动；对 `const` 局部变量或非移动类型，反而可能导致编译失败或退回复制。
- 返回 `std::unique_ptr` 等仅移动类型时，`return local;` 在 NRVO 未发生时使用移动，因此合法；不要画蛇添足写 `return std::move(local);`。
- C++17 后，`T x = T(T())`、`T x = f();`（`f` 返回 `T`）都不再调用拷贝/移动；但 `T x = std::move(y);` 仍是显式移动构造，不享受省略。
- 不要用 `-fno-elide-constructors` 去“验证”C++17 的保证：它最多影响可选省略，强制省略由语言规则保障。

**实践建议**：按值返回局部对象，直接 `return local;`；需要返回已有对象且要转移所有权时，若 `obj` 是右值引用参数或确定即将销毁的对象，写 `return std::move(obj);`；不要把 `std::move` 当成“更快的 return”。

## 引用折叠、万能引用与完美转发

### 引用折叠：`&` 与 `&&` 的四条规则

C++ 不允许“引用的引用”作为类型出现，但模板推导会产生形如 `T&&` 的组合。记法可以总结为：**只要有一个是左值引用，结果就是左值引用；只有两个都是右值引用，结果才是右值引用**。当模板参数 `T` 从实参推导时，实参是左值则 `T` 被推导为 `T&`，于是 `T&&` 折叠成 `T&`；实参是右值则 `T` 被推导为非引用类型，`T&&` 保持为右值引用。展开后的四条规则和推导过程如下。

<details>
<summary>数学推导（可选看）：引用折叠四条规则与万能引用的推导</summary>

C++ 不允许“引用的引用”作为类型出现，但模板推导会产生形如 `T&&` 的组合。标准规定：

$$
T\& \& \to T\&,\quad T\& \&\& \to T\&,\quad
T\&\& \& \to T\&,\quad T\&\& \&\& \to T\&\&
$$

记法：只要有一个是左值引用，结果就是左值引用；只有两个都是右值引用，结果才是右值引用。

对函数模板 `template <typename T> void f(T&& arg)`：

- 传入左值 `int x`：`T` 被推导为 `int&`，形参类型是 `int& &&`，折叠为 `int&`，所以 `arg` 是左值引用。
- 传入右值 `42`：`T` 被推导为 `int`，形参类型是 `int&&`，`arg` 是右值引用。
- 传入 `const int` 左值：`T` 推导为 `const int&`，形参是 `const int&`。
- 传入 `const int` 右值：`T` 推导为 `const int`，形参是 `const int&&`。

模板参数之外的 `T&&` 不参与这种推导：类模板参数 `T` 在实例化时已经确定，`T&&` 只是普通的右值引用；`const T&&` 因为带 `const` 不能绑定非 `const` 左值，也不是万能引用；具体类型 `std::vector<T>&&` 同样只是右值引用。`auto&&` 的推导规则类似 `T&&`，所以 `auto&& x = expr;` 是万能引用，常用于泛型 lambda 与范围 `for`。函数返回类型里的 `T&&` 不会从实参推导，不适用。

`std::forward<T>(arg)` 的实现可理解为：如果 `T` 是左值引用，`static_cast<T&&>(arg)` 折叠为左值引用并返回左值；否则返回右值引用。它解决的是“中间层函数接收了 `T&&`，但形参本身有名字，在函数体里是左值”的问题——直接把 `arg` 传给下一层会变成拷贝，必须用 `forward` 恢复调用方传入时的值类别。

</details>

```svg
<!-- caption: 图 3-2：万能引用的推导、引用折叠与 std::forward 的条件转换路径 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">T&amp;&amp; 的推导、引用折叠与 std::forward</text>

  <!-- template box -->
  <rect x="26" y="50" width="250" height="62" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="151" y="73" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">template &lt;class T&gt;</text>
  <text x="151" y="94" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">void f(T&amp;&amp; arg)</text>

  <!-- two branches -->
  <rect x="26" y="138" width="250" height="92" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="151" y="160" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">传左值：int x</text>
  <text x="151" y="180" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T = int&amp;</text>
  <text x="151" y="198" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T&amp;&amp; = int&amp; &amp;&amp; → int&amp;</text>
  <text x="151" y="218" text-anchor="middle" font-size="10" fill="var(--svg-muted)">形参是左值引用</text>

  <rect x="26" y="246" width="250" height="88" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="151" y="268" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">传右值：42 或 std::string()</text>
  <text x="151" y="288" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T = int</text>
  <text x="151" y="306" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T&amp;&amp; = int&amp;&amp;</text>
  <text x="151" y="324" text-anchor="middle" font-size="10" fill="var(--svg-muted)">形参是右值引用</text>

  <!-- collapse rules -->
  <rect x="316" y="50" width="458" height="128" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="545" y="73" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">引用折叠：有左值引用即左值引用</text>
  <text x="342" y="100" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T&amp; &amp;   → T&amp;</text>
  <text x="342" y="122" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T&amp; &amp;&amp;  → T&amp;</text>
  <text x="552" y="100" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T&amp;&amp; &amp;  → T&amp;</text>
  <text x="552" y="122" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T&amp;&amp; &amp;&amp; → T&amp;&amp;</text>
  <text x="545" y="152" text-anchor="middle" font-size="10" fill="var(--svg-muted)">注意：只有 T 是“被推导的模板参数”时，T&amp;&amp; 才是万能引用；const T&amp;&amp;、非模板 T&amp;&amp; 都不是</text>

  <!-- forward -->
  <rect x="316" y="198" width="458" height="136" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="545" y="220" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">std::forward&lt;T&gt;(arg)：按 T 条件转换，保留值类别</text>
  <text x="334" y="246" font-size="10.5" fill="var(--svg-ink)">如果 T 是左值引用（T = U&amp;）：forward 返回 U&amp;，传下去仍是左值</text>
  <text x="334" y="270" font-size="10.5" fill="var(--svg-ink)">如果 T 不是引用（T = U）：forward 返回 U&amp;&amp;，传下去仍是右值</text>
  <rect x="334" y="286" width="420" height="34" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="544" y="308" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">Sink(std::forward&lt;Args&gt;(args)...) → 拷贝构造 or 移动构造</text>
</svg>
```

### 万能引用的识别与 `std::forward`

**万能引用（forwarding reference）** 必须同时满足：参数写在函数模板中，形如 `T&&`，且 `T` 是当前函数模板的模板参数并参与推导。常见陷阱：

- `void f(T&& x)` 在类模板里，若 `T` 是类模板参数而非函数模板参数，则只是普通右值引用；
- `void f(const T&& x)` 带 `const`，无法绑定非 `const` 左值，不是万能引用；
- `std::vector<T>&& v` 是具体类型的右值引用，不是万能引用；
- `auto&& x = expr;` 是万能引用（`auto` 推导规则类似 `T&&`），常用于泛型 lambda 与范围 `for`；
- 函数返回类型中的 `T&&` 不会发生实参推导，不适用。

`std::forward<T>(arg)` 的实现可理解为：如果 `T` 是左值引用，`static_cast<T&&>(arg)` 折叠为左值引用并返回左值；否则返回右值引用。它解决的是“中间层函数接收了 `T&&`，但形参本身有名字，在函数体里是左值”的问题——直接把 `arg` 传给下一层会变成拷贝，必须用 `forward` 恢复调用方传入时的值类别。`std::move` 则不管原来的类别，强制转成右值；二者适用范围不同：

| 工具 | 作用 | 适用场景 |
| --- | --- | --- |
| `std::move(x)` | 无条件转换为右值引用 | 明确要移交所有权：局部对象、容器元素、接收的右值参数 |
| `std::forward<T>(x)` | 按 `T` 条件转换，保留左/右值 | 模板中间层转发参数，只在 `T` 为万能引用参数时使用 |

**不要对同一个转发参数多次 `forward`**，否则第一次可能已经把它移空，第二次再转发就是移动一个空壳；参数包的展开也一样，`std::forward<Args>(args)...` 每个参数恰好转发一次。**不要用 `std::move` 代替 `std::forward`**：对左值调用者，`std::move` 会把本应保留的左值变成右值，导致意外移动或编译失败。

下面的程序验证 `T&&` 的推导与 `std::forward` 的转发效果：`probe` 打印 `T` 与形参的类型；`make_sink` 把参数包完美转发给 `Sink` 的 `const string&`/`string&&` 构造函数，分别触发拷贝与移动。

```cpp
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>

template <typename T>
void probe(T&& value) {
    std::cout << "T is lvalue-ref: " << std::is_lvalue_reference_v<T>
              << ", decltype(value) is lvalue-ref: "
              << std::is_lvalue_reference_v<decltype(value)>
              << ", rvalue-ref: "
              << std::is_rvalue_reference_v<decltype(value)> << '\n';
    (void)value;
}

struct Sink {
    std::string data;
    explicit Sink(const std::string& s) : data(s) {
        std::cout << "  copy-construct\n";
    }
    explicit Sink(std::string&& s) : data(std::move(s)) {
        std::cout << "  move-construct\n";
    }
};

template <typename... Args>
Sink make_sink(Args&&... args) {
    return Sink(std::forward<Args>(args)...);
}

int main() {
    std::string name = "hello";
    std::cout << "probe(name):\n";
    probe(name);
    std::cout << "probe(std::string(\"temp\")):\n";
    probe(std::string("temp"));

    std::cout << "make_sink(name):\n";
    auto a = make_sink(name);
    std::cout << "make_sink(std::string(\"world\")):\n";
    auto b = make_sink(std::string("world"));
    std::cout << "result: " << a.data << ' ' << b.data << '\n';
}
```

预期输出：

```text
probe(name):
T is lvalue-ref: 1, decltype(value) is lvalue-ref: 1, rvalue-ref: 0
probe(std::string("temp")):
T is lvalue-ref: 0, decltype(value) is lvalue-ref: 0, rvalue-ref: 1
make_sink(name):
  copy-construct
make_sink(std::string("world")):
  move-construct
result: hello world
```

对着输出复述一遍：传 `name` 时 `T = std::string&`，`T&&` 折叠为 `std::string&`，`value` 的类型是左值引用，`make_sink` 转发后匹配 `Sink(const std::string&)`，发生拷贝；传临时字符串时 `T = std::string`，`value` 是右值引用，转发后匹配 `Sink(std::string&&)`，发生移动。若把 `make_sink` 里的 `std::forward` 改成 `std::move`，左值 `name` 也会被当作右值，导致 `Sink` 移走 `name` 的内容，调用方看到 `name` 被清空；若改成直接传 `args...`，右值也会变成左值，两个调用都走拷贝。

## 移动语义性能实测：vector 扩容与字符串传参

移动语义的价值在“资源转移成本远小于复制”时最明显。下面的微基准做两组实验：把 64 KiB 字符串按值传入函数（每次拷贝 64 KiB）与按 `const&` 传入；以及向 `std::vector<int>` 连续 `push_back` 500 万个元素，对比不预留与预留容量。为避免编译器把纯函数调用提升出循环，每轮都会改动字符串首字符；`NOINLINE` 阻止函数被内联。

```cpp
#include <chrono>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

#if defined(_MSC_VER)
#define NOINLINE __declspec(noinline)
#else
#define NOINLINE __attribute__((noinline))
#endif

using Clock = std::chrono::steady_clock;

NOINLINE std::uint64_t by_value(std::string s) {
    return s.size() + static_cast<unsigned char>(s.front());
}
NOINLINE std::uint64_t by_cref(const std::string& s) {
    return s.size() + static_cast<unsigned char>(s.front());
}

int main() {
    constexpr int N = 30000;
    std::string big(64 * 1024, 'x');
    std::uint64_t sink = 0;

    auto t0 = Clock::now();
    for (int i = 0; i < N; ++i) {
        big[0] = static_cast<char>('a' + (i % 26));
        sink += by_value(big);
    }
    auto t1 = Clock::now();
    for (int i = 0; i < N; ++i) {
        big[0] = static_cast<char>('a' + (i % 26));
        sink += by_cref(big);
    }
    auto t2 = Clock::now();

    auto ms = [](auto a, auto b) {
        return std::chrono::duration<double, std::milli>(b - a).count();
    };

    std::cout << "string pass N=" << N << ", payload=64KiB\n";
    std::cout << "  by-value: " << ms(t0, t1) << " ms\n";
    std::cout << "  const-ref: " << ms(t1, t2) << " ms\n";

    constexpr int M = 5000000;
    std::vector<int> no_reserve;
    auto t3 = Clock::now();
    for (int i = 0; i < M; ++i) no_reserve.push_back(i);
    auto t4 = Clock::now();
    std::vector<int> with_reserve;
    with_reserve.reserve(M);
    for (int i = 0; i < M; ++i) with_reserve.push_back(i);
    auto t5 = Clock::now();

    std::cout << "vector<int> push_back M=" << M << "\n";
    std::cout << "  no reserve: " << ms(t3, t4) << " ms\n";
    std::cout << "  reserve: " << ms(t4, t5) << " ms\n";
    std::cout << "sink=" << sink
              << ", check=" << no_reserve.back() + with_reserve.back() << '\n';
}
```

某次 x86-64 / Clang 17 `-O2` 实测输出（耗时随机器与负载变化，数量级与比例更具参考价值）：

```text
string pass N=30000, payload=64KiB
  by-value: 424.258 ms
  const-ref: 0.0793 ms
vector<int> push_back M=5000000
  no reserve: 35.8183 ms
  reserve: 15.812 ms
sink=3938729912, check=9999998
```

解读：

- **字符串传参**：按值接收左值会复制 64 KiB，30000 次约拷贝 1.9 GB，耗时数百毫秒；`const&` 只传引用，几乎只付函数调用与一次 `size/front` 读取的成本。若函数内部需要一份独立副本，按值 + 移动（调用方传右值时）可以避免额外拷贝；若只读，`const&` 或 C++17 `std::string_view` 更合适。传右值临时对象时，按值接收会移动构造形参（若移动 `noexcept`），再在函数内使用；`const&` 也能绑定右值，但若之后要保存副本，仍需拷贝。
- **vector 扩容**：不 `reserve` 时，每次容量不足都要分配新缓冲区并把旧元素移动到新地址；`reserve(M)` 只分配一次，省掉若干次分配与搬移。这里的元素是 `int`，移动/拷贝成本相同，收益主要来自分配与内存复制次数；对 `std::string`、`std::vector` 等重对象，未 `reserve` 造成的搬移成本更高。反过来说，若最终元素数远小于预留量，`reserve` 会浪费内存，应依据实际规模或采用 `shrink_to_fit`（非强制）权衡。
- **`emplace_back` 并非永远更快**：它省掉的是“临时对象 + 移动”这一步，若参数本身就是目标类型、或构造函数被 `explicit`/初始化列表影响，`push_back` 可能同样高效；此外 `emplace_back` 直接调用构造函数，可能绕过 `initializer_list` 的预期行为。应先用计数或 profiler 确认瓶颈，再决定用哪个。
- **移动不是对所有类型都更快**：对 `int`、指针或 POD 小结构体，移动与拷贝生成的指令几乎一样；对开启 SSO 的短 `std::string`，移动仍要复制内部小缓冲，成本与拷贝接近。移动的收益来自“堆资源/句柄所有权的转移”，不是语法上写了 `move` 就自动加速。

> [!NOTE]
> 基准测试必须防止编译器把结果优化掉，也要避免把“构造/拷贝次数”与“时间”混为一谈。对移动语义，统计构造/拷贝/移动次数往往比计时更稳定；计时则要注意缓存、频率、后台负载与测量轮数，最好取多次运行的中位数。

## 面试高频与速查

**Q：lvalue、xvalue、prvalue 怎么区分？`decltype(x)` 和 `decltype((x))` 为什么不同？**

A：看两点：有没有身份（能否取地址/定位到对象），能不能作为移动来源。lvalue 有身份但默认不能搬（变量名、`*p`、`a[0]`）；xvalue 有身份且被标记为可搬（`std::move(x)`、返回 `T&&` 的调用）；prvalue 没有身份，是待初始化的值（`x + 1`、`T{}`、按值返回的函数调用）。`decltype` 对未加括号的 id-expression 直接取声明类型，所以 `decltype(x)` 是 `int`；`(x)` 是 lvalue 表达式，按值类别推导为 `int&`。`decltype(std::move(x))` 是 `int&&`。

**Q：`std::move` 到底做了什么？为什么写了 `std::move` 还是拷贝？**

A：`std::move(x)` 等价于 `static_cast<std::remove_reference_t<T>&&>(x)`，只做类型转换，不移动任何成员。真正的移动发生在随后重载决议选中移动构造/移动赋值之后。仍然拷贝的常见原因：对象是 `const`（得到 `const T&&`，移动构造接不住）、类型没有可用的移动构造、目标只有 `const T&` 版本的接口、或者函数参数按值接收但传入的是左值且没 move。用构造计数或 `static_assert` 确认实际选中的重载。

**Q：移动构造为什么要标 `noexcept`？vector 扩容为什么有时会拷贝？**

A：`vector` 扩容要搬旧元素，若元素的移动构造可能抛异常且元素可拷贝，标准库为保持强异常安全（失败时旧缓冲区仍完整）会改用拷贝；实现上就是 `move_if_noexcept`：移动不抛或不可拷贝时才移动，否则返回 `const T&`。把移动构造标 `noexcept`（并确保实现真的不抛）后，扩容才会走移动。若拷贝被删除，即使移动可能抛，容器也只能移动，此时强保证无法维持，异常会向外传播。

**Q：为什么不要写 `return std::move(local);`？C++17 的强制复制省略到底保证什么？**

A：`std::move(local)` 把局部变量显式变成 xvalue，阻止 NRVO，至少多一次移动；对只移动类型虽合法，但通常比 `return local;` 慢。C++17 强制省略只针对 prvalue 直接初始化同类型对象（如 `return T{};`、`T x = make();`），不保证具名局部变量的 NRVO。NRVO 是可选优化，但可访问性检查仍要做：被省略的拷贝/移动构造函数也必须可访问，所以 `NonMovable x; return x;` 按标准不合法，而 `return NonMovable{};` 合法。

**Q：怎么识别万能引用？哪些 `T&&` 不是万能引用？**

A：必须同时满足：函数模板的形参、写作 `T&&`、`T` 是该函数模板的模板参数并参与实参推导。类模板的 `T&&`、`const T&&`、具体类型 `std::vector<T>&&`、函数返回类型中的 `T&&` 都不是万能引用；`auto&& x = expr;` 是万能引用。识别时看“T 是不是在这个函数调用里被推导”，而不是只看 `&&`。

**Q：`std::forward` 和 `std::move` 有什么区别？为什么不能互相代替？**

A：`std::move` 无条件转成右值，不管调用方传的是左值还是右值；`std::forward<T>` 根据 `T` 决定：`T` 是左值引用就保持左值，否则转成右值。中间层模板函数里，形参 `T&& arg` 自身有名字，在函数体里是左值；要让下一层看到调用方原来的类别，必须 `forward<T>(arg)`。用 `move` 会把左值调用误变成移动，用 `forward` 替代 `move` 的场合（非模板、只想无条件移交所有权）则可能不生效。每个转发参数只能消费一次，不能连续 `forward` 两次。

**Q：五法则和零法则是什么？为什么有时给类加了析构函数，移动构造就没了？**

A：五法则：若需要自定义析构、拷贝构造、拷贝赋值、移动构造、移动赋值中的任何一个，应把五个一起审视（实现或 `= default`/`= delete`）。零法则：用 `unique_ptr`、`vector`、`string` 等 RAII 成员托管资源，不手写这五个。只要用户声明了拷贝构造、拷贝赋值、移动操作或析构中的相关项，移动构造/移动赋值就不会被隐式声明；若声明了移动操作，隐式拷贝构造/拷贝赋值会被定义为删除。结果就是“类看起来没动，实际不能移动/拷贝”，容器扩容被迫走你不想要的路径。手写移动时记得 `noexcept` 与自赋值保护。

**Q：`emplace_back` 一定比 `push_back` 快吗？移动一定比拷贝快吗？**

A：都不是。`emplace_back(args...)` 用参数在容器存储里直接构造，省掉“临时对象 + 移动”，但若参数本身就是目标类型，或涉及 `initializer_list`/`explicit` 构造，语义和性能可能与预期不同；`push_back` 接收右值时也只有一次移动。移动的收益取决于资源类型：对 `int`、指针、POD 结构，移动等同拷贝；对短字符串（SSO），移动也可能复制缓冲；只有大块堆资源/句柄的转移才明显。用构造计数和多次计时验证，不要凭直觉。

**Q：移动后的源对象还能用吗？自移动赋值会怎样？**

A：标准库类型的移动后对象处于“有效但未指定”状态：可以析构、可以赋值、可以调用不带前提条件的成员（如 `empty()`、`clear()`），但不要读它的业务值或依赖它保持原状。自定义类型也应保证析构、赋值安全。对 `x = std::move(x)`，标准库类型通常保证有效但未指定；自定义移动赋值应通过 `if (this != &other)` 或 copy-and-swap 处理自赋值，否则可能先释放自身资源再读取已破坏的源。需要“取走并置空”时可以用 `std::exchange`。

### 一句话记住

- 值类别看两点：有没有身份、能不能搬；`std::move` 只是转换，真正的搬家发生在被选中的移动构造/赋值里。
- 移动后的源对象“有效但未指定”：能析构、能赋值，别读业务字段；每个转发参数只消费一次。
- 移动构造/赋值尽量 `noexcept`，但前提是内部真的不抛；否则 `vector` 会为了强保证退回复制。
- 返回局部对象写 `return local;`，别写 `return std::move(local);`；C++17 只强制省略 prvalue，不强制 NRVO。
- `forward` 按 `T` 恢复值类别，`move` 无条件转右值；万能引用只认“函数模板 + `T&&` + `T` 参与推导”。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 明明写了 `std::move`，目标对象仍被拷贝 | 对象是 `const`，或类型没有移动构造；`std::move` 只产生 `const T&&`，只能绑定 `const T&` | 去掉不必要的 `const`；为类型提供正确移动构造/赋值；用 `static_assert` 或构造计数确认选中的重载 |
| vector 扩容时大量拷贝、没有走移动构造 | 移动构造未标 `noexcept`，而类型可拷贝，容器为强保证退回复制 | 给移动构造/移动赋值加 `noexcept`；用 `std::move_if_noexcept` 理解其决策；检查移动构造是否真的只做指针转移 |
| `return std::move(local);` 反而更慢或编译失败 | `std::move` 阻止 NRVO；若返回类型不可移动则失败，且把局部变量提前变成右值 | 返回局部对象直接写 `return local;`；C++17 对 prvalue 有强制省略 |
| 转发函数把左值参数移空 | 中间层用了 `std::move(arg)` 而不是 `std::forward<T>(arg)`，左值调用也变成右值 | 万能引用参数一律用 `std::forward<T>(arg)`；确认 `T` 确实被推导 |
| 同一个转发参数被移动两次，第二次得到空对象 | 对同一 `arg` 多次 `std::forward`/`std::move`，或参数包展开逻辑重复消费 | 每个参数只转发一次；需要多次使用时先确定所有权，或提前复制/保存 |
| 把 `T&&` 当万能引用，但左值无法绑定 | `T` 不是函数模板参数（例如类模板参数），或参数是 `const T&&`、具体类型 `std::vector<T>&&` | 检查推导上下文；构造真正的 `template<class T> f(T&&)`，或显式接受 `const T&` |
| 移动后继续读取源对象业务字段，得到 -1/空串 | 源对象处于有效但未指定状态；实现可能把指针/长度清空 | 只对源对象做析构、赋值或满足前提的操作；不要依赖其原值 |
| 自移动赋值后对象损坏 | 移动赋值未处理 `this == &other`，先释放再读 | 先判自赋值，或用 copy-and-swap 按值传参；不要对对象执行 `x = std::move(x)` |
| 给移动构造标了 `noexcept`，运行时却直接 `std::terminate` | 实现内部仍可能抛（例如移动里 `push_back` 或分配），违反 `noexcept` 契约 | 只对真正不抛的操作标 `noexcept`；需要分配时改用可能抛的移动并让容器决定策略；考虑用 `std::exchange` 转移指针 |
| 类加了自定义析构后，`std::vector` 扩容突然变慢/变拷贝 | 用户声明析构导致移动操作不再隐式声明，类型只能拷贝 | 显式 `= default` 移动构造/赋值并加 `noexcept`，或按五法则/零法则重构；用 `std::is_nothrow_move_constructible_v` 与构造计数确认 |
| 对 `const` 容器元素或 `const` 成员做“移动” | 只能得到 `const T&&`，移动构造接不住，退回复制 | 只对非 `const` 对象移动；若成员必须 `const`，重新审视是否真需要移动；用 `std::move` 前确认 `const` 已去掉 |
| 用 `-fno-elide-constructors` 误判 RVO | 该选项只影响可选省略（NRVO），不影响 C++17 强制省略，也不改变标准保证 | 用构造计数与 C++17 规则判断；验证强制省略时直接看 `return T{}` 是否要求可拷贝/移动 |

### 排错命令与定位步骤

1. **先数构造/拷贝/移动，不要先看时间**：给类型的构造、拷贝构造、移动构造各加一行日志（或静态计数），把 `push_back`、`emplace_back`、`reserve`、按值传参/返回分别跑一遍，调用序列会直接告诉你选中的重载。
2. **用类型特征确认“容器会看到什么”**：`std::is_nothrow_move_constructible_v<T>` 是 `vector` 做 `move_if_noexcept` 决策的关键；但注意它只表示“能从右值不抛地构造”，一个 `noexcept` 的拷贝构造也能让它为 true，不能证明存在移动构造。要确认真的走了移动，得靠构造计数，或临时把拷贝构造 `= delete` 再编译。
3. **把预期写成编译期断言**：`static_assert(std::is_nothrow_move_constructible_v<Buf>);` 可以把“忘了 `noexcept`”挡在编译期；配合 `std::is_copy_constructible_v` 检查是否还有回退路径。
4. **看实际生成代码与热点**：`g++ -O2 -S` 或 `objdump -dC` 查 copy/move 调用；Linux 下用 `perf stat`/`perf record` 看是否真有大量 `memcpy` 或分配；不要只看单次计时，取多次中位数并确认 `noinline` 与结果累加防止优化掉。
5. **转发类问题打印值类别**：在中间层模板里打印 `std::is_lvalue_reference_v<T>` 与 `decltype(arg)` 的引用类别，确认 `T` 是推导参数；检查是否误用 `move`、是否把同一参数 `forward` 两次。

```bash
# 1. 编译期检查“vector 会看到什么”
# static_assert(std::is_nothrow_move_constructible_v<Buf>);
g++ -std=c++17 -Wall -Wextra -Wpedantic -c buf.cpp

# 2. 构造计数：观察 push_back / emplace_back / reserve 各触发几次 ctor/copy/move
g++ -std=c++17 -O2 count.cpp -o count && ./count

# 3. 可选省略对照实验（只影响 NRVO 等可选省略，不影响 C++17 强制省略）
g++ -std=c++17 -O2 -fno-elide-constructors count.cpp -o count_noelide && ./count_noelide

# 4. 看生成代码里到底是 copy 还是 move（Linux）
g++ -std=c++17 -O2 -S count.cpp -o count.s
grep -nE 'call.*(Buf|copy|move)' count.s

# 5. 热点计时前先确认真实工作负载（Linux）
perf stat -e cycles,instructions ./bench
```

### 工程实践建议

- **默认零法则**：资源交给 `unique_ptr`/`vector`/`string` 成员，不手写五件套；需要自定义时，五个操作要么都写、要么 `= default`、要么 `= delete`，语义一目了然。
- **移动构造/赋值只在真的不抛时标 `noexcept`**：典型是只转移指针/句柄并置空源；内部有分配或可能抛的容器操作时不要硬标；用 `static_assert` 与代码评审一起兜底。
- **接口按语义选参数形态**：只读用 `const T&`（或 `std::string_view`，注意生命周期）；要接管/保存副本按值接收再 `std::move`，调用方可传左值（拷贝一次）或右值（移动一次）；不要为了“性能”到处写 `T&&` 重载，除非你在写通用转发层。
- **返回局部对象直接 `return local;`**；返回 prvalue 写 `return T{...};`；只有右值引用参数或明确要转移的成员才显式 `std::move`。
- **`reserve` 用在能预估规模的地方**，但要按真实数据规模预留，避免为小数据留大内存；`shrink_to_fit` 非强制，不要依赖它。
- **移动后立即明确源对象命运**：要么马上赋值新值，要么让它随作用域销毁；不要读取业务字段；需要取走并置空时用 `std::exchange`；自赋值在移动赋值里显式防护。
- **少对小对象和 `const` 对象做移动**；不要对同一参数重复 `forward`；性能结论用计数 + 多次计时 + profiler 验证，而不是“我觉得移动更快”。
- **把微基准和构造计数放进性能回归**：至少保留一个构造计数测试，防止未来有人把移动构造的 `noexcept` 或拷贝/移动语义改坏。

## 实战小任务

**目标**：20 分钟内写一个管理堆数组的 `Buf`，观察 `std::vector` 扩容时为什么先拷贝、加上 `noexcept` 后又变成移动，并用 `static_assert` 把这一行为钉住。

**步骤 1：写 `buf.cpp`，先不标 `noexcept`**

```cpp
#include <cstddef>
#include <iostream>
#include <vector>

struct Buf {
    int* p = nullptr;
    std::size_t n = 0;

    explicit Buf(std::size_t size) : p(new int[size]{}), n(size) {
        std::cout << "  ctor(" << n << ")\n";
    }
    Buf(const Buf& o) : p(o.n ? new int[o.n] : nullptr), n(o.n) {
        for (std::size_t i = 0; i < n; ++i) p[i] = o.p[i];
        std::cout << "  copy(" << n << ")\n";
    }
    Buf(Buf&& o) : p(o.p), n(o.n) {        // 第 1 步：故意先不写 noexcept
        o.p = nullptr;
        o.n = 0;
        std::cout << "  move(" << n << ")\n";
    }
    Buf& operator=(const Buf&) = delete;   // 本任务只看扩容，不需要赋值
    Buf& operator=(Buf&&) = delete;
    ~Buf() { delete[] p; }
};

int main() {
    std::vector<Buf> v;
    v.reserve(1);
    std::cout << "reserve(1) done\n";
    v.emplace_back(10);
    std::cout << "reserve(2) -> relocation\n";
    v.reserve(2);
    std::cout << "done\n";
}
```

```bash
g++ -std=c++17 -Wall -Wextra -Wpedantic buf.cpp -o buf && ./buf
```

**预期输出（步骤 1）**：

```text
reserve(1) done
  ctor(10)
reserve(2) -> relocation
  copy(10)
done
```

虽然已经写了移动构造，但 `reserve(2)` 触发重定位时调用的仍是 `copy(10)`：移动构造没有 `noexcept` 且拷贝构造可用，`vector` 为了强异常安全选择了拷贝。

**步骤 2：补上 `noexcept` 与编译期断言**

把移动构造改成 `Buf(Buf&& o) noexcept : ...`，并在文件顶部加上：

```cpp
#include <type_traits>
static_assert(std::is_nothrow_move_constructible_v<Buf>,
              "Buf 的移动构造必须是 noexcept，否则 vector 会退回复制");
```

重新编译运行：

```bash
g++ -std=c++17 -Wall -Wextra -Wpedantic buf.cpp -o buf && ./buf
```

**预期输出（步骤 2）**：

```text
reserve(1) done
  ctor(10)
reserve(2) -> relocation
  move(10)
done
```

**步骤 3：理解“没有退路”的情况**

把 `Buf(const Buf&)` 暂时改成 `= delete`，并去掉移动构造的 `noexcept`，重新编译运行：`reserve(2)` 仍然调用 `move(10)`，因为没有拷贝可选。此时如果移动中途抛异常，`vector` 无法保持强保证，异常会向外传播；这也解释了为什么“拷贝被删的只移动类型”有时会在扩容失败时留下半搬状态。

**验收标准**：

- 步骤 1 输出含 `copy(10)`、不含 `move(10)`；步骤 2 输出含 `move(10)`、不含 `copy(10)`；`static_assert` 在步骤 2 通过。
- 能结合 `move_if_noexcept` 解释两步差异，并说明“若拷贝被删除，即使移动未标 `noexcept` 也会移动”的代价。
- 能说出 `std::is_nothrow_move_constructible_v<Buf>` 为 false/true 的原因（拷贝构造可能分配、移动只转移指针），以及为什么它不能证明“一定存在移动构造”。
- 修复后 `Buf` 析构不重复释放：被移动的源对象 `p == nullptr`、`n == 0`。

**可选扩展**：

1. 在 `main` 里加一个 `push_back(Buf(20))` 与 `emplace_back(20)` 的对照（各自清空 vector 并重新 `reserve`），数 `ctor`/`move` 次数，验证 `emplace_back` 省掉了“临时对象 + 移动”。
2. 加一个 `Buf make_buf()` 返回局部 `Buf`，对比 `return std::move(local);` 与 `return local;` 的输出；再把 `Buf` 的拷贝与移动都删除，验证 `return Buf{10};` 仍能编译。
3. 给 `Buf` 补一个正确的移动赋值（用 `std::exchange` 并处理自赋值），写一个 `std::vector<Buf>` 的 `erase` 小例子，观察移动赋值的调用。

## 本章小结

- 值类别由“身份”与“可移动性”共同定义：lvalue 有身份不可自动移动，xvalue 有身份可移动，prvalue 无身份；`glvalue = lvalue ∪ xvalue`，`rvalue = prvalue ∪ xvalue`。`decltype` 对未加括号的 id-expression 与一般表达式有两套规则。
- `std::move` 只是 `static_cast<T&&>`，不直接移动；真正的资源转移由移动构造/赋值完成。移动后源对象有效但未指定；移动操作应 `noexcept`，否则容器可能退回复制。
- 五法则要求成组审视析构、拷贝、移动；零法则优先用 RAII 成员消除手写。RVO 对 prvalue 在 C++17 强制省略，NRVO 是可选优化但可访问性仍要满足；返回局部对象不要画蛇添足 `std::move`。
- 引用折叠四条规则决定万能引用的最终类型；`std::forward<T>` 按 `T` 保留值类别，`std::move` 无条件转右值，二者不可混用。完美转发是工厂函数与 `emplace_back` 的基础。
- 移动语义的收益取决于资源转移成本：大字符串传参从拷贝变引用可数量级提速，vector 预留容量可省去多次重分配；`emplace_back` 只省“临时对象 + 移动”，对 `int`、POD 小对象与 SSO 短字符串，移动未必比拷贝快。
- 排查时先数构造/拷贝/移动，再看 `is_nothrow_move_constructible` 与 `move_if_noexcept` 决策，最后才计时；构造计数比单次计时稳定，`noexcept` 只有在实现真的不抛时才能标。

## 动手练习与思考题

**练习 1（`decltype` 与重载）**：设有 `int x = 0; const int cx = 1; int& get(); int&& get_r();`。写出下列表达式的 `decltype` 结果，并判断对 `void take(int&)`、`void take(const int&)`、`void take(int&&)` 的重载选择：

1. `x`
2. `(x)`
3. `std::move(x)`
4. `get()`
5. `get_r()`
6. `cx + x`
7. `throw x`（仅分析类型）

<details>
<summary>参考答案与解题思路</summary>

1. `decltype(x)` 为 `int`（未加括号的 id-expression）；`x` 是 lvalue，绑定 `int&`。
2. `decltype((x))` 为 `int&`（带括号，按 lvalue 推导）；仍绑定 `int&`。
3. `decltype(std::move(x))` 为 `int&&`；`std::move(x)` 是 xvalue，优先绑定 `int&&`。
4. `decltype(get())` 为 `int&`（函数返回类型是 `int&`）；`get()` 是 lvalue，绑定 `int&`。
5. `decltype(get_r())` 为 `int&&`；`get_r()` 是 xvalue，绑定 `int&&`。
6. `decltype(cx + x)` 为 `int`（prvalue）；表达式是 prvalue，绑定 `int&&`（`const int&` 也能绑定，但 `int&&` 更优）。
7. `throw x` 的类型是 `void`，值类别为 prvalue；`decltype(throw x)` 为 `void`。

注意 `decltype` 只做类型推导，不实际求值（除了需要判断特殊规则时）；`get()` 返回值是引用，`get_r()` 返回值是右值引用，这些返回类型决定了表达式类别。

</details>

**练习 2（vector 为什么拷贝）**：下面类型用于 `std::vector<Buf>`，`Buf` 有可用拷贝构造与移动构造，但移动构造没有 `noexcept`。当 vector 从容量 1 扩到 2 时，它会调用拷贝还是移动？若希望它走移动，应改什么？若 `Buf` 的拷贝构造被删除，结果又如何？

<details>
<summary>参考答案与解题思路</summary>

`std::vector` 扩容时使用 `std::move_if_noexcept` 决定如何搬运元素：若 `Buf` 的移动构造不是 `noexcept`，且 `Buf` 可拷贝，`move_if_noexcept` 返回 `const Buf&`，因此调用**拷贝构造**，以保证搬运中途抛异常时可回滚到旧缓冲区。把移动构造标为 `noexcept`（例如只转移指针、不分配内存）即可让容器选择移动。若拷贝构造被删除，`move_if_noexcept` 没有退路，只能使用移动构造；但若移动构造抛异常，强保证可能被破坏，异常会向外传播，旧缓冲区中的元素可能已被部分移走。

修复示例：`Buf(Buf&& other) noexcept : data_(other.data_), size_(other.size_) { other.data_ = nullptr; other.size_ = 0; }`。同时应确保移动赋值 `noexcept`，并检查成员/基类的移动是否都能不抛异常；标记 `noexcept` 后若内部仍抛出，程序会直接 `std::terminate`，所以不能只加标签而不改实现。注意 `std::is_nothrow_move_constructible_v<Buf>` 为 true 也可能是“`noexcept` 拷贝构造”满足的，确认实际选中移动仍需构造计数或删除拷贝。

</details>

**练习 3（修转发 bug）**：下面的“万能包装器”本应把参数原样转发给 `Sink`，但对左值调用 `wrap(name)` 后，`name` 却变成了空串：

```cpp
template <typename T>
void wrap(T&& x) { sink(std::move(x)); }
template <typename T>
void wrap_twice(T&& x) { sink(std::forward<T>(x)); sink(std::forward<T>(x)); }
```

请指出两处问题并改正；再说明为什么 `std::forward<T>(x)` 不能用在 `T` 不是推导参数的普通函数里。

<details>
<summary>参考答案与解题思路</summary>

第一处：`wrap` 对左值调用时 `T` 推导为 `std::string&`，`std::move(x)` 无条件把 `x` 转成右值，于是调用者传入的具名对象被移走；应改为 `sink(std::forward<T>(x));`，保留调用方传入的值类别。若确实想消费参数，应显式把接口设计成按值接收或接受右值，并在文档中说明调用后源对象失效。

第二处：`wrap_twice` 对同一个 `x` 转发两次。第一次若把资源移走，第二次转发的是一个已处于“有效但未指定”状态的对象，结果不可依赖；应保证每个参数只消费一次。若确实要使用两次，第一次应传 `const&` 或先复制，不能两次 `forward`。

`std::forward<T>` 依赖 `T` 的推导结果：当 `T` 是左值引用时返回左值，否则返回右值。若 `T` 不是当前函数模板的推导参数（例如类模板参数、具体类型），`T` 在调用点已经固定，`forward` 无法反映实参原来的值类别，通常等价于 `static_cast<T&&>`，不能实现完美转发。普通函数应直接用 `T&`/`const T&`/`T&&` 重载，或把转发逻辑写成模板。

</details>

**练习 4（RVO 与返回策略）**：判断下面三种写法各发生几次拷贝/移动，并说明哪种写法在 C++17 下对 `NonMovable`（删除拷贝与移动）仍然合法：

```cpp
NonMovable f1() { return NonMovable{}; }
NonMovable f2() { NonMovable x; return x; }
NonMovable f3() { NonMovable x; return std::move(x); }
```

<details>
<summary>参考答案与解题思路</summary>

- `f1`：返回 prvalue，`return NonMovable{};` 在 C++17 下是强制复制省略，直接在返回目标位置构造；调用方 `NonMovable a = f1();` 也不调用拷贝/移动。发生 0 次拷贝/移动，对 `NonMovable` 合法。
- `f2`：返回具名局部变量，适用 NRVO；编译器常省略，但标准不强制。标准要求即使省略也要先做重载决议并保证所选的拷贝/移动构造可访问，而 `NonMovable` 两者都已删除，因此按标准是 ill-formed；不能依赖编译器的省略行为。`f2` 发生 0 次（NRVO）或 1 次移动/拷贝，具体取决于编译器与优化级别。
- `f3`：`std::move(x)` 把局部变量变成 xvalue，阻止 NRVO；返回时调用移动构造，而 `NonMovable` 已删除移动构造，因此不合法（编译失败）。即使类型可移动，也多做了一次移动，通常劣于 `return x;`。

结论：返回局部对象时应写 `return x;`；返回临时对象写 `return T{};`；只有返回右值引用参数或明确要转移所有权的已有对象时，才考虑 `std::move`。

</details>
