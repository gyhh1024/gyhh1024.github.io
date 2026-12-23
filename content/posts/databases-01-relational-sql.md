---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 1
series_title: 数据库
tags: [数据库, 关系代数, 范式设计, SQL]
title: 数据库 01 · 关系代数、范式设计与 SQL 执行全解析
summary: 从集合论严格定义关系模型与关系代数（含除运算），推导函数依赖与 BCNF 无损分解，拆解 SQL 逻辑执行顺序、NULL 三值逻辑、递归 CTE 与窗口函数。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 用集合论语言严格定义域、笛卡尔积、关系、超键、候选键与主键，并准确写出关系代数八大运算符（选择、投影、并、差、笛卡尔积、连接、外连接、除）的表达式与手算结果；
- 使用 Armstrong 公理与属性闭包算法求出任意模式的所有候选键，判定表结构满足 1NF、2NF、3NF 还是 BCNF，并通过无损连接检验与函数依赖保持检验完成表分解；
- 准确区分 SQL 的书写顺序与逻辑执行顺序，定位窗口函数、`WHERE`、`ON`、`HAVING`、`DISTINCT` 与 `ORDER BY` 各自生效的阶段；
- 预判 NULL 三值逻辑在 `NOT IN`、外连接与聚合函数中的陷阱，并编写可运行的递归 CTE（公共表表达式）与窗口函数查询。

前置知识：具备基本的离散数学集合论概念（集合、子集、笛卡尔积、布尔命题逻辑）和简单的编程经验即可。本章所有 SQL 示例均可在 SQLite 3.25+ 中直接复现（文末附完整 Python `sqlite3` 验证脚本），涉及与 MySQL 8.0 / PostgreSQL 差异之处会单独标注。

## 关系模型的数学本质

1970 年，E. F. Codd 在论文 *A Relational Model of Data for Large Shared Data Banks* 中抛弃了当时强耦合物理指针的网状与层次模型，把数据抽象成一张张彼此独立的“数学关系”。日常工程里我们把表叫作 Relation，把行叫作 Tuple，把列叫作 Attribute，但理解查询优化与范式设计的真正钥匙在于回到集合论的定义。

### 域、笛卡尔积与关系

给定 $n$ 个可空或非空的值集合 $D_1, D_2, \dots, D_n$，每个 $D_i$ 称为一个**域**（Domain），表示某一类原子值的合法集合（例如 $\text{INT}$ 的 32 位整数域，或性别枚举 $\{\text{'M'}, \text{'F'}\}$）。这 $n$ 个域的**笛卡尔积**定义为所有有序 $n$ 元组的集合：

$$
D_1 \times D_2 \times \cdots \times D_n = \{(d_1, d_2, \dots, d_n) \mid d_i \in D_i,\ 1 \le i \le n\}
$$

一个 $n$ 元**关系**（Relation）$R$ 则是该笛卡尔积的任意有限子集：

$$
R \subseteq D_1 \times D_2 \times \cdots \times D_n
$$

集合论直接赋予了纯关系模型两条常被忽视的铁律：

1. **元组无序性**：关系是集合，行与行之间没有固有的物理顺序；任何不写 `ORDER BY` 的 SQL 查询在语义上都不保证返回顺序（即使某次恰好按主键顺序输出，那也只是存储引擎扫描路径的副产品）。
2. **元组唯一性**：纯关系中不允许存在完全相同的两行。实际 SQL 引擎（MySQL、PostgreSQL、SQLite）为了避免昂贵的默认去重开销，采用了**多重集（Bag/Multiset）**模型：只有显式定义主键、唯一约束或使用 `DISTINCT` 时才强制去重。

### 键与三大完整性约束

设关系模式为 $R(A_1, A_2, \dots, A_n)$，其属性集合记作 $U$。

