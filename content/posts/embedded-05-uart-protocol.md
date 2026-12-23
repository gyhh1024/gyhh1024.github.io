---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 5
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 05 · UART 串口通信与自定义协议帧
summary: 拆解 UART 帧格式与波特率误差，对比轮询/中断/DMA 收发，实现环形缓冲、printf 重定向与带 CRC16 的自定义协议帧解析状态机。
---

## 本章目标与前置知识

串口大概是嵌入式开发中最先点亮的外设：两根线、一个 `printf`，就能看到系统在做什么。但把串口真正用进产品，问题会立刻具体起来：115200 下每字节约 87 µs，主循环稍一耽搁就溢出；偶发乱码究竟源于波特率、地线还是缓冲区；连着发两帧，解析器却把第二帧的帧头当成第一帧的负载。串口的难点不在“会发一个字节”，而在于把**位时序、缓冲、协议边界与错误恢复**连成一条不丢数据的链路。

阅读并完成本章练习后，你应当能够：

- 画出 8N1 帧并解释起始位、数据位、校验位、停止位与低位先发，按 `f_PCLK` 计算 `BRR` 与实际波特率误差，判断 ±2% 容限是否满足。
- 比较轮询、中断、DMA 三种收发方式的 CPU 开销与适用场景，正确使用 RXNE、TXE、TC、IDLE、ORE 等标志。
- 实现单生产者单消费者环形缓冲，解释 head/tail 的原子性与溢出策略。
- 把 `printf` 重定向到串口，说明 newlib `_write` 与 Keil `fputc` 的差异以及重入、浮点格式化的代价。
- 设计带帧头、长度、命令、负载与 CRC16 的协议帧，写出解析状态机并处理粘包、半包、超时和错误重同步。
- 用 Python 上位机自动收发和统计，按现象快速定位乱码、丢字节与校验失败。

**前置知识**：第 2 章的 GPIO 复用与时钟树；第 3 章的 NVIC 中断优先级；第 4 章的 DMA 基本概念；C 语言的指针、结构体与位运算；了解十六进制、奇偶校验与 CRC 的基本含义。示例以 STM32F103C8（F1，72 MHz）为主，USART1 挂 APB2（72 MHz）、USART2/3 挂 APB1（36 MHz）；F4 的 USART1/6 挂 APB2（84 MHz）、USART2/3 挂 APB1（42 MHz），并支持 8 倍过采样（`OVER8`）。

## UART 帧格式与波特率误差

### 一帧的结构与接收采样

UART 是异步接口，没有共享时钟线，收发双方靠预先约定的波特率各自计时。线路空闲时为高电平；一帧从**起始位**（拉低 1 位）开始，随后是 5–9 位数据（低位先发，LSB first）、可选校验位和 1/1.5/2 位停止位（高电平）。最常用的 8N1：1 位起始 + 8 位数据 + 无校验 + 1 位停止，共 10 位。115200 波特率下每位持续

$$T_{\text{bit}} = \frac{1}{115200} \approx 8.68\ \mu\text{s}$$

一帧约 86.8 µs，理论上限约 11.5k 帧/s、有效载荷 11.5 kB/s。8N1 的载荷效率是 $8/10 = 80\%$，加偶校验后是 $8/11 \approx 72.7\%$；这也是为什么高速日志更愿意用 921600 或干脆走 USB。

接收端通常以 16 倍波特率采样（F1 固定 16 倍，F4 可把 `OVER8` 置 1 改成 8 倍）：检测到起始位下降沿后，在起始位中点确认，之后每 16 个采样时钟推进一位，在每位的中部取第 8、9、10 个采样点做多数表决。这样即使线路有毛刺，也能采到稳定值。

```svg
<!-- caption: 图 5-1：8N1 帧结构、位中心采样点与波特率误差的累积 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch5-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">8N1 帧：数据低位先发，接收端在每个位的中心采样</text>

  <!-- 帧波形 -->
  <text x="40" y="74" font-size="10" fill="var(--svg-muted)">空闲为高</text>
  <text x="212" y="74" font-size="10" fill="var(--svg-ink)">数据 0x55：D0..D7 = 1 0 1 0 1 0 1 0（LSB 先发）</text>
  <path d="M 40 88 H 130 V 140 H 176 V 88 H 222 V 140 H 268 V 88 H 314 V 140 H 360 V 88 H 406 V 140 H 452 V 88 H 498 V 140 H 544 V 88 H 760"
        fill="none" stroke="var(--svg-teal)" stroke-width="2.5" stroke-linejoin="round"/>
  <text x="153" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">起始</text>
  <text x="199" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D0</text>
  <text x="245" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D1</text>
  <text x="291" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D2</text>
  <text x="337" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D3</text>
  <text x="383" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D4</text>
  <text x="429" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D5</text>
  <text x="475" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D6</text>
  <text x="521" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">D7</text>
  <text x="567" y="160" text-anchor="middle" font-size="10" fill="var(--svg-ink)">停止</text>

  <!-- 采样点 -->
  <g stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3">
    <line x1="153" y1="78" x2="153" y2="150"/>
    <line x1="199" y1="78" x2="199" y2="150"/>
    <line x1="245" y1="78" x2="245" y2="150"/>
    <line x1="291" y1="78" x2="291" y2="150"/>
    <line x1="337" y1="78" x2="337" y2="150"/>
    <line x1="383" y1="78" x2="383" y2="150"/>
    <line x1="429" y1="78" x2="429" y2="150"/>
    <line x1="475" y1="78" x2="475" y2="150"/>
    <line x1="521" y1="78" x2="521" y2="150"/>
    <line x1="567" y1="78" x2="567" y2="150"/>
  </g>
  <g fill="var(--svg-accent)">
    <circle cx="153" cy="114" r="3"/><circle cx="199" cy="114" r="3"/><circle cx="245" cy="114" r="3"/>
    <circle cx="291" cy="114" r="3"/><circle cx="337" cy="114" r="3"/><circle cx="383" cy="114" r="3"/>
    <circle cx="429" cy="114" r="3"/><circle cx="475" cy="114" r="3"/><circle cx="521" cy="114" r="3"/>
    <circle cx="567" cy="114" r="3"/>
  </g>
  <text x="40" y="180" font-size="10" fill="var(--svg-muted)">虚线为采样时刻（每位中点）：起始位中点对齐后，每隔 16 个采样时钟推进一位，取 8/9/10 三点多数表决。</text>

  <!-- 误差累积图 -->
  <rect x="40" y="196" width="720" height="152" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="56" y="217" font-size="11" font-weight="700" fill="var(--svg-ink)">误差累积：采样偏移 = (位序号 + 0.5) × 相对误差；超出 ±0.5 位必然出错</text>
  <rect x="100" y="226" width="560" height="88" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1" stroke-dasharray="4 3"/>
  <line x1="100" y1="270" x2="670" y2="270" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="110" y1="270" x2="650" y2="253" stroke="var(--svg-teal)" stroke-width="2.5"/>
  <line x1="110" y1="269" x2="650" y2="227" stroke="var(--svg-amber)" stroke-width="2.5"/>
  <text x="86" y="274" text-anchor="end" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="86" y="230" text-anchor="end" font-size="10" fill="var(--svg-muted)">+0.5</text>
  <text x="86" y="318" text-anchor="end" font-size="10" fill="var(--svg-muted)">−0.5</text>
  <text x="110" y="326" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="230" y="326" text-anchor="middle" font-size="10" fill="var(--svg-muted)">2</text>
  <text x="350" y="326" text-anchor="middle" font-size="10" fill="var(--svg-muted)">4</text>
  <text x="470" y="326" text-anchor="middle" font-size="10" fill="var(--svg-muted)">6</text>
  <text x="590" y="326" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8</text>
  <text x="684" y="326" font-size="10" fill="var(--svg-muted)">位序号 k</text>
  <text x="670" y="250" font-size="10" fill="var(--svg-teal)">e = 2%：安全</text>
  <text x="670" y="224" font-size="10" fill="var(--svg-amber)">e = 5%：压线</text>
  <text x="56" y="342" font-size="10" fill="var(--svg-ink)">8N1 最坏采样点在第 8 个数据位：8.5e &lt; 0.5 → e &lt; 5.9%；工程上取双方各 ±2%。</text>
</svg>
```

