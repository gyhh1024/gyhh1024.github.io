---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 4
series_title: 计算机网络
tags: [路由算法, Dijkstra, OSPF, BGP]
title: 计算机网络 04 · 路由算法与自治系统：OSPF 与 BGP
summary: 学完能分清路由表与转发表、手跑最短路与距离矢量算法、看懂 OSPF/BGP 选路与排错；附模拟脚本、排错命令和面试速答，覆盖路由运维与云网络排障。
---

## 本章目标与前置知识

第 3 章解决了“IP 地址长什么样、路由器怎么查表”，但回避了一个最关键的问题：**转发表里的每一条下一跳到底是谁算出来的？**现代互联网由超过七万个各自独立运营的网络（自治系统 AS）拼接而成，既有追求最短路径的域内协议（OSPF），也有权衡商业利益与防环的域间协议（BGP）。读完本章后你应当能够：

- 分清**控制平面路由表（RIB）**与**数据平面转发表（FIB）**的职责、数据来源与硬件差异，知道排障时该看哪一层。
- 在给定带权图上手推 **Dijkstra 链路状态算法**，还原最短路径树并生成本地转发表；能写脚本验证。
- 推演 **Bellman-Ford 距离矢量方程**，解释“好消息传得快、坏消息传得慢”的**无穷计数**及**毒性逆转**的失效边界。
- 解释 **OSPF** 的 LSA 洪泛、DR/BDR 选举与 Area 分层设计，能定位邻居卡住、区域设计不当等问题。
- 解释 **BGP-4** 的路径矢量防环、eBGP/iBGP、路由反射器、选路优先级与商业原则，能识别路由泄露/劫持与来回路径不对称。
- 面试能答：OSPF vs RIP、Dijkstra vs Bellman-Ford、BGP 为什么跑在 TCP 179、Anycast 与 SD-WAN 的工程定位。

**前置知识**：第 3 章的 CIDR 与最长前缀匹配（LPM）、基础图论（加权无向图、优先队列）；会写 Python 字典与堆操作即可，不要求算法竞赛基础。

## 程序员视角：这章用在哪

大多数业务开发不直接写路由协议，但“路由思维”天天在用。云上 VPC 路由表、Kubernetes CNI（例如 Calico 用 BGP 通告 Pod 路由）、Service Mesh、Anycast DNS/CDN、专线与 SD-WAN，底层都是“控制面算出路径、数据面按表转发”。你排查多可用区不通时，`ip route` 与 `traceroute` 看到的每一跳，都是某台设备控制面计算结果的投影；如果某个网段的路由被一条更具体的 /24 抢走，流量就会在你不经意间绕路或进黑洞。理解 RIB 与 FIB 的区别，能避免“路由表里明明有，为什么不通”的困惑：表里有候选路由不等于数据面已经下发，Linux 的 `ip route get` 看的是一次实际选路结果。

网络工程师的工作更直接：OSPF 邻居卡在 `EXSTART`、BGP 会话反复 flap、某条前缀学不到、回程路径和去程不对称，都是日常工单。为什么 OSPF 要选 DR/BDR、为什么 iBGP 要全互联或路由反射器、为什么运营商明明有更短的 AS_PATH 却偏要走客户，这些问题的答案不在“最短路径”里，而在扩展性与商业关系里。BGP 选路本质上是一套**策略优先于跳数**的规则链；热土豆路由、AS_PATH Prepending、LOCAL_PREF、MED 这些手段，都是工程师用来“把流量引导到想要的方向”的旋钮。Anycast 则把“同一前缀在多地点通告”变成了 CDN 和公共 DNS 的标配。

面试里 OSPF 与 BGP 是计网八股重灾区：OSPF 五种报文、DR/BDR、Area 0、BGP 的 AS_PATH 防环、iBGP 水平分割、选路属性、热土豆、Anycast 与 SD-WAN。准备时先抓“为什么”：为什么链路状态收敛快？为什么距离矢量会无穷计数？为什么 BGP 需要 TCP 179？为什么要有 RR？Dijkstra 的逐轮状态表、Gao-Rexford 的完整证明、BGP 冷门 tie-breaker 可以后补；先能用图和脚本讲清楚，再展开推导。

- **云网络/K8s**：VPC 路由表、Calico BGP、Service CIDR、多可用区流量走向；路由泄露与黑洞是典型事故。
- **SRE/网络运维**：OSPF 邻居、BGP 会话、前缀数量、路由振荡、来回路径不对称；`vtysh` 与 `traceroute` 是日常。
- **CDN/边缘/游戏**：Anycast 就近接入、故障秒级切换；BGP 策略决定用户体验与带宽成本。
- **后端/分布式**：理解“控制面 vs 数据面”“策略与度量分离”“收敛与环路”，对服务发现、负载均衡与多活设计同样适用。
- **面试与取舍**：能画图讲清原理比背十条 tie-breaker 更有效；Dijkstra 逐轮手算表、BGP 冷门属性、Gao-Rexford 的完整证明可以先跳过，脚本与排错命令优先。

## 控制平面与数据平面：RIB vs FIB

每台现代路由器内部都严格划分为两个层面，这正是理解一切路由协议的钥匙：

- **控制平面（Control Plane）→ 路由表（RIB, Routing Information Base）**：运行在路由器通用 CPU 上的软件进程（如 OSPF、BGP、IS-IS 守护进程）。它和邻居交换拓扑或前缀信息，算出**最优路由**并连同多种备选路径、管理距离（AD）、度量值（Metric）一起存入内存中的 RIB（可能同时存在去往同一前缀的直连、OSPF 和 BGP 多条候选）。
- **数据平面（Data Plane）→ 转发表（FIB, Forwarding Information Base）**：控制平面把各前缀唯一的**最佳下一跳与出接口**精简后“下发”到转发芯片（ASIC/NP/TCAM 或内核快速表项）中形成 FIB。当 100 Gbps 流量涌入时，数据平面以纳秒级完成 LPM 查表转发，**绝不惊动控制平面 CPU**。

| 维度 | RIB（路由表） | FIB（转发表） |
| --- | --- | --- |
| 所在平面 | 控制平面 | 数据平面 |
| 运行载体 | 通用 CPU 与内存，路由守护进程 | ASIC/NP/TCAM，或内核转发路径 |
| 内容 | 同一前缀可有多条候选：直连、OSPF、BGP、不同 metric/AD | 每个前缀只剩一条（或 ECMP 一组）最佳下一跳与出接口 |
| 更新节奏 | 秒级到分钟级，协议事件驱动 | 控制面下发，数据面快速生效 |
| 查表方式 | 软件查表、策略匹配 | 线速 LPM，纳秒到微秒级 |
| 排障命令示例 | `show ip route`、`ip route show` | `ip route get`、硬件转发表/转发测试 |

工程上要牢记：**RIB 丰富、FIB 精简**。RIB 里可以同时保留一条 OSPF 路由和一条 BGP 路由用于备份/切换，但数据面只执行当前最佳；控制面震荡时，数据面可能还在用旧 FIB 转发，这就是“路由表已经变了但业务还没切”的时间窗口。Linux 中 `ip route` 展示的是内核路由表（主表等），一次实际转发选择可用 `ip route get <dst>` 观察；在带硬件卸载的设备上，还要确认 FIB 是否正确下发，不能只看控制面。

## 链路状态路由：Dijkstra 算法完整手推

**链路状态（Link-State, LS）**思想很简单：“每台路由器先探测自己直连邻居和链路代价，然后向全网广播（洪泛）这份信息，使每台路由器都拥有一张一模一样的全局拓扑图，最后各自独立跑 **Dijkstra 最短路径算法**。”

