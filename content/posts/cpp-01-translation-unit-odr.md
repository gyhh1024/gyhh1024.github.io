---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 1
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 01 · 翻译单元、ODR 与编译链接模型
summary: 跟着 g++ 四步流水线，用程序员视角拆解翻译单元、ODR 与头文件写法；复现重定义与未定义引用链接错误，附 nm 排错、面试速查和实战任务。
---

## 本章目标与前置知识

你写完代码，CI 上一条 `undefined reference` 或 `multiple definition` 就把构建拦下来；本地能跑，换台机器、换个优化级别或换一个编译选项就行为诡异。这些多半不是“玄学”，而是翻译单元、链接属性和 ODR 在背后起作用。本章不按标准条文逐条念，而是跟着编译器从预处理到链接走一遍：看到报错，能判断它发生在哪一步、该改哪个文件、怎么验证。

读完本章你应当能够：

- 用 `g++ -E/-S/-c`、`nm -C`、`objdump -dr` 把构建问题定位到预处理、编译、汇编还是链接阶段。
- 拆分 `.hpp`/`.cpp` 时，判断一个实体该写声明、`inline`、`static`、`extern` 还是匿名命名空间。
- 亲手复现并修复 `multiple definition`、`undefined reference`、模板实例化缺失与跨 TU 静态状态不共享。
- 写头文件时避开 ODR 雷区：宏改布局、条件编译不一致、静态单例各一份。
- 面试时讲清 `inline` 的真实语义、`const` 为什么默认内部链接、C++20 Modules 的收益与落地成本。

**前置知识**：能熟练编写多函数 C++ 程序，知道编译命令大致由“源文件列表”和“可执行文件名”组成。建议准备 GCC 12+、Clang 15+ 或 MSVC 19.3x，并熟悉一个终端。

## 程序员视角：这章用在哪

**最日常的场景：看到链接错误不慌。** 后端服务、客户端 SDK、嵌入式固件，只要工程超过几个源文件，就一定会遇到链接问题。改完代码一编译，CI 报 `undefined reference to Foo::bar()` 或 `multiple definition of g_config`——前者可能是漏编译、库顺序不对、模板定义不可见，后者多半是头文件里写了普通定义。会看 `nm` 里的 `U`/`T`/`W`，会核对链接命令，比在几万行代码里盲搜快得多。大型仓库里，链接错误还可能来自“旧 `.o` 没被重编”或“两个第三方库都带了同名符号”。

**第二个场景：编译时间与头文件治理。** 上百个 `.cpp` 各自包含一份几千行的公共头，预处理器每轮要重复展开几十万到上百万行；改一行头文件，等十分钟重编。前向声明、收窄 include、预编译头（PCH），乃至 C++20 Modules，都是围绕这个成本做文章。理解 TU 是“一个 `.cpp` 加上它递归包含的所有头文件”，你才知道为什么“只改了一个注释”也会触发全量重编。

**第三个场景：线上诡异 bug 的根因。** 同样的代码 Debug 正常、Release 崩溃，或者模块 A 改了配置模块 B 不生效。常见根因是 ODR 违规（不同 TU 看到的类布局或内联函数不一致，链接器只留一份）或跨 TU 状态被 `static` 复制成了多份。这类问题单看某一行代码永远找不到，必须从翻译单元和链接模型去推。

- **后端/基础架构**：静态库与动态库拆分、符号可见性、插件加载；`-fvisibility=hidden` 和导出宏通常跟本章的链接规则一起出现。
- **客户端/嵌入式**：交叉编译、不同第三方库的 ABI 与编译选项混用；头文件里的 `static` 数组和单例会造成 ROM/RAM 多处副本。
- **图形/音视频/数据**：大量 header-only 模板库（Eigen、fmt、nlohmann/json 这类用法）靠 `inline` 与模板定义在头文件里跨 TU 合并；模板膨胀与编译时间直接相关。
- **面试**：`inline` 与内联的区别、`const` 的链接属性、模板为什么放头文件、`undefined reference` 怎么排，是 C++ 岗高频题。
- **可以先跳过**：C++20 Modules 的具体编译命令（Clang/GCC/MSVC 各不相同，且生态仍在演进）和模板显式实例化的高阶技巧；先把四阶段、链接属性、头文件写法吃透，再回来看模块会轻松很多。

## 四阶段流水线：每一阶段到底产出了什么

编译驱动（如 `g++`）看起来只执行了一条命令，内部却串联了四个独立程序。以 `main.cpp` 为例，加上 `-v` 可以看到它依次调用预处理器、编译器前端、汇编器与链接器：

| 阶段 | 典型工具 | 输入 | 输出 | 核心动作 |
| --- | --- | --- | --- | --- |
| 预处理 | `cpp` / `g++ -E` | `.cpp`、`.hpp` | `.ii` 或 `.i` | 展开 `#include`、宏、条件编译，删除注释 |
| 编译 | `cc1plus` / `clang -cc1` | 预处理后的 TU | `.s` 汇编 | 词法、语法、语义分析，生成中间表示并优化 |
| 汇编 | `as` | `.s` | `.o` 或 `.obj` | 把汇编指令编码为机器码，生成节与符号表 |
| 链接 | `ld` / `lld` / `link.exe` | 多个 `.o`、静态库 | 可执行文件或共享库 | 合并节、解析符号、重定位地址 |

**预处理是文本替换，不是语法理解。** `#include` 把目标文件字节原样插入；`#define` 按记号替换；`#ifdef` 决定保留哪段文本。它不懂类型与函数调用，所以宏展开引发的语法错误常指向头文件深处；预处理产物从几十行膨胀到几万行，这就是 TU 的真实体量。

**编译把 TU 变成汇编，同时完成所有语言级检查。** 模板实例化、重载决议、类型检查、常量求值都在此阶段；目标平台的 `int` 宽度、指针大小、调用约定也在此时确定。有语法错误或类型不匹配，编译器直接失败，不会走到链接。

**汇编器把符号的“地址”留成空洞。** 汇编代码里，函数调用和全局变量访问往往写成“相对某个尚未确定位置的符号”。汇编器把指令编码成机器码，放进 `.text`（代码）、`.data`（已初始化数据）、`.bss`（零初始化数据）、`.rodata`（只读数据）等节，并在符号表里登记每个**已定义**符号的节内偏移，以及每个**未解析**符号的重定位条目。此时 `main.o` 里对 `add` 的调用只是一个占位符。

**链接器完成最后一公里。** 它合并同类型节、建立统一地址空间，再做符号解析：每个未定义符号 `U` 必须找到一个定义 `T`（强符号）或弱符号 `W`，然后按重定位条目把调用指令里的占位符改写为最终地址。找不到就报 `undefined reference`；同一强符号出现两份定义就报 `multiple definition`。静态库只在当前有未解析符号时才会被拉入成员对象，因此链接顺序有讲究。

**排错时先分阶段。** 带文件名和行号的 `error:` 来自编译器，问题在某个 TU 内部；`undefined reference`、`multiple definition` 来自链接器，问题在“符号能不能配上”，此时各 `.cpp` 往往已经单独编译成功。把这两类错误混在一起查，是最常见的时间浪费。

在 Linux 上，`g++ -E`、`g++ -S`、`g++ -c` 分别让流程停在预处理、编译、汇编阶段，`nm -C` 查看符号，`objdump -dr` 查看反汇编与重定位；Windows 对应 `cl /P`、`/Fa`、`/c` 与 `dumpbin /symbols`。命令名不同，四阶段职责一致。

