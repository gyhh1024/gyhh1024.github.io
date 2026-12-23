---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 7
series_title: 计算机系统原理
tags: [虚拟内存, 页表, malloc]
title: 计算机系统原理 07 · 虚拟内存地址翻译与手写动态分配器
summary: 剖析 x86-64 四级页表翻译与 TLB、mmap/COW 机制，并从零实现带 16 字节对齐、边界标记和四情况合并的完整 C 动态分配器。
---

## 本章目标与前置知识

在第 6 章里我们说过，操作系统给每个进程织造了一张“独占整片连续内存”的美丽幻觉；而程序员在 C 代码里每次顺手写下的 `malloc(100)`，背后则是一套精巧到字节级的堆空间切片与合并算法。这一章我们将把**硬件/内核层的虚拟内存**与**用户态运行时的动态分配器**彻底打通。

学完本章后，你应当能够：

- 说清虚拟内存作为**缓存、内存管理、内存保护**三大工具的本质作用。
- 徒手将任意 48 位 x86-64 虚拟地址拆分为 `PML4`/`PDPT`/`PD`/`PT`/`VPO` 五段，解释多级页表如何节省海量内存并计算 TLB 有效访存延迟。
- 理解 `mmap` 按需调页（Demand Paging）与 `fork()` 写时复制（Copy-on-Write, COW）如何协同触发缺页故障。
- 区分内部碎片与外部碎片，并掌握隐式空闲链表、边界标记（Boundary Tag）、显式双向链表与分离适配（Segregated Free Lists）四种分配器演进。
- 独立写出并验证一个支持 16 字节对齐、块分割、四情况 $O(1)$ 即时合并、`realloc` 以及堆一致性校验的完整 C 迷你分配器。

**前置知识**：第 1 章位掩码与对齐、第 2 章指针与 16 字节对齐、第 5 章 Cache 组相联与局部性、第 6 章故障类异常（Page Fault）。

## 虚拟内存的三大核心作用

现代操作系统为每个进程提供独立的**虚拟地址空间（Virtual Address Space）**，并通过 CPU 内的 **MMU（内存管理单元）** 按**页（Page，通常 4 KB = 4096 B）**为粒度动态翻译成物理内存地址（PA）。这一层间接抽象同时解决了三大难题：

1. **高效的 DRAM 缓存**：磁盘是几 TB 的慢速后备存储，物理内存 DRAM 充当活跃虚拟页的高速缓存（未命中时触发**缺页故障 Page Fault**，内核把页换入物理内存后重执行原指令）。
2. **极简的内存管理与共享**：每个进程的代码段都能自由地“以为”自己住在相同的虚拟地址布局里；多个进程通过让各自的页表项指向**同一组物理页帧**，即可零拷贝共享 `libc.so` 代码段。
3. **硬件级内存保护**：每个页表项（PTE）都内嵌权限位：`R/W`（只读/可写）、`U/S`（用户态可访/仅内核）、`NX`（No-Execute 不可执行）。一旦用户程序试图写 `.rodata` 或跳到栈上执行代码，MMU 立刻在硬件层面拦截并触发 `SIGSEGV`。

## x86-64 四级页表翻译与 TLB 加速

为了避免单级平坦页表的惊人浪费——算一笔账：x86-64 的 48 位虚拟地址（实际低 48 位有效，要求高 16 位符号扩展成规范地址 Canonical Address）可寻址 256 TB；哪怕只算 512 GB 空间、4 KB 页、每项 8 字节，单级页表就需要 $\frac{512\text{ GB}}{4\text{ KB}} \times 8\text{ B} = \mathbf{1\text{ GB}}$ 的连续内存，而普通小进程可能只用到了几 MB！

因此 x86-64 采用**四级页表（4-Level Paging）**：**`PML4 → PDPT → PD → PT`**。妙不可言的巧合在于：每级页表恰好占满一个 **4 KB 物理页**，每项 PTE 占 **8 字节**，所以每张页表正好容纳 $4096 / 8 = \mathbf{512 = 2^9}$ 项——正好消耗 **9 位索引**！于是 48 位虚拟地址被天衣无缝地切分：

$$
48 = \underbrace{9}_{\text{PML4}} + \underbrace{9}_{\text{PDPT}} + \underbrace{9}_{\text{PD}} + \underbrace{9}_{\text{PT}} + \underbrace{12}_{\text{VPO/PPO（4KB 页内偏移）}}
$$

对于只用到了 1 页代码的极简稀疏进程，四级页表只需沿途分配 4 张表（$4 \times 4\text{ KB} = \mathbf{16\text{ KB}}$），其余所有空目录项直接标为 `Present = 0`，相比单级 1 GB 省下了 **6 万倍以上**的空间！

