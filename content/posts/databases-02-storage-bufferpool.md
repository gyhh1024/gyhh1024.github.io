---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 2
series_title: 数据库
tags: [数据库, 存储引擎, InnoDB, Buffer Pool]
title: 数据库 02 · 存储引擎内部：页布局与 Buffer Pool
summary: 学完你能说清 InnoDB 为什么用 16KB 页、一行记录怎么算字节、Buffer Pool 为何不会被全表扫描冲垮，并能用命令查命中率、脏页、行格式和双写状态，排查缓存污染与磁盘暴涨。
---

## 本章目标与前置知识

上一章解决的是“SQL 写对、语义写对”。这一章往下钻一层：一条 SQL 找到的数据，在磁盘上到底是什么样子？为什么只查一行也要读 16KB？为什么备份或报表扫一次全表，第二天接口就变慢？这些问题的答案不在 SQL 语法里，而在存储页、行格式和 Buffer Pool 里。数学算账会保留，但默认折叠；主流程优先讲“这个设计解决什么线上问题、参数怎么配、指标怎么看”。

完成本章学习后，你应该能够：

- 用行存与列存的 I/O 账本解释：为什么 OLTP 选 InnoDB 行存，OLAP 选 ClickHouse/Parquet 列存，并在技术选型时说清理由；
- 画出 InnoDB 16KB 数据页的七个区域，说清 `Infimum/Supremum`、`Page Directory` 槽位与页内单向链表如何协同定位一行；
- 按 `Compact` / `Dynamic` 行格式估算一条记录占多少字节，判断 `TEXT/BLOB` 该不该拆表、一行会不会触发溢出；
- 说清 Buffer Pool 的 `Free`/`Flush`/`LRU` 三链表职责，以及 `innodb_old_blocks_time` 为什么能防止全表扫描把热页冲光；
- 用 `SHOW GLOBAL STATUS`、`SHOW VARIABLES`、`SHOW TABLE STATUS` 等命令检查 Buffer Pool 命中率、脏页、行格式和双写开关；
- 面试时能回答“为什么页是 16KB”“为什么有双写缓冲”“为什么全表扫描会拖垮缓存”“Buffer Pool 该配多大”。

前置知识：了解操作系统虚拟内存页（常见 4KB）、CPU 缓存行（常见 64B）与基本二进制位运算；已阅读第 1 章的关系与元组概念。

## 程序员视角：这章用在哪

**最直接的场景是 MySQL 性能排查。** 线上出现“白天正常、半夜跑完备份后接口变慢”“`SELECT *` 查宽表特别慢”“`DELETE` 删了很多数据但磁盘不降”“内存 64GB 的机器 OOM 被 kill”，排查到最后往往落在 Buffer Pool 配置、行格式、脏页刷盘和全表扫描污染上。你不一定负责改存储引擎源码，但一定要能看懂 `SHOW GLOBAL STATUS`、`SHOW TABLE STATUS` 这些指标，知道该调参数还是该改 SQL。

**第二类场景是存储选型与数据平台。** 同样是存一张订单表，OLTP 用 InnoDB 行存保证点查低延迟；做离线分析时把数据导出成 Parquet 列存，只扫金额列并压缩存储；实时分析用 ClickHouse 的 MergeTree；本地分析用 DuckDB；日志/时序场景可能用 LSM-Tree 的 RocksDB。这些系统共享同一套底层语言：页、行布局、缓存、压缩、写放大。理解这章，换引擎时能迁移认知。

**第三类场景是面试和稳定性建设。** “为什么 InnoDB 页默认 16KB 而不是 4KB？”“既然有 Redo Log，为什么还要 Doublewrite？”“Buffer Pool 配多大合适？”都是数据库方向的高频题。稳定性上，`Innodb_buffer_pool_wait_free`、脏页比例、命中率、全表扫描导致的 `read_ahead` 都被纳入监控；备份和报表查询要挪到从库，避免和在线热点抢 Buffer Pool。

**可以先跳过什么？** 第一次读可以先跳过记录头 40 位的逐位定义、`Compact` 行字节的完整手算，以及改进型 LRU 的模拟推导；等你要处理大字段拆表、OOM、或准备面试时再展开。下面这些点值得先掌握：

- 线上排查：Buffer Pool 命中率、脏页、`read_ahead`、`wait_free` 指标；
- 行格式：`ROW_FORMAT=DYNAMIC`、`TEXT/BLOB` 溢出、单行别太大；
- SQL 习惯：禁止 `SELECT *` 拉宽表、备份走从库、避免午夜大扫描冲缓存；
- 选型：行存 vs 列存、OLTP vs OLAP、压缩与写放大的取舍；
- 面试：16KB 页、七区结构、Page Directory、改进型 LRU、Doublewrite。

## 面向行 vs 面向列：存储布局决定工作负载

存储引擎面对的第一个问题是：把一张二维表映射成一维字节数组时，先沿“行”排，还是先沿“列”排？

- **行式存储（NSM）**：同一行的全部列紧挨着存。MySQL InnoDB、PostgreSQL Heap、SQLite 都属于这一类。
- **列式存储（DSM）**：同一列的所有取值紧挨着存。ClickHouse MergeTree、DuckDB、Apache Parquet 属于这一类。

用一个具体例子就明白了：表 `order_item` 有 1000 万行、10 列，每列 8 字节，整行 80 字节，全表约 800 MB。

- **OLTP 点查/更新一行**：行存只需定位包含该行的 1 个 16KB 页，读一次随机 I/O，80 字节落在相邻缓存行里；列存要去 10 个列文件里分别定位，产生 10 次随机 I/O 和 10 倍缓存开销，写入也要改 10 处。
- **OLAP 只算 `SUM(amount)`**：行存必须把 800 MB 全扫一遍，有效字节只有 80 MB，90% 的带宽浪费在无关列上；列存只读金额列的 80 MB，I/O 直接降到 1/10，同列数据类型一致还能用 RLE、字典编码、Bit-Packing 压缩，再用 SIMD 批量计算。

