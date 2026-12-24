---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 8
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 08 · 综合项目：环境监测站与低功耗工程
summary: 把前七章装成一台能长期运行的环境监测站：传感器采集、FreeRTOS 队列上报、低功耗与看门狗、A/B OTA 与 HardFault 定位，附项目结构、构建烧录与验收脚本。
---

## 本章目标与前置知识

前面七章拆开了启动、GPIO、中断、ADC/DMA、UART、I2C/SPI 与 FreeRTOS。现在把它们装回一台能长期运行的设备：接上 DHT11、BMP280 和光敏电阻，按周期采集温湿度、气压与光照，经 RTOS 与队列交给串口上报，由 Python 画曲线；同时考虑电池供电时怎样把电流压到几十微安、程序跑飞时怎样自愈、固件怎样远程升级、出问题怎样用逻辑分析仪和 HardFault 现场定位。本章不再学新外设，而是建立“功耗、可靠性、可维护性”三条工程主线。

阅读并完成本章练习后，你应当能够：

- 能把需求写成可验收条目，画出“采集 → 队列 → 上报 → 上位机”的任务与数据流，并完成 RAM/Flash/电流预算。
- 能独立写出 DHT11 单总线读取、BMP280 强制模式补偿、光敏 ADC 采集，并对每个失败返回可诊断的错误码或哨兵值。
- 能按占空比估算平均电流与电池寿命，在 Standby+RTC 与连续运行+IWDG 两种方案间做取舍，并实测 µA 级睡眠电流。
- 能实现 IWDG 心跳聚合、记录复位原因，并解释 60 s 睡眠与看门狗超时的硬冲突及工程解法。
- 能实现 A/B 双槽 Bootloader 的向量表/CRC32 校验、跳转与试运行回滚，说清 VTOR、MSP、中断与元数据原子写。
- 能用逻辑分析仪、分级日志、HardFault 现场（`EXC_RETURN`/`CFSR`/`HFSR`/`BFAR`）与 `addr2line` 定位故障，并交付可复现的工程与验收脚本。

**前置知识**：第 4 章 ADC；第 5 章 UART 协议；第 6 章 I2C/SPI 与 W25Q64；第 7 章 FreeRTOS 任务、队列、互斥量；第 1 章启动与链接；了解 Flash 擦写、Bootloader 与向量表。示例以 STM32F103C8（F1，72 MHz，64 KB Flash，20 KB RAM）为主，OTA 双槽用 F103CB（128 KB）；F4 差异在文中标注。

## 程序员视角：这章用在哪

这一章对应的是“能把一台设备交出去”的能力：环境监测站只是载体，真正的产品形态是农业大棚节点、冷链温度记录仪、楼宇空气质量面板、仓库资产标签、野外气象站、电池供电的远程采集终端。它们共同的要求不是“能采到数”，而是“连续跑几个月不崩、电池撑得住、坏了能看出来、固件能远程升级、出了问题能定位”。

真实工作中，这类项目最容易在四处翻车：功耗预算只停留在纸面，LDO 和调试器把 µA 级电流抬到 mA；看门狗“定时喂”却不知道任务已经死；OTA 升级时掉电把设备变砖；现场偶发 HardFault 却只看到“又重启了”。所以工程师的日常是：写需求与验收清单、画任务与数据流、算 RAM/Flash/电流预算、用逻辑分析仪和电流计做台架验证、做断电/坏包/回滚演练、读复位原因与 HardFault 现场。工具链上常见 `arm-none-eabi-gcc` + Makefile/CMake、OpenOCD/ST-Link、J-Link、`pyserial`/matplotlib、逻辑分析仪、INA219/Joulescope 或 Nordic PPK2、SEGGER SystemView。

开源对照可以看 FreeRTOS、Zephyr、PlatformIO、ST 的 STM32Cube 例程、`littlefs` 与 `mcuboot`（A/B 升级与回滚思路）、各家的 BMP280/BME280 与 DHT 驱动。面试里这一章最容易被追问细节：“你项目里功耗怎么算、怎么测”“看门狗怎么喂”“OTA 怎么防变砖”“HardFault 怎么定位”“为什么用 FreeRTOS 而不是裸机”“如果量产你要补什么”。能拿出数字、波形、日志和复盘，比罗列框架名字有说服力。第一次读可先跳过 LSE 起振与 RTC 校准细节、F4 的 Stop 子模式和 Bootloader 串口升级协议，先把连续版跑通、把功耗与 OTA 验收剧本写出来。

- **真实场景**：环境/农业/冷链监测节点、电池供电采集终端、楼宇面板、资产标签、带 OTA 的传感器网关。
- **常用栈**：STM32F1/F4 + FreeRTOS、`arm-none-eabi-gcc` + Makefile、OpenOCD/ST-Link、逻辑分析仪、电流计、`pyserial`/matplotlib。
- **开源对照**：FreeRTOS、Zephyr、`mcuboot`、`littlefs`、BMP280/DHT 驱动、ST 与社区 Bootloader 示例。
- **面试关联**：项目复盘、功耗预算与实测、看门狗策略、OTA 防变砖、HardFault 定位、RTOS 取舍、量产测试。
- **可以先跳过**：RTC 校准与 LSE 起振细节、F4 Stop 子模式、Bootloader 串口升级协议细节、tickless idle 移植；先把连续版、功耗估算和验收脚本跑通。

## 项目需求与系统架构

把需求写成可验收的条目，比直接写代码更重要：

- 每 2 s 采集一次：DHT11 温度/湿度（DHT11 最小间隔 1 s）、BMP280 温度/气压（强制模式）、光敏电阻 ADC（PA0）。
- 经 USART1（115200 8N1）输出 CSV：`ENV,<序号>,<温度×10>,<湿度×10>,<BMP温度×100>,<气压Pa>,<光照原始值>`。
- 低功耗版本每 60 s 唤醒一轮；连续版本接 USB 供电，开启 IWDG 保护。
- 共享 I2C 总线（BMP280 与可选 SSD1306 OLED）用互斥量保护。
- 预留 Bootloader + A/B OTA：新固件写入非活动槽，校验后切换，试运行失败回滚。
- 上位机 Python 脚本解析 CSV 并实时画四路曲线。

```svg
<!-- caption: 图 8-1：环境监测站的任务划分、数据流与可靠性/低功耗支撑模块 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch8-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">环境监测站：传感器 → RTOS 任务 → 队列/互斥量 → 串口与上位机</text>

  <!-- 传感器 -->
  <rect x="28" y="44" width="150" height="252" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="62" font-size="10" font-weight="700" fill="var(--svg-ink)">传感器</text>
  <rect x="40" y="74" width="126" height="38" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="103" y="90" text-anchor="middle" font-size="10" fill="var(--svg-ink)">DHT11</text>
  <text x="103" y="104" text-anchor="middle" font-size="10" fill="var(--svg-muted)">单总线 · 2 s</text>
  <rect x="40" y="124" width="126" height="38" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="103" y="140" text-anchor="middle" font-size="10" fill="var(--svg-ink)">BMP280</text>
  <text x="103" y="154" text-anchor="middle" font-size="10" fill="var(--svg-muted)">I2C 0x76</text>
  <rect x="40" y="174" width="126" height="38" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="103" y="190" text-anchor="middle" font-size="10" fill="var(--svg-ink)">光敏电阻</text>
  <text x="103" y="204" text-anchor="middle" font-size="10" fill="var(--svg-muted)">PA0 / ADC1</text>
  <text x="40" y="238" font-size="10" fill="var(--svg-muted)">DHT11 读取约 25 ms；</text>
  <text x="40" y="252" font-size="10" fill="var(--svg-muted)">BMP280 强制模式约 10 ms；</text>
  <text x="40" y="266" font-size="10" fill="var(--svg-muted)">均为 2 s 周期的慢任务。</text>

  <!-- 任务 -->
  <rect x="200" y="44" width="210" height="252" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="214" y="62" font-size="10" font-weight="700" fill="var(--svg-ink)">FreeRTOS 任务</text>
  <rect x="214" y="72" width="182" height="36" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="305" y="88" text-anchor="middle" font-size="10" fill="var(--svg-ink)">采集任务（优先级 3，2 s）</text>
  <text x="305" y="101" text-anchor="middle" font-size="10" fill="var(--svg-muted)">DHT11 + BMP280 + ADC</text>
  <rect x="250" y="116" width="110" height="28" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-accent)"/>
  <text x="305" y="134" text-anchor="middle" font-size="10" fill="var(--svg-ink)">xQueue（4 项）</text>
  <rect x="214" y="152" width="182" height="36" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="305" y="168" text-anchor="middle" font-size="10" fill="var(--svg-ink)">上报任务（优先级 2）</text>
  <text x="305" y="181" text-anchor="middle" font-size="10" fill="var(--svg-muted)">拼 CSV → UART</text>
  <rect x="214" y="206" width="182" height="40" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="305" y="222" text-anchor="middle" font-size="10" fill="var(--svg-ink)">守护任务（优先级 1）</text>
  <text x="305" y="236" text-anchor="middle" font-size="10" fill="var(--svg-muted)">心跳新鲜才喂狗 / 进 Standby</text>
  <text x="214" y="270" font-size="10" fill="var(--svg-muted)">可选显示任务：2 Hz 刷 OLED，</text>
  <text x="214" y="284" font-size="10" fill="var(--svg-muted)">与采集共享 I2C 互斥量。</text>

  <!-- 输出 -->
  <rect x="440" y="44" width="170" height="252" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="452" y="62" font-size="10" font-weight="700" fill="var(--svg-ink)">输出与上位机</text>
  <rect x="452" y="74" width="146" height="42" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="525" y="91" text-anchor="middle" font-size="10" fill="var(--svg-ink)">USART1 115200</text>
  <text x="525" y="105" text-anchor="middle" font-size="10" fill="var(--svg-muted)">ENV,… CSV 行</text>
  <rect x="452" y="130" width="146" height="46" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="525" y="148" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Python 上位机</text>
  <text x="525" y="162" text-anchor="middle" font-size="10" fill="var(--svg-muted)">pyserial + matplotlib</text>
  <rect x="452" y="196" width="146" height="46" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-dasharray="4 3"/>
  <text x="525" y="214" text-anchor="middle" font-size="10" fill="var(--svg-ink)">SSD1306 OLED（可选）</text>
  <text x="525" y="228" text-anchor="middle" font-size="10" fill="var(--svg-muted)">1 KB 帧缓冲，I2C 0x3C</text>
  <text x="452" y="266" font-size="10" fill="var(--svg-muted)">1 KB @400 kHz ≈ 23 ms</text>
  <text x="452" y="280" font-size="10" fill="var(--svg-muted)">建议 2 Hz 局部刷新。</text>

  <!-- 可靠性 -->
  <rect x="636" y="44" width="136" height="252" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="646" y="62" font-size="10" font-weight="700" fill="var(--svg-ink)">可靠性与升级</text>
  <rect x="646" y="74" width="116" height="42" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="704" y="91" text-anchor="middle" font-size="10" fill="var(--svg-ink)">IWDG 2 s</text>
  <text x="704" y="105" text-anchor="middle" font-size="10" fill="var(--svg-muted)">心跳正常才喂</text>
  <rect x="646" y="128" width="116" height="46" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="704" y="146" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Standby + RTC</text>
  <text x="704" y="160" text-anchor="middle" font-size="10" fill="var(--svg-muted)">60 s 唤醒一轮</text>
  <rect x="646" y="188" width="116" height="52" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="704" y="206" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Bootloader</text>
  <text x="704" y="220" text-anchor="middle" font-size="10" fill="var(--svg-muted)">A/B 双槽 + CRC32</text>
  <text x="704" y="233" text-anchor="middle" font-size="10" fill="var(--svg-muted)">试运行 / 回滚</text>
  <text x="646" y="266" font-size="10" fill="var(--svg-muted)">长睡眠与 IWDG 超时</text>
  <text x="646" y="280" font-size="10" fill="var(--svg-muted)">存在冲突，见正文。</text>

  <!-- 箭头 -->
  <g stroke="var(--svg-accent)" stroke-width="1.4" fill="none">
    <path d="M 166 93 H 184 V 191 H 166" stroke="var(--svg-border)"/>
    <path d="M 166 143 H 184" stroke="var(--svg-border)"/>
    <path d="M 184 90 H 212" marker-end="url(#ch8-arrow)"/>
    <path d="M 305 108 V 114" marker-end="url(#ch8-arrow)"/>
    <path d="M 305 144 V 150" marker-end="url(#ch8-arrow)"/>
    <path d="M 396 170 H 424 V 95 H 450" marker-end="url(#ch8-arrow)"/>
    <path d="M 525 116 V 128" marker-end="url(#ch8-arrow)"/>
    <path d="M 396 188 H 424 V 219 H 450" stroke="var(--svg-amber)" stroke-dasharray="4 3" marker-end="url(#ch8-arrow)"/>
  </g>

  <!-- 底部说明 -->
  <rect x="40" y="308" width="720" height="38" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="54" y="324" font-size="10" fill="var(--svg-ink)">数据流：采集 → 队列 → 上报（CSV）→ Python；BMP280 与 OLED 共享 I2C，由互斥量保护。</text>
  <text x="54" y="339" font-size="10" fill="var(--svg-muted)">IWDG 只在采集与上报心跳都新鲜时喂；低功耗版每轮结束进 Standby，RTC 60 s 后唤醒复位。</text>
</svg>
```

几个关键取舍需要先算清：

- **采样周期**：DHT11 最慢、最小间隔 1 s；取 2 s 统一采集，给 BMP280 与 ADC 留出余量，也让串口输出不至于淹没控制台。
- **阻塞时间**：DHT11 单总线读一次约 20–30 ms，其中 40 位读取约 4–5 ms 需要关中断保护；BMP280 强制模式等待约 10 ms（可用忙等或 `vTaskDelay`），两者都在采集任务里，优先级高于上报和显示，保证周期稳定。
- **总线共享**：BMP280 与 OLED 都在 I2C1 上，必须用互斥量保护整次事务；如果只是“各自读一次”，软件 I2C 也会因交错时序把两边的 ACK 打乱。
- **RAM 预算**：F1 的 20 KB 中，FreeRTOS 堆 8 KB、主栈 1 KB、全局缓冲约 2 KB，留给传感器与队列的余量约 1 KB；BMP280 的 64 位补偿只占少量局部变量，大头是任务栈（采集 384 字、上报 512 字）。
- **Flash 预算**：连续版应用约 20–30 KB；A/B 双槽选 128 KB 的 F103CB（Boot 16 KB + A/B 各 52 KB + 元数据 8 KB）；64 KB 的 F103C8 放不下两槽，需外挂 W25Q64 暂存。

## 传感器采集：DHT11、BMP280 与光敏 ADC

### DHT11：单总线协议与微秒级时序

DHT11 用一根数据线完成双向通信：主机拉低至少 18 ms 作为起始，释放后由模块回低 80 µs、高 80 µs 作为响应，随后连续输出 40 位：每一位先低 50 µs，再以高电平长度区分 `0`（26–28 µs）与 `1`（70 µs）；数据依次为湿度整数、湿度小数、温度整数、温度小数、校验和（前四字节之和取低 8 位）。例：湿度 55%、温度 26.0 °C 时五字节为 `37 00 1A 00 51`。

