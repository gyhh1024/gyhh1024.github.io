---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 5
series_title: 计算机系统原理
tags: [Cache, 局部性, Roofline]
title: 计算机系统原理 05 · 存储器山、Cache 分块与 Roofline 模型
summary: 剖析组相联 Cache 地址拆解与缺失率手算、矩阵乘法分块工作集推导、多核伪共享以及用于定位瓶颈的 Roofline 算术强度曲线。
---

## 本章目标与前置知识

在第 4 章中，我们把 CPU 内部的标量执行流水线压榨到了每周期数次算术运算；但在真实程序里，处理器最常见的状态不是“算不过来”，而是**饿着肚子等内存**。访问一次寄存器只需约 0.3 纳秒，而去主存（DRAM）抓一次数据却要 **60～100 纳秒（约 200～300 个时钟周期）**——“处理器-内存性能鸿沟”是现代计算机体系结构最核心的矛盾。

学完本章后，你应当能够：

- 用四元组 $(S, E, B, m)$ 描述任意组相联 Cache，熟练把物理地址拆解为 Tag、Set Index 与 Block Offset，并区分 3C 缺失。
- 准确手算二维数组行主序与列主序遍历的 Cache Miss 率，并识别 2 的幂数组引发的冲突抖动（Thrashing）。
- 严格推导矩阵乘法 `ijk`、`ikj`、`jki` 与**分块（Tiling）**算法的缓存缺失公式，并按 L1 Cache 容量反推最优块边长 $b$。
- 解释多核 **伪共享（False Sharing）** 如何借由 MESI 一致性协议引发缓存行乒乓，并用 `_Alignas(64)` 消除它。
- 构建 **Roofline 性能模型**，根据算术强度 $I = \mathrm{FLOP}/\mathrm{Byte}$ 判断核函数处于内存受限区还是算力受限区。

**前置知识**：第 2 章结构体对齐与数组布局，第 4 章 CPE 与执行端口吞吐量界限。

## 存储器层次结构与局部性原理

现代系统用“又小又快且贵”叠加“又大又慢且便宜”的金字塔层次来欺骗 CPU，让它以为自己同时拥有 L1 的速度与 DRAM 的容量：

| 层级 | 典型容量（每核/整机） | 典型访问延迟 | 带宽量级 | 实现介质 |
| --- | --- | --- | --- | --- |
| 寄存器 | 数 KB（含物理重命名） | < 1 周期 | 数 TB/s | 触发器 |
| L1d / L1i Cache | 32～48 KB / 核 | 4～5 周期 | 约 100～300 GB/s | 片上 SRAM |
| L2 Cache | 256 KB～1 MB / 核 | 12～15 周期 | 约 50～100 GB/s | 片上 SRAM |
| L3 Cache（LLC） | 8～64 MB（多核共享） | 35～50 周期 | 约 30～60 GB/s | 片上 SRAM |
| 主存 DRAM | 16～512 GB | 200～300 周期（60～90 ns） | 30～100 GB/s | DDR4 / DDR5 |
| NVMe SSD | 512 GB～4 TB | 20～100 $\mu$s | 3～7 GB/s | NAND Flash |

这个金字塔之所以有效，全靠真实程序天然满足**局部性原理（Principle of Locality）**：

- **时间局部性（Temporal Locality）**：刚刚被引用过的内存位置（例如循环变量 `i`、累加器、热点矩阵子块），在不久的将来大概率会**再次被引用**。
- **空间局部性（Spatial Locality）**：若某个地址被访问，它**紧邻的周围地址**（例如顺序扫描的 `a[i]`、`a[i+1]`）很快也会被访问。

## 组相联 Cache 的数学模型 $(S, E, B, m)$

硬件 Cache 本质上是一张按地址索引的硬件哈希表，由四个参数唯一决定：

- $m$：地址位宽（总地址空间 $2^m$ 字节）。
- $S = 2^s$：**组（Set）**的数量。
- $E$：每组包含的**缓存行（Cache Line / Block）**数量，称为**相联度（Associativity）**。
- $B = 2^b$：每条缓存行的有效数据字节数（现代 x86-64 几乎统一为 **$B = 64\text{ B}$**）。

于是 Cache 的有效数据总容量为：

$$
C = S \times E \times B
$$

硬件收到一个 $m$ 位地址后，将其切分为三段（从高位到低位）：

