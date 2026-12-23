---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 5
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 05 · 模板元编程、SFINAE 与 Concepts
summary: 从模板实例化与推导规则讲到特化、SFINAE 与 type_traits，掌握可变参数模板与折叠表达式，并用 C++20 Concepts 写出可读的约束与编译期计算。
---

## 本章目标与前置知识

第 2 章手写 `shared_ptr` 时，我们借模板把删除器类型编进了类里；第 1 章又见过模板定义留在头文件却忘了实例化而触发的未定义引用。模板是 C++ 的编译期代码生成机制：同一份源码按类型“复印”成不同的函数与类，再由链接器去重。它带来零开销抽象，也带来冗长报错、目标文件膨胀，以及 SFINAE 这种“拿编译失败当分支条件”的技法。C++20 的 Concepts 正是为了把这套技法收编进类型系统。

读完本章你应当能够：

- 解释函数模板与类模板的实例化时机、实参推导规则与两阶段查找，判断一个名字在定义点还是实例化点被绑定。
- 区分全特化、偏特化与函数重载，说明函数模板为什么不能偏特化，并用 `if constexpr` 替代标签分派。
- 用 `enable_if`、`void_t` 和 `decltype` 构造 SFINAE 约束，划清“替换失败”与“硬错误”的边界。
- 展开参数包，使用折叠表达式完成求和、打印与 `type_list` 编译期统计，并能读懂折叠的空包规则。
- 用 C++20 Concepts 定义、组合约束，解释约束包含，以及重载决议中“更受约束者优先”的偏序规则。
- 用 `constexpr`、`consteval`、`constinit` 控制求值时机，说明编译期计算的深度与步数限制。

**前置知识**：第 1 章的翻译单元、模板实例化与 ODR；第 2 章的 RAII 与异常安全；能读写 `std::vector<T>` 这类标准容器。示例以 C++17 为基线，Concepts 部分需要 GCC 10+、Clang 12+ 或 MSVC 19.28+，统一加 `-std=c++20`。

## 模板不是泛型函数，而是编译期复印机

`template <class T> T max(T a, T b)` 本身不是函数，只是一份“模具”。编译器在定义点检查语法和模板参数用法，却不生成机器码；直到某个调用点出现 `max(3, 7)`，它才用 `int` 替换 `T`，把函数体实例化成一个真实的 `max<int>`，再送去参与重载决议。类模板同理：`template <class T> struct Box` 是蓝图，`Box<int>` 才是一个完整类型。

### 实参推导：编译器能猜什么

调用函数模板时，编译器用实参类型反推模板参数。推导只发生在函数参数上，**不**发生在返回类型上（只能靠显式指定或 `auto` 返回类型推导）。几条规则决定了推导结果：

| 调用与声明 | 推导结果 | 说明 |
| --- | --- | --- |
| `max(3, 7)` | `T = int` | 两个实参推导一致 |
| `max(3, 7.0)` | 推导失败 | 同一个 `T` 同时匹配 `int` 与 `double` |
| `max<double>(3, 7.0)` | `T = double` | 显式指定后，`int` 转为 `double` |
| `max("a", "b")` | `T = const char*` | 比较的是指针地址，不是字典序 |
| `template <class T> void f(T)` 接 `int arr[3]` | `T = int*` | 按值传参时数组退化为指针 |
| `template <class T, size_t N> void f(T (&)[N])` | `T = int, N = 3` | 引用传参保住了数组长度 |
| `template <class T> void g(T&&)` 接左值 `x` | `T = int&` | 转发引用，引用折叠成 `int&` |

最后一行是完美转发的基础：`T&&` 既能绑定左值也能绑定右值，左值时 `T` 推导为 `int&`，`T&&` 折叠回 `int&`；右值时 `T` 为 `int`，`T&&` 就是 `int&&`。配合 `std::forward<T>(x)` 才能把原始值类别交给下一层。

### 两阶段查找：定义点与实例化点

模板体里的名字并非都在实例化时才查。C++ 规定查找分两阶段：**阶段一**在模板定义点完成，检查语法、检查不依赖模板参数的名字，并绑定非依赖调用；**阶段二**在实例化点完成，替换实参后检查依赖表达式，对依赖名做普通查找（沿用定义点结果）加 ADL。下面这段程序把差别摆在了明面上：

```cpp
#include <iostream>

void show(double) { std::cout << "global show(double)\n"; }

template <class T>
void call(T t) {
    show(t);   // 依赖调用：阶段一不绑定，阶段二通过 ADL 找到 ns::show
    show(1);   // 非依赖调用：阶段一就绑定到 ::show(double)
}

namespace ns {
struct S {};
void show(S) { std::cout << "ns::show(S)\n"; }
}  // namespace ns

int main() {
    call(ns::S{});
}
```

预期输出：

```text
ns::show(S)
global show(double)
```

`show(t)` 的候选集由“定义点普通查找看到的 `::show(double)`”和“实例化点 ADL 找到的 `ns::show(S)`”合并，后者精确匹配而胜出；`show(1)` 与 `T` 无关，早在定义点就绑死在 `::show(double)` 上，哪怕实例化点再声明一个更合适的 `show(int)` 也改不了它。由此引出一个常见的“诡异”现象：后来声明的全局重载对依赖调用并不可见，除非它位于实参的关联命名空间里。

依赖名还会带来语法歧义。若 `typename T::value_type` 中的 `T::value_type` 是依赖名，必须加 `typename` 表明它是类型；若调用依赖模板 `obj.template foo<int>()`，必须加 `template`。从依赖基类继承来的成员也不会在阶段一被找到，需要写 `this->g()` 或 `Base<T>::g()`。

