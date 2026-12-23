---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: cpp
series_order: 6
series_title: C++
tags: [C++, 现代C++, 系统编程]
title: C++ 06 · STL 容器内部结构与性能
summary: 拆开 STL 容器的内存布局：vector 增长与迭代器失效、deque 分段映射、红黑树与哈希桶、string SSO，建立容器选型与复杂度分析能力。
---

## 本章目标与前置知识

第 5 章把模板当成“复印机”，这一章拆开它浇筑出的成品。STL 容器规定了元素在内存里如何排列、扩容时如何搬移、迭代器何时失效，以及一次查找要访问几块内存；这些细节决定复杂度是 $O(1)$ 还是 $O(n)$，也决定程序在缓存与 TLB 面前是“顺着走”还是“满地图跳”。

读完本章你应当能够：

- 画出 `vector` 的三指针布局，推导倍增扩容的搬移次数与均摊复杂度，说明 `reserve` 的价值与各类操作的迭代器失效规则。
- 解释 `deque` 的“map + 定长块”结构、`list` 的节点开销，用分配次数与每元素字节数定量比较三者。
- 说明红黑树的高度界与查找代价、`map` 节点布局，以及 `unordered_map` 的桶链、负载因子、rehash 与对抗性哈希。
- 解释 `string` 的 SSO 布局、短串阈值与堆分配时机，理解小对象优化的收益与代价，并了解 `allocator` 与 `std::pmr`。
- 用算法库、lambda 与 C++20 ranges 管道完成过滤、变换、投影，并判断惰性视图的生命周期风险。
- 根据访问模式、失效语义与内存开销选择容器，并用实测数据验证。

**前置知识**：第 1 章 ODR、第 2 章 RAII 与智能指针、第 5 章模板与 type_traits；熟悉 `std::vector`、`std::map`、`std::string` 的常用接口。示例以 C++17 为主，ranges 管道需要 C++20（GCC 10+、Clang 14+、MSVC 19.30+）。下列字节数、分配次数与容量序列来自 x86-64 + libstdc++ 实测，MSVC 的 `string` 布局、`unordered_map` 桶数策略与 1.5 倍 `vector` 增长会略有差异。

## vector：连续内存的代价与红利

`std::vector` 的对象只有三个指针：`begin` 指向缓冲区首元素，`end` 指向最后一个元素之后，`cap_end` 指向容量末尾。三个指针各 8 字节，64 位下 `sizeof(std::vector<int>)` 恒为 24。元素连续存放在 `begin` 到 `cap_end` 的堆缓冲区里，`size() = end - begin`。连续布局的红利是随机访问只需一次基址加偏移、顺序遍历能最大化缓存行利用率与硬件预取；代价是一旦容量不够，整块缓冲区必须搬家，所有指向旧元素的迭代器、指针和引用瞬间失效。

### 扩容：为什么均摊是 O(1)

`push_back` 在 `size == capacity` 时触发扩容。标准没有规定增长倍数，只要求 `push_back` 的均摊复杂度为 $O(1)$；libstdc++ 选择 2 倍，MSVC 选择 1.5 倍。扩容时先申请能容纳更多元素的新内存，把旧元素逐个移动（若移动构造不是 `noexcept`，为保留强异常保证会退化为拷贝），再释放旧块。

以 2 倍增长为例，容量依次为 $1, 2, 4, \dots, 2^m$，在容量达到 $2^m$ 之前累计搬移的元素数为：

$$
M = \sum_{k=0}^{m-1} 2^k = 2^m - 1
$$

也就是说，1000 次 `push_back` 最终容量为 1024，只搬移了 1023 次元素，均摊到每次插入不到 1.1 次，故均摊为 $O(1)$。但**单次最坏**仍是 $O(n)$：在已有 100 万个元素时触发扩容，这一拍就要搬 100 万个对象，延迟敏感的系统必须提前 `reserve`。1.5 倍增长（MSVC）下，容量序列为 $1,2,3,4,6,9,13,\dots,1066$，1000 次插入要 18 次分配、累计搬移 2137 次，约为 2 倍策略的两倍——空间浪费少一些，搬移多一些。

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