```svg
<!-- caption: 图 7-1：x86-64 48 位虚拟地址经 TLB 快路径或 CR3 四级页表遍历（PML4→PDPT→PD→PT）翻译为物理地址 -->
<svg viewBox="0 0 760 325" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrV" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arrVG" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="309" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">x86-64 四级页表地址翻译（48-bit VA, 4KB Page）与 TLB 快路径</text>

  <!-- VA breakdown bar -->
  <text x="380" y="54" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-muted)">示例 VA = 0x0000_7fff_1234_5678</text>
  <rect x="76"  y="62" width="110" height="42" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="131" y="81" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)">PML4 (9b)</text>
  <text x="131" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">[47:39] = 255</text>

  <rect x="190" y="62" width="110" height="42" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="245" y="81" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-teal)">PDPT (9b)</text>
  <text x="245" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">[38:30] = 508</text>

  <rect x="304" y="62" width="110" height="42" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="359" y="81" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-amber)">PD (9b)</text>
  <text x="359" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">[29:21] = 145</text>

  <rect x="418" y="62" width="110" height="42" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="473" y="81" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-rose)">PT (9b)</text>
  <text x="473" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">[20:12] = 325</text>

  <rect x="536" y="62" width="148" height="42" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="610" y="81" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-green)">VPO 页内偏移 (12b)</text>
  <text x="610" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">[11:0] = 0x678</text>

  <!-- TLB Fast Path Box -->
  <rect x="28" y="128" width="194" height="44" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="125" y="148" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">TLB 快表缓存 (VPN → PPN)</text>
  <text x="125" y="163" text-anchor="middle" font-size="10" fill="var(--svg-muted)">命中则 ~1 周期直出 PPN，跳过 4 次查表</text>
  <line x1="302" y1="104" x2="180" y2="126" stroke="var(--svg-green)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#arrVG)"/>

  <!-- 4 Page Table Walk -->
  <rect x="28" y="196" width="84" height="46" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="70" y="216" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">CR3</text>
  <text x="70" y="232" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">基址寄存器</text>

  <rect x="136" y="190" width="90" height="58" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="181" y="214" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">PML4 表</text>
  <text x="181" y="232" text-anchor="middle" font-size="10" fill="var(--svg-muted)">512×8B=4KB</text>

  <rect x="250" y="190" width="90" height="58" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="295" y="214" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">PDPT 表</text>
  <text x="295" y="232" text-anchor="middle" font-size="10" fill="var(--svg-muted)">512×8B=4KB</text>

  <rect x="364" y="190" width="90" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="409" y="214" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-amber)">PD 表</text>
  <text x="409" y="232" text-anchor="middle" font-size="10" fill="var(--svg-muted)">512×8B=4KB</text>

  <rect x="478" y="190" width="90" height="58" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="523" y="214" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-rose)">PT 表</text>
  <text x="523" y="232" text-anchor="middle" font-size="10" fill="var(--svg-muted)">含 P/RW/U/NX</text>

  <!-- Horizontal arrows between tables -->
  <line x1="112" y1="219" x2="132" y2="219" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arrV)"/>
  <line x1="226" y1="219" x2="246" y2="219" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arrV)"/>
  <line x1="340" y1="219" x2="360" y2="219" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arrV)"/>
  <line x1="454" y1="219" x2="474" y2="219" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arrV)"/>

  <!-- Index drop arrows (compact) -->
  <line x1="131" y1="104" x2="181" y2="186" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="3 2"/>
  <line x1="245" y1="104" x2="295" y2="186" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="3 2"/>
  <line x1="359" y1="104" x2="409" y2="186" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="3 2"/>
  <line x1="473" y1="104" x2="523" y2="186" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="3 2"/>

  <!-- Physical Address Output -->
  <rect x="594" y="190" width="138" height="58" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.7"/>
  <text x="663" y="213" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">物理地址 PA</text>
  <text x="663" y="232" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">PPN | PPO (0x678)</text>
  <line x1="568" y1="219" x2="590" y2="219" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arrVG)"/>

  <!-- VPO == PPO direct copy -->
  <path d="M 610 104 L 610 130 L 663 130 L 663 186" fill="none" stroke="var(--svg-green)" stroke-width="1.7" marker-end="url(#arrVG)"/>
  <text x="668" y="156" font-size="9.5" font-weight="600" fill="var(--svg-green)">原样透传!</text>

  <!-- TLB hit shortcut straight to PA -->
  <path d="M 222 150 L 580 150 L 580 205 L 590 205" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arrVG)"/>
  <text x="398" y="144" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">TLB 命中快路径（免 4 次内存查表）</text>

  <text x="380" y="284" text-anchor="middle" font-size="11" fill="var(--svg-muted)">提示：VPO 与 PPO 低 12 位完全相同，因此 L1 Cache 可在等 TLB 翻译 PPN 的同时并行用低位发起组索引（VIPT 优化）！</text>
  <text x="380" y="303" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">进程切换时内核将新进程的页表基址写入 CR3 寄存器（并借 PCID/ASID 减少 TLB 全部刷新开销）。</text>
</svg>
```

### TLB 命中率与有效访存时间

除了提供索引指向下一级页表或物理页帧号（`PPN`），每一个 64 位 x86-64 页表项（**PTE**）还紧锣密鼓地塞进了大量支撑操作系统内存管理的硬件控制位：

