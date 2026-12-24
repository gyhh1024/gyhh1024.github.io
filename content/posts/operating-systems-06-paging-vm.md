---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 6
series_title: 操作系统
tags: [操作系统, 虚拟内存, 页表TLB]
title: 操作系统 06 · 物理内存管理、多级页表与 TLB
summary: 讲清 Buddy/Slab 如何管物理页、页表与 TLB 如何翻译地址；手把手教你读懂线上内存占用、定位段错误，附地址切分脚本、/proc 与 perf 排错和面试速查。
---

## 本章目标与前置知识

前几章我们让多个进程"看起来同时"跑起来，也处理了并发互斥；这一章要回答更底层的问题：**每个进程都以为自己独占一整块连续内存，这件事到底是怎么被硬件和内核合谋"骗"出来的？** 你会看到物理页帧怎么发、虚拟地址怎么翻译、翻译结果怎么被缓存、翻译失败时内核怎么补救。

阅读并完成本章练习后，你应当能够：

- 说清内核为什么把物理内存切成 4 KB 页帧、Buddy 和 Slab 各自解决什么问题，并在服务器上读懂 `/proc/buddyinfo`、`/proc/slabinfo`、`slabtop` 的输出。
- 对任意 32 位或 48 位虚拟地址，用移位和掩码（手算或 Python）切出各级页表索引与页内偏移，估算一个进程的页表内存开销。
- 逐位解释 PTE 的 `P`、`R/W`、`U/S`、`A`、`D`、`NX` 与 `CR0/CR2/CR3` 的职责；线上出现 `SIGSEGV`、缺页日志、权限异常时，能说出该查哪里。
- 用 EMAT 快速判断 TLB 命中率、命中延迟和页表级数对性能的影响，知道大页和 PCID 为什么能救场。
- 走通一次 `#PF` 从硬件压错误码到内核重试指令的流程，区分非法访问、按需分页与写时复制。
- 面试时能讲清虚拟内存的作用、多级页表、TLB、`kmalloc` 与 `vmalloc`、COW 和 NX 的关系。

**前置知识**：已掌握 [第 1 章](operating-systems-01-boot-protected-mode.md) 的 Multiboot `mem_upper` 内存交接、[第 2 章](operating-systems-02-process-threads.md) 的独立地址空间与 COW，以及 [第 3 章](operating-systems-03-interrupt-syscall.md) 的 `#PF` 异常框架。

## 程序员视角：这章用在哪

**后端与云原生：内存告警、容器 OOM、JVM/Redis 调优都绕不开它。** 你大概见过这样的线上现场：`ps` 里某个进程 VSZ 显示 30 GB，RSS 却只有 400 MB；`free -h` 显示 `buff/cache` 很高但 `available` 还够；或者容器明明限制了 2 GB，Java 进程却被 OOM Killer 杀掉。这些现象分别对应虚拟地址空间与物理页帧的区别、页缓存可回收、以及 cgroup 限额下的缺页分配。再往深一层，Redis、PostgreSQL、JVM、DPDK 这些追求低延迟的组件会使用 2 MB 大页来减少 TLB miss 和页表遍历；多线程服务在频繁 `mmap`/`munmap` 时也可能因为 `mmap_lock` 争抢和跨核 TLB Shootdown 出现毛刺。本章讲的页表、TLB、缺页、大页，就是这些调优与排障的底层词汇。

**客户端、图形、音视频和嵌入式：虚拟内存是驱动和硬件的公共接口。** 显卡驱动会把显存或设备寄存器通过 `mmap` 映射进用户态，Vulkan/D3D12 提交的 command buffer、音视频编解码器使用的 DMA 缓冲区，最终都要落到"物理连续页"或"IOMMU 映射"上；图形 API 里的 buffer 生命周期、零拷贝传输、GPU 缺页（如统一虚拟内存 UVA）都和本章的页表机制同源。嵌入式设备上，MMU 负责把 Flash、外设寄存器映射到固定虚拟地址，RTOS 的 MPU 则以更粗的粒度做区域保护；这些场景里"页"是硬件与内核之间的合同。做 AI 推理部署时，把几百 MB 的模型权重用 `mmap` 懒加载、或用大页固定住，也会直接影响冷启动延迟和尾延迟。

**安全、排错和面试：`SIGSEGV` 只是入口，不是结论。** 用户态访问空指针或越界，硬件走页表发现 `P=0` 或权限不符，内核发 `SIGSEGV`；代码段被标成只读 + 不可执行（NX）后，栈上注入的 shellcode 一执行就会触发 `#PF`。排查时你要分得清"没映射"、"映射了但没权限"、"页被换出"、"COW 写时复制"这几种情况，因为它们的修复方式完全不同。面试里"虚拟内存有什么用""缺页中断流程""为什么需要多级页表""TLB 是什么"几乎是操作系统岗位的必答题，而能把它和 `smaps`、`perf`、大页调优连起来讲，就会明显高一个档次。

这几类问题，本章能直接帮你：

- 把"进程内存占用高"拆成 VSZ、RSS、PageTables、Swap、Page Cache 几个可观测指标，不再被单一数字吓到。
- 遇到 `SIGSEGV`/`SIGBUS` 时，能判断是野指针、越权、映射长度不够还是 COW/文件后备问题，并选对 `gdb`、`dmesg`、`smaps` 等工具。
- 解释为什么"刚启动的服务慢、跑一会儿更快"、"多线程频繁映射内存会卡"、以及大页为什么能提升数据库/JVM 的稳定性。
- 写内核或驱动时，正确建立恒等映射、设置每一级 `U/S`、改完 PTE 后刷新 TLB，避免"一开分页就重启"这类经典事故。
- 面试时把虚拟内存的作用归纳为隔离、按需、共享、映射文件/设备、超额承诺五个关键词，并能各举一个例子。

**哪些细节可以先跳过**：五级页表（LA57）的具体位宽、递归页表技巧、`CR0` 每个控制位的汇编细节、SLAB 的历史实现、以及 Buddy 分配器的完整内核代码。除非你要自己写内核或做内核调优，这些知道"存在且解决什么问题"就够了；真正要动手时，使用本章的地址切分脚本和排错命令，再对照 `mmap`/`mprotect`/`madvise` 的 man page 即可。

## 物理内存管理：Free-list、Buddy 与 Slab

内核刚从 GRUB 的 `EBX`（`mem_upper`）或 BIOS `E820` 拿到可用物理 RAM 地图时，面对的只是一段从 `_end`（内核镜像末尾）一直延伸到内存顶部（如 `128 MB`）的裸字节区间。内核必须先把内存切分成 **4 KB 页帧（Page Frame）**，解决两个层次的分配问题：

1. **大块/按页分配**：给用户进程、页表、内核栈提供单页或物理连续的 2 的幂次页。
2. **小对象高频分配**：内核本身频繁申请几十字节的 `struct proc`、`struct inode`、`sk_buff`，若每申请 64 字节都给一整页 4 KB，内部碎片浪费高达 **98.4%**！

### 对比：Free-list、位图、Buddy 伙伴系统

| 方案 | 单页分配/释放 | 物理连续多页 | 元数据开销 | 外部碎片抗性 | 代表系统 |
| --- | --- | --- | --- | --- | --- |
| **位图（Bitmap）** | `O(N)` 扫描 | 连续 0 扫描 | 每 32 页 1 B | 弱 | 教学早期内核 |
| **空闲链表（Free-list）** | **`O(1)`** 头取/头插 | 需升序扫描 | **0 B**（指针藏空闲页首 4/8 B） | 弱 | xv6 / os-tutorial |
| **Buddy 伙伴系统** | 均摊 `O(log N)` | **天然支持 2 的幂次页** | 每阶链表 + 状态位 | **强（自动合并相邻伙伴）** | **Linux 物理页分配器** |

