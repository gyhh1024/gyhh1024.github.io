---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: databases
series_order: 3
series_title: 数据库
tags: [数据库, B+树, 索引, LSM-Tree]
title: 数据库 03 · B+ 树索引原理、分裂合并与代价计算
summary: 从磁盘 I/O 定量模型出发对比 B 树、B+ 树与 LSM-Tree，精确计算 16KB 页 3 层 B+ 树千万级容量，剖析页分裂、聚簇/覆盖索引、最左前缀、ICP/MRR 与十大失效场景。
---

## 本章目标与前置知识

完成本章学习后，你应该能够：

- 用磁盘寻道、旋转延迟与传输时间模型，定量解释为何数据库偏爱矮胖的 B+ 树而非红黑树；
- 对比 B 树、B+ 树与 LSM-Tree 在读放大、写放大与空间放大上的工程权衡；
- 精确计算 InnoDB 16KB 页非叶子扇出与叶子行容量，推导 2/3/4 层 B+ 树能容纳的数据量级；
- 绘出聚簇索引、二级索引、回表与覆盖索引的查询路径，说明联合索引 `(a, b, c)` 的最左前缀原则及范围截断边界；
- 解释索引下推（ICP）与多范围读（MRR）的优化本质，并快速识别与改写十大索引失效 SQL。

前置知识：已掌握《数据库 02》的 InnoDB 16KB 数据页七区结构（可用空间约 16256 B）与行格式开销。

## 磁盘 I/O 定量模型与索引结构演进

在内存中遍历 1000 万个节点只需要微秒级别，但在持久化存储上，一次读写的耗时完全由 **I/O 次数与访问模式**决定。一次完整磁盘页读取延迟可建模为：

$$
T_{\text{io}} = T_{\text{seek}} + T_{\text{rot}} + \frac{P}{B_{\text{seq}}}
$$

| 存储介质 | 寻道 + 旋转延迟 | 16KB 传输时间 | 随机 16KB 读延迟 | 顺序读带宽 |
| :--- | :--- | :--- | :--- | :--- |
| 7200 RPM HDD | $9\text{ ms} + 4.17\text{ ms}$ | $0.1\text{ ms}$ | $\approx 13.3\text{ ms}$ | $\approx 160\text{ MB/s}$ |
| 企业级 NVMe SSD | $0$ | $\approx 0.005\text{ ms}$ | $\approx 0.08\text{ ms}$ | $\approx 3\text{ GB/s}$ |

这解释了为什么即便在全闪存时代，降低随机页 I/O 次数依然是索引设计的头等大事。对比五种经典数据结构（设数据规模 $N = 10^7$）：

1. **有序数组**：二分查找只需 $O(\log_2 N)$，但中间插入需要搬移 $O(N)$ 数据，完全无法承受在线写入。
2. **哈希表（Hash Index）**：等值点查 $O(1)$，但哈希打散了键的偏序关系，**不支持范围查询（`BETWEEN`/`<`/`>`）、排序（`ORDER BY`）与前缀匹配**（InnoDB 仅在内部对热点页自动建立 Adaptive Hash Index）。
3. **AVL / 红黑树（二叉平衡树）**：树高 $h \approx \log_2(10^7) \approx 24$ 层，最坏触发 24 次随机磁盘 I/O；HDD 上单次查询耗时长达 `24 × 13 ms ≈ 312 ms`。
4. **B 树 vs B+ 树**：B 树把整行数据（payload）塞进**每一个内部节点和叶子节点**，导致内部节点扇出骤降、树高变高，且范围查询必须做昂贵的中序递归回溯；**B+ 树**规定非叶子节点**只存索引键 + 子页指针**，全部真实数据仅存在叶子节点，并用双向链表串联所有叶子页。于是扇出飙升至近千，范围查询只需定位起点后沿叶子链表顺序扫读。
5. **LSM-Tree（Log-Structured Merge Tree）**：RocksDB、LevelDB、Cassandra、ClickHouse 的核心结构。它将所有随机写入转为内存 `MemTable` + 磁盘顺序追加 `WAL`，攒满后刷为不可变 `SSTable` 文件，后台异步分层归并（Compaction），并借助布隆过滤器（Bloom Filter）减少无效文件读。

三者的**放大系数**（RUM 猜想：读、写、空间三者难以同时最小）对比鲜明：