### 实例化、编译膨胀与链接去重

函数模板的隐式实例化由“使用”触发，例如调用、取地址、作为参数传给另一个模板。也可以显式命令编译器生成：`template int max<int>(int, int);` 会在当前翻译单元产出一份实例化定义；`extern template int max<int>(int, int);` 则告诉编译器“别处已经生成，这里只声明”。类模板实例化的是类定义，成员函数默认**按需实例化**：只调用 `Box<T>::get()`，不会生成 `Box<T>::reset()` 的代码，这也是 `std::vector` 能在 C++17 起支持不完整元素类型的原因之一。

模板定义必须对每个使用它的翻译单元可见，所以通常放头文件。若把定义放进 `.cpp`，别的翻译单元只看到声明，无法实例化，链接器只能报 `undefined reference`——这与第 1 章“模板实例化缺失”是同一件事。多个翻译单元各自生成同一实例化，是否违反 ODR？模板实例化以弱符号（COMDAT）形式存在，链接器会合并去重，因此最终只保留一份机器码。但**编译期**的重复劳动不会消失：若模板有 $K$ 个实例化、被 $U$ 个翻译单元包含，编译器就要处理 $K \times U$ 份实例化体。例如 5 种类型、40 个翻译单元，编译期要生成并优化 200 份实例化，链接后只剩 5 份。

```svg
<!-- caption: 图 5-1：模板定义的两阶段查找、按类型实例化与链接期 COMDAT 去重 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">模板定义 → 两阶段查找 → 按类型实例化 → 链接期去重</text>

  <!-- template definition -->
  <rect x="28" y="46" width="238" height="120" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="147" y="65" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-muted)">模板定义（头文件中，每个 TU 可见）</text>
  <text x="42" y="86" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">template&lt;class T&gt;</text>
  <text x="42" y="102" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">T max(T a, T b) {</text>
  <text x="42" y="118" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">  return a &lt; b ? b : a;</text>
  <text x="42" y="134" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">}</text>
  <text x="42" y="156" font-size="10" fill="var(--svg-muted)">只检查语法，不生成机器码</text>

  <!-- stage 1 -->
  <rect x="304" y="46" width="214" height="64" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="411" y="65" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">阶段一 · 模板定义点</text>
  <text x="411" y="82" text-anchor="middle" font-size="10" fill="var(--svg-ink)">语法、非依赖名、普通查找</text>
  <text x="411" y="98" text-anchor="middle" font-size="10" fill="var(--svg-ink)">show(1) 在此绑定到 ::show(double)</text>

  <!-- stage 2 -->
  <rect x="304" y="132" width="214" height="84" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="411" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">阶段二 · 实例化点</text>
  <text x="411" y="168" text-anchor="middle" font-size="10" fill="var(--svg-ink)">替换 T，检查依赖表达式</text>
  <text x="411" y="184" text-anchor="middle" font-size="10" fill="var(--svg-ink)">依赖调用只做 ADL 查找</text>
  <text x="411" y="200" text-anchor="middle" font-size="10" fill="var(--svg-ink)">typename / template 消歧</text>

  <!-- arrows: def -> stage1, stage1 -> stage2 -->
  <line x1="266" y1="88" x2="300" y2="80" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="294,73 304,79 295,86" fill="var(--svg-muted)"/>
  <line x1="411" y1="110" x2="411" y2="128" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="406,122 411,132 416,122" fill="var(--svg-muted)"/>

  <!-- instantiated functions -->
  <text x="666" y="46" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">实例化产物（每个类型一份符号）</text>
  <rect x="560" y="56" width="212" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="666" y="75" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">max&lt;int&gt;</text>
  <text x="666" y="91" text-anchor="middle" font-size="10" fill="var(--svg-muted)">独立函数体 + 机器码</text>
  <rect x="560" y="110" width="212" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="666" y="129" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">max&lt;double&gt;</text>
  <text x="666" y="145" text-anchor="middle" font-size="10" fill="var(--svg-muted)">独立函数体 + 机器码</text>
  <rect x="560" y="164" width="212" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="666" y="183" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">max&lt;long&gt;</text>
  <text x="666" y="199" text-anchor="middle" font-size="10" fill="var(--svg-muted)">独立函数体 + 机器码</text>

  <!-- fan-out -->
  <line x1="518" y1="172" x2="540" y2="172" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <line x1="540" y1="78" x2="540" y2="186" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <line x1="540" y1="78" x2="556" y2="78" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="550,73 560,78 550,83" fill="var(--svg-muted)"/>
  <line x1="540" y1="132" x2="556" y2="132" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="550,127 560,132 550,137" fill="var(--svg-muted)"/>
  <line x1="540" y1="186" x2="556" y2="186" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="550,181 560,186 550,191" fill="var(--svg-muted)"/>

  <!-- bottom panel -->
  <rect x="28" y="238" width="744" height="102" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="258" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">代入数字：5 种类型 × 40 个翻译单元</text>
  <text x="48" y="278" font-size="10.5" fill="var(--svg-ink)">编译期：最多 200 份实例化体被生成、优化，编译时间随「类型数 × TU 数」增长</text>
  <text x="48" y="297" font-size="10.5" fill="var(--svg-ink)">链接期：实例化是弱符号 / COMDAT，去重后只保留 5 份机器码</text>
  <text x="48" y="316" font-size="10.5" fill="var(--svg-ink)">若模板定义放进 .cpp：别的 TU 无法实例化 → undefined reference</text>
  <text x="48" y="334" font-size="10" fill="var(--svg-muted)">类模板成员按需实例化：只调用 1 个成员函数，不会生成其余成员的代码</text>
</svg>
```

