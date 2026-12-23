---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 3
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 03 · 值类别、移动语义与完美转发
summary: 辨析左值/xvalue/prvalue 与 glvalue/rvalue，揭示 std::move 只是类型转换，查清移动构造、RVO 与 noexcept 的配合，并推导引用折叠与万能转发。
---

## 本章目标与前置知识

“移动”经常被误解成一种特殊操作：似乎 `std::move(x)` 会执行搬家，返回语句会自动调用移动构造，转发只需要一路 `std::move`。真相更朴素：C++11 先定义了表达式的**值类别**，再规定“用右值初始化对象时可以调用移动构造”；`std::move` 只做一次到右值引用的类型转换，真正的搬不搬、搬几次，取决于重载决议、`noexcept` 与编译器是否省略临时对象。把这些规则串起来，才能解释为什么有时“明明写了 move 却还是拷贝”，为什么 `return std::move(x)` 反而更慢，以及为什么 `emplace_back` 能少一次构造。

读完本章你应当能够：

- 用“有无身份、能否被移动”区分 lvalue、xvalue、prvalue 与 glvalue、rvalue，并准确写出 `decltype` 的推导结果。
- 说明 `std::move` 只是 `static_cast<T&&>`；正确实现移动构造/移动赋值，理解 `noexcept` 对容器重定位的影响。
- 复述五法则/零法则，预判 RVO/NRVO 与 C++17 强制复制省略下到底发生几次构造。
- 推导引用折叠四条规则，识别万能引用，并用 `std::forward` 写出正确的完美转发与工厂函数。
- 用操作计数与微基准比较 `push_back`/`emplace_back`、vector 扩容与字符串传参的成本，解释实测结果。

**前置知识**：第 1 章的翻译单元与 ODR；第 2 章的 RAII、析构顺序与 `noexcept` 基础。示例以 C++17 为准，性能数据在 x86-64 + Clang 17 `-O2` 下测得。

## 值类别：表达式除了类型还有“值类别”

每个 C++ 表达式都有两个属性：**类型**与**值类别**。类型描述“它是什么”，值类别描述“它指向哪个对象、能否被移动”。C++11 把值类别分成三层：

- **lvalue（左值）**：有身份（可取地址、能定位到某个对象），通常不能直接从它“搬走”资源；如变量名 `x`、`*p`、`a[0]`、字符串字面量 `"abc"`（类型是 `const char[4]` 的左值）。
- **xvalue（将亡值）**：有身份，但被标记为“可以搬走”；如 `std::move(x)`、`static_cast<T&&>(x)`、返回 `T&&` 的函数调用。
- **prvalue（纯右值）**：没有身份，代表一个待初始化的值；如 `x + 1`、`T{}`、返回 `T` 的函数调用（C++17 起 non-reference 返回都是 prvalue）。

两组上位概念：

$$
\text{glvalue} = \text{lvalue} \cup \text{xvalue}, \qquad
\text{rvalue} = \text{prvalue} \cup \text{xvalue}
$$

**glvalue** 强调“有身份”（能取地址、能绑定到引用），**rvalue** 强调“可作为移动来源”。xvalue 同时属于两者；prvalue 在 C++17 的“保证复制省略”下不再是一个临时对象，而是“初始化目标对象的配方”，但它仍是 rvalue。这个细节解释了为什么 `T x = T(T())` 在 C++17 可以零拷贝/零移动。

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

手写移动赋值时注意三点：先处理自赋值（`if (this != &other)` 或先构造临时对象再交换），避免释放自身资源后读到已失效的 `other`；释放当前资源；把 `other` 置为合法空状态。若用 copy-and-swap（第 2 章），按值传参再 `swap` 可同时正确处理自赋值与异常安全，但会多一次移动；是否采用取决于类型成本与是否追求强保证。

## 复制省略：RVO、NRVO 与 C++17 的保证

返回一个对象时，编译器可以在调用方目标存储中直接构造它，跳过拷贝/移动。这类优化分两种：

- **RVO（Return Value Optimization）**：返回 prvalue，如 `return T(args...);` 或 `return T{};`，直接在目标位置构造，C++17 起对“用 prvalue 初始化同类型对象”是**强制省略**，不再要求类型可拷贝/可移动。
- **NRVO（Named Return Value Optimization）**：返回具名局部变量，如 `return local;`。这是**可选优化**，编译器可能省略，也可能不省略；若不省略，则用移动（若可用）或拷贝构造返回值。

例如把拷贝与移动都删除的 `NonMovable`，在 C++17 下写 `NonMovable make() { return NonMovable{}; }` 与 `NonMovable x = make();` 仍然合法，因为 `make()` 返回 prvalue，直接初始化 `x`，不调用拷贝/移动；在 C++14 中则因缺少可用的拷贝/移动构造而编译失败。C++17 的强制省略针对的是 prvalue 直接初始化目标对象，而不是“函数返回一定会省略具名变量”。因此：

