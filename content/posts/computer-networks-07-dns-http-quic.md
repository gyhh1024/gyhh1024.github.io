---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 7
series_title: 计算机网络
tags: [DNS解析, HTTP/2, QUIC, HTTP/3]
title: 计算机网络 07 · 应用层核心：DNS、HTTP/1.1→2→3 与 QUIC
summary: 用程序员视角拆 DNS、HTTP/2、HTTP/3 与 QUIC：实测解析与建连、分帧压缩、0-RTT 与连接迁移；配报文编解码代码、CDN 排错和面试速查，学完能定位 DNS 慢与队头阻塞。
---

## 本章目标与前置知识

第 1~6 章搭好了从比特波形到可靠字节流的整套基础设施，这一章站到协议栈顶端——**应用层**。理解现代 Web 协议演进不需要死记几十条特性清单，只需紧扣一条主线：**如何干掉每一代协议里的延迟与队头阻塞（Head-of-Line Blocking）**。读完本章，你应该能做到：

- 能用 `dig`、`dig +trace`、`curl -w` 定位一个请求慢在 DNS、建连、TLS 还是服务端处理，能读懂 TTL、CNAME 与 CDN 调度结果。
- 能讲清 DNS 递归与迭代的分工、常见记录类型、UDP 512 B 与 TCP 回退条件，以及 ECS 如何修正 CDN 调度。
- 能解释 HTTP/1.1 的应用层队头阻塞、HTTP/2 的二进制分帧与 HPACK、HTTP/3 如何用 QUIC 的独立流彻底绕开跨流阻塞。
- 能验证线上服务是否真的协商了 HTTP/2 或 HTTP/3，能判断 gRPC 流量为什么全打到一个 Pod 上并给出改法。
- 面试能答 HTTP/2 与 HTTP/3 的区别、QUIC 为什么基于 UDP、0-RTT 的重放风险、WebSocket 与 gRPC 怎么选。
- 能读懂或写出 DNS 报文编解码、HPACK 压缩估算的小脚本，理解协议字段而不是只会调库。

**前置知识**：第 5 章 TCP 三次握手与 UDP 无连接特性、第 6 章 RTO 与重传二义性概念；会写基本 Socket/HTTP 客户端代码即可。

## 程序员视角：这章用在哪

做 Web 后端、网关或前端时，这章决定你能否把一个「慢」字拆成可行动的数字。一个 HTTPS 请求的耗时可以拆成 DNS 解析、TCP 建连、TLS 握手、首字节时间（TTFB）和内容下载；`curl -w` 会把前四项直接打出来。常见结论是：DNS 慢先查缓存与解析器，建连慢查 RTT/丢包与队列，TLS 慢查版本与证书链，TTFB 慢往后端慢查询和下游 RPC 查。同样，CDN 接入、`CNAME` 切换、TTL 设置、`Alt-Svc` 灰度上线 HTTP/3，都是这一章的直接应用。gRPC 微服务里「10 个 Pod 只有 1 个在干活」的经典事故，根因也在 HTTP/2 的多路复用与四层负载均衡的错配。

客户端与移动端更关心弱网。HTTP/2 在 1% 丢包下就可能整条连接冻结，HTTP/3 把流隔离到 QUIC 里；手机切 Wi-Fi/5G 时，TCP 四元组一变连接就断，QUIC 的 Connection ID 能让会话继续。音视频、在线协作、行情推送则要在 WebSocket、SSE、gRPC 流和 HTTP/3 之间选型：谁负责实时、谁负责可读、谁负责协议契约，都要结合浏览器、网关、CDN 的实际支持来定。

面试层面，应用层题往往从「输入 URL 到页面渲染」展开：DNS 怎么查、HTTP/1.1 有什么问题、HTTP/2 怎么多路复用、HTTP/3 为什么用 UDP、0-RTT 有什么风险。能把「协议演进 = 逐层消灭队头阻塞」这条主线讲顺，比背特性列表更有区分度。

- **做后端 / 网关 / 前端**：会看 `curl -w` 阶段耗时、`dig` 的 TTL/CNAME、`Alt-Svc` 头；会用 `--resolve` 绕过 DNS 做对照实验。
- **做微服务 / 服务网格**：理解 gRPC 基于 HTTP/2 单连接，四层 LB 会失效；知道 Envoy/Nginx 的 L7 代理与客户端负载均衡方案。
- **做移动端 / 实时应用**：理解弱网队头阻塞、连接迁移、0-RTT 限制；能在 WebSocket、SSE、gRPC 流之间做选型。
- **做 CDN / DNS 运维**：理解递归/迭代、TTL、CNAME、ECS 与 CDN GSLB 的配合，能定位「调度到错误机房」的问题。
- **可以先跳过**：DNS 报文里每一位的布局、HPACK 61 项静态表的逐项编号、QUIC 帧的精确格式、0-RTT 的密钥派生细节。需要写协议栈或深度排障时，再回来看折叠块和 RFC。

## DNS 分层架构、查询链路与 CDN 调度

人类记不住 `93.184.216.34`，却记得住 `www.example.com`。**DNS（Domain Name System）**是一个全球分布式、层级缓存的键值数据库，运行在端口 **`53`** 上，同时支持 UDP 与 TCP。

```svg
<!-- caption: 图 7-1：DNS 递归 + 迭代混合解析全链路与 CDN（GSLB/CNAME）就近调度流程 -->
<svg viewBox="0 0 760 282" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr7" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr7t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr7g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="282" rx="10" fill="var(--svg-bg)"/>

  <!-- Client -->
  <rect x="24" y="106" width="110" height="66" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="79" y="132" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">浏览器 / OS</text>
  <text x="79" y="150" fill="var(--svg-muted)" font-size="10" text-anchor="middle">查缓存 / hosts</text>

  <!-- Local Resolver -->
  <rect x="206" y="96" width="136" height="86" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="274" y="124" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">本地递归解析器</text>
  <text x="274" y="142" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">Local DNS / 1.1.1.1</text>
  <text x="274" y="160" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">按 TTL 缓存减轻根压力</text>

  <!-- Recursive query arrow -->
  <line x1="134" y1="128" x2="202" y2="128" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr7)"/>
  <text x="168" y="118" fill="var(--svg-accent)" font-size="10" font-weight="bold" text-anchor="middle">① 递归查询</text>
  <line x1="202" y1="152" x2="138" y2="152" stroke="var(--svg-green)" stroke-width="1.8" stroke-dasharray="4 2" marker-end="url(#arr7g)"/>
  <text x="168" y="168" fill="var(--svg-green)" font-size="9.5" text-anchor="middle">⑧ 最终 IP</text>

  <!-- Iterative targets on right -->
  <rect x="444" y="28" width="150" height="48" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="519" y="49" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">根域名服务器 (.)</text>
  <text x="519" y="65" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">全球 13 组 Anycast 集群</text>

  <rect x="444" y="114" width="150" height="48" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="519" y="135" fill="var(--svg-teal)" font-size="11.5" font-weight="bold" text-anchor="middle">顶级域 TLD (.com)</text>
  <text x="519" y="151" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">指向 example.com 权威 NS</text>

  <rect x="444" y="200" width="150" height="54" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="519" y="222" fill="var(--svg-green)" font-size="11.5" font-weight="bold" text-anchor="middle">权威 DNS / CDN GSLB</text>
  <text x="519" y="240" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">CNAME + 按源IP/ECS调度</text>

  <!-- Iterative arrows -->
  <line x1="342" y1="112" x2="440" y2="52" stroke="var(--svg-teal)" stroke-width="1.7" marker-end="url(#arr7t)"/>
  <text x="384" y="70" fill="var(--svg-teal)" font-size="9.5" text-anchor="middle">② 问根 ③ 回 TLD</text>

  <line x1="342" y1="138" x2="440" y2="138" stroke="var(--svg-teal)" stroke-width="1.7" marker-end="url(#arr7t)"/>
  <text x="392" y="130" fill="var(--svg-teal)" font-size="9.5" text-anchor="middle">④ 问 TLD ⑤ 回 NS</text>

  <line x1="342" y1="164" x2="440" y2="224" stroke="var(--svg-teal)" stroke-width="1.7" marker-end="url(#arr7t)"/>
  <text x="386" y="210" fill="var(--svg-teal)" font-size="9.5" text-anchor="middle">⑥ 问权威 ⑦ 回 A</text>

  <!-- CDN Edge Nodes -->
  <rect x="630" y="176" width="108" height="36" rx="6" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="684" y="198" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">华东 CDN 边缘 ✓</text>
  <rect x="630" y="224" width="108" height="36" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="684" y="246" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">北美 CDN 边缘</text>
  <line x1="594" y1="220" x2="626" y2="196" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr7g)"/>
</svg>
```

