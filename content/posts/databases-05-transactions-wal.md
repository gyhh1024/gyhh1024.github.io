---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 5
series_title: 数据库
tags: [数据库, 事务, WAL, ARIES, 崩溃恢复]
title: 数据库 05 · 事务 ACID、WAL 日志与崩溃恢复
summary: 从一次 COMMIT 到掉电重启：跑通 ARIES 三阶段恢复，算清 Redo 环形缓冲与「双 1」刷盘配置，判断哪些参数会丢数据、主从为何分叉；附崩溃恢复与长事务排查命令和面试速答。
---

## 本章目标与前置知识

读完并动手做完练习后，你应当能够：

- 说清 ACID 每条特性由哪个内核机制兜底，评审配置时能直接回答「这套参数会不会丢数据、丢多少、主从会不会分叉」。
- 画出 Redo Log 环形缓冲里 `write_pos` 与 `checkpoint` 的追赶关系，给定写入速率与容量会估算缓冲窗口，知道写满时为什么整库写入会突然卡住。
- 默写 Steal / No-Force 2×2 矩阵，解释现代 OLTP 为什么统一选 Steal + No-Force，以及代价被转嫁给了哪套恢复逻辑。
- 用 Python 跑通 ARIES 的 Analysis → Redo → Undo，说清 Repeating History、`pageLSN` 幂等与 CLR 防二次崩溃的作用。
- 根据 `innodb_flush_log_at_trx_commit` 与 `sync_binlog` 的组合判断丢数据边界，能定位「提交成功的事务重启后没了」「主从数据对不上」「大事务回滚打爆磁盘」三类问题。
- 面试被问到 WAL、Redo 与 Undo 区别、双 1、组提交、内部 2PC 崩溃判定时，能给出结论和工程理由。

**前置知识**：已掌握《数据库 02》的 Buffer Pool 脏页链表（`Flush List`）、LSN 与 Doublewrite 缓冲概念；写过至少一种 SQL 事务（`BEGIN` / `COMMIT` / `ROLLBACK`）。本章不要求读内核源码，所有实验都是纯 Python 或 MySQL 命令，可以直接运行。

## 程序员视角：这章用在哪

你写的每一行 `COMMIT` 背后都是一份承诺：接口返回成功，哪怕下一秒机房断电、内核 panic，这笔订单也不能消失；接口返回失败或超时，数据也不能停在「改了一半」的状态。事务不是教科书里的四个字母，它是支付、订单、库存、账务这些系统敢把钱和货交出去的底气。你每天用的 MySQL InnoDB、PostgreSQL、SQLite（WAL 模式）、RocksDB，以及 Kafka 的 `acks=all`、Redis AOF、etcd 的 Raft 日志，底层都是同一套工程纪律：**先把「要改什么」顺序写进日志并落盘，再去改真正的数据页**。

排查现场更是高频。大促时写入每隔几秒出现一次尖峰毛刺，往往是 Redo 环形缓冲配小了、`write_pos` 追上 `checkpoint` 触发同步刷脏；有人为了压测 QPS 把 `innodb_flush_log_at_trx_commit` 改成 0 上线，结果一次宿主机掉电就丢了一秒订单；备库少一条数据，或者主库明明提交了从库却查不到，最后追到 Binlog 与 Redo 的刷盘顺序；一个「删 1000 万行」的大事务回滚半小时，Undo 表空间和磁盘 IO 一起爆掉。这些事故的排查入口就那几处：`SHOW ENGINE INNODB STATUS`、`information_schema.innodb_trx`、错误日志和 GTID 位点。看懂它们，比背一百个参数默认值更有用。

面试里这一章几乎是数据库方向的必考区：WAL 是什么、Redo 和 Undo 各管什么、为什么推荐「双 1」、组提交怎么提升吞吐、MySQL 为什么需要内部 2PC、崩溃后处于 Prepare 的事务到底提交还是回滚。很多人能背出「Redo 重做、Undo 回滚」，但一追问「为什么 Redo 要重演未提交事务」「CLR 到底防的是什么」就露馅。读完本章，你应该能画着图把这几问问答清楚。

- **真实场景**：支付/订单/库存提交、账务对账、数据库参数评审、崩溃恢复演练、主从一致性核对、大事务治理。
- **常用技术栈**：MySQL InnoDB（Redo/Binlog/2PC）、PostgreSQL WAL、SQLite WAL、RocksDB WAL、Kafka 持久化、etcd Raft 日志；排障入口有 `mysql` 客户端、`SHOW ENGINE INNODB STATUS`、错误日志、GTID 与 `pt-table-checksum`。
- **面试关联**：ACID 实现、WAL、Redo/Undo、ARIES、组提交、内部 2PC、`trx_commit`/`sync_binlog`、幂等与「超时未知」。
- **可以先跳过**：Mini-Transaction（MTR）源码细节、MySQL 8.0 无锁 Log Buffer 的 CAS 实现、ARIES 的形式化正确性证明；先抓住「日志先落盘、恢复三阶段、双日志原子提交」这条主线。
- **动手产出**：一个 40 行的 ARIES 模拟器、一个双日志 2PC 崩溃裁决器、一套可复制的持久化参数检查命令。

## ACID 的本质与内核分工

事务（Transaction）是把一组读写操作绑定为**逻辑工作单元**，确保即便并发访问或中途宕机，数据也不落入半成品状态。ACID 四个字母绝非并列口号，工程实现各有精确分工：

- **A（Atomicity，原子性）**：要么全部生效，要么全部回滚。由 **Undo Log（回滚日志）** 实现。
- **D（Durability，持久性）**：一旦返回 `COMMIT` 成功，即便下一微秒服务器断电，数据也不能丢。由 **Redo Log（重做日志）+ WAL 原则** 实现。
- **I（Isolation，隔离性）**：并发事务彼此不应看到对方的中间破绽。由 **MVCC（第 6 章）+ 锁机制（第 7 章）** 共同实现。
- **C（Consistency，一致性）**：数据库从一个满足全部业务不变量（如转账双方余额总和守恒、外键合法）的状态跃迁到另一个合法状态。**C 是最终结果目标**，靠 A、I、D 外加数据库约束与应用层逻辑共同保证。

把四个字母放进一次转账里看：`UPDATE` 扣款写到一半机器断电，靠 **A** 保证重启后不会出现「只扣不加」；`COMMIT` 返回成功后立刻断电，靠 **D** 保证已提交的修改不丢；两个人同时转账、查余额，靠 **I** 保证不会读到对方未提交的中间值；而「不允许余额为负」「总金额守恒」这些业务规则，数据库只能通过约束、条件更新和事务边界帮忙兜住一部分，剩下的必须由应用逻辑保证。**C 不是某个单独的模块**——这是面试和评审里最容易被追问的点。

## 原子性基石：Undo Log 与回滚段

当事务执行到第 3 条 SQL 突然失败或主动执行 `ROLLBACK` 时，存储引擎必须撤销前 2 条 SQL 对数据页的修改。**Undo Log** 记录的是**逻辑反向操作**：

- 执行 `INSERT`：写入一条包含**新记录主键值**的 `TRX_UNDO_INSERT_REC`；回滚时按主键做物理 `DELETE`。
- 执行 `DELETE`：写入一条包含**整行旧值及主键**的 `TRX_UNDO_DEL_MARK_REC`（注意删除操作只是先置 `delete_mask=1`，等无事务引用时再由 `purge` 线程真正物理清除！）。
- 执行 `UPDATE`：记录**被修改列的旧值与主键**（`TRX_UNDO_UPD_EXIST_REC`）；回滚时把这些列改回旧值。

InnoDB 将 Undo Log 组织在**回滚段（Rollback Segment）**内的 Undo 表空间（默认 `undo_001`/`undo_002`）中。**注意 Undo 页本身也是普通数据页，同样受 Buffer Pool 缓存、同样受 Redo Log 保护**！另外，Undo Log 还有第二份重磅职责：与隐藏列 `DB_ROLL_PTR` 串联成多版本链表，支撑第 6 章的 **MVCC 快照读**。因此 `UPDATE`/`DELETE` 的 Undo 不能在事务提交后立刻删除，而须等后台 `purge` 线程确认没有任何活跃 ReadView 再依赖这些旧版本后才能安全回收。

从程序员角度可以这样记：**Undo 是「撤回操作说明书」**，它不关心你改了哪一页的哪个字节，只记录「把 id=1 的 balance 从 800 改回 1000」这种可逆向的逻辑动作；也正因为它是逻辑记录，才能顺手给 MVCC 当版本链的节点。下面这段 SQL 可以直接在 MySQL 里跑，观察 `ROLLBACK` 后两行余额都回到原值：

