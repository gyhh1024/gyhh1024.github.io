---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 4
series_title: 计算机网络
tags: [路由算法, Dijkstra, OSPF, BGP]
title: 计算机网络 04 · 路由算法与自治系统：OSPF 与 BGP
summary: 辨析转发表 FIB 与路由表 RIB，完整手推 Dijkstra 与 Bellman-Ford（含无穷计数与毒性逆转），剖析 OSPF 分区洪泛、BGP 策略选路、路由反射器与 Anycast。
---

## 本章目标与前置知识

第 3 章解决了“IP 地址长什么样、路由器怎么查表”，但回避了一个最关键的问题：**转发表里的每一条下一跳到底是谁算出来的？**现代互联网由超过七万个各自独立运营的网络（自治系统 AS）拼接而成，既有追求最短路径的域内协议（OSPF），也有权衡商业利益与防环的域间协议（BGP）。读完本章后你应当能够：

- 清晰区分**控制平面路由表（RIB）**与**数据平面转发表（FIB）**的职责与硬件实现差异。
- 在给定带权图上完整手推 **Dijkstra 链路状态算法**的迭代状态表，还原最短路径树并生成本地转发表。
- 推演 **Bellman-Ford 距离矢量方程**，解释“好消息传得快、坏消息传得慢”的**无穷计数**机制及**毒性逆转**的失效边界。
- 理解 **OSPF** 的 LSA 洪泛、DR/BDR 选举与 Area 分层设计思想。
- 掌握 **BGP-4** 的路径矢量防环、iBGP 路由反射器（RR）、完整选路优先级链与 Gao-Rexford 商业原则，并了解 Anycast 与 SD-WAN 的工程定位。

**前置知识**：第 3 章的 CIDR 与最长前缀匹配（LPM）、基础图论（加权无向图、优先队列）。

## 控制平面与数据平面：RIB vs FIB

每台现代路由器内部都严格划分为两个层面，这正是理解一切路由协议的钥匙：

- **控制平面（Control Plane）→ 路由表（RIB, Routing Information Base）**：运行在路由器通用 CPU 上的软件进程（如 OSPF、BGP、IS-IS 守护进程）。它和邻居交换拓扑或前缀信息，算出**最优路由**并连同多种备选路径、管理距离（AD）、度量值（Metric）一起存入内存中的 RIB（可能同时存在去往同一前缀的直连、OSPF 和 BGP 多条候选）。
- **数据平面（Data Plane）→ 转发表（FIB, Forwarding Information Base）**：控制平面把各前缀唯一的**最佳下一跳与出接口**精简后“下发”到转发芯片（ASIC/NP/TCAM 或内核快速表项）中形成 FIB。当 100 Gbps 流量涌入时，数据平面以纳秒级完成 LPM 查表转发，**绝不惊动控制平面 CPU**。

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

在**所有边权非负**的前提下，Dijkstra 维护一个已确定最短距离的集合 $N'$，每轮贪心地从 $V \setminus N'$ 中选出当前估计距离 $D(u)$ 最小的节点 $u$ 加入 $N'$，再对其所有尚未确认的邻居 $v$ 执行**松弛（Relaxation）**：

$$
D(v) \leftarrow \min\bigl\{D(v),\; D(u) + c(u, v)\bigr\}
$$

若更新成功，同时记录前驱 $p(v) = u$。在图 4-1 上以源点 `A` 逐步手推（格子记录 `距离(前驱)`）：

| 步 | 新入 $N'$ | 集合 $N'$ | $B$ | $C$ | $D$ | $E$ | $F$ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | `A` | `{A}` | `2(A)` | `5(A)` | **`1(A)`** | `∞` | `∞` |
| 1 | `D` | `{A,D}` | **`2(A)`** | `4(D)` | `1(A)` | `2(D)` | `∞` |
| 2 | `B` | `{A,D,B}` | `2(A)` | `4(D)` | `1(A)` | **`2(D)`** | `∞` |
| 3 | `E` | `{A,D,B,E}` | `2(A)` | **`3(E)`** | `1(A)` | `2(D)` | `4(E)` |
| 4 | `C` | `{A,D,B,E,C}` | `2(A)` | `3(E)` | `1(A)` | `2(D)` | **`4(E)`** |
| 5 | `F` | `{A,D,B,E,C,F}` | `2(A)` | `3(E)` | `1(A)` | `2(D)` | `4(E)` |

顺着前驱回溯就能立刻生成节点 `A` 的转发表：去往 `B` 经直连下一跳 **`B`**（总代价 2）；去往 `D`、`E`、`C`、`F` 的**第一跳全部都是 `D`**（路径 `A→D→E→C` 总代价仅 3，比直连 `A→C` 的 5 更便宜！）。朴素数组实现复杂度为 $O(V^2)$，采用二叉堆优先队列优化后为 $O((V + E)\log V)$。