硬约束：DHT11 上电后等约 1 s；读取间隔 ≥1 s；数据线上拉 4.7–10 kΩ（模块常自带）；3.3 V 可用，长线建议 5 V 并注意电平兼容。读取时用 DWT 做微秒延时，在每位高电平约 40 µs 处采样区分 0/1。40 位约 4–5 ms，被中断打断会采样错位，所以常见做法是用 `taskENTER_CRITICAL()` 包住这 5 ms；代价是串口与 tick 推迟 5 ms，对 2 s 周期可接受，更高采样率应改用输入捕获或专用库。

### BMP280：强制模式、校准表与补偿

BMP280 地址 `0x76`（SDO 接高为 `0x77`），`0xD0` 读芯片 ID 应为 `0x58`；`0x88`–`0x9F` 是 24 字节出厂校准参数（`dig_T1..T3` 与 `dig_P1..P9`，小端）；`0xF4` 控制测量，`0xF7`–`0xFC` 输出气压与温度原始值。为了省电，选**强制模式**：每次需要读数时向 `0xF4` 写 `0x25`（温度 ×1、气压 ×1、forced），等约 10 ms 后读 6 字节，芯片自动回到睡眠。数据手册 4.2.2 给出的 32 位/64 位定点补偿把原始值换算成温度（0.01 °C，如 2500 表示 25.00 °C）与气压（Q24.8 格式，即 Pa × 256，右移 8 位得 Pa）。F1 没有硬件 64 位除法，但每秒只算一次够用；10 Hz 以上可改用 32 位补偿或查表。

```c
/* bmp280.c —— STM32F103C8（F1）：软件 I2C（PB6/PB7）+ BMP280 强制模式
 * 补偿算法来自 Bosch BMP280 数据手册 4.2.2 的 64 位定点实现；
 * 温度单位 0.01 °C，气压为 Q24.8（Pa×256），读出后右移 8 位。 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"

#define BMP_ADDR 0x76u

#define SCL_H()    (GPIOB->BSRR = (1u << 6))
#define SCL_L()    (GPIOB->BRR  = (1u << 6))
#define SDA_H()    (GPIOB->BSRR = (1u << 7))
#define SDA_L()    (GPIOB->BRR  = (1u << 7))
#define SDA_READ() ((GPIOB->IDR >> 7) & 1u)

static int32_t s_T1, s_T2, s_T3;
static int32_t s_P1, s_P2, s_P3, s_P4, s_P5, s_P6, s_P7, s_P8, s_P9;
static int32_t s_t_fine;

static void delay_ms(uint32_t ms)          /* DWT 忙等，避免动 SysTick */
{
    uint32_t start = DWT->CYCCNT;
    uint32_t ticks = ms * 72000u;          /* F1 72 MHz；F4 改 168000 */
    while ((DWT->CYCCNT - start) < ticks) { }
}
static void i2c_delay(void) { for (volatile uint32_t i = 0; i < 60u; i++) { __NOP(); } }

static void i2c_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_IOPBEN;
    (void)RCC->APB2ENR;
    GPIOB->CRL = (GPIOB->CRL & 0x00FFFFFFu) | 0x77000000u; /* PB6/PB7 开漏 */
    SCL_H(); SDA_H(); i2c_delay();
}
static void i2c_start(void) { SDA_H(); SCL_H(); i2c_delay(); SDA_L(); i2c_delay(); SCL_L(); i2c_delay(); }
static void i2c_stop(void)  { SDA_L(); i2c_delay(); SCL_H(); i2c_delay(); SDA_H(); i2c_delay(); }

static int i2c_write_byte(uint8_t b)
{
    for (int i = 7; i >= 0; i--) {
        if (b & (1u << i)) SDA_H(); else SDA_L();
        i2c_delay(); SCL_H(); i2c_delay(); SCL_L(); i2c_delay();
    }
    SDA_H(); i2c_delay(); SCL_H(); i2c_delay();
    int nack = (int)SDA_READ();
    SCL_L(); i2c_delay();
    return nack;
}
static uint8_t i2c_read_byte(int ack)
{
    uint8_t b = 0;
    SDA_H(); i2c_delay();
    for (int i = 7; i >= 0; i--) {
        SCL_H(); i2c_delay(); b = (uint8_t)((b << 1) | SDA_READ()); SCL_L(); i2c_delay();
    }
    if (ack) SDA_L(); else SDA_H();
    i2c_delay(); SCL_H(); i2c_delay(); SCL_L(); i2c_delay(); SDA_H(); i2c_delay();
    return b;
}
static int i2c_write_reg(uint8_t addr, uint8_t reg, uint8_t val)
{
    i2c_start();
    if (i2c_write_byte((uint8_t)(addr << 1)) || i2c_write_byte(reg) || i2c_write_byte(val)) {
        i2c_stop(); return -1;
    }
    i2c_stop(); return 0;
}
static int i2c_read_regs(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t n)
{
    i2c_start();
    if (i2c_write_byte((uint8_t)(addr << 1)) || i2c_write_byte(reg)) { i2c_stop(); return -1; }
    i2c_start();
    if (i2c_write_byte((uint8_t)((addr << 1) | 1u))) { i2c_stop(); return -1; }
    for (uint8_t i = 0; i < n; i++) buf[i] = i2c_read_byte(i + 1u < n);
    i2c_stop(); return 0;
}

static int32_t compensate_T(int32_t adc_T)
{
    int64_t v1 = ((((int64_t)adc_T >> 3) - ((int64_t)s_T1 << 1))) * ((int64_t)s_T2);
    v1 >>= 11;
    int64_t v2 = (((((int64_t)adc_T >> 4) - ((int64_t)s_T1)) *
                   (((int64_t)adc_T >> 4) - ((int64_t)s_T1))) >> 12) * ((int64_t)s_T3);
    v2 >>= 14;
    s_t_fine = (int32_t)(v1 + v2);
    return (int32_t)(((int64_t)s_t_fine * 5 + 128) >> 8);   /* 0.01 °C */
}

static uint32_t compensate_P(int32_t adc_P)
{
    int64_t v1 = ((int64_t)s_t_fine) - 128000;
    int64_t v2 = v1 * v1 * (int64_t)s_P6;
    v2 = v2 + ((v1 * (int64_t)s_P5) << 17);
    v2 = v2 + (((int64_t)s_P4) << 35);
    v1 = ((v1 * v1 * (int64_t)s_P3) >> 8) + ((v1 * (int64_t)s_P2) << 12);
    v1 = (((((int64_t)1) << 47) + v1) * ((int64_t)s_P1)) >> 33;
    if (v1 == 0) return 0;
    int64_t p = 1048576 - adc_P;
    p = (((p << 31) - v2) * 3125) / v1;
    v1 = (((int64_t)s_P9) * (p >> 13) * (p >> 13)) >> 25;
    v2 = (((int64_t)s_P8) * p) >> 19;
    p = ((p + v1 + v2) >> 8) + (((int64_t)s_P7) << 4);
    return (uint32_t)p;                     /* Q24.8：Pa × 256 */
}

int bmp280_init(void)
{
    uint8_t id = 0, c[24];
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT->CYCCNT = 0u;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
    i2c_init();
    if (i2c_read_regs(BMP_ADDR, 0xD0u, &id, 1u) != 0 || id != 0x58u) return -1;
    if (i2c_read_regs(BMP_ADDR, 0x88u, c, 24u) != 0) return -1;
    s_T1 = (int32_t)(c[0] | (c[1] << 8));
    s_T2 = (int16_t)(c[2] | (c[3] << 8));
    s_T3 = (int16_t)(c[4] | (c[5] << 8));
    s_P1 = (int32_t)(c[6] | (c[7] << 8));
    s_P2 = (int16_t)(c[8] | (c[9] << 8));
    s_P3 = (int16_t)(c[10] | (c[11] << 8));
    s_P4 = (int16_t)(c[12] | (c[13] << 8));
    s_P5 = (int16_t)(c[14] | (c[15] << 8));
    s_P6 = (int16_t)(c[16] | (c[17] << 8));
    s_P7 = (int16_t)(c[18] | (c[19] << 8));
    s_P8 = (int16_t)(c[20] | (c[21] << 8));
    s_P9 = (int16_t)(c[22] | (c[23] << 8));
    (void)i2c_write_reg(BMP_ADDR, 0xF5u, 0x00u);   /* config：滤波关闭 */
    return 0;
}

int bmp280_read(int32_t *temp_c_x100, int32_t *press_pa)
{
    uint8_t d[6];
    if (i2c_write_reg(BMP_ADDR, 0xF4u, 0x25u) != 0) return -1;  /* forced, ×1 */
    delay_ms(10u);
    if (i2c_read_regs(BMP_ADDR, 0xF7u, d, 6u) != 0) return -1;
    int32_t adc_P = ((int32_t)d[0] << 12) | ((int32_t)d[1] << 4) | (d[2] >> 4);
    int32_t adc_T = ((int32_t)d[3] << 12) | ((int32_t)d[4] << 4) | (d[5] >> 4);
    *temp_c_x100 = compensate_T(adc_T);
    uint32_t raw = compensate_P(adc_P);
    *press_pa = (int32_t)(raw >> 8);                /* Q24.8 → Pa */
    return 0;
}
```

在程序一里调用 `bmp280_init()`/`bmp280_read()`，预期 BMP 温度 `2500`（25.00 °C）、气压 `101325` Pa（1013.25 hPa）。读不到 ID `0x58` 时查地址、PB6/PB7 上拉、供电与焊接；气压乱跳时确认 `0xF4=0x25` 后等了 10 ms、64 位中间量未溢出、Q24.8 已右移 8 位。海拔可按标准气压公式估算（100000 Pa 约 111 m），适合看趋势，不宜当精密高度计；公式与误差来源见折叠块。

<details>
<summary>数学推导（可选看）：气压高度换算与量程限制</summary>

**1. 国际标准大气近似**

海平面标准气压 $p_0 = 101325\ \text{Pa}$，常用近似为

$$h \approx 44330\left(1 - \left(\frac{p}{p_0}\right)^{1/5.255}\right)$$

其中 $h$ 单位为 m，$p$ 为实测气压。代入 $p = 100000\ \text{Pa}$：

$$h \approx 44330\left(1 - \left(\frac{100000}{101325}\right)^{1/5.255}\right) \approx 111\ \text{m}$$

**2. 为什么只适合看趋势**

该公式假设标准大气温度递减率，实际天气、温度与海拔基准都会带来偏差；BMP280 的气压精度又受校准与噪声影响，换算高度对气压误差敏感（近海平面约 1 hPa 对应 8–9 m）。需要精密高度时要做基准校准、滤波，甚至融合 GPS/IMU。

</details>

### 光敏电阻与 ADC

光敏电阻与固定电阻分压后接 PA0（ADC1 通道 0），亮度越高阻值越小、ADC 读数随分压电路方向变化。它非线性、个体差异大、受温度影响，适合“亮/暗/相对变化”而不适合直接报 lux；需要 lux 应选数字光照传感器（如 BH1750，I2C）或做多点标定。采样用单次转换：PA0 模拟输入、ADC 12 MHz、55.5 周期，`SWSTART` 启动、等 `EOC` 读 `DR`。分压电阻取 100 kΩ 时，按第 4 章结论加长采样或加运放跟随，否则读数随通道切换漂移。

## 低功耗设计：Sleep、Stop、Standby 与 RTC 唤醒

STM32F1 提供三级低功耗模式，取舍在于“关掉多少”和“唤醒后要恢复多少”：

| 模式 | 关闭/保留 | 唤醒源 | 唤醒后行为 | 典型电流量级（F1，3.3 V，25 °C） |
| --- | --- | --- | --- | --- |
| Sleep | 仅 CPU 时钟停，外设与时钟树保留 | 任意中断 | 从 `WFI` 下一条指令继续，无需重配时钟 | 数十 mA（外设仍在跑） |
| Stop | 所有时钟停，1.8 V 域与 SRAM 保留，LDO 可低功耗 | EXTI、RTC 闹钟、USB 等 | 系统时钟切回 HSI，需恢复 PLL 与外设 | 约 20 µA 量级（RTC 关闭、LDO 低功耗） |
| Standby | 1.8 V 域断电，仅备份域（RTC、备份寄存器）保留 | RTC 闹钟、WKUP 引脚、NRST | **唤醒即复位**，从启动代码重新运行 | 约 2 µA 量级（RTC 关闭） |

注：表中为数据手册典型值，随电压、温度、LSE/RTC 与 I/O 状态变化；F4 的 Stop 子模式与电流不同，以手册为准。Sleep 用 `__WFI()` 即可进入，但外设仍耗电；Stop 省电且保留 RAM，但要恢复时钟、UART、ADC；Standby 最省电，代价是每次唤醒都相当于冷启动。

对“每 60 s 采一次、其余时间睡觉”的环境站，**Standby + RTC 占空比**最干净：每轮唤醒即复位 → 启动 RTOS、初始化传感器 → 采集上报 → 等串口发完 → 设 60 s 后 RTC 闹钟 → 进入 Standby。RAM 不保留，无需恢复外设或补 tick；`BKP->DR1` 保存轮次，`RCC->CSR` 的 `SBF` 标记“从 Standby 唤醒”。代价是每轮重新初始化、LSE 首次起振多花 1–2 s，且 60 s 内没有任务运行。

要让 RTOS 持续运行、空闲时短暂睡眠，则需 **tickless idle**：`configUSE_TICKLESS_IDLE` 配合移植层的 `vPortSuppressTicksAndSleep`，用 RTC 补偿 tick；它要求移植层支持、时钟恢复正确，Stop 中 UART/DMA 停止、恢复时要重初始化，建议先跑通连续版再评估。

### 占空比、平均电流与电池寿命

平均电流由“醒着多久、睡得多深”决定：

$$I_{\text{avg}} = \frac{t_{\text{on}} I_{\text{on}} + (T - t_{\text{on}}) I_{\text{sleep}}}{T}$$

代入一组典型值（60 s 周期、醒 80 ms、醒时 28 mA、睡时 12 µA），平均电流约 49 µA，用 2000 mAh 电池理论续航约 4.6 年，实际按 2–3 年评估更稳妥。醒着时间从 80 ms 拉到 300 ms，平均电流约 162 µA，续航掉到 1.4 年——**缩短唤醒窗口与减少每轮工作量比换更大电池更有效**。若用静态电流约 5 mA 的 AMS1117，平均电流立刻被抬到 5 mA 以上，2000 mAh 只能撑约 17 天。完整代入过程与续航换算见折叠块。

<details>
<summary>数学推导（可选看）：占空比平均电流、电池寿命与 LDO 静态电流的影响</summary>

**1. 平均电流公式**

$$I_{\text{avg}} = \frac{t_{\text{on}} I_{\text{on}} + (T - t_{\text{on}}) I_{\text{sleep}}}{T}$$

**2. 代入典型值**

取 $T = 60\ \text{s}$、$t_{\text{on}} = 80\ \text{ms}$、$I_{\text{on}} = 28\ \text{mA}$、$I_{\text{sleep}} = 12\ \mu\text{A}$，则

$$I_{\text{avg}} = \frac{0.08 \times 28 + 59.92 \times 0.012}{60} \approx 0.0493\ \text{mA} = 49.3\ \mu\text{A}$$

**3. 电池寿命**

用 2000 mAh 锂电池，理论续航约

$$t = \frac{2000\ \text{mAh}}{0.0493\ \text{mA}} \approx 4.1 \times 10^4\ \text{h}$$

约 4.6 年。实际要扣自放电、温度、电池老化与 LDO 效率，按 2–3 年评估更稳妥。醒着时间从 80 ms 拉到 300 ms：