## 特化：为特定类型改写模具

模板是通用模具，但某些类型需要特殊做法：`std::vector<bool>` 把位打包、`std::hash<std::string>` 不能直接按字节异或、指针类型的“是否相等”与值类型不同。C++ 提供三种改写方式，职责边界很清楚：

| 机制 | 语法 | 适用对象 | 是否参与重载决议 |
| --- | --- | --- | --- |
| 全特化 | `template <> struct Trait<int> { ... };` | 类模板、函数模板、变量模板 | 类模板是“选中特化”；函数全特化是独立函数 |
| 偏特化 | `template <class T> struct Trait<T*> { ... };` | 仅类模板与变量模板 | 编译器按偏序挑选最特化的匹配 |
| 重载 | `template <class T> void f(T*);` | 函数模板 | 与普通重载一起参与决议 |

**函数模板不能偏特化**。若允许 `template <class T> void f(T*)` 作为 `template <class T> void f(T)` 的偏特化，它同时又是一份可参与重载的模板，规则会与“偏序 + 重载决议”纠缠不清；标准干脆要求用重载：写 `template <class T> void f(T*)` 与 `template <class T> void f(T)`，让普通重载机制决定谁更匹配。函数全特化则必须谨慎：它必须在首次使用前声明，否则编译器先用隐式实例化点产生了一份，之后再特化就是“先实例化后特化”，行为成了未定义或报错。工程上更推荐用重载或 `if constexpr` 替代函数全特化。

类模板的偏特化是 type_traits 的基石。下面这个 `TypeName` 同时给出了主模板、显式全特化与两个偏特化：

```cpp
template <class T>
struct TypeName {
    static constexpr const char* value = "unknown";
};

template <>
struct TypeName<int> {
    static constexpr const char* value = "int";
};

template <class T>
struct TypeName<T*> {
    static constexpr const char* value = "pointer";
};

template <class T>
struct TypeName<const T> {
    static constexpr const char* value = "const";
};
```

对 `int`、`const int`、`int*`、`const int*`、`double` 取值，依次得到 `int`、`const`、`pointer`、`pointer`、`unknown`。注意 `const int*` 是“指向 const int 的指针”，顶层没有 const，因此匹配 `T*`（`T = const int`）；若写成 `int* const`（const 指针），则 `T*` 与 `const T` 都能匹配，偏序规则会选中更特化的 `const T`。标准库的 `std::remove_reference_t`、`std::remove_cv_t`、`std::conditional_t`、`std::decay_t` 都是一组组偏特化拼出来的“类型计算器”。

C++17 的 `if constexpr` 把大量“编译期选分支”的场景从标签分派中解放出来。标签分派需要两个重载 `impl(T, std::true_type)` / `impl(T, std::false_type)`，再传 `std::is_integral<T>{}`；`if constexpr` 直接写分支，且**条件依赖模板参数时，未被选中的分支不会被实例化**：

```cpp
template <class T>
std::string describe(const T& v) {
    if constexpr (std::is_integral_v<T>) {
        return "integral:" + std::to_string(v);
    } else if constexpr (std::is_floating_point_v<T>) {
        return "float:" + std::to_string(v);
    } else {
        return "other";
    }
}
```

对 `42`、`3.5`、`std::string("hi")` 调用，输出 `integral:42 float:3.500000 other`。被丢弃的分支虽然不实例化，但**语法仍然要合法**——它必须能通过阶段一的解析；如果分支里写了依赖 `T` 才成立的表达式（如 `v.serialize()`），才安全。若把 `if constexpr (true)` 写在非模板函数里，两个分支都会被检查，类型错误照样报错。`if constexpr` 也不能替代运行期 `if`：条件必须是常量表达式，而且只能出现在模板中才能真正“跳过”实例化。

## SFINAE 与 type_traits：让不匹配的候选安静消失

重载决议面对函数模板时，要先为每个候选做模板实参推导，再把推导出的类型代入函数签名。标准规定：**若替换过程在“立即上下文”中产生了非法类型或表达式，这不算错误，只是该特化被移出候选集**——Substitution Failure Is Not An Error，缩写 SFINAE。`std::enable_if` 正是利用这一点：让“条件不满足”表现为“替换不出返回类型”，而不是直接报错。

```cpp
template <class T>
std::enable_if_t<std::is_integral_v<T>, T> twice(T x) { return x + x; }
```

若 `T` 不是整数，`enable_if_t<false, T>` 没有 `type` 成员，返回类型替换失败，`twice` 从候选集中消失；若没有别的重载匹配，才报“找不到匹配函数”。`enable_if` 通常放在返回类型、模板参数的默认实参或额外函数参数上，位置必须处于**立即上下文**；若把 `T::value_type` 之类写进函数体，失败发生在实例化函数体时，就变成硬错误了。

`std::void_t<...>` 是 C++17 的检测工具：它把任意一组类型实参映射成 `void`，只要其中一个类型表达式非法，偏特化就匹配失败，从而得到“特性是否存在”的布尔值。下面的代码检测类型是否有 `serialize()` 成员，并据此选择重载：