“在每位中点采样”这句话里藏着误差预算。假设发送端实际位宽为 $T_{\text{tx}}$、接收端按 $T_{\text{rx}}$ 计时，令相对误差 $e = (T_{\text{tx}} - T_{\text{rx}})/T_{\text{rx}}$。接收端会在第 $k$ 位的中心，即距离起始沿 $(k+0.5)T_{\text{rx}}$ 处采样，而发送端此时已在 $(k+0.5)T_{\text{tx}}$ 处，二者相差

$$\Delta_k = (k + 0.5)\,e\,T_{\text{rx}}$$

要让采样点仍落在第 $k$ 位内，需要 $|\Delta_k| < 0.5 T_{\text{rx}}$。8N1 的最后一个数据位是第 8 位（从 0 计），代入 $k=8$：

$$|e| < \frac{0.5}{8.5} \approx 5.9\%$$

这是理想上限。实际还要扣除起始沿检测的量化误差（16 倍采样下约 $1/16$ 位）、双方时钟漂移与多数表决点偏移。工程上把**双方各自误差控制在 ±2% 以内**作为安全线：2% 时第 8 位中心偏移 $8.5 \times 0.02 = 0.17$ 位，仍留有大半位余量；5% 时偏移 0.425 位，已经贴着边界，温度漂移一来就会在最高位或校验位出错。“115200 下偶尔最后一个字节错”往往不是玄学，而是误差正好压线。

### 波特率寄存器与误差算例

F1 的波特率由 `USARTx->BRR` 决定，分频系数为：

$$\text{USARTDIV} = \frac{f_{\text{PCLK}}}{16 \times \text{baud}}, \qquad
\text{BRR} = (\text{mantissa} \ll 4) \mid \text{fraction}$$

其中 `mantissa` 是整数部分，`fraction` 是小数部分乘以 16 后四舍五入，范围 0–15。F4 在 `OVER8=1` 时改成除以 8，小数部分只占 3 位，误差分辨率变粗，但把采样率上限抬高了。几个典型算例：

| 时钟 | 目标波特率 | `USARTDIV` | `mantissa` | `fraction` | `BRR` | 实际波特率 | 误差 |
| --- | --- | --- | :---: | :---: | --- | --- | --- |
| 72 MHz（USART1） | 115200 | 39.0625 | 39 | 1 | `0x271` | 115200 | 0.00% |
| 36 MHz（USART2/3） | 115200 | 19.53125 | 19 | 9 | `0x139` | 115015.97 | −0.16% |
| 72 MHz | 9600 | 468.75 | 468 | 12 | `0x1D4C` | 9600 | 0.00% |
| 72 MHz | 921600 | 4.8828 | 4 | 14 | `0x04E` | 923076.92 | +0.16% |
| 84 MHz（F4 USART1） | 115200 | 45.5729 | 45 | 9 | `0x2D9` | 115226.34 | +0.02% |

36 MHz 下 115200 的理想小数是 8.5 个 1/16 步进，取 8 或 9 都会差半个步进，于是得到 ±0.16% 的误差，仍在安全线内。真正需要警惕的是高波特率：921600 时 `USARTDIV` 只有 4.88，分频步进已经很粗，四舍五入带来 0.16% 误差；如果此时 `f_PCLK` 本身来自误差 ±1% 的 HSI，总误差就可能逼近 2%–3%。HSI 在 25 °C 时出厂校准约 ±1%，全温度范围会明显变差；用 HSI 跑高波特率串口前，最好改用外部晶振，或用定时器测频做校准。

两个容易忽略的点：`BRR` 必须在 `UE=1` 之前写好，运行时改波特率要先清 `UE`；F1 的 `USART1` 最高约 4.5 Mbit/s、F4 约 10.5 Mbit/s，超出后 `BRR` 会出现非法分频，高速场景应改用 SPI 或 USB。

## 轮询、中断与 DMA：三种收发方式

把上面那帧变长再算一笔账：115200 下持续收流时每 86.8 µs 来一个字节；用轮询等 `RXNE`，CPU 几乎全程空转，10 kB/s 的连续流就要吃掉约 87% 的 CPU。轮询只适合初始化、命令行或极低速场合。

| 方式 | CPU 开销 | 适用速率/场景 | 实现复杂度 | 主要风险 |
| --- | --- | --- | --- | --- |
| 轮询 | 等待期间 100% 空转 | 初始化、调试、几十 B/s 的慢速交互 | 最低 | 阻塞主循环；数据来了没人读就溢出 |
| 中断 | 每字节约 1–3 µs | 最高约 100–200 kbit/s 的常规协议 | 中 | ISR 过长或被高优先级中断挡住会触发 ORE |
| DMA | 每帧或每半缓冲一次中断 | 线速连续流、日志、大块升级包 | 最高 | 缓冲管理、IDLE 与索引、DMA 通道映射 |

中断收发的核心是 `RXNE`：`USARTx->DR` 收到数据后 `RXNE=1`，若开了 `RXNEIE`，CPU 跳到 `USARTx_IRQHandler`。中断服务函数要做的事只有三件：**读走 `DR` 清标志、把字节放进环形缓冲、尽快返回**。这里最容易出毛病的是 `ORE`（overrun）：上一个字节还没被读走，新字节又移入移位寄存器，`ORE` 置位且可能丢数据。`ORE` 的清除方式是“先读 `SR`，再读 `DR`”，而读 `DR` 同时也清 `RXNE`、`FE`、`NE`、`PE`。所以 ISR 里通常一次读出 `SR`，再读 `DR`，用保存下来的 `SR` 判断标志，避免“为了清 `ORE` 又误吞一个有效字节”。

