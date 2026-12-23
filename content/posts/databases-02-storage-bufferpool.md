---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 2
series_title: 数据库
tags: [数据库, 存储引擎, InnoDB, Buffer Pool]
title: 数据库 02 · 存储引擎内部：页布局与 Buffer Pool
summary: 剖析行存与列存的硬件局部性权衡，逐字节拆解 InnoDB 16KB 数据页七区结构、Compact/Dynamic 行格式、行溢出指针，以及 Buffer Pool 改进型 LRU 与双写缓冲机制。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 从 CPU Cache Line 与磁盘 I/O 带宽的角度，定量解释行存（NSM）与列存（DSM）为何分别统治 OLTP 与 OLAP 场景；
- 默画出 InnoDB 16KB 数据页的七个区域，说明 `Infimum`/`Supremum` 伪记录与 `Page Directory` 槽位二分查找如何协同工作；
- 计算 `Compact` 与 `Dynamic` 行格式下变长字段列表、NULL 位图与行溢出指针的字节开销，推导出单个 16KB 页至少容纳两条记录的约束；
- 讲清 Buffer Pool 的 `Free`/`Flush`/`LRU` 三条链表职责，复现改进型 LRU（5:3 冷热分离 + `innodb_old_blocks_time`）抵抗全表扫描污染的实验；
- 解释为什么 OS 已经刷盘还会发生部分页写（Partial Page Write），以及双写缓冲（Doublewrite Buffer）如何修复损坏数据页。

前置知识：了解操作系统虚拟内存页（4KB）、CPU 缓存行（64B）与基本二进制位运算；已阅读《数据库 01》了解关系与元组概念。

## 面向行 vs 面向列：存储布局决定工作负载

存储引擎面对的第一个根本问题是：**把一张二维表映射成一维字节数组时，先沿着“行”排，还是先沿着“列”排？**

- **行式存储（N-ary Storage Model, NSM）**：同一元组的全部列紧挨着存放。代表引擎有 MySQL InnoDB、PostgreSQL Heap、SQLite。
- **列式存储（Decomposition Storage Model, DSM）**：同一列的所有取值紧挨着存放。代表引擎有 ClickHouse MergeTree、DuckDB、Apache Parquet。

用一组具体数字算账就能看透本质。假设表 `order_item` 有 $10^7$ 行、10 列，每列 8 字节（整行 80 字节，全表 800 MB）。CPU Cache Line 大小为 64 字节。

- **OLTP 场景**：根据主键点查或更新一条订单明细的所有 10 个字段。
  - 行存：只需要读取包含该行的 **1 个页**（16KB，仅 1 次随机 I/O），且这 80 字节落在相邻的 2 条 Cache Line 里。
  - 列存：必须去 10 个独立列文件中各自定位第 $k$ 行，产生 **10 次随机 I/O** 与 10 倍页缓存开销。写入单行同样需要修改 10 处位置。
- **OLAP 场景**：计算 `SELECT SUM(amount) FROM order_item`，只访问 1 列。
  - 行存：必须把整张 800 MB 的表全部读进内存并流过 CPU 缓存，有效字节利用率仅 $8 / 80 = 10\%$，其余 90% 的带宽全浪费在无关列上。
  - 列存：只读取 `amount` 列对应的 80 MB，I/O 直接降至 **1/10**！更进一步，同列数据类型完全一致、值域相近（如状态码、日期、地区），可以施以 **RLE（游程编码）、字典编码、Bit-Packing** 等高效压缩，把 80 MB 再压到 10 MB 甚至更低，同时 CPU 能用 SIMD（如 AVX2 一条指令处理 4 个 64 位整数）批量向量化求值。

| 维度 | 行存（NSM / OLTP） | 列存（DSM / OLAP） |
| :--- | :--- | :--- |
| 单行点查与随机写 | 极优（1 次定位读写整行） | 极差（需触达 $k$ 个列文件） |
| 宽表少量列聚合扫描 | 差（大量无关列污染 Cache） | 极优（I/O 与列数成正比） |
| 压缩比 | 一般（相邻字节类型异构） | 极高（同构列可用 RLE/字典/Delta） |
| 典型代表 | InnoDB、PostgreSQL | ClickHouse、Parquet、DuckDB |

## InnoDB 16KB 数据页七区结构

哪怕你只 `SELECT` 一行 100 字节的记录，InnoDB 也不可能只向磁盘申请 100 字节。磁盘与文件系统按固定块大小读写，InnoDB 将内存与磁盘之间交互的最小基本单位称为**页（Page）**，默认大小 **`16 KB`（16384 字节）**（可通过 `innodb_page_size` 在初始化实例时改为 4KB、8KB、32KB 或 64KB）。

为什么默认选 16KB 而不是操作系统常见的 4KB 或更大的 64KB？核心是**空间局部性与写放大（Write Amplification）的折中**：若页太小（如 4KB），B+ 树扇出（Fanout）急剧下降，树高可能从 3 层涨到 4 层，多出一次随机 I/O；若页太大（如 64KB），每次只改 1 个字节却要刷写 64KB，双写缓冲与脏页刷盘开销暴涨，且高并发下同一页上的锁竞争（Latch Contention）更激烈。

每个 InnoDB 索引数据页（`FIL_PAGE_INDEX`）内部严格划分为 **7 个固定逻辑区域**。

