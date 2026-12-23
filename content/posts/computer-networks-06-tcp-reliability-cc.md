---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 6
series_title: 计算机网络
tags: [TCP拥塞控制, 滑动窗口, CUBIC, BBR]
title: 计算机网络 06 · TCP 可靠传输、流量控制与拥塞控制
summary: 推导 GBN/SR 窗口上限与 Jacobson/Karels RTO 公式，绘出滑动窗口与 Reno/CUBIC 曲线，量化长肥网络痛点并剖析 Google BBR 模型与 Python 仿真。
---

## 本章目标与前置知识

第 5 章把 TCP 连接顺利带进了 `ESTABLISHED` 状态。但真正的考验才刚刚开始：链路可能丢包、乱序、变慢，接收端应用可能来不及读取，中间路由器缓冲区也可能瞬间被塞爆。TCP 同时运行着三套紧密耦合的反馈控制环：**可靠传输（ARQ/SACK/RTO）**、**流量控制（`rwnd`）**与**拥塞控制（`cwnd`）**。读完本章后你应当能够：

- 证明回退 N 帧（GBN）与选择重传（SR）在 $k$ 位序号空间下的最大窗口上限，读懂 **SACK** 如何避免无谓重传。
- 辨析**流量控制**与**拥塞控制**的边界，解释零窗口探测（Persist Timer）以及 **Nagle + 延迟确认**联用导致的 40 ms 卡顿。
- 用 **Jacobson/Karels EWMA 算法**逐样本手算 `SRTT`、`RTTVAR` 与 `RTO`，理解 **Karn 算法**解决的重传二义性。
- 完整绘制 **TCP Reno AIMD 锯齿曲线**（慢启动、拥塞避免、快重传/快恢复 vs 超时），用 **Mathis 吞吐公式**量化 Reno 在高 BDP 链路上的崩塌。
- 掌握 **TCP CUBIC** 三次函数方程与 **Google BBR** 基于 Kleinrock 最优点的四状态控制思想。

**前置知识**：第 1 章 BDP 概念与第 5 章 TCP 字节流 `Seq`/`Ack`、`Window Size` 字段。

## 滑动窗口：停等、GBN、SR 与 SACK

第 1 章已经算出停等协议（一次只发 1 包）在跨洋光纤上的利用率只有惨不忍睹的 $0.0012\%$。要把管道填满，必须允许连续发出多个未确认分组——即**滑动窗口（Sliding Window）**协议。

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

### GBN 与 SR 的窗口上限严格证明

当分组序号只有 $k$ 比特（可用序号共 $2^k$ 个，循环回绕）时，发送窗口 $W_s$ 与接收窗口 $W_r$ 必须满足严格不等式，否则接收方无法区分“重传旧帧”与“新发回绕帧”：

- **回退 N 帧（GBN，$W_r = 1$）**：必须满足 **$W_s \le 2^k - 1$**。反例（$k=2$, 序号 `0,1,2,3`）：若允许 $W_s = 4$，发送端发出 `0,1,2,3` 并全被接收方收下（接收方窗口顺移回期望 `0`），但 4 个 ACK 全丢！发送端超时重发 `0`，接收方会误以为这是**新一轮的 `0`** 而重复交付。
- **选择重传（SR，$W_s = W_r$）**：必须满足 **$W_s + W_r \le 2^k \implies W_s \le 2^{k-1}$**。反例（$k=2$, 若强取 $W_s = W_r = 3$）：发送端发 `0,1,2` 全到达，接收方滑窗至期待 `3,0,1`；若 ACK 全丢，发送端重传 `0`，由于 `0` 刚好落入接收方新窗口 `[3,0,1]` 中，依然发生新旧混淆！

现代 TCP 是**混合体**：它用累积确认和乱序缓存兼取两者之长，并在握手时通过 **SACK（Selective Acknowledgment）选项**把最多 4 个已收到的不连续字节区间 `[left_edge, right_edge)` 带回发送端（图 6-1 下半），一次丢多个包也能精准补洞，避免盲目回退重传。

## 流量控制、零窗口探测与 Nagle/Delayed ACK 卡顿

**流量控制（Flow Control）**的目标是“**别把接收端撑死**”：接收方在每个 ACK 首部的 `Window` 字段里实时通告自己接收缓冲区的剩余字节数 `rwnd`。