- **超键（Superkey）**：属性子集 $K \subseteq U$，满足关系中任意两条不同元组 $t_1 \ne t_2$ 在 $K$ 上的取值都不相同，即 $t_1[K] \ne t_2[K]$。
- **候选键（Candidate Key）**：极小超键。如果删去 $K$ 中任意一个属性后它不再是超键，则 $K$ 是候选键。一张表可以有多个候选键，例如学生表中的 `{stu_id}` 和 `{id_card}`。
- **主键（Primary Key）**：设计者从候选键中选定的主标识符。在 InnoDB 等存储引擎中，主键还直接决定数据行的物理组织顺序（详见第 3 章聚簇索引）。
- **外键（Foreign Key）**：关系 $R_1$ 中的属性组 $F$ 引用关系 $R_2$ 的候选键 $K$，要求 $R_1$ 中每条非空的 $t[F]$ 都必须在 $R_2$ 的 $K$ 列中存在匹配值。

关系模型据此规定了**三大完整性约束**：**实体完整性**（主键列唯一且非 `NULL`）、**参照完整性**（外键值要么为 `NULL`，要么命中被引用表候选键，防止产生悬空引用）以及**用户定义完整性**（如 `CHECK (score BETWEEN 0 AND 100)` 与 `NOT NULL` 等业务规则）。

## 关系代数：查询优化器的母语

关系代数（Relational Algebra）是一套封闭的过程式代数系统：输入是一到两个关系，输出仍然是一个关系，因此运算可以任意嵌套组合。所有 SQL 查询在进入数据库内核后，第一步都会被等价翻译为关系代数表达式树，再交给逻辑优化器重写（详见第 4 章）。

### 五大基本运算与派生运算

经典关系代数由五个相互独立的基本算子构成：选择 $\sigma$、投影 $\pi$、并 $\cup$、差 $-$、笛卡尔积 $\times$（加上重命名 $\rho$）。其余常用算子均可由这五个基本算子推导得出：

1. **选择（Selection）**：$\sigma_{\theta}(R) = \{t \in R \mid \theta(t) = \text{true}\}$，按行过滤。
2. **投影（Projection）**：$\pi_{L}(R) = \{t[L] \mid t \in R\}$，按列裁剪；集合语义下自动去重，而 SQL 的 `SELECT` 需配合 `DISTINCT` 才等价于 $\pi$。
3. **并（Union）与差（Difference）**：要求 $R$ 与 $S$ **并相容**（列数相同且对应域兼容）。$R \cup S$ 对应 `UNION`（非 `UNION ALL`），$R - S$ 对应 `EXCEPT`。交运算可用差推导：$R \cap S = R - (R - S)$。
4. **笛卡尔积（Cartesian Product）**：$R \times S$ 把 $R$ 的每行与 $S$ 的每行拼接，基数为 $|R| \cdot |S|$，度（列数）为 $\mathrm{deg}(R) + \mathrm{deg}(S)$。
5. **$\theta$-连接与自然连接**：$\theta$-连接是笛卡尔积后紧跟选择，$R \bowtie_{\theta} S = \sigma_{\theta}(R \times S)$。自然连接 $R \bowtie S$ 在所有同名公共属性上做等值匹配，并去掉重复列。
6. **外连接（Outer Join）**：自然连接或内连接会丢弃失配元组。左外连接 $R \mathbin{\bowtie_L} S$ 保留左侧所有元组，右侧失配位置补 `NULL`；右外连接 $R \mathbin{\bowtie_R} S$ 与全外连接 $R \mathbin{\bowtie_F} S$ 同理。

### 难点精讲：除运算 $\div$ 的数学定义与手算

很多业务需求听起来简单，写起来却极易出错，例如：“**找出选修了全部核心课程的学生**”。在关系代数中，这正是**除运算**（Division）的典型场景。

设 $R$ 的属性集为 $X \cup Y$（其中 $X \cap Y = \emptyset$），$S$ 的属性集为 $Y$。除运算 $R \div S$ 输出属性集为 $X$ 的关系，定义为：

$$
R \div S = \{t \in \pi_{X}(R) \mid \forall s \in S,\ (t, s) \in R\}
$$

换言之，$x \in R \div S$ 当且仅当 $\{x\} \times S \subseteq R$。为什么它能用基本算子等价表示？采用“**补集取反**”的思路：先造出所有“本来应该存在”的配对 $\pi_X(R) \times S$，减去实际存在的 $R$，剩下的就是“漏选了某门课”的反例；投影出这些漏选的学生 $\pi_X((\pi_X(R) \times S) - R)$，再用全体学生 $\pi_X(R)$ 减去他们：

