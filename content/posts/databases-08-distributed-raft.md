---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 8
series_title: 数据库
tags: [数据库, 分布式, 一致性哈希, Raft, CAP]
title: 数据库 08 · 分布式数据库、复制、分片与 Raft 共识
summary: 全景拆解主从复制与半同步、分库分表与一致性哈希虚拟节点、Snowflake ID 位域、CAP/PACELC 定理、分布式事务方案，以及 Raft 选举/日志复制/脑裂防御原理与实验。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 对比异步、全同步与半同步（`AFTER_SYNC` vs `AFTER_COMMIT`）主从复制，给出主从延迟下读写分离的三种一致性工程策略；
- 推导出普通取模分片与一致性哈希扩容时的键迁移率公式，解释虚拟节点如何消除数据倾斜；
- 默画出 64 位 Snowflake 雪花算法精确位域，算出可用年限、并发上限与时钟回拨应对方法；
- 用 CAP 与 PACELC 定理精准分析 CP / AP 系统在分区期与正常期的取舍，横向对比 2PC / 3PC / TCC / SAGA / 本地消息表五种分布式事务；
- 讲清 Raft 三角色状态转换、随机超时选举、日志新旧比较规则及**脑裂防御机制**，并复现一致性哈希与 Raft 心跳选主仿真。

前置知识：已掌握《数据库 05》MySQL Redo/Binlog 内部二阶段提交与日志持久性概念。

## 主从复制与延迟读写分离

单机数据库面临三道物理天花板：**单点故障**、**读吞吐瓶颈**与**磁盘容量上限**。第一道解法是**主从复制（Replication）**：主库将修改写入 Binlog（推荐 **`ROW` 格式**记录精确行前后镜像，规避 `NOW()`/`UUID()` 非确定性函数导致的从库漂移，配合 **GTID** 全局事务 ID 简化故障切换），从库 IO 线程拉取写入 Relay Log，SQL 线程异步重放。

| 复制模式 | 主库 `COMMIT` 返回时机 | 主库宕机丢数据风险 | 写延迟与可用性 |
| :--- | :--- | :--- | :--- |
| 异步复制（Async） | 主库本地落盘即返回 | **可能丢数据** | 最低延迟、最高可用 |
| 全同步复制（Sync） | 等待**全部**从库确认 | 零丢失 | 极差（任一从库挂即阻塞） |
| **半同步（Semi-Sync）** | 至少 **1 个**从库收到 Relay Log | 极低（默认 `AFTER_SYNC`） | 折中（超时自动降级异步） |

> [!NOTE]
> MySQL 5.7+ 半同步推荐 **`rpl_semi_sync_master_wait_point = AFTER_SYNC`**（无损复制）：在 Binlog 刷盘且**收到至少一个从库 ACK 后**，主库才执行存储引擎 `COMMIT` 并对客户端可见！旧的 `AFTER_COMMIT` 会先让主库客户端读到未同步数据，一旦主库随即宕机，新主库就缺少该笔已“成功”的交易（幽灵提交）。

**主从延迟下读写分离的三大解法**：
1. **读自己写（Read-Your-Writes）**：用户下单后 3 秒内，将该用户的关键查询路由至主库（或在 Cookie/Redis 记录写入时间戳/GTID，从库尚未追上 `gtid_executed` 就回退主库）。
2. **强制主库读**：余额、扣款确认、状态机流转等强一致读直接走主库（或加提示 `/* force_master */`）。
3. **并行回放**：开启 MySQL 8.0 `replica_parallel_type = LOGICAL_CLOCK`（基于 `WRITESET` 依赖跟踪并行回放），将从库延迟压至毫秒级。

**Binlog 三种格式与 GTID 的工程演进**：
- **`STATEMENT`**：记录原始 SQL 文本，日志极小，但遇到 `NOW()`、`RAND()`、`LIMIT` 无 `ORDER BY` 等非确定性语句极易导致主从数据静默漂移；
- **`ROW`（生产强制推荐）**：记录每一行修改前后的精确列镜像，彻底杜绝非确定性漂移并天然支持基于 `WRITESET` 的细粒度并行回放与数据误删闪回（`binlog2sql`），代价是批量 `UPDATE 10万行` 时日志体积骤增；
- **`MIXED`**：折中模式，常规用 `STATEMENT`，遇不确定函数切 `ROW`（但仍不利于精确闪回）。
- **GTID（Global Transaction Identifier）**：格式为 `server_uuid:transaction_id`（例如 `3e11fa47-71ca-11e1:1-42`）。主库故障宕机后，运维无需再人工肉眼核对旧主库 `mysql-bin.000018` 文件偏移量 `pos=45891`，从库直接凭 `gtid_executed` 自动向新主库拉取缺失的事务集合。