- **零窗口死锁与持续计时器（Persist Timer）**：如果接收端应用卡顿，缓冲区彻底占满，它会回送 `rwnd = 0`，发送端暂停发送。之后应用消费了数据，接收端发出的窗口更新通知 `rwnd = 4096` 却**不幸在半路丢了**（注意纯 ACK 不会被重传！），双方将陷入永久互相等待的死锁！TCP 用**持续计时器**打破僵局：一旦进入零窗口，发送端每隔指数退避间隔主动发送 **1 字节的零窗口探测报文（ZWP）**，逼迫接收端回复最新 `rwnd`。
- **Nagle 算法与延迟确认（Delayed ACK）的致命耦合**：
  - **Nagle 算法**为了消灭小包（如 SSH 单字节敲键），规定“只要还有未确认数据在途，就把后续小于 MSS 的小数据攒起来，等收到 ACK 或攒满 MSS 再发”。
  - **Delayed ACK** 为了提高效率，规定“收到数据后先不急着单独回纯 ACK，憋 `40 ms`（Linux 默认）看有没有回程业务数据可以捎带确认”。
  - 两者相遇时，如果应用连续执行小块 `write() + write() + read()`：**第 1 块发出 → 服务端憋 40 ms 不回 ACK → 客户端因 Nagle 等不到 ACK 不敢发第 2 块 → 吞吐暴跌并产生周期性 40 ms（Windows 上曾达 200 ms）毛刺！** 这正是绝大多数低延迟 RPC/Redis/HTTP 服务默认设置 **`TCP_NODELAY = 1`** 关闭 Nagle 的原因。

## RTT 估算：Jacobson/Karels EWMA 与 RTO 推导

重传超时时间 **RTO（Retransmission Timeout）**是 TCP 的命门：设得太小，包还没丢只是抖了一下就触发**伪重传**浪费带宽；设得太大，真丢包时连接白白僵死数秒。

首先要注意 **Karn 算法**的洞察：如果某次数据包经历了超时重传，后来终于收到了它的 `ACK`，**我们根本不知道这个 ACK 是针对“原始包”还是“重传包”的！**（重传二义性）。因此 Karn 规定：**绝不采样发生过重传的报文来估算 RTT**（除非开启 TCP Timestamps 选项精确携带发送时间），并且每次连续超时都将当前 RTO 指数翻倍（`RTO ← 2 × RTO`）。

对于干净的 RTT 样本 $R$，RFC 6298 采用 **Jacobson/Karels 指数加权移动平均（EWMA）**，同时追踪**平滑均值 `SRTT`** 与**偏差估计 `RTTVAR`**（标准参数 $\alpha = 1/8 = 0.125,\; \beta = 1/4 = 0.25$）：

- **首次收到样本 $R_1$**：
  $$
  \text{SRTT} = R_1, \qquad \text{RTTVAR} = \frac{R_1}{2}
  $$
- **后续每个样本 $R_k$**：
  $$
  \begin{aligned}
  \text{RTTVAR} &\leftarrow (1 - \beta)\,\text{RTTVAR} + \beta\,|\text{SRTT} - R_k| \\
  \text{SRTT} &\leftarrow (1 - \alpha)\,\text{SRTT} + \alpha\,R_k \\
  \text{RTO} &= \max\!\bigl(\text{RTO}_{\min},\; \text{SRTT} + \max(G,\; 4\,\text{RTTVAR})\bigr)
  \end{aligned}
  $$

其中 $G$ 是时钟粒度（如 1 ms），RFC 6298 推荐下限 $\text{RTO}_{\min} = 1\text{ s}$（Linux 内核激进取 `200 ms` 以缩短局域网/网页丢包感知）。**注意更新顺序：先用旧 `SRTT` 算偏差 `RTTVAR`，再更新 `SRTT`！**

下表按 Linux $\text{RTO}_{\min} = 200\text{ ms}, G = 1\text{ ms}$ 手算 6 次连续样本（含第 4 次突发尖峰 `220 ms`）：

