---
category: 计算机核心课程
date: 2026-09-19
draft: false
series: databases
series_order: 5
series_title: 数据库
tags: [数据库, SQL]
title: 数据库 05 · 锁、并发控制与恢复
---

## 本篇你要学会

- 给锁按粒度分类：全局锁、表级锁、行级锁，说出意向锁（Intention Lock）的用途
- 说清记录锁（Record Lock）、间隙锁（Gap Lock）、临键锁（Next-Key Lock）各自锁住什么
- 复现一次死锁（Deadlock），用 SHOW ENGINE INNODB STATUS 找到互相等待的事务
- 说清两阶段锁协议（2PL, Two-Phase Locking）对业务写法的启示
- 理解 WAL 与检查点（Checkpoint）配合下的崩溃恢复流程，了解主从复制与读写分离

上一章说 MVCC 管快照读，这一章补上另一半：当前读与写冲突全靠锁，宕机则靠日志恢复。

## 按粒度分类：全局、表、行

- 全局锁：Flush tables with read lock（FTWRL）让整个库只读，代价极大。InnoDB 下做一致性备份更常用 mysqldump 的 --single-transaction 选项，借 MVCC 的一致性快照完成，不阻塞业务；MySQL 8.0 还提供了更轻的备份锁 LOCK INSTANCE FOR BACKUP。
- 表级锁：显式 LOCK TABLES 读/写锁；以及访问表时自动加的元数据锁（MDL, Metadata Lock）——查询持 MDL 读锁，DDL 要 MDL 写锁，于是长事务会卡住 DDL，DDL 又卡住后面所有查询，形成经典事故链。
- 行级锁：由 InnoDB 实现，锁的是"索引记录"。共享锁（S）与排他锁（X）不兼容；表级的意向锁（IS/IX）只是"表里有人要加行锁"的标记，让表级操作不必逐行检查。

行锁加在哪里非常关键：WHERE 没走索引时，InnoDB 只能全表扫描，把扫过的记录统统加锁，效果接近锁全表。记住这句话：行锁的前提是索引。

## 记录锁、间隙锁、临键锁

- 记录锁：锁住索引记录本身。等值命中唯一索引时，只锁这一行，最理想的情况。
- 间隙锁：锁住一个开区间，例如 (10, 20)，防止别人往里插入新行。它只在 RR 及更高级别存在，RC 下基本没有。间隙锁彼此兼容（两个事务可以同时持有同一间隙），真正冲突的是往间隙里插的动作。
- 临键锁：记录锁加上它前面的间隙，即左开右闭区间 (10, 20]。这是 RR 下当前读的默认加锁单位；等值命中唯一索引时退化为纯记录锁，等值未命中时退化为间隙锁。

```sql
-- 会话 A（RR 隔离级别）：
BEGIN;
SELECT * FROM sc WHERE cno = 5 AND score = 88 FOR UPDATE;  -- 当前读，加临键锁

-- 会话 B：
INSERT INTO sc (sno, cno, score) VALUES (9, 5, 85);         -- 落在锁定范围内，被阻塞
```

设计意图很直白：RR 要防幻读，就必须禁止向查询范围内插入新行（上一章埋的"锁机制补位"就在这里）。

## 死锁：复现与排查

死锁是两个事务各持一把锁，互等对方，谁也不让：

```sql
-- 会话 A                                          -- 会话 B
BEGIN;                                             BEGIN;
UPDATE account SET balance = balance - 1
  WHERE id = 1;                                    UPDATE account SET balance = balance - 1
                                                     WHERE id = 2;
UPDATE account SET balance = balance + 1
  WHERE id = 2;      -- 等 B 放锁
                                                   UPDATE account SET balance = balance + 1
                                                     WHERE id = 1;   -- 等 A 放锁，死锁形成
```

InnoDB 默认开启死锁检测（innodb_deadlock_detect = ON），发现死锁立刻回滚其中一方（报错 Deadlock found when trying to get lock; try restarting transaction），另一方继续执行。排查第一现场：

```text
SHOW ENGINE INNODB STATUS\G
---------------- LATEST DETECTED DEADLOCK 段 ----------------
*** (1) TRANSACTION:            事务 1 正在执行的 SQL
*** (1) HOLDS THE LOCK(S):      事务 1 持有的锁（哪个索引、哪条记录）
*** (1) WAITING FOR:            事务 1 在等谁
*** (2) TRANSACTION / HOLDS / WAITING:   事务 2 同上
*** WE ROLL BACK TRANSACTION (2)         被选中的牺牲者
```

看三个要点：两个事务各自在执行什么 SQL；持有与等待的锁是否构成"交叉"；锁对象上标着的索引名提示查询走了哪条索引。想让所有死锁（而不只最近一次）记入错误日志，设置 innodb_print_all_deadlocks = ON。

避免死锁的原则，按性价比排序：

1. 多个事务按相同顺序访问资源，例如都按 id 从小到大；
2. 事务尽量小、尽快提交，不夹带外部调用；
3. WHERE 走索引，避免行锁放大成"扫谁锁谁"；
4. 业务允许时降低隔离级别，RC 没有间隙锁，死锁概率显著下降；
5. 接受死锁无法根除，在应用层对死锁错误做自动重试。

