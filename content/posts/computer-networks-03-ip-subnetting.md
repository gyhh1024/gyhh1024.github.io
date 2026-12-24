---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 3
series_title: 计算机网络
tags: [IPv4与IPv6, CIDR与VLSM, ICMP, NAT穿透]
title: 计算机网络 03 · 网络层核心：IPv4/IPv6、CIDR 子网划分与 NAT
summary: 学完能划子网、做地址聚合、算 IPv4 分片与校验和，能用路由、路径与抓包命令排查不通和大包卡死；附工具脚本、排错清单与面试速答。
---

## 本章目标与前置知识

第 2 章的以太网把数据送出了本机网卡，但交换机只认识扁平的 48 位 MAC 地址，无法扩展到全球数十亿台设备。**网络层（IP 层）**的使命是用具有**层次化结构**的逻辑地址，把分组跨越无数异构局域网和广域网送到最终目的地，同时尽力隐藏底层链路的差异。读完本章后你应当能够：

- 看懂抓包里的 IPv4 首部：版本、IHL、总长度、TTL、协议、标志与分片偏移，一眼判断一个包有没有被分片。
- 给一个 `/24` 做 VLSM 划分与 CIDR 聚合，写云网络/ACL 时子网、掩码、网关、广播地址不出错。
- 算 IPv4 首部校验和与分片参数，理解为什么校验和每跳重算、分片偏移以 8 字节为单位。
- 排查“ping 通但服务不通”“大包卡死”“traceroute 星号”“IPv6 不通”等常见问题，并知道该看哪条命令的输出。
- 解释 NAT/NAPT、锥形/对称 NAT 与 STUN/TURN 打洞，知道什么时候必须回退到中继。
- 面试能答：校验和为什么只覆盖首部、分片与 PMTUD、CIDR/LPM、IPv6 简化、NAT 类型。

**前置知识**：第 1、2 章的封装边界与以太网 MTU（1500 B）概念，二进制与/或/按位取反运算；会看十六进制和 CIDR 写法即可，不需要复杂的位运算证明。

## 程序员视角：这章用在哪

写业务代码也逃不开网络层。云上 VPC/子网/Security Group、Kubernetes 的 Pod CIDR 与 Service CIDR、VPN 与专线、数据库白名单，本质上都是“一个地址段 + 一条路由 + 一条规则”。掩码算错、两个子网重叠、网关配在子网外，都会表现成“服务明明起着却连不上”；安全组只放行了 /24 但实际 Pod 在另一个网段，也会让你查半天应用日志。联调不通时，先 `ip route get` 看本机怎么走、`traceroute` 看路径、`tcpdump` 看包有没有到，往往十分钟就能把锅分给应用、网络还是防火墙。

抓包和 MTU 是另一条主线。容器 overlay、VPN、PPPoE 会降低路径实际 MTU，若中间防火墙又屏蔽了 ICMP“需要分片”，就会出现典型的 **PMTUD 黑洞**：小请求正常、一传大响应就卡死。做音视频、游戏、WebRTC 或 P2P 的人还会直接撞上 NAT：家里路由器多是锥形 NAPT，打洞成功率尚可；运营商级 CGNAT 常是对称型，STUN 拿到的端口对端打不进来，只能回退 TURN 中继，成本和延迟随即上升。IPv6 则越来越常见：双栈环境里 AAAA 优先但 IPv6 路由/防火墙没通，也会造成“偶发慢、偶发连不上”。

面试方面，子网划分、CIDR 聚合、IPv4 分片、IPv6 压缩、NAT 类型都是高频计算题或八股题。建议先掌握“表格法 + 几条铁律”：分片偏移 8 字节、VLSM 降序对齐、`::` 只用一次、对称 NAT 换目标就换端口；校验和与分片的逐步手算可以等需要时再展开折叠块，面试更常问原则、命令和排障判断。

- **云网络/K8s**：规划 VPC/子网与 Pod/Service CIDR，避免重叠；排查路由表、安全组与 NAT 网关。
- **后端联调**：用 `ip route get`、`tracepath`、`tcpdump` 区分 DNS、路由、防火墙、服务端口问题；理解为什么 `ping` 通不代表端口通。
- **音视频/游戏/WebRTC**：判断 NAT 类型、STUN/TURN/ICE 策略；理解 IPv6 直连对 P2P 的价值。
- **抓包分析**：看懂 TTL、DF、分片偏移、ICMP Type/Code，判断 PMTUD 黑洞与环路。
- **面试与取舍**：子网/聚合/分片/压缩/NAT 是常考项；先记规则与表格，校验和十词手算、分片公式逐项代数、IPv6 扩展首部逐字段可以先跳过，需要时再翻折叠块。

## IPv4 固定首部、反码校验和与分片偏移

IPv4 数据报采用大端字节序（Network Byte Order），在不含可选项（Options）时固定为 **20 字节**（5 行 × 32 比特），如图 3-1 所示。

```svg
<!-- caption: 图 3-1：IPv4 20 字节固定首部位域图（按 RFC 791，每行 32 比特，大端序） -->
<svg viewBox="0 0 760 282" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="282" rx="10" fill="var(--svg-bg)"/>

  <!-- Bit ruler: x=76 to 716 (640px wide => 20px per bit) -->
  <g fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">
    <text x="76" y="24">0</text><text x="156" y="24">4</text>
    <text x="236" y="24">8</text><text x="396" y="24">16</text>
    <text x="456" y="24">19</text><text x="556" y="24">24</text>
    <text x="706" y="24">31</text>
  </g>
  <g fill="var(--svg-muted)" font-size="10.5" font-family="monospace" text-anchor="end">
    <text x="66" y="56">0 B</text>
    <text x="66" y="96">4 B</text>
    <text x="66" y="136">8 B</text>
    <text x="66" y="176">12 B</text>
    <text x="66" y="216">16 B</text>
    <text x="66" y="256">20 B</text>
  </g>

  <!-- Row 0 (y=32, h=40) -->
  <g font-size="11.5" text-anchor="middle">
    <rect x="76" y="32" width="80" height="40" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="116" y="50" fill="var(--svg-accent)" font-weight="bold">Ver (4b)</text>
    <text x="116" y="64" fill="var(--svg-muted)" font-size="9.5">值 = 4</text>

    <rect x="156" y="32" width="80" height="40" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="196" y="50" fill="var(--svg-accent)" font-weight="bold">IHL (4b)</text>
    <text x="196" y="64" fill="var(--svg-muted)" font-size="9.5">×4B (常为5)</text>

    <rect x="236" y="32" width="120" height="40" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="296" y="56" fill="var(--svg-ink)">DSCP (6b)</text>

    <rect x="356" y="32" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="376" y="56" fill="var(--svg-muted)" font-size="10">ECN</text>

    <rect x="396" y="32" width="320" height="40" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="556" y="50" fill="var(--svg-teal)" font-weight="bold">总长度 Total Length (16b)</text>
    <text x="556" y="64" fill="var(--svg-muted)" font-size="9.5">首部 + 载荷字节数，最大 65,535 B</text>

    <!-- Row 1 (y=72, h=40) -->
    <rect x="76" y="72" width="320" height="40" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="236" y="90" fill="var(--svg-amber)" font-weight="bold">标识 Identification (16b)</text>
    <text x="236" y="104" fill="var(--svg-muted)" font-size="9.5">同一原始包的所有分片共享相同 ID</text>

    <rect x="396" y="72" width="60" height="40" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="426" y="90" fill="var(--svg-amber)" font-weight="bold" font-size="10">Flags(3)</text>
    <text x="426" y="104" fill="var(--svg-muted)" font-size="9">R|DF|MF</text>

    <rect x="456" y="72" width="260" height="40" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="586" y="90" fill="var(--svg-amber)" font-weight="bold">片偏移 Fragment Offset (13b)</text>
    <text x="586" y="104" fill="var(--svg-muted)" font-size="9.5">单位 = 8 字节（最大 8191×8 = 65,528 B）</text>

    <!-- Row 2 (y=112, h=40) -->
    <rect x="76" y="112" width="160" height="40" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="156" y="130" fill="var(--svg-rose)" font-weight="bold">生存时间 TTL (8b)</text>
    <text x="156" y="144" fill="var(--svg-muted)" font-size="9.5">每跳 -1，防路由环路</text>

    <rect x="236" y="112" width="160" height="40" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="316" y="130" fill="var(--svg-green)" font-weight="bold">协议 Protocol (8b)</text>
    <text x="316" y="144" fill="var(--svg-muted)" font-size="9.5">6:TCP  17:UDP  1:ICMP  89:OSPF</text>

    <rect x="396" y="112" width="320" height="40" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="556" y="130" fill="var(--svg-rose)" font-weight="bold">首部校验和 Header Checksum (16b)</text>
    <text x="556" y="144" fill="var(--svg-muted)" font-size="9.5">仅覆盖 IP 首部，每跳 TTL 改变均需重算</text>

    <!-- Row 3 (y=152, h=40) -->
    <rect x="76" y="152" width="640" height="40" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.3"/>
    <text x="396" y="177" fill="var(--svg-ink)" font-weight="bold">源 IPv4 地址 Source IP Address (32b)</text>

    <!-- Row 4 (y=192, h=40) -->
    <rect x="76" y="192" width="640" height="40" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.3"/>
    <text x="396" y="217" fill="var(--svg-ink)" font-weight="bold">目的 IPv4 地址 Destination IP Address (32b)</text>

    <!-- Optional row -->
    <rect x="76" y="232" width="640" height="32" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-dasharray="5 3"/>
    <text x="396" y="252" fill="var(--svg-muted)" font-size="11">可选字段 Options + Padding（0 ~ 40 B，IHL &gt; 5 时存在；现代网络极少使用）</text>
  </g>
</svg>
```

