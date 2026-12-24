---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 4
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 04 · 对象布局、vtable 与面向对象底层
summary: 用程序员视角拆解对象布局、vptr 与 vtable、多重继承的 this 调整、切片、运行时类型信息与静态多态；附对象布局实测、排错命令、面试速查和实战。
---

## 本章目标与前置知识

面向对象在语法层是“封装、继承、多态”，在机器层却是一组非常具体的布局与跳转：成员按什么顺序摆放、哪里插入 padding、对象里的隐藏指针指向什么、`Base*` 转成 `Derived*` 时地址要不要加减、`delete` 一个基类指针为什么会只析构一半。把这些问题看穿，才能解释对象为什么“变大”、虚调用为什么不能随意内联、对象切片为什么静默丢字段，以及 CRTP 为什么能在编译期完成多态。更重要的是，当线上出现“基类指针 delete 后泄漏”“按值传参后行为变了”“换个编译器就崩”时，你能从对象模型反推原因。

读完本章你应当能够：

- 计算常见结构体的 `sizeof`、`alignof` 与成员偏移，解释 padding 的来源，并说明空基类优化与 `alignas` 的作用。
- 画出 vptr → vtable → 虚函数的调用路径，解释虚调用开销、虚析构的必要性以及构造/析构期间虚调用的实际目标。
- 说明多重继承下各基类子对象的布局、`this` 指针调整与 thunk，以及菱形继承与虚继承如何共享虚基类。
- 识别对象切片，正确使用 `dynamic_cast`/`typeid`，并理解 RTTI 的运行时成本与限制。
- 用 CRTP 实现静态多态，比较它与虚函数在对象大小、内联、扩展性上的取舍，正确使用 `override`/`final`。
- 遇到析构只跑一半、按值传参丢多态、跨编译器 ABI 崩溃时，能用 `sizeof`/布局转储、`nm`、ASan 与调试器定位到对象模型层面的根因。

**前置知识**：第 2 章的 RAII 与析构顺序；第 3 章的值类别与移动构造。本章布局数据以 x86-64 为准；除特别说明外，偏移与 vtable 细节采用 GCC/Clang 的 Itanium ABI，MSVC ABI 数值会不同但原理一致。

## 程序员视角：这章用在哪

**性能与内存：对象布局是优化的第一现场。** 游戏引擎、图形/仿真、音视频、交易与数据管道里常有百万级对象——粒子、实体、订单、缓存节点。多态基类会让每个对象多一个 vptr（x86-64 上 8 字节），100 万个对象就多 8 MB；字段顺序带来的 padding 可能再浪费三分之一；AoS（对象数组）布局下，热循环扫过每个对象时会把不用的字段也拉进缓存行，换成 SoA（字段数组）往往比抠虚函数更有效。热路径上的虚调用不仅是一次间接跳转，还阻止内联，容易在火焰图里变成一串小函数与分支预测失败。先用 `perf`/火焰图量化，再决定是调字段顺序、用 EBO、做 `alignas(64)` 隔离热点，还是改数据导向布局；不要为了“看起来底层”随手加 `#pragma pack`。

**框架与接口：虚函数是插件、回调与测试替身的地基。** 插件接口、访问者、策略对象、依赖注入的 mock，都靠“基类指针/引用 + 虚函数表”在运行时切换实现；`virtual ~Base() = default;`、`override`、纯虚接口、`final` 是这套体系的日常语法。`dynamic_cast` 用于插件/消息类型识别或异常路径下的向下转换，但热路径应尽量避免；`-fno-rtti` 在游戏主机、嵌入式与部分性能敏感构建里很常见。另一端是 CRTP：第 2 章的 `enable_shared_from_this<Session>` 就是 CRTP；mixin 计数器、静态接口、表达式模板、热点数值组件也大量使用它，用编译期分派换掉 vptr 与间接调用。

**线上事故：对象模型出问题时，症状往往不像“对象模型”。** 基类析构非虚，`delete Base*` 只析构基类，派生类持有的 `std::string`/文件句柄/显存泄漏，ASan 可能报 `new-delete-type-mismatch` 或泄漏；`std::vector<Base>` 或按值传参发生切片，虚调用总是走到基类，日志看起来“多态没生效”；跨编译器/跨 Debug-Release 传递 C++ 对象，vtable 布局或 STL 布局不一致，崩溃调用栈停在某个虚函数或 `free`；对多态对象 `memset(this, 0)`/`memcpy` 直接把 vptr 抹掉，下一次虚调用就跳到野地址。看到“崩溃在虚调用、vptr 像被清空、只在一个构建组合下复现”，先怀疑 ABI、切片与生命周期，而不是业务逻辑。

- **后端/基础架构**：接口抽象与测试替身、插件/回调、跨模块对象边界；`dynamic_cast` 在请求分类里的成本；缓存节点按值还是按指针存。
- **游戏/图形/音视频**：百万实体布局、AoS/SoA、vptr 与缓存行、热循环去虚化（CRTP/`final`/variant）；对象大小直接影响帧预算。
- **嵌入式/主机**：`-fno-rtti`/`-fno-exceptions`、内存受限数组、关闭虚析构的多态设计（protected 析构、静态多态）；ABI 与打包格式。
- **面试**：vtable/vptr 布局、虚析构、对象切片、`override`/`final`、多重继承 `this` 调整、RTTI 成本、CRTP 与虚函数取舍，是 C++ 岗从初级到高级的高频题。
- **可以先跳过**：Itanium ABI 中 vtable 每个槽位的精确顺序、thunk 汇编、虚基偏移的完整算法、MSVC `vtordisp` 细节；先把“vptr 指向按类共享的 vtable、虚调用是间接跳转、多态基类析构要虚、按值存会切片、多重继承要调 this”这几条吃透。

## 对象布局：对齐、padding 与空基类优化

一个类对象在内存中至少包含：非静态数据成员、基类子对象；若类有虚函数，通常还会有一个隐藏的 **vptr**（虚表指针）。标准只规定成员的相对布局语义与可观察行为，并不规定 vptr 放在哪里、vtable 长什么样；但主流 ABI 都把 vptr 放在对象起始处（或各多态基类子对象起始处），以便通过基类指针访问时无需额外查找。

### 对齐、偏移与 padding

每个类型有尺寸 `sizeof(T)` 与对齐 `alignof(T)`。成员按声明顺序依次放置；每个成员的起始偏移必须是其对齐要求的整数倍，不够就插入 padding；放完最后一个成员后，对象总大小还要向上取整到最大成员/基类的对齐。因此**声明顺序会影响对象大小**：

- `struct BadOrder { char c; double d; int i; };`：`c` 在 0，`d` 需要 8 字节对齐，于是 1–7 填充，`d` 在 8–15，`i` 在 16–19，末尾再填 4 字节到 24。`sizeof` 为 24。
- `struct GoodOrder { double d; int i; char c; };`：`d` 在 0–7，`i` 在 8–11，`c` 在 12，末尾填 3 字节到 16。`sizeof` 为 16。

两者字段完全相同，只因为排列顺序不同，体积相差 8 字节。若有 100 万个对象，差值就是 8 MB；遍历时浪费的缓存行也更多。把“大对齐成员放前面、小成员放后面”作为常用习惯，但不要为了省几个字节牺牲可读性；真正敏感时用 `sizeof`/`alignof` 实测。

`offsetof(T, member)` 可以取得成员偏移，但它只对**标准布局类型**有标准保证；带虚函数、多访问控制或复杂基类的类型使用 `offsetof` 没有标准保证（条件支持）。跨平台序列化/缓存行布局尤其不能假设成员偏移固定：编译器、ABI、`#pragma pack` 都会改变布局。

<details>
<summary>数学推导（可选看）：成员偏移、padding 与 BadOrder/GoodOrder 手算</summary>

设第 $i$ 个成员的尺寸为 `sizeof(T_i)`、对齐为 `alignof(T_i)`，前一个成员结束于 `offset_{i-1} + size_{i-1}`。该成员的起始偏移必须向上取整到 `align_i` 的整数倍：

$$
\text{offset}_i = \left\lceil \frac{\text{offset}_{i-1} + \text{size}_{i-1}}{\text{align}_i} \right\rceil \times \text{align}_i
$$

放完最后一个成员后，整个对象的大小还要向上取整到所有成员/基类中最大对齐的倍数。

**BadOrder { char c; double d; int i; }**：`c` 在偏移 0，占 1 字节；`d` 要求 8 字节对齐，1 不是 8 的倍数，于是偏移 1 到 7 填充，`d` 放在 8 到 15；`i` 要求 4 字节对齐，前一个成员结束于 16，正好对齐，放在 16 到 19；对象最大对齐为 8，总大小 20 向上取整到 24。

**GoodOrder { double d; int i; char c; }**：`d` 在 0 到 7；`i` 在 8 到 11；`c` 在 12；总大小 13 向上取整到 8 的倍数，得到 16。

所以字段完全相同，仅因顺序不同，体积从 24 降到 16；对 100 万个对象就是 24 MB 与 16 MB 的差别。`alignas(64)` 的对象（如 `CacheLine`）会把对齐抬到 64，尺寸也取整到 64；它适合把频繁并发写的计数器隔离到不同缓存行，但数组里每个元素也各占 64 字节，别滥用。

</details>

### 空基类优化（EBO）

空类没有非静态数据成员，`sizeof(Empty)` 仍为 1，因为标准要求同一类型的两个对象地址不同。但当空类作为**基类**时，编译器可以让它不占空间，这就是空基类优化（Empty Base Optimization）：

- `struct WithBase : Empty { int i; };`：`Empty` 基类子对象不占存储，`sizeof` 为 4。
- `struct WithMember { Empty e; int i; };`：`e` 作为成员仍占 1 字节，随后 padding 到 `i` 的对齐，`sizeof` 为 8。

