---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 3
series_title: 数据库
tags: [数据库, B+树, 索引, LSM-Tree]
title: 数据库 03 · B+ 树索引原理、分裂合并与代价计算
summary: 学完你能为慢 SQL 设计联合索引、判断覆盖索引与回表，手算 3 层 B+ 树能装多少行，用 EXPLAIN 和 key_len 验证索引是否生效，并避开 UUID 主键、深分页与十大索引失效坑。
---

## 本章目标与前置知识

第 2 章把数据落到了 16KB 页和 Buffer Pool 上；这一章回答下一个问题：几千万行数据散落在成千上万个页里，数据库凭什么用 3 次以内的页 I/O 找到目标行？更重要的是，作为程序员，你怎样利用这个机制设计索引、读懂 `EXPLAIN`、把一条慢 SQL 改快？B+ 树的分裂、填充率、代价算账会保留，但推导默认折叠；主流程聚焦索引怎么选、SQL 怎么写、计划怎么读、坑怎么排。

完成本章学习后，你应该能够：

- 对比 B 树、B+ 树与 LSM-Tree 的读放大、写放大、空间放大，能解释 OLTP 为什么偏爱矮胖的 B+ 树；
- 用 16KB 页容量估算 2/3/4 层 B+ 树能容纳多少行，判断一张表索引的体积与内存占用；
- 为一条高频查询设计联合索引，按“等值列 → 范围/排序列 → 覆盖列”的顺序解释每一列；
- 用 `EXPLAIN`、`EXPLAIN ANALYZE`、`key_len`、`Extra` 判断索引是否真的生效、有没有回表、有没有 `filesort`；
- 识别并改写十大索引失效场景，处理深分页、UUID 主键、索引冗余与索引过多；
- 面试时能讲清 B+ 树、聚簇/二级索引、覆盖索引、最左前缀、ICP、MRR，并手推容量与分裂过程。

前置知识：已掌握第 2 章的 InnoDB 16KB 数据页结构（可用空间约 16256B）与行格式开销。

## 程序员视角：这章用在哪

**最直接的场景是接口慢查询。** 一个订单列表接口可能长这样：按商户、状态、创建时间过滤，按时间倒序分页。SQL 写出来只有几行，但如果索引是 `(status, created_at)`，而查询先按 `merchant_id` 过滤，就可能扫几百万行；如果索引是 `(merchant_id, status, created_at)`，再补上 `amount` 做覆盖索引，可能从秒级降到毫秒级。这类优化不需要改业务逻辑，只要会读 `EXPLAIN`、会设计列顺序。

**第二类场景是表设计与容量规划。** 主键选自增 `BIGINT` 还是 UUID？二级索引会不会膨胀到比数据还大？一张 1000 万行的表，3 层 B+ 树为什么能放进内存？为什么深分页 `LIMIT 1000000, 10` 会慢？这些问题在面试和线上容量评估里反复出现。理解了“主键会复制到每个二级索引叶子页”“页分裂会让索引碎片化”，你就能在建模阶段避免后面几年的技术债。

**第三类场景是选型与排错。** MySQL/PostgreSQL 用 B+ 树，RocksDB/LevelDB 用 LSM-Tree，ClickHouse 的 MergeTree 又不同。写密集型的日志、时序、KV 场景为什么可能选 LSM？文本搜索为什么用倒排索引而不是 B+ 树？线上为什么“加了索引反而更慢”？这些都需要你能区分读放大、写放大、空间放大，而不是背一句“B+ 树快”。

**可以先跳过什么？** 第一次读可以先跳过手写 B+ 树分裂代码、`ln 2` 填充率推导、LSM 的 Compaction 细节；等准备面试、做存储选型或排查索引碎片时再回来。下面这些点建议先掌握：

- 联合索引设计：等值列在前、范围列靠后、覆盖查询列；
- 计划阅读：`type`、`key`、`key_len`、`rows`、`Extra` 里的 `Using index`/`Using index condition`/`Using filesort`；
- 失效改写：函数、隐式转换、前导 `%`、`OR`、跳列、范围截断；
- 主键选择：自增/趋势递增主键、UUIDv4 的写放大、主键长度对二级索引的影响；
- 深分页：游标分页（keyset pagination）与延迟关联。

## 磁盘 I/O 定量模型与索引结构演进

在内存里遍历 1000 万个节点只是微秒级；在持久化存储上，一次读写的耗时主要由 **I/O 次数与访问模式**决定。机械硬盘一次随机 16KB 读大约十几毫秒，企业级 NVMe 约 0.08 毫秒；即使在全闪存时代，**减少随机页 I/O 次数**依然是索引设计的头等大事。

| 存储介质 | 寻道 + 旋转延迟 | 16KB 传输时间 | 随机 16KB 读延迟 | 顺序读带宽 |
| :--- | :--- | :--- | :--- | :--- |
| 7200 RPM HDD | 约 13.2 ms | 约 0.1 ms | 约 13.3 ms | 约 160 MB/s |
| 企业级 NVMe SSD | 0 | 约 0.005 ms | 约 0.08 ms | 约 3 GB/s |

五种经典结构在 1000 万行规模下的取舍：

| 结构 | 点查 | 范围查询/排序 | 写入 | 典型用途 |
| :--- | :--- | :--- | :--- | :--- |
| 有序数组 | O(log N) 二分 | 极好 | 中间插入要搬移 O(N)，不可用 | 静态数据、离线索引 |
| 哈希表 | 平均 O(1) | 不支持范围、排序、前缀匹配 | 好 | 内存 KV、InnoDB 自适应哈希 |
| AVL / 红黑树 | O(log N) | 支持 | 平衡旋转 | 内存有序集合，磁盘树高太大 |
| B 树 | O(log N) | 支持 | 复杂 | 文件系统、部分内存索引 |
| B+ 树 | O(log N)，I/O 稳定 | 叶子链表顺序扫 | 页分裂、合并 | InnoDB、PostgreSQL、SQLite |
| LSM-Tree | 写入快，读需合并多文件 | 支持但受层数影响 | 顺序写，后台 Compaction | RocksDB、LevelDB、Cassandra |

B 树把整行数据塞进每个内部节点和叶子节点，内部节点扇出骤降、树高变大；范围查询还要做中序遍历和回溯。B+ 树规定非叶子节点只存“索引键 + 子页指针”，全部真实数据只在叶子节点，并用双向链表串联叶子页：扇出可以做到近千，范围查询定位起点后沿链表顺序扫即可。

LSM-Tree 走另一条路：写入先进内存 `MemTable` 和顺序追加的 WAL，攒满后刷成不可变 `SSTable`，后台异步分层归并（Compaction），查询时用布隆过滤器减少无效文件读。它把随机写变成顺序写，适合写密集型场景；代价是读放大、空间放大和 Compaction 时的后台 I/O。Leveled Compaction 的写放大常见在 10~30 倍量级，但落盘多为顺序写，对随机写敏感的存储更友好。