**Buddy 伙伴系统**的精妙之处在于用"二分拆解 + 异或找伙伴"解决连续内存合并：把可用物理页按块大小 1、2、4、…、1024 页（4 KB 到 4 MB）挂入 11 条空闲链表 `free_area[order]`。若申请 1 页而阶 0 为空，则从阶 1 拆出一对互为"伙伴"的 2 页（返回前 1 页，后 1 页挂回阶 0）；释放时只需把页帧号 PFN 与块大小做一次异或，就能定位唯一的伙伴块，伙伴也空闲就继续向上合并：

<details>
<summary>数学推导（可选看）：Buddy 伙伴块为什么能用一次异或定位</summary>

设块大小为 $2^{k}$ 页，块起始页帧号必须按 $2^{k}$ 对齐，即低 $k$ 位全为 0。把它写成二进制，第 $k$ 位（从 0 开始数）是块内的"左右半区"标志：第 $k$ 位为 0 是左伙伴，为 1 是右伙伴。一个块和它的唯一伙伴只在这一位上不同，其余高位相同，所以：

$$
\text{buddy\_pfn} = \text{pfn} \oplus 2^{k}
$$

**例子**：`order = 2` 的块起始 PFN 是 `8`，二进制 `1000`，异或 `0100` 得 `1100`，即 `12`。所以 PFN `8..11` 的伙伴是 `12..15`。而 PFN `4..7` 与 `8..11` 虽然物理相邻，`4 ^ 4 = 0` 并不是 `8`，所以不能合并。

**合并规则**：伙伴必须空闲；合并后取两者较小的起始 PFN；阶加一；反复执行直到无法继续。单次合并是 $O(1)$，整个释放最多爬升 $\log_2 N$ 层，因此均摊代价是 $O(\log N)$。这也解释了为什么"对齐且大小相等的伙伴"才能合并：严格的位约束牺牲了一点合并机会，却换来了确定性的 $O(1)$ 伙伴定位，内核不必扫描链表。

</details>

例如 `order = 2`（4 页块）的块起始 PFN 为 `8`（`1000_2`），它的唯一伙伴就是 `8 ^ 4 = 12`（`1100_2`）。如果伙伴也空闲，立刻合并成 `order = 3` 的 8 页块并继续向上递归合并。注意**为什么只有"对齐且大小相等的伙伴"才能合并**：假如 PFN `4..7` 和 `8..11` 虽然物理相邻，但 `4` 的 `order=2` 伙伴是 `4 ^ 4 = 0`（而不是 `8`）。这个严格约束虽然偶尔带来轻微的合并滞后，却换来了极为关键的**确定性 `O(1)` 伙伴定位**——内核无需扫描链表，单凭一条位异或指令就能精准命中合并候选人。

### Slab / Slub 小对象分配器

Linux 在 Buddy 之上叠加了 **Slab / Slub 分配器**（如图 6-1）：它一次性从 Buddy 批发几页（称为一个 Slab），把整块切成等长槽位（例如专门缓存 `task_struct`、`dentry`、`kmalloc-64`、`kmalloc-128`）。释放对象时不归还给 Buddy，而是挂回本地 CPU 缓存链，既消灭了内部碎片，又让高频内核对象保持**预构造热缓存状态**。

从工程演化看，早期 Solaris 与 Linux 2.6 的 **SLAB** 维护了复杂的每 CPU 对象数组队列和着色偏置（Cache Coloring）元数据，在大规模内存机器上管理开销偏重；现代 Linux 默认的 **SLUB** 大幅精简了元数据，直接利用 `struct page` 中的空闲指针字段串联对象槽位，不仅内存占用更小，还提供了 `slabinfo` 调试与红区越界检测（`slub_debug=FZP`）能力，成为服务器与嵌入式领域的双料主力。线上排查时，若 `slabtop` 显示某个 `kmalloc-*` 缓存长期异常增长，往往说明内核模块或用 `kmalloc` 的驱动有泄漏，这比只看用户态 RSS 更能定位"内核吃内存"的问题。

```svg
<!-- caption: 图 6-1：Linux 双层物理内存分配器架构：Buddy 伙伴系统（2^k 页拆分与合并）+ Slab/Slub 小对象缓存池 -->
<svg viewBox="0 0 760 248" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar6" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ar6g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="248" rx="10" fill="var(--svg-bg)"/>
  <text x="195" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">Buddy 伙伴系统（阶 0..10，管理 4 KB – 4 MB）</text>
  <text x="570" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">Slab / Slub 对象池（消灭内部碎片）</text>
  <line x1="382" y1="18" x2="382" y2="232" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>

  <!-- Buddy free lists -->
  <text x="48" y="64" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-muted)">order=2 (16K)</text>
  <rect x="104" y="48" width="124" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="166" y="66" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">空闲块 PFN 0..3</text>
  <rect x="242" y="48" width="118" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="301" y="66" text-anchor="middle" font-size="10" fill="var(--svg-muted)">PFN 4..7 (拆分)</text>

  <text x="48" y="114" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-muted)">order=1 (8K)</text>
  <rect x="104" y="98" width="60" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="134" y="116" text-anchor="middle" font-size="10" fill="var(--svg-ink)">4..5</text>
  <rect x="176" y="98" width="60" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 2"/>
  <text x="206" y="116" text-anchor="middle" font-size="10" fill="var(--svg-muted)">6..7 拆</text>

  <text x="48" y="164" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-muted)">order=0 (4K)</text>
  <rect x="104" y="148" width="60" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="134" y="166" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-ink)">分配 6</text>
  <rect x="176" y="148" width="60" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="206" y="166" text-anchor="middle" font-size="10" fill="var(--svg-ink)">伙伴 7</text>

  <!-- Split arrows -->
  <path d="M 280 76 L 152 96" fill="none" stroke="var(--svg-accent)" stroke-width="1.3" marker-end="url(#ar6)"/>
  <path d="M 206 126 L 146 146" fill="none" stroke="var(--svg-green)" stroke-width="1.3" marker-end="url(#ar6g)"/>
  <text x="195" y="206" text-anchor="middle" font-size="11" fill="var(--svg-muted)">释放 PFN 6 时检查伙伴 6⊕1=7，空闲则逐级合并</text>
  <text x="195" y="224" text-anchor="middle" font-size="10" fill="var(--svg-accent)">批量批发给上层 Slab / 进程页框</text>

  <!-- Right: Slab caches -->
  <path d="M 360 62 L 414 78" fill="none" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar6)"/>
  <text x="410" y="54" font-size="10.5" font-weight="600" fill="var(--svg-ink)">kmalloc-64 缓存（1 页切 64 槽）</text>
  <g transform="translate(414, 66)">
    <rect x="0" y="0" width="52" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
    <text x="26" y="20" text-anchor="middle" font-size="10" fill="var(--svg-ink)">已用</text>
    <rect x="52" y="0" width="52" height="32" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <text x="78" y="20" text-anchor="middle" font-size="10" fill="var(--svg-muted)">空闲→</text>
    <rect x="104" y="0" width="52" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
    <text x="130" y="20" text-anchor="middle" font-size="10" fill="var(--svg-ink)">已用</text>
    <rect x="156" y="0" width="52" height="32" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <text x="182" y="20" text-anchor="middle" font-size="10" fill="var(--svg-muted)">空闲→</text>
    <rect x="208" y="0" width="52" height="32" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
    <text x="234" y="20" text-anchor="middle" font-size="10" fill="var(--svg-ink)">已用</text>
    <rect x="260" y="0" width="56" height="32" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <text x="288" y="20" text-anchor="middle" font-size="10" fill="var(--svg-muted)">… 64</text>
  </g>

  <text x="410" y="132" font-size="10.5" font-weight="600" fill="var(--svg-ink)">inode_cache 专用池（等长对象免对齐浪费）</text>
  <g transform="translate(414, 144)">
    <rect x="0" y="0" width="78" height="32" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
    <text x="39" y="20" text-anchor="middle" font-size="10" fill="var(--svg-ink)">inode #1</text>
    <rect x="78" y="0" width="78" height="32" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
    <text x="117" y="20" text-anchor="middle" font-size="10" fill="var(--svg-ink)">inode #2</text>
    <rect x="156" y="0" width="78" height="32" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <text x="195" y="20" text-anchor="middle" font-size="10" fill="var(--svg-muted)">free slot</text>
    <rect x="234" y="0" width="82" height="32" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
    <text x="275" y="20" text-anchor="middle" font-size="10" fill="var(--svg-ink)">inode #4</text>
  </g>

  <text x="570" y="206" text-anchor="middle" font-size="11" fill="var(--svg-muted)">Per-CPU freelist 指针无锁快路径分配</text>
  <text x="570" y="224" text-anchor="middle" font-size="10" fill="var(--svg-teal)">kmalloc() / kmem_cache_alloc() 最终来源</text>
</svg>
```

