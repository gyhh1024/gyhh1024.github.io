---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 6
series_title: 操作系统
tags: [操作系统, 虚拟内存, 页表TLB]
title: 操作系统 06 · 物理内存管理、多级页表与 TLB
summary: 拆解物理页帧 free-list、Buddy 伙伴系统与 Slab/Slub 分配器，精确推导 x86 两级与 x86-64 四级页表切分、PTE 标志位、TLB/PCID 与缺页异常全流程。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 比较物理页帧管理三种范式（位图、空闲链表、Buddy 伙伴系统）的时间/空间复杂度与碎片控制，并解释内核为何还需在页分配器之上叠加 Slab/Slub 小对象分配器。
- 对任意 32 位或 48 位（x86-64）虚拟地址手工切分各级页表索引与页内偏移，计算单级页表 vs 多级按需页表的内存占用。
- 逐位解释 PTE 关键标志位（`P`, `R/W`, `U/S`, `A`, `D`, `NX/XD`）与 `CR0/CR2/CR3` 寄存器职责，推演恒等映射（Identity Map）在开启 `CR0.PG` 瞬间的必要性。
- 利用 TLB 命中率计算有效内存访问时间（EMAT），说明进程切换刷 TLB 的高昂代价及 `PCID` / `ASID` 如何化解。
- 完整走通 `#PF`（向量 14）缺页异常处理流程，区分非法访问 `SIGSEGV`、按需分配与写时复制。

**前置知识**：已掌握 [第 1 章](operating-systems-01-boot-protected-mode.md) 的 Multiboot `mem_upper` 内存交接、[第 2 章](operating-systems-02-process-threads.md) 的独立地址空间与 COW，以及 [第 3 章](operating-systems-03-interrupt-syscall.md) 的 `#PF` 异常框架。

## 物理内存管理：Free-list、Buddy 与 Slab

内核刚从 GRUB 的 `EBX`（`mem_upper`）或 BIOS `E820` 拿到可用物理 RAM 地图时，面对的只是一段从 `_end`（内核镜像末尾）一直延伸到内存顶部（如 `128 MB`）的裸字节区间。内核必须先把内存切分成 **4 KB 页帧（Page Frame）**，解决两个层次的分配问题：

1. **大块/按页分配**：给用户进程、页表、内核栈提供单页或物理连续的 $2^k$ 页。
2. **小对象高频分配**：内核本身频繁申请几十字节的 `struct proc`、`struct inode`、`sk_buff`，若每申请 64 字节都给一整页 4 KB，内部碎片浪费高达 **98.4%**！

### 对比：Free-list、位图、Buddy 伙伴系统

| 方案 | 单页分配/释放 | 物理连续多页 | 元数据开销 | 外部碎片抗性 | 代表系统 |
| --- | --- | --- | --- | --- | --- |
| **位图（Bitmap）** | $O(N)$ 扫描 | 连续 0 扫描 | 每 32 页 1 B | 弱 | 教学早期内核 |
| **空闲链表（Free-list）** | **$O(1)$** 头取/头插 | 需升序扫描 | **0 B**（指针藏空闲页首 4/8 B） | 弱 | xv6 / os-tutorial |
| **Buddy 伙伴系统** | 均摊 $O(\log N)$ | **天然支持 $2^k$ 页** | 每阶链表 + 状态位 | **强（自动合并相邻伙伴）** | **Linux 物理页分配器** |

**Buddy 伙伴系统**的精妙之处在于用“二分拆解 + 异或找伙伴”解决连续内存合并：把可用物理页按块大小 $2^0, 2^1, \dots, 2^{10}$ 页（4 KB 到 4 MB）挂入 11 条空闲链表 `free_area[order]`。若申请 1 页而阶 0 为空，则从阶 1 拆出一对互为“伙伴”的 2 页（返回前 1 页，后 1 页挂回阶 0）；释放时只需把页帧号 PFN 与块大小做一次异或：

$$
\text{buddy\_pfn} = \text{pfn} \oplus 2^{\text{order}}
$$

例如 `order = 2`（4 页块）的块起始 PFN 为 `8`（`1000_2`），它的唯一伙伴就是 `8 ^ 4 = 12`（`1100_2`）。如果伙伴也空闲，立刻合并成 `order = 3` 的 8 页块并继续向上递归合并！

注意**为什么只有“对齐且大小相等的伙伴”才能合并**：假如 PFN `4..7` 和 `8..11` 虽然物理相邻，但 `4` 的 `order=2` 伙伴是 `4 ^ 4 = 0`（而不是 `8`！）。这个严格约束虽然偶尔带来轻微的合并滞后，却换来了极为关键的**确定性 $O(1)$ 伙伴定位**——内核无需扫描链表，单凭一条位异或指令就能精准命中合并候选人。

