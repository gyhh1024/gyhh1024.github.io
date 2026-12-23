---
category: 计算机核心课程
date: 2026-09-16
draft: false
series: databases
series_order: 2
series_title: 数据库
tags: [数据库, SQL]
title: 数据库 02 · SQL 进阶：JOIN、窗口函数与 CTE
---

## 本篇你要学会

- 用 COUNT/SUM/AVG 配合 GROUP BY 与 HAVING 完成分组统计，分清 WHERE 与 HAVING 的分工
- 说清 INNER/LEFT/RIGHT/FULL 四种 JOIN 的结果差异，避免笛卡尔积（Cartesian Product）事故
- 用子查询（Subquery）和 CTE（Common Table Expression，公用表表达式）把复杂问题拆成可读的小步骤
- 用 ROW_NUMBER、RANK、LAG 等窗口函数（Window Function）完成分组排名与环比计算

上一章我们建好了学生选课库，能对单张表增删改查；这一章让数据"连起来、算起来"。

## 聚合函数与分组

聚合函数（Aggregate Function）把多行算成一个值：COUNT 计数、SUM 求和、AVG 求平均、MAX/MIN 求极值。同一个函数，传入的写法不同，含义差别很大：

```sql
SELECT COUNT(*)            AS total_rows,   -- 行数，包含 score 为 NULL 的行
       COUNT(score)        AS scored_rows,  -- 只统计 score 非 NULL 的行
       COUNT(DISTINCT sno) AS students,     -- 去重后的学生数
       AVG(score)          AS avg_score     -- AVG 自动忽略 NULL
FROM sc;
```

### GROUP BY：按组聚合

GROUP BY 把行切成若干个"桶"，每个桶压缩成一行输出：

```sql
SELECT cno,
       COUNT(*)   AS cnt,
       AVG(score) AS avg_score
FROM sc
GROUP BY cno;
```

一条铁律：SELECT 里出现的列，要么出现在 GROUP BY 里，要么被聚合函数包住，否则数据库不知道该显示桶里的哪一个值。MySQL 8.0 默认开启 ONLY_FULL_GROUP_BY 模式，违反直接报 ERROR 1055，这不是数据库找茬，而是在替你挡住语义错误。

### HAVING：对组过滤，WHERE：对行过滤

HAVING 长得像 WHERE，但作用对象是"分组之后"的结果：

```sql
SELECT cno, AVG(score) AS avg_score
FROM sc
WHERE score IS NOT NULL          -- 分组前：先丢掉未出分的行
GROUP BY cno
HAVING AVG(score) >= 80;         -- 分组后：再丢掉平均分不达标的组
```

分工一句话：WHERE 过滤行，发生在分组之前，不能使用聚合函数；HAVING 过滤组，发生在分组之后，专门对聚合结果说事。把 AVG(score) >= 80 写进 WHERE 会直接报 Invalid use of group function 错误。

## JOIN 全家族

数据拆成多张表存，查询时就得拼回来。JOIN 的执行本质是：拿左表的一行，去右表找匹配的行，拼成一行输出。四种 JOIN 的差别只在"找不到匹配时怎么办"。按集合的交并关系（也就是常说的韦恩图）记忆：

```text
把 A 表、B 表的行分成三块：  [只在A]   [A∩B 交集]   [只在B]

INNER JOIN ->          交集
LEFT  JOIN -> 只在A  +  交集
RIGHT JOIN ->          交集 + 只在B
FULL  JOIN -> 只在A  +  交集 + 只在B   （MySQL 不支持，用 UNION 模拟）
```

```sql
-- 每个学生的选课成绩：没选课的学生不会出现
SELECT s.name, c.cname, sc.score
FROM student s
JOIN sc       ON sc.sno = s.sno
JOIN course c ON c.cno = sc.cno;

-- 把"还没选课的学生"也列出来：右表没有匹配时补 NULL
SELECT s.name, sc.score
FROM sc
RIGHT JOIN student s ON s.sno = sc.sno;
```

MySQL 没有 FULL OUTER JOIN，用 LEFT JOIN 的结果 UNION（自动去重）RIGHT JOIN 的结果即可模拟。执行逻辑上，MySQL 常用嵌套循环连接（Nested-Loop Join）：选一张表当驱动表，逐行拿连接列的值到另一张表的索引里找匹配——这也是为什么 JOIN 的连接列必须建索引，下一章讲索引时会回收这个伏笔。

### 经典错误一：忘写连接条件

两张各有 1000 行的表，漏掉 ON 条件（或写成 CROSS JOIN）会得到 1000 × 1000 = 100 万行的笛卡尔积。症状：查询慢得离谱、结果行数爆炸、语义全错。写 JOIN 时永远先问自己：连接条件是哪几列？联合键要写全。

### 经典错误二：LEFT JOIN 后用 WHERE 过滤右表

LEFT JOIN 之后再在 WHERE 里写右表的非 NULL 条件（例如 WHERE c.cname = '数据库'），右表补 NULL 的行会全被筛掉，外连接悄悄退化成事实上的内连接。右表的过滤条件应该写在 ON 里，两者的执行时机不同。

## 子查询与 CTE

子查询是"查询里套查询"：出现在 WHERE 里当条件、出现在 FROM 里当派生表、或引用外层列逐行执行（相关子查询）。