C++20 的 `[[no_unique_address]]` 可以把类似 EBO 的能力扩展到成员；C++17 及以前若想让空成员不占空间，常用“继承空类”或特化技巧。EBO 广泛用于标准库：无状态分配器、无状态删除器、比较器作为基类时，对象大小不会因为空基类而膨胀；`unique_ptr<T, EmptyDeleter>` 能保持 8 字节，正依赖于此。

```svg
<!-- caption: 图 4-1：BadOrder 与 GoodOrder 的 padding 对比，以及空基类优化的体积差异 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">对象布局：成员顺序、padding 与 EBO（x86-64，每格 1 字节）</text>

  <!-- BadOrder row -->
  <text x="24" y="80" font-size="11" font-weight="700" fill="var(--svg-ink)">BadOrder</text>
  <text x="24" y="96" font-size="10" fill="var(--svg-muted)">24 B</text>
  <rect x="150" y="58" width="24" height="38" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="162" y="82" text-anchor="middle" font-size="10" fill="var(--svg-amber)" font-family="var(--font-mono)">c</text>
  <rect x="174" y="58" width="168" height="38" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="258" y="82" text-anchor="middle" font-size="10" fill="var(--svg-muted)">padding 7 B</text>
  <rect x="342" y="58" width="192" height="38" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="438" y="82" text-anchor="middle" font-size="10.5" fill="var(--svg-green)" font-family="var(--font-mono)">double d（8 B）</text>
  <rect x="534" y="58" width="96" height="38" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="582" y="82" text-anchor="middle" font-size="10.5" fill="var(--svg-teal)" font-family="var(--font-mono)">int i（4 B）</text>
  <rect x="630" y="58" width="96" height="38" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="678" y="82" text-anchor="middle" font-size="10" fill="var(--svg-muted)">padding 4 B</text>
  <text x="150" y="114" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">offset: c=0, d=8, i=16; align=8</text>

  <!-- GoodOrder row -->
  <text x="24" y="162" font-size="11" font-weight="700" fill="var(--svg-ink)">GoodOrder</text>
  <text x="24" y="178" font-size="10" fill="var(--svg-muted)">16 B</text>
  <rect x="150" y="140" width="192" height="38" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="246" y="164" text-anchor="middle" font-size="10.5" fill="var(--svg-green)" font-family="var(--font-mono)">double d（8 B）</text>
  <rect x="342" y="140" width="96" height="38" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="390" y="164" text-anchor="middle" font-size="10.5" fill="var(--svg-teal)" font-family="var(--font-mono)">int i（4 B）</text>
  <rect x="438" y="140" width="24" height="38" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="450" y="164" text-anchor="middle" font-size="10" fill="var(--svg-amber)" font-family="var(--font-mono)">c</text>
  <rect x="462" y="140" width="72" height="38" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="498" y="164" text-anchor="middle" font-size="10" fill="var(--svg-muted)">padding 3 B</text>
  <text x="150" y="196" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">offset: d=0, i=8, c=12; align=8</text>

  <!-- EBO panel -->
  <rect x="24" y="216" width="752" height="128" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="238" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">空基类优化：继承不占空间，成员至少占 1 字节</text>

  <rect x="44" y="252" width="338" height="62" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="60" y="272" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">struct WithBase : Empty { int i; };</text>
  <rect x="60" y="282" width="60" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="90" y="297" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Empty 0 B</text>
  <rect x="120" y="282" width="72" height="22" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="156" y="297" text-anchor="middle" font-size="10" fill="var(--svg-teal)" font-family="var(--font-mono)">int i</text>
  <text x="208" y="297" font-size="10" fill="var(--svg-ink)">sizeof = 4</text>

  <rect x="404" y="252" width="352" height="62" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="420" y="272" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">struct WithMember { Empty e; int i; };</text>
  <rect x="420" y="282" width="36" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="438" y="297" text-anchor="middle" font-size="10" fill="var(--svg-muted)">e 1 B</text>
  <rect x="456" y="282" width="36" height="22" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="474" y="297" text-anchor="middle" font-size="10" fill="var(--svg-muted)">pad</text>
  <rect x="492" y="282" width="60" height="22" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="522" y="297" text-anchor="middle" font-size="10" fill="var(--svg-teal)" font-family="var(--font-mono)">int i</text>
  <text x="564" y="297" font-size="10" fill="var(--svg-ink)">sizeof = 8</text>

  <text x="400" y="334" text-anchor="middle" font-size="10" fill="var(--svg-muted)">注：对象总大小需向上取整到 alignof(T)；成员可用 alignas 调高对齐，避免用 #pragma pack 破坏可移植性与性能</text>
</svg>
```

### 用 `sizeof`、`alignof` 与 `offsetof` 验证布局

下面的程序在 x86-64 上实测成员偏移、对象大小、EBO 与 `alignas` 效果；`offsetof` 仅用于标准布局类型。

```cpp
#include <cstddef>
#include <iostream>
#include <type_traits>

struct BadOrder { char c; double d; int i; };
struct GoodOrder { double d; int i; char c; };
struct Empty {};
struct WithBase : Empty { int i; };
struct WithMember { Empty e; int i; };
struct alignas(64) CacheLine { int value; };

int main() {
    std::cout << "BadOrder:  size=" << sizeof(BadOrder)
              << ", align=" << alignof(BadOrder) << '\n';
    std::cout << "  offsets c/d/i=" << offsetof(BadOrder, c) << '/'
              << offsetof(BadOrder, d) << '/'
              << offsetof(BadOrder, i) << '\n';
    std::cout << "GoodOrder: size=" << sizeof(GoodOrder)
              << ", align=" << alignof(GoodOrder) << '\n';
    std::cout << "  offsets d/i/c=" << offsetof(GoodOrder, d) << '/'
              << offsetof(GoodOrder, i) << '/'
              << offsetof(GoodOrder, c) << '\n';
    std::cout << "WithBase:   size=" << sizeof(WithBase)
              << ", align=" << alignof(WithBase) << '\n';
    std::cout << "WithMember: size=" << sizeof(WithMember)
              << ", align=" << alignof(WithMember)
              << ", offsetof(Empty)=" << offsetof(WithMember, e)
              << ", offsetof(int)=" << offsetof(WithMember, i) << '\n';
    std::cout << "CacheLine:  size=" << sizeof(CacheLine)
              << ", align=" << alignof(CacheLine) << '\n';
    std::cout << "BadOrder is standard-layout: " << std::is_standard_layout_v<BadOrder> << '\n';
    std::cout << "1M objects bytes: BadOrder=" << sizeof(BadOrder) * 1000000ULL
              << ", GoodOrder=" << sizeof(GoodOrder) * 1000000ULL << '\n';
}
```

预期输出：

```text
BadOrder:  size=24, align=8
  offsets c/d/i=0/8/16
GoodOrder: size=16, align=8
  offsets d/i/c=0/8/12
WithBase:   size=4, align=4
WithMember: size=8, align=4, offsetof(Empty)=0, offsetof(int)=4
CacheLine:  size=64, align=64
BadOrder is standard-layout: 1
1M objects bytes: BadOrder=24000000, GoodOrder=16000000
```

EBO 让 `WithBase` 只需 4 字节，而未优化的空成员让 `WithMember` 变成 8 字节；`alignas(64)` 把结构体对齐到缓存行边界，适合隔离并发热点，但也会增大数组占用。偏移与大小依赖 ABI 和编译选项，跨平台时应在目标平台上实测，不要凭“常识”硬编码。

### 对象的实际构成：数据 + vptr + padding

非多态类通常只有数据成员与 padding；多态类会在每个多态基类子对象中放一个 vptr。以 `struct D : B1, B2 { int c; }`、两个基类都有虚函数为例，对象里出现两个 vptr：B1 子对象一个，B2 子对象一个，`c` 跟在后面。因此 `sizeof(D)` 不只是 `int` 的和，还包含 vptr、基类布局与对齐填充。下一节会看到，vptr 正是虚调用与 RTTI 的入口。

## vtable 与 vptr：虚调用如何发生

当类声明了至少一个虚函数（或继承了虚函数），编译器会为类生成一张**虚函数表（vtable）**，每个对象则含有一个指向该表的 **vptr**。典型布局中，vtable 包含：偏移到完整对象的 `offset-to-top`、RTTI 指针、各虚函数的地址（包括虚析构函数的 complete/deleting 两个入口）。同一类的所有对象共享同一张表；对象只多存一个 vptr，而不是每个对象一张表。

一次 `p->speak()` 的机器级过程大致是：

1. 从 `p` 指向的对象中读取 vptr；
2. 根据 `speak` 在 vtable 中的固定槽位读取函数地址；
3. 以 `p` 作为 `this` 调用该地址，必要时先做 `this` 调整（多重继承/虚继承）。

因此，虚调用是**间接调用**：编译器通常无法内联它（除非借助 `final`、LTO 或已知动态类型去虚化），间接跳转还会降低分支预测成功率。每个多态对象多出 8 字节 vptr（x86-64），每个类多一张表；对多数业务可接受，但在每帧数十万次的热点或对象体积敏感处，可考虑值语义、CRTP 或数据导向设计。

### 虚析构：为什么基类必须考虑它

若通过基类指针删除派生类对象（`Base* p = new Derived(); delete p;`），**如果 `Base` 的析构函数不是虚函数，行为是未定义的**：通常只调用 `Base::~Base()`，`Derived` 的成员不会被析构，`Derived` 自己申请的堆内存泄漏，`operator delete` 还可能按错误的尺寸释放。若 `Base::~Base()` 是虚函数，删除表达式会通过 vtable 找到 `Derived` 的 deleting destructor：先执行 `~Derived()`（再自动调用 `~Base()`），再释放完整对象的内存。

因此规则是：**只要一个类会被用作多态基类、且可能通过基类指针 `delete`，其析构函数就应是 `public` 且 `virtual`**（`virtual ~Base() = default;`）。若基类不打算被多态删除，可以把析构函数设为 `protected` 非虚；现代 C++ 更推荐用 `unique_ptr<Base>` 且确保基类有虚析构。虚析构会引入 vptr，也会改变对象大小与是否可平凡复制，不能盲目给所有类加。

