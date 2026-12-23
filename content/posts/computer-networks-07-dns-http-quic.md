---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 7
series_title: 计算机网络
tags: [DNS解析, HTTP/2, QUIC, HTTP/3]
title: 计算机网络 07 · 应用层核心：DNS、HTTP/1.1→2→3 与 QUIC
summary: 拆解 DNS 递归/迭代解析与 RFC 1035 指针压缩，沿着队头阻塞主线穿透 HTTP/1.1→HTTP/2（分帧/HPACK）→HTTP/3（QUIC/0-RTT/连接迁移），并对比 WebSocket 与 gRPC。
---

## 本章目标与前置知识

第 1~6 章搭建好了从比特波形到可靠字节流的整套基础设施，本章站到协议栈顶端——**应用层**。理解现代 Web 协议演进不需要死记几十条特性清单，只需紧扣一条主线：**如何干掉每一代协议里的延迟与队头阻塞（Head-of-Line Blocking）**。读完本章后你应当能够：

- 清晰区分 DNS 的**递归查询与迭代查询**，掌握核心记录类型、UDP 512 B 回退 TCP 条件以及 CDN GeoDNS/CNAME 调度链路。
- 读懂 HTTP/1.1 `Keep-Alive` 仍无法避免的**应用层队头阻塞**，以及浏览器域名分片等历史妥协。
- 掌握 **HTTP/2 二进制分帧层**（9 B 帧头、Stream ID 奇偶规则）与 **HPACK 头部压缩**原理，并用概率公式量化**单 TCP 连接层队头阻塞**。
- 阐述 **QUIC / HTTP/3** 为何基于 UDP、如何实现独立流消除跨流阻塞、**Connection ID 连接迁移**、**0-RTT/1-RTT** 握手及重放风险、QPACK 设计与单调包号。
- 从全双工、消息格式、流模型等维度准确选型 **HTTP/REST、WebSocket 与 gRPC**。

**前置知识**：第 5 章 TCP 三次握手与 UDP 无连接特性、第 6 章 RTO 与重传二义性概念。

## DNS 分层架构、查询链路与 CDN 调度

人类记不住 `93.184.216.34`，却记得住 `www.example.com`。**DNS（Domain Name System）**是一个全球分布式、层级缓存的键值数据库，运行在端口 **`53`** 上。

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

- **递归查询（主机 → Local DNS）**：客户端只发 1 次请求，要求 Local DNS 替它跑完所有腿直到给出最终答案（或 NXDOMAIN）。
- **迭代查询（Local DNS → 根/TLD/权威）**：根服务器绝不会替你逐层代查——它只返回下一级 `.com` 的地址，由 Local DNS 依次迭代问下去。同时各级解析器把结果按 **TTL（生存时间）**缓存，使互联网超过 90% 的域名请求在 Local DNS 缓存中直接命中。
- **常见记录类型**：`A`（IPv4）、`AAAA`（IPv6）、`CNAME`（域名别名，常指向 CDN 调度域）、`NS`（子域授权权威服务器）、`MX`（邮件交换与优先级）、`TXT`（域名归属验证、SPF/DKIM 反垃圾邮件）、`SOA`（区域起始授权与缓存刷新参数）、`PTR`（反向 IP→域名解析）、`SRV`（微服务/端口发现）。
- **UDP 53 与 TCP 53**：常规 DNS 报文短小，直接用 **UDP 53** 零握手开销最快。但 RFC 1035 限制经典 UDP 响应不超过 **512 B**（扩展 EDNS0 后通常放宽至 1232 B 防分片）；一旦响应置位截断标志 `TC = 1`（如包含大量记录或 DNSSEC 签名）或进行主从区域传送（AXFR），客户端立即自动回退 **TCP 53**。
- **CDN 调度链路**：企业把 `img.example.com` 的 `CNAME` 指向 CDN 服务商域名；当 Local DNS 迭代到达 CDN 的权威 GSLB 时，GSLB 根据 **Local DNS 的来源 IP**（或 **EDNS Client Subnet, ECS** 附带的用户子网前缀）判断运营商与地理位置，返回延迟最低、负载健康的那台边缘节点 IP。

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