### 递归 vs 迭代、记录类型与 UDP/TCP 分工

- **递归查询（主机 → Local DNS）**：客户端只发 1 次请求，要求 Local DNS 替它跑完所有查询直到给出最终答案（或 `NXDOMAIN`）。
- **迭代查询（Local DNS → 根/TLD/权威）**：根服务器绝不会替你逐层代查——它只返回下一级 `.com` 的地址，由 Local DNS 依次迭代问下去。各级解析器把结果按 **TTL（生存时间）**缓存，使互联网超过 90% 的域名请求在 Local DNS 缓存中直接命中。
- **常见记录类型**：`A`（IPv4）、`AAAA`（IPv6）、`CNAME`（域名别名，常指向 CDN 调度域）、`NS`（子域授权权威服务器）、`MX`（邮件交换与优先级）、`TXT`（域名归属验证、SPF/DKIM 反垃圾邮件）、`SOA`（区域起始授权与缓存刷新参数）、`PTR`（反向 IP→域名解析）、`SRV`（微服务/端口发现）。
- **UDP 53 与 TCP 53**：常规 DNS 报文短小，用 **UDP 53** 零握手开销最快。但 RFC 1035 限制经典 UDP 响应不超过 **512 B**（扩展 EDNS0 后通常放宽至 1232 B 防分片）；一旦响应置位截断标志 `TC = 1`（如包含大量记录或 DNSSEC 签名）或进行主从区域传送（AXFR），客户端立即自动回退 **TCP 53**。
- **CDN 调度链路**：企业把 `img.example.com` 的 `CNAME` 指向 CDN 服务商域名；当 Local DNS 迭代到达 CDN 的权威 GSLB 时，GSLB 根据 **Local DNS 的来源 IP**（或 **EDNS Client Subnet, ECS** 附带的用户子网前缀）判断运营商与地理位置，返回延迟最低、负载健康的那台边缘节点 IP。

注意「用户在哪」与「Local DNS 在哪」不是一回事。用户手动把 DNS 改成海外公共解析器时，CDN 看到的查询源 IP 是解析器的出口 IP，可能把用户调度到海外边缘节点。ECS 就是为了在保护隐私的前提下把用户子网前缀带给权威 DNS，修正这类调度偏差。

### 用 `dig` 看一次真实解析

```bash
# 1) 只看最终 A 记录与 TTL（+noall +answer 去掉噪声）
dig example.com A +noall +answer

# 2) 从根服务器开始逐级迭代，观察 . → com. → example.com 的 NS 链
dig +trace example.com A | tail -20

# 3) 绕过本机缓存，直接问指定解析器
dig @1.1.1.1 example.com A +short
dig @8.8.8.8 example.com A +short

# 4) 查 CNAME 链（以 www.github.com 为例）与强制 TCP 查询
dig www.github.com CNAME +noall +answer
dig example.com A +tcp +noall +answer
```

示例输出（NS、IP 与 TTL 会随域名、CDN 调度和时间变化；这里用演示值展示结构）：

```text
$ dig example.com A +noall +answer
example.com.		3600	IN	A	203.0.113.10

$ dig +trace example.com A | tail -20
.			518400	IN	NS	a.root-servers.net.
...
com.			172800	IN	NS	a.gtld-servers.net.
...
example.com.		172800	IN	NS	ns1.example.net.
...
example.com.		3600	IN	A	203.0.113.10
```

读法：`+trace` 从根开始，逐级拿到下一层 NS，最后向权威服务器问到 A 记录；`TTL` 是各层缓存允许保存的秒数。如果两次 `dig` 返回不同 IP 且 TTL 很短，通常是 CDN/GSLB 在做就近调度或故障切换。

### DNS 指针压缩：为什么一条响应能塞进 512 B

DNS 报文的域名采用「长度前缀 + 标签」的编码，`www.example.com` 会写成 `03 w w w 07 e x a m p l e 03 c o m 00`。如果每条 Answer 都重复完整域名，报文会迅速膨胀，于是 RFC 1035 允许用 2 字节指针（高两位为 `11`）指向前文出现过的后缀。指针能指向报文内任意 14 位偏移，因此最多覆盖 16,383 字节的位置。完整的偏移计算和「`0xC0 0x10` 为什么解出 `example.com`」放在折叠块里。

<details>
<summary>数学推导（可选看）：DNS 指针压缩的 14 位偏移与报文长度账本</summary>

DNS 名字里每个标签前有 1 字节长度（0~63），以 0 字节结尾。遇到指针字节时，高两位 `11` 表示压缩指针，低 14 位是跳转偏移：

$$
\text{offset} = ((b_1 \mathbin{\&} 0x3F) \ll 8) \;|\; b_2
$$

因为高 2 位被协议占用，偏移最大为 $2^{14} - 1 = 16{,}383$ 字节，也就是指针只能指向报文内前 16 KB 的位置。报文本身受 UDP 512 B（经典）或 EDNS0 的 1232 B 左右限制，所以 14 位偏移完全够用。

**例子**：偏移 12 处开始存放：

```text
0x0C: 03 77 77 77 07 65 78 61 6d 70 6c 65 03 63 6f 6d 00
```

即 `www.example.com.`。另一条 Answer 的 Name 写成 `0xC0 0x10`：

- 高两位 `11` 说明是指针；低 14 位为 `0x0010 = 16`。
- 从偏移 12 逐字节数：`12` 的 `03` 是 `www` 的长度，`13..15` 是 `www`，`16` 的 `07` 正是 `example` 的长度，后续接 `com` 和结尾 `00`。
- 因此跳转到 16 后解出的名字是 `example.com.`——它复用了前一个域名的**后缀**，省掉了重复的 `example.com` 字节。

这也是为什么压缩指针不能「向前跳」到尚未出现的名字，以及解析器必须记录「是否已经跳转过」以避免死循环。原始响应报文到底有没有超 512 B，还要看是否带 DNSSEC 签名等大字段；此时服务器会置 `TC=1`，客户端改走 TCP 重新查询。

</details>

## 从 HTTP/1.1 到 HTTP/2 与 HTTP/3：消灭队头阻塞的三场战役

