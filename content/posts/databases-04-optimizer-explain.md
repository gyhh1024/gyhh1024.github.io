---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 4
series_title: 数据库
tags: [数据库, 查询优化器, EXPLAIN, JOIN]
title: 数据库 04 · 查询优化器 CBO、JOIN 算法与 EXPLAIN 精读
summary: 学完你能读懂 EXPLAIN 每一列、用 EXPLAIN ANALYZE 核对估算与实际行数、判断优化器为什么弃用索引，能手算 JOIN 代价并把一条慢查询从 1.8 秒改到毫秒级。
---

## 本章目标与前置知识

第 3 章解决了“索引怎么建、为什么生效”；这一章回答“数据库怎么决定用哪棵索引、先连哪张表、用哪种 JOIN”。这就是查询优化器：它把 SQL 改写成关系代数等价形式，再根据统计信息估算代价，最后选出它认为最便宜的计划。作为程序员，你不需要会写优化器，但必须会**读它给出的计划、判断它为什么选错、并知道怎么让它选对**。代价公式与 JOIN I/O 推导会保留，但默认折叠；主流程聚焦 `EXPLAIN`、慢查询改写的实战闭环。

完成本章学习后，你应该能够：

- 说出 SQL 从解析到执行器的五个阶段，并解释谓词下推、外连接转内连接、子查询展平等 RBO 改写为什么不会改变结果；
- 读懂 `EXPLAIN` 的 `type`、`key`、`key_len`、`rows`、`filtered`、`Extra`，判断索引是否真用上、是否回表、是否排序/临时表；
- 用 `EXPLAIN ANALYZE` 对比“估算行数 vs 实际行数”，定位统计信息过期或相关性假设失效；
- 解释直方图和扩展统计信息如何修正选择率，并会用 `ANALYZE TABLE`、MySQL 直方图、PostgreSQL `CREATE STATISTICS`；
- 比较 Simple NLJ、Index NLJ、BNL、Hash Join、Sort-Merge Join 的适用条件和 I/O 量级；
- 按“捕获 → EXPLAIN → 核对 → 改索引/改写 → 回归”的闭环处理慢查询，面试能讲清 CBO、JOIN 算法与 `EXPLAIN` 关键列。

前置知识：已掌握第 1 章关系代数与 SQL 逻辑执行顺序，以及第 3 章 B+ 树、聚簇/二级索引、回表与覆盖索引。`EXPLAIN ANALYZE` 示例适用于 MySQL 8.0.18+，跨引擎差异会单独标注。

## 程序员视角：这章用在哪

**最直接的场景是线上慢查询排查。** 接口 P99 突然升高，你打开慢日志，看到一条订单列表 SQL；把 `EXPLAIN` 贴出来，发现 `type=ALL`、`rows=118 万`、`Extra=Using filesort`。这时你要判断：是索引没建对、统计信息过期、`WHERE` 里包了函数，还是命中行数太多、优化器主动放弃索引？这一章给的是一套可重复的诊断顺序，而不是“看到 `ALL` 就加索引”的条件反射。

**第二类场景是 JOIN 与分页的性能。** 后端最常踩的坑包括：小表没当驱动表、被驱动表连接键没索引、`LEFT JOIN` 后把条件写进 `WHERE` 导致优化器无法重排、`IN` 子查询被反复执行、分页查询为了排序把几十万行全查出来。理解 Nested Loop、Hash Join、Sort-Merge Join 的代价，你就能预判：什么时候加连接键索引最有效，什么时候优化器该走 Hash Join，什么时候 `STRAIGHT_JOIN` 只是掩盖统计信息问题。

**第三类场景是数据平台与面试。** 这套“估算行数 → 选择算子 → 看实际执行”的思路可以迁移到 Spark、Presto/Trino、DuckDB 的执行计划阅读；面试里 CBO、直方图、选择率、四种 JOIN、`EXPLAIN` 列含义、`EXPLAIN` 与 `EXPLAIN ANALYZE` 的区别都是高频题。能说清“优化器为什么算错”比背“Hash Join 比 Nested Loop 快”更有区分度。

**可以先跳过什么？** 第一次读可以先跳过选择率公式推导、成本临界点算账、Grace Hash/Sort-Merge 的 I/O 公式；等你要做索引评审、定位“估算偏差 100 倍”或准备面试时再展开。下面这些点建议先掌握：

- 读计划：`type`、`key`、`key_len`、`rows`、`filtered`、`Extra` 六列；
- 诊断顺序：慢日志/`performance_schema` 定位 SQL → `EXPLAIN` 预判 → 从库 `EXPLAIN ANALYZE` 核对 → 改写 → 回归；
- 统计信息：`ANALYZE TABLE`、MySQL 直方图、PostgreSQL 多列统计；
- 改写手段：函数移出列、范围改写、覆盖索引、游标分页、必要的 `STRAIGHT_JOIN`；
- 面试：CBO 与 RBO、选择率与独立性假设、NLJ/BNL/Hash/Sort-Merge、`EXPLAIN` 关键列。

## 优化器全流程：从 RBO 逻辑重写到 CBO 代价决策

一条 SQL 提交给数据库后，在真正交由存储引擎执行前，会依次经过：

**Parser（语法解析为 AST）→ Resolver（校验表/列/权限并补全引用）→ 逻辑优化器 RBO（等价关系代数重写）→ 物理优化器 CBO（选择索引、连接顺序与 JOIN 算子）→ Executor（火山模型 `open/next/close` 执行器）**。

`EXPLAIN` 展示的是 CBO 选出的物理执行计划；`EXPLAIN ANALYZE` 则会把计划真正跑一遍，同时打印估算值和实际值。理解这两个工具的边界，是排错的第一步。

### 逻辑优化（RBO）：只做“结果不变”的改写

RBO 依赖“总是不差于原计划”的等价规则，常见四类：

1. **谓词下推（Predicate Pushdown）**：把外层过滤条件推进子查询或连接内部。例如 `SELECT * FROM (SELECT * FROM orders) t WHERE t.status = 1` 会改写成扫描 `orders` 时即过滤 `status = 1`，避免先物化整张临时表。
2. **常量折叠与冗余消除**：`WHERE age > 10 + 5 AND 1 = 1` 折叠为 `age > 15`；`WHERE a = 1 AND a = 2` 直接识别为永假空集（`Extra: Impossible WHERE`）。
3. **外连接转内连接**：若 `LEFT JOIN` 的 `WHERE` 中包含对右表非空列的判定（例如 `WHERE r.score > 80`），失配补 `NULL` 的行必被丢弃，优化器可以安全地简化为 `INNER JOIN`，从而解锁更多连接顺序重排。反过来说，这也解释了为什么把右表条件误写进 `WHERE` 会让 `LEFT JOIN` “退化”。
4. **子查询展平与半连接（Semi-Join）**：`WHERE id IN (SELECT user_id FROM orders WHERE amount > 100)` 可改写为等价的 Semi-Join（`FirstMatch`、`Materialization`、`DuplicateWeedout`、`LooseScan` 等策略），避免外层每扫一行就重复执行子查询。

RBO 改写让逻辑树更小、更早过滤；但它不负责“选哪棵索引”。同样一个 `JOIN`，物理上可以用 Nested Loop、Hash Join 或 Sort-Merge，成本可能差几个数量级——这就是 CBO 的工作。

## 统计信息、直方图与选择率估算

CBO 在真正执行前并不知道每步会产出多少行，它只能依赖**统计信息**预测，其中最核心的指标是**选择率（Selectivity）**：满足某条件的行占总行数的比例，取值 0 到 1。等值条件选择率近似为“不同值个数的倒数”；范围条件按值域比例估算；多个条件在**独立性假设**下相乘：

$$
s(P_1 \land P_2) = s(P_1) \cdot s(P_2)
$$

