---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 6
series_title: 计算机网络
tags: [TCP拥塞控制, 滑动窗口, CUBIC, BBR]
title: 计算机网络 06 · TCP 可靠传输、流量控制与拥塞控制
summary: 从程序员视角讲 TCP 可靠传输与拥塞控制：滑动窗口、SACK、RTO、Reno/CUBIC/BBR，配仿真、抓包与 ss 排错；学完能判断慢在丢包、接收窗口还是应用，并能复现 40 ms 卡顿。
---

## 本章目标与前置知识

第 5 章把 TCP 连接顺利带进了 `ESTABLISHED` 状态。真正的考验从这里开始：链路可能丢包、乱序、变慢，接收端应用可能来不及读取，中间路由器缓冲区也可能瞬间被塞爆。TCP 同时运行着三套紧密耦合的反馈控制环：**可靠传输（ARQ/SACK/RTO）**、**流量控制（`rwnd`）**与**拥塞控制（`cwnd`）**。读完本章，你应该能做到：

- 能用滑动窗口解释 TCP 为什么能跑满带宽，能说清 GBN、SR 与 SACK 的取舍，面试时给出窗口上限的结论与反例。
- 能区分「接收端撑死」（`rwnd`）与「网络撑爆」（`cwnd`），并判断 40 ms 毛刺是不是 Nagle + 延迟确认造成的。
- 能读懂 `ss -ti` 里的 `cwnd`、`rtt`、`retrans`、`minrtt`，用 `tc`/`iperf3` 做对比实验，而不是凭感觉调内核参数。
- 能手算 RTO 的 EWMA 轨迹，知道 Karn 算法为什么丢弃重传样本，知道 RTO 下限为什么不是越小越好。
- 面试能答清 Reno、CUBIC、BBR 的差异与适用场景，能解释 Mathis 公式为何说明「高 BDP 链路怕丢包」。
- 能写一个小仿真验证 RTO、Reno 与 CUBIC 的行为，并把结论用到服务端调优与监控指标上。

**前置知识**：第 1 章 BDP 概念与第 5 章 TCP 字节流 `Seq`/`Ack`、`Window Size` 字段；不要求会推公式，遇到推导可以只读折叠块里的结论。

## 程序员视角：这章用在哪

这章直接对应三类线上问题。第一类是**延迟毛刺**：RPC 接口 P99 突然整齐地出现 40 ms 台阶，CPU、数据库都正常，根因是发送端 Nagle 与接收端 Delayed ACK 互相等待。第二类是**吞吐上不去**：跨洋文件下载只有几 Mbps，带宽却是 1 Gbps，`ss -ti` 显示 `retrans` 累计重传率偏高、`cwnd` 反复被打回低位，说明基于丢包的拥塞控制把随机误码当成了拥塞。第三类是**调参玄学**：把 `tcp_rmem`、`tcp_wmem`、`tcp_congestion_control` 全调一遍却没有基线，最后既不知道哪项生效，也不敢回滚。本章给的是一套**先测量、再归因、后调参**的方法。

技术栈上，Linux 的 `ss -ti`、`nstat`、`tc`、`iperf3` 是排查传输层的常用工具组合；`net.ipv4.tcp_congestion_control`、`tcp_rmem`/`tcp_wmem`、`tcp_notsent_lowat` 是常见调优点；Go 的 `net`、Netty、Envoy、Nginx 都提供 `TCP_NODELAY` 和连接池配置。做直播、游戏、音视频或移动端时，你会更频繁地遇到弱网丢包、抖动与队头阻塞，这些经验会直接迁移到 QUIC 的拥塞控制与丢包恢复上。云厂商的 TCP 优化、容器网络、Service Mesh 的 `connectTimeout` 与重试策略，也都建立在本章的 RTO、重传和窗口概念上。

面试方面，这一章是「TCP 为什么可靠」「滑动窗口和拥塞控制的区别」「RTO 怎么算」「Reno/CUBIC/BBR 有什么区别」「为什么会出现 40 ms 延迟」这些高频题的主战场。面试官通常不要求你背出全部公式，但会追问「你怎么在机器上验证」「参数改了会不会有副作用」。

- **做后端 / 网关**：理解 `TCP_NODELAY`、连接池、慢启动与 `accept` 队列的关系，能用 `ss -ti` 看单条连接的实时状态。
- **做跨地域服务 / 下载 / CDN**：理解 BDP、丢包率与吞吐的关系，知道高 BDP 链路为什么该评估 BBR。
- **做实时音视频 / 游戏 / QUIC**：理解重传、乱序、拥塞窗口与 pacing 的取舍，能读懂 QUIC 的 loss detection 文档。
- **做移动端 / IoT**：理解弱网下 RTT 抖动、RTO 退避、小包延迟，能解释「切网后卡顿」。
- **可以先跳过**：AIMD 的几何证明、Mathis 公式的推导过程、CUBIC 三次方程的求导细节、BBR 每个版本的实现差异。这些在折叠块里，第一遍只要记住结论与适用场景，需要面试深挖或做选型时再回来看。

## 滑动窗口：停等、GBN、SR 与 SACK

第 1 章已经提到，停等协议（一次只发 1 包）在跨洋光纤上的链路利用率低到约 0.0012%。要把管道填满，必须允许连续发出多个未确认分组——即**滑动窗口（Sliding Window）**协议。

```svg
<!-- caption: 图 6-1：TCP 发送窗口四个区域与 GBN 累积重传 vs SR/SACK 精确补发对比 -->
<svg viewBox="0 0 760 278" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr6" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr6r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="278" rx="10" fill="var(--svg-bg)"/>

  <!-- Top: 4 regions of TCP send window -->
  <text x="28" y="28" fill="var(--svg-ink)" font-size="13" font-weight="bold">发送端滑动窗口结构（约束：在途未确认量 ≤ min(cwnd, rwnd)）</text>

  <g font-size="11" text-anchor="middle">
    <!-- 1. Already ACKed -->
    <rect x="28" y="48" width="160" height="44" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="108" y="67" fill="var(--svg-green)" font-weight="bold">① 已发送且已确认</text>
    <text x="108" y="83" fill="var(--svg-muted)" font-size="10">可从缓冲释放</text>

    <!-- 2. Sent, unACKed -->
    <rect x="190" y="48" width="190" height="44" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
    <text x="285" y="67" fill="var(--svg-amber)" font-weight="bold">② 已发送但未确认</text>
    <text x="285" y="83" fill="var(--svg-muted)" font-size="10">在途数据 (In-Flight)</text>

    <!-- 3. Usable, not yet sent -->
    <rect x="382" y="48" width="150" height="44" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
    <text x="457" y="67" fill="var(--svg-accent)" font-weight="bold">③ 允许发送尚未发</text>
    <text x="457" y="83" fill="var(--svg-muted)" font-size="10">可用余量 Usable</text>

    <!-- 4. Outside window -->
    <rect x="534" y="48" width="198" height="44" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="633" y="67" fill="var(--svg-muted)" font-weight="bold">④ 不可发送（窗口外）</text>
    <text x="633" y="83" fill="var(--svg-muted)" font-size="10">等待右沿随 ACK/rwnd 前移</text>
  </g>

  <!-- Window bracket -->
  <line x1="192" y1="108" x2="530" y2="108" stroke="var(--svg-accent)" stroke-width="1.8" marker-start="url(#arr6)" marker-end="url(#arr6)"/>
  <line x1="190" y1="94" x2="190" y2="116" stroke="var(--svg-accent)" stroke-dasharray="2 2"/>
  <line x1="532" y1="94" x2="532" y2="116" stroke="var(--svg-accent)" stroke-dasharray="2 2"/>
  <text x="361" y="124" fill="var(--svg-accent)" font-size="11" font-weight="bold" text-anchor="middle">有效发送窗口 W = min(cwnd, rwnd)</text>

  <!-- Divider -->
  <line x1="28" y1="140" x2="732" y2="140" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Bottom comparison: GBN vs SR/SACK when pkt 2 is lost -->
  <text x="28" y="164" fill="var(--svg-ink)" font-size="12.5" font-weight="bold">丢包对比（连发 #1 #2 #3 #4 #5，仅 #2 丢失）</text>

  <!-- GBN -->
  <text x="98" y="199" fill="var(--svg-rose)" font-size="11.5" font-weight="bold" text-anchor="middle">GBN（无 SACK）</text>
  <g font-size="11" font-family="monospace" text-anchor="middle">
    <rect x="172" y="180" width="54" height="30" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="199" y="199" fill="var(--svg-green)">#1 ✓</text>
    <rect x="234" y="180" width="54" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/><text x="261" y="199" fill="var(--svg-rose)">#2 ✗</text>
    <rect x="296" y="180" width="54" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="3 2"/><text x="323" y="199" fill="var(--svg-muted)">#3 弃</text>
    <rect x="358" y="180" width="54" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="3 2"/><text x="385" y="199" fill="var(--svg-muted)">#4 弃</text>
    <rect x="420" y="180" width="54" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="3 2"/><text x="447" y="199" fill="var(--svg-muted)">#5 弃</text>
  </g>
  <line x1="482" y1="195" x2="508" y2="195" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr6r)"/>
  <text x="622" y="199" fill="var(--svg-rose)" font-size="11" font-weight="bold" text-anchor="middle">重传 #2、#3、#4、#5（浪费带宽）</text>

  <!-- SR / SACK -->
  <text x="98" y="244" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">SR / TCP SACK</text>
  <g font-size="11" font-family="monospace" text-anchor="middle">
    <rect x="172" y="225" width="54" height="30" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="199" y="244" fill="var(--svg-green)">#1 ✓</text>
    <rect x="234" y="225" width="54" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/><text x="261" y="244" fill="var(--svg-rose)">#2 ✗</text>
    <rect x="296" y="225" width="54" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="323" y="244" fill="var(--svg-teal)">#3 缓</text>
    <rect x="358" y="225" width="54" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="385" y="244" fill="var(--svg-teal)">#4 缓</text>
    <rect x="420" y="225" width="54" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="447" y="244" fill="var(--svg-teal)">#5 缓</text>
  </g>
  <line x1="482" y1="240" x2="508" y2="240" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr6)"/>
  <text x="622" y="244" fill="var(--svg-teal)" font-size="11" font-weight="bold" text-anchor="middle">Ack=#2 + SACK=[#3~#5] 仅补 #2！</text>
</svg>
```

