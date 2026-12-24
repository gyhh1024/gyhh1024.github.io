---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 7
series_title: 计算机系统原理
tags: [虚拟内存, 页表, malloc]
title: 计算机系统原理 07 · 虚拟内存地址翻译与手写动态分配器
summary: 用程序员视角理解虚拟内存、页表/TLB、COW/mmap 与手写 malloc：会读 /proc/self/maps 和 strace 排查缺页、泄漏与 OOM，能写带边界标记和合并的迷你分配器，答清页表/碎片面试题。
---

## 本章目标与前置知识

在第 6 章里我们说过，操作系统给每个进程织造了一张“独占整片连续内存”的美丽幻觉；而程序员在 C 代码里每次顺手写下的 `malloc(100)`，背后则是一套精巧到字节级的堆空间切片与合并算法。这一章我们将把**硬件/内核层的虚拟内存**与**用户态运行时的动态分配器**彻底打通。

学完本章后，你应当能够：

- 说清虚拟内存作为**缓存、内存管理、内存保护**三大工具的本质作用，并能读懂 `/proc/self/maps` 里的典型映射。
- 拆解 x86-64 虚拟地址、解释四级页表与 TLB；能估算 TLB 命中率变化对有效访存的影响，知道大页为什么有用。
- 解释 `mmap` 按需调页与 `fork` 写时复制（COW），能排查“`malloc` 成功但首次写入时缺页/OOM”的现象。
- 区分内部碎片与外部碎片；能讲清隐式链表、边界标记、显式双向链表、分离适配的取舍。
- 亲手写出并验证一个 16 字节对齐、边界标记、四情况 `O(1)` 合并、支持 `realloc` 与一致性检查的迷你 C 分配器；能用 ASan/Valgrind 查越界与泄漏。
- 面试能答：页表为什么分级、TLB 与 COW、`malloc`/`free` 原理、`malloc` 与 `mmap` 的分界、碎片与 `realloc` 的坑。

**前置知识**：第 1 章位掩码与对齐、第 2 章指针与 16 字节对齐、第 5 章 Cache 组相联与局部性、第 6 章故障类异常（Page Fault）。本章把页表容量推导、TLB 公式和块大小计算放进折叠块，主流程保留结论、代码和排错动作。

## 程序员视角：这章用在哪

“虚拟内存”听起来像内核课的内容，但它解释了你在线上遇到的很多怪现象：`malloc(1GB)` 返回成功，程序刚启动时 RSS 却很小；真正开始写入每一页时，RSS 才涨上去，甚至被 cgroup 的 OOM killer 干掉。Redis 执行 `BGSAVE`/`AOF rewrite` 时会 `fork` 子进程，父子共享只读页；父进程继续写入时触发 COW，内存可能短时间翻倍，这就是“快照时内存暴涨”的根因之一。JVM、Go runtime、PostgreSQL、Nginx 都各自管理内存，但“按需调页、COW、页表、TLB、碎片”这套底层规律是共通的。

在客户端、图形、音视频和嵌入式里，`mmap` 大文件、内存池/对象池、arena、对齐分配、避免频繁 `malloc`/`free` 是常见优化。音视频帧缓冲、图形纹理、解码器输出往往需要大块、对齐、可复用的内存；多线程下每个线程各自 `malloc` 会让 glibc 创建多个 arena，RSS 居高不下。你不需要自己写一个生产级 `malloc`，但需要知道 `malloc` 的行为边界、如何观察、如何换用更合适的分配器（如 `jemalloc`/`tcmalloc`）以及怎么查越界和泄漏。

面试与排错同样高频：虚拟内存的三大作用、四级页表怎么省内存、TLB 是什么、COW 怎么工作、`malloc` 和 `mmap` 的关系、内部/外部碎片、`free` 后为什么 RSS 不降、`realloc` 失败为什么泄漏、`realloc(p, 0)` 能不能用。至于页表项的位级布局、单级页表 1 GB 的算术、TLB 公式推导、`adjust_size` 的代数，可以先看结论和折叠块；真正要调优大页、TLB 或分配器时再深入。

- **后端与数据库**：大内存缓存、连接缓冲、快照 `fork`+COW、容器内存限制与 OOM；排查 `VmRSS`、`VmSize`、`VmSwap`。开源参考：glibc `ptmalloc2`（tcache/arena/bins）、jemalloc/tcmalloc、Linux `mmap`/`madvise`/透明大页、ASan/Valgrind。
- **Java/Go/Node 运行时**：托管堆的 GC、arena、对象池；底层仍会遇到页错误、TLB、RSS 与分配器锁竞争；不要直接套用 glibc 的细节，要看你用的运行时。
- **客户端/图形/音视频/嵌入式**：`mmap` 大文件、零拷贝、帧缓冲对齐、对象池、固定大小内存池；减少碎片和分配延迟。
- **可以先跳过**：页表项每个保留位的含义、TLB 组相联细节、内核 `vm_area_struct` 源码、单级页表完整算术；先学会“看映射、看缺页、看 RSS、查越界”。
- **面试关联**：虚拟内存作用、多级页表、TLB、COW、`mmap` vs `read`、碎片、`malloc` 实现、`realloc` 的坑。

## 虚拟内存的三大核心作用

现代操作系统为每个进程提供独立的**虚拟地址空间（Virtual Address Space）**，并通过 CPU 内的 **MMU（内存管理单元）** 按**页（Page，通常 4 KB = 4096 B）**为粒度动态翻译成物理内存地址（PA）。这一层间接抽象同时解决了三大难题：

1. **高效的 DRAM 缓存**：磁盘是几 TB 的慢速后备存储，物理内存 DRAM 充当活跃虚拟页的高速缓存（未命中时触发**缺页故障 Page Fault**，内核把页换入物理内存后重执行原指令）。
2. **极简的内存管理与共享**：每个进程的代码段都能自由地“以为”自己住在相同的虚拟地址布局里；多个进程通过让各自的页表项指向**同一组物理页帧**，即可零拷贝共享 `libc.so` 代码段。
3. **硬件级内存保护**：每个页表项（PTE）都内嵌权限位：`R/W`（只读/可写）、`U/S`（用户态可访/仅内核）、`NX`（No-Execute 不可执行）。一旦用户程序试图写 `.rodata` 或跳到栈上执行代码，MMU 立刻在硬件层面拦截并触发 `SIGSEGV`。

对程序员来说，还要建立一个重要认知：**缺页（Page Fault）不是错误，而是正常机制**。第一次写匿名页、`fork` 后写 COW 页、第一次读文件映射页，都会触发缺页并由内核补上一张物理页；只有当地址非法、权限不符或无法换入时，才会升级成 `SIGSEGV` 或 `SIGBUS`。所以 `malloc` 成功只代表“虚拟地址范围留好了”，不代表“物理页已经给你了”；RSS 的增长往往发生在第一次触碰每一页时。