`moves=1023` 正是 $1+2+\cdots+512$；`copies=0` 是因为移动构造声明了 `noexcept`。若去掉 `noexcept`，标准库为满足扩容失败时原容器不变的强保证，会改用拷贝，`copies` 立刻变成 1023——这就是移动构造要尽量 `noexcept` 的底层原因。`reserve(1000)` 一次分配到位、后续零搬移，但不改变 `size`。

### 迭代器、指针与引用何时失效

不同操作的失效范围不同：

| 操作 | 失效范围 | 说明 |
| --- | --- | --- |
| `push_back`/`emplace_back`，未扩容 | 仅 `end()` 及之后的迭代器 | 已有元素的引用、指针、迭代器仍有效 |
| `push_back`/`emplace_back`，发生扩容 | 全部迭代器、指针、引用 | 整块缓冲区已搬走，旧地址被释放 |
| `reserve(n)` 且 $n > capacity$ | 全部迭代器、指针、引用 | 即使 `size` 不变，存储也换了 |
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

`erase` 返回被删元素之后的新位置，正确写法是 `it = v.erase(it);`（不要再 `++it`）；更推荐 erase-remove：`v.erase(std::remove_if(...), v.end())`，C++20 可直接 `std::erase_if(v, pred)`。把元素地址存进别处同样危险：`auto* p = &v[0]; v.push_back(x);` 之后 `p` 可能悬垂，应提前 `reserve` 或改用下标。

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

`std::deque` 用“分段连续”换掉了“整体连续”。它内部有一个 **map**（指针数组），每个指针指向一块固定大小的缓冲区；libstdc++ 的块大小是 512 字节，因此 `int` 每块存 $512/4=128$ 个，`double` 每块 64 个，元素本身超过 512 字节则一块只放一个。deque 对象保存 map 指针、map 大小与两个迭代器（各含 4 个指针），64 位下 `sizeof(std::deque<int>)` 实测为 80 字节。随机访问 `d[i]` 要做两次寻址：先算块号 $i / 128$ 从 map 取块，再取块内偏移 $i \bmod 128$，仍是 $O(1)$，只是多一次解引用。

两端插入是 deque 的主场：只要首块前端或尾块后端还有空位，`push_front`/`push_back` 只写一个元素、$O(1)$ 且不搬移已有元素；块满才申请新的 512 字节，map 满则指针数组翻倍重挂。元素从不搬家，**引用与指针始终有效**，但两端插入会使所有迭代器失效（迭代器的块边界信息可能改变）；中间插入则全部迭代器与引用失效。deque 的内存总量接近 vector，但分配次数多得多：实测 10 万个 `int`，deque 做了 790 次分配、活跃内存 410,608 字节（782 个块 × 512 字节，加 10,224 字节的 map），而 vector 只做 1 次分配、400,000 字节。它适合“两端都要进出、又希望随机访问”的队列；`std::queue` 与 `std::stack` 的默认底层容器正是 deque（`priority_queue` 默认用 vector）。

`std::list` 是双向链表：每个节点保存前驱、后继和值，`int` 节点在 64 位下占 24 字节——4 字节数据之外有 16 字节指针与 4 字节对齐填充，是数据的 6 倍。10 万个 `int` 需要 10 万次分配、节点本身 2,400,000 字节，再叠加分配器元数据（glibc 的 24 字节请求实际占 32 字节块），总内存约 3.2 MB。链表的长处是**插入、删除、拼接（`splice`）均为 $O(1)$，且永不搬移元素**，迭代器与被引用元素在其余节点增删时保持稳定；短处是随机访问 $O(n)$、每节点一次指针追逐、遍历时几乎每步都缓存未命中。顺序遍历为主的场景，`vector` 即使多搬几次也往往比 `list` 快。`std::forward_list` 是单向链表，节点只剩一个后继指针（`int` 节点 16 字节），但不支持反向遍历，也没有 `size()` 成员，只在确需省指针时考虑。

## 红黑树与哈希桶：有序查找 vs 平均常数

