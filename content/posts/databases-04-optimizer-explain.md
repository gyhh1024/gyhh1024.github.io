---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 4
series_title: 数据库
tags: [数据库, 查询优化器, EXPLAIN, JOIN]
title: 数据库 04 · 查询优化器 CBO、JOIN 算法与 EXPLAIN 精读
summary: 拆解逻辑优化与基于代价的优化器 CBO，推导选择率与全表/回表临界公式，定量对比 NLJ、BNL、Hash Join 与 Sort-Merge Join，逐列精读 EXPLAIN 与 EXPLAIN ANALYZE 闭环调优。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 列出 SQL 进入优化器后的五大流水线阶段，并举例说明谓词下推、常量折叠与子查询展平等逻辑优化（RBO）重写；
- 使用直方图与选择率公式估算合取/析取条件基数，量化解释独立性假设失效导致的估算偏差及 `ANALYZE TABLE` 的作用；
- 推导出全表扫描与“二级索引 + 回表”的成本临界点，解释为何命中率仅 10%~20% 时优化器会弃用索引；
- 定量计算 Simple NLJ、Block Nested-Loop、Grace Hash Join 与 Sort-Merge Join 的页 I/O 代价公式；
- 逐列精读 `EXPLAIN`（含 `key_len` 字节计算、`type`、`filtered`、`Extra`）与 `EXPLAIN ANALYZE`，构建慢查询调优闭环。

前置知识：已掌握《数据库 01》关系代数和《数据库 03》B+ 树聚簇索引、二级索引与回表代价概念。

## 优化器全流程：从 RBO 逻辑重写到 CBO 代价决策

一条 SQL 提交给数据库后，在真正交由存储引擎执行前，会依次穿越：

**Parser（语法解析为 AST）→ Resolver（校验表/列/权限并补全引用）→ 逻辑优化器 RBO（等价关系代数重写）→ 物理优化器 CBO（选择索引、连接顺序与 JOIN 算子）→ Executor（火山模型 `open/next/close` 执行器）**。

### 逻辑优化（Rule-Based Optimization, RBO）

RBO 依赖“总是不差于原计划”的代数等价规则：

1. **谓词下推（Predicate Pushdown）**：将外层过滤条件尽可能推到靠近表扫描的位置。例如 `SELECT * FROM (SELECT * FROM orders) t WHERE t.status = 1` 改写为在扫描 `orders` 时即过滤 `status = 1`，避免先物化整张临时表。
2. **常量折叠与冗余消除**：如 `WHERE age > 10 + 5 AND 1 = 1` 折叠为 `age > 15`；`WHERE a = 1 AND a = 2` 直接短路为永假空集（`Extra: Impossible WHERE`）。
3. **外连接转内连接**：若 `LEFT JOIN` 的 `WHERE` 中包含对右表非空列的等值/范围判定（如 `WHERE r.score > 80`），失配补 `NULL` 的行必被丢弃，优化器直接安全简化为 `INNER JOIN`，解锁更灵活的连接顺序重排。
4. **子查询展平与半连接（Semi-Join）**：将 `WHERE id IN (SELECT user_id FROM orders WHERE amount > 100)` 改写为等价的 `Semi-Join`（`FirstMatch`/`Materialization`/`DuplicateWeedout`/`LooseScan`），避免外层每扫一行就重复执行一次子查询。

## 统计信息、直方图与选择率估算

物理优化器 CBO（Cost-Based Optimizer）的核心目标是选出总代价最低的执行计划。但优化器在真正执行前并不知道每步会产出多少行，它只能依赖**统计信息（Statistics）**去预测，其中最关键的指标叫**选择率（Selectivity）**——满足某条件的元组占总行数的比例 $s \in [0, 1]$。

设表 $R$ 有 $T(R)$ 行，列 $A$ 有 $V(R, A)$ 个不同取值（Cardinality / 基数）。在**均匀分布假设**下：