```sql
-- 建一张最小账户表并插入两行；InnoDB 才会产生 Undo / Redo
CREATE TABLE account (id INT PRIMARY KEY, balance INT NOT NULL) ENGINE=InnoDB;
INSERT INTO account VALUES (1, 1000), (2, 1000);

START TRANSACTION;
UPDATE account SET balance = balance - 100 WHERE id = 1;  -- 扣款：产生 Undo 记录旧值 1000
UPDATE account SET balance = balance + 100 WHERE id = 2;  -- 加款：产生 Undo 记录旧值 1000
-- 模拟后续业务校验失败，主动撤销整个事务
ROLLBACK;

SELECT id, balance FROM account ORDER BY id;
-- 预期输出：1 | 1000 和 2 | 1000，两行都回到事务前
```

## 持久性基石：WAL、Redo Log 与环形缓冲

如果每次事务 `COMMIT` 都把被修改的 16KB 脏页立刻随机刷回 `.ibd` 文件，机械盘每秒只能承受 ~100 次提交，即使改 1 字节也要写 16KB（严重写放大）。**WAL（Write-Ahead Logging，预写日志）** 用一条铁律化解了速度与持久性的矛盾：

> **WAL 铁律**：在任何被修改的数据页落盘之前，**描述该修改的日志记录必须先持久化到磁盘！**

**Redo Log** 就是 InnoDB 的 WAL，它是一种**物理-逻辑混合日志（Physiological Logging）**：跨页维度是**物理的**（记录 `space_id` + `page_no`），页内维度是**逻辑的**（记录页内偏移及“在某槽位插入记录”或“将偏移 `0x210` 处数值设为 `150`”）。相比纯物理镜像记录整张 16KB 页，它通常只有几十字节；相比纯逻辑 SQL，重放无需重新走语法解析和 B+ 树检索，崩溃恢复飞快。而且一个看似简单的索引插入可能同时改写 B+ 树页、页目录与 Undo 页，InnoDB 用 **Mini-Transaction（MTR）** 把这组原子底层页修改打包成一个不可拆分的 Redo 日志组——只有整个 MTR 的所有日志项（以 `MLOG_MULTI_REC_END` 结尾）全部完整写入磁盘，崩溃恢复才会重放该组，否则整组丢弃，彻底避免了 B+ 树分裂写了一半的物理损坏。

在量化容量规划时，**LSN（Log Sequence Number）** 以字节为单位全局单调递增。设 Redo Log 环形文件总容量为 `C_redo`，业务峰值写入日志速率为 `R_redo`（MB/s），检查点最大允许落后的安全水位占比为 `γ`（运维经验上建议 `checkpoint age` 保持在 `0.75` 以内，给刷脏留余量），则系统能承受的突发写入缓冲窗口时间为：

$$
T_{\text{buffer}} = \frac{\gamma \cdot C_{\text{redo}}}{R_{\text{redo}}}
$$

**这个公式怎么用**：某实例每秒产生 `50 MB` Redo 日志，若沿用老版本默认的 `2 × 48 MB = 96 MB` 总容量，缓冲窗口只有约 `1.4 秒`，后台 `page cleaner` 稍微打个盹就会撞满环顶；把 `innodb_redo_log_capacity` 扩到 `4 GB` 后，窗口升到约 `61 秒`，可以从容吸收大批量突发导入。完整的数值演算、参数版本差异与安全水位的取法放在下面的折叠块里，第一遍可以跳过，做容量规划时再打开。

<details>
<summary>数学推导（可选看）：Redo 环形缓冲容量与突发写入窗口的估算</summary>

**1. 三个量的含义**

- `C_redo`：Redo Log 环形文件组的总容量。MySQL 5.7/8.0 早期由 `innodb_log_file_size × innodb_log_files_in_group` 决定，默认 `2 × 48 MB = 96 MB`；MySQL 8.0.30 起改为 `innodb_redo_log_capacity` 一个参数控制（默认 100 MiB，8.0.30+ 的 `#ib_redo*` 文件按 32 个文件组织、动态伸缩）。
- `R_redo`：业务峰值时每秒新写入的 Redo 字节数，可以用 `SHOW ENGINE INNODB STATUS` 里 `Log sequence number` 的两次采样差值除以采样间隔估算。
- `γ`：安全水位占比。留出的 `1 - γ` 是给后台刷脏的追赶余量；如果 `write_pos` 真的追上 `checkpoint`，InnoDB 会强制同步刷脏，所有申请写 Redo 的用户线程都要等待（俗称 `Log Space Stall`），表现为 TPS 突然掉零。

**2. 窗口公式**

设环上已经被「checkpoint 之后、尚未刷脏」的日志占用的比例为 `age / C_redo`。安全上限是 `γ · C_redo`，那么可再写入的字节数为 `γ · C_redo`，在峰值速率 `R_redo` 下能撑的时间就是：

$$
T_{\text{buffer}} = \frac{\gamma \cdot C_{\text{redo}}}{R_{\text{redo}}}
$$

**3. 代入数字**

- 旧默认容量 `96 MB`、峰值 `50 MB/s`、`γ = 0.75`：`T = 0.75 × 96 / 50 = 1.44 秒`。也就是说只要突发写入持续 1.5 秒以上，就很可能撞到需要挂起写入的阈值。
- 扩容到 `4 GB = 4096 MB`：`T = 0.75 × 4096 / 50 ≈ 61.4 秒`，抗突发能力提升约 42 倍。
- 反过来做容量规划：要求扛住 `T = 60 秒` 的峰值 `100 MB/s`，则 `C_redo ≥ R · T / γ = 100 × 60 / 0.75 = 8000 MB`，即至少配 `8 GB` 才留有余量。

**4. 注意这是简化模型**

实际写入速率会波动，刷脏速度受 `innodb_io_capacity`、脏页比例、磁盘抖动影响，`γ = 0.75` 只是经验安全线，不是 InnoDB 内部唯一阈值。生产上还要监控 `Last checkpoint at` 与 `Log sequence number` 的差距、以及 `innodb_redo_log_capacity` 的利用率；容量永远按峰值而不是均值规划。

</details>

### `sync_binlog` 与 `innodb_flush_log_at_trx_commit` 组合风险矩阵

线上常将 InnoDB Redo 刷盘参数与 Server 层 Binlog 刷盘参数混为一谈，必须按组合评估真实持久性。先记住分工：**`innodb_flush_log_at_trx_commit` 只管 Redo Log 何时 `fsync`；`sync_binlog` 只管 Binlog 何时 `fsync`**，两者互相独立，但共同决定「主库和从库能不能看到同一批事务」。

| `innodb_flush_log_at_trx_commit` | `sync_binlog` | 进程崩溃丢数据 | 操作系统掉电丢数据 | 主从一致性风险 |
| :--- | :--- | :--- | :--- | :--- |
| `1` | `1`（双 1，推荐） | **零丢失** | **零丢失** | **严格一致** |
| `2` | `1` | 零丢失 | 丢 ≤ 1s | 主库少提交，可能需重做从库 |
| `1` | `0` | 零丢失 | Redo 不丢，Binlog 丢 ≤ 1s | 主库已提交但从库缺事务 |
| `0` | `0` | 丢 ≤ 1s | 丢 ≤ 1s | 严重分叉（仅限压测/非核心） |

> [!WARNING]
> 这张表的前提是「没有开启组提交之外的额外刷盘技巧」。生产核心库请直接选「双 1」，即 `innodb_flush_log_at_trx_commit=1` 且 `sync_binlog=1`（MySQL 8.0 两个参数的默认值都是 1）。如果为了吞吐把其中一个改成 0，必须明确知道自己在「进程崩溃」和「整机掉电」两种故障下分别会丢什么，而不是只看基准测试的 QPS。

### 环形缓冲与 `innodb_flush_log_at_trx_commit`

与不断追加归档的 Binlog 不同，InnoDB 的 Redo Log 是一组**固定总容量、循环覆写**的文件组（MySQL 8.0.30+ 为 `#ib_redo*` 动态环形文件）。两个核心指针在环上追赶：

- **`write_pos`（写位置）**：当前最新写入 Redo Log 的 LSN（Log Sequence Number，全局单调递增字节偏移）位置，边写边顺时针推进。
- **`checkpoint`（检查点）**：当前所有脏页均已刷盘的安全水位线，随着后台 `page cleaner` 刷脏顺时针推进，抹除其后已无用的日志空间。
- 两者之间的空白弧段才是**剩余可写空间**。如果写入极猛导致 `write_pos` 追上 `checkpoint`，InnoDB 必须**彻底挂起所有业务写入**，疯狂刷脏页推进 `checkpoint`！这就是监控里 `checkpoint age` 突然贴近环容量、应用侧出现周期性「停顿几秒再恢复」的根因。

