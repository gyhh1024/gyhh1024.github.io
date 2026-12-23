---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 5
series_title: 计算机网络
tags: [UDP与TCP, 三次握手, 四次挥手, TCP状态机]
title: 计算机网络 05 · 传输层：UDP 与 TCP 状态机/建连断连
summary: 剖析五元组复用分用、UDP 与 TCP 20 字节首部、字节流序列号，深入追问三次握手/ISN/TIME_WAIT 2MSL，绘出完整 TCP 11 状态迁移图并拆解半/全连接队列。
---

## 本章目标与前置知识

网络层（IP）负责把数据报从一台**主机**送到另一台**主机**，却不区分这台机器上同时跑着的浏览器、SSH 客户端和数据库进程；而且 IP 只提供不可靠的尽力而为服务。**传输层（Transport Layer）**的使命是在两个**进程**之间架起逻辑通道。读完本章后你应当能够：

- 准确区分 UDP 二元组与 TCP 四元组分用规则，算清客户端临时端口约束与服务端 `443` 端口百万并发的原理。
- 逐位拆解 TCP 20 字节固定首部与常见 Options，用**面向字节流的 `Seq`/`Ack`** 手算握手、数据发送与挥手各报文序号。
- 严格回答“三次握手为什么不能是两次、不必是四次”、“ISN 为何必须随机单调递增”、“`TIME_WAIT` 为何等 `2MSL`”等经典核心追问。
- 沿着完整的 **TCP 11 状态有限状态机（FSM）**追踪正常建连断连、同时打开、同时关闭与 `RST` 异常终止路径。
- 读懂 Linux 内核**半连接队列（SYN Queue）**与**全连接队列（Accept Queue）**的溢出条件与 `SYN Cookies` 防御原理。

**前置知识**：第 1 章封装与第 3 章 IPv4 首部；基础操作系统 Socket 概念（`listen` / `accept` / `connect` / `close`）。

## 复用与分用、五元组与 UDP 首部

操作系统内核靠**端口号（16 bit，`0~65535`）**把同一台主机上的不同网络进程隔离开。一个完整的传输层通信端点由**五元组**唯一标识：`(协议, 源 IP, 源端口, 目的 IP, 目的端口)`。

- **UDP 套接字（无连接）**：分用只看二元组 **`(目的 IP, 目的端口)`**。只要两个数据包目的地址和端口相同，即便来自两台完全不同的远端主机，内核也会把它们投递进**同一个 UDP Socket**（报文自身附带源地址供应用 `recvfrom` 区分）。
- **TCP 套接字（面向连接）**：分用必须匹配四元组 **`(源 IP, 源端口, 目的 IP, 目的端口)`**。这解答了一个常见疑问：**为什么 Nginx 只监听一个 `443` 端口，却能同时承载上百万条 HTTPS 连接？**因为每个客户端的 `(源 IP, 源端口)` 组合不同，内核能精准分离成上百万个独立的连接 Socket！反过来，**单个客户端进程**连往**同一台目标服务器固定 IP:端口**时，最多只能同时发起约 `ephemeral port` 范围（Linux 默认 `32768~60999`，约 28,232 个）条并发连接；若想突破，就必须增加客户端本地 IP 或扩大 `ip_local_port_range`。

**UDP（User Datagram Protocol）**的设计哲学是“能省则省”，首部仅 **8 字节**：`源端口 (16b)`、`目的端口 (16b)`、`总长度 (16b)`、`校验和 (16b)`。校验和计算时会额外拼入一个包含源/目的 IP、协议号 `17` 与 UDP 长度的 12 字节**伪首部（Pseudo-header）**——在 IPv4 中该校验和可选，在 IPv6 中强制开启。由于不建立连接、不保证顺序、没有拥塞控制且**保留应用层消息边界**（一次 `sendto` 对应一次完整接收，不会合并），UDP 成为 DNS、实时音视频 RTP、在线游戏帧同步以及下一代协议 **QUIC / HTTP/3** 的绝佳底座。

## TCP 20 字节固定首部与字节流模型

与 UDP 的极简相反，**TCP（Transmission Control Protocol）**为了在不可靠的 IP 之上构建可靠、有序、全双工、有流控和拥塞控制的通道，付出了 **20 字节固定首部 + 可变 Options** 的代价。