| 位位置 | 标志名 | 硬件与操作系统语义 |
| --- | --- | --- |
| bit 0 | **`P`（Present）** | 为 `1` 表示页在物理内存中；为 `0` 时访问直接触发缺页故障（Page Fault） |
| bit 1 | **`R/W`（Read/Write）** | 为 `0` 表示只读（代码段、`.rodata` 与 **COW 写时复制**均靠它拦截写入！） |
| bit 2 | **`U/S`（User/Supervisor）** | 为 `0` 仅内核态（Ring 0）可访，严防用户程序偷窥内核页 |
| bit 5 | **`A`（Accessed）** | CPU 每次读写该页自动置 `1`，供内核时钟/LRU 页面置换算法探测热度 |
| bit 6 | **`D`（Dirty）** | CPU 每次**写入**该页自动置 `1`，换出时只有脏页才需写回磁盘 |
| bit 7 | **`PS`（Page Size）** | 在 `PD`/`PDPT` 层置 `1` 可直接映射 **2 MB / 1 GB 大页**，提前终止查表！ |
| bits 51:12 | **`PPN`（物理页帧号）** | 指向下一级页表或最终 4 KB 物理页的 4 KB 对齐基地址 |
| bit 63 | **`NX`（No-Execute）** | 为 `1` 表示禁止从该页取指执行，是第 2 章 **NX/DEP 防护**的硬件根基 |

如果不加缓存，每次访存都要走 4 次页表再读 1 次目标数据，内存开销直接膨胀 **5 倍**！因此 CPU 在 MMU 里内置了一张极小的全相联/组相联高速翻译缓存——**TLB（Translation Lookaside Buffer）**，缓存热点 `VPN → PPN` 映射。

假设 TLB 查表 $t_{\text{tlb}} = 1$ 周期、单次内存/缓存访存 $t_m = 100$ 周期（且最坏情况下 4 级页表均未命中 L1/L2），有效访存时间公式为：

$$
T_{\text{eff}} = h \cdot (t_{\text{tlb}} + t_m) + (1 - h) \cdot (t_{\text{tlb}} + 4 t_m + t_m)
$$

- 当命中率 $h = 0.99$ 时：$T_{\text{eff}} = 0.99 \times 101 + 0.01 \times 501 = \mathbf{105.0}$ 周期。
- 当随机跳页导致 $h = 0.95$ 时：$T_{\text{eff}} = 0.95 \times 101 + 0.05 \times 501 = \mathbf{121.0}$ 周期（性能下滑 15%！）。

这就是为什么数据库（PostgreSQL/Redis）、JVM 和 HPC 计算热衷于开启 **2 MB / 1 GB 大页（Huge Page）**：用更少的 TLB 表项就能覆盖大得多的内存工作集。

## `mmap` 文件映射、按需调页与写时复制（COW）

Unix 用统一的 `mmap()` 系统调用既能映射**磁盘文件**（零用户态 `read` 拷贝，多个进程共享同一组内核 Page Cache 物理页），也能映射**匿名零页**（`MAP_ANONYMOUS`，glibc `malloc` 申请超过 **128 KB** 的大块内存时就走 `mmap`，`free` 时可直接 `munmap` 还给操作系统，绝不滞留堆碎片！）。

两个极富美感的懒惰机制让 Linux 快如闪电：

- **按需调页（Demand Paging）**：`mmap` 返回时，内核**并没有真的分配物理页或读磁盘**，只是在进程 `vm_area_struct` 链表里登记了一段合法范围并把 PTE 留空。只有当程序第一次读写某页时，硬件触发缺页故障，内核才临时分配 1 张 4 KB 物理页（或从磁盘载入）并填好 PTE。
- **写时复制（Copy-on-Write, COW）**：`fork()` 创建子进程时，内核几乎瞬间完成——它只拷贝父进程的页表，把双方的可写数据页 PTE 权限全都悄悄改成**只读（`R--`）**并标上 COW 标志。如果双方只读（比如接着就 `execve`），连 1 字节物理内存都不用拷！直到某一方尝试写入时，触发保护性缺页故障，内核这才分配新物理页、拷贝这 4 KB、恢复可写权限并重执行那条写指令。

## 堆布局与动态内存分配器演化

除了 `mmap` 分配的大块，常规小块 `malloc` 都落在通过 `brk`/`sbrk` 向高地址生长的**堆（Heap）**上。分配器必须在两个彼此冲突的目标之间走钢丝：**高吞吐率**（分配/释放快）与**高内存利用率**（尽量压低峰值占用）。造成内存浪费的碎片分两类：

- **内部碎片（Internal Fragmentation）**：为了满足 **16 字节对齐**或存放块头部/尾部元数据，分给你的块比你请求的 `size` 更大（例如申请 24 B，实际扣掉头尾 16 B + 对齐共占 48 B）。
- **外部碎片（External Fragmentation）**：空闲内存总和明明足够大，但被夹在已分配块之间碎成了许多互不相邻的小洞，导致大块申请失败！

