---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 1
series_title: 计算机网络
tags: [计算机网络, TCP/IP, 封装与时延, 带宽时延积]
title: 计算机网络 01 · 网络分层、封装解封装与时延带宽数学
summary: 从电路交换与分组交换的定量对比出发，剖析 OSI/TCP-IP 分层封装开销、四大时延公式、带宽时延积 BDP 与端到端吞吐瓶颈。
---

## 本章目标与前置知识

本系列是面向工程实现与本质推导的《计算机网络》深度教程，共 8 章，从物理层比特信号一路推进到 TLS 1.3 加密握手与生产级抓包排障。作为全系列开篇，读完本章后你应当能够：

- 用二项分布和流水线时延公式，定量解释**为什么现代互联网选择了分组交换而非电路交换**。
- 准确画出 OSI 七层与 TCP/IP 五层对照关系，追踪报文经交换机、路由器与端系统时的**封装与解封装**过程，并计算真实线速开销率。
- 熟练运用四大时延公式（处理、排队、传输、传播）和流量强度 $I$ 分析节点时延曲线，理解为何链路利用率一旦接近 100% 延迟会急剧恶化。
- 计算**带宽时延积（BDP）**、停等协议信道利用率与端到端瓶颈吞吐量，建立对“高带宽不等于低延迟”的定量直觉。
- 串起“浏览器输入 URL 回车到渲染出第一帧”的全景网络路径，并明确每一环节在后续章节中的位置。

**前置知识**：高中概率（二项分布、排列组合）、基础比特与字节换算（注意网络速率中 $1\text{ Mbps} = 10^6\text{ bps}$，而内存/文件常见 $1\text{ MiB} = 2^{20}\text{ B}$）以及能够阅读基础 Python 3 代码。

## 电路交换 vs 分组交换：为什么互联网长这样？

假设我们要把北京、上海、深圳成百上千台主机连起来通信。历史上出现过两条截然不同的架构路线：**电路交换（Circuit Switching）**和**分组交换（Packet Switching）**。要理解现代互联网为何押注后者，光说“按需复用更灵活”远远不够，我们必须直接算两笔账。

### 统计复用与二项分布定量对比

在电路交换（典型如传统电话网）中，通信前必须在源和目的之间预留一条端到端独占资源——可以通过频分复用（FDM）或时分复用（TDM）切片。一旦这条链路被占满，新连接会被直接拒绝，即便通话双方此刻都在沉默。

假设一条主干链路总容量 $C = 1\text{ Mbps}$，每个用户在活跃发送数据时的峰值速率均为 $r = 100\text{ kbps}$，但每个用户在任意时刻处于活跃状态的概率只有 $p = 0.1$（典型的网页浏览、聊天等突发性业务）。

- **采用电路交换**：链路最多只能切出 $M = C / r = 10$ 条专用电路，因此最多同时服务 **10 个用户**。超过 10 人时第 11 人无法接入，即便这 10 条电路在 90% 的时间里都在空转。
- **采用分组交换**：不为任何人预留带宽，所有用户共享全部 $1\text{ Mbps}$ 容量，只有当同时活跃的用户数 $X > 10$ 时才会发生瞬间排队或拥塞。若接入 $N = 35$ 个用户且彼此独立，同时活跃用户数服从二项分布 $X \sim B(N, p)$，并发需求超过链路容量的概率为：

$$
P(X > M) = \sum_{k=M+1}^{N} \binom{N}{k} p^k (1 - p)^{N-k}
$$

将 $N = 35, M = 10, p = 0.1$ 代入计算（读者可用本章后半段的 Python 脚本复核）：

$$
P(X > 10) = \sum_{k=11}^{35} \binom{35}{k} 0.1^k \cdot 0.9^{35-k} \approx 0.00042430 \approx 0.042\%
$$

