---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 6
series_title: 数据库
tags: [数据库, MVCC, 隔离级别, ReadView]
title: 数据库 06 · MVCC 多版本并发控制与隔离级别
summary: 把 ReadView 四字段判定、RC/RR 差异和写偏斜写成可跑代码：用时间线复现脏读、不可重复读、幻读，给出隔离级别选型、长事务排查命令与面试速答。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 区分脏读、不可重复读、幻读、写偏斜、更新丢失五类并发异常，并说出 MySQL InnoDB、PostgreSQL 在 RC / RR / SERIALIZABLE 下各自真正防住了哪几类。
- 画出 InnoDB 隐藏列（`DB_TRX_ID`、`DB_ROLL_PTR`）与 Undo 版本链，默写 ReadView 四个字段并手推 4 条可见性判定。
- 解释 RC 与 RR 唯一的核心差别（生成 ReadView 的时机），手推「RR 事务里先 `SELECT`、别人提交、自己再 `UPDATE` 后读到新值」的现象。
- 用 Python 跑通 RC / RR 对比实验，并亲手复现写偏斜；知道在 MySQL / PostgreSQL 上分别用什么 SQL 或隔离级别修复。
- 排查「长事务导致 Undo 膨胀」「快照读与当前读混用导致业务判断错」「PG autovacuum 追不上写入」三类问题，会用 `information_schema.innodb_trx`、`SHOW ENGINE INNODB STATUS`、`pg_stat_activity` 看现场。
- 面试被问到 MVCC 原理、ReadView、幻读、写偏斜、RC/RR 选型、InnoDB 与 PostgreSQL 差异时，能画出时间线并给出结论。

**前置知识**：已理解《数据库 02》聚簇索引记录隐藏列和《数据库 05》Undo Log 与事务提交机制；写过带事务的 SQL，知道 `SELECT`、`UPDATE`、`COMMIT`、`ROLLBACK` 的基本语义。

## 程序员视角：这章用在哪

先看一个每天都在发生的 Bug：账户余额 100，两个并发请求都执行「先 `SELECT balance` 查到 100，再在 Java 里算出 80，最后 `UPDATE balance = 80`」，于是 100 块被扣了两次，余额却只少了 20。有人把它归咎于「MySQL 没加锁」，其实是把**快照读**当成了**当前读**：普通 `SELECT` 走 MVCC 不加锁，拿到的本来就是旧快照；真正的修复是写原子 SQL（`UPDATE ... SET balance = balance - 20 WHERE balance >= 20`）或 `SELECT ... FOR UPDATE`。类似的还有医院排班写偏斜、优惠券超发、唯一用户名并发注册——这些不是背概念能解决的，而是要能判断「这条 SQL 是快照读还是当前读、它取到的版本是哪一刻的」。

真实工作里，MVCC 直接决定你的技术选型和参数评审。MySQL InnoDB 默认 `REPEATABLE READ`，PostgreSQL、Oracle、SQL Server 默认 `READ COMMITTED`；互联网业务常把 MySQL 改成 `RC` 以减小间隙锁和 Undo 压力，但前提是 Binlog 用 `ROW` 格式（第 8 章会讲主从复制）。PostgreSQL 用堆表多版本 + `VACUUM`，所以你会遇到「表膨胀、autovacuum 跟不上、长事务/失效复制槽阻止回收、XID 回卷告警」；InnoDB 用独立 Undo 表空间，所以你会遇到「History list length 飙升、undo 表空间膨胀」。排障入口各不相同，但都源于同一个问题：**有人把旧版本按住了，回收线程没法前进**。

面试里这一章是分水岭：背得出「MVCC 用版本链 + ReadView」只是及格，能讲清楚「`m_ids`、`min_trx_id`、`max_trx_id`、`creator_trx_id` 各自干什么」「为什么 RR 下自己 `UPDATE` 后突然读到了别人提交的数据」「RC 和 RR 到底差在哪」「写偏斜为什么 RR 也防不住」才是真正懂。第一遍可以把 InnoDB 源码级的 `ReadView::changes_visible`、二级索引 `PAGE_MAX_TRX_ID` 的判定、PostgreSQL 的 HOT 链细节放一放，先抓住「版本链 → 可见性 → 快照创建时机 → 异常与修复」这条主线。

- **真实场景**：库存扣减、账户余额、订单状态机、优惠券/名额抢占、并发注册、报表长事务；MySQL 参数从 RR 切 RC 的评审；PostgreSQL 大表膨胀与 autovacuum 告警。
- **常用技术栈**：MySQL InnoDB（`information_schema.innodb_trx`、`SHOW ENGINE INNODB STATUS`）、PostgreSQL（`pg_stat_activity`、`pg_database`、`pg_stat_user_tables`、`VACUUM`）、SQL 标准隔离级别、`SELECT ... FOR UPDATE`。
- **面试关联**：MVCC、ReadView 四字段、RC vs RR、幻读、写偏斜、当前读、Next-Key Lock（第 7 章）、InnoDB vs PostgreSQL。
- **可以先跳过**：二级索引页 `PAGE_MAX_TRX_ID` 的精确判定条件、PostgreSQL HOT 链的页内布局、XID 回卷的完整源码阈值；先掌握主线，做排查时再回查。
- **动手产出**：一个 35 行的 ReadView 模拟器、一个写偏斜复现与修复的 Python 实验、一套 MySQL/PostgreSQL 长事务排查命令。

## 五类并发异常与时间线图解

如果所有事务只能一条接一条串行执行，数据库绝不会出错，但吞吐量会跌回单核时代。为了在并发下压低锁冲突，SQL 标准定义了不同程度的隔离松弛，也随之暴露了五类经典异常：

1. **脏读（Dirty Read）**：T1 读到了 T2 **尚未提交**的修改；随后 T2 回滚，T1 拿到的数据在历史上从未存在过。
2. **不可重复读（Non-Repeatable Read）**：T1 在同一事务内两次读**同一行**，期间 T2 修改并**提交**了该行，导致 T1 两次读到的值不同。
3. **幻读（Phantom Read）**：T1 两次按**相同范围条件**查询（如 `WHERE age > 20`），期间 T2 **插入（或删除）并提交**了满足条件的新行，导致 T1 第二次看到多出（或消失）的“幽灵行”。
4. **写偏斜（Write Skew）**：T1 和 T2 基于**同一个快照**各自检查业务不变量并修改**不同的行**，单独看都合法，合并提交后却击穿了全局不变量！（例如医院值班表规定至少 1 名医生在岗，当前 A、B 均在岗；T1 看到 2 人在岗于是让 A 请假，T2 也看到 2 人在岗于是让 B 请假，提交后 **0 人在岗**！）
5. **更新丢失（Lost Update）**：两事务读同一旧值并各自加 10 后覆写，其中一方的更新被静默覆盖。

```svg
<!-- caption: 图 6-1：四大典型并发异常（脏读、不可重复读、幻读、写偏斜）T1/T2 交错时间线 -->
<svg viewBox="0 0 760 320" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <rect x="0" y="0" width="760" height="320" rx="10" fill="var(--svg-bg)"/>

  <!-- 1. 脏读 -->
  <rect x="20" y="20" width="350" height="132" rx="8" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="195" y="42" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-rose)">1. 脏读（Dirty Read）</text>
  <line x1="66" y1="68" x2="344" y2="68" stroke="var(--svg-border)" stroke-width="1.5"/>
  <line x1="66" y1="112" x2="344" y2="112" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="42" y="72" font-size="11" font-weight="700" fill="var(--svg-accent)">T1</text>
  <text x="42" y="116" font-size="11" font-weight="700" fill="var(--svg-teal)">T2</text>
  <rect x="82" y="97" width="84" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="124" y="115" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">SET bal=500</text>
  <rect x="176" y="53" width="84" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="218" y="71" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">读到 500!</text>
  <rect x="268" y="97" width="68" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="302" y="115" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">ROLLBACK</text>
  <text x="195" y="143" text-anchor="middle" font-size="10" fill="var(--svg-muted)">500 从未真正提交，T1 读到不存在的幻影值</text>

  <!-- 2. 不可重复读 -->
  <rect x="390" y="20" width="350" height="132" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="565" y="42" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-amber)">2. 不可重复读（Non-Repeatable Read）</text>
  <line x1="436" y1="68" x2="714" y2="68" stroke="var(--svg-border)" stroke-width="1.5"/>
  <line x1="436" y1="112" x2="714" y2="112" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="412" y="72" font-size="11" font-weight="700" fill="var(--svg-accent)">T1</text>
  <text x="412" y="116" font-size="11" font-weight="700" fill="var(--svg-teal)">T2</text>
  <rect x="444" y="53" width="66" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="477" y="71" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">读 bal=100</text>
  <rect x="516" y="97" width="110" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="571" y="115" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">SET 200; COMMIT</text>
  <rect x="634" y="53" width="70" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="669" y="71" text-anchor="middle" font-size="9.5" fill="var(--svg-amber)">读 bal=200!</text>
  <text x="565" y="143" text-anchor="middle" font-size="10" fill="var(--svg-muted)">针对同一行记录，两次读取结果不一致</text>

  <!-- 3. 幻读 -->
  <rect x="20" y="168" width="350" height="132" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="195" y="190" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">3. 幻读（Phantom Read）</text>
  <line x1="66" y1="216" x2="344" y2="216" stroke="var(--svg-border)" stroke-width="1.5"/>
  <line x1="66" y1="260" x2="344" y2="260" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="42" y="220" font-size="11" font-weight="700" fill="var(--svg-accent)">T1</text>
  <text x="42" y="264" font-size="11" font-weight="700" fill="var(--svg-teal)">T2</text>
  <rect x="74" y="201" width="72" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="110" y="219" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">CNT=3 行</text>
  <rect x="150" y="245" width="108" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="204" y="263" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">INSERT 新行; COMMIT</text>
  <rect x="262" y="201" width="72" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="298" y="219" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">CNT=4 行!</text>
  <text x="195" y="291" text-anchor="middle" font-size="10" fill="var(--svg-muted)">重点是范围结果集的“行数增减”而非单行改值</text>

  <!-- 4. 写偏斜 -->
  <rect x="390" y="168" width="350" height="132" rx="8" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="565" y="190" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">4. 写偏斜（Write Skew，快照隔离无法防）</text>
  <line x1="436" y1="216" x2="714" y2="216" stroke="var(--svg-border)" stroke-width="1.5"/>
  <line x1="436" y1="260" x2="714" y2="260" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="412" y="220" font-size="11" font-weight="700" fill="var(--svg-accent)">T1</text>
  <text x="412" y="264" font-size="11" font-weight="700" fill="var(--svg-teal)">T2</text>
  <rect x="444" y="201" width="84" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="486" y="219" text-anchor="middle" font-size="9" fill="var(--svg-ink)">查在岗=2(A,B)</text>
  <rect x="444" y="245" width="84" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="486" y="263" text-anchor="middle" font-size="9" fill="var(--svg-ink)">查在岗=2(A,B)</text>
  <rect x="540" y="201" width="110" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="595" y="219" text-anchor="middle" font-size="9" fill="var(--svg-rose)">A请假; COMMIT</text>
  <rect x="576" y="245" width="110" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="631" y="263" text-anchor="middle" font-size="9" fill="var(--svg-rose)">B请假; COMMIT</text>
  <text x="565" y="291" text-anchor="middle" font-size="10" fill="var(--svg-muted)">两事务改不同行无写锁冲突 → 提交后 0 人在岗！</text>
</svg>
```