## 分库分表、一致性哈希与 Snowflake ID

当单表超过千万~数亿行或单机写入打满 CPU/IO 时，需要**水平分片（Sharding）**把数据拆到 $n$ 个节点。

- **Range 范围分片**（如按月份或 ID 段）：区间查询友好，但极易产生**写入热点**（所有新订单都砸向最新一个月分片）。
- **普通取模分片** `hash(key) % n`：负载均匀，但扩容致命！当从 $n$ 台增至 $n + 1$ 台时，同一整数同时满足 $x \bmod n = x \bmod (n + 1)$ 的概率仅 $\frac{1}{n(n+1)}$（忽略极小锚点，约 $1/n$），**需要迁移的数据比例高达 $\approx \frac{n}{n+1}$**！（例如 3 台扩到 4 台，**75%** 的数据全部搬迁，集群瞬间被复制风暴打瘫！）
- **一致性哈希（Consistent Hashing）**：将哈希值空间首尾相连成 $[0, 2^{32}-1]$ 的**哈希环**，节点与数据键均映射到环上，**每个键顺时针落到遇到的第一个节点**。新增 1 台节点时，只需迁移环上落在它与逆时针前驱之间那一段数据，平均迁移率骤降至 **$\frac{1}{n+1}$**（3 台扩到 4 台理论上仅搬迁 **25%**）！

```svg
<!-- caption: 图 8-1：带虚拟节点的一致性哈希环顺时针路由与扩容局部迁移示意图 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-8-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)"/>

  <!-- 左侧：哈希环 -->
  <circle cx="215" cy="142" r="94" fill="none" stroke="var(--svg-border)" stroke-width="4"/>
  <!-- 顺时针箭头弧 -->
  <path d="M 215 36 A 106 106 0 0 1 286 64" fill="none" stroke="var(--svg-accent)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#arr-8-1)"/>
  <text x="275" y="34" font-size="10" fill="var(--svg-accent)">顺时针查找</text>

  <!-- 3 个原节点 + 虚拟节点示意（圆心 215,142, r=94） -->
  <!-- db-1#0: -90deg (215, 48) -->
  <circle cx="215" cy="48" r="10" fill="var(--svg-accent)"/>
  <text x="215" y="29" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">db-1#0</text>
  <!-- db-2#0: 30deg (296, 189) -->
  <circle cx="296" cy="189" r="10" fill="var(--svg-teal)"/>
  <text x="330" y="193" font-size="10.5" font-weight="700" fill="var(--svg-teal)">db-2#0</text>
  <!-- db-3#0: 150deg (134, 189) -->
  <circle cx="134" cy="189" r="10" fill="var(--svg-amber)"/>
  <text x="98" y="193" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-amber)">db-3#0</text>
  <!-- 虚拟节点小圆点 -->
  <circle cx="309" cy="142" r="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="322" y="146" font-size="9.5" fill="var(--svg-muted)">db-1#1</text>
  <circle cx="215" cy="236" r="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="215" y="256" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">db-3#1</text>
  <circle cx="121" cy="142" r="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="108" y="146" text-anchor="end" font-size="9.5" fill="var(--svg-muted)">db-2#1</text>

  <!-- 新增节点 db-4#0 落在 db-1#0 与 db-1#1 之间 (-45deg: 281, 76) -->
  <path d="M 215 48 A 94 94 0 0 1 281 76" fill="none" stroke="var(--svg-green)" stroke-width="6"/>
  <circle cx="281" cy="76" r="10" fill="var(--svg-green)"/>
  <text x="315" y="75" font-size="10.5" font-weight="700" fill="var(--svg-green)">+ db-4#0</text>

  <!-- 示例键 key_u -->
  <polygon points="249,47 257,59 241,59" fill="var(--svg-rose)"/>
  <text x="255" y="78" font-size="9.5" font-weight="700" fill="var(--svg-rose)">key_u</text>

  <text x="215" y="138" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Hash 空间</text>
  <text x="215" y="155" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">[0, 2³² - 1]</text>

  <!-- 右侧说明卡片 -->
  <rect x="408" y="24" width="328" height="232" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="428" y="50" font-size="12.5" font-weight="700" fill="var(--svg-ink)">为什么必须引入“虚拟节点”？</text>
  <text x="428" y="76" font-size="11" fill="var(--svg-muted)">• 若只有 3 个物理节点直接上环，哈希位置可能</text>
  <text x="428" y="94" font-size="11" fill="var(--svg-muted)">  严重聚团，导致某台扛 60% 流量（数据倾斜）。</text>
  <text x="428" y="118" font-size="11" fill="var(--svg-ink)">• 解法：每个物理节点复制 K=100~200 个虚拟</text>
  <text x="428" y="136" font-size="11" fill="var(--svg-ink)">  节点（如 md5("db-1#0")..md5("db-1#99")），</text>
  <text x="428" y="154" font-size="11" fill="var(--svg-ink)">  大数定律把环切碎并交错均匀分摊。</text>

  <rect x="428" y="172" width="288" height="68" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="572" y="194" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">扩容迁移率（3 台 → 4 台）定量对比</text>
  <text x="572" y="213" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">普通取模 % n : n/(n+1) ≈ 75.00%</text>
  <text x="572" y="230" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-green)">一致性哈希   : 1/(n+1) ≈ 25.00%（仅绿弧!）</text>
</svg>
```

