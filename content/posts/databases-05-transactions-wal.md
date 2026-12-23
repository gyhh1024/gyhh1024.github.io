---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 5
series_title: 数据库
tags: [数据库, 事务, WAL, ARIES, 崩溃恢复]
title: 数据库 05 · 事务 ACID、WAL 日志与崩溃恢复
summary: 从 ACID 工程本质出发，拆解 Undo Log 回滚段、Redo Log 环形缓冲与 WAL 刷盘三档参数、Steal/No-Force 矩阵、ARIES 三阶段恢复、组提交与 MySQL 两阶段提交 2PC。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 准确区分 ACID 四大特性中每项特性对应的底层内核机制（Undo / Redo / MVCC+锁 / 联合约束）；
- 画清 Redo Log 环形缓冲中 `write_pos`、`checkpoint` 与 LSN 的推进关系，以及 `innodb_flush_log_at_trx_commit` 设为 `0/1/2` 时的刷盘路径与丢数据边界；
- 用 **Steal / No-Steal × Force / No-Force** 2×2 矩阵论证为何现代数据库一致选择 **Steal + No-Force**；
- 逐步手推 **ARIES 崩溃恢复**的 Analysis、Redo（Repeating History）、Undo 三阶段及 CLR 补偿日志记录的作用；
- 解释 MySQL 为何需要 **Group Commit** 与 **内部 2PC（二阶段提交）** 来保证 Redo Log 与 Binlog 在任意时刻崩溃后主从一致。

前置知识：已掌握《数据库 02》的 Buffer Pool 脏页链表（`Flush List`）、LSN 与 Doublewrite 缓冲概念。

## ACID 的本质与内核分工

事务（Transaction）是把一组读写操作绑定为**逻辑工作单元**，确保即便并发访问或中途宕机，数据也不落入半成品状态。ACID 四个字母绝非并列口号，工程实现各有精确分工：

- **A（Atomicity，原子性）**：要么全部生效，要么全部回滚。由 **Undo Log（回滚日志）** 实现。
- **D（Durability，持久性）**：一旦返回 `COMMIT` 成功，即便下一微秒服务器断电，数据也不能丢。由 **Redo Log（重做日志）+ WAL 原则** 实现。
- **I（Isolation，隔离性）**：并发事务彼此不应看到对方的中间破绽。由 **MVCC（第 6 章）+ 锁机制（第 7 章）** 共同实现。
- **C（Consistency，一致性）**：数据库从一个满足全部业务不变量（如转账双方余额总和守恒、外键合法）的状态跃迁到另一个合法状态。**C 是最终结果目标**，靠 A、I、D 外加数据库约束与应用层逻辑共同保证。

## 原子性基石：Undo Log 与回滚段

当事务执行到第 3 条 SQL 突然失败或主动执行 `ROLLBACK` 时，存储引擎必须撤销前 2 条 SQL 对数据页的修改。**Undo Log** 记录的是**逻辑反向操作**：

- 执行 `INSERT`：写入一条包含**新记录主键值**的 `TRX_UNDO_INSERT_REC`；回滚时按主键做物理 `DELETE`。
- 执行 `DELETE`：写入一条包含**整行旧值及主键**的 `TRX_UNDO_DEL_MARK_REC`（注意删除操作只是先置 `delete_mask=1`，等无事务引用时再由 `purge` 线程真正物理清除！）。
- 执行 `UPDATE`：记录**被修改列的旧值与主键**（`TRX_UNDO_UPD_EXIST_REC`）；回滚时把这些列改回旧值。

InnoDB 将 Undo Log 组织在**回滚段（Rollback Segment）**内的 Undo 表空间（默认 `undo_001`/`undo_002`）中。**注意 Undo 页本身也是普通数据页，同样受 Buffer Pool 缓存、同样受 Redo Log 保护**！另外，Undo Log 还有第二份重磅职责：与隐藏列 `DB_ROLL_PTR` 串联成多版本链表，支撑第 6 章的 **MVCC 快照读**。因此 `UPDATE`/`DELETE` 的 Undo 不能在事务提交后立刻删除，而须等后台 `purge` 线程确认没有任何活跃 ReadView 再依赖这些旧版本后才能安全回收。

## 持久性基石：WAL、Redo Log 与环形缓冲

如果每次事务 `COMMIT` 都把被修改的 16KB 脏页立刻随机刷回 `.ibd` 文件，机械盘每秒只能承受 ~100 次提交，即使改 1 字节也要写 16KB（严重写放大）。**WAL（Write-Ahead Logging，预写日志）** 用一条铁律化解了速度与持久性的矛盾：

> **WAL 铁律**：在任何被修改的数据页落盘之前，**描述该修改的日志记录必须先持久化到磁盘！**

