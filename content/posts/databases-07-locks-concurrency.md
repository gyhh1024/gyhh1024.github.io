---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 7
series_title: 数据库
tags: [数据库, 锁机制, Next-Key Lock, 死锁检测]
title: 数据库 07 · 锁机制、间隙锁、临键锁与死锁检测
summary: 把 InnoDB 行锁讲成能上手排查的手艺：用 performance_schema 看真实加锁范围，用 Python 写死锁检测器，附死锁日志逐行读法、锁等待排查命令与面试速答。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 说清 S / X / IS / IX 兼容矩阵与意向锁存在的理由，解释为什么「加行锁先加表级意向锁」能把表锁检查从扫全表降到常数时间。
- 区分 Record Lock、Gap Lock、Next-Key Lock（左开右闭）与 Insert Intention Lock，解释「间隙锁彼此兼容，却专门挡插入意向锁」；能判断一条 SQL 在 MySQL 8.0 RR 下大概锁了哪些记录和间隙。
- 能手推唯一索引等值命中、唯一索引等值未命中、普通二级索引等值、范围查询四种典型当前读的加锁范围，并用 `performance_schema.data_locks` 验证。
- 能区分快照读与当前读、2PL 与 Strict 2PL；能判断哪段事务代码会把锁拖得过长，并给出缩短方案。
- 能写 Wait-For Graph 环检测、选出牺牲品；能逐行读懂 `SHOW ENGINE INNODB STATUS` 的 `LATEST DETECTED DEADLOCK`，从日志反推业务 SQL 并修复。
- 能回答面试中的锁范围、死锁排查、乐观锁/悲观锁、MDL 雪崩、热点行秒杀等问题，并解释为什么大多数死锁不是「数据库 bug」而是访问顺序问题。

**前置知识**：已掌握《数据库 03》聚簇与二级索引结构（B+ 树、记录顺序、主键回表）与《数据库 06》MVCC 快照读、当前读概念。本章 SQL 以 MySQL 8.0 的 InnoDB 为准；行锁细节在不同大版本可能有小幅差异，涉及具体边界时以你线上版本的 `performance_schema.data_locks` 实测为准。

## 程序员视角：这章用在哪

并发 Bug 里最贵的一类，是「数据看起来没错，但接口偶发超时或死锁」。比如库存扣减：两个请求同时 `SELECT stock WHERE id=1` 再 `UPDATE`，要么超卖，要么在 RR 下互相等锁；「先查订单不存在再插入」的支付回调，高并发时经常两个事务都拿到间隙锁，然后各自申请插入意向锁，`ERROR 1213 Deadlock found` 就来了；更隐蔽的是 `UPDATE orders SET status=... WHERE user_id=...`，`user_id` 没建索引，InnoDB 在 RR 下把整张表的记录和间隙都锁上，一个运营后台的批量更新直接把整库写入卡死。还有 `ALTER TABLE` 被一个长查询挡住 MDL，排队的新查询全部堵在后面，线上表现为「整库雪崩」——这些都不是背概念能解决的，而是要看懂锁范围、等锁关系与日志。

工程上你每天用的技术栈都绕不开这套机制：MySQL InnoDB 的行锁/间隙锁/MDL、`SELECT ... FOR UPDATE` 的选型、MyBatis/JPA 事务里的加锁顺序；高并发系统用 Redis 分布式锁、库存分桶、消息队列串行化来绕开数据库热点行；ORM 乐观锁用 `version` 列做 CAS；PostgreSQL 用 `pg_locks`/`pg_blocking_pids` 排查等待。面试里「`SELECT ... FOR UPDATE` 主键命中/未命中分别锁什么」「普通索引等值查询为什么锁到下一个间隙」「死锁怎么排查」「MDL 是什么」出现频率极高，而且能立刻区分「背过八股」和「真在线上查过死锁」的候选人。

这一章第一遍建议抓住四条线：**锁的类型与兼容性 → 当前读的加锁范围 → 等待图与死锁日志 → 业务修复手段**。锁哈希表/位图的内存实现、MDL 源码、`supremum` 的页内伪记录结构可以之后再看；面试最常问的 `id=10`、`id=12`、`c=10` 三种加锁范围必须先能徒手画出来。

- **真实场景**：秒杀库存扣减、转账/订单状态机、支付回调幂等、批量任务更新、运营后台导出/改数、DDL 变更、热点账户。
- **常用技术栈**：MySQL 8.0 `performance_schema.data_locks` / `data_lock_waits`、`sys.innodb_lock_waits`、`SHOW ENGINE INNODB STATUS`、`information_schema.innodb_trx`、`performance_schema.metadata_locks`；PostgreSQL `pg_locks` / `pg_blocking_pids`；Redis 分布式锁、分桶库存、消息队列。
- **面试关联**：Record/Gap/Next-Key/Insert Intention、意向锁、锁定范围手推、死锁与 WFG、乐观锁 vs 悲观锁、ABA、MDL、热点行优化。
- **可以先跳过**：`lock_t` 与页级 `lock_bitmap` 的源码结构、`supremum` 伪记录在页内的精确布局、MDL 的兼容矩阵实现、谓词锁（Predicate Lock）的完整规则；先把范围手推与死锁日志读熟。
- **动手产出**：一个 WFG 死锁环检测器、一个 60 行的迷你行锁管理器、一套能定位锁等待与 MDL 阻塞的 SQL 命令。

## 锁粒度、兼容矩阵与意向锁（IS / IX）

锁按保护粒度可分为全局锁、表级锁、页锁与**行级锁（Row Lock）**。InnoDB 的行锁加在**索引记录**上而非抽象物理行上——因此一旦 `WHERE` 条件没命中任何索引导致全表扫描，InnoDB 会锁住聚簇索引上的**全部记录及间隙**（效果等同锁全表！）。

最基本的两种读写锁是 **S 锁（Shared Lock，共享/读锁）**和 **X 锁（Exclusive Lock，排他/写锁）**。现在考虑一个经典工程问题：事务 T1 刚对表 `t` 中 `id = 50000` 加了一把行级 X 锁；此时事务 T2 想执行 `LOCK TABLES t WRITE` 申请表级 X 锁（`ALTER TABLE` 走的是后文要讲的 MDL，不占 InnoDB 行锁，但同样会与行锁/长事务纠缠）。如果存储引擎没有额外机制，T2 就必须**逐行扫描表里的 1000 万行**确认有没有任何一行被加过锁！

**意向锁（Intention Lock，表级锁）**就是为此诞生的“哨兵标志”：任何事务在给某行加 S 锁前，InnoDB 自动先在表上加 **IS 锁**；加 X 锁前，自动先在表上加 **IX 锁**。之后申请表级锁只需 O(1) 检查表头标记即可！

| 已有锁 \ 请求锁 | IS（意向共享） | IX（意向排他） | S（表共享） | X（表排他） |
| :--- | :--- | :--- | :--- | :--- |
| **IS** | 兼容 ✓ | 兼容 ✓ | 兼容 ✓ | 冲突 ✗ |
| **IX** | 兼容 ✓ | 兼容 ✓ | 冲突 ✗ | 冲突 ✗ |
| **S** | 兼容 ✓ | 冲突 ✗ | 兼容 ✓ | 冲突 ✗ |
| **X** | 冲突 ✗ | 冲突 ✗ | 冲突 ✗ | 冲突 ✗ |

注意一个极易搞错的细节：**IS 与 IX、IX 与 IX 之间完全兼容！** 两个事务同时修改第 1 行和第 2 行，都会在表上持有 IX 锁，彼此绝不互斥——真正的互斥发生在行级记录锁层面。意向锁只跟「表级 S/X 锁」冲突，它存在的意义是让「锁表」的人快速知道「表里有人锁了行，请排队」，而不是让行与行之间互相阻塞。

除了行锁与意向锁，还有两类工程上极常遇到的锁：**MDL（Metadata Lock，元数据锁）** 由 Server 层管理，普通增删改查自动加 MDL 读锁，`ALTER TABLE`/`DROP TABLE` 申请 MDL 写锁；**自增锁（AUTO-INC）** 在插入自增列时短暂持有。MDL 不是 InnoDB 行锁，但它导致的阻塞往往比行锁更致命，后文单独讲。

## 快照读、当前读与 2PL 两阶段封锁

并非所有 SQL 都会触发行锁：

- **快照读（Snapshot Read）**：不带锁修饰的普通 `SELECT`，直接走 MVCC `ReadView`（无锁）。
- **当前读（Current Read）**：必须读取记录**最新已提交版本**并对目标加锁的操作，包括：
  - `SELECT ... FOR SHARE`（旧语法 `LOCK IN SHARE MODE`，加 S 锁）
  - `SELECT ... FOR UPDATE`（加 X 锁）
  - `UPDATE`、`DELETE`、`INSERT`（自动加 X 锁）

并发事务必须遵守**两阶段封锁协议（Two-Phase Locking, 2PL）**：**扩展阶段**只加锁不放锁；**收缩阶段**只放锁不加锁。InnoDB 实现的是更严格的 **Strict 2PL**——所有行锁统一保留到事务 `COMMIT` 或 `ROLLBACK` 结束的那一瞬间才释放！这直接告诫我们：**大事务中耗时最长的慢 SQL 或外部 HTTP RPC 绝对不能放在持锁事务内部！**

从工程判断上，可以记一条简单原则：**只有「读最新数据并阻止别人同时改」才需要当前读**。普通展示、列表、详情尽量走快照读；必须「先检查再修改」的逻辑，要么用一条原子 SQL 把检查与修改合并，要么用 `FOR UPDATE` 明确锁住判断依据。最怕的是「我查的时候是对的，写的时候别人已经改了」——那正是第 6 章写偏斜与更新丢失的现场。

## 四种 InnoDB 行锁算法详解