### ANSI SQL-92 隔离级别矩阵 vs 真实数据库行为

| 隔离级别 | 脏读 | 不可重复读 | 幻读（SQL 标准） | 写偏斜 | 引擎说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `READ UNCOMMITTED` | 可能 | 可能 | 可能 | 可能 | 几乎不用 |
| `READ COMMITTED`（RC） | **杜绝** | 可能 | 可能 | 可能 | Oracle / PostgreSQL 默认 |
| `REPEATABLE READ`（RR） | **杜绝** | **杜绝** | 标准允许；InnoDB 很大程度防 | **可能** | **MySQL InnoDB 默认** |
| `SERIALIZABLE` | **杜绝** | **杜绝** | **杜绝** | **杜绝** | InnoDB 加共享锁；PG 用 SSI |

> [!NOTE]
> InnoDB 在 `RR` 级别下，对于普通**快照读**依赖 MVCC，对于**当前读**（`SELECT ... FOR UPDATE`、`UPDATE`、`DELETE`）依赖 **Next-Key Lock（第 7 章）**，因此**单独看快照读或单独看当前读都能防幻读**；但若两者混用，依然会露出缝隙（下文实操演示）。而 PostgreSQL 的 `REPEATABLE READ` 本质上是快照隔离（Snapshot Isolation, SI），虽防幻读却不防**写偏斜**；要彻底根除写偏斜，PostgreSQL 在 `SERIALIZABLE` 中实现了无锁冲突中止的 **SSI（Serializable Snapshot Isolation）**，而 InnoDB 则靠 `FOR UPDATE` 或强制加 S 锁。

这张表面试常问，但要补一句工程真相：**隔离级别只约束「读到的版本」与「加锁范围」，并不自动保证业务不变量**。写偏斜就是典型：两个事务改的是不同的行，任何行级锁都拦不住它们，必须靠显式锁住共同依据、物化冲突行、条件更新或 `SERIALIZABLE` 来兜底。

## InnoDB MVCC 核心结构：隐藏列与 Undo 版本链

如果只靠锁解决并发，“读阻塞写、写阻塞读”性能会非常糟糕。**MVCC（Multi-Version Concurrency Control，多版本并发控制）**的思想堪称优雅：**给每行数据保留历史版本快照，让普通 `SELECT`（快照读）直接读历史上某个对它可见的版本，无需加任何锁！**

InnoDB 每条聚簇索引记录背后都藏着两列（已在《数据库 02》见过）：

- **`DB_TRX_ID`（6 B）**：最后一次插入或更新该行的事务 ID（全局单调递增）。
- **`DB_ROLL_PTR`（7 B）**：回滚指针，指向 **Undo Log** 中该行修改前的上一个版本记录；上一个版本又指向更早版本，由此串成一条**单向链表——版本链（Version Chain）**。表头永远是最新的物理记录，越往后越古老。

从工程上理解：**聚簇索引里永远只存最新版本**，历史版本都挂在 Undo 里。所以「读旧数据」不是从磁盘另一个副本读，而是拿着最新记录，顺着 `DB_ROLL_PTR` 往 Undo 里回溯，直到找到一个对自己可见的版本。这也解释了为什么长事务会让 Undo 膨胀：只要还有人可能看到旧版本，`purge` 就不能删。

## ReadView 四字段与可见性判定算法

有了版本链，核心问题只剩一个：**当事务 T 发起一条普通 `SELECT` 时，沿着版本链从头往尾走，哪一个版本对它“可见”？**

InnoDB 为此生成一张一致性读视图 **`ReadView`**，只包含四个字段：

1. **`m_ids`**：创建 ReadView 这一瞬间，系统中所有**活跃（已开启但未提交）**的读写事务 ID 列表。
2. **`min_trx_id`**：`m_ids` 中的最小值（低水位，下界）。
3. **`max_trx_id`**：创建 ReadView 瞬间，系统即将分配给下一个新事务的 ID（高水位，即当前最大已分配事务 ID + 1）。注意它**不是** `max(m_ids)`！
4. **`creator_trx_id`**：创建该 ReadView 的事务自身的 ID（若为纯只读尚未执行写操作，则为 `0`）。

```svg
<!-- caption: 图 6-2：Undo Log 版本链（上）与 ReadView 事务 ID 可见性区间判定轴（下） -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-6-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="285" rx="10" fill="var(--svg-bg)"/>

  <!-- 上半部：版本链 -->
  <text x="380" y="25" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">A. 聚簇索引最新记录与 Undo Log 版本链（头 → 尾由新到旧）</text>

  <rect x="30" y="42" width="154" height="72" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="107" y="61" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">聚簇索引当前行</text>
  <text x="107" y="79" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">val = 400</text>
  <text x="107" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">trx_id = 103</text>

  <line x1="184" y1="78" x2="212" y2="78" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-6-2)"/>

  <rect x="216" y="42" width="154" height="72" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="293" y="61" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">Undo 版本 v2</text>
  <text x="293" y="79" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">val = 300</text>
  <text x="293" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">trx_id = 102</text>

  <line x1="370" y1="78" x2="398" y2="78" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-6-2)"/>

  <rect x="402" y="42" width="154" height="72" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="479" y="61" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">Undo 版本 v1</text>
  <text x="479" y="79" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">val = 200</text>
  <text x="479" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">trx_id = 101</text>

  <line x1="556" y1="78" x2="584" y2="78" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-6-2)"/>

  <rect x="588" y="42" width="144" height="72" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="660" y="61" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">Undo 版本 v0 ✓</text>
  <text x="660" y="79" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">val = 100</text>
  <text x="660" y="96" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">trx_id = 90</text>

  <!-- 下半部：ReadView 可见性数轴 -->
  <rect x="24" y="138" width="712" height="128" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="160" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">B. ReadView 事务 ID 判定轴（例：m_ids=[101, 102]，min=101，max=103）</text>

  <!-- 三段色条 -->
  <rect x="48" y="182" width="212" height="36" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="154" y="204" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">trx_id &lt; 101（已提交）→ 可见 ✓</text>

  <rect x="260" y="182" width="252" height="36" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="386" y="198" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">101 ≤ trx_id &lt; 103</text>
  <text x="386" y="212" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">在 m_ids 中 → 不可见 ✗ | 不在 → 已提交可见 ✓</text>

  <rect x="512" y="182" width="200" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="612" y="204" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">trx_id ≥ 103（未来）→ 不可见 ✗</text>

  <!-- 水位标记 -->
  <line x1="260" y1="172" x2="260" y2="232" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="260" y="248" text-anchor="middle" font-size="10.5" font-family="monospace" font-weight="700" fill="var(--svg-green)">min_trx_id=101</text>

  <line x1="512" y1="172" x2="512" y2="232" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="512" y="248" text-anchor="middle" font-size="10.5" font-family="monospace" font-weight="700" fill="var(--svg-rose)">max_trx_id=103</text>

  <text x="630" y="248" text-anchor="middle" font-size="10" fill="var(--svg-accent)">特例：trx_id == creator_trx_id 恒可见 ✓</text>
</svg>
```

对版本链上每个节点的 `trx_id`，按以下 **4 条分支顺序判定**（完整等价于 InnoDB `ReadView::changes_visible` 源码）：

