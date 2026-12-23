---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 6
series_title: 数据库
tags: [数据库, MVCC, 隔离级别, ReadView]
title: 数据库 06 · MVCC 多版本并发控制与隔离级别
summary: 用交错时间线图解剖脏读、不可重复读、幻读与写偏斜，推导 InnoDB 隐藏列版本链与 ReadView 四字段可见性算法，辨析 RC/RR 时机差异并对比 PostgreSQL VACUUM。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 准确区分脏读、不可重复读、幻读、更新丢失与写偏斜五类并发异常，并对照 ANSI SQL-92 隔离级别矩阵与各引擎真实行为；
- 默写出 InnoDB 聚簇索引隐藏列（`DB_TRX_ID`、`DB_ROLL_PTR`）与 Undo Log 版本链结构；
- 精确写出 ReadView 四个字段（`m_ids`、`min_trx_id`、`max_trx_id`、`creator_trx_id`）及 4 条可见性判定分支；
- 手推 RC 与 RR 两种隔离级别下的多事务读取结果，并解释著名的“RR 事务内 `UPDATE` 后突然读到他人已提交数据”现象；
- 对比 InnoDB（独立 Undo 版本链）与 PostgreSQL（堆表多版本 + `xmin`/`xmax` + `VACUUM`）的架构取舍。

前置知识：已理解《数据库 02》聚簇索引记录隐藏列和《数据库 05》Undo Log 与事务提交机制。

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

## InnoDB MVCC 核心结构：隐藏列与 Undo 版本链

如果只靠锁解决并发，“读阻塞写、写阻塞读”性能会非常糟糕。**MVCC（Multi-Version Concurrency Control，多版本并发控制）**的思想堪称优雅：**给每行数据保留历史版本快照，让普通 `SELECT`（快照读）直接读历史上某个对它可见的版本，无需加任何锁！**

InnoDB 每条聚簇索引记录背后都藏着两列（已在《数据库 02》见过）：

- **`DB_TRX_ID`（6 B）**：最后一次插入或更新该行的事务 ID（全局单调递增）。
- **`DB_ROLL_PTR`（7 B）**：回滚指针，指向 **Undo Log** 中该行修改前的上一个版本记录；上一个版本又指向更早版本，由此串成一条**单向链表——版本链（Version Chain）**。表头永远是最新的物理记录，越往后越古老。

## ReadView 四字段与可见性判定算法

有了版本链，核心问题只剩一个：**当事务 $T$ 发起一条普通 `SELECT` 时，沿着版本链从头往尾走，哪一个版本对它“可见”？**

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

### `DELETE` 与 `INSERT` 在版本链与 `purge` 中的细节

很多初学者误以为 `DELETE` 会立刻从 B+ 树抹掉行记录。事实上在 MVCC 下，执行 `DELETE` 只是在记录头设置 `delete_mask = 1` 并写入一条 `TRX_UNDO_DEL_MARK_REC` 日志，将 `DB_TRX_ID` 设为当前事务 ID。如果某个更早开启的事务顺着 ReadView 看到该行时认为删除事务尚未提交，它依然会忽略 `delete_mask` 正常返回旧行。直到全局最老的活跃 ReadView 水位超过删除事务 ID（记作 `trx_id < purge_view.min_trx_id`），后台 `purge` 线程才会真正将其从 B+ 树中物理摘除并归还垃圾链表！

此外，理解 **`DB_TRX_ID` 的 48 位空间**与 **`DB_ROLL_PTR` 的 56 位物理指针**也很关键：`DB_ROLL_PTR` 包含 `1 bit is_insert`（区分是否来自插入 Undo）、`7 bit rseg_id`（定位 128 个回滚段之一）、`32 bit page_no` 与 `16 bit offset`（精准寻址 Undo 页内偏移），于是沿版本链回溯只需 $O(1)$ 定位下一个 Undo 节点。

> [!WARNING]
> **二级索引上如何执行 MVCC？** 二级索引叶子页**并没有** `DB_TRX_ID` 和 `DB_ROLL_PTR`！它只在页头存了一个 `PAGE_MAX_TRX_ID`（本页最近一次修改的最大事务 ID）。如果查询的 `ReadView.min_trx_id > PAGE_MAX_TRX_ID`，说明整页所有记录肯定都在快照之前提交，直接覆盖索引返回；否则**即使原本满足覆盖索引，也必须回表到聚簇索引**沿着版本链核验可见性！

## 架构对比：InnoDB vs PostgreSQL MVCC

同叫 MVCC，MySQL InnoDB 与 PostgreSQL 却走了截然不同的存储路线：

| 对比维度 | MySQL InnoDB | PostgreSQL |
| :--- | :--- | :--- |
| 旧版本存放位置 | 独立 **Undo Log** 表空间（聚簇页原地更新） | 直接留在**堆表（Heap）**中（新插一行元组） |
| 元组头事务标识 | `DB_TRX_ID` + `DB_ROLL_PTR`（13B） | `xmin`（创建事务）+ `xmax`（删除/更新事务） |
| 优点 | 表文件紧凑，回滚/读最新行极快 | 无需长链回溯 Undo，事务回滚瞬时 $O(1)$ |
| 代价与痛点 | 长事务拖慢 `purge` 导致 Undo 膨胀 | **写放大与死元组膨胀**：每次 `UPDATE` 写整行新元组且可能连带更新所有二级索引 |
| 清理机制 | 后台 `purge` 线程 | **`VACUUM` / `autovacuum`** 回收死元组并冻结老 XID |

### PostgreSQL 的两大核心机制：HOT 优化与 32 位 XID 回卷数学