```svg
<!-- caption: 图 1-1：C++ 四阶段编译流水线与分离编译模型 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">从源码到可执行文件：四个阶段与分离编译</text>

  <!-- Stage boxes -->
  <rect x="34" y="58" width="160" height="74" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="114" y="78" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">预处理</text>
  <text x="114" y="94" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">g++ -E</text>
  <text x="114" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)">展开 include / 宏</text>
  <text x="114" y="125" text-anchor="middle" font-size="10" fill="var(--svg-muted)">输出 main.ii（TU）</text>

  <rect x="222" y="58" width="160" height="74" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="302" y="78" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">编译</text>
  <text x="302" y="94" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">cc1plus / clang</text>
  <text x="302" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)">语法语义、模板实例化</text>
  <text x="302" y="125" text-anchor="middle" font-size="10" fill="var(--svg-muted)">输出 main.s</text>

  <rect x="410" y="58" width="160" height="74" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="490" y="78" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">汇编</text>
  <text x="490" y="94" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">as</text>
  <text x="490" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)">机器码 + 符号表</text>
  <text x="490" y="125" text-anchor="middle" font-size="10" fill="var(--svg-muted)">输出 main.o</text>

  <rect x="598" y="58" width="168" height="74" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="682" y="78" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">链接</text>
  <text x="682" y="94" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">ld / lld</text>
  <text x="682" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)">符号解析 + 重定位</text>
  <text x="682" y="125" text-anchor="middle" font-size="10" fill="var(--svg-muted)">输出 app / .exe</text>

  <!-- Arrows -->
  <line x1="194" y1="95" x2="220" y2="95" stroke="var(--svg-muted)" stroke-width="1.6"/>
  <polygon points="214,90 222,95 214,100" fill="var(--svg-muted)"/>
  <line x1="382" y1="95" x2="408" y2="95" stroke="var(--svg-muted)" stroke-width="1.6"/>
  <polygon points="402,90 410,95 402,100" fill="var(--svg-muted)"/>
  <line x1="570" y1="95" x2="596" y2="95" stroke="var(--svg-muted)" stroke-width="1.6"/>
  <polygon points="590,90 598,95 590,100" fill="var(--svg-muted)"/>

  <!-- Lower panel: separate compilation -->
  <rect x="34" y="154" width="732" height="188" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="176" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">分离编译：每个 TU 独立生成目标文件，链接器只按符号表拼装</text>

  <!-- TU A -->
  <rect x="56" y="192" width="210" height="62" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="161" y="211" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">main.cpp + math.hpp</text>
  <text x="161" y="227" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TU：调用 add、读取 call_count</text>
  <text x="161" y="243" text-anchor="middle" font-size="10" fill="var(--svg-muted)">对头文件做文本展开</text>

  <!-- TU B -->
  <rect x="56" y="270" width="210" height="56" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="161" y="289" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">math.cpp + math.hpp</text>
  <text x="161" y="305" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TU：定义 add、get_count</text>

  <!-- Object A -->
  <rect x="322" y="192" width="192" height="62" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="418" y="211" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">main.o（可重定位）</text>
  <text x="418" y="227" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">U add, U get_count</text>
  <text x="418" y="243" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">u call_count</text>

  <!-- Object B -->
  <rect x="322" y="270" width="192" height="56" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="418" y="289" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">math.o（可重定位）</text>
  <text x="418" y="305" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">T add, T get_count</text>

  <!-- Arrows to objects -->
  <line x1="266" y1="223" x2="318" y2="223" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="312,218 320,223 312,228" fill="var(--svg-muted)"/>
  <line x1="266" y1="298" x2="318" y2="298" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="312,293 320,298 312,303" fill="var(--svg-muted)"/>

  <!-- Linker -->
  <rect x="562" y="222" width="174" height="68" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="649" y="244" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">链接器解析符号</text>
  <text x="649" y="261" text-anchor="middle" font-size="10" fill="var(--svg-ink)">把 U 绑定到 T / u</text>
  <text x="649" y="277" text-anchor="middle" font-size="10" fill="var(--svg-ink)">重定位地址，合并节</text>

  <line x1="514" y1="223" x2="558" y2="245" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="552,239 561,245 551,251" fill="var(--svg-muted)"/>
  <line x1="514" y1="298" x2="558" y2="270" stroke="var(--svg-muted)" stroke-width="1.4"/>
  <polygon points="551,262 561,269 552,275" fill="var(--svg-muted)"/>

  <text x="400" y="334" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TU 之间只通过链接后的符号与地址发生联系；头文件里的定义会被复制到每个包含它的 TU</text>
</svg>
```

## 翻译单元：编译器眼中的最小独立世界

一个**翻译单元**是预处理结束后参与编译的那份完整文本：一个 `.cpp` 源文件，加上它通过 `#include` 递归包含的所有头文件，再经过宏展开与条件编译裁剪后的结果。标准规定，一个 TU 就是一个源文件连同被 `#include` 包含的文件，但**不包含**被其他源文件 `#include` 的东西。编译器处理 `main.cpp` 时，完全不知道 `math.cpp` 里写了什么，它只看到当前 TU 中的声明。

这带来一个关键直觉：**跨 TU 的实体必须在每个用到它的 TU 里可见，而“可见”只需要声明**。在 `main.cpp` 里写下 `int add(int, int);`，编译器就知道如何生成调用指令、如何按调用约定传参；至于函数体在哪里，它不关心，留给链接器去找。反过来，`math.cpp` 里定义 `add` 时，它也不知道谁会调用自己，但符号表里会留下 `add(int, int)` 这个强符号供别人绑定。

### 声明与定义的边界

- **声明（declaration）**：告诉编译器“这个名字对应什么类型、怎样使用”。函数声明可以重复出现；`extern int g;` 是变量声明；`class Foo;` 是前向声明。
- **定义（definition）**：真正提供实体内容。函数定义有函数体；变量定义分配存储并（可选）初始化；类定义包含成员列表与成员函数声明；模板定义包含模板体；枚举定义列出枚举项。
- **纯声明与定义的灰色地带**：`int add(int, int);` 是声明，带函数体才是定义；`extern int g;` 不分配存储，`int g;` 是定义（C 的 tentative definition 在 C++ 中不适用）。类内静态数据成员声明不是定义，C++17 可用 `inline static` 在类内定义。

### 链接属性：一个名字在哪些 TU 里可见

每个名字除了作用域，还有**链接属性（linkage）**：

| 链接属性 | 含义 | 典型写法 | 跨 TU 行为 |
| --- | --- | --- | --- |
| 外部链接 | 全程序共享一个实体 | 普通命名空间函数、非 `static` 全局变量、`inline` 函数/变量 | 链接器合并同名符号，只允许一份强定义 |
| 内部链接 | 每个 TU 各自拥有实体 | 命名空间作用域的 `static` 变量/函数、匿名命名空间、`const`/`constexpr` 全局变量 | 每个 TU 独立副本，地址通常不同 |
| 无链接 | 仅局部作用域可见 | 局部变量、局部类、函数参数 | 不进入跨 TU 符号表 |

**一个很容易忽略的规则**：命名空间作用域的 `const` 变量默认具有内部链接，除非显式写 `extern` 或用 `inline`。头文件里写 `const int kMax = 100;`，每个包含它的 TU 都得到自己的 `kMax`；希望全程序共享同一常量对象，应写 `inline constexpr int kMax = 100;`，或在头文件声明 `extern const int kMax;` 并在一个 `.cpp` 中定义。`constexpr` 同样默认内部链接。

### 跨 TU 的“可见”究竟传递了什么

`main.cpp` 里 `#include "math.hpp"` 得到的只是头文件中的**声明**（以及 `inline` 定义）。编译器据此生成目标文件，其中：