```svg
<!-- caption: 图 5-1：Redo Log 环形缓冲追赶模型（左）与三档刷盘策略跨层路径（右） -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-5-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-5-1-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-5-1-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)"/>

  <!-- 左半部：环形缓冲 -->
  <rect x="20" y="20" width="290" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="165" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">A. Redo Log 环形缓冲 (#ib_redo)</text>

  <!-- 外环底座（可用空间） -->
  <circle cx="165" cy="150" r="76" fill="none" stroke="var(--svg-border)" stroke-width="24"/>
  <!-- 已写未刷脏弧段（大致顺时针从 -120deg 到 +70deg） -->
  <path d="M 127 84 A 76 76 0 0 1 191 221" fill="none" stroke="var(--svg-accent)" stroke-width="24"/>
  <!-- 箭头标注 -->
  <circle cx="127" cy="84" r="5" fill="var(--svg-green)"/>
  <text x="86" y="72" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">checkpoint</text>
  <text x="86" y="85" text-anchor="middle" font-size="9" fill="var(--svg-muted)">刷脏推进 →</text>

  <circle cx="191" cy="221" r="5" fill="var(--svg-rose)"/>
  <text x="234" y="238" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-rose)">write_pos</text>
  <text x="234" y="250" text-anchor="middle" font-size="9" fill="var(--svg-muted)">新日志写入 →</text>

  <text x="165" y="143" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">未刷盘日志</text>
  <text x="165" y="159" text-anchor="middle" font-size="10" fill="var(--svg-accent)">蓝色弧段</text>
  <text x="64" y="160" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">可覆写</text>
  <text x="64" y="173" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">空槽</text>

  <!-- 右半部：innodb_flush_log_at_trx_commit 0/1/2 -->
  <rect x="328" y="20" width="412" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="534" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">B. innodb_flush_log_at_trx_commit 提交路径</text>

  <!-- 三层内存/磁盘框 -->
  <rect x="352" y="66" width="110" height="58" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="407" y="90" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)">Log Buffer</text>
  <text x="407" y="108" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">MySQL 用户态内存</text>

  <rect x="490" y="66" width="110" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="545" y="90" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)">OS Page Cache</text>
  <text x="545" y="108" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">内核态页缓存</text>

  <rect x="628" y="66" width="96" height="58" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="676" y="90" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">Disk 持久化</text>
  <text x="676" y="108" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">fsync 落盘</text>

  <line x1="462" y1="95" x2="488" y2="95" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr-5-1)"/>
  <text x="475" y="86" text-anchor="middle" font-size="8.5" fill="var(--svg-accent)">write</text>
  <line x1="600" y1="95" x2="626" y2="95" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr-5-1-g)"/>
  <text x="613" y="86" text-anchor="middle" font-size="8.5" fill="var(--svg-green)">fsync</text>

  <!-- 三行策略说明 -->
  <rect x="352" y="138" width="372" height="32" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="364" y="158" font-size="11" font-weight="700" fill="var(--svg-rose)">= 0</text>
  <text x="394" y="158" font-size="10.5" fill="var(--svg-ink)">提交仅留 Log Buffer（每秒后台刷盘）→ 进程崩即丢 ≤1s</text>

  <rect x="352" y="178" width="372" height="32" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="364" y="198" font-size="11" font-weight="700" fill="var(--svg-green)">= 1</text>
  <text x="394" y="198" font-size="10.5" fill="var(--svg-ink)">每次提交 write + fsync 落盘（默认，金融级零丢失）</text>

  <rect x="352" y="218" width="372" height="32" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="364" y="238" font-size="11" font-weight="700" fill="var(--svg-amber)">= 2</text>
  <text x="394" y="238" font-size="10.5" fill="var(--svg-ink)">每次仅 write 到 OS Cache（每秒 fsync）→ 宕机丢 ≤1s</text>
</svg>
```

注意三档参数的本质差异只在「`write` 和 `fsync` 各走多远」：`= 0` 时提交只写进 MySQL 进程内的 Log Buffer，后台线程每秒才 `write + fsync` 一次；`= 1` 时每次提交都 `write` 到 OS Page Cache 并 `fsync` 到磁盘；`= 2` 时每次提交只 `write` 到 OS Page Cache，由操作系统每秒 `fsync` 一次。所以 MySQL 进程被 `kill -9`（操作系统还活着）时，`= 2` 并不会丢数据；只有整机掉电或内核崩溃才会丢掉最后约 1 秒。

## Steal / No-Steal 与 Force / No-Force 缓冲管理矩阵

数据库缓冲池决定**何时允许把脏页刷到磁盘**，由两个正交策略组成 2×2 矩阵：

- **Steal（允许偷写）**：允许在事务**尚未提交**时，把该事务改脏的页提前刷盘腾出内存；**No-Steal** 则禁止，直到提交才允许落盘。
- **Force（强制刷页）**：事务**提交时**必须把该事务改脏的所有数据页全部刷盘；**No-Force** 则不需要立刻刷数据页。

| 策略组合 | 是否需要 Undo Log | 是否需要 Redo Log | 工程评价 |
| :--- | :--- | :--- | :--- |
| No-Steal + Force | 否 | 否 | 最简单，但大事务撑爆内存且每次提交随机刷整页极慢 |
| No-Steal + No-Force | 否 | 是 | 事务执行期间被固定的内存页太多，大事务无法运行（缓冲池放不下脏页） |
| Steal + Force | 是 | 否 | 每次提交随机写数据页，吞吐极差 |
| **Steal + No-Force** | **是** | **是** | **现代 OLTP 统一选择（InnoDB / PostgreSQL / Oracle）** |

**Steal + No-Force** 实现了极致吞吐：平时后台可随时把大事务脏页刷盘（Steal 解放内存），提交时无需同步写随机数据页（No-Force，只顺序 `fsync` 几十字节的 Redo Log）；代价则是崩溃恢复变得精妙复杂——必须用 Redo 补齐“已提交但未刷盘的页”，并用 Undo 回滚“未提交但已提前刷盘的页”。这张表也解释了为什么「恢复逻辑」不是可选项：**你享受了 Steal 的宽松内存和 No-Force 的快速提交，就必须用 ARIES 把这两笔债还上**。

## ARIES 崩溃恢复三阶段详解

1992 年 IBM 提出的 **ARIES（Algorithms for Recovery and Isolation Exploiting Semantics）** 是几乎所有现代关系数据库崩溃恢复的理论蓝本。它的核心思想被凝练为一句话：**Repeating History（重演历史）**——先把磁盘恢复到崩溃前一刹那的完整原貌（哪怕里面混着未提交事务的修改！），再反向回滚所有未提交的“失败者事务（Losers）”。

ARIES 在内存与检查点日志里维护两张关键状态表：

- **Transaction Table（TT，活跃事务表）**：记录每个未结束事务 `tx_id`、状态（`Running`/`Committing`/`Undo`）及它最新一条日志的 `lastLSN`。
- **Dirty Page Table（DPT，脏页表）**：记录每个脏页 `page_id` 及其首次被改脏尚未刷盘的日志位置 **`recLSN`**。

同时每条数据页头部记录 **`pageLSN`**（最后一次生效于该页的日志 LSN），每条日志记录包含指向同一事务前一条日志的 **`prevLSN`**。

