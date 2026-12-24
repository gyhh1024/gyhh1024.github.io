---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 5
series_title: 计算机系统原理
tags: [Cache, 局部性, Roofline]
title: 计算机系统原理 05 · 存储器山、Cache 分块与 Roofline 模型
summary: 用程序员视角吃透 Cache、存储器山、矩阵分块与 Roofline：学会用 perf/valgrind 定位缓存瓶颈、写伪共享对照实验，面试能讲清算术强度与优化方向，附可运行代码与排错清单。
---

## 本章目标与前置知识

在第 4 章中，我们把 CPU 内部的标量执行流水线压榨到了每周期数次算术运算；但在真实程序里，处理器最常见的状态不是“算不过来”，而是**饿着肚子等内存**。访问一次寄存器只需约 0.3 纳秒，而去主存（DRAM）抓一次数据却要 **60～100 纳秒（约 200～300 个时钟周期）**——“处理器-内存性能鸿沟”是现代计算机体系结构最核心的矛盾。

学完本章后，你应当能够：

- 看到一段循环，能根据缓存行大小和访问步长，快速判断它是“顺序友好”还是“缓存杀手”，并估算大概的缺失率。
- 能写出 `ijk`、`ikj` 与分块（tiling）矩阵乘法，并解释为什么只改循环顺序就可能快数倍。
- 能构造 `_Alignas(64)` 的伪共享对照实验，用线程耗时和性能计数器验证。
- 能估算一个算子的算术强度，用 Roofline 判断该“加算力”还是该“省带宽”。
- 能用 `lscpu`、`perf`、`valgrind --tool=cachegrind` 定位缓存与内存带宽瓶颈。
- 面试能答：3C 缺失、写回与写分配、伪共享、Roofline 脊点、分块块长怎么选。

**前置知识**：第 2 章结构体对齐与数组布局，第 4 章 CPE 与执行端口吞吐量界限。本章的数学推导都放在折叠块里，主流程只保留结论、代码和排错动作。

## 程序员视角：这章用在哪

你写了一个“结果正确”的程序，上线后却很慢。第一反应往往是 CPU 不够，但大量性能问题其实是**内存在拖后腿**：AI 推理里的矩阵乘、推荐与搜索里的向量检索、数据处理的列式扫描、后端的序列化与哈希表，瓶颈常常在“数据以什么顺序被搬进 CPU”。OpenBLAS、BLIS、Eigen、oneDNN 这些库做了大量工作，核心之一就是把矩阵切成能装进各级 Cache 的小块再计算；这也解释了为什么同样是矩阵乘，`numpy` 或 PyTorch 里的一行 `a @ b` 能跑满多核，而 Python 三重循环会慢几十倍。

在客户端、图形、音视频和嵌入式里，同样的规律反复出现：图像卷积的滑动窗口、矩阵变换、帧缓冲、音频采样，都是“连续访问友好、跨步访问昂贵”的场景；多线程渲染或音频线程共享一个计数器，如果两个变量挤在同一条 64 字节缓存行里，就可能出现“线程越多越慢”的伪共享。你未必去做算法工程师，但必须知道**数据怎么排、线程怎么写、内存怎么量**。

面试和日常排错也绕不开这一章：Cache 行为什么是 64 字节、3C 缺失怎么优化、矩阵乘法为什么要分块、伪共享怎么修、Roofline 脊点怎么算，都是系统/性能岗的高频题。遇到 `perf` 里 cache-misses 偏高时，正确顺序是**先看访问步长和数据结构，再考虑指令级优化**，而不是上来就写汇编。至于 3C 的严格证明、分块缺失次数的完整推导、Roofline 的公式推导，可以先跳过；等需要拍脑袋估算时，再打开正文里的折叠块。

- **后端与数据**：统计服务用全局计数器、多线程写同一个结构体，先怀疑伪共享；处理大数组时先看遍历顺序。
- **AI 与高性能计算**：推理 batch 太小会卡在内存带宽，增大 batch、做权重量化或算子融合，本质都是把算术强度往右推；OpenBLAS/BLIS 的分块与 packing、Linux `perf` 与 Valgrind Cachegrind 是常用参考。
- **图形、音视频与嵌入式**：图像卷积、DSP 滤波、帧缓冲更适合连续布局；热字段集中、冷字段分离，常见做法是 AoS 改 SoA。
- **可以先跳过**：Cache 替换策略的完整证明、各类预取器微架构、Roofline 误差模型；把“能定位、能解释、能做对照实验”练熟更重要。
- **面试关联**：3C 缺失、写回/写分配、伪共享、Cache 行大小、Roofline、AoS/SoA。

## 存储器层次结构与局部性原理

现代系统用“又小又快且贵”叠加“又大又慢且便宜”的金字塔层次来欺骗 CPU，让它以为自己同时拥有 L1 的速度与 DRAM 的容量：

| 层级 | 典型容量（每核/整机） | 典型访问延迟 | 带宽量级 | 实现介质 |
| --- | --- | --- | --- | --- |
| 寄存器 | 数 KB（含物理重命名） | < 1 周期 | 数 TB/s | 触发器 |
| L1d / L1i Cache | 32～48 KB / 核 | 4～5 周期 | 约 100～300 GB/s | 片上 SRAM |
| L2 Cache | 256 KB～1 MB / 核 | 12～15 周期 | 约 50～100 GB/s | 片上 SRAM |
| L3 Cache（LLC） | 8～64 MB（多核共享） | 35～50 周期 | 约 30～60 GB/s | 片上 SRAM |
| 主存 DRAM | 16～512 GB | 200～300 周期（60～90 ns） | 30～100 GB/s | DDR4 / DDR5 |
| NVMe SSD | 512 GB～4 TB | 20～100 微秒 | 3～7 GB/s | NAND Flash |

这个金字塔之所以有效，全靠真实程序天然满足**局部性原理（Principle of Locality）**：

- **时间局部性（Temporal Locality）**：刚刚被引用过的内存位置（例如循环变量 `i`、累加器、热点矩阵子块），在不久的将来大概率会**再次被引用**。
- **空间局部性（Spatial Locality）**：若某个地址被访问，它**紧邻的周围地址**（例如顺序扫描的 `a[i]`、`a[i+1]`）很快也会被访问。

对程序员来说，先记住三个数字就够了：缓存行通常 **64 字节**，L1 命中约 **4～5 个周期**，DRAM 访问约 **200～300 个周期**。本章大多数现象——“顺序遍历快”“列遍历慢”“矩阵要分块”“多线程抢同一条缓存行”——都可以用这三个数字加局部性解释。

把局部性翻译成代码习惯：

- **能顺序就别跳着**：数组按行遍历、链表与哈希表尽量紧凑；巨大的跨步访问是性能杀手。
- **同一份数据尽量多用几次**：循环交换、分块、寄存器累加，都是在提高时间局部性。
- **别让多核抢同一条缓存行**：共享结构体里高频写的字段要隔离，或者先在线程局部累加再汇总。

## 组相联 Cache：地址怎么拆、缺失怎么来

硬件 Cache 本质上是一张按地址索引的硬件哈希表，由四个参数唯一决定：

- `m`：地址位宽（总地址空间为 2 的 m 次方字节）。
- `S`：**组（Set）**的数量，通常取 2 的幂。
- `E`：每组包含的**缓存行（Cache Line / Block）**数量，称为**相联度（Associativity）**。
- `B`：每条缓存行的有效数据字节数，现代 x86-64 几乎统一为 **64 B**。

Cache 的有效数据总容量是三者之积：

$$
C = S \times E \times B
$$

硬件收到一个地址后，从高到低把它切成三段：**Tag（标记）**、**Set Index（组索引）**、**Block Offset（块内偏移）**。你可以把它想成查哈希表：组索引是桶号，Tag 是键，块内偏移是桶里第几个字节；匹配时还要看 `valid` 位是否有效。

查询流程分三步：

1. **选组**：用组索引定位唯一的组。
2. **并行匹配**：在该组的 `E` 行中同时比较 `valid == 1` 且 `tag` 相等。
3. **取字节**：命中则用块内偏移切片返回；未命中则去下一级取回整条 64 B 缓存行，替换组内一行（常用近似 LRU）。

> [!NOTE]
> 缓存的 **3C 缺失分类**：
> - **冷缺失（Compulsory / Cold Miss）**：数据第一次被访问，缓存本来就是空的，无可避免。
> - **容量缺失（Capacity Miss）**：活跃**工作集（Working Set）**超过了整个 Cache 总容量 `C`。
> - **冲突缺失（Conflict Miss）**：Cache 总容量明明够大，但多个热点数据凑巧映射到**同一个组**，相互驱逐导致抖动（Thrashing）。例如 L1d 有 32 KB、8 路组相联、64 B 行时共 64 组，相邻组跨度 `64 × 64 = 4096 B`——凡是相距 **4 KB 整数倍** 的地址都会挤在同一个组里。