为了对抗外部碎片并实现快速分配与合并，动态分配器经历了四代经典演化：

| 架构 | 空闲块查找方式 | `malloc` 复杂度 | `free` 合并复杂度 | 核心要点 |
| --- | --- | --- | --- | --- |
| **隐式空闲链表** | 线性扫过所有块（含已分配块） | $O(\text{总块数})$ | $O(1)$（带边界标记） | 结构最简，教学与嵌入式首选 |
| **显式双向链表** | 复用空闲块 payload 存 `pred`/`succ` | $O(\text{空闲块数})$ | $O(1)$（LIFO 或按地址） | 跳过已分配块，速度显著跃升 |
| **分离适配（Segregated）** | 按 2 的幂分桶维护多条空闲链表 | 近似 $O(1)$ | $O(1)$ | 接近最佳适配利用率，**ptmalloc / jemalloc 核心** |

衡量分配器抗碎片能力的核心指标是**峰值内存利用率（Peak Memory Utilization）**：设到目前为止历史所有未释放活跃载荷之和的最大值为 $P_{\max}$，当前从内核申请的总堆字节数为 $H$，则利用率定义为：

$$
U = \frac{P_{\max}}{H}
$$

显而易见，越靠近 $1$ 越好。此外，现代 glibc 的 **`ptmalloc2`** 并非只靠单一链表，而是综合运用了多项工业级技巧：

- **分离桶与尺寸类（Size Classes）**：按 2 的幂或细粒度步长（16、32、48…字节）把空闲块分桶挂到不同链表；分配时直接去对应大小桶取第一块（First-fit），既近似 Best-fit 的高利用率，又具备 $O(1)$ 吞吐率。
- **线程本地缓存（`tcache`）**：自 glibc 2.26 起，每个线程默认独占最多 64 个小块缓存桶，常规小对象 `malloc`/`free` **完全无需加任何互斥锁**，极大消除多核锁竞争。
- **延迟合并与大块直走 `mmap`**：小于 128 B 的 fastbin/tcache 块在释放时不立刻合并以换取极速复用；超过 **128 KB**（默认 `M_MMAP_THRESHOLD`）的大块则直接调 `mmap` 映射并在 `free` 时 `munmap` 立即归还内核，避免大块滞留引发剧烈外部碎片。

### 边界标记（Boundary Tag）与四种 $O(1)$ 合并情形

在 16 字节对齐下，任意块大小（`size`）的低 4 位永远是 `0000`！于是我们可以把**最低位（bit 0）复用为 `allocated` 标志（1=已分配，0=空闲）**，不浪费一个额外比特！

每个堆块的首尾各放一个 8 字节的 **Header** 和 **Footer**（内容完全相同：`size | alloc`），这便是 Knuth 发明的**边界标记（Boundary Tag）**。有了 Footer，站在任何一块 `bp` 上想看**上一块**是空是满，只需往回读 `bp - 16` 处的 Footer，瞬间得知前块大小与状态，从而在 **$O(1)$ 常数时间**完成所有四种相邻合并情形：

1. **情形 1（前已分配，后已分配）**：无法合并，直接标为空闲。
2. **情形 2（前已分配，后空闲）**：吞并后块（更新当前块 Header 与合并后总尾 Footer）。
3. **情形 3（前空闲，后已分配）**：被前块吞并（更新前块 Header 与当前块 Footer，指针回移至前块）。
4. **情形 4（前空闲，后空闲）**：前后通吃（更新前块 Header 与后块 Footer，指针回移至前块）。

而在整个堆的开头和结尾，各安插一个永不释放的**序言块（Prologue，16 B 已分配）**与**结尾块（Epilogue，0 B 已分配）**作为哨兵——从此合并代码里再也不用写任何 `if (is_first_block)` 边界特判！

