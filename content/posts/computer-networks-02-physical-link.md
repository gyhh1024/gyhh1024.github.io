---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-networks
series_order: 2
series_title: 计算机网络
tags: [物理层, CRC校验, 以太网, VLAN]
title: 计算机网络 02 · 物理层与数据链路层：编码、CRC 与以太网
summary: 推导奈奎斯特与香农信道容量极限，剖析曼彻斯特/4B5B 编码波形、CRC 模 2 除法手算、CSMA/CD 退避、以太网交换机学习、ARP 与 802.1Q VLAN。
---

## 本章目标与前置知识

第 1 章把“物理层”和“数据链路层”当作两个黑盒框。本章掀开这两个黑盒的盖子：物理层负责把 `0` 和 `1` 变成真实导线、光纤或空气里的电磁波形，数据链路层则负责在**同一条链路或同一个局域网广播域**内把比特流切分成帧、检测传输误码并仲裁多个设备的抢占发送。读完本章后你应当能够：

- 严格区分**奈奎斯特公式**（带宽受限无噪）与**香农公式**（带宽与信噪比双受限），熟练进行分贝（dB）与线性 SNR 换算。
- 画出同一比特串下的 NRZ、曼彻斯特、差分曼彻斯特编码波形，理解时钟自同步与 4B5B 编码效率的权衡。
- 用 $\mathrm{GF}(2)$ 多项式模 2 除法手工计算任意数据的 **CRC 校验码（FCS）**，理解为什么 CRC-32 是以太网和存储系统的事实标准。
- 推导 CSMA/CD 最小帧长公式 $L_{\min} = 2\tau R$，掌握二进制指数退避过程及现代全双工交换机如何彻底淘汰冲突检测。
- 掌握以太网帧结构、二层交换机 MAC 地址自学习机制、ARP 解析流程与 IEEE 802.1Q VLAN 标签规则。

**前置知识**：第 1 章的传输时延与传播时延概念、二进制异或（XOR）运算与对数运算。

## 物理层信道容量极限：奈奎斯特与香农

无论工程师怎么绞尽脑汁设计调制方案，一条通信线路能传输的比特率都存在不可逾越的物理天花板。这两道天花板分别由哈里·奈奎斯特（1924）和克劳德·香农（1948）给出。

### 奈奎斯特极限（理想无噪信道）

任何物理信道都像一个带通滤波器，只允许频率带宽为 $B$（单位：Hz）的信号无严重衰减地通过。如果每秒改变信号电平/状态（即**码元/符号，Symbol**）的次数（**波特率 Baud Rate**）超过 $2B$，相邻符号的波形就会彼此重叠，产生**码间串扰（ISI）**导致无法分辨。

若每个离散符号有 $V$ 种可区分的状态（例如不同电压等级或相位幅度组合 QAM），则每个符号可携带 $\log_2 V$ 比特信息，因此理想低通信道的最大比特率为：

$$
C_{\text{Nyquist}} = 2B \log_2 V \quad (\text{bps})
$$

**算例**：传统电话模拟线路带宽约 $B = 3000\text{ Hz}$（300 Hz ~ 3300 Hz）。如果只用双电平（$V = 2$），极限速率为 $2 \times 3000 \times 1 = 6000\text{ bps}$；若升级为 8 电平（$V = 8$，每符号 3 bit），则升至 $18{,}000\text{ bps}$。

注意奈奎斯特公式里的诱人陷阱：只要把 $V$ 无限增大，速度不就无限高了吗？现实中答案是否定的——**热噪声**会把相邻两个电平的边界彻底抹糊。

### 香农极限（高斯白噪声信道）

设信号平均功率为 $S$，信道内加性高斯白噪声（AWGN）平均功率为 $N$，则线性**信噪比（Signal-to-Noise Ratio）**为 $\text{SNR} = S / N$。工程上习惯用**分贝（dB）**表示：

$$
\text{SNR}_{\text{dB}} = 10 \log_{10}\!\left(\frac{S}{N}\right) \iff \text{SNR} = 10^{\text{SNR}_{\text{dB}}/10}
$$

香农定理证明，在带宽 $B$ 与噪声功率 $N$ 给定的信道上，无论你采用多复杂的编码和调制，可靠通信（误码率可任意小）的理论极限速率为：

$$
C_{\text{Shannon}} = B \log_2\!\left(1 + \frac{S}{N}\right) \quad (\text{bps})
$$

**算例对比**：
1. **传统电话线**（$B = 3000\text{ Hz}$，典型信噪比 $\text{SNR}_{\text{dB}} = 30\text{ dB} \implies S/N = 10^3 = 1000$）：
   $$
   C = 3000 \times \log_2(1 + 1000) \approx 3000 \times 9.9672 \approx 29{,}902\text{ bps}
   $$
   反过来，若想在这条线路上跑通老式 $56\text{ kbps}$ 拨号猫速率，至少需要 $S/N = 2^{56000/3000} - 1 \approx 4.16 \times 10^5$，即 **$56.19\text{ dB}$** 的极端纯净线路（实际上 56k Modem 靠的是局端到用户侧采用数字脉冲下行避开了模拟量化噪声）。
2. **Wi-Fi 5/6 单个 80 MHz 信道**（$B = 80\text{ MHz}$，优质近距离 $\text{SNR}_{\text{dB}} = 25\text{ dB} \implies S/N \approx 316.23$）：
   $$
   C = 80 \times 10^6 \times \log_2(1 + 316.23) \approx 664.75\text{ Mbps}
   $$
   这解释了为什么 Wi-Fi 6/7 动辄宣称数 Gbps 速率：靠的是不断拉宽频带（80→160→320 MHz）、多天线空间流（MIMO）和更高阶正交幅度调制（1024/4096-QAM）。

> [!TIP]
> 实际工程中，一条信道能达到的极限速率同时受两者约束：$\min(C_{\text{Nyquist}}, C_{\text{Shannon}})$。奈奎斯特告诉你**需要多少种电平状态**才不会突破香农，香农则告诉你**超过多少种电平就被噪声淹没了**。