| 指标 | B+ 树（原地更新） | LSM-Tree（追加写） |
| :--- | :--- | :--- |
| 读放大 | 低，点查稳定为树高次页读 | 较高，需检查 MemTable 与多层 SSTable，靠 Bloom Filter 缓解 |
| 写放大 | 较高，改一行可能刷整页，加 Doublewrite 与 Redo | 较低至中等，但多为顺序写 |
| 空间放大 | 中等，页分裂会有内部空洞 | 较高，旧版本与 Tombstone 并存 |
| 适合场景 | 读多写少、强点查尾延迟敏感的 OLTP | 写密集的时序、日志、KV |

<details>
<summary>数学推导（可选看）：随机 I/O 延迟模型与树高对比</summary>

一次磁盘页读取延迟可建模为：

$$
T_{\text{io}} = T_{\text{seek}} + T_{\text{rot}} + \frac{P}{B_{\text{seq}}}
$$

7200 RPM 硬盘平均寻道约 9ms、旋转延迟约 4.17ms、16KB 传输约 0.1ms，合计约 13.3ms；企业级 NVMe 随机 16KB 读约 0.08ms。

若用平衡二叉查找树（AVL/红黑树）存 10^7 个键，树高 h 约 log2(10^7) ≈ 24，最坏触发 24 次随机页读；在 HDD 上约 24 × 13ms ≈ 312ms。B+ 树把内部节点扇出 F 提升到近千，树高 h 满足 N ≤ F^(h-1) · L；取 F ≈ 956、叶容量 L ≈ 14 时，3 层就能放下约 1280 万行，热库中非叶页常驻内存，点查只需 1 次叶子页 I/O。

哈希表虽然点查 O(1)，但哈希打散了键的偏序关系，无法支持 `BETWEEN`、`<`、`>`、`ORDER BY` 和前缀匹配；InnoDB 只在内部对热点页自动建立 Adaptive Hash Index，不提供用户可见的哈希索引。LSM-Tree 的 RUM 猜想指出读、更新、空间三者难以同时最小，B+ 树与 LSM 的差异本质上是这三个放大的取舍。

</details>

## 16KB 页容量与 3 层 B+ 树千万级行数精确算账

先用结论：在 InnoDB 默认 16KB 页、主键 `BIGINT`、单行约 1KB 的情况下，**3 层 B+ 树大约能装 1000 万~1300 万行**；如果每行只有 200B，则能装到数千万行。这个量级不是背出来的，而是页扇出和叶子容量乘出来的。

非叶子节点只存键、子页指针和记录头。假设主键 `BIGINT`（8B）、子页指针 4B、记录头 5B，每条目录项约 17B，则最大扇出约为：

$$
F_{\max} = \left\lfloor \frac{16256}{17} \right\rfloor = 956
$$

叶子节点存完整行。设单行大小为 R、填充率为 α，单叶容量为：

$$
L = \left\lfloor \frac{16256 \cdot \alpha}{R} \right\rfloor
$$

高度为 h 的树总行数约为扇出的 h-1 次方乘以单叶容量。代入上面的扇出与单叶容量，得到下表（总行数按“内部节点扇出 × 单叶容量”估算，实际还受根节点和填充率影响）：

| 树高 | 单行 R | 填充率 α | 内部扇出 F | 单叶行数 L | 总容纳行数 N |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 2 层 | 1000 B | 90% | 956 | 14 | 13,384 行 |
| 3 层 | 1000 B | 90% | 956 | 14 | 12,795,104 行（约 1280 万） |
| 3 层 | 1000 B | 70% | 669 | 11 | 4,923,171 行（约 492 万） |
| 3 层 | 200 B | 90% | 956 | 73 | 66,717,328 行（约 6672 万） |
| 3 层 | 200 B | 70% | 669 | 56 | 25,063,416 行（约 2506 万） |
| 4 层 | 1000 B | 70% | 669 | 11 | 约 32.9 亿行 |

> **提示**：一张 1000 万行、每行 1KB 的大表约 10GB，但所有非叶子目录页只有 1 + 956 = 957 页，约 15MB，常年稳居 Buffer Pool。热库上 3 层 B+ 树查询通常只需要 1 次叶子页磁盘 I/O；冷库最多 3 次。二级索引叶子页只存索引键 + 主键 + 记录头，比如 `BIGINT` 主键的索引项约 21B，单页可放约 696 条，非常紧凑。

<details>
<summary>数学推导（可选看）：页扇出、叶子容量与树高容纳行数</summary>

单页扣除 File Header 38B、Page Header 56B、Infimum/Supremum 26B、File Trailer 8B：

$$
S_{\text{usable}} = 16384 - 38 - 56 - 26 - 8 = 16256\text{ B}
$$

#### 非叶子节点扇出

主键 `BIGINT` 8B、子页指针 4B、记录头 5B，每条目录项 17B。若再计入每 6 条记录约 2B 的槽位均摊，约 17.33B：

$$
F_{\max} = \left\lfloor \frac{16256}{17} \right\rfloor = 956
$$

很多教材按 8B 键 + 6B 指针 = 14B 估算，得到约 1161；这里采用含 5B 记录头的真实值，约 956。按实际常见 70% 填充率折算，F 约为 669。

#### 叶子节点容量与总行数

设单条聚簇索引行（含 5B 头、13B 隐藏列、用户列）为 R 字节，填充率 α 取 0.9（顺序自增插入）或 0.7（随机插入）：

$$
L = \left\lfloor \frac{16256 \cdot \alpha}{R} \right\rfloor
$$

高度为 h 的树总行数约为：

$$
N = F^{h-1} \cdot L
$$

代入 R = 1000B、α = 0.9：L = ⌊14630 / 1000⌋ = 14；N = 956 × 956 × 14 = 12,795,104。R = 1000B、α = 0.7：L = ⌊11379 / 1000⌋ = 11，F = 669，N = 669 × 669 × 11 = 4,923,171。R = 200B、α = 0.9：L = ⌊14630 / 200⌋ = 73，N = 956 × 956 × 73 = 66,717,328。4 层、F = 669、L = 11 时为 669³ × 11 ≈ 32.9 亿。

#### 目录页与二级索引体积

1000 万行、每行 1KB 的表：所有非叶页为 1 + 956 = 957 页，957 × 16KB ≈ 15MB。二级索引每条记录 5B 头 + 8B 键 + 8B 主键 = 21B，单叶 ⌊16256 × 0.9 / 21⌋ = 696 条。

</details>

## 节点分裂、页填充率与自增主键 vs UUID

向已满的叶子页插入新记录时，B+ 树必须**页分裂**；删除导致相邻页使用率过低（InnoDB 默认低于 50% 阈值 `MERGE_THRESHOLD`）时触发**页合并**。这里有一个教科书常忽略的工程细节：