### `override`、`final` 与纯虚函数

- **`override`**：派生类函数声明末尾写 `override`，编译器检查它确实覆盖了基类虚函数；签名不匹配（如漏了 `const`、参数类型不同）会编译报错，而不是悄悄变成一个新函数。
- **`final`**：修饰虚函数表示禁止后续派生类覆盖；修饰类表示禁止继承。它能表达设计意图，并在已知类型时帮助编译器去虚化（例如 `Derived` 为 `final`，通过 `Derived` 调用虚函数可静态绑定）。
- **纯虚函数** `virtual void f() = 0;`：使类成为抽象类；派生类必须实现所有纯虚函数才能实例化。构造函数/析构函数中调用纯虚函数是未定义行为（通常表现为链接到 `__cxa_pure_virtual` 后终止），不要在基类构造/析构里依赖派生实现。
- **`override` 不改变函数语义**，只是安全网；**`final` 不改变虚调用本身**，只限制覆盖与继承；把类标 `final` 后，对象通常仍带 vptr，除非编译器能证明整个程序没有通过基类指针访问它。

### 构造/析构期间的虚调用

构造与析构期间，对象的动态类型是“当前正在构造/析构的类”，而不是最终派生类：

- 执行 `Base` 构造函数时，vptr 指向 `Base` 的 vtable；此时调用虚函数会分派到 `Base` 的版本，不会调用 `Derived` 的覆盖版本。
- `Derived` 构造函数体执行前，vptr 被切换为 `Derived` 的 vtable；此后虚调用才分派到 `Derived`。
- 析构时相反：先执行 `~Derived()`（vptr 为 `Derived`），进入 `~Base()` 后 vptr 切回 `Base`，再调用虚函数会分派到 `Base`。

这也解释了为什么在基类构造函数里调用虚函数无法“让派生类先初始化”：派生类成员还没构造，调用其覆盖版本会访问未初始化状态。异常场景同理：若构造函数抛出，已完整构造的基类与成员会析构，派生类自身析构函数不执行；此时虚调用仍只到当前已构造的层次。析构函数默认 `noexcept`，在栈展开中抛出会直接终止程序；不要在析构函数中调用可能抛出或依赖派生对象的虚函数。

下面的程序把构造/析构期虚调用、普通虚调用、RTTI、对象切片与虚析构放在一起。`Derived` 标记为 `final`，`override` 保证覆盖关系正确。

```cpp
#include <iostream>
#include <memory>
#include <typeinfo>

struct Base {
    Base() {
        std::cout << "Base() -> ";
        tag();
    }
    virtual ~Base() {
        std::cout << "~Base() -> ";
        tag();
    }
    virtual void tag() const { std::cout << "Base::tag\n"; }
    virtual void speak() const { std::cout << "Base::speak\n"; }
};

struct Derived final : Base {
    int payload = 42;
    Derived() { std::cout << "Derived()\n"; }
    ~Derived() override { std::cout << "~Derived()\n"; }
    void tag() const override { std::cout << "Derived::tag\n"; }
    void speak() const override {
        std::cout << "Derived::speak payload=" << payload << '\n';
    }
};

int main() {
    std::cout << "[construct]\n";
    std::unique_ptr<Base> p = std::make_unique<Derived>();

    std::cout << "[dispatch]\n";
    p->speak();
    p->tag();

    std::cout << "[RTTI]\n";
    const Base& ref = *p;
    std::cout << "typeid(ref)==typeid(Derived): "
              << (typeid(ref) == typeid(Derived)) << '\n';
    if (auto* d = dynamic_cast<Derived*>(p.get())) {
        std::cout << "dynamic_cast ok, payload=" << d->payload << '\n';
    }

    std::cout << "[slice]\n";
    {
        Base sliced = *p;
        sliced.speak();
    }

    std::cout << "[destroy]\n";
}
```

预期输出：

```text
[construct]
Base() -> Base::tag
Derived()
[dispatch]
Derived::speak payload=42
Derived::tag
[RTTI]
typeid(ref)==typeid(Derived): 1
dynamic_cast ok, payload=42
[slice]
Base::speak
~Base() -> Base::tag
[destroy]
~Derived()
~Base() -> Base::tag
```

逐段解读：

- `[construct]` 中 `Base()` 内调用 `tag()` 输出 `Base::tag`：派生部分尚未构造，vptr 还指向 `Base` 的 vtable。
- `[dispatch]` 中 `p->speak()` 走虚表，输出 `Derived::speak`；`p` 本身是 `unique_ptr<Base>`，但删除时因 `Base` 有虚析构，能正确执行 `~Derived()`。
- `[slice]` 中 `Base sliced = *p;` 发生**对象切片**：只拷贝 `Base` 子对象，vptr 指向 `Base` 的 vtable，`payload` 丢失；`sliced.speak()` 调用 `Base::speak`。离开作用域时 `~Base()` 调用 `tag()` 仍分派到 `Base::tag`。
- `[destroy]` 先输出 `~Derived()`，再进入 `~Base()`；进入基类析构后虚调用恢复到 `Base` 层次。若这里把 `~Base()` 改成非虚，`delete p` 通常不会调用 `~Derived()`，`payload` 与派生资源即泄漏/未定义行为。

```svg
<!-- caption: 图 4-2：vptr 到 vtable 的虚调用通路，以及多重继承下 B2* 到 D* 的 this 指针调整 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">vptr → vtable 的虚调用，以及多重继承的 this 调整</text>

  <!-- Left panel: dispatch -->
  <rect x="18" y="46" width="376" height="184" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="206" y="68" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">虚调用：对象里只存 vptr，函数表按类共享</text>

  <rect x="36" y="84" width="150" height="88" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="111" y="102" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">Derived 对象</text>
  <rect x="46" y="110" width="56" height="26" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="74" y="127" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">vptr</text>
  <rect x="112" y="110" width="64" height="26" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="144" y="127" text-anchor="middle" font-size="10" fill="var(--svg-teal)" font-family="var(--font-mono)">payload</text>
  <text x="111" y="158" text-anchor="middle" font-size="10" fill="var(--svg-muted)">offset 0 起为 vptr（典型实现）</text>

  <rect x="252" y="78" width="126" height="146" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="315" y="96" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">vtable for Derived</text>
  <rect x="260" y="104" width="110" height="24" rx="3" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="315" y="120" text-anchor="middle" font-size="10" fill="var(--svg-muted)">RTTI / offset-to-top</text>
  <rect x="260" y="132" width="110" height="24" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="315" y="148" text-anchor="middle" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">speak → D::speak</text>
  <rect x="260" y="160" width="110" height="24" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="315" y="176" text-anchor="middle" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">tag → D::tag</text>
  <rect x="260" y="188" width="110" height="24" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="315" y="204" text-anchor="middle" font-size="10" fill="var(--svg-amber)" font-family="var(--font-mono)">~Derived (complete/deleting)</text>

  <line x1="102" y1="123" x2="250" y2="123" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <polygon points="244,118 252,123 244,128" fill="var(--svg-rose)"/>
  <text x="176" y="115" text-anchor="middle" font-size="10" fill="var(--svg-rose)">读 vptr</text>
  <text x="206" y="220" text-anchor="middle" font-size="10" fill="var(--svg-muted)">p->speak()：取 vptr → 索引槽位 → 以 p 为 this 间接调用</text>

  <!-- Right panel: multiple inheritance -->
  <rect x="406" y="46" width="376" height="184" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="594" y="68" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">多重继承：每个多态基类子对象各有一个 vptr</text>

  <text x="424" y="94" font-size="10" fill="var(--svg-muted)">D : B1, B2</text>
  <rect x="460" y="84" width="180" height="122" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <rect x="470" y="92" width="160" height="32" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="550" y="112" text-anchor="middle" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">B1: vptr1 | a  (offset 0)</text>
  <rect x="470" y="128" width="160" height="32" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="550" y="148" text-anchor="middle" font-size="10" fill="var(--svg-amber)" font-family="var(--font-mono)">B2: vptr2 | b  (offset 16)</text>
  <rect x="470" y="164" width="160" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="550" y="184" text-anchor="middle" font-size="10" fill="var(--svg-teal)" font-family="var(--font-mono)">int c (offset 28)</text>

  <line x1="650" y1="144" x2="700" y2="144" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <polygon points="694,139 702,144 694,149" fill="var(--svg-amber)"/>
  <text x="704" y="132" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-amber)">B2*</text>
  <text x="704" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">指向 +16</text>
  <text x="594" y="224" text-anchor="middle" font-size="10" fill="var(--svg-muted)">B2*→D*：编译器把 this 减去 16；反过来 D*→B2* 加 16</text>

  <!-- Bottom note -->
  <rect x="18" y="246" width="764" height="96" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="268" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">虚继承与 ABI 提醒</text>
  <text x="40" y="290" font-size="10.5" fill="var(--svg-ink)">• 菱形继承中，虚基类 VBase 在完整对象里只保留一份；VB1*/VB2* 转 VBase* 需从 vtable 读取虚基偏移，偏移随完整对象变化。</text>
  <text x="40" y="312" font-size="10.5" fill="var(--svg-ink)">• vptr 位置、vtable 槽位、虚基偏移都由 ABI 规定：x86-64 Itanium 与 MSVC 的数值不同，不能跨编译器硬编码。</text>
  <text x="40" y="332" font-size="10" fill="var(--svg-muted)">• 通过 B2* 调用 D::g 时，vtable 中的 thunk 先调整 this，再跳转；这就是“虚调用开销”中的隐藏成本。</text>
</svg>
```

## 多重继承、虚继承与 `this` 指针调整

单继承时，派生类对象通常把基类子对象放在偏移 0，`Derived*` 与 `Base*` 的地址常常相同，`this` 几乎不用调整。多重继承打破了这个便利：`struct D : B1, B2` 的对象里既有 B1 子对象也有 B2 子对象，二者不可能都位于偏移 0；指向 B2 子对象的 `B2*` 与指向完整对象的 `D*` 地址不同。于是：