$$
R \div S = \pi_{X}(R) - \pi_{X}\!\big((\pi_{X}(R) \times S) - R\big)
$$

代入具体小表手算一遍。设选课投影 $R = \pi_{\text{stu\_id}, \text{cid}}(\text{enroll})$，核心课程 $S = \pi_{\text{cid}}(\sigma_{\text{is\_core}=1}(\text{course}))$：

- $S = \{\text{C1}, \text{C2}, \text{C3}\}$（3 门核心课）。
- $R$ 包含：$(101, \text{C1}), (101, \text{C2}), (101, \text{C3}), (101, \text{C4}), (102, \text{C1}), (102, \text{C2}), (102, \text{C3}), (103, \text{C1}), (103, \text{C3}), (104, \text{C1}), (104, \text{C4})$。
- $\pi_X(R) = \{101, 102, 103, 104\}$，笛卡尔积 $\pi_X(R) \times S$ 共有 $4 \times 3 = 12$ 个配对。
- 做差集 $(\pi_X(R) \times S) - R$，得到缺课配对：$(103, \text{C2}), (104, \text{C2}), (104, \text{C3})$。
- 投影得不合格学生 $\{103, 104\}$。
- 最终 $R \div S = \{101, 102, 103, 104\} - \{103, 104\} = \{101, 102\}$。

注意边界条件：如果 $S = \emptyset$（没有任何核心课程），根据全称量词的空真（Vacuous Truth）性质，每个学生都“选修了全部 0 门核心课”，SQL 双重否定写法 `NOT EXISTS (... NOT EXISTS ...)` 与数学定义严格一致，都会返回全部学生（前提是从 `student` 表出发而非 `enroll` 表）。

## 函数依赖与范式设计

为什么不能把所有字段塞进一张大宽表？除了磁盘冗余外，更致命的是三类**更新异常**：插入异常（未有学生选修的新课程无法录入）、删除异常（最后一名选课学生退课时连带丢失课程学分信息）与修改异常（修改某系名称必须同时改写几万行记录，漏改一行即造成数据不一致）。规范化理论正是用**函数依赖**（Functional Dependency, FD）把这些异常量化并消除。

### 函数依赖、Armstrong 公理与属性闭包

在关系模式 $R(U)$ 中，设 $X, Y \subseteq U$。若对 $R$ 的任意合法实例中任意两条元组 $t_1, t_2$，只要 $t_1[X] = t_2[X]$ 就必然推出 $t_1[Y] = t_2[Y]$，则称 **$X$ 函数决定 $Y$**，记作 $X \to Y$。若 $Y \subseteq X$，则称为平凡函数依赖。

给定函数依赖集 $F$，**Armstrong 公理系统**是推导所有逻辑蕴涵依赖（闭包 $F^+$）的完备且可靠的规则：

1. **自反律**：若 $Y \subseteq X \subseteq U$，则 $X \to Y$。
2. **增广律**：若 $X \to Y$ 且 $Z \subseteq U$，则 $XZ \to YZ$。
3. **传递律**：若 $X \to Y$ 且 $Y \to Z$，则 $X \to Z$。

实际工程求解候选键时，不需要穷举指数级的 $F^+$，而是计算**属性闭包** $X_F^+$（从 $X$ 出发能推出的全部属性集合）：初始化 `result = X`；不断扫描 $F$ 中的每条依赖 $A \to B$，只要 $A \subseteq \text{result}$，就把 $B$ 并入 `result`，直到不再增长。判断超键只需看 $X_F^+ = U$ 是否成立。

**手算算例**：设 $R(A, B, C, D, E)$，$F = \{A \to B,\ BC \to D,\ D \to E,\ E \to C\}$。先看依赖箭头右侧：属性 $A$ 从未出现在任何右侧，因此**所有候选键必须包含 $A$**。计算 $\{A\}^+$：初始 $\{A\} \xrightarrow{A \to B} \{A, B\}$，无法继续，故 $A$ 不是键。逐个尝试加入右侧属性：