这个数字非常震撼：**同样的 $1\text{ Mbps}$ 链路，分组交换把可接入用户数提升了 3.5 倍（从 10 人提高到 35 人），却只付出了 $0.042\%$ 的瞬时拥塞概率！**如果用户数减少到 $N = 20$，拥塞概率更是骤降到 $7.09 \times 10^{-7}$；相反，如果用户变得“持续满载发送”（例如 $p = 0.2$），当 $N = 35$ 时拥塞概率会飙升到 $7.47\%$——这解释了为什么早期实时电话和专线更偏爱电路交换，而现代互联网必须辅以**拥塞控制**与 **QoS（服务质量）**来驯服突发流量。

### 分组交换的流水线效应与分片开销

分组交换不仅赢在统计复用，还赢在**存储转发（Store-and-Forward）**下的管道化流水线。设源主机要把一份大小为 $M_b = 7.5\text{ Mb}$（即 $937{,}500\text{ B}$）的大报文经由 2 台路由器、共 $h = 3$ 条速率均为 $R = 1.5\text{ Mbps}$ 的链路传到目的主机（暂忽略传播与处理时延）：

1. **如果不分片（整包报文交换）**：每台路由器必须收齐全部 $7.5\text{ Mb}$ 后才能转发，单跳发送耗时 $7.5\text{ Mb} / 1.5\text{ Mbps} = 5\text{ s}$，三跳串行总耗时：

$$
T_{\text{unseg}} = h \cdot \frac{M_b}{R} = 3 \times 5 = 15\text{ s}
$$

2. **理想分片（不计协议头）**：若将报文切成 $K = 5000$ 个各 $L = 1500\text{ bit}$ 的小分组，每个分组在单条链路上的发送时延仅为 $t_p = L / R = 1\text{ ms}$。当第 1 个分组在 $t = 1\text{ ms}$ 到达路由器 R1 时，R1 立即开始往第 2 条链路转发，同时源主机并行发送第 2 个分组！由此形成三级流水线：第 1 个分组在 $3\text{ ms}$ 到达终点，之后每隔 $1\text{ ms}$ 到达一个，总耗时为：

$$
T_{\text{seg}} = K \cdot \frac{L}{R} + (h - 1) \cdot \frac{L}{R} = 5.000 + 0.002 = 5.002\text{ s}
$$

分片让端到端时延几乎缩短为原来的 **1/3**！

3. **计入真实协议头的分片**：实际网络中每个分组都必须背负首部（例如 IPv4 20 B + TCP 20 B = 40 B），假设单包总长上限仍为 $1500\text{ B}$，则每包净载荷 $1460\text{ B}$。$937{,}500\text{ B}$ 需切分为 $\lceil 937500 / 1460 \rceil = 643$ 个分组：前 642 个满载包（含头 $1500\text{ B} = 12000\text{ bit}$，单跳耗时 $t_{\text{full}} = 8.000\text{ ms}$），最后一个尾包载荷 $937500 - 642 \times 1460 = 180\text{ B}$，含头 $220\text{ B} = 1760\text{ bit}$，单跳耗时 $t_{\text{last}} \approx 1.17333\text{ ms}$。由于 $t_{\text{last}} \le t_{\text{full}}$，尾包离开源主机后在 R1、R2 处均无需等待前一个包，总耗时为：

$$
T_{\text{hdr}} = (642 \cdot t_{\text{full}} + t_{\text{last}}) + 2 \cdot t_{\text{last}} \approx 5.13952\text{ s}
$$

多出来的约 $0.14\text{ s}$ 正是为分片寻址与可靠性付出的首部税。可见分组大小本身是一场经典权衡：**太小则首部占比高、路由器每秒处理包数（PPS）压力大；太大则流水线效率降低、单包丢包重传代价高且排队抖动大**。以太网把默认最大传输单元 MTU 选在 $1500\text{ B}$，正是兼顾这些约束的历史均衡点。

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

注意一个极关键的工程事实：**中间设备并不需要实现全部五层**。传统二层交换机只拆到 L2 帧头读取目的 MAC 地址决定转发端口；三层路由器会剥掉旧的 L2 帧头（并校验 FCS），读取 L3 的 IP 目的地址查转发表、把 TTL 减 1 并重算 IPv4 校验和，再**重新封装上对应下一跳链路的新 L2 帧头**（所以一趟跨网旅程中，源/目的 IP 通常不变，但源/目的 MAC 每经过一跳路由器就会改写一次！）。