## x86-64 四级页表翻译与 TLB 加速

为了避免单级平坦页表的惊人浪费，x86-64 采用**四级页表（4-Level Paging）**：**`PML4 → PDPT → PD → PT`**。每一级页表恰好占满一个 **4 KB 物理页**，每项 PTE 占 **8 字节**，所以每张页表正好容纳 512 项——正好消耗 **9 位索引**。于是 48 位虚拟地址被切分：

$$
48 = 9 + 9 + 9 + 9 + 12
$$

四个 9 位分别是 PML4、PDPT、PD、PT 的索引，最后 12 位是 4 KB 页内偏移（VPO/PPO）。对于只用到了 1 页代码的极简稀疏进程，四级页表只需沿途分配 4 张表（`4 × 4 KB = 16 KB`），其余所有空目录项直接标为 `Present = 0`；而如果为 512 GB 地址空间建单级平坦页表，光页表就要 1 GB。具体算术放进折叠块，先记住结论：**多级页表用“按需分配中间层”换掉了“为整个地址空间预留表项”的浪费**。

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

除了提供索引指向下一级页表或物理页帧号（`PPN`），每一个 64 位 x86-64 页表项（**PTE**）还塞进了大量支撑操作系统内存管理的硬件控制位：

| 位位置 | 标志名 | 硬件与操作系统语义 |
| --- | --- | --- |
| bit 0 | **`P`（Present）** | 为 `1` 表示页在物理内存中；为 `0` 时访问直接触发缺页故障（Page Fault） |
| bit 1 | **`R/W`（Read/Write）** | 为 `0` 表示只读（代码段、`.rodata` 与 **COW 写时复制**均靠它拦截写入） |
| bit 2 | **`U/S`（User/Supervisor）** | 为 `0` 仅内核态（Ring 0）可访，严防用户程序偷窥内核页 |
| bit 5 | **`A`（Accessed）** | CPU 每次读写该页自动置 `1`，供内核时钟/LRU 页面置换算法探测热度 |
| bit 6 | **`D`（Dirty）** | CPU 每次**写入**该页自动置 `1`，换出时只有脏页才需写回磁盘 |
| bit 7 | **`PS`（Page Size）** | 在 `PD`/`PDPT` 层置 `1` 可直接映射 **2 MB / 1 GB 大页**，提前终止查表 |
| bits 51:12 | **`PPN`（物理页帧号）** | 指向下一级页表或最终 4 KB 物理页的 4 KB 对齐基地址 |
| bit 63 | **`NX`（No-Execute）** | 为 `1` 表示禁止从该页取指执行，是第 2 章 **NX/DEP 防护**的硬件根基 |

如果不加缓存，每次访存都要走 4 次页表再读 1 次目标数据，内存开销直接膨胀 **5 倍**。因此 CPU 在 MMU 里内置了一张极小的全相联/组相联高速翻译缓存——**TLB（Translation Lookaside Buffer）**，缓存热点 `VPN → PPN` 映射。TLB 命中时大约 1 个周期就能拿到物理页帧号，跳过四次查表；TLB 未命中时，硬件或内核才沿页表逐级遍历。

假设 TLB 查表 1 周期、单次内存/缓存访存 100 周期（且最坏情况下 4 级页表均未命中 L1/L2），则有效访存时间会随命中率下降而上升：命中率 99% 时约 105 周期；随机跳页导致命中率降到 95% 时约 121 周期，性能下滑约 15%。这就是为什么数据库（PostgreSQL/Redis）、JVM 和 HPC 计算热衷于开启 **2 MB / 1 GB 大页（Huge Page）**：用更少的 TLB 表项就能覆盖大得多的内存工作集。实际 TLB 命中率、多级 TLB、页表项在 Cache 中的命中都会影响数字，别把 105/121 当作实测值。

> [!NOTE]
> 经典 x86-64 是 4 级页表、48 位虚拟地址；部分较新 CPU 与内核启用 5 级分页（LA57），虚拟地址扩展到 57 位。无论几级，思路相同：每级 9 位（或更高版本的一部分）、页内偏移 12 位、高位符号扩展。写代码时不要硬编码 48 位或 4 级；调试/讲原理时用 4 级、4 KB 页最清楚。

<details>
<summary>数学推导（可选看）：单级页表为什么浪费 1 GB，四级页表为什么只用 16 KB</summary>

**1. 单级平坦页表的账**

48 位虚拟地址可寻址：

$$
2^{48}\text{ B} = 256\text{ TiB}
$$

假设只覆盖 512 GB（`512 GiB = 2^39 B`）的地址空间、页大小 4 KB（`2^12 B`）、每项 8 B：

$$
\text{entries} = \frac{2^{39}}{2^{12}} = 2^{27}
$$

$$
\text{table size} = 2^{27} \times 8\text{ B} = 2^{30}\text{ B} = 1\text{ GiB}
$$

也就是说，为了给一个可能只用了几 MB 的进程提供页表，单级方案就要先占 1 GiB 连续物理内存，显然不可行。

**2. 四级页表的切分**

每级页表占 4 KB，每项 8 B，所以每级表项数为：

$$
\frac{4096}{8} = 512 = 2^9
$$

每级索引占 9 位，四级共 36 位，加上页内偏移 12 位：

$$
48 = 9 + 9 + 9 + 9 + 12
$$

高 16 位不参与翻译，要求是低 48 位的符号扩展（规范地址 canonical address）；用户态低半区高位为 0，内核态高半区高位为 1。

**3. 稀疏进程的账**

如果进程只映射 1 个 4 KB 页，四级页表只需要：

- 1 张 PML4、1 张 PDPT、1 张 PD、1 张 PT，共 4 张表；
- 每张 4 KB，共 16 KB；
- 其余目录项 `Present = 0`，不分配下级表。

因此从“单级 1 GiB”变成“按需 16 KB”，省下了数万倍。代价是每次 TLB 未命中要走 4 次页表遍历、每次多访问内存；所以硬件用 TLB 缓存热点翻译，操作系统用大页减少 TLB 覆盖一个工作集所需的表项数。

**4. 大页的覆盖能力**

一个 2 MB 大页覆盖 `2 MB / 4 KB = 512` 个 4 KB 页；一个 1 GB 大页覆盖 `1 GB / 2 MB = 512` 个 2 MB 页。同样的 TLB 表项数，用大页可以覆盖 512 倍的内存范围，从而降低大工作集下的 TLB 缺失。代价是内部碎片（小对象用大页浪费）和分配/回收的策略差异；透明大页（THP）由内核自动合并，显式大页需要预留 `hugetlbfs` 页池，生产上要结合工作集和延迟目标评估。

</details>

<details>
<summary>数学推导（可选看）：TLB 有效访存时间与命中率</summary>

