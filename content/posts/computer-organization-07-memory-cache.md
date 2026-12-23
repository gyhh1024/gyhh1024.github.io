---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 7
series_title: 计算机组成原理
tags: [计算机组成原理, Cache, DRAM, 局部性, AMAT, MESI, 伪共享]
title: 计算机组成原理 07 · 存储器层次、DRAM 与 Cache 底层机制
summary: 对比 SRAM/DRAM 物理结构与行列复用，拆解组相联 Cache 地址映射、PLRU 替换、写回与 AMAT 计算，并用状态机透视 MESI 缓存一致性与伪共享。
---

## 本章目标与前置知识

第 6 章结尾我们亲眼目睹：即便 AVX2 算力暴增 8 倍，一旦数组超出片上缓存，性能仍会被死死按在 **DRAM 内存墙（Memory Wall）**上——CPU 算一次加法只需 **0.3 ns**，而跑一趟主存 DRAM 却要干等 **60~100 ns**（相差 200 多拍！）。解决这道鸿沟的唯一武器是利用**局部性原理**搭起的多级存储器层次结构。学完本章，你应当能够：

- 解释 **6T SRAM** 与 **1T1C DRAM** 的晶体管物理差异，说明为何 DRAM 需要破坏性读出重写、周期刷新（`tREFI`）以及 RAS/CAS 行列地址复用。
- 熟练拆分物理地址的 `Tag | Set Index | Block Offset` 位宽，绘制 4 路组相联 Cache 硬件查找通路，区分强制/容量/冲突三类（3C）缺失。
- 掌握 LRU、二叉树伪 LRU（Tree-PLRU）替换与写回（Write-Back + Dirty Bit）/写直达（Write-Through）策略，定量计算多层 Cache 的 **AMAT**。
- 用 **MESI 四态状态机**追踪多核 Cache 一致性嗅探协议，定位并彻底修复多线程代码里的**伪共享（False Sharing）**性能杀手。
- 实现一个可配置参数（容量、块大小、相联度、LRU、写回）的 C 语言 Cache 模拟器，并通过行/列优先实验量化空间局部性。

**前置知识**：第 1 章的二进制位宽与功耗/延迟概念；第 5 章哈佛 L1 I/D-Cache 与流水线停顿概念。

## 存储器金字塔：SRAM 与 DRAM 的物理宿命

如果全用最快的存储器造 32 GB 内存，芯片成本足以买下一栋别墅；如果全用最便宜的存储器，CPU 一辈子都在等数据。因此计算机搭出了一座从快到慢、从贵到廉的金字塔：

| 层级 | 介质技术 | 典型容量（每核/系统） | 访问延迟 | 典型角色 |
| --- | --- | :---: | :---: | --- |
| 寄存器堆 | 多端口 DFF | 数百 B ~ KB | 0.25~0.5 ns (1 拍) | 运算操作数暂存 |
| L1 I/D-Cache | 6T SRAM | 32~64 KB / 核 | ~1 ns (3~4 拍) | 指令/数据一级缓存 |
| L2 Cache | 6T SRAM | 256 KB~2 MB / 核 | ~3~5 ns (10~14 拍) | 核内私有统一缓存 |
| L3 Cache (LLC) | 6T SRAM | 16~96 MB（共享） | ~12~20 ns (35~50 拍) | 多核末级共享缓存 |
| 主存 DRAM | 1T1C 电容 | 16~256 GB | ~60~100 ns (180+ 拍) | 物理内存 |
| NVMe SSD | NAND Flash | 1~8 TB | ~50~100 µs | 持久化块存储 |

**为什么 SRAM 快而贵、DRAM 便宜却慢？**
- **SRAM（静态随机存取存储器）**：每个比特由 **6 个晶体管（6T）**构成一对交叉耦合的反相器，只要通电状态就死锁不动，**无需刷新**、读写极快，但 6 个管子占面积大、功耗高，只配做片上 Cache。
- **DRAM（动态随机存取存储器）**：每个比特缩减成**区区 1 个 NMOS 晶体管 + 1 个微小电容（1T1C）**，密度比 SRAM 高出数倍至十倍！代价极其沉重：
  1. **漏电与刷新**：电容电荷几毫秒就会漏光，控制器必须每隔 `tREFI`（如 3.9~7.8 µs）强制逐行读出充电刷新一遍（一般要求每 64 ms 全部刷新一轮）。
  2. **破坏性读出**：读一个比特相当于把微弱电容接到长长的位线上做电荷共享，读完电容就被放空了，必须靠感应放大器（Sense Amplifier）**立刻原样写回**。
  3. **行列地址复用（RAS/CAS）**：为了省封装引脚，地址拆成行地址（`RAS`）和列地址（`CAS`）分两次送入。整行（如 8 KB）先被读进 **Row Buffer**——如果下次访存恰好还在同一行（Row Buffer Hit），延迟骤减；如果换了行（Row Conflict），必须先 Precharge 预充电再 Activate 激活新行，延迟暴增。

## 局部性原理与 Cache 地址映射

Cache 之所以在只占主存 0.1% 容量的前提下仍能拿下 **95%~99%** 的命中率，全凭程序与生俱来的两个规律：
- **时间局部性（Temporal Locality）**：刚访问过的数据很快还会再访问（如循环变量、栈顶局部变量）。
- **空间局部性（Spatial Locality）**：刚访问过的地址附近的数据很快也会被访问（如顺序遍历数组）。

