---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 8
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 08 · 工程化工具链与 Sanitizer 实战
summary: 用 CMake、警告、clang-tidy、Sanitizer、基准与 perf 搭起质量闭环；附线程池项目实战，带测试、CI 与验收标准，学完能独立搭工程、排查常见内存与并发问题、做性能回归。
---

## 本章目标与前置知识

前七章解决“代码怎么写对”，本章解决“怎么持续证明它是对的、快的”。编译器警告、clang-tidy、Sanitizer、Valgrind、单元测试、benchmark 与 profiler 各管一段：静态检查看源码模式，Sanitizer 看运行时内存与并发错误，测试看行为契约，基准与剖析看性能。任何单一工具都只能覆盖一部分，把它们串成可重复的流水线，才是现代 C++ 工程化的核心。

这一章也是整个系列的收尾：你会先看一个最小的计算器工程如何搭起来，再把同样的方法用到最后的线程池项目上，得到“代码 + 测试 + Sanitizer + 基准 + CI + 验收标准”的完整交付。读完本章你应当能够：

- 用 CMake 的 target-based 方式组织多目录工程，正确使用 `PUBLIC`/`PRIVATE`/`INTERFACE`、生成器表达式、`find_package` 与 `FetchContent`，并用 presets 固定构建配置。
- 配置 `-Wall -Wextra -Wpedantic -Wconversion -Wshadow` 与 MSVC `/W4`，读懂并修复典型警告，用 clang-tidy/clang-format 做语义检查与格式化。
- 用 ASan、UBSan、TSan 定位越界、悬垂、未定义行为与数据竞争，读懂报告的“首行 — 访问类型 — 调用栈 — 分配栈”，并知道三者不能同时链接。
- 用 Valgrind memcheck 检查未初始化读与泄漏，理解它与 ASan 的差异及适用场景；用 benchmark 做可复现对比，避开 Debug、`DoNotOptimize` 等常见陷阱。
- 用 `perf stat`/`perf record` 与火焰图定位热点，理解 IPC、cache-miss 与 on-CPU/off-CPU 的区别。
- 独立搭起一个带 CMake、CTest、ASan/UBSan、TSan 与 CI 的小型线程池工程，并按验收标准验证结果；面试能讲清工具链选型与排错路径。

**前置知识**：第 1 章编译链接、第 5 章模板、第 6 章 STL、第 7 章并发与 TSan；建议 CMake 3.20+、GCC 13+ 或 Clang 17+（线程池项目最低要求 C++20、GCC 11+ 或 Clang 14+）。ASan/UBSan/TSan/Valgrind/perf 以 Linux 或 WSL 为准；MSVC 支持 ASan 与 `/W4`，但不提供 TSan、Valgrind 与 perf。示例输出中的地址、耗时与版本号随环境变化。

## 程序员视角：这章用在哪

工具链不是“面试八股”，它直接决定你排查一个线上崩溃要花 10 分钟还是两天。C++ 服务出问题，第一现场往往是 core dump 或一段“只有生产环境才崩”的代码；如果构建时从未开过 ASan、从未在 CI 跑过 TSan、从未保留带符号的构建，事后只能靠日志和猜。反过来，一个能在 CI 里稳定跑 ASan/UBSan/TSan、能用 `perf` 解释“为什么这次改动慢了 15%”、能用 benchmark 证明“换容器之后 P99 降了”的工程师，在团队里的可信度完全不一样。后端基础架构、游戏客户端、音视频、嵌入式与 AI 推理框架的工程化岗位，问的都是这套东西：CMake 怎么组织依赖、Sanitizer 怎么分工、线上崩溃怎么定位、性能回归怎么拦住。

常见技术栈可以直接对上号：CMake + presets + CTest/GoogleTest 是大多数 C++ 项目的基本盘；`clang-tidy`/`clang-format` 进 pre-commit 与 CI；ASan/UBSan/TSan 是 Google、Meta、LLVM 系项目的标配；`absl`/`folly`/`Boost` 的构建与依赖管理会用到 `find_package`/`FetchContent`/包管理器；`perf` + 火焰图、`Valgrind`、`Tracy`、ETW/WPA 是性能与崩溃分析的常用工具。AI 应用方向即使只做推理服务封装，也会碰到“C++ 扩展/算子库怎么测、怎么查越界、怎么定位吞吐瓶颈”的问题；数据方向做离线处理或特征服务时，C++ 的崩溃与内存问题同样会落到这些工具上。

对“不做算法工程师”的读者，这一章是**把“能写”变成“能交付”**的关键：你不需要会写编译器、静态分析器或性能剖析器，但必须会让它们替你抓 bug，并且能读懂报告、修对问题、把检查固化进流水线。**可以先跳过的细节**：自定义 clang-tidy 检查、CMake 工具链文件与交叉编译、多平台 CI 矩阵、汇编级 `perf` 分析、Sanitizer 的运行时源码。第一遍先掌握四件事：target-based CMake、ASan/UBSan/TSan 分开构建、CTest + benchmark 的基本用法、`perf stat` 与火焰图的读法；第 8 章最后的项目会把这四件事串起来。面试时，“我用 ASan 抓到一个 UAF，报告里分配栈指向哪里、我怎么修”这种具体故事，比背“ASan 的原理”更有说服力。

- **后端/基础架构**：CMake + presets 统一构建，CI 里 ASan/UBSan 与 TSan 分 job，线上用 core dump + 带符号构建定位；性能回归用 benchmark + perf 拦截。
- **客户端/图形/音视频/嵌入式**：多平台构建与告警治理；崩溃分析、帧耗时剖析、内存峰值监控；`perf`/ETW/平台 profiler 对照使用；嵌入式用交叉编译、静态分析与 UBSan，Sanitizer 在仿真/桌面验证阶段跑。
- **AI 应用/推理服务**：C++ 扩展或算子库的单元测试、越界与生命周期检查；吞吐/延迟剖析（CPU 预处理、内存拷贝、锁竞争）。
- **面试**：CMake 目标传播、ASan vs Valgrind、ASan 与 TSan 为何不能同开、benchmark 陷阱、perf 指标与火焰图、Debug/Release 行为差异，都是高频问题。
- **可先跳过**：CMake 高级模块与交叉编译工具链、自定义 clang-tidy check、Sanitizer 运行时实现、CPU 微架构级调优；先让“构建 → 测试 → sanitizer → CI”跑通。

## CMake 多目录工程：target-based 配置与依赖

CMake 的现代用法是 **target-based**：把编译选项、头文件路径、依赖都挂在 target 上，由“谁链接谁”的关系自动传播；不要用全局的 `include_directories`、`link_libraries` 污染所有目标。传播范围有三种：`PRIVATE` 只影响本 target 的编译，`INTERFACE` 只影响使用者的编译，`PUBLIC` 两者都影响。库的头文件目录通常用 `PUBLIC`，内部警告选项用 `PRIVATE`，链接依赖用 `target_link_libraries(demo PRIVATE calc)`。跨编译器选项用生成器表达式，例如 `$<$<CXX_COMPILER_ID:MSVC>:/W4 /permissive->` 与 `$<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall -Wextra>`，避免手写平台判断。

一个可复用的目录布局把对外头文件、实现、测试与基准分开；根 `CMakeLists.txt` 只定义库与可执行文件，测试与基准各用子目录。第三方依赖有两种引入方式：`find_package` 查找系统或预装包（快、可离线、版本受环境约束）；`FetchContent` 拉取源码并参与构建（版本可控、便于跨平台，但需要网络或本地缓存，务必锁定 `GIT_TAG`）。`CMAKE_EXPORT_COMPILE_COMMANDS` 会生成 `compile_commands.json`，供 clang-tidy 与编辑器使用；`CMakePresets.json` 则把 Debug、Release、Sanitizer 等配置固定下来，避免“每个人命令行不一样”。

```text
cpp-quality/
├── CMakeLists.txt          # 库 + 可执行文件 + 子目录
├── CMakePresets.json       # debug（ASan/UBSan）、release
├── include/app/calculator.hpp
├── src/calculator.cpp
├── src/main.cpp
├── tests/CMakeLists.txt
├── tests/calculator_test.cpp
├── bench/CMakeLists.txt
├── bench/vector_bench.cpp
├── .clang-format
├── .clang-tidy
└── .github/workflows/ci.yml
```

根 `CMakeLists.txt` 与两个子目录的配置如下：

```cmake
cmake_minimum_required(VERSION 3.20)
project(cpp_quality LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

add_library(calc src/calculator.cpp)
target_include_directories(calc PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_compile_options(calc PRIVATE
  $<$<CXX_COMPILER_ID:MSVC>:/W4>
  $<$<CXX_COMPILER_ID:MSVC>:/permissive->
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wextra>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wpedantic>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wconversion>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wshadow>)

add_executable(demo src/main.cpp)
target_link_libraries(demo PRIVATE calc)

option(CPP_QUALITY_BUILD_TESTS "Build tests and benchmarks" ON)
if(CPP_QUALITY_BUILD_TESTS)
  enable_testing()
  add_subdirectory(tests)
  add_subdirectory(bench)
endif()
```

```cmake
# tests/CMakeLists.txt
include(FetchContent)
FetchContent_Declare(googletest
  GIT_REPOSITORY https://github.com/google/googletest.git
  GIT_TAG v1.14.0
  GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(googletest)

add_executable(calc_tests calculator_test.cpp)
target_link_libraries(calc_tests PRIVATE calc GTest::gtest_main)
include(GoogleTest)
gtest_discover_tests(calc_tests)
```

```cmake
# bench/CMakeLists.txt
include(FetchContent)
FetchContent_Declare(googlebenchmark
  GIT_REPOSITORY https://github.com/google/benchmark.git
  GIT_TAG v1.8.3
  GIT_SHALLOW TRUE)
set(BENCHMARK_ENABLE_TESTING OFF CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(googlebenchmark)

add_executable(vector_bench vector_bench.cpp)
target_link_libraries(vector_bench PRIVATE benchmark::benchmark)
```

对应的源码与测试：

```cpp
// include/app/calculator.hpp
#pragma once
namespace app {
int add(int a, int b);
int divide(int a, int b);   // b == 0 时抛 std::invalid_argument
}
```

```cpp
// src/calculator.cpp
#include "app/calculator.hpp"
#include <stdexcept>
namespace app {
int add(int a, int b) { return a + b; }
int divide(int a, int b) {
    if (b == 0) throw std::invalid_argument("divide by zero");
    return a / b;
}
}
```

```cpp
// src/main.cpp
#include <iostream>
#include "app/calculator.hpp"
int main() {
    std::cout << "add(2, 3) = " << app::add(2, 3) << '\n';
    std::cout << "divide(7, 2) = " << app::divide(7, 2) << '\n';
}
```

```json
{
  "version": 2,
  "configurePresets": [
    { "name": "debug", "generator": "Ninja", "binaryDir": "${sourceDir}/build/debug",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "Debug",
        "CMAKE_CXX_FLAGS": "-fsanitize=address,undefined -fno-omit-frame-pointer" } },
    { "name": "release", "generator": "Ninja", "binaryDir": "${sourceDir}/build/release",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "Release" } }
  ],
  "buildPresets": [
    { "name": "debug", "configurePreset": "debug" },
    { "name": "release", "configurePreset": "release" }
  ]
}
```

配置、构建并运行：

```bash
cmake --preset debug
cmake --build --preset debug
./build/debug/demo
ctest --test-dir build/debug --output-on-failure
```

预期输出：

```text
add(2, 3) = 5
divide(7, 2) = 3
Test project .../build/debug
    Start 1: CalculatorTest.Adds
1/3 Test #1: CalculatorTest.Adds ................   Passed    0.00 sec
    Start 2: CalculatorTest.Divides
2/3 Test #2: CalculatorTest.Divides .............   Passed    0.00 sec
    Start 3: CalculatorTest.DivideByZeroThrows
3/3 Test #3: CalculatorTest.DivideByZeroThrows ..   Passed    0.00 sec

100% tests passed, 0 tests failed out of 3
```