| 指标 | B+ 树（原地更新） | LSM-Tree（追加写） |
| :--- | :--- | :--- |
| 读放大（Read Amp） | 极低（精确 $h$ 次页读，点查稳定） | 较高（需检查 MemTable 与多层 SSTable，靠 Bloom Filter 缓解） |
| 写放大（Write Amp） | 较高（改 1 行需刷写整张 16KB 页，加 Doublewrite 与 Redo） | 较低至中等（Leveled Compaction 约 $10\sim 30\times$，但全为**顺序写**） |
| 空间放大（Space Amp） | 中等（页分裂造成约 30% 内部空洞） | 较高（多层并存旧版本与 Tombstone 删除标记） |
| 最优场景 | 读多写少、强点查尾延迟敏感的 OLTP | 写密集型时序、日志、KV 存储 |

## 16KB 页容量与 3 层 B+ 树千万级行数精确算账

让我们抛弃“大约两千万”的模糊口号，用《数据库 02》的字节账本亲手算一遍 **InnoDB 16KB 页**的 B+ 树容量。

扣除 File Header（38B）、Page Header（56B）、Infimum/Supremum（26B）、File Trailer（8B），单个页可用于记录与目录的空间为：

$$
S_{\text{usable}} = 16384 - 38 - 56 - 26 - 8 = 16256\text{ B}
$$

**1. 非叶子节点（目录页）扇出 $F$**：假设主键为 `BIGINT`（8 字节），子页号指针 `FIL_PAGE_INDEX` 为 4 字节，加上 5 字节记录头，每条目录项严格占 $8 + 4 + 5 = 17$ 字节（若计入每 6 条记录约 2B 的槽位均摊，约 `17.33 B`）。

$$
F_{\max} = \left\lfloor \frac{16256}{17} \right\rfloor = 956
$$

（很多教材按 `8B 键 + 6B 指针 = 14B` 估算得出 $F \approx 1161$；采用含 5B 记录头的真实值则约为 **956**，按实际常见填充率 70% 折算约为 **669**。）

**2. 叶子节点行容量 $L$**：假设单条聚簇索引行（含 5B 头 + 13B 隐藏列 + 用户列）为 $R$ 字节，填充率 $\alpha$ 取 $0.9$（顺序自增插入）或 $0.7$（随机插入）：

$$
L = \left\lfloor \frac{16256 \cdot \alpha}{R} \right\rfloor
$$

代入计算不同树高（设总行数 $N = F^{h-1} \cdot L$）：

| 树高 $h$ | 单行 $R$ | 填充率 $\alpha$ | 内部扇出 $F$ | 单叶行数 $L$ | 总容纳行数 $N$ |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 2 层 | 1000 B | 90% | 956 | 14 | **13,384 行** |
| 3 层 | 1000 B | 90% | 956 | 14 | **12,795,104 行（约 1280 万）** |
| 3 层 | 1000 B | 70% | 669 | 11 | **4,923,171 行（约 492 万）** |
| 3 层 | 200 B | 90% | 956 | 73 | **66,717,328 行（约 6672 万）** |
| 3 层 | 200 B | 70% | 669 | 56 | **25,063,416 行（约 2506 万）** |
| 4 层 | 1000 B | 70% | 669 | 11 | **32.9 亿行** |

> [!TIP]
> 顺便算出总空间消耗：即便是一张 1000 万行、每行 1KB 的大表（体积 ~10GB），它的**所有非叶子目录页**只有 $1 + 956 = 957$ 页，仅占 $957 \times 16\text{ KB} \approx \mathbf{15\text{ MB}}$！它们常年稳居 Buffer Pool 内存之中，因此 3 层 B+ 树查询在热库上通常**只需 1 次叶子页磁盘 I/O**（冷库最多 3 次）。而二级索引叶子页只存 `8B 索引键 + 8B 主键 + 5B 头 = 21 B`，单页能塞下 $\lfloor 16256 \times 0.9 / 21 \rfloor = \mathbf{696}$ 条记录，极其紧凑！

## 节点分裂、页填充率与自增主键 vs UUID

当向已满的叶子页插入一条新记录时，B+ 树必须执行**页分裂（Page Split）**；反之，当删除导致相邻页使用率过低（InnoDB 默认低于 50% 阈值 `MERGE_THRESHOLD`）时触发**页合并（Merge）**。

这里隐藏着一个极易被教科书误导的工程细节：