因此，Cache 与 DRAM 之间**从不按单个字节搬运**，而是以**缓存行（Cache Line / Block，现代主流为 64 字节）**为单位整体拉取。当你读取 `a[0]` 时，硬件顺手把 `a[0]..a[15]`（16 个 `int`）整块搬进了 Cache——这就是为什么 C 语言二维数组按**行优先**遍历（步长 4B）能吃满空间局部性，而按**列优先**跨行跳跃（步长 = 一整行）会造成几乎每次访存都 Cache Miss！

### 物理地址的三段拆分：`Tag | Index | Offset`

设物理地址总位宽 $A$ 位，Cache 总数据容量 $C$ 字节，每块（缓存行）$B = 2^b$ 字节，相联度为 $E$ 路（$E=1$ 为**直接映射 Direct-Mapped**；$1 < E < C/B$ 为 **$E$ 路组相联 Set-Associative**；所有块全塞进 1 组即 $S=1$ 为**全相联 Fully-Associative**）。于是组数 $S = \dfrac{C}{B \cdot E} = 2^s$，地址从低到高严格切为三段：

$$
b = \log_2 B \;\text{(Offset)}, \qquad s = \log_2 \frac{C}{B \cdot E} \;\text{(Set Index)}, \qquad t = A - s - b \;\text{(Tag)}
$$

**经典手算算例**：32 位物理地址，**32 KB L1 Cache**，缓存行 **64 B**，**8 路组相联**。
- 块内偏移 $b = \log_2 64 = \mathbf{6}$ 位（`[5:0]`）。
- 组数 $S = 32768 / (64 \times 8) = 64$ 组 $\implies$ 组索引 $s = \log_2 64 = \mathbf{6}$ 位（`[11:6]`）。
- 标记位 $t = 32 - 6 - 6 = \mathbf{20}$ 位（`[31:12]`）。

> [!TIP]
> 顺带发现一个惊艳的硬件巧合！上面算出的 `Index + Offset = 6 + 6 = 12` 位，恰好对应 **4 KB 虚拟内存页内偏移（$2^{12} = 4096$）**！这意味着低 12 位在虚实地址翻译前后**完全不变**！现代 CPU 正是借此实现 **VIPT（Virtually Indexed, Physically Tagged）**——在查 **TLB（转译后备缓冲器）**把高 20 位虚拟页号 VPN 翻译成物理页号 PPN 的同时，就已经并行用低 12 位把 L1 Cache 那一组的 8 路 Tag 和数据全读出来了，零等待完成对比！
>
> **那如果 `Index + Offset > 12` 位呢？**（例如 64 KB 8 路 L1，`s=7, b=6`，合计 13 位！）此时第 12 位（虚拟地址的 `VA[12]`）在翻译前后可能会改变，导致同一个物理页帧在不同进程中以两个不同的虚拟地址映射到**两个不同的 Cache Set**，造成**同义别名（Synonym / Aliasing）**数据不一致！操作系统必须靠**页着色（Page Coloring）**约束虚拟页与物理页的低位匹配，或者硬件主动做反向索引检查来彻底消除别名隐患。