注意 `tests/CMakeLists.txt` 里的 `gtest_discover_tests` 会在构建后扫描测试用例并注册给 CTest，因此新增 `TEST` 不需要手改 CTest 配置。`FetchContent` 默认在首次配置时下载；CI 或内网环境可提前下载到缓存、使用 `FETCHCONTENT_SOURCE_DIR_<NAME>` 指向本地目录，或改用 `find_package`/包管理器（vcpkg、Conan）预装。`GIT_TAG` 必须写具体版本或 commit，不要用会移动的分支名。若机器没有 Ninja，删掉 preset 里的 `"generator": "Ninja"` 改用默认生成器即可；CI 镜像通常自带 Ninja。

这套布局适合快速起步，但它依赖网络拉取 GoogleTest/Benchmark。最后一个项目实战会把外部依赖去掉，用 CTest + 轻量断言完成测试，保证离线环境也能复现完整流水线；两种方案没有高下，取决于团队对依赖、构建时间与离线能力的要求。

## 编译警告、clang-tidy 与 clang-format

警告是“免费的第一道测试”。GCC/Clang 的常用组合是 `-Wall -Wextra -Wpedantic`，再加 `-Wconversion`（隐式窄化与符号转换）、`-Wshadow`（变量遮蔽）、`-Wnon-virtual-dtor`（多态基类缺少虚析构）、`-Wold-style-cast`；MSVC 对应 `/W4 /permissive-`。CI 中通常加 `-Werror` 把警告升级为错误，但老代码库应先统计基线、逐步清零，直接全量开启会淹没真正的问题。下面这段代码会触发三类典型警告：

```cpp
#include <iostream>

int main() {
    int x = 3.14;          // -Wconversion（实际报 -Wfloat-conversion）
    int unused = 0;        // -Wunused-variable
    unsigned n = 1;
    if (n < -1)            // -Wsign-compare
        std::cout << x << '\n';
}
```

预期诊断（GCC，节选）：

```text
warning: conversion from 'double' to 'int' changes value from '3.14e+0' to '3' [-Wfloat-conversion]
warning: unused variable 'unused' [-Wunused-variable]
warning: comparison of integer expressions of different signedness: 'unsigned int' and 'int' [-Wsign-compare]
```

`-Wconversion` 在大量老代码里噪声较大，但“有符号数比较”“窄化转换”“未使用变量”往往对应真实缺陷。修复原则是写显式转换（`static_cast<int>(3.14)` 并确认值域）、统一用无符号或 `std::size_t` 做下标，或删除无用变量；不要用“强转压警告”掩盖逻辑问题。`-Wshadow` 能抓住“内层变量遮住外层”的经典 bug，但也可能对常见写法（lambda 参数、构造参数与成员同名）产生噪声；团队应约定统一命名后开启，而不是一遇到警告就关掉。

**clang-tidy** 做语义级静态检查。在项目根放 `.clang-tidy` 指定检查集，配合 `compile_commands.json` 运行：

```yaml
Checks: >
  bugprone-*,
  modernize-*,
  performance-*,
  readability-*,
  -modernize-use-trailing-return-type,
  -readability-magic-numbers,
  -readability-identifier-length
WarningsAsErrors: ''
HeaderFilterRegex: 'include/.*'
FormatStyle: file
```

```bash
clang-tidy -p build/debug src/calculator.cpp
```

下面两段代码分别对应“无谓拷贝”和“移动后使用”：

```cpp
#include <string>
#include <utility>

// 只读却按值接收：performance-unnecessary-value-param
std::string greet(std::string name) {
    return "hello, " + name;
}

// 移动之后又读取 a：bugprone-use-after-move
std::string bad_move() {
    std::string a = "payload";
    std::string b = std::move(a);
    return a + b;    // a 处于有效但未指定状态，不应再依赖其内容
}
```

clang-tidy 预期给出：

```text
warning: the parameter 'name' is copied for each invocation but only used as a const reference; consider making it a const reference [performance-unnecessary-value-param]
warning: 'a' used after it was moved [bugprone-use-after-move]
```

这两条分别对应“无谓拷贝”和“移动后使用”，都属于编译器警告难以覆盖的语义问题。`bugprone-*` 与 `performance-*` 优先级最高；`modernize-*` 用于逐步迁移到新标准；`readability-*` 可只启用团队真正在意的规则。对个别误报，用 `// NOLINT(check-name): 原因` 精确抑制并写明理由，切忌全文件 `NOLINT`。**clang-format** 负责格式：放一份 `.clang-format`（例如 `BasedOnStyle: Google`），开发时 `clang-format -i`，CI 用 `clang-format --dry-run --Werror` 检查，避免在代码评审里争论空格与换行。

工具落地有个循序渐进的策略：新仓库直接开满并配 `-Werror`；老仓库先做“只统计不阻断”的基线，记录当前警告数与 clang-tidy 命中数，按目录逐步清零，优先修 `bugprone-*` 与真实缺陷；格式化单独一次提交完成，避免与功能改动混在一起。`clang-tidy` 需要准确的编译参数，所以 `compile_commands.json` 必须来自同一次构建；如果报“找不到编译数据库”，检查 `CMAKE_EXPORT_COMPILE_COMMANDS=ON` 与 `-p` 指向的目录。

## Sanitizer 三件套：ASan、UBSan、TSan

**AddressSanitizer（ASan）** 在编译期插桩每个内存访问，配合影子内存与红区（redzone）检测越界、悬垂、重复释放与泄漏。编译时加 `-fsanitize=address -fno-omit-frame-pointer -g -O1`；再叠加 UBSan 可用 `-fsanitize=address,undefined`。下面这段代码在 `v` 只有 5 个元素时写下标 5，属于堆缓冲区越界：

```cpp
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v(5, 0);
    v[5] = 42;                 // 越界写：ASan 会在此处报错
    std::cout << v[0] << '\n';
}
```

用 `-fsanitize=address,undefined -g -O1` 构建并运行，预期报告（地址与编号随环境变化）：

```text
==4312==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x602000000014 at pc 0x… bp 0x… sp 0x…
WRITE of size 4 at 0x602000000014 thread T0
    #0 0x… in main asan_oob.cpp:6
    #1 0x… in __libc_start_main …
0x602000000014 is located 0 bytes after 20-byte region [0x602000000000,0x602000000014)
allocated by thread T0 here:
    #0 0x… in operator new(unsigned long)
    #1 0x… in std::__detail::_Vector_base<int, std::allocator<int> >::_M_allocate(unsigned long)
    #2 0x… in main asan_oob.cpp:5
SUMMARY: AddressSanitizer: heap-buffer-overflow asan_oob.cpp:6 in main
```

读报告的顺序是：**第一行错误类型**（`heap-buffer-overflow`）→ **访问类型与地址**（`WRITE of size 4`）→ **出错调用栈**（`asan_oob.cpp:6`）→ **区域与分配栈**（`20-byte region`、`_M_allocate`、`asan_oob.cpp:5`）。`0 bytes after 20-byte region` 直接说明写了数组末尾之后；分配栈则告诉你这块内存来自哪里。ASan 的原理是给应用内存每 8 字节配 1 字节影子，并在分配块两端加红区：

<details>
<summary>数学推导（可选看）：ASan 影子内存映射与开销估算</summary>

ASan 把应用地址映射到影子地址，常见关系是：

$$
\text{shadow}(addr) = \left\lfloor \frac{addr}{8} \right\rfloor + \text{offset}
$$

其中 `offset` 是 ASan 选定的影子基址偏移（x86-64 Linux 上常见为 `0x7fff8000`）；每 8 字节应用内存对应 1 字节影子，因此影子内存约占地址空间的 $1/8$：8 GB 地址空间对应约 1 GB 影子（按需映射，并不立刻占满物理内存）。影子字节编码一个 8 字节 granule 的可访问状态：

| shadow 值 | 含义 |
| --- | --- |
| `0x00` | 这 8 字节全部可访问 |
| `0x01`–`0x07` | 前 k 字节可访问，其余不可访问 |
| `0xfa` | 堆左红区（heap left redzone） |
| `0xfb` | 堆右红区（heap right redzone） |
| `0xfd` | 已释放（quarantine） |
| `0xf1`/`0xf3` | 栈左/右红区 |
| `0xf9` | 全局变量红区 |

负值表示不可访问区域。以 20 字节的 `int[5]` 为例，它占 3 个 granule：前两个 `0x00`，第三个 `0x04`（只有前 4 字节属于用户区）。用户下标 5 落在第三个 granule 的第 5 个字节，超出 `0x04` 允许的范围，于是第一次写就报 `heap-buffer-overflow`；`free` 之后用户区影子变为 `0xfd`，再访问就是 `heap-use-after-free`。分配器在用户区左右放红区（常见 16 字节起），空闲内存进入 quarantine 延迟复用，因此重复释放与 UAF 也能被捕获。

开销估算：ASan 常见约 2 倍 CPU、2–3 倍内存；影子固定占地址空间约 1/8，红区与 quarantine 带来额外内存。Linux 上 LeakSanitizer（LSan）默认在退出时检查泄漏，可用 `ASAN_OPTIONS=detect_leaks=1:halt_on_error=1` 控制；MSVC 的 `/fsanitize=address` 不包含 LSan。若在 CI 里遇到内存紧张，可降低 quarantine（`ASAN_OPTIONS=quarantine_size_mb=64`），但不要为了省内存关掉检查来“让 CI 变绿”。

</details>

```svg
<!-- caption: 图 8-1：ASan 红区、影子内存与越界/释放检测原理 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">ASan 的影子内存：每 8 字节应用内存对应 1 字节 shadow，越界由红区值暴露</text>

  <!-- application memory row -->
  <text x="30" y="50" font-size="10.5" font-weight="700" fill="var(--svg-muted)">应用内存（每格 8 字节；20 字节 user 区间 + 左右红区）</text>
  <rect x="30" y="58" width="84" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="72" y="74" text-anchor="middle" font-size="10" fill="var(--svg-rose)">左红区</text>
  <text x="72" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="118" y="58" width="84" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="160" y="74" text-anchor="middle" font-size="10" fill="var(--svg-rose)">左红区</text>
  <text x="160" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="206" y="58" width="84" height="36" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="248" y="74" text-anchor="middle" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">user[0..7]</text>
  <rect x="294" y="58" width="84" height="36" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="336" y="74" text-anchor="middle" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">user[8..15]</text>
  <rect x="382" y="58" width="84" height="36" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="424" y="74" text-anchor="middle" font-size="10" fill="var(--svg-amber)" font-family="var(--font-mono)">user[16..19]</text>
  <text x="424" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">+ 4 B 右红区</text>
  <rect x="470" y="58" width="84" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="512" y="74" text-anchor="middle" font-size="10" fill="var(--svg-rose)">右红区</text>
  <text x="512" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="558" y="58" width="84" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="600" y="74" text-anchor="middle" font-size="10" fill="var(--svg-rose)">右红区</text>
  <text x="600" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>

  <!-- mapping arrows -->
  <line x1="72" y1="96" x2="72" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <line x1="160" y1="96" x2="160" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <line x1="248" y1="96" x2="248" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <line x1="336" y1="96" x2="336" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <line x1="424" y1="96" x2="424" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <line x1="512" y1="96" x2="512" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <line x1="600" y1="96" x2="600" y2="138" stroke="var(--svg-muted)" stroke-width="1.1"/>
  <text x="330" y="124" text-anchor="middle" font-size="10" fill="var(--svg-muted)">shadow(addr) = (addr &gt;&gt; 3) + 0x7fff8000：每 8 B 应用内存 → 1 B shadow</text>

  <!-- shadow row -->
  <text x="30" y="154" font-size="10.5" font-weight="700" fill="var(--svg-muted)">shadow 内存（值编码该 8 B granule 的可访问状态）</text>
  <rect x="30" y="162" width="84" height="34" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="72" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">0xfa</text>
  <rect x="118" y="162" width="84" height="34" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="160" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">0xfa</text>
  <rect x="206" y="162" width="84" height="34" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="248" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">0x00</text>
  <rect x="294" y="162" width="84" height="34" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="336" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">0x00</text>
  <rect x="382" y="162" width="84" height="34" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="424" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">0x04</text>
  <rect x="470" y="162" width="84" height="34" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="512" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">0xfb</text>
  <rect x="558" y="162" width="84" height="34" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="600" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">0xfb</text>

  <!-- legend -->
  <rect x="650" y="56" width="138" height="144" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <text x="719" y="74" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-ink)">shadow 值速查</text>
  <text x="660" y="92" font-size="10" fill="var(--svg-green)">0x00：8 B 全部可访问</text>
  <text x="660" y="108" font-size="10" fill="var(--svg-amber)">0x01–0x07：前 k B 可访问</text>
  <text x="660" y="124" font-size="10" fill="var(--svg-rose)">0xfa / 0xfb：堆左右红区</text>
  <text x="660" y="140" font-size="10" fill="var(--svg-rose)">0xfd：已释放（quarantine）</text>
  <text x="660" y="156" font-size="10" fill="var(--svg-rose)">0xf1 / 0xf3：栈左右红区</text>
  <text x="660" y="172" font-size="10" fill="var(--svg-muted)">0xf9：全局变量红区</text>
  <text x="660" y="188" font-size="10" fill="var(--svg-muted)">负值均表示不可访问</text>

  <!-- bottom panel -->
  <rect x="24" y="214" width="752" height="132" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="40" y="234" font-size="10.5" font-weight="700" fill="var(--svg-ink)">一次越界写如何被抓住</text>
  <text x="40" y="254" font-size="10" fill="var(--svg-ink)">user 只有 20 B：访问 p[20] 落在第 5 格（shadow=0x04）的第 5 个字节；该 granule 只允许前 4 字节 → 立即报 heap-buffer-overflow</text>
  <text x="40" y="274" font-size="10" fill="var(--svg-ink)">访问左红区/右红区（0xfa/0xfb）→ 同样在第一次读写时命中；free 后 user 区域 shadow 变为 0xfd → 再访问报 heap-use-after-free</text>
  <text x="40" y="294" font-size="10" fill="var(--svg-ink)">报告包含：错误类型、WRITE/READ 与大小、出错指令与调用栈、目标区域大小、分配调用栈；据此直接定位“谁分配、谁越界”</text>
  <text x="40" y="314" font-size="10" fill="var(--svg-muted)">开销：约 2× CPU、2–3× 内存；影子内存约占地址空间 1/8；空闲内存进入 quarantine 延迟复用，故重复释放/UAF 也能被抓到</text>
  <text x="40" y="334" font-size="10" fill="var(--svg-muted)">注意：ASan 与 TSan 不能同时链接；栈/全局越界由红区覆盖，但“读未初始化”主要靠 Valgrind 或 MemorySanitizer</text>
</svg>
```