- $\{A, C\}^+ = \{A, C\} \to \{A, B, C\} \to \{A, B, C, D\} \to \{A, B, C, D, E\} = U$。
- $\{A, D\}^+ = \{A, D\} \to \{A, B, D\} \to \{A, B, D, E\} \to \{A, B, C, D, E\} = U$。
- $\{A, E\}^+ = \{A, E\} \to \{A, B, E\} \to \{A, B, C, E\} \to \{A, B, C, D, E\} = U$。
- $\{A, B\}^+ = \{A, B\} \ne U$。

由于单属性均无法决定 $U$，该模式的候选键共有三个：$\{A, C\}$、$\{A, D\}$、$\{A, E\}$。所有出现在任意候选键中的属性（$A, C, D, E$）称为**主属性**，其余（$B$）称为**非主属性**。

### 1NF、2NF、3NF 与 BCNF 的递进定义

- **1NF（第一范式）**：每个属性域均为原子值，不允许嵌套表、数组或逗号拼接的字符串（如 `'C1,C2,C3'` 破坏原子性，会导致索引与参照完整性彻底失效）。
- **2NF（第二范式）**：满足 1NF，且不存在非主属性对任何候选键的**部分函数依赖**。例如在 `enroll_bad(stu_id, cid, score, course_title)` 中，候选键是 `{stu_id, cid}`，但 `cid -> course_title` 仅依赖主键的一部分，违反 2NF。
- **3NF（第三范式）**：满足 2NF，且对于 $F^+$ 中每个非平凡函数依赖 $X \to A$（$A$ 为单属性），要么 $X$ 是超键，要么 $A$ 是主属性。它消除了非主属性对候选键的**传递函数依赖**（例如 `stu_id -> dept_id -> dept_name`）。
- **BCNF（Boyce-Codd 范式）**：最严格的常用范式，取消了 3NF 中“$A$ 是主属性”的豁免——对于 $F^+$ 中每个**非平凡**函数依赖 $X \to Y$，$X$ 必须是超键。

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

### 无损连接分解与函数依赖保持

把大表拆小绝不能“拆坏”。好的模式分解须检验两条性质：

1. **无损连接性（Lossless Join）**：分解为 $R_1, R_2$ 后，自然连接必须精确还原原关系，即 $R = \pi_{R_1}(R) \bowtie \pi_{R_2}(R)$，不能多出虚假元组。二元分解的充要条件是交集属性必须是其中至少一张表的超键：

$$
(R_1 \cap R_2) \to R_1 \quad \text{或} \quad (R_1 \cap R_2) \to R_2 \quad (\text{在 } F^+ \text{ 中成立})
$$

2. **函数依赖保持性（Dependency Preservation）**：设 $F_i$ 是 $F^+$ 在 $R_i$ 上的投影。若 $(F_1 \cup F_2)^+ = F^+$，说明原有业务约束都能在各自单表内独立检查。

图 1-1 的经典例子揭示了一个深刻定理：**任何关系模式都一定存在既无损又保持依赖的 3NF 分解，但未必存在同时满足无损与保持依赖的 BCNF 分解**。在图 1-1 中，每名教师只教一门课（$T \to C$），同一学生选同一门课只有一名授课教师（$SC \to T$）。候选键是 $\{S, C\}$ 和 $\{S, T\}$。因为 $C$ 是主属性，原表满足 3NF；但 $T \to C$ 中 $T$ 不是超键，违反 BCNF。拆成 $R_1(T, C)$ 与 $R_2(S, T)$ 后，交集 $\{T\}$ 是 $R_1$ 的超键，因此**无损**；然而依赖 $SC \to T$ 被拆散到两张表中，不再被单表保持——要防止“同一学生同时选同一门课的两位老师”，应用层必须加锁联表检查或退回 3NF。

工程实践里还会刻意做**反范式化**（Denormalization）：例如订单详情表冗余快照字段 `unit_price` 与 `product_title`。这并非为了偷懒，而是既满足“历史订单价格不随商品调价变化”的业务语义，又避免了 OLTP 高频查询时跨表 `JOIN`。

## SQL 逻辑执行顺序与 NULL 三值逻辑

SQL 是声明式语言：你写 `SELECT` 放在第一行，但数据库内核绝不会第一眼就执行 `SELECT`。很多让人百思不得其解的报错（比如“为什么 `WHERE` 里不能用 `SELECT` 定义的别名？”“为什么窗口函数不能直接写在 `WHERE` 里？”）根源都在于不理解它的逻辑执行管线。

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