| 维度 | 行存（NSM / OLTP） | 列存（DSM / OLAP） |
| :--- | :--- | :--- |
| 单行点查与随机写 | 优（1 次定位读写整行） | 差（需触达多个列文件） |
| 宽表少量列聚合扫描 | 差（无关列污染缓存） | 优（I/O 与列数成正比） |
| 压缩比 | 一般（相邻字节类型异构） | 高（同构列可用 RLE/字典/Delta） |
| 典型代表 | InnoDB、PostgreSQL | ClickHouse、Parquet、DuckDB |

工程上还要注意：列存不是“所有分析都更快”。如果查询要 `SELECT *` 取整行、按主键高频更新、或做大量点查，列存的随机读和写放大反而更贵。选型时先看访问模式，不要只看“分析型”三个字。

<details>
<summary>数学推导（可选看）：行存/列存的 I/O 与带宽算账</summary>

设表有 N = 10^7 行、10 列、每列 8 字节，每行 80 字节，全表 800 MB；CPU Cache Line 为 64 字节。

- 行存做点查：读取包含目标行的 1 个 16KB 页，有效数据 80 字节，落在约 2 条 Cache Line（80 / 64 向上取整）。有效字节占比为 80 / 16384 ≈ 0.49%，但对单行读写而言只发生 1 次随机 I/O。
- 列存做点查：要访问 10 个列文件中第 k 行的位置，产生 10 次随机 I/O，缓存页数也按列计。
- OLAP 聚合：行存需流式读全表 800 MB，有效字节 80 MB，利用率 80 / 800 = 10%；列存只需读 amount 列 80 MB，I/O 为行存的 1/10。
- 压缩后：当同列值域接近、重复度高时（如状态码、日期、地区），RLE 或字典编码可进一步降低存储量；此时 CPU 侧可对同构数组使用 SIMD 向量化求值。

</details>

## InnoDB 16KB 数据页七区结构

InnoDB 以页为内存与磁盘交互的最小单位，默认页大小 16384 字节。`innodb_page_size` 可在初始化实例时设为 4KB、8KB、16KB、32KB 或 64KB，但**实例创建后不能在线修改**；生产上改动通常意味着重建实例与导入数据。为什么默认是 16KB？这是空间局部性与写放大的折中：页太小（如 4KB），B+ 树扇出下降、树高可能增加一层，多一次随机 I/O；页太大（如 64KB），改 1 个字节也要刷整页，双写和脏页刷盘成本上升，高并发下同页 latch 竞争也更激烈。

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

每个 InnoDB 索引数据页（`FIL_PAGE_INDEX`）分为七个区域：

| 区域 | 大小 | 作用 |
| :--- | :--- | :--- |
| File Header | 38 B | 表空间号、页号、上一页/下一页指针、校验和、LSN |
| Page Header | 56 B | 记录数、槽数、页层级、`PAGE_LAST_INSERT`/`PAGE_DIRECTION` 等 |
| Infimum + Supremum | 26 B | 两条伪记录，分别代表页内逻辑最小与最大键 |
| User Records | 不定 | 真实用户记录，按主键有序，页内用单向链表串联 |
| Free Space | 不定 | 尚未使用的空间，记录区向高地址增长、目录区从尾部逆向增长 |
| Page Directory | 不定 | 每 4~8 条记录一组，槽位记录组末记录的页内偏移 |
| File Trailer | 8 B | 校验和 + LSN 低 32 位，用于发现刷盘半写 |

几个容易被低估的设计：

- **Infimum/Supremum 不是普通记录**，它们把页内所有真实记录串成 `Infimum → r1 → r2 → ... → Supremum`，消除空页、首尾插入、删除时的空指针分支。
- **页内既要能二分，又不能让插入搬移太多数据**：记录按主键排成单向链表（链表不能二分），Page Directory 每 4~8 条记录留一个槽位；查找时先对槽位数组二分，再沿链表走最多约 8 步，插入时只影响所在组，组满才分裂。
- **页间是双向链表**：File Header 里的 `FIL_PAGE_PREV` 与 `FIL_PAGE_NEXT` 把同层页串起来，范围扫描和 `ORDER BY ... DESC` 才能反向读；页内记录只有 2 字节相对偏移的 `next_record`。

单页扣除固定头尾后，可用于记录与目录的空间约为：

$$
S_{\text{usable}} = 16384 - 38 - 56 - 26 - 8 = 16256\text{ B}
$$

<details>
<summary>数学推导（可选看）：页可用空间、槽位开销与单页行数上界</summary>

固定开销为 File Header 38B、Page Header 56B、Infimum/Supremum 26B、File Trailer 8B：

$$
S_{\text{usable}} = 16384 - 38 - 56 - 26 - 8 = 16256\text{ B}
$$

Page Directory 的槽位每槽 2 字节，每 4~8 条记录一组。若一页存 100 条记录，按每组 6 条估算约需 ⌈100/6⌉ = 17 个槽位，占 34 字节；于是 User Records 可用空间约 16256 - 34 = 16222 字节。实际实现中槽位与空闲空间共享同一页，因此保守估算可把槽位开销算进可用空间。

InnoDB 要求每个 B+ 树数据页至少能容纳 2 条记录，否则插入/分裂无法正常工作。按 16KB 页估算，单条记录在原页上的存储阈值约 8098 字节；行定义本身还受 MySQL 65535 字节最大行长度限制，且所有列按最大字节宽度求和，需要与行溢出机制分开理解。

</details>

## 行格式详解：Compact、Dynamic 与行溢出