```svg
<!-- caption: 图 7-2：HTTP/1.1、HTTP/2（单 TCP 多路复用）与 HTTP/3（QUIC 独立流）架构与队头阻塞对比 -->
<svg viewBox="0 0 760 286" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="286" rx="10" fill="var(--svg-bg)"/>

  <!-- 3 Columns -->
  <!-- Col 1: HTTP/1.1 -->
  <rect x="20" y="20" width="224" height="248" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="132" y="44" fill="var(--svg-rose)" font-size="13" font-weight="bold" text-anchor="middle">HTTP/1.1（Keep-Alive）</text>
  <text x="132" y="62" fill="var(--svg-muted)" font-size="10" text-anchor="middle">单连接串行 FIFO · 应用层队头阻塞</text>

  <rect x="38" y="80" width="188" height="44" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="132" y="100" fill="var(--svg-rose)" font-size="11" font-weight="bold" text-anchor="middle">请求 A（慢查询堵死队首）</text>
  <text x="132" y="116" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">B、C 即使已算完也只能排队干等！</text>
  <rect x="38" y="132" width="188" height="30" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="132" y="151" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">请求 B（阻塞中...）</text>
  <rect x="38" y="170" width="188" height="30" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="132" y="189" fill="var(--svg-muted)" font-size="10.5" text-anchor="middle">请求 C（阻塞中...）</text>

  <rect x="38" y="216" width="188" height="34" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="132" y="237" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">浏览器被迫开 6 条并行 TCP 凑合</text>

  <!-- Col 2: HTTP/2 -->
  <rect x="268" y="20" width="224" height="248" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="380" y="44" fill="var(--svg-amber)" font-size="13" font-weight="bold" text-anchor="middle">HTTP/2（多路复用）</text>
  <text x="380" y="62" fill="var(--svg-muted)" font-size="10" text-anchor="middle">二进制分帧交错 · 仍有 TCP 队头阻塞</text>

  <!-- Interleaved frames -->
  <g font-size="9.5" font-weight="bold" font-family="monospace" text-anchor="middle">
    <rect x="286" y="82" width="42" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="307" y="100" fill="var(--svg-accent)">S1</text>
    <rect x="334" y="82" width="42" height="28" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/><text x="355" y="100" fill="var(--svg-rose)">S3✗</text>
    <rect x="382" y="82" width="42" height="28" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="403" y="100" fill="var(--svg-teal)">S5</text>
    <rect x="430" y="82" width="42" height="28" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="451" y="100" fill="var(--svg-accent)">S1</text>
  </g>
  <text x="380" y="128" fill="var(--svg-muted)" font-size="9.8" text-anchor="middle">所有 Stream 共享同一条 TCP 字节流</text>

  <rect x="286" y="140" width="188" height="60" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="380" y="162" fill="var(--svg-amber)" font-size="11" font-weight="bold" text-anchor="middle">TCP 内核接收缓冲卡死！</text>
  <text x="380" y="180" fill="var(--svg-ink)" font-size="9.8" text-anchor="middle">只丢了 Stream 3 的一个包</text>
  <text x="380" y="194" fill="var(--svg-rose)" font-size="9.8" font-weight="bold" text-anchor="middle">却冻结了 S1 和 S5 等重传！</text>

  <rect x="286" y="216" width="188" height="34" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="380" y="237" fill="var(--svg-ink)" font-size="10.5" text-anchor="middle">单 TCP + TLS 1.3 + HPACK 压缩</text>

  <!-- Col 3: HTTP/3 (QUIC) -->
  <rect x="516" y="20" width="224" height="248" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="628" y="44" fill="var(--svg-green)" font-size="13" font-weight="bold" text-anchor="middle">HTTP/3（基于 QUIC）</text>
  <text x="628" y="62" fill="var(--svg-muted)" font-size="10" text-anchor="middle">UDP 独立流 · 彻底消灭跨流阻塞</text>

  <!-- 3 independent lanes -->
  <rect x="534" y="82" width="188" height="32" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="628" y="102" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">Stream 1：完整交付 ✓ 不受影响</text>

  <rect x="534" y="122" width="188" height="32" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-dasharray="4 2"/>
  <text x="628" y="142" fill="var(--svg-rose)" font-size="10.5" font-weight="bold" text-anchor="middle">Stream 3：丢包✗ 仅本流重传</text>

  <rect x="534" y="162" width="188" height="32" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="628" y="182" fill="var(--svg-green)" font-size="10.5" font-weight="bold" text-anchor="middle">Stream 5：完整交付 ✓ 不受影响</text>

  <rect x="534" y="216" width="188" height="34" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="628" y="237" fill="var(--svg-teal)" font-size="10.5" font-weight="bold" text-anchor="middle">UDP + 内置 TLS 1.3 + CID 迁移</text>
</svg>
```

### HTTP/1.1 的痛点、无状态会话与历史妥协

HTTP/1.1 是纯文本协议，由「起始行 + 键值对首部（以 `\r\n` 换行）+ 空行 `\r\n` + 可选报文体」组成；因为 HTTP 本身是**无状态（Stateless）**协议，服务器默认不记得前后两次请求是否来自同一用户，工业界才在其上叠加出三条经典会话方案：

- **Cookie + 服务端 Session**：浏览器通过 `Set-Cookie` 自动携带随机 `session_id`，服务器在 Redis/内存中查找用户态上下文（易即时吊销，但需集中式存储）。
- **JWT（JSON Web Token）**：服务端用私钥对 `Header.Payload` 做 HMAC/ECDSA 签名发给客户端，后续每次请求自带令牌自证身份，服务端无状态校验即可放行（缺点是一旦签发在过期前难以强制吊销，且体积较大容易加重 HTTP 头部负担）。

在性能层面，HTTP/1.1 默认开启 `Connection: keep-alive` 复用底层 TCP 连接，省去了反复三次握手的开销。但它依然是严格的「一问一答 FIFO 队列」：哪怕浏览器先用 Pipelining 一口气发出了 A、B、C 三个请求，服务器也必须**先完整吐出 A 的响应，才能吐出 B 和 C**。这种**应用层队头阻塞**加上文本头部反复冗余传输（每次都带几百字节 `Cookie` / `User-Agent`），逼得前端工程师发明了「每域名 6 条并行连接、雪碧图、域名分片（Domain Sharding）」等妥协方案。

### HTTP/2：二进制分帧、多路复用与 HPACK 压缩

HTTP/2（RFC 9113）在不改变 `GET/POST`/状态码语义的前提下，在应用层与 TCP 之间插入了**二进制分帧层（Binary Framing Layer）**：

- **9 字节固定帧头**：`Length (24b)` + `Type (8b: DATA/HEADERS/RST_STREAM/SETTINGS/PING...)` + `Flags (8b)` + `R (1b)` + `Stream ID (31b)`。客户端发起的流必须用**奇数 ID**，服务端发起的用**偶数 ID**。
- **真正多路复用**：一个页面上百张图片、CSS、JS 请求被切成带不同 `Stream ID` 的小帧，在**同一条 TCP 连接**上交错收发，谁先准备好就先回谁，彻底终结应用层队头阻塞。
- **HPACK 头部压缩（RFC 7541）**：由三件套构成——**(1) 61 项预置静态表**（如 `:method: GET` 编码为 1 B 索引）；**(2) 按连接维护的 FIFO 动态表**（首次出现的 `cookie` / `user-agent` 写入动态表，后续同连接请求只需发 1~2 B 索引编号）；**(3) 静态规范霍夫曼编码**进一步压缩字面值。典型效果是第二次同类请求头从约 281 B 骤降到约 29 B（压缩率近 90%）。
- **注**：HTTP/2 曾寄予厚望的 *Server Push* 因难以判断浏览器缓存命中率且常浪费带宽，已被 Chrome 等主流浏览器默认移除，实践中改用 `103 Early Hints` 预加载。

### HTTP/2 的阿喀琉斯之踵：TCP 层队头阻塞

图 7-2 中间栏揭露了 HTTP/2 在弱网下的尴尬：虽然应用层互不等待，但底层的 **TCP 内核协议栈只认一条连续有序字节流**。假设并发 10 条流、每条流各占 10 个数据包（共 100 包），随机丢包率为 `p`：

- 在 **HTTP/2 单 TCP** 上，只要这 100 包里**任意 1 个包**丢失，整个连接在内核态都会冻结等待重传，阻塞全部 10 条流，受波及概率约为 `1 - (1 - p)^100`。
- 在 **HTTP/3 独立流**上，每条流只受自己那 10 个包影响，波及概率约为 `1 - (1 - p)^10`。