```svg
<!-- caption: 图 5-1：TCP 20 字节固定首部位域图及常见 Options 布局（按 RFC 9293，每行 32 比特） -->
<svg viewBox="0 0 760 290" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="290" rx="10" fill="var(--svg-bg)"/>

  <!-- Bit ruler: x=76..716 (640px => 20px/bit) -->
  <g fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">
    <text x="76" y="24">0</text><text x="156" y="24">4</text>
    <text x="236" y="24">8</text><text x="396" y="24">16</text>
    <text x="556" y="24">24</text><text x="706" y="24">31</text>
  </g>
  <g fill="var(--svg-muted)" font-size="10.5" font-family="monospace" text-anchor="end">
    <text x="66" y="56">0 B</text><text x="66" y="96">4 B</text>
    <text x="66" y="136">8 B</text><text x="66" y="176">12 B</text>
    <text x="66" y="216">16 B</text><text x="66" y="256">20 B</text>
  </g>

  <g font-size="11.5" text-anchor="middle">
    <!-- Row 0 -->
    <rect x="76" y="32" width="320" height="40" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="236" y="56" fill="var(--svg-accent)" font-weight="bold">源端口 Source Port (16b)</text>
    <rect x="396" y="32" width="320" height="40" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="556" y="56" fill="var(--svg-accent)" font-weight="bold">目的端口 Destination Port (16b)</text>

    <!-- Row 1 -->
    <rect x="76" y="72" width="640" height="40" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="396" y="96" fill="var(--svg-teal)" font-weight="bold">序列号 Sequence Number (32b) — 本报文段首字节在字节流中的序号</text>

    <!-- Row 2 -->
    <rect x="76" y="112" width="640" height="40" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="396" y="136" fill="var(--svg-green)" font-weight="bold">确认号 Acknowledgment Number (32b) — 期望收到的下一个字节序号</text>

    <!-- Row 3: Data Offset(4b)=80px, Reserved(4b)=80px, Flags(8b)=160px (20px each), Window(16b)=320px -->
    <rect x="76" y="152" width="80" height="40" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="116" y="170" fill="var(--svg-ink)" font-weight="bold" font-size="10">首部长(4b)</text>
    <text x="116" y="184" fill="var(--svg-muted)" font-size="9">×4B (5~15)</text>

    <rect x="156" y="152" width="80" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="196" y="176" fill="var(--svg-muted)" font-size="10">保留 (4b)</text>

    <!-- 8 control flags -->
    <g font-size="9" font-weight="bold" font-family="monospace">
      <rect x="236" y="152" width="20" height="40" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="246" y="176" fill="var(--svg-amber)">C</text>
      <rect x="256" y="152" width="20" height="40" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/><text x="266" y="176" fill="var(--svg-amber)">E</text>
      <rect x="276" y="152" width="20" height="40" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="286" y="176" fill="var(--svg-muted)">U</text>
      <rect x="296" y="152" width="20" height="40" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/><text x="306" y="176" fill="var(--svg-green)">A</text>
      <rect x="316" y="152" width="20" height="40" fill="var(--svg-surface)" stroke="var(--svg-border)"/><text x="326" y="176" fill="var(--svg-muted)">P</text>
      <rect x="336" y="152" width="20" height="40" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/><text x="346" y="176" fill="var(--svg-rose)">R</text>
      <rect x="356" y="152" width="20" height="40" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="366" y="176" fill="var(--svg-teal)">S</text>
      <rect x="376" y="152" width="20" height="40" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/><text x="386" y="176" fill="var(--svg-rose)">F</text>
    </g>

    <rect x="396" y="152" width="320" height="40" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="556" y="170" fill="var(--svg-amber)" font-weight="bold">窗口大小 Window Size (16b)</text>
    <text x="556" y="184" fill="var(--svg-muted)" font-size="9.5">接收缓冲区剩余容量（配合 WScale 移位最高达 1 GiB）</text>

    <!-- Row 4 -->
    <rect x="76" y="192" width="320" height="40" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="236" y="216" fill="var(--svg-rose)" font-weight="bold">校验和 Checksum (16b, 含伪首部)</text>
    <rect x="396" y="192" width="320" height="40" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="556" y="216" fill="var(--svg-muted)">紧急指针 Urgent Pointer (16b, URG=1有效)</text>

    <!-- Options row -->
    <rect x="76" y="232" width="640" height="32" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-dasharray="5 3"/>
    <text x="396" y="252" fill="var(--svg-muted)" font-size="10.8">Options (0~40 B)：MSS(4B) | Window Scale(3B) | SACK Permitted(2B) / SACK Blocks | Timestamps(10B)</text>
  </g>

  <text x="396" y="280" fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">控制位缩写：C=CWR  E=ECE  U=URG  A=ACK  P=PSH  R=RST  S=SYN  F=FIN</text>
</svg>
```

TCP 首部中两个常被忽视的关键机制值得单独刻画：

- **四大性能选项（握手阶段协商）**：`MSS`（最大报文段载荷，通常以太网为 $1500 - 20 - 20 = 1460\text{ B}$）、`Window Scale`（因为 16 位窗口字段最大只能写 `65,535 B`，乘上 $2^s$ 缩放因子，$s \in [0, 14]$，才得以跑满第 1 章提到的 `125 MB` 跨洋 BDP 管道！）、`SACK Permitted`（允许选择性确认）与 `Timestamps`（精准测量 RTT 并通过 PAWS 防止高速链路 32 位序号回绕）。
- **面向字节流（Byte Stream）与虚拟序号**：TCP 对外呈现的是一条无边界的连续字节流。**`Seq` 编排的是每一个字节的位置**，而不是“第几个包”；`Ack` 采用**累积确认**语义，含义是“编号小于 `Ack` 的所有字节我已全部收到，下次请从 `Ack` 开始发”。特别规定：**`SYN` 标志和 `FIN` 标志虽然不携带应用载荷，但各自消耗 1 个序列号**，这样才能确保建连与断连报文也被可靠确认。