这个假设在真实数据上经常不成立。假设汽车表 `car` 有 100,000 行，`brand` 与 `model` 各有 100 个不同取值，且每款 `model` 只属于唯一一个 `brand`：

- 真实 `SELECT * FROM car WHERE brand = 'Toyota' AND model = 'Camry'` 命中约 1000 行（选择率 1%）。
- 独立性假设却算成“1/100 × 1/100 = 0.0001”，只估算 **10 行**（误差 100 倍！）。如果真实结果是 1000 行，优化器会误以为驱动表很小，可能选错 JOIN 顺序或连接算法。

为了刻画倾斜，MySQL 8.0 与 PostgreSQL 都引入了**直方图（Histogram）**：

- **单值直方图（Singleton）**：唯一值数不超过桶数时，直接记录每个值的累计频率；
- **等高直方图（Equi-height）**：按排序后行数等分成 k 个桶，每桶记录上下界、累计频率与桶内唯一值数，适合刻画长尾和热点倾斜。

**等高直方图手算**：订单金额表 100,000 行，分 4 个等高桶（每桶 25,000 行）：

| 桶号 | 下界 | 上界 | 累计频率 | 桶内唯一值数 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | 1 | 40 | 0.25 | 40 |
| 2 | 41 | 100 | 0.50 | 60 |
| 3 | 101 | 500 | 0.75 | 400 |
| 4 | 501 | 10000 | 1.00 | 2000 |

查询 `WHERE amount BETWEEN 41 AND 70`：全局均匀假设会按值域 `[1, 10000]` 估算，选择率只有 30/10000 = 0.3%（约 300 行，误差约 40 倍）；等高直方图定位到第 2 桶 `[41, 100]`，按桶内区间比例估算选择率约 0.25 × 30/60 = 12.5%（约 12,500 行），更接近真实分布。公式推导与误差计算放在折叠块里。

```sql
-- MySQL 8.0：为列创建直方图并查看（桶数最多 1024，这里取 100）
ANALYZE TABLE orders UPDATE HISTOGRAM ON status, created_at WITH 100 BUCKETS;

SELECT table_name, column_name, histogram
FROM information_schema.column_statistics
WHERE table_schema = 'app' AND table_name = 'orders';

-- 查看直方图统计是否仍在有效期内（MySQL 自动维护，也可手动删除）
ANALYZE TABLE orders DROP HISTOGRAM ON status;
```

其他统计信息维护要点：

- InnoDB 默认使用持久化统计并采样若干页估算行数、唯一值数（`innodb_stats_persistent`、`innodb_stats_persistent_sample_pages`，默认采样 20 页）；通常约 10% 行变更会触发自动重算，但采样与异步调度仍可能让估算滞后。大表批量导入、删掉一半数据后，必要时执行 `ANALYZE TABLE orders;`。
- MySQL 8.0 的直方图是**列级**统计，能缓解倾斜，但不能表达多列之间的强相关；PostgreSQL 可用 `CREATE STATISTICS s (dependencies, ndistinct, mcv) ON province, city FROM orders;` 加 `ANALYZE orders;` 表达多列依赖。
- `ANALYZE TABLE` 不是“重写全表”，主要是采样和刷新统计信息；对大表也可能带来 I/O，低峰执行。

<details>
<summary>数学推导（可选看）：选择率、独立性假设与等高直方图估算</summary>

#### 均匀分布假设

设表 R 有 T(R) 行，列 A 有 V(R, A) 个不同取值。均匀假设下：

$$
s(A = c) = \frac{1}{V(R, A)}, \qquad s(A > c) = \frac{A_{\max} - c}{A_{\max} - A_{\min}}
$$

合取与析取在独立假设下：

$$
s(P_1 \land P_2) = s(P_1) \cdot s(P_2), \qquad s(P_1 \lor P_2) = s(P_1) + s(P_2) - s(P_1) \cdot s(P_2)
$$

#### 汽车表误差

表 `car` 有 100,000 行，`brand` 与 `model` 各 100 个不同值，且 model 决定 brand。查 `brand='Toyota' AND model='Camry'` 真实命中约 1000 行（选择率 0.01）。独立性假设给出 0.01 × 0.01 = 0.0001，估算 10 行，误差 100 倍。原因：`P(brand='Toyota' | model='Camry') = 1`，而不是 `P(brand='Toyota') = 0.01`。

#### 等高直方图

4 个等高桶，每桶 25,000 行。查询 `[41, 70]` 落在第 2 桶 `[41, 100]`，桶内唯一值 60 个，桶内区间比例：

$$
s \approx 0.25 \times \frac{70 - 41 + 1}{100 - 41 + 1} = 0.25 \times \frac{30}{60} = 0.125
$$

即约 12,500 行。全局均匀假设给出 (70 - 41 + 1) / (10000 - 1 + 1) ≈ 0.003，即约 300 行，误差约 40 倍。直方图也不能解决所有问题：桶数有限、桶内仍假设均匀，且不自动表达多列相关。

</details>

## 代价公式与“弃用索引”的临界点

MySQL 8.0 的代价模型把总代价拆成 I/O 代价与 CPU 代价，可在 `mysql.server_cost` 与 `mysql.engine_cost` 表查看并微调：

$$
\text{Cost} = \text{io\_block\_read\_cost} \cdot N_{\text{pages}} + \text{row\_evaluate\_cost} \cdot N_{\text{rows}}
$$

默认常数里 `row_evaluate_cost = 0.1`，内存读页 `memory_block_read_cost = 0.25`，磁盘读页 `io_block_read_cost = 1.0`。CBO 用这套公式比较“全表扫描”和“二级索引 + 回表”：

- 全表扫描是顺序读，页数约等于表体积除以 16KB；
- 二级索引先按索引页扫描，再对命中的每一行回表随机读；命中行数越多，随机回表代价越大。

**为什么命中 10% 就不走索引了？** 用一个简化算例：表 100 万行、占 10,000 个聚簇页；二级索引单页约 500 条。全表扫描代价约 110,000；索引回表代价随命中行数线性增长。解出临界点约 99,819 行（约 9.98%），超过它全表扫描更便宜。实际临界点受 Buffer Pool 命中率、回表随机性、行宽、索引密度影响，MySQL 8.0 常见落在 **10%~25%** 之间。所以：

- 命中 1% 的查询，索引通常明显更优；
- 命中 10%~25% 的查询，优化器可能选全表扫描，这是**理性的成本决策**，不一定是统计错了；
- 命中 30% 以上，全表扫描或覆盖索引往往更合适；如果业务确实高频查“大多数行”，考虑覆盖索引、预聚合或改查询形状。

<details>
<summary>数学推导（可选看）：全表扫描 vs 二级索引回表的成本临界点</summary>

设表有 T = 10^6 行、P = 10,000 个聚簇页；某二级索引单页容纳 L_s = 500 条记录；忽略树根与非叶层常数。取 `io_block_read_cost = 1.0`、`row_evaluate_cost = 0.1`。

全表扫描：

$$
\text{Cost}_{\text{full}} = P \cdot 1.0 + T \cdot 0.1 = 10{,}000 + 100{,}000 = 110{,}000
$$

二级索引范围扫描 + 回表（命中 k 行，最坏每次回表算 1 次随机页读）：

$$
\text{Cost}_{\text{idx}}(k) = \left\lceil \frac{k}{500} \right\rceil \cdot 1.0 + k \cdot (1.0 + 0.1)
$$

令两者相等，忽略取整：

$$
\frac{k}{500} + 1.1k = 110{,}000
\quad\Longrightarrow\quad
k^* = \frac{110{,}000}{1.1 + 1/500} \approx 99{,}819
$$

选择率 s* = k* / T ≈ 9.98%。当选择率低于约 10% 时索引回表更便宜；高于临界点，全表扫描占优。若二级索引更宽（L_s 更小）或回表命中 Buffer Pool 的比例更高，临界点会移动，所以工程上常见的经验区间是 10%~25%，不要把它当固定常量。

