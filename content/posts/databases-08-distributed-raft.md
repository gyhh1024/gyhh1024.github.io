---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 8
series_title: 数据库
tags: [数据库, 分布式, 一致性哈希, Raft, CAP]
title: 数据库 08 · 分布式数据库、复制、分片与 Raft 共识
summary: 从主从延迟、分片迁移率到 Raft 选主与日志复制：搭建 mini-distributed-lab，跑通一致性哈希、Snowflake 回拨保护与 5 节点分区恢复；附排查命令与面试速答。
---

## 本章目标与前置知识

读完并动手做完项目后，你应当能够：

- 对比异步、全同步、半同步（`AFTER_SYNC` vs `AFTER_COMMIT`）主从复制，判断主库宕机时会不会丢已返回成功的事务；面对主从延迟，能给出读己之写、强制主库读、并行回放等工程策略。
- 算清普通取模分片与一致性哈希的扩容迁移率，解释虚拟节点如何缓解数据倾斜，并能用 10,000 个键的实验验证结论。
- 画出 64 位 Snowflake 的精确位域，按业务 QPS 与节点数反推位宽、可用年限，处理时钟回拨与 `worker_id` 冲突。
- 用 CAP / PACELC 分析 CP、AP 系统在分区期与正常期的取舍，横向对比 2PC / 3PC / TCC / SAGA / 本地消息表，能写出 outbox + 去重表的最终一致闭环。
- 讲清 Raft 的选举、日志复制、日志新旧比较、current-term 提交与脑裂防御，能读、能改、能验收一个 5 节点 Raft 仿真。
- 独立完成 `mini-distributed-lab` 项目：一致性哈希迁移率、Snowflake 唯一性、Raft 分区恢复与日志一致性三组断言全部通过；面试被问到复制、分片、分布式事务、Raft 时能画图作答。

**前置知识**：已掌握《数据库 05》MySQL Redo/Binlog 内部二阶段提交与日志持久性概念；写过基础 Python，能用命令行运行脚本；对「主从」「分片」「共识」有日常使用经验即可，不要求读过 Raft 论文。

## 程序员视角：这章用在哪

单机数据库再强，也扛不住三件事：机器挂了、写不进去了、磁盘满了。你只要在互联网公司待过，就一定遇到过这些场景：用户在列表页刚下完单，刷新却查不到（读请求落到了有延迟的从库）；运营要按用户维度查订单，DBA 说单表已经 8 亿行、必须分库分表；订单号要全局唯一且趋势递增，不能用 UUID 把 B+ 树写散；下单要同时扣库存、发优惠券、记积分，三个服务三个库，究竟用 XA 还是消息表；注册中心、配置中心、调度系统为什么都在讲「Leader」「任期」「多数派」。这些就是本章的全部内容。

技术选型上，这一章决定的是架构骨架：主从复制选 `ROW + GTID + 半同步 AFTER_SYNC` 还是异步；分片用取模、范围还是一致性哈希，选 `ShardingSphere`、`Vitess` 还是业务层路由；全局 ID 用数据库自增、号段模式、Snowflake 还是 UUIDv7；跨服务一致性用 2PC/XA、TCC、SAGA、本地消息表还是事务消息；共识组件选 etcd、Consul 还是 ZooKeeper。再往上，Kafka 的 KRaft、TiKV/TiDB、CockroachDB、OceanBase、Nacos 的持久化数据，心脏都是 Raft 或类似共识算法。面试里「主从延迟怎么解决」「为什么不用 `% n` 分片」「Snowflake 时钟回拨怎么办」「CAP 怎么选」「Raft 怎么选主/日志怎么复制/脑裂怎么防」几乎是分布式方向必考题。

学习建议：先抓住四条主线——**复制与延迟、分片与全局 ID、分布式事务选型、Raft 共识**。Raft 论文里的完整安全性证明、Percolator 2PC 的细节、Multi-Raft 的调度与负载均衡、LeaseRead 的严格时钟模型可以先跳过；等你能把本章的项目跑通、能对着输出讲清「为什么 x=4 被覆盖而 x=1,2,3,5 没丢」，再回头读论文会顺很多。

- **真实场景**：读写分离与主从延迟、分库分表与在线扩容、订单号/消息 ID 发号、跨服务扣库存发券、配置中心/注册中心/元数据存储的高可用。
- **常用技术栈**：MySQL 主从（半同步、GTID、并行复制）、ShardingSphere / Vitess / MyCat、Snowflake/号段模式、etcd / Consul / TiKV / CockroachDB、Kafka KRaft、Seata（AT/TCC/SAGA）、本地消息表/事务消息。
- **面试关联**：半同步复制、主从延迟、分库分表与一致性哈希、Snowflake、CAP/PACELC、2PC/TCC/SAGA/本地消息表、Raft 选举、日志复制、脑裂、ReadIndex/LeaseRead。
- **可以先跳过**：Raft 论文完整证明、Percolator 细节、LeaseRead 的时钟漂移模型、Multi-Raft 调度、Paxos 变种、一致性哈希的方差分析；先把选主/复制/提交/退位的主流程跑通。
- **动手产出**：`mini-distributed-lab` 项目（分片迁移率对比、Snowflake 回拨保护、5 节点 Raft 分区恢复与日志一致性验收）+ 一套复制/共识/outbox 排查命令。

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
3. **并行回放**：开启 MySQL 8.0 的并行回放（`LOGICAL_CLOCK` 模式，基于 `WRITESET` 依赖跟踪；不同版本参数名可能是 `replica_parallel_type` 或 `slave_parallel_type`），将从库延迟压至毫秒级。

**Binlog 三种格式与 GTID 的工程演进**：
- **`STATEMENT`**：记录原始 SQL 文本，日志极小，但遇到 `NOW()`、`RAND()`、`LIMIT` 无 `ORDER BY` 等非确定性语句极易导致主从数据静默漂移；
- **`ROW`（生产强制推荐）**：记录每一行修改前后的精确列镜像，彻底杜绝非确定性漂移并天然支持基于 `WRITESET` 的细粒度并行回放与数据误删闪回（`binlog2sql`），代价是批量 `UPDATE 10万行` 时日志体积骤增；
- **`MIXED`**：折中模式，常规用 `STATEMENT`，遇不确定函数切 `ROW`（但仍不利于精确闪回）。
- **GTID（Global Transaction Identifier）**：格式为 `server_uuid:transaction_id`（例如 `3e11fa47-71ca-11e1-9e33-c80aa9429562:1-42`）。主库故障宕机后，运维无需再人工肉眼核对旧主库 `mysql-bin.000018` 文件偏移量 `pos=45891`，从库直接凭 `gtid_executed` 自动向新主库拉取缺失的事务集合。

工程判断上还要补一句：**半同步不是「强一致」的银弹**。第一，它只保证「至少一个从库收到日志」，不是全部副本；第二，超时后可以降级为异步（`rpl_semi_sync_master_timeout` 可配），降级期间主库宕机照样可能丢数据；第三，`AFTER_SYNC` 保证主库不先暴露未同步事务，但故障切换时仍要选对「数据最新的从库」。需要更强一致时，应考虑组复制（MGR）或基于共识的存储（第 8 章后半的 Raft、Multi-Raft 数据库）。

## 分库分表、一致性哈希与 Snowflake ID

当单表超过千万~数亿行或单机写入打满 CPU/IO 时，需要**水平分片（Sharding）**把数据拆到 n 个节点。

- **Range 范围分片**（如按月份或 ID 段）：区间查询友好，但极易产生**写入热点**（所有新订单都砸向最新一个月分片）；在线扩容时通常按区间迁移，运维较直接。
- **普通取模分片** `hash(key) % n`：负载均匀，但扩容致命！当从 n 台增至 n + 1 台时，**绝大多数键的归属都会改变**；以 3 台扩 4 台为例，**约 75%** 的数据需要搬迁，集群瞬间可能被复制风暴打瘫。原因是取模分母一变，不仅「1/4 要搬给新节点」，老节点之间也在互相洗牌。
- **一致性哈希（Consistent Hashing）**：将哈希值空间首尾相连成 `[0, 2^32 - 1]` 的**哈希环**，节点与数据键均映射到环上，**每个键顺时针落到遇到的第一个节点**。新增 1 台节点时，只需迁移环上落在它与逆时针前驱之间那一段数据，平均迁移率骤降至 **1/(n+1)**（3 台扩 4 台理论约 **25%**）。但若只放 3 个物理节点直接上环，哈希位置可能严重聚团，导致某台扛 60% 流量（**数据倾斜**），所以生产必须加**虚拟节点**：每个物理节点挂 K = 100~200 个虚拟节点，把环切碎并交错分布，用大数定律把负载摊平。

两条迁移率的对比结论最重要，先记住：

$$
P_{\text{migrate}}^{\text{mod}} \approx \frac{n}{n+1}, \qquad P_{\text{migrate}}^{\text{ch}} \approx \frac{1}{n+1}
$$

为什么取模是 `n/(n+1)`、一致性哈希却是 `1/(n+1)`，以及虚拟节点为什么能把负载方差压下来，推导放在折叠块里；面试能讲清「不是只搬 1/4 给新机器，而是老节点之间也在洗牌」这句话，基本就过关了。

<details>
<summary>数学推导（可选看）：取模扩容为什么迁移 n/(n+1)、一致性哈希为何只搬 1/(n+1)</summary>

**1. 普通取模：哪些键能留在原地**

从 n 台扩到 n+1 台，键 x 的归属从 `x mod n` 变为 `x mod (n+1)`。它能留在原节点，当且仅当：

$$
x \bmod n \;=\; x \bmod (n+1)
$$

设这个共同余数为 `y`（`0 ≤ y < n`），则 `x = a·n + y` 且 `x = b·(n+1) + y`，于是 `a·n = b·(n+1)`。因为 `gcd(n, n+1) = 1`，所以 `n+1` 必整除 `a`，即 `a = m·(n+1)`，代回得：

$$
x = m \cdot n(n+1) + y
$$

也就是说，在一个长度 `n(n+1)` 的周期里，只有 `y ∈ {0, 1, ..., n-1}` 这 n 个余数对应的键能留在原地，其余 `n(n+1) - n = n²` 个位置都要迁移。留原地的概率 = `n / [n(n+1)] = 1/(n+1)`，迁移概率 = `1 - 1/(n+1) = n/(n+1)`。

- 3 台扩 4 台：迁移 `3/4 = 75%`；具体看 `x mod 12`，只有余数 `0,1,2` 原地不动（占 `3/12 = 25%`），其余 75% 全部换节点。
- 10 台扩 11 台：仍要迁 `10/11 ≈ 90.9%`——节点越多，取模扩容越像「整库重排」。

**2. 一致性哈希：为什么只迁一段弧**