```text
function is_visible(trx_id, rv):
    # 规则 1：永远看得到自己修改的版本
    if trx_id == rv.creator_trx_id:
        return True
    # 规则 2：严格小于低水位，创建快照前已提交
    if trx_id < rv.min_trx_id:
        return True
    # 规则 3：大于等于高水位，创建快照时或之后才开启
    if trx_id >= rv.max_trx_id:
        return False
    # 规则 4：落在 [min_trx_id, max_trx_id) 中间区间，查活跃列表
    if trx_id in rv.m_ids:
        return False   # 快照瞬间尚未提交，不可见
    return True        # 虽大于 min 但已不在 m_ids 中，说明快照前已提交，可见
```

**最容易记混的是规则 4**：落在 `[min, max)` 之间、`trx_id` 又不在 `m_ids` 里的事务，为什么是可见的？因为 `m_ids` 记录的是「创建快照这一刻还活着的事务」，如果某个 ID 在该区间内却不在 `m_ids` 中，说明它在快照创建前已经提交了。这四条规则为什么恰好等价于「创建 ReadView 前已提交，或自己改的」，推导放在折叠块里，第一遍可以先按伪代码记结论。

<details>
<summary>数学推导（可选看）：四条可见性判定为什么等价于“创建 ReadView 前已提交，或本人修改”</summary>

设 ReadView 创建时刻为 `t0`，活跃事务集合为 `m_ids`，`min = min(m_ids)`，`max` 是 `t0` 时刻系统即将分配的下一个事务 ID。事务 ID 按开启顺序单调分配，所以有：

- 在 `t0` 之前**已提交**的事务，其 ID 一定小于 `max`；
- `m_ids` 里的每个事务在 `t0` 时尚未提交；
- ID 大于等于 `max` 的事务，是在 `t0` 之后才开启的，必然不可见。

把「可见」写成集合条件：

$$
\text{visible}(\text{trx}) \iff \text{trx} = \text{creator} \;\lor\; \text{trx} < \text{min} \;\lor\; \bigl(\text{min} \le \text{trx} < \text{max} \land \text{trx} \notin \text{m\_ids}\bigr)
$$

逐段验证：

1. **`trx == creator`**：自己事务写的版本，当然要能看到自己刚改的数据，恒可见。
2. **`trx < min`**：`min` 是活跃事务中的最小 ID；比它还小的 ID 在 `t0` 时不可能还活跃（否则它就是新的 `min`），因此已经提交或在 `t0` 前已结束、不构成活跃事务。又因为 `trx < min < max`，可见。
3. **`trx ≥ max`**：`max` 是 `t0` 时尚未分配的 ID，任何 `≥ max` 的事务都是在 `t0` 之后才开启的，快照看不到，不可见。
4. **`min ≤ trx < max`**：这一段是「ID 已经分配、但不一定已提交」的区域。若 `trx ∈ m_ids`，说明它在 `t0` 仍活跃、未提交，不可见；若 `trx ∉ m_ids`，说明它在 `t0` 之前就已经结束并提交了（否则会留在活跃集合里），可见。

**边界检查**：当没有其他活跃事务时（`m_ids` 为空），InnoDB 令 `min = max = 下一个待分配 ID`，此时中间区间为空，所有 `trx < max` 的已提交版本都落入规则 2 可见，所有 `≥ max` 的落入规则 3 不可见，规则依然自洽。

**为什么 `max_trx_id` 不是 `max(m_ids)`**：如果 `m_ids = [101, 102]`，下一个待分配 ID 是 `103`。此时 `max_trx_id = 103`，它比 `m_ids` 的最大值 `102` 大 1，代表「`t0` 之后才出现的将来事务」的起点。若误用 `max(m_ids)=102`，会把 102 本身错判进「未来」区间，也会漏掉 103 以后的事务，可见性就全乱了。

</details>

### RC 与 RR 的本质差别：仅在于生成 ReadView 的时机！

- **`READ COMMITTED`（RC）**：**每一次执行普通 `SELECT` 语句时**，都重新生成一张全新的 `ReadView`。所以只要别人提交了，下一句 `SELECT` 立刻就能看到新值。
- **`REPEATABLE READ`（RR）**：**仅在事务中第一次执行普通 `SELECT` 时**生成一张 `ReadView`（注意：不是 `BEGIN` 那一瞬间，除非写了 `START TRANSACTION WITH CONSISTENT SNAPSHOT`！），此后整个事务内的所有普通 `SELECT` **始终复用这同一张视图**。

**经典的“RR 半幻读”陷阱手推**：设当前 `RR` 事务 T104 第一次普通 `SELECT` 时，`m_ids=[101, 102]`，`min=101`，`max=103`，读到 `val=100`（`trx_id=90`）。随后 T103 插入/更新了 `val=400` 并提交。此时 T104 执行第二次普通 `SELECT`，依然只看到 `100`（因为 `103 >= max_trx_id=103`）。**但接着 T104 执行了一条 `UPDATE t SET val = val + 1 WHERE id = 1`！** `UPDATE` 属于**当前读**，必须读取最新已提交版本 `400` 并改写为 `401`，同时把聚簇索引头部的 `DB_TRX_ID` 覆写为 **`104`**！紧接着 T104 再执行第三次普通 `SELECT`，命中的规则 1 `trx_id == creator_trx_id (104)` 成立，于是**同一 RR 事务内竟然从 `100` 突变看到了 `401`**！

为了彻底吃透 RC 与 RR 在每一步的细微差异，我们把完整的并发事务交错状态追踪成时间线表（初始 `id=1` 值为 `100`, `trx_id=90`，同时 `T101` 与 `T102` 均已开启并分别改写为 `200` 和 `300` 但尚未提交）：

| 时刻 | 并发事件 | 版本链（头 → 尾） | RC 当前读视图变化 | RC 读取 | RR 读取（复用首帧） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `t1` | T104 首次普通 `SELECT` | `(300,102)→(200,101)→(100,90)` | `m=[101,102], min=101, max=103` | `100` | `100`（冻结视图） |
| `t2` | T101 提交；T103 改 400 并提交 | `(400,103)→(300,102)→(200,101)→(100,90)` | 新建 `m=[102], min=102, max=104` | **`400`** | `100` |
| `t3` | T102 提交 | 同上 | 新建 `m=[], min=104, max=104` | `400` | `100` |
| `t4` | T104 执行 `UPDATE +1` 再 `SELECT` | `(401,104)→(400,103)→...` | 命中规则 1 `creator=104` | `401` | **`401`（突变！）** |

**为什么 InnoDB 默认用 RR 而互联网大厂（如阿里云、腾讯、美团）很多业务反而建议切到 RC？** 背后是三笔实实在在的工程账：① RC 每次查询新建视图，老版本失效更快，长事务场景下 Undo 版本链更短、读写延迟更稳；② RC **没有常规 Gap Lock**（仅外键和唯一键冲突检查保留），大幅降低第 7 章将会详述的“间隙锁 + 插入意向锁死锁”概率；③ MySQL 5.1 以前使用 `STATEMENT` 格式 Binlog 时，RC 会导致主从复制语句乱序不一致，但现代 `ROW` 格式记录行镜像后，RC 配合 `ROW` Binlog 已经完全主从安全！

下面用两个 MySQL 会话现场复现这个「RR 半幻读」跳变，顺便对照 RC。注意每条 SQL 都要在正确的会话里执行，`SET SESSION` 只影响当前连接：

```sql
-- 会话 A（先建表，再模拟 RR 事务）
SET SESSION transaction_isolation = 'REPEATABLE-READ';
CREATE TABLE t_demo (id INT PRIMARY KEY, val INT) ENGINE=InnoDB;
INSERT INTO t_demo VALUES (1, 100);

BEGIN;
SELECT val FROM t_demo WHERE id = 1;   -- ① 第一次快照读：100，ReadView 在此刻冻结

-- 此时切到会话 B 执行：
--   UPDATE t_demo SET val = 200 WHERE id = 1;
--   COMMIT;

SELECT val FROM t_demo WHERE id = 1;   -- ② RR 复用旧 ReadView：仍读到 100
UPDATE t_demo SET val = val + 1 WHERE id = 1;  -- ③ 当前读：先读最新 200，再写 201
SELECT val FROM t_demo WHERE id = 1;   -- ④ 命中的是自己写的版本：读到 201
COMMIT;
```

```sql
-- 会话 B（另开一个 mysql 连接）
UPDATE t_demo SET val = 200 WHERE id = 1;
COMMIT;
```

预期结果：会话 A 的 ① 输出 `100`，② 输出 `100`，③ 影响 1 行，④ 输出 `201`。若把会话 A 的隔离级别改为 `READ-COMMITTED`，并在 ② 开始前把会话 B 的更新提交，则 ② 会直接读到 `200`——这就是「每句 `SELECT` 重新生成 ReadView」与「首次 `SELECT` 生成后复用」的全部差别。

### `DELETE` 与 `INSERT` 在版本链与 `purge` 中的细节

很多初学者误以为 `DELETE` 会立刻从 B+ 树抹掉行记录。事实上在 MVCC 下，执行 `DELETE` 只是在记录头设置 `delete_mask = 1` 并写入一条 `TRX_UNDO_DEL_MARK_REC` 日志，将 `DB_TRX_ID` 设为当前事务 ID。如果某个更早开启的事务顺着 ReadView 看到该行时认为删除事务尚未提交，它依然会忽略 `delete_mask` 正常返回旧行。直到全局最老的活跃 ReadView 水位超过删除事务 ID（记作 `trx_id < purge_view.min_trx_id`），后台 `purge` 线程才会真正将其从 B+ 树中物理摘除并归还垃圾链表！