</details>

## 四大 JOIN 算法：内存布局与 I/O 代价

设外层驱动表 R 占 M 个页、含 |R| 行；内层被驱动表 S 占 N 个页、含 |S| 行；分配给连接算子的缓冲内存为 B 个页（通常让较小的表作驱动表，M ≤ N）。

```svg
<!-- caption: 图 4-1：四大 JOIN 算法内存使用与磁盘 I/O 数据流对比 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-4-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)"/>

  <!-- 1. Simple NLJ -->
  <rect x="20" y="20" width="170" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="105" y="42" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-rose)">Simple NLJ</text>
  <rect x="38" y="58" width="58" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="67" y="78" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">r ∈ R</text>
  <rect x="114" y="58" width="58" height="62" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="143" y="85" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">扫全表 S</text>
  <text x="143" y="102" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">(若无索引)</text>
  <line x1="96" y1="74" x2="112" y2="74" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-4-1)"/>
  <text x="105" y="150" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">每读 R 的一行</text>
  <text x="105" y="167" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">就扫描一遍 S</text>
  <rect x="32" y="190" width="146" height="54" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="105" y="211" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">无索引时灾难</text>
  <text x="105" y="231" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">M + |R|·N 次页读</text>

  <!-- 2. BNL -->
  <rect x="204" y="20" width="170" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="289" y="42" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-amber)">Block Nested-Loop</text>
  <rect x="220" y="58" width="66" height="62" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="253" y="81" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-ink)">join_buffer</text>
  <text x="253" y="96" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">B-2 页 R 块</text>
  <rect x="304" y="58" width="54" height="62" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="331" y="85" text-anchor="middle" font-size="10" fill="var(--svg-ink)">流式 S</text>
  <text x="331" y="102" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">1 页/批</text>
  <line x1="286" y1="89" x2="302" y2="89" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-4-1)"/>
  <text x="289" y="150" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">内存攒满一块 R，</text>
  <text x="289" y="167" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">S 每页与整块比较</text>
  <rect x="216" y="190" width="146" height="54" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="289" y="211" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">MySQL 8.0.20 前默认</text>
  <text x="289" y="231" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">M + ⌈M/(B-2)⌉·N</text>

  <!-- 3. Hash Join -->
  <rect x="388" y="20" width="170" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="473" y="42" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)">Grace Hash Join</text>
  <rect x="404" y="58" width="60" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="434" y="76" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">Build: h(R)</text>
  <rect x="404" y="92" width="60" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="434" y="110" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">Probe: h(S)</text>
  <rect x="480" y="58" width="62" height="62" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-green)"/>
  <text x="511" y="80" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--svg-green)">Hash 表</text>
  <text x="511" y="95" text-anchor="middle" font-size="9" fill="var(--svg-muted)">桶1..桶k</text>
  <text x="511" y="110" text-anchor="middle" font-size="9" fill="var(--svg-muted)">O(1) 探测</text>
  <line x1="464" y1="72" x2="478" y2="72" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-4-1)"/>
  <line x1="464" y1="106" x2="478" y2="106" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-4-1)"/>
  <text x="473" y="150" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">仅限等值连接；</text>
  <text x="473" y="167" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">超内存自动哈希溢盘</text>
  <rect x="400" y="190" width="146" height="54" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="473" y="211" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">MySQL 8.0.20+ 取代BNL</text>
  <text x="473" y="231" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">3·(M + N)（溢盘）</text>

  <!-- 4. Sort-Merge Join -->
  <rect x="572" y="20" width="168" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="656" y="42" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">Sort-Merge Join</text>
  <rect x="590" y="58" width="58" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="619" y="76" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">排序 R</text>
  <rect x="662" y="58" width="58" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="691" y="76" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">排序 S</text>
  <path d="M 619 86 L 642 110 M 691 86 L 668 110" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <rect x="614" y="106" width="84" height="24" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="656" y="122" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">双指针顺序归并</text>
  <text x="656" y="150" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">适合已按连接键有序</text>
  <text x="656" y="167" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">或需输出排序的大表</text>
  <rect x="584" y="190" width="144" height="54" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="656" y="211" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">PG/Oracle 常用</text>
  <text x="656" y="231" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-ink)">Sort(R)+Sort(S)+M+N</text>
</svg>
```

| 算法 | 工作机制 | 典型 I/O 量级 | 适用场景 |
| :--- | :--- | :--- | :--- |
| Simple NLJ | 对 R 每一行扫描一遍 S | M + R 行数 × N | 只在 S 极小或必须逐行处理时出现 |
| Index NLJ | 对 R 每一行，用 S 的连接键索引定位 | M + R 行数 × 索引树高 | **OLTP 最常见**：小表驱动大表，被驱动表连接键有索引 |
| BNL | 把 R 分块放入 join buffer，每块扫一遍 S | M + ⌈M/(B-2)⌉·N | 无索引等值/非等值连接的历史方案；MySQL 8.0.20 起等值内连接不再默认使用 BNL |
| Hash Join | 对小表建哈希表，流式探测大表；只支持等值连接 | 内存足够时 M + N；溢盘则多轮分区 | 大表等值连接、无可用索引；PostgreSQL 常用，MySQL 8.0.18+ 支持 |
| Sort-Merge Join | 两表按连接键排序后双指针归并 | 排序成本 + M + N | 输入已按连接键有序，或结果需要按连接键排序；PostgreSQL/Oracle 常见 |

工程结论比公式更有用：

- **OLTP 优先 Index NLJ**。所谓“小表驱动大表”，本质是让驱动表行数少、被驱动表连接键有索引，把一次 JOIN 变成“少量索引点查”。`EXPLAIN` 中出现 `eq_ref`/`ref` 且 `rows` 很小，通常就是这条路径。
- **无索引的等值大连接考虑 Hash Join**。MySQL 8.0.20+ 对等值内连接不再使用 BNL，而是按代价在 Hash Join、Nested Loop 等之间选择；无索引的大连接通常落到 Hash Join。PostgreSQL 在 `work_mem` 足够时也走 Hash Join。`join_buffer_size`、`sort_buffer_size` 是每个连接各自分配的会话级参数，PostgreSQL 的 `work_mem` 按操作分配；调大能减少溢盘，但并发高时会放大内存占用。
- **已排序输入考虑 Sort-Merge**。如果两表本来就按连接键有序（例如走了索引顺序扫描），或查询还要 `ORDER BY` 连接键，Sort-Merge 可以省掉额外排序。
- **`BNL` 不是“免费”的**。它虽然比逐行扫描好，但 CPU 仍是嵌套比较；无索引大连接时，Hash Join 通常把比较复杂度从二次降到线性。

具体数字算账放在折叠块：M = 1000 页/10 万行、N = 5000 页/50 万行、B = 102 页时，Simple NLJ 约 5 亿次页读，BNL 约 5.1 万次，Grace Hash Join 和 Sort-Merge 约 1.8 万次。差距来自算法，不是调参。

<details>
<summary>数学推导（可选看）：四大 JOIN 的页 I/O 公式与数值对比</summary>

设 M = 1,000 页 / 10^5 行，N = 5,000 页 / 5×10^5 行，B = 102 页（100 页数据 + 2 页输入输出缓冲）。

#### Simple NLJ 与 Page NLJ

$$
\text{I/O}_{\text{simple}} = M + |R| \cdot N = 1000 + 10^5 \times 5000 = 5.00 \times 10^8
$$

若按页循环（Page-level NLJ）：

$$
\text{I/O}_{\text{page}} = M + M \cdot N = 1000 + 1000 \times 5000 = 5.00 \times 10^6
$$

若 S 的连接键有索引，Index NLJ 为 M + |R|·h_S，h_S 为索引树高（约 3），且热索引页常驻内存，因此小表驱动带索引大表通常很快。

#### BNL