| 步 | 样本 $R_k$ | 偏差 $|\text{SRTT}_{\text{old}} - R_k|$ | 更新后 `RTTVAR` | 更新后 `SRTT` | 最终 `RTO` |
| --- | --- | --- | --- | --- | --- |
| 1 | `100 ms` | —（初值） | `50.00 ms` | `100.00 ms` | `300.00 ms` |
| 2 | `102 ms` | `2.00 ms` | `38.00 ms` | `100.25 ms` | `252.25 ms` |
| 3 | `98 ms` | `2.25 ms` | `29.06 ms` | `99.97 ms` | `216.22 ms` |
| 4 | **`220 ms`** | **`120.03 ms`** | **`51.80 ms`** | `114.97 ms` | **`322.19 ms`** |
| 5 | `105 ms` | `9.97 ms` | `41.35 ms` | `113.73 ms` | `279.11 ms` |
| 6 | `101 ms` | `12.73 ms` | `34.19 ms` | `112.14 ms` | `248.90 ms` |

清晰看到这个设计的精妙之处：面对突发尖峰 `220 ms`，`SRTT` 只温和抬头 `15 ms`，但 **`4 × RTTVAR` 迅速把 `RTO` 撑大超过 `106 ms`**，瞬间防止波动触发假超时，随后又平稳回落！

## 拥塞控制：AIMD、Reno、CUBIC 与 BBR

**拥塞控制（Congestion Control）**的目标是“**别把网络中间路由器撑爆**”。它由发送端维护一个虚拟变量 **`cwnd`（拥塞窗口）**，真正允许发出的未确认数据上限是 `min(cwnd, rwnd)`。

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

经典 Reno 奉行 **AIMD（加性增、乘性减）**。为了真正看懂它为何能实现**多流公平**，可以把两条共享瓶颈链路容量 $C$ 的 TCP 流量吞吐率画成平面坐标 $(x_1, x_2)$：

- **效率线**：直线 $x_1 + x_2 = C$。所有落在这条线上的点都把链路吃满 100%，下方表示欠利用，上方表示超载丢包。
- **公平线**：过原点的 45° 对角线 $x_1 = x_2$。
- **加性增（AI）**：在未触碰效率线前，两流每 RTT 各加固定增量，轨迹沿 **45° 平行斜线**往右上推进——注意它并不改变 $|x_1 - x_2|$，但相对比例差距被拉近。
- **乘性减（MD）**：一旦撞过效率线发生丢包，两流同时乘以 $0.5$，轨迹沿**指向原点 $(0,0)$ 的射线**直线后退——这一步让两者之差 $|x_1 - x_2|$ 精准砍半！

经过几轮“沿 45° 推 → 沿原点射退”，无论最初流 1 占了 95%、流 2 只占 5%，轨迹都会螺旋收敛到效率线与公平线的交点 $(C/2, C/2)$！反观 **AIAD（加性增、加性减）**只是在同一条平行线上来回震荡，永远走不到公平线；**MIMD（乘性增、乘性减）**也只在过原点射线上来回伸缩，无法纠偏初始不公。这正是 AIMD 统治互联网三十多年的数学根基。

Reno 具体划分为四个状态阶段：

1. **慢启动（Slow Start）**：初始 `cwnd`（现代 Linux RFC 6928 为 10 MSS），每收到 1 个有效 ACK 就 `cwnd += 1 MSS`，等效于**每过 1 RTT 翻倍（指数增长）**。
2. **拥塞避免（Congestion Avoidance）**：一旦 `cwnd >= ssthresh`，改为每收到 1 个 ACK 只加 `1/cwnd`，等效于**每 RTT 仅线性 +1 MSS**。
3. **快重传与快恢复（3 个重复 ACK = 连续 4 个同 Ack 号）**：说明后续包仍在顺利抵达，只是中间掉了一小洞（轻度拥塞）！无需傻等 RTO 超时，立刻重传缺失段，并设 `ssthresh = cwnd / 2`、`cwnd = ssthresh`（实现期间临时膨胀 `ssthresh + 3 MSS` 放行后续包），维持管道流动。现代 Linux 还采用 **PRR（Proportional Rate Reduction，RFC 6937）**在快恢复期间平滑发包，避免突发清空或断流。
4. **超时重传（RTO 到期）**：连后续包都没回音（严重拥塞），狠心设 `ssthresh = cwnd / 2`，**`cwnd` 骤降回 `1 MSS`**，重新慢启动。