- 调用 `add` 生成对 `add(int, int)` 的重定位；访问 `call_count` 生成对同名符号的引用。
- 调用 `inline` 函数 `square` 时，优化器可把函数体嵌入调用点；不内联时则引用弱符号 `square(int)`。
- 访问 `logger()` 的局部静态 `instance`，通过唯一的静态对象符号与初始化保护变量完成。

链接器拿到 `main.o` 和 `math.o` 后，才把这些引用与定义配对。**一个 TU 编译通过只说明它自身语法与声明自洽；能否链接成功，取决于所有 TU 的符号表能否拼成一张完整、无冲突的图。** 因此缺少 `math.cpp` 时编译能通过、链接才报错；头文件里的强定义被多个 `.cpp` 包含时，两个 `.o` 都带同一强符号，链接器只能报 `multiple definition`。

```svg
<!-- caption: 图 1-2：同一个头文件变量在非 inline、inline 与 static 三种写法下的链接结果 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">头文件里定义全局变量：三种写法的符号命运</text>

  <!-- Header column -->
  <rect x="26" y="48" width="204" height="268" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="128" y="69" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">头文件中的写法</text>

  <rect x="42" y="84" width="172" height="42" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="128" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">int g = 0;</text>
  <text x="128" y="118" text-anchor="middle" font-size="10" fill="var(--svg-ink)">普通定义：外部链接</text>

  <rect x="42" y="156" width="172" height="42" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="128" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">inline int g = 0;</text>
  <text x="128" y="190" text-anchor="middle" font-size="10" fill="var(--svg-ink)">inline 变量：可跨 TU 合并</text>

  <rect x="42" y="228" width="172" height="42" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="128" y="246" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">static int g = 0;</text>
  <text x="128" y="262" text-anchor="middle" font-size="10" fill="var(--svg-ink)">内部链接：每个 TU 一份</text>

  <text x="128" y="298" text-anchor="middle" font-size="10" fill="var(--svg-muted)">被两个 .cpp 同时包含</text>

  <!-- TU A / TU B symbols -->
  <text x="330" y="62" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-muted)">TU A（main.o）</text>
  <text x="490" y="62" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-muted)">TU B（math.o）</text>

  <rect x="272" y="84" width="112" height="42" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="328" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">强符号 g</text>
  <text x="328" y="118" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">T g</text>
  <rect x="432" y="84" width="112" height="42" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="488" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">强符号 g</text>
  <text x="488" y="118" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">T g</text>

  <rect x="272" y="156" width="112" height="42" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="328" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">弱/唯一符号</text>
  <text x="328" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">u g</text>
  <rect x="432" y="156" width="112" height="42" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="488" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">弱/唯一符号</text>
  <text x="488" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">u g</text>

  <rect x="272" y="228" width="112" height="42" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="328" y="246" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">本地副本 A</text>
  <text x="328" y="262" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">t g（局部）</text>
  <rect x="432" y="228" width="112" height="42" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="488" y="246" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">本地副本 B</text>
  <text x="488" y="262" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">t g（局部）</text>

  <!-- Result column -->
  <rect x="592" y="84" width="180" height="42" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="682" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">链接失败</text>
  <text x="682" y="118" text-anchor="middle" font-size="10" fill="var(--svg-ink)">multiple definition of g</text>

  <rect x="592" y="156" width="180" height="42" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="682" y="174" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">链接成功，仅一份对象</text>
  <text x="682" y="190" text-anchor="middle" font-size="10" fill="var(--svg-ink)">两个 TU 共享读写</text>

  <rect x="592" y="228" width="180" height="42" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="682" y="246" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">链接成功，两份对象</text>
  <text x="682" y="262" text-anchor="middle" font-size="10" fill="var(--svg-ink)">状态互不影响，易踩坑</text>

  <!-- arrows from header to TUs -->
  <line x1="214" y1="105" x2="270" y2="105" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="214" y1="177" x2="270" y2="177" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="214" y1="249" x2="270" y2="249" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="392" y1="105" x2="430" y2="105" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="392" y1="177" x2="430" y2="177" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="392" y1="249" x2="430" y2="249" stroke="var(--svg-muted)" stroke-width="1.2"/>

  <text x="400" y="336" text-anchor="middle" font-size="10" fill="var(--svg-muted)">结论：头文件要放共享定义，首选 inline；需要每个 TU 私有状态，才用 static 或匿名命名空间</text>
</svg>
```

## 声明、定义与 ODR 的三条边界

C++ 的 **ODR（One Definition Rule，单一定义规则）**并不是一句“每个函数只能定义一次”那么简单。它同时约束单个 TU 内部与整个程序：

1. **TU 内规则**：任何 TU 中，一个可定义实体最多只能有一个定义。类、枚举、函数、变量、模板都算；同一 TU 内重复定义会在编译期报 `redefinition`。
2. **程序级规则**：整个程序中，非 `inline` 的函数或变量最多只能有一份定义。两份强定义会让链接器报 `multiple definition`。
3. **允许多份定义但必须等价的例外**：`inline` 函数、`inline` 变量、类/枚举类型与模板可在多个 TU 中定义，但每个 TU 至多一份，且所有定义必须**逐记号相同**、名字查找结果一致。链接器通常通过弱符号或 COMDAT 节合并。

违反“逐记号相同”的后果最阴险：**标准只要求编译器在能诊断时诊断，很多跨 TU 不一致属于 IFNDR（ill-formed, no diagnostic required，病态但无需诊断）**。程序可能正常链接运行，也可能在不同优化级别下行为诡异。典型触发方式：

- 在 `a.cpp` 中 `#define ENABLE_FEATURE 1` 后包含头文件，在 `b.cpp` 中却用 `0`，导致头文件里的 `inline` 函数或类布局在两边不同。
- 一个 TU 用 `-fno-exceptions` 或不同 ABI 选项编译，另一个用默认选项；目标文件仍可能链接，但对象布局或异常表不一致。

### 为什么 inline 不是“强制内联”

初学者容易把 `inline` 理解成“建议编译器内联展开”。现代编译器是否内联，主要看优化器对函数体积、调用频次、热点程度的判断；`inline` 的真正语言语义是**允许该函数在多个 TU 中出现等价定义，并由链接器合并**。因此：

- 头文件里的短小函数应写 `inline`，避免链接冲突；编译器仍可自由决定内联或不内联。
- 成员函数直接写在类定义内时，隐式具有 `inline` 性质；类外定义若要放进头文件，需显式 `inline`。
- 在 `.cpp` 中写 `inline` 不会让函数“只能在本文件可见”；它在语言层面仍是外部链接，只是多了跨 TU 合并的许可。
- 取 `inline` 函数地址时，标准要求不同 TU 取得同一实体、地址一致；实现上通常依赖弱符号或 COMDAT 合并。

> **落地说法**：把 `inline` 当成“头文件里可以安全放定义的许可证”，而不是性能开关。面试被追问“加了 `inline` 就一定内联吗”，答案应当是否定的；是否内联要看优化器、`-O2`、函数大小与是否跨 TU。

## 链接属性与头文件设计

头文件设计的核心原则可以浓缩为一句话：**头文件只放“声明”和“允许重复出现的定义”，绝不放“只能出现一次的强定义”**。

### include guard 与 `#pragma once`

头文件可能被直接包含、被其他头文件间接包含，甚至在同一 TU 内被包含两次（例如两个头文件都包含同一个依赖）。没有保护时，类定义会被重复展开，产生 `redefinition of class`。标准做法是 include guard：在文件开头写 `#ifndef MYPROJECT_MATH_HPP` 与 `#define MYPROJECT_MATH_HPP`，结尾写 `#endif`。