- **朴素 50/50 分裂**：页满就从正中间切开，一半留原页、一半进新页。如果主键单调递增，原页永远只保留前一半，且不会再有更小的新键插进来，左侧旧页的填充率就被永久锁定在 50% 左右，浪费磁盘和 Buffer Pool。
- **InnoDB 顺序插入优化**：Page Header 记录 `PAGE_LAST_INSERT`、`PAGE_DIRECTION`（`PAGE_RIGHT` / `PAGE_LEFT`）和连续同向计数。检测到连续向右递增插入时，直接把新记录放进全新空页（不搬旧页），旧页填充率可保持 93%~100%，只预留约 1/16 空间给原地更新。
- **UUIDv4 / 随机主键灾难**：随机主键让新记录砸向任意中间页，触发高频 50/50 分裂，随机写打散 Buffer Pool 命中率，空间碎片与写放大都更严重。若必须用分布式全局唯一 ID，优先趋势递增的 Snowflake ID 或 UUIDv7；需要存 UUID 时 MySQL 8.0 可用 `UUID_TO_BIN(UUID(), 1)` 做时间序交换。

<details>
<summary>数学推导（可选看）：50/50 分裂下顺序与随机插入的填充率</summary>

在“页满即按 50/50 均分、不做右侧优先分裂”的简化模型下：

- **顺序插入**：每个叶子页装到上限 K 后拆成 K/2 和 K/2。左页从此不会再收到新键，填充率固定为 50%；新键总落在最右页，最右页反复分裂。实测 8 阶、K = 7 时，插入 1..100 需要 28 次分裂、25 个叶子页，平均填充率 100 / (25 × 7) = 57.14%。
- **随机插入**：新键均匀落在所有页的键区间内，左右两半之后都有机会继续被填满。在无限随机插入、页满均分的理想模型下，平均填充率约为 ln 2 ≈ 69.3%；实测 8 阶、100 个随机键得到 22 个叶子页、平均填充率 64.94%，与理论量级一致。

这也解释了 InnoDB 为什么额外维护 `PAGE_DIRECTION` 做“右侧开新页”：顺序主键场景下，如果不做该优化，填充率反而比随机插入更低，空间浪费接近一半。

</details>

## 聚簇索引、二级索引、回表与覆盖索引

InnoDB 中“数据本身就是索引”，两者合二为一：

- **聚簇索引（Clustered Index）**：每张表有且仅有 1 棵，叶子节点直接存完整行记录。主键选定规则：显式 `PRIMARY KEY` → 第一个所有列都 `NOT NULL` 的 `UNIQUE INDEX` → InnoDB 自动生成的隐藏 6B 自增 `DB_ROW_ID`。
- **二级索引（Secondary Index）**：叶子节点只存 `(索引列值, 聚簇索引主键值)`，不存整行。为什么不存物理磁盘地址？因为页分裂会改变记录所在页号，存主键可以让二级索引不必随分裂全量重写。
- **回表（Bookmark Lookup）**：二级索引命中主键值后，再拿主键去聚簇索引从根到叶查一次完整行。回表是随机 I/O，行数多了就贵。
- **覆盖索引（Covering Index）**：如果 `SELECT` 需要的全部列都包含在该二级索引的键和附带的聚簇主键中，InnoDB 直接返回叶子页数据，省去回表；`EXPLAIN` 的 `Extra` 会出现 `Using index`。

```svg
<!-- caption: 图 3-1：聚簇索引、二级索引回表路径与覆盖索引零回表对比 -->
<svg viewBox="0 0 760 325" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-3-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-3-1-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr-3-1-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="325" rx="10" fill="var(--svg-bg)"/>

  <!-- 左侧：二级索引 B+ 树 idx_email(email) -->
  <rect x="24" y="24" width="320" height="236" rx="8" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="184" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-teal)">二级索引 B+ 树：idx_email (email)</text>

  <!-- 根节点 -->
  <rect x="116" y="64" width="136" height="34" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="184" y="85" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">['c@..', 'm@..']</text>

  <!-- 箭头到叶子 -->
  <line x1="150" y1="98" x2="100" y2="132" stroke="var(--svg-teal)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>
  <line x1="218" y1="98" x2="262" y2="132" stroke="var(--svg-teal)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>

  <!-- 叶子页 -->
  <rect x="42" y="135" width="128" height="62" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="106" y="154" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">'a@..' → id=42</text>
  <text x="106" y="171" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">'b@..' → id=17</text>
  <text x="106" y="188" text-anchor="middle" font-size="10" fill="var(--svg-muted)">仅含索引列 + PK</text>

  <rect x="198" y="135" width="128" height="62" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="262" y="154" text-anchor="middle" font-size="10.5" font-weight="700" font-family="monospace" fill="var(--svg-ink)">'g@..' → id=105</text>
  <text x="262" y="171" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">'k@..' → id=88</text>
  <text x="262" y="188" text-anchor="middle" font-size="10" fill="var(--svg-green)">命中目标！</text>

  <!-- 叶子双向链表 -->
  <line x1="170" y1="166" x2="198" y2="166" stroke="var(--svg-teal)" stroke-width="1.4"/>

  <!-- 覆盖索引直接返回 -->
  <path d="M 262 197 L 262 230 L 184 230" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr-3-1-g)"/>
  <rect x="42" y="216" width="142" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="113" y="234" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">SELECT id, email → 直接返回!</text>

  <!-- 右侧：聚簇索引 B+ 树 PRIMARY(id) -->
  <rect x="416" y="24" width="320" height="236" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="576" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-accent)">聚簇索引 B+ 树：PRIMARY (id)</text>

  <!-- 根节点 -->
  <rect x="508" y="64" width="136" height="34" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="576" y="85" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">[id=50, id=100]</text>

  <line x1="542" y1="98" x2="492" y2="132" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>
  <line x1="610" y1="98" x2="654" y2="132" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>

  <rect x="434" y="135" width="128" height="62" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="498" y="156" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">id=17 | 完整行</text>
  <text x="498" y="176" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">id=42 | 完整行</text>

  <rect x="590" y="135" width="128" height="62" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="654" y="156" text-anchor="middle" font-size="10.5" font-weight="700" font-family="monospace" fill="var(--svg-ink)">id=105 | 完整行</text>
  <text x="654" y="174" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">含 name, age, phone</text>
  <text x="654" y="189" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">及 TRX_ID/ROLL_PTR</text>

  <line x1="562" y1="166" x2="590" y2="166" stroke="var(--svg-accent)" stroke-width="1.4"/>

  <!-- 回表路径箭头 -->
  <path d="M 326 152 C 380 152, 370 81, 505 81" fill="none" stroke="var(--svg-rose)" stroke-width="2" stroke-dasharray="5 3" marker-end="url(#arr-3-1-r)"/>
  <rect x="348" y="99" width="64" height="32" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="380" y="113" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)">回表</text>
  <text x="380" y="126" text-anchor="middle" font-size="9" fill="var(--svg-rose)">id=105</text>

  <!-- 底部总结条 -->
  <rect x="24" y="274" width="712" height="34" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="295" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">SELECT phone FROM user WHERE email='g@..' 需走左树 + 右树（回表产生随机 I/O）；SELECT id, email ... 只需左树（覆盖索引 Using index）</text>
</svg>
```

```sql
-- MySQL 8.0 示例：假设 user(id BIGINT PK, email VARCHAR(64), phone VARCHAR(20))
CREATE INDEX idx_email ON user(email);

-- 覆盖索引：id 是主键，默认附在二级索引叶子页，Extra 预期为 Using index
EXPLAIN SELECT id, email FROM user WHERE email = 'g@example.com';

-- 回表：phone 不在 idx_email 中，需要拿 id 回聚簇索引取整行
EXPLAIN SELECT phone FROM user WHERE email = 'g@example.com';
```