设 TLB 查表时间为 `t_tlb`、一次内存/缓存访存为 `t_m`、TLB 命中率为 `h`。TLB 命中时，一次访问 = TLB 查表 + 访问数据；TLB 未命中时，最坏要读 4 级页表（4 次访存）再读目标数据：

$$
T_{\text{eff}} = h \cdot (t_{\text{tlb}} + t_m) + (1 - h) \cdot (t_{\text{tlb}} + 4 t_m + t_m)
$$

取 `t_tlb = 1`、`t_m = 100`：

- `h = 0.99`：$T_{\text{eff}} = 0.99 \times 101 + 0.01 \times 501 = 105.0$ 周期。
- `h = 0.95`：$T_{\text{eff}} = 0.95 \times 101 + 0.05 \times 501 = 121.0$ 周期。

命中率只掉了 4 个百分点，有效访存时间却上升约 15%。实际 CPU 的页表项可能在 L1/L2 中命中、TLB 可能是多级结构、页表遍历也可能有缓存，所以这个模型只用于理解量级：**TLB 未命中的代价远大于 TLB 本身查表的代价**。

**大页的收益**可以用“覆盖工作集所需的 TLB 表项数”来估算。若 TLB 有 `N` 个表项，4 KB 页最多覆盖 `N × 4 KB`，2 MB 页最多覆盖 `N × 2 MB`；当工作集远超 `N × 4 KB` 时，4 KB 页会频繁 TLB 缺失，而 2 MB 页可能直接装下工作集。是否值得开启大页，取决于工作集大小、随机访问程度、内存浪费容忍度和内核支持情况，不能一概而论。

</details>

## `mmap` 文件映射、按需调页与写时复制（COW）

Unix 用统一的 `mmap()` 系统调用既能映射**磁盘文件**（零用户态 `read` 拷贝，多个进程共享同一组内核 Page Cache 物理页），也能映射**匿名零页**（`MAP_ANONYMOUS`，glibc `malloc` 申请超过 **128 KB** 的大块内存时通常走 `mmap`，`free` 时可直接 `munmap` 还给操作系统，绝不滞留堆碎片）。128 KB 是 glibc 的默认阈值，会随分配/释放行为动态调整，可用 `mallopt(M_MMAP_THRESHOLD, ...)` 影响；其他分配器（jemalloc/tcmalloc）策略不同，不要把它当成 C 标准行为。

两个极富美感的懒惰机制让 Linux 快如闪电：

- **按需调页（Demand Paging）**：`mmap` 返回时，内核**并没有真的分配物理页或读磁盘**，只是在进程 `vm_area_struct` 链表里登记了一段合法范围并把 PTE 留空（或指向零页）。只有当程序第一次读写某页时，硬件触发缺页故障，内核才临时分配 1 张 4 KB 物理页（或从磁盘载入）并填好 PTE。
- **写时复制（Copy-on-Write, COW）**：`fork()` 创建子进程时，内核几乎瞬间完成——它只拷贝父进程的页表，把双方的可写数据页 PTE 权限全都悄悄改成**只读**并标上 COW 标志。如果双方只读（比如接着就 `execve`），连 1 字节物理内存都不用拷；直到某一方尝试写入时，触发保护性缺页故障，内核这才分配新物理页、拷贝这 4 KB、恢复可写权限并重执行那条写指令。

**这对排错意味着什么**：

- `malloc` 返回成功不代表物理内存已经到位；`RSS` 在首次触碰每页时才增长。看到一个进程 `VmSize` 很大、`VmRSS` 很小，通常是“预留了虚拟地址但还没用”，不一定是内存泄漏。
- `fork` 之后的 COW 会让父子共享物理页；父进程写一块，才复制一块。因此 Redis 的 `BGSAVE` 期间父进程写入量越大，COW 复制越多，内存峰值可能接近翻倍；容器内存 limit 设得太紧会触发 OOM killer。
- 文件映射的读写最终由内核回写；`msync` 可以主动刷，但正常退出/`munmap` 也会处理脏页。不要用 `mmap` 去“绕过”文件一致性协议，写入可见性和持久性仍要按文件系统和业务要求设计。

## 堆布局与动态内存分配器演化

除了 `mmap` 分配的大块，常规小块 `malloc` 都落在通过 `brk`/`sbrk` 向高地址生长的**堆（Heap）**上。分配器必须在两个彼此冲突的目标之间走钢丝：**高吞吐率**（分配/释放快）与**高内存利用率**（尽量压低峰值占用）。造成内存浪费的碎片分两类：

- **内部碎片（Internal Fragmentation）**：为了满足 **16 字节对齐**或存放块头部/尾部元数据，分给你的块比你请求的 `size` 更大（例如申请 24 B，实际扣掉头尾 16 B + 对齐共占 48 B）。
- **外部碎片（External Fragmentation）**：空闲内存总和明明足够大，但被夹在已分配块之间碎成了许多互不相邻的小洞，导致大块申请失败。

为了对抗外部碎片并实现快速分配与合并，动态分配器经历了四代经典演化：

| 架构 | 空闲块查找方式 | `malloc` 复杂度 | `free` 合并复杂度 | 核心要点 |
| --- | --- | --- | --- | --- |
| **隐式空闲链表** | 线性扫过所有块（含已分配块），靠 Header 的 size 跳过 | 与总块数成正比 | 与块数成正比（需知道前块状态） | 结构最简，教学与嵌入式首选 |
| **隐式 + 边界标记** | 同上，但 Footer 让“前块是否空闲/多大”可 `O(1)` 查到 | 与总块数成正比 | `O(1)`（四种情形合并） | 本章迷你分配器的方案，也是理解后续结构的基础 |
| **显式双向链表** | 复用空闲块 payload 存 `pred`/`succ`，只遍历空闲块 | 与空闲块数成正比 | `O(1)`（LIFO 或按地址） | 跳过已分配块，速度显著跃升；最小块需容纳两个指针 |
| **分离适配（Segregated）** | 按 2 的幂/尺寸类分桶维护多条空闲链表 | 近似 `O(1)` | `O(1)` | 接近最佳适配利用率，**ptmalloc / jemalloc 核心** |

衡量分配器抗碎片能力的核心指标是**峰值内存利用率（Peak Memory Utilization）**：

$$
U = \frac{P_{\max}}{H}
$$

其中 `P_max` 是到目前为止历史所有未释放活跃载荷之和的最大值，`H` 是当前从内核申请的总堆字节数。越靠近 1 越好；只看“有没有泄漏”不够，内存利用率同样决定 RSS 峰值。

现代 glibc 的 **`ptmalloc2`** 并非只靠单一链表，而是综合运用了多项工业级技巧：