代入数值对比很惊人：当移动弱网丢包率 `p = 1%` 时，单条 TCP 被卡住的概率高达 **63.4%**，而单流被卡仅 **9.6%**；到了 `p = 2%` 时，HTTP/2 更有 **86.7%** 的概率整条连接停摆，实测加载速度甚至比开 6 条 TCP 的 HTTP/1.1 还慢。概率推导与假设放在折叠块里，面试时能说清「独立丢包假设」比背数字更重要。

<details>
<summary>数学推导（可选看）：HTTP/2 单连接与 HTTP/3 单流的队头阻塞概率</summary>

设每个数据包独立丢失、丢包率为 $p$，且一条流有 $n$ 个包。对 TCP 来说，只要这 $n$ 个包中任意一个丢失，整条连接就要等重传；HTTP/3 的 QUIC 只让该包所属的流等待。于是：

$$
P_{\text{block}} = 1 - (1 - p)^n
$$

HTTP/2 场景下共有 $100$ 个包共享一条 TCP 连接，因此 $n = 100$；HTTP/3 场景下每条流 $n = 10$：

$$
P_{\text{H2}} = 1 - (1-p)^{100}, \qquad P_{\text{H3}} = 1 - (1-p)^{10}
$$

代入不同丢包率：

| 丢包率 $p$ | HTTP/2 整连接阻塞 | HTTP/3 单流受影响 |
| --- | --- | --- |
| 0.1% | 9.5% | 1.0% |
| 1.0% | 63.4% | 9.6% |
| 2.0% | 86.7% | 18.3% |

这个模型是简化版：真实丢包往往成簇（burst），ACK 压缩、重传超时、窗口收缩会放大影响；HTTP/2 流量也可能分布在多条连接上。但「共享一条有序字节流时，任意包丢失都会拖住全部流」的结论是稳健的，也是 HTTP/3 把可靠传输下放到流级别的核心动机。

</details>

### HTTP/3 与 QUIC（RFC 9000 / RFC 9114）：彻底重构传输层

既然问题出在操作系统内核里的 TCP，为什么不直接改 TCP？答案是残酷的现实——**协议僵化（Ossification）**：全球互联网横亘着无数写死老旧固件的防火墙、NAT 和负载均衡器（中间盒 Middlebox），任何不认识的新 TCP 选项或扩展都会被直接丢包。因此 **QUIC 选择构建在 UDP 之上，在用户态重造一套更现代的可靠加密传输层**：

1. **流级独立可靠传输**：丢包只阻塞丢失帧所属的那个 `Stream ID`，其余并行流照常立即向上交付给浏览器解析。
2. **原生内置 TLS 1.3，实现 1-RTT 与 0-RTT 建连**：经典 HTTPS（TCP + TLS 1.2）建连要 3 RTT，TCP + TLS 1.3 也要 2 RTT；QUIC 把传输参数协商与 TLS 1.3 加密握手合二为一，**首次建连只需 1 RTT**；对曾经连过的服务器，更能在第 1 个包里直接带上缓存的 PSK 密钥与幂等请求数据，实现 **0-RTT** 直达。
3. **Connection ID（CID）实现无缝连接迁移与防放大保护**：TCP 用 `(源 IP, 源端口, 目的 IP, 目的端口)` 绑死连接，手机从 Wi-Fi 走出电梯切到 5G 时 IP 一变，所有 TCP 瞬间断开重连。QUIC 用随机 64~160 位 Connection ID 标识连接，换 IP 换端口后只要 CID 匹配即可维持同一会话。不过，为防止攻击者伪造源 IP 诱使服务端把大包流量反射砸向受害者，QUIC 在新路径上强制执行两项安全设计：一是**未验证地址前的 3 倍放大上限**（服务端发出字节数不得超过从该新地址收到字节数的 3 倍），二是交换 **`PATH_CHALLENGE` / `PATH_RESPONSE`** 随机令牌帧确认客户端确实持有新 IP，验证通过后视频通话与大文件下载才丝滑切换。
4. **QPACK 替代 HPACK**：如果继续沿用 HTTP/2 的 HPACK，一旦 Stream 1 的新动态表更新包丢了，Stream 2 引用该动态表下标时依然会发生跨流阻塞。QPACK 专门拆分了单向控制流（Encoder/Decoder Stream）并允许在未确认条目时退回字面编码，堵死最后一块队头阻塞隐患。
5. **单调递增 Packet Number 根除重传二义性**：QUIC 每次重传都换一个全新的、严格递增的包号（帧内另带逻辑流偏移），从源头消灭了第 6 章提到的 TCP 重传 RTT 二义性，让丢包探测与恢复大幅加速。

> [!CAUTION]
> **0-RTT 存在重放攻击（Replay Attack）风险！** 攻击者截获该首包并重复发送给服务端时，服务端在握手完成前可能重复执行该请求。因此 **0-RTT 只允许用于幂等、无副作用的请求（如只读 `GET`）**，严禁携带支付/转账/修改状态的操作。服务端应校验 `Early-Data` 并拒绝非幂等的 0-RTT 请求，按 HTTP 语义返回 `425 Too Early`。

### 用 `curl` 与 `openssl` 验证协议版本

```bash
# 先确认本机 curl 编译了哪些 HTTP 版本
curl -V

# 强制 HTTP/2：看响应首行是不是 HTTP/2
curl -sI --http2 https://www.cloudflare.com | head -1

# 通过 ALPN 看服务端是否接受 h2
openssl s_client -connect www.cloudflare.com:443 -alpn h2 </dev/null 2>/dev/null \
  | grep 'ALPN protocol'

# 服务端启用 HTTP/3 时通常会在响应头里宣告 Alt-Svc
curl -sI https://www.cloudflare.com | grep -i '^alt-svc'

# 若 curl 编译了 HTTP/3：7.88+ 支持 --http3-only，旧版用 --http3
curl --http3-only -sI https://www.cloudflare.com | head -1
```

示例输出（是否支持 HTTP/3 取决于 curl 构建与网络环境）：

```text
HTTP/2 200
ALPN protocol: h2
alt-svc: h3=":443"; ma=86400
HTTP/3 200
```

如果 `curl -V` 里没有 `HTTP3`，不要怀疑服务端，先看客户端构建；如果服务端没有返回 `Alt-Svc`，浏览器通常不会主动升级到 HTTP/3。生产上常见做法是先通过 `Alt-Svc` 灰度放量，并保留 HTTP/2 回退，避免企业网络封禁 UDP 443 时用户完全打不开页面。

## 应用层协议选型：HTTP/REST vs WebSocket vs gRPC

| 维度 | HTTP/1.1 & 2 (REST) | WebSocket（RFC 6455） | gRPC |
| --- | --- | --- | --- |
| 底层传输 | TCP（HTTP/3 为 QUIC） | 借 HTTP `101 Switching Protocols` 升级为 TCP 全双工 | 基于 **HTTP/2**（多路复用单连接） |
| 通信模式 | 请求-响应（单向发起） | 真正的双向实时推送 | 一元、服务端流、客户端流、双向流 |
| 数据格式 | JSON 文本（可读、体积大） | 文本或自定义二进制帧 | **Protobuf** 强类型二进制（省体积、快序列化） |
| 典型场景 | 浏览器/对外开放 API | 在线聊天、协同编辑、行情实时推送 | 后端微服务内部高吞吐 RPC |

补充几个工程判断：

- **浏览器要实时单向推送**（如大模型流式输出、进度、通知），优先考虑 **SSE（Server-Sent Events）**：它跑在普通 HTTP 上，自动重连、文本协议、穿透性好；需要双向低延迟（聊天、协作、游戏）再上 **WebSocket**。WebSocket 也能跑在 HTTP/2 上（RFC 8441 Extended CONNECT），但中间盒兼容性要实测。
- **gRPC 的强项是内部服务 + 强契约 + 流式**，但它的 HTTP/2 长连接会让四层负载均衡失效：L4 只按连接分发，一条连接绑定一个后端 Pod。改法是上 L7 代理（Envoy、Nginx gRPC 代理）或客户端负载均衡（Headless Service + `round_robin`）。
- **对公网开放 API** 通常仍用 REST/JSON，因为可调试、可缓存、生态成熟；内部高吞吐、低延迟才考虑 gRPC。
- **HTTP/3 不是银弹**：它优化建连、队头阻塞、连接迁移和弱网丢包恢复，但后端慢 SQL 的 3 秒不会因此变成 3 毫秒；先分段测量再选优化点。

