---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 6
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 06 · STL 容器内部结构与性能
summary: 拆开 STL 容器的内存布局：vector 扩容、迭代器失效、deque 分段、红黑树与哈希桶、string 短串内联；讲清怎么选、怎么测、怎么排错，附 LRU 缓存实战与面试速查。
---

## 本章目标与前置知识

第 5 章把模板当成“复印机”，这一章拆开它浇筑出的成品。STL 容器规定了元素在内存里如何排列、扩容时如何搬移、迭代器何时失效，以及一次查找要访问几块内存；这些细节决定复杂度是常数级还是线性级，也决定程序在缓存与 TLB 面前是“顺着走”还是“满地图跳”。

这一章的目标不是让你背标准库实现，而是让你在写业务代码时能回答三个问题：**这个容器为什么会慢？这段代码在什么情况下会崩？我该拿什么数据证明选型是对的？** 读完本章你应当能够：

- 画出 `vector` 的三指针布局，解释倍增扩容的搬移成本，说明 `reserve` 的价值与各类操作的迭代器失效规则。
- 说清 `deque` 的“map + 定长块”结构和 `list` 的节点开销，用分配次数、每元素字节数与缓存行为比较三者。
- 解释红黑树的高度界、`map` 节点布局，以及 `unordered_map` 的桶链、负载因子、rehash 与对抗性哈希；能在 `map`、`unordered_map` 与排序 `vector` 之间做选型。
- 说明 `string` 的 SSO 布局、短串阈值与堆分配时机，理解 `string_view` 的生命周期风险，并了解 `pmr` 能解决哪类分配问题。
- 用算法库、lambda 与 C++20 ranges 管道完成过滤、变换、投影，并识别惰性视图的生命周期陷阱。
- 遇到迭代器失效、哈希退化、内存暴涨时，能用调试断言、ASan、gdb、perf 与 benchmark 把问题定位到具体容器和具体操作。

**前置知识**：第 1 章 ODR、第 2 章 RAII 与智能指针、第 5 章模板与 type_traits；熟悉 `std::vector`、`std::map`、`std::string` 的常用接口；能编译运行一个单文件 C++ 程序。示例以 C++17 为主，ranges 管道需要 C++20（GCC 10+、Clang 14+、MSVC 19.30+）；`std::erase_if` 需要 C++20，`std::flat_map`/`ranges::to` 需要 C++23。下列字节数、分配次数与容量序列来自 x86-64 + libstdc++ 实测，MSVC 的 `string` 布局、`unordered_map` 桶数策略与 1.5 倍 `vector` 增长会略有差异。

## 程序员视角：这章用在哪

先说一个真实的比例：后端服务里的性能问题，大多数不是“算法复杂度不够优”，而是容器用错、扩容没预留、哈希退化或迭代器失效。一次请求里解析 JSON 得到几千个短字符串，用 `vector<std::string>` 还是 `vector<string_view>`、要不要 `reserve`，直接决定 32 MB 还是 4 MB 的瞬时内存；一个缓存用 `std::map` 还是 `std::unordered_map`，在百万级 QPS 下就是每次查找几十次指针追逐与一两次缓存访问的差别。客户端、图形与音视频方向更直接：顶点数据、帧队列、环形缓冲、批量 draw call 都要求“连续内存 + 预分配”，`std::list` 这种每节点一次分配的结构在热路径上几乎不可接受。数据与 AI 应用里，特征表、embedding 查表、稀疏索引、KV cache 同样是“容器选型 + 内存布局”问题；哪怕你只做调参和应用集成，也常要判断“为什么这个 Python 服务一换输入规模就内存翻倍、延迟抖动”。

你会在这些地方反复碰到本章内容：标准库的 `vector`/`deque`/`map`/`unordered_map`/`string`；`absl::flat_hash_map`、`boost::container::flat_map`、`folly::F14` 这类“缓存友好”容器的存在理由；`nlohmann::json` 里大量短字符串带来的 SSO 与对象体积；游戏引擎的 `TArray`/`SmallVector`（小对象内联）；推理框架预分配 KV cache 与张量缓冲。面试也几乎必问：`vector` 扩容倍数与均摊复杂度、哪些操作让迭代器失效、`map` 和 `unordered_map` 怎么选、`reserve` 和 `resize` 的区别、为什么 `list` 很少用、`string` 的 SSO 是什么。

对“不做算法工程师”的读者，这一章反而比手写红黑树更有用：你不需要会旋转节点，但必须知道“同样的 O(log n)，为什么 `map` 可能比排序数组慢一个数量级”，以及“为什么我改了查询顺序，P99 就抖了”。**可以先跳过的细节**：红黑树旋转的完整实现、libstdc++ 内部符号名（如 `_M_impl`）、`std::pmr` 的复杂内存资源、`flat_map` 的 C++23 细节。第一遍先抓住三张表：迭代器失效表、容器选型表、实测内存/分配表；需要时再深入实现。

- **后端服务**：请求上下文用 `vector`/`unordered_map`，缓存用哈希表或排序数组，去重集合注意 `reserve` 与自定义哈希；QPS 高时优先看查找热点与内存分配。
- **客户端/图形/音视频**：顶点与帧数据必须连续、可预分配；`deque` 适合两端进出的任务队列，`list` 只在需要稳定引用与 `splice` 时出现。
- **数据/AI 应用**：特征表、embedding 查表、索引重建；读多写少的数据优先“排序 `vector` + `lower_bound`”，内存与时延都可控。
- **面试**：迭代器失效、扩容、哈希冲突、SSO、`map` vs `unordered_map` 是高频题；会答“复杂度”之外再补“缓存与分配”，分数会明显不同。
- **可先跳过**：红黑树旋转推导、分配器内部实现、C++23 `flat_map` 细节；先会用调试模式与 ASan 抓住失效，再谈实现。

## vector：连续内存的代价与红利

`std::vector` 的对象只有三个指针：`begin` 指向缓冲区首元素，`end` 指向最后一个元素之后，`cap_end` 指向容量末尾。三个指针各 8 字节，64 位下 `sizeof(std::vector<int>)` 恒为 24。元素连续存放在 `begin` 到 `cap_end` 的堆缓冲区里，`size() = end - begin`。连续布局的红利是随机访问只需一次基址加偏移、顺序遍历能最大化缓存行利用率与硬件预取；代价是一旦容量不够，整块缓冲区必须搬家，所有指向旧元素的迭代器、指针和引用瞬间失效。

### 扩容：为什么均摊是 O(1)

`push_back` 在 `size == capacity` 时触发扩容。标准没有规定增长倍数，只要求 `push_back` 的均摊复杂度为 $O(1)$；libstdc++ 选择 2 倍，MSVC 选择 1.5 倍。扩容时先申请能容纳更多元素的新内存，把旧元素逐个移动（若移动构造不是 `noexcept`，为保留强异常保证会退化为拷贝），再释放旧块。

以 2 倍增长为例，容量依次为 1、2、4、…、2 的幂；在容量达到 1024 之前，累计搬移的元素数是 1+2+…+512 = 1023。也就是说，1000 次 `push_back` 最终容量为 1024，只搬移了 1023 次元素，均摊到每次插入约 1.02 次，故均摊为常数级。但**单次最坏**仍是线性的：在已有 100 万个元素时触发扩容，这一拍就要搬 100 万个对象，延迟敏感的系统必须提前 `reserve`。1.5 倍增长（MSVC）下，容量序列为 1、2、3、4、6、9、13、…、1066，1000 次插入要 18 次分配、累计搬移 2137 次，约为 2 倍策略的两倍——空间浪费少一些，搬移多一些。

<details>
<summary>数学推导（可选看）：倍增扩容的搬移次数、均摊成本与增长倍数</summary>

设增长因子为 $r>1$，从容量 1 开始，容量序列为 $1, r, r^2, \dots$（实际实现会取整，这里看渐近量级）。第 $k$ 次扩容时需搬移旧容量 $\approx r^{k-1}$ 个元素。若经过 $m$ 次扩容后最终容量为 $C \approx r^m$，总搬移次数为：

$$
M=\sum_{k=0}^{m-1} r^k=\frac{r^m-1}{r-1}\approx \frac{C}{r-1}
$$

- **2 倍增长**（$r=2$）：$M\approx C$。若最终容量 $C$ 满足 $n \le C < 2n$，则 $M < 2n$，均摊到 $n$ 次插入为常数；本例 $C=1024$ 时 $M=1023$。
- **1.5 倍增长**（$r=1.5$）：$M\approx 2C$，而最终容量 $C$ 约为 $1.38n$，所以 $M\approx 2.77n$；这就是 1000 次插入搬移 2137 次、10 万次插入约 27.65 万次的来源。
- **分配次数**：约为 $\lceil \log_r n\rceil + 1$。2 倍策略下 10 万次插入需 18 次分配；1.5 倍策略下需 30 次。
- **均摊证明**：$n$ 次插入的总成本 = 复制/搬移 $O(n)$ + 分配 $O(\log n)$ + 写入 $n$ 次，合计 $O(n)$，除以 $n$ 得均摊 $O(1)$。注意这是“总成本摊还”，不是“每次最坏都是 $O(1)$”：单次扩容的最坏代价是 $O(n)$。

`reserve(n)` 在 $n$ 大于当前容量时只做一次分配，把容量抬到至少 $n$，后续插入零搬移；它不构造元素，`size()` 仍为 0。工程口诀：**能在循环外算出上界，就在循环外 `reserve`；算不出就接受扩容，但避免在实时/延迟敏感路径上无界增长。**

</details>

下面的程序用一个会计数的 `Tracked` 把扩容过程打印出来：