### 分布式主键：Snowflake（雪花算法）64 位位域

分库分表后各库自增 ID 会冲突，而 UUIDv4 又会摧毁第 3 章的 B+ 树填充率。**Snowflake** 在 64 位有符号整数（`BIGINT`）内生成**全局唯一且趋势递增**的 ID：

```text
+---+-------------------------------------------+------------+--------------+
| 0 |         41 bit 相对毫秒时间戳              | 10 bit 机器 | 12 bit 序列号 |
+---+-------------------------------------------+------------+--------------+
 63  62                                       22 21        12 11           0
```

- **1 bit 符号位**：恒为 `0`，确保生成 ID 始终为正整数；
- **41 bit 时间戳差值**：`current_ms - epoch`，可用时长 $2^{41}\text{ ms} \approx 2.199 \times 10^{12}\text{ ms} \approx \mathbf{69.68\text{ 年}}$（按每年 365.25 天计）；
- **10 bit 工作节点 ID**：支持 $2^{10} = \mathbf{1024}$ 台节点（常拆为 `5 bit 机房 + 5 bit 机器`）；
- **12 bit 同毫秒序列号**：单节点每毫秒可产 $2^{12} = \mathbf{4096}$ 个 ID（理论单机 **409.6 万 ID/s**）。
- **致命坑：时钟回拨（NTP 校时倒退）**！回拨 $< 5\text{ ms}$ 时可自旋等待追平；回拨较大时应抛错拒绝发号并告警，或预留备用 `worker_id` 切换。

## CAP、PACELC 定理与分布式事务全景

**CAP 定理**（Brewer / Gilbert & Lynch 证明）：一个分布式数据系统无法同时保证 **C（Consistency，强一致性/线性一致性）**、**A（Availability，每个非故障节点都必须给出非错误响应）** 与 **P（Partition Tolerance，网络分区容忍性）**。在跨机房真实网络里，丢包与断链（P）必然发生，因此**不是平时三选二，而是在“发生分区 P 时”只能在 CP 与 AP 之间二选一**！

**PACELC 定理**把正常情况也补齐了：**If Partition → choose A or C; Else → choose Latency or Consistency**（即使没有网络分区，要强一致就必须跨节点同步复制付出延迟 L；要极低延迟就必须接受异步弱一致）。

跨分片修改多条数据时，五种经典分布式事务方案各有适用边界：