对于**写操作**，现代 CPU 数据 Cache 通常采用**写回（Write-Back）+ 写分配（Write-Allocate）**：写命中时只修改 Cache 行并置脏位（Dirty bit），直到该行被驱逐时才一次性写回下层；写不命中时先把整条 64 B 行读进 Cache 再修改。写回减少了写流量，写分配则保证后续对同一行的访问能命中；代价是写不命中会先产生一次读。

**直接映射的实验**（下面会用到）：32 KB、直接映射、64 B 行的假设 Cache 有 512 组，组索引周期为 `512 × 64 = 32768 B`，也就是 **32 KB**。两个数组若正好相隔 32 KB，它们的同下标元素就会落在同一组。

<details>
<summary>数学推导（可选看）：地址位宽、组周期与一次地址拆解</summary>

设 `S = 2^s`、`B = 2^b`，则组索引占 `s` 位、块内偏移占 `b` 位、Tag 占 `t = m - s - b` 位：

$$
\text{Tag} \;\big|\; \text{Set Index} \;\big|\; \text{Block Offset}
$$

容量公式可以写成：

$$
C = S \times E \times B = 2^{s+b} \times E
$$

例如 **32 KB、8 路、64 B 行**：

- `B = 64 = 2^6`，所以块内偏移 `b = 6` 位。
- `C = 32768`，`B = 64`，`E = 8`，所以 `S = 32768 / (8 × 64) = 64 = 2^6`，组索引 `s = 6` 位。
- 组索引周期为 `S × B = 64 × 64 = 4096 B`，因此相隔 4 KB 的地址落在同一组。

再对一个 32 位地址 `0x12345678` 做一次完整拆解：

- 块内偏移：`addr & 0x3F = 0x38`，即 56。
- 组索引：`(addr >> 6) & 0x3F = 25`（十六进制 `0x19`）。
- Tag：`addr >> 12 = 0x12345`。

如果 `m = 32`、`S = 64`、`B = 64`，则 Tag 占 `32 - 6 - 6 = 20` 位，正好装下 `0x12345`。注意：Tag 位宽随地址位宽和 Cache 参数变化，不要背死数字；记住“组索引决定去哪个桶，Tag 决定是不是同一个块，偏移决定取行内哪个字节”。

写回策略的代价可以用脏位理解：写命中只更新 Cache 与脏位，驱逐时才写回；如果一行被反复写但从未驱逐，DRAM 只承受一次写回，这就是写回的收益。

</details>

## 行主序与列主序：换个遍历顺序为什么能快好几倍

C 语言的二维数组 `double a[N][N]` 按**行主序（Row-Major）**连续排布：同一行相邻元素 `a[i][j]` 与 `a[i][j+1]` 在内存里紧紧挨着（步长 1 个元素，8 B）；而同一列相邻元素 `a[i][j]` 与 `a[i+1][j]` 却隔了整整一行（步长 `N` 个元素，`8N` 字节）。

设缓存行 `B = 64 B`，恰好能塞下 8 个 `double`（或 16 个 `int`）：

- **行主序遍历（步长 1）**：访问 `a[i][0]` 触发 1 次冷缺失，硬件顺手把 `a[i][0..7]` 整条 64 B 拉进 Cache；随后的 `a[i][1..7]` **全部命中**。缺失率约 **12.5%**。
- **列主序遍历（步长 `N`，且 `N` 足够大、整行无法常驻 L1）**：访问 `a[0][0]` 拉进第 0 行前 8 个元素，但下一轮立刻跳去读几 KB 之外的 `a[1][0]`；等列遍历绕回来读 `a[0][1]` 时，刚才的第 0 行早已被驱逐。缺失率接近 **100%**，访存流量差出约 8 倍。

这里有个容易被忽略的前提：**列遍历慢，是因为行不能常驻 Cache 且跨步访问不能复用缓存行**。如果矩阵很小、整个数组都能放进 L1，两种遍历都命中，差异就很小；如果 `N` 是 512、1024 这类让步长撞上组周期的值，列遍历还可能叠加冲突缺失，表现为“同样的数据量，换个 `N` 就断崖式变慢”。

如果把**工作集大小（Working Set Size）**作为横轴、**访问步长（Stride）**作为纵轴、**内存读吞吐量**作为竖轴画成三维曲面，就是 CSAPP 里著名的**存储器山（Memory Mountain）**：

- 沿工作集轴下降：随着数组依次跌破 L1 → L2 → L3 → DRAM 容量，吞吐量呈现四级明显的“悬崖台阶”（反映**时间局部性**）。
- 沿步长轴下降：当步长从 1 增大到 8（跨越整条 64 B 缓存行）后，空间局部性彻底丧失，吞吐量滑落成平缓的“山谷斜坡”（反映**空间局部性**）。

### 冲突抖动（Thrashing）算例与硬件预取器

现实中还有一种比“容量不够”更隐蔽的灾难——**冲突抖动（Conflict Miss Thrashing）**。考虑在一个容量为 32 KB、**直接映射（`E = 1`）**、行宽 `B = 64 B`（共 512 组，组索引周期为 32768 B）的假设 Cache 上执行向量点积：

```c
float x[8192], y[8192]; /* 每个数组正好 8192 × 4 = 32768 B（32 KB）！ */
float dot = 0.0f;
for (int i = 0; i < 8192; ++i) {
    dot += x[i] * y[i];
}
```

如果 `x` 恰好紧挨着 `y` 存放在内存中（地址差 `0x8000 = 32768` 字节），那么对于**每一个下标 `i`**，`&x[i]` 与 `&y[i]` 的组索引位**完全相同**！第一轮读 `x[0]` 把它放进第 0 组，紧接着读 `y[0]` 又把 `x[0]` 踢出第 0 组；下一轮读 `x[1]`（和 `x[0]` 在同一条 64 B 缓存行内）又不得不重新去主存把刚才那条刚被踢掉的 `x` 行抓回来，再踢走 `y`……本来顺序访问的缺失率应是 1/16（约 6.25%），硬生生恶化到了接近 **100% 抖动**。提高相联度（现代 L1d 常用 8 路）能大幅缓解这一问题，而在软件层给数组多加 1 条缓存行（64 B）的 padding，也能瞬间错开组索引、打破共振。

与此同时，现代 CPU 还配备了**硬件流预取器（Hardware Stream Prefetcher）**。当你按顺序（步长 1，如 `ikj` 中的 `B[k][j]` 与 `C[i][j]`）或固定小步长连续访问内存页时，预取器会提前几个周期预测出你的下一个缓存行地址并异步发起 DRAM 请求，把原本 200 周期的冷缺失延迟**隐藏**在计算背后；相反，列主序 `jki` 跨行大幅跳跃，既废掉了空间局部性，又让硬件预取器和 TLB 同时失效。

这也解释了一个常见困惑：**为什么 `perf` 里 cache-misses 看起来不高，程序还是很慢？** 可能是预取器掩盖了部分缺失，也可能是你撞上了 TLB、带宽或指令发射瓶颈；反过来，预取器也不是万能的，随机访问和超大跨步仍然会把它打穿。所以别只看一个指标，要结合工作集、步长和带宽一起判断。

<details>
<summary>数学推导（可选看）：缺失率、访存流量与冲突抖动的位运算账</summary>

**1. 行遍历的缺失率**

每 64 B 缓存行装 8 个 `double`，顺序访问一行 8 个元素只触发 1 次冷缺失：

$$
\text{miss rate}_{\text{row}} = \frac{1}{8} = 12.5\%
$$

**2. 列遍历的缺失率**

步长为 `N` 个元素，只要 `N` 大于一行的元素数且行无法常驻，每次访问都落在新的缓存行上，且缓存行里其余 7 个元素在绕回来之前已被驱逐：

$$
\text{miss rate}_{\text{col}} \approx 1 = 100\%
$$

有效流量相差约 8 倍；如果数组长度是 2 的幂、步长撞上组周期，还会叠加冲突缺失，差距可能进一步放大。

**3. 直接映射的冲突账**

32 KB、直接映射、64 B 行：`S = 512`，组索引周期 `S × B = 32768 B`。`x` 与 `y` 地址差 `0x8000 = 32768 B`，对任意 `i`：

$$
\text{set}(x[i]) = \left(\frac{\text{addr}(x[i])}{64}\right) \bmod 512
$$

