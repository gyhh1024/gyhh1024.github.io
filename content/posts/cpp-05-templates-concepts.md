---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 5
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 05 · 模板元编程、SFINAE 与 Concepts
summary: 从程序员视角重讲模板：实例化、特化、SFINAE、折叠表达式与 C++20 Concepts。重点是怎样读懂报错、怎么写约束、面试怎么答，附可运行示例、编译排错命令与一个小型序列化器实战。
---

## 本章目标与前置知识

第 2 章手写 `shared_ptr` 时，我们借模板把删除器类型编进了类里；第 1 章又见过模板定义留在头文件却忘了实例化而触发的未定义引用。模板是 C++ 的编译期代码生成机制：同一份源码按类型“复印”成不同的函数与类，再由链接器去重。它带来零开销抽象，也带来冗长报错、目标文件膨胀，以及 SFINAE 这种“拿编译失败当分支条件”的技法。C++20 的 Concepts 正是为了把这套技法收编进类型系统。

这一章不要求你背标准条款，也不要求你成为模板元编程选手。面向日常开发，真正需要的是三件事：看懂模板代码在什么时候被实例化、把编译器报错定位到最小的一行、能用约束把接口意图写清楚。下面按“能做什么”列出目标：

- 能判断一个模板该放头文件还是 `.cpp`，遇到 `undefined reference` 时知道去查“实例化是否可见”，并会用显式实例化与 `extern template` 控制编译成本。
- 能独立读懂 20 行以上的模板报错：先找第一条 `error:`，再顺着 `required from` 链找到真正失败的调用点，并用最小复现快速验证。
- 能用 C++20 `concept`/`requires` 写出可读的约束；在 C++17 老代码里也能读懂 `enable_if`、`void_t`、`declval` 并安全修改。
- 能用可变参数模板与折叠表达式完成“逐项打印、求和、调用”这类小工具，知道空包时哪些写法会编译失败。
- 能在全特化、偏特化、重载、`if constexpr` 之间做工程选择，并说清函数模板为什么不能偏特化。
- 面试能讲清模板实例化、两阶段查找、SFINAE 的“立即上下文”、约束包含以及 `constexpr`/`consteval`/`constinit` 的区别。

**前置知识**：第 1 章的翻译单元、模板实例化与 ODR；第 2 章的 RAII 与异常安全；能读写 `std::vector<T>` 这类标准容器。示例以 C++17 为基线，Concepts 部分需要 GCC 10+、Clang 12+ 或 MSVC 19.28+，统一加 `-std=c++20`。模板报错在不同编译器上措辞差异很大，本章以 GCC/Clang 为主，遇到 MSVC 时看 `Cxxxx` 编号和“see reference to function template instantiation”即可。

## 程序员视角：这章用在哪

模板不是“库作者才配用的高级特性”。只要你在 C++ 里写过 `std::vector<T>`、调用过 `fmt::print` 或 `std::format`、给日志宏加过类型安全的封装、在游戏或图形代码里用过 `glm`/`Eigen`，你天天都在消费模板；区别只是有没有读过它的源码。业务代码中真正需要你“写模板”的场景通常是：给一组类型提供统一接口、把运行时分发换成编译期分发、或者写一个需要同时服务 `int`、`double`、`std::string` 的小工具。这些场景对模板的要求是“能读、能改、报错能查”，而不是手写编译期排序。

在后端与基础设施里，模板大量出现在序列化、RPC 编解码、ORM 和日志框架中：`nlohmann::json`、`fmt`、`absl`、`Protobuf` 的 C++ 生成代码、`sqlite_orm` 都靠模板把“字段名到成员”的映射放在编译期完成。客户端与图形/音视频方向，数学库会用模板与表达式模板消除中间临时对象，引擎的组件注册、资源句柄、着色器参数绑定也常依赖类型列表；嵌入式则看中“零开销抽象”和可内联。AI 应用方向，哪怕你只做业务集成、不碰算子，推理框架的 dtype/device 分发和自定义算子注册也建立在 C++ 模板之上——面试聊“看过框架源码”时，能说清 `ATen`/`Tensor` 风格的类型分发比背概念更加分。

对“不做算法工程师”的读者，这一章的性价比很高：它是读懂现代 C++ 库源码的门票，也是区分“会写 C++”和“只会写 C with class”的分水岭。面试官通常不会让你现场写 `type_list`，但会问“模板为什么放头文件”“`enable_if` 和 `concepts` 有什么区别”“模板编译慢怎么优化”。**可以先跳过的细节**：编译期排序/图算法、手写一整套 `type_traits`、SFINAE 的极端偏序 corner case、C++11 时代的奇技；等你在真实项目里需要裁剪一个模板库时再回来补。第一遍读，先把“两阶段查找、立即上下文、折叠空包、约束包含”四件事弄明白即可。

- **通用库与框架**：`fmt`、`nlohmann::json`、`Eigen`、`absl`、`PyTorch ATen` 的公开接口都基于模板；不看源码也要能读懂报错与约束。
- **性能敏感路径**：模板 + 内联把运行时多态换成编译期分发；收益是零开销、可内联，代价是编译时间与二进制体积。
- **业务基础组件**：类型安全的日志字段、配置项解析、固定类型集合的枚举/分发，都是“几十行模板”能显著减少样板代码的地方。
- **面试**：模板实例化、SFINAE、Concepts、`constexpr` 家族是高频题；回答时给出“使用场景 + 代价”比堆术语得分高。
- **可先跳过**：编译期算法、手写 trait 全家桶、函数模板全特化的历史包袱；遇到 C++11/14 老代码再针对性查。

## 模板不是泛型函数，而是编译期复印机

`template <class T> T max(T a, T b)` 本身不是函数，只是一份“模具”。编译器在定义点检查语法和模板参数用法，却不生成机器码；直到某个调用点出现 `max(3, 7)`，它才用 `int` 替换 `T`，把函数体实例化成一个真实的 `max<int>`，再送去参与重载决议。类模板同理：`template <class T> struct Box` 是蓝图，`Box<int>` 才是一个完整类型。你可以把它记成一句面试话术：**函数模板是生成函数的配方，而不是函数；类模板是生成类型的配方，而不是类型。**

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

最后一行是完美转发的基础：`T&&` 既能绑定左值也能绑定右值。左值时 `T` 推导为 `int&`，`T&&` 折叠回 `int&`；右值时 `T` 为 `int`，`T&&` 就是 `int&&`。配合 `std::forward<T>(x)` 才能把原始值类别交给下一层。注意 `std::forward` 只该在“转发”场景使用；普通函数里直接按值或按 `const&` 接收更清楚，也不要对同一个对象 `forward` 两次。