把节点和键都哈希到同一个环 `[0, 2^32 - 1]`，键顺时针找第一个节点。新增节点后，只有「新节点与其逆时针前驱之间」这段弧上的键，顺时针遇到的第一个节点从旧节点变成了新节点；其余弧段上的键，顺时针遇到的第一个节点没变。假设 n 个节点在环上均匀分布，每段弧期望占环的 `1/(n+1)`，新增节点的期望弧长就是 `1/(n+1)`，因此期望迁移率是 `1/(n+1)`（不是精确值，取决于哈希分布与键分布）。

- 3 台扩 4 台：期望迁移约 `1/4 = 25%`，比取模的 75% 小 3 倍。
- 有时新增节点恰好落在两节点中间、或者落在很短的弧上，迁移率会偏离 25%；这正是「期望值」的含义，下面用实验观察一次抽样。

**3. 虚拟节点为什么能治倾斜**

如果只有 n 个物理节点直接上环，第 i 台分到的弧长是随机变量，n 较小时方差很大（可能一台占 60%）。给每台机器挂 K 个虚拟节点后，每台机器的总负载是 K 段弧长之和；在「各虚拟节点位置近似独立均匀」的简化模型下，每段弧长期望为 `1/(nK)`，总期望仍为 `1/n`，而标准差约按 `1/√K` 下降。K 从 1 提到 100，负载波动约缩小一个数量级。代价是环上元数据变多、节点上下线要迁移的虚拟节点更多，所以 K 通常在 100~200 之间，并按机器规格加权（高配机器多挂虚拟节点）。

**4. 实验验证**

本章代码用 `md5` 哈希、每节点 100 个虚拟节点、10,000 个键：3 节点分布为 `{'db-1': 3408, 'db-2': 2929, 'db-3': 3663}`（偏离 3333 约 ±10%）；3→4 迁移 2065 个键（20.65%，理论期望 25%，单次抽样波动）；普通取模迁移 7498 个键（74.98%，与理论 75% 吻合）。

**5. 工程提醒**

迁移率是「期望」，不是保证；真实系统还要考虑：键分布是否均匀、哈希函数是否足够散、虚拟节点权重、迁移过程限速（避免从库/网络被打满）、扩容期间双写或读旧写新。**「一致性哈希一定只搬 1/(n+1)」是面试简化说法，答出「期望 + 虚拟节点 + 迁移限速」才算完整。**

</details>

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
- **41 bit 时间戳差值**：`current_ms - epoch`，可用时长约 `69.7 年`（按每年 365.25 天计）；
- **10 bit 工作节点 ID**：支持 `1024` 台节点（常拆为 `5 bit 机房 + 5 bit 机器`）；
- **12 bit 同毫秒序列号**：单节点每毫秒可产 `4096` 个 ID（理论单机约 `409.6 万 ID/s`）。
- **致命坑：时钟回拨（NTP 校时倒退）**！回拨小于 `5 ms` 时可自旋等待追平或沿用上次时间戳继续发号；回拨较大时应抛错拒绝发号并告警，或预留备用 `worker_id` 切换。

Snowflake 的位宽分配是典型的「时间 vs 节点数 vs 并发」三方交易：时间位多几年、机器位少几台、序列位多几千 QPS，没有标准答案，只有按业务算账。完整的容量换算与改造公式放在折叠块里，练习第 1 题会让你亲手改一次位域。

<details>
<summary>数学推导（可选看）：Snowflake 位宽与可用年限、并发上限的换算</summary>

**1. 标准位域**

64 位有符号整数中，1 位符号位固定为 0，实际可用 63 位。标准分配为：41 位毫秒时间戳 + 10 位机器 + 12 位序列。

**2. 三个容量**

- 时间跨度：`2^41 ms`。一年按 `365.25 × 24 × 3600 × 1000 = 31,557,600,000 ms` 计，则 `2^41 / 3.15576e10 ≈ 69.68 年`。注意时间戳是「相对 epoch 的差值」，epoch 选得越晚（如 2024-01-01），能用到的时间点越晚；选得太晚反而会过早耗尽。工程上常选项目立项或某个固定日期，并在注释里写清。
- 节点数：`2^10 = 1024`；若拆成 5+5，则 32 个机房 × 每机房 32 台。`worker_id` 必须在整个集群内全局唯一，否则不同机器同一毫秒会产生重复 ID。
- 单节点吞吐：`2^12 = 4096` 个/毫秒，即 `409.6 万/秒`。理论上全球集群（1024 节点）可达约 `41.9 亿/秒`，但实际受时钟与网络限制。

**3. 反推位宽：需求 → 分配**

设业务需要 `M` 台节点、单节点峰值 `Q` 个/秒、期望可用 `Y` 年，则：

$$
\text{worker bits} = \lceil \log_2 M \rceil,\quad
\text{seq bits} = \left\lceil \log_2 \frac{Q}{1000} \right\rceil,\quad
\text{time bits} = 63 - \text{worker bits} - \text{seq bits}
$$

可用年限为 `2^time_bits / 3.15576e10` 年。例：`M=64` → 6 位；`Q=800 万/秒` → 每毫秒 8000 个 → 13 位（8192/ms）；时间位 = `63 - 6 - 13 = 44` → `2^44 = 8 × 2^41`，约 `557 年`。

**4. 时钟回拨的处理边界**

- 回拨 ≤ 5 ms：可以等待时钟追平，或冻结时间戳继续用序列号发号（本实验采用后者，需保证序列未耗尽；耗尽则自旋等待）。
- 回拨 > 5 ms：必须拒绝发号并告警，不能继续发（否则可能生成与历史重复或乱序的 ID）。多实例部署时用独立 `worker_id` 兜底切换，或依赖 ZK/etcd/数据库分配唯一 worker 号。
- 若业务要求严格递增（如数据库主键顺序），回拨期间生成的时间戳会与最近 ID 接近甚至相同，需在应用层接受「同毫秒内靠序列保证唯一」而不是严格单调。

**5. 与 UUID / 数据库自增的对比**

- 数据库自增：单库单表简单，但分库分表冲突、扩容困难、写入热点集中；号段模式（如美团 Leaf-segment）每次取一批 ID 放内存，减少数据库访问。
- UUIDv4：全局唯一、生成快；完全随机，作为 InnoDB 主键会导致页分裂与写放大、索引体积大（36 字符或 16 字节二进制）。
- Snowflake：趋势递增对 B+ 树友好、8 字节紧凑、无中心；代价是依赖时钟与 `worker_id` 管理。
- UUIDv7 / 时间有序 UUID：折中方案，时间前缀有序但索引体积仍比 8 字节大；按业务取舍。

</details>

## CAP、PACELC 定理与分布式事务全景

**CAP 定理**（Brewer / Gilbert & Lynch 证明）：一个分布式数据系统无法同时保证 **C（Consistency，强一致性/线性一致性）**、**A（Availability，每个非故障节点都必须给出非错误响应）** 与 **P（Partition Tolerance，网络分区容忍性）**。在跨机房真实网络里，丢包与断链（P）必然发生，因此**不是平时三选二，而是在“发生分区 P 时”只能在 CP 与 AP 之间二选一**！

**PACELC 定理**把正常情况也补齐了：**If Partition → choose A or C; Else → choose Latency or Consistency**（即使没有网络分区，要强一致就必须跨节点同步复制付出延迟 L；要极低延迟就必须接受异步弱一致）。

工程上怎么用？先问「分区时能不能接受拒绝写入/读旧值」：订单、库存、账务通常选 CP（宁可切主/短暂不可用，也不要超卖或账目错）；注册中心、配置推送、AP 缓存、推荐/Feeds 常选 AP（宁可返回略旧数据也要可用）。再问「正常时延迟 vs 一致」：同城三副本同步复制会多 1~2 ms，跨城同步可能几十毫秒；很多系统选「同城强一致 + 异地异步」的折中。CAP/PACELC 不是用来背的，是用来解释「为什么这个组件这样配」的。

跨分片修改多条数据时，五种经典分布式事务方案各有适用边界：

| 方案 | 核心机制 | 优点 | 缺陷 / 适用场景 |
| :--- | :--- | :--- | :--- |
| **2PC（两阶段提交）** | Prepare 预锁资源 → Commit/Rollback | 协议简单、强一致（XA） | **同步阻塞**、协调者单点故障导致参与者在锁住状态下永久悬停 |
| **3PC（三阶段提交）** | 拆为 CanCommit / PreCommit / DoCommit + 超时 | 降低阻塞窗口 | 依然**无法在网络分区下完全防止脑裂不一致**，工程极少直接用 |
| **TCC（Try-Confirm-Cancel）** | 业务层预留冻结 → 确认扣减 / 取消释放 | 高性能无 DB 长锁 | 业务侵入强、须防空回滚/幂等/悬挂；适合金融核心扣款 |
| **SAGA** | 拆为长事务链 `T1 … Tn`，失败逆序触发补偿 `Ck` | 天然适合跨微服务长流程 | 无隔离性（需业务防脏读）；适合机票+酒店+保险预订 |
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

投递与消费两端的 SQL 骨架如下（`processed_event` 去重与业务更新必须在同一本地事务里；实际代码用 `ROW_COUNT()` 做分支判断）：

```sql
-- 投递器：多实例扫描待投递事件；生产建议一次只捞一小批，发送成功后置 status=1
SELECT event_id, biz_type, payload, retry_count
FROM outbox_event
WHERE status = 0
ORDER BY event_id
LIMIT 100;

-- 消费端表：event_id 主键就是幂等键
CREATE TABLE processed_event (event_id BIGINT PRIMARY KEY) ENGINE=InnoDB;
CREATE TABLE points_account (user_id BIGINT PRIMARY KEY, points INT NOT NULL) ENGINE=InnoDB;
INSERT INTO points_account VALUES (100, 0);

-- 消费逻辑（mysql 客户端执行；实际项目写在应用层本地事务里）
DELIMITER //
CREATE PROCEDURE consume_points_event(IN p_event BIGINT, IN p_user BIGINT)
BEGIN
    DECLARE inserted INT DEFAULT 0;
    START TRANSACTION;
    INSERT IGNORE INTO processed_event (event_id) VALUES (p_event);
    SET inserted = ROW_COUNT();          -- 1=首次处理；0=重复投递
    IF inserted = 1 THEN
        UPDATE points_account SET points = points + 10 WHERE user_id = p_user;
    END IF;
    COMMIT;
END//
DELIMITER ;

CALL consume_points_event(123456789, 100);  -- 首次：积分 0 -> 10
CALL consume_points_event(123456789, 100);  -- 重复投递：ROW_COUNT=0，不再加分
SELECT points FROM points_account WHERE user_id = 100;  -- 预期 10
```

这套模式为什么在业务里比 XA 常见？因为它把「分布式一致性」拆成了两个可控问题：**本地事务保证业务与消息同生共死**，**消费端幂等表保证重复投递不重复生效**。代价是只承诺最终一致、存在可见延迟，且必须处理投递失败重试、死信与对账；一旦业务逻辑本身有 bug（比如先查后改），幂等表也救不了，仍然要回到第 6、7 章的原子更新与锁。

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