```svg
<!-- caption: 图 7-1：4 路组相联 Cache 地址拆分（Tag / Set Index / Block Offset）与组内并行比较通路 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="285" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">4 路组相联 Cache 查找通路（并行比对 4 个 Tag → 路选择 MUX → 字抽取）</text>

  <!-- Address bar at top -->
  <rect x="130" y="42" width="260" height="32" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <text x="260" y="62" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">Tag (t 位)</text>
  <rect x="392" y="42" width="130" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="457" y="62" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">Set Index (s 位)</text>
  <rect x="524" y="42" width="110" height="32" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="579" y="62" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">Offset (b 位)</text>

  <!-- Set Index decoder arrow -->
  <polyline points="457,74 457,96 150,96 150,114" fill="none" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <polygon points="145,110 150,120 155,110" fill="var(--svg-accent)"/>
  <text x="304" y="91" text-anchor="middle" font-size="10.5" fill="var(--svg-accent)">选中唯一 1 组 (Set #k)，同时读出该组 4 路</text>

  <!-- Four Ways inside selected Set -->
  <g font-family="var(--font-mono)" font-size="10.5">
    <!-- Way 0 -->
    <rect x="64" y="122" width="212" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
    <text x="90" y="140" text-anchor="middle" fill="var(--svg-muted)">W0</text>
    <line x1="112" y1="122" x2="112" y2="150" stroke="var(--svg-border)"/>
    <text x="128" y="140" text-anchor="middle" fill="var(--svg-ink)">V|D</text>
    <line x1="146" y1="122" x2="146" y2="150" stroke="var(--svg-border)"/>
    <text x="178" y="140" text-anchor="middle" fill="var(--svg-rose)">Tag0</text>
    <line x1="210" y1="122" x2="210" y2="150" stroke="var(--svg-border)"/>
    <text x="243" y="140" text-anchor="middle" fill="var(--svg-teal)">Data0</text>

    <!-- Way 1 -->
    <rect x="64" y="156" width="212" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="90" y="174" text-anchor="middle" font-weight="700" fill="var(--svg-green)">W1</text>
    <line x1="112" y1="156" x2="112" y2="184" stroke="var(--svg-green)"/>
    <text x="128" y="174" text-anchor="middle" fill="var(--svg-ink)">1|0</text>
    <line x1="146" y1="156" x2="146" y2="184" stroke="var(--svg-green)"/>
    <text x="178" y="174" text-anchor="middle" font-weight="700" fill="var(--svg-green)">Tag1✓</text>
    <line x1="210" y1="156" x2="210" y2="184" stroke="var(--svg-green)"/>
    <text x="243" y="174" text-anchor="middle" font-weight="700" fill="var(--svg-green)">Data1</text>

    <!-- Way 2 -->
    <rect x="64" y="190" width="212" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
    <text x="90" y="208" text-anchor="middle" fill="var(--svg-muted)">W2</text>
    <line x1="112" y1="190" x2="112" y2="218" stroke="var(--svg-border)"/>
    <text x="128" y="208" text-anchor="middle" fill="var(--svg-ink)">V|D</text>
    <line x1="146" y1="190" x2="146" y2="218" stroke="var(--svg-border)"/>
    <text x="178" y="208" text-anchor="middle" fill="var(--svg-rose)">Tag2</text>
    <line x1="210" y1="190" x2="210" y2="218" stroke="var(--svg-border)"/>
    <text x="243" y="208" text-anchor="middle" fill="var(--svg-teal)">Data2</text>

    <!-- Way 3 -->
    <rect x="64" y="224" width="212" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
    <text x="90" y="242" text-anchor="middle" fill="var(--svg-muted)">W3</text>
    <line x1="112" y1="224" x2="112" y2="252" stroke="var(--svg-border)"/>
    <text x="128" y="242" text-anchor="middle" fill="var(--svg-ink)">V|D</text>
    <line x1="146" y1="224" x2="146" y2="252" stroke="var(--svg-border)"/>
    <text x="178" y="242" text-anchor="middle" fill="var(--svg-rose)">Tag3</text>
    <line x1="210" y1="224" x2="210" y2="252" stroke="var(--svg-border)"/>
    <text x="243" y="242" text-anchor="middle" fill="var(--svg-teal)">Data3</text>
  </g>

  <!-- 4 parallel Tag Comparators -->
  <g font-family="var(--font-mono)" font-size="11" font-weight="700" text-anchor="middle">
    <rect x="330" y="122" width="54" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="357" y="140" fill="var(--svg-rose)">== ?</text>
    <rect x="330" y="156" width="54" height="28" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
    <text x="357" y="174" fill="var(--svg-green)">== 1</text>
    <rect x="330" y="190" width="54" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="357" y="208" fill="var(--svg-rose)">== ?</text>
    <rect x="330" y="224" width="54" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="357" y="242" fill="var(--svg-rose)">== ?</text>
  </g>

  <!-- Tag fanout line -->
  <polyline points="260,74 260,108 357,108 357,122" fill="none" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <line x1="276" y1="136" x2="328" y2="136" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="276" y1="170" x2="328" y2="170" stroke="var(--svg-green)" stroke-width="1.6"/>
  <line x1="276" y1="204" x2="328" y2="204" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <line x1="276" y1="238" x2="328" y2="238" stroke="var(--svg-ink)" stroke-width="1.2"/>

  <!-- OR gate for Hit -->
  <rect x="424" y="148" width="76" height="44" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="462" y="167" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">OR 汇总</text>
  <text x="462" y="183" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">Hit = 1</text>
  <line x1="384" y1="136" x2="424" y2="158" stroke="var(--svg-ink)" stroke-width="1.1"/>
  <line x1="384" y1="170" x2="424" y2="170" stroke="var(--svg-green)" stroke-width="1.6"/>
  <line x1="384" y1="204" x2="424" y2="180" stroke="var(--svg-ink)" stroke-width="1.1"/>
  <line x1="384" y1="238" x2="424" y2="186" stroke="var(--svg-ink)" stroke-width="1.1"/>

  <!-- Way Select MUX -->
  <polygon points="530,136 588,154 588,214 530,232" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="559" y="180" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">4:1</text>
  <text x="559" y="196" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">MUX</text>
  <polyline points="500,170 515,170 515,152 530,152" fill="none" stroke="var(--svg-green)" stroke-width="1.5"/>

  <!-- Offset byte select -->
  <rect x="618" y="156" width="114" height="54" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="675" y="178" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">块内字节抽取</text>
  <text x="675" y="196" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">送回 CPU 流水线</text>
  <line x1="588" y1="183" x2="616" y2="183" stroke="var(--svg-teal)" stroke-width="2"/>
  <polyline points="579,74 579,112 675,112 675,154" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="646" y="106" text-anchor="middle" font-size="10" fill="var(--svg-teal)">Offset[b-1:0]</text>

  <text x="380" y="271" text-anchor="middle" font-size="11" fill="var(--svg-muted)">说明：V=Valid 有效位，D=Dirty 脏位（写回策略用）；相联度 E 越大冲突越少，但比较器功耗与 MUX 延迟越高</text>
</svg>
```