**UndefinedBehaviorSanitizer（UBSan）** 检测有符号整数溢出、非法移位、空指针解引用、对齐错误、无效 `vptr` 等未定义行为。它不改变内存布局，开销比 ASan 小，适合与 ASan 同开。下面这段代码在 `-O2` 下可能被编译器“优化掉”，UBSan 会在运行时抓住它：

```cpp
#include <iostream>

int main() {
    int x = 2147483647;
    x += 1;                 // 有符号整数溢出：未定义行为
    std::cout << x << '\n';
}
```

用 `-fsanitize=undefined -fno-sanitize-recover=all -g -O1` 构建，预期输出（GCC 打印第一行；Clang 还会附带 `SUMMARY` 行，形式如下）：

```text
ubsan.cpp:5:7: runtime error: signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'
SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior ubsan.cpp:5:7 in
```

`-fno-sanitize-recover=all` 让 UBSan 在报告后直接终止（返回非零），否则它只打印一次并继续执行，CI 可能误判。**ThreadSanitizer（TSan）** 见第 7 章，编译选项是 `-fsanitize=thread -g -O1 -pthread`；它与 ASan/UBSan 不能同时链接，必须单独构建。三类 Sanitizer 的分工与代价可对照下表：

| 工具 | 主要检测 | 编译选项 | 典型开销 |
| --- | --- | --- | --- |
| ASan | 堆/栈/全局越界、use-after-free、double-free、泄漏 | `-fsanitize=address` | 约 2× CPU，2–3× 内存 |
| UBSan | 有符号溢出、非法移位、空指针、对齐、vptr | `-fsanitize=undefined` | 较小，可与 ASan 同开 |
| TSan | 数据竞争、锁序反转 | `-fsanitize=thread` | 5–15× CPU，5–10× 内存 |
| Valgrind memcheck | 未初始化读、非法读写、泄漏 | 无需重编 | 10–30× CPU |

工程上的推荐组合：一个 `asan-ubsan` 构建跑单测与集成测试（`-fno-sanitize-recover=all` 保证失败即红），一个独立的 `tsan` 构建跑并发用例与压力循环，一个 Release 构建跑 benchmark 与回归。三者不要混在同一个二进制里；也不要把 Sanitizer 构建当成“日常开发构建”，它的开销和符号信息量不适合长时间交互。遇到 `ASan` 报错，先看第一条错误与分配栈，不要被后面的二次崩溃带偏；遇到 `TSan` 报错，先确认是否真的缺少同步，再看是否要降级内存序。

## Valgrind：不改代码的第二双眼睛

Valgrind 的 `memcheck` 用动态二进制翻译运行程序，不需要重新编译。它能发现“读取未初始化内存”这类 ASan 不覆盖的问题，以及非法读写、泄漏与部分越界。代价是速度慢（常见 10–30 倍），且原生 Windows 不可用（用 WSL 或 Linux）。下面程序分配了 4 个 `int` 却读取未初始化的 `p[2]`：

```cpp
#include <iostream>

int main() {
    int* p = new int[4];
    if (p[2] == 0)                 // 读取未初始化内存
        std::cout << "zero\n";
    delete[] p;
}
```

用 `g++ -std=c++20 -g -O0 uninit.cpp -o uninit` 编译，再运行 `valgrind --track-origins=yes --leak-check=full ./uninit`，预期报告（节选）：

```text
==5201== Conditional jump or move depends on uninitialised value(s)
==5201==    at 0x1091F2: main (uninit.cpp:5)
==5201== 
==5201== HEAP SUMMARY:
==5201==     in use at exit: 0 bytes in 0 blocks
==5201==   total heap usage: 1 allocs, 1 frees, 16 bytes allocated
==5201== 
==5201== All heap blocks were freed -- no leaks are possible
==5201== 
==5201== ERROR SUMMARY: 1 errors from 1 contexts (suppressed: 0 from 0)
```

与 ASan 相比：ASan 需要重编但快、能精确报越界与 UAF，并给出分配栈；Valgrind 无需重编、对未初始化读更敏感，但慢且对栈上越界不敏感。实际项目通常两者都用：ASan 进日常 Debug/CI，Valgrind 在 nightly 或可疑崩溃上补一刀。`--leak-check=full` 会区分 `definitely lost`、`indirectly lost` 与 `still reachable`；`still reachable` 往往是全局缓存，不必一律当泄漏。Valgrind 还提供 `helgrind`/`drd` 查数据竞争、`callgrind` 做调用级剖析、`massif` 看堆峰值，但数据竞争优先用 TSan（更快、报告更清晰），只有 TSan 不可用时才退而求其次。Windows 上没有 Valgrind，可用 ASan + 应用验证器（Application Verifier）/CRT 堆调试作为替代，但检测能力不等价。

## 测试与基准：GoogleTest 与 Google Benchmark

单元测试固定行为契约，让重构有安全网。GoogleTest 用 `TEST` 定义用例、`TEST_F` 复用夹具、`EXPECT_*` 做非致命断言、`ASSERT_*` 做致命断言；异常路径用 `EXPECT_THROW`，浮点比较用 `EXPECT_NEAR`。测试文件如下：

```cpp
#include <gtest/gtest.h>
#include <stdexcept>
#include "app/calculator.hpp"

TEST(CalculatorTest, Adds) {
    EXPECT_EQ(app::add(2, 3), 5);
    EXPECT_EQ(app::add(-4, 4), 0);
}

TEST(CalculatorTest, Divides) {
    EXPECT_EQ(app::divide(7, 2), 3);
}

TEST(CalculatorTest, DivideByZeroThrows) {
    EXPECT_THROW(app::divide(1, 0), std::invalid_argument);
}
```

直接运行测试二进制，预期输出：

```text
[==========] Running 3 tests from 1 test suite.
[----------] Global test environment set-up.
[----------] 3 tests from CalculatorTest
[ RUN      ] CalculatorTest.Adds
[       OK ] CalculatorTest.Adds (0 ms)
[ RUN      ] CalculatorTest.Divides
[       OK ] CalculatorTest.Divides (0 ms)
[ RUN      ] CalculatorTest.DivideByZeroThrows
[       OK ] CalculatorTest.DivideByZeroThrows (0 ms)
[----------] 3 tests from CalculatorTest (0 ms total)
[----------] Global test environment tear-down
[==========] 3 tests from 1 test suite ran. (1 ms total)
[  PASSED  ] 3 tests.
```

测试要覆盖正常值、边界值（0、负数、空容器、最大长度）、异常路径与幂等性；上面三个用例只是最小骨架，还应补 `INT_MIN / -1`、非整除、超长输入等。夹具 `TEST_F` 适合共享构造/清理，`TEST_P` 做参数化，`TYPED_TEST` 做类型参数化。覆盖率工具（GCC `--coverage` + `gcov`/`lcov`，Clang 用 `llvm-cov`）能指出未执行分支，但不必追求 100%：重点是业务风险高的路径。测试应与 Sanitizer 构建结合——同一批用例在 ASan/UBSan/TSan 下各跑一遍，收益远大于只跑普通 Debug。

**Google Benchmark** 用于可复现的微基准。关键点：只在 Release（`-O2`/`-O3`）下跑；用 `benchmark::DoNotOptimize` 防止结果被优化掉；用 `state.range(0)` 参数化数据规模；避免在计时区间里做 I/O 或一次性初始化；用 `--benchmark_repetitions` 观察方差。下面比较 `vector<int>` 在 65536 个元素下“不 reserve”与“reserve”的构建成本：

```cpp
#include <benchmark/benchmark.h>
#include <cstddef>
#include <vector>

static void BM_Grow(benchmark::State& state) {
    const int n = static_cast<int>(state.range(0));
    for (auto _ : state) {
        std::vector<int> v;
        for (int i = 0; i < n; ++i) v.push_back(i);
        benchmark::DoNotOptimize(v.data());
        benchmark::ClobberMemory();
    }
}

static void BM_Reserve(benchmark::State& state) {
    const int n = static_cast<int>(state.range(0));
    for (auto _ : state) {
        std::vector<int> v;
        v.reserve(static_cast<std::size_t>(n));
        for (int i = 0; i < n; ++i) v.push_back(i);
        benchmark::DoNotOptimize(v.data());
        benchmark::ClobberMemory();
    }
}

BENCHMARK(BM_Grow)->Arg(65536);
BENCHMARK(BM_Reserve)->Arg(65536);
BENCHMARK_MAIN();
```

预期输出（示例；CPU、编译器版本与负载不同，数值会变化）：

```text
---------------------------------------------------------------
Benchmark                   Time             CPU   Iterations
---------------------------------------------------------------
BM_Grow/65536          240000 ns       239000 ns         2900
BM_Reserve/65536       150000 ns       149500 ns         4700
```

`BM_Grow` 在 65536 个元素下经历约 16 次搬移扩容（连同首次分配共 17 次分配），搬移约 6.5 万个元素；`BM_Reserve` 一次分配、零搬移，所以更快。但注意：`vector` 的搬移是 `memcpy` 级别的优化，两者的差距会被内存带宽与缓存效应稀释，实测可能只有 1.2–1.7 倍；若元素构造/移动很贵，差距会放大。基准的常见失真来源包括：Debug 构建、计时区间太短（噪声大）、数据量太小（全在 L1）、没有 `DoNotOptimize`（编译器把整个循环删掉）、没有预热缓存，以及在共享机器上受其他进程干扰。使用 `--benchmark_repetitions=5` 看中位数与离散度，固定 CPU 频率、关闭后台任务，并在 CI 里关注“相对回归”而非绝对数值。

## perf 与火焰图入门

`perf` 是 Linux 下的采样剖析器：`perf stat` 汇总硬件事件（周期、指令、缓存缺失、分支预测失败），`perf record` 按固定频率采样调用栈，`perf report` 或火焰图展示热点。先看 `perf stat`：