1. **选举安全性（Election Safety）**：逻辑时钟被切分为单调递增的 **Term（任期）**。每个节点在同一 Term 内**至多投出 1 票**，当选必须拿到严格多数派 `Q = floor(N/2) + 1` 票。由抽屉原理，任意两个多数派集合必有至少 1 个公共节点，因此**每个 Term 至多诞生 1 个 Leader**！为避免多个 Follower 同时超时的选票瓜分（Split Vote），选举超时在 150~300 ms 内随机抖动。
2. **选举限制（Log Up-to-Date Restriction）**：Candidate 发起 `RequestVote` 时必须携带自己最后一条日志的 `(lastLogTerm, lastLogIndex)`。投票者只投票给**日志至少与自己一样新**的候选人（先比 `lastLogTerm` 更大者新；同 Term 比 `lastLogIndex` 更大者新）。这确保**任何新当选的 Leader 必定已经拥有全部历史已提交日志**。
3. **日志复制与提交铁律**：Leader 用 `AppendEntries` 将日志推进到多数派节点（维护 `nextIndex[]` 与 `matchIndex[]`），一旦超过半数复制成功即可推进 `commitIndex`。**极易被忽略的经典论文陷阱**：新 Leader **绝不能仅凭“复制给了多数派”就直接提交上一个旧 Term 遗留的日志条目**，而必须先提交一条**当前 Term 的日志**，再由 Log Matching 性质间接锁定并提交之前所有旧 Term 日志！（否则在复杂连续宕机切换下旧条目仍可能被后续 Leader 覆写。）

三条规则背后的交集证明、日志新旧比较的归纳论证，以及「为什么旧 Term 日志不能直接提交」的完整反例，都放在折叠块里；第一遍先记住三条规则与它们各自的职责，做项目时再对照。

<details>
<summary>数学推导（可选看）：多数派交集、日志新旧规则与 current-term 提交</summary>

**1. 为什么两个多数派必定相交**

N 个节点，多数派大小 `Q = floor(N/2) + 1`。反设存在两个不相交的多数派 A、B，则 `|A| + |B| ≤ N`。但 `|A| + |B| ≥ 2(floor(N/2)+1)`：当 N 为偶数 `2k` 时等于 `2k+2 > N`；当 N 为奇数 `2k+1` 时等于 `2k+2 > N`。矛盾，所以 `A ∩ B ≠ ∅`。5 节点时 `Q=3`，`3+3=6>5`；3 节点时 `Q=2`，`2+2=4>3`。这正是「多数派」能同时承担选主与提交的原因。

**2. 一个 Term 至多一个 Leader**

每个节点每个 Term 只投一票（`voted_for` 先到先得），当选需 Q 票。若同一 Term 两个候选人都当选，它们的选票集合都是多数派、必有交集；交集里的节点必须同时把票投给两人，矛盾。随机超时只降低「选票被瓜分导致无人当选」的概率，不参与安全性。

**3. 日志新旧比较（Log Up-to-Date）**

候选人携带最后一条日志的 `(lastLogTerm, lastLogIndex)`；投票者只在以下条件之一成立时投票：

- 候选人 `lastLogTerm > 投票者 lastLogTerm`；或
- `lastLogTerm` 相等且候选人 `lastLogIndex ≥ 投票者 lastLogIndex`。

直觉：Term 更大说明日志来自更晚被选出的 Leader；同 Term 则更长说明复制得更全。这条规则是「新 Leader 必须含有已提交日志」的守门人。

**4. 为什么新 Leader 一定含有已提交日志（证明要点）**

已提交条目 `e`（索引 `i`、Term `t`）在提交时已复制到多数派 `M`。反设存在第一个缺少 `e` 的 Leader，其任期 `T'`（取最小的反例，`T' > t`）。它当选需要多数派，而 `M` 与这个多数派必有交集，所以至少有一个投票者 `v` 持有 `e`（其最后日志 Term ≥ t）。

- 若候选人最后日志的 Term **大于** `t`：记该 Term 为 `T_c`（`T_c < T'`）。按 `T'` 的最小性，任期 `T_c` 的 Leader 持有 `e`；候选人最后一条日志来自 `T_c`，由 Log Matching 性质，候选人的日志前缀与 `T_c` 的 Leader 一致，故候选人含 `e`，矛盾。
- 若候选人最后日志的 Term **等于** `t`：它最后一条 Term=t 的日志与 `v` 持有的 `e` 同属任期 `t` 的唯一 Leader；由 Log Matching 性质两者在索引 `i` 处一致，候选人含 `e`，矛盾。
- 若候选人最后日志的 Term **小于** `t`：它对 `v` 而言不够新，`v` 不会投票，矛盾。

所以任何新 Leader 都包含全部已提交条目，已提交数据不会丢。完整证明还需对 Term 做归纳，但核心就是「多数的交集 + 投票时的日志新旧比较」。

**5. 为什么不能直接提交旧 Term 的条目（current-term 规则）**

Raft 的提交规则是：只有**当前 Term** 的条目，才能在「多数派已复制」时直接推进 `commitIndex`；旧 Term 条目只能随当前 Term 条目被间接提交。原因：旧 Term 条目即使此刻在多数派上，也可能是某个旧 Leader 遗留、尚未被当前 Term 的 Leader「确认归属」的条目，后续拥有更高 Term 的 Leader 仍可能把它覆盖。Raft 论文图 8 的经典反例（5 节点 S1..S5）：

- Term 2 的 Leader S1 把索引 2 的 Term-2 条目只复制到 S1、S2（未达多数派）即崩溃；
- Term 3 的 S5 没看到索引 2，当选后在本地写了一条 Term-3 的索引 2，随后崩溃；
- Term 4 的 S1 再次当选，把旧的 Term-2 索引 2 复制到 S3——此时 S1、S2、S3 三个节点都有它，看起来「达到多数派」；
- 若 S1 此时仅凭多数派就提交 Term-2 的索引 2，随后 S1 再崩溃：S5 的最后日志 Term=3，大于 S2、S3 的最后 Term=2，它仍可能赢得 S2、S3、S4、S5 的选票当选，并用 Term-3 的索引 2 覆盖掉刚刚「已提交」的 Term-2 条目，安全性被击穿。

反之，若 S1 必须先在当前 Term（Term 4）写入一条日志并复制到多数派，那么任何后续 Leader 的最后 Term 都 ≥ 4；由日志新旧规则，它必然包含索引 2 处的旧条目，旧日志才真正不可覆盖。**一句话：旧 Term 条目要靠当前 Term 条目的提交来「背书」。**

**6. LeaseRead 的租约边界**

Leader 在租约期内可认为自己仍是唯一 Leader、直接读本地状态机，省掉一轮多数派确认。设选举超时下限为 `T_election_min`，时钟漂移上界为 `ε`，则租约时长必须满足：

$$
T_{\text{lease}} < \frac{T_{\text{election\_min}}}{1 + \varepsilon}
$$

含义：如果 Leader 的时钟比 follower 慢，那么 Leader 本地以为租约还没到期时，真实时间可能已经超过 follower 的选举超时，follower 已经选出新 Leader，旧 Leader 再读本地就会返回脏数据。所以租约必须留足时钟漂移余量，工程上还会再取 1/3~1/2 的安全系数，并依赖单调时钟与严格 NTP 漂移控制；无法保证时钟假设时，用 ReadIndex（每轮向多数派确认 Leader 身份）更稳。

</details>

### Raft 如何实现高性能线性一致读（ReadIndex / LeaseRead）？

初学 Raft 常有一个困惑：**如果客户发来一条只读 `GET` 请求，直接读 Leader 本地状态机行不行？** 答案是**不行！** 在网络分区刚发生、旧 Leader 尚未意识到新 Leader 已诞生的几百毫秒窗口里，旧 Leader 返回的本地数据可能是**陈旧脏读**，违背线性一致性（Linearizability）。最朴素的修法是把读请求也当成空日志走一轮 Raft 共识，但磁盘写日志开销巨大；现代系统（etcd、TiKV）普遍采用两项优化：
- **`ReadIndex`**：Leader 记录当前 `commitIndex` 作为 `readIndex`，向多数派广播一轮**轻量级无落盘心跳**确认自己仍是合法 Leader，收到多数派 ACK 后只要本地 `lastApplied >= readIndex` 就立刻返回数据（零磁盘 WAL 写入！）。
- **`LeaseRead`（租约读）**：更进一步，依赖严格时钟漂移上界，Leader 在选举租约有效期内断言不会诞生其他新 Leader，从而**连心跳 RTT 都省去**，实现本地微秒级强一致读！（租约时长与时钟漂移的边界见上文折叠块。）

此外，实际生产系统（如 CockroachDB / TiDB；OceanBase 用 Multi-Paxos，多副本分片思想类似）往往结合 **Multi-Raft** 架构：不是让全集群共用唯一一个 Raft 组（那会导致 Leader 单机打满），而是把全表数据按主键范围切成成千上万个 `64~96 MB` 的 **Region/Range**，每个 Region 独立组成一个 3~5 副本 Raft 组，将 Leader 均匀打散到所有物理节点上，同时实现了**水平分片扩展 + 自动副本自愈 + 跨分片强一致事务（如 Percolator 2PC + Raft 持久协调）**！

## 完整可运行代码：一致性哈希验证 + Raft 脑裂退位仿真

下面的纯 Python 脚本包含两部分独立实验：（1）使用 `hashlib.md5` 构建带 100 个虚拟节点的一致性哈希环，对比 3 台扩 4 台时 10,000 个键的真实迁移率；（2）模拟 5 节点 Raft 集群经历正常选主 → 网络分区隔离（`{N1,N2}` vs `{N3,N4,N5}`）→ 多数派新 Leader 诞生 → 分区恢复旧 Leader 自动退位的全过程。这一段是「基线版」，只做选主与退位；下一节项目实战会把它扩展为真正的日志复制与安全提交。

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

注意基线版只演示了「选举 + 退位」，还没有日志复制与 `commitIndex`：真正的 Raft 安全性在于「日志复制 + 当前任期提交」。下一节项目实战会把日志、`nextIndex/matchIndex`、`commitIndex`、冲突截断与分区恢复后的日志覆盖全部补上，并用断言验收。

## 面试高频与速查