```svg
<!-- caption: 图 4-1：6 节点带权拓扑图（左侧）与从节点 A 出发求得的最短路径树 SPT（右侧高亮） -->
<svg viewBox="0 0 760 278" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="278" rx="10" fill="var(--svg-bg)"/>

  <text x="195" y="28" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">全局加权拓扑图 G = (V, E)</text>
  <text x="565" y="28" fill="var(--svg-teal)" font-size="13" font-weight="bold" text-anchor="middle">源节点 A 的最短路径树 (SPT)</text>
  <line x1="380" y1="18" x2="380" y2="262" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Left graph coordinates: A(70,140), B(160,66), C(260,66), D(160,214), E(260,214), F(340,140) -->
  <!-- Edges Left -->
  <g stroke="var(--svg-border)" stroke-width="2.2">
    <line x1="70" y1="140" x2="160" y2="66"/>
    <line x1="70" y1="140" x2="260" y2="66"/>
    <line x1="70" y1="140" x2="160" y2="214"/>
    <line x1="160" y1="66" x2="260" y2="66"/>
    <line x1="160" y1="66" x2="160" y2="214"/>
    <line x1="160" y1="214" x2="260" y2="66"/>
    <line x1="160" y1="214" x2="260" y2="214"/>
    <line x1="260" y1="66" x2="260" y2="214"/>
    <line x1="260" y1="66" x2="340" y2="140"/>
    <line x1="260" y1="214" x2="340" y2="140"/>
  </g>
  <!-- Edge weights Left -->
  <g font-size="11.5" font-weight="bold" text-anchor="middle">
    <rect x="98" y="84" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="107" y="97" fill="var(--svg-ink)">2</text>
    <rect x="176" y="90" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="185" y="103" fill="var(--svg-muted)">5</text>
    <rect x="98" y="175" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="107" y="188" fill="var(--svg-ink)">1</text>
    <rect x="202" y="54" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="211" y="67" fill="var(--svg-ink)">3</text>
    <rect x="142" y="132" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="151" y="145" fill="var(--svg-muted)">2</text>
    <rect x="208" y="144" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="217" y="157" fill="var(--svg-muted)">3</text>
    <rect x="202" y="210" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="211" y="223" fill="var(--svg-ink)">1</text>
    <rect x="263" y="132" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="272" y="145" fill="var(--svg-ink)">1</text>
    <rect x="298" y="88" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="307" y="101" fill="var(--svg-muted)">5</text>
    <rect x="298" y="175" width="18" height="18" rx="4" fill="var(--svg-bg)"/><text x="307" y="188" fill="var(--svg-ink)">2</text>
  </g>
  <!-- Nodes Left -->
  <g font-size="13" font-weight="bold" text-anchor="middle">
    <circle cx="70" cy="140" r="20" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/><text x="70" y="145" fill="var(--svg-accent)">A</text>
    <circle cx="160" cy="66" r="18" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/><text x="160" y="71" fill="var(--svg-ink)">B</text>
    <circle cx="260" cy="66" r="18" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/><text x="260" y="71" fill="var(--svg-ink)">C</text>
    <circle cx="160" cy="214" r="18" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/><text x="160" y="219" fill="var(--svg-ink)">D</text>
    <circle cx="260" cy="214" r="18" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/><text x="260" y="219" fill="var(--svg-ink)">E</text>
    <circle cx="340" cy="140" r="18" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/><text x="340" y="145" fill="var(--svg-ink)">F</text>
  </g>

  <!-- Right: SPT shifted +370 -->
  <!-- Non-tree edges faded -->
  <g stroke="var(--svg-border)" stroke-width="1.1" stroke-dasharray="3 3" opacity="0.55">
    <line x1="440" y1="140" x2="630" y2="66"/>
    <line x1="530" y1="66" x2="630" y2="66"/>
    <line x1="530" y1="66" x2="530" y2="214"/>
    <line x1="530" y1="214" x2="630" y2="66"/>
    <line x1="630" y1="66" x2="710" y2="140"/>
  </g>
  <!-- Tree edges highlighted: A-B(2), A-D(1), D-E(1), E-C(1), E-F(2) -->
  <g stroke="var(--svg-teal)" stroke-width="3.2">
    <line x1="440" y1="140" x2="530" y2="66"/>
    <line x1="440" y1="140" x2="530" y2="214"/>
    <line x1="530" y1="214" x2="630" y2="214"/>
    <line x1="630" y1="214" x2="630" y2="66"/>
    <line x1="630" y1="214" x2="710" y2="140"/>
  </g>
  <g font-size="11.5" font-weight="bold" text-anchor="middle" fill="var(--svg-teal)">
    <text x="476" y="96">2</text><text x="476" y="191">1</text>
    <text x="580" y="230">1</text><text x="644" y="144">1</text>
    <text x="680" y="191">2</text>
  </g>
  <!-- Nodes Right with dist -->
  <g text-anchor="middle">
    <circle cx="440" cy="140" r="20" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
    <text x="440" y="145" fill="var(--svg-accent)" font-size="13" font-weight="bold">A</text>
    <text x="440" y="176" fill="var(--svg-muted)" font-size="10">d=0</text>

    <circle cx="530" cy="66" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
    <text x="530" y="71" fill="var(--svg-ink)" font-size="13" font-weight="bold">B</text>
    <text x="530" y="42" fill="var(--svg-teal)" font-size="10.5" font-weight="bold">d=2</text>

    <circle cx="630" cy="66" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
    <text x="630" y="71" fill="var(--svg-ink)" font-size="13" font-weight="bold">C</text>
    <text x="630" y="42" fill="var(--svg-teal)" font-size="10.5" font-weight="bold">d=3</text>

    <circle cx="530" cy="214" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
    <text x="530" y="219" fill="var(--svg-ink)" font-size="13" font-weight="bold">D</text>
    <text x="530" y="246" fill="var(--svg-teal)" font-size="10.5" font-weight="bold">d=1</text>

    <circle cx="630" cy="214" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
    <text x="630" y="219" fill="var(--svg-ink)" font-size="13" font-weight="bold">E</text>
    <text x="630" y="246" fill="var(--svg-teal)" font-size="10.5" font-weight="bold">d=2</text>

    <circle cx="710" cy="140" r="18" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
    <text x="710" y="145" fill="var(--svg-ink)" font-size="13" font-weight="bold">F</text>
    <text x="710" y="176" fill="var(--svg-teal)" font-size="10.5" font-weight="bold">d=4</text>
  </g>
</svg>
```

在**所有边权非负**的前提下，Dijkstra 维护一个已确定最短距离的集合，每轮贪心地从尚未确认的节点中选出当前估计距离最小的节点，加入已确认集合，再对其所有尚未确认的邻居执行**松弛（Relaxation）**：

$$
D(v) \leftarrow \min\bigl\{D(v),\; D(u) + c(u, v)\bigr\}
$$

若更新成功，同时记录前驱 `p(v) = u`。在图 4-1 上以源点 `A` 逐步手推，最终得到的最短路径与第一跳如下：

| 目的 | 最短代价 | 完整路径 | 第一跳（下一跳） |
| --- | --- | --- | --- |
| B | 2 | `A → B` | `B` |
| C | 3 | `A → D → E → C` | `D` |
| D | 1 | `A → D` | `D` |
| E | 2 | `A → D → E` | `D` |
| F | 4 | `A → D → E → F` | `D` |

注意 `A → C` 直连代价为 5，而 `A → D → E → C` 只要 3，所以去往 C 的包第一跳是 `D` 而不是 `C`——这正是“最短路径树”与“直连邻居优先”的区别。把前驱表回溯到源点，就能生成节点 `A` 的转发表：去往 `B` 的下一跳是 `B`，去往 `C/D/E/F` 的下一跳全部是 `D`。朴素数组实现复杂度为 `O(V^2)`，用二叉堆优先队列优化后为 `O((V+E) log V)`；路由协议里的“链路状态”就是把这张全局图用 LSA 洪泛同步到所有路由器，再各自算最短路。

<details>
<summary>数学推导（可选看）：Dijkstra 每轮松弛状态表与非负权前提</summary>

设图 $G=(V,E)$，边权 $c(u,v)\ge 0$。Dijkstra 维护：已确认集合 $N'$、每个节点的当前估计距离 $D(\cdot)$、前驱 $p(\cdot)$。

**每轮步骤**：

1. 在 $V\setminus N'$ 中选 $D(u)$ 最小的节点 $u$，加入 $N'$；
2. 对每条边 $(u,v)$ 松弛：$D(v)\leftarrow \min\{D(v), D(u)+c(u,v)\}$；若更小，令 $p(v)=u$。

在图 4-1 上以 `A` 为源点，格子记录 `距离(前驱)`：

| 步 | 新入 $N'$ | 集合 $N'$ | $B$ | $C$ | $D$ | $E$ | $F$ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | `A` | `{A}` | `2(A)` | `5(A)` | **`1(A)`** | `∞` | `∞` |
| 1 | `D` | `{A,D}` | **`2(A)`** | `4(D)` | `1(A)` | `2(D)` | `∞` |
| 2 | `B` | `{A,D,B}` | `2(A)` | `4(D)` | `1(A)` | **`2(D)`** | `∞` |
| 3 | `E` | `{A,D,B,E}` | `2(A)` | **`3(E)`** | `1(A)` | `2(D)` | `4(E)` |
| 4 | `C` | `{A,D,B,E,C}` | `2(A)` | `3(E)` | `1(A)` | `2(D)` | **`4(E)`** |
| 5 | `F` | `{A,D,B,E,C,F}` | `2(A)` | `3(E)` | `1(A)` | `2(D)` | `4(E)` |

**关键不变量**：每轮选出的最小 $D(u)$ 就是源点到 $u$ 的真实最短距离。证明思路是反证：若存在更短路径，则路径上必有一个尚未确认的节点 $w$，其前驱已确认，于是 $w$ 的估计距离应比 $u$ 更小，与 $u$ 是最小者矛盾。这个反证依赖**边权非负**，否则“经过更多边的路径更短”会破坏贪心选择；工程上的路由度量（跳数、带宽反比、时延）都必须为正，含负权的图应改用 Bellman-Ford。