$$I_{\text{avg}} = \frac{0.3 \times 28 + 59.7 \times 0.012}{60} \approx 0.162\ \text{mA} = 162\ \mu\text{A}$$

续航掉到约 1.4 年，说明缩短唤醒窗口比换更大电池更有效。

**4. LDO 静态电流的影响**

若用静态电流约 5 mA 的 AMS1117，平均电流变成约 5.05 mA，2000 mAh 只能撑约

$$t = \frac{2000}{5.05} \approx 396\ \text{h}$$

约 16.5 天，与正文“约 17 天”一致。所以电池供电产品必须选低 Iq 的 LDO/DC-DC，或让 MCU 直接由电池供电。

</details>

### 电流实测思路

µA 级电流不能用万用表 mA 档测：分辨率不够，取样电阻的 burden voltage 还会让 MCU 欠压。可用：① **高边采样电流计**（INA219/INA226、Joulescope）串在电源与板子之间，同时看平均电流与唤醒脉冲，注意压降与采样率能否抓住 20 ms 脉冲；② **大取样电阻 + 低失调运放/差分 ADC**，10 Ω 上 10 µA 仅 0.1 mV，需放大并标定；③ **电容法**测平均：原理是 $I = C\,\Delta V/\Delta t$，1000 µF 在 60 s 内从 3.30 V 降到 2.85 V 约 7.5 µA；它只测平均，漏电/ESR/电压依赖都有误差，适合快速对照，推导与算例见折叠块。

<details>
<summary>数学推导（可选看）：电容放电法估算平均电流</summary>

电容法把板子当恒流负载，测一段时间内电容电压的下降：

$$I = C\,\frac{\Delta V}{\Delta t}$$

取 $C = 1000\ \mu\text{F}$、$t = 60\ \text{s}$、3.30 V 降到 2.85 V，即 $\Delta V = 0.45\ \text{V}$：

$$I = 1000 \times 10^{-6} \times \frac{0.45}{60} = 7.5\ \mu\text{A}$$

注意：电容自身漏电、ESR、电压依赖与测量点位置都会带来误差；该方法只给平均电流，抓不到 20 ms 级的唤醒脉冲，也不适合带稳压器的电路。若结果与理论差很多，先查是否还有一路电源没断开、测量点是否在稳压前、电容是否真的在给 MCU 供电。

</details>

测前断开调试器与 USB 转串口（CH340 会吃几 mA），逐项排除电源灯、LDO 静态电流、I2C 上拉、DHT11/BMP280 待机电流、BOOT 与未用引脚是否悬空。记录“睡眠电流、唤醒平均电流、单次唤醒电荷量”三项。

## 独立看门狗 IWDG

IWDG 由内部低速时钟 LSI（F1 典型 40 kHz，datasheet 范围约 30–60 kHz）驱动，独立于主时钟，12 位递减计数器 + 预分频器，一旦启动就不能关闭，只能通过复位停止。超时时间为：

$$T_{\text{IWDG}} = \frac{(\text{RLR}+1)\times \text{prescaler}}{f_{\text{LSI}}}$$

预分频可选 4、8、16、32、64、128、256（`IWDG->PR` 写 0–6），`RLR` 为 12 位重装值。取 `PR=4`（/64）、`RLR=1249`：标称约 2.0 s，LSI 最坏情况 60 kHz 时约 1.33 s、30 kHz 时约 2.67 s；完整代入与最长超时推算见折叠块。启动序列：`KR=0xCCCC` 启动、`KR=0x5555` 解锁、写 `PR`/`RLR`、等 `SR` 的 `PVU/RVU` 清零、`KR=0xAAAA` 喂狗；之后每次喂狗写 `0xAAAA`。

<details>
<summary>数学推导（可选看）：IWDG 超时、LSI 偏差与最长可设时间</summary>

**1. 超时公式**

$$T_{\text{IWDG}} = \frac{(\text{RLR}+1)\times \text{prescaler}}{f_{\text{LSI}}}$$

预分频可选 4、8、16、32、64、128、256（`IWDG->PR` 写 0–6），`RLR` 为 12 位重装值（0–4095）。

**2. PR=4、RLR=1249 的三组数字**

标称 LSI 40 kHz：

$$T = \frac{1250 \times 64}{40000} = 2.0\ \text{s}$$

LSI 跑到 60 kHz（偏快，超时变短）：

$$T = \frac{1250 \times 64}{60000} \approx 1.33\ \text{s}$$

LSI 掉到 30 kHz（偏慢，超时变长）：

$$T = \frac{1250 \times 64}{30000} \approx 2.67\ \text{s}$$

所以看门狗超时不是“2 s”，而是约 1.33–2.67 s 的窗口；阈值设计必须按最坏情况留余量。

**3. 最长可设时间**

取最大重装 `RLR=4095`、最大预分频 `/256`：

$$T_{\max} = \frac{4096 \times 256}{40000} \approx 26.2\ \text{s}$$

若 LSI 跑到 60 kHz，则约 17.5 s。这就是“睡 60 s + IWDG 2 s”不可能同时成立的根本原因。

</details>

单纯的“定时喂狗”没有意义：如果采集任务卡死、但喂狗任务照跑，系统照样带病运行。正确策略是**心跳聚合**：采集任务每次成功采样更新 `g_sensor_tick`，上报任务每次发完更新 `g_uplink_tick`；守护任务每 500 ms 检查两个时间戳，只有都在 5 s 内才喂狗。任一任务卡死超过阈值，看门狗在 1.3–2.7 s 内复位系统。阈值要大于正常周期（2 s）加抖动，又要小于看门狗超时，避免误复位。

复位后要能知道“是不是看门狗干的”：`RCC->CSR` 有 `IWDGRSTF`、`SFTRSTF`、`PORRSTF` 等标志，开机时读取并写入 `BKP->DRx` 或日志，再清 `RMVF`。调试时置位 `DBGMCU->CR` 的 `DBG_IWDG_STOP` 可冻结 IWDG，发布版本务必清掉。窗口看门狗 WWDG 由 APB1 时钟驱动、带窗口约束（喂早也复位），在 Stop/Standby 中停止，深睡眠仍靠 IWDG 或外部看门狗。

**低功耗与看门狗有一个硬冲突**：IWDG 一旦启动无法关闭，通常认为它在 Stop/Standby 下仍继续计数（以参考手册低功耗章节为准），而 12 位 IWDG 的最长标称超时只有约 26 s（60 kHz 时仅 17.5 s）。因此“睡 60 s + IWDG 2 s”不可能同时成立。可选方案：① 低功耗构建不启用 IWDG，靠 RTC 唤醒与上电复位自愈，或外接长超时看门狗（如 TPL5010）；② 唤醒周期压到 15 s 以内并留够 LSI 余量；③ 用 IWDG 复位本身作为唤醒/自愈手段（会反复重启，需备份寄存器记录）；④ 连续供电版启用 IWDG，电池版用外部监控。

## Bootloader、A/B 分区与 OTA

### 分区与向量表

OTA 的第一问题是 Flash 怎么分。以 F103CB（128 KB，1 KB 页）为例：

| 区域 | 地址范围 | 大小 | 内容 |
| --- | --- | --- | --- |
| Bootloader | `0x08000000`–`0x08003FFF` | 16 KB | 校验、选择槽、跳转、串口升级 |
| Slot A | `0x08004000`–`0x08010FFF` | 52 KB | 应用（当前或候选） |
| Slot B | `0x08011000`–`0x0801DFFF` | 52 KB | 应用（候选或当前） |
| 元数据 | `0x0801E000`–`0x0801FFFF` | 8 KB | 活动槽、trial、版本、两槽 CRC32 |

应用必须按槽地址链接（`FLASH ORIGIN = 0x08004000` 或 0x08011000），向量表放最前，启动时 `SCB->VTOR` 指向槽基址（F1 用 `VECT_TAB_OFFSET` 或在 `SystemInit` 设置）。跳转前：关中断、停 SysTick、清 PendSV/SysTick 挂起、设 `VTOR`、`__DSB()/__ISB()`、用槽首字设 MSP、跳到槽内复位向量；同时校验 MSP 在 RAM 范围、复位向量在槽内，否则回退另一槽。

```svg
<!-- caption: 图 8-2：F103CB 的 A/B 双槽分区、元数据与 OTA 升级/回滚流程 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch8-flow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">A/B 双槽 OTA：新固件写非活动槽，Bootloader 校验后切换，试运行失败自动回滚</text>

  <!-- Flash 分区 -->
  <rect x="24" y="44" width="316" height="256" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="62" font-size="10" font-weight="700" fill="var(--svg-ink)">F103CB（128 KB）Flash 分区</text>

  <text x="86" y="88" text-anchor="end" font-size="10" fill="var(--svg-muted)">0x08000000</text>
  <rect x="92" y="74" width="240" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="212" y="92" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Bootloader 16 KB（校验 / 选择 / 跳转）</text>

  <text x="86" y="124" text-anchor="end" font-size="10" fill="var(--svg-muted)">0x08004000</text>
  <rect x="92" y="110" width="240" height="62" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="212" y="136" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Slot A 52 KB</text>
  <text x="212" y="152" text-anchor="middle" font-size="10" fill="var(--svg-muted)">当前运行 / 候选固件</text>

  <text x="86" y="190" text-anchor="end" font-size="10" fill="var(--svg-muted)">0x08011000</text>
  <rect x="92" y="176" width="240" height="62" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="212" y="202" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Slot B 52 KB</text>
  <text x="212" y="218" text-anchor="middle" font-size="10" fill="var(--svg-muted)">新固件暂存 / 回滚副本</text>

  <text x="86" y="258" text-anchor="end" font-size="10" fill="var(--svg-muted)">0x0801E000</text>
  <rect x="92" y="244" width="240" height="44" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="212" y="262" text-anchor="middle" font-size="10" fill="var(--svg-ink)">元数据 8 KB（双页交替写）</text>
  <text x="212" y="278" text-anchor="middle" font-size="10" fill="var(--svg-muted)">活动槽 · trial · 版本 · CRC32</text>

  <text x="40" y="294" font-size="10" fill="var(--svg-muted)">应用按槽地址链接；Bootloader 跳转前设 VTOR 与 MSP。</text>

  <!-- 流程 -->
  <rect x="356" y="44" width="420" height="256" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="370" y="62" font-size="10" font-weight="700" fill="var(--svg-ink)">升级流程（App + Bootloader）</text>

  <rect x="370" y="72" width="392" height="30" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="382" y="91" font-size="10" fill="var(--svg-ink)">① App 收升级包，分片写入非活动槽，边写边算 CRC32</text>
  <rect x="370" y="110" width="392" height="30" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="382" y="129" font-size="10" fill="var(--svg-ink)">② 整包校验通过：写元数据（活动槽、版本、CRC32、trial=1）</text>
  <rect x="370" y="148" width="392" height="30" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="382" y="167" font-size="10" fill="var(--svg-ink)">③ 软复位进 Bootloader：校验向量表与 CRC32，失败则回退旧槽</text>
  <rect x="370" y="186" width="392" height="30" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="382" y="205" font-size="10" fill="var(--svg-ink)">④ 校验通过：设 VTOR/MSP，跳转新槽，进入试运行</text>
  <rect x="370" y="224" width="392" height="46" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="382" y="242" font-size="10" fill="var(--svg-ink)">⑤ 新固件运行 30 s 内写 trial=0 确认；若异常/看门狗复位且 trial 仍为 1</text>
  <text x="382" y="258" font-size="10" fill="var(--svg-ink)">→ Bootloader 回退旧槽（下一次复位不再启动新槽）</text>

  <g stroke="var(--svg-accent)" stroke-width="1.4" fill="none">
    <path d="M 566 102 V 108" marker-end="url(#ch8-flow)"/>
    <path d="M 566 140 V 146" marker-end="url(#ch8-flow)"/>
    <path d="M 566 178 V 184" marker-end="url(#ch8-flow)"/>
    <path d="M 566 216 V 222" marker-end="url(#ch8-flow)"/>
  </g>
  <text x="370" y="288" font-size="10" fill="var(--svg-muted)">跳转前：关中断、停 SysTick、清挂起、设 VTOR、校验 MSP 与复位向量。</text>

  <!-- 底部 -->
  <rect x="40" y="310" width="720" height="38" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="54" y="326" font-size="10" fill="var(--svg-ink)">掉电安全：元数据双页交替写；新槽校验通过前不擦活动槽；Bootloader 不跑 RTOS，擦写 Flash 时按页喂狗。</text>
  <text x="54" y="341" font-size="10" fill="var(--svg-muted)">F103C8（64 KB）放不下两个 52 KB 槽：用外挂 W25Q64 暂存，或换 CB/ZE；单槽方案要接受回滚能力弱。</text>
</svg>
```

### 升级流程与防变砖

完整的 OTA 分成 App 侧与 Bootloader 侧：

1. **App 接收新固件**：经 UART 协议（第 5 章）或 ESP8266 分包接收，每片写入**非活动槽**并更新 CRC32；期间不擦活动槽。
2. **写元数据**：整包 CRC 与长度通过后，写“活动槽、trial=1、版本、两槽 CRC32”；用两页交替写，防止写一半掉电损坏。
3. **软复位**：`NVIC_SystemReset()`；Bootloader 校验目标槽向量表与 CRC32，失败则尝试另一槽。
4. **试运行与确认**：新固件 30 s 内自检并写 `trial=0`；若看门狗复位、HardFault 或连续重启，Bootloader 见 `trial` 仍为 1 且尝试次数超限，就把活动槽切回旧槽（旧槽未动）。可用 `BKP->DRx` 记尝试次数。
5. **资源约束**：F1 擦写 Flash 时 CPU 停顿，Bootloader 要按页喂狗；1 KB 页、16 位半字写入；115200 传 52 KB 约 4.6 s，加协议与写 Flash 更久，换 921600 或无线时重新核算（推导见折叠块）。

<details>
<summary>数学推导（可选看）：OTA 传输时间与分区容量核算</summary>

**1. 串口传输时间**

8N1 每字节占 10 位。传 52 KB（52 × 1024 字节）在 115200 bit/s 下至少需要

$$t = \frac{52 \times 1024 \times 10}{115200} \approx 4.62\ \text{s}$$

这还没算帧头、应答、重传与 Flash 擦写时间。若应用只有 40 KB，则

$$t = \frac{40 \times 1024 \times 10}{115200} \approx 3.56\ \text{s}$$

换 921600 理论约 0.45 s，但无线链路、协议开销与 Flash 擦写会成为新瓶颈。

**2. 分区容量**

F103CB 共 128 KB：Boot 16 KB + Slot A 52 KB + Slot B 52 KB + 元数据 8 KB = 128 KB。52 KB 槽放应用，40 KB 镜像余 12 KB；F103C8 只有 64 KB，放不下双槽，需要外挂 W25Q64 或改用 CB/ZE。

**3. 擦写时间与传输时间的关系**

NOR Flash 按扇区擦除（4 KB，典型 45 ms、最大约 400 ms）、按页编程（256 B），擦写期间 CPU 取指停顿，Bootloader 要按页喂狗；升级总时长由“串口传输 + 擦写等待 + 协议开销”共同决定，不能只按串口时间估。

</details>

下面给出 Bootloader 的校验与跳转核心，适用于 F103CB（A/B 双槽）；元数据由 App 在升级完成时写入。若要首次烧录无元数据的固件，Bootloader 会按“A 优先、B 备选”只校验向量表后跳转。

