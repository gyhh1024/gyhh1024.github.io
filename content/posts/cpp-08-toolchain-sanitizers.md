---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 8
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 08 · 工程化工具链与 Sanitizer 实战
summary: 以 CMake 组织多目录工程，结合 ASan/UBSan/TSan、Valgrind、GoogleTest、benchmark 与 clang-tidy/perf 建立完整的现代 C++ 质量与性能工程闭环。
---

## 本章目标与前置知识

前七章解决“代码怎么写对”，本章解决“怎么持续证明它是对的、快的”。编译器警告、clang-tidy、Sanitizer、Valgrind、单元测试、benchmark 与 profiler 各管一段：静态检查看源码模式，Sanitizer 看运行时内存与并发错误，测试看行为契约，基准与剖析看性能。任何单一工具都只能覆盖一部分，把它们串成可重复的流水线，才是现代 C++ 工程化的核心。

读完本章你应当能够：

- 用 CMake 的 target-based 方式组织多目录工程，正确使用 `PUBLIC`/`PRIVATE`/`INTERFACE`、生成器表达式与 `FetchContent`。
- 配置 `-Wall -Wextra -Wpedantic -Wconversion -Wshadow` 与 MSVC `/W4`，读懂并修复典型警告，用 clang-tidy/clang-format 做静态检查与格式化。
- 用 ASan、UBSan、TSan 定位越界、悬垂、未定义行为与数据竞争，读懂报告的首行、访问类型与分配栈。
- 用 Valgrind memcheck 检查未初始化读与泄漏，理解它与 ASan 的差异及适用场景。
- 用 GoogleTest 写单元测试、用 Google Benchmark 做可复现基准，避开 `DoNotOptimize`、Debug 构建等常见陷阱。
- 用 `perf stat`/`perf record` 与火焰图定位热点，了解 C++20/23 关键特性与后续学习路线。

**前置知识**：第 1 章编译链接、第 5 章模板、第 6 章 STL、第 7 章并发与 TSan；建议 CMake 3.20+、GCC 13+ 或 Clang 17+。ASan/UBSan/TSan/Valgrind/perf 以 Linux 或 WSL 为准；MSVC 支持 ASan 与 `/W4`，但不提供 TSan、Valgrind 与 perf。示例输出中的地址、耗时与版本号随环境变化。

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
  $<$<CXX_COMPILER_ID:MSVC>:/W4 /permissive->
  $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall -Wextra -Wpedantic -Wconversion -Wshadow>)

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
  "version": 3,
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

注意 `tests/CMakeLists.txt` 里的 `gtest_discover_tests` 会在构建后扫描测试用例并注册给 CTest，因此新增 `TEST` 不需要手改 CTest 配置。`FetchContent` 默认在首次配置时下载；CI 或内网环境可提前下载到缓存、使用 `FETCHCONTENT_SOURCE_DIR_<NAME>` 指向本地目录，或改用 `find_package`/包管理器（vcpkg、Conan）预装。`GIT_TAG` 必须写具体版本或 commit，不要用会移动的分支名。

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

`-Wconversion` 在大量老代码里噪声较大，但“有符号数比较”“窄化转换”“未使用变量”往往对应真实缺陷。修复原则是写显式转换（`static_cast<int>(3.14)` 并确认值域）、统一用无符号或 `std::size_t` 做下标，或删除无用变量；不要用“强转压警告”掩盖逻辑问题。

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

假设 `greet` 按值接收 `std::string`、并在 `std::move` 之后又读取原对象，clang-tidy 会给出：

```text
warning: the parameter 'name' is copied for each invocation but only used as a const reference; consider making it a const reference [performance-unnecessary-value-param]
warning: 'a' used after it was moved [bugprone-use-after-move]
```

这两条分别对应“无谓拷贝”和“移动后使用”，都属于编译器警告难以覆盖的语义问题。`bugprone-*` 与 `performance-*` 优先级最高；`modernize-*` 用于逐步迁移到新标准；`readability-*` 可只启用团队真正在意的规则。对个别误报，用 `// NOLINT(check-name): 原因` 精确抑制并写明理由，切忌全文件 `NOLINT`。**clang-format** 负责格式：放一份 `.clang-format`（例如 `BasedOnStyle: Google`），开发时 `clang-format -i`，CI 用 `clang-format --dry-run --Werror` 检查，避免在代码评审里争论空格与换行。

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

$$
\text{shadow}(addr) = \left\lfloor \frac{addr}{8} \right\rfloor + \text{offset}
$$