把 R 分成 ⌈M/(B-2)⌉ 块装入 join buffer，每块扫一遍 S：

$$
\text{I/O}_{\text{BNL}} = M + \left\lceil \frac{M}{B-2} \right\rceil \cdot N = 1000 + 10 \times 5000 = 51{,}000
$$

#### Grace Hash Join

假设内存放不下小表 R 的哈希表，需要 1 轮哈希分区溢盘 + 1 轮内存 Build-Probe：分区读、写各一遍 2(M + N)，归并探测再读一遍 M + N：

$$
\text{I/O}_{\text{GHJ}} = 3(M + N) = 18{,}000
$$

若 M ≤ B - 2，整张小表能放进内存，则只需 M + N = 6,000 次页读，且 CPU 从 BNL 的 O(|R|·|S|) 降到 O(|R| + |S|)。

#### Sort-Merge Join

两路外排序的遍数为：

$$
P(K) = 1 + \left\lceil \log_{B-1} \left\lceil \frac{K}{B} \right\rceil \right\rceil
$$

本题中 ⌈1000/102⌉ = 10 ≤ 101，故 R 只需 2 遍；⌈5000/102⌉ = 50 ≤ 101，S 也只需 2 遍。若最后一遍直接归并输出，可省去一次写回：

$$
\text{I/O}_{\text{SMJ}} = (2P_R - 1)M + (2P_S - 1)N = 3 \times 1000 + 3 \times 5000 = 18{,}000
$$

若输入本来就由 B+ 树索引有序吐出，SMJ 可低至 M + N = 6,000，且结果天然有序。

</details>

## EXPLAIN 与 EXPLAIN ANALYZE 逐列精读

`EXPLAIN SELECT ...`（MySQL 8.0）返回 12 列左右信息，最需要关注这 6 列：

1. **`type`（访问类型，从优到差）**：
   - `system` / `const`：单行表，或通过主键/唯一索引等值命中至多 1 行；
   - `eq_ref`：JOIN 中被驱动表通过主键/非空唯一索引与驱动表 1:1 匹配（黄金指标）；
   - `ref`：普通非唯一二级索引等值匹配；
   - `range`：索引范围扫描（`>`、`<`、`BETWEEN`、`IN`、右前缀 `LIKE 'abc%'`）；
   - `index`：遍历整棵二级索引树（虽是全扫描，但通常比聚簇索引小很多）；
   - `ALL`：全表扫描聚簇索引，大表线上见到通常要报警。
2. **`key_len`（实际用到的索引字节长度，最可靠的联合索引诊断尺）**：
   - `INT` 4B、`BIGINT` 8B、`DATE` 3B、无小数秒 `DATETIME` 5B（MySQL 5.6.4+）；
   - `VARCHAR(n)` 在 `utf8mb4` 下约 4n + 2 字节（2B 存变长长度）；`CHAR(n)` 约 4n 字节；
   - 该列若允许为 `NULL`，额外 +1 字节。
   - 例：联合索引 `(a INT NOT NULL, b VARCHAR(10) NULL, c INT NOT NULL)`，若 `EXPLAIN` 显示 `key_len = 47`，则只用到了 `a` 和 `b`（4 + 40 + 2 + 1 = 47），第 3 列 `c` 完全没有参与索引定位。
3. **`rows`**：优化器估算需要扫描的逻辑行数（不是实际值，越少越好）；
4. **`filtered`**：估算经过 `WHERE` 剩余条件过滤后留下的行百分比；多表 JOIN 中上一张表的 `rows × filtered%` 决定下一张表的驱动规模；
5. **`Extra` 关键信号**：
   - `Using index`：覆盖索引，零回表（极佳）；
   - `Using index condition`：启用 ICP 索引下推；
   - `Using where`：Server 层还要对引擎返回的行二次过滤；
   - `Using filesort`：无法直接利用索引顺序，需要内存/磁盘排序；
   - `Using temporary`：建立临时表处理 `GROUP BY`/`DISTINCT`/`UNION`（高危）；
   - `Using join buffer (hash join)`：被驱动表无索引，退化为哈希连接。

> **重要**：`EXPLAIN` 的 `rows` 与 `filtered` 只是**优化器的猜测**。MySQL 8.0.18+ 与 PostgreSQL 提供 `EXPLAIN ANALYZE`，它会**真正执行 SQL** 并打印“估算 vs 实际（actual time / rows / loops）”。一旦发现 `rows=10` 但 `actual rows=98000` 这种数量级失真，首要动作是更新统计信息或建直方图/扩展统计。注意：`EXPLAIN ANALYZE` 会真实执行，生产主库上对大表运行可能打爆 CPU/IO；先在从库或用普通 `EXPLAIN` 预判。

```sql
-- MySQL 8.0.18+ 示例：对比估算行数与真实执行
EXPLAIN ANALYZE
SELECT o.order_id, o.amount
FROM orders o
JOIN user u ON u.user_id = o.user_id
WHERE o.status = 'PAID' AND o.created_at >= '2026-12-01';
```

预期输出片段（缩进越深越先执行）：

```text
-> Nested loop inner join  (cost=1840.25 rows=420) (actual time=0.12..14.85 rows=398 loops=1)
    -> Index range scan on o using idx_status_created (status = 'PAID' and created_at >= '2026-12-01')
         (cost=642.10 rows=420) (actual time=0.04..4.21 rows=398 loops=1)
    -> Single-row index lookup on u using PRIMARY (user_id = o.user_id)
         (cost=1.85 rows=1) (actual time=0.02..0.02 rows=1 loops=398)
```

读树形输出盯三处：`actual time=首行耗时..总耗时(ms)`、`loops`（内表被驱动次数）、`rows`（估算 420 vs 实际 398，统计健康）。如果看到 `actual rows` 与 `rows` 差一个数量级，先修统计信息，再谈改写。

### 实战案例：一张百万级订单慢查询的调优前后

假设线上接口执行以下 SQL 耗时约 **1.8 秒**：

```sql
SELECT o.order_id, o.user_id, o.amount, o.created_at
FROM orders o
WHERE o.status = 'PAID'
  AND DATE(o.created_at) = '2026-12-01'
ORDER BY o.amount DESC
LIMIT 20;
```

优化前 `EXPLAIN`（`orders` 约 120 万行，`status` 有单列索引，`created_at` 有单列索引）：

| id | select_type | table | type | possible_keys | key | key_len | rows | filtered | Extra |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | SIMPLE | o | ALL | idx_status | NULL | NULL | 1184200 | 50.00 | Using where; Using filesort |

诊断出三重病灶：

1. `DATE(o.created_at)` 对索引列套函数，直接废掉 `idx_created_at`，`possible_keys` 里甚至没有它；
2. `'PAID'` 状态占全表 50% 以上，远超回表临界点，优化器放弃 `idx_status`，退回 `type=ALL` 全表扫描；
3. `Extra` 出现 `Using filesort`，还要对几十万命中行排序后取前 20 条。

**处方与改写**：① 把函数剥离，改成半开时间区间 `[2026-12-01 00:00:00, 2026-12-02 00:00:00)`；② 建立联合索引 `idx_status_created_amt(status, created_at, amount)`；③ 把 `amount` 放进索引，让查询走覆盖索引，避免回表。优化后再次查看 `EXPLAIN`：

| id | select_type | table | type | possible_keys | key | key_len | rows | filtered | Extra |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | SIMPLE | o | range | idx_status_created_amt | idx_status_created_amt | 23 | 3120 | 100.00 | Using index condition; Using filesort |

扫描行数从 **118 万行降到 3120 行**（降幅 99.7%）。`status`（`VARCHAR(4) utf8mb4 NOT NULL`，4 × 4 + 2 = 18B）与 `created_at`（`DATETIME NOT NULL`，5B）之和恰好对应 `key_len = 23`，说明前两列都被用于索引定位。此时仍有 `Using filesort`：因为 `created_at` 是范围条件，`ORDER BY amount DESC` 无法继续沿索引顺序读取；但排序对象只有 3120 行，MySQL 可用内存优先队列（Priority Queue）做 Top-20，不必落盘，耗时从 **1800ms 降到约 4ms**。