发送端维护一个窗口，窗口内分四段：已发送且已确认（可从缓冲释放）、已发送但未确认（在途数据）、允许发送尚未发送（可用余量）、窗口外（暂不可发）。真正能发多少，取 `min(cwnd, rwnd)`：`cwnd` 是发送端估的「网络能承受多少」，`rwnd` 是接收端通告的「我还能收多少」。窗口右沿随 ACK 前移，左沿随确认释放——这就是「滑动」二字的来源。

- **回退 N 帧（GBN）**：接收窗口只有 1，只能按序收；丢一个包，后续到达的包全部丢弃，发送端超时后从丢失处全部重传。序号位宽为 `k` 时，发送窗口必须满足 `Ws <= 2^k - 1`。
- **选择重传（SR）**：接收方缓存乱序帧，只重传真正丢失的帧；收发窗口满足 `Ws + Wr <= 2^k`，对称时各自不能超过 `2^(k-1)`。
- **现代 TCP 是混合体**：用累积确认保证按序交付，用乱序缓存 + **SACK（Selective Acknowledgment）**精确告诉发送端「哪些区间已经收到了」。SACK 选项受 40 字节 TCP Options 空间限制，通常一次最多携带约 4 个不连续区间；一次丢多个包时，发送端可以只补空洞，不必整窗重传。

### GBN 与 SR 的窗口上限严格证明

为什么会有这些窗口上限？核心是接收方不能把「重传的旧帧」误认成「序号回绕后的新帧」。完整反例和推导放在折叠块里，面试前值得自己复述一遍。

<details>
<summary>数学推导（可选看）：GBN 与 SR 的窗口上限证明</summary>

设序号空间是 $k$ 位，共 $2^k$ 个可循环使用的序号。核心约束只有一条：**接收方不能把重传旧帧误认成回绕后的新帧**。

**GBN**：接收窗口 $W_r = 1$。假设发送窗口取到 $W_s = 2^k$，发送端可以连续发出 $2^k$ 个不同序号的帧（如 $k=2$ 时的 `0,1,2,3`），并全部被接收方按序收下、窗口滑回原位置；如果这 $2^k$ 个 ACK 全部丢失，发送端超时重发旧帧 `0`，接收方会把 `0` 当成新一轮的 `0` 而重复交付。因此必须有：

$$
W_s \le 2^k - 1
$$

**SR**：接收方也缓存乱序帧。若 $W_s + W_r > 2^k$，新窗口与旧窗口必然重叠。以 $k=2$、强行取 $W_s = W_r = 3$ 为例：发送方发 `0,1,2` 全到，接收方交付后窗口移到 `[3,0,1]`；若 ACK 全丢，发送方重传 `0`，而 `0` 正落在接收方新窗口 `[3,0,1]` 内，接收方无法分辨新旧，直接当新数据缓存。因此必须有：

$$
W_s + W_r \le 2^k
$$

取对称窗口 $W_s = W_r$ 时得到 $W_s \le 2^{k-1}$。直观上，SR 的接收窗口会「记住」旧序号范围，所以必须给新旧窗口留出不重叠的余量；GBN 的接收窗口只有 1，约束就宽松一档。

</details>

## 流量控制、零窗口探测与 Nagle/Delayed ACK 卡顿

**流量控制（Flow Control）**的目标是「**别把接收端撑死**」：接收方在每个 ACK 首部的 `Window` 字段里实时通告自己接收缓冲区的剩余字节数 `rwnd`。

- **零窗口死锁与持续计时器（Persist Timer）**：如果接收端应用卡顿，缓冲区彻底占满，它会回送 `rwnd = 0`，发送端暂停发送。之后应用消费了数据，接收端发出的窗口更新通知 `rwnd = 4096` 却**不幸在半路丢了**（注意纯 ACK 不会被重传！），双方将陷入永久互相等待。TCP 用**持续计时器**打破僵局：一旦进入零窗口，发送端每隔指数退避间隔主动发送 1 字节的**零窗口探测报文（ZWP）**，逼迫接收端回复最新 `rwnd`。
- **Nagle 算法与延迟确认（Delayed ACK）的致命耦合**：
  - **Nagle 算法**为了消灭小包（如 SSH 单字节敲键），规定「只要还有未确认数据在途，就把后续小于 MSS 的小数据攒起来，等收到 ACK 或攒满 MSS 再发」。
  - **Delayed ACK** 为了提高效率，规定「收到数据后先不急着单独回纯 ACK，憋 40 ms（Linux 默认）看有没有回程业务数据可以捎带确认」。
  - 两者相遇时，如果应用连续执行小块 `write() + write() + read()`：**第 1 块发出 → 服务端憋 40 ms 不回 ACK → 客户端因 Nagle 等不到 ACK 不敢发第 2 块 → 吞吐暴跌并产生周期性 40 ms（Windows 上曾达 200 ms）毛刺**。这正是绝大多数低延迟 RPC/Redis/HTTP 服务默认设置 **`TCP_NODELAY = 1`** 关闭 Nagle 的原因。

工程判断：不是所有场景都要关 Nagle。批量日志、大文件上传这类「写得多、单次延迟不敏感」的场景，Nagle 能减少小包、提升吞吐；但 RPC、Redis、HTTP 请求这类「小包 + 等响应」的场景，几乎都应该在客户端设置 `TCP_NODELAY`，或者把多次小块写合并成一次 `writev`。

## RTT 估算：Jacobson/Karels EWMA 与 RTO 推导

重传超时时间 **RTO（Retransmission Timeout）**是 TCP 的命门：设得太小，包还没丢只是抖了一下就触发**伪重传**浪费带宽；设得太大，真丢包时连接白白僵死数秒。

首先要注意 **Karn 算法**的洞察：如果某次数据包经历了超时重传，后来终于收到了它的 `ACK`，**我们根本不知道这个 ACK 是针对「原始包」还是「重传包」的**（重传二义性）。因此 Karn 规定：**绝不采样发生过重传的报文来估算 RTT**（除非开启 TCP Timestamps 选项精确携带发送时间），并且每次连续超时都将当前 RTO 指数翻倍（`RTO <- 2 * RTO`，通常封顶 64~120 秒）。

对于干净的 RTT 样本，RFC 6298 采用 **Jacobson/Karels 指数加权移动平均（EWMA）**，同时追踪**平滑均值 `SRTT`** 与**偏差估计 `RTTVAR`**。实现时只需要记住三条结论：首次样本 `SRTT = R`、`RTTVAR = R/2`；后续样本的衰减系数 `alpha = 1/8`、`beta = 1/4`；最终 RTO 取 `SRTT` 加 4 倍 `RTTVAR`，再与下限取大。完整公式和更新顺序放在折叠块里。

<details>
<summary>数学推导（可选看）：Jacobson/Karels EWMA 与 RTO 公式</summary>

RFC 6298 对干净样本 $R$ 的更新规则如下。

首次收到样本 $R_1$：

$$
\text{SRTT} = R_1, \qquad \text{RTTVAR} = \frac{R_1}{2}
$$

后续每个样本 $R_k$：