```cpp
#include <iostream>
#include <utility>

void sink(int&) { std::cout << "lvalue\n"; }
void sink(int&&) { std::cout << "rvalue\n"; }

template <class T>
void relay(T&& x) {
    // T 是 int& 时，forward 仍交出左值；T 是 int 时交出右值
    sink(std::forward<T>(x));
}

int main() {
    int n = 7;
    relay(n);    // T 推导为 int&
    relay(42);   // T 推导为 int
}
```

预期输出：

```text
lvalue
rvalue
```

判断“是不是转发引用”有个简单口诀：形如 `T&&`、`T` 是当前函数模板的模板参数、且调用时靠实参推导（不是显式指定、也不是类模板成员中写死的类型）。`const T&&`、`std::vector<T>&&` 都不是转发引用。面试里还会追问“为什么 `std::move` 之后还能用”，答案不是语言保证，而是你自己必须保证不再读取被移动对象——移动构造与移动赋值可能已经搬走了资源。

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

`show(t)` 的候选集由“定义点普通查找看到的 `::show(double)`”和“实例化点 ADL 找到的 `ns::show(S)`”合并，后者精确匹配而胜出；`show(1)` 与 `T` 无关，早在定义点就绑死在 `::show(double)` 上，哪怕实例化点再声明一个更合适的 `show(int)` 也改不了它。由此引出一个常见的“诡异”现象：后来声明的全局重载对依赖调用并不可见，除非它位于实参的关联命名空间里。工程上的建议很朴素：**不要把模板依赖的重载藏在调用点之后**；需要自定义行为时，用 ADL 约定（在类型所在命名空间提供 `swap`、`begin`、`serialize` 等），或者用 C++20 `concept` + `tag_invoke` 风格显式分发。

依赖名还会带来语法歧义。若 `typename T::value_type` 中的 `T::value_type` 是依赖名，必须加 `typename` 表明它是类型；若调用依赖模板 `obj.template foo<int>()`，必须加 `template`。从依赖基类继承来的成员也不会在阶段一被找到，需要写 `this->g()` 或 `Base<T>::g()`。这些报错通常表现为“`typename` 缺失”或“`template` 缺失”，定位时直接看第一条 `error:` 指向的那一行，别被后续几十行带偏。

### 实例化、编译膨胀与链接去重

函数模板的隐式实例化由“使用”触发，例如调用、取地址、作为参数传给另一个模板。也可以显式命令编译器生成：`template int max<int>(int, int);` 会在当前翻译单元产出一份实例化定义；`extern template int max<int>(int, int);` 则告诉编译器“别处已经生成，这里只声明”。类模板实例化的是类定义，成员函数默认**按需实例化**：只调用 `Box<T>::get()`，不会生成 `Box<T>::reset()` 的代码，这也是 `std::vector` 能在 C++17 起支持不完整元素类型的原因之一。

模板定义必须对每个使用它的翻译单元可见，所以通常放头文件。若把定义放进 `.cpp`，别的翻译单元只看到声明，无法实例化，链接器只能报 `undefined reference`——这与第 1 章“模板实例化缺失”是同一件事。多个翻译单元各自生成同一实例化，是否违反 ODR？模板实例化以弱符号（COMDAT）形式存在，链接器会合并去重，因此最终只保留一份机器码。但**编译期**的重复劳动不会消失：若模板有 K 个实例化、被 U 个翻译单元包含，编译器就要处理 K × U 份实例化体。例如 5 种类型、40 个翻译单元，编译期要生成并优化 200 份实例化，链接后只剩 5 份。

<details>
<summary>数学推导（可选看）：实例化体数量与编译成本模型</summary>

设某个函数模板实际用到了 $K$ 组模板实参，被 $U$ 个翻译单元包含（每个翻译单元都调用或间接用到它），单份实例化体的平均编译成本为 $t$。编译期工作量约为：

$$
W_{\text{compile}} = K \times U \times t
$$

链接期去重后只保留 $K$ 份机器码，因此**运行期体积**约与 $K$ 成正比，而**编译时间**约与 $K \times U$ 成正比。代入 $K=5$、$U=40$，编译期要处理 200 份实例化；若 $t$ 相同，把 40 个翻译单元缩减到 10 个，编译时间接近降为原来的四分之一，而最终二进制大小不变。

降低 $K \times U$ 的常见手段：

1. **显式实例化 + `extern template`**：把实例化集中到一个 `.cpp`，其他翻译单元只声明，避免重复生成。

```cpp
// max_int.cpp —— 只在这里真正生成 max<int>
#include "max.hpp"
template int max<int>(int, int);

// 其他 .cpp 在包含 max.hpp 后加：
extern template int max<int>(int, int);   // 本 TU 不再生成
```

2. **减少模板参数组合**：很多“模板爆炸”来自 `A<B<C<T>>>` 层层嵌套；把稳定部分收敛成非模板类，或者把常见类型组合显式枚举。

3. **把重模板隔离到少数翻译单元**：接口尽量薄，实现放进 `.cpp` 或内部头文件；配合 Clang `-ftime-trace` 找到真正昂贵的实例化。

</details>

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
  <text x="411" y="184" text-anchor="middle" font-size="10" fill="var(--svg-ink)">依赖调用：定义点查找 + ADL</text>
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

类模板的偏特化是 `type_traits` 的基石。下面这个 `TypeName` 同时给出了主模板、显式全特化与两个偏特化，并补了一个可直接运行的小 `main`：

```cpp
#include <iostream>
#include <type_traits>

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

template <class T>
void show(const char* label) {
    std::cout << label << " -> " << TypeName<T>::value << '\n';
}

int main() {
    show<int>("int");
    show<const int>("const int");
    show<int*>("int*");
    show<const int*>("const int*");
    show<int* const>("int* const");
    show<double>("double");
}
```

预期输出：

```text
int -> int
const int -> const
int* -> pointer
const int* -> pointer
int* const -> const
double -> unknown
```

对 `int`、`const int`、`int*`、`const int*`、`int* const`、`double` 取值，依次得到 `int`、`const`、`pointer`、`pointer`、`const`、`unknown`。注意 `const int*` 是“指向 const int 的指针”，顶层没有 const，因此匹配 `T*`（`T = const int`）；若写成 `int* const`（顶层 const 的指针），它匹配 `const T`（`T = int*`），得到 `const`，而 `T*` 根本匹配不上它——偏特化匹配不会忽略实参的顶层 const。这也解释了标准库的两个细节：`std::remove_pointer` 需要为 `T* const`、`T* volatile`、`T* const volatile` 分别写特化；`std::is_pointer<int* const>` 仍为 true，是因为实现上会先去掉顶层 cv（或使用编译器内建）再判断，而不是靠 `T*` 直接匹配。所以 `TypeName<int* const>` 会落到 `const` 分支，而不是 `pointer`。标准库的 `std::remove_reference_t`、`std::remove_cv_t`、`std::conditional_t`、`std::decay_t` 都是一组组偏特化拼出来的“类型计算器”。写自己的 trait 时，建议先用几条 `static_assert` 把预期钉死，避免“我以为它匹配了 `T*`”这类事故：