此外，理解 **`DB_TRX_ID` 的 48 位空间**与 **`DB_ROLL_PTR` 的 56 位物理指针**也很关键：`DB_ROLL_PTR` 包含 `1 bit is_insert`（区分是否来自插入 Undo）、`7 bit rseg_id`（定位 128 个回滚段之一）、`32 bit page_no` 与 `16 bit offset`（精准寻址 Undo 页内偏移），于是沿版本链回溯只需 `O(1)` 定位下一个 Undo 节点。

> [!WARNING]
> **二级索引上如何执行 MVCC？** 二级索引叶子页**并没有** `DB_TRX_ID` 和 `DB_ROLL_PTR`！它只在页头存了一个 `PAGE_MAX_TRX_ID`（本页最近一次修改的最大事务 ID）。如果查询的 `ReadView.min_trx_id > PAGE_MAX_TRX_ID`，说明整页所有记录肯定都在快照之前提交，直接覆盖索引返回；否则**即使原本满足覆盖索引，也必须回表到聚簇索引**沿着版本链核验可见性！这也是为什么一条走了二级索引的 `SELECT` 明明看似「覆盖索引」，执行计划里却出现大量回表的原因之一。

<details>
<summary>数学推导（可选看）：最老 ReadView 如何决定 purge 水位与 Undo 版本链长度</summary>

**1. 版本链为什么会变长**

聚簇索引里永远只有最新版本。每次 `UPDATE`/`DELETE` 都会在 Undo 里追加一个旧版本，并让旧版本通过 `DB_ROLL_PTR` 串起来。设某一行在时间窗口内被修改 `k` 次，则版本链长度最多为 `k + 1`；一次快照读最坏情况下要从头走 `k` 步才能找到可见版本，读放大约为 `O(k)`。

**2. purge 能删到哪：由最老的 ReadView 决定**

设当前所有活跃 ReadView 中，`min_trx_id` 最小的那个为 `V_old`。任何 `trx_id ≥ V_old.min_trx_id` 的旧版本，都可能被 `V_old` 这个快照看到（因为它尚未提交或在其后提交），所以 `purge` 不能回收；只有 `trx_id < V_old.min_trx_id` 的旧版本、且对应事务已提交、记录已 `delete_mask`/被更新覆盖，才可以安全删除。可以写成：

$$
\text{purge\_safe\_trx} < \min_{\text{view}} \text{min\_trx\_id}
$$

其中 `view` 取遍当前所有活跃的 ReadView。

**3. 长事务的代价**

事务 `T` 在 `t` 时刻创建 ReadView 后一直不提交，它的 `min_trx_id` 就被冻结在 `t` 之前的值。此后每个新事务的 `trx_id` 都更大，它们产生的旧版本全部落在 `purge` 水位以上，无法回收。若 `T` 持续 `D` 秒、期间该行平均每秒被更新 `u` 次，则被按住的版本数约为：

$$
L \approx u \cdot D
$$

`D` 越大、更新越频繁，Undo 与表空间增长越快，快照读回溯的链也越长、延迟越高。这就是「一个忘记提交的事务拖垮整库」的机理：它不一定占很多锁，但会卡住全局 `purge` 水位。

**4. 实践含义**

- 监控最老活跃事务的时长，比监控「有没有锁等待」更早发现 Undo 膨胀。
- 只读报表、导出任务要用短事务或走只读从库；必须长事务时，尽量在隔离级别和业务上拆分。
- InnoDB 的 `History list length` 是 Undo 堆积的体温计；PostgreSQL 对应的是表膨胀、`age(relfrozenxid)` 与 `n_dead_tup`。

</details>

## 架构对比：InnoDB vs PostgreSQL MVCC

同叫 MVCC，MySQL InnoDB 与 PostgreSQL 却走了截然不同的存储路线：

| 对比维度 | MySQL InnoDB | PostgreSQL |
| :--- | :--- | :--- |
| 旧版本存放位置 | 独立 **Undo Log** 表空间（聚簇页原地更新） | 直接留在**堆表（Heap）**中（新插一行元组） |
| 元组头事务标识 | `DB_TRX_ID` + `DB_ROLL_PTR`（13B） | `xmin`（创建事务）+ `xmax`（删除/更新事务） |
| 优点 | 表文件紧凑，回滚/读最新行极快 | 无需长链回溯 Undo，事务回滚瞬时 `O(1)` |
| 代价与痛点 | 长事务拖慢 `purge` 导致 Undo 膨胀 | **写放大与死元组膨胀**：每次 `UPDATE` 写整行新元组且可能连带更新所有二级索引 |
| 清理机制 | 后台 `purge` 线程 | **`VACUUM` / `autovacuum`** 回收死元组并冻结老 XID |

### PostgreSQL 的两大核心机制：HOT 优化与 32 位 XID 回卷

为了缓解堆表多版本更新导致“改 1 列却被迫连带修改 5 棵二级索引指向新 `ctid` 物理地址”的写放大（Uber 著名的 2016 年从 PG 迁回 MySQL 博文就曾剖析此痛点），PostgreSQL 8.3 引入了 **HOT（Heap-Only Tuple，仅堆内元组）**优化：只要满足 ① **更新后的新元组没有修改任何索引列**，且 ② **当前 8KB 堆页内还有足够空闲空间放下新元组**，PostgreSQL 就在同一个页内串联旧元组到新元组的 `t_ctid` 链，**完全不需要修改任何二级索引！**（二级索引仍指向旧槽位，查到后在同页内顺着 HOT 链多跳一步即可拿到最新版本。）

另一个极具系统美感的问题是 **Transaction ID Wraparound（事务 ID 回卷）**。PostgreSQL 的 `xmin`/`xmax` 是 **32 位无符号整数**，取值空间为 `[0, 2^32 - 1]`（约 42.9 亿）。如果采用普通数值比较，计数器归零回绕后“未来新事务”看起来会比老数据还小，导致整张表瞬间逻辑消失！PG 把 32 位整数空间看作一个**模 2^32 的圆环**：对于任意事务 ID，以当前点为起点，**逆时针半圈（过去约 21.4 亿个 ID）视为“过去可见”**，**顺时针半圈（未来约 21.4 亿个 ID）视为“未来不可见”**，判断新旧用的不是普通大小比较，而是带符号的 32 位差值。

因此，任何一行老数据的年龄 `age(xmin)` 绝不能逼近 21.4 亿。后台 `autovacuum` 必须定期扫描并把足够老的元组 `xmin` 替换为特殊常量 **`FrozenTransactionId`（恒为 2）**——这个永久标记比圆环上任何普通事务都老，从而让数据永生！一旦某些僵尸长事务或忘记清理的逻辑复制槽阻止了 `VACUUM` 推进 `relfrozenxid`，PostgreSQL 在非常接近回卷阈值时会强制进入保护模式拒绝新写入（报错类似 `database is not accepting commands to avoid wraparound data loss`），避免历史数据被静默蒸发。具体阈值随版本与配置不同，排查时看 `age(datfrozenxid)`、长事务与复制槽即可。

<details>
<summary>数学推导（可选看）：32 位 XID 回卷为什么用带符号差值判断新旧</summary>

**1. 为什么普通比较会出错**

32 位无符号 XID 的取值空间是 `[0, 2^32 - 1]`，分配时不断递增，超过 `2^32 - 1` 后回到 `0`。假设某行 `xmin = 4294967291`（接近最大值），回卷后新事务 `trx = 3`。按普通数值比较，`4294967291 > 3`，会把老数据当成“比新事务还新”，导致它被误判为未来版本而不可见——整表数据「瞬间消失」。所以必须把 XID 空间当成一个圆环，而不是一条数轴。

**2. 圆环上的「前后半圈」定义**

把 `[0, 2^32 - 1]` 首尾相接成模 `2^32` 的环。规定「`x` 比 `y` 老」当且仅当从 `x` 顺时针走到 `y` 的距离落在前半个圆内：

$$
x \prec y \iff (y - x) \bmod 2^{32} \in [1,\ 2^{31} - 1]
$$

这个区间长度是 `2^31 - 1`（约 21.4 亿），正好是圆环的一半减一。等价的实现是把 `y - x` 当成**带符号 32 位整数**：结果为正且绝对值小于 `2^31`，则 `y` 比 `x` 新；结果为负，则 `x` 比 `y` 新。

**3. 回卷例子**

取 `x = 4294967291`（即 `2^32 - 5`）、`y = 3`：

$$
(y - x) \bmod 2^{32} = (3 - 4294967291) \bmod 2^{32} = 8
$$

`8` 落在 `[1, 2^31 - 1]` 内，所以 `x` 比 `y` 老，符合事实；而普通数值比较 `4294967291 > 3` 会得到相反结论。

**4. 由此推出的工程约束**