为了在 `REPEATABLE READ` 隔离级别下让**当前读也能彻底防范幻读**，InnoDB 设计了四种行锁（假设索引中有记录 `5, 10, 15, 20`，外加页最小/最大边界 `(-∞, +∞)`）：

1. **Record Lock（记录锁）**：仅锁住索引中已存在的**某一条具体记录**本身（例如仅锁 `id = 10`）。在 `READ COMMITTED` 下几乎只使用记录锁。
2. **Gap Lock（间隙锁）**：仅锁住两条记录之间的**开区间 `(a, b)`**（不包含端点记录自身！例如 `(5, 10)`），唯一目标是**阻止其他事务往该间隙内 `INSERT` 新记录**。**Gap Lock 的核心特性：间隙锁之间彼此完全兼容！** T1 持有 `(5, 10)` 的 Gap Lock，T2 照样可以同时持有 `(5, 10)` 的 Gap Lock（即使标为 `X` 模式！）。
3. **Next-Key Lock（临键锁）**：**Record Lock + Gap Lock 的组合**，锁住**左开右闭区间 `(a, b]`**（例如 `(5, 10]` 表示既锁住间隙 `(5, 10)`，也锁住记录 `10` 本身）。它是 InnoDB `RR` 级别下扫描加锁的默认基本单位！
4. **Insert Intention Lock（插入意向锁）**：一种特殊的 Gap Lock。当事务执行 `INSERT` 发现目标位置落入另一个事务持有的 Gap Lock 内时，不会盲目覆写，而是**挂起并登记一把插入意向锁等待**。重点：**多个事务分别往同一间隙插入不同主键时，插入意向锁彼此兼容，互不阻塞；但它与已持有的 Gap Lock 冲突！**（这正是后文高频“插入意向锁死锁”的温床。）

一句话串起来：**Gap Lock 是「这块空地我先占着，别往里面插东西」；Insert Intention Lock 是「我要往这块空地放东西，请让一下」。** 两个「占着空地」的人互不冲突，但任何一个「要放东西」的人都会被「占空地」的人挡住。

## 精确加锁范围手推（MySQL 8.0 RR 规则）

以实际生产最常用的 **MySQL 8.0（RR 级别）** 为准，把握三条核心法则（由丁奇在 InnoDB 加锁实践总结并经源码验证）：

- **法则 1（基本单位）**：加锁的基本单位是 **Next-Key Lock**，左开右闭 `(prev, cur]`。
- **法则 2（唯一索引等值优化）**：查询访问对象是**唯一索引**时：
  - 等值命中已存在记录 → Next-Key Lock **退化为 Record Lock**（仅锁该行）；
  - 等值**未命中** → 找到第一个大于目标的记录后，Next-Key Lock **退化为 Gap Lock**（不锁右端点记录）。
- **法则 3（范围/普通索引向右遍历边界）**：对于**普通二级索引**等值查询，即使命中了也必须继续向右扫描到第一个不满足条件的值，且最后一个不满足条件的 Next-Key Lock 会退化为 **Gap Lock**（因为等值不匹配不需要锁住该右端点记录）。**注意二级索引加锁时，若执行更新或 `FOR UPDATE`，还会对命中的主键聚簇索引记录追加 Record Lock**。

设表 `t(id INT PRIMARY KEY, c INT, KEY idx_c(c))` 已有 4 行：`(5, 5), (10, 10), (15, 15), (20, 20)`。

```svg
<!-- caption: 图 7-1：MySQL 8.0 RR 级别下四类典型当前读的精确加锁范围数轴图 -->
<svg viewBox="0 0 760 325" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <rect x="0" y="0" width="760" height="325" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">表已有记录：5, 10, 15, 20（数轴上空心圈 ○ 表示不含端点，实心圈 ● 表示含记录锁）</text>

  <!-- 公共横轴标尺参考线 -->
  <g stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3">
    <line x1="250" y1="42" x2="250" y2="300"/>
    <line x1="360" y1="42" x2="360" y2="300"/>
    <line x1="470" y1="42" x2="470" y2="300"/>
    <line x1="580" y1="42" x2="580" y2="300"/>
    <line x1="690" y1="42" x2="690" y2="300"/>
  </g>
  <g font-family="monospace" font-size="11" fill="var(--svg-muted)" text-anchor="middle">
    <text x="155" y="46">-∞</text>
    <text x="250" y="46">5</text>
    <text x="360" y="46">10</text>
    <text x="470" y="46">15</text>
    <text x="580" y="46">20</text>
    <text x="690" y="46">+∞(Supremum)</text>
  </g>

  <!-- 案例 1：唯一索引等值命中 -->
  <rect x="20" y="60" width="720" height="52" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="34" y="81" font-size="11" font-weight="700" fill="var(--svg-green)">① 唯一索引命中</text>
  <text x="34" y="99" font-size="10" font-family="monospace" fill="var(--svg-muted)">id = 10 FOR UPDATE</text>
  <line x1="160" y1="86" x2="690" y2="86" stroke="var(--svg-border)" stroke-width="2"/>
  <circle cx="360" cy="86" r="8" fill="var(--svg-green)"/>
  <text x="360" y="106" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-green)">Record Lock [10]</text>

  <!-- 案例 2：唯一索引等值未命中 -->
  <rect x="20" y="122" width="720" height="52" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="34" y="143" font-size="11" font-weight="700" fill="var(--svg-amber)">② 唯一索引未命中</text>
  <text x="34" y="161" font-size="10" font-family="monospace" fill="var(--svg-muted)">id = 12 FOR UPDATE</text>
  <line x1="160" y1="148" x2="690" y2="148" stroke="var(--svg-border)" stroke-width="2"/>
  <rect x="360" y="141" width="110" height="14" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <circle cx="360" cy="148" r="5" fill="var(--svg-bg)" stroke="var(--svg-amber)" stroke-width="2"/>
  <circle cx="470" cy="148" r="5" fill="var(--svg-bg)" stroke="var(--svg-amber)" stroke-width="2"/>
  <text x="415" y="168" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-amber)">Gap Lock (10, 15)</text>

  <!-- 案例 3：普通二级索引等值命中 -->
  <rect x="20" y="184" width="720" height="52" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="34" y="205" font-size="11" font-weight="700" fill="var(--svg-accent)">③ 二级索引命中</text>
  <text x="34" y="223" font-size="10" font-family="monospace" fill="var(--svg-muted)">c = 10 FOR UPDATE</text>
  <line x1="160" y1="210" x2="690" y2="210" stroke="var(--svg-border)" stroke-width="2"/>
  <!-- (5, 10] -->
  <rect x="250" y="203" width="110" height="14" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <!-- (10, 15) -->
  <rect x="360" y="203" width="110" height="14" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <circle cx="250" cy="210" r="5" fill="var(--svg-bg)" stroke="var(--svg-accent)" stroke-width="2"/>
  <circle cx="360" cy="210" r="7" fill="var(--svg-accent)"/>
  <circle cx="470" cy="210" r="5" fill="var(--svg-bg)" stroke="var(--svg-amber)" stroke-width="2"/>
  <text x="305" y="230" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-accent)">Next-Key (5, 10]</text>
  <text x="415" y="230" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-amber)">Gap (10, 15)</text>

  <!-- 案例 4：唯一索引范围查询 >= 10 且 < 15 -->
  <rect x="20" y="246" width="720" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="34" y="267" font-size="11" font-weight="700" fill="var(--svg-rose)">④ 唯一索引范围</text>
  <text x="34" y="285" font-size="10" font-family="monospace" fill="var(--svg-muted)">id&gt;=10 AND id&lt;15</text>
  <line x1="160" y1="272" x2="690" y2="272" stroke="var(--svg-border)" stroke-width="2"/>
  <rect x="360" y="265" width="110" height="14" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <circle cx="360" cy="272" r="7" fill="var(--svg-rose)"/>
  <circle cx="470" cy="272" r="7" fill="var(--svg-rose)"/>
  <text x="415" y="295" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--svg-rose)">Record[10] + Next-Key(10, 15]*</text>
  <text x="615" y="295" text-anchor="middle" font-size="9" fill="var(--svg-muted)">*MySQL 8.0.18 后对 &lt;15 右端点仍常锁至(10,15]或(10,15)</text>
</svg>
```

> [!CAUTION]
> **范围查询要格外警惕 `supremum`！** 若执行 `SELECT * FROM t WHERE id >= 15 FOR UPDATE`（表最大主键是 `20`），InnoDB 不仅锁住 `15` 与 `(15, 20]`，还会一路扫到页尾伪记录 **`Supremum`**，锁住 **`(20, +∞)`**，期间**任何更大新主键的 `INSERT` 都会被阻塞**！验证真实加锁范围最权威的工具是直接查询 MySQL 8.0 的 **`performance_schema.data_locks`** 表（`LOCK_TYPE`、`LOCK_MODE`、`LOCK_DATA` 一清二楚）。

### 全景手推汇总表（MySQL 8.0 RR，表数据 `5, 10, 15, 20`）

下表把工程与面试中最容易混淆的 **7 种加锁组合**全部摊平对比，便于逐条对照核验：

| 查询 SQL（均加 `FOR UPDATE`） | 索引类型 | 实际加锁范围 | 是否阻塞 `INSERT(12)` | 是否阻塞 `UPDATE(id=15)` |
| :--- | :--- | :--- | :--- | :--- |
| `WHERE id = 10` | 主键命中 | `Record [10]` | 否 ✓ | 否 ✓ |
| `WHERE id = 12` | 主键未命中 | `Gap (10, 15)` | **是 ✗** | 否 ✓ |
| `WHERE c = 10` | 二级索引命中 | `idx_c`: `(5,10]` + `Gap(10,15)`；`PK`: `[10]` | **是（若 `c=12`）✗** | 否 ✓ |
| `WHERE c = 12` | 二级索引未命中 | `idx_c`: `Gap (10, 15)` | **是（若 `c=12`）✗** | 否 ✓ |
| `WHERE id >= 10 AND id < 15` | 主键范围 | `Record [10]` + `Next-Key (10, 15]`（8.0.18+ 视边界仍可能锁 15） | **是 ✗** | **可能阻塞** |
| `WHERE id > 15` | 主键开放上界 | `Next-Key (15, 20]` + `(20, supremum)` | 否 ✓ | 否（锁住 20 与未来插入） |
| `WHERE c = 10 LIMIT 1` | 二级索引带 `LIMIT` | 命中首条即停止向右扫描 → 仅 `Next-Key (5, 10]` + `PK [10]` | 否（右间隙未锁）✓ | 否 ✓ |