影子内存约占地址空间的 $1/8$：8 GB 地址空间对应约 1 GB 影子（按需映射，并非立刻占满物理内存）。分配器在用户区左右各放红区（常见 16 字节起），空闲后内存进入 quarantine 延迟复用，因此重复释放与 use-after-free 也能被捕获；Linux 上 LeakSanitizer 默认在退出时检查泄漏，可用 `ASAN_OPTIONS=detect_leaks=1:halt_on_error=1` 控制。ASan 的典型开销约为 2 倍 CPU、2–3 倍内存；微软的 MSVC 也支持 `/fsanitize=address`，但不含 LSan。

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

用 `-fsanitize=undefined -fno-sanitize-recover=all -g -O1` 构建，预期输出：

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

与 ASan 相比：ASan 需要重编但快、能精确报越界与 UAF，并给出分配栈；Valgrind 无需重编、对未初始化读更敏感，但慢且对栈上越界不敏感。实际项目通常两者都用：ASan 进日常 Debug/CI，Valgrind 在 nightly 或可疑崩溃上补一刀。`--leak-check=full` 会区分 `definitely lost`、`indirectly lost` 与 `still reachable`；`still reachable` 往往是全局缓存，不必一律当泄漏。Valgrind 还提供 `helgrind`/`drd` 查数据竞争、`callgrind` 做调用级剖析、`massif` 看堆峰值，但数据竞争优先用 TSan（更快、报告更清晰）。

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

`BM_Grow` 在 65536 个元素下经历约 17 次扩容，搬移 $2^{16}-1=65535$ 个元素；`BM_Reserve` 一次分配、零搬移，所以更快。但注意：`vector` 的搬移是 `memcpy` 级别的优化，两者的差距会被内存带宽与缓存效应稀释，实测可能只有 1.2–1.7 倍；若元素构造/移动很贵，差距会放大。基准的常见失真来源包括：Debug 构建、计时区间太短（噪声大）、数据量太小（全在 L1）、没有 `DoNotOptimize`（编译器把整个循环删掉）、没有预热缓存，以及在共享机器上受其他进程干扰。使用 `--benchmark_repetitions=5` 看中位数与离散度，固定 CPU 频率、关闭后台任务，并在 CI 里关注“相对回归”而非绝对数值。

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

火焰图的横轴是采样占比（越宽越热），纵轴是调用栈深度（从下往上调用）；左右顺序不代表时间先后。宽而平的“高原”是主要耗时函数，窄而高的尖峰是调用链深处的局部热点。`-F 99` 表示每秒每核约 99 次采样：运行 10 秒约得到 $99 \times 10 \approx 990$ 个样本，足以看出大热点，但稀有路径需要更久或提高频率。采样依赖调用栈信息：用 `-g` 编译并保留帧指针（`-fno-omit-frame-pointer`），或使用 `--call-graph dwarf`；内联函数会被归并到调用者，需结合调试信息解读。火焰图只展示 **on-CPU** 时间，锁等待、I/O 阻塞等 off-CPU 时间不会出现，需配合 `perf sched`、延迟跟踪或 eBPF 工具。原生 Windows 上没有 perf，可用 ETW/WPA、Visual Studio 诊断工具或 Intel VTune 等替代；跨平台项目也可用 Google Benchmark 做函数级对比、用 Tracy 等做帧级剖析。

## C++20/23 特性清单、工程模板与学习路线