## 基带编码：时钟同步与编码效率

拿到比特流 `1 0 1 1 0 0 1 0` 后，最朴素的想法是高电平代表 `1`、低电平代表 `0`（不归零编码 **NRZ**）。但 NRZ 在真实物理线路上会立刻遭遇两大灾难：

1. **时钟漂移失步**：如果数据连续出现几百个 `0`（例如传输全零图像块），信号是一条死寂的直线，接收端晶振哪怕只有 $0.1\%$ 的频率误差，也会数错到底来了 99 个还是 100 个 `0`。
2. **直流分量积累**：长串 `1` 或 `0` 使平均电压偏离零点，无法通过变压器耦合（以太网接口普遍带隔离变压器以消除地电位差）。

```svg
<!-- caption: 图 2-1：比特序列 1 0 1 1 0 0 1 0 的 NRZ、曼彻斯特、差分曼彻斯特波形对比与 4B5B 概念 -->
<svg viewBox="0 0 760 288" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="288" rx="10" fill="var(--svg-bg)"/>

  <!-- Bit header grid: x from 140 to 700, 8 bits => 70px per bit -->
  <g stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3">
    <line x1="140" y1="36" x2="140" y2="232"/>
    <line x1="210" y1="36" x2="210" y2="232"/>
    <line x1="280" y1="36" x2="280" y2="232"/>
    <line x1="350" y1="36" x2="350" y2="232"/>
    <line x1="420" y1="36" x2="420" y2="232"/>
    <line x1="490" y1="36" x2="490" y2="232"/>
    <line x1="560" y1="36" x2="560" y2="232"/>
    <line x1="630" y1="36" x2="630" y2="232"/>
    <line x1="700" y1="36" x2="700" y2="232"/>
  </g>

  <!-- Bit labels -->
  <text x="80" y="28" fill="var(--svg-muted)" font-size="12" font-weight="bold" text-anchor="middle">比特序列</text>
  <g fill="var(--svg-ink)" font-size="13" font-weight="bold" font-family="monospace" text-anchor="middle">
    <text x="175" y="28">1</text><text x="245" y="28">0</text>
    <text x="315" y="28">1</text><text x="385" y="28">1</text>
    <text x="455" y="28">0</text><text x="525" y="28">0</text>
    <text x="595" y="28">1</text><text x="665" y="28">0</text>
  </g>

  <!-- Row 1: NRZ (y high=54, low=88) -->
  <text x="72" y="68" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">NRZ 编码</text>
  <text x="72" y="84" fill="var(--svg-muted)" font-size="10" text-anchor="middle">无自同步 / 效率100%</text>
  <path d="M 140 54 L 210 54 L 210 88 L 280 88 L 280 54 L 420 54 L 420 88 L 560 88 L 560 54 L 630 54 L 630 88 L 700 88"
        fill="none" stroke="var(--svg-rose)" stroke-width="2.6" stroke-linejoin="round"/>
  <!-- highlight long run -->
  <rect x="422" y="48" width="136" height="46" rx="4" fill="var(--svg-rose-soft)" opacity="0.35"/>
  <text x="490" y="70" fill="var(--svg-rose)" font-size="10" text-anchor="middle">连0无跳变易失步</text>

  <!-- Row 2: Manchester (IEEE 802.3: 1 = L->H, 0 = H->L; y high=118, low=152) -->
  <text x="72" y="132" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">曼彻斯特</text>
  <text x="72" y="148" fill="var(--svg-muted)" font-size="10" text-anchor="middle">中点跳变 / 效率50%</text>
  <!-- Bits: 1(LH), 0(HL), 1(LH), 1(LH), 0(HL), 0(HL), 1(LH), 0(HL) -->
  <path d="M 140 152 L 175 152 L 175 118 L 210 118 L 245 118 L 245 152 L 280 152 L 315 152 L 315 118 L 350 118 L 350 152 L 385 152 L 385 118 L 420 118 L 455 118 L 455 152 L 490 152 L 490 118 L 525 118 L 525 152 L 560 152 L 595 152 L 595 118 L 630 118 L 665 118 L 665 152 L 700 152"
        fill="none" stroke="var(--svg-accent)" stroke-width="2.6" stroke-linejoin="round"/>
  <!-- small clock transition dots at midpoints -->
  <g fill="var(--svg-accent)">
    <circle cx="175" cy="135" r="3"/><circle cx="245" cy="135" r="3"/>
    <circle cx="315" cy="135" r="3"/><circle cx="385" cy="135" r="3"/>
    <circle cx="455" cy="135" r="3"/><circle cx="525" cy="135" r="3"/>
    <circle cx="595" cy="135" r="3"/><circle cx="665" cy="135" r="3"/>
  </g>
  <text x="728" y="139" fill="var(--svg-accent)" font-size="10" text-anchor="middle">1:↑ 0:↓</text>

  <!-- Row 3: Differential Manchester (0 = transition at start, 1 = no transition at start; always transition at mid) -->
  <!-- Start level = H(182). y high=182, low=216 -->
  <!-- bit1(1): no start, mid H->L. end=L -->
  <!-- bit2(0): start L->H, mid H->L. end=L -->
  <!-- bit3(1): no start, mid L->H. end=H -->
  <!-- bit4(1): no start, mid H->L. end=L -->
  <!-- bit5(0): start L->H, mid H->L. end=L -->
  <!-- bit6(0): start L->H, mid H->L. end=L -->
  <!-- bit7(1): no start, mid L->H. end=H -->
  <!-- bit8(0): start H->L, mid L->H. end=H -->
  <text x="72" y="196" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">差分曼彻斯特</text>
  <text x="72" y="212" fill="var(--svg-muted)" font-size="10" text-anchor="middle">边界判比特 / 抗极性反接</text>
  <path d="M 140 182 L 175 182 L 175 216 L 210 216 L 210 182 L 245 182 L 245 216 L 280 216 L 315 216 L 315 182 L 350 182 L 385 182 L 385 216 L 420 216 L 420 182 L 455 182 L 455 216 L 490 216 L 490 182 L 525 182 L 525 216 L 560 216 L 595 216 L 595 182 L 630 182 L 630 216 L 665 216 L 665 182 L 700 182"
        fill="none" stroke="var(--svg-teal)" stroke-width="2.6" stroke-linejoin="round"/>
  <text x="728" y="203" fill="var(--svg-teal)" font-size="10" text-anchor="middle">0:跳 1:平</text>

  <!-- Bottom note: 4B5B summary -->
  <rect x="28" y="242" width="704" height="36" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="380" y="264" fill="var(--svg-ink)" font-size="11.5" text-anchor="middle">
    <tspan font-weight="bold" fill="var(--svg-green)">4B/5B（100BASE-TX）：</tspan>每 4 bit 查表映射为 5 bit（确保最多连 3 个 0，再配合 NRZI 跳变），编码效率从 50% 跃升至 80%！
  </text>
</svg>
```

