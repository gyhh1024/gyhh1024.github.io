---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 5
series_title: 计算机网络
tags: [UDP与TCP, 三次握手, 四次挥手, TCP状态机]
title: 计算机网络 05 · 传输层：UDP 与 TCP 状态机/建连断连
summary: 用程序员视角讲 UDP/TCP：端口复用、字节流定界、握手挥手与状态机，配抓包排错、可运行代码和面试速查；学完能定位 CLOSE_WAIT 堆积、建连超时与端口耗尽。
---

## 本章目标与前置知识

网络层的 IP 只负责把数据报从一台**主机**送到另一台**主机**：它不区分这台机器上同时跑着的浏览器、SSH 和数据库进程，也不保证送达。**传输层（Transport Layer）**要做的，是在两个**进程**之间架起逻辑通道。这一章的内容几乎每天都在后端告警、移动端弱网和面试题里出现。读完本章，你应该具备下面这些能直接用的能力：

- 能判断业务该用 UDP 还是 TCP，并讲清「Nginx 只监听一个 443 端口，为什么能同时扛上百万连接」以及「单个客户端为什么连不满」。
- 能用 `ss`、`tcpdump`、Wireshark 读出一次握手与挥手，定位 `CLOSE_WAIT` 堆积、全连接队列溢出和 `TIME_WAIT` 端口耗尽。
- 能手算任意时刻的 `Seq` / `Ack`，并写出长度前缀定界代码，避免把 TCP 字节流当消息用。
- 能沿着 TCP 11 状态机说清每个状态是谁在等谁、正常路径怎么走、哪些异常会触发 `RST`。
- 面试能完整回答三次握手、四次挥手、ISN、2MSL、SYN Cookie、半/全连接队列等高频题，并给出工程取舍。

**前置知识**：第 1 章封装与第 3 章 IPv4 首部；会使用基础 Socket API（`listen` / `accept` / `connect` / `close`）即可，不需要提前背状态机。

## 程序员视角：这章用在哪

你写的每一行 `net/http`、`fetch`、`sql.Open`，最后都会落在这章的机制上。后端最常见的三类告警是：服务端 `CLOSE_WAIT` 越堆越多直到文件描述符耗尽、压测时建连间歇性超时、短连接打满导致 `TIME_WAIT` 和临时端口耗尽。它们的根因都在本章：前者几乎总是应用代码收到 `FIN` 后没 `close()`，中者是全连接队列满了把最后的 `ACK` 丢了，后者是主动关闭方被 `2MSL` 困住端口。排查顺序也很固定：先 `ss` 看状态与队列，再 `tcpdump` 看握手/挥手报文，最后回到应用日志和代码。

客户端、实时业务和嵌入式同样绕不开。移动端切 Wi-Fi/5G、连接池没复用、HTTP/1.1 短连接过多，都会放大握手和 `TIME_WAIT` 成本；游戏帧同步、音视频 RTP、DNS 和 QUIC/HTTP3 选择 UDP 或直接构建在 UDP 之上，是因为它们不想被 TCP 的队头阻塞和重传节奏绑死；做嵌入式或 IoT 时，lwIP、RT-Thread 这类协议栈的状态机和缓冲区配置就是本章 11 状态机的精简实现，内存不够时调 `MSS`、窗口和 `backlog` 都是日常。

面试层面，传输层是网络题里最容易深挖的部分：面试官常从「输入 URL 到页面返回」一路问到三次握手，再追问「为什么不是两次」「TIME_WAIT 等多久」「大量 CLOSE_WAIT 怎么办」「单机百万连接怎么做到」。把本章的机制和排查命令讲清楚，比背结论更有说服力。

- **做后端 / 网关 / SRE**：会看 `ss -lnt` 的 `Recv-Q` / `Send-Q`，会调 `backlog` 与 `net.core.somaxconn`，能从 `nstat` 的 `TcpExtListenDrops` 判断队列溢出。
- **做客户端 / 移动端**：理解连接池、Keep-Alive、`TIME_WAIT` 与 `ip_local_port_range` 的关系，知道什么场景该复用连接、什么场景该换长连接。
- **做实时音视频 / 游戏 / QUIC**：知道 UDP 保留消息边界、没有拥塞控制，可靠性和拥塞控制要么自己做，要么直接交给 QUIC。
- **做嵌入式 / IoT**：lwIP 等协议栈的状态机、半连接/全连接队列和内存上限都对应本章概念，读源码时能对上号。
- **可以先跳过**：首部每一位的精确位置、校验和的手算过程（Wireshark 会替你算）、同时打开/同时关闭这类极罕见路径，以及 `tcp_tw_recycle` 的历史细节——知道「已被删除、别开」即可。

## 复用与分用、五元组与 UDP 首部

操作系统内核靠**端口号（16 bit，`0~65535`）**把同一台主机上的不同进程隔开。一个完整的传输层通信端点由**五元组**唯一标识：`(协议, 源 IP, 源端口, 目的 IP, 目的端口)`。

- **UDP 套接字（无连接）**：分用只看二元组 `(目的 IP, 目的端口)`。只要两个数据包目的地址和端口相同，即便来自两台完全不同的远端主机，内核也会把它们投进**同一个 UDP Socket**；报文自身附带源地址，应用用 `recvfrom` 自行区分。
- **TCP 套接字（面向连接）**：分用必须匹配四元组 `(源 IP, 源端口, 目的 IP, 目的端口)`。这解释了那个高频问题：**为什么 Nginx 只监听一个 `443` 端口，却能同时承载上百万条 HTTPS 连接？** 因为每个客户端的 `(源 IP, 源端口)` 组合不同，内核能拆成上百万个独立的连接 Socket。反过来，**单个客户端进程**连往**同一台目标服务器的固定 IP:端口**时，最多只能同时发起约 `ephemeral port` 范围（Linux 默认 `32768~60999`，约 28,232 个）条并发连接；想突破就得增加客户端本地 IP，或扩大 `ip_local_port_range`。注意端口耗尽是「客户端连同一个目标」的限制，不是「服务端只能接这么多连接」。