如果业务坚持“零 `filesort`”，需要重新设计查询形状：例如等值条件更多、把排序键放在范围键之前，或改用预聚合/分页缓存；不要在范围条件后盲目期待索引消除排序。把 `amount` 放进联合索引的主要收益是覆盖与回表减少；`EXPLAIN` 里仍有 `filesort` 并不代表优化失败，要看排序行数和是否落盘。

> **提示**：想看清优化器评估了哪些候选计划、为什么放弃某棵索引，可在会话内开启 Optimizer Trace：`SET optimizer_trace='enabled=on';`，跑完查询后执行 `SELECT TRACE FROM information_schema.optimizer_trace;`。JSON 会列出每个索引的 `range_analysis` 代价与最终决策理由；MySQL 8.0.16+ 还可用 `EXPLAIN FORMAT=TREE` 看树形计划。

### 跨引擎读计划：MySQL、PostgreSQL 与 SQLite

SQLite 可用 `EXPLAIN QUERY PLAN` 看树形计划。它不打印 `key_len` 和 `filtered`，但会区分 `SCAN table`（全表扫描）、`SEARCH table USING INDEX idx (col=?)`（索引定位）、`USING COVERING INDEX`（覆盖索引）以及 `USE TEMP B-TREE FOR ORDER BY`（等价于 MySQL 的 `Using filesort`）。PostgreSQL 的 `EXPLAIN (ANALYZE, BUFFERS)` 会打印节点实际耗时、行数、循环次数、共享/本地块命中与读写；读 `Seq Scan`、`Index Scan`、`Bitmap Heap Scan`、`Hash Join`、`Merge Join`、`Nested Loop` 即可。

```sql
-- SQLite 3.8.3+：只看计划，不执行查询
EXPLAIN QUERY PLAN
SELECT id, amount FROM orders WHERE user_id = 7 AND status = 'PAID';

-- PostgreSQL：估算 + 实际 + 缓存命中（会真实执行）
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, amount FROM orders WHERE user_id = 7 AND status = 'PAID';
```

```svg
<!-- caption: 图 4-2：基于 EXPLAIN 与 EXPLAIN ANALYZE 的生产慢查询调优闭环 -->
<svg viewBox="0 0 760 155" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-4-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="155" rx="10" fill="var(--svg-bg)"/>

  <rect x="20" y="34" width="124" height="62" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="82" y="60" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">1. 捕获定位</text>
  <text x="82" y="79" text-anchor="middle" font-size="10" fill="var(--svg-ink)">慢日志 / P99 告警</text>

  <line x1="144" y1="65" x2="168" y2="65" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-4-2)"/>

  <rect x="172" y="34" width="124" height="62" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="234" y="60" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">2. EXPLAIN 诊断</text>
  <text x="234" y="79" text-anchor="middle" font-size="10" fill="var(--svg-ink)">type / key_len / Extra</text>

  <line x1="296" y1="65" x2="320" y2="65" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-4-2)"/>

  <rect x="324" y="34" width="132" height="62" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="390" y="60" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-teal)">3. ANALYZE 校偏</text>
  <text x="390" y="79" text-anchor="middle" font-size="10" fill="var(--svg-ink)">对比估算 vs 实际耗时</text>

  <line x1="456" y1="65" x2="480" y2="65" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-4-2)"/>

  <rect x="484" y="34" width="126" height="62" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="547" y="60" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">4. 针对性处方</text>
  <text x="547" y="79" text-anchor="middle" font-size="10" fill="var(--svg-ink)">索引/改写/直方图</text>

  <line x1="610" y1="65" x2="634" y2="65" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-4-2)"/>

  <rect x="638" y="34" width="102" height="62" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="689" y="60" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">5. 回归验证</text>
  <text x="689" y="79" text-anchor="middle" font-size="10" fill="var(--svg-ink)">压测 + 监控</text>

  <!-- 反馈回环 -->
  <path d="M 689 96 L 689 126 L 234 126 L 234 99" fill="none" stroke="var(--svg-accent)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#arr-4-2)"/>
  <text x="461" y="142" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">未达目标 SLA 或出现执行计划退化 → 重新进入诊断环（检查索引副作用与写入放大）</text>
</svg>
```

## 完整可运行代码：CBO 代价与四大 JOIN 算法量化计算器

下面的 Python 脚本实现本章两套核心代价模型：（1）比较全表扫描与二级索引回表在不同选择率下的成本并求临界点；（2）对比 Simple NLJ、Page NLJ、BNL、Grace Hash Join 与 Sort-Merge Join 的页 I/O 开销。它可以帮你建立“数量级直觉”，但真实计划仍以 `EXPLAIN` 为准。

```python
import math


def index_vs_full_scan(pages: int, rows: int, rows_per_sec_page: int,
                       io_cost: float = 1.0, cpu_row: float = 0.1) -> None:
    full_cost = pages * io_cost + rows * cpu_row
    print(f"=== 全表扫描 vs 二级索引回表 (P={pages}, T={rows}, FullCost={full_cost:.0f}) ===")
    for sel in (0.001, 0.01, 0.05, 0.10, 0.20, 0.30):
        k = round(rows * sel)
        sec_pages = math.ceil(k / rows_per_sec_page)
        idx_cost = sec_pages * io_cost + k * (io_cost + cpu_row)
        pick = "INDEX" if idx_cost < full_cost else "FULL_SCAN"
        print(f"  sel={sel*100:5.1f}% | k={k:7d} | idx_cost={idx_cost:9.1f} | pick={pick}")
    breakeven = full_cost / (io_cost + cpu_row + io_cost / rows_per_sec_page)
    print(f"  => 理论临界点: k* = {round(breakeven)} 行 (选择率 {breakeven / rows * 100:.2f}%)\n")


def compare_joins(M: int, tR: int, N: int, tS: int, B: int) -> None:
    simple_nlj = M + tR * N
    page_nlj = M + M * N
    bnl = M + math.ceil(M / (B - 2)) * N
    grace_hash = 3 * (M + N)
    pR = 1 + math.ceil(math.log(math.ceil(M / B)) / math.log(B - 1))
    pS = 1 + math.ceil(math.log(math.ceil(N / B)) / math.log(B - 1))
    smj_merged = (2 * pR - 1) * M + (2 * pS - 1) * N
    print(f"=== JOIN 算法页 I/O 对比 (M={M}, N={N}, B={B}) ===")
    print(f"  Simple NLJ (无索引) : {simple_nlj:>12,} 页读")
    print(f"  Page-level NLJ      : {page_nlj:>12,} 页读")
    print(f"  Block NLJ (BNL)     : {bnl:>12,} 页读")
    print(f"  Grace Hash Join     : {grace_hash:>12,} 页读")
    print(f"  Sort-Merge (pR={pR},pS={pS}): {smj_merged:>12,} 页读")


if __name__ == "__main__":
    index_vs_full_scan(pages=10_000, rows=1_000_000, rows_per_sec_page=500)
    compare_joins(M=1_000, tR=100_000, N=5_000, tS=500_000, B=102)
```

预期输出：

