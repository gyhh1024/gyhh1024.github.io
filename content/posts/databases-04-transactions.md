---
category: 计算机核心课程
date: 2026-09-18
draft: false
series: databases
series_order: 4
series_title: 数据库
tags: [数据库, SQL]
title: 数据库 04 · 事务与 MVCC
---

## 本篇你要学会

- 用转账例子说清事务（Transaction）与 ACID 四个特性各保证什么
- 识别三个经典并发异常：脏读（Dirty Read）、不可重复读（Non-repeatable Read）、幻读（Phantom Read）
- 列出四个隔离级别（Isolation Level）各自防住什么，记住 MySQL/InnoDB 默认 REPEATABLE READ
- 用版本链与 ReadView 讲清多版本并发控制（MVCC, Multi-Version Concurrency Control）的工作过程
- 说清 Undo Log 与 Redo Log 如何分别支撑原子性与持久性

## 事务：把多步操作捆成一个整体

转账是永不过时的例子，因为它一步都错不起：A 账户扣 500，B 账户加 500，两条 UPDATE 必须同生共死。

```sql
START TRANSACTION;                          -- 也可以写 BEGIN
UPDATE account SET balance = balance - 500 WHERE id = 1;
UPDATE account SET balance = balance + 500 WHERE id = 2;
COMMIT;                                     -- 出任何问题就 ROLLBACK，全部撤销
```

事务的四个特性（ACID）：

- 原子性（Atomicity）：要么全做，要么全不做，不存在"扣了钱没到账"的中间状态；
- 一致性（Consistency）：事务前后账目守恒。它更像目标，由原子性、隔离性、持久性加上应用层的业务约束共同实现；
- 隔离性（Isolation）：并发事务互不干扰，本章的主角；
- 持久性（Durability）：提交成功后，哪怕立刻断电数据也不丢。

## 三个并发异常

哪怕每条语句都正确，两个会话交错执行仍可能出错。设账户余额初始为 1000：

| 时刻 | 事务 T1 | 事务 T2 | 现象 |
| --- | --- | --- | --- |
| t1 | 读余额 = 1000 | | |
| t2 | | 更新余额 = 800，未提交 | |
| t3 | 读余额 = 800 | | 脏读 |
| t4 | | 回滚 | 800 从未存在过 |

- 脏读：读到了别人还没提交的数据，而那份数据随时可能被回滚，等于基于"不存在的事实"做决策；
- 不可重复读：T1 两次读同一行，期间 T2 修改并提交，两次结果不同——同一行前后不一致；
- 幻读：T1 两次按同一范围查询，期间 T2 插入了符合条件的新行并提交，第二次凭空多出一行——像见了幻影。

区分后两者：不可重复读针对一行"被改"，幻读针对一个范围"多了或少了行"。

## 隔离级别：用并发强度换安全

SQL 标准定义四个隔离级别，从弱到强：

| 隔离级别 | 脏读 | 不可重复读 | 幻读 |
| --- | --- | --- | --- |
| READ UNCOMMITTED | 可能 | 可能 | 可能 |
| READ COMMITTED | 防住 | 可能 | 可能 |
| REPEATABLE READ | 防住 | 防住 | 基本防住 |
| SERIALIZABLE | 防住 | 防住 | 防住 |

注：InnoDB 在默认的 REPEATABLE READ（下称 RR）下，靠 MVCC 与锁机制把幻读压到基本不发生，这是对 SQL 标准的加强，也是高频面试题。

MySQL/InnoDB 默认 RR；Oracle、PostgreSQL 默认 READ COMMITTED（下称 RC）。级别越高越安全，并发性能越低——很多互联网业务会降到 RC，用业务逻辑弥补剩下的异常窗口。

```sql
SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;  -- 只影响当前会话
SELECT @@transaction_isolation;                          -- 查看当前级别（8.0 变量名）
```

## MVCC：不加锁的隔离

如果读写处处加锁，性能立刻垮掉。InnoDB 的答案是 MVCC：每行数据保留多个历史版本，读的人按规则挑一个"自己该看的版本"，从而做到读写互不阻塞。

每行有三个隐藏字段：最近修改它的事务 ID（DB_TRX_ID）、指向旧版本的指针（DB_ROLL_PTR）。每次 UPDATE 都把旧值写进 Undo Log，并用指针串起来，这就是版本链：

```text
最新行(trx_id=200) --roll_ptr--> 旧版本(trx_id=120) --roll_ptr--> 更旧(trx_id=90)
```