**复杂度**：朴素实现每轮扫描 $V$ 个节点、共 $V$ 轮，$O(V^2)$；用二叉堆存候选距离，每条边最多触发一次入堆，$O((V+E)\log V)$。现代路由器的 LSA 洪泛与 SPF 计算由 CPU 完成，数据面转发不参与。

</details>

## 距离矢量路由：Bellman-Ford 与无穷计数

与链路状态需要全局拓扑不同，**距离矢量（Distance-Vector, DV，典型代表 RIP）**遵循“只问邻居，各自迭代”的分布式哲学，核心是著名的 **Bellman-Ford 方程**：

$$
D_x(y) = \min_{v \in N(x)}\bigl\{c(x, v) + D_v(y)\bigr\}
$$

节点 `x` 根本不知道全网长什么样，只把自己的距离向量发给直连邻居 `v`，然后据此不断修正自己到各目标的最短估计。它不需要全局拓扑，实现简单、内存小，但收敛慢，且对“坏消息”极其敏感。

### 无穷计数（Count-to-Infinity）：“好消息快、坏消息慢”

DV 算法的最大噩梦是**链路代价突然变大或断开**。看一个只有 3 个节点的极简链：`A —(4)— B —(1)— C`。稳定时 `B` 到 `C` 是直连代价 1，`A` 到 `C` 是经 B 的代价 5。

现在假设 `B—C` 链路突然劣化，代价从 1 飙升至 **50**！

- **好消息**：如果反过来是 50 降到 1，B 会立刻把“我到 C 只要 1”通知 A，一轮内 A 就收敛到 5。
- **坏消息**：在 B 准备重新计算时，它手里还攥着 A **上一次通告的旧消息**“我到 C 只要 5！”——B 根本不知道 A 那条路径其实是**绕回 B 自己**的！于是灾难开始了：B 算 `4 + 5 = 9`，改走 A 并通告 9；A 收到后算 `4 + 9 = 13` 再告诉 B；B 再算 `4 + 13 = 17`……两边交替每次加 4，直到 B 发现 `4 + 53 = 57 > 50` 才醒悟改回直连 50，最终 A 收敛到 54。

如果 `B—C` 是彻底断开，两人就会陷入死循环不断累加。因此 RIP 协议被迫把“无穷大”强行定义为 **16 跳**，限制了它只能用于小型局域网。这也是 OSPF/IS-IS 这类链路状态协议在大型网络中胜出的核心原因：全局拓扑 + SPF 不会出现这种相互欺骗的环路。

<details>
<summary>数学推导（可选看）：无穷计数的逐步推演与毒性逆转对比</summary>

初始稳定状态：$D_A(C)=5$（经 B），$D_B(C)=1$（直连）。`B—C` 代价变为 50 后，B 仍保留 A 的旧通告 5，于是：

| 轮次 | B 的计算 | B 的新距离 | A 的计算 | A 的新距离 |
| --- | --- | --- | --- | --- |
| 1 | $\min(50, 4+5)=9$ | 9（经 A） | 仍为 5（尚未更新） | 5 |
| 2 | 9（经 A） | 9 | $4+9=13$ | 13 |
| 3 | $\min(50, 4+13)=17$ | 17（经 A） | 13 | 13 |
| 4 | 17 | 17 | $4+17=21$ | 21 |
| … | 每两轮 +8 | … | 每两轮 +8 | … |
| 11 | $\min(50, 4+45)=49$ | 49（经 A） | 45 | 45 |
| 12 | 49 | 49 | $4+49=53$ | 53 |
| 13 | $\min(50, 4+53)=50$ | 50（改回直连 C） | 53 | 53 |
| 14 | 50 | 50 | $4+50=54$ | 54 |

**毒性逆转（Poison Reverse）**：若 B 到 C 的最佳路径依赖 A，则 B 向 A 通告时谎报 $D_B(C)=\infty$；A 到 C 依赖 B 时就向 B 谎报 $\infty$。这样 B 只看到 A 的 $\infty$，不会绕回 A，一轮就改回 50；A 下一轮更新为 54。

但毒性逆转只对**两个节点互相依赖**有效。若环路涉及三个及以上节点（如 A、B、C 三角形，目标 D 只挂 C），A 与 B 平时并不互相依赖，因此不会互相撒谎报 $\infty$；C—D 断开后，A、B 仍可能通过对方绕路并逐步加码，再次形成无穷计数。结论：**毒性逆转是补丁，不是根治**；生产级域内路由应使用链路状态协议或带路径属性的协议。

</details>

### 毒性逆转（Poison Reverse）及其局限

针对上述两节点乒乓环路，工程解法很直观：**如果 B 去往 C 的最佳路径依赖 A，那么 B 向 A 通告时就撒谎说“我到 C 不可达（无穷大）”**；同理 A 去往 C 依赖 B，于是 A 告诉 B 说不可达。这样 `B—C` 劣化到 50 时，B 看到 A 的距离是无穷大，绝不会错误绕回 A，瞬间收敛至 50。

> [!NOTE]
> **毒性逆转并非万能！** 如果环路涉及 **3 个或更多节点**（例如三角形 A-B-C 均经由彼此绕行到断连的 D），两个节点间的“单跳反向撒谎”无法阻断三人互相踢皮球，仍可能发生无穷计数。因此生产级域内路由早已全面倒向基于拓扑全局视野的 OSPF / IS-IS。RIP 的跳数上限 16、慢收敛和计数到无穷问题，使它基本只出现在小型网络或实验环境。

## OSPF：把链路状态工程化到企业与城域网

**OSPF（Open Shortest Path First）**是当今应用最广的内部网关协议（IGP），直接封装在 IP 协议号 **`89`** 之上（不走 TCP/UDP，自带确认与重传）：

| 报文 | 作用 |
| --- | --- |
| `Hello` | 每 10 s 发现并保活邻居，携带 Area、DR/BDR、Dead Interval 等 |
| `DBD` | 交换 LSDB 摘要清单，协商主从与序列号 |
| `LSR` | 请求缺失的 LSA 条目 |
| `LSU` | 推送完整 LSA（链路状态通告） |
| `LSACK` | 确认收到 LSA |

1. **DR / BDR 选举消除平方级邻接**：若一个以太网广播子网里挂了 20 台路由器，两两全互联需要 190 个邻接同步关系。OSPF 在网段内选出**指定路由器 DR** 和**备份 BDR**，其余 `DROther` 仅与 DR/BDR 建立邻接，同步开销瞬间降为线性。DR 选举看接口优先级和 Router ID（优先级高者优先，相同则 Router ID 大者胜），且通常不抢占：已有 DR 时新接入的高优先级路由器不会立刻夺取。
2. **Area 区域分层**：如果全公司上千台路由器塞进一张平面图，任何一条边抖动都要触发全网重算 Dijkstra！OSPF 将自治系统切分为**骨干区 Area 0**（强制要求所有非骨干区直接或经虚链路相连）和多个常规非骨干区（如 Area 1、Area 2）。跨区边界由 **ABR（区域边界路由器）**只汇总通告路由前缀（Type 3 Summary LSA），把细粒度拓扑震荡死死关在本区域内；区域间选路因此退化为“距离矢量式”的汇总通告，必须靠以 Area 0 为根的无环两层结构来防环。

排障时常见两种“假故障”：其一，广播网段上两台 `DROther` 的邻居状态停在 `2-WAY` 是**正常**的，它们不需要建立邻接；其二，邻居卡在 `EXSTART/EXCHANGE` 往往是两端接口 MTU 不一致，DBD 大报文被丢弃或拒收。OSPF 邻居状态依次经过 `DOWN → INIT → 2-WAY → EXSTART → EXCHANGE → LOADING → FULL`，理解这条状态机比背命令更有用。

## 自治系统 AS 与 BGP-4：互联网的商业粘合剂

OSPF 假设所有路由器都归属于同一个信任域，且唯一目标是“代价最小”。但全球互联网是由成千上万个互不隶属、甚至互为竞争对手的运营商、云厂商和大型企业网构成的，每个独立管理的网络拥有唯一的 **ASN（自治系统号）**，它们之间用 **BGP-4（Border Gateway Protocol）**互联。