| 方案 | 核心机制 | 优点 | 缺陷 / 适用场景 |
| :--- | :--- | :--- | :--- |
| **2PC（两阶段提交）** | Prepare 预锁资源 → Commit/Rollback | 协议简单、强一致（XA） | **同步阻塞**、协调者单点故障导致参与者在锁住状态下永久悬停 |
| **3PC（三阶段提交）** | 拆为 CanCommit / PreCommit / DoCommit + 超时 | 降低阻塞窗口 | 依然**无法在网络分区下完全防止脑裂不一致**，工程极少直接用 |
| **TCC（Try-Confirm-Cancel）** | 业务层预留冻结 → 确认扣减 / 取消释放 | 高性能无 DB 长锁 | 业务侵入强、须防空回滚/幂等/悬挂；适合金融核心扣款 |
| **SAGA** | 拆为长事务链 $T_1 \dots T_n$，失败逆序触发补偿 $C_k$ | 天然适合跨微服务长流程 | 无隔离性（需业务防脏读）；适合机票+酒店+保险预订 |
| **本地消息表 / 事务消息** | 业务写与消息写绑定本地事务，异步投递消费幂等 | 解耦、高可用、吞吐极高 | **最终一致性**（毫秒~秒级延迟）；电商下单发券最常用 |

**本地消息表落地最小闭环**：以“创建订单并异步扣减积分/发优惠券”为例，无需引入笨重的 XA 全局锁，只需在订单库同库建一张 `outbox_event` 表：

```sql
-- 与 INSERT INTO orders (...) 在同一个本地 InnoDB 事务内原子提交！
CREATE TABLE outbox_event (
    event_id     BIGINT PRIMARY KEY,          -- 全局唯一 Snowflake ID（兼消费端幂等键）
    biz_type     VARCHAR(32) NOT NULL,
    payload      JSON NOT NULL,
    status       TINYINT NOT NULL DEFAULT 0,  -- 0=待投递, 1=已确认
    retry_count  INT NOT NULL DEFAULT 0,
    created_at   DATETIME NOT NULL
);
```

后台投递器轮询 `status = 0` 的事件发送给 Kafka/RocketMQ，成功后置 `1`；下游积分服务维护一张去重表 `processed_event(event_id PRIMARY KEY)`，利用本地事务同时执行“扣积分 + 插入 `event_id`”，即便消息在网络抖动下被重复投递 10 次，最终业务效果依然严格 **Exactly-Once（精确一次语义）**！这就是著名的 **Transactional Outbox 模式**。

## Raft 共识算法：选主、复制与脑裂防御

无论是 TiKV、CockroachDB、etcd 还是 Consul，现代强一致分布式存储的心脏几乎都是 **Raft**（Ongaro & Ousterhout, 2014），它将极难理解的 Paxos 拆解为三个正交子问题：**领导选举、日志复制与安全性**。

```svg
<!-- caption: 图 8-2：Raft 三角色状态机转换与任期（Term）脑裂防御机制 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-8-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-8-2-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-8-2-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>

  <!-- 三个角色节点 -->
  <rect x="64" y="88" width="150" height="72" rx="10" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="139" y="118" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-accent)">Follower</text>
  <text x="139" y="138" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">被动接收心跳与日志</text>

  <rect x="305" y="88" width="150" height="72" rx="10" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="2"/>
  <text x="380" y="118" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-amber)">Candidate</text>
  <text x="380" y="138" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">term++ 并请求投票</text>

  <rect x="546" y="88" width="150" height="72" rx="10" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="621" y="118" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-green)">Leader</text>
  <text x="621" y="138" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">处理写请求并发送心跳</text>

  <!-- 启动 -->
  <line x1="20" y1="124" x2="60" y2="124" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-8-2)"/>
  <text x="38" y="113" text-anchor="middle" font-size="10" fill="var(--svg-muted)">启动</text>

  <!-- Follower -> Candidate -->
  <line x1="214" y1="112" x2="301" y2="112" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr-8-2)"/>
  <text x="258" y="90" text-anchor="middle" font-size="10" fill="var(--svg-ink)">选举超时未收心跳</text>
  <text x="258" y="103" text-anchor="middle" font-size="9" fill="var(--svg-muted)">(150~300ms 随机)</text>

  <!-- Candidate -> Follower -->
  <line x1="305" y1="140" x2="218" y2="140" stroke="var(--svg-rose)" stroke-width="1.6" marker-end="url(#arr-8-2-r)"/>
  <text x="260" y="158" text-anchor="middle" font-size="9.5" fill="var(--svg-rose)">发现新 Leader / 更高 Term</text>

  <!-- Candidate 自环 (选票瓜分重选) -->
  <path d="M 355 88 C 355 44, 405 44, 405 84" fill="none" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arr-8-2)"/>
  <text x="380" y="42" text-anchor="middle" font-size="9.5" fill="var(--svg-amber)">平票 Split Vote 超时重选</text>

  <!-- Candidate -> Leader -->
  <line x1="455" y1="124" x2="542" y2="124" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr-8-2-g)"/>
  <text x="498" y="106" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">获多数派选票</text>
  <text x="498" y="118" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">≥ ⌊N/2⌋ + 1</text>

  <!-- Leader -> Follower -->
  <path d="M 621 160 C 621 214, 139 214, 139 164" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr-8-2-r)"/>
  <text x="380" y="218" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-rose)">收到任意更高 Term 的 RPC（网络分区恢复后旧 Leader 立即退位，彻底消除脑裂！）</text>
</svg>
```