`std::map`、`std::set`、`std::multimap`、`std::multiset` 的底层都是红黑树。它用颜色与旋转维持近似平衡：节点非红即黑；根为黑；红节点的孩子都是黑；从任一节点到其所有叶子的路径上黑节点数相同；叶子（NIL）为黑。第四条保证最长路径不超过最短路径的两倍，从而树高有上界：

$$
h \le 2\log_2(n+1)
$$

对 $n=10^6$ 个节点，树高至多约 40 层，实际约 20 层，一次查找约 20 次比较；但节点逐个分配、彼此不相邻，每次比较都要跳指针。这正是 `map` 查找慢于“有序数组上二分”的根源：后者同样比较约 20 次，却全部命中连续缓存行。

libstdc++ 中 `map<int,int>` 的节点由 `_Rb_tree_node_base`（颜色枚举 + 3 个指针，32 字节）加 `pair<const int,int>`（8 字节）组成，共 40 字节；`sizeof(std::map<int,int>)` 为 48 字节。实测 10 万条目节点内存 4,000,000 字节（40 B × 10 万），100 万条目约 40 MB，再加上 glibc 每个 40 字节请求实际占用 48 字节的块头与对齐，接近 48 MB。作为对照，100 万个 `int` 的 vector 只占 4 MB，`list<int>` 约 24 MB。树的优势在于有序：`lower_bound`/`upper_bound`/`equal_range` 可在 $O(\log n)$ 内完成范围查询与前驱/后继定位；`try_emplace`、`insert_or_assign` 与节点句柄 `extract`/`merge`（C++17）分别解决避免临时对象、存在则赋值、跨容器搬节点，C++20 的 `contains` 省掉 `find(...) != end()`。`map` 的插入删除不使其他迭代器或引用失效。

`std::unordered_map` 用桶数组加单链表。插入先算 `hash(key) % bucket_count` 定位桶，再沿链比较，相同键只留一个。它不保证顺序，平均查找 $O(1)$，性能取决于**负载因子** $\alpha = \text{size} / \text{bucket\_count}$ 与**哈希质量**。`max_load_factor()` 默认 1.0；当 `size + 1 > bucket_count * max_load_factor` 时触发 **rehash**：申请更大的桶数组，把节点按新桶号重挂。节点不重新分配，所以 rehash 只使迭代器失效，引用与指针仍有效。libstdc++ 的桶数取自素数表并约按 2 倍增长；实测 500 个元素时 `bucket_count = 709`，`reserve(1'000'000)` 则一次定到 1,056,323。

把 100 万条 `int -> int` 放进去：libstdc++ 的节点是“后继指针 + 键值对”，不缓存哈希码，共 16 字节，节点合计 16,000,000 字节；`reserve` 后桶数组为 $1{,}056{,}323 \times 8 = 8{,}450{,}584$ 字节，总计 24,450,584 字节（约 24.5 MB），分配 1,000,001 次。若不 `reserve`，反复 rehash 把桶数推到 1,832,561，内存约 30.7 MB、分配约 100 万零 19 次；`reserve` 既避免多次 $O(n)$ 重挂，也避免桶数过冲。若键是 `std::string`，libstdc++ 会额外缓存 8 字节哈希码，节点变成 24 字节——不要假设节点大小。

链式哈希成功查找平均约 $1 + \alpha/2$ 次比较，不成功约 $\alpha$ 次；$\alpha = 1$ 时约 1.5 与 1 次，前提是哈希均匀且输入非对手构造。`std::hash<int>` 与 `std::hash<uint64_t>` 往往是恒等映射，攻击者把键取成桶数的倍数即可让所有元素挤进一条链，查找退化为 $O(n)$。下面用 500 个“同余键”演示：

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

同一批键、同一个桶数，坏哈希把 500 个元素挂成一条长链，好哈希的最长链只有 4；2.5 万次查找耗时相差约两个数量级。把 `AdversarialHash` 换成 `SplitMix64` 就能防住“低位同余”这类构造；生产环境若键不可信，还应在种子里混入进程启动时的随机数。若对最坏情况有硬性要求，`std::map` 的 $O(\log n)$ 上界更可靠；只读多、写少时，排序 vector 加 `lower_bound` 往往更省内存、更友好缓存。哈希碰撞的“生日效应”也值得记住：$n$ 个随机键映到 $m$ 个哈希值，至少一次碰撞的概率约为