```cpp
#include <iostream>
#include <vector>

struct Tracked {
    int v;
    Tracked(int x = 0) : v(x) {}
    Tracked(const Tracked& o) : v(o.v) { ++copies; }
    Tracked(Tracked&& o) noexcept : v(o.v) { ++moves; }
    static int copies, moves;
};
int Tracked::copies = 0;
int Tracked::moves = 0;

int main() {
    std::vector<Tracked> v;
    std::size_t last = 0;
    for (int i = 0; i < 1000; ++i) {
        v.emplace_back(i);
        if (v.capacity() != last) {
            std::cout << v.capacity() << ' ';
            last = v.capacity();
        }
    }
    std::cout << "\ncopies=" << Tracked::copies
              << " moves=" << Tracked::moves << '\n';

    std::vector<Tracked> r;
    r.reserve(1000);
    for (int i = 0; i < 1000; ++i) r.emplace_back(i);
    std::cout << "after reserve: cap=" << r.capacity()
              << " moves=" << Tracked::moves << '\n';
}
```

预期输出（libstdc++，2 倍增长）：

```text
1 2 4 8 16 32 64 128 256 512 1024
copies=0 moves=1023
after reserve: cap=1000 moves=1023
```

`moves=1023` 正是 1+2+…+512；`copies=0` 是因为移动构造声明了 `noexcept`。若去掉 `noexcept`，标准库为满足扩容失败时原容器不变的强保证，会改用拷贝，`copies` 立刻变成 1023——这就是移动构造要尽量 `noexcept` 的底层原因（第 2 章也提过）。`reserve(1000)` 一次分配到位、后续零搬移，但不改变 `size`。顺带一提：`resize(n)` 会真正构造元素，别把它当 `reserve` 用；`shrink_to_fit()` 只是请求，标准不保证一定释放。

### 迭代器、指针与引用何时失效

不同操作的失效范围不同：

| 操作 | 失效范围 | 说明 |
| --- | --- | --- |
| `push_back`/`emplace_back`，未扩容 | 仅 `end()` 及之后的迭代器 | 已有元素的引用、指针、迭代器仍有效 |
| `push_back`/`emplace_back`，发生扩容 | 全部迭代器、指针、引用 | 整块缓冲区已搬走，旧地址被释放 |
| `reserve(n)` 且 n 大于 capacity | 全部迭代器、指针、引用 | 即使 `size` 不变，存储也换了 |
| `insert`/`emplace` 在位置 p | p 及其后的迭代器与引用；若扩容则全部 | 插入点之前的元素不受影响 |
| `erase` 在位置 p | p 及其后的迭代器与引用 | 被删元素之后的所有元素前移；返回下一个有效迭代器 |
| `pop_back` | 被删元素与 `end()` | 其他元素引用仍有效 |
| `clear` | 全部迭代器与引用 | `size` 归零，容量保留 |
| `swap` 两个 vector | 迭代器随元素归属另一容器 | 标准不保证 `end()` 仍有效；引用/指针仍指向原元素 |

最常见的 bug 是在遍历中 `erase` 却继续用旧迭代器：

```cpp
for (auto it = v.begin(); it != v.end(); ++it) {
    if (*it % 2 == 0) v.erase(it);   // it 失效，下一轮 ++it 是未定义行为
}
```

`erase` 返回被删元素之后的新位置，正确写法是 `it = v.erase(it);`（不要再 `++it`）；更推荐 erase-remove：`v.erase(std::remove_if(...), v.end())`，C++20 可直接 `std::erase_if(v, pred)`。把元素地址存进别处同样危险：`auto* p = &v[0]; v.push_back(x);` 之后 `p` 可能悬垂，应提前 `reserve` 或改用下标。注意“未扩容时只有 `end()` 失效”这条常被误记为“迭代器都安全”：只要还有一次 `push_back` 可能扩容，就不能长期保存迭代器。

`std::vector<bool>` 是标准库的特例：它把每个 `bool` 压成一位，`operator[]` 返回一个代理对象而非 `bool&`。这省了 8 倍内存，却带来三个麻烦：不能取元素地址、`data()` 不存在、代理对象在 `auto` 推导与模板匹配中容易“意外变成 `bool`”。需要位图时优先 `std::bitset` 或 `vector<uint8_t>`；只有确实在意内存且不碰地址时再用 `vector<bool>`。

```svg
<!-- caption: 图 6-1：vector 的三指针布局、2 倍扩容搬移与迭代器失效 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">vector 的三指针、倍增扩容与失效：旧缓冲区释放后，旧迭代器全部悬垂</text>

  <!-- vector object -->
  <rect x="30" y="48" width="172" height="92" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="116" y="68" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-muted)">vector&lt;int&gt;（24 B）</text>
  <text x="44" y="90" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">begin  →</text>
  <text x="44" y="108" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">end    →</text>
  <text x="44" y="126" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">cap_end→</text>

  <!-- old buffer -->
  <text x="322" y="47" text-anchor="middle" font-size="10" fill="var(--svg-muted)">旧缓冲：cap = 4，size = 4</text>
  <rect x="238" y="54" width="188" height="40" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <rect x="243" y="59" width="42" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="264" y="78" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[0]</text>
  <rect x="289" y="59" width="42" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="310" y="78" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[1]</text>
  <rect x="335" y="59" width="42" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="356" y="78" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[2]</text>
  <rect x="381" y="59" width="42" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="402" y="78" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[3]</text>

  <!-- dangling iterator -->
  <polygon points="349,102 356,112 342,112" fill="var(--svg-rose)"/>
  <text x="330" y="128" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">it</text>
  <text x="420" y="112" font-size="10" fill="var(--svg-rose)">← 旧缓冲已释放：it 悬垂</text>

  <!-- grow arrow -->
  <line x1="332" y1="134" x2="332" y2="148" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <polygon points="326,143 332,153 338,143" fill="var(--svg-amber)"/>
  <text x="446" y="147" font-size="10" fill="var(--svg-amber)">扩容：申请 2× 新块 → 移动元素 → 释放旧块</text>

  <!-- new buffer -->
  <text x="360" y="171" text-anchor="middle" font-size="10" fill="var(--svg-muted)">新缓冲：cap = 8，size = 4（前 4 格已搬家，后 4 格空）</text>
  <rect x="238" y="178" width="456" height="40" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <rect x="243" y="183" width="44" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="265" y="202" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[0]</text>
  <rect x="290" y="183" width="44" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="312" y="202" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[1]</text>
  <rect x="337" y="183" width="44" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="359" y="202" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[2]</text>
  <rect x="384" y="183" width="44" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="406" y="202" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">a[3]</text>
  <rect x="431" y="183" width="44" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <rect x="478" y="183" width="44" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <rect x="525" y="183" width="44" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <rect x="572" y="183" width="44" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <rect x="619" y="183" width="44" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <text x="664" y="202" text-anchor="middle" font-size="10" fill="var(--svg-muted)">空</text>

  <!-- new iterator -->
  <polygon points="353,228 360,238 346,238" fill="var(--svg-accent)"/>
  <text x="360" y="254" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">it = begin() + 2（重新获取）</text>

  <!-- right notes -->
  <rect x="654" y="56" width="122" height="118" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="715" y="75" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-amber)">扩容三件事</text>
  <text x="666" y="94" font-size="10" fill="var(--svg-ink)">1. 申请 2× 新块</text>
  <text x="666" y="111" font-size="10" fill="var(--svg-ink)">2. 移动 / 拷贝元素</text>
  <text x="666" y="128" font-size="10" fill="var(--svg-ink)">3. 释放旧块</text>
  <text x="666" y="148" font-size="10" fill="var(--svg-muted)">移动非 noexcept</text>
  <text x="666" y="162" font-size="10" fill="var(--svg-muted)">→ 退化为拷贝</text>

  <!-- bottom panel -->
  <rect x="30" y="276" width="740" height="66" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="295" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">代入数字：1000 次 push_back</text>
  <text x="46" y="313" font-size="10" fill="var(--svg-ink)">2 倍增长：容量 1,2,4,…,1024；分配 11 次；搬移 1+2+…+512 = 1023 次；reserve(1000) → 分配 1 次、搬移 0 次</text>
  <text x="46" y="331" font-size="10" fill="var(--svg-ink)">1.5 倍增长（MSVC）：容量 1,2,3,4,6,9,…,1066；分配 18 次；搬移 2137 次</text>
</svg>
```

## deque 与 list：分段与节点的权衡

`std::deque` 用“分段连续”换掉了“整体连续”。它内部有一个 **map**（指针数组），每个指针指向一块固定大小的缓冲区；libstdc++ 的块大小是 512 字节，因此 `int` 每块存 512/4 = 128 个，`double` 每块 64 个，元素本身超过 512 字节则一块只放一个。deque 对象保存 map 指针、map 大小与两个迭代器（各含 4 个指针），64 位下 `sizeof(std::deque<int>)` 实测为 80 字节。随机访问 `d[i]` 要做两次寻址：先算块号 `i / 128` 从 map 取块，再取块内偏移 `i % 128`，仍是常数时间，只是多一次解引用。

两端插入是 deque 的主场：只要首块前端或尾块后端还有空位，`push_front`/`push_back` 只写一个元素、常数时间且不搬移已有元素；块满才申请新的 512 字节，map 满则指针数组翻倍重挂。元素从不搬家，**引用与指针始终有效**，但两端插入会使所有迭代器失效（迭代器的块边界信息可能改变）；中间插入则全部迭代器与引用失效。deque 的内存总量接近 vector，但分配次数多得多：实测 10 万个 `int`，deque 做了 790 次分配、活跃内存 410,608 字节（782 个块 × 512 字节，加 10,224 字节的 map），而 vector 只做 1 次分配、400,000 字节。它适合“两端都要进出、又希望随机访问”的队列；`std::queue` 与 `std::stack` 的默认底层容器正是 deque（`priority_queue` 默认用 vector）。

