---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 1
series_title: 数据库
tags: [数据库, 关系代数, 范式设计, SQL]
title: 数据库 01 · 关系代数、范式设计与 SQL 执行全解析
summary: 学完你能把业务需求落成正确的 SQL，读懂执行顺序与 NULL 陷阱，判断表该怎么拆，并写出递归 CTE、窗口统计与可运行的排错脚本；附 SQLite 验证与面试速查。
---

## 本章目标与前置知识

这一章不要求你先成为数据库理论研究者。我们从程序员每天都会碰到的问题出发：为什么 `NOT IN` 明明写对了却一行都不返回？为什么 `LEFT JOIN` 加了条件就变成了内连接？一张大宽表到底该不该拆？窗口函数和递归 CTE 在真实业务里怎么写？关系代数、函数依赖、范式这些词会保留下来，但推导会默认折叠，主流程只讲“它解决什么问题、代码怎么写、排错看哪里”。

完成本章学习后，你应该能够：

- 把“选修了全部核心课程”“没有指导过学弟学妹的学生”这类全称/否定需求，写成正确的 `NOT EXISTS` 或 `GROUP BY + HAVING` 查询，并说清 `NOT IN` 遇到 `NULL` 为什么会翻车；
- 按 `FROM → WHERE → GROUP BY → HAVING → 窗口 → SELECT → DISTINCT → ORDER BY → LIMIT` 的逻辑流水线，定位“别名为什么不能用”“窗口函数为什么不能放 WHERE”这类问题；
- 用属性闭包和“必含列”方法求出一组候选键，判断表满足第几范式，并给出拆分方案与反范式取舍；
- 写出递归 CTE 遍历树形结构、用窗口函数做排名/同比/累计，并显式控制 `ROWS` 与 `RANGE` 帧；
- 在 SQLite 中复现本章示例，用 `EXPLAIN QUERY PLAN`、`PRAGMA`、`COUNT(*)` 对比等手段定位语义问题；
- 面试时能讲清关系模型、三值逻辑、范式与反范式、执行顺序和窗口帧差异，并手推一个候选键算例。

前置知识：具备集合（集合、子集、笛卡尔积）和布尔逻辑的基本概念，写过至少一种语言的简单程序即可。本章 SQL 示例均可在 SQLite 3.25+ 中直接复现（文末附完整 Python `sqlite3` 验证脚本），与 MySQL 8.0 / PostgreSQL 的差异会单独标注。

## 程序员视角：这章用在哪

**第一类场景是后端业务查询。** 你在 MyBatis、SQLAlchemy、Django ORM 或 Prisma 里写的每个查询，最终都会变成 SQL 发给数据库。列表页的筛选、权限过滤、订单与用户表的连接、报表里的分组与排行，全都逃不开本章内容。尤其是 `LEFT JOIN` 的 `ON` 与 `WHERE`、`NOT IN` 与 `NOT EXISTS` 的差别，线上出问题时往往不是“慢”，而是“结果悄悄错了”。

**第二类场景是表结构与数据迁移。** 当一张表既有学生信息、又有课程信息、还有选课成绩时，改一个系名要更新几万行、删掉最后一个学生会把课程信息一起带走，这就是更新异常。范式理论提供了一套判断“该不该拆、怎么拆不丢数据”的方法；而分库分表、数仓宽表、订单快照字段又经常需要有意反范式。面试官问“3NF 和 BCNF 有什么区别”，实际是在问你有没有做过表设计。

**第三类场景是数据分析和日常排错。** 递归 CTE 适合组织架构树、评论树、类目树和路径展开；窗口函数是排行榜、同比环比、累计金额、连续登录、分组取 Top-N 的默认工具。SQLite 则大量出现在客户端本地缓存、桌面应用、移动端和测试环境里，语法与 MySQL/PostgreSQL 高度相通，非常适合做本章实验。搜索、推荐系统里的 SQL 召回和离线报表，也会高频用到窗口去重、分组取 Top-N 和全称量词改写。

**可以先跳过什么？** 如果你现在只关心“把查询写对”，可以先跳过数学折叠块里的集合论形式定义、Armstrong 公理证明、除运算的等价推导；等你要设计表、准备面试、或排查一个由 `NULL`/窗口帧引起的怪问题时，再点开看。下面这些点值得先掌握：

- 业务查询：多表 JOIN、`LEFT JOIN` 过滤位置、`NOT EXISTS`、`GROUP BY + HAVING`；
- 报表统计：窗口函数排名、`LAG/LEAD`、累计求和与 `ROWS/RANGE` 帧；
- 表设计与迁移：候选键、1NF 到 BCNF、无损分解、约束与反范式；
- 排错：三值逻辑、聚合对 `NULL` 的处理、`ORDER BY` 缺失、方言差异；
- 面试与开源：MySQL/PostgreSQL/SQLite 的行为差异，以及在 MySQL、PostgreSQL、SQLite、Django、SQLAlchemy、dbt 项目里读 schema 和查询日志。

## 关系模型的数学本质：表是集合，不是文件

1970 年，E. F. Codd 在论文 *A Relational Model of Data for Large Shared Data Banks* 中，把数据从“带物理指针的网状/层次结构”抽象成一张张彼此独立的数学关系。日常工程里我们把表叫 Relation、行叫 Tuple、列叫 Attribute，但真正影响 SQL 行为的，是集合论的几条铁律。

### 表是集合，不是文件

关系是一个**集合**，所以它自带两条常被忽视的性质：

1. **行没有固有顺序**。任何不写 `ORDER BY` 的查询，语义上都不保证返回顺序。某次恰好按主键顺序返回，只是存储引擎扫描路径的副产品；索引变更、并行执行、数据迁移之后，顺序都可能变。
2. **纯关系里没有重复行**。但真实 SQL 引擎（MySQL、PostgreSQL、SQLite）为了省掉默认去重开销，采用的是**多重集（Bag/Multiset）**模型：只有显式主键、唯一约束或 `DISTINCT` 才强制去重。写业务 SQL 时不要假设“表里天然没有重复”。

这两条会直接变成线上 Bug：分页不写 `ORDER BY`，用户翻页时看到重复或漏行；用 `UNION ALL` 拼数据后忘记去重，报表总数翻倍；开发环境数据少，`DISTINCT` 看起来可有可无，上线后才发现重复。

### 键、外键与三类完整性约束

- **超键（Superkey）**：一组属性，任意两行在这组属性上的取值都不完全相同。它能唯一标识一行。
- **候选键（Candidate Key）**：极小的超键——删掉其中任意一个属性后，就不再能唯一标识行。一张表可以有多个候选键，例如学生表的 `stu_id` 和 `id_card`。
- **主键（Primary Key）**：设计者从候选键中选定的那一个。InnoDB 里主键还直接决定行在磁盘上的物理组织顺序（第 3 章聚簇索引）。
- **外键（Foreign Key）**：本表某列引用另一张表的候选键；允许为 `NULL`，但非空时必须能在被引用表中找到匹配值。

关系模型据此规定三类完整性约束：**实体完整性**（主键唯一且非空）、**参照完整性**（外键不产生悬空引用）、**用户定义完整性**（`NOT NULL`、`CHECK`、唯一约束等业务规则）。工程上，数据库约束是最后一道防线：应用层校验可能因为并发、脚本、后台导入被绕过，能用数据库约束兜住的规则尽量不要只写在业务代码里。

<details>
<summary>数学推导（可选看）：域、笛卡尔积、关系与键的形式定义</summary>

#### 域、笛卡尔积与关系

给定 n 个值集合 D_1, D_2, …, D_n，每个 D_i 称为一个**域**（Domain），表示某一类原子值的合法集合。例如 32 位整数域，或性别枚举 {'M', 'F'}。

n 个域的笛卡尔积是所有有序 n 元组的集合：

$$
D_1 \times D_2 \times \cdots \times D_n = \{(d_1, d_2, \dots, d_n) \mid d_i \in D_i,\ 1 \le i \le n\}
$$

一个 n 元关系 R 是该笛卡尔积的任意有限子集：

$$
R \subseteq D_1 \times D_2 \times \cdots \times D_n
$$

集合语义下，关系自动满足元组无序与元组唯一；SQL 引擎采用多重集语义，只有主键、唯一约束或 `DISTINCT` 才强制去重。

#### 键的形式定义

设关系模式为 R(A_1, A_2, …, A_n)，属性集为 U。