```svg
<!-- caption: 图 2-1：InnoDB 16KB（16384 字节）INDEX 数据页七区结构与槽位二分查找 -->
<svg viewBox="0 0 760 320" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-2-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-2-1-t" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="320" rx="10" fill="var(--svg-bg)"/>

  <!-- 顶部总标尺 -->
  <text x="380" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">InnoDB 16KB INDEX 数据页物理布局（偏移 0 ~ 16383）</text>
  <line x1="28" y1="40" x2="732" y2="40" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="28" y="54" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">0 B</text>
  <text x="732" y="54" text-anchor="end" font-size="10.5" font-family="monospace" fill="var(--svg-muted)">16384 B</text>

  <!-- 七个区块横向比例示意条（逻辑示意宽度） -->
  <!-- 1. File Header -->
  <rect x="28" y="64" width="78" height="106" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="67" y="96" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">File</text>
  <text x="67" y="112" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">Header</text>
  <text x="67" y="132" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">38 B</text>
  <text x="67" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">页号/校验和/LSN</text>

  <!-- 2. Page Header -->
  <rect x="110" y="64" width="84" height="106" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="152" y="96" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">Page</text>
  <text x="152" y="112" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">Header</text>
  <text x="152" y="132" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">56 B</text>
  <text x="152" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">槽数/记录数/层级</text>

  <!-- 3. Infimum + Supremum -->
  <rect x="198" y="64" width="78" height="106" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="237" y="94" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">Infimum</text>
  <text x="237" y="109" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">Supremum</text>
  <text x="237" y="132" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">26 B</text>
  <text x="237" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">最小/最大伪记录</text>

  <!-- 4. User Records -->
  <rect x="280" y="64" width="186" height="106" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="373" y="92" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)">User Records</text>
  <text x="373" y="111" text-anchor="middle" font-size="11" fill="var(--svg-ink)">用户记录（向低→高增长）</text>
  <!-- 内嵌几条示意记录 -->
  <rect x="292" y="122" width="36" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="310" y="137" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">r1</text>
  <rect x="334" y="122" width="36" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="352" y="137" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">r2</text>
  <rect x="376" y="122" width="36" height="22" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="394" y="137" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">r3</text>
  <text x="438" y="137" text-anchor="middle" font-size="11" fill="var(--svg-muted)">...</text>
  <path d="M 328 133 L 333 133" stroke="var(--svg-green)" stroke-width="1.4"/>
  <path d="M 370 133 L 375 133" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="373" y="160" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">按主键组织为单向链表 →</text>

  <!-- 5. Free Space -->
  <rect x="470" y="64" width="90" height="106" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="5 3"/>
  <text x="515" y="106" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-muted)">Free Space</text>
  <text x="515" y="126" text-anchor="middle" font-size="10" fill="var(--svg-muted)">双向相向挤占</text>
  <text x="515" y="144" text-anchor="middle" font-size="11" fill="var(--svg-muted)">→ ←</text>

  <!-- 6. Page Directory -->
  <rect x="564" y="64" width="100" height="106" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="614" y="96" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">Page</text>
  <text x="614" y="112" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">Directory</text>
  <text x="614" y="132" text-anchor="middle" font-size="10" fill="var(--svg-ink)">槽位逆向增长 ←</text>
  <text x="614" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">每槽 2B (页内偏移)</text>

  <!-- 7. File Trailer -->
  <rect x="668" y="64" width="64" height="106" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="700" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">File</text>
  <text x="700" y="112" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">Trailer</text>
  <text x="700" y="132" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">8 B</text>
  <text x="700" y="152" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">校验和+LSN</text>

  <!-- 下半部分：细节说明与页内二分查找示意 -->
  <rect x="28" y="192" width="335" height="108" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="44" y="214" font-size="12" font-weight="700" fill="var(--svg-ink)">关键头部/尾部校验机制</text>
  <text x="44" y="236" font-size="11" fill="var(--svg-muted)">• File Header (38B): 含表空间号、当前页号、PREV/NEXT</text>
  <text x="44" y="254" font-size="11" fill="var(--svg-muted)">  双向链表指针（串起所有叶子页）、4B Checksum 与 8B LSN。</text>
  <text x="44" y="272" font-size="11" fill="var(--svg-muted)">• File Trailer (8B): 存 4B 校验和 + LSN 低 32 位；</text>
  <text x="44" y="289" font-size="11" fill="var(--svg-rose)">  若与 Header 不一致，说明刷盘中途掉电发生 Partial Write！</text>

  <rect x="382" y="192" width="350" height="108" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="398" y="214" font-size="12" font-weight="700" fill="var(--svg-ink)">页内 O(log N) 定位：Page Directory 槽位</text>
  <text x="398" y="236" font-size="11" fill="var(--svg-muted)">• 记录按主键用单向链表串联，但链表无法二分查找。</text>
  <text x="398" y="254" font-size="11" fill="var(--svg-muted)">• 将有序记录每 4~8 条分成一组（Infimum 组固定 1 条），</text>
  <text x="398" y="272" font-size="11" fill="var(--svg-muted)">  组内最大记录的 n_owned 标明本组条数，槽指向组末记录。</text>
  <text x="398" y="289" font-size="11" fill="var(--svg-accent)">• 先对槽位数组二分，再沿单向链表顺序走 ≤ 8 步即可命中。</text>

  <!-- 连接示意箭头 -->
  <path d="M 614 170 L 614 182 L 557 182 L 557 192" fill="none" stroke="var(--svg-teal)" stroke-width="1.3" marker-end="url(#arr-2-1-t)"/>
  <path d="M 700 170 L 700 182 L 320 182 L 320 192" fill="none" stroke="var(--svg-accent)" stroke-width="1.1" stroke-dasharray="3 3" marker-end="url(#arr-2-1)"/>
</svg>
```

