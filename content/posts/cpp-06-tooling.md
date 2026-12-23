---
category: 编程开发实战
date: 2026-11-08
draft: false
series: cpp
series_order: 6
series_title: 现代 C++ 教程
tags: [C++, 现代C++]
title: C++ 06 · 工程实践与工具链
---

## 本篇你要学会

- 用 CMake 拆分 include、src、tests 目录，并通过 target 组织依赖
- 用 find_package 与 FetchContent 接入第三方库
- 用 GoogleTest 写单元测试，用 ctest 一键运行
- 用 ASan、UBSan、TSan 三类 sanitizer 捕捉内存、未定义行为与并发错误
- 用 perf 火焰图定位性能热点，用 clang-format、clang-tidy 守住风格与质量

## 从单文件到工程

上一章的生产者消费者已经有一百多行，直接 `g++ main.cpp` 还能应付；等到项目里有十几个源文件、三四个第三方库、一套测试时，手写编译命令就不可维护了。CMake 的定位是"生成构建文件"：你写一份平台无关的 CMakeLists.txt，描述有哪些目标、依赖谁、用什么标准，它再为你的平台生成 Makefile、Ninja 或 Visual Studio 工程。

先看最小工程。目录里放 include/greeter.h、src/greeter.cpp、src/main.cpp 和根目录的 CMakeLists.txt：

```text
cmake_minimum_required(VERSION 3.20)
project(cpp_demo LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

enable_testing()
add_subdirectory(src)
add_subdirectory(tests)
```

`CMAKE_CXX_EXTENSIONS OFF` 关掉 g++ 默认的 GNU 扩展，让代码更可移植。构建分两步：`cmake -S . -B build` 配置（configure），`cmake --build build` 编译。第一次配置后，改源码只需第二条；新增文件或改了 CMakeLists 再跑一次配置即可。想换 Ninja 加快增量构建，加 `-G Ninja`。不指定 `CMAKE_BUILD_TYPE` 时优化选项为空，调试用 `-DCMAKE_BUILD_TYPE=Debug`，发布用 `Release`。

多目录的关键是目标（target）而不是文件列表。src/CMakeLists.txt 里把实现编成静态库：`add_library(greeter STATIC greeter.cpp)`，再用 `target_include_directories(greeter PUBLIC ${PROJECT_SOURCE_DIR}/include)` 挂上头文件目录。PUBLIC 表示"我自己用，链接我的目标也自动用"；PRIVATE 只对自己生效；INTERFACE 只对使用者生效。可执行文件通过 `target_link_libraries(app PRIVATE greeter)` 拿到库和头文件路径，不必重复写 -I 和 -L。

## 测试与第三方依赖

tests 目录单独一个 CMakeLists。测试框架用 GoogleTest，最省事的引入方式是 FetchContent：配置时自动下载、编译，和工程一起构建，不需要在系统里预装。

```text
include(FetchContent)
FetchContent_Declare(googletest
  GIT_REPOSITORY https://github.com/google/googletest.git
  GIT_TAG v1.14.0)
FetchContent_MakeAvailable(googletest)

add_executable(greeter_test greeter_test.cpp)
target_link_libraries(greeter_test PRIVATE greeter GTest::gtest_main)
add_test(NAME greeter_test COMMAND greeter_test)
```

`GIT_TAG` 固定到发布标签，别写 master。根目录的 `enable_testing()` 加上 `add_test`，之后 `ctest --test-dir build --output-on-failure` 就能跑全部测试。若依赖已在系统中，用 `find_package(fmt CONFIG REQUIRED)` 再链接 `fmt::fmt` 更轻量；大块的原生依赖交给 vcpkg 或 Conan 管理。选择顺序可以记成：系统包、find_package、FetchContent、包管理器，越靠前越轻，越靠后越能管住版本。

先写一个测试。假设 greeter.cpp 里空名字返回 "Hello, stranger!"，否则返回 "Hello, " 加名字：

```cpp
#include <gtest/gtest.h>
#include <string>
#include "greeter.h"

TEST(GreeterTest, GreetsNamedUser) {
    EXPECT_EQ(greet("Ada"), "Hello, Ada!");
}

TEST(GreeterTest, HandlesEmptyName) {
    EXPECT_EQ(greet(""), "Hello, stranger!");
}

TEST(GreeterTest, DoesNotMutateInput) {
    std::string name = "Grace";
    greet(name);
    EXPECT_EQ(name, "Grace");
}
```

gtest_main 已经提供 main，测试文件不用自己写。`EXPECT_EQ` 失败时继续执行当前测试，`ASSERT_EQ` 失败会立即返回，访问指针或容器元素前先断言非空就用 ASSERT。运行时可加 `--gtest_filter=GreeterTest.*` 只跑一组。测试不是形式：它把"这段代码应该怎样"固定下来，以后重构时，改坏了会立刻变红。

## 用 Sanitizer 抓隐藏错误

编译能过、测试也绿，不代表没有越界、泄漏和数据竞争。Sanitizer 是编译器自带的运行时检查器，代价是变慢和占内存，但能给出精确到行号的报告。

```bash
# ASan + UBSan：越界、释放后使用、泄漏与未定义行为
g++ -std=c++20 -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer main.cpp -o app_asan
./app_asan

# TSan：数据竞争，必须单独构建
g++ -std=c++20 -g -O1 -fsanitize=thread -fno-omit-frame-pointer main.cpp -o app_tsan
./app_tsan
```