`#pragma once` 是事实标准扩展，语义是“该文件在同一个 TU 中只展开一次”。它与 include guard 的区别在于：guard 依赖宏名字，宏命名冲突或忘记 `#define` 会失效；`#pragma once` 通常按文件身份识别，同一文件经不同路径别名被包含时不易重复展开，但它并非 ISO C++ 标准，极少数老旧/特殊文件系统需退回 guard。两者可以同时使用，多数工程偏好 `#pragma once`。

### 头文件里到底能放什么

| 内容 | 能否放头文件 | 说明 |
| --- | --- | --- |
| 类、结构体、枚举定义 | 可以 | 属于可多 TU 定义且必须等价的实体 |
| 函数声明、`extern` 变量声明 | 可以 | 只产生引用，不产生定义 |
| `inline` 函数、`inline` 变量 | 可以 | 允许跨 TU 合并，定义必须一致 |
| 模板定义 | 可以，通常必须 | 模板实例化需要看到定义；也可用显式实例化分离 |
| 普通函数定义（非 inline） | 不可以 | 两个 TU 包含会 `multiple definition` |
| 普通全局变量定义（非 inline、非 static） | 不可以 | 同样产生强符号冲突 |
| `static` 变量/函数 | 可以但需谨慎 | 每个 TU 独立副本，常被误当成共享状态 |
| `const` / `constexpr` 全局变量 | 可以但需注意 | 默认内部链接，每个 TU 一份 |
| `using namespace` | 不建议 | 在头文件里污染所有包含者的命名空间 |
| 宏定义 | 谨慎 | 无作用域、易泄漏，优先用 `constexpr`/`inline` 函数/枚举类 |

**C++17 的 `inline` 变量**补上了“头文件里的全局配置/单例”这块拼图。头文件中写 `inline int call_count = 0;` 或 `inline constexpr double kEpsilon = 1e-9;`，所有包含它的 TU 共享同一个实体，且不会在链接期冲突。`inline constexpr` 变量还能用于常量表达式；如果只写 `constexpr` 而不写 `inline`，每个 TU 会拥有自己的副本（尽管编译器常会优化掉地址），跨 TU 取地址时可能不同。

### static 与匿名命名空间

命名空间作用域的 `static` 把链接属性改为内部链接：每个包含该头文件的 TU 都会生成一份自己的函数/变量。匿名命名空间等价于“在该 TU 内定义一个唯一命名空间并引入 using 指令”，同样产生内部链接；它还能打包一组辅助类型和函数，如 `namespace { int local_cache[64]; int checksum(int); }`，比逐个加 `static` 更整洁。

内部链接的正当用途是**实现细节**：某个 `.cpp` 里的辅助函数、测试夹具、TU 私有的查找表。把内部链接对象放进头文件则是陷阱：两个 TU 各有一份，静态局部变量、缓存、单例身份全部不共享，甚至 `&func` 地址不同，`typeid`/`dynamic_cast` 也可能因类型各自独立而失败。

### 头文件依赖与编译成本

头文件包含是传递的。`a.hpp` 包含 `b.hpp`，所有包含 `a.hpp` 的 TU 都会被迫解析 `b.hpp`。工程上常见做法是：

- **前向声明**：只需指针/引用时，用 `class Logger;` 而不是包含 `logger.hpp`，把 `#include` 移到 `.cpp`。
- **自包含头文件**：每个头文件应当自己包含所需依赖，不依赖调用者先包含某个头；这能让编译错误定位更清晰。
- **避免在头文件里写 `using namespace std;`**，避免宏污染。
- **模板与头文件**：模板定义必须在实例化点可见，通常全部放头文件；若坚持把定义放 `.cpp`，必须在同一 `.cpp` 中为用到的类型提供**显式实例化**，否则其他 TU 会得到 `undefined reference`。

这份成本有多夸张？一个上百个 TU 的项目，每个 TU 都包含几千行公共头，预处理器每轮都要重复吞下几十万到上百万行文本；include guard 只能防住同一个 TU 内的重复包含，挡不住每个 TU 各展开一次。更危险的是，如果各个 TU 的宏不一致，同一份头文件会展开出不同语义，从“编译慢”升级为 ODR 隐患。C++20 Modules 让接口只编译一次成 BMI，正是针对这两点。

<details>
<summary>数学推导（可选看）：120 个 TU 重复预处理公共头，文本量有多大</summary>

假设项目有 $N_{\text{TU}} = 120$ 个 `.cpp`，每个都包含一份 $L_{\text{header}} = 8{,}000$ 行的公共头文件。忽略条件编译与宏展开的膨胀，预处理器每轮要处理的文本量为：

$$
L_{\text{preprocess}} = N_{\text{TU}} \times L_{\text{header}} = 120 \times 8{,}000 = 960{,}000 \;\text{行}
$$

include guard 只能防止同一头文件在**同一个 TU 内**重复展开，无法阻止 120 个 TU 各自展开一次；若这些 TU 还因宏不同而产生不同展开结果，问题就从“编译慢”升级为 ODR 风险。C++20 Modules 把接口只编译一次成 BMI，正针对这两点；但普通头文件在生态兼容上仍有优势，模块并非无代价的银弹。这也解释了为什么“用宏改变类布局”会同时踩中编译成本和 ODR 两颗雷。

</details>

## 链接错误实战：重定义、未定义引用与模板

下面的多文件示例把 `inline` 函数、`inline` 变量、普通函数声明与跨 TU 单例放在一起。三个文件编写如下。

```cpp
// math.hpp
#pragma once

inline int call_count = 0;              // C++17 inline 变量：全程序一份

inline int square(int x) {              // inline 函数：允许跨 TU 合并
    ++call_count;
    return x * x;
}

int add(int a, int b);                  // 仅声明，定义在 math.cpp
int get_count();

struct Logger { int id; };
inline Logger& logger() {               // 函数局部静态：跨 TU 唯一
    static Logger instance{7};
    return instance;
}
const void* logger_addr();
```

```cpp
// math.cpp
#include "math.hpp"

int add(int a, int b) {
    ++call_count;
    return a + b;
}

int get_count() { return call_count; }

const void* logger_addr() { return &logger(); }
```

```cpp
// main.cpp
#include <iostream>
#include "math.hpp"

int main() {
    std::cout << "add(2,3)=" << add(2, 3)
              << ", square(4)=" << square(4) << '\n';
    std::cout << "call_count=" << get_count() << '\n';
    std::cout << "logger.id=" << logger().id
              << ", same_instance="
              << (logger_addr() == static_cast<const void*>(&logger()) ? "yes" : "no")
              << '\n';
}
```

在 Linux/macOS 上编译并运行：

```text
$ g++ -std=c++17 -Wall -Wextra -Wpedantic -O2 main.cpp math.cpp -o app
$ ./app
add(2,3)=5, square(4)=16
call_count=2
logger.id=7, same_instance=yes
```

运行结果验证了两件事。第一，`call_count` 在 `math.cpp` 的 `add` 与 `main.cpp` 的 `square` 中各加一次，`get_count()` 看到的是 2；它是同一个 `inline` 变量对象。第二，`logger()` 在 `main.cpp` 与 `math.cpp` 中被分别调用，`logger_addr()` 返回的地址与 `main.cpp` 取到的地址一致；`inline` 函数中的局部静态变量在整个程序中只有一份。如果头文件把 `call_count` 写成 `static int`，两个 TU 各自加一后，`get_count()` 只会看到 1，而 `main.cpp` 里的 `call_count` 会是另一个 1。这种“数字看起来对、语义却完全错”的偏差，正是头文件状态跨 TU 共享要格外小心的原因。