> [!NOTE]
> 在真实的 Linux 内核发送路径中，封装并不会真的在内存里多次 `memcpy` 整份载荷。`sk_buff`（Socket Buffer）数据结构会在报文数据区前方预先留出 `headroom` 空间；从传输层下传到网络层、链路层时，只需把 `skb->data` 指针前移并写入本层首部即可，实现高效的“零拷贝式”逐层封装。

### 真实以太网的封装效率手算

理论教材常只算 `14 + 20 + 20 = 54 B` 首部，但真正跑到网线上的比特流还包含物理层前导码、帧起始定界符和帧间间隔（IFG，用于让接收方物理层恢复时钟）：

- **满载 TCP 数据包（应用载荷 $1460\text{ B}$）**：
  - L2 以太网帧字节数 $= 14\text{ (以太网头)} + 20\text{ (IPv4)} + 20\text{ (TCP)} + 1460\text{ (载荷)} + 4\text{ (FCS)} = 1518\text{ B}$，帧级有效率 $= 1460 / 1518 \approx 96.18\%$。
  - 线速（On-the-Wire）字节数 $= 7\text{ (前导码)} + 1\text{ (SFD)} + 1518 + 12\text{ (IFG)} = 1538\text{ B}$，真实线速有效率 $= 1460 / 1538 \approx 94.93\%$。如果还启用了 12 B 的 TCP Timestamps 选项或 VLAN 标签（4 B），有效率会继续略降。
- **极端小包（例如 SSH 按键只发送 $1\text{ B}$ 应用数据）**：
  - 以太网规定最小帧长 $64\text{ B}$（第 2 章详证），L2 载荷必须零填充至 $46\text{ B}$。于是线上总共发出了 $8 + 64 + 12 = 84\text{ B}$，有效率跌至 $1 / 84 \approx 1.19\%$！

这就是为什么在高性能网络编程（如游戏状态同步、高频消息队列）中，把多个小消息批量合并（Batching）往往比单纯升级网卡带宽收益更大。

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

1. **节点处理时延 $d_{\text{proc}}$**：检查首部比特错误、查找转发表确定输出端口所需的微秒级耗时。高速核心路由器用硬件 TCAM 与流水线 ASIC 可压缩到数百纳秒至数微秒。
2. **传输时延（发送时延）$d_{\text{trans}} = L / R$**：将长度为 $L$ 比特的分组全部“推上”速率为 $R\text{ bps}$ 的链路所需时间。增大网卡带宽 $R$ **只能缩短传输时延**。
3. **传播时延 $d_{\text{prop}} = d / v$**：一个比特在物理介质上传播距离 $d$ 所需时间。双绞线/光纤中电磁波速度约为 $v \approx 2 \times 10^8\text{ m/s}$（真空光速的 $2/3$）。它只由**物理距离和介质折射率**决定，无论把 100 Mbps 升级到 100 Gbps，北京到纽约的光纤传播时延都突破不了物理极限。
4. **排队时延 $d_{\text{queue}}$**：最难预测却往往是抖动（Jitter）的元凶。定义**流量强度（Traffic Intensity）**：

$$
I = \frac{L \cdot a}{R}
$$

其中 $a$ 是分组平均到达率（单位：包/秒），$L \cdot a$ 是到达比特率，$R$ 是输出链路服务率。显然必须满足 $I < 1$，否则队列会无限增长直至缓冲区溢出丢包。在理想化的 $M/M/1$ 排队模型（泊松到达、指数服务时间、单服务台、无限缓冲）下，平均排队时延具有极其漂亮的解析式：

$$
\mathbb{E}[d_{\text{queue}}] = \frac{I}{1 - I} \cdot \frac{L}{R}
$$

