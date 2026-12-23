---
category: 编程开发实战
date: 2026-11-06
draft: false
series: cpp
series_order: 4
series_title: 现代 C++ 教程
tags: [C++, 现代C++]
title: C++ 04 · 模板与 STL 泛型编程
---

## 本篇你要学会

- 写出函数模板与类模板，理解"实例化"是编译期的代码生成
- 说清模板为什么必须把定义放在头文件
- 用特化为特定类型或类型族定制行为
- 根据"最常做的操作"在 STL 容器中做选型，并背下迭代器失效规则
- 组合标准算法与 lambda 解决真实的数据处理问题

上一章我们算清了拷贝与移动的账；这一章把"类型"本身变成参数——模板与 STL 是现代 C++ 泛型编程（Generic Programming）的两条腿。

## 模板：编译期的印模具

概念先行：模板不是"一段代码"，而是生成代码的配方。写下 template <typename T> 时没有产生任何机器码；直到某个具体类型用上它，编译器才按配方实例化（Instantiation）出一份真实代码。不同类型各生成一份，这就是"模板代码膨胀"的来源，也是模板零运行时开销的原因：所有决策都发生在编译期。

### 函数模板与类模板

```cpp
#include <iostream>
#include <string>
#include <utility>
#include <vector>

// 函数模板：任何支持 < 比较的类型都能用
template <typename T>
const T& my_max(const T& a, const T& b) {
    return a < b ? b : a;
}

// 类模板：一个类型安全的栈
template <typename T>
class Stack {
public:
    void push(T value) { data_.push_back(std::move(value)); }
    T pop() {
        T top = std::move(data_.back());   // 先搬走栈顶再弹出，省一次拷贝
        data_.pop_back();
        return top;
    }
    bool empty() const { return data_.empty(); }
private:
    std::vector<T> data_;
};

int main() {
    int x = 3, y = 7;
    std::cout << my_max(x, y) << '\n';      // 实例化出 my_max<int>

    std::string p = "cpp", q = "java";
    std::cout << my_max(p, q) << '\n';      // 按字典序，输出 java

    Stack<int> s;                           // 实例化出 Stack<int>
    s.push(1);
    s.push(2);
    std::cout << "栈顶: " << s.pop() << '\n';   // 输出 2
    return 0;
}
```

编译器从实参推导 T 的过程叫模板实参推导：my_max(x, y) 看到两个 int，就实例化出 my_max<int>。想强制统一类型时，可以显式写 my_max<int>(x, y)。

### 为什么模板要放头文件

原因一句话：编译器实例化时必须看到完整的模板定义，而 C++ 按"翻译单元（Translation Unit）"逐个编译源文件。把模板定义放进某个 .cpp，其他源文件只 include 到声明——它们能实例化、却看不到配方，链接时就是 undefined reference。反过来，每个单元都看到定义、各自实例化出同名函数怎么办？链接器会识别这些弱符号（Weak Symbol），只保留一份——这是为模板量身定制的去重机制。

工程惯例由此而来：模板的声明与定义都放头文件。代价是改模板会引发大面积重编译，缓解手段是显式实例化（Explicit Instantiation）：在唯一的 .cpp 里写 template class Stack<int>; 生成指定版本，其余单元 include 声明即可。

### 特化：为特殊类型定制

配方对绝大多数类型都合适、只对个别类型需要改写时，用特化（Specialization）：

```cpp
#include <iostream>
#include <string>

// 主模板：不知道具体类型时的默认答案
template <typename T>
struct TypeName {
    static std::string value() { return "其他类型"; }
};

// 全特化：为 bool 单独定制
template <>
struct TypeName<bool> {
    static std::string value() { return "布尔"; }
};

// 偏特化：把所有指针类型一并收编
template <typename T>
struct TypeName<T*> {
    static std::string value() { return "指针"; }
};

int main() {
    std::cout << TypeName<int>::value() << '\n';      // 其他类型
    std::cout << TypeName<bool>::value() << '\n';     // 布尔
    std::cout << TypeName<double*>::value() << '\n';  // 指针
    return 0;
}
```

全特化（Full Specialization）针对一个确定类型完全改写；偏特化（Partial Specialization）针对一族类型（比如所有指针 T*）改写。C++20 的概念能覆盖其中一部分需求，最后会看。

## STL 容器选型：按操作频率挑工具

标准模板库（Standard Template Library，STL）= 容器 + 算法 + 迭代器（Iterator）三位一体：算法不直接操作容器，而是操作"指向元素的迭代器区间"，所以同一套 sort 能服务 vector、数组乃至自定义容器。容器选型只需问一句：这份数据"最常做的操作"是什么？

| 容器 | 底层结构 | 按下标访问 | 中间插删 | 按值查找 | 典型场景 |
| --- | --- | --- | --- | --- | --- |
| vector | 动态数组 | O(1) | O(n) | O(n) | 默认选择，遍历最快 |
| list | 双向链表 | O(n) | 已知位置 O(1) | O(n) | 频繁中删且持有迭代器 |
| map | 红黑树（Red-Black Tree） | — | O(log n) | O(log n) | key 有序、范围查询 |
| unordered_map | 哈希表（Hash Table） | — | 平均 O(1)、最坏 O(n) | 平均 O(1) | 纯查表 |
| set / unordered_set | 同上，只存 key | — | 同上 | 同上 | 去重与成员判定 |

三条经验：