判断回表值不值，要看“命中多少行”。命中 100 行回表 100 次还可以接受；命中 100 万行、每次回表都是随机页读，优化器可能宁愿全表扫描（第 4 章会算临界点）。覆盖索引把“随机回表”变成“顺序读索引叶”，在报表、列表接口里收益非常直接；但它也意味着索引更宽、写入更慢，不要盲目把 `SELECT *` 的所有列都塞进索引。

主键长度还会被复制到每个二级索引。主键是 8B `BIGINT` 时，二级索引每条记录只多 8B；主键若是 36B 的 `CHAR(36)` UUID，五个二级索引就可能多吃掉几百 MB 到 GB 级的 Buffer Pool。业务编码不要拿来当聚簇主键，另建唯一二级索引即可。

## 联合索引最左前缀、ICP 与 MRR

给表建立联合索引 `idx_abc(a, b, c)` 时，InnoDB 不会建三棵树，而是建一棵按 `(a, b, c)` **字典序**排列的 B+ 树：先比 a；a 相等再比 b；a、b 都相等再比 c。这直接决定了**最左前缀原则**和**范围截断规则**。

```svg
<!-- caption: 图 3-2：联合索引 (a, b, c) 叶子页有序性及等值/范围截断示意 -->
<svg viewBox="0 0 760 230" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <rect x="0" y="0" width="760" height="230" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">联合索引 idx_abc (a, b, c) 叶子节点按键字典序全局排列</text>

  <!-- 叶子节点条目方块 -->
  <g font-family="monospace" font-size="11.5" text-anchor="middle">
    <rect x="34"  y="46" width="84" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="76"  y="72" fill="var(--svg-muted)">(1, 1, 5)</text>

    <rect x="126" y="46" width="84" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="168" y="72" fill="var(--svg-muted)">(1, 2, 1)</text>

    <rect x="218" y="46" width="84" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="260" y="65" font-weight="700" fill="var(--svg-ink)">(2, 1, 9)</text>
    <text x="260" y="81" font-size="9.5" fill="var(--svg-green)">a=2, b=1</text>

    <rect x="310" y="46" width="84" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="352" y="65" font-weight="700" fill="var(--svg-ink)">(2, 2, 3)</text>
    <text x="352" y="81" font-size="9.5" fill="var(--svg-green)">c=3 ✓</text>

    <rect x="402" y="46" width="84" height="44" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
    <text x="444" y="65" font-weight="700" fill="var(--svg-ink)">(2, 2, 8)</text>
    <text x="444" y="81" font-size="9.5" fill="var(--svg-amber)">c=8 ✗</text>

    <rect x="494" y="46" width="84" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="536" y="65" font-weight="700" fill="var(--svg-ink)">(2, 3, 3)</text>
    <text x="536" y="81" font-size="9.5" fill="var(--svg-green)">c=3 ✓</text>

    <rect x="586" y="46" width="84" height="44" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
    <text x="628" y="65" font-weight="700" fill="var(--svg-ink)">(2, 3, 7)</text>
    <text x="628" y="81" font-size="9.5" fill="var(--svg-amber)">c=7 ✗</text>

    <rect x="678" y="46" width="54" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="705" y="72" fill="var(--svg-muted)">(3,0,2)</text>
  </g>

  <!-- 范围括弧 -->
  <path d="M 218 98 L 218 106 L 670 106 L 670 98" fill="none" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="444" y="124" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)">WHERE a = 2 AND b &gt; 1 AND c = 3：仅 (a, b) 用于 B+ 树区间定位；c 序列局部无序 (3, 8, 3, 7)</text>

  <!-- 下方三栏卡片：ICP 与最左前缀对比 -->
  <rect x="34" y="142" width="218" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="143" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">✓ 完整命中 (a, b, c)</text>
  <text x="143" y="182" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">a=2 AND b=2 AND c&gt;5</text>
  <text x="143" y="200" text-anchor="middle" font-size="10" fill="var(--svg-muted)">三列全部参与定位，顺序与条件顺序无关</text>

  <rect x="271" y="142" width="218" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="380" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">△ 范围截断 + ICP 下推</text>
  <text x="380" y="182" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">a=2 AND b&gt;1 AND c=3</text>
  <text x="380" y="200" text-anchor="middle" font-size="10" fill="var(--svg-muted)">c 无法缩减扫描区间，但 ICP 在索引内滤掉 8/7</text>

  <rect x="508" y="142" width="218" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)"/>
  <text x="617" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">✗ 跳过前导列</text>
  <text x="617" y="182" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">b=2 AND c=3</text>
  <text x="617" y="200" text-anchor="middle" font-size="10" fill="var(--svg-muted)">缺失 a，无法使用普通 B+ 树区间定位</text>
</svg>
```

| 查询条件 | 能用于 B+ 树区间定位的列 | 说明 |
| :--- | :--- | :--- |
| `a = 2 AND b = 2 AND c > 5` | `a, b, c` | 等值列全命中，范围列 `c` 仍可用于区间定位 |
| `a = 2 AND b > 1 AND c = 3` | `a, b` | `b` 是范围条件，后续 `c` 不能继续缩小区间；`c` 靠 ICP 在索引内过滤 |
| `a = 2 AND c = 3` | `a` | 跳过 `b`，`c` 无法用于区间定位 |
| `b = 2 AND c = 3` | 无（或优化器 skip-scan） | 缺少前导 `a`，普通 B+ 树无法直接定位 |
| `a = 2 ORDER BY b, c` | `a, b, c` 可用于定位/排序 | 等值 `a` 后，顺序刚好匹配联合索引顺序 |

MySQL 5.6+ 提供了两项削减回表随机 I/O 的优化：

- **ICP（Index Condition Pushdown，索引下推）**：对 `WHERE a = 2 AND b > 1 AND c = 3`，没有 ICP 时，存储引擎会把 `(2,2,3), (2,2,8), (2,3,3), (2,3,7)` 全部回表再交给 Server 层过滤；开启 ICP 后，存储引擎直接**在二级索引叶子节点内判定 `c = 3`**，当场丢掉 `(2,2,8)` 和 `(2,3,7)`，回表量减半。`Extra` 显示 `Using index condition`。
- **MRR（Multi-Range Read，多范围读）**：二级索引按 `email` 排序，取出的主键 `id` 往往乱序（如 105, 17, 88, 42），逐个回表是随机 I/O。MRR 先把主键收集进 `read_rnd_buffer`，按主键排序后再批量回表，把随机 I/O 变成近似顺序 I/O。是否启用受 `optimizer_switch` 中 `mrr` 相关开关与代价估算影响，可用 `EXPLAIN`/optimizer trace 观察；`read_rnd_buffer_size` 是会话级参数。

补充：MySQL 8.0.13+ 支持 **Index Skip Scan**，当联合索引前导列基数很低时，优化器可以把 `WHERE b = 2 AND c = 3` 拆成多个前导值分别查索引。但这是优化器的补救，不应替代合理的索引列顺序；前导列基数高时 skip-scan 可能退化成大量随机读。SQLite 在较新版本上也可能出现 `ANY(列)` 的 skip-scan 计划（第 4 章任务会实测），读计划时不要误以为索引“完全没用上”。