C++20 是分水岭：**Concepts/requires** 让模板约束可读（第 5 章）；**ranges** 提供范围算法与惰性视图（第 6 章）；**coroutines** 为异步与生成器提供语言基础；**modules** 试图取代 `#include` 的文本复制；**`std::span`** 提供非拥有连续视图；**`std::format`** 提供类型安全的格式化；**`<bit>`** 提供位操作与 `std::endian`；**`std::jthread`/`stop_token`**、**`latch`/`barrier`/`semaphore`** 补全并发工具（第 7 章）；**`consteval`/`constinit`** 精确控制求值时机；**`<=>`** 三路比较与 **designated initializers** 减少样板；**`contains`**、**`starts_with`/`ends_with`**、**`std::atomic_ref`**、**`std::source_location`** 改善日常代码。C++23 继续补齐：**`std::expected`** 表达可恢复错误，**`std::print`/`println`** 提供格式化输出，**`std::mdspan`** 做多维视图，**`std::flat_map`/`flat_set`** 以连续存储换取缓存友好，**`std::stacktrace`** 做栈回溯，**`std::generator`** 写协程生成器，**`std::ranges::to`** 把视图落成容器，**`if consteval`**、**推导 this（deducing this）**、**多维下标 `a[i, j]`** 与 **`std::byteswap`** 也在其中。使用前用特性宏（如 `__cpp_concepts`、`__cpp_lib_expected`）或编译器版本表确认支持情况；GCC 13/14、Clang 17/18、MSVC 19.38 对 C++20 覆盖较完整，C++23 仍在逐步补齐。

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

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 改了头文件路径，另一个 target 却找不到头 | 用 `PRIVATE` 暴露了公共头文件，依赖未传播 | 对外头文件目录用 `PUBLIC`；检查 `target_include_directories` 与链接关系 |
| CI 今天能过、明天依赖版本变了，编译失败 | `FetchContent` 用了移动分支或未锁 tag，或包版本漂移 | 锁定 `GIT_TAG`/版本号；缓存依赖或使用锁文件；必要时 vendoring |
| 本地开了 ASan 一切正常，CI 同时开 ASan 和 TSan 却报冲突 | 两套 sanitizer 运行时不能同时链接 | 分开构建与运行：ASan/UBSan 一个 job，TSan 单独 job；用 presets 固化 |
| 测试在 Debug 下通过，Release 下结果不同 | 未定义行为被优化放大、`assert` 在 `NDEBUG` 下失效、数据竞争 | 用 UBSan/TSan 抓 UB 与竞争；不要用 `assert` 做副作用；Release 也跑测试 |
| benchmark 显示“优化后快了 10 倍”，上线却没变化 | Debug 构建、计时区间过短、未 `DoNotOptimize`、数据全在缓存 | Release `-O2`；`DoNotOptimize`/`ClobberMemory`；足够大的数据与迭代；看中位数与方差 |
| clang-tidy 不生效或报“找不到编译数据库” | 未设置 `CMAKE_EXPORT_COMPILE_COMMANDS`，或构建目录不匹配 | 打开该选项，用 `-p build/debug` 指向含 `compile_commands.json` 的目录 |
| 为了消警告到处 `static_cast`，bug 仍在 | 用强转掩盖符号/窄化问题，而非修正值域与类型 | 先理解警告来源；改用正确类型、显式检查范围；`-Werror` 配合基线治理 |
| 火焰图里找不到“等待锁/I/O”的时间 | 采样只统计 on-CPU 栈，阻塞时间不可见 | 结合 `perf sched`、延迟跟踪、eBPF off-CPU 分析；先排除锁与 I/O 瓶颈 |
| Valgrind 报 `still reachable` 就认定内存泄漏 | 把进程退出前仍持有的全局缓存当泄漏 | 区分 `definitely lost` 与 `still reachable`；关注增长趋势与实际业务语义 |
| 只在本机跑过一次 sanitizer 就认为“没问题” | sanitizer 只覆盖实际执行到的路径；并发错误有概率性 | 用单元测试、压力测试与随机化输入扩大覆盖面；ASan 与 TSan 分构建长期跑 |

## 本章小结

- CMake 的现代用法是 target-based：`PUBLIC`/`PRIVATE`/`INTERFACE` 精确传播头文件、选项与依赖；生成器表达式处理编译器差异；`FetchContent`/`find_package` 管理第三方依赖，务必锁定版本；`compile_commands.json` 与 presets 让工具链可复现。
- 警告是第一道免费测试：`-Wall -Wextra -Wpedantic -Wconversion -Wshadow` 与 `/W4` 覆盖常见缺陷，CI 用 `-Werror` 固化；clang-tidy 管语义缺陷，clang-format 管风格，抑制要精确到检查项并写理由。
- ASan 用影子内存与红区抓越界、UAF、重复释放与泄漏；UBSan 抓有符号溢出等未定义行为；TSan 抓数据竞争与锁序问题。三者都需 `-g`、合理优化级别与真实测试覆盖，且 ASan/TSan 不能同链接。
- Valgrind memcheck 无需重编，擅长未初始化读，但慢 10–30 倍且对栈越界不敏感；与 ASan 互补，适合 nightly 或可疑问题复现。
- GoogleTest 用 `TEST`/`TEST_F` 与 `EXPECT_*` 固定行为契约，CTest 统一调度；Google Benchmark 要在 Release 下用 `DoNotOptimize`、足够的数据量与重复次数，关注相对回归而非单次绝对数值。
- `perf stat` 看 IPC、缓存与分支指标，`perf record` + 火焰图看 on-CPU 热点；火焰图宽度是采样占比，锁等待与 I/O 需额外工具。C++20/23 特性按项目编译器支持逐步引入，工程闭环比追逐新特性更重要。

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