```cpp
static_assert(std::is_same_v<std::remove_cv_t<decltype(TypeName<const int*>::value)>, const char*>);
static_assert(TypeName<const int*>::value[0] == 'p');   // 指向 const 的指针 → pointer
static_assert(TypeName<int* const>::value[0] == 'c');   // 顶层 const 指针 → const
static_assert(std::is_pointer_v<const int*>);           // is_pointer 会处理顶层 cv
static_assert(std::is_pointer_v<int* const>);
static_assert(std::is_const_v<int* const>);
static_assert(!std::is_const_v<const int*>);
```

C++17 的 `if constexpr` 把大量“编译期选分支”的场景从标签分派中解放出来。标签分派需要两个重载 `impl(T, std::true_type)` / `impl(T, std::false_type)`，再传 `std::is_integral<T>{}`；`if constexpr` 直接写分支，且**条件依赖模板参数时，未被选中的分支不会被实例化**：

```cpp
#include <iostream>
#include <string>
#include <type_traits>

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

int main() {
    std::cout << describe(42) << ' '
              << describe(3.5) << ' '
              << describe(std::string("hi")) << '\n';
}
```

预期输出：

```text
integral:42 float:3.500000 other
```

对 `42`、`3.5`、`std::string("hi")` 调用，输出 `integral:42 float:3.500000 other`。被丢弃的分支虽然不实例化，但**语法仍然要合法**——它必须能通过阶段一的解析；如果分支里写了依赖 `T` 才成立的表达式（如 `v.serialize()`），才安全。若把 `if constexpr (true)` 写在非模板函数里，两个分支都会被检查，类型错误照样报错。`if constexpr` 也不能替代运行期 `if`：条件必须是常量表达式，而且只能出现在模板中才能真正“跳过”实例化。

## SFINAE 与 type_traits：让不匹配的候选安静消失

重载决议面对函数模板时，要先为每个候选做模板实参推导，再把推导出的类型代入函数签名。标准规定：**若替换过程在“立即上下文”中产生了非法类型或表达式，这不算错误，只是该特化被移出候选集**——Substitution Failure Is Not An Error，缩写 SFINAE。`std::enable_if` 正是利用这一点：让“条件不满足”表现为“替换不出返回类型”，而不是直接报错。

```cpp
// 片段：T 不是整数时，enable_if_t<false, T> 没有 type 成员，返回类型替换失败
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
// 片段：返回类型里的替换失败可被容忍；函数体里的失败是硬错误
template <class T>
auto dump(const T& v) -> decltype(v.serialize()) { v.serialize(); }
```

那么没有 `serialize()` 的类型会在返回类型替换阶段被剔除，而如果把 `v.serialize()` 写进函数体，`T = Plain` 时错误发生在实例化阶段，编译器直接报“`Plain` 没有成员 `serialize`”，不再给别的重载机会。这就是“立即上下文”的实践含义：**签名里的失败可被容忍，函数体里的失败不行**。

SFINAE 的代价是可读性：约束散落在返回类型、默认模板参数和 `decltype` 里，报错动辄几十行“替换失败”的模板实例化栈。C++20 的 `requires` 与 Concepts 把同一件事改写成了声明式的约束检查，错误信息也终于像人话。维护老代码时，你完全可以“只读不改”：看到 `enable_if`、`void_t`、`decltype(declval<...>())` 的组合，先在脑子里翻译成“这个函数只在满足某条件时可用”，再决定要不要用 concept 重写。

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

空包规则很容易踩坑：`(args + ...)` 在没有参数时无法确定初值，直接非良构；`&&` 的空折叠是 `true`，`||` 是 `false`，逗号折叠是 `void()`，这正是“对空包检查所有元素都满足某性质”能写成一行的原因。对四个参数 `sum(1, 2, 3, 5)`，`(args + ...)` 展开为 `1 + (2 + (3 + 5))`，共 3 次加法，即 n 个参数对应 n-1 次二元运算。这个“n-1”值得记住，面试常问“为什么空包要特殊处理”。

<details>
<summary>数学推导（可选看）：折叠表达式的运算次数与空包恒等式</summary>

设参数包为 $a_1,\dots,a_n$，二元运算符为 $\oplus$。

**运算次数**：右折叠 `(args + ...)` 展开为

$$
a_1 + (a_2 + ( \cdots + a_n))
$$

它需要 $n-1$ 次二元加法：每合并一个参数消耗一次运算。左折叠 `(... + args)` 展开为 `((a1 + a2) + ...) + an`，同样需要 $n-1$ 次。折叠只改变结合顺序，不改变运算次数；结合顺序会影响浮点结果、重载选择与短路行为，所以 `(a + b + c)` 与 `std::accumulate` 的初值策略都值得注意。

**空包恒等式**：折叠表达式的空包值只在运算符有“单位元”时才有定义。标准规定的空包结果为：

| 运算符 | 空包值 | 直觉 |
| --- | --- | --- |
| `&&` | `true` | 空集上“所有元素都为真”为真（全称量词） |
| `\|\|` | `false` | 空集上“存在元素为真”为假（存在量词） |
| `,` | `void()` | 什么也不做 |
| `+`、`*`、比较等 | 无定义（非良构） | 标准不给通用单位元 |

因此 `(args + ...)` 在 $n=0$ 时无法确定初值，是编译错误；而 `(0 + ... + args)` 把初值显式写成 0，空包得 0，n 个参数需要 $n$ 次加法（比无初值多一次，但换来空包可用的统一形式）。

</details>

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

预期输出（`sizeof` 以 x86-64 常见实现为准）：

```text
3 2 4
13 55
8
```

`head` 和 `tail` 都是偏特化：主模板没有定义，只有匹配 `type_list<T, Rest...>` 的偏特化给出 `type`。`total_size` 用 `(sizeof(Ts) + ... + 0)` 求和，空包时返回 `0`；`int`、`double`、`char` 之和是 4+8+1=13（`static_assert` 假设常见平台的尺寸；换到 `int`/`double` 宽度不同的平台要相应调整）。`std::array<int, fib(6)>` 里 `fib(6)=8` 必须是常量表达式，因此 `fib` 被声明为 `constexpr`。实际工程中还会用 `std::index_sequence` 展开元组：