请留意分母 $(1 - I)$：当链路利用率从 $50\%$ 涨到 $80\%$，排队时延放大为原来的 **4 倍**（从 $1\times$ 到 $4\times$）；从 $80\%$ 再涨到 $95\%$，会暴增到 **$19\times$**；而一旦 $I \to 1$，延迟直接发散到无穷大！真实互联网流量比泊松分布更具**突发自相似性**，因此实际延迟拐点往往来得更早——这也是机房运维普遍把核心链路警戒线定在 **60%~70%** 的数学根源。

### 带宽时延积 BDP 与信道利用率

把链路想象成图 1-2 右侧的水管：每秒能流过 $R$ 比特（横截面积），信号一来一回需要 $\text{RTT} \approx 2 d_{\text{prop}}$（管长）。**带宽时延积（Bandwidth-Delay Product, BDP）**就是这根管道里“正在飞行、尚未被确认”的最大数据容量：

$$
\text{BDP} = R \times \text{RTT}
$$

现在算一笔跨太平洋链路的账：设 $R = 10\text{ Gbps} = 10^{10}\text{ bps}$，距离 $d = 10{,}000\text{ km}$，光纤速度 $v = 2 \times 10^8\text{ m/s}$，则单向传播时延 $d_{\text{prop}} = 50\text{ ms}$，$\text{RTT} = 100\text{ ms}$：

$$
\text{BDP} = 10^{10}\text{ bps} \times 0.1\text{ s} = 10^9\text{ bit} = 125\text{ MB} \approx 119.21\text{ MiB}
$$

若每个以太网包大小 $L = 1500\text{ B} = 12{,}000\text{ bit}$，要把这根 $10\text{ Gbps}$ 的管道**塞满**，发送端必须一口气连续发出 $\lceil 10^9 / 12000 \rceil = 83{,}334$ 个包而不停下来等确认！

如果使用最原始的停等协议（发 1 包 → 等收到 ACK 再发下一包），忽略 ACK 本身传输时延，单轮发送耗时 $d_{\text{trans}} = 12000 / 10^{10} = 1.2\,\mu\text{s}$，而等待时间是整个 $\text{RTT} = 100\text{ ms}$。定义归一化比例参数 $a = d_{\text{prop}} / d_{\text{trans}} \approx 41666.67$，则信道利用率为：

$$
U = \frac{d_{\text{trans}}}{d_{\text{trans}} + \text{RTT}} = \frac{1}{1 + 2a} \approx 0.0000120 = 0.00120\%
$$

$10\text{ Gbps}$ 的天价光纤实际上只跑出了 $120\text{ kbps}$！这也直接引出了第 5、6 章的 TCP 窗口缩放（Window Scale）与滑动窗口机制：**若 TCP 接收缓冲区的默认上限小于 BDP，单连接永远跑不满高带宽长距离链路（俗称“长肥网络”LFN）**。

## 端到端吞吐量与木桶瓶颈

传输大文件时，我们更关心端到端**吞吐量（Throughput）**——单位时间内接收端成功收到的有效比特数。

- **单条连接独占 $n$ 段串联链路**：吞吐量由整条路径上最窄的瓶颈链路决定：

$$
\text{Throughput} = \min\{R_1, R_2, \dots, R_n\}
$$

- **$K$ 条同等并发连接共享一条核心主干链路 $R_c$**：假设服务器接入带宽为 $R_s$、客户端接入带宽为 $R_d$，且拥塞控制做到公平分配，则每条连接的稳态吞吐量为：

$$
\text{Throughput}_{\text{per flow}} = \min\!\left\{R_s,\; R_d,\; \frac{R_c}{K}\right\}
$$

这个简单公式提醒我们，排查下载慢时不能只盯着机房网卡：可能是客户端家庭宽带 $R_d$ 触顶，可能是源站出口 $R_s$ 限速，也可能是跨运营商互联点（Peering Point）在晚高峰被 $K$ 条流量摊薄导致 $R_c / K$ 成为新瓶颈。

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
N=35, p=0.1 -> P(X > 10) = 4.243033e-04 (0.0424%)
N=35, p=0.2 -> P(X > 10) = 7.470900e-02 (7.4709%)

=== 2. 7.5 Mb 报文经 3 跳 1.5 Mbps 链路 ===
不分片整包耗时: 15.0000 s
理想分片(无头, 5000 包): 5.002000 s
真实分片(40B 头, 643 包): 5.139520 s