```svg
<!-- caption: 图 5-2：ARIES 崩溃恢复三阶段时间线（Analysis → Redo → Undo） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-5-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-5-2-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-5-2-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>

  <!-- 顶部 WAL 主时间轴 -->
  <text x="380" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">WAL 日志序列号（LSN）时间轴</text>
  <line x1="40" y1="68" x2="700" y2="68" stroke="var(--svg-border)" stroke-width="4" stroke-linecap="round"/>

  <!-- 关键节点 -->
  <circle cx="100" cy="68" r="8" fill="var(--svg-teal)"/>
  <text x="100" y="48" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">min recLSN</text>
  <text x="100" y="90" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">LSN 10</text>

  <circle cx="240" cy="68" r="8" fill="var(--svg-amber)"/>
  <text x="240" y="48" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">最近 Checkpoint</text>
  <text x="240" y="90" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">含 TT / DPT 快照</text>

  <circle cx="430" cy="68" r="7" fill="var(--svg-accent)"/>
  <text x="430" y="90" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">T1 COMMIT</text>

  <circle cx="640" cy="68" r="9" fill="var(--svg-rose)"/>
  <text x="640" y="48" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">⚡ 崩溃掉电</text>
  <text x="640" y="90" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-muted)">LSN 50</text>

  <!-- 阶段 1: Analysis -->
  <line x1="240" y1="120" x2="635" y2="120" stroke="var(--svg-amber)" stroke-width="3" marker-end="url(#arr-5-2)"/>
  <rect x="295" y="106" width="290" height="26" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="440" y="123" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">1. Analysis（正向扫描）：重建崩溃时刻 TT 与 DPT</text>

  <!-- 阶段 2: Redo -->
  <line x1="100" y1="164" x2="635" y2="164" stroke="var(--svg-green)" stroke-width="3" marker-end="url(#arr-5-2-g)"/>
  <rect x="195" y="150" width="380" height="26" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="385" y="167" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">2. Redo（正向重演历史）：自 min(recLSN) 重放所有缺漏修改</text>

  <!-- 阶段 3: Undo -->
  <line x1="635" y1="208" x2="105" y2="208" stroke="var(--svg-rose)" stroke-width="3" marker-end="url(#arr-5-2-r)"/>
  <rect x="180" y="194" width="400" height="26" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="380" y="211" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">3. Undo（反向回滚 Losers）：按 prevLSN 撤销并追加 CLR 日志</text>

  <text x="380" y="239" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">若在 Undo 阶段再次崩溃，CLR 中的 undoNextLSN 确保永不重复回滚，整个恢复算法严格幂等！</text>
</svg>
```

三个阶段的关键判定极其严密：

1. **Analysis（分析）**：从最近一个 Checkpoint 正向扫到日志末尾。遇到 `UPDATE` 更新 `TT[tx].lastLSN`，若页不在 `DPT` 则记录 `DPT[page] = lsn`；遇到 `COMMIT`/`END` 则将事务从 `TT` 移除。结束时留在 `TT` 里的就是所有未提交的 **Losers**。
2. **Redo（重做）**：从 `min(DPT.values())` 正向扫描。对每条 `UPDATE`（或 `CLR`），只有同时满足：① 页在 `DPT` 中且 `lsn >= DPT[page]`；② 磁盘读出的页 `pageLSN < lsn`，才真正重放修改并把 `pageLSN` 更新为 `lsn`。如果 `pageLSN >= lsn` 说明修改早已落盘，直接跳过（保证**幂等**）。
3. **Undo（撤销）**：把所有 Loser 的 `lastLSN` 放进最大堆/集合，每次取出**最大 LSN** 反向回滚，将该页恢复为 `before_image` 并写入一条 **CLR（Compensation Log Record，补偿日志记录）**，其 `undoNextLSN` 指向被撤销日志的 `prevLSN`。CLR 本身属于“只前进不回滚”的日志，保证即便在恢复中途二次掉电，重启后也绝不会把已经回滚了一半的记录再回滚第二次！

<details>
<summary>数学推导（可选看）：为什么 ARIES 必须 Repeating History，CLR 如何保证二次崩溃幂等</summary>

**1. 为什么 Redo 不能跳过未提交事务**

直觉上「反正 T3 要回滚，Redo 时跳过它岂不是省事」看似聪明，实际上会破坏两件事：

- **页内物理结构依赖**：T3 的修改可能改变页内记录的插入位置、`heap_no`、页目录甚至触发页分裂；T1 之后在同一页上的修改，其日志记录依赖 T3 重演后的页布局。跳过 T3 直接重放 T1，等于在错位的页结构上执行操作，轻则 `pageLSN` 对不上，重则直接触发一致性断言或崩溃。
- **Undo 的前提是「先有可撤销的状态」**：Undo 记录里保存的是旧值，但撤销动作本身需要在「崩溃时的完整页状态」上执行。如果 Redo 没把 T3 的修改重演出来，Undo 就不知道该从哪里改回去。

所以 ARIES 选择把「重做」和「回滚」彻底解耦：Redo 无条件把历史重演到崩溃前一刹那（Repeating History），再由 Undo 统一、按 LSN 逆序处理 Losers。正确性不依赖「哪些事务最终会提交」这个在恢复期间才逐步确定的信息。

**2. CLR 如何保证二次崩溃幂等**

普通 Undo 记录（`UPDATE`）本身是「可被再撤销」的，但补偿动作（CLR）只允许前进、不允许再被撤销。每条 CLR 携带 `undoNextLSN`，指向「这条事务下一条还需要撤销的日志」。考虑恢复途中再次掉电：

- 第一次恢复已经执行到某条 CLR，把页恢复成旧值，且 CLR 已写入 WAL。
- 重启后 Analysis 重新扫描，看到这条 CLR：它属于 `Undo` 状态的事务日志，**分析时不会把它当成待撤销的普通修改**；恢复流程从 CLR 的 `undoNextLSN` 继续，而不是从更早的 LSN 重来。
- 于是已经回滚过的修改不会被二次回滚，也不会漏掉剩余的撤销步骤。对同一份日志，无论中途崩溃多少次，最终结果一致。

**3. 与 pageLSN 的关系**

Redo 阶段判断「要不要重放」用的是 `pageLSN >= lsn` 就跳过；这把「已经落盘的修改」和「只写了日志没落盘的修改」区分开。Undo 阶段回滚一个页时，同样会把 `pageLSN` 设为 CLR 的 LSN，所以如果恢复被中断、之后再次重放，Redo 也不会把这页覆盖回旧的历史值。两套 LSN 机制合起来，才构成 ARIES 的幂等闭环。

</details>

## Group Commit 与 MySQL 内部二阶段提交（2PC）

开启最安全配置 `innodb_flush_log_at_trx_commit=1` 和 `sync_binlog=1` 后，普通 HDD 每次 `fsync` 都要 10ms，吞吐被锁死在 100 TPS。MySQL 5.6+ 引入 **Binlog Group Commit（组提交）**破局：将提交拆为 **Flush → Sync → Commit** 三个队列阶段，每阶段选举一个 **Leader 线程**，顺手把同时排队的一整批 follower 事务打包执行**一次 `fsync`**，磁盘 IOPS 瞬间放大十倍至百倍！（同时配合参数 `binlog_group_commit_sync_delay` 主动多等几十微秒攒大批量。）

**但组提交只解决「快」，不解决「两份日志怎么原子」**：MySQL 有两份独立日志——InnoDB 引擎层的 **Redo Log**（管崩溃恢复）和 Server 层的 **Binlog**（管主从复制与归档）。如果各自独立写盘：

- 先写 Redo 后写 Binlog：中途崩了，主库恢复出该事务，但从库少了 Binlog，主从永久不一致！
- 先写 Binlog 后写 Redo：中途崩了，从库多出一条事务，主库重启却丢失了！

MySQL 用 **内部二阶段提交（Internal 2PC）** 将二者原子绑定：

1. **Prepare 阶段**：InnoDB 写入 Redo Log，标记状态为 **`PREPARE`** 并 `fsync` 落盘；
2. **Write Binlog 阶段**：Server 层写入 Binlog 并 `fsync` 落盘；
3. **Commit 阶段**：InnoDB 将 Redo Log 状态改写为 **`COMMIT`**（无需强刷盘，因为判据已在 Binlog！）。

**崩溃恢复判定铁律**：重启扫描到处于 `PREPARE` 状态的 Redo Log 时，拿 `XID` 去查 Binlog：

- **Binlog 中已存在完整 `XID` 事务记录**（崩溃在步骤 2 之后、步骤 3 完成前）→ **前滚提交（Commit）**！保证主从一致；
- **Binlog 中不存在该 `XID`**（崩溃在步骤 1 之后、步骤 2 完成前）→ **回滚丢弃（Rollback）**！同样保证主从一致。

为了更彻底地消除任何盲区，我们把整个提交流程中所有 **4 个可能的崩溃瞬间**列成判定矩阵：

| 崩溃发生瞬间 | Redo Log 状态 | Binlog 状态 | 重启恢复裁决 | 客户端感知 | 主从结果 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| ① Prepare 写入前/中途 | 无完整 PREPARE | 无 | 丢弃未完成修改 | 连接断开（未返回成功） | 均无该事务 ✓ |
| ② Prepare 后、Binlog 写完前 | `PREPARE` | 无完整 `XID` | **回滚（Rollback）** | 连接断开（未返回成功） | 均无该事务 ✓ |
| ③ Binlog 写完、Commit 前 | `PREPARE` | **有完整 `XID`** | **提交（Commit）** | 报错需业务查单幂等重试 | 均有该事务 ✓ |
| ④ Commit 完成后 | `COMMIT` | 有完整 `XID` | 正常保留（无需查 Binlog） | 已返回 `OK` | 均有该事务 ✓ |