**UDP（User Datagram Protocol）**的设计哲学是「能省则省」，首部只有 **8 字节**：源端口（16 bit）、目的端口（16 bit）、总长度（16 bit）、校验和（16 bit）。校验和会额外拼入一个包含源/目的 IP、协议号 `17` 与 UDP 长度的 12 字节**伪首部（Pseudo-header）**：在 IPv4 中校验和可选，IPv6 中强制开启。由于不建连、不保证顺序、没有拥塞控制，且**保留应用层消息边界**（一次 `sendto` 对应一次完整接收，不会合并也不会拆开），UDP 成了 DNS、实时音视频 RTP、在线游戏帧同步以及 **QUIC / HTTP/3** 的底座。

### 看一眼真实端口：`ss` 与 `tcpdump`

```bash
# 列出所有监听中的 TCP/UDP 端口及进程（-l 监听，-n 数字，-t/-u 协议，-p 进程）
sudo ss -lntup | head -20

# 抓 5 个 53 端口的 UDP 包，-X 同时看十六进制与 ASCII
sudo tcpdump -i any -nn -c 5 -X 'udp port 53'
```

预期你会看到 `ss` 输出里 `0.0.0.0:443` 或 `[::]:443` 处于 `LISTEN`，后面跟着 `users:(("nginx",pid=...,fd=...))`；`tcpdump` 里每个 UDP 报文的前 8 个字节就是上述四个 16 位字段，后面才是 DNS 载荷。想看应用层的消息边界，同一个 UDP 包在 Wireshark 里是一条完整的 DNS 查询；换成 TCP，同样的 DNS 响应就要先靠 2 字节长度前缀切分。

## TCP 20 字节固定首部与字节流模型

与 UDP 的极简相反，**TCP（Transmission Control Protocol）**为了在不可靠的 IP 之上构建可靠、有序、全双工、带流控和拥塞控制的通道，付出了 **20 字节固定首部 + 可变 Options** 的代价。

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

首部里真正需要记住的是这几组字段：源/目的端口（各 16 bit）、`Seq`（32 bit）、`Ack`（32 bit）、4 bit 首部长度（单位 4 字节）、8 个控制位、16 bit 窗口、16 bit 校验和、16 bit 紧急指针。逐位背图没有意义，但看到 `[S]`、`[S.]`、`[F.]`、`[R]`、`[P.]` 这些抓包标记时要能反应过来。

TCP 首部中两个常被忽视、却直接影响性能的机制：

- **四个握手阶段协商的选项**：`MSS`（最大报文段载荷，常见值 1460，等于以太网 1500 减去 20 字节 IP 头与 20 字节 TCP 头）；`Window Scale`（16 位窗口字段最大只能写 65,535 字节，乘以 2 的 s 次方后，s 最大 14，才能覆盖跨洋链路的 BDP）；`SACK Permitted`（允许选择性确认）；`Timestamps`（精准测 RTT，并通过 PAWS 防止高速链路 32 位序号回绕）。
- **面向字节流与虚拟序号**：TCP 对外是一条无边界的连续字节流。**`Seq` 编排的是每一个字节的位置**，不是「第几个包」；`Ack` 是**累积确认**，含义是「编号小于 `Ack` 的字节我都收到了，下次从 `Ack` 开始发」。特别规定：**`SYN` 和 `FIN` 虽然不携带应用载荷，但各自消耗 1 个序列号**，所以建连与断连报文也能被可靠确认。

**手算 Seq/Ack 轨迹**：设客户端 `ISN_c = 1000`、服务端 `ISN_s = 5000`：

1. 客户端发 `SYN`，`Seq=1000`（消耗 1 个虚拟字节）。
2. 服务端回 `SYN+ACK`，`Seq=5000`，`Ack=1001`。
3. 客户端回 `ACK`，`Seq=1001`，`Ack=5001`（纯 ACK 不消耗序号）。
4. 客户端紧接着发 200 B HTTP 请求：`Seq=1001`，`Ack=5001`，`len=200`（占据 1001~1200）。
5. 服务端回 `ACK` + 500 B 响应：`Seq=5001`，`Ack=1201`，`len=500`（占据 5001~5500）。
6. 客户端发起关闭，发 `FIN+ACK`，`Seq=1201`，`Ack=5501`（消耗 1 个虚拟字节，之后若再发 ACK 自身 `Seq` 已是 1202）。

正因为 TCP 没有消息边界，应用层调用一次 `write(1000B)`，接收端可能分两次 `read` 收到 400 B + 600 B（「拆包」），也可能把两次 `write` 合并收到（「粘包」）。**正确的工程解法永远是在应用层自行定界**：固定长度、分隔符（HTTP 头用 `\r\n\r\n`）或长度前缀（Protobuf/gRPC/TLS 都用 Length Field）。

### 应用层定界：4 字节长度前缀

下面这段代码可以直接运行，它演示了「先读满 4 字节长度头，再循环读满 body」的标准写法。注意 `recv(n)` 只保证最多返回 n 字节，不保证一次读满，必须自己循环。

```python
import socket
import struct


def send_frame(sock: socket.socket, payload: bytes) -> None:
    """发送一条消息：4 字节大端长度前缀 + 原始载荷。"""
    sock.sendall(struct.pack("!I", len(payload)) + payload)


def recv_exact(sock: socket.socket, n: int) -> bytes:
    """循环 recv 直到读满 n 字节；对端提前关闭则抛异常。"""
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("对端在读完之前关闭了连接")
        buf.extend(chunk)
    return bytes(buf)


def recv_frame(sock: socket.socket) -> bytes:
    """先读 4 字节长度头，再按长度读满 body，避免粘包/拆包。"""
    (length,) = struct.unpack("!I", recv_exact(sock, 4))
    return recv_exact(sock, length)


if __name__ == "__main__":
    a, b = socket.socketpair()  # Python 3.5+ 在 Unix/Windows 均可用
    send_frame(a, b"hello, tcp")
    print(recv_frame(b))  # 预期输出: b'hello, tcp'
    a.close()
    b.close()
```