**Redo Log** 就是 InnoDB 的 WAL，它是一种**物理-逻辑混合日志（Physiological Logging）**：跨页维度是**物理的**（记录 `space_id` + `page_no`），页内维度是**逻辑的**（记录页内偏移及“在某槽位插入记录”或“将偏移 `0x210` 处数值设为 `150`”）。相比纯物理镜像记录整张 16KB 页，它通常只有几十字节；相比纯逻辑 SQL，重放无需重新走语法解析和 B+ 树检索，崩溃恢复飞快。而且一个看似简单的索引插入可能同时改写 B+ 树页、页目录与 Undo 页，InnoDB 用 **Mini-Transaction（MTR）** 把这组原子底层页修改打包成一个不可拆分的 Redo 日志组——只有整个 MTR 的所有日志项（以 `MLOG_MULTI_REC_END` 结尾）全部完整写入磁盘，崩溃恢复才会重放该组，否则整组丢弃，彻底避免了 B+ 树分裂写了一半的物理损坏。

在量化容量规划时，**LSN（Log Sequence Number）** 以字节为单位全局单调递增。设 Redo Log 环形文件总容量为 $C_{\text{redo}}$，业务峰值写入日志速率为 $R_{\text{redo}}$（MB/s），检查点最大允许落后的安全水位占比为 $\gamma$（通常应保持在 `0.75` 以内，即 `checkpoint age < 75%` 防止触发 async/sync flush 急刹车），则系统能承受的突发写入缓冲窗口时间为：

$$
T_{\text{buffer}} = \frac{\gamma \cdot C_{\text{redo}}}{R_{\text{redo}}}
$$

例如某实例每秒产生 `50 MB` Redo 日志，若仍沿用老版本默认的 `2 × 48 MB = 96 MB` 总容量，$T_{\text{buffer}} = 0.75 \times 96 / 50 \approx \mathbf{1.4\text{ 秒}}$！后台 `page cleaner` 稍微打个盹就会撞满环顶引起写入停顿；而将 `innodb_redo_log_capacity` 扩充至 `4 GB` 后，缓冲窗口骤升至 **`61 秒`**，从容吸收大批量突发导入波峰。

### `sync_binlog` 与 `innodb_flush_log_at_trx_commit` 组合风险矩阵

线上常将 InnoDB Redo 刷盘参数与 Server 层 Binlog 刷盘参数混为一谈，必须按组合评估真实持久性：

| `trx_commit` | `sync_binlog` | 进程崩溃丢数据 | 操作系统掉电丢数据 | 主从一致性风险 |
| :--- | :--- | :--- | :--- | :--- |
| `1` | `1`（双 1，推荐） | **零丢失** | **零丢失** | **严格一致** |
| `2` | `1` | 零丢失 | 丢 $\le 1\text{ s}$ | 主库少提交，可能需重做从库 |
| `1` | `0` | 零丢失 | Redo 不丢，Binlog 丢 $\le 1\text{ s}$ | 主库已提交但从库缺事务 |
| `0` | `0` | 丢 $\le 1\text{ s}$ | 丢 $\le 1\text{ s}$ | 严重分叉（仅限压测/非核心） |

### 环形缓冲与 `innodb_flush_log_at_trx_commit`

与不断追加归档的 Binlog 不同，InnoDB 的 Redo Log 是一组**固定总容量、循环覆写**的文件组（MySQL 8.0.30+ 为 `#ib_redo*` 动态环形文件）。两个核心指针在环上追赶：

- **`write_pos`（写位置）**：当前最新写入 Redo Log 的 LSN（Log Sequence Number，全局单调递增字节偏移）位置，边写边顺时针推进。
- **`checkpoint`（检查点）**：当前所有脏页均已刷盘的安全水位线，随着后台 `page cleaner` 刷脏顺时针推进，抹除其后已无用的日志空间。
- 两者之间的空白弧段才是**剩余可写空间**。如果写入极猛导致 `write_pos` 追上 `checkpoint`，InnoDB 必须**彻底挂起所有业务写入**，疯狂刷脏页推进 `checkpoint`！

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

## Steal / No-Steal 与 Force / No-Force 缓冲管理矩阵

数据库缓冲池决定**何时允许把脏页刷到磁盘**，由两个正交策略组成 2×2 矩阵：

- **Steal（允许偷写）**：允许在事务**尚未提交**时，把该事务改脏的页提前刷盘腾出内存；**No-Steal** 则禁止，直到提交才允许落盘。
- **Force（强制刷页）**：事务**提交时**必须把该事务改脏的所有数据页全部刷盘；**No-Force** 则不需要立刻刷数据页。

| 策略组合 | 是否需要 Undo Log | 是否需要 Redo Log | 工程评价 |
| :--- | :--- | :--- | :--- |
| No-Steal + Force | 否 | 否 | 最简单，但大事务撑爆内存且每次提交随机刷整页极慢 |
| No-Steal + No-Force | 否 | 是 | 大事务无法运行（缓冲池放不下脏页） |
| Steal + Force | 是 | 否 | 每次提交随机写数据页，吞吐极差 |
| **Steal + No-Force** | **是** | **是** | **现代 OLTP 统一选择（InnoDB / PostgreSQL / Oracle）** |