如图 2-1 所示，几种经典编码的演进逻辑非常清晰：

- **曼彻斯特编码（Manchester）**：把每个比特周期劈成两半，**正中间必有一次跳变**兼作时钟信号。IEEE 802.3（10BASE-T 以太网）约定低→高为 `1`、高→低为 `0`（教材中也有反向约定，原理等价）。缺点显而易见：每秒要跳变最多 2 次才能传 1 bit，**编码效率仅 50%**，跑 100 Mbps 需要 200 MHz 波特率，成本飙升。
- **差分曼彻斯特编码**：中间跳变纯粹负责同步时钟，比特值由**周期起始边界是否跳变**决定（有跳变为 `0`，无跳变为 `1`）。好处是即使双绞线正负极接反也不影响解码，抗干扰更强（令牌环网采用），但效率仍是 50%。
- **4B/5B + NRZI（100BASE-TX 百兆以太网）**：从 32 个 5 bit 码字里精选出 16 个（满足前导 0 不超过 1 个、尾随 0 不超过 2 个，拼接后最多连 3 个 0）代表 `0000`~`1111`，其余码字还能用作帧定界控制符。再叠加 **NRZI（遇 `1` 翻转、遇 `0` 不变）**，既保证密集跳变维持同步，又把编码效率拉到 **$4/5 = 80\%$**。更高速的 10G/100G 以太网则采用 **64B/66B**（效率高达 **96.97%**）加扰码器（Scrambler）实现近乎无损的自同步。

## 差错检测与 CRC 循环冗余校验推导

数据进入链路层后被打包成帧，物理干扰难免把个别比特翻转。简单的**奇偶校验**只能检出奇数个错误，对成簇出现的连续噪声（突发错，Burst Error）漏检率高达 50%。工业界普遍采用数学上极度优雅的**循环冗余校验（Cyclic Redundancy Check, CRC）**。

### $\mathrm{GF}(2)$ 多项式算术与模 2 除法

CRC 把一串 $k$ 比特的数据 $D = (d_{k-1}, \dots, d_1, d_0)$ 看作二元有限域 $\mathrm{GF}(2)$ 上的多项式：

$$
D(x) = d_{k-1} x^{k-1} + \dots + d_1 x + d_0
$$

在 $\mathrm{GF}(2)$ 里，加法和减法**完全等价于按位异或（XOR）**，没有进位也没有借位！通信双方预先约定一个最高次幂为 $r$ 的**生成多项式** $G(x)$（对应 $r+1$ 比特序列，首尾必为 1）。发送端要做的是寻找一个 $r$ 比特余数 $R(x)$（称为帧校验序列 **FCS**），使拼出来的 $k + r$ 比特码字 $T(x) = D(x) \cdot x^r \oplus R(x)$ 恰好能被 $G(x)$ 整除：

$$
R(x) = \bigl(D(x) \cdot x^r\bigr) \bmod G(x)
$$

接收端收到（可能出错的）码字 $T'(x) = T(x) \oplus E(x)$（其中 $E(x)$ 为错误图样多项式，出错位系数为 1），直接用 $G(x)$ 去除 $T'(x)$：

$$
T'(x) \bmod G(x) = \bigl(T(x) \oplus E(x)\bigr) \bmod G(x) = E(x) \bmod G(x)
$$

因为 $T(x) \bmod G(x) = 0$，**只有当错误图样 $E(x)$ 恰好是 $G(x)$ 的整数倍时才会漏检！**

### 完整手算算例

设原始数据 $D = \mathtt{101101}$（$k = 6$），生成多项式 $G(x) = x^4 + x + 1$，对应 $G = \mathtt{10011}$（$r = 4$）。

1. **补零**：在 $D$ 末尾补 $r = 4$ 个 `0`，得到被除数 $D(x)x^4 = \mathtt{1011010000}$。
2. **模 2 除法**（规则：只要当前窗口最高位为 `1`，就与 $G = \mathtt{10011}$ 按位异或；最高位为 `0` 则跳过右移）：

```text
被除数：  1 0 1 1 0 1 0 0 0 0
位置 0：  1 0 0 1 1            (XOR G)
          ---------
          0 0 1 0 1 1
位置 2：      1 0 0 1 1        (窗口取 10110, XOR G)
              ---------
              0 0 1 0 1 0
位置 4：          1 0 0 1 1    (窗口取 10100, XOR G)
                  ---------
                  0 0 1 1 1 0  (剩余不足 5 位，结束！)
```

从右边读出最后 $r = 4$ 位：**余数 $\text{FCS} = \mathtt{1110}$**。因此最终发送的 10 比特码字为：

$$
T = \mathtt{101101\,1110}
$$

3. **接收端验证**：
   - 无差错收到 `1011011110`：除以 `10011` 余数必为 `0000`，判定通过。
   - 若第 3 位（从 0 计）发生翻转，收到 `1010011110`：除以 `10011` 得到非零余数 `1100`，立即丢弃该帧！

