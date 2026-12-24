---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 6
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 06 · I2C 与 SPI 总线时序解剖
summary: 从 I2C 扫不到设备、SPI 读回全 FF、屏幕花屏等现场问题出发，讲清开漏总线与上拉、位时序、SPI 四种模式，给出三款常用器件的可运行驱动，附排错步骤与面试速查，帮读者少走弯路。
---

## 本章目标与前置知识

UART 是点对点的电话线，I2C 与 SPI 则是板上的两条公共通道：一条用两根线挂一串低速传感器，另一条用四根线喂饱屏幕和 Flash。它们看似只是“时钟加数据”，真正让人栽跟头的却是物理层与时序：上拉选大了，400 kHz 下第一个 ACK 就丢；CPOL/CPHA 配反，Flash ID 永远是 `0xFF`；DC 与 CS 接反，屏幕只亮白背光。本章把波形拆开，再用 MPU6050、W25Q64 与 ILI9341 把两条总线跑通。

阅读并完成本章练习后，你应当能够：

- 能用逻辑分析仪或示波器核对 I2C 的 START/STOP、7 位地址读写位、ACK/NACK 与重复起始，遇到全 NACK 先查上拉、供电、地址与接线。
- 能按总线电容与速率选上拉，解释 400 kHz 下 4.7 kΩ 为何可能不够、多个模块上拉并联会出什么问题。
- 能手写软件 I2C 或使用硬件 I2C 驱动 MPU6050，完成 WHO_AM_I 校验、14 字节突发读取、量程换算与零偏校准。
- 能配 SPI 模式 0/3、用哑元换回数据，驱动 W25Q64 完成读 ID/擦除/页编程/回读，驱动 ILI9341 完成最小初始化与区域刷新。
- 面对“读回全 FF”“数据移一位”“白屏/花屏”“Flash 写后仍是 FF”，能按接线 → 模式 → 时序 → 命令 → 数据的顺序定位。
- 面试被问 I2C/SPI 时序、上拉计算、ACK/NACK、四种模式、Flash 擦写约束与总线选型时，能结合代码与波形回答。

**前置知识**：第 2 章的 GPIO 模式与开漏输出；第 3 章的定时器与中断优先级；第 4 章的 DMA；第 5 章的 UART 与协议调试思路；C 语言的位运算、指针与结构体；了解逻辑分析仪的基本用法。示例以 STM32F103C8（F1，72 MHz）为主：I2C1 挂 APB1（36 MHz），SPI1 挂 APB2（72 MHz）；F4 对应 I2C1 在 APB1（42 MHz）、SPI1 在 APB2（84 MHz），引脚复用与 F1 不同，文中会单独标注。

## 程序员视角：这章用在哪

I2C 和 SPI 是板级外设的两条主干道：I2C 用两根线挂一堆低速器件（MPU6050/BMP280/AHT20、SSD1306 OLED、AT24C02 EEPROM、DS3231 RTC、BH1750 光照），SPI 用四根线喂高速器件（W25Q64 Flash、ILI9341/ST7789 屏、SD 卡、高速 ADC、W5500 网卡）。做硬件 bring-up、传感器驱动、屏幕显示、固件存储与 Bootloader 升级，都绕不开这两条总线。

真实工作里最常见的是三类现场：新板子第一次上电“I2C 扫描不到任何地址”；屏幕“白屏/花屏/偏色”；Flash“读得到 ID 却写不进去”。这些问题的排查顺序高度固定：先量供电与空闲电平，再看波形上的 ACK 和 CS 时序，然后核对模式/地址/命令，最后才怀疑芯片。工具上常用逻辑分析仪（Saleae、PulseView、DSLogic）、示波器；Linux 单板机上有 `i2c-tools`（`i2cdetect`/`i2cdump`/`i2cget`），MCU 侧用 `stm32f10x.h` 寄存器、HAL/LL 或成熟驱动。

开源对照可以看 Linux 内核的 `i2c-tools` 与 IIO 驱动、Zephyr 的 sensor 驱动、Adafruit/SparkFun 的 MPU6050 与 SSD1306 库、`libopencm3` 的 I2C/SPI 例程。面试里常问“I2C 为什么开漏”“上拉怎么选”“重复起始干什么”“SPI 四种模式”“读数据为什么写哑元”“Flash 为什么先擦后写”“I2C 和 SPI 怎么选”。第一次读可先跳过多主机仲裁、时钟拉伸细节和 F4 引脚复用，把“波形规则、ACK、模式、CS 时序、擦写约束”抓住；先让 ID 读对，再谈业务。

- **真实场景**：传感器驱动、OLED/TFT 显示、SPI NOR Flash 存固件与配置、EEPROM/RTC、SD 卡、板级 bring-up。
- **常用栈**：STM32F1/F4 寄存器或 HAL/LL、逻辑分析仪、示波器、`i2c-tools`、`pyserial` 日志、OpenOCD。
- **开源对照**：Linux `i2c-tools`/IIO、Zephyr sensor 驱动、Adafruit/SparkFun 库、`libopencm3`。
- **面试关联**：开漏与上拉、START/STOP/Sr、ACK/NACK、SPI 模式、哑元、Flash 擦写、总线选型。
- **可以先跳过**：多主机仲裁、时钟拉伸、Fm+ 1 MHz、ILI9341 gamma/电源初始化、F4 引脚复用；先跑通 ID 与单字节读写。

## I2C 物理层：开漏、上拉与仲裁

### 开漏、上拉与“线与”

I2C 只有两根线：SCL（时钟）和 SDA（数据）。每根线都由开漏（open-drain）输出级驱动：器件只能把线拉低，不能主动输出高电平；高电平靠总线上的上拉电阻把线拉回电源。于是总线呈现“线与”逻辑：只要有一个器件拉低，线就是低；所有器件都释放，线才被上拉拉高。这样既避免多个器件同时推高、拉低造成短路电流，又允许任一器件拉低 SCL 做时钟拉伸（clock stretching），还让主机在发送“1”时能读回真实电平，判断仲裁是否失败。

开漏的代价是上升沿由 RC 充电决定，速度受上拉电阻与总线电容限制：上升时间近似为 $t_r \approx 0.8473\,R_p\,C_b$（总线电容、上拉电阻越大，上升越慢）。I2C 规范给出上限：标准模式（100 kHz）不超过 1000 ns，快速模式（400 kHz）不超过 300 ns，快速增强模式（1 MHz）约 120 ns；标准/快速模式下总线电容不超过 400 pF。

代入常见数字：总线电容 200 pF 时，4.7 kΩ 上拉对应约 796 ns，100 kHz 能过、400 kHz 过不了；降到 1.5 kΩ 约 254 ns，满足快速模式，灌电流约 1.9 mA，仍在 3 mA 以内。上拉也不能无限小：低电平时器件必须把 SDA 拉到 0.4 V 以下，按 3 mA 灌电流反推，下限约 1 kΩ 量级。完整的代入与下限推导放在下面的折叠块里。

<details>
<summary>数学推导（可选看）：RC 上升时间、上拉下限与灌电流的核算</summary>

**1. 上升时间公式**

开漏总线释放后，上拉电阻对总线电容充电，上升时间近似为

$$t_r \approx 0.8473\,R_p\,C_b$$

其中 $C_b$ 是总线总电容（走线、引脚、器件输入电容之和），$R_p$ 是上拉电阻。I2C 规范给出上限：标准模式（100 kHz）$t_r \le 1000\ \text{ns}$，快速模式（400 kHz）$t_r \le 300\ \text{ns}$，快速增强模式（1 MHz）约 120 ns；标准/快速模式下总线电容不超过 400 pF。

**2. 4.7 kΩ 与 1.5 kΩ 的手算**

若 $C_b = 200\ \text{pF}$，取常见的 4.7 kΩ 上拉，则

$$t_r = 0.8473 \times 4700 \times 200 \times 10^{-12} \approx 796\ \text{ns}$$

100 kHz 下没问题，但 400 kHz 要求的 300 ns 就过不了。把上拉降到 1.5 kΩ：

$$t_r = 0.8473 \times 1500 \times 200 \times 10^{-12} \approx 254\ \text{ns}$$

满足快速模式；此时拉低时的灌电流为

$$I_{\text{sink}} = \frac{3.3 - 0.4}{1.5\ \text{k}\Omega} \approx 1.9\ \text{mA}$$

在规范允许的 3 mA 以内。

**3. 上拉下限**

上拉也不能无限小：低电平时器件必须把 SDA 拉到 $V_{OL} \le 0.4\ \text{V}$，按 3 mA 灌电流算，

$$R_{p,\min} \approx \frac{3.3 - 0.4}{3\ \text{mA}} \approx 967\ \Omega$$

所以上拉是在“上升够快”和“灌电流不超标”之间取区间；总线电容越大，越要减小上拉或降低速率。

</details>

工程上常被忽略的是**上拉电阻的并联**：每个传感器模块都带 4.7 kΩ 上拉，五个模块挂一起等效只有 940 Ω，灌电流超过 3 mA；正确做法是清点总线上所有上拉，保留一个公共上拉或把模块上拉改大。总线电容也会随器件与排线增加；I2C 只适合板内或短排线，拉长到几十厘米后要么降速，要么用总线缓冲器，长距离多节点应改用 RS-485 或 CAN。

### 地址、读写位与仲裁

I2C 的寻址是“7 位地址 + 1 位读写方向”，共 8 位：地址左移一位，最低位 `0` 表示写、`1` 表示读。MPU6050 的 7 位地址是 `0x68`（AD0 接高为 `0x69`），写地址字节 `0xD0`、读地址字节 `0xD1`；新手最常混淆“地址写 0x68 还是 0xD0”，写代码前先确认函数参数是 7 位还是 8 位。`0x00`–`0x07` 与 `0x78`–`0x7F` 是保留地址；同一总线上的器件（MPU6050 `0x68`、BMP280 `0x76/0x77`、SSD1306 `0x3C`、AT24C02 `0x50`–`0x57`）要靠地址引脚或跳线错开。

仲裁发生在多主机同时发起传输时：主机发送“1”（释放）却读到“0”，说明别的设备在发“0”，它输掉仲裁，必须停止驱动 SDA/SCL 并转为接收，避免破坏获胜者的数据。由于地址与数据都是“线与”的，仲裁不会损坏总线数据。硬件 I2C 用状态位报告仲裁丢失（F1 的 `SR1` 有 `ARLO` 位）；软件 I2C 只做单主机，无需实现仲裁，也不支持多主机。时钟拉伸是从机把 SCL 拉低，主机必须等 SCL 真正变高再继续；软件 I2C 读位时也应先等 SCL 为高，否则遇到会拉伸的从机会读错。

## I2C 时序与 MPU6050 驱动

### 位级规则与完整事务

I2C 的时序规则可以压缩成三句话：**SCL 高电平期间 SDA 必须稳定**（数据有效）；**SDA 只在 SCL 低电平期间改变**；**START 与 STOP 是 SCL 高电平期间 SDA 的跳变**。具体来说：