**Steal + No-Force** 实现了极致吞吐：平时后台可随时把大事务脏页刷盘（Steal 解放内存），提交时无需同步写随机数据页（No-Force，只顺序 `fsync` 几十字节的 Redo Log）；代价则是崩溃恢复变得精妙复杂——必须用 Redo 补齐“已提交但未刷盘的页”，并用 Undo 回滚“未提交但已提前刷盘的页”。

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

## Group Commit 与 MySQL 内部二阶段提交（2PC）

开启最安全配置 `innodb_flush_log_at_trx_commit=1` 和 `sync_binlog=1` 后，普通 HDD 每次 `fsync` 都要 10ms，吞吐被锁死在 100 TPS。MySQL 5.6+ 引入 **Binlog Group Commit（组提交）**破局：将提交拆为 **Flush → Sync → Commit** 三个队列阶段，每阶段选举一个 **Leader 线程**，顺手把同时排队的一整批 follower 事务打包执行**一次 `fsync`**，磁盘 IOPS 瞬间放大十倍至百倍！（同时配合参数 `binlog_group_commit_sync_delay` 主动多等几十微秒攒大批量。）

更致命的问题是**双日志一致性**：MySQL 有两份独立日志——InnoDB 引擎层的 **Redo Log**（管崩溃恢复）和 Server 层的 **Binlog**（管主从复制与归档）。如果各自独立写盘：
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

注意 `[Redo] REDO lsn=40 P1 -> 200`：虽然 `T3` 未提交，ARIES 依然严格“重演历史”把 `P1` 推进到 `200`，紧接着 `[Undo] UNDO lsn=40` 再把它精准拉回 `150` 并写下 `CLR 70`。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 写入吞吐周期性掉零并出现长毛刺 | Redo Log 总容量配太小，`write_pos` 追上 `checkpoint` 触发强制同步刷脏（Log Space Stall） | 调大 `innodb_redo_log_capacity`（MySQL 8.0.30+ 建议 2GB~8GB）并合理设置 `innodb_io_capacity` |
| 大事务 `DELETE 1000万行` 执行半小时后 `ROLLBACK` 更慢 | 产生巨量 Undo Log 且 Undo 回滚单线程串行执行，磁盘 I/O 被打爆 | 严禁单事务操作百万行；按主键分批每次 1000~5000 行提交 |
| 线上误把 `innodb_flush_log_at_trx_commit=0` + `sync_binlog=0` | 机器掉电直接丢失最近 1 秒全部交易且主从数据永久分叉 | 核心业务坚持“双 1”配置（借助 Group Commit 扛住高并发），仅非关键日志库可放宽 |
| 长事务未提交导致磁盘 `undo` 表空间无限膨胀 | 后台 `purge` 线程被最老活跃事务阻塞，无法回收后续更新产生的历史版本 | 监控 `information_schema.innodb_trx` 告警超长未提交事务；启用 `innodb_undo_log_truncate` |

## 本章小结

事务的工程核心是以顺序追加日志换取极速与可靠性：Undo Log 支撑回滚与 MVCC，Redo Log 凭 WAL 与环形缓冲兑现持久性，两者共同撑起现代数据库的 **Steal + No-Force** 高吞吐架构。ARIES 通过 Analysis、Redo（Repeating History）、Undo（带幂等 CLR）三阶段实现了任意时刻崩溃（甚至恢复途中二次崩溃）的严格自愈；MySQL 则在单机 WAL 之上叠加 Group Commit 与内部 2PC，解决了 Redo 与 Binlog 的原子一致性难题。

搞懂了“故障不丢不错”，下一章我们回到正常高并发场景：**十个事务同时读写同一行，InnoDB 如何用隐藏列、Undo 版本链和 ReadView 做到读不加锁、写不阻塞读？** 下一章彻底剖析 MVCC 与隔离级别。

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

- **无 Group Commit**：每次提交独占一次 `fsync`（`0.2 ms`），串行上限为 $1000\text{ ms} / 0.2\text{ ms} = \mathbf{5{,}000\text{ TPS}}$（若 Redo 与 Binlog 各自 `fsync` 一次，则减半为 **2,500 TPS**）。
- **开启 Group Commit**：每组 25 个事务共享 1 次 `fsync`，吞吐提升 **25 倍**（考虑 Flush/Sync 流水线重叠，双日志理论上限可达 **60,000+ TPS**）。实际系统受 CPU 锁竞争限制低于理论值，但量级跃迁正是组提交成为 MySQL 5.6+ 里程碑特性的原因。

</details>