几个极易被低估的设计细节：

1. **为什么固定存在 `Infimum`（13B）和 `Supremum`（13B）？** 它们分别代表本页内逻辑上最小和最大的两条伪记录（`record_type` 为 2 和 3）。所有真实用户记录（`record_type=0`）都串联在 `Infimum → r1 → r2 → ... → Supremum` 之间，彻底消灭了空页插入、首尾插入、删除的链表空指针边界分支。
2. **可用有效字节算账**：$16384 - 38 - 56 - 26 - 8 = 16256$ 字节。如果一页存 100 条记录，大约需要 $100 / 6 \approx 17$ 个槽位（$34$ 字节），实际给 `User Records` 使用的空间约 $16220$ 字节。
3. **跨页双向指针 + 页内单向链表**：`File Header` 里的 `FIL_PAGE_PREV`（4B）和 `FIL_PAGE_NEXT`（4B）把同一层级的所有 B+ 树页连成**双向链表**，支持高效的正向与反向范围扫描（如 `ORDER BY id DESC`）；而页内记录之间只有 2 字节相对偏移的 `next_record` 单向链表。

## 行格式详解：Compact、Dynamic 与行溢出

决定“一条记录具体占多少字节”的是行格式（Row Format）。MySQL 5.6 默认使用 `Compact`，MySQL 5.7/8.0 默认改为 `Dynamic`（隶属 Barracuda 文件格式）。一条 `Compact` / `Dynamic` 记录由**额外信息**与**真实数据**两大部分组成：

```text
+------------------+------------+--------------+----------------------------+
| 变长字段长度列表  | NULL值列表  | 记录头信息    | 真实数据（隐藏列 + 用户列） |
| （逆序，1或2B/列）| （逆序按位）| （固定 5 B） | DB_ROW_ID / TRX_ID / ROLL_PTR |
+------------------+------------+--------------+----------------------------+
```

### 逐字段解析与字节计算

1. **变长字段长度列表**：只存放 `VARCHAR`、`TEXT`、`BLOB` 等**非 NULL** 变长列的实际字节长度，并且**按定义顺序逆序存放**。为什么逆序？因为记录头紧贴在变长列表右侧，CPU 读取记录时指针从记录头向高地址读真实数据、同时向低地址读长度列表，两路恰好同步对应第一列、第二列……最大化 Cache 局部性！如果某列定义的最大字节长度 $W \le 255$，或虽超过 255 但当前实际值字节数 $L \le 127$，则仅占 **1 字节**；否则占 **2 字节**（最高位 `1` 用作双字节标志位，这也是单字节上限为 127 而非 255 的原因）。
2. **NULL 值列表**：仅针对**允许为 NULL** 的列，每列分配 1 个 bit（`1` 表示该列值为 NULL，且在真实数据区完全不占空间！），同样逆序排列，不足整字节高位补 `0`。例如有 3 个可空列、实际第 2 列为 NULL，则位图占 $\lceil 3/8 \rceil = 1$ 字节，值为 `00000010`（`0x02`）。
3. **记录头信息（固定 5 字节 = 40 位）**：
   - `delete_mask`（1 bit）：逻辑删除标记。执行 `DELETE` 时不立即物理搬迁数据，而是标记为 `1` 并链入页内垃圾链表 `PAGE_FREE` 供后续复用；
   - `min_rec_mask`（1 bit）：B+ 树非叶子层每层最左边的记录置 `1`；
   - `n_owned`（4 bit）：当前记录若是分组末记录，记录本组拥有记录条数（1~8，故 4 位绰绰有余），否则为 0；
   - `heap_no`（13 bit）：记录在页堆中的物理位置编号（0 为 `Infimum`，1 为 `Supremum`，用户记录从 2 起）；
   - `record_type`（3 bit）：`0` 普通用户记录，`1` B+ 树非叶节点目录项，`2` Infimum，`3` Supremum；
   - `next_record`（16 bit）：当前记录**真实数据首字节**到下一条记录**真实数据首字节**的有符号相对字节偏移量。
4. **隐藏列**：在聚簇索引记录中固定包含 `DB_TRX_ID`（6B，最近修改事务 ID，第 6 章 MVCC 核心）与 `DB_ROLL_PTR`（7B，指向 Undo Log 版本链的回滚指针）。若表没有显式主键也没有非空唯一索引，InnoDB 会再追加一个隐藏自增列 `DB_ROW_ID`（6B）。

**手算算例**：表 `t(id INT PRIMARY KEY, a VARCHAR(20), b VARCHAR(100), c CHAR(4))`，采用 `utf8mb4`（最多 4B/字符，故 `a` 最大 80B，`b` 最大 400B），`a, b, c` 均可空。插入一行 `(1, 'hi', NULL, 'ok')`：