- **START（S）**：SCL 为高时，SDA 由高变低，随后 SCL 拉低，进入数据传输。
- **数据位**：每个字节 8 位，高位先发；SCL 高电平期间从机采样，主机在 SCL 低电平期间更新 SDA。
- **ACK/NACK**：第 9 个时钟，发送方释放 SDA，接收方若拉低表示 ACK，保持高表示 NACK。写操作由从机回 ACK；读操作的最后一个字节由主机回 NACK，告诉从机“不要再发了”，随后主机发 STOP。
- **重复起始（Sr）**：不发 STOP，直接在 SCL 高时再次拉低 SDA，用于“写寄存器地址后立刻读数据”，既不会释放总线，也防止其他主机在中间插入。
- **STOP（P）**：SCL 为高时，SDA 由低变高，总线回到空闲。

```svg
<!-- caption: 图 6-1：I2C 写字节 0xD0 的位级时序，以及 MPU6050 读寄存器的完整事务（含重复起始与 NACK） -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch6-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">I2C 时序：START/STOP 是 SCL 高电平期间的 SDA 跳变，数据只在 SCL 低电平期间改变</text>

  <!-- 位级波形 -->
  <rect x="24" y="38" width="752" height="198" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="128" y="56" font-size="10" fill="var(--svg-accent)">START：SCL 高时 SDA 下降</text>
  <text x="732" y="56" text-anchor="end" font-size="10" fill="var(--svg-accent)">STOP：SCL 高时 SDA 上升</text>

  <line x1="120" y1="84" x2="120" y2="214" stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="740" y1="84" x2="740" y2="214" stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3"/>

  <text x="32" y="114" font-size="10" fill="var(--svg-muted)">SDA</text>
  <text x="32" y="188" font-size="10" fill="var(--svg-muted)">SCL</text>

  <path d="M 60 92 H 120 V 130 H 140 V 92 H 268 V 130 H 332 V 92 H 396 V 130 H 740 V 92 H 760"
        fill="none" stroke="var(--svg-teal)" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M 60 170 H 128 V 204 H 160 V 170 H 204 V 204 H 224 V 170 H 268 V 204 H 288 V 170 H 332 V 204 H 352 V 170 H 396 V 204 H 416 V 170 H 460 V 204 H 480 V 170 H 524 V 204 H 544 V 170 H 588 V 204 H 608 V 170 H 652 V 204 H 672 V 170 H 716 V 204 H 736 V 170 H 760"
        fill="none" stroke="var(--svg-ink)" stroke-width="2" stroke-linejoin="round"/>

  <g font-size="10" fill="var(--svg-muted)" text-anchor="middle">
    <text x="172" y="76">A6</text><text x="236" y="76">A5</text><text x="300" y="76">A4</text>
    <text x="364" y="76">A3</text><text x="428" y="76">A2</text><text x="492" y="76">A1</text>
    <text x="556" y="76">A0</text><text x="620" y="76">W</text><text x="684" y="76">ACK</text>
  </g>
  <g font-size="10" fill="var(--svg-ink)" text-anchor="middle">
    <text x="172" y="148">1</text><text x="236" y="148">1</text><text x="300" y="148">0</text>
    <text x="364" y="148">1</text><text x="428" y="148">0</text><text x="492" y="148">0</text>
    <text x="556" y="148">0</text><text x="620" y="148">0</text><text x="684" y="148">0</text>
  </g>
  <text x="40" y="228" font-size="10" fill="var(--svg-ink)">0xD0 = 0x68&lt;&lt;1 | 0（写）；第 9 个时钟 ACK：从机把 SDA 拉低；读时地址字节为 0xD1 = 0x68&lt;&lt;1 | 1。</text>

  <!-- 事务序列 -->
  <rect x="24" y="246" width="752" height="100" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="264" font-size="10" font-weight="700" fill="var(--svg-ink)">MPU6050 读寄存器 0x3B（连续 14 字节）的事务序列：</text>
  <g font-size="10" text-anchor="middle" fill="var(--svg-ink)">
    <rect x="48" y="274" width="30" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="63" y="293">S</text>
    <rect x="90" y="274" width="54" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="117" y="293">0xD0</text>
    <rect x="156" y="274" width="42" height="30" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="177" y="293">ACK</text>
    <rect x="210" y="274" width="54" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="237" y="293">0x3B</text>
    <rect x="276" y="274" width="42" height="30" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="297" y="293">ACK</text>
    <rect x="330" y="274" width="40" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="350" y="293">Sr</text>
    <rect x="382" y="274" width="54" height="30" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="409" y="293">0xD1</text>
    <rect x="448" y="274" width="42" height="30" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="469" y="293">ACK</text>
    <rect x="502" y="274" width="64" height="30" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="534" y="293">DATA</text>
    <rect x="578" y="274" width="50" height="30" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
    <text x="603" y="293">NACK</text>
    <rect x="640" y="274" width="30" height="30" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="655" y="293">P</text>
  </g>
  <g font-size="10" fill="var(--svg-muted)" text-anchor="middle">
    <text x="63" y="320">起始</text><text x="117" y="320">写地址</text><text x="177" y="320">应答</text>
    <text x="237" y="320">寄存器</text><text x="297" y="320">应答</text><text x="350" y="320">重复起始</text>
    <text x="409" y="320">读地址</text><text x="469" y="320">应答</text><text x="534" y="320">数据</text>
    <text x="603" y="320">非应答</text><text x="655" y="320">停止</text>
  </g>
  <text x="40" y="338" font-size="10" fill="var(--svg-ink)">Sr 不释放总线；主机在最后一个数据字节后回 NACK，再发 STOP，从机才会释放 SDA。</text>
</svg>
```

### 软件 I2C 与硬件 I2C

F1 的两个硬件 I2C 挂 APB1（36 MHz）：I2C1 默认在 PB6/PB7（可重映射到 PB8/PB9），I2C2 在 PB10/PB11。硬件外设把字节收发、ACK、时钟生成、仲裁与时钟拉伸都做进状态机，用 `CR1`、`SR1`、`SR2`、`CCR`、`TRISE` 控制，配合中断或 DMA 时 CPU 占用低，能稳定跑 400 kHz 甚至 1 MHz；代价是 `SB`、`ADDR`、`BTF`、`RxNE`、`TxE`、`AF`、`ARLO`、`BUSY` 状态多，异常后容易卡死，F1 的硬件 I2C 在 STOP 时序与异常恢复上还有若干已知勘误，社区项目因此常用软件 I2C 或成熟库。

软件 I2C 用普通 GPIO 模拟开漏：SCL/SDA 配成通用开漏输出，写 1 释放、写 0 拉低，读 `IDR` 得到总线电平；每个电平持续几微秒即约 100 kHz。它占 CPU、不支持多主机仲裁，但时序完全可控、任意引脚可用、用逻辑分析仪一眼能看穿，适合调试与低速传感器。F1 上 PB6/PB7 配开漏的 CRL 值为 `0x7`；模块若自带上拉就直接用，否则 SCL/SDA 各接 4.7 kΩ 到 3.3 V。

无论软硬件都要处理“总线锁死”：MCU 在从机发送中途复位时，从机可能正把 SDA 拉低等下一个时钟，主机发 START 永远等不到 SDA 变高。恢复办法是补 9 个 SCL 脉冲让从机发完当前字节，再发 STOP；硬件 I2C 可先关 `PE` 再开，或改用 GPIO 打脉冲。从机还没上电就扫描也会全 NACK，先确认供电与上拉。

### MPU6050 初始化与量程换算

MPU6050 是六轴惯性传感器：三轴加速度计、三轴陀螺仪、温度传感器，I2C 地址 `0x68`（AD0=1 时 `0x69`）。驱动分三步：

1. **确认身份**：读 `0x75`（WHO_AM_I）应为 `0x68`；不对就先查地址、上拉与接线，别急着写配置。
2. **复位与唤醒**：`0x6B`（PWR_MGMT_1）写 `0x80` 复位，等约 100 ms，再写 `0x01` 唤醒（选 PLL 作时钟源更稳）。
3. **配置量程**：`0x1B`（GYRO_CONFIG）的 `FS_SEL[4:3]` 选陀螺量程，`0x1C`（ACCEL_CONFIG）的 `AFS_SEL[4:3]` 选加速度量程；`0x1A`（CONFIG）设数字低通滤波，`0x19`（SMPLRT_DIV）设采样分频。

量程与灵敏度对应关系如下，换算出“每个 LSB 代表多少物理量”：

| 传感器 | 配置值 | 量程 | 灵敏度 |
| --- | --- | --- | --- |
| 加速度计 | `AFS_SEL=0`（`0x00`） | ±2 g | 16384 LSB/g |
| 加速度计 | `AFS_SEL=1`（`0x08`） | ±4 g | 8192 LSB/g |
| 加速度计 | `AFS_SEL=2`（`0x10`） | ±8 g | 4096 LSB/g |
| 加速度计 | `AFS_SEL=3`（`0x18`） | ±16 g | 2048 LSB/g |
| 陀螺仪 | `FS_SEL=0`（`0x00`） | ±250 °/s | 131 LSB/(°/s) |
| 陀螺仪 | `FS_SEL=1`（`0x08`） | ±500 °/s | 65.5 LSB/(°/s) |
| 陀螺仪 | `FS_SEL=2`（`0x10`） | ±1000 °/s | 32.8 LSB/(°/s) |
| 陀螺仪 | `FS_SEL=3`（`0x18`） | ±2000 °/s | 16.4 LSB/(°/s) |

数据寄存器从 `0x3B` 开始连续排列：`0x3B`–`0x40` 是三轴加速度，`0x41`–`0x42` 是温度，`0x43`–`0x48` 是三轴角速度，每个量为高字节在前、低字节在后。一次从 `0x3B` 突发读 14 字节，可保证同一采样时刻的数据一致性；分多次读则可能读到跨采样点的组合。

换算可以先记结论：±2 g 量程下 `AX = 8192` 就是 0.5 g（约 4.9 m/s²）；若同时读到 `AZ ≈ 0.866 g`，静止倾角约 30°。陀螺仪 ±250 °/s 量程下读数 131 对应 1 °/s；温度按 `raw / 340 + 36.53` 换算成摄氏度。更细的换算推导与单位放在折叠块里。实际使用前应做零偏校准：静止采 200 组求平均作为偏移量；温度变化会引起零偏漂移，高精度姿态解算还需要更完整的标定与滤波。

<details>
<summary>数学推导（可选看）：加速度、倾角、角速度与温度的换算</summary>

**1. 加速度与倾角**

±2 g 量程下灵敏度为 16384 LSB/g，读到 `AX = 8192` 时

$$a_x = \frac{8192}{16384} = 0.5\ \text{g} \approx 4.903\ \text{m/s}^2$$

若同时读到 $a_z \approx 0.866\ \text{g}$，静止倾角为

$$\theta = \arctan\left(\frac{a_x}{a_z}\right) \approx 30^\circ$$

**2. 角速度与温度**