- **分离桶与尺寸类（Size Classes）**：按 2 的幂或细粒度步长（16、32、48…字节）把空闲块分桶挂到不同链表；分配时直接去对应大小桶取第一块（First-fit），既近似 Best-fit 的高利用率，又具备 `O(1)` 吞吐率。
- **线程本地缓存（`tcache`）**：自 glibc 2.26 起，每个线程默认独占最多 64 个小块缓存桶（每桶默认最多 7 个块），常规小对象 `malloc`/`free` 很多时候无需加互斥锁，极大消除多核锁竞争；代价是释放的小块可能长期留在 tcache 里，RSS 不立刻下降。
- **延迟合并与大块直走 `mmap`**：小块的 fastbin/tcache 在释放时不立刻合并以换取极速复用；超过默认阈值（128 KB）的大块直接调 `mmap` 映射，并在 `free` 时 `munmap` 立即归还内核，避免大块滞留引发剧烈外部碎片。
- **多 arena**：多线程竞争时，glibc 会为线程创建多个 arena（受 `MALLOC_ARENA_MAX` 影响）；`jemalloc`/`tcmalloc` 则用更细粒度的线程本地缓存。高并发多线程下如果 RSS 偏高，可以尝试限制 arena 数量或换分配器，但要用真实负载对比。

### 边界标记（Boundary Tag）与四种 `O(1)` 合并情形

在 16 字节对齐下，任意块大小（`size`）的低 4 位永远是 `0000`。于是我们可以把**最低位（bit 0）复用为 `allocated` 标志（1=已分配，0=空闲）**，不浪费一个额外比特。

每个堆块的首尾各放一个 8 字节的 **Header** 和 **Footer**（内容完全相同：`size | alloc`），这便是 Knuth 发明的**边界标记（Boundary Tag）**。有了 Footer，站在任何一块 `bp` 上想看**上一块**是空是满，只需往回读 `bp - 16` 处的 Footer，瞬间得知前块大小与状态，从而在 **`O(1)` 常数时间**完成所有四种相邻合并情形：

1. **情形 1（前已分配，后已分配）**：无法合并，直接标为空闲。
2. **情形 2（前已分配，后空闲）**：吞并后块（更新当前块 Header 与合并后总尾 Footer）。
3. **情形 3（前空闲，后已分配）**：被前块吞并（更新前块 Header 与当前块 Footer，指针回移至前块）。
4. **情形 4（前空闲，后空闲）**：前后通吃（更新前块 Header 与后块 Footer，指针回移至前块）。

而在整个堆的开头和结尾，各安插一个永不释放的**序言块（Prologue，16 B 已分配）**与**结尾块（Epilogue，0 B 已分配）**作为哨兵——从此合并代码里再也不用写任何“是不是第一块/最后一块”的边界特判。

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
> 现代工业级分配器（如 `jemalloc`/`ptmalloc`）还能进一步省掉**已分配块**的 Footer：做法是把当前块的“上一块是否空闲”标志（`prev_alloc`）借存在当前块 Header 的 bit 1 里——因为反正只有空闲块才需要从 Footer 反查大小做合并。每个已分配小块瞬间省下 8 字节元数据。这再次说明：**低位的“空闲比特”和边界标记是可以组合设计的**，但前提是你把对齐、合并和遍历的不变量想清楚。

<details>
<summary>数学推导（可选看）：低位复用、块大小计算与内部碎片</summary>

**1. 为什么低 4 位可以复用**

块大小按 16 字节对齐，所以 `size` 是 16 的倍数，二进制低 4 位恒为 0：

$$
\text{size} = 16k \implies \text{size} \mathbin{\&} 0xF = 0
$$

把最低位拿来存 `alloc`，得到存储值 `size | alloc`；读取时：

$$
\text{GET\_SIZE}(x) = x \mathbin{\&} \sim 0xF, \qquad \text{GET\_ALLOC}(x) = x \mathbin{\&} 1
$$

bit 1 还可以存 `prev_alloc`（若采用“已分配块不存 Footer”的优化），bit 2、bit 3 保留或作其他标志。**前提**：块大小和对齐规则必须一致，否则低位会污染大小。`GET(p)` 读 8 字节、`PUT(p, val)` 写 8 字节，要求 `p` 至少 8 字节对齐；块首地址由 16 字节对齐的堆和 16 的倍数偏移保证。

**2. `adjust_size` 的推导**

请求 `size` 字节，实际块要容纳：Header 8 B + payload（至少 `size`）+ 对齐填充 + Footer 8 B，并且总大小必须是 16 的倍数、最小块为 32 B（8 头 + 16 最小载荷 + 8 尾）。于是：

$$
\text{asize} = \max\left(32,\; 16 \cdot \left\lfloor \frac{\text{size} + 31}{16} \right\rfloor\right)
$$

也可以直接看本章代码：`size <= 16` 返回 32；否则 `16 * ((size + 16 + 15) / 16)`，二者等价。举几个例子：

| 请求 `size` | 实际 `asize` | 内部碎片（`asize - size`） | 构成 |
| --- | --- | --- | --- |
| 8 | 32 | 24 | 16 B 头尾 + 8 B 对齐 |
| 24 | 48 | 24 | 16 B 头尾 + 8 B 对齐 |
| 33 | 64 | 31 | 16 B 头尾 + 15 B 对齐 |
| 100 | 128 | 28 | 16 B 头尾 + 12 B 对齐 |

可见内部碎片主要来自两部分：**元数据（16 B 头尾）**和**对齐填充**。块越小，元数据占比越高；这也是为什么工业分配器会用 tcache/fastbin 省 Footer、或对极小对象用固定大小池。

**3. 合并与分割的不变量**

`free(bp)` 时先读 `bp` 前后块的 `alloc` 位：

- `prev_alloc = GET_ALLOC(FTRP(PREV_BLKP(bp)))`
- `next_alloc = GET_ALLOC(HDRP(NEXT_BLKP(bp)))`
- 四种情形分别更新 Header/Footer，并维护“没有两个相邻空闲块”的不变量。

`place(bp, asize)` 时，只有剩余空间至少能容纳一个最小块（`csize - asize >= 2 * DSIZE = 32`）才分割；否则整块分配，避免切出一个塞不下头尾的碎片。这个条件与 `adjust_size` 的最小块 32 B 是对应的。

</details>

## 完整可运行 C 示例：迷你 `malloc` / `free` / `realloc`

下面是一份零外部依赖、可直接编译运行的完整 C 迷你动态分配器（使用 4096 B 静态模拟堆，16 字节对齐，Header/Footer 边界标记，First-fit 放置策略，块分割，四情况即时合并，支持 `mini_realloc` 与一致性检查器 `mm_dump`）。保存为 `mini_malloc.c`，用 `gcc -std=c11 -O2 -Wall -Wextra mini_malloc.c -o mini_malloc && ./mini_malloc` 运行。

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