```bash
perf stat -e cycles,instructions,cache-misses,branch-misses ./build/release/demo
```

示例输出（数值随机器与程序变化）：

```text
 Performance counter stats for './build/release/demo':

     1,234,567,890      cycles
     2,345,678,901      instructions              #    1.90  insn per cycle
        12,345,678      cache-misses              #    3.21% of all cache refs
         1,234,567      branch-misses             #    0.45% of all branches

       0.412345678 seconds time elapsed
```

`insn per cycle`（IPC）低而 `cache-misses` 高，往往提示访存瓶颈；分支预测失败率高则提示数据相关分支过多。`perf record -g -F 99 ./build/release/demo` 以 99 Hz 采样调用栈，`perf report` 看热点；把结果转成火焰图：

```bash
perf script | ./stackcollapse-perf.pl | ./flamegraph.pl > flame.svg
```

其中 `stackcollapse-perf.pl` 与 `flamegraph.pl` 来自 FlameGraph 项目，需要提前下载并加入 `PATH`；也可以直接把 `perf script` 的输出交给火焰图工具或 `speedscope`。火焰图的横轴是采样占比（越宽越热），纵轴是调用栈深度（从下往上调用）；左右顺序不代表时间先后。宽而平的“高原”是主要耗时函数，窄而高的尖峰是调用链深处的局部热点。`-F 99` 表示每秒每核约 99 次采样：单核运行 10 秒约得到 990 个样本，多线程/多核按活跃核数相应增加，足以看出大热点，但稀有路径需要更久或提高频率。采样依赖调用栈信息：用 `-g` 编译并保留帧指针（`-fno-omit-frame-pointer`），或使用 `--call-graph dwarf`；内联函数会被归并到调用者，需结合调试信息解读。火焰图只展示 **on-CPU** 时间，锁等待、I/O 阻塞等 off-CPU 时间不会出现，需配合 `perf sched`、延迟跟踪或 eBPF 工具。原生 Windows 上没有 perf，可用 ETW/WPA、Visual Studio 诊断工具或 Intel VTune 等替代；跨平台项目也可用 Google Benchmark 做函数级对比、用 Tracy 等做帧级剖析。

一个容易忽略的点：`perf stat` 的“指令数/周期数”与程序的实际工作量有关，不能跨程序直接比较；应比较同一程序改动前后的指标，并结合算法量级解释。例如把 `map` 换成排序 vector 后，指令数可能下降、cache-miss 明显下降、IPC 上升；如果只是换了编译器版本，IPC 可能变化但算法没变。`perf record` 报告里如果热点集中在 `futex`/`pthread_mutex_lock`，那瓶颈是锁竞争而不是计算；如果集中在 `memcpy`/`memmove`，先看拷贝是否必要、能否改用视图或移动；如果集中在某个模板实例化的内联函数，结合 `perf report --inline` 与调试信息看具体调用者。火焰图适合“找方向”，不适合“定结论”；最终还要用 benchmark 或线上指标验证改动收益。

## C++20/23 特性清单、工程模板与学习路线

C++20 是分水岭，C++23 在此基础上做补全。下面按“解决什么问题”整理，方便你按需查用，而不是背清单：

| 特性 | 解决什么问题 | 备注 |
| --- | --- | --- |
| Concepts / `requires` | 模板约束可读、诊断清晰、重载偏序 | 第 5 章；需要 GCC 10+/Clang 12+/MSVC 19.28+ |
| Ranges / views | 范围算法、投影、惰性管道 | 第 6 章；GCC 10+/Clang 14+/MSVC 19.30+ |
| Coroutines | 异步与生成器的语言基础 | 标准只给设施，需调度器/框架；生产用 Asio 等 |
| Modules | 试图取代 `#include` 的文本复制 | 构建系统与生态支持仍在演进，迁移需评估 |
| `std::span` | 非拥有连续视图 | 传数组/缓冲区别再配长度 |
| `std::format` | 类型安全、可扩展的格式化 | 部分标准库实现较晚，MSVC/GCC 13+ 支持较好 |
| `<bit>` / `std::endian` | 位操作、字节序判断 | 跨平台序列化/协议解析常用 |
| `jthread` / `stop_token` | 自动 join 与协作取消 | 第 7 章；GCC 10+ |
| `latch` / `barrier` / `semaphore` | 一次性/循环同步原语 | 比手写条件变量更不易错 |
| `consteval` / `constinit` | 精确控制求值与初始化时机 | 第 5 章 |
| `<=>` 与 designated initializers | 减少比较与聚合初始化样板 | 注意聚合初始化顺序与默认值 |
| `contains` / `starts_with` / `ends_with` | 容器/字符串查找更直接 | C++20 |
| `atomic_ref` / `source_location` | 非原子对象原子访问、日志定位 | `source_location` 可替代 `__FILE__/__LINE__` 宏 |
| C++23 `std::expected` | 可恢复错误，不靠异常 | 与异常/返回码做团队约定 |
| C++23 `std::print` / `println` | 格式化输出 | 依赖标准库实现进度 |
| C++23 `std::mdspan` | 多维视图 | 数值/图像/张量场景 |
| C++23 `flat_map` / `flat_set` | 连续存储的有序映射/集合 | 缓存友好，更新成本高 |
| C++23 `std::stacktrace` | 运行时栈回溯 | 可用于崩溃/错误报告 |
| C++23 `std::generator` | 协程生成器 | 需要协程支持 |
| C++23 `ranges::to` | 视图落成容器 | 把惰性管道变成实体数据 |
| C++23 `if consteval`、deducing this、`a[i, j]`、`byteswap` | 编译期分支、CRTP 简化、多维下标、字节交换 | 逐步进入各编译器版本 |

使用前用特性宏（如 `__cpp_concepts`、`__cpp_lib_expected`）或编译器版本表确认支持情况；GCC 13/14、Clang 17/18、MSVC 19.38 对 C++20 覆盖较完整，C++23 仍在逐步补齐。不要为了“用新特性”而用新特性：先确认团队工具链、CI 与依赖库都支持，再小范围引入；跨平台库可用特性宏隔离实现。

工程模板可以按下面的顺序落地：先让 `CMakeLists`、`.clang-format`、`.clang-tidy`、测试与基准目录就位；再把 Debug（ASan+UBSan）与 Release 两套配置放进 `CMakePresets.json`；最后把“格式检查 → clang-tidy → 编译警告 → 单测 → Sanitizer → 基准回归”串进 CI。下面是一个最小 GitHub Actions 工作流：

```yaml
name: ci
on: [push, pull_request]
jobs:
  linux-debug:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Configure
        run: cmake --preset debug
      - name: Build
        run: cmake --build --preset debug
      - name: Test (ASan + UBSan)
        run: ctest --test-dir build/debug --output-on-failure
      - name: Benchmark smoke
        run: ./build/debug/bench/vector_bench --benchmark_min_time=0.2s
```

实际项目还应增加 Release 构建、GCC/Clang/MSVC 矩阵、TSan 独立 job 与基准回归阈值；缓存依赖目录可显著缩短 CI 时间。流水线的价值在于**尽早、自动、可重复**：格式与警告在编译期解决，内存与并发错误在测试期由 Sanitizer 暴露，性能回归由 benchmark 与 perf 兜底。下图把各工具放在同一条链上：

```svg
<!-- caption: 图 8-2：现代 C++ 质量与性能工程闭环——从格式检查到 CI 与性能剖析 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">现代 C++ 质量与性能闭环：越靠左发现的缺陷，修复成本越低</text>

  <!-- row 1 -->
  <rect x="20" y="54" width="176" height="58" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="108" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">① 格式与静态检查</text>
  <text x="108" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">clang-format / clang-tidy</text>
  <text x="108" y="104" text-anchor="middle" font-size="10" fill="var(--svg-muted)">风格、可读性、语义缺陷</text>

  <rect x="214" y="54" width="176" height="58" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="302" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">② 编译与警告</text>
  <text x="302" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">-Wall -Wextra -Werror</text>
  <text x="302" y="104" text-anchor="middle" font-size="10" fill="var(--svg-muted)">类型、转换、未使用、遮蔽</text>

  <rect x="408" y="54" width="176" height="58" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="496" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">③ 单元测试</text>
  <text x="496" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">GoogleTest + CTest</text>
  <text x="496" y="104" text-anchor="middle" font-size="10" fill="var(--svg-muted)">正常值、边界、异常路径</text>

  <rect x="602" y="54" width="176" height="58" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="690" y="74" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">④ Sanitizer</text>
  <text x="690" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">ASan · UBSan · TSan</text>
  <text x="690" y="104" text-anchor="middle" font-size="10" fill="var(--svg-muted)">越界、悬垂、UB、数据竞争</text>

  <!-- arrows row1 -->
  <line x1="198" y1="83" x2="210" y2="83" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="205,78 214,83 205,88" fill="var(--svg-muted)"/>
  <line x1="392" y1="83" x2="404" y2="83" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="399,78 408,83 399,88" fill="var(--svg-muted)"/>
  <line x1="586" y1="83" x2="598" y2="83" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="593,78 602,83 593,88" fill="var(--svg-muted)"/>

  <!-- connector ④ → ⑤ -->
  <polyline points="690,112 690,136 108,136 108,150" fill="none" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="103,145 108,154 113,145" fill="var(--svg-muted)"/>
  <text x="400" y="132" text-anchor="middle" font-size="10" fill="var(--svg-muted)">全部通过后进入性能与发布环节；任一步失败即阻断</text>

  <!-- row 2 -->
  <rect x="20" y="154" width="176" height="58" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="108" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">⑤ 基准测试</text>
  <text x="108" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">Google Benchmark</text>
  <text x="108" y="204" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Release 构建、回归对比</text>

  <rect x="214" y="154" width="176" height="58" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="302" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">⑥ 性能剖析</text>
  <text x="302" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">perf stat / record / 火焰图</text>
  <text x="302" y="204" text-anchor="middle" font-size="10" fill="var(--svg-muted)">IPC、cache-miss、热点栈</text>

  <rect x="408" y="154" width="176" height="58" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="496" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">⑦ CI 与发布</text>
  <text x="496" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Debug + Release × 编译器矩阵</text>
  <text x="496" y="204" text-anchor="middle" font-size="10" fill="var(--svg-muted)">每次提交自动跑、可追溯</text>

  <rect x="602" y="154" width="176" height="58" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="690" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">↺ 反馈闭环</text>
  <text x="690" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">失败阻断合并、基准越线告警</text>
  <text x="690" y="204" text-anchor="middle" font-size="10" fill="var(--svg-muted)">修复后重跑全链路</text>

  <!-- arrows row2 -->
  <line x1="198" y1="183" x2="210" y2="183" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="205,178 214,183 205,188" fill="var(--svg-muted)"/>
  <line x1="392" y1="183" x2="404" y2="183" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="399,178 408,183 399,188" fill="var(--svg-muted)"/>
  <line x1="586" y1="183" x2="598" y2="183" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="593,178 602,183 593,188" fill="var(--svg-muted)"/>

  <!-- bottom cost bar -->
  <rect x="20" y="236" width="758" height="108" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="256" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">发现越晚，修复成本越高（经验量级，非精确比例）</text>
  <rect x="36" y="268" width="160" height="26" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="116" y="285" text-anchor="middle" font-size="10" fill="var(--svg-ink)">编译期：秒级</text>
  <rect x="206" y="268" width="160" height="26" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="286" y="285" text-anchor="middle" font-size="10" fill="var(--svg-ink)">测试期：分钟级</text>
  <rect x="376" y="268" width="160" height="26" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="456" y="285" text-anchor="middle" font-size="10" fill="var(--svg-ink)">运行期：小时级</text>
  <rect x="546" y="268" width="216" height="26" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="654" y="285" text-anchor="middle" font-size="10" fill="var(--svg-ink)">生产环境：天级 + 影响用户</text>
  <text x="36" y="316" font-size="10" fill="var(--svg-muted)">日常开发：Debug + ASan/UBSan + 断言；发布前：Release + benchmark 回归 + perf 抽检</text>
  <text x="36" y="334" font-size="10" fill="var(--svg-muted)">CI 顺序：格式 → clang-tidy → 警告 → 单测 → Sanitizer → benchmark；TSan 单独 job；失败即阻断合并</text>
</svg>
```