### 复现未定义引用

现在故意漏掉 `math.cpp`：

```text
$ g++ -std=c++17 main.cpp -o app_undef
/usr/bin/ld: /tmp/cc...o: in function `main':
main.cpp:(.text+0x...): undefined reference to `add(int, int)'
main.cpp:(.text+0x...): undefined reference to `get_count()'
main.cpp:(.text+0x...): undefined reference to `logger_addr()'
collect2: error: ld returned 1 exit status
```

注意 `square` 和 `logger` 没有报错：它们作为 `inline` 定义已经出现在 `main.cpp` 的 TU 里；即使优化器没有内联，编译器也能在当前 TU 生成弱定义。报错的三个符号都是“只有声明、定义在别处”的函数。链接器不知道 `.cpp` 文件的存在，它只看到 `main.o` 里三个未解析符号，于是逐个报 `undefined reference`。修复方式：把 `math.cpp` 加进编译列表，或把对应定义放入静态/共享库并正确链接。

### 复现重复定义

把 `math.cpp` 传两次，或在头文件里误写普通函数定义，都会触发同一种错误：

```text
$ g++ -std=c++17 main.cpp math.cpp math.cpp -o app_dup
/usr/bin/ld: /tmp/cc...o:math.cpp:(.text+0x0): multiple definition of `add(int, int)';
/tmp/cc...o:math.cpp:(.text+0x0): first defined here
/usr/bin/ld: /tmp/cc...o:math.cpp:(.text+0x1a): multiple definition of `get_count()';
...
collect2: error: ld returned 1 exit status
```

真实项目里更常见的触发方式，是头文件里写了 `int add(int a, int b) { return a + b; }` 而没有 `inline`，随后被多个 `.cpp` 包含。每个 `.o` 都携带强符号 `add`，链接器无法判断该选哪一个，只能报错。修复方式有三种，按语义选择：

1. 头文件只留声明，定义移到唯一的 `.cpp`；
2. 确实希望头文件内联/共享实现，写 `inline`；
3. 确实希望每个 TU 拥有私有实现，写 `static` 或放进匿名命名空间。

### 模板实例化与链接

模板的“定义必须可见”规则经常制造另一种未定义引用。假设头文件只有 `template <typename T> T twice(T x);` 这条声明，而把 `template <typename T> T twice(T x) { return x + x; }` 放进 `math.cpp`。`main.cpp` 调用 `twice(21)` 时，编译器只能在当前 TU 实例化 `twice<int>`，但找不到模板体，于是生成一个对 `twice<int>(int)` 的外部引用；若 `math.cpp` 没有显式实例化 `twice<int>`，链接器就报 `undefined reference to int twice<int>(int)`。常见的修复是：

- 把模板定义放回头文件（最简单、最常用）；
- 在 `math.cpp` 中手工写 `template int twice<int>(int);` 显式实例化，并在头文件用 `extern template int twice<int>(int);` 抑制其他 TU 的实例化；
- 使用 C++20 Modules 导出模板，由编译器生成 BMI 供导入方实例化。

显式实例化的代价是必须预先枚举所有类型；一旦库用户用了未实例化的新类型，又会在链接期爆炸。这也是为什么绝大多数泛型库选择 header-only 或模块化，而不是“声明在头、定义在 cpp”。

## 跨 TU 单例与 C++20 Modules

### 跨 TU 单例的三种写法对比

单例（Singleton）要求全程序只有一个实例。把单例放进头文件时，三种写法的语义完全不同：

| 写法 | 跨 TU 行为 | 结论 |
| --- | --- | --- |
| `inline Logger& logger() { static Logger instance{7}; return instance; }` | 全程序共享一个函数实体与一个局部静态对象；C++11 起初始化线程安全 | 首选；前面示例的 `same_instance=yes` 即此写法 |
| `static Logger& logger() { static Logger instance{7}; return instance; }` | 每个 TU 各有一份函数与局部静态对象 | 状态互不可见，常表现为“配置改了但另一半没生效” |
| 头文件写 `Logger g_logger{7};` | 每个 TU 都定义强符号 `g_logger` | 链接报 `multiple definition`；改 `static` 退化为多份，改 `inline` 可共享但仍有静态初始化顺序问题 |

函数局部静态把初始化推迟到首次调用，通常比全局对象更稳。C++11 起，函数局部静态的初始化由编译器插入保护变量，标准保证其线程安全。

### C++20 Modules：把“文本复制”变成“语义导入”

Modules 是 C++20 最重要的结构性变化。一个模块接口单元用 `export module 模块名;` 声明，并用 `export` 导出函数、类型、模板、变量；导入方用 `import 模块名;` 获取这些声明，不再通过预处理器复制头文件文本。其关键差异如下：

| 维度 | `#include` 头文件 | `import` 模块 |
| --- | --- | --- |
| 处理方式 | 文本插入，每个 TU 重新预处理 | 接口编译一次生成 BMI（Binary Module Interface） |
| 宏与条件编译 | 头文件内的宏会影响包含者，反之亦然 | 默认不泄漏宏；宏只存在于全局模块片段等受限区域 |
| 编译依赖 | 包含关系形成庞大的文本依赖图 | 导入方只需读取 BMI，编译更快且依赖更清晰 |
| 名称查找 | 头文件内的名字进入当前作用域 | 仅导入 `export` 的名字，隔离性更好 |
| 构建系统 | 传统 include 路径即可 | 编译顺序、BMI 路径需要构建系统显式支持 |
| 生态兼容 | 所有编译器/库成熟支持 | 编译器与构建系统支持仍在演进，C 库常留在全局模块片段 |

一个最小模块接口与导入方如下。以下构建命令已在 Clang 17 + MSVC STL 环境验证；GCC 需要 `-fmodules-ts` 且版本较新，MSVC 使用 `/interface` 与 `/reference`，具体参数随工具链变化。

```cpp
// math.cppm —— 模块接口单元
export module math;

export int add(int a, int b) {
    return a + b;
}
```

```cpp
// main.cpp —— 导入方
#include <iostream>
import math;

int main() {
    std::cout << add(2, 3) << '\n';
}
```

```text
$ clang++ -std=c++20 -x c++-module --precompile math.cppm -o math.pcm
$ clang++ -std=c++20 -fmodule-file=math=math.pcm -c main.cpp -o main.o
$ clang++ -std=c++20 -c math.pcm -o math.o
$ clang++ -std=c++20 main.o math.o -o app
$ ./app
5
```

注意 `main.cpp` 仍用 `#include <iostream>`：标准库模块 `import std;` 直到 C++23 才标准化，且各工具链成熟度不同。C++20 Modules 中若要在接口单元使用标准库头文件，应把 `#include` 放在 `module;` 之后的**全局模块片段**，再写 `export module math;`；该片段里的宏与头文件只在这里出现，不会像传统头文件那样自动泄漏给导入方。

**什么时候值得上 Modules？** 大型工程、编译时间敏感、需要强隔离的库接口，收益明显；但需要构建系统（CMake 3.28+ 对 C++20 modules 有专门支持、Ninja/Make 配合）与团队工具链同步升级，第三方库也未必提供模块接口。学习阶段先把 TU、ODR、链接属性吃透，再用模块作为“更严格的物理接口边界”，会更稳妥。

## 面试高频与速查

**Q：`inline` 是让编译器把函数内联展开吗？**