- 等值查询 `A = c`：$s(A = c) = \frac{1}{V(R, A)}$。
- 范围查询 `A > c`：$s(A > c) = \frac{A_{\max} - c}{A_{\max} - A_{\min}}$。
- 条件独立假设下的合取与析取：

$$
s(P_1 \land P_2) = s(P_1) \cdot s(P_2), \qquad s(P_1 \lor P_2) = s(P_1) + s(P_2) - s(P_1) \cdot s(P_2)
$$

**真实数据的陷阱：数据倾斜与列相关性**。假设汽车表 `car` 有 100,000 行，`brand` 与 `model` 各有 100 个不同取值，且每一款 `model` 只属于唯一一个 `brand`：
- 真实 `SELECT * FROM car WHERE brand = 'Toyota' AND model = 'Camry'` 命中约 $1000$ 行（选择率 `0.01`）。
- 独立性假设却把它算成 $s = \frac{1}{100} \times \frac{1}{100} = 0.0001$，仅估算 **10 行**（误差高达 **100 倍**！），直接诱使优化器误选 Nested-Loop Join 而非 Hash Join，引发性能灾难。

为了克服均匀假设，MySQL 8.0 / PostgreSQL 引入了**直方图（Histogram）**（`ANALYZE TABLE t UPDATE HISTOGRAM ON col WITH 100 BUCKETS;`）：
- **等宽/单值直方图（Singleton）**：当唯一值数 $\le$ 桶数时直接记录每个值的精确累计频率（Singleton）；
- **等高直方图（Equi-height）**：按数据排序分成等量行数的 $k$ 个桶，每个桶记录下界、上界、累计频率与桶内唯一值数，擅长刻画长尾与热点倾斜分布。

**等高直方图手算算例**：假设订单金额表有 $100{,}000$ 行，划分为 4 个等高桶（每桶占 $25\%$ 行数，即 $25{,}000$ 行）：

| 桶号 | 下界 $l_i$ | 上界 $u_i$ | 累计频率 | 桶内唯一值数 $d_i$ |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `1` | `40` | `0.25` | `40` |
| 2 | `41` | `100` | `0.50` | `60` |
| 3 | `101` | `500` | `0.75` | `400` |
| 4 | `501` | `10000` | `1.00` | `2000` |

若查询条件是 `WHERE amount BETWEEN 41 AND 70`，均匀全局假设会把整个值域 `[1, 10000]` 当成等密分布，算出选择率仅 $\frac{30}{10000} = 0.3\%$（约 **300 行**，误差高达 40 倍！）；而等高直方图精准定位到第 2 桶 `[41, 100]`，按桶内区间比例估算选择率：

$$
s \approx 0.25 \times \frac{70 - 41 + 1}{100 - 41 + 1} = 0.25 \times \frac{30}{60} = 12.5\% \quad (\text{约 } \mathbf{12{,}500\text{ 行}})
$$

此外，InnoDB 对统计信息默认采用**持久化采样**（`innodb_stats_persistent = ON`，默认随机抽取 `innodb_stats_persistent_sample_pages = 20` 个索引页估算表总行数与唯一值基数 `n_diff`），当单表经历批量导入、删掉一半数据后，若超过 10% 行变更阈值未触发自动重算，就会导致优化器拿着过期统计信息做出离谱计划，此时手动执行 `ANALYZE TABLE` 即可瞬间刷新采样（该操作仅持短暂读锁估算页样本，不扫描全表）。

### 代价公式与“弃用索引”的临界点

MySQL 8.0 的代价模型将总代价拆解为 I/O 代价与 CPU 代价（可在 `mysql.server_cost` 与 `mysql.engine_cost` 表查看并微调）：

$$
\text{Cost} = \text{io\_block\_read\_cost} \cdot N_{\text{pages}} + \text{row\_evaluate\_cost} \cdot N_{\text{rows}}
$$

（默认常数：`row_evaluate_cost = 0.1`，内存读页 `memory_block_read_cost = 0.25`，磁盘读页 `io_block_read_cost = 1.0`。）

