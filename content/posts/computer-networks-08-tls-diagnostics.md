---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 8
series_title: 计算机网络
tags: [TLS1.3, ECDHE, 网络安全, tcpdump排障]
title: 计算机网络 08 · 网络安全、TLS 1.3 推导与抓包排障实战
summary: 用程序员视角讲 HTTPS 与排障：证书链、ECDHE 前向安全、TLS 1.3 握手、攻击与抓包证据链；配可运行探测脚本和抓包排障项目，学完能定位证书错配、TLS 慢与 RST。
---

## 本章目标与前置知识

前 7 章让数据跑得通、跑得稳、跑得快；本章作为全系列收官，补上最后也是最关键的一块拼图——**安全与可观测性**。在开放的互联网上，沿途任何一台路由器、咖啡馆 Wi-Fi 甚至运营商设备都能偷看甚至篡改明文流量。读完本章，你应该能：

- 说清**对称 AEAD、非对称加密、密码学哈希与数字签名**如何各司其职，验证 X.509 CA 证书链的信任传递，知道 SAN、有效期、OCSP Stapling 分别解决什么问题。
- 用 `openssl s_client` 和 `curl -v` 定位证书链缺失、域名不匹配、证书过期等常见 HTTPS 报错。
- 解释 ECDHE 与前向安全性（PFS）、TLS 1.3 为什么能砍到 1-RTT、0-RTT 的重放风险，以及 HKDF 三阶段密钥派生的作用。
- 从底层机制识别中间人、SYN Flood、ARP 欺骗、DNS 反射放大等攻击，并能说出每一类防御的边界。
- 熟练运用 `curl -w`、`ss -tanpi`、`mtr`、`tcpdump` + Wireshark、`dig +trace` 与 `openssl s_client` 快速定界真实生产故障。
- 能运行并扩展一个 Python 分阶段诊断脚本，完成「抓包排障手册」项目：采样、抓包、解密、写结论、给出修复与回滚建议。

**前置知识**：第 2 章 ARP、第 5 章 TCP 三次握手/SYN 队列与第 7 章 HTTP；基础模运算（求余与逆元）。ECDHE 与 HKDF 的推导都在折叠块里，第一遍可以先看结论。

## 程序员视角：这章用在哪

HTTPS 是现代应用的默认传输层，但「能跑」和「能排障」是两件事。后端最常见的 HTTPS 事故是证书链配置不全：浏览器能访问，`curl`、Go、Python 却报 `unable to get local issuer certificate`，因为浏览器会自动补全中间证书，命令行客户端不会；另一个高频问题是证书到期或域名不匹配（SAN 漏写），表现为部分客户端报错、部分正常。你要能看懂错误码，能 `openssl s_client -showcerts` 逐张看证书，能判断该补 `fullchain.pem`、改 SAN，还是轮换证书。网关、Service Mesh、mTLS、ACME 自动续期、OCSP Stapling、HSTS 这些工作也都落在本章。

SRE 与安全排障更依赖证据链。线上「偶发超时 / 连接被重置 / 部分用户打不开」时，`curl -w` 先切成 DNS、TCP、TLS、TTFB 四段；`ss -tanpi` 看内核里的重传、窗口、队列与进程；`mtr` 看路径丢包（但必须提防 ICMP 限速造成的假象）；`tcpdump` 抓包后交给 Wireshark 看握手、RST、重传与 TLS 告警。TLS 1.3 的 ECDHE 让「拿服务器私钥解密流量」失效，测试环境要会用 `SSLKEYLOGFILE` 导出会话密钥；同时，即使全程加密，ClientHello 里的 SNI 与 DNS 查询默认仍是明文，这也是 ECH/DoH 要解决的问题。

面试层面，本章几乎覆盖安全与排障的全部高频题：HTTPS 为什么安全、TLS 1.2 与 1.3 的握手差异、为什么 TLS 1.3 删除静态 RSA、证书链怎么验证、0-RTT 有什么风险、Wireshark 为什么解不开 TLS 1.3、mtr 丢包怎么看。能把「协议机制」和「机器上怎么验证」连起来讲，是拉开差距的地方。

- **做后端 / 网关**：`fullchain.pem`、SAN、TLS 1.3、OCSP Stapling、HSTS、mTLS；会用 `openssl` 与 `curl -v` 验证。
- **做客户端 / 移动端**：证书固定（Pinning）的取舍、SNI、弱网超时、0-RTT 幂等限制、连接复用。
- **做 SRE / 安全**：`curl -w`、`ss`、`mtr`、`tcpdump`、Wireshark、`dig +trace` 的组合排障；SYN Flood、ARP 欺骗、DNS 反射的防御。
- **做嵌入式 / IoT**：mbedTLS/wolfSSL 的证书与时间同步、OTA 证书轮换、弱网重连；资源受限时优先 ECC/PSK。
- **可以先跳过**：经典 DH 的模幂手算、椭圆曲线群律与点乘、HKDF 的完整公式、各 TLS 扩展的报文格式。面试深挖或需要写协议栈时再回到折叠块；日常只要记住「ECDHE = 临时密钥 = 前向安全」「TLS 1.3 = 1-RTT + 加密证书」这两个结论。

## 密码学基石与 PKI/CA 信任链

HTTPS 并非单一加密算法，而是把四种密码学原语精准组合进 **TLS（Transport Layer Security）**：

| 原语 | 代表算法 | 解决的核心威胁 | 在 TLS 中的分工 |
| --- | --- | --- | --- |
| 对称认证加密（AEAD） | `AES-128/256-GCM`、`ChaCha20-Poly1305` | 窃听 + 篡改 | 握手完成后高速加解密全部应用数据（比非对称快数百至上千倍） |
| 非对称加密 / 密钥交换 | `ECDHE`（X25519 / P-256） | 无预共享密钥下安全协商会话密钥 | 仅在握手阶段生成共享秘密，绝不用来直接加密网页主体 |
| 密码学哈希 | `SHA-256`、`SHA-384` | 完整性校验、雪崩抗碰撞 | 摘要握手消息 Transcript 与待签名证书内容 |
| 数字签名（私钥签/公钥验） | `ECDSA`、`RSA-PSS`、`Ed25519` | 身份认证 + 防伪造/不可抵赖 | 证明服务器持有域名证书对应的私钥，且证书由权威 CA 签发 |

**关键疑问：客户端第一次访问某银行网站时，怎么确定收到的公钥真的是银行的，而不是黑客冒充的？** 这就是 **PKI（公钥基础设施）与 CA 证书链**的职责：操作系统和浏览器出厂时内置了一批受信任的**根证书（Root CA）**公钥。站点只需出示一条从自身叶子证书（Leaf）向上追溯到中间 CA（Intermediate）再追溯到 Root CA 的签名链，浏览器逐级验签并核对 **SAN（主题备用名称域名）**、有效期及吊销状态（优先用性能更好、保护隐私的 **OCSP Stapling**，由服务端预先向 CA 获取签名时间戳装订在握手包中），即可完成无须预先见面的跨国信任传递。

```svg
<!-- caption: 图 8-1：X.509 CA 证书链信任锚逐级验签路径与 ECDHE 前向安全密钥交换直觉 -->
<svg viewBox="0 0 760 278" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr8" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr8a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="278" rx="10" fill="var(--svg-bg)"/>

  <!-- Left: CA Chain -->
  <text x="190" y="26" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">X.509 CA 证书链（信任逐级传递）</text>

  <rect x="64" y="42" width="252" height="50" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="190" y="63" fill="var(--svg-green)" font-size="12" font-weight="bold" text-anchor="middle">Root CA 根证书（自签名）</text>
  <text x="190" y="81" fill="var(--svg-muted)" font-size="10" text-anchor="middle">预置在 OS / 浏览器信任库中（信任锚）</text>

  <rect x="64" y="122" width="252" height="50" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="190" y="143" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">Intermediate CA 中间证书</text>
  <text x="190" y="161" fill="var(--svg-muted)" font-size="10" text-anchor="middle">由 Root 私钥签发（保护离线根私钥）</text>

  <rect x="64" y="202" width="252" height="54" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="190" y="224" fill="var(--svg-teal)" font-size="12" font-weight="bold" text-anchor="middle">Leaf 域名证书 (example.com)</text>
  <text x="190" y="242" fill="var(--svg-ink)" font-size="10" text-anchor="middle">校验 SAN 匹配 · 有效期 · OCSP Stapling</text>

  <line x1="190" y1="92" x2="190" y2="118" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr8)"/>
  <text x="268" y="109" fill="var(--svg-green)" font-size="9.5" text-anchor="middle">签发 / 用 Root 公钥验签</text>
  <line x1="190" y1="172" x2="190" y2="198" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr8)"/>
  <text x="272" y="189" fill="var(--svg-green)" font-size="9.5" text-anchor="middle">签发 / 用中级公钥验签</text>

  <!-- Divider -->
  <line x1="378" y1="20" x2="378" y2="262" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Right: ECDHE ephemeral exchange -->
  <text x="568" y="26" fill="var(--svg-ink)" font-size="13" font-weight="bold" text-anchor="middle">ECDHE 临时密钥交换（前向安全 PFS）</text>

  <rect x="404" y="54" width="118" height="106" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="463" y="76" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">客户端 (Alice)</text>
  <text x="463" y="96" fill="var(--svg-ink)" font-size="10.5" font-family="monospace" text-anchor="middle">临时私钥 a</text>
  <text x="463" y="114" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">(握手后立即销毁)</text>
  <text x="463" y="138" fill="var(--svg-teal)" font-size="10.5" font-weight="bold" font-family="monospace" text-anchor="middle">P_A = a · G</text>

  <rect x="616" y="54" width="118" height="106" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="675" y="76" fill="var(--svg-teal)" font-size="12" font-weight="bold" text-anchor="middle">服务端 (Bob)</text>
  <text x="675" y="96" fill="var(--svg-ink)" font-size="10.5" font-family="monospace" text-anchor="middle">临时私钥 b</text>
  <text x="675" y="114" fill="var(--svg-muted)" font-size="9.5" text-anchor="middle">(握手后立即销毁)</text>
  <text x="675" y="138" fill="var(--svg-accent)" font-size="10.5" font-weight="bold" font-family="monospace" text-anchor="middle">P_B = b · G</text>

  <!-- Public exchange arrows -->
  <line x1="522" y1="88" x2="612" y2="88" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr8a)"/>
  <text x="569" y="81" fill="var(--svg-accent)" font-size="10" font-family="monospace" text-anchor="middle">公开 P_A</text>
  <line x1="612" y1="126" x2="526" y2="126" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr8a)"/>
  <text x="569" y="143" fill="var(--svg-teal)" font-size="10" font-family="monospace" text-anchor="middle">公开 P_B</text>

  <!-- Shared secret result -->
  <rect x="424" y="178" width="290" height="78" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="569" y="201" fill="var(--svg-amber)" font-size="11.5" font-weight="bold" text-anchor="middle">双方独立算出完全相同的共享点 S</text>
  <text x="569" y="222" fill="var(--svg-ink)" font-size="11.5" font-family="monospace" text-anchor="middle">S = a·P_B = b·P_A = (a·b)·G</text>
  <text x="569" y="242" fill="var(--svg-muted)" font-size="9.8" text-anchor="middle">窃听者仅见 (G, P_A, P_B)，受 ECDLP 难题保护无法反求 a 或 b</text>
</svg>
```