注意最后一行 **`LIMIT 1` 的隐秘威力**：如果是 `DELETE FROM t WHERE c = 10 LIMIT 1`，一旦知道 `c` 在业务上至多有 1 条匹配行，加上 `LIMIT 1` 能让 InnoDB 拿到首条后立刻终止遍历，少锁右边整个间隙！

<details>
<summary>数学推导（可选看）：Next-Key 区间覆盖为什么能防幻读、唯一索引命中为何能退化为记录锁</summary>

**1. 先把区间写清楚**

设索引记录按 key 升序排列为 `r1 < r2 < ... < rn`，再加页边界 `-∞` 与 `+∞`（`supremum`）。InnoDB 的 Next-Key Lock 锁的是左开右闭区间 `(prev, cur]`，等价于「间隙 `(prev, cur)` + 记录 `cur` 本身」。Gap Lock 只锁开区间 `(a, b)`，不锁两端记录。

**2. 当前读为什么能防幻读：锁的是「可能插入的位置」**

一次范围当前读要保证：在事务提交前，没有其他事务能插入、删除或修改会让结果集变化的记录。InnoDB 从扫描起点开始，对每个扫描到的记录加 Next-Key Lock，直到第一个不满足条件的记录为止。这些区间的并集覆盖了：

- 所有满足条件的已有记录（防止被改/删）；
- 这些记录之间、以及首尾两侧的间隙（防止新记录插入后落入结果集）。

形式化地，若查询条件对应的键集合为 `S`，扫描加锁的区间并集为 `U`，则有 `U ⊇ S`，并且任何「插入后落入 `S` 的新键 `x`」都必然落在 `U` 的某个间隙内。插入时先申请插入意向锁，而插入意向锁与 Gap Lock 冲突，于是插入被阻塞。**当前读防幻读的关键不是锁住已存在的行，而是锁住「可能插入的位置」。**

**3. 唯一索引等值命中：为什么不用锁间隙**

若 `id = 10` 命中唯一索引记录 `r = 10`：唯一性约束保证任何其他事务都不可能再插入第二条 `id = 10`；后续插入只可能落在 `(5, 10)` 或 `(10, 15)` 这些间隙，而它们不会让 `id = 10` 的结果集多出行。因此只需锁住记录 `10` 本身，不必锁两侧间隙，Next-Key Lock 退化为 Record Lock。

**4. 唯一索引等值未命中：为什么退化为 Gap Lock**

若 `id = 12` 未命中，InnoDB 会找到第一个大于 `12` 的记录 `15`，并锁住 `(10, 15]`；但记录 `15` 本身不满足 `id = 12`，没有理由锁它，于是退化为 Gap Lock `(10, 15)`。它要防的是另一个事务插入 `id = 12` → 插入意向锁与 Gap Lock 冲突 → 被阻塞。这正好解释了「查不存在的行却把插入挡住了」。

**5. 普通二级索引为什么命中后还要向右多锁一个间隙**

普通索引不唯一，`c = 10` 可能有多条记录。InnoDB 命中 `c = 10` 后必须继续向右扫描到第一个 `c > 10` 的记录（例如 `c = 15`），锁住 `(5, 10]` 以及 `(10, 15)` 这个间隙；否则另一个事务可能插入一条 `c = 10` 的新记录，导致同一事务内第二次查询看到「多出来的行」。最后一个不满足条件的 Next-Key Lock（原本锁 `(10, 15]`）不需要锁记录 `15`，所以退化为 Gap `(10, 15)`。同时还要回到聚簇索引锁住命中的主键记录，因为更新/删除最终要改聚簇记录。

**6. 为什么 Gap Lock 之间兼容，却会挡住插入意向锁**

Gap 锁保护的是「禁止插入」，不是「读/改某行」；两个事务都声明「这个间隙别插新行」并不矛盾，因此彼此兼容。代价是：它们可以同时持有同一间隙的 Gap Lock，然后各自申请插入意向锁 → 互相等待 → 死锁。兼容性带来并发，也带来死锁概率，这是设计上的取舍。

**7. 为什么范围上界会锁到 supremum**

若 `id >= 15` 且表最大记录是 `20`，InnoDB 扫描到 `20` 之后还需要继续找到「第一个不满足条件的记录」；到页尾仍没有，于是锁住 `(20, +∞)`，即 `supremum` 前的间隙。任何插入 `id > 20` 的新行都会落入这个间隙，因此被阻塞。这也是 `SELECT ... WHERE id >= 15 FOR UPDATE` 会阻止「插入更大的新主键」的原因。

</details>

### 锁兼容矩阵进阶：Record / Gap / Insert Intention

在行级锁内部，同样存在精妙的兼容关系（`X` 模式与 `S` 模式按相同规则对比，此处聚焦最常见的写场景 `X` 锁冲突）：

| 已有行锁 \ 请求行锁 | Record X | Gap (X/S) | Next-Key X | Insert Intention |
| :--- | :--- | :--- | :--- | :--- |
| **Record X** | 冲突 ✗ | 兼容（不锁端点）✓ | 冲突 ✗ | 兼容（不撞同键）✓ |
| **Gap (X/S)** | 兼容 ✓ | **兼容 ✓** | 兼容 ✓ | **冲突 ✗** |
| **Next-Key X** | 冲突 ✗ | 兼容 ✓ | 冲突 ✗ | **冲突 ✗** |
| **Insert Intention** | 兼容 ✓ | 兼容 ✓ | 冲突 ✗ | **兼容（不同键）✓** |

这张表一针见血地解释了“**间隙锁之间互不打架，唯独专门拦住插入意向锁**”的设计哲学；同时请注意：即使在没有 Gap Lock 的 `READ COMMITTED` 下，如果两个事务同时往同一张表 **`INSERT` 相同唯一键**，同样会触发 `S` 锁检测与死锁！

### 亲眼查看真实锁：`performance_schema.data_locks`

在 MySQL 8.0 中无需再盲猜加锁范围，开启事务执行一条加锁 SQL 后，另开连接执行以下查询即可看到内存锁哈希表里的每一把真实锁：

```sql
SELECT INDEX_NAME, LOCK_TYPE, LOCK_MODE, LOCK_STATUS, LOCK_DATA
FROM performance_schema.data_locks
WHERE OBJECT_NAME = 't';
```

典型输出（对应表 `t` 执行 `SELECT * FROM t WHERE id = 12 FOR UPDATE`）：

```text
+------------+-----------+-----------+-------------+-----------+
| INDEX_NAME | LOCK_TYPE | LOCK_MODE | LOCK_STATUS | LOCK_DATA |
+------------+-----------+-----------+-------------+-----------+
| NULL       | TABLE     | IX        | GRANTED     | NULL      |
| PRIMARY    | RECORD    | X,GAP     | GRANTED     | 15        |
+------------+-----------+-----------+-------------+-----------+
```

读懂这 2 行即可一劳永逸：第 1 行是表级意向排他锁 `IX`；第 2 行 `LOCK_MODE = X,GAP` 且 `LOCK_DATA = 15`，表示锁住了 **`15` 之前的开区间间隙 `(10, 15)`**！若看到 `LOCK_MODE = X,REC_NOT_GAP` 则为纯 Record Lock，看到 `LOCK_MODE = X`（无后缀）即为完整的左开右闭 Next-Key Lock。

补充几个实战里常用的 `LOCK_MODE` 读法：`X,GAP` 是间隙锁；`X,REC_NOT_GAP` 是记录锁；`X` 是 Next-Key；`X,GAP,INSERT_INTENTION` 是插入意向锁；`S` 或 `S,REC_NOT_GAP`/`S,GAP` 对应共享锁；表级出现 `IX`/`IS`/`MDL` 前缀则是意向锁或元数据锁（`LOCK_TYPE=TABLE` 时 `LOCK_DATA` 常为 `NULL`）。`LOCK_STATUS` 为 `WAITING` 的行就是当前被阻塞的请求，配合 `data_lock_waits` 可以直接连出「谁等谁」。

## 死锁检测、Wait-For Graph 与日志逐行精读

当两个或多个事务各自持有对方等待的锁，就形成**死锁（Deadlock）**。InnoDB 处理死锁有两套机制：

1. **锁等待超时**（`innodb_lock_wait_timeout`，默认 50s）：太慢，仅作兜底。
2. **主动死锁检测**（`innodb_deadlock_detect = ON`，默认开启）：每次加锁等待时，遍历**等待图（Wait-For Graph, WFG）**做 DFS 找环。一旦成环，立刻挑选**回滚代价较小（修改行数/Undo 日志最少）的事务**作为牺牲品回滚并抛出错误 `ERROR 1213 (40001): Deadlock found when trying to get lock`！

在极端热点下，死锁检测本身会变成 CPU 杀手：假设 N 个并发线程同时等待同一把行锁，每次新请求都要遍历一次等待图，总检测开销会退化为平方级。复杂度推导与缓解手段放在折叠块里，面试如果被问「为什么热点行会把 CPU 打满」可以直接展开。

<details>
<summary>数学推导（可选看）：死锁检测的 O(V+E) 与热点行下的 N² 探测风暴</summary>

**1. 等待图的定义**