预期输出：`b'hello, tcp'`。

## 深入追问：三次握手、ISN 与四次挥手

### 三次握手（Three-Way Handshake）的三个灵魂追问

1. **为什么不能是两次握手？** 假设客户端发出的第一个 `SYN`（`Seq=100`）在网络里堵车滞留，超时后客户端重发了新 `SYN`（`Seq=200`），顺利完成通信并关闭连接。**之后**，那个迷失的老 `SYN`（`Seq=100`）突然溜达进了服务端。若只有两次握手，服务端一收到老 `SYN` 就直接进入 `ESTABLISHED` 并分配内存/缓冲区，回 `SYN+ACK` 后傻等客户端发数据；客户端根本没发起新连接，直接丢弃，服务端资源就被僵尸连接白白耗死。三次握手下，服务端回复 `SYN+ACK(ack=101)` 后停在 `SYN_RCVD`；客户端发现上下文不匹配（不在 `SYN_SENT`），立刻回 **`RST`** 终止，幽灵连接被消灭。同时，只有三次握手才能让**双方都确认「对方收发能力正常」以及「自己的初始序列号已被对方准确收到」**。
2. **为什么不必是四次握手？** 概念上建连需要四个动作（A 请求、B 确认 A、B 请求、A 确认 B），但服务端收到客户端 `SYN` 时没有应用数据要等，完全可以把「确认 A 的 ACK」与「B 自己的 SYN」合并成一个 `SYN+ACK` 捎带发出，省掉 1 次无谓延迟。
3. **ISN（初始序列号）为何不能固定从 `0` 或 `1` 开始？** 两个原因：一是**防历史迷失报文串话**——旧连接刚断开、同四元组新连接立刻从 0 开始，旧连接的延迟数据包刚好落在接收窗口内就会被当成合法新数据；二是**防盲 spoofing 劫持**——攻击者猜中服务端 `Seq` 就能伪造 `RST` 或注入数据。RFC 6528 要求 ISN 既不可预测、又大致随时间递增，具体构造见折叠块。

<details>
<summary>数学推导（可选看）：RFC 6528 的 ISN 生成公式与回绕时间</summary>

RFC 6528 给出的经典构造是：

$$
\text{ISN} = M + F(\text{local\_ip}, \text{local\_port}, \text{remote\_ip}, \text{remote\_port}, \text{secret\_key})
$$

其中 $M$ 是每 $4\,\mu\text{s}$ 递增 1 的 32 位单调计时器，$F$ 是以四元组和内核密钥为输入的加密哈希（Linux 采用 SipHash 一类实现）。$M$ 单独看是可预测的，加上 $F$ 的随机偏移后，外部观测者就难以猜出下一个连接的 ISN。

计时器回绕时间可以直接估算：

$$
T_{\text{wrap}} = 2^{32} \times 4\,\mu\text{s} \approx 4.77\ \text{h}
$$

也就是说约 4.77 小时后 32 位计数器才会回到同一个值。这保证了短时间内同一四元组的两个连接不会撞上相同序号；再叠加三次握手的双向确认，滞留在网络里的旧 `SYN` 无法冒充新连接。

这里的关键是「不可预测」与「单调」并不矛盾：递增性让接收端能按 PAWS 等机制判断新旧，密钥哈希则让攻击者无法从外部时间推算精确值。实际部署里还常配合每连接随机化的初始窗口，进一步压缩盲猜空间。

</details>

### 四次挥手与 `TIME_WAIT` 的 `2MSL` 真正含义

TCP 是**全双工**的。客户端发完所有数据调用 `close()` 发送 `FIN`，只代表「我**不会再发**数据了」，服务端可能还有响应数据正在回传（处于 `CLOSE_WAIT` **半关闭**状态）——所以服务端往往先立即回一个 `ACK`，等自己业务数据全部发完才发自己的 `FIN`，因此通常拆成四次挥手。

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

1. **保证全双工可靠终止**：主动方发出的最后那个 `ACK` 可能会丢。若服务端超时没收到 ACK，会重发它的 `FIN`；主动方停在 `TIME_WAIT` 刚好能接住重传的 `FIN` 并补发 ACK，同时重置 2MSL 计时器。若主动方发完 ACK 就立刻 `CLOSED`，服务端将收到冷冰冰的 `RST` 而报连接异常。
2. **让旧连接的迷失报文彻底消亡**：`2MSL` 足以保证「本端发的最后 ACK（1 MSL）+ 对端若未收到重发的 FIN 或在途旧数据（1 MSL）」在全网过期丢弃，防止紧接着复用相同四元组建立的新连接被老连接残留数据污染。

> [!WARNING]
> **高并发短连接与 `TIME_WAIT` 调优避坑**：若业务服务端主动关闭海量短连接（如反向代理连后端无 Keep-Alive），本机可能堆积数万 `TIME_WAIT` 导致客户端侧临时端口耗尽。正确做法是**开启连接池复用（Keep-Alive）**，或在客户端侧打开 `net.ipv4.tcp_tw_reuse=1`（依赖 `tcp_timestamps=1`，允许在满足时间戳递增前提下复用超过 1 秒的 `TIME_WAIT`）。**切勿幻想开启 `tcp_tw_recycle`**——该参数在 Linux 4.12 中已被彻底删除，因为在 NAT 环境下多个内网主机共用公网 IP 但各自系统时间戳不同，会被服务端误判为回退乱序而批量丢弃 `SYN`。

### 用 `tcpdump` 看一次握手与挥手

```bash
# -S 打印绝对序号；只抓 SYN/FIN/RST；-c 12 抓满 12 个包自动退出
sudo tcpdump -i any -nn -S -c 12 \
  'host 10.0.0.5 and tcp port 443 and (tcp[tcpflags] & (tcp-syn|tcp-fin|tcp-rst) != 0)'
```

典型输出（为聚焦首部字段，省略了 options 细节，实际包还会带 `mss`、`sackOK`、`TS val`、`wscale`）：