- 超键：K 是 U 的子集，满足任意两条不同元组在 K 上取值不同，即对任意 t_1 ≠ t_2 有 t_1[K] ≠ t_2[K]。
- 候选键：K 是超键，且对任意真子集 K' ⊂ K，K' 都不是超键。
- 主键：从候选键中选定的一个。
- 外键：R_1 中的属性组 F 引用 R_2 的候选键 K；对 R_1 中每条元组，若非空，则 t[F] 必在 R_2 的 K 列中存在匹配。

</details>

## 关系代数：优化器怎么“翻译”你的 SQL

关系代数是一套**封闭**的代数系统：输入是一到两个关系，输出仍是一个关系，所以运算可以任意嵌套。SQL 进入数据库内核后，会先被翻译成关系代数表达式树，再由逻辑优化器重写（谓词下推、连接顺序重排、子查询展平），最后交给代价优化器挑选物理执行计划。第 4 章会看到这些重写如何影响 `EXPLAIN`。

### 算子速查：SQL 背后的八个动作

| 算子 | 符号 | 对应 SQL | 典型场景与注意点 |
| :--- | :--- | :--- | :--- |
| 选择 | `σ` | `WHERE` / `ON` 中的过滤 | 按行过滤；`WHERE` 只保留条件为 TRUE 的行 |
| 投影 | `π` | `SELECT` 列裁剪（集合语义下还要 `DISTINCT`） | 少查列能减少 I/O 和回表；投影不保证去重 |
| 并 / 差 / 交 | `∪` / `-` / `∩` | `UNION` / `EXCEPT` / `INTERSECT` | 要求列数相同、类型兼容；MySQL 8.0.31+ 才有 `EXCEPT/INTERSECT`，更早版本用 `JOIN`/`NOT EXISTS` 改写 |
| 笛卡尔积 | `×` | `CROSS JOIN` 或不带条件的 JOIN | 行数相乘；漏写连接条件时的灾难来源 |
| θ 连接 / 自然连接 | `⋈` | `JOIN ... ON ...` / `NATURAL JOIN` | 先做笛卡尔积再过滤，是逻辑语义；物理执行不会真做笛卡尔积 |
| 外连接 | `⟕` `⟖` `⟗` | `LEFT / RIGHT / FULL OUTER JOIN` | 保留一侧失配行并补 `NULL`；`ON` 与 `WHERE` 语义不同 |
| 除 | `÷` | 双重 `NOT EXISTS` 或 `GROUP BY + HAVING` | “所有/全部”类需求；“选修了全部核心课”是典型场景 |

<details>
<summary>数学推导（可选看）：关系代数基本算子与派生算子的形式定义</summary>

设关系 R、S 的属性集分别为 U、V。五个基本算子是选择 σ、投影 π、并 ∪、差 -、笛卡尔积 ×（加上重命名 ρ），其余算子可由它们派生。

#### 选择与投影

$$
\sigma_{\theta}(R) = \{t \in R \mid \theta(t) = \text{true}\}
$$

$$
\pi_{L}(R) = \{t[L] \mid t \in R\}
$$

集合语义下投影自动去重；SQL 的 `SELECT` 需要 `DISTINCT` 才等价于 π。

#### 并、差与交

并和差要求 R 与 S **并相容**：列数相同且对应域兼容。

$$
R \cup S = \{t \mid t \in R \lor t \in S\}
$$

$$
R - S = \{t \mid t \in R \land t \notin S\}
$$

$$
R \cap S = R - (R - S)
$$

#### 笛卡尔积与连接

$$
R \times S = \{(t_R, t_S) \mid t_R \in R,\ t_S \in S\}
$$

其基数为 |R|·|S|，度为 deg(R) + deg(S)。

θ 连接是笛卡尔积后紧跟选择：

$$
R \bowtie_{\theta} S = \sigma_{\theta}(R \times S)
$$

自然连接 R ⋈ S 在所有同名公共属性上做等值匹配，并去掉重复列。

#### 外连接

内连接会丢弃失配元组。左外连接保留左侧所有元组，右侧失配位置补 `NULL`；右外连接与全外连接同理。

$$
R \mathbin{\bowtie_L} S, \qquad R \mathbin{\bowtie_R} S, \qquad R \mathbin{\bowtie_F} S
$$

</details>

### 除运算：用双重 NOT EXISTS 写“全部”需求

业务里“找出选修了全部核心课程的学生”听起来简单，手写 SQL 却很容易漏掉“零门核心课”的边界。关系代数用**除运算**描述它，工程上最稳的写法是**补集取反**：

> 先找出“漏选了某门核心课”的学生，再从“全体学生”里减掉他们。

写成 SQL 就是双重 `NOT EXISTS`：

```sql
SELECT s.stu_id, s.name
FROM student s
WHERE NOT EXISTS (                 -- 不存在这样的核心课
    SELECT 1 FROM course c
    WHERE c.is_core = 1
      AND NOT EXISTS (             -- 该学生没有选它
          SELECT 1 FROM enroll e
          WHERE e.stu_id = s.stu_id AND e.cid = c.cid
      )
);
```

注意起点必须是 `student` 表而不是 `enroll` 表。如果从 `enroll` 出发，那些一门课都没选的学生会直接消失；而数学上“选了全部 0 门核心课”对每个学生都成立（空真），当核心课表为空时，双重 `NOT EXISTS` 会返回全部学生，与定义一致。下面折叠块给出除运算的形式定义、等价推导和手算，想理解“为什么双重否定成立”时再展开。

<details>
<summary>数学推导（可选看）：除运算的定义、等价推导与手算</summary>

#### 定义

设关系 R 的属性集为 X ∪ Y（X 与 Y 不相交），关系 S 的属性集为 Y。除运算 R ÷ S 输出属性集为 X 的关系：

$$
R \div S = \{t \in \pi_{X}(R) \mid \forall s \in S,\ (t, s) \in R\}
$$

等价地，x ∈ R ÷ S 当且仅当 {x} × S ⊆ R。

#### 用基本算子等价表示

采用“补集取反”的思路：先造出所有“本来应该存在”的配对 π_X(R) × S，减去实际存在的 R，剩下的就是“漏选了某门课”的反例；投影出这些漏选的学生，再用全体学生减去他们：

$$
R \div S = \pi_{X}(R) - \pi_{X}\!\big((\pi_{X}(R) \times S) - R\big)
$$

#### 手算

设选课投影 R = π_{stu_id, cid}(enroll)，核心课程 S = π_{cid}(σ_{is_core=1}(course))：

- S = {C1, C2, C3}（3 门核心课）。
- R 包含：(101, C1), (101, C2), (101, C3), (101, C4), (102, C1), (102, C2), (102, C3), (103, C1), (103, C3), (104, C1), (104, C4)。
- π_X(R) = {101, 102, 103, 104}，π_X(R) × S 共 4 × 3 = 12 个配对。
- 做差集 (π_X(R) × S) - R，得到缺课配对：(103, C2), (104, C2), (104, C3)。
- 投影得不合格学生 {103, 104}，最终结果 {101, 102}。

边界：S 为空时，全称量词空真，每个学生都满足“选了全部 0 门核心课”，返回全部学生（前提是从 student 出发）。

</details>

## 函数依赖与范式：一张宽表该不该拆

为什么不能把所有字段塞进一张大宽表？除了磁盘冗余，更致命的是三类**更新异常**：插入异常（新课程还没有学生选，就无法录入课程信息）、删除异常（最后一名选课学生退课，课程学分信息跟着丢失）、修改异常（改一个系名要改几万行，漏改一行就数据不一致）。规范化理论用**函数依赖**把这些异常量化，并给出拆分规则。

### 先找候选键：属性闭包与“必含列”

给定一组函数依赖，求候选键的高效方法不是穷举所有依赖组合，而是计算**属性闭包**：从一组属性出发，不断用依赖把右侧属性并进来，看最后能不能覆盖全部属性。主流程记住三步：

1. **找必含列**：从未出现在任何依赖右侧的属性，必须出现在每个候选键里；
2. **算闭包**：从必含列出发，反复扫依赖，把能推出的属性并进来；覆盖全部属性就是超键；
3. **做极小化**：从超键里逐个尝试删属性，删掉后仍是超键的就不是候选键；最终得到候选键。

主属性是出现在任意候选键中的属性，其余是非主属性。这套方法在面试里几乎必考，下面折叠块给出 Armstrong 公理、闭包算法和一个完整手算。

<details>
<summary>数学推导（可选看）：Armstrong 公理、属性闭包算法与候选键手算</summary>

