---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 1
series_title: 计算机网络
tags: [计算机网络, TCP/IP, 封装与时延, 带宽时延积]
title: 计算机网络 01 · 网络分层、封装解封装与时延带宽数学
summary: 学完能算清一次请求慢在带宽、排队还是物理距离，看懂封装开销与带宽时延积；附计算脚本、排查命令和面试速答，能定位线上延迟问题。
---

## 本章目标与前置知识

本系列是面向工程实现与本质推导的《计算机网络》深度教程，共 8 章，从物理层比特信号一路推进到 TLS 1.3 加密握手与生产级抓包排障。作为全系列开篇，读完本章后你应当能够：

- 判断一次请求“慢”到底慢在带宽、排队、传输还是物理距离，并说出下一步该跑哪条命令。
- 算带宽时延积（BDP），解释“千兆宽带单连接跑不满”，并知道要检查哪些内核参数和抓包指标。
- 画清 OSI 七层与 TCP/IP 五层对照关系，追踪报文经过交换机、路由器与端系统时的封装与解封装，说清 MAC 为什么每跳都变。
- 估算小包开销、MTU 与分片代价，在批量合并、协议头和实时性之间做取舍。
- 用 Python 复现二项分布拥塞率、流水线时延、以太网有效率与 BDP 计算。
- 面试能答：分组交换为何胜出、四大时延、BDP、木桶瓶颈、MTU 与小包效率。

**前置知识**：高中概率（二项分布、排列组合）、基础比特与字节换算（注意网络速率用十进制：`1 Mbps = 10^6 bps`，而内存/文件常见 `1 MiB = 2^20 B`），以及能读基础 Python 3 代码。

## 程序员视角：这章用在哪

你在监控里看到接口 P99 从 120 ms 涨到 800 ms，第一反应往往是慢 SQL 或 GC。但跨可用区调用、TLS 握手、串行 RPC、下载大响应，都会把 RTT 和带宽账算进总时延：一个北京的网关串行调用深圳的 10 个 RPC，单次 RTT 30 ms，光往返就是 300 ms，还没算服务端处理；改成并发、批量或连接池复用，延迟可能立刻腰斩。四大时延、BDP 和木桶瓶颈，就是用来把这类账算清楚的三把尺子。

做游戏、音视频和嵌入式时，这章更直接：游戏状态同步每秒几十次、语音每 20 ms 一包，小包首部开销与排队抖动会决定手感；抖动缓冲（jitter buffer）本质上是主动用缓冲换平滑；音视频推流卡顿，先分清是上行带宽不够、跨地域 RTT 太高，还是链路利用率逼近 1 导致排队。AI 应用也一样：模型权重、数据集跨区域拉取，吞吐不是只看“带宽多少 G”，还要看 BDP 和 TCP 窗口能否把管道填满；长距离大文件慢，往往不是硬盘的锅。

云原生和日常排障更离不开它：Kubernetes 的 VXLAN 隧道会多带几十字节外层头，MTU 与 PMTUD 配错就会出现“小包通、大包卡”；核心链路利用率到了 78%，P99 可能已经因为微突发翻了几倍。面试官也爱从这些地方切入：为什么升级带宽不降延迟、BDP 是什么、分组交换为什么赢、交换机与路由器差在哪。本章的数学推导默认折叠在下方“数学推导（可选看）”块里，第一次读可以先记住结论和数量级，面试或做容量规划时再展开。

- **后端/网关**：先算 RTT 预算，串行改并行、开启连接池与 HTTP/2，服务就近部署与 CDN 边缘化。
- **游戏/音视频/嵌入式**：小包合并（batching）、抖动缓冲、实时流量优先，理解头阻与编码效率。
- **云网络/K8s**：关注 overlay MTU、PMTUD 黑洞、TCP 缓冲区与网卡队列丢包。
- **数据/AI 应用**：搬运权重、日志、数据集时按 BDP 估吞吐，按链路 RTT 选区域。
- **面试与取舍**：先给结论和数量级，再举一个亲手算过的例子；M/M/1 完整推导、二项分布尾概率的符号运算、分片首部逐位推导可以先跳过，需要时再点开折叠块。

## 电路交换 vs 分组交换：为什么互联网长这样？

假设我们要把北京、上海、深圳成百上千台主机连起来通信。历史上出现过两条截然不同的架构路线：**电路交换（Circuit Switching）**和**分组交换（Packet Switching）**。要理解现代互联网为何押注后者，光说“按需复用更灵活”远远不够，我们必须直接算两笔账：一笔是资源利用率，一笔是多跳流水线时延。

### 统计复用与二项分布定量对比

在电路交换（典型如传统电话网）中，通信前必须在源和目的之间预留一条端到端独占资源——可以通过频分复用（FDM）或时分复用（TDM）切片。一旦这条链路被占满，新连接会被直接拒绝，即便通话双方此刻都在沉默。

假设一条主干链路总容量 1 Mbps，每个用户活跃发送时的峰值速率均为 100 kbps，但每个用户在任意时刻处于活跃状态的概率只有 0.1（网页浏览、聊天等突发业务）：

- **电路交换**：最多切出 10 条专用电路，只能同时服务 10 个用户。第 11 人直接无法接入，哪怕这 10 条电路 90% 的时间在空转。
- **分组交换**：不预留带宽，35 个独立用户共享这 1 Mbps；只有同时活跃人数超过 10 才发生瞬时排队。按二项分布估算，这个概率约为 **0.042%**。

同样的 1 Mbps 链路，分组交换把可接入用户数从 10 提到 35（3.5 倍），只付出 0.042% 的瞬时拥塞概率。如果用户数降到 20，拥塞概率骤降到约 `7.09e-7`；反过来，如果用户变成持续满载发送（活跃概率 0.2），35 人的拥塞概率会飙升到约 7.47%——这解释了为什么早期实时电话与专线更偏爱电路交换，而现代互联网必须辅以**拥塞控制**与 **QoS** 来驯服突发流量。

<details>
<summary>数学推导（可选看）：二项分布尾概率与 35 用户拥塞率怎么算</summary>

设接入用户数为 $N$、每个用户独立活跃且活跃概率为 $p$，同时活跃的用户数记为 $X$，则 $X \sim B(N,p)$，其分布为：

$$
P(X=k)=\binom{N}{k}p^k(1-p)^{N-k}
$$

链路最多容纳 $M=C/r$ 个并发活跃用户。拥塞发生当且仅当 $X>M$，于是尾概率为：

$$
P(X>M)=\sum_{k=M+1}^{N}\binom{N}{k}p^k(1-p)^{N-k}
$$

代入 $N=35$、$M=10$、$p=0.1$：

$$
P(X>10)=\sum_{k=11}^{35}\binom{35}{k}0.1^k 0.9^{35-k}\approx 4.24\times 10^{-4}
$$

即约 **0.042%**。同理，$N=20$ 时约 $7.09\times 10^{-7}$；若用户变为持续发送 $p=0.2$，$N=35$ 时约 $7.47\%$。本章 Python 脚本的 `packet_congestion_prob` 可直接复现这三组数字。

**直觉解释**：电路交换按最坏情况预留，10 条电路就封顶；分组交换按“平均同时活跃约 3.5 人”共享 10 份容量，只有并发超过 10 才排队。突发越弱（活跃概率越小、接入用户越多），统计复用收益越大。

</details>

### 分组交换的流水线效应与分片开销

分组交换不仅赢在统计复用，还赢在**存储转发（Store-and-Forward）**下的管道化流水线。设源主机要把一份 7.5 Mb（937,500 B）的大报文经由 2 台路由器、共 3 条速率均为 1.5 Mbps 的链路传到目的主机（暂忽略传播与处理时延）：