$$
P \approx 1 - e^{-n(n-1)/(2m)}
$$

当 $n = 10^5$、$m = 2^{32}$ 时 $P \approx 68.8\%$；$n = 1000$ 时仅约 $0.012\%$。

## string 的 SSO、小对象优化与 allocator

`std::string` 要在“空串、短串、长串”三种形态间保持高效，靠的是**短串优化（Small String Optimization，SSO）**：对象内部预留一块小缓冲区，短串直接存在对象里，不碰堆。libstdc++ 的 `std::string` 是 32 字节：8 字节数据指针 + 8 字节长度 + 16 字节联合体；短串时指针指向联合体内部的 16 字节缓冲区，容量为 15（最后 1 字节留给 NUL），长串时联合体存放堆容量，指针指向堆缓冲区。MSVC 的布局细节不同，但同样是 32 字节对象、15 字符内联。

这意味着构造一个 15 字符的字符串不会调用 `operator new`，而 16 字符就会触发一次堆分配。实测：`std::string s = "123456789012345"`（15 字符）有 `size=15`、`cap=15`、`data()` 位于对象自身地址区间内；改成 16 字符后 `size=16`、`cap=16`，多出 1 次分配、17 字节堆内存（16 字符 + NUL）。若在 15 字符的串后追加 1 个字符，libstdc++ 通常把容量扩到 30 并分配 31 字节。移动长串只是偷走指针，$O(1)$ 且 `noexcept`；移动短串要拷贝那 16 字节缓冲区，常数也很小，因此 `std::string` 的移动对两种形态都便宜。

SSO 的代价是每个字符串恒定占 32 字节：100 万个平均长度 5 的字符串，`vector<string>` 仅对象就占 32 MB。`std::string_view` 只有指针与长度 16 字节，不拥有内存、不分配、拷贝 `noexcept`；但它不保证 NUL 结尾，也不延长底层字符的生命周期，把临时 `std::string` 的 `string_view` 存下来就会悬垂。它适合函数参数、解析视图与立即消费，不适合长期持有的字符串成员。

小对象优化并不止于 `string`：`std::function` 对小可调用对象把目标存在对象内，超过阈值才堆分配；`std::optional` 把值直接放进对象；`std::variant` 原地存放最大成员。代价是恒定的对象体积与移动成本：移动带 SBO 的对象要搬内部缓冲区，改了内联缓冲区大小还会破坏 ABI。设计类时若要加 SBO，先算清“常见情况多大、是否会被大量存储、是否值得牺牲移动成本”。

`allocator` 负责把容器的分配请求转成 `::operator new`/`delete`；`std::allocator<T>` 无状态，容器通过 `allocator_traits` 与 `rebind` 取得节点分配器。`list`/`map`/`unordered_map` 每节点一次分配，分配器元数据与对齐让 24 字节节点实际占 32 字节、40 字节节点实际占 48 字节。C++17 的 `std::pmr` 把分配器变成运行期对象：`monotonic_buffer_resource` 在预分配缓冲上做 bump 分配、析构时一次归还；`unsynchronized_pool_resource` 为固定大小对象维护空闲池。把 `pmr::map` 的节点放进池里，可把“每节点一次 malloc”变成“从池里切一块”；代价是资源生命周期必须长于容器，且单调资源不回收单个对象。

## 算法库、lambda 与 ranges 管道

标准算法通过迭代器与容器解耦：`std::sort` 要随机访问迭代器，`std::list` 因此用成员 `sort`；`lower_bound` 要在有序区间上二分；`nth_element` 平均 $O(n)$ 找到第 $k$ 小；`stable_sort` 保持相等元素相对顺序但可能额外分配。使用算法要记住：**`remove`/`remove_if`/`unique` 只挪动元素、不改变容器大小**，必须再由 `erase` 截断。lambda 让谓词就地书写，`[&]`、`[=]`、`[x = std::move(x)]` 与泛型 lambda `[](auto&& x)` 覆盖绝大多数需求。下面的程序把“删偶数、排序、二分查找”串起来：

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