发送方向有两个标志要区分：`TXE=1` 表示发送数据寄存器空了，可以写下一个字节；`TC=1` 表示移位寄存器也发完了，整帧彻底离开引脚。普通 `printf` 只要等 `TXE` 即可连续塞字节；但如果外接 RS-485 收发器，需要在最后一个字节**真正发完**后切换 DE 方向引脚，就必须等 `TC`，否则会截掉停止位。很多“RS-485 最后一字节总是错”的现场问题，根因就是只等了 `TXE`。

DMA 则把“逐字节进 ISR”变成“按块通知”。F1 的 USART1 使用 DMA1 Channel4（TX）与 Channel5（RX），USART2 使用 Channel7（TX）与 Channel6（RX），USART3 使用 Channel2（TX）与 Channel3（RX），具体以参考手册的 DMA 请求映射表为准；F4 的 USART1 用 DMA2 Stream7（TX）与 Stream2（RX），USART2 用 DMA1 Stream6/Stream5。接收侧常见做法是 DMA 循环模式 + `IDLE` 空闲中断：DMA 一直在往大缓冲写，线路空闲一个帧时间后触发 `IDLE`，CPU 用 `CNDTR` 算出 DMA 已经写了多少字节，交给解析器处理后更新已处理位置。这样每帧只进一次中断，适合变长协议；代价是要处理缓冲区回绕与索引更新。如果采用逐字节 `RXNE` 中断，就不要再开 `IDLEIE`：清 `IDLE` 标志同样需要“读 SR 再读 DR”，很容易和 `RXNE` 的读 `DR` 抢字节。两种方案选一种，别叠加。

## 环形缓冲与 printf 重定向

### 单生产者单消费者环形缓冲

中断与主循环之间传递字节，标准结构是环形缓冲（ring buffer）：ISR 只写 `head`，主循环只写 `tail`，缓冲区满时丢弃并计数，空时返回失败。长度取 2 的幂，可以用位掩码代替取模。实现上有一个必须讲清楚的细节：`volatile` 只要求编译器每次访问都去内存读，**并不保证内存访问顺序**。生产者必须先写完数据、再更新 `head`；如果不加屏障，编译器或总线可能让 `head` 的写入先可见，消费者就会读到尚未写完的旧数据。Cortex-M 上在更新索引前加 `__DMB()`（CMSIS 内存屏障），即可保证先后顺序。

```c
/* uart_ring.c —— STM32F103C8（F1）：USART1 中断收发 + 环形缓冲 + printf 重定向
 * 编译：与 main.c 一起加入工程；PA9=TX、PA10=RX，115200 8N1，72 MHz。 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"

#define RB_SIZE 256u
#define RB_MASK (RB_SIZE - 1u)

static volatile uint16_t s_head, s_tail;   /* 只由 ISR / 主循环各自修改 */
static uint8_t s_buf[RB_SIZE];
static volatile uint32_t s_overrun;        /* 硬件 ORE 次数 */
static volatile uint32_t s_dropped;        /* 软缓冲满丢弃次数 */

int rb_available(void) { return (int)((s_head - s_tail) & RB_MASK); }
uint32_t uart_overrun_count(void) { return s_overrun; }
uint32_t uart_dropped_count(void) { return s_dropped; }

static void rb_push(uint8_t b)
{
    uint16_t next = (uint16_t)((s_head + 1u) & RB_MASK);
    if (next == s_tail) { s_dropped++; return; }   /* 满：丢弃新字节 */
    s_buf[s_head] = b;
    __DMB();                                       /* 数据先于 head 可见 */
    s_head = next;
}

int rb_pop(uint8_t *out)
{
    if (s_tail == s_head) return -1;
    *out = s_buf[s_tail];
    __DMB();
    s_tail = (uint16_t)((s_tail + 1u) & RB_MASK);
    return 0;
}

void USART1_IRQHandler(void)
{
    uint16_t sr = USART1->SR;
    if (sr & (USART_SR_RXNE | USART_SR_ORE)) {
        uint8_t b = (uint8_t)USART1->DR;           /* 一次读 DR：清 RXNE 与 ORE */
        if (sr & USART_SR_RXNE) rb_push(b);
        if (sr & USART_SR_ORE) s_overrun++;
    }
}

void uart_init(uint32_t baud)
{
    RCC->APB2ENR |= RCC_APB2ENR_USART1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;                            /* 读回，确保时钟已开 */
    /* PA9：复用推挽 50 MHz（0xB）；PA10：浮空输入（0x4） */
    GPIOA->CRH = (GPIOA->CRH & ~0xFF0u) | 0x4B0u;
    USART1->BRR = (uint32_t)((72000000ull + baud / 2u) / baud);
    USART1->CR1 = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE | USART_CR1_RXNEIE;
    NVIC_SetPriority(USART1_IRQn, 6);
    NVIC_EnableIRQ(USART1_IRQn);
}

void uart_putc(uint8_t c)
{
    while (!(USART1->SR & USART_SR_TXE)) { }
    USART1->DR = c;
}

void uart_write(const char *p, int n)
{
    for (int i = 0; i < n; i++) uart_putc((uint8_t)p[i]);
}

#if defined(__GNUC__)
int _write(int fd, char *ptr, int len)             /* newlib / newlib-nano */
{
    (void)fd;
    uart_write(ptr, len);
    return len;
}
#else
int fputc(int ch, FILE *f)                         /* Keil MDK（勾选 Use MicroLIB） */
{
    (void)f;
    uart_putc((uint8_t)ch);
    return ch;
}
#endif
```

预期结果：初始化后 `printf("ring ready, size=%u\r\n", RB_SIZE);` 在终端看到 `ring ready, size=256`；用串口助手以 115200 连续发送 1 kB 数据且主循环持续 `rb_pop`，`uart_dropped_count()` 与 `uart_overrun_count()` 均为 0。若主循环故意休眠 30 ms 再消费，按 115200 算约 346 个字节到达，超过 255 字节容量，`s_dropped` 会开始增长——这正是缓冲区大小要按“最长阻塞时间 × 线速”核算的原因。

`USART1->BRR = (72000000 + baud/2)/baud` 这个写法并不是“只对整除有效”：`BRR` 本身就是 `USARTDIV` 的 16 倍，也就是 $f_{\text{PCLK}}/\text{baud}$ 四舍五入到整数，所以它对不能整除的波特率同样适用。36 MHz 下配 115200 会得到 313 = `0x139`，与上表一致。前提是 16 倍过采样且结果不超过 16 位；若改用 `OVER8`，分频关系变成除以 8，需要另算。

### printf 重定向与重入