A：不是。`inline` 的语言语义是“允许多个 TU 出现等价定义，最终合并成一个实体”，同时让函数/变量具有外部链接。是否真的内联展开是优化器的独立决定，和写不写 `inline` 没有必然关系。类内定义的成员函数、`constexpr` 函数隐式 inline；C++17 起还有 `inline` 变量。标准还要求取 inline 函数地址时，不同 TU 得到同一地址。

**Q：头文件里写 `int g = 0;`、`static int g = 0;`、`const int g = 0;`、`inline int g = 0;`，都被多个 `.cpp` 包含时分别怎样？**

A：`int g = 0;` 在每个 TU 产生强定义，链接报 `multiple definition`；`static int g = 0;` 每个 TU 一份内部链接副本，链接成功但状态不共享；`const int g = 0;` 在命名空间作用域默认内部链接，同样是各 TU 一份；C++17 的 `inline int g = 0;` 合法且全程序共享一份。面试常追问：想共享常量又要能取地址，用 `inline constexpr`，或头文件 `extern const` + 唯一 `.cpp` 定义。

**Q：为什么模板定义通常要放在头文件？放 `.cpp` 后 `undefined reference` 怎么修？**

A：模板实例化发生在使用点，编译器必须看到定义才能生成对应类型的代码。放 `.cpp` 时，若该 `.cpp` 没有为用到的类型显式实例化，其他 TU 就只留一个未解析引用。修复：把定义搬回头文件；或在 `.cpp` 里写 `template int twice<int>(int);` 显式实例化（对应 `template <typename T> T twice(T)`），并在头文件用 `extern template` 抑制其他 TU 重复实例化；或用 C++20 Modules 导出模板。代价是显式实例化必须预先枚举类型，因此泛型库多走 header-only。

**Q：什么是翻译单元？声明和定义怎么区分？**

A：TU 是预处理后的完整文本：一个源文件加上它递归包含的头文件，再经宏展开与条件编译裁剪。声明引入名字与类型，定义提供实体内容：函数体、变量存储、类的成员表、模板体等。`extern int g;` 是声明，`int g;` 是定义；`int add(int, int);` 是声明，带 `{}` 才是定义。C++ 没有 C 的 tentative definition。

**Q：什么情况下违反 ODR 却不报错？怎么排查？**

A：`inline` 函数/变量、类、枚举、模板在多个 TU 中的定义不一致时，标准规定为 IFNDR，编译器可以不诊断。典型触发：用宏改变类布局或 inline 函数体、不同 TU 的编译选项/ABI 不一致（如 `-fno-exceptions`、`_GLIBCXX_USE_CXX11_ABI`）、Debug 与 Release 目标文件混链。排查：统一构建配置和宏、清理重建；GCC 可配合 LTO 加 `-flto -Wodr` 检查跨 TU 类型不一致；根本办法是别让宏影响共享类型的定义，必要时用模块隔离。

**Q：链接报 `undefined reference`，你的排查顺序是什么？**

A：先确认是链接错误而不是编译错误；再确认定义所在的 `.cpp` 在编译/链接命令里；用 `nm -C` 对比两个目标的符号，`U` 找不到 `T` 就是缺定义；模板问题查定义可见性与显式实例化；静态库查顺序（依赖别人的库放前面，被依赖的库放后面）；再核对命名空间、重载签名和 `extern "C"` 是否一致；最后检查动态库搜索路径与 `ldd`。不要一上来就改代码，先让符号表说话。

**Q：`include guard` 和 `#pragma once` 怎么选？**

A：常规项目用 `#pragma once`，干净且能处理同一文件的路径别名；需要严格可移植或面对特殊文件系统时用标准 include guard，也可以两者同用。guard 依赖宏名唯一，写错宏名或与别处宏冲突会失效。二者都只防“同一 TU 内重复包含”，防不了“多个 TU 各自定义一份”。

**Q：头文件里的单例怎么写才能全局唯一？函数局部静态为什么线程安全？**

A：写 `inline Logger& logger() { static Logger instance; return instance; }`。C++11 起，函数局部静态的初始化由实现保证线程安全，且 inline 函数实体跨 TU 合并，因此整个程序只有一份对象。`static` 函数版本每个 TU 各一份；全局变量版本要么重复定义，要么遇到跨 TU 静态初始化顺序问题。还要注意程序退出时的析构顺序：如果单例析构依赖其他全局对象，可能需要延长生命周期或显式管理。

**Q：C++20 Modules 解决了什么？为什么还没全面替代头文件？**

A：模块接口只编译一次成 BMI，导入方不再做文本复制，宏默认不泄漏，依赖关系更清晰，编译更快。但编译器、构建系统与生态仍在演进：BMI 路径和编译顺序需要 CMake/Ninja 等显式支持，第三方便携库与 C 库多数还是头文件，团队工具链升级成本不低；`import std;` 到 C++23 才标准化。它适合大型工程与强接口边界，不是零成本银弹。

### 一句话记住

- 编译错看行号，链接错看符号：`U` 找 `T`，重复强定义就是 `multiple definition`。
- `inline` 是跨 TU 合并的许可证，不是“一定内联”的命令。
- 头文件只放声明、`inline` 函数/变量和模板定义；要共享状态用 `inline`，要私有副本才用 `static` 或匿名命名空间。
- 跨 TU 的定义必须逐记号一致；宏改布局加上编译选项不一致，就是最难查的 ODR 事故。
- 模板定义必须在实例化点可见，否则显式实例化，或者上模块。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 链接报 `multiple definition of 'foo'`，但每个 `.cpp` 只写了一次 | 某个头文件包含普通函数/变量定义，被多个 TU 包含 | 把定义移到唯一 `.cpp`；或改 `inline`；确认没有把头文件当源文件编译 |
| 链接报 `undefined reference to 'foo'`，明明写了函数 | 漏编译包含定义的 `.cpp`；模板定义在 `.cpp` 且无显式实例化；静态库顺序不对 | 检查编译命令；模板定义放头文件或显式实例化；调整库顺序/使用 `--start-group` |
| 两个 TU 都改了全局配置，却互不可见 | 头文件里用了 `static` 或匿名命名空间，每个 TU 各自一份 | 共享状态用 `inline` 变量或声明 + 单一定义；确认不依赖 TU 私有副本 |
| 头文件里 `const int kMax` 取地址不一致 | 命名空间作用域 `const` 默认内部链接 | 用 `inline constexpr`（C++17）或 `extern const` + 单一定义 |
| 程序偶尔崩溃/行为诡异，换了优化级别就变 | 跨 TU 的类/`inline` 函数定义不一致，触发 ODR 违反（IFNDR） | 统一宏与编译选项；避免用宏改变类布局；用 `-Wodr`（LTO）或模块隔离 |
| 模板库编译通过，用户一用新类型就链接失败 | 模板定义不可见，又未显式实例化对应类型 | 模板实现放头文件，或提供覆盖常用类型的显式实例化并文档化 |
| `#pragma once` 在特殊文件系统/网络盘失效 | 非标准扩展依赖文件身份识别 | 退回复合 include guard；统一构建环境的路径规范化 |
| 编译报 `redefinition of 'struct X'` / `class` | 头文件缺少 include guard，或被两条路径重复包含 | 加 `#pragma once` 或复合 include guard；检查间接包含链 |
| 只改了头文件里一个宏/字段，却出现新旧布局混链 | 手写 Makefile 没跟踪头文件依赖，部分 `.o` 没重编 | 用 `-MMD -MP` 自动生成依赖，或让 CMake 管理；怀疑时先彻底清理重建 |
| 头文件里 `using namespace std;` 导致别人编译冲突 | 头文件把命名空间污染带给所有包含者 | 删除，改为显式 `std::`；只在自己的 `.cpp` 里 using |