1. **不分片**：每台路由器必须收齐全部 7.5 Mb 后才转发，单跳发送耗时 5 s，三跳串行共 **15 s**。
2. **理想分片（不计协议头）**：切成 5000 个 1500 bit 的小分组，单跳发送只要 1 ms。第 1 个分组在 3 ms 后到达终点，之后每隔 1 ms 到达一个，总耗时约 **5.002 s**。
3. **计入真实协议头**：每包背 40 B 首部（IPv4 20 B + TCP 20 B），单包上限 1500 B，净载荷 1460 B，需 643 个分组。前 642 包满载、尾包只有 180 B 载荷，总耗时约 **5.1395 s**。

分片让端到端时延几乎缩短为原来的 1/3，代价是约 0.14 s 的“首部税”。可见分组大小本身是一场经典权衡：**太小则首部占比高、路由器每秒处理包数（PPS）压力大；太大则流水线效率降低、单包丢包重传代价高且排队抖动大**。以太网把默认最大传输单元 MTU 选在 1500 B，正是兼顾这些约束的历史均衡点。

| 方案 | 分组数 | 端到端耗时（忽略传播/处理） | 说明 |
| --- | --- | --- | --- |
| 整包报文交换 | 1 | 15 s | 每跳必须收齐再转发 |
| 理想分片（无头） | 5000 | 5.002 s | 3 跳流水线，第 1 包 3 ms 到 |
| 真实分片（40 B 头） | 643 | 5.1395 s | 多出约 0.14 s 首部税 |

<details>
<summary>数学推导（可选看）：存储转发流水线的三段时延</summary>

设报文长 $M$ 比特、共 $h$ 条等速链路、链路速率 $R$，分组长 $L$ 比特、共 $K$ 个分组（理想情况满足 $KL=M$）。

1. **不分片**：每跳必须收完整报文再转发，逐跳串行：

$$
T_{\text{unseg}} = h\cdot\frac{M}{R}=3\times\frac{7.5\times 10^6}{1.5\times 10^6}=15\text{ s}
$$

2. **理想分片（无首部）**：$K=5000$、$L=1500$ bit，单包单跳发送时延 $t_p=L/R=1$ ms。第 1 个分组到终点需 3 跳即 3 ms；此后每 1 ms 又有一个分组到达终点，因此：

$$
T_{\text{seg}}=K t_p+(h-1)t_p=(5000+2)\times 1\text{ ms}=5.002\text{ s}
$$

3. **计入 40 B 首部**：单包总长上限 1500 B，净载荷 1460 B，需 $\lceil 937500/1460\rceil=643$ 个分组。前 642 个满载包单跳发送时延为 $8$ ms；尾包载荷 180 B、含头 220 B，单跳发送时延约 $1.173$ ms。由于尾包最短，它在后续路由器不需要等待前一个包：

$$
T_{\text{hdr}}=(642\times 8\text{ ms}+1.173\text{ ms})+2\times 1.173\text{ ms}\approx 5.1395\text{ s}
$$

多出的约 0.14 s 就是首部税；首部越大、分组越小，税越重。注意流水线总时间取决于“最后一个分组走完剩余跳数”的时间，而不是各跳时延简单相加。

</details>

## 网络分层与封装解封装：把复杂度切进契约里

构建跨洲际的可靠通信系统涉及电压波形、错误检测、全球寻址、动态路由、丢包重传、拥塞控制、加密与网页语义。如果把这些职责揉进一个模块，任何一种新链路（如从铜线升级到 Wi-Fi 6 或 5G）都意味着要重写浏览器和操作系统内核。

**分层（Layering）**的本质是接口抽象：每一层只向上层提供明确的服务契约，只利用下层的服务能力，并通过**封装（Encapsulation）**把上层数据当作不透明载荷，贴上本层的首部（Header）甚至尾部（Trailer），形成该层的协议数据单元（PDU）。

```svg
<!-- caption: 图 1-1：OSI 七层与 TCP/IP 五层对照及端到端封装/解封装边界 -->
<svg viewBox="0 0 760 350" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr1" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr1m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="350" rx="10" fill="var(--svg-bg)"/>

  <!-- Left: OSI 7 vs TCP/IP 5 -->
  <text x="115" y="28" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">OSI 七层模型</text>
  <text x="275" y="28" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">TCP/IP 五层模型</text>
  <text x="530" y="28" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">封装后的 PDU 结构（自上而下逐层包裹）</text>

  <!-- Layer boxes: OSI -->
  <rect x="45" y="46" width="140" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="65" fill="var(--svg-ink)" font-size="12" text-anchor="middle">7. 应用层 Application</text>
  <rect x="45" y="78" width="140" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="97" fill="var(--svg-ink)" font-size="12" text-anchor="middle">6. 表示层 Presentation</text>
  <rect x="45" y="110" width="140" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="129" fill="var(--svg-ink)" font-size="12" text-anchor="middle">5. 会话层 Session</text>
  <rect x="45" y="148" width="140" height="38" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="172" fill="var(--svg-ink)" font-size="12" text-anchor="middle">4. 传输层 Transport</text>
  <rect x="45" y="196" width="140" height="38" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="220" fill="var(--svg-ink)" font-size="12" text-anchor="middle">3. 网络层 Network</text>
  <rect x="45" y="244" width="140" height="38" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="268" fill="var(--svg-ink)" font-size="12" text-anchor="middle">2. 数据链路层 Data Link</text>
  <rect x="45" y="292" width="140" height="38" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="115" y="316" fill="var(--svg-ink)" font-size="12" text-anchor="middle">1. 物理层 Physical</text>

  <!-- Layer boxes: TCP/IP -->
  <rect x="205" y="46" width="140" height="92" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="275" y="88" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">应用层</text>
  <text x="275" y="108" fill="var(--svg-muted)" font-size="11" text-anchor="middle">HTTP / DNS / TLS</text>

  <rect x="205" y="148" width="140" height="38" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="275" y="165" fill="var(--svg-teal)" font-size="12" font-weight="bold" text-anchor="middle">传输层</text>
  <text x="275" y="180" fill="var(--svg-muted)" font-size="11" text-anchor="middle">TCP / UDP</text>

  <rect x="205" y="196" width="140" height="38" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="275" y="213" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">网络层</text>
  <text x="275" y="228" fill="var(--svg-muted)" font-size="11" text-anchor="middle">IP / ICMP / OSPF</text>

  <rect x="205" y="244" width="140" height="38" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="275" y="261" fill="var(--svg-amber)" font-size="12" font-weight="bold" text-anchor="middle">数据链路层</text>
  <text x="275" y="276" fill="var(--svg-muted)" font-size="11" text-anchor="middle">Ethernet / Wi-Fi / ARP</text>

  <rect x="205" y="292" width="140" height="38" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="275" y="309" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">物理层</text>
  <text x="275" y="324" fill="var(--svg-muted)" font-size="11" text-anchor="middle">电/光/电磁波信号</text>

  <!-- PDU Encapsulation strips -->
  <!-- App message -->
  <rect x="468" y="74" width="150" height="34" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="543" y="96" fill="var(--svg-ink)" font-size="12" text-anchor="middle">应用层报文 (Message)</text>
  <line x1="348" y1="92" x2="462" y2="92" stroke="var(--svg-muted)" stroke-dasharray="4 3" marker-end="url(#arr1m)"/>

  <!-- Segment -->
  <rect x="424" y="150" width="44" height="34" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="446" y="172" fill="var(--svg-teal)" font-size="11" font-weight="bold" text-anchor="middle">L4 头</text>
  <rect x="468" y="150" width="150" height="34" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="543" y="172" fill="var(--svg-ink)" font-size="12" text-anchor="middle">Data</text>
  <text x="630" y="172" fill="var(--svg-muted)" font-size="11" text-anchor="start">段 Segment</text>

  <!-- Packet -->
  <rect x="382" y="198" width="42" height="34" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="403" y="220" fill="var(--svg-green)" font-size="11" font-weight="bold" text-anchor="middle">L3 头</text>
  <rect x="424" y="198" width="44" height="34" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="446" y="220" fill="var(--svg-teal)" font-size="11" text-anchor="middle">L4</text>
  <rect x="468" y="198" width="150" height="34" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="543" y="220" fill="var(--svg-ink)" font-size="12" text-anchor="middle">Data</text>
  <text x="630" y="216" fill="var(--svg-muted)" font-size="11" text-anchor="start">分组 Packet</text>
  <text x="630" y="230" fill="var(--svg-green)" font-size="10" text-anchor="start">路由器止步于此</text>

  <!-- Frame -->
  <rect x="348" y="246" width="34" height="34" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="365" y="268" fill="var(--svg-amber)" font-size="10" font-weight="bold" text-anchor="middle">L2头</text>
  <rect x="382" y="246" width="42" height="34" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="403" y="268" fill="var(--svg-green)" font-size="10" text-anchor="middle">L3</text>
  <rect x="424" y="246" width="44" height="34" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="446" y="268" fill="var(--svg-teal)" font-size="10" text-anchor="middle">L4</text>
  <rect x="468" y="246" width="150" height="34" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="543" y="268" fill="var(--svg-ink)" font-size="12" text-anchor="middle">Data</text>
  <rect x="618" y="246" width="36" height="34" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="636" y="268" fill="var(--svg-amber)" font-size="10" font-weight="bold" text-anchor="middle">FCS</text>
  <text x="662" y="261" fill="var(--svg-muted)" font-size="11" text-anchor="start">帧 Frame</text>
  <text x="662" y="275" fill="var(--svg-amber)" font-size="10" text-anchor="start">交换机止步于此</text>

  <!-- Bitstream -->
  <rect x="355" y="297" width="300" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="505" y="316" fill="var(--svg-ink)" font-size="12" font-family="monospace" text-anchor="middle">10101010 ... 01101101 11001010 ...</text>
  <text x="662" y="315" fill="var(--svg-muted)" font-size="11" text-anchor="start">比特流 Bits</text>

  <!-- Vertical downward arrows indicating encapsulation -->
  <line x1="543" y1="111" x2="543" y2="145" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr1)"/>
  <line x1="543" y1="186" x2="543" y2="195" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <line x1="543" y1="234" x2="543" y2="243" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <line x1="543" y1="282" x2="543" y2="294" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr1)"/>

  <!-- Dotted device boundary note -->
  <line x1="40" y1="239" x2="735" y2="239" stroke="var(--svg-green)" stroke-width="0.8" stroke-dasharray="2 4"/>
  <line x1="40" y1="287" x2="735" y2="287" stroke="var(--svg-amber)" stroke-width="0.8" stroke-dasharray="2 4"/>
</svg>
```