```text
14:02:11.100 IP 10.0.0.8.52144 > 10.0.0.5.443: Flags [S],  seq 1000, win 64240, length 0
14:02:11.118 IP 10.0.0.5.443 > 10.0.0.8.52144: Flags [S.], seq 5000, ack 1001, win 65160, length 0
14:02:11.119 IP 10.0.0.8.52144 > 10.0.0.5.443: Flags [.],  ack 5001, win 64240, length 0
14:02:12.800 IP 10.0.0.8.52144 > 10.0.0.5.443: Flags [F.], seq 1201, ack 5501, length 0
14:02:12.819 IP 10.0.0.5.443 > 10.0.0.8.52144: Flags [.],  ack 1202, win 65160, length 0
14:02:12.850 IP 10.0.0.5.443 > 10.0.0.8.52144: Flags [F.], seq 5501, ack 1202, length 0
14:02:12.851 IP 10.0.0.8.52144 > 10.0.0.5.443: Flags [.],  ack 5502, win 64240, length 0
```

读法：`[S]` 是客户端 SYN，`[S.]` 是服务端 SYN+ACK（`.` 表示 ACK 置位），`[.]` 是纯 ACK，`[F.]` 是 FIN+ACK。看 `seq` 和 `ack` 的推进，就能验证「SYN/FIN 各占 1 个序号、纯 ACK 不占」；看第 4~7 行，能看出谁先发起关闭、谁进 `TIME_WAIT`（这里是客户端 10.0.0.8 主动关闭）。如果只看到 `[S]` 反复重传却没有任何 `[S.]`，优先查安全组/防火墙、路由和服务端半连接队列。

## Linux 内核半连接队列与全连接队列

服务端调用 `listen(fd, backlog)` 时，内核为每个监听套接字维护**两条**独立队列：

1. **半连接队列（SYN Queue）**：存放收到客户端 `SYN`、已回 `SYN+ACK`、状态处于 `SYN_RCVD` 的连接请求。其上限大致受 `min(backlog, net.core.somaxconn, net.ipv4.tcp_max_syn_backlog)` 与内核哈希表圆整逻辑制约。
2. **全连接队列（Accept Queue）**：收到三次握手最后的 `ACK` 后，内核把连接从半连接队列移入全连接队列，状态变为 `ESTABLISHED`，等待用户态进程调用 `accept()` 取走。它的严格上限是 `backlog` 与 `net.core.somaxconn` 两者中的较小值。

当业务线程处理缓慢导致全连接队列塞满时，Linux 由 `net.ipv4.tcp_abort_on_overflow` 决定行为：默认 `0` 表示**静默丢弃**握手最后一步的 `ACK`（客户端误以为自己已连上，服务端则不断重传 `SYN+ACK`）；设为 `1` 则直接回送 `RST`，让客户端快速感知失败。而当半连接队列被 **SYN Flood** 打满时，开启 **`tcp_syncookies = 1`** 后内核不再分配 `request_sock` 内存，而是把源 IP、源端口、时间戳、协商 MSS 等做加密哈希编码进服务端回送的 **ISN** 中，等客户端带回 `ACK(ack = ISN + 1)` 验签通过后再分配全连接资源。

<details>
<summary>数学推导（可选看）：全连接队列上限公式与两种溢出行为的取舍</summary>

全连接队列的实际上限为：

$$
Q_{\text{accept}} = \min(\text{backlog},\ \text{net.core.somaxconn})
$$

其中 `backlog` 来自应用调用 `listen()` 的第二个参数（Nginx 的 `listen ... backlog=`、Go 的 `net.Listen` 默认值、Java 的 `ServerSocket(port, backlog)` 都会影响它），`net.core.somaxconn` 是内核上限。很多框架的应用层默认 backlog 很小（例如旧版本 Nginx 默认 511），即使把 `somaxconn` 调到 65535，如果不改应用参数，队列上限仍然是 511。

溢出时有两种策略，取舍如下：

- `tcp_abort_on_overflow = 0`（默认）：内核丢掉最后一个 `ACK`，客户端认为连接已建立并可能已经开始发请求，实际请求会悬空；服务端重传 `SYN+ACK`。优点是不会把瞬时突发直接拒掉，缺点是把失败推迟到超时，客户端看到的是「握手成功但首包无响应」，排查更难。
- `tcp_abort_on_overflow = 1`：内核回 `RST`，客户端立即得到 `connection reset`。优点是可观测、失败快，缺点是在流量突增时会放大失败率。

生产上更常见的做法不是二选一，而是把应用 `backlog` 与 `somaxconn` 对齐、把 `accept` 循环做成多线程/多进程且不阻塞，并用监控盯住队列使用率。

</details>

```bash
# 查看监听套接字：Recv-Q=当前全连接队列积压，Send-Q=队列上限
ss -lnt 'sport = :443'

# 累计因全连接队列满而丢弃/溢出（Linux，nstat 来自 iproute2）
nstat -az TcpExtListenDrops TcpExtListenOverflows 2>/dev/null \
  || netstat -s | grep -iE 'listen|overflow'
```

如果 `ss` 里 `Recv-Q` 长期贴近 `Send-Q`，且 `TcpExtListenDrops` 持续增长，说明进程 `accept()` 速度跟不上或 `backlog` 太小；如果队列没满但客户端仍建连超时，就要转去查防火墙、路由、SYN 队列和 `syncookies`。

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

跑完这段代码，重点看三件事：`SYN`/`FIN` 之后 `Seq` 加 1 而纯 ACK 不加；主动关闭方最终走 `TIME_WAIT`，被动关闭方走 `CLOSE_WAIT → LAST_ACK`；`RST` 是任意非 `CLOSED` 状态的兜底出口。

## 抓包排错：从 SYN 到 TIME_WAIT 的证据链

线上遇到「接口偶发超时」「建连失败」「连接数暴涨」时，不要先改内核参数，按下面顺序拿证据：