## 多级页表硬件翻译与地址切分计算

### 为什么不能只用一张扁平页表？

在 32 位系统上，4 GB 地址空间按 4 KB（`2^12`）分页，共 `2^20 = 1,048,576` 个虚拟页。若采用单级扁平页表（每项 4 B），**每个进程**即使只运行一个 100 KB 的 `hello world`，也要白白烧掉 `4 MB` 页表内存；并发 1000 个进程就浪费 4 GB！

<details>
<summary>数学推导（可选看）：单级页表为何浪费 4 MB，多级按需为何只要 12 KB</summary>

32 位地址空间 4 GB，页大小 4 KB，虚拟页数为：

$$
\frac{2^{32}}{2^{12}} = 2^{20} = 1{,}048{,}576
$$

单级页表每项 4 B，所以每个进程固定占 $2^{20} \times 4 = 4\text{ MB}$。两级页表把 20 位 VPN 拆成 10 + 10：根页目录 1024 项占 4 KB，每个二级页表覆盖 $1024 \times 4\text{ KB} = 4\text{ MB}$ 虚拟区间，也占 4 KB。只映射最低 1 MB 代码/数据 + 顶部 4 KB 栈的进程：

- 根页目录：4 KB；
- 覆盖低 4 MB 的一张页表：4 KB；
- 覆盖栈所在 4 MB 区间的一张页表：4 KB；
- 合计 12 KB，相对 4 MB 节省约 99.7%。

x86-64 同理：48 位规范地址拆成 9 + 9 + 9 + 9 + 12，每一级 512 项 × 8 B = 4 KB。一个典型进程只有几 MB 到几百 MB 的映射，却可能横跨低地址代码、共享库、堆、栈等多个区域，实际页表通常只有几十 KB 到几 MB，而不是把整个 $2^{36}$ 项空间铺平。

</details>

**多级页表（本质是把稀疏数组变成基数树 Radix Tree）**彻底解决了这个问题：只有真正被使用的 4 MB/2 MB 地址区间才需要动态分配下一级页表，未映射的巨大空洞在顶级表项里标为 `P=0` 即可，零内存开销！

- **x86-32 两级页表（`10 + 10 + 12`）**：`CR3` 指向 4 KB 对齐的页目录（1024 项 × 4 B）。
- **x86-64 四级页表（`9 + 9 + 9 + 9 + 12`，共 48 位规范虚拟地址）**：`CR3` 指向 PML4（512 项 × 8 B），每级 512 项占 1 页 4 KB。高 16 位 `[63:48]` 必须做符号扩展（`bit 47` 复制到高 16 位），形成用户空间 `0x0000_0000_0000_0000 ~ 0x0000_7FFF_FFFF_FFFF`（低 128 TB）与内核空间 `0xFFFF_8000_0000_0000 ~ 0xFFFF_FFFF_FFFF_FFFF`（高 128 TB）。

让我们手算一个 **x86-32 虚拟地址 `0x12345678`** 的硬件切分过程（用移位和掩码，不需要背公式）：

1. 转为二进制：`0001_0010_00 | 11_0100_0101 | 0110_0111_1000`
2. 页目录索引 `PDX = (vaddr >> 22) & 0x3FF = 0x048`（十进制 `72`）
3. 页表索引 `PTX = (vaddr >> 12) & 0x3FF = 0x345`（十进制 `837`）
4. 页内偏移 `OFF = vaddr & 0xFFF = 0x678`（十进制 `1656`）

对 x86-64，同样的方法换成四个 9 位字段：`PML4 = (va >> 39) & 0x1FF`、`PDPT = (va >> 30) & 0x1FF`、`PD = (va >> 21) & 0x1FF`、`PT = (va >> 12) & 0x1FF`、`OFF = va & 0xFFF`。本章"实战小任务"会给一个可直接运行的 Python 切分器。

图 6-2 展示了 x86-64 四级页表走表与 TLB 快表的协同翻译过程。

```svg
<!-- caption: 图 6-2：x86-64 四级页表（9+9+9+9+12）虚拟地址切分、TLB 命中快路径与缺页/慢路径硬件走表 -->
<svg viewBox="0 0 760 278" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar6b" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ar6gr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="278" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">x86-64 四级页表（48 位规范地址）与 TLB 快表硬件翻译流水线</text>

  <!-- Virtual address bit fields -->
  <rect x="30" y="42" width="120" height="36" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="90" y="64" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">符号扩展 (63..48)</text>

  <rect x="150" y="42" width="108" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="204" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">PML4 (9b)</text>
  <text x="204" y="73" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">47..39</text>

  <rect x="258" y="42" width="108" height="36" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="312" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">PDPT (9b)</text>
  <text x="312" y="73" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">38..30</text>

  <rect x="366" y="42" width="108" height="36" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="420" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">PD (9b)</text>
  <text x="420" y="73" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">29..21</text>

  <rect x="474" y="42" width="108" height="36" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="528" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">PT (9b)</text>
  <text x="528" y="73" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">20..12</text>

  <rect x="582" y="42" width="148" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="656" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Offset (12b)</text>
  <text x="656" y="73" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">11..0 (4 KB 页内)</text>

  <!-- Fast Path: TLB -->
  <rect x="150" y="102" width="380" height="40" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="340" y="121" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">TLB 快表查找 (VPN + PCID → PFN) — 命中仅 ~1 ns！</text>
  <text x="340" y="135" text-anchor="middle" font-size="10" fill="var(--svg-muted)">99%+ 访问直接在此命中，免除下面 4 次内存访存</text>

  <path d="M 530 122 L 606 122 L 606 178" fill="none" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar6gr)"/>
  <text x="572" y="114" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">Hit</text>

  <!-- Slow Path: 4-level walk -->
  <text x="86" y="190" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">TLB Miss ↓</text>
  <rect x="30" y="198" width="70" height="36" rx="4" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <text x="65" y="220" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">CR3</text>

  <line x1="100" y1="216" x2="122" y2="216" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar6b)"/>

  <rect x="126" y="198" width="84" height="36" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="168" y="220" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">PML4 (L4)</text>
  <line x1="210" y1="216" x2="228" y2="216" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar6b)"/>

  <rect x="232" y="198" width="84" height="36" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="274" y="220" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">PDPT (L3)</text>
  <line x1="316" y1="216" x2="334" y2="216" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar6b)"/>

  <rect x="338" y="198" width="76" height="36" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="376" y="220" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">PD (L2)</text>
  <line x1="414" y1="216" x2="432" y2="216" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar6b)"/>

  <rect x="436" y="198" width="76" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="474" y="220" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">PT (L1)</text>
  <line x1="512" y1="216" x2="540" y2="216" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#ar6b)"/>

  <!-- Output Physical Address -->
  <rect x="544" y="182" width="186" height="52" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="637" y="204" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">物理地址 PA</text>
  <text x="637" y="222" text-anchor="middle" font-size="10" fill="var(--svg-muted)">[PFN | Offset(11..0)]</text>

  <!-- Offset line -->
  <path d="M 678 78 L 678 178" fill="none" stroke="var(--svg-green)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ar6gr)"/>
  <text x="380" y="262" text-anchor="middle" font-size="11" fill="var(--svg-muted)">任意层级若 P=0 或违反 R/W、U/S、NX 权限，CPU 立即将出错地址存入 CR2 并触发 #PF (向量 14)</text>
</svg>
```

### PTE 关键标志位与三大控制寄存器

每个页表项的高位保存对齐的物理页基址（低 12 位必为 0），刚好腾出 12 位存放硬件权限标志（x86-64 最高位 `bit 63` 还有 `NX` 不可执行位）：