```cpp
#include <tuple>
#include <utility>

template <class Tuple, std::size_t... Is>
auto tuple_sum(const Tuple& t, std::index_sequence<Is...>) {
    return (std::get<Is>(t) + ... + 0);
}

// 调用：
// auto t = std::make_tuple(1, 2, 3);
// auto s = tuple_sum(t, std::make_index_sequence<std::tuple_size_v<decltype(t)>>{});
```

`std::apply` 的内部实现就是这套“索引序列 + 折叠”的组合。递归展开在参数很多时会产生与参数个数同阶的模板深度，折叠表达式则把深度压到常数级，编译更快、错误更短。写“逐项打印”时，`(std::cout << ... << args)` 比递归简单得多，但注意它要求所有参数都能被 `operator<<` 接受，且空包时什么都不打印（返回 `std::ostream&`，不是 `void`）。

## C++20 Concepts 与 requires：把约束写进类型系统

Concepts 把“模板参数需要满足什么”提升为语言的一等公民。一个 concept 是命名的布尔常量表达式，通常由 `requires` 表达式定义：

```cpp
// 片段：约束可以直接写在模板参数上
template <class T>
concept Addable = requires(T a, T b) {
    { a + b } -> std::convertible_to<T>;
};

template <Addable T>
T sum3(T a, T b, T c) { return a + b + c; }
```

`requires` 表达式是“不要求值的合法性测试”：它检查列出的表达式是否良构，以及类型约束是否满足，不会真的执行 `a + b`。四种要求可以混用：简单要求 `a + b;`、复合要求 `{ a + b } -> std::convertible_to<T>;`、类型要求 `typename T::value_type;`、嵌套要求 `requires sizeof(T) > 4;`。最后的嵌套 `requires` 也是一个布尔表达式，可以用 `&&`、`||` 组合。

约束可以写在四个位置：类型参数后（`template <Addable T>`）、模板参数列表后（`template <class T> requires Addable<T>`）、函数声明后（尾置 `requires` 子句），以及 C++20 的简写函数参数 `void f(Addable auto x)`。意义相同，选择哪个只看可读性。标准库已内置大量 concept：`std::integral`、`std::floating_point`、`std::same_as`、`std::convertible_to`、`std::totally_ordered`、`std::invocable`、`std::ranges::range` 等，日常应优先复用。

Concepts 与重载决议的配合，关键在于**约束包含（subsumption）**。若 A 的每一条原子约束都能在 B 中找到同一条（即 B 的原子约束集合是 A 的超集），就称 B 包含（subsume）A，B 比 A 更受约束；两个候选都可行时，更受约束的那个胜出。标准库的 `std::signed_integral` 定义为 `std::integral<T> && std::is_signed_v<T>`，它的原子约束集合包含 `integral<T>` 的原子约束，因此对 `short` 这样的实参，`signed_integral` 重载比 `integral` 重载更特化。若两个约束互不包含，则保留两个候选，调用变成歧义。注意这里的“包含”看的是原子约束的来源与同一性，不是逻辑等价：若两个重载分别约束为 `A && B` 与 `B && A`，两者逻辑等价、原子约束集合相同，谁也没有严格更受约束，调用会歧义；而把 `A && B` 写成“强约束复用弱约束”的层级（`C = A && B`，一个重载 `A`、另一个 `C`），`C` 才严格包含 `A`。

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

预期输出（`std::cout` 默认按 6 位有效数字打印 `double`）：

```text
6 7
(4,6)
true true true true
```

`sum3(1.5, 2.5, 3.0)` 输出 `7`，因为 `std::cout` 默认按 6 位有效数字打印 `double`。`Point` 通过自定义 `operator+` 与 `operator<<` 分别满足 `Addable` 与 `Printable`，不需要任何继承或注册。若把 `sum3` 换成未加约束的模板，报错会发生在函数体的 `a + b + c`；加了 `Addable` 后，错误在重载决议阶段就指出“`Point` 不满足 `Addable`”，并列出具体是哪条要求失败。高频面试点是“为什么 `Printable<Point>` 是 true”——因为 `requires` 只检查表达式是否合法，不检查库是否“注册”过；这也是 Concepts 与接口/继承体系的根本差异。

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

上面 `fib` 是最朴素的递归版本。`fib(10)` 会执行 177 次函数调用，`fib(40)` 则膨胀到约 $3.3 \times 10^8$ 次——后者会撞上编译器的常量求值上限，表现为 “constexpr evaluation hit maximum step limit”。推导见下方折叠块；工程结论很简单：**编译期计算不是免费的，递归写法在大输入上可能比运行时更糟；换成迭代写法，`fib(n)` 只需 n-1 次加法，复杂度从指数级降到线性。**

<details>
<summary>数学推导（可选看）：朴素递归 fib 的调用次数与编译期步数上限</summary>

设 $C(n)$ 为计算 `fib(n)` 时函数 `fib` 的调用次数（包含入口调用本身）。边界为：

$$
C(0)=C(1)=1
$$

对 $n \ge 2$，一次调用会分别调用 `fib(n-1)` 和 `fib(n-2)`，因此：

$$
C(n)=C(n-1)+C(n-2)+1
$$

令 $D(n)=C(n)+1$，则 $D(n)=D(n-1)+D(n-2)$，且 $D(0)=2$、$D(1)=2$。用数学归纳法（或比对斐波那契数列初值）可得：

$$
D(n)=2F_{n+1}, \qquad C(n)=2F_{n+1}-1
$$

其中 $F_0=0$、$F_1=1$、$F_k=F_{k-1}+F_{k-2}$。代入检查：

- $C(10)=2F_{11}-1=2\times 89-1=177$；
- $C(40)=2F_{41}-1=2\times 165580141-1=331160281$。

Clang 的常量求值默认步数上限约为 1,048,576（`-fconstexpr-steps` 可调），因此 `fib(40)` 远未算完就会触发 “constexpr evaluation hit maximum step limit”。GCC 也有深度、循环与操作数上限，具体默认值随版本变化，可用 `g++ --help=common` 或编译器文档确认。即使调大上限，编译时间也会按调用次数增长，不划算。

**改进**：改成迭代版本，循环 $n$ 次，时间复杂度 $O(n)$、额外空间 $O(1)$：

```cpp
constexpr long long fib_iter(int n) {
    long long a = 0, b = 1;
    for (int i = 0; i < n; ++i) {
        long long t = a + b;
        a = b;
        b = t;
    }
    return a;
}
```

也可以用类模板偏特化加“记忆化”（同一特化只实例化一次），把实例化数量压到 $O(n)$；但要注意 `long long` 在 $F_{93}$ 附近溢出。工程上更推荐迭代写法，并在 `static_assert` 里锁定小输入的预期结果。