## 可运行代码：DNS 二进制报文编解码、HPACK 压缩与 HOL 量化

```python
import struct


def build_dns_query(domain: str, tx_id: int = 0x1A2B) -> bytes:
    """按 RFC 1035 构造标准 DNS A 记录查询报文（UDP 载荷）。"""
    # 头部 12B: ID, Flags(RD=1 -> 0x0100), QDCOUNT=1, AN/NS/AR=0
    header = struct.pack("!HHHHHH", tx_id, 0x0100, 1, 0, 0, 0)
    qname = b"".join(bytes([len(label)]) + label.encode("ascii") for label in domain.split(".")) + b"\x00"
    qtail = struct.pack("!HH", 1, 1)  # QTYPE=A(1), QCLASS=IN(1)
    return header + qname + qtail


def read_dns_name(packet: bytes, offset: int) -> tuple[str, int]:
    """解析域名，完整支持 RFC 1035 0xC0 指针压缩跳转。"""
    labels = []
    jumped = False
    next_offset = offset
    while True:
        length = packet[offset]
        if length == 0:
            if not jumped:
                next_offset = offset + 1
            break
        if (length & 0xC0) == 0xC0:  # 指针: 高2位为11，低14位为跳转偏移
            ptr = ((length & 0x3F) << 8) | packet[offset + 1]
            if not jumped:
                next_offset = offset + 2
                jumped = True
            offset = ptr
        else:
            offset += 1
            labels.append(packet[offset : offset + length].decode("ascii"))
            offset += length
    return ".".join(labels), next_offset


def parse_dns_response(packet: bytes) -> None:
    """解析 DNS 响应头与第一条 A 记录答案（含指针压缩验证）。"""
    tx_id, flags, qd, an, _, _ = struct.unpack("!HHHHHH", packet[:12])
    pos = 12
    qname, pos = read_dns_name(packet, pos)
    pos += 4  # 跳过 QTYPE(2) + QCLASS(2)
    print(f"  ID=0x{tx_id:04x} Flags=0x{flags:04x} 查询={qname} 回答数={an}")
    for _ in range(an):
        name, pos = read_dns_name(packet, pos)
        rtype, rclass, ttl, rdlen = struct.unpack("!HHIH", packet[pos : pos + 10])
        pos += 10
        rdata = packet[pos : pos + rdlen]
        pos += rdlen
        if rtype == 1 and rdlen == 4:
            ip = ".".join(str(b) for b in rdata)
            print(f"  Answer: {name} -> A {ip} (TTL={ttl}s)")


def hpack_demo() -> None:
    """简化 HPACK 编解码字节测算：静态表 + 动态表索引复用。"""
    static_table = {(":method", "GET"), (":scheme", "https"), ("accept-encoding", "gzip, deflate, br")}
    dyn_table: list[tuple[str, str]] = []

    def encode(headers: list[tuple[str, str]]) -> tuple[int, int]:
        raw = sum(len(k) + len(v) + 4 for k, v in headers)  # "k: v\r\n"
        comp = 0
        for kv in headers:
            if kv in static_table or kv in dyn_table:
                comp += 1  # 命中静态/动态表：仅 1B 索引
            else:
                comp += 3 + len(kv[0]) + len(kv[1])  # 简化字面量入表开销
                dyn_table.insert(0, kv)
        return raw, comp

    req1 = [
        (":method", "GET"), (":scheme", "https"), (":authority", "www.example.com"),
        (":path", "/api/v1/profile"),
        ("user-agent", "Mozilla/5.0 (Linux; x86_64) DemoBrowser/120.0"),
        ("accept-encoding", "gzip, deflate, br"),
        ("accept-language", "zh-CN,zh;q=0.9,en;q=0.8"),
        ("cookie", "session=9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c; theme=dark"),
    ]
    req2 = [(k, "/api/v1/orders" if k == ":path" else v) for k, v in req1]
    r1, c1 = encode(req1)
    r2, c2 = encode(req2)
    print(f"  请求1: HTTP/1.1={r1}B -> HPACK={c1}B (压缩 {(1 - c1 / r1) * 100:.1f}%)")
    print(f"  请求2: HTTP/1.1={r2}B -> HPACK={c2}B (压缩 {(1 - c2 / r2) * 100:.1f}%)")


if __name__ == "__main__":
    print("=== 1. DNS 二进制查询报文构造与指针压缩响应解析 ===")
    query = build_dns_query("example.com", 0x1A2B)
    print(f"  查询报文 ({len(query)}B): {query.hex()}")
    # 模拟服务端响应：包含 0xC00C 指针指向偏移 12 处的 example.com，A = 93.184.216.34, TTL = 300
    resp_hex = "1a2b81800001000100000000076578616d706c6503636f6d0000010001c00c000100010000012c00045db8d822"
    parse_dns_response(bytes.fromhex(resp_hex))

    print("\n=== 2. HTTP/2 HPACK 动态表头部压缩测算 ===")
    hpack_demo()

    print("\n=== 3. 10 条并发流(各 10 包)受丢包队头阻塞波及概率 ===")
    for p in [0.001, 0.01, 0.02]:
        h2 = (1 - (1 - p) ** 100) * 100
        h3 = (1 - (1 - p) ** 10) * 100
        print(f"  丢包率 p={p*100:4.1f}% | HTTP/2 整连接冻结={h2:5.1f}% | HTTP/3 单流受影响={h3:4.1f}%")
```

预期输出：

```text
=== 1. DNS 二进制查询报文构造与指针压缩响应解析 ===
  查询报文 (29B): 1a2b01000001000000000000076578616d706c6503636f6d0000010001
  ID=0x1a2b Flags=0x8180 查询=example.com 回答数=1
  Answer: example.com -> A 93.184.216.34 (TTL=300s)

=== 2. HTTP/2 HPACK 动态表头部压缩测算 ===
  请求1: HTTP/1.1=282B -> HPACK=214B (压缩 24.1%)
  请求2: HTTP/1.1=281B -> HPACK=29B (压缩 89.7%)

=== 3. 10 条并发流(各 10 包)受丢包队头阻塞波及概率 ===
  丢包率 p= 0.1% | HTTP/2 整连接冻结=  9.5% | HTTP/3 单流受影响= 1.0%
  丢包率 p= 1.0% | HTTP/2 整连接冻结= 63.4% | HTTP/3 单流受影响= 9.6%
  丢包率 p= 2.0% | HTTP/2 整连接冻结= 86.7% | HTTP/3 单流受影响=18.3%
```

这段代码故意不依赖 `dnspython`，目的是让你看清 DNS 的字节布局与指针压缩；生产环境请直接用成熟库（如 `dnspython`、`c-ares`、各语言的系统解析器），不要手写解析器上线。HPACK 演示也只是字节数估算，真实 HPACK 还涉及前缀整数编码、动态表大小更新与霍夫曼表，实际用 `nghttp2`、`h2` 或各语言 HTTP/2 库即可。

## 抓包与排错：dig、curl -w 与协议版本验证

遇到「页面慢」「接口偶发失败」「CDN 切流后部分用户仍旧」时，按下面顺序拆：