#### 函数依赖

在关系模式 R(U) 中，设 X, Y ⊆ U。若对 R 的任意合法实例、任意两条元组 t_1, t_2，只要 t_1[X] = t_2[X] 就必有 t_1[Y] = t_2[Y]，则称 X 函数决定 Y，记作 X → Y。若 Y ⊆ X，则称平凡函数依赖。

#### Armstrong 公理

给定函数依赖集 F，Armstrong 公理是推导所有逻辑蕴涵依赖（闭包 F^+）的可靠且完备的规则：

1. 自反律：若 Y ⊆ X ⊆ U，则 X → Y。
2. 增广律：若 X → Y 且 Z ⊆ U，则 XZ → YZ。
3. 传递律：若 X → Y 且 Y → Z，则 X → Z。

#### 属性闭包算法

初始化 result = X；反复扫描 F 中每条依赖 A → B，若 A ⊆ result，就把 B 并入 result，直到不再增长。判断 X 是否为超键，只需看 result 是否等于 U。

#### 手算算例

设 R(A, B, C, D, E)，F = {A → B, BC → D, D → E, E → C}。属性 A 从未出现在任何右侧，所以所有候选键必须包含 A。计算 {A}^+：初始 {A}，经 A → B 得 {A, B}，无法继续，故 A 不是键。再逐个加入右侧属性：

- {A, C}^+ = {A, C} → {A, B, C} → {A, B, C, D} → {A, B, C, D, E} = U。
- {A, D}^+ = {A, D} → {A, B, D} → {A, B, D, E} → {A, B, C, D, E} = U。
- {A, E}^+ = {A, E} → {A, B, E} → {A, B, C, E} → {A, B, C, D, E} = U。
- {A, B}^+ = {A, B} ≠ U。

单属性均不能决定 U，故候选键为 {A, C}、{A, D}、{A, E}。主属性为 A, C, D, E，非主属性只有 B。

</details>

### 1NF 到 BCNF：每一级在消除什么

| 范式 | 一句话判定 | 典型反例 | 工程动作 |
| :--- | :--- | :--- | :--- |
| 1NF | 每个属性都是原子值，不能是嵌套表、数组或逗号拼接串 | 把 `'C1,C2,C3'` 塞进一列 | 拆关联表，别用分隔符存多值 |
| 2NF | 在 1NF 上，非主属性不能只依赖候选键的一部分 | `enroll_bad(stu_id, cid, score, course_title)` 中 `cid → course_title` | 把只依赖部分键的属性拆到课程表 |
| 3NF | 在 2NF 上，非主属性不能传递依赖候选键；等价地，每个非平凡依赖 `X → A` 要么 X 是超键，要么 A 是主属性 | `stu_id → dept_id → dept_name` | 拆出部门表；或在报表场景接受冗余 |
| BCNF | 取消 3NF 的“主属性豁免”：每个非平凡依赖 `X → Y` 的左侧 X 都必须是超键 | 教师授课表 `R(S, C, T)` 中 `T → C`，但 T 不是超键 | 按决定因素拆表，接受可能的跨表约束检查 |

这里最容易混淆的是 3NF 与 BCNF 的差别：3NF 允许“决定因素不是超键，但被决定属性是主属性”的情况，BCNF 不允许。图 1-1 就是一个满足 3NF、不满足 BCNF 的经典例子：每名教师只教一门课（`T → C`），同一学生选同一门课只有一名授课教师（`SC → T`），候选键是 `{S, C}` 和 `{S, T}`。

```svg
<!-- caption: 图 1-1：违反 BCNF 的选课导师表与无损分解后的表结构对比 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arrow-1-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arrow-1-1-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arrow-1-1-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="270" rx="10" fill="var(--svg-bg)"/>

  <!-- 左侧：未分解关系（3NF 但非 BCNF） -->
  <rect x="24" y="28" width="290" height="214" rx="8" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <rect x="24" y="28" width="290" height="36" rx="8" fill="var(--svg-rose-soft)"/>
  <rect x="24" y="52" width="290" height="12" fill="var(--svg-rose-soft)"/>
  <text x="169" y="51" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-rose)">R(S, C, T) — 满足 3NF，违反 BCNF</text>

  <rect x="44" y="82" width="72" height="34" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="80" y="103" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">S (学生)</text>
  <rect x="133" y="82" width="72" height="34" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="169" y="103" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">C (课程)</text>
  <rect x="222" y="82" width="72" height="34" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="258" y="103" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">T (教师)</text>

  <!-- 依赖箭头 -->
  <path d="M 80 116 L 80 138 L 169 138 L 169 116" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <path d="M 125 138 L 125 154 L 258 154 L 258 119" fill="none" stroke="var(--svg-green)" stroke-width="1.4" marker-end="url(#arrow-1-1-g)"/>
  <text x="191" y="170" text-anchor="middle" font-size="11" fill="var(--svg-green)">{S, C} → T（候选键）</text>

  <path d="M 258 82 C 258 64, 169 64, 169 79" fill="none" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#arrow-1-1-r)"/>
  <text x="214" y="75" text-anchor="middle" font-size="10.5" fill="var(--svg-rose)">T → C（T 非超键！）</text>

  <rect x="44" y="185" width="250" height="42" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="169" y="203" text-anchor="middle" font-size="11" fill="var(--svg-ink)">异常：每位新入职教师 T 若无学生选课，</text>
  <text x="169" y="219" text-anchor="middle" font-size="11" fill="var(--svg-muted)">无法单独记录“T 讲授课程 C”</text>

  <!-- 中间转换箭头 -->
  <line x1="322" y1="135" x2="404" y2="135" stroke="var(--svg-accent)" stroke-width="2.2" marker-end="url(#arrow-1-1)"/>
  <text x="363" y="119" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">按 T → C 分解</text>
  <text x="363" y="156" text-anchor="middle" font-size="11" fill="var(--svg-muted)">R1 ∩ R2 = {T}</text>
  <text x="363" y="172" text-anchor="middle" font-size="11" fill="var(--svg-green)">T 是 R1 的超键</text>

  <!-- 右侧：分解后的两张表 -->
  <rect x="414" y="28" width="322" height="96" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <rect x="414" y="28" width="322" height="30" rx="8" fill="var(--svg-green-soft)"/>
  <rect x="414" y="48" width="322" height="10" fill="var(--svg-green-soft)"/>
  <text x="575" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-green)">R1(T, C) — 教师授课表（BCNF）</text>
  <rect x="456" y="72" width="90" height="32" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="501" y="92" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">T (PK)</text>
  <line x1="546" y1="88" x2="600" y2="88" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arrow-1-1-g)"/>
  <text x="573" y="81" text-anchor="middle" font-size="10.5" fill="var(--svg-green)">T → C</text>
  <rect x="604" y="72" width="90" height="32" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="649" y="92" text-anchor="middle" font-size="12" fill="var(--svg-ink)">C (课程)</text>

  <rect x="414" y="142" width="322" height="100" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <rect x="414" y="142" width="322" height="30" rx="8" fill="var(--svg-green-soft)"/>
  <rect x="414" y="162" width="322" height="10" fill="var(--svg-green-soft)"/>
  <text x="575" y="162" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-green)">R2(S, T) — 学生选师表（BCNF）</text>
  <rect x="456" y="185" width="90" height="32" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="501" y="205" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">S (PK)</text>
  <rect x="604" y="185" width="90" height="32" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="649" y="205" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">T (PK/FK)</text>
  <text x="575" y="233" text-anchor="middle" font-size="11" fill="var(--svg-amber)">代价：跨表依赖 {S, C} → T 需 JOIN 后校验</text>
</svg>
```

### 无损分解与函数依赖保持

把大表拆小绝不能“拆坏”。好的分解要同时看两条性质：

1. **无损连接性**：拆成 R1、R2 后，自然连接必须精确还原原关系，不能多出虚假元组，也不能丢行。二元分解的充要条件是：R1 与 R2 的交集属性必须是其中至少一张表的超键。
2. **函数依赖保持性**：原有业务约束最好能在各自单表内独立检查；若拆完后原来的依赖跨了两张表，应用层就必须联表校验。

图 1-1 的经典结论是：**任何关系模式都一定存在既无损又保持依赖的 3NF 分解，但未必存在同时满足无损与保持依赖的 BCNF 分解**。图中拆成 R1(T, C) 与 R2(S, T) 后，交集 `{T}` 是 R1 的超键，因此无损；但依赖 `SC → T` 被拆散到两张表，应用层必须加锁联表检查，否则会出现“同一学生选同一门课的两位老师”。折叠块里有完整的公式化表述与反例分析。