把当前所有等待关系画成有向图 `G = (V, E)`：顶点 `V` 是活跃事务，边 `u → v` 表示「事务 `u` 正在等待 `v` 持有的锁」。图无环则无人死锁，等待最终会因持锁者提交而解除；图有环则环上所有事务互相等待，谁也无法前进，必须回滚至少一个。

**2. 单次检测的代价**

从请求加锁的事务出发做 DFS/BFS，沿等待边遍历。每个顶点至多访问一次、每条边至多检查一次，单次检测代价为 `O(V + E)`。正常 OLTP 中活跃事务只有几十个、等待边更少，所以每次检测很快。

**3. 热点行为什么会到 N²**

考虑 `N` 个事务同时等同一把行锁（秒杀扣一行库存）。设 `T0` 已持锁，其余 `N-1` 个等待者都有一条边指向 `T0`，等待图是一棵星形树，边数约 `N`。每个新请求到来时，InnoDB 都要做一次检测；第 `k` 个等待者加入时，检测需要扫过约 `k-1` 条等待边。总代价约为：

$$
\sum_{k=1}^{N-1} k = \frac{N(N-1)}{2} = O(N^2)
$$

当 `N = 1000` 时，一轮就有约 50 万次边遍历；更糟的是这些检测发生在锁系统路径上，CPU 被死锁检测吃掉，QPS 反而下降，形成「线程越多越慢」的正反馈。

**4. 工程对策的量化**

- **关闭检测**（`innodb_deadlock_detect=OFF`）：每次检测变成 `O(1)`，但冲突只能靠 `innodb_lock_wait_timeout` 兜底，响应时间可能长达数十秒，只适合能接受「慢但不出错」的批处理。
- **分桶**：把一行库存拆成 `M` 个槽位，每个请求按 hash 选一个槽；同一把锁的竞争从 `N` 降到约 `N/M`，总检测代价从约 `N²` 降到约 `N²/M`。`M = 10` 时理论下降一个数量级，代价是库存总量需要跨槽汇总、扣减要处理「某些槽空了」。
- **前置削峰**：用 Redis 原子扣减、消息队列或单线程队列把并发收敛到数据库前，数据库只处理少量确定请求；这是秒杀系统最常见的做法。

**5. 死锁与「等待超时」不是一回事**

死锁是环，必须回滚；等待超时是无环但持锁者迟迟不提交（长事务、RPC、慢 SQL）。`ERROR 1213` 通常意味着访问顺序/锁范围有问题；`ERROR 1205 Lock wait timeout exceeded` 更多意味着持锁时间过长。排查方向不同：前者查锁顺序与索引，后者查长事务与业务调用链。

</details>

InnoDB 的行锁本身并不是“每行开辟一个结构体对象”存内存——那样锁 1000 万行会直接 OOM。它采用 **锁哈希表 + 位图（Lock Bitmap）** 压缩结构：以 `(space_id, page_no)` 作为哈希键挂接 `lock_t` 节点，节点尾部附着一个 **Bitmap（每位对应页内记录的 `heap_no`！）**，因此同时锁住同一页上的 200 条记录，在内存里可能只占用 **1 个 `lock_t` 结构体加几十字节位图**！而表级 DDL/元数据改动则由 Server 层的 **MDL（Metadata Lock，元数据锁）** 保护：普通增删改查自动加 `MDL 读锁`，`ALTER TABLE` 申请 `MDL 写锁`；只要前面有一个未提交长查询占住 `MDL 读锁`，后面 `ALTER TABLE` 就会阻塞并**连带堵塞其后所有新到达的普通 `SELECT`**，这是生产环境造成整库雪崩的头号隐形杀手之一！

> [!TIP]
> **热点行秒杀场景**：如果 1000 个并发线程同时更新同一行库存，Wait-For Graph 每次检查都要扫描千级边，CPU 瞬间飙到 **100%**（N² 探测风暴）。此时工程上有两种解法：把检测关闭改小超时时间，或者更优雅地把单行库存拆成多槽分段（或用中间件/队列串行化扣减）。

```svg
<!-- caption: 图 7-2：等待图（Wait-For Graph）死锁环检测（左）与按主键排序加锁消除环路（右） -->
<svg viewBox="0 0 760 225" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-7-2-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr-7-2-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-7-2-m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="225" rx="10" fill="var(--svg-bg)"/>

  <!-- 左图：死锁环 -->
  <rect x="24" y="20" width="350" height="185" rx="8" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="199" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-rose)">A. Wait-For Graph 成环 → 死锁！</text>

  <circle cx="135" cy="96" r="24" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="135" y="100" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">T1</text>

  <circle cx="265" cy="96" r="24" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="265" y="100" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">T2</text>

  <circle cx="200" cy="166" r="24" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="200" y="170" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">T3</text>

  <circle cx="56" cy="156" r="18" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="56" y="160" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">T4</text>

  <line x1="159" y1="96" x2="238" y2="96" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-7-2-r)"/>
  <line x1="250" y1="115" x2="218" y2="147" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-7-2-r)"/>
  <line x1="182" y1="147" x2="150" y2="116" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-7-2-r)"/>
  <line x1="72" y1="147" x2="115" y2="112" stroke="var(--svg-muted)" stroke-width="1.4" stroke-dasharray="3 3" marker-end="url(#arr-7-2-m)"/>

  <text x="200" y="84" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">等待锁</text>
  <text x="296" y="168" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">环: T1→T2→T3→T1</text>

  <!-- 右图：经典预防（全局顺序加锁） -->
  <rect x="394" y="20" width="342" height="185" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="565" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-green)">B. 破坏“循环等待”：严格按资源序加锁</text>

  <rect x="424" y="64" width="120" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="484" y="83" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">事务 T1</text>
  <text x="484" y="99" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-green)">锁 id=1 → id=2</text>

  <rect x="586" y="64" width="120" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="646" y="83" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">事务 T2</text>
  <text x="646" y="99" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-teal)">锁 id=1 → id=2</text>

  <line x1="586" y1="86" x2="548" y2="86" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr-7-2-g)"/>
  <text x="567" y="78" text-anchor="middle" font-size="9" fill="var(--svg-green)">仅单向等待</text>

  <rect x="424" y="128" width="282" height="58" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="565" y="149" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">有向等待图退化为无环 DAG（只能高序号等低序号）</text>
  <text x="565" y="169" text-anchor="middle" font-size="10" fill="var(--svg-muted)">转账场景固定先锁 min(from_id, to_id) 再锁 max，</text>
  <text x="565" y="182" text-anchor="middle" font-size="10" fill="var(--svg-green)">即可从数学上根除双账户交叉转账死锁！</text>
</svg>
```

### 实战精读：`SHOW ENGINE INNODB STATUS` 死锁日志

线上最常见的一类诡异死锁并非交叉更新两行，而是**两条 `INSERT` / `DELETE` 在同一个不存在的间隙上撞上了 Gap Lock + Insert Intention Lock**。先看怎么在自己的测试库里稳定复现它（开两个会话，按注释顺序执行）：

```sql
-- 准备：表里已有 id=5 与 id=10 两行，中间间隙 (5,10) 为空
CREATE TABLE orders (id INT PRIMARY KEY, user_id INT NOT NULL) ENGINE=InnoDB;
INSERT INTO orders VALUES (5, 100), (10, 101);

-- 会话 A（默认 RR）
BEGIN;
SELECT * FROM orders WHERE id = 7 FOR UPDATE;      -- 未命中 → 在 (5,10) 上加 Gap Lock
-- 先别提交，等会话 B 也执行完它的 SELECT

-- 会话 B（另开连接，默认 RR）
BEGIN;
SELECT * FROM orders WHERE id = 8 FOR UPDATE;      -- 也命中 (5,10) 间隙；Gap Lock 之间兼容，不阻塞

-- 回到会话 A：插入 id=7，需要插入意向锁，被 B 的 Gap Lock 挡住（此时 A 挂起）
INSERT INTO orders (id, user_id) VALUES (7, 100);

-- 回到会话 B：插入 id=8，同样需要插入意向锁，被 A 的 Gap Lock 挡住
INSERT INTO orders (id, user_id) VALUES (8, 101);
-- 此时 B 检测到等待成环：一边报 ERROR 1213 (40001): Deadlock found when trying to get lock，另一方继续执行
```

以下是节选后的典型日志：

```text
*** (1) TRANSACTION:
TRANSACTION 421980, ACTIVE 3 sec inserting
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1136, 2 row lock(s)
INSERT INTO orders (id, user_id) VALUES (7, 100)
*** (1) HOLDS THE LOCK(S):
RECORD LOCKS space id 24 page no 4 n bits 72 index PRIMARY of table `shop`.`orders` trx id 421980
lock_mode X locks gap before rec
*** (1) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 24 page no 4 n bits 72 index PRIMARY of table `shop`.`orders` trx id 421980
lock_mode X locks gap before rec insert intention waiting

*** (2) TRANSACTION:
TRANSACTION 421981, ACTIVE 2 sec inserting
INSERT INTO orders (id, user_id) VALUES (8, 101)
*** (2) HOLDS THE LOCK(S):
lock_mode X locks gap before rec
*** (2) WAITING FOR THIS LOCK TO BE GRANTED:
lock_mode X locks gap before rec insert intention waiting
*** WE ROLL BACK TRANSACTION (2)
```

读懂这段日志只需要抓住四行关键信息：
1. `T1` 和 `T2` 之前各自先执行了一次**未命中的 `SELECT ... FOR UPDATE`**（例如查 `id = 7` 和 `id = 8`），因为 Gap Lock **彼此兼容**，所以两者**同时拿到**了 `(5, 10)` 上的 `lock_mode X locks gap before rec`！
2. 随后 `T1` 执行 `INSERT (id=7)`，需要 `insert intention`（插入意向锁），被 `T2` 持有的 Gap Lock 阻塞！
3. `T2` 紧接着也执行 `INSERT (id=8)`，同样需要 `insert intention`，被 `T1` 持有的 Gap Lock 阻塞！
4. 环路瞬间成型！InnoDB 选定修改量更少的 `T2` 回滚（`WE ROLL BACK TRANSACTION (2)`）。