不同工具链的重定向入口不同：GCC + newlib 走 `_write`，Keil MDK 走 `fputc`，IAR 走 `__write`。newlib 的 `printf` 默认可能带缓冲，`_write` 不一定每输出一个字符就被调用；如果希望日志立刻出现，早在 `main` 里调用 `setvbuf(stdout, NULL, _IONBF, 0)`，或者确保每条日志以换行结尾并调用 `fflush`。浮点也是坑：newlib-nano 默认不链接浮点格式化，`printf("%f", x)` 需要加链接选项 `-u _printf_float`，代价是几 KB Flash 与更多栈；在 20 KB RAM 的 F1 上，能用整数毫伏/千分比表示就尽量别用 `%f`。

重入问题必须单独强调。`printf` 内部共享 `stdout` 的文件位置与格式化缓冲，标准并不保证线程安全；`_write` 与 `uart_putc` 也没有加锁。裸机下如果主循环和中断都调用 `printf`，轻则两段字符交错，重则栈溢出；RTOS 下两个任务同时 `printf` 会把帧搅在一起。工程做法是：**ISR 里绝不调用 `printf`**，需要日志就写入环形缓冲；任务里用互斥量包住 `printf`，或先用 `vsnprintf` 格式化到本地缓冲，再整段发送。还要注意 `uart_putc` 在等待 `TXE` 时可能阻塞几毫秒，别在临界区或高优先级中断里调用。

## 自定义协议帧与 CRC16

### 帧格式设计

点对点的字节流没有天然边界，协议层必须自己回答三个问题：**一帧从哪开始、到哪结束、数据是否可信**。常见方案有长度字段、定界符加转义（如 HDLC 的 `0x7E`/`0x7D`）、COBS 等。本节的协议采用“固定帧头 + 长度 + 命令 + 负载 + CRC16”：

| 字段 | 长度 | 说明 |
| --- | :---: | --- |
| 帧头 | 2 B | 固定 `0xAA 0x55`，用于从任意字节流中寻找起点 |
| `LEN` | 1 B | 负载长度，0–64；也间接决定整帧长度 |
| `CMD` | 1 B | 命令号；请求用 `0x01`–`0x7F`，应答用 `0x80` 以上 |
| `PAYLOAD` | `LEN` B | 数据，多字节字段的字节序由命令定义 |
| `CRC16` | 2 B | 对 `LEN..PAYLOAD` 计算，低字节先发 |

因为已有长度字段，负载里即使出现 `0xAA 0x55` 也不会被误当作帧头；只有帧头、长度或 CRC 被破坏时才会失步，此时靠 CRC 失败和超时重新同步。有长度字段时无需字节填充，协议更简单、开销更小；只有在无长度字段的定界符方案中才需要转义。

校验选 CRC-16/CCITT-FALSE：生成多项式 `0x1021`，初值 `0xFFFF`，输入输出不反射，结果异或 `0x0000`。它的标准校验串 `"123456789"` 结果为 `0x29B1`，写测试向量时用这个值对一下，能立刻发现多项式、初值或字节序写错。CRC 比“所有字节求和取反”强在能发现字节交换、成对错误与大部分突发错误；8 位累加和连 `[0x01, 0x02]` 与 `[0x02, 0x01]` 都区分不了，16 位 CRC 对随机错误的漏检概率约 $2^{-16}$。对可靠性要求更高的场景可换 CRC-32，或增加序号与应答重传。

按上述规则，几个可直接用于联调的帧如下（CRC 在 `LEN..PAYLOAD` 上计算，低字节先发）：

| 含义 | 字节序列 |
| --- | --- |
| 开灯（`CMD=0x01`，负载 `01`） | `AA 55 01 01 01 BC D8` |
| 查询状态（`CMD=0x02`，无负载） | `AA 55 00 02 4D 3D` |
| 状态应答（`CMD=0x82`，LED=1、温度 26.50 °C） | `AA 55 03 82 01 1A 32 17 02` |

协议设计阶段就要把**单位、字长、字节序**写进文档：“温度 26.50 °C”用 `1A 32` 表示整数 26、小数 50；若改成 0.1 °C 定点数，只需一个 16 位整数 2650，解析端更好处理。

### 解析状态机：把粘包与半包吃掉

解析器逐字节推进，状态保存在结构体里，因此半包（一帧只到了前半截）不会丢：下次字节到来时从原状态继续。状态依次为：

1. `WAIT_AA`：等帧头首字节；收到 `0xAA` 进入 `WAIT_55`。
2. `WAIT_55`：收到 `0x55` 进入 `LEN`；若又收到 `0xAA` 仍留在 `WAIT_55`（连续两个 `0xAA` 时第二个可能是新帧头），其余字节回到 `WAIT_AA`。
3. `LEN`：检查 `LEN <= 64`；合法则保存并进入 `CMD`，非法则复位并重新找帧头。
4. `CMD`：保存后进入 `PAYLOAD`；`LEN=0` 时直接进 `CRC_L`。
5. `PAYLOAD`：收满 `LEN` 个字节后进入 `CRC_L`。
6. `CRC_L`、`CRC_H`：收齐 16 位校验值后，对 `LEN..PAYLOAD` 重算 CRC 并比较；成功则回调上层，失败则计入错误并清空半包，回到 `WAIT_AA`。
7. 任何状态超过 100 ms 没有新字节，都视为半包超时，复位解析器并丢弃。

“粘包”指一次读到多帧，“半包”指一帧分多次到达，状态机对二者天然兼容：主循环从环形缓冲取字节，一直喂到取空为止；粘包会在一次循环里回调多次，半包则把状态留在 `PAYLOAD` 等下一批。关键是**绝不能假设一次 `rb_pop` 或一次 DMA 结束就是一帧**。