```cpp
#include <iostream>
#include <string>
#include <type_traits>
#include <utility>

template <class T>
using serialize_result_t = decltype(std::declval<const T&>().serialize());

template <class T, class = void>
struct has_serialize : std::false_type {};

template <class T>
struct has_serialize<T, std::void_t<serialize_result_t<T>>> : std::true_type {};

struct User {
    std::string serialize() const { return "user:42"; }
};
struct Plain { int x = 0; };

template <class T>
std::enable_if_t<has_serialize<T>::value, void> dump(const T& v) {
    std::cout << "serialize -> " << v.serialize() << '\n';
}

template <class T>
std::enable_if_t<!has_serialize<T>::value, void> dump(const T&) {
    std::cout << "no serialize\n";
}

int main() {
    std::cout << std::boolalpha
              << has_serialize<User>::value << ' '
              << has_serialize<Plain>::value << '\n';
    dump(User{});
    dump(Plain{});
}
```

预期输出：

```text
true false
serialize -> user:42
no serialize
```

`std::declval<const T&>()` 只出现在 `decltype` 这种不求值语境里，用来“假装有一个 T 对象”以检查表达式是否合法。`void_t` 把替换失败约束在偏特化的第二个模板参数上，因此是 SFINAE 友好的。若换成：

```cpp
template <class T>
auto dump(const T& v) -> decltype(v.serialize()) { v.serialize(); }
```

那么没有 `serialize()` 的类型会在返回类型替换阶段被剔除，而如果把 `v.serialize()` 写进函数体，`T = Plain` 时错误发生在实例化阶段，编译器直接报“`Plain` 没有成员 `serialize`”，不再给别的重载机会。这就是“立即上下文”的实践含义：**签名里的失败可被容忍，函数体里的失败不行**。

SFINAE 的代价是可读性：约束散落在返回类型、默认模板参数和 `decltype` 里，报错动辄几十行“替换失败”的模板实例化栈。C++20 的 `requires` 与 Concepts 把同一件事改写成了声明式的约束检查，错误信息也终于像人话。

## 可变参数模板、折叠表达式与 type_list

参数包（parameter pack）让模板接受任意多个类型或值：`template <class... Ts> struct type_list` 里的 `Ts` 是类型包，`void f(int... args)` 里是函数参数包。`sizeof...(Ts)` 在编译期给出包中元素个数；`Ts...` 是模式展开，模式中可以带更复杂的结构，如 `std::tuple<Ts*...>`。

C++17 之前处理参数包只能递归：写一个单参数基例，再写 `print(T v, Rest... rest)`，每次剥掉第一个参数。C++17 的折叠表达式把递归压成了一行：

| 写法 | 展开结果（三个参数） | 空包行为 |
| --- | --- | --- |
| `(args + ...)` | `a + (b + c)` | 除 `&&`、`\|\|`、`,` 外非良构 |
| `(... + args)` | `(a + b) + c` | 同上 |
| `(0 + ... + args)` | `0 + a + b + c` | 结果为 `0` |
| `(args + ... + 0)` | `a + b + c + 0` | 结果为 `0` |
| `(std::cout << ... << args)` | `((std::cout << a) << b) << c` | 不输出任何东西 |
| `(f(args), ...)` | `f(a), f(b), f(c)` | 结果为 `void()` |

空包规则很容易踩坑：`(args + ...)` 在没有参数时无法确定初值，直接非良构；`&&` 的空折叠是 `true`，`||` 是 `false`，逗号折叠是 `void()`，这正是“对空包检查所有元素都满足某性质”能写成一行的原因。对三个参数 `sum(1, 2, 3, 5)`，`(args + ...)` 展开为 `1 + (2 + (3 + 5))`，共 3 次加法，即 $n$ 个参数对应 $n-1$ 次二元运算。

把类型包当成数据结构，可以搭出最简的编译期链表 `type_list`。下面的程序同时演示了 `head`、`tail`、按类型求和的折叠，以及 `constexpr` 斐波那契：

```cpp
#include <array>
#include <cstddef>
#include <iostream>

template <class... Ts>
struct type_list {
    static constexpr std::size_t size = sizeof...(Ts);
};

template <class List>
struct head;

template <class T, class... Rest>
struct head<type_list<T, Rest...>> {
    using type = T;
};

template <class List>
struct tail;

template <class T, class... Rest>
struct tail<type_list<T, Rest...>> {
    using type = type_list<Rest...>;
};

template <class... Ts>
constexpr std::size_t total_size(type_list<Ts...>) {
    return (sizeof(Ts) + ... + 0);
}

constexpr long long fib(int n) {
    return n < 2 ? n : fib(n - 1) + fib(n - 2);
}

static_assert(fib(10) == 55);
static_assert(total_size(type_list<int, double, char>{}) == 13);

int main() {
    using L = type_list<int, double, char>;
    using L2 = tail<L>::type;
    std::cout << L::size << ' ' << L2::size << ' '
              << sizeof(head<L>::type) << '\n';
    std::cout << total_size(L{}) << ' ' << fib(10) << '\n';
    std::array<int, fib(6)> a{};   // 数组长度在编译期确定
    std::cout << a.size() << '\n';
}
```

预期输出：

```text
3 2 4
13 55
8
```

`head` 和 `tail` 都是偏特化：主模板没有定义，只有匹配 `type_list<T, Rest...>` 的偏特化给出 `type`。`total_size` 用 `(sizeof(Ts) + ... + 0)` 求和，空包时返回 `0`；`int`、`double`、`char` 之和是 $4+8+1=13$。`std::array<int, fib(6)>` 里 `fib(6)=8` 必须是常量表达式，因此 `fib` 被声明为 `constexpr`。实际工程中还会用 `std::index_sequence` 展开元组：