- `D*` → `B1*`：通常加 0；
- `D*` → `B2*`：加上 B2 子对象的偏移（上例为 16）；
- `B2*` → `D*`：减去该偏移（`static_cast` 会做这个调整）；
- 通过 `B2*` 调用 `D` 覆盖的虚函数 `g` 时，调用点拿到的是“B2 子对象地址”，而函数体需要“D 完整对象地址”；vtable 中放的不是直接的 `D::g` 地址，而是一个 **thunk**：先 `this -= 16`，再跳到 `D::g`。

这就是为什么“基类指针调虚函数”在多重继承下比单继承更贵：除了间接调用，还可能多一次地址调整。`dynamic_cast` 在跨越继承图时也需要类似调整与运行时类型检查，成本更高；能静态确定转换关系时优先 `static_cast`。

### 菱形继承与虚继承

设 `B` 与 `C` 都继承 `A`，`D` 同时继承 `B`、`C`。若使用普通继承，`D` 中会有两份 `A` 子对象：`D` 访问 `A` 的成员时产生歧义，`B*` 与 `C*` 看到的 “A” 也不是同一个对象。**虚继承**用 `virtual` 声明共享：`struct B : virtual A`、`struct C : virtual A`、`struct D : B, C`，此时 `D` 中只保留一份 `A` 子对象，但访问 `A` 的成员需要通过虚基偏移间接寻址，布局与构造顺序也更复杂。

下面的程序用两组继承验证布局：`D : B1, B2` 的 B2 子对象偏移 16；`VD : VB1, VB2` 中 `VBase` 只保留一份，位于偏移 32。`standalone` 的 `VB1` 中 `VBase` 在 12，而在 `VD` 中 `VB1` 的虚基偏移变成 32——**虚基偏移取决于完整对象**，因此不能把某个偏移写死。

```cpp
#include <cstddef>
#include <iostream>

struct B1 {
    virtual ~B1() = default;
    virtual void f() { std::cout << "B1::f\n"; }
    int a = 1;
};
struct B2 {
    virtual ~B2() = default;
    virtual void g() { std::cout << "B2::g\n"; }
    int b = 2;
};
struct D : B1, B2 {
    int c = 3;
    void f() override { std::cout << "D::f\n"; }
    void g() override { std::cout << "D::g\n"; }
};
struct VBase { int v = 10; };
struct VB1 : virtual VBase { int x = 11; };
struct VB2 : virtual VBase { int y = 12; };
struct VD : VB1, VB2 { int z = 13; };

template <typename To, typename From>
std::ptrdiff_t offset_of(const From& obj) {
    return reinterpret_cast<const char*>(static_cast<const To*>(&obj))
         - reinterpret_cast<const char*>(&obj);
}

int main() {
    std::cout << "sizeof(B1)=" << sizeof(B1)
              << ", sizeof(B2)=" << sizeof(B2)
              << ", sizeof(D)=" << sizeof(D) << '\n';

    D d;
    std::cout << "D: B1 offset=" << offset_of<B1>(d)
              << ", B2 offset=" << offset_of<B2>(d) << '\n';
    B2* b2 = &d;
    D* back = static_cast<D*>(b2);
    std::cout << "B2* -> D*: from="
              << reinterpret_cast<const char*>(b2) - reinterpret_cast<const char*>(&d)
              << " to="
              << reinterpret_cast<const char*>(back) - reinterpret_cast<const char*>(&d)
              << '\n';

    std::cout << "sizeof(VBase)=" << sizeof(VBase)
              << ", sizeof(VB1)=" << sizeof(VB1)
              << ", sizeof(VD)=" << sizeof(VD) << '\n';
    VD vd;
    VB1* vb1 = &vd;
    std::cout << "VD: VB1 offset=" << offset_of<VB1>(vd)
              << ", VB2 offset=" << offset_of<VB2>(vd)
              << ", VBase offset=" << offset_of<VBase>(vd) << '\n';
    (void)vb1;
    VB1 standalone;
    std::cout << "standalone VB1: VBase offset="
              << offset_of<VBase>(standalone) << '\n';
}
```

在 x86-64 Itanium ABI（GCC/Clang）下输出为：

```text
sizeof(B1)=16, sizeof(B2)=16, sizeof(D)=32
D: B1 offset=0, B2 offset=16
B2* -> D*: from=16 to=0
sizeof(VBase)=4, sizeof(VB1)=16, sizeof(VD)=40
VD: VB1 offset=0, VB2 offset=16, VBase offset=32
standalone VB1: VBase offset=12
```

注意 `offset_of` 通过 `reinterpret_cast<const char*>` 做字节地址差，这是查看 ABI 布局的常用手段，但对非标准布局/不相关指针做减法属于实现相关行为；生产代码不要依赖这种偏移，跨平台通信更不能直接 `memcpy` 对象或假定 vtable 地址。MSVC x64 的布局会不同（例如本机 VS2022 下 `sizeof(D)=40`、`sizeof(VD)=48`、`VBase` 在 `VD` 中偏移 40）；原理仍是“多态基类各有 vptr、虚基类共享一份、指针转换需调整”。这也提醒我们：**ABI 是编译器与平台的契约，不是 C++ 标准规定的对象二进制格式**。

<details>
<summary>数学推导（可选看）：多重继承的偏移、thunk 与虚基偏移从哪来</summary>

在 x86-64 Itanium ABI 下，多态子对象开头放 vptr（8 字节），再放数据成员，并按最大对齐补齐；派生类可以复用非 POD 基类尾部的 padding。按这个规则看两组类型。

**第一组：`D : B1, B2`**

- `B1` 子对象：vptr 占 0–7，`int a` 在 8–11，尾部补齐到 16；它的非虚部分是 12 字节，整体按 8 对齐后占 16 字节。
- `B2` 子对象必须 8 字节对齐，不能放在 12，于是从 16 开始：vptr 在 16–23，`int b` 在 24–27；非虚部分同样是 12 字节，到 28 结束。
- `D` 自己的 `int c` 复用 B2 子对象尾部的 padding，放在 28–31；对象总大小 32，`alignof(D)` 为 8。这解释了 `sizeof(B1)=16`、`sizeof(B2)=16`、`sizeof(D)=32` 以及 B2 子对象偏移 16。
- `B2*` 指向 `D+16`，`D*` 指向 `D+0`。`static_cast<D*>(b2)` 会减 16；通过 `B2*` 调用 `D::g` 时，vtable 里放的是 thunk：先把 `this` 减 16，再跳到 `D::g`。

**第二组：`VD : VB1, VB2`，`VB1`/`VB2` 虚继承 `VBase`**

- `VBase` 只有一个 `int v`，大小 4；`VB1` 自己加 `int x`，独立对象时布局为 vptr（8）+ x（4）+ VBase（4），共 16，VBase 在 12；`VB2` 同理。
- 在 `VD` 中，`VB1` 子对象在 0：vptr 0–7、x 8–11；`VB2` 因 8 字节对齐放在 16：vptr 16–23、y 24–27；`z` 复用尾部 padding 放在 28–31；虚基 `VBase` 被推迟到所有非虚部分之后，放在 32–35；总大小 36 向上取整到 40。这与输出 `VB1=0, VB2=16, VBase=32, sizeof(VD)=40` 一致。
- 虚基偏移不是常量：独立 `VB1` 中 `VBase` 在 12，而在 `VD` 中它在 32。编译器把虚基偏移写进 vtable，由“完整对象是什么”决定；所以 `VB1*` 与 `VBase*` 之间的转换不能靠固定字节偏移硬编码，只能让编译器读 vtable。MSVC 的 vtable 布局与数值不同，但“多态基类各有 vptr、虚基共享一份、转换需调整”的原理一致。

</details>

### 虚继承的构造顺序与菱形陷阱

虚基类由**最派生类**负责初始化：在 `VD` 的构造函数中，`VBase` 的虚基类子对象先于 `VB1`、`VB2` 构造；`VB1`、`VB2` 的构造函数中若在初始化列表写了 `VBase(...)`，编译器会忽略它们对虚基类的初始化（因为不是最派生类）。析构顺序相反：先 `VD` 自身，再 `VB2`、`VB1`，最后 `VBase`。若菱形结构中每层都需要访问 `VBase`，要清楚“谁负责初始化”“谁负责清理”，否则容易出现重复初始化或资源所有权混乱。

多重继承还常带来名称歧义：`D` 同时继承两个都有 `foo()` 的基类时，`d.foo()` 编译报歧义，需要在 `D` 中重写 `foo()` 或显式写 `b1.foo()`。虚继承不能消除名称歧义，只消除对象重复；若 `B` 与 `C` 都覆盖了 `A` 的虚函数且 `D` 不覆盖，`D` 调用该函数仍可能有歧义（取决于继承路径）。设计接口时优先单继承 + 组合，只有在确实需要“接口混入”或菱形共享状态时才使用多重/虚继承。

## 对象切片、RTTI 与运行时分派

### 对象切片：值语义与多态不可兼得

**对象切片（object slicing）** 指把派生类对象按值赋给基类对象（或按值传参、按值返回），编译器只拷贝基类子对象，派生类新增的成员与 vptr 被截掉：

```cpp
Derived d;
Base b = d;          // 切片：b 的 vptr 指向 Base 的 vtable，payload 丢失
void take(Base b);   // 按值传参同样切片
take(d);             // 内部调用 Base 的虚函数
```

切片不是未定义行为，而是值语义的必然结果：`Base` 的拷贝构造只知道自己有哪些成员；它不会、也无法复制派生部分。要保留多态，必须传引用/指针，或使用 `unique_ptr<Base>`/`shared_ptr<Base>`（配合虚析构）管理堆对象。标准容器 `std::vector<Base>` 会切片，应改为 `std::vector<std::unique_ptr<Base>>`；若确实需要值语义的多态，可考虑类型擦除（type erasure）或 `std::variant`，而不是继承值类型。把基类设计成抽象类（含纯虚函数）还能让 `Base b;` 与 `std::vector<Base>` 直接编译失败，从类型系统上堵住切片；把基类拷贝构造设为 `protected` 或删除也能拦截按值拷贝，但要注意派生类自身是否还需要可拷贝。