为了缓解堆表多版本更新导致“改 1 列却被迫连带修改 5 棵二级索引指向新 `ctid` 物理地址”的写放大（Uber 著名的 2016 年从 PG 迁回 MySQL 博文就曾剖析此痛点），PostgreSQL 8.3 引入了 **HOT（Heap-Only Tuple，仅堆内元组）**优化：只要满足 ① **更新后的新元组没有修改任何索引列**，且 ② **当前 8KB 堆页内还有足够空闲空间放下新元组**，PostgreSQL 就在同一个页内串联旧元组到新元组的 `t_ctid` 链，**完全不需要修改任何二级索引！**（二级索引仍指向旧槽位，查到后在同页内顺着 HOT 链多跳一步即可拿到最新版本。）

另一个极具系统美感的问题是 **Transaction ID Wraparound（事务 ID 回卷）**。PostgreSQL 的 `xmin`/`xmax` 是 **32 位无符号整数**，取值空间为 $[0, 2^{32}-1]$（约 $42.9$ 亿）。如果采用普通数值比较，计数器归零回绕后“未来新事务”看起来会比老数据还小，导致整张表瞬间逻辑消失！PG 把 32 位整数空间看作一个**模 $2^{32}$ 的圆环**：对于任意事务 ID $x$，以它为起点，**逆时针半圈（过去 $2^{31} \approx 21.4$ 亿个 ID）视为“过去可见”**，**顺时针半圈（未来 $2^{31}$ 个 ID）视为“未来不可见”**，数学判断式等价于带符号 32 位差值：

$$
x \prec y \iff (y - x) \bmod 2^{32} \in [1,\ 2^{31} - 1]
$$

因此，任何一行老数据的年龄 `age(xmin)` 绝不能逼近 $2^{31}$（约 20 亿）。后台 `autovacuum` 必须定期扫描并把足够老的元组 `xmin` 替换为特殊常量 **`FrozenTransactionId`（恒为 2）**——这个永久标记比圆环上任何普通事务都老，从而让数据永生！一旦某些僵尸长事务或忘记清理的逻辑复制槽阻止了 `VACUUM` 推进 `relfrozenxid`，PostgreSQL 在距离回卷仅剩 100 万~300 万个 XID 时会强制进入**单用户保护模式拒绝全部写入**，避免历史数据被静默蒸发。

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

短短 35 行代码，将 MVCC 读视图、RC 与 RR 行为差异，以及“为什么 RR 下自己更新后能看到他人提交的修改”全部还原得一目了然！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| RR 下 `SELECT` 看不到订单，但紧接着 `UPDATE` 竟然影响了 1 行并能查出来了 | 快照读复用旧 ReadView，而 `UPDATE` 是当前读改写了行上的 `DB_TRX_ID` 为自己 | 需强一致读取并修改时，直接用 `SELECT ... FOR UPDATE` 或原子条件更新 `WHERE status = ...` |
| 扣款逻辑先 `SELECT balance` 查余额再 `UPDATE balance = new_val` 并发超扣 | 普通 `SELECT` 是快照读，不加锁且存在丢失更新与写偏斜 | 改用原子 SQL `UPDATE acct SET bal = bal - 100 WHERE id = ? AND bal >= 100` 校验影响行数，或悲观锁 `FOR UPDATE` |
| 大型后台批量报表查询拖垮线上 InnoDB 性能 | 报表长事务一直持有一个极老的 ReadView，Undo 版本链越来越长、所有并发点查被迫沿长链遍历 | 报表迁往只读分析从库；线上务必严控事务生命周期，隔离级别视业务可评估 `RC` 缩短快照寿命 |
| PostgreSQL 突发拒写并报警 `database must be vacuumed` | 32 位 `xmin` 事务 ID 接近 20 亿回卷阈值，`autovacuum` 跟不上写入速度 | 检查长事务/失效复制槽是否阻塞 `VACUUM`，调优 `autovacuum_vacuum_cost_limit` |

## 本章小结

MVCC 用“多版本 + 无锁 ReadView”实现了极具威力的**读写不互斥**。InnoDB 借助聚簇索引 `DB_TRX_ID`、`DB_ROLL_PTR` 与 Undo 版本链保存历史，用 `m_ids`、`min_trx_id`、`max_trx_id`、`creator_trx_id` 四个字段的 4 条判定规则在毫秒内确定可见版本；RC 与 RR 唯一的核心差别就是每句新建视图还是首次新建后复用。与 PostgreSQL 的堆表 `xmin`/`xmax` + `VACUUM` 方案相比，二者分别选择了“读最新快 / 控 Undo”与“回滚快 / 控膨胀”的不同工程权衡。

但请始终记住：**MVCC 只解决了“普通快照读”不加锁的问题！当两个事务同时修改同一行，或执行 `SELECT ... FOR UPDATE` 当前读时，它们必须真刀真枪地靠锁排队列。** 下一章我们彻底拆解 InnoDB 共享/排他/意向锁兼容矩阵、Record/Gap/Next-Key 精确加锁范围手推，以及死锁环检测与日志精读。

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
2. **引入共享父行 / 互斥锁行（Materializing Conflicts）**：例如在班次表 `shift(shift_id, active_cnt)` 中先 `UPDATE shift SET active_cnt = active_cnt - 1 WHERE shift_id = ? AND active_cnt >= 2`，把跨多行的隐式约束显式收敛到单行排他锁上。
3. **PostgreSQL 下切至 `SERIALIZABLE`（SSI）**：内核自动检测读写依赖环（rw-antidependency），提交时直接令其中一方报 `40001 serialization_failure` 供应用层重试。

</details>