- 一个 XID 的「年龄」最大只能是约 `2^31`；为了安全，老元组必须在远早于这个界限时被冻结成 `FrozenTransactionId = 2`（永久比任何普通事务都老，不再参与大小比较）。
- `autovacuum` 的 `age(relfrozenxid)` / `age(datfrozenxid)` 就是在量「离回卷还有多远」。长事务、复制槽、被遗弃的准备事务都会阻止 `VACUUM` 推进冻结水位，所以它们是最常见的 XID 回卷告警根因。
- 这也是为什么「32 位事务 ID 的分布式数据库」需要事务 ID 分段或 64 位事务号：单纯按时间递增的 32 位 ID，在高写入速率下几十天就可能绕一圈。

</details>

## 完整可运行实验：模拟 InnoDB ReadView 可见性（RC vs RR）

以下 Python 代码精确实现了 `ReadView` 四字段可见性函数，并完整重现了 4 个关键时间点：初始读、T101/T103 提交（T102 仍活跃）、全部提交、以及 RR 事务 `T104` 自身执行 `UPDATE +1` 后的“写后读跳变”现象。

```python
from dataclasses import dataclass
from typing import List, Optional, Tuple


@dataclass
class VersionNode:
    val: int
    trx_id: int


@dataclass
class ReadView:
    m_ids: List[int]
    min_trx_id: int
    max_trx_id: int
    creator_trx_id: int = 0

    def is_visible(self, trx_id: int) -> bool:
        if trx_id == self.creator_trx_id:
            return True
        if trx_id < self.min_trx_id:
            return True
        if trx_id >= self.max_trx_id:
            return False
        if trx_id in self.m_ids:
            return False
        return True


def mvcc_select(chain: List[VersionNode], rv: ReadView) -> Optional[Tuple[int, int]]:
    # chain[0] 是聚簇索引最新记录，后续依次为 Undo Log 旧版本
    for node in chain:
        if rv.is_visible(node.trx_id):
            return node.val, node.trx_id
    return None


if __name__ == "__main__":
    # 初始版本链（T90 已提交，T101 与 T102 活跃未提交）
    chain_t1 = [
        VersionNode(300, 102),
        VersionNode(200, 101),
        VersionNode(100, 90),
    ]
    rv_rr = ReadView(m_ids=[101, 102], min_trx_id=101, max_trx_id=103, creator_trx_id=0)
    print("t1 (101,102 活跃)          RR/RC:", mvcc_select(chain_t1, rv_rr))

    # t2: T101 提交，T103 插入 400 并提交，T102 仍活跃
    chain_t2 = [VersionNode(400, 103)] + chain_t1
    rv_rc_t2 = ReadView(m_ids=[102], min_trx_id=102, max_trx_id=104, creator_trx_id=0)
    print("t2 (101,103 已提交;102 活跃) RR   :", mvcc_select(chain_t2, rv_rr))
    print("t2 (101,103 已提交;102 活跃) RC   :", mvcc_select(chain_t2, rv_rc_t2))

    # t3: 所有并发事务均已提交
    rv_rc_t3 = ReadView(m_ids=[], min_trx_id=104, max_trx_id=104, creator_trx_id=0)
    print("t3 (全部已提交)             RR   :", mvcc_select(chain_t2, rv_rr))
    print("t3 (全部已提交)             RC   :", mvcc_select(chain_t2, rv_rc_t3))

    # t4: RR 事务 T104 执行 UPDATE val = val + 1（当前读拿到最新 400，写入 401）
    chain_t4 = [VersionNode(401, 104)] + chain_t2
    rv_rr_after_upd = ReadView(
        m_ids=rv_rr.m_ids,
        min_trx_id=rv_rr.min_trx_id,
        max_trx_id=rv_rr.max_trx_id,
        creator_trx_id=104,
    )
    print("t4 (RR 下自身 UPDATE+1 后)  RR   :", mvcc_select(chain_t4, rv_rr_after_upd))
```

预期输出：

```text
t1 (101,102 活跃)          RR/RC: (100, 90)
t2 (101,103 已提交;102 活跃) RR   : (100, 90)
t2 (101,103 已提交;102 活跃) RC   : (400, 103)
t3 (全部已提交)             RR   : (100, 90)
t3 (全部已提交)             RC   : (400, 103)
t4 (RR 下自身 UPDATE+1 后)  RR   : (401, 104)
```

短短 35 行代码，将 MVCC 读视图、RC 与 RR 行为差异，以及“为什么 RR 下自己更新后能看到他人提交的修改”全部还原得一目了然！建议你把 `rv_rr_after_upd.creator_trx_id` 改成 0 再跑一次，会发现 t4 又变回 `(100, 90)`——这能帮你彻底记住规则 1 的「自己改的恒可见」。

## 面试高频与速查

**Q：MVCC 是什么？InnoDB 怎么实现 MVCC？**
A：MVCC（多版本并发控制）让读操作不加锁也能读到一致快照：每行保留多个历史版本，普通 `SELECT` 按 ReadView 找到对自己可见的版本，读写互不阻塞。InnoDB 的实现是：聚簇索引记录带 `DB_TRX_ID`（最后修改事务 ID）与 `DB_ROLL_PTR`（指向 Undo 中的上一个版本），Undo 把旧版本串成版本链；事务第一次快照读时生成 `ReadView`，沿版本链从新到旧找第一个可见版本。`DELETE` 只是打删除标记，`purge` 线程等没有老 ReadView 依赖后才物理回收。

**Q：ReadView 有哪四个字段？可见性怎么判？**
A：`m_ids`（创建快照时的活跃事务 ID 列表）、`min_trx_id`（活跃最小 ID）、`max_trx_id`（下一个待分配 ID，不是 `max(m_ids)`）、`creator_trx_id`（自己的事务 ID）。判定顺序：自己的版本恒可见；`trx_id < min_trx_id` 可见；`trx_id ≥ max_trx_id` 不可见；落在 `[min, max)` 的，在 `m_ids` 中则不可见，不在则可见（说明快照前已提交）。记忆点：`max_trx_id` 是「未来事务的起点」，不是活跃集合的最大值。

**Q：RC 和 RR 的本质区别？为什么 RR 下 `UPDATE` 后能读到别人提交的数据？**
A：只差 ReadView 的创建时机：RC 每句 `SELECT` 新建，RR 在事务第一次快照读时创建后一直复用。RR 下 `UPDATE` 是当前读，它绕过 ReadView 直接读最新已提交版本并改写，同时把行的 `DB_TRX_ID` 改成自己；之后的普通 `SELECT` 沿版本链先遇到自己写的版本，命中 `trx_id == creator_trx_id` 恒可见，于是「同一事务内读到值突变」。这不是隔离失效，而是「快照读 + 当前读」混用的预期行为。

**Q：幻读是什么？InnoDB 的 RR 能防幻读吗？**
A：幻读是同一范围查询两次，期间别人插入/删除了满足条件的行，导致结果集行数变化。InnoDB RR 下：纯快照读靠复用 ReadView 防幻读（新插入的行事务 ID ≥ max_trx_id，不可见）；纯当前读靠 Next-Key Lock 锁住记录与间隙防幻读；但两者混用时可能出现「快照读没看到、当前读却改到了/看到了」的缝隙。所以面试回答要分「快照读」「当前读」「混用」三种情况，而不是简单说「RR 能/不能防幻读」。

**Q：写偏斜（Write Skew）是什么？RR 或快照隔离能防吗？怎么修？**
A：两个事务读取同一组数据、依据同一个不变量各自判断，然后修改**不同的行**；因为不改同一行，没有写写冲突，快照隔离/RR 都可能让双方都提交，结果击穿不变量（值班表 0 人在岗、两个账户同时取款导致总余额为负）。修复：① 用 `SELECT ... FOR UPDATE` 锁住共同的判断依据（把读变成当前读并阻塞对方）；② 物化冲突行，把约束收敛到一行上做条件更新（如 `UPDATE shift SET cnt = cnt - 1 WHERE cnt >= 2`）；③ PostgreSQL 用 `SERIALIZABLE`（SSI）让其中一个事务以 `40001 serialization_failure` 中止；④ 唯一约束/条件更新兜底。单纯调高隔离级别到 RR 不够。

**Q：为什么很多互联网公司把 MySQL 从 RR 改成 RC？有什么代价？**
A：收益：① 每句查询新建 ReadView，旧版本更快被回收，长事务下 Undo 链短、延迟稳；② RC 基本不加 Gap Lock（除唯一键/外键检查外），大幅减少间隙锁与插入意向锁死锁；③ 配合 `ROW` Binlog 后主从一致。代价：① 同一事务内两次读可能看到不同结果，业务不能依赖 RR 的「事务内可重复读」；② 依赖 `STATEMENT` Binlog 的老系统会主从错乱，必须确认 `binlog_format=ROW`；③ 对「先查再改」的业务更不友好，必须用原子 SQL 或显式锁。切换前先审计业务是否依赖 RR 语义。

**Q：InnoDB 和 PostgreSQL 的 MVCC 有什么区别？**
A：InnoDB 是「原地更新 + 旧版本放独立 Undo 表空间」，聚簇索引里永远是最新版本，读旧数据顺版本链回溯；优点是表文件紧凑、读最新行快，代价是长事务卡 `purge` 导致 Undo 膨胀、回滚要逆序撤销。PostgreSQL 是「堆表多版本」：`UPDATE` 是插入新元组，旧元组留在堆表里，元组头用 `xmin`/`xmax` 标记事务；优点是回滚瞬间完成、无需长链回溯；代价是写放大、死元组膨胀，必须靠 `VACUUM`/`autovacuum` 回收，且 32 位 XID 有回卷问题。再补充 HOT：不修改索引列且同页有空位时，新元组不更新二级索引，缓解写放大。