### RTTI：`dynamic_cast` 与 `typeid`

C++ 运行时类型信息（RTTI）主要提供两种能力：

- **`dynamic_cast<T*>(p)` / `dynamic_cast<T&>(r)`**：在继承层次中做安全的向下转换、交叉转换或向上转换。源类型必须是多态类型（至少有一个虚函数），因为需要 vtable 中的 RTTI 指针来判断动态类型。指针转换失败返回 `nullptr`；引用转换失败抛出 `std::bad_cast`。向上转换（派生→基类）通常可直接 `static_cast`，无需 RTTI；向下转换失败若用 `static_cast` 则是未定义行为。
- **`typeid(expr)`**：返回 `const std::type_info&`。若 `expr` 是多态类型的 glvalue，得到**动态类型**；否则得到静态类型。`typeid(*p)` 当 `p` 为空指针时抛 `std::bad_typeid`；操作数涉及类类型时，该类必须完整定义。`type_info::name()` 的字符串是实现相关的（常为 mangled name），不要用于跨平台展示；比较应使用 `==`/`hash_code`。

RTTI 的成本主要在 `dynamic_cast`：它需要遍历继承图/读取 vtable 中的类型信息，通常远慢于一次虚调用，热路径上应避免频繁使用；`typeid` 比较也需读取 RTTI 指针。若编译时关闭 RTTI（如 `-fno-rtti`），`dynamic_cast`/`typeid` 对多态类型的使用会受限，设计接口时应先明确是否需要运行时反射。前面 `dispatch` 程序演示了 `typeid(ref) == typeid(Derived)` 与 `dynamic_cast<Derived*>(p.get())` 的成功路径；若基类没有虚函数，`dynamic_cast` 根本无法通过编译。

**替代方案**：若派生类数量固定且可枚举，用 `enum class Kind` + `switch` 或 `std::variant` 做静态分派，往往比 RTTI 更快、更可控；若必须跨模块扩展插件，RTTI/虚接口更合适。不要把 `dynamic_cast` 当作“类型检查的万能胶”；每增加一个派生类型都去 `if (auto* p = dynamic_cast<Derived*>(base))` 往往意味着多态接口设计不完整。

## CRTP 与静态多态

**CRTP（Curiously Recurring Template Pattern，奇异递归模板模式）** 让基类以派生类为模板参数，例如 `template <typename Derived> struct Shape`，在成员里通过 `static_cast<const Derived*>(this)->area_impl()` 调用派生实现，派生类再写 `struct Circle : Shape<Circle>`。

`Shape<Circle>::area()` 在编译期知道 `Derived = Circle`，直接静态调用 `Circle::area_impl()`，通常能内联，不需要 vptr/vtable，也没有间接调用；如果派生类忘了实现 `area_impl`，编译期直接报错。对象大小也体现差异：`Shape<Circle>` 是空基类，`sizeof(Circle)` 只包含 `double r`；而 `VShape` 有 vptr，`sizeof(VCircle)` 多一个指针。下面的完整程序同时对比 CRTP 与虚函数。

```cpp
#include <iostream>

template <typename Derived>
struct Shape {
    double area() const {
        return static_cast<const Derived*>(this)->area_impl();
    }
    void describe() const {
        std::cout << "area=" << area() << '\n';
    }
};

struct Circle : Shape<Circle> {
    double r = 2.0;
    double area_impl() const { return 3.14159 * r * r; }
};

struct Square final : Shape<Square> {
    double side = 3.0;
    double area_impl() const { return side * side; }
};

struct VShape {
    virtual ~VShape() = default;
    virtual double area() const = 0;
};

struct VCircle final : VShape {
    double r = 2.0;
    double area() const override { return 3.14159 * r * r; }
};

int main() {
    std::cout << "sizeof(Shape<Circle>)=" << sizeof(Shape<Circle>)
              << ", sizeof(Circle)=" << sizeof(Circle) << '\n';
    std::cout << "sizeof(VShape)=" << sizeof(VShape)
              << ", sizeof(VCircle)=" << sizeof(VCircle) << '\n';

    Circle c;
    c.describe();
    Square s;
    s.describe();

    VCircle vc;
    VShape& ref = vc;
    std::cout << "VCircle virtual area=" << ref.area() << '\n';
}
```

预期输出：

```text
sizeof(Shape<Circle>)=1, sizeof(Circle)=8
sizeof(VShape)=8, sizeof(VCircle)=16
area=12.5664
area=9
VCircle virtual area=12.5664
```

CRTP 适合编译期多态（运算符重载、比较/哈希混入、对象计数、访问者）、需要强制内联的热点与零 vptr 开销的库组件。它的代价：

- **不能异构存放**：`Shape<Circle>` 与 `Shape<Square>` 没有公共基类，不能放进 `vector<Shape*>`；需要异构时仍要虚接口、`variant` 或类型擦除。
- **模板实例化膨胀**：每个派生类生成一套基类代码，编译时间与二进制体积可能上升。
- **约束与转换靠约定**：派生类只需“碰巧”有 `area_impl`，错误信息可能很长；`static_cast` 向下转换也依赖正确继承，可用 Concepts 或 `static_assert` 加强约束。
- **无法运行时切换**：CRTP 在编译期固定；虚函数可按动态类型分派。

`final` 与 CRTP 常配合使用：`struct Square final : Shape<Square>` 明确不再派生，便于编译器优化；虚函数体系的 `final` 则用于封住覆盖或类继承。两者都服务于“把运行期决策提前到编译期”的设计目标，但 `final` 只是限制与优化提示，不会让所有虚调用自动消失。第 2 章的 `enable_shared_from_this<Session>` 就是 CRTP 的一个标准库例子：基类通过模板参数知道派生类型，从而在 `shared_from_this()` 里返回正确的 `shared_ptr<Derived>`；它不需要 vptr，也避免了运行时类型判断。

| 维度 | 虚函数 | CRTP |
| --- | --- | --- |
| 分派时机 | 运行期，按动态类型 | 编译期，按模板实参 |
| 对象开销 | 每个多态子对象一个 vptr | 通常零额外存储（空基类） |
| 调用开销 | 间接调用；可能无法内联 | 直接调用，易于内联 |
| 异构容器 | 支持 `Base*`/`Base&` | 不支持，需 `variant`/类型擦除 |
| 扩展方式 | 新增派生类即可，接口稳定 | 新增派生类会实例化模板；接口需编译期可见 |
| 编译成本 | 较低 | 每实例化一份，可能膨胀 |
| 典型用途 | 插件、框架接口、运行时多态 | 运算符混入、静态接口、热点数值组件 |

## 面试高频与速查

**Q：vptr 和 vtable 分别是什么？一次虚调用发生什么？对象会因此变大吗？**

A：类声明了虚函数（或继承虚函数）后，编译器为这个类生成一张 vtable，里面通常有 offset-to-top、RTTI 指针和各个虚函数槽位（虚析构通常有 complete/deleting 两个入口）；同一类的对象共享同一张表。每个多态对象（更准确地说，每个多态基类子对象）里有一个 vptr 指向那张表。调用 `p->f()` 时：从对象读出 vptr → 按固定槽位取函数地址 → 以 `p` 为 `this` 间接调用，多重继承时可能还要先调整 `this`。成本是间接跳转、难以内联、可能分支预测失败；对象按 x86-64 计每个多态子对象多 8 字节。`final`、已知动态类型、LTO 可能帮助去虚化，但不是保证。

**Q：为什么多态基类的析构函数要是 `virtual`？基类析构非虚会怎样？**

A：通过基类指针 `delete` 派生对象时，若基类析构非虚，行为未定义：通常只执行 `Base::~Base()`，派生类成员不会析构，派生类持有的内存/句柄泄漏，释放尺寸也可能不对；ASan 常能报 `new-delete-type-mismatch` 或泄漏。写成 `virtual ~Base() = default;` 后，删除表达式会通过 vtable 找到派生类的 deleting destructor，先析构派生部分再析构基类并正确释放。若基类根本不打算被多态删除，可把析构设为 `protected` 非虚；用 `unique_ptr<Base>` 管理派生对象时同样要求虚析构（或自定义删除器）。不要给所有类无脑加虚析构：它会引入 vptr、改变布局与是否可平凡复制。

**Q：`override` 和 `final` 各自解决什么问题？纯虚函数在构造/析构里调用会怎样？**

A：`override` 让编译器检查函数确实覆盖了基类虚函数，漏 `const`、参数类型不同、基类函数不是虚函数都会报错；不写 `override` 时签名不匹配会悄悄变成新函数，虚调用仍走基类，这是经典 bug。`final` 修饰虚函数禁止再覆盖，修饰类禁止继承，并给编译器更多去虚化机会，但它本身不保证消除虚调用。纯虚函数 `= 0` 使类抽象；在基类构造/析构中调用纯虚函数是未定义行为（常见表现是跳到 `__cxa_pure_virtual` 后终止），因为此时派生类要么还没构造、要么已经析构，不能依赖派生实现。

**Q：对象切片是什么？怎么避免？**

A：把派生对象按值赋给基类对象、按值传参/返回，或放进 `vector<Base>`，只会拷贝基类子对象（包括基类的 vptr），派生成员与覆盖函数丢失，虚调用退回基类版本。这不是 UB，而是值语义的必然结果。避免方式：多态对象用 `const Base&`/`Base*`/`unique_ptr<Base>` 传递和存储；值语义多态用 `std::variant` 或类型擦除；把基类设为抽象类可在编译期阻止直接定义基类对象；将基类拷贝构造设为 `protected`/删除也能拦切片，但要评估派生类拷贝需求。