| 标志位 | 位置（x86-32） | 含义与 OS 核心用途 |
| --- | --- | --- |
| **`P`** (Present) | `bit 0` | `1` 有效；`0` 访问立即触发 `#PF`（按需分页、Swap 换出基石） |
| **`R/W`** (Read/Write) | `bit 1` | `0` 只读、`1` 可写（保护 `.text` 代码段与实现 COW 写时复制） |
| **`U/S`** (User/Supervisor) | `bit 2` | `0` 仅 Ring 0 内核可访问；`1` 用户态也可访问 |
| **`A`** (Accessed) | `bit 5` | 硬件每次读/写该页自动置 `1`（供第 7 章 Clock/LRU 置换算法读取） |
| **`D`** (Dirty) | `bit 6` | 硬件每次写入该页自动置 `1`（换出磁盘前判断要不要回写） |
| **`NX/XD`** | `bit 63` (PAE/64) | 禁止执行该页（防栈溢出 Shellcode 攻击） |

三个核心控制寄存器共同掌管分页：`CR0.PG`（`bit 31`）开启分页总闸（**开启瞬间前必须做好内核所在区域的恒等映射 Identity Map**，否则写完 `CR0` 的下一条取指指令立刻崩毁）；`CR2` 保存最近一次 `#PF` 的虚拟地址；`CR3` 保存顶级页目录物理基址。写驱动或内核模块时，记住一个硬规则：**改了 PTE，就要让对应的 TLB 项失效**；只改内存不够，CPU 可能还在用旧的翻译结果。

## TLB、PCID 优化与 `#PF` 缺页异常全流程

如果每次指令取指和内存读写都要串行跑 4 次 DRAM 访存（四级页表），内存性能会暴跌 **5 倍**！CPU 内置的高速相联缓存 **TLB（Translation Lookaside Buffer）** 直接记住最近用过的"虚拟页号 → 物理页帧号"映射。

定量计算**有效内存访问时间（EMAT）**：设 TLB 命中耗时 `1 ns`，一次 DRAM 访存 `80 ns`，TLB 命中率为 `h`。在 x86-64 四级页表下，未命中需要 4 次走表 + 1 次真正读写数据 = 5 次访存：

$$
\text{EMAT} = h (t_{\text{tlb}} + t_{\text{mem}}) + (1 - h)(t_{\text{tlb}} + 5 t_{\text{mem}})
$$

<details>
<summary>数学推导（可选看）：EMAT 公式、命中率敏感性与多级页表代价</summary>

设 TLB 命中耗时 $t_{\text{tlb}}$，一次 DRAM 访问耗时 $t_{\text{mem}}$，命中率 $h$。命中时：查 TLB + 访问数据 1 次；未命中时：查 TLB + 走 4 级页表 4 次 + 访问数据 1 次，共 5 次 DRAM 访问。因此：

$$
\text{EMAT} = h(t_{\text{tlb}} + t_{\text{mem}}) + (1-h)(t_{\text{tlb}} + 5t_{\text{mem}})
$$

代入 $t_{\text{tlb}} = 1\text{ ns}$、$t_{\text{mem}} = 80\text{ ns}$：命中分支为 81 ns，未命中分支为 401 ns，可化简为 $\text{EMAT} = 401 - 320h$。

- $h = 0.99$：$401 - 316.8 = 84.2\text{ ns}$；
- $h = 0.80$：$401 - 256 = 145.0\text{ ns}$。

反过来，若要求 EMAT 只比命中分支高 10%（约 89.1 ns），可解出 $h \ge 97.5\%$。这就是 TLB 很小时，随机访存、频繁切换地址空间会明显掉性能的原因；大页把一条 TLB 项覆盖的 4 KB 变成 2 MB，等于在相同 TLB 容量下把覆盖范围放大 512 倍。

</details>

- 当命中率 `99%`：EMAT 约 `84.2 ns`（损耗仅 5% 左右）；
- 当进程频繁切换刷新 `CR3` 导致命中率跌到 `80%`：EMAT 约 `145.0 ns`（慢了接近一倍）。

这正是为何每次切进程写 `CR3` 都很昂贵——**默认写 `CR3` 会清空整个 TLB**。现代 x86-64 引入了 **PCID（Process-Context Identifier，12 位进程标签，放在 `CR3[11:0]`）**（ARM 上叫 `ASID`），为每条 TLB 项打上进程 ID，切进程时只需令 `CR3` bit 63 = 1（不刷 TLB）就能让多个进程的映射安全共存！此外 **HugePage（2 MB / 1 GB 大页）**也能把 512 个 4 KB 映射压缩成一条 TLB 项，大幅提高数据库/JVM 的命中率。

<details>
<summary>数学推导（可选看）：64 GB 数据库的页表账本与大页覆盖倍数</summary>

按 4 KB 页、x86-64 每 PTE 8 B 计算：64 GB 需要

$$
\frac{64 \times 2^{30}}{2^{12}} = 2^{24} = 16{,}777{,}216
$$

个 PTE，页表本身占 $16{,}777{,}216 \times 8\text{ B} = 128\text{ MB}$，而且遍历页表还要额外访存。

改用 2 MB 大页（$2^{21}$ 字节）：$64\text{ GB} / 2\text{ MB} = 32{,}768$ 项，页表元数据降到 $32{,}768 \times 8\text{ B} = 256\text{ KB}$。TLB 侧，同样一条 TLB 项覆盖的地址范围扩大 $2\text{ MB} / 4\text{ KB} = 512$ 倍。

代价也要知道：2 MB 大页要求 2 MB 对齐、物理连续，内存碎片化时分配可能失败；透明大页（THP）在后台合并和拆分时也会带来延迟抖动。生产环境要结合 `/sys/kernel/mm/transparent_hugepage/enabled` 与压测结果决定，而不是"一律打开"。

</details>

### `#PF` 缺页异常（向量 14）处理全流程与错误码解码

当硬件触发 `#PF` 时，CPU 将出错虚拟地址写入 **`CR2`**，并压入 32 位错误码 `err`。其最低 3 位 `U/S | W/R | P`（`bit2, bit1, bit0`）的组合精准揭示了异常起因：

| 错误码 `bit[2:0]` | `U` (来源) | `W` (读写) | `P` (存在) | 典型内核诊断与处理路径 |
| --- | --- | --- | --- | --- |
| `000` (`0`) | 内核态 | 读 | 不存在 | 内核解引用未映射地址（通常 Bug → Oops/Panic） |
| `010` (`2`) | 内核态 | 写 | 不存在 | 内核写入未映射区域（如 `vmalloc` 同步缺项或空指针） |
| `011` (`3`) | 内核态 | 写 | 存在 | 内核写只读页（受 `CR0.WP=1` 保护阻止覆盖只读代码段） |
| `100` (`4`) | 用户态 | 读 | 不存在 | 合法**按需分页/文件缺页**，或越界非法读 → `SIGSEGV` |
| `101` (`5`) | 用户态 | 读 | 存在 | 越权访问内核专属页（`U/S=0`）→ 立刻 **`SIGSEGV`** |
| `110` (`6`) | 用户态 | 写 | 不存在 | 栈自动向下增长 / 匿名内存首次写入分配零页 |
| `111` (`7`) | 用户态 | 写 | 存在 | **写时复制（COW）触发点**，或非法改写 `.text` → `SIGSEGV` |

内核 `page_fault_handler` 依次分流：

1. **查 VMA（虚拟内存区域）**：如果 `CR2` 不落在进程任何合法 VMA（如解引用 `NULL` 或越界），直接发 **`SIGSEGV`** 杀死进程。
2. **`P=0`（页不在内存）**：属于**合法按需分页（Demand Paging）**或文件/Swap 换出页。内核分配物理页帧、若为文件映射则从磁盘读入、填充 PTE 并置 `P=1`，然后 **`iret` 重试刚才那条出错指令**（Fault 语义！）。
3. **`P=1 && W=1`（写只读合法页）**：检查是否 **COW 写时复制页**——若是，分配新页拷贝并改 `R/W=1`、执行 `invlpg` 刷新单条 TLB 后重试指令；否则（如试图改写 `.text` 代码段）仍发 `SIGSEGV`。