```sql
-- 成绩高于全体平均分的学生
SELECT DISTINCT sno FROM sc
WHERE score > (SELECT AVG(score) FROM sc);

-- 至少选了一门课的学生
SELECT name FROM student s
WHERE EXISTS (SELECT 1 FROM sc WHERE sc.sno = s.sno);
```

查询一长，子查询嵌套子查询就没法读了。CTE 用 WITH 给中间结果起名字，把大问题写成一条从上到下的直线：

```sql
WITH fail AS (                             -- 第一步：所有不及格记录
  SELECT sno, cno, score FROM sc WHERE score < 60
)
SELECT s.name, f.cno, f.score              -- 第二步：接上学生姓名
FROM fail f JOIN student s ON s.sno = f.sno;
```

CTE 还能递归：WITH RECURSIVE 反复把上一步的结果喂给下一步，适合查组织架构树、评论楼层这类"自己引用自己"的树形数据，写法固定为初始 SELECT 加 UNION ALL 加递归 SELECT，并用 WHERE 控制终止。

## 窗口函数：排名与环比

聚合把多行压成一行，窗口函数（MySQL 8.0 起支持）保留每一行，只是把"组内的计算结果"附加到每一行上。语法核心是 OVER 子句：

```sql
SELECT sno, cno, score,
       ROW_NUMBER() OVER (PARTITION BY cno ORDER BY score DESC) AS rn,
       RANK()       OVER (PARTITION BY cno ORDER BY score DESC) AS rnk
FROM sc;
```

PARTITION BY cno 表示"每门课一个窗口"，窗口内按分数降序编号。三个排名函数的区别在并列时：两人并列第一，RANK 给出 1、1、3（跳号），DENSE_RANK 给出 1、1、2（不跳号），ROW_NUMBER 强行给 1、2、3。业务上要"每门课并列第一都算"就用 RANK 过滤 rnk = 1；只要一行就用 ROW_NUMBER 过滤 rn = 1。

LAG 取"窗口内当前行前面第 n 行"的值，天生适合算差值和环比：

```sql
WITH daily AS (
  SELECT DATE(created_at) AS d, COUNT(*) AS cnt   -- 每天新增学生数
  FROM student GROUP BY DATE(created_at)
)
SELECT d, cnt,
       LAG(cnt) OVER (ORDER BY d)                 AS prev_cnt,  -- 上一天
       cnt - LAG(cnt) OVER (ORDER BY d)           AS delta      -- 与上一天之差
FROM daily;
```

环比增长率就是 $\frac{cur - prev}{prev} \times 100\%$，先在窗口里取出 prev，再做一步算术，一条 SQL 完成，不需要在应用层二次加工。

## 常见的坑

1. WHERE 里写聚合函数。症状：报 Invalid use of group function。原因：WHERE 在分组前执行，聚合值还不存在。聚合条件一律放 HAVING。
2. SELECT 出现既不在 GROUP BY 也不在聚合里的列。症状：MySQL 8.0 默认报 ERROR 1055；旧版本不报错，但给出组内"随机一行"的值，结果不可复现。
3. LEFT JOIN 后用 WHERE 过滤右表。症状：明明写了 LEFT JOIN，"保留左表全部"却失效。原因：WHERE 在连接完成后执行，把右表为 NULL 的行筛掉了。右表条件移到 ON。
4. 漏写或不完整地写 ON 条件。症状：结果行数等于两表行数的乘积。原因：笛卡尔积。多列联合主键做连接键时必须写全每一列。
5. 把 COUNT(列) 当 COUNT(*) 用。症状：统计出的"选课人次"比实际少。原因：COUNT(列) 忽略 NULL。数行数请用 COUNT(*)。
6. 混用 ROW_NUMBER 与 RANK。症状：取"每组第一名"时只出来一个人，或"前三名"出来四行。原因：两者处理并列的策略不同，必须按业务语义选择。

## 小结

- 聚合函数把多行算成一个值；GROUP BY 分桶、HAVING 过滤组、WHERE 过滤行，WHERE 不能碰聚合函数。
- JOIN 的差别只在"不匹配的行留不留"：INNER 留交集，LEFT/RIGHT 各留一边，FULL 两边都留（MySQL 用 UNION 模拟）。
- 子查询适合一步间接计算，CTE 适合多步流水线，递归 CTE 处理自引用的树形数据。
- 窗口函数不压缩行：ROW_NUMBER/RANK 做组内排名，LAG 拿上一行算差值与环比。

## 动手练习

1. 统计每门课的选课人数、平均分、最高分，只保留人数不少于 2 的课程。提示：GROUP BY cno 后用 HAVING COUNT(*) >= 2。
2. 找出每个学生分数最高的那门课（并列都要）。提示：用 RANK() OVER (PARTITION BY sno ORDER BY score DESC) 编号，外层（或 CTE）里过滤 rnk = 1。
3. 用 LEFT JOIN 找出"没有选任何课的学生"和"没有任何人选的课"。提示：外连接后右表主键 IS NULL 的行，就是"落单"的行。

下一章我们回答"同样的查询为什么有时快如闪电、有时慢如蜗牛"——索引与查询优化。