$$
\underbrace{[\;\text{Tag（标记）}\;]}_{t = m - s - b\text{ 位}} \;\Big|\; \underbrace{[\;\text{Set Index（组索引）}\;]}_{s = \log_2 S\text{ 位}} \;\Big|\; \underbrace{[\;\text{Block Offset（块内偏移）}\;]}_{b = \log_2 B\text{ 位}}
$$

查询流程严格分三步：**选组**（用 `Set Index` 定位唯一的组）→ **并行匹配**（在该组的 $E$ 行中同时比较 `valid == 1 && tag == addr_tag`）→ **取字节**（若命中，用 `Block Offset` 切片返回；若未命中，则去下一级取回整条 64 B 缓存行并替换一行，常用近似 LRU）。

> [!NOTE]
> 缓存的 **3C 缺失分类**：
> - **冷缺失（Compulsory / Cold Miss）**：数据第一次被访问，缓存本就是空的，无可避免。
> - **容量缺失（Capacity Miss）**：活跃**工作集（Working Set）**超过了整个 Cache 总容量 $C$。
> - **冲突缺失（Conflict Miss）**：Cache 总容量明明够大，但多个热点数据凑巧映射到**同一个组（Set）**，相互驱逐导致抖动（Thrashing）！例如 L1d 有 32 KB、8 路组相联、64B 行时共 $S = 64$ 组，相邻组跨度 $64 \times 64 = 4096\text{ B}$——凡是相距 **4 KB 整数倍** 的地址全都挤在同一个组里！

对于**写操作**，现代 CPU 数据 Cache 通常采用**写回（Write-Back）+ 写分配（Write-Allocate）**：写命中时只修改 Cache 行并置脏位（Dirty bit），直到该行被驱逐时才一次性写回下层；写不命中时先把整条 64 B 行读进 Cache 再修改。

## 行主序 vs 列主序：步长与 Miss 率手算

C 语言的二维数组 `double a[N][N]` 按**行主序（Row-Major）**连续排布：同一行相邻元素 `a[i][j]` 与 `a[i][j+1]` 在内存里紧紧挨着（步长 Stride = 1 个元素 = 8 B）；而同一列相邻元素 `a[i][j]` 与 `a[i+1][j]` 却隔了整整一行（步长 Stride = $N$ 个元素 = $8N$ 字节）。

设缓存行大小 **$B = 64\text{ B}$**，恰好能塞下 $64 / 8 = \mathbf{8}$ 个 `double`（或 16 个 `int`）：

- **行主序遍历（步长 1）**：访问 `a[i][0]` 触发 1 次冷缺失，硬件顺手把 `a[i][0..7]` 整条 64 B 拉进 Cache；随后的 `a[i][1..7]` **全部命中！** 缺失率 $= \frac{1}{8} = \mathbf{12.5\%}$。
- **列主序遍历（步长 $N$，当 $N$ 足够大导致行无法常驻 L1）**：访问 `a[0][0]` 拉进第 0 行前 8 个元素，但下一轮立刻跳去读几 KB 之外的 `a[1][0]`！等列遍历绕回来读 `a[0][1]` 时，刚才的第 0 行早已被驱逐。缺失率暴涨至 **$\mathbf{100\%}$**（足足差了 8 倍访存流量）！

如果把**工作集大小（Working Set Size）**作为横轴、**访问步长（Stride）**作为纵轴、**内存读吞吐量（MB/s 或 GB/s）**作为竖轴画成三维曲面，就是 CSAPP 里著名的**存储器山（Memory Mountain）**：

- 沿工作集轴下降：随着数组依次跌破 L1 → L2 → L3 → DRAM 容量，吞吐量呈现四级明显的“悬崖台阶”（反映**时间局部性**）。
- 沿步长轴下降：当步长从 1 增大到 8（跨越整条 64 B 缓存行）后，空间局部性彻底丧失，吞吐量滑落成平缓的“山谷斜坡”（反映**空间局部性**）。

### 冲突抖动（Thrashing）算例与硬件预取器

现实中还有一种比“容量不够”更隐蔽的灾难——**冲突抖动（Conflict Miss Thrashing）**。考虑在一个容量为 32 KB、**直接映射（$E = 1$）**、行宽 $B = 64\text{ B}$（共 $S = 512$ 组，组索引周期为 $512 \times 64 = 32768\text{ B}$）的假设 Cache 上执行向量点积：