陀螺仪 ±250 °/s 量程下灵敏度 131 LSB/(°/s)，读数 131 即 1 °/s；±500 °/s 时 65.5 LSB/(°/s)，读数 65.5 为 1 °/s。温度换算为

$$T = \frac{\text{raw}}{340} + 36.53$$

其中 $T$ 单位为 °C。

**3. 为什么只在校准后使用**

零偏与灵敏度误差随个体、温度变化；静止采 200 组求平均只能校零偏，高精度姿态解算还需要多点标定、温补与滤波（如互补滤波或卡尔曼滤波）。

</details>

## SPI 四模式与全双工时序

SPI 用四根线：SCLK（时钟）、MOSI（主机出从机入）、MISO（主机入从机出）、CS/NSS（片选，低有效）。它是**全双工**的：主机每发出一个时钟，主机移位寄存器移出一位到 MOSI，同时从机移出一位到 MISO，双方各自移位；一个字节的交换本质上是一次 8 位的环形移位。因此“读一个字节”不能只给时钟不写数据，主机必须写一个哑元（常用 `0xFF` 或 `0x00`）来产生 8 个时钟，才能把从机的数据“换”回来。这也是 SPI 读操作的固定套路：先发命令/地址，再发若干哑元逐个读回。

### CPOL、CPHA 与四种模式

SPI 有两个关键配置位：**CPOL**（时钟极性）决定空闲时 SCLK 是高还是低；**CPHA**（时钟相位）决定在第一个边沿还是第二个边沿采样。两者组合出四种模式：

| 模式 | CPOL | CPHA | 空闲电平 | 采样沿 | 数据切换沿 | 常见器件 |
| --- | :---: | :---: | --- | --- | --- | --- |
| 0 | 0 | 0 | 低 | 第一个边沿（上升沿） | 下降沿 | W25Q64、多数 SPI 传感器 |
| 1 | 0 | 1 | 低 | 第二个边沿（下降沿） | 上升沿 | 较少见 |
| 2 | 1 | 0 | 高 | 第一个边沿（下降沿） | 上升沿 | 较少见 |
| 3 | 1 | 1 | 高 | 第二个边沿（上升沿） | 下降沿 | ILI9341、部分闪存 |

可以记成：**CPHA=0 在首边沿采样，CPHA=1 在次边沿采样**；CPOL 只负责把空闲电平和边沿方向翻转。两边模式必须一致；配错时常见现象是数据整体错位一位、高半字节与低半字节互换，或干脆全 `0xFF`/`0x00`。模式 0 与模式 3 最常用，W25Q64 和 ILI9341 都支持这两种（设置成同一模式即可）。

```svg
<!-- caption: 图 6-2：SPI 模式 0 的全双工时序（0x9F/0xEF）与 CPOL/CPHA 四种模式的采样沿对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">SPI 全双工与四种模式：CPOL 决定空闲电平，CPHA 决定在第几个边沿采样</text>

  <!-- 模式 0 全双工 -->
  <rect x="24" y="38" width="752" height="184" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="56" font-size="10" fill="var(--svg-ink)">模式 0 全双工：主机发 0x9F（读 JEDEC ID），同时从机回 0xEF；读数据也要写哑元 0xFF 产生时钟</text>
  <text x="38" y="74" font-size="10" fill="var(--svg-muted)">CS</text>
  <text x="38" y="112" font-size="10" fill="var(--svg-muted)">MOSI</text>
  <text x="38" y="152" font-size="10" fill="var(--svg-muted)">MISO</text>
  <text x="38" y="190" font-size="10" fill="var(--svg-muted)">SCLK</text>

  <path d="M 60 64 H 100 V 78 H 700 V 64 H 760" fill="none" stroke="var(--svg-accent)" stroke-width="2"/>
  <path d="M 60 196 H 130 V 180 H 150 V 196 H 194 V 180 H 214 V 196 H 258 V 180 H 278 V 196 H 322 V 180 H 342 V 196 H 386 V 180 H 406 V 196 H 450 V 180 H 470 V 196 H 514 V 180 H 534 V 196 H 578 V 180 H 598 V 196 H 760"
        fill="none" stroke="var(--svg-ink)" stroke-width="2" stroke-linejoin="round"/>

  <g font-size="10" text-anchor="middle" fill="var(--svg-ink)">
    <rect x="86" y="100" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="118" y="113">1</text>
    <rect x="150" y="100" width="64" height="18" rx="2" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="182" y="113">0</text>
    <rect x="214" y="100" width="64" height="18" rx="2" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="246" y="113">0</text>
    <rect x="278" y="100" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="310" y="113">1</text>
    <rect x="342" y="100" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="374" y="113">1</text>
    <rect x="406" y="100" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="438" y="113">1</text>
    <rect x="470" y="100" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="502" y="113">1</text>
    <rect x="534" y="100" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="566" y="113">1</text>

    <rect x="86" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="118" y="153">1</text>
    <rect x="150" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="182" y="153">1</text>
    <rect x="214" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="246" y="153">1</text>
    <rect x="278" y="140" width="64" height="18" rx="2" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="310" y="153">0</text>
    <rect x="342" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="374" y="153">1</text>
    <rect x="406" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="438" y="153">1</text>
    <rect x="470" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="502" y="153">1</text>
    <rect x="534" y="140" width="64" height="18" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-border)"/><text x="566" y="153">1</text>
  </g>

  <g stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3">
    <line x1="130" y1="88" x2="130" y2="200"/>
    <line x1="194" y1="88" x2="194" y2="200"/>
    <line x1="258" y1="88" x2="258" y2="200"/>
    <line x1="322" y1="88" x2="322" y2="200"/>
    <line x1="386" y1="88" x2="386" y2="200"/>
    <line x1="450" y1="88" x2="450" y2="200"/>
    <line x1="514" y1="88" x2="514" y2="200"/>
    <line x1="578" y1="88" x2="578" y2="200"/>
  </g>
  <text x="636" y="102" font-size="10" fill="var(--svg-accent)">↑ 上升沿采样</text>
  <text x="636" y="148" font-size="10" fill="var(--svg-teal)">↓ 下降沿切换</text>
  <text x="636" y="190" font-size="10" fill="var(--svg-muted)">SCLK 空闲低</text>
  <text x="40" y="214" font-size="10" fill="var(--svg-ink)">全双工：每个时钟主机发 1 位、同时收 1 位；片选在字节间拉高会打断事务，CS 需覆盖完整命令+地址+数据。</text>

  <!-- 四种模式 -->
  <rect x="24" y="232" width="752" height="118" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="250" font-size="10" font-weight="700" fill="var(--svg-ink)">四种模式：CPHA=0 在首边沿采样，CPHA=1 在次边沿采样（虚线为采样时刻）</text>

  <g font-size="10">
    <text x="36" y="272" font-weight="700" fill="var(--svg-ink)">模式 0  CPOL=0 CPHA=0</text>
    <text x="36" y="287" fill="var(--svg-muted)">空闲低 · 上升沿采样</text>
    <path d="M 36 322 H 51 V 304 H 81 V 322 H 126 V 304 H 156 V 322 H 186" fill="none" stroke="var(--svg-ink)" stroke-width="2"/>
    <line x1="51" y1="296" x2="51" y2="334" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3 3"/>
    <circle cx="51" cy="313" r="3" fill="var(--svg-accent)"/>

    <text x="222" y="272" font-weight="700" fill="var(--svg-ink)">模式 1  CPOL=0 CPHA=1</text>
    <text x="222" y="287" fill="var(--svg-muted)">空闲低 · 下降沿采样</text>
    <path d="M 222 322 H 237 V 304 H 267 V 322 H 312 V 304 H 342 V 322 H 372" fill="none" stroke="var(--svg-ink)" stroke-width="2"/>
    <line x1="267" y1="296" x2="267" y2="334" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3 3"/>
    <circle cx="267" cy="313" r="3" fill="var(--svg-accent)"/>

    <text x="408" y="272" font-weight="700" fill="var(--svg-ink)">模式 2  CPOL=1 CPHA=0</text>
    <text x="408" y="287" fill="var(--svg-muted)">空闲高 · 下降沿采样</text>
    <path d="M 408 304 H 423 V 322 H 453 V 304 H 498 V 322 H 528 V 304 H 558" fill="none" stroke="var(--svg-ink)" stroke-width="2"/>
    <line x1="423" y1="296" x2="423" y2="334" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3 3"/>
    <circle cx="423" cy="313" r="3" fill="var(--svg-accent)"/>

    <text x="594" y="272" font-weight="700" fill="var(--svg-ink)">模式 3  CPOL=1 CPHA=1</text>
    <text x="594" y="287" fill="var(--svg-muted)">空闲高 · 上升沿采样</text>
    <path d="M 594 304 H 609 V 322 H 639 V 304 H 684 V 322 H 714 V 304 H 744" fill="none" stroke="var(--svg-ink)" stroke-width="2"/>
    <line x1="639" y1="296" x2="639" y2="334" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="3 3"/>
    <circle cx="639" cy="313" r="3" fill="var(--svg-accent)"/>
  </g>
  <text x="40" y="344" font-size="10" fill="var(--svg-ink)">W25Q64 与 ILI9341 均支持模式 0/3；模式 1/2 少见，配错通常表现为数据整体错位 1 位。</text>
</svg>
```

F1 的 SPI1 挂 APB2（72 MHz），`CR1` 的 `BR[2:0]` 从 `/2` 到 `/256`，最高 36 MHz；SPI2/3 挂 APB1（36 MHz），最高 18 MHz。F4 的 SPI1 挂 APB2（84 MHz），最高 42 MHz。实际速率还要看从机上限：W25Q64 普通读命令 `0x03` 最高约 50 MHz，`0x0B` 快速读可到 100 MHz 以上；ILI9341 的串行写周期最小值约 100 ns，规范上限约 10 MHz，长排线还要再降。F1 用软件片选时，必须把 `SSM` 与 `SSI` 都置 1，否则引脚上的 NSS 电平变化会触发模式错误（`MODF`）并让 SPI 退出主机模式；F4 则通过 `AFRL/AFRH` 把 PA5/PA6/PA7 配成 AF5。片选要在第一个时钟前拉低、最后一个字节的 `BSY` 清零后再拉高；多从机时每个从机一根 CS，不要用“只拉低其中一个”以外的方式共享。

## SPI Flash 与 TFT 屏幕驱动要点

### W25Q64：命令、擦写约束与忙等待

W25Q64 是 64 Mbit（8 MB）SPI NOR Flash，4 KB 扇区、256 字节页，3.3 V 供电。常用命令：

| 命令 | 含义 | 关键点 |
| --- | --- | --- |
| `0x9F` | 读 JEDEC ID | 返回 `EF 40 17`（Winbond / SPI NOR / 64 Mbit），最先验证接线与模式 |
| `0x06` | 写使能 | 页编程/擦除前必须发，状态寄存器 WEL 位会被置 1 |
| `0x05` | 读状态寄存器 1 | `BUSY` 为 bit0；擦写期间只能读状态，不能再发读写命令 |
| `0x03` | 读数据 | 命令 + 24 位地址，之后连续输出；无哑元 |
| `0x02` | 页编程 | 命令 + 24 位地址 + 数据，单次最多 256 字节且不能跨页 |
| `0x20` | 扇区擦除 | 4 KB 扇区，擦除后全 `0xFF`；典型约 45 ms，手册最大值约 400 ms |