- 变长字段长度列表：`b` 为 NULL 不记录；`a` 实际字节数 $2 \le 127$，占 **1 B**（值 `0x02`）。
- NULL 值列表：3 个可空列，占 $\lceil 3/8 \rceil = \mathbf{1\text{ B}}$（`b` 位为 1，值 `0x02`）。
- 记录头信息：**5 B**。
- 隐藏列：`DB_TRX_ID`（6B）+ `DB_ROLL_PTR`（7B）= **13 B**（已有显式主键 `id`，无 `DB_ROW_ID`）。
- 真实数据：`id` 4B + `a` 2B + `b` 0B + `c` 4B（注：多字节可变长度字符集 `utf8mb4` 下 `CHAR(4)` 底层按变长存储以防无谓填充！此处为演示简化记为定长 4B，实际 `CHAR(4)` 在 `utf8mb4` 下还会进变长列表并占 2B 真实数据）。
- 合计（按定长 `CHAR(4)` 计）：$1 + 1 + 5 + 13 + 4 + 2 + 0 + 4 = 30\text{ B}$。

### 行溢出（Row Overflow）与单页至少两条记录约束

如果一行插入了一篇 60 KB 的 `TEXT` 文章，显然塞不进 16 KB 的数据页！这时就会发生**行溢出**，而 `Compact` 与 `Dynamic` 最大的区别就在这里：

- **`Compact` / `Redundant`**：在原数据页内保留该列的前 **768 字节**前缀，后面接一个 **20 字节**的溢出页指针（4B 表空间 ID + 4B 页号 + 4B 页内偏移 + 8B 未存储长度），剩余字节拆链存入 `BLOB` / `Uncompressed BLOB` 溢出页。当一个表有多个大列时，原页迅速被 768B 前缀塞爆。
- **`Dynamic` / `Compressed`**：原数据页内**一个字节前缀都不留**，只存放 **20 字节**的溢出页指针，把整列数据全部搬到外部溢出页中。这样单张 16KB 叶子页能塞下更多行，B+ 树更矮更胖，点查主键或读其他小列时无需加载任何大字段字节。

InnoDB 的一个硬约束是：**每个 B+ 树数据页必须至少能容纳 2 条完整记录**（否则 B+ 树无法有效分裂，退化为单向链表）。以 16KB 页为例，扣除头部与尾部后约 $16256$ B，除以 2 约 $8128$ B，再扣除头开销与行指针，单行在原页上的存储阈值约为 **8098 字节**（`MySQL` 行定义本身还受 `65535` 字节最大行长度上限限制，计算时须把所有列按最大字节宽度求和，与溢出存储机制分开理解）。

## Buffer Pool 架构与改进型 LRU

内存访问延迟约 `100 ns`，NVMe SSD 随机读延迟约 `50~100 μs`（慢了 **500~1000 倍**），机械硬盘寻道则高达 `5~10 ms`（慢了 **10 万倍**）。Buffer Pool 的使命就是在内存里圈出一块大连续区域（默认 128 MB，线上常配物理内存的 60%~75%），把磁盘页缓存起来，并拦截大部分写操作（配合第 5 章 WAL 保证不丢数据）。

Buffer Pool 由成对的 **Control Block（控制块，约占页大小的 5%）**与 **Buffer Frame（缓冲页，16KB）**组成，并维护一个哈希表 `page_id -> frame`（实现 $O(1)$ 查页）以及 **三条双向链表**：

1. **`Free List`（空闲链表）**：串起所有尚未装入任何磁盘页的空白控制块。启动时全部缓冲页都在 `Free List` 上。
2. **`Flush List`（脏页链表）**：串起所有在内存中修改过、但尚未刷回磁盘的**脏页（Dirty Page）**，按**首次修改的 LSN（`oldest_modification`）**排序。后台 `page cleaner` 线程沿链表尾部推进 Checkpoint，回收 Redo Log 空间。
3. **`LRU List`（淘汰链表）**：串起所有已缓存的缓冲页，用于决定内存不足时淘汰谁。

### 为什么朴素 LRU 会被全表扫描击穿？

如果只用一条普通 LRU 链表（新读的页插头部，满时淘汰尾部），会遭遇两类致命“**缓存污染**”：

1. **预读失效（Read-Ahead）**：InnoDB 有**线性预读**（连续访问同一区 Extent 内超过 `innodb_read_ahead_threshold` 默认 56 个页时，自动异步预读下一整个 64 页区）与随机预读。如果预读进来的页根本没人再访问，它们却把真正热点页挤出了内存。
2. **大表全表扫描（Sequential Scan）**：深夜一条统计 SQL 或 `mysqldump` 备份扫过一张 50 GB 的冷表，瞬间把 32 GB Buffer Pool 里白天预热好的高频热页**全部冲刷殆尽**，次日早高峰 QPS 雪崩。

InnoDB 的解法是**改进型 LRU（Midpoint Insertion Strategy）**：按默认 **`innodb_old_blocks_pct = 37`**（即 **5/8 : 3/8**）把链表从中间切成两段：前 5/8 为 **Young（热）区**，后 3/8 为 **Old（冷）区**。配合时间窗口参数 **`innodb_old_blocks_time = 1000`（毫秒）**，规则极其精妙：