```cpp
template <class Tuple, std::size_t... Is>
auto tuple_sum(const Tuple& t, std::index_sequence<Is...>) {
    return (std::get<Is>(t) + ... + 0);
}
// 调用：tuple_sum(t, std::make_index_sequence<std::tuple_size_v<Tuple>>{})
```

`std::apply` 的内部实现就是这套“索引序列 + 折叠”的组合。递归展开在参数很多时会产生与参数个数同阶的模板深度，折叠表达式则把深度压到常数级，编译更快、错误更短。

## C++20 Concepts 与 requires：把约束写进类型系统

Concepts 把“模板参数需要满足什么”提升为语言的一等公民。一个 concept 是命名的布尔常量表达式，通常由 `requires` 表达式定义：

```cpp
template <class T>
concept Addable = requires(T a, T b) {
    { a + b } -> std::convertible_to<T>;
};

template <Addable T>
T sum3(T a, T b, T c) { return a + b + c; }
```

`requires` 表达式是“不要求值的合法性测试”：它检查列出的表达式是否良构，以及类型约束是否满足，不会真的执行 `a + b`。四种要求可以混用：简单要求 `a + b;`、复合要求 `{ a + b } -> std::convertible_to<T>;`、类型要求 `typename T::value_type;`、嵌套要求 `requires sizeof(T) > 4;`。最后的嵌套 `requires` 也是一个布尔表达式，可以用 `&&`、`||` 组合。

约束可以写在四个位置：类型参数后（`template <Addable T>`）、模板参数列表后（`template <class T> requires Addable<T>`）、函数声明后（尾置 `requires` 子句），以及 C++20 的简写函数参数 `void f(Addable auto x)`。意义相同，选择哪个只看可读性。标准库已内置大量 concept：`std::integral`、`std::floating_point`、`std::same_as`、`std::convertible_to`、`std::totally_ordered`、`std::invocable`、`std::ranges::range` 等，日常应优先复用。

Concepts 与重载决议的配合，关键在于**约束包含（subsumption）**。若约束 B 的每个原子约束都在 A 中出现（即 B 的约束比 A 更强），就称 B 包含 A；两个候选都可行时，更受约束的那个胜出。标准库的 `std::signed_integral` 定义为 `std::integral<T> && std::is_signed_v<T>`，因此对 `short` 这样的实参，`signed_integral` 重载比 `integral` 重载更特化。若两个约束互不包含，则保留两个候选，调用变成歧义。

```cpp
#include <concepts>
#include <iostream>
#include <string>
#include <type_traits>

template <class T>
concept Printable = requires(std::ostream& os, const T& v) {
    { os << v } -> std::same_as<std::ostream&>;
};

template <class T>
concept Addable = requires(T a, T b) {
    { a + b } -> std::convertible_to<T>;
};

template <Addable T>
T sum3(T a, T b, T c) { return a + b + c; }

template <Printable T>
void show(const T& v) { std::cout << v << '\n'; }

struct Point { int x, y; };
Point operator+(Point a, Point b) { return {a.x + b.x, a.y + b.y}; }
std::ostream& operator<<(std::ostream& os, const Point& p) {
    return os << '(' << p.x << ',' << p.y << ')';
}

int main() {
    std::cout << sum3(1, 2, 3) << ' ' << sum3(1.5, 2.5, 3.0) << '\n';
    show(Point{1, 2} + Point{3, 4});
    std::cout << std::boolalpha
              << Addable<int> << ' ' << Addable<Point> << ' '
              << Printable<Point> << ' ' << Printable<int> << '\n';
}
```

预期输出：

```text
6 7
(4,6)
true true true true
```

`sum3(1.5, 2.5, 3.0)` 输出 `7`，因为 `std::cout` 默认按 6 位有效数字打印 `double`。`Point` 通过自定义 `operator+` 与 `operator<<` 分别满足 `Addable` 与 `Printable`，不需要任何继承或注册。若把 `sum3` 换成未加约束的模板，报错会发生在函数体的 `a + b + c`；加了 `Addable` 后，错误在重载决议阶段就指出“`Point` 不满足 `Addable`”，并列出具体是哪条要求失败。