$$
\begin{aligned}
\text{RTTVAR} &\leftarrow (1 - \beta)\,\text{RTTVAR} + \beta\,|\text{SRTT} - R_k| \\
\text{SRTT} &\leftarrow (1 - \alpha)\,\text{SRTT} + \alpha\,R_k \\
\text{RTO} &= \max\!\bigl(\text{RTO}_{\min},\; \text{SRTT} + \max(G,\; 4\,\text{RTTVAR})\bigr)
\end{aligned}
$$

标准参数为 $\alpha = 1/8 = 0.125$、$\beta = 1/4 = 0.25$；$G$ 是时钟粒度（如 1 ms）。RFC 6298 推荐下限 $\text{RTO}_{\min} = 1\text{ s}$，Linux 内核更激进，取 `200 ms` 以缩短局域网/网页丢包感知。

**为什么是 4 倍 RTTVAR**：若 RTT 服从近似正态分布，四倍标准差能覆盖绝大多数正常波动，从而把伪重传概率压到很低；同时 RTTVAR 本身的 EWMA 又让 RTO 对突发尖峰有滞后阻尼。实际实现中 `RTTVAR` 更新的顺序不能反：**必须先用旧 `SRTT` 算偏差，再更新 `SRTT`**，否则会把同一笔样本算两次。

**Karn 与重传二义性**：若一个报文超时重传后收到 ACK，无法判断 ACK 对应原始包还是重传包。Karn 的处理是丢弃该样本、执行 `RTO <- 2 * RTO` 指数退避；等后续干净样本再恢复 EWMA 更新。若启用了 Timestamps 选项，可用 echo 回的发送时间戳精确匹配，此时规则可放宽。

</details>

下表按 Linux `RTO_min = 200 ms`、`G = 1 ms` 手算 6 次连续样本（含第 4 次突发尖峰 `220 ms`）：

| 步 | 样本 `R` | 偏差（旧 SRTT 与 R 的差） | 更新后 `RTTVAR` | 更新后 `SRTT` | 最终 `RTO` |
| --- | --- | --- | --- | --- | --- |
| 1 | `100 ms` | —（初值） | `50.00 ms` | `100.00 ms` | `300.00 ms` |
| 2 | `102 ms` | `2.00 ms` | `38.00 ms` | `100.25 ms` | `252.25 ms` |
| 3 | `98 ms` | `2.25 ms` | `29.06 ms` | `99.97 ms` | `216.22 ms` |
| 4 | **`220 ms`** | **`120.03 ms`** | **`51.80 ms`** | `114.97 ms` | **`322.19 ms`** |
| 5 | `105 ms` | `9.97 ms` | `41.35 ms` | `113.73 ms` | `279.11 ms` |
| 6 | `101 ms` | `12.73 ms` | `34.19 ms` | `112.14 ms` | `248.90 ms` |

可以清楚看到这个设计的精妙之处：面对突发尖峰 `220 ms`，`SRTT` 只温和抬头约 15 ms，但 `4 * RTTVAR` 迅速把 `RTO` 撑到 322 ms，瞬间防止波动触发假超时，随后又平稳回落。

## 拥塞控制：AIMD、Reno、CUBIC 与 BBR

**拥塞控制（Congestion Control）**的目标是「**别把网络中间路由器撑爆**」。它由发送端维护一个虚拟变量 **`cwnd`（拥塞窗口）**，真正允许发出的未确认数据上限是 `min(cwnd, rwnd)`。`rwnd` 是对方告诉你的，`cwnd` 是你自己猜的；`ss -ti` 里能看到的 `cwnd`，就是 TCP 对「路径上还能塞多少」的实时估计。

```svg
<!-- caption: 图 6-2：TCP Reno AIMD 经典锯齿曲线（快恢复减半 vs 超时归 1）与 CUBIC 三次函数对比 -->
<svg viewBox="0 0 760 308" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr6x" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="308" rx="10" fill="var(--svg-bg)"/>

  <!-- Axes: origin (62, 250), x end 726, y end 36 -->
  <line x1="62" y1="250" x2="726" y2="250" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr6x)"/>
  <line x1="62" y1="250" x2="62" y2="34" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr6x)"/>
  <text x="720" y="272" fill="var(--svg-ink)" font-size="11.5" text-anchor="end">传输轮次 / 时间 (RTT)</text>
  <text x="52" y="30" fill="var(--svg-ink)" font-size="11.5" text-anchor="end">cwnd</text>

  <!-- Subtle horizontal grid -->
  <g stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="3 3">
    <line x1="62" y1="202" x2="710" y2="202"/>
    <line x1="62" y1="154" x2="710" y2="154"/>
    <line x1="62" y1="106" x2="710" y2="106"/>
    <line x1="62" y1="58" x2="710" y2="58"/>
  </g>
  <g fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="end">
    <text x="54" y="254">0</text>
    <text x="54" y="206">16</text>
    <text x="54" y="158">32</text>
    <text x="54" y="110">48</text>
    <text x="54" y="62">64</text>
  </g>

  <!-- ssthresh initial = 32 (y=154) -->
  <line x1="62" y1="154" x2="222" y2="154" stroke="var(--svg-amber)" stroke-width="1.4" stroke-dasharray="6 3"/>
  <text x="115" y="147" fill="var(--svg-amber)" font-size="10" font-weight="bold">初始 ssthresh=32</text>

  <!-- Reno curve:
       Slow start exponential: (62,247) -> (94,244) -> (126,238) -> (158,226) -> (190,202) -> (222,154) [32]
       Congestion avoidance linear: (222,154) -> (342,94) [~52]
       3 Dup ACK Fast Retransmit/Recovery: drop to 26 (y=172) -> linear (342,172) -> (450,118) [~44]
       Timeout RTO!: drop to 1 (y=247), new ssthresh=22 (y=184)
       Slow start again: (450,247) -> (482,244) -> (514,238) -> (546,226) -> (578,184)
       CA linear: (578,184) -> (690,128) -->
  <path d="M 62 247 L 94 244 L 126 238 L 158 226 L 190 202 L 222 154 L 342 94 L 342 172 L 450 118 L 450 247 L 482 244 L 514 238 L 546 226 L 566 202 L 578 184 L 690 128"
        fill="none" stroke="var(--svg-accent)" stroke-width="2.6" stroke-linejoin="round"/>

  <!-- New ssthresh line after timeout -->
  <line x1="450" y1="184" x2="620" y2="184" stroke="var(--svg-amber)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="530" y="177" fill="var(--svg-amber)" font-size="9.5">ssthresh=22</text>

  <!-- CUBIC curve overlay after first drop at x=342, Wmax=52 (y=94), beta=0.7 => 36.4 (y=141) -->
  <!-- Concave climb rapidly toward plateau at (485, 94), then convex probe upward -->
  <path d="M 342 141 C 362 98, 415 95, 485 94 C 555 93, 608 82, 668 42"
        fill="none" stroke="var(--svg-teal)" stroke-width="2.5" stroke-dasharray="7 3"/>
  <circle cx="485" cy="94" r="4" fill="var(--svg-teal)"/>
  <text x="502" y="84" fill="var(--svg-teal)" font-size="10.5" font-weight="bold">CUBIC 平台期 (W_max)</text>
  <text x="646" y="64" fill="var(--svg-teal)" font-size="10">凸区间探测新带宽</text>

  <!-- Key event markers & annotations -->
  <circle cx="342" cy="94" r="4.5" fill="var(--svg-rose)"/>
  <text x="342" y="79" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">3 个重复 ACK</text>
  <text x="342" y="190" fill="var(--svg-accent)" font-size="9.5" text-anchor="middle">Reno 减半快恢复</text>

  <circle cx="450" cy="118" r="4.5" fill="var(--svg-rose)"/>
  <text x="450" y="109" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">RTO 超时</text>
  <text x="450" y="266" fill="var(--svg-rose)" font-size="9.5" text-anchor="middle">cwnd 骤降为 1 MSS</text>

  <!-- Phase labels -->
  <text x="160" y="236" fill="var(--svg-accent)" font-size="10" font-weight="bold" text-anchor="middle">慢启动(指数)</text>
  <text x="278" y="114" fill="var(--svg-accent)" font-size="10" font-weight="bold" text-anchor="middle">拥塞避免(+1/RTT)</text>

  <!-- Legend box -->
  <rect x="78" y="42" width="234" height="46" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <line x1="90" y1="58" x2="118" y2="58" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <text x="126" y="62" fill="var(--svg-ink)" font-size="10.5">TCP Reno（AIMD 经典锯齿）</text>
  <line x1="90" y1="75" x2="118" y2="75" stroke="var(--svg-teal)" stroke-width="2.5" stroke-dasharray="6 3"/>
  <text x="126" y="79" fill="var(--svg-ink)" font-size="10.5">CUBIC（β=0.7，快逼近 W_max）</text>
</svg>
```