```text
=== 全表扫描 vs 二级索引回表 (P=10000, T=1000000, FullCost=110000) ===
  sel=  0.1% | k=   1000 | idx_cost=   1102.0 | pick=INDEX
  sel=  1.0% | k=  10000 | idx_cost=  11020.0 | pick=INDEX
  sel=  5.0% | k=  50000 | idx_cost=  55100.0 | pick=INDEX
  sel= 10.0% | k= 100000 | idx_cost= 110200.0 | pick=FULL_SCAN
  sel= 20.0% | k= 200000 | idx_cost= 220400.0 | pick=FULL_SCAN
  sel= 30.0% | k= 300000 | idx_cost= 330600.0 | pick=FULL_SCAN
  => 理论临界点: k* = 99819 行 (选择率 9.98%)

=== JOIN 算法页 I/O 对比 (M=1000, N=5000, B=102) ===
  Simple NLJ (无索引) :  500,001,000 页读
  Page-level NLJ      :    5,001,000 页读
  Block NLJ (BNL)     :       51,000 页读
  Grace Hash Join     :       18,000 页读
  Sort-Merge (pR=2,pS=2):       18,000 页读
```

## 面试高频与速查

**Q：`EXPLAIN` 里最该看哪几列？`type` 从好到坏怎么排？**

A：先看 `type`、`key`、`key_len`、`rows`、`filtered`、`Extra`。`type` 常见顺序：`system/const > eq_ref > ref > range > index > ALL`。`key` 告诉你选了什么索引，`key_len` 告诉你联合索引用到第几列，`rows`/`filtered` 决定驱动规模，`Extra` 里的 `Using index`、`Using index condition`、`Using filesort`、`Using temporary` 是优化线索。`ALL` + 大表 + `Using filesort` 通常是高危组合。

**Q：`EXPLAIN` 和 `EXPLAIN ANALYZE` 有什么区别？为什么 `rows` 不准？**

A：`EXPLAIN` 只展示优化器基于统计信息估算的计划，不执行 SQL；`EXPLAIN ANALYZE` 会真实执行并打印每个节点的实际时间、实际行数、循环次数。`rows` 不准通常因为统计信息过期、数据倾斜、列相关性强、或使用了默认均匀/独立假设。发现估算与实际差数量级时，先 `ANALYZE TABLE`、建直方图/扩展统计，再谈改写。`EXPLAIN ANALYZE` 会真实执行，生产主库谨慎使用。

**Q：为什么命中率不高时优化器不走索引？**

A：全表扫描是顺序读；二级索引回表是随机读，命中行数越多，随机回表成本越高。按默认成本模型，表 100 万行、10,000 页、索引单页 500 条时，临界点约 9.98%；实际常见 10%~25%。命中 30% 时全表扫描更便宜，这是成本决策，不一定是统计错。此时可考虑覆盖索引或预聚合。

**Q：Nested Loop、Hash Join、Sort-Merge Join 怎么选？**

A：OLTP 小表驱动大表、被驱动表连接键有索引，优先 Nested Loop（`eq_ref`/`ref`）；无索引大表等值连接，Hash Join 更合适，PostgreSQL/MySQL 8.0 会按代价选择；输入已按连接键有序或需要排序输出，Sort-Merge 有优势。MySQL 8.0.18+ 支持 Hash Join，8.0.20 起等值内连接不再默认使用 BNL，而是按代价在 Hash Join、Nested Loop 等之间选择。SQLite 以嵌套循环 + 自动索引为主。

**Q：`Using index`、`Using index condition`、`Using where`、`Using filesort`、`Using temporary` 分别什么意思？**

A：`Using index` 是覆盖索引，不回表；`Using index condition` 是 ICP，在索引内先过滤；`Using where` 表示 Server 层还要过滤引擎返回的行；`Using filesort` 表示需要额外排序；`Using temporary` 表示用了临时表（常见于 `GROUP BY`/`DISTINCT`/`UNION`）。排序不一定落盘，临时表也不一定落盘，要结合 `EXPLAIN ANALYZE` 和临时文件指标看。

**Q：统计信息为什么会过期？直方图能解决什么？**

A：大表批量导入/删除、数据分布变化后，采样统计仍按旧数据估算行数。直方图刻画单个列的倾斜，让我们对范围条件选择率估得更准；但它不能自动表达多列相关性。多列相关要用 PostgreSQL 的 `CREATE STATISTICS` 或业务改写（例如把省份和城市拆成不同过滤条件、用联合索引采样信息）。任何统计修正后都要用 `EXPLAIN ANALYZE` 复核。

**Q：为什么“小表驱动大表”？什么时候需要 `STRAIGHT_JOIN`？**

A：Nested Loop 的驱动表行数决定被驱动表被探测的次数；小表驱动大表、且被驱动表连接键有索引，总探测次数少。若过滤后小表其实很小，优化器却因统计误差把大表当驱动表，可以更新统计、建直方图，或作为最后手段用 `STRAIGHT_JOIN`/`JOIN` 顺序提示固定；但固定顺序会随数据增长失效，不要当常规优化。

**Q：`key_len` 怎么算？为什么它能判断联合索引是否只用了一部分？**

A：把命中列的字节宽度相加：`INT` 4、`BIGINT` 8、`DATE` 3、无小数秒 `DATETIME` 5、`utf8mb4 VARCHAR(n)` 为 4n+2、`CHAR(n)` 为 4n；可空列各 +1。比如索引 `(a INT NOT NULL, b VARCHAR(10) NULL, c INT NOT NULL)` 出现 47，正好是 4+40+2+1，说明只用到 `a,b`，`c` 没参与；如果范围条件或函数导致截断，`key_len` 会停在更小的值。

### 一句话记住

- `EXPLAIN` 是估算，`EXPLAIN ANALYZE` 才是实测；`rows` 差一个数量级，先怀疑统计信息。
- 小表驱动大表，被驱动表连接键要有索引；这是 OLTP 的默认答案。
- Hash Join 只服务等值连接；Sort-Merge 适合已排序输入；MySQL 8.0.20+ 的等值内连接不再默认 BNL。
- `key_len` 比 `key` 更诚实；联合索引用到第几列，它说了算。
- `Using filesort`/`Using temporary` 不一定是灾难，要看行数与是否落盘。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 明明有索引，`EXPLAIN` 却显示 `type=ALL` | 选择率高于回表临界点（如 20% 以上），或统计信息陈旧导致 `rows` 误估 | 用 `EXPLAIN ANALYZE` 核对真实行数；统计偏了执行 `ANALYZE TABLE`；命中率高可考虑覆盖索引或预聚合 |
| `JOIN` 时大表反而成了驱动表，耗时暴涨 | 过滤条件误写、被驱动表连接键缺索引，或相关性假设让优化器误算小表基数 | 补全被驱动表连接键索引；建直方图/扩展统计；必要时才用连接顺序提示，并持续监控 |
| `EXPLAIN` 显示用了联合索引，但依然很慢 | 只看 `key` 没看 `key_len`，实际只命中第 1 列，或范围条件截断后续列 | 手算 `key_len` 字节，确认列顺序与条件类型；用 `EXPLAIN ANALYZE` 看实际扫描行数 |
| 在生产主库直接跑 `EXPLAIN ANALYZE` 导致故障 | **`EXPLAIN ANALYZE` 会真实执行整条 SQL**，大表慢查询可能打爆 CPU/IO | 先用普通 `EXPLAIN` 预判；`EXPLAIN ANALYZE` 只在从库、测试库或加超时保护后运行 |
| 盲目给 `ORDER BY`/`GROUP BY` 调大 `sort_buffer_size` 引发 OOM | `sort_buffer_size` 与 `join_buffer_size` 是**每个连接会话独享**，不是全局共享 | 优先靠索引/改写消除排序与临时表；会话级 buffer 保持适中（如 256KB~4MB），按并发压测 |
| `IN` 子查询或 `EXISTS` 相关子查询很慢 | 相关子查询被外层每一行重复执行，或子查询结果被反复物化 | 用 `EXPLAIN` 看是否出现 `DEPENDENT SUBQUERY`/`SUBQUERY`；改写成 JOIN + 去重或 Semi-Join，并确保关联列有索引 |
| 只看了 `type`，忽略了 `rows`/`filtered`/`Extra` | `type` 只是访问方式，不能反映实际扫描行数与排序/临时表成本 | 六列一起看；用 `EXPLAIN ANALYZE` 核对实际行数；关注 `Using temporary`、`Using filesort` 与 `loops` |
| 统计信息刷新后计划突然变差 | `ANALYZE` 改变了估算行数，优化器选了另一条计划；数据分布变化后旧计划本来就不优 | 在从库对比新旧 `EXPLAIN ANALYZE`；必要时建直方图/扩展统计，或回归到更稳定的查询写法 |