<details>
<summary>数学推导（可选看）：deque 的块数、分配次数与两级寻址</summary>

libstdc++ 的块大小 $B=512$ 字节。对 `int`（4 字节），每块可容纳 $512/4=128$ 个元素；对 `double`（8 字节），每块 64 个。

存 $N=100000$ 个 `int`：

- 需要的块数约为 $\lceil 100000/128\rceil=782$ 块（$782\times128=100096$ 个槽位），块内存 $782\times512=400384$ 字节。
- map 里还要放指向这些块的指针，并预留前后空间；实测 map 占 10,224 字节，总计 $400384+10224=410608$ 字节，与实测一致。
- 分配次数约为块数 + map 重挂次数（块分配 782 次 + map 若干次，实测 790 次）。vector 只需一次分配 400,000 字节，因此“内存几乎相同，分配次数差几百倍”。

两级寻址：第 $i$ 个元素位于第 $\lfloor i/128\rfloor$ 块的偏移 $i\bmod 128$ 处；块指针从 map 取。这解释了为什么 `d[i]` 是常数时间但比 `vector` 多一次内存访问，也解释了为什么 deque 的迭代器比 vector 复杂（要记录当前块、块边界与 map 位置）。

</details>

`std::list` 是双向链表：每个节点保存前驱、后继和值，`int` 节点在 64 位下占 24 字节——4 字节数据之外有 16 字节指针与 4 字节对齐填充，是数据的 6 倍。10 万个 `int` 需要 10 万次分配、节点本身 2,400,000 字节，再叠加分配器元数据（glibc 的 24 字节请求实际占 32 字节块），总内存约 3.2 MB。链表的长处是**插入、删除、拼接（`splice`）均为常数时间，且永不搬移元素**，迭代器与被引用元素在其余节点增删时保持稳定；短处是随机访问线性、每节点一次指针追逐、遍历时几乎每步都缓存未命中。顺序遍历为主的场景，`vector` 即使多搬几次也往往比 `list` 快。`std::forward_list` 是单向链表，节点只剩一个后继指针（`int` 节点 16 字节），但不支持反向遍历，也没有 `size()` 成员，只在确需省指针时考虑。

| 对比项 | `vector` | `deque` | `list` |
| --- | --- | --- | --- |
| 内存布局 | 单块连续 | 多块连续 + 指针 map | 每节点独立分配 |
| 随机访问 | 常数时间、一次寻址 | 常数时间、两次寻址 | 线性、需走链 |
| 两端插入 | 前端线性、后端均摊常数 | 两端常数时间 | 两端常数时间 |
| 中间插入/删除 | 线性搬移 | 线性搬移 | 常数时间（已定位） |
| 迭代器失效 | 扩容全失效；插入/删除看位置 | 两端插入全失效；中间全失效 | 仅被删节点失效 |
| 引用/指针稳定 | 扩容失效 | 元素不搬家，稳定 | 稳定 |
| 每元素额外开销 | 几乎为 0 | 少量块内碎片 + map | 16 字节指针起 + 分配器开销 |
| 缓存友好度 | 最好 | 中等 | 差 |

## 红黑树与哈希桶：有序查找 vs 平均常数

`std::map`、`std::set`、`std::multimap`、`std::multiset` 的底层都是红黑树。它用颜色与旋转维持近似平衡：节点非红即黑；根为黑；红节点的孩子都是黑；从任一节点到其所有叶子的路径上黑节点数相同；叶子（NIL）为黑。第四条保证最长路径不超过最短路径的两倍，从而树高有上界：

$$
h \le 2\log_2(n+1)
$$

对 100 万个节点，树高至多约 40 层，实际约 20 层，一次查找约 20 次比较；但节点逐个分配、彼此不相邻，每次比较都要跳指针。这正是 `map` 查找慢于“有序数组上二分”的根源：后者同样比较约 20 次，却全部命中连续缓存行。推导见后面的折叠块。

libstdc++ 中 `map<int,int>` 的节点由 `_Rb_tree_node_base`（颜色枚举 + 3 个指针，32 字节）加 `pair<const int,int>`（8 字节）组成，共 40 字节；`sizeof(std::map<int,int>)` 为 48 字节。实测 10 万条目节点内存 4,000,000 字节（40 B × 10 万），100 万条目约 40 MB，再加上 glibc 每个 40 字节请求实际占用 48 字节的块头与对齐，接近 48 MB。作为对照，100 万个 `int` 的 vector 只占 4 MB，`list<int>` 约 24 MB。树的优势在于有序：`lower_bound`/`upper_bound`/`equal_range` 可在对数时间完成范围查询与前驱/后继定位；`try_emplace`、`insert_or_assign` 与节点句柄 `extract`/`merge`（C++17）分别解决避免临时对象、存在则赋值、跨容器搬节点，C++20 的 `contains` 省掉 `find(...) != end()`。`map` 的插入删除不使其他迭代器或引用失效。

`std::unordered_map` 用桶数组加单链表。插入先算 `hash(key) % bucket_count` 定位桶，再沿链比较，相同键只留一个。它不保证顺序，平均查找 $O(1)$，性能取决于**负载因子**（元素数除以桶数）与**哈希质量**。`max_load_factor()` 默认 1.0；当 `size + 1` 超过 `bucket_count * max_load_factor` 时触发 **rehash**：申请更大的桶数组，把节点按新桶号重挂。节点不重新分配，所以 rehash 只使迭代器失效，引用与指针仍有效。libstdc++ 的桶数取自素数表并约按 2 倍增长；实测 500 个元素时 `bucket_count = 709`，`reserve(1'000'000)` 则一次定到 1,056,323。

把 100 万条 `int -> int` 放进去：libstdc++ 的节点是“后继指针 + 键值对”，不缓存哈希码，共 16 字节，节点合计 16,000,000 字节；`reserve` 后桶数组为 1,056,323 × 8 = 8,450,584 字节，总计 24,450,584 字节（约 24.5 MB），分配 1,000,001 次。若不 `reserve`，反复 rehash 把桶数推到 1,832,561，内存约 30.7 MB、分配约 100 万零 19 次；`reserve` 既避免多次线性重挂，也避免桶数过冲。若键是 `std::string`，libstdc++ 会额外缓存 8 字节哈希码，节点变成 24 字节——不要假设节点大小。

链式哈希成功查找平均约 1 + α/2 次比较，不成功约 α 次（α 为负载因子）；α = 1 时约 1.5 与 1 次，前提是哈希均匀且输入非对手构造。`std::hash<int>` 与 `std::hash<uint64_t>` 往往是恒等映射，攻击者把键取成桶数的倍数即可让所有元素挤进一条链，查找退化为线性。下面用 500 个“同余键”演示：

```cpp
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <unordered_map>
#include <vector>

struct AdversarialHash {
    std::size_t operator()(std::uint64_t x) const {
        return static_cast<std::size_t>(x % 1024);   // 只取低位，容易撞车
    }
};

struct SplitMix64 {
    static std::uint64_t mix(std::uint64_t x) {
        x += 0x9e3779b97f4a7c15ULL;
        x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
        x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
        return x ^ (x >> 31);
    }
    std::size_t operator()(std::uint64_t x) const {
        return static_cast<std::size_t>(mix(x));
    }
};

template <class Map>
void run(const char* tag, Map& m, const std::vector<std::uint64_t>& keys) {
    auto t0 = std::chrono::steady_clock::now();
    std::uint64_t sink = 0;
    for (int r = 0; r < 50; ++r)
        for (auto k : keys) sink += static_cast<std::uint64_t>(m.find(k)->second);
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::size_t max_chain = 0;
    for (std::size_t b = 0; b < m.bucket_count(); ++b)
        max_chain = std::max(max_chain, m.bucket_size(b));
    std::cout << tag << ": buckets=" << m.bucket_count()
              << " max_chain=" << max_chain << " sink=" << sink
              << " find=" << ms << " ms\n";
}

int main() {
    constexpr int N = 500;
    std::vector<std::uint64_t> keys;
    for (int i = 0; i < N; ++i)
        keys.push_back(static_cast<std::uint64_t>(i) * 1024ULL);

    std::unordered_map<std::uint64_t, int, AdversarialHash> bad;
    std::unordered_map<std::uint64_t, int, SplitMix64> good;
    for (std::uint64_t k : keys) {
        bad.emplace(k, static_cast<int>(k));
        good.emplace(k, static_cast<int>(k));
    }
    run("bad ", bad, keys);
    run("good", good, keys);
}
```

预期输出（时间列随机器变化，结构列在 libstdc++ 下稳定）：

```text
bad : buckets=709 max_chain=500 sink=6387200000 find=60.6 ms
good: buckets=709 max_chain=4 sink=6387200000 find=0.46 ms
```

同一批键、同一个桶数，坏哈希把 500 个元素挂成一条长链，好哈希的最长链只有 4；2.5 万次查找耗时相差约两个数量级。把 `AdversarialHash` 换成 `SplitMix64` 就能防住“低位同余”这类构造；生产环境若键不可信，还应在种子里混入进程启动时的随机数（如 `std::random_device` 或平台熵源），并定期轮换，避免攻击者离线构造。若对最坏情况有硬性要求，`std::map` 的对数上界更可靠；只读多、写少时，排序 vector 加 `lower_bound` 往往更省内存、更友好缓存。

<details>
<summary>数学推导（可选看）：红黑树高度、链式哈希比较次数与生日碰撞</summary>