而 `addr(y[i]) = addr(x[i]) + 32768`，所以

$$
\text{set}(y[i]) = \text{set}(x[i]) + \frac{32768}{64} \bmod 512 = \text{set}(x[i]) + 512 \bmod 512 = \text{set}(x[i])
$$

两者永久同组，`y[i]` 每次都会驱逐 `x` 所在行。原本 2 个数组、每 16 个 float 共享 1 条行时，缺失率约为 1/16；同组冲突后每次访问都缺失，趋近 100%。

**4. 存储器山的形状**

固定工作集、扫描步长：步长 1 时每条缓存行被完整使用，吞吐接近峰值；步长超过 8 个元素后，每行只用 1/8，吞吐按比例下降。固定步长、增工作集：数组超过 L1 后开始缺 L1，超过 L2 后开始缺 L2，超过 L3 后开始缺 LLC，直到 DRAM，形成台阶。注意这些台阶的位置取决于具体 CPU 的容量与相联度，不能照搬一张图。

</details>

## 矩阵乘法：`ijk` 为什么慢，`ikj` 与分块为什么快

现在看一个更“贵”的例子：`C = A × B`，三个 `n × n` 的 `double` 矩阵，缓存行 64 B（8 个 `double`），且 `n` 很大，单个矩阵远超 Cache。仅重排三重循环甚至加上分块，就能显著减少 Cache Miss。

先看不做任何分块时，四种写法的粗略对比（“每迭代缺失”是近似模型，假设矩阵远大于 Cache、无预取器掩盖）：

| 写法 | 内层循环访问 | 每轮内层迭代的 Cache 缺失（近似） | 说明 |
| --- | --- | --- | --- |
| `ijk` | `A[i][k]` 步长 1，`B[k][j]` 步长 `n` | 约 1.125 次 | 教科书默认写法，按列扫 `B` |
| `ikj` | `B[k][j]` 步长 1，`C[i][j]` 步长 1 | 约 0.25 次 | 把 `A[i][k]` 提到寄存器，只改循环顺序 |
| `jki` | `A[i][k]`、`C[i][j]` 步长 `n` | 约 2.0 次 | 反面教材，比 `ikj` 慢约 8 倍 |
| 分块 `b` | 三个 `b × b` 子块常驻 L1 | 合计约 `n^3/(4b)` 次 | 每块复用 `b` 次，`b=32` 时约 `n^3/128` |

`ikj` 的写法非常简单：把 `r = A[i][k]` 放到寄存器，再让 `j` 作为最内层：

```c
for (int i = 0; i < n; ++i)
    for (int k = 0; k < n; ++k) {
        double r = A[i][k];              /* 一次读入，复用 n 次 */
        for (int j = 0; j < n; ++j)
            C[i][j] += r * B[k][j];      /* B 和 C 都按行扫 */
    }
```

**分块（Tiling / Blocking）**更进一步：把大矩阵切成 `(n/b) × (n/b)` 个小方块，每次只计算一对子块 `C_IJ += A_IK × B_KJ`。只要**三个 `b × b` 子块能同时装进目标 Cache**，每个元素就能在 Cache 里被复用 `b` 次。工作集约束为：

$$
3 b^2 \times 8 \le C_{\text{L1}}
$$

代入典型 **L1d = 32 KB**，工程上常取 2 的幂 **`b = 32`**：三块共 `3 × 32 × 32 × 8 = 24 KB`，小于 32 KB，还给栈帧和其他变量留了 8 KB 余量。此时缺失总数约为 `n^3/(4b)`，即 `n^3/128`；相比朴素 `ijk` 的约 `1.125 n^3`，理论缺失次数少了约 **144 倍**。注意这是**缺失次数模型**，不是实测加速比：实际还会受指令发射、L2/L3 预取、TLB、寄存器压力和编译器向量化影响，但“`ijk` 最慢、`ikj` 明显快、分块在大矩阵上更好”这个方向是稳定的。

```svg
<!-- caption: 图 5-1：分块矩阵乘法 C_IJ += A_IK × B_KJ 工作集示意图——3 个 b×b 子块（b=32 时共 24 KB）全部常驻 L1d Cache -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="744" height="254" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">分块矩阵乘法：把 n×n 大矩阵切分为可驻留 L1d Cache 的 b×b 子块</text>

  <!-- Matrix C (144x144) -->
  <text x="116" y="60" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">C（n × n）</text>
  <rect x="44" y="68" width="144" height="144" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <!-- Grid lines -->
  <line x1="80" y1="68" x2="80" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="116" y1="68" x2="116" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="152" y1="68" x2="152" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="44" y1="104" x2="188" y2="104" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="44" y1="140" x2="188" y2="140" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="44" y1="176" x2="188" y2="176" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <!-- Active block C_IJ -->
  <rect x="116" y="104" width="36" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="134" y="126" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">C_IJ</text>
  <text x="116" y="230" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">在 K 循环内常驻复用</text>

  <!-- += sign -->
  <text x="218" y="147" text-anchor="middle" font-size="22" font-weight="600" fill="var(--svg-ink)">+=</text>

  <!-- Matrix A (144x144) -->
  <text x="320" y="60" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">A（n × n）</text>
  <rect x="248" y="68" width="144" height="144" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <line x1="284" y1="68" x2="284" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="320" y1="68" x2="320" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="356" y1="68" x2="356" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="248" y1="104" x2="392" y2="104" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="248" y1="140" x2="392" y2="140" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="248" y1="176" x2="392" y2="176" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <!-- Active block A_IK -->
  <rect x="284" y="104" width="36" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="302" y="126" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">A_IK</text>
  <text x="320" y="230" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">每元素复用 b 次</text>

  <!-- × sign -->
  <text x="422" y="147" text-anchor="middle" font-size="22" font-weight="600" fill="var(--svg-ink)">×</text>

  <!-- Matrix B (144x144) -->
  <text x="524" y="60" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">B（n × n）</text>
  <rect x="452" y="68" width="144" height="144" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <line x1="488" y1="68" x2="488" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="524" y1="68" x2="524" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="560" y1="68" x2="560" y2="212" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="452" y1="104" x2="596" y2="104" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="452" y1="140" x2="596" y2="140" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <line x1="452" y1="176" x2="596" y2="176" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <!-- Active block B_KJ -->
  <rect x="524" y="140" width="36" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="2"/>
  <text x="542" y="162" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-amber)">B_KJ</text>
  <text x="524" y="230" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">每元素复用 b 次</text>

  <!-- Right summary box: L1d Cache -->
  <rect x="616" y="68" width="120" height="144" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="676" y="90" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-ink)">L1d = 32 KB</text>
  <rect x="630" y="100" width="92" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="676" y="118" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">C_IJ: 8 KB</text>
  <rect x="630" y="133" width="92" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="676" y="151" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-accent)">A_IK: 8 KB</text>
  <rect x="630" y="166" width="92" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="676" y="184" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">B_KJ: 8 KB</text>
  <text x="676" y="230" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-teal)">3×8=24 KB ≤ 32 KB</text>

  <text x="380" y="252" text-anchor="middle" font-size="11" fill="var(--svg-muted)">提示：工业级 BLAS（如 OpenBLAS/BLIS）还会做多级分块（L1/L2/L3）+ 连续打包（Pack）消除 TLB 与冲突缺失！</text>
</svg>
```

<details>
<summary>数学推导（可选看）：分块工作集、块长选择与缺失次数</summary>

**1. 工作集约束与块长**

目标是不让三个 `b × b` 子块互相驱逐，因此：

$$
3 \cdot b^2 \cdot \mathrm{sizeof}(\text{double}) \le C_{\text{L1}}
$$

代入 `sizeof(double) = 8`、`C_L1 = 32768`：

$$
24 b^2 \le 32768 \implies b^2 \le 1365.3 \implies b \le 36.9
$$

取 2 的幂 `b = 32`，工作集 `3 × 32² × 8 = 24576 B = 24 KB`，留出 8 KB 余量。若取 `b = 64`，工作集变成 `3 × 64² × 8 = 96 KB`，直接撑爆 32 KB 的 L1；这也是“块长不是越大越好”的原因。实际块长还要考虑 L2/L3、TLB、寄存器与编译器向量化宽度，通常要实测扫描。

**2. 缺失次数**

在理想的分块模型下，每完成一次 `(I, J, K)` 子块乘加，只需从下一级载入 `A_IK` 和 `B_KJ` 两个子块（`C_IJ` 在整个 `K` 循环内常驻），每个子块占 `b² / 8` 条 64 B 缓存行，所以每步缺失：