<details>
<summary>数学推导（可选看）：无损连接的充要条件、依赖保持与 BCNF 反例</summary>

对一个关系模式 R，分解为 R1、R2 后：

1. **无损连接性**：要求自然连接精确还原原关系，即 R = π_{R1}(R) ⋈ π_{R2}(R)。二元分解的充要条件是：

$$
(R_1 \cap R_2) \to R_1 \quad \text{or} \quad (R_1 \cap R_2) \to R_2 \quad (\text{holds in } F^+)
$$

2. **依赖保持性**：设 F_i 是 F^+ 在 R_i 上的投影。若 (F_1 ∪ F_2)^+ = F^+，则原有业务约束都能在各自单表内独立检查。

#### 教师授课表反例

R(S, C, T)，每名教师只教一门课（T → C），同一学生选同一门课只有一名授课教师（SC → T）。候选键是 {S, C} 和 {S, T}，主属性为 S, C, T，非主属性为空，因此 R 满足 3NF；但 T → C 中 T 不是超键，违反 BCNF。

按 T → C 分解为 R1(T, C) 与 R2(S, T)：交集 {T} 是 R1 的超键，分解无损；但 SC → T 跨表，无法在单表上保持，因此该 BCNF 分解不保持依赖。若坚持保持依赖，只能保留 3NF 并在应用层对 SC → T 做联表校验。

</details>

工程实践里还会有意做**反范式化**：订单详情表冗余 `unit_price` 和 `product_title` 快照，既满足“历史订单价格不随商品调价变化”的业务语义，又避免高频查询跨表 JOIN。反范式不是偷懒，而是显式的权衡：用少量冗余换查询延迟和语义稳定，同时用同步任务或事件保证一致性。

## SQL 逻辑执行顺序与 NULL 三值逻辑

SQL 是声明式语言：你把 `SELECT` 写在第一行，但数据库内核不会先执行它。很多“诡异”问题的根源，都在于没理解它的逻辑执行流水线。

### 写 SQL 的顺序 ≠ 执行顺序

```svg
<!-- caption: 图 1-2：SQL 书写顺序（左）与内核逻辑执行顺序（右）对照图 -->
<svg viewBox="0 0 760 330" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-1-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-1-2-m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="330" rx="10" fill="var(--svg-bg)"/>

  <!-- 左栏：书写顺序 -->
  <text x="145" y="28" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-muted)">SQL 书写顺序</text>
  <rect x="55" y="42" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="60" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">SELECT [DISTINCT]</text>
  <rect x="55" y="77" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="95" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">FROM / JOIN ... ON</text>
  <rect x="55" y="112" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="130" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">WHERE</text>
  <rect x="55" y="147" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="165" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">GROUP BY</text>
  <rect x="55" y="182" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="200" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">HAVING</text>
  <rect x="55" y="217" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="235" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">WINDOW (OVER ...)</text>
  <rect x="55" y="252" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="270" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">ORDER BY</text>
  <rect x="55" y="287" width="180" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="145" y="305" text-anchor="middle" font-size="12" font-family="monospace" fill="var(--svg-ink)">LIMIT / OFFSET</text>

  <!-- 右栏：逻辑执行流水线 -->
  <text x="530" y="28" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-accent)">逻辑执行顺序（9 步流水线）</text>

  <rect x="360" y="42" width="340" height="24" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="530" y="58" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-ink)">1. FROM / JOIN / ON  （笛卡尔积 + 连接过滤 + 外连接补 NULL）</text>

  <line x1="530" y1="66" x2="530" y2="73" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="74" width="340" height="24" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="530" y="90" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">2. WHERE  （行级过滤，无别名、无聚合、无窗口结果）</text>

  <line x1="530" y1="98" x2="530" y2="105" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="106" width="340" height="24" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="530" y="122" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">3. GROUP BY  （按分组键折叠行）</text>

  <line x1="530" y1="130" x2="530" y2="137" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="138" width="340" height="24" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="530" y="154" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">4. HAVING  （组级聚合过滤）</text>

  <line x1="530" y1="162" x2="530" y2="169" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="170" width="340" height="24" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="530" y="186" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-ink)">5. WINDOW 函数计算  （不折叠行，在分组聚合之后执行）</text>

  <line x1="530" y1="194" x2="530" y2="201" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="202" width="340" height="24" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="530" y="218" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-ink)">6. SELECT 投影计算  （列别名此刻才诞生）</text>

  <line x1="530" y1="226" x2="530" y2="233" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="234" width="340" height="24" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="530" y="250" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">7. DISTINCT  （移除重复投影行）</text>

  <line x1="530" y1="258" x2="530" y2="265" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="266" width="340" height="24" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="530" y="282" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">8. ORDER BY  （可使用 SELECT 列别名）</text>

  <line x1="530" y1="290" x2="530" y2="297" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr-1-2)"/>
  <rect x="360" y="298" width="340" height="24" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="530" y="314" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">9. LIMIT / OFFSET  （截取最终结果页）</text>

  <!-- 关键错位连线 -->
  <path d="M 235 56 C 295 56, 295 214, 357 214" fill="none" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr-1-2-m)"/>
  <path d="M 235 91 C 285 91, 285 54, 357 54" fill="none" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-1-2)"/>
  <path d="M 235 126 C 270 126, 270 86, 357 86" fill="none" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="3 3" marker-end="url(#arr-1-2-m)"/>
  <path d="M 235 231 C 300 231, 300 182, 357 182" fill="none" stroke="var(--svg-amber)" stroke-width="1.4" stroke-dasharray="3 3" marker-end="url(#arr-1-2-m)"/>
</svg>
```

上图右侧是逻辑执行顺序，主流程记住四个结论就够了：

- `FROM / JOIN / ON` 最先执行，所以 `WHERE` 里看不到 `SELECT` 列的别名，也看不到聚合结果和窗口结果；
- `GROUP BY` 把行折叠后，`HAVING` 才能过滤组；`SELECT` 中的列别名到第 6 步才诞生，`ORDER BY` 在第 8 步，所以 `ORDER BY` 可以用别名；
- 窗口函数在第 5 步执行，晚于 `GROUP BY`、早于 `SELECT` 投影，因此窗口函数不能直接写进 `WHERE`，需要在外层子查询或 CTE 里再过滤；
- `LIMIT` 最后执行，深分页会先扫描并丢弃前面大量行，优化思路见第 3 章。

方言提示：MySQL 和 SQLite 允许在 `GROUP BY`/`HAVING` 中引用 `SELECT` 别名，PostgreSQL 与标准 SQL 会报列不存在；跨库可移植的写法是外层包一层 CTE/子查询，而不是赌引擎宽松。还要区分**逻辑执行顺序**与**物理执行顺序**：优化器可以安全地把过滤条件“下推”到扫描索引时提前执行，但最终结果必须严格等价于这条逻辑流水线。

### NULL 三值逻辑：四个线上高频坑

`NULL` 不是空字符串，也不是数字 0，它表示**未知或缺失**。普通比较运算符（`=`、`<>`、`<`、`>`）只要有一侧是 `NULL`，结果既不是 TRUE 也不是 FALSE，而是第三个真值 **UNKNOWN**。SQL 的布尔逻辑因此是三值逻辑：

| p | q | p AND q | p OR q | NOT p |
| :--- | :--- | :--- | :--- | :--- |
| TRUE | UNKNOWN | UNKNOWN | TRUE | FALSE |
| FALSE | UNKNOWN | FALSE | UNKNOWN | TRUE |
| UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |

三值逻辑是线上 Bug 高发区，下面四条尤其常见：