**3C 缺失模型**帮助我们精准定位性能病根：
- **强制缺失（Compulsory / Cold Miss）**：数据第一次被访问，神仙也拦不住（缓解：增大块大小、硬件预取）。
- **容量缺失（Capacity Miss）**：工作集太大，连全相联 Cache 都装不下（缓解：加大容量或算法分块 Tiling）。
- **冲突缺失（Conflict Miss）**：总容量明明够，但多个热点地址恰好撞进同一个 Set（缓解：提高相联度或调整数据结构步长避开 2 的幂次对齐）。

## 替换策略、写策略与 AMAT 定量计算

### LRU vs Tree-PLRU

当某组已满且发生缺失时，必须踢掉一个牺牲块（Victim）：
- **LRU（Least Recently Used）**：踢掉最久没被访问的那一路。对 2 路只需 1 bit，但对 8 路精确 LRU 需要维护 $8! = 40320$ 种排列（16 bit+ 复杂比较电路）！
- **Tree-PLRU（伪 LRU 二叉树位图）**：工业界最爱！对 8 路只需 **7 个比特**组成 3 层二叉树节点，每个节点只记录“上次走的是左子树还是右子树”，驱逐时顺着“相反方向”走到底即可，开销 $O(E)$ 且命中率几乎逼近真 LRU！
- **警惕颠簸（Thrashing）**：若循环顺序访问 $E+1$ 个映射到同一组的块，LRU 的命中率会惨跌至 **0%**！

### 写策略两大经典组合

CPU 执行 `sw` 写入时面对两个正交抉择：
1. **命中时**：
   - **写直达（Write-Through）**：同时改 Cache 和下级内存（常配 Write Buffer 异步缓冲），逻辑简单但写带宽消耗大。
   - **写回（Write-Back）**：**只改 Cache 并把脏位 `Dirty = 1`**，直到该块将来被驱逐出组时才一次性写回下级内存！大幅省掉反复写同一局部变量的内存流量（现代 L1/L2/L3 标配）。
2. **缺失时**：
   - **写分配（Write-Allocate）**：先把整块读进 Cache 再修改（通常与 **Write-Back** 搭档）。
   - **非写分配（No-Write-Allocate）**：绕过 Cache 直接写下级内存（通常与 **Write-Through** 搭档）。

### 多层 AMAT 平均访存时间定量计算

$$
\mathrm{AMAT} = T_{\mathrm{hit},L1} + \mathrm{MR}_{L1} \times \Bigl(T_{\mathrm{hit},L2} + \mathrm{MR}_{L2,\mathrm{local}} \times \bigl(T_{\mathrm{hit},L3} + \mathrm{MR}_{L3,\mathrm{local}} \times T_{\mathrm{DRAM}}\bigr)\Bigr)
$$

（注意区分**局部缺失率** $\mathrm{MR}_{L2,\mathrm{local}} = \text{L2 缺失}/\text{L2 访问}$ 与全局缺失率 $\mathrm{MR}_{L2,\mathrm{global}} = \mathrm{MR}_{L1}\cdot\mathrm{MR}_{L2,\mathrm{local}}$！）

代入真实参数手算比较（设 $T_{L1}=1$ 拍、$\mathrm{MR}_{L1}=5\%$；$T_{L2}=10$ 拍、$\mathrm{MR}_{L2,\mathrm{local}}=20\%$；$T_{L3}=35$ 拍、$\mathrm{MR}_{L3,\mathrm{local}}=30\%$；$T_{\mathrm{DRAM}}=180$ 拍）：
- 仅 L1（假定 DRAM 100 拍）：$1 + 0.05 \times 100 = \mathbf{6.00}$ 拍。
- L1 + L2（DRAM 180 拍）：$1 + 0.05 \times (10 + 0.20 \times 180) = \mathbf{3.30}$ 拍。
- L1 + L2 + L3（DRAM 180 拍）：$1 + 0.05 \times (10 + 0.20 \times (35 + 0.30 \times 180)) = \mathbf{2.39}$ 拍。

硬件还会再叠加两记杀招隐藏缺失延迟：**MSHR（缺失状态保持寄存器，构建非阻塞 Cache）**允许同时飞出多笔 Cache Miss 实现访存级并行（MLP）；**硬件步长预取器（Prefetcher）**识别连续流访问并提前把下一块拉入 L1/L2。

**软件侧大杀器——矩阵乘法分块（Loop Tiling / Blocking）**：当做 $N \times N$ 矩阵乘法 $C = A \times B$（设 $N = 1024$，单个矩阵占 4 MB，远超 L1/L2 Cache）时，朴素 `i-j-k` 循环按列扫 `B` 会导致几乎每次读取 `B[k][j]` 都缺失。改成 `i-k-j` 可修复空间局部性，但若要同时榨干**时间局部性**，必须把大矩阵切成 $T \times T$ 的小块（例如 $T = 32$ 时三块合计 $3 \times 32^2 \times 4 = 12\,\text{KB}$，稳稳塞进 32 KB L1 Cache！），让每个搬进来的缓存行在被踢出去前反复参与 32 次乘加运算，缺失率直接从 $O(N^3)$ 骤降约 $T$ 倍（变为 $O(N^3 / (T \cdot B_{\mathrm{elems}}))$）！