决定“一条记录具体占多少字节”的是行格式。MySQL 5.6 默认 `Compact`，MySQL 5.7/8.0 默认 `Dynamic`（Barracuda 文件格式）。一条记录由**额外信息**和**真实数据**组成：

```text
+------------------+------------+--------------+----------------------------+
| 变长字段长度列表  | NULL值列表  | 记录头信息    | 真实数据（隐藏列 + 用户列） |
| （逆序，1或2B/列）| （逆序按位）| （固定 5 B） | DB_ROW_ID / TRX_ID / ROLL_PTR |
+------------------+------------+--------------+----------------------------+
```

### 一条记录由哪几部分组成

- **变长字段长度列表**：只记录 `VARCHAR`、`TEXT`、`BLOB` 等非 NULL 变长列的实际字节长度，按定义顺序逆序存放。某列最大字节宽度不超过 255，或实际长度不超过 127，占 1 字节；否则占 2 字节（最高位用作双字节标志，所以单字节上限是 127 而不是 255）。
- **NULL 值列表**：只针对可空列，每列 1 bit，1 表示该列为 NULL，且该列在真实数据区完全不占空间；逆序排列，不足一字节高位补 0。
- **记录头信息**：固定 5 字节（40 位），包含删除标记、`min_rec_mask`、`n_owned`、`heap_no`、`record_type`、`next_record`。其中 `delete_mask` 标记逻辑删除（`DELETE` 不立即搬移记录，而是置位并链入页内垃圾链表）；`min_rec_mask` 标记 B+ 树非叶层每层最左记录；`n_owned` 记录分组末记录的组内条数（1~8）；`heap_no` 是页内物理位置（0/1 为 Infimum/Supremum，用户记录从 2 起）；`record_type` 取 0/1/2/3 分别表示普通用户记录、非叶目录项、Infimum、Supremum；`next_record` 是到下一条记录真实数据首字节的有符号相对偏移。
- **隐藏列**：聚簇索引记录固定带 `DB_TRX_ID`（6B，最近修改事务 ID，第 6 章 MVCC 会用）与 `DB_ROLL_PTR`（7B，指向 Undo Log 版本链）。若表既无显式主键又无非空唯一索引，InnoDB 再加一个 6B 的隐藏自增 `DB_ROW_ID`。
- **真实数据**：用户列按定义顺序存放；多字节字符集下 `VARCHAR` 的可变长度要按实际字节算。

手算一条记录的字节数时，顺序是：变长长度列表 → NULL 位图 → 5B 记录头 → 隐藏列 → 各列真实数据。下面用第 1 章作业里的同款算例走一遍。

<details>
<summary>数学推导（可选看）：Compact 记录逐字节计算与行溢出阈值</summary>

#### 例 1：`u(id INT PRIMARY KEY, name VARCHAR(20), bio VARCHAR(300))`

`utf8mb4` 下 `name` 最大 80 字节、`bio` 最大 1200 字节，两列均可空。插入 `(42, 'db', 'hello')`：

- 变长长度列表：`name` 实际 2 字节（最大 80 ≤ 255，占 1B），`bio` 实际 5 字节（最大 1200 > 255，但实际 5 ≤ 127，占 1B），共 2B，逆序存为 `0x05 0x02`。
- NULL 位图：2 个可空列，占 ⌈2/8⌉ = 1B，值为 `0x00`。
- 记录头：5B。
- 隐藏列：`DB_TRX_ID` 6B + `DB_ROLL_PTR` 7B = 13B（有显式主键，无 `DB_ROW_ID`）。
- 真实数据：`id` 4B + `'db'` 2B + `'hello'` 5B = 11B。
- 合计：2 + 1 + 5 + 13 + 11 = 32B。

插入 `(43, NULL, 'hello')`：

- 变长长度列表：`name` 为 NULL 不记录，仅 `bio` 的 5B 长度占 1B。
- NULL 位图：1B，`name` 对应位为 1。
- 记录头 + 隐藏列：18B。
- 真实数据：`id` 4B + `name` 0B + `'hello'` 5B = 9B。
- 合计：1 + 1 + 18 + 9 = 29B。

#### 例 2：第 1 章作业里的 `t(id INT PRIMARY KEY, a VARCHAR(20), b VARCHAR(100), c CHAR(4))`

`utf8mb4` 下 `a` 最大 80B、`b` 最大 400B，`a, b, c` 均可空。插入 `(1, 'hi', NULL, 'ok')`：

- 变长长度列表：`b` 为 NULL 不记录；`a` 实际 2B，占 1B（`0x02`）。
- NULL 位图：3 个可空列占 1B（`b` 对应位为 1，值 `0x02`）。
- 记录头 5B，隐藏列 13B。
- 真实数据：`id` 4B + `a` 2B + `b` 0B + `c` 4B = 10B。
- 合计：1 + 1 + 5 + 13 + 10 = 30B。

注意：多字节字符集下 `CHAR(4)` 底层也按变长存储并进入变长长度列表，上面的 4B 是演示简化；真实字节数需按版本与字符集实测。

#### 行溢出阈值

`Compact/Redundant` 在原页保留该列前 768 字节前缀，后接 20 字节溢出页指针（表空间 ID、页号、页内偏移、未存储长度）；`Dynamic/Compressed` 原页一个字节前缀都不留，只放 20 字节指针。按 16KB 页、至少容纳 2 条完整记录的要求，原页单行阈值约 8098 字节（16256 / 2 扣除头开销与行指针后的估算值）。

</details>

### 行溢出与“单页至少两条记录”约束

一行插入 60KB 的 `TEXT` 显然塞不进 16KB 页，这时发生**行溢出**，`Compact` 与 `Dynamic` 的区别就在这里：

