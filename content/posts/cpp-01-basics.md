---
category: 编程开发实战
date: 2026-11-03
draft: false
series: cpp
series_order: 1
series_title: 现代 C++ 教程
tags: [C++, 现代C++]
title: C++ 01 · 现代 C++ 起步
---

## 本篇你要学会

- 说清 C++ 的定位，理解为什么 2011 年之后的 C++ 被单独称为"现代 C++"
- 在自己的电脑上用 g++ 或 clang++ 编译并运行第一个程序
- 建立一个最小 CMake 工程，并能复述编译的四个阶段
- 熟练使用 auto、范围 for、nullptr、统一初始化这些高频新语法
- 掌握引用与 const 正确性，写出"不偷偷拷贝"的函数接口

## C++ 的定位与版本演进

### 一门"既要性能，又要抽象"的语言

C++ 诞生于 1980 年代初，设计者 Bjarne Stroustrup 的目标是在不牺牲 C 语言性能的前提下，补上面向对象与泛型编程的抽象能力。它至今仍是游戏引擎、数据库、浏览器内核与高频交易系统的第一梯队选择。与其他主流语言最大的不同是：C++ 没有垃圾回收（Garbage Collection），也不依赖虚拟机，内存与资源的控制权直接交到程序员手里。控制权是双刃剑：用得好可以榨出极致性能，用不好就是内存泄漏与悬垂指针。这个系列的整个线索，就是如何用"现代 C++"的方式拿到控制权，又不被它反噬。

### 版本演进：一张表看懂

C++11 是公认的分水岭，此前的 C++98/03 常被称作"传统 C++"。从 C++11 开始，标准每三年发布一次，语言与标准库同步演进：

| 标准 | 定位 | 代表特性 |
| --- | --- | --- |
| C++11 | 现代 C++ 起点 | auto、范围 for、智能指针、lambda、移动语义、std::thread |
| C++14 | 小步完善 | 泛型 lambda、std::make_unique、变量模板 |
| C++17 | 实用主义 | 结构化绑定、if constexpr、std::optional、std::string_view |
| C++20 | 四大件 | 概念、协程、模块、范围库 |

本系列以 C++17 为默认基线（编译参数 -std=c++17），涉及 C++20 的特性会显式标注。表中每个名词都会在后续章节展开，眼下混个脸熟即可。

## 工具链：从命令行到 CMake

### 编译器与四阶段

主流编译器是 GNU 的 g++ 与 LLVM 的 clang++（macOS 自带的 clang++ 就是它），Windows 推荐在 WSL 或 MSYS2 里安装。先准备一个 hello.cpp：main 里打印一句问候，然后：

```bash
g++ --version
g++ -std=c++17 -Wall -Wextra hello.cpp -o hello   # 编译单个文件并打开常用警告
./hello
```

-Wall -Wextra 建议常开：把可疑写法在编译期就暴露出来。这条命令背后其实是四个阶段，理解它们能解释大半的经典报错：

- 预处理（Preprocessing）：展开 #include 与 #define，得到一份"纯 C++ 文本"；
- 编译（Compilation）：把 C++ 翻译成汇编代码，检查语法与类型；
- 汇编（Assembly）：把汇编翻译成机器码，得到目标文件（.o / .obj）；
- 链接（Linking）：把多个目标文件与库拼装成可执行文件，解析符号引用。

可以分步观察中间产物，每一步的输出都是可打开的普通文件：

```bash
g++ -E hello.cpp -o hello.i   # 仅预处理：打开 hello.i 能看到头文件被展开成什么
g++ -S hello.i -o hello.s     # 仅编译：得到汇编
g++ -c hello.s -o hello.o     # 仅汇编：得到目标文件
g++ hello.o -o hello          # 链接：得到可执行文件
```

记住这张地图，两个高频报错就能对号入座："找不到头文件"发生在第 1 步；"undefined reference"（未定义引用）发生在第 4 步——语法早已通过，是链接器找不到某个函数的定义。

### 最小 CMake 工程

文件一多，手敲命令行就不可维护了。CMake 是事实上的标准构建系统（Build System）生成器：你声明工程结构，它负责生成各平台的具体构建文件。整个工程只需要一个 CMakeLists.txt：

```text
cmake_minimum_required(VERSION 3.16)
project(hello CXX)

set(CMAKE_CXX_STANDARD 17)           # 默认使用 C++17
set(CMAKE_CXX_STANDARD_REQUIRED ON)  # 编译器不支持就报错，而不是静默降级
add_compile_options(-Wall -Wextra)   # GCC/Clang：常用警告常开

add_executable(hello hello.cpp)
```

之后两步走：cmake -B build 负责配置，在 build 目录生成构建系统；cmake --build build 负责真正的编译与链接；产物就是 build/hello。build 目录里全是生成物，可以随时删掉重来，也应当加进 .gitignore。

## 现代基础语法速览

### auto、范围 for 与 nullptr

一个程序把四个新语法里的三个先跑起来：