怎么读这份输出：

- `mm_dump` 的 `[off=.. sz=.. A/F]` 是堆上块的快照；`A` 表示已分配，`F` 表示空闲。`off` 是块起始地址相对堆头的偏移，块大小 `sz` 必须是 16 的倍数。
- 释放 `p2` 后，`p2` 与后面的空闲大块**不会**自动合并，因为 `p3` 还夹在中间；释放 `p3` 后，`p2`、`p3` 与尾部空闲块应合并成一个 4016 B 的空闲块（情形 4）。如果没合并，检查 `coalesce` 的四种情形与 `FTRP`/`NEXT_BLKP` 计算。
- `mini_realloc` 先用原地扩展尝试，不满足再“分配—拷贝—释放”；`copy_len` 取旧块载荷与新请求的较小值，避免越界读。真实 `realloc` 还必须保留旧块直到新块成功，失败时不能丢原指针。
- `mm_dump` 里如果出现 `[ALIGN-ERR]`、`[TAG-ERR]`、`[COALESCE-ERR]`，说明你的修改破坏了不变量；这是自己写内存调试器最朴素也最有效的方式。

> [!NOTE]
> 这个分配器是单线程、固定大小静态堆的教学实现，不支持多线程、`aligned_alloc`、超大块、`mremap` 和真正的 `sbrk`/`mmap` 扩展。生产代码请用系统分配器或成熟库；但这个实现能帮你把“块头尾、对齐、合并、分割、realloc、不变量检查”全部走一遍，**读源码和排查堆破坏的能力会明显上一个台阶**。

## 面试高频与速查

**Q：虚拟内存的三大作用是什么？**
A：把 DRAM 当作磁盘的缓存（按需调页、换页）；提供每个进程独立的连续地址空间与共享能力（多个页表项可指向同一物理页，如共享库、COW）；提供硬件级保护（R/W、U/S、NX）。另外还有地址空间隔离、简化链接/加载、`mmap` 文件映射等衍生能力。

**Q：为什么 x86-64 要用四级页表？每级为什么是 9 位？**
A：48 位虚拟地址若用单级页表，每个 4 KB 页一个 8 B 表项，覆盖 512 GB 就要 1 GB 页表；四级树可以让未使用的地址区间不分配下级页表，稀疏进程只需 4 张表（16 KB）。每级 4 KB / 8 B = 512 项，正好 9 位索引；四级 36 位 + 页内偏移 12 位 = 48 位。部分新 CPU 支持 5 级分页（LA57），原理相同。

**Q：TLB 是什么？命中率下降为什么会显著变慢？**
A：TLB 是 MMU 内的 `VPN → PPN` 小缓存，命中时约 1 周期跳过 4 次页表访问；未命中要遍历 4 级页表（最坏 4 次访存）再访问数据。按 1 周期 TLB、100 周期访存的模型，命中率从 99% 降到 95% 会让有效访存从约 105 周期升到约 121 周期。大页让一个 TLB 表项覆盖 2 MB/1 GB，能降低大工作集的 TLB 缺失。

**Q：COW 是什么？`fork` 后父子读写同一块内存会发生什么？**
A：`fork` 时父子页表指向同一物理页，并把可写页标成只读 + COW 标志，不真正复制；任一方写入时触发保护性缺页，内核为写入方复制该页、恢复可写、重执行写指令。只读访问不复制；`execve` 会替换地址空间，所以 `fork` 后立刻 `exec` 几乎不产生复制。实际业务中 Redis `BGSAVE` 的 COW 内存峰值就是这个机制。

**Q：`malloc` 和 `mmap` 是什么关系？为什么 `free` 后 RSS 不降？**
A：glibc 对小块从 `brk` 堆里分配，大块（默认超过 128 KB）走 `mmap`、`free` 时 `munmap` 直接归还；小块释放后可能留在 tcache/arena/bin 中供复用，所以 RSS 不一定下降。`malloc_trim(0)` 可尝试把堆顶空闲内存还给内核，但效果依赖分配器和碎片情况。还要注意 `malloc` 成功只预留虚拟地址，首次触碰才提交物理页。

**Q：内部碎片和外部碎片有什么区别？怎么衡量？**
A：内部碎片是“分到的块比请求大”（头尾元数据 + 对齐填充）；外部碎片是“空闲总量够但被已分配块隔开，凑不出大块”。峰值利用率 `U = P_max / H` 衡量分配器效率，越接近 1 越好；只看泄漏不看利用率会误判内存问题。工业上靠 tcache/fastbin/分离适配/大块 `mmap` 来平衡。

**Q：边界标记（Header/Footer）为什么能实现 `O(1)` 合并？**
A：Footer 保存块大小和 `alloc` 位，站在当前块 `bp` 回退 16 字节就能读到前块 Footer，从而 `O(1)` 知道前块大小与状态；再结合后块 Header，四种相邻情形都能常数时间合并。代价是每个块多 8 字节 Footer；优化版把 `prev_alloc` 存进 Header bit 1，只给空闲块保留 Footer。

**Q：为什么 `realloc` 失败会导致内存泄漏？`realloc(p, 0)` 呢？**
A：`p = realloc(p, n)` 失败时返回 NULL，但原块仍然有效；直接赋给 `p` 会丢掉旧指针，造成泄漏。正确写法是先存临时指针：`void *tmp = realloc(p, n); if (tmp) p = tmp;`。`realloc(p, 0)` 的行为在不同实现/标准版本下不一致，不要依赖它来释放；显式 `free(p)` 更清楚。

**Q：`malloc(0)`、`free(NULL)`、`malloc` 返回后的对齐，有什么要注意的？**
A：`malloc(0)` 可能返回 NULL，也可能返回一个不可解引用的唯一指针，标准未规定；不要用返回值判断“失败”来写业务逻辑。`free(NULL)` 保证是 no-op。`malloc` 保证基础对齐（通常 16 字节，足够 `max_align_t`），但对 `_Alignas(64)` 这类超对齐类型，C11 不保证 `malloc` 返回 64 对齐，应使用 `aligned_alloc`/`posix_memalign`。

**Q：`malloc` 在多线程下为什么会慢？怎么优化？**
A：全局堆锁、arena 竞争、跨线程释放导致缓存行迁移/锁争用；glibc 用 tcache 和多 arena 缓解，`MALLOC_ARENA_MAX` 可限制 arena 数量。必要时换 jemalloc/tcmalloc，或对固定大小对象用对象池/线程本地缓存。优化前先看 `perf`、`strace -c` 或 `ltrace` 和真实 RSS/QPS，别只看单次 `malloc` 的墙钟。

**一句话记住：**