- 任何首次从磁盘读入的页，**绝不直接插到链头**，而是插在 **Old 区头部（Midpoint）**；
- 如果这个页在 Old 区里很快被连续扫描线程再次读取（常见于同一页内读取多条记录，间隔 `< 1000 ms`），它**不会晋升**到 Young 区；
- 只有当它在 Old 区停留**超过 `1000 ms`** 后再次被访问，才会真正晋升到 Young 区头部！

```svg
<!-- caption: 图 2-2：InnoDB Buffer Pool 改进型 LRU 冷热分离与双写缓冲防御 Partial Write -->
<svg viewBox="0 0 760 330" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-2-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-2-2-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-2-2-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="330" rx="10" fill="var(--svg-bg)"/>

  <!-- 上半部：改进型 LRU -->
  <rect x="24" y="18" width="712" height="148" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="42" y="40" font-size="12.5" font-weight="700" fill="var(--svg-ink)">A. 改进型 LRU 链表（Midpoint 5/8 : 3/8 冷热分离）</text>

  <!-- Young 区 -->
  <rect x="44" y="76" width="380" height="54" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="234" y="96" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)">Young / New 热区（约 5/8，63%）</text>
  <rect x="60" y="106" width="46" height="18" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="83" y="119" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">P_hot1</text>
  <rect x="114" y="106" width="46" height="18" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="137" y="119" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">P_hot2</text>
  <text x="210" y="119" text-anchor="middle" font-size="11" fill="var(--svg-muted)">· · · 热页受保护，不被全表扫描冲掉 · · ·</text>
  <rect x="364" y="106" width="46" height="18" rx="3" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="387" y="119" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">Tail</text>

  <!-- Midpoint 分界线 -->
  <line x1="432" y1="62" x2="432" y2="144" stroke="var(--svg-accent)" stroke-width="2" stroke-dasharray="4 3"/>
  <text x="432" y="56" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">Midpoint</text>

  <!-- Old 区 -->
  <rect x="440" y="76" width="234" height="54" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="557" y="96" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-amber)">Old 冷区（约 3/8，37%）</text>
  <rect x="454" y="106" width="52" height="18" rx="3" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="480" y="119" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">scan_p</text>
  <rect x="514" y="106" width="52" height="18" rx="3" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="540" y="119" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">ra_p</text>
  <rect x="610" y="106" width="50" height="18" rx="3" fill="var(--svg-surface)" stroke="var(--svg-rose)"/>
  <text x="635" y="119" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">victim</text>

  <!-- 箭头：新页插入、晋升、淘汰 -->
  <path d="M 480 48 L 480 73" fill="none" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-2-2)"/>
  <text x="580" y="53" text-anchor="middle" font-size="10.5" fill="var(--svg-accent)">新读/预读/全表扫描页只插入此处</text>

  <path d="M 480 130 C 480 156, 83 156, 83 133" fill="none" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr-2-2-g)"/>
  <text x="282" y="159" text-anchor="middle" font-size="10.5" fill="var(--svg-green)">停留时长 ≥ innodb_old_blocks_time (1000ms) 后再访问 → 晋升热区头部</text>

  <path d="M 674 103 L 722 103" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr-2-2-r)"/>
  <text x="703" y="94" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">淘汰</text>

  <!-- 下半部：Doublewrite 双写缓冲 -->
  <rect x="24" y="184" width="712" height="128" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="42" y="206" font-size="12.5" font-weight="700" fill="var(--svg-ink)">B. Doublewrite Buffer（双写缓冲）防止 16KB 脏页刷盘中途掉电损坏</text>

  <!-- 步骤 1 -->
  <rect x="44" y="224" width="136" height="68" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="112" y="246" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">Buffer Pool 脏页</text>
  <text x="112" y="264" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">批量合并 16KB 脏页</text>
  <text x="112" y="280" text-anchor="middle" font-size="10" fill="var(--svg-muted)">（例如 64 页 = 1 MB）</text>

  <line x1="180" y1="258" x2="218" y2="258" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-2-2)"/>
  <text x="199" y="248" text-anchor="middle" font-size="9.5" fill="var(--svg-accent)">1.memcpy</text>

  <!-- 步骤 2 -->
  <rect x="222" y="224" width="142" height="68" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="293" y="246" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">内存 dblwr 缓冲</text>
  <text x="293" y="264" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">共 2 MB（2×1 MB 槽）</text>
  <text x="293" y="280" text-anchor="middle" font-size="10" fill="var(--svg-muted)">聚合为连续大块</text>

  <line x1="364" y1="258" x2="404" y2="258" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-2-2)"/>
  <text x="384" y="248" text-anchor="middle" font-size="9.5" fill="var(--svg-accent)">2.顺序写</text>

  <!-- 步骤 3 -->
  <rect x="408" y="224" width="146" height="68" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="481" y="246" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">磁盘 dblwr 区</text>
  <text x="481" y="264" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">#ib_16384_0.dblwr</text>
  <text x="481" y="280" text-anchor="middle" font-size="10" fill="var(--svg-muted)">fsync 落盘作完整副本</text>

  <line x1="554" y1="258" x2="594" y2="258" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-2-2)"/>
  <text x="574" y="248" text-anchor="middle" font-size="9.5" fill="var(--svg-accent)">3.离散写</text>

  <!-- 步骤 4 -->
  <rect x="598" y="224" width="122" height="68" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="659" y="246" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">数据表空间</text>
  <text x="659" y="264" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">*.ibd 各目标页</text>
  <text x="659" y="280" text-anchor="middle" font-size="10" fill="var(--svg-rose)">若半写 → 从副本恢复</text>
</svg>
```