学习路线可以分四段：第一段打牢语言与系统基础（翻译单元、RAII、模板、STL、并发、工具链，即本系列 01–08）；第二段补计算机基础（体系结构、操作系统、网络、数据库），理解缓存、虚拟内存、调度与 I/O；第三段做工程能力（CMake、包管理、测试、CI、性能剖析、代码评审），把“能写”变成“能维护”；第四段按方向深入（图形、音视频、嵌入式、高性能计算、基础设施等），用真实项目驱动。推荐《Effective Modern C++》《C++ Concurrency in Action》与《Computer Systems: A Programmer's Perspective》这类经典；读标准文档与 cppreference 查证细节，用编译器与 sanitizer 验证假设。C++ 的学习曲线陡，但反馈链条也最完整：写代码、写测试、跑 sanitizer、看火焰图，每一步都能得到可验证的结果。

## 面试高频与速查

**Q：CMake 的 `PUBLIC`、`PRIVATE`、`INTERFACE` 有什么区别？为什么不要用全局 `include_directories`？**
A：`PRIVATE` 只影响本 target 的编译；`INTERFACE` 只影响链接它的使用者；`PUBLIC` 两者都影响。公共头文件目录用 `PUBLIC`，内部警告与只在 `.cpp` 使用的依赖用 `PRIVATE`，header-only/纯接口库用 `INTERFACE`。全局 `include_directories`/`add_compile_options` 会污染所有 target（包括测试和第三方库），导致“库的内部选项泄漏给使用者”，难以维护与复用。面试可补：生成器表达式处理编译器差异；`target_link_libraries` 传播使用要求；用 `INTERFACE` 目标集中警告选项。

**Q：`find_package` 和 `FetchContent` 怎么选？依赖版本怎么保证可复现？**
A：`find_package` 查找系统/预装/包管理器提供的包，构建快、可离线，但版本受环境约束；`FetchContent` 拉源码参与构建，版本可控、跨平台方便，但需要网络或本地缓存、增加构建时间。生产项目通常：优先 `find_package` + 包管理器锁版本（vcpkg manifest/Conan lockfile），或 `FetchContent` + 固定 `GIT_TAG`（tag/commit 而非分支）+ 依赖缓存；CI 缓存 `_deps` 或使用 `FETCHCONTENT_SOURCE_DIR_<NAME>` 指向离线源码。不要用会移动的分支名或“最新版”。

**Q：ASan 和 Valgrind 有什么区别？什么时候用哪个？**
A：ASan 需要重编，速度快（约 2× CPU），能精确报堆/栈/全局越界、UAF、double-free、泄漏（LSan，Linux），并给出分配栈；Valgrind 不重编、慢（10–30×），擅长未初始化读，对栈越界不敏感。常规 CI 用 ASan/UBSan；Valgrind 用于 nightly、可疑未初始化读或 ASan 不可用的环境补位。两者不是替代关系；Valgrind 还有 helgrind/drd（数据竞争，优先 TSan）、callgrind、massif。

**Q：ASan 和 TSan 为什么不能一起开？CI 怎么组织？**
A：它们各自替换/插桩内存访问并链接不同的运行时，同进程不能同时生效，通常会出现运行时冲突或构建失败；UBSan 可与 ASan 同开。CI 应分构建：`debug-asan`（ASan+UBSan，跑单测/集成）、`tsan`（TSan，跑并发用例 + 压力循环）、`release`（benchmark/回归）。每个构建用独立目录与 preset，`ctest --test-dir` 分别运行；不要把 sanitizer flags 塞进全局 `CMAKE_CXX_FLAGS` 导致所有 target（含第三方）都带。

**Q：ASan 抓不到哪些问题？**
A：未初始化读（用 Valgrind/MSan）；数据竞争与锁序（用 TSan/Helgrind）；逻辑竞态；内存泄漏在 MSVC 上没有 LSan，Linux 默认开启；低概率路径未执行到；与外部库/内核交互的问题；栈耗尽、部分栈越界（取决于编译器插桩）；`reinterpret_cast` 或手写汇编绕过检查等。ASan 只覆盖“运行时实际执行到”的访问，所以需要测试覆盖与多组构建。

**Q：Google Benchmark 怎么避免结果失真？**
A：Release 构建（`-O2`/`-O3`）；用 `DoNotOptimize`/`ClobberMemory` 防优化；计时区间不含初始化与 I/O；数据量足够大（别全在 L1）并预热；用 `--benchmark_repetitions` 看中位数/离散度；固定 CPU 频率、关闭后台任务；记录编译器与 flags；关注相对基线回归而非单次绝对值；数据要随机化，避免规律访问被预取“作弊”。

**Q：`perf stat` 的 IPC、cache-miss、branch-miss 怎么看？火焰图怎么看？**
A：IPC 低 + cache-miss 高通常意味着访存瓶颈（缓存不命中、指针追逐、数据结构过大）；branch-miss 高说明数据相关分支多，可考虑无分支写法或重排；指令数变化要结合算法量级。火焰图宽度 = 采样占比，越高越热；从下往上读调用链；宽而平的高原是大热点，窄高尖峰是局部路径；on-CPU 时间才可见，锁等待/I/O 要用 `perf sched`、eBPF 或延迟跟踪。火焰图用于找方向，结论要用 benchmark/指标验证。

**Q：Debug 构建通过、Release 构建失败或结果不同，可能是什么原因？**
A：未定义行为（有符号溢出、越界、未初始化读、悬垂访问）在优化下表现不同；`assert` 在 `NDEBUG` 下被移除，若 assert 带副作用或用于参数校验会改变行为；数据竞争在优化/不同调度下暴露；`std::vector`/容器迭代器失效在 Debug 下可能被调试断言拦到，Release 下静默；浮点优化与 `-ffast-math` 影响结果；`#ifdef NDEBUG` 分支未测试。处理：UBSan/ASan/TSan 抓根因，Release 也跑测试，不要用 assert 做业务校验（用显式检查或异常/错误码），并审查条件编译。

**Q：线上崩溃怎么定位？**
A：保留带符号的 Release 构建（`-g`、分离调试符号）、开启 core dump（`ulimit -c unlimited` 或 systemd coredump），用与二进制匹配的 `gdb ./app core` 看 `bt full`、寄存器与线程；无法复现时，用 ASan 构建在预发/回放环境尝试；日志加 `std::source_location` 或结构化上下文；容器环境注意 core 路径与权限、符号服务器；崩溃若在锁/并发路径，结合 TSan 与卡死时的线程栈。面试可讲“一次 UAF：ASan 分配栈指向某容器扩容，旧迭代器被保存；修复为提前 reserve 或重新获取迭代器”。

**Q：C++20/23 特性怎么在团队里落地？**
A：先确认工具链、CI、依赖库与目标平台支持；用特性宏/编译器版本矩阵做编译门禁；优先引入收益明确、风险低的特性（`span`、`jthread`、`format`、`ranges` 的局部使用），谨慎对待 modules 等生态不成熟的特性；老代码逐步迁移，新代码按规范使用；避免同一接口混用多套风格（例如半套 concepts、半套 SFINAE）。特性清单只是参考，工程闭环与可维护性更重要。

**一句话记住**：

- CMake 用 target 传播依赖：头文件 `PUBLIC`、内部警告 `PRIVATE`、接口 `INTERFACE`；依赖锁定版本。
- 警告与 clang-tidy 是第一道免费测试；`-Werror` 要配基线治理，不要靠强转压警告。
- ASan/UBSan 一组、TSan 一组、Release 一组；ASan 与 TSan 不能同开，Valgrind 补未初始化读。
- Benchmark 必须 Release + `DoNotOptimize` + 重复 + 足够大数据；看相对回归，不看一次绝对值。
- perf 用 IPC/cache-miss 找方向、火焰图看热点，但 on-CPU 之外的时间要用别的工具；线上问题靠带符号构建 + core + 复现环境。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 改了头文件路径，另一个 target 却找不到头 | 用 `PRIVATE` 暴露了公共头文件，依赖未传播 | 对外头文件目录用 `PUBLIC`；检查 `target_include_directories` 与链接关系 |
| CI 今天能过、明天依赖版本变了，编译失败 | `FetchContent` 用了移动分支或未锁 tag，或包版本漂移 | 锁定 `GIT_TAG`/版本号；缓存依赖或使用锁文件；必要时 vendoring |
| 本地开了 ASan 一切正常，CI 同时开 ASan 和 TSan 却报冲突 | 两套 sanitizer 运行时不能同时链接 | 分开构建与运行：ASan/UBSan 一个 job，TSan 单独 job；用 presets 固化 |
| 测试在 Debug 下通过，Release 下结果不同 | 未定义行为被优化放大、`assert` 在 `NDEBUG` 下失效、数据竞争 | 用 UBSan/TSan 抓 UB 与竞争；不要用 `assert` 做副作用；Release 也跑测试 |
| benchmark 显示“优化后快了 10 倍”，上线却没变化 | Debug 构建、计时区间过短、未 `DoNotOptimize`、数据全在缓存 | Release；`DoNotOptimize`/`ClobberMemory`；足够大的数据与迭代；看中位数与方差 |
| clang-tidy 不生效或报“找不到编译数据库” | 未设置 `CMAKE_EXPORT_COMPILE_COMMANDS`，或构建目录不匹配 | 打开该选项，用 `-p build/debug` 指向含 `compile_commands.json` 的目录 |
| 为了消警告到处 `static_cast`，bug 仍在 | 用强转掩盖符号/窄化问题，而非修正值域与类型 | 先理解警告来源；改用正确类型、显式检查范围；`-Werror` 配合基线治理 |
| 火焰图里找不到“等待锁/I/O”的时间 | 采样只统计 on-CPU 栈，阻塞时间不可见 | 结合 `perf sched`、延迟跟踪、eBPF off-CPU 分析；先排除锁与 I/O 瓶颈 |
| Valgrind 报 `still reachable` 就认定内存泄漏 | 把进程退出前仍持有的全局缓存当泄漏 | 区分 `definitely lost` 与 `still reachable`；关注增长趋势与实际业务语义 |
| 只在本机跑过一次 sanitizer 就认为“没问题” | sanitizer 只覆盖实际执行到的路径；并发错误有概率性 | 用单元测试、压力测试与随机化输入扩大覆盖面；ASan 与 TSan 分构建长期跑 |
| `perf stat` 报 `perf_event_open` 权限不足 | `kernel.perf_event_paranoid` 限制，或容器没有 `CAP_PERFMON` | 在受控环境调整 `perf_event_paranoid`（需管理员）；容器加权限；或改用 benchmark/应用内计时做相对比较 |
| 照抄 preset 后 `cmake --preset` 报找不到生成器/预设 | 本机没装 Ninja，或 CMake 版本低于 3.19/3.20，或 preset 文件不在源码根 | 安装 Ninja 或删掉 `generator` 字段；用 `cmake --list-presets` 检查；确认 CMake 版本与 `CMakePresets.json` 位置 |
| ASan 构建在 CI 里被杀或内存不足 | ASan 的影子/红区/quarantine 放大内存，构建并发高 | 降低构建并发；`ASAN_OPTIONS=quarantine_size_mb=...` 调整；给 CI 更大内存；不要关掉检查换通过 |
| 测试二进制单独跑没问题，`ctest` 下超时 | 测试里有阻塞等待、死锁或需要外部服务 | 给测试设 `TIMEOUT` 属性；把集成测试与单测分开；用 `ctest -V` 看卡在哪个用例 |

### 排错命令与定位步骤

1. **定位构建/依赖问题**：先看 CMake 配置日志与 presets；`compile_commands.json` 决定 clang-tidy 能否工作；目标属性用 `--verbose` 看真实命令行。不要用“删 build 重来”代替诊断（可以试，但要知道是哪一步坏了）。

```bash
cmake --list-presets
cmake --preset debug-asan
cmake --build --preset debug-asan --verbose 2>&1 | tail -40
# 查看实际编译/链接命令（或打开 build/debug-asan/compile_commands.json）
cmake --build --preset debug-asan --target demo --verbose
```

