---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 7
series_title: 数据库
tags: [数据库, 锁机制, Next-Key Lock, 死锁检测]
title: 数据库 07 · 锁机制、间隙锁、临键锁与死锁检测
summary: 拆解共享/排他/意向锁兼容矩阵，手推唯一与非唯一索引上 Record/Gap/Next-Key 精确加锁范围，解析插入意向锁、Wait-For Graph 死锁检测与死锁日志逐行阅读实战。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 解释意向锁（IS/IX）的工程必要性，默写 S/X/IS/IX 4×4 兼容矩阵；
- 准确区分 Record Lock、Gap Lock、Next-Key Lock（左开右闭）与 Insert Intention Lock（插入意向锁），并说清为什么间隙锁之间彼此兼容却会阻塞插入意向锁；
- 掌握 MySQL 8.0 `REPEATABLE READ` 下**精确加锁范围手推方法**（区分唯一索引等值命中/未命中、普通二级索引等值与范围查询）；
- 辨析快照读与当前读、两阶段封锁协议（2PL）、悲观锁与乐观锁（CAS + 版本号）；
- 手写 Wait-For Graph 有向图环检测死锁，并能逐行读懂 `SHOW ENGINE INNODB STATUS` 的 `LATEST DETECTED DEADLOCK` 日志。

前置知识：已掌握《数据库 03》聚簇与二级索引结构和《数据库 06》MVCC 快照读概念。

## 锁粒度、兼容矩阵与意向锁（IS / IX）

锁按保护粒度可分为全局锁、表级锁、页锁与**行级锁（Row Lock）**。InnoDB 的行锁加在**索引记录**上而非抽象物理行上——因此一旦 `WHERE` 条件没命中任何索引导致全表扫描，InnoDB 会锁住聚簇索引上的**全部记录及间隙**（效果等同锁全表！）。

最基本的两种读写锁是 **S 锁（Shared Lock，共享/读锁）**和 **X 锁（Exclusive Lock，排他/写锁）**。现在考虑一个经典工程问题：事务 T1 刚对表 `t` 中 `id = 50000` 加了一把行级 X 锁；此时事务 T2 想执行 `LOCK TABLES t WRITE` 或 `ALTER TABLE` 申请表级 X 锁。如果存储引擎没有额外机制，T2 就必须**逐行扫描表里的 1000 万行**确认有没有任何一行被加过锁！

**意向锁（Intention Lock，表级锁）**就是为此诞生的“哨兵标志”：任何事务在给某行加 S 锁前，InnoDB 自动先在表上加 **IS 锁**；加 X 锁前，自动先在表上加 **IX 锁**。之后申请表级锁只需 $O(1)$ 检查表头标记即可！

| 已有锁 \ 请求锁 | IS（意向共享） | IX（意向排他） | S（表共享） | X（表排他） |
| :--- | :--- | :--- | :--- | :--- |
| **IS** | 兼容 ✓ | 兼容 ✓ | 兼容 ✓ | 冲突 ✗ |
| **IX** | 兼容 ✓ | 兼容 ✓ | 冲突 ✗ | 冲突 ✗ |
| **S** | 兼容 ✓ | 冲突 ✗ | 兼容 ✓ | 冲突 ✗ |
| **X** | 冲突 ✗ | 冲突 ✗ | 冲突 ✗ | 冲突 ✗ |

注意一个极易搞错的细节：**IS 与 IX、IX 与 IX 之间完全兼容！** 两个事务同时修改第 1 行和第 2 行，都会在表上持有 IX 锁，彼此绝不互斥——真正的互斥发生在行级记录锁层面。

## 快照读、当前读与 2PL 两阶段封锁

并非所有 SQL 都会触发行锁：

- **快照读（Snapshot Read）**：不带锁修饰的普通 `SELECT`，直接走 MVCC `ReadView`（无锁）。
- **当前读（Current Read）**：必须读取记录**最新已提交版本**并对目标加锁的操作，包括：
  - `SELECT ... FOR SHARE`（旧语法 `LOCK IN SHARE MODE`，加 S 锁）
  - `SELECT ... FOR UPDATE`（加 X 锁）
  - `UPDATE`、`DELETE`、`INSERT`（自动加 X 锁）

