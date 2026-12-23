---
category: 计算机核心课程
date: 2026-09-13
draft: false
series: computer-networks
series_order: 6
series_title: 计算机网络
tags: [计算机网络, 网络协议]
title: 计算机网络 06 · 网络安全与排障工具
---

## 本篇你要学会

- 说清 TLS 握手每一步在交换什么、证书链（Certificate Chain）验证为什么可信，以及为什么要混合加密（Hybrid Encryption）。
- 辨析防火墙（Firewall）、NAT、代理（Proxy）三种"中间盒子"的层次与职责。
- 一句话识破 ARP 欺骗（ARP Spoofing）、DNS 劫持（DNS Hijacking）、分布式拒绝服务（Distributed Denial of Service, DDoS）。
- 把 curl、Wireshark、dig/nslookup、mtr 组合成一套完整的排障 checklist。

上一章聊完应用层，六章的故事只剩最后一块拼图：安全。本章先补上第 4 章埋下的伏笔——HTTPS 里那句"TLS 握手"，再把散落各章的工具串成一次完整排障。

## TLS：给明文 HTTP 穿上盔甲

### 为什么是混合加密

对称加密（Symmetric Encryption，如 AES）加解密用同一把密钥，速度快，但密钥怎么安全送到对方手里是个死结；非对称加密（Asymmetric Encryption，如 RSA、ECDHE）公钥加密私钥解，免去送钥难题，但运算慢得多。TLS 的答案是混合加密：用非对称加密安全地"协商"出一把一次性对称密钥，之后的业务数据全部用对称加密跑——既要安全，也要性能。

### TLS 握手流程（以 1.2 为例）

```text
客户端                                          服务器
  |---- ClientHello ---------------------------->|  支持的套件 + 随机数
  |<--- ServerHello + 证书 + ServerHelloDone ----|  选定套件 + 随机数 + 证书
  |---- 密钥交换材料 + Finished ----------------->|  协商出会话密钥并验证
  |<--- Finished --------------------------------|
  |========= 之后所有记录用对称密钥加密 ===========|
```

TLS 1.3（RFC 8446）把流程压缩到 1-RTT：ClientHello 里直接带上密钥共享材料，ServerHello 回来时双方已能算出会话密钥，握手与应用数据在同一个往返里完成。由于使用 ECDHE 的"临时"密钥，即使服务器私钥日后泄露，过去的流量也解不开，这叫前向保密（Perfect Forward Secrecy, PFS）。

### 证书链：凭什么信你

服务器发来的证书（Certificate）像一封介绍信：证书里绑着域名与公钥，并附有上级的数字签名（Digital Signature）。验证是一路向上的链条：

```text
站点证书 example.com   <- 签名者: 中间 CA(如 Let's Encrypt 的中间证书)
中间 CA 证书           <- 签名者: 根 CA(如 ISRG Root X1)
根 CA 证书             <- 预装在操作系统/浏览器里, 自签名, 信任的起点
```

浏览器用内置根证书的公钥验中间证书的签名，再用中间证书的公钥验站点证书，任何一环失败都会报证书错误。同时还要核对：证书在有效期内、域名匹配 SAN（Subject Alternative Name）字段、未被吊销（OCSP 在线查询）。这套体系叫公钥基础设施（Public Key Infrastructure, PKI），而签发与管理的角色就是证书颁发机构（Certificate Authority, CA）。

## 防火墙、NAT、代理：三个中间盒子

| | 防火墙（Firewall） | NAT（第 3 章） | 代理（Proxy） |
|---|---|---|---|
| 工作层 | 三/四层为主，看 IP 与端口 | 三层地址改写 | 应用层，替你发声 |
| 核心动作 | 按规则放行或丢弃报文 | 私网地址与端口的映射 | 以自己的名义转发请求 |
| 典型目的 | 访问控制、防入侵 | 缓解地址枯竭 | 缓存、审计、统一出口 |

三者常被混为一谈，其实分工清晰：防火墙是"关卡"，决定过不过；NAT 是"翻译官"，只改地址；代理是"中介"，替你建立新连接。代理又分两种：正向代理替客户端出面（公司上网网关），反向代理替服务器出面（Nginx 前置做负载均衡）。

## 常见攻击一句话版

- **ARP 欺骗**：在局域网内伪造 ARP 应答冒充网关，把别人的流量引到自己这里——病根是第 2、3 章的 ARP 应答毫无认证机制。
- **DNS 劫持**：篡改解析结果，把域名指向假站点；防御靠加密 DNS（DoH/DoT）与站点证书校验兜底。
- **DDoS**：控制海量傀儡机向目标洪泛，耗尽带宽或连接资源；防御靠高防节点、CDN 分流与限速。

一句提醒：理解攻击是为了防御；对任何不属于你的网络做测试，必须先获得明确授权。