=== 3. 以太网真实封装效率 ===
App=   1B | 帧长=  64B (效率  1.56%) | 线速=  84B (效率  1.19%)
App=  64B | 帧长= 108B (效率 59.26%) | 线速= 128B (效率 50.00%)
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

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 升级宽带后游戏 Ping 值几乎没降 | 把“带宽（影响 $d_{\text{trans}}$）”误认为“传播时延 $d_{\text{prop}}$”，忽视光纤物理距离与路由绕行 | 用 `traceroute` / `mtr` 检查是否绕路（如跨洲中转），选择就近服务器或优化线路 |
| 网卡万兆，单条 TCP 长距离传输却跑不到 100 Mbps | 内核 TCP 发送/接收缓冲上限（如默认 1~4 MB）远小于链路 $\text{BDP}$ | 确认并调大 `net.core.rmem_max`、`net.ipv4.tcp_rmem`，确认双方开启 Window Scale |
| 监控显示带宽利用率才 78%，但 P99 延迟飙升 5 倍 | 流量呈微突发（Micro-burst），瞬时流量强度 $I$ 逼近甚至短时超过 1，队列急剧堆积 | 使用秒级以下监控（如网卡 `ethtool -S` 丢包/队列计数），提前在 60%~70% 扩容或做限速整形 |
| 换算 BDP 时结果偏差约 5%~8% | 混用了网络十进制（$1\text{ Mb}=10^6\text{ bit}$、$1\text{ MB}=10^6\text{ B}$）与内存二进制（$1\text{ MiB}=2^{20}\text{ B}$），或混淆 Byte 与 bit | 统一先换算成基础单位 `bit` 和 `s`，最后再按需除以 $8$ 与 $10^6$（或 $2^{20}$） |

## 本章小结

- 分组交换通过**统计复用**成倍提升突发业务下的链路容量利用率，并通过**存储转发流水线**显著降低多跳传输总时延；代价是必须引入首部开销、排队不确定性与拥塞控制。
- 分层契约（OSI 七层 / TCP/IP 五层）把复杂性解耦为可独立演进的层；交换机处理至 L2，路由器处理至 L3，只有端系统完整遍历全部协议栈。
- 节点总时延 $d_{\text{nodal}} = d_{\text{proc}} + d_{\text{queue}} + d_{\text{trans}} + d_{\text{prop}}$，其中排队时延随 $I/(1-I)$ 非线性爆炸；高带宽长距离链路的吞吐上限由 $\text{BDP} = R \times \text{RTT}$ 和端到端木桶瓶颈共同决定。

下一章，我们将下沉到网络栈最底部的两层——**物理层与数据链路层**，推导奈奎斯特与香农信道容量极限，手算 CRC 多项式模 2 除法，并拆解以太网帧、CSMA/CD 退避与 VLAN 802.1Q。

## 动手练习与思考题

1. **统计复用敏感度**：保持主干容量 $C = 1\text{ Mbps}$ 与单用户活跃速率 $r = 100\text{ kbps}$ 不变，但每个用户改为高清语音通话（活跃概率 $p = 0.4$）。请问此时接入 $N = 15$ 个用户是否比 $p = 0.1, N = 35$ 更危险？估算 $X > 10$ 的概率数量级（可手算前两项或写代码验证）。

<details>
<summary>参考答案与解题思路</summary>

危险得多！此时均值 $\mu = Np = 15 \times 0.4 = 6$，标准差 $\sigma = \sqrt{15 \times 0.4 \times 0.6} \approx 1.90$。阈值 $M = 10$ 仅比均值高出约 $2.1\sigma$，远小于 $(p=0.1, N=35)$ 时的均值 $3.5$、标准差 $1.77$（阈值高出 $3.67\sigma$）。

精确计算前两项（已占主导）：

- $P(X=11) = \binom{15}{11} 0.4^{11} 0.6^4 = 1365 \times 4.194 \times 10^{-5} \times 0.1296 \approx 0.00742$
- $P(X=12) = \binom{15}{12} 0.4^{12} 0.6^3 = 455 \times 1.678 \times 10^{-5} \times 0.216 \approx 0.00165$