1. **`WHERE` 只保留 TRUE**，FALSE 和 UNKNOWN 都会被丢弃。因此 `score <> 90` 不会返回 `score IS NULL` 的记录；判断空值必须用 `IS NULL` / `IS NOT NULL`。空值安全等值在 MySQL 用 `<=>`，SQLite 支持 `IS`，标准 SQL 与 PostgreSQL 用 `IS NOT DISTINCT FROM`。
2. **`NOT IN` 遇到一个 `NULL` 就全军覆没**。`x NOT IN (101, 102, NULL)` 等价于 `(x <> 101) AND (x <> 102) AND (x <> NULL)`，最后一项是 UNKNOWN，整式只可能为 UNKNOWN 或 FALSE，于是查询静默返回 0 行。正确做法是 `NOT EXISTS`，或者子查询里显式 `WHERE col IS NOT NULL`（推荐前者，优化器更容易生成 Anti-Join）。
3. **外连接中 `ON` 与 `WHERE` 语义不同**。`LEFT JOIN` 的 `ON` 条件只决定右表行能否配对成功，失配时左表行仍然保留并补 `NULL`；写在 `WHERE` 里的右表条件在补 `NULL` 之后执行，会把左表失配行过滤掉，使 `LEFT JOIN` 退化为 `INNER JOIN`。
4. **聚合函数对 `NULL` 的处理不对称**：`COUNT(*)` 统计所有行（含全 `NULL` 行），而 `COUNT(col)`、`SUM(col)`、`AVG(col)`、`MIN/MAX` 先剔除 `NULL` 再计算。例如课程 C3 有 3 条选课记录，其中 1 条成绩为 `NULL`、另两条为 95 和 90，则 `COUNT(*) = 3`、`COUNT(score) = 2`、`AVG(score) = 92.5`，而不是 185 除以 3。

## 现代 SQL 利器：递归 CTE 与窗口函数

### 递归 CTE：在 SQL 里遍历树

`WITH RECURSIVE` 允许查询引用自身，由**锚成员**和**递归成员**通过 `UNION ALL` 连接。求值过程是一个不动点迭代：先执行锚成员得到第 0 轮工作集，再用上一轮结果执行递归成员，直到不再产生新行为止。MySQL 8.0、PostgreSQL、SQLite 3.8.3+ 都支持。

最常踩的坑是**环**：如果 A 的父节点指向 B、B 的父节点又指向 A，`UNION ALL` 会无限迭代，直到触达引擎递归深度限制（MySQL `cte_max_recursion_depth` 默认 1000；PostgreSQL 可用 `CYCLE` 子句检测）。工程上通常在递归里维护一个路径列（如 `path || '/' || id`），并在递归条件里判断新节点是否已出现在路径中；同时限制最大深度作为兜底。

### 窗口函数：不折叠行的跨行计算

`GROUP BY` 的代价是**行折叠**：每组多行变成一行，明细丢失。窗口函数通过 `OVER (PARTITION BY ... ORDER BY ... frame_clause)` 在保留全部明细行的前提下做跨行计算，常见三类：

- **排名类**：`ROW_NUMBER()` 严格递增 1,2,3,4；`RANK()` 并列跳号 1,1,3,4；`DENSE_RANK()` 并列不跳号 1,1,2,3；
- **偏移类**：`LAG(col, n, default)` 读取前第 n 行，`LEAD` 读取后第 n 行，适合同比、环比和会话切分；
- **聚合滑窗类**：`SUM/AVG/COUNT OVER (...)`，配合帧子句做累计求和与移动平均。

这里最容易踩的是**默认帧边界**：只要写了 `ORDER BY`，标准 SQL 的默认帧是 `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`，按排序键值把并列行视为同一对等组，而不是按物理行偏移的 `ROWS`。当两人都考 92 分时，`SUM(score)` 的 `RANGE` 帧会把并列 92 分一起纳入当前行的窗口，第一行的累计和直接变成 184；做严格逐行流水累计时必须显式写 `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`。第 3 章后面的可运行脚本会用同一份数据把两种帧的输出并排打印出来。

## 完整可运行验证：建表、关系除法、三值逻辑与窗口函数

以下 Python 脚本使用标准库 `sqlite3` 在内存数据库中完整复现本章示例：外键约束建表、关系除法、`NULL` 下 `NOT IN` 陷阱对比、聚合空值语义、递归 CTE 部门树以及 `ROWS` 与 `RANGE` 帧差异。直接保存为 `ch01_demo.py` 运行即可。

```python
import sqlite3

conn = sqlite3.connect(":memory:")
conn.execute("PRAGMA foreign_keys = ON;")

conn.executescript("""
CREATE TABLE dept (
    dept_id   INTEGER PRIMARY KEY,
    dept_name TEXT NOT NULL,
    parent_id INTEGER REFERENCES dept(dept_id)
);
CREATE TABLE student (
    stu_id    INTEGER PRIMARY KEY,
    name      TEXT NOT NULL,
    dept_id   INTEGER NOT NULL REFERENCES dept(dept_id),
    mentor_id INTEGER REFERENCES student(stu_id)
);
CREATE TABLE course (
    cid     TEXT PRIMARY KEY,
    title   TEXT NOT NULL,
    is_core INTEGER NOT NULL CHECK (is_core IN (0, 1)),
    credits INTEGER NOT NULL CHECK (credits > 0)
);
CREATE TABLE enroll (
    stu_id INTEGER NOT NULL REFERENCES student(stu_id),
    cid    TEXT NOT NULL REFERENCES course(cid),
    score  INTEGER CHECK (score BETWEEN 0 AND 100),
    term   TEXT NOT NULL,
    PRIMARY KEY (stu_id, cid)
);

INSERT INTO dept VALUES
    (1, '工学院', NULL),
    (2, '计算机系', 1),
    (3, '软件工程教研室', 2),
    (4, '数据科学教研室', 2),
    (5, '数学系', 1);

INSERT INTO student VALUES
    (101, '林澈', 3, NULL),
    (102, '苏晚', 3, 101),
    (103, '周屿', 4, 101),
    (104, '许诺', 5, 102);

INSERT INTO course VALUES
    ('C1', '数据结构', 1, 4),
    ('C2', '操作系统', 1, 4),
    ('C3', '数据库系统', 1, 3),
    ('C4', '可视化导论', 0, 2);

INSERT INTO enroll VALUES
    (101, 'C1', 92, '2026S1'),
    (101, 'C2', 88, '2026S1'),
    (101, 'C3', 95, '2026S1'),
    (101, 'C4', 86, '2026S1'),
    (102, 'C1', 92, '2026S1'),
    (102, 'C2', 79, '2026S1'),
    (102, 'C3', 90, '2026S1'),
    (103, 'C1', 85, '2026S1'),
    (103, 'C3', NULL, '2026S1'),
    (104, 'C1', 76, '2026S1'),
    (104, 'C4', 94, '2026S1');
""")

def run(title, sql):
    print(f"=== {title} ===")
    for row in conn.execute(sql):
        print(row)

# 1. 关系除法：选修了全部核心课（is_core=1）的学生
run("Q1 关系除法（双重 NOT EXISTS）", """
SELECT s.stu_id, s.name
FROM student s
WHERE NOT EXISTS (
    SELECT 1 FROM course c
    WHERE c.is_core = 1
      AND NOT EXISTS (
          SELECT 1 FROM enroll e
          WHERE e.stu_id = s.stu_id AND e.cid = c.cid
      )
)
ORDER BY s.stu_id;
""")

# 2. NULL 三值逻辑陷阱：没有指导过任何学弟学妹的学生
run("Q2a 错误写法：NOT IN 含 NULL", """
SELECT stu_id, name FROM student
WHERE stu_id NOT IN (SELECT mentor_id FROM student);
""")
run("Q2b 正确写法：NOT EXISTS", """
SELECT s.stu_id, s.name FROM student s
WHERE NOT EXISTS (
    SELECT 1 FROM student m WHERE m.mentor_id = s.stu_id
)
ORDER BY s.stu_id;
""")

# 3. 聚合函数对 NULL 的处理差异
run("Q3 C3 课程聚合（含 1 条 NULL 成绩）", """
SELECT cid, COUNT(*) AS rows_all, COUNT(score) AS rows_scored,
       ROUND(AVG(score), 2) AS avg_score
FROM enroll WHERE cid = 'C3' GROUP BY cid;
""")

# 4. 递归 CTE：展开部门树路径
run("Q4 递归 CTE 部门树", """
WITH RECURSIVE dept_tree(dept_id, dept_name, depth, path) AS (
    SELECT dept_id, dept_name, 0, dept_name
    FROM dept WHERE parent_id IS NULL
    UNION ALL
    SELECT d.dept_id, d.dept_name, t.depth + 1, t.path || ' / ' || d.dept_name
    FROM dept d JOIN dept_tree t ON d.parent_id = t.dept_id
)
SELECT dept_id, depth, path FROM dept_tree ORDER BY depth, dept_id;
""")

# 5. 窗口函数：对比三种排名与 ROWS / RANGE 帧差异
run("Q5 窗口函数 C1 课程排名与累计和", """
SELECT e.cid, s.name, e.score,
    ROW_NUMBER() OVER (PARTITION BY e.cid ORDER BY e.score DESC, s.stu_id) AS rn,
    RANK()       OVER (PARTITION BY e.cid ORDER BY e.score DESC) AS rnk,
    DENSE_RANK() OVER (PARTITION BY e.cid ORDER BY e.score DESC) AS drnk,
    LAG(e.score, 1) OVER (PARTITION BY e.cid ORDER BY e.score DESC, s.stu_id) AS prev_score,
    SUM(e.score) OVER (PARTITION BY e.cid ORDER BY e.score DESC, s.stu_id
                       ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS sum_rows,
    SUM(e.score) OVER (PARTITION BY e.cid ORDER BY e.score DESC
                       RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS sum_range
FROM enroll e JOIN student s ON s.stu_id = e.stu_id
WHERE e.cid = 'C1'
ORDER BY rn;
""")
```