### Slab / Slub 小对象分配器

Linux 在 Buddy 之上叠加了 **Slab / Slub 分配器**（如图 6-1）：它一次性从 Buddy 批发几页（称为一个 Slab），把整块切成等长槽位（例如专门缓存 `task_struct`、`dentry`、`kmalloc-64`、`kmalloc-128`）。释放对象时不归还给 Buddy，而是挂回本地 CPU 缓存链，既消灭了内部碎片，又让高频内核对象保持**预构造热缓存状态**。

从工程演化看，早期 Solaris 与 Linux 2.6 的 **SLAB** 维护了复杂的每 CPU 对象数组队列和着色偏置（Cache Coloring）元数据，在大规模内存机器上管理开销偏重；现代 Linux 默认的 **SLUB** 大幅精简了元数据，直接利用 `struct page` 中的空闲指针字段串联对象槽位，不仅内存占用更小，还提供了 `slabinfo` 调试与红区越界检测（`slub_debug=FZP`）能力，成为服务器与嵌入式领域的双料主力。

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

在 32 位系统上，4 GB 地址空间按 4 KB（$2^{12}$）分页，共 $2^{20} = 1{,}048{,}576$ 个虚拟页。若采用单级扁平页表（每项 4 B），**每个进程**即使只运行一个 100 KB 的 `hello world`，也要白白烧掉 `4 MB` 页表内存；并发 1000 个进程就浪费 4 GB！

**多级页表（本质是把稀疏数组变成基数树 Radix Tree）**彻底解决了这个问题：只有真正被使用的 4 MB/2 MB 地址区间才需要动态分配下一级页表，未映射的巨大空洞在顶级表项里标为 `P=0` 即可，零内存开销！

- **x86-32 两级页表（`10 + 10 + 12`）**：`CR3` 指向 4 KB 对齐的页目录（1024 项 × 4 B）。
- **x86-64 四级页表（`9 + 9 + 9 + 9 + 12`，共 48 位规范虚拟地址）**：`CR3` 指向 PML4（512 项 × 8 B），每级 512 项占 1 页 4 KB。高 16 位 `[63:48]` 必须做符号扩展（`bit 47` 复制到高 16 位），形成用户空间 `0x0000_0000_0000_0000 ~ 0x0000_7FFF_FFFF_FFFF`（低 128 TB）与内核空间 `0xFFFF_8000_0000_0000 ~ 0xFFFF_FFFF_FFFF_FFFF`（高 128 TB）。

让我们手算一个 **x86-32 虚拟地址 `0x12345678`** 的硬件切分过程：
1. 转为二进制：`0001_0010_00 | 11_0100_0101 | 0110_0111_1000`
2. 页目录索引 `PDX = (vaddr >> 22) & 0x3FF = 0x048`（十进制 `72`）
3. 页表索引 `PTX = (vaddr >> 12) & 0x3FF = 0x345`（十进制 `837`）
4. 页内偏移 `OFF = vaddr & 0xFFF = 0x678`（十进制 `1656`）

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

三个核心控制寄存器共同掌管分页：`CR0.PG`（`bit 31`）开启分页总闸（**开启瞬间前必须做好内核所在区域的恒等映射 Identity Map**，否则写完 `CR0` 的下一条取指指令立刻崩毁）；`CR2` 保存最近一次 `#PF` 的虚拟地址；`CR3` 保存顶级页目录物理基址。

## TLB、PCID 优化与 `#PF` 缺页异常全流程

如果每次指令取指和内存读写都要串行跑 4 次 DRAM 访存（四级页表），内存性能会暴跌 **5 倍**！CPU 内置的高速相联缓存 **TLB（Translation Lookaside Buffer）** 直接记住最近用过的 `虚拟页号 → 物理页帧号` 映射。

定量计算**有效内存访问时间（EMAT）**：设 TLB 命中耗时 $t_{\text{tlb}} = 1\text{ ns}$，一次 DRAM 访存 $t_{\text{mem}} = 80\text{ ns}$，TLB 命中率 $h$。在 x86-64 四级页表下（未命中需 4 次走表 + 1 次真正读写数据 = 5 次访存）：

$$
\text{EMAT} = h (t_{\text{tlb}} + t_{\text{mem}}) + (1 - h)(t_{\text{tlb}} + 5 t_{\text{mem}})
$$

- 当 $h = 99\%$：$\text{EMAT} = 0.99 \times 81 + 0.01 \times 401 = 80.19 + 4.01 = \mathbf{84.20\text{ ns}}$（损耗仅 5%！）
- 当进程频繁切换刷新 `CR3` 导致 $h$ 跌到 $80\%$：$\text{EMAT} = 0.8 \times 81 + 0.2 \times 401 = 64.8 + 80.2 = \mathbf{145.0\text{ ns}}$（慢了接近一倍！）