### 排错命令与定位步骤

1. **先定位“哪条 SQL 慢”**。打开慢查询日志，按总耗时/执行次数排序；MySQL 8.0 可查 `performance_schema.events_statements_summary_by_digest`，按 `SUM_TIMER_WAIT` 找 Top SQL。不要凭接口日志猜。
2. **用 `EXPLAIN` 预判，不执行**。看 `type`、`key`、`key_len`、`rows`、`filtered`、`Extra`，圈定可疑点：全表扫描、估算行数大、`Using filesort`、`Using temporary`、`DEPENDENT SUBQUERY`。
3. **在从库用 `EXPLAIN ANALYZE` 核对**。对比 `rows` 与 `actual rows`、`loops`、`actual time`；如果估算差一个数量级，先 `ANALYZE TABLE`/直方图/扩展统计。
4. **看真实负载与统计**。`SHOW INDEX FROM`、`SHOW TABLE STATUS`、`SHOW VARIABLES LIKE 'optimizer_switch';`、`SHOW GLOBAL STATUS LIKE 'Handler_read%';`；需要时开启 `optimizer_trace`。PostgreSQL 用 `EXPLAIN (ANALYZE, BUFFERS)`、`pg_stat_statements`。
5. **改写并回归**。每次只改一个变量（索引/条件/连接顺序），对比 `EXPLAIN ANALYZE`、P95/P99、扫描行数、临时文件与写入延迟；确认没有把读问题转移到写放大或主从延迟。

```sql
-- 1) 慢查询日志相关开关（会话/全局按需开启）
SHOW VARIABLES LIKE 'slow_query_log%';
SHOW VARIABLES LIKE 'long_query_time';
SHOW VARIABLES LIKE 'log_queries_not_using_indexes';

-- 2) MySQL 8.0：按总耗时找 Top SQL（TIMER_WAIT 单位为皮秒）
SELECT DIGEST_TEXT, COUNT_STAR,
       ROUND(SUM_TIMER_WAIT / 1e12, 3) AS total_sec,
       ROUND(AVG_TIMER_WAIT / 1e9, 3)  AS avg_ms
FROM performance_schema.events_statements_summary_by_digest
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 10;

-- 3) 预估计划：重点看 type / key / key_len / rows / filtered / Extra
EXPLAIN
SELECT o.order_id, o.amount
FROM orders o
JOIN user u ON u.user_id = o.user_id
WHERE o.status = 'PAID' AND o.created_at >= '2026-12-01';

-- 4) 从库实测：估算 vs 实际（会执行，注意超时保护）
EXPLAIN ANALYZE
SELECT o.order_id, o.amount
FROM orders o
JOIN user u ON u.user_id = o.user_id
WHERE o.status = 'PAID' AND o.created_at >= '2026-12-01';

-- 5) 刷新统计与查看直方图
ANALYZE TABLE orders;
SELECT table_name, column_name, histogram
FROM information_schema.column_statistics
WHERE table_schema = 'app' AND table_name = 'orders';

-- 6) 查看优化器开关与索引基数
SHOW VARIABLES LIKE 'optimizer_switch';
SHOW INDEX FROM orders;
```

```bash
# 慢日志摘要：按总耗时排序取前 10（mysqldumpslow 随 MySQL 客户端提供）
mysqldumpslow -s t -t 10 /var/log/mysql/slow.log

# 更细的 SQL 指纹、执行次数与耗时分布（Percona Toolkit）
pt-query-digest /var/log/mysql/slow.log | head -80
```

注意：日志路径、`long_query_time` 与工具安装因环境而异；`performance_schema` 的统计有开销，生产按需采样；`EXPLAIN ANALYZE` 只在从库/测试环境或严格限流下执行。

### 工程实践建议

- **建立慢查询基线**：按接口/SQL 指纹观察 P95、P99、扫描行数、临时表与排序；不要只看平均耗时。
- **计划评审进上线流程**：新 SQL 上线前贴 `EXPLAIN`，核心查询贴 `EXPLAIN ANALYZE`（测试库）；DBA/资深开发 review 索引与 JOIN 顺序。
- **统计信息当配置管理**：大表数据迁移、批量删除后把 `ANALYZE TABLE` 纳入变更步骤；对强相关列建扩展统计或直方图。
- **优先改写，慎用 hint**：`STRAIGHT_JOIN`、`FORCE INDEX` 只是最后手段；用多了会随数据增长或分布变化而失效，并掩盖统计问题。
- **控制内存与并发**：`join_buffer_size`、`sort_buffer_size` 是会话级；大查询并发上升会放大内存，必须压测。PostgreSQL 关注 `work_mem`。
- **从库运行 Analyze**：`EXPLAIN ANALYZE` 与慢 SQL 回归尽量在从库/影子库；主库只做只读 `EXPLAIN`。

## 实战小任务

**目标（约 20–30 分钟）**：用 Python 标准库 `sqlite3` 做一次“统计信息与直方图”小实验，观察 `ANALYZE` 前后查询计划如何变化，理解“为什么 1% 的稀有值也可能被估算成全表扫描”。

**步骤**：

1. 新建 `cbo_lab.py`，创建 `orders` 表并插入 10 万行：`status='DONE'` 占 99%，`status='PAID'` 占 1%；
2. 在 `status` 上建索引，先不执行 `ANALYZE`，打印两条查询的计划；
3. 执行 `ANALYZE`，再打印计划，并读取 `sqlite_stat1` 里的统计值；
4. 观察覆盖查询 `SELECT id, status ...` 的计划变化，解释为什么没回表；
5. 追加 `(status, amount)` 覆盖索引，再查 `SELECT status, amount ... WHERE status='PAID'`，解释计划如何变化。

```python
import sqlite3

conn = sqlite3.connect(":memory:")
conn.execute("CREATE TABLE orders(id INTEGER PRIMARY KEY, status TEXT NOT NULL, amount INTEGER NOT NULL)")

rows = []
for i in range(1, 100001):
    status = "PAID" if i % 100 < 1 else "DONE"   # PAID 1%，DONE 99%
    rows.append((i, status, (i * 17) % 1000))
conn.executemany("INSERT INTO orders VALUES (?, ?, ?)", rows)
conn.execute("CREATE INDEX idx_status ON orders(status)")


def plan(sql):
    return [r[-1] for r in conn.execute("EXPLAIN QUERY PLAN " + sql)][0]


q_done = "SELECT * FROM orders WHERE status = 'DONE'"
q_paid = "SELECT * FROM orders WHERE status = 'PAID'"

print("ANALYZE 前:")
print("  DONE:", plan(q_done))
print("  PAID:", plan(q_paid))

conn.execute("ANALYZE")
print("ANALYZE 后:")
print("  DONE:", plan(q_done))
print("  PAID:", plan(q_paid))
print("sqlite_stat1:", conn.execute("SELECT tbl, idx, stat FROM sqlite_stat1").fetchall())

cover_sql = "SELECT id, status FROM orders WHERE status = 'PAID'"
print("覆盖查询 (id,status):", plan(cover_sql))

conn.execute("CREATE INDEX idx_status_amount ON orders(status, amount)")
conn.execute("ANALYZE")
cover2 = "SELECT status, amount FROM orders WHERE status = 'PAID'"
print("新增 (status,amount) 覆盖索引后:", plan(cover2))
print("实际行数 DONE/PAID:", conn.execute(
    "SELECT status, COUNT(*) FROM orders GROUP BY status").fetchall())
```