2. **让 Sanitizer 在 CI 里“响亮地失败”**：ASan/UBSan 用 `halt_on_error=1`，UBSan 再加 `-fno-sanitize-recover=all`；TSan 用 `halt_on_error=1`；准备一份带符号的构建，报告里才能看到源码行与变量名。不要在 Sanitizer 构建下跑 benchmark 计时。

```bash
ASAN_OPTIONS=detect_leaks=1:halt_on_error=1 ./build/debug-asan/demo
UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1 ./build/debug-asan/demo
TSAN_OPTIONS=halt_on_error=1 ./build/tsan/test_thread_pool
```

3. **崩溃与卡死现场**：先在复现环境打开 core dump，拿到 core 后用匹配的二进制与调试符号分析；卡死则看所有线程栈与锁；`terminate` 先看栈顶是否 `std::thread::~thread`。生产环境 attach gdb 会暂停进程，优先在流量低谷或复现环境做。

```bash
ulimit -c unlimited
gdb -batch -ex 'bt full' -ex 'info threads' ./build/release/demo core
gdb -batch -ex 'thread apply all bt' -p "$(pgrep -n demo)" 2>/dev/null | head -80
```

4. **测试与回归**：用 `ctest --output-on-failure` 看失败用例；`-R` 过滤、`--rerun-failed` 重跑；benchmark 用 `--benchmark_repetitions=5 --benchmark_min_time=0.2s`，把结果与基线对比；性能回归要看同一机器、同一 flags。

```bash
ctest --test-dir build/debug-asan --output-on-failure
ctest --test-dir build/tsan -R thread_pool --output-on-failure
./build/release/bench_submit
./build/release/demo
```

5. **性能热点与微架构指标**：先 `perf stat` 判断计算/访存/分支方向，再 `perf record -g` 看热点；需要调用栈时加 `--call-graph dwarf` 或编译时保留帧指针；火焰图转出后看宽平台与高尖峰。若 `perf` 受限，用 benchmark 的分组对比与代码计时兜底，但要在结论里注明环境限制。

```bash
perf stat -e cycles,instructions,cache-references,cache-misses,branches,branch-misses ./build/release/bench_submit
perf record -g -F 99 -- ./build/release/bench_submit
perf report --stdio --no-children | head -40
# 生成火焰图（需 FlameGraph 脚本）：
# perf script | ./stackcollapse-perf.pl | ./flamegraph.pl > flame.svg
```

### 工程实践建议

- **把工具链固化进项目**：`CMakePresets.json` 固定 Debug/ASan/TSan/Release；`compile_commands.json` 给 clang-tidy/IDE；`.clang-format`/`.clang-tidy` 进仓库；新人 clone 后一条命令能构建、测试、跑 sanitizer。
- **分层设置检查**：格式 → 警告 → clang-tidy → 单测 → ASan/UBSan → TSan → benchmark；每一层都要能在 CI 中独立失败；老项目先基线再收紧，避免“一天修 500 个警告”的疲劳战。
- **Sanitizer 构建要固定且分开**：`asan-ubsan`、`tsan` 两个独立 job；固定编译器版本与 flags；出错时保留完整日志与复现命令；不要用 sanitizer 构建做性能测试。
- **测试覆盖风险而非行数**：边界、异常、并发、关停、资源释放、错误输入；并发测试加 `TIMEOUT`，TSan 多轮运行；用覆盖率找“完全没测到”的模块，而不是追求 100%。
- **性能结论可复现**：记录硬件、编译器、flags、数据规模、查询分布与重复次数；benchmark 与 perf 互相印证；优化前后用同一套数据与脚本；把回归阈值放进 CI，但阈值要留出机器噪声。
- **线上可观测性**：带符号构建、core dump、结构化日志、关键指标（线程数、队列长度、锁等待、分配次数、P99）；工具只能分析你留下的现场。
- **不要为工具而工具**：小项目先把 CMake + 单测 + ASan 跑通；复杂项目再上 TSan、benchmark、perf 与 CI 矩阵；每引入一个工具都要回答“它拦住哪类问题、谁维护、失败后怎么办”。

## 项目实战：带测试与 Sanitizer 的迷你线程池

**目标（约 60–90 分钟，可拆成两次）**：把第 7 章的线程池整理成一个可以交付的小工程：CMake target-based 构建、C++20、CTest 测试、ASan/UBSan 与 TSan 两套构建、一个冒烟基准、GitHub Actions CI，以及明确的验收标准。完成后你得到的不是“示例片段”，而是一个能离线构建、能自动验证、能定位并发问题的项目骨架。

**项目结构**：

```text
mini-threadpool/
├── CMakeLists.txt              # 库、demo、测试、基准 + 警告选项
├── CMakePresets.json           # debug-asan / tsan / release 三套配置
├── include/mini/thread_pool.hpp
├── src/thread_pool.cpp
├── apps/demo.cpp
├── tests/test_thread_pool.cpp  # 轻量断言 + CTest，无外部依赖
├── bench/bench_submit.cpp      # 冒烟基准：吞吐与校验和
├── .clang-format               # BasedOnStyle: Google（沿用前文）
├── .clang-tidy                 # 第 2 节的检查集（沿用前文）
└── .github/workflows/ci.yml    # ASan/UBSan、TSan、Release 三个 job
```

设计上有三个明确取舍：第一，测试不依赖 GoogleTest，用 CTest 直接跑一个带断言的自研测试程序，保证离线/内网也能构建；第二，线程池用 `std::thread` + 条件变量 + 停止标志，而不是 `std::jthread`，目的是让关停协议显式可见（第 7 章已经用过 jthread，这里换成更“手工”的写法，便于理解 `join` 与排空）；第三，基准是“冒烟基准”而非严谨微基准，用来验证吞吐趋势与结果校验，严谨比较请换 Google Benchmark（见第 5 节）。真实项目可按团队规范换测试框架与基准工具，但“测试 + Sanitizer + CI + 验收”的结构不变。

**关键代码 1：公开头文件**。`submit` 用 `std::packaged_task` 把返回值与异常装进 `std::future`；任务队列用 `std::function<void()>`，使任意可调用对象（包括 move-only 仿函数）都能入队；`shutdown()` 用 `std::call_once` 保证幂等，支持并发调用关停。

```cpp
// include/mini/thread_pool.hpp
#pragma once

#include <condition_variable>
#include <cstddef>
#include <functional>
#include <future>
#include <memory>
#include <mutex>
#include <queue>
#include <stdexcept>
#include <thread>
#include <type_traits>
#include <utility>
#include <vector>

namespace mini {

class ThreadPool {
public:
    explicit ThreadPool(std::size_t threads = std::thread::hardware_concurrency());
    ~ThreadPool();

    ThreadPool(const ThreadPool&) = delete;
    ThreadPool& operator=(const ThreadPool&) = delete;
    ThreadPool(ThreadPool&&) = delete;
    ThreadPool& operator=(ThreadPool&&) = delete;

    // 提交任务；若池已关闭，抛 std::runtime_error
    template <class F, class... Args>
    auto submit(F&& f, Args&&... args)
        -> std::future<std::invoke_result_t<F, Args...>>;

    std::size_t pending() const;        // 当前排队任务数（近似值）
    std::size_t worker_count() const;   // 当前 worker 线程数
    void shutdown();                    // 幂等：排空已入队任务后 join 所有 worker

private:
    void worker_loop();

    mutable std::mutex m_;
    std::condition_variable cv_;
    std::queue<std::function<void()>> tasks_;
    std::vector<std::thread> workers_;
    std::once_flag shutdown_once_;
    bool stopping_ = false;
};

template <class F, class... Args>
auto ThreadPool::submit(F&& f, Args&&... args)
    -> std::future<std::invoke_result_t<F, Args...>> {
    using R = std::invoke_result_t<F, Args...>;
    auto task = std::make_shared<std::packaged_task<R()>>(
        [f = std::forward<F>(f),
         ...args = std::forward<Args>(args)]() mutable -> R {
            return std::invoke(std::move(f), std::move(args)...);
        });
    std::future<R> fut = task->get_future();
    {
        std::lock_guard<std::mutex> lk(m_);
        if (stopping_) throw std::runtime_error("submit on stopped ThreadPool");
        tasks_.push([task] { (*task)(); });
    }
    cv_.notify_one();
    return fut;
}

}  // namespace mini
```

**关键代码 2：实现**。构造时创建 worker，若中途抛异常则先关停已创建的线程再向上抛；worker 在“停止且队列为空”时退出，从而保证 `shutdown()` 排空已提交任务；`shutdown()` 先置标志、`notify_all`，再 join，最后在锁内清空 `workers_`，与 `worker_count()` 的读取保持同步。**约定**：不得在池内任务里调用 `shutdown()` 或析构线程池（那会 join 自己）；析构期间不得并发 `submit`。

```cpp
// src/thread_pool.cpp
#include "mini/thread_pool.hpp"

namespace mini {

ThreadPool::ThreadPool(std::size_t threads) {
    if (threads == 0) threads = 1;
    workers_.reserve(threads);
    try {
        for (std::size_t i = 0; i < threads; ++i)
            workers_.emplace_back([this] { worker_loop(); });
    } catch (...) {
        shutdown();          // 已有线程先关停，避免析构时 terminate
        throw;
    }
}

ThreadPool::~ThreadPool() { shutdown(); }

std::size_t ThreadPool::pending() const {
    std::lock_guard<std::mutex> lk(m_);
    return tasks_.size();
}

std::size_t ThreadPool::worker_count() const {
    std::lock_guard<std::mutex> lk(m_);
    return workers_.size();
}

void ThreadPool::shutdown() {
    std::call_once(shutdown_once_, [this] {
        {
            std::lock_guard<std::mutex> lk(m_);
            stopping_ = true;
        }
        cv_.notify_all();
        for (auto& t : workers_) {
            if (t.joinable()) t.join();
        }
        {
            std::lock_guard<std::mutex> lk(m_);
            workers_.clear();
        }
    });
}

void ThreadPool::worker_loop() {
    for (;;) {
        std::function<void()> task;
        {
            std::unique_lock<std::mutex> lk(m_);
            cv_.wait(lk, [this] { return stopping_ || !tasks_.empty(); });
            if (tasks_.empty()) return;      // stopping_ 且队列已排空
            task = std::move(tasks_.front());
            tasks_.pop();
        }
        task();
    }
}

}  // namespace mini
```

**关键代码 3：构建脚本**。`project_warnings` 是一个 `INTERFACE` 目标，集中跨编译器的警告选项；库以 `PUBLIC` 暴露头文件与 `Threads::Threads`，demo/tests/bench 各自链接。测试用 `add_test` 并设置 `TIMEOUT 20`——若并发测试死锁，CTest 会杀掉而不是挂住 CI。

```cmake
cmake_minimum_required(VERSION 3.20)
project(mini_threadpool LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(MINI_POOL_BUILD_TESTS "Build tests" ON)
option(MINI_POOL_BUILD_BENCH "Build benchmark" ON)

find_package(Threads REQUIRED)

# 警告选项集中在一个 INTERFACE 目标里，按需链接，避免全局污染
add_library(project_warnings INTERFACE)
target_compile_options(project_warnings INTERFACE
  $<$<CXX_COMPILER_ID:MSVC>:/W4>
  $<$<CXX_COMPILER_ID:MSVC>:/permissive->
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wextra>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wpedantic>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wconversion>
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wshadow>)

add_library(mini_pool src/thread_pool.cpp)
target_include_directories(mini_pool PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_link_libraries(mini_pool PUBLIC Threads::Threads)
target_link_libraries(mini_pool PRIVATE project_warnings)

add_executable(demo apps/demo.cpp)
target_link_libraries(demo PRIVATE mini_pool project_warnings)

if(MINI_POOL_BUILD_TESTS)
  enable_testing()
  add_executable(test_thread_pool tests/test_thread_pool.cpp)
  target_link_libraries(test_thread_pool PRIVATE mini_pool project_warnings)
  add_test(NAME thread_pool COMMAND test_thread_pool)
  set_tests_properties(thread_pool PROPERTIES TIMEOUT 20)
endif()

if(MINI_POOL_BUILD_BENCH)
  add_executable(bench_submit bench/bench_submit.cpp)
  target_link_libraries(bench_submit PRIVATE mini_pool project_warnings)
endif()
```