```svg
<!-- caption: 图 7-2：带边界标记（Header/Footer）的堆块结构、低位复用编码及 free() 时的四种 O(1) 合并情形 -->
<svg viewBox="0 0 760 310" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="744" height="294" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">边界标记（Boundary Tag）堆块布局与四种 O(1) 相邻合并情形</text>

  <!-- Top: Single Block Layout + Heap Sentinels -->
  <text x="40" y="57" font-size="12" font-weight="600" fill="var(--svg-ink)">1. 堆骨架与单块布局（Header/Footer 各 8B，总大小 16B 对齐，低位 bit 0 存 alloc 标志）</text>

  <rect x="40" y="66" width="52" height="44" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="66" y="85" text-anchor="middle" font-size="10" fill="var(--svg-muted)">对齐垫</text>
  <text x="66" y="100" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">8B</text>

  <rect x="96" y="66" width="76" height="44" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="134" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-rose)">序言块</text>
  <text x="134" y="100" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">16 | 1 (哨兵)</text>

  <rect x="180" y="66" width="84" height="44" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="222" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">Header</text>
  <text x="222" y="100" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-ink)">size | a (8B)</text>

  <rect x="264" y="66" width="222" height="44" rx="0" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="375" y="85" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-green)">Payload 有效载荷（+ 对齐填充）</text>
  <text x="375" y="100" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">bp 指向此处（保证 16 字节对齐！）</text>

  <rect x="486" y="66" width="84" height="44" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="528" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">Footer</text>
  <text x="528" y="100" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-ink)">size | a (8B)</text>

  <rect x="578" y="66" width="70" height="44" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-dasharray="3 2"/>
  <text x="613" y="92" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">后续块...</text>

  <rect x="654" y="66" width="74" height="44" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="691" y="85" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-rose)">结尾块</text>
  <text x="691" y="100" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">0 | 1 (哨兵)</text>

  <!-- Bottom: 4 Coalesce Cases (2x2 grid) -->
  <text x="40" y="136" font-size="12" font-weight="600" fill="var(--svg-ink)">2. free(bp) 释放当前块时的四种即时合并情形（A=已分配，F=空闲）</text>

  <!-- Case 1 -->
  <rect x="40" y="148" width="332" height="64" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="54" y="166" font-size="11" font-weight="600" fill="var(--svg-ink)">情形 1：前 A、后 A（直接标空，不合并）</text>
  <rect x="54" y="175" width="90" height="26" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="99" y="192" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">前块 A</text>
  <rect x="148" y="175" width="104" height="26" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="200" y="192" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">当前块 → F</text>
  <rect x="256" y="175" width="100" height="26" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="306" y="192" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">后块 A</text>

  <!-- Case 2 -->
  <rect x="388" y="148" width="340" height="64" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="402" y="166" font-size="11" font-weight="600" fill="var(--svg-ink)">情形 2：前 A、后 F（合并当前 + 后块）</text>
  <rect x="402" y="175" width="90" height="26" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="447" y="192" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">前块 A</text>
  <rect x="496" y="175" width="218" height="26" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="605" y="192" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">新空闲块 = 当前 + 后块 (F)</text>

  <!-- Case 3 -->
  <rect x="40" y="222" width="332" height="64" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="54" y="240" font-size="11" font-weight="600" fill="var(--svg-ink)">情形 3：前 F、后 A（合并前块 + 当前，bp 前移）</text>
  <rect x="54" y="249" width="198" height="26" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="153" y="266" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">新空闲块 = 前块 + 当前 (F)</text>
  <rect x="256" y="249" width="100" height="26" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="306" y="266" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">后块 A</text>

  <!-- Case 4 -->
  <rect x="388" y="222" width="340" height="64" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="402" y="240" font-size="11" font-weight="600" fill="var(--svg-ink)">情形 4：前 F、后 F（三块合一，bp 前移）</text>
  <rect x="402" y="249" width="312" height="26" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="558" y="266" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-teal)">新空闲块 = 前块 + 当前 + 后块 (F)</text>
</svg>
```

> [!TIP]
> 现代工业级分配器（如 `jemalloc`/`ptmalloc`）还能进一步省掉**已分配块**的 Footer！做法是把当前块的“上一块是否空闲”标志（`prev_alloc`）借存在当前块 Header 的 bit 1 里——因为反正只有空闲块才需要从 Footer 反查大小做合并！每个已分配小块瞬间省下 8 字节元数据。

## 完整可运行 C 示例：迷你 `malloc` / `free` / `realloc`

下面是一份零外部依赖、可直接编译运行的完整 C 迷你动态分配器（使用 4096 B 静态模拟堆，16 字节对齐，Header/Footer 边界标记，First-fit 放置策略，块分割，四情况即时合并，支持 `mini_realloc` 与一致性检查器 `mm_checkheap`）：