### 为什么 CRC-32 如此强大？

从 $E(x) \bmod G(x) \ne 0$ 可直接证明选对 $G(x)$ 带来的数学担保：

- **所有单比特错**：$E(x) = x^i$。只要 $G(x)$ 至少有两项（含常数项 $1$），就不可能整除 $x^i$，检出率 **100%**。
- **所有双比特错**：$E(x) = x^i(x^j + 1)$。只要 $G(x)$ 不整除任意 $x^j + 1$（对于小于周期上限的距离 $j$），检出率 **100%**。
- **所有奇数个错**：只要 $G(x)$ 含有因子 $(x + 1)$（即系数和为偶数，含偶数个 1），则 $G(1) = 0$，而奇数个错必满足 $E(1) = 1$，故绝不可能整除！
- **所有长度 $\le r$ 的突发错**：$E(x) = x^i \cdot B(x)$ 其中 $\deg B < r = \deg G$，非零低次多项式不可能被高次 $G(x)$ 整除，检出率 **100%**！

IEEE 802.3 以太网采用的 **CRC-32** 生成多项式为 `0x04C11DB7`（反转反射多项式 `0xEDB88320`），高达 $r = 32$ 位，能 100% 检出 $\le 32$ 位的任何突发错，对更长的随机突发错漏检概率也仅有 $2^{-32} \approx 2.3 \times 10^{-10}$。需要注意，**CRC 只能防随机物理噪声，不能防恶意篡改**——攻击者修改报文后完全可以重算合法 CRC，安全完整性必须靠第 8 章的 HMAC/AEAD。

## CSMA/CD、二进制指数退避与最小帧长

早期以太网所有主机共享一根同轴电缆或集线器（Hub），处于**半双工**模式：两台主机同时发信号就会电平叠加发生**碰撞（Collision）**。为此 IEEE 802.3 设计了 **CSMA/CD（载波监听多路访问/冲突检测）**：先听后发、边发边听、冲突停发、随机退避重发。

### 为什么以太网最小帧长必须是 64 字节？

考虑最坏情况：A 和 B 位于共享总线最远两端，单向最大传播时延为 $\tau$。A 在 $t = 0$ 开始发送帧，信号在 $t = \tau - \epsilon$ 快抵达 B 时，B 仍听不到载波并开始发帧，**碰撞发生**！而碰撞波形传回 A 还要再花接近 $\tau$ 的时间，即 A 最晚要在 $t = 2\tau$（称为**争用期 / 冲突窗口**）才能检测到这次碰撞。

**致命约束**：如果 A 在 $t = 2\tau$ 之前就发完整个短帧并认为“发送成功”了，它就不会重传该帧，数据将静默丢失！因此必须满足帧传输时延 $L_{\min} / R \ge 2\tau$，即：

$$
L_{\min} = 2\tau \cdot R
$$

在经典 10 Mbps 以太网中，标准规定争用期 $2\tau = 51.2\,\mu\text{s}$（称为 1 个时隙 Slot Time），代入得：

$$
L_{\min} = 10 \times 10^6\text{ bps} \times 51.2 \times 10^{-6}\text{ s} = 512\text{ bit} = 64\text{ B}
$$

这就是前面第 1 章提到的“为什么 1 字节载荷也必须填充成 64 字节帧”的历史真相！到了 100 Mbps 快速以太网，为了不把 64 B 涨到 640 B，只能把最大电缆跨距缩小约 10 倍；到了千兆半双工则引入了载波扩展（最小帧拉到 512 B）；而**现代以太网早已全面转向交换机全双工点对点链路**，收发双通道彻底物理隔离，CSMA/CD 已退出历史舞台，但为了向下兼容，`64 B` 最小帧长保留至今。

### 截断二进制指数退避算法

发生第 $n$ 次连续碰撞后，站点按如下规则退避等待：

1. 确定指数上界 $k = \min(n, 10)$。
2. 从整数集合 $\{0, 1, 2, \dots, 2^k - 1\}$ 中均匀随机抽取一个整数 $r$。
3. 等待 $r \times 2\tau$（在 10 Mbps 下即 $r \times 51.2\,\mu\text{s}$）后再次监听发送。
4. 若连续碰撞达 **16 次**，放弃该帧并向上层报错。

退避集合随着拥塞加剧指数膨胀，既避免了多站同步重撞，又把最坏等待时间封顶在 $k=10$（1023 个时隙）。

## 以太网帧、MAC 学习交换机、ARP 与 VLAN