- **朴素教科书 50/50 分裂**：不论新键落在何处，只要页满就从正中间切开，一半留在原页、一半搬进新页。如果主键是**单调递增**（1, 2, 3, ...），原页永远只保留前 50% 且**再也不会有小于切分点的新键插进来**，导致所有左侧旧页的填充率永久锁定在 **50% 左右**，浪费一半磁盘和 Buffer Pool！
- **InnoDB 顺序插入优化**：InnoDB 在 `Page Header` 中记录了 `PAGE_LAST_INSERT` 与 `PAGE_DIRECTION`（`PAGE_RIGHT` / `PAGE_LEFT`）以及连续同向计数。检测到连续向右递增插入时，**直接把新记录放入全新空页（不搬动旧页！）**，让旧页填充率保持在 **93%~100%**（仅预留 1/16 空间给可能的原地更新）。
- **UUIDv4 / 随机主键灾难**：完全无序的主键必然让新记录随机砸向任意中间页，触发高频 **50/50 分裂**（理论平均填充率仅 $\ln 2 \approx 69.3\%$），同时随机写打散 Buffer Pool 命中率，造成严重的空间碎片与写放大。若业务必须用分布式全局唯一 ID，应改用**趋势递增**的 Snowflake ID（第 8 章）或 UUIDv7。

## 聚簇索引、二级索引、回表与覆盖索引

InnoDB 中数据本身就是索引，两者合二为一：

- **聚簇索引（Clustered Index）**：每张表**有且仅有 1 棵**。叶子节点直接存储**完整行记录**。主键选定规则：显式 `PRIMARY KEY` → 第一个所有列均 `NOT NULL` 的 `UNIQUE INDEX` → InnoDB 自动生成的隐藏 6B 自增 `DB_ROW_ID`。
- **二级索引（Secondary Index / 非聚簇索引）**：叶子节点只存储 **`(索引列值, 聚簇索引主键值)`**，不存整行数据。（为何不存物理磁盘地址指针？因为页分裂会改变记录所在页号，存主键值让二级索引免于随分裂全量重写！）
- **回表（Bookmark Lookup）**：通过二级索引命中目标主键值后，再拿着主键值去聚簇索引从根到叶二次检索完整行数据。
- **覆盖索引（Covering Index）**：如果 `SELECT` 所需的全部列都已经包含在该二级索引的键值对与附加主键中，InnoDB **直接返回叶子页数据，省去回表 I/O**（`EXPLAIN` 的 `Extra` 列出现 `Using index`）。

```svg
<!-- caption: 图 3-1：聚簇索引、二级索引回表路径与覆盖索引零回表对比 -->
<svg viewBox="0 0 760 325" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <defs>
    <marker id="arr-3-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-3-1-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr-3-1-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="325" rx="10" fill="var(--svg-bg)"/>

  <!-- 左侧：二级索引 B+ 树 idx_email(email) -->
  <rect x="24" y="24" width="320" height="236" rx="8" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="184" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-teal)">二级索引 B+ 树：idx_email (email)</text>

  <!-- 根节点 -->
  <rect x="116" y="64" width="136" height="34" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="184" y="85" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">['c@..', 'm@..']</text>

  <!-- 箭头到叶子 -->
  <line x1="150" y1="98" x2="100" y2="132" stroke="var(--svg-teal)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>
  <line x1="218" y1="98" x2="262" y2="132" stroke="var(--svg-teal)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>

  <!-- 叶子页 -->
  <rect x="42" y="135" width="128" height="62" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="106" y="154" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">'a@..' → id=42</text>
  <text x="106" y="171" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">'b@..' → id=17</text>
  <text x="106" y="188" text-anchor="middle" font-size="10" fill="var(--svg-muted)">仅含索引列 + PK</text>

  <rect x="198" y="135" width="128" height="62" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="262" y="154" text-anchor="middle" font-size="10.5" font-weight="700" font-family="monospace" fill="var(--svg-ink)">'g@..' → id=105</text>
  <text x="262" y="171" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">'k@..' → id=88</text>
  <text x="262" y="188" text-anchor="middle" font-size="10" fill="var(--svg-green)">命中目标！</text>

  <!-- 叶子双向链表 -->
  <line x1="170" y1="166" x2="198" y2="166" stroke="var(--svg-teal)" stroke-width="1.4"/>

  <!-- 覆盖索引直接返回 -->
  <path d="M 262 197 L 262 230 L 184 230" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr-3-1-g)"/>
  <rect x="42" y="216" width="142" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="113" y="234" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-green)">SELECT id, email → 直接返回!</text>

  <!-- 右侧：聚簇索引 B+ 树 PRIMARY(id) -->
  <rect x="416" y="24" width="320" height="236" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="576" y="48" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-accent)">聚簇索引 B+ 树：PRIMARY (id)</text>

  <!-- 根节点 -->
  <rect x="508" y="64" width="136" height="34" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="576" y="85" text-anchor="middle" font-size="11" font-family="monospace" fill="var(--svg-ink)">[id=50, id=100]</text>

  <line x1="542" y1="98" x2="492" y2="132" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>
  <line x1="610" y1="98" x2="654" y2="132" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-3-1)"/>

  <rect x="434" y="135" width="128" height="62" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="498" y="156" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">id=17 | 完整行</text>
  <text x="498" y="176" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">id=42 | 完整行</text>

  <rect x="590" y="135" width="128" height="62" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="654" y="156" text-anchor="middle" font-size="10.5" font-weight="700" font-family="monospace" fill="var(--svg-ink)">id=105 | 完整行</text>
  <text x="654" y="174" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">含 name, age, phone</text>
  <text x="654" y="189" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">及 TRX_ID/ROLL_PTR</text>

  <line x1="562" y1="166" x2="590" y2="166" stroke="var(--svg-accent)" stroke-width="1.4"/>

  <!-- 回表路径箭头 -->
  <path d="M 326 152 C 380 152, 370 81, 505 81" fill="none" stroke="var(--svg-rose)" stroke-width="2" stroke-dasharray="5 3" marker-end="url(#arr-3-1-r)"/>
  <rect x="348" y="99" width="64" height="32" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="380" y="113" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)">回表</text>
  <text x="380" y="126" text-anchor="middle" font-size="9" fill="var(--svg-rose)">id=105</text>

  <!-- 底部总结条 -->
  <rect x="24" y="274" width="712" height="34" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="295" text-anchor="middle" font-size="11.5" fill="var(--svg-ink)">SELECT phone FROM user WHERE email='g@..' 需走左树 + 右树（回表产生随机 I/O）；SELECT id, email ... 只需左树（覆盖索引 Using index）</text>
</svg>
```