| 观察到的现象 | 大概率原因 | 下一步 |
| --- | --- | --- |
| 客户端反复重传 `[S]`，服务端没有 `[S.]` | 安全组/防火墙丢弃、路由不通、服务端 SYN 队列满或 `syncookies` 未开 | 先 `tcpdump` 在两端同时抓，确认包到没到；再查 `ss -lnt` 与 `nstat` |
| 三次握手完成，随后出现 `[R]` | 全连接队列溢出且 `tcp_abort_on_overflow=1`；或端口未监听；或应用 accept 后立即关闭 | 看 `ss -lnt` 的 `Recv-Q/Send-Q`，看 `TcpExtListenDrops`，查应用 accept 循环与异常分支 |
| `ss -lnt` 的 `Recv-Q` 持续贴近 `Send-Q` | 应用 `accept()` 慢、线程池满或 `backlog` 太小 | 先扩容/优化 accept 与业务处理，再调大应用 backlog 与 `somaxconn` |
| 大量 `CLOSE_WAIT` 且 PID 指向业务进程 | 应用收到对端 FIN 后没调用 `close()`，常见于异常分支泄漏 Socket 或连接池死锁 | 用 `ss -tanp state close-wait` 找到 PID，再查代码 `try/finally`；**调内核参数没用** |
| 大量 `TIME_WAIT` 且临时端口接近耗尽 | 主动关闭方是压测机/代理，短连接过多且没复用 | 开 Keep-Alive/连接池；必要时 `tcp_tw_reuse=1`（需 timestamps）；别开 `tcp_tw_recycle` |
| `ESTABLISHED` 很多但业务无响应 | 双端都在等：接收缓冲满、应用卡死、或 `rwnd=0` 零窗口 | `ss -tanpi` 看 `Recv-Q` 与 `Win`，Wireshark 过滤 `tcp.analysis.zero_window` |

```bash
# 1) 各状态连接数量（先看全局有没有异常状态堆积）
ss -tan | awk 'NR>1 {c[$1]++} END {for (s in c) print s, c[s]}' | sort -k2 -nr

# 2) 谁在 CLOSE_WAIT / TIME_WAIT（-p 需要 root 或同用户）
sudo ss -tanp state close-wait | head -20
sudo ss -tanp state time-wait '( dport = :443 )' | head -20

# 3) 临时端口范围与当前 TIME_WAIT 数量
sysctl net.ipv4.ip_local_port_range

# 4) 只看握手/挥手/RST 的关键包
sudo tcpdump -i any -nn -S -c 30 \
  'tcp port 443 and (tcp[tcpflags] & (tcp-syn|tcp-fin|tcp-rst) != 0)'
```

Wireshark 里常用的显示过滤器：

- `tcp.flags.syn == 1 && tcp.flags.ack == 0`：只看 SYN，排查重传与无响应。
- `tcp.analysis.retransmission`：看 TCP 重传，判断链路丢包或对端未回 ACK。
- `tcp.analysis.zero_window`：看接收窗口是否为 0，判断接收端应用消费不过来。
- `tcp.flags.reset == 1`：看谁发了 RST，定位「连接被重置」。
- `tcp.flags.fin == 1`：看谁先发起关闭，判断 `TIME_WAIT` 落在哪一侧。

另外，`curl` 也能在不开抓包的情况下先粗分阶段：

```bash
curl -o /dev/null -s -w 'dns=%{time_namelookup}s tcp=%{time_connect}s tls=%{time_appconnect}s total=%{time_total}s\n' \
  https://example.com
```

如果 `tcp` 一栏接近 1 秒/3 秒、之后成功，很像 SYN 重传退避；如果 `tcp` 很快但 `tls` 很慢，就转去查证书链与 TLS 版本，而不是 TCP 队列。

## 面试高频与速查

**Q：为什么三次握手不能是两次？**
A：两次握手时服务端无法确认「客户端收到了自己的 SYN」，历史滞留的旧 SYN 可能让服务端单方面进入 `ESTABLISHED` 并分配资源。三次握手中客户端对 `SYN+ACK` 的确认（或 `RST`）让服务端能区分新连接与幽灵连接，同时双方都确认了对方的收发能力与 ISN。

**Q：为什么是四次挥手？服务端能不能合并？**
A：TCP 全双工，客户端 `FIN` 只关闭「客户端 → 服务端」方向，服务端可能还有数据要发，所以先回 ACK、发完再回自己的 FIN，因此通常是四段。若服务端恰好也没有数据要发，ACK 与 FIN 可以合并在一个报文里，退化成三次挥手，协议允许。

**Q：`TIME_WAIT` 为什么等 `2MSL`？为什么只有主动关闭方等？**
A：一是让最后那个 ACK 丢失时能接住对端重传的 FIN 并补发 ACK；二是让旧连接的滞留报文在 2MSL 内全部过期，避免污染复用同一四元组的新连接。只有主动关闭方（及同时关闭双方）需要承担「最后 ACK 的可靠性」和「旧报文清理」这两个责任。

**Q：服务端大量 `CLOSE_WAIT` 怎么排查？调内核参数有用吗？**
A：先 `ss -tanp state close-wait` 找到 PID，再看该进程的 Socket 生命周期，通常是某个异常分支没 `close()`、连接池借出未归还、或业务线程卡死。`CLOSE_WAIT` 是应用层没关连接，调 `tcp_fin_timeout` 之类的参数不会让它消失（那个参数管的是 `FIN_WAIT_2`，而且也不能替代 `close()`）。

**Q：半连接队列和全连接队列怎么观察？溢出了怎么办？**
A：用 `ss -lnt` 看监听行的 `Recv-Q`（当前全连接队列积压）与 `Send-Q`（队列上限），用 `nstat -az TcpExtListenDrops TcpExtListenOverflows` 看累计丢弃。全连接队列溢出会丢最后的 ACK 或回 RST，要增大应用 `backlog`、对齐 `net.core.somaxconn`、加快 accept；半连接队列被 SYN Flood 打满时开启 `tcp_syncookies=1`，并配合上游清洗/限速。