> [!TIP]
> Young 区内部还有一条防抖动优化：InnoDB 默认只在访问 **Young 区后 3/4** 的页时才把它移动到链头；访问前 1/4 热点页时直接原地命中，避免海量热读争抢同一把 `LRU list mutex` 锁。

## 双写缓冲：拯救部分页写（Partial Page Write）

既然第 5 章会讲有 Redo Log 保证持久性，为什么 InnoDB 还要费力把每个脏页写两次？这是一个经典的数据库面试终极问题。

根本原因在于**物理扇区粒度不匹配**：InnoDB 数据页是 **16 KB**，而传统磁盘扇区是 **512 B**，OS 文件系统页是 **4 KB**。写一个 16KB 脏页到 `.ibd` 文件时，本质上要落盘 4 个 4KB 块（或 32 个 512B 扇区）。如果刚写完前 4KB 突然断电，磁盘上就会留下一张“前 4KB 是新版本、后 12KB 是旧版本”的残缺页，即**部分页写（Partial Page Write / Torn Page）**。

此时 **Redo Log 也救不了它**：因为 Redo Log 是“物理-逻辑混合日志”，记录的是“在表空间 $s$ 的第 $p$ 页偏移 `0x210` 处把某字段加 10”，它要求**重放的基础页本身必须是完好一致的**！面对一个首尾校验和都对不上的烂页，重放 Redo 只会让垃圾更加混乱。

Doublewrite Buffer 的修复闭环（如图 2-2B）：
1. 刷脏时先用 `memcpy` 把脏页拷贝到内存 `doublewrite buffer`（约 2MB），再**顺序写入**磁盘独立的双写文件（MySQL 8.0.20+ 从 `ibdata1` 独立为 `#ib_16384_0.dblwr` 等文件）并 `fsync`。顺序写吞吐极高，额外成本很低。
2. 再把这些脏页**离散写**回各自的 `.ibd` 表空间。
3. **崩溃恢复检验**：如果第 2 步写 `.ibd` 时断电造成某页 `Checksum` 校验失败（或 Header/Trailer LSN 不一致），恢复流程就去完好的 `dblwr` 区找到该页**完整副本**覆盖 `.ibd` 残缺页，然后再安心重放 Redo Log！如果在第 1 步写 `dblwr` 时就断电了，`.ibd` 上的原始页根本还没动过，完好无损，直接从 `.ibd` 重放 Redo 即可。

## 完整可运行实验：改进型 LRU 抗全表扫描污染对比

下面的 Python 代码不依赖任何第三方库，完整实现了**朴素 LRU** 与 **InnoDB Midpoint LRU**（5/8 : 3/8 冷热分离 + `old_time_ms = 1000`），并喂入同一段确定性访问序列：预热 10 个热点页（1~10）→ 突发高速全表扫描 40 个冷页（100~139，每页间隔 10ms）→ 再次访问 10 个热点页两轮。

```python
from dataclasses import dataclass
from typing import List


class NaiveLRU:
    def __init__(self, capacity: int):
        self.cap = capacity
        self.pages: List[int] = []  # index 0 为 MRU 头部
        self.hits = 0
        self.misses = 0

    def access(self, page_id: int) -> bool:
        if page_id in self.pages:
            self.hits += 1
            self.pages.remove(page_id)
            self.pages.insert(0, page_id)
            return True
        self.misses += 1
        if len(self.pages) >= self.cap:
            self.pages.pop()
        self.pages.insert(0, page_id)
        return False


@dataclass
class OldEntry:
    page_id: int
    first_seen_ms: int


class MidpointLRU:
    def __init__(self, capacity: int, old_pct: float = 0.375, old_time_ms: int = 1000):
        self.cap = capacity
        self.old_limit = max(1, int(capacity * old_pct))
        self.young_limit = capacity - self.old_limit
        self.old_time_ms = old_time_ms
        self.young: List[int] = []
        self.old: List[OldEntry] = []
        self.hits = 0
        self.misses = 0

    def access(self, page_id: int, now_ms: int) -> bool:
        # 1. 命中 Young 区：直接移到热区头部
        if page_id in self.young:
            self.hits += 1
            self.young.remove(page_id)
            self.young.insert(0, page_id)
            return True

        # 2. 命中 Old 区：仅当停留时间 >= old_time_ms 才晋升 Young 区
        for idx, entry in enumerate(self.old):
            if entry.page_id == page_id:
                self.hits += 1
                if now_ms - entry.first_seen_ms >= self.old_time_ms:
                    self.old.pop(idx)
                    self.young.insert(0, page_id)
                    if len(self.young) > self.young_limit:
                        demoted = self.young.pop()
                        self.old.insert(0, OldEntry(demoted, now_ms))
                return True

        # 3. 未命中：淘汰 Old 区尾部，新页只插入 Old 区头部（Midpoint）
        self.misses += 1
        if len(self.young) + len(self.old) >= self.cap:
            self.old.pop()
        self.old.insert(0, OldEntry(page_id, now_ms))
        return False


def build_trace():
    trace = []
    t = 0
    # 阶段 1：3 轮预热 10 个热点页，每步间隔 600ms
    for _ in range(3):
        for p in range(1, 11):
            trace.append((p, t))
            t += 600
    # 阶段 2：突发全表扫描 40 个一次性冷页，每步间隔 10ms
    for p in range(100, 140):
        trace.append((p, t))
        t += 10
    # 阶段 3：扫描结束后再次回访 10 个热点页 2 轮
    for _ in range(2):
        for p in range(1, 11):
            trace.append((p, t))
            t += 200
    return trace


if __name__ == "__main__":
    trace = build_trace()
    naive = NaiveLRU(capacity=16)
    mid = MidpointLRU(capacity=16, old_pct=0.375, old_time_ms=1000)

    naive_post_hits = 0
    mid_post_hits = 0
    for idx, (page_id, ts) in enumerate(trace):
        nh = naive.access(page_id)
        mh = mid.access(page_id, ts)
        if idx >= 70:
            naive_post_hits += int(nh)
            mid_post_hits += int(mh)

    total = len(trace)
    print(f"总访问次数: {total}")
    print(f"Naive LRU   : hits={naive.hits}, misses={naive.misses}, rate={naive.hits / total * 100:.2f}%")
    print(f"Midpoint LRU: hits={mid.hits}, misses={mid.misses}, rate={mid.hits / total * 100:.2f}%")
    print(f"扫描后 20 次热页访问命中 -> Naive={naive_post_hits}/20, Midpoint={mid_post_hits}/20")
    print(f"扫描后 Young 区存活热页: {mid.young}")
```