## 联合索引最左前缀、ICP 与 MRR

给表建立联合索引 `idx_abc(a, b, c)` 时，InnoDB **不会建三棵树**，而是建一棵按 `(a, b, c)` **字典序**排列的 B+ 树：先比 `a`；`a` 相等再比 `b`；`a`、`b` 都相等再比 `c`。这直接决定了**最左前缀原则（Leftmost Prefix Rule）**与**范围截断规则**。

```svg
<!-- caption: 图 3-2：联合索引 (a, b, c) 叶子页有序性及等值/范围截断示意 -->
<svg viewBox="0 0 760 230" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, sans-serif">
  <rect x="0" y="0" width="760" height="230" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">联合索引 idx_abc (a, b, c) 叶子节点按键字典序全局排列</text>

  <!-- 叶子节点条目方块 -->
  <g font-family="monospace" font-size="11.5" text-anchor="middle">
    <rect x="34"  y="46" width="84" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="76"  y="72" fill="var(--svg-muted)">(1, 1, 5)</text>

    <rect x="126" y="46" width="84" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="168" y="72" fill="var(--svg-muted)">(1, 2, 1)</text>

    <rect x="218" y="46" width="84" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="260" y="65" font-weight="700" fill="var(--svg-ink)">(2, 1, 9)</text>
    <text x="260" y="81" font-size="9.5" fill="var(--svg-green)">a=2, b=1</text>

    <rect x="310" y="46" width="84" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="352" y="65" font-weight="700" fill="var(--svg-ink)">(2, 2, 3)</text>
    <text x="352" y="81" font-size="9.5" fill="var(--svg-green)">c=3 ✓</text>

    <rect x="402" y="46" width="84" height="44" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
    <text x="444" y="65" font-weight="700" fill="var(--svg-ink)">(2, 2, 8)</text>
    <text x="444" y="81" font-size="9.5" fill="var(--svg-amber)">c=8 ✗</text>

    <rect x="494" y="46" width="84" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
    <text x="536" y="65" font-weight="700" fill="var(--svg-ink)">(2, 3, 3)</text>
    <text x="536" y="81" font-size="9.5" fill="var(--svg-green)">c=3 ✓</text>

    <rect x="586" y="46" width="84" height="44" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
    <text x="628" y="65" font-weight="700" fill="var(--svg-ink)">(2, 3, 7)</text>
    <text x="628" y="81" font-size="9.5" fill="var(--svg-amber)">c=7 ✗</text>

    <rect x="678" y="46" width="54" height="44" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="705" y="72" fill="var(--svg-muted)">(3,0,2)</text>
  </g>

  <!-- 范围括弧 -->
  <path d="M 218 98 L 218 106 L 670 106 L 670 98" fill="none" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="444" y="124" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)">WHERE a = 2 AND b &gt; 1 AND c = 3：仅 (a, b) 用于 B+ 树区间定位；c 序列局部无序 (3, 8, 3, 7)</text>

  <!-- 下方三栏卡片：ICP 与最左前缀对比 -->
  <rect x="34" y="142" width="218" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="143" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-green)">✓ 完整命中 (a, b, c)</text>
  <text x="143" y="182" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">a=2 AND b=2 AND c&gt;5</text>
  <text x="143" y="200" text-anchor="middle" font-size="10" fill="var(--svg-muted)">三列全部参与定位，顺序与条件顺序无关</text>

  <rect x="271" y="142" width="218" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
  <text x="380" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">△ 范围截断 + ICP 下推</text>
  <text x="380" y="182" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">a=2 AND b&gt;1 AND c=3</text>
  <text x="380" y="200" text-anchor="middle" font-size="10" fill="var(--svg-muted)">c 无法缩减扫描区间，但 ICP 在索引内滤掉 8/7</text>

  <rect x="508" y="142" width="218" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)"/>
  <text x="617" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)">✗ 跳过前导列</text>
  <text x="617" y="182" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">b=2 AND c=3</text>
  <text x="617" y="200" text-anchor="middle" font-size="10" fill="var(--svg-muted)">缺失 a，无法使用普通 B+ 树区间定位</text>
</svg>
```