预期输出如下（已通过 SQLite 引擎实跑校验）：

```text
=== Q1 关系除法（双重 NOT EXISTS） ===
(101, '林澈')
(102, '苏晚')
=== Q2a 错误写法：NOT IN 含 NULL ===
=== Q2b 正确写法：NOT EXISTS ===
(103, '周屿')
(104, '许诺')
=== Q3 C3 课程聚合（含 1 条 NULL 成绩） ===
('C3', 3, 2, 92.5)
=== Q4 递归 CTE 部门树 ===
(1, 0, '工学院')
(2, 1, '工学院 / 计算机系')
(5, 1, '工学院 / 数学系')
(3, 2, '工学院 / 计算机系 / 软件工程教研室')
(4, 2, '工学院 / 计算机系 / 数据科学教研室')
=== Q5 窗口函数 C1 课程排名与累计和 ===
('C1', '林澈', 92, 1, 1, 1, None, 92, 184)
('C1', '苏晚', 92, 2, 1, 1, 92, 184, 184)
('C1', '周屿', 85, 3, 3, 2, 92, 269, 269)
('C1', '许诺', 76, 4, 4, 3, 85, 345, 345)
```

观察 Q5 最后两列：林澈与苏晚并列 92 分，`sum_rows` 严格逐行累加为 92、184、269、345，而默认的 `sum_range` 第一行直接算成了并列对等组之和 184。这是“默认帧是 RANGE 不是 ROWS”最直观的证据。

## 面试高频与速查

**Q：`NOT IN` 为什么会返回空集？和 `NOT EXISTS` 有什么区别？**

A：`NOT IN` 的子查询结果里只要有一个 `NULL`，`x <> NULL` 就是 UNKNOWN，整个 `AND` 条件无法为 TRUE，查询返回 0 行。`NOT EXISTS` 只判断“是否存在匹配行”，不三值比较，NULL 不会污染结果；而且优化器更容易把它转成 Anti-Join。子查询列有 `NOT NULL` 约束时 `NOT IN` 才安全。

**Q：`LEFT JOIN` 为什么有时候变成了 `INNER JOIN`？**

A：把右表的过滤条件写进了 `WHERE`。`LEFT JOIN` 先补 `NULL` 再执行 `WHERE`，右表无匹配的行在 `WHERE` 中比较 `NULL` 得到 UNKNOWN，被过滤掉。右表条件应放到 `ON` 里；`WHERE` 里只放左表条件和 `IS NULL` 判空。

**Q：`COUNT(*)`、`COUNT(col)`、`AVG(col)` 的口径差异？**

A：`COUNT(*)` 数行数，包含全 NULL 行；`COUNT(col)` 只数该列非 NULL 的行；`AVG(col)` 的分母是非 NULL 行数。统计口径不同，报表数字就会不同，面试和线上对账都要先对齐口径。

**Q：为什么 `WHERE` 里不能用 `SELECT` 的别名？为什么窗口函数不能直接放 `WHERE`？**

A：逻辑执行顺序是 `FROM → WHERE → GROUP BY → HAVING → WINDOW → SELECT → DISTINCT → ORDER BY → LIMIT`。`WHERE` 执行时 `SELECT` 别名和窗口结果都还没产生；需要先在外层子查询/CTE 中计算，再在外层过滤。

**Q：3NF 和 BCNF 的区别？什么时候反范式？**

A：3NF 允许“决定因素不是超键，但被决定属性是主属性”；BCNF 要求每个非平凡依赖的左侧都是超键。BCNF 更严格，但可能不保持函数依赖。反范式用于快照字段、报表宽表、高频 JOIN 场景，用冗余换查询性能和语义稳定，代价是一致性维护。

**Q：除运算/“选了全部课程”怎么用 SQL 写？**

A：优先用双重 `NOT EXISTS`：先找“存在一门核心课没选”的学生，再取反。若用 `JOIN + GROUP BY + HAVING`，要处理“核心课表为空时返回全部学生”和“选课表允许重复”两个边界，否则会出现 0 行或重复计数导致假阳性。

**Q：窗口函数的 `ROWS` 和 `RANGE` 有什么区别？**

A：`ROWS` 按物理行偏移，`RANGE` 按排序键值把并列行归为同一对等组。默认帧是 `RANGE ... CURRENT ROW`，有并列值时累计和会跳变；做逐行累计必须显式写 `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`。

**Q：没有 `ORDER BY` 的查询能保证顺序吗？**

A：不能。关系是集合，SQL 只保证结果集语义，不保证返回顺序。分页、导出、增量同步都必须显式排序，并且最好加上唯一列做 tie-breaker，否则并列值在不同执行计划下顺序不稳定。

### 一句话记住

- 没有 `ORDER BY` 就没有顺序；没有 `DISTINCT`/唯一约束就没有“天然不重复”。
- `NULL` 不是空串也不是 0，比较结果是 UNKNOWN，`WHERE` 会把它丢掉。
- 全称/否定需求优先用 `NOT EXISTS`，别赌 `NOT IN` 里没有 `NULL`。
- 先 `FROM/WHERE`，后 `GROUP BY/HAVING`，再窗口，再 `SELECT`，最后 `ORDER BY/LIMIT`。
- 范式解决更新异常，反范式解决查询性能，两者都要能说出取舍。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| `NOT IN (SELECT ...)` 永远返回空集 | 子查询结果混入至少一个 `NULL`，三值逻辑把整条谓词压为 UNKNOWN | 改用 `NOT EXISTS`；或在子查询里显式加 `WHERE col IS NOT NULL`（推荐前者，便于生成 Anti-Join） |
| `LEFT JOIN` 查不出右侧无匹配的记录 | 右表过滤条件（如 `AND r.status = 'OK'`）误写进 `WHERE`，把补 `NULL` 的左表行过滤掉 | 右表过滤条件下移到 `ON`；`WHERE` 只保留左表条件与 `IS NULL` 判空 |
| SQLite 外键约束完全不生效 | SQLite 出于历史兼容默认关闭外键检查 | 每个连接建立后执行 `PRAGMA foreign_keys = ON;`；MySQL/PostgreSQL 则检查引擎与建表语句 |
| 窗口累计和出现跳变（首行即包含多行） | 省略帧子句且含 `ORDER BY` 时默认 `RANGE`，把并列值视为同一对等组 | 显式声明 `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` |
| 递归 CTE 跑满内存或报超过最大深度 | 层级数据存在自环或双向环，且未做路径去重 | 用 `path` 字符串或 PostgreSQL `CYCLE` 检测截断环路，并限制最大 `depth` |
| 窗口函数结果写在 `WHERE` 里直接报错 | 窗口在 `WHERE`/`HAVING` 之后才计算 | 包一层子查询或 CTE，在外层按窗口结果过滤 |
| `GROUP BY` 查询报“非聚合列不在 GROUP BY 中” | MySQL 8.0 默认开启 `ONLY_FULL_GROUP_BY`，PostgreSQL 一直严格 | 把非分组列放进 `GROUP BY`、改用聚合函数（如 `MAX`），或先聚合再 JOIN |
| 分页/导出结果重复或漏行 | 缺少稳定 `ORDER BY`，或只按非唯一列排序 | 加唯一列作为 tie-breaker；深分页改用游标（第 3 章） |

### 排错命令与定位步骤

定位 SQL 语义问题，先别猜，按下面顺序把“实际发出的 SQL”和“实际返回的数据”拿到手：