预期输出：

```text
总访问次数: 90
Naive LRU   : hits=30, misses=60, rate=33.33%
Midpoint LRU: hits=40, misses=50, rate=44.44%
扫描后 20 次热页访问命中 -> Naive=10/20, Midpoint=20/20
扫描后 Young 区存活热页: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
```

尽管总缓冲容量只有 16 页、冷扫描页数高达 40 页，朴素 LRU 在扫描结束后的第一轮热页访问中 **100% 全部未命中**（直到第 2 轮才重新装入，拿到 10/20）；而 Midpoint LRU 把全部 40 个冷页拦死在 Old 区之内，Young 区的 10 个热页毫发无损，扫描后达成 **20/20（100%）命中**！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 深夜跑一次全库备份/报表后，次日业务延迟飙升 | `mysqldump` 或慢 SQL 全表扫描污染了 Buffer Pool 热页，或误把 `innodb_old_blocks_time` 设为 0 | 保持 `innodb_old_blocks_time=1000` 及 `innodb_old_blocks_pct=37`；备份加 `--single-transaction` 并尽量在从库执行 |
| `SELECT *` 在含 `TEXT/BLOB` 宽表上异常慢 | 旧 `Compact` 格式前缀膨胀或查询拉取了无需的溢出行指针页 | 迁移为 `ROW_FORMAT=DYNAMIC`，查询严禁 `SELECT *`，将大文本拆到独立从表 |
| 大量 `UPDATE`/`DELETE` 后磁盘文件 `.ibd` 体积完全不下降 | `DELETE` 仅置位 `delete_mask` 回收进页内垃圾链表供后续复用，不主动归还文件系统 | 执行 `OPTIMIZE TABLE` 或在低峰重建表空间；设计归档策略按分区 `DROP PARTITION` |
| 误以为启用了具备掉电原子写的企业级 SSD/ZFS 却关闭了双写缓冲，最终页损坏 | 部分设备标称支持 16KB 原子写但固件/RAID 缓存未真正落盘保证 | 仅在经严格验证支持原子写的特定设备/文件系统（如 FusionIO 或正确配置 `full_page_writes`/ZFS 16K recordsize）上评估关闭，通用云盘/SSD 保持开启 |
| 物理内存 64GB 却给 `innodb_buffer_pool_size` 配了 60GB，触发 OOM Kill | Buffer Pool 控制块（约 +5%）、Redo/Log Buffer、连接线程私有栈、排序缓存与 OS 页缓存未预留余量 | 专用 DB 节点通常将 Buffer Pool 设为物理内存的 60%~75%，并监控 `Buffer pool hit rate`（健康值应 `> 99%`） |

## 本章小结

本章揭开了存储引擎最底层的物理抽象：行存以连续记录换取 OLTP 低延迟点查，列存以同构连续换取 OLAP 压缩与 SIMD 扫描。InnoDB 将磁盘空间划为 16KB 数据页，借助七区结构、`Page Directory` 槽位二分与 `Dynamic` 行格式，兼顾了页内查找效率与大字段溢出隔离。在内存中，Buffer Pool 依靠 `Free`/`Flush`/`LRU` 三链表协作，并用 `Midpoint 5:3` 冷热分离抵御缓存污染；在落盘防线上，Doublewrite Buffer 弥补了 16KB 页与 512B/4KB 扇区粒度错位导致的 Partial Page Write 缺口。