Raft 安全性（绝不丢失已提交数据、状态机绝对一致）依赖三条精密推导：

1. **选举安全性（Election Safety）**：逻辑时钟被切分为单调递增的 **Term（任期）**。每个节点在同一 Term 内**至多投出 1 票**，当选必须拿到严格多数派 $Q = \lfloor N/2 \rfloor + 1$ 票。由抽屉原理，任意两个多数派集合必有至少 1 个公共节点，因此**每个 Term 至多诞生 1 个 Leader**！为避免多个 Follower 同时超时的选票瓜分（Split Vote），选举超时在 $150\sim 300\text{ ms}$ 内随机抖动。
2. **选举限制（Log Up-to-Date Restriction）**：Candidate 发起 `RequestVote` 时必须携带自己最后一条日志的 `(lastLogTerm, lastLogIndex)`。投票者只投票给**日志至少与自己一样新**的候选人（先比 `lastLogTerm` 更大者新；同 Term 比 `lastLogIndex` 更大者新）。这确保**任何新当选的 Leader 必定已经拥有全部历史已提交日志**。
3. **日志复制与提交铁律**：Leader 用 `AppendEntries` 将日志推进到多数派节点（维护 `nextIndex[]` 与 `matchIndex[]`），一旦超过半数复制成功即可推进 `commitIndex`。**极易被忽略的经典论文陷阱**：新 Leader **绝不能仅凭“复制给了多数派”就直接提交上一个旧 Term 遗留的日志条目**，而必须先提交一条**当前 Term 的日志**，再由 Log Matching 性质间接锁定并提交之前所有旧 Term 日志！（否则在复杂连续宕机切换下旧条目仍可能被后续 Leader 覆写。）

### Raft 如何实现高性能线性一致读（ReadIndex / LeaseRead）？

初学 Raft 常有一个困惑：**如果客户发来一条只读 `GET` 请求，直接读 Leader 本地状态机行不行？** 答案是**不行！** 在网络分区刚发生、旧 Leader 尚未意识到新 Leader 已诞生的几百毫秒窗口里，旧 Leader 返回的本地数据可能是**陈旧脏读**，违背线性一致性（Linearizability）。最朴素的修法是把读请求也当成空日志走一轮 Raft 共识，但磁盘写日志开销巨大；现代系统（etcd、TiKV）普遍采用两项优化：
- **`ReadIndex`**：Leader 记录当前 `commitIndex` 作为 `readIndex`，向多数派广播一轮**轻量级无落盘心跳**确认自己仍是合法 Leader，收到多数派 ACK 后只要本地 `lastApplied >= readIndex` 就立刻返回数据（零磁盘 WAL 写入！）。
- **`LeaseRead`（租约读）**：更进一步，依赖严格时钟漂移上界 $\epsilon$，Leader 在选举租约有效期 $T_{\text{lease}} < T_{\text{election\_min}} / (1 + \epsilon)$ 内断言不会诞生其他新 Leader，从而**连心跳 RTT 都省去**，实现本地微秒级强一致读！

此外，实际生产系统（如 CockroachDB / TiDB / OceanBase）往往结合 **Multi-Raft** 架构：不是让全集群共用唯一一个 Raft 组（那会导致 Leader 单机打满），而是把全表数据按主键范围切成成千上万个 `64~96 MB` 的 **Region/Range**，每个 Region 独立组成一个 3~5 副本 Raft 组，将 Leader 均匀打散到所有物理节点上，同时实现了**水平分片扩展 + 自动副本自愈 + 跨分片强一致事务（如 Percolator 2PC + Raft 持久协调）**！

## 完整可运行代码：一致性哈希验证 + Raft 脑裂退位仿真