$$
2 \cdot \frac{b^2}{8} = \frac{b^2}{4}
$$

共有 `(n/b)³` 次子块步骤，因此：

$$
\text{Misses}_{\text{tiled}} \approx \left(\frac{n}{b}\right)^3 \cdot \frac{b^2}{4} = \frac{n^3}{4b}
$$

取 `b = 32`：

$$
\text{Misses}_{\text{tiled}} \approx \frac{n^3}{128} \approx 0.0078 \, n^3
$$

与 `ijk` 的约 `1.125 n^3` 相比，比值约为 `1.125 / 0.0078 ≈ 144`。这个数字的信噪比很低：它假设没有冲突缺失、没有预取、L1 完全为这三块服务，只适合用来理解“为什么分块有效”，不适合拿来预测实际耗时。

**3. 为什么 `ikj` 只要 0.25 次/迭代**

- `A[i][k]` 被提到寄存器，内层 `j` 循环中不再访问，缺失为 0。
- `B[k][j]` 顺序访问，每 8 个 `double` 一次缺失，平均 0.125。
- `C[i][j]` 顺序读写，每 8 个一次缺失，平均 0.125。
- 合计 0.25；`ijk` 中 `B[k][j]` 按列扫，平均每次迭代约 1 次缺失，加上 `A` 的 0.125，得到 1.125。两者比值 4.5。

**4. 工业级实现的额外动作**

真实 BLAS 还会做多级分块（L1、L2、L3 各一层）、连续打包（packing：把子块拷到连续缓冲区以消除 TLB 与冲突缺失）、寄存器微内核（micro-kernel）和 SIMD。分块只是第一层；这也提醒我们：不要在生产代码里手写三重循环 GEMM，优先调用 OpenBLAS/BLIS 等成熟库，把精力放在数据布局与调用参数上。

</details>

## 多核陷阱：伪共享（False Sharing）

在多核处理器上，缓存一致性协议（如 **MESI**）的最小跟踪单位不是单个变量，而是整条 **64 字节缓存行**。假设两个线程在核心 0 和核心 1 上各自高频累加一个**完全独立**的计数器：

```c
struct Counters {
    long count0;   /* 偏移 0..7   */
    long count1;   /* 偏移 8..15  ← 和 count0 落在同一条 64B 缓存行里！ */
};
```

逻辑上毫无数据竞争，但物理上它们共享同一个 64 B 缓存行。每次核心 0 写入 `count0`，硬件必须发广播将核心 1 里那整条缓存行置为 `Invalid`；下一纳秒核心 1 写 `count1`，又要反过来把核心 0 的整条行作废并拉取最新拷贝。这就是**缓存行乒乓（Cache Line Ping-Pong）**——双线程不仅没有提速，反而可能比单线程慢上 **3～10 倍**。

解决方案极为干脆：用 C11 标准关键字 **`_Alignas(64)`**（C++11 为 `alignas(64)`）把热写字段各自隔离到独立的缓存行上；或者在线程内用栈局部变量累加完再一次性写回共享结构：

```c
struct PaddedCounter {
    _Alignas(64) long value; /* 独占一条 64B 缓存行 */
};
```

两种修法的取舍：**padding** 适合“每个线程固定写自己的槽位”，实现简单、读汇总也方便；**线程局部累加 + 一次性合并**适合高频率更新且不需要实时读取全局值的场景，节省的缓存行更多，但汇总时机要设计。注意 `volatile` 不是同步原语：它只阻止编译器把变量优化进寄存器，既不能保证原子性，也不能解决数据竞争；多线程统计应使用原子类型或互斥锁，伪共享只是“性能问题”，不要和“正确性问题”混在一起。

**怎么验证是伪共享？** 做 A/B 对照：同一段双线程递增代码，只改结构体是否填充，比较耗时；同时用 `perf stat -e cache-misses` 观察缺失变化。如果线程数增加后耗时反而变差、且两个线程写的是同一条缓存行上的不同字段，基本可以锁定。

## Roofline 性能模型：先看带宽还是先看算力

面对一个优化过的计算核函数，你怎么知道它还有没有继续优化的空间？伯克利提出的 **Roofline 模型**用一条折线给出了硬件性能的绝对上限：先算**算术强度（Arithmetic Intensity）**，再看它是被带宽卡住还是被算力卡住。

定义核心指标**算术强度**：程序每从主存 DRAM（或指定缓存层）搬运 1 字节数据，平均能执行多少次浮点运算：

$$
I = \frac{\text{FLOP}}{\text{Byte}}
$$

硬件有两个上限：峰值算力 `P_peak`（GFLOP/s）和持续内存带宽 `beta`（GB/s）。任何算术强度为 `I` 的程序，其可达算力不会超过两者中较小的那个；斜坡与水平屋顶的交点叫**脊点（Ridge Point）**，即峰值算力除以带宽。以峰值双精度算力 **512 GFLOP/s**、内存带宽 **32 GB/s** 的机器为例，脊点是 `512 / 32 = 16 FLOP/Byte`。把四个经典核函数标到双对数坐标图上：

| 核函数 | 算术强度（FLOP/Byte） | 理论性能上限 | 区域 |
| --- | --- | --- | --- |
| 向量点积 | 0.125 | 4 GFLOP/s | 严重内存受限 |
| 朴素矩阵乘（低复用估计） | 0.25 | 8 GFLOP/s | 内存受限 |
| L1 分块矩阵乘（`b = 32`） | 4 | 128 GFLOP/s | 内存受限但已接近脊点 |
| 多级分块矩阵乘（外层 `b = 256`） | 32 | 512 GFLOP/s | 算力受限 |

```svg
<!-- caption: 图 5-2：双对数坐标下的 Roofline 模型（P_peak = 512 GFLOP/s，β_mem = 32 GB/s，脊点 I* = 16 FLOP/Byte） -->
<svg viewBox="0 0 760 325" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="744" height="309" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">Roofline 性能模型：P = min(512 GFLOP/s, I × 32 GB/s)（双对数坐标）</text>

  <!-- Plot frame: x in [78, 705], y in [50, 270] -->
  <!-- Shaded regions -->
  <rect x="78" y="50" width="456" height="220" fill="var(--svg-amber-soft)" opacity="0.28"/>
  <rect x="534" y="50" width="171" height="220" fill="var(--svg-green-soft)" opacity="0.28"/>

  <!-- Gridlines Y: 1(270), 4(226), 16(182), 64(138), 256(94), 512(72), 1024(50) -->
  <g stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3">
    <line x1="78" y1="226" x2="705" y2="226"/>
    <line x1="78" y1="182" x2="705" y2="182"/>
    <line x1="78" y1="138" x2="705" y2="138"/>
    <line x1="78" y1="94"  x2="705" y2="94"/>
    <line x1="78" y1="72"  x2="705" y2="72"/>
    <!-- Gridlines X: 0.25(192), 1(306), 4(420), 16(534), 64(648) -->
    <line x1="192" y1="50" x2="192" y2="270"/>
    <line x1="306" y1="50" x2="306" y2="270"/>
    <line x1="420" y1="50" x2="420" y2="270"/>
    <line x1="534" y1="50" x2="534" y2="270"/>
    <line x1="648" y1="50" x2="648" y2="270"/>
  </g>

  <!-- Axes -->
  <line x1="78" y1="270" x2="710" y2="270" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="78" y1="270" x2="78"  y2="46"  stroke="var(--svg-ink)" stroke-width="1.6"/>

  <!-- Y ticks labels -->
  <text x="70" y="274" text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">1</text>
  <text x="70" y="230" text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">4</text>
  <text x="70" y="186" text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">16</text>
  <text x="70" y="142" text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">64</text>
  <text x="70" y="98"  text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">256</text>
  <text x="70" y="76"  text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-accent)">512</text>
  <text x="70" y="54"  text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">1024</text>
  <text x="26" y="160" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-ink)" transform="rotate(-90 26 160)">性能上限 (GFLOP/s)</text>

  <!-- X ticks labels -->
  <text x="78"  y="286" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">1/16</text>
  <text x="192" y="286" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">1/4</text>
  <text x="306" y="286" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">1</text>
  <text x="420" y="286" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">4</text>
  <text x="534" y="286" text-anchor="middle" font-size="10.5" font-weight="600" font-family="monospace" fill="var(--svg-rose)">16 (I*)</text>
  <text x="648" y="286" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">64</text>
  <text x="392" y="307" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-ink)">算术强度 I = FLOP / Byte（对数刻度）</text>

  <!-- Region labels -->
  <text x="290" y="116" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-amber)">内存带宽受限区（Memory-Bound）</text>
  <text x="290" y="133" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">优化方向：提高数据复用 / 分块 / 降字节</text>
  <text x="620" y="116" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-green)">算力受限区</text>
  <text x="620" y="133" text-anchor="middle" font-size="10" fill="var(--svg-muted)">(Compute-Bound)</text>
  <text x="620" y="148" text-anchor="middle" font-size="10" fill="var(--svg-muted)">SIMD / FMA / 多核</text>

  <!-- Roofline curve: (78,248) -> (534,72) -> (705,72) -->
  <polyline points="78,248 534,72 705,72" fill="none" stroke="var(--svg-accent)" stroke-width="3.2" stroke-linejoin="round"/>
  <text x="235" y="166" font-size="11" font-weight="600" fill="var(--svg-accent)" transform="rotate(-21 235 166)">斜坡：带宽上限 β = 32 GB/s</text>
  <text x="620" y="64" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">屋顶：P_peak = 512 GFLOP/s</text>

  <!-- Kernel dots -->
  <!-- dot product: (135, 226) -->
  <circle cx="135" cy="226" r="5.5" fill="var(--svg-rose)" stroke="var(--svg-bg)" stroke-width="1.5"/>
  <text x="142" y="246" font-size="10.5" font-weight="600" fill="var(--svg-rose)">向量点积 (0.125, 4)</text>

  <!-- naive matmul: (192, 204) -->
  <circle cx="192" cy="204" r="5.5" fill="var(--svg-amber)" stroke="var(--svg-bg)" stroke-width="1.5"/>
  <text x="202" y="208" font-size="10.5" font-weight="600" fill="var(--svg-amber)">朴素 MatMul (0.25, 8)</text>

  <!-- tiled b=32: (420, 116) -->
  <circle cx="420" cy="116" r="5.5" fill="var(--svg-teal)" stroke="var(--svg-bg)" stroke-width="1.5"/>
  <text x="412" y="102" text-anchor="end" font-size="10.5" font-weight="600" fill="var(--svg-teal)">L1 分块 b=32 (4, 128)</text>

  <!-- ridge point: (534, 72) -->
  <circle cx="534" cy="72" r="5.5" fill="var(--svg-rose)" stroke="var(--svg-bg)" stroke-width="1.5"/>

  <!-- L3 tiled b=256: (591, 72) -->
  <circle cx="591" cy="72" r="5.5" fill="var(--svg-green)" stroke="var(--svg-bg)" stroke-width="1.5"/>
  <text x="614" y="92" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">L3 分块 b=256 (32, 512)</text>
</svg>
```