其中三个细节最容易被忽视，却是理解整个网络层的关键：

1. **IHL 的单位是 4 字节**（4 bit 最大值 15，故首部上限 60 B），因此 Options 必须用零填充到 4 字节整数倍。抓包看到 IHL 大于 5，说明带了选项，首部不再是 20 B。
2. **Protocol 字段**指明了 L3 剥皮后交给哪个上层协议：`1` 为 ICMP、`6` 为 TCP、`17` 为 UDP、`41` 为 IPv6 隧道封装、`89` 为 OSPF。
3. **Header Checksum 只校验首部不校验载荷**：原因在于路由器每转发一跳都要把 TTL 减 1，必须重算 IP 首部校验和；如果把上层数据也囊括进来，核心路由器每微秒就要扫描几千字节，算力根本吃不消（端到端载荷完整性交给 L2 的 FCS 和 L4 的 TCP/UDP 校验和）。

### 反码求和校验和（One's Complement Sum）完整手算

计算规则：将首部校验和字段先置为 `0x0000`，把 20 字节首部拆成 **10 个 16 位无符号整数**逐个相加，把超出 16 位的**进位回卷（End-Around Carry）**加回低 16 位，最后对结果**按位取反**得到校验和。

以一个真实抓包首部为例（十六进制）：`4500 003c 1c46 4000 4006 [0000] ac10 0a63 ac10 0a0c`（版本 4、IHL=5、总长 60 B、DF=1 不分片、TTL=64、TCP=6、源 `172.16.10.99`、目的 `172.16.10.12`）。十词累加并回卷后，取反得到的校验和是 **`0xb1e6`**。接收端把收到的 10 个词（含 `0xb1e6`）相加并回卷，应得到 `0xffff`，再按位取反恰为 `0x0000`。

> [!TIP]
> 路由器只把 TTL 减 1（相当于高字节减 `0x0100`）时，不需要重新把 10 个词全部加一遍，而是遵循 RFC 1624 的增量更新：

$$
\text{HC}' = \sim(\sim\text{HC} - \text{0x0100})
$$

一条 CPU 指令就能完成重算，这也是“校验和只覆盖首部”能落地的关键工程细节。

<details>
<summary>数学推导（可选看）：0xb1e6 是怎样从 10 个 16 位字算出来的</summary>

首部 20 字节按 16 位大端拆成 10 个字：

```text
4500  003c  1c46  4000  4006  0000  ac10  0a63  ac10  0a0c
```

1. **十词累加**：$0x4500 + 0x003c + 0x1c46 + 0x4000 + 0x4006 + 0x0000 + 0xac10 + 0x0a63 + 0xac10 + 0x0a0c = 0x24e17$。
2. **进位回卷**：高 16 位进位是 `0x0002`，低 16 位是 `0x4e17`，回卷相加：$0x4e17 + 0x0002 = 0x4e19$（无新进位）。
3. **按位取反**：$\sim 0x4e19 \mathbin{\&} 0xffff = 0xb1e6$。
4. **接收端验证**：把收到的全部 10 个词（含填入的 `0xb1e6`）相加并回卷，得到 $0x4e19 + 0xb1e6 = 0xffff$，再按位取反恰为 `0x0000`。

**为什么用反码求和**：反码求和具有“进位回卷”的循环特性，且对 16 位字序不敏感，硬件实现简单、延迟低；接收端把校验和字段一起加，合法报文的和必为 `0xffff`。注意校验和字段本身在计算时先置 0，求出后填入。

**增量更新推导**：把 TTL 从 64 减到 63 等价于从首部和中减去 `0x0100`。由于反码运算中“减去一个数”等于“加上它的反码”，又因为 `~x = 0xffff - x`，可以推出：

$$
\text{HC}' = \sim\bigl(\sim\text{HC} - 0x0100\bigr)
$$

这就是 RFC 1624 推荐的增量更新方式，避免了每跳重算 10 个字。

</details>

### MTU 与 IPv4 分片偏移手算

当一个 3820 B 的 IPv4 数据报（20 B 首部 + 3800 B ICMP/UDP 载荷）要驶入默认 MTU 为 1500 B 的以太网链路时，路由器（若 DF=0）必须将其切分成多个独立分片。因为 **Fragment Offset 字段只有 13 bit**，无法直接表达 0~65535 字节位置，标准把它的计量单位定为 **8 字节**，因此：**除最后一个分片外，每个分片的数据载荷长度必须是 8 字节的整数倍！**

单分片最大数据载荷为：

$$
L_{\text{frag, max}} = \left\lfloor \frac{\text{MTU} - 20}{8} \right\rfloor \times 8 = \left\lfloor \frac{1480}{8} \right\rfloor \times 8 = 1480\text{ B}
$$

将 3800 B 载荷逐段切分（所有分片携带相同 Identification，可在途中乱序，**只在最终目的主机重组**，绝不在中途路由器重组）：

| 分片序号 | 载荷字节 | IP 总长度（含 20B 头） | Flags: MF（还有后续片?） | 字节偏移 | Offset 字段（÷8） |
| --- | --- | --- | --- | --- | --- |
| 分片 1 | 1480 B | 1500 B | `1` | 0 | `0` |
| 分片 2 | 1480 B | 1500 B | `1` | 1480 | `185` |
| 分片 3 | 840 B | 860 B | `0` | 2960 | `370` |

一旦任意一个分片丢失，整个 3820 B 数据报就全部作废。正因分片效率差且容易引发安全漏洞（如分片重叠攻击），现代 TCP 会主动把 **DF（Don't Fragment）置为 1**，并通过 **Path MTU Discovery（PMTUD）**动态探测最小路径 MTU：若途经某跳 MTU 装不下，该路由器丢弃报文并返回 **ICMP Type 3 Code 4（需要分片但 DF=1，附带下一跳 MTU）**，发送端据此调小 MSS。实践中“大包卡死、小包正常”十有八九是这条 ICMP 被防火墙丢了。

<details>
<summary>数学推导（可选看）：为什么偏移单位是 8 字节、3820 B 如何切分</summary>

**为什么是 8 字节**：Total Length 用 16 bit 可表示到 65535 B；而 Fragment Offset 只有 13 bit，最多表示 8191 个单位。若以 1 字节为单位，只能表示到 8191 B，不够用；取 8 字节为单位后，$2^{13}\times 8 = 65536$，覆盖了整个 16 位长度空间。代价是**非最后一个分片的载荷必须按 8 字节对齐**：1480 能整除 8，所以正好；如果 MTU 是 1502，$(1502-20)=1482$ 不是 8 的倍数，最多只能取 1472，剩下 10 字节会留到下一片（或浪费 10 B 容量）。

**切分计算**：数据报总长 3820 B，首部 20 B，原始载荷 $3820-20=3800$ B。单分片最大载荷：

$$
L_{\max}=\left\lfloor\frac{1500-20}{8}\right\rfloor\times 8=1480\text{ B}
$$

切分过程：