```svg
<!-- caption: 图 5-2：重载决议的筛选流程与约束包含（更受约束者优先） -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">重载决议筛选：SFINAE 在替换阶段剔除，Concepts 在约束阶段比较偏序</text>

  <!-- five stages -->
  <rect x="22" y="48" width="136" height="84" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="90" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">① 候选函数集</text>
  <text x="90" y="86" text-anchor="middle" font-size="10" fill="var(--svg-muted)">普通函数 +</text>
  <text x="90" y="101" text-anchor="middle" font-size="10" fill="var(--svg-muted)">所有函数模板</text>
  <text x="90" y="119" text-anchor="middle" font-size="10" fill="var(--svg-muted)">按名字与实参收集</text>

  <rect x="176" y="48" width="136" height="84" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="244" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">② 推导与替换</text>
  <text x="244" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">替换 T，检查签名</text>
  <text x="244" y="101" text-anchor="middle" font-size="10" fill="var(--svg-ink)">非法 → SFINAE 剔除</text>
  <text x="244" y="119" text-anchor="middle" font-size="10" fill="var(--svg-muted)">函数体内错误 = 硬错误</text>

  <rect x="330" y="48" width="136" height="84" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="398" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">③ 约束检查</text>
  <text x="398" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">requires / concept</text>
  <text x="398" y="101" text-anchor="middle" font-size="10" fill="var(--svg-ink)">求值为 false → 剔除</text>
  <text x="398" y="119" text-anchor="middle" font-size="10" fill="var(--svg-muted)">不满足时给出原因</text>

  <rect x="484" y="48" width="136" height="84" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="552" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">④ 偏序比较</text>
  <text x="552" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">更受约束者胜出</text>
  <text x="552" y="101" text-anchor="middle" font-size="10" fill="var(--svg-ink)">互不包含 → 歧义</text>
  <text x="552" y="119" text-anchor="middle" font-size="10" fill="var(--svg-muted)">约束包含决定优先级</text>

  <rect x="638" y="48" width="136" height="84" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="706" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">⑤ 最佳匹配</text>
  <text x="706" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">转换序列比较</text>
  <text x="706" y="101" text-anchor="middle" font-size="10" fill="var(--svg-ink)">同序列时非模板优先</text>
  <text x="706" y="119" text-anchor="middle" font-size="10" fill="var(--svg-muted)">生成最终调用</text>

  <!-- arrows -->
  <line x1="158" y1="90" x2="172" y2="90" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="167,85 177,90 167,95" fill="var(--svg-muted)"/>
  <line x1="312" y1="90" x2="326" y2="90" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="321,85 331,90 321,95" fill="var(--svg-muted)"/>
  <line x1="466" y1="90" x2="480" y2="90" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="475,85 485,90 475,95" fill="var(--svg-muted)"/>
  <line x1="620" y1="90" x2="634" y2="90" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <polygon points="629,85 639,90 629,95" fill="var(--svg-muted)"/>

  <!-- example panel -->
  <rect x="22" y="152" width="752" height="190" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="172" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">实例：三份候选在三次调用中的命运</text>

  <rect x="40" y="184" width="380" height="30" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="52" y="203" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">void f(int);</text>
  <text x="288" y="203" font-size="10" fill="var(--svg-muted)">非模板</text>

  <rect x="40" y="220" width="380" height="30" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="52" y="239" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">template&lt;class T&gt; requires Addable&lt;T&gt; void f(T);</text>

  <rect x="40" y="256" width="380" height="30" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="52" y="275" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">template&lt;class T&gt; requires RevIterator&lt;T&gt; void f(T);</text>

  <text x="440" y="196" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f(42)</text>
  <text x="500" y="196" font-size="10.5" fill="var(--svg-accent)">→ 非模板 f(int)：转换序列相同，非模板优先</text>
  <text x="440" y="230" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f(AddOnly{})</text>
  <text x="540" y="230" font-size="10.5" fill="var(--svg-amber)">→ 约束 Addable：RevIterator 不满足</text>
  <text x="440" y="264" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f(RevIter{})</text>
  <text x="540" y="264" font-size="10.5" fill="var(--svg-green)">→ RevIterator：包含 Addable，更特化</text>

  <text x="40" y="308" font-size="10" fill="var(--svg-muted)">RevIterator&lt;T&gt; = Addable&lt;T&gt; &amp;&amp; requires(T a) { *a; }　→ 原子约束集合是 Addable 的超集</text>
  <text x="40" y="326" font-size="10" fill="var(--svg-muted)">偏序只看“约束包含”，不看声明先后；若两个约束互不包含，调用直接报歧义</text>
</svg>
```

## 编译期计算：constexpr、consteval 与 constinit

SFINAE 是“用类型系统做条件分支”，`constexpr` 则是“把函数搬进编译期执行”。`constexpr` 函数在实参都是常量表达式时**可以**在编译期求值，否则退化为普通运行时函数；`constexpr` 变量隐含 `const`，要求初始化在编译期完成。C++11 的 `constexpr` 函数体只能有一条 `return`，C++14 起允许局部变量、循环和分支，C++20 进一步允许 `new`/`delete`、`std::vector`/`std::string`、`try`/`catch` 与虚函数，编译期计算的表达力已接近普通 C++。

上面 `fib` 是最朴素的递归版本。设 $C(n)$ 为计算 `fib(n)` 的调用次数，则 $C(0)=C(1)=1$，且 $C(n)=C(n-1)+C(n-2)+1$，解得 $C(n)=2F_{n+1}-1$（$F_k$ 为斐波那契数）。于是 `fib(10)` 的调用次数是 $2F_{11}-1=2\times 89-1=177$，`fib(40)` 则膨胀到 $2F_{41}-1=331160281$ 次——后者会撞上编译器的常量求值上限（Clang 默认步数约 1,048,576 步，GCC 对深度、循环与操作数也有默认限制），表现为“constexpr evaluation hit maximum step limit”。编译期计算不是免费的，递归写法在大输入上可能比运行时更糟；换成迭代写法，`fib(n)` 只需 $n-1$ 次加法，复杂度从指数级降到线性。

`consteval`（C++20）声明**立即函数**：每一次调用都必须在常量求值中完成，无法推迟到运行时，否则编译失败；`constinit` 则只保证变量做常量初始化，不能阻止它被修改，也不产生 `const`：

```cpp
consteval int square(int x) { return x * x; }
constexpr int k = square(12);       // 144，编译期常量
constinit int g = square(9);        // 81，静态初始化，但 g 不是 const
// constinit int bad = std::rand(); // 错误：不是常量初始化
// int runtime = 7; square(runtime); // 错误：consteval 不能运行时调用
```