> [!NOTE]
> MySQL 和 SQLite 允许在 `GROUP BY` / `HAVING` 中引用 `SELECT` 别名（这是方言扩展），但在 PostgreSQL 与标准 SQL 中会直接报列不存在错误。跨数据库可移植的写法是在外层包装一层 CTE 或子查询，而不是赌引擎方言宽松。另外请区分**逻辑执行顺序**与**物理执行顺序**：优化器可以安全地把不改变语义的过滤条件“下推”到扫描索引时提前执行，但它保证最终结果集严格等价于图 1-2 的逻辑流水线。

### NULL 与三值逻辑（3VL）

在关系模型中，`NULL` 不代表空字符串，也不代表数字 `0`，它表示**未知（Unknown）或缺失**。因此任何普通比较运算符（`=`, `<>`, `<`, `>`）一旦有一侧是 `NULL`，结果既不是 `TRUE` 也不是 `FALSE`，而是第三个逻辑真值 **`UNKNOWN`**。SQL 的布尔代数由此变为三值逻辑（Three-Valued Logic）：

| $p$ | $q$ | $p \text{ AND } q$ | $p \text{ OR } q$ | $\text{NOT } p$ |
| :--- | :--- | :--- | :--- | :--- |
| TRUE | UNKNOWN | UNKNOWN | TRUE | FALSE |
| FALSE | UNKNOWN | FALSE | UNKNOWN | TRUE |
| UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |

三值逻辑是线上 Bug 的高发区：

1. **`WHERE` 只保留 `TRUE`，丢弃 `FALSE` 与 `UNKNOWN`**。因此 `score <> 90` 不会返回 `score IS NULL` 的记录。判断空值必须用 `IS NULL` / `IS NOT NULL`，空值安全等值判断在 MySQL 用 `<=>`，在标准 SQL / PostgreSQL / SQLite 用 `IS`（或 `IS NOT DISTINCT FROM`）。
2. **`NOT IN` 遭遇单个 `NULL` 即全军覆没**。`x NOT IN (101, 102, NULL)` 逻辑上等价于 `(x <> 101) AND (x <> 102) AND (x <> NULL)`。最后一项恒为 `UNKNOWN`；不管前两项是 `TRUE` 还是 `FALSE`，整式结果只能是 `UNKNOWN` 或 `FALSE`，于是查询静默返回 **0 行**！正确的替换方式是 `NOT EXISTS`（关联子查询遇到失配返回 `TRUE`）。
3. **外连接中 `ON` 与 `WHERE` 语义截然不同**。对于 `LEFT JOIN`，写在 `ON` 中的右表过滤条件只决定右表行能否配对成功（失配时左表行仍然保留并补 `NULL`）；而写在 `WHERE` 中的右表条件会在补 `NULL` 之后执行，把刚刚保留下来的左表失配行全部过滤掉，使 `LEFT JOIN` 退化为 `INNER JOIN`。
4. **聚合函数的非对称规则**：`COUNT(*)` 统计所有行（含全 `NULL` 行），而 `COUNT(col)`、`SUM(col)`、`AVG(col)`、`MIN`/`MAX` 会先剔除 `NULL` 再计算。例如课程 `C3` 有 3 条选课记录，其中 1 条成绩是 `NULL`、另两条是 `95` 和 `90`，则 `COUNT(*) = 3`、`COUNT(score) = 2`、`AVG(score) = 92.5`（而非 `(95+90)/3`）。

## 现代 SQL 利器：递归 CTE 与窗口函数

### 递归 CTE：在 SQL 中遍历树与图

`WITH RECURSIVE` 允许查询引用自身，由**锚成员（Anchor Member）**和**递归成员（Recursive Member）**通过 `UNION ALL` 连接构成。其求值过程是一个不动点迭代：先执行锚成员生成第 0 轮工作集 $W_0$；每轮以 $W_k$ 代入递归成员得到 $W_{k+1}$，直到 $W_{k+1} = \emptyset$ 为止。

若数据中意外存在环（如 A 的父节点指向 B、B 的父节点指向 A），`UNION ALL` 会陷入无限循环，直至触达引擎最大递归深度限制（MySQL `cte_max_recursion_depth` 默认 1000，PostgreSQL 用 `CYCLE` 子句自动检测）。在工程中通常维护一条路径字符串列（如 `path || '/' || id`），并在递归条件里加入 `instr(path, '/' || d.id || '/') = 0` 进行防环裁剪。