- 虚拟内存 = 缓存 + 隔离 + 保护；**缺页是正常机制**，不是错误。
- 多级页表是“按需分配中间层”，TLB 是“页表翻译的小缓存”，大页是“放大 TLB 覆盖范围”。
- `malloc` 只给虚拟地址，**首次写才真正分配物理页**；RSS 要结合 COW 和分配器缓存看。
- 碎片分内部/外部；Header/Footer 让合并 `O(1)`；`realloc` 先存临时指针。
- 查内存问题：先看 `/proc/<pid>/status` 和 `maps`，再上 `strace`、ASan、Valgrind、perf。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| `free(p)` 崩溃或后续 `malloc` 返回错乱地址 | 缓冲区越界**踩坏了下一个块的 Header** 或发生 Double Free | 开启 **AddressSanitizer（`-fsanitize=address`）** 或 Valgrind 立即定位越界点；自写分配器里给 payload 加 guard 字节并检查 Header/Footer 不变量 |
| `p = realloc(p, big_size);` 失败导致原内存永久泄漏 | `realloc` 失败返回 `NULL` 但**原块并未释放**，直接覆盖 `p` 丢了旧指针 | 始终先存临时指针 `void *tmp = realloc(p, n); if (tmp) p = tmp;`；失败时保留旧块并处理错误 |
| 忘记给最小块留足 32 字节（或未对齐到 16 B） | 切分出的残块塞不下 Header+Payload+Footer，或 SSE 指令崩掉 | 分割条件严格检查 `csize - asize >= 2 * DSIZE`；对齐检查 `((uintptr_t)bp & 15) == 0`；用 `max_align_t` 验证最大对齐 |
| 进程 RSS 居高不下但业务里明明全 `free` 了 | 小块分散产生**外部碎片**，或 tcache/arena 缓存未归还；顶块无法收缩回吐内核 | 使用分离适配/内存池（Slab/Arena）；用 `malloc_trim(0)` 观察；必要时换 jemalloc/tcmalloc；分清“RSS 高”与“泄漏” |
| 高并发多线程下用全局单锁 `malloc` 扩展性惨不忍睹 | 所有线程争抢同一个堆锁；跨线程释放导致缓存行迁移 | 现代分配器（glibc `ptmalloc` arenas、`jemalloc`/`tcmalloc`）使用线程本地缓存；可试 `MALLOC_ARENA_MAX`，但要用真实负载对比 |
| `malloc` 返回成功，写入大块时被 OOM killer 杀掉 | Linux overcommit + 按需调页：`malloc` 只预留虚拟地址，首次写才提交物理页 | 看 `dmesg`/`journalctl -k` 的 OOM 日志、cgroup 的 `memory.max`；设置合理内存 limit、分批处理/流式处理、监控 `VmRSS`；不要只看 `malloc` 返回值 |
| 以为 `malloc` 返回的地址一定 64 字节对齐而做 SIMD | `malloc` 只保证基础对齐；超对齐类型需 `aligned_alloc`/`posix_memalign` | 用 `aligned_alloc(64, size)`（size 为 64 的倍数）或 `posix_memalign`；检查 `((uintptr_t)p & 63) == 0` |
| 用 `malloc(0)` 返回 NULL 判断分配失败 | 标准未规定 `malloc(0)` 返回 NULL 还是唯一指针 | 不要依赖；业务里明确处理零大小，例如返回固定哨兵或提前 `free`/跳过分配 |
| 大页开了但延迟/内存不降反升 | 小对象用大页造成内部碎片；THP 的合并/拆分抖动；显式大页池耗尽 | 先确认工作集是否真的大、TLB 是否是瓶颈（`perf stat` 看 TLB 事件）；小内存场景别盲目开大页；评估 THP 策略与显式 `hugetlbfs` |
| 多线程程序 RSS 随线程数线性上涨 | glibc 为线程创建多个 arena + tcache 缓存；不是内存泄漏 | 看 `/proc/<pid>/smaps_rollup` 的 PSS、`MALLOC_ARENA_MAX` 实验、`malloc_info`（glibc 扩展）；必要时换 jemalloc |

### 排错命令与定位步骤

1. **看地址空间和 RSS**：`cat /proc/<pid>/maps` 看代码/堆/栈/匿名/文件映射；`pmap -x <pid>` 看各段 RSS/PSS；`cat /proc/<pid>/status | grep -E 'VmSize|VmRSS|VmSwap|Threads'`；`cat /proc/<pid>/smaps_rollup` 看 PSS（共享页按比例计入，比 RSS 更适合判断真实占用）。`VmSize` 大而 `VmRSS` 小，通常只是预留未用。
2. **看分配器系统调用**：`strace -e trace=brk,mmap,munmap,madvise -p <pid>`（新版本 strace 可用 `-e trace=memory`），观察大块是否走 `mmap`、释放是否 `munmap`、是否频繁 `brk`。`ltrace -e 'malloc+free+realloc' ./app` 可看 libc 调用（依赖动态链接和 ltrace 安装）；`strace -c -p <pid>` 看系统调用汇总。
3. **查越界/泄漏**：开发期用 `gcc -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer app.c -o app`，运行后按提示看越界点；`ASAN_OPTIONS=detect_leaks=1` 打开泄漏检测（Linux）。没有 ASan 时用 `valgrind --leak-check=full --show-leak-kinds=all ./app`；生产环境注意 ASan/Valgrind 的性能与内存开销，别直接上大流量。自写分配器还可在 `place`/`coalesce` 后加不变量 `assert`，用 `mm_dump` 每步打印 Header/Footer 与对齐；崩溃时 `ulimit -c unlimited`，`gdb ./app core` 看栈和块头。
4. **看缺页与 TLB**：`perf stat -e page-faults,minor-faults,major-faults,dTLB-load-misses ./vm_lab`（事件名因 CPU/内核而异，用 `perf list` 确认）；`perf record -g` 看缺页相关热点。`vm_lab` 里 `minor-faults` 应约等于被触碰的页数；`major-faults` 对匿名页通常为 0。
5. **看大页和 OOM**：`getconf PAGESIZE`；`cat /sys/kernel/mm/transparent_hugepage/enabled`；`grep -i huge /proc/meminfo`；OOM 时看 `dmesg -T | grep -i -E 'oom|killed process'`（需权限）或 `journalctl -k`；容器看 cgroup v2 的 `/sys/fs/cgroup/memory.max`、`memory.events`（v1 为 `memory.limit_in_bytes`、`memory.oom_control`）。

### 工程实践建议