**Q：PostgreSQL 的 XID 回卷是什么？为什么需要冻结？**
A：32 位无符号事务 ID 用满 `2^32` 后会从 0 重新开始，普通数值比较会把「未来新事务」当作比老数据小。PG 用模 `2^32` 的圆环和带符号差值判断新旧：`x` 比 `y` 老当且仅当 `(y - x) mod 2^32` 落在 `[1, 2^31 - 1]`。因此老数据的年龄不能逼近约 21.4 亿；`autovacuum` 会把足够老的元组 `xmin` 冻结成 `FrozenTransactionId`（恒为 2），让它永久比任何普通事务都老。长事务、失效复制槽、孤儿 prepared transaction 会阻止冻结推进，严重时数据库拒绝写入，报 `database is not accepting commands to avoid wraparound data loss` 之类错误。

**Q：长事务为什么危险？怎么排查？**
A：长事务会一直持有一个老 ReadView，阻塞 `purge` 回收旧版本，导致 Undo 表空间/堆表膨胀、快照读回溯变慢；同时持有锁与连接、放大主从延迟，甚至阻止 PostgreSQL 冻结 XID。排查：MySQL 查 `information_schema.innodb_trx` 按 `trx_started` 找最老事务、`SHOW ENGINE INNODB STATUS` 的 `History list length` 与 Undo 表空间大小；PG 查 `pg_stat_activity` 里 `xact_start` 最早的非空事务、`pg_stat_user_tables.n_dead_tup`、`age(datfrozenxid)` 与 `pg_replication_slots`。处理：`KILL` / `pg_terminate_backend` 前确认事务是否在等外部资源，再从代码上拆短事务、给查询加超时。

**Q：普通 `SELECT`、`SELECT ... FOR UPDATE`、`LOCK IN SHARE MODE` 有什么区别？**
A：普通 `SELECT` 是快照读，走 MVCC 不加锁（InnoDB），读的是 ReadView 对应版本；`SELECT ... FOR UPDATE` 是当前读，读最新已提交版本并加排他锁（X），阻塞其他当前读与修改；`SELECT ... FOR SHARE`（旧语法 `LOCK IN SHARE MODE`）是当前读加共享锁（S），多个事务可共享读，但会阻塞写。`UPDATE`/`DELETE`/`INSERT` 也是当前读。业务里的「先查后改」要么换成原子条件更新，要么用 `FOR UPDATE` 明确告诉数据库「这条记录要改，别人排队」。

**一句话记住**

- 聚簇索引只有最新版，旧版本挂在 Undo 版本链上；`DB_TRX_ID` 指向谁改的，`DB_ROLL_PTR` 指向上一版。
- ReadView 四字段：`m_ids`、`min_trx_id`、`max_trx_id`（下一个待分配 ID）、`creator_trx_id`；自己改的恒可见，`< min` 可见，`≥ max` 不可见，中间看是否在 `m_ids`。
- RC 与 RR 只差 ReadView 时机：每句新建还是首次创建后复用；快照读不加锁、当前读读最新并加锁，`UPDATE`/`FOR UPDATE` 混用会让你看到「突变」。
- 写偏斜靠「锁共同依据 / 物化冲突行 / `SERIALIZABLE`」修，光升到 RR 没用。
- 长事务是 Undo 膨胀与 PG 回卷告警的头号根因；看到历史版本堆积，先查最老未提交事务。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| RR 下 `SELECT` 看不到订单，但紧接着 `UPDATE` 竟然影响了 1 行并能查出来了 | 快照读复用旧 ReadView，而 `UPDATE` 是当前读改写了行上的 `DB_TRX_ID` 为自己 | 需强一致读取并修改时，直接用 `SELECT ... FOR UPDATE` 或原子条件更新 `WHERE status = ...` |
| 扣款逻辑先 `SELECT balance` 查余额再 `UPDATE balance = new_val` 并发超扣 | 普通 `SELECT` 是快照读，不加锁且存在丢失更新与写偏斜 | 改用原子 SQL `UPDATE acct SET bal = bal - 100 WHERE id = ? AND bal >= 100` 校验影响行数，或悲观锁 `FOR UPDATE` |
| 大型后台批量报表查询拖垮线上 InnoDB 性能 | 报表长事务一直持有一个极老的 ReadView，Undo 版本链越来越长、所有并发点查被迫沿长链遍历 | 报表迁往只读分析从库；线上务必严控事务生命周期，隔离级别视业务可评估 `RC` 缩短快照寿命 |
| PostgreSQL 突发拒写并报警 `database must be vacuumed` | 32 位 `xmin` 事务 ID 接近 20 亿回卷阈值，`autovacuum` 跟不上写入速度 | 检查长事务/失效复制槽是否阻塞 `VACUUM`，调优 `autovacuum_vacuum_cost_limit`、`autovacuum_max_workers` |
| 同一事务里两次 `SELECT COUNT(*)` 结果不一样，但隔离级别明明是 RR | 其中一次用了 `FOR UPDATE`/`FOR SHARE` 或 `UPDATE`，它们都是当前读；或连接被连接池换了 session，`SET SESSION` 没生效 | 用 `SELECT @@transaction_isolation;` 确认当前连接；排查 SQL 中是否混入当前读；需要稳定快照用 `START TRANSACTION WITH CONSISTENT SNAPSHOT` |
| MySQL 改 RC 后出现主从数据不一致 | Binlog 仍是 `STATEMENT` 格式，RC 下语句级复制顺序可能与主库执行顺序不同 | `binlog_format=ROW`；切换前用 `SHOW VARIABLES LIKE 'binlog_format'` 与 `performance_schema` 审计；用 `pt-table-checksum` 校验 |
| PostgreSQL 表体积只增不减、查询越来越慢 | `autovacuum` 被长事务/复制槽/频繁中断挡住，死元组无法回收（表膨胀） | 查 `pg_stat_activity` 长事务、`pg_replication_slots` 的 `active`/`xmin`；对重点表调低 `autovacuum_vacuum_scale_factor` 或手动 `VACUUM`；避免大事务长期不提交 |
| 业务用「先查在岗人数，再把某人置 0」防不住 0 人在岗 | 写偏斜：两事务改不同行，RR/快照隔离不冲突；`FOR UPDATE` 使用不当（只锁自己改的那一行）也无效 | 锁住共同的判断依据（如 `SELECT ... WHERE on_duty=1 FOR UPDATE` 锁全部门禁行），或把计数收敛到一行条件更新，或 PG 用 `SERIALIZABLE` |

### 排错命令与定位步骤

1. **先确认当前连接的真实隔离级别与事务状态**

   ```sql
   -- MySQL：会话级/全局级隔离级别（8.0 用 transaction_isolation，旧版本是 tx_isolation）
   SELECT @@transaction_isolation AS session_iso, @@global.transaction_isolation AS global_iso;
   -- 当前连接是否有未提交事务（有则可能正在持有老 ReadView）
   SELECT trx_id, trx_state, trx_started, trx_mysql_thread_id,
          TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS age_sec,
          trx_rows_modified, LEFT(trx_query, 60) AS query_tail
   FROM information_schema.innodb_trx
   ORDER BY trx_started
   LIMIT 10;
   ```

   预期：核心业务通常看到 `REPEATABLE-READ` 或 `READ-COMMITTED`；若 `age_sec` 很大（分钟级）且 `trx_rows_modified` 不小，就是慢事务/卡事务。`trx_state` 为 `RUNNING` 可能只是大查询，`LOCK WAIT` 则要转第 7 章看锁。

2. **看 Undo 堆积与 `purge` 是否被卡住**

   ```sql
   -- InnoDB 状态：History list length 持续上涨通常意味 purge 被最老 ReadView 拖住
   SHOW ENGINE INNODB STATUS\G
   -- 关注输出中的：History list length / Trx id counter / Purge done for trx's n:o / undo n:o
   ```

   ```bash
   mysql -h127.0.0.1 -uroot -p -e "SHOW ENGINE INNODB STATUS\G" \
     | grep -E "History list length|Trx id counter|Purge done|Read views open|Trx read view will not see trx"
   ```

   预期：`History list length` 长期居高不下（例如几十万以上）且不断上涨，同时 `Purge done for trx's n:o` 停在某个远早于 `Trx id counter` 的位置 → `purge` 被最老的活跃视图/事务挡住，回去用 `innodb_trx` 找老事务。

3. **PostgreSQL：查长事务、死元组与冻结水位**

   ```sql
   -- 长事务：按事务开始时间排序，看是否有跑了几小时还没结束的 xact_start
   SELECT pid, usename, state, xact_start, NOW() - xact_start AS xact_age,
          wait_event_type, wait_event, LEFT(query, 80) AS query_tail
   FROM pg_stat_activity
   WHERE xact_start IS NOT NULL
   ORDER BY xact_start
   LIMIT 10;

   -- 死元组与 autovacuum 情况；表膨胀看 n_dead_tup 与 last_autovacuum
   SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, last_vacuum
   FROM pg_stat_user_tables
   ORDER BY n_dead_tup DESC
   LIMIT 10;

   -- 数据库级冻结年龄：age 越大越接近回卷危险区
   SELECT datname, age(datfrozenxid) AS xid_age,
          pg_size_pretty(pg_database_size(datname)) AS db_size
   FROM pg_database
   ORDER BY xid_age DESC
   LIMIT 5;

   -- 是否有复制槽按住旧事务
   SELECT slot_name, active, xmin, catalog_xmin, restart_lsn
   FROM pg_replication_slots
   ORDER BY xmin NULLS LAST;
   ```

   预期：`xact_age` 出现小时级事务就是重点嫌疑；`n_dead_tup` 持续增长而 `last_autovacuum` 很久没动，说明 autovacuum 被阻塞或配置过于保守；`xid_age` 超过十亿要立即处理；`pg_replication_slots` 中 `active=false` 但 `xmin` 很老，是常见「幽灵长事务」。