## 距离矢量路由：Bellman-Ford 与无穷计数

与链路状态需要全局拓扑不同，**距离矢量（Distance-Vector, DV，典型代表 RIP）**遵循“只问邻居，各自迭代”的分布式哲学，核心是著名的 **Bellman-Ford 方程**：

$$
D_x(y) = \min_{v \in N(x)}\bigl\{c(x, v) + D_v(y)\bigr\}
$$

节点 $x$ 根本不知道全网长什么样，只把自己的距离向量发给直连邻居 $v$，然后据此不断修正自己到各目标的最短估计。

### 无穷计数（Count-to-Infinity）：“好消息快、坏消息慢”

DV 算法的最大噩梦是**链路代价突然变大或断开**。看一个只有 3 个节点的极简链：`A —(4)— B —(1)— C`。稳定时 $D_B(C)=1$（直连），$D_A(C)=5$（经 B）。

现在假设 `B—C` 链路突然劣化，代价从 `1` 飙升至 **`50`**！

- **好消息**：如果反过来是 `50` 降到 `1`，B 会立刻把 $D_B(C)=1$ 通知 A，一轮内 A 就收敛到 `5`。
- **坏消息**：在 B 准备重新计算时，它手里还攥着 A **上一次通告的旧消息**“我到 C 只要 5！”——B 根本不知道 A 那条路径其实是**绕回 B 自己**的！于是灾难开始了：
  - $t=1$：B 发现 `min(50, 4 + D_A(C)) = min(50, 4 + 5) = 9`，高兴地把新路线改走 `A`，并通告 $D_B(C)=9$。
  - $t=2$：A 收到 B 说涨到 `9`，无奈更新 $D_A(C) = 4 + 9 = 13$，再告诉 B。
  - $t=3$：B 又算 $4 + 13 = 17$；$t=4$：A 算 `21`；……一路交替 **+4、+4 地互相欺骗**，直到第 13 轮 B 发现 `4 + 53 = 57 > 50` 才猛然醒悟改回直连 `50`（最终 $t=14$ 收敛到 `B=50, A=54`）！

如果 `B—C` 是彻底断开（代价 $\infty$），两人就会陷入死循环不断累加。因此 RIP 协议被迫把 $\infty$ 强行定义为 **16 跳**，限制了它只能用于小型局域网。

### 毒性逆转（Poison Reverse）及其局限

针对上述 2 节点乒乓环路，工程解法很直观：**如果 B 去往 C 的最佳路径依赖 A，那么 B 向 A 通告时就撒谎说 $D_B(C) = \infty$**；同理 A 去往 C 依赖 B，于是 A 告诉 B 说 $D_A(C) = \infty$。这样 `B—C` 劣化到 50 时，B 看到 A 的距离是 $\infty$，绝不会错误绕回 A，瞬间收敛至 50！

> [!NOTE]
> **毒性逆转并非万能！** 如果环路涉及 **3 个或更多节点**（例如三角形 A-B-C 均经由彼此绕行到断连的 D），两个节点间的“单跳反向撒谎”无法阻断三人互相踢皮球，仍可能发生无穷计数。因此生产级域内路由早已全面倒向基于拓扑全局视野的 OSPF / IS-IS。

## OSPF：把链路状态工程化到企业与城域网

**OSPF（Open Shortest Path First）**是当今应用最广的内部网关协议（IGP），直接封装在 IP 协议号 **`89`** 之上（不走 TCP/UDP，自带确认与重传）：

1. **五种核心报文**：`Hello`（每 10 s 发现并保活邻居）、`DBD`（交换 LSDB 摘要清单）、`LSR`（请求缺失条目）、`LSU`（推送完整 LSA 链路状态通告）、`LSACK`（确认收到）。
2. **DR / BDR 选举消除 $O(n^2)$ 邻接**：若一个以太网广播子网里挂了 $n = 20$ 台路由器，两两全互联需要 $n(n-1)/2 = 190$ 个邻接同步关系。OSPF 在网段内选出**指定路由器 DR** 和**备份 BDR**，其余 `DROther` 仅与 DR/BDR 建立邻接，同步开销瞬间降为线性 $O(n)$。
3. **Area 区域分层**：如果全公司上千台路由器塞进一张平面图，任何一条边抖动都要触发全网重算 Dijkstra！OSPF 将自治系统切分为**骨干区 Area 0**（强制要求所有非骨干区直接或经虚链路相连）和多个常规非骨干区（如 Area 1、Area 2）。跨区边界由 **ABR（区域边界路由器）**只汇总通告路由前缀，把细粒度拓扑震荡死死关在本区域内。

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
2. **eBGP 与 iBGP 水平分割 → 路由反射器（RR）**：
   - 跨 AS 的会话叫 **eBGP**（每过一跳自动把本 AS 加到 `AS_PATH` 头部）。
   - 同 AS 内部传播外部路由的会话叫 **iBGP**（不改写 `AS_PATH`）。正因为不改写 `AS_PATH`，iBGP 只能规定一条硬性的**水平分割规则**：“从一台 iBGP 邻居学到的路由，**绝不**再转发给另一台 iBGP 邻居”。这导致 AS 内若有 $n$ 台 BGP 路由器，原本必须建立 $n(n-1)/2$ 条全互联会话！
   - 大型网络用**路由反射器（Route Reflector, RR）**破局（图 4-2）：只让客户端与 RR 互联，由 RR 负责反射路由，并附带 `ORIGINATOR_ID` 与 `CLUSTER_LIST` 属性防止反射成环。