这正是为何每次切进程写 `CR3` 都很昂贵——**默认写 `CR3` 会清空整个 TLB**。现代 x86-64 引入了 **PCID（Process-Context Identifier，12 位进程标签，放在 `CR3[11:0]`）**（ARM 上叫 `ASID`），为每条 TLB 项打上进程 ID，切进程时只需令 `CR3` bit 63 = 1（不刷 TLB）就能让多个进程的映射安全共存！此外 **HugePage（2 MB / 1 GB 大页）**也能把 512 个 4 KB 映射压缩成一条 TLB 项，大幅提高数据库/JVM 的命中率。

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

### 工程进阶：高半核映射、`kmalloc` vs `vmalloc`、大页与五级页表

在真实的 Linux 与 64 位内核中，分页设计还有四项极其重要的工程演化：

1. **高半核（Higher-Half Kernel）**：教学内核第 1–3 章为了简单直接把内核放在虚拟地址 `0x00100000` 恒等映射；但真实 Linux/Windows 会把内核统一映射到高地址（x86-32 从 `0xC0000000` 起，x86-64 从 `0xFFFF800000000000` 起）。这样所有用户进程都能从干净的 `0x00400000` 开始排布，不用跟内核抢低地址，且所有进程共享同一批顶级内核页表项。
2. **`kmalloc` vs `vmalloc`**：`kmalloc`（源自 Buddy + Slab）保证返回的内存**物理地址与虚拟地址双连续**，适用于 DMA 硬件传输与高频小对象；而 `vmalloc` 申请的巨型缓冲（如加载 50 MB 内核模块）只保证**虚拟地址连续**、物理页帧可以零散分布，通过动态改写内核页表拼接而成，避免了碎片化下大块物理连续申请失败。
3. **2 MB / 1 GB 大页（HugePage / `PS` 位）**：在页目录项 `PD` 中置位 `PS (bit 7)` 可直接跳过最底层 `PT`，将 2 MB 连续物理内存映射成**单一页表项**！算一笔账：一个 64 GB 的内存数据库（如 Redis/PostgreSQL）若用 4 KB 小页，需占用 $16{,}777{,}216$ 个 PTE（光页表就占 **128 MB**！）且远超普通 CPU ~1536 条的 TLB 容量；改用 2 MB 大页后仅需 `32,768` 项，TLB 覆盖容量瞬间放大 **512 倍**！
4. **五级页表与多核 TLB Shootdown**：当服务器内存突破 `64 TB`、48 位规范地址（256 TB 虚拟空间）捉襟见肘时，x86-64 引入了 **5 级页表（LA57，新增 `P4D` 级）**把虚拟地址扩展到 57 位（128 PB）。而在多核机器上，当线程 A 执行 `munmap` 解除某共享页映射时，仅在本核执行 `invlpg` 远远不够——其他核心的 TLB 里可能还缓存着旧映射！内核必须向其他相关核发送 **TLB Shootdown IPI** 核间中断并等待全部应答完成，才敢把该物理页放回空闲池，否则会造成极其恐怖的跨核 Use-After-Free！

### 深入本质：如何不关闭分页动态修改任意进程页表？

初学者在编写第 2 章的 `fork` 或本章的 `map_page` 时常遇到一个“先有鸡还是先有蛋”的问题：开启分页后，**CPU 发出的每一条访存指令都要走虚拟地址翻译**，可是新分配的物理页表地址 `pa` 本身是**物理地址**，C 语言指针没法直接解引用它来填 `pt[ptx]`！真实操作系统通常采用三种经典手法化解：
- **线性直映区（Direct Map / Identity Map）**：像 Linux x86-64 一样，启动时就把所有物理内存线性映射到一段固定内核虚拟偏移区（如 `phys_to_virt(pa) = pa + PAGE_OFFSET`）；教学内核直接用 `0–128 MB` 恒等映射，使虚拟地址数值等于物理地址数值，拿到 `pa` 直接强转指针读写。
- **递归页表（Recursive Page Table）**：把页目录最后一个槽位 `PD[1023]` 指向页目录**自己**！这样访问特定高地址区间就能绕一圈自动把任何级别的页表本身当成普通内存页来读写，省掉全部额外映射开销（32 位 Windows 与早期 Rust/教学内核最爱此技巧）。
- **临时映射（`kmap_atomic`）**：在 32 位机器物理内存大于 1 GB（高端内存 ZONE_HIGHMEM）放不下直映区时，Linux 预留少量固定槽位，随用随映射单个页帧，读写完立刻解除。

