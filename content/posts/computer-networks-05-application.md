---
category: 计算机核心课程
date: 2026-09-12
draft: false
series: computer-networks
series_order: 5
series_title: 计算机网络
tags: [计算机网络, 网络协议]
title: 计算机网络 05 · 应用层协议
---

## 本篇你要学会

- 完整复述 DNS 的递归查询与迭代查询（Iterative Query）分工，读懂 dig 输出的关键字段。
- 梳理 HTTP/1.1 到 HTTPS、HTTP/2、HTTP/3 的演进动机与核心改进。
- 理解 Cookie、Session 与缓存头如何弥补 HTTP 的无状态（Stateless）。
- 说清内容分发网络（Content Delivery Network, CDN）为什么快，并了解邮件三协议的分工。

上一章的 TCP 修好了可靠管道，但浏览器和服务器在管道里"说什么话"，要由应用层（Application Layer）协议定义。本章聚焦日常开发最常打交道的三个：DNS、HTTP 家族与邮件协议。

## DNS：互联网的电话簿

你输入 `example.com`，机器只认 IP。域名系统（Domain Name System, DNS）负责翻译。域名空间是一棵倒挂的树：根域之下是顶级域（Top-Level Domain, TLD，如 `.com`），再往下是权威域名服务器（Authoritative Name Server）管理的具体域名，每级由海量服务器分担查询。

查询分两种角色。你的电脑到本地域名服务器（运营商 DNS 或 8.8.8.8 这类公共 DNS）通常是递归查询（Recursive Query）——"帮我查到底，只要最终答案"；本地服务器向上游问根、TLD、权威服务器时则是迭代查询——"你不给最终答案没关系，告诉我下一步该问谁"。完整接力如下：

```text
浏览器 -> 本地域名服务器            (递归: 必须给我最终答案)
本地 -> 根服务器: ".com" 归谁管?    (迭代: 答"去问 .com 的 TLD 服务器")
本地 -> TLD 服务器: example.com 归谁管?  (答"去问权威服务器")
本地 -> 权威服务器: example.com 的 A 记录?  (答出 IP)
本地 -> 浏览器: 最终答案, 并附"此记录可缓存 86400 秒"的 TTL 提示
```

每条记录都带存活时间（Time To Live, TTL；与 IP 首部的 TTL 同名不同物），缓存遍布浏览器、操作系统与本地服务器，所以改完解析要等 TTL 过期才全球生效。

用 dig（BIND 9.x 自带）看一次真实查询，输出为节选示例：

```text
$ dig example.com

;; ANSWER SECTION:
example.com.        86400  IN  A      93.184.216.34

;; Query time: 15 msec
;; SERVER: 192.168.1.1#53(192.168.1.1)
```

- `86400` 是 TTL：这条记录还能被缓存 86400 秒。
- `IN` 是地址类别，`A` 是记录类型：域名到 IPv4 地址；常见类型还有 AAAA（IPv6）、CNAME（别名）、MX（邮件服务器）、NS（权威服务器）。
- `Query time` 若远大于几毫秒，多半是缓存未命中，走了一遍完整递归。
- `SERVER` 是替你干活的服务器；`dig @8.8.8.8 example.com` 可指定别人代查。

写代码时你也可以不关心 DNS 细节，把解析交给系统：

```python
import socket

info = socket.getaddrinfo("example.com", 443, socket.AF_INET)
print(info[0][4])   # 形如 ('93.184.216.34', 443)，IP 以实际解析结果为准
```

## HTTP：从 1.1 到 HTTP/3 的演进

超文本传输协议（HyperText Transfer Protocol, HTTP）是请求-响应模式的文本协议，一次交互长这样：

```text
GET /index.html HTTP/1.1
Host: example.com
User-Agent: curl/8.0

HTTP/1.1 200 OK
Content-Type: text/html
Content-Length: 1256
```

### HTTP/1.1 与它的痛

HTTP/1.1（RFC 2068 定稿，现行规范为 RFC 9112）引入持久连接 keep-alive：一条 TCP 连接可以跑多个请求，省掉反复握手。但同一连接上的请求必须排队，前一个响应不结束，后一个只能干等，这就是队头阻塞（Head-of-Line Blocking, HOL）。浏览器只能开多条并行连接绕道，每条都要重新握手，代价高昂。

### HTTPS：把明文装进 TLS

HTTP/1.1 的内容全程明文，同网段抓包即可窥见。HTTPS 就是 HTTP over 传输层安全（Transport Layer Security, TLS），端口从 80 换到 443，除了加密还带来身份认证与完整性保护，如今已是默认选择。TLS 握手的细节留给第 6 章。

### HTTP/2：二进制分帧与多路复用

HTTP/2（RFC 7540，现行规范为 RFC 9113）把文本协议改成二进制分帧（Binary Framing），一条连接上的多个流（Stream）交错传输、互不阻塞地多路复用（Multiplexing），应用层队头阻塞就此解决；配合头部压缩 HPACK 与服务器推送（Server Push，实践中很少启用，常被关闭）。但它修不了 TCP 自身的队头阻塞：丢一个包，所有流都得等重传。

### HTTP/3：干脆换掉 TCP