**Q：主从复制的异步、全同步、半同步怎么选？半同步的 `AFTER_SYNC` 和 `AFTER_COMMIT` 差在哪？**
A：异步性能最好但主库宕机可能丢已提交事务；全同步零丢失但任一从库抖动就阻塞写入；半同步折中，至少一个从库收到 Relay Log 才返回，超时可降级异步。`AFTER_SYNC` 是「Binlog 刷盘 + 至少一个从库 ACK 后，主库才提交引擎事务并向客户端返回」，保证客户端看到成功时数据至少在一个从库上；`AFTER_COMMIT` 先提交引擎事务并对客户端可见，再等从库 ACK，若主库此刻宕机，主库已返回成功的交易可能不在新主库上（幽灵提交）。生产推荐 `AFTER_SYNC` + `ROW` + GTID，并监控半同步是否降级。

**Q：主从延迟怎么排查？读写分离下怎么保证「刚写完就能读到」？**
A：排查：`SHOW REPLICA STATUS\G` 看 `Replica_IO_Running`/`Replica_SQL_Running`、`Seconds_Behind_Source`、`Retrieved_Gtid_Set` vs `Executed_Gtid_Set`、`Last_SQL_Error`；`SHOW PROCESSLIST` 看 SQL 线程是否在回放大事务/DDL；检查是否有大事务、无主键表、长 DDL、从库资源不足、并行复制配置（`replica_parallel_type`、`replica_parallel_workers`）。业务策略：读己之写（按用户路由主库或校验 GTID 位点）、强制主库读（余额/订单状态等）、并行回放降低延迟、关键路径走主库、异步补偿（下单后延迟刷新）。不要把「主从延迟」简单归结为网络，十有八九是大事务或单线程回放。

**Q：Binlog 的 ROW、STATEMENT、MIXED 怎么选？GTID 解决什么问题？**
A：`STATEMENT` 只记 SQL，日志小但 `NOW()`/`RAND()`/`LIMIT` 无 `ORDER BY` 等非确定性语句会导致主从漂移；`ROW` 记每行前后镜像，最安全，支持并行回放与闪回，代价是批量更新时日志膨胀；`MIXED` 折中但不利于精确恢复。生产用 `ROW`。GTID 给每个事务全局唯一 `server_uuid:transaction_id`，从库凭 `gtid_executed` 自动定位缺失事务，故障切换后不用再算 `binlog` 文件与偏移量，主从搭建、切换、修复都更简单。

**Q：分库分表怎么选分片键？为什么普通取模扩不动？一致性哈希怎么解决？**
A：分片键要能覆盖绝大多数查询（避免跨分片广播），常用用户 ID、订单 ID、商户 ID 等；按范围分片查询友好但有写入热点，按取模均匀但扩容迁移量大，一致性哈希把迁移量降到期望 `1/(n+1)` 并可用虚拟节点摊平倾斜。取模扩容时 `x mod n` 变为 `x mod (n+1)`，只有 `1/(n+1)` 的键能留在原地，3→4 要搬约 75%；一致性哈希只搬新节点与其前驱之间那段弧的键，期望 25%。实际还会用「按范围分片 + 一致性哈希定位分片」「基因法把分片键嵌进 ID」「预留足够分片数一次规划」等方案；迁移要限速、双写、校验。

**Q：Snowflake 的位域怎么分？时钟回拨怎么处理？和 UUID、自增 ID 怎么选？**
A：1 位符号 + 41 位毫秒时间差 + 10 位机器 + 12 位序列；约 69.7 年、1024 节点、单节点 409.6 万/秒，可按业务重分配（如机器位减、序列位加）。回拨小于 5 ms 可等待或沿用上次时间戳继续发序列，回拨大则拒绝发号并告警，或切换备用 worker；`worker_id` 必须全局唯一（ZK/etcd/StatefulSet 序号/数据库号段分配）。自增 ID 简单但分库冲突；UUID 随机写 B+ 树差；Snowflake 趋势递增、8 字节，适合订单号/消息 ID，但依赖时钟与 worker 管理。

**Q：CAP 和 PACELC 怎么理解？举个系统选型例子。**
A：CAP 说分区时无法同时强一致和可用：P 必然存在，所以只能在 C 与 A 之间取舍，不是平时三选二。PACELC 补上正常期：无分区时要在延迟 L 与一致 C 之间取舍。订单/库存/账务等核心数据选 CP（分区时宁可拒绝写/切主，也不要超卖或错账）；注册中心、配置、Feed、缓存等选 AP（分区时仍可读，接受短时旧值）。正常期同城三副本同步复制增加少量延迟换强一致、异地异步复制换低延迟是常见折中。要点：先明确业务对「分区时不可用 vs 数据错」的容忍度，再谈选型。

**Q：2PC、3PC、TCC、SAGA、本地消息表分别适合什么场景？**
A：2PC/XA 强一致但同步阻塞、协调者单点、锁持有时间长，适合内部少量强一致场景或数据库层 XA；3PC 降低阻塞但仍无法完全防分区不一致，工程少用；TCC 在业务层实现 Try 预留/Confirm/Cancel，性能好、不占 DB 长锁，适合金融核心（但要处理空回滚、幂等、悬挂）；SAGA 把长流程拆成带补偿的本地事务，适合跨服务长流程（机票+酒店），但无隔离性需业务防脏读；本地消息表/事务消息把业务与消息写进本地事务，异步投递 + 消费幂等，最终一致、吞吐高，是电商/订单/发券最常用的方案。大多数互联网业务优先「本地消息表/事务消息 + 幂等」，资金核心才上 TCC。

**Q：本地消息表如何保证「不丢、不重」？**
A：不丢：业务写与 `outbox_event` 在同一个本地事务里提交，保证业务成功则消息一定落库；投递器轮询 `status=0` 发送，失败重试、带退避与告警，成功置 `status=1`；应用重启后继续扫。不重（业务效果）：消费端用 `event_id` 唯一键 + 去重表，在同一本地事务里 `INSERT IGNORE` 去重并执行扣积分/发券，`ROW_COUNT()=0` 说明重复投递直接跳过。投递至少一次 + 消费幂等 = 业务效果恰好一次。边界：幂等键设计、消费失败的死信/人工补偿、对账、事件长期积压；消息顺序不保证时要按业务键保证顺序。

**Q：Raft 选主流程？为什么选举超时要随机？脑裂怎么防？**
A：节点启动为 Follower，超时未收心跳则 `term++`、变 Candidate、先投自己再向其他节点发 `RequestVote`（携带最后日志的 term 与 index）；获得多数派票则变 Leader，向所有节点发心跳/日志；发现更高 term 的 RPC 就退回 Follower。候选人的日志必须至少和投票者一样新才可能得到票（先比最后 term 再比 index）。随机超时避免多个 Follower 同时选举导致选票被瓜分、一直选不出来；Term 单调递增 + 每 term 一票 + 多数派交集保证每任期至多一个 Leader；分区时旧 Leader 只能拿到少数派，无法提交；网络恢复后旧 Leader 遇到更高 term 立即退位，新 Leader 用日志覆盖旧 Leader 上未提交的条目，已提交条目因「多数派交集 + 日志新旧限制 + current-term 提交」不会丢。

**Q：Raft 日志复制与提交的流程是什么？为什么新 Leader 不能直接提交旧 Term 的日志？**
A：Leader 维护每个 follower 的 `nextIndex`（下一条要发的位置）与 `matchIndex`（已确认复制到的位置）；`AppendEntries` 携带前一条的 `(index, term)` 做一致性检查，follower 不匹配就拒绝，Leader 回退 `nextIndex` 重试；匹配则追加日志（冲突后缀截断覆盖）。Leader 统计多数派 `matchIndex ≥ N` 且 `log[N].term == currentTerm` 时，才能把 `commitIndex` 推进到 N。旧 Term 条目不能直接提交，是因为它可能是旧 Leader 遗留的「半成品」，一个更高 Term 的新 Leader 仍可能覆盖它（论文图 8 反例）；必须先提交一条当前 Term 的日志，借助日志新旧规则让后续 Leader 必然携带此前所有条目。读请求要线性一致时用 ReadIndex（向多数派确认 Leader 身份，不写盘）或 LeaseRead（依赖有界时钟漂移的租约）。另外，集群通常部署奇数节点：多数派 `Q = floor(N/2)+1`，3 节点 Q=2 容错 1 台、4 节点 Q=3 但依然只能容错 1 台、5 节点 Q=3 可容错 2 台；跨 3 个可用区/机架分布，避免同一故障域同时挂多个副本。

**一句话记住**

- 复制：`ROW + GTID + 半同步 AFTER_SYNC`；主从延迟优先查大事务与回放，读己之写/强制主库读兜底。
- 分片：取模扩容要搬 `n/(n+1)`，一致性哈希期望 `1/(n+1)`；虚拟节点治倾斜，迁移要限速。
- 发号：Snowflake 是 1+41+10+12，先按业务 QPS/节点数反推位宽；`worker_id` 全局唯一、大回拨拒绝发号。
- 分布式事务：核心强一致才考虑 TCC/2PC，绝大多数业务用「本地消息表/事务消息 + 消费幂等」；报错不等于没提交，重试必须幂等。
- Raft：任期 + 每 term 一票 + 多数派交集 → 至多一个 Leader；日志新旧限制 → 新 Leader 有已提交日志；current-term 提交 → 旧日志不被覆盖；旧 Leader 见高 term 立即退位；真实系统用 Multi-Raft / ReadIndex / LeaseRead，面试别停在「选主」，能讲到日志复制与安全性才有区分度。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 读写分离下用户“刚下单却在列表里查不到订单” | 主从异步复制存在毫秒~秒级延迟，读请求落在了尚未回放完的从库 | 关键写后读路由主库、使用 Redis 短时标记或校验 GTID 位点追平；排查 SQL 线程是否被大事务/DDL 卡住 |
| 一致性哈希节点仅 3~5 台时某库磁盘打满其余很空 | 未配置足够虚拟节点，哈希分布方差极大 | 每物理节点挂载 100~200 个虚拟节点，必要时按机器规格分配不等权重 |
| Snowflake 发号器在容器 NTP 校时后抛出重复主键冲突 | 物理机/虚拟机时钟回拨，导致时间戳退回历史区间；或 `worker_id` 在容器重启/多副本间冲突 | 禁止大步长跳跃式 NTP 调整（改用 `chrony` slew 慢调），代码层加回拨等待/告警；`worker_id` 用 etcd/ZK/StatefulSet 序号/数据库号段全局唯一分配 |
| 部署了 4 节点（偶数）Raft 集群却发现容错能力跟 3 节点一样 | 3 节点 Quorum=2（容错 1 挂）；4 节点 Quorum=3（依然只容错 1 挂！） | Raft/ZK 集群永远部署**奇数节点**（3 或 5 节点；5 节点可容错 2 台同时故障） |
| 跨分片查询 `ORDER BY create_time LIMIT 100000, 10` 内存爆掉 | 中间件必须在每个分片各自捞回 `100010` 行再在内存中归并排序 | 业务设计坚持带 `sharding_key` 精准路由，或同步至 Elasticsearch/ClickHouse 承接全局分析 |
| 半同步模式下主库宕机切换后「已返回成功」的订单在新主库查不到 | 配了 `AFTER_COMMIT`：主库先提交并对客户端可见，再等从库 ACK；宕机时该事务尚未到从库（幽灵提交） | 改为 `AFTER_SYNC`；确认切换规则选「GTID/位点最新」的从库；业务侧用幂等 + 对账兜底 |
| Raft 集群网络抖动后旧 Leader 仍能读到旧数据（脏读） | 旧 Leader 在分区后未及时退位，客户端直接读它本地状态机；没有 ReadIndex/LeaseRead 保护 | Leader 读也走 ReadIndex/LeaseRead；客户端写请求带 term/leader 校验；分区恢复后旧 Leader 见高 term 必须退位 |
| 本地消息表投递器多实例重复发消息，积分被扣两次 | 多实例同时扫同一批 `status=0`，或发送成功后未来得及置 1 就崩溃，消息被重发；消费端没有幂等 | 投递器用 `FOR UPDATE SKIP LOCKED` 或状态机认领；消费端 `processed_event(event_id) + 本地事务`；重试带退避与死信对账 |
| 分库分表后跨库 JOIN / 分页 / 排序都变慢甚至报错 | 数据被拆散，跨分片查询需广播 + 归并；不支持跨库 JOIN 或代价极高 | 按分片键路由、冗余宽表/ES 承接查询、基因法把关联键放进同一分片、限制跨分片分页；明确分片事务边界 |
| 主从切换后从库报 `Got fatal error 1236` / `Could not execute Write_rows event` | 复制位点/GTID 不连续、旧主库还有未传完的 Binlog、从库数据被误改导致主从不一致 | 用 GTID 自动定位、`RESET MASTER`/重建从库、`pt-table-checksum` 校验；切换前确认 `gtid_executed` 覆盖；禁用直接写从库 |