NOR Flash 的写入只能把位从 1 变成 0，所以编程前必须先擦除；页编程若跨 256 字节边界会回卷到页首，把开头的数据覆盖掉。正确的写流程是：写使能 → 页编程（不超过页边界）→ 轮询 `BUSY` 直到 0 → 回读校验。擦除同理：写使能 → 扇区擦除 → 轮询 `BUSY`。若只改一个字节，需要读出整页、在内存里改、擦除该扇区再整页写回（read-modify-write）；频繁改写小数据应外挂 EEPROM 或使用带磨损均衡的文件系统，而不是反复擦 NOR。

### ILI9341：命令/数据、窗口与像素流

ILI9341 是 240×320 的 TFT 控制器，SPI 接口需要 CS、DC（命令/数据选择）、RST、SCLK、MOSI，写屏不需要 MISO。规则很朴素：**DC=0 时发的是命令，DC=1 时发的是命令参数或像素数据**，CS 在命令/数据字节期间保持低；本驱动按字节控制 CS，写像素流时整段拉低（严格的模组可把命令与其参数包在一次 CS 低电平内）。常用命令：`0x01` 软复位、`0x11` 退出睡眠、`0x3A` 设置像素格式（`0x55` 表示 16 位 RGB565）、`0x36` 设置扫描方向与 RGB/BGR 顺序、`0x2A`/`0x2B` 设置列/行窗口、`0x2C` 开始写显存、`0x29` 开显示。初始化顺序是：复位拉低再拉高并等待 → 退出睡眠并等待 ≥120 ms → 设置像素格式与方向 → 开显示。不同模组还要求一组电源、VCOM、gamma 参数，若出现白屏、偏色或对比度异常，先对照所购屏幕资料补全初始化序列。

写一块区域的流程是：发 `0x2A` 与 4 个参数设置列范围 `[x0, x1]`，发 `0x2B` 与 4 个参数设置行范围 `[y0, y1]`，发 `0x2C`，随后连续送像素，每个像素 2 字节、高字节在前（RGB565：红 `0xF800`、绿 `0x07E0`、蓝 `0x001F`）。F1 的 RAM 只有 20 KB，240×320×2 = 153,600 字节的整屏帧缓冲根本放不下；应当直接流式写屏，或按 16 行一条带（240×16×2 = 7.5 KB）分块刷新。

算一下带宽：整屏 153,600 字节，SPI1 用 9 MHz 时约 0.137 s，也就是最多约 7 帧/s，加上命令与地址开销还会更低（推导见折叠块）。因此界面要做局部刷新（只重绘数值区域），并避免在高优先级任务里整屏刷新。SPI 时钟 9 MHz 取的是 `/8`（72 MHz / 8），若用 `/4` 得到 18 MHz 会超出 ILI9341 规范，短排线也许能点亮，但批量生产会出稳定性问题。

<details>
<summary>数学推导（可选看）：整屏刷新时间与 SPI 带宽核算</summary>

整屏 240×320 像素、RGB565 每像素 2 字节，共 153,600 字节 = 1,228,800 位。SPI1 用 9 MHz 时，纯数据时间为

$$t = \frac{1\,228\,800}{9 \times 10^6} \approx 0.137\ \text{s}$$

即整屏刷新最多约 7 帧/s，尚未计命令、窗口设置与 CS/DC 切换开销。若只刷新 100×20 的数值区域，数据量 4000 字节 = 32,000 位，约 3.6 ms，这就是做局部刷新的原因。16 行条带为 240×16×2 = 7,680 字节，约 7.5 KB，适合 F1 的 20 KB RAM 做分块刷新。

</details>

## UART、I2C、SPI 选型对比

| 维度 | UART | I2C | SPI |
| --- | --- | --- | --- |
| 信号线 | TX、RX（+GND） | SCL、SDA（+GND） | SCLK、MOSI、MISO、CS（+GND） |
| 拓扑 | 点对点 | 多设备共享总线 | 一主多从，每从机一根 CS |
| 寻址 | 无，靠端口/协议 | 7 位地址 + 读写位 | 无，靠片选 |
| 典型速率 | 9.6 k–1 Mbit/s（F1 最高约 4.5 Mbit/s） | 100 k/400 k/1 Mbit/s | 1–36 MHz（F1 SPI1） |
| 双工 | 全双工 | 半双工 | 全双工 |
| 距离与抗扰 | TTL 短；RS-485 可远距离 | 板内/短排线，受 400 pF 限制 | 板内，长线需降速或差分 |
| 引脚成本 | 2 | 2（可挂多个） | 4（每多一个从机多一根 CS） |
| 典型用途 | 调试日志、GPS、蓝牙/WiFi 模块、RS-485 | 传感器、EEPROM、OLED、RTC | Flash、TFT、SD 卡、高速 ADC |
| 常见故障 | 波特率/共地/ORE | 上拉不当、ACK 丢失、总线锁死 | 模式错、CS 时序、MISO 浮空 |

选型可以先看三个问题：**要挂几个设备**——多于两个低速设备优先 I2C；**要多高带宽**——屏幕、Flash、图像传感器选 SPI；**线有多长**——超过板内距离就别硬拉 I2C/SPI，改用 RS-485、CAN 或带缓冲器的方案。引脚紧张时 I2C 的地址复用最省引脚；多个同型号 I2C 传感器要提前规划地址（MPU6050 只有两个地址，BMP280 两个，OLED 两个），必要时用 I2C 多路复用器（如 TCA9548A）。UART 虽然简单，但只能点对点，接多个模块时往往需要多路串口或外加多路复用。

## 完整代码与预期结果

以下三个程序均以 STM32F103C8（F1，72 MHz）为例，PA9 输出 115200 8N1 日志；F4 需按 84/42 MHz 重算引脚复用与分频。

### 程序一：软件 I2C + MPU6050 姿态数据

PB6=SCL、PB7=SDA（模块自带上拉则无需外加），PA9=TX。程序先读 WHO_AM_I，再初始化 ±2 g / ±250 °/s 量程，每 200 ms 读一次 14 字节并打印整数结果。

```c
/* i2c_mpu6050.c —— STM32F103C8（F1）：软件 I2C + MPU6050；PA9 输出日志 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"

#define SCL_H()    (GPIOB->BSRR = (1u << 6))
#define SCL_L()    (GPIOB->BRR  = (1u << 6))
#define SDA_H()    (GPIOB->BSRR = (1u << 7))
#define SDA_L()    (GPIOB->BRR  = (1u << 7))
#define SDA_READ() ((GPIOB->IDR >> 7) & 1u)

#define MPU_ADDR 0x68u

static void uart_tx_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    GPIOA->CRH = (GPIOA->CRH & ~0x000000F0u) | 0x000000B0u;  /* PA9 复用推挽 */
    USART1->BRR = 0x271u;                                     /* 72 MHz / 115200 */
    USART1->CR1 = USART_CR1_UE | USART_CR1_TE;
}

int _write(int fd, char *p, int n)
{
    (void)fd;
    for (int i = 0; i < n; i++) {
        while (!(USART1->SR & USART_SR_TXE)) { }
        USART1->DR = (uint8_t)p[i];
    }
    return n;
}

static void delay_ms(uint32_t ms)      /* 用 SysTick 轮询，不产生中断 */
{
    SysTick->LOAD = 72000u - 1u;
    SysTick->VAL = 0u;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;
    while (ms--) { while (!(SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk)) { } }
    SysTick->CTRL = 0u;
}

static void i2c_delay(void)            /* 72 MHz 下约 100 kHz，需按编译优化实测 */
{
    for (volatile uint32_t i = 0; i < 60u; i++) { __NOP(); }
}

static void i2c_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_IOPBEN;
    (void)RCC->APB2ENR;
    /* PB6/PB7：通用开漏输出 50 MHz（CNF=01, MODE=11 → 0x7） */
    GPIOB->CRL = (GPIOB->CRL & 0x00FFFFFFu) | 0x77000000u;
    SCL_H(); SDA_H();
    i2c_delay();
}

static void i2c_start(void)
{
    SDA_H(); SCL_H(); i2c_delay();
    SDA_L(); i2c_delay();
    SCL_L(); i2c_delay();
}

static void i2c_stop(void)
{
    SDA_L(); i2c_delay();
    SCL_H(); i2c_delay();
    SDA_H(); i2c_delay();
}

static int i2c_write_byte(uint8_t b)   /* 返回 0=ACK，1=NACK */
{
    for (int i = 7; i >= 0; i--) {
        if (b & (1u << i)) SDA_H(); else SDA_L();
        i2c_delay();
        SCL_H(); i2c_delay();
        SCL_L(); i2c_delay();
    }
    SDA_H(); i2c_delay();              /* 释放 SDA，等从机应答 */
    SCL_H(); i2c_delay();
    int nack = (int)SDA_READ();
    SCL_L(); i2c_delay();
    return nack;
}

static uint8_t i2c_read_byte(int ack)
{
    uint8_t b = 0;
    SDA_H(); i2c_delay();
    for (int i = 7; i >= 0; i--) {
        SCL_H(); i2c_delay();
        b = (uint8_t)((b << 1) | SDA_READ());
        SCL_L(); i2c_delay();
    }
    if (ack) SDA_L(); else SDA_H();
    i2c_delay();
    SCL_H(); i2c_delay();
    SCL_L(); i2c_delay();
    SDA_H(); i2c_delay();
    return b;
}

static int i2c_write_reg(uint8_t addr, uint8_t reg, uint8_t val)
{
    i2c_start();
    if (i2c_write_byte((uint8_t)(addr << 1))) { i2c_stop(); return -1; }
    if (i2c_write_byte(reg))                 { i2c_stop(); return -1; }
    if (i2c_write_byte(val))                 { i2c_stop(); return -1; }
    i2c_stop();
    return 0;
}

static int i2c_read_regs(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t n)
{
    i2c_start();
    if (i2c_write_byte((uint8_t)(addr << 1))) { i2c_stop(); return -1; }
    if (i2c_write_byte(reg))                 { i2c_stop(); return -1; }
    i2c_start();                             /* 重复起始，不释放总线 */
    if (i2c_write_byte((uint8_t)((addr << 1) | 1u))) { i2c_stop(); return -1; }
    for (uint8_t i = 0; i < n; i++)
        buf[i] = i2c_read_byte(i + 1u < n);  /* 最后一个字节回 NACK */
    i2c_stop();
    return 0;
}

static int mpu_init(void)
{
    uint8_t id = 0;
    if (i2c_read_regs(MPU_ADDR, 0x75u, &id, 1u) != 0 || id != 0x68u) return -1;
    i2c_write_reg(MPU_ADDR, 0x6Bu, 0x80u);  delay_ms(120u);  /* 复位 */
    i2c_write_reg(MPU_ADDR, 0x6Bu, 0x01u);                   /* 唤醒，PLL 用 X 陀螺 */
    i2c_write_reg(MPU_ADDR, 0x1Au, 0x03u);                   /* DLPF ≈ 44 Hz */
    i2c_write_reg(MPU_ADDR, 0x1Bu, 0x00u);                   /* 陀螺 ±250 dps */
    i2c_write_reg(MPU_ADDR, 0x1Cu, 0x00u);                   /* 加速度 ±2 g */
    return 0;
}

static void mpu_report(void)
{
    uint8_t d[14];
    if (i2c_read_regs(MPU_ADDR, 0x3Bu, d, 14u) != 0) { printf("MPU read fail\r\n"); return; }
    int16_t ax = (int16_t)((d[0] << 8) | d[1]);
    int16_t ay = (int16_t)((d[2] << 8) | d[3]);
    int16_t az = (int16_t)((d[4] << 8) | d[5]);
    int16_t tt = (int16_t)((d[6] << 8) | d[7]);
    int16_t gx = (int16_t)((d[8] << 8) | d[9]);
    int16_t gy = (int16_t)((d[10] << 8) | d[11]);
    int16_t gz = (int16_t)((d[12] << 8) | d[13]);

    int32_t ax_mg = (int32_t)ax * 1000 / 16384;   /* ±2 g：16384 LSB/g */
    int32_t ay_mg = (int32_t)ay * 1000 / 16384;
    int32_t az_mg = (int32_t)az * 1000 / 16384;
    int32_t gx_mdps = (int32_t)gx * 1000 / 131;   /* ±250 dps：131 LSB/(°/s) */
    int32_t gy_mdps = (int32_t)gy * 1000 / 131;
    int32_t gz_mdps = (int32_t)gz * 1000 / 131;
    int32_t tc = (int32_t)tt * 100 / 340 + 3653;  /* 0.01 °C */

    printf("accel mg: ax=%ld ay=%ld az=%ld\r\n", (long)ax_mg, (long)ay_mg, (long)az_mg);
    printf("gyro mdps: gx=%ld gy=%ld gz=%ld\r\n", (long)gx_mdps, (long)gy_mdps, (long)gz_mdps);
    if (tc < 0) printf("temp: -%ld.%02ld C\r\n", (long)((-tc) / 100), (long)((-tc) % 100));
    else        printf("temp: %ld.%02ld C\r\n", (long)(tc / 100), (long)(tc % 100));
}

int main(void)
{
    uart_tx_init();
    setvbuf(stdout, NULL, _IONBF, 0);
    i2c_init();
    printf("embedded-06 I2C + MPU6050\r\n");
    if (mpu_init() != 0) {
        printf("MPU6050 not found (check 0x68/0xD0, pull-ups, wiring)\r\n");
        for (;;) { }
    }
    printf("WHO_AM_I=0x68, range: accel +-2g, gyro +-250dps\r\n");
    for (;;) {
        mpu_report();
        delay_ms(200u);
    }
}
```