下面的纯 Python 脚本包含两部分独立实验：（1）使用 `hashlib.md5` 构建带 100 个虚拟节点的一致性哈希环，对比 3 台扩 4 台时 10,000 个键的真实迁移率；（2）模拟 5 节点 Raft 集群经历正常选主 → 网络分区隔离（`{N1,N2}` vs `{N3,N4,N5}`）→ 多数派新 Leader 诞生 → 分区恢复旧 Leader 自动退位的全过程。

```python
import bisect
import hashlib
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple


def md5_u32(text: str) -> int:
    return int(hashlib.md5(text.encode("utf-8")).hexdigest()[:8], 16)


class ConsistentHashRing:
    def __init__(self, nodes: List[str], vnodes: int = 100):
        self.vnodes = vnodes
        self.ring: List[Tuple[int, str]] = []
        for n in nodes:
            self.add_node(n)

    def add_node(self, node: str) -> None:
        for i in range(self.vnodes):
            self.ring.append((md5_u32(f"{node}#{i}"), node))
        self.ring.sort(key=lambda x: (x[0], x[1]))

    def get_node(self, key: str) -> str:
        h = md5_u32(key)
        idx = bisect.bisect_left(self.ring, (h, ""))
        if idx == len(self.ring):
            idx = 0
        return self.ring[idx][1]


def experiment_consistent_hash() -> None:
    print("=== 实验 1：一致性哈希虚拟节点与扩容迁移率 (10,000 键) ===")
    keys = [f"user:{i}" for i in range(10_000)]
    ring3 = ConsistentHashRing(["db-1", "db-2", "db-3"], vnodes=100)
    before = [ring3.get_node(k) for k in keys]
    counts: Dict[str, int] = {}
    for n in before:
        counts[n] = counts.get(n, 0) + 1

    ring4 = ConsistentHashRing(["db-1", "db-2", "db-3", "db-4"], vnodes=100)
    after = [ring4.get_node(k) for k in keys]
    moved_ch = sum(1 for a, b in zip(before, after) if a != b)
    moved_mod = sum(1 for i in range(10_000) if (i % 3) != (i % 4))
    print(f"3 节点负载分布: {counts}")
    print(f"一致性哈希扩容迁移: {moved_ch} ({moved_ch / 100:.2f}%)")
    print(f"普通取模  扩容迁移: {moved_mod} ({moved_mod / 100:.2f}%)\n")


@dataclass
class RaftNode:
    node_id: str
    timeout: int
    state: str = "Follower"
    term: int = 0
    voted_for: Optional[str] = None
    timer: int = 0
    leader: Optional[str] = None


def experiment_raft() -> None:
    print("=== 实验 2：5 节点 Raft 选举、网络分区与 Term 脑裂防御 ===")
    nodes = [
        RaftNode("N1", 3),
        RaftNode("N2", 6),
        RaftNode("N3", 5),
        RaftNode("N4", 9),
        RaftNode("N5", 11),
    ]

    def same_side(a: str, b: str, partitioned: bool) -> bool:
        if not partitioned:
            return True
        left = {"N1", "N2"}
        return (a in left) == (b in left)

    for t in range(1, 12):
        partitioned = 5 <= t <= 9
        if t == 5:
            print(f"t={t}: [网络分区] {{N1, N2}} 与 {{N3, N4, N5}} 失联")
        if t == 10:
            print(f"t={t}: [网络恢复] 全集群连通")

        for ld in [n for n in nodes if n.state == "Leader"]:
            acks = 1
            for p in nodes:
                if p.node_id == ld.node_id or not same_side(ld.node_id, p.node_id, partitioned):
                    continue
                if p.term > ld.term:
                    ld.term = p.term
                    ld.state = "Follower"
                    ld.voted_for = None
                    ld.timer = 0
                    print(f"t={t}: 旧 Leader {ld.node_id} 见到更高 Term={ld.term}，自动退位为 Follower")
                    acks = 0
                    break
                if p.term < ld.term:
                    p.term = ld.term
                    p.state = "Follower"
                    p.voted_for = None
                if p.state == "Follower":
                    p.timer = 0
                    p.leader = ld.node_id
                    acks += 1
            if ld.state == "Leader" and acks < 3:
                print(f"t={t}: {ld.node_id} (Term={ld.term}) 仅收到 {acks}/5 响应，无法提交新日志")

        for n in nodes:
            if n.state == "Leader":
                continue
            n.timer += 1
            if n.timer >= n.timeout:
                n.term += 1
                n.state = "Candidate"
                n.voted_for = n.node_id
                n.timer = 0
                votes = 1
                for p in nodes:
                    if p.node_id == n.node_id or not same_side(n.node_id, p.node_id, partitioned):
                        continue
                    if p.term < n.term:
                        p.term = n.term
                        p.state = "Follower"
                        p.voted_for = n.node_id
                        p.timer = 0
                        votes += 1
                if votes >= 3:
                    n.state = "Leader"
                    n.leader = n.node_id
                    print(f"t={t}: {n.node_id} 赢得多数派选票 ({votes}/5)，当选 Leader (Term={n.term})")
                else:
                    n.state = "Follower"
                    print(f"t={t}: {n.node_id} 发起选举 (Term={n.term}) 仅获 {votes}/5 票，未达 Quorum")


if __name__ == "__main__":
    experiment_consistent_hash()
    experiment_raft()
```