**Q：多重继承下 `B2*` 和 `D*` 为什么地址不同？thunk 是什么？**

A：每个多态基类子对象各有一个 vptr，`B2` 子对象不在偏移 0（示例中在 16），所以 `B2*` 与指向完整对象的 `D*` 差 16。`static_cast` 在 `D*` 与 `B2*` 之间会按偏移调整（`D*`→`B2*` 加 16，`B2*`→`D*` 减 16）；用 `reinterpret_cast` 直接转不会调整，`this` 就错了，访问成员或调用虚函数会崩。通过 `B2*` 调用 `D` 覆盖的虚函数时，vtable 槽位里放的是 thunk：先 `this -= 16` 得到完整对象地址，再跳到 `D::g`。`dynamic_cast` 还会做运行时类型检查，通常更慢；能静态确定就用 `static_cast`。

**Q：菱形继承与虚继承是什么？虚基类由谁初始化？**

A：`B : virtual A`、`C : virtual A`、`D : B, C` 时，`D` 中只有一份 `A` 子对象，避免普通继承的两份 `A` 与歧义；访问 `A` 的元素要通过 vtable 中的虚基偏移。虚基类由最派生类负责初始化：`D` 的构造函数最先把 `A` 初始化，`B`/`C` 初始化列表里写的 `A(...)` 在它们不是最派生类时会被忽略；析构顺序相反。虚基偏移取决于完整对象（独立 `VB1` 中 `VBase` 在 12，`VD` 中在 32），不能硬编码；虚继承不消除同名成员/函数的名称歧义，也不解决所有菱形设计问题，优先单继承 + 组合。

**Q：`dynamic_cast` 和 `typeid` 的成本与限制？关掉 RTTI 会怎样？**

A：两者都依赖 vtable 中的 RTTI 信息。`dynamic_cast` 做向下/交叉转换时要遍历继承图、检查运行时类型，通常明显慢于一次虚调用；指针失败返回 `nullptr`，引用失败抛 `std::bad_cast`。`typeid` 对多态 glvalue 取动态类型，否则取静态类型；`typeid(*p)` 在 `p` 为空时抛 `std::bad_typeid`；`type_info::name()` 是实现相关的装饰名，别拿来做跨平台输出，比较用 `==`/`hash_code`。源类型不是多态类型时 `dynamic_cast` 编译失败。`-fno-rtti` 会禁用这些能力，且可能影响依赖 RTTI 的库/异常机制；关闭前要确认整个依赖栈。热路径替代：虚函数设计、访问者、`variant` + `visit`、显式 `enum Kind`。

**Q：CRTP 和虚函数怎么选？CRTP 的代价是什么？**

A：需要运行时按动态类型分派、异构容器（`vector<Base*>`）、插件/ABI 边界、接口稳定可扩展时用虚函数；类型集合在编译期已知、追求内联、不能接受 vptr/间接跳转开销、或做 mixin（计数、比较、哈希、`enable_shared_from_this`）时用 CRTP。CRTP 的代价：不同派生类没有公共基类，不能异构存放；每个实例化生成一份基类代码，可能编译膨胀；派生类只需“碰巧”提供约定成员，错误信息可能难读，需要 Concepts/`static_assert` 改善；不能运行时切换实现。两者不是互斥的：接口层用虚函数，热路径内部用 CRTP。

**Q：在构造函数或析构函数里调用虚函数，为什么会走到基类版本？**

A：构造/析构期间对象的动态类型是“当前正在构造/析构的层次”。执行 `Base` 构造函数时，vptr 指向 `Base` 的 vtable，派生成员还没构造，所以虚调用只能到 `Base`；`Derived` 构造函数体前 vptr 才切到 `Derived`。析构时反过来，进入 `~Base()` 后 vptr 切回 `Base`。因此在基类构造里调用虚函数无法让派生类先初始化；调用纯虚函数是 UB。需要“先构造后启动”时，用两阶段初始化（构造完再调 `start()`/`init()`）或工厂函数，把依赖派生状态的调用放到对象完全构造之后。若构造函数抛异常，已构造的基类/成员会析构，派生类析构不执行。

**Q：`sizeof` 怎么算？EBO、`alignas`、`#pragma pack` 有哪些坑？**

A：对象大小 = 各成员/基类子对象 + vptr（若多态） + padding，总大小向上取整到最大对齐。成员顺序影响 padding（BadOrder 24、GoodOrder 16）；空类单独存在时 `sizeof` 为 1（地址唯一），但作为基类可被 EBO 优化到 0，`[[no_unique_address]]`（C++20）可把类似优化用于成员；`unique_ptr` 的无状态删除器能保持指针大小正依赖 EBO。`alignas` 抬高对齐（如 64 字节缓存行隔离）也会增大对象/数组。`#pragma pack` 会减小 padding，但可能让成员非对齐访问，带来性能损失和未定义行为，还会改变 ABI；只应用在明确的线格式/落盘结构上，并配合逐字段序列化与字节序处理。跨编译器/跨 Debug-Release 不要假设布局或 vtable 一致；不要 `memcpy`/`memset` 多态对象（会破坏 vptr 与不变量）。

### 一句话记住

- 对象里多一个 vptr，类上多一张 vtable；虚调用是“读 vptr → 取槽位 → 间接跳”，贵在间接、难内联，可能还有 this 调整。
- 多态基类可能被基类指针 `delete`，析构就必须 `public virtual`；否则派生的析构与资源全丢，是 UB。
- 按值传参、按值返回或 `vector<Base>` 都会切片；多态对象用引用/指针/`unique_ptr<Base>`，值语义多态用 `variant`/类型擦除。
- 多重继承中 `B2*` 与 `D*` 相差基类子对象偏移，thunk 负责调 `this`；用 `static_cast`/`dynamic_cast`，别用 `reinterpret_cast` 跨继承。
- 虚函数用于运行时多态与异构集合，CRTP 用于编译期静态接口与热路径；`final` 是设计约束与优化提示，不是“消虚”开关。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| `delete Base*` 时派生类析构函数没执行，内存泄漏或崩溃 | 基类析构函数非虚；通过基类指针删除派生对象是 UB | 多态基类声明 `public virtual ~Base() = default;`；不打算多态删除则用 `protected` 非虚析构 |
| 按值传参后虚函数调用总是走到基类 | 对象切片：只拷贝了基类子对象，vptr 也变成基类 vtable | 改为 `const Base&`/`Base*`；容器用 `vector<unique_ptr<Base>>`；避免按值存派生对象 |
| 派生类函数签名写错，虚调用静默走到基类 | 漏 `const`/参数类型不一致，派生函数成了新函数而非覆盖 | 所有覆盖函数加 `override`；打开 `-Wsuggest-override`/`-Woverloaded-virtual` |
| 多重继承下 `B2*` 与 `D*` 地址不同，强转后崩溃 | 指针转换需要偏移调整；用 `reinterpret_cast` 绕过基类转换规则 | 用 `static_cast`（有继承关系）或 `dynamic_cast`（需检查）；不要用 `reinterpret_cast` 跨继承层次 |
| 虚继承下把 `VB1*` 的虚基偏移当成固定常量 | 虚基偏移取决于完整对象，不同派生层次/ABI 不同 | 通过语言转换让编译器读 vtable 的 vbase offset；不要硬编码字节偏移 |
| 在基类构造函数/析构函数里调用虚函数，结果不是派生版本 | 构造/析构期间动态类型是当前层次，vptr 尚未/已经切回基类 | 不要在构造/析构中依赖派生实现；用两阶段初始化或工厂函数 |
| `dynamic_cast` 编译失败 | 源类型不是多态类型（没有虚函数）；或目标不完整 | 为基类加虚函数/虚析构；保证类型完整；必要时改用 `static_cast` 并自行保证正确性 |
| 开启 `-fno-rtti` 后 `dynamic_cast`/`typeid` 报错 | RTTI 被关闭 | 确认构建选项；跨模块接口避免依赖 RTTI；用显式类型标签/虚接口替代 |
| 空基类优化后误以为空基类对象地址唯一 | 空基类为省空间可与派生对象首地址重合 | 需要唯一地址时改用成员或加 `[[no_unique_address]]` 之外的显式字段；不要用地址判等区分空基类子对象 |
| 对多态对象 `memset(this, 0)` 或 `memcpy`，之后虚调用崩溃 | 把 vptr 和内部不变量当普通字节覆盖；对象生命周期/值语义被破坏 | 用赋值/拷贝构造/移动构造或 placement new；只对 trivially copyable 类型做字节拷贝，序列化用逐字段编解码 |
| `typeid(*p)` 在空指针上崩溃/抛异常 | 对空指针解引用取动态类型，抛 `std::bad_typeid` | 先判空；能静态确定类型时不必用 RTTI；`typeid` 的 `name()` 不要用于跨平台展示 |
| 跨编译器/ABI 传 C++ 对象，虚调用或 `free` 崩溃 | GCC 与 MSVC 的 vtable/layout 不同，Debug/Release 的 STL 布局或宏也不一致 | C++ 对象不跨 ABI 边界；接口用 C ABI/纯虚稳定接口 + 工厂；统一工具链与编译选项；边界处 PImpl |
| `#pragma pack` 后成员访问变慢或崩溃，网络协议对不上 | 强制压缩对齐导致非对齐访问、ABI 变化，且只改了部分 TU | 只在传输/落盘边界用 `#pragma pack` 或显式序列化，统一所有相关 TU；不要把打包结构直接给业务对象用 |
| 对带虚函数的类用 `offsetof` 或硬编码成员偏移 | 非标准布局类型不保证 `offsetof`；偏移随 ABI/编译选项变化 | 只在标准布局类型上依赖 `offsetof`；平台相关布局用 `static_assert`/实测；跨平台用序列化而不是内存布局 |

### 排错命令与定位步骤