</details>

`consteval`（C++20）声明**立即函数**：每一次调用都必须在常量求值中完成，无法推迟到运行时，否则编译失败；`constinit` 则只保证变量做常量初始化，不能阻止它被修改，也不产生 `const`：

```cpp
#include <cstdlib>
#include <iostream>

consteval int square(int x) { return x * x; }
constexpr int k = square(12);       // 144，编译期常量
constinit int g = square(9);        // 81，静态初始化，但 g 不是 const

int main() {
    std::cout << k << ' ' << g << ' ' << square(5) << '\n';
    g = 100;                        // constinit 不阻止修改
    std::cout << g << '\n';
    // constinit int bad = std::rand(); // 错误：不是常量初始化
    // int runtime = 7; square(runtime); // 错误：consteval 不能运行时调用
}
```

预期输出：

```text
144 81 25
100
```

`constinit` 解决的是“静态初始化顺序灾难”：命名空间作用域的变量若靠动态初始化，跨翻译单元时可能在被使用前尚未构造；`constinit` 要求编译器把它放进静态初始化阶段，若无法常量初始化就报错，比运行期偶发崩溃好得多。`constexpr`、`consteval` 与 `constinit` 的分工可以记成一句话：**constexpr 是“能编译期就编译期”，consteval 是“必须编译期”，constinit 是“构造必须编译期，之后可改”**。C++20 的 `std::is_constant_evaluated()` 与 C++23 的 `if consteval` 还能让同一函数在两条路径上采取不同实现，例如编译期用简单循环、运行期用 SIMD；`if consteval` 需要 C++23 编译器支持，使用前查特性宏与编译器版本表。

## 面试高频与速查

**Q：模板为什么一般写在头文件？链接报 `undefined reference` 怎么定位？**
A：模板在实例化点才生成代码，使用点必须看到定义；若定义在 `.cpp` 且没有显式实例化，别的翻译单元只有声明。定位顺序：先把报错里的符号用 `c++filt` 还原，确认缺的是哪个实例化；用 `nm -C` 查目标文件里有没有这个符号；再决定把定义移回头文件，或在 `.cpp` 里显式实例化。面试时补一句“`extern template` 可以避免多个 TU 重复实例化”，会显得不是只会“挪代码”。

**Q：全特化、偏特化、重载怎么选？函数模板为什么不能偏特化？**
A：类模板与变量模板可以全特化、偏特化；函数模板只能全特化，按类型模式分支要写成重载，或把分支收进 `if constexpr`。函数全特化必须在首次使用前声明，否则会“先实例化后特化”，工程上尽量少用。记忆点：**类模板靠偏特化做类型计算，函数模板靠重载做分派。**

**Q：SFINAE 到底“失败”在哪？为什么函数体里的错误不能 SFINAE？**
A：替换模板实参到函数签名的“立即上下文”（返回类型、参数类型、模板参数默认值等）时非法，该候选被静默剔除，不报错；函数体属于实例化阶段，替换已经成功，此时失败是硬错误。C++20 的 `requires` 更清晰，还能在诊断里说明哪条约束不满足。面试加分：`void_t`、`enable_if`、`declval` 都是在 C++17 及以前把失败限制在签名里的工具。

**Q：`enable_if` 与 Concepts 有什么区别？**
A：`enable_if` 是替换技巧，约束散落在返回类型或模板参数上，报错难读；concept 是命名的布尔约束，可组合、可继承（约束包含）、诊断可读，还能用于简写函数参数与类模板。新代码用 concepts；维护 C++11/14/17 老代码时，把 `enable_if` 读成“仅在条件满足时参与重载”，通常不需要重写。

**Q：折叠表达式的空包规则是什么？**
A：`&&` 空折叠为 `true`，`||` 为 `false`，逗号为 `void()`；`(0 + ... + args)` 这类显式给初值的折叠，空包得初值 0；无初值的 `(args + ...)` 空包非良构。n 个参数做二元折叠需要 n-1 次运算。写“所有类型都满足某性质”时用 `(pred<Ts> && ...)`，空包自然是 `true`。

**Q：`T&&` 什么时候是转发引用？**
A：当 `T` 是函数模板的模板参数，形参写成 `T&&`，且调用时靠实参推导（不是显式指定模板实参，也不是类模板中固定的成员类型）时，它是转发引用：左值实参推导出 `T = int&`，经引用折叠后形参是 `int&`；右值实参推导出 `T = int`。配合 `std::forward<T>` 恢复原始值类别，`std::forward` 一个对象只做一次。

**Q：`constexpr`、`consteval`、`constinit` 三者区别？**
A：`constexpr` 函数“能”在编译期求值，变量隐含 `const`；`consteval` 函数必须在编译期求值，否则编译失败；`constinit` 只约束静态初始化必须在编译期完成，变量本身仍可变、也不是 `const`。编译期递归要关注步数上限，迭代与记忆化通常更稳。

**Q：两个 concept 重载为什么会歧义？约束包含是什么？**
A：重载可行性相同后，编译器比较约束的偏序：若 A 的原子约束都能在 B 中找到同一条（且来源关系满足包含规则），则 B 更受约束、优先。两个 concept 若只是逻辑上等价、原子约束来源不同，可能互不包含，调用就报歧义。做法：让强约束复用弱约束（`RevIterator = Decrementable && ...`），或把判断合并进一个约束。

**Q：模板报错几十行怎么读？模板编译慢、体积大怎么治？**
A：只读第一条 `error:` 和它下面的 `required from` 链，找到“你的代码里哪次调用触发了哪个实例化”；用最小复现、`-fmax-errors=3`、`-ftemplate-backtrace-limit=0` 控制输出，别从头读到底。编译慢先看 `-ftime-trace`/`-ftime-report`，常见原因是重复实例化与模板组合爆炸：显式实例化、`extern template`、减少模板参数、把重模板隔离到少数 TU。体积大则检查是否无意中实例化了大量组合，或把 `std::function`/虚函数用在能接受它的地方。

**Q：`requires` 表达式里会真的执行代码吗？**
A：不会。它只检查表达式是否良构、类型约束是否满足；被检查的函数不需要有定义。因此 `Printable<Point>` 做的是“接口形状检查”，不是“注册检查”。如果想让某类“显式选择加入”，要么用类型 trait 做约束，要么用 CRTP/tag 显式声明，别把要求误当成能自动检查语义。

**一句话记住**：