1. **打印 ORM 真正发出的 SQL**。Python `sqlite3` 可用 `conn.set_trace_callback(print)`；SQLAlchemy 可开 `echo=True`；Django 可配置 `django.db.backends` 的 SQL 日志。很多“ORM 写错了”其实是生成了一条你没预料到的 `LEFT JOIN` 或 `IN`。
2. **在最小数据上复现**。把相关表和几行数据放进 `:memory:` SQLite，确认 `COUNT(*)`、`COUNT(col)`、`AVG` 和 `NOT IN` 的真实输出，再回到线上表验证。
3. **看执行计划**。SQLite 用 `EXPLAIN QUERY PLAN SELECT ...`；MySQL 8.0 用 `EXPLAIN` / `EXPLAIN ANALYZE`；PostgreSQL 用 `EXPLAIN (ANALYZE, BUFFERS)`。先确认有没有全表扫描、有没有排序、有没有临时表（详见第 4 章）。
4. **检查 SQL 模式与约束状态**。MySQL 执行 `SELECT @@sql_mode;`、`SHOW WARNINGS;`；SQLite 执行 `PRAGMA foreign_keys;`、`PRAGMA table_info('student');`。`ONLY_FULL_GROUP_BY`、外键开关、隐式类型转换都常在这里露馅。
5. **对账式验证**。对关键报表同时跑“汇总查询”和“明细查询”，比较 `COUNT(*)`/`SUM` 是否一致；`LEFT JOIN` 场景比较 `COUNT(*)` 与 `COUNT(DISTINCT 主键)` 是否相等，能快速发现一对多放大。

下面这段最小 Python 脚本同时演示 SQL 追踪、NULL 聚合口径和三值逻辑：

```python
import sqlite3

conn = sqlite3.connect(":memory:")
conn.set_trace_callback(print)  # 打印引擎真正收到的 SQL，便于定位 ORM 生成物

conn.execute("CREATE TABLE t(id INTEGER PRIMARY KEY, score INTEGER)")
conn.executemany("INSERT INTO t VALUES (?, ?)", [(1, 90), (2, None), (3, 95)])

print("聚合口径:", conn.execute(
    "SELECT COUNT(*), COUNT(score), AVG(score) FROM t").fetchone())
print("score <> 90:", conn.execute(
    "SELECT id FROM t WHERE score <> 90").fetchall())
print("IS NULL 判断:", conn.execute(
    "SELECT id FROM t WHERE score IS NULL").fetchall())
```

预期输出：

```text
聚合口径: (3, 2, 92.5)
score <> 90: [(3,)]
IS NULL 判断: [(2,)]
```

`set_trace_callback` 会把每条实际执行的 SQL 打在标准输出上，所以真实运行时还会看到建表、插入和三条查询的 SQL 文本；上面只列了业务打印结果。若换 MySQL，用 `SHOW WARNINGS` 可以在 `EXPLAIN` 之后查看优化器改写和隐式转换提示。

### 工程实践建议

- **约束尽量下沉到数据库**：主键、外键、`NOT NULL`、`CHECK`、唯一索引能兜住脏数据；应用层校验只作为友好提示。
- **默认值不要用 `NULL` 表达业务含义**：`status`、`is_deleted` 这类状态列明确 `NOT NULL` 并给默认值，减少三值逻辑分支。
- **查询里显式写排序和分页边界**：列表、导出、增量同步都加稳定 `ORDER BY`；深分页提前设计游标方案。
- **拆表前先写清依赖**：先列函数依赖和候选键，再决定 3NF/BCNF；拆完后用 `JOIN` 回原表验证行数，确认无损。
- **为关键查询写“语义测试”**：准备包含 `NULL`、空集、重复行、无子节点的小数据集，断言结果行数和关键列，避免只在“正常数据”上测过。

## 实战小任务

**目标（约 20–30 分钟）**：在一张迷你选课库里，用 SQL 独立完成“全称需求 + 窗口 Top-N + NULL 陷阱 + 执行计划检查”，体验从业务问题到可验证 SQL 的完整过程。

**步骤**：

1. 新建 `ch01_task.py`，用下方脚本建表并插入数据；
2. 运行脚本，核对“选了全部核心课的学生”和“每门课分数前 2 名”的输出；
3. 对照第 4 步的 `NOT IN` 与 `NOT EXISTS` 结果，解释 `NULL` 如何让 `NOT IN` 静默返回 0 行；
4. 用 `EXPLAIN QUERY PLAN` 查看 `enroll` 上的主键查询是否命中索引；
5. 记录你的结论：哪个查询结果对、哪个错、为什么。

```python
import sqlite3

conn = sqlite3.connect(":memory:")
conn.executescript("""
CREATE TABLE student(stu_id INTEGER PRIMARY KEY, name TEXT, mentor_id INTEGER);
CREATE TABLE course(cid TEXT PRIMARY KEY, title TEXT, is_core INTEGER);
CREATE TABLE enroll(
    stu_id INTEGER,
    cid    TEXT,
    score  INTEGER,
    PRIMARY KEY (stu_id, cid)
);
INSERT INTO student VALUES
    (1, '甲', 3), (2, '乙', NULL), (3, '丙', NULL), (4, '丁', 1);
INSERT INTO course VALUES
    ('C1', '数据结构', 1), ('C2', '操作系统', 1),
    ('C3', '数据库', 1), ('C4', '可视化', 0);
INSERT INTO enroll VALUES
    (1, 'C1', 90), (1, 'C2', 80), (1, 'C3', 70),
    (2, 'C1', 88), (2, 'C3', NULL),
    (3, 'C1', 95), (3, 'C2', 92), (3, 'C3', 91), (3, 'C4', 60);
""")

# 1) 全称需求：选了全部核心课的学生
all_core = """
WITH students AS (SELECT DISTINCT stu_id FROM enroll)
SELECT s.stu_id
FROM students s
WHERE NOT EXISTS (
    SELECT 1 FROM course c
    WHERE c.is_core = 1
      AND NOT EXISTS (
          SELECT 1 FROM enroll e
          WHERE e.stu_id = s.stu_id AND e.cid = c.cid
      )
)
ORDER BY s.stu_id;
"""
print("选了全部核心课的学生:", conn.execute(all_core).fetchall())

# 2) 分组 Top-2：每门课分数前 2 名（NULL 排在最后）
top2 = """
SELECT cid, stu_id, score, rn FROM (
    SELECT cid, stu_id, score,
           ROW_NUMBER() OVER (PARTITION BY cid ORDER BY score DESC, stu_id) AS rn
    FROM enroll
) WHERE rn <= 2
ORDER BY cid, rn;
"""
for row in conn.execute(top2):
    print("Top2:", row)

# 3) 执行计划：主键前缀 (stu_id, cid) 应命中索引
plan = [r[-1] for r in conn.execute(
    "EXPLAIN QUERY PLAN SELECT * FROM enroll WHERE stu_id = 1 AND cid = 'C2'"
)]
print("执行计划:", plan)

# 4) 对比错误写法：NOT IN 子查询里出现 NULL（mentor_id 有两条为 NULL）
bad = """
SELECT stu_id FROM student
WHERE stu_id NOT IN (SELECT mentor_id FROM student)
ORDER BY stu_id;
"""
print("NOT IN 结果:", conn.execute(bad).fetchall())

# 正确写法：NOT EXISTS 只判断“是否存在匹配行”，不受 NULL 污染
good = """
SELECT s.stu_id FROM student s
WHERE NOT EXISTS (
    SELECT 1 FROM student m WHERE m.mentor_id = s.stu_id
)
ORDER BY s.stu_id;
"""
print("NOT EXISTS 结果:", conn.execute(good).fetchall())
```

**预期输出**（SQLite 3.40+；计划文本的细节可能随版本略有差异）：

```text
选了全部核心课的学生: [(1,), (3,)]
Top2: ('C1', 3, 95, 1)
Top2: ('C1', 1, 90, 2)
Top2: ('C2', 3, 92, 1)
Top2: ('C2', 1, 80, 2)
Top2: ('C3', 3, 91, 1)
Top2: ('C3', 1, 70, 2)
Top2: ('C4', 3, 60, 1)
执行计划: ['SEARCH enroll USING INDEX sqlite_autoindex_enroll_1 (stu_id=? AND cid=?)']
NOT IN 结果: []
NOT EXISTS 结果: [(2,), (4,)]
```

**验收标准**：