**数值算账：为什么命中 10% 行时优化器就不走索引了？**
设表有 $T = 10^6$ 行、占 $P = 10{,}000$ 个聚簇页；某二级索引单页容纳 $L_s = 500$ 条记录。忽略树根非叶层常数：

- **全表扫描代价**：

$$
\text{Cost}_{\text{full}} = P \cdot 1.0 + T \cdot 0.1 = 10{,}000 + 100{,}000 = 110{,}000
$$

- **二级索引范围扫描 + 回表代价**（假设命中 $k = s \cdot T$ 行，最坏每次回表算 1 次随机页读）：

$$
\text{Cost}_{\text{idx}}(k) = \left\lceil \frac{k}{500} \right\rceil \cdot 1.0 + k \cdot (1.0 + 0.1)
$$

令 $\text{Cost}_{\text{idx}}(k) = \text{Cost}_{\text{full}}$，解得临界行数：

$$
k^* \approx \frac{110{,}000}{1.1 + 1/500} \approx \mathbf{99{,}819\text{ 行}} \quad (\text{选择率 } s^* \approx \mathbf{9.98\%})
$$

当选择率低于 `9.98%` 时走索引更快；一旦超过 `10%`，大量随机回表代价压倒顺序全表扫描，CBO 就会果断切回 `ALL`！（实际 Buffer Pool 命中率高时，随机页与内存页比值变化，MySQL 8.0 临界点通常落在 **10%~25%** 之间。）

## 四大 JOIN 算法：内存布局与 I/O 代价公式推导

设外层驱动表 $R$ 共占 $M$ 个页、含 $|R|$ 行；内层被驱动表 $S$ 共占 $N$ 个页、含 $|S|$ 行；分配给连接算子的缓冲内存为 $B$ 个页（通常让较小的表作驱动表 $M \le N$）。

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

**代入具体数字定量比较**（设 $M = 1{,}000$ 页 / $10^5$ 行，$N = 5{,}000$ 页 / $5\times 10^5$ 行，缓冲内存 $B = 102$ 页，即 100 页数据 + 2 页输入输出缓冲）：

1. **Simple NLJ（无索引）**：$M + |R| \cdot N = 1000 + 10^5 \times 5000 = \mathbf{5.00 \times 10^8}$ 次页读（直接超时崩溃！）。但若 $S$ 的连接键上有索引（Index NLJ），则是 $M + |R| \cdot h_S \approx 1000 + 10^5 \times 3$（且热页常驻内存），因此**小表驱动带索引大表依然极快**。
2. **Block Nested-Loop（BNL）**：把 $R$ 分成 $\lceil 1000 / 100 \rceil = 10$ 块装进 `join_buffer`，每块扫一次 $S$：

$$
\text{I/O}_{\text{BNL}} = M + \left\lceil \frac{M}{B - 2} \right\rceil \cdot N = 1000 + 10 \times 5000 = \mathbf{51{,}000\text{ 次}}
$$

3. **Grace Hash Join**（假设内存放不下整个小表 $R$ 的哈希表，须做 1 轮哈希分区溢盘 + 1 轮内存 Build-Probe）：分区读写各 1 遍 $2(M+N)$，归并探测再读 1 遍 $(M+N)$：

$$
\text{I/O}_{\text{GHJ}} = 3(M + N) = 3 \times 6000 = \mathbf{18{,}000\text{ 次}}
$$

（CPU 比较更是从 BNL 的 $O(|R|\cdot|S|)$ 骤降至线性 $O(|R|+|S|)$！若 $M \le B - 2$ 内存装得下，仅需 $M + N = 6000$ 次页读。MySQL 8.0.20 起已正式用 Hash Join 全面淘汰 BNL。）