- 模板是编译器按类型复印代码；定义要让使用点可见，重复实例化在链接期去重，但编译期重复劳动省不掉。
- 签名里的替换失败可容忍，函数体里的失败是硬错误；新代码用 concept 取代一大堆 `enable_if`。
- 折叠空包：`&&` 为真、`||` 为假、逗号为 `void()`，加减乘没有初值就非良构。
- `constexpr` 能编译期就编译期，`consteval` 必须编译期，`constinit` 只管初始化时机。
- 模板报错先看第一条 `error:` 与 `required from` 链；先缩成 10 行最小复现，再谈修复。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 模板函数在头文件声明、`.cpp` 定义，链接报 `undefined reference` | 使用点所在 TU 看不到定义，无法实例化 | 把模板定义移回头文件；或在 `.cpp` 里显式实例化所有需要的类型，并用 `extern template` 避免重复 |
| 在 `.cpp` 里写了显式实例化，链接仍缺符号 | 显式实例化写错模板实参、命名空间或函数签名，或实例化文件没参与链接 | 对照声明逐个检查 `template 返回类型 名字<实参>(参数);`；用 `nm -C` 确认目标文件里确有该符号 |
| 给函数模板写偏特化，编译器报“不能偏特化函数模板” | 函数模板只支持全特化，偏特化必须改写为成对重载 | 用 `template <class T> void f(T*)` 重载；或用 `if constexpr` 在函数体内分流 |
| `enable_if` 写在函数体或默认实参之外的“非立即上下文”，SFINAE 失效 | 错误发生在实例化函数体阶段，属于硬错误 | 把约束放到返回类型、模板参数默认实参或 `requires` 子句里；C++20 改用 concept |
| 依赖类型缺少 `typename` / 依赖模板调用缺少 `template`，报语法错误 | 编译器在定义点无法判断 `T::X` 是类型还是值 | 类型前加 `typename`、模板成员调用前加 `template`；依赖基类成员用 `this->` 或 `Base<T>::` |
| 模板参数写 `T&&` 后左值实参无法绑定或类型推导出 `int&` 导致重载异常 | 混淆转发引用与右值引用；`T&&` 在模板里是转发引用 | 需要转发时配 `std::forward<T>`；明确只收右值时用 `std::type_identity_t<T>&&` 或非推导语境 |
| `if constexpr` 的丢弃分支仍然报错 | 丢弃分支不实例化但必须语法合法；非模板函数中两个分支都会被检查 | 分支内只写依赖 `T` 的表达式；把条件做成模板参数；检查是否误用了运行期 `if` |
| 空参数包上写 `(args + ...)` 编译失败 | 无初值的折叠对空包非良构 | 加初值写成 `(0 + ... + args)`；空包用 `&&`、`||`、`,` 有定义值 |
| 两个 concept 重载调用时报歧义 | 两个约束互不包含，或约束写法虽等价但原子约束来源不同 | 用“一个 concept 包含另一个”的层级组织约束；或显式写 `requires` 子句合并；检查原子约束是否来自同一 concept |
| 编译期递归太深或步数超限 | 模板递归/constexpr 递归在常量求值器中耗尽资源 | 改成迭代、加记忆化、降低模板深度；检查编译器默认 `-fconstexpr-steps` / `-fconstexpr-ops-limit` |
| `TypeName<const int*>` 与 `TypeName<int* const>` 结果和预期不符 | 混淆底层 const 与顶层 const；偏特化 `T*` 只看顶层 | 先用 `std::remove_cv_t`/`std::remove_pointer_t` 规整再匹配；写 `static_assert` 钉住预期 |
| 类模板里的 `static_assert` 没有在预期时触发 | 类模板成员/类体中的检查可能随实例化延后；未用到的成员不会被实例化 | 把检查放到类体（依赖模板参数）或用显式实例化强制触发；用 `-fsyntax-only` 配 `static_assert` 自测 |
| 用了 `std::forward` 之后又读取同一参数，结果变成空串/空容器 | 被转发/移动的对象资源已被搬走，之后读取的是有效但未指定的状态 | 约定“移动后不再读”；需要两边都用时传 `const&` 或先复制；`std::forward` 只在最后一层转发时用一次 |

### 排错命令与定位步骤

1. **先做 10 行最小复现**：把出错调用从项目里摘出来，只保留类型定义和一次调用，用 `-fsyntax-only` 迭代到能稳定复现。90% 的“模板报错看不懂”其实是上下文太长导致第一条错误被刷走了。

```bash
# 最小复现：只做语法检查，不生成目标文件
g++ -std=c++20 -Wall -Wextra -fsyntax-only min.cpp 2>&1 | head -40
clang++ -std=c++20 -Wall -Wextra -fsyntax-only min.cpp 2>&1 | head -40
```

2. **只看第一条 `error:` 和实例化链**：GCC/Clang 后面的行大多是“从这里实例化”的调用栈。先定位“真正报错的那一行”和“哪次调用触发了它”，再决定改调用方还是改约束。`-fmax-errors=3` 限流，`-ftemplate-backtrace-limit=0` 展开完整链。

```bash
g++ -std=c++20 -fmax-errors=3 -ftemplate-backtrace-limit=0 main.cpp 2>&1 \
  | c++filt | grep -E "error:|required from|In instantiation" | head -25
```

3. **确认模板到底有没有被实例化**：链接报 `undefined reference` 时，用 `nm -C` 看目标文件里有没有对应的实例化符号；没有就是可见性问题，有则是函数签名/命名空间不一致。

```bash
nm -C build/obj/calc.o | grep 'max<int>'        # 有符号：已实例化；无输出：没生成
nm -C -u build/obj/calc.o | head               # -u：只看未定义符号，确认它引用了什么
```

4. **编译慢/二进制大：用时间报告找热点实例化**：`-ftime-report` 给出各阶段耗时，Clang `-ftime-trace` 生成可按毫秒查看的 JSON；`-H` 可检查头文件包含树。先找到最贵的几个实例化，再考虑显式实例化或拆接口。

```bash
g++ -std=c++20 -ftime-report -c main.cpp -o /tmp/main.o 2>&1 | tail -25
clang++ -std=c++20 -ftime-trace -c main.cpp -o /tmp/main.o   # 生成 main.json，可在 chrome://tracing 打开
```

5. **撞上常量求值上限**：报错含 “constexpr evaluation hit maximum step limit” 或操作数/深度超限时，先确认是不是指数级递归或模板递归过深；优先改成迭代/记忆化，临时才调高上限，不要把上限当成修复。

```bash
clang++ -std=c++20 -fconstexpr-steps=20000000 fib.cpp -o fib        # 仅用于验证，不建议长期依赖
g++ -std=c++20 -fconstexpr-ops-limit=20000000 -fconstexpr-depth=1024 fib.cpp -o fib
```

### 工程实践建议