读的时候，事务生成一个 ReadView，记录四样东西：生成时刻还活跃（未提交）的事务 ID 列表 m_ids、其中最小值 min_trx_id、下一个待分配的事务 ID max_trx_id、以及自己的事务 ID creator_trx_id。沿版本链从新到旧，找到第一个满足可见性规则的版本：

- 版本的 trx_id 小于 min_trx_id：改动在 ReadView 生成前就已提交，可见；
- 版本的 trx_id 大于等于 max_trx_id：改动发生在 ReadView 生成之后，不可见；
- 介于两者之间：在 m_ids 里（当时还没提交）不可见，不在则可见；当前版本不可见，就顺着 roll_ptr 看上一版。

RR 与 RC 的全部区别只在一句话：RC 每次快照读都重新生成 ReadView，所以总能看到别人最新提交的数据；RR 只在事务里第一次快照读时生成 ReadView 并一直复用，所以整个事务看到的是同一份快照。

还要分清两种读：普通 SELECT 是快照读（Snapshot Read），走 MVCC 不加锁；SELECT ... FOR UPDATE、UPDATE、DELETE 是当前读（Current Read），永远读最新已提交版本，靠加锁保证正确。

## Redo 与 Undo：原子性和持久性的落地

- Undo Log（回滚日志）：记录"怎么撤销"。回滚时反向执行；它同时是 MVCC 版本链的载体。执行顺序上先写 Undo，再改数据。
- Redo Log（重做日志）：记录"这次改动如何重放"。默认配置（innodb_flush_log_at_trx_commit = 1）下，事务提交时先把 Redo 顺序写入日志并落盘，然后才返回成功；宕机后重放 Redo，已提交的事务一个不丢。这就是 WAL（Write-Ahead Logging，预写日志）：日志先行，数据页可以慢慢刷。顺序写日志远快于随机写数据页，持久性才不拖累性能。

分工总结：Undo 保证"没提交的能撤干净"（原子性），Redo 保证"提交了的丢不了"（持久性），隔离性交给 MVCC 与锁（下一章展开）。

## 常见的坑

1. 以为多条语句天然在一个事务里。症状：第二条 UPDATE 失败了，第一条却已经生效。原因：MySQL 默认 autocommit 开启，每条语句独立成一个事务。多步操作必须显式 BEGIN ... COMMIT。
2. 事务里调用外部接口。症状：偶发大量锁等待、连接堆积。原因：远程调用耗时把事务拖成长事务，锁和 Undo 长期不释放。外部调用一律移出事务。
3. 把 RR 下"读不到别人已提交的数据"当 bug。原因：那是快照读的既定行为；要看最新数据，用当前读（FOR UPDATE）或结束当前事务重开。
4. 认为 RR 下幻读完全不存在。原因：普通 SELECT 靠 MVCC 防住了幻读，但当前读仍会遇到别人新插入的行，需要锁机制补位（下一章的间隙锁就是干这个的）。
5. 改了隔离级别却不生效。原因：SET SESSION 只影响当前会话，且事务进行中修改无效；另外 MySQL 8.0 里旧变量 tx_isolation 已更名为 transaction_isolation。
6. 把一致性完全托付给数据库。原因：账目守恒这类业务约束，ACID 只提供机制，规则本身要应用层或数据库约束来定义。

## 小结

- 事务把多步操作捆成整体：原子性靠 Undo，持久性靠 Redo（WAL），隔离性靠 MVCC 加锁，一致性是三者与应用约束的共同结果。
- 三大并发异常：脏读读到未提交数据，不可重复读是同一行前后不同，幻读是范围内行数变化。
- 隔离级别是"防异常强度对并发性能"的旋钮；InnoDB 默认 RR，并用 MVCC 与锁把幻读基本防住。
- MVCC = Undo 版本链 + ReadView 可见性判断；RR 复用首次 ReadView，RC 每次新建，一句话决定两者的行为差异。
- 快照读不加锁看历史，当前读加锁看最新，分清两者 RR 下的大部分"灵异现象"都有解释。

## 动手练习

1. 开两个客户端会话，在 RR 下验证"不可重复读被防住"：T1 开事务读一行，T2 更新并提交，T1 再读同一行。提示：先 SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ，T1 必须 BEGIN 后再读。
2. 把 T1 的会话改成 RC 重复上面的实验，验证能读到 T2 的最新提交。提示：隔离级别要在事务开始前设置，事务中途改不生效。
3. 制造一个长事务：BEGIN 后执行一次 UPDATE 但不提交，另开会话查 information_schema.INNODB_TRX 看事务运行时长。提示：实验结束记得 ROLLBACK，别把锁留到明天。

下一章看并发控制的另一半：锁。死锁长什么样、怎么查，以及崩溃后数据库如何靠日志满血复活。