```c
/* bootloader.c —— STM32F103CB（F1，128 KB）：A/B 双槽校验与跳转
 * 分区：Boot 16 KB @0x08000000；A @0x08004000；B @0x08011000；元数据 @0x0801E000。
 * 跳转前会校验 MSP、复位向量与整槽 CRC32；失败则尝试另一槽。
 * F4：换 stm32f4xx.h，MSP 上限、槽基址与页大小按实际 Flash 布局调整。 */
#include <stdint.h>
#include "stm32f10x.h"

#define SLOT_A      0x08004000u
#define SLOT_B      0x08011000u
#define META_ADDR   0x0801E000u
#define SLOT_BYTES  (52u * 1024u)
#define META_MAGIC  0x454E5631u          /* "ENV1" */

typedef struct {
    uint32_t magic;
    uint32_t active;                     /* 1=A, 2=B */
    uint32_t trial;                      /* 1=试运行，App 确认后清 0 */
    uint32_t size_a, crc_a;
    uint32_t size_b, crc_b;
    uint32_t version;
} meta_t;

static uint32_t crc32(const uint8_t *p, uint32_t n)
{
    uint32_t crc = 0xFFFFFFFFu;
    while (n--) {
        crc ^= *p++;
        for (int i = 0; i < 8; i++)
            crc = (crc & 1u) ? ((crc >> 1) ^ 0xEDB88320u) : (crc >> 1);
    }
    return ~crc;
}

static int vec_ok(uint32_t base)
{
    uint32_t msp = *(volatile uint32_t *)base;
    uint32_t reset = *(volatile uint32_t *)(base + 4u);
    if (msp < 0x20000000u || msp > 0x20005000u) return 0;   /* F1 20 KB RAM */
    if (reset < base || reset >= base + SLOT_BYTES) return 0;
    return 1;
}

static int slot_ok(uint32_t base, uint32_t size, uint32_t expect_crc)
{
    if (size == 0u || size > SLOT_BYTES) return 0;
    if (!vec_ok(base)) return 0;
    return crc32((const uint8_t *)base, size) == expect_crc;
}

static void jump_to(uint32_t base)
{
    uint32_t msp = *(volatile uint32_t *)base;
    uint32_t reset = *(volatile uint32_t *)(base + 4u);

    __disable_irq();
    SysTick->CTRL = 0u; SysTick->LOAD = 0u; SysTick->VAL = 0u;
    SCB->ICSR = SCB_ICSR_PENDSTCLR_Msk | SCB_ICSR_PENDSVCLR_Msk;
    SCB->VTOR = base;
    __DSB();
    __ISB();
    __set_MSP(msp);
    ((void (*)(void))reset)();            /* 进入 App 的 Reset_Handler；裸机 App 需自行 __enable_irq() */
    for (;;) { }
}

int main(void)
{
    const meta_t *m = (const meta_t *)META_ADDR;
    uint32_t base = 0u;

    if (m->magic == META_MAGIC) {
        uint32_t active = (m->active == 2u) ? SLOT_B : SLOT_A;
        uint32_t size = (m->active == 2u) ? m->size_b : m->size_a;
        uint32_t crc = (m->active == 2u) ? m->crc_b : m->crc_a;
        uint32_t other = (m->active == 2u) ? SLOT_A : SLOT_B;
        uint32_t osize = (m->active == 2u) ? m->size_a : m->size_b;
        uint32_t ocrc = (m->active == 2u) ? m->crc_a : m->crc_b;

        if (slot_ok(active, size, crc)) base = active;
        else if (slot_ok(other, osize, ocrc)) base = other;  /* 活动槽坏：回退 */
    } else {
        if (vec_ok(SLOT_A)) base = SLOT_A;
        else if (vec_ok(SLOT_B)) base = SLOT_B;
    }

    if (base == 0u) {
        /* 两槽都不可用：可在此进入串口/DFU 升级模式 */
        for (;;) { }
    }
    jump_to(base);
    for (;;) { }
}
```

预期结果：应用按 `0x08004000` 链接并烧录后，Bootloader 校验通过并跳转，串口打印环境站日志；故意把活动槽的 CRC 改错或擦掉部分页，Bootloader 会回退到另一槽。常见跳转失败原因：App 链接地址仍从 `0x08000000` 开始、`VTOR` 没设、跳转前没关中断/SysTick 导致中断打进旧向量、或 MSP 指向非法值。调试时可在跳转前翻转一个 GPIO，用示波器确认“校验 → 跳转”两段时序。

## 调试方法论：逻辑分析仪、日志与 HardFault

### 逻辑分析仪与串口日志

逻辑分析仪采样率至少是信号最高频率的 4–10 倍：400 kHz I2C 周期 2.5 µs，建议 ≥4 Msps；9 MHz SPI 位宽约 111 ns，建议 ≥50–100 Msps，24 Msps 分析仪只能看个大概。触发设在 `START`、`CS` 下降沿或出错字节前，用协议解码核对：I2C 看第 9 个时钟的 ACK、上升时间与时钟拉伸；SPI 看 CPOL/CPHA、CS 建立保持、MISO 是否在采样沿稳定。没有分析仪时，示波器看电源纹波、复位与 GPIO 翻转也能定位大半问题；把“进入函数/临界区”映射到空闲 GPIO 是最便宜的时间戳。

串口日志要有分级与限速：启动阶段打印版本、复位原因（`RCC->CSR`）、分区与传感器识别结果；运行期只打印状态变化与错误，避免每 2 s 的 CSV 之外再刷调试信息。ISR 里绝不打日志；需要时用环形缓冲或任务通知转交。日志带时间戳与模块前缀，机器与人都能读。`printf` 一次约 5 ms（115200 下 60 字节），在低功耗系统里会直接决定醒着窗口长度，能省则省。

### HardFault 现场分析

Cortex-M 进入 HardFault 时，硬件把 R0–R3、R12、LR、PC、xPSR 压到当前栈（任务用 PSP，中断/启动用 MSP），`LR` 保存 `EXC_RETURN`：`0xFFFFFFF1`/`F9`/`FD` 分别对应处理模式 MSP、线程模式 MSP/PSP；若 `EXC_RETURN` 的 bit4 为 0（如 `0xFFFFFFED`），说明还压入了 S0–S15、FPSCR 等 18 字浮点现场，基本帧位于其上方。用 `tst lr, #4` 选择 MSP/PSP，把栈帧指针与 `EXC_RETURN` 传给 C 函数，就能打印出错时的 PC、LR 与 PSR；再读 `SCB->CFSR`（可配置故障状态）、`SCB->HFSR`（HardFault 状态）、`SCB->BFAR`/`SCB->MMFAR`（总线/存储错误地址）。`CFSR` 中 `BFARVALID`（bit15）+`PRECISERR`（bit9）表示精确总线错误并给出 BFAR；`UNALIGNED`（bit24）表示非对齐访问；`INVSTATE`（bit17）常见于跳转到非法地址或向量表错误；`HFSR` 的 `FORCED`（bit30）表示可配置故障被升级为 HardFault。

```c
/* fault_handler.c —— F1/F4：HardFault 现场打印（GCC；Keil 用 __asm 包装）
 * F4 换成 stm32f4xx.h 与对应启动文件；在 main 里先初始化 UART（第 5 章），再触发故障。 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"

void hardfault_report(uint32_t *frame, uint32_t exc_return);

__attribute__((naked)) void HardFault_Handler(void)
{
    __asm volatile(
        "tst lr, #4        \n"
        "ite eq            \n"
        "mrseq r0, msp     \n"
        "mrsne r0, psp     \n"
        "mov r1, lr        \n"
        "b hardfault_report\n");
}

void hardfault_report(uint32_t *frame, uint32_t exc_return)
{
    if ((exc_return & 0x10u) == 0u) frame += 18;   /* 扩展帧：跳过浮点现场 */

    uint32_t cfsr  = SCB->CFSR;
    uint32_t hfsr  = SCB->HFSR;
    uint32_t bfar  = SCB->BFAR;
    uint32_t mmfar = SCB->MMFAR;

    printf("\r\n==== HARDFAULT ====\r\n");
    printf("EXC_RETURN=%08lX PC=%08lX LR=%08lX xPSR=%08lX\r\n",
           (unsigned long)exc_return, (unsigned long)frame[6],
           (unsigned long)frame[5], (unsigned long)frame[7]);
    printf("R0=%08lX R1=%08lX R2=%08lX R3=%08lX R12=%08lX\r\n",
           (unsigned long)frame[0], (unsigned long)frame[1],
           (unsigned long)frame[2], (unsigned long)frame[3],
           (unsigned long)frame[4]);
    printf("CFSR=%08lX HFSR=%08lX BFAR=%08lX MMFAR=%08lX\r\n",
           (unsigned long)cfsr, (unsigned long)hfsr,
           (unsigned long)bfar, (unsigned long)mmfar);
    for (;;) { }
}
```

预期输出示例：`EXC_RETURN=FFFFFFFD PC=08001234 LR=08004567 xPSR=61000000`、`CFSR=00008200 HFSR=40000000 BFAR=60000000 MMFAR=00000000`。解读：`HFSR.FORCED` 表示可配置故障升级为 HardFault；`CFSR=0x8200` 是 `BFARVALID` + 精确总线错误，出错地址 `0x60000000`（F1 未使用的外部存储区）；用 `arm-none-eabi-addr2line -e app.elf 0x08001234` 或 `.map` 定位到函数与语句。排查：先看 PC 对应哪行，再核对 BFAR/MMFAR 是否为空指针或未使能外设地址，检查栈溢出是否踩坏返回地址；PC 随机时优先怀疑栈溢出、野指针或数组越界。

## 综合项目实现与预期结果

下面把前面拼成一个完整工程：`main.c` 负责任务与低功耗，`bmp280.c` 是上一节的驱动（原型放 `bmp280.h`），`FreeRTOSConfig.h` 沿用第 7 章（8 KB 堆、1 ms tick）。`LOW_POWER_MODE=0` 为连续运行 + IWDG；`=1` 为每轮采完进 Standby、RTC 60 s 唤醒。PA0 接光敏分压、PA1 接 DHT11、PB6/PB7 接 BMP280、PA9 输出 CSV；OLED 可按第 6 章接入并加 I2C 互斥量，此处略。