注意到第 ③ 行揭示的分布式系统永恒真相：**只要跨节点或跨系统交互，客户端就可能遭遇“超时未收到回执，但服务端其实已经成功提交”的未知状态**，因此任何金融与订单写入接口在应用层都必须配合唯一业务单号实现**幂等性校验**！另外值得一提的是，自 MySQL 8.0 起在 `group commit` 之上还演化出了 **Write-Ahead Lock-Free Log Buffer** 机制，允许多个用户线程通过 CAS 并发预留 Redo Log Buffer 槽位，由专用 `log_writer`、`log_flusher` 后台线程流水线落盘，彻底打破了高核数服务器上的单把 `log_sys->mutex` 扩展瓶颈。

<details>
<summary>数学推导（可选看）：组提交如何把一次 fsync 摊给一整批事务</summary>

设单次 `fsync` 耗时 `t`，并发提交的事务按「每批 B 个共享一次 fsync」聚合：

- **串行提交（无组提交）**：每个事务至少独占一次 Redo `fsync`；如果考虑 Binlog 还要再 `fsync` 一次（双 1 下 Redo Prepare 与 Binlog 各一次），单事务成本约 `2t`，理论 TPS 上限为 `1 / (2t)`。取 `t = 0.2 ms`（SSD），上限约 **2500 TPS**。
- **组提交**：每批 B 个事务共享这一批的 `fsync`，理论 TPS 上限约 `B / (2t)`（实际还要看三阶段流水线能否重叠）。`B = 25` 时约为 **62,500 TPS**，是串行上限的 25 倍。
- **B 受什么限制**：并发提交的线程数不够，就凑不出批；想让批更大可以设 `binlog_group_commit_sync_delay`（单位微秒）主动等一会儿，但等待本身会增加响应延迟。所以组提交是「延迟换吞吐」，低并发业务基本吃不到收益。
- **结论**：开组提交后，双 1 不必再被理解为「每个事务两次磁盘同步」，而是「每批事务两次磁盘同步」；这也是 MySQL 5.6+ 能同时守住持久性与高并发的原因之一。

</details>

## 完整可运行模拟：WAL + ARIES 三阶段崩溃恢复

下面的纯 Python 脚本模拟了一次经典掉电事故：事务 `T1` 提交修改 `P1`（`100 → 150` 且恰好刷盘），`T2` 未提交修改 `P2`（`500 → 450`）与 `P3`（`300 → 350`），`T3` 未提交修改 `P1`（`150 → 200`）。磁盘掉电后只剩残缺新旧混合状态，脚本完整跑通 Analysis、Redo（含跳过已落盘页）和 Undo（生成 CLR）并验证最终一致结果。

```python
from dataclasses import dataclass
from typing import Dict, List, Optional


@dataclass
class LogRec:
    lsn: int
    tx: str
    kind: str  # "UPDATE" | "COMMIT" | "CLR"
    page: Optional[str] = None
    before: Optional[int] = None
    after: Optional[int] = None
    prev_lsn: int = 0
    undo_next_lsn: int = 0


def aries_recover(wal: List[LogRec], disk: Dict[str, Dict[str, int]]) -> None:
    log_by_lsn = {r.lsn: r for r in wal}
    next_lsn = max(log_by_lsn.keys()) + 10

    # 阶段 1: Analysis（设 checkpoint 在 LSN 10 前，初始 DPT/TT 为空）
    dpt: Dict[str, int] = {}
    tt: Dict[str, int] = {}  # tx -> lastLSN（仅保留未提交活跃事务）
    for r in wal:
        if r.kind == "COMMIT":
            tt.pop(r.tx, None)
        else:
            tt[r.tx] = r.lsn
            if r.page is not None and r.page not in dpt:
                dpt[r.page] = r.lsn
    print(f"[Analysis] DPT={dpt}, Losers TT={tt}")

    # 阶段 2: Redo（Repeating History，从 min(recLSN) 正向扫描）
    min_rec_lsn = min(dpt.values())
    for r in wal:
        if r.lsn < min_rec_lsn or r.kind != "UPDATE":
            continue
        assert r.page is not None and r.after is not None
        if r.page not in dpt or r.lsn < dpt[r.page]:
            continue
        if disk[r.page]["page_lsn"] >= r.lsn:
            print(f"[Redo] SKIP lsn={r.lsn} {r.page} (pageLSN={disk[r.page]['page_lsn']} >= {r.lsn})")
            continue
        disk[r.page]["val"] = r.after
        disk[r.page]["page_lsn"] = r.lsn
        print(f"[Redo] REDO lsn={r.lsn} {r.page} -> {r.after}")

    # 阶段 3: Undo（反向回滚 Losers，生成 CLR 保证二次崩溃幂等）
    to_undo = set(tt.values())
    while to_undo:
        cur_lsn = max(to_undo)
        to_undo.remove(cur_lsn)
        r = log_by_lsn[cur_lsn]
        if r.kind == "UPDATE":
            assert r.page is not None and r.before is not None
            disk[r.page]["val"] = r.before
            disk[r.page]["page_lsn"] = next_lsn
            clr = LogRec(
                lsn=next_lsn, tx=r.tx, kind="CLR",
                page=r.page, after=r.before, undo_next_lsn=r.prev_lsn,
            )
            wal.append(clr)
            print(f"[Undo] UNDO lsn={cur_lsn} ({r.tx}) {r.page} -> {r.before} [CLR lsn={next_lsn}, undoNext={r.prev_lsn}]")
            next_lsn += 10
            if r.prev_lsn > 0:
                to_undo.add(r.prev_lsn)

    print(f"[Result] Final Disk={disk}")


if __name__ == "__main__":
    wal = [
        LogRec(10, "T1", "UPDATE", "P1", before=100, after=150, prev_lsn=0),
        LogRec(20, "T2", "UPDATE", "P2", before=500, after=450, prev_lsn=0),
        LogRec(30, "T1", "COMMIT", prev_lsn=10),
        LogRec(40, "T3", "UPDATE", "P1", before=150, after=200, prev_lsn=0),
        LogRec(50, "T2", "UPDATE", "P3", before=300, after=350, prev_lsn=20),
    ]
    # 崩溃时刻磁盘状态：只有 P1 的 LSN 10 提前刷盘，其余仍为初值
    disk = {
        "P1": {"val": 150, "page_lsn": 10},
        "P2": {"val": 500, "page_lsn": 0},
        "P3": {"val": 300, "page_lsn": 0},
    }
    aries_recover(wal, disk)
    assert disk["P1"]["val"] == 150  # 已提交 T1 保留
    assert disk["P2"]["val"] == 500  # 未提交 T2 已回滚
    assert disk["P3"]["val"] == 300  # 未提交 T2 已回滚
```

预期输出：

```text
[Analysis] DPT={'P1': 10, 'P2': 20, 'P3': 50}, Losers TT={'T2': 50, 'T3': 40}
[Redo] SKIP lsn=10 P1 (pageLSN=10 >= 10)
[Redo] REDO lsn=20 P2 -> 450
[Redo] REDO lsn=40 P1 -> 200
[Redo] REDO lsn=50 P3 -> 350
[Undo] UNDO lsn=50 (T2) P3 -> 300 [CLR lsn=60, undoNext=20]
[Undo] UNDO lsn=40 (T3) P1 -> 150 [CLR lsn=70, undoNext=0]
[Undo] UNDO lsn=20 (T2) P2 -> 500 [CLR lsn=80, undoNext=0]
[Result] Final Disk={'P1': {'val': 150, 'page_lsn': 70}, 'P2': {'val': 500, 'page_lsn': 80}, 'P3': {'val': 300, 'page_lsn': 60}}
```

注意 `[Redo] REDO lsn=40 P1 -> 200`：虽然 `T3` 未提交，ARIES 依然严格“重演历史”把 `P1` 推进到 `200`，紧接着 `[Undo] UNDO lsn=40` 再把它精准拉回 `150` 并写下 `CLR 70`。而 `[Redo] SKIP lsn=10 P1` 是因为 `P1` 页头的 `pageLSN` 已经是 10，无需重复重放——这就是 `pageLSN` 带来的幂等。把代码跑一遍，再对照输出逐行讲给同事听，基本就掌握了 ARIES 的主干。

## 面试高频与速查