### 排错命令与定位步骤

1. **先判断错误阶段**：带 `error:` 与文件行号的是编译错误；`undefined reference`、`multiple definition`、`first defined here` 是链接错误。链接错误不必回头改语法，直接查符号。
2. **分开编译，只看对象文件**：`g++ -std=c++17 -Wall -Wextra -c main.cpp -o main.o` 能单独编译成功，说明 TU 自身没问题；再把 `-c` 换成链接命令，观察链接器缺什么。
3. **用 `nm -C` 对符号表**：`U` 表示当前目标引用但没定义，`T` 是代码段强定义，`W`/`u` 是弱符号或唯一符号（随实现不同），`B`/`D` 是数据段定义。把 `U` 与另一个 `.o` 的 `T` 一一对上，问题就定位了。
4. **用 `c++filt` 还原被修饰的符号名**：`g++ ... 2>&1 | c++filt`，或 `nm -C`。确认是命名空间不对、参数列表不对，还是 `const` 修饰/`noexcept` 让签名对不上。
5. **怀疑 ODR 时，让编译器跨 TU 检查**：GCC 可用 `-flto -Wodr` 构建并观察警告；同时核对两边是否用了不同的 `-D`、`-O` 级别或 ABI 宏，并清理所有 `.o` 后重建。

```bash
# 典型排查流程（Linux/macOS）
g++ -std=c++17 -Wall -Wextra -c main.cpp -o main.o   # 1. 单 TU 编译是否通过
g++ -std=c++17 -Wall -Wextra -c math.cpp -o math.o
nm -C main.o | grep -E ' (U|T|W) '                    # 2. 本目标缺哪些符号
nm -C math.o | grep -E ' (U|T|W) '                    # 3. 定义方到底提供了什么
g++ -std=c++17 main.o math.o -o app 2>&1 | c++filt    # 4. 链接并还原符号名
objdump -dr main.o | less                             # 5. 看重定位/反汇编辅助判断
```

### 工程实践建议

- **让每个头文件“自包含”**：给公共头配一个只包含它的 `.cpp`（或测试文件）并纳入 CI 编译检查，能最快发现缺 include 与 guard 问题。如果工程允许，再考虑用 `include-what-you-use` 一类工具检查多余依赖，但先用最小可运行检查兜底。
- **依赖最小化**：头文件里能前向声明就前向声明，完整定义只出现在 `.cpp`；避免公共头包含重型第三方头或 `using namespace`。
- **共享状态集中管理**：跨模块共享用 `inline` 变量或函数局部静态；不要用头文件 `static` 变量；单例尽量用函数局部静态而非全局对象，规避静态初始化顺序问题。
- **编译选项统一**：把 `-D`、ABI 宏、异常/RTTI 开关当成 ABI 的一部分，通过构建系统统一传播，不要让不同库带着不同选项链接到一起。
- **构建系统跟踪头文件依赖**：GCC/Clang 用 `-MMD -MP` 生成 `.d` 文件，CMake 默认托管；手写 Makefile 时把依赖生成写进去，别靠“改完 header 手动全量重编”。
- **谨慎引入 Modules**：先量化编译时间与 PCH 收益，确认团队工具链（CMake/Ninja、Clang/GCC/MSVC 版本）和第三方库都跟得上，再选择新模块或新接口边界试点。

## 实战小任务

**目标**：用 20 分钟在一个 3 文件小工程里亲手制造并修复 `multiple definition` 与 `undefined reference`，学会用 `nm -C` 判断“谁缺定义、谁重复定义”，最后解释 `inline` 变量与普通全局变量的区别。

**步骤 1：建目录与文件**（Linux/macOS/WSL）

```bash
mkdir -p cpp01-lab && cd cpp01-lab
```

`config.hpp`（故意在头文件里放一个普通全局定义）：

```cpp
#pragma once

inline int call_count = 0;   // 共享计数：inline 变量，全程序一份
int g_counter = 0;           // 故意的雷：普通全局定义，被多个 TU 包含

inline int square(int x) { ++call_count; return x * x; }
int add(int a, int b);       // 只有声明，定义在 math.cpp
int get_count();
```

`math.cpp`：

```cpp
#include "config.hpp"

int add(int a, int b) {
    ++call_count;
    ++g_counter;
    return a + b;
}

int get_count() { return call_count; }
```

`main.cpp`：

```cpp
#include <iostream>
#include "config.hpp"

int main() {
    int sum = add(2, 3);
    int sq = square(4);
    std::cout << sum << ' ' << sq << ' '
              << get_count() << ' ' << g_counter << '\n';
}
```

**步骤 2：先编译对象、看符号，再链接**

```bash
g++ -std=c++17 -Wall -Wextra -c main.cpp -o main.o
g++ -std=c++17 -Wall -Wextra -c math.cpp -o math.o
nm -C main.o | grep -E 'add|g_counter|call_count'
nm -C math.o | grep -E 'add|g_counter|call_count'
g++ -std=c++17 main.o math.o -o app
```

**预期输出（大致）**：两个 `.o` 都编译成功；`nm -C main.o` 里能看到 `U add(int, int)`、`U get_count()` 和 `g_counter` 的强定义。`call_count` 的 `nm` 字符随目标格式变化：ELF 上常见 `u`（GNU unique）或 `V`/`W`，MinGW/COFF 下可能仍显示 `D`，但它位于可合并的 COMDAT 节，链接器会合并；判断是否冲突以 `g_counter` 的链接结果为准。链接阶段报错：

```text
/usr/bin/ld: math.o:(.bss+0x0): multiple definition of `g_counter';
main.o:(.bss+0x0): first defined here
collect2: error: ld returned 1 exit status
```

**步骤 3：修复并验证**

把 `config.hpp` 里的 `int g_counter = 0;` 改成 `inline int g_counter = 0;`，重新构建（头文件变了，两个 `.cpp` 都要重编）：

```bash
g++ -std=c++17 -Wall -Wextra main.cpp math.cpp -o app && ./app
```

**预期输出**：

```text
5 16 2 1
```

解释：`add` 把 `call_count` 和 `g_counter` 各加 1，`square` 再把 `call_count` 加 1；`get_count()` 看到 2，`main` 里的 `g_counter` 看到共享的 1。修复后 `nm -C main.o` 里的 `g_counter` 不再是对外强定义，链接器把两个 TU 的引用合并到同一对象上。

**验收标准**：

- 能不看答案说出修复前链接失败的原因，并指出是哪一行头文件导致的。
- `nm -C` 的结果能区分 `U`（本目标缺定义）与强定义；能解释为什么 `call_count` 没报冲突。
- 修复后运行输出为 `5 16 2 1`，且删除 `app`、从头编译仍能通过。
- 能口述 `undefined reference` 的排查顺序：先看编译命令，再看 `nm`，再看模板与库顺序。

**可选扩展**：

1. 故意不编译 `math.cpp`，只链接 `main.o`：观察 `undefined reference to add(int, int)` 与 `get_count()`，并想清楚该补哪个源文件。
2. 把 `inline int g_counter` 改成 `static int g_counter` 重新构建：运行输出会变成 `5 16 2 0`，而 `nm` 中两个 `.o` 各自出现本地符号；体会“内部链接 = 每 TU 一份副本”。
3. 给 `config.hpp` 加一个 `inline int call_count` 的取地址函数，在 `main.cpp` 与 `math.cpp` 各打印一次地址，验证跨 TU 是同一对象。

## 本章小结

- 编译分预处理、编译、汇编、链接四步：预处理做文本展开，编译做语言检查与优化，汇编产出带符号表和重定位的目标文件，链接完成符号解析与地址重定位。报错先分阶段，编译错看行号，链接错看符号。
- 翻译单元是“一个 `.cpp` + 它递归包含的头文件 + 宏展开结果”；编译器一次只看一个 TU，跨 TU 的实体靠声明可见、靠符号在链接期绑定。
- ODR 约束 TU 内唯一定义、程序级强符号唯一，以及可多 TU 定义的实体必须逐记号等价；`inline` 的核心语义是允许跨 TU 合并，而不是强制内联。
- 头文件放声明、`inline` 函数/变量与模板定义；共享变量用 C++17 `inline` 变量；需要 TU 私有状态才用 `static` 或匿名命名空间，`const`/`constexpr` 命名空间变量默认内部链接。
- 链接错误主要是未定义引用与重复定义，根因集中在漏编译源文件、头文件强定义、模板定义不可见、静态库顺序；`nm -C` 是定位这些问题的第一把工具。
- C++20 Modules 用 BMI 替代文本复制，提升隔离性与编译速度，但需要工具链与构建系统配合；先把 TU、ODR、链接属性吃透，再评估是否上模块。

## 动手练习与思考题

**练习 1（判断链接结果）**：项目由 `a.cpp`、`b.cpp` 和公共头文件 `config.hpp` 组成，两个 `.cpp` 都 `#include "config.hpp"`。请分别判断以下四种头文件写法的链接结果，并说明每个 TU 是否共享同一对象：