**手算 Seq/Ack 轨迹**：设客户端 `ISN_c = 1000`、服务端 `ISN_s = 5000`：
1. 客户端发 `SYN`, `Seq=1000`（消耗 1 虚拟字节）。
2. 服务端回 `SYN+ACK`, `Seq=5000`, `Ack=1001`。
3. 客户端回 `ACK`, `Seq=1001`, `Ack=5001`（纯 ACK 不消耗序号！）。
4. 客户端紧接着发 `200 B` HTTP 请求：`Seq=1001`, `Ack=5001`, `len=200`（占据 1001~1200）。
5. 服务端回 `ACK` + `500 B` 响应：`Seq=5001`, `Ack=1201`, `len=500`（占据 5001~5500）。
6. 客户端先发起关闭，发 `FIN+ACK`, `Seq=1201`, `Ack=5501`（消耗 1 虚拟字节 → 下次若再发 ACK 自身 `Seq` 已变成 `1202`）。

正因为 TCP 是没有消息边界的字节流，应用层调用一次 `write(1000B)`，接收端可能分两次 `read` 收到 `400B + 600B`（所谓“拆包”），也可能把两次 `write` 合并收到（所谓“粘包”）。**正确的工程解法永远是在应用层自行定界**：固定长度、分隔符（如 HTTP 头 `\r\n\r\n`）或长度前缀（如 Protobuf/gRPC/TLS 的 Length Field）。

## 深入追问：三次握手、ISN 与四次挥手

### 三次握手（Three-Way Handshake）的三个灵魂追问

1. **为什么不能是两次握手？**
   假设客户端发出的第一个 `SYN`（`Seq=100`）在网络某处堵车滞留了，超时后客户端重发了新 `SYN`（`Seq=200`），顺利完成通信并关闭连接。**之后**，那个迷失的老 `SYN`（`Seq=100`）突然溜达进了服务端！
   - 若只有两次握手，服务端一收到老 `SYN` 就会直接进入 `ESTABLISHED` 并分配内存/缓冲区资源，回复 `SYN+ACK` 后傻等客户端发数据——**客户端根本没发起新连接，直接丢弃**，服务端资源被僵尸连接白白耗死！
   - 而在三次握手下，服务端回复 `SYN+ACK(ack=101)` 后停留在半连接 `SYN_RCVD`；客户端发现上下文不匹配（不在 `SYN_SENT`），立刻回送 **`RST` 终止**，完美消灭幽灵连接！
   - 同时从信息论看，只有三次握手才能让**双方都确认“对方收发能力均正常”以及“自己提出的初始序列号已被对方准确收到”**。
2. **为什么不必是四次握手？**
   概念上建连需要四个动作（A请求、B确认A、B请求、A确认B），但服务端在收到客户端 `SYN` 时没有应用数据要等待处理，完全可以把“确认 A 的 ACK”与“B 自己的 SYN”合并成单个 `SYN+ACK` 报文捎带发出，省去 1 次无谓延迟。
3. **ISN（初始序列号）为何不能固定从 `0` 或 `1` 开始？**
   两大原因：(a) **防历史迷失报文串话**（若旧连接刚断开、同四元组新连接立刻从 0 开始，旧连接的延迟数据包刚好落在接收窗口内会被当成合法新数据）；(b) **防盲 spoofing 劫持攻击**（攻击者猜中服务端 `Seq` 就能伪造 `RST` 或注入数据）。RFC 6528 规定：
   $$
   \text{ISN} = M + F(\text{local\_ip}, \text{local\_port}, \text{remote\_ip}, \text{remote\_port}, \text{secret\_key})
   $$
   其中 $M$ 是每 $4\,\mu\text{s}$ 自增 1 的单调时钟计时器（32 位回绕约需 4.55 小时），$F$ 是加密哈希（如 Linux 采用 SipHash）。

### 四次挥手与 `TIME_WAIT` 的 `2MSL` 真正含义

TCP 是**全双工**的，客户端发完所有数据调用 `close()` 发送 `FIN`，仅代表“我**不会再发**数据了”，但服务端可能还有响应数据正在回传（处于 `CLOSE_WAIT` **半关闭**状态）——所以服务端往往先立即回一个 `ACK`，等自己业务数据全部发完才发自己的 `FIN`，因此通常拆成四次挥手。