```c
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define HEAP_SIZE 4096U
#define WSIZE     8U     /* Header / Footer 字长：8 字节 */
#define DSIZE     16U    /* 对齐粒度：16 字节 */

static _Alignas(16) uint8_t g_heap[HEAP_SIZE];
static uint8_t *g_heap_listp = NULL;

/* 位打包与块导航宏 */
#define PACK(size, alloc) ((size_t)(size) | (size_t)(alloc))
#define GET(p)            (*(const uint64_t *)(p))
#define PUT(p, val)       (*(uint64_t *)(p) = (uint64_t)(val))
#define GET_SIZE(p)       ((size_t)(GET(p) & ~(uint64_t)0xFU))
#define GET_ALLOC(p)      ((int)(GET(p) & (uint64_t)0x1U))

#define HDRP(bp)          ((uint8_t *)(bp) - WSIZE)
#define FTRP(bp)          ((uint8_t *)(bp) + GET_SIZE(HDRP(bp)) - DSIZE)
#define NEXT_BLKP(bp)     ((uint8_t *)(bp) + GET_SIZE((uint8_t *)(bp) - WSIZE))
#define PREV_BLKP(bp)     ((uint8_t *)(bp) - GET_SIZE((uint8_t *)(bp) - DSIZE))

static void mini_init(void) {
    PUT(g_heap, 0);                                /* 8B 对齐填充 */
    PUT(g_heap + WSIZE,     PACK(DSIZE, 1));       /* 序言块 Header（offset 8） */
    PUT(g_heap + 2 * WSIZE, PACK(DSIZE, 1));       /* 序言块 Footer（offset 16） */
    size_t init_free = HEAP_SIZE - 4 * WSIZE;      /* 4064B（16 的整数倍） */
    PUT(g_heap + 3 * WSIZE, PACK(init_free, 0));   /* 初始大空闲块 Header（offset 24） */
    PUT(g_heap + 3 * WSIZE + init_free - WSIZE, PACK(init_free, 0));
    PUT(g_heap + HEAP_SIZE - WSIZE, PACK(0, 1));   /* 结尾块 Header（offset 4088） */
    g_heap_listp = g_heap + 2 * WSIZE;             /* 指向序言块 payload（offset 16） */
}

static size_t adjust_size(size_t size) {
    if (size <= DSIZE) return 2 * DSIZE;           /* 最小块 32B：8 头 + 16 载 + 8 尾 */
    return DSIZE * ((size + DSIZE + (DSIZE - 1)) / DSIZE);
}

static void *coalesce(void *bp) {
    int prev_alloc = GET_ALLOC(FTRP(PREV_BLKP(bp)));
    int next_alloc = GET_ALLOC(HDRP(NEXT_BLKP(bp)));
    size_t size = GET_SIZE(HDRP(bp));

    if (prev_alloc && next_alloc) {                /* 情形 1：前后均忙 */
        return bp;
    } else if (prev_alloc && !next_alloc) {        /* 情形 2：合并后块 */
        size += GET_SIZE(HDRP(NEXT_BLKP(bp)));
        PUT(HDRP(bp), PACK(size, 0));
        PUT(FTRP(bp), PACK(size, 0));
    } else if (!prev_alloc && next_alloc) {        /* 情形 3：合并前块 */
        size += GET_SIZE(HDRP(PREV_BLKP(bp)));
        PUT(FTRP(bp), PACK(size, 0));
        PUT(HDRP(PREV_BLKP(bp)), PACK(size, 0));
        bp = PREV_BLKP(bp);
    } else {                                       /* 情形 4：三块合一 */
        size += GET_SIZE(HDRP(PREV_BLKP(bp))) + GET_SIZE(HDRP(NEXT_BLKP(bp)));
        PUT(HDRP(PREV_BLKP(bp)), PACK(size, 0));
        PUT(FTRP(NEXT_BLKP(bp)), PACK(size, 0));
        bp = PREV_BLKP(bp);
    }
    return bp;
}

static void place(void *bp, size_t asize) {
    size_t csize = GET_SIZE(HDRP(bp));
    if ((csize - asize) >= 2 * DSIZE) {            /* 剩余 >= 32B 才分裂 */
        PUT(HDRP(bp), PACK(asize, 1));
        PUT(FTRP(bp), PACK(asize, 1));
        void *nbp = NEXT_BLKP(bp);
        PUT(HDRP(nbp), PACK(csize - asize, 0));
        PUT(FTRP(nbp), PACK(csize - asize, 0));
    } else {
        PUT(HDRP(bp), PACK(csize, 1));
        PUT(FTRP(bp), PACK(csize, 1));
    }
}

static void *mini_malloc(size_t size) {
    if (size == 0) return NULL;
    size_t asize = adjust_size(size);
    /* First-fit 首次适配查找 */
    for (uint8_t *bp = g_heap_listp; GET_SIZE(HDRP(bp)) > 0; bp = NEXT_BLKP(bp)) {
        if (!GET_ALLOC(HDRP(bp)) && asize <= GET_SIZE(HDRP(bp))) {
            place(bp, asize);
            return bp;
        }
    }
    return NULL; /* 模拟堆耗尽（真实分配器会调 sbrk/mmap 扩堆） */
}

static void mini_free(void *bp) {
    if (bp == NULL) return;
    size_t size = GET_SIZE(HDRP(bp));
    PUT(HDRP(bp), PACK(size, 0));
    PUT(FTRP(bp), PACK(size, 0));
    (void)coalesce(bp);
}

static void *mini_realloc(void *ptr, size_t size) {
    if (ptr == NULL) return mini_malloc(size);
    if (size == 0) { mini_free(ptr); return NULL; }

    size_t old_size = GET_SIZE(HDRP(ptr));
    size_t asize = adjust_size(size);
    if (asize <= old_size) return ptr;             /* 缩小/不变直接复用 */

    /* 尝试原地向后合并相邻空闲块 */
    void *next = NEXT_BLKP(ptr);
    if (!GET_ALLOC(HDRP(next)) && old_size + GET_SIZE(HDRP(next)) >= asize) {
        size_t total = old_size + GET_SIZE(HDRP(next));
        PUT(HDRP(ptr), PACK(total, 1));
        PUT(FTRP(ptr), PACK(total, 1));
        return ptr;
    }

    /* 兜底：分配新块 → 拷贝有效载荷 → 释放旧块 */
    void *newp = mini_malloc(size);
    if (newp == NULL) return NULL;
    size_t copy_len = old_size - DSIZE;
    if (size < copy_len) copy_len = size;
    memcpy(newp, ptr, copy_len);
    mini_free(ptr);
    return newp;
}

static void mm_dump(const char *tag) {
    printf("%-14s:", tag);
    int prev_free = 0;
    for (uint8_t *bp = g_heap_listp; GET_SIZE(HDRP(bp)) > 0; bp = NEXT_BLKP(bp)) {
        size_t off = (size_t)(bp - g_heap);
        size_t sz = GET_SIZE(HDRP(bp));
        int alloc = GET_ALLOC(HDRP(bp));
        if (((uintptr_t)bp & 0xFU) != 0) printf(" [ALIGN-ERR]");
        if (GET(HDRP(bp)) != GET(FTRP(bp))) printf(" [TAG-ERR]");
        if (!alloc && prev_free) printf(" [COALESCE-ERR]");
        prev_free = !alloc;
        printf(" [off=%zu sz=%zu %c]", off, sz, alloc ? 'A' : 'F');
    }
    printf("\n");
}

int main(void) {
    mini_init();
    mm_dump("init");

    void *p1 = mini_malloc(24);
    void *p2 = mini_malloc(40);
    void *p3 = mini_malloc(100);
    mm_dump("after 3 alloc");

    mini_free(p2);
    mm_dump("free p2");

    mini_free(p3);
    mm_dump("free p3");

    void *p4 = mini_malloc(64);
    mm_dump("alloc p4(64)");

    mini_free(p1);
    mm_dump("free p1");

    mini_free(p4);
    mm_dump("free p4");

    /* realloc 原地验证 */
    char *s = mini_malloc(16);
    strcpy(s, "HelloVM");
    s = mini_realloc(s, 80);
    printf("realloc str   : %s (off=%zu)\n", s, (size_t)((uint8_t *)s - g_heap));
    mini_free(s);
    mm_dump("final");
    return 0;
}
```