> [!TIP]
> Roofline 最大的实战价值是**防止南辕北辙**：如果你的算子处于内存受限区（比如向量点积），就算把代码全换成 AVX-512 汇编或加一倍算力，性能也几乎纹丝不动；只有提高数据复用（分块、算子融合）或压低数据位宽（FP32→BF16/INT8）才能向右推动 `I`，拉高屋顶天花板。

反过来，如果算子已经越过脊点进入算力受限区，再省字节的收益就有限，应该考虑 SIMD、FMA、多核并行、减少指令数或换更快的内核。Roofline 是**上限模型**，不是性能预测器：它假设计算与访存可以完美重叠、没有额外开销；真实程序还会受依赖链、分支、TLB、预取和缓存一致性影响。用它做方向判断，而不是拿来承诺加速比。

<details>
<summary>数学推导（可选看）：Roofline 上限、脊点与各核函数的算术强度</summary>

设峰值算力为 `P_peak`，持续带宽为 `beta`，算术强度为 `I`，则：

$$
P(I) = \min\big(P_{\text{peak}},\;\; I \cdot \beta\big)
$$

当 `I · beta < P_peak` 时处于带宽受限的斜坡段；当 `I · beta > P_peak` 时被水平屋顶截断。令两者相等，得到脊点：

$$
I^* = \frac{P_{\text{peak}}}{\beta}
$$

对 `P_peak = 512 GFLOP/s`、`beta = 32 GB/s`：

$$
I^* = \frac{512}{32} = 16\text{ FLOP/Byte}
$$

**四个核函数：**

- 向量点积：每次迭代读 2 个 `double`（16 B），做 2 次浮点运算（乘、加），所以 `I = 2/16 = 0.125`；上限 `0.125 × 32 = 4 GFLOP/s`。
- 朴素矩阵乘：假设低复用，`I ≈ 0.25`；上限 `0.25 × 32 = 8 GFLOP/s`。
- L1 分块（`b = 32`）：每对子块做 `2b³` FLOP，从下一级读 `A`、`B` 两块共 `16b²` 字节，所以 `I = 2b³/(16b²) = b/8 = 4`；上限 `4 × 32 = 128 GFLOP/s`。
- 多级 L3 分块（`b = 256`）：`I = 256/8 = 32`，大于脊点 16；上限为 `min(512, 32 × 32) = 512 GFLOP/s`。

这里对分块矩阵乘的 `I` 是“按该层子块从下一级取数”估算的简化值；真实 DRAM 流量取决于多级分块、缓存命中与写回，不能用单个 `b/8` 精确预测整机性能。对 AI 推理常见的“读权重、做一次乘加”的算子，若每个 `float16` 权重 2 B、只做 2 FLOP，则 `I = 1`；在 `I* = 50` 的加速卡上仍远低于脊点，增大 batch 复用权重或做低比特量化才有效。

</details>

## 完整可运行 C 示例：矩阵分块与伪共享验证

下面的程序 `cache_demo.c` 对比 `ijk`、`ikj` 和分块 `b=32` 矩阵乘法（含严格数值校验），并附带双线程 `pthread` 伪共享 vs `_Alignas(64)` 对照测试。编译运行：`gcc -std=c11 -O2 -Wall -Wextra -pthread cache_demo.c -o cache_demo -lm && ./cache_demo`。

```c
#define _POSIX_C_SOURCE 200809L
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static double now_sec(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static void matmul_ijk(const double *A, const double *B, double *C, int n) {
    memset(C, 0, (size_t)n * (size_t)n * sizeof(double));
    for (int i = 0; i < n; ++i) {
        for (int j = 0; j < n; ++j) {
            double sum = 0.0;
            for (int k = 0; k < n; ++k) {
                sum += A[(size_t)i * n + k] * B[(size_t)k * n + j];
            }
            C[(size_t)i * n + j] = sum;
        }
    }
}

static void matmul_ikj(const double *A, const double *B, double *C, int n) {
    memset(C, 0, (size_t)n * (size_t)n * sizeof(double));
    for (int i = 0; i < n; ++i) {
        for (int k = 0; k < n; ++k) {
            double r = A[(size_t)i * n + k];
            for (int j = 0; j < n; ++j) {
                C[(size_t)i * n + j] += r * B[(size_t)k * n + j];
            }
        }
    }
}

static void matmul_tiled(const double *A, const double *B, double *C, int n, int bs) {
    memset(C, 0, (size_t)n * (size_t)n * sizeof(double));
    for (int ii = 0; ii < n; ii += bs) {
        int i_end = (ii + bs < n) ? (ii + bs) : n;
        for (int kk = 0; kk < n; kk += bs) {
            int k_end = (kk + bs < n) ? (kk + bs) : n;
            for (int jj = 0; jj < n; jj += bs) {
                int j_end = (jj + bs < n) ? (jj + bs) : n;
                for (int i = ii; i < i_end; ++i) {
                    for (int k = kk; k < k_end; ++k) {
                        double r = A[(size_t)i * n + k];
                        for (int j = jj; j < j_end; ++j) {
                            C[(size_t)i * n + j] += r * B[(size_t)k * n + j];
                        }
                    }
                }
            }
        }
    }
}

/* 伪共享对照实验 */
#define ITERS 200000000L
struct SharedBad { volatile long c0; volatile long c1; };
struct SharedGood { _Alignas(64) volatile long c0; _Alignas(64) volatile long c1; };

static void *inc_worker(void *arg) {
    volatile long *p = (volatile long *)arg;
    for (long i = 0; i < ITERS; ++i) (*p)++;
    return NULL;
}

int main(void) {
    const int N = 512;
    size_t bytes = (size_t)N * (size_t)N * sizeof(double);
    double *A = malloc(bytes), *B = malloc(bytes);
    double *C1 = malloc(bytes), *C2 = malloc(bytes), *C3 = malloc(bytes);
    if (!A || !B || !C1 || !C2 || !C3) return 1;

    for (size_t i = 0; i < (size_t)N * N; ++i) {
        A[i] = (double)((i % 13) + 1) * 0.1;
        B[i] = (double)((i % 7) + 1) * 0.2;
    }

    double t0 = now_sec(); matmul_ijk(A, B, C1, N); double t_ijk = now_sec() - t0;
    t0 = now_sec(); matmul_ikj(A, B, C2, N); double t_ikj = now_sec() - t0;
    t0 = now_sec(); matmul_tiled(A, B, C3, N, 32); double t_blk = now_sec() - t0;

    double max_err = 0.0;
    for (size_t i = 0; i < (size_t)N * N; ++i) {
        double e1 = fabs(C1[i] - C2[i]), e2 = fabs(C1[i] - C3[i]);
        if (e1 > max_err) max_err = e1;
        if (e2 > max_err) max_err = e2;
    }
    double gflops = 2.0 * N * N * N * 1e-9;
    printf("=== MatMul N=%d (max_err=%.2e) ===\n", N, max_err);
    printf("ijk        : %7.2f ms (%.2f GFLOP/s)\n", t_ijk * 1e3, gflops / t_ijk);
    printf("ikj        : %7.2f ms (%.2f GFLOP/s)\n", t_ikj * 1e3, gflops / t_ikj);
    printf("tiled b=32 : %7.2f ms (%.2f GFLOP/s)\n", t_blk * 1e3, gflops / t_blk);

    /* 伪共享实验 */
    struct SharedBad bad = {0, 0};
    struct SharedGood good = {0, 0};
    pthread_t th1, th2;

    t0 = now_sec();
    pthread_create(&th1, NULL, inc_worker, (void *)&bad.c0);
    pthread_create(&th2, NULL, inc_worker, (void *)&bad.c1);
    pthread_join(th1, NULL); pthread_join(th2, NULL);
    double t_bad = now_sec() - t0;

    t0 = now_sec();
    pthread_create(&th1, NULL, inc_worker, (void *)&good.c0);
    pthread_create(&th2, NULL, inc_worker, (void *)&good.c1);
    pthread_join(th1, NULL); pthread_join(th2, NULL);
    double t_good = now_sec() - t0;

    printf("\n=== False Sharing (2 threads x %ld inc) ===\n", ITERS);
    printf("packed (false sharing): %7.2f ms (sum=%ld)\n", t_bad * 1e3, bad.c0 + bad.c1);
    printf("aligned (64B padded)  : %7.2f ms (sum=%ld)\n", t_good * 1e3, good.c0 + good.c1);

    free(A); free(B); free(C1); free(C2); free(C3);
    return 0;
}
```