`constinit` 解决的是“静态初始化顺序灾难”：命名空间作用域的变量若靠动态初始化，跨翻译单元时可能在被使用前尚未构造；`constinit` 要求编译器把它放进静态初始化阶段，若无法常量初始化就报错，比运行期偶发崩溃好得多。`constexpr`、`consteval` 与 `constinit` 的分工可以记成一句话：**constexpr 是“能编译期就编译期”，consteval 是“必须编译期”，constinit 是“构造必须编译期，之后可改”**。C++20 的 `std::is_constant_evaluated()` 与 C++23 的 `if consteval` 还能让同一函数在两条路径上采取不同实现，例如编译期用简单循环、运行期用 SIMD。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 模板函数在头文件声明、`.cpp` 定义，链接报 `undefined reference` | 使用点所在 TU 看不到定义，无法实例化 | 把模板定义移回头文件；或在 `.cpp` 里显式实例化所有需要的类型 |
| 给函数模板写偏特化，编译器报“不能偏特化函数模板” | 函数模板只支持全特化，偏特化必须改写为成对重载 | 用 `template <class T> void f(T*)` 重载；或用 `if constexpr` 在函数体内分流 |
| `enable_if` 写在函数体或默认实参之外的“非立即上下文”，SFINAE 失效 | 错误发生在实例化函数体阶段，属于硬错误 | 把约束放到返回类型、模板参数默认实参或 `requires` 子句里；C++20 改用 concept |
| 依赖类型缺少 `typename` / 依赖模板调用缺少 `template`，报语法错误 | 编译器在定义点无法判断 `T::X` 是类型还是值 | 类型前加 `typename`、模板成员调用前加 `template`；依赖基类成员用 `this->` 或 `Base<T>::` |
| 模板参数写 `T&&` 后左值实参无法绑定或类型推导出 `int&` 导致重载异常 | 混淆转发引用与右值引用；`T&&` 在模板里是转发引用 | 需要转发时配 `std::forward<T>`；明确只收右值时用 `std::type_identity_t<T>&&` 或非推导语境 |
| `if constexpr` 的丢弃分支仍然报错 | 丢弃分支不实例化但必须语法合法；非模板函数中两个分支都会被检查 | 分支内只写依赖 `T` 的表达式；把条件做成模板参数；检查是否误用了运行期 `if` |
| 空参数包上写 `(args + ...)` 编译失败 | 无初值的折叠对空包非良构 | 加初值写成 `(0 + ... + args)`；空包用 `&&`、`||`、`,` 有定义值 |
| 两个 concept 重载调用时报歧义 | 两个约束互不包含，或约束写法虽等价但原子约束来源不同 | 用“一个 concept 包含另一个”的层级组织约束；或显式写 `requires` 子句合并；检查原子约束是否来自同一 concept |
| 编译期递归太深或步数超限 | 模板递归/constexpr 递归在常量求值器中耗尽资源 | 改成迭代、加记忆化、降低模板深度；检查编译器默认 `-fconstexpr-steps` / `-fconstexpr-ops-limit` |

## 本章小结

- 模板是编译期代码生成器：定义点做阶段一检查并绑定非依赖名，实例化点替换实参、做 ADL 与依赖检查；模板定义通常必须放在头文件，实例化体以弱符号/COMDAT 在链接期去重，但编译期的 $K \times U$ 份处理无法省掉。
- 类模板支持全特化与偏特化，函数模板只能全特化、偏特化要用重载替代；`if constexpr` 在模板中跳过未选中分支的实例化，但仍要求语法合法。
- SFINAE 只在立即上下文中生效：签名（返回类型、模板参数、默认实参）里的替换失败会静默剔除候选，函数体内的失败则是硬错误；`enable_if`、`void_t`、`decltype`、`declval` 是 C++17 时代的检测工具。
- 参数包配合 `sizeof...` 与折叠表达式可在一行内完成求和、打印、逐项调用；空包的折叠规则因运算符而异；`type_list` 展示了用偏特化做编译期数据结构的基本手法。
- C++20 Concepts 用 `requires` 表达式声明约束，约束包含决定重载优先级：更受约束者胜出，互不包含则歧义；它把 SFINAE 的“静默替换失败”变成了可读的约束诊断。
- `constexpr` 可编译期也可运行期，`consteval` 强制编译期，`constinit` 只约束初始化时机；编译期递归要关注步数上限，迭代与记忆化往往更可靠。

## 动手练习与思考题

**练习 1（偏特化与 trait）**：不借助 `<type_traits>` 的 `is_pointer`，自己写 `IsPointer`，要求对 `int*`、`int`、`const int*`、`int* const`、`void(*)()` 都给出正确结果，并解释为什么 `const int*` 与 `int* const` 的结果都是 `true`。如果把偏特化写成 `template <class T> struct IsPointer<const T>` 会怎样？

<details>
<summary>参考答案与解题思路</summary>

主模板继承 `std::false_type`，再给 `T*` 写偏特化即可：

```cpp
#include <type_traits>

template <class T> struct IsPointer : std::false_type {};
template <class T> struct IsPointer<T*> : std::true_type {};

static_assert(IsPointer<int*>::value);
static_assert(!IsPointer<int>::value);
static_assert(IsPointer<const int*>::value);
static_assert(IsPointer<int* const>::value);
static_assert(IsPointer<void (*)()>::value);
```

`const int*` 是“指向 const int 的指针”，匹配 `T*` 时 `T = const int`；`int* const` 是“顶层 const 的指针”，偏特化匹配时顶层 cv 限定不影响 `T*` 的推导，仍匹配 `T*`。`void(*)()` 是函数指针，也匹配 `T*`。若只写 `IsPointer<const T>`，它匹配的是“顶层 const”类型：`const int` 会匹配，`const int*` 反而不会（顶层无 const），`int* const` 会匹配但语义是“顶层 const”，判断会失真。标准库的实现会先 `remove_cv` 再匹配 `T*`，正是为了把顶层 const 统一处理。