预期输出：

```text
=== 实验 1：一致性哈希虚拟节点与扩容迁移率 (10,000 键) ===
3 节点负载分布: {'db-1': 3408, 'db-2': 2929, 'db-3': 3663}
一致性哈希扩容迁移: 2065 (20.65%)
普通取模  扩容迁移: 7498 (74.98%)

=== 实验 2：5 节点 Raft 选举、网络分区与 Term 脑裂防御 ===
t=3: N1 赢得多数派选票 (5/5)，当选 Leader (Term=1)
t=5: [网络分区] {N1, N2} 与 {N3, N4, N5} 失联
t=5: N1 (Term=1) 仅收到 2/5 响应，无法提交新日志
t=6: N1 (Term=1) 仅收到 2/5 响应，无法提交新日志
t=7: N1 (Term=1) 仅收到 2/5 响应，无法提交新日志
t=8: N1 (Term=1) 仅收到 2/5 响应，无法提交新日志
t=8: N3 赢得多数派选票 (3/5)，当选 Leader (Term=2)
t=9: N1 (Term=1) 仅收到 2/5 响应，无法提交新日志
t=10: [网络恢复] 全集群连通
t=10: 旧 Leader N1 见到更高 Term=2，自动退位为 Follower
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 读写分离下用户“刚下单却在列表里查不到订单” | 主从异步复制存在毫秒~秒级延迟，读请求落在了尚未回放完的从库 | 关键写后读路由主库、使用 Redis 短时标记或校验 GTID 位点追平 |
| 一致性哈希节点仅 3~5 台时某库磁盘打满其余很空 | 未配置足够虚拟节点，哈希分布方差极大 | 每物理节点挂载 100~200 个虚拟节点，必要时按机器规格分配不等权重 |
| Snowflake 发号器在容器 NTP 校时后抛出重复主键冲突 | 物理机/虚拟机时钟回拨，导致时间戳退回历史区间 | 禁止大步长跳跃式 NTP 调整（改用 `chrony` slew 慢调），代码层加回拨等待/告警 |
| 部署了 4 节点（偶数）Raft 集群却发现容错能力跟 3 节点一样 | 3 节点 Quorum=2（容错 1 挂）；4 节点 Quorum=3（依然只容错 1 挂！） | Raft/ZK 集群永远部署**奇数节点**（3 或 5 节点；5 节点可容错 2 台同时故障） |
| 跨分片查询 `ORDER BY create_time LIMIT 100000, 10` 内存爆掉 | 中间件必须在每个分片各自捞回 `100010` 行再在内存中归并排序 | 业务设计坚持带 `sharding_key` 精准路由，或同步至 Elasticsearch/ClickHouse 承接全局分析 |

## 本章小结

本章完成了从单机到分布式数据库的跃迁：主从复制通过 `ROW` Binlog、GTID 与 `AFTER_SYNC` 半同步兼顾读扩展与高可用；水平分片借助带虚拟节点的一致性哈希将扩容迁移率从 $n/(n+1)$ 压至 $1/(n+1)$，并用 64 位 Snowflake 解决全局趋势递增发号。面对跨节点一致性，CAP/PACELC 指明了物理边界，2PC/TCC/SAGA/本地消息表覆盖了强一致与最终一致全光谱；而 Raft 以 Term 任期、随机超时选举、日志新旧限制与多数派提交，构建起不惧网络分区脑裂的工业级强一致共识基石。

回顾整个《数据库》系列 8 章，我们一路打通了**逻辑抽象（关系代数/范式/SQL）→ 物理存储（页布局/行格式/Buffer Pool）→ 加速引擎（B+ 树/优化器/EXPLAIN）→ 并发可靠性（WAL/ARIES/MVCC/锁）→ 分布式架构（复制/分片/共识）**的全栈闭环。下次遇到慢 SQL、死锁报警或分片架构评审时，愿你都能直抵最底层的字节、页与时钟，从容破局。

## 动手练习与思考题

1. **Snowflake 位域改造**：某全球 IoT 平台希望使用 64 位 Snowflake ID，要求每秒支持单节点写入高达 `800 万`条消息，但最多只需接入 `64` 台采集节点。请问应该如何重新划分 `[时间戳 | 机器位 | 序列号]` 位域？改造后的时间跨度还剩多少年？

<details>
<summary>参考答案与解题思路</summary>

1. 最多 64 台节点 → 机器位仅需 $\log_2 64 = \mathbf{6\text{ bit}}$（相比标准 10 bit 省出 4 bit）。
2. 每秒 800 万条 = 每毫秒 8,000 条 → 12 bit（4096/ms）不够，需要 $\mathbf{13\text{ bit}}$（单机每毫秒 `8192` 条 = **819.2 万/s**）。
3. 剩余时间戳位：$63 - 6 - 13 = \mathbf{44\text{ bit}}$！
4. 新时间跨度：$2^{44}\text{ ms} = 8 \times 2^{41}\text{ ms} \approx 8 \times 69.68 = \mathbf{557.4\text{ 年}}$！
   最终位域：`1 bit (0) + 44 bit 时间戳 + 6 bit 机器 ID + 13 bit 序列号`。

</details>

2. **一致性哈希迁移率数学解释**：为什么说 3 台节点扩容到 4 台时，普通取模 `x % n` 要迁移约 `75%` 的键，而不是直观以为的“只搬走 1/4（25%）的数据给新机器”？

<details>
<summary>参考答案与解题思路</summary>

直观误区在于忽略了**原有 3 台机器之间的键也在互相大洗牌**。举个具体数：`x = 4` 原先在 `4 % 3 = 1` 号机，扩容后落到 `4 % 4 = 0` 号机；`x = 5` 原先在 `2` 号机，现在跳到了 `1` 号机！取模分母改变破坏了几乎所有数的余数映射，不仅有 `25%` 迁往新节点 `3`，还有另外约 `50%` 的键在老节点 `0, 1, 2` 之间无效互相倒腾，只有满足 $x \bmod 3 = x \bmod 4$（即 $x \bmod 12 \in \{0, 1, 2\}$，占比恰好 $3/12 = \mathbf{25\%}$）的键留在原地，故总迁移率精确等于 **$1 - 25\% = \mathbf{75\%}$**。

</details>

3. **Raft 经典“幽灵提交”安全性思考**：为什么 Raft 规定“新当选的 Leader 不能直接依据多数派副本计数来提交**上一个旧 Term** 遗留的未提交日志，而必须等当前 Term 产生一条新日志被多数派复制后再顺带提交”？

<details>
<summary>参考答案与解题思路</summary>

设想 5 节点集群 S1..S5 的经典反例（Raft 原论文图 8）：
- Term 2 的 Leader `S1` 将索引 `2` 的日志（Term=2）只写到了 `S1, S2`（未达多数派）即崩溃；
- Term 3 的 Leader `S5` 在没看到索引 `2` 的情况下当选，写了索引 `2`（Term=3）在本地后立刻崩溃；
- Term 4 的 `S1` 重启后再次当选，接着把旧 Term=2 的索引 `2` 复制到了 `S3`（此时共有 `S1, S2, S3` 三节点拥有它，达多数派！）。
- **如果此时 `S1` 立刻提交 Term=2 的索引 `2`，随后 `S1` 再次崩溃**——由于 `S5` 的最后日志任期 `3 > 2`，`S5` 依然能赢得 `S2, S3, S4, S5` 的选票当选新 Leader，并**用自己的 Term=3 覆盖掉刚刚被提交的 Term=2 日志**，彻底击穿安全性！
而如果规定 `S1` 必须先在 `Term 4` 写入并复制索引 `3`（Term=4）到多数派，那么之后任何可能当选的 Leader 最后任期至少 $\ge 4$，由 Log Matching 性质它必定包含索引 `2`，旧日志才真正安全不可覆写。

</details>