## 索引失效十大场景与 SQL 改写

| # | 失效场景 | 典型反例 SQL | 推荐改写 / 修复 |
| :--- | :--- | :--- | :--- |
| 1 | 对索引列施加函数或表达式 | `WHERE YEAR(created_at) = 2026` | 改为范围：`created_at >= '2026-01-01' AND created_at < '2027-01-01'` |
| 2 | 索引列做算术运算 | `WHERE age + 1 = 30` | 移到常量侧：`WHERE age = 29` |
| 3 | 隐式类型转换（字符串列传数字） | `WHERE phone = 13800138000` | 等价于对列做类型转换；加引号：`WHERE phone = '13800138000'`，并在 `SHOW WARNINGS` 确认 |
| 4 | 前导通配符模糊匹配 | `WHERE name LIKE '%澈'` | 仅右通配符 `'澈%'` 可走索引；全文检索改用 Elasticsearch 或全文索引 |
| 5 | 违反最左前缀原则 | 索引 `(a,b,c)` 仅查 `WHERE b=2` | 调整联合索引顺序（高选择性/等值列在前），或补建对应索引 |
| 6 | `OR` 连接非索引列 | `WHERE id = 1 OR remark = 'ok'` | 若 `remark` 无索引会退化全表扫描；补索引或拆为 `UNION ALL` |
| 7 | 跨表字符集/排序规则不一致 | `utf8mb4` 表 JOIN `utf8` 表 | 统一表/列 `CHARACTER SET` 与 `COLLATION`，消除隐式 `CONVERT` |
| 8 | 负向查询 `!=` / `NOT IN` / `IS NOT NULL` | `WHERE status != 0` | 若命中比例过高，优化器主动弃用；枚举少时改写为 `IN (1, 2)` |
| 9 | 低选择性导致回表更贵 | 90% 行都是 `status = 1` | 优化器估算回表成本高于全表扫描（第 4 章临界点），可联合高区分度列或做覆盖索引 |
| 10 | 范围条件截断后续索引列 | `WHERE a=1 AND b>5 AND c=3` | 把等值列放范围列前面，建索引 `(a, c, b)`（注意 `>=`/`<=` 同样常截断后续列，`IN` 或 ICP 可缓解） |

读表时不要死记“某条 SQL 一定失效”。是否走索引还取决于：命中行数、过滤后的选择率、统计信息是否准确、回表成本、Buffer Pool 命中率、以及优化器版本。上面的改写方向适用于绝大多数 OLTP 场景；最终以 `EXPLAIN`/`EXPLAIN ANALYZE` 为准。

## 完整可运行代码：手写 B+ 树对比顺序 vs 随机插入填充率

下面的纯 Python 实现构建一棵 8 阶 B+ 树（每个节点最多 7 个键），采用教科书标准 50/50 分裂并串联叶子链表，分别灌入顺序键 1..100 与固定种子的伪随机排列 1..100（用无溢出 LCG `48271 % 2147483647` 保证跨环境复现），打印树高、叶子页数、分裂次数与填充率——让你亲眼看到“为什么 InnoDB 必须为顺序自增插入单独做右侧开新页优化”。

```python
from dataclasses import dataclass, field
from typing import List, Optional, Tuple


@dataclass
class BPlusNode:
    is_leaf: bool
    keys: List[int] = field(default_factory=list)
    values: List[str] = field(default_factory=list)
    children: List["BPlusNode"] = field(default_factory=list)
    next_leaf: Optional["BPlusNode"] = None


class BPlusTree:
    """教学版 B+ 树（朴素 50/50 均分分裂）"""

    def __init__(self, order: int = 8):
        self.order = order
        self.max_keys = order - 1
        self.root = BPlusNode(is_leaf=True)
        self.splits = 0

    def insert(self, key: int, value: str) -> None:
        split = self._insert(self.root, key, value)
        if split is not None:
            sep, right = split
            new_root = BPlusNode(is_leaf=False, keys=[sep], children=[self.root, right])
            self.root = new_root

    def _insert(self, node: BPlusNode, key: int, value: str) -> Optional[Tuple[int, BPlusNode]]:
        if node.is_leaf:
            i = 0
            while i < len(node.keys) and node.keys[i] < key:
                i += 1
            if i < len(node.keys) and node.keys[i] == key:
                node.values[i] = value
                return None
            node.keys.insert(i, key)
            node.values.insert(i, value)
            if len(node.keys) <= self.max_keys:
                return None
            # 叶子分裂：右侧保留 >= mid 的键，分隔键“拷贝”上升到父节点
            self.splits += 1
            mid = len(node.keys) // 2
            right = BPlusNode(is_leaf=True, keys=node.keys[mid:], values=node.values[mid:])
            node.keys = node.keys[:mid]
            node.values = node.values[:mid]
            right.next_leaf = node.next_leaf
            node.next_leaf = right
            return right.keys[0], right

        i = 0
        while i < len(node.keys) and key >= node.keys[i]:
            i += 1
        split = self._insert(node.children[i], key, value)
        if split is None:
            return None
        sep, right_child = split
        node.keys.insert(i, sep)
        node.children.insert(i + 1, right_child)
        if len(node.keys) <= self.max_keys:
            return None
        # 非叶子分裂：中间键“上提”并从本层移除
        self.splits += 1
        mid = len(node.keys) // 2
        up_key = node.keys[mid]
        right = BPlusNode(
            is_leaf=False,
            keys=node.keys[mid + 1 :],
            children=node.children[mid + 1 :],
        )
        node.keys = node.keys[:mid]
        node.children = node.children[: mid + 1]
        return up_key, right

    def range_search(self, low: int, high: int) -> List[Tuple[int, str]]:
        node = self.root
        while not node.is_leaf:
            i = 0
            while i < len(node.keys) and low >= node.keys[i]:
                i += 1
            node = node.children[i]
        out: List[Tuple[int, str]] = []
        while node is not None:
            for k, v in zip(node.keys, node.values):
                if k > high:
                    return out
                if k >= low:
                    out.append((k, v))
            node = node.next_leaf
        return out

    def stats(self) -> dict:
        height, node = 1, self.root
        while not node.is_leaf:
            height += 1
            node = node.children[0]
        leaves, total_keys = 0, 0
        while node is not None:
            leaves += 1
            total_keys += len(node.keys)
            node = node.next_leaf
        fill = total_keys / (leaves * self.max_keys) * 100
        return {"height": height, "leaves": leaves, "keys": total_keys, "splits": self.splits, "fill": f"{fill:.2f}%"}


def deterministic_shuffle(n: int, seed: int = 42) -> List[int]:
    arr = list(range(1, n + 1))
    s = seed
    for i in range(n - 1, 0, -1):
        s = (s * 48271) % 2147483647
        j = s % (i + 1)
        arr[i], arr[j] = arr[j], arr[i]
    return arr


if __name__ == "__main__":
    seq = BPlusTree(order=8)
    for k in range(1, 101):
        seq.insert(k, f"row_{k}")

    rnd_keys = deterministic_shuffle(100, seed=42)
    rnd = BPlusTree(order=8)
    for k in rnd_keys:
        rnd.insert(k, f"row_{k}")

    print("顺序插入 (1..100):", seq.stats())
    print("随机插入 (前10键):", rnd_keys[:10])
    print("随机插入 (1..100):", rnd.stats())
    print("范围查询 [20, 24]:", rnd.range_search(20, 24))
```