</details>

**练习 2（折叠表达式与空包）**：写一个变量模板 `all_true_v<Ts...>`，在空包时为 `true`，并要求所有类型都满足 `std::is_integral_v`；再写 `contains_v<T, List>` 判断类型 `T` 是否在 `type_list` 中。说明为什么不能直接用 `(std::is_integral_v<Ts> && ...)` 之外的其他折叠形式处理空包。

<details>
<summary>参考答案与解题思路</summary>

```cpp
#include <type_traits>

template <class... Ts>
inline constexpr bool all_true_v = (std::is_integral_v<Ts> && ...);

template <class T, class List> struct contains;
template <class T, class... Ts>
struct contains<T, type_list<Ts...>>
    : std::bool_constant<(std::is_same_v<T, Ts> || ...)> {};

template <class T, class List>
inline constexpr bool contains_v = contains<T, List>::value;

static_assert(all_true_v<>);                       // 空包：&& 折叠为 true
static_assert(all_true_v<int, long, char>);
static_assert(!all_true_v<int, double>);
static_assert(contains_v<int, type_list<char, int, double>>);
static_assert(!contains_v<float, type_list<char, int, double>>);
```

`&&` 折叠对空包的约定值是 `true`，`||` 是 `false`，这正是“全称/存在”量词在空集上的自然定义。若换成 `(std::is_integral_v<Ts> + ...)`，空包无法确定初值而非良构；`||` 写成 `(... || std::is_integral_v<Ts>)` 的空包值是 `false`，语义会反转。`contains` 同样利用了 `||` 折叠，注意 `std::bool_constant` 与 `std::is_same_v` 都是编译期常量，不产生运行时代码。

</details>

**练习 3（约束包含与重载）**：定义 `Decrementable`（支持 `--a`）与 `RevIterator`（在 `Decrementable` 基础上还支持 `*a`），并写两个同名重载 `advance`：一个接受 `Decrementable`，一个接受 `RevIterator`。说明传入同时满足两者的类型时调用哪个，传入只满足 `Decrementable` 的类型时调用哪个，以及如果把两个约束写成互相独立的两组 `requires` 表达式会发生什么。

<details>
<summary>参考答案与解题思路</summary>

```cpp
#include <concepts>
#include <iostream>

template <class T>
concept Decrementable = requires(T a) { --a; };

template <class T>
concept RevIterator = Decrementable<T> && requires(T a) { *a; };

template <Decrementable T>
void advance(T&) { std::cout << "dec\n"; }

template <RevIterator T>
void advance(T&) { std::cout << "rev\n"; }

struct DecOnly { DecOnly& operator--() { return *this; } };
struct RevIter { RevIter& operator--() { return *this; } int operator*() const { return 0; } };

int main() {
    DecOnly d; RevIter r;
    advance(d);   // dec
    advance(r);   // rev
}
```

`RevIterator<T>` 定义为 `Decrementable<T> && requires(T a) { *a; }`，它的原子约束是 `Decrementable<T>` 加上 `requires(T a) { *a; }`，而 `Decrementable<T>` 的原子约束是 `Decrementable<T>` 本身，前者包含后者（集合超集），因此对 `RevIter` 两个重载都可行但 `RevIterator` 更受约束，输出 `rev`；`DecOnly` 不满足 `*a`，只剩 `Decrementable` 可行，输出 `dec`。若把 `RevIterator` 写成与 `Decrementable` 无关的 `requires(T a) { --a; *a; }`，两个 concept 的原子约束没有包含关系，`RevIter` 同时满足两者且约束不可比较，调用就会歧义。约束包含看的是原子约束的“来源同一性”，不是逻辑等价。

</details>

**练习 4（编译期计算）**：用类模板偏特化 `Fib<N>` 在编译期计算斐波那契数，再用 `constexpr` 迭代函数算一遍，比较 `N=10` 的结果。说明如果 `N=50`，类模板递归与 `constexpr` 递归分别会遇到什么问题，并给出至少一种改进。

<details>
<summary>参考答案与解题思路</summary>

```cpp
#include <iostream>

template <int N>
struct Fib {
    static constexpr long long value = Fib<N - 1>::value + Fib<N - 2>::value;
};
template <> struct Fib<0> { static constexpr long long value = 0; };
template <> struct Fib<1> { static constexpr long long value = 1; };

constexpr long long fib_iter(int n) {
    long long a = 0, b = 1;
    for (int i = 0; i < n; ++i) { long long t = a + b; a = b; b = t; }
    return a;
}

int main() {
    static_assert(Fib<10>::value == 55);
    static_assert(fib_iter(10) == 55);
    std::cout << Fib<10>::value << ' ' << fib_iter(10) << '\n';
}
```

两者输出 `55 55`。类模板版每层 `Fib<N>` 都要实例化 `Fib<N-1>` 与 `Fib<N-2>`，虽然有记忆化（同一特化只实例化一次），但递归展开的实例化深度约为 $N$，`N=50` 会生成 50 层模板实例化，同时 `long long` 在 `N=93` 附近溢出；`constexpr` 递归版没有记忆化，调用次数按斐波那契指数增长，`fib(50)` 的递归调用数约 $2F_{51}-1 \approx 4.0\times 10^{10}$，远超常量求值步数上限。改进：把 `constexpr` 写成迭代版（线性步数）、对递归加记忆化数组，或直接用模板偏特化 + 迭代；同时注意 `N` 过大时 `long long` 溢出，应改用 `unsigned long long` 或在编译期限定范围。

</details>