### 各层职责与中间设备的处理边界

把图 1-1 牢牢印在脑海里能立刻厘清两个常见混淆：

| TCP/IP 层 | 对应 OSI 层 | PDU 名称 | 典型协议 | 寻址标识 | 主要实现位置 |
| --- | --- | --- | --- | --- | --- |
| 应用层 | 7/6/5 | 报文 Message | HTTP、DNS、TLS、gRPC | 域名、URL | 用户态进程（浏览器、Nginx） |
| 传输层 | 4 | 段 Segment / 数据报 | TCP、UDP、QUIC | 端口号（16 bit） | 操作系统内核（QUIC 可在用户态） |
| 网络层 | 3 | 分组/包 Packet | IPv4/IPv6、ICMP、OSPF | IP 地址 | 内核协议栈、路由器（L3） |
| 数据链路层 | 2 | 帧 Frame | Ethernet、802.11、ARP | MAC 地址（48 bit） | 网卡驱动/固件、交换机（L2） |
| 物理层 | 1 | 比特流 Bit | 1000BASE-T、光纤 | 电平/波长/频段 | PHY 芯片、网线、光模块 |

注意一个极关键的工程事实：**中间设备并不需要实现全部五层**。传统二层交换机只拆到 L2 帧头读取目的 MAC 地址决定转发端口；三层路由器会剥掉旧的 L2 帧头（并校验 FCS），读取 L3 的 IP 目的地址查转发表、把 TTL 减 1 并重算 IPv4 校验和，再**重新封装上对应下一跳链路的新 L2 帧头**。所以一趟跨网旅程中，源/目的 IP 通常不变，但源/目的 MAC 每经过一跳路由器就会改写一次！这也解释了抓包时为什么 `tcpdump -e` 看到的 MAC 与 IP 对应关系总在变。

> [!NOTE]
> 在真实的 Linux 内核发送路径中，封装并不会真的在内存里多次 `memcpy` 整份载荷。`sk_buff`（Socket Buffer）数据结构会在报文数据区前方预先留出 `headroom` 空间；从传输层下传到网络层、链路层时，只需把 `skb->data` 指针前移并写入本层首部即可，实现高效的“零拷贝式”逐层封装。这也是为什么高性能网络框架常直接操作 `sk_buff` 或使用 XDP/DPDK 绕过部分内核路径。

### 真实以太网的封装效率手算

理论教材常只算 `14 + 20 + 20 = 54 B` 首部，但真正跑到网线上的比特流还包含物理层前导码、帧起始定界符和帧间间隔（IFG，用于让接收方物理层恢复时钟）：

- **满载 TCP 数据包（应用载荷 1460 B）**：L2 帧为 `14 + 20 + 20 + 1460 + 4 = 1518 B`，帧级有效率约 96.18%；线上还要加 7 B 前导码、1 B SFD 和 12 B IFG，共 1538 B，真实线速有效率约 **94.93%**。开启 TCP Timestamps（12 B 选项）或 VLAN 标签（4 B）还会再降一点。
- **极端小包（SSH 按键只发 1 B 应用数据）**：以太网规定最小帧长 64 B（第 2 章详证），L2 载荷要零填充到 46 B。线上共发出 `8 + 64 + 12 = 84 B`，有效率跌到约 **1.19%**。

| 场景 | 帧长（含 FCS） | 线上字节（含前导码/IFG） | 有效率 |
| --- | --- | --- | --- |
| 满载 1460 B | 1518 B | 1538 B | 94.93% |
| 64 B 应用数据 | 122 B | 142 B | 45.07% |
| 1 B 应用数据 | 64 B | 84 B | 1.19% |

这就是为什么在高性能网络编程（如游戏状态同步、高频消息队列）中，把多个小消息批量合并（Batching）往往比单纯升级网卡带宽收益更大；也解释了压测时“请求很小但 QPS 上不去”常常先撞到包率与协议栈开销，而不是带宽。

## 四大时延、排队论直觉与带宽时延积

工程中常有人抱怨“我升级了千兆宽带，为什么打外服游戏延迟还是 160 ms？”。要回答这个问题，必须把“带宽（Bandwidth）”和“时延（Latency）”彻底拆开。一个分组在单一路由节点及紧随其后的链路经历的**总节点时延（Total Nodal Delay）**由四部分相加而成：

$$
d_{\text{nodal}} = d_{\text{proc}} + d_{\text{queue}} + d_{\text{trans}} + d_{\text{prop}}
$$