排障时有个很容易混淆的点：**用户态看到的 `SIGSEGV` 并不等于"没有映射"**。可能是没有 VMA、可能是 VMA 存在但权限不够、也可能是 `mmap` 的文件长度不够导致的 `SIGBUS`。`dmesg` 里通常会打印出错的虚拟地址和错误码，结合 `/proc/<pid>/maps` 就能判断属于哪一类。

### 工程进阶：高半核映射、`kmalloc` vs `vmalloc`、大页与五级页表

在真实的 Linux 与 64 位内核中，分页设计还有四项极其重要的工程演化：

1. **高半核（Higher-Half Kernel）**：教学内核第 1–3 章为了简单直接把内核放在虚拟地址 `0x00100000` 恒等映射；但真实 Linux/Windows 会把内核统一映射到高地址（x86-32 从 `0xC0000000` 起，x86-64 从 `0xFFFF800000000000` 起）。这样所有用户进程都能从干净的 `0x00400000` 开始排布，不用跟内核抢低地址，且所有进程共享同一批顶级内核页表项。
2. **`kmalloc` vs `vmalloc`**：`kmalloc`（源自 Buddy + Slab）保证返回的内存**物理地址与虚拟地址双连续**，适用于 DMA 硬件传输与高频小对象；而 `vmalloc` 申请的巨型缓冲（如加载 50 MB 内核模块）只保证**虚拟地址连续**、物理页帧可以零散分布，通过动态改写内核页表拼接而成，避免了碎片化下大块物理连续申请失败。**记住这条面试高频对比：DMA 要物理连续，用 `kmalloc`；大块不要求连续，用 `vmalloc`。**
3. **2 MB / 1 GB 大页（HugePage / `PS` 位）**：在页目录项 `PD` 中置位 `PS (bit 7)` 可直接跳过最底层 `PT`，将 2 MB 连续物理内存映射成**单一页表项**！数据库、JVM、DPDK 等场景常通过大页降低 TLB miss 与页表遍历开销；代价是内存对齐与碎片要求高，见上面的折叠推导。
4. **五级页表与多核 TLB Shootdown**：当服务器内存突破 `64 TB`、48 位规范地址（256 TB 虚拟空间）捉襟见肘时，x86-64 引入了 **5 级页表（LA57，新增 `P4D` 级）**把虚拟地址扩展到 57 位（128 PB）。而在多核机器上，当线程 A 执行 `munmap` 解除某共享页映射时，仅在本核执行 `invlpg` 远远不够——其他核心的 TLB 里可能还缓存着旧映射！内核必须向其他相关核发送 **TLB Shootdown IPI** 核间中断并等待全部应答完成，才敢把该物理页放回空闲池，否则会造成极其恐怖的跨核 Use-After-Free！这也是高并发多线程程序频繁 `mmap`/`munmap` 时出现毛刺的一个重要来源。

### 深入本质：如何不关闭分页动态修改任意进程页表？

初学者在编写第 2 章的 `fork` 或本章的 `map_page` 时常遇到一个"先有鸡还是先有蛋"的问题：开启分页后，**CPU 发出的每一条访存指令都要走虚拟地址翻译**，可是新分配的物理页表地址 `pa` 本身是**物理地址**，C 语言指针没法直接解引用它来填 `pt[ptx]`！真实操作系统通常采用三种经典手法化解：

- **线性直映区（Direct Map / Identity Map）**：像 Linux x86-64 一样，启动时就把所有物理内存线性映射到一段固定内核虚拟偏移区（如 `phys_to_virt(pa) = pa + PAGE_OFFSET`）；教学内核直接用 `0–128 MB` 恒等映射，使虚拟地址数值等于物理地址数值，拿到 `pa` 直接强转指针读写。
- **递归页表（Recursive Page Table）**：把页目录最后一个槽位 `PD[1023]` 指向页目录**自己**！这样访问特定高地址区间就能绕一圈自动把任何级别的页表本身当成普通内存页来读写，省掉全部额外映射开销（32 位 Windows 与早期 Rust/教学内核最爱此技巧）。
- **临时映射（`kmap_atomic`）**：在 32 位机器物理内存大于 1 GB（高端内存 ZONE_HIGHMEM）放不下直映区时，Linux 预留少量固定槽位，随用随映射单个页帧，读写完立刻解除。

这三种手法本质上都在解决"内核需要一把能访问物理页帧的虚拟地址扳手"的问题；理解这一点，再看 Linux 的 `PAGE_OFFSET`、`kmap`、`vmalloc` 就不会觉得是魔法。

## 完整可运行代码：32 位内核 `memory.c` 与 `paging.c` 核心实现

下面的代码源自真实教学内核骨架，展示如何按地址升序组织物理页空闲链表 `kalloc`/`kfree`、支持连续多页的 `kmalloc`，以及为每个进程建立独立页目录并开启 `CR0.PG`。它不能作为普通用户态程序直接运行，需要放进教学内核（第 1 章工程）的 `kernel/` 目录，在 `kernel_main` 中调用 `mem_init`、`paging_init`，再用 QEMU 启动观察串口日志。

```c
/* kernel/memory_paging.c —— 物理页 free-list、连续 kmalloc 与两级页表管理 */
#include "types.h"
#include "x86.h"

#define PAGE_SIZE 4096U
#define PGROUNDUP(a)   (((a) + PAGE_SIZE - 1) & ~(PAGE_SIZE - 1))
#define PGROUNDDOWN(a) ((a) & ~(PAGE_SIZE - 1))

#define PTE_P  0x001U   /* Present */
#define PTE_RW 0x002U   /* Read/Write */
#define PTE_US 0x004U   /* User accessible */

/* 链表节点直接嵌入空闲物理页的首 4 字节，零额外元数据开销 */
struct run {
    struct run *next;
};

static struct run *free_list = 0;
extern uint8_t _end[];              /* 链接脚本导出的内核镜像末尾 */

static void kfree_page_sorted(uint32_t pa) {
    struct run *node = (struct run *)pa;
    struct run **pp = &free_list;
    /* 保持地址升序插入，便于 kmalloc 扫描物理连续页 */
    while (*pp && (uint32_t)(*pp) < pa)
        pp = &(*pp)->next;
    node->next = *pp;
    *pp = node;
}

void mem_init(uint32_t mem_upper_kb) {
    uint32_t start = PGROUNDUP((uint32_t)_end);
    uint32_t end   = PGROUNDDOWN(0x00100000U + mem_upper_kb * 1024U);
    for (uint32_t pa = start; pa < end; pa += PAGE_SIZE)
        kfree_page_sorted(pa);
}

/* O(1) 分配一页 4 KB 对齐物理内存并清零（防信息泄露给新进程） */
void *kalloc(void) {
    struct run *r = free_list;
    if (!r) return 0;
    free_list = r->next;
    uint32_t *p = (uint32_t *)r;
    for (int i = 0; i < 1024; i++) p[i] = 0;
    return (void *)r;
}

void kfree(void *va) {
    uint32_t pa = (uint32_t)va;
    if ((pa & 0xFFFU) != 0) return;
    kfree_page_sorted(pa);
}

/* 连续多页分配（头页记录总页数，返回次页保证 4 KB 对齐） */
void *kmalloc_pages(uint32_t bytes) {
    uint32_t data_pages = (bytes + PAGE_SIZE - 1) / PAGE_SIZE;
    uint32_t need = data_pages + 1;
    struct run **prev_ptr = &free_list;

    while (*prev_ptr) {
        struct run *head = *prev_ptr;
        struct run *cur = head;
        uint32_t count = 1;
        while (count < need && cur->next &&
               (uint32_t)cur->next == (uint32_t)cur + PAGE_SIZE) {
            cur = cur->next;
            count++;
        }
        if (count == need) {
            *prev_ptr = cur->next;            /* 整段摘除 */
            *(uint32_t *)head = need;         /* 首字记录总页数供 kfree_pages 归还 */
            return (void *)((uint32_t)head + PAGE_SIZE);
        }
        prev_ptr = &head->next;
    }
    return 0;
}

/* ---- 两级页表建立与开启 CR0.PG ---- */
static uint32_t k_pgdir[1024]  __attribute__((aligned(4096)));
static uint32_t k_pt[32][1024] __attribute__((aligned(4096))); /* 覆盖 128 MB */

void paging_init(uint32_t mem_upper_kb) {
    uint32_t total_mb = (1024U + mem_upper_kb) / 1024U;
    uint32_t ntables = (total_mb + 3U) / 4U;
    if (ntables > 32) ntables = 32;

    /* 恒等映射：虚拟地址 == 物理地址，确保开 PG 瞬间内核代码不断流 */
    for (uint32_t t = 0; t < ntables; t++) {
        for (uint32_t i = 0; i < 1024; i++) {
            uint32_t pa = (t * 1024U + i) << 12;
            k_pt[t][i] = pa | PTE_P | PTE_RW;
        }
        k_pgdir[t] = ((uint32_t)k_pt[t]) | PTE_P | PTE_RW;
    }

    asm volatile("mov %0, %%cr3" : : "r"((uint32_t)k_pgdir) : "memory");
    uint32_t cr0;
    asm volatile("mov %%cr0, %0" : "=r"(cr0));
    cr0 |= 0x80000000U;                       /* 置位 PG，从下条指令起全走 MMU */
    asm volatile("mov %0, %%cr0" : : "r"(cr0) : "memory");
}

/* 在指定页目录中将虚拟页 va 映射到物理页 pa，并按需分配二级页表 */
int map_page(uint32_t *pgdir, uint32_t va, uint32_t pa, uint32_t flags) {
    uint32_t pdx = (va >> 22) & 0x3FFU;
    uint32_t ptx = (va >> 12) & 0x3FFU;
    uint32_t *pt;

    if (pgdir[pdx] & PTE_P) {
        pt = (uint32_t *)(pgdir[pdx] & ~0xFFFU);
    } else {
        pt = (uint32_t *)kalloc();
        if (!pt) return -1;
        pgdir[pdx] = ((uint32_t)pt) | PTE_P | PTE_RW | (flags & PTE_US);
    }
    pt[ptx] = (pa & ~0xFFFU) | (flags & 0xFFFU) | PTE_P;
    asm volatile("invlpg (%0)" : : "r"(va) : "memory"); /* 仅刷新单条 TLB */
    return 0;
}
```