预期输出（每一块偏移均为 16 的倍数，`mm_dump` 实时校验了对齐、头尾一致性和无相邻空闲块三大不变量）：

```text
init          : [off=16 sz=16 A] [off=32 sz=4064 F]
after 3 alloc : [off=16 sz=16 A] [off=32 sz=48 A] [off=80 sz=64 A] [off=144 sz=128 A] [off=272 sz=3824 F]
free p2       : [off=16 sz=16 A] [off=32 sz=48 A] [off=80 sz=64 F] [off=144 sz=128 A] [off=272 sz=3824 F]
free p3       : [off=16 sz=16 A] [off=32 sz=48 A] [off=80 sz=4016 F]
alloc p4(64)  : [off=16 sz=16 A] [off=32 sz=48 A] [off=80 sz=80 A] [off=160 sz=3936 F]
free p1       : [off=16 sz=16 A] [off=32 sz=48 F] [off=80 sz=80 A] [off=160 sz=3936 F]
free p4       : [off=16 sz=16 A] [off=32 sz=4064 F]
realloc str   : HelloVM (off=32)
final         : [off=16 sz=16 A] [off=32 sz=4064 F]
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `free(p)` 崩溃或后续 `malloc` 返回错乱地址 | 缓冲区越界**踩坏了下一个块的 Header** 或发生 Double Free | 开启 **AddressSanitizer（`-fsanitize=address`）** 或 Valgrind 立即定位越界点 |
| `p = realloc(p, big_size);` 失败导致原内存永久泄漏 | `realloc` 失败返回 `NULL` 但**原块并未释放**，直接覆盖 `p` 丢了旧指针 | 始终先存临时指针 `void *tmp = realloc(p, n); if (tmp) p = tmp;` |
| 忘记给最小块留足 32 字节（或未对齐到 16 B） | 切分出的残块塞不下 Header+Payload+Footer，或 SSE 指令崩掉 | 分割条件严格检查 `csize - asize >= 2 * DSIZE`；对齐检查 `((uintptr_t)bp & 15) == 0` |
| 进程 RSS 居高不下但业务里明明全 `free` 了 | 小块分散产生**外部碎片**导致顶块无法收缩回吐内核 | 使用分离适配/内存池（Slab/Arena）；定期用 `malloc_trim(0)` 观察 |
| 高并发多线程下用全局单锁 `malloc` 扩展性惨不忍睹 | 所有线程争抢同一个堆锁 | 现代分配器（glibc `ptmalloc` arenas、`jemalloc`/`tcmalloc`）使用线程本地缓存（tcache） |

## 本章小结

本章从硬件页表一路写到了用户态字节分配器：x86-64 用 `9+9+9+9+12` 四级页表以极低内存代价支撑 48 位稀疏地址空间，靠 TLB 快路径把翻译成本摊平到近似 1 周期；`mmap` 按需调页与 COW 写时复制把磁盘映射与 `fork` 做到极致懒惰；而在堆内存管理上，通过 16 字节对齐复用低位标志与 Header/Footer 边界标记，我们仅用一百多行纯 C 代码就亲手造出了具备块分割、四情况 $O(1)$ 合并、原地 `realloc` 和不变量自检能力的迷你 `malloc`！

至此，计算机单机内部的计算、存储、进程与内存管理已全部打通。全系列最后一章，我们将走向系统边界之外——**Unix 三层文件描述符表、健壮 I/O（RIO）、高并发 `epoll` LT/ET 底层原理、POSIX 线程同步/死锁破除，并实现迷你线程池与非阻塞状态机架构**！

## 动手练习与思考题

**练习 1**：在 x86-64 四级页表（4 KB 页）下，给定虚拟地址 `0x0000_0000_0040_1A2B`，请将其拆解出 `PML4`、`PDPT`、`PD`、`PT` 四个 9 位表项索引（十进制）以及 12 位页内偏移 `VPO`（十六进制）。

<details>
<summary>参考答案与解题思路</summary>

将 `0x401A2B` 展开成二进制低 24 位：`0100 0000 0001 1010 0010 1011`：
- `VPO`（低 12 位 `[11:0]`）：`1010 0010 1011` = **`0xA2B`**。
- `PT`（`[20:12]`）：`000000001` = **`1`**。
- `PD`（`[29:21]`）：`000000010` = **`2`**。
- `PDPT`（`[38:30]`）：**`0`**。
- `PML4`（`[47:39]`）：**`0`**。

</details>

**练习 2**：某动态分配器采用本章的布局（Header 8B + Footer 8B，16 字节对齐，最小块 32B）。请计算用户分别调用 `mini_malloc(1)`、`mini_malloc(16)`、`mini_malloc(17)`、`mini_malloc(40)` 时，各自实际分配的块总字节数以及产生的**内部碎片字节数**（含 16B 头尾元数据开销）。

<details>
<summary>参考答案与解题思路</summary>

公式 `asize = (sz <= 16) ? 32 : 16 * floor((sz + 31) / 16)`：
- `sz = 1`：`asize = 32` B，内部碎片（相对请求大小）$= 32 - 1 = \mathbf{31\text{ B}}$（其中 16B 头尾 + 15B 最小对齐填充）。
- `sz = 16`：`asize = 32` B，内部碎片 $= 32 - 16 = \mathbf{16\text{ B}}$（仅头尾元数据）。
- `sz = 17`：`16 * floor(48 / 16) = 48` B，内部碎片 $= 48 - 17 = \mathbf{31\text{ B}}$。
- `sz = 40`：`16 * floor(71 / 16) = 64` B，内部碎片 $= 64 - 40 = \mathbf{24\text{ B}}$。

</details>

**练习 3**：为什么本章 `mini_init()` 要专门在堆头放置一个 16 字节已分配的**序言块**、并在堆尾放置一个 0 字节已分配的**结尾块**？如果不放它们，`coalesce()` 会出什么 Bug？

<details>
<summary>参考答案与解题思路</summary>

它们扮演**哨兵（Sentinel）**角色：
- **没有序言块**：当释放堆里**第一个有效块**时，`coalesce()` 调用 `PREV_BLKP(bp)` 会读到 `g_heap` 之前未知的野内存并误判前块为空闲，直接导致越界读与内存损坏。有了永远标为已分配（`alloc=1`）的序言块，前块判定恒为忙。
- **没有结尾块**：当释放堆里**最后一个有效块**时，`NEXT_BLKP(bp)` 会越出堆末尾；且遍历 `GET_SIZE(HDRP(bp)) > 0` 必须依靠结尾块的 `size == 0` 作为终止条件。

</details>

**练习 4**：假设把本章的隐式空闲链表升级为**显式双向空闲链表**，需要给每个空闲块额外保存 `pred` 和 `succ` 两个 8 字节指针。请问：
1. 这会不会增大**已分配块**的体积？最小块大小需要怎么调整？
2. 若在 `free()` 时选择把新合并的空闲块插入链表头部（LIFO 策略）还是按地址有序插入，各有什么利弊？

<details>
<summary>参考答案与解题思路</summary>

1. **完全不会增大已分配块体积！** 因为 `pred` 和 `succ` 只存在于**空闲块**中，直接复用了原本空置的 `Payload` 区域（一分配出去就归用户覆盖使用）。同时最小块需要容纳 `8B Header + 8B pred + 8B succ + 8B Footer = 32 B`，恰好**与本章 32 B 最小块大小无缝兼容**！
2. 策略对比：
   - **LIFO（头插）**：释放插入是严格 $O(1)$，吞吐率极高，但内存碎片略高于地址序；
   - **地址有序**：搭配 First-fit 时表现接近 Best-fit，**外部碎片更低**，但释放时需 $O(\text{空闲块数})$ 遍历寻找插入位置，降低吞吐率。工业界常用分离适配（Segregated Fits）兼得二者优势。

</details>