**修复**：先查后插业务若非必要，切勿在 `RR` 下对不存在行 `SELECT ... FOR UPDATE`，改用 **`INSERT ... ON DUPLICATE KEY UPDATE`** 或唯一约束捕获冲突，或将隔离级别评估调至 **`READ COMMITTED`**（彻底关闭常规 Gap Lock）。

读日志的方法论可以固定成四步：① 看 `*** (1) TRANSACTION` 与 `*** (2) TRANSACTION` 的 `ACTIVE ... sec` 与 SQL，判断两条事务在做什么；② 看 `HOLDS THE LOCK(S)`，知道双方手里各有什么；③ 看 `WAITING FOR THIS LOCK TO BE GRANTED`，找到等待的锁与 `index`；④ 把持有与等待对起来看是否成环，最后一行 `WE ROLL BACK TRANSACTION (n)` 告诉你谁是牺牲品。若日志里还有 `lock_mode X locks rec but not gap`、`locks gap before rec`、`insert intention waiting` 等关键词，对照上面的兼容矩阵就能还原因果。

## 乐观锁（CAS）vs 悲观锁

- **悲观锁**：假设冲突大概率发生，读写前先用 `SELECT ... FOR UPDATE` 抢占数据库行锁。适合**冲突高频、临界区极短**的强一致写入（如库存扣减、账户转账）。
- **乐观锁**：假设冲突极少，不加数据库锁，靠表里增加 `version` 列实现 **Compare-And-Swap（CAS）**：

```sql
-- 1. 无锁读取当前版本号
SELECT stock, version FROM product WHERE id = 101;
-- 2. 更新时原子核对版本号，检查 affected_rows 是否为 1
UPDATE product SET stock = stock - 1, version = version + 1
WHERE id = 101 AND version = 5 AND stock >= 1;
```

乐观锁适合**读多写少、锁持有期间需跨越用户思考/外部调用**的场景，但高争抢热点下会产生大量失败重试风暴；注意用单调递增 `version` 而非直接比较旧 `stock`，可顺带规避经典的 **ABA 问题**（库存从 10 变 9 再被退货变回 10）。

工程选型可以记成一张小表：**冲突少、重试代价低 → 乐观锁或直接原子条件更新；冲突高、临界区短 → 悲观锁或数据库原子更新；临界区长/有外部调用 → 根本不要把 RPC 放进事务，改用状态机 + 幂等 + 重试**。另外，ORM 的「乐观锁插件」常常只在 `UPDATE` 时校验版本而不校验业务条件，遇到写偏斜仍然会漏，不要以为加了 `version` 就万事大吉。

## 完整可运行代码：Wait-For Graph 死锁环检测器

以下纯 Python 代码实现了 InnoDB 风格的 **Wait-For Graph DFS 三色标记环检测器**（`0=未访问`, `1=递归栈中`, `2=已完成`），能够精准定位死锁环路，同时展示排序加锁方案无环退出。

```python
from typing import Dict, List, Optional


def find_deadlock_cycle(wait_for: Dict[str, List[str]]) -> Optional[List[str]]:
    """
    Wait-For Graph 死锁环检测（三色 DFS）。
    边 u -> v 表示事务 u 正在等待事务 v 释放锁。
    """
    color: Dict[str, int] = {}
    stack: List[str] = []

    def dfs(u: str) -> Optional[List[str]]:
        color[u] = 1
        stack.append(u)
        for v in wait_for.get(u, []):
            state = color.get(v, 0)
            if state == 1:
                idx = stack.index(v)
                return stack[idx:] + [v]
            if state == 0:
                cycle = dfs(v)
                if cycle is not None:
                    return cycle
        stack.pop()
        color[u] = 2
        return None

    for tx in sorted(wait_for.keys()):
        if color.get(tx, 0) == 0:
            cycle = dfs(tx)
            if cycle is not None:
                return cycle
    return None


if __name__ == "__main__":
    # 场景 1：存在死锁环 T1 -> T2 -> T3 -> T1（T4 仅尾随等待）
    wfg_deadlock = {
        "T1": ["T2"],
        "T2": ["T3"],
        "T3": ["T1"],
        "T4": ["T2"],
    }
    print("场景1 环检测:", find_deadlock_cycle(wfg_deadlock))

    # 场景 2：按主键顺序加锁，图退化为 DAG，无死锁
    wfg_ordered = {
        "T3": ["T2"],
        "T2": ["T1"],
        "T4": ["T1"],
    }
    print("场景2 环检测:", find_deadlock_cycle(wfg_ordered))
```

预期输出：

```text
场景1 环检测: ['T1', 'T2', 'T3', 'T1']
场景2 环检测: None
```

## 面试高频与速查

**Q：InnoDB 的行锁到底加在什么上？为什么 `WHERE` 没走索引会「锁全表」？**
A：行锁加在**索引记录**上，不是抽象的行对象上。查询走聚簇索引就锁聚簇记录，走二级索引就锁二级索引记录（并在需要时回表锁聚簇记录）。如果 `WHERE` 条件没有可用索引，InnoDB 必须全表扫描聚簇索引，在 RR 下会给扫到的每条记录及其间隙加 Next-Key Lock——等价于锁住全表并阻止大多数插入。排查先看 `EXPLAIN` 是否 `type=ALL`，再补索引；`UPDATE`/`DELETE` 前务必确认走索引。

**Q：为什么需要意向锁？IS 和 IX 为什么兼容？**
A：行锁是细粒度的，表级操作（`LOCK TABLES`、`ALTER TABLE` 或某些需要表锁的场景）需要知道表里有没有行锁；没有意向锁就得逐行检查。事务给行加 S 前先加 IS、加 X 前先加 IX，表级 X 只需检查表上的意向标记。IS 与 IX、IX 与 IX 兼容，是因为它们只表示「申请者打算在行上加锁」，真正的冲突在行级解决；两个不同行的事务都能拿 IX，不互相阻塞。

**Q：Record Lock、Gap Lock、Next-Key Lock、Insert Intention Lock 有什么区别？**
A：Record 只锁一条已存在索引记录；Gap 只锁两记录之间的开区间，用来阻止插入；Next-Key 是「记录 + 前面的间隙」，即左开右闭 `(prev, cur]`，是 RR 下扫描加锁的默认单位；Insert Intention 是插入时申请的特殊间隙锁，多个插入意向锁在「不同键」时彼此兼容，但它与已持有的 Gap Lock 冲突，所以会被堵住。RC 下基本不用 Gap Lock（除唯一键/外键检查），RR 下大量使用。

**Q：主键等值查询 `id = 10` 和 `id = 12`（表中只有 5、10、15、20）分别锁什么？普通二级索引 `c = 10` 呢？**
A：`id = 10` 命中唯一索引 → 退化为 Record Lock `[10]`，不阻塞 `(5,10)` 或 `(10,15)` 的插入；`id = 12` 未命中 → 退化为 Gap Lock `(10,15)`，会阻塞插入 12（以及任何落在该间隙的新键），但不锁 10 和 15 本身；普通二级索引 `c = 10` 命中后必须向右扫到第一个不满足条件的值（如 15），锁 `(5,10]` + `Gap(10,15)`，同时回表锁 `PK[10]`，这样才防得住别人插入新的 `c=10` 记录。若带 `LIMIT 1` 且业务保证最多一条，则命中后即停，不再锁右侧间隙。

**Q：为什么 RR 下查不存在的行会挡住别人的插入？是什么锁？**
A：未命中的唯一索引等值查询会锁住目标位置所在的间隙（Gap Lock），例如 `id=12` 锁 `(10,15)`。插入时需要在同一间隙申请插入意向锁，而插入意向锁与 Gap Lock 冲突，于是被阻塞。这也是「先 `SELECT ... FOR UPDATE` 查不存在再 `INSERT`」并发时容易死锁的原因：双方都持有兼容的 Gap Lock，然后各自申请插入意向锁，互相等待。

**Q：`SELECT ... FOR UPDATE`、`LOCK IN SHARE MODE`、普通 `SELECT` 有什么区别？**
A：普通 `SELECT` 是快照读，走 MVCC，不加锁；`FOR UPDATE` 是当前读，读最新已提交版本并加排他锁（X），阻塞其他当前读和修改；`LOCK IN SHARE MODE`（8.0 语法 `FOR SHARE`）也是当前读但加共享锁（S），多个共享锁可共存，但会阻塞 X 锁。前两者都走「当前读 + 索引加锁范围」的规则，区别只在 S/X 与兼容性。

**Q：死锁怎么排查？`ERROR 1213` 和 `ERROR 1205` 有什么区别？**
A：`1213` 是死锁（等待图成环），InnoDB 主动检测并回滚牺牲品；`1205` 是锁等待超时（`innodb_lock_wait_timeout`），通常是无环但持锁者太久不提交。排查：① 应用日志/错误日志找报错时间点；② `SHOW ENGINE INNODB STATUS` 的 `LATEST DETECTED DEADLOCK` 看双方 SQL、持有与等待的锁；③ `performance_schema.data_locks`/`data_lock_waits` 或 `sys.innodb_lock_waits` 看当前等待链；④ `information_schema.innodb_trx` 找长事务；⑤ 开着 `innodb_print_all_deadlocks=ON` 把全部死锁打到错误日志。修复通常是统一加锁顺序、补索引缩小锁范围、拆短事务、改 `INSERT ... ON DUPLICATE KEY UPDATE`，而不是简单加重试（重试必须幂等）。