3. **BGP 策略选路优先级（按序淘汰直至唯一胜出）**：
   1. 最高 **Weight**（思科私有，仅本地有效）
   2. 最高 **LOCAL_PREF**（AS 内出站选路总开关，越大越优先）
   3. 本地起源路由优于学来的路由
   4. 最短 **AS_PATH**（常被运营商故意重复填自己 ASN，称为 Prepending 来引导流量避开拥塞口）
   5. 最低 **ORIGIN**（IGP < EGP < Incomplete）
   6. 最低 **MED**（建议邻居优先从哪条入口把流量送进本 AS）
   7. **eBGP 优于 iBGP**（“热土豆路由”：尽早把流量甩给外部 AS）
   8. 到达 BGP Next-Hop 的内部 **IGP 开销最低**
4. **商业驱动（Gao-Rexford 模型）**：AS 间绝不是纯看跳数！你把流量发给**客户（Customer）**能赚钱，发给**对等方（Peer）**免费互换，发给**上游（Provider）**要付过路费。所以即使客户路由的 `AS_PATH` 更长，运营商也会通过调高 `LOCAL_PREF` 优先走客户 → 其次对等 → 最后上游，且遵循**无谷原则（Valley-Free）**绝不做亏本的中转商。

### Anycast 与 SD-WAN 工程概览

- **Anycast（任播）**：在伦敦、东京、北京的数十个数据中心同时用 BGP 通告**同一个公网 IP 前缀**（例如公共 DNS `1.1.1.1` / `8.8.8.8` 和所有 13 组根 DNS 服务器）。全球用户访问该 IP 时，互联网 BGP 会自然把流量引导至拓扑距离最近的存活节点——天然实现低延迟就近接入、高可用秒级故障转移与抗 DDoS 流量分散。
- **SD-WAN（软件定义广域网）**：传统企业分支靠昂贵的 MPLS 专线互联。SD-WAN 进一步把**控制面集中化**（云端控制器下发策略），在廉价宽带/4G/5G/MPLS 多条物理链路之上建立加密 **Overlay 隧道**（如 IPSec/WireGuard），实时探测各链路丢包率、抖动与 RTT，把视频会议动态切往低抖动线路，把大文件备份分流到廉价宽带。

## 可运行代码：Dijkstra、Bellman-Ford 无穷计数与 BGP 选路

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

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| OSPF 邻居一直卡在 `EXSTART/EXCHANGE` 无法进入 `FULL` | 两端接口 MTU 不一致导致 DBD 大报文被丢弃或拒收 | 核查两端接口 MTU 保持一致，必要时临时排查 `ip ospf mtu-ignore` 定位隐患 |
| 新加了一台 BGP 路由器到 AS 内，却始终学不到另一台边界路由器发来的外部前缀 | 触犯了 iBGP 水平分割规则：既没有做 iBGP 全互联也没有配置路由反射器（RR） | 配置 iBGP Full Mesh 或部署冗余路由反射器（RR）并确认 Next-Hop-Self |
| 某小运营商误配置 BGP 通告了别人的热门前缀（如 YouTube），造成大面积黑洞（BGP 劫持） | 原生 BGP 缺乏密码学身份验证，默认信任邻居通告的前缀 | 部署 **RPKI（ROA 路由起源验证）**丢弃无效前缀，严格配置前缀过滤清单（Prefix-List）与 `max-prefix` 上限 |
| 给链路设了负权值后 Dijkstra 输出错误路径 | 贪心选择前提失效：已加入 $N'$ 的节点后来可能经由一条负权边绕出更短路径 | 路由度量值必须严格为正（通常按参考带宽/接口带宽计算）；含负权图须改用 Bellman-Ford |

## 本章小结