在 QEMU 128 MB 虚拟机启动初始化并执行 `paging_init` 与 `map_page` 后，串口预期日志：

```text
[ch06] paging enabled: identity-mapped 32 page tables (128 MB), CR0.PG=1
[ch06] kalloc free pool: 0x00130000 .. 0x07fe0000 (32432 pages = 126.7 MB)
[ch06] map_page va=0x01000000 -> pa=0x00130000 (P|RW|US) OK
```

这段代码里最值得你带走的三个细节：`kalloc` 清零是为了不把上一个进程的数据泄露给新进程；`map_page` 里 `pgdir[pdx]` 的 `flags & PTE_US` 要一路传到页目录项，否则用户态访问会 `#PF`；最后一行 `invlpg` 是修改映射后的必做动作。真实内核里这三件事都有更复杂的封装，但本质没有变。

## 面试高频与速查

- **Q：虚拟内存到底解决了什么问题？** A：五个关键词——隔离（进程之间互不可见）、按需（用到才分配物理页）、共享（共享库/COW/共享内存只存一份）、映射文件与设备（`mmap`）、超额承诺（overcommit，先记账后兑现）。面试时每个词配一个例子最稳，比如"两个进程同时 `mmap` 同一个 `.so`，物理内存只有一份只读代码页"。
- **Q：既然有 TLB，为什么还需要多级页表？** A：两者解决不同问题。多级页表解决"稀疏地址空间太占内存"；TLB 解决"页表遍历太慢"。TLB 没命中的时候仍然要按多级页表走表。
- **Q：多级页表为什么能省内存？** A：地址空间是稀疏的，未使用的区间在上一级表项里就是 `P=0`，不需要分配下一级页表；单级页表则要为每个进程预分配覆盖整个地址空间的表。
- **Q：进程切换为什么昂贵？** A：切页表（写 `CR3`）+ TLB 刷新/失效 + 缓存和分支预测器被污染 + 调度器开销。PCID/ASID 可以避免刷空 TLB，但地址空间切换和缓存污染仍然存在；这也是为什么"线程切换比进程切换便宜"。
- **Q：缺页异常是中断还是异常？** A：是同步异常（fault），由当前指令触发，处理完会重试同一条指令。它既可能是正常的按需分页/COW，也可能是非法访问。不要和时钟中断这种异步事件混为一谈。
- **Q：为什么 COW 能省内存？** A：`fork` 后父子页表都指向同一物理页并标只读；只有真正写入时才触发 `#PF` 复制一页。读多写少（比如 `fork` 后立刻 `exec`）时几乎不需要复制。
- **Q：为什么权限检查要求每一级都设 `U/S`？** A：x86 的页表遍历会逐级检查权限，目录项和页表项都要放行。只在叶级 PTE 设 `U/S=1`，上层 PDE 忘了设，用户态照样 `SIGSEGV`。这是教学内核最常见的坑之一。
- **Q：`kmalloc` 和 `vmalloc` 怎么选？** A：`kmalloc` 物理连续，适合 DMA 和小对象；`vmalloc` 只保证虚拟连续，适合大块、对物理连续性无要求的缓冲。`vmalloc` 需要改页表，分配和访问都有额外开销，别滥用。
- **Q：大页一定更快吗？** A：不一定。大页减少 TLB miss 和页表遍历，但要求物理连续、对齐，可能增加内存浪费和分配延迟；THP 在内存碎片化时还会触发后台合并/拆分抖动。数据库、JVM、DPDK 这类大内存、访问规律的负载收益明显，小内存或随机稀疏访问要实测。
- **Q：`SIGSEGV` 和 `SIGBUS` 有什么区别？** A：`SIGSEGV` 多是无映射或权限不符；`SIGBUS` 常是"映射存在但后备文件没有对应数据"，典型场景是 `mmap` 一个文件后访问超过文件当前长度的区域（第 7 章会再提）。

### 一句话记住

- 虚拟内存 = 隔离 + 按需 + 共享 + 映射，不是"把硬盘当内存"这么简单。
- 页表是稀疏数组，多级页表是按需展开的基数树；TLB 只是它的缓存。
- 改 PTE 不刷 TLB，等于改了账本不通知前台；多核还要 TLB Shootdown。
- 缺页不是错误，是内核合法的工作方式；真正的错误是 VMA 或权限检查不过。
- 大页和 PCID 是"用更少的 TLB 项覆盖更多地址、更少刷新"，收益看负载。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 执行 `write_cr0(cr0 \| 0x80000000)` 瞬间三重故障重启 | 开启分页前未对当前内核指令所在地址（及显存/栈）做好恒等映射 | 先建好覆盖内核代码与数据的恒等页表，再加载 `CR3` 并置位 `CR0.PG` |
| 页目录或页表地址未按 4 KB 对齐，映射完全错乱 | CPU 默认 `CR3`/PDE 高 20 位才是页表基址，低 12 位被硬件当成标志位丢弃 | 静态表必须加 `__attribute__((aligned(4096)))`；动态分配严格使用 `kalloc()` |
| 用户态访问自己已映射的页仍报 `#PF` | `PTE` 置了 `U/S=1`，但上层 **`PDE`（目录项）忘了置 `U/S=1`**！ | x86 要求从顶级到叶级的**每一级表项**同时允许 `U/S=1` 与 `R/W=1` |
| 修改了某个 PTE 的权限或物理地址，程序却还读写旧物理页 | 修改后忘记执行 `invlpg` 刷新陈旧 TLB 缓存项 | 任何映射变更/撤销后执行 `invlpg (va)`（多核场景还需发 IPI 做 TLB Shootdown） |
| 先 `mem_init()` 挂入 128 MB 空闲页再开分页，写首 4 字节崩溃 | 若早期只恒等映射了前 4 MB，写入 `0x00400000` 以上空闲页会触发 `#PF` | 按 `mem_upper` 探测容量把实际存在的物理内存全数恒等映射后再串链表 |
| `ps` 显示 VSZ 几十 GB、`free` 却还剩很多，误以为内存泄漏 | VSZ 包含未映射到物理页的虚拟地址区间与大量 `mmap` 保留；物理占用看 RSS，且 `buff/cache` 可回收 | 看 `RSS`、`/proc/<pid>/smaps_rollup`、`/proc/meminfo` 的 `MemAvailable`，不要用 VSZ 判断泄漏 |
| 多线程服务做大量 `mmap`/`munmap` 后 P99 抖动，CPU 不高 | `mmap_lock` 争抢、跨核 TLB Shootdown、页表页反复分配回收 | 复用缓冲区/内存池；批量映射；用 `perf` 看内核符号；评估 `madvise`/大页 |
| `SIGSEGV` 日志里地址看着"很合理"但进程还是挂 | 地址落在 VMA 内但权限不对（只读、NX、`U/S=0`），或 `mmap` 越界 | 对照 `/proc/<pid>/maps` 权限位与 `dmesg` 的错误码，确认是映射/权限/COW 哪一类 |