### TCP Reno 四阶段、AIMD 收敛几何与 Mathis 吞吐崩溃

经典 Reno 奉行 **AIMD（加性增、乘性减）**。为了真正看懂它为何能实现**多流公平**，可以把两条共享瓶颈链路容量 `C` 的 TCP 流吞吐画成平面坐标 `(x1, x2)`：效率线是 `x1 + x2 = C`，公平线是过原点的 45° 对角线 `x1 = x2`。加性增阶段两流同步加固定量，轨迹沿 45° 平行线向右上；乘性减阶段两流同时握手减半，轨迹沿指向原点的射线后退，两者之差精准砍半。几轮之后，无论初始多不公平，都会收敛到效率线与公平线的交点。

具体到 Reno 的四个阶段：

1. **慢启动（Slow Start）**：初始 `cwnd` 在现代 Linux 上为 10 MSS（RFC 6928），每收到 1 个有效 ACK 就 `cwnd += 1 MSS`，等效于**每过 1 RTT 翻倍**（指数增长），快速探测可用带宽。
2. **拥塞避免（Congestion Avoidance）**：一旦 `cwnd >= ssthresh`，改为每收到 1 个 ACK 只加 `1/cwnd`，等效于**每 RTT 线性 +1 MSS**，小心逼近瓶颈。
3. **快重传与快恢复（3 个重复 ACK，连续 4 个同 Ack 号）**：说明后续包仍在顺利抵达，只是中间掉了一小洞（轻度拥塞）。无需傻等 RTO 超时，立刻重传缺失段，并设 `ssthresh = cwnd / 2`、`cwnd = ssthresh`（实现期间临时膨胀 `ssthresh + 3 MSS` 放行后续包），维持管道流动。现代 Linux 还采用 **PRR（Proportional Rate Reduction，RFC 6937）**在快恢复期间平滑发包，避免突发清空或断流。
4. **超时重传（RTO 到期）**：连后续包都没回音（严重拥塞），设 `ssthresh = cwnd / 2`，**`cwnd` 骤降回 1 MSS**，重新慢启动。

另外，现代网络设备正在推广 **ECN（显式拥塞通知，RFC 3168）**以减少真实丢包：支持 ECN 的路由器在队列开始堆积但**还没满溢**时，不直接丢弃分组，而是把 IP 头里的 ECN 两位改为 `11`（CE，Congestion Experienced）；接收端收到后在回送的 TCP ACK 头里置位 **`ECE`** 通知发送端，发送端随即像收到 3 个重复 ACK 一样主动降窗并置位 **`CWR`** 确认已降速，全程零丢包、零重传完成拥塞退避。ECN 需要两端和路径都支持，现实网络里并非总是启用，但数据中心内网（DCTCP）很常见。

**Mathis 公式**给出了 Reno 面对随机丢包率 `p` 的稳态吞吐上限：`Throughput ≈ 1.22 * MSS / (RTT * sqrt(p))`。代入 `MSS = 1460 B`、跨洋 `RTT = 100 ms`：哪怕丢包率只有 `p = 0.0001`（万分之一），Reno 单连接也跑不过 **14.25 Mbps**；如果丢包率到 `1%`，更跌到 **1.42 Mbps**——这正是 Reno 在高 BDP 长肥网络中失效的原因。推导过程与为什么常数是 1.22 放在折叠块里，面试被追问时可以直接复述。

<details>
<summary>数学推导（可选看）：AIMD 收敛到公平点的几何证明</summary>

设两条流共享容量为 $C$ 的瓶颈，吞吐为 $(x_1, x_2)$。定义：

- **效率线**：$x_1 + x_2 = C$。线上链路利用率 100%，下方欠利用，上方超载丢包。
- **公平线**：$x_1 = x_2$。

考虑两种动作：

- **加性增（AI）**：$(x_1, x_2) \to (x_1 + a,\ x_2 + a)$。差值 $|x_1 - x_2|$ 不变，轨迹沿斜率 1 的平行线推进，相对比例被拉近。
- **乘性减（MD）**：$(x_1, x_2) \to (\lambda x_1,\ \lambda x_2)$（Reno 中 $\lambda = 0.5$）。差值变为 $\lambda |x_1 - x_2|$，轨迹沿指向原点的射线后退，差值按比例缩小。

当轨迹撞上效率线后，两流同时按比例缩小，随后再同时加性增。由于比例差距在 MD 阶段按 $\lambda$ 衰减，而 AI 阶段不放大绝对差距，重复「推进 → 射退」后，轨迹会螺旋收敛到效率线与公平线的交点 $(C/2, C/2)$。

反例：

- **AIAD（加性增、加性减）**：$(x_1+a,x_2+a)$ 后接 $(x_1-a,x_2-a)$，差值始终不变，只能在同一条平行线上来回，永远到不了公平线（除非初始已公平）。
- **MIMD（乘性增、乘性减）**：$(k x_1, k x_2)$ 后接 $(x_1/k, x_2/k)$，两流比例 $x_1/x_2$ 不变，初始不公会被永久保留。

所以「加性增、乘性减」是少有的既能把链路用满、又能自动纠偏的组合；这也是 AIMD 统治互联网三十多年的数学根基。

</details>

<details>
<summary>数学推导（可选看）：Mathis 吞吐公式与 1.22 常数的来源</summary>

Reno 的窗口在丢包后从 $W/2$ 线性增长到 $W$，这期间大约经历 $W/2$ 个 RTT。把每 RTT 的窗口近似为线性变化，一个周期发出的报文总数约为：

$$
N \approx \frac{1}{2}\left(\frac{W}{2} + W\right)\frac{W}{2} = \frac{3W^2}{8}
$$

每个周期发生一次丢包，故丢包率近似为：

$$
p \approx \frac{1}{N} = \frac{8}{3W^2} \quad\Longrightarrow\quad W \approx \sqrt{\frac{8}{3p}}
$$

周期内平均窗口约为 $3W/4$，吞吐率为平均窗口除以 RTT：

$$
\text{Throughput} \approx \frac{3W}{4\,\text{RTT}} \approx \frac{3}{4\,\text{RTT}}\sqrt{\frac{8}{3p}} = \frac{\sqrt{3/2}}{\text{RTT}\sqrt{p}} \approx \frac{1.22}{\text{RTT}\sqrt{p}}
$$

再乘上报文载荷 $\text{MSS}$，就得到常用形式：

$$
\text{Throughput}_{\text{Reno}} \approx \frac{1.22 \cdot \text{MSS}}{\text{RTT} \cdot \sqrt{p}}
$$

代入 $\text{MSS} = 1460\text{ B}$、$\text{RTT} = 100\text{ ms}$：

- $p = 10^{-2}$：$\approx 1.42\text{ Mbps}$
- $p = 10^{-3}$：$\approx 4.51\text{ Mbps}$
- $p = 10^{-4}$：$\approx 14.25\text{ Mbps}$
- $p = 10^{-5}$：$\approx 45.06\text{ Mbps}$

可以看到吞吐随丢包率按 $1/\sqrt{p}$ 衰减。对高 BDP 链路（例如 BDP 为 100 MB 的跨洋光纤），需要收敛到极大窗口，而丢包一出现窗口就腰斩，恢复时间随窗口线性增长，于是永远「喂不饱」管道。这个推导假设随机丢包、每周期只丢一个包、RTT 固定；真实网络中丢包突发、ACK 压缩、延迟确认都会让数字偏离，但结论的方向是稳健的。

</details>

### TCP CUBIC（Linux 默认）

CUBIC 用**距上次丢包经历的绝对时间 `t`**（而非 RTT 轮次）来刻画窗口曲线，摆脱了 Reno 对小 RTT 流量的极端偏袒。核心公式是 `W(t) = C * (t - K)^3 + W_max`，其中 `K` 是回到上次丢包前窗口 `W_max` 所需的时间。Linux 标准参数为 `beta = 0.7`（丢包时只退 30%，而非 Reno 的 50%）、`C = 0.4`。

不用记公式也能理解三段行为：

- **凹区间（`t < K`）**：从 `0.7 * W_max` 快速抬头，逼近上次的高点 `W_max`；
- **平台期（`t ≈ K`）**：斜率趋于 0，克制地试探链路稳态容量；
- **凸区间（`t > K`）**：确定仍未丢包后，斜率重新陡升，快速探索更高带宽。

举例：`W_max = 100 MSS` 时，`K` 约为 `4.22 s`；在 `t = 0, 1, 2, 3, 4.22, 6 s` 时，窗口依次约为 `70.00, 86.68, 95.64, 99.28, 100.00, 102.27 MSS`。对比 Reno 从 50 MSS 线性恢复到 100 MSS 要 50 个 RTT（200 ms RTT 下约 10 秒），CUBIC 恢复明显更快；当 `W_max` 扩大到 10,000 MSS 时，Reno 恢复需要约 1,000 秒，而 CUBIC 的 `K` 只约 19.57 秒，差距是数量级的。