### 排错命令与定位步骤

1. **看复制链路与延迟：先确认是 IO 线程还是 SQL 线程卡住**

   ```sql
   -- MySQL 8.0.22+ 用 REPLICA；老版本用 SHOW SLAVE STATUS\G
   SHOW REPLICA STATUS\G
   -- 关注：Replica_IO_Running / Replica_SQL_Running / Seconds_Behind_Source
   --       Retrieved_Gtid_Set / Executed_Gtid_Set / Last_IO_Error / Last_SQL_Error
   -- 主库侧：binlog 是否正常写入、当前位点
   SHOW MASTER STATUS\G
   -- 复制相关配置
   SHOW VARIABLES LIKE 'binlog_format';
   SHOW VARIABLES LIKE 'gtid_mode';
   SHOW VARIABLES LIKE 'replica_parallel%';   -- 8.0.26+；更早版本用 slave_parallel%
   ```

   预期：`Replica_IO_Running=Yes` 但 `Replica_SQL_Running=No` → SQL 线程报错（看 `Last_SQL_Error`，常见主键冲突、表结构不一致、大事务回放）；两者都 `Yes` 但 `Seconds_Behind_Source` 很大 → 大概率大事务/DDL/无主键表/从库资源不足；`Retrieved_Gtid_Set` 比 `Executed_Gtid_Set` 多出一大段 → 回放积压。`Seconds_Behind_Source` 精度有限，关键业务用 `pt-heartbeat` 或写入时间戳对比。

2. **确认半同步是否生效、是否已静默降级**

   ```sql
   -- 变量/插件名随版本与插件（master/source）不同；8.0.26+ 常见 rpl_semi_sync_source_* 别名
   SHOW VARIABLES LIKE 'rpl_semi_sync%';
   SHOW STATUS LIKE 'Rpl_semi_sync%';
   -- 关注：rpl_semi_sync_master_enabled=ON；Rpl_semi_sync_master_status=ON
   --       Rpl_semi_sync_master_no_tx / Rpl_semi_sync_master_timeout 后的降级计数
   -- 错误日志里找超时降级告警
   grep -iE "semi-sync|semi_sync|timeout" /var/log/mysql/error.log | tail -n 20
   ```

   预期：`Rpl_semi_sync_master_status=OFF` 表示半同步已降级为异步（例如等待从库超时），此时主库宕机仍可能丢数据，需要查从库是否挂/网络抖动/`rpl_semi_sync_master_timeout` 是否太小；`no_tx` 增长说明有事务没等到 ACK。变量名以 `SHOW VARIABLES` 实际输出为准。

3. **Raft/etcd 集群：看 Leader、Term、Raft Index 与 Leader 变更次数**

   ```bash
   # etcdctl v3；证书/endpoint 按实际环境替换
   etcdctl --endpoints=https://127.0.0.1:2379 endpoint health
   etcdctl --endpoints=https://127.0.0.1:2379 endpoint status --write-out=table
   etcdctl --endpoints=https://127.0.0.1:2379 member list
   # 关键指标（Prometheus 命名）：etcd_server_has_leader、etcd_server_leader_changes_seen_total、
   # etcd_disk_wal_fsync_duration_seconds、etcd_network_peer_round_trip_time_seconds
   ```

   预期：`endpoint status` 表里应只有一台 `IS LEADER=true`，其余 `RAFT TERM` 相同、`RAFT INDEX` 接近；若多台自认 Leader 或 term 频繁跳变，检查网络分区、时钟、数据盘 fsync 延迟与 CPU 抖动。`leader_changes_seen_total` 持续增长说明选主频繁（超时太短/磁盘慢/网络丢包）。不同版本 `etcdctl` 参数略有差异（v3.5+ 默认 API v3），以 `etcdctl --help` 为准。

4. **时钟与发号器：先看系统时钟是否被「掰弯」**

   ```bash
   # 系统时间与 NTP/chrony 同步状态（Linux）
   date -Ins; timedatectl 2>/dev/null | head -n 15
   chronyc tracking 2>/dev/null || ntpq -pn 2>/dev/null
   # 应用日志：搜索时钟回拨/worker_id 冲突/序列耗尽告警
   grep -iE "clock.*(back|drift|rollback)|worker.?id|sequence" /var/log/app/order-id.log | tail -n 30
   ```

   预期：`chronyc tracking` 的 `System time` 偏移应在毫秒/微秒级、`Leap status` 为 Normal；若看到 `System time` 大幅跳变或 NTP 步进（step）记录，就是回拨来源。修复：改用 slew 慢调，发号器加大回拨保护，多副本用独立 worker 号；容器部署检查是否共享宿主时钟与是否多副本用了同一 `worker_id`。

5. **本地消息表：查积压、重试与重复消费**

   ```sql
   -- 待投递积压与最老事件年龄
   SELECT status, COUNT(*) AS cnt, MIN(created_at) AS oldest, MAX(retry_count) AS max_retry
   FROM outbox_event
   GROUP BY status;

   SELECT event_id, biz_type, retry_count, created_at
   FROM outbox_event
   WHERE status = 0
   ORDER BY created_at
   LIMIT 10;

   -- 重复投递检查：同一 event_id 在消费侧是否只生效一次；死信/高重试事件
   SELECT event_id, COUNT(*) AS n FROM processed_event GROUP BY event_id HAVING n > 1 LIMIT 10;
   SELECT event_id, retry_count, status FROM outbox_event WHERE retry_count > 5 ORDER BY retry_count DESC LIMIT 10;
   ```

   预期：`status=0` 的 `cnt` 持续增长、`oldest` 越来越早 → 投递器卡住/消费端报错/消息队列异常；`retry_count` 高的少数事件是坏消息，应进死信并人工处理；`processed_event` 出现重复 `event_id` 说明去重表主键没生效或业务绕过。处理完积压后再删/归档 `status=1` 的旧事件。

### 工程实践建议

- **复制基线**：核心库 `ROW + GTID + 半同步 AFTER_SYNC`；监控 `Seconds_Behind_Source`/回放积压、半同步降级计数与主从数据校验；定期做切主演练，切换选位点最新的从库；应用侧读己之写 + 幂等 + 对账三件套。
- **分片设计**：先估算 3 年数据量与增长，尽量一次规划足够分片；分片键贯穿查询与事务，避免跨分片 JOIN/分页；选一致性哈希或范围 + 路由表，迁移双写/限速/校验；全局 ID 与分片键解耦时用 Snowflake/号段。
- **Snowflake 落地**：`worker_id` 唯一分配（ZK/etcd/StatefulSet 序号/数据库号段），禁止容器多副本共用；时钟用 `chrony` 慢调，发号器实现小回拨等待 + 大回拨拒绝 + 告警；关键业务可加「发号服务 + 多实例」与故障切换演练。
- **分布式事务选型**：绝大多数业务用「本地消息表/事务消息 + 消费幂等 + 对账」；资金/库存等强一致选 TCC 或数据库原子更新 + 幂等，慎用 XA；SAGA 用于长流程且必须设计补偿与防悬挂；所有写接口都要有业务幂等键，处理「超时未知」。
- **Raft 运维**：部署奇数节点、跨 3 个故障域；监控 Leader 变更、WAL fsync 延迟、网络 RTT、磁盘与 CPU；读走 ReadIndex/LeaseRead 并理解其一致性与时钟假设；不要在没有评估的情况下把 Raft 当通用数据库用（写放大、日志落盘频率高），大数据量用 Multi-Raft 分片。
- **演练与验收**：分区、kill Leader、时钟回拨、投递器重复发送、从库延迟注入，都要在测试环境跑一遍；项目里的 `lab.py` 可作为最小回归基线，改完代码先跑 `unittest`。

## 项目实战：mini-distributed-lab —— 分片、发号与 Raft 日志复制

前面每个知识点都是独立的实验。这一节把三块拼成一个能运行、能验收、能扩展的「迷你分布式实验室」：**实验 1** 验证取模与一致性哈希的迁移率差异；**实验 2** 实现带时钟回拨保护的 Snowflake；**实验 3** 在基线选举之上补全 Raft 的日志复制、`matchIndex/commitIndex`、冲突截断、current-term 提交与分区恢复后的日志一致性，并用断言验收。做完它，你就能在面试里说「我实现过一个 5 节点 Raft 的日志复制与分区恢复仿真，并验证了未提交条目会被新 Leader 覆盖、已提交条目不会丢」。

### 项目目标

- 实验 1：3 节点扩 4 节点时，一致性哈希迁移率显著低于取模；3 节点负载分布不出现单节点独占；能解释虚拟节点与迁移期望。
- 实验 2：同一毫秒发 1000 个 ID 不重复、位域可正确解码；`worker_id` 写入正确；小回拨继续发号、大回拨抛错。
- 实验 3：5 节点正常选主并提交 `x=1,2,3`；分区后旧 Leader N1 把 `x=4` 复制到 N2 却无法提交；多数派一侧选出 N3 并在当前任期提交 `x=5`；网络恢复后 N1 退位、N3 把 `x=5` 覆盖到 N1/N2，未提交的 `x=4` 被覆盖，所有节点日志一致且 `commit=4`。
- 用 `unittest` 把上述验收固定成测试；能解释每条断言在验证 Raft 的哪条安全性。