- **新代码优先用 concepts**：给约束起业务名（`Serializable`、`Hashable`、`Numeric`），而不是把 `requires` 堆在函数签名里；报错会直接指出哪个 concept 不满足。
- **模板接口保持窄**：模板参数越少、约束越具体，报错越短、编译越快；能用普通函数重载解决的就别上模板，能用运行时接口的别做成编译期组合爆炸。
- **模板放头文件，但控制实例化**：重模板在 `.cpp` 里显式实例化，其他 TU 用 `extern template`；对编译时间做基线监控（`-ftime-trace`、CI 构建耗时）。
- **把编译期断言当单元测试**：用 `static_assert` 锁定 trait 行为与 concept 的真假；比如 `static_assert(!Dumpable<Point>);` 能防止后续误加重载让约束悄悄变宽。
- **跨编译器验证**：Concepts、`requires`、`if consteval`、`std::format` 等在不同标准库实现上有差异；至少用 GCC 与 Clang 各编一遍，MSVC 注意 `/permissive-` 与 `/Zc:__cplusplus`。
- **不要用模板“炫技”**：编译期排序、手写类型列表在业务里几乎不划算；可读性、编译时间和新人上手成本都是真实成本。

## 实战小任务

**目标（约 20–30 分钟）**：写一个 80 行以内的 mini JSON 序列化器，要求用 C++20 concepts 约束公开接口，支持整数、浮点、布尔、字符串、嵌套 `std::vector`，并让不支持的 `Point` 在编译期被 concept 拒绝。完成后你将同时练到：`requires` 表达式、缩写函数模板、递归重载、`static_assert` 约束测试与最小报错定位。

**步骤**：

1. 新建 `serialize.cpp`，先写 `dump` 的基础类型重载（整数、浮点、`bool`、`std::string`/`std::string_view`）。
2. 写 `std::vector<T>` 的递归重载，用 `dump(os, e)` 处理每个元素，注意首元素逗号。
3. 定义 `concept Dumpable = requires(std::ostream& os, const T& v) { dump(os, v); };`，再用 `template <Dumpable T> void print_json(const T&)` 包一层。
4. 在 `main` 里覆盖基础类型、嵌套 vector 与一个 `Point` 的编译期拒绝；用 `-Wall -Wextra -Wpedantic` + ASan/UBSan 编译运行。

```cpp
#include <concepts>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

// 1) 基础类型：用 C++20 缩写函数模板按 concept 约束
void dump(std::ostream& os, std::integral auto v) { os << v; }
void dump(std::ostream& os, std::floating_point auto v) { os << v; }
void dump(std::ostream& os, bool v) { os << (v ? "true" : "false"); }
void dump(std::ostream& os, std::string_view s) { os << '"' << s << '"'; }
void dump(std::ostream& os, const std::string& s) { os << '"' << s << '"'; }

// 2) 容器：递归处理元素；vector 本身不满足 integral，不会与上面冲突
template <class T>
void dump(std::ostream& os, const std::vector<T>& v) {
    os << '[';
    bool first = true;
    for (const auto& e : v) {
        if (!first) os << ", ";
        first = false;
        dump(os, e);
    }
    os << ']';
}

// 3) 公开约束：能被 dump 的类型才允许 print_json
template <class T>
concept Dumpable = requires(std::ostream& os, const T& v) { dump(os, v); };

template <Dumpable T>
void print_json(const T& v) {
    dump(std::cout, v);
    std::cout << '\n';
}

struct Point { int x, y; };

int main() {
    print_json(42);
    print_json(3.5);
    print_json(true);
    print_json(std::string("hello"));
    print_json(std::vector<int>{1, 2, 3});
    print_json(std::vector<std::string>{"a", "b"});
    print_json(std::vector<std::vector<int>>{{1, 2}, {3}});

    static_assert(Dumpable<int>);
    static_assert(Dumpable<std::vector<std::string>>);
    static_assert(!Dumpable<Point>);   // Point 没有可用的 dump 重载

    // 取消下一行注释，观察 concept 报错如何点名 Dumpable<Point>：
    // print_json(Point{1, 2});
}
```

编译并运行：

```bash
g++ -std=c++20 -Wall -Wextra -Wpedantic -O1 -g \
    -fsanitize=address,undefined serialize.cpp -o serialize
./serialize
```

预期输出：

```text
42
3.5
true
"hello"
[1, 2, 3]
["a", "b"]
[[1, 2], [3]]
```

**验收标准**：

- [ ] 在 GCC 10+ 或 Clang 12+ 上以 `-std=c++20 -Wall -Wextra -Wpedantic` 零警告编译，ASan/UBSan 运行无报告。
- [ ] 输出与上面 7 行完全一致，嵌套 vector 的逗号、引号正确。
- [ ] 三个 `static_assert` 全部通过；取消 `print_json(Point{1, 2})` 的注释后，报错文本中出现 `Dumpable<Point>` 且指出约束不满足，而不是函数体深处的 `operator<<` 错误。
- [ ] 能用一句话解释为什么 `dump` 的递归调用能找到 `std::vector` 重载（定义点可见 + 重载决议）。

**可选扩展**：

- 增加 `std::optional<T>` 与 `std::map<std::string, T>` 支持（map 输出对象 `{"k": v}`），体会“递归 concept”与“重载 + 约束”的取舍。
- 新增一个 `struct User { std::string name; int age; }` 并为其写 `dump` 重载，让 `print_json(User{...})` 自动可用，验证 concept 的“结构化约束”。
- 用 `if constexpr` 在 `dump` 内部区分容器与字符串，把 4 个基础重载合并成 2 个，对比可读性与报错质量。
- 注意 `std::vector<bool>` 的元素是代理引用，不会直接匹配 `std::integral auto`；尝试为它补一个显式重载，或说明为什么应改用 `std::vector<uint8_t>` 或 `std::bitset`。

## 本章小结

- 模板是编译期“按类型复印代码”：函数模板在调用点实例化，类模板生成类型；定义通常必须对使用点可见，实例化体以弱符号/COMDAT 在链接期去重，但编译期 K × U 份工作量省不掉。两阶段查找把定义点的普通查找与实例化点的 ADL 分开；依赖类型要 `typename`，依赖模板成员调用要 `template`，依赖基类成员用 `this->` 或 `Base<T>::`。
- 类模板可以全特化与偏特化，函数模板只能全特化，按类型模式分支用重载或 `if constexpr`；`if constexpr` 在模板中跳过未选中分支的实例化，但分支语法仍须合法。
- SFINAE 只在立即上下文中生效：签名（返回类型、模板参数、默认实参）里的替换失败会静默剔除候选，函数体里的失败是硬错误；`enable_if`、`void_t`、`declval` 是 C++17 及以前的检测工具，新代码用 concepts。
- 参数包 + `sizeof...` + 折叠表达式能一行完成求和、打印、调用；`&&` 空包为真、`||` 为假、逗号为 `void()`，加减乘没有初值则空包非良构；折叠深度是常数级，比递归模板更友好。
- `constexpr` 可编译期也可运行期，`consteval` 强制编译期，`constinit` 只保证常量初始化的静态初始化；编译期递归注意步数上限，迭代/记忆化优先。
- 遇到模板问题，先最小复现、读第一条 `error:` 与 `required from` 链，再查实例化符号与编译时间报告；能读、能改、报错能查，比会写元编程更重要。