HTTP/3（RFC 9114）把传输层换成基于 UDP 的 QUIC：内建 TLS 1.3 加密与可靠传输，连接建立只要 1 个 RTT（此前 TCP + TLS 要 2～3 个 RTT）；用连接 ID（Connection ID）标识连接，切换 Wi-Fi 不断线；各流独立确认，彻底摆脱 TCP 队头阻塞。主流浏览器与大型 CDN 均已支持。

用 curl 对比最直观：

```bash
# 查看响应头，注意状态行的协议版本
curl -I https://example.com

# 强制走 HTTP/1.1 再看一次
curl -I --http1.1 https://example.com

# 统计一次请求总耗时
curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" https://example.com
```

### 无状态的补救：Cookie、Session 与缓存

HTTP 天生无状态：上一个请求和下一个请求互不相识。登录态靠 Cookie 补：服务器用响应头 `Set-Cookie` 发一个小令牌，浏览器存起来，之后每次请求自动带上 `Cookie` 头。常用属性：`HttpOnly` 禁止脚本读取（防跨站脚本攻击（Cross-Site Scripting, XSS）偷令牌）、`Secure` 只经 HTTPS 传输、`SameSite` 限制跨站携带（防跨站请求伪造（Cross-Site Request Forgery, CSRF））。

Session 把状态存在服务器侧，浏览器只持有不透明的会话 ID（通常就放在 Cookie 里）；与之互补的方案是令牌自包含（如 JWT），服务器不存状态，靠签名自证。缓存（Caching）则解决"重复下载"：`Cache-Control: max-age=3600` 让浏览器一小时内直接用本地副本；`ETag` 是资源指纹，下次请求带 `If-None-Match`，未变化就回 `304 Not Modified`，只送头不送体。

## CDN：为什么它快

CDN 的本质是"把内容的副本搬到离用户最近的机房"，两个机制协同：

1. **缓存**：边缘节点（Edge Node）把静态资源（图片、脚本、视频）存到全球各地机房，用户就近取件，省掉大半 RTT——第 1 章的时延知识在这里直接变现。
2. **DNS 调度**：你的域名通过 CNAME 指向 CDN 的调度系统，DNS 应答时按你的来源地返回"离你最近"的边缘节点 IP，这是 DNS 被玩出花的经典案例。

缓存未命中时，边缘节点回源站（Origin）取一次并缓存，后续用户全部受益。动态内容因人而异无法缓存，CDN 也能靠优化的骨干线路加速回源传输。

## 邮件三协议：SMTP、POP3 与 IMAP

发信靠简单邮件传输协议（Simple Mail Transfer Protocol, SMTP），它只管"推"：客户端把信推给自己的发送服务器，服务器之间再一路推到收件方的服务器。收信有两种哲学：邮局协议（Post Office Protocol version 3, POP3）把信下载到本地，服务器上可删，多设备难同步；互联网消息访问协议（Internet Message Access Protocol, IMAP）把信留在服务器，多设备看到同一份状态。端口速记：SMTP 明文 25，客户端提交用 587（STARTTLS）或 465（SMTPS）；POP3S 995；IMAPS 993。

## 常见的坑

- **以为改了 DNS 立刻生效**：记录有 TTL，浏览器、系统、本地服务器层层缓存，最长要等最大 TTL 过期；调试时可用 `dig +norecurse` 区分缓存与权威应答。
- **把 DNS 的 TTL 与 IP 的 TTL 混为一谈**：前者是缓存的秒数，后者是路由跳数上限，名字相同，含义毫无关系。
- **以为 HTTP/2 一定更快**：单个大文件收益有限；高丢包率下 TCP 队头阻塞甚至让 HTTP/2 比 1.1 更慢，多资源页面才是它的主场。
- **把 Cookie 当存储用**：Cookie 每次请求自动携带，塞多了拖慢所有请求，超过约 4 KB 还会被截断；大对象请用浏览器的 localStorage。
- **以为 304 是"数据变了"**：304 表示缓存仍有效、正文为空，浏览器读取本地副本；接口调试看到 304 反而说明缓存头配置正确。

## 小结

- DNS 以"本地递归 + 上游迭代"的接力把域名翻译成 IP，TTL 控制各级缓存的时效。
- HTTP 演进主线是省时与防阻塞：keep-alive、TLS、多路复用、QUIC 各解决一层瓶颈。
- Cookie 弥补无状态；Session 存服务器，JWT 自包含；`Cache-Control` 与 `ETag` 让重复访问不再下载。
- CDN = 边缘缓存 + DNS 就近调度，命中省时、回源兜底。
- SMTP 管发送，POP3 下载，IMAP 同步，按设备数量与场景二选一。

## 动手练习

1. 分别执行 `dig example.com` 与 `dig @8.8.8.8 example.com`，对比 Query time，解释差异来源。提示：多执行几次，观察缓存命中与未命中的毫秒级差别。
2. 对比 `curl -I` 在默认协议与 `--http1.1` 下的输出，找出协议版本导致的差异。提示：留意状态行 `HTTP/2 200` 与 `HTTP/1.1 200 OK` 的写法。
3. 打开浏览器开发者工具的 Network 面板刷新任一网站，找出一对 200 与 304（或来自磁盘缓存）的请求，核对响应里的 `Cache-Control` 与 `ETag`。提示：勾选 Disable cache 可强制绕过缓存做对照。

---

最后一章，我们把安全这块拼图补上：TLS 握手到底发生了什么、证书链为什么可信；再把六章学到的工具串成一套完整的排障流程，为整个系列收官。