预期输出：

```text
顺序插入 (1..100): {'height': 3, 'leaves': 25, 'keys': 100, 'splits': 28, 'fill': '57.14%'}
随机插入 (前10键): [41, 17, 52, 54, 39, 25, 34, 81, 45, 100]
随机插入 (1..100): {'height': 3, 'leaves': 22, 'keys': 100, 'splits': 24, 'fill': '64.94%'}
范围查询 [20, 24]: [(20, 'row_20'), (21, 'row_21'), (22, 'row_22'), (23, 'row_23'), (24, 'row_24')]
```

注意这个反差：使用朴素 50/50 分裂时，顺序插入的填充率反而只有 57.14%（25 张叶子页，每满 8 个键拆成 4+4，左页再无机会写入新键），而随机插入还有机会继续填充左右两侧，达到 64.94%。这正是 InnoDB 引入 `PAGE_DIRECTION` 追踪顺序写、直接开新右页的根本动机。

## 面试高频与速查

**Q：为什么数据库用 B+ 树而不是 B 树或红黑树？**

A：B 树把整行数据放进内部节点，扇出低、树高更大，范围查询要中序遍历回溯；红黑树每个节点只存一个键，1000 万行树高约 24 层，磁盘上就是 24 次随机 I/O。B+ 树内部只存键和指针，扇出近千、3 层可放千万行，叶子链表让范围扫描顺序读，点查 I/O 次数稳定。

**Q：聚簇索引和二级索引的区别？回表和覆盖索引是什么？**

A：聚簇索引叶子存完整行，每表只有一棵；二级索引叶子只存索引列 + 主键，通过主键再查聚簇索引叫回表。若查询所需列都在二级索引中，就直接返回、不回表，即覆盖索引，`Extra` 显示 `Using index`。回表是随机 I/O，命中行数多时成本高。

**Q：联合索引 `(a,b,c)` 的最左前缀和范围截断怎么理解？**

A：B+ 树按 `(a,b,c)` 字典序排。查询必须从最左列连续命中；遇到范围条件（如 `b > 1`）后，后续列不能继续用于缩小区间。等值列放前面、范围/排序列放后面；`a=2 AND b>1 AND c=3` 只有 `a,b` 用于定位，`c` 可被 ICP 过滤。

**Q：ICP 和 MRR 分别解决什么问题？**

A：ICP 把 `WHERE` 中无法用于区间定位的索引列条件下推到存储引擎，在二级索引叶子页内先过滤，减少回表；`Extra` 显示 `Using index condition`。MRR 把回表主键先排序再批量回表，把随机 I/O 变成近似顺序 I/O；两者经常一起出现。

**Q：为什么自增主键比 UUID 好？**

A：自增主键让插入总在最右页，InnoDB 可以开新页而不均分旧页，填充率高、页分裂少、随机写少；UUIDv4 随机落点导致高频 50/50 分裂、随机 I/O、空间碎片，而且 36B 主键会被复制到每个二级索引，索引体积显著膨胀。需要分布式 ID 时用 Snowflake、UUIDv7 或 `UUID_TO_BIN(UUID(), 1)`。

**Q：为什么加了索引反而变慢？什么情况下优化器不用索引？**

A：索引太多会增加写入和页分裂成本、占用 Buffer Pool；高选择率查询（命中 10%~25% 以上）回表代价超过顺序全表扫描，优化器会放弃索引；统计信息过期、隐式类型转换、函数包列、前导 `%`、范围截断也会让索引失效。用 `EXPLAIN ANALYZE` 看真实行数与扫描方式，别只看“有没有索引”。

**Q：深分页 `LIMIT 1000000, 10` 为什么慢？怎么优化？**

A：引擎要先扫出并丢弃前 100 万行，还要逐行回表。优化方案：游标分页 `WHERE id > last_id ORDER BY id LIMIT 10`；或用延迟关联，先在覆盖索引上取 10 个主键，再回表取完整行；或按业务限制最大页数。

**Q：3 层 B+ 树能存多少行？怎么算？**

A：总行数约为扇出的 (h-1) 次方乘以单叶容量。16KB 页、17B 目录项时扇出约 956；若单行 1KB、填充率 90%，单叶 14 行，3 层约 956 × 956 × 14 ≈ 1280 万行。行宽 200B 时，3 层可达数千万行。具体数受填充率、行格式、页大小影响。

### 一句话记住

- 索引设计先看查询：等值列在前，范围/排序列靠后，覆盖列放最后；索引不是越多越好，每个索引都在为读加速的同时拖慢写、占内存。
- 回表是随机 I/O；能覆盖就覆盖，覆盖不了就控制命中行数。
- `key_len` 比 `key` 更诚实，能告诉你联合索引到底用到了第几列。
- 主键要短、要趋势递增；UUIDv4 是写入和索引膨胀的隐形税。
- 深分页不是 `LIMIT` 的错，是“先扫后丢”的错；用游标分页。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 表用 UUIDv4 做主键，写入 QPS 随表增大断崖下跌且 `.ibd` 虚胖 | 随机主键破坏顺序插入优化，高频 50/50 页分裂、随机 I/O、二级索引膨胀 | 改用自增 `BIGINT UNSIGNED`、Snowflake 或 MySQL 8.0 `UUID_TO_BIN(UUID(), 1)` 时间序交换 |
| 主键改成 64B 业务编码字符串，所有二级索引体积翻倍 | 二级索引叶子每条都附带完整聚簇索引主键 | 主键尽量短小定长（4B/8B 整型），业务编码建独立 `UNIQUE` 二级索引 |
| `SELECT * FROM orders WHERE phone = 13800138000` 扫了全表 | `phone` 是 `VARCHAR` 但传入整数，触发隐式类型转换使索引失效 | 参数严格绑定为字符串类型；`EXPLAIN` 后执行 `SHOW WARNINGS` 查看重写后的转换 |
| 给每个单列都建了独立索引，多条件 `AND` 查询依然慢 | MySQL 通常只选一棵最有利索引（极少数用 `index_merge`），其余条件回表后过滤 | 针对高频多条件组合设计联合索引，等值在前、高选择性在前、覆盖查询列 |
| 深分页 `LIMIT 1000000, 10` 耗时数秒 | 引擎先扫描并回表 1,000,010 行再丢弃前 100 万行 | 游标分页 `WHERE id > last_id ORDER BY id LIMIT 10`；或延迟关联先在覆盖索引取主键 |
| 明明建了联合索引，`EXPLAIN` 也只显示 `key` 命中，但依然慢 | 只看 `key` 没看 `key_len`，实际只用了最左 1 列，或范围条件截断了后续列 | 手算 `key_len`（第 4 章），调整列顺序；用 `EXPLAIN ANALYZE` 看真实扫描行数 |
| 覆盖索引没生效，`Extra` 没有 `Using index` | `SELECT *` 或查询列不在索引中，仍要回表；也可能索引列顺序导致无法覆盖 | 只查必要列；把高频查询的过滤/排序/返回列纳入联合索引；用 `EXPLAIN` 确认 |
| 索引越加越多，写入变慢、Buffer Pool 命中率下降 | 每个二级索引都要维护 B+ 树、占页缓存，写放大和锁竞争增加 | 用 `sys.schema_unused_indexes`/`schema_redundant_indexes` 清理；一个高频查询尽量用一棵联合索引 |
| 新增索引时业务抖动或锁表 | DDL 重建/加索引需要时间，旧版本可能锁表；大表在线 DDL 也有 IO 和复制延迟 | 低峰执行，确认版本支持 `ALGORITHM=INPLACE, LOCK=NONE`；用 pt-online-schema-change/gh-ost 等工具前先评估 |