**1. 红黑树高度上界**：设根的黑高（从根到 NIL 路径上的黑节点数，含 NIL）为 $bh$。由于红节点不能相邻，任一路径上节点数 $h \le 2bh$。另一方面，黑高为 $bh$ 的子树至少包含 $2^{bh}-1$ 个内部节点（按完全二叉树递推：$N(bh) \ge 1+2N(bh-1)$，$N(1)=1$）。于是

$$
n \ge 2^{h/2}-1 \quad\Longrightarrow\quad h \le 2\log_2(n+1)
$$

代入 $n=10^6$：$h \le 2\log_2(10^6+1)\approx 39.86$，树高不超过 40 层。注意这是上界；随机插入的实际高度通常更接近 $2\log_2 n$ 的较低一侧。

**2. 链式哈希平均比较次数**：设桶数为 $m$、元素数为 $n$、负载因子 $\alpha=n/m$，哈希均匀。一次成功查找期望比较 $1+\alpha/2$ 次（先比较链头 1 次，其余元素平均在链中位位置）；一次不成功查找需走完整条链，期望 $\alpha$ 次。取 $\alpha=1$，分别是约 1.5 次与 1 次。若哈希质量差、元素集中到同一条链，最坏退化为 $n$ 次；`max_chain` 就是用来监控这个退化的指标。

**3. 生日碰撞**：把 $n$ 个键随机映到 $m$ 个哈希值，至少碰撞一次的概率约为

$$
P \approx 1-\exp\left(-\frac{n(n-1)}{2m}\right)
$$

代入 $n=10^5$、$m=2^{32}$：指数项为 $10^5\cdot 99999/(2\cdot 2^{32})\approx 1.164$，$P\approx 1-e^{-1.164}\approx 68.8\%$。代入 $n=1000$：指数项约 $1.16\times 10^{-4}$，$P\approx 0.012\%$。这说明“大表里出现碰撞”是常态，不能假设哈希值不重复；但**元素集中到少数桶**需要攻击者可控的哈希，或很差的实现。

</details>

## string 的 SSO、小对象优化与 allocator

`std::string` 要在“空串、短串、长串”三种形态间保持高效，靠的是**短串优化（Small String Optimization，SSO）**：对象内部预留一块小缓冲区，短串直接存在对象里，不碰堆。libstdc++ 的 `std::string` 是 32 字节：8 字节数据指针 + 8 字节长度 + 16 字节联合体；短串时指针指向联合体内部的 16 字节缓冲区，容量为 15（最后 1 字节留给 NUL），长串时联合体存放堆容量，指针指向堆缓冲区。MSVC 的布局细节不同，但同样是 32 字节对象、15 字符内联。

这意味着构造一个 15 字符的字符串不会调用 `operator new`，而 16 字符就会触发一次堆分配。实测：`std::string s = "123456789012345"`（15 字符）有 `size=15`、`cap=15`、`data()` 位于对象自身地址区间内；改成 16 字符后 `size=16`、`cap=16`，多出 1 次分配、17 字节堆内存（16 字符 + NUL）。若在 15 字符的串后追加 1 个字符，libstdc++ 通常把容量扩到 30 并分配 31 字节。移动长串只是偷走指针，常数时间且 `noexcept`；移动短串要拷贝那 16 字节缓冲区，常数也很小，因此 `std::string` 的移动对两种形态都便宜。注意 MSVC 的 SSO 容量与扩容策略与 libstdc++ 不完全一致，涉及跨平台 ABI 或性能假设时要实测。

SSO 的代价是每个字符串恒定占 32 字节：100 万个平均长度 5 的字符串，`vector<string>` 仅对象就占 32 MB。`std::string_view` 只有指针与长度 16 字节，不拥有内存、不分配、拷贝 `noexcept`；但它不保证 NUL 结尾，也不延长底层字符的生命周期，把临时 `std::string` 的 `string_view` 存下来就会悬垂。它适合函数参数、解析视图与立即消费，不适合长期持有的字符串成员。一个常见的正确用法是：`void log(std::string_view tag, std::string_view msg)`，调用方保证实参活到函数返回；错误用法是 `std::string_view sv = std::string("tmp") + "x";`。

小对象优化并不止于 `string`：`std::function` 对小可调用对象把目标存在对象内，超过阈值才堆分配；`std::optional` 把值直接放进对象；`std::variant` 原地存放最大成员。代价是恒定的对象体积与移动成本：移动带 SBO 的对象要搬内部缓冲区，改了内联缓冲区大小还会破坏 ABI。设计类时若要加 SBO，先算清“常见情况多大、是否会被大量存储、是否值得牺牲移动成本”。

`allocator` 负责把容器的分配请求转成 `::operator new`/`delete`；`std::allocator<T>` 无状态，容器通过 `allocator_traits` 与 `rebind` 取得节点分配器。`list`/`map`/`unordered_map` 每节点一次分配，分配器元数据与对齐让 24 字节节点实际占 32 字节、40 字节节点实际占 48 字节。C++17 的 `std::pmr` 把分配器变成运行期对象：`monotonic_buffer_resource` 在预分配缓冲上做 bump 分配、析构时一次归还；`unsynchronized_pool_resource` 为固定大小对象维护空闲池。把 `pmr::map` 的节点放进池里，可把“每节点一次 malloc”变成“从池里切一块”；代价是资源生命周期必须长于容器，且单调资源不回收单个对象。适合“请求级生命周期”的临时结构：一个请求开始时建资源，结束时整体归还。

| 类型 | 对象大小（x86-64 libstdc++） | 说明 |
| --- | --- | --- |
| `std::string` | 32 B | 15 字符内联 + 指针/长度/容量 |
| `std::string_view` | 16 B | 指针 + 长度，不拥有内存 |
| `std::vector<int>` | 24 B | 三指针 |
| `std::map<int,int>` | 48 B | 树头 + 节点计数等 |
| `std::deque<int>` | 80 B | map 指针 + 两个迭代器 |
| `std::list<int>` | 24 B（对象本身） | 节点另计 24 B + 分配器开销 |

## 算法库、lambda 与 ranges 管道

标准算法通过迭代器与容器解耦：`std::sort` 要随机访问迭代器，`std::list` 因此用成员 `sort`；`lower_bound` 要在有序区间上二分；`nth_element` 平均线性时间找到第 k 小；`stable_sort` 保持相等元素相对顺序但可能额外分配。使用算法要记住：**`remove`/`remove_if`/`unique` 只挪动元素、不改变容器大小**，必须再由 `erase` 截断。lambda 让谓词就地书写，`[&]`、`[=]`、`[x = std::move(x)]` 与泛型 lambda `[](auto&& x)` 覆盖绝大多数需求。下面的程序把“删偶数、排序、二分查找”串起来：

```cpp
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v{5, 1, 4, 2, 8, 3, 7, 6, 9, 0};
    v.erase(std::remove_if(v.begin(), v.end(),
                           [](int x) { return x % 2 == 0; }),
            v.end());
    std::sort(v.begin(), v.end());
    for (int x : v) std::cout << x << ' ';
    std::cout << '\n';
    auto it = std::lower_bound(v.begin(), v.end(), 7);
    std::cout << "lower_bound(7) -> " << *it
              << " at index " << (it - v.begin()) << '\n';
}
```

预期输出：

```text
1 3 5 7 9
lower_bound(7) -> 7 at index 3
```

C++20 的 ranges 把“迭代器对”升级为“范围 + 约束 + 投影”。`std::ranges::sort(v)` 直接收容器；`std::ranges::sort(team, {}, &Employee::salary)` 用投影按成员排序，不必写比较 lambda；`views` 提供惰性、可组合的适配器，`filter`、`transform`、`take` 等用 `|` 串成管道，不分配中间容器，只在被消费时计算；`take(3)` 拿到前三个匹配后提前停止，对无限序列也有效：

```cpp
#include <algorithm>
#include <iostream>
#include <ranges>
#include <string>
#include <vector>

struct Employee {
    std::string name;
    int age;
    double salary;
};

int main() {
    std::vector<Employee> team{
        {"Alice", 32, 18000}, {"Bob", 28, 15000}, {"Cara", 35, 22000},
        {"Dan", 41, 26000}, {"Eve", 30, 17000}, {"Frank", 24, 12000},
    };

    auto names = team
               | std::views::filter([](const Employee& e) { return e.age >= 30; })
               | std::views::transform([](const Employee& e) { return e.name; })
               | std::views::take(3);
    for (const auto& n : names) std::cout << n << ' ';
    std::cout << '\n';

    std::ranges::sort(team, {}, &Employee::salary);
    for (const auto& e : team | std::views::take(2))
        std::cout << e.name << ':' << e.salary << '\n';
}
```

预期输出：

```text
Alice Cara Dan
Frank:12000
Bob:15000
```

这里 `names` 是视图，不复制姓名，只把 `filter → transform → take` 串起来；排序必须在迭代 `names` 之后进行，否则视图会看到新顺序。视图只借用底层范围：底层是临时容器、或视图返回后底层已销毁，遍历就是悬垂。ranges 算法还会做编译期约束检查：对 `std::list` 调 `std::ranges::sort` 会报“不满足 random_access_range”，比旧算法深处的模板报错清晰。需要落成容器时，C++23 有 `std::ranges::to<std::vector>()`，C++20 可用迭代器区间构造。面试里若问“ranges 有什么坑”，答“惰性 + 借用”两点最实在：`views::filter` 的谓词在遍历时调用，底层数据变了结果就变；`views::take` 在 `filter` 后面时可能扫描很多元素才凑够数量，不是“先截断再过滤”。

## 容器选型与性能对比

选容器先问三个问题：需要连续内存吗？需要按序查找还是按键查找？要不要长期持有元素的指针/迭代器？下表把常见场景与代价放在一起：