```svg
<!-- caption: 图 1-2：单一路由节点的四大时延组成与管道化时空图（左侧为节点剖析，右侧为 BDP 管道视角） -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr2a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr2t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="285" rx="10" fill="var(--svg-bg)"/>

  <!-- Title labels -->
  <text x="20" y="26" fill="var(--svg-ink)" font-size="13" font-weight="bold">节点 A 的四大时延分解</text>
  <text x="410" y="26" fill="var(--svg-ink)" font-size="13" font-weight="bold">链路传播管道：带宽时延积 BDP = R × RTT</text>

  <!-- Router A box -->
  <rect x="26" y="64" width="128" height="92" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="90" y="88" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">路由器 A</text>
  <text x="90" y="108" fill="var(--svg-muted)" font-size="11" text-anchor="middle">查转发表/校验</text>
  <rect x="44" y="118" width="92" height="24" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="90" y="135" fill="var(--svg-accent)" font-size="11" text-anchor="middle">处理 d_proc</text>

  <!-- Output queue -->
  <rect x="164" y="76" width="98" height="68" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <rect x="172" y="88" width="16" height="44" rx="2" fill="var(--svg-amber)" opacity="0.85"/>
  <rect x="193" y="88" width="16" height="44" rx="2" fill="var(--svg-amber)" opacity="0.65"/>
  <rect x="214" y="88" width="16" height="44" rx="2" fill="var(--svg-amber)" opacity="0.45"/>
  <text x="213" y="162" fill="var(--svg-amber)" font-size="11" font-weight="bold" text-anchor="middle">排队 d_queue</text>
  <text x="213" y="177" fill="var(--svg-muted)" font-size="10" text-anchor="middle">随流量强度 I 剧增</text>

  <!-- Link from A to B -->
  <rect x="272" y="96" width="118" height="28" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <!-- Packet being pushed -->
  <rect x="272" y="96" width="38" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="291" y="114" fill="var(--svg-teal)" font-size="10" font-weight="bold" text-anchor="middle">L bit</text>

  <!-- Dimension arrows under link -->
  <line x1="272" y1="142" x2="310" y2="142" stroke="var(--svg-teal)" stroke-width="1.3" marker-start="url(#arr2t)" marker-end="url(#arr2t)"/>
  <text x="291" y="198" fill="var(--svg-teal)" font-size="11" font-weight="bold" text-anchor="middle">传输 d_trans = L/R</text>
  <line x1="291" y1="146" x2="291" y2="184" stroke="var(--svg-teal)" stroke-dasharray="2 2"/>

  <line x1="272" y1="62" x2="390" y2="62" stroke="var(--svg-accent)" stroke-width="1.3" marker-start="url(#arr2a)" marker-end="url(#arr2a)"/>
  <text x="331" y="54" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">传播 d_prop = d / v</text>

  <!-- Router B stub -->
  <rect x="390" y="76" width="22" height="68" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="401" y="114" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">B</text>

  <!-- Divider -->
  <line x1="425" y1="42" x2="425" y2="262" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Right side: Pipe visualization -->
  <text x="585" y="58" fill="var(--svg-muted)" font-size="11" text-anchor="middle">把链路想象成横截面 = R、长度 = RTT 的水管</text>

  <!-- Pipe cylinder -->
  <rect x="448" y="88" width="268" height="58" rx="22" fill="var(--svg-surface-alt)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <!-- Packets flying inside pipe -->
  <rect x="466" y="100" width="28" height="34" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <rect x="502" y="100" width="28" height="34" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <rect x="538" y="100" width="28" height="34" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <rect x="574" y="100" width="28" height="34" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <rect x="610" y="100" width="28" height="34" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <rect x="646" y="100" width="28" height="34" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="582" y="121" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">在途数据（In-Flight Bytes）</text>

  <!-- Height arrow (R) -->
  <line x1="728" y1="88" x2="728" y2="146" stroke="var(--svg-accent)" stroke-width="1.3" marker-start="url(#arr2a)" marker-end="url(#arr2a)"/>
  <text x="742" y="121" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">R</text>

  <!-- Length arrow (RTT) -->
  <line x1="448" y1="166" x2="716" y2="166" stroke="var(--svg-accent)" stroke-width="1.3" marker-start="url(#arr2a)" marker-end="url(#arr2a)"/>
  <text x="582" y="185" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">往返时间 RTT = 2 × d_prop（跨太平洋约 100 ms）</text>

  <!-- Callout box bottom -->
  <rect x="26" y="216" width="376" height="50" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="40" y="237" fill="var(--svg-ink)" font-size="11" font-weight="bold">关键区分（车队类比）：</text>
  <text x="40" y="255" fill="var(--svg-muted)" font-size="11">传输时延 = 车队过收费站的时间；传播时延 = 公路上行车的时间</text>

  <rect x="448" y="205" width="286" height="61" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="591" y="226" fill="var(--svg-rose)" font-size="11" font-weight="bold" text-anchor="middle">10 Gbps × 100 ms RTT 算例</text>
  <text x="591" y="244" fill="var(--svg-ink)" font-size="11" text-anchor="middle">BDP = 125 MB（约 83,334 个 1500B 包）</text>
  <text x="591" y="259" fill="var(--svg-muted)" font-size="10" text-anchor="middle">发 1 包等 ACK？信道利用率仅 0.0012%！</text>
</svg>
```

### 逐项拆解四个分量

1. **节点处理时延**：检查首部比特错误、查找转发表确定输出端口所需的微秒级耗时。高速核心路由器用硬件 TCAM 与流水线 ASIC 可压缩到数百纳秒至数微秒。
2. **传输时延（发送时延）**：把长度为 `L` 比特的分组全部“推上”速率为 `R` bps 的链路所需时间，即 `L / R`。增大网卡带宽只能缩短传输时延。
3. **传播时延**：一个比特在物理介质上传播距离 `d` 所需时间，即 `d / v`。双绞线/光纤中电磁波速度约为 `2e8 m/s`（真空光速的 2/3）。它只由**物理距离和介质折射率**决定；无论把 100 Mbps 升级到 100 Gbps，北京到纽约的光纤传播时延都突破不了物理极限。
4. **排队时延**：最难预测却往往是抖动（Jitter）的元凶。定义**流量强度**为“到达比特率 / 链路服务率”，必须小于 1，否则队列无限增长直至缓冲区溢出丢包。理想 M/M/1 模型下，利用率从 50% 涨到 80%，平均排队时延放大为 4 倍；从 80% 再涨到 95%，暴增到 19 倍；一旦接近 1，延迟发散。真实互联网流量比泊松分布更具**突发自相似性**，实际拐点往往来得更早——这是机房运维普遍把核心链路警戒线定在 **60%~70%** 的数学根源。

<details>
<summary>数学推导（可选看）：流量强度与 M/M/1 排队时延放大</summary>

把节点看成单服务台队列：分组平均到达率 $a$（包/秒）、平均长度 $L$（bit）、链路速率 $R$（bps），则到达比特率是 $La$，定义流量强度：

$$
I=\frac{La}{R}
$$

稳定的必要条件是 $I<1$；否则积压速率大于服务速率，队列最终溢出丢包。在泊松到达、指数服务时间、无限缓冲的 M/M/1 模型里，平均排队时延为：

$$
\mathbb{E}[d_{\text{queue}}]=\frac{I}{1-I}\cdot\frac{L}{R}
$$

也就是说排队时延是服务时间的 $\frac{I}{1-I}$ 倍：利用率 50% 时为 1 倍，80% 时为 4 倍，95% 时为 19 倍，接近 100% 时发散。真实流量有微突发与自相似性，拐点常比模型更早，所以生产上把核心链路警戒线放在 60%~70%。模型推导本身不必背，记住“80% 是 4 倍、95% 是 19 倍”和拐点位置就够。

</details>

### 带宽时延积 BDP 与信道利用率

把链路想象成图 1-2 右侧的水管：每秒能流过 `R` 比特（横截面积），信号一来一回需要 RTT（管长）。**带宽时延积（Bandwidth-Delay Product, BDP）**就是这根管道里“正在飞行、尚未被确认”的最大数据容量：

$$
\text{BDP} = R \times \text{RTT}
$$

现在算一笔跨太平洋链路的账：10 Gbps、距离 10,000 km、光纤速度 `2e8 m/s`，则单向传播时延 50 ms、RTT 100 ms，BDP 为 `10^9 bit = 125 MB ≈ 119.21 MiB`。若每个以太网包 1500 B，要把这根 10 Gbps 的管道塞满，发送端必须一口气连续发出 83,334 个包而不停下来等确认！

如果使用最原始的停等协议（发 1 包、等收到 ACK 再发下一包），忽略 ACK 本身传输时延，单轮发送耗时只有 1.2 微秒，而等待时间是整个 100 ms RTT，信道利用率仅 **0.0012%**：10 Gbps 的天价光纤实际上只跑出了约 120 kbps。这也直接引出了第 5、6 章的 TCP 窗口缩放（Window Scale）与滑动窗口机制：**若 TCP 接收缓冲区的默认上限小于 BDP，单连接永远跑不满高带宽长距离链路（俗称“长肥网络”LFN）**。

