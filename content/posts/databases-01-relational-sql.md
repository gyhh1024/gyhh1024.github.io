---
category: 计算机核心课程
date: 2026-09-15
draft: false
series: databases
series_order: 1
series_title: 数据库
tags: [数据库, SQL]
title: 数据库 01 · 关系模型与 SQL 入门
---

## 本篇你要学会

- 用关系模型（Relational Model）的四个基本词——关系、元组、属性、域——准确描述一张二维表
- 说清主键（Primary Key）与外键（Foreign Key）的作用，以及三大完整性约束分别拦截哪种坏数据
- 逐句理解 SELECT、FROM、WHERE、ORDER BY、LIMIT，在一个学生选课库上完成日常查询
- 用 CREATE TABLE 建表，并为字段挑对类型：INT、VARCHAR、TEXT、DATETIME、DECIMAL
- 用 INSERT、UPDATE、DELETE 完成增删改，并养成"先 SELECT 再改"的安全习惯

## 先把"数据库"这个词说清楚

数据库（Database）是"以某种方式组织起来、可长期共享使用的数据集合"，而真正替你存取它的是数据库管理系统（DBMS, Database Management System），比如 MySQL、PostgreSQL、SQLite。日常口语说的"数据库"多半指后者。这套教程以 MySQL 8.0 的 InnoDB 引擎为例（不同数据库、不同版本的行为差异，遇到时会注明）。

1970 年 E. F. Codd 提出关系模型，把数据统一组织成二维表，一用就是五十多年。它的四个核心词值得背下来：

- 关系（Relation）：就是一张表，例如 student 表；
- 元组（Tuple）：表中一行，代表一条记录；
- 属性（Attribute）：表中一列，例如姓名、年龄；
- 域（Domain）：属性的合法取值范围，例如"性别"的域是 M 和 F 两个值。

直观理解：表结构是"型"，行数据是"值"。关系模型还有两个与 Excel 的本质区别：行与行没有顺序；理论上不允许出现完全相同的两行——这条由主键来强制。

## 主键（Primary Key）、外键（Foreign Key）与三大完整性约束

主键是从候选键（Candidate Key）里挑出的"身份证号"：整行数据靠它唯一定位。外键则是表与表之间的"引用箭头"，比如选课表的 sno 指向 student 表的 sno，把两套数据连成一个整体。

三大完整性约束回答的问题是"什么样的数据是坏的"：

1. 实体完整性（Entity Integrity）：主键必须唯一且非空——没有身份证号的学生不允许存在；
2. 参照完整性（Referential Integrity）：外键的值要么为 NULL，要么必须能在被引用表中找到——不允许出现"选了一门不存在的课"的记录；
3. 用户定义完整性（User-defined Integrity）：业务自定义的规则，例如成绩必须在 0 到 100 之间。

## 建一个贯穿系列的学生选课库

后面三章我们都会用这个库练手，先把它建出来。看不懂的语法不用慌，下文会逐个拆解：

```sql
CREATE DATABASE IF NOT EXISTS school DEFAULT CHARSET utf8mb4;
USE school;

CREATE TABLE student (
  sno        INT PRIMARY KEY AUTO_INCREMENT,   -- 学号，主键，自增
  name       VARCHAR(20) NOT NULL,             -- 姓名
  gender     CHAR(1)     NOT NULL DEFAULT 'M', -- 性别：M / F
  birthday   DATE        NULL,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE course (
  cno    INT PRIMARY KEY AUTO_INCREMENT,       -- 课程号
  cname  VARCHAR(50) NOT NULL,
  credit DECIMAL(3,1) NOT NULL DEFAULT 0       -- 学分，1 位小数
);

CREATE TABLE sc (                              -- 学生选课表
  sno   INT NOT NULL,
  cno   INT NOT NULL,
  score DECIMAL(5,1) NULL,                    -- 未出分时为 NULL
  PRIMARY KEY (sno, cno),                     -- 联合主键：一人一课只有一条
  FOREIGN KEY (sno) REFERENCES student(sno),
  FOREIGN KEY (cno) REFERENCES course(cno),
  CHECK (score IS NULL OR score BETWEEN 0 AND 100)
);

INSERT INTO student (name, gender, birthday) VALUES
  ('张三', 'M', '2003-05-01'),
  ('李四', 'F', '2002-11-23');
INSERT INTO course (cname, credit) VALUES ('数据库', 3.0), ('操作系统', 4.0);
INSERT INTO sc (sno, cno, score) VALUES (1, 1, 92.5), (1, 2, NULL), (2, 1, 76.0);
```