### 证书验证到底验了什么

把「浏览器显示小锁」拆开，至少包含以下检查：

1. **签名链**：叶子证书由中间 CA 私钥签名，中间 CA 由根 CA 签名，根 CA 在本地信任库中。链上任何一环缺失或签名不匹配，验证失败。
2. **主机名匹配**：证书的 SAN 列表必须包含你访问的域名。浏览器早已不只看 CN（Common Name），SAN 缺失会直接失败。
3. **有效期**：当前时间必须落在 `notBefore` 与 `notAfter` 之间；服务器或客户端时钟漂移也会导致「证书尚未生效/已过期」。
4. **用途与约束**：扩展密钥用法（EKU）要允许 `serverAuth`；中间 CA 的 pathLen 等基本约束也要满足。
5. **吊销状态**：通过 CRL、OCSP 或 OCSP Stapling 判断证书是否被提前吊销；OCSP 失败时不同客户端的降级策略不同，可能表现为「浏览器能开、命令行失败」。

**为什么浏览器正常、`curl` 报错？** 最常见的是服务端只配置了叶子证书、漏配中间 CA。浏览器会通过缓存或 AIA 补全，`curl`、Go、Python 不会。修复方式是配置 `fullchain.pem`（Leaf + Intermediate），再用 `openssl s_client -connect host:443 -showcerts` 确认服务端确实发出了完整链。

## Diffie-Hellman 与椭圆曲线 ECDHE 数学推导

这一节的数学默认折叠。日常只需要记住三句话：

- **DH/ECDHE 让双方在公开信道上各自算出同一个秘密**，窃听者只能看到公开参数和公钥，反推私钥在计算上不可行。
- **ECDHE 的 E 是 Ephemeral（临时）**：每次握手现场生成密钥对，算完会话密钥后立刻销毁；长期证书私钥只用于签名证明身份，不参与加密秘密，因此即便未来私钥泄露，也解不开过去录下的流量——这就是**前向安全性（PFS）**。
- **为什么不用静态 RSA 密钥交换**：客户端用服务器长期公钥加密预主密钥，一旦服务器私钥泄露，历史密文可被一次性解密；TLS 1.3 因此彻底删除了静态 RSA 密钥交换。

### 经典 Diffie-Hellman（离散对数难题）

经典 DH 的公开参数是素数 `p` 与生成元 `g`；Alice 选私钥 `a`，公开 `A = g^a mod p`；Bob 选私钥 `b`，公开 `B = g^b mod p`。Alice 算 `B^a mod p`，Bob 算 `A^b mod p`，由模幂交换律两者都等于 `g^(ab) mod p`。完整的手算例子（`p=23, g=5, a=6, b=15`）放在折叠块里。

<details>
<summary>数学推导（可选看）：经典 Diffie-Hellman 与模幂交换律</summary>

1976 年 Whitfield Diffie 与 Martin Hellman 给出的构造：

1. 公开约定一个大素数 $p$ 和生成元 $g$。
2. Alice 秘密选私钥 $a$，计算公钥 $A = g^a \bmod p$ 并公开；Bob 秘密选私钥 $b$，计算公钥 $B = g^b \bmod p$ 并公开。
3. Alice 用自己私钥算 $K_A = B^a \bmod p$，Bob 算 $K_B = A^b \bmod p$。由模幂交换律：

$$
K_A \equiv (g^b)^a \equiv g^{ab} \equiv (g^a)^b \equiv K_B \pmod p
$$

**小素数手算验证**：取 $p = 23,\ g = 5$，Alice 选 $a = 6$，Bob 选 $b = 15$：

- $A = 5^6 \bmod 23 = 15625 \bmod 23 = 8$
- $B = 5^{15} \bmod 23 = 19$
- Alice 算：$K_A = 19^6 \bmod 23 = 2$；Bob 算：$K_B = 8^{15} \bmod 23 = 2$

窃听者即使知道 $(23, 5, 8, 19)$，在真实 2048/3072 位安全素数下逆求离散对数 $a$ 在算力上不可行。注意 DH 本身**只防被动窃听，不防主动中间人**：攻击者可以分别与两端协商两个不同的共享秘密，后续必须靠证书与签名做身份认证。

</details>

### 椭圆曲线 ECDHE 与前向安全性（PFS）

椭圆曲线版本把「模幂」换成「椭圆曲线上的点乘」：曲线上的点构成一个阿贝尔群，私钥 `k` 对应公钥 `P = k * G`，共享秘密是 `a * P_B = b * P_A = (a*b) * G`。ECDLP 没有已知的亚指数攻击，256 位 ECC 约等于 3072 位 RSA 的安全强度，握手报文和计算量都小得多。完整的群律、`2G`、`P_A`、`P_B` 与共享点手算放在折叠块里，后面的 Python 代码会把它们跑出来。

<details>
<summary>数学推导（可选看）：椭圆曲线群律、ECDHE 手算与前向安全</summary>

定义有限域素数 $p$ 上的短魏尔斯特拉斯曲线 $E(\mathbb{F}_p): y^2 \equiv x^3 + ax + b \pmod p$（加上无穷远点 $\mathcal{O}$ 作为单位元）。两点 $P=(x_1,y_1), Q=(x_2,y_2)$ 相加的**阿贝尔群律**为：

$$
s \equiv \begin{cases}
(3x_1^2 + a)(2y_1)^{-1} \pmod p, & P = Q\ \text{(doubling)} \\
(y_2 - y_1)(x_2 - x_1)^{-1} \pmod p, & P \neq Q\ \text{(point addition)}
\end{cases}
$$

$$
x_3 \equiv s^2 - x_1 - x_2 \pmod p, \qquad y_3 \equiv s(x_1 - x_3) - y_1 \pmod p
$$

**完整小曲线手算示例**：取曲线 $y^2 \equiv x^3 + 2x + 2 \pmod{17}$，基点 $G = (5, 1)$（验证：$1^2 = 1$，$125 + 10 + 2 = 137 \equiv 1 \pmod{17}$，确在曲线上）。该基点的阶为 $19$（即 $19G = \mathcal{O}$）。

- **计算 $2G$（倍点）**：$2y_1 = 2$，其在模 $17$ 下的乘法逆元为 $9$（因 $2 \times 9 = 18 \equiv 1$）。故 $s = (3 \cdot 25 + 2) \cdot 9 = 77 \cdot 9 \equiv 9 \cdot 9 = 81 \equiv 13 \pmod{17}$。于是 $x_3 = 13^2 - 10 = 159 \equiv 6$，$y_3 = 13(5 - 6) - 1 = -14 \equiv 3$，得 $2G = (6, 3)$。
- **Alice 选临时私钥 $k_A = 3$**：$P_A = 3G = 2G + G = (6,3)+(5,1)$。斜率 $s = (3-1)(6-5)^{-1} = 2$，$x_3 = 4 - 6 - 5 = -7 \equiv 10$，$y_3 = 2(6-10)-3 = -11 \equiv 6$，得 $P_A = (10, 6)$。
- **Bob 选临时私钥 $k_B = 5$**：类似计算可得 $P_B = 5G = (9, 16)$（也可由 $4G=(3,1)$ 与 $G=(5,1)$ 点加验证：斜率 $s=0$，$x_3=0-3-5=-8\equiv 9$，$y_3=-1\equiv 16$）。
- **双方各自算共享秘密**：Alice 算 $3 \cdot P_B = 3 \cdot (9,16) = (3, 16)$；Bob 算 $5 \cdot P_A = 5 \cdot (10,6) = (3, 16)$。真实 TLS 随后取共享点的 $x$ 坐标喂给 HKDF 派生出对称密钥。