- 分片 1：载荷 1480 B，偏移字节 0，Offset 字段 $0/8=0$，MF=1。
- 分片 2：载荷 1480 B，偏移字节 1480，Offset 字段 $1480/8=185$，MF=1。
- 分片 3：载荷 $3800-2\times 1480=840$ B，偏移字节 2960，Offset 字段 $2960/8=370$，MF=0。

三片载荷之和 $1480+1480+840=3800$ B，重组后恢复原载荷。若任一片丢失，目的端无法重组，整个数据报作废；IPv4 没有“只重传某一片”的机制（传输层 TCP 会重传，UDP 直接丢）。

</details>

## CIDR、最长前缀匹配与 VLSM 子网划分

早期互联网按 A/B/C 三类死板划分网段，导致 B 类（65,534 地址）太浪费、C 类（254 地址）不够用，IPv4 地址与路由表双双濒临枯竭。1993 年引入的 **CIDR（无类别域间路由）**彻底抛弃类别概念，使用 `IP/前缀长度`（例如 `192.168.10.0/24`）弹性表示任意 `2^(32-p)` 大小的连续地址块。

### 最长前缀匹配（Longest Prefix Match, LPM）

当路由器把多个细分子网汇聚（Aggregate）后，同一目的 IP 可能同时命中转发表里的多条前缀。例如某路由器有三条表项：

| 前缀 | 出接口 | 覆盖范围 |
| --- | --- | --- |
| `10.1.0.0/16` | E1 | `10.1.0.0 ~ 10.1.255.255` |
| `10.1.8.0/22` | E2 | `10.1.8.0 ~ 10.1.11.255` |
| `0.0.0.0/0` | E0 | 默认路由，所有地址 |

若来了一个目的地址为 `10.1.9.42` 的包，三条规则**全部匹配**！此时路由器严格选择**前缀掩码位数最长**的那一条（`/22` > `/16` > `/0`），将其送往接口 **E2**。硬件路由器为了在 100 Gbps 线速下每秒完成上亿次 LPM 查找，普遍使用 **TCAM（三态内容可寻址存储器，按比特同时比对 `0`/`1`/`*` 并在单时钟周期内选出最长命中）**或压缩前缀树（如 DIR-24-8、LC-Trie）。

LPM 的工程含义是“**明细优先于汇总，汇总优先于默认**”。配置路由时，默认路由提供兜底，汇总路由减少表项，明细路由用来覆盖特例；删除或写错一条明细，流量就会悄悄切到汇总/默认路径上，这正是“路由泄露”和“回程绕路”的常见诱因。

### VLSM 变长子网划分完整算例

假设公司获批了 `192.168.10.0/24`（共 256 个 IP），需要为以下 5 个区域划分互不重叠的子网：研发部 100 台主机、市场部 50 台主机、行政部 25 台主机、路由器点对点链路 A-B（2 个接口）、链路 B-C（2 个接口）。

**铁律：务必按需求主机数从大到小降序分配**，否则小网段会把整块大地址的二进制对齐边界切碎！对需要 `H` 台可用主机的子网，必须预留网络号（全 0）和广播地址（全 1）共 2 个地址，所以“块大小”取不小于 `H + 2` 的最小 2 的幂；前缀长度由块大小反推，块大小为 128 对应 `/25`，64 对应 `/26`，依此类推。

| 部门/链路 | 需求主机 | 块大小 | CIDR 子网 | 子网掩码 | 可用主机范围 | 广播地址 | 可用数 / 利用率 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 研发部 | 100 | 128 | `192.168.10.0/25` | `255.255.255.128` | `.1 ~ .126` | `.127` | 126（79.4%） |
| 市场部 | 50 | 64 | `192.168.10.128/26` | `255.255.255.192` | `.129 ~ .190` | `.191` | 62（80.6%） |
| 行政部 | 25 | 32 | `192.168.10.192/27` | `255.255.255.224` | `.193 ~ .222` | `.223` | 30（83.3%） |
| 链路 A-B | 2 | 4 | `192.168.10.224/30` | `255.255.255.252` | `.225 ~ .226` | `.227` | 2（100.0%） |
| 链路 B-C | 2 | 4 | `192.168.10.228/30` | `255.255.255.252` | `.229 ~ .230` | `.231` | 2（100.0%） |

整块地址还干净地剩下 `192.168.10.232 ~ .255` 共 24 个连续备用地址（可以继续切出一个 `/28` 和一个 `/29`），没有任何内部对齐浪费。注：在纯点对点路由器互联场景中，RFC 3021 还允许使用 `/31`（省去网络/广播号，两个地址全部给接口用），使公网 IP 利用率翻倍；但终端子网不要用 `/31`，否则网关与广播地址都不存在，很多系统会直接报错。

<details>
<summary>数学推导（可选看）：VLSM 的块大小、二进制对齐与降序为什么重要</summary>

**块大小推导**：需要 $H$ 台可用主机，网络号与广播地址占 2 个，因此地址总数至少为 $H+2$。设主机位为 $h$，则块大小 $2^h \ge H+2$，取最小满足者：

$$
h=\left\lceil \log_2(H+2) \right\rceil,\qquad p=32-h,\qquad \text{block}=2^h
$$

代入本例：100 → $h=7$（128 ≥ 102），50 → $h=6$（64 ≥ 52），25 → $h=5$（32 ≥ 27），2 → $h=2$（4 ≥ 4）。前缀长度分别为 `32-h`，即 `/25`、`/26`、`/27`、`/30`。

**二进制对齐**：一个 `/p` 子网的网络地址必须是块大小 $2^{32-p}$ 的整数倍。例如 `/25` 的基址只能是 `.0` 或 `.128`，`/26` 只能是 `.0`、`.64`、`.128`、`.192`。如果先分一个小块占掉 `.0 ~ .3`，那么 `.0 ~ .127` 就不再是完整连续的 128 地址，`/25` 只能退到 `.128`，原本能放两个 `/25` 的 `/24` 最多只能放一个，剩余 `.4 ~ .127` 被碎成若干小段——这就是必须降序分配的数学原因。

**对齐检查**：对每个子网，验证 `network_address % block == 0` 且各子网两两不重叠；Python 的 `ipaddress` 模块可直接完成这些校验，本章后文和实战任务会给出代码。

</details>

## ICMP、Ping 与 Traceroute 的底层原理

IP 本身是无连接、尽力而为的哑协议，一旦分组丢弃或超时需要一套信令通知源主机——这就是封装在 IP 协议号 `1` 里的 **ICMP（Internet Control Message Protocol）**。三个工程师每天都要用的工具都建立在它之上：

- **Ping**：发送 **ICMP Echo Request（Type 8, Code 0）**，对方回复 **Echo Reply（Type 0, Code 0）**，通过发收时间戳差测 RTT。注意：**Ping 通不代表目标服务端口可用，Ping 不通也可能是防火墙丢弃了 ICMP**。
- **Traceroute（Linux 默认发 UDP，Windows `tracert` 发 ICMP）**：利用了一个极巧妙的“自毁式探测”技巧！
  1. 先连续发出 3 个 `TTL = 1` 的探测包（UDP 目的端口选冷门高位如 `33434` 递增），第 1 跳路由器把 TTL 减至 `0`，丢弃报文并回送 **ICMP Time Exceeded（Type 11, Code 0）**，同时顺便暴露了自己的源 IP 与 RTT。
  2. 接着发出 `TTL = 2` 暴露第 2 跳……以此类推。
  3. 直到探测包终于抵达终点主机，因端口无人监听，目标回复 **ICMP Port Unreachable（Type 3, Code 3）**（若用 `-I` ICMP 模式则回 Echo Reply），Traceroute 由此得知抵达终点并终止。
  4. 某跳显示 `* * *` 未必意味着网络故障——很可能是该路由器**为了保护控制面 CPU 丢弃或限速了 ICMP 超时回复**，只要后续跳数仍能正常响应并到达终点，就说明业务转发完全健康！

| 机制 | 关键报文 | 用来判断什么 |
| --- | --- | --- |
| Ping | Echo Request / Echo Reply（Type 8 / 0） | RTT、抖动、丢包，但只能证明 IP 层可达 |
| Traceroute | TTL 递增 + Time Exceeded（Type 11 / 0）；终点 Port Unreachable（Type 3 / 3） | 路径、每跳 RTT、绕路与黑洞位置 |
| PMTUD | Type 3 Code 4（Fragmentation Needed，携带下一跳 MTU） | 大包为什么被丢、MSS 该调多小 |