AddressSanitizer（ASan）能发现堆越界、use-after-free 和内存泄漏，Linux 上的泄漏检测默认随 ASan 开启；UndefinedBehaviorSanitizer（UBSan）覆盖有符号溢出、空指针解引用、越界移位等；ThreadSanitizer（TSan）就是上一章用过的数据竞争检测器。三者里 ASan 与 TSan 互斥，不能同时开，工程上的做法是建两个构建目录，各配一套 `-DCMAKE_CXX_FLAGS`。MSVC 提供 `/fsanitize=address`，TSan 目前主要在 GCC 与 Clang 上可用。

## 性能：先测量，再优化

"这段代码肯定慢在这里"往往是错觉。先写一个稳定的基准程序，固定输入规模，用 `-O2` 编译，再采样。Linux 上的 perf 配合 FlameGraph 脚本，能把成千上万次调用栈采样画成一张火焰图：

```bash
g++ -std=c++20 -O2 -g -fno-omit-frame-pointer bench.cpp -o bench
perf record -F 99 -g -- ./bench
perf script | ./FlameGraph/stackcollapse-perf.pl | ./FlameGraph/flamegraph.pl > flame.svg
```

火焰图横轴不是时间，而是把所有采样按调用栈合并后的宽度，越宽表示占比越高；纵轴是调用深度，越往下越靠近 main。找最宽的那几块"平顶"，就是该优化的地方。perf 看不到函数名时，检查是否加了 -g 与 -fno-omit-frame-pointer，以及 `kernel.perf_event_paranoid` 是否过严（可临时用 sudo）。Windows 用 Visual Studio 的性能探查器，macOS 用 Instruments。命令行程序比较可以试试 hyperfine，C++ 基准测试可用 Google Benchmark。

## 风格与静态检查

风格问题交给工具。clang-format 读取 `.clang-format`，常用做法是 `BasedOnStyle: LLVM` 再按团队习惯调整缩进和括号，`clang-format -i src/*.cpp include/*.h` 原地格式化。clang-tidy 做静态分析，能报出 C 风格转换、变量未初始化、可能悬垂的引用等问题；它需要编译数据库，CMake 加 `-DCMAKE_EXPORT_COMPILE_COMMANDS=ON` 会生成 compile_commands.json，然后运行 `clang-tidy -p build src/*.cpp`。编译器警告也要打开：`-Wall -Wextra -Wpedantic`，新项目可以直接加 `-Werror` 把警告当错误。最后记住一条：头文件里别写 `using namespace std;`，它会污染所有包含者。

## 包管理与学习路线

依赖管理没有银弹。纯头文件的小库用 FetchContent 最直接；跨平台原生库用 vcpkg 或 Conan，靠清单文件锁定版本与特性；系统里已装好的库用 find_package。团队项目里把选型和版本写进文档，比争论工具本身重要。

六章走完，你已经具备阅读现代 C++ 项目的基础。接下来建议按三条线继续：一是把 cppreference.com 当字典，遇到不认识的类型和算法就查；二是读 C++ Core Guidelines 和《Effective Modern C++》，前者讲怎么设计接口，后者讲 C++11/14 的陷阱；三是追标准，C++20 的 concepts、ranges、协程，C++23 的 std::print、std::expected，都值得挑一两个动手写例子。C++ 标准每三年更新一次，真正重要的是持续写代码、持续读别人的代码。

## 常见的坑

- 头文件里写 `using namespace std;`：所有包含它的源文件都被污染，命名冲突很难查。
- 改了 CMakeLists 或新增文件后没重新配置：构建脚本仍按旧目标列表运行，出现"文件明明在却编不进去"。重新执行 `cmake -S . -B build`。
- ASan 与 TSan 放进同一个构建：链接阶段报错或行为异常，两者互斥，分目录、分参数构建。
- FetchContent 的 GIT_TAG 指向 master：每次配置拉到的提交不同，构建结果不可复现，应固定 tag 或 commit。
- perf 输出一堆地址没有函数名：缺少 `-g` 或 `-fno-omit-frame-pointer`，或者权限不足。
- 测试之间共享全局状态：前一个测试改了全局变量，后一个随执行顺序时好时坏，每个测试应自己准备数据。

## 小结

- CMake 用 target 表达依赖，PUBLIC、PRIVATE、INTERFACE 决定头文件路径和链接库向谁传播。
- 依赖引入按"系统包、find_package、FetchContent、vcpkg/Conan"的顺序权衡，版本必须锁定。
- GoogleTest 与 ctest 提供快速反馈；ASan、UBSan 与 TSan 分开构建，能抓出测试覆盖不到的错。
- 性能优化先测量：perf 采样、火焰图找平顶，再动代码。
- clang-format、clang-tidy 与编译器警告把机械问题交给工具，人专注设计与算法。

## 动手练习

- 把第 5 章的生产者消费者拆成 include、src、tests 三个目录，用 CMake 构建，并写三个 GoogleTest 覆盖入队、出队和结束标志。提示：把队列操作抽成普通函数，线程只负责调用，测试就不必真的开线程。
- 故意写一个 use-after-free 的小程序，用 ASan 运行并阅读报告，然后修复。提示：报告里 "freed by" 与 "previously allocated by" 两段调用栈分别指出释放点和分配点。
- 找一个你写过的 O(n²) 小工具，固定输入规模后用 perf 或 VS 性能探查器采样，找出最宽的那块并优化。提示：先确认程序没有被编译器优化掉，可用 `volatile` 或把结果输出出来。

写到这里，六章的基础篇告一段落。真正的进步来自把它们用在自己的项目里：下一次写小工具时，试着从第一行就用 CMake、测试和 sanitizer，而不是等出问题再补。