### 排错命令与定位步骤

下面是一套从"现象"到"根因"的排查顺序，适用于 Linux 服务器（部分文件需要 root 或 `perf` 权限；内核版本不同字段名可能略有差异）：

```bash
# 1) 先分清虚拟地址空间与物理占用：VSZ、RSS、页表、Swap 各有多少
ps -o pid,vsz,rss,nlwp,comm -p <pid>
grep -E 'VmSize|VmRSS|VmPTE|VmSwap|Threads' /proc/<pid>/status

# 2) 看映射分布：哪段地址占用最大？权限是什么？
cat /proc/<pid>/smaps_rollup
pmap -x <pid> | sort -k3 -n | tail -n 10

# 3) 看缺页与 TLB：minflt/majflt 是否异常，TLB miss 是否偏高
awk '{print "minflt="$10, "majflt="$12}' /proc/<pid>/stat
perf stat -e page-faults,dTLB-load-misses,dTLB-store-misses -p <pid> -- sleep 5

# 4) 看内核日志：段错误地址、OOM、页表/大页警告
dmesg -T | grep -Ei 'segfault|page fault|oom|out of memory|hugepage' | tail -n 20

# 5) 看全局物理内存、页表和伙伴系统水位
grep -E 'MemAvailable|PageTables|HugePages|AnonPages' /proc/meminfo
cat /proc/buddyinfo
cat /sys/kernel/mm/transparent_hugepage/enabled
```

定位时按这个顺序问自己：**是地址空间的问题（VMA/权限/映射）还是物理内存的问题（RSS/缺页/回收）？** 前者去 `/proc/<pid>/maps`、`dmesg`、`gdb` 找；后者去 `/proc/<pid>/smaps_rollup`、`perf`、`/proc/vmstat` 找。`/proc/<pid>/stat` 的第 10 字段是 `minflt`、第 12 字段是 `majflt`；`majflt` 持续增长通常意味着页面真的从磁盘/Swap 读回，比 `minflt` 更值得警惕（第 7 章会展开）。

### 工程实践建议

- **监控指标别只看 RSS**：同时记录 `PageTables`、`majflt`、`pgmajfault`、`VmSwap` 和 `MemAvailable`；容器场景还要看 cgroup 的 `memory.current`/`memory.events`（第 9 章）。
- **大页是调优项，不是默认答案**：数据库/JVM/DPDK 这类大内存、访问密集的进程值得压测后启用；小进程或碎片化严重的机器上，2 MB 大页可能分配失败或增加尾延迟。
- **减少运行时映射抖动**：避免在请求路径上频繁 `mmap`/`munmap`；热路径用内存池、`madvise(MADV_DONTNEED)` 回收冷页、必要时用 `MAP_POPULATE` 预热。
- **写内核/驱动时把三件事做成检查表**：启动前恒等映射、每一级 PTE 权限、修改后 `invlpg`/TLB Shootdown；多核上漏掉第三步就是随机 Use-After-Free。
- **安全基线**：代码段只读 + NX，栈不可执行，`mprotect` 改权限后确保 TLB 刷新；别为了"性能"把 `U/S` 或 `W^X` 放开。

## 实战小任务

**目标**：用 20–30 分钟写两个小工具——一个纯 Python 的地址切分/EMAT/Buddy 计算器（任何系统可跑），一个 Linux 下的缺页观测脚本；把本章最容易"看懂了但算不对"的三个数字（页表索引、EMAT、缺页次数）亲手算一遍。

### 步骤

1. 新建目录 `vm-lab`，保存下面两个脚本，放在同一目录。
2. 先运行 `addr_tools.py`，核对地址切分、EMAT 表与 Buddy 结果。
3. 在 Linux 上运行 `page_touch.py 16` 与 `page_touch.py 64`，观察匿名页首次触碰产生的 minor fault 数量。
4. 对比两次结果，解释为什么 64 MB 的缺页数约是 16 MB 的 4 倍，以及为什么匿名页首次写入不是 major fault。

`addr_tools.py`（纯标准库，Windows/macOS/Linux 都能跑）：

```python
# addr_tools.py —— x86 地址切分 / EMAT / Buddy 计算器（纯标准库）
def split_x86_32(va: int):
    return (va >> 22) & 0x3FF, (va >> 12) & 0x3FF, va & 0xFFF

def split_x86_64(va: int):
    # 9+9+9+9+12：返回 (pml4, pdpt, pd, pt, offset)
    return tuple((va >> s) & 0x1FF for s in (39, 30, 21, 12)) + (va & 0xFFF,)

def emat(h: float, tlb_ns: float = 1.0, mem_ns: float = 80.0, levels: int = 4) -> float:
    hit = tlb_ns + mem_ns                 # TLB 命中：查表 + 访存 1 次
    miss = tlb_ns + (levels + 1) * mem_ns # 未命中：查表 + levels 次页表 + 访存 1 次
    return h * hit + (1 - h) * miss

def buddy(pfn: int, order: int):
    size = 1 << order
    partner = pfn ^ size
    return partner, min(pfn, partner)     # (伙伴 PFN, 合并后的起始 PFN)

if __name__ == "__main__":
    pdx, ptx, off = split_x86_32(0x12345678)
    print(f"x86-32 0x12345678 -> PDX={pdx}(0x{pdx:03x}) PTX={ptx}(0x{ptx:03x}) OFF={off}(0x{off:03x})")
    print("x86-64 0x00007FFF12345678 ->", [f"0x{x:03x}" for x in split_x86_64(0x00007FFF12345678)])
    for h in (0.99, 0.95, 0.90, 0.80):
        print(f"h={h:.2f} EMAT={emat(h):.2f} ns")
    print("buddy(pfn=8, order=2) ->", buddy(8, 2))
    print("buddy(pfn=24, order=3) ->", buddy(24, 3))
```

`page_touch.py`（Linux；`resource` 与 `mmap` 的行为依赖操作系统）：

```python
# page_touch.py —— 匿名 mmap 每页写 1 字节，观察 minor fault 与物理页增长
import mmap, resource, sys

mb = int(sys.argv[1]) if len(sys.argv) > 1 else 16
size = mb * 1024 * 1024
before = resource.getrusage(resource.RUSAGE_SELF).ru_minflt
m = mmap.mmap(-1, size)            # 匿名映射：只登记 VMA，不立刻分配物理页
for off in range(0, size, 4096):   # 每 4 KB 触碰一次
    m[off:off + 1] = b"x"
after = resource.getrusage(resource.RUSAGE_SELF).ru_minflt
print(f"size={mb} MB, pages={size // 4096}, minor_fault_delta={after - before}")
```

运行：

```bash
python3 addr_tools.py
python3 page_touch.py 16
python3 page_touch.py 64
```