另外，现代网络设备正在推广 **ECN（显式拥塞通知，RFC 3168）**以进一步减少真实丢包：支持 ECN 的路由器在队列开始堆积但**还没满溢**时，并不直接丢弃分组，而是把 IP 头里的 ECN 两位改为 `11`（CE, Congestion Experienced）；接收端收到后在回送的 TCP ACK 头里置位 **`ECE`（第 5 章图 5-1 的 E 标志）**通知发送端，发送端随即像收到 3 个重复 ACK 一样主动降窗并置位 **`CWR`（C 标志）**确认已降速，全程**零丢包、零重传**完成拥塞退避！

Mathis 等人推导出稳态下 Reno 面对随机丢包率 $p$ 的经典吞吐上限公式：

$$
\text{Throughput}_{\text{Reno}} \approx \frac{1.22 \cdot \text{MSS}}{\text{RTT} \cdot \sqrt{p}}
$$

代入 $\text{MSS} = 1460\text{ B}$、跨洋 $\text{RTT} = 100\text{ ms}$ 算一笔账：哪怕丢包率只有微小的 $p = 10^{-4}$（万分之一），Reno 单连接也**永远跑不过 $14.25\text{ Mbps}$**！如果丢包率到 $1\%$，更是跌到可怜的 **$1.42\text{ Mbps}$**——这正是 Reno 在高 BDP 长肥网络中彻底失效的铁证。

### TCP CUBIC（Linux 默认）

CUBIC 用**距上次丢包经历的绝对时间 $t$**（而非 RTT 轮次！）来刻画窗口曲线，摆脱了 Reno 对小 RTT 流量的极端偏袒：

$$
W(t) = C(t - K)^3 + W_{\max}, \qquad K = \sqrt[3]{\frac{W_{\max}(1 - \beta_{\text{cubic}})}{C}}
$$

其中 Linux 标准参数为 $\beta_{\text{cubic}} = 0.7$（丢包时只退 30% 而非 Reno 的狠砍 50%！）、$C = 0.4$，$W_{\max}$ 是上次丢包前的窗口值。如图 6-2 虚线所示：
- **凹区间（$t < K$）**：从 $0.7 W_{\max}$ 快速抬头逼近上次高点 $W_{\max}$；
- **平台期（$t \approx K$）**：斜率趋于 0，克制地试探链路稳态容量；
- **凸区间（$t > K$）**：一旦确定仍未丢包，斜率重新陡升，快速探索新的更高带宽！

代入 $W_{\max} = 100\text{ MSS}$ 算得 $K = \sqrt[3]{100 \times 0.3 / 0.4} \approx 4.22\text{ s}$：在 $t=0, 1, 2, 3, 4.22, 6\text{ s}$ 时，窗口依次为 `70.00, 86.68, 95.64, 99.28, 100.00, 102.27 MSS`。

### Google BBR：告别“填满缓冲才知拥塞”

Reno 与 CUBIC 都属于**基于丢包的拥塞控制**：它们必须不断往链路里灌水，**直到把沿途路由器缓冲区塞爆（Bufferbloat，导致 RTT 暴涨几十甚至数百毫秒！）触发丢包后才肯刹车**。

Google 2016 年提出的 **BBR（Bottleneck Bandwidth and RTT）**回到第一性原理——**Kleinrock 最优点**：最佳工作点恰在**“在途数据量 = 瓶颈带宽 × 最小传播往返时延（$\text{BDP} = \text{BtlBw} \times \text{RTprop}$）”**处！此时吞吐量已达物理极限 100%，而排队延迟接近 0！BBR 通过持续测量最大交付速率 `BtlBw` 与最小 `RTprop`，在四个状态间循环：

1. **Startup**：以增益 `2/ln(2) ≈ 2.89` 指数探明瓶颈带宽；
2. **Drain**：短暂减速排空 Startup 阶段多灌进路由器的排队积压；
3. **ProbeBW（稳态占 98% 时间）**：按 8 拍 `pacing_gain = [1.25, 0.75, 1, 1, 1, 1, 1, 1]` 周期轻微探测更高带宽并立即释放多余队列；
4. **ProbeRTT**：每 10 秒左右短暂把 `cwnd` 压至 4 包持续 200 ms，重新精准采样真实无排队的最小 `RTprop`。

在浅缓冲、有随机无线丢包（如 4G/5G/跨洲公网）场景下，BBR 常常能将有效吞吐量拉升数倍至数十倍并大幅削平 P99 延迟。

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