<details>
<summary>数学推导（可选看）：10 Gbps 跨太平洋链路的 BDP 与停等利用率</summary>

链路速率 $R=10^{10}$ bps，距离 $d=10^7$ m，光纤中信号速度 $v=2\times10^8$ m/s，则：

$$
d_{\text{prop}}=\frac{d}{v}=50\text{ ms},\qquad \text{RTT}=2d_{\text{prop}}=100\text{ ms}
$$

BDP 是“管道里能同时容纳的在途比特数”：

$$
\text{BDP}=R\times\text{RTT}=10^{10}\times0.1=10^9\text{ bit}=125\text{ MB}\approx119.21\text{ MiB}
$$

按 1500 B（12000 bit）一包，需 $\lceil10^9/12000\rceil=83334$ 个包在途才能填满管道。停等协议每次只发一包，单包发送时延：

$$
d_{\text{trans}}=\frac{L}{R}=\frac{12000}{10^{10}}=1.2\,\mu\text{s}
$$

定义 $a=d_{\text{prop}}/d_{\text{trans}}\approx41666.67$，忽略 ACK 发送时延，信道利用率为：

$$
U=\frac{d_{\text{trans}}}{d_{\text{trans}}+\text{RTT}}=\frac{1}{1+2a}\approx1.20\times10^{-5}=0.0012\%
$$

换算成有效速率只有约 120 kbps。要跑满 10 Gbps，发送窗口至少要与 BDP 同量级，这正是第 5、6 章滑动窗口与 Window Scale 的出发点。

</details>

## 端到端吞吐量与木桶瓶颈

传输大文件时，我们更关心端到端**吞吐量（Throughput）**——单位时间内接收端成功收到的有效比特数。

- **单条连接独占多段串联链路**：吞吐量由整条路径上最窄的瓶颈链路决定。
- **多条同等并发连接共享一条核心主干链路**：假设服务器接入带宽为 `Rs`、客户端接入带宽为 `Rd`、核心链路容量为 `Rc`、并发连接数为 `K`，且拥塞控制做到公平分配，则每条连接的稳态吞吐量由三者中最小的那个决定：

$$
\text{Throughput}=\min\{R_1,\dots,R_n\},\qquad
\text{Throughput}_{\text{flow}}=\min\left\{R_s,\; R_d,\; \frac{R_c}{K}\right\}
$$

这个简单公式提醒我们，排查下载慢时不能只盯着机房网卡：可能是客户端家庭宽带触顶，可能是源站出口限速，也可能是跨运营商互联点（Peering Point）在晚高峰被 `K` 条流量摊薄导致 `Rc / K` 成为新瓶颈。真正动手时，把“客户端、服务端、中间链路”三处的观测值放在同一张表里，比争论“到底是谁的问题”有效得多。

## 实战计算脚本：交换对比、开销与 BDP 剖析

下面的 Python 3 脚本（仅使用标准库）将本章所有核心公式封装起来，直接复现上述每一组手算数值：

```python
import math


def packet_congestion_prob(n_users: int, p_active: float, capacity_bps: int, peak_bps: int) -> float:
    """计算分组交换下同时活跃用户数超过链路容量 M 的二项分布尾概率 P(X > M)。"""
    m_max = capacity_bps // peak_bps
    prob = 0.0
    for k in range(m_max + 1, n_users + 1):
        prob += math.comb(n_users, k) * (p_active ** k) * ((1.0 - p_active) ** (n_users - k))
    return prob


def pipeline_transfer_time(msg_bytes: int, hops: int, rate_bps: float,
                           mtu_bytes: int = 1500, header_bytes: int = 40) -> tuple[int, float]:
    """计算带首部分段在同速多跳存储转发链路上的总传输耗时（忽略传播/处理时延）。"""
    payload_max = mtu_bytes - header_bytes
    n_pkts = math.ceil(msg_bytes / payload_max)
    last_payload = msg_bytes - (n_pkts - 1) * payload_max

    t_full = (mtu_bytes * 8) / rate_bps
    t_last = ((last_payload + header_bytes) * 8) / rate_bps
    # 因 t_last <= t_full，尾包不会在后续路由节点排队等待前包
    total_s = ((n_pkts - 1) * t_full + t_last) + (hops - 1) * t_last
    return n_pkts, total_s


def ethernet_efficiency(app_bytes: int) -> tuple[int, int, float, float]:
    """计算以太网帧级与物理线速级有效载荷占比（IPv4 20B + TCP 20B）。"""
    l2_payload = max(46, 20 + 20 + app_bytes)  # 最小数据域 46B
    frame_bytes = 14 + l2_payload + 4          # 帧头14B + 载荷 + FCS 4B
    wire_bytes = 7 + 1 + frame_bytes + 12      # 前导码7B + SFD 1B + 帧 + IFG 12B
    return frame_bytes, wire_bytes, app_bytes / frame_bytes * 100, app_bytes / wire_bytes * 100


def bdp_analysis(rate_bps: float, distance_km: float, pkt_bytes: int = 1500,
                 speed_m_s: float = 2.0e8) -> dict:
    """计算传播时延、RTT、BDP 与停等协议信道利用率。"""
    d_prop_s = (distance_km * 1000.0) / speed_m_s
    rtt_s = 2.0 * d_prop_s
    bdp_bytes = (rate_bps * rtt_s) / 8.0
    d_trans_s = (pkt_bytes * 8) / rate_bps
    a = d_prop_s / d_trans_s
    util_pct = (1.0 / (1.0 + 2.0 * a)) * 100.0
    return {
        "d_prop_ms": d_prop_s * 1e3,
        "rtt_ms": rtt_s * 1e3,
        "bdp_MB": bdp_bytes / 1e6,
        "bdp_MiB": bdp_bytes / (1024 ** 2),
        "pkts_in_flight": math.ceil(bdp_bytes / pkt_bytes),
        "d_trans_us": d_trans_s * 1e6,
        "stop_wait_util_pct": util_pct,
    }


if __name__ == "__main__":
    print("=== 1. 电路交换 vs 分组交换 ===")
    for n, p in [(20, 0.1), (35, 0.1), (35, 0.2)]:
        prob = packet_congestion_prob(n, p, 1_000_000, 100_000)
        print(f"N={n:2d}, p={p:.1f} -> P(X > 10) = {prob:.6e} ({prob * 100:.4f}%)")

    print("\n=== 2. 7.5 Mb 报文经 3 跳 1.5 Mbps 链路 ===")
    msg_b = 7_500_000 // 8
    print(f"不分片整包耗时: {3 * 7.5 / 1.5:.4f} s")
    n_ideal = 7_500_000 // 1500
    print(f"理想分片(无头, {n_ideal} 包): {5.0 + 2 * (1500 / 1_500_000):.6f} s")
    n_real, t_real = pipeline_transfer_time(msg_b, hops=3, rate_bps=1_500_000)
    print(f"真实分片(40B 头, {n_real} 包): {t_real:.6f} s")

    print("\n=== 3. 以太网真实封装效率 ===")
    for app in [1, 64, 1460]:
        fb, wb, ef, ew = ethernet_efficiency(app)
        print(f"App={app:4d}B | 帧长={fb:4d}B (效率 {ef:5.2f}%) | 线速={wb:4d}B (效率 {ew:5.2f}%)")

    print("\n=== 4. 10 Gbps 跨太平洋链路 (10,000 km) ===")
    res = bdp_analysis(10e9, 10_000)
    print(f"d_prop={res['d_prop_ms']:.1f} ms, RTT={res['rtt_ms']:.1f} ms")
    print(f"BDP = {res['bdp_MB']:.2f} MB ({res['bdp_MiB']:.2f} MiB), 需在途包数 = {res['pkts_in_flight']}")
    print(f"1500B 传输时延 = {res['d_trans_us']:.2f} us, 停等利用率 = {res['stop_wait_util_pct']:.5f}%")
```

预期输出如下：