**Q：WAL 是什么？为什么数据库不直接把脏页刷回磁盘？**
A：WAL（Write-Ahead Logging）要求「修改数据页之前，先把描述该修改的日志顺序写入并持久化」。不直接刷脏页是因为：① 数据页随机写、写放大严重（改 1 字节也要写整页并可能触发页分裂）；② 提交时随机写多页延迟不可控；③ 大事务的脏页可能超出内存。WAL 把提交路径变成「顺序追加日志 + 一次 `fsync`」，脏页由后台异步刷，崩溃后靠 Redo 重放补齐。数据库、RocksDB、Kafka、etcd 都是同一思想，区别只在日志格式与落盘策略。

**Q：Redo Log 和 Undo Log 有什么区别？各自解决什么问题？**
A：Redo 记录「怎么改」，是物理-逻辑混合日志，用于崩溃恢复时重放已提交修改，保证 D（持久性）；Undo 记录「怎么改回去」，是逻辑反向操作，用于事务回滚保证 A（原子性），同时被 MVCC 用来串版本链保证 I（隔离性）。Undo 页本身也是数据页，这页的修改同样由 Redo 保护。二者都由 LSN 串联，但方向相反：Redo 向前重放，Undo 向后撤销。

**Q：`innodb_flush_log_at_trx_commit` 的 0/1/2 怎么选？**
A：`0`：提交只写 Log Buffer，后台每秒 `fsync`，MySQL 进程崩溃就丢最近 ≤1 秒；`1`：每次提交 `fsync`，进程崩、掉电都不丢（默认，核心业务唯一推荐）；`2`：每次提交 `write` 到 OS Page Cache，每秒 `fsync`，MySQL 进程崩不丢，整机掉电丢 ≤1 秒。很多压测为了刷 QPS 改 0，但一上生产就变成「可能丢最近一秒订单」，除非数据可重建（日志、缓存、埋点），否则不要动。

**Q：为什么推荐「双 1」？只设一个会怎样？**
A：「双 1」= `innodb_flush_log_at_trx_commit=1` + `sync_binlog=1`。Redo 和 Binlog 是两份独立日志：只保 Redo 不保 Binlog，掉电时可能主库有事务、Binlog 没落盘，从库永远缺这一条；只保 Binlog 不保 Redo，可能从库多一条、主库重启后却没有。只有两者都落盘，再配合内部 2PC 的 Prepare/Commit 判定，才能保证主从一致。担心 `fsync` 慢？靠组提交和 SSD，而不是关刷盘。

**Q：什么是 Steal / No-Force？为什么现代数据库都选它？**
A：Steal 允许把未提交事务的脏页提前刷盘；No-Force 允许提交时不刷数据页、只保证日志落盘。Steal 让小内存也能跑大事务，No-Force 让提交延迟与事务修改量脱钩；代价是崩溃时磁盘上可能混着「未提交但已刷盘」和「已提交但未刷盘」的页，必须靠 Undo + Redo 的 ARIES 恢复兜底。其他三种组合要么内存不够（No-Steal），要么提交极慢（Force），所以现代 OLTP 统一选 Steal + No-Force。

**Q：ARIES 三阶段分别做什么？为什么 Redo 要重演未提交事务？**
A：Analysis 从最近 checkpoint 扫日志，重建活跃事务表 TT 和脏页表 DPT，找出 Losers；Redo 从最小 recLSN 正向重放所有修改（包括未提交事务），用 `pageLSN` 保证幂等；Undo 按 LSN 从大到小回滚 Losers，并写 CLR。必须重演是因为页内物理结构和其他事务的修改可能依赖未提交事务的结果，跳过会导致重放时页结构错位；且 Undo 需要先有「崩溃时刻的完整页状态」才能撤销。Repeating History 让 Redo 与 Undo 解耦，正确性不依赖在恢复中途判断事务归属。

**Q：CLR 是什么？为什么需要它？**
A：CLR（Compensation Log Record，补偿日志记录）是 Undo 阶段写下的特殊日志，记录「这次撤销做到哪里了」，并带 `undoNextLSN` 指向该事务下一条待撤销日志。它的作用是让恢复过程本身也能被中断后继续：如果 Undo 做到一半又掉电，重启后看到 CLR 不会重复撤销已完成的部分，而是从 `undoNextLSN` 接着做。没有 CLR，反复崩溃可能把同一修改回滚多次，数据就错了。

**Q：Redo Log 写满了会怎样？线上怎么排查和调优？**
A：`write_pos` 追上 `checkpoint` 时，InnoDB 必须同步刷脏才能腾出空间，申请写 Redo 的用户线程会被挂起，表现为 TPS 突然掉零、`SHOW ENGINE INNODB STATUS` 里 `Log sequence number` 与 `Last checkpoint at` 的差距接近 Redo 总容量。排查看这两个 LSN 的差值、`innodb_redo_log_capacity`（8.0.30+）或 `innodb_log_file_size × innodb_log_files_in_group`、以及磁盘刷脏能力。调优：按峰值速率 × 目标窗口 / 0.75 扩容 Redo；提高 `innodb_io_capacity` 和刷脏线程；避免超大事务一次性产生海量 Redo。

**Q：MySQL 内部 2PC 崩溃后，处于 PREPARE 的事务是提交还是回滚？**
A：看 Binlog。有完整 XID 残留（说明 Binlog 已刷盘）→ 前滚提交；没有完整 XID（Binlog 写了一半或根本没写）→ 回滚。这样主库恢复后的状态与从库回放 Binlog 的结果一致。注意第 ③ 种崩溃（Binlog 写完、Commit 前）客户端会收到错误，但事务其实已经提交，所以业务必须用唯一单号做幂等，不能假设「报错=没成功」。

**Q：大事务为什么危险？线上怎么治理？**
A：大事务会产生大量 Undo/Redo，回滚要单线程逆序撤销，可能比执行还慢；长事务还会阻止 `purge` 回收旧版本，导致 Undo 表空间膨胀、MVCC 版本链变长；提交时一次刷盘/复制也容易造成主从延迟。治理：按主键分批提交（每批 1000~5000 行）、事务内不做 RPC/HTTP/耗时计算、监控 `information_schema.innodb_trx` 里运行超过阈值的事务、必要时 `KILL` 掉并改批处理重跑。

**一句话记住**

- 提交成功只代表「日志已落盘」，不代表「数据页已刷盘」；数据页靠后台刷，恢复靠 Redo。
- Undo 管回滚与 MVCC，Redo 管持久化；Undo 页本身也由 Redo 保护。
- Steal 省内存、No-Force 省提交延迟，代价是必须有一套 ARIES 恢复。
- Redo 先重演历史（含未提交事务），Undo 再逆序回滚 Losers，CLR 让恢复可中断、可续跑。
- 核心业务双 1、组提交摊薄 `fsync`；内部 2PC 看 Binlog 完整 XID 判定提交还是回滚；超时不等于没提交，写接口一律幂等，大事务拆批、长事务必查。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 写入吞吐周期性掉零并出现长毛刺 | Redo Log 总容量配太小，`write_pos` 追上 `checkpoint` 触发强制同步刷脏（Log Space Stall） | 调大 `innodb_redo_log_capacity`（MySQL 8.0.30+ 建议按峰值调到 2GB~8GB 或更高）并合理设置 `innodb_io_capacity` |
| 大事务 `DELETE 1000万行` 执行半小时后 `ROLLBACK` 更慢 | 产生巨量 Undo Log 且 Undo 回滚单线程串行执行，磁盘 I/O 被打爆 | 严禁单事务操作百万行；按主键分批每次 1000~5000 行提交 |
| 线上误把 `innodb_flush_log_at_trx_commit=0` + `sync_binlog=0` | 机器掉电直接丢失最近 1 秒全部交易且主从数据永久分叉 | 核心业务坚持“双 1”配置（借助 Group Commit 扛住高并发），仅非关键日志库可放宽 |
| 长事务未提交导致磁盘 `undo` 表空间无限膨胀 | 后台 `purge` 线程被最老活跃事务阻塞，无法回收后续更新产生的历史版本 | 监控 `information_schema.innodb_trx` 告警超长未提交事务；启用 `innodb_undo_log_truncate` |
| 主库 `COMMIT` 成功但从库少一条或在从库多出一条 | 只设置了 Redo 或只设置了 Binlog 的落盘；或崩溃后恢复判定失效，未按 XID 核对 Binlog | 检查双 1 配置；审计是否有人手工跳过 2PC；用 GTID 对比 `gtid_executed`，用 `pt-table-checksum` 校验并重做从库 |
| 数据库重启时错误日志出现 `InnoDB: Database page corruption` / 恢复失败 | 数据页已经损坏（如断电导致 torn page、磁盘坏块），Redo 只能重放日志，不能修复坏页 | 由 Doublewrite 尝试恢复；仍失败则备份重建从库；应急可评估 `innodb_force_recovery` 导出数据（有丢数据风险）；平时开启双写与定期备份 |
| 压测时 QPS 很高，一上生产遇到一次宿主机断电就丢数据 | 压测环境把 `trx_commit` 改为 2 或 0、`sync_binlog=0`，且未做断电演练 | 压测与生产参数分离；上线前做 `kill -9` 与断电演练，核对事务数、GTID 与从库数据 |