**Q：一台客户端连同一个目标，最多能建多少连接？一个端口能承载多少连接？**
A：限制来自客户端的四元组空间：源 IP 固定、目的 IP 与端口固定时，可用源端口约 28,232 个（`ip_local_port_range` 默认 `32768~60999`）。服务端一个监听端口能承载的连接数不受端口数限制，而受 FD、内存、`backlog` 与四元组空间限制，所以「百万并发」是真实可行的，但要在客户端侧扩 IP/端口、在服务端侧调 FD 与内存。

**Q：TCP 粘包/拆包的根本原因是什么？怎么解决？**
A：TCP 是字节流，没有消息边界，`send` 与 `recv` 的次数、长度没有任何对应关系。解决方法是在应用层定界：固定长度、分隔符（如 `\n` 或 `\r\n\r\n`）、长度前缀（4 字节大端长度 + body，Protobuf/gRPC/TLS 常用）。UDP 保留消息边界，但会丢包和乱序，不能简单替掉。

**Q：第 3 次握手的 ACK 丢了会怎样？**
A：客户端已进入 `ESTABLISHED`；服务端停在 `SYN_RCVD` 并重传 `SYN+ACK`。若客户端此时发了携带数据的报文（所有后续报文都带 ACK，且 `Ack = ISN_s + 1`），服务端会把它当作第 3 次握手确认，直接进入 `ESTABLISHED` 并接收数据；若客户端没有数据可发，`SYN+ACK` 重传后客户端补发 ACK 即可。

**Q：为什么 `tcp_tw_recycle` 被删除？和 `tcp_tw_reuse` 有什么区别？**
A：`tcp_tw_reuse` 只作用于客户端主动发起的连接，在开启 `tcp_timestamps` 且满足时间戳递增时，允许复用超过 1 秒的 `TIME_WAIT` 端口，相对安全；`tcp_tw_recycle` 依赖时间戳判断所有来包，在 NAT 下多个终端共享源 IP 但时间戳不同，会让服务端误丢 SYN，Linux 4.12 已彻底移除。

**Q：UDP 不可靠，为什么 DNS、游戏、音视频和 QUIC 还用它？**
A：因为它们要的是低延迟、无队头阻塞和自定义可靠性：DNS 查询短小、重试成本低；RTP/游戏能容忍丢几个包但等不起重传；QUIC 在 UDP 上自己实现按流重传、拥塞控制与加密，绕开了内核 TCP 的协议僵化。选型不是「可靠就 TCP」，而是「谁承担可靠性、代价是否值得」。

**一句话记住**：

- 端口复用看四元组，监听端口不限制连接数，**客户端临时端口才限制「同目标并发」**。
- 三次握手是为了**双向确认 + 防旧 SYN**；四次挥手是因为**全双工半关闭**。
- `CLOSE_WAIT` 堆积先怀疑**应用没 `close()`**；`TIME_WAIT` 堆积先看**谁主动关闭**。
- 全连接队列溢出看 `Recv-Q/Send-Q` 与 `TcpExtListenDrops`，别盲调 `somaxconn`。
- TCP 是字节流，**应用层必须自己定界**；`recv` 不保证一次读完。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 服务端出现海量 `CLOSE_WAIT` 连接直到文件描述符（FD）耗尽 | 服务端应用程序 BUG：收到对端 `FIN` 后未及时调用 `close()`（常见于异常分支泄漏 Socket 或连接池死锁） | 用 `ss -tanp state close-wait` 定位持有连接的进程 PID，排查业务 `try/finally` 与超时关闭逻辑（**调内核参数没用！**） |
| 压测时后端 CPU/内存空闲，却间歇性出现大量建连超时（1s/3s 退避） | 全连接队列 `Accept Queue` 溢出且 `tcp_abort_on_overflow=0` 静默丢弃握手最后 ACK | `ss -lnt` 对比 `Recv-Q` 与 `Send-Q`，`nstat -az TcpExtListenDrops`；调大 `somaxconn` 与应用 `backlog` |
| 业务认为 TCP 每次 `send(json)` 对端就会一次 `recv(json)` 完整收到 | 把无边界字节流当成了 UDP 报文，高负载或分片下立即触发 JSON 解析失败 | 增加 4 字节大端长度头（Length-Prefixed Framing）或分隔符协议，循环 `recv` 拼包 |
| 在反向代理后误配 `tcp_tw_recycle=1` 造成大量移动端用户偶发连不上 | NAT 出口下多终端共用源 IP，系统时间戳不一导致内核丢弃较旧时间戳的 `SYN` | 确保禁用 `tcp_tw_recycle`（Linux 4.12 已移除）；改用 Keep-Alive 长连接复用与合理 `tcp_tw_reuse` |
| 压测机短连接把本地端口打满，报 `cannot assign requested address` | 主动关闭方堆积 `TIME_WAIT`，四元组被冻结 60 秒，临时端口不够用 | 改用 Keep-Alive/连接池；增加客户端源 IP；必要时 `tcp_tw_reuse=1` 并确保 timestamps 开启 |
| 服务端明明 `LISTEN` 正常，客户端却报 `connection reset by peer` | 可能是全连接队列溢出回 RST、应用 accept 后立即 close、或中间设备重置 | 两端抓包看 RST 由谁发出；核对 `tcp_abort_on_overflow`、`TcpExtListenDrops` 与应用日志 |
| 把 `CLOSE_WAIT` 与 `TIME_WAIT` 混为一谈，乱调参数 | 两者方向与责任方完全不同：前者是本端已收 FIN 但应用未 close，后者是本端主动关闭后的协议保护期 | 先 `ss` 看状态和 PID 再决定改代码还是改连接策略 |

### 排错命令与定位步骤