**Q：死锁能完全避免吗？怎么预防？**
A：不能 100% 避免，但能大幅降低：① 多行/多表更新按固定顺序（如主键升序）加锁，破坏循环等待；② 避免 RR 下对不存在行先 `FOR UPDATE` 再 `INSERT`，用唯一约束 + `ON DUPLICATE KEY UPDATE` 或 `INSERT IGNORE`；③ 缩小事务与锁范围（走索引、`LIMIT`、只锁必要行）；④ 降低隔离级别到 RC 消除常规 Gap Lock（确认 Binlog 为 ROW）；⑤ 热点行分桶/队列串行化；⑥ 事务内不做 RPC、慢查询。预防的本质是减少「多个事务以不同顺序争抢多把锁」的场景。

**Q：MDL 是什么？为什么 `ALTER TABLE` 会把线上查询堵死？**
A：MDL（Metadata Lock）是 Server 层的元数据锁。普通 DML 自动加 MDL 读锁、DDL 加 MDL 写锁；读锁之间兼容，写锁与读锁互斥，且写锁请求会阻塞后续新来的读锁（防止 DDL 永远拿不到锁）。如果 `ALTER TABLE` 前面有一个长查询/未提交事务持有 MDL 读锁，`ALTER` 会等待；此时它已进入写锁等待队列，后面所有新查询的 MDL 读锁都会排在它后面，整张表的访问就堵死了。排查：`performance_schema.metadata_locks` 看谁持有/等待 MDL，`information_schema.innodb_trx` 找长事务；处理：kill 长查询让 DDL 拿到锁，或取消 DDL 改低峰执行；DDL 用 `pt-online-schema-change`/`gh-ost` 或 `ALGORITHM=INPLACE` 要评估 MDL 等待。

**Q：乐观锁和悲观锁怎么选？乐观锁的 ABA 怎么防？**
A：读多写少、冲突概率低、持锁期间可能跨网络或用户思考 → 乐观锁/CAS（版本号）；冲突频繁、临界区极短、强一致要求 → 悲观锁（`FOR UPDATE`）或数据库原子条件更新。乐观锁用单调递增 `version`（而不是比较旧业务值）能避免 ABA：库存 10→9→10 时，旧读到的 10 会把 CAS 误判为「没人改过」，版本号就能识别中间发生过修改。高竞争下 CAS 重试风暴严重时，应改悲观锁、队列串行化或分桶，而不是继续加重试。

**一句话记住**

- 行锁加在索引记录上，`WHERE` 没索引 = 全表记录 + 间隙一起锁；意向锁是表级「哨兵」，IS/IX 彼此兼容只挡表级 S/X；先 `EXPLAIN` 再更新。
- Record 锁记录，Gap 锁间隙，Next-Key 锁「记录 + 前间隙」；Gap 之间兼容，插入意向锁与 Gap 冲突。
- 主键等值命中 → 记录锁；未命中 → 间隙锁；普通二级索引命中 → 右扫多锁一个间隙并回表。
- 死锁 = 等待图成环；读 `LATEST DETECTED DEADLOCK` 的「持有/等待」四行，修锁顺序与索引，重试要幂等。
- 热点行先分桶/队列，DDL 防 MDL 雪崩，事务里不调 RPC。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| `UPDATE t SET x=1 WHERE unindexed_col='a'` 把整张表所有写操作全部卡死 | 未命中索引触发全表扫描，InnoDB 在 `RR` 下给全表每条记录及间隙全部加上 Next-Key Lock | 立即为 `WHERE` 列补索引；生产更新前先用 `EXPLAIN` 确认不会走 `type=ALL` |
| 先 `SELECT ... FOR UPDATE` 查不存在订单再 `INSERT` 频繁报 `Deadlock` | 多个事务同时拿到兼容的 Gap Lock，随后申请 Insert Intention Lock 互锁 | 改为直接 `INSERT` 配合唯一索引冲突处理，或用 `ON DUPLICATE KEY UPDATE`；评估使用 `RC` |
| `performance_schema.data_locks` 发现 `DELETE` 一条不存在范围竟锁住了 `supremum` | `Next-Key Lock` 向右扫描遇不到更小匹配值时锁住 `(max_key, +∞)` | 避免开放边界范围当前读；精确用主键等值定位 |
| 秒杀高并发下 MySQL CPU 100% 但 QPS 极低 | 大量线程同时争抢同一行引发 Wait-For Graph 平方级死锁检测风暴 | 拆分子库存槽位（分桶减扣），或前置 Redis Lua/队列削峰 |
| 悲观锁事务里嵌了调用第三方支付 HTTP 接口 | Strict 2PL 直到提交才放锁，网络超时直接拖爆数据库连接池 | 把外部 RPC 移出数据库事务，改用状态机（`PENDING -> PAID`）与幂等回调 |
| `ALTER TABLE` 执行后所有查询都卡住，`SHOW PROCESSLIST` 大量 `Waiting for table metadata lock` | MDL 写锁在排队，后续 MDL 读锁全部被挡 | 查 `performance_schema.metadata_locks` 找持锁长查询，必要时 kill；DDL 放低峰或走在线 DDL 工具；给 DDL 设 `lock_wait_timeout` |
| 加了 `version` 乐观锁仍然超卖 | `UPDATE` 只校验 `version` 没校验库存，或业务条件（如「剩余名额 >= 1」）没放进同一条件；也可能先查后算再更新，中途被改 | 把业务条件与版本校验写进同一条 `UPDATE ... WHERE version=? AND stock>=?`；检查影响行数；高冲突时换悲观锁/分桶 |
| 死锁重试后出现重复扣款/重复入库 | 应用自动重试整个事务，但没做幂等（重试时前一次其实已提交） | 用业务唯一键/去重表/幂等号；重试前先查状态；区分「确定失败」与「未知结果」 |
| 热点行更新在 RC 下也死锁 | RC 去掉了常规 Gap Lock，但唯一键/外键冲突检查、`FOR UPDATE` 锁记录、事务内多行更新顺序仍可成环 | 仍要统一加锁顺序、拆短事务；用 `data_locks`/死锁日志确认是哪类锁，而不是假设 RC 免疫死锁 |

### 排错命令与定位步骤

1. **先看当前谁在等谁（MySQL 8.0）**

   ```sql
   -- sys 库视图最省事（MySQL 8.0 默认安装 sys schema）
   SELECT wait_age, waiting_pid, waiting_query, blocking_pid, blocking_query
   FROM sys.innodb_lock_waits\G

   -- 没装 sys 或想自己关联时：data_lock_waits + innodb_trx
   SELECT w.REQUESTING_ENGINE_TRANSACTION_ID AS waiting_trx,
          rt.trx_mysql_thread_id AS waiting_thread,
          LEFT(rt.trx_query, 60) AS waiting_query,
          w.BLOCKING_ENGINE_TRANSACTION_ID AS blocking_trx,
          bt.trx_mysql_thread_id AS blocking_thread,
          LEFT(bt.trx_query, 60) AS blocking_query
   FROM performance_schema.data_lock_waits w
   JOIN information_schema.innodb_trx rt ON rt.trx_id = w.REQUESTING_ENGINE_TRANSACTION_ID
   JOIN information_schema.innodb_trx bt ON bt.trx_id = w.BLOCKING_ENGINE_TRANSACTION_ID;
   ```

   预期：`waiting_query` 是当前被卡的 SQL，`blocking_query` 是持有锁不放的 SQL；若无输出说明此刻没有锁等待。找到 `blocking_thread` 后结合第 2 步看它拿到了什么锁；确认是长事务/卡死会话再 `KILL <thread_id>`，不要上来就杀等待者。

   如果团队用 PostgreSQL，对应查询是（`pg_blocking_pids` 返回阻塞它的 pid 数组；PG 没有 InnoDB 的 Gap Lock，锁语义不同，但「找阻塞链 → 找长事务 → 看 SQL」的路径一致）：

   ```sql
   -- 谁被谁阻塞
   SELECT pid, pg_blocking_pids(pid) AS blockers, state, wait_event_type,
          LEFT(query, 80) AS query_tail, now() - xact_start AS xact_age
   FROM pg_stat_activity
   WHERE cardinality(pg_blocking_pids(pid)) > 0;

   -- 未授予的锁
   SELECT locktype, relation::regclass, mode, granted, pid
   FROM pg_locks WHERE NOT granted ORDER BY pid;
   ```

2. **看某张表上到底有哪些锁、哪些在等待**

   ```sql
   -- 重点看 LOCK_TYPE / LOCK_MODE / LOCK_STATUS / LOCK_DATA
   SELECT ENGINE_TRANSACTION_ID, OBJECT_NAME, INDEX_NAME, LOCK_TYPE, LOCK_MODE,
          LOCK_STATUS, LOCK_DATA
   FROM performance_schema.data_locks
   WHERE OBJECT_NAME = 'orders'
   ORDER BY LOCK_STATUS DESC, INDEX_NAME;

   -- 同时看相关事务的状态与持锁行数，找“长事务”
   SELECT trx_id, trx_state, trx_started,
          TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS age_sec,
          trx_rows_locked, trx_rows_modified, trx_mysql_thread_id
   FROM information_schema.innodb_trx
   ORDER BY trx_started
   LIMIT 10;
   ```

   预期：`LOCK_STATUS=WAITING` 的行是等待中的锁；`LOCK_MODE` 里 `X,GAP`、`X,REC_NOT_GAP`、`X`、`INSERT_INTENTION` 对应不同锁类型；`LOCK_DATA` 是索引值或 `supremum pseudo-record`。`trx_rows_locked` 很大且 `age_sec` 高，说明该事务锁范围过广或迟迟不提交。