- 没有特殊理由就选 vector：连续内存带来缓存友好（Cache-Friendly），遍历常常比链表快数倍；list 的 O(1) 插删要先花 O(n) 找位置，得不偿失。
- vector 扩容是"申请新内存 + 整体搬家"，倍增策略让 push_back 达到均摊 O(1)（Amortized O(1)）。能预估规模就先 reserve(n)，一次到位还保住迭代器。
- 迭代器失效（Iterator Invalidation）规则必须背：vector 扩容后旧迭代器全部失效；list、map 插入不影响已有迭代器，删除只失效指向被删元素的那一个。

## 算法库与 lambda 实战

算法库（<algorithm> 与 <numeric>）配合 lambda 表达式（Lambda Expression）——写在调用点的匿名函数对象，语法是 [捕获](参数){ 函数体 }——是现代 C++ 处理数据的主流写法：

```cpp
#include <algorithm>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

struct Student {
    std::string name;
    int score;
};

int main() {
    std::vector<Student> students{
        {"小明", 82}, {"小红", 95}, {"小刚", 58}, {"小美", 76}};

    // 排序：比较器必须构成严格弱序，注意用 > 而不是 >=
    std::sort(students.begin(), students.end(),
              [](const Student& a, const Student& b) { return a.score > b.score; });
    std::cout << "第一名: " << students.front().name << '\n';

    // 累加：初值 0 决定累加器是 int 类型
    int total = std::accumulate(students.begin(), students.end(), 0,
        [](int sum, const Student& s) { return sum + s.score; });
    std::cout << "总分: " << total << '\n';

    // 过滤：remove_if 只搬移不删除，必须再 erase 真正收缩
    auto it = std::remove_if(students.begin(), students.end(),
                             [](const Student& s) { return s.score < 60; });
    students.erase(it, students.end());
    std::cout << "及格人数: " << students.size() << '\n';
    return 0;
}
```

三点说明：

- sort 的比较器必须构成严格弱序（Strict Weak Ordering）：用 > 而不是 >=，违反这条会越界崩溃；
- accumulate 的初值同时决定累加器类型：想算浮点平均就传 0.0 而不是 0；
- remove_if 只把"要保留的元素"前移并返回新逻辑终点，本身不删除；必须再调用 erase 收缩，这就是经典的 remove-erase 惯用法。C++20 起可直接用 std::erase_if(vector, 谓词)。

lambda 的捕获是事故高发区：[=] 按值捕获、[&] 按引用捕获、[名字] 指名捕获。按引用捕获局部变量后把 lambda 传到更长的生命周期（异步回调、存进容器），变量一销毁就是悬垂引用。原则：传出去的 lambda 按值捕获；确需引用时先确认对方活得比 lambda 久。

## C++20 概念（Concepts）一瞥

模板报错以"天书"著称：传错类型，错误指向模板内部几十行。概念（Concepts，需 -std=c++20）让你把"对类型的要求"写成有名字的约束：

```cpp
#include <concepts>
#include <iostream>

// 用 requires 表达式给类型立规矩：T 支持 < 且结果能转成 bool（C++20）
template <typename T>
concept Comparable = requires(const T& a, const T& b) {
    { a < b } -> std::convertible_to<bool>;
};

template <Comparable T>   // 约束写进模板参数列表，替代 typename
T pick_min(const T& a, const T& b) {
    return a < b ? a : b;
}

int main() {
    std::cout << pick_min(3, 9) << '\n';   // int 满足 Comparable
    return 0;
}
```

不满足约束时，编译器一句话说清"类型不满足 Comparable"，而不是贴出实例化过程的内部错误。C++20 之后的新代码，建议优先用概念表达约束。

## 常见的坑

- 模板定义放 .cpp、头文件只留声明：所有使用方都报 undefined reference。模板放头文件是硬规矩。
- remove_if 之后 size() 没变，"删除"了个寂寞：算法不动容器大小，必须再 erase，或用 C++20 的 std::erase_if。
- map 的 operator[] 在 key 不存在时会默认构造并插入一个空值：只想查询时用 find() 或 at()；统计计数才是 operator[] 的主场。
- unordered_map 边遍历边 erase：当前迭代器立即失效，下一次 ++ 就崩。顺序删除写 it = m.erase(it)；C++20 的 erase_if 更省心。
- lambda 用 [&] 捕获局部变量后传出作用域：调用时是悬垂引用，崩溃现场飘忽。只捕获值，或延长被引用者的寿命。
- 给 unordered_map 用自定义 key 类型后编译失败：标准只对内建类型、string 等提供了哈希，自定义类型需特化 std::hash 或改用 map。

## 小结

- 模板是编译期配方：用到具体类型才实例化；定义必须放头文件，链接器负责去重，大工程可用显式实例化控制膨胀。
- 特化（全特化、偏特化）为个别类型或类型族定制实现。
- 容器默认 vector，哈希查表 unordered_map，有序需求 map；牢记各家的迭代器失效规则。
- 算法 + lambda 是数据处理标准姿势：sort、accumulate、remove_if 各有要点，remove 必须配 erase。
- C++20 概念把类型约束写成可读的名字，报错从天书变人话。

## 动手练习

1. 给 Stack 模板补上 top() 与 size()，分别实例化 Stack<int> 与 Stack<std::string> 验证。提示：pop 的实现是上一章"按值接收再 move"思路的又一次应用。
2. 统计一段硬编码英文的词频，输出出现最多的前三个单词。提示：unordered_map 计数，再把 pair 倒进 vector 里排序。
3. 在练习 2 的基础上，用 remove_if + erase 过滤只出现一次的单词后再排序。提示：谓词 lambda 按引用捕获计数表——它活得比 lambda 久，安全。

预告：多核时代没有单线程的退路。下一章进入并发编程：std::thread、互斥量、条件变量与原子操作。