`PUBLIC` 表示“我自己编译需要，使用者也需要”（如公共头文件目录、公共依赖）；`PRIVATE` 表示“只有我自己需要”（如内部警告选项、只在 `.cpp` 中使用的依赖）；`INTERFACE` 表示“我不编译，但使用者需要”（header-only 库、纯接口目标）。注意全局 `-Werror` 不应影响三方库；若 `foo` 是 IMPORTED target，可用 `SYSTEM` 包含目录降低其警告。测试通过链接 `calc` 自动获得 `include` 路径，无需重复写 `include_directories`。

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

错误类型是 `heap-use-after-free`：第 5 行 `delete[] p` 释放了 16 字节的数组，第 6 行仍读取 `p[0]`，ASan 在第一次读时命中 `0xfd`（已释放）影子值并报错。报告里 `READ of size 4`、`freed by thread T0` 与 `use_after_free.cpp:5` 分别指出访问类型、释放者与释放位置；`16-byte region` 对应 `4 × 4` 字节。

修复一：不要让访问发生在释放之后——把输出移到 `delete[]` 之前，或先保存值：

```cpp
auto* p = new int[4]{1, 2, 3, 4};
int first = p[0];
delete[] p;
std::cout << first << '\n';
```

修复二：用 RAII 容器/智能指针管理生命周期，如 `std::vector<int> v{1,2,3,4}; std::cout << v[0] << '\n';` 或 `auto p = std::make_unique<int[]>(4);`，从根源上消除手动释放。`delete[]` 后把指针置空（`p = nullptr`）只能防止“再次 delete”，不能防止“解引用空指针前先读到旧值”；ASan 的 `-fsanitize=address` 与 UBSan 联用可同时覆盖这两类错误。若误用 `delete` 释放 `new[]`，ASan 还会报 `alloc-dealloc-mismatch`。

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

clang-tidy 相关检查：`bugprone-integer-division`（整数除法）、`bugprone-narrowing-conversions`（窄化）、`modernize-loop-convert`（改成范围 for）、`performance-*`（不必要的拷贝）。修复后：`for (int x : v) total += x;` 与 `double ratio = total / 2.0;`。关键是让类型匹配并显式表达意图，而不是用强转压掉警告。

</details>

**练习 4（基准与剖析设计）**：需要比较“100 万条 `id -> value` 的查找”中 `std::unordered_map`、`std::map` 与排序 `std::vector<std::pair<int,int>>` + `lower_bound` 的性能。请列出至少三处会导致 benchmark 结果失真的设计问题，并给出改进方案；再说明如果火焰图显示 70% 时间在 `std::map` 的节点访问上，你会如何验证与优化。

<details>
<summary>参考答案与解题思路</summary>

失真问题与改进：1）在 Debug 构建下跑，`std::map` 的指针追逐与 `unordered_map` 的哈希都被调试检查拖慢——必须在 Release `-O2`/`-O3` 下测，并记录编译器与 flags；2）只测“构建一次、查一次”或在循环里重建容器——应把构建与查找分开计时，查找循环足够长（例如 100 万次随机查询），用 `DoNotOptimize` 防优化；3）数据量太小或查询集中在少量键，数据全在缓存里、无法反映真实内存压力——应使用 100 万条真实规模的键，随机打乱查询顺序，并考虑热/冷缓存两种情形；4）只跑一次或迭代次数太少，受调度/频率波动影响——使用 `--benchmark_repetitions=5`、看中位数与离散度，固定 CPU 频率、关闭后台任务；5）未给 `unordered_map` `reserve`、未设 `max_load_factor`，导致 rehash 混入构建时间——构建前 `reserve(N)`，并单独报告构建时间；6）查询结果未被使用而被编译器消除——用 `DoNotOptimize`/`ClobberMemory` 或累加校验和并输出。另外要避免把“首次访问页错误”算进查找时间，可先预热。

火焰图显示 70% 在 `map` 节点访问，说明随机指针追逐与缓存未命中是主因。验证方法：用 `perf stat` 对比 `cache-misses`、`instructions`、IPC；用 `perf record -g` 确认热点栈；在相同查询集下比较排序 vector + `lower_bound` 的查找时间与内存占用（约 8 MB 对约 40 MB+），并测构建/更新成本。若读多写少，排序 vector 往往显著更快；若需频繁插入，可考虑批量重建、`std::flat_map`（C++23）、或哈希表配合良好哈希与 `reserve`。优化后重新跑同一 benchmark 与 perf，确认相对基线改善且未引入回归；若时间停留在内存分配或随机访存，可进一步用 `perf mem`/缓存指标或按数据分区（分块、`B` 树式结构）优化。

</details>
