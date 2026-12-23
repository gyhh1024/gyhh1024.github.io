---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 4
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 04 · 对象布局、vtable 与面向对象底层
summary: 透视对象内存布局、对齐与空基类优化，解析 vtable/vptr 虚调用机制、多重继承与虚继承布局，讲清对象切片、RTTI 与 CRTP 静态多态。
---

## 本章目标与前置知识

面向对象在语法层是“封装、继承、多态”，在机器层却是一组非常具体的布局与跳转：成员按什么顺序摆放、哪里插入 padding、对象里的隐藏指针指向什么、`Base*` 转成 `Derived*` 时地址要不要加减、`delete` 一个基类指针为什么会只析构一半。把这些问题看穿，才能解释对象为什么“变大”、虚调用为什么不能随意内联、对象切片为什么静默丢字段，以及 CRTP 为什么能在编译期完成多态。

读完本章你应当能够：

- 计算常见结构体的 `sizeof`、`alignof` 与成员偏移，解释 padding 的来源，并说明空基类优化与 `alignas` 的作用。
- 画出 vptr → vtable → 虚函数的调用路径，解释虚调用开销、虚析构的必要性以及构造/析构期间虚调用的实际目标。
- 说明多重继承下各基类子对象的布局、`this` 指针调整与 thunk，以及菱形继承与虚继承如何共享虚基类。
- 识别对象切片，正确使用 `dynamic_cast`/`typeid`，并理解 RTTI 的运行时成本与限制。
- 用 CRTP 实现静态多态，比较它与虚函数在对象大小、内联、扩展性上的取舍，正确使用 `override`/`final`。

**前置知识**：第 2 章的 RAII 与析构顺序；第 3 章的值类别与移动构造。本章布局数据以 x86-64 为准；除特别说明外，偏移与 vtable 细节采用 GCC/Clang 的 Itanium ABI，MSVC ABI 数值会不同但原理一致。

## 对象布局：对齐、padding 与空基类优化

一个类对象在内存中至少包含：非静态数据成员、基类子对象；若类有虚函数，通常还会有一个隐藏的 **vptr**（虚表指针）。标准只规定成员的相对布局语义与可观察行为，并不规定 vptr 放在哪里、vtable 长什么样；但主流 ABI 都把 vptr 放在对象起始处（或各多态基类子对象起始处），以便通过基类指针访问时无需额外查找。

### 对齐、偏移与 padding

每个类型有尺寸 `sizeof(T)` 与对齐 `alignof(T)`。成员按声明顺序依次放置；第 $i$ 个成员的偏移必须满足其对齐要求：

$$
\text{offset}_i = \left\lceil \frac{\text{offset}_{i-1} + \text{size}_{i-1}}{\text{align}_i} \right\rceil \times \text{align}_i
$$

放完最后一个成员后，对象总大小还要向上取整到最大成员/基类的对齐。因此**声明顺序会影响对象大小**：

- `struct BadOrder { char c; double d; int i; };`：`c` 在 0，`d` 需要 8 字节对齐，于是 1–7 填充，`d` 在 8–15，`i` 在 16–19，末尾再填 4 字节到 24。`sizeof` 为 24。
- `struct GoodOrder { double d; int i; char c; };`：`d` 在 0–7，`i` 在 8–11，`c` 在 12，末尾填 3 字节到 16。`sizeof` 为 16。

两者字段完全相同，只因为排列顺序不同，体积相差 8 字节。若有 100 万个对象，差值就是 8 MB；遍历时浪费的缓存行也更多。把“大对齐成员放前面、小成员放后面”作为常用习惯，但不要为了省几个字节牺牲可读性；真正敏感时用 `sizeof`/`alignof` 实测。

`offsetof(T, member)` 可以取得成员偏移，但它只对**标准布局类型**有标准保证；带虚函数、多访问控制或复杂基类的类型使用 `offsetof` 属于条件支持。跨平台序列化/缓存行布局尤其不能假设成员偏移固定：编译器、ABI、`#pragma pack` 都会改变布局。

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

切片不是未定义行为，而是值语义的必然结果：`Base` 的拷贝构造只知道自己有哪些成员；它不会、也无法复制派生部分。要保留多态，必须传引用/指针，或使用 `unique_ptr<Base>`/`shared_ptr<Base>`（配合虚析构）管理堆对象。标准容器 `std::vector<Base>` 会切片，应改为 `std::vector<std::unique_ptr<Base>>`；若确实需要值语义的多态，可考虑类型擦除（type erasure）或 variant，而不是继承值类型。

### RTTI：`dynamic_cast` 与 `typeid`

C++ 运行时类型信息（RTTI）主要提供两种能力：