### 项目结构

```text
mini-distributed-lab/
├── lab.py          # 全部代码：一致性哈希、Snowflake、5 节点 Raft 仿真 + main() 跑三个实验
├── test_lab.py     # 5 个验收测试：分片迁移率、路由确定性、Snowflake 位域/回拨、Raft 分区安全
└── README.md       # 运行方式、预期输出、验收标准、扩展任务记录（建议自己补）
```

### 运行方式

```bash
# 1) 准备目录并保存下面两个文件（lab.py 与 test_lab.py）
mkdir -p mini-distributed-lab && cd mini-distributed-lab

# 2) 运行三个实验，观察打印输出与验收摘要
python3 lab.py            # Windows 用 python lab.py

# 3) 跑验收测试，5 个用例应全部 ok
python3 -m unittest -v test_lab
```

> 不需要安装任何第三方包，Python 3.8+ 即可；`lab.py` 的 Raft 仿真是单线程、同步消息的确定性模拟，不是真实网络 RPC。Windows 与 macOS/Linux 均可运行；`datetime`/时区不参与实验，Snowflake 使用相对毫秒时间戳与可注入的 `clock`，因此结果可复现。

### 关键代码 1：`lab.py`（完整可运行）

```python
"""mini-distributed-lab：一致性哈希分片 + Snowflake 发号 + 5 节点 Raft 日志复制与故障演练。"""
import bisect
import hashlib
import time
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

# ============================================================
# 实验 1：普通取模 vs 一致性哈希（带虚拟节点）
# ============================================================

def md5_u32(text: str) -> int:
    return int(hashlib.md5(text.encode("utf-8")).hexdigest()[:8], 16)


class ConsistentHashRing:
    def __init__(self, nodes: List[str], vnodes: int = 100):
        self.vnodes = vnodes
        self.ring: List[Tuple[int, str]] = []
        for node in nodes:
            self.add_node(node)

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


def sharding_demo() -> Tuple[Dict[str, int], int, int]:
    keys = [f"user:{i}" for i in range(10_000)]
    ring3 = ConsistentHashRing(["db-1", "db-2", "db-3"], vnodes=100)
    ring4 = ConsistentHashRing(["db-1", "db-2", "db-3", "db-4"], vnodes=100)
    before = [ring3.get_node(k) for k in keys]
    after = [ring4.get_node(k) for k in keys]
    counts: Dict[str, int] = {}
    for n in before:
        counts[n] = counts.get(n, 0) + 1
    moved_ring = sum(1 for a, b in zip(before, after) if a != b)
    moved_mod = sum(1 for i in range(len(keys)) if (i % 3) != (i % 4))
    print("3 节点负载分布:", counts)
    print(f"一致性哈希 3->4 迁移: {moved_ring} ({moved_ring / len(keys):.2%})")
    print(f"普通取模   3->4 迁移: {moved_mod} ({moved_mod / len(keys):.2%})")
    return counts, moved_ring, moved_mod


# ============================================================
# 实验 2：Snowflake 发号器 + 时钟回拨保护
# ============================================================

class Snowflake:
    EPOCH_MS = 1_704_067_200_000  # 2024-01-01 00:00:00 UTC

    def __init__(self, worker_id: int, clock=time.time):
        if not 0 <= worker_id < 1024:
            raise ValueError("worker_id 必须在 [0, 1023]")
        self.worker_id = worker_id
        self.clock = clock
        self.last_ms = -1
        self.seq = 0

    def _now_ms(self) -> int:
        return int(self.clock() * 1000)

    def next_id(self) -> int:
        ms = self._now_ms()
        if ms < self.last_ms:
            drift = self.last_ms - ms
            if drift > 5:
                raise RuntimeError(f"时钟回拨 {drift} ms，拒绝发号并告警")
            ms = self.last_ms  # 小回拨：沿用上次毫秒，序列继续递增（用尽后等待追平）
        if ms == self.last_ms:
            self.seq = (self.seq + 1) & 0xFFF
            if self.seq == 0:
                while ms <= self.last_ms:
                    ms = self._now_ms()
        else:
            self.seq = 0
        self.last_ms = ms
        return ((ms - self.EPOCH_MS) << 22) | (self.worker_id << 12) | self.seq


class FakeClock:
    def __init__(self, ms: int):
        self.ms = ms

    def __call__(self) -> float:
        return self.ms / 1000.0


def decode_id(sid: int) -> Dict[str, int]:
    return {
        "ms": (sid >> 22) + Snowflake.EPOCH_MS,
        "worker": (sid >> 12) & 0x3FF,
        "seq": sid & 0xFFF,
    }


def snowflake_demo() -> int:
    clock = FakeClock(Snowflake.EPOCH_MS + 1000)
    gen = Snowflake(worker_id=7, clock=clock)
    ids = [gen.next_id() for _ in range(100)]
    assert len(set(ids)) == 100
    first, last = decode_id(ids[0]), decode_id(ids[-1])
    print(f"同毫秒发 100 个 ID 均唯一；worker={first['worker']}，seq {first['seq']} -> {last['seq']}")
    clock.ms -= 3  # 小回拨
    sid = gen.next_id()
    print(f"回拨 3ms（<=5）继续发号，seq={decode_id(sid)['seq']}，未重复")
    clock.ms -= 100  # 大回拨
    try:
        gen.next_id()
        raise AssertionError("大回拨应当抛错")
    except RuntimeError as exc:
        print(f"回拨 100ms（>5）拒绝发号: {exc}")
    return decode_id(sid)["seq"]


# ============================================================
# 实验 3：5 节点 Raft —— 选主、日志复制、current-term 提交、分区退位
# ============================================================

@dataclass
class Entry:
    term: int
    cmd: str


@dataclass
class Node:
    id: str
    timeout: int
    state: str = "Follower"
    term: int = 0
    voted_for: Optional[str] = None
    timer: int = 0
    leader: Optional[str] = None
    log: List[Entry] = field(default_factory=lambda: [Entry(0, "")])  # index 0 为哨兵
    commit_index: int = 0
    next_index: Dict[str, int] = field(default_factory=dict)
    match_index: Dict[str, int] = field(default_factory=dict)

    @property
    def last_index(self) -> int:
        return len(self.log) - 1

    @property
    def last_term(self) -> int:
        return self.log[-1].term


class RaftCluster:
    def __init__(self, nodes: List[Node]):
        self.nodes = {n.id: n for n in nodes}
        self.ids = [n.id for n in nodes]
        self.isolated: Optional[Set[str]] = None  # 非 None：这些节点与其余节点网络分区
        self.tick = 0

    def quorum(self) -> int:
        return len(self.ids) // 2 + 1

    def connected(self, a: str, b: str) -> bool:
        if self.isolated is None:
            return True
        return (a in self.isolated) == (b in self.isolated)

    def leaders(self) -> List[Node]:
        return [n for n in self.nodes.values() if n.state == "Leader"]

    def step(self) -> None:
        self.tick += 1
        # 1) Leader 向同分区节点复制日志，并尝试推进提交点
        for leader in self.leaders():
            for pid in self.ids:
                if pid == leader.id or not self.connected(leader.id, pid):
                    continue
                self._replicate(leader, self.nodes[pid])
            self._advance_commit(leader)
        # 2) 非 Leader 计时；超时则发起选举
        for n in self.nodes.values():
            if n.state == "Leader":
                continue
            n.timer += 1
            if n.timer >= n.timeout:
                self._start_election(n)

    def _start_election(self, n: Node) -> None:
        n.term += 1
        n.state = "Candidate"
        n.voted_for = n.id
        n.timer = 0
        n.leader = None
        votes = 1
        for pid in self.ids:
            if pid == n.id or not self.connected(n.id, pid):
                continue
            peer = self.nodes[pid]
            if peer.term > n.term:
                n.term = peer.term
                n.state = "Follower"
                n.voted_for = None
                n.timer = 0
                return
            if peer.term < n.term:
                peer.term = n.term
                peer.voted_for = None
                peer.state = "Follower"
            up_to_date = (n.last_term > peer.last_term) or (
                n.last_term == peer.last_term and n.last_index >= peer.last_index
            )
            if up_to_date and (peer.voted_for is None or peer.voted_for == n.id):
                peer.voted_for = n.id
                peer.timer = 0
                votes += 1
        if votes >= self.quorum():
            n.state = "Leader"
            n.leader = n.id
            n.next_index = {pid: n.last_index + 1 for pid in self.ids if pid != n.id}
            n.match_index = {pid: 0 for pid in self.ids if pid != n.id}
            print(f"t={self.tick}: {n.id} 当选 Leader（term={n.term}，得票 {votes}/{len(self.ids)}）")
        else:
            print(f"t={self.tick}: {n.id} 发起选举（term={n.term}）仅得 {votes}/{len(self.ids)} 票，未达多数派")

    def submit(self, leader_id: str, cmd: str) -> None:
        leader = self.nodes[leader_id]
        if leader.state != "Leader":
            raise RuntimeError(f"{leader_id} 当前不是 Leader")
        leader.log.append(Entry(leader.term, cmd))
        print(f"t={self.tick}: 向 {leader.id} 提交 {cmd}（index={leader.last_index}, term={leader.term}）")

    def _replicate(self, leader: Node, peer: Node) -> None:
        if peer.term > leader.term:
            print(f"t={self.tick}: 旧 Leader {leader.id}（term={leader.term}）见到更高 term={peer.term}，退位为 Follower")
            leader.state = "Follower"
            leader.term = peer.term
            leader.voted_for = None
            leader.timer = 0
            leader.leader = None
            return
        next_idx = leader.next_index.get(peer.id, leader.last_index + 1)
        prev_idx = next_idx - 1
        prev_term = leader.log[prev_idx].term if prev_idx >= 0 else 0
        if prev_idx > peer.last_index or (prev_idx >= 0 and peer.log[prev_idx].term != prev_term):
            leader.next_index[peer.id] = max(1, next_idx - 1)  # 回退重试
            return
        for offset, entry in enumerate(leader.log[next_idx:]):
            idx = next_idx + offset
            if idx <= peer.last_index:
                if peer.log[idx].term != entry.term:
                    del peer.log[idx:]  # 冲突：截断 follower 的未提交尾部
                    peer.log.append(entry)
            else:
                peer.log.append(entry)
        peer.term = leader.term
        peer.voted_for = None
        peer.state = "Follower"
        peer.leader = leader.id
        peer.timer = 0
        matched = leader.last_index
        peer.commit_index = max(peer.commit_index, min(leader.commit_index, matched))
        leader.match_index[peer.id] = max(leader.match_index.get(peer.id, 0), matched)
        leader.next_index[peer.id] = matched + 1

    def _advance_commit(self, leader: Node) -> None:
        for idx in range(leader.last_index, leader.commit_index, -1):
            if leader.log[idx].term != leader.term:
                continue  # current-term commit 规则：只直接提交当前任期条目
            count = 1
            for pid in self.ids:
                if pid == leader.id:
                    continue
                if self.connected(leader.id, pid) and leader.match_index.get(pid, 0) >= idx:
                    count += 1
            if count >= self.quorum():
                leader.commit_index = idx
                print(f"t={self.tick}: {leader.id} 提交至 index={idx}（当前任期条目，{count}/{len(self.ids)} 副本）")
                break


def run_raft_scenario() -> RaftCluster:
    nodes = [
        Node("N1", timeout=4),
        Node("N2", timeout=7),
        Node("N3", timeout=5),
        Node("N4", timeout=9),
        Node("N5", timeout=11),
    ]
    cluster = RaftCluster(nodes)
    n1, n3 = nodes[0], nodes[2]

    # 阶段 1：正常选主并提交 3 条日志
    for _ in range(4):
        cluster.step()
    assert n1.state == "Leader"
    for cmd in ["x=1", "x=2", "x=3"]:
        cluster.submit("N1", cmd)
        for _ in range(2):
            cluster.step()
    assert n1.commit_index == 3
    print(f"[阶段1] N1 提交完成: commit={n1.commit_index}, 日志={[e.cmd for e in n1.log[1:]]}")

    # 阶段 2：分区 {N1,N2} | {N3,N4,N5}；旧 Leader 只能把 x=4 复制给 N2，无法提交
    cluster.isolated = {"N1", "N2"}
    print(f"t={cluster.tick}: [网络分区] {{N1, N2}} 与 {{N3, N4, N5}} 失联")
    cluster.submit("N1", "x=4")
    for _ in range(2):
        cluster.step()
    assert n1.commit_index == 3 and n1.log[4].cmd == "x=4"
    print(f"[阶段2] N1 把 x=4 复制到 N2，但 commit_index 仍为 {n1.commit_index}（2/5 副本，不能提交）")

    # 阶段 3：多数派一侧超时，N3 当选 term=2 的新 Leader
    for _ in range(7):
        cluster.step()
        if n3.state == "Leader":
            break
    assert n3.state == "Leader" and n3.term == 2
    print(f"[阶段3] 多数派一侧选出新 Leader: N3（term={n3.term}）；旧 Leader N1 仍停留在 term={n1.term}")

    # 阶段 4：新 Leader 在当前任期提交 x=5
    cluster.submit("N3", "x=5")
    for _ in range(3):
        cluster.step()
    assert n3.commit_index == 4
    print(f"[阶段4] N3 提交 x=5 至 index=4，日志={[e.cmd for e in n3.log[1:]]}")

    # 阶段 5：网络恢复；旧 Leader 退位，N3 把 x=5 同步到 N1/N2 并覆盖未提交的 x=4
    cluster.isolated = None
    print(f"t={cluster.tick}: [网络恢复] 全集群重新连通")
    for _ in range(5):
        cluster.step()

    # 验收断言
    logs = {n.id: [(e.term, e.cmd) for e in n.log[1:]] for n in cluster.nodes.values()}
    assert len({tuple(v) for v in logs.values()}) == 1, logs
    assert all(n.commit_index == 4 for n in cluster.nodes.values())
    assert all("x=4" not in [e.cmd for e in n.log[1:]] for n in cluster.nodes.values())
    assert all("x=5" in [e.cmd for e in n.log[1:]] for n in cluster.nodes.values())
    print(f"[验收] 五节点日志完全一致: {logs['N1']}")
    print("[验收] 已提交 x=1,2,3,5 全部保留；未提交的 x=4 被新 Leader 的 x=5 覆盖；N1 已退位")
    return cluster


def main() -> None:
    print("=== 实验 1：一致性哈希 vs 普通取模（10,000 键，3 节点扩 4 节点） ===")
    sharding_demo()
    print("\n=== 实验 2：Snowflake 发号与时钟回拨 ===")
    snowflake_demo()
    print("\n=== 实验 3：5 节点 Raft 选主/复制/分区/退位 ===")
    run_raft_scenario()
    print("\n[全部通过] 分片、发号、共识三个实验均满足验收断言")


if __name__ == "__main__":
    main()
```