- **`Compact` / `Redundant`**：原页保留该列前 768 字节前缀，再放 20 字节溢出页指针，剩余字节拆到 `BLOB` 溢出页。若一张表有多个大列，原页很快被 768B 前缀塞满。
- **`Dynamic` / `Compressed`**：原页只放 20 字节指针，整列搬到外部溢出页。叶子页能塞更多行，B+ 树更矮更胖，点查主键时不加载大字段。

InnoDB 要求**每个 B+ 树数据页至少能容纳 2 条完整记录**，否则无法正常分裂。实际工程建议更保守：大文本、大 JSON、图片 URL 列表尽量拆到独立扩展表，主表保持窄而短；查询时明确列出需要的列，不要 `SELECT *`。`ROW_FORMAT` 可以用 `SHOW TABLE STATUS` 或 `information_schema.tables` 的 `ROW_FORMAT` 列查看；8.0 默认已经是 `Dynamic`，但迁移来的老表可能还是 `Compact`。

## Buffer Pool 架构与改进型 LRU

内存访问约 100 ns，NVMe SSD 随机读约 50~100 μs（慢 500~1000 倍），机械硬盘寻道约 5~10 ms（慢几万倍）。Buffer Pool 的作用就是在内存里划一块大区域（默认 128 MB，线上常配物理内存的 60%~75%），把磁盘页缓存起来，并拦截大部分写操作（持久性由第 5 章 WAL 保证）。

Buffer Pool 由成对的**控制块**（约占页大小 5%）和**缓冲页**（16KB）组成，并维护 `page_id → frame` 的哈希表，以及三条双向链表：

1. **`Free List`**：尚未装入磁盘页的空闲缓冲页；启动时全部在这里。
2. **`Flush List`**：已在内存中修改、尚未刷回的**脏页**，按首次修改的 LSN 排序，供后台 page cleaner 推进 checkpoint、回收 Redo 空间。
3. **`LRU List`**：已缓存的页，内存不足时决定淘汰谁。

### 为什么朴素 LRU 会被全表扫描击穿

普通 LRU 把新读页插头部、满时淘汰尾部，会遭遇两类缓存污染：

- **预读失效**：InnoDB 有线性预读（同一区连续访问超过 `innodb_read_ahead_threshold`，默认 56 页时异步预读下一个 64 页区）与随机预读。预读进来的页若无人访问，却把热页挤出内存。
- **大表全表扫描**：深夜一条统计 SQL 或 `mysqldump` 扫过一张 50GB 冷表，把 32GB Buffer Pool 里白天预热的热页全部冲掉，次日早高峰 QPS 雪崩。

InnoDB 的解法是**改进型 LRU（Midpoint Insertion）**：按 `innodb_old_blocks_pct = 37` 把链表切成 Young（约 5/8）和 Old（约 3/8）两段，再配合 `innodb_old_blocks_time = 1000` 毫秒：

- 新从磁盘读入的页不插链头，只插 Old 区头部（Midpoint）；
- 同一扫描线程很快再次访问它（例如同一页内读多条记录，间隔小于 1000ms）不会晋升；
- 只有在 Old 区停留超过 1000ms 后再次被访问，才晋升到 Young 区头部。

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

> **提示**：Young 区内部还有防抖动优化。InnoDB 默认只在访问 Young 区后 3/4 的页时才移动到链头；访问前 1/4 的热页原地命中，避免海量热读争抢同一把 LRU mutex。

<details>
<summary>数学推导（可选看）：Buffer Pool 命中率与 Midpoint LRU 隔离效果</summary>

#### 命中率

设一段时间内缓冲页访问请求为 P，未命中并触发磁盘读的次数为 M，则命中率为：

$$
H = 1 - \frac{M}{P}
$$

生产常用 `Innodb_buffer_pool_read_requests` 作为 P 的近似、`Innodb_buffer_pool_reads` 作为 M 的近似（同时还要看 `Innodb_buffer_pool_read_ahead`，预读命中不等于业务命中）。健康值通常要求长期高于 99%，但要结合业务读写比例与数据量判断；冷库刚启动时命中率低是正常现象。

#### 为什么 5/8 : 3/8 能隔离扫描

设容量 C = 16 页，`old_blocks_pct = 37`，则 Old 区约 ⌈16 × 0.375⌉ = 6 页，Young 区 10 页。访问序列分三段：预热 10 个热页（访问间隔 600ms）、扫描 40 个冷页（每页间隔 10ms）、回访 10 个热页两轮。

- 朴素 LRU：扫描 40 个冷页会把 16 页缓存全部替换成冷页，热页在扫描后第一轮全部未命中，需重新装入；20 次回访命中约 10 次。
- Midpoint LRU：热页先晋升到 Young 区并占满；冷页只进 Old 区，Old 区 6 个位置循环淘汰，扫描结束后 10 个热页仍在 Young 区；回访 20 次全部命中。

若把 `innodb_old_blocks_time` 误设为 0，冷页第二次访问会立刻晋升，隔离失效；若设为过大的值（如 10000ms），真正的热页需要更久才被保护，冷启动期性能受影响。默认 1000ms 是工程折中。

</details>

## 双写缓冲：拯救部分页写（Partial Page Write）

既然第 5 章会讲 Redo Log 保证持久性，为什么 InnoDB 还要把脏页写两次？因为 InnoDB 数据页 16KB，传统磁盘扇区 512B，OS 文件系统页 4KB；把一个 16KB 脏页写到 `.ibd` 时要落盘 4 个 4KB 块（或 32 个 512B 扇区）。如果写完前 4KB 突然断电，磁盘上会留下“前 4KB 新、后 12KB 旧”的残缺页，即**部分页写（Partial Page Write / Torn Page）**。

此时 Redo Log 也救不了：Redo 记录的是“在表空间 s 的第 p 页偏移 0x210 处修改某字段”这类物理-逻辑信息，它要求**重放的基础页本身是完好一致的**。面对校验和都对不上的烂页，重放 Redo 只会更乱。