**前向安全（PFS）**：若采用静态 RSA，客户端用服务器证书里的长期公钥加密预主密钥；一旦三年后服务器私钥泄露或被窃，攻击者可以解密当年录下的全部历史密文。ECDHE 每次握手都现造随机 $(a, b)$，算完会话密钥后立即内存清零；服务器长期私钥只用于 `CertificateVerify` 对握手摘要签名证明身份，不参与加密秘密。即便未来长期私钥失窃，过去的通信记录依然坚不可摧。代价是每次握手都要做点乘计算，且会话恢复/0-RTT 的密钥管理更复杂。

</details>

## TLS 1.2 vs TLS 1.3（1-RTT 与 0-RTT）握手时序

```svg
<!-- caption: 图 8-2：TLS 1.2（2-RTT）与 TLS 1.3（1-RTT 完整握手）逐报文时序及加密起始点对比 -->
<svg viewBox="0 0 760 328" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr8c" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr8s" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr8g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="328" rx="10" fill="var(--svg-bg)"/>

  <!-- Divider -->
  <line x1="380" y1="16" x2="380" y2="312" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Left: TLS 1.2 (2-RTT) -->
  <text x="190" y="28" fill="var(--svg-amber)" font-size="13" font-weight="bold" text-anchor="middle">TLS 1.2（标准 2-RTT 握手）</text>
  <line x1="76" y1="48" x2="76" y2="300" stroke="var(--svg-border)" stroke-width="2"/>
  <line x1="304" y1="48" x2="304" y2="300" stroke="var(--svg-border)" stroke-width="2"/>
  <text x="76" y="44" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">Client</text>
  <text x="304" y="44" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">Server</text>

  <g font-size="9.8" text-anchor="middle">
    <!-- RTT 1 -->
    <line x1="80" y1="74" x2="299" y2="86" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr8c)"/>
    <text x="190" y="72" fill="var(--svg-accent)">ClientHello (随机数 + 套件列表)</text>

    <line x1="300" y1="114" x2="81" y2="128" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr8s)"/>
    <text x="190" y="110" fill="var(--svg-teal)">ServerHello + Cert + ServerKeyExchange</text>
    <text x="190" y="138" fill="var(--svg-muted)" font-size="9">← 明文暴露证书（RTT 1 结束）</text>

    <!-- RTT 2 -->
    <line x1="80" y1="166" x2="299" y2="178" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr8c)"/>
    <text x="190" y="162" fill="var(--svg-accent)">ClientKeyExchange + ChangeCipherSpec + Fin</text>

    <line x1="300" y1="206" x2="81" y2="218" stroke="var(--svg-teal)" stroke-width="1.8" marker-end="url(#arr8s)"/>
    <text x="190" y="202" fill="var(--svg-teal)">ChangeCipherSpec + Finished</text>

    <!-- Encrypted zone -->
    <rect x="76" y="238" width="228" height="44" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-dasharray="4 2"/>
    <line x1="80" y1="258" x2="299" y2="266" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr8g)"/>
    <text x="190" y="253" fill="var(--svg-green)" font-weight="bold">HTTP 应用数据（2-RTT 后才发出！）</text>
  </g>
  <text x="36" y="106" fill="var(--svg-amber)" font-size="9.5" font-weight="bold">1 RTT</text>
  <text x="36" y="196" fill="var(--svg-amber)" font-size="9.5" font-weight="bold">2 RTT</text>

  <!-- Right: TLS 1.3 (1-RTT) -->
  <text x="570" y="28" fill="var(--svg-green)" font-size="13" font-weight="bold" text-anchor="middle">TLS 1.3（精简 1-RTT 握手）</text>
  <line x1="456" y1="48" x2="456" y2="300" stroke="var(--svg-border)" stroke-width="2"/>
  <line x1="684" y1="48" x2="684" y2="300" stroke="var(--svg-border)" stroke-width="2"/>
  <text x="456" y="44" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">Client</text>
  <text x="684" y="44" fill="var(--svg-ink)" font-size="11" font-weight="bold" text-anchor="middle">Server</text>

  <!-- Encrypted zone starts early on Server side! -->
  <rect x="456" y="114" width="228" height="170" rx="6" fill="var(--svg-green-soft)" opacity="0.45" stroke="var(--svg-green)" stroke-dasharray="4 2"/>
  <text x="570" y="274" fill="var(--svg-green)" font-size="9.5" font-weight="bold" text-anchor="middle">全程 AEAD 加密保护区</text>

  <g font-size="9.8" text-anchor="middle">
    <!-- Flight 1 -->
    <line x1="460" y1="74" x2="679" y2="86" stroke="var(--svg-accent)" stroke-width="1.9" marker-end="url(#arr8c)"/>
    <text x="570" y="69" fill="var(--svg-accent)" font-weight="bold">ClientHello + key_share (猜 X25519 公钥!)</text>
    <text x="570" y="96" fill="var(--svg-muted)" font-size="8.8">（若会话恢复可附带 early_data = 0-RTT）</text>

    <!-- Flight 2 -->
    <line x1="680" y1="126" x2="461" y2="146" stroke="var(--svg-teal)" stroke-width="1.9" marker-end="url(#arr8s)"/>
    <text x="570" y="121" fill="var(--svg-teal)" font-weight="bold">ServerHello + key_share (即算出握手密钥!)</text>
    <text x="570" y="156" fill="var(--svg-green)" font-size="9.2">{EncryptedExtensions + Cert + CertVerify + Fin}</text>
    <text x="570" y="170" fill="var(--svg-muted)" font-size="8.8">{} 内证书已加密防嗅探（RTT 1 结束）</text>

    <!-- Flight 3: Finished + HTTP data together! -->
    <line x1="460" y1="206" x2="679" y2="220" stroke="var(--svg-green)" stroke-width="2.2" marker-end="url(#arr8g)"/>
    <text x="570" y="200" fill="var(--svg-green)" font-weight="bold">{Finished} + 首条加密 HTTP 请求同行发出！</text>
  </g>
  <text x="416" y="114" fill="var(--svg-green)" font-size="9.5" font-weight="bold">1 RTT</text>

  <!-- Bottom note -->
  <rect x="24" y="294" width="712" height="24" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="380" y="310" fill="var(--svg-muted)" font-size="10" text-anchor="middle">TLS 1.3 砍掉了 RC4 / 3DES / CBC / SHA-1 / 静态 RSA / 压缩等历史包袱，仅保留 5 套强 AEAD 套件，并用 HKDF 三阶段派生密钥</text>
</svg>
```

TLS 1.3（RFC 8446）之所以能把握手砍掉整整一半（2-RTT → **1-RTT**），关键在于它**提前押注**：客户端在第一个 `ClientHello` 里就不等服务端挑参数，直接猜测常用椭圆曲线（如 `X25519`）并附上自己的临时公钥 `key_share`；服务端一看命中，立刻就能算出共享点，并通过 **HKDF 密钥派生流水线**（`HKDF-Extract` 提取熵 + `HKDF-Expand-Label` 按标签扩展）在三个阶段依次生成独立密钥：

1. **Early Secret**：若使用会话恢复 PSK 则从此派生 `0-RTT` 早期数据密钥与绑定的 Binder 校验值；否则输入全零盐。
2. **Handshake Secret**：混入 ECDHE 共享秘密 `(a*b)*G` 的 x 坐标，派生出客户端/服务端握手阶段加密密钥——服务端立刻据此加密自己的 `EncryptedExtensions`、`Certificate`、`CertificateVerify` 与 `Finished` 并一并回传，杜绝明文暴露域名证书组织信息。
3. **Master Secret**：再混入全零输入与完整握手记录摘要（Transcript Hash），派生出真正的双向应用层加密密钥（`AES-GCM` 或 `ChaCha20-Poly1305`）及后续用于 `0-RTT/1-RTT` 恢复的 `Resumption Master Secret`。

客户端验证签名和 `Finished` 通过后，把自己的 `Finished` 与第一条加密 HTTP 请求打包一起发出。万一押错曲线（例如客户端猜了 `X25519` 但服务端只支持 `P-256`），服务端只需回一个轻量的 `HelloRetryRequest` 重来一次即可，不会影响连接成功。TLS 1.3 还砍掉了 RC4、3DES、CBC 模式、SHA-1、静态 RSA、压缩等历史包袱，只保留 5 套强 AEAD 套件。

几个容易混淆的点：

- **TLS 1.3 的证书是加密的**：ServerHello 之后服务端就用握手密钥加密后续消息，因此 Wireshark 只能看到 `Application Data`，除非导入会话密钥。但 **ClientHello 里的 SNI 仍是明文**，直到 ECH 普及。
- **TLS 1.3 的 0-RTT 不是「零延迟」**：它省掉的是握手等待，首包仍可能被重放；只适合幂等只读请求，服务端要校验 `Early-Data` 并拒绝非幂等请求。
- **TLS 1.2 仍然存在**：老客户端、老网关、某些中间盒会退回 1.2；`curl -w` 的 `tls` 耗时偏高时，先确认实际协商版本（`openssl s_client` 的 `Protocol` 字段）。

<details>
<summary>数学推导（可选看）：TLS 1.3 的 HKDF 三阶段密钥派生与 Finished 校验</summary>

TLS 1.3 用 HKDF（RFC 5869）做密钥派生：

$$
\text{HKDF-Extract}(salt, IKM) = \text{HMAC-Hash}(salt, IKM)
$$

$$
\text{HKDF-Expand}(PRK, info, L) = T(1) \,\|\, T(2) \,\|\, \cdots, \quad T(i) = \text{HMAC-Hash}(PRK, T(i-1) \,\|\, info \,\|\, i)
$$