3. **拿死锁现场：最近一次看 `SHOW ENGINE INNODB STATUS`，全部看错误日志**

   ```sql
   -- 最近一次死锁的两个事务、SQL、持有与等待的锁
   SHOW ENGINE INNODB STATUS\G
   -- 把此后每次死锁都写入错误日志（动态全局变量，重启失效；按需长期配置）
   SET GLOBAL innodb_print_all_deadlocks = ON;
   ```

   ```bash
   # 错误日志路径因系统/镜像而异，常见 /var/log/mysql/error.log
   grep -A 60 "LATEST DETECTED DEADLOCK" /var/log/mysql/error.log | tail -n 80
   # 若开了 innodb_print_all_deadlocks，每次死锁都会以 "Deadlock" 段落写入
   grep -n "TRANSACTION.*ACTIVE\|WE ROLL BACK" /var/log/mysql/error.log | tail -n 20
   ```

   预期：找到两个 `TRANSACTION` 段落、`HOLDS THE LOCK(S)`、`WAITING FOR THIS LOCK TO BE GRANTED` 以及最后的 `WE ROLL BACK TRANSACTION`。把两边 SQL 拿出来对照业务代码：是更新顺序不一致、范围扫描过大，还是「先查不存在再插入」。

4. **确认是不是索引/执行计划问题**

   ```sql
   EXPLAIN SELECT * FROM orders WHERE user_id = 100 FOR UPDATE;
   -- 预期 key 不为 NULL、type 不是 ALL；若 type=ALL 或 key=NULL，说明会扫全表并锁大量记录/间隙
   SHOW WARNINGS;
   -- 看优化器是否把 FOR UPDATE 传给了索引条件；必要时用 FORCE INDEX 验证假设
   EXPLAIN SELECT * FROM orders FORCE INDEX (idx_user) WHERE user_id = 100 FOR UPDATE;
   ```

   生产上「锁表」类事故的第一嫌疑永远是执行计划退化为全表扫描：统计信息过期、隐式类型转换（字符串列传数字）、函数包住索引列（`WHERE DATE(created_at)=...`）、`OR`/前导模糊 `LIKE` 等。先在从库/测试库用同样数据分布 `EXPLAIN`，不要线上直接试。

5. **定位 MDL 与 DDL 阻塞**

   ```sql
   -- 谁持有/等待元数据锁（需 wait/lock/metadata/sql/mdl instrument 开启）
   SELECT OBJECT_TYPE, OBJECT_SCHEMA, OBJECT_NAME, LOCK_TYPE, LOCK_DURATION,
          LOCK_STATUS, OWNER_THREAD_ID
   FROM performance_schema.metadata_locks
   WHERE OBJECT_NAME IN ('orders')
   ORDER BY LOCK_STATUS DESC;

   -- 配合 processlist 找持有 MDL 读锁的长查询/未提交事务
   SELECT id, user, host, db, command, time, state, LEFT(info, 80) AS info_tail
   FROM information_schema.processlist
   WHERE command <> 'Sleep'
   ORDER BY time DESC
   LIMIT 10;
   ```

   预期：看到 `LOCK_STATUS=WAITING` 的 `SHARED_UPGRADABLE` 或 `EXCLUSIVE`（DDL），以及持有 `SHARED_READ` 的长查询；`OWNER_THREAD_ID` 能对应到 `processlist` 的 `id`（注意 thread id 与 processlist id 的映射：MySQL 8.0 `performance_schema.threads` 可查 `THREAD_ID → PROCESSLIST_ID`）。处理：先 `KILL` 长查询释放 MDL，或取消/重试 DDL；别用 `KILL` 去杀正在等的 DDL 之外随便操作，避免二次雪崩。

### 工程实践建议

- **所有写路径先过索引这一关**：`UPDATE`/`DELETE`/`SELECT ... FOR UPDATE` 上线前必须 `EXPLAIN`；`WHERE` 列建合适索引；禁止在索引列上套函数/隐式转换。批量更新按主键区间分批，降低单事务锁范围。
- **统一加锁顺序**：涉及多行/多表时按主键或业务 ID 升序加锁；转账场景先锁 `min(from,to)` 再锁 `max`；用代码规范/评审固化，而不是靠某个人记得。
- **事务短、锁外做慢事**：事务内不做 HTTP/RPC、文件 IO、长计算、`sleep`；能先查后改的用原子 SQL，必须锁的尽量只锁判断依据与目标行；给事务和查询设超时。
- **先查后插改习惯**：唯一冲突用 `INSERT ... ON DUPLICATE KEY UPDATE`、`INSERT IGNORE` 或捕获唯一键异常；RR 下避免对不存在行 `SELECT ... FOR UPDATE`；如果业务确实依赖 RR 的「事务内稳定快照」，不要盲目切 RC，先评估 Binlog 格式与业务语义。
- **热点行分层治理**：单行热点用分桶/合并/队列/缓存前置；数据库只做最终确定扣减；不要靠加大连接池或盲目重试。
- **DDL 与在线变更**：低峰执行；用 `pt-online-schema-change`/`gh-ost` 或 MySQL 8.0 的 `ALGORITHM=INPLACE`（仍需评估 MDL 等待）；给 DDL 设置合理的 `lock_wait_timeout`，失败就退避重试；上线前检查长事务与 `metadata_locks`。
- **监控与演练**：监控 `Innodb_row_lock_waits`、`Innodb_row_lock_time_avg`/`max`、`Threads_running`、`performance_schema.data_lock_waits` 等待数、`sys.innodb_lock_waits` 最长等待、死锁日志计数；在测试环境做死锁演练，确认重试幂等。

## 实战小任务：30 分钟写一个迷你行锁管理器，复现死锁并用锁序修复

**目标**：把「两笔交叉转账为什么死锁、按主键排序为什么就不死锁」用 70 行 Python 跑出来，不依赖 MySQL。你会实现一个极简行锁管理器：锁只能被一个事务持有，拿不到就登记等待；每次等待后构建 Wait-For Graph，用三色 DFS 找环；一旦成环就选一个牺牲品回滚。最后对比「交叉加锁」和「按 A→B 顺序加锁」两种事务计划。

**步骤**

1. 新建 `mini_lock.py`，粘贴下面的代码。`LockManager.acquire()` 返回 `True` 表示拿到锁，`False` 表示登记等待；`wait_for_graph()` 把「谁等谁」转成有向图；`find_deadlock_cycle()` 复用了本章的 DFS。
2. 运行 `python mini_lock.py`。第一段是交叉顺序（T1 先 A 后 B，T2 先 B 后 A），第二段是都按 A→B 顺序。
3. 对照输出解释：轮 2 中 T1 等 B、T2 等 A，为什么形成 `T1 -> T2 -> T1`；为什么回滚 T1 后 T2 能在轮 3 完成；以及为什么第二段里 T2 只是「等 A」，等待图没有环。
4. 把 `plans` 里的 `["A", "B"]` 改成三个资源 `["A", "B", "C"]`，让 T1 按 A→B→C、T2 按 C→B→A 访问，观察是否仍能检测到环（应该会，且环可能包含中间资源）。

```python
from typing import Dict, List, Optional


def find_deadlock_cycle(wait_for: Dict[str, List[str]]) -> Optional[List[str]]:
    """三色 DFS 找环：边 u -> v 表示 u 正在等待 v 释放锁。"""
    color: Dict[str, int] = {}
    stack: List[str] = []

    def dfs(u: str) -> Optional[List[str]]:
        color[u] = 1
        stack.append(u)
        for v in wait_for.get(u, []):
            state = color.get(v, 0)
            if state == 1:
                return stack[stack.index(v):] + [v]
            if state == 0:
                cycle = dfs(v)
                if cycle is not None:
                    return cycle
        stack.pop()
        color[u] = 2
        return None

    for tx in sorted(wait_for):
        if color.get(tx, 0) == 0:
            cycle = dfs(tx)
            if cycle is not None:
                return cycle
    return None


class LockManager:
    """极简行锁管理器：一把锁只能被一个事务持有，拿不到就登记等待。"""

    def __init__(self) -> None:
        self.holder: Dict[str, str] = {}   # 锁 key -> 持有它的事务
        self.waiting: Dict[str, str] = {}  # 事务 -> 它正在等的锁 key

    def acquire(self, tx: str, key: str) -> bool:
        owner = self.holder.get(key)
        if owner is None or owner == tx:
            self.holder[key] = tx
            self.waiting.pop(tx, None)
            return True
        self.waiting[tx] = key
        return False

    def wait_for_graph(self) -> Dict[str, List[str]]:
        """按等待关系构造 Wait-For Graph：等待者 -> 持有者。"""
        graph: Dict[str, List[str]] = {}
        for tx, key in self.waiting.items():
            owner = self.holder.get(key)
            if owner and owner != tx:
                graph.setdefault(tx, []).append(owner)
        return graph

    def release(self, tx: str) -> None:
        for key in [k for k, v in self.holder.items() if v == tx]:
            del self.holder[key]
        self.waiting.pop(tx, None)


def run_transfer(ordered: bool) -> None:
    """模拟两笔转账：T1 改 A->B，T2 改 B->A；ordered=True 时都按 A->B 顺序加锁。"""
    lm = LockManager()
    plans = {"T1": ["A", "B"], "T2": ["A", "B"] if ordered else ["B", "A"]}
    pos = {"T1": 0, "T2": 0}
    finished: set = set()
    title = "按主键顺序加锁（A 再 B）" if ordered else "交叉顺序加锁（T1: A->B, T2: B->A）"
    print(f"\n=== {title} ===")

    for round_no in range(1, 8):
        for tx in ["T1", "T2"]:
            if tx in finished or pos[tx] >= len(plans[tx]):
                continue
            key = plans[tx][pos[tx]]
            if lm.acquire(tx, key):
                pos[tx] += 1
                print(f"轮{round_no}: {tx} 拿到 {key}")
                if pos[tx] == len(plans[tx]):
                    print(f"轮{round_no}: {tx} 提交，释放 {plans[tx]}")
                    lm.release(tx)
                    finished.add(tx)
            else:
                print(f"轮{round_no}: {tx} 等 {key}（被 {lm.holder[key]} 持有）")
                cycle = find_deadlock_cycle(lm.wait_for_graph())
                if cycle:
                    victim = cycle[0]
                    print(f"轮{round_no}: 检测到死锁环 {' -> '.join(cycle)}，回滚牺牲品 {victim}")
                    lm.release(victim)
                    finished.add(victim)
        if len(finished) == 2:
            break
    print(f"结束：持有关系 {lm.holder}，等待关系 {lm.waiting}")


if __name__ == "__main__":
    run_transfer(ordered=False)
    run_transfer(ordered=True)
```