如图 3-2 所示，MySQL 5.6+ 引入了两项大幅削减回表随机 I/O 的杀手锏：

- **ICP（Index Condition Pushdown，索引下推）**：针对 `WHERE a = 2 AND b > 1 AND c = 3`，虽然 `c = 3` 不能用于 B+ 树二分定位，但在没有 ICP 时，存储引擎必须把 `(2,2,3), (2,2,8), (2,3,3), (2,3,7)` 全部回表查出整行交给 Server 层过滤；开启 ICP 后，存储引擎**直接在二级索引叶子节点内判定 `c = 3`**，当场丢弃 `(2,2,8)` 和 `(2,3,7)`，回表 I/O 立刻砍半！（`Extra` 显示 `Using index condition`。）
- **MRR（Multi-Range Read，多范围读）**：二级索引按 `(email)` 排序，查出的主键 `id` 往往高度乱序（如 `105, 17, 88, 42`），逐个回表会引发大量随机磁盘 I/O。MRR 先把这批主键收集进 `read_rnd_buffer` **按主键排序为 `17, 42, 88, 105`**，再顺序批量回表，将随机 I/O 转化为近似顺序 I/O 并显著提高 Buffer Pool 局部命中率。

（补充：MySQL 8.0.13+ 还支持针对极低基数前导列的 **Index Skip Scan**，当 `a` 只有男/女两个值时优化器自动拆成 `a='M' AND b=2` 与 `a='F' AND b=2` 两段查索引，但不可依赖其替代合理的索引列顺序。）

## 索引失效十大场景与 SQL 改写

| # | 失效场景 | 典型反例 SQL | 推荐改写 / 修复 |
| :--- | :--- | :--- | :--- |
| 1 | 对索引列施加函数或表达式 | `WHERE YEAR(created_at) = 2026` | 改为范围：`created_at >= '2026-01-01' AND created_at < '2027-01-01'` |
| 2 | 索引列做算术运算 | `WHERE age + 1 = 30` | 移到常量侧：`WHERE age = 29` |
| 3 | 隐式类型转换（字符串列传数字） | `WHERE phone = 13800138000` | 等价于 `CAST(phone AS DOUBLE)`！加引号：`WHERE phone = '13800138000'` |
| 4 | 前导通配符模糊匹配 | `WHERE name LIKE '%澈'` | 仅右通配符 `'澈%'` 可走索引；全文检索改用 Elasticsearch / 全文索引 |
| 5 | 违反最左前缀原则 | 索引 `(a,b,c)` 仅查 `WHERE b=2` | 调整联合索引顺序（高选择性/等值列在前）或补建对应索引 |
| 6 | `OR` 连接非索引列 | `WHERE id = 1 OR remark = 'ok'` | 若 `remark` 无索引会退化全表扫描；补索引或拆为 `UNION ALL` |
| 7 | 跨表字符集/排序规则不一致 | `utf8mb4` 表 JOIN `utf8` 表 | 统一表/列 `CHARACTER SET` 与 `COLLATION`，消除隐式 `CONVERT` |
| 8 | 负向查询 `!=` / `NOT IN` / `IS NOT NULL` | `WHERE status != 0` | 若命中比例过高，优化器主动弃用；枚举较少时改写为 `IN (1, 2)` |
| 9 | 低选择性导致回表更贵 | 90% 行都是 `status = 1` | 优化器估算回表成本高于全表扫描（见第 4 章临界点），可联合高区分度列 |
| 10 | 范围条件截断后续索引列 | `WHERE a=1 AND b>5 AND c=3` | 把等值列放范围列前面，建索引 `(a, c, b)`（注意 `>=`/`<=` 在 MySQL 里同样往往截断后续列，但有时 `IN` 或 ICP 可缓解） |