```svg
<!-- caption: 图 5-2：完整的 TCP 11 状态迁移有限状态机（FSM），含主动/被动路径、同时打开与同时关闭 -->
<svg viewBox="0 0 760 448" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr5c" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr5s" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr5r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr5m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="448" rx="10" fill="var(--svg-bg)"/>

  <!-- Legend -->
  <g font-size="10.5">
    <line x1="28" y1="22" x2="54" y2="22" stroke="var(--svg-accent)" stroke-width="2"/><text x="60" y="26" fill="var(--svg-ink)">客户端主动路径</text>
    <line x1="168" y1="22" x2="194" y2="22" stroke="var(--svg-teal)" stroke-width="2"/><text x="200" y="26" fill="var(--svg-ink)">服务端被动路径</text>
    <line x1="308" y1="22" x2="334" y2="22" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="4 2"/><text x="340" y="26" fill="var(--svg-ink)">同时打开/同时关闭</text>
    <line x1="468" y1="22" x2="494" y2="22" stroke="var(--svg-rose)" stroke-width="1.8"/><text x="500" y="26" fill="var(--svg-ink)">主动挥手/超时终止</text>
  </g>

  <!-- STATE BOXES -->
  <g font-size="11.5" font-weight="bold" font-family="monospace" text-anchor="middle">
    <!-- 1. CLOSED -->
    <rect x="315" y="42" width="130" height="32" rx="16" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.8"/>
    <text x="380" y="62" fill="var(--svg-ink)">CLOSED</text>

    <!-- 2. SYN_SENT (left) -->
    <rect x="85" y="114" width="132" height="34" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
    <text x="151" y="135" fill="var(--svg-accent)">SYN_SENT</text>

    <!-- 3. LISTEN (right) -->
    <rect x="542" y="96" width="132" height="34" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="608" y="117" fill="var(--svg-teal)">LISTEN</text>

    <!-- 4. SYN_RCVD (right-mid) -->
    <rect x="542" y="160" width="132" height="34" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="608" y="181" fill="var(--svg-teal)">SYN_RCVD</text>

    <!-- 5. ESTABLISHED (center) -->
    <rect x="302" y="200" width="156" height="40" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2.2"/>
    <text x="380" y="225" fill="var(--svg-green)" font-size="13">ESTABLISHED</text>

    <!-- 6. FIN_WAIT_1 (left) -->
    <rect x="85" y="274" width="132" height="34" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
    <text x="151" y="295" fill="var(--svg-rose)">FIN_WAIT_1</text>

    <!-- 7. CLOSING (center-low) -->
    <rect x="314" y="314" width="132" height="34" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
    <text x="380" y="335" fill="var(--svg-amber)">CLOSING</text>

    <!-- 8. FIN_WAIT_2 (left-lower) -->
    <rect x="85" y="346" width="132" height="34" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
    <text x="151" y="367" fill="var(--svg-rose)">FIN_WAIT_2</text>

    <!-- 9. TIME_WAIT (bottom center) -->
    <rect x="292" y="394" width="176" height="36" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="2"/>
    <text x="380" y="416" fill="var(--svg-rose)">TIME_WAIT (2MSL)</text>

    <!-- 10. CLOSE_WAIT (right) -->
    <rect x="542" y="274" width="132" height="34" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="608" y="295" fill="var(--svg-teal)">CLOSE_WAIT</text>

    <!-- 11. LAST_ACK (right-lower) -->
    <rect x="542" y="346" width="132" height="34" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
    <text x="608" y="367" fill="var(--svg-teal)">LAST_ACK</text>
  </g>

  <!-- TRANSITIONS -->
  <g font-size="9.5" fill="var(--svg-muted)" text-anchor="middle">
    <!-- CLOSED -> SYN_SENT -->
    <path d="M 315 58 Q 151 58 151 110" fill="none" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr5c)"/>
    <text x="218" y="54" fill="var(--svg-accent)">connect() / 发 SYN</text>

    <!-- CLOSED -> LISTEN -->
    <path d="M 445 58 Q 608 58 608 92" fill="none" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr5s)"/>
    <text x="536" y="54" fill="var(--svg-teal)">listen() 被动打开</text>

    <!-- LISTEN -> SYN_RCVD -->
    <line x1="608" y1="130" x2="608" y2="156" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr5s)"/>
    <text x="676" y="146">收 SYN / 发 SYN+ACK</text>

    <!-- SYN_RCVD -> ESTABLISHED -->
    <path d="M 542 178 Q 486 178 462 204" fill="none" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr5s)"/>
    <text x="488" y="168">收 ACK</text>

    <!-- SYN_SENT -> ESTABLISHED -->
    <path d="M 151 148 Q 151 220 298 220" fill="none" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr5c)"/>
    <text x="220" y="212" fill="var(--svg-accent)">收 SYN+ACK / 发 ACK</text>

    <!-- Simultaneous Open: SYN_SENT -> SYN_RCVD -->
    <path d="M 217 131 Q 380 120 538 168" fill="none" stroke="var(--svg-amber)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#arr5m)"/>
    <text x="380" y="128" fill="var(--svg-amber)">同时打开：收 SYN / 发 SYN+ACK</text>

    <!-- ESTABLISHED -> FIN_WAIT_1 -->
    <path d="M 302 232 Q 151 232 151 270" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr5r)"/>
    <text x="220" y="246" fill="var(--svg-rose)">close() / 发 FIN</text>

    <!-- ESTABLISHED -> CLOSE_WAIT -->
    <path d="M 458 232 Q 608 232 608 270" fill="none" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr5s)"/>
    <text x="538" y="246" fill="var(--svg-teal)">收 FIN / 发 ACK</text>

    <!-- FIN_WAIT_1 -> FIN_WAIT_2 -->
    <line x1="151" y1="308" x2="151" y2="342" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr5r)"/>
    <text x="108" y="329">收 ACK</text>

    <!-- FIN_WAIT_1 -> CLOSING (simultaneous close) -->
    <path d="M 217 294 L 310 326" fill="none" stroke="var(--svg-amber)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#arr5m)"/>
    <text x="274" y="302" fill="var(--svg-amber)">收 FIN / 发 ACK</text>

    <!-- FIN_WAIT_1 -> TIME_WAIT (combined FIN+ACK) -->
    <path d="M 205 308 Q 275 370 326 391" fill="none" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="2 2" marker-end="url(#arr5r)"/>
    <text x="282" y="362" font-size="8.8">收FIN+ACK/发ACK</text>

    <!-- CLOSING -> TIME_WAIT -->
    <line x1="380" y1="348" x2="380" y2="390" stroke="var(--svg-amber)" stroke-width="1.6" stroke-dasharray="4 3" marker-end="url(#arr5m)"/>
    <text x="408" y="373">收 ACK</text>

    <!-- FIN_WAIT_2 -> TIME_WAIT -->
    <path d="M 151 380 Q 151 412 288 412" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr5r)"/>
    <text x="218" y="427" fill="var(--svg-rose)">收 FIN / 发 ACK</text>

    <!-- CLOSE_WAIT -> LAST_ACK -->
    <line x1="608" y1="308" x2="608" y2="342" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr5s)"/>
    <text x="668" y="329">close() / 发 FIN</text>

    <!-- LAST_ACK -> CLOSED (route along far right edge) -->
    <path d="M 674 363 L 732 363 L 732 58 L 449 58" fill="none" stroke="var(--svg-teal)" stroke-width="1.5" marker-end="url(#arr5s)"/>
    <text x="722" y="218" transform="rotate(-90 722 218)" fill="var(--svg-teal)">收 ACK → 回到 CLOSED</text>

    <!-- TIME_WAIT -> CLOSED (route along far left edge) -->
    <path d="M 292 418 L 28 418 L 28 58 L 311 58" fill="none" stroke="var(--svg-rose)" stroke-width="1.5" marker-end="url(#arr5r)"/>
    <text x="42" y="236" transform="rotate(-90 42 236)" fill="var(--svg-rose)">等待 2MSL 超时 → CLOSED</text>
  </g>
</svg>
```