### 排错命令与定位步骤

1. **先看表上到底有哪些索引、列顺序是什么**。`SHOW INDEX FROM orders;` 关注 `Key_name`、`Seq_in_index`、`Column_name`、`Cardinality`、`Null`；`SHOW CREATE TABLE orders;` 看完整定义。`Cardinality` 是估算值，统计信息过期时不准。
2. **用 `EXPLAIN` 看候选索引与实际选择**。重点看 `type`、`key`、`key_len`、`rows`、`filtered`、`Extra`；`possible_keys` 有但 `key` 为空，说明优化器算过但放弃了。随后执行 `SHOW WARNINGS;`，检查是否有隐式类型转换、字符集/排序规则转换或函数改写。
3. **用 `EXPLAIN ANALYZE` 核对估算与实际**（MySQL 8.0.18+）。重点对比 `rows` 与 `actual rows`、`loops`、`actual time`；注意它**会真正执行 SQL**，只在从库/测试库或加超时保护后使用。
4. **看全表扫描/索引扫描的真实量级**。`SHOW GLOBAL STATUS LIKE 'Handler_read%';`：`Handler_read_key` 是索引点查，`Handler_read_next` 是索引范围扫描，`Handler_read_rnd_next` 偏高通常意味着全表扫描；用 `performance_schema` 按 SQL 摘要定位来源。
5. **清理无用/冗余索引**。MySQL 8.0 的 `sys.schema_unused_indexes` 基于索引使用统计；`sys.schema_redundant_indexes` 找被其他索引前缀覆盖的索引。清理前确认统计周期与业务窗口。

```sql
-- 1) 看索引列顺序与基数
SHOW INDEX FROM orders;
SHOW CREATE TABLE orders;

-- 2) 看候选索引、实际索引与使用长度（key_len）
EXPLAIN SELECT id, amount
FROM orders
WHERE user_id = 7 AND status = 'PAID'
  AND created_at >= '2026-06-01'
ORDER BY created_at DESC LIMIT 20;

-- 3) 核对估算与实际行数（MySQL 8.0.18+，建议在从库执行）
EXPLAIN ANALYZE SELECT id, amount
FROM orders
WHERE user_id = 7 AND status = 'PAID'
  AND created_at >= '2026-06-01';

-- 4) 看是否有隐式转换/改写
SHOW WARNINGS;

-- 5) 全表扫描 vs 索引扫描的会话/全局计数
SHOW GLOBAL STATUS LIKE 'Handler_read%';

-- 6) 清理候选：无用索引与冗余索引（sys schema）
SELECT object_schema, object_name, index_name
FROM sys.schema_unused_indexes
WHERE object_schema = 'app';

SELECT table_schema, table_name, redundant_index_name, dominant_index_name
FROM sys.schema_redundant_indexes
WHERE table_schema = 'app';
```

注意：`sys.schema_unused_indexes` 依赖 `performance_schema` 的索引使用统计，通常需要观察一个完整业务周期（如一周）再删；主键、唯一索引、外键需要的索引不要误删。`Handler_read%` 是全局/会话累计值，要结合 QPS 与时间窗口看。

### 工程实践建议

- **索引从查询清单出发**：把 Top N 慢 SQL 和核心接口列出来，按“等值 → 范围/排序 → 覆盖”设计联合索引，而不是给每个 `WHERE` 列都建单列索引。
- **控制索引数量**：一张 OLTP 表通常几个到十几个索引；每多一个索引，写入就多维护一棵树。上线前用压测确认写入延迟和空间。
- **主键设计**：优先自增 `BIGINT UNSIGNED`；分布式场景用趋势递增 ID；避免长字符串主键和随机 UUID 直接做聚簇索引。
- **分页与导出**：限制最大页数；深分页走游标或延迟关联；导出用从库、分批拉取，避免长事务。
- **统计信息与版本**：大表批量导入/删除后执行 `ANALYZE TABLE`；升级 MySQL 8.0 时注意 Index Skip Scan、Hash Join、直方图等变化。
- **上线验证**：加索引后不只看“快了多少”，还要看写入 QPS、主从延迟、磁盘空间与 Buffer Pool 命中率；用 `EXPLAIN ANALYZE` 在从库做回归。

## 实战小任务

**目标（约 20–30 分钟）**：用 Python 标准库 `sqlite3` 在 5 万行订单表上复现三件事：联合索引命中、跳过前导列的计划变化、覆盖索引与深分页；学会读 `EXPLAIN QUERY PLAN`。

**步骤**：

1. 新建 `index_lab.py`，创建 `orders` 表并插入 5 万行可复现数据；
2. 建立联合索引 `idx_user_status_created(user_id, status, created_at)` 并执行 `ANALYZE`；
3. 依次运行 5 条查询，打印 `EXPLAIN QUERY PLAN` 的最后一项（计划描述）；
4. 对照输出解释：哪条用了完整前缀、哪条触发 `ANY(user_id)` 的 skip-scan、哪条是覆盖索引、深分页为什么是全表扫描；
5. 把 `ORDER BY id LIMIT 20 OFFSET 40000` 改成游标分页，比较计划。

```python
import sqlite3

conn = sqlite3.connect(":memory:")
conn.execute("""
CREATE TABLE orders(
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    status     TEXT NOT NULL,
    created_at TEXT NOT NULL,
    amount     INTEGER NOT NULL
)""")

rows = []
for i in range(1, 50001):
    rows.append((
        i,
        i % 200,                                        # 200 个用户，模拟中等基数
        "PAID" if i % 10 < 8 else "NEW",                # 80% 已支付
        f"2026-{(i % 12) + 1:02d}-{(i % 28) + 1:02d}",  # 日期文本，sorted 即时间序
        (i * 37) % 1000,
    ))
conn.executemany("INSERT INTO orders VALUES (?, ?, ?, ?, ?)", rows)
conn.execute("CREATE INDEX idx_user_status_created ON orders(user_id, status, created_at)")
conn.execute("ANALYZE")

queries = {
    "完整前缀": "SELECT id, amount FROM orders WHERE user_id = 7 AND status = 'PAID' AND created_at >= '2026-06-01'",
    "跳过前导列": "SELECT id, amount FROM orders WHERE status = 'PAID' AND created_at >= '2026-06-01'",
    "覆盖索引": "SELECT user_id, status FROM orders WHERE user_id = 7",
    "深分页": "SELECT * FROM orders ORDER BY id LIMIT 20 OFFSET 40000",
    "游标分页": "SELECT * FROM orders WHERE id > 40000 ORDER BY id LIMIT 20",
}

for name, sql in queries.items():
    plan = [row[-1] for row in conn.execute("EXPLAIN QUERY PLAN " + sql)]
    print(f"[{name}] {plan[0]}")
```