**关键代码 4：演示程序与测试**。demo 提交 16 个平方任务并求和；测试覆盖返回值、批量任务、异常传播、并行度、关停排空、排队计数与并发提交七类场景。并行度测试用 `std::latch` 强迫两个任务同时运行——如果线程池实际只有一个 worker，该测试会死锁，由 CTest 的 20 秒超时兜底，这也是“测试要能失败”的例子。

```cpp
// apps/demo.cpp
#include <iostream>
#include <vector>
#include "mini/thread_pool.hpp"

int main() {
    mini::ThreadPool pool(4);
    std::vector<std::future<long long>> results;
    for (int i = 1; i <= 16; ++i)
        results.push_back(pool.submit([i] { return 1LL * i * i; }));
    long long sum = 0;
    for (auto& f : results) sum += f.get();
    std::cout << "workers=" << pool.worker_count()
              << " sum=" << sum << '\n';
}
```

```cpp
// tests/test_thread_pool.cpp
#include <atomic>
#include <chrono>
#include <cstddef>
#include <future>
#include <iostream>
#include <latch>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#include "mini/thread_pool.hpp"

namespace {
int failures = 0;

#define CHECK(cond)                                                          \
    do {                                                                     \
        if (!(cond)) {                                                       \
            std::cerr << "FAIL " << __FILE__ << ':' << __LINE__ << ": "      \
                      << #cond << '\n';                                      \
            ++failures;                                                      \
        }                                                                    \
    } while (false)

void test_submit_returns_value() {
    mini::ThreadPool pool(2);
    CHECK(pool.submit([](int a, int b) { return a + b; }, 2, 3).get() == 5);
}

void test_many_tasks() {
    mini::ThreadPool pool(4);
    std::vector<std::future<long long>> futures;
    futures.reserve(1000);
    for (int i = 1; i <= 1000; ++i)
        futures.emplace_back(pool.submit([i] { return 1LL * i * i; }));
    long long sum = 0;
    for (auto& f : futures) sum += f.get();
    long long expected = 0;
    for (int i = 1; i <= 1000; ++i) expected += 1LL * i * i;
    CHECK(sum == expected);
}

void test_exception_propagates() {
    mini::ThreadPool pool(1);
    auto bad = pool.submit([]() -> int { throw std::runtime_error("boom"); });
    bool caught = false;
    try {
        (void)bad.get();
    } catch (const std::runtime_error& e) {
        caught = (std::string(e.what()) == "boom");
    }
    CHECK(caught);
    CHECK(pool.submit([] { return 7; }).get() == 7);   // 池仍可继续服务
}

void test_worker_parallelism() {
    mini::ThreadPool pool(2);
    std::latch both{2};
    auto a = pool.submit([&both] {
        both.count_down();
        both.wait();
        return 1;
    });
    auto b = pool.submit([&both] {
        both.count_down();
        both.wait();
        return 2;
    });
    CHECK(a.get() + b.get() == 3);
}

void test_drain_on_shutdown() {
    mini::ThreadPool pool(2);
    std::atomic<int> done{0};
    constexpr int N = 100;
    for (int i = 0; i < N; ++i)
        (void)pool.submit([&done] {
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
            done.fetch_add(1, std::memory_order_relaxed);
        });
    pool.shutdown();                                   // 应排空已入队任务
    CHECK(done.load() == N);
    CHECK(pool.worker_count() == 0);
    bool rejected = false;
    try {
        (void)pool.submit([] { return 1; });
    } catch (const std::runtime_error&) {
        rejected = true;
    }
    CHECK(rejected);                                   // 关停后拒绝新任务
}

void test_pending_tracks_queue() {
    mini::ThreadPool pool(1);
    std::latch started{1};
    std::latch release{1};
    auto f1 = pool.submit([&] {
        started.count_down();
        release.wait();
        return 1;
    });
    started.wait();                                    // 此时 f1 正在运行
    auto f2 = pool.submit([] { return 2; });
    auto f3 = pool.submit([] { return 3; });
    CHECK(pool.pending() == std::size_t{2});           // 两个任务在排队
    release.count_down();
    CHECK(f1.get() + f2.get() + f3.get() == 6);
}

void test_concurrent_submit() {
    mini::ThreadPool pool(4);
    std::atomic<long long> total{0};
    std::vector<std::thread> producers;
    for (int p = 0; p < 4; ++p) {
        producers.emplace_back([&pool, &total] {
            long long local = 0;
            for (int i = 0; i < 200; ++i)
                local += pool.submit([i] { return static_cast<long long>(i); }).get();
            total.fetch_add(local);
        });
    }
    for (auto& t : producers) t.join();
    const long long expected = 4LL * 19900;            // 4 × (0+1+...+199)
    CHECK(total.load() == expected);
}

void run(const char* name, void (*fn)()) {
    const int before = failures;
    fn();
    std::cout << (failures == before ? "[ OK ] " : "[FAIL] ") << name << '\n';
}

}  // namespace

int main() {
    run("submit_returns_value", test_submit_returns_value);
    run("many_tasks", test_many_tasks);
    run("exception_propagates", test_exception_propagates);
    run("worker_parallelism", test_worker_parallelism);
    run("drain_on_shutdown", test_drain_on_shutdown);
    run("pending_tracks_queue", test_pending_tracks_queue);
    run("concurrent_submit", test_concurrent_submit);
    if (failures != 0) {
        std::cerr << failures << " check(s) failed\n";
        return 1;
    }
    std::cout << "all tests passed\n";
    return 0;
}
```

**关键代码 5：preset、冒烟基准与 CI**。presets 固化三套构建；`debug-asan` 加 `-O1` 让报告更可读，`tsan` 用 `Debug` 加 `-O1`（不要用 `RelWithDebInfo`，否则构建类型自带的 `-O2` 会覆盖 `-O1`、降低报告精度）；`release` 用于 benchmark 与性能冒烟。`bench_submit` 提交 10 万个任务并校验和，用来观察吞吐趋势与发现“大规模提交下的崩溃/死锁”，不追求微基准精度。

```json
{
  "version": 2,
  "configurePresets": [
    {
      "name": "debug-asan",
      "generator": "Ninja",
      "binaryDir": "${sourceDir}/build/debug-asan",
      "cacheVariables": {
        "CMAKE_BUILD_TYPE": "Debug",
        "CMAKE_CXX_FLAGS": "-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer"
      }
    },
    {
      "name": "tsan",
      "generator": "Ninja",
      "binaryDir": "${sourceDir}/build/tsan",
      "cacheVariables": {
        "CMAKE_BUILD_TYPE": "Debug",
        "CMAKE_CXX_FLAGS": "-O1 -g -fsanitize=thread -fno-omit-frame-pointer"
      }
    },
    {
      "name": "release",
      "generator": "Ninja",
      "binaryDir": "${sourceDir}/build/release",
      "cacheVariables": { "CMAKE_BUILD_TYPE": "Release" }
    }
  ],
  "buildPresets": [
    { "name": "debug-asan", "configurePreset": "debug-asan" },
    { "name": "tsan", "configurePreset": "tsan" },
    { "name": "release", "configurePreset": "release" }
  ]
}
```

```cpp
// bench/bench_submit.cpp
#include <chrono>
#include <cstddef>
#include <iostream>
#include <vector>
#include "mini/thread_pool.hpp"

int main() {
    constexpr std::size_t N = 100000;
    mini::ThreadPool pool(4);
    auto t0 = std::chrono::steady_clock::now();
    std::vector<std::future<int>> futures;
    futures.reserve(N);
    for (std::size_t i = 0; i < N; ++i)
        futures.push_back(pool.submit([i] { return static_cast<int>(i & 0xFFU); }));
    long long sum = 0;
    for (auto& f : futures) sum += f.get();
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::cout << "tasks=" << N << " sum=" << sum << " ms=" << ms << '\n';
}
```

```yaml
name: ci
on: [push, pull_request]
jobs:
  asan-ubsan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Configure (ASan + UBSan)
        run: cmake --preset debug-asan
      - name: Build
        run: cmake --build --preset debug-asan
      - name: Test
        run: ctest --test-dir build/debug-asan --output-on-failure
  tsan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Configure (TSan)
        run: cmake --preset tsan
      - name: Build
        run: cmake --build --preset tsan
      - name: Test under TSan
        run: |
          ctest --test-dir build/tsan --output-on-failure
          for i in $(seq 1 20); do ./build/tsan/test_thread_pool > /dev/null || exit 1; done
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Configure (Release)
        run: cmake --preset release
      - name: Build
        run: cmake --build --preset release
      - name: Test
        run: ctest --test-dir build/release --output-on-failure
      - name: Benchmark smoke
        run: ./build/release/bench_submit
```

**运行方式**：

```bash
# 1) ASan + UBSan：功能与内存/UB 检查
cmake --preset debug-asan
cmake --build --preset debug-asan
ctest --test-dir build/debug-asan --output-on-failure
./build/debug-asan/demo

# 2) TSan：并发正确性，多跑几轮
cmake --preset tsan
cmake --build --preset tsan
./build/tsan/test_thread_pool
for i in $(seq 1 20); do ./build/tsan/test_thread_pool >/dev/null || { echo "fail at $i"; break; }; done

# 3) Release：基准与性能冒烟
cmake --preset release
cmake --build --preset release
./build/release/test_thread_pool
./build/release/bench_submit

# 4) 可选静态检查（需要 clang-tidy 与 compile_commands.json）
clang-tidy -p build/release src/thread_pool.cpp
clang-format --dry-run --Werror include/mini/thread_pool.hpp src/thread_pool.cpp
```

若机器没有 Ninja，去掉 presets 里的 `generator` 字段，或直接用等价的 `cmake -S . -B build/debug-asan -DCMAKE_BUILD_TYPE=Debug -DCMAKE_CXX_FLAGS="-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer"`。

**预期输出**（耗时与地址随机器变化；测试结果确定）：

```text
# demo
workers=4 sum=1496

# test_thread_pool（在 ASan、TSan、Release 下结果一致）
[ OK ] submit_returns_value
[ OK ] many_tasks
[ OK ] exception_propagates
[ OK ] worker_parallelism
[ OK ] drain_on_shutdown
[ OK ] pending_tracks_queue
[ OK ] concurrent_submit
all tests passed

# ctest（以 debug-asan 为例）
Test project .../build/debug-asan
    Start 1: thread_pool
1/1 Test #1: thread_pool .........................   Passed    0.05 sec
100% tests passed, 0 tests failed out of 1

# bench_submit（Release，ms 随机器变化；sum 确定）
tasks=100000 sum=12742320 ms=...
```

`sum=1496` 是 1 到 16 的平方和；`sum=12742320` 是 10 万个 `i & 0xFF` 的和（每 256 个一整轮，共 390 整轮加 160 个余数）。TSan 的 20 轮循环应全部静默；若报告 `data race`，优先检查 `stopping_`、`tasks_`、`workers_` 是否都在锁内访问，以及 `shutdown()` 与 `submit()` 是否被并发调用。

**验收标准**：

- [ ] 三套 preset 均能配置并构建成功，`-Wall -Wextra -Wpedantic -Wconversion -Wshadow` 零警告；`compile_commands.json` 生成。
- [ ] ASan/UBSan 下 `ctest` 通过且无 `ERROR: AddressSanitizer` / `runtime error` 报告；TSan 下 20 轮全部通过且无 `WARNING: ThreadSanitizer`；Release 下测试同样通过。
- [ ] demo 输出 `workers=4 sum=1496`；测试输出 7 行 `[ OK ]` 与 `all tests passed`；bench 输出 `tasks=100000 sum=12742320` 与耗时的毫秒数。
- [ ] 代码结构清晰：`submit` 在头文件模板、`worker_loop`/`shutdown` 在 `.cpp`；`include` 目录以 `PUBLIC` 暴露、警告以 `PRIVATE` 传播；`project_warnings` 只链接到自己的 target。
- [ ] 测试覆盖：返回值、异常传播、并行度（latch）、关停排空与拒绝新任务、排队计数、并发提交；`TIMEOUT 20` 生效。
- [ ] 能解释：为什么 `shutdown()` 要先置标志再 `notify_all` 再 join；为什么 worker 要在“停止且队列为空”时才退出；为什么关停后 `submit` 抛异常；为什么不能在 worker 内调用 `shutdown()`；为什么 TSan 与 ASan 分构建。
- [ ] 能说出至少一个已知限制与改进（如：无界队列可能导致内存膨胀；`shutdown()` 期间不等待正在执行任务的返回值；任务内异常已由 `packaged_task` 捕获；`worker_count()` 在关闭后为 0 等）。