```c
/* main.c —— STM32F103C8（F1）：环境监测站（DHT11 + BMP280 + 光敏 ADC → RTOS → CSV）
 * 依赖第 7 章 FreeRTOSConfig.h、上一节 bmp280.c；PA9=TX（115200）。
 * LOW_POWER_MODE=1 时每轮结束进 Standby，RTC 60 s 后唤醒复位；该模式不启用 IWDG。 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "event_groups.h"
#include "bmp280.h"

#define LOW_POWER_MODE   0
#define EVT_UPLINK_DONE  (1u << 0)

typedef struct {
    int16_t  dht_t, dht_h;        /* 0.1 °C / 0.1 %RH；失败为 -9999 */
    int32_t  bmp_t, press;        /* 0.01 °C / Pa；失败为 -9999 / -1 */
    uint16_t light;               /* ADC 原始值 */
} env_t;

static QueueHandle_t      xEnvQueue;
static EventGroupHandle_t xEvents;
static volatile TickType_t g_sensor_tick, g_uplink_tick;
#if LOW_POWER_MODE
static uint8_t g_round, g_from_standby;
#endif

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

/* 第 7 章 FreeRTOSConfig.h 要求的三组钩子 */
void vAssertCalled(const char *file, unsigned long line)
{
    __disable_irq();
    printf("ASSERT %s:%lu\r\n", file, line);
    for (;;) { }
}
void vApplicationStackOverflowHook(TaskHandle_t xTask, char *name)
{
    (void)xTask;
    __disable_irq();
    printf("STACK OVERFLOW: %s\r\n", name);
    for (;;) { }
}
void vApplicationMallocFailedHook(void)
{
    __disable_irq();
    printf("MALLOC FAILED\r\n");
    for (;;) { }
}

static void dwt_init(void)
{
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT->CYCCNT = 0u;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
}
static void delay_us(uint32_t us)
{
    uint32_t s = DWT->CYCCNT;
    while ((DWT->CYCCNT - s) < us * 72u) { }
}

/* ---------- DHT11（PA1，开漏 + 上拉） ---------- */
#define DHT_HIGH()  (GPIOA->BSRR = (1u << 1))
#define DHT_LOW()   (GPIOA->BRR  = (1u << 1))
#define DHT_READ()  ((GPIOA->IDR >> 1) & 1u)

static void dht_init(void)
{
    GPIOA->CRL = (GPIOA->CRL & ~0x000000F0u) | 0x00000070u; /* PA1 开漏 */
    DHT_HIGH();
}

static int dht11_read(int16_t *temp_x10, int16_t *hum_x10)
{
    uint8_t d[5] = {0, 0, 0, 0, 0};
    uint32_t t0;

    DHT_LOW();
    vTaskDelay(pdMS_TO_TICKS(20));           /* 起始低电平 ≥18 ms */
    DHT_HIGH();

    t0 = DWT->CYCCNT;                        /* 等响应：低 80 µs → 高 80 µs */
    while (DHT_READ() == 1u) { if (DWT->CYCCNT - t0 > 72u * 200u) return -1; }
    t0 = DWT->CYCCNT;
    while (DHT_READ() == 0u) { if (DWT->CYCCNT - t0 > 72u * 200u) return -1; }
    t0 = DWT->CYCCNT;
    while (DHT_READ() == 1u) { if (DWT->CYCCNT - t0 > 72u * 200u) return -1; }

    taskENTER_CRITICAL();                    /* 40 位约 4–5 ms，期间不被抢占 */
    for (int i = 0; i < 40; i++) {
        t0 = DWT->CYCCNT;
        while (DHT_READ() == 0u) {           /* 每位先低 50 µs */
            if (DWT->CYCCNT - t0 > 72u * 100u) { taskEXIT_CRITICAL(); return -1; }
        }
        delay_us(40u);                       /* 高 26–28 µs 为 0，70 µs 为 1 */
        uint8_t bit = DHT_READ();
        d[i >> 3] = (uint8_t)((d[i >> 3] << 1) | bit);
        t0 = DWT->CYCCNT;
        while (DHT_READ() == 1u) {
            if (DWT->CYCCNT - t0 > 72u * 100u) { taskEXIT_CRITICAL(); return -1; }
        }
    }
    taskEXIT_CRITICAL();

    if ((uint8_t)(d[0] + d[1] + d[2] + d[3]) != d[4]) return -1;
    *hum_x10  = (int16_t)(d[0] * 10 + d[1]);
    *temp_x10 = (int16_t)(d[2] * 10 + d[3]);
    return 0;
}

/* ---------- 光敏 ADC（PA0 / ADC1_CH0） ---------- */
static void adc_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_ADCPRE) | RCC_CFGR_ADCPRE_DIV6;  /* 12 MHz */
    GPIOA->CRL &= ~0x0000000Fu;              /* PA0 模拟输入 */
    ADC1->CR2 |= 1u;                         /* ADON */
    delay_us(2000u);                         /* 上电稳定；调度器未启动，不能用 vTaskDelay */
    ADC1->CR2 |= (1u << 3);                  /* RSTCAL */
    while (ADC1->CR2 & (1u << 3)) { }
    ADC1->CR2 |= (1u << 2);                  /* CAL */
    while (ADC1->CR2 & (1u << 2)) { }
    ADC1->SMPR2 = (5u << 0);                 /* CH0：55.5 周期 */
    ADC1->CR2 |= (1u << 20) | (7u << 17);    /* EXTTRIG + SWSTART 触发源 */
}
static uint16_t light_read(void)
{
    ADC1->CR2 |= (1u << 22);                 /* SWSTART */
    while (!(ADC1->SR & (1u << 1))) { }      /* EOC */
    return (uint16_t)ADC1->DR;
}

/* ---------- 看门狗 / 低功耗 ---------- */
static void iwdg_init(void)
{
    IWDG->KR = 0xCCCCu;                      /* 启动 */
    IWDG->KR = 0x5555u;                      /* 解锁 */
    IWDG->PR = 4u;                           /* /64 */
    IWDG->RLR = 1249u;                       /* 1250×64/40000 ≈ 2.0 s */
    while (IWDG->SR & 0x3u) { }
    IWDG->KR = 0xAAAAu;
}
static void iwdg_feed(void) { IWDG->KR = 0xAAAAu; }

#if LOW_POWER_MODE
static void standby_after(uint32_t seconds)
{
    RCC->APB1ENR |= RCC_APB1ENR_PWREN | RCC_APB1ENR_BKPEN;
    (void)RCC->APB1ENR;
    PWR->CR |= PWR_CR_DBP;
    BKP->DR1 = (uint16_t)(g_round + 1u);     /* 记录下一轮序号 */
    RCC->BDCR |= RCC_BDCR_LSEON;
    while (!(RCC->BDCR & RCC_BDCR_LSERDY)) { }
    RCC->BDCR = (RCC->BDCR & ~(3u << 8)) | (1u << 8) | RCC_BDCR_RTCEN; /* RTCSEL=LSE */
    while (!(RTC->CRL & RTC_CRL_RTOFF)) { }
    RTC->CRL |= RTC_CRL_CNF;
    RTC->PRLH = 0u; RTC->PRLL = 32767u;      /* 32.768 kHz / 32768 = 1 Hz */
    RTC->CNTH = 0u; RTC->CNTL = 0u;
    RTC->ALRH = 0u; RTC->ALRL = seconds;
    RTC->CRL &= ~RTC_CRL_CNF;
    while (!(RTC->CRL & RTC_CRL_RTOFF)) { }
    RTC->CRL &= ~RTC_CRL_ALRF;
    RTC->CRH |= RTC_CRH_ALRIE;
    EXTI->IMR |= (1u << 17);
    EXTI->RTSR |= (1u << 17);
    PWR->CR |= PWR_CR_CWUF | PWR_CR_PDDS | PWR_CR_LPDS;  /* Standby */
    SCB->SCR |= SCB_SCR_SLEEPDEEP_Msk;
    __WFI();                                 /* Standby 唤醒即复位 */
    for (;;) { }
}
static void round_boot_init(void)
{
    RCC->APB1ENR |= RCC_APB1ENR_PWREN | RCC_APB1ENR_BKPEN;
    (void)RCC->APB1ENR;
    PWR->CR |= PWR_CR_DBP;
    g_from_standby = (RCC->CSR & RCC_CSR_SBF) ? 1u : 0u;
    g_round = g_from_standby ? (uint8_t)BKP->DR1 : 1u;
    if (!g_from_standby) BKP->DR1 = 1u;
    RCC->CSR |= RCC_CSR_RMVF;                /* 清复位标志 */
}
#endif

/* ---------- 任务 ---------- */
static void vSensorTask(void *arg)
{
    (void)arg;
    env_t e;
    TickType_t last = xTaskGetTickCount();
    for (;;) {
        int16_t tt, hh;
        e.dht_t = -9999; e.dht_h = -9999;
        if (dht11_read(&tt, &hh) == 0) { e.dht_t = tt; e.dht_h = hh; }
        if (bmp280_read(&e.bmp_t, &e.press) != 0) { e.bmp_t = -9999; e.press = -1; }
        e.light = light_read();
        g_sensor_tick = xTaskGetTickCount();
        (void)xQueueSend(xEnvQueue, &e, 0);
#if LOW_POWER_MODE
        vTaskDelay(portMAX_DELAY);           /* 一轮只采一次 */
#else
        vTaskDelayUntil(&last, pdMS_TO_TICKS(2000));
#endif
    }
}

static void vUplinkTask(void *arg)
{
    (void)arg;
    env_t e;
    uint32_t seq = 0;
    for (;;) {
        if (xQueueReceive(xEnvQueue, &e, portMAX_DELAY) != pdPASS) continue;
        seq++;
        printf("ENV,%lu,%d,%d,%ld,%ld,%u\r\n", (unsigned long)seq,
               (int)e.dht_t, (int)e.dht_h, (long)e.bmp_t, (long)e.press, (unsigned)e.light);
        g_uplink_tick = xTaskGetTickCount();
#if LOW_POWER_MODE
        xEventGroupSetBits(xEvents, EVT_UPLINK_DONE);
        vTaskDelay(portMAX_DELAY);
#endif
    }
}

static void vHousekeepingTask(void *arg)
{
    (void)arg;
#if LOW_POWER_MODE
    EventBits_t bits = xEventGroupWaitBits(xEvents, EVT_UPLINK_DONE, pdTRUE, pdFALSE,
                                           pdMS_TO_TICKS(10000));
    if (bits & EVT_UPLINK_DONE) {
        while (!(USART1->SR & USART_SR_TC)) { }
        printf("[pwr] round %u done, standby 60 s\r\n", (unsigned)g_round);
        while (!(USART1->SR & USART_SR_TC)) { }
        standby_after(60u);
    }
    NVIC_SystemReset();                      /* 超时：复位重来 */
#else
    for (;;) {
        TickType_t now = xTaskGetTickCount();
        int sensor_ok = (now - g_sensor_tick) < pdMS_TO_TICKS(5000);
        int uplink_ok = (now - g_uplink_tick) < pdMS_TO_TICKS(5000);
        if (sensor_ok && uplink_ok) iwdg_feed();
        GPIOB->ODR ^= (1u << 13);
        vTaskDelay(pdMS_TO_TICKS(500));
    }
#endif
}

int main(void)
{
    uart_tx_init();
    setvbuf(stdout, NULL, _IONBF, 0);
    SCB->AIRCR = 0x05FA0000u | (3u << 8);    /* PRIGROUP=011：4 位抢占、0 位子优先级 */
    dwt_init();

    RCC->APB2ENR |= RCC_APB2ENR_IOPBEN;
    (void)RCC->APB2ENR;
    GPIOB->CRH = (GPIOB->CRH & ~(0xFu << 20)) | (0x3u << 20); /* PB13 LED */
    GPIOB->BSRR = (1u << 13);

    dht_init();
    adc_init();
    if (bmp280_init() != 0) printf("[warn] BMP280 not found\r\n");

#if LOW_POWER_MODE
    round_boot_init();
    printf("\r\n[boot] round=%u%s\r\n", (unsigned)g_round,
           g_from_standby ? " (wake from standby)" : "");
#else
    iwdg_init();
    printf("\r\n[boot] env station continuous, IWDG 2 s\r\n");
#endif

    xEnvQueue = xQueueCreate(4, sizeof(env_t));
    xEvents   = xEventGroupCreate();
    if (!xEnvQueue || !xEvents) { printf("create failed\r\n"); for (;;) { } }
    xTaskCreate(vSensorTask,       "sensor", 384, NULL, 3, NULL);
    xTaskCreate(vUplinkTask,       "uplink", 512, NULL, 2, NULL);
    xTaskCreate(vHousekeepingTask, "house",  256, NULL, 1, NULL);

    vTaskStartScheduler();
    for (;;) { }
}
```

连续模式预期输出（每 2 s 一行；DHT/BMP 数值随环境变化）：

```text
[boot] env station continuous, IWDG 2 s
ENV,1,260,550,2500,101325,2410
ENV,2,261,550,2500,101324,2398
ENV,3,260,549,2501,101326,2422
...
```

把 `LOW_POWER_MODE` 改为 1，重新编译烧录，预期每 60 s 出现一轮（首次启动不带 `wake from standby`，之后带）：

```text
[boot] round=1
ENV,1,260,550,2500,101325,2410
[pwr] round 1 done, standby 60 s
（约 60 s 后）
[boot] round=2 (wake from standby)
ENV,1,260,550,2500,101325,2410
[pwr] round 2 done, standby 60 s
```

注意低功耗模式关闭了 IWDG：60 s 睡眠超出其最长超时；若坚持要看门狗，可把周期改为 15 s 并核对 LSI 偏差，或外接长超时看门狗；连续模式下拔掉 DHT11 或采集卡死，约 7 s 内会看门狗复位（心跳停 5 s + 看门狗 2 s）。

### Python 上位机画曲线

```python
# host_plot.py —— 读取 ENV CSV 并实时绘制四路曲线（pip install pyserial matplotlib）
import sys
import serial
import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation

def parse(line: str):
    f = line.strip().split(",")
    if len(f) != 7 or f[0] != "ENV":
        return None
    return (int(f[1]), int(f[2]) / 10.0, int(f[3]) / 10.0,
            int(f[4]) / 100.0, int(f[5]) / 100.0, int(f[6]))

def main(port: str):
    ser = serial.Serial(port, 115200, timeout=0.2)
    seq, temp, hum, press, light = [], [], [], [], []
    fig, ax = plt.subplots(2, 2, figsize=(10, 6))
    panels = ((ax[0, 0], temp, "Temperature (C)", "tab:red"),
              (ax[0, 1], hum, "Humidity (%)", "tab:blue"),
              (ax[1, 0], press, "Pressure (hPa)", "tab:green"),
              (ax[1, 1], light, "Light (raw)", "tab:orange"))

    def update(_):
        r = parse(ser.readline().decode(errors="ignore"))
        if r is None:
            return
        seq.append(r[0]); temp.append(r[1]); hum.append(r[2])
        press.append(r[3]); light.append(r[4])
        for a, y, title, color in panels:
            a.clear(); a.plot(seq, y, color=color)
            a.set_title(title); a.set_xlabel("seq"); a.grid(True, alpha=0.3)
        fig.tight_layout()

    ani = FuncAnimation(fig, update, interval=500, cache_frame_data=False)
    plt.show()

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "COM3")
```

预期结果：运行 `python host_plot.py COM3` 后弹出 2×2 窗口，温度、湿度、气压、光照四条曲线每 2 s 向左滚动更新；若数值为 `-999.9` 说明对应传感器读取失败，应先看串口日志与接线。串口被占用时 pyserial 会报 `PermissionError`，关闭串口助手或重新插拔即可；`leftover` 与半行由 `readline` 处理，若波特率不一致会看到解析失败或乱码。

## 进阶学习路线

- **RTOS 进阶**：队列集、流缓冲、任务通知数组、事件组、软件定时器、`vTaskList`/运行时间统计、MPU 与内存保护；对比 FreeRTOS、RT-Thread、Zephyr。
- **功耗与电源**：tickless idle、Stop/Standby 子模式、RTC 校准、VBAT 备份域、低 Iq LDO/DC-DC、能量收集与电池管理；用功耗分析仪建立“每轮电荷量”模型。
- **通信与联网**：ESP8266/ESP32 AT 或 MQTT、LoRa、BLE、CAN、RS-485、Modbus；把第 5 章协议升级为带序号、应答、重传与分片。
- **OTA 与安全**：A/B 槽、双 Bank、固件签名与安全启动、防回滚、加密传输、外部 Flash 映射、YMODEM/差分升级；理解“不可变 Bootloader”与最小可信基。
- **调试与验证**：SWD/JTAG、ETM/SWO、逻辑分析仪解码、单元测试（Unity/cmock）、静态分析（cppcheck）、MISRA C、故障注入、HIL 台架与老化测试。
- **资料与项目**：ST 的 RM0008、数据手册与勘误表、FreeRTOS 文档与《Mastering the FreeRTOS Real Time Kernel》、BMP280 数据手册；动手做 LoRa 环境节点、电池记录仪、无刷电机控制或带 OTA 的传感器网关。

## 面试高频与速查

**Q：用两分钟介绍这个环境监测站：需求、架构、关键取舍和指标？**
A：需求是 2 s 采集 DHT11、BMP280 与光敏，经 USART1 以 115200 输出 CSV，另做 60 s 唤醒的低功耗版。架构是“采集任务（优先级 3）→ 4 项队列 → 上报任务（优先级 2）→ 串口”，BMP280/OLED 共享 I2C 用互斥量；可靠性有 IWDG 2 s 心跳聚合与 A/B 双槽 OTA。指标：连续版约 20–30 KB Flash、约 12 KB RAM，低功耗版 60 s 占空比平均约 49 µA，2000 mAh 理论约 4.6 年，采集卡死约 7 s 内看门狗复位。取舍：低功耗选 Standby+RTC 而不是 tickless；电池版不开 IWDG（与 60 s 睡眠冲突）；OTA 用 A/B 双槽换防变砖。

**Q：为什么用 FreeRTOS，而不是裸机大循环？不用 RTOS 能不能做？**
A：采集、上报、看门狗守护、显示、按键多事件并存；DHT11 单次读要 20–30 ms、BMP280 强制模式要等 10 ms。裸机用状态机加定时器当然能做，但等待逻辑会拆得很碎，新增功能容易互相拖慢；RTOS 把等待变成阻塞、把周期和优先级显式化。代价是 8 KB 堆、任务栈、tick 与优先级设计；F1 的 20 KB RAM 仍可跑 3–5 个任务。选型要看团队与维护成本，不是“上 RTOS 就更专业”。

**Q：低功耗怎么做到约 49 µA？Sleep、Stop、Standby 怎么选？为什么不用 tickless？**
A：Sleep 只停 CPU，外设仍耗电，适合短睡；Stop 保留 SRAM 与寄存器，但要恢复时钟、UART、ADC；Standby 断 1.8 V 域、只留备份域，唤醒即复位，典型 µA 级。60 s 周期用 Standby+RTC 最干净：醒 80 ms 采完发完，设 60 s 闹钟进 Standby；平均电流按占空比约 49 µA。tickless 要让移植层用 RTC 补偿 tick，Stop 下 UART/DMA 停止、恢复要重初始化，建议先跑通连续版再评估。注意实测时断开调试器、USB-TTL 与 LED，并换低 Iq LDO。

**Q：60 s 睡眠和 IWDG 怎么共存？**
A：不共存。IWDG 启动后不能关，Stop/Standby 下仍计数；12 位最长标称约 26 s（60 kHz 时约 17.5 s），60 s 必然复位。可选方案：① 低功耗版不开 IWDG，靠 RTC 唤醒与上电复位自愈；② 唤醒周期压到 15 s 内并留 LSI 余量；③ 外接长超时看门狗（如 TPL5010）；④ 用 IWDG 复位本身当唤醒/自愈手段（备份寄存器记轮次，注意频繁重启）。连续供电版保留 IWDG。这个冲突必须在方案阶段决定，不能最后硬加。

**Q：看门狗怎么喂才不是“白喂”？复位原因怎么记录？**
A：不是守护任务定时喂，而是心跳聚合：采集成功更新一个时间戳、上报成功更新另一个，守护任务每 500 ms 检查两个时间戳都在 5 s 内才喂；任一任务卡死，看门狗在 1.33–2.67 s 内复位。开机读 `RCC->CSR` 的 `IWDGRSTF`/`SFTRSTF`/`PORRSTF`，清 `RMVF`，把复位原因与轮次写入 `BKP->DRx` 或日志。调试时可置位 `DBGMCU->CR` 的 `DBG_IWDG_STOP` 冻结看门狗，发布版务必清掉。阈值要大于正常周期加抖动，又要小于看门狗超时。