```svg
<!-- caption: 图 4-2：OSPF 区域分层、BGP 路径矢量/路由反射器（RR）与 Gao-Rexford 商业关系拓扑 -->
<svg viewBox="0 0 760 306" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr4g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr4a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="306" rx="10" fill="var(--svg-bg)"/>

  <!-- AS 100 (left cloud/box): OSPF Areas + iBGP RR -->
  <rect x="20" y="42" width="320" height="202" rx="14" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="180" y="64" fill="var(--svg-accent)" font-size="12.5" font-weight="bold" text-anchor="middle">AS 64501（企业/云厂商自治系统）</text>

  <!-- Area 1 -->
  <rect x="34" y="80" width="112" height="106" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-dasharray="4 2"/>
  <text x="90" y="98" fill="var(--svg-teal)" font-size="10.5" font-weight="bold" text-anchor="middle">OSPF Area 1</text>
  <circle cx="72" cy="136" r="16" fill="var(--svg-surface)" stroke="var(--svg-teal)"/>
  <text x="72" y="140" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">R1</text>
  <circle cx="122" cy="136" r="17" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="122" y="140" fill="var(--svg-amber)" font-size="9.5" font-weight="bold" text-anchor="middle">ABR</text>
  <line x1="88" y1="136" x2="105" y2="136" stroke="var(--svg-teal)" stroke-width="1.6"/>

  <!-- Area 0 Backbone -->
  <rect x="158" y="80" width="166" height="106" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="241" y="98" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">OSPF Area 0（骨干区）</text>
  <circle cx="206" cy="126" r="17" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="206" y="130" fill="var(--svg-accent)" font-size="9.5" font-weight="bold" text-anchor="middle">RR</text>
  <circle cx="286" cy="118" r="16" fill="var(--svg-surface)" stroke="var(--svg-accent)"/>
  <text x="286" y="122" fill="var(--svg-ink)" font-size="9.5" text-anchor="middle">BR1</text>
  <circle cx="286" cy="162" r="16" fill="var(--svg-surface)" stroke="var(--svg-accent)"/>
  <text x="286" y="166" fill="var(--svg-ink)" font-size="9.5" text-anchor="middle">BR2</text>

  <!-- iBGP RR arrows -->
  <line x1="139" y1="136" x2="189" y2="128" stroke="var(--svg-amber)" stroke-width="1.4" stroke-dasharray="3 2" marker-end="url(#arr4a)"/>
  <line x1="223" y1="124" x2="269" y2="119" stroke="var(--svg-amber)" stroke-width="1.4" stroke-dasharray="3 2" marker-end="url(#arr4a)"/>
  <line x1="221" y1="135" x2="269" y2="158" stroke="var(--svg-amber)" stroke-width="1.4" stroke-dasharray="3 2" marker-end="url(#arr4a)"/>

  <text x="180" y="210" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">虚线为 iBGP：经 RR 反射取代 O(n²) 全互联</text>
  <text x="180" y="228" fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">ORIGINATOR_ID + CLUSTER_LIST 防环</text>

  <!-- Upstream Tier-1 Providers & Peer -->
  <!-- AS 200 Provider A -->
  <rect x="430" y="34" width="144" height="68" rx="12" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="502" y="58" fill="var(--svg-rose)" font-size="12" font-weight="bold" text-anchor="middle">AS 174（Provider A）</text>
  <text x="502" y="76" fill="var(--svg-muted)" font-size="10" text-anchor="middle">上游骨干运营商（收费）</text>

  <!-- AS 300 Peer -->
  <rect x="430" y="130" width="144" height="68" rx="12" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="502" y="154" fill="var(--svg-amber)" font-size="12" font-weight="bold" text-anchor="middle">AS 13335（Peer）</text>
  <text x="502" y="172" fill="var(--svg-muted)" font-size="10" text-anchor="middle">对等互联 IXP（免费互换）</text>

  <!-- AS 400 Destination -->
  <rect x="616" y="82" width="124" height="72" rx="12" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="678" y="110" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">AS 64599</text>
  <text x="678" y="128" fill="var(--svg-ink)" font-size="10" font-family="monospace" text-anchor="middle">通告 203.0.113.0/24</text>

  <!-- eBGP links -->
  <line x1="302" y1="112" x2="426" y2="68" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr4g)"/>
  <text x="372" y="76" fill="var(--svg-green)" font-size="10" font-weight="bold" text-anchor="middle">eBGP</text>
  <line x1="302" y1="164" x2="426" y2="164" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr4g)"/>
  <text x="372" y="156" fill="var(--svg-green)" font-size="10" font-weight="bold" text-anchor="middle">eBGP</text>
  <line x1="616" y1="100" x2="578" y2="74" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr4g)"/>
  <line x1="616" y1="136" x2="578" y2="162" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#arr4g)"/>

  <!-- Bottom note: Gao-Rexford & AS_PATH -->
  <rect x="20" y="256" width="720" height="38" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="380" y="279" fill="var(--svg-ink)" font-size="11.5" text-anchor="middle">
    <tspan font-weight="bold" fill="var(--svg-green)">Gao-Rexford 商业原则：</tspan>选路偏好 <tspan font-weight="bold">客户(Customer) &gt; 对等(Peer) &gt; 上游(Provider)</tspan>；遵循无谷原则（绝不替免费 Peer 或 Provider 免费中转彼此流量）
  </text>
</svg>
```

### BGP 的五大核心机制

1. **TCP 179 承载与路径矢量防环**：BGP 不像 OSPF 自己造重传，而是直接建立可靠的 **TCP 179** 连接。每条通告路由都附带 `AS_PATH` 列表（例如 `AS_PATH = [13335, 64599]`）；任何路由器收到更新后，只要发现 **`AS_PATH` 中已经包含自己的 ASN**，立即丢弃！这种简单粗暴的机制从根本上杜绝了自治系统级路由环路。
2. **eBGP 与 iBGP 水平分割**：跨 AS 的会话叫 **eBGP**（每过一跳自动把本 AS 加到 `AS_PATH` 头部）；同 AS 内部传播外部路由的会话叫 **iBGP**（不改写 `AS_PATH`）。正因为不改写 `AS_PATH`，iBGP 只能规定一条硬性的**水平分割规则**：“从一台 iBGP 邻居学到的路由，**绝不**再转发给另一台 iBGP 邻居”。这导致 AS 内若有 `n` 台 BGP 路由器，原本必须建立 `n(n-1)/2` 条全互联会话！
3. **路由反射器（Route Reflector, RR）破局**：大型网络只让客户端与 RR 互联，由 RR 负责反射路由，并附带 `ORIGINATOR_ID` 与 `CLUSTER_LIST` 属性防止反射成环；同时通常需要配置 `next-hop-self`，让客户端把外部下一跳解析到 RR 或边界路由器。大型 AS 一般部署至少两台 RR 做冗余。
4. **BGP 策略选路优先级（按序淘汰直至唯一胜出）**：
   1. 最高 **Weight**（Cisco/FRR 等实现的本地权重，仅本地有效，越大越优先）
   2. 最高 **LOCAL_PREF**（AS 内出站选路总开关，越大越优先；不传给 eBGP 邻居）
   3. 本地起源路由优于学来的路由（`network`/`aggregate` 产生的本地路由）
   4. 最短 **AS_PATH**（常被运营商故意重复填自己 ASN，称为 Prepending，用来引导流量避开拥塞口）
   5. 最低 **ORIGIN**（IGP < EGP < Incomplete）
   6. 最低 **MED**（建议邻居优先从哪条入口把流量送进本 AS；通常只在相邻 AS 间比较）
   7. **eBGP 优于 iBGP**（“热土豆路由”：尽早把流量甩给外部 AS）
   8. 到达 BGP Next-Hop 的内部 **IGP 开销最低**（同 AS 内继续比较）
   9. 更细的 tie-breaker（Router ID、邻居地址等）视厂商实现而异
5. **商业驱动（Gao-Rexford 模型）**：AS 间绝不是纯看跳数！你把流量发给**客户（Customer）**能赚钱，发给**对等方（Peer）**免费互换，发给**上游（Provider）**要付过路费。所以即使客户路由的 `AS_PATH` 更长，运营商也会通过调高 `LOCAL_PREF` 优先走客户 → 其次对等 → 最后上游，且遵循**无谷原则（Valley-Free）**绝不做亏本的中转商。

BGP 的这些特性决定了它的工程画像：**策略优先、收敛慢、会话脆弱、配置影响大**。一条错误的前缀通告可能把全球流量吸过来（路由劫持/泄露），所以生产上必须配置前缀过滤（Prefix-List）、`max-prefix` 上限、RPKI 起源验证，并对 BGP 会话与路由数量做监控。BGP 选路也不是“最优”的，而是“按本地策略最合适”的；这也是为什么同一个目的地址，去程和回程可能走完全不同的路径。

### Anycast 与 SD-WAN 工程概览