```bash
# 1) 阶段耗时：dns / tcp / tls / ttfb / total 都是相对请求开始的累计值
curl -o /dev/null -s \
  -w 'dns=%{time_namelookup}s tcp=%{time_connect}s tls=%{time_appconnect}s ttfb=%{time_starttransfer}s total=%{time_total}s\n' \
  https://example.com

# 2) 绕过 DNS，直接验证某个 IP 是否正常（排查 DNS/CDN 问题）
curl -o /dev/null -s --resolve example.com:443:203.0.113.10 \
  -w 'tcp=%{time_connect}s tls=%{time_appconnect}s ttfb=%{time_starttransfer}s\n' \
  https://example.com

# 3) 看 DNS 的 TTL、CNAME 与权威链路
dig example.com A +noall +answer
dig +trace example.com A | tail -20

# 4) 抓 DNS 与 TCP 握手，确认是否真的在 UDP/TCP 53 上查询、是否回退 TCP
sudo tcpdump -i any -nn -c 20 'port 53 or (tcp port 443 and (tcp[tcpflags] & (tcp-syn|tcp-fin) != 0))'
```

`curl -w` 的字段是**累计时间**，判断瓶颈要相减：`tls - tcp` 是 TLS 净耗时，`ttfb - tls` 是服务端处理加首字节传输。常见现象与原因：

| 现象 | 可能原因 | 排查方向 |
| --- | --- | --- |
| `dns` 耗时高或偶发超时 | 本机 DNS 配置、解析器慢、UDP 53 被限速/劫持、缓存未命中 | `dig` 对比多个解析器；看 `resolv.conf`/systemd-resolved；必要时查 TCP 53 回退 |
| 改完 A 记录部分用户仍访问旧 IP | TTL 未过期、Local DNS 强制拉长缓存、负缓存 `NXDOMAIN` | `dig` 看 TTL；变更前提前降 TTL；保留旧 IP 双活兜底 |
| `tcp` 很高、`tls` 正常 | RTT 大、丢包、全连接队列满、SYN 重传 | 用第 5、6 章方法查 `ss -lnt`、`nstat`、抓包 |
| `tls - tcp` 高 | 退回了 TLS 1.2、证书链过长、OCSP 超时、CPU 打满 | `openssl s_client -showcerts`、看 ALPN、`ss -ti` 看 CPU |
| `ttfb - tls` 高 | 后端慢查询、下游 RPC、应用锁、冷启动 | 看服务端 tracing/日志；HTTP/3 也无法缩短这部分 |
| gRPC 流量全打一个 Pod | HTTP/2 长连接 + 四层 LB | 改 L7 代理或客户端 `round_robin` 负载均衡 |
| 部分企业网用户打不开 HTTP/3 站 | UDP 443 被封或 QoS 限速 | 用 `Alt-Svc` 渐进协商，保留 HTTP/2 回退，先灰度 |

Wireshark 里常用过滤器：`dns`、`dns.qry.name == "example.com"`、`tls.handshake.extensions_alpn_str`（看 ALPN 是否 `h2`）、`http2.headers`（HTTP/2 帧解析）、`tcp.analysis.retransmission`、`tcp.flags.reset == 1`。HTTP/2 走 TLS 时内容是加密的，需配 `SSLKEYLOGFILE` 才能解密查看；明文 h2c（如部分内网调试）可直接看帧。

## 面试高频与速查

**Q：DNS 递归查询和迭代查询有什么区别？**
A：递归是「你帮我查到底」，客户端只问 Local DNS；迭代是「你告诉我下一步问谁」，Local DNS 依次问根、TLD、权威。根服务器通常不提供递归服务，否则会被滥用；Local DNS 做递归并缓存，是互联网 DNS 的压力缓冲层。

**Q：DNS 为什么用 UDP，什么时候用 TCP？**
A：常规查询响应小，UDP 无握手、延迟低；但 UDP 响应超过 512 B（经典）或 EDNS0 的约 1232 B、置位 `TC=1`，以及 AXFR 区域传送时必须走 TCP。实际排障时看到 `dig +tcp` 更快，也可能是中间网络对 UDP 53 有丢包/QoS。

**Q：TTL 怎么设置？改 DNS 前要注意什么？**
A：TTL 是缓存有效期，越长缓存命中越高、变更生效越慢。切流前提前降低 TTL（如 60 秒），保留旧 IP 双活和负载均衡兜底；注意部分运营商 Local DNS 会拉长最低 TTL 或抑制小 TTL，所以不能承诺「改完立刻全局生效」。

**Q：HTTP/1.1、HTTP/2、HTTP/3 的核心区别是什么？**
A：HTTP/1.1 是文本、单连接串行（应用层队头阻塞），靠多开连接缓解；HTTP/2 引入二进制分帧、多路复用与 HPACK，消灭应用层队头阻塞，但仍共享一条 TCP，丢包会阻塞所有流；HTTP/3 把传输层换成基于 UDP 的 QUIC，按流独立重传，加 QPACK、连接迁移与内置 TLS 1.3，解决 TCP 层跨流阻塞。

**Q：QUIC 为什么选择 UDP，而不是改 TCP？**
A：协议僵化。大量防火墙/NAT/中间盒不认识新的 TCP 选项和扩展，改 TCP 部署周期极长；UDP 是几乎所有中间盒都放行的「最小公分母」。QUIC 在用户态实现可靠性、拥塞控制、加密与多路复用，并能随应用快速迭代；代价是 UDP 443 可能被企业网络封禁，需要回退机制。

**Q：0-RTT 有什么风险？什么请求能用？**
A：0-RTT 首包可在握手完成前携带应用数据，攻击者可截获并重放，导致服务端重复执行。只应对幂等只读请求开放（如 `GET`），写操作/支付等严禁；服务端应校验 `Early-Data`，拒绝非幂等 0-RTT 并返回 `425 Too Early`。

**Q：HTTP/2 为什么在弱网下可能比 HTTP/1.1 还慢？**
A：HTTP/1.1 靠多条 TCP 连接天然隔离了部分丢包影响；HTTP/2 把所有流复用在一条 TCP 上，任意一个包丢失都会让整条连接等待重传（内核态队头阻塞），窗口收缩也会影响全部流。弱网下需要 HTTP/3 的流级独立恢复，或者限制单连接流数/使用多连接。

**Q：gRPC 为什么做四层负载均衡会失效？怎么解决？**
A：gRPC 基于 HTTP/2，多条 RPC 复用同一条 TCP 长连接；四层 LB 只在建连时选一次后端，于是所有请求都落到同一个 Pod。解决：L7 代理（Envoy/Nginx gRPC 代理）按请求/流分发，或客户端负载均衡（Headless Service + `round_robin`、服务网格 sidecar）。

**Q：WebSocket 和 gRPC 怎么选？**
A：WebSocket 是浏览器友好的双向消息通道，协议简单、文本/二进制都行，适合聊天、协同、行情推送；gRPC 适合内部微服务的强类型 RPC 与流式调用，依赖 HTTP/2 和 Protobuf，对浏览器直连支持较弱（需 gRPC-Web 或代理）。浏览器单向推送还可以考虑更轻的 SSE。

**Q：HTTP/3 能解决接口慢吗？**
A：只能解决它负责的部分：建连 RTT、跨流队头阻塞、连接迁移、传输层丢包恢复。后端慢 SQL、下游 RPC、应用锁造成的 TTFB 慢，HTTP/3 无能为力；但它能让慢接口执行期间，同页面其他并发资源不被拖慢。优化前先用 `curl -w` 或 tracing 分段。

**一句话记住**：