HTTP/1.1 是纯文本协议，由“起始行 + 键值对首部（以 `\r\n` 换行）+ 空行 `\r\n` + 可选报文体”组成；因为 HTTP 本身是**无状态（Stateless）**协议，服务器默认不记得前后两次请求是否来自同一用户，工业界才在其上叠加出三条经典会话方案：

- **Cookie + 服务端 Session**：浏览器通过 `Set-Cookie` 自动携带随机 `session_id`，服务器在 Redis/内存中查找用户态上下文（易即时吊销，但需集中式存储）。
- **JWT（JSON Web Token）**：服务端用私钥对 `Header.Payload` 做 HMAC/ECDSA 签名发给客户端，后续每次请求自带令牌自证身份，服务端无状态校验即可放行（缺点是一旦签发在过期前难以强制吊销，且体积较大容易加重 HTTP 头部负担）。

在性能层面，HTTP/1.1 默认开启 `Connection: keep-alive` 复用底层 TCP 连接，省去了反复三次握手的开销。但它依然是严格的“一问一答 FIFO 队列”：哪怕浏览器先用 Pipelining 一口气发出了 A、B、C 三个请求，服务器也必须**先完整吐出 A 的响应，才能吐出 B 和 C**。这种**应用层队头阻塞**加上文本头部反复冗余传输（每次都带几百字节 `Cookie` / `User-Agent`），逼得前端工程师发明了“每域名 6 条并行连接、雪碧图、域名分片（Domain Sharding）”等畸形优化。

### HTTP/2：二进制分帧、多路复用与 HPACK 压缩

HTTP/2（RFC 9113）在不改变 `GET/POST`/状态码语义的前提下，在应用层与 TCP 之间插入了**二进制分帧层（Binary Framing Layer）**：

- **9 字节固定帧头**：`Length (24b)` + `Type (8b: DATA/HEADERS/RST_STREAM/SETTINGS/PING...)` + `Flags (8b)` + `R (1b)` + `Stream ID (31b)`。客户端发起的流必须用**奇数 ID**，服务端发起的用**偶数 ID**。
- **真正多路复用**：一个页面上百张图片、CSS、JS 请求被切成带不同 `Stream ID` 的小帧，在**同一条 TCP 连接**上交错收发，谁先准备好就先回谁，彻底终结应用层队头阻塞！
- **HPACK 头部压缩（RFC 7541）**：由三件套构成——**(1) 61 项预置静态表**（如 `:method: GET` 编码为 `1 B` 索引 `2`）；**(2) 按连接维护的 FIFO 动态表**（首次出现的 `cookie` / `user-agent` 写入动态表，后续同连接请求只需发 `1~2 B` 索引编号！）；**(3) 静态规范霍夫曼编码**进一步压缩字面值。典型效果是第二次同类请求头从 **`281 B` 骤降到约 `29 B`（压缩率近 90%）**。
- **注**：HTTP/2 曾寄予厚望的 *Server Push*（服务端推送资源）因难以判断浏览器缓存命中率且常浪费带宽，已被 Chrome 等主流浏览器默认移除，实践中改用 `103 Early Hints` 预加载。

### HTTP/2 的阿喀琉斯之踵：TCP 层队头阻塞

图 7-2 中间栏揭露了 HTTP/2 在弱网下的尴尬：虽然应用层互不等待，但底层的 **TCP 内核协议栈只认一条连续有序字节流**！假设并发 10 条流、每条流各占 10 个数据包（共 100 包），随机丢包率为 $p$：

- 在 **HTTP/2 单 TCP** 上，只要这 100 包里**任意 1 个包**丢失，整个连接在内核态都会冻结等待重传，阻塞全部 10 条流！受波及概率为 $1 - (1 - p)^{100}$。
- 而在 **HTTP/3 独立流**上，每条流只受自己那 10 个包影响，波及概率仅为 $1 - (1 - p)^{10}$。