## 多核 Cache 一致性：MESI 状态机与伪共享

每个 CPU 核心都有私有的 L1/L2 Cache。如果核 0 和核 1 同时缓存了变量 `x = 0`，核 0 把 `x` 改成了 `1`（写回策略只改自己 L1！），核 1 就会永远读到过期的 `0`！

**MESI 四态总线嗅探协议（Snooping Protocol）**在每个缓存行上贴一个 2 位状态标签，所有核心时刻监听共享互连总线上的广播事件（`BusRd` 读请求、`BusRdX` 独占写请求、`BusUpgr` 升级独占）：

- **M（Modified，已修改）**：全芯片**唯一副本**，且已被修改（`Dirty`），与主存不一致；若其他核发 `BusRd`，必须先提供/写回数据并降级为 `S`。
- **E（Exclusive，独占）**：全芯片**唯一副本**，与主存**一致（干净）**；本核将来要写它时**无需发任何总线广播**，直接静默升级为 `M`！
- **S（Shared，共享）**：多个核可能都持有干净副本，与主存一致；本核要写时必须先广播 `BusUpgr/BusRdX` 使其他核的副本全部**失效（I）**！
- **I（Invalid，无效）**：当前槽位数据作废。

```svg
<!-- caption: 图 7-2：多核 MESI 缓存一致性四态状态转移图（实线为本核读写 PrRd/PrWr，虚线为总线嗅探 BusRd/BusRdX） -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">MESI 缓存一致性四态协议状态机（每条 64B Cache Line 独立维护）</text>

  <defs>
    <marker id="arr7" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr7r" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr7g" markerWidth="7" markerHeight="6" refX="6" refY="3" orient="auto">
      <polygon points="0 0, 7 3, 0 6" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <!-- 4 States in Diamond/Square Layout -->
  <!-- M (top-left) -->
  <rect x="96" y="54" width="164" height="58" rx="10" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="2.2"/>
  <text x="178" y="79" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">M (Modified)</text>
  <text x="178" y="99" text-anchor="middle" font-size="11" fill="var(--svg-ink)">唯一且脏 (与主存不同)</text>

  <!-- E (top-right) -->
  <rect x="500" y="54" width="164" height="58" rx="10" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2.2"/>
  <text x="582" y="79" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">E (Exclusive)</text>
  <text x="582" y="99" text-anchor="middle" font-size="11" fill="var(--svg-ink)">唯一且干净 (可静默写)</text>

  <!-- S (bottom-right) -->
  <rect x="500" y="182" width="164" height="58" rx="10" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <text x="582" y="207" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">S (Shared)</text>
  <text x="582" y="227" text-anchor="middle" font-size="11" fill="var(--svg-ink)">多核只读共享且干净</text>

  <!-- I (bottom-left) -->
  <rect x="96" y="182" width="164" height="58" rx="10" fill="var(--svg-surface-alt)" stroke="var(--svg-muted)" stroke-width="2"/>
  <text x="178" y="207" text-anchor="middle" font-size="15" font-weight="700" fill="var(--svg-muted)" font-family="var(--font-mono)">I (Invalid)</text>
  <text x="178" y="227" text-anchor="middle" font-size="11" fill="var(--svg-ink)">无效 (未缓存/被作废)</text>

  <!-- E -> M: PrWr (silent, no bus traffic!) -->
  <line x1="500" y1="74" x2="262" y2="74" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr7g)"/>
  <text x="380" y="67" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">PrWr（静默升级，零总线流量！）</text>

  <!-- I -> M: PrWr / BusRdX -->
  <line x1="158" y1="182" x2="158" y2="114" stroke="var(--svg-ink)" stroke-width="1.8" marker-end="url(#arr7)"/>
  <text x="148" y="144" text-anchor="end" font-size="10" font-weight="600" fill="var(--svg-ink)">PrWr /</text>
  <text x="148" y="158" text-anchor="end" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">BusRdX</text>

  <!-- M -> I: BusRdX (flush) -->
  <line x1="198" y1="112" x2="198" y2="180" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <text x="206" y="142" font-size="10" font-weight="600" fill="var(--svg-rose)">BusRdX</text>
  <text x="206" y="156" font-size="9.5" fill="var(--svg-muted)">(写回/转发)</text>

  <!-- I -> E: PrRd (no other sharer) -->
  <line x1="252" y1="182" x2="508" y2="108" stroke="var(--svg-green)" stroke-width="1.7" marker-end="url(#arr7g)"/>
  <rect x="336" y="122" width="124" height="18" rx="3" fill="var(--svg-bg)"/>
  <text x="398" y="135" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-green)">PrRd (他核无副本)</text>

  <!-- M -> S: BusRd (flush) -->
  <line x1="260" y1="98" x2="506" y2="184" stroke="var(--svg-rose)" stroke-width="1.7" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <rect x="320" y="154" width="118" height="18" rx="3" fill="var(--svg-bg)"/>
  <text x="379" y="167" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-rose)">BusRd (提供数据降级)</text>

  <!-- I -> S: PrRd (other sharer exists) -->
  <line x1="260" y1="202" x2="498" y2="202" stroke="var(--svg-ink)" stroke-width="1.7" marker-end="url(#arr7)"/>
  <text x="380" y="196" text-anchor="middle" font-size="10" fill="var(--svg-ink)">PrRd / BusRd (他核有副本)</text>

  <!-- S -> I: BusRdX / BusUpgr -->
  <line x1="500" y1="224" x2="262" y2="224" stroke="var(--svg-rose)" stroke-width="1.7" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <text x="380" y="239" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">嗅探 BusRdX / BusUpgr（作废本核副本）</text>

  <!-- S -> M: PrWr / BusUpgr -->
  <polyline points="500,192 480,192 480,92 262,92" fill="none" stroke="var(--svg-ink)" stroke-width="1.4" opacity="0.65" marker-end="url(#arr7)"/>
  <text x="415" y="103" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-ink)">S→M: PrWr / BusUpgr</text>

  <!-- E -> S: BusRd -->
  <line x1="582" y1="112" x2="582" y2="180" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3" marker-end="url(#arr7r)"/>
  <text x="590" y="150" font-size="10" font-weight="600" fill="var(--svg-rose)">BusRd (降级共享)</text>

  <!-- Legend -->
  <text x="380" y="267" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">提示：S→I 还有 BusRdX；E→I 为嗅探 BusRdX（无须写回主存，因数据本就干净）</text>
</svg>
```