```svg
<!-- caption: 图 5-2：协议帧格式与字节流解析状态机，展示粘包、半包与错误重同步路径 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch5-st-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">协议帧与解析状态机：长度定边界，CRC 判真伪，超时清半包</text>

  <!-- 帧格式 -->
  <rect x="24" y="44" width="752" height="108" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="64" font-size="11" font-weight="700" fill="var(--svg-ink)">帧格式（示例：开灯 AA 55 01 01 01 BC D8）</text>
  <rect x="40" y="74" width="84" height="36" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="82" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">AA 55</text>
  <rect x="132" y="74" width="64" height="36" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="164" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">LEN</text>
  <rect x="204" y="74" width="64" height="36" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="236" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">CMD</text>
  <rect x="276" y="74" width="212" height="36" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="382" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">PAYLOAD（LEN 字节）</text>
  <rect x="496" y="74" width="110" height="36" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="551" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">CRC_L CRC_H</text>
  <text x="82" y="126" text-anchor="middle" font-size="10" fill="var(--svg-muted)">固定 2 B</text>
  <text x="164" y="126" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0–64</text>
  <text x="236" y="126" text-anchor="middle" font-size="10" fill="var(--svg-muted)">命令号</text>
  <text x="382" y="126" text-anchor="middle" font-size="10" fill="var(--svg-muted)">数据，字节序由 CMD 约定</text>
  <text x="551" y="126" text-anchor="middle" font-size="10" fill="var(--svg-muted)">低字节先发</text>
  <text x="620" y="82" font-size="10" fill="var(--svg-ink)">CRC-16/CCITT-FALSE</text>
  <text x="620" y="98" font-size="10" fill="var(--svg-muted)">覆盖 LEN..PAYLOAD</text>
  <text x="620" y="114" font-size="10" fill="var(--svg-muted)">"123456789" → 0x29B1</text>
  <text x="40" y="144" font-size="10" fill="var(--svg-ink)">负载中即使出现 AA 55 也不会被误判：长度字段决定帧尾；失步时靠 CRC 失败与 100 ms 超时重同步。</text>

  <!-- 状态机 -->
  <rect x="24" y="160" width="752" height="184" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="180" font-size="11" font-weight="700" fill="var(--svg-ink)">解析状态机：字节流逐个喂入；半包留在状态里，粘包连续解析</text>

  <g font-size="10">
    <rect x="32" y="194" width="83" height="48" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="73" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">WAIT_AA</text>
    <text x="73" y="230" text-anchor="middle" fill="var(--svg-muted)">等 0xAA</text>

    <rect x="125" y="194" width="83" height="48" rx="6" fill="var(--svg-surface)" stroke="var(--svg-accent)"/>
    <text x="166" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">WAIT_55</text>
    <text x="166" y="230" text-anchor="middle" fill="var(--svg-muted)">等 0x55</text>

    <rect x="218" y="194" width="83" height="48" rx="6" fill="var(--svg-surface)" stroke="var(--svg-teal)"/>
    <text x="259" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">LEN</text>
    <text x="259" y="230" text-anchor="middle" fill="var(--svg-muted)">检查 ≤ 64</text>

    <rect x="311" y="194" width="83" height="48" rx="6" fill="var(--svg-surface)" stroke="var(--svg-teal)"/>
    <text x="352" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">CMD</text>
    <text x="352" y="230" text-anchor="middle" fill="var(--svg-muted)">保存命令</text>

    <rect x="404" y="194" width="83" height="48" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="445" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">PAYLOAD</text>
    <text x="445" y="230" text-anchor="middle" fill="var(--svg-muted)">收 LEN 字节</text>

    <rect x="497" y="194" width="83" height="48" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="538" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">CRC_L</text>
    <text x="538" y="230" text-anchor="middle" fill="var(--svg-muted)">校验低字节</text>

    <rect x="590" y="194" width="83" height="48" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="631" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">CRC_H</text>
    <text x="631" y="230" text-anchor="middle" fill="var(--svg-muted)">比对并复位</text>

    <rect x="683" y="194" width="83" height="48" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <text x="724" y="214" text-anchor="middle" font-weight="700" fill="var(--svg-ink)">回调上层</text>
    <text x="724" y="230" text-anchor="middle" fill="var(--svg-muted)">分发 CMD</text>
  </g>
  <g stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch5-st-arrow)">
    <line x1="115" y1="218" x2="123" y2="218"/>
    <line x1="208" y1="218" x2="216" y2="218"/>
    <line x1="301" y1="218" x2="309" y2="218"/>
    <line x1="394" y1="218" x2="402" y2="218"/>
    <line x1="487" y1="218" x2="495" y2="218"/>
    <line x1="580" y1="218" x2="588" y2="218"/>
    <line x1="673" y1="218" x2="681" y2="218"/>
  </g>

  <g font-size="10">
    <circle cx="43" cy="270" r="3" fill="var(--svg-teal)"/>
    <text x="54" y="274" fill="var(--svg-ink)">入口：主循环从环形缓冲逐字节调用 proto_feed；解析状态保存在 ctx 中，可跨调用延续。</text>
    <circle cx="43" cy="292" r="3" fill="var(--svg-amber)"/>
    <text x="54" y="296" fill="var(--svg-ink)">超时与非法长度：任一状态 100 ms 无新字节，或 LEN &gt; 64 → 丢半包，回到 WAIT_AA。</text>
    <circle cx="43" cy="314" r="3" fill="var(--svg-rose)"/>
    <text x="54" y="318" fill="var(--svg-ink)">CRC 失败：计错并复位；若失败字节恰为 0xAA，直接转入 WAIT_55 当作新帧头。</text>
    <circle cx="43" cy="336" r="3" fill="var(--svg-green)"/>
    <text x="54" y="340" fill="var(--svg-ink)">校验通过：回调并复位；粘包在同一轮 while 中连续回调，半包下一批字节继续。</text>
  </g>
</svg>
```

还有一个边界：CRC 失败的最后一个字节可能正是下一帧的 `0xAA`，所以复位后要检查当前字节是否为 `0xAA`，若是直接转入 `WAIT_55`；否则最坏只多丢一帧帧头。还可以限制连续错误次数，超过阈值后发“重同步请求”或让上位机重发；周期数据丢掉一帧比卡死更重要，超时与错误恢复必须写进状态机。