## 两阶段锁协议

两阶段锁协议把事务分成两阶段：扩展阶段只加锁不放锁，收缩阶段只放锁不加锁。遵守 2PL 的调度才是可串行化的。InnoDB 的行锁正是如此：加锁随语句逐条进行，释放却统一推迟到 COMMIT/ROLLBACK。

对写代码的直接推论：事务里把冲突最激烈的行放到最后操作，缩短持锁时间。例如下单流程，先做只读校验、写订单明细，最后再动"库存"这个人人抢的热点行。

## 崩溃恢复：WAL 与 checkpoint

上一章说 Redo 保证持久性，这里补上"宕机后到底怎么恢复"。核心仍是 WAL：改动先记日志再改数据页，数据页可以慢慢刷盘。检查点（Checkpoint）定期把一批脏页刷回磁盘，并在 Redo Log 里记下"此位置之前的改动已全部落盘"。于是恢复只需两步：

1. 重放 checkpoint 之后的 Redo（前滚），把已提交但页还没刷盘的改动补上；
2. 用 Undo 回滚崩溃时未提交的事务（回滚）。

checkpoint 平衡两头：刷得太勤，正常业务被随机写拖累；刷得太懒，恢复时间变长、Redo 空间吃紧。MySQL 8.0 的 Redo Log 是固定容量的循环写（8.0.30 起由 innodb_redo_log_capacity 控制，更早版本用 innodb_log_file_size），写满会强制刷脏引发性能抖动——所以日志空间使用率是 DBA 的日常监控项。

## 主从复制与读写分离

主从复制（Replication）是一切容量扩展的起点：主库把改动写入 binlog，从库的 IO 线程拉取并写入本地中继日志（Relay Log），SQL 线程再重放。binlog 有三种格式：STATEMENT 记 SQL 语句、ROW 记行变更（MySQL 8.0 默认，最安全）、MIXED 折中。复制默认异步，主从延迟客观存在；半同步复制（semi-sync）要求至少一个从库确认收到日志才算提交成功，用一点延迟换一份安全。

读写分离（Read/Write Splitting）：写走主库，读走从库，读多写少的业务立竿见影。烦恼也随之而来——刚写入立刻去读，从库可能还没同步，用户会看到"自己的修改没生效"。常见对策：关键路径强制读主库、按 GTID 或时间戳判断延迟再路由、或前端缓存兜底。数据量再涨十倍怎么办，留到下一章。

## 常见的坑

1. UPDATE 不走索引。症状：并发一上来全是锁等待。原因：扫描路径上的行全部被加锁，行锁基于索引。给 WHERE 列补索引。
2. 长事务没结束就跑 DDL。症状：ALTER 卡住，随后整张表的查询也卡住。原因：DDL 在等 MDL 写锁，后续查询又排在 DDL 后面。低峰执行 DDL，动手前先清长事务。
3. 升到 RR 后死锁莫名变多。原因：间隙锁彼此兼容但与插入冲突，两个事务同时锁住同一间隙再各自插入就撞车。可评估降 RC。
4. 追求零死锁。原因：死锁是并发的固有现象，InnoDB 会自动回滚一方，正确姿势是小事务加重试，而不是试图消灭它。
5. 无视主从延迟。症状：用户改完昵称，刷新页面还是旧的。原因：异步复制有延迟。写后立即读的场景走主库。
6. 备份用 FTWRL 锁全库。症状：备份期间业务全变只读。InnoDB 库用 --single-transaction 借 MVCC 快照即可。

## 小结

- 锁按粒度分全局、表、行三级；行级锁建立在索引上，无索引的 WHERE 会放大成近似锁全表。
- RR 下当前读用临键锁（记录加前面的间隙）防幻读；等值命中唯一索引退化为记录锁，未命中退化为间隙锁。
- 死锁治理三板斧：访问顺序一致、事务要小、失败重试；SHOW ENGINE INNODB STATUS 的 LATEST DETECTED DEADLOCK 段是第一现场。
- 2PL 决定了锁统一到提交才释放，所以热点行要放在事务最后操作。
- WAL 加 checkpoint 决定崩溃恢复的速度；复制与读写分离是扩展第一步，代价是必须处理主从延迟。

## 动手练习

1. 按本章脚本在两个会话里复现死锁，然后从 SHOW ENGINE INNODB STATUS 输出中找出两个事务各自的 HOLDS 与 WAITING，写出一句话说明它们的加锁顺序矛盾。提示：先执行 SET GLOBAL innodb_print_all_deadlocks = ON 留好日志证据。
2. 分别在 RR 与 RC 下，对不存在的行执行 SELECT ... FOR UPDATE，再在另一会话插入该行，观察哪种级别会阻塞插入。提示：RR 下有间隙锁会阻塞，RC 下插入直接成功。
3. 改造死锁示例：让两个事务都先操作 id = 1 再操作 id = 2，重跑验证不再死锁。提示：只改会话 B 的两条 UPDATE 顺序即可。

下一章走出单机：数据量再涨十倍怎么办？我们聊聊分库分表、CAP 定理与 NoSQL 选型。