**预期输出**（SQLite 3.53 实测；不同 SQLite 版本的措辞与是否 skip-scan 会有差异）：

```text
[完整前缀] SEARCH orders USING INDEX idx_user_status_created (user_id=? AND status=? AND created_at>?)
[跳过前导列] SEARCH orders USING INDEX idx_user_status_created (ANY(user_id) AND status=? AND created_at>?)
[覆盖索引] SEARCH orders USING COVERING INDEX idx_user_status_created (user_id=?)
[深分页] SCAN orders
[游标分页] SEARCH orders USING INTEGER PRIMARY KEY (rowid>?)
```

**验收标准**：

- 能解释 `SEARCH ... USING INDEX` 与 `SCAN` 的区别；
- 能说明“跳过前导列”为什么没有退化成全表扫描：SQLite 走了 `ANY(user_id)` 的 skip-scan，即枚举前导列的不同值再查索引；如果 `user_id` 基数极高（例如每行一个值），skip-scan 的随机探测开销会很大，不能当成“万能补救”；
- 能指出 `覆盖索引` 的 `USING COVERING INDEX` 意味着不回表，而深分页 `SCAN orders` 说明要先扫过大量行再丢弃；
- 能写出游标分页的 SQL，并说明它要求排序键稳定且唯一（本例 `id` 是主键）。

**可选扩展**：在脚本里执行 `DROP INDEX idx_user_status_created;` 后重跑覆盖索引与完整前缀查询，观察计划是否变成 `SCAN`；再为 `status` 加单列索引，对比“单列索引 + 回表”与“联合覆盖索引”的计划差异。

## 本章小结

- B+ 树用“非叶子只存键和指针 + 叶子全数据双向链表”换取高扇出和顺序范围扫描；LSM-Tree 用顺序写换写性能，但读放大和空间放大更高。
- 16KB 页下，非叶目录项约 17B、扇出约 956；3 层树能装约 1280 万行（单行 1KB、90% 填充），目录页仅约 15MB，可常驻内存。索引行宽、填充率和主键长度决定实际容量。
- 聚簇索引叶子存整行，二级索引叶子存“索引列 + 主键”；回表是随机 I/O，覆盖索引用 `Using index` 省掉回表。主键会被复制到所有二级索引，越短越好。
- 联合索引按字典序排列：等值列在前、范围/排序列其次、覆盖列最后；范围条件会截断后续列，ICP 可在索引内继续过滤，MRR 可把回表主键排序后批量读。
- 主键优先自增/趋势递增；UUIDv4 会带来页分裂、随机写和索引膨胀。深分页用游标或延迟关联。
- 判断索引是否真生效，不只看“有没有建”，要看 `EXPLAIN` 的 `type`、`key`、`key_len`、`rows`、`Extra`，并在从库用 `EXPLAIN ANALYZE` 核对实际行数。

## 动手练习与思考题

1. **二级索引扇出与页数计算**：某订单表有 1,000 万行，主键 `id` 为 `BIGINT`（8B），列 `user_id` 为 `INT`（4B）。请计算二级索引 `idx_user(user_id)` 在叶子填充率 85% 时的叶子页总数及占用的磁盘空间大小（仅计叶子层，忽略槽位均摊）。如果把主键换成 36 字节的 `CHAR(36)` UUID，占用空间会膨胀多少倍？

<details>
<summary>参考答案与解题思路</summary>

1. **`BIGINT` 主键**：二级索引每条记录包含 5B 记录头 + 4B user_id + 8B id = 17B。可用页空间 16256 × 0.85 ≈ 13817B。单叶容纳 ⌊13817 / 17⌋ = 812 条记录。

   - 叶子页数：⌈10^7 / 812⌉ = 12316 页。
   - 磁盘空间：12316 × 16KB ≈ 192.4MB。

2. **`CHAR(36)` 主键**：每条记录变为 5 + 4 + 36 = 45B。单叶仅容纳 ⌊13817 / 45⌋ = 307 条记录。

   - 叶子页数：⌈10^7 / 307⌉ = 32574 页。
   - 磁盘空间：32574 × 16KB ≈ 509.0MB。
   - **膨胀倍数**：509.0 / 192.4 ≈ **2.65 倍**。如果该表有 5 个二级索引，仅索引部分就白白多吃掉约 1.58GB 的 Buffer Pool 空间。

</details>

2. **联合索引设计题**：某查询高频执行：
   `SELECT order_id, amount FROM orders WHERE merchant_id = ? AND status = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 20;`
   请设计一棵最优联合索引（写出精确列顺序），并逐列说明为何这样排列可以消除回表与 `Using filesort`。

<details>
<summary>参考答案与解题思路</summary>

最优覆盖联合索引为：

```sql
CREATE INDEX idx_m_s_c_amt ON orders (merchant_id, status, created_at, amount);
```

逐列理由：

1. `merchant_id, status` 均为**等值条件**，放最前面可直接把目标范围锁定在两个值完全相同的连续叶子子段内；
2. `created_at` 既是**范围条件**又是 `ORDER BY` 排序列，放在等值列之后，既能按 `created_at` 范围截断，又能直接沿叶子双向链表**逆序读取前 20 条**，消除 `Using filesort`；
3. `amount` 放在最后，而 `order_id` 假设为主键已经默认附在二级索引叶子页中，因此查询所需的全部列均在索引内完成，达成 Covering Index（`Using index`）零回表。

注意：如果查询还要求 `ORDER BY` 的列有多个、或范围条件列与排序列不一致，就需要重新权衡，不能机械照搬“等值-范围-覆盖”顺序。

</details>

3. **B+ 树分裂逻辑辨析**：对比本章 Python 代码中叶子节点分裂与非叶子节点分裂的两段代码，为什么叶子分裂是“**拷贝** `right.keys[0]` 上升”（保留在右叶子），而非叶子分裂是“**上提** `node.keys[mid]`”（从原非叶子移除）？

<details>
<summary>参考答案与解题思路</summary>

因为 B+ 树的不变量规定：**所有实际数据记录（含键与值）必须完整出现在叶子层**，叶子层链表按序包含全量键集合；非叶子节点只起“路标导航”作用。因此叶子分裂时如果把 `right.keys[0]` 从叶子移走，这行真实数据就会彻底丢失；而非叶子节点里的 `up_key` 只是分隔左右子树的路标，它对应的数据早已保存在右子树的某个叶子节点里，上提到父节点后本层无需重复保留，从而节省空间、提高扇出。

</details>