- `return NonMovable{};`（prvalue）可靠地零拷贝；`return std::move(local);` 会阻止 NRVO，若局部变量是具名对象，返回类型需可移动；对 `const` 局部变量或非移动类型，反而可能导致编译失败或退回复制。
- 返回 `std::unique_ptr` 等仅移动类型时，`return local;` 在 NRVO 未发生时使用移动，因此合法；不要画蛇添足写 `return std::move(local);`。
- C++17 后，`T x = T(T())`、`T x = f();`（`f` 返回 `T`）都不再调用拷贝/移动；但 `T x = std::move(y);` 仍是显式移动构造，不享受省略。
- 不要用 `-fno-elide-constructors` 去“验证”C++17 的保证：它最多影响可选省略，强制省略由语言规则保障。

**实践建议**：按值返回局部对象，直接 `return local;`；需要返回已有对象时，若想转移所有权写 `return std::move(obj);`（仅当 `obj` 是右值引用参数或即将销毁的局部对象时）；不要把 `std::move` 当成“更快的 return”。

## 引用折叠、万能引用与完美转发

### 引用折叠：`&` 与 `&&` 的四条规则

C++ 不允许“引用的引用”作为类型出现，但模板推导会产生形如 `T&&` 的组合。标准规定：

$$
T\& \& \to T\&,\quad T\& \&\& \to T\&,\quad
T\&\& \& \to T\&,\quad T\&\& \&\& \to T\&\&
$$

记法可总结为：**只要有一个是左值引用，结果就是左值引用；只有两个都是右值引用，结果才是右值引用**。当模板参数 `T` 从实参推导时，实参是左值则 `T` 被推导为 `T&`，于是 `T&&` 折叠成 `T&`；实参是右值则 `T` 被推导为非引用类型，`T&&` 保持为右值引用。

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

> [!NOTE]
> 基准测试必须防止编译器把结果优化掉，也要避免把“构造/拷贝次数”与“时间”混为一谈。对移动语义，统计构造/拷贝/移动次数往往比计时更稳定；计时则要注意缓存、频率、后台负载与测量轮数，最好取多次运行的中位数。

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

## 本章小结

- 值类别由“身份”与“可移动性”共同定义：lvalue 有身份不可自动移动，xvalue 有身份可移动，prvalue 无身份；`glvalue = lvalue ∪ xvalue`，`rvalue = prvalue ∪ xvalue`。`decltype` 对未加括号的 id-expression 与一般表达式有两套规则。
- `std::move` 只是 `static_cast<T&&>`，不直接移动；真正的资源转移由移动构造/赋值完成。移动后源对象有效但未指定；移动操作应 `noexcept`，否则容器可能退回复制。
- 五法则要求成组审视析构、拷贝、移动；零法则优先用 RAII 成员消除手写。RVO 对 prvalue 在 C++17 强制省略，NRVO 是可选优化；返回局部对象不要画蛇添足 `std::move`。
- 引用折叠四条规则决定万能引用的最终类型；`std::forward<T>` 按 `T` 保留值类别，`std::move` 无条件转右值，二者不可混用。完美转发是工厂函数与 `emplace_back` 的基础。
- 移动语义的收益取决于资源转移成本：大字符串传参从拷贝变引用可数量级提速，vector 预留容量可省去多次重分配；`emplace_back` 只省“临时对象 + 移动”，应按场景与实测选择。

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

修复示例：`Buf(Buf&& other) noexcept : data_(other.data_), size_(other.size_) { other.data_ = nullptr; other.size_ = 0; }`。同时应确保移动赋值 `noexcept`，并检查成员/基类的移动是否都能不抛异常；标记 `noexcept` 后若内部仍抛出，程序会直接 `std::terminate`，所以不能只加标签而不改实现。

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
- `f2`：返回具名局部变量，适用 NRVO；编译器可省略，若不省略则要求可移动或可拷贝。C++17 不强制 NRVO，所以对 `NonMovable` 不保证合法（GCC/Clang 通常省略，但标准不保证）。
- `f3`：`std::move(x)` 把局部变量变成 xvalue，阻止 NRVO；返回时调用移动构造，而 `NonMovable` 已删除移动构造，因此不合法（编译失败）。即使类型可移动，也多做了一次移动，通常劣于 `return x;`。

结论：返回局部对象时应写 `return x;`；返回临时对象写 `return T{};`；只有返回右值引用参数或明确要转移所有权的已有对象时，才考虑 `std::move`。

</details>