**伪共享（False Sharing）——多线程隐形杀手**：因为 MESI 的追踪粒度是**整条 64 字节缓存行**，而非单个 `int` 变量！如果线程 0 疯狂累加 `counters[0]`、线程 1 疯狂累加 `counters[1]`，两者逻辑上毫无关系，却**物理上挤在同一条 64B 缓存行里**！于是核 0 一写就把核 1 的行打成 `I`，核 1 一写又把核 0 的行打成 `I`——缓存行在两核 L1 之间疯狂“乒乓（Ping-Pong）”，多线程反而比单线程慢 5~10 倍！修复办法非常干脆：在 C11/C++17 中使用 **`alignas(64)`** 把热点每线程变量隔开在不同的缓存行上。

下表汇总了 MESI 全部状态×事件的精确转移矩阵，方便手推一致性考题与硬件验证时逐格查表：

| 当前状态 | `PrRd`（本核读） | `PrWr`（本核写） | 嗅探 `BusRd` | 嗅探 `BusRdX` | 嗅探 `BusUpgr` |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **`M`** | 命中 → `M` | 命中 → `M` | 写回/转发数据 → **`S`** | 写回/转发数据 → **`I`** | 不可能（唯一副本） |
| **`E`** | 命中 → `E` | **静默写** → **`M`** | 降级 → **`S`** | 作废（无需写回）→ **`I`** | 不可能（唯一副本） |
| **`S`** | 命中 → `S` | 发 `BusUpgr` → **`M`** | 保持 → `S` | 作废 → **`I`** | 作废 → **`I`** |
| **`I`** | 发 `BusRd` → `E`/`S` | 发 `BusRdX` → **`M`** | 无操作 → `I` | 无操作 → `I` | 无操作 → `I` |

## 完整可运行 C 程序：组相联 LRU 写回 Cache 模拟器与 AMAT

```c
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>

typedef struct {
    int valid, dirty;
    uint32_t tag;
    uint64_t last_used; /* 时间戳模拟精确 LRU */
} CacheLine;

typedef struct {
    int num_sets, ways, line_bytes;
    int off_bits, idx_bits;
    uint64_t clock, hits, misses, evictions, writebacks;
    CacheLine *lines;
} Cache;

static int log2_int(int x) { int k = 0; while ((1 << k) < x) k++; return k; }

static Cache cache_create(int size_b, int line_b, int ways) {
    Cache c = {0};
    c.line_bytes = line_b;
    c.ways = ways;
    c.num_sets = size_b / (line_b * ways);
    c.off_bits = log2_int(line_b);
    c.idx_bits = log2_int(c.num_sets);
    c.lines = (CacheLine *)calloc((size_t)(c.num_sets * ways), sizeof(CacheLine));
    return c;
}

static void cache_access(Cache *c, char op, uint32_t addr) {
    c->clock++;
    uint32_t idx = (addr >> c->off_bits) & (uint32_t)(c->num_sets - 1);
    uint32_t tag = addr >> (c->off_bits + c->idx_bits);
    CacheLine *set = &c->lines[idx * (uint32_t)c->ways];

    /* 1. 查找命中 */
    for (int w = 0; w < c->ways; w++) {
        if (set[w].valid && set[w].tag == tag) {
            c->hits++;
            set[w].last_used = c->clock;
            if (op == 'W') set[w].dirty = 1; /* 写回：仅置脏位 */
            return;
        }
    }
    /* 2. 缺失：优先找空槽，否则淘汰 LRU */
    c->misses++;
    int victim = -1;
    for (int w = 0; w < c->ways; w++) {
        if (!set[w].valid) { victim = w; break; }
    }
    if (victim == -1) {
        victim = 0;
        for (int w = 1; w < c->ways; w++) {
            if (set[w].last_used < set[victim].last_used) victim = w;
        }
        c->evictions++;
        if (set[victim].dirty) c->writebacks++; /* 脏块驱逐触发写回 */
    }
    set[victim].valid = 1;
    set[victim].tag = tag;
    set[victim].dirty = (op == 'W') ? 1 : 0; /* 写分配 */
    set[victim].last_used = c->clock;
}

static void run_trace(const char *label, int ways) {
    typedef struct { char op; uint32_t addr; } Access;
    static const Access trace[] = {
        {'R',0x0000},{'R',0x0004},{'R',0x0080},{'R',0x0100},
        {'W',0x0000},{'R',0x0080},{'R',0x0180},{'R',0x0000},
        {'W',0x0200},{'R',0x0204},{'R',0x0280},{'R',0x0000},
        {'R',0x0010},{'W',0x0014},{'R',0x0090},{'R',0x0110},
    };
    Cache c = cache_create(256, 16, ways);
    int n = (int)(sizeof(trace) / sizeof(trace[0]));
    for (int i = 0; i < n; i++) cache_access(&c, trace[i].op, trace[i].addr);
    printf("%-10s: hits=%llu misses=%llu evict=%llu wb=%llu hit_rate=%.2f%%\n",
           label, (unsigned long long)c.hits, (unsigned long long)c.misses,
           (unsigned long long)c.evictions, (unsigned long long)c.writebacks,
           100.0 * (double)c.hits / (double)n);
    free(c.lines);
}

int main(void) {
    puts("=== 256B Cache / 16B Line / Write-Back + LRU 模拟 ===");
    run_trace("1-way DM", 1);
    run_trace("2-way SA", 2);
    run_trace("4-way SA", 4);

    puts("\n=== 多层 Cache AMAT 定量算账 ===");
    printf("仅 L1 (1c, 5%%, DRAM 100c):             %.2f cycles\n", 1 + 0.05 * 100);
    printf("L1+L2 (L2 10c/20%%, DRAM 180c):         %.2f cycles\n", 1 + 0.05 * (10 + 0.20 * 180));
    printf("L1+L2+L3 (L3 35c/30%%, DRAM 180c):      %.2f cycles\n",
           1 + 0.05 * (10 + 0.20 * (35 + 0.30 * 180)));
    return 0;
}
```