1. **先看全局状态分布**：`ss -tan | awk 'NR>1 {c[$1]++} END {for (s in c) print s, c[s]}' | sort -k2 -nr`。确认异常集中在 `CLOSE_WAIT`、`TIME_WAIT`、`SYN_RECV` 还是 `ESTABLISHED`。
2. **再看监听队列**：`ss -lnt 'sport = :443'`，对比 `Recv-Q` 与 `Send-Q`；配合 `nstat -az TcpExtListenDrops TcpExtListenOverflows` 确认是否队列溢出。
3. **定位到进程与连接**：`sudo ss -tanp state close-wait` 或 `state time-wait`，拿到 PID、FD、源/目的四元组，和业务日志、连接池配置对上号。
4. **抓包确认是谁的责任**：`sudo tcpdump -i any -nn -S 'host <peer> and tcp port 443' -w tcp.pcap`，在 Wireshark 里看 SYN 重传、RST 发送方、FIN 顺序与零窗口。
5. **最后才动内核参数**：优先改应用（`close()`、连接池、`backlog`、`TCP_NODELAY`），参数调整只解决队列/端口等系统性瓶颈，并记录改动前后的 `ss`/`nstat` 指标。

### 工程实践建议

- **服务端和客户端都设超时**：连接超时、读超时、空闲超时三件套；不要让一个卡死连接永久占 FD。
- **用连接池/Keep-Alive 对抗 `TIME_WAIT`**：短连接高并发场景，连接复用比任何内核参数都有效。
- **`backlog` 与 `somaxconn` 对齐**：Nginx 的 `backlog=`、Go/Java 的 Listen 参数与应用并发一起调，并观察 `Recv-Q`。
- **明确关闭责任**：谁发起关闭，谁承担 `TIME_WAIT`；代理到后端的长连接要配置合理的空闲回收，避免中间设备先静默断连。
- **应用协议必须定界**：长连接网关、RPC、消息队列只要跑在 TCP 上，就在协议头里写长度或分隔符。
- **监控指标**：`ss` 状态计数、`TcpExtListenDrops`、`TcpExtSyncookiesSent`、FD 使用率、客户端临时端口使用率，比事后抓包更快发现问题。

## 实战小任务

**目标（约 20 分钟）**：亲手复现一次 `CLOSE_WAIT` 堆积，用 `ss` 定位到「收到 FIN 但应用不 `close()`」，再用修复版验证它消失。

**步骤 1：写一个故意不关闭连接的服务器 `bad_server.py`**（只接受、不读、不 close）：

```python
import socket
import time

srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", 9009))
srv.listen(64)
print("bad_server listening on 127.0.0.1:9009")
while True:
    conn, addr = srv.accept()
    print("accepted", addr)
    # BUG：业务卡住或异常分支提前 return，永远没执行 conn.close()
    time.sleep(3600)
```

**步骤 2：写客户端 `client.py`，连上后主动关闭（发 FIN）**：

```python
import socket
import time

s = socket.create_connection(("127.0.0.1", 9009))
s.sendall(b"hello\n")
time.sleep(0.3)   # 等服务端 accept 并读取（坏服务器其实没读）
s.close()         # 客户端主动关闭 → 服务端收到 FIN 进入 CLOSE_WAIT
time.sleep(1)
print("client closed")
```

先开一个终端运行 `python bad_server.py`，再开一个终端运行 `python client.py`。

**步骤 3：用 `ss` 拿证据**：

```bash
# Linux：查看 9009 端口相关连接状态与进程
ss -tanp '( sport = :9009 or dport = :9009 )'
# 只看 CLOSE_WAIT
ss -tanp state close-wait '( sport = :9009 or dport = :9009 )'
```

**预期输出（节选）**：

```text
bad_server listening on 127.0.0.1:9009
accepted ('127.0.0.1', 54321)

# ss 输出：
CLOSE-WAIT 1 0 127.0.0.1:9009 127.0.0.1:54321 users:(("python",pid=12345,fd=4))
```

看到 `CLOSE-WAIT` 且 `users:` 指向 `bad_server.py` 的 PID，就完成了定位：连接在本端等待应用 `close()`，**对端已经发完 FIN，本端却没关**。

**步骤 4：修复并验证**。把 `bad_server.py` 的循环体改为读取后立即关闭（或至少加超时与 `finally`）：

```python
with conn:                       # 离开 with 块自动 close()
    conn.settimeout(2.0)
    try:
        data = conn.recv(1024)   # 读走客户端数据
        print("recv", data)
    except socket.timeout:
        print("read timeout, closing")
```

重启服务后重复步骤 2、3，`ss` 里该连接应经历 `ESTABLISHED → LAST_ACK → CLOSED` 并消失，不再残留 `CLOSE_WAIT`。为确认不是缓存，客户端多跑几次。

**验收标准**：

1. 能稳定复现出 `CLOSE_WAIT`，并用 `ss -tanp` 指出 PID 与 FD。
2. 能解释「为什么调 `net.ipv4.tcp_fin_timeout` 不能解决 `CLOSE_WAIT`」。
3. 修复后重复运行 5 次客户端，`CLOSE_WAIT` 不再持续累积。
4. 能用 `tcpdump` 抓到客户端 `[F.]` 与服务端 `[.]`（ACK）的先后顺序。

**可选扩展**：把客户端改成「连接后不关、服务端先 `close()`」，观察 `TIME_WAIT` 落在哪一端；再用 `ss -tan` 对比两种关闭顺序。或者给服务端加多线程 accept，把 `backlog` 调小到 1，用压测工具制造全连接队列溢出，观察 `TcpExtListenDrops` 增长。

## 本章小结

- UDP 只有 8 字节首部，按二元组分用并保留消息边界；TCP 用 20 字节+首部与四元组分用，换来单端口百万并发与全双工可靠字节流；**客户端同目标并发受临时端口限制**。
- 三次握手用随机递增 ISN 与双向确认消除历史滞留 `SYN` 与盲攻击；四次挥手支持半关闭；主动方的 `TIME_WAIT`（Linux 60 秒）同时保证最后 ACK 可重传与旧四元组报文消亡。
- 半连接队列存 `SYN_RCVD`，全连接队列存待 `accept()` 的连接；溢出看 `Recv-Q/Send-Q` 与 `TcpExtListenDrops`，SYN Flood 用 `syncookies`，平时把 `backlog` 与 `somaxconn` 对齐。
- 传输层排查顺序：**`ss` 看状态与队列 → `nstat` 看内核计数 → `tcpdump`/Wireshark 看握手/挥手/RST → 回到应用代码**；`CLOSE_WAIT` 几乎总是应用没 `close()`，`TIME_WAIT` 要看谁主动关闭。
- 应用层必须自己定界（长度前缀/分隔符），`recv` 不保证读满；写 `try/finally` 或 `with` 管理 Socket，别让异常分支泄漏连接。