并发事务必须遵守**两阶段封锁协议（Two-Phase Locking, 2PL）**：**扩展阶段**只加锁不放锁；**收缩阶段**只放锁不加锁。InnoDB 实现的是更严格的 **Strict 2PL**——所有行锁统一保留到事务 `COMMIT` 或 `ROLLBACK` 结束的那一瞬间才释放！这直接告诫我们：**大事务中耗时最长的慢 SQL 或外部 HTTP RPC 绝对不能放在持锁事务内部！**

## 四种 InnoDB 行锁算法详解

为了在 `REPEATABLE READ` 隔离级别下让**当前读也能彻底防范幻读**，InnoDB 设计了四种行锁（假设索引中有记录 `5, 10, 15, 20`，外加页最小/最大边界 `(-∞, +∞)`）：

1. **Record Lock（记录锁）**：仅锁住索引中已存在的**某一条具体记录**本身（例如仅锁 `id = 10`）。在 `READ COMMITTED` 下几乎只使用记录锁。
2. **Gap Lock（间隙锁）**：仅锁住两条记录之间的**开区间 `(a, b)`**（不包含端点记录自身！例如 `(5, 10)`），唯一目标是**阻止其他事务往该间隙内 `INSERT` 新记录**。**Gap Lock 的核心特性：间隙锁之间彼此完全兼容！** T1 持有 `(5, 10)` 的 Gap Lock，T2 照样可以同时持有 `(5, 10)` 的 Gap Lock（即使标为 `X` 模式！）。
3. **Next-Key Lock（临键锁）**：**Record Lock + Gap Lock 的组合**，锁住**左开右闭区间 `(a, b]`**（例如 `(5, 10]` 表示既锁住间隙 `(5, 10)`，也锁住记录 `10` 本身）。它是 InnoDB `RR` 级别下扫描加锁的默认基本单位！
4. **Insert Intention Lock（插入意向锁）**：一种特殊的 Gap Lock。当事务执行 `INSERT` 发现目标位置落入另一个事务持有的 Gap Lock 内时，不会盲目覆写，而是**挂起并登记一把插入意向锁等待**。重点：**多个事务分别往同一间隙插入不同主键时，插入意向锁彼此兼容，互不阻塞；但它与已持有的 Gap Lock 冲突！**（这正是后文高频“插入意向锁死锁”的温床。）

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

## 死锁检测、Wait-For Graph 与日志逐行精读

当两个或多个事务各自持有对方等待的锁，就形成**死锁（Deadlock）**。InnoDB 处理死锁有两套机制：
1. **锁等待超时**（`innodb_lock_wait_timeout`，默认 50s）：太慢，仅作兜底。
2. **主动死锁检测**（`innodb_deadlock_detect = ON`，默认开启）：每次加锁等待时，遍历**等待图（Wait-For Graph, WFG）**做 DFS 找环，时间复杂度为 $O(|V| + |E|)$（其中 $|V|$ 为活跃事务数，$|E|$ 为等待边数）。一旦成环，立刻挑选**回滚代价较小（修改行数/Undo 日志最少）的事务**作为牺牲品回滚并抛出错误 `ERROR 1213 (40001): Deadlock found when trying to get lock`！在极端热点下若有 $N$ 个并发线程同时等待同一把行锁，每个新加入线程都要遍历一次图，总检测开销近似恶化为 $\sum_{k=1}^{N} O(k) = O(N^2)$。