<details>
<summary>数学推导（可选看）：CUBIC 三次方程、K 值与窗口采样</summary>

CUBIC 的窗口函数为：

$$
W(t) = C(t - K)^3 + W_{\max}, \qquad K = \sqrt[3]{\frac{W_{\max}(1 - \beta_{\text{cubic}})}{C}}
$$

其中 Linux 取 $\beta_{\text{cubic}} = 0.7$、$C = 0.4$。$K$ 的选取保证 $t = K$ 时 $W(K) = W_{\max}$，且 $t = 0$ 时：

$$
W(0) = C(-K)^3 + W_{\max} = -W_{\max}(1-\beta) + W_{\max} = \beta W_{\max} = 0.7 W_{\max}
$$

也就是说，丢包后窗口从 70% 位置起步，而不是 Reno 的 50%。

代入 $W_{\max} = 100$：

$$
K = \sqrt[3]{\frac{100 \times 0.3}{0.4}} = \sqrt[3]{75} \approx 4.2172\ \text{s}
$$

按 $W(t) = 0.4(t - 4.2172)^3 + 100$ 采样：

| 时刻 $t$ (s) | 0 | 1 | 2 | 3 | 4.2172 | 6 |
| --- | --- | --- | --- | --- | --- | --- |
| 窗口 (MSS) | 70.00 | 86.68 | 95.64 | 99.28 | 100.00 | 102.27 |

当 $W_{\max} = 10{,}000$ 时：

$$
K = \sqrt[3]{\frac{10000 \times 0.3}{0.4}} = \sqrt[3]{7500} \approx 19.57\ \text{s}
$$

而 Reno 从 5,000 MSS 线性恢复到 10,000 MSS 需要 5,000 个 RTT；在 200 ms RTT 下是 1,000 秒。CUBIC 的恢复时间仅按 $O(W^{1/3})$ 增长，这是它在高 BDP 链路上替代 Reno 的关键原因。

</details>

### Google BBR：告别“填满缓冲才知拥塞”

Reno 与 CUBIC 都属于**基于丢包的拥塞控制**：它们必须不断往链路里灌水，**直到把沿途路由器缓冲区塞爆（Bufferbloat，导致 RTT 暴涨几十甚至数百毫秒）触发丢包后才肯刹车**。

Google 在 2016 年提出的 **BBR（Bottleneck Bandwidth and RTT）**回到第一性原理——**Kleinrock 最优点**：最佳工作点在「在途数据量 = 瓶颈带宽 × 最小传播往返时延」处，即 `BDP = BtlBw * RTprop`。此时吞吐已达物理极限，而排队延迟接近 0。BBR 持续测量最大交付速率 `BtlBw` 与最小 `RTprop`，在四个状态间循环：

1. **Startup**：以约 `2/ln(2) ≈ 2.89` 的增益指数探明瓶颈带宽；
2. **Drain**：短暂减速，排空 Startup 阶段多灌进路由器的排队积压；
3. **ProbeBW（稳态占绝大部分时间）**：按 8 拍 `pacing_gain = [1.25, 0.75, 1, 1, 1, 1, 1, 1]` 周期轻微探测更高带宽，并立即释放多余队列；
4. **ProbeRTT**：约每 10 秒短暂把 `cwnd` 压到 4 包、持续 200 ms，重新采样无排队的最小 `RTprop`。

在浅缓冲、有随机无线丢包（如 4G/5G、跨洲公网）场景下，BBR 常能把有效吞吐量拉升数倍至数十倍，并大幅削平 P99 延迟；但在低 RTT、极小缓冲的数据中心内网，或与 CUBIC 混跑时，BBRv1 的激进探测可能加剧丢包与不公平，选型需要实测。Linux 从 4.9 起内置 BBR，用 `net.ipv4.tcp_congestion_control=bbr` 切换；BBRv2/v3 的合入与默认情况随内核/发行版/云厂商不同，上线前要确认目标内核实际版本。

## 可运行代码：RTO 估算器、Mathis 吞吐与 Reno/CUBIC 仿真

```python
import math


def estimate_rto(samples_ms: list[float], rto_min: float = 200.0, g_ms: float = 1.0) -> None:
    """按 RFC 6298 Jacobson/Karels 算法逐样本输出 SRTT、RTTVAR 与 RTO。"""
    srtt = rttvar = None
    for idx, r in enumerate(samples_ms, 1):
        if srtt is None:
            srtt, rttvar = r, r / 2.0
        else:
            # 务必先用旧 SRTT 更新 RTTVAR，再更新 SRTT
            rttvar = 0.75 * rttvar + 0.25 * abs(srtt - r)
            srtt = 0.875 * srtt + 0.125 * r
        rto = max(rto_min, srtt + max(g_ms, 4.0 * rttvar))
        print(f"  样本{idx} R={r:5.1f}ms -> SRTT={srtt:6.2f}ms, RTTVAR={rttvar:5.2f}ms, RTO={rto:6.2f}ms")


def mathis_throughput_mbps(mss_bytes: int, rtt_s: float, loss_p: float) -> float:
    """计算稳态 Reno 吞吐上限 (Mbps)。"""
    return (1.22 * mss_bytes * 8.0) / (rtt_s * math.sqrt(loss_p)) / 1e6


def simulate_reno_vs_cubic() -> None:
    """对比同一丢包事件下 Reno 与 CUBIC（按 RTT=0.2s 采样）的窗口恢复轨迹。"""
    # 假设丢包前均为 W_max=100 MSS，Reno 减半至 50，CUBIC 退至 70
    w_max, beta_cubic, c_cubic = 100.0, 0.7, 0.4
    k = ((w_max * (1.0 - beta_cubic)) / c_cubic) ** (1.0 / 3.0)
    print(f"  CUBIC 参数: W_max={w_max:.0f}, beta={beta_cubic}, C={c_cubic} -> K={k:.4f} s")
    for rtt in [0, 5, 10, 15, 21, 25, 30]:
        t = rtt * 0.2  # 设 RTT = 200 ms
        reno_w = 50.0 + rtt  # 拥塞避免每 RTT +1 MSS
        cubic_w = c_cubic * ((t - k) ** 3) + w_max
        print(f"  第{rtt:2d} RTT (t={t:4.1f}s) | Reno={reno_w:5.1f} MSS | CUBIC={cubic_w:6.2f} MSS")


if __name__ == "__main__":
    print("=== 1. Jacobson/Karels RTO 估算轨迹 ===")
    estimate_rto([100, 102, 98, 220, 105, 101])

    print("\n=== 2. Mathis 公式: Reno 在 100ms RTT/1460B MSS 下的崩塌 ===")
    for p in [1e-2, 1e-3, 1e-4, 1e-5]:
        print(f"  丢包率 p={p:7.5f} -> 稳态上限 = {mathis_throughput_mbps(1460, 0.1, p):5.2f} Mbps")

    print("\n=== 3. 丢包后窗口恢复速度对比 (W_max=100 MSS, RTT=200ms) ===")
    simulate_reno_vs_cubic()
```

预期输出：

```text
=== 1. Jacobson/Karels RTO 估算轨迹 ===
  样本1 R=100.0ms -> SRTT=100.00ms, RTTVAR=50.00ms, RTO=300.00ms
  样本2 R=102.0ms -> SRTT=100.25ms, RTTVAR=38.00ms, RTO=252.25ms
  样本3 R= 98.0ms -> SRTT= 99.97ms, RTTVAR=29.06ms, RTO=216.22ms
  样本4 R=220.0ms -> SRTT=114.97ms, RTTVAR=51.80ms, RTO=322.19ms
  样本5 R=105.0ms -> SRTT=113.73ms, RTTVAR=41.35ms, RTO=279.11ms
  样本6 R=101.0ms -> SRTT=112.14ms, RTTVAR=34.19ms, RTO=248.90ms

=== 2. Mathis 公式: Reno 在 100ms RTT/1460B MSS 下的崩塌 ===
  丢包率 p=0.01000 -> 稳态上限 =  1.42 Mbps
  丢包率 p=0.00100 -> 稳态上限 =  4.51 Mbps
  丢包率 p=0.00010 -> 稳态上限 = 14.25 Mbps
  丢包率 p=0.00001 -> 稳态上限 = 45.06 Mbps

=== 3. 丢包后窗口恢复速度对比 (W_max=100 MSS, RTT=200ms) ===
  CUBIC 参数: W_max=100, beta=0.7, C=0.4 -> K=4.2172 s
  第 0 RTT (t= 0.0s) | Reno= 50.0 MSS | CUBIC= 70.00 MSS
  第 5 RTT (t= 1.0s) | Reno= 55.0 MSS | CUBIC= 86.68 MSS
  第10 RTT (t= 2.0s) | Reno= 60.0 MSS | CUBIC= 95.64 MSS
  第15 RTT (t= 3.0s) | Reno= 65.0 MSS | CUBIC= 99.28 MSS
  第21 RTT (t= 4.2s) | Reno= 71.0 MSS | CUBIC=100.00 MSS
  第25 RTT (t= 5.0s) | Reno= 75.0 MSS | CUBIC=100.19 MSS
  第30 RTT (t= 6.0s) | Reno= 80.0 MSS | CUBIC=102.27 MSS
```