1. `int g_counter = 0;` 且 `b.cpp` 中写 `extern int g_counter;`；
2. `static int g_counter = 0;`；
3. `inline int g_counter = 0;`；
4. `const int g_counter = 0;`。

再说明：若 `config.hpp` 写成 `int g_counter = 0;`，但 `a.cpp` 只包含头文件、`b.cpp` 把 `g_counter` 声明成 `extern` 且不包含头文件，链接结果会怎样？

<details>
<summary>参考答案与解题思路</summary>

1. **`int g_counter = 0;` + `extern` 声明**：头文件在两个 TU 中各产生一次强定义；`b.cpp` 里的 `extern` 只是声明，无法消除同一 TU 中来自头文件的定义。链接器看到两份强符号，报 `multiple definition`。
2. **`static int g_counter = 0;`**：两个 TU 各自拥有内部链接的对象，链接成功但状态不共享。
3. **`inline int g_counter = 0;`**：C++17 inline 变量，两份符号被合并为一份，链接成功且全程序共享。
4. **`const int g_counter = 0;`**：命名空间作用域 `const` 默认内部链接，每个 TU 一份；需共享时改为 `inline constexpr` 或 `extern const` 加单一定义。

若 `a.cpp` 包含头文件而 `b.cpp` 只用 `extern` 声明、不包含头文件，则 `a.cpp` 生成唯一强定义，`b.cpp` 的未解析引用被链接器绑定过去，链接成功且两 TU 共享同一对象。这正说明“头文件只放声明、定义只出现一次”的价值。

</details>

**练习 2（读符号表定位问题）**：某 Linux 工程链接时报错，`nm -C` 显示 `main.o` 中有 `U make_plan(int)`、`U plan_hash(std::string const&)`，而 `plan.o` 中只有 `T plan_hash(std::string const&)` 和 `T make_plan_impl(int)`。请回答：这两个未解析符号分别可能是什么原因？给出至少两种修复方式，并说明如何验证修复。

<details>
<summary>参考答案与解题思路</summary>

`U make_plan(int)`：`main.o` 需要 `make_plan(int)` 的定义，但 `plan.o` 里只有 `make_plan_impl(int)`。可能是声明与定义名字不一致、定义所在源文件未参与链接、被条件编译跳过，或静态库排在 `main.o` 之前而未被拉入。

`U plan_hash(std::string const&)`：`plan.o` 里已有 `T plan_hash(std::string const&)`，说明 `plan.o` 可能根本没被链接，或 `main.o` 引用的是另一个重载/命名空间；若 `plan.o` 已链接，还需排查是否混入旧版本 `.o`。

修复与验证：补齐缺失定义或转发函数，把 `plan.cpp` 加入编译；调整 `.o`/库顺序，循环依赖可用 `--start-group`；重新编译后用 `nm -C main.o plan.o` 确认每个 `U` 都能找到 `T`，再执行链接。

</details>

**练习 3（ODR 违反的隐蔽性）**：`geometry.hpp` 定义：

```cpp
struct Point {
    int x, y;
#ifdef USE_DOUBLE
    double weight;
#endif
};
inline double norm(const Point& p) { return p.x + p.y; }
```

`render.cpp` 定义了 `USE_DOUBLE` 后包含该头文件并调用 `norm`；`physics.cpp` 未定义 `USE_DOUBLE` 也包含并调用 `norm`。两个文件都顺利编译，链接也通过。请解释为什么这是危险的 ODR 违反，并给出排查与修复建议。

<details>
<summary>参考答案与解题思路</summary>

两个 TU 看到的 `Point` 布局不同：`render.cpp` 中 `sizeof(Point)` 为 24（假设 `int` 4 字节、`double` 8 字节且对齐），`physics.cpp` 中为 16；`inline double norm(const Point&)` 的参数布局与成员偏移也不一致。类类型与 inline 函数在多个 TU 中定义必须等价；此处违反 ODR，属于 IFNDR。链接器可能只保留其中一个版本，运行时出现字段错位、越界读或数值漂移。

修复：不要用宏改变类布局，把配置集中到构建系统并保证所有 TU 一致；可将 `weight` 改为始终存在，或用模板参数区分 `PointD`/`PointF`；用 `-Wodr` 配合 LTO 检查跨 TU 类型不一致；不同布局的类应放进不同命名空间或模块。

</details>

**练习 4（把示例模块化）**：把本章多文件示例中的 `add`、`get_count` 与 `logger` 拆成一个 C++20 模块 `math`，要求导出 `add`、`get_count`、`Logger` 和 `logger()`，并让 `main.cpp` 通过 `import math;` 使用。给出模块接口、可能需要的实现单元拆分，以及一种可构建的命令序列；再说明 `inline int call_count` 应如何在模块中声明。

<details>
<summary>参考答案与解题思路</summary>

最小可运行版本可把声明与定义都放在接口单元：

```cpp
// math.cppm
export module math;

export inline int call_count = 0;

export int add(int a, int b) {
    ++call_count;
    return a + b;
}

export int get_count() { return call_count; }

export struct Logger { int id; };

export inline Logger& logger() {
    static Logger instance{7};
    return instance;
}
```

`main.cpp` 只需包含 `<iostream>` 并 `import math;`，然后调用 `add(2, 3)`、`get_count()` 与 `logger().id`。构建（Clang 17，已验证）：

```text
clang++ -std=c++20 -x c++-module --precompile math.cppm -o math.pcm
clang++ -std=c++20 -fmodule-file=math=math.pcm -c main.cpp -o main.o
clang++ -std=c++20 -c math.pcm -o math.o
clang++ -std=c++20 main.o math.o -o app
```

若要把接口与实现分离，可让接口单元只写 `export int add(int, int);`，再用 `module math;` 的实现单元写函数体；构建系统需按依赖顺序编译接口、实现与导入方。`call_count` 可写 `export inline int call_count = 0;` 供导入方共享，或写 `inline int call_count = 0;` 作为模块内部状态。模块接口不要用 include guard，`#include` 应放在 `module;` 之后的全局模块片段，或改用具名模块导入。

</details>