**Q：DHT11 的时序和临界区怎么处理？BMP280 为什么用强制模式？**
A：DHT11 是单总线：主机拉低至少 18 ms，释放后从机回低 80 µs、高 80 µs，随后 40 位；每位先低 50 µs，高电平 26–28 µs 为 0、70 µs 为 1，最后 8 位是校验和。上电等约 1 s、读取间隔至少 1 s。40 位约 4–5 ms，被中断打断会采样错位，所以用 `taskENTER_CRITICAL()` 包住；代价是 tick 与串口推迟 5 ms，2 s 周期可接受，更高采样率应改输入捕获或专用库。BMP280 选强制模式：写 `0xF4=0x25` 触发一次温度+气压转换，等 10 ms 读 6 字节，然后自动回睡眠，适合 2 s 周期省电；补偿按手册 4.2.2 的 64 位定点，温度单位 0.01 °C、气压 Q24.8 右移 8 位得 Pa。

**Q：A/B 双槽 OTA 怎么防变砖？掉电在三个阶段怎么恢复？跳转前要做什么？**
A：新固件只写非活动槽，整包 CRC32 与长度校验通过才写元数据并切换；元数据双页交替写 + magic；新固件以 trial=1 试运行，30 s 内自检成功写 trial=0，否则看门狗/连续重启后回退旧槽（旧槽一直保留）。掉电恢复：写 B 槽中途掉电→B 不完整、元数据仍指 A，重启跑 A，B 作废重写；元数据写一半→双页交替取有效页；试运行中掉电→trial 仍为 1，尝试次数超限则回退。跳转前：关中断、停 SysTick、清 PendSV/SysTick 挂起、设 VTOR、`__DSB()`/`__ISB()`、设 MSP，并校验 MSP 在 RAM 范围、复位向量在槽内，最后跳槽内复位向量。App 必须按槽地址链接。

**Q：HardFault 现场怎么定位？**
A：先看 `EXC_RETURN`（在 LR 里）：`0xFFFFFFFD` 表示线程模式用 PSP（故障在任务里），`0xFFFFFFF9` 线程 MSP，`0xFFFFFFF1` 处理模式 MSP；bit4 为 0（如 `0xFFFFFFED`）表示栈帧含 18 字浮点现场，先 `frame += 18`。基本帧里 `frame[6]` 是 PC、`frame[5]` 是 LR、`frame[7]` 是 xPSR，再打印 R0–R3/R12。读 `CFSR`：`BFARVALID`（bit15）+`PRECISERR`（bit9）表示精确总线错误，看 `BFAR`；`UNALIGNED`（bit24）、`INVSTATE`（bit17）也常见。读 `HFSR` 的 `FORCED`（bit30）判断是否由可配置故障升级。最后用 `arm-none-eabi-addr2line -e app.elf <PC>` 与 `.map` 定位到函数/行；PC 随机时优先怀疑栈溢出、野指针或数组越界；`CFSR=0` 但 `HFSR.FORCED=1` 时查取指/向量表/栈帧是否被破坏。

**Q：电池寿命怎么算？为什么万用表测不准 µA？实际怎么测？**
A：平均电流按占空比加权：2000 mAh ÷ 49.3 µA ≈ 4.1×10⁴ h ≈ 4.6 年，实际按 2–3 年评估。万用表 mA 档分辨率不够，取样电阻的 burden voltage 会让 MCU 欠压甚至复位，也抓不到 20 ms 级脉冲。可用高边电流计（INA219/INA226、Joulescope）或大取样电阻 + 低失调运放/差分 ADC；快速对照可用 1000 µF 电容放电法（只测平均）。测前断开调试器、USB 串口（CH340 吃几 mA）与 LED，逐项排除 LDO 静态电流（AMS1117 约 5 mA）、I2C 上拉、传感器待机与悬空引脚；记录“睡眠电流、唤醒平均电流、单次唤醒电荷量”。

**Q：如果要把这台设备量产，你会补什么？**
A：验收脚本化与产线治具（通信、传感器、Flash 读写、电流、LED、序列号）；校准与配置写入（传感器零偏、版本、设备 ID）；Bootloader 验签与防回滚、安全启动；复位原因与故障码上报；日志限速与远程诊断；电源/EMC 与结构复核；传感器一致性与长期漂移；老化、断电循环、串口热插拔测试；文档（pinmap、协议、测试计划、故障码表）。低功耗还要逐台测睡眠电流，不能只测首件。

**一句话记住**

- 先定验收口径（2 s 采样、CSV 七字段、60 s 唤醒、故障 7 s 内复位），再写任务与预算。
- DHT11 是微秒级单总线，读 40 位关中断；BMP280 强制模式 `0xF4=0x25` 等 10 ms，Q24.8 右移 8 位。
- 平均电流 = 醒着电荷 + 睡着电荷 除以周期；缩短唤醒窗口比换大电池更有效。
- IWDG 最长约 26 s，60 s 睡眠与它硬冲突；心跳聚合后再喂狗，开机读复位原因。
- OTA 只动非活动槽、整包 CRC32、trial 试运行、失败回滚，跳转前设 VTOR/MSP 并关中断；HardFault 先读 `EXC_RETURN`/`CFSR`/`HFSR`/`BFAR`，再用 `addr2line` 对 PC。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| DHT11 一直读失败或全 0 | 上电未等待 1 s；读取间隔 <1 s；数据线无上拉；关中断期间被更长中断打断 | 上电延时 1 s；周期 ≥1 s；4.7–10 kΩ 上拉；读 40 位时用临界区，并缩短其他 ISR |
| BMP280 读不到 ID 或读数乱跳 | 地址用错（0x76/0x77）；I2C 上拉缺失；强制模式没等 10 ms；Q24.8 未右移 8 位 | 读 `0xD0` 应为 `0x58`；核对地址引脚；等待 10 ms；补偿结果 `>> 8` 得 Pa |
| 低功耗电流降不下来 | LDO 静态电流大（如 AMS1117 约 5 mA）；CH340/调试器/电源灯/上拉耗电；外设时钟未关 | 换低 Iq LDO 或直供；测前断开调试器与 USB 串口；关外设时钟与 LED；逐路测量 |
| 睡下去不醒或频繁重启 | RTC 闹钟未使能/EXTI17 未配；LSE 未起振；Standby 未清唤醒标志 | 检查 `BDCR` 与 `LSERDY`；确认 RTC 时钟源与 1 Hz 分频；按手册清 `WUF/ALRF` |
| 看门狗误复位 | 喂狗任务优先级低或被阻塞；DHT11 临界区过长；心跳阈值小于正常周期；LSI 偏快 | 提高守护任务优先级或独立喂狗；阈值取 2–3 倍周期；核算 LSI 30–60 kHz 的最坏超时 |
| OTA 后设备变砖 | 擦活动槽前未校验新槽；元数据写一半掉电；App 未按槽地址链接；VTOR/MSP 未设 | 先写非活动槽并整包 CRC；元数据双页交替；校验向量表与 MSP；App 设 `VTOR` |
| HardFault 只看到随机 PC | 栈溢出破坏栈帧；扩展帧偏移未处理；优化内联导致 PC 对应不准；HardFault 里再触发异常 | 处理 `EXC_RETURN` 扩展帧；用未优化构建；开栈溢出检测；先定位 BFAR/CFSR 再查 PC |
| 串口只打印 `[boot]` 就停住或反复重启 | 任务创建失败（堆不足/栈过大）；`bmp280_init()` 在 I2C 无 ACK 时死等；看门狗在初始化阶段就启动并超时 | 检查 `xTaskCreate`/`xQueueCreate` 返回值与堆余量；I2C/单总线加超时；初始化完成后再启动 IWDG |
| CSV 中温度为 `-9999` 或气压为 `-1` | DHT11 读取失败（上拉、时序、间隔不足）或 BMP280 地址/补偿问题 | 看返回码与错误日志；量上拉与供电；确认 `0xF4=0x25` 后等 10 ms；先读 ID `0x58` 再谈换算 |
| 低功耗版唤醒后串口乱码或首行丢失 | Standby 唤醒即复位，时钟未稳就初始化；RTC/EXTI17 未配好；串口未重新初始化 | 启动后先等时钟稳定再初始化 UART/传感器；检查 `BDCR` 的 LSE 与 RTC 配置；先打印 `[boot]` 再初始化慢外设 |
| 回滚后仍反复重启或升级状态错乱 | 元数据写一半/双页未交替；trial 计数逻辑错误；旧槽也被擦坏 | 元数据双页 + magic/CRC；trial 计数存备份寄存器；新槽校验通过前不擦旧槽；做断电演练 |

### 排错命令与定位步骤

1. **开机先读复位原因与版本**：把复位原因打印放在 `main` 里、初始化慢外设之前；低功耗版要等 `round_boot_init()` 读完 `SBF` 再清 `RMVF`，否则会误判“首次上电”。

   ```c
   /* 启动日志：版本与复位原因（放在 main 里；低功耗版在 round_boot_init() 之后调用） */
   uint32_t csr = RCC->CSR;
   printf("[boot] ver=%s rst=", FW_VERSION);
   if (csr & RCC_CSR_IWDGRSTF) printf("IWDG ");
   if (csr & RCC_CSR_SFTRSTF)  printf("SW ");
   if (csr & RCC_CSR_PORRSTF)  printf("POR ");
   printf("\r\n");
   /* 连续版可在此后 RCC->CSR |= RCC_CSR_RMVF; 低功耗版交给 round_boot_init() 统一清 */
   ```

   期望：冷启动 `[boot] ver=1.0.0 rst=POR`；看门狗复位 `rst=IWDG`；OTA 软复位 `rst=SW`。如果每次都是 `POR` 却怀疑看门狗，检查是否在打印前就清了 `RMVF`，或 `IWDG` 根本没启动。

   如果启动后进了 HardFault，把串口打印的 PC 交给 `addr2line`，配合 `.map` 与 GDB 栈帧；确认故障发生在任务（PSP）还是中断（MSP），再决定查栈溢出还是查外设。

   ```bash
   # 1) 串口打印过 PC（如 0x08001234）时，直接定位函数与源码行；需 -g 构建且未被完全优化掉
   arm-none-eabi-addr2line -e build/continuous/env_station.elf -f -C 0x08001234
   # 期望输出形如：vSensorTask / src/main.c:209（行号依编译产物而变）
   # 2) 没有串口现场时，用 OpenOCD + GDB 读栈帧（另开终端先启动 OpenOCD）
   # openocd -f interface/stlink.cfg -f target/stm32f1x.cfg
   arm-none-eabi-gdb build/continuous/env_station.elf \
     -ex "target extended-remote :3333" \
     -ex "monitor reset halt" \
     -ex "bt" -ex "info registers" \
     -ex "p/x \$lr" -ex "p/x \$psp" -ex "x/8wx \$psp"
   ```

   期望：`$lr` 为 `0xfffffffd` 时表示故障在任务、`$psp` 指向任务栈；`x/8wx $psp` 的第 7 个字（`frame[6]`）是 PC。若 `$lr` 的 bit4 为 0（如 `0xffffffed`），说明栈帧含 18 字浮点现场，取 PC 前要 `frame += 18`。PC 落在任务栈附近或随机值时，先查栈溢出与数组越界，再查外设地址。

2. **逻辑分析仪抓三路信号**：BMP280（软件 I2C，地址 `0x76`）写 `0xF4=0x25` 后等 10 ms，再读 `0xF7` 起 6 字节，解码应看到 `S 0xEC ACK 0xF4 ACK 0x25 ACK P` 与 `S 0xEC ACK 0xF7 ACK Sr 0xED ACK 6 字节 NACK P`；DHT11（PA1）主机拉低 ≥18 ms、从机回 80 µs 低 + 80 µs 高、随后 40 位，每位先低 50 µs、高 26–28 µs 为 0、70 µs 为 1，采样率建议 ≥2 Msps；USART1 按 115200 8N1 解码，核对 `ENV` 行的字段与位宽。DHT 波形被拉长或中断，优先查临界区是否覆盖了 40 位。

3. **测电流要在“真实负载”下测**：断开调试器与 USB-TTL，用高边电流计串在电池/稳压输出与板子之间；记录睡眠电流、唤醒平均电流、单次唤醒电荷量（mA × ms ≈ µC）。按 80 ms、28 mA 算，单轮约 2240 µC，60 s 周期平均约 49 µA（含 12 µA 睡眠电流）。若测到几百 µA，先查 LDO 静态电流、上拉、LED、悬空引脚与调试器；若测到几 mA，查是否还在 Standby 之外、串口是否没关。

4. **OTA 回滚演练**：先算镜像长度与 CRC32（`zlib.crc32` 与 Bootloader 的 `crc32` 实现一致），再分别把“写槽中途断电”“元数据写一半”“试运行不确认”三种故障注入进去；每次重新上电确认实际启动的槽与版本。

   ```bash
   # 镜像长度与标准 CRC-32（与 bootloader.c 的 crc32 实现一致）
   python -c "import pathlib,zlib; b=pathlib.Path('build/ota/env_station.bin').read_bytes(); print(len(b), hex(zlib.crc32(b) & 0xffffffff))"
   # 期望输出示例（长度随镜像变化）：24308 0x1a2b3c4d
   ```

   验收口径：坏 CRC 的新槽不切换；写槽中途掉电仍启动旧槽；试运行不确认且重试次数超限后回退旧槽；Bootloader 跳转前可翻转一个 GPIO，用示波器确认“校验 → 跳转”的时序。若 App 启动后立刻 HardFault，回到“App 是否按槽地址链接、VTOR 是否设置、跳转前是否关中断”三项检查。

5. **CSV 采集与离线验收**：把“肉眼看着对”变成脚本判定，正常与异常日志都要覆盖。

   ```bash
   # 采集 6 行 ENV 并离线验收；期望 PASS 且序号检查通过
   python tools/capture_env.py COM3 --lines 6 --out capture.log
   python tools/check_env_log.py capture.log --min-lines 5
   ```

   期望输出类似 `PASS 6 行；序号检查通过（分 1 段）；DHT11 有效 6/6；BMP280 有效 6/6；光照 2398..2422`。把 `capture.log` 中某行序号改跳变、`light` 改成 `5000`、DHT 温度改 `900`，脚本应分别报 FAIL 并返回非 0；这比“再烧一次看看”可靠。

### 工程实践建议