### 排错命令与定位步骤

1. **先确认持久化参数，别猜**

   ```sql
   -- 查看 Redo 刷盘、Binlog 刷盘与 Redo 容量（8.0.30+ 才有 innodb_redo_log_capacity）
   SHOW VARIABLES WHERE Variable_name IN (
     'innodb_flush_log_at_trx_commit',
     'sync_binlog',
     'innodb_redo_log_capacity',
     'innodb_log_file_size',
     'innodb_log_files_in_group'
   );
   -- 预期：核心库应看到 innodb_flush_log_at_trx_commit=1、sync_binlog=1
   ```

2. **看 Redo 水位与检查点差距，判断是否撞环**

   ```bash
   # -p 会交互式提示密码；不要把密码写在命令行历史里
   mysql -h127.0.0.1 -P3306 -uroot -p -e "SHOW ENGINE INNODB STATUS\G" \
     | grep -E "Log sequence number|Log flushed up to|Pages flushed up to|Last checkpoint at|Pending log|Log buffer|Log writes|Log flushes"
   # 关注：Log sequence number 与 Last checkpoint at 的差值；接近 Redo 总容量就是危险信号
   ```

   若差值长期贴着总容量，同时 `Log buffer` 相关计数增长、`innodb_io_capacity` 很低，基本就是 Redo 容量不足或刷脏跟不上。扩容需要重启实例（动态设置 `innodb_redo_log_capacity` 的行为随版本而异，按目标版本文档确认），安排在低峰并观察 checkpoint 回落。

3. **定位长事务与 Undo 膨胀源头**

   ```sql
   -- 按开始时间列出当前活跃事务：找最老的、改行数最多的
   SELECT trx_id, trx_state, trx_started, trx_mysql_thread_id,
          trx_rows_modified, trx_rows_locked, LEFT(trx_query, 80) AS query_tail
   FROM information_schema.innodb_trx
   ORDER BY trx_started
   LIMIT 10;

   -- 对应的连接与状态
   SELECT id, user, host, db, command, time, state, LEFT(info, 80) AS info_tail
   FROM information_schema.processlist
   WHERE command <> 'Sleep'
   ORDER BY time DESC
   LIMIT 10;
   ```

   预期看到某条 `trx_started` 远早于其他事务；如果它不结束，`purge` 水位就推不动。确认是卡死或误开的会话后，用 `KILL <trx_mysql_thread_id>` 结束，再观察 `SHOW ENGINE INNODB STATUS` 里 History list length 是否回落。注意：`KILL` 只是让会话回滚，大事务回滚本身仍需时间。

4. **看 Undo 表空间与 purge 是否被拖住**

   ```sql
   -- Redo/Undo 相关变量；undo 表空间文件大小（8.0 可用 information_schema.innodb_tablespaces）
   SHOW VARIABLES LIKE 'innodb_undo%';
   SELECT NAME, FILE_SIZE, ALLOCATED_SIZE
   FROM information_schema.innodb_tablespaces
   WHERE NAME LIKE '%undo%';
   -- 预期：FILE_SIZE 持续增长且不回收，同时 History list length 很大 → 长事务阻塞 purge
   ```

   8.0 中 `innodb_undo_log_truncate` 默认开启，但前提是没有长事务把 purge 水位卡住；因此先解决长事务，再等 truncate。磁盘上 `undo_001`/`undo_002` 的位置与 `innodb_data_home_dir`/`innodb_undo_directory` 相关，不同部署路径不同。

5. **核对崩溃恢复与主从一致性**

   ```bash
   # 错误日志里找恢复痕迹（路径随系统/镜像不同，常见 /var/log/mysql/error.log）
   tail -n 300 /var/log/mysql/error.log | grep -iE "InnoDB|recovery|redo|corrupt|prepared"
   # 主从复制状态：8.0.22+ 用 SHOW REPLICA STATUS，旧版本用 SHOW SLAVE STATUS
   mysql -h127.0.0.1 -uroot -p -e "SHOW REPLICA STATUS\G" \
     | grep -E "Replica_IO_Running|Replica_SQL_Running|Seconds_Behind_Source|Retrieved_Gtid_Set|Executed_Gtid_Set|Last_Error"
   ```

   恢复期间错误日志通常会出现 `Starting crash recovery`、`Applying a batch of ... redo log records`、`Rolling back trx with id ...` 等字样；若出现 `corrupt`/`Unable to lock`，先停写、保留现场、评估从备份/从库恢复，不要反复重启硬撑。

### 工程实践建议

- **核心业务坚持「双 1 + ROW Binlog + GTID」**：不要为压测 QPS 关闭刷盘；性能不够先查慢 SQL、锁等待和磁盘，再考虑组提交参数与硬件。
- **事务要短、要幂等**：事务里不做 HTTP/RPC、不等待用户输入、不做大循环；写接口用业务唯一键或去重表实现幂等，处理「超时未知」。
- **大事务拆批**：批量更新/删除按主键区间每 1000~5000 行提交一次；导入、归档走独立任务并限速；上线前评估 Undo/Redo 增量。
- **给 Redo 和 Undo 留余量**：按峰值写入速率与可接受抖动窗口反推 Redo 容量；监控 checkpoint age、History list length、Undo 表空间大小与长事务时长，全部加到告警。
- **定期做故障演练**：在测试环境 `kill -9 mysqld`、断网、模拟磁盘满，观察恢复耗时与数据一致性；验证备份可恢复、从库能重建，而不是只相信「参数是 1 就没事」。
- **读懂 2PC 的「客户端未知态」**：第 ③ 类崩溃会让客户端报错但事务已提交，因此对账与补偿逻辑要基于业务单号查询，而不是基于接口返回码。

## 实战小任务：30 分钟写一个双日志 2PC 崩溃裁决器

**目标**：不依赖 MySQL，用 40 行 Python 把「Redo Prepare / Binlog 完整 XID / Redo Commit」的 4 个崩溃瞬间全部模拟一遍，并断言恢复后主库与从库对该事务的「有无」一致。做完你能向面试官徒手推演第 ③ 类崩溃为什么必须幂等。

**步骤**

1. 新建 `two_phase_crash.py`，粘贴下面的完整代码。它把每个崩溃点抽象成 `(redo_prepare, redo_commit, binlog_complete)` 三个布尔值，`recover()` 就是 MySQL 重启时的裁决逻辑。
2. 运行 `python two_phase_crash.py`。
3. 对照输出逐行解释：为什么 `3b_binlog_half` 必须回滚，为什么 `3_after_binlog` 即使 Redo 还没写 `COMMIT` 也要提交。
4. 额外改一个用例 `redo_prepare=False, binlog_complete=True`（假设有人把写入顺序调乱），观察 `assert` 是否报警——这能帮你理解为什么内部 2PC 的「先 Redo Prepare、再 Binlog、最后 Redo Commit」顺序是安全性的前提。

```python
from dataclasses import dataclass


@dataclass
class CrashPoint:
    name: str
    redo_prepare: bool     # Redo 中是否有完整的 PREPARE 记录
    redo_commit: bool      # Redo 中是否已写入 COMMIT 记录
    binlog_complete: bool  # Binlog 中是否有带完整 XID 的事务（半截/损坏算 False）


def recover(cp: CrashPoint) -> str:
    """模拟 MySQL 重启时的内部 2PC 裁决，返回 'commit' 或 'rollback'。"""
    if cp.redo_commit:
        # ④ COMMIT 已落盘：无需查 Binlog，保留事务
        return "commit"
    if not cp.redo_prepare:
        # ① 连 PREPARE 都没有：事务等于没发生
        return "rollback"
    # ②③ PREPARE 已落盘：拿 XID 查 Binlog，完整则前滚，否则回滚
    return "commit" if cp.binlog_complete else "rollback"


def main() -> None:
    points = [
        CrashPoint("1_before_prepare", False, False, False),
        CrashPoint("2_after_prepare", True, False, False),
        CrashPoint("3b_binlog_half", True, False, False),   # Binlog 写了一半，等价于不完整
        CrashPoint("3_after_binlog", True, False, True),
        CrashPoint("4_after_commit", True, True, True),
    ]
    print(f"{'崩溃点':<18}{'PREPARE':<9}{'COMMIT':<8}{'BINLOG':<8}{'裁决':<9}{'主库有':<7}{'从库有':<7}{'一致'}")
    for cp in points:
        verdict = recover(cp)
        master_has = verdict == "commit"
        replica_has = cp.binlog_complete  # 从库只可能回放 Binlog 里完整的事务
        # 验收核心：恢复后主库与从库对该事务的“有无”必须一致
        assert master_has == replica_has, f"主从不一致: {cp.name}"
        print(
            f"{cp.name:<18}{str(cp.redo_prepare):<9}{str(cp.redo_commit):<8}"
            f"{str(cp.binlog_complete):<8}{verdict:<9}{str(master_has):<7}"
            f"{str(replica_has):<7}{master_has == replica_has}"
        )
    print("全部崩溃点主从一致，且 Binlog 半截事务被正确回滚")


if __name__ == "__main__":
    main()
```