## 完整可运行代码：手写 B+ 树对比顺序 vs 随机插入填充率

下面的纯 Python 实现构建了一棵 8 阶 B+ 树（每个节点最多容纳 7 个键），采用教科书标准 **50/50 分裂**并串联叶子链表，分别灌入顺序键 `1..100` 与固定种子的伪随机排列 `1..100`（使用无溢出 LCG `48271 % 2147483647` 保证跨环境 100% 确定复现），直观打印两者树高、叶子页数、分裂次数与填充率——让你亲眼看到**为什么 InnoDB 必须为顺序自增插入单独实现“右侧开新页”优化**！

```python
from dataclasses import dataclass, field
from typing import List, Optional, Tuple


@dataclass
class BPlusNode:
    is_leaf: bool
    keys: List[int] = field(default_factory=list)
    values: List[str] = field(default_factory=list)
    children: List["BPlusNode"] = field(default_factory=list)
    next_leaf: Optional["BPlusNode"] = None


class BPlusTree:
    """教学版 B+ 树（朴素 50/50 均分分裂）"""

    def __init__(self, order: int = 8):
        self.order = order
        self.max_keys = order - 1
        self.root = BPlusNode(is_leaf=True)
        self.splits = 0

    def insert(self, key: int, value: str) -> None:
        split = self._insert(self.root, key, value)
        if split is not None:
            sep, right = split
            new_root = BPlusNode(is_leaf=False, keys=[sep], children=[self.root, right])
            self.root = new_root

    def _insert(self, node: BPlusNode, key: int, value: str) -> Optional[Tuple[int, BPlusNode]]:
        if node.is_leaf:
            i = 0
            while i < len(node.keys) and node.keys[i] < key:
                i += 1
            if i < len(node.keys) and node.keys[i] == key:
                node.values[i] = value
                return None
            node.keys.insert(i, key)
            node.values.insert(i, value)
            if len(node.keys) <= self.max_keys:
                return None
            # 叶子分裂：右侧保留 >= mid 的键，分隔键“拷贝”上升到父节点
            self.splits += 1
            mid = len(node.keys) // 2
            right = BPlusNode(is_leaf=True, keys=node.keys[mid:], values=node.values[mid:])
            node.keys = node.keys[:mid]
            node.values = node.values[:mid]
            right.next_leaf = node.next_leaf
            node.next_leaf = right
            return right.keys[0], right

        i = 0
        while i < len(node.keys) and key >= node.keys[i]:
            i += 1
        split = self._insert(node.children[i], key, value)
        if split is None:
            return None
        sep, right_child = split
        node.keys.insert(i, sep)
        node.children.insert(i + 1, right_child)
        if len(node.keys) <= self.max_keys:
            return None
        # 非叶子分裂：中间键“上提”并从本层移除
        self.splits += 1
        mid = len(node.keys) // 2
        up_key = node.keys[mid]
        right = BPlusNode(
            is_leaf=False,
            keys=node.keys[mid + 1 :],
            children=node.children[mid + 1 :],
        )
        node.keys = node.keys[:mid]
        node.children = node.children[: mid + 1]
        return up_key, right

    def range_search(self, low: int, high: int) -> List[Tuple[int, str]]:
        node = self.root
        while not node.is_leaf:
            i = 0
            while i < len(node.keys) and low >= node.keys[i]:
                i += 1
            node = node.children[i]
        out: List[Tuple[int, str]] = []
        while node is not None:
            for k, v in zip(node.keys, node.values):
                if k > high:
                    return out
                if k >= low:
                    out.append((k, v))
            node = node.next_leaf
        return out

    def stats(self) -> dict:
        height, node = 1, self.root
        while not node.is_leaf:
            height += 1
            node = node.children[0]
        leaves, total_keys = 0, 0
        while node is not None:
            leaves += 1
            total_keys += len(node.keys)
            node = node.next_leaf
        fill = total_keys / (leaves * self.max_keys) * 100
        return {"height": height, "leaves": leaves, "keys": total_keys, "splits": self.splits, "fill": f"{fill:.2f}%"}


def deterministic_shuffle(n: int, seed: int = 42) -> List[int]:
    arr = list(range(1, n + 1))
    s = seed
    for i in range(n - 1, 0, -1):
        s = (s * 48271) % 2147483647
        j = s % (i + 1)
        arr[i], arr[j] = arr[j], arr[i]
    return arr


if __name__ == "__main__":
    seq = BPlusTree(order=8)
    for k in range(1, 101):
        seq.insert(k, f"row_{k}")

    rnd_keys = deterministic_shuffle(100, seed=42)
    rnd = BPlusTree(order=8)
    for k in rnd_keys:
        rnd.insert(k, f"row_{k}")

    print("顺序插入 (1..100):", seq.stats())
    print("随机插入 (前10键):", rnd_keys[:10])
    print("随机插入 (1..100):", rnd.stats())
    print("范围查询 [20, 24]:", rnd.range_search(20, 24))
```