### 窗口函数与帧子句 `ROWS` vs `RANGE`

传统 `GROUP BY` 的代价是**行折叠**：每组多行变成一行，原始明细丢失。窗口函数（Window Function）通过 `OVER (PARTITION BY ... ORDER BY ... frame_clause)` 在**保留全部明细行**的前提下完成跨行计算，包括：

- **排名类**：`ROW_NUMBER()`（严格递增 1,2,3,4）、`RANK()`（并列跳号 1,1,3,4）、`DENSE_RANK()`（并列不跳号 1,1,2,3）；
- **偏移类**：`LAG(col, n, default)` 读取前第 $n$ 行，`LEAD(col, n, default)` 读取后第 $n$ 行，天然适合做同比、环比与会话切分（Gap-and-Islands）；
- **聚合滑窗类**：`SUM(score) OVER (...)` 配合帧子句实现累计求和与移动平均。

这里最容易踩坑的是默认帧边界差异。**只要写了 `ORDER BY`，标准 SQL 默认的帧子句是 `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`（按排序键值算对等组 Peers），而不是 `ROWS`（按物理行偏移）**！当存在并列分数（如两人都考 92 分）时，`RANGE` 会把所有并列 92 分的行一起纳入当前行的窗口求和，于是第一行的累计和直接跳成 `92 + 92 = 184`，而不是 `92`。做严格逐行流水累计时，务必显式写出 `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`。

## 完整可运行验证：建表、关系除法、三值逻辑与窗口函数

以下 Python 脚本使用标准库 `sqlite3` 在内存数据库中完整复现本章全部示例：外键约束建表、关系除法、NULL `NOT IN` 陷阱对比、聚合空值语义、递归 CTE 部门树以及 `ROWS` 与 `RANGE` 帧差异。直接保存为 `ch01_demo.py` 运行即可。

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

观察 Q5 最后两列：林澈与苏晚并列 92 分，`sum_rows` 严格逐行累加为 `92 → 184 → 269 → 345`，而默认行为 `sum_range` 第一行直接算成了并列对等组之和 `184`。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| `NOT IN (SELECT ...)` 永远返回空集 | 子查询结果中混入了至少一个 `NULL`，三值逻辑将整条谓词压为 `UNKNOWN` | 改用 `NOT EXISTS`，或在子查询里显式添加 `WHERE col IS NOT NULL`（推荐前者，因为优化器更易生成 Anti-Join） |
| `LEFT JOIN` 查不出右侧无匹配的记录 | 把右表过滤条件（如 `AND r.status = 'OK'`）误写进 `WHERE`，将补 `NULL` 的左表行过滤掉 | 将右表过滤条件下移到 `ON` 子句中，只保留左表过滤和 `IS NULL` 判空在 `WHERE` |
| SQLite 外键约束 `FOREIGN KEY` 完全不生效 | SQLite 出于历史兼容默认关闭外键检查 | 每个连接建立后显式执行 `PRAGMA foreign_keys = ON;` |
| 窗口累计和出现跳变（首行即包含多行） | 省略帧子句且含 `ORDER BY` 时默认使用 `RANGE`，会把并列值视为同一对等组 | 显式声明 `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` |
| 递归 CTE 跑满内存或报超过最大深度 | 原始层级数据存在自环或双向环（A→B→A），且未做路径去重 | 用 `path` 字符串或 PostgreSQL `CYCLE` 检测截断环路，并限制最大 `depth` |

## 本章小结

本章从集合论出发建立了关系模型的严格根基：关系是域笛卡尔积的子集，关系代数提供了一套封闭且可重写优化的查询算子（尤其要注意通过双重否定实现除运算）。在模式设计层面，Armstrong 公理与属性闭包帮助我们找到全部候选键，而 1NF→2NF→3NF→BCNF 的逐级演进本质上是消除非超键的函数依赖以根治更新异常，同时必须权衡无损连接与函数依赖保持。在 SQL 层面，把握 9 步逻辑执行顺序与三值逻辑规则，能解释绝大多数看似诡异的查询结果。