```svg
<!-- caption: 图 2-2：以太网帧格式（含 802.1Q VLAN 标签插入位置）与二层交换机 MAC 地址表自学习转发 -->
<svg viewBox="0 0 760 315" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr2b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr2r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <rect x="0" y="0" width="760" height="315" rx="10" fill="var(--svg-bg)"/>

  <!-- Part 1: Ethernet Frame -->
  <text x="24" y="26" fill="var(--svg-ink)" font-size="13" font-weight="bold">IEEE 802.3 以太网帧结构（含可选 802.1Q VLAN 标签）</text>

  <g font-size="11" text-anchor="middle">
    <!-- Preamble 7+1 -->
    <rect x="24" y="42" width="76" height="44" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="62" y="61" fill="var(--svg-muted)" font-weight="bold">前导码+SFD</text>
    <text x="62" y="77" fill="var(--svg-muted)">7B + 1B</text>

    <!-- Dst MAC -->
    <rect x="102" y="42" width="90" height="44" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="147" y="61" fill="var(--svg-accent)" font-weight="bold">目的 MAC</text>
    <text x="147" y="77" fill="var(--svg-ink)">6 B</text>

    <!-- Src MAC -->
    <rect x="194" y="42" width="90" height="44" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="239" y="61" fill="var(--svg-accent)" font-weight="bold">源 MAC</text>
    <text x="239" y="77" fill="var(--svg-ink)">6 B</text>

    <!-- 802.1Q Tag -->
    <rect x="286" y="42" width="98" height="44" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5" stroke-dasharray="4 2"/>
    <text x="335" y="61" fill="var(--svg-amber)" font-weight="bold">802.1Q 标签</text>
    <text x="335" y="77" fill="var(--svg-ink)">4 B (可选)</text>

    <!-- EtherType -->
    <rect x="386" y="42" width="72" height="44" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="422" y="61" fill="var(--svg-teal)" font-weight="bold">类型</text>
    <text x="422" y="77" fill="var(--svg-ink)">2 B</text>

    <!-- Payload -->
    <rect x="460" y="42" width="210" height="44" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="565" y="61" fill="var(--svg-green)" font-weight="bold">上层数据载荷 (IP/ARP)</text>
    <text x="565" y="77" fill="var(--svg-ink)">46 ~ 1500 B</text>

    <!-- FCS -->
    <rect x="672" y="42" width="64" height="44" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="704" y="61" fill="var(--svg-rose)" font-weight="bold">FCS(CRC)</text>
    <text x="704" y="77" fill="var(--svg-ink)">4 B</text>
  </g>

  <!-- Zoom in on 802.1Q tag -->
  <line x1="286" y1="86" x2="180" y2="108" stroke="var(--svg-amber)" stroke-dasharray="3 2"/>
  <line x1="384" y1="86" x2="510" y2="108" stroke="var(--svg-amber)" stroke-dasharray="3 2"/>
  <g font-size="10.5" text-anchor="middle">
    <rect x="180" y="108" width="110" height="32" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="235" y="128" fill="var(--svg-ink)">TPID: 0x8100 (16b)</text>
    <rect x="290" y="108" width="66" height="32" rx="3" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
    <text x="323" y="128" fill="var(--svg-ink)">PCP (3b)</text>
    <rect x="356" y="108" width="44" height="32" rx="3" fill="var(--svg-surface)" stroke="var(--svg-amber)"/>
    <text x="378" y="128" fill="var(--svg-ink)">DEI(1b)</text>
    <rect x="400" y="108" width="110" height="32" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="455" y="128" fill="var(--svg-ink)" font-weight="bold">VLAN ID (12b)</text>
  </g>
  <text x="524" y="128" fill="var(--svg-muted)" font-size="10.5">可用范围 1~4094（0/4095 保留）</text>

  <!-- Divider -->
  <line x1="24" y1="158" x2="736" y2="158" stroke="var(--svg-border)" stroke-dasharray="4 4"/>

  <!-- Part 2: Switch MAC Learning -->
  <text x="24" y="182" fill="var(--svg-ink)" font-size="13" font-weight="bold">二层交换机自学习过程（主机 A 首次发帧给主机 C）</text>

  <!-- Host A -->
  <rect x="34" y="218" width="104" height="46" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="86" y="238" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">主机 A</text>
  <text x="86" y="254" fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">MAC: AA:..:01</text>

  <!-- Switch -->
  <rect x="248" y="198" width="224" height="96" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="360" y="218" fill="var(--svg-accent)" font-size="12" font-weight="bold" text-anchor="middle">L2 交换机 CAM 转发表</text>
  <rect x="266" y="226" width="188" height="22" rx="2" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="360" y="241" fill="var(--svg-muted)" font-size="10.5" font-family="monospace" text-anchor="middle">MAC         | Port | TTL</text>
  <rect x="266" y="248" width="188" height="22" rx="2" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="360" y="263" fill="var(--svg-ink)" font-size="10.5" font-family="monospace" text-anchor="middle">AA:..:01    |  P1  | 300s</text>
  <text x="360" y="285" fill="var(--svg-amber)" font-size="10" text-anchor="middle">① 学源地址入表 → ② 查无 C 则洪泛</text>

  <!-- Host B -->
  <rect x="610" y="186" width="114" height="44" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="667" y="205" fill="var(--svg-ink)" font-size="12" font-weight="bold" text-anchor="middle">主机 B (P2)</text>
  <text x="667" y="221" fill="var(--svg-muted)" font-size="10" font-family="monospace" text-anchor="middle">非目的 → 丢弃</text>

  <!-- Host C -->
  <rect x="610" y="248" width="114" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="667" y="267" fill="var(--svg-teal)" font-size="12" font-weight="bold" text-anchor="middle">主机 C (P3)</text>
  <text x="667" y="283" fill="var(--svg-ink)" font-size="10" font-family="monospace" text-anchor="middle">MAC: CC:..:03</text>

  <!-- Arrows -->
  <line x1="138" y1="241" x2="244" y2="241" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#arr2b)"/>
  <text x="192" y="233" fill="var(--svg-teal)" font-size="10.5" text-anchor="middle">P1 入帧 (A→C)</text>

  <line x1="472" y1="226" x2="606" y2="208" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5 3" marker-end="url(#arr2r)"/>
  <line x1="472" y1="258" x2="606" y2="270" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5 3" marker-end="url(#arr2r)"/>
  <text x="538" y="205" fill="var(--svg-amber)" font-size="10" text-anchor="middle">洪泛 (Flood)</text>
  <text x="538" y="280" fill="var(--svg-amber)" font-size="10" text-anchor="middle">洪泛 (Flood)</text>
</svg>
```

### 以太网帧与常见 EtherType

物理层的前导码（7 B 交替 `10101010` 同步时钟）+ SFD（1 B `10101011`）之后才是真正的 L2 帧，常规不含 VLAN 标签时总长 **64 ~ 1518 B**（不含前导码），若插入 4 B 的 802.1Q 标签则为 **64 ~ 1522 B**。EtherType 字段标识上层载荷协议：

- `0x0800`：IPv4 数据包
- `0x0806`：ARP 报文
- `0x86DD`：IPv6 数据包
- `0x8100`：IEEE 802.1Q VLAN 标签（紧随其后才是真正的内层 EtherType）

### 二层交换机自学习与转发表（CAM）