```text
=== 1. 电路交换 vs 分组交换 ===
N=20, p=0.1 -> P(X > 10) = 7.088606e-07 (0.0001%)
N=35, p=0.1 -> P(X > 10) = 4.242976e-04 (0.0424%)
N=35, p=0.2 -> P(X > 10) = 7.470900e-02 (7.4709%)

=== 2. 7.5 Mb 报文经 3 跳 1.5 Mbps 链路 ===
不分片整包耗时: 15.0000 s
理想分片(无头, 5000 包): 5.002000 s
真实分片(40B 头, 643 包): 5.139520 s

=== 3. 以太网真实封装效率 ===
App=   1B | 帧长=  64B (效率  1.56%) | 线速=  84B (效率  1.19%)
App=  64B | 帧长= 122B (效率 52.46%) | 线速= 142B (效率 45.07%)
App=1460B | 帧长=1518B (效率 96.18%) | 线速=1538B (效率 94.93%)

=== 4. 10 Gbps 跨太平洋链路 (10,000 km) ===
d_prop=50.0 ms, RTT=100.0 ms
BDP = 125.00 MB (119.21 MiB), 需在途包数 = 83334
1500B 传输时延 = 1.20 us, 停等利用率 = 0.00120%
```

## 全景预览：浏览器敲下回车到首帧渲染

在结束第 1 章前，我们把未来 7 章要逐一拆开的零件拼成一张全景路线图。当你在浏览器输入 `https://example.com` 并按下回车：

1. **URL 解析与 DNS 域名解析（第 7 章）**：依次查浏览器缓存、操作系统 hosts、本地递归 DNS 服务器，再迭代访问根、顶级域（`.com`）和权威 DNS，拿到目标 IP（如经 CDN 调度，则会返回离你最近的边缘节点 IP）。
2. **ARP 与以太网封装（第 2 章）**：主机发现目标 IP 不在同一子网，便用 ARP 获取**默认网关路由器**的 MAC 地址，把数据包封成以太网帧发向物理链路。
3. **IP 寻址与跨自治系统路由（第 3、4 章）**：沿途路由器按最长前缀匹配（LPM）查找 OSPF/BGP 算出的转发表，逐跳修改 MAC 头并递减 TTL；若经过家用路由器还会经历 NAT 端口映射。
4. **TCP 三次握手建立可靠连接（第 5、6 章）**：客户端与服务端在端口 `443` 交换随机初始序列号（ISN）与窗口/MSS 参数；传输大响应时依赖滑动窗口、拥塞控制（CUBIC/BBR）与 RTT 自适应超时重传把管道填满。
5. **TLS 1.3 安全握手（第 8 章）**：基于 X.509 CA 证书链验证服务器身份，用 ECDHE 在 1-RTT 内协商出具有前向安全性的对称会话密钥。
6. **HTTP/2 或 HTTP/3 请求与渲染（第 7 章）**：浏览器发送压缩后的请求头（若走 HTTP/3 则直接在 QUIC/UDP 上合并传输与加密握手），收到 HTML 后流式解析构建 DOM/CSSOM 并并行拉取资源，绘出第一帧。

排障时也可以反向用这张图：首字节慢，先看 DNS 与建连；建连慢，看 RTT 和 TLS；传输慢，看 BDP、窗口与丢包；小包多，看批量合并与协议栈开销。

## 面试高频与速查

**Q：分组交换为什么能取代电路交换？** A：两个原因分开答。一是统计复用，突发业务下按需共享容量，同样 1 Mbps 可从 10 个电路用户提到 35 个分组用户，拥塞概率约 0.042%；二是存储转发流水线，3 跳 1.5 Mbps 传 7.5 Mb 报文从 15 s 降到约 5 s。代价是首部开销、排队不确定性、需要拥塞控制与 QoS。

**Q：时延四分量是什么？升级带宽影响哪个？** A：处理、排队、传输、传播。带宽只直接缩短传输时延；传播时延由距离和介质决定，升级带宽不会让北京到纽约变近。游戏延迟高先查路由绕行与排队，而不是只看套餐带宽。

**Q：什么是 BDP？怎么用它调优？** A：BDP = 带宽 × RTT，表示管道里能同时容纳的在途数据量。10 Gbps × 100 ms 约 125 MB。若 TCP 窗口或内核缓冲区远小于 BDP，单连接就跑不满；要调 `tcp_rmem/tcp_wmem`、`rmem_max/wmem_max`，并确认开启 Window Scale。缓冲区也不是越大越好，过大可能造成 bufferbloat。

**Q：家里千兆宽带，为什么单条 TCP 连接只有几十 Mbps？** A：先看 RTT 与窗口（`ss -ti` 的 cwnd/rtt/retrans）、再看服务端限速、Wi-Fi 质量、跨运营商链路与丢包。单流受拥塞控制和窗口限制，长肥网络尤其明显；可以就近部署、多流并行、启用 BBR 或升级到 HTTP/2/3 多路复用，但根因还是要用数据定位。

**Q：交换机和路由器的核心区别？** A：交换机看 L2 帧头里的 MAC，在同一个广播域内转发，不递减 TTL；路由器看 L3 的 IP 目的地址，跨网段转发、递减 TTL、每跳重写 L2 头。现代三层交换机两者都能做，边界越来越模糊，但“MAC 每跳变、IP 端到端通常不变”这个判断不变。

**Q：为什么链路利用率 78% 时 P99 延迟会突然飙升？** A：排队时延与利用率非线性相关，M/M/1 下 80% 是 4 倍、95% 是 19 倍；真实流量还有微突发，秒级平均 78% 可能瞬时打满队列。监控要看亚秒级队列与丢包，容量规划留出 30%~40% 余量。

**Q：MTU 为什么常见 1500？小包为什么低效？** A：1500 B 是历史均衡：太小首部税高、PPS 压力大，太大流水线效率低、单包丢包代价高且排队抖动大。1 B 应用数据也要发 84 B 线速字节，有效率约 1.19%，所以小消息要批量合并。

**Q：给我算一个：10 Gbps、RTT 100 ms，BDP 多少？停等协议能跑多快？** A：BDP = 10 Gbps × 0.1 s = 1 Gbit = 125 MB，约 83,334 个 1500 B 包。停等协议单包发送 1.2 微秒、等 100 ms，利用率约 0.0012%，有效速率约 120 kbps。所以要滑动窗口/窗口缩放。

**一句话记住：**

- 带宽管“推上链路多快”，传播管“走多远”，排队管“前面有多少包”。
- 利用率 80% 不是“还剩 20% 余量”，而是排队时延约 4 倍；95% 是 19 倍。
- BDP 是管道容量；窗口小于管道，带宽就白买。
- 小包看有效率，大包看 MTU 与排队；批量合并常比升带宽更划算。
- 排查慢的顺序：先量 RTT 与丢包，再量建连/TLS/首字节，最后才看带宽。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 升级宽带后游戏 Ping 值几乎没降 | 把“带宽（影响传输时延）”误认为“传播时延”，忽视光纤物理距离与路由绕行 | 用 `traceroute` / `mtr` 检查是否绕路（如跨洲中转），选择就近服务器或优化线路 |
| 网卡万兆，单条 TCP 长距离传输却跑不到 100 Mbps | 内核 TCP 发送/接收缓冲上限（如默认 1~4 MB）远小于链路 BDP | 确认并调大 `net.core.rmem_max`、`net.ipv4.tcp_rmem`，确认双方开启 Window Scale，用 `ss -ti` 看窗口与 RTT |
| 监控显示带宽利用率才 78%，但 P99 延迟飙升 5 倍 | 流量呈微突发，瞬时流量强度逼近甚至短时超过 1，队列急剧堆积 | 使用秒级以下监控（如网卡 `ethtool -S` 丢包/队列计数），提前在 60%~70% 扩容或做限速整形 |
| 换算 BDP 时结果偏差约 5%~8% | 混用了网络十进制（1 Mb = 10^6 bit、1 MB = 10^6 B）与内存二进制（1 MiB = 2^20 B），或混淆 Byte 与 bit | 统一先换算成基础单位 bit 和 s，最后再按需除以 8 与 10^6（或 2^20） |
| 把 TCP 缓冲区一味调得很大，延迟反而更差 | 缓冲区远超 BDP 后，多余的包只能排队；队列越长，延迟越高（bufferbloat） | 按 BDP 量级估算，结合 AQM（如 fq_codel）与业务延迟目标设置；关注 `ss -ti` 的 rtt 与队列占用 |
| 容器/隧道网络里小包正常、大包卡死 | overlay 封装增加了外层头，实际路径 MTU 小于接口 MTU，且 ICMP “需要分片”被防火墙丢弃 | 检查两端与隧道接口 MTU，用 `ping -M do`/`tracepath` 探测 PMTU，放行 ICMP Type 3 Code 4 或配置 TCP MSS Clamping |
| 只看平均带宽利用率做容量规划 | 平均掩盖了微突发与大象流；P99/P999 与队列深度才反映真实体验 | 同时看带宽、PPS、队列深度、丢包与 P99 RTT；压测时记录长尾 |