其中 $T(0)$ 为空串，$L$ 为需要的输出长度。TLS 1.3 再包一层 `HKDF-Expand-Label`，把标签和握手上下文编码进去，并用 `Derive-Secret` 统一派生：

$$
\text{Derive-Secret}(Secret, Label, Messages) = \text{HKDF-Expand-Label}(Secret, Label, \text{Transcript-Hash}(Messages), \text{Hash.length})
$$

三个阶段的主密钥为：

$$
\text{Early Secret} = \text{HKDF-Extract}(0, \text{PSK})
$$

$$
\text{Handshake Secret} = \text{HKDF-Extract}(\text{Derive-Secret}(\text{Early Secret}, \text{derived}, \text{empty}), \text{ECDHE})
$$

$$
\text{Master Secret} = \text{HKDF-Extract}(\text{Derive-Secret}(\text{Handshake Secret}, \text{derived}, \text{empty}), 0)
$$

没有 PSK 时，PSK 取与 Hash 等长的全零串；`ECDHE` 是共享点的 x 坐标。以 Handshake Secret 为基础，分别对 `ClientHello..ServerHello` 的 Transcript Hash，按标签 `c hs traffic` / `s hs traffic` 派生客户端/服务端握手流量密钥；以 Master Secret 为基础，对 `ClientHello..server Finished` 的 Transcript Hash，按 `c ap traffic` / `s ap traffic` 派生应用流量密钥。每个方向的密钥再经 `HKDF-Expand-Label` 拆成 AEAD 的 `key` 与 `iv`。

握手消息的完整性由 `Finished` 保证：

$$
\text{finished\_key} = \text{HKDF-Expand-Label}(\text{BaseKey}, \text{finished}, \text{empty}, \text{Hash.length})
$$

$$
\text{verify\_data} = \text{HMAC-Hash}(\text{finished\_key}, \text{Transcript-Hash}(\text{Handshake Context}))
$$

`Transcript-Hash` 覆盖从 `ClientHello` 到当前消息的全部握手消息，因此任何一条握手消息被篡改，双方算出的摘要都会不同，`Finished` 验证失败。`CertificateVerify` 则用服务器证书私钥对包含 `Transcript-Hash` 的内容签名，把「长期身份」与「本次临时 ECDHE 公钥」绑定起来，防止中间人替换 `key_share`。

</details>

## 常见网络攻击与防御矩阵

| 攻击类型 | 攻击原理 | 核心防御措施 |
| --- | --- | --- |
| **中间人攻击（MITM）** | 在客户端与服务端间截获并替换公钥/降级为 HTTP（SSL Stripping） | 严格校验 CA 证书链与 SAN 域名、部署 **HSTS** 强制 HTTPS、关键客户端做 Certificate Pinning |
| **SYN Flood（DoS）** | 伪造海量的随机源 IP 发送 `SYN` 却从不回最后 `ACK`，塞爆服务端半连接队列 | 开启内核 **`SYN Cookies`**、上游清洗/限速（SYN Proxy）、合理扩容队列 |
| **ARP 欺骗 / 毒化** | 在局域网内疯狂广播伪造的 ARP Reply，把网关 IP 映射篡改为攻击者 MAC 实施流量劫持 | 交换机启用 **DAI（动态 ARP 检测）** + DHCP Snooping、核心主机静态绑定网关 ARP |
| **DNS/NTP 反射放大攻击** | 伪造受害者 IP 向开放递归器发 60 B 小查询，诱发数 KB 响应（放大倍增可达数十倍）打爆带宽 | 运营商部署 **BCP 38 源地址校验**、关闭公网开放递归/限制 `ANY` 查询、接入高防 Anycast 清洗 |

再补充两条容易被忽视的攻击面：

- **0-RTT 重放**：攻击者截获 0-RTT 首包并重复发送，服务端可能重复执行请求。防御不是加密，而是业务幂等 + 服务端 `Early-Data` 校验 + 对写操作禁用 0-RTT。
- **HTTP 降级与 SSL Stripping**：中间人把 HTTPS 链接改写成 HTTP 或篡改重定向。防御是 HSTS（`Strict-Transport-Security`）与浏览器预加载列表，以及 CDN/网关统一 301 到 HTTPS。

**防御的边界**：TLS 保护「传输中的机密性、完整性与服务端身份」，但不保护终端被攻陷、不保护应用层漏洞（注入、越权）、也不隐藏 DNS 查询与 SNI 的元数据。不要因为「上了 HTTPS」就忽略输入校验、鉴权、依赖漏洞与密钥管理。

## 生产级网络诊断排查实战手册

面对「接口超时 / 慢 / 偶发断连」，不要凭感觉乱猜。按**自底向上或时延分段法**直接敲下面几类命令，先拿到可复核的证据。

### 1. 分阶段测时延（`curl -w`）

```bash
curl -o /dev/null -s -w "dns=%{time_namelookup}s tcp=%{time_connect}s tls=%{time_appconnect}s ttfb=%{time_starttransfer}s total=%{time_total}s\n" https://example.com
```

注意：所有字段都是**从请求开始计算的累计值**，比较要相减。`dns` 高查 DNS 缓存与解析器；`tcp` 高查 RTT/丢包/全连接队列；`tls - tcp` 高查是否退回 TLS 1.2、证书链过长、HelloRetryRequest 或 OCSP 超时；`ttfb - tls` 高查后端数据库与慢代码。若想看证书校验错误，加 `-v` 看 `SSL certificate verify` 相关行，或加 `--resolve` 固定 IP 做对照。

### 2. 查看内核套接字拥塞与重传（`ss -tanpi`）

```bash
# 看所有 443 连接的 TCP_INFO 与进程（-i 显示 cwnd/rtt/retrans 等）
sudo ss -tanpi '( dport = :443 or sport = :443 )'
```

典型关键字段解读：

- `cubic` / `bbr`：当前拥塞算法；`cwnd:10`：当前拥塞窗口仅 10 MSS（大文件下载长期卡在低值要怀疑丢包或慢启动）。
- `rtt:21.4/3.2`：平滑 `SRTT` 和偏差 `RTTVAR`（单位 ms）；`minrtt`（若支持）可对比排队时延。
- `retrans:0/4`：当前正在重传的段数 / 历史累计重传总段数；累计重传率高于 1% 就需警惕链路质量。
- `Recv-Q` / `Send-Q`：在 `LISTEN` 行代表「当前全连接队列积压 / 队列上限」，在 `ESTAB` 行代表「未读入用户态的接收缓冲 / 未获对端确认的发送缓冲」。
- `rwnd_limited` / `sndbuf_limited`：判断吞吐受接收窗口还是发送缓冲限制；`pacing_rate` / `delivery_rate` 可看发送节奏与实际交付。

### 3. 追踪路径与识别假丢包（`mtr`）

```bash
mtr -rwzbc 100 example.com
```

**判读铁律**：如果第 4 跳显示丢包 40%，但第 5、6、7 跳直至终点都是 0%，那第 4 跳只是 ICMP 限速/控制面保护，业务完全正常；只有从某跳开始**一直到终点**持续丢包且伴随延迟跳变，才可能是真正的拥塞或故障点。还要注意 `mtr` 的 ICMP/UDP 探针与业务 TCP 流量路径可能不同，最终要和 `ss -ti`、`tcpdump` 交叉印证。

### 4. 精准抓包（`tcpdump` + Wireshark）

```bash
# 在故障机器上精准抓包；-s 0 抓完整包；-c 限制数量或用 timeout 限时，避免抓爆磁盘
sudo timeout 20 tcpdump -i any -nn -s 0 'host 10.0.0.5 and tcp port 443' -w capture.pcap
```

拖入 Wireshark 后善用显示过滤器：

- `tcp.analysis.retransmission`：看重传；
- `tcp.analysis.zero_window`：查流量控制卡死；
- `tcp.flags.reset == 1`：查谁发了 RST；
- `tcp.flags.syn == 1 && tcp.flags.ack == 0`：看 SYN 重传与无响应；
- `tls.handshake.type == 1`：查 ClientHello 的 SNI 与 `key_share`；
- `tls.handshake.type == 2`：查 ServerHello 选中的版本、套件与 `key_share`；
- `tcp.port == 53` / `dns`：查 DNS 查询与响应。

TLS 1.3 的证书在 ServerHello 之后已加密，Wireshark 默认只能看到 `Application Data`。测试环境可让客户端导出会话密钥后解密：

```bash
# 仅测试环境：curl/Firefox 等客户端支持从环境变量导出 TLS 会话密钥
export SSLKEYLOGFILE=/tmp/sslkeys.log
curl -sS https://example.com/ -o /dev/null
# Wireshark → Preferences → Protocols → TLS → (Pre)-Master-Secret log filename 选择 /tmp/sslkeys.log
```

**不要试图用服务器私钥解 TLS 1.3 流量**：ECDHE 的会话密钥不在证书私钥里，即使拿到私钥也解不开。只有导出客户端会话密钥（或端点内存中的密钥）才能解密。

### 5. 跟踪完整 DNS 迭代链路（`dig +trace`）

```bash
# 绕过本地缓存，从根服务器逐级验证是否出现错误解析、超时或劫持
dig +trace example.com A | tail -25
```

### 6. 检查证书链与协议版本（`openssl s_client`）

```bash
# 看服务端发出的完整证书链、验证结果、协商的协议与 ALPN
openssl s_client -connect example.com:443 -servername example.com -showcerts </dev/null 2>/dev/null \
  | grep -E 'subject=|issuer=|Protocol|Cipher|ALPN protocol|Verify return code'
```