**预期输出**（SQLite 3.53 实测；不同版本的计划与统计格式可能略有差异）：

```text
ANALYZE 前:
  DONE: SEARCH orders USING INDEX idx_status (status=?)
  PAID: SEARCH orders USING INDEX idx_status (status=?)
ANALYZE 后:
  DONE: SCAN orders
  PAID: SCAN orders
sqlite_stat1: [('orders', 'idx_status', '100000 50000')]
覆盖查询 (id,status): SEARCH orders USING COVERING INDEX idx_status (status=?)
新增 (status,amount) 覆盖索引后: SEARCH orders USING COVERING INDEX idx_status_amount (status=?)
实际行数 DONE/PAID: [('DONE', 99000), ('PAID', 1000)]
```

**验收标准**：

- 能解释：`ANALYZE` 前 SQLite 没有统计信息，对等值条件过于乐观，所以两条都走索引；`ANALYZE` 后 `sqlite_stat1` 只存了“平均每个 status 约 50,000 行”，于是连真实只有 1000 行的 `PAID` 也被估算成 50,000 行，最终选择全表扫描；
- 能说明简单统计（`sqlite_stat1`）与直方图的差别：前者只保存平均值，后者才能刻画倾斜分布；
- 能解释 `USING COVERING INDEX`：`SELECT id, status` 所需列都在索引里（`id` 是 rowid，索引项自带），不用回表；`SELECT status, amount` 需要 `(status, amount)` 覆盖索引；
- 能说清为什么 `ANALYZE 后 PAID 变 SCAN` 不一定是“优化器错了”：它拿到的平均统计就是 50,000 行，按这个估算全表扫描更便宜；真要有区分度，需要更细的统计信息或改写查询。

**可选扩展**：把 `status` 换成 200 个值、分布 Zipf 倾斜，观察 `ANALYZE` 后的计划；再尝试 `SELECT id, status` 覆盖查询与 `SELECT *` 回表查询的差异。也可以把本章 Python 代价计算器的 `rows_per_sec_page`、`io_cost` 改一改，看临界点如何移动。

## 本章小结

- 优化器分两段：RBO 做等价改写（谓词下推、常量折叠、外连接转内连接、半连接展平），CBO 基于统计信息算代价，选索引、连接顺序和 JOIN 算法。
- 选择率是 CBO 的输入；均匀/独立假设在倾斜和相关数据上会失真。直方图解决单列倾斜，扩展统计解决多列相关，`ANALYZE TABLE` 刷新过期统计。
- 全表扫描 vs 索引回表的临界点由成本模型决定，简化算例约 10%，实际常见 10%~25%；命中率高时全表扫描可能是理性选择，覆盖索引/预聚合更合适。
- JOIN 算法：OLTP 优先 Index NLJ；无索引等值大连接用 Hash Join；已排序或需排序输出用 Sort-Merge；BNL 在 MySQL 8.0.20 起等值内连接中不再默认。
- 读计划六列：`type`、`key`、`key_len`、`rows`、`filtered`、`Extra`；`EXPLAIN` 估算，`EXPLAIN ANALYZE` 实测；估算差数量级先修统计。
- 调优闭环：慢日志/`performance_schema` 定位 → `EXPLAIN` 预判 → 从库 `EXPLAIN ANALYZE` 核对 → 改索引/改写/统计 → 压测与监控回归。

## 动手练习与思考题

1. **`key_len` 精确手算**：假设表 `t` 采用 `utf8mb4` 字符集，联合索引为 `idx(dept_id, code, created_at, flag)`，列定义为：
   `dept_id INT NOT NULL`, `code VARCHAR(16) NULL`, `created_at DATETIME NOT NULL`, `flag TINYINT NULL`。
   若 `EXPLAIN` 输出 `key_len = 76`，请问该查询最多用到了哪几列参与 B+ 树定位？请写出完整字节加法。若实际看到 79，可能是什么原因？

<details>
<summary>参考答案与解题思路</summary>

逐列计算 `key_len` 增量（MySQL 5.6.4+ 无小数秒 `DATETIME` 占 5B，`utf8mb4` 每字符最多 4B）：

- `dept_id INT NOT NULL`：4B；
- `code VARCHAR(16) NULL`：16 × 4 + 2（变长前缀）+ 1（NULL 标志）= 67B；
- `created_at DATETIME NOT NULL`：5B；
- `flag TINYINT NULL`：1 + 1（NULL 标志）= 2B。

累计：4 + 67 = 71B；71 + 5 = 76B；76 + 2 = 78B。

- 若 `key_len = 76`，说明用到了前 3 列 `dept_id, code, created_at`，第 4 列 `flag` 没有参与索引定位（可能是查询没条件、或 `flag` 前有范围条件/函数/隐式转换截断）。
- 若实际看到 **79**，它比前三列的 76 多 3B。按题面定义，一种自洽解释是：实际用到了全部 4 列（`flag` 的 2B），且 `dept_id` 或 `created_at` 实际允许为 `NULL`（多 1B），即 76 + 2 + 1 = 79；也可能是表定义、字符集或索引列顺序与题面不一致。`key_len` 永远等于所命中各列字节宽度的精确整数和，遇到对不上就回查 `SHOW CREATE TABLE` 与 `SHOW INDEX`，而不是硬凑。

</details>

2. **JOIN 算子选型计算**：假设有两张**无任何索引**的表：R 占 M = 80 页，S 占 N = 10,000 页，分配缓冲内存 B = 102 页。请分别计算 BNL、内存 Hash Join（不溢盘）和 Grace Hash Join 的页 I/O 次数，并回答此时 MySQL 8.0.20+ 会优先采用哪种算法？

<details>
<summary>参考答案与解题思路</summary>

- 因为 M = 80 ≤ B - 2 = 100，**整个小表 R 能一次性放进内存 `join_buffer`**！
- **BNL**：M + ⌈80/100⌉ × N = 80 + 1 × 10000 = **10,080 页读**，但 CPU 仍需对 R 内全量行做嵌套比对（O(|R|·|S|)）。
- **In-Memory Hash Join（不溢盘）**：用 R 的 80 页在内存建哈希表，流式扫一遍 S 探测，总 I/O 同样仅 **M + N = 10,080 页读**，但 CPU 探测降为 O(|R| + |S|)。
- **Grace Hash Join（溢盘版）**：若内存不够，需要分区读写 + 归并探测，约 3(M + N) = 30,240 页读；本题内存足够，不需要溢盘。

因此 MySQL 8.0.20+ 对等值内连接会优先选 **In-Memory Hash Join**（若 `join_buffer_size` 装不下才会采用分块/溢盘策略）。注意：Hash Join 只适用于等值连接；非等值连接仍可能走 Nested Loop/BNL 类路径。

</details>

3. **选择率独立性假设分析**：为什么把 `SELECT * FROM orders WHERE province = '浙江' AND city = '杭州'` 改成在 `province` 和 `city` 两个单列上建直方图，仍然可能严重低估结果集行数？真正的根治手段是什么？

<details>
<summary>参考答案与解题思路</summary>

单列直方图只能精确描述各自单列的边缘分布 P(province='浙江') 和 P(city='杭州')，无法表达两列之间的**联合概率分布 / 强相关性**（城市杭州 100% 落在浙江省，条件概率 P(浙江 | 杭州) = 1，而不是边缘概率 P(浙江)）。优化器若仍按独立相乘，会把结果低估约 20~30 倍。

根治手段是建立**多列扩展统计信息**（如 PostgreSQL 的 `CREATE STATISTICS s (dependencies, ndistinct, mcv) ON province, city FROM orders;` 后 `ANALYZE`），或借助联合索引本身的采样基数信息；也可以把查询改写为更可利用索引的选择性条件（先按高选择性列过滤）。单列直方图只是缓解，不是万能药。

</details>