```c
/* proto.c —— 协议帧与解析状态机（F1/F4 通用，与具体串口无关）
 * 自测：定义 PROTO_SELFTEST 后单独编译运行，可验证下面的预期输出。 */
#include <stdint.h>
#include <string.h>
#include <stdio.h>

#define PROTO_MAX_PAYLOAD 64u
#define PROTO_TIMEOUT_MS  100u

typedef struct {
    uint8_t  cmd;
    uint8_t  len;
    uint8_t  payload[PROTO_MAX_PAYLOAD];
} proto_frame_t;

typedef void (*proto_cb_t)(const proto_frame_t *f);

static uint16_t crc16_ccitt(const uint8_t *p, uint32_t n)
{
    uint16_t crc = 0xFFFFu;
    while (n--) {
        crc ^= (uint16_t)(*p++) << 8;
        for (int i = 0; i < 8; i++)
            crc = (crc & 0x8000u) ? (uint16_t)((crc << 1) ^ 0x1021u) : (uint16_t)(crc << 1);
    }
    return crc;
}

int proto_encode(uint8_t *out, uint8_t cmd, const uint8_t *payload, uint8_t len)
{
    if (len > PROTO_MAX_PAYLOAD) return 0;
    uint8_t n = 0;
    out[n++] = 0xAA; out[n++] = 0x55; out[n++] = len; out[n++] = cmd;
    for (uint8_t i = 0; i < len; i++) out[n++] = payload[i];
    uint16_t crc = crc16_ccitt(out + 2, (uint32_t)len + 2u);  /* 覆盖 LEN..PAYLOAD */
    out[n++] = (uint8_t)(crc & 0xFFu);
    out[n++] = (uint8_t)(crc >> 8);
    return n;
}

typedef enum { ST_AA, ST_55, ST_LEN, ST_CMD, ST_PAYLOAD, ST_CRC_L, ST_CRC_H } pstate_t;

typedef struct {
    pstate_t st;
    uint8_t  len, cmd, idx;
    uint8_t  payload[PROTO_MAX_PAYLOAD];
    uint16_t crc_rx;
    uint32_t last_ms;
    uint32_t frames, crc_err, timeout_err;
} proto_ctx_t;

static void parser_reset(proto_ctx_t *c) { c->st = ST_AA; c->idx = 0; }

void proto_feed(proto_ctx_t *c, uint8_t b, uint32_t now_ms, proto_cb_t cb)
{
    if (now_ms - c->last_ms > PROTO_TIMEOUT_MS && c->st != ST_AA) {
        c->timeout_err++;
        parser_reset(c);
    }
    c->last_ms = now_ms;

    switch (c->st) {
    case ST_AA:
        if (b == 0xAA) c->st = ST_55;
        break;
    case ST_55:
        if (b == 0x55) c->st = ST_LEN;
        else if (b != 0xAA) c->st = ST_AA;
        break;
    case ST_LEN:
        if (b > PROTO_MAX_PAYLOAD) { parser_reset(c); break; }
        c->len = b; c->idx = 0;
        c->st = ST_CMD;
        break;
    case ST_CMD:
        c->cmd = b;
        c->st = (c->len == 0u) ? ST_CRC_L : ST_PAYLOAD;
        break;
    case ST_PAYLOAD:
        c->payload[c->idx++] = b;
        if (c->idx >= c->len) c->st = ST_CRC_L;
        break;
    case ST_CRC_L:
        c->crc_rx = b;
        c->st = ST_CRC_H;
        break;
    case ST_CRC_H: {
        c->crc_rx |= (uint16_t)b << 8;
        uint8_t buf[2 + PROTO_MAX_PAYLOAD];
        buf[0] = c->len; buf[1] = c->cmd;
        memcpy(buf + 2, c->payload, c->len);
        uint16_t calc = crc16_ccitt(buf, (uint32_t)c->len + 2u);
        if (calc == c->crc_rx) {
            proto_frame_t f;
            f.cmd = c->cmd; f.len = c->len;
            memcpy(f.payload, c->payload, c->len);
            c->frames++;
            parser_reset(c);
            if (cb) cb(&f);
        } else {
            c->crc_err++;
            parser_reset(c);
            if (b == 0xAA) c->st = ST_55;      /* 失败字节恰是新帧头 */
        }
        break;
    }
    }
}

#ifdef PROTO_SELFTEST
static void on_frame(const proto_frame_t *f)
{
    printf("RX cmd=0x%02X len=%u", f->cmd, f->len);
    for (uint8_t i = 0; i < f->len; i++) printf(" %02X", f->payload[i]);
    printf("\r\n");
}

int main(void)
{
    proto_ctx_t ctx = {0};
    uint8_t good[] = {0xAA, 0x55, 0x01, 0x01, 0x01, 0xBC, 0xD8};
    uint8_t bad[]  = {0xAA, 0x55, 0x01, 0x01, 0x01, 0xBC, 0xD9};
    /* 模拟半包：先喂前 3 字节，再喂剩余 4 字节；随后喂坏帧，再喂好帧 */
    for (uint32_t i = 0; i < 3; i++) proto_feed(&ctx, good[i], 10u + i, on_frame);
    for (uint32_t i = 3; i < sizeof(good); i++) proto_feed(&ctx, good[i], 10u + i, on_frame);
    for (uint32_t i = 0; i < sizeof(bad); i++) proto_feed(&ctx, bad[i], 100u + i, on_frame);
    for (uint32_t i = 0; i < sizeof(good); i++) proto_feed(&ctx, good[i], 200u + i, on_frame);
    printf("frames=%lu crc_err=%lu timeout=%lu\r\n",
           (unsigned long)ctx.frames, (unsigned long)ctx.crc_err, (unsigned long)ctx.timeout_err);
    return 0;
}
#endif
```

预期输出（`PROTO_SELFTEST`）：第一行是半包拼出的 `RX cmd=0x01 len=1 01`；坏帧 CRC 失败不回调；第三行好帧再次输出同样内容；最后统计 `frames=2 crc_err=1 timeout=0`。修改一个字节或把 CRC 高低字节写反，`crc_err` 会立刻增加，`frames` 归零——把自测跑通再接串口，能省掉一半联调时间。

## 上位机脚本与联调

用串口助手手工发十六进制帧只能验证“能通”；要做自动化测试和长期观察还得靠脚本。下面的 Python 脚本用 `pyserial` 打开端口，实现了与下位机相同的 CRC 与解析逻辑：发送开灯帧、查询状态帧，持续读回校验并打印统计（依赖 `pip install pyserial`）。

```python
# host_uart.py —— 上位机：发送自定义协议帧并解析（Windows COMx，115200 8N1）
import struct
import sys
import time

import serial

def crc16_ccitt(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc

def build_frame(cmd: int, payload: bytes = b"") -> bytes:
    body = bytes([len(payload), cmd]) + payload
    crc = crc16_ccitt(body)
    return b"\xAA\x55" + body + struct.pack("<H", crc)

def parse_stream(buf: bytearray):
    """返回 (已解析帧列表, 剩余字节)；不完整帧留在 buf 里等下一批。"""
    frames = []
    while True:
        start = buf.find(b"\xAA\x55")
        if start < 0:
            del buf[:-1]           # 保留末尾 0xAA，可能是下一帧帧头
            return frames, buf
        if start:
            del buf[:start]
        if len(buf) < 4:
            return frames, buf
        length = buf[2]
        total = 2 + 2 + length + 2
        if len(buf) < total:
            return frames, buf
        raw = bytes(buf[:total])
        body = raw[2:4 + length]
        crc_rx = int.from_bytes(raw[4 + length:], "little")
        if crc16_ccitt(body) == crc_rx:
            frames.append((raw[3], raw[4:4 + length]))
            del buf[:total]
        else:
            del buf[:2]            # CRC 错：丢掉一个帧头继续找

def main(port: str):
    buf = bytearray()
    with serial.Serial(port, 115200, timeout=0.05) as ser:
        ser.write(build_frame(0x01, b"\x01"))       # 开灯
        time.sleep(0.05)
        ser.write(build_frame(0x02))                 # 查询状态
        deadline = time.time() + 3.0
        frames = 0
        while time.time() < deadline:
            buf.extend(ser.read(256))
            got, buf = parse_stream(buf)
            for cmd, payload in got:
                frames += 1
                print(f"RX cmd=0x{cmd:02X} payload={payload.hex(' ').upper()}")
        print(f"total frames={frames}, leftover={len(buf)} bytes")

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "COM3")
```

预期输出类似：

```text
RX cmd=0x81 payload=01
RX cmd=0x82 payload=01 2A 00
total frames=2, leftover=0 bytes
```

联调按固定顺序推进：先 TX/RX 短接做自回环；再测 TX 位宽是否为 8.68 µs；接着用串口助手 HEX 手发查询帧，跑 Python 脚本；最后做每秒 100 帧、连续 10 分钟的压力测试，并故意制造半包与错误 CRC 验证恢复。每一步的预期结果写进测试记录，出问题就能判断是物理层、驱动还是协议边界。