预期结果（MPU6050 平放、X 轴倾斜约 30°、静止）：

```text
embedded-06 I2C + MPU6050
WHO_AM_I=0x68, range: accel +-2g, gyro +-250dps
accel mg: ax=500 ay=-20 az=866
gyro mdps: gx=1000 gy=0 gz=0
temp: 26.53 C
```

`ax=500 mg` 即 0.5 g，`az=866 mg` 约 0.866 g，倾角 $\arctan(0.5/0.866) \approx 30^\circ$；`gx=1000 mdps` 即 1 °/s。若打印 `MPU6050 not found`，先确认 VCC 与 SCL/SDA 空闲电平为 3.3 V；空闲为 0 V 说明上拉缺失或 SDA 被拉死，按“9 个 SCL 脉冲 + STOP”恢复。读数跳动大就固定模块并做零偏校准。F4 上软件 I2C 需把 GPIOB 时钟改为 `RCC_AHB1ENR`、寄存器换成 `MODER/OTYPER/BSRR/IDR`；若用硬件 I2C，I2C1 在 APB1（42 MHz），`CCR` 按 42 MHz 重算。

### 程序二：SPI1 + W25Q64 读 ID、擦除与页编程

PA5=SCK、PA6=MISO、PA7=MOSI、PA4=CS（软件片选），PA9=TX；SPI1 配成模式 0、`/8`（9 MHz）。程序读 JEDEC ID，擦除 0 号扇区，在地址 0 写入 16 字节，再读回比较。

```c
/* spi_flash.c —— STM32F103C8（F1）：SPI1 + W25Q64 读 ID / 擦除 / 页编程 / 回读 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"

static void uart_tx_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    GPIOA->CRH = (GPIOA->CRH & ~0x000000F0u) | 0x000000B0u;
    USART1->BRR = 0x271u;
    USART1->CR1 = USART_CR1_UE | USART_CR1_TE;
}
int _write(int fd, char *p, int n)
{
    (void)fd;
    for (int i = 0; i < n; i++) {
        while (!(USART1->SR & USART_SR_TXE)) { }
        USART1->DR = (uint8_t)p[i];
    }
    return n;
}

#define CS_LOW()   (GPIOA->BRR  = (1u << 4))
#define CS_HIGH()  (GPIOA->BSRR = (1u << 4))

static void spi_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_SPI1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    /* PA4=CS 通用推挽（0x3）；PA5/6/7 复用推挽 50 MHz（0xB） */
    GPIOA->CRL = (GPIOA->CRL & 0x0000FFFFu) | 0xBBB30000u;
    GPIOA->BSRR = (1u << 4);                 /* CS 默认高 */
    SPI1->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI |
                (2u << 3) | SPI_CR1_SPE;     /* BR=010 → /8；模式 0 */
}

static uint8_t spi_xfer(uint8_t b)
{
    while (!(SPI1->SR & SPI_SR_TXE)) { }
    SPI1->DR = b;
    while (!(SPI1->SR & SPI_SR_RXNE)) { }
    return (uint8_t)SPI1->DR;
}

static void spi_idle(void) { while (SPI1->SR & SPI_SR_BSY) { } }

static void w25_cmd(uint8_t cmd)
{
    CS_LOW(); spi_xfer(cmd); spi_idle(); CS_HIGH();
}

static int w25_wait_ready(uint32_t timeout)
{
    int busy;
    CS_LOW();
    spi_xfer(0x05u);                         /* 读状态寄存器 1 */
    do {
        busy = spi_xfer(0xFFu) & 0x01u;      /* bit0 = BUSY */
        if (--timeout == 0u) break;
    } while (busy);
    spi_idle(); CS_HIGH();
    return busy ? -1 : 0;
}

static uint32_t w25_jedec_id(void)
{
    uint8_t id[3];
    CS_LOW();
    spi_xfer(0x9Fu);
    id[0] = spi_xfer(0xFFu);
    id[1] = spi_xfer(0xFFu);
    id[2] = spi_xfer(0xFFu);
    spi_idle(); CS_HIGH();
    return ((uint32_t)id[0] << 16) | ((uint32_t)id[1] << 8) | id[2];
}

static void w25_sector_erase(uint32_t addr)
{
    w25_cmd(0x06u);                          /* 写使能 */
    CS_LOW();
    spi_xfer(0x20u);
    spi_xfer((uint8_t)(addr >> 16));
    spi_xfer((uint8_t)(addr >> 8));
    spi_xfer((uint8_t)addr);
    spi_idle(); CS_HIGH();
    (void)w25_wait_ready(1000000u);
}

static void w25_page_program(uint32_t addr, const uint8_t *data, uint16_t len)
{
    w25_cmd(0x06u);
    CS_LOW();
    spi_xfer(0x02u);
    spi_xfer((uint8_t)(addr >> 16));
    spi_xfer((uint8_t)(addr >> 8));
    spi_xfer((uint8_t)addr);
    for (uint16_t i = 0; i < len; i++) spi_xfer(data[i]);
    spi_idle(); CS_HIGH();
    (void)w25_wait_ready(1000000u);
}

static void w25_read(uint32_t addr, uint8_t *buf, uint16_t len)
{
    CS_LOW();
    spi_xfer(0x03u);
    spi_xfer((uint8_t)(addr >> 16));
    spi_xfer((uint8_t)(addr >> 8));
    spi_xfer((uint8_t)addr);
    for (uint16_t i = 0; i < len; i++) buf[i] = spi_xfer(0xFFu);  /* 哑元换数据 */
    spi_idle(); CS_HIGH();
}

int main(void)
{
    uint8_t wr[16], rd[16];
    uart_tx_init();
    setvbuf(stdout, NULL, _IONBF, 0);
    spi_init();
    printf("embedded-06 SPI1 + W25Q64 (mode 0, 9 MHz)\r\n");

    printf("JEDEC ID: %06lX (expect EF4017)\r\n", (unsigned long)w25_jedec_id());

    for (int i = 0; i < 16; i++) wr[i] = (uint8_t)(0x10 + i);
    w25_sector_erase(0x000000u);
    printf("sector 0 erased\r\n");
    w25_page_program(0x000000u, wr, 16u);
    w25_read(0x000000u, rd, 16u);

    int ok = 1;
    for (int i = 0; i < 16; i++) if (rd[i] != wr[i]) ok = 0;
    printf("readback: %02X %02X %02X ... %02X -> %s\r\n",
           rd[0], rd[1], rd[2], rd[15], ok ? "OK" : "MISMATCH");
    for (;;) { }
}
```

预期输出：

```text
embedded-06 SPI1 + W25Q64 (mode 0, 9 MHz)
JEDEC ID: EF4017 (expect EF4017)
sector 0 erased
readback: 10 11 12 ... 1F -> OK
```

若 ID 读出 `FFFFFF`，查 CS、MISO、供电与模式；若 ID 正确但写后读回 `FF`，多半漏了 `0x06` 写使能、未先擦除或跨页；若读回整体移一位，检查 CPOL/CPHA 与 CS 保持。F4 上 SPI1 用 PA5/6/7 的 AF5，APB2 84 MHz，`BR=010` 时 10.5 MHz。

### 程序三：SPI1 + ILI9341 最小初始化与整屏填充

在程序二的基础上增加 PA2=RST、PA3=DC，CS 仍为 PA4；SPI 时钟 9 MHz，模式 0。为聚焦总线时序，这里只给最小初始化；若所用模组需要电源/gamma 命令，按屏幕资料补全即可。