Doublewrite Buffer 的修复闭环是：

1. 刷脏时先用 `memcpy` 把脏页拷贝到内存双写缓冲（约 2MB），再**顺序写入**磁盘独立的双写区域并 `fsync`；
2. 把这些脏页**离散写**回各自的 `.ibd` 表空间；
3. 崩溃恢复时，如果某页校验失败或 Header/Trailer LSN 不一致，就从完好的双写副本找到完整页覆盖残缺页，再重放 Redo。

崩溃点不同，恢复路径也不同：

| 崩溃时刻 | 磁盘状态 | 恢复动作 |
| :--- | :--- | :--- |
| 第 1 步写双写区时断电 | `.ibd` 还未被写，旧页完好 | 直接从 `.ibd` 重放 Redo，双写副本不完整也无妨 |
| 第 2 步写 `.ibd` 时断电 | `.ibd` 可能半写，双写区已有完整新副本 | 用双写副本覆盖残缺页，再重放 Redo |
| 正常完成 | 双写区与 `.ibd` 都有完整页 | 无需恢复 |

版本差异：MySQL 8.0.20 之前双写缓冲位于 `ibdata1`；8.0.20+ 独立为 `#ib_16384_0.dblwr` 等文件，可用 `innodb_doublewrite_dir`、`innodb_doublewrite_files` 配置。MySQL 8.0.20+ 还引入了 `innodb_doublewrite_pages` 等批量控制参数。除非设备/文件系统经过严格验证支持 16KB 原子写，否则不要关闭双写；云盘、普通 SSD、RAID 缓存都不应想当然地认为具备掉电原子写保证。

## 完整可运行实验：改进型 LRU 抗全表扫描污染对比

下面代码不依赖第三方库，实现**朴素 LRU**与**InnoDB Midpoint LRU**（5/8 : 3/8 冷热分离 + `old_time_ms = 1000`），并喂入同一段确定性访问序列：预热 10 个热页 → 突发全表扫描 40 个冷页（每页间隔 10ms）→ 回访热页两轮。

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

总缓冲只有 16 页、冷扫描却有 40 页，朴素 LRU 在扫描后的第一轮回访中 100% 未命中，而 Midpoint LRU 把 40 个冷页拦在 Old 区，Young 区 10 个热页完好无损，扫描后 20 次回访全部命中。

## 面试高频与速查

**Q：InnoDB 为什么默认用 16KB 页？改成 4KB 或 64KB 会怎样？**

A：折中空间局部性与写放大。页太小（4KB）扇出下降、树高可能多一层；页太大（64KB）改少量字节也要刷整页，双写与脏页刷盘成本上升，页内竞争更激烈。`innodb_page_size` 初始化后不能在线改。

**Q：既然有 Redo Log，为什么还要 Doublewrite？**

A：Redo 要求重放的基础页完好；16KB 页写到 4KB/512B 介质上可能半写（torn page），校验失败后 Redo 无法修复。Doublewrite 先顺序落一份完整副本，恢复时用副本覆盖残缺页，再重放 Redo。

**Q：Buffer Pool 的 LRU 为什么要分 Young/Old 两段？参数怎么配？**

A：防止大表全表扫描和预读把热页全部冲掉。新页先进 Old 区，停留超过 `innodb_old_blocks_time` 后才晋升。通用配置保持 `innodb_old_blocks_pct=37`、`innodb_old_blocks_time=1000`；没有明确压测结论不要把它设成 0。

**Q：Buffer Pool 配多大？命中率多少算健康？**

A：专用数据库节点常见做法是物理内存的 60%~75%，要预留控制块（约 5%）、Redo/Log Buffer、连接线程、排序缓存和 OS 页缓存。长期命中率通常要求高于 99%，并结合 `Innodb_buffer_pool_wait_free`、脏页比例和慢查询一起看。

**Q：为什么 `SELECT *` 查宽表很慢？**

A：`SELECT *` 会拉取不需要的列，宽表可能包含 `TEXT/BLOB`，旧 `Compact` 格式还有页内 768B 前缀膨胀；读更多页、占更多 Buffer Pool、网络传输也更大。只查需要的列，大字段拆表，使用 `DYNAMIC`。

**Q：`DELETE` 了大量数据，为什么 `.ibd` 文件不缩小？**

A：InnoDB 的 `DELETE` 是逻辑删除，记录先标删除位并进入页内垃圾链表供复用，空间不会主动还给文件系统。需要 `OPTIMIZE TABLE` / 重建表空间，或用分区表 `DROP PARTITION` 归档。

**Q：行存和列存怎么选？**

A：看访问模式。点查、随机更新、事务型业务选行存（InnoDB）；大宽表少量列聚合、扫描分析、高压缩比选列存（ClickHouse/Parquet/DuckDB）。不要只看“数据量大”就上列存，`SELECT *` 和频繁单行更新会让列存很难受。

**Q：`Compact` 和 `Dynamic` 行格式的区别？**

A：核心是行溢出处理。`Compact` 在原页保留大列前 768B 前缀 + 20B 指针；`Dynamic` 原页只留 20B 指针，整列进溢出页。`Dynamic` 叶子页能放更多行、点查不加载大字段，所以 5.7/8.0 默认用它。

### 一句话记住