## 动手练习与思考题

**练习 1（偏特化与 trait）**：不借助 `<type_traits>` 的 `is_pointer`，自己写 `IsPointer`，要求对 `int*`、`int`、`const int*`、`int* const`、`void(*)()` 都给出正确结果；解释为什么 `const int*` 与 `int* const` 的结果都是 `true`，以及为什么 `int* const` 不能只靠 `T*` 匹配。如果把偏特化写成 `template <class T> struct IsPointer<const T>` 会怎样？

<details>
<summary>参考答案与解题思路</summary>

主模板继承 `std::false_type`，给 `T*` 写偏特化，并为 `T* const`、`T* volatile`、`T* const volatile` 补上顶层 cv 版本：

```cpp
#include <type_traits>

template <class T> struct IsPointer : std::false_type {};
template <class T> struct IsPointer<T*> : std::true_type {};
template <class T> struct IsPointer<T* const> : std::true_type {};
template <class T> struct IsPointer<T* volatile> : std::true_type {};
template <class T> struct IsPointer<T* const volatile> : std::true_type {};

static_assert(IsPointer<int*>::value);
static_assert(!IsPointer<int>::value);
static_assert(IsPointer<const int*>::value);
static_assert(IsPointer<int* const>::value);
static_assert(IsPointer<void (*)()>::value);
```

`const int*` 是“指向 const int 的指针”，顶层没有 const，匹配 `T*`（`T = const int`）；`int* const` 是“顶层 const 的指针”，偏特化匹配不会忽略实参的顶层 const，所以 `T*` 匹配不上它，必须由 `T* const` 接住（`T = int`）。`void(*)()` 是函数指针，匹配 `T*`（`T = void()`）。如果只写 `IsPointer<const T>`，它匹配的是“顶层 const”类型：`const int` 会被误判为指针（true），而 `const int*` 反而为 false（顶层无 const），`int*` 与 `void(*)()` 也都是 false——完全不对。标准库正是因此有两条路线：`remove_pointer` 显式写出 `T* const` 等特化，`is_pointer` 则先用 `remove_cv` 去掉顶层 cv 再匹配 `T*`。思路要点：**偏特化匹配看类型结构，不看你“想表达”的语义；写 trait 时先用 static_assert 枚举边界，特别是顶层 cv 与函数指针。**

</details>

**练习 2（折叠表达式与空包）**：写一个变量模板 `all_true_v<Ts...>`，在空包时为 `true`，并要求所有类型都满足 `std::is_integral_v`；再写 `contains_v<T, List>` 判断类型 `T` 是否在 `type_list` 中。说明为什么不能直接用 `(std::is_integral_v<Ts> && ...)` 之外的其他折叠形式处理空包。

<details>
<summary>参考答案与解题思路</summary>

```cpp
#include <type_traits>

template <class... Ts>
struct type_list {};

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

`&&` 折叠对空包的约定值是 `true`，`||` 是 `false`，这正是“全称/存在”量词在空集上的自然定义。若换成 `(std::is_integral_v<Ts> + ...)`，空包无法确定初值而非良构；把 `||` 写成 `(... || std::is_integral_v<Ts>)` 空包值是 `false`，语义会反转（空集上“存在整数类型”为假，这是对的；但 `all_true_v<>` 想表达“全部满足”，必须用 `&&`）。`contains` 同样利用了 `||` 折叠；注意 `std::bool_constant` 与 `std::is_same_v` 都是编译期常量，不产生运行时代码。思路要点：**空包值由运算符的单位元决定，选错运算符比写错逻辑更难查。**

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
struct RevIter {
    RevIter& operator--() { return *this; }
    int operator*() const { return 0; }
};

int main() {
    DecOnly d;
    RevIter r;
    advance(d);   // dec
    advance(r);   // rev
}
```

`RevIterator<T>` 定义为 `Decrementable<T> && requires(T a) { *a; }`，它的原子约束是 `Decrementable<T>` 加上 `requires(T a) { *a; }`，而 `Decrementable<T>` 的原子约束是 `Decrementable<T>` 本身，前者是后者的超集，因此对 `RevIter` 两个重载都可行，但 `RevIterator` 更受约束，输出 `rev`；`DecOnly` 不满足 `*a`，只剩 `Decrementable` 可行，输出 `dec`。若把 `RevIterator` 写成与 `Decrementable` 无关的 `requires(T a) { --a; *a; }`，两个 concept 的原子约束没有包含关系，`RevIter` 同时满足两者且约束不可比较，调用就会歧义。约束包含看的是原子约束的“来源同一性”，不是逻辑等价。思路要点：**约束要像继承一样复用，别把相同条件复制一遍。**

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
    for (int i = 0; i < n; ++i) {
        long long t = a + b;
        a = b;
        b = t;
    }
    return a;
}

int main() {
    static_assert(Fib<10>::value == 55);
    static_assert(fib_iter(10) == 55);
    std::cout << Fib<10>::value << ' ' << fib_iter(10) << '\n';
}
```

两者输出 `55 55`。类模板版每层 `Fib<N>` 都要实例化 `Fib<N-1>` 与 `Fib<N-2>`，虽然有“记忆化”（同一特化只实例化一次），但展开的实例化深度约为 N，N=50 会生成 50 层模板实例化，编译时间与符号数量都随 N 线性增长；同时 `long long` 在 $F_{93}$ 附近溢出。`constexpr` 递归版没有记忆化，调用次数按斐波那契指数增长，`fib(50)` 的递归调用数约 $2F_{51}-1 \approx 4.0\times 10^{10}$，远超常量求值步数上限。改进：把 `constexpr` 写成迭代版（线性步数、O(1) 空间）、对递归加记忆化数组，或直接用模板偏特化 + 迭代；同时注意 N 过大时 `long long` 溢出，应改用 `unsigned long long` 或在编译期限定范围。思路要点：**模板递归靠实例化次数，constexpr 递归靠求值步数，两者的“贵”不是同一种贵。**

</details>