- **先分清“泄漏/碎片/预留”**：`VmSize`、`VmRSS`、PSS、`malloc` 返回值是四件事；不要看到 RSS 不降就断定泄漏。用 `smaps_rollup`、ASan/Valgrind、`malloc_info` 交叉验证。
- **在 CI 里开 ASan/UBSan**：`-fsanitize=address,undefined` 能在测试阶段抓到大部分越界、UAF、重复释放和未定义行为；生产环境用采样/低开销工具。
- **明确内存所有权**：谁分配谁释放、谁持有指针、容器/对象池的生命周期；`realloc` 用临时指针；`free` 后置 NULL 只能防部分重复释放，不能替代设计。
- **热路径少 `malloc`**：固定大小对象用对象池/Slab/arena；批量分配；避免在锁内分配；多线程下评估 tcache/arena 或 `jemalloc`。
- **对齐和布局一起考虑**：SIMD/ DMA/页对齐需求要显式用 `aligned_alloc`/`posix_memalign`；结构体里冷热字段分离，避免不必要的缓存行浪费。
- **大页和 `mmap` 要实测**：先确认 TLB/缺页是瓶颈，再评估透明大页或显式大页；`mmap` 大文件注意缺页、回写、`msync` 语义与容器内存限制。
- **不要把 glibc 细节当标准**：`128 KB` 阈值、`tcache`、`MALLOC_ARENA_MAX` 都是实现细节；跨运行时（JVM/Go/Node）先看各自文档。

## 实战小任务：观测一次 `malloc` 的按需调页

**目标**：用 25 分钟左右，完成两个小实验：先用 Python 拆一个虚拟地址，核对图 7-1 的页表索引；再用 C 观察 64 MB `malloc` 在“申请、触碰、释放”三个阶段的 RSS 变化，并用 `strace`/`perf` 找到缺页证据。

**步骤 1（约 5 分钟）：Python 拆虚拟地址**。保存为 `va_decode.py`：

```python
#!/usr/bin/env python3
"""va_decode.py — 拆解 x86-64 48 位虚拟地址（4 KB 页，四级页表）。"""

def decode(va: int) -> None:
    assert 0 <= va < (1 << 48), "本示例只演示 48 位低半区"
    vpo = va & 0xFFF                 # 页内偏移：低 12 位
    pt = (va >> 12) & 0x1FF          # PT 索引
    pd = (va >> 21) & 0x1FF          # PD 索引
    pdpt = (va >> 30) & 0x1FF        # PDPT 索引
    pml4 = (va >> 39) & 0x1FF        # PML4 索引
    print(f"VA = 0x{va:012x}")
    print(f"  PML4={pml4:3d}  PDPT={pdpt:3d}  PD={pd:3d}  PT={pt:3d}  VPO=0x{vpo:03x}")

if __name__ == "__main__":
    decode(0x00007fff12345678)
```

运行 `python3 va_decode.py`，预期输出：

```text
VA = 0x00007fff12345678
  PML4=255  PDPT=508  PD=145  PT=325  VPO=0x678
```

这和图 7-1 完全对应。试着改成 `0x0000000000401A2B`，再手算核对一次（答案见练习 1）。

**步骤 2（约 15 分钟）：写 `vm_lab.c`**。它申请一块内存，分别读取申请前、申请后、逐页触碰后、释放后的 `VmRSS`；默认 64 MB，也可命令行传入 MB 数：

```c
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

/* 从 /proc/self/status 读 VmRSS（kB）；失败返回 -1 */
static long read_vmrss_kb(void) {
    FILE *f = fopen("/proc/self/status", "r");
    if (!f) return -1;
    char line[256];
    long kb = -1;
    while (fgets(line, sizeof(line), f)) {
        if (strncmp(line, "VmRSS:", 6) == 0) {
            sscanf(line + 6, "%ld", &kb);
            break;
        }
    }
    fclose(f);
    return kb;
}

int main(int argc, char **argv) {
    size_t mb = (argc > 1) ? (size_t)strtoul(argv[1], NULL, 10) : 64;
    if (mb == 0) mb = 64;
    size_t bytes = mb * 1024 * 1024;
    long page = sysconf(_SC_PAGESIZE);
    if (page <= 0) page = 4096;

    printf("allocating %zu MiB (page=%ld B)\n", mb, page);
    printf("RSS before malloc : %ld kB\n", read_vmrss_kb());

    volatile unsigned char *p = malloc(bytes);
    if (!p) { perror("malloc"); return 1; }
    printf("RSS after malloc  : %ld kB\n", read_vmrss_kb());

    /* 每页写 1 字节：触发缺页，内核才真正提交物理页 */
    for (size_t i = 0; i < bytes; i += (size_t)page) {
        p[i] = (unsigned char)(i >> 12);
    }
    printf("RSS after touch   : %ld kB\n", read_vmrss_kb());

    unsigned long sum = 0;
    for (size_t i = 0; i < bytes; i += (size_t)page) sum += p[i];
    printf("checksum=%lu\n", sum);

    free((void *)p);
    printf("RSS after free    : %ld kB\n", read_vmrss_kb());
    return 0;
}
```

编译运行：

```bash
gcc -O2 -std=c11 vm_lab.c -o vm_lab
./vm_lab 64
```

预期输出（RSS 数值随机器和 libc 版本变化，但趋势应稳定；`checksum` 对 64 MiB 应为 2088960）：

```text
allocating 64 MiB (page=4096 B)
RSS before malloc : 3560 kB
RSS after malloc  : 3580 kB
RSS after touch   : 69140 kB
checksum=2088960
RSS after free    : 3588 kB
```

**步骤 3（约 5 分钟）：用 `strace`/`perf` 验证**：

```bash
strace -e trace=brk,mmap,munmap ./vm_lab 64 2>&1 | grep -E 'mmap|munmap|brk'
perf stat -e page-faults,minor-faults,major-faults ./vm_lab 64
```

预期在 `strace` 中看到一次约 64 MiB 的 `mmap`（长度会比 64 MiB 略大，含对齐/元数据，因 glibc 版本而异）以及 `free` 时的 `munmap`；`perf` 应显示约 1.6 万次 `minor-faults`、`major-faults` 接近 0（64 MiB / 4 KB = 16384 页）。如果 `perf` 事件不可用，改看 `strace` 里是否有 `mmap`/`munmap`，并对照 RSS 趋势。

**验收标准**：

- `va_decode.py` 输出与图 7-1 的 `255 / 508 / 145 / 325 / 0x678` 一致。
- `RSS after malloc` 远小于 `RSS after touch`，说明 `malloc` 返回时物理页并未全部提交；`RSS after free` 明显回落（对 64 MB 这种走 `mmap` 的大块）。
- `checksum=2088960`；若不同，检查你的 `p[i]` 写入值和页数。
- `strace` 能看到约 64 MiB 的 `mmap` 与对应的 `munmap`；`perf` 的 `minor-faults` 与触碰页数同量级。
- 能用自己的话解释：`malloc` 成功不等于物理内存已分配；首次写触发按需调页；`free` 大块走 `munmap`。

**可选扩展**：