| 场景 | 首选 | 关键代价与注意 |
| --- | --- | --- |
| 默认的动态数组、顺序遍历、随机访问 | `std::vector` | 扩容搬移；引用/迭代器易失效；提前 `reserve` |
| 两端频繁 push/pop、仍需随机访问 | `std::deque` | 分配次数多、两次寻址；两端插入使迭代器失效 |
| 频繁在中间插入删除且要稳定迭代器 | `std::list` | 节点 24 B 起、缓存差、无随机访问；优先考虑换数据结构 |
| 有序遍历、范围查询、稳定引用 | `std::map`/`std::set` | 节点 40 B 起、指针追逐；查找 $O(\log n)$ |
| 平均常数查找、无需顺序 | `std::unordered_map`/`set` | 最坏 $O(n)$；注意 `reserve`、负载因子、对抗哈希 |
| 只读、键值对、批量构建 | 排序后的 `std::vector` + `lower_bound` | 内存最省、缓存最友好；插入删除线性 |
| 固定大小、编译期长度 | `std::array` | 栈上分配；不退化、不扩容 |
| 只读视图、子串/切片 | `std::string_view`/`std::span` | 不拥有内存；注意生命周期与 NUL 结尾 |
| 位集合 | `std::bitset`/`std::vector<std::uint8_t>` | `vector<bool>` 是特例，代理引用有坑 |

实测 10 万条数据（libstdc++ x86-64）的分配与内存对比如下：

| 容器 | 分配次数 | 活跃内存 | 每元素 |
| --- | :---: | :---: | :---: |
| `vector<int>`（reserve） | 1 | 400,000 B | 4 B |
| `deque<int>` | 790 | 410,608 B | 约 4.1 B |
| `list<int>` | 100,000 | 2,400,000 B | 24 B |
| `map<int,int>` | 100,000 | 4,000,000 B | 40 B |
| `unordered_map<int,int>`（reserve） | 100,001 | 2,463,176 B | 约 24.6 B |

deque 的字节数与 vector 几乎相同，但分配次数是 790 倍；list 与 map 的每元素成本是 vector 的 6 到 10 倍，这还没算分配器块头。`map`/`unordered_map` 的每次查找伴随多次指针追逐，而排序 vector 的二分查找全部落在连续内存上；对“构建一次、查询百万次”的只读数据，排序 vector 往往最优。复杂度相同的对数查找在缓存面前可能差出数倍，复杂度更差的线性顺序扫描有时反而更快；**在自己的数据规模与优化级别下用 benchmark 验证**最可靠。一个经验判断：若数据量小于几百、且要频繁插入删除，别过度设计；若数据量上百万、读多写少，排序 vector 或开放寻址哈希表通常比标准 `map`/`unordered_map` 更合适；若必须最强最坏保证，再回到红黑树。

```svg
<!-- caption: 图 6-2：deque 分段映射、unordered_map 桶链与 string SSO 的内存布局 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="24" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">三种容器的内存布局：deque 分段映射、unordered_map 桶链、string SSO</text>

  <!-- Panel A: deque -->
  <rect x="14" y="40" width="254" height="304" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="141" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">deque：分段映射 + 块内连续</text>
  <text x="28" y="80" font-size="10" fill="var(--svg-muted)">map（指针数组）</text>
  <rect x="40" y="88" width="28" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="54" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">p0</text>
  <rect x="70" y="88" width="28" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="84" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">p1</text>
  <rect x="100" y="88" width="28" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="114" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">p2</text>
  <rect x="130" y="88" width="28" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="144" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">p3</text>
  <rect x="160" y="88" width="28" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="174" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">p4</text>

  <!-- blocks -->
  <line x1="84" y1="108" x2="64" y2="130" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <polygon points="60,124 67,134 70,125" fill="var(--svg-muted)"/>
  <line x1="114" y1="108" x2="136" y2="130" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <polygon points="131,128 140,133 135,123" fill="var(--svg-muted)"/>
  <line x1="144" y1="108" x2="206" y2="130" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <polygon points="201,127 211,132 205,122" fill="var(--svg-muted)"/>

  <rect x="30" y="132" width="68" height="44" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <rect x="34" y="138" width="14" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="50" y="138" width="14" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="66" y="138" width="14" height="24" rx="2" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="2 2"/>
  <rect x="82" y="138" width="12" height="24" rx="2" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="2 2"/>
  <text x="64" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">块 0（部分）</text>

  <rect x="108" y="132" width="64" height="44" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <rect x="112" y="138" width="13" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="127" y="138" width="13" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="142" y="138" width="13" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="157" y="138" width="11" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="140" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">块 1（满）</text>

  <rect x="178" y="132" width="64" height="44" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <rect x="182" y="138" width="13" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="197" y="138" width="13" height="24" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="212" y="138" width="13" height="24" rx="2" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="2 2"/>
  <rect x="227" y="138" width="11" height="24" rx="2" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="2 2"/>
  <text x="210" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">块 2（部分）</text>

  <text x="28" y="212" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">d[i] → map[i/128] → 块内 i%128</text>
  <text x="28" y="230" font-size="10" fill="var(--svg-muted)">随机访问 O(1)，两次解引用</text>
  <text x="28" y="248" font-size="10" fill="var(--svg-muted)">两端 push 只碰首尾块，块满才申请 512 B</text>
  <text x="28" y="266" font-size="10" fill="var(--svg-muted)">map 满 → 指针数翻倍重挂（迭代器失效）</text>
  <text x="28" y="284" font-size="10" fill="var(--svg-muted)">引用/指针仍有效：元素不搬家</text>
  <text x="28" y="302" font-size="10" fill="var(--svg-accent)">100k 个 int：790 次分配、410,608 B</text>
  <text x="28" y="322" font-size="10" fill="var(--svg-muted)">vector 同样 400,000 B，但只分配 1 次</text>

  <!-- Panel B: unordered_map -->
  <rect x="276" y="40" width="254" height="304" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="403" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">unordered_map：桶数组 + 单链表</text>
  <text x="290" y="80" font-size="10" fill="var(--svg-muted)">bucket[]（bucket_count 个）</text>
  <rect x="294" y="88" width="32" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="310" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">0</text>
  <rect x="326" y="88" width="32" height="20" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="342" y="102" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">1</text>
  <rect x="358" y="88" width="32" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="374" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">2</text>
  <rect x="390" y="88" width="32" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="406" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">3</text>
  <rect x="422" y="88" width="32" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="438" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">4</text>
  <rect x="454" y="88" width="32" height="20" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="470" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">5</text>

  <!-- chain bucket 1 -->
  <line x1="342" y1="108" x2="338" y2="130" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <polygon points="332,125 339,134 344,125" fill="var(--svg-amber)"/>
  <rect x="296" y="134" width="84" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="338" y="152" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">next|k1|v1</text>
  <line x1="380" y1="148" x2="384" y2="148" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <polygon points="382,143 390,148 382,153" fill="var(--svg-amber)"/>
  <rect x="390" y="134" width="84" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="432" y="152" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">next|k2|v2</text>
  <text x="486" y="152" font-size="11" fill="var(--svg-muted)">∅</text>
  <text x="390" y="178" font-size="10" fill="var(--svg-muted)">节点 16 B</text>

  <!-- chain bucket 5 -->
  <polyline points="470,108 470,120 488,120 488,186" fill="none" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <polygon points="483,181 488,190 493,181" fill="var(--svg-muted)"/>
  <rect x="452" y="190" width="72" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="488" y="208" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">next|k3|v3</text>

  <text x="290" y="242" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">find：hash(k) % bucket_count → 顺链比较</text>
  <text x="290" y="260" font-size="10" fill="var(--svg-muted)">负载因子 α = size / bucket_count，默认 1.0</text>
  <text x="290" y="278" font-size="10" fill="var(--svg-muted)">α 超限 → rehash：桶翻倍、节点重挂 O(n)</text>
  <text x="290" y="296" font-size="10" fill="var(--svg-muted)">rehash 使迭代器失效，引用/指针仍有效</text>
  <text x="290" y="314" font-size="10" fill="var(--svg-accent)">1M 条键值：桶 1,056,323 + 节点 16 MB</text>
  <text x="290" y="332" font-size="10" fill="var(--svg-muted)">合计约 24.5 MB；同规模 map 的节点约 40 MB</text>

  <!-- Panel C: string SSO -->
  <rect x="538" y="40" width="248" height="304" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="662" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">string：短串内联（SSO）</text>
  <text x="552" y="80" font-size="10" fill="var(--svg-muted)">短串（≤ 15 字符）：无堆分配</text>
  <rect x="552" y="86" width="52" height="34" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="578" y="100" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-teal)">ptr</text>
  <text x="578" y="114" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="606" y="86" width="44" height="34" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="628" y="100" text-anchor="middle" font-size="10" fill="var(--svg-ink)">size</text>
  <text x="628" y="114" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="652" y="86" width="44" height="34" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="674" y="100" text-anchor="middle" font-size="10" fill="var(--svg-ink)">cap</text>
  <text x="674" y="114" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="698" y="86" width="74" height="34" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="735" y="100" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">local[16]</text>
  <text x="735" y="114" text-anchor="middle" font-size="10" fill="var(--svg-muted)">字符 + NUL</text>
  <text x="552" y="136" font-size="10" fill="var(--svg-muted)">ptr 指向对象内 local；data() 与对象同址</text>

  <text x="552" y="158" font-size="10" fill="var(--svg-muted)">长串（16 字符）：一次堆分配</text>
  <rect x="552" y="164" width="52" height="34" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="578" y="178" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)">ptr</text>
  <text x="578" y="192" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="606" y="164" width="44" height="34" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="628" y="178" text-anchor="middle" font-size="10" fill="var(--svg-ink)">size=16</text>
  <text x="628" y="192" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="652" y="164" width="44" height="34" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="674" y="178" text-anchor="middle" font-size="10" fill="var(--svg-ink)">cap=16</text>
  <text x="674" y="192" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 B</text>
  <rect x="698" y="164" width="74" height="34" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="735" y="185" text-anchor="middle" font-size="10" fill="var(--svg-muted)">union 备用</text>
  <line x1="578" y1="198" x2="640" y2="214" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <polygon points="635,210 644,217 633,220" fill="var(--svg-rose)"/>
  <rect x="598" y="218" width="164" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="680" y="237" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">堆块 17 B：16 字符 + NUL</text>

  <text x="552" y="272" font-size="10" fill="var(--svg-muted)">move：长串偷指针 O(1)；短串拷 16 B</text>
  <text x="552" y="290" font-size="10" fill="var(--svg-muted)">阈值 15 字符（libstdc++/MSVC 相同）</text>
  <text x="552" y="308" font-size="10" fill="var(--svg-accent)">1M 个短串 = 32 MB，哪怕每串仅 1 字符</text>
  <text x="552" y="326" font-size="10" fill="var(--svg-muted)">string_view：指针 + 长度（16 B），只借用</text>
</svg>
```