4. **复现「快照读 vs 当前读」问题**

   ```sql
   -- 在测试库开两个会话，按本章 SQL 示例操作；用 performance_schema 看事务实际执行了哪些语句
   SELECT THREAD_ID, SQL_TEXT, ROWS_AFFECTED, TIMER_WAIT / 1e9 AS ms
   FROM performance_schema.events_statements_history
   WHERE SQL_TEXT IS NOT NULL
   ORDER BY TIMER_START DESC
   LIMIT 20;
   ```

   MySQL 8.0 的 `events_statements_history` 需要按线程开启/读取（`performance_schema` 相关 consumer 默认开启部分）；如果查不到，确认 `performance_schema=ON` 与 `events_statements_history` consumer。它的价值是还原因连接池复用导致「看起来是同一事务，其实是不同连接」的问题。

5. **确认当前读有没有走错计划**

   ```sql
   EXPLAIN SELECT * FROM on_call WHERE on_duty = 1 FOR UPDATE;
   -- 预期 type 不是 ALL；若走全表扫描，当前读可能锁住整表记录与间隙（第 7 章详述）
   SHOW WARNINGS;
   ```

### 工程实践建议

- **「先查后改」一律改成原子 SQL 或显式锁**：`UPDATE ... WHERE balance >= 100` 校验 `ROW_COUNT()`；不能一条 SQL 表达时用 `SELECT ... FOR UPDATE` 锁住判断依据，而不是普通 `SELECT` 后再改。
- **隔离级别按业务显式声明，不依赖默认值**：MySQL 默认 RR 可继续用，但高并发、易死锁、长事务多的业务评估 `RC + ROW Binlog`；PostgreSQL 默认 RC，需要跨行不变量时用 `SERIALIZABLE` 或显式锁，而不是假设 RC 能防写偏斜。
- **事务尽量短，报表与导出隔离**：只读分析走从库/分析型库；批量任务拆分提交；给事务加超时与监控，避免一个报表把线上 Undo 拖爆。
- **把业务不变量落到数据库约束上**：能加唯一索引、外键、`CHECK`、条件更新就加；数据库约束是最后一道防线，比应用层「先查后改」可靠得多。
- **PostgreSQL 运维三件套**：监控 `age(datfrozenxid)`、长事务、失效复制槽；大表按需调 autovacuum 阈值；升级/迁移时确认 XID 冻结与 `VACUUM` 状态。
- **MySQL 运维三件套**：监控 `History list length`、最老事务时长、Undo 表空间大小；确认 Binlog 为 `ROW`；切隔离级别前在从库/测试环境验证业务语义与主从一致。

## 实战小任务：20 分钟用 Python 复现写偏斜并修好它

**目标**：不装 MySQL 也能看清写偏斜的机理——两个事务基于同一份快照各自检查「在岗人数 ≥ 2」，然后改不同的行，提交后约束被击穿。然后加一把「当前读锁」把「查人数 + 改状态」串行化，再跑一次，约束保住了。

**步骤**

1. 新建 `write_skew.py`，粘贴下面的代码。`MiniTable` 只实现三件事：保存各版本、按快照读、按当前读；`run_write_skew(False)` 模拟两个快照事务，`run_write_skew(True)` 用「当前读 + 串行化」模拟 `SELECT ... FOR UPDATE`。
2. 运行 `python write_skew.py`，核对预期输出。
3. 把 `with_guard=False` 时 T1、T2 的修改行换一下（T1 改 B、T2 改 A），确认结论不变：只要两者基于同一份快照、且改的不是同一行，写偏斜照样发生。
4. 思考：如果两事务改的是同一行（比如都 `UPDATE A SET on_duty = 0`），InnoDB 会发生什么？——第二个事务会被行锁阻塞，等第一个提交后，它读到的当前值已变；但要小心，如果更新条件没有重新校验人数，仍可能把两个人同时置 0。这说明「加锁」与「锁对范围」是两件事。

```python
from dataclasses import dataclass, field
from typing import Dict, List


@dataclass
class Version:
    value: int
    trx: int          # 写入该版本的事务 ID；0 表示初始已提交数据


@dataclass
class Row:
    chain: List[Version] = field(default_factory=list)

    def visible_value(self, committed: set) -> int:
        """从新到旧找第一个“已提交事务”写的版本，模拟沿版本链回溯。"""
        for v in reversed(self.chain):
            if v.trx in committed:
                return v.value
        raise RuntimeError("版本链里没有可见版本")

    def update(self, value: int, trx: int) -> None:
        self.chain.append(Version(value, trx))


class MiniTable:
    """极简 MVCC 表：只保留“已提交版本 + 快照读 + 当前读”，用于观察写偏斜。"""

    def __init__(self, rows: Dict[str, int]):
        self.rows = {k: Row([Version(v, 0)]) for k, v in rows.items()}
        self.committed = {0}      # 已提交事务集合；0 是初始数据
        self.next_trx = 0

    def begin(self) -> int:
        self.next_trx += 1
        return self.next_trx

    def snapshot_read(self) -> Dict[str, int]:
        """事务开始时冻结的视图：只看创建快照前已提交的版本。"""
        frozen = set(self.committed)
        return {k: r.visible_value(frozen) for k, r in self.rows.items()}

    def current_read(self) -> Dict[str, int]:
        """当前读：总是读最新已提交版本。"""
        return {k: r.visible_value(self.committed) for k, r in self.rows.items()}

    def commit_update(self, key: str, value: int, trx: int) -> None:
        self.rows[key].update(value, trx)
        self.committed.add(trx)


def on_duty_count(values: Dict[str, int]) -> int:
    return sum(values.values())


def run_write_skew(with_guard: bool) -> None:
    table = MiniTable({"A": 1, "B": 1})   # 两名医生都在岗
    mode = "加锁" if with_guard else "无锁"
    if not with_guard:
        # 两个事务都在对方提交前开启快照，各自看到“2 人在岗”
        t1, t2 = table.begin(), table.begin()
        snap1, snap2 = table.snapshot_read(), table.snapshot_read()
        for name, snap, key, trx in [("T1", snap1, "A", t1), ("T2", snap2, "B", t2)]:
            if on_duty_count(snap) >= 2:
                table.commit_update(key, 0, trx)
                print(f"[{mode}] {name} 快照看到在岗 {on_duty_count(snap)} 人 -> 把 {key} 置 0，提交")
            else:
                print(f"[{mode}] {name} 快照看到在岗 {on_duty_count(snap)} 人 -> 拒绝修改")
    else:
        # 用“加锁后做当前读”模拟 SELECT ... FOR UPDATE：两个事务被串行化
        for name, key in [("T1", "A"), ("T2", "B")]:
            trx = table.begin()
            cur = table.current_read()
            if on_duty_count(cur) >= 2:
                table.commit_update(key, 0, trx)
                print(f"[{mode}] {name} 当前读看到在岗 {on_duty_count(cur)} 人 -> 把 {key} 置 0，提交")
            else:
                print(f"[{mode}] {name} 当前读看到在岗 {on_duty_count(cur)} 人 -> 拒绝修改")
    final = table.current_read()
    print(f"[{mode}] 最终 A={final['A']}, B={final['B']}，在岗人数={on_duty_count(final)}")


if __name__ == "__main__":
    print("=== 无锁：RR/快照隔离下的写偏斜 ===")
    run_write_skew(with_guard=False)
    print("\n=== 加锁：FOR UPDATE 串行化“查人数 + 改状态” ===")
    run_write_skew(with_guard=True)
```

预期输出：

```text
=== 无锁：RR/快照隔离下的写偏斜 ===
[无锁] T1 快照看到在岗 2 人 -> 把 A 置 0，提交
[无锁] T2 快照看到在岗 2 人 -> 把 B 置 0，提交
[无锁] 最终 A=0, B=0，在岗人数=0

=== 加锁：FOR UPDATE 串行化“查人数 + 改状态” ===
[加锁] T1 当前读看到在岗 2 人 -> 把 A 置 0，提交
[加锁] T2 当前读看到在岗 1 人 -> 拒绝修改
[加锁] 最终 A=0, B=1，在岗人数=1
```

**回到真实 MySQL（可选，5 分钟）**：把上面的模拟映射到两张会话上，验证 `FOR UPDATE` 的效果：