代入数值对比非常惊人：当移动弱网丢包率 $p = 1\%$ 时，单条 TCP 被卡住的概率高达 **$63.4\%$**，而单流被卡仅 **$9.6\%$**；到了 $p = 2\%$ 时，HTTP/2 更是有 **$86.7\%$** 的概率整条连接停摆，实测加载速度甚至比开 6 条 TCP 的 HTTP/1.1 还慢！

### HTTP/3 与 QUIC（RFC 9000 / 9114）：彻底重构传输层

既然问题出在操作系统内核里的 TCP，为什么不直接改 TCP？答案是残酷的现实——**协议僵化（Ossification）**：全球互联网横亘着无数写死老旧固件的防火墙、NAT 和负载均衡器（中间盒 Middlebox），任何不认识的新 TCP 选项或扩展都会被直接丢包。因此 **QUIC 选择构建在 UDP 之上，在用户态重造一套更现代的可靠加密传输层**：

1. **流级独立可靠传输**：丢包只阻塞丢失帧所属的那个 `Stream ID`，其余并行流照常立即向上交付给浏览器解析。
2. **原生内置 TLS 1.3，实现 1-RTT 与 0-RTT 建连**：经典 HTTPS（TCP + TLS 1.2）建连要 3 RTT，TCP + TLS 1.3 也要 2 RTT；QUIC 把传输参数协商与 TLS 1.3 加密握手合二为一，**首次建连只需 1 RTT**；对曾经连过的服务器，更是能在第 1 个包里直接带上缓存的 PSK 密钥与幂等请求数据，实现 **0-RTT 闪电直达**！
   - > [!CAUTION]
     > **0-RTT 存在重放攻击（Replay Attack）风险！** 攻击者截获该首包并重复发送给服务端时，服务端在握手完成前可能重复执行该请求。因此 **0-RTT 只允许用于幂等、无副作用的请求（如只读 `GET`）**，严禁携带支付/转账/修改状态的操作。
3. **Connection ID（CID）实现无缝连接迁移与防放大保护**：TCP 用 `(源IP, 源端口, 目的IP, 目的端口)` 绑死连接，手机从 Wi-Fi 走出电梯切到 5G 时 IP 一变，所有 TCP 瞬间断开重连！QUIC 用随机 64~160 位 **CID** 标识连接，换 IP 换端口后只要 CID 匹配即可维持同一会话。不过为了防止攻击者伪造源 IP 诱使服务端把大包流量反射砸向受害者，QUIC 在新路径上强制执行两项安全设计：一是**未验证地址前的 3 倍放大上限**（服务端发出字节数不得超过从该新地址收到字节数的 3 倍），二是交换 **`PATH_CHALLENGE` / `PATH_RESPONSE`** 随机令牌帧确认客户端确实持有新 IP，验证通过后视频通话与大文件下载才丝滑切换、毫不卡顿。
4. **QPACK 替代 HPACK**：如果继续沿用 HTTP/2 的 HPACK，一旦 Stream 1 的新动态表更新包丢了，Stream 2 引用该动态表下标时依然会发生跨流阻塞！QPACK 专门拆分了单向控制流（Encoder/Decoder Stream）并允许在未确认条目时退回字面编码，彻底堵死最后一块队头阻塞隐患。
5. **单调递增 Packet Number 根除重传二义性**：QUIC 每次重传都换一个全新的、严格递增的包号（帧内另带逻辑流偏移），从源头消灭了第 6 章提到的 TCP 重传 RTT 二义性，让丢包探测与恢复大幅加速。

## 应用层协议选型：HTTP/REST vs WebSocket vs gRPC