### 类型怎么选

- INT：整数。学号、人数、外键引用列都用它；金额不要用它。
- VARCHAR(n)：变长字符串。注意 n 是"字符数"而不是字节数，utf8mb4 下一个汉字也算 1 个字符。姓名、标题用它，长度够用就好。
- TEXT：大段文本，如文章正文。不能设默认值、不适合整列建索引（需要前缀索引），能用 VARCHAR 就别用 TEXT。
- DATETIME：日期时间，与时区无关，范围大；需要跨时区自动换算时才考虑 TIMESTAMP。
- DECIMAL(p, s)：精确小数，DECIMAL(5,1) 表示总长 5 位、其中 1 位小数。金额、成绩用它；FLOAT 和 DOUBLE 是二进制近似值，算钱会出误差。

补一句工程现实：生产系统里很多团队不建物理外键，改用"逻辑外键"——引用关系由应用层保证，换来更高的写入性能和更灵活的表结构变更。但初学阶段请把外键的语义学扎实，它就是参照完整性的落地。

## SELECT：从一句最简单的查询开始

一条完整的查询长这样，五个子句各司其职：

```sql
SELECT name, gender          -- 3. 挑出要看的列
FROM student                 -- 1. 从哪张表拿数据
WHERE gender = 'F'           -- 2. 哪些行留下
ORDER BY birthday DESC       -- 4. 按什么排序
LIMIT 10;                    -- 5. 最多返回几行
```

书写顺序固定，但数据库的执行顺序并不一样：先定位数据（FROM、WHERE），再投影加工（SELECT，以及下一章的 GROUP BY），最后排序截断（ORDER BY、LIMIT）。记住这个顺序，很多"为什么这里不能用那个列"的问题会迎刃而解。

### WHERE：逐行过滤

WHERE 对每一行求值，结果为真才保留。常用写法集中列一遍：

```sql
SELECT * FROM sc WHERE score >= 60;                -- 比较
SELECT * FROM sc WHERE score BETWEEN 60 AND 90;    -- 闭区间
SELECT * FROM student WHERE gender IN ('F', 'M');  -- 枚举
SELECT * FROM student WHERE name LIKE '张%';        -- 模糊：以"张"开头
SELECT * FROM sc WHERE score IS NULL;              -- 判空必须用 IS NULL
SELECT * FROM sc WHERE score >= 60 AND cno = 1;    -- AND / OR 组合
```

### SELECT：投影与表达式

SELECT 决定输出哪些列，也可以做运算、起别名：

```sql
SELECT name, TIMESTAMPDIFF(YEAR, birthday, CURDATE()) AS age FROM student;
```

`*` 表示所有列，学习时方便，工程上请写明列名——表结构一变，`*` 的调用方最容易炸。

### ORDER BY：排序

```sql
SELECT sno, score FROM sc WHERE score IS NOT NULL ORDER BY score DESC, sno ASC;
```

逗号隔开的多个排序键依次生效：先按分数从高到低，分数相同再按学号升序。MySQL 中 NULL 参与排序时被视为最小值。

### LIMIT：截断与分页

```sql
SELECT * FROM student ORDER BY sno LIMIT 10;      -- 前 10 条
SELECT * FROM student ORDER BY sno LIMIT 10, 10;  -- 跳过 10 条再取 10 条，即第 2 页
```