交换机不需要手工配置路由，插上线就靠三条极简规则即插即用（图 2-2 下半）：

1. **学习（Learn）**：从端口 `in_port` 收到任何帧时，把 `(帧的源 MAC, in_port, 当前时间戳)` 写入内存中的 MAC 地址表（硬件通常用内容可寻址存储器 CAM 实现，并附带约 300 s 老化 TTL 防止终端搬迁后表项过期）。
2. **查表转发 / 过滤（Forward / Filter）**：查目的 MAC 是否在表中。若命中且对应端口 `out_port == in_port`，说明收发双方在同一冲突域内，直接**过滤丢弃**；若 `out_port != in_port`，精确**单播转发**到 `out_port`。
3. **洪泛（Flood）**：若目的 MAC 是广播地址 `FF:FF:FF:FF:FF:FF` 或在表中未命中（未知单播），向**除 `in_port` 外的所有同 VLAN 端口**复制发送。

> [!WARNING]
> **二层没有 TTL 字段！** 如果两台交换机之间误接成物理环路，哪怕只有一个 ARP 广播帧也会在环路里无限复制洪泛，数秒内打满全部端口并拖垮交换机 CPU——这就是**广播风暴（Broadcast Storm）**。工程中必须启用 **STP/RSTP（生成树协议）**在逻辑上阻塞冗余链路破环。

### ARP 地址解析协议

主机 A 知道目标 IP（同一网段内主机 C 的 IP，或跨网段时默认网关的 IP），但封装以太网帧必须填目的 MAC。**ARP（Address Resolution Protocol）**充当 L3 到 L2 的“翻译官”：

1. 先查本机 ARP 缓存表（Linux 用 `ip neigh show` 查看），命中则直接封装。
2. 未命中则发出 **ARP Request**：目的 MAC 填全 `1`（`FF:FF:FF:FF:FF:FF`）全广播域洪泛，载荷写明“谁是 `192.168.1.3`？请告诉 `192.168.1.1`（我的 MAC 是 `AA:..:01`）”。
3. 局域网所有主机都会收到并拆开检查，只有 `192.168.1.3` 用 **ARP Reply（单播）**回应自己的 MAC，同时顺手把 A 的 IP-MAC 映射更新进自己的缓存。

还有一种实用变体叫**免费 ARP（Gratuitous ARP）**：主机主动发出“谁是**我自己的 IP**”的广播。作用有二：开机时检测局域网内是否有 **IP 地址冲突**；双机热备（Keepalived/VRRP）主备切换时，新主节点发送免费 ARP 强制刷新交换机端口学习表与上游网关缓存，实现毫秒级漂移。

### VLAN（IEEE 802.1Q）隔离广播域

一台 48 口交换机默认属于同一个广播域，ARP 广播与恶意抓包/ARP 欺骗会波及所有人。**VLAN（虚拟局域网）**通过图 2-2 中那个 4 字节 802.1Q 标签（核心是 12 位 `VLAN ID`，可用 `1~4094`）把一台物理交换机在逻辑上切成多个互不相通的二层广播域。交换机端口分为两类：

- **Access 口（接终端 PC/服务器）**：只归属一个 VLAN。入方向收到无标签（Untagged）帧时贴上本口默认 PVID；出方向发给终端前**剥掉标签**（普通网卡无需理解 802.1Q）。
- **Trunk 口（交换机互联或接路由器子接口）**：允许多个 VLAN 的带标签（Tagged）帧同时通行（仅 Native VLAN 例外可不打标），使跨交换机的财务部、研发部各自隔离又共享物理主干线。

## 可运行代码：CRC 模 2 除法、标准 CRC-32 与交换机模拟

下面的 Python 脚本包含三部分：展示逐步 XOR 细节的通用 CRC 模 2 除法、对标 IEEE 802.3 标准测试向量 `"123456789" -> 0xCBF43926` 的查表级 CRC-32 计算，以及二层交换机 MAC 自学习模拟：

```python
import binascii


def crc_mod2_verbose(data_bits: str, poly_bits: str) -> tuple[str, list[str]]:
    """逐位演示 GF(2) 模 2 除法，返回 FCS 余数与计算步骤日志。"""
    r = len(poly_bits) - 1
    buf = [int(c) for c in data_bits + "0" * r]
    poly = [int(c) for c in poly_bits]
    logs = []
    for i in range(len(data_bits)):
        if buf[i] == 1:
            before = "".join(str(x) for x in buf[i : i + r + 1])
            for j in range(r + 1):
                buf[i + j] ^= poly[j]
            after = "".join(str(x) for x in buf[i : i + r + 1])
            logs.append(f"  pos={i}: {before} XOR {poly_bits} -> {after}")
    return "".join(str(x) for x in buf[len(data_bits) :]), logs


def crc_check(codeword: str, poly_bits: str) -> str:
    """接收端验算：余数全 0 表示无检出差错。"""
    buf = [int(c) for c in codeword]
    poly = [int(c) for c in poly_bits]
    for i in range(len(codeword) - len(poly) + 1):
        if buf[i] == 1:
            for j in range(len(poly)):
                buf[i + j] ^= poly[j]
    return "".join(str(x) for x in buf[len(codeword) - len(poly) + 1 :])


def crc32_ieee(payload: bytes) -> int:
    """手写 IEEE 802.3 标准 CRC-32（反射多项式 0xEDB88320，初值/终值异或 0xFFFFFFFF）。"""
    crc = 0xFFFFFFFF
    for byte in payload:
        crc ^= byte
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xEDB88320
            else:
                crc >>= 1
    return crc ^ 0xFFFFFFFF


class L2Switch:
    """简化二层交换机：演示学习、过滤、单播转发与洪泛。"""

    def __init__(self, ports: list[str]):
        self.ports = ports
        self.mac_table: dict[str, str] = {}

    def receive(self, in_port: str, src_mac: str, dst_mac: str) -> str:
        # 1. 无条件学习源 MAC
        self.mac_table[src_mac] = in_port
        # 2. 决定转发行为
        if dst_mac == "FF:FF:FF:FF:FF:FF" or dst_mac not in self.mac_table:
            targets = [p for p in self.ports if p != in_port]
            action = f"FLOOD -> {targets}"
        elif self.mac_table[dst_mac] == in_port:
            action = "FILTER (同端口丢弃)"
        else:
            action = f"FORWARD -> [{self.mac_table[dst_mac]}]"
        return f"入站 {in_port} ({src_mac} -> {dst_mac}) | {action}"


if __name__ == "__main__":
    print("=== 1. CRC 模 2 除法手算验证 ===")
    data, poly = "101101", "10011"
    fcs, steps = crc_mod2_verbose(data, poly)
    for line in steps:
        print(line)
    cw = data + fcs
    print(f"FCS = {fcs}, 发送码字 = {cw}")
    print(f"无错验算余数: {crc_check(cw, poly)}")
    corrupted = cw[:3] + ("1" if cw[3] == "0" else "0") + cw[4:]
    print(f"翻转第 3 位 ({corrupted}) 验算余数: {crc_check(corrupted, poly)}")

    print("\n=== 2. 标准 CRC-32 验证 ===")
    sample = b"123456789"
    mine = crc32_ieee(sample)
    stdlib = binascii.crc32(sample) & 0xFFFFFFFF
    print(f"手写 CRC-32: 0x{mine:08X} | 标准库: 0x{stdlib:08X} | 一致={mine == stdlib}")

    print("\n=== 3. 二层交换机 MAC 自学习模拟 ===")
    sw = L2Switch(["P1", "P2", "P3"])
    print(sw.receive("P1", "AA:01", "CC:03"))
    print(sw.receive("P3", "CC:03", "AA:01"))
    print(sw.receive("P1", "AA:01", "CC:03"))
    print(sw.receive("P1", "AA:01", "AA:01"))
    print("当前 MAC 表:", sw.mac_table)
```