### 关键代码 2：`test_lab.py`（把验收写成测试）

```python
import contextlib
import io
import unittest

from lab import ConsistentHashRing, FakeClock, Snowflake, decode_id, run_raft_scenario


class TestSharding(unittest.TestCase):
    def test_ring_migration_far_below_modulo(self):
        keys = [f"user:{i}" for i in range(3000)]
        ring3 = ConsistentHashRing(["db-1", "db-2", "db-3"], vnodes=100)
        ring4 = ConsistentHashRing(["db-1", "db-2", "db-3", "db-4"], vnodes=100)
        before = [ring3.get_node(k) for k in keys]
        after = [ring4.get_node(k) for k in keys]
        moved_ring = sum(a != b for a, b in zip(before, after))
        moved_mod = sum((i % 3) != (i % 4) for i in range(len(keys)))
        self.assertLess(moved_ring, moved_mod // 2)          # 一致性哈希迁移远小于取模
        self.assertLess(moved_ring / len(keys), 0.35)        # 理论约 1/4
        self.assertGreater(moved_mod / len(keys), 0.60)      # 理论约 3/4

    def test_ring_is_deterministic(self):
        r1 = ConsistentHashRing(["a", "b", "c"])
        r2 = ConsistentHashRing(["a", "b", "c"])
        self.assertEqual(r1.get_node("user:42"), r2.get_node("user:42"))


class TestSnowflake(unittest.TestCase):
    def test_same_ms_unique_and_bits(self):
        clock = FakeClock(Snowflake.EPOCH_MS + 5000)
        gen = Snowflake(worker_id=7, clock=clock)
        ids = [gen.next_id() for _ in range(1000)]
        self.assertEqual(len(set(ids)), 1000)                # 同毫秒 1000 个不重复
        for sid in ids:
            d = decode_id(sid)
            self.assertEqual(d["worker"], 7)
            self.assertEqual(d["ms"], Snowflake.EPOCH_MS + 5000)
        self.assertEqual([decode_id(i)["seq"] for i in ids], list(range(1000)))

    def test_rollback_guard(self):
        clock = FakeClock(Snowflake.EPOCH_MS + 5000)
        gen = Snowflake(worker_id=1, clock=clock)
        gen.next_id()
        clock.ms -= 3
        self.assertIsInstance(gen.next_id(), int)            # 小回拨继续发号
        clock.ms -= 100
        with self.assertRaises(RuntimeError):                # 大回拨拒绝
            gen.next_id()


class TestRaft(unittest.TestCase):
    def test_committed_entries_survive_partition(self):
        with contextlib.redirect_stdout(io.StringIO()):
            cluster = run_raft_scenario()
        logs = {n.id: [(e.term, e.cmd) for e in n.log[1:]] for n in cluster.nodes.values()}
        self.assertEqual(len({tuple(v) for v in logs.values()}), 1)   # 五节点日志一致
        cmds = [cmd for _, cmd in logs["N1"]]
        self.assertEqual(cmds, ["x=1", "x=2", "x=3", "x=5"])           # 已提交保留，未提交被覆盖
        self.assertNotIn("x=4", cmds)
        for n in cluster.nodes.values():
            self.assertEqual(n.commit_index, 4)
        self.assertEqual(cluster.nodes["N1"].state, "Follower")       # 旧 Leader 已退位


if __name__ == "__main__":
    unittest.main()
```

### 运行输出与解读

`python3 lab.py` 预期输出（与代码中的断言一致；不同 Python 版本输出格式一致）：

```text
=== 实验 1：一致性哈希 vs 普通取模（10,000 键，3 节点扩 4 节点） ===
3 节点负载分布: {'db-1': 3408, 'db-2': 2929, 'db-3': 3663}
一致性哈希 3->4 迁移: 2065 (20.65%)
普通取模   3->4 迁移: 7498 (74.98%)

=== 实验 2：Snowflake 发号与时钟回拨 ===
同毫秒发 100 个 ID 均唯一；worker=7，seq 0 -> 99
回拨 3ms（<=5）继续发号，seq=100，未重复
回拨 100ms（>5）拒绝发号: 时钟回拨 103 ms，拒绝发号并告警

=== 实验 3：5 节点 Raft 选主/复制/分区/退位 ===
t=4: N1 当选 Leader（term=1，得票 5/5）
t=4: 向 N1 提交 x=1（index=1, term=1）
t=5: N1 提交至 index=1（当前任期条目，5/5 副本）
t=6: 向 N1 提交 x=2（index=2, term=1）
t=7: N1 提交至 index=2（当前任期条目，5/5 副本）
t=8: 向 N1 提交 x=3（index=3, term=1）
t=9: N1 提交至 index=3（当前任期条目，5/5 副本）
[阶段1] N1 提交完成: commit=3, 日志=['x=1', 'x=2', 'x=3']
t=10: [网络分区] {N1, N2} 与 {N3, N4, N5} 失联
t=10: 向 N1 提交 x=4（index=4, term=1）
[阶段2] N1 把 x=4 复制到 N2，但 commit_index 仍为 3（2/5 副本，不能提交）
t=14: N3 当选 Leader（term=2，得票 3/5）
[阶段3] 多数派一侧选出新 Leader: N3（term=2）；旧 Leader N1 仍停留在 term=1
t=14: 向 N3 提交 x=5（index=4, term=2）
t=15: N3 提交至 index=4（当前任期条目，3/5 副本）
[阶段4] N3 提交 x=5 至 index=4，日志=['x=1', 'x=2', 'x=3', 'x=5']
t=17: [网络恢复] 全集群重新连通
t=18: 旧 Leader N1（term=1）见到更高 term=2，退位为 Follower
[验收] 五节点日志完全一致: [(1, 'x=1'), (1, 'x=2'), (1, 'x=3'), (2, 'x=5')]
[验收] 已提交 x=1,2,3,5 全部保留；未提交的 x=4 被新 Leader 的 x=5 覆盖；N1 已退位

[全部通过] 分片、发号、共识三个实验均满足验收断言
```

`python3 -m unittest -v test_lab` 预期输出（5 个用例全部 `ok`）：

```text
test_committed_entries_survive_partition (test_lab.TestRaft.test_committed_entries_survive_partition) ... ok
test_ring_is_deterministic (test_lab.TestSharding.test_ring_is_deterministic) ... ok
test_ring_migration_far_below_modulo (test_lab.TestSharding.test_ring_migration_far_below_modulo) ... ok
test_rollback_guard (test_lab.TestSnowflake.test_rollback_guard) ... ok
test_same_ms_unique_and_bits (test_lab.TestSnowflake.test_same_ms_unique_and_bits) ... ok

----------------------------------------------------------------------
Ran 5 tests in 0.050s

OK
```