## 观测与排错：用 `ss -ti`、`tc` 和 `iperf3` 看拥塞控制

不要靠猜。Linux 已经把每条 TCP 连接的内部状态暴露给了 `ss -ti`（底层是 `TCP_INFO`）。先确认当前算法和可用算法，再挑一条有代表性的连接看字段：

```bash
# 当前默认算法与内核可用算法（切 BBR 前先确认可用）
sysctl net.ipv4.tcp_congestion_control
sysctl net.ipv4.tcp_available_congestion_control

# -i 才会显示 cwnd/rtt/retrans/pacing 等内部信息；-t TCP，-n 数字，-p 进程
ss -tinp '( dport = :443 or sport = :443 )' | head -30

# 看 qdisc 的 backlog / drops / overlimits，判断是否本机队列或限速导致
tc -s qdisc show dev eth0

# 对比实验：服务端 iperf3 -s，客户端多流压测
iperf3 -c 10.0.0.5 -t 30 -P 4
```

`ss -ti` 的示例输出（字段随内核版本略有差异，重点看语义）：

```text
ESTAB 0 0 10.0.0.8:52144 10.0.0.5:443
	 cubic wscale:7,7 rto:204 rtt:21.4/3.2 ato:40 mss:1460 pmtu:1500
	 cwnd:10 bytes_sent:1234567 bytes_acked:1234000 segs_out:900 segs_in:850
	 send 4.5Mbps pacing_rate 9.0Mbps delivery_rate 4.4Mbps
	 busy:120ms rwnd_limited:0ms sndbuf_limited:0ms unacked:1 retrans:0/4
	 dsack_dups:0 reordering:3 rcv_rtt:23 rcv_space:29200 minrtt:19.8
```

| 字段 | 含义 | 怎么用来定位 |
| --- | --- | --- |
| `cubic` / `bbr` | 当前连接使用的拥塞控制算法 | 确认内核/连接是否真的用了你以为的算法 |
| `cwnd` | 拥塞窗口（单位 MSS） | 大文件下载时长期停在 10 左右，先怀疑丢包、RTO 或 `ssthresh` 被打低 |
| `rtt` | 平滑 SRTT / RTTVAR（ms） | `rtt` 远高于 `minrtt`，说明路径上有排队，警惕 bufferbloat |
| `rto` / `backoff` | 当前 RTO 与退避次数 | 频繁超时重传时 `backoff` 会增长，结合 `retrans` 一起看 |
| `retrans` | 当前重传段数 / 累计重传段数 | 累计重传率超过 1% 就要查链路质量或对端是否丢包 |
| `rwnd_limited` / `sndbuf_limited` | 受接收窗口 / 发送缓冲限制的时长 | `cwnd` 很高但吞吐低时，看是接收端慢还是本机发送缓冲小 |
| `pacing_rate` / `delivery_rate` | 发送 pacing 速率 / 实际交付速率 | BBR 稳态时两者应接近；差距大说明路径没有吃下 pacing |
| `minrtt` | 观测到的最小 RTT（BBR 会显示） | 与 `rtt` 对比，估算排队时延增量 |

几个典型判读：

- **`cwnd` 长期很低 + `retrans` 增长**：路径丢包或 RTO 过小导致伪重传；先排除链路问题，再评估 BBR。
- **`cwnd` 很大但 `delivery_rate` 上不去**：可能是 `rwnd` 限制、发送缓冲太小、应用 `write` 太慢，或中间设备限速；看 `rwnd_limited`、`sndbuf_limited` 与对端 `Win`。
- **`rtt` 比 `minrtt` 高很多且随流量增长**：典型的缓冲区排队（bufferbloat）；BBR 的目标就是压缩这个差值。
- **`backoff` 增长、`rto` 变大**：连续超时，连接已经进入保守状态；要结合 `tcpdump` 看重传与 ACK 是否异常。

如果想在测试环境复现「丢包导致 Reno 崩塌」，可以用 `tc netem` 加丢包或延迟（**只在测试机/容器做，先确认网卡名，执行后记得恢复**）：

```bash
# 给 eth0 加 1% 随机丢包和 50ms 延迟（需要 root）
sudo tc qdisc add dev eth0 root netem loss 1% delay 50ms
# 观察 ss -ti / iperf3 后恢复
sudo tc qdisc del dev eth0 root
```

## 面试高频与速查

**Q：TCP 是怎么保证可靠传输的？**
A：序号 + 累积确认保证有序与不丢；超时重传（RTO）与快重传（3 个重复 ACK）负责丢包恢复；SACK 减少无谓重传；校验和覆盖首部与数据；流量控制（`rwnd`）保护接收端；拥塞控制（`cwnd`）保护网络；连接建立/断开的 SYN、FIN 也占序号并被确认。可靠不是单一机制，而是这些机制的组合。

**Q：滑动窗口和拥塞控制有什么区别？**
A：滑动窗口是「允许连续发多个未确认包」的机制；`rwnd` 由接收端通告，防的是接收端缓冲区溢出（流量控制）；`cwnd` 由发送端维护，防的是网络中间队列溢出（拥塞控制）。实际可发窗口取两者较小值。

**Q：为什么 RPC 会莫名出现 40 ms 延迟？**
A：发送端 Nagle（等 ACK 才发下一个小包）与接收端 Delayed ACK（收到数据后憋最多 40 ms 再确认）耦合，形成「发送方等 ACK、接收方等下一块数据」的互等。解决方式是客户端设 `TCP_NODELAY`，或把多次小写合并成一次 `writev`；部分服务端也会调整 `TCP_QUICKACK`。

**Q：RTO 怎么算？为什么需要 Karn 算法？**
A：RFC 6298 用 EWMA 维护 `SRTT` 与 `RTTVAR`，RTO 取 `SRTT + 4*RTTVAR` 与下限的较大值；首次样本 `SRTT=R`、`RTTVAR=R/2`。Karn 解决重传二义性：超时重传后收到的 ACK 无法判断对应原包还是重传包，因此丢弃该样本并执行指数退避，避免把 RTT 估错。

**Q：为什么是 3 个重复 ACK 触发快重传？**
A：1~2 个重复 ACK 可能只是轻微乱序；连续 3 个（加上原来的 ACK 共 4 个相同 Ack 号）通常说明后续包已经到达、只是中间有空洞，此时不必等 RTO，直接重传缺失段并进入快恢复。阈值是经验值，也是 TCP 协议里的经典折中。

**Q：Reno、CUBIC、BBR 的主要区别是什么？怎么选？**
A：Reno 用 AIMD，丢包窗口减半，适合低 BDP 场景；CUBIC 用时间三次函数，丢包后窗口退到 70% 并快速回到上次高点，Linux 默认，适合大多数互联网场景；BBR 不看丢包，直接估计瓶颈带宽与最小 RTT，适合高 BDP、随机丢包、浅缓冲链路。低延迟内网、ECN 数据中心更常用 CUBIC/DCTCP；跨公网高丢包链路可评估 BBR，但需要实测公平性与延迟。

**Q：为什么高 BDP 链路用 Reno 跑不满？**
A：稳态吞吐约与 `1/sqrt(p)` 成正比，且丢包后窗口腰斩、恢复时间随窗口线性增长。BDP 越大，需要的窗口越大，随机丢包造成的恢复时间越长；拥塞控制还没恢复到满窗口，下一个丢包又来了。Mathis 公式和 CUBIC 的立方根增长就是为了说明并缓解这一点。

**Q：BBR 为什么要周期性地进 `ProbeRTT`？**
A：`RTprop` 是物理传播时延，但长期存在的排队会把它「抬高」。如果一直待在 `ProbeBW`，多流共享链路时测到的 `min_RTT` 会混入固定排队时间，导致 BDP 越估越大、队列越堆越胖（持续队列漂移）。定期短暂压窗排空队列，才能重新锚定真实 `RTprop`。

**Q：零窗口（`rwnd=0`）怎么排查？**
A：`ss -ti` 看 `rwnd_limited` 与发送窗口，抓包里看对端通告的 `Win=0` 和零窗口探测；根因通常是接收端应用消费慢、读取循环阻塞或缓冲区太小。调大 `tcp_rmem` 只是缓解，真正要修的是消费速度与背压策略。