| 维度 | HTTP/1.1 & 2 (REST) | WebSocket（RFC 6455） | gRPC |
| --- | --- | --- | --- |
| 底层传输 | TCP（HTTP/3 为 QUIC） | 借 HTTP `101 Switching Protocols` 升级为 TCP 全双工 | 基于 **HTTP/2**（多路复用单连接） |
| 通信模式 | 请求-响应（单向发起） | 真正的双向实时推送 | 一元、服务端流、客户端流、双向流 |
| 数据格式 | JSON 文本（可读、体积大） | 文本或自定义二进制帧 | **Protobuf** 强类型二进制（省体积、快序列化） |
| 典型场景 | 浏览器/对外开放 API | 在线聊天、协同编辑、行情实时推送 | 后端微服务内部高吞吐 RPC |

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

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 修改 DNS 解析切换服务器 IP 后，部分用户半天仍连向旧机房 | 忽略了旧记录的 **TTL 缓存**以及某些运营商 Local DNS 强制拉长最低 TTL（甚至无视小 TTL） | 变更前提前 24 小时调低 TTL（如 60 s），切流期保留旧服务器双活运行或配负载均衡兜底 |
| K8s/微服务用 HTTP/2（gRPC）对接后端 10 个 Pod，发现流量全打在 1 台 Pod 上 | HTTP/2 单条长连接多路复用，传统的 L4 四层负载均衡（按连接分发）只会选定一个后端 | 改用 L7 七层代理（如 Envoy/Nginx gRPC 代理）或客户端负载均衡（Headless Service + round_robin） |
| 线上强开 HTTP/3 (QUIC)，部分企业内网用户完全打不开页面 | 企业防火墙常粗暴封禁外部 `UDP 443` 端口，或对大包 UDP 执行严重 QoS 限速 | 服务端通过 `Alt-Svc` 响应头渐进协商 HTTP/3，确保浏览器在 QUIC 超时时能快速回退至 TCP HTTP/2 |
| 误以为开了 HTTP/2 就能放纵无限制的 `0-RTT` POST 下单请求 | 0-RTT 首包不防重放攻击，中间人重放可能导致重复扣款或发券 | 严格限制仅对幂等只读请求放行 `Early-Data`（服务端需校验并拒绝非幂等 0-RTT 请求，回 `425 Too Early`） |

## 本章小结

- DNS 通过**客户端递归 + 解析器迭代 + TTL 缓存**撑起全球寻址，并借 CNAME/GSLB/ECS 成为 CDN 就近调度的总阀门。
- 现代 HTTP 的三代演进是对**队头阻塞**的层层围剿：HTTP/2 用二进制多路复用与 HPACK 消灭了**应用层**队头阻塞；HTTP/3 (QUIC) 移步 UDP 用户态，以独立流、QPACK、CID 连接迁移与内置 TLS 1.3（1-RTT/0-RTT）消灭了**传输层**跨流队头阻塞。
- 选型应回归场景：对外 Web/API 首选 HTTP/2+3，双向低延迟浏览器推送选 WebSocket，内部高吞吐强契约微服务选 gRPC。

到本章为止，我们已经学会了“怎么快、怎么稳地把数据送到全球任意进程”。最后一章第 8 章，我们将解决最后一个核心命题：**怎么防窃听、防篡改、防伪造并定位真实故障？** 我们将推导 Diffie-Hellman 与椭圆曲线 ECDHE、画出 TLS 1.2 vs 1.3 握手时序，并交付一份硬核的 `tcpdump`/`ss`/`mtr`/Python 抓包排障手册。

## 动手练习与思考题

1. **CDN 调度失真分析**：某用户身处成都，却把电脑 DNS 手动改成了海外的公共 DNS（如 `8.8.8.8`），结果访问国内某支持 CDN 的网站时速度骤降、延迟从 20 ms 暴增到 200 ms。请从图 7-1 链路分析原因，以及 **ECS（EDNS Client Subnet）** 是如何部分修复这个问题的？

<details>
<summary>参考答案与解题思路</summary>

CDN 权威 DNS（GSLB）看到的查询源 IP **不是用户自己的成都 IP**，而是**本地递归解析器 `8.8.8.8` 出口节点的 IP**！如果该出口位于新加坡或美国，GSLB 就会误判“用户在海外”，从而返回一个远在海外的 CDN 边缘节点 IP，导致流量绕地球半圈。