- **Anycast（任播）**：在伦敦、东京、北京的数十个数据中心同时用 BGP 通告**同一个公网 IP 前缀**（例如公共 DNS `1.1.1.1` / `8.8.8.8` 和根 DNS 的 13 个根服务器标识）。全球用户访问该 IP 时，互联网 BGP 会自然把流量引导至拓扑距离最近的存活节点——天然实现低延迟就近接入、高可用秒级故障转移与抗 DDoS 流量分散。注意 Anycast 对 TCP 也并非绝对不能用，但要求路由稳定、节点状态同步（例如连接表复制或四层代理），否则同一连接的不同包被路由到不同节点会直接 Reset；DNS over UDP 天然适合 Anycast。
- **SD-WAN（软件定义广域网）**：传统企业分支靠昂贵的 MPLS 专线互联。SD-WAN 进一步把**控制面集中化**（云端控制器下发策略），在廉价宽带/4G/5G/MPLS 多条物理链路之上建立加密 **Overlay 隧道**（如 IPSec/WireGuard），实时探测各链路丢包率、抖动与 RTT，把视频会议动态切往低抖动线路，把大文件备份分流到廉价宽带。

## 可运行代码：Dijkstra、Bellman-Ford 无穷计数与 BGP 选路

下面的 Python 脚本把本章的三个核心过程做成可运行的最小实现：堆优化 Dijkstra、无穷计数与毒性逆转模拟、BGP 选路与防环：

```python
import heapq


def dijkstra(graph: dict[str, dict[str, int]], src: str) -> tuple[dict, dict]:
    """堆优化 Dijkstra 算法，返回最短距离表与前驱节点表。"""
    dist = {node: float("inf") for node in graph}
    prev = {node: None for node in graph}
    dist[src] = 0
    pq = [(0, src)]
    visited = set()

    while pq:
        d, u = heapq.heappop(pq)
        if u in visited:
            continue
        visited.add(u)
        for v, w in graph[u].items():
            if dist[u] + w < dist[v]:
                dist[v] = dist[u] + w
                prev[v] = u
                heapq.heappush(pq, (dist[v], v))
    return dist, prev


def next_hop(prev: dict, src: str, dst: str) -> str:
    """顺着前驱回溯，找出 src 去往 dst 的第一跳。"""
    if dst == src or prev[dst] is None:
        return "-"
    cur = dst
    while prev[cur] != src:
        cur = prev[cur]
    return cur


def simulate_count_to_infinity(poison_reverse: bool = False) -> list[str]:
    """模拟 A—(4)—B—(1)—C 中 B-C 代价突发升至 50 时的 DV 更新过程。"""
    c_ab, c_bc_new = 4, 50
    d_a, via_a = 5, "B"   # 初始 A 经 B 到达 C (代价 5)
    d_b, via_b = 1, "C"   # 初始 B 直连到达 C (代价 1)
    logs = []
    for t in range(1, 20):
        if t % 2 == 1:
            # A 向 B 通告的距离（开启毒性逆转且 A 经 B 时谎报无穷）
            adv_a = float("inf") if (poison_reverse and via_a == "B") else d_a
            via_a_cost = c_ab + adv_a
            if c_bc_new <= via_a_cost:
                d_b, via_b = c_bc_new, "C"
            else:
                d_b, via_b = via_a_cost, "A"
        else:
            adv_b = float("inf") if (poison_reverse and via_b == "A") else d_b
            d_a, via_a = c_ab + adv_b, "B"
        if t <= 6 or d_b >= 49 or poison_reverse:
            logs.append(f"t={t:2d}: B={d_b}(via {via_b}), A={d_a}(via {via_a})")
        if d_b == 50 and d_a == 54:
            break
    return logs


def bgp_select_best(my_asn: int, routes: list[dict]) -> dict:
    """按 BGP 核心规则过滤环路并选出最优路径。"""
    valid = [r for r in routes if my_asn not in r["as_path"]]
    # 按 (-LOCAL_PREF, len(AS_PATH), is_ibgp, igp_cost) 排序选最小
    origin_rank = {"IGP": 0, "EGP": 1, "INCOMPLETE": 2}
    valid.sort(key=lambda r: (
        -r["local_pref"],
        len(r["as_path"]),
        origin_rank[r["origin"]],
        r["med"],
        0 if r["type"] == "eBGP" else 1,
        r["igp_cost"],
    ))
    return valid[0]


if __name__ == "__main__":
    topo = {
        "A": {"B": 2, "C": 5, "D": 1},
        "B": {"A": 2, "C": 3, "D": 2},
        "C": {"A": 5, "B": 3, "D": 3, "E": 1, "F": 5},
        "D": {"A": 1, "B": 2, "C": 3, "E": 1},
        "E": {"C": 1, "D": 1, "F": 2},
        "F": {"C": 5, "E": 2},
    }
    print("=== 1. Dijkstra 生成节点 A 的 FIB 转发表 ===")
    dist, prev = dijkstra(topo, "A")
    for dst in sorted(topo):
        if dst != "A":
            print(f"  目的 {dst}: 最短代价={dist[dst]}, 下一跳={next_hop(prev, 'A', dst)}")

    print("\n=== 2. 无穷计数 (无毒性逆转) ===")
    for row in simulate_count_to_infinity(poison_reverse=False):
        print(" ", row)

    print("\n=== 3. 开启毒性逆转后 ===")
    for row in simulate_count_to_infinity(poison_reverse=True):
        print(" ", row)

    print("\n=== 4. BGP 商业策略选路与防环 ===")
    candidates = [
        {"name": "环路路径", "local_pref": 300, "as_path": [174, 64501, 64599], "origin": "IGP", "med": 0, "type": "eBGP", "igp_cost": 1},
        {"name": "上游 Provider", "local_pref": 100, "as_path": [174, 64599], "origin": "IGP", "med": 10, "type": "eBGP", "igp_cost": 2},
        {"name": "免费 Peer(更长)", "local_pref": 200, "as_path": [13335, 2914, 64599], "origin": "IGP", "med": 50, "type": "eBGP", "igp_cost": 8},
    ]
    best = bgp_select_best(64501, candidates)
    print(f"  胜出路由: {best['name']} | AS_PATH={best['as_path']} | LOCAL_PREF={best['local_pref']}")
```

预期输出：

```text
=== 1. Dijkstra 生成节点 A 的 FIB 转发表 ===
  目的 B: 最短代价=2, 下一跳=B
  目的 C: 最短代价=3, 下一跳=D
  目的 D: 最短代价=1, 下一跳=D
  目的 E: 最短代价=2, 下一跳=D
  目的 F: 最短代价=4, 下一跳=D

=== 2. 无穷计数 (无毒性逆转) ===
  t= 1: B=9(via A), A=5(via B)
  t= 2: B=9(via A), A=13(via B)
  t= 3: B=17(via A), A=13(via B)
  t= 4: B=17(via A), A=21(via B)
  t= 5: B=25(via A), A=21(via B)
  t= 6: B=25(via A), A=29(via B)
  t=11: B=49(via A), A=45(via B)
  t=12: B=49(via A), A=53(via B)
  t=13: B=50(via C), A=53(via B)
  t=14: B=50(via C), A=54(via B)

=== 3. 开启毒性逆转后 ===
  t= 1: B=50(via C), A=5(via B)
  t= 2: B=50(via C), A=54(via B)

=== 4. BGP 商业策略选路与防环 ===
  胜出路由: 免费 Peer(更长) | AS_PATH=[13335, 2914, 64599] | LOCAL_PREF=200
```

## 面试高频与速查

**Q：RIB 和 FIB 有什么区别？为什么要把它们分开？** A：RIB 在控制面，存协议算出的多条候选路由（含 metric、AD、策略），由 CPU 与路由守护进程维护；FIB 在数据面，只保留每个前缀的最佳下一跳/出接口（或 ECMP 组），下发到 ASIC/NP/TCAM 或内核，做线速 LPM 转发。分开后，控制面可以慢速计算、复杂策略、频繁收敛，而数据面保持纳秒级转发；排障时 `show ip route` 看 RIB，`ip route get`/转发测试看实际选择。

**Q：Dijkstra 和 Bellman-Ford 的核心区别？为什么 OSPF 用前者、RIP 用后者？** A：Dijkstra 需要全网拓扑，贪心选最小距离并松弛，边权非负，$O((V+E)\log V)$；Bellman-Ford 只需邻居的距离向量，分布式迭代，能处理负权但不能防止“坏消息”造成的无穷计数。OSPF 洪泛 LSA 得到全局拓扑，用 Dijkstra 收敛快、无环路；RIP 为了实现简单用 DV，只能把无穷定义为 16 跳，适合小网。

**Q：OSPF 邻居卡在 `EXSTART/EXCHANGE` 或 `2-WAY` 怎么判断？** A：`2-WAY` 在广播网段的 DROther 之间是正常状态，不需要建立邻接；若邻居该 `FULL` 却卡在 `EXSTART/EXCHANGE`，优先查两端接口 MTU 是否一致、Router ID 是否冲突、是否有 ACL/防火墙丢弃 OSPF 报文，以及 `show ip ospf neighbor` 的邻居状态与 `show ip ospf interface` 的 MTU/区域配置。