- 控制平面协议（RIB）负责协作计算，数据平面（FIB）负责线速查表，二者解耦让路由器既能运行复杂策略又不拖累转发吞吐。
- **链路状态（Dijkstra / OSPF）**以洪泛换取全局视野与快速收敛，靠 DR/BDR 和 Area 0 分层控制扩展规模；**距离矢量（Bellman-Ford / RIP）**受限于无穷计数，毒性逆转仅根治 2 节点环路。
- **BGP-4** 通过 TCP 179、`AS_PATH` 防环、路由反射器与策略优先链（`LOCAL_PREF` > `AS_PATH`）将商业关系编码进互联网骨架，支撑了 Anycast 等全球分发架构。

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
- `C`：代价 **`4`**，路径 `A → D → C`，下一跳 **`D`**
- `E`：代价 **`5`**，路径 `A → D → C → E`，下一跳 **`D`**
- `F`：代价 **`7`**，路径 `A → D → C → E → F`，下一跳 **`D`**

</details>

2. **毒性逆转为何防不住 3 节点环路？** 构造一个 4 节点图：`A` 与 `B` 相连、`B` 与 `C` 相连、`A` 与 `C` 相连（三角形边权均为 1），且只有 `C` 直连目标 `D`（边权 1）。某时刻 `C—D` 突然断开（代价变为 $\infty$），请给出一种更新顺序，证明即便开启了毒性逆转，A、B、C 三者仍会陷入无穷计数！

<details>
<summary>参考答案与解题思路</summary>

初始稳定状态：$D_C(D)=1$（直连），$D_A(D)=2$（经 C），$D_B(D)=2$（经 C）。注意：**A 和 B 此时互相并不以对方为下一跳**，所以毒性逆转不会在 A—B 之间撒谎报 $\infty$！A 向 B 正常通告 `2`，B 向 A 正常通告 `2`。

1. `C—D` 断开，C 从 A 和 B 学到 `2`，此时 A、B 之前各自只向 **C** 谎报了 $\infty$（因为它们原来经由 C）；但如果某次异步丢失/延迟使 A 先收到 B 的 `2` 而不依赖 C：设 C 把 `D` 置为不可达并通知 A，A 失去经 C 的路由 `2` 后，立刻看到 B 此前正常通告的 `2`（因 B 原先走 C 而非走 A，没对 A 毒性逆转！），于是 A 改选经 B 去往 D，新代价变为 `1 + 2 = 3`，并向 B 正常通告 `3`！
2. 紧接着 B 也得知 C 失效，它看到 A 刚报上来的 `3`，改选经 A 去往 D，代价涨为 `4`……
3. 随后 A→`5`、B→`6`、A→`7`……三节点（C 也可能重新经 A/B 卷入）再度陷入无穷计数！毒性逆转无法打破 3 跳及以上的环路。

</details>

3. **BGP “热土豆”选路悖论**：假设大型云厂商 AS 100 在北京和深圳各有一个与运营商 AS 200 的互联出口。一个位于深圳的用户访问 AS 100 的某台北京服务器，在回程时 AS 100 默认按 BGP 规则会选择从**北京**就把包交给 AS 200，还是专程用自己的骨干网运到深圳再交给 AS 200？请结合 BGP 选路优先级说明理由，以及为什么这往往导致“去程和回程路径不对称”？

<details>
<summary>参考答案与解题思路</summary>

默认情况下（若 `LOCAL_PREF`、`AS_PATH`、`ORIGIN`、`MED` 均相同），BGP 走到第 8 条规则**“到达 Next-Hop 的内部 IGP 开销最小”**：北京服务器会把包直接交给**北京互联出口**甩给 AS 200，因为这样最省云厂商自己的跨省骨干带宽！同理，AS 200 在深圳收到用户的请求包时，也会就近甩给 AS 100 的深圳出口（这叫**热土豆路由 Hot-Potato Routing**）。

结果就是经典的不对称路由：用户→服务器走“深圳进 AS 100 → AS 100 内部骨干 → 北京”，服务器→用户走“北京出 AS 100 → AS 200 骨干 → 深圳”。如果两家运营商骨干网质量差异巨大，就会出现明显的上下行延迟偏差。

</details>

4. **OSPF 区域设计检验**：为什么 OSPF 强制要求所有非骨干区域（Area 1, Area 2...）都必须连接到骨干区域 **Area 0**，而不能随意让 Area 1 只和 Area 2 相连？

<details>
<summary>参考答案与解题思路</summary>

因为 **OSPF 在区域之间其实退化成了距离矢量方式！** ABR 向其他区域只通告汇总后的前缀和代价（Type 3 Summary LSA），不再传递细粒度拓扑图。如果允许非骨干区任意相连形成环路（如 Area 0 — Area 1 — Area 2 — Area 0），汇总路由在跨区传播时就会丢失全局视野，重演类似的距离矢量环路风险。强制把所有区域组织成**以 Area 0 为根的星型两层无环结构**（逻辑上的骨干必须连续），从拓扑结构上根除了区域间选路成环。

</details>