下一章第 6 章进入 `ESTABLISHED` 内部：**滑动窗口、SACK、RTO 估算、Reno/CUBIC 与 BBR**，以及怎么用 `ss -ti` 和 `tc` 观察拥塞控制的效果。

## 动手练习与思考题

1. **握手丢失演练**：假设客户端发出的三次握手**第 3 个包（纯 ACK）**在网络中丢失了。此时客户端和服务端各自处于什么状态？如果客户端紧接着就发送了第一个 HTTP GET 请求（携带有 `ACK=1` 标志），服务端会接受还是拒绝？

<details>
<summary>参考答案与解题思路</summary>

第 3 个包丢失后，客户端**已处于 `ESTABLISHED`**（它以为连接已经好了），而服务端仍卡在 **`SYN_RCVD`**。

恢复路径有两条：

1. 若客户端先不发数据，服务端会按指数退避（如 1s、2s、4s……）重传 `SYN+ACK`；客户端收到后立即补发 `ACK`，服务端转入 `ESTABLISHED`。
2. 若客户端立刻发出了携带数据的 HTTP GET 报文段，注意**所有握手之后的 TCP 报文段都置有 `ACK=1`**，且其 `Ack` 号恰等于服务端 `ISN_s + 1`。因此服务端在 `SYN_RCVD` 状态下收到这个数据包后，会把它视为合法的第 3 次握手确认，**直接推进到 `ESTABLISHED` 并顺势把 HTTP GET 载荷收下处理**，并不会拒绝。

</details>

2. **字节流序号计算**：一次 TCP 连接中客户端 `ISN_c = 42000`，服务端 `ISN_s = 8000`。完成三次握手后，客户端连续发了 3 段数据（长度分别为 100 B、1460 B、500 B），期间**第 2 段丢失了**，但第 1、3 段均成功到达服务端。请写出：(a) 这 3 段的 `Seq`；(b) 服务端收到第 1 段、第 3 段后分别回送的 `Ack` 号；(c) 为什么第 3 段不会让 `Ack` 前进？

<details>
<summary>参考答案与解题思路</summary>

握手后 `c_seq = 42001`，`s_seq = 8001`：

(a) 三段数据的起始 `Seq` 分别为：

- 第 1 段：`Seq = 42001`（覆盖 `42001 ~ 42100`）
- 第 2 段：`Seq = 42101`（覆盖 `42101 ~ 43560`，丢失）
- 第 3 段：`Seq = 43561`（覆盖 `43561 ~ 44060`）

(b) 服务端响应的 `Ack` 号：

- 收到第 1 段后：期望下一个字节是 `42101`，故回 **`Ack = 42101`**。
- 收到第 3 段后：由于 `42101 ~ 43560` 仍是空洞，按**累积确认（Cumulative ACK）**语义，服务端依然只能回重复确认 **`Ack = 42101`**。若启用 SACK，会在 TCP Options 里附带 `SACK=[43561, 44061)`，提示发送方第 3 段已缓存，只需补发第 2 段。

</details>

3. **Window Scale 与 BDP 对齐**：在第 1 章的跨太平洋链路（`10 Gbps`，`RTT = 100 ms`，BDP 约 `125 MB`）上，若 TCP 首部里的 `Window Size` 只有 16 bit，请计算最小需要协商多大的 **Window Scale 移位因子 s**，才能让通告窗口完整覆盖该 BDP？

<details>
<summary>参考答案与解题思路</summary>

16 bit 无符号最大值是 $2^{16} - 1 = 65{,}535\text{ B}$。启用 Window Scale 移位因子 $s$ 后，最大可表达窗口为 $65{,}535 \times 2^s$。

要求：

$$
65{,}535 \times 2^s \ge 125{,}000{,}000 \implies 2^s \ge 1907.38
$$

因为 $2^{10} = 1024 < 1907.38$，而 $2^{11} = 2048 \ge 1907.38$，故最小需要 **`s = 11`**（此时可通告最大窗口约 `134.2 MB`，略大于 125 MB；RFC 7323 允许最大 `s = 14`，约 1 GiB）。注意真实窗口还要受 `rwnd`、拥塞窗口与接收缓冲大小限制，协商出 `s=11` 只是让字段「表达能力」够用。

</details>

4. **`TIME_WAIT` 端口耗尽计算**：一台压测机只有一个源 IP，临时端口范围设为 `1024 ~ 65535`（共 64,512 个可用端口），压测目标为**单一**后端 `10.0.0.5:80`。每次请求都由压测机主动关闭短连接（`TIME_WAIT` 持续 60 s，未开 `tcp_tw_reuse`）。请问这台压测机理论上的最大 QPS（每秒新建连接数）上限是多少？怎样在不增加压测机数量的前提下把 QPS 提升 10 倍以上？

<details>
<summary>参考答案与解题思路</summary>

因为所有连接的目标 IP 与端口固定，且每个端口关闭后要被 `TIME_WAIT` 冻结 **60 秒**，理论最大新建连接速率上限为：

$$
\text{QPS}_{\max} = \frac{64{,}512}{60\ \text{s}} \approx 1{,}075\ \text{req/s}
$$

突破方案（按工程推荐优先级）：

1. **改用 HTTP Keep-Alive 长连接复用**：避免频繁建断连，单条端口即可跑出数万 QPS。
2. **绑定多个客户端源 IP**（如为压测机增加 10 个虚拟 IP，四元组空间立刻放大 10 倍）。
3. **开启 `net.ipv4.tcp_tw_reuse = 1`**（确保 `tcp_timestamps = 1`），允许客户端在满足时间戳保护下快速复用已超 1 s 的 `TIME_WAIT` 端口；或者让服务端先发 `FIN`，把大量 `TIME_WAIT` 分摊到多台后端集群上。

</details>