加上 $k=13,14,15$ 约 $0.00028$，总拥塞概率约为 **$0.93\%$**，比原来的 $0.042\%$ 恶化了超过 **22 倍**。结论：分组交换的复用红利随活跃度 $p$ 升高而急剧收缩。

</details>

2. **多跳流水线不等速瓶颈**：若某 3 跳路径三段链路速率分别为 $R_1 = 2\text{ Mbps}$、$R_2 = 1\text{ Mbps}$、$R_3 = 4\text{ Mbps}$，源端连续发出 1000 个大小均为 $L = 1000\text{ B}$ 的分组（忽略传播和处理时延），最后一个分组抵达终点的总时间是多少？

<details>
<summary>参考答案与解题思路</summary>

单个分组 $L = 8000\text{ bit}$，在三跳上的传输时延分别为：

- $t_1 = 8000 / 2\times 10^6 = 4\text{ ms}$
- $t_2 = 8000 / 1\times 10^6 = 8\text{ ms}$（瓶颈！）
- $t_3 = 8000 / 4\times 10^6 = 2\text{ ms}$

追踪第 1 个包抵达 R1 队列的时刻：$4\text{ ms}$。此后 R1 每 $4\text{ ms}$ 送达一包，但 R2 每 $8\text{ ms}$ 才能发走一包，因此**瓶颈 R2 从第 1 个包到达后便连续满负荷工作**，第 1000 个包离开 R2 的时刻为 $4 + 1000 \times 8 = 8004\text{ ms}$。最后经过 R3 耗时 $2\text{ ms}$，总耗时为 **$8.006\text{ s}$**（而非按平均速率算）。一般规律：$T \approx t_{\text{before bottleneck}} + K \cdot t_{\text{bottleneck}} + t_{\text{after bottleneck}}$。

</details>

3. **真实吞吐计算与 BDP 调优**：在一条 $1\text{ Gbps}$、单向距离 $1{,}500\text{ km}$ 的光纤专线（$v = 2 \times 10^8\text{ m/s}$）上跑一条 TCP 连接，假设接收端通告的固定窗口上限只有 $64\text{ KiB}$（未开启 Window Scale）。请计算这条连接所能达到的理论最大吞吐量，以及链路利用率。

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

链路利用率仅为 $34.95 / 1000 \approx \mathbf{3.50\%}$！要跑满 $1\text{ Gbps}$，窗口至少需要达到 $\text{BDP} = 10^9 \times 0.015 / 8 = 1.875\text{ MB} \approx 1.79\text{ MiB}$。

</details>

4. **为什么 MTU 增大有时反而变差？** 试从实时音视频/交互式流量与无线误码率两个角度，分析如果强行把广域网所有链路的 MTU 从 $1500\text{ B}$ 改成 $9000\text{ B}$（巨帧 Jumbo Frame）会带来哪些副作用。

<details>
<summary>参考答案与解题思路</summary>

主要有三方面副作用：

1. **串行化/排队抖动增大**：在 $1\text{ Mbps}$ 低速出口上发一个 $9000\text{ B}$ 巨帧需要 $72\text{ ms}$，排在它后面的语音小包（每 $20\text{ ms}$ 采样一次）会被堵死产生明显卡顿（头阻效应）。
2. **误码重传代价放大**：若信道比特误码率为 $p_b$，帧成功概率为 $(1 - p_b)^L$。在相同误码率下，帧长放大 6 倍会令整帧出错重传的概率指数级上升，高误码无线链路反而吞吐下降。
3. **路径分片与黑洞风险**：互联网上只要途经任意一台不支持 $9000\text{ B}$ 的路由器，就必须分片（IPv4）或丢弃并回送 ICMP Too Big，在屏蔽 ICMP 的防火墙环境下会直接造成 PMTUD 黑洞（连接卡死）。因此巨帧通常仅用于机房内部干净的高速二层存储/AI 训练网络。

</details>