```c
float x[8192], y[8192]; /* 每个数组正好 8192 × 4 = 32768 B（32 KB）！ */
float dot = 0.0f;
for (int i = 0; i < 8192; ++i) {
    dot += x[i] * y[i];
}
```

如果 `x` 恰好紧挨着 `y` 存放在内存中（地址差 `0x8000 = 32768` 字节），那么对于**每一个下标 `i`**，`&x[i]` 与 `&y[i]` 的组索引位**完全相同**！第一轮读 `x[0]` 把它放进第 0 组，紧接着读 `y[0]` 又把 `x[0]` 踢出第 0 组；下一轮读 `x[1]`（和 `x[0]` 在同一条 64 B 缓存行内！）又不得不重新去主存把刚才那条刚被踢掉的 `x` 行抓回来，再踢走 `y`……本来只需 $1/16 = 6.25\%$ 的缺失率，硬生生恶化到了 **$\mathbf{100\%}$ 抖动**！提高相联度（现代 L1d 常用 $E = 8$）能大幅缓解这一问题，而在软件层给数组多加 1 条缓存行（64 B）的 padding，也能瞬间错开组索引、打破共振。

与此同时，现代 CPU 还配备了**硬件流预取器（Hardware Stream Prefetcher）**。当你按顺序（步长 1，如 `ikj` 中的 `B[k][j]` 与 `C[i][j]`）或固定小步长连续访问内存页时，预取器会提前几个周期预测出你的下一个缓存行地址并异步发起 DRAM 请求，把原本 200 周期的冷缺失延迟**隐藏**在计算背后；相反，列主序 `jki` 跨行大幅跳跃，既废掉了空间局部性，又让硬件预取器和 TLB 同时失效。

## 矩阵乘法：`ijk`、`ikj` 与分块（Tiling）严格推导

让我们用真实的量化推导来看一看，仅仅重排三重循环顺序甚至加上分块，能让矩阵乘法 $C = A \times B$（$n \times n$ `double` 矩阵，缓存行 **$B = 64\text{ B}$ = 8 个 `double`**，且假设 $n$ 很大，单个矩阵远超 Cache 容量）少产生多少倍的 Cache Miss！

1. **`ijk`（教科书默认写法）**：
   内层循环 `k`：`sum += A[i][k] * B[k][j];`。
   - `A[i][k]` 步长 1 → **0.125** miss/iter
   - `B[k][j]` 步长 $n$ → **1.000** miss/iter
   - `sum`（`C[i][j]`）驻留寄存器 → **0** miss/iter
   - 合计：**$1.125\, n^3$** 次缺失。
2. **`ikj`（零额外代码量的神奇重排！）**：
   内层循环 `j`：`C[i][j] += r * B[k][j];`（其中 `r = A[i][k]` 提前读入寄存器）。
   - `r` 驻留寄存器 → **0** miss/iter
   - `B[k][j]` 步长 1 → **0.125** miss/iter
   - `C[i][j]` 步长 1 → **0.125** miss/iter
   - 合计：**$0.25\, n^3$** 次缺失——**仅仅换了两行 `for`，Cache Miss 直接骤降 4.5 倍！**
3. **`jki`（反面教材）**：
   内层循环 `i`：`A[i][k]` 和 `C[i][j]` 都是步长 $n$ → **$2.0\, n^3$** 次缺失（比 `ikj` 慢 8 倍！）。
4. **分块矩阵乘法（Tiled / Blocked Matrix Multiply，块边长 $b$）**：
   把 $n \times n$ 大矩阵切成 $(n/b) \times (n/b)$ 个小方块，每次只计算一对子块 $C_{IJ} \mathrel{+}= A_{IK} \cdot B_{KJ}$。只要**三个 $b \times b$ 子块能同时装进目标 Cache**，就能实现高达 $b$ 倍的时间局部性复用！

工作集容量约束公式为：

$$
3 \cdot b^2 \cdot \mathrm{sizeof}(\text{double}) \le C_{\text{L1}}
$$

代入典型 **L1d = 32 KB（32768 B）**：

$$
24 b^2 \le 32768 \implies b^2 \le 1365.3 \implies b \le 36.9
$$