### 排错命令与定位步骤

以下命令适用于 Linux/macOS/WSL，Windows 可改用 `ping`、`tracert`、`Test-NetConnection` 或 WSL。先按“延迟 → 吞吐 → 队列”的顺序收集证据，不要一上来就改内核参数。

**第 1 步：量 RTT、丢包与路径**

```bash
# 连续 ping 看 RTT 分布与丢包；mtr 看每一跳的延迟/丢包（没有 mtr 用 traceroute）
ping -c 5 203.0.113.10
mtr -rc 20 203.0.113.10
```

`ping` 的 `avg` 与 `mdev` 直接给出 RTT 和抖动；`mtr` 从某一跳开始丢包且后续跳持续丢，才更像真实链路问题，单独一跳丢包常是路由器对 ICMP 限速。

**第 2 步：拆 HTTP 各阶段耗时**

```bash
# DNS、TCP、TLS、首字节、总时间分开看；-o /dev/null 丢弃响应体
curl -o /dev/null -s \
  -w 'dns=%{time_namelookup}s tcp=%{time_connect}s tls=%{time_appconnect}s ttfb=%{time_starttransfer}s total=%{time_total}s\n' \
  https://example.com/
```

典型输出（示例）：

```text
dns=0.012s tcp=0.048s tls=0.101s ttfb=0.310s total=0.312s
```

`ttfb` 减去 `tls` 约等于服务端处理时间；`tcp` 偏高说明 RTT 或建连慢；`total` 远大于 `ttfb` 说明响应体传输受限，回到 BDP/带宽/丢包。

**第 3 步：看 TCP 窗口、RTT、重传与内核缓冲**

```bash
# 查看与某目标的 TCP 连接细节（cwnd、rtt、retrans、send/recv 队列等）
ss -ti dst 203.0.113.10

# 查看网卡速率、队列丢包与错误计数（计数器名称随驱动不同）
ip -s link show eth0
ethtool -S eth0 2>/dev/null | grep -Ei 'drop|error|queue' | head -n 20

# 查看 BDP 相关内核参数与当前拥塞控制算法
sysctl net.core.rmem_max net.core.wmem_max net.ipv4.tcp_rmem net.ipv4.tcp_wmem net.ipv4.tcp_congestion_control
```

示例输出（实际值随内核与发行版而异）：

```text
net.core.rmem_max = 212992
net.ipv4.tcp_rmem = 4096 131072 6291456
net.ipv4.tcp_congestion_control = cubic
```

判断方法：若 `cwnd` 长期受限于小窗口、`retrans` 持续增长，优先查丢包与窗口；若 `rmem_max`/`wmem_max` 只有几百 KB 而 BDP 是几十 MB，则单连接上限被缓冲卡住。改参数前先估算 BDP，改完用 `ss -ti` 复测，不要盲调。

### 工程实践建议

- **先做 RTT 预算**：把一次用户请求拆成 DNS、建连、TLS、服务端、传输几段，给每段设目标；跨地域串行调用超过预算就改并行、缓存或就近部署。
- **连接复用与协议升级**：HTTP Keep-Alive、连接池、HTTP/2 多路复用、HTTP/3 减少握手往返；对短连接密集的服务尤其明显。
- **按 BDP 而不是“越大越好”调缓冲**：缓冲区用来填满管道，不是用来存积压；配合 AQM/限速控制队列，防止 bufferbloat。
- **小包合并与 Nagle/延迟 ACK 权衡**：高吞吐场景批量发送；低延迟交互场景注意 Nagle 与延迟 ACK 叠加带来的 40 ms 级延迟。
- **容量规划留余量**：核心链路在 60%~70% 就开始扩或限流，别等 90%；同时监控 PPS、队列深度与 P99。
- **监控要能下钻**：带宽利用率是结果，不是原因；把 `ss -ti`、网卡丢包、`mtr`、`curl` 分阶段耗时做成固定排查清单。

## 实战小任务：给一个真实接口做“时延与 BDP 预算”

**目标**（15–30 分钟）：对任意一个 HTTPS 端点采样 5 次，拆出 DNS/建连/TLS/首字节/传输耗时，并结合观测 RTT 估算 BDP 与“单连接窗口需求”，最后给出一个可执行的优化建议。

**步骤**：

1. 运行下面的采样脚本（Linux/macOS/WSL；Windows 可在 WSL 或 Git Bash 里跑），把 URL 换成你实际关心的接口或静态资源。

```bash
#!/usr/bin/env bash
# 用法: bash rtt_budget.sh https://example.com/
url="${1:-https://example.com/}"
for i in 1 2 3 4 5; do
  # -o /dev/null 丢弃响应体；-s 静默；-w 只输出格式化计时
  curl -o /dev/null -s \
    -w "run=$i dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total} bytes=%{size_download} speed=%{speed_download}\n" \
    "$url"
done
```

示例输出：

```text
run=1 dns=0.011 connect=0.045 tls=0.098 ttfb=0.301 total=0.304 bytes=1256 speed=4131.0
run=2 dns=0.004 connect=0.039 tls=0.089 ttfb=0.288 total=0.291 bytes=1256 speed=4316.0
```

2. 用第 2 步的 `connect` 近似 RTT 或额外 `ping` 取 RTT，再用下面脚本算 BDP 与单连接窗口需求。

```python
# 根据观测 RTT 与目标带宽估算 BDP，并对“窗口不足”给出提示
def bdp_report(rtt_ms: float, rate_gbps: float, observed_mbps: float, rtts: list[float]) -> None:
    bdp_bytes = rate_gbps * 1e9 * (rtt_ms / 1000.0) / 8.0
    jitter_ms = (max(rtts) - min(rtts)) * 1000.0 if rtts else 0.0
    print(f"RTT={rtt_ms:.1f} ms, 目标带宽={rate_gbps:.2f} Gbps")
    print(f"BDP={bdp_bytes / 1e6:.2f} MB, 单连接窗口至少需 {bdp_bytes / 1e6:.2f} MB 才可能跑满")
    print(f"观测下载速率≈{observed_mbps:.2f} Mbps, 观测 RTT 抖动≈{jitter_ms:.1f} ms")
    if observed_mbps < rate_gbps * 1000 / 4:
        print("提示: 观测吞吐显著低于目标带宽，优先查窗口/丢包/服务端限速，而不是只升级带宽")
    else:
        print("提示: 吞吐已接近目标量级，瓶颈更可能在服务端或协议开销")


if __name__ == "__main__":
    # 用 curl 的 connect 时间近似 RTT：0.045 s -> 45 ms；示例按 1 Gbps 目标链路估算
    bdp_report(rtt_ms=45.0, rate_gbps=1.0, observed_mbps=30.0, rtts=[0.039, 0.045, 0.041, 0.048, 0.042])
```

示例输出：

```text
RTT=45.0 ms, 目标带宽=1.00 Gbps
BDP=5.62 MB, 单连接窗口至少需 5.62 MB 才可能跑满
观测下载速率≈30.00 Mbps, 观测 RTT 抖动≈9.0 ms
提示: 观测吞吐显著低于目标带宽，优先查窗口/丢包/服务端限速，而不是只升级带宽
```