**Q：为什么 iBGP 不能像 eBGP 那样随便转发？为什么需要路由反射器？** A：iBGP 不改写 AS_PATH，若把从 iBGP 邻居学到的路由再转发给另一个 iBGP 邻居，就可能形成 AS 内环路且无法用 AS_PATH 检测，所以规定水平分割。为让 `n` 台路由器都能学到外部路由，要么全互联 `n(n-1)/2` 条会话，要么用 RR 集中反射并用 `ORIGINATOR_ID`/`CLUSTER_LIST` 防环。部署 RR 要注意冗余、`next-hop-self` 与集群划分。

**Q：BGP 选路顺序里，LOCAL_PREF 和 MED 分别管什么？热土豆是什么？** A：LOCAL_PREF 是 AS 内部“出站选路”的总开关，越大越优先，决定本 AS 从哪个出口把流量送出去；MED 是给邻居的“入口偏好”，告诉对方优先从哪条入口把流量送进本 AS，通常只在相邻 AS 间比较。热土豆路由指多条路径其他属性相同时，选到达 Next-Hop 的内部 IGP 开销最小者，尽快把流量甩出本 AS，省自己的骨干带宽，常导致去回程不对称。

**Q：BGP 为什么用 TCP 179，而不是像 OSPF 那样直接跑在 IP 上？** A：BGP 处理的是海量前缀与策略，需要可靠、有序、可增量更新的大报文传输；直接复用 TCP 的可靠性、重传与流控，协议实现更简单。OSPF 需要组播发现、轻量级洪泛与自己的确认机制，且要在邻居发现阶段就工作，所以直接跑在 IP 协议号 89 上。

**Q：BGP 劫持和路由泄露怎么防？** A：劫持是恶意或误配通告不属于自己的前缀；泄露是把从某邻居学到的路由错误地再通告给其他邻居（例如把上游/对等路由变成中转）。防护：对 eBGP 邻居配前缀过滤（只收对方拥有/授权的前缀）、`max-prefix` 上限、RPKI ROA 起源验证、IRR 数据库核对、`LOCAL_PREF`/社区策略限制中转；监控前缀数量异常与路由突变，关键前缀可做 BGP 监控与告警。

**Q：Anycast 是什么？和单播、组播有什么区别？** A：单播是一对一、组播是一对多（按组地址分发）、任播是多台主机共享同一地址，路由把用户导向最近/最优的实例。Anycast 常用于 DNS（1.1.1.1、根 DNS）、CDN 与 DDoS 清洗；故障时节点撤销前缀实现秒级切换。它对无连接 UDP 最自然；TCP Anycast 需保证连接期间路由稳定或做状态同步。

**Q：OSPF 区域为什么要以 Area 0 为根？** A：区域间选路在 OSPF 中通过 ABR 的汇总 LSA 传播，本质上是距离矢量式的；若允许非骨干区任意互联成环，汇总路由可能互相循环。强制所有非骨干区连接到 Area 0，形成以骨干为根的两层无环结构，从拓扑上消除区域间环路；同时把拓扑震荡限制在区域内，提升扩展性。

**一句话记住：**

- RIB 是候选与策略，FIB 是唯一最佳；控制面慢算、数据面快转。
- 链路状态靠洪泛 + Dijkstra，收敛快、无计数到无穷；距离矢量靠邻居迭代，简单但怕坏消息。
- 无穷计数是“把别人经过我的旧路径当成新路”；毒性逆转只治两节点，治不了三人互踢。
- OSPF 用 DR/BDR 把邻接从平方降到线性，用 Area 0 把拓扑震荡关进区域。
- BGP 是路径矢量 + 策略优先：AS_PATH 防环，LOCAL_PREF 管出站、MED 管入站、热土豆管省钱。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| OSPF 邻居一直卡在 `EXSTART/EXCHANGE` 无法进入 `FULL` | 两端接口 MTU 不一致导致 DBD 大报文被丢弃或拒收 | 核查两端接口 MTU 保持一致，必要时临时排查 `ip ospf mtu-ignore` 定位隐患 |
| 新加了一台 BGP 路由器到 AS 内，却始终学不到另一台边界路由器发来的外部前缀 | 触犯了 iBGP 水平分割规则：既没有做 iBGP 全互联也没有配置路由反射器（RR） | 配置 iBGP Full Mesh 或部署冗余路由反射器（RR）并确认 Next-Hop-Self |
| 某小运营商误配置 BGP 通告了别人的热门前缀（如 YouTube），造成大面积黑洞（BGP 劫持） | 原生 BGP 缺乏密码学身份验证，默认信任邻居通告的前缀 | 部署 **RPKI（ROA 路由起源验证）**丢弃无效前缀，严格配置前缀过滤清单（Prefix-List）与 `max-prefix` 上限 |
| 给链路设了负权值后 Dijkstra 输出错误路径 | 贪心选择前提失效：已加入已确认集合的节点后来可能经由一条负权边绕出更短路径 | 路由度量值必须严格为正（通常按参考带宽/接口带宽计算）；含负权图须改用 Bellman-Ford |
| 千兆/万兆链路 OSPF 选路看起来“没区别”，流量走了次优路径 | 很多实现默认参考带宽较低（常见 100 Mbps），高速接口的 cost 被压成同一个最小值，掩盖了带宽差异 | 统一调整 `auto-cost reference-bandwidth`（如按 100 Gbps 设置），并核对各接口 `ip ospf cost`；全 AS 保持一致 |
| 广播网段上两台路由器长期停在 `2-WAY`，误判为邻居故障 | 广播网段中 DROther 之间本来就不建立邻接，只有与 DR/BDR 才到 `FULL` | 用 `show ip ospf neighbor` 看角色与状态；若该 `FULL` 的邻居仍卡住，再查 MTU、ACL 与 Router ID 冲突 |
| BGP 只通告汇总路由，明细流量却进了黑洞 | 汇总块包含未分配的地址，或明细路由被 `summary-only` 抑制但没有配置丢弃路由 | 为汇总块配置黑洞/丢弃路由兜底；核对 `show ip bgp <prefix>` 与 `show ip route`，确认明细是否被正确抑制/通告 |
| 去程与回程路径不对称，延迟/丢包表现不一致 | 两端各自按热土豆、LOCAL_PREF 或 MED 选路，去回程不共享同一策略 | 用 `traceroute`/`mtr` 双向测，结合 `show ip bgp` 看各方向选路；通过 LOCAL_PREF、MED、Prepending 或流量工程调整 |
| BGP 会话频繁 flap 或收敛很慢 | 链路抖动、MTU/ACL 问题、`max-prefix` 触发、路由振荡、缺少 BFD | 看日志与 `show ip bgp summary` 的 Up/Down 与 MsgRcvd/Sent；开启 BFD、调整 timers/graceful restart，排查前缀震荡与 `max-prefix` |

### 排错命令与定位步骤

以下命令以 Linux + FRR（Free Range Routing，命令风格与 Cisco 类似）为例；不同厂商/版本命令略有差异，思路一致：**先确认控制面状态，再看路由选择，最后验证数据面与路径**。

**第 1 步：主机视角看实际选路与路径**

```bash
# 路由表与一次具体选路：确认出接口、下一跳、源地址
ip route show
ip route get 203.0.113.10

# 看路径（TCP 443 探测可绕过只放行 TCP 的防火墙）；mtr 持续观察丢包与抖动
traceroute -n -T -p 443 203.0.113.10
mtr -rc 20 203.0.113.10
```

示例输出：

```text
203.0.113.10 via 192.0.2.1 dev eth0 src 192.0.2.10 uid 1000
traceroute to 203.0.113.10 (203.0.113.10), 30 hops max, 60 byte packets
 1  192.0.2.1 ...
 2  198.51.100.1 ...
 3  203.0.113.10 ...
```

若 `ip route get` 的下一跳与预期不符，先回到控制面看谁通告了更具体的路由；若路径在某跳后全星号且业务不通，考虑黑洞或策略丢弃。

**第 2 步：OSPF 控制面检查**

```bash
# FRR 示例；Cisco 设备在 enable 模式下用同样命令
vtysh -c "show ip ospf neighbor"
vtysh -c "show ip ospf interface brief"
vtysh -c "show ip route ospf"
vtysh -c "show ip ospf database"
```

示例输出（节选）：

```text
Neighbor ID     Pri State           Dead Time Address         Interface
10.0.0.2          1 Full/DR         00:00:38  10.0.0.2        eth0:10.0.0.1
10.0.0.3          1 Full/Backup     00:00:35  10.0.0.3        eth0:10.0.0.1
```