常见 `Verify return code`：`0 (ok)` 正常；`10 (certificate has expired)` 过期；`18 (self-signed certificate)` 自签；`20 (unable to get local issuer certificate)` 中间证书缺失或根不在信任库；`62 (hostname mismatch)` 域名不匹配。

## 可运行代码：DH/ECDHE 数学验算与 HTTP/TCP 分阶段诊断脚本

```python
import datetime
import socket
import ssl
import sys
import time


# ---------- 1. 经典 DH 与玩具椭圆曲线 ECDHE 验算 ----------
def mod_inv(n: int, p: int) -> int:
    return pow(n % p, p - 2, p)


def ec_add(p1, p2, a: int, p: int):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    x1, y1 = p1
    x2, y2 = p2
    if x1 == x2 and (y1 + y2) % p == 0:
        return None  # 无穷远点 O
    if x1 == x2 and y1 == y2:
        s = ((3 * x1 * x1 + a) * mod_inv(2 * y1, p)) % p
    else:
        s = ((y2 - y1) * mod_inv(x2 - x1, p)) % p
    x3 = (s * s - x1 - x2) % p
    y3 = (s * (x1 - x3) - y1) % p
    return (x3, y3)


def ec_mul(k: int, pt, a: int, p: int):
    res, addend = None, pt
    while k > 0:
        if k & 1:
            res = ec_add(res, addend, a, p)
        addend = ec_add(addend, addend, a, p)
        k >>= 1
    return res


def demo_key_exchange() -> None:
    # 经典 DH
    p, g, a, b = 23, 5, 6, 15
    pub_a, pub_b = pow(g, a, p), pow(g, b, p)
    print(f"DH (p={p}, g={g}): A={pub_a}, B={pub_b}, K_A={pow(pub_b, a, p)}, K_B={pow(pub_a, b, p)}")

    # 椭圆曲线 ECDHE: y^2 = x^3 + 2x + 2 (mod 17), G=(5, 1)
    ep, ea, g_pt = 17, 2, (5, 1)
    ka, kb = 3, 5
    pa = ec_mul(ka, g_pt, ea, ep)
    pb = ec_mul(kb, g_pt, ea, ep)
    sa = ec_mul(ka, pb, ea, ep)
    sb = ec_mul(kb, pa, ea, ep)
    print(f"ECDHE y^2=x^3+2x+2 (mod 17): 2G={ec_mul(2, g_pt, ea, ep)}, P_A={pa}, P_B={pb}")
    print(f"共享点: S_A={sa}, S_B={sb}, 一致={sa == sb}")


# ---------- 2. 分阶段 HTTP/HTTPS 诊断工具 ----------
def probe_https(host: str, port: int = 443, path: str = "/") -> dict:
    """分阶段测量 DNS、TCP 建连、TLS 握手、TTFB 与证书剩余有效期。"""
    t0 = time.perf_counter()
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    ip = infos[0][4][0]
    t_dns = time.perf_counter()

    raw_sock = socket.create_connection((ip, port), timeout=5.0)
    t_tcp = time.perf_counter()
    tls_sock = None
    try:
        ctx = ssl.create_default_context()
        tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
        t_tls = time.perf_counter()

        cert = tls_sock.getpeercert()
        tls_ver = tls_sock.version() or "N/A"
        not_after = datetime.datetime.strptime(cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(
            tzinfo=datetime.timezone.utc
        )
        days_left = (not_after - datetime.datetime.now(datetime.timezone.utc)).days

        req = f"HEAD {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
        tls_sock.sendall(req.encode("ascii"))
        first_chunk = tls_sock.recv(1024)
        t_ttfb = time.perf_counter()
        status_line = first_chunk.split(b"\r\n", 1)[0].decode("ascii", errors="replace")

        return {
            "ip": ip,
            "tls_version": tls_ver,
            "dns_ms": (t_dns - t0) * 1000,
            "tcp_ms": (t_tcp - t_dns) * 1000,
            "tls_ms": (t_tls - t_tcp) * 1000,
            "ttfb_ms": (t_ttfb - t_tls) * 1000,
            "cert_days_left": days_left,
            "status": status_line,
        }
    finally:
        if tls_sock is not None:
            tls_sock.close()
        raw_sock.close()


if __name__ == "__main__":
    print("=== 1. DH 与 ECDHE 数学验算 ===")
    demo_key_exchange()

    if len(sys.argv) > 1:
        host = sys.argv[1]
        path = sys.argv[2] if len(sys.argv) > 2 else "/"
        print(f"\n=== 2. 分阶段探测 {host}{path} ===")
        try:
            r = probe_https(host, 443, path)
            for k, v in r.items():
                print(f"  {k}: {v}")
        except Exception as exc:
            print(f"  probe failed: {type(exc).__name__}: {exc}")
    else:
        print("\n=== 2. 分阶段探测脚本用法示例 ===")
        print("  离线验证: python probe.py")
        print("  联网实测: python probe.py example.com /")
        print("  示例结果: ip -> 203.0.113.10 | status -> HTTP/1.1 200 OK")
        print("  DNS: 12.4ms | TCP: 18.2ms | TLS: 21.7ms | TTFB: 25.1ms | 证书剩余: 180天")
```

预期输出（离线运行 `__main__` 时的结果；联网实测的 IP、耗时与证书剩余天数随目标站点变化）：

```text
=== 1. DH 与 ECDHE 数学验算 ===
DH (p=23, g=5): A=8, B=19, K_A=2, K_B=2
ECDHE y^2=x^3+2x+2 (mod 17): 2G=(6, 3), P_A=(10, 6), P_B=(9, 16)
共享点: S_A=(3, 16), S_B=(3, 16), 一致=True

=== 2. 分阶段探测脚本用法示例 ===
  离线验证: python probe.py
  联网实测: python probe.py example.com /
  示例结果: ip -> 203.0.113.10 | status -> HTTP/1.1 200 OK
  DNS: 12.4ms | TCP: 18.2ms | TLS: 21.7ms | TTFB: 25.1ms | 证书剩余: 180天
```

联网运行时典型输出（示例，数值随环境变化）：

```text
=== 2. 分阶段探测 example.com/ ===
  ip: 203.0.113.10
  tls_version: TLSv1.3
  dns_ms: 10.842
  tcp_ms: 18.301
  tls_ms: 21.704
  ttfb_ms: 25.112
  cert_days_left: 180
  status: HTTP/1.1 200 OK
```

使用注意：`probe_https` 用默认 `ssl.create_default_context()` 做系统信任库校验，所以证书过期、自签、域名不匹配会直接抛 `SSLCertVerificationError`，这本身就是有价值的诊断信号；`try/finally` 保证异常时也能关闭 Socket，避免 FD 泄漏。需要查看 HTTP/2 协商时，可在 `ctx` 上调用 `ctx.set_alpn_protocols(["h2", "http/1.1"])` 并打印 `tls_sock.selected_alpn_protocol()`，但要注意后续 HEAD 请求需要按 HTTP/2 的帧格式发送，不能直接套用 HTTP/1.1 文本。

## 面试高频与速查

**Q：HTTPS 为什么安全？四类密码学原语分别做什么？**
A：非对称密钥交换（ECDHE）在公开信道协商会话密钥；证书与数字签名证明服务器身份并绑定临时公钥；AEAD 对称加密（AES-GCM/ChaCha20-Poly1305）保证应用数据的机密性与完整性；哈希（SHA-256）用于握手摘要与密钥派生。四者各司其职，不是「用 RSA 加密网页」。

**Q：TLS 1.2 和 TLS 1.3 的握手有什么区别？为什么 1.3 只要 1-RTT？**
A：TLS 1.2 通常 2-RTT（ClientHello/ServerHello + 密钥交换 + Finished），且证书明文；TLS 1.3 在 ClientHello 里预先带上 `key_share`，服务端命中后立即算出共享密钥，把 EncryptedExtensions、Certificate、CertificateVerify、Finished 一起加密回传，客户端再发 Finished + 应用数据，因此 1-RTT 完成完整握手；会话恢复可 0-RTT。代价是客户端可能猜错曲线，需要 `HelloRetryRequest`。

**Q：为什么 TLS 1.3 废除静态 RSA 密钥交换？**
A：静态 RSA 用服务器长期私钥加密预主密钥；私钥一旦泄露，攻击者可解密过去录下的全部流量。ECDHE 每次握手生成临时密钥，长期私钥只做签名，提供前向安全性。TLS 1.3 还把 CBC、RC4、SHA-1、压缩等弱项一并移除，只保留强 AEAD 套件。

**Q：证书链验证的过程是什么？为什么浏览器能开、curl 报错？**
A：从叶子证书沿签发者向上找到中间 CA、根 CA，逐级用签发者公钥验签，并检查 SAN 主机名、有效期、EKU、吊销状态。浏览器会缓存/AIA 补全中间证书，`curl`/Go/Python 不会，所以服务端漏配中间证书时常表现为「浏览器正常、命令行报 `unable to get local issuer certificate`」。修复是配置 `fullchain.pem` 并用 `openssl s_client -showcerts` 验证。

**Q：前向安全（PFS）是什么？Session Resumption 和 PFS 冲突吗？**
A：PFS 指长期私钥泄露不影响历史会话的机密性，由 ECDHE 临时密钥保证。会话恢复（Session Ticket/PSK）复用之前的密钥材料，TLS 1.3 的 PSK 也是每次握手新派生并混合 ECDHE，通常仍保留前向安全；0-RTT 则复用 PSK 提前发数据，安全性弱于 1-RTT，需要幂等与重放防护。