```c
/* ili9341_fill.c —— STM32F103C8（F1）：SPI1 + ILI9341 最小初始化并整屏填红 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"

#define CS_LOW()   (GPIOA->BRR  = (1u << 4))
#define CS_HIGH()  (GPIOA->BSRR = (1u << 4))
#define DC_CMD()   (GPIOA->BRR  = (1u << 3))
#define DC_DATA()  (GPIOA->BSRR = (1u << 3))
#define RST_LOW()  (GPIOA->BRR  = (1u << 2))
#define RST_HIGH() (GPIOA->BSRR = (1u << 2))

static uint8_t spi_xfer(uint8_t b)
{
    while (!(SPI1->SR & SPI_SR_TXE)) { }
    SPI1->DR = b;
    while (!(SPI1->SR & SPI_SR_RXNE)) { }
    return (uint8_t)SPI1->DR;
}
static void spi_idle(void) { while (SPI1->SR & SPI_SR_BSY) { } }

static void delay_ms(uint32_t ms)
{
    SysTick->LOAD = 72000u - 1u;
    SysTick->VAL = 0u;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_ENABLE_Msk;
    while (ms--) { while (!(SysTick->CTRL & SysTick_CTRL_COUNTFLAG_Msk)) { } }
    SysTick->CTRL = 0u;
}

static void uart_tx_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    GPIOA->CRH = (GPIOA->CRH & ~0x000000F0u) | 0x000000B0u;
    USART1->BRR = 0x271u;
    USART1->CR1 = USART_CR1_UE | USART_CR1_TE;
}
int _write(int fd, char *p, int n)
{
    (void)fd;
    for (int i = 0; i < n; i++) {
        while (!(USART1->SR & USART_SR_TXE)) { }
        USART1->DR = (uint8_t)p[i];
    }
    return n;
}

static void spi_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_SPI1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    /* PA2=RST、PA3=DC、PA4=CS 推挽（0x3）；PA5/6/7 复用推挽（0xB） */
    GPIOA->CRL = (GPIOA->CRL & 0x000000FFu) | 0xBBB33300u;
    GPIOA->BSRR = (1u << 4) | (1u << 2) | (1u << 3);
    SPI1->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI |
                (2u << 3) | SPI_CR1_SPE;     /* 9 MHz，模式 0 */
}

static void lcd_cmd(uint8_t c)
{
    CS_LOW(); DC_CMD(); spi_xfer(c); spi_idle(); CS_HIGH();
}

static void lcd_data(uint8_t d)
{
    CS_LOW(); DC_DATA(); spi_xfer(d); spi_idle(); CS_HIGH();
}

static void lcd_init(void)
{
    RST_LOW();  delay_ms(20u);
    RST_HIGH(); delay_ms(120u);
    lcd_cmd(0x01u); delay_ms(150u);          /* 软复位 */
    lcd_cmd(0x11u); delay_ms(120u);          /* 退出睡眠 */
    lcd_cmd(0x3Au); lcd_data(0x55u);         /* 16 位 RGB565 */
    lcd_cmd(0x36u); lcd_data(0x48u);         /* 扫描方向；偏色时改 0x28/0xE8 */
    lcd_cmd(0x29u); delay_ms(20u);           /* 开显示 */
}

static void lcd_set_window(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1)
{
    lcd_cmd(0x2Au);                          /* 列地址 */
    lcd_data((uint8_t)(x0 >> 8)); lcd_data((uint8_t)x0);
    lcd_data((uint8_t)(x1 >> 8)); lcd_data((uint8_t)x1);
    lcd_cmd(0x2Bu);                          /* 行地址 */
    lcd_data((uint8_t)(y0 >> 8)); lcd_data((uint8_t)y0);
    lcd_data((uint8_t)(y1 >> 8)); lcd_data((uint8_t)y1);
}

static void lcd_fill_rect(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, uint16_t color)
{
    lcd_set_window(x0, y0, x1, y1);
    CS_LOW(); DC_CMD(); spi_xfer(0x2Cu); DC_DATA();   /* 0x2C 后连续写像素 */
    for (uint32_t i = 0; i < (uint32_t)(x1 - x0 + 1u) * (y1 - y0 + 1u); i++) {
        spi_xfer((uint8_t)(color >> 8));
        spi_xfer((uint8_t)(color & 0xFFu));
    }
    spi_idle(); CS_HIGH();
}

int main(void)
{
    uart_tx_init();
    setvbuf(stdout, NULL, _IONBF, 0);
    spi_init();
    printf("embedded-06 SPI1 + ILI9341 (mode 0, 9 MHz)\r\n");
    lcd_init();
    printf("init done, fill 240x320 with RGB565 0xF800\r\n");
    lcd_fill_rect(0u, 0u, 239u, 319u, 0xF800u);
    printf("fill done\r\n");
    for (;;) { }
}
```

预期结果：屏幕整屏变红，串口打印 `init done...` 与 `fill done`，整屏传输约 0.14 s（理论值）。白屏先查 RST/DC/CS 与 `0x11` 后的 120 ms 等待，再补电源/VCOM/gamma 初始化；花屏或偏色查 RGB565 高字节先发、`0x36` 的 BGR 位与方向；只显示窄带查 `0x2A/0x2B` 窗口与像素数。F4 只需改复用与时钟，SPI1 可到 10.5 MHz。

## 面试高频与速查

**Q：I2C 为什么用开漏输出加上拉电阻？上拉电阻怎么选？**
A：开漏只能拉低、高电平靠上拉，总线呈“线与”：任一器件拉低就是低，避免多器件推挽同时输出高低造成短路，也让仲裁、时钟拉伸和 ACK 成为可能。选上拉要同时满足三件事：上升时间（400 kHz 下不超过 300 ns、100 kHz 下不超过 1000 ns，按 `t_r ≈ 0.8473 × Rp × Cb` 估算）、低电平灌电流不超过 3 mA 且 `V_OL ≤ 0.4 V`、总线电容不超过 400 pF。多个模块各带 4.7 kΩ 上拉时会并联，等效阻值变小，必须清点。

**Q：I2C 的 START、STOP、重复起始分别是什么？数据什么时候允许变化？ACK 在第几个时钟？**
A：SCL 为高时 SDA 由高变低是 START，由低变高是 STOP；数据位只能在 SCL 低电平期间改变，SCL 高电平期间必须稳定，供接收方采样。每字节 8 位、MSB 先发，第 9 个时钟是 ACK/NACK：接收方拉低表示 ACK，保持高表示 NACK。读操作的最后一个字节由主机回 NACK，然后发 STOP。重复起始（Sr）是不发 STOP 直接再发一个 START，用于“写寄存器地址后立刻读数据”，既不释放总线，也防止其他主机插入。

**Q：MPU6050 的 7 位地址 `0x68` 和 `0xD0`/`0xD1` 是什么关系？为什么读寄存器要用 Sr？**
A：I2C 地址字节 = 7 位地址左移 1 位，再或上读写位；所以 7 位 `0x68` 对应写地址字节 `0xD0`、读地址字节 `0xD1`。读寄存器时先写寄存器指针，再 Sr 切读，保证“设指针 + 读数据”是一个不可分割的事务；若中间发 STOP 再 START，别的多主机可能插入，从机状态也可能被其他访问改掉。

**Q：软件 I2C 和硬件 I2C 怎么选？STM32F1 的硬件 I2C 有哪些注意点？**
A：软件 I2C 任意引脚可用、时序完全可控、逻辑分析仪上直观，适合调试和低速传感器；代价是占 CPU、不实现多主机仲裁、时钟拉伸要自己等 SCL 真正变高。硬件 I2C 省 CPU、支持仲裁/时钟拉伸/DMA，能稳定跑 400 kHz 甚至 1 MHz；但 `SB`、`ADDR`、`BTF`、`RxNE`、`TxE`、`AF`、`ARLO`、`BUSY` 状态多，异常后容易卡死，F1 还有若干已知勘误，因此社区常选软件 I2C 或成熟库。用硬件 I2C 时一定要加超时与恢复流程。

**Q：I2C 总线锁死（SDA 一直被拉低）怎么恢复？**
A：常见原因是主机在从机发送中途复位，从机还在等下一个时钟并持续拉低 SDA。恢复办法：把 SCL/SDA 配成开漏输出，补 9 个 SCL 脉冲让从机发完当前字节，再发 STOP；硬件 I2C 可以先关 `PE` 再开；必要时给从机断电重启。根因治理是在主机异常复位流程里加入总线恢复，并检查上电顺序，避免在事务中途复位。

**Q：SPI 的四种模式怎么记？为什么读数据要写哑元？**
A：CPOL 决定空闲电平，CPHA 决定在第一个还是第二个边沿采样：CPHA=0 在首边沿采样，CPHA=1 在次边沿采样；模式 0（CPOL=0、CPHA=0）空闲低、上升沿采样，模式 3（CPOL=1、CPHA=1）空闲高、上升沿采样，这两种最常用。SPI 是全双工环形移位：主机每移出 1 位，同时移入 1 位，所以读数据时必须由主机发 `0xFF`/`0x00` 哑元产生时钟，才能把从机的数据“换”回来。CS 要在首个时钟前拉低、最后一个字节的 `BSY` 清零后再拉高；软件片选需把 `SSM` 与 `SSI` 都置 1。

**Q：W25Q64 为什么必须先擦后写？页编程能跨页吗？一次写操作的流程是什么？**
A：NOR Flash 编程只能把位从 1 变成 0，擦除才是 0 变 1，按 4 KB 扇区擦成 `0xFF`；页是 256 字节，页编程地址在页内回绕，跨页会覆盖页首数据。流程是：写使能 `0x06`（置 WEL）→ 页编程 `0x02`（不超过 256 字节且不跨页）→ 轮询状态寄存器 `0x05` 的 BUSY 位 → 回读校验。只改一个字节要读出整页、改内存、擦扇区、整页写回；频繁改写小数据应换 EEPROM 或带磨损均衡的文件系统。

**Q：ILI9341 的 DC、CS、RGB565 怎么用？为什么 F1 上不做整屏帧缓冲？**
A：DC=0 时发命令、DC=1 时发参数或像素数据；CS 覆盖整次命令与数据；`0x3A` 写 `0x55` 选 16 位 RGB565，像素高字节先发；`0x2A`/`0x2B` 设列/行窗口，`0x2C` 开始写显存；`0x11` 退出睡眠后至少等 120 ms。240×320×2 = 153,600 字节，而 F1 只有 20 KB RAM，整屏缓冲放不下；9 MHz SPI 整屏理论约 0.137 s（约 7 帧/s），所以应局部刷新或按 16 行条带（7.5 KB）分块刷新。

**Q：I2C 扫描不到设备或 SPI 读回全 `0xFF`，按什么顺序排查？**
A：I2C 先量 VCC/GND 与 SCL/SDA 空闲是否接近 3.3 V（为 0 查上拉、短路或从机死锁）；再核对 7 位/8 位地址与 AD0 电平；然后用逻辑分析仪看 START、地址字节、第 9 位 ACK 与 Sr；再看是否总线锁死，补 9 个 SCL 脉冲；最后单模块隔离、降速到 100 kHz、换软件 I2C 复现。SPI 则查 CS 是否拉低、MISO/供电、CPOL/CPHA、是否发哑元、时钟是否超限；先读 WHO_AM_I 或 JEDEC ID 验证物理层，再测写入。

**Q：UART、I2C、SPI 怎么选？**
A：点对点模块、调试日志、远距离（配 RS-485 收发器）选 UART；多个低速器件且引脚紧张选 I2C（注意地址、上拉与 400 pF 限制）；板内高带宽（Flash、屏、SD 卡、高速 ADC）选 SPI（每个从机一根 CS）；超板内距离、多节点、强干扰则考虑 RS-485 或 CAN，而不是硬拉 I2C/SPI。