def simulate_reno_vs_cubic(max_rtts: int = 20) -> None:
    """对比同一丢包事件下 Reno 与 CUBIC（按 RTT=0.2s 采样）的窗口恢复轨迹。"""
    # 假设丢包前均为 W_max=100 MSS，Reno 减半至 50，CUBIC 退至 70
    w_max, beta_cubic, c_cubic = 100.0, 0.7, 0.4
    k = ((w_max * (1.0 - beta_cubic)) / c_cubic) ** (1.0 / 3.0)
    reno = 50.0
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

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 局域网 RPC 接口 P99 突然出现精确整齐的 `40 ms` 台阶延迟 | 发送端开启 Nagle（默认）与接收端 Delayed ACK（Linux 40 ms）叠加产生死锁等待 | 客户端和服务端 Socket 显式设置 `TCP_NODELAY = 1`，或合并小 `write` 为 `writev` 一次发送 |
| 跨国文件下载速度只有 5 Mbps，但带宽有 1 Gbps，抓包看到偶发 0.1% 丢包 | 传统基于丢包的 Reno/CUBIC 把随机物理误码当成拥塞频繁减半窗口 | 在发送端启用 **BBR**（`net.ipv4.tcp_congestion_control=bbr`）并确认开启 SACK 与足够缓冲 |
| 用 `ss -ti` 看到 `cwnd` 飙到了 500，但吞吐依然卡在低位 | 发送窗口同时受 **`rwnd`** 限制（接收端应用消费慢或缓冲区上限小），或触及 `pacing_rate` | 检查抓包中对端通告的 `Win` 值（警惕 `ZeroWindow`）以及本机发送缓冲 `tcp_wmem` |
| 误以为 BBR 在所有场景下都绝对碾压 CUBIC | 在极小缓冲的机房内网或与 CUBIC 混跑时，早期 BBRv1 激进探测可能加剧浅缓冲丢包并抢占 CUBIC 公平份额 | 数据中心低 RTT 内网优先保持 CUBIC / DCTCP（ECN）；跨公网高丢包长链路优先评估 BBRv2/v3 |

## 本章小结

- 滑动窗口让管道化填满 BDP 成为可能；$k$ 位序号下 GBN 上限 $2^k-1$、SR 上限 $2^{k-1}$，现代 TCP 用 **SACK** 精准补洞避免整窗重传。
- **流量控制（`rwnd`）保护接收端，拥塞控制（`cwnd`）保护路由器**；Jacobson/Karels EWMA 通过 `SRTT + 4*RTTVAR` 让 `RTO` 灵敏抗尖峰又避免伪重传。
- 拥塞控制经历了三代跃迁：**Reno（线性恢复、丢包崩塌）→ CUBIC（时间三次函数、丢包后快速回高原）→ BBR（脱离丢包信号、直奔 Kleinrock 最优 BDP 点）**。

至此传输层已彻底打通。下一章第 7 章我们将迈向用户直接感知的**应用层核心**：DNS 递归/迭代与 CDN 调度、HTTP/1.1 到 HTTP/2 的分帧与 HPACK 压缩、以及彻底摆脱 TCP 队头阻塞的 **QUIC 与 HTTP/3**。

## 动手练习与思考题

1. **SR 窗口混淆反例手算**：设帧序号宽度 $k = 3$（可用序号 `0..7`），若违反规则强行把 SR 的发送与接收窗口设为 $W_s = W_r = 5$，请构造一个完整的时间轴场景，证明接收方会把**重传的旧帧 `0`** 误判为**新一轮的新帧 `0`**。

<details>
<summary>参考答案与解题思路</summary>

1. 初始发送窗口 `[0, 1, 2, 3, 4]`，接收窗口 `[0, 1, 2, 3, 4]`。
2. 发送端一口气发出 `0, 1, 2, 3, 4`，**全部顺利抵达接收方**。接收方按序向上层交付了这 5 帧，并将接收窗口右移 5 位到 **`[5, 6, 7, 0, 1]`**！
3. 不幸的是，接收方回送的这 5 个 ACK **全部在网络中丢失**。
4. 发送端超时，认为 `0` 丢了，重新发送**旧帧 `0`**。
5. 接收方检查自己的当前窗口 `[5, 6, 7, 0, 1]`——**序号 `0` 赫然在合法窗口内！** 接收方无法分辨新旧，直接把旧帧 `0` 当作新数据收下缓存，造成数据静默损坏！唯有 $W_s + W_r \le 8$（即 $W_s = W_r \le 4$）才能保证接收方新窗口 `[4, 5, 6, 7]` 与旧窗口 `[0, 1, 2, 3]` 永不交叠。