补充：`traceroute -T -p 443` 用 TCP SYN 探测，能绕过只放行 TCP 的防火墙；`mtr` 把 ping 与 traceroute 合成持续探测，更适合观察丢包率与抖动。若从某跳开始一直到最后都是星号且业务不通，才更像真实故障。

## IPv6：简化首部与地址压缩

IPv4 仅有约 42.9 亿个地址，早已被分配殆尽。**IPv6** 将地址扩展至 **128 比特**（约 `3.4e38` 个），并趁机做了彻底的“减法重构”：

- **固定 40 字节简洁首部**：相比 IPv4，**彻底删除了 IHL、分片字段（ID/Flags/Offset）和首部校验和**！路由器不再需要在途分片（要求链路最小 MTU 为 1280 B，源端自行分片），也不必每跳重算 IP 校验和，硬件转发效率大幅提升；可选扩展信息通过 `Next Header` 链表挂载，形成类似单链表的**扩展首部**。新增 20 bit 的 `Flow Label` 便于路由器做流级负载均衡与 QoS。
- **冒号十六进制压缩规则**：每 16 bit 写为 4 位十六进制数，用 `:` 分隔成 8 组。规则两条：(1) 每组**前导零可省略**（全零组写 `0`）；(2) 连续多组全零可压缩为 **`::`，但整串地址中最多只能出现一次 `::`**（否则无法唯一还原组数）。例如 `2001:0db8:0000:0000:0000:0000:0000:0001` 简写为 `2001:db8::1`。
- **NDP 与 SLAAC 替代 ARP/DHCP**：IPv6 取消了泛滥的局域网广播，改用 **NDP（邻居发现协议，基于 ICMPv6）**配合组播地址完成地址解析；每块网卡自动生成 `fe80::/10` 链路本地地址，结合路由器通告（RA）前缀实现即插即用的 **SLAAC 无状态地址自动配置**。

| 对比项 | IPv4 | IPv6 |
| --- | --- | --- |
| 地址长度 | 32 bit | 128 bit |
| 固定首部 | 20 B，含校验和、可选字段 | 40 B，无校验和；扩展首部链式挂载 |
| 分片 | 路由器可对 DF=0 的包分片 | 路由器不分片，仅源端用分片扩展头 |
| 地址解析 | ARP（广播） | NDP（ICMPv6，组播/单播） |
| 自动配置 | DHCP 为主 | SLAAC / DHCPv6 |
| 广播 | 有 | 无（用组播替代） |

IPv6 删掉首部校验和安全吗？本章练习 4 会展开：L2 的 CRC-32 拦住链路误码，L4 的 TCP/UDP 校验和带“伪首部”覆盖源/目的 IPv6 地址，路由器内部转发错误也能被端到端发现；省下的每跳重算开销，对核心路由器更值钱。

## NAT / NAPT 与 P2P 打洞失效分析

IPv4 枯竭至今仍能撑住全球数十亿设备上网，全靠 **NAT（网络地址转换）**，尤其是家用/企业出口最常见的 **NAPT（网络地址端口转换）**。内网主机统一使用 RFC 1918 私有地址段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`），出门经过路由器时把**源 IP 与源端口**改写为公网出口 IP 和一个临时分配的公网端口，并在内存里维护一张双向映射表。

```svg
<!-- caption: 图 3-2：NAPT 端口映射转换与对称型 NAT（Symmetric NAT）导致 P2P 打洞失败示意图 -->
<svg viewBox="0 0 760 288" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr3a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr3r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="288" rx="10" fill="var(--svg-bg)"/>

  <!-- Title -->
  <text x="195" y="26" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">普通 NAPT（锥形 NAT）映射与打洞</text>
  <text x="570" y="26" fill="var(--svg-rose)" font-size="13" font-weight="bold" text-anchor="middle">对称型 NAT 为何打洞失败？</text>
  <line x1="382" y1="16" x2="382" y2="274" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Left: Cone NAT -->
  <rect x="20" y="56" width="106" height="48" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="73" y="76" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">内网主机 A</text>
  <text x="73" y="92" fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">192.168.1.10:5000</text>

  <rect x="160" y="46" width="106" height="106" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="213" y="68" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">锥形 NAT</text>
  <text x="213" y="84" fill="var(--svg-ink)" font-size="9.5" font-family="monospace" text-anchor="middle">公网 203.0.113.1</text>
  <rect x="168" y="96" width="90" height="44" rx="4" fill="var(--svg-surface)" stroke="var(--svg-teal)"/>
  <text x="213" y="114" fill="var(--svg-ink)" font-size="9.5" font-family="monospace" text-anchor="middle">1.10:5000 ↔</text>
  <text x="213" y="129" fill="var(--svg-teal)" font-size="10" font-weight="bold" font-family="monospace" text-anchor="middle">:40001 (固定!)</text>

  <rect x="292" y="48" width="76" height="42" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="330" y="66" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">STUN 服务器</text>
  <text x="330" y="80" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">看见 :40001</text>

  <rect x="292" y="112" width="76" height="42" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="330" y="130" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">对端 B</text>
  <text x="330" y="144" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">连 :40001 ✓</text>

  <line x1="126" y1="80" x2="156" y2="80" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr3a)"/>
  <line x1="266" y1="69" x2="288" y2="69" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3a)"/>
  <line x1="266" y1="133" x2="288" y2="133" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr3a)"/>

  <rect x="22" y="176" width="344" height="90" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="34" y="196" fill="var(--svg-ink)" font-size="11" font-weight="bold">三类锥形 NAT（按入站过滤宽松度递减）：</text>
  <text x="34" y="216" fill="var(--svg-muted)" font-size="10.5">• 完全锥形：映射后任何外部 IP:Port 都能发入</text>
  <text x="34" y="234" fill="var(--svg-muted)" font-size="10.5">• 受限锥形：仅限 A 曾发过包的外部 IP</text>
  <text x="34" y="252" fill="var(--svg-muted)" font-size="10.5">• 端口受限锥形：仅限 A 曾发过的外部 IP:Port</text>

  <!-- Right: Symmetric NAT -->
  <rect x="398" y="56" width="106" height="48" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="451" y="76" fill="var(--svg-ink)" font-size="11.5" font-weight="bold" text-anchor="middle">内网主机 A</text>
  <text x="451" y="92" fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">192.168.1.10:5000</text>

  <rect x="536" y="46" width="114" height="114" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="593" y="66" fill="var(--svg-rose)" font-size="11.5" font-weight="bold" text-anchor="middle">对称型 NAT</text>
  <text x="593" y="82" fill="var(--svg-ink)" font-size="9.5" font-family="monospace" text-anchor="middle">按目标分配新端口!</text>
  <rect x="543" y="92" width="100" height="26" rx="3" fill="var(--svg-surface)" stroke="var(--svg-accent)"/>
  <text x="593" y="109" fill="var(--svg-accent)" font-size="9.5" font-family="monospace" text-anchor="middle">→STUN: :40001</text>
  <rect x="543" y="124" width="100" height="26" rx="3" fill="var(--svg-surface)" stroke="var(--svg-rose)"/>
  <text x="593" y="141" fill="var(--svg-rose)" font-size="9.5" font-family="monospace" text-anchor="middle">→B   : :58923</text>

  <rect x="672" y="48" width="70" height="42" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="707" y="66" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" text-anchor="middle">STUN</text>
  <text x="707" y="80" fill="var(--svg-muted)" font-size="9" text-anchor="middle">告 B :40001</text>

  <rect x="672" y="116" width="70" height="42" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="707" y="134" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">对端 B</text>
  <text x="707" y="148" fill="var(--svg-rose)" font-size="9" text-anchor="middle">错打 :40001 ✗</text>

  <line x1="504" y1="80" x2="532" y2="80" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr3r)"/>
  <line x1="650" y1="69" x2="668" y2="69" stroke="var(--svg-rose)" stroke-width="1.5" marker-end="url(#arr3r)"/>
  <line x1="670" y1="138" x2="652" y2="112" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="4 2" marker-end="url(#arr3r)"/>

  <rect x="400" y="176" width="342" height="90" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="412" y="196" fill="var(--svg-amber)" font-size="11" font-weight="bold">为何对称型 NAT（常用于运营商级 CGNAT）难打洞？</text>
  <text x="412" y="216" fill="var(--svg-ink)" font-size="10.5">STUN 返回的 :40001 对 B 无效——A 给 B 发包时</text>
  <text x="412" y="234" fill="var(--svg-ink)" font-size="10.5">NAT 会随机换成 :58923！若双方都是随机端口对称型，</text>
  <text x="412" y="252" fill="var(--svg-ink)" font-size="10.5">WebRTC/ICE 只能回退至 TURN 服务器中继转发。</text>