预期输出：

```text
=== 1. CRC 模 2 除法手算验证 ===
  pos=0: 10110 XOR 10011 -> 00101
  pos=2: 10110 XOR 10011 -> 00101
  pos=4: 10100 XOR 10011 -> 00111
FCS = 1110, 发送码字 = 1011011110
无错验算余数: 0000
翻转第 3 位 (1010011110) 验算余数: 1100

=== 2. 标准 CRC-32 验证 ===
手写 CRC-32: 0xCBF43926 | 标准库: 0xCBF43926 | 一致=True

=== 3. 二层交换机 MAC 自学习模拟 ===
入站 P1 (AA:01 -> CC:03) | FLOOD -> ['P2', 'P3']
入站 P3 (CC:03 -> AA:01) | FORWARD -> [P1]
入站 P1 (AA:01 -> CC:03) | FORWARD -> [P3]
入站 P1 (AA:01 -> AA:01) | FILTER (同端口丢弃)
当前 MAC 表: {'AA:01': 'P1', 'CC:03': 'P3'}
```

## 常见坑与失效场景

| 症状或误区 | 根本原因 | 排查与修复方向 |
| --- | --- | --- |
| 抓包发现以太网 MTU=1500 时总出现 1522 B 超长帧丢弃 | 中间老旧交换机或虚拟网卡（VXLAN/802.1Q 叠加）未放行 4 B VLAN 头或隧道外层开销 | 检查端口 MTU（QinQ/802.1Q 需支持 1522~1526 B，VXLAN 通常需 1550+ B） |
| 两台接在交换机上的主机网线指示灯正常，但 Ping 全丢且抓包见大量重复广播 | 双线误接成二层环路且未开 STP，广播风暴占满端口 | 拔除冗余连线验证；生产交换机全端口强制开启 RSTP/BPDU Guard |
| 启用了双机热备 VIP 漂移，但业务仍断流 1~3 分钟 | 备用机接管 VIP 后未发送免费 ARP（Gratuitous ARP），上游交换机/路由器仍缓存旧 MAC | 配置 Keepalived/VRRP 发送免费 ARP，排查网关是否禁用学习或存在静态绑定 |
| 换算香农公式时算出离谱的几百 Gbps | 把 $\text{SNR}_{\text{dB}} = 30\text{ dB}$ 直接代进 $\log_2(1 + 30)$ 而不是先转换为线性比值 $10^{30/10} = 1000$ | 牢记分贝是对数量纲，永远先用 $10^{\text{dB}/10}$ 还原为功率比值 $S/N$ |

## 本章小结

- **物理层极限**：奈奎斯特上限 $2B\log_2 V$ 限制符号变化率（无噪），香农上限 $B\log_2(1+S/N)$ 限制噪声下的信息容量；编码方案（曼彻斯特 → 4B5B → 64B66B）的核心目标是在**时钟自同步**与**编码效率**间取舍。
- **链路层可靠性**：CRC 通过 $\mathrm{GF}(2)$ 多项式整除关系高效地拦截突发差错；但它只防偶然误码，不提供安全认证，也不负责重传恢复（可靠重传交由传输层或 Wi-Fi 局部 ARQ）。
- **局域网基石**：CSMA/CD 用最小帧长 $2\tau R = 64\text{ B}$ 和指数退避解决半双工争抢；交换机靠源 MAC 自学习消除广播泛滥，ARP 打通 IP→MAC，802.1Q VLAN 则在一台交换机上逻辑隔离广播域。

接下来第 3 章，我们正式跨出单一局域网，迈入决定互联网规模扩张能力的**网络层**：IPv4/IPv6 首部位域、反码校验和、分片偏移、CIDR 最长前缀匹配、VLSM 子网划分与 NAT 穿透。

## 动手练习与思考题

1. **香农与奈奎斯特联合求解**：某无线通道可用带宽 $B = 20\text{ MHz}$，测得信噪比为 $20\text{ dB}$。求：(a) 该信道香农理论极限速率；(b) 若想用满足奈奎斯特条件的最小电平数 $V$（取 2 的整数次幂）逼近但不超过该速率，最多应选取多大的 $V$？