1. **先量布局，再做假设**：打印 `sizeof`、`alignof` 与 `offsetof`（仅标准布局）；对比改动前后字段顺序与 `alignas` 的效果。换平台/换编译器后重测，不把 x86-64 Itanium 的数值当标准。
2. **拿编译器自己的布局与 vtable 转储**：Clang 用 `-Xclang -fdump-record-layouts` 看字段、vptr、padding、虚基偏移；GCC 可用 `-fdump-lang-class` 看类层级/vtable 布局；`nm -C` 查 `vtable for`/`typeinfo for` 符号是否存在。这些输出是实现诊断材料，不是可依赖的 ABI 契约。
3. **用 ASan/UBSan 抓生命周期与删除错误**：通过基类指针 delete 派生对象而析构非虚、`new[]` 配 `delete`、切片后访问、use-after-free 等，ASan 常能给出 `new-delete-type-mismatch`、`heap-use-after-free` 或泄漏报告；配合构造/析构日志确认对象到底析构了哪几层。
4. **在调试器里看动态类型**：`gdb` 里 `set print object on` 后打印对象会显示实际动态类型，`catch throw` 可定位 `bad_cast`/`bad_typeid`；对崩溃在虚调用处的现场，先检查 `this` 是否为空、对象是否已被 `memset`/释放、vptr 是否指向合理地址。
5. **查 RTTI/编译选项与 ABI 一致性**：确认是否用了 `-fno-rtti`、`-fno-exceptions`，两个库是否用了不同 ABI 宏或不同 STL（`_GLIBCXX_USE_CXX11_ABI`、Debug/Release）；跨模块崩溃优先排查工具链与选项，而不是先改业务逻辑。性能问题则用 `perf`/火焰图确认虚调用是否真的在热点，再用 `final`/CRTP/`variant` 验证收益。

```bash
# 1. 打印本机布局与 EBO 效果（换平台/ABI 必须重测）
g++ -std=c++17 -O0 layout.cpp -o layout && ./layout

# 2. Clang：查看完整记录布局（字段偏移、vptr、padding、虚基偏移）
clang++ -std=c++17 -Xclang -fdump-record-layouts -c layout.cpp 2>&1 | grep -A14 'struct D'

# 3. 看 vtable / RTTI 符号是否存在（Linux）
nm -C layout | grep -E 'vtable for|typeinfo for'

# 4. 用 ASan/UBSan 抓非虚析构、切片后访问、越界与泄漏
g++ -std=c++17 -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer oop.cpp -o oop_asan
./oop_asan

# 5. 调试器里确认动态类型（需 -g 编译）
#    gdb ./oop_asan  →  set print object on  →  break ...  →  p *p
```

### 工程实践建议

- **接口层规则**：多态基类析构 `public virtual`；覆盖函数一律 `override`；叶子实现可标 `final` 表达意图；接口只用纯虚函数与虚析构，数据成员放派生或组合里。不要用 `dynamic_cast` 做常规分派，优先在接口上增加虚操作或使用访问者/variant。
- **防切片写进类型系统**：多态对象不按值传、不按值存；容器存 `unique_ptr<Base>`/`shared_ptr<Base>`；需要“可复制的多态对象”时提供虚 `clone()` 或改用 `variant`/类型擦除；抽象基类天然阻止 `Base b;`，配合拷贝控制可进一步拦截。
- **布局优化要测量**：先 `sizeof`/`offsetof`/`perf` 量化，再调字段顺序、用 EBO、用 `alignas` 隔离并发热点；不要把 `#pragma pack` 当通用优化。对象数组优先考虑 SoA/数据导向；热循环内的虚调用评估 `final`、CRTP、variant + `visit` 或按类型批量处理。
- **不要 `memcpy`/`memset` 非平凡对象**：含 vptr、`std::string`、容器、虚基的对象只能构造/赋值/移动；网络与落盘格式用显式序列化（固定宽度整数、字节序、版本号），不要依赖对象内存布局；需要二进制布局时用标准布局 POD 并 `static_assert` 尺寸。
- **ABI 边界保持干净**：不要把 C++ 对象、异常、STL 容器跨不同编译器/不同运行库/不同 Debug-Release 传递；对外 SDK 用 C ABI 或纯虚稳定接口 + 工厂/销毁函数，内部 PImpl；统一工具链、异常/RTTI 开关与 ABI 宏，并在平台层测试中断言关键 `sizeof`。
- **RTTI 是设计工具，不是兜底**：`dynamic_cast` 只放在插件边界、异常路径和低频分支；RTTI 关闭前确认全部依赖；固定类型集合优先 `enum`+`switch`/`variant`。`type_info::name()` 只用于日志调试，比较用 `==`/`hash_code`。
- **构造/析构安全**：不在构造/析构里调用依赖派生的虚函数；需要“构造后启动”用工厂或两阶段初始化；构造函数失败时已构造的基类/成员会自动清理，指针成员用 `unique_ptr` 托管；析构不要抛异常。
- **CRTP 用得克制**：适合 mixin（计数、比较、哈希、`enable_shared_from_this`）、静态接口与热点；用 Concepts/`static_assert` 把 `area_impl` 之类的约定写清楚；不要拿 CRTP 做需要运行时切换或异构容器的接口层。

## 实战小任务

**目标**：20 分钟内用两个小文件验证三件事：多态对象因为 vptr 变大；按值传参会让虚调用“退化”为基类版本（切片）；基类析构非虚时通过基类指针 `delete` 只会析构一半。并用 ASan 观察报告、修好析构。

**步骤 1：对象大小与切片**。新建 `slice.cpp`：

```cpp
#include <iostream>

struct Plain {
    int id = 1;
};

struct Base {
    virtual ~Base() = default;
    virtual void speak() const { std::cout << "Base::speak\n"; }
    int id = 1;
};

struct Derived : Base {
    int extra = 2;
    void speak() const override {
        std::cout << "Derived::speak extra=" << extra << '\n';
    }
};

void take_by_value(Base b) { b.speak(); }         // 按值：切片
void take_by_ref(const Base& b) { b.speak(); }    // 按引用：保留多态

int main() {
    std::cout << "sizeof(Plain)=" << sizeof(Plain)
              << ", sizeof(Base)=" << sizeof(Base)
              << ", sizeof(Derived)=" << sizeof(Derived) << '\n';
    Derived d;
    take_by_value(d);
    take_by_ref(d);
    Base b = d;
    b.speak();
}
```

```bash
g++ -std=c++17 -Wall -Wextra -Wpedantic slice.cpp -o slice && ./slice
```

**预期输出（x86-64 Itanium ABI，GCC/Clang）**：

```text
sizeof(Plain)=4, sizeof(Base)=16, sizeof(Derived)=16
Base::speak
Derived::speak extra=2
Base::speak
```

解释：`Plain` 只有一个 `int`，共 4 字节；`Base` 的 vptr 占 8 字节、`int id` 占 4 字节、尾部对齐填充 4 字节，共 16。`Derived` 没有变成 24，是因为 Itanium ABI 允许复用非 POD 基类的尾部 padding：`Base` 子对象实际只用到偏移 0–11，`extra` 放在偏移 12，整个对象仍是 16 字节（跑一下 `offsetof` 或地址差即可验证）。MSVC x64 通常不复用这段尾部 padding，`Derived` 会是 24；这正是“布局由 ABI 决定”的现场例子。`take_by_value` 与 `Base b = d;` 都只复制 `Base` 子对象，`b` 的 vptr 指向 `Base` 的 vtable，`extra` 丢失；`take_by_ref` 通过引用保留动态类型，所以调到 `Derived::speak`。

**步骤 2：非虚析构与 ASan**。新建 `dtor.cpp`：

```cpp
#include <iostream>
#include <string>

struct Base {
    virtual void speak() const { std::cout << "Base::speak\n"; }
    ~Base() { std::cout << "~Base\n"; }          // 故意的：非虚
};

struct Derived : Base {
    std::string payload = std::string(64, 'x'); // 堆上资源，用于观察泄漏
    ~Derived() { std::cout << "~Derived\n"; }
    void speak() const override { std::cout << "Derived::speak\n"; }
};

int main() {
    Base* p = new Derived;
    p->speak();
    delete p;                                   // UB：通常只调用 ~Base
}
```

```bash
g++ -std=c++17 -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer dtor.cpp -o dtor_asan
./dtor_asan
```

**预期现象**：先打印 `Derived::speak`，通常只看到 `~Base`，看不到 `~Derived`；ASan 在 Linux 上可能报 `new-delete-type-mismatch`（按错误尺寸释放）或退出时 LSan 报泄漏；若没有 sanitizer 报告，仅凭缺少 `~Derived` 也能确认派生析构没有执行。注意这是未定义行为，不同编译器/优化级别表现可能不同。

**步骤 3：修好并验证**。把基类析构改为虚函数，并保留日志以便观察析构顺序：

```cpp
virtual ~Base() { std::cout << "~Base\n"; }
```

（生产代码通常写 `virtual ~Base() = default;`；这里保留打印只是为了看到析构顺序。）

重新构建运行：

```bash
g++ -std=c++17 -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer dtor.cpp -o dtor_asan
./dtor_asan
```

**预期输出**：

```text
Derived::speak
~Derived
~Base
```

ASan/LSan 无错误、无泄漏。也可以在 `main` 里改用 `std::unique_ptr<Base> p = std::make_unique<Derived>();`，验证虚析构同样让 `~Derived` 执行。

**验收标准**：

- 能解释 `sizeof(Plain)=4`、`sizeof(Base)=16` 与 `sizeof(Derived)=16` 的构成（vptr、字段、padding、尾部 padding 复用），并说出 MSVC 下 `Derived` 可能为 24 的原因。
- 能指出 `take_by_value` 与 `Base b = d;` 中发生切片的具体位置，说明为什么 `take_by_ref` 不会；知道 `std::vector<Base>` 也会切片。
- 能说出 `delete p` 只析构 `~Base` 的原因与后果（未定义行为、派生资源泄漏、释放尺寸错误），以及 `virtual ~Base()` 修复后的析构顺序。
- 修复后输出包含 `~Derived` 与 `~Base`，ASan/LSan 无报错；能说出“若基类不打算多态删除，可把析构设为 protected 非虚”。