- 能用自己的话解释：`student.mentor_id` 中有 `NULL`，`NOT IN` 子查询结果包含 `NULL`，导致整条谓词无法为 TRUE，所以返回空；`NOT EXISTS` 只判断“有没有学生把他当导师”，返回没有被任何人指导过的 2 和 4；
- Top-2 结果中 C3 的第二名是 70，`NULL` 排在最后，能说明这是 `ROW_NUMBER` 排序时 `NULL` 的默认位置（SQLite 将 `NULL` 视为最小值，降序排最后）；C4 只有一人，仍占第 1 名；
- 能指出 `EXPLAIN QUERY PLAN` 中 `SEARCH ... USING INDEX` 与 `SCAN` 的区别。

**可选扩展**：把 `all_core` 改成 `JOIN + GROUP BY + HAVING`，再插入一门没有学生选的核心课，验证两种写法在空集边界上的差异。

## 本章小结

- 关系模型 = 行无序 + 行唯一；SQL 引擎采用多重集语义，顺序和去重都要显式保证。
- 关系代数是优化器的“母语”：选择/投影/连接对应 WHERE/SELECT/JOIN，除运算对应“全部”类需求，优先用双重 `NOT EXISTS` 落地。
- 范式解决更新异常：候选键靠属性闭包求，1NF→2NF→3NF→BCNF 逐步消除部分依赖、传递依赖和非超键决定因素；拆表还要过“无损连接”和“依赖保持”两关。
- SQL 按固定逻辑顺序执行：`FROM → WHERE → GROUP BY → HAVING → 窗口 → SELECT → DISTINCT → ORDER BY → LIMIT`；别名、窗口和聚合报错先回到这条流水线找原因。
- `NULL` 走三值逻辑：`WHERE` 只留 TRUE，`NOT IN` 遇 NULL 归零，聚合函数忽略 NULL，`LEFT JOIN` 的 `ON`/`WHERE` 分工不同。
- 遇到问题先看实际 SQL、最小复现、执行计划、SQL 模式和明细对账；下一章进入存储引擎，看这些查询最终如何落到 16KB 数据页与 Buffer Pool 上。

## 动手练习与思考题

1. **候选键与范式判定**：已知关系模式 $R(A, B, C, D, E)$ 及函数依赖集 $F = \{AB \to C,\ C \to D,\ D \to B,\ D \to E\}$。请计算所有候选键，指出主属性与非主属性，并判断 $R$ 最高满足第几范式（1NF / 2NF / 3NF / BCNF）？请逐条给出判断依据。

<details>
<summary>参考答案与解题思路</summary>

1. **先找必含属性**：观察右侧集合 {C, D, B, E}，属性 A 从未出现在右侧，故每个候选键必然包含 A。
2. **求属性闭包**：
   - {A}^+ = {A}（不是超键）。
   - {A, B}^+ = {A, B} →（AB → C）{A, B, C} →（C → D）{A, B, C, D} →（D → E）U。
   - {A, C}^+ = {A, C} →（C → D）{A, C, D} →（D → B, E）U。
   - {A, D}^+ = {A, D} →（D → B, E）{A, B, D, E} →（AB → C）U。
   - {A, E}^+ = {A, E}（不是超键）。
3. **结论**：候选键为 {A, B}、{A, C}、{A, D}；主属性为 A, B, C, D；非主属性仅为 E。
4. **范式判定**：唯一非主属性是 E。检查是否存在候选键真子集推出 E：{A}^+ = {A}，{B}^+ = {B}，但 {C}^+ = {C, D, B, E} 含 E，且 C 是 {A, C} 的真子集，所以存在非主属性 E 对候选键 {A, C} 的**部分函数依赖**；同理 D 是 {A, D} 的真子集且 D → E。因此该模式**甚至不满足 2NF，最高仅满足 1NF**。很多同学只看了原始依赖，漏掉 C → D → E 这条推导链而误判为 2NF。

</details>

2. **用 `GROUP BY + COUNT` 改写关系除法**：对于本章建表结构，能否不用双重 `NOT EXISTS`，改用 `JOIN + GROUP BY + HAVING` 实现“选修了全部核心课程的学生”？如果可以，写出 SQL 并说明它在“核心课程表为空（0 门）”以及“选课表允许重复 `(stu_id, cid)`”两个边界场景下会出现什么偏差。

<details>
<summary>参考答案与解题思路</summary>

```sql
SELECT e.stu_id, s.name
FROM enroll e
JOIN course c  ON c.cid = e.cid AND c.is_core = 1
JOIN student s ON s.stu_id = e.stu_id
GROUP BY e.stu_id, s.name
HAVING COUNT(DISTINCT e.cid) = (SELECT COUNT(*) FROM course WHERE is_core = 1);
```

两个边界偏差：

- **如果核心课数量为 0**：`JOIN course c ON ... AND c.is_core = 1` 结果集直接为空，查询返回 0 行，违背全称量词“选修了全部 0 门核心课”的空真定义（若业务希望此时返回全部学生，须用 `LEFT JOIN` 或双重 `NOT EXISTS`）。
- **如果去掉 `DISTINCT` 且没有 `(stu_id, cid)` 唯一约束**：某个学生把 C1 重修了 3 次，`COUNT(e.cid)` 就会等于 3，误匹配总门数 3，产生假阳性结果。

</details>

3. **SQL 逻辑陷阱分析**：假设想查“每个部门中有及格成绩记录的学生数”，某同学写了下面查询，结果丢掉了没有及格成绩记录的部门（包括没有学生选课的部门）。请解释原因并给出正确 SQL。

```sql
SELECT d.dept_id, d.dept_name, COUNT(DISTINCT s.stu_id) AS stu_cnt
FROM dept d
LEFT JOIN student s ON s.dept_id = d.dept_id
LEFT JOIN enroll e  ON e.stu_id = s.stu_id
WHERE e.score >= 60
GROUP BY d.dept_id, d.dept_name;
```

<details>
<summary>参考答案与解题思路</summary>

原因有二：其一，`WHERE e.score >= 60` 在两次 `LEFT JOIN` 完成补 `NULL` 之后执行，没有选课记录的部门对应的 `e.score` 为 `NULL`，比较 `NULL >= 60` 得到 UNKNOWN，整行被 `WHERE` 丢弃，导致 `LEFT JOIN` 退化为 `INNER JOIN`。其二，`COUNT(DISTINCT s.stu_id)` 统计的是部门里的学生数，不是“有及格记录的学生数”；口径应先明确再写 SQL。

若目标是保留所有部门并统计其中有及格成绩记录的不同学生数，应把过滤移入 `ON` 子句：

```sql
SELECT d.dept_id, d.dept_name, COUNT(DISTINCT e.stu_id) AS pass_stu_cnt
FROM dept d
LEFT JOIN student s ON s.dept_id = d.dept_id
LEFT JOIN enroll e  ON e.stu_id = s.stu_id AND e.score >= 60
GROUP BY d.dept_id, d.dept_name;
```

注意还要把 `COUNT(DISTINCT s.stu_id)` 改为 `COUNT(DISTINCT e.stu_id)`，否则有学生但全都不及格的部门也会把 `s.stu_id` 计入。

</details>

4. **窗口函数实战（连续登录天数 / Gap-and-Islands）**：假设表 `login_log(user_id, login_date)` 已按 `(user_id, login_date)` 去重，请用窗口函数在一条 SQL 中求出每个用户的**最长连续登录天数**（思路提示：用日期减去行号构造常数分组键）。

<details>
<summary>参考答案与解题思路</summary>

核心技巧是：如果日期连续递增 1 天，那么 `login_date` 减去 `ROW_NUMBER()` 得到的是一个**恒定不变的锚点日期**；一旦中间断档跳天，锚点日期就会向前跳跃，从而自然区分出不同的连续区间（Islands）。

```sql
-- SQLite 写法（MySQL 用 DATE_SUB(login_date, INTERVAL rn DAY)）
WITH numbered AS (
    SELECT
        user_id,
        login_date,
        julianday(login_date) - ROW_NUMBER() OVER (
            PARTITION BY user_id ORDER BY login_date
        ) AS grp_key
    FROM login_log
),
streaks AS (
    SELECT user_id, grp_key, COUNT(*) AS streak_days
    FROM numbered
    GROUP BY user_id, grp_key
)
SELECT user_id, MAX(streak_days) AS max_consecutive_days
FROM streaks
GROUP BY user_id;
```

这里若 `login_log` 存在同一天重复登录记录，必须先做 `SELECT DISTINCT user_id, login_date` 去重，否则同一天的两条记录会拿到相邻 `ROW_NUMBER()` 导致 `grp_key` 错位断开。

</details>