- 用 `./vm_lab 1` 再试一次：1 MB 默认也超过 128 KB 阈值，仍走 `mmap`。然后运行 `MALLOC_MMAP_THRESHOLD_=2097152 ./vm_lab 1`（glibc 特有），观察 `strace` 是否改为 `brk`，以及 `RSS after free` 是否不再明显回落。
- 把 `malloc` 换成 `mmap(NULL, bytes, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0)`，配合 `MAP_POPULATE` 对比“立刻提交”与“按需调页”的 RSS；用 `madvise(MADV_DONTNEED)` 释放物理页。
- 用 `cat /sys/kernel/mm/transparent_hugepage/enabled` 查看 THP 策略；若能改，比较开启/关闭时 `perf stat` 的 `minor-faults` 与 `dTLB-load-misses`（事件需硬件支持；不要改生产机）。
- 写一个小程序用 `fork()` 分配并写一块内存，观察父子进程的 `PSS` 变化，体验 COW；注意 `smaps_rollup` 的 PSS 比 RSS 更能反映共享页。

## 本章小结

- **虚拟内存的三件事**：DRAM 缓存、进程隔离与共享、硬件保护；缺页是正常机制，`malloc` 只预留虚拟地址，首次触碰才提交物理页。
- **页表与 TLB**：多级页表按需分配中间层，把 1 GB 的单级页表变成稀疏进程的 16 KB；TLB 缓存热点翻译，大页用更大的覆盖范围降低 TLB 缺失。
- **`mmap` 与 COW**：`mmap` 映射文件或匿名页，按需调页；`fork` 后用 COW 延迟复制，写入才触发复制；`malloc` 大块常走 `mmap`，`free` 时 `munmap`。
- **分配器与碎片**：内部碎片来自元数据/对齐，外部碎片来自空闲洞分散；`U = P_max/H` 衡量利用率；隐式链表→边界标记→显式链表→分离适配逐步提高吞吐并降低碎片。
- **边界标记**：16 字节对齐让低 4 位可复用，bit 0 存 `alloc`；Header/Footer + 序言/结尾哨兵实现四情况 `O(1)` 合并；`asize` 需满足 `max(32, 16*ceil((size+16)/16))` 的约束。
- **排错入口**：`/proc/<pid>/maps`、`status`、`smaps_rollup` 看地址空间和 RSS；`strace` 看 `brk/mmap/munmap`；ASan/Valgrind 查越界/泄漏；`perf` 看缺页/TLB；OOM 看 `dmesg`/cgroup。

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

也可以直接移位掩码验证：`VPO = va & 0xFFF`，`PT = (va >> 12) & 0x1FF`，`PD = (va >> 21) & 0x1FF`，依此类推。低位地址通常落在用户态代码/数据段，`PML4`、`PDPT`、`PD` 索引都很小是正常的。

</details>

**练习 2**：某动态分配器采用本章的布局（Header 8 B + Footer 8 B，16 字节对齐，最小块 32 B）。请计算用户分别调用 `mini_malloc(1)`、`mini_malloc(16)`、`mini_malloc(17)`、`mini_malloc(40)` 时，各自实际分配的块总字节数以及产生的**内部碎片字节数**（含 16 B 头尾元数据开销）。

<details>
<summary>参考答案与解题思路</summary>

公式为 `asize = max(32, 16 * floor((size + 31) / 16))`：

- `size = 1`：`asize = 32` B，内部碎片（相对请求大小）= `32 - 1 = 31` B（其中 16 B 头尾 + 15 B 对齐填充）。
- `size = 16`：`asize = 32` B，内部碎片 = `32 - 16 = 16` B（仅头尾元数据）。
- `size = 17`：`16 * floor(48 / 16) = 48` B，内部碎片 = `48 - 17 = 31` B。
- `size = 40`：`16 * floor(71 / 16) = 64` B，内部碎片 = `64 - 40 = 24` B。

可见“内部碎片”= 元数据 + 对齐填充；如果只看“请求大小”而不算头尾，会低估实际内存占用。碎片率在小对象上尤其显著，这也是 tcache/fastbin 和对象池存在的原因。

</details>

**练习 3**：为什么本章 `mini_init()` 要专门在堆头放置一个 16 字节已分配的**序言块**、并在堆尾放置一个 0 字节已分配的**结尾块**？如果不放它们，`coalesce()` 会出什么 Bug？

<details>
<summary>参考答案与解题思路</summary>

它们扮演**哨兵（Sentinel）**角色：

- **没有序言块**：当释放堆里**第一个有效块**时，`coalesce()` 调用 `PREV_BLKP(bp)` 会读到 `g_heap` 之前未知的野内存并误判前块为空闲，直接导致越界读与内存损坏。有了永远标为已分配（`alloc=1`）的序言块，前块判定恒为忙。
- **没有结尾块**：当释放堆里**最后一个有效块**时，`NEXT_BLKP(bp)` 会越出堆末尾；且遍历 `GET_SIZE(HDRP(bp)) > 0` 必须依靠结尾块的 `size == 0` 作为终止条件。

另外，序言块 16 B 也保证了堆内第一个有效块的 payload 起始地址满足 16 字节对齐；结尾块让“向右合并”和“线性遍历”都有统一的终止条件。工程上这叫 sentinel，能显著简化边界分支，但要把 sentinel 的大小、位置和 `alloc` 标志写进初始化逻辑并保持不变量。

</details>

**练习 4**：假设把本章的隐式空闲链表升级为**显式双向空闲链表**，需要给每个空闲块额外保存 `pred` 和 `succ` 两个 8 字节指针。请问：
1. 这会不会增大**已分配块**的体积？最小块大小需要怎么调整？
2. 若在 `free()` 时选择把新合并的空闲块插入链表头部（LIFO 策略）还是按地址有序插入，各有什么利弊？

<details>
<summary>参考答案与解题思路</summary>

1. **完全不会增大已分配块体积！** 因为 `pred` 和 `succ` 只存在于**空闲块**中，直接复用了原本空置的 `Payload` 区域（一分配出去就归用户覆盖使用）。同时最小块需要容纳 `8 B Header + 8 B pred + 8 B succ + 8 B Footer = 32 B`，恰好**与本章 32 B 最小块大小无缝兼容**！注意：如果还要 `prev_alloc` 等额外标志，需重新核对最小块大小与对齐。
2. 策略对比：
   - **LIFO（头插）**：释放插入是严格 `O(1)`，吞吐率极高，但内存碎片略高于地址序；适合短生命周期、反复分配释放的小对象。
   - **地址有序**：搭配 First-fit 时表现接近 Best-fit，**外部碎片更低**，但释放时需 `O(空闲块数)` 遍历寻找插入位置，降低吞吐率。工业界常用分离适配（Segregated Fits）按大小分桶，兼得二者优势；也可以按桶内 LIFO + 大小类近似 Best-fit。

</details>