预期输出（不同终端对中文宽度处理略有差异，内容以字段为准）：

```text
崩溃点            PREPARE  COMMIT  BINLOG  裁决       主库有   从库有   一致
1_before_prepare  False    False   False   rollback   False   False   True
2_after_prepare   True     False   False   rollback   False   False   True
3b_binlog_half    True     False   False   rollback   False   False   True
3_after_binlog    True     False   True    commit     True    True    True
4_after_commit    True     True    True    commit     True    True    True
全部崩溃点主从一致，且 Binlog 半截事务被正确回滚
```

**验收标准**

- 5 个崩溃点全部输出且 `一致` 为 `True`；`3_after_binlog` 裁决为 `commit`，`2_after_prepare` 与 `3b_binlog_half` 裁决为 `rollback`。
- 能口头解释 `recover()` 三个 `if` 的先后顺序为什么不能换：如果先看 `binlog_complete`，那么「Binlog 写了但 Redo 还没 Prepare」的非法状态也会被提交，主库恢复后反而没有这笔事务。
- 能说清第 ③ 类崩溃为什么「客户端报错但事务已经提交」，以及为什么业务接口要用唯一单号做幂等。

**可选扩展**

- 给 `CrashPoint` 加一个 `binlog_partial` 字段，模拟「Binlog 写了一半、XID 还没写」，并修改 `recover()` 使之与 `binlog_complete=False` 同样回滚。
- 把裁决过程写成状态机：`INIT → PREPARED → BINLOG_WRITTEN → COMMITTED`，枚举所有合法与非法状态，输出哪些状态在真实 2PC 中不可能出现。
- 对照第 03 章或官方文档，查一下 `XA START/XA END/XA PREPARE/XA COMMIT` 外部 XA 与 MySQL 内部 2PC 的区别，写三条笔记。

## 本章小结

- **ACID 各归其位**：Undo 保原子性、Redo+WAL 保持久性、MVCC+锁保隔离性；一致性是目标，需要约束与应用逻辑一起兜底。
- **WAL 的核心交换**：用顺序写日志（一次 `fsync`）换掉随机刷数据页；数据页可以慢慢刷，日志必须先落盘。Redo 是物理-逻辑混合日志，MTR 保证一组页修改原子重放。
- **Redo 环形缓冲是吞吐的生命线**：`write_pos` 追 `checkpoint` 就会挂起写入等刷脏；容量按峰值速率 × 目标窗口估算，8.0.30+ 用 `innodb_redo_log_capacity` 调，别等线上毛刺才发现。
- **Steal + No-Force 是现代 OLTP 的默认选择**：省内存、省提交延迟，但必须配 ARIES：Analysis 找 Losers 和脏页，Redo 重演历史，Undo 带 CLR 逆序回滚；`pageLSN` 与 `undoNextLSN` 共同保证幂等。
- **双 1 是持久性与主从一致的最低配置**：Redo 与 Binlog 各自刷盘，内部 2PC 按 Binlog 是否含完整 XID 决定提交或回滚；单开一个刷盘就有丢数据或分叉窗口。
- **遇到问题先查哪里**：先看三个参数 `innodb_flush_log_at_trx_commit`/`sync_binlog`/`innodb_redo_log_capacity`，再看 `SHOW ENGINE INNODB STATUS` 的 LSN 与 checkpoint 差距、History list length，最后用 `information_schema.innodb_trx` 抓长事务、用错误日志与 GTID 核对崩溃恢复和主从。

## 动手练习与思考题

1. **内部 2PC 崩溃推演**：假设某事务执行 `COMMIT`，崩溃恰好发生在 **Redo Log 已写入 `PREPARE` 且 `fsync` 成功、Binlog 写入一半（只写了半个事件未完整落盘）** 的瞬间。MySQL 重启后会如何处理该事务？如果主库误将其提交，从库会发生什么？

<details>
<summary>参考答案与解题思路</summary>

重启扫描 Redo Log 发现处于 `PREPARE` 状态但未 `COMMIT` 的事务，于是根据其 `XID` 校验 Binlog。由于 Binlog 只有半截损坏事件（未通过 checksum 或缺失完整 `XID_EVENT` 提交尾标），恢复流程**判定该事务在 Binlog 中不完整，将其截断并通知 InnoDB 执行回滚（Rollback）**。若主库误提交，主库多出一条数据而从库永远拉不到完整 Binlog 事件，主从数据永久不一致。

</details>

2. **为何 ARIES 在 Redo 阶段要“费力重做”未提交事务 `T3` 的修改，而不是在 Redo 阶段直接跳过未提交事务？**

<details>
<summary>参考答案与解题思路</summary>

直接跳过未提交事务会破坏**页内物理结构完整性与 `pageLSN` 逻辑**。设想更复杂的并发页操作：未提交事务 `T3` 在页 `P` 上插入记录导致页结构重排或分裂，随后已提交事务 `T1` 在同一个页上继续修改偏移量依赖 `T3` 结果的位置。如果 Redo 跳过 `T3`，重放 `T1` 时页布局已完全错位，会直接崩溃！更何况 `T3` 的 Undo Log 依赖“先重演到崩溃原貌再按物理/逻辑逆操作回滚”。Repeating History 让 Redo 与 Undo 职责彻底解耦，极大简化了并发恢复正确性证明。

</details>

3. **双 1 性能与 Group Commit 估算**：假设某 SSD 单次 `fsync` 延迟约 `0.2 ms`，并发 50 个业务线程同时提交事务。如果不使用 Group Commit（完全串行 `fsync`），理论最大 TPS 是多少？开启 Group Commit 后若每批平均合并 25 个事务（每次 `fsync` 耗时仍近似 `0.2 ms`），理论 TPS 可提升到多少？

<details>
<summary>参考答案与解题思路</summary>

- **无 Group Commit**：每次提交独占一次 `fsync`（`0.2 ms`），单 Redo 串行上限为 $1000\text{ ms} / 0.2\text{ ms} = \mathbf{5{,}000\text{ TPS}}$；但双 1 下 Redo Prepare 与 Binlog 各需一次 `fsync`，实际约减半为 **2,500 TPS**。
- **开启 Group Commit**：每组 25 个事务共享 1 次 `fsync`，吞吐提升约 **25 倍**（考虑 Flush/Sync 流水线重叠，双日志理论可达 **60,000+ TPS**）。实际系统受 CPU 锁竞争与批大小限制低于理论值，但量级跃迁正是组提交成为 MySQL 5.6+ 里程碑特性的原因。

</details>

4. **Redo 容量规划**：某订单库峰值每秒产生 `80 MB` Redo 日志，希望扛住 `60 秒` 的突发导入，安全水位取 `γ = 0.75`。Redo Log 总容量至少要配多大？如果只能配到 `4 GB`，突发窗口还剩多少秒？

<details>
<summary>参考答案与解题思路</summary>

由 $C_{\text{redo}} \ge \frac{R_{\text{redo}} \cdot T}{\gamma}$ 得：

- 需要容量 $\ge 80 \times 60 / 0.75 = \mathbf{6400\text{ MB}} \approx \mathbf{6.25\text{ GB}}$，生产上会留余量配到 `8 GB` 或更大。
- 若只能配 `4 GB = 4096 MB`，窗口 $T = 0.75 \times 4096 / 80 \approx \mathbf{38.4}$ 秒，扛不住 60 秒突发。此时要么限流导入，要么扩容 Redo，要么把大事务拆小并错峰。

注意这只是稳态估算；实际还要看刷脏速度与磁盘写入能力，扩容后仍要压测验证。

</details>