**Q：0-RTT 有什么风险？什么请求能用？**
A：0-RTT 首包在握手完成前就可携带数据，攻击者截获后可重放，导致服务端重复执行。只放行幂等只读请求（如 `GET`），写操作禁用；服务端校验 `Early-Data`，对非幂等 0-RTT 返回 `425 Too Early`。

**Q：为什么 Wireshark 抓不到 TLS 1.3 的证书？怎么解密？**
A：TLS 1.3 在 ServerHello 之后就用握手密钥加密证书与 Finished；即使导入服务器私钥也没用，因为 ECDHE 的会话密钥不在证书私钥里。测试环境可让客户端导出会话密钥（如 `SSLKEYLOGFILE`）并在 Wireshark 配置后解密；生产环境不应随意导出密钥。SNI 在 ClientHello 中仍是明文，所以能看到访问的域名。

**Q：中间人攻击怎么防？HSTS 和 Certificate Pinning 各解决什么？**
A：CA 证书链 + SAN 校验防伪造证书；HSTS 强制浏览器后续只用 HTTPS，防 SSL Stripping/降级；Pinning 把证书或公钥绑定到特定站点，能防流氓 CA 或错误签发，但运维成本高（证书轮换/多 CDN 场景容易翻车），移动端 App 更常用，需谨慎评估。TLS 只保护传输，不防终端被控或应用漏洞。

**Q：`mtr` 显示某跳丢包很高，一定是运营商故障吗？**
A：不一定。路由器常对 ICMP 做限速以保护 CPU，该跳丢包但后续跳及终点不丢，业务可能完全正常。只有从某跳开始持续丢到终点，且伴随 RTT 跳变/重传上升，才值得怀疑；还要用 `ss -ti` 的重传率和 `tcpdump` 交叉验证，注意 ICMP 探针与 TCP 路径可能不同。

**Q：线上 HTTPS 慢，怎么 3 分钟内定界？**
A：`curl -w` 分段，相邻相减找最大净耗时；`ss -tanpi` 看 `rtt/retrans/cwnd/rwnd_limited`；`mtr` 看路径是否真丢包；`openssl s_client` 看协议版本、证书链长度、ALPN；`tcpdump` 抓握手/重传/RST。先分层，再抓包，最后才改参数。

**一句话记住**：

- HTTPS = **ECDHE 协商密钥 + 证书/签名认证身份 + AEAD 加密数据 + 哈希做摘要**；静态 RSA 没有前向安全。
- TLS 1.3 的关键是 **ClientHello 预带 `key_share`**，把完整握手压到 1-RTT 并加密证书。
- **0-RTT 只给幂等读**；UDP 443 与 QPACK 的问题见第 7 章。
- 证书报错先看 `Verify return code`：`20` 缺中间证书、`10` 过期、`62` 域名不匹配。
- 排障顺序：**`curl -w` 分段 → `ss` 看内核 → `mtr` 看路径 → `tcpdump` 拿证据 → 再改配置**。

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 浏览器正常访问某 HTTPS 站，`curl` / Go / Python 客户端却报 `unable to get local issuer certificate` | 服务端只配置了叶子域名证书，**漏配了中间 CA 证书（Intermediate）**；浏览器会自动缓存补全，命令行工具不会 | 配置 `fullchain.pem`（Leaf + Intermediate）并用 `openssl s_client -connect host:443 -showcerts` 校验完整链 |
| 看到 `mtr` 第 3 跳丢包 80%，直接提工单骂运营商节点故障 | 该核心路由器对探测包做了 ICMP Rate Limit 保护 CPU，实际数据平面毫无丢包 | 务必检查从第 3 跳直到**目标终点最后一跳**是否同样丢包，并以 `ss -ti` / TCP 业务重传率交叉印证 |
| 把 `tcpdump` 抓到的 TLS 1.3 包拖进 Wireshark，只能看到一片密文 `Application Data` 无法排查 API 字段 | 启用了前向安全 ECDHE，即使把服务器私钥导入 Wireshark **也无法解密** | 测试/预发环境配置环境变量 `SSLKEYLOGFILE` 导出会话密钥，在 Wireshark 中加载即可实时解密 |
| 压测 HTTPS 服务发现 CPU 全部打满在 `SSL_accept` | 频繁新建短连接且未开启 TLS 会话复用（Session Ticket），每次都在狂算椭圆曲线乘法 | 启用 Keep-Alive、部署 TLS Session Resumption，并优先选择性能更强的 `ECDSA` 证书与 `TLS 1.3` |
| 用 `curl https://IP/` 测试时证书报错，误以为服务端证书坏了 | 证书按域名签发，直接用 IP 访问且未带 `Host`/`--resolve` 时，SNI 与证书主机名不匹配 | 用 `curl --resolve example.com:443:<IP> https://example.com/` 或 `curl -H 'Host: example.com'`；检查 SAN 是否覆盖目标域名 |
| 0-RTT 网关放行所有请求，导致重复下单/重复发券 | 0-RTT 首包可被重放，服务端未校验 `Early-Data` 或未做幂等 | 只对幂等只读请求开启 0-RTT，服务端校验 `Early-Data` 并拒绝非幂等请求，业务侧加幂等键 |
| 线上某台机器 HTTPS 突然大量失败，其他机器正常 | 该机器系统时间漂移、CA 根证书库过旧、或本地 DNS 被劫持；也可能是中间设备/代理拦截 | 检查 `date`/NTP、`update-ca-certificates`、`dig` 对比；抓包看是否 RST 或证书被替换；核对代理配置 |
| 以为 `tcpdump` 抓包就一定能看清 TLS 内容 | TLS 1.3 加密套件与 ECDHE 使内容不可见；且抓包点可能截断 MTU 或丢包 | 明确目标：看握手/RST/重传用 tcpdump；看证书用 `openssl s_client`；看明文 API 用应用日志/tracing/解密测试环境；抓包加 `-s 0` |
| OCSP 校验超时导致 TLS 握手变慢 | 客户端在线查 OCSP，CA 响应慢或不可达；部分客户端降级为软失败 | 服务端开启 **OCSP Stapling**，减少客户端直连 CA；监控握手耗时与证书链大小 |

### 排错命令与定位步骤

1. **先分段定界**：`curl -w` 输出 `dns/tcp/tls/ttfb/total`，相邻相减找出最大净耗时；用 `--resolve` 固定 IP 做对照，区分 DNS、网络与服务端问题。
2. **证书与协议**：`openssl s_client -connect host:443 -servername host -showcerts` 看链、`Protocol`、`Cipher`、`ALPN`、`Verify return code`；`curl -v` 看具体校验错误；证书问题优先补全链、核对 SAN 与有效期。
3. **内核与路径**：`ss -tanpi` 看 `retrans`、`rtt`、`cwnd`、`rwnd_limited`、队列与进程；`mtr -rwzbc 100` 看路径，按「最后一跳是否持续丢包」判读；`nstat` 看重传/超时计数。
4. **抓包拿证据**：`tcpdump -i any -nn -s 0 'host <ip> and tcp port 443' -w capture.pcap`；Wireshark 看 SYN 重传、RST 发送方、TLS Alert、ClientHello/ServerHello 的版本与 SNI；必要时测试环境导出 `SSLKEYLOGFILE` 解密。
5. **回到应用与配置**：核对 `fullchain.pem`、证书自动续期、HSTS、代理/网关超时、后端慢查询与连接池；改完复测同一组指标并记录回滚方式。

### 工程实践建议

- **证书自动化**：用 ACME（如 Let's Encrypt）或云托管证书自动续期，监控到期前 30/7 天；上线前用 `openssl s_client` 与多客户端（浏览器、curl、Go/Python）各验一遍。
- **配置完整链 + 明确 TLS 版本**：`fullchain.pem`、TLS 1.2/1.3、禁用弱套件；开启 OCSP Stapling、HSTS（先短 max-age 灰度）、会话复用。
- **抓包与密钥管理分离**：`SSLKEYLOGFILE` 只在测试/预发使用，禁止提交到仓库或长期保留；生产抓包默认只抓首部与握手，必要时才落盘完整包并控制时长。
- **监控指标**：DNS 解析耗时、TCP 建连/重传率、TLS 握手耗时、证书剩余天数、TLS 版本分布、`Verify` 失败率、`SSL_accept` CPU；这些比事后 `mtr` 更早暴露问题。
- **定时演练**：准备 `curl -w` + `openssl` 的合成拨测，模拟证书过期（badssl 或自签）与错误 IP（`--resolve`），确保排障流程真的能跑通。
- **安全边界意识**：HTTPS 不替代鉴权、输入校验与依赖安全；HSTS/Pinning 是增强不是万能；0-RTT、ECH、DoH 都要结合业务与合规评估。

## 项目实战：抓包排障手册

这一节把前面的命令与脚本串成一个**可交付的小项目**：给定一个域名，自动采样、抓包、生成证据，最后按模板写一份能交给同事复现的排障报告。建议用 Linux 环境（WSL2 也可），总耗时约 45~60 分钟；如果只想先跑通，先做「最小闭环」再补故障注入。

### 项目结构

```text
net-diag/
├── probe.py            # 分阶段探测 + 证书有效期（可直接用上节代码）
├── triage.sh           # 一键采集：DNS、阶段耗时、证书/ALPN、抓包
├── capture.sh          # 单独抓包，便于控制时长与包数
├── reports/            # 每次运行生成的产物（时间戳目录）
│   └── 20261223-101500/
│       ├── summary.txt
│       ├── dns-trace.txt
│       └── capture.pcap
├── report.md           # 排障报告模板（复制到 reports/<时间>/）
└── README.md           # 运行方式、环境依赖、已知限制
```