在典型多核 x86-64 Linux 机器上的预期输出量级如下（毫秒数随硬件变化，但相对倍率规律稳定）：

```text
=== MatMul N=512 (max_err=1.14e-13) ===
ijk        :  185.40 ms (1.45 GFLOP/s)
ikj        :   42.80 ms (6.27 GFLOP/s)
tiled b=32 :   28.10 ms (9.55 GFLOP/s)

=== False Sharing (2 threads x 200000000 inc) ===
packed (false sharing):  980.50 ms (sum=400000000)
aligned (64B padded)  :  142.30 ms (sum=400000000)
```

怎么读这份输出：

- `max_err` 在 `1e-13` 量级，说明三种写法的结果在浮点误差内一致；如果误差很大，先查是不是漏了 `memset(C, 0, ...)` 或下标写错。
- `ijk` 通常最慢；`ikj` 往往能快数倍；`tiled b=32` 在 `N=512` 时有时和 `ikj` 互有胜负，因为 512 的矩阵只有 2 MB，L2/L3 已经能装下相当一部分；把 `N` 放大到 1024 或 2048（超出 L2/L3 容量）时差距才会明显拉开。
- 伪共享实验里两组 `sum` 必须相等；如果 `aligned` 的 `sum` 少了，说明线程执行出错或溢出，不是性能问题。正常情况下 `aligned` 明显快于 `packed`。

> [!NOTE]
> 当矩阵规模继续放大到 `N = 1024` 或 `N = 2048`（超出 L2/L3 容量）时，`ijk` 与 `tiled` 的差距会从数倍拉大到 **15～30 倍**，具体取决于 CPU 的 L3 大小、内存通道和是否启用预取。这也是为什么基准测试必须报告矩阵规模和硬件配置。

## 面试高频与速查

**Q：Cache 行为什么常见 64 字节，而不是 8 字节或 1 KB？**
A：64 B 是空间局部性、元数据开销和 DRAM 突发传输之间的折中：行太小，Tag 和相联度开销大、拿不到连续数据；行太大，一次搬来的无用字节多、冲突概率也上升。x86-64 常见 64 B，其他架构/层级可能不同；用 `getconf LEVEL1_DCACHE_LINESIZE` 或 `/sys/devices/system/cpu/cpu0/cache/` 查当前机器，别把 64 写死在跨平台代码里。

**Q：3C 缺失分别怎么优化？**
A：冷缺失靠预取、一次性初始化或减少首次访问；容量缺失靠分块、压缩工作集、提高数据复用、减少不必要的中间数组；冲突缺失靠 padding、提高相联度、分块或 packing。实际排查时先确认是哪种，再动手；不要一上来就调大块长。

**Q：为什么 `ijk` 慢、`ikj` 快？**
A：`ijk` 的内层 `j` 访问 `B[k][j]` 是跨行步长 `n`，几乎每次都要新的缓存行；`ikj` 把 `A[i][k]` 放进寄存器，让 `B` 和 `C` 都按行顺序访问，缓存行被完整利用。模型上 `1.125` 对 `0.25`，大约 4.5 倍；实测受编译器向量化和缓存大小影响。

**Q：分块块长怎么选？为什么不是越大越好？**
A：先按“三个 `b × b` 子块装进 L1”估算，例如 32 KB L1d 用 `b=32`；再考虑 L2/L3 的多级分块、TLB、寄存器与向量化宽度。块长过大，工作集撑爆目标 Cache，反而退化。工程上做小范围扫描（8、16、32、48、64），用真实数据测。

**Q：伪共享是什么？怎么修、怎么验证？**
A：多个线程写同一条 64 B 缓存行上的不同变量，MESI 让缓存行来回失效与迁移，性能崩坏。修法：把热写字段按缓存行对齐（`_Alignas(64)` / `alignas(64)`），或线程局部累加后合并。验证做 A/B 对照，配合 `perf stat -e cache-misses`；较新且硬件支持的 `perf c2c` 也能看缓存行迁移，但不可用时别硬依赖。

**Q：写回（Write-Back）和写穿（Write-Through）有什么区别？**
A：写回只在脏行被驱逐时写回下一级，写命中快、写流量低，是现代 CPU 数据 Cache 的常见策略；写穿每次写都同步写下一级，实现简单但流量大。写不命中时通常“写分配”，先把整行读进来再改；对只写一次的大块数据，写分配会多一次读，硬件/软件可用非临时写或流式写优化。

**Q：Roofline 怎么用来指导优化？**
A：先估算或测量算术强度和硬件峰值/带宽，算出脊点；如果 `I` 远低于脊点，优化方向是减少字节或提高复用（分块、融合、量化、增大 batch），此时堆 SIMD/算力收益很小；如果 `I` 已越过脊点，再考虑 SIMD、FMA、多核和指令数。Roofline 是上限模型，还要结合实测。

**Q：为什么矩阵维度是 512 或 1024 时性能会突然变差？**
A：行步长是 4 KB 组周期的整数倍，列访问或按列分块时容易集中映射到同一组，引发冲突缺失；同时大工作集又造成容量缺失。可以在外层做 packing、给列跨度加一点 padding（如 `N+1`），或改变分块/遍历顺序；用 `N=513/1025` 做对照就能验证。

**Q：AoS 和 SoA 怎么选？**
A：AoS 把同一对象的字段放在一起，适合按对象整体访问；SoA 把同一字段连续存放，适合按字段批量扫描，尤其利于 SIMD 和缓存行利用率。粒子系统只扫 X 坐标时，SoA 每次缓存行能拿 8 个有效 X，AoS 则把 Y/Z/温度也拉进来；但如果你经常需要一次访问一个对象的全部字段，AoS 反而更好。按真实访问模式选，不要教条。

**Q：`_Alignas(64)` 就一定能消除伪共享吗？**
A：对栈上/静态的、按 64 字节对齐的结构体有效；如果结构体是通过 `malloc` 动态分配的，C11 的 `malloc` 只保证基础对齐，超对齐类型建议用 `aligned_alloc(64, ...)` 或 `posix_memalign`，并确认分配器返回地址确实是 64 的倍数。还要注意：不同结构的字段可能被编译器重排/合并，跨线程共享的数据最好显式隔离并用原子操作或锁保护正确性。