分页就是 ORDER BY 加 LIMIT/OFFSET 的组合。注意：如果排序键不唯一，同一"页"在不同时刻可能重复或漏行，工程上会追加唯一键（如 ORDER BY score DESC, sno）让排序稳定。

## INSERT / UPDATE / DELETE

```sql
INSERT INTO student (name, gender) VALUES ('王五', 'M'), ('赵六', 'F');

UPDATE sc SET score = score + 5 WHERE sno = 1 AND cno = 1;

DELETE FROM sc WHERE sno = 2 AND cno = 1;
```

三条语句都可以一次影响多行，影响范围由 WHERE 圈定。UPDATE 的 SET 里可以引用旧值（score + 5）；DELETE 删的是整行，不是某几列。想清空一张表且不需要逐行删除时，TRUNCATE TABLE sc 比 DELETE 快得多，但它不可回滚，还会把自增计数器归零。

改数据之前，先用完全相同的条件跑一遍 SELECT，确认影响的确实是你心里想的那几行，再把 SELECT 换成 UPDATE/DELETE——这是最便宜的事故保险。

## 常见的坑

1. UPDATE / DELETE 忘写 WHERE。症状：一执行，全表数据一起被改或被删。原因：SQL 语法允许没有 WHERE 的更新，含义就是"对所有行生效"。预防：先 SELECT 核对，再原样替换成写操作。
2. 用 score = NULL 判断空值。症状：永远查不出结果。原因：NULL 与任何值（包括它自己）做等值比较的结果都是 UNKNOWN，WHERE 只保留 TRUE。正确写法是 IS NULL / IS NOT NULL。
3. 金额用 FLOAT 或 DOUBLE。症状：0.1 加 0.2 不等于 0.3，对账永远差一点。原因：浮点数是二进制近似存储。金额一律 DECIMAL。
4. 以为 VARCHAR(20) 存不下 20 个汉字。原因：MySQL 的 VARCHAR(n) 中 n 是字符数，utf8mb4 下汉字也算 1 个字符，20 个汉字完全合法。
5. 分页翻到后面出现重复或丢失。症状：第 3 页和第 4 页出现同一行。原因：排序键不唯一导致顺序不稳定。修法：ORDER BY 里追加唯一列。
6. CHECK 约束"形同虚设"。症状：score = 150 也插进去了。原因：MySQL 8.0.16 之前的版本只解析 CHECK 子句但不执行；本系列示例假设 8.0.16 及以上。

## 小结

- 关系模型用"表"组织数据：关系是表、元组是行、属性是列、域是取值范围。
- 主键唯一标识一行，外键建立表间引用；三大完整性约束分别保证行可识别、引用有效、业务规则成立。
- 查询的书写顺序是 SELECT-FROM-WHERE-ORDER BY-LIMIT，执行顺序却是先过滤、再投影、最后排序截断。
- 类型选择口诀：整数用 INT，短文本用 VARCHAR，金额小数用 DECIMAL，时间用 DATETIME，大文本才用 TEXT。
- 任何 UPDATE / DELETE 之前，先用同条件 SELECT 确认影响范围。

## 动手练习

1. 完整建好 school 库并插入示例数据，然后查询"李四的所有成绩，按分数从高到低"。提示：成绩在 sc 表里，先用子查询或手动查出李四的 sno（下一章学了 JOIN 会更顺）。
2. 查询 2003 年出生的学生，列出姓名与生日。提示：写成 birthday >= '2003-01-01' AND birthday < '2004-01-01'，不要对列套函数。
3. 给 sc 表中 1 号课程所有不及格（低于 60）的成绩统一加 5 分，但不能超过 100。提示：UPDATE sc SET score = LEAST(score + 5, 100) WHERE ...。

下一章我们把多张表连起来：JOIN 全家族、GROUP BY 聚合，以及让排名类问题一步到位的窗口函数。