<details>
<summary>参考答案与解题思路</summary>

(a) 先把 $20\text{ dB}$ 换算为线性比值：$\text{SNR} = 10^{20/10} = 100$。代入香农公式：

$$
C = 20 \times 10^6 \times \log_2(1 + 100) \approx 20 \times 10^6 \times 6.6582 \approx \mathbf{133.16\text{ Mbps}}
$$

(b) 要求 $2B \log_2 V \le C$，即 $40\log_2 V \le 133.16 \implies \log_2 V \le 3.329$，所以 $V \le 2^{3.329} \approx 10.05$。取 2 的整数次幂，最大可选 **$V = 8$**（每符号 3 bit，实际速率 $120\text{ Mbps}$；若强取 $V = 16$ 达到 $160\text{ Mbps}$ 将突破香农极限而无法可靠解码）。

</details>

2. **CRC 生成多项式手算**：已知待发数据 $D = \mathtt{1101011}$，生成多项式 $G(x) = x^3 + x + 1$（即 `1011`）。请手算 FCS 校验码并写出最终发送的比特串；再判断如果收到的数据是错位反转了**全部**比特位（偶数个 1？注意位数是 10 位）是否必然被检出？

<details>
<summary>参考答案与解题思路</summary>

数据后补 3 个 `0` 得 `1101011000`，逐位执行模 2 除法：

- `pos=0`: `1101 XOR 1011 = 0110`（落下一位 `0` → `1100`）
- `pos=1`: `1100 XOR 1011 = 0111`（落下一位 `1` → `1111`）
- `pos=2`: `1111 XOR 1011 = 0100`（落下一位 `1` → `1001`）
- `pos=3`: `1001 XOR 1011 = 0010`（跳过首位 `0`，连续落下 `00` → `1000`）
- `pos=5`: `1000 XOR 1011 = 0011`（落下一位 `0` → `110`，不足 4 位结束）

所以 $\text{FCS} = \mathtt{110}$，发送码字为 **`1101011110`**。

检验全翻转：码字 `1101011110` 全比特翻转相当于叠加错误图样 $E = \mathtt{1111111111}$。由于接收端余数仅取决于 $E(x) \bmod G(x)$，用 `1011` 去除 `1111111111` 得非零余数 **`111`**（`pos=0: 1111^1011=0100`, `pos=1: 1001^1011=0010`, `pos=3: 1011^1011=0000`，末尾留 `111`），因此**本次 10 位全翻转一定被检出**！不过由于 $G(x) = x^3 + x + 1$ 不含因子 $(x+1)$，它不具备“100% 检出所有奇数个错”的通性；若某 7 位帧发生全翻转 $E = \mathtt{1111111} = (x^7+1)/(x+1)$，反而会被漏检。

</details>

3. **CSMA/CD 速率升级悖论**：某工程师把 10 Mbps 共享同轴电缆网络（总线长 $2.5\text{ km}$，传播速度 $2\times 10^8\text{ m/s}$）直接替换网卡为 100 Mbps，不改变线缆长度和最小帧长 $64\text{ B}$。请说明会发生什么故障，并计算为了维持原有线缆长度，最小帧长必须改为多少字节？

<details>
<summary>参考答案与解题思路</summary>

先算最坏往返争用期：

$$
2\tau = \frac{2 \times 2500\text{ m}}{2 \times 10^8\text{ m/s}} = 25\,\mu\text{s}
$$

在 $100\text{ Mbps}$ 下发送 64 B（512 bit）帧只需 $5.12\,\mu\text{s}$，远小于 $25\,\mu\text{s}$！主机发完小帧即释放检测，根本察觉不到远端已经发生的碰撞，导致大量**晚碰撞（Late Collision）**和静默丢帧。

若要保持 $2.5\text{ km}$ 总线长度不变，最小帧长至少应为：

$$
L_{\min} = 100\times 10^6 \times 25\times 10^{-6} = 2500\text{ bit} = \mathbf{312.5\text{ B}} \implies \text{向上取整 } 313\text{ B}
$$

这正是百兆以太网标准最终将半双工网段直径砍至约 205 米（双绞线 100 米）以保住 64 B 最小帧长的原因。

</details>

4. **VLAN Trunk 帧流转追踪**：主机 A（连接交换机 SW1 的 Access 口 P1，VLAN 10）发送一个 Ping 包给同处 VLAN 10 但连在 SW2 的主机 B（Access 口 P2），SW1 与 SW2 通过 Trunk 口互联。请说明帧在“A→SW1”、“SW1→SW2”、“SW2→B”三段线路上是否携带 802.1Q 标签，以及为什么同一台 SW1 上如果把主机 C 误划入 VLAN 20，即便 A 和 C 配了同网段 IP 也绝对 Ping 不通？

<details>
<summary>参考答案与解题思路</summary>

- **A → SW1**：**无标签（Untagged）**。主机 A 发出的就是标准 14 B 头以太网帧。
- **SW1 → SW2**：**带标签（Tagged）**。SW1 收到帧后依据 P1 的 PVID 打上 `VLAN ID = 10` 的 4 B 802.1Q 标签，再从 Trunk 口发出。
- **SW2 → B**：**无标签（Untagged）**。SW2 收到后核验 P2 允许 VLAN 10 且为 Access 口，在发往主机 B 前剥离 4 B 标签还原为普通帧。

A 与 C Ping 不通的根本原因：A 发出 ARP Request 广播帧寻找 C 的 MAC 时，SW1 严格限制该广播只在 **VLAN 10** 内洪泛，不会转发到 VLAN 20 端口。因此 A 连 C 的 MAC 地址都学不到，数据包根本无法发出——如果真的需要 VLAN 10 与 VLAN 20 互通，必须经由三层设备（路由器单臂路由或三层交换机 SVI 接口）转发。

</details>