这里 `names` 是视图，不复制姓名，只把 `filter → transform → take` 串起来；排序必须在迭代 `names` 之后进行，否则视图会看到新顺序。视图只借用底层范围：底层是临时容器、或视图返回后底层已销毁，遍历就是悬垂。ranges 算法还会做编译期约束检查：对 `std::list` 调 `std::ranges::sort` 会报“不满足 random_access_range”，比旧算法深处的模板报错清晰。需要落成容器时，C++23 有 `std::ranges::to<std::vector>()`，C++20 可用迭代器区间构造。

## 容器选型与性能对比

选容器先问三个问题：需要连续内存吗？需要按序查找还是按键查找？要不要长期持有元素的指针/迭代器？下表把常见场景与代价放在一起：

| 场景 | 首选 | 关键代价与注意 |
| --- | --- | --- |
| 默认的动态数组、顺序遍历、随机访问 | `std::vector` | 扩容搬移；引用/迭代器易失效；提前 `reserve` |
| 两端频繁 push/pop、仍需随机访问 | `std::deque` | 分配次数多、两次寻址；两端插入使迭代器失效 |
| 频繁在中间插入删除且要稳定迭代器 | `std::list` | 节点 24 B 起、缓存差、无随机访问；优先考虑换数据结构 |
| 有序遍历、范围查询、稳定引用 | `std::map`/`std::set` | 节点 40 B 起、指针追逐；查找 $O(\log n)$ |
| 平均 $O(1)$ 查找、无需顺序 | `std::unordered_map`/`set` | 最坏 $O(n)$；注意 `reserve`、负载因子、对抗哈希 |
| 只读、键值对、批量构建 | 排序后的 `std::vector` + `lower_bound` | 内存最省、缓存最友好；插入删除 $O(n)$ |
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

deque 的字节数与 vector 几乎相同，但分配次数是 790 倍；list 与 map 的每元素成本是 vector 的 6 到 10 倍，这还没算分配器块头。`map`/`unordered_map` 的每次查找伴随多次指针追逐，而排序 vector 的二分查找全部落在连续内存上；对“构建一次、查询百万次”的只读数据，排序 vector 往往最优。复杂度相同的 $O(\log n)$ 在缓存面前可能差出数倍，复杂度更差的 $O(n)$ 顺序扫描有时反而更快；**在自己的数据规模与优化级别下用 benchmark 验证**最可靠。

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

## 本章小结

- `vector` 用三指针维持连续缓冲区，`sizeof` 为 24 字节；2 倍增长下 1000 次插入搬移 1023 次，均摊 $O(1)$ 但单次最坏 $O(n)$；`reserve` 消除搬移，扩容使全部迭代器、指针、引用失效。
- `deque` 以“map + 定长块”实现分段连续，随机访问两次寻址、两端插入只碰首尾块；引用稳定、迭代器在两端插入时失效；10 万个 `int` 的分配次数远高于 vector，字节数却接近。
- `list` 每节点 24 B 起，插入删除与 `splice` 为 $O(1)$ 且引用稳定，但缓存局部性差；顺序遍历为主时应选 `vector`。
- `map`/`set` 是红黑树，树高 $h \le 2\log_2(n+1)$，节点 40 B 起，查找稳定 $O(\log n)$、迭代器稳定；只读批量场景可改用排序 vector 或 C++23 `flat_map`。
- `unordered_map` 是桶数组加单链表，负载因子超限触发 rehash；`reserve` 可降低内存与重挂成本；自定义哈希要防对抗输入，最坏退化为 $O(n)$。
- `string` 的 SSO 在 32 字节对象内联 15 个字符，短串零分配、长串一次堆分配；`string_view` 只借用不拥有；小对象优化以固定对象体积换取免分配。
- 算法与容器解耦，`remove` 不删元素、必须配合 `erase`；ranges 提供约束、投影与惰性管道，视图生命周期不能超过底层范围。选型要在真实数据上实测。

## 动手练习与思考题

**练习 1（扩容成本核算）**：`vector<int>` 用 `push_back` 逐个加入 $n = 100000$ 个元素。增长倍数为 2 与 1.5 时，总搬移次数与分配次数各约多少？若插入前 `reserve(100000)` 呢？为什么 `reserve` 之后 `size()` 仍为 0？