**只有主动发起关闭的一方**（以及同时关闭的双方）会进入 **`TIME_WAIT`** 并等待 **`2MSL`**（MSL 为报文段最大生存时间，Linux 硬编码 `TIME_WAIT` 固定 **60 秒**，对应 MSL = 30 s）。原因有二，缺一不可：

1. **保证全双工可靠终止**：主动方发出的最后那个 `ACK` 可能会丢失！若服务端超时没收到 ACK，会重发它的 `FIN`；主动方停留在 `TIME_WAIT` 刚好能接住这个重传的 `FIN` 并补发 ACK，同时重置 2MSL 计时器。若主动方发完 ACK 就立刻 `CLOSED`，服务端将收到冷冰冰的 `RST` 而报连接异常。
2. **让旧连接的迷失报文彻底消亡**：`2MSL` 足以保证“本端发的最后 ACK（1 MSL）+ 对端若未收到重发的 FIN 或在途旧数据（1 MSL）”在全网全部过期丢弃，防止紧接着复用相同四元组建立的新连接被老连接残留数据污染。

> [!WARNING]
> **高并发短连接与 `TIME_WAIT` 调优避坑**：若业务服务端主动关闭海量短连接（如反向代理连后端无 Keep-Alive），本机可能堆积数万 `TIME_WAIT` 导致客户端侧临时端口耗尽。正确做法是**开启连接池复用（Keep-Alive）**，或在客户端侧打开 `net.ipv4.tcp_tw_reuse=1`（依赖 `tcp_timestamps=1`，允许在满足时间戳递增前提下复用超过 1 秒的 `TIME_WAIT`）。**切勿幻想开启 `tcp_tw_recycle`**——该参数在 Linux 4.12 中已被彻底删除，因为在 NAT 环境下多个内网主机共用公网 IP 但各自系统时间戳不同，会被服务端误判为回退乱序而批量丢弃 `SYN`！

## Linux 内核半连接队列与全连接队列

在服务端调用 `listen(fd, backlog)` 时，内核为每个监听套接字维护着**两条**独立队列：

1. **半连接队列（SYN Queue）**：存放收到客户端 `SYN`、已回 `SYN+ACK`、状态处于 `SYN_RCVD` 的连接请求。其上限大致受 `min(backlog, net.core.somaxconn, net.ipv4.tcp_max_syn_backlog)` 及内核哈希表圆整逻辑制约。
2. **全连接队列（Accept Queue）**：收到三次握手最后的 `ACK` 后，内核把连接从半连接队列移入全连接队列，状态变为 `ESTABLISHED`，等待用户态进程调用 `accept()` 取走。其严格上限为：
   $$
   Q_{\text{accept}} = \min\bigl(\text{backlog},\; \text{net.core.somaxconn}\bigr)
   $$

当业务线程处理缓慢导致全连接队列塞满时，Linux 由 `net.ipv4.tcp_abort_on_overflow` 决定行为：默认 `0` 表示**静默丢弃**握手最后一步的 `ACK`（客户端误以为自己已连上，服务端则不断重传 `SYN+ACK`）；设为 `1` 则直接回送 `RST` 让客户端快速感知失败。而当半连接队列被 **SYN Flood** 攻击打满时，开启 **`tcp_syncookies = 1`** 后内核不再分配 `request_sock` 内存，而是直接把 `(源IP/端口、时间戳、协商 MSS 索引)` 做加密哈希编码进服务端回送的 **ISN** 中，等客户端带回 `ACK(ack = ISN + 1)` 验签通过后再分配全连接资源。

## 可运行代码：TCP 11 状态 FSM 仿真器与字节流追踪