依赖：bash、curl、dig（`dnsutils`/`bind-utils`）、openssl、iproute2（`ss`）、tcpdump（抓包需 root 或 `CAP_NET_RAW`）、mtr（可选）、Wireshark（分析 pcap）、Python 3.10+（脚本用到 `list[...]` 类型标注）。macOS 没有 `ss`/`tcpdump` 默认权限，需按平台调整；本项目以 Linux 为准。

### 关键代码 1：一键采集 `triage.sh`

```bash
#!/usr/bin/env bash
# triage.sh — 对目标域名做一次分阶段网络体检（Linux）
# 用法: ./triage.sh [host] [port]
set -u

HOST="${1:-example.com}"
PORT="${2:-443}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="reports/${STAMP}"
mkdir -p "$OUT"

{
  echo "== 0. 环境 =="
  date -Is
  uname -a
  curl -V | head -2
  echo "HOST=$HOST PORT=$PORT"
} | tee "$OUT/summary.txt"

echo "== 1. DNS ==" | tee -a "$OUT/summary.txt"
dig "$HOST" A +noall +answer | tee -a "$OUT/summary.txt"
dig +trace "$HOST" A > "$OUT/dns-trace.txt" 2>&1 || true

IP="$(dig +short "$HOST" A | head -1)"
echo "resolved IP: ${IP:-<none>}" | tee -a "$OUT/summary.txt"

echo "== 2. 阶段耗时 ==" | tee -a "$OUT/summary.txt"
curl -o /dev/null -sS \
  -w 'dns=%{time_namelookup}s tcp=%{time_connect}s tls=%{time_appconnect}s ttfb=%{time_starttransfer}s total=%{time_total}s\n' \
  "https://$HOST/" | tee -a "$OUT/summary.txt"

echo "== 3. 证书 / 协议 / ALPN ==" | tee -a "$OUT/summary.txt"
openssl s_client -connect "$HOST:$PORT" -servername "$HOST" -showcerts </dev/null 2>/dev/null \
  | grep -E 'subject=|issuer=|Protocol|Cipher|ALPN protocol|Verify return code' \
  | tee -a "$OUT/summary.txt"

echo "== 4. 抓包（最多 20 秒、40 个包） ==" | tee -a "$OUT/summary.txt"
if [ -n "${IP:-}" ]; then
  sudo timeout 20 tcpdump -i any -nn -S -s 0 -c 40 \
    "host $IP and tcp port $PORT" -w "$OUT/capture.pcap" 2> "$OUT/tcpdump.err" || true
else
  echo "跳过抓包：未解析到 IPv4 地址" | tee -a "$OUT/summary.txt"
fi

echo "== 5. 产物 ==" | tee -a "$OUT/summary.txt"
ls -lh "$OUT"
echo "下一步：把 capture.pcap 拖进 Wireshark，按 report.md 的清单逐条核对。"
```

运行方式：

```bash
cd net-diag
chmod +x triage.sh capture.sh
./triage.sh example.com 443
# 生成 reports/20261223-101500/ 等目录，浏览 summary.txt 与 dns-trace.txt
```

### 关键代码 2：单独抓包 `capture.sh`

```bash
#!/usr/bin/env bash
# capture.sh — 只抓目标流量，适合短时间复现故障
# 用法: sudo ./capture.sh example.com 443 200
set -u

HOST="${1:?usage: capture.sh host [port] [count]}"
PORT="${2:-443}"
COUNT="${3:-200}"
IP="$(dig +short "$HOST" A | head -1)"
if [ -z "${IP:-}" ]; then
  echo "无法解析 $HOST 的 IPv4 地址" >&2
  exit 1
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="reports/${STAMP}"
mkdir -p "$OUT"
echo "capturing host=$HOST ip=$IP port=$PORT count=$COUNT -> $OUT/capture.pcap"
sudo timeout 30 tcpdump -i any -nn -s 0 -c "$COUNT" \
  "host $IP and tcp port $PORT" -w "$OUT/capture.pcap"
echo "done. 用 Wireshark 打开 $OUT/capture.pcap"
```

抓包时建议同时另开终端复现请求（例如 `for i in $(seq 1 5); do curl -sS -o /dev/null "https://$HOST/"; done`），这样 pcap 里才有完整的建连、请求与挥手，便于对照时间线。

### 关键代码 3：报告模板 `report.md`

把模板复制到 `reports/<时间>/report.md`，按证据填写（不要只写「网络抖动」这类结论）：

```markdown
**网络排障报告**

- 目标：https://example.com/（IP：203.0.113.10）
- 时间：2026-12-23 10:15 +08:00
- 环境：Linux 6.x / curl 8.x / 本地机房
- 复现方式：单次 curl；并发 5 次压测

**1. 现象**
（用户/监控看到什么：超时、RST、TLS 失败、P99 升高……）

**2. 分段耗时（curl -w）**
- dns=4 ms，tcp=18 ms，tls=66 ms，ttfb=724 ms，total=815 ms
- 净耗时：DNS 4 ms；TCP 18 ms；TLS 66 ms；TTFB 724 ms；下载 3 ms
- 最大瓶颈：TTFB 724 ms（后端处理）

**3. 证书与协议**
- Protocol: TLSv1.3；Cipher: TLS_AES_256_GCM_SHA384；ALPN: h2
- Verify return code: 0 (ok)
- 证书链：Leaf → Intermediate → Root（openssl -showcerts 数量与 subject）
- 证书剩余天数：xx 天

**4. DNS 与路径**
- A 记录 / TTL / CNAME：
- dig +trace 是否正常到权威：
- mtr：是否从某跳持续丢到终点（区分 ICMP 限速）：

**5. 抓包证据（capture.pcap）**
- 三次握手耗时：SYN → SYN+ACK → ACK（Wireshark Time 列）
- 重传：tcp.analysis.retransmission 数量与位置
- RST：谁发的？对应哪一步？
- TLS：ClientHello SNI、ServerHello 版本/套件、Alert（若有）
- HTTP：状态码、TTFB、响应大小（如已解密）

**6. 结论与修复**
- 根因（证据支撑）：
- 修复动作：
- 回滚/验证方式：
- 后续监控项：
```

### 运行方式与故障注入

**最小闭环（约 15 分钟）**：

```bash
cd net-diag
./triage.sh example.com 443
python3 probe.py example.com /
# 打开 reports/<时间>/summary.txt 与 dns-trace.txt
```

**故障样本（约 20 分钟）**：优先用 badssl.com 的公开测试站点（若你的网络无法访问，可用本地自签证书替代）：

```bash
# 证书过期：TLS 握手应失败，Verify return code 10
openssl s_client -connect expired.badssl.com:443 -servername expired.badssl.com </dev/null 2>/dev/null \
  | grep -E 'Verify return code|Protocol'
python3 probe.py expired.badssl.com /    # 预期抛 SSLCertVerificationError

# 自签证书：Verify return code 18
openssl s_client -connect self-signed.badssl.com:443 -servername self-signed.badssl.com </dev/null 2>/dev/null \
  | grep -E 'Verify return code|Protocol'

# 域名不匹配：Verify return code 62
openssl s_client -connect wrong.host.badssl.com:443 -servername wrong.host.badssl.com </dev/null 2>/dev/null \
  | grep -E 'Verify return code|Protocol'
```

本地自签备选（无需外网，Linux/macOS 均可用）：

```bash
# 终端 A：生成自签证书并起一个 HTTPS 服务
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem \
  -days 1 -subj "/CN=localhost"
openssl s_server -accept 8443 -key key.pem -cert cert.pem -www

# 终端 B：访问并观察证书错误（自签证书会导致校验失败）
curl -v https://localhost:8443/ 2>&1 | grep -E 'SSL certificate|verify|subject|issuer'
```

**抓包与解密（约 20 分钟）**：对 `example.com` 抓包后，在 Wireshark 里按 report 模板逐条记录；再用 `SSLKEYLOGFILE` 对一次 curl 请求导出密钥并导入 Wireshark，确认能解出 ClientHello/ServerHello 之后的加密握手与 HTTP 请求。注意在 `triage.sh` 的抓包窗口内发起请求，否则 pcap 里可能只有 SYN 没数据。

### 验收标准

1. `triage.sh` 对至少一个可达域名成功生成时间戳目录，`summary.txt` 包含阶段耗时与 `Verify return code`，`capture.pcap` 可用 Wireshark 打开。
2. `probe.py <host> /` 能输出 DNS/TCP/TLS/TTFB/证书剩余天数与 `tls_version`；对过期/自签/域名不匹配样本能给出失败原因，而不是只打印「失败」。
3. 报告中能用 `curl -w` 的累计值算出至少四个净阶段耗时，指出最大瓶颈，并区分「网络问题」与「服务端 TTFB 问题」。
4. 抓包证据至少包含：三次握手是否完成、是否出现 RST/重传、ClientHello 的 SNI、ServerHello 的 TLS 版本与套件；若启用密钥日志，能解密看到 HTTP 状态码与首字节时间。
5. 能从 `openssl` 输出判断证书链是否完整、`Verify return code` 是否正常；至少完成一个故障样本（badssl 或本地自签）的诊断并写出修复方向。
6. 报告写清复现命令、证据位置、结论、修复与回滚/验证方式；换一位同事只读报告也能复现。

### 可选扩展