关注：状态是否 `FULL`、ROLE 是否 `DR/BDR/DROther`、Dead Time 是否正常刷新；`show ip ospf interface brief` 核对 Area、Cost、MTU；`show ip route ospf` 看是否真的装进了路由表。

**第 3 步：BGP 控制面与选路检查**

```bash
# 会话是否 Established、收了多少前缀、是否触发 max-prefix
vtysh -c "show ip bgp summary"

# 看某前缀的多条候选路径，结合 LOCAL_PREF / AS_PATH / MED / next-hop 判断为何选它
vtysh -c "show ip bgp 203.0.113.0/24"

# 核对向邻居实际通告了什么（排查“我发了但对方没收到”）
vtysh -c "show ip bgp neighbors 198.51.100.2 advertised-routes"
```

示例输出（节选）：

```text
BGP router identifier 198.51.100.1, local AS number 64501
Neighbor        V  AS    MsgRcvd MsgSent  TblVer  InQ OutQ Up/Down   State/PfxRcd
198.51.100.2    4  64502    1234    5678      12    0    0 01:23:45  842
```

`State/PfxRcd` 为数字表示已 Established 且收到该数量前缀；若显示 `Active`/`Idle`/`Connect`，先查 TCP 179 可达性、ACL、对端地址与 AS 配置；`PfxRcd` 为 0 或触发 `max-prefix` 要查对端通告与过滤策略。看具体前缀时，确认 `AS_PATH` 是否含本 AS（被防环丢弃）、`LOCAL_PREF`/`MED` 是否符合预期、`next-hop` 是否可达。

**第 4 步：抓包与事件日志**

```bash
# OSPF 直接跑在 IP 协议 89；BGP 跑在 TCP 179
sudo tcpdump -nn -i any -c 10 'ip proto 89'
sudo tcpdump -nn -i any -c 20 'tcp port 179'
```

OSPF 抓包可看到 Hello 的邻居列表与区域；BGP 抓包可看到 OPEN/UPDATE/NOTIFICATION，`NOTIFICATION` 中的错误码能直接指出是 hold timer 超时、前缀错误还是管理性关闭。再结合 `show logging`/系统日志看会话 flap 原因与时间线。

**第 5 步：数据面验证与路径对比**

```bash
# 验证数据面是否按控制面预期转发（注意有些设备会走硬件 FIB，需在实际流量路径上测）
ping -c 3 203.0.113.10
traceroute -n 203.0.113.10
# 反向路径也要测：在远端执行到本端的 traceroute，观察是否对称
```

控制面正确、数据面不通时，排查转发硬件/内核 FIB 是否下发、ACL/策略路由是否覆盖、ARP/ND 是否解析成功。路由协议只决定“往哪走”，不保证最后一跳的链路与防火墙放行。

### 工程实践建议

- **分层与汇总**：企业/城域网按区域设计 OSPF，Area 0 保持健壮，非骨干区通过 ABR 汇总；不要把所有路由器塞进一个平面区域，也不要在非骨干区之间随意互联。
- **参考带宽与 cost 统一**：全 AS 统一 `auto-cost reference-bandwidth`，避免千兆/万兆链路 cost 相同导致选路失真；必要时手动 `ip ospf cost` 做流量工程。
- **iBGP 设计**：大规模使用冗余 RR，明确 `next-hop-self`、集群划分与 RR 客户端关系；不要指望全互联能撑到几百台路由器。
- **BGP 安全与稳定**：对每个 eBGP 邻居做前缀过滤与 `max-prefix`，逐步启用 RPKI；避免把默认路由或上游路由无意泄露给对等/客户；变更前用 route-map 预演并保留回滚。
- **收敛与快速检测**：关键链路启用 BFD，合理配置 OSPF/BGP timers；对业务敏感的路径做双向探测，别只看单向 traceroute。
- **流量工程要双向看**：LOCAL_PREF、MED、Prepending 只影响一个方向；调整前用 `show ip bgp` 与 `mtr` 确认去程、回程各自的选择。
- **监控与可观测性**：监控 BGP 会话状态、前缀数量突变、OSPF 邻居变化、路由震荡与 FIB 下发状态；把 `show ip bgp summary` 的关键字段做成指标，比事后查日志快。
- **变更纪律**：路由是全局共享基础设施，任何 prefix-list/route-map 改动都要有评审、灰度与回滚；Anycast 节点的健康检查失败要自动撤销前缀。

## 实战小任务：模拟链路故障，看 FIB 如何重收敛

**目标**（15–30 分钟）：用 Python 载入第 4 章的 6 节点拓扑，计算源点 `A` 的 FIB；移除 `D—E` 链路后重新计算，输出变更前后对比。你会得到与练习 1 一致的结果，并能解释“为什么 `E` 的下一跳仍然是 `D`”。

**步骤**：

1. 运行下面的 Python 脚本（仅标准库 `heapq`）。它会把 Dijkstra 的“距离表 + 前驱表”转换为每个目的的“代价 + 第一跳”。

```python
import heapq


def dijkstra(graph: dict[str, dict[str, int]], src: str) -> tuple[dict, dict]:
    """堆优化 Dijkstra：返回最短距离表与前驱节点表。"""
    dist = {node: float("inf") for node in graph}
    prev = {node: None for node in graph}
    dist[src] = 0
    pq = [(0, src)]
    visited = set()
    while pq:
        d, u = heapq.heappop(pq)
        if u in visited:
            continue
        visited.add(u)
        for v, w in graph[u].items():
            if dist[u] + w < dist[v]:
                dist[v] = dist[u] + w
                prev[v] = u
                heapq.heappush(pq, (dist[v], v))
    return dist, prev


def first_hop(prev: dict, src: str, dst: str) -> str:
    """顺着前驱回溯，找出 src 去往 dst 的第一跳；不可达返回 '-'。"""
    if dst == src:
        return "-"
    if prev[dst] is None:
        return "unreachable"
    cur = dst
    while prev[cur] != src:
        cur = prev[cur]
    return cur


def fib(graph: dict[str, dict[str, int]], src: str) -> dict[str, tuple[float, str]]:
    """把 Dijkstra 结果整理成 FIB：目的 -> (代价, 第一跳)。"""
    dist, prev = dijkstra(graph, src)
    return {dst: (dist[dst], first_hop(prev, src, dst)) for dst in graph if dst != src}


if __name__ == "__main__":
    topo = {
        "A": {"B": 2, "C": 5, "D": 1},
        "B": {"A": 2, "C": 3, "D": 2},
        "C": {"A": 5, "B": 3, "D": 3, "E": 1, "F": 5},
        "D": {"A": 1, "B": 2, "C": 3, "E": 1},
        "E": {"C": 1, "D": 1, "F": 2},
        "F": {"C": 5, "E": 2},
    }

    before = fib(topo, "A")
    print("=== 变更前 FIB（源 A） ===")
    for dst in sorted(before):
        print(f"{dst}: cost={before[dst][0]}, next_hop={before[dst][1]}")

    # 复制一份拓扑并移除 D—E 双向链路
    broken = {node: dict(neigh) for node, neigh in topo.items()}
    broken["D"].pop("E")
    broken["E"].pop("D")

    after = fib(broken, "A")
    print("=== 移除 D-E 后 FIB（源 A） ===")
    for dst in sorted(after):
        print(f"{dst}: cost={after[dst][0]}, next_hop={after[dst][1]}")

    print("=== 变化 ===")
    for dst in sorted(before):
        if before[dst] != after[dst]:
            print(f"{dst}: {before[dst][0]} -> {after[dst][0]} (next_hop {before[dst][1]} -> {after[dst][1]})")
```

2. 对照手算：`A→D→C` 取代了 `A→D→E→C`，`E` 变为 `A→D→C→E`，`F` 变为 `A→D→C→E→F`；`B`、`D` 不受影响。
3. 思考：为什么 `E` 的 cost 从 2 变成 5，下一跳却还是 `D`？如果再加一条 `B—E` 权重 1 的链路，下一跳会怎么变？（可改代码验证）

**预期输出**：

```text
=== 变更前 FIB（源 A） ===
B: cost=2, next_hop=B
C: cost=3, next_hop=D
D: cost=1, next_hop=D
E: cost=2, next_hop=D
F: cost=4, next_hop=D
=== 移除 D-E 后 FIB（源 A） ===
B: cost=2, next_hop=B
C: cost=4, next_hop=D
D: cost=1, next_hop=D
E: cost=5, next_hop=D
F: cost=7, next_hop=D
=== 变化 ===
C: 3 -> 4 (next_hop D -> D)
E: 2 -> 5 (next_hop D -> D)
F: 4 -> 7 (next_hop D -> D)
```