## 面试高频与速查

**Q：`vector` 的扩容倍数是多少？为什么均摊是常数时间？单次最坏呢？**
A：标准只要求 `push_back` 均摊常数，不规定倍数；libstdc++ 用 2 倍，MSVC 用 1.5 倍。均摊常数来自几何级数求和：总搬移次数与最终容量同阶，摊到 n 次插入就是常数；但单次扩容可能搬 n 个元素，最坏是线性的。延迟敏感场景要 `reserve`。`reserve` 只改容量、不构造元素；`resize` 会构造元素。

**Q：哪些操作会让 `vector` 的迭代器/指针/引用失效？遍历中怎么删元素？**
A：扩容或 `reserve` 后全部失效；未扩容的 `push_back` 只影响 `end()`；`insert`/`erase` 让插入/删除点及其后失效；`pop_back` 只影响被删元素与 `end()`。遍历中删除用 `it = v.erase(it)`，或用 erase-remove + `erase`；C++20 可 `std::erase_if`。记住：`erase` 的返回值是下一个有效位置，删除分支不要再 `++it`。

**Q：`map` 和 `unordered_map` 怎么选？为什么 `map` 查找慢？**
A：需要有序遍历、范围查询、稳定最坏保证时用 `map`（红黑树，对数时间，节点 40 B 起，指针追逐）；只需要按键查、追求平均常数且能控制哈希时用 `unordered_map`（桶 + 链，注意 `reserve`、负载因子、对抗哈希）。`map` 慢不只是因为对数复杂度，更因为每个节点独立分配、查找路径上多次缓存未命中；只读批量数据用排序 vector + `lower_bound` 常常更快、更省内存。

**Q：`unordered_map` 什么时候 rehash？`reserve` 有什么用？哪些操作会让迭代器失效？**
A：当插入后元素数超过 `bucket_count * max_load_factor` 时 rehash（桶数增长、节点重挂）；`reserve(n)` 一次性把桶数调到足以容纳 n 个元素且不超过最大负载因子，避免多次 rehash 与桶数过冲。rehash 只使迭代器失效，节点不搬，引用/指针仍有效；`erase` 只使被删元素的迭代器失效。迭代器失效后不能拿来继续遍历，但可以保存节点的引用/指针。

**Q：自定义哈希怎么写？为什么 `std::hash<uint64_t>` 可能被攻击？**
A：把输入充分混合（如 splitmix64 一类雪崩混合），必要时混入随机盐；不要只用 `x % 1024` 这种只取低位的写法。`std::hash<uint64_t>` 常见实现是恒等映射，攻击者知道桶数后可用同余键把元素塞进同一个桶，使查找退化为线性；应对：随机盐、`reserve`、监控最长链，最坏有硬保证时用 `map` 或排序 vector。平均 O(1) 的前提是“哈希均匀且输入非对手构造”。

**Q：`deque` 的内部结构是什么？为什么 `queue`/`stack` 默认用它？为什么两端插入迭代器失效但引用有效？**
A：`deque` 是一个指针数组（map）加若干定长块，块内连续、块间不连续；随机访问要先查 map 再取块内偏移，常数时间但多一次寻址。两端插入只需写首/尾块，块满才分配；元素从不搬家，所以引用/指针稳定；但迭代器记录块边界信息，两端插入可能换块/重挂 map，所以迭代器全部失效。`queue` 需要两端进出（push_back/pop_front），`deque` 正好，且不需要 vector 那样的大块连续内存。

**Q：为什么 `list` 用得少？什么场景仍值得用？**
A：每个节点 24 B 起 + 一次分配，遍历时指针追逐、缓存不友好，随机访问线性；顺序遍历为主的场景通常 `vector` 更快。值得用的场景是：需要稳定迭代器/引用（节点增删不影响其他节点）、需要 O(1) 拼接（`splice`）、或实现 LRU 这类“链表 + 哈希定位”的结构。`forward_list` 再省一个指针，但不支持反向遍历、没有 `size()`。

**Q：`string` 的 SSO 是什么？为什么 `vector<string>` 可能很占内存？`string_view` 有什么风险？**
A：libstdc++/MSVC 的 `std::string` 是 32 字节对象，前 15 个字符直接存在对象内部（SSO），超过才堆分配；所以 100 万个短串仅对象就占 32 MB。`string_view` 只有指针 + 长度 16 字节，不拥有内存、不保证 NUL 结尾，底层字符串销毁后它就悬垂；只适合参数与立即消费。小对象优化（SBO）用在 `std::function`、`optional`、`variant`，代价是对象体积与移动成本。

**Q：算法 `remove` 为什么不删元素？ranges 视图有什么生命周期坑？**
A：`remove`/`remove_if`/`unique` 只把保留元素前移并返回新逻辑末尾，容器大小不变，必须配 `erase` 截断。ranges 视图是惰性的、借用底层范围：底层临时对象销毁、或容器被修改后视图仍在用，都会悬垂或看到意外数据；`take` 放在 `filter` 之后可能扫描很多元素。`ranges::sort` 需要随机访问范围，对 `list` 直接报约束错误。

**Q：容器选型有什么可复用的决策顺序？**
A：先看访问模式（连续遍历/随机访问/按键/两端/中间插删），再看失效语义（能否长期保存迭代器或引用），再看内存预算（每元素字节数、分配次数），最后看一致性要求（最坏保证 vs 平均）。默认 `vector`；需要稳定引用与中间插删才考虑 `list`，需要有序才 `map`，需要平均常数才 `unordered_map`。最后一定要用真实数据规模测。

**一句话记住**：

- 默认用 `vector`，能 `reserve` 就 `reserve`；扩容让所有迭代器/引用失效，单次最坏是线性的。
- 遍历删除用 `it = v.erase(it)` 或 erase-remove；`remove` 不删元素。
- `list`/`map` 的每个节点都是一次分配 + 一次指针追逐；复杂度相同，缓存决定胜负。
- 哈希表怕两件事：没 `reserve` 导致的 rehash 与坏哈希导致的链式退化；`reserve` + 好哈希 + 最长链监控。
- `string` 短串内联 15 字符；`string_view` 只借用、不续命。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 保存了 `&v[i]` 或 `v.begin()`，之后 `push_back` 再访问时崩溃或读到垃圾 | `push_back` 触发扩容，旧缓冲区已释放 | 提前 `reserve`；或改用下标、`deque`；用 ASan 捕获 heap-use-after-free |
| 遍历中 `erase` 后继续 `++it`，程序崩溃或跳过元素 | `erase` 使当前及之后迭代器失效 | 用 `it = v.erase(it)`；或 erase-remove 惯用法；C++20 `std::erase_if` |
| `vector<int>` 的 `reserve` 之后仍被扩容，容量反复跳动 | 只 reserve 了初始量，后续插入超出 | 估算上界一次 reserve；或改用 `deque`；监控 `capacity()` |
| `deque` 在两端插入后保存的迭代器失效，但元素引用仍有效 | 两端插入使迭代器失效，元素不搬家 | 保存引用/指针而非迭代器；需要稳定迭代器时改用 `std::list` |
| `list` 内存暴涨、遍历慢得离谱 | 每节点 24 B 起 + 分配器开销，指针追逐导致缓存未命中 | 顺序遍历为主的场景改 `vector`；确需稳定迭代器再考虑 `list` |
| `unordered_map` 查询突然退化，或输入键让耗时暴涨 | 哈希冲突严重（如恒等哈希 + 同余键），或未 `reserve` 导致多次 rehash | 自定义良好哈希（splitmix64/加盐），`reserve`，必要时设 `max_load_factor`；对抗输入改用 `map` |
| 用 `string_view` 保存临时 `std::string` 的内容，之后读取出乱码 | `string_view` 不拥有内存，底层对象已析构 | 立即消费；需要长期保存时转成 `std::string`；注意 `string_view` 不保证 NUL 结尾 |
| 用 `map[k]` 查询却往表里插入了默认元素 | `operator[]` 在键不存在时插入默认值 | 查询用 `find`/`at`/`contains`（C++20）；只有确实要插入时才用 `operator[]` 或 `try_emplace` |
| `reserve(n)` 之后直接下标访问 `v[i]`，读到的不是期望值 | `reserve` 只改容量，不改变 `size`，元素未构造 | 用 `resize`/`emplace_back` 构造元素；`reserve` 后仍要写入 |
| `std::vector<bool>` 里取 `&v[0]` 编译失败或行为异常 | 位压缩代理引用，不返回 `bool&`，也没有 `data()` | 需要地址或位运算时用 `vector<uint8_t>`/`std::bitset`；只读位集合可保留 |
| 用 `unordered_map` 存 100 万条结果发现内存比预估多一倍，且未 `reserve` | 每个节点一次分配 + 桶数组过冲 + 分配器块头 | 先 `reserve` 并设 `max_load_factor`，再用 `/usr/bin/time -v` 或 massif 核对活跃内存；预估时按节点字节数 + 桶数×8 计算 |
| `ranges` 管道在函数返回后再遍历，读到乱码或崩溃 | 视图借用了局部容器，容器已析构 | 立即消费，或把视图落成容器（C++23 `ranges::to`，C++20 用迭代器区间构造）；不要把视图当长期存储 |