```sql
-- 建表并初始化：两名医生在岗
CREATE TABLE on_call (doctor VARCHAR(8) PRIMARY KEY, on_duty TINYINT NOT NULL) ENGINE=InnoDB;
INSERT INTO on_call VALUES ('A', 1), ('B', 1);

-- 会话 A（RR 或 RC 均可）
SET SESSION transaction_isolation = 'READ-COMMITTED';
BEGIN;
SELECT COUNT(*) FROM on_call WHERE on_duty = 1 FOR UPDATE;  -- 锁住“在岗”的全部行；T2 的同一句会阻塞
-- 若上面结果 >= 2，则：
UPDATE on_call SET on_duty = 0 WHERE doctor = 'A';
COMMIT;

-- 会话 B（在 A 提交后再执行这句，拿到锁后重新读）
BEGIN;
SELECT COUNT(*) FROM on_call WHERE on_duty = 1 FOR UPDATE;  -- 此时只会看到 1 人
-- 应用层判断 < 2，直接 ROLLBACK，不执行 UPDATE
ROLLBACK;
```

预期：会话 B 的 `SELECT ... FOR UPDATE` 在 A 提交前一直阻塞；A 提交后 B 读到 `1`，业务拒绝请假，最终 `SELECT COUNT(*) FROM on_call WHERE on_duty = 1` 为 `1`。注意 `FOR UPDATE` 必须锁住「判断依据涉及的全部行」，只锁自己改的那一行是没用的。

**验收标准**

- `python write_skew.py` 输出中，无锁场景最终在岗人数为 `0`，加锁场景为 `1`；你能指着代码说清「快照读」与「当前读」分别对应哪个函数。
- 能解释为什么 Python 里 `snapshot_read` 冻结的是 `committed` 集合（创建快照那一刻已提交的事务），以及为什么 `commit_update` 之后另一个事务的快照看不到新版本。
- 能写出至少两种真实 SQL 修复：`SELECT ... FOR UPDATE` 锁住判断依据；把计数收敛到单行做条件更新 `UPDATE ... WHERE cnt >= 2`；能补充 PostgreSQL 用 `SERIALIZABLE` 的第三种。
- 能说清为什么「把隔离级别从 RC 调到 RR」不能修写偏斜。

**可选扩展**

- 把 `run_write_skew` 改成两个 `threading.Thread`，用 `threading.Lock` 包住「当前读 + 判断 + 更新」，观察加锁后两个线程的执行顺序，以及无锁时可能出现哪些交错。
- 给 `Row` 增加 `delete_mask` 与 `purge(committed)`，模拟「老快照还在引用 → 旧版本不能回收」；观察旧事务迟迟不提交时版本链如何增长。
- 增加一个读已提交模式：每句 `snapshot_read` 都用最新的 `committed`，对比 RC 与 RR 对同一段代码的行为差异。

## 本章小结

- **MVCC 的目标是让读不加锁、写不阻塞读**：聚簇索引只留最新版，旧版本挂在 Undo 版本链上，`DB_TRX_ID`/`DB_ROLL_PTR` 把版本串起来。
- **ReadView 四字段决定「谁可见」**：`m_ids`、`min_trx_id`、`max_trx_id`（下一个待分配 ID）、`creator_trx_id`；自己改的恒可见，小于低水位可见，大于等于高水位不可见，中间看是否还在活跃列表。
- **RC 与 RR 只差 ReadView 时机**：RC 每句 `SELECT` 新建；RR 首次快照读创建后复用。`UPDATE`/`FOR UPDATE` 是当前读，不走旧 ReadView，所以会出现「RR 下自己更新后读到别人提交的值」。
- **幻读与写偏斜是两回事**：幻读是范围结果集行数变化，InnoDB RR 靠快照复用 + Next-Key Lock 分别防；写偏斜是两个事务改不同行、基于同一快照共同击穿不变量，RR 防不住，要靠锁共同依据、物化冲突行或 `SERIALIZABLE`。
- **InnoDB vs PostgreSQL**：一个「原地更新 + Undo 版本链 + purge」，一个「堆表多版本 + xmin/xmax + VACUUM + 32 位 XID 回卷」；前者怕长事务拖 Undo，后者怕写放大与死元组/冻结水位。
- **遇到问题查哪里**：先确认连接真实隔离级别与 SQL 是快照读还是当前读；MySQL 看 `information_schema.innodb_trx`、`SHOW ENGINE INNODB STATUS` 的 History list length 与 Undo 表空间；PostgreSQL 看 `pg_stat_activity` 长事务、`pg_stat_user_tables.n_dead_tup`、`age(datfrozenxid)` 与复制槽。配合第 7 章的 Next-Key Lock，才能把并发问题真正落地。

## 动手练习与思考题

1. **ReadView 区间边界手推**：假设某版本链从新到旧依次为 `(v=50, trx=205)`、`(v=40, trx=202)`、`(v=30, trx=200)`、`(v=20, trx=195)`、`(v=10, trx=180)`。现在事务 `T203`（`creator_trx_id=203`）执行普通 `SELECT`，其 `ReadView` 为 `m_ids=[195, 202, 203]`, `min_trx_id=195`, `max_trx_id=204`。请逐节点代入 4 条判定规则，写出最终返回哪一个版本？

<details>
<summary>参考答案与解题思路</summary>

从链头开始逐个判定：
1. `trx=205`：$\ne 203$，不小于 `195`，**`205 >= max_trx_id (204)` → 不可见**。
2. `trx=202`：$\ne 203$，落在 `[195, 204)` 之间，检查 **`202 in m_ids` → 不可见**。
3. `trx=200`：$\ne 203$，落在 `[195, 204)` 之间，检查 **`200 not in m_ids` → 可见！**

最终立即停止遍历，返回 **`(v=30, trx=200)`**！（本题专门测试易错点：千万别以为 `trx > min_trx_id` 就一定不可见，落在 `[min, max)` 却不在 `m_ids` 里的 `200` 是在快照创建前已经提交的事务！）

</details>

2. **RR 下 `BEGIN` 后何时真正创建快照？** 设表 `t(id PK, v)` 原有 `(1, 10)`。时间线：T1 执行 `BEGIN;`（不查任何表）→ T2 执行 `UPDATE t SET v=20 WHERE id=1; COMMIT;` → T1 执行 `SELECT v FROM t WHERE id=1;`。请问 T1 在 InnoDB `RR` 级别下读到 `10` 还是 `20`？如果希望 `BEGIN` 那一瞬间就冻结快照，该用什么语句？

<details>
<summary>参考答案与解题思路</summary>

T1 会读到 **`20`**！因为在 InnoDB `RR` 级别下，`BEGIN`（或 `START TRANSACTION`）本身**不会**创建 `ReadView`（也不会分配真实 `trx_id`），直到事务内**第一条普通 `SELECT` 语句执行的那一刻**才正式生成 `ReadView`——此时 T2 已经提交，因此 `20` 对 T1 可见。如果希望在开启事务瞬间立刻冻结快照（例如 `mysqldump --single-transaction`），必须显式执行 **`START TRANSACTION WITH CONSISTENT SNAPSHOT;`**。

</details>

3. **写偏斜工程修复**：在医院值班表 `on_call(doctor_id PK, on_duty INT)` 中，A、B 两位医生初始均 `on_duty = 1`。业务规则要求“至少保留 1 名医生值班”。如果两个事务在 PostgreSQL `RR` 或 MySQL `RR` 下并发执行 `SELECT COUNT(*) FROM on_call WHERE on_duty=1;`（均查到 2），然后各自把自己的 `on_duty` 改成 `0`，如何用最简单可靠的 SQL 修复该写偏斜？

<details>
<summary>参考答案与解题思路</summary>

三种常用工程解：
1. **在 MySQL InnoDB 下改用当前读锁住全部相关行**：`SELECT doctor_id FROM on_call WHERE on_duty = 1 FOR UPDATE;` 此时 T1 持锁期间 T2 阻塞；T1 提交将 A 改为 0 后，T2 醒来重新读到仅剩 1 人在岗，拒绝 B 请假。
2. **引入共享父行 / 互斥锁行（Materializing Conflicts）**：例如在班次表 `shift(shift_id, active_cnt)` 中先 `UPDATE shift SET active_cnt = active_cnt - 1 WHERE shift_id = ? AND active_cnt >= 2`，把跨多行的隐式约束显式收敛到单行排他锁上，影响行数为 0 就回滚。
3. **PostgreSQL 下切至 `SERIALIZABLE`（SSI）**：内核自动检测读写依赖环（rw-antidependency），提交时直接令其中一方报 `40001 serialization_failure` 供应用层重试。

</details>

4. **长事务与 Undo 估算**：某 InnoDB 表的一行，每秒被更新 20 次；一个忘了提交的报表事务持续 10 分钟持有 ReadView。期间这条行的版本链大约被按住多少个旧版本？如果 `purge` 一次能回收 1000 个版本/秒，至少需要多久才能清完？这个估算对业务有什么启示？

<details>
<summary>参考答案与解题思路</summary>

按简化模型 `L ≈ u × D`：

- 每秒 20 次、持续 `10 分钟 = 600 秒`，被按住的版本约 `20 × 600 = 12,000` 个。
- `purge` 以 1000 个/秒回收，至少需要 `12,000 / 1000 = 12 秒` 才能清完；真实系统还要处理其他表、索引和 Undo 页，耗时通常更长。
- 启示：① 长事务的代价随时间线性增长，且会波及其他行/表；② 报表类查询应走只读实例、拆成小批或限制执行时间；③ 监控 `History list length` 与最老事务时长，在 Undo 膨胀前就告警；④ 这里只估了一行，如果事务涉及大量行，版本数更大，磁盘与延迟压力会成倍放大。

注意这是用于建立量级直觉的简化模型，实际 `purge` 速率受 I/O、History list 长度、脏页与 Undo 表空间布局影响。

</details>