预期输出：

```text
顺序插入 (1..100): {'height': 3, 'leaves': 25, 'keys': 100, 'splits': 28, 'fill': '57.14%'}
随机插入 (前10键): [41, 17, 52, 54, 39, 25, 34, 81, 45, 100]
随机插入 (1..100): {'height': 3, 'leaves': 22, 'keys': 100, 'splits': 24, 'fill': '64.94%'}
范围查询 [20, 24]: [(20, 'row_20'), (21, 'row_21'), (22, 'row_22'), (23, 'row_23'), (24, 'row_24')]
```

注意这个极具启发性的反差：使用朴素 50/50 均分分裂时，顺序插入的填充率反而只有 **57.14%**（25 张叶子页，每满 8 个键就拆成 4+4，左页再无机会写入新键），而随机插入还有机会继续填充左右两侧从而达到 **64.94%**！这正是 InnoDB 内部引入 `PAGE_DIRECTION` 追踪顺序写并直接开新右页（不均分搬移旧页）的根本动机。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 表里用 UUIDv4 做主键，写入 QPS 随表增大断崖下跌且 `.ibd` 虚胖 | 随机主键破坏顺序插入优化，高频触发 50/50 页分裂、随机 I/O 与二级索引膨胀 | 改用自增 `BIGINT UNSIGNED`、`Snowflake ID` 或 MySQL 8.0 `UUID_TO_BIN(UUID(), 1)` 时间序交换 |
| 主键改成 64 字节业务编码字符串，所有二级索引体积翻倍 | 二级索引每条记录尾部都附带完整聚簇索引主键值 | 主键尽量短小定长（4B/8B 整型），业务编码建独立 `UNIQUE` 二级索引 |
| `SELECT * FROM orders WHERE phone = 13800138000` 扫了全表 | `phone` 为 `VARCHAR` 但传入整数，触发隐式类型转换使索引失效 | 参数严格绑定为字符串类型；在 `EXPLAIN` 后紧接 `SHOW WARNINGS` 查看重写后的 `CAST` |
| 给每个单列都建了独立索引，但多条件 `AND` 查询依然慢 | MySQL 通常只选一棵最有利索引（极少数情况用 `index_merge`），其余条件靠回表后过滤 | 针对高频多条件组合设计联合索引，遵循等值在前、高选择性在前、覆盖查询列 |
| 深分页 `LIMIT 1000000, 10` 耗时数秒 | 引擎必须先扫描并回表 1,000,010 行再丢弃前 100 万行 | 改用游标分页 `WHERE id > last_id ORDER BY id LIMIT 10`，或延迟关联先在覆盖索引上取 10 个 `id` 再回表 |

## 本章小结