**可选扩展**：

1. 把 `Derived` 的 `int extra` 改成 `double extra`，重新观察 `sizeof(Derived)`（通常从 16 变 24）：`double` 不能复用 4 字节尾部 padding，只能从偏移 16 开始。再用 `alignas(64)` 包一个热点结构，打印 `sizeof`/`alignof`。
2. 在 `struct Base` 里加一个 `typeid(*p)` 与 `dynamic_cast<Derived*>(p)` 的演示，并在循环中调用多次，观察耗时；再尝试用 `-fno-rtti` 编译，理解 RTTI 与构建选项的关系。
3. 写一个 CRTP 版 `Shape<Circle>`/`Shape<Square>`，打印 `sizeof` 并与 `VShape`/`VCircle` 对比；再尝试把 `Shape<Circle>` 与 `Shape<Square>` 放进同一个 `vector`，解释为什么不行。

## 本章小结

- 对象布局由成员顺序、对齐、padding 与基类/虚表隐藏成员共同决定；调整声明顺序有时可显著缩小对象。EBO 让空基类不占空间，`[[no_unique_address]]`（C++20）可把类似优化用于成员；`offsetof` 只对标准布局类型有保证。
- 多态对象通过 vptr 指向按类共享的 vtable，虚调用是“读 vptr → 取槽位 → 间接调用”；它带来间接跳转与无法内联的成本。多态基类若会被 `delete`，必须有虚析构。
- 构造/析构期间虚调用只分派到当前构造/析构层次；派生类构造抛异常时，已完整构造的基类/成员会析构，派生类析构函数不执行；析构函数不应抛出。
- 多重继承中每个多态基类子对象有独立 vptr，基类指针与完整对象指针之间需要偏移调整，虚函数调用可能经过 thunk；虚继承让虚基类只保留一份，但虚基偏移依赖完整对象与 ABI。
- 对象切片会丢失派生部分与动态类型；`dynamic_cast`/`typeid` 依赖 RTTI，成本高于虚调用；CRTP 以编译期静态分派替代 vptr，适合可内联、无异构需求的组件，代价是实例化膨胀与异构容器不友好。
- 排查对象模型问题：先量 `sizeof`/`alignof`/`offsetof` 与编译器布局转储，再用 ASan/UBSan 抓非虚析构与生命周期错误，最后核对 RTTI/ABI/编译选项；不要 `memcpy`/`memset` 多态对象，不要跨编译器传递 C++ 对象。

## 动手练习与思考题

**练习 1（布局计算）**：在 x86-64（`sizeof(int)=4`、`sizeof(double)=8`、`sizeof(void*)=8`）下，计算：

```cpp
struct A { char c; int i; double d; };
struct B { char c; double d; int i; };
struct C : A { char e; };
struct D : virtual A { int x; };
```

`sizeof(A)`、`sizeof(B)`、`sizeof(C)` 分别是多少？`C` 中 `A` 子对象的偏移是多少？若把 `A` 的析构函数改为 `virtual`，`sizeof(A)` 与 `sizeof(C)` 会如何变化？（只做定性说明，不要求虚继承的具体数值。）

<details>
<summary>参考答案与解题思路</summary>

- `A`：`c` 在 0，`i` 需要 4 字节对齐，放在 4–7，`d` 需要 8 字节对齐，放在 8–15；`sizeof(A)=16`，`alignof=8`。
- `B`：`c` 在 0，`d` 需对齐到 8，放在 8–15，`i` 在 16–19，末尾填 4 字节；`sizeof(B)=24`。这再次说明顺序影响 padding。
- `C : A`：先放 `A` 子对象（16 字节），`e` 在偏移 16，末尾填 7 字节到 24；`sizeof(C)=24`；`A` 子对象偏移 0。
- 若 `A` 的析构函数改为 `virtual`，`A` 会多一个 vptr（8 字节），`sizeof(A)` 通常从 16 变为 24；`C` 继承该 vptr，`sizeof(C)` 通常从 24 变为 32。具体 vptr 是否位于偏移 0 由 ABI 决定；虚继承的 `D` 布局还涉及 vbase offset，不能仅靠手工相加。

</details>

**练习 2（虚析构与切片）**：某代码这样管理对象：

```cpp
#include <string>
#include <utility>

struct Animal { ~Animal() = default; virtual void speak() const; };
struct Dog : Animal {
    std::string name;
    explicit Dog(std::string n) : name(std::move(n)) {}
    void speak() const override;
};
Animal* make() { return new Dog("Rex"); }
```

1. 通过 `Animal*` 删除 `Dog` 对象会发生什么？如何修复？
2. `void f(Animal a); f(Dog{"Rex"});` 中 `a.speak()` 调用哪个版本？为什么？
3. 若把 `Animal` 改为 `struct Animal { virtual ~Animal() = default; ... };`，还能否把 `Dog` 放进 `std::vector<Animal>` 并保留多态？

<details>
<summary>参考答案与解题思路</summary>

1. `Animal` 析构函数非虚，`delete` 一个指向 `Dog` 的 `Animal*` 是未定义行为；通常只调用 `~Animal()`，`Dog::name` 的析构函数不执行，导致资源泄漏，且按错误大小释放内存。修复：`virtual ~Animal() = default;`，并确保通过 `Animal*` 删除时走虚析构；更好的做法是用 `std::unique_ptr<Animal>` 接管 `make()` 的返回值。
2. 按值传参发生对象切片，`a` 的动态类型是 `Animal`，vptr 指向 `Animal` 的 vtable，`a.speak()` 调用 `Animal::speak`。`Dog` 的 `name` 与覆盖函数都不会被复制。应改为 `void f(const Animal& a)` 或 `void f(const Animal* a)`。
3. 仍然不能：`vector<Animal>` 按值存储，元素类型固定为 `Animal`，插入 `Dog` 时发生切片；虚析构只解决“通过基类指针删除”的问题，不改变值语义。应使用 `std::vector<std::unique_ptr<Animal>>`（或 `shared_ptr`）。若必须值语义，可用 `std::variant<Dog, Cat, ...>` 或类型擦除。

</details>

**练习 3（this 调整）**：`struct B1 { virtual void f(); int a; }; struct B2 { virtual void g(); int b; }; struct D : B1, B2 { void g() override; int c; };`。在 x86-64 Itanium ABI 下，`D* p = new D; B2* q = p;` 后，`q` 与 `p` 的地址关系是什么？通过 `q->g()` 调用 `D::g` 时，为什么需要 thunk？若把 `B2` 改为 `virtual B2`，又有什么变化？

<details>
<summary>参考答案与解题思路</summary>

`B2` 子对象位于 `D` 中偏移 16 处（B1 子对象 16 字节，含 vptr 与 `int a`）；`q` 的地址比 `p` 大 16。`B2*` 的静态类型只知道自己指向 B2 子对象，而 `D::g` 的函数体期望 `this` 指向完整 `D` 对象（以访问 `c` 或作为 `D*` 使用），因此 `B2` 的 vtable 中 `g` 槽位需要放一个 thunk：先把 `this` 减去 16，再跳到 `D::g`。若调用方已持有 `D*`，编译器可直接调整后调用，省去 thunk；开销差异正来自静态类型信息。`D` 的成员 `c` 通常放在 B2 子对象尾部 padding 之后（Itanium 下偏移 28），总大小 32。

若 `B2` 改为虚继承（通常写成 `struct D : B1, virtual B2` 或 `D : virtual B1, virtual B2`），`B2` 成为虚基，子对象位置由完整对象的 vtable 中虚基偏移决定，不能再按固定偏移硬编码；`D*` 与 `B2*` 的转换需要读取虚基偏移（编译器生成调整/thunk），进一步派生时仍共享同一个 `B2`，且虚基的构造由最派生类负责。不同 ABI（如 MSVC）的具体布局与数值会不同，但“虚基共享一份、offset 由完整对象决定”的原理一致。

</details>

**练习 4（CRTP 设计）**：为一个 `Counter` 混入类实现“统计当前存活对象数”，要求：

- `Counter` 作为 CRTP 基类，构造时加 1、析构时减 1；
- 提供 `static long alive()` 返回当前数量；
- 派生类 `Widget` 与 `Gadget` 各自独立计数（不是共享一个全局计数）；
- 说明为什么这种写法比虚函数更适合该场景，以及它不能做什么。

<details>
<summary>参考答案与解题思路</summary>

```cpp
template <typename Derived>
struct Counter {
    Counter() { ++count(); }
    Counter(const Counter&) { ++count(); }
    ~Counter() { --count(); }
    static long alive() { return count(); }
private:
    static long& count() { static long n = 0; return n; }
};
struct Widget : Counter<Widget> { };
struct Gadget : Counter<Gadget> { };
```

关键点：`Counter<Widget>` 与 `Counter<Gadget>` 是两个不同实例化，`count()` 里的局部静态变量各自独立，因此分别计数；构造/析构自动维护，`alive()` 不需要对象实例。上面的简化版只处理了拷贝构造，拷贝赋值/移动构造/移动赋值仍需补全，或明确禁用拷贝。

比虚函数更适合，是因为计数是编译期固定的静态行为，不需要运行时多态，也避免 vptr 与虚调用开销；它不能把 `Widget`、`Gadget` 通过共同的 `Counter*` 管理（两个实例化没有公共基类），需要运行时遍历时仍要虚接口、注册表或类型擦除。

若从“存活对象数”的语义看，还应记住：移动构造出的新对象同样算存活，移动后的源对象在析构前仍是一个存活对象；因此每次构造（含拷贝/移动构造）都加 1、每次析构减 1 才与 C++ 对象生命周期一致。若只想统计“业务上有效的对象”，需要另外定义并处理移动/赋值的计数变化。

</details>