4. **Sort-Merge Join（SMJ）**：两路外排序的遍数 $P(K) = 1 + \lceil \log_{B-1} \lceil K/B \rceil \rceil$。本题中 $\lceil 1000/102 \rceil = 10 \le 101$，故 $R$ 只需 **2 遍**排序；$\lceil 5000/102 \rceil = 50 \le 101$，故 $S$ 也只需 **2 遍**排序。排序总写读 $2(M \cdot 2 + N \cdot 2)$（若最后一遍直接归并输出则省去一次写回 $M+N$，即 $(2P - 1)(M + N) = 3 \times 6000 = \mathbf{18{,}000\text{ 次}}$，与 Grace Hash Join 同量级！）。若输入原本就由 B+ 树索引有序吐出，SMJ 更可低至 **$M + N = 6{,}000$ 次**，且结果天然有序。

## EXPLAIN 与 EXPLAIN ANALYZE 逐列精读

纸上推导最终要落到生产诊断工具上。执行 `EXPLAIN SELECT ...`（MySQL 8.0）会返回 12 列核心信息，下面拆解最关键的 6 列：

1. **`type`（访问类型，从最优到最差）**：
   - `system` / `const`：单行表，或通过主键/唯一索引等值命中至多 1 行（常量级）。
   - `eq_ref`：JOIN 中被驱动表通过主键/非空唯一索引与驱动表 1:1 匹配（黄金指标）。
   - `ref`：普通非唯一二级索引等值匹配。
   - `range`：索引范围扫描（`>`, `<`, `BETWEEN`, `IN`, 右前缀 `LIKE 'abc%'`）。
   - `index`：遍历整棵二级索引树（虽是全扫描，但通常比聚簇索引小很多，若覆盖查询即出现 `Using index`）。
   - `ALL`：全表扫描聚簇索引，大表线上见到通常须报警！
2. **`key_len`（实际使用到的索引字节长度，最可靠的联合索引诊断尺！）**：
   - `INT` = 4B，`BIGINT` = 8B，`DATE` = 3B，`DATETIME`（5.6.4+ 无小数秒）= 5B；
   - `VARCHAR(n)` 在 `utf8mb4` 下 = **`4n + 2`** 字节（2B 存实际变长长度）；`CHAR(n)` 在 `utf8mb4` 下 = **`4n`** 字节；
   - 若该列**允许为 `NULL`，额外 + 1 字节**！
   - 例：联合索引 `(a INT NOT NULL, b VARCHAR(10) NULL, c INT NOT NULL)`，`utf8mb4`。若 `EXPLAIN` 显示 `key_len = 4 + (40 + 2 + 1) = 47`，你立刻就能断定**只用到了 `(a, b)`，第 3 列 `c` 完全没参与索引定位**！
3. **`rows`**：优化器估算需要扫描的逻辑行数（越少越好，注意只是估算值）。
4. **`filtered`**：估算经过 `WHERE` 剩余条件过滤后留下的行百分比（如 `10.00` 表示 10%）。在多表 JOIN 中，扇出 `rows × filtered%` 直接决定下一张表的驱动规模。
5. **`Extra` 关键信号**：
   - `Using index`：命中覆盖索引，零回表（极佳）；
   - `Using index condition`：启用了 ICP 索引下推；
   - `Using where`：Server 层还要对引擎返回的行二次过滤；
   - `Using filesort`：无法直接利用索引顺序，需要在内存或磁盘临时排序（大结果集需优化）；
   - `Using temporary`：建立临时表处理 `GROUP BY`/`DISTINCT`/`UNION`（高危性能信号）；
   - `Using join buffer (hash join)`：被驱动表无索引，退化为哈希连接。

> [!IMPORTANT]
> `EXPLAIN` 显示的 `rows` 与 `filtered` 只是**优化器的猜测**！MySQL 8.0.18+ 与 PostgreSQL 均提供 **`EXPLAIN ANALYZE`**，它会**真正执行 SQL** 并同时打印“估算值 vs 实际值（actual time / rows / loops）”。一旦发现 `rows=10` 但 `actual rows=98000` 这种数量级失真，首要动作就是 `ANALYZE TABLE` 更新统计信息或创建直方图！