**Q：调 TCP 参数的正确姿势是什么？**
A：先固定场景与基线（`iperf3`、`ss -ti`、P99、重传率），一次只改一个参数，记录改动前后的曲线；优先改应用层（`TCP_NODELAY`、连接复用、批量写、背压），再考虑 `rmem/wmem`、拥塞算法和队列长度。没有基线的调参无法判断收益，也无法回滚。

**一句话记住**：

- `rwnd` 保护接收端，`cwnd` 保护网络；实际窗口取两者较小值。
- 稳定链路看 CUBIC，高 BDP + 随机丢包看 BBR，40 ms 毛刺先查 Nagle + Delayed ACK。
- RTO 的直觉是「平滑 RTT + 4 倍波动」，重传过的样本要丢掉，超时后指数退避。
- 丢包不是洪水猛兽，但 Reno 把随机丢包当拥塞，代价是吞吐按 `1/sqrt(p)` 掉下去。
- 排查顺序：`ss -ti` 看字段 → `tc -s qdisc` 看队列 → `tcpdump` 看重传 → 再调参数。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 局域网 RPC 接口 P99 突然出现精确整齐的 `40 ms` 台阶延迟 | 发送端开启 Nagle（默认）与接收端 Delayed ACK（Linux 40 ms）叠加产生互等 | 客户端和服务端 Socket 显式设置 `TCP_NODELAY = 1`，或合并小 `write` 为 `writev` 一次发送 |
| 跨国文件下载速度只有 5 Mbps，但带宽有 1 Gbps，抓包看到偶发 0.1% 丢包 | 传统基于丢包的 Reno/CUBIC 把随机物理误码当成拥塞频繁减半窗口 | 在发送端启用 BBR（`net.ipv4.tcp_congestion_control=bbr`）并确认开启 SACK 与足够缓冲；先用 `iperf3` 做 A/B 对比 |
| 用 `ss -ti` 看到 `cwnd` 飙到了 500，但吞吐依然卡在低位 | 发送窗口同时受 `rwnd` 限制（接收端应用消费慢或缓冲区上限小），或触及 `pacing_rate` | 检查抓包中对端通告的 `Win` 值（警惕 ZeroWindow）、`rwnd_limited` 以及本机发送缓冲 `tcp_wmem` |
| 误以为 BBR 在所有场景下都绝对碾压 CUBIC | 在极小缓冲的机房内网或与 CUBIC 混跑时，早期 BBRv1 激进探测可能加剧浅缓冲丢包并抢占 CUBIC 公平份额 | 数据中心低 RTT 内网优先保持 CUBIC / DCTCP（ECN）；跨公网高丢包长链路优先评估 BBRv2/v3，并实测 |
| 把 SYN 队列溢出、RTO 过小或中间盒丢包都归因于「拥塞控制算法不行」 | 因果没分清：先有丢包/超时，才有窗口下降；换算法掩盖不了链路或队列问题 | 先用 `ss -ti` + `tcpdump` 确认丢包位置与模式，再看 `nstat -az TcpRetransSegs TcpExtTCPTimeouts`，最后才换算法 |
| RTO 越调越小，想「更快发现丢包」 | 低于路径 RTT 抖动范围会触发大量伪重传，反而加剧拥塞和乱序 | 保持 RFC 6298 的 EWMA 逻辑；局域网可让内核用 200 ms 下限，不要手工设成几十毫秒 |
| 只调大 `tcp_rmem/wmem` 就期望吞吐翻倍 | 窗口受 `cwnd`、BDP、应用读写速度共同限制；盲目加大缓冲还可能放大 bufferbloat | 先算 BDP，确认瓶颈是 `cwnd`、`rwnd` 还是应用；用 `ss -ti` 的 `rwnd_limited`/`sndbuf_limited` 定位 |
| 在线上直接 `tc qdisc add ... netem` 做实验 | 会真实影响线上流量与所有连接，且可能忘记删除 | 只在测试机/容器/独立网络命名空间做，记录删除命令，实验后核对 `tc qdisc show` |

### 排错命令与定位步骤

1. **摸清基线与算法**：`sysctl net.ipv4.tcp_congestion_control`、`ss -s`、`nstat -az TcpRetransSegs TcpExtTCPTimeouts TcpExtTCPSynRetrans`。先知道重传率、超时次数和当前算法。
2. **找一条代表性连接看字段**：`ss -tinp '( dport = :443 )'`，重点对比 `cwnd`、`rtt` 与 `minrtt`、`retrans`、`rwnd_limited`、`sndbuf_limited`、`pacing_rate` 与 `delivery_rate`。
3. **看路径与队列**：`tc -s qdisc show dev eth0` 看本机队列是否 drop/overlimit；`mtr` 或 `ping` 看路径 RTT 抖动（注意 ICMP 限速的误判，见第 8 章）。
4. **抓包验证**：`sudo tcpdump -i any -nn -s 0 'host 10.0.0.5 and tcp port 443' -w tcp.pcap`，在 Wireshark 看 `tcp.analysis.retransmission`、重复 ACK、`tcp.analysis.zero_window` 与 SACK 块。
5. **做 A/B 实验**：在测试环境用 `tc netem` 复现丢包/延迟，或用 `iperf3` 对比 `cubic` 与 `bbr`；记录吞吐、P99、重传率和 `minrtt`，不要只看平均吞吐。

### 工程实践建议

- **先修应用，再调内核**：`TCP_NODELAY`、合并写、连接池、背压、异步读取，往往比调 `rmem/wmem` 收益更大。
- **RTO 与重传监控纳入告警**：重传率、超时次数、`minrtt` 与 `rtt` 的差值，比单看带宽更早发现链路劣化。
- **高 BDP 链路做 A/B**：BBR 不是万能药；在同一路径、同一负载下比较 CUBIC 与 BBR 的吞吐、P99、公平性和重传率。
- **理解 `ss -ti` 字段再调参**：`cwnd` 低不等于网络差，`rtt` 高不等于丢包；用 `minrtt`、`rwnd_limited`、`delivery_rate` 交叉验证。
- **谨慎使用 `tc netem` 与内核参数**：只在测试环境实验，记录回滚命令；线上改动走变更流程并带监控。
- **给移动端/弱网留余量**：RTO 退避、重连与超时策略要按弱网设计，不要假设 RTT 恒定。

## 实战小任务

**目标（约 25 分钟）**：复现「Nagle + Delayed ACK 导致约 40 ms 延迟」，再用 `TCP_NODELAY` 修复，用数据而不是感觉做判断。建议在 Linux 本机回环或同机房虚机上运行；Windows 回环和不同内核的延迟确认策略可能不同，若未复现 40 ms，可记录现象并在测试虚机上重复。

**步骤 1：服务端 `delay_server.py`**。它必须**收满 8 字节才回包**，模拟「等完整请求头」的 RPC 服务；这样客户端两个 4 字节小包会被 Nagle 卡住第二个，服务端又在等第二个，直到延迟确认触发：

```python
import socket

srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", 9100))
srv.listen(1)
print("delay_server ready on 127.0.0.1:9100")

for round_no in (1, 2):
    conn, addr = srv.accept()
    buf = b""
    while len(buf) < 8:                     # 收满两次 write 才回复
        chunk = conn.recv(8 - len(buf))
        if not chunk:
            break
        buf += chunk
    print(f"round {round_no}: recv {buf!r}, reply ok")
    conn.sendall(b"ok")
    conn.close()
srv.close()
```

**步骤 2：客户端 `nagle_client.py`**。先不设 `TCP_NODELAY`（默认 Nagle 开启）跑一次，再设 `TCP_NODELAY` 跑一次，比较耗时：

```python
import socket
import time


def rpc(use_nodelay: bool) -> float:
    s = socket.create_connection(("127.0.0.1", 9100))
    if use_nodelay:
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    msg = b"ping"
    t0 = time.perf_counter()
    s.sendall(msg)       # 第 1 块：立即发出，等待 ACK
    s.sendall(msg)       # 第 2 块：Nagle 开启时可能被攒住，等第 1 块 ACK
    s.recv(2)            # 等待服务端回 "ok"
    dt = (time.perf_counter() - t0) * 1000
    s.close()
    return dt


if __name__ == "__main__":
    print(f"Nagle ON  (默认): {rpc(False):7.2f} ms")
    print(f"Nagle OFF (NODELAY): {rpc(True):7.2f} ms")
```

**步骤 3：运行**：

```bash
# 终端 A
python delay_server.py
# 终端 B
python nagle_client.py
```

**预期输出（典型 Linux 环境，数值随机器波动）**：