### 排错命令与定位步骤

1. **让失效访问当场报错**：libstdc++ 的调试模式与断言能抓住越界下标和非法迭代器；ASan 能抓住 UAF 与越界。两者一起开，比等“线上偶发崩溃”便宜得多。注意 `_GLIBCXX_DEBUG` 会改变容器 ABI，必须全项目统一开启。

```bash
# 统一开启 libstdc++ 调试断言 + ASan/UBSan
g++ -std=c++20 -g -O1 -D_GLIBCXX_DEBUG -D_GLIBCXX_ASSERTIONS \
    -fsanitize=address,undefined bad_iter.cpp -o bad_iter
./bad_iter     # 预期：在失效迭代器/越界处直接报错并给出源码行，而不是静默 UB
```

2. **gdb 抓崩溃现场**：若程序在 release 下崩溃，先用 `-g` 构建复现，再让 gdb 打印调用栈与局部变量。容器崩溃时，重点看崩溃地址是否来自已释放的缓冲区、`it` 是否等于某次扩容前的位置。

```bash
gdb -batch -ex run -ex bt -ex 'info locals' --args ./bad_iter
# 交互式：gdb ./bad_iter，run 后执行 bt、frame N、p it、p &v[0]、p v.capacity()
```

3. **量化分配与峰值内存**：`/usr/bin/time -v` 看最大常驻内存与缺页；Valgrind massif 看堆峰值与分配来源；若怀疑节点开销，比较“实际活跃字节”和“理论节点字节数”。MSVC 可用 Visual Studio 诊断工具或 CRT 堆调试标志。

```bash
/usr/bin/time -v ./bench 2>&1 | grep -E 'Maximum resident|Elapsed|User time'
valgrind --tool=massif --stacks=no ./bench
ms_print massif.out.12345 | head -60     # 文件名以实际 PID 为准；看峰值时刻的分配热点
```

4. **定位查找热点与哈希退化**：`perf stat` 先看 IPC、缓存缺失与分支失败；`perf record -g` 找热点函数（`map` 的节点访问常表现为 `_Rb_tree` 路径上的 cache-miss）。哈希退化看程序自行打印的 `bucket_count`、`load_factor`、最长链：不要只看平均耗时，还要看输入是否可被构造。

```bash
perf stat -e cycles,instructions,cache-references,cache-misses ./bench
perf record -g -F 99 ./bench && perf report --stdio --no-children | head -40
# 程序内监控（示例）：
#   std::cout << m.bucket_count() << ' ' << m.load_factor() << ' ' << max_chain << '\n';
```

5. **用基准而不是直觉验证选型**：同一数据规模、同一查询集合下对比两种结构；Release 构建、足够大的数据、重复多次看中位数；用 `benchmark::DoNotOptimize` 防止结果被优化掉（第 8 章详述）。若 `map` 换排序 vector 后 P99 明显下降，再用 `perf stat` 验证 cache-miss 是否同步下降。

```bash
# 简化的 A/B：同一程序分别用 vector/map/unordered_map 跑，记录构建与查询耗时
./bench --container=vector --n=1000000 --queries=1000000
./bench --container=map    --n=1000000 --queries=1000000
./bench --container=umap   --n=1000000 --queries=1000000
```

### 工程实践建议

- **默认 `vector`**：只有明确需要稳定引用（`list`）、有序范围（`map`）或平均常数查找（`unordered_map`）时才换；换之前先写出原因与测量数据。
- **容量即性能**：在循环前 `reserve`；对不可信输入先设上限再 `reserve`，防止恶意大输入直接触发巨量内存分配；用 `capacity()`/`load_factor()`/`bucket_count()` 做监控指标。
- **把失效规则写进代码风格**：不在容器可能扩容时保存指针/迭代器；遍历删除用统一惯用法；需要跨扩容保存元素时用 `deque`/`list` 或存索引。
- **小字符串与节点分配是隐藏成本**：大量短串考虑 `string_view` 的视图 + 字符串池；大量节点考虑 `pmr` 或开放寻址容器（`absl::flat_hash_map` 等），但先确认收益能覆盖复杂度。
- **测试要开内存调试**：CI 里保留 ASan/UBSan 与 libstdc++ debug 构建；再补一个 TSan 构建（并发场景）；Release 构建也要跑单测，避免“Debug 通过、Release 崩”。
- **选型结论要可复现**：记录数据规模、查询分布、构建/更新比例、编译器与 flags；不要拿“10 万条随机 int”的 benchmark 给“百万条字符串、写多读少”的线上场景背书。

## 实战小任务

**目标（约 20–30 分钟）**：用 `std::list` + `std::unordered_map` 实现一个固定容量的 LRU 缓存，`get`/`put` 平均常数时间；重点验证三件事：`splice` 不使迭代器失效、`unordered_map` 存“链表迭代器”的写法正确、淘汰与更新不破坏 `size` 上限。完成后你能把“迭代器失效规则”和“节点型容器选型”真正用起来。

**步骤**：

1. 想清楚结构：`list<pair<int,int>>` 按“最近使用到最久未用”排列（`front` 最新），`unordered_map<int, list<...>::iterator>` 负责 O(1) 定位。
2. 实现 `get`：命中后用 `order_.splice(order_.begin(), order_, it->second)` 把节点挪到链头；`splice` 只改指针，不使任何迭代器失效，所以 map 里存的迭代器仍然可用。
3. 实现 `put`：已存在则更新值并挪到链头；不存在且已满，则删除链尾节点（先从 map 删除，再 `pop_back`）；最后插入链头并登记迭代器。
4. 写 `main` 覆盖“命中后淘汰顺序变化”“更新不增加 size”“容量为 0”“访问已淘汰键”四种情况；再开 ASan/UBSan 与 libstdc++ 调试模式跑一遍。

```cpp
#include <cstddef>
#include <iostream>
#include <iterator>   // std::prev
#include <list>
#include <optional>
#include <unordered_map>
#include <utility>

class LRUCache {
public:
    explicit LRUCache(std::size_t capacity) : cap_(capacity) {}

    std::optional<int> get(int key) {
        auto it = map_.find(key);
        if (it == map_.end()) return std::nullopt;
        // 命中：把节点 splice 到链头，O(1)，链表迭代器不失效
        order_.splice(order_.begin(), order_, it->second);
        return it->second->second;
    }

    void put(int key, int value) {
        if (cap_ == 0) return;
        auto it = map_.find(key);
        if (it != map_.end()) {               // 更新已有键：不改 size
            it->second->second = value;
            order_.splice(order_.begin(), order_, it->second);
            return;
        }
        if (map_.size() == cap_) {            // 淘汰最久未用：链尾
            auto victim = std::prev(order_.end());
            map_.erase(victim->first);
            order_.pop_back();
        }
        order_.emplace_front(key, value);     // front 是最近使用
        map_.emplace(key, order_.begin());    // 保存链表迭代器
    }

    std::size_t size() const { return map_.size(); }

private:
    std::size_t cap_;
    std::list<std::pair<int, int>> order_;
    std::unordered_map<int, std::list<std::pair<int, int>>::iterator> map_;
};

int main() {
    LRUCache cache(2);                        // 容量 2
    cache.put(1, 10);
    cache.put(2, 20);
    std::cout << "get(1)=" << cache.get(1).value_or(-1) << '\n';   // 10，1 变最新
    cache.put(3, 30);                         // 淘汰最久未用的 2
    std::cout << "get(2)=" << (cache.get(2) ? "hit" : "miss") << '\n';
    std::cout << "get(3)=" << cache.get(3).value_or(-1) << '\n';   // 30
    cache.put(1, 11);                         // 更新 1，不增加 size
    cache.put(4, 40);                         // 淘汰 3
    std::cout << "get(3)=" << (cache.get(3) ? "hit" : "miss")
              << " get(1)=" << cache.get(1).value_or(-1) << '\n';
    std::cout << "size=" << cache.size() << '\n';
}
```

编译并运行（推荐两条：一条普通 + ASan，一条加 libstdc++ 调试断言）：

```bash
g++ -std=c++20 -Wall -Wextra -Wpedantic -g -O1 \
    -fsanitize=address,undefined lru.cpp -o lru && ./lru

g++ -std=c++20 -Wall -Wextra -Wpedantic -g -O1 -D_GLIBCXX_DEBUG \
    -D_GLIBCXX_ASSERTIONS lru.cpp -o lru_dbg && ./lru_dbg
```

预期输出：

```text
get(1)=10
get(2)=miss
get(3)=30
get(3)=miss get(1)=11
size=2
```

**验收标准**：