```sql
-- MySQL 8.0.18+ 示例：对比估算行数与真实执行耗时
EXPLAIN ANALYZE
SELECT o.order_id, o.amount
FROM orders o
JOIN user u ON u.user_id = o.user_id
WHERE o.status = 'PAID' AND o.created_at >= '2026-12-01';
```

预期输出片段（典型读法：缩进越深越先执行）：

```text
-> Nested loop inner join  (cost=1840.25 rows=420) (actual time=0.12..14.85 rows=398 loops=1)
    -> Index range scan on o using idx_status_created (status = 'PAID' and created_at >= '2026-12-01')
         (cost=642.10 rows=420) (actual time=0.04..4.21 rows=398 loops=1)
    -> Single-row index lookup on u using PRIMARY (user_id = o.user_id)
         (cost=1.85 rows=1) (actual time=0.02..0.02 rows=1 loops=398)
```

看懂这个树形输出只需盯三处：`actual time=首行耗时..总耗时(ms)`、`loops`（内表被驱动了 398 次）、以及 `rows`（估算 420 vs 实际 398，统计非常健康）。

### 实战案例：一张百万级订单慢查询的 `EXPLAIN` 调优前后对照

假设线上接口执行以下 SQL 耗时高达 **1.8 秒**：

```sql
SELECT o.order_id, o.user_id, o.amount, o.created_at
FROM orders o
WHERE o.status = 'PAID'
  AND DATE(o.created_at) = '2026-12-01'
ORDER BY o.amount DESC
LIMIT 20;
```

优化前执行 `EXPLAIN`（表 `orders` 约 120 万行，`status` 建有单列索引，`created_at` 有单列索引）：

| id | select_type | table | type | possible_keys | key | key_len | rows | filtered | Extra |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | SIMPLE | o | `ALL` | `idx_status` | `NULL` | `NULL` | `1184200` | `50.00` | `Using where; Using filesort` |

诊断一眼看穿三重病灶：
1. `DATE(o.created_at)` 对索引列套函数，直接废掉了 `idx_created_at`，导致 `possible_keys` 里甚至没有它；
2. `'PAID'` 状态占全表 50% 以上，远超回表临界点，于是优化器干脆放弃 `idx_status` 退回 `type=ALL` 全表扫描；
3. `Extra` 出现 `Using filesort`，还要对几十万命中行排序后取前 20 条。

**处方与改写**：① 把函数剥离，改写为半开时间区间 `[2026-12-01 00:00:00, 2026-12-02 00:00:00)`；② 若该日期范围仅占几千行，建立联合索引 `idx_status_created_amt(status, created_at, amount)`；③ 若进一步希望零排序且零回表，针对固定等值场景可把 `amount` 放进联合索引（按当天范围过滤 + 内存 Top-20 堆排序，远快于全表 filesort）。优化后再次查看 `EXPLAIN`：

| id | select_type | table | type | possible_keys | key | key_len | rows | filtered | Extra |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | SIMPLE | o | `range` | `idx_status_created_amt` | `idx_status_created_amt` | `23` | `3120` | `100.00` | `Using index condition; Using filesort` |

扫描行数从 **118 万行暴降至 3120 行**（降幅 99.7%），其中 `status`（`VARCHAR(4) utf8mb4 NOT NULL`，占 $4 \times 4 + 2 = 18\text{ B}$）与 `created_at`（`DATETIME NOT NULL`，占 $5\text{ B}$）之和恰好对应 **`key_len = 23`**，证明优化器完整用到了前两列；同时由于只对 `3120` 行做堆排取 `LIMIT 20`，MySQL 的 **Priority Queue Optimization** 无需落盘即可在内存数毫秒内完成（耗时从 **1800 ms 降至 4 ms**）。

> [!TIP]
> 当你想彻底看清 MySQL 物理优化器到底评估了哪些候选计划、为什么放弃某棵索引而选了另一棵，可以在会话内开启 **Optimizer Trace**：`SET optimizer_trace="enabled=on";`，跑完查询后执行 `SELECT TRACE FROM information_schema.optimizer_trace;`。JSON 输出会逐字列出全表扫描代价、每个索引的 `range_analysis` 代价和最终决策理由，比任何猜测都精确。