编译运行后的精确预期输出：

```text
=== 256B Cache / 16B Line / Write-Back + LRU 模拟 ===
1-way DM  : hits=5 misses=11 evict=7 wb=3 hit_rate=31.25%
2-way SA  : hits=3 misses=13 evict=9 wb=3 hit_rate=18.75%
4-way SA  : hits=7 misses=9 evict=2 wb=0 hit_rate=43.75%

=== 多层 Cache AMAT 定量算账 ===
仅 L1 (1c, 5%, DRAM 100c):             6.00 cycles
L1+L2 (L2 10c/20%, DRAM 180c):         3.30 cycles
L1+L2+L3 (L3 35c/30%, DRAM 180c):      2.39 cycles
```

> [!IMPORTANT]
> 仔细看第一组模拟输出里一个极其反直觉但千真万确的教科书奇观：**`2-way SA`（18.75%）反而输给了 `1-way DM`（31.25%）！** 原因在于测试序列的访问步长恰好是 `0x80`（128 字节）：在 256B 2 路 Cache 中只有 8 个组（每组索引跨度 128B），于是 `0x0000, 0x0080, 0x0100, 0x0180` 全部挤进 Set 0，把 LRU 彻底触发成乒乓颠簸！直到升至 **4 路**（每组能同时兜住 4 个冲突块），命中率才一举跃升至 43.75% 且零写回！这证明了“相联度更高不一定对所有病态访问模式都严格单调变好”。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 二维数组按列遍历比按行遍历慢 10 倍以上 | C 数组按行主序存储，跨列跳跃导致每读一个 `int` 都浪费其余 60B 缓存行，空间局部性归零 | 调换内外层循环顺序，或对矩阵乘法实施 **Block Tiling 分块** |
| 多线程加锁/无锁计数，开 4 核反而比单核慢好几倍 | 相邻线程变量挤进同一条 64B Cache Line 触发 **MESI 伪共享乒乓失效** | 用 `alignas(64)` 或显式 padding 将每线程热变量隔离到独立缓存行 |
| 计算 32 KB L1 缓存实际占用面积时少算了开销 | 忘了算入 Valid/Dirty/Tag/LRU 元数据位阵列 | 总 SRAM = 数据区 + `组数 × 路数 × (1 + 1 + t + lru_bits)` |
| 混淆局部缺失率与全局缺失率算错 AMAT | 在 L1+L2 公式中误用了 L2 全局缺失率而非条件缺失率 | 牢记 $\mathrm{MR}_{L2,\mathrm{local}} = \text{L2 缺失}/\text{L1 缺失}$；直接乘以 `MR_L1 * MR_L2_local` |
| 用 `0x80`/`0x1000` 大步长数组导致性能断崖下跌 | 2 的幂次步长让所有元素精准撞入同一个 Set（冲突缺失风暴） | 给数组列宽加一点奇数 padding 或提高 Cache 相联度 |

## 本章小结