- **需求先写成验收脚本**：把“2 s 采样、7 字段 CSV、60 s 唤醒、故障 7 s 内复位”等变成可执行断言（`check_env_log.py`）和台架步骤（`test-plan.md`），而不是口头约定；每次改固件后重跑同一套验收。
- **预算表跟着代码走**：RAM（内核堆 8 KB、主栈 1 KB、全局/队列/任务栈）、Flash（连续版 20–30 KB、Boot 16 KB + A/B 各 52 KB）、电流（睡眠/唤醒/平均）各一张表，版本迭代时更新；超预算先砍功能或改方案，不要等联调才发现。
- **失败要可见、可分类**：每个传感器读取返回明确错误码，CSV 用哨兵值，启动日志打版本/复位原因/传感器 ID；不要静默返回 0 或沿用旧值。看门狗复位原因、OTA 槽号、升级结果都要可查询。
- **看门狗与低功耗在方案阶段定**：先决定“电池版不开 IWDG”“连续版心跳聚合”，再写代码；不要在最后一天给 60 s 睡眠硬加 2 s 看门狗。喂狗必须依赖“关键任务都活着”，而不是“守护任务还活着”。
- **OTA 只动非活动槽，元数据原子写**：新镜像整包 CRC32、向量表与 MSP 校验通过才切换；trial + 尝试次数 + 双页元数据；旧槽永远保留到新槽确认。台架必须做“断电/坏包/不确认”三种演练，不能只测成功路径。
- **日志与可观测性**：`[boot]`/`[warn]`/`[pwr]`/`ENV` 前缀固定；调试日志限速、量产可关；保留一个工程模式（如长按按键或特定串口命令）查看版本、任务高水位、堆余量与复位原因；日志本身也要能进 `check_env_log.py` 验收。
- **低功耗是系统工程**：LDO/DC-DC 静态电流、上拉、LED、调试器、传感器待机、悬空引脚都会毁掉 µA 级预算；先做电流预算与选型，再谈代码优化；实测用高边电流计与电容法交叉验证，记录每轮电荷量。
- **台架与量产测试提前想**：产线治具要能自动完成烧录、串口握手、传感器读数范围检查、Flash 读写、电流测试、LED 与序列号写入；测试点与测试命令在原理图阶段就留出来（测试焊盘、串口、SWD）。

## 项目实战：环境监测站

前面几节给出了固件主体；这一节把它收成一个可交付工程：目录结构、构建与烧录、采集与验收脚本、运行方式、预期输出与验收标准。默认硬件是 STM32F103C8 最小系统板 + USB-TTL；有 F103CB（128 KB Flash）时再启用 OTA 版。固件源码在“综合项目实现与预期结果”一节，Bootloader 在“Bootloader、A/B 分区与 OTA”一节，FreeRTOS 配置沿用第 7 章。

### 项目目标与交付物

**必做（连续版）**：

- 2 s 周期采集 DHT11 温湿度、BMP280 温度/气压、光敏 ADC（PA0），经 USART1（115200 8N1）输出 7 字段 CSV；
- FreeRTOS 三任务（采集 384 字、上报 512 字、守护 256 字）+ 4 项队列 + 事件组；I2C 用软件实现，PB6/PB7；
- 连续版启用 IWDG 2 s，心跳聚合喂狗；采集或上报卡死约 7 s 内复位，并在开机日志中标注 `IWDG`；
- 交付构建脚本、CSV 采集与验收脚本、`docs/pinmap.md`、`docs/protocol.md`、`docs/test-plan.md` 与一份实测验收记录。

**选做（低功耗版）**：把 `LOW_POWER_MODE` 置 1，每 60 s 由 RTC 唤醒一轮，采完发完进 Standby；该版本不启用 IWDG（原因见“独立看门狗 IWDG”）。

**选做（OTA 版）**：F103CB + Bootloader + A/B 双槽，验证“新槽校验 → 跳转 → 试运行确认 → 失败回滚”。升级接收端可复用第 5 章二进制协议扩展；没有接收端时，也可用调试器写入槽与元数据做板级验证。

### 项目结构

```text
env-station/
├── Makefile                      # 构建/烧录/清理；MODE=ota 构建 Bootloader + 槽 A 应用
├── linker/
│   ├── stm32f103c8.ld            # 连续版：App 链接到 0x08000000（64 KB）
│   ├── stm32f103cb_ota.ld        # OTA 版：App 链接到 0x08004000（Slot A，52 KB）
│   └── stm32f103cb_boot.ld       # OTA 版：Bootloader 16 KB @0x08000000
├── startup/
│   └── startup_stm32f10x_md.s    # 向量表、Reset_Handler，调用 SystemInit
├── vendor/                       # ST CMSIS/StdPeriph（stm32f10x.h、system_stm32f10x.c 等）
├── freertos/
│   ├── FreeRTOSConfig.h          # 第 7 章配置：1 ms tick、8 KB heap、4 位优先级
│   ├── tasks.c  queue.c  list.c  event_groups.c  timers.c
│   ├── include/                  # FreeRTOS.h、task.h、queue.h、semphr.h、event_groups.h 等
│   └── portable/
│       ├── GCC/ARM_CM3/          # port.c、portmacro.h
│       └── MemMang/heap_4.c      # 内核堆实现
├── bootloader/
│   └── bootloader.c              # A/B 校验与跳转；仅 MODE=ota 编译
├── src/
│   ├── board.h                   # 引脚、版本号 FW_VERSION、常量
│   ├── main.c                    # 任务、DHT11、ADC、低功耗、IWDG、CSV 上报
│   └── bmp280.c / bmp280.h       # 强制模式 + 64 位补偿
├── tools/
│   ├── capture_env.py            # 串口采集 N 行 ENV 到文件
│   └── check_env_log.py          # 离线验收：字段、序号、范围、哨兵值
├── host/
│   ├── host_plot.py              # 实时四路曲线
│   └── host_uart.py              # 第 5 章二进制协议联调（可选）
├── docs/
│   ├── pinmap.md                 # 引脚与外设分配
│   ├── protocol.md               # CSV 字段/单位/哨兵值；二进制协议（如用）
│   └── test-plan.md              # 功能/功耗/可靠性/OTA 验收项
└── build/                        # 生成物：.elf/.bin/.hex/.map，不入库
```

引脚分配以 `docs/pinmap.md` 为准，代码里用宏引用：

| 功能 | 引脚/外设 | 说明 |
| --- | --- | --- |
| 光敏分压 | PA0 / ADC1_IN0 | 模拟输入，55.5 周期采样，原始值 0–4095 |
| DHT11 | PA1 | 开漏输出 + 4.7–10 kΩ 上拉；上电等 1 s，周期 ≥2 s |
| USART1 | PA9 TX / PA10 RX | 115200 8N1，启动日志与 CSV |
| BMP280 | PB6 SCL / PB7 SDA | 软件 I2C，7 位地址 `0x76`（SDO 接低） |
| 状态 LED | PB13 | 推挽输出，低电平点亮；守护任务 500 ms 翻转 |
| 调试口 | SWDIO / SWCLK | ST-Link + OpenOCD；发布固件保留 SWD，量产可加读保护 |

### 关键代码：构建、采集与验收

固件主体不重复粘贴，对应关系如下：

| 模块 | 代码位置 | 职责 |
| --- | --- | --- |
| 任务与采集 | 本章“综合项目实现与预期结果”的 `main.c`（工程中 `src/main.c`） | DHT11/ADC 采集、三任务、CSV、IWDG、Standby |
| BMP280 驱动 | 本章 `bmp280.c`（工程中 `src/bmp280.c`） | 强制模式、64 位补偿、Q24.8 输出 Pa |
| Bootloader | 本章 `bootloader.c`（工程中 `bootloader/bootloader.c`） | 向量表/CRC32 校验、槽选择、跳转 |
| FreeRTOS 配置 | 第 7 章 `FreeRTOSConfig.h`（工程中 `freertos/FreeRTOSConfig.h`） | 1 ms tick、8 KB 堆、溢出/分配失败钩子 |
| 上位机曲线 | 本章 `host_plot.py`（工程中 `host/host_plot.py`） | 解析 CSV 并实时画四路曲线 |

`Makefile`（节选，直接可改路径使用）：

```makefile
# Makefile —— 环境监测站（默认 MODE=continuous；make MODE=ota 构建 A/B OTA 版）
CC      := arm-none-eabi-gcc
OBJCOPY := arm-none-eabi-objcopy
SIZE    := arm-none-eabi-size
MODE    ?= continuous
BUILD   := build/$(MODE)

CFLAGS  := -mcpu=cortex-m3 -mthumb -O2 -g -Wall -Wextra \
           -ffunction-sections -fdata-sections \
           -DSTM32F10X_MD -DUSE_STDPERIPH_DRIVER \
           -Ivendor/CMSIS -Ivendor/StdPeriph/inc -Ifreertos -Ifreertos/include -Isrc
LDFLAGS := -nostartfiles -Wl,--gc-sections -specs=nano.specs -specs=nosys.specs

# 启动文件会调用 SystemInit（默认 8 MHz HSE × 9 = 72 MHz），必须把 system_stm32f10x.c 编进来
COMMON_SRCS := startup/startup_stm32f10x_md.s \
               vendor/StdPeriph/src/system_stm32f10x.c \
               freertos/tasks.c freertos/queue.c freertos/list.c \
               freertos/event_groups.c freertos/timers.c \
               freertos/portable/GCC/ARM_CM3/port.c \
               freertos/portable/MemMang/heap_4.c
APP_SRCS    := $(COMMON_SRCS) src/main.c src/bmp280.c
BOOT_SRCS   := $(COMMON_SRCS) bootloader/bootloader.c

ifeq ($(MODE),ota)
  APP_LD   := linker/stm32f103cb_ota.ld
  APP_ADDR := 0x08004000
  GOALS    := $(BUILD)/bootloader.bin $(BUILD)/env_station.bin
else
  APP_LD   := linker/stm32f103c8.ld
  APP_ADDR := 0x08000000
  GOALS    := $(BUILD)/env_station.bin
endif

APP_OBJS  := $(patsubst %.c,$(BUILD)/app/%.o,$(patsubst %.s,$(BUILD)/app/%.o,$(APP_SRCS)))
BOOT_OBJS := $(patsubst %.c,$(BUILD)/boot/%.o,$(patsubst %.s,$(BUILD)/boot/%.o,$(BOOT_SRCS)))

all: $(GOALS)
	$(SIZE) $(BUILD)/env_station.elf

$(BUILD)/app/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD)/app/%.o: %.s
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD)/boot/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD)/boot/%.o: %.s
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD)/env_station.elf: $(APP_OBJS) $(APP_LD)
	$(CC) $(CFLAGS) $(APP_OBJS) -T $(APP_LD) $(LDFLAGS) \
	      -Wl,-Map=$(BUILD)/env_station.map -o $@

$(BUILD)/bootloader.elf: $(BOOT_OBJS) linker/stm32f103cb_boot.ld
	$(CC) $(CFLAGS) $(BOOT_OBJS) -T linker/stm32f103cb_boot.ld $(LDFLAGS) \
	      -Wl,-Map=$(BUILD)/bootloader.map -o $@

%.bin: %.elf
	$(OBJCOPY) -O binary $< $@

%.hex: %.elf
	$(OBJCOPY) -O ihex $< $@

ifeq ($(MODE),ota)
flash: $(BUILD)/bootloader.bin $(BUILD)/env_station.bin
	openocd -f interface/stlink.cfg -f target/stm32f1x.cfg \
	  -c "init; reset halt" \
	  -c "program $(BUILD)/bootloader.bin 0x08000000 verify" \
	  -c "program $(BUILD)/env_station.bin $(APP_ADDR) verify" \
	  -c "reset; exit"
else
flash: $(BUILD)/env_station.bin
	openocd -f interface/stlink.cfg -f target/stm32f1x.cfg \
	  -c "program $(BUILD)/env_station.bin $(APP_ADDR) verify reset exit"
endif

clean:
	rm -rf build
```

这里 `-nostartfiles` 是因为 `startup_stm32f10x_md.s` 已经提供 `Reset_Handler`；`-specs=nano.specs -specs=nosys.specs` 用 newlib-nano 并补齐底层桩，`_write` 由 `main.c` 提供。代码只用整数格式化，所以不需要 `-u _printf_float`。**注意**：`main.c` 里的波特率、DWT 延时都按 72 MHz 写死，若 HSE 未起振或 `SystemInit` 没被调用，芯片会跑在 HSI 8 MHz，串口必然乱码——先把时钟跑对，再查串口。

`tools/capture_env.py`（串口采集，需 `pip install pyserial`）：

```python
#!/usr/bin/env python3
# tools/capture_env.py —— 从串口采集若干行 ENV CSV 写文件（pip install pyserial）
# 用法：python tools/capture_env.py COM3 --lines 6 --out capture.log
import argparse
import serial


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("port", help="串口号，如 COM3 或 /dev/ttyUSB0")
    ap.add_argument("--lines", type=int, default=6, help="采集多少行 ENV 记录")
    ap.add_argument("--out", default="capture.log", help="输出文件")
    ap.add_argument("--baud", type=int, default=115200)
    args = ap.parse_args()

    got = 0
    with serial.Serial(args.port, args.baud, timeout=2) as ser, \
            open(args.out, "w", encoding="utf-8") as f:
        while got < args.lines:
            line = ser.readline().decode("utf-8", errors="ignore").strip()
            if not line:
                continue
            print(line)
            if line.startswith("ENV,"):
                f.write(line + "\n")
                got += 1
    print(f"saved {got} lines -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```

`tools/check_env_log.py`（离线验收，只依赖标准库）：

```python
#!/usr/bin/env python3
# tools/check_env_log.py —— 离线验收 ENV CSV 日志（只依赖标准库）
# 用法：python tools/check_env_log.py capture.log [--min-lines 5]
# 规则：每行 7 字段；序号在段内从 1 连续；[boot] 行视为分段边界（重启/新一轮）
import argparse
import sys

DHT_T_RANGE = (0, 500)         # 0.1 °C，DHT11 量程 0–50 °C
DHT_H_RANGE = (200, 900)       # 0.1 %RH，DHT11 量程 20–90 %RH
BMP_T_RANGE = (0, 5000)        # 0.01 °C
PRESS_RANGE = (30000, 110000)  # Pa
LIGHT_RANGE = (0, 4095)        # 12 位 ADC
DHT_FAIL = -9999
BMP_FAIL = -9999
PRESS_FAIL = -1


def parse(line: str):
    parts = line.strip().split(",")
    if len(parts) != 7 or parts[0] != "ENV":
        return None
    try:
        seq, dht_t, dht_h, bmp_t, press, light = (int(x) for x in parts[1:])
    except ValueError:
        return None
    return seq, dht_t, dht_h, bmp_t, press, light


def in_range(v: int, lo_hi) -> bool:
    return lo_hi[0] <= v <= lo_hi[1]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("log", help="串口抓取或保存的日志文件")
    ap.add_argument("--min-lines", type=int, default=5)
    args = ap.parse_args()

    errors = []
    rows = valid_dht = valid_bmp = 0
    last_seq = 0
    light_lo, light_hi = 10**9, -1
    restart_pending = False       # 见到 [boot] 后，下一条 ENV 允许从序号 1 重新开始
    segments = 0

    with open(args.log, encoding="utf-8-sig", errors="ignore") as f:
        for lineno, line in enumerate(f, 1):
            s = line.strip()
            if not s:
                continue
            rec = parse(s)
            if rec is None:
                if s.startswith("ENV,"):
                    errors.append(f"第 {lineno} 行格式错误：{s}")
                elif s.startswith("[boot]"):
                    restart_pending = True      # 重启/新一轮，序号从 1 重新计
                continue                        # 忽略 [boot]/[pwr] 等日志行

            seq, dht_t, dht_h, bmp_t, press, light = rec
            rows += 1
            if restart_pending or rows == 1:
                last_seq = 0
                restart_pending = False
                segments += 1
            if seq != last_seq + 1:
                errors.append(f"第 {lineno} 行序号不连续：{last_seq} -> {seq}")
            last_seq = seq

            if dht_t == DHT_FAIL:
                if dht_h != DHT_FAIL:
                    errors.append(f"第 {lineno} 行 DHT 哨兵不一致：t={dht_t} h={dht_h}")
            else:
                valid_dht += 1
                if not (in_range(dht_t, DHT_T_RANGE) and in_range(dht_h, DHT_H_RANGE)):
                    errors.append(f"第 {lineno} 行 DHT 越界：t={dht_t} h={dht_h}")
            if bmp_t == BMP_FAIL:
                if press != PRESS_FAIL:
                    errors.append(f"第 {lineno} 行 BMP 哨兵不一致：t={bmp_t} p={press}")
            else:
                valid_bmp += 1
                if not (in_range(bmp_t, BMP_T_RANGE) and in_range(press, PRESS_RANGE)):
                    errors.append(f"第 {lineno} 行 BMP 越界：t={bmp_t} p={press}")
            if not in_range(light, LIGHT_RANGE):
                errors.append(f"第 {lineno} 行光照越界：{light}")
            light_lo, light_hi = min(light_lo, light), max(light_hi, light)

    if rows < args.min_lines:
        errors.append(f"有效 ENV 行数 {rows} < {args.min_lines}")

    if errors:
        for e in errors:
            print(f"[FAIL] {e}")
        print(f"FAIL：共 {len(errors)} 个问题（有效行 {rows}）")
        return 1
    print(f"PASS {rows} 行；序号检查通过（分 {segments} 段）；"
          f"DHT11 有效 {valid_dht}/{rows}；BMP280 有效 {valid_bmp}/{rows}；"
          f"光照 {light_lo}..{light_hi}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

这两个脚本都不依赖第三方库（`capture_env.py` 依赖 `pyserial`），既能接真实串口，也能对已有日志做离线回归；`check_env_log.py` 把 `[boot]` 当作分段边界：连续版一段内序号必须从 1 连续递增，低功耗版每轮重新打印 `[boot]`，多轮日志也能分段校验。把它们纳入仓库，验收就从“看一眼”变成可重复的判定。

### 运行方式

**连续版（F103C8）**：

```bash
# 构建、烧录并观察（ST-Link + OpenOCD；也可用 STM32CubeProgrammer 烧 .bin）
make
make flash
python -m serial.tools.miniterm COM3 115200