<details>
<summary>参考答案与解题思路</summary>

2 倍增长时容量序列为 $1,2,4,\dots,131072$，共 18 次分配，累计搬移 $1+2+\cdots+65536=131071$ 次（约 $n$ 次）。1.5 倍增长（MSVC 的 `old + old/2` 规则）容量到 138255，共 30 次分配，搬移 276521 次（约 $2.77n$）。`reserve(100000)` 只分配 1 次、搬移 0 次，`capacity()` 变为 100000；它只改变容量、不构造元素，所以 `size()` 仍为 0。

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

第一处问题：`erase(it)` 后 `it` 立即失效，循环头的 `++it` 是未定义行为；第二处问题（逻辑上）是后面元素前移，即使侥幸没崩溃也可能跳过元素。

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

`remove_if` 把保留元素前移并返回新逻辑末尾，需再 `erase` 截断；C++20 可写 `std::erase_if(v, pred)`。避免在遍历中增删容器。

</details>

**练习 3（对抗哈希与桶数）**：某服务用 `unordered_map<uint64_t,int>` 存 10 万条记录，键由客户端提交；攻击者提交一批对桶数取模相同的键（初始桶数 1009，负载因子 1.0）。这些键会怎样分布？查找复杂度如何？给出三条防御措施，并说明为什么换成 `std::hash<std::string>` 加盐仍不能根治。

<details>
<summary>参考答案与解题思路</summary>

桶号是 `hash(key) % bucket_count`，而 `std::hash<uint64_t>` 通常是恒等映射；键取 1009 的倍数时全部落进 0 号桶，形成长度 $n$ 的单链表，查找退化为 $O(n)$。rehash 会改变桶数，但只要攻击者能猜到桶数序列仍可构造碰撞，且 rehash 本身还要 $O(n)$ 重挂。

防御：1）对不可信键用带随机种子的强混合哈希（splitmix64 等），种子在进程启动时随机生成；2）插入前 `reserve` 并设置合适的 `max_load_factor`；3）最坏情况有硬要求时改用 `std::map` 或排序 vector，并监控最长链。仅换成 `std::hash<std::string>` 不够：标准不保证其抗碰撞；加盐必须真随机且不可预测。哈希表平均 $O(1)$ 依赖输入分布假设。

</details>

**练习 4（选型与 ranges）**：团队维护 200 万条员工记录：按 `id` 精确查找（高频）、按 `salary` 范围查询（中频）、按 `age` 排序输出（低频），内存上限 512 MB。给出容器组合与估算；用 ranges 写管道：过滤 `age >= 30`、按 `salary` 降序、取前 3 名输出 `name`。若返回视图，有什么生命周期风险？

<details>
<summary>参考答案与解题思路</summary>

按 `id` 查：`unordered_map<uint32_t, uint32_t>` 存 `id -> 下标`，实体放 `vector<Employee>`；200 万条实体约 2M × (32 B `string` + 24 B 其他) ≈ 112 MB，哈希节点与桶约 60–80 MB。按 `salary` 范围查：另建排序的 `vector<uint32_t>` 索引（8 MB）或 `multimap`（约 96 MB），用 `lower_bound` 定位。按 `age` 排序输出低频，临时拷贝索引排序即可；总内存可控制在 512 MB 内，`name` 较长时可用 `string_view` 指向字符串池或 `pmr`。

ranges 管道示例：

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
    std::vector<Employee> staff = { /* 200 万条数据 */ };
    std::ranges::sort(staff, std::greater<>{}, &Employee::salary);
    for (const auto& e : staff
             | std::views::filter([](const Employee& x) { return x.age >= 30; })
             | std::views::take(3))
        std::cout << e.name << ' ' << e.salary << '\n';
}
```

必须先按 `salary` 排序再 `take(3)`，否则只拿到未排序数据里满足条件的前三条。若返回视图而 `staff` 是局部变量，遍历时底层已析构，视图悬垂；应立即消费或保证底层生命周期覆盖视图。

</details>