**一句话记住：**

- 缓存行是搬运单位，**顺序访问最值钱**；跨步访问先怀疑空间局部性。
- 循环顺序和分块是“改几行代码、省几倍时间”的高性价比优化。
- 多线程先看有没有**同一条缓存行上的写**，再看锁。
- 内存受限时先省字节、提复用；算力受限时再上 SIMD 和多核。
- 用 `perf`/`cachegrind` 说话，别用感觉调块长。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 矩阵维度恰好是 512/1024 时性能断崖下跌 | 行步长是 4 KB（L1 组周期）整数倍，引发严重**冲突缺失抖动** | 采用分块并在内层把子块拷入连续小缓冲（Packing），或给列跨度加微小 padding（如 `N + 1`） |
| 多线程并行跑完后反而比单线程慢 | 共享数组元素挤在同一 64 B 缓存行导致**伪共享** | 使用 `_Alignas(64)` 填充，或优先用线程局部变量统计后再汇总；用 A/B 计时验证 |
| 手动调了 `b = 64` 反而比 `b = 32` 慢 | 三个子块共 96 KB，直接撑爆 32 KB 的 L1d | 按“三块工作集 ≤ L1”估算并实测扫描；考虑 L2/L3 多级分块 |
| 按 AoS（结构体数组）存粒子坐标做 SIMD 扫 X 轴很慢 | 每次读 X 都顺带把无用的 Y/Z/温度拉进了 Cache | 热字段分离，转为 **SoA（数组结构体）**布局提高空间局部性 |
| 只看 `flops` 不测内存带宽就盲目堆算力 | 算法卡在 Roofline 的**内存受限斜坡** | 用 `perf stat` 看 cache-misses，并估算算术强度，先定位瓶颈区 |
| 把 `volatile` 当线程同步用 | `volatile` 不保证原子性，也不建立 happens-before | 正确性用 `_Atomic`/互斥锁；`volatile` 只用于信号处理或设备寄存器等特殊场景 |
| 对 `_Alignas(64)` 的结构体直接 `malloc`，以为一定 64 对齐 | C11 `malloc` 只保证基础对齐，超对齐对象应由 `aligned_alloc`/`posix_memalign` 分配 | 用 `aligned_alloc(64, rounded_size)` 或 `posix_memalign`；检查 `((uintptr_t)p & 63) == 0` |
| 换了个 `N` 或数组顺序，性能变化巨大，却没记录工作集 | 容量/冲突/预取对“数组是否超 L2/L3、步长是否撞组周期”非常敏感 | 固定硬件、记录 `N`、数据类型、线程数、编译选项；做 `N±1` 对照 |
| 性能测试只跑一次、没固定 CPU | 频率、调度、其他进程噪声让结果不可比 | 先热身，跑多次取中位数；需要时用 `taskset` 固定核，记录 CPU 型号和频率策略 |

### 排错命令与定位步骤

1. **先确认硬件参数**：`lscpu` 看 L1/L2/L3 大小与核心数；`getconf LEVEL1_DCACHE_LINESIZE` 看行宽；Linux 上可读 `/sys/devices/system/cpu/cpu0/cache/index*/size`、`ways_of_associativity`、`coherency_line_size`。先知道工作集相对容量在哪个层级，再谈优化。
2. **用 `perf stat` 看计数器和带宽线索**：`perf stat -e cycles,instructions,cache-references,cache-misses ./cache_demo`。不同 CPU/内核可用事件不同，先 `perf list` 或 `perf stat -d`；容器/虚拟机里可能没有权限，报错时看 `cat /proc/sys/kernel/perf_event_paranoid`，改用 `cachegrind` 或只看墙钟时间。
3. **定位热点函数**：`perf record -g ./cache_demo` 后 `perf report`；如果 `perf` 不可用，用 `gprof`/`valgrind --tool=callgrind` 或手动分段计时。先确认时间花在矩阵乘还是伪共享实验，再深入。
4. **Cachegrind 模拟缺失**：`valgrind --tool=cachegrind --cache-sim=yes --cachegrind-out-file=cg.out ./cache_demo`，再 `cg_annotate cg.out`。它慢但可复现，适合对比 `ijk`/`ikj`/分块的 D1/LL 缺失；注意它模拟的是固定配置，不代表你的 CPU 真实预取行为。
5. **验证伪共享**：把双线程实验单独抽出来，先 `taskset -c 0,1` 固定两个核，分别跑 `packed` 与 `aligned`，重复多次取中位数；同时 `perf stat -e cache-misses` 对比。较新 `perf` 且硬件支持时可尝试 `perf c2c record` / `perf c2c report --stdio` 看缓存行迁移；不支持就用 A/B 计时，不要因为拿不到硬件事件就放弃验证。

### 工程实践建议

- **先数据布局，后并行与指令优化**：把热字段放一起、冷字段分离，数组连续化；很多“并行没提速”的根因在布局和伪共享。
- **优先调用成熟 BLAS**：GEMM 用 OpenBLAS/BLIS/oneDNN，图像卷积用厂商库；自己写分块只用于教学和特殊布局，生产环境要评估数值稳定性与维护成本。
- **块长用实测扫描**：以 L1/L2 容量为起点，按 2 的幂小范围扫；记录 `N`、类型、线程数、编译选项和 CPU 型号，否则调参不可复现。
- **把计数器纳入基准**：至少记录墙钟时间、`perf stat` 的 cycles/instructions/cache-misses（或 cachegrind 的模拟值），以及工作集大小；没有基线的优化就是猜测。
- **先单线程后多线程**：单线程算法和布局没理顺就上多线程，往往只是把内存瓶颈放大；多线程时先用局部累加，再合并。
- **别把 Roofline 当预言机**：用它判断方向；对 AI 工作负载，batch、量化、算子融合与显存布局往往比手写 SIMD 更有效。

## 实战小任务：给矩阵遍历做一次 Cache 体检

**目标**：用 25 分钟左右，亲手验证“行遍历 vs 列遍历 vs 分块列遍历”的差距，并用 `perf` 或 `cachegrind` 找到证据。

**步骤 1：写 `stride_lab.c`**。用 `int`/`double` 都行，这里用 `double`，值取小整数以保证不同求和顺序的结果精确可比；`N=2048`、`BS=32`：

```c
#define _POSIX_C_SOURCE 200809L
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

#define N  2048
#define BS 32

static double now_sec(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

static double sum_rows(const double *a) {
    double s = 0.0;
    for (int i = 0; i < N; ++i)
        for (int j = 0; j < N; ++j)
            s += a[(size_t)i * N + j];
    return s;
}

static double sum_cols(const double *a) {
    double s = 0.0;
    for (int j = 0; j < N; ++j)
        for (int i = 0; i < N; ++i)
            s += a[(size_t)i * N + j];
    return s;
}

/* 按列块遍历：每次只在一个 BS 列的窗口内按行扫，提高缓存行复用 */
static double sum_cols_blocked(const double *a) {
    double s = 0.0;
    for (int jj = 0; jj < N; jj += BS) {
        int jend = (jj + BS < N) ? (jj + BS) : N;
        for (int i = 0; i < N; ++i)
            for (int j = jj; j < jend; ++j)
                s += a[(size_t)i * N + j];
    }
    return s;
}

int main(void) {
    double *a = malloc((size_t)N * N * sizeof(double));
    if (!a) return 1;
    for (size_t i = 0; i < (size_t)N * N; ++i) a[i] = (double)((i % 7) + 1);

    double t0 = now_sec();
    double r1 = sum_rows(a);
    double t1 = now_sec();
    double r2 = sum_cols(a);
    double t2 = now_sec();
    double r3 = sum_cols_blocked(a);
    double t3 = now_sec();

    printf("N=%d block=%d\n", N, BS);
    printf("sum_rows        : %8.2f ms  sum=%.0f\n", (t1 - t0) * 1e3, r1);
    printf("sum_cols        : %8.2f ms  sum=%.0f\n", (t2 - t1) * 1e3, r2);
    printf("sum_cols_blocked: %8.2f ms  sum=%.0f\n", (t3 - t2) * 1e3, r3);
    int ok = (fabs(r1 - r2) < 1e-6 && fabs(r1 - r3) < 1e-6);
    printf("checksum_ok=%d (col/row time ratio=%.1fx)\n", ok, (t2 - t1) / (t1 - t0));
    free(a);
    return ok ? 0 : 1;
}
```

**步骤 2：编译并运行**：

```bash
gcc -O2 -std=c11 stride_lab.c -o stride_lab -lm
./stride_lab
```