工程上常取 2 的幂（对齐硬件与寄存器）**$b = 32$**，此时三块工作集恰好为 $3 \times 32^2 \times 8 = \mathbf{24\text{ KB}} \le 32\text{ KB}$，还给栈帧和其它变量留足了 8 KB 余量。

再算分块后的总 Cache Miss 次数：每完成一次 $(I, J, K)$ 子块乘加，只需从下层载入 $A_{IK}$ 和 $B_{KJ}$ 两个子块（$C_{IJ}$ 在整个 $K$ 循环内常驻），每个子块占 $b^2 / 8$ 条 64 B 缓存行，故每步缺失 $2 \cdot \frac{b^2}{8} = \frac{b^2}{4}$ 次。共有 $(n/b)^3$ 次子块步骤，相乘得：

$$
\text{Misses}_{\text{tiled}} \approx \left(\frac{n}{b}\right)^3 \cdot \frac{b^2}{4} = \frac{n^3}{4b}
$$

当 $b = 32$ 时，缺失总数仅为 $\frac{n^3}{128} \approx 0.0078\, n^3$——相比朴素 `ijk`（$1.125\, n^3$）理论访存缺失锐减了 **$144$ 倍**！（实际加速比还会进一步受 L2/L3 预取、TLB 以及指令发射吞吐量共同影响。）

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

## 多核陷阱：伪共享（False Sharing）

在多核处理器上，缓存一致性协议（如 **MESI**）的最小跟踪单位不是单个变量，而是整条 **64 字节缓存行**。假设两个线程在核心 0 和核心 1 上各自高频累加一个**完全独立**的计数器：

```c
struct Counters {
    long count0;   /* 偏移 0..7   */
    long count1;   /* 偏移 8..15  ← 和 count0 落在同一条 64B 缓存行里！ */
};
```

逻辑上毫无数据竞争，但物理上它们共享同一个 64 B 缓存行！每次核心 0 写入 `count0`，硬件必须发广播将核心 1 里那整条缓存行置为 `Invalid`；下一纳秒核心 1 写 `count1`，又要反过来把核心 0 的整条行作废并拉取最新拷贝。这就是**缓存行乒乓（Cache Line Ping-Pong）**——双线程不仅没有提速，反而比单线程慢上 **3～10 倍**！

解决方案极为干脆：用 C11 标准关键字 **`_Alignas(64)`**（C++11 为 `alignas(64)`）把热写字段各自隔离到独立的缓存行上（或者在线程内用栈局部变量累加完再一次性写回共享结构）：

```c
struct PaddedCounter {
    _Alignas(64) long value; /* 独占一条 64B 缓存行 */
};
```

## Roofline 性能模型：一眼看穿算力瓶颈还是带宽瓶颈

面对一个优化过的计算核函数，你怎么知道它还有没有继续优化的空间？伯克利提出的 **Roofline 模型**用一条极其优雅的折线给出了硬件性能的绝对上限！

定义核心指标**算术强度（Arithmetic Intensity, $I$）**：程序每从主存 DRAM（或指定缓存层）搬运 1 字节数据，平均能执行多少次浮点运算：

$$
I = \frac{\text{总浮点运算次数 (FLOP)}}{\text{主存访存总字节数 (Byte)}}
$$

假设硬件平台的峰值算力为 $P_{\text{peak}}$（GFLOP/s），持续主存带宽为 $\beta_{\text{mem}}$（GB/s）。那么任何算术强度为 $I$ 的程序，其实际可达算力上限绝不会突破：

$$
P(I) = \min\big(P_{\text{peak}},\;\; I \cdot \beta_{\text{mem}}\big)
$$

斜坡段与水平屋顶的交汇点称为**脊点（Ridge Point）**：

$$
I^* = \frac{P_{\text{peak}}}{\beta_{\text{mem}}}
$$

以一台峰值双精度算力 **$P_{\text{peak}} = 512\text{ GFLOP/s}$**、内存带宽 **$\beta_{\text{mem}} = 32\text{ GB/s}$** 的机器为例，脊点 $I^* = 512 / 32 = \mathbf{16\text{ FLOP/Byte}}$。现在把四个经典核函数精准标到双对数坐标图上：