- 6T SRAM 无刷新、快而贵（片上 Cache）；1T1C DRAM 密而廉，但需要破坏性读写、周期刷新和行列地址复用。
- Cache 将地址拆分为 `Tag | Index | Offset`；32 KB / 64 B / 8 路的低 12 位恰好落在 4 KB 页内，催生零等待 VIPT 查找。
- Tree-PLRU 用 $O(E)$ 比特逼近 LRU；写回 + 写分配配 Dirty 位显著节省主存带宽；多层 AMAT 凸显局部性优化的指数级杠杆。
- MESI 以 `M/E/S/I` 四态和总线嗅探守护多核一致性，`E` 态支持零流量静默升级，而 `alignas(64)` 是消除伪共享乒乓的必杀技。

至此，我们打通了数据表示、数字逻辑、ISA、微架构、超标量与存储器层次！最后一章（第 8 章）将补齐 **I/O、总线、PCIe、中断与 DMA**，并用一个**完整可运行的 Python 五段流水线周期精确模拟器**作为整个系列的毕业实战！

## 动手练习与思考题

**练习 1（Cache 位宽与总 SRAM 开销计算）**：一台 64 位物理地址的机器配备了 **64 KB、64 B 行大小、16 路组相联、写回策略**的 L1 数据 Cache，采用 Tree-PLRU（每组 $E-1 = 15$ 位）与每块 1 位 Valid、1 位 Dirty。请计算 `Offset/Index/Tag` 位宽以及该 Cache **包含所有元数据后的精确总比特数（与字节数）**。

<details>
<summary>参考答案与解题思路</summary>

1. **地址拆分**：
   - `Offset` $b = \log_2 64 = \mathbf{6}$ 位。
   - 组数 $S = 65536 / (64 \times 16) = 64$ 组 $\implies$ `Index` $s = \log_2 64 = \mathbf{6}$ 位。
   - `Tag` $t = 64 - 6 - 6 = \mathbf{52}$ 位。
2. **元数据精确统计**：
   - 总行数 = $64 \times 16 = 1024$ 行。
   - 每行 Tag + V + D = $52 + 1 + 1 = 54$ bit $\implies$ $1024 \times 54 = 55{,}296$ bit。
   - 每组 PLRU 15 bit $\implies$ $64 \times 15 = 960$ bit。
   - 元数据合计：$56{,}256\;\text{bit} = 7{,}032\;\text{Byte}$。
3. **总存储开销**：$65{,}536 + 7{,}032 = \mathbf{72{,}568\;\text{Byte}}$（$580{,}544$ bit，元数据额外占数据容量的约 **10.7%**！）。

</details>

**练习 2（MESI 状态转移追踪）**：初始核 0 和核 1 的 Cache 均为空（变量 `X = 10` 位于主存，地址 `0x1000`）。请逐步写出下面 5 个动作后**核 0 与核 1 各自该行的 MESI 状态、发送的总线事务及数据来源**：
1. 核 0 读 `X`
2. 核 1 读 `X`
3. 核 1 写 `X = 20`
4. 核 0 读 `X`
5. 核 0 写 `X = 30`

<details>
<summary>参考答案与解题思路</summary>

1. **核 0 读 `X`**：核 0 发 `BusRd`，无人响应 → 从主存读 `10`，核 0 = **`E`**，核 1 = `I`。
2. **核 1 读 `X`**：核 1 发 `BusRd`，核 0 嗅探到并拉高共享线、降级为 `S` → 从主存/核 0 得 `10`，核 0 = **`S`**，核 1 = **`S`**。
3. **核 1 写 `X = 20`**：核 1 发 `BusUpgr`（或 `BusRdX`）作废其他核 → 核 0 嗅探后置 **`I`**，核 1 改写本地为 `20` 并升为 **`M`**（主存仍是旧值 `10`！）。
4. **核 0 读 `X`**：核 0 发 `BusRd`，核 1 嗅探命中 `M` → 核 1 把最新 `20` 转发给核 0（并顺手回写主存或保持待写），降级为 **`S`**，核 0 得到 `20` 置 **`S`**。
5. **核 0 写 `X = 30`**：核 0 发 `BusUpgr` → 核 1 置 **`I`**，核 0 改写 `30` 并升为 **`M`**。

</details>

**练习 3（AMAT 权衡设计）**：某芯片设计面临二选一：
- **方案 A**：32 KB L1，$T_{\mathrm{hit}} = 1$ 拍，缺失率 `5%`。
- **方案 B**：64 KB L1，由于容量翻倍导致读延迟增至 $T_{\mathrm{hit}} = 1.25$ 拍（拖慢关键路径），缺失率降至 `3.5%`。
若下级 L2 缺失代价（L2 延迟 + L2 缺失期望）为 20 拍，请定量选出更快的方案。

<details>
<summary>参考答案与解题思路</summary>

直接代入 AMAT 公式比较：
- **方案 A**：$1.00 + 0.05 \times 20 = \mathbf{2.00}$ 拍。
- **方案 B**：$1.25 + 0.035 \times 20 = 1.25 + 0.70 = \mathbf{1.95}$ 拍。

方案 B 胜出（快 2.5%）。但如果 L2 优化后缺失代价降到了 10 拍，方案 A 变成 $1.50$ 拍而方案 B 变成 $1.60$ 拍，**小而快的 L1 反而赢了！** 这正是现代 CPU L1 Cache 长期死守 32~64 KB 不盲目膨胀的根本原因。

</details>