```python
class TCPConnectionFSM:
    """完整建模 RFC 9293 的 TCP 11 状态有限状态机。"""

    def __init__(self, name: str):
        self.name = name
        self.state = "CLOSED"
        self.history = ["CLOSED"]

    def _goto(self, new_state: str, note: str) -> str:
        old = self.state
        self.state = new_state
        self.history.append(new_state)
        return f"[{self.name}] {old:11s} --({note})--> {new_state}"

    def on_event(self, event: str) -> str:
        s = self.state
        transitions = {
            ("CLOSED", "ACTIVE_OPEN"):       ("SYN_SENT",    "发 SYN"),
            ("CLOSED", "PASSIVE_OPEN"):      ("LISTEN",      "调用 listen()"),
            ("LISTEN", "RECV_SYN"):          ("SYN_RCVD",    "收 SYN, 发 SYN+ACK"),
            ("SYN_SENT", "RECV_SYN"):        ("SYN_RCVD",    "同时打开: 收 SYN, 发 SYN+ACK"),
            ("SYN_SENT", "RECV_SYN_ACK"):    ("ESTABLISHED", "收 SYN+ACK, 发 ACK"),
            ("SYN_RCVD", "RECV_ACK"):        ("ESTABLISHED", "收 ACK"),
            ("ESTABLISHED", "CLOSE"):        ("FIN_WAIT_1",  "主动 close(), 发 FIN"),
            ("ESTABLISHED", "RECV_FIN"):     ("CLOSE_WAIT",  "收 FIN, 发 ACK"),
            ("FIN_WAIT_1", "RECV_ACK"):      ("FIN_WAIT_2",  "收 ACK"),
            ("FIN_WAIT_1", "RECV_FIN"):      ("CLOSING",     "同时关闭: 收 FIN, 发 ACK"),
            ("FIN_WAIT_1", "RECV_FIN_ACK"):  ("TIME_WAIT",   "收 FIN+ACK, 发 ACK"),
            ("FIN_WAIT_2", "RECV_FIN"):      ("TIME_WAIT",   "收 FIN, 发 ACK"),
            ("CLOSING", "RECV_ACK"):         ("TIME_WAIT",   "收 ACK"),
            ("TIME_WAIT", "TIMEOUT_2MSL"):   ("CLOSED",      "2MSL 超时结束"),
            ("CLOSE_WAIT", "CLOSE"):         ("LAST_ACK",    "被动 close(), 发 FIN"),
            ("LAST_ACK", "RECV_ACK"):        ("CLOSED",      "收 ACK"),
        }
        if event == "RECV_RST" and s != "CLOSED":
            return self._goto("CLOSED", "收到 RST 异常复位")
        key = (s, event)
        if key not in transitions:
            return f"[{self.name}] IGNORED/ERR: 状态 {s} 无法处理事件 {event}"
        nxt, desc = transitions[key]
        return self._goto(nxt, desc)


def trace_seq_ack() -> None:
    """演示字节流模型下 SYN/FIN 各占 1 序号，纯 ACK 不占序号。"""
    c_seq, s_seq = 1000, 5000
    print(f"1. C->S  SYN          Seq={c_seq}                 (消耗 1 虚拟序号)")
    c_seq += 1
    print(f"2. S->C  SYN+ACK      Seq={s_seq}, Ack={c_seq}     (消耗 1 虚拟序号)")
    s_seq += 1
    print(f"3. C->S  ACK          Seq={c_seq}, Ack={s_seq}     (纯 ACK 不消耗)")
    payload_c = 200
    print(f"4. C->S  PSH+ACK(200) Seq={c_seq}, Ack={s_seq}")
    c_seq += payload_c
    payload_s = 500
    print(f"5. S->C  PSH+ACK(500) Seq={s_seq}, Ack={c_seq}")
    s_seq += payload_s
    print(f"6. C->S  FIN+ACK      Seq={c_seq}, Ack={s_seq}     (消耗 1 虚拟序号)")
    c_seq += 1
    print(f"7. S->C  ACK          Seq={s_seq}, Ack={c_seq}")


if __name__ == "__main__":
    print("=== 1. 字节流 Seq/Ack 推进轨迹 ===")
    trace_seq_ack()

    print("\n=== 2. 正常建连与客户端主动关闭 ===")
    cli, srv = TCPConnectionFSM("Client"), TCPConnectionFSM("Server")
    for obj, ev in [
        (cli, "ACTIVE_OPEN"), (srv, "PASSIVE_OPEN"),
        (srv, "RECV_SYN"), (cli, "RECV_SYN_ACK"), (srv, "RECV_ACK"),
        (cli, "CLOSE"), (srv, "RECV_FIN"), (cli, "RECV_ACK"),
        (srv, "CLOSE"), (cli, "RECV_FIN"), (srv, "RECV_ACK"), (cli, "TIMEOUT_2MSL"),
    ]:
        print(" ", obj.on_event(ev))

    print("\n=== 3. 同时关闭路径 (CLOSING 状态) ===")
    a = TCPConnectionFSM("PeerA")
    for ev in ["ACTIVE_OPEN", "RECV_SYN_ACK", "CLOSE", "RECV_FIN", "RECV_ACK", "TIMEOUT_2MSL"]:
        print(" ", a.on_event(ev))

    print("\n=== 4. 异常 RST 与非法转移拦截 ===")
    x = TCPConnectionFSM("BadPeer")
    print(" ", x.on_event("ACTIVE_OPEN"))
    print(" ", x.on_event("RECV_ACK"))
    print(" ", x.on_event("RECV_RST"))
```

预期输出：