**验收标准**：输出与练习 1 的答案一致（C=4、E=5、F=7，第一跳均为 D）；能解释 `A→D→C→E` 的代价构成（1+3+1=5）；能说明 Dijkstra 要求边权非负；能说出“下一跳不变但代价变化”在真实网络里的含义（报文仍从 D 出，但后续路径变了，若 D 后面拥塞或丢包，traceroute 才看得出变化）。

**可选扩展**：加入 `B—E` 权重 1 的链路，验证 `E` 的下一跳是否变成 `B`（代价 2+1=3）；或把 `A—D` 的权重提高到 10，观察下一跳变化；也可以把 Dijkstra 换成 Bellman-Ford，对比两者的迭代过程与复杂度。

## 本章小结

- **RIB vs FIB**：控制面负责算路与策略，数据面负责线速转发；RIB 多候选、FIB 单最佳，排障要区分“表里有路由”和“实际转发选择”。
- **链路状态（Dijkstra / OSPF）**：洪泛 LSA 得到全局拓扑，各自跑 SPF；边权非负，收敛快、无计数到无穷；DR/BDR 把邻接从平方降到线性，Area 0 分层把拓扑震荡关进区域。
- **距离矢量（Bellman-Ford / RIP）**：只依赖邻居通告，实现简单；坏消息导致无穷计数，RIP 用 16 跳封顶；毒性逆转只根治两节点环路，治不了 3 节点以上。
- **OSPF**：IP 协议 89，五种报文，邻居状态机 `DOWN→INIT→2-WAY→EXSTART→EXCHANGE→LOADING→FULL`；`2-WAY` 对 DROther 正常，`EXSTART` 卡住先查 MTU。
- **BGP-4**：TCP 179，路径矢量 `AS_PATH` 防环；eBGP 加 ASN、iBGP 水平分割，RR 用 `ORIGINATOR_ID`/`CLUSTER_LIST` 防环；LOCAL_PREF 管出站、MED 管入站、热土豆省钱；商业关系客户 > 对等 > 上游。
- **Anycast/SD-WAN**：Anycast 用同一前缀多地点通告实现就近与故障切换；SD-WAN 用集中控制面 + 多链路 Overlay + 探测调优。
- **遇到问题查哪里**：主机 `ip route get`/`traceroute`；OSPF 看 `show ip ospf neighbor`/`interface brief`/`database`；BGP 看 `show ip bgp summary` 与具体前缀的 `show ip bgp <prefix>`；抓包看 IP 协议 89 与 TCP 179。

网络层已能把分组从地球一端送达另一端——但 IP 依然是**尽力而为、可能丢包、乱序、重复**的。下一章第 5 章我们将升入**传输层**，解剖 UDP 与 TCP 的 20 字节首部、字节流模型、三次握手/四次挥手以及完整的 11 状态有限状态机。

## 动手练习与思考题

1. **Dijkstra 拓扑变化重算**：在图 4-1 中，假设链路 `D—E` 突然中断（移除边 `(D, E)`），其余边权不变。请从源点 `A` 重新手推最短路径，写出 `C`、`E`、`F` 的新最短代价、完整路径与 `A` 的新下一跳。

<details>
<summary>参考答案与解题思路</summary>

断开 `D—E` 后，原本经 `A→D→E` 的廉价通道消失：

- 初始化 `N'={A}`：`B:2(A), C:5(A), D:1(A), E:∞, F:∞`。
- 加入 `D(1)`：经 D 松弛 C 得 `1+3=4(D)`；经 D 松弛 B 得 `1+2=3`（劣于 2，不改）。
- 加入 `B(2)`：经 B 松弛 C 得 `2+3=5`（劣于 4，不改）。
- 加入 `C(4)`：经 C 松弛 E 得 `4+1=5(C)`，松弛 F 得 `4+5=9(C)`。
- 加入 `E(5)`：经 E 松弛 F 得 `5+2=7(E)`（优于 9！）。
- 加入 `F(7)`：全部完成。

最终结果：

- `C`：代价 **4**，路径 `A → D → C`，下一跳 **D**
- `E`：代价 **5**，路径 `A → D → C → E`，下一跳 **D**
- `F`：代价 **7**，路径 `A → D → C → E → F`，下一跳 **D**

注意 `B` 与 `D` 的最短代价不变；`A→D` 仍是到 C/E/F 的第一跳，变化发生在 D 之后的下游路径。

</details>

2. **毒性逆转为何防不住 3 节点环路？** 构造一个 4 节点图：`A` 与 `B` 相连、`B` 与 `C` 相连、`A` 与 `C` 相连（三角形边权均为 1），且只有 `C` 直连目标 `D`（边权 1）。某时刻 `C—D` 突然断开（代价变为无穷大），请给出一种更新顺序，证明即便开启了毒性逆转，A、B、C 三者仍会陷入无穷计数！

<details>
<summary>参考答案与解题思路</summary>

初始稳定状态：$D_C(D)=1$（直连），$D_A(D)=2$（经 C），$D_B(D)=2$（经 C）。注意：**A 和 B 此时互相并不以对方为下一跳**，所以毒性逆转不会在 A—B 之间撒谎报 $\infty$！A 向 B 正常通告 `2`，B 向 A 正常通告 `2`。

1. `C—D` 断开，C 从 A 和 B 学到 `2`，此时 A、B 之前各自只向 **C** 谎报了 $\infty$（因为它们原来经由 C）；但如果某次异步丢失/延迟使 A 先收到 B 的 `2` 而不依赖 C：设 C 把 `D` 置为不可达并通知 A，A 失去经 C 的路由 `2` 后，立刻看到 B 此前正常通告的 `2`（因 B 原先走 C 而非走 A，没对 A 毒性逆转！），于是 A 改选经 B 去往 D，新代价变为 `1 + 2 = 3`，并向 B 正常通告 `3`！
2. 紧接着 B 也得知 C 失效，它看到 A 刚报上来的 `3`，改选经 A 去往 D，代价涨为 `4`……
3. 随后 A→`5`、B→`6`、A→`7`……三节点（C 也可能重新经 A/B 卷入）再度陷入无穷计数！毒性逆转无法打破 3 跳及以上的环路。

关键洞察：毒性逆转只对“我依赖你”的邻居关系撒谎；三角拓扑中 A、B 平日互不依赖，断开后仍能通过对方形成新的依赖环，而旧通告已经足够让它们“互相欺骗”。

</details>

3. **BGP “热土豆”选路悖论**：假设大型云厂商 AS 100 在北京和深圳各有一个与运营商 AS 200 的互联出口。一个位于深圳的用户访问 AS 100 的某台北京服务器，在回程时 AS 100 默认按 BGP 规则会选择从**北京**就把包交给 AS 200，还是专程用自己的骨干网运到深圳再交给 AS 200？请结合 BGP 选路优先级说明理由，以及为什么这往往导致“去程和回程路径不对称”？

<details>
<summary>参考答案与解题思路</summary>

默认情况下（若 `LOCAL_PREF`、`AS_PATH`、`ORIGIN`、`MED` 均相同），BGP 走到“到达 Next-Hop 的内部 IGP 开销最小”这条规则：北京服务器会把包直接交给**北京互联出口**甩给 AS 200，因为这样最省云厂商自己的跨省骨干带宽！同理，AS 200 在深圳收到用户的请求包时，也会就近甩给 AS 100 的深圳出口（这叫**热土豆路由 Hot-Potato Routing**）。

结果就是经典的不对称路由：用户→服务器走“深圳进 AS 100 → AS 100 内部骨干 → 北京”，服务器→用户走“北京出 AS 100 → AS 200 骨干 → 深圳”。如果两家运营商骨干网质量差异巨大，就会出现明显的上下行延迟偏差。工程上可用 LOCAL_PREF/MED/Prepending 或调整出口策略影响选路，但要注意只改一个方向可能让回程更差，必须双向测量。

</details>

4. **OSPF 区域设计检验**：为什么 OSPF 强制要求所有非骨干区域（Area 1, Area 2...）都必须连接到骨干区域 **Area 0**，而不能随意让 Area 1 只和 Area 2 相连？

<details>
<summary>参考答案与解题思路</summary>

因为 **OSPF 在区域之间其实退化成了距离矢量方式！** ABR 向其他区域只通告汇总后的前缀和代价（Type 3 Summary LSA），不再传递细粒度拓扑图。如果允许非骨干区任意相连形成环路（如 Area 0 — Area 1 — Area 2 — Area 0），汇总路由在跨区传播时就会丢失全局视野，重演类似的距离矢量环路风险。强制把所有区域组织成**以 Area 0 为根的星型两层无环结构**（逻辑上的骨干必须连续），从拓扑结构上根除了区域间选路成环。

补充：跨区的流量必须经过 Area 0（或虚链路），这样 ABR 只需处理“区域内类型 1/2 LSA + 区域间类型 3 LSA”，SPF 计算规模可控，拓扑震荡也被限制在发起区域内。

</details>