**可选扩展**：

- 把任务队列换成第 7 章的有界阻塞队列，加入 `submit` 阻塞或拒绝策略；增加 `pending()` 上限与背压测试。
- 增加 `try_submit`（队列满立即失败）与 `submit_after`/超时等待；用 `std::chrono` 写尾延迟测试。
- 改用 `std::jthread` + `stop_token` 做 worker，比较析构与取消语义；或保留 `std::thread` 但加 `std::stop_source` 做协作停止。
- 把测试迁移到 GoogleTest，用 `TEST`/`TEST_P` 参数化不同线程数与任务数；接入 CTest 的 `gtest_discover_tests`，体验与自研 harness 的差异。
- 用 Google Benchmark 重写基准，加入 `DoNotOptimize` 与重复统计；对比“提交 10 万个小任务”和“每任务批量处理 100 个元素”的吞吐，理解任务粒度与调度开销。
- 做一次真实的性能诊断：用 `perf stat -e context-switches,...` 对比 1、2、4、8 个 worker 的吞吐与上下文切换，用 `perf record` 看热点，写下结论与适用规模。

## 本章小结

- CMake 的现代用法是 target-based：`PUBLIC`/`PRIVATE`/`INTERFACE` 精确传播头文件、选项与依赖；生成器表达式处理编译器差异；`FetchContent`/`find_package` 管理第三方依赖，务必锁定版本；`compile_commands.json` 与 presets 让工具链可复现。
- 警告是第一道免费测试：`-Wall -Wextra -Wpedantic -Wconversion -Wshadow` 与 `/W4` 覆盖常见缺陷，CI 用 `-Werror` 固化但要有基线；clang-tidy 管语义缺陷，clang-format 管风格，抑制要精确到检查项并写理由。
- ASan 用影子内存与红区抓越界、UAF、重复释放与泄漏；UBSan 抓有符号溢出等未定义行为；TSan 抓数据竞争与锁序问题。三者都需要 `-g`、合理优化级别与真实测试覆盖，且 ASan/TSan 不能同链接。Valgrind memcheck 无需重编，擅长未初始化读，但慢 10–30 倍且对栈越界不敏感；与 ASan 互补，适合 nightly 或可疑问题复现。
- GoogleTest 用 `TEST`/`TEST_F` 与 `EXPECT_*` 固定行为契约，CTest 统一调度；Google Benchmark 要在 Release 下用 `DoNotOptimize`、足够的数据量与重复次数，关注相对回归而非单次绝对数值。
- `perf stat` 看 IPC、缓存与分支指标，`perf record` + 火焰图看 on-CPU 热点；火焰图宽度是采样占比，锁等待与 I/O 需额外工具；线上问题依赖带符号构建、core dump 与可复现环境。
- 工程闭环比追逐新特性更重要：格式 → 静态检查 → 警告 → 单测 → Sanitizer → 基准 → CI，每一步都能独立失败；本项目实战把这条链落成了一个可运行、可验收、可扩展的小工程。

## 动手练习与思考题

**练习 1（CMake 重构）**：下面的旧配置把路径与警告写成了全局设置，导致测试也继承了库的内部选项。请改成 target-based 写法，并说明 `PUBLIC`、`PRIVATE`、`INTERFACE` 各自的用途：

```cmake
include_directories(include third_party/foo/include)
link_libraries(foo)
add_compile_options(-Wall -Wextra -Werror)
add_executable(app src/main.cpp src/calc.cpp)
add_executable(tests tests/test.cpp src/calc.cpp)
```

<details>
<summary>参考答案与解题思路</summary>

应把库逻辑抽成 target，让公共头文件与依赖通过 `PUBLIC` 传播，内部警告用 `PRIVATE`，并把第三方库链接到真正需要的 target：

```cmake
add_library(calc src/calc.cpp)
target_include_directories(calc PUBLIC include)
target_compile_options(calc PRIVATE -Wall -Wextra -Werror)
target_link_libraries(calc PUBLIC foo)          # 若 foo 只在 .cpp 内部使用，可用 PRIVATE

add_executable(app src/main.cpp)
target_link_libraries(app PRIVATE calc)

enable_testing()
add_executable(tests tests/test.cpp)
target_link_libraries(tests PRIVATE calc GTest::gtest_main)
```

`PUBLIC` 表示“我自己编译需要，使用者也需要”（如公共头文件目录、公共依赖）；`PRIVATE` 表示“只有我自己需要”（如内部警告选项、只在 `.cpp` 中使用的依赖）；`INTERFACE` 表示“我不编译，但使用者需要”（header-only 库、纯接口目标，例如本项目里的 `project_warnings`）。注意全局 `-Werror` 不应影响三方库；若 `foo` 是 IMPORTED target，可用 `SYSTEM` 包含目录降低其警告。测试通过链接 `calc` 自动获得 `include` 路径，无需重复写 `include_directories`。思路要点：**把“编译需求”挂在产生它的 target 上，让依赖关系自动传播。**

</details>

**练习 2（读 ASan 报告）**：下面的程序在 ASan 下报错，请根据报告片段指出错误类型、出错位置与根因，并给出两种修复：

```cpp
#include <iostream>

int main() {
    int* p = new int[4]{1, 2, 3, 4};
    delete[] p;
    std::cout << p[0] << '\n';
}
```

```text
==6120==ERROR: AddressSanitizer: heap-use-after-free on address 0x602000000010 at pc 0x… bp 0x… sp 0x…
READ of size 4 at 0x602000000010 thread T0
    #0 0x… in main use_after_free.cpp:6
freed by thread T0 here:
    #0 0x… in operator delete[](void*)
    #1 0x… in main use_after_free.cpp:5
0x602000000010 is located 0 bytes inside of 16-byte region [0x602000000010,0x602000000020)
```

<details>
<summary>参考答案与解题思路</summary>

错误类型是 `heap-use-after-free`：第 5 行 `delete[] p` 释放了 16 字节的数组，第 6 行仍读取 `p[0]`，ASan 在第一次读时命中 `0xfd`（已释放）影子值并报错。报告里 `READ of size 4`、`freed by thread T0` 与 `use_after_free.cpp:5` 分别指出访问类型、释放者与释放位置；`16-byte region` 对应 4 × 4 字节。

修复一：不要让访问发生在释放之后——把输出移到 `delete[]` 之前，或先保存值：

```cpp
auto* p = new int[4]{1, 2, 3, 4};
int first = p[0];
delete[] p;
std::cout << first << '\n';
```

修复二：用 RAII 容器/智能指针管理生命周期，如 `std::vector<int> v{1,2,3,4}; std::cout << v[0] << '\n';` 或 `auto p = std::make_unique<int[]>(4);`，从根源上消除手动释放。`delete[]` 后把指针置空（`p = nullptr`）只能防止“再次 delete”，不能防止“解引用空指针前先读到旧值”；ASan 的 `-fsanitize=address` 与 UBSan 联用可同时覆盖这两类错误。若误用 `delete` 释放 `new[]`，ASan 还会报 `alloc-dealloc-mismatch`。思路要点：**先读“错误类型 + 访问/释放栈”，再改所有权设计；不要只把 `delete` 往后挪一行。**

</details>

**练习 3（警告与静态检查）**：下面代码在 `-Wall -Wextra -Wconversion -Wshadow` 下会报哪些问题？逐条说明根因并修正；再写出对应的 clang-tidy 检查名：

```cpp
#include <iostream>
#include <vector>

int sum(const std::vector<int>& v) {
    int total = 0;
    for (int i = 0; i < v.size(); ++i) total += v[i];
    return total;
}

int main() {
    std::vector<int> data{1, 2, 3};
    int total = sum(data);
    double ratio = total / 2;       // 期望 3.0，实际得到 3
    std::cout << total << ' ' << ratio << '\n';
}
```

<details>
<summary>参考答案与解题思路</summary>

第一处：`int i` 与 `v.size()`（`std::size_t`，无符号）比较，触发 `-Wsign-compare`；当 `v.size()` 很大时 `int` 还会溢出。修正为 `std::size_t i = 0`，或使用范围 for `for (int x : v) total += x;`（C++23 也可用 `std::ranges::fold_left`）。第二处：`total / 2` 是整数除法，`3 / 2 = 1`，再转成 `double` 得到 `1.0`；这不是编译警告能发现的逻辑错误（`int` 到 `double` 是拓宽转换，`-Wconversion` 不会报），但 clang-tidy 的 `bugprone-integer-division` 可以提示。修正为 `double ratio = total / 2.0;` 或 `static_cast<double>(total) / 2;`。第三处（可选）：`int total` 与 `int x` 在大量数据下可能溢出，考虑 `long long` 或用 `std::accumulate(v.begin(), v.end(), 0LL)`。此外变量 `total` 在 `sum` 与 `main` 中同名但不构成 `-Wshadow`（不同作用域）；若在 `sum` 内再声明外层同名变量才会触发。

clang-tidy 相关检查：`bugprone-integer-division`（整数除法）、`bugprone-narrowing-conversions`（窄化）、`modernize-loop-convert`（改成范围 for）、`performance-*`（不必要的拷贝）。修复后：`for (int x : v) total += x;` 与 `double ratio = total / 2.0;`。关键是让类型匹配并显式表达意图，而不是用强转压掉警告。思路要点：**编译器警告抓“类型与形式”，clang-tidy 抓“语义模式”，逻辑错误还要靠测试与断言。**

</details>

**练习 4（基准与剖析设计）**：需要比较“100 万条 `id -> value` 的查找”中 `std::unordered_map`、`std::map` 与排序 `std::vector<std::pair<int,int>>` + `lower_bound` 的性能。请列出至少三处会导致 benchmark 结果失真的设计问题，并给出改进方案；再说明如果火焰图显示 70% 时间在 `std::map` 的节点访问上，你会如何验证与优化。

<details>
<summary>参考答案与解题思路</summary>

失真问题与改进：1）在 Debug 构建下跑，`std::map` 的指针追逐与 `unordered_map` 的哈希都被调试检查拖慢——必须在 Release `-O2`/`-O3` 下测，并记录编译器与 flags；2）只测“构建一次、查一次”或在循环里重建容器——应把构建与查找分开计时，查找循环足够长（例如 100 万次随机查询），用 `DoNotOptimize` 防优化；3）数据量太小或查询集中在少量键，数据全在缓存里、无法反映真实内存压力——应使用 100 万条真实规模的键，随机打乱查询顺序，并考虑热/冷缓存两种情形；4）只跑一次或迭代次数太少，受调度/频率波动影响——使用 `--benchmark_repetitions=5`、看中位数与离散度，固定 CPU 频率、关闭后台任务；5）未给 `unordered_map` `reserve`、未设 `max_load_factor`，导致 rehash 混入构建时间——构建前 `reserve(N)`，并单独报告构建时间；6）查询结果未被使用而被编译器消除——用 `DoNotOptimize`/`ClobberMemory` 或累加校验和并输出。另外要避免把“首次访问页错误”算进查找时间，可先预热。

火焰图显示 70% 在 `map` 节点访问，说明随机指针追逐与缓存未命中是主因。验证方法：用 `perf stat` 对比 `cache-misses`、`instructions`、IPC；用 `perf record -g` 确认热点栈；在相同查询集下比较排序 vector + `lower_bound` 的查找时间与内存占用（约 8 MB 对约 40 MB+），并测构建/更新成本。若读多写少，排序 vector 往往显著更快；若需频繁插入，可考虑批量重建、`std::flat_map`（C++23）、或哈希表配合良好哈希与 `reserve`。优化后重新跑同一 benchmark 与 perf，确认相对基线改善且未引入回归；若时间停留在内存分配或随机访存，可进一步用 `perf mem`/缓存指标或按数据分区（分块、B 树式结构）优化。思路要点：**benchmark 的结论必须能回答“数据规模、读写比例、缓存状态、构建时间”，否则不可迁移到真实场景。**

</details>