- 页是 I/O 最小单位；16KB 是扇出与写放大的折中。
- 一行记录 = 变长长度列表 + NULL 位图 + 5B 头 + 隐藏列 + 真实数据。
- 大字段不要留在主表；`Dynamic` + 拆表 + 只查需要的列。
- Buffer Pool 三条链表：Free 找空页，Flush 管脏页，LRU 管淘汰；新页先进 Old 区。
- 备份、报表、大批量扫描尽量去从库；不要用全表扫描去考验共享缓存。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 深夜跑完全库备份/报表后，次日业务延迟飙升 | `mysqldump` 或慢 SQL 全表扫描污染 Buffer Pool 热页，或误把 `innodb_old_blocks_time` 设为 0 | 保持 `innodb_old_blocks_time=1000`、`innodb_old_blocks_pct=37`；备份加 `--single-transaction` 并尽量在从库执行 |
| `SELECT *` 在含 `TEXT/BLOB` 宽表上异常慢 | 旧 `Compact` 格式前缀膨胀，或查询拉取了不需要的溢出行指针页 | 迁移为 `ROW_FORMAT=DYNAMIC`；查询严禁 `SELECT *`；大文本拆到独立从表 |
| 大量 `UPDATE`/`DELETE` 后 `.ibd` 体积不下降 | 逻辑删除只置 `delete_mask` 并回收进页内垃圾链表，不主动归还文件系统 | `OPTIMIZE TABLE` 或在低峰重建表空间；设计归档策略按分区 `DROP PARTITION` |
| 误以为设备具备掉电原子写而关闭双写，最终页损坏 | 部分 SSD/ZFS/RAID 标称支持 16KB 原子写，但固件或缓存未真正保证 | 仅在经严格验证的设备/文件系统上评估关闭；通用云盘/SSD 保持双写开启 |
| 物理内存 64GB，Buffer Pool 配 60GB 后触发 OOM Kill | 控制块（约 +5%）、Redo/Log Buffer、连接线程栈、排序缓存、OS 页缓存未预留 | 专用 DB 节点配物理内存的 60%~75%，并监控命中率、脏页与 `Innodb_buffer_pool_wait_free` |
| 修改 `innodb_page_size` 后实例起不来 | 该参数只能在初始化实例时设置，已有数据文件页大小固定 | 必须新建实例并导入数据；不要在线修改 |
| 命中率 99% 却仍然慢 | 缓存命中的是逻辑读，慢可能来自锁等待、刷脏、排序、临时表或网络 | 结合慢日志、`EXPLAIN`、`SHOW ENGINE INNODB STATUS`、等待事件一起看，不能只看命中率 |
| 报表查询把 Buffer Pool 打满后出现大量 wait_free | Buffer Pool 不足或短时间大量新页进入，后台刷脏跟不上 | 限制并发大查询、错峰或走从库；评估扩容；检查脏页比例和刷盘能力 |

### 排错命令与定位步骤

1. **先看命中率与未命中量**。`Innodb_buffer_pool_reads` 是真正从磁盘读的次数，`Innodb_buffer_pool_read_requests` 是逻辑读请求。样本窗口内的比值比“启动至今累计值”更有意义。
2. **看空闲页、脏页、等待空闲页**。`Innodb_buffer_pool_pages_free` 长期接近 0、`Innodb_buffer_pool_wait_free` 持续增长，说明 Buffer Pool 不足或刷脏跟不上；`Innodb_buffer_pool_pages_dirty` 持续偏高要查刷脏配置和写压力。
3. **看页大小、行格式、双写开关与冷热参数**。这些是“配置事实”，一次查清，避免猜。
4. **定位大扫描来源**。开启慢查询日志，或用 `performance_schema` 找单次逻辑读/扫描行数异常的 SQL；备份、报表、离线任务优先挪到从库。
5. **看行溢出与表体积**。`SHOW TABLE STATUS` 或 `information_schema.tables` 查 `ROW_FORMAT`、`Data_length`；大文本列多时评估拆表。

```sql
-- MySQL 8.0：计算样本窗口内的 Buffer Pool 命中率
SELECT
  ROUND((1 - reads / NULLIF(read_requests, 0)) * 100, 2) AS hit_rate_pct,
  reads AS disk_reads,
  read_requests AS logical_reads
FROM (
  SELECT
    (SELECT VARIABLE_VALUE FROM performance_schema.global_status
     WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads') AS reads,
    (SELECT VARIABLE_VALUE FROM performance_schema.global_status
     WHERE VARIABLE_NAME = 'Innodb_buffer_pool_read_requests') AS read_requests
) t;

-- 看页状态与关键参数
SHOW GLOBAL STATUS LIKE 'Innodb_buffer_pool_pages%';
SHOW GLOBAL STATUS LIKE 'Innodb_buffer_pool_wait_free';
SHOW VARIABLES LIKE 'innodb_buffer_pool_size';
SHOW VARIABLES LIKE 'innodb_page_size';
SHOW VARIABLES LIKE 'innodb_old_blocks_time';
SHOW VARIABLES LIKE 'innodb_doublewrite';

-- 看表的行格式与体积（换成你的库名）
SELECT table_name, row_format,
       ROUND(data_length / 1024 / 1024, 2)  AS data_mb,
       ROUND(index_length / 1024 / 1024, 2) AS index_mb
FROM information_schema.tables
WHERE table_schema = 'app' AND table_name = 'orders';
```

指标速查：`Innodb_buffer_pool_pages_free` 长期为 0、`Innodb_buffer_pool_wait_free` 增长、`Innodb_buffer_pool_pages_dirty / Innodb_buffer_pool_pages_total` 过高、`Innodb_buffer_pool_read_ahead` 突增，都值得结合业务排查。注意这些是累计计数器，要看采样区间的增量。

### 工程实践建议

- **把“热数据”留在缓存里**：核心表窄化、只取必要列、大字段拆表；备份和报表放从库，离线分析走列存或数仓。
- **参数先保默认再调**：`innodb_old_blocks_time=1000`、`innodb_old_blocks_pct=37`、`innodb_doublewrite=ON` 不要为了“看起来更快”随手改；Buffer Pool 大小按内存预算与压测结果定。
- **给慢查询设预算**：扫描行数、逻辑读、临时表、filesort 都要有可观测指标；不要等 P99 报警才看。
- **大字段治理**：`TEXT/BLOB` 的读写模式与主表不同，能拆就拆；确需放在一起时使用 `DYNAMIC`，并控制单行总长度。
- **上线前演练恢复**：双写与 Redo 的恢复流程要在测试环境实际演练；理解“崩溃点在哪一步”比背结论更重要。