（`Ran 5 tests in ...` 的耗时随机器而异，看到 `OK` 即通过。）

**怎么读实验 3 的输出**：`t=10` 分区后，N1 把 `x=4` 复制给 N2，`matchIndex` 只有 2 个副本，达不到 Q=3，所以 `commit_index` 停在 3；`t=14` 多数派一侧 N3（term=2）当选并提交 `x=5`（索引 4、term=2），因为它是**当前 term** 的条目，可以凭 3/5 副本直接提交；`t=18` 网络恢复后，N1 发现 N3 的 term=2 更高，先退位，随后 N3 把 `x=5` 复制给 N1/N2，N1/N2 在索引 4 处发现旧的 term=1 的 `x=4` 与新日志冲突，截断后写入 `x=5`。最终 `x=4` 消失而 `x=1,2,3,5` 保留——这就是「未提交日志可被覆盖、已提交日志不丢」的最小实证。

### 验收标准

- **实验 1**：`lab.py` 输出中一致性哈希迁移率 < 35%、普通取模迁移率 > 60%，两者差距至少 2 倍；你能解释「为什么不是只搬 1/4 给新机器」以及虚拟节点 K 的作用。
- **实验 2**：1000 个同毫秒 ID 唯一、`worker=7`、`seq` 连续；回拨 3 ms 不报错、回拨 100 ms 抛 `RuntimeError`；你能说出 `EPOCH_MS`、41/10/12 位宽与回拨阈值 5 ms 的含义，以及 `worker_id` 冲突会怎样。
- **实验 3**：五节点最终日志完全一致且为 `[(1,'x=1'), (1,'x=2'), (1,'x=3'), (2,'x=5')]`；`x=4` 在任何节点都不存在；五节点 `commit_index=4`；N1 最终为 `Follower`；`unittest` 5 个用例全 `ok`。
- **能讲清安全性**：不看代码，向别人解释三个问题——① N1 为什么不能提交 `x=4`（2/5 未达多数派）；② N3 为什么能提交 `x=5`（当前 term + 3/5）；③ `x=4` 为什么可以被覆盖而 `x=1,2,3` 不会丢（后者是已提交前缀，日志新旧规则 + current-term 提交保证新 Leader 必含它们）。
- **测试不是摆设**：能说明每条断言在验证哪条性质；若把 `_advance_commit` 里的 `if leader.log[idx].term != leader.term: continue` 删掉，实验 3 的断言是否还能通过？为什么在更复杂的故障序列下会出问题？（提示：本场景的 `x=4` 在旧 term 上只有 2 副本，即便没有 current-term 规则也不会被 N1 提交；需要构造论文图 8 的反例才能暴露风险。）
- **边界认知**：这是教学模拟，不是生产 Raft——消息同步无网络延迟/丢包、日志不持久化、未实现快照/成员变更/PreVote/批处理、选举是确定性超时。真实系统（etcd、TiKV）还需要处理 RPC 重试、磁盘 fsync、fsync 延迟、反向代理、Multi-Raft 分片等；别把仿真结论直接当生产参数。

### 可选扩展

- **网络故障注入**：给 `step()` 加随机丢包/延迟，让 `RequestVote`/`AppendEntries` 有概率丢失，观察选举耗时、选票瓜分、重试与日志回退次数；统计 `leader_changes`。
- **持久化与重启**：给 `Node` 加 `save_state()`/`load_state()`，把 `term`、`voted_for`、`log`、`commit_index` 落盘；模拟 follower 崩溃重启后是否还能正确投票与补日志（对应 Raft 的持久化要求）。
- **论文图 8 反例**：手工构造「旧 term 条目在多数派但未提交」的场景，分别启用/关闭 current-term 提交规则，观察已提交条目是否会被覆盖，把过程写进 README 作为演练记录。
- **端到端订单分片**：用 `Snowflake` 生成订单 ID，用 `ConsistentHashRing` 按 `user_id` 路由到 4 个「逻辑分片」，模拟 1000 笔下单、查单，统计跨分片比例与路由耗时；再加「扩到 5 个分片」观察数据迁移与 ID 不冲突。
- **Outbox 投递模拟**：用 SQLite/内存表建 `outbox_event` 与 `processed_event`，模拟投递器崩溃、重复发送、消费端重复，验证「至少一次投递 + 幂等消费 = 恰好一次业务效果」，并加入对账脚本统计漏发/重发。
- **Prometheus 指标**：给 `RaftCluster` 增加 `leader_changes`、`commit_index`、`term`、`max_replication_lag` 指标，输出成一行 JSON，模拟监控面板抓取；对比「3 节点 vs 5 节点」「同城 vs 跨城 RTT」下的提交延迟。

## 本章小结

- **复制解决高可用与读扩展**：`ROW` Binlog + GTID 是工程基线；半同步 `AFTER_SYNC` 保证「返回成功时至少一个从库收到」，`AFTER_COMMIT` 有幽灵提交窗口；主从延迟优先查大事务、回放线程与 DDL，业务用读己之写/强制主库读/并行回放兜底。
- **分片解决容量与写入扩展**：取模扩容要搬约 `n/(n+1)`，一致性哈希期望只搬 `1/(n+1)`；虚拟节点把倾斜方差压下来，迁移要限速、双写、校验；分片键要贯穿查询，跨分片 JOIN/分页尽量从设计上避开。
- **Snowflake 解决全局趋势递增 ID**：1+41+10+12 位，约 69.7 年、1024 节点、单节点 409.6 万/秒；位宽按业务反推；`worker_id` 必须全局唯一、时钟大回拨必须拒绝发号，小回拨等待或沿用。
- **CAP/PACELC 是选型语言**：分区时在 C 与 A 之间取舍，正常时在延迟与一致之间取舍；订单/库存/账务偏 CP，注册/配置/Feeds 偏 AP；2PC/3PC 少用，TCC 用于核心资金，SAGA 用于长流程，本地消息表/事务消息 + 幂等是大多数业务的默认解。
- **Raft 的安全性来自三条约束**：每 term 一票 + 多数派交集 → 每任期至多一个 Leader；日志新旧比较 → 新 Leader 必含已提交日志；current-term 提交 → 旧 term 条目不被后续覆盖。旧 Leader 见高 term 立即退位，分区期间少数派无法提交。
- **遇到问题先查哪里**：复制看 `SHOW REPLICA STATUS` 与 GTID/错误日志；半同步看 `rpl_semi_sync%` 变量/状态与降级计数；Raft/etcd 看 `endpoint status` 的 Leader/Term/Index 与 leader 变更、WAL fsync 延迟；发号看 `chronyc tracking` 与 `worker_id`；outbox 看 `status` 积压、`retry_count` 与 `processed_event` 去重表；分片看执行计划与路由日志，别让查询全分片广播。

回顾整个《数据库》系列 8 章，我们一路打通了**逻辑抽象（关系代数/范式/SQL）→ 物理存储（页布局/行格式/Buffer Pool）→ 加速引擎（B+ 树/优化器/EXPLAIN）→ 并发可靠性（WAL/ARIES/MVCC/锁）→ 分布式架构（复制/分片/共识）**的全栈闭环。下次遇到慢 SQL、死锁报警或分片架构评审时，愿你都能直抵最底层的字节、页与时钟，从容破局。

## 动手练习与思考题

1. **Snowflake 位域改造**：某全球 IoT 平台希望使用 64 位 Snowflake ID，要求每秒支持单节点写入高达 `800 万`条消息，但最多只需接入 `64` 台采集节点。请问应该如何重新划分 `[时间戳 | 机器位 | 序列号]` 位域？改造后的时间跨度还剩多少年？

<details>
<summary>参考答案与解题思路</summary>

1. 最多 64 台节点 → 机器位仅需 $\log_2 64 = \mathbf{6\text{ bit}}$（相比标准 10 bit 省出 4 bit）。
2. 每秒 800 万条 = 每毫秒 8,000 条 → 12 bit（4096/ms）不够，需要 $\mathbf{13\text{ bit}}$（单机每毫秒 `8192` 条 = **819.2 万/s**）。
3. 剩余时间戳位：$63 - 6 - 13 = \mathbf{44\text{ bit}}$！
4. 新时间跨度：$2^{44}\text{ ms} = 8 \times 2^{41}\text{ ms} \approx 8 \times 69.68 = \mathbf{557.4}$ 年！
   最终位域：`1 bit (0) + 44 bit 时间戳 + 6 bit 机器 ID + 13 bit 序列号`。

补充：时间跨度是按相对 epoch 的差值算的，选 epoch 时要留足业务生命周期；`worker_id` 只有 64 个，容器多副本/多机房时要严格分配，否则同毫秒同 worker 的序列用尽后会出现重复或等待。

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

4. **半同步配置与故障切换**：某核心订单库配置了半同步复制 + `rpl_semi_sync_master_wait_point = AFTER_COMMIT`。大促期间主库在返回一笔「下单成功」后立即宕机，切到从库后发现这笔订单不存在。请解释原因、指出配置应如何修改，并说明即使改成 `AFTER_SYNC` 为什么仍需要业务幂等与对账。

<details>
<summary>参考答案与解题思路</summary>

- **原因**：`AFTER_COMMIT` 的时序是「主库先提交引擎事务并让客户端可见/返回成功 → 再把 Binlog 发给从库并等 ACK」。如果主库在这笔事务的 Binlog 到达从库之前宕机，从库没有这条记录，而客户端已经收到成功——这就是「幽灵提交」。半同步此时没有保护到「已返回成功」的边界。
- **修改**：改为 `rpl_semi_sync_master_wait_point = AFTER_SYNC`（5.7+ 默认，推荐），即 Binlog 刷盘并收到至少一个从库 ACK 后再提交引擎事务、再返回客户端。这样返回成功的事务至少在「主库 + 一个从库」上存在，切到一个数据最新的从库就能查到。
- **仍需幂等与对账的原因**：① 半同步只保证「至少一个从库」，若该从库随后也故障、或切换选了另一个落后从库，仍可能丢；② 半同步超时会降级为异步，降级期间没有保证；③ 切换瞬间可能有「客户端超时但事务已提交」或「事务已提交但从库未同步」的未知状态；④ 全同步/组复制/MGR 也不是零运维成本，网络分区时仍有可用性与一致性权衡。因此工程上必须：切换时选 GTID/位点最新的从库、核对 `gtid_executed`；业务写接口用唯一业务单号幂等；建立订单/支付/库存对账与补偿任务；对关键状态机用查询确认而不是只看接口返回。
- **加分**：说明 `AFTER_SYNC` 仍可能因超时降级而丢数据，可评估 MGR/共识存储或在业务层用「先落库 + 异步确认」来明确语义；切换后跑 `pt-table-checksum`/GTID 对比并修复不一致。

</details>