## 完整可运行代码：32 位内核 `memory.c` 与 `paging.c` 核心实现

下面的代码源自真实教学内核骨架，展示如何按地址升序组织物理页空闲链表 `kalloc`/`kfree`、支持连续多页的 `kmalloc`，以及为每个进程建立独立页目录并开启 `CR0.PG`。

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 执行 `write_cr0(cr0 \| 0x80000000)` 瞬间三重故障重启 | 开启分页前未对当前内核指令所在地址（及显存/栈）做好恒等映射 | 先建好覆盖内核代码与数据的恒等页表，再加载 `CR3` 并置位 `CR0.PG` |
| 页目录或页表地址未按 4 KB 对齐，映射完全错乱 | CPU 默认 `CR3`/PDE 高 20 位才是页表基址，低 12 位被硬件当成标志位丢弃 | 静态表必须加 `__attribute__((aligned(4096)))`；动态分配严格使用 `kalloc()` |
| 用户态访问自己已映射的页仍报 `#PF` | `PTE` 置了 `U/S=1`，但上层 **`PDE`（目录项）忘了置 `U/S=1`**！ | x86 要求从顶级到叶级的**每一级表项**同时允许 `U/S=1` 与 `R/W=1` |
| 修改了某个 PTE 的权限或物理地址，程序却还读写旧物理页 | 修改后忘记执行 `invlpg` 刷新陈旧 TLB 缓存项 | 任何映射变更/撤销后执行 `invlpg (va)`（多核场景还需发 IPI 做 TLB Shootdown） |
| 先 `mem_init()` 挂入 128 MB 空闲页再开分页，写首 4 字节崩溃 | 若早期只恒等映射了前 4 MB，写入 `0x00400000` 以上空闲页会触发 `#PF` | 按 `mem_upper` 探测容量把实际存在的物理内存全数恒等映射后再串链表 |

## 本章小结

本章贯通了操作系统管理物理与虚拟内存的两大核心引擎：在物理侧，Buddy 伙伴系统用异或合并消除连续页外部碎片，Slab/Slub 以按需对象池消除小对象内部碎片；在虚拟侧，x86 两级与 x86-64 四级页表把稀疏地址空间压缩为按需基数树，配合 `P`/`R/W`/`U/S`/`A`/`D` 标志位、高速 TLB/PCID 与 `#PF` 异常，赋予每个进程安全隔离且看似无限的私有空间。

既然物理内存总有耗尽的一天，当所有物理帧都被占满、又来了新的缺页异常时该请谁出去？这正是 **第 7 章（页面置换、工作集、`mmap` 与 OOM）** 的核心内容。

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

验证：高 16 位为 `0x0000`，与 `bit 47 = 0` 一致，属于合法的用户空间规范地址。

</details>

2. **TLB 有效访问时间（EMAT）计算**：假设某系统采用 3 级页表，TLB 查找耗时 `2 ns`，主存单次访问耗时 `100 ns`。若要求 EMAT 不超过 `120 ns`，TLB 命中率 $h$ 至少需要达到多少？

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

</details>

3. **Buddy 伙伴合并计算**：某 Buddy 系统当前有一块起始 PFN 为 `24`、大小为 `8` 页（`order = 3`）的块被释放。请问它的唯一伙伴块的起始 PFN 是多少？如果该伙伴也空闲，合并后的大块起始 PFN 与 `order` 各是多少？

<details>
<summary>参考答案与解题思路</summary>

`order = 3` 对应 $2^3 = 8$ 页。利用异或公式：

$$
\text{buddy\_pfn} = 24 \oplus 8 = \text{11000}_2 \oplus \text{01000}_2 = \text{10000}_2 = \mathbf{16}
$$

因此伙伴块是 PFN `16..23`。合并后的大块起始 PFN 取两者较小值 **`16`**，阶升级为 **`order = 4`**（16 页，覆盖 `16..31`）。

</details>

4. **多级页表省内存算例**：在 x86-32（4 KB 页）下，某小进程仅使用最低 1 MB 代码/数据以及顶部 `0xBFFFF000` 处的 4 KB 栈。比较“单级扁平页表”与“两级页表”各自需要消耗多少字节的页表内存？

<details>
<summary>参考答案与解题思路</summary>

- **单级扁平页表**：无论进程用几字节，都要分配完整 $2^{20}$ 项 × 4 B = **`4 MB`**。
- **两级页表**：仅需 1 张页目录（`4 KB`）+ 映射 0–4 MB 的 1 张页表（覆盖 1 MB 代码/数据，`4 KB`）+ 映射 `0xBFC00000–0xBFFFFFFF` 的 1 张页表（覆盖栈顶，`4 KB`）= 共 **`12 KB`**，节省了 **99.7%**！

</details>