预期输出：

```text
=== 交叉顺序加锁（T1: A->B, T2: B->A） ===

轮1: T1 拿到 A
轮1: T2 拿到 B
轮2: T1 等 B（被 T2 持有）
轮2: T2 等 A（被 T1 持有）
轮2: 检测到死锁环 T1 -> T2 -> T1，回滚牺牲品 T1
轮3: T2 拿到 A
轮3: T2 提交，释放 ['B', 'A']
结束：持有关系 {}，等待关系 {}

=== 按主键顺序加锁（A 再 B） ===

轮1: T1 拿到 A
轮1: T2 等 A（被 T1 持有）
轮2: T1 拿到 B
轮2: T1 提交，释放 ['A', 'B']
轮2: T2 拿到 A
轮3: T2 拿到 B
轮3: T2 提交，释放 ['A', 'B']
结束：持有关系 {}，等待关系 {}
```

**验收标准**

- 交叉顺序场景中，输出必须出现 `检测到死锁环 T1 -> T2 -> T1`，且最终 T2 提交、T1 被回滚；按序场景中不能出现「死锁」字样，两事务都提交。
- 你能不看代码口述 `wait_for_graph()` 如何从 `waiting` 与 `holder` 构造边：`T1` 等 `B`、`B` 被 `T2` 持有 → 边 `T1→T2`。
- 能解释为什么 `find_deadlock_cycle()` 的 `color` 三色标记能在有环时返回环上的完整路径，而不是只返回一个布尔值。
- 能把这套模型对应回 MySQL：`holder` ≈ 行锁持有者，`waiting` ≈ `data_lock_waits`，`回滚牺牲品` ≈ `WE ROLL BACK TRANSACTION`，`plans` 的顺序 ≈ 业务代码里的更新顺序。

**可选扩展**

- 给 `LockManager` 加 `innodb_deadlock_detect=False` 模式：检测关闭时不死锁回滚，改为等 3 轮后超时失败，模拟 `innodb_lock_wait_timeout`。
- 加「多把锁一次申请」的原子性：要么全拿到，要么全部释放后重试，对比是否还会死锁。
- 用 `threading.Thread` 与 `Condition`/`Lock` 实现真正的并发版本：两个线程按不同顺序加锁，观察操作系统调度下死锁是否稳定出现；再用 `sorted(keys)` 统一顺序消除它。
- 把 `find_deadlock_cycle` 的牺牲品策略从「环上第一个」改成「已修改行数最少」，在事务结构里加 `rows_modified` 字段，观察回滚结果差异。

## 本章小结

- **锁加在索引记录上**：`WHERE` 没走索引会导致全表记录与间隙都被锁；写操作上线前先 `EXPLAIN`，补索引比调隔离级别更根本。
- **意向锁是表级哨兵**：IS/IX 只表示「要在行上加锁」，彼此兼容，只与表级 S/X 冲突；它的价值是让锁表检查 O(1)。
- **四种行锁的分工**：Record 锁记录；Gap 锁间隙、阻止插入；Next-Key = 记录 + 前间隙（左开右闭），是 RR 扫描加锁的基本单位；插入意向锁之间兼容，但与 Gap 冲突——这就是「间隙锁互不打架、专门挡插入」以及插入死锁的来源。
- **三类典型范围**：唯一索引等值命中退化为记录锁；未命中退化为间隙锁；普通二级索引命中要向右多扫一个间隙并回表锁主键；范围扫描要小心 `supremum`。
- **死锁的通用解法**：读 `LATEST DETECTED DEADLOCK` 的「持有/等待」四行与双方 SQL；按固定顺序加锁、缩小锁范围、拆短事务、改 `INSERT ... ON DUPLICATE KEY UPDATE`；重试必须幂等；`1213` 是环，`1205` 多是长事务。
- **排查入口**：`performance_schema.data_locks` / `data_lock_waits` / `sys.innodb_lock_waits` 看当前锁与等待，`SHOW ENGINE INNODB STATUS` + `innodb_print_all_deadlocks` 看死锁历史，`information_schema.innodb_trx` 找长事务，`metadata_locks` 查 MDL 雪崩，`EXPLAIN` 确认索引。

## 动手练习与思考题

1. **加锁范围精准手推**：设表 `t(id INT PRIMARY KEY, k INT, KEY idx_k(k))`（MySQL 8.0，RR 级别）现有记录 `(1, 1), (5, 5), (10, 10), (15, 15)`。请分别写出下面两条语句在 `idx_k` 与 `PRIMARY` 上的加锁类型和精确区间：
   - (a) `SELECT * FROM t WHERE k = 5 FOR UPDATE;`
   - (b) `SELECT * FROM t WHERE id = 8 FOR UPDATE;`

<details>
<summary>参考答案与解题思路</summary>

- **(a) 普通二级索引等值命中**：
  - 在 `idx_k` 上：基本单位 Next-Key Lock 锁住 **`(1, 5]`**；因 `k` 是非唯一索引，继续向右查到 `k = 10`（不满足等值条件），最后一个 Next-Key Lock 退化为 Gap Lock **`(5, 10)`**。合计锁住 **`(1, 10)`** 间隙（且含记录 `k=5`）。
  - 在 `PRIMARY` 上：对命中的 `id = 5` 加 **Record Lock `[5]`**。
- **(b) 唯一/主键索引等值未命中**：
  - 查 `id = 8` 未命中，找到第一个大于 `8` 的记录 `10`，Next-Key Lock `(5, 10]` 退化为 **Gap Lock `(5, 10)`**，不锁记录 `5` 和 `10` 本身。因此另一个事务此时 `UPDATE t SET k=99 WHERE id=10` 不会被阻塞，但 `INSERT INTO t VALUES (7, 7)` 会被阻塞！

</details>

2. **为什么 Gap Lock 要设计成彼此兼容？** 如果把 Gap Lock 改成与 X Record Lock 一样“互斥”，会出现什么问题？

<details>
<summary>参考答案与解题思路</summary>

Gap Lock 唯一存在的使命是**阻止其他事务在间隙内插入新记录（防幻读）**，两个事务同时“宣称不许别人在 `(5, 10)` 插入”本身没有任何数据冲突——因为间隙里根本没有数据行会被读改！如果 Gap Lock 互斥，两个完全合法的只读 `SELECT ... WHERE id BETWEEN 6 AND 9 FOR SHARE` 就会互相阻塞，或者并发查两个不同不存在键（如 `id=7` 与 `id=8`）就会串行化，大幅摧毁吞吐。（尽管如此，兼容性恰恰使得双方都拿锁后再插入会触发死锁，这就是并发控制里吞吐与死锁概率的经典权衡。）

</details>

3. **死锁判定**：用本章的 Wait-For Graph DFS 思路判断，若有依赖边 `T1→T2, T2→T3, T3→T4, T4→T2, T5→T1`，图中是否存在死锁？谁在环里、谁只是被无辜牵连阻塞？

<details>
<summary>参考答案与解题思路</summary>

**存在死锁！** 环路为 **`T2 → T3 → T4 → T2`**。`T2, T3, T4` 处于死锁环内，数据库必须从中选一个回滚；而 **`T1` 和 `T5` 不在环里**，它们只是正常等待环释放锁（无辜牵连者），一旦环中牺牲品被回滚释放锁，`T1` 与 `T5` 就会自然继续执行。

</details>

4. **热点行与锁序综合作战**：某秒杀接口对 `stock(id=1, remain=100)` 做「`SELECT remain` 判断后再 `UPDATE remain=remain-1`」，峰值 5000 QPS 集中在同一行，监控显示 MySQL CPU 打满、死锁检测开销高、响应 P99 飙升。请给出至少三档改造方案，并说明各自代价与适用边界。

<details>
<summary>参考答案与解题思路</summary>

- **方案一：单条原子 SQL + 唯一索引**：`UPDATE stock SET remain = remain - 1 WHERE id = 1 AND remain > 0`，用影响行数判断是否成功。消除「先查后改」的丢失更新与写偏斜，把竞争收敛到一行记录锁；但 5000 QPS 仍抢同一行，锁等待与死锁检测队列依然很长，适合 QPS 中等（几百到一两千）的场景。
- **方案二：库存分桶**：把 100 拆成 `M` 个槽位（如 10 个槽、每槽 10），请求按 `hash(user_id + 时间片) % M` 选槽，执行 `UPDATE stock_bucket SET remain = remain - 1 WHERE bucket = ? AND remain > 0`。竞争从 `N` 降到约 `N/M`，死锁检测总代价从约 `N²` 降到约 `N²/M`；代价是「总库存」需要跨槽汇总，某槽空了要换槽重试，扣减与回滚逻辑更复杂，超卖要配合 Redis/预扣或对账兜底。
- **方案三：Redis 预扣 + 队列/异步落库**：Redis Lua 原子扣减（或分段 token）做前置闸门，成功请求进 MQ 串行/按用户分片落库，数据库只处理通过闸门的少量请求。吞吐最高、数据库压力最小；代价是引入最终一致与补偿（Redis 扣了但落库失败要回滚、Redis 故障要降级），需要幂等与对账，适合大促秒杀。
- **配套**：把 `innodb_deadlock_detect` 保留开启但评估热点下是否调整；监控 `data_lock_waits` 等待链与 `Innodb_row_lock_time_avg`；统一加锁顺序；重试必须幂等（业务单号/用户维度）。典型生产是「Redis 预扣 + 分桶库存 + 原子 SQL 落库」组合，而不是单点押注某一种。

</details>