- [ ] 输出与上面 5 行完全一致；`get` 命中后再次 `put` 触发淘汰时，被淘汰的是“最久未用”而不是“最早插入”。
- [ ] `get`/`put` 平均时间复杂度为 O(1)：没有遍历链表或遍历 map；`splice` 是 O(1)，map 查找/插入/删除平均 O(1)。
- [ ] `put` 更新已有键后 `size()` 不变；容量为 0 时 `put` 安全返回；`get` 不存在的键返回 `std::nullopt`。
- [ ] 在 `-D_GLIBCXX_DEBUG` 与 ASan/UBSan 下运行无报错；能解释为什么 `map_` 里存的链表迭代器在 `splice` 后仍然有效。
- [ ] 能说出一个边界：如果保存的是 `std::vector` 的迭代器，同样的“挪到头部”逻辑为什么会失效。

**可选扩展**：

- 给每个条目加 TTL（过期时间），`get` 时检查并懒删除；用过期的 LRU 实现一个小缓存。
- 用 `std::unordered_map` 的 `reserve` 预分配容量；用 `perf stat` 对比 `reserve` 前后的吞吐。再实现一个“每个节点用 `std::map` 按访问时间排序”的简单版本，对比两者在 10 万次操作下的耗时与内存。
- 把缓存做成线程安全（单锁或分片锁），用 TSan 跑并发 `get`/`put`；思考分片锁下“全局容量”如何约束。
- 用 `std::pmr::monotonic_buffer_resource` 或对象池管理节点，对比默认分配器的分配次数与耗时。

## 本章小结

- `vector` 用三指针维持连续缓冲区，对象 24 字节；2 倍增长下 1000 次插入搬移 1023 次，均摊常数但单次最坏线性；`reserve` 消除搬移，扩容使全部迭代器、指针、引用失效。
- `deque` 以“map + 定长块”实现分段连续，随机访问两次寻址、两端插入只碰首尾块；引用稳定、迭代器在两端插入时失效；10 万个 `int` 的分配次数远高于 vector，字节数却接近。`list` 每节点 24 B 起，插入删除与 `splice` 为常数时间且引用稳定，但缓存局部性差；顺序遍历为主时应选 `vector`。
- `map`/`set` 是红黑树，树高有上界、节点 40 B 起，查找稳定对数级、迭代器稳定；只读批量场景可改用排序 vector 或 C++23 `flat_map`。
- `unordered_map` 是桶数组加单链表，负载因子超限触发 rehash；`reserve` 可降低内存与重挂成本；自定义哈希要防对抗输入，最坏退化为线性。
- `string` 的 SSO 在 32 字节对象内联 15 个字符，短串零分配、长串一次堆分配；`string_view` 只借用不拥有；小对象优化以固定对象体积换取免分配。
- 算法与容器解耦，`remove` 不删元素、必须配合 `erase`；ranges 提供约束、投影与惰性管道，视图生命周期不能超过底层范围。选型要在真实数据上实测。

## 动手练习与思考题

**练习 1（扩容成本核算）**：`vector<int>` 用 `push_back` 逐个加入 100000 个元素。增长倍数为 2 与 1.5 时，总搬移次数与分配次数各约多少？若插入前 `reserve(100000)` 呢？为什么 `reserve` 之后 `size()` 仍为 0？

<details>
<summary>参考答案与解题思路</summary>

2 倍增长时容量序列为 1、2、4、…、131072，共 18 次分配，累计搬移 1+2+…+65536 = 131071 次（约 n 次）。1.5 倍增长（MSVC 的 `old + old/2` 规则）容量到 138255，共 30 次分配，搬移约 276521 次（约 2.77n；用几何级数看，搬移量约为最终容量的 2 倍）。`reserve(100000)` 只分配 1 次、搬移 0 次，`capacity()` 变为 100000；它只改变容量、不构造元素，所以 `size()` 仍为 0。思路要点：**均摊复杂度是“总成本除以 n”，不是“每次操作最坏成本”；1.5 倍策略空间更省，但搬移更多。**

</details>

**练习 2（迭代器失效排查）**：下面代码想删除所有偶数并统计删除个数，指出至少两处问题并给出两种修法（迭代器版与 erase-remove 版）：

```cpp
std::vector<int> v{1, 2, 3, 4, 5, 6};
int removed = 0;
for (auto it = v.begin(); it != v.end(); ++it) {
    if (*it % 2 == 0) {
        v.erase(it);
        ++removed;
    }
}
```

<details>
<summary>参考答案与解题思路</summary>

第一处问题：`erase(it)` 后 `it` 立即失效，循环头的 `++it` 是未定义行为；第二处问题（逻辑上）是后面元素前移，即使侥幸没崩溃也可能跳过元素，统计与结果都不可靠。

迭代器版：

```cpp
for (auto it = v.begin(); it != v.end(); ) {
    if (*it % 2 == 0) { it = v.erase(it); ++removed; }
    else { ++it; }
}
```

`erase` 返回被删元素之后的新位置，所以删除分支不要再自增。erase-remove 版：

```cpp
auto new_end = std::remove_if(v.begin(), v.end(), [](int x) { return x % 2 == 0; });
removed = static_cast<int>(v.end() - new_end);
v.erase(new_end, v.end());
```

`remove_if` 把保留元素前移并返回新逻辑末尾，需再 `erase` 截断；C++20 可写 `std::erase_if(v, pred)`（但注意它不返回删除个数，需要的话得自己前后比 size）。避免在遍历中增删容器；若必须频繁删，考虑“标记 + 重建”或 `list`。思路要点：**失效的不是“值”，而是“位置”；`erase` 给了你下一个位置。**

</details>

**练习 3（对抗哈希与桶数）**：某服务用 `unordered_map<uint64_t,int>` 存 10 万条记录，键由客户端提交；攻击者提交一批对桶数取模相同的键（初始桶数 1009，负载因子 1.0）。这些键会怎样分布？查找复杂度如何？给出三条防御措施，并说明为什么换成 `std::hash<std::string>` 加盐仍不能根治。

<details>
<summary>参考答案与解题思路</summary>

桶号是 `hash(key) % bucket_count`，而 `std::hash<uint64_t>` 通常是恒等映射；键取 1009 的倍数时全部落进 0 号桶，形成长度为 n 的单链表，查找退化为线性（10 万条约 10 万次比较），插入也会退化。rehash 会改变桶数，但只要攻击者能猜到桶数序列仍可构造碰撞，且 rehash 本身还要线性重挂。即便改成字符串键，`std::hash<std::string>` 的实现也可能被离线分析；如果盐不是随机且不可预测，攻击者仍能构造同余/碰撞输入；标准也不保证哈希实现细节。

防御：1）对不可信键用带随机种子的强混合哈希（splitmix64 等），种子在进程启动时随机生成并定期轮换；2）插入前 `reserve` 并设置合适的 `max_load_factor`，降低 rehash 与桶数过冲；3）最坏情况有硬要求时改用 `std::map` 或排序 vector，并监控最长链与桶数。还可以对请求做输入限流/大小上限，避免单请求把表撑爆。根本原因：哈希表平均 O(1) 依赖输入分布假设；当输入可被对手控制时，必须把“最坏情况”纳入设计。思路要点：**先问键是否可信，再决定容器与哈希。**

</details>

**练习 4（选型与 ranges）**：团队维护 200 万条员工记录：按 `id` 精确查找（高频）、按 `salary` 范围查询（中频）、按 `age` 排序输出（低频），内存上限 512 MB。给出容器组合与估算；用 ranges 写管道：过滤 `age >= 30`、按 `salary` 降序、取前 3 名输出 `name`。若返回视图，有什么生命周期风险？

<details>
<summary>参考答案与解题思路</summary>

按 `id` 查：`unordered_map<uint32_t, uint32_t>` 存 `id -> 下标`，实体放 `vector<Employee>`；200 万条实体约 2M × (32 B `string` + 24 B 其他) ≈ 112 MB，哈希节点与桶约 60–80 MB。按 `salary` 范围查：另建排序的 `vector<uint32_t>` 索引（8 MB）或 `multimap`（约 96 MB），用 `lower_bound` 定位。按 `age` 排序输出低频，临时拷贝索引排序即可；总内存可控制在 512 MB 内，`name` 较长时可用 `string_view` 指向字符串池或 `pmr`。注意 `unordered_map` 要 `reserve(2'000'000)`，否则 rehash 期间的峰值与耗时都不可控。

ranges 管道示例（小数据演示；真实数据把 `staff` 换成 200 万条即可）：

```cpp
#include <algorithm>
#include <cstdint>
#include <functional>
#include <iostream>
#include <ranges>
#include <string>
#include <vector>

struct Employee { std::uint32_t id; std::string name; int age; double salary; };

int main() {
    std::vector<Employee> staff{
        {1, "Alice", 32, 18000}, {2, "Bob", 28, 15000},
        {3, "Cara", 35, 22000},  {4, "Dan", 41, 26000},
        {5, "Eve", 30, 17000},   {6, "Frank", 24, 12000},
    };
    std::ranges::sort(staff, std::greater<>{}, &Employee::salary);
    for (const auto& e : staff
             | std::views::filter([](const Employee& x) { return x.age >= 30; })
             | std::views::take(3))
        std::cout << e.name << ' ' << e.salary << '\n';
}
```

预期输出：`Dan 26000`、`Cara 22000`、`Alice 18000`（已按 salary 降序；若先 `take` 再排序会错误）。必须先按 `salary` 排序再 `take(3)`，否则只拿到未排序数据里满足条件的前三条。若返回视图而 `staff` 是局部变量，遍历时底层已析构，视图悬垂；应立即消费或保证底层生命周期覆盖视图。另外注意：过滤后再取前 3 会扫描到第 3 个满足条件的元素为止；数据量很大时，可先排序再过滤，或先按年龄建索引。思路要点：**“视图返回”就是把生命周期责任交给调用方；对外接口返回容器通常更安全。**

</details>