- **`dynamic_cast<T*>(p)` / `dynamic_cast<T&>(r)`**：在继承层次中做安全的向下转换、交叉转换或向上转换。源类型必须是多态类型（至少有一个虚函数），因为需要 vtable 中的 RTTI 指针来判断动态类型。指针转换失败返回 `nullptr`；引用转换失败抛出 `std::bad_cast`。向上转换（派生→基类）通常可直接 `static_cast`，无需 RTTI；向下转换失败若用 `static_cast` 则是未定义行为。
- **`typeid(expr)`**：返回 `const std::type_info&`。若 `expr` 是多态类型的 glvalue，得到**动态类型**；否则得到静态类型。`typeid(*p)` 当 `p` 为空指针时抛 `std::bad_typeid`；`typeid` 需要完整类型（除多态 glvalue 外）。`type_info::name()` 的字符串是实现相关的（常为 mangled name），不要用于跨平台展示；比较应使用 `==`/`hash_code`。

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

`final` 与 CRTP 常配合使用：`struct Square final : Shape<Square>` 明确不再派生，便于编译器优化；虚函数体系的 `final` 则用于封住覆盖或类继承。两者都服务于“把运行期决策提前到编译期”的设计目标，但 `final` 只是限制与优化提示，不会让所有虚调用自动消失。

| 维度 | 虚函数 | CRTP |
| --- | --- | --- |
| 分派时机 | 运行期，按动态类型 | 编译期，按模板实参 |
| 对象开销 | 每个多态子对象一个 vptr | 通常零额外存储（空基类） |
| 调用开销 | 间接调用；可能无法内联 | 直接调用，易于内联 |
| 异构容器 | 支持 `Base*`/`Base&` | 不支持，需 `variant`/类型擦除 |
| 扩展方式 | 新增派生类即可，接口稳定 | 新增派生类会实例化模板；接口需编译期可见 |
| 编译成本 | 较低 | 每实例化一份，可能膨胀 |
| 典型用途 | 插件、框架接口、运行时多态 | 运算符混入、静态接口、热点数值组件 |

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

## 本章小结

- 对象布局由成员顺序、对齐、padding 与基类/虚表隐藏成员共同决定；调整声明顺序有时可显著缩小对象。EBO 让空基类不占空间，`[[no_unique_address]]`（C++20）可把类似优化用于成员。
- 多态对象通过 vptr 指向按类共享的 vtable，虚调用是“读 vptr → 取槽位 → 间接调用”；它带来间接跳转与无法内联的成本。多态基类若会被 `delete`，必须有虚析构。
- 构造/析构期间虚调用只分派到当前构造/析构层次；派生类构造抛异常时，已完整构造的基类/成员会析构，派生类析构函数不执行；析构函数不应抛出。
- 多重继承中每个多态基类子对象有独立 vptr，基类指针与完整对象指针之间需要偏移调整，虚函数调用可能经过 thunk；虚继承让虚基类只保留一份，但虚基偏移依赖完整对象与 ABI。
- 对象切片会丢失派生部分与动态类型；`dynamic_cast`/`typeid` 依赖 RTTI，成本高于虚调用；CRTP 以编译期静态分派替代 vptr，适合可内联、无异构需求的组件，代价是实例化膨胀与异构容器不友好。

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

`B2` 子对象位于 `D` 中偏移 16 处（B1 子对象 16 字节，含 vptr 与 `int a`）；`q` 的地址比 `p` 大 16。`B2*` 的静态类型只知道自己指向 B2 子对象，而 `D::g` 的函数体期望 `this` 指向完整 `D` 对象（以访问 `c` 或作为 `D*` 使用），因此 `B2` 的 vtable 中 `g` 槽位需要放一个 thunk：先把 `this` 减去 16，再跳到 `D::g`。若调用方已持有 `D*`，编译器可直接调整后调用，省去 thunk；开销差异正来自静态类型信息。

若 `B2` 改为虚继承（通常写成 `struct D : B1, virtual B2` 或 `D : virtual B1, virtual B2`），`B2` 子对象与完整对象之间不再能用一个固定偏移描述；偏移取决于完整对象，编译器需从 vtable 读取虚基偏移。虚继承通常还会改变对象大小、构造顺序与指针转换成本；`this` 调整由 thunk 或 vbase offset 完成，不能硬编码。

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

关键点：`Counter<Widget>` 与 `Counter<Gadget>` 是两个不同实例化，`count()` 里的局部静态变量各自独立，因此分别计数；构造/析构自动维护。上面的简化版只处理了拷贝构造，拷贝赋值/移动构造/移动赋值仍需补全，或明确禁用拷贝。

比虚函数更适合，是因为计数是编译期固定的静态行为，不需要运行时多态，也避免 vptr 与虚调用开销；它不能把 `Widget`、`Gadget` 通过共同的 `Counter*` 管理（两个实例化没有公共基类），需要运行时遍历时仍要虚接口、注册表或类型擦除。

</details>