**一句话记住**

- I2C 靠“线与”：SCL 高时数据稳定，START/STOP 是 SCL 高时 SDA 的跳变，第 9 个时钟是 ACK。
- 7 位地址 `0x68` → 写 `0xD0`、读 `0xD1`；读寄存器用 Sr 不放手，最后一个字节回 NACK。
- 上拉同时看上升时间、灌电流和总线电容；多个模块的 4.7 kΩ 不能全并联。
- SPI 记“CPOL 定空闲、CPHA 定第几个沿”，读数据靠写哑元换；CS 覆盖整个事务并在 `BSY` 清零后释放。
- Flash 先擦后写、页不跨、写后等 BUSY；屏幕先 DC 再 CS，窗口 `0x2A`/`0x2B`，像素高字节先发。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| I2C 扫描不到任何设备，全部 NACK | 上拉缺失或太大；SDA/SCL 接反；从机未上电；地址用了 8 位写法 | 量 SCL/SDA 空闲应为 3.3 V；核对 7 位地址；确认供电与共地 |
| 总线卡死，SCL 或 SDA 一直被拉低 | 从机在字节中途被复位；主机异常后未释放；上拉缺失 | 打 9 个 SCL 脉冲再发 STOP；硬件 I2C 关/开 `PE`；先给从机上电 |
| 读回全 `0xFF` 或全 `0x00` | 从机未应答；寄存器地址错；读前没写寄存器地址或没发重复起始；上拉缺失 | 先读 WHO_AM_I；确认写地址/读地址字节；用逻辑分析仪看 ACK 与 Sr |
| SPI 读回恒为 `0xFF` | CS 未拉低或接错；MISO 未接/从机未上电；模式错；只写命令没发哑元 | 查 CS/MISO；用模式 0；读操作补 `0xFF` 哑元 |
| SPI 数据整体移一位或高低半字节颠倒 | CPOL/CPHA 配错；CS 在字节间拉高；时钟太快 | 两端统一模式；CS 覆盖完整事务；降时钟并缩短线 |
| Flash 写后读回仍是 `0xFF` | 漏发 `0x06` 写使能；没先擦除；跨 256 B 页边界；未等 `BUSY` | 按“写使能→编程→等 BUSY→回读”流程；按页对齐 |
| Flash 读 ID 正常但读数据错 | 24 位地址发错；用 `0x0B` 却没发哑元；读命令后 CS 提前拉高 | 核对地址三字节；`0x03` 无需哑元、`0x0B` 需要 1 个哑元；保持 CS |
| TFT 白屏或只亮背光 | RST 时序不足；DC 接反；初始化缺命令；CS 未选中 | 复位低 20 ms、高 120 ms；DC=0 命令/1 数据；补厂商初始化；查 CS |
| TFT 花屏、偏色、方向错误 | 像素高低字节反；RGB565 格式不对；MADCTL 方向/BGR 位错；窗口越界 | 高字节先发；`0x3A=0x55`；调整 `0x36`（0x48/0x28/0xE8）；核对 0x2A/0x2B |
| 挂上屏后 I2C 传感器异常 | 共用电源被屏电流拉低；排线过长；地线回流；SPI 时钟串扰 | 屏与传感器分开供电并共地；加去耦；缩短排线；降低 SPI 时钟 |
| I2C 能读单字节，连续读多字节时最后一字节错位 | 主机在最后一个字节回了 ACK 而非 NACK，或 STOP 前多给了时钟 | 最后一个字节回 NACK 再 STOP；用逻辑分析仪看每个字节的第 9 位 |
| 多模块挂同一条 I2C，读数偶发随机错误 | 模块上拉并联导致阻值过小/灌电流超标；地址冲突；总线电容过大 | 只保留一处公共上拉；逐块确认地址；降速、缩短排线或加 TCA9548A 分通道 |
| SPI 从机偶发不响应或数据错位 | CS 未在首个时钟前拉低或提前释放；软件片选未置 `SSM`+`SSI`；时钟超限 | CS 覆盖完整事务并等 `BSY` 清零；软件片选用 `SSM=SSI=1`；降时钟、缩短走线 |
| 屏幕能显示但整屏刷新很卡 | 每个像素都单独拉/放 CS 或逐字节等 `BSY`；刷新数据量过大 | 命令与窗口在一次 CS 内完成；像素流连续发送；只刷变化区域或改用 16 行条带 |

### 排错命令与定位步骤

1. **先量静态电平，别急着看代码**：断电查 SCL/SDA 对 GND 是否短路；上电后量 SCL、SDA 空闲应为 3.3 V 左右，CS 空闲为高，SCK 空闲按模式为低（模式 0/1）或高（模式 2/3）。若 SDA 常低，优先查上拉缺失、地址冲突或从机死锁；若从机没供电，查 VCC 与 GND，不要用 MCU 的 3.3 V 直接带大电流屏。

2. **逻辑分析仪抓一次事务**：I2C 周期 2.5 µs（400 kHz），采样率建议 ≥4 Msps，触发 SDA 下降沿（START），解码器应看到 `S 0xD0 ACK 0x3B ACK Sr 0xD1 ACK ... NACK P`；同时量 SCL 高/低时间与上升时间，检查是否被时钟拉伸。SPI 位宽约 111 ns（9 MHz），采样率建议 ≥50 Msps，触发 CS 下降沿，检查 CPOL/CPHA、CS 建立/保持与 MISO 在采样沿是否稳定。没有分析仪时，示波器看电源纹波、复位与 SCK/CS 也能定位大半问题。

3. **Linux 单板机用 `i2c-tools` 对照**（仅适用于树莓派等带硬件 I2C 的 Linux 主机；确认从机在 3.3 V 下工作）：

   ```bash
   # 按实际总线号替换 1；0x68 应出现在扫描表里
   i2cdetect -y 1
   # 读 WHO_AM_I，期望 0x68
   i2cget -y 1 0x68 0x75
   # 浏览寄存器，检查 0x6B、0x1B、0x1C 等配置是否写入
   i2cdump -y 1 0x68
   ```

   注意：`i2cdetect` 的探测序列会向地址写数据，个别器件或正在运行的系统上可能受干扰，调试时优先在空闲总线上使用。

4. **把“命令序列”逐字节对出来**：SPI 读 JEDEC ID 期望在主机的 MOSI 上看到 `0x9F`，随后 `0xFF` 哑元，MISO 上依次返回 `0xEF`、`0x40`、`0x17`；I2C 读 WHO_AM_I 期望 `S 0xD0 ACK 0x75 ACK Sr 0xD1 ACK 0x68 NACK P`。Flash 写流程则逐条核对：`06` 写使能 → `02` + 24 位地址 + 数据 → `05` 轮询到 BUSY=0 → `03` + 24 位地址回读；任何一步缺了，用状态寄存器 `0x05` 的 WEL（bit1）与 BUSY（bit0）验证。

5. **最小化隔离、降速复现与总线恢复**：只挂一个从机、把 I2C 降到 100 kHz、把 SPI 降到 1–2 MHz，并改用软件 I2C 排除硬件外设问题。先让 WHO_AM_I / JEDEC ID 通过，再逐一加功能；每次只改一个变量，把“改之前/改之后”的波形和日志都留下。若总线锁死，软件 I2C 可先补 9 个 SCL 脉冲再发 STOP；代码可复用程序一里的宏：

   ```c
   /* i2c_bus_recover —— 软件 I2C 总线锁死恢复：补 9 个 SCL 脉冲再发 STOP
    * 前提：PB6=SCL、PB7=SDA 已按程序一配成通用开漏；i2c_delay()/SCL_*/SDA_* 宏同前。 */
   static void i2c_bus_recover(void)
   {
       SDA_H(); SCL_H(); i2c_delay();
       for (int i = 0; i < 9; i++) {      /* 让从机把当前字节的剩余位发完 */
           SCL_L(); i2c_delay();
           SCL_H(); i2c_delay();
       }
       SCL_L(); i2c_delay();              /* 先把 SCL 拉低，再拉低 SDA，准备发 STOP */
       SDA_L(); i2c_delay();
       SCL_H(); i2c_delay();              /* SCL 高时释放 SDA，构成 STOP */
       SDA_H(); i2c_delay();
   }
   ```

   期望：恢复后重新读 WHO_AM_I 能成功；若仍失败，回到第 1 步查上拉、供电与地址，而不是反复复位。

### 工程实践建议

- **上拉统一规划**：原理图上标明 I2C 上拉位置与阻值，整条总线只留一处公共上拉；模块自带 4.7 kΩ 上拉能拆则拆，或按总线电容与速率重新选值。长排线先降速，必要时加 I2C 缓冲器/中继器，多颗同地址器件用 TCA9548A 分通道。
- **维护地址表**：把每个器件的 7 位地址、AD0/SDO 接法、所在总线写进 `docs/pinmap.md`；新加器件先查冲突，再画板。驱动里用宏定义地址，不要散落魔数。
- **驱动接口统一**：I2C/SPI 读写函数返回错误码、带超时与重试次数；上电自检先读 WHO_AM_I/JEDEC ID，失败时打印“地址 + 上拉 + 供电”的提示，而不是静默返回。RTOS 下用互斥量包住整次事务，不要逐字节加锁。
- **软件 I2C 的延时要标定**：`i2c_delay()` 的循环次数随优化等级与 Flash 等待周期变化，改 `-O0/-O2` 后要重新用逻辑分析仪量 SCL 频率；忙等期间尽量不关中断，必须关时只包几个微秒。
- **SPI 时序留余量**：软件片选下把 `SSM` 与 `SSI` 都置 1；CS 在首个时钟前拉低、最后一个字节 `BSY` 清零后再拉高；量产时钟比手册上限留 30%–50% 余量，长线再降。读命令注意 `0x03` 无哑元、`0x0B` 有 1 个哑元。
- **Flash 的可靠性设计**：写前擦、按页对齐、写后回读校验；配置与日志分区，元数据用双页交替写 + CRC；不在高频路径反复擦同一扇区；掉电测试要覆盖“擦到一半”和“写元数据到一半”。
- **屏幕刷新分层**：初始化序列用表格驱动并标注模组差异；整屏刷新放低优先级任务或分条带，控制/通信任务不被 0.14 s 的 SPI 传输拖住；颜色字节序、BGR 位与扫描方向做成可配置项。

## 实战小任务

**目标（约 30 分钟）**：用逻辑分析仪看懂一次 MPU6050 读事务，跑通 W25Q64 的“读 ID → 擦除 → 页编程 → 回读校验”，并亲手制造上拉缺失与 SPI 模式错误，记录现象。

**准备**：STM32F103C8 最小系统板、MPU6050 模块、W25Q64 模块、USB-TTL、逻辑分析仪（至少 4 通道，建议 24 Msps 以上）、杜邦线。接线：PB6=SCL、PB7=SDA、PA9=TX；MPU6050 的 AD0 接地（地址 `0x68`）；SPI 使用 PA5=SCK、PA6=MISO、PA7=MOSI、PA4=CS。