## 实战小任务

**目标（约 20 分钟）**：写一个 60 行以内的 Python 小工具，按 `Compact` 规则计算两条记录的字节数，并估算 100 万行需要多少 16KB 页；再用一条 SQL 检查线上 Buffer Pool 状态。

**步骤**：

1. 新建 `row_size.py`，实现 `compact_row_size(schema, values, has_pk=True)`；
2. 用表 `u(id INT PRIMARY KEY, name VARCHAR(20), bio VARCHAR(300))` 跑 `(42, 'db', 'hello')` 与 `(43, NULL, 'hello')`；
3. 核对输出是否为 32B 与 29B，并验证“NULL 列不占真实数据、位图只占 1B”；
4. 用 `16256 / 记录大小` 估算每页理论行数（不扣槽位与页目录），再算 100 万行的页数与体积；
5. 在 MySQL 8.0 从库执行下面第二条 SQL，记录命中率、`wait_free` 与缓存的 `innodb_old_blocks_time`。

```python
# row_size.py：按 Compact 规则估算记录大小（教学简化，未计槽位与页目录）
import math

# (列名, 最大字节宽度, 是否变长, 是否可空)
schema = [
    ("id",   4,    False, False),
    ("name", 80,   True,  True),   # VARCHAR(20) utf8mb4
    ("bio",  1200, True,  True),   # VARCHAR(300) utf8mb4
]
NULLABLE_COUNT = sum(1 for _, _, _, nullable in schema if nullable)


def compact_row_size(schema, values, has_pk=True):
    var_len_bytes = 0
    data_bytes = 0
    for (name, max_bytes, is_var, nullable), value in zip(schema, values):
        if value is None:
            continue                      # NULL 列不写真实数据，也不写变长长度
        actual = len(value.encode("utf-8")) if isinstance(value, str) else 4
        data_bytes += actual
        if is_var:
            # 最大宽度 <=255，或实际长度 <=127：1B；否则 2B
            var_len_bytes += 1 if (max_bytes <= 255 or actual <= 127) else 2
    null_bitmap = math.ceil(NULLABLE_COUNT / 8) if NULLABLE_COUNT else 0
    header = 5
    hidden = 13 if has_pk else 19          # TRX_ID(6) + ROLL_PTR(7)，无主键再加 ROW_ID(6)
    return var_len_bytes + null_bitmap + header + hidden + data_bytes


rows = [
    ("行 1 (42, 'db', 'hello')",       [42, "db", "hello"]),
    ("行 2 (43, NULL, 'hello')",       [43, None, "hello"]),
]
for label, values in rows:
    size = compact_row_size(schema, values)
    per_page = 16256 // size
    pages = math.ceil(1_000_000 / per_page)
    mb = pages * 16384 / 1024 / 1024
    print(f"{label}: {size} B -> 理论上限 {per_page} 行/页, "
          f"100 万行约 {pages} 页 ({mb:.1f} MB, 未计槽位/页目录)")
```

预期输出：

```text
行 1 (42, 'db', 'hello'): 32 B -> 理论上限 508 行/页, 100 万行约 1969 页 (30.8 MB, 未计槽位/页目录)
行 2 (43, NULL, 'hello'): 29 B -> 理论上限 560 行/页, 100 万行约 1786 页 (27.9 MB, 未计槽位/页目录)
```

再在 MySQL 8.0 从库执行诊断 SQL：

```sql
-- 1) 样本窗口内的 Buffer Pool 命中率（多次采样看增量更准）
SELECT
  ROUND((1 - reads / NULLIF(read_requests, 0)) * 100, 2) AS hit_rate_pct,
  reads AS disk_reads, read_requests AS logical_reads
FROM (
  SELECT
    (SELECT VARIABLE_VALUE FROM performance_schema.global_status
     WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads') AS reads,
    (SELECT VARIABLE_VALUE FROM performance_schema.global_status
     WHERE VARIABLE_NAME = 'Innodb_buffer_pool_read_requests') AS read_requests
) t;

-- 2) 看等待空闲页与关键参数
SHOW GLOBAL STATUS LIKE 'Innodb_buffer_pool_wait_free';
SHOW VARIABLES LIKE 'innodb_old_blocks_time';
SHOW VARIABLES LIKE 'innodb_buffer_pool_size';
```

**验收标准**：

- 两条记录分别输出 32B、29B，且能解释 `name` 为 NULL 时长度列表从 2B 降到 1B、NULL 位图仍为 1B；
- 能说出页数估算为什么是“理论上限”（没有扣 Page Directory 槽位、行指针和填充率）；
- 能从 SQL 结果读出命中率与 `wait_free`，并说明“累计命中率”和“窗口命中率”的差别。

**可选扩展**：把 `bio` 的实际值换成长度 130 的字符串，观察变长长度列表从 1B 变成 2B；再加一列 `TEXT`，估算行溢出的触发条件，并把大字段拆到独立表后重新对比。

## 本章小结