```text
=== 1. 字节流 Seq/Ack 推进轨迹 ===
1. C->S  SYN          Seq=1000                 (消耗 1 虚拟序号)
2. S->C  SYN+ACK      Seq=5000, Ack=1001     (消耗 1 虚拟序号)
3. C->S  ACK          Seq=1001, Ack=5001     (纯 ACK 不消耗)
4. C->S  PSH+ACK(200) Seq=1001, Ack=5001
5. S->C  PSH+ACK(500) Seq=5001, Ack=1201
6. C->S  FIN+ACK      Seq=1201, Ack=5501     (消耗 1 虚拟序号)
7. S->C  ACK          Seq=5501, Ack=1202

=== 2. 正常建连与客户端主动关闭 ===
  [Client] CLOSED      --(发 SYN)--> SYN_SENT
  [Server] CLOSED      --(调用 listen())--> LISTEN
  [Server] LISTEN      --(收 SYN, 发 SYN+ACK)--> SYN_RCVD
  [Client] SYN_SENT    --(收 SYN+ACK, 发 ACK)--> ESTABLISHED
  [Server] SYN_RCVD    --(收 ACK)--> ESTABLISHED
  [Client] ESTABLISHED --(主动 close(), 发 FIN)--> FIN_WAIT_1
  [Server] ESTABLISHED --(收 FIN, 发 ACK)--> CLOSE_WAIT
  [Client] FIN_WAIT_1  --(收 ACK)--> FIN_WAIT_2
  [Server] CLOSE_WAIT  --(被动 close(), 发 FIN)--> LAST_ACK
  [Client] FIN_WAIT_2  --(收 FIN, 发 ACK)--> TIME_WAIT
  [Server] LAST_ACK    --(收 ACK)--> CLOSED
  [Client] TIME_WAIT   --(2MSL 超时结束)--> CLOSED

=== 3. 同时关闭路径 (CLOSING 状态) ===
  [PeerA] CLOSED      --(发 SYN)--> SYN_SENT
  [PeerA] SYN_SENT    --(收 SYN+ACK, 发 ACK)--> ESTABLISHED
  [PeerA] ESTABLISHED --(主动 close(), 发 FIN)--> FIN_WAIT_1
  [PeerA] FIN_WAIT_1  --(收 FIN, 发 ACK)--> CLOSING
  [PeerA] CLOSING     --(收 ACK)--> TIME_WAIT
  [PeerA] TIME_WAIT   --(2MSL 超时结束)--> CLOSED

=== 4. 异常 RST 与非法转移拦截 ===
  [BadPeer] CLOSED      --(发 SYN)--> SYN_SENT
  [BadPeer] IGNORED/ERR: 状态 SYN_SENT 无法处理事件 RECV_ACK
  [BadPeer] SYN_SENT    --(收到 RST 异常复位)--> CLOSED
```

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 服务端出现海量 `CLOSE_WAIT` 连接直到文件描述符（FD）耗尽 | 服务端应用程序代码 BUG：收到对端 `FIN` 后未及时调用 `close()`（常见于异常分支泄漏 Socket 或连接池死锁） | 用 `ss -tanp` 定位持有 `CLOSE_WAIT` 的进程 PID，排查业务 `try/finally` 与超时关闭逻辑（**调内核参数没用！**） |
| 压测时后端 CPU/内存空闲，却间歇性出现大量建连超时（1s/3s 退避） | 全连接队列 `Accept Queue` 溢出且 `tcp_abort_on_overflow=0` 静默丢弃握手最后 ACK | `ss -lnt` 对比 `Recv-Q` 与 `Send-Q`，`nstat -az TcpExtListenDrops`；调大 `somaxconn` 与应用 `backlog` |
| 业务认为 TCP 每次 `send(json)` 对端就会一次 `recv(json)` 完整收到 | 把无边界字节流当成了 UDP 报文，高负载或分片下立即触发 JSON 解析失败 | 增加 4 字节大端长度头（Length-Prefixed Framing）或分隔符协议，循环 `recv` 拼包 |
| 在反向代理后误配 `tcp_tw_recycle=1` 造成大量移动端用户偶发连不上 | NAT 出口下多终端共用源 IP，系统时间戳不一导致内核丢弃较旧时间戳的 `SYN` | 确保禁用 `tcp_tw_recycle`（现代内核已移除）；改用 Keep-Alive 长连接复用与合理 `tcp_tw_reuse` |

## 本章小结

- UDP 仅 8 B 首部、按二元组分用并保留消息边界；TCP 凭 20 B+ 首部与四元组分用实现了单端口百万并发与全双工可靠字节流。
- **三次握手**靠随机单调递增 ISN 与二次确认消除历史滞留 `SYN` 与盲攻击；**四次挥手**支持半关闭，主动方的 **`TIME_WAIT` (2MSL)** 同时担保最后 ACK 可靠重传与旧四元组迷失包消亡。
- 生产排查中，**`CLOSE_WAIT` 堆积几乎永远是应用代码未调 `close()`**，而 **`TIME_WAIT` 堆积要分清主动/被动方向**；建连抖动必查 `Accept Queue`（`somaxconn` / `ListenDrops`）。

下一章第 6 章，我们进入 `ESTABLISHED` 状态内部的心脏地带：**滑动窗口、SACK、Jacobson/Karels RTT 估算、TCP Reno AIMD 锯齿、CUBIC 三次方程与 Google BBR 带宽时延积模型**。

## 动手练习与思考题

1. **握手丢失演练**：假设客户端发出的三次握手**第 3 个包（纯 ACK）**在网络中丢失了。请描述此时客户端和服务端各自处于什么状态？如果客户端此时**紧接着**就发送了第一个 HTTP GET 请求（携带有 `ACK=1` 标志），服务端会接受还是拒绝？