# 另开终端：采集 6 行、离线验收、画曲线
python tools/capture_env.py COM3 --lines 6 --out capture.log
python tools/check_env_log.py capture.log --min-lines 5
python host/host_plot.py COM3
```

**低功耗版（F103C8）**：把 `src/main.c` 里的 `#define LOW_POWER_MODE 0` 改为 `1`，重新 `make && make flash`。串口每 60 s 出现一轮 `[boot] round=N`、`ENV` 与 `[pwr] round N done, standby 60 s`；测电流时断开 USB-TTL 与调试器，调试完把宏改回 0。

**OTA 版（F103CB）**：

```bash
make MODE=ota            # 生成 build/ota/bootloader.bin 与 build/ota/env_station.bin（链接到 0x08004000）
make MODE=ota flash      # 烧 Bootloader @0x08000000 与初始 Slot A @0x08004000
```

之后由 App 接收新镜像、写非活动槽并更新元数据后软复位；接收端按第 5 章帧协议扩展命令即可。没有接收端时，可用调试器把镜像写入另一槽并写元数据做板级验证。无论哪种方式，都要做“写槽中途断电、元数据写一半、试运行不确认”三种演练并确认能回滚。

### 预期输出

构建（数值随工具链与 FreeRTOS 版本浮动，重点看 RAM/Flash 是否在预算内）：

```text
$ make
...
   text    data     bss     dec     hex filename
  24176     132   11240   35548    8adc build/continuous/env_station.elf
```

连续版启动与上报（启动日志已按“排错命令与定位步骤”补上 `ver` 与 `rst`）：

```text
[boot] ver=1.0.0 rst=POR
[boot] env station continuous, IWDG 2 s
ENV,1,260,550,2500,101325,2410
ENV,2,261,550,2500,101324,2398
ENV,3,260,549,2501,101326,2422
...
```

采集与验收：

```text
saved 6 lines -> capture.log
PASS 6 行；序号检查通过（分 1 段）；DHT11 有效 6/6；BMP280 有效 6/6；光照 2398..2422
```

低功耗版（约 60 s 一轮；首次启动不带 `wake from standby`）：

```text
[boot] ver=1.0.0 rst=POR
[boot] round=1
ENV,1,260,550,2500,101325,2410
[pwr] round 1 done, standby 60 s
（约 60 s 后）
[boot] ver=1.0.0 rst=POR
[boot] round=2 (wake from standby)
ENV,1,260,550,2500,101325,2410
[pwr] round 2 done, standby 60 s
```

看门狗复位（拔掉 DHT11 或让采集卡死）：

```text
[boot] ver=1.0.0 rst=IWDG
[boot] env station continuous, IWDG 2 s
ENV,1,260,550,2500,101325,2410
```

`host/host_plot.py` 运行时弹出 2×2 窗口，温度、湿度、气压、光照四条曲线每 2 s 更新；若某路为 `-999.9` 之类，对照串口日志与哨兵值查对应传感器。

### 验收标准

| 类别 | 验收项 | 判定标准 |
| --- | --- | --- |
| 功能 | 采样与上报 | 上电 3 s 内出现 `[boot]` 与首行 `ENV`；之后每 2 s ±0.5 s 一行，连续 30 分钟无断行 |
| 功能 | CSV 字段与序号 | 每行 7 字段、以 `ENV` 开头；段内序号从 1 连续递增（重启/新一轮按 `[boot]` 重新从 1 计）；采集失败时哨兵为 `-9999/-9999/-9999/-1` 且该行仍完整 |
| 功能 | 传感器响应 | 遮挡/照射光敏，`light` 明显变化；改变温湿度/气压环境，对应通道趋势正确；BMP280 与参考气压计在合理误差内 |
| 可靠性 | 看门狗自愈 | 连续版拔掉 DHT11 或让采集卡死，约 7 s 内复位；复位后 `rst=IWDG`，随后自动恢复采集 |
| 可靠性 | 长时间稳定 | 连续运行 24 h 无 HardFault、无无法解释的复位；全程日志经 `check_env_log.py` 判定 PASS |
| 功耗 | 低功耗一轮 | 60 s 周期下串口出现 `[boot] round=N`、`ENV`、`[pwr] ... standby 60 s`；连续 5 轮正常 |
| 功耗 | 电流指标 | 断开调试器/USB-TTL、低 Iq LDO 供电：睡眠 ≤ 50 µA、唤醒平均 ≤ 35 mA、60 s 平均 ≤ 80 µA（参考设计约 49 µA），有原始测量记录 |
| 可靠性（选做） | OTA 防变砖 | 坏 CRC、写槽断电、试运行不确认三种场景均能回到可用旧槽；正常升级后版本与元数据一致 |
| 工程 | 可复现构建 | 干净环境执行 `make` 与 `make MODE=ota` 成功；记录工具链版本、git 提交与 `arm-none-eabi-size`；RAM/Flash 在预算内 |
| 工程 | 验收脚本 | 正常日志 PASS；人为构造序号跳变、越界、哨兵不一致时返回非 0 并指出行号；脚本与日志纳入仓库 |
| 工程 | 文档与记录 | `pinmap.md`、`protocol.md`、`test-plan.md` 与实际一致；验收记录含实测电流、波形截图、失败与修复过程 |

### 扩展方向

- **本地显示**：接 SSD1306 或 ILI9341，2 Hz 局部刷新；与 BMP280 共享 I2C 时用互斥量包整次事务，显示任务放低优先级。
- **联网上报**：ESP8266/ESP32 AT、4G Cat.1、LoRa 或 MQTT；断网缓存、序号、ACK/重传，把第 5 章协议升级成带分片的可靠传输。
- **OTA 工程化**：升级接收端协议（开始/分片/结束/查询）、签名与防回滚（版本单调）、差分升级、Bootloader 自身的更新策略。
- **更低功耗**：对比 tickless idle、Stop 模式 + RTC、外设时钟门控与更低 Iq 电源；建立“每轮电荷量”模型并做温漂测试。
- **传感器扩展**：SHT30/BME280/BH1750 等数字传感器，按 WHO_AM_I/ID 自动识别；增加校准参数存储（双页元数据 + CRC）。
- **产线测试**：治具自动烧录、串口握手、传感器读数范围检查、Flash 读写、电流测试、LED 与序列号写入；测试点与命令在原理图阶段预留。
- **测试与观测**：Unity/cmock 单元测试（CSV 解析、CRC32、槽选择逻辑）、故障注入、HIL 台架、长期老化；保留工程模式查看高水位、堆余量与复位原因。

## 本章小结

- 环境监测站按“采集 → 队列 → 上报 → 上位机”分层：2 s 采样、7 字段 CSV；DHT11 的 5 ms 临界区与 BMP280 的 10 ms 等待都在采集任务内。DHT11 是微秒级单总线（起始 ≥18 ms、40 位、校验和），BMP280 用强制模式 + 64 位补偿（温度 0.01 °C、气压 Q24.8 右移 8 位），光敏 ADC 只适合相对光照；失败用哨兵值显式暴露。
- 低功耗按占空比核算：Sleep 仅停 CPU，Stop 保留 RAM 但需恢复时钟，Standby 唤醒即复位；60 s 周期选 Standby + RTC，约 49 µA 平均电流对应 2000 mAh 约 4.6 年理论续航，缩短唤醒窗口比换更大电池更有效。
- 实测 µA 电流要避开万用表 burden voltage 与调试器/LDO/指示灯等隐形负载，可用高边采样电流计或电容放电法交叉验证；先断开 CH340 与调试器，再逐路排除。
- IWDG 用 LSI（30–60 kHz），2 s 配置实际是约 1.33–2.67 s 的窗口，最长标称约 26 s；必须“心跳聚合”后才喂狗，并记录 `IWDGRSTF`；60 s 睡眠与看门狗超时存在硬冲突，需在方案层解决。
- OTA 用 A/B 双槽 + 元数据 + CRC32 + 试运行确认：App 写非活动槽，Bootloader 校验向量表与 CRC 后跳转，失败回滚；跳转前关中断、停 SysTick、设 VTOR/MSP；F1 C8 需外挂 Flash 或换 CB/ZE。
- 调试先看电源、时钟与复位，再用逻辑分析仪看波形、用分级日志看时序；HardFault 时结合 `EXC_RETURN`、栈帧、`CFSR/HFSR/BFAR` 与 `.map`/`addr2line` 定位到语句，把每次故障变成一条可复用的排查记录。

## 动手练习与思考题

1. **占空比与电池寿命**：环境站每 30 s 醒一次，醒着 120 ms、平均 32 mA；睡眠 15 µA；电池 1500 mAh。求平均电流与理论续航。若 AMS1117 静态 5 mA 无法关断，续航变成多少？若用 1000 µF 电容在 60 s 内从 3.30 V 降到 2.85 V，测得的平均电流是多少，与理论值不符时如何排查？

<details>
<summary>参考答案与解题思路</summary>

平均电流 $(0.12 \times 32 + 29.88 \times 0.015)/30 \approx 0.143\ \text{mA}$；1500 mAh 理论约 10 500 h（1.2 年），实际按 0.5–0.7 折减。AMS1117 的 5 mA 静态电流使平均约 5.14 mA，续航约 292 h（12 天）；应换 µA 级 Iq LDO 或电池直供。

电容法 $I = C\,\Delta V/\Delta t = 1000\times10^{-6}\times0.45/60 = 7.5\ \mu\text{A}$。与理论不符时查：电容是否真在供电、漏电与 ESR、测量点是否在稳压前、采样区间是否只覆盖睡眠、是否还有一路未断开的电源。

</details>

2. **看门狗参数**：系统 LSI 30–60 kHz，要求超时在“正常最坏 1.8 s”与“故障后 3 s 内复位”之间，守护任务每 400 ms 喂一次。如何选 `PR/RLR`？若每 60 s 进 Standby 能否保留？改 12 s 唤醒可行吗？

<details>
<summary>参考答案与解题思路</summary>

取 `PR=4`（/64）、`RLR=1249`：标称 2.0 s，60 kHz 时 1.33 s、30 kHz 时 2.67 s。60 kHz 的 1.33 s 小于 1.8 s 会误复位；标称提到 2.7 s 以上，30 kHz 下又可能超过 3 s，因此单靠 12 位 IWDG 难以兼顾，需放宽约束或换外部看门狗/更准时钟。

60 s Standby 不可行：IWDG 启动后不能关闭，Stop/Standby 下仍计数，最长标称约 26 s（60 kHz 仅 17.5 s），60 s 必然超时。改 12 s 唤醒并用最大重装（`RLR=4095`、`PR=6`）在 60 kHz 下约 17.5 s，余量约 5 s，需按最坏 LSI 实测；更稳妥是低功耗版不用 IWDG 或外接看门狗。

</details>

3. **OTA 与 Flash 预算**：F103CB（128 KB）按本章分区，应用镜像 40 KB。求 A/B 槽占用是否够用、剩余空间；115200 8N1 下传输 40 KB 至少需多久（不计协议与写 Flash）？若升级中掉电，可能发生在“写 B 槽中途”“元数据写一半”“跳转后试运行中”，分别说明系统应如何恢复。

<details>
<summary>参考答案与解题思路</summary>

已用 16 + 52 + 52 + 8 = 128 KB；40 KB 应用可放入 52 KB 槽，每槽余 12 KB。115200 下 40 KB 约 3.56 s，加协议与写 Flash 通常 5 s 以上；921600 约 0.45 s。

掉电恢复：① 写 B 槽中途：B 不完整，元数据仍指向 A，重启校验 A 正常并继续运行，B 作废、下次重写；② 元数据写一半：双页交替 + 有效标记/CRC，Bootloader 读到无效页时用另一页或按 A 优先；③ 试运行中掉电：`trial=1` 且未确认，重启后尝试次数超限则回退旧槽（旧槽未动）。原则：新槽校验通过前不擦旧槽；元数据原子写；trial + 尝试计数；Bootloader 擦写时按页喂狗。

</details>

4. **HardFault 现场**：某次复位前串口打印：`EXC_RETURN=FFFFFFFD PC=08001234 LR=08004567 xPSR=61000000`、`CFSR=00008200 HFSR=40000000 BFAR=60000000 MMFAR=00000000`。说明故障类型、出错地址与下一步怎么定位。如果 `EXC_RETURN=FFFFFFED`，栈帧读取要注意什么？如果 `CFSR=00000000` 但 `HFSR=40000000`，可能是什么原因？

<details>
<summary>参考答案与解题思路</summary>

`EXC_RETURN=0xFFFFFFFD` 表示线程模式用 PSP，故障在任务里；`PC=0x08001234` 是出错指令，`LR=0x08004567` 是返回地址。`HFSR=0x40000000` 的 `FORCED` 表示可配置故障升级；`CFSR=0x00008200` 为 `BFARVALID` + `PRECISERR`，即精确总线错误，`BFAR=0x60000000`（F1 未使用的外部存储区）是出错访问地址。用 `arm-none-eabi-addr2line -e app.elf 0x08001234` 与 `.map` 定位到源行，检查指针、数组越界或栈溢出。

`EXC_RETURN=0xFFFFFFED` 的 bit4 为 0，表示帧内含 S0–S15、FPSCR 等 18 字浮点现场，需先 `frame += 18` 再取 `frame[6]` 作为 PC；否则会把浮点寄存器当成 PC。

`CFSR=0` 但 `HFSR.FORCED=1`：可能故障发生在取指/向量表阶段、CFSR 未被记录，或栈帧/状态被破坏；检查 `SHCSR` 与栈指针是否合法，用调试器复现，重点排查栈溢出与非法跳转。

</details>