**步骤**：

1. **先扫描 I2C 地址**：在程序一的 `i2c_init()` 之后调用下面的扫描函数，串口应打印 `I2C device: 0x68`。若什么都没打印，先量上拉与供电，不要继续后面的步骤。

   ```c
   /* i2c_scan —— 逐个尝试 7 位地址（0x08–0x77），收到 ACK 就打印
    * 依赖程序一里的 i2c_start / i2c_write_byte / i2c_stop 与 i2c_init。 */
   static void i2c_scan(void)
   {
       for (uint8_t a = 0x08u; a <= 0x77u; a++) {
           i2c_start();
           int nack = i2c_write_byte((uint8_t)(a << 1));
           i2c_stop();
           if (nack == 0) printf("I2C device: 0x%02X\r\n", a);
       }
   }
   ```

2. **抓一次 14 字节读事务**：烧录程序一，逻辑分析仪采样率 ≥4 Msps，触发 SDA 下降沿，I2C 解码器看 `S 0xD0 ACK 0x3B ACK Sr 0xD1 ACK` 后跟 14 个数据字节，最后一个字节后是 NACK 与 STOP；量 SCL 频率约 100 kHz。对照图 6-1，确认数据只在 SCL 低电平期间变化。
3. **上拉故障**：把 MPU6050 模块的上拉跳线断开（或换成 100 kΩ），重新上电，串口应打印 `MPU6050 not found ...`；用逻辑分析仪/示波器看 ACK 消失、上升沿变缓。恢复上拉后重试，确认能读回 WHO_AM_I。
4. **跑通 W25Q64**：烧录程序二，串口应输出 `JEDEC ID: EF4017`、`sector 0 erased` 与 `readback: 10 11 12 ... 1F -> OK`；用逻辑分析仪确认 CS 覆盖整次事务，看到 `06`、`02`、`05`、`03` 命令与 24 位地址。
5. **故障注入一：SPI 模式错**：把 `SPI1->CR1` 配成模式 1（`CPHA=1`），重新烧录；ID 很可能变成 `FFFFFF` 或整体错位（如 `DE 80 2F` 一类）。恢复模式 0，确认 ID 回来。
6. **故障注入二：跨页写**：把页编程起始地址改为 `0x0000FC`、写入 8 字节（跨越 256 字节页边界），回读会发现后半段回卷到页首、覆盖了原有数据；改回页内地址并重新擦写，确认恢复。

**预期输出**（示例）：

```text
embedded-06 I2C + MPU6050
I2C device: 0x68
WHO_AM_I=0x68, range: accel +-2g, gyro +-250dps
accel mg: ax=500 ay=-20 az=866
gyro mdps: gx=1000 gy=0 gz=0
temp: 26.53 C
```

```text
embedded-06 SPI1 + W25Q64 (mode 0, 9 MHz)
JEDEC ID: EF4017 (expect EF4017)
sector 0 erased
readback: 10 11 12 ... 1F -> OK
```

**验收标准**：

- 扫描能发现 `0x68`，WHO_AM_I 为 `0x68`，三轴数据与温度按周期打印且随姿态变化；
- 逻辑分析仪能指出 START、写地址、ACK、Sr、读地址、14 字节数据、最后一字节 NACK 与 STOP；
- 去掉上拉后能复现读失败，恢复后能自愈，说明你理解“先量电平再查代码”；
- W25Q64 完成擦除、16 字节页编程与回读一致，ID 为 `EF4017`；跨页写能复现覆盖现象并解释；
- 能对着波形说明 CS、DC 与 `0x2A/0x2B/0x2C` 的作用；知道为什么整屏刷新在 F1 上要分块。

**扩展**：把软件 I2C 换成硬件 I2C 并对比 CPU 占用；加 TCA9548A 挂两颗同地址的 MPU6050；给 I2C 事务加互斥量供多任务共享；给 W25Q64 加 CRC32 回读校验与“元数据双页交替写”；用 ILI9341 实现 `fill_rect` 与局部刷新并测整屏/局部耗时。

## 本章小结

- I2C 是开漏加“线与”的总线：上升时间由上拉与总线电容决定，400 kHz 要 ≤300 ns；上拉要同时满足上升时间、灌电流（≤3 mA）与总线电容（≤400 pF），多个模块的 4.7 kΩ 不能全并联；START/STOP 是 SCL 高时 SDA 的跳变，数据只在 SCL 低时改变，第 9 个时钟是 ACK/NACK，读最后一字节由主机回 NACK。
- 7 位地址加读写位组成地址字节：MPU6050 为 `0x68`，写 `0xD0`、读 `0xD1`；读寄存器用重复起始，保证事务连续；上电先读 WHO_AM_I 再写配置。
- 软件 I2C 灵活、可控、易调试但占 CPU；硬件 I2C 省 CPU、支持仲裁与时钟拉伸，但要处理状态机与异常恢复；总线锁死用 9 个 SCL 脉冲 + STOP 或关/开 `PE`。
- SPI 四模式由 CPOL/CPHA 决定，模式 0/3 最常用；全双工交换意味着读数据必须写哑元；片选必须覆盖完整事务并在 `BSY` 清零后释放，软件片选记得 `SSM`+`SSI`。
- W25Q64 遵守“写使能 → 编程/擦除 → 等 BUSY → 回读”，且只能 1→0、按页/扇区对齐；ILI9341 靠 DC 区分命令与数据，窗口加 `0x2C` 后流式送 RGB565 像素，F1 上要局部刷新或分条带。
- 选型看设备数量、带宽与距离：低速多设备用 I2C，高速板内用 SPI，点对点模块与调试用 UART，远距离多节点用 RS-485/CAN。

## 动手练习与思考题

1. **上拉与上升时间**：总线电容 150 pF，要跑 400 kHz 快速模式。若用 4.7 kΩ 上拉，上升时间是多少？能否满足？若改用 2.2 kΩ 呢？若总线电容升到 300 pF，2.2 kΩ 还够吗？此时如何选阻值并校验灌电流？

<details>
<summary>参考答案与解题思路</summary>

$t_r = 0.8473 R_p C_b$。150 pF、4.7 kΩ：$t_r \approx 597\ \text{ns}$，超过快速模式的 300 ns，只能降到 100 kHz（≤1000 ns）。2.2 kΩ：$t_r \approx 280\ \text{ns}$，满足，灌电流约 $(3.3-0.4)/2200 \approx 1.3\ \text{mA} < 3\ \text{mA}$。电容 300 pF 时 2.2 kΩ 的 $t_r \approx 559\ \text{ns}$ 又不满足；要压到 300 ns 内需 $R_p \le 300\,\text{ns}/(0.8473 \times 300\ \text{pF}) \approx 1.18\ \text{k}\Omega$，取 1 kΩ 得 $t_r \approx 254\ \text{ns}$，灌电流约 2.9 mA，已贴近上限。更稳妥是减少挂载、缩短走线或降到 100 kHz；必须 400 kHz 时可加总线缓冲器分段降低电容。

</details>

2. **MPU6050 量程与换算**：±2 g 量程下读到 `AX = 4096`、`AZ = 14189`，对应多少 g、多少 m/s²？倾角是多少？若实际加速度达到 3 g，会怎样？应改哪个寄存器、量程与灵敏度变成多少？此时原来 0.5 g 的读数（换算成新量程的原始码）是多少？

<details>
<summary>参考答案与解题思路</summary>

$4096/16384 = 0.25\ \text{g} \approx 2.451\ \text{m/s}^2$；$14189/16384 \approx 0.866\ \text{g}$，倾角 $\theta = \arctan(0.25/0.866) \approx 16.1^\circ$。

±2 g 量程满码约对应 2 g，3 g 会饱和削顶；应把 `0x1C` 的 `AFS_SEL` 改为 `1`（写 `0x08`），量程 ±4 g、灵敏度 8192 LSB/g，此时 0.5 g 对应 4096 码。灵敏度减半即分辨率减半，换来动态范围；若既要 3 g 又要分辨率可选 ±8 g 并多次平均。

</details>

3. **SPI 模式与屏幕带宽**：W25Q64 发 `0x9F` 后主机读到 `0xEF 0x40 0x17`，说明什么？若把 SPI 配成模式 1（CPOL=0、CPHA=1），最可能看到什么现象？ILI9341 整屏 240×320、RGB565，在 9 MHz SPI 下理论刷新时间是多少？若只刷新一个 100×20 的数值区域，传输时间约多少？为什么 F1 上不建议用整屏帧缓冲？

<details>
<summary>参考答案与解题思路</summary>

`EF 40 17` 是 Winbond W25Q64 的 JEDEC ID（厂商 `EF`、类型 `40`、容量 `17` 即 64 Mbit），说明片选、MISO、模式 0 与时钟都正常。

模式 1 在第二个边沿采样，与主机按模式 0 的时序不匹配，数据会整体错位一位，ID 往往变成 `DE 80 2F` 之类或全 `FF`；W25Q64 支持模式 0/3，不能靠从机自适应。

整屏 240×320×2 = 153,600 字节 = 1,228,800 位，9 MHz 下约 0.136 s（约 7 帧/s，未计命令开销）；100×20 区域 4000 字节 = 32,000 位，约 3.6 ms。F1 只有 20 KB RAM，整屏帧缓冲需 150 KB，放不下；应流式写屏或分条带缓冲（16 行约 7.5 KB），只刷新变化区域。

</details>

4. **多设备总线规划**：一块板要接 5 个 I2C 传感器（每个模块自带上拉 4.7 kΩ、7 位地址各不相同）、1 个 ILI9341 屏幕、1 个 UART 蓝牙模块。请给出总线划分、上拉处理与片选/引脚安排；若某传感器读不到，写出排查顺序。若 5 个模块的上拉全部并联，等效电阻与灌电流是多少，会有什么问题？

<details>
<summary>参考答案与解题思路</summary>

5 个传感器可挂同一条 I2C，地址提前确认，冲突时用 TCA9548A 分通道；SPI 屏独占 SPI1（PA4 作 CS，DC/RST 另占 GPIO），蓝牙接 USART2，注意别与 TFT 的 RST/DC 冲突。5 个 4.7 kΩ 上拉并联等效 940 Ω，灌电流约 $(3.3-0.4)/940 \approx 3.09\ \text{mA}$，超过 3 mA 规范，且增加功耗与低电平抬升；应保留一个公共上拉（2.2–4.7 kΩ 按电容与速率选），拆掉其余模块上的上拉或换大阻值。

排查顺序：①量 VCC、GND 与 SCL/SDA 空闲电平；②确认 7/8 位地址与 AD0；③用逻辑分析仪看 START、地址字节与第 9 个时钟 ACK；④检查是否总线锁死，补 9 个 SCL 脉冲；⑤只挂该模块排除地址/上拉干扰；⑥检查软件 I2C 时序与 GPIO 开漏模式；⑦最后怀疑器件损坏。

</details>