- **向量点积**（`s += a[i] * b[i]`）：2 FLOP / 16 B $\implies I = 0.125$，上限仅 **$4\text{ GFLOP/s}$**（利用率不到 0.8%，死死卡在**内存受限区**！）。
- **朴素矩阵乘**（假设工作集远超缓存导致低复用，$I \approx 0.25$）：上限 **$8\text{ GFLOP/s}$**。
- **L1 分块矩阵乘**（$b=32$，每对块 $2b^3$ FLOP / $16b^2$ B $= b/8 = 4$）：上限跃升至 **$128\text{ GFLOP/s}$**！
- **多级 L3 分块矩阵乘**（外层块 $b=256 \implies I = 256/8 = 32 > I^*=16$）：成功翻过脊点，进入**算力受限区（Compute-Bound）**，有能力冲刺 **$512\text{ GFLOP/s}$**！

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
> Roofline 最大的实战价值是**防止南辕北辙**：如果你的算子处于内存受限区（比如向量点积），就算把代码全换成 AVX-512 汇编或加一倍算力，性能也几乎纹丝不动；只有提高数据复用（分块、算子融合）或压低数据位宽（FP32→BF16/INT8）才能向右推动 $I$，拉高屋顶天花板！

## 完整可运行 C 示例：矩阵分块与伪共享验证

下面的程序 `cache_demo.c` 对比 `ijk`、`ikj` 和分块 `b=32` 矩阵乘法（含严格数值校验），并附带双线程 `pthread` 伪共享 vs `_Alignas(64)` 对照测试。编译运行：`gcc -std=c11 -O2 -pthread cache_demo.c -o cache_demo && ./cache_demo`。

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

> [!NOTE]
> 当矩阵规模继续放大到 $N = 1024$ 或 $N = 2048$（超出 L2/L3 容量）时，`ijk` 与 `tiled` 的差距会从 6 倍骤然拉大到 **15～30 倍**！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 矩阵维度恰好是 `512`/`1024` 时性能断崖下跌 | 行步长是 4 KB（L1 组周期）整数倍，引发严重**冲突缺失抖动** | 采用分块并在内层把子块拷入连续小缓冲（Packing），或给列跨度加微小 padding（如 `N + 1`） |
| 多线程并行跑完后反而比单线程慢 | 共享数组元素挤在同一 64 B 缓存行导致**伪共享** | 使用 `_Alignas(64)` 填充，或优先用线程局部变量统计后再汇总 |
| 手动调了 `b = 64` 反而比 `b = 32` 慢 | `3 * 64^2 * 8 = 96 KB`，直接撑爆 32 KB 的 L1d！ | 按 $3 b^2 \cdot \text{elem\_size} \le C_{\text{L1}}$ 计算并做实测扫描 |
| 按 AoS（结构体数组）存粒子坐标做 SIMD 扫 X 轴很慢 | 每次读 X 都顺带把无用的 Y/Z/温度拉进了 Cache | 热字段分离，转为 **SoA（数组结构体）**布局提高空间局部性 |
| 只看 `flops` 不测内存带宽就盲目堆算力 | 算法卡在 Roofline 的**内存受限斜坡** | 用 `perf stat -e cache-misses` 与 Roofline 模型先定位瓶颈所在区 |

## 本章小结

本章打通了“程序如何喂饱 CPU”的存储视角：组相联 Cache 参数 $(S, E, B, m)$ 决定了地址如何映射到有限的缓存组以及为何会产生 3C 缺失；行主序与列主序的步长差异直观体现了空间局部性的数倍威力；矩阵乘法通过 `ikj` 重排和工作集受限于 $3b^2 \cdot 8 \le C_{\text{L1}}$ 的分块算法把缺失率压低两个数量级；多核场景下 `_Alignas(64)` 根治了伪共享缓存行乒乓；而 Roofline 模型用 $I = \mathrm{FLOP}/\mathrm{Byte}$ 和脊点 $I^*$ 为一切性能调优指明了唯一正确的方向。

前五章我们都默认程序独占了一整台安静的机器。真实世界里，CPU 会被网卡中断随时打断、进程需要创建子进程和回收僵尸、用户代码还会被操作系统强行塞进一个信号处理函数。下一章我们将踏入系统软件的核心腹地——**异常控制流（ECF）、进程控制与 Linux 信号并发安全**！

## 动手练习与思考题