**ECS（RFC 7871）**让递归解析器在向上游权威 DNS 发查询时，主动附带用户真实 IP 的截断网段前缀（如 IPv4 `/24`，保留地域精度又隐藏具体个人 IP），使 GSLB 得以正确调度回成都/西南节点。注：部分注重极端隐私的公共解析器（如 `1.1.1.1`）默认不发 ECS。

</details>

2. **DNS 指针压缩解码练习**：若一个 DNS 响应报文的偏移 `0x0C`（12）处存的是 `03 77 77 77 07 65 78 61 6d 70 6c 65 03 63 6f 6d 00`（即 `www.example.com`）。现在另一条 Answer 记录的 Name 字段写着两个字节 **`0xC0 0x10`**，请问它解码出来的域名是什么？为什么不是 `www.example.com`？

<details>
<summary>参考答案与解题思路</summary>

按 RFC 1035 规则，`0xC0 0x10` 的高 2 位是 `11` 表示压缩指针，低 14 位偏移值为 `0x0010`（即十进制 **16**）。

我们从 `0x0C = 12` 开始逐字节数：
- `12`: `03`（长度 3）
- `13, 14, 15`: `77 77 77`（`www`）
- **`16 (0x10)`**: `07`（长度 7）→ `example` → `03` → `com` → `00`！

因此它解码出的是 **`example.com`**（巧妙复用了前一个域名的**后缀**！），这正是 DNS 报文压缩节省字节的经典技巧。

</details>

3. **HTTP/2 多路复用失效条件分析**：在完全无丢包的实验室光纤网络中，把原来 HTTP/1.1 拆在 4 个子域名（`cdn1`~`cdn4`）上的静态资源合并到一个 HTTP/2 域名后，首屏加载快了 35%；但随后在 **3% 丢包的弱网蜂窝模拟器**下测试，合并后的 HTTP/2 却比 HTTP/1.1 **慢了 20%**！请定量解释这一反转现象。

<details>
<summary>参考答案与解题思路</summary>

无丢包时，HTTP/2 赢在只做 1 次 TCP+TLS 握手、共享更大拥塞窗口、且 HPACK 节省头部带宽。但在 $p = 3\%$ 随机丢包下，HTTP/1.1 的 4~6 条独立 TCP 连接起到了类似“简陋多流隔离”的作用：某条连接丢 1 个包只阻塞该连接上的资源，另外 3~5 条连接依然全速下载，而且整体并发丢包回退窗口的冲击也仅影响单连接！相反，HTTP/2 的**单条 TCP 连接**在 3% 丢包下既频繁遭遇全局内核态队头阻塞，又因 Mathis 公式上限（单流 $\propto 1/\sqrt{p}$）被压死总吞吐（HTTP/1.1 的 $N$ 条连接合计近似 $N$ 倍单流窗口）。**唯有升级 HTTP/3 (QUIC)** 才能既享单连接省握手优势，又不受跨流阻塞拖累。

</details>

4. **QUIC 为什么不能解决一切延迟问题？** 假设用户请求的是一个需要后端数据库执行 3 秒慢 SQL 才能返回的动态 API，把底层从 HTTP/1.1 换成 HTTP/3，这个接口响应时间会变成几毫秒吗？

<details>
<summary>参考答案与解题思路</summary>

当然不会！HTTP/3 / QUIC 优化的是**建连 RTT、跨流队头阻塞、连接迁移与传输层丢包恢复**，它管不到应用后端的计算/IO 耗时（那 3 秒慢 SQL）。QUIC 真正能帮上忙的是：当这个慢 API 正在等数据库的 3 秒里，页面上**并发发起的其他静态资源、图片或快接口请求**绝不会再被这个慢请求或它的丢包拖慢！优化性能永远先测端到端分阶段耗时（DNS/建连/TLS/TTFB/传输）。

</details>