### MySQL `EXPLAIN` 与 SQLite `EXPLAIN QUERY PLAN` 差异

如果你在本地用 SQLite 做原型验证，可以用 `EXPLAIN QUERY PLAN SELECT ...` 查看树形物理计划。虽然 SQLite 不打印 `key_len` 和 `filtered`，但它会清晰区分 `SCAN table`（全表扫描）、`SEARCH table USING INDEX idx (col=?)`（索引定位）、`USING COVERING INDEX`（覆盖索引）以及 `USE TEMP B-TREE FOR ORDER BY`（等价于 MySQL 的 `Using filesort`）。熟悉这套跨引擎映射后，无论面对 MySQL、PostgreSQL（`EXPLAIN (ANALYZE, BUFFERS)`）还是 SQLite，你都能在十秒内读出瓶颈所在。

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

下面的 Python 脚本实现了本章两套核心代价模型：（1）比较全表扫描与二级索引回表在不同选择率下的成本并求精确临界点；（2）对比 Simple NLJ、Page NLJ、BNL、Grace Hash Join 与 Sort-Merge Join 的页 I/O 开销。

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 明明有索引，`EXPLAIN` 却显示 `type=ALL` | 选择率高于回表临界点（如 20% 以上），或统计信息陈旧失真导致 `rows` 误估 | 用 `EXPLAIN ANALYZE` 核对真实行数；若是统计偏了执行 `ANALYZE TABLE`；若确实命中率高考虑覆盖索引避免回表 |
| `JOIN` 时大表反而成了驱动表，耗时暴涨 | 过滤条件误写、关联列缺乏索引或相关列独立性假设让优化器误算小表基数 | 补全被驱动表连接键索引；必要时建立直方图，或作为最后手段用 `STRAIGHT_JOIN` 固定驱动顺序 |
| `EXPLAIN` 显示用了联合索引，但依然很慢 | 只看 `key` 没看 `key_len`，实际上只命中了最左第 1 列 | 精确手算 `key_len` 字节数，确认范围截断或类型不一致问题 |
| 在生产主库直接跑 `EXPLAIN ANALYZE` 导致故障 | **`EXPLAIN ANALYZE` 会真正执行整条 SQL！** 对百万行无索引慢查同样会打爆 CPU/IO | 先用普通 `EXPLAIN` 预判；`EXPLAIN ANALYZE` 只在从库、测试库或加严格超时保护时运行 |
| 盲目给 `ORDER BY` + `GROUP BY` 调大 `sort_buffer_size` 引发 OOM | `sort_buffer_size` 与 `join_buffer_size` 是**每个连接会话独享**的（非全局共享） | 优先靠索引消除 `filesort` 与临时表，会话级 buffer 保持适中（256KB~4MB） |

## 本章小结

本章揭开了优化器“看似玄学、实则算账”的决策内核：RBO 先用谓词下推、外连接化简、半连接展平等代数重写精简逻辑树；CBO 则依赖统计信息与直方图估算选择率，在 I/O 与 CPU 代价模型下权衡全表扫描与回表临界点，并在四大 JOIN 算子中根据内存 $B$ 与索引条件选择最优物理执行方案。线上调优永远遵循 `EXPLAIN → EXPLAIN ANALYZE → 针对性处方 → 压测回归` 的严谨闭环。

到这里，我们已经把“单条查询如何从关系代数走到硬盘页”完整打通。接下来的三章进入并发与可靠性的深水区：**如果写完一半数据库突然掉电怎么办？** 下一章深入事务 ACID、Undo/Redo 日志与 ARIES 崩溃恢复三阶段。

## 动手练习与思考题