3. 记录一次结论：慢在哪一段？如果 `ttfb` 大，问题在服务端或上游；如果 `connect/tls` 大，问题在 RTT/握手；如果 `total` 远大于 `ttfb`，看传输与 BDP。

**预期输出**：5 行采样、一份 BDP 报告、一句“瓶颈段落 + 下一步动作”的结论。

**验收标准**：能指出 `ttfb - tls` 与 `total - ttfb` 分别代表什么；给出的 BDP 数值与手算一致（误差来自 RTT 取整）；优化建议与数据对应，不空喊“加带宽”。

**可选扩展**：改用 4 个并发 `curl` 对同一资源采样，比较总吞吐与单连接差异；或改用 `mtr` 观察 RTT 抖动，并在报告里加入 P99 估计。

## 本章小结

- **分组交换的两大红利**：统计复用提升突发业务容量利用率（10 个电路用户 → 35 个分组用户，拥塞率约 0.042%）；存储转发流水线把 3 跳大报文从 15 s 压到约 5 s，代价是首部税与排队不确定性。
- **分层与封装**：交换机处理到 L2，路由器处理到 L3 并重写 L2 头，端系统才走完整协议栈；源/目的 IP 通常端到端不变，MAC 每跳都变。
- **时延四分量**：处理、排队、传输、传播。带宽只影响传输；传播受物理距离限制；排队在利用率高时非线性爆炸（80% 约 4 倍、95% 约 19 倍）。
- **BDP = 带宽 × RTT**：它决定要多少在途数据才能填满管道；窗口/缓冲小于 BDP 时单连接跑不满，长肥网络尤其明显。
- **木桶瓶颈**：端到端吞吐由路径最窄链路或并发摊薄后的主干决定；排查要同时看客户端、服务端和中间链路。
- **遇到问题查哪里**：先 `ping`/`mtr` 看 RTT 与路径，再 `curl -w` 拆阶段，最后 `ss -ti` 与 `ip -s link`/`ethtool -S` 看窗口、重传与丢包；公式细节回本章折叠块。

下一章，我们将下沉到网络栈最底部的两层——**物理层与数据链路层**，推导奈奎斯特与香农信道容量极限，手算 CRC 多项式模 2 除法，并拆解以太网帧、CSMA/CD 退避与 VLAN 802.1Q。

## 动手练习与思考题

1. **统计复用敏感度**：保持主干容量 1 Mbps 与单用户活跃速率 100 kbps 不变，但每个用户改为高清语音通话（活跃概率 0.4）。接入 15 个用户是否比“0.1、35 个用户”更危险？估算同时活跃人数超过 10 的概率数量级（可手算前两项或写代码验证）。

<details>
<summary>参考答案与解题思路</summary>

危险得多！此时均值 $\mu = Np = 15 \times 0.4 = 6$，标准差 $\sigma = \sqrt{15 \times 0.4 \times 0.6} \approx 1.90$。阈值 $M = 10$ 仅比均值高出约 $2.1\sigma$，远小于 $(p=0.1, N=35)$ 时的均值 $3.5$、标准差 $1.77$（阈值高出 $3.67\sigma$）。

精确计算前两项（已占主导）：

- $P(X=11) = \binom{15}{11} 0.4^{11} 0.6^4 = 1365 \times 4.194 \times 10^{-5} \times 0.1296 \approx 0.00742$
- $P(X=12) = \binom{15}{12} 0.4^{12} 0.6^3 = 455 \times 1.678 \times 10^{-5} \times 0.216 \approx 0.00165$

加上 $k=13,14,15$ 约 $0.00028$，总拥塞概率约为 **0.93%**，比原来的 0.042% 恶化了超过 **22 倍**。结论：分组交换的复用红利随活跃度升高而急剧收缩，实时语音这类持续流量要谨慎估算，必要时上 QoS 或专线。

</details>

2. **多跳流水线不等速瓶颈**：某 3 跳路径三段链路速率分别为 2 Mbps、1 Mbps、4 Mbps，源端连续发出 1000 个大小均为 1000 B 的分组（忽略传播和处理时延），最后一个分组抵达终点的总时间是多少？

<details>
<summary>参考答案与解题思路</summary>

单个分组 $L = 8000\text{ bit}$，在三跳上的传输时延分别为：

- $t_1 = 8000 / 2\times 10^6 = 4\text{ ms}$
- $t_2 = 8000 / 1\times 10^6 = 8\text{ ms}$（瓶颈！）
- $t_3 = 8000 / 4\times 10^6 = 2\text{ ms}$

追踪第 1 个包抵达 R1 队列的时刻：$4\text{ ms}$。此后 R1 每 $4\text{ ms}$ 送达一包，但 R2 每 $8\text{ ms}$ 才能发走一包，因此**瓶颈 R2 从第 1 个包到达后便连续满负荷工作**，第 1000 个包离开 R2 的时刻为 $4 + 1000 \times 8 = 8004\text{ ms}$。最后经过 R3 耗时 $2\text{ ms}$，总耗时为 **8.006 s**（而非按平均速率算）。一般规律：总时间约为“瓶颈前时延 + 分组数 × 瓶颈传输时延 + 瓶颈后时延”。

</details>

3. **真实吞吐计算与 BDP 调优**：在一条 1 Gbps、单向距离 1,500 km 的光纤专线（信号速度 `2e8 m/s`）上跑一条 TCP 连接，假设接收端通告的固定窗口上限只有 64 KiB（未开启 Window Scale）。请计算这条连接所能达到的理论最大吞吐量，以及链路利用率。

<details>
<summary>参考答案与解题思路</summary>

先算 RTT：

$$
d_{\text{prop}} = \frac{1.5 \times 10^6\text{ m}}{2 \times 10^8\text{ m/s}} = 7.5\text{ ms}, \qquad \text{RTT} = 15\text{ ms}
$$

窗口上限 $W = 64 \times 1024\text{ B} = 65{,}536\text{ B} = 524{,}288\text{ bit}$。由于在任意一个 RTT 内最多只能发送 $W$ 比特在途数据，吞吐量上限为：

$$
\text{Throughput}_{\max} = \frac{W}{\text{RTT}} = \frac{524{,}288\text{ bit}}{0.015\text{ s}} \approx 34.95\text{ Mbps}
$$

链路利用率仅为 $34.95 / 1000 \approx \mathbf{3.50\%}$！要跑满 1 Gbps，窗口至少需要达到 $\text{BDP} = 10^9 \times 0.015 / 8 = 1.875\text{ MB} \approx 1.79\text{ MiB}$。这正说明长距离高带宽链路必须开启 Window Scale 并调大缓冲。

</details>

4. **为什么 MTU 增大有时反而变差？** 试从实时音视频/交互式流量与无线误码率两个角度，分析如果强行把广域网所有链路的 MTU 从 1500 B 改成 9000 B（巨帧 Jumbo Frame）会带来哪些副作用。

<details>
<summary>参考答案与解题思路</summary>

主要有三方面副作用：

1. **串行化/排队抖动增大**：在 1 Mbps 低速出口上发一个 9000 B 巨帧需要 72 ms，排在它后面的语音小包（每 20 ms 采样一次）会被堵死产生明显卡顿（头阻效应）。
2. **误码重传代价放大**：若信道比特误码率为 $p_b$，帧成功概率为 $(1 - p_b)^L$。在相同误码率下，帧长放大 6 倍会令整帧出错重传的概率指数级上升，高误码无线链路反而吞吐下降。
3. **路径分片与黑洞风险**：互联网上只要途经任意一台不支持 9000 B 的路由器，就必须分片（IPv4）或丢弃并回送 ICMP Too Big，在屏蔽 ICMP 的防火墙环境下会直接造成 PMTUD 黑洞（连接卡死）。因此巨帧通常仅用于机房内部干净的高速二层存储/AI 训练网络。

</details>