```cpp
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

void print(int)          { std::cout << "选中 int 重载\n"; }
void print(const char*)  { std::cout << "选中指针重载\n"; }

int main() {
    std::vector<std::string> langs{"C", "C++", "Rust"};   // 统一初始化
    langs.push_back("Python");

    // 范围 for + const 引用：不拷贝元素、不修改元素，遍历的标准姿势
    for (const auto& lang : langs) {
        std::cout << lang << ' ';
    }
    std::cout << '\n';

    auto count = langs.size();  // auto：冗长类型交给编译器推导，这里得到 std::size_t
    int* p = nullptr;           // 空指针字面量，类型是 std::nullptr_t
    if (!p) std::cout << "共 " << count << " 门语言，p 为空\n";

    print(NULL);      // NULL 的定义随平台而变，选中的重载不保证一致
    print(nullptr);   // nullptr 类型唯一，永远选中指针版本
    return 0;
}
```

auto 的价值在"类型冗长、且一眼能看出是什么"的场合：迭代器、size() 的返回值、接收 lambda 的变量。范围 for（range-for）几乎取代了所有靠下标的循环。nullptr 解决的是 NULL 的历史包袱：NULL 本质是个宏，可能被定义成 0，于是 print(NULL) 究竟走 int 版本还是指针版本要看平台心情；nullptr 的类型是独一无二的 std::nullptr_t，重载决议永远无歧义。

### 统一初始化：花括号的能力与边界

C++11 起花括号 {} 可以初始化一切：数组、容器、聚合类，并且禁止收窄（Narrowing）转换——int x{3.5} 直接编译报错，比 int x = 3.5 的静默截断安全。但它也带来一个著名的坑：std::vector<int> v(3) 得到"三个 0"，而 std::vector<int> v{3} 得到"一个 3"——花括号会优先匹配接受初始化列表（initializer_list）的构造函数。含义想清楚，再决定用圆括号还是花括号。

### const 正确性与引用

引用（Reference）是对象的别名：定义时必须初始化，此后不能改绑。函数参数写成 const 引用是接口设计的基本功——既避免拷贝，又承诺不修改：

```cpp
#include <iostream>
#include <vector>

// const 引用参数：不拷贝整个容器，也不允许函数内部修改它
double average(const std::vector<double>& v) {
    double sum = 0.0;
    for (double x : v) sum += x;
    return v.empty() ? 0.0 : sum / v.size();
}

int main() {
    std::vector<double> scores{3.5, 2.5, 4.0};
    std::cout << average(scores) << '\n';           // 绑定已有对象
    std::cout << average({1.0, 2.0, 3.0}) << '\n';  // 花括号临时值也能直接传入

    double& second = scores[1];   // 非 const 引用：通过别名修改原对象
    second += 1.0;
    std::cout << scores[1] << '\n';   // 输出 3.5

    const double& first = scores[0];
    // first += 1.0;  // 编译错误：const 引用是只读别名
    return 0;
}
```

const 正确性（const correctness）的意思是：凡是能声明为 const 的地方都声明为 const，让编译器替你强制执行"不允许改"的约定。一个实用规则：遍历只读数据用 const auto&；确需修改才去掉 const；只有元素很便宜（int、double）时才按值 auto 拷贝。

## 常见的坑

- for (auto x : container) 每轮循环都完整拷贝一个元素。症状：改 x 不影响容器、程序莫名变慢；原因：auto 是值语义，拿到的是副本。只读遍历请写 const auto&。
- std::vector<int> v(3) 与 std::vector<int> v{3} 结果不同：前者是三个 0，后者是一个 3。症状：容器尺寸与预期差一截；原因：花括号优先命中了 initializer_list 构造函数。
- print(NULL) 在不同平台选中不同重载：NULL 是宏，定义随平台而变。症状：换编译器行为就变；原因：宏没有统一类型。一律改用 nullptr。
- "undefined reference" 让新手回头检查语法，其实是链接期问题：函数只有声明没有定义，或忘了把某个 .cpp 加进构建命令。对照四阶段地图即可定位。
- 引用没有"空引用"，但可能悬垂：被引用对象先于引用死亡（例如返回局部变量的引用）。症状：崩溃点漂移不定。引用只在能保证对象寿命更长的前提下使用。

## 小结

- C++11 之后每三年一版标准，本系列基线 C++17；"现代 C++"指善用这些新设施、少碰裸指针的写法。
- 编译四阶段：预处理、编译、汇编、链接；头文件错误在第一阶段，未定义引用在链接阶段。
- CMake 两步走：cmake -B build 配置，cmake --build build 构建；build 目录全是生成物，随时可删。
- auto、范围 for、nullptr、统一初始化是出现频率最高的四个新语法；遍历容器默认写 const auto&。
- const 正确性让编译器替你守住"只读"承诺；不修改的大对象一律用 const 引用传参。

下一章我们直面 C++ 最著名的痛点——资源管理：RAII 与智能指针如何让"忘记 delete"成为历史。

## 动手练习

1. 写一个程序：把若干个成绩硬编码进 vector，用本篇的 average 求均值，并打印所有及格的成绩。提示：把"筛选"与"求均值"写成两个函数，参数都用 const 引用。
2. 把 hello 工程拆成两个文件：main.cpp 调用 utils.cpp 里声明的函数，CMake 的 add_executable 同时列出两个源文件；再故意删掉函数定义，观察报错发生在四阶段的哪一步。提示：报错里的符号名会告诉你缺了谁。
3. 把 for (const auto& x : v) 分别改成 for (auto x : v) 和 for (auto& x : v)，在循环里修改 x 并在循环后打印容器，解释三种写法的差别。提示：值拷贝改的是副本。