- 行存用连续记录换 OLTP 点查低延迟，列存用同构连续换 OLAP 压缩与批量扫描；选型先看访问模式，不只看数据量。
- InnoDB 页是 I/O 基本单位：16KB、七区布局、页间双向链表 + 页内单向链表 + Page Directory 槽位二分；页内查找是“槽位二分 + 最多约 8 步链表”。
- 一条记录的大小由变长长度列表、NULL 位图、5B 记录头、隐藏列和真实数据共同决定；大字段在 `Compact` 留 768B 前缀，在 `Dynamic` 只留 20B 指针。
- Buffer Pool 靠 `Free`/`Flush`/`LRU` 三链表管理；改进型 LRU 把新页放 Old 区并配合 1 秒窗口，抵御预读与全表扫描污染。
- Doublewrite 解决 16KB 页在 4KB/512B 介质上的部分页写；它先落完整副本再写数据页，崩溃恢复时用副本修复再重放 Redo。
- 排查顺序：先确认配置事实（页大小、行格式、双写、冷热参数），再看命中率/脏页/`wait_free`，最后定位大扫描或大字段来源。

## 动手练习与思考题

1. **Compact 行字节精确计算**：某表 `u(id INT PRIMARY KEY, name VARCHAR(20), bio VARCHAR(300))`，使用 `utf8mb4` 字符集，`name` 与 `bio` 均允许为 `NULL`，采用 `Compact` 行格式。请计算插入行 `(42, 'db', 'hello')` 与 `(43, NULL, 'hello')` 各自占用的总字节数（含变长长度列表、NULL 列表、5B 记录头、隐藏列与数据区）。

<details>
<summary>参考答案与解题思路</summary>

先看两列最大字节宽度：`name` 最大 20 × 4 = 80 ≤ 255 字节，恒占 1B；`bio` 最大 300 × 4 = 1200 > 255 字节，但实际 `'hello'` 长度 5 ≤ 127，也占 1B。

**行 1：`(42, 'db', 'hello')`**
- 变长长度列表：`name` 2B、`bio` 5B，均非 NULL，共 2B（逆序存 `0x05 0x02`）。
- NULL 值列表：2 个可空列，占 1B（`0x00`）。
- 记录头信息：5B。
- 隐藏列：`DB_TRX_ID` 6B + `DB_ROLL_PTR` 7B = 13B（有显式主键，无 `DB_ROW_ID`）。
- 真实数据：`id` 4B + `'db'` 2B + `'hello'` 5B = 11B。
- 总计：2 + 1 + 5 + 13 + 11 = **32B**。

**行 2：`(43, NULL, 'hello')`**
- 变长长度列表：`name` 为 NULL 不存，仅存 `bio` 5B，共 1B（`0x05`）。
- NULL 值列表：1B（`name` 对应位为 1，即 `0x01`）。
- 记录头 + 隐藏列：5 + 13 = 18B。
- 真实数据：`id` 4B + `name` 0B + `'hello'` 5B = 9B。
- 总计：1 + 1 + 18 + 9 = **29B**。

</details>

2. **为什么 InnoDB 不直接给每条记录配一个固定位置偏移指针，而要维持 `Page Directory` 槽位数组？** 如果每 1 条记录就建一个槽位（即每组 1 条），有什么收益与代价？

<details>
<summary>参考答案与解题思路</summary>

记录长度是**变长**的（含 `VARCHAR` 和不同数量的 `NULL` 列），不可能像数组一样用 `base + i * row_size` 做 O(1) 随机寻址；而如果给每条记录建一个 2B 槽位，插入/删除任意中间记录时都要移动后面所有槽位，且空间开销膨胀 6~8 倍（每页约 200 行时需 400B 目录区）。

将记录按 4~8 条分组挂到一个槽位上，插入只影响当前组，仅在组长达到 8 条时执行一次局部“分裂组”，既把页内查找压到很小的常数（槽位二分 + 最多 8 步链表），又把目录区体积压低到几十字节。代价是插入时的局部维护略复杂、查找不是纯二分；这是用少量实现复杂度换空间与插入稳定性。

</details>

3. **Doublewrite 时序推演**：假设把 Doublewrite Buffer 的刷盘顺序弄反了——先离散写 `.ibd` 数据页，再顺序写 `#ib_16384_0.dblwr`——能否保证崩溃恢复安全？请分别分析崩溃发生在这两步之间时的后果。

<details>
<summary>参考答案与解题思路</summary>

**完全失效，绝不能颠倒！** 如果先离散写 `.ibd`，恰在写了前 4KB 后掉电，此时 `.ibd` 的目标页已经成为残缺的 torn page；而双写区中保存的还是**上一轮或更早之前无关的旧页内容**，根本没有本次写入的完整新副本。重启后恢复流程既读不到完整新页，也找不到完整旧页，数据永久损坏。

必须先完整落盘双写副本（`fsync` 成功），再改写 `.ibd` 目标页。这样无论 `.ibd` 写到哪一步掉电，都能从双写区拿到完整新页覆盖，再重放 Redo。

</details>

4. **Buffer Pool 参数实验**：在本章模拟脚本中，把 `old_time_ms` 改为 `0`（模拟有人为了“加快冷数据晋升”把 `innodb_old_blocks_time` 误调为 0），并在阶段 2 全表扫描时把每个冷页连续访问两次（间隔 10ms，模拟在同一页内顺序读多条记录）。请推理并验证此时 Midpoint LRU 会发生什么？

<details>
<summary>参考答案与解题思路</summary>

当 `old_time_ms = 0` 时，任何冷页插入 Old 区头部后，只要因读取该页第 2 条记录而**二次命中**，就立刻满足 `now_ms - first_seen_ms >= 0`，于是立即晋升至 Young 区头部。连续扫过 40 个冷页就会像推土机一样把 10 个真正热页从 Young 区尾部逐出，Midpoint 隔离机制退化为朴素 LRU，扫描后 20 次热页回访命中数暴跌回约 10/20。

这正是线上务必保持 `innodb_old_blocks_time` 为默认 1000ms 的根本原因。要验证只需把代码中 `old_time_ms=1000` 改成 `0`、扫描阶段每页访问两次，再观察 `扫描后 Young 区存活热页` 与命中数。

</details>