B+ 树凭借“非叶子只存键与指针 + 叶子全数据双向链表”的设计，在 16KB 页上取得了近千扇出，使 3 层树就能从容承载千万级记录并将热库查询压到 1 次叶子页 I/O。与 LSM-Tree 相比，它牺牲了部分写放大换取了极低的读尾延迟与可预测的范围扫描性能。掌握聚簇索引、回表、覆盖索引、联合索引最左前缀、ICP 与 MRR，你就拿到了 80% 索引设计与 SQL 调优的底层钥匙。

不过，即使一张表上建了十棵索引，**数据库怎么决定该选哪一棵？如果一张表只有 500 行，或者条件命中了 30% 的数据，为什么优化器反而故意“无视”索引直接全表扫描？** 下一章我们拆开查询优化器 CBO 的黑盒，剖析代价公式、四大 JOIN 算法与 `EXPLAIN` 逐列精读。

## 动手练习与思考题

1. **二级索引扇出与页数计算**：某订单表有 1,000 万行，主键 `id` 为 `BIGINT`（8B），列 `user_id` 为 `INT`（4B）。请计算二级索引 `idx_user(user_id)` 在叶子填充率 85% 时的叶子页总数及占用的磁盘空间大小（仅计叶子层，忽略槽位均摊）。如果把主键换成 36 字节的 `CHAR(36)` UUID，占用空间会膨胀多少倍？

<details>
<summary>参考答案与解题思路</summary>

1. **`BIGINT` 主键**：二级索引每条记录包含 `5B 记录头 + 4B user_id + 8B id = 17 B`。可用页空间 $16256 \times 0.85 \approx 13817\text{ B}$。单叶容纳 $\lfloor 13817 / 17 \rfloor = 812$ 条记录。
   - 叶子页数：$\lceil 10^7 / 812 \rceil = 12316$ 页。
   - 磁盘空间：$12316 \times 16\text{ KB} \approx 192.4\text{ MB}$。
2. **`CHAR(36)` 主键**：每条记录变为 `5 + 4 + 36 = 45 B`。单叶仅容纳 $\lfloor 13817 / 45 \rfloor = 307$ 条记录。
   - 叶子页数：$\lceil 10^7 / 307 \rceil = 32574$ 页。
   - 磁盘空间：$32574 \times 16\text{ KB} \approx 509.0\text{ MB}$。
   - **膨胀倍数**：$509.0 / 192.4 \approx \mathbf{2.65\text{ 倍}}$！如果该表有 5 个二级索引，仅索引部分就白白多吃掉 `1.58 GB` 宝贵的 Buffer Pool 内存。

</details>

2. **联合索引设计题**：某查询高频执行：
   `SELECT order_id, amount FROM orders WHERE merchant_id = ? AND status = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 20;`
   请设计一棵最优联合索引（写出精确列顺序），并逐列说明为何这样排列可以消除回表与 `Using filesort`。

<details>
<summary>参考答案与解题思路</summary>

最优覆盖联合索引为：

```sql
CREATE INDEX idx_m_s_c_amt ON orders (merchant_id, status, created_at, amount);
```

逐列理由：
1. `merchant_id, status` 均为**等值条件**，放最前面可直接把目标范围锁定在两个值完全相同的连续叶子子段内；
2. `created_at` 既是**范围条件**又是 `ORDER BY` 排序列，放在等值列之后，既能按 `created_at` 范围截断，又能直接沿叶子双向链表**逆序读取前 20 条**，彻底消除 `Using filesort`；
3. `amount` 放在最后，而 `order_id` 假设为主键已经默认附在二级索引叶子页中，因此查询所需的全部列均在索引内完成，达成 **Covering Index（`Using index`）零回表**。

</details>

3. **B+ 树分裂逻辑辨析**：对比本章 Python 代码中叶子节点分裂与非叶子节点分裂的两段代码，为什么叶子分裂是“**拷贝** `right.keys[0]` 上升”（保留在右叶子），而非叶子分裂是“**上提** `node.keys[mid]`”（从原非叶子移除）？

<details>
<summary>参考答案与解题思路</summary>

因为 B+ 树的不变量规定：**所有实际数据记录（含键与值）必须完整出现在叶子层**，且叶子层链表按序包含全量键集合；非叶子节点只起“路标导航”作用。因此叶子分裂时如果把 `right.keys[0]` 从叶子移走，这行真实数据就会彻底丢失！而非叶子节点里的 `up_key` 仅仅是分隔左右子树的路标，它对应的数据早已保存在右子树的某个叶子节点里，上提到父节点后本层无需重复保留，从而节省空间提高扇出。

</details>