</details>

2. **RTO 对突发丢包的响应**：在本文的 Jacobson/Karels 表格中，如果第 4 步之后网络彻底变稳、连来 10 个 `100 ms` 样本，为什么 `RTO` 不会立刻掉回 `216 ms`？若某次 `R=100` 报文超出了当时 RTO 触发了重传，此时该如何处理 RTT 样本与 RTO？

<details>
<summary>参考答案与解题思路</summary>

因为 `RTTVAR` 的衰减因子是 $1 - \beta = 0.75$（每样本保留 75% 历史偏差），`SRTT` 的衰减因子是 $1 - \alpha = 0.875$。单次 `220 ms` 尖峰把 `RTTVAR` 拉高到 `51.80 ms` 后，需要经过约 5~8 个正常样本才能逐步指数衰减下来，这正是一种有益的**滞后阻尼保护**（防止偶尔一次恢复假象导致马上又误超时）。

若某报文触发了超时重传，遵循 **Karn 算法**：(1) **丢弃**本次重传确认的 RTT 样本，不更新 `SRTT/RTTVAR`（避免重传二义性污染估计）；(2) 直接执行 **指数退避 `RTO ← 2 × RTO`**（通常封顶 64~120 s），直到某次未重传的干净包成功确认后再恢复正常估算。

</details>

3. **长肥网络里 CUBIC 与 Reno 恢复时间对比**：参考第 6 章的例子，设链路 `BDP = 100 MSS`，丢包时 $W_{\max} = 100$，RTT 为 `200 ms`。请计算 Reno（从 50 每次 +1）恢复到 `100 MSS` 需要多长时间？而 CUBIC（`t = K`）仅需多长时间？如果是 **BDP = 10,000 MSS** 的万兆跨洲专线呢？

<details>
<summary>参考答案与解题思路</summary>

在 $W_{\max} = 100\text{ MSS}$ 时：
- **Reno**：需增加 `50 MSS`，每 `0.2 s`（1 RTT）加 1，耗时 $50 \times 0.2 = \mathbf{10.0\text{ s}}$。
- **CUBIC**：$K = \sqrt[3]{100 \times 0.3 / 0.4} \approx \mathbf{4.22\text{ s}}$（快一倍多）。

当扩大 100 倍到 **$W_{\max} = 10{,}000\text{ MSS}$**（千兆/万兆跨洋尺度）时，差距变成天壤之别：
- **Reno**：需增加 `5,000 MSS`，耗时 $5000 \times 0.2 = \mathbf{1{,}000\text{ s}}$（超过 **16 分钟**才能恢复满速！期间只要再随机掉 1 个包就前功尽弃！）。
- **CUBIC**：$K = \sqrt[3]{10000 \times 0.3 / 0.4} = \sqrt[3]{7500} \approx \mathbf{19.57\text{ s}}$！只花了 Reno 的 **1/51**！这就是为什么 CUBIC 是立方根增长（$O(W^{1/3})$），远优于 Reno 的线性扩展（$O(W)$）。

</details>

4. **BBR 为什么需要每 10 秒进一次 `ProbeRTT`？** 如果一直待在 `ProbeBW` 不降窗行不行？

<details>
<summary>参考答案与解题思路</summary>

不行！因为 `RTprop`（真实物理传播最小 RTT）会被路径上**长期存在的排队延迟**掩盖。例如多条流同时稳态运行在一条共享链路上，或者路由路径突发切到了更近的光纤上，此时如果不主动把在途数据排空一次，所有流量测到的 `min_RTT` 里都混杂着彼此塞出来的固定排队耗时（这叫**持续队列漂移**），会导致 BBR 误算 BDP 越积越胖，最终退化成高延迟 Bufferbloat。定期进一次极短的 `ProbeRTT`（压至 4 包维持 200 ms）让路由器队列彻底排干，才能锚定真实物理 `RTprop`。

</details>