- 现代 HTTP 演进的主线：**HTTP/2 消灭应用层队头阻塞，HTTP/3 消灭 TCP 层跨流阻塞**。
- DNS 是「客户端递归 + 解析器迭代 + TTL 缓存」，CDN 调度看 Local DNS/ECS 的来源 IP。
- `curl -w` 的字段是累计值，**先相减再判断**；DNS 用 `dig`，协议版本用 `--http2`/`--http3` 与 `ALPN`。
- 0-RTT 只给幂等只读请求；UDP 443 可能被封，HTTP/3 必须保留回退。
- gRPC 单连接多路复用，**四层 LB 会打偏**；上 L7 或客户端负载均衡。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 修改 DNS 解析切换服务器 IP 后，部分用户半天仍连向旧机房 | 忽略了旧记录的 **TTL 缓存**以及某些运营商 Local DNS 强制拉长最低 TTL（甚至无视小 TTL） | 变更前提前 24 小时调低 TTL（如 60 s），切流期保留旧服务器双活运行或配负载均衡兜底；用 `dig` 抽查不同解析器 |
| K8s/微服务用 HTTP/2（gRPC）对接后端 10 个 Pod，发现流量全打在 1 台 Pod 上 | HTTP/2 单条长连接多路复用，传统四层负载均衡（按连接分发）只会选定一个后端 | 改用 L7 七层代理（如 Envoy/Nginx gRPC 代理）或客户端负载均衡（Headless Service + `round_robin`） |
| 线上强开 HTTP/3（QUIC），部分企业内网用户完全打不开页面 | 企业防火墙常粗暴封禁外部 `UDP 443` 端口，或对大包 UDP 执行严重 QoS 限速 | 服务端通过 `Alt-Svc` 响应头渐进协商 HTTP/3，确保浏览器在 QUIC 超时时能快速回退至 TCP HTTP/2 |
| 误以为开了 HTTP/2 就能放纵无限制的 `0-RTT` POST 下单请求 | 0-RTT 首包不防重放攻击，中间人重放可能导致重复扣款或发券 | 严格限制仅对幂等只读请求放行 `Early-Data`；服务端校验并拒绝非幂等 0-RTT 请求，回 `425 Too Early` |
| 用户改 DNS 后 CDN 调度到远端节点，延迟从 20 ms 涨到 200 ms | 用户使用海外公共 DNS，GSLB 看到的是解析器出口 IP；未携带 ECS 或解析器不发 ECS | 用 ECS（RFC 7871）传递用户子网前缀；让用户使用就近解析器；重要业务可结合 Anycast DNS |
| 以为有了 HTTP/2/3 就不需要 HTTP 缓存与 CDN | 协议版本只优化传输，缓存命中率、TTFB、后端计算仍需应用/CDN 层优化 | 配 `Cache-Control`/`ETag`、CDN 边缘缓存、压缩与图片格式；先量测端到端分段 |
| 把 `dig` 结果当成「用户本机解析结果」 | 本机可能走 systemd-resolved/企业代理/DoH，与命令行 `dig` 使用的解析器不同 | 明确 `dig` 默认读 `/etc/resolv.conf`；用 `@server` 指定；浏览器侧另看 `chrome://net-export` 等工具 |
| 抓包只看到 TLS 密文，无法确认 HTTP/2 还是 HTTP/3 | HTTP/2 走 TLS 1.3 后加密，HTTP/3 为 QUIC 加密；没导入密钥无法解密 | 看 ALPN/`Alt-Svc`/`curl -V` 先判断版本；调试环境配 `SSLKEYLOGFILE`；HTTP/3 抓包需 Wireshark 支持 QUIC 解密 |

### 排错命令与定位步骤

1. **先分段测时延**：`curl -w` 输出 `dns/tcp/tls/ttfb/total`，相邻相减找出最大净耗时；`curl --resolve` 固定 IP 做对照，区分 DNS 与网络/服务端问题。
2. **再查 DNS 链路**：`dig +noall +answer` 看 TTL 与 IP；`dig +trace` 看 NS 授权链；`dig @1.1.1.1` 与 `@8.8.8.8` 对比调度差异；怀疑 CNAME/CDN 时查 `CNAME` 链与 ECS。
3. **确认协议与 ALPN**：`curl -sI --http2` 看响应首行；`openssl s_client -alpn h2` 看 ALPN；`curl -sI | grep -i alt-svc` 判断服务端是否宣告 HTTP/3；`curl -V` 确认客户端支持。
4. **抓包定位**：`sudo tcpdump -i any -nn -s 0 'host <ip> and (port 53 or tcp port 443)' -w web.pcap`；Wireshark 看 DNS 查询、ALPN、HTTP/2 帧（配 `SSLKEYLOGFILE`）与重传。
5. **服务端侧对照**：看网关 access log 的 `$request_time`/`$upstream_response_time`、上游 tracing 与连接池；确认不是 gRPC 四层 LB 或 HTTP/2 单连接把流量压在一个实例。

### 工程实践建议

- **DNS 变更按「先降 TTL、双活、再切、后观察」流程走**；重要域名准备回滚 IP 与监控拨测。
- **CDN 接入优先用 CNAME + GSLB**，并确认是否需要 ECS；不要假设 `dig` 结果等于所有用户结果。
- **HTTP/3 灰度**：先开启 `Alt-Svc` 小流量观察，保留 HTTP/2 回退；监控 UDP 443 的失败率与回退比例。
- **gRPC 上 L7 或客户端 LB**，并设置合理的连接池/重连退避；避免「所有流量一条连接」。
- **0-RTT 白名单**：只放行 `GET`/只读 RPC，服务端校验 `Early-Data`，对写操作强制 1-RTT。
- **可观测性**：DNS 解析耗时、TTL、连接复用率、ALPN 分布、TTFB、HTTP 版本分布都应进监控；出问题先看分段数据。

## 实战小任务

**目标（约 20 分钟）**：给一个真实域名做一次「DNS + CDN + HTTP 协议版本」接入体检，学会用命令回答「解析到了哪、缓存多久、走的是 HTTP/2 还是 HTTP/3、有没有 CDN 调度差异」。

**步骤 1：查 DNS 解析与 TTL**

```bash
# 选一个你有权访问或公开的域名，例如 www.cloudflare.com
DOMAIN=www.cloudflare.com

# 权威链路（从根开始迭代）
dig +trace "$DOMAIN" A | tail -25

# 最终 A/AAAA 与 TTL
dig "$DOMAIN" A +noall +answer
dig "$DOMAIN" AAAA +noall +answer
dig "$DOMAIN" CNAME +noall +answer

# 对比不同解析器：CDN 调度可能返回不同边缘 IP
dig @1.1.1.1 "$DOMAIN" A +short
dig @8.8.8.8 "$DOMAIN" A +short
```

记录：NS 链是否正常、CNAME 指向哪个 CDN 域、TTL 是多少、两个解析器返回的 IP 是否相同。

**步骤 2：查 CDN 宣告与 HTTP 协议版本**

```bash
# 阶段耗时
curl -o /dev/null -s \
  -w 'dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' \
  "https://$DOMAIN"

# HTTP/2 与 ALPN
curl -sI --http2 "https://$DOMAIN" | head -1
openssl s_client -connect "$DOMAIN:443" -alpn h2 </dev/null 2>/dev/null | grep 'ALPN protocol'

# 看服务端是否宣告 HTTP/3
curl -sI "https://$DOMAIN" | grep -i '^alt-svc'

# 若 curl 编译了 HTTP/3（curl -V 中有 HTTP3），再强制走 QUIC
# 注意版本：--http3-only 需要 curl 7.88+；更老的版本用 --http3（失败会回退）
curl -V | grep -o 'HTTP[23]' | sort -u
curl --http3-only -sI "https://$DOMAIN" | head -1
```

**预期输出（示例，IP/TTL/版本随网站与网络变化）**：

```text
example.com.		3600	IN	A	203.0.113.10
example.com.		3600	IN	AAAA	2001:db8::10
HTTP/2 200
ALPN protocol: h2
alt-svc: h3=":443"; ma=86400
dns=0.004100 tcp=0.022300 tls=0.088100 ttfb=0.120400 total=0.124000
```

**步骤 3：做一次对照实验**

用步骤 1 拿到的某个边缘 IP 执行 `curl --resolve "$DOMAIN:443:<IP>"`，对比 TTFB 与总耗时；再强制 `--http1.1`、`--http2` 各跑一次，比较同域名下不同协议版本的耗时。若 `--http3-only` 失败，记录报错（curl 未编译 HTTP/3、UDP 443 被拦、或服务端/路径不支持），并说明生产上应如何回退。