## 工具实战：一次完整排障

"网站打不开"是最常见的求救。按从下到上的顺序定位（工具版本说明：Windows 10/11 自带 `nslookup` 与 `curl`，Linux/macOS 自带 `dig` 与 `curl`，mtr 需单独安装）：

```bash
# 第 1 步: 本机到网关通不通
ping 192.168.1.1

# 第 2 步: 域名解析对不对(换公共 DNS 对照)
nslookup example.com
dig example.com @8.8.8.8 +short

# 第 3 步: TCP 与 TLS 能不能走通(-v 逐行显示连接与握手过程)
curl -v https://example.com -o /dev/null -s

# 第 4 步: 沿途哪一跳在丢包(报告模式, 跑 20 轮自动结束)
mtr -r -c 20 example.com

# 第 5 步: 抓包看协议细节(需要管理员/root)
tshark -i "以太网" -f "host example.com" -c 50
```

curl 的 `-v` 输出里，`Connected to` 之前是 DNS 与 TCP 阶段，`TLSv1.3` 开头的行是 TLS 握手阶段——一层一层对号入座。Windows PowerShell 用户注意：`/dev/null` 换成 `NUL`。

Wireshark 常用显示过滤器（Wireshark 4.x 语法）：

```text
ip.addr == 1.2.3.4                        # 只看与该 IP 相关的包
tcp.port == 443 && tcp.flags.syn == 1     # 只看到 443 的握手 SYN
dns                                       # 所有 DNS 查询与应答
http.request.method == "GET"              # 所有 GET 请求
tcp.analysis.retransmission               # 只看重传包, 定位丢包的好帮手
```

### 排障 checklist

1. 本机配置：IP、网关、DNS 是否正常（`ipconfig /all`）。
2. 网关连通：ping 网关，验证物理与局域网层（第 1、2 章）。
3. 域名解析：`dig`/`nslookup` 返回的 IP 是否合理（第 5 章）。
4. 端口与握手：`curl -v` 看 TCP 能否连上、TLS 能否完成（第 4、6 章）。
5. 应用响应：状态码 4xx 多半是请求问题，5xx 是服务器问题。
6. 路径定位：`mtr` 找出丢包发生在哪一跳（第 3 章）。
7. 终极手段：Wireshark 抓包，让报文自己开口。

## 常见的坑

- **以为 HTTPS 站点就绝对安全**：TLS 只保护传输过程，不保证网站自身没有漏洞，更拦不住你主动把密码发给钓鱼站。
- **把证书警告当小事**：证书错误可能正是中间人攻击（Man-in-the-Middle, MITM）的信号，公共 Wi-Fi 上尤其危险；先查清原因再决定下一步。
- **混淆正向与反向代理**：正向代理藏在客户端身后，服务器不知道真实用户；反向代理藏在服务器身后，用户不知道真实服务器。
- **以为装了防火墙就万事大吉**：默认策略通常是"放行出站、拦截入站"，配置错误等于虚设；每条规则都应能说清用途。
- **在公共 Wi-Fi 上信任明文 DNS**：明文 DNS 可被同网段监听与劫持，敏感场景请用 DoH/DoT 或可信网络。

## 小结

- TLS 用非对称加密协商密钥、用对称加密传输数据；TLS 1.3 做到 1-RTT 且默认前向保密。
- 证书链从站点证书逐级验签到预装的根 CA，有效期、SAN、吊销状态任何一项不合格都会报警。
- 防火墙管放行、NAT 管地址翻译、代理管转发，工作层次与目的各不相同。
- ARP 欺骗、DNS 劫持、DDoS 分别利用无认证的 ARP、明文 DNS 与资源不对等。
- 排障自下而上：本机配置、网关连通、DNS 解析、TCP/TLS 握手、HTTP 状态、路径丢包、抓包兜底。

## 动手练习

1. 用 `curl -v https://example.com -o /dev/null` 观察输出，把 TLS 相关的每一行对应到本章握手流程图。提示：以 `TLSv1.3` 或 `TLSv1.2` 开头的行就是握手各阶段。
2. 在 Wireshark 分别用 `dns` 与 `http` 过滤器抓一次上网流量，找到最近一次域名查询的应答，读出记录的 TTL。提示：应答包的 answer 区字段位置与第 5 章 dig 解读一致。
3. 给排障 checklist 补一条"检查代理设置"，并解释为什么配置了系统代理后 curl 的行为可能不同。提示：`curl -v` 输出的第一段会显示代理连接信息，环境变量 `http_proxy` 也会影响它。

---

系列到此完结：从分组交换到 TLS 握手，六章走完了一个数据包的一生。真正的理解发生在动手里——把每章的练习做完，这张"网络地图"才算真正属于你。