```text
# 服务端
delay_server ready on 127.0.0.1:9100
round 1: recv b'pingping', reply ok
round 2: recv b'pingping', reply ok

# 客户端
Nagle ON  (默认):   40.31 ms
Nagle OFF (NODELAY):  0.19 ms
```

若你的环境里第一次没有到 40 ms，先检查是否连的是回环且内核有快速确认优化；可改在同网段两台 Linux 虚机上重跑，或在客户端把两次 `sendall` 之间加一点间隔/换更小包观察。重点不是凑出 40.31 ms，而是理解：**关闭 Nagle 后，两次小写不再互等，延迟从「等 ACK 的定时器」变成「立即发送」**。

**验收标准**：

1. 能说清服务端为何要收满 8 字节才回包，以及这个条件如何触发 Nagle 与延迟确认的互等。
2. 关闭 `TCP_NODELAY` 与开启后各跑 5 次，给出两组中位数；开启后延迟显著下降（通常降到 1 ms 以内）。
3. 能指出至少一种替代方案：把两次 `sendall` 合并为一次 `sendall(b"pingping")`，或服务端/客户端使用 `writev`/`sendmsg` 聚包。
4. 记录你机器的内核版本（`uname -a`）与运行环境，解释为什么不同系统/内核的数值可能不同。

**可选扩展**：用 `tcpdump -i lo -nn -S 'tcp port 9100'` 抓两次实验，对比第二个 `ping` 是立即发出（`PSH`）还是等 ACK 后才发出；再用 `tc netem` 加 20 ms 延迟，观察 Nagle 的代价如何随 RTT 放大。进一步可以读 Linux `tcp_nagle_test()` 源码，确认 Nagle 的条件。

## 本章小结

- 滑动窗口让「连续发送、填满管道」成为可能；`k` 位序号下 GBN 发送窗口最多 `2^k - 1`，SR 收发窗口之和最多 `2^k`；现代 TCP 用累积确认 + 乱序缓存 + SACK 精准补洞。
- `rwnd` 保护接收端、`cwnd` 保护网络；Nagle 与 Delayed ACK 的耦合会造成 40 ms 级毛刺，低延迟 RPC 要设 `TCP_NODELAY`。
- RTO 由 EWMA 的 `SRTT + 4*RTTVAR` 决定，重传过的样本按 Karn 算法丢弃并指数退避；RTO 不是越小越好。
- 拥塞控制三代：Reno（AIMD 锯齿、丢包腰斩）→ CUBIC（时间三次函数、Linux 默认）→ BBR（估瓶颈带宽与最小 RTT、不靠丢包信号）。高 BDP 链路的瓶颈由 Mathis 公式的 `1/sqrt(p)` 决定。
- 排查路径：`ss -ti` 看 `cwnd/rtt/retrans/rwnd_limited` → `tc -s qdisc` 看队列 → `tcpdump` 看重传/零窗口 → 应用层修复或有基线地下调参。

下一章第 7 章进入应用层：**DNS 递归/迭代与 CDN、HTTP/1.1 → HTTP/2 → HTTP/3 的队头阻塞之战**，以及 WebSocket/gRPC 选型。

## 动手练习与思考题

1. **SR 窗口混淆反例手算**：设帧序号宽度 `k = 3`（可用序号 `0..7`），若违反规则强行把 SR 的发送与接收窗口设为 `Ws = Wr = 5`，请构造一个完整的时间轴场景，证明接收方会把**重传的旧帧 `0`** 误判为**新一轮的新帧 `0`**。

<details>
<summary>参考答案与解题思路</summary>

1. 初始发送窗口 `[0, 1, 2, 3, 4]`，接收窗口 `[0, 1, 2, 3, 4]`。
2. 发送端一口气发出 `0, 1, 2, 3, 4`，**全部顺利抵达接收方**。接收方按序向上层交付了这 5 帧，并将接收窗口右移 5 位到 **`[5, 6, 7, 0, 1]`**。
3. 不幸的是，接收方回送的这 5 个 ACK **全部在网络中丢失**。
4. 发送端超时，认为 `0` 丢了，重新发送**旧帧 `0`**。
5. 接收方检查当前窗口 `[5, 6, 7, 0, 1]`——**序号 `0` 赫然在合法窗口内**。接收方无法分辨新旧，直接把旧帧 `0` 当作新数据收下缓存，造成数据静默损坏。

规范要求 $W_s + W_r \le 8$（即对称时 $W_s = W_r \le 4$），这样接收方新窗口 `[4, 5, 6, 7]` 与旧窗口 `[0, 1, 2, 3]` 永不交叠。注意这是「序号空间太小」的玩具反例；真实 TCP 有 32 位序号，但同样的混淆逻辑在极端高速链路与窗口过大时仍需要 PAWS/Timestamps 保护。

</details>

2. **RTO 对突发丢包的响应**：在本文的 Jacobson/Karels 表格中，如果第 4 步之后网络彻底变稳、连来 10 个 `100 ms` 样本，为什么 `RTO` 不会立刻掉回 `216 ms`？若某次 `R = 100 ms` 的报文超出了当时 RTO 触发了重传，此时该如何处理 RTT 样本与 RTO？

<details>
<summary>参考答案与解题思路</summary>

因为 `RTTVAR` 的衰减因子是 `1 - beta = 0.75`（每样本保留 75% 历史偏差），`SRTT` 的衰减因子是 `1 - alpha = 0.875`。单次 `220 ms` 尖峰把 `RTTVAR` 拉高到 `51.80 ms` 后，需要经过约 5~8 个正常样本才能逐步指数衰减下来，这正是一种有益的**滞后阻尼保护**（防止偶尔一次恢复假象导致马上又误超时）。

若某报文触发了超时重传，遵循 **Karn 算法**：

1. **丢弃**本次重传确认的 RTT 样本，不更新 `SRTT/RTTVAR`（避免重传二义性污染估计）。
2. 直接执行指数退避 `RTO <- 2 * RTO`（通常封顶 64~120 秒），直到某次未重传的干净包成功确认后再恢复正常估算。

如果启用了 TCP Timestamps，可以用时间戳精确匹配 ACK 对应的发送时刻，此时可放宽 Karn 的限制，但仍建议在重传风暴期间谨慎采样。

</details>

3. **长肥网络里 CUBIC 与 Reno 恢复时间对比**：设链路 BDP = 100 MSS，丢包时窗口 `W_max = 100 MSS`，RTT 为 200 ms。请计算 Reno（从 50 每次 +1）恢复到 100 MSS 需要多长时间？而 CUBIC（到 `t = K`）仅需多长时间？如果是 **BDP = 10,000 MSS** 的万兆跨洲专线呢？

<details>
<summary>参考答案与解题思路</summary>

在 $W_{\max} = 100\text{ MSS}$ 时：

- **Reno**：需增加 50 MSS，每 0.2 s（1 RTT）加 1，耗时 $50 \times 0.2 = 10.0\text{ s}$。
- **CUBIC**：$K = \sqrt[3]{100 \times 0.3 / 0.4} \approx 4.22\text{ s}$（快一倍多）。

当扩大到 $W_{\max} = 10{,}000\text{ MSS}$（万兆跨洋尺度）时：

- **Reno**：需增加 5,000 MSS，耗时 $5000 \times 0.2 = 1{,}000\text{ s}$（超过 16 分钟才能恢复满速；期间只要再随机掉 1 个包就前功尽弃）。
- **CUBIC**：$K = \sqrt[3]{10000 \times 0.3 / 0.4} = \sqrt[3]{7500} \approx 19.57\text{ s}$，只花了 Reno 的约 1/51。

这就是 CUBIC 立方根增长（$O(W^{1/3})$）相对 Reno 线性扩展（$O(W)$）的优势。实际恢复还要考虑丢包模式、RTT 变化与 ACK 压缩，但数量级结论成立。

</details>

4. **BBR 为什么需要每 10 秒进一次 `ProbeRTT`？** 如果一直待在 `ProbeBW` 不降窗行不行？

<details>
<summary>参考答案与解题思路</summary>

不行。因为 `RTprop`（真实物理传播最小 RTT）会被路径上**长期存在的排队延迟**掩盖。例如多条流同时稳态运行在一条共享链路上，或者路由路径突发切到了更近的光纤上，此时如果不主动把在途数据排空一次，所有流量测到的 `min_RTT` 里都混杂着彼此塞出来的固定排队耗时（**持续队列漂移**），会导致 BBR 误算 BDP、队列越积越胖，最终退化成高延迟 bufferbloat。

定期进一次极短的 `ProbeRTT`（压到 4 包维持约 200 ms）让路由器队列排干，才能重新锚定真实物理 `RTprop`；同时它也是 BBR 探测「路径 RTT 是否真的变小」的手段。代价是这 200 ms 内吞吐会短暂下降，所以不能太频繁。

</details>