## 完整代码与预期结果

下面把前面的模块拼成一个可交互的终端：PA9/PA10 接 USB-TTL，PC13 接板载 LED（低电平点亮），`main` 每 1 s 打印一次统计；收到 `CMD=0x01` 时按负载设置 LED，收到 `CMD=0x02` 时回复 `CMD=0x82`，负载为 `[LED 状态, 运行秒数低字节, 运行秒数高字节]`。程序复用前面的 `uart_ring.c` 与 `proto.c`（`proto.c` 不要定义 `PROTO_SELFTEST`），把 `rb_pop`、`uart_init`、`uart_putc`、`uart_dropped_count`、`uart_overrun_count` 以及 `proto_frame_t`、`proto_ctx_t`、`proto_feed`、`proto_encode` 的原型分别放进 `uart_ring.h` 与 `proto.h`（`proto.h` 里还需定义 `PROTO_MAX_PAYLOAD`）。代码适用于 STM32F103C8；F4 只需替换时钟、引脚与 DMA/中断映射。

```c
/* main.c —— STM32F103C8（F1）：UART 协议终端 + LED 控制 + 1 s 状态打印 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"
#include "uart_ring.h"
#include "proto.h"

static volatile uint32_t g_ms;
static proto_ctx_t g_ctx;
static uint8_t g_led;                    /* 0=灭，1=亮（PC13 低电平点亮） */

void SysTick_Handler(void) { g_ms++; }

static void systick_init_1ms(void)
{
    SysTick->LOAD = 72000u - 1u;         /* 72 MHz / 1000 */
    SysTick->VAL = 0u;
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk |
                    SysTick_CTRL_TICKINT_Msk | SysTick_CTRL_ENABLE_Msk;
}

static void led_set(uint8_t on)
{
    g_led = on ? 1u : 0u;
    if (g_led) GPIOB->BRR = (1u << 13);  /* 低电平点亮 */
    else       GPIOB->BSRR = (1u << 13);
}

static void on_frame(const proto_frame_t *f)
{
    uint8_t out[PROTO_MAX_PAYLOAD];

    switch (f->cmd) {
    case 0x01:                           /* 设置 LED：payload[0]=0/1 */
        if (f->len == 1u) {
            led_set(f->payload[0] ? 1u : 0u);
            uint8_t n = (uint8_t)proto_encode(out, 0x81, &g_led, 1u);
            for (uint8_t i = 0; i < n; i++) uart_putc(out[i]);
        }
        break;
    case 0x02: {                         /* 查询状态：LED + uptime 秒（小端） */
        uint32_t sec = g_ms / 1000u;
        uint8_t st[3] = { g_led, (uint8_t)(sec & 0xFFu), (uint8_t)((sec >> 8) & 0xFFu) };
        uint8_t n = (uint8_t)proto_encode(out, 0x82, st, 3u);
        for (uint8_t i = 0; i < n; i++) uart_putc(out[i]);
        break;
    }
    default:
        break;                           /* 未知命令：忽略，避免误动作 */
    }
}

int main(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_IOPBEN;  /* LED 所在的 GPIOB */
    (void)RCC->APB2ENR;
    GPIOB->CRH = (GPIOB->CRH & ~(0xFu << 20)) | (0x3u << 20); /* PB13 推挽 50 MHz */
    GPIOB->BSRR = (1u << 13);            /* 默认熄灭 */

    uart_init(115200u);
    systick_init_1ms();
    setvbuf(stdout, NULL, _IONBF, 0);
    printf("embedded-05 uart demo, 115200 8N1\r\n");

    uint32_t last_ms = 0u;
    for (;;) {
        uint8_t b;
        while (rb_pop(&b) == 0) {
            proto_feed(&g_ctx, b, g_ms, on_frame);
        }
        if (g_ms - last_ms >= 1000u) {
            last_ms = g_ms;
            printf("t=%lus rx_frames=%lu crc_err=%lu timeout=%lu drop=%lu ore=%lu\r\n",
                   (unsigned long)(g_ms / 1000u),
                   (unsigned long)g_ctx.frames, (unsigned long)g_ctx.crc_err,
                   (unsigned long)g_ctx.timeout_err,
                   (unsigned long)uart_dropped_count(),
                   (unsigned long)uart_overrun_count());
        }
    }
}
```

预期结果：上电后终端打印 `embedded-05 uart demo, 115200 8N1`，随后每秒一行统计。用 Python 脚本发送开灯帧 `AA 55 01 01 01 BC D8`，板载 LED 亮，脚本收到 `CMD=0x81`、负载 `01` 的应答；发送查询帧 `AA 55 00 02 4D 3D`，收到 `CMD=0x82`、负载形如 `01 2A 00`（LED 亮、运行 42 s）的应答；连续发送 10 分钟、每秒 100 帧后，`crc_err` 与 `timeout` 应为 0，`drop` 与 `ore` 为 0。若 `t=` 行里的 `rx_frames` 不增长，先确认 `proto.c` 是否误开了 `PROTO_SELFTEST`、`rb_pop` 是否在 `uart_init` 之后调用；若 `ore` 增长，检查是否有更高优先级中断长时间关中断。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 终端全是乱码 | 波特率不一致；`BRR` 按错时钟算（USART2/3 是 36 MHz）；HSI 精度差；未共地或 TX/RX 接反 | 双方统一 115200；核对 `f_PCLK`；换外部晶振；共地并交叉 TX/RX |
| 偶发丢字节，`ORE` 增加 | ISR 太长或被高优先级中断/临界区阻塞；环形缓冲太小；主循环处理太慢 | ISR 只入队；提高串口中断优先级；按“最长阻塞 × 线速”扩缓冲；统计 `ore` |
| 数据成片错位，重发后恢复 | 波特率误差逼近 ±2%；线路干扰；未接参考地 | 测实际位宽；降低波特率；缩短线长/加共地；改用差分 RS-485 |
| 首字节丢失 | 发送端只等 `TXE` 就切 RS-485 方向；接收端使能过晚 | 发完等 `TC`；开 `UE` 后再允许发送；RS-485 用 `TC` 切 DE |
| CRC 一直失败 | CRC 覆盖范围不一致（是否含帧头/长度）；高低字节序反了；多项式或初值不是 CCITT-FALSE | 用 `"123456789" → 0x29B1` 对表；联调前先跑 `PROTO_SELFTEST` |
| 粘包时只解析第一帧 | 解析器一次只处理一帧，没在 `while` 里消费到空 | 主循环取到空为止；一帧完成后继续喂剩余字节 |
| `printf` 无输出或卡死 | 未重定向；newlib 缓冲未刷新；`TXE` 永远不置位（时钟/引脚错）；`_write` 签名不匹配 | 用 `_write`/`fputc` 对工具链；`setvbuf` 或 `fflush`；检查时钟与 PA9 |
| 两处日志互相穿插 | 主循环/中断或两个任务同时 `printf`；`_write` 无锁 | ISR 只写环形缓冲；任务用互斥量包住 `printf` 或 `vsnprintf` 后整段发 |
| 上位机收到帧但校验失败 | 上位机帧头搜索未处理 `0xAA` 残留；CRC 端序或覆盖范围不一致 | 两端共用同一份 CRC 测试向量；保留末尾 `0xAA`；逐字节打印比对 |