<details>
<summary>参考答案与解题思路</summary>

第 3 个包丢失后，客户端**已处于 `ESTABLISHED`**（它以为连接已经好了），而服务端仍卡在 **`SYN_RCVD`**。

此时有两种恢复路径：
1. 若客户端先不发数据，服务端会按指数退避（如 1s, 2s, 4s...）重传 `SYN+ACK`；客户端收到后立即补发 `ACK`，服务端转入 `ESTABLISHED`。
2. 若客户端立刻发出了携带数据的 HTTP GET 报文段，注意**所有握手之后的 TCP 报文段都置有 `ACK=1` 位**，且其 `Ack` 号恰等于服务端 `ISN_s + 1`！因此服务端在 `SYN_RCVD` 状态下收到这个数据包后，会将其视为合法的第 3 次握手确认，**直接推进到 `ESTABLISHED` 并顺势把 HTTP GET 载荷收下处理**，并不会拒绝！

</details>

2. **字节流序号计算**：一次 TCP 连接中客户端 `ISN_c = 42000`，服务端 `ISN_s = 8000`。完成三次握手后，客户端连续发了 3 段数据（长度分别为 `100 B`、`1460 B`、`500 B`），期间**第 2 段丢失了**，但第 1、3 段均成功到达服务端。请写出：(a) 这 3 段的 `Seq`；(b) 服务端收到第 1 段、第 3 段后分别回送的 `Ack` 号；(c) 为什么第 3 段不会让 `Ack` 前进？

<details>
<summary>参考答案与解题思路</summary>

握手后 `c_seq = 42001`，`s_seq = 8001`：

(a) 三段数据的起始 `Seq` 分别为：
- 第 1 段：`Seq = 42001`（覆盖 `42001 ~ 42100`）
- 第 2 段：`Seq = 42101`（覆盖 `42101 ~ 43560`，丢失！）
- 第 3 段：`Seq = 43561`（覆盖 `43561 ~ 44060`）

(b) 服务端响应的 `Ack` 号：
- 收到第 1 段后：期望下一个字节是 `42101`，故回 **`Ack = 42101`**。
- 收到第 3 段后：由于 `42101 ~ 43560` 仍是空洞，按**累积确认（Cumulative ACK）**语义，服务端依然只能回重复确认 **`Ack = 42101`**（同时若启用 SACK，会在 TCP Options 里附带 `SACK=[43561, 44061)` 提示发送方第 3 段已缓存，只需补发第 2 段！）。

</details>

3. **Window Scale 与 BDP 对齐**：在第 1 章的跨太平洋链路（$10\text{ Gbps}$, $\text{RTT} = 100\text{ ms}$, $\text{BDP} = 125\text{ MB}$）上，若 TCP 首部里的 `Window Size` 只有 16 bit，请计算最小需要协商多大的 **Window Scale 移位因子 $s$** 才能让通告窗口完整覆盖该 BDP？

<details>
<summary>参考答案与解题思路</summary>

16 bit 无符号最大值是 $2^{16} - 1 = 65{,}535\text{ B}$。启用 Window Scale 移位因子 $s$ 后，最大可表达窗口为 $65{,}535 \times 2^s$。

要求：

$$
65{,}535 \times 2^s \ge 125{,}000{,}000 \implies 2^s \ge 1907.38
$$

因为 $2^{10} = 1024 < 1907.38$，而 $2^{11} = 2048 \ge 1907.38$，故最小需要 **`s = 11`**（此时可通告最大窗口为 $65535 \times 2048 \approx 134.2\text{ MB}$，略大于 125 MB；RFC 7323 允许最大 $s = 14$，约 1 GiB）。

</details>

4. **`TIME_WAIT` 端口耗尽计算**：一台压测机只有一个源 IP，临时端口范围设为 `1024 ~ 65535`（共 `64,512` 个可用端口），压测目标为**单一**后端 `10.0.0.5:80`。每次请求都由压测机主动关闭短连接（`TIME_WAIT` 持续 60 s，未开 `tcp_tw_reuse`）。请问这台压测机理论上的最大 QPS（每秒新建连接数）上限是多少？怎样在不增加压测机数量的前提下把 QPS 提升 10 倍以上？

<details>
<summary>参考答案与解题思路</summary>

因为所有连接的目标 IP 与端口固定，且每个端口关闭后要被 `TIME_WAIT` 冻结 **60 秒**，理论最大新建连接速率上限为：

$$
\text{QPS}_{\max} = \frac{64{,}512}{60\text{ s}} \approx \mathbf{1{,}075\text{ req/s}}
$$

突破方案（按工程推荐优先级）：
1. **改用 HTTP Keep-Alive 长连接复用**：避免频繁建断连，单条端口即可跑出数万 QPS。
2. **绑定多个客户端源 IP**（如为压测机增加 10 个虚拟 IP，四元组空间立刻放大 10 倍）。
3. **开启 `net.ipv4.tcp_tw_reuse = 1`**（确保 `tcp_timestamps = 1`），允许客户端在满足时间戳保护下快速复用已超 1 s 的 `TIME_WAIT` 端口，或者让服务端先发 `FIN`（让大量 `TIME_WAIT` 分摊到多台后端集群上）。

</details>