逻辑模型解决的是“**数据长什么样、查询语义是什么**”，但磁盘只认字节块与偏移量。下一章我们潜入存储引擎内部，看 InnoDB 如何把这些二维表一行行压进 16KB 数据页，并用 Buffer Pool 改进型 LRU 与 Doublewrite 缓冲抵御磁盘 I/O 延迟与掉电半写灾难。

## 动手练习与思考题

1. **候选键与范式判定**：已知关系模式 $R(A, B, C, D, E)$ 及函数依赖集 $F = \{AB \to C,\ C \to D,\ D \to B,\ D \to E\}$。请计算所有候选键，指出主属性与非主属性，并判断 $R$ 最高满足第几范式（1NF / 2NF / 3NF / BCNF）？请逐条给出判断依据。

<details>
<summary>参考答案与解题思路</summary>

1. **先找必含属性**：观察右侧集合 $\{C, D, B, E\}$，属性 $A$ 从未出现在右侧，故每个候选键必然包含 $A$。
2. **求属性闭包**：
   - $\{A\}^+ = \{A\}$（不是超键）。
   - $\{A, B\}^+ = \{A, B\} \xrightarrow{AB \to C} \{A, B, C\} \xrightarrow{C \to D} \{A, B, C, D\} \xrightarrow{D \to E} U$。
   - $\{A, C\}^+ = \{A, C\} \xrightarrow{C \to D} \{A, C, D\} \xrightarrow{D \to B, E} U$。
   - $\{A, D\}^+ = \{A, D\} \xrightarrow{D \to B, E} \{A, B, D, E\} \xrightarrow{AB \to C} U$。
   - $\{A, E\}^+ = \{A, E\}$（不是超键）。
3. **结论**：候选键为 $\{A, B\}$、$\{A, C\}$、$\{A, D\}$；主属性为 $A, B, C, D$；非主属性仅为 $E$。
4. **范式判定**：
   - 满足 2NF 吗？唯一非主属性是 $E$。检查是否存在候选键真子集推出 $E$：$\{A\}^+ = \{A\}$，$\{B\}^+ = \{B\}$，$\{C\}^+ = \{C, D, B, E\}$（含 $E$！）。由于 $C \subsetneq \{A, C\}$ 且 $C \to E$（经 $C \to D \to E$ 传递推导），存在非主属性 $E$ 对候选键 $\{A, C\}$ 的**部分函数依赖**！同理 $D \subsetneq \{A, D\}$ 且 $D \to E$。因此该模式**甚至不满足 2NF，最高仅满足 1NF**。（很多同学容易漏掉推导出的 $C \to E$ 而误判为 2NF。）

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

- **如果核心课数量为 0**：`JOIN course c ON ... AND c.is_core = 1` 结果集直接为空，查询返回 **0 行**，违背全称量词“选修了全部 0 门核心课”的空真定义（若业务希望此时返回全部学生，须用 `LEFT JOIN` 或双重 `NOT EXISTS`）。
- **如果去掉 `DISTINCT` 且没有 `(stu_id, cid)` 唯一约束**：某个学生把 `C1` 重修了 3 次，就会令 `COUNT(e.cid) = 3` 误匹配总门数 3，产生假阳性结果。

</details>

3. **SQL 逻辑陷阱分析**：假设想查“每个部门平均分低于 85 分的学生总数”，某同学写了下面查询，结果丢掉了没有任何学生选课的部门。请解释原因并给出正确 SQL。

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

原因有二：其一，`WHERE e.score >= 60` 在两次 `LEFT JOIN` 完成补 `NULL` 之后执行，没有选课记录的部门对应的 `e.score` 为 `NULL`，比较 `NULL >= 60` 得到 `UNKNOWN`，整行被 `WHERE` 丢弃，导致 `LEFT JOIN` 退化为 `INNER JOIN`。其二，它统计的是“及格人数”而非题意所述的及格学生与部门保留。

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

核心技巧是：如果日期连续递增 1 天，那么 `login_date - ROW_NUMBER()` 的结果是一个**恒定不变的锚点日期**；一旦中间断档跳天，锚点日期就会向前跳跃，从而自然区分出不同的连续区间（Islands）。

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