既然我们已经知道数据页长什么样、如何缓存在内存里，下一个核心问题自然是：**几千万行数据分散在成千上万个 16KB 页中，如何用 3 次以内的磁盘 I/O 精准找到目标页？** 下一章我们拆解 B+ 树索引的页容量精确算账、分裂合并与执行路径。

## 动手练习与思考题

1. **Compact 行字节精确计算**：某表 `u(id INT PRIMARY KEY, name VARCHAR(20), bio VARCHAR(300))`，使用 `utf8mb4` 字符集，`name` 与 `bio` 均允许为 `NULL`，采用 `Compact` 行格式。请计算插入行 `(42, 'db', 'hello')` 与 `(43, NULL, 'hello')` 各自占用的总字节数（含变长长度列表、NULL 列表、5B 记录头、隐藏列与数据区）。

<details>
<summary>参考答案与解题思路</summary>

先看两列最大字节宽度：`name` 最大 $20 \times 4 = 80 \le 255$ 字节，恒占 1B；`bio` 最大 $300 \times 4 = 1200 > 255$ 字节，但实际 `'hello'` 长度 $5 \le 127$，也占 1B。

**行 1：`(42, 'db', 'hello')`**
- 变长长度列表：`name` 2B、`bio` 5B，均非 NULL，共 **2 B**（逆序存 `0x05 0x02`）。
- NULL 值列表：2 个可空列，占 $\lceil 2/8 \rceil =$ **1 B**（`0x00`）。
- 记录头信息：**5 B**。
- 隐藏列：`DB_TRX_ID` 6B + `DB_ROLL_PTR` 7B = **13 B**（有显式主键，无 `DB_ROW_ID`）。
- 真实数据：`id` 4B + `'db'` 2B + `'hello'` 5B = **11 B**。
- 总计：$2 + 1 + 5 + 13 + 11 = \mathbf{32\text{ B}}$。

**行 2：`(43, NULL, 'hello')`**
- 变长长度列表：`name` 为 NULL 不存，仅存 `bio` 5B，共 **1 B**（`0x05`）。
- NULL 值列表：**1 B**（`name` 对应位为 1，即 `0x01`）。
- 记录头 + 隐藏列：$5 + 13 =$ **18 B**。
- 真实数据：`id` 4B + `name` 0B + `'hello'` 5B = **9 B**。
- 总计：$1 + 1 + 18 + 9 = \mathbf{29\text{ B}}$。

</details>

2. **为什么 InnoDB 不直接给每条记录配一个固定位置偏移指针，而要维持 `Page Directory` 槽位数组？** 如果每 1 条记录就建一个槽位（即每组 1 条），有什么收益与代价？

<details>
<summary>参考答案与解题思路</summary>

记录长度是**变长**的（含 `VARCHAR` 和不同数量的 `NULL` 列），不可能像数组一样用 `base + i * row_size` $O(1)$ 随机寻址；而如果给每条记录建一个 2B 槽位，插入/删除任意中间记录时都要移动后面所有槽位，且空间开销膨胀 6~8 倍（每页约 200 行时需 400B 目录区）。将记录按 4~8 条分组挂到一个槽位上，插入只影响当前页槽位并仅在组长达到 8 条时执行一次局部“分裂组”，既把页内查找压到了 $O(\log(N/6)) + 8$ 的极小常数，又把目录区体积压低到几十字节。

</details>

3. **Doublewrite 时序推演**：假设把 Doublewrite Buffer 的刷盘顺序弄反了——先离散写 `.ibd` 数据页，再顺序写 `#ib_16384_0.dblwr`——能否保证崩溃恢复安全？请分别分析崩溃发生在这两步之间时的后果。

<details>
<summary>参考答案与解题思路</summary>

**完全失效，绝不能颠倒！** 如果先离散写 `.ibd`，恰在写了前 4KB 后掉电，此时 `.ibd` 中的目标页已经成为残缺的 torn page；而 `dblwr` 区中保存的还是**上一轮或更早之前无关的旧页内容**，根本没有本次写入的完整新副本。重启后恢复流程既读不到完整新页，也找不到完整旧页，数据永久损坏。必须先完整落盘 `dblwr` 副本（`fsync` 成功），再改写 `.ibd` 目标页。

</details>

4. **Buffer Pool 参数实验**：在上面 Python 模拟脚本中，把 `old_time_ms` 改为 `0`（模拟有人为了“加快冷数据晋升”把 `innodb_old_blocks_time` 误调为 0），并在阶段 2 全表扫描时把每个冷页连续访问两次（间隔 10ms，模拟在同一页内顺序读多条记录）。请推理并验证此时 Midpoint LRU 会发生什么？

<details>
<summary>参考答案与解题思路</summary>

当 `old_time_ms = 0` 时，任何冷页插入 Old 区头部后，只要在同一毫秒或 10ms 后因为读取该页第 2 条记录而**二次命中**，就立刻满足 `now_ms - first_seen_ms >= 0`，于是立即被晋升至 **Young 区头部**！连续扫过 40 个冷页就会像推土机一样把 10 个真正热页全部从 Young 区尾部逐出，Midpoint 隔离机制彻底退化为朴素 LRU，扫描后 20 次热页访问命中数暴跌回 `10/20` 左右。这正是为什么线上务必保持 `innodb_old_blocks_time` 为默认 `1000`（而非 `0`）的根本原因。

</details>