### 预期输出

```text
x86-32 0x12345678 -> PDX=72(0x048) PTX=837(0x345) OFF=1656(0x678)
x86-64 0x00007FFF12345678 -> ['0x0ff', '0x1fc', '0x091', '0x145', '0x678']
h=0.99 EMAT=84.20 ns
h=0.95 EMAT=97.00 ns
h=0.90 EMAT=113.00 ns
h=0.80 EMAT=145.00 ns
buddy(pfn=8, order=2) -> (12, 8)
buddy(pfn=24, order=3) -> (16, 16)
size=16 MB, pages=4096, minor_fault_delta=4096
size=64 MB, pages=16384, minor_fault_delta=16384
```

`page_touch.py` 的 delta 可能有个位数到几十的偏差（解释器本身也会有少量缺页），在 5% 以内都算正常。

### 验收标准

- `addr_tools.py` 的输出与预期一致：`PDX=72`、`PTX=837`、`OFF=1656`；`h=0.99` 时 EMAT 为 `84.20 ns`；`buddy(8, 2)` 的伙伴是 `12`、`buddy(24, 3)` 合并后从 `16` 开始。
- `page_touch.py` 的 `minor_fault_delta` 与 `pages` 基本相等（16 MB 约 4096，64 MB 约 16384，允许 5% 误差）。
- 能用一句话解释：为什么匿名映射的首次写入是 **minor** fault（分配并清零物理页，不需要磁盘 I/O），以及为什么 64 MB 的缺页数约是 16 MB 的 4 倍（页数随字节数线性增长）。
- 能指出 EMAT 从 `84.2 ns` 涨到 `145.0 ns` 的原因：命中率从 99% 掉到 80%，每次 miss 多走 4 次页表访存。

### 可选扩展

- 把 `split_x86_32` 改成读取 `/proc/self/maps` 中的一行地址，验证某段映射落在哪个页目录项。
- 在 Linux 上改用 `mmap.mmap(fd, ...)` 映射一个真实文件，比较文件已在 Page Cache 与刚 `echo 3 > /proc/sys/vm/drop_caches` 后的 `majflt` 差异。
- 用 `perf stat -e dTLB-load-misses` 对比 4 KB 页与 2 MB 大页（需要 `mmap(MAP_HUGETLB)` 或 THP 环境）的 TLB miss，观察大页的收益与分配失败时的回退行为。

## 本章小结

- 物理内存的分配分两层：Buddy 按 2 的幂次块管理页帧、用异或找伙伴合并；Slab/Slub 在 Buddy 之上切小对象，消除内部碎片并降低高频分配开销。
- 多级页表是"稀疏数组的按需树"：32 位是 10+10+12，x86-64 是 9+9+9+9+12；地址切分用移位和掩码就能手算，页表内存开销取决于实际映射的区间数量。
- PTE 的 `P/R/W/U/S/A/D/NX` 是硬件和内核之间的权限与状态协议；`CR3` 指向顶级页表，`CR2` 记录缺页地址，`CR0.PG` 是分页总闸。
- TLB 把"虚拟页号 → 物理页帧号"缓存在 CPU 里；命中率对性能极其敏感，PCID/ASID 与大页是减少刷新和提高覆盖的两大手段。
- `#PF` 是同步异常：内核查 VMA、按需分配、处理 COW，然后重试指令；`SIGSEGV` 只是用户态看到的最终结果，真正原因要去 `dmesg`、`maps`、`smaps` 里找。
- 遇到内存问题先分清"虚拟地址空间"与"物理占用"；遇到 `SIGSEGV` 先分清"无映射"、"无权限"、"文件后备不足"；遇到性能问题先看 `majflt`、TLB miss 和 `PageTables`。

下一章会接着回答：当物理页帧真的耗尽时，内核该把谁换出去、怎么判断系统已经在抖动、以及 `mmap` 和 OOM Killer 在真实服务里怎么表现。

## 动手练习与思考题

1. **x86-64 四级页表手工切分**：请将规范虚拟地址 `0x0000_7FFF_1234_5678` 切分为 `PML4`、`PDPT`、`PD`、`PT` 四级索引（十进制与十六进制）以及页内偏移 `Offset`。

<details>
<summary>参考答案与解题思路</summary>

按位宽 `9 + 9 + 9 + 9 + 12` 从低位向右取：

- `Offset` (`[11:0]`): `0x678`（`1656`）
- `PT` (`[20:12]`): `(0x7FFF12345678 >> 12) & 0x1FF` = `0x145`（`325`）
- `PD` (`[29:21]`): `(0x7FFF12345678 >> 21) & 0x1FF` = `0x091`（`145`）
- `PDPT` (`[38:30]`): `(0x7FFF12345678 >> 30) & 0x1FF` = `0x1FC`（`508`）
- `PML4` (`[47:39]`): `(0x7FFF12345678 >> 39) & 0x1FF` = `0x0FF`（`255`）

验证：高 16 位为 `0x0000`，与 `bit 47 = 0` 一致，属于合法的用户空间规范地址。做题时用"从低位往高位切"的顺序最不容易错；想加速可以先用 Python 的 `split_x86_64` 跑一遍再手算对照。

</details>

2. **TLB 有效访问时间（EMAT）计算**：假设某系统采用 3 级页表，TLB 查找耗时 `2 ns`，主存单次访问耗时 `100 ns`。若要求 EMAT 不超过 `120 ns`，TLB 命中率 `h` 至少需要达到多少？

<details>
<summary>参考答案与解题思路</summary>

3 级页表下未命中需访问 3 次页表 + 1 次目标数据 = 4 次主存。列式：

$$
\text{EMAT} = h(2 + 100) + (1 - h)(2 + 400) = 402 - 300h \le 120
$$

解得：

$$
300h \ge 282 \implies h \ge \mathbf{94.0\%}
$$

思路要点：先写"命中分支"和"未命中分支"两个耗时，再按概率加权。注意题目说的是"3 级页表"，未命中时主存访问是 3 + 1 = 4 次，而不是 5 次。

</details>

3. **Buddy 伙伴合并计算**：某 Buddy 系统当前有一块起始 PFN 为 `24`、大小为 `8` 页（`order = 3`）的块被释放。请问它的唯一伙伴块的起始 PFN 是多少？如果该伙伴也空闲，合并后的大块起始 PFN 与 `order` 各是多少？

<details>
<summary>参考答案与解题思路</summary>

`order = 3` 对应 $2^3 = 8$ 页。利用异或公式：

$$
\text{buddy\_pfn} = 24 \oplus 8 = \text{11000}_2 \oplus \text{01000}_2 = \text{10000}_2 = \mathbf{16}
$$

因此伙伴块是 PFN `16..23`。合并后的大块起始 PFN 取两者较小值 **`16`**，阶升级为 **`order = 4`**（16 页，覆盖 `16..31`）。

思路要点：异或的对象是"块的页数" `2^order`，不是 order 本身；合并后起始 PFN 总是较小（对齐）的那个，阶数加一。

</details>

4. **多级页表省内存算例**：在 x86-32（4 KB 页）下，某小进程仅使用最低 1 MB 代码/数据以及顶部 `0xBFFFF000` 处的 4 KB 栈。比较"单级扁平页表"与"两级页表"各自需要消耗多少字节的页表内存？

<details>
<summary>参考答案与解题思路</summary>

- **单级扁平页表**：无论进程用几字节，都要分配完整 `2^20` 项 × 4 B = **`4 MB`**。
- **两级页表**：仅需 1 张页目录（`4 KB`）+ 映射 0–4 MB 的 1 张页表（覆盖 1 MB 代码/数据，`4 KB`）+ 映射 `0xBFC00000–0xBFFFFFFF` 的 1 张页表（覆盖栈顶，`4 KB`）= 共 **`12 KB`**，节省了 **99.7%**！

思路要点：两级页表按"4 MB 虚拟区间"分配二级页表；栈在 `0xBFC00000` 附近，和低地址不共用同一张二级页表，所以需要两张二级页表。若栈地址和代码在同一个 4 MB 区间内，则只需要 8 KB。

</details>