InnoDB 的行锁本身并不是“每行开辟一个结构体对象”存内存——那样锁 1000 万行会直接 OOM。它采用 **锁哈希表 + 位图（Lock Bitmap）** 压缩结构：以 `(space_id, page_no)` 作为哈希键挂接 `lock_t` 节点，节点尾部附着一个 **Bitmap（每位对应页内记录的 `heap_no`！）**，因此同时锁住同一页上的 200 条记录，在内存里可能只占用 **1 个 `lock_t` 结构体加几十字节位图**！而表级 DDL/元数据改动则由 Server 层的 **MDL（Metadata Lock，元数据锁）** 保护：普通增删改查自动加 `MDL 读锁`，`ALTER TABLE` 申请 `MDL 写锁`；只要前面有一个未提交长查询占住 `MDL 读锁`，后面 `ALTER TABLE` 就会阻塞并**连带堵塞其后所有新到达的普通 `SELECT`**，这是生产环境造成整库雪崩的头号隐形杀手之一！

> [!TIP]
> **热点行秒杀场景**：如果 1000 个并发线程同时更新同一行库存，Wait-For Graph 每次检查都要扫描千级边，CPU 瞬间飙到 **100%**（$O(N^2)$ 探测风暴）。此时工程上有两种解法：把检测关闭改小超时时间，或者更优雅地把单行库存拆成多槽分段（或用中间件/队列串行化扣减）。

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

线上最常见的一类诡异死锁并非交叉更新两行，而是**两条 `INSERT` / `DELETE` 在同一个不存在的间隙上撞上了 Gap Lock + Insert Intention Lock**。以下是节选后的典型日志：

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| `UPDATE t SET x=1 WHERE unindexed_col='a'` 把整张表所有写操作全部卡死 | 未命中索引触发全表扫描，InnoDB 在 `RR` 下给全表每条记录及间隙全部加上 Next-Key Lock | 立即为 `WHERE` 列补索引；生产更新前先用 `EXPLAIN` 确认不会走 `type=ALL` |
| 先 `SELECT ... FOR UPDATE` 查不存在订单再 `INSERT` 频繁报 `Deadlock` | 多个事务同时拿到兼容的 Gap Lock，随后申请 Insert Intention Lock 互锁 | 改为直接 `INSERT` 配合唯一索引冲突处理，或用 `ON DUPLICATE KEY UPDATE`；评估使用 `RC` |
| `performance_schema.data_locks` 发现 `DELETE` 一条不存在范围竟锁住了 `supremum` | `Next-Key Lock` 向右扫描遇不到更小匹配值时锁住 `(max_key, +∞)` | 避免开放边界范围当前读；精确用主键等值定位 |
| 秒杀高并发下 MySQL CPU 100% 但 QPS 极低 | 大量线程同时争抢同一行引发 Wait-For Graph $O(N^2)$ 死锁检测风暴 | 拆分子库存槽位（分桶减扣），或前置 Redis Lua/队列削峰 |
| 悲观锁事务里嵌了调用第三方支付 HTTP 接口 | Strict 2PL 直到提交才放锁，网络超时直接拖爆数据库连接池 | 把外部 RPC 移出数据库事务，改用状态机（`PENDING -> PAID`）与幂等回调 |

## 本章小结

本章补全了单机并发控制的最后一块拼图：表级意向锁（IS/IX）以 $O(1)$ 代价化解了表锁与行锁的冲突检测；Record Lock、Gap Lock、Next-Key Lock（左开右闭）与 Insert Intention Lock 精密协同，在 `RR` 下同时锁住已有记录与间隙以防范幻读。记住“唯一索引命中退化为记录锁、未命中退化为间隙锁、间隙锁互兼容但挡插入意向锁”三条铁律，再结合 `performance_schema.data_locks` 与死锁日志，即可排查线上 95% 的锁等待事故。

至此，单机数据库内核（关系代数 → 页存储 → B+ 树 → 优化器 → WAL/ARIES → MVCC → 锁）已经全链路贯通！最后一章我们将视角抬升到**集群与多数据中心**：单机存不下、扛不住、挂了怎么办？深入主从复制、分片与一致性哈希、Snowflake ID、CAP/PACELC、分布式事务全景与 **Raft 共识算法**。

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