**验收标准**：

1. 能贴出 `dig +trace` 的 NS 链、最终 A/AAAA、TTL 与 CNAME（若存在）。
2. 能指出域名是否接了 CDN，以及两个公共解析器返回的 IP 是否不同；若不同，解释 GSLB/ECS 的作用。
3. 能给出 HTTP 版本结论：ALPN 是否为 `h2`、响应首行是否为 `HTTP/2`、`Alt-Svc` 是否宣告 `h3`；若 curl 支持 HTTP/3，能给出 `HTTP/3` 首行或明确失败原因。
4. 能用 `curl -w` 的累计值算出 DNS/TCP/TLS/TTFB/下载各阶段净耗时，并说出当前最大瓶颈。
5. 能解释 `--resolve` 绕过 DNS 的作用，以及为什么「改 DNS 后部分用户仍旧」与 TTL 有关。

**可选扩展**：用 `tcpdump -i any -nn 'port 53'` 抓一次 `dig`，观察查询与响应；或把第 7 章代码里的 `build_dns_query` 改成向 `1.1.1.1:53` 发真实 UDP 查询并解析返回的 A 记录，对比 `dig` 输出；再或者用 `curl --http3-only` 与 `--http2` 各下载一个 1 MB 资源，在丢包/高延迟网络下比较差异。

## 本章小结

- DNS 是「客户端递归 + 解析器迭代 + TTL 缓存」的层次化数据库，CNAME/GSLB/ECS 让它成为 CDN 就近调度的总阀门；排障先 `dig` 看 TTL 与权威链。
- HTTP/1.1 的痛点是应用层队头阻塞与头部冗余；HTTP/2 用二进制分帧、多路复用、HPACK 消灭应用层阻塞，但仍受单条 TCP 的丢包阻塞。
- HTTP/3（QUIC）把可靠传输下放到流级别，用 QPACK、单调包号、Connection ID 与内置 TLS 1.3 实现 1-RTT/0-RTT、连接迁移与跨流隔离；0-RTT 只给幂等请求，UDP 443 可能被封，要保留回退。
- 选型：对外 REST/HTTP、浏览器实时用 WebSocket/SSE、内部强契约微服务用 gRPC；gRPC 上 L7 或客户端负载均衡。
- 排查工具链：`dig`（解析与 TTL）→ `curl -w`（分段耗时）→ `curl --http2/--http3` 与 `openssl`（协议/ALPN）→ `tcpdump`/Wireshark（证据）；先分段，再归因。

最后一章第 8 章，我们解决最后一个命题：**怎么防窃听、防篡改、防伪造，并定位真实故障？** 会讲 TLS 1.3 握手、证书链、常见攻击，以及一份可直接照着执行的抓包排障项目。

## 动手练习与思考题

1. **CDN 调度失真分析**：某用户身处成都，却把电脑 DNS 手动改成了海外的公共 DNS（如 `8.8.8.8`），结果访问国内某支持 CDN 的网站时速度骤降、延迟从 20 ms 暴增到 200 ms。请从图 7-1 链路分析原因，以及 **ECS（EDNS Client Subnet）** 是如何部分修复这个问题的？

<details>
<summary>参考答案与解题思路</summary>

CDN 权威 DNS（GSLB）看到的查询源 IP **不是用户自己的成都 IP**，而是**本地递归解析器 `8.8.8.8` 出口节点的 IP**。如果该出口位于新加坡或美国，GSLB 就会误判「用户在海外」，从而返回一个远在海外的 CDN 边缘节点 IP，导致流量绕地球半圈。

**ECS（RFC 7871）**让递归解析器在向上游权威 DNS 发查询时，主动附带用户真实 IP 的截断网段前缀（如 IPv4 `/24`，保留地域精度又隐藏具体个人 IP），使 GSLB 得以正确调度回成都/西南节点。注：部分注重隐私的公共解析器（如 `1.1.1.1`）默认不发 ECS；而使用运营商本地 DNS 时，递归器出口通常就在用户附近，调度一般更准。

</details>

2. **DNS 指针压缩解码练习**：若一个 DNS 响应报文的偏移 `0x0C`（12）处存的是 `03 77 77 77 07 65 78 61 6d 70 6c 65 03 63 6f 6d 00`（即 `www.example.com`）。现在另一条 Answer 记录的 Name 字段写着两个字节 **`0xC0 0x10`**，请问它解码出来的域名是什么？为什么不是 `www.example.com`？

<details>
<summary>参考答案与解题思路</summary>

按 RFC 1035 规则，`0xC0 0x10` 的高 2 位是 `11` 表示压缩指针，低 14 位偏移值为 `0x0010`（即十进制 **16**）。

从 `0x0C = 12` 开始逐字节数：

- `12`：`03`（长度 3）
- `13, 14, 15`：`77 77 77`（`www`）
- **`16 (0x10)`**：`07`（长度 7）→ `example` → `03` → `com` → `00`

因此它解码出的是 **`example.com`**（巧妙复用了前一个域名的**后缀**），这正是 DNS 报文压缩节省字节的经典技巧。注意偏移的单位是「从报文起始位置算起的字节数」，不是标签序号。

</details>

3. **HTTP/2 多路复用失效条件分析**：在完全无丢包的实验室光纤网络中，把原来 HTTP/1.1 拆在 4 个子域名（`cdn1`~`cdn4`）上的静态资源合并到一个 HTTP/2 域名后，首屏加载快了 35%；但随后在 **3% 丢包的弱网蜂窝模拟器**下测试，合并后的 HTTP/2 却比 HTTP/1.1 **慢了 20%**。请定量解释这一反转现象。

<details>
<summary>参考答案与解题思路</summary>

无丢包时，HTTP/2 赢在只做 1 次 TCP+TLS 握手、共享更大拥塞窗口、且 HPACK 节省头部带宽。

但在 $p = 3\%$ 随机丢包下，HTTP/1.1 的 4~6 条独立 TCP 连接起到了类似「简陋多流隔离」的作用：某条连接丢 1 个包只阻塞该连接上的资源，另外 3~5 条连接依然全速下载，而且整体并发丢包回退窗口的冲击也仅影响单连接。相反，HTTP/2 的**单条 TCP 连接**在 3% 丢包下既频繁遭遇全局内核态队头阻塞，又因 Mathis 公式上限（单流吞吐与 $1/\sqrt{p}$ 成正比）被压死总吞吐；HTTP/1.1 的多条连接合计近似 $N$ 倍单流窗口。以 100 个包共享一条连接为例，$1-(1-0.03)^{100} \approx 95\%$ 的概率至少丢一个包，整条连接等待重传。

**唯有升级 HTTP/3（QUIC）**才能既享单连接省握手优势，又不受跨流阻塞拖累；或者限制 HTTP/2 单连接承载的流数、在弱网下回退多连接。

</details>

4. **QUIC 为什么不能解决一切延迟问题？** 假设用户请求的是一个需要后端数据库执行 3 秒慢 SQL 才能返回的动态 API，把底层从 HTTP/1.1 换成 HTTP/3，这个接口响应时间会变成几毫秒吗？

<details>
<summary>参考答案与解题思路</summary>

当然不会。HTTP/3 / QUIC 优化的是**建连 RTT、跨流队头阻塞、连接迁移与传输层丢包恢复**，它管不到应用后端的计算/IO 耗时（那 3 秒慢 SQL）。QUIC 真正能帮上忙的是：当这个慢 API 正在等数据库的 3 秒里，页面上**并发发起的其他静态资源、图片或快接口请求**绝不会再被这个慢请求或它的丢包拖慢。

优化性能永远先测端到端分阶段耗时（DNS/建连/TLS/TTFB/传输），先定位那 3 秒在数据库、下游 RPC 还是锁等待，再决定优化哪一层。

</details>