- 给 `probe.py` 加 `--alpn h2` 与 IPv6 支持，输出 `selected_alpn_protocol()`；再对比 `--http1.1` 与 `--http2` 的耗时。
- 用 `tc netem` 在测试机上加 100 ms 延迟与 2% 丢包，观察 `tls`/`ttfb` 与 `ss -ti` 的重传变化，验证第 6 章的 Mathis 结论。
- 把 `triage.sh` 的输出接入 Prometheus 黑盒 exporter 或定时拨测，证书剩余天数低于 30 天时告警。
- 研究 `mtr` 某跳丢包但终点不丢的样例，写一页说明如何用 `tcpdump` 与业务重传率排除 ICMP 限速误判。

## 本章小结

- TLS 把四种原语分工：**ECDHE 临时密钥协商（PFS）+ X.509 CA 链与签名认证身份 + AEAD 对称加密 + 哈希做摘要/密钥派生**；静态 RSA 没有前向安全。
- TLS 1.3 通过 `ClientHello` 预带 `key_share` 压到 1-RTT，ServerHello 之后的证书与 Finished 全部加密；0-RTT 只给幂等只读请求，服务端要防重放。HKDF 三阶段与 Transcript Hash 保证每条密钥和每条握手消息都不可篡改。
- 攻击面与防御要成对记忆：MITM ↔ 证书链/HSTS/Pinning；SYN Flood ↔ SYN Cookies/清洗；ARP 欺骗 ↔ DAI/静态绑定；DNS 反射 ↔ BCP 38/关闭开放递归；0-RTT ↔ 幂等与 `Early-Data`。
- 排障顺序：**`curl -w` 分段 → `ss -tanpi` 看内核 → `mtr` 看路径（防 ICMP 限速误判）→ `tcpdump`/Wireshark 拿证据 → 证书/配置/应用修复**。
- 证书报错先看 `Verify return code`（`20` 缺中间证书、`10` 过期、`62` 域名不匹配、`18` 自签）；TLS 1.3 不能用服务器私钥解密，测试环境用 `SSLKEYLOGFILE`。
- 把证据写成报告：现象、分段耗时、证书/协议、DNS/路径、抓包证据、结论、修复与回滚。能复现、能复核，才算真正排障完成。

至此，《计算机网络》8 章完整教程全部收官：从第 1 章的电路 vs 分组交换，到第 2 章的物理波形与 CRC，第 3、4 章的 IP/CIDR/OSPF/BGP，第 5、6 章的 TCP 状态机与拥塞控制，第 7 章的 DNS/HTTP/3/QUIC，再到本章的 TLS 与抓包排障——你已经有了一张能推导、能验证、能排障的完整计算机网络知识地图。接下来最好的练习，是挑一个真实项目，用 `curl -w`、`ss`、`tcpdump` 把它的网络路径完整测一遍。

## 动手练习与思考题

1. **DH 中间人攻击演练**：前面小素数 DH 例子（`p=23, g=5, a=6, b=15`）中，如果攻击者 Eve 潜伏在链路中间，拦截了 Alice 发出的 `A = 8` 并替换为自己选的私钥 `e = 3` 算出的 `E = 5^3 mod 23 = 10` 发给 Bob；同时拦截 Bob 发出的 `B = 19` 也换成 `E = 10` 发给 Alice。请分别计算 Alice-Eve 之间的共享密钥 `K_AE` 与 Bob-Eve 之间的 `K_BE`，并说明真实 TLS 是靠什么彻底挫败此攻击的？

<details>
<summary>参考答案与解题思路</summary>

Eve 与两端各自独立建立秘密通道：

- Alice 收到假冒公钥 `E = 10`，算出 `K_AE = 10^6 mod 23`。因为 `10^2 = 100 ≡ 8 (mod 23)`，`10^6 ≡ 8^3 = 512 ≡ 6 (mod 23)`，所以 **`K_AE = 6`**。Eve 也可算 `A^3 mod 23 = 8^3 mod 23 = 6`。
- Bob 收到假冒公钥 `E = 10`，算出 `K_BE = 10^15 mod 23`。逐次平方：`10^2 ≡ 8`，`10^4 ≡ 18`，`10^8 ≡ 2`，则 `10^15 = 10^8 * 10^4 * 10^2 * 10 ≡ 2 * 18 * 8 * 10 = 2880 ≡ 5 (mod 23)`；Eve 用 `B^3 = 19^3 = (-4)^3 = -64 ≡ 5 (mod 23)` 也能得到 **`K_BE = 5`**。
- 结果：Eve 用 `6` 解密 Alice 发来的明文，偷看篡改后再用 `5` 重新加密发给 Bob，双方毫无察觉。

**防御本质**：原生 DH/ECDHE **只防被动窃听，不防主动身份伪造**。TLS 靠 **X.509 CA 证书链 + 服务端用自身域名私钥对整段握手摘要（含临时公钥 `key_share`）执行 `CertificateVerify` 数字签名**——Eve 没有银行的私钥，不可能伪造出合法签名；客户端校验失败会直接终止握手。HSTS 与 Pinning 进一步防止降级和错误签发。

</details>

2. **椭圆曲线验算挑战**：在本文的曲线 `y^2 ≡ x^3 + 2x + 2 (mod 17)` 上，已知 `G = (5, 1)` 且 `2G = (6, 3)`、`3G = (10, 6)`。请验证 **`19G = O`（无穷远点）** 的一个快速判据：既然 `19` 是阶，那么 `9G` 和 `10G` 的坐标必然满足什么几何/代数关系？已知 `4G = (3, 1)`，请手算 `4G + G = 5G` 验证是否确实等于本文的 `(9, 16)`。

<details>
<summary>参考答案与解题思路</summary>

因 `9G + 10G = 19G = O`，在椭圆曲线群中一点的逆元就是它关于 x 轴的镜像对称点，因此 `9G = (x, y)` 与 `10G = (x, -y mod 17)` 必定**横坐标相同、纵坐标之和为 17（或 0）**。这条判据可以快速检查阶与倍点计算是否自洽。

手算 `5G = 4G + G = (3, 1) + (5, 1)`：

- `y2 - y1 = 1 - 1 = 0`，斜率 `s = 0`（一条水平割线）。
- `x3 = s^2 - x1 - x2 = 0 - 3 - 5 = -8 ≡ 9 (mod 17)`。
- `y3 = s(x1 - x3) - y1 = 0 * (3 - 9) - 1 = -1 ≡ 16 (mod 17)`。

得出 `5G = (9, 16)`，与程序输出 `P_B=(9, 16)` 完全吻合。注意点加时若 `x1 = x2` 且 `y1 + y2 ≡ 0`，结果是无穷远点 `O`（即 `9G + 10G = O` 的情形）；若两点相同则用倍点公式，不能套割线斜率。

</details>

3. **排查案例诊断**：运维同学反馈某 API 的 `curl -w` 输出如下：`dns=0.004s tcp=0.022s tls=0.088s ttfb=0.812s total=0.815s`。请逐段算出每个**净阶段耗时**（以毫秒计），指出当前最值得优先优化的瓶颈在哪里，并顺便分析 `tls` 净耗时偏高的一个可能原因（已知真实单跳 RTT 约 `18 ms`）。

<details>
<summary>参考答案与解题思路</summary>

切记 `curl -w` 打印的都是**从 t=0 开始的累计时间**，务必做相邻相减求净耗时：

- DNS 解析：`4 ms`（命中缓存，正常）。
- TCP 建连：`22 - 4 = 18 ms`（恰等于 1 RTT，链路健康）。
- TLS 握手：`88 - 22 = 66 ms`（超过 3.6 个 RTT。正常 TLS 1.3 完整握手约 1 RTT，即 18~25 ms；66 ms 高度怀疑服务端只支持 **TLS 1.2（2 RTT 全握手）**，或出现 `HelloRetryRequest`、证书链过大拆成多包、OCSP 查询或服务端 CPU 慢）。
- 服务端首字节（TTFB 净处理）：`812 - 88 = 724 ms`（**绝对核心瓶颈，占总耗时约 89%**）。
- 响应体下载：`815 - 812 = 3 ms`（响应体很小，传输无瓶颈）。

**优化优先级**：第一顺位排查后端接口慢查询/下游 RPC/锁等待（干掉 `724 ms`）；第二顺位将网关升级支持 TLS 1.3 + X25519 + 精简证书链、开启 OCSP Stapling（再省下约 45 ms 建连时间）。不要因为 TLS 占比看起来明显就先去换加密套件，TTFB 才是主矛盾。

</details>

4. **为什么有了 TLS 1.3 加密，Wireshark 抓包还是能看到我访问的域名？**

<details>
<summary>参考答案与解题思路</summary>

因为服务端在还没收到客户端 `ClientHello` 时，不知道一台多租户 Nginx / CDN 机器（同一 IP 托管成百上千个域名）到底该出示哪张域名证书。因此 TLS 1.2 和常规 TLS 1.3 都在**明文的 `ClientHello`** 里携带了 **`SNI`（Server Name Indication）**扩展字段（且此前 DNS 查询默认也是明文 UDP 53）。

要彻底堵住这两处域名泄漏，需要配合部署 **DoH / DoT（加密 DNS）** 以及 **ECH（Encrypted Client Hello）**——通过从 DNS HTTPS 记录预先拉取服务端配置公钥，把包含真实 SNI 的内层 `ClientHello` 也彻底加密起来。ECH 的标准化与生态支持仍在演进（以最新 RFC/草案状态为准），上线前要确认客户端、服务端与 DNS 发布链路都支持。

</details>