1. **`key_len` 精确手算**：假设表 `t` 采用 `utf8mb4` 字符集，联合索引为 `idx(dept_id, code, created_at, flag)`，列定义为：
   `dept_id INT NOT NULL`, `code VARCHAR(16) NULL`, `created_at DATETIME NOT NULL`, `flag TINYINT NULL`。
   若 `EXPLAIN` 输出 `key_len = 79`，请问该查询最多用到了哪几列参与 B+ 树定位？请写出完整字节加法。

<details>
<summary>参考答案与解题思路</summary>

逐列计算 `key_len` 增量（MySQL 5.6.4+ 无小数秒 `DATETIME` 占 5B，`utf8mb4` 每字符最多 4B）：
- `dept_id INT NOT NULL`：$4\text{ B}$；
- `code VARCHAR(16) NULL`：$16 \times 4 + 2(\text{变长前缀}) + 1(\text{NULL标志}) = 67\text{ B}$；
- `created_at DATETIME NOT NULL`：$5\text{ B}$；
- `flag TINYINT NULL`：$1 + 1(\text{NULL标志}) = 2\text{ B}$。

累计：$4 + 67 = 71\text{ B}$，$71 + 5 = 76\text{ B}$，$76 + 2 = 78\text{ B}$！
（咦，如果 `key_len` 为 **76**，则用到了前 3 列 `dept_id, code, created_at`；如果真算出 `79`，只可能是 `dept_id` 或 `created_at` 也允许为 `NULL` 多了 1B！这提醒我们：`key_len` 永远等于所命中各列字节宽度的精确整数和，差 1 字节就意味着某列的 `NOT NULL` 定义或索引构成与你的印象不一致！）

</details>

2. **JOIN 算子选型计算**：假设有两张**无任何索引**的表：$R$ 占 $M = 80$ 页，$S$ 占 $N = 10{,}000$ 页，分配缓冲内存 $B = 102$ 页。请分别计算 BNL、内存 Hash Join（不溢盘）和 Grace Hash Join 的页 I/O 次数，并回答此时 MySQL 8.0.20+ 会直接选用哪种算法？

<details>
<summary>参考答案与解题思路</summary>

- 因为 $M = 80 \le B - 2 = 100$，**整个小表 $R$ 能一次性完全放进内存 `join_buffer`**！
- **BNL**：$M + \lceil 80/100 \rceil \cdot N = 80 + 1 \times 10000 = \mathbf{10{,}080\text{ 页读}}$，但 CPU 仍需对 $R$ 内全量行做嵌套比对（$O(|R|\cdot|S|)$）。
- **In-Memory Hash Join（不溢盘）**：用 $R$ 的 80 页直接在内存构建哈希表，流式扫一遍 $S$ 探测，总 I/O 同样仅 **$M + N = \mathbf{10{,}080\text{ 页读}}$**，但 CPU 探测降为 $O(|R| + |S|)$！
- **Grace Hash Join（无需溢盘）**：不需要多轮写盘分区。
因此 MySQL 8.0.20+ 会直接选用 **In-Memory Hash Join**（若 `join_buffer` 装不下才会退化为分片溢盘的 Grace Hash Join）。

</details>

3. **选择率独立性假设分析**：为什么把 `SELECT * FROM orders WHERE province = '浙江' AND city = '杭州'` 改成建直方图在 `province` 和 `city` 两个单列上，仍然可能严重低估结果集行数？真正的根治手段是什么？

<details>
<summary>参考答案与解题思路</summary>

单列直方图只能精确描述各自单列的边缘分布 $P(\text{province}=\text{浙江})$ 和 $P(\text{city}=\text{杭州})$，无法表达两列之间的**联合概率分布 / 强相关性**（城市杭州 100% 落在浙江省，条件概率 $P(\text{浙江} \mid \text{杭州}) = 1$ 而非边缘概率 $P(\text{浙江})$！）。优化器若仍按独立相乘，会把结果低估约 20~30 倍。根治手段是建立**多列扩展统计信息**（如 PostgreSQL 的 `CREATE STATISTICS s (dependencies, ndistinct, mcv) ON province, city FROM orders;`）或借助联合索引本身的采样基数信息。

</details>