**练习 1**：某系统物理地址宽度 $m = 32$ 位，配备一个 **$S = 64$ 组、$E = 4$ 路组相联、缓存行 $B = 64\text{ B}$** 的 L1 数据 Cache。
1. 请计算该 Cache 的总数据容量 $C$ 以及 `Tag`、`Set Index`、`Block Offset` 各自占多少位？
2. 给定十六进制地址 `0x1A2B3C4D`，请写出其 `Tag`（十六进制）、`Set Index`（十进制与十六进制）和 `Block Offset`（十进制与十六进制）。

<details>
<summary>参考答案与解题思路</summary>

1. 参数与位宽：
   - 总容量 $C = S \cdot E \cdot B = 64 \times 4 \times 64 = 16384\text{ B} = \mathbf{16\text{ KB}}$。
   - Block Offset: $b = \log_2 64 = \mathbf{6}$ 位（位 `[5:0]`）。
   - Set Index: $s = \log_2 64 = \mathbf{6}$ 位（位 `[11:6]`）。
   - Tag: $t = 32 - 6 - 6 = \mathbf{20}$ 位（位 `[31:12]`）。

2. 拆解 `0x1A2B3C4D`：
   - 低 12 位是 `0xC4D` $= 1100\;0100\;1101_2$。
   - `Block Offset`（低 6 位）：`001101`$_2$ = `0x0D` = **13**。
   - `Set Index`（中间 6 位）：`110001`$_2$ = `0x31` = **49**。
   - `Tag`（高 20 位）：**`0x1A2B3`**。

</details>

**练习 2**：一台机器的 L1d 为 48 KB，单精度浮点（`float`, 4 B）矩阵乘法采用分块算法。按三块 $b \times b$ 子块完全常驻 L1d 计算，最大整数块边长 $b$ 是多少？若取最近的 2 的幂 $b$，三块总字节数是多少？

<details>
<summary>参考答案与解题思路</summary>

容量约束公式：$3 \cdot b^2 \cdot 4 \le 48 \times 1024 = 49152\text{ B}$，即：

$$
12 b^2 \le 49152 \implies b^2 \le 4096 \implies b \le \mathbf{64}
$$

巧得很，**$b = 64$** 本身就是 2 的幂！此时刚好占满 $3 \times 64^2 \times 4 = 49152\text{ B} = 48\text{ KB}$。工程上为防栈变量与指令常量把缓存挤掉（引起少量冲突缺失），通常会略微保守地选 $b = 48$（占 27 KB）或 $b = 32$（占 12 KB）并结合实测敲定。

</details>

**练习 3**：某 AI 推理加速芯片的峰值算力为 $P_{\text{peak}} = 100\text{ TFLOP/s}$，HBM 显存持续带宽为 $\beta = 2\text{ TB/s}$。
1. 请计算脊点 $I^*$。
2. 某算子对每个 `float16`（2 B）权重从显存读入 1 次并做 1 次乘加（2 FLOP，忽略激活值小开销），求其算术强度 $I$ 与该芯片能达到的最大理论算力，并判断是否值得去进一步提升 ALU 算力？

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
   因为 $1.0 \ll 50$，处于**严重内存带宽受限区**！理论上限仅为 $1.0 \times 2\text{ TB/s} = \mathbf{2\text{ TFLOP/s}}$（算力利用率只有区区 2%！）。此时去堆 ALU 算力毫无意义；真正有效的优化是**增大 batch size 复用权重**（比如 batch=64 时 $I$ 立刻提升到 64 FLOP/Byte 跨过脊点！）或者做 INT4 权重量化。

</details>

**练习 4**：假设一个 `double` 数组 `a[8]` 顺序存放在地址 `0x1000` 起（64B 对齐）。两个线程分别疯狂修改 `a[0]` 和 `a[7]`，它们之间还会发生伪共享吗？如果线程分别修改 `a[0]` 和 `a[8]` 呢？

<details>
<summary>参考答案与解题思路</summary>

- `a[0]`（`0x1000..0x1007`）与 `a[7]`（`0x1038..0x103F`）**同处 `[0x1000, 0x103F]` 这条 64 字节缓存行内**，因此**依然会发生严重伪共享**！
- `a[8]` 位于 `0x1040..0x1047`，已经进入**下一条** 64 字节缓存行 `[0x1040, 0x107F]`，与 `a[0]` 彻底物理隔离，因此**不再发生伪共享**。

</details>