## 本章小结

- 8N1 一帧 10 位，115200 下每位 8.68 µs；接收端按位中心采样，8N1 的分析容限约 ±5.9%，工程安全线是双方各 ±2%。
- `BRR` 按 `f_PCLK/(16×baud)` 计算，F1 为整数部分加 4 位小数；36 MHz 下 115200 有 −0.16% 误差，高波特率时误差更敏感。
- 轮询会吃满 CPU，中断适合常规速率，DMA 适合线速连续流；`RXNE` 逐字节与 `IDLE+DMA` 二选一，不要叠加。
- 环形缓冲采用单生产者单消费者模型，数据写入与索引更新之间要有 `__DMB()`；缓冲大小按最长阻塞时间乘线速核算。
- `printf` 重定向按工具链选 `_write` 或 `fputc`，注意缓冲、浮点链接与重入；ISR 里只入队不打印。
- 协议帧用“帧头 + 长度 + 命令 + 负载 + CRC16”，CRC 覆盖 `LEN..PAYLOAD`；解析状态机天然处理粘包与半包，必须带超时与错误重同步。

## 动手练习与思考题

1. **波特率误差**：F1 的 USART2 挂 APB1（36 MHz），要配置 57600 波特率。求 `USARTDIV`、最接近的 `BRR`、实际波特率与相对误差；若发送端与接收端都用这个配置，8N1 最后一个数据位的采样偏移是多少？是否安全？

<details>
<summary>参考答案与解题思路</summary>

$\text{USARTDIV} = 36\,000\,000/(16 \times 57600) = 39.0625$，恰好是 39 + 1/16，因此 `mantissa=39`、`fraction=1`，`BRR = (39<<4)|1 = 0x271`，实际波特率 57600，误差 0%。这正是 115200 的一半：36 MHz 下 57600 能整除，而 115200 不能。

双方使用同一时钟源与同一配置，误差为 0，采样偏移为 0，当然安全。若一端换成 72 MHz 的 USART1 配 57600，$72\,000\,000/(16 \times 57600) = 78.125$ 也精确；真正要算误差的是不能整除的情况，如 APB1 上跑 115200 得 −0.16%。

</details>

2. **缓冲与吞吐**：115200 8N1 连续收流，主循环每次处理耗时 25 ms，期间不读环形缓冲。若不能丢字节，缓冲至少多大？若每 100 ms 才有一次 20 ms 的处理窗口，应该用轮询、中断还是 DMA，为什么？

<details>
<summary>参考答案与解题思路</summary>

115200 8N1 每字节 10 位，字节约 86.8 µs，25 ms 内约 $25/0.0868 \approx 288$ 个字节。环形缓冲要能容纳 288 字节且区分空/满，容量至少 512（2 的幂方便掩码），留出余量；若用 256，约在第 22.2 ms 就满了。

若每 100 ms 只有 20 ms 处理窗口，则平均到达约 1152 字节，而 20 ms 内最多挪走约 230 字节——这是“消费能力小于到达速率”，无论轮询、中断还是 DMA 都不可能不丢数据，必须提高平均消费率（缩短处理、分块、把处理搬移到更高优先级任务）或降低波特率、加硬件流控。DMA 只能把“每字节进中断”的开销降下来，不能变出带宽；正确做法是让接收 DMA 持续搬运，处理任务按块消费，并核算“块时间 × 线速 ≤ 缓冲容量”。

</details>

3. **CRC 与协议边界**：把 CRC 改成“8 位累加和”后，负载 `[0x01, 0x02]` 与 `[0x02, 0x01]`、负载 `[0x00, 0x00]` 与 `[0x01, 0xFF]` 是否都能被发现？CRC 覆盖范围若把帧头 `AA 55` 也算进去，解析器在 `CRC_H` 状态应如何修改？若一帧负载最长 64 B、115200 下 8N1，最小超时值如何取？

<details>
<summary>参考答案与解题思路</summary>

8 位累加和：`[0x01,0x02]` 与 `[0x02,0x01]` 的和相同，无法发现字节交换；`[0x00,0x00]` 与 `[0x01,0xFF]` 的和分别为 0 与 0（模 256）也相同，同样无法发现。CRC16 对这两组都会给出不同的校验值（前提是长度与命令字段也参与计算）。这就是为什么校验要选 CRC 而不是简单求和。

若 CRC 覆盖帧头，解析器在 `ST_CRC_H` 计算时应构造包含 `AA 55` 的缓冲，即 `{0xAA, 0x55, len, cmd, payload...}` 再计算，并让 `proto_encode` 从 `out` 起始处计算；两端必须同时改，测试向量随之变化。建议协议文档明确写出覆盖范围，避免一端含帧头、一端不含。

64 B 负载 + 4 B 头/长度/命令 + 2 B CRC = 70 B/帧，115200 8N1 下约 6.1 ms/帧。最小超时至少应大于一帧时间，工程上取 3–5 倍即约 20–30 ms；若允许负载分片，超时还应覆盖最长的分片间隔。超时太短会把正常慢包判死，太长则错误恢复慢。

</details>

4. **printf 重入与调试**：一个系统里，主循环每秒 `printf` 一条日志，USART1 接收中断里也要打印“收到一帧”。直接调用 `printf` 可能出现什么现象？给出两种不改硬件、在 F1 上可落地的修复方案，并说明各自的代价。

<details>
<summary>参考答案与解题思路</summary>

现象：中断打断正在执行的 `printf`，两段字符交错；`stdout` 的缓冲/文件位置被两边同时改写，可能重复、丢字符甚至指针损坏；若 `printf` 内部调用 `malloc`（浮点格式化常见），中断里分配还会破坏堆；中断中等待 `TXE` 会让 ISR 耗时达毫秒级，引发串口 `ORE` 与其他中断延迟。

方案一：ISR 只把“日志事件”写入环形缓冲或置位标志，由主循环/日志任务统一格式化打印；代价是日志略有延迟、要设计队列，好处是 CPU 占用低、时序可控。方案二：用 `vsnprintf` 格式化到 ISR 专用小缓冲再入队，主循环负责发送，避免在 ISR 里等待 `TXE`；也可只翻转调试 GPIO。裸机用 `PRIMASK` 关中断包住整段 `printf` 只适合几十微秒的短输出；RTOS 下用互斥量保护（不能在 ISR 用）。产品代码首选方案一。

</details>