</svg>
```

如图 3-2 所示，**锥形 NAT 的映射只取决于内网 `(src_ip, src_port)`**，所以主机 A 向 STUN 服务器打招呼时暴露的公网端口（如 `:40001`）可以直接告诉对端 B；A、B 再几乎同时朝对方的公网 `IP:Port` 发出 UDP 探测包，各自在自己的 NAT 里提前“打出一个允许对方回包的表项洞”，后续直连畅通无阻。而**对称型 NAT 的映射键是 `(src_ip, src_port, dst_ip, dst_port)` 四元组**——换了通信目标就换新公网端口，STUN 拿到的端口对 B 彻底失效，最终只能靠 TURN 中继兜底（耗费服务器带宽）。

| NAT 类型 | 映射依据 | 入站限制 | P2P 打洞难度 |
| --- | --- | --- | --- |
| 完全锥形（Full Cone） | 内网 `(IP, Port)` 固定映射 | 任何外部 IP:Port 都能发入 | 低 |
| 受限锥形（Restricted Cone） | 同上 | 仅允许 A 曾发过包的外部 IP | 中 |
| 端口受限锥形（Port-Restricted Cone） | 同上 | 仅允许 A 曾发过的外部 IP:Port | 中高，需协调探测 |
| 对称型（Symmetric） | 四元组，每个目标分配新端口 | 仅对应会话可入 | 高，常需 TURN |

此外，NAPT 还有两个结构性代价：破坏了端到端可达性（外网无法主动向内网发包），并且一个公网 IP 的 16 位端口池上限约 `65,535`，当大规模公司出口或运营商级 CGNAT 背后有数千终端并发时极易触发端口耗尽。WebRTC 的 ICE 框架会同时尝试直连（STUN 发现候选地址）与中继（TURN），并在连接建立时做连通性检查；IPv6 普及后，端到端地址充足，P2P 直连率会明显改善。

## 可运行代码：IPv4 校验和、分片、LPM 与 VLSM 工具集

下面的 Python 脚本（仅标准库）把本章几个容易算错的点固化成可复用的工具：IPv4 校验和、分片、LPM 与 VLSM 划分：

```python
import ipaddress
import math


def ipv4_checksum(header_bytes: bytes) -> int:
    """计算 IPv4 首部反码校验和（要求输入时校验和字段位置已清零）。"""
    assert len(header_bytes) % 2 == 0
    total = 0
    for i in range(0, len(header_bytes), 2):
        word = (header_bytes[i] << 8) + header_bytes[i + 1]
        total += word
    # 进位回卷直到高 16 位为 0
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return (~total) & 0xFFFF