预期输出（时间随机器变化，但“列遍历最慢、分块后接近行遍历”的规律稳定；`sum` 应为 16777211）：

```text
N=2048 block=32
sum_rows        :     9.80 ms  sum=16777211
sum_cols        :    96.40 ms  sum=16777211
sum_cols_blocked:    12.60 ms  sum=16777211
checksum_ok=1 (col/row time ratio=9.8x)
```

**步骤 3：用计数器确认**。优先试：

```bash
perf stat -e cache-references,cache-misses ./stride_lab
```

如果事件不可用或没有权限，用模拟器：

```bash
valgrind --tool=cachegrind --cache-sim=yes --cachegrind-out-file=cg.out ./stride_lab
cg_annotate cg.out | head -40
```

**验收标准**：

- `checksum_ok=1`，三种遍历结果一致。
- `sum_cols` 明显慢于 `sum_rows`（典型机器上至少 2～3 倍；若你的 CPU 预取极强或矩阵小，差距会缩小，尝试 `N=4096`）。
- `sum_cols_blocked` 比 `sum_cols` 明显快，且接近 `sum_rows`；如果没变快，检查 block 大小和 `N` 的关系。
- 能从 `perf`/`cachegrind` 报告中指出列遍历的 cache miss 高于行遍历（具体数值随机器和模拟器配置变化）。
- 能用自己的话解释：为什么“列的块”要限制在 L1/L2 能装下的范围。

**可选扩展**：

- 把 `BS` 改成 8、16、32、64、128，画一张“块长 vs 耗时”的小表；观察块太大时为什么反而慢。
- 先转置再按行求和，与分块列求和比较；思考额外的一次转置读写是否划算。
- 做双线程计数器伪共享实验：用 `struct { long a; long b; }` 和 `struct { _Alignas(64) long a; _Alignas(64) long b; }` 各跑一次，用 `taskset -c 0,1` 固定两个核，比较耗时。
- 把 `N` 从 1024 改成 2048、4096，记录工作集与耗时的关系，对照 L2/L3 容量。

## 本章小结

- **缓存行是搬运单位**：顺序访问能完整利用 64 B；跨步访问只用到 8 B，还要付出整行流量。判断一段代码快不快，先看访问步长和数组布局。
- **3C 缺失与写回/写分配**：冷缺失难免，容量缺失靠分块和复用，冲突缺失靠 padding、提高相联度或 packing；写回策略让写流量在驱逐时才结算。
- **循环顺序与分块**：`ijk` 的 `B[k][j]` 按列扫，`ikj` 把 `A[i][k]` 放寄存器并让 `B`/`C` 按行扫；分块用 `3b²×8 ≤ L1` 约束工作集，`b=32` 是 32 KB L1 下的常见起点，实际要实测。
- **伪共享是“正确但慢”**：同一条缓存行上的多线程写会让 MESI 乒乓；用 `_Alignas(64)` 或线程局部累加修复，别忘了 `malloc` 的超对齐分配问题。
- **Roofline 决定优化方向**：先算算术强度，再看脊点；内存受限时省字节、提复用，算力受限时再上 SIMD 和多核；它是上限模型，不是加速比承诺。
- **排错入口**：`lscpu`/`getconf` 看硬件，`perf stat`/`perf record` 看计数器与热点，`valgrind --tool=cachegrind` 做可复现的缺失模拟；不会看指标时，回到工作集大小与访问步长这两个最朴素的问题。

前五章我们都默认程序独占了一整台安静的机器。真实世界里，CPU 会被网卡中断随时打断、进程需要创建子进程和回收僵尸、用户代码还会被操作系统强行塞进一个信号处理函数。下一章我们将踏入系统软件的核心腹地——**异常控制流（ECF）、进程控制与 Linux 信号并发安全**！

## 动手练习与思考题

**练习 1**：某系统物理地址宽度 32 位，配备一个 **64 组、4 路组相联、缓存行 64 B** 的 L1 数据 Cache。
1. 请计算该 Cache 的总数据容量，以及 Tag、Set Index、Block Offset 各自占多少位？
2. 给定十六进制地址 `0x1A2B3C4D`，请写出其 Tag（十六进制）、Set Index（十进制与十六进制）和 Block Offset（十进制与十六进制）。

<details>
<summary>参考答案与解题思路</summary>

1. 参数与位宽：
   - 总容量 $C = S \cdot E \cdot B = 64 \times 4 \times 64 = 16384\text{ B} = \mathbf{16\text{ KB}}$。
   - Block Offset：$b = \log_2 64 = \mathbf{6}$ 位（位 `[5:0]`）。
   - Set Index：$s = \log_2 64 = \mathbf{6}$ 位（位 `[11:6]`）。
   - Tag：$t = 32 - 6 - 6 = \mathbf{20}$ 位（位 `[31:12]`）。

2. 拆解 `0x1A2B3C4D`：
   - 低 12 位是 `0xC4D`，即 `1100 0100 1101`。
   - Block Offset（低 6 位）：`001101` = `0x0D` = **13**。
   - Set Index（中间 6 位）：`110001` = `0x31` = **49**。
   - Tag（高 20 位）：**`0x1A2B3`**。

</details>

**练习 2**：一台机器的 L1d 为 48 KB，单精度浮点（`float`，4 B）矩阵乘法采用分块算法。按三块 `b × b` 子块完全常驻 L1d 计算，最大整数块边长 `b` 是多少？若取最近的 2 的幂 `b`，三块总字节数是多少？

<details>
<summary>参考答案与解题思路</summary>

容量约束为 $3 \cdot b^2 \cdot 4 \le 48 \times 1024 = 49152\text{ B}$，即：

$$
12 b^2 \le 49152 \implies b^2 \le 4096 \implies b \le \mathbf{64}
$$

`b = 64` 本身就是 2 的幂，此时刚好占满 $3 \times 64^2 \times 4 = 49152\text{ B} = 48\text{ KB}$。工程上为防栈变量、指令常量和其它工作集把缓存挤掉，通常会略微保守地选 `b = 48`（占 27 KB）或 `b = 32`（占 12 KB），并结合实测敲定。

</details>

**练习 3**：某 AI 推理加速芯片的峰值算力为 100 TFLOP/s，HBM 显存持续带宽为 2 TB/s。
1. 请计算脊点。
2. 某算子对每个 `float16`（2 B）权重从显存读入 1 次并做 1 次乘加（2 FLOP，忽略激活值小开销），求其算术强度与该芯片能达到的最大理论算力，并判断是否值得去进一步提升 ALU 算力？

<details>
<summary>参考答案与解题思路</summary>

1. 脊点：

   $$
   I^* = \frac{100\text{ TFLOP/s}}{2\text{ TB/s}} = \mathbf{50\text{ FLOP/Byte}}
   $$

2. 算子算术强度：

   $$
   I = \frac{2\text{ FLOP}}{2\text{ Byte}} = \mathbf{1.0\text{ FLOP/Byte}}
   $$

   因为 $1.0 \ll 50$，处于**严重内存带宽受限区**。理论上限仅为 $1.0 \times 2\text{ TB/s} = \mathbf{2\text{ TFLOP/s}}$（算力利用率只有约 2%）。此时堆 ALU 算力没有意义；真正有效的优化是**增大 batch 复用权重**（比如 batch=64 时 $I$ 可提升到 64 FLOP/Byte 跨过脊点），或者做 INT4 权重量化、算子融合，减少每个输出要搬的字节数。

</details>

**练习 4**：假设一个 `double` 数组 `a[8]` 顺序存放在地址 `0x1000` 起（64 B 对齐）。两个线程分别疯狂修改 `a[0]` 和 `a[7]`，它们之间还会发生伪共享吗？如果线程分别修改 `a[0]` 和 `a[8]` 呢？

<details>
<summary>参考答案与解题思路</summary>

- `a[0]`（`0x1000..0x1007`）与 `a[7]`（`0x1038..0x103F`）**同处 `[0x1000, 0x103F]` 这条 64 字节缓存行内**，因此**依然会发生严重伪共享**。
- `a[8]` 位于 `0x1040..0x1047`，已经进入**下一条** 64 字节缓存行 `[0x1040, 0x107F]`，与 `a[0]` 彻底物理隔离，因此**不再发生伪共享**。

补充：判断标准不是“变量逻辑上是否独立”，而是“两个线程高频写的字节是否落在同一条缓存行”。另外，`a` 的首地址必须真的 64 字节对齐；若用 `malloc` 分配，C11 不保证 64 字节对齐，应该用 `aligned_alloc(64, ...)` 或 `posix_memalign`。

</details>