def fragment_ipv4(orig_payload_len: int, mtu: int = 1500, hdr_len: int = 20) -> list[dict]:
    """计算 IPv4 分片列表，验证 8 字节偏移对齐规则。"""
    max_data = ((mtu - hdr_len) // 8) * 8
    frags = []
    offset = 0
    remaining = orig_payload_len
    while remaining > 0:
        data_len = min(remaining, max_data)
        mf = 1 if remaining > max_data else 0
        frags.append({
            "data_bytes": data_len,
            "total_len": data_len + hdr_len,
            "mf": mf,
            "offset_bytes": offset,
            "offset_field": offset // 8,
        })
        offset += data_len
        remaining -= data_len
    return frags


def longest_prefix_match(dst_ip: str, rib: list[tuple[str, str]]) -> str:
    """在路由表中执行 CIDR 最长前缀匹配（LPM）。"""
    ip_obj = ipaddress.IPv4Address(dst_ip)
    best_prefix = -1
    best_iface = "DROP"
    for cidr, iface in rib:
        net = ipaddress.IPv4Network(cidr, strict=False)
        if ip_obj in net and net.prefixlen > best_prefix:
            best_prefix = net.prefixlen
            best_iface = iface
    return f"{best_iface} (匹配 /{best_prefix})" if best_prefix >= 0 else "DROP"


def allocate_vlsm(base_cidr: str, requests: list[tuple[str, int]]) -> list[str]:
    """按需求降序执行无碎片 VLSM 划分。"""
    base = ipaddress.IPv4Network(base_cidr, strict=True)
    cur = int(base.network_address)
    end = int(base.broadcast_address)
    lines = []
    for name, need in sorted(requests, key=lambda x: -x[1]):
        host_bits = math.ceil(math.log2(need + 2))
        block = 1 << host_bits
        # 确保二进制边界对齐
        if cur % block != 0:
            cur = ((cur // block) + 1) * block
        if cur + block - 1 > end:
            raise ValueError(f"地址空间不足，无法分配 {name}")
        net = ipaddress.IPv4Network((cur, 32 - host_bits))
        first = ipaddress.IPv4Address(cur + 1)
        last = ipaddress.IPv4Address(cur + block - 2)
        util = need / (block - 2) * 100
        lines.append(f"{name:6s}(需{need:3d}) -> {str(net):18s} 可用 {first}~{last} 广播 {net.broadcast_address} 利用率 {util:5.1f}%")
        cur += block
    lines.append(f"剩余未分配: {ipaddress.IPv4Address(cur)} ~ {ipaddress.IPv4Address(end)} ({end - cur + 1} 个地址)")
    return lines


if __name__ == "__main__":
    print("=== 1. IPv4 首部校验和与验算 ===")
    raw_hdr = bytes.fromhex("4500003c1c46400040060000ac100a63ac100a0c")
    cksum = ipv4_checksum(raw_hdr)
    with_cksum = raw_hdr[:10] + cksum.to_bytes(2, "big") + raw_hdr[12:]
    print(f"计算校验和 = 0x{cksum:04x}, 接收端复核(~sum) = 0x{ipv4_checksum(with_cksum):04x}")

    print("\n=== 2. 3820B IP 包经 MTU=1500 分片 ===")
    for idx, f in enumerate(fragment_ipv4(3800, 1500), 1):
        print(f"分片 {idx}: payload={f['data_bytes']:4d}B, total={f['total_len']:4d}B, MF={f['mf']}, off_field={f['offset_field']}")

    print("\n=== 3. CIDR 最长前缀匹配 ===")
    table = [("0.0.0.0/0", "E0"), ("10.1.0.0/16", "E1"), ("10.1.8.0/22", "E2")]
    for ip in ["10.1.9.42", "10.1.12.1", "8.8.8.8"]:
        print(f"{ip:10s} -> {longest_prefix_match(ip, table)}")

    print("\n=== 4. VLSM 子网划分 (192.168.10.0/24) ===")
    reqs = [("行政部", 25), ("研发部", 100), ("链路B-C", 2), ("市场部", 50), ("链路A-B", 2)]
    for row in allocate_vlsm("192.168.10.0/24", reqs):
        print(row)
```

预期输出：

```text
=== 1. IPv4 首部校验和与验算 ===
计算校验和 = 0xb1e6, 接收端复核(~sum) = 0x0000

=== 2. 3820B IP 包经 MTU=1500 分片 ===
分片 1: payload=1480B, total=1500B, MF=1, off_field=0
分片 2: payload=1480B, total=1500B, MF=1, off_field=185
分片 3: payload= 840B, total= 860B, MF=0, off_field=370

=== 3. CIDR 最长前缀匹配 ===
10.1.9.42  -> E2 (匹配 /22)
10.1.12.1  -> E1 (匹配 /16)
8.8.8.8    -> E0 (匹配 /0)

=== 4. VLSM 子网划分 (192.168.10.0/24) ===
研发部   (需100) -> 192.168.10.0/25    可用 192.168.10.1~192.168.10.126 广播 192.168.10.127 利用率  79.4%
市场部   (需 50) -> 192.168.10.128/26  可用 192.168.10.129~192.168.10.190 广播 192.168.10.191 利用率  80.6%
行政部   (需 25) -> 192.168.10.192/27  可用 192.168.10.193~192.168.10.222 广播 192.168.10.223 利用率  83.3%
链路A-B  (需  2) -> 192.168.10.224/30  可用 192.168.10.225~192.168.10.226 广播 192.168.10.227 利用率 100.0%
链路B-C  (需  2) -> 192.168.10.228/30  可用 192.168.10.229~192.168.10.230 广播 192.168.10.231 利用率 100.0%
剩余未分配: 192.168.10.232 ~ 192.168.10.255 (24 个地址)
```

## 面试高频与速查

**Q：IPv4 首部固定多长？校验和为什么只覆盖首部？** A：20 B（IHL=5），最大 60 B（IHL=15，单位为 4 B）。校验和只覆盖首部，因为路由器每跳都要把 TTL 减 1，需要快速重算；若覆盖载荷，核心路由器每跳扫几千字节数据，延迟和算力不可接受。载荷完整性由 L2 FCS、L4 TCP/UDP 校验和与端到端重传保证。

**Q：分片偏移为什么以 8 字节为单位？什么时候分片、在哪里重组？** A：13 bit 偏移若按 1 字节只能覆盖 8191 B，不够；乘 8 后覆盖 65536 B，匹配 16 位总长度。IPv4 路由器在出接口 MTU 小于包长且 DF=0 时可直接分片；所有分片带相同 ID，只在最终目的主机重组。现代 TCP 通常置 DF=1，用 PMTUD 探测路径 MTU。

**Q：IPv4 校验和怎么算？TTL 变化时为什么要增量更新？** A：校验和字段置 0，首部按 16 位大端字累加，进位回卷，再按位取反。接收端把含校验和的所有字相加并回卷，应为 `0xffff`（取反为 0）。TTL 减 1 只需对校验和做增量更新 `HC' = ~(~HC - 0x0100)`，不必每跳重算整段首部。

**Q：CIDR 和最长前缀匹配是什么？路由聚合有什么风险？** A：CIDR 用“IP/前缀长度”表示任意连续地址块；LPM 在多个匹配前缀里选最长（最具体）的那条。路由聚合能压缩路由表，但聚合块可能包含不属于自己的地址，造成“流量被吸过来却无处可去”；因此聚合要精确、边界要配黑洞路由或明细兜底。

**Q：给一个 /24 划分科室子网，步骤是什么？为什么必须从大到小？** A：算出每个需求加 2 后的最小 2 的幂作为块大小，按块大小降序排列，从低地址开始、每次按块大小对齐分配；小块先分会破坏大块的连续对齐空间，导致大子网只能后移、留下不可用碎片。点对点链路可用 /30，RFC 3021 下可用 /31。

**Q：ping 通但服务连不上，怎么排查？** A：ping 只测 IP/ICMP 可达，不证明端口在听。依次查：本机路由与目标是否走对网关；目标端口是否监听（`ss -lntp`）；中间防火墙/安全组是否放行该端口；`tcpdump` 看 SYN 是否到达、有无 RST 或静默丢弃；若只有大包失败，再查 MTU/PMTUD。

**Q：traceroute 中间某跳 `* * *` 一定是故障吗？** A：不一定。路由器常对 ICMP Time Exceeded 限速或禁发，但数据面转发正常。判断标准：后续跳是否仍能正常显示并最终到达目标；若从某跳起一直星号且业务不通，才考虑黑洞、ACL 或路由问题。可换 TCP traceroute（`-T -p 443`）或 `mtr` 交叉验证。

**Q：IPv6 为什么敢删首部校验和与分片字段？地址怎么压缩？** A：L2 CRC 拦住链路误码，L4 校验和用伪首部覆盖 IPv6 源/目的地址，端到端仍可发现错误；路由器不再分片、也不再每跳重算校验和，转发更简单。压缩规则：每组可去前导零；连续全零组用 `::` 代替且全地址只能出现一次；例如 `2001:db8::1`。

**Q：对称型 NAT 为什么打洞失败？WebRTC 怎么办？** A：对称 NAT 按“内网 IP/端口 + 目标 IP/端口”四元组分配映射，换个目标就换公网端口；STUN 看到的端口对端打不进来。WebRTC 用 ICE 同时尝试 STUN 直连与 TURN 中继，失败就回退 TURN；IPv6 直连或端口预测可提高成功率，但运营商级 CGNAT 往往无法预测。

**一句话记住：**

- 首部校验和只保护首部，因为 TTL 每跳都在变；载荷交给 L2/L4。
- 分片偏移以 8 字节为单位，重组只在目的主机，DF=1 靠 PMTUD 探路。
- 掩码决定“谁和我在同一网段”，LPM 决定“明细优先、默认兜底”。
- VLSM 从大到小、2 的幂对齐；先分小块必留碎片。
- IPv6 没有广播、没有首部校验和、路由器不分片，`::` 全地址只用一次；对称 NAT 按目标换端口，P2P 失败是映射模型决定的，不是“网不好”。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| SSH/HTTPS 握手成功，但一传输大文件或复杂页面就卡死（PMTUD 黑洞） | 隧道/VPN 降低了路径真实 MTU（如 PPPoE 1492 B），同时中间防火墙粗暴屏蔽了 ICMP Type 3 Code 4 | 抓包验证大包无响应；防火墙必须放行 ICMP Fragmentation Needed，或在出口路由器配置 TCP MSS Clamping |
| `traceroute` 第 5 跳出现 `* * *`，以为该运营商机房断网 | 路由器控制面对 ICMP 超时回复限速或禁发，数据转发本身未受影响 | 观察后续跳数是否正常且延迟稳定；真正故障表现为从某跳开始直至末尾全部 `* * *` 且业务不通 |
| 计算 IPv6 缩写时写成 `2001::db8::1` | 违反 RFC 5952 规定：`::` 在单个 IPv6 地址中最多只能出现一次，否则解析存在歧义 | 将最长一段连续零缩写为 `::`，其余全零组保留单个 `0` |
| 两台处于家庭宽带后的设备 WebRTC 视频延迟很高且服务器带宽爆满 | 至少一方位于运营商级对称型 NAT（CGNAT）后，UDP 打洞失败退化到了 TURN 中继 | 检测 NAT 类型（如 STUN 探测）；部署就近 TURN 节点或优先启用 IPv6 端到端直连 |
| 同网段两台主机互相不通，但都能 ping 通网关 | 一端掩码写错，把对方判成跨网段，包发给了网关，而网关没有回到对方的回程路由 | `ip -br addr` 对比两端掩码；`ip route get` 看是否误走网关；修正掩码或补静态路由 |
| 双栈服务偶发连接超时，IPv4 正常 | DNS 返回 AAAA 但 IPv6 路由/防火墙未通；客户端优先尝试 IPv6 后超时回退 | `dig AAAA`、`ip -6 route`、`curl -6`/`curl -4` 对比；修复 IPv6 路由与防火墙，确认 happy eyeballs 行为 |
| `ping` 目标 IP 通，但 `curl` 访问端口超时 | ICMP 可达不代表 TCP 端口监听或被放行 | 目标机 `ss -lntp` 看监听；逐跳查 ACL/安全组；在两端 `tcpdump` 看 SYN 与 RST/无响应 |
| NAPT 环境下长连接隔一段时间就断 | NAT 会话表项超时（常见 UDP/TCP idle timeout），或端口耗尽 | 应用层心跳/keepalive 续期；检查 NAT 设备的超时配置与端口使用量；必要时换长连接策略或 IPv6 |

### 排错命令与定位步骤

以下命令以 Linux 为例；Windows 可用 `ipconfig`、`route print`、`tracert`、`Test-NetConnection`，macOS 有 `ifconfig`、`netstat -rn`、`traceroute`。

**第 1 步：确认本机地址、掩码与路由**

```bash
# 看地址/掩码/接口状态；确认目标同网段还是走网关
ip -br addr
ip route show
ip route get 203.0.113.10
```

示例输出：

```text
eth0             UP             192.168.1.20/24
default via 192.168.1.1 dev eth0
203.0.113.10 via 192.168.1.1 dev eth0 src 192.168.1.20
```

`ip route get` 的输出会直接告诉你源地址、出接口与下一跳；如果目标被误判为直连（`dev eth0` 而非 `via`），先检查掩码。

**第 2 步：看路径与逐跳延迟**

```bash
# tracepath 会显示路径 MTU；没有就 traceroute -n；更持续观察用 mtr
tracepath 203.0.113.10
# 或
traceroute -n 203.0.113.10
mtr -rc 20 203.0.113.10
```

示例输出（节选）：

```text
 1?: [LOCALHOST]                      pmtu 1500
 1:  192.168.1.1                       1.102ms
 2:  10.0.0.1                          3.428ms
 3:  203.0.113.10                      8.201ms reached
```

如果 `pmtu` 小于 1500（例如 1492/1400），大包就要小心；如果从某跳开始延迟高但丢包为 0，多是绕路或跨运营商互联；如果某跳开始持续丢包且后续也丢，才考虑链路拥塞/故障。

**第 3 步：验证 PMTUD / 大包**

```bash
# Linux：-M do 置 DF，-s 是 ICMP 载荷大小；1472 + 20 IP + 8 ICMP = 1500
ping -M do -s 1472 203.0.113.10
ping -M do -s 1400 203.0.113.10

# Windows 用: ping -f -l 1472 203.0.113.10
# macOS 用:   ping -D -s 1472 203.0.113.10
```

若 1472 失败、1400 成功，说明路径 MTU 在 1428~1500 之间；若所有大包都失败但小包正常，重点查 ICMP Type 3 Code 4 是否被丢弃。修复方向是放行 ICMP、调低接口 MTU 或配置 MSS Clamping。

**第 4 步：抓包确认分片、TTL 与 ICMP**

```bash
# -vv 打印 TTL、ID、DF、offset、proto 等；同时看 ICMP 差错
sudo tcpdump -nn -vv -c 10 'icmp or (ip and host 203.0.113.10)' 2>/dev/null
```

示例输出（节选）：

```text
IP (tos 0x0, ttl 64, id 12345, offset 0, flags [DF], proto ICMP (1), length 84)
    192.168.1.20 > 203.0.113.10: ICMP echo request, id 1, seq 1, length 64
IP (tos 0x0, ttl 63, id 12346, offset 1480, flags [none], proto UDP (17), length 1500)
```

`flags [DF]` 表示不允许分片；`offset 1480`（实际显示为字节偏移）说明这是分片；若看到 `ICMP 203.0.113.10 unreachable - need to frag (mtu 1400)`，就是 PMTUD 的关键证据。注意 tcpdump 常因校验和卸载显示 `bad cksum`，以 `ethtool -S` 与业务现象为准。

**第 5 步：IPv6 专项检查**

```bash
ip -6 addr show scope global
ip -6 route show
ip -6 route get 2606:4700:4700::1111
curl -6 -sS -o /dev/null -w 'ipv6 http=%{http_code}\n' https://example.com/
curl -4 -sS -o /dev/null -w 'ipv4 http=%{http_code}\n' https://example.com/

# 对比 AAAA 与 A 记录，确认客户端为什么会优先尝试 IPv6
dig +short AAAA example.com
dig +short A example.com
```

示例输出（实际地址随站点解析变化）：

```text
2606:2800:220:1:248:1893:25c8:1946
93.184.216.34
```

IPv6 不通时，先确认是否有全局地址和默认路由，再查防火墙是否放行 ICMPv6（NDP 依赖 ICMPv6，粗暴屏蔽会直接导致邻居发现失败）。

### 工程实践建议

- **地址规划先于分配**：给每个 VPC/机房留出增长空间，避免业务网段与容器/办公网重叠；用 IPAM 或至少一张表记录 CIDR、网关、VLAN/VPC、负责人。
- **不要屏蔽 PMTUD 依赖的 ICMP**：至少放行 Type 3 Code 4（IPv4）与 ICMPv6 Packet Too Big；同时在出口做 TCP MSS Clamping，避免依赖客户端探测。
- **MTU 全链路一致或显式降级**：隧道/VPN 入口按封装开销设置接口 MTU，测试时用 `ping -M do` 验证最大可通包，不要只看小包。
- **NAT 与长连接**：UDP 打洞/中继策略要按 NAT 类型设计；长连接加应用层心跳；出口 NAT 关注端口使用量与超时。
- **IPv6 当作一等公民**：监控 AAAA、IPv6 路由与防火墙，别让“双栈”变成“IPv4 单栈 + 偶发超时”。
- **排障顺序固定**：本机地址/掩码 → 路由 → 邻居/NAT → 防火墙/端口 → 抓包。先证明包到了哪一跳，再讨论“服务有没有问题”。
- **理解“ping 通”的边界**：ICMP 可达只是 IP 层证据；服务可用性要测端口与应用层，别用 ping 下结论。

## 实战小任务：设计并自动校验一个 /24 VLSM 方案

**目标**（15–30 分钟）：给 `192.168.50.0/24` 规划 6 个子网（研发 90 台、市场 40 台、行政 20 台、访客 10 台、链路 A-B 2 个接口、链路 B-C 2 个接口），用 Python 自动分配并校验“无重叠、2 的幂对齐、网关/广播正确”，最后解释为什么这个顺序不能乱。

**步骤**：

1. 运行下面的 Python 脚本（仅标准库 `ipaddress`）。它按需求降序分配，并自动检查重叠与对齐。

```python
import ipaddress


def plan_vlsm(base_cidr: str, needs: list[tuple[str, int]]) -> None:
    """按需求降序做 VLSM 分配，并校验对齐、重叠、剩余空间。"""
    base = ipaddress.ip_network(base_cidr, strict=True)
    cur = int(base.network_address)
    end = int(base.broadcast_address)
    rows = []

    for name, hosts in sorted(needs, key=lambda x: -x[1]):
        # 块大小：不小于 hosts + 2（网络号 + 广播）的最小 2 的幂
        host_bits = (hosts + 1).bit_length()
        block = 1 << host_bits
        # 对齐到块大小的整数倍
        if cur % block:
            cur = (cur // block + 1) * block
        if cur + block - 1 > end:
            raise ValueError(f"地址空间不足: {name} 需要 {block} 个地址")
        net = ipaddress.ip_network((cur, 32 - host_bits), strict=True)
        rows.append((name, hosts, net, cur + 1, cur + block - 2, cur + block - 1))
        cur += block

    print(f"=== {base_cidr} VLSM 方案 ===")
    for name, hosts, net, first, last, bcast in rows:
        usable = net.num_addresses - 2
        util = hosts / usable * 100 if usable else 0.0
        print(f"{name:6s} 需 {hosts:3d} 台 -> {str(net):18s} "
              f"可用 {ipaddress.IPv4Address(first)} ~ {ipaddress.IPv4Address(last):15s} "
              f"广播 {ipaddress.IPv4Address(bcast):15s} 利用率 {util:5.1f}%")

    nets = [r[2] for r in rows]
    overlaps = sum(
        1 for i in range(len(nets)) for j in range(i + 1, len(nets)) if nets[i].overlaps(nets[j])
    )
    misaligned = sum(1 for n in nets if int(n.network_address) % n.num_addresses != 0)
    print(f"校验: 重叠 {overlaps} 组, 未对齐 {misaligned} 个")
    if cur <= end:
        remain = end - cur + 1
        print(f"剩余: {ipaddress.IPv4Address(cur)} ~ {ipaddress.IPv4Address(end)} ({remain} 个)")
    else:
        print("剩余: 0 个")


if __name__ == "__main__":
    requests = [
        ("研发部", 90),
        ("市场部", 40),
        ("行政部", 20),
        ("访客", 10),
        ("链路A-B", 2),
        ("链路B-C", 2),
    ]
    plan_vlsm("192.168.50.0/24", requests)
```

2. 对照手算结果，确认每个子网的块大小：90→128、40→64、20→32、10→16、2→4、2→4，最后剩余 8 个地址（`/29`）。
3. 尝试把 `("访客", 10)` 调到列表最前面再运行，观察输出变化；再故意把 `requests` 里加一个 130 台的需求，观察报错信息。

**预期输出**：

```text
=== 192.168.50.0/24 VLSM 方案 ===
研发部    需  90 台 -> 192.168.50.0/25    可用 192.168.50.1 ~ 192.168.50.126  广播 192.168.50.127  利用率  71.4%
市场部    需  40 台 -> 192.168.50.128/26  可用 192.168.50.129 ~ 192.168.50.190  广播 192.168.50.191  利用率  64.5%
行政部    需  20 台 -> 192.168.50.192/27  可用 192.168.50.193 ~ 192.168.50.222  广播 192.168.50.223  利用率  66.7%
访客     需  10 台 -> 192.168.50.224/28  可用 192.168.50.225 ~ 192.168.50.238  广播 192.168.50.239  利用率  71.4%
链路A-B  需   2 台 -> 192.168.50.240/30  可用 192.168.50.241 ~ 192.168.50.242  广播 192.168.50.243  利用率 100.0%
链路B-C  需   2 台 -> 192.168.50.244/30  可用 192.168.50.245 ~ 192.168.50.246  广播 192.168.50.247  利用率 100.0%
校验: 重叠 0 组, 未对齐 0 个
剩余: 192.168.50.248 ~ 192.168.50.255 (8 个)
```

**验收标准**：脚本输出与上表一致；能解释“为什么 90 台需要 `/25` 而不是 `/26`”“为什么 `/30` 只放 2 个可用地址”；能说明把访客 `/28` 提前会怎样破坏后续对齐（对照脚本输出）；能说出剩余 8 个地址可继续划一个 `/29`。

**可选扩展**：给研发部再加 30 台（共 120 台，仍可放 `/25`），假设研发扩到 130 台，说明需要怎么调整；或把方案改成 IPv6 `2001:db8:50::/48`，给 6 个部门各切一个 `/64`，说明地址数量与对齐方式的变化；再用 `ipcalc`（若已安装）复核其中一个子网。

## 本章小结

- **IPv4 首部**：固定 20 B，IHL 以 4 B 为单位；校验和只覆盖首部，TTL 每跳减 1、校验和可增量更新；Protocol 告诉 L3 把载荷交给谁。
- **分片**：偏移单位为 8 B，分片只在目的主机重组；DF=1 时依赖 PMTUD，ICMP Type 3 Code 4 被丢会造成“大包卡死、小包正常”。
- **CIDR 与 LPM**：前缀长度决定地址块大小；LPM 选最长匹配，等价于“明细优先于汇总、汇总优先于默认”。路由聚合要精确，防止吸走不属于自己的流量。
- **VLSM**：需求加 2 后取最小 2 的幂作为块大小；从大到小分配、按块对齐；点对点链路用 `/30`（RFC 3021 可用 `/31`）。
- **ICMP/NAT/IPv6**：Ping 只测 IP 可达，Traceroute 靠 TTL 递增与 ICMP 差错；NAT 按映射类型决定打洞难度，对称型常需 TURN；IPv6 无广播、无首部校验和、路由器不分片，`::` 全地址只用一次。
- **遇到问题查哪里**：`ip -br addr` 看掩码、`ip route get` 看出接口、`tracepath` 看路径与 PMTU、`tcpdump -vv` 看 DF/offset/ICMP；大包问题优先查 PMTUD 与 MSS。

现在我们已经理解单个 IP 包的格式与子网划分，下一章第 4 章将回答网络层最核心的算法问题：**全世界数十万台路由器究竟如何协作算出那张转发表？**我们将手推 Dijkstra 与 Bellman-Ford，并拆解 OSPF 与支撑整个互联网商业骨架的 BGP 协议。

## 动手练习与思考题

1. **嵌套分片计算**：若一个总长为 3000 B（20 B 首部 + 2980 B 载荷）的 IPv4 分组先经过 MTU=1500 B 链路分片，随后这几个分片又必须经过一条 **MTU=800 B**（例如某种封装隧道）的链路。请写出最终到达目的主机的全部分片参数（载荷长度、总长、MF、Fragment Offset 字段值）。

<details>
<summary>参考答案与解题思路</summary>

第一级（MTU=1500，最大载荷 1480）：

- 分片 A：载荷 `1480 B`，总长 `1500 B`，MF=1，偏移 `0`（字节 0~1479）。
- 分片 B：载荷 `1480 B`，总长 `1500 B`，MF=1，偏移 `185`（字节 1480~2959）。
- 分片 C：载荷 `20 B`，总长 `40 B`，MF=0，偏移 `370`（字节 2960~2979）。

第二级（MTU=800，单片最大载荷 $\lfloor (800-20)/8 \rfloor \times 8 = 97 \times 8 = 776\text{ B}$）。切记分片再次分裂时**继承原分片的 MF 与起始偏移**：

- A1：载荷 `776 B`，总长 `796 B`，MF=`1`，字节偏移 `0` → Offset=`0`
- A2：载荷 `704 B`，总长 `724 B`，MF=`1`，字节偏移 `776` → Offset=`97`
- B1：载荷 `776 B`，总长 `796 B`，MF=`1`，字节偏移 `1480` → Offset=`185`
- B2：载荷 `704 B`，总长 `724 B`，MF=`1`，字节偏移 `2256` → Offset=`282`
- C：载荷 `20 B`，总长 `40 B`，MF=`0`，字节偏移 `2960` → Offset=`370`

总计 5 个分片，载荷和 $776+704+776+704+20 = 2980\text{ B}$，严丝合缝！注意原分片 C 已是最后一片（MF=0），再次经过小 MTU 时因 20 B 小于 776 B，不再分裂。

</details>

2. **VLSM 反面教材分析**：若有人不按降序，先把 `192.168.10.0/24` 的 `192.168.10.0/30` 分给了链路 A-B，接下来想给研发部分配一个容纳 100 台主机的 `/25` 子网，请问还能否从 `.0` 开始分配？最终最多还能切出几个 `/25`？

<details>
<summary>参考答案与解题思路</summary>

`192.168.10.0/25` 要求整个 `0 ~ 127` 范围连续空闲，但 `.0 ~ .3` 已被链路 A-B 占用，所以**前一半（`.0 ~ .127`）被切碎**，无法再划分出一个 `/25`。研发部被迫挪到下半区 `192.168.10.128/25`。原本能放下两个 `/25` 的 `/24` 地址块，现在最多只能切出 **1 个 `/25`**，剩余 `.4 ~ .127`（124 个地址）被碎化为 `/30`, `/29`, `/28`, `/27`, `/26` 一堆零碎块。这就是 VLSM 必须降序分配并保持 2 的幂对齐的原因。

</details>

3. **路由汇聚**：某企业拥有 4 个连续子网 `172.16.16.0/24`、`172.16.17.0/24`、`172.16.18.0/24`、`172.16.19.0/24`，若要向核心路由器通告一条聚合后的超级网（Supernet）CIDR 前缀，它是什么？如果再增加一个 `172.16.20.0/24` 呢？

<details>
<summary>参考答案与解题思路</summary>

把第 3 个字节展开为 8 位二进制：

- `16 = 0001 0000`
- `17 = 0001 0001`
- `18 = 0001 0010`
- `19 = 0001 0011`

前 6 位完全相同（`0001 00`），加上前两个字节 16 位，共有 $16 + 6 = 22$ 位相同前缀，故精确汇聚为 **`172.16.16.0/22`**。

如果再加入 `20 = 0001 0100`，共同前缀会缩短到 21 位（`172.16.16.0/21`），但它会顺带囊括不属于你的 `21, 22, 23` 三个网段！因此不能盲目合并，只能通告两条路由：`172.16.16.0/22` 和 `172.16.20.0/24`。工程上可以把 `172.16.20.0/22` 配成黑洞/丢弃路由兜底，避免未分配地址被错误吸引流量。

</details>

4. **IPv6 为何敢删掉首部校验和？** 如果在物理线路上某个比特翻转刚好改动了 IPv6 数据包的目的地址，没有 L3 校验和难道不会把包送到错误机器上吗？

<details>
<summary>参考答案与解题思路</summary>

两道防线兜底：第一，每一跳的 **L2 数据链路层**都有强得多的 **CRC-32（FCS）**，在物理线路上翻位的数据帧在进入路由器时就会被直接丢弃；第二，端到端 **L4 传输层（TCP/UDP）**的校验和包含一个**伪首部（Pseudo-header）**，将 IPv6 的源地址、目的地址、载荷长度和 Next Header 全部纳入计算——一旦包被误递到错误主机或路由器内部内存翻转了目的地址，接收端 TCP/UDP 校验必然失败并丢包！去掉 IPv6 首部校验和不仅没有牺牲可靠性，还省下了核心路由器每跳重算校验的昂贵开销。

补充：IPv6 路由器也不做分片，路径 MTU 不足时由源端按 PMTUD/ICMPv6 Packet Too Big 调整分片扩展头；这让转发路径更简单，代价是路径 MTU 发现机制必须工作正常。

</details>
