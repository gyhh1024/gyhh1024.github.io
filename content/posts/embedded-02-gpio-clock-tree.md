---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 2
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 02 · 寄存器级 GPIO 与时钟树配置
summary: 从寄存器位操作与 GPIO 八种模式讲起，手算 F1/F4 时钟树到 SysTick 节拍与按键消抖。附可跑通的寄存器版工程、MCO/调试器排错步骤，学完能独立配时钟、点灯、读按键并排查引脚不动。
---

## 本章目标与前置知识

第 1 章让 `main` 跑了起来，但 CPU 跑多快、PC13 为何能被拉低、按键为何一按就“触发好几次”，都指向两个最基础的外设：GPIO 与时钟。寄存器编程只是“向固定地址写位”，真正决定成败的是对每个位背后电气行为与时序约束的理解。本章把“写寄存器”拆成四件事：**开时钟 → 配模式 → 读写数据 → 用节拍做时间管理**，每一件都能在真实项目里独立派上用场。

学完本章，你应当能：

- **能写**：根据外设基地址与偏移写出 `volatile` 指针，用 `BSRR/BRR` 原子置位/清零，独立配置推挽输出、开漏输出、上下拉输入与复用输出。
- **能配**：把 F1 从 8 MHz HSE 配到 72 MHz，把 F4 配到 168 MHz 并得到 48 MHz USB 时钟；能说清 AHB、APB1、APB2、定时器与 ADC 各自的时钟来源。
- **能算**：算出 SysTick 1 ms 重装值、LED 限流电阻与引脚电流，并用 `volatile` 节拍写出与优化等级无关的 `delay_ms()`。
- **能查**：用调试器读 `RCC/GPIO` 寄存器、用 MCO 引脚或示波器验证时钟、用逻辑分析仪看按键抖动，定位“引脚不动、时钟没起、延时不准、按键乱跳”。
- **能答**：面试里讲清 GPIO 八种模式、推挽与开漏的区别、时钟树配置顺序、SysTick 原理与软件消抖。
- **能迁移**：把 F1 的寄存器代码映射到 F4 的 `MODER/OTYPER/PUPDR/AFR` 与 `PLLM/N/P/Q`，知道换芯片时先改哪几处。

**前置知识**：第 1 章的启动流程与链接脚本；C 语言结构体、位运算与 `volatile`；了解电压、上拉/下拉与 LED 限流电阻的基本概念；能读懂十六进制寄存器值。示例基于 STM32F103C8T6（F1，72 MHz，Blue Pill）与 STM32F407（F4，168 MHz，Discovery 类板卡），寄存器名以 STM32F10x/F4 参考手册为准。

## 程序员视角：这章用在哪

**工作场景一：板子 bring-up 的“第一行代码”。** 几乎每个嵌入式项目都从“点灯 + 按键”开始，但量产项目里它从来不简单：LED 接在哪个引脚、低电平还是高电平点亮、按键有没有外部上拉、晶振是 8 MHz 还是 25 MHz、板子有没有装晶振，全都会影响代码。会配 GPIO 与时钟的人，拿到新板子半小时能确认“供电、复位、时钟、下载”四件事；不会的人会反复怀疑“代码是不是没烧进去”。

**工作场景二：外设初始化的第一道门槛。** 后面第 3–6 章的 TIM、ADC、UART、I2C、SPI 全部依赖本章：SPI/I2C 引脚要配成复用开漏或复用推挽并选对 AF 号；UART 波特率依赖 `PCLK`；PWM 与 ADC 依赖“定时器时钟翻倍规则”。很多“外设不工作”的 bug，根因不在外设本身，而是 GPIO 模式写错或时钟没使能。

**工作场景三：产品交互与低功耗。** 按键消抖、LED 指示、蜂鸣器、传感器电源使能脚、低功耗唤醒脚，都是 GPIO 的直接应用。用 `for` 空循环延时会让低功耗和实时性一起崩掉；用 SysTick 节拍做非阻塞时间片，是裸机与 RTOS 通用的一套写法。工具与开源参考：ST 的 HAL/LL、CubeMX 生成的 `SystemClock_Config()`、CMSIS 头文件；开源项目的 `gpio.c`/`clock.c` 可看 libopencm3 与 Zephyr；调试验证用示波器/逻辑分析仪看 PA8（MCO）与 PC13，或直接读 `RCC` 寄存器。

- **面试关联**：GPIO 八种模式、推挽/开漏、时钟树怎么配 72 MHz、SysTick 重装值、按键消抖，是嵌入式岗出现频率最高的基础题。
- **工具链**：CubeMX 用来对照寄存器、生成初始化代码；调试器读 `RCC->CFGR/CR`、`GPIOx->MODER/CRH`；示波器测 MCO 与 PWM。
- **可以后置的细节**：位带别名的手算、晶振负载电容与起振时间、F4 PLL 全部合法范围；先掌握“开时钟、配模式、能验证”。
- **实战底线**：LED、按键、时钟、1 ms 节拍这四样能脱离 HAL 独立跑通，后面几章才不会被“玄学问题”拖住。

## 外设寄存器模型：地址、位与原子性

### 从基地址到 `volatile` 指针

STM32 的外设寄存器被映射到 `0x40000000` 起的地址空间。以 F1 的 GPIOC 为例，基地址是 `0x40011000`，`CRH` 偏移 `0x04`，于是配置寄存器地址为 `0x40011004`。CMSIS 头文件把这一结构写成 `GPIOC->CRH`，其底层是一个指向 `0x40011000` 的 `volatile GPIO_TypeDef *`。`volatile` 告诉编译器：每次访问都必须真的读写内存，不能把值缓存进寄存器、也不能把重复写入合并掉。外设寄存器的值会随硬件变化，去掉 `volatile` 后，`while (!(USART1->SR & TXE))` 可能被优化成死循环，LED 也可能只闪一次。

寄存器编程的基本手法是“基地址 + 偏移 + 位掩码”。例如要把 PC13 配成 2 MHz 推挽输出，读—改—写（RMW）写成 `GPIOC->CRH = (GPIOC->CRH & ~(0xFu << 20)) | (0x2u << 20);`。它先读出整个 32 位寄存器，清除 PC13 对应的 4 位，再写入 `0x2`（2 MHz 推挽输出），最后整体写回。单线程初始化阶段这样写没有问题；但若主循环与中断都可能修改同一寄存器，读—改—写就可能丢失更新：主循环读到旧值后被中断打断，中断改了另一位，返回后主循环用旧值写回，把中断的修改覆盖掉。解决方式有三种：使用硬件提供的原子置位/清零寄存器（`BSRR`、`BRR`）、在临界区内完成读—改—写、或使用位带/原子位操作。

### BSRR、BRR 与位带

F1/F4 的 GPIO 都提供 `BSRR`（置位/复位寄存器）：低 16 位写 1 置位对应输出，高 16 位写 1 复位对应输出，写 0 无影响。因此 `GPIOC->BSRR = (1u << 13);` 让 PC13 输出高，`GPIOC->BSRR = (1u << (13 + 16));` 让它输出低。`BSRR` 的一次写入由硬件原子完成，不会被中断拆开；F1 另有只负责复位的 `BRR`。注意不要写成 `GPIOA->ODR |= (1u << 5)`：这是典型的读—改—写，在中断里翻转另一位时就会丢位。F1 还支持**位带（bit-band）**：把 SRAM 或外设的每一位映射成别名区的一个 32 位字，读写别名区等价于原子读写那一位。位带在 F1 上很优雅，但 STM32F4 并未提供同等的外设位带别名支持，跨系列代码通常统一使用 `BSRR`，可读性和可移植性都更好。位带地址怎么手算放在下面的折叠块里，日常写代码记住“F1 能用，F4 别用，统一用 `BSRR`”即可。

<details>
<summary>数学推导（可选看）：位带别名地址是怎么算出来的</summary>

#### 地址映射规则

外设位带别名区从 `0x42000000` 开始，每个目标位映射成别名区的一个 32 位字（4 字节）。公式为：

$$
\text{alias} = \text{0x42000000} + (\text{offset} \times 32) + (\text{bit} \times 4)
$$

其中 `offset` 是目标位所在**字节**相对外设区 `0x40000000` 的偏移，`bit` 是 0–7 的位号。

#### GPIOC ODR 的 PC13

GPIOC 的 `ODR` 位于 `0x4001100C`，字节偏移为 `0x1100C`；要原子置位 bit 13：

$$
\text{0x42000000} + \text{0x1100C} \times 32 + 13 \times 4 = \text{0x422201B4}
$$

向 `0x422201B4` 写 1 即置位 PC13 输出，写 0 即清零。SRAM 位带的别名区从 `0x22000000` 开始，算法同理。F4 没有外设位带，跨系列工程统一用 `BSRR` 更省心。

</details>

### F1 与 F4 的 GPIO 寄存器布局

两代芯片的寄存器偏移不同，移植时不能只改基地址：

| 功能 | F1 偏移 | F4 偏移 | 说明 |
| --- | --- | --- | --- |
| 配置寄存器 | `CRL 0x00` / `CRH 0x04` | `MODER 0x00` | F1 每引脚 4 位，`CRL` 管 0–7、`CRH` 管 8–15；F4 每引脚 2 位 |
| 输出类型 | 与 `CNF` 合并 | `OTYPER 0x04` | F4 每引脚 1 位：0 推挽、1 开漏 |
| 输出速度 | 与 `MODE` 合并 | `OSPEEDR 0x08` | F4 每引脚 2 位；F1 的 `MODE` 只分 2/10/50 MHz |
| 上下拉 | 与输入 `CNF` 合并 | `PUPDR 0x0C` | F1 输入模式 `CNF=10` 时由 `ODR` 选上拉/下拉 |
| 输入/输出数据 | `IDR 0x08` / `ODR 0x0C` | `IDR 0x10` / `ODR 0x14` | `IDR` 只读，`ODR` 可读可写 |
| 原子置位/复位 | `BSRR 0x10` / `BRR 0x14` | `BSRR 0x18` | F4 无独立 `BRR`，用 `BSRR` 高 16 位 |
| 复用功能选择 | 由 `AFIO` 重映射 | `AFR[0] 0x20` / `AFR[1] 0x24` | F4 每引脚 4 位选择 AF0–AF15 |

外设时钟必须先使能。F1 的 GPIO 挂在 APB2：`RCC->APB2ENR` 的 bit 2/3/4 分别是 GPIOA/B/C 使能；F4 挂在 AHB1：`RCC->AHB1ENR` 的 bit 0/1/2 是 GPIOA/B/C 使能。时钟没开时，写寄存器不会报错，读回通常是 0 或复位值，这是新手最常遇到的“代码看起来没错但引脚不动”。使能后读回一次外设寄存器，可以确保总线写已完成。

## GPIO 的八种模式与输出级

### 八种模式逐一落地

F1 用 `CNF[1:0]` 与 `MODE[1:0]` 表示引脚配置。`MODE=00` 是输入，`MODE=01/10/11` 分别对应 10/50/2 MHz 输出；`CNF` 在输入时区分模拟、浮空、上下拉，在输出时区分推挽、开漏与复用。按“上拉、下拉分开计数”的常用口径，共有八种模式：

| 模式 | F1 `CNF/MODE` | F4 配置 | 典型用途 |
| --- | --- | --- | --- |
| 浮空输入 | `01/00` | `MODER=00, PUPDR=00` | 外部已有强驱动或外部上拉 |
| 上拉输入 | `10/00`，`ODR=1` | `MODER=00, PUPDR=01` | 低有效按键、开漏信号读取 |
| 下拉输入 | `10/00`，`ODR=0` | `MODER=00, PUPDR=10` | 高有效按键、默认低电平检测 |
| 模拟输入 | `00/00` | `MODER=11` | ADC、DAC 输出、比较器 |
| 推挽输出 | `00/01–11` | `MODER=01, OTYPER=0` | LED、蜂鸣器、普通数字输出 |
| 开漏输出 | `01/01–11` | `MODER=01, OTYPER=1` | I2C、共享中断线、电平转换 |
| 复用推挽 | `10/01–11` | `MODER=10, OTYPER=0, AFR=x` | UART、SPI、PWM 等外设输出 |
| 复用开漏 | `11/01–11` | `MODER=10, OTYPER=1, AFR=x` | I2C 等需要“线与”的外设 |

配置 LED 时，F1 常写 `CRH` 的 `CNF=00, MODE=10`（2 MHz 推挽）；按键接 PA0 且低有效，则 `CRL` 的 `CNF=10, MODE=00`，并把 `ODR` 的 bit 0 置 1 选内部上拉。F4 用 `MODER` 选择输出/输入/复用/模拟，用 `OTYPER`、`PUPDR`、`OSPEEDR` 分别选择输出类型、上下拉与速度；复用模式还必须用 `AFR` 选对 AF 编号，例如 F4 的 USART1 在 PA9/PA10 上对应 AF7，SPI1 在 PA5/PA6/PA7 上对应 AF5。

### 推挽、开漏与上下拉

**推挽（Push-Pull）**输出级有一对互补晶体管：输出高时上管导通、把引脚拉向 VDD；输出低时下管导通、把引脚拉向 GND。它能主动拉电流也能灌电流，上升沿快，适合驱动 LED、数字信号与高频时钟。**开漏（Open-Drain）**只有下管，输出低时把引脚拉到 GND，输出高时下管关断、引脚呈高阻，必须靠内部或外部上拉电阻把电平拉高。开漏的“高”是弱上拉，上升沿由外部上拉电阻与总线电容决定的 RC 时间常数主导，因此速度较慢；但它允许多个设备把同一条线拉低而不会短路，实现“线与”，这正是 I2C 与共享低有效中断线的物理基础。

上拉/下拉决定引脚在无驱动时的默认电平。按键接 GND、引脚配上拉时，松开读到高、按下读到低；若没有上拉，松开时引脚浮空，读数随机，表现为“按键自己乱触发”。内部上拉约几十千欧，机械按键建议加外部 10 kΩ 上拉与 100 nF 去耦。F1 的输入路径带 Schmitt 触发器，能提供一定迟滞，但无法替代软件消抖。

```svg
<!-- caption: 图 2-1：推挽与开漏输出级对比，以及低有效按键的 RC 与软件消抖 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch2-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">GPIO 输出级与按键消抖：从电气连接到时间判据</text>

  <!-- Push-pull -->
  <rect x="22" y="48" width="232" height="180" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="138" y="69" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">推挽输出（Push-Pull）</text>
  <text x="138" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">上管与下管互补，主动拉高/拉低</text>
  <line x1="70" y1="112" x2="70" y2="132" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <text x="70" y="108" text-anchor="middle" font-size="10" fill="var(--svg-muted)">VDD 3.3 V</text>
  <rect x="48" y="132" width="44" height="26" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="70" y="149" text-anchor="middle" font-size="10" fill="var(--svg-ink)">PMOS</text>
  <line x1="70" y1="158" x2="70" y2="178" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <rect x="48" y="178" width="44" height="26" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="70" y="195" text-anchor="middle" font-size="10" fill="var(--svg-ink)">NMOS</text>
  <line x1="70" y1="204" x2="70" y2="220" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <text x="70" y="234" text-anchor="middle" font-size="10" fill="var(--svg-muted)">GND</text>
  <line x1="92" y1="170" x2="132" y2="170" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <circle cx="132" cy="170" r="3" fill="var(--svg-ink)"/>
  <text x="166" y="167" font-size="10" fill="var(--svg-ink)">OUT</text>
  <text x="160" y="185" font-size="10" fill="var(--svg-teal)">高：上管拉电流</text>
  <text x="160" y="201" font-size="10" fill="var(--svg-teal)">低：下管灌电流</text>

  <!-- Open-drain -->
  <rect x="270" y="48" width="232" height="180" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="386" y="69" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">开漏输出（Open-Drain）</text>
  <text x="386" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">只保留下管，高电平靠上拉电阻</text>
  <line x1="320" y1="112" x2="320" y2="132" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <text x="320" y="108" text-anchor="middle" font-size="10" fill="var(--svg-muted)">VDD 3.3 V</text>
  <rect x="328" y="128" width="38" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="347" y="144" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Rp</text>
  <line x1="366" y1="140" x2="406" y2="140" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <line x1="406" y1="140" x2="406" y2="166" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <circle cx="406" cy="170" r="3" fill="var(--svg-ink)"/>
  <text x="436" y="168" font-size="10" fill="var(--svg-ink)">OUT</text>
  <rect x="384" y="188" width="44" height="26" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="406" y="205" text-anchor="middle" font-size="10" fill="var(--svg-ink)">NMOS</text>
  <line x1="406" y1="214" x2="406" y2="226" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <text x="406" y="242" text-anchor="middle" font-size="10" fill="var(--svg-muted)">GND</text>
  <text x="278" y="246" font-size="10" fill="var(--svg-amber)">高电平由 Rp 建立；可多设备“线与”</text>

  <!-- Button & waveform -->
  <rect x="520" y="48" width="258" height="180" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="649" y="69" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">低有效按键与采样判据</text>
  <line x1="570" y1="90" x2="570" y2="108" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <text x="570" y="86" text-anchor="middle" font-size="10" fill="var(--svg-muted)">3.3 V</text>
  <rect x="578" y="104" width="34" height="22" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="595" y="119" text-anchor="middle" font-size="10" fill="var(--svg-ink)">10k</text>
  <line x1="612" y1="115" x2="642" y2="115" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="642" y1="115" x2="642" y2="150" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="660" y="119" font-size="10" fill="var(--svg-accent)">PA0</text>
  <rect x="630" y="150" width="24" height="18" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="642" y="163" text-anchor="middle" font-size="10" fill="var(--svg-muted)">按键</text>
  <line x1="642" y1="168" x2="642" y2="176" stroke="var(--svg-muted)" stroke-width="1.5"/>
  <text x="642" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)">GND</text>
  <text x="535" y="206" font-size="10" fill="var(--svg-muted)">按下时抖动约 5–20 ms；软件以 10 ms 采样、</text>
  <text x="535" y="221" font-size="10" fill="var(--svg-muted)">连续 2 次相同才接受，稳定时间 20 ms。</text>

  <!-- Waveform -->
  <line x1="48" y1="320" x2="760" y2="320" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="48" y1="274" x2="48" y2="334" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="42" y="280" text-anchor="end" font-size="10" fill="var(--svg-muted)">高</text>
  <text x="42" y="324" text-anchor="end" font-size="10" fill="var(--svg-muted)">低</text>
  <path d="M 60 280 L 130 280 L 130 320 L 146 320 L 146 280 L 160 280 L 160 320 L 180 320 L 180 280 L 196 280 L 196 320 L 230 320 L 230 280 L 560 280"
        fill="none" stroke="var(--svg-accent)" stroke-width="2"/>
  <line x1="196" y1="268" x2="196" y2="330" stroke="var(--svg-teal)" stroke-width="1" stroke-dasharray="4 3"/>
  <line x1="230" y1="268" x2="230" y2="330" stroke="var(--svg-green)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="213" y="262" text-anchor="middle" font-size="10" fill="var(--svg-teal)">20 ms 稳定窗</text>
  <text x="360" y="300" font-size="10" fill="var(--svg-muted)">抖动期间不产生事件；稳定后才确认“按下”</text>
</svg>
```

LED 接法决定了有效电平。Blue Pill 的 PC13 LED 阳极经限流电阻接 3.3 V、阴极接 PC13，因此输出低电平点亮。限流电阻与引脚电流的估算放在折叠块里；工程上只需记住：小电流 LED 取 1 kΩ 左右，PC13 属于备份域引脚，不要用它长时间灌大电流。

<details>
<summary>数学推导（可选看）：LED 限流电阻与 PC13 灌电流估算</summary>

#### 限流电阻

LED 串限流电阻时，电流由电源电压、LED 正向压降与电阻决定：

$$
I_{\text{LED}} = \frac{V_{\text{DD}} - V_f}{R}
$$

红色 LED 的 $V_f \approx 2.0\ \text{V}$，取 $R = 1\ \text{k}\Omega$：

$$
I = \frac{3.3 - 2.0}{1000} = 1.3\ \text{mA}
$$

若用 220 Ω，则约 5.9 mA，亮度更高。对普通 GPIO 这不算大，但 PC13 属于备份域引脚，数据手册对其最大灌电流有额外限制；长时间大电流可能损坏引脚或影响 RTC 备份域。工程上建议 1 kΩ 以上、低电流 LED，或改用普通 GPIO 加三极管/MOSFET 驱动；若必须直接驱动，务必核对具体型号的 `I_IO` 与 PC13 限制。

</details>

## 时钟树：把 8 MHz 变成 72 MHz 与 168 MHz

### F1 的时钟路径

F1 有三个主要时钟源：内部 8 MHz RC 振荡器 HSI、外部 4–16 MHz 晶振 HSE（典型 8 MHz），以及 40 kHz 的 LSI（供 IWDG 与 RTC）。系统时钟 `SYSCLK` 可选 HSI、HSE 或 PLL 输出。PLL 的输入可选 `HSI/2` 或 `HSE`（还可先经 `HSE/2`），再乘以 `PLLMUL`（×2 至 ×16）。要让 F1 跑到最高 72 MHz，最常用的组合是 `HSE = 8 MHz`、`PLLSRC = HSE`、`PLLMUL = 9`，得到 72 MHz；正确性来自参考手册允许的组合，后续 APB 分频必须满足 `PCLK1 ≤ 36 MHz`、`PCLK2 ≤ 72 MHz`，所以典型配置取 AHB `/1`、APB1 `/2`、APB2 `/1`。手算过程见折叠块。

如果只用 HSI，则 PLL 输入固定为 `HSI/2 = 4 MHz`，即使 ×16 也只有 64 MHz；且 HSI 精度约 ±1%（全温范围更差），做 UART 高速通信或 USB 时不可靠。若板上没有晶振或晶振损坏，程序若死等 `HSERDY` 就会卡在时钟初始化；工程代码应加超时并回退到 HSI。

有一个必须记住的“定时器倍频”规则：当 APB 预分频系数不为 1 时，挂在该 APB 上的定时器时钟 `TIMxCLK` 是 `PCLK` 的 2 倍；分频系数为 1 时则等于 `PCLK`。因此 F1 的 TIM2–TIM7 挂在 APB1 上，`PCLK1=36 MHz`，定时器时钟为 72 MHz；TIM1/TIM8 挂在 APB2 上，`PCLK2=72 MHz`，分频系数为 1，定时器时钟仍为 72 MHz。ADC 时钟则由 `PCLK2` 经 `ADCPRE` 分频得到，F1 要求 ADCCLK ≤ 14 MHz，72 MHz 下取 `/6` 得到 12 MHz，正好适合第 4 章的采样计算。

```svg
<!-- caption: 图 2-2：STM32F103 在 HSE=8 MHz、PLL×9 时的 72 MHz 时钟树与各总线频率 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch2-clk" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ch2-clk2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">STM32F103 时钟树：HSE 8 MHz → PLL ×9 → SYSCLK 72 MHz</text>

  <!-- Sources -->
  <rect x="22" y="58" width="120" height="44" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="82" y="76" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">HSI</text>
  <text x="82" y="92" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 MHz RC</text>
  <rect x="22" y="116" width="120" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="82" y="134" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">HSE</text>
  <text x="82" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8 MHz 晶振</text>

  <!-- Mux -->
  <rect x="166" y="84" width="62" height="48" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="197" y="104" text-anchor="middle" font-size="10" fill="var(--svg-ink)">PLLSRC</text>
  <text x="197" y="119" text-anchor="middle" font-size="10" fill="var(--svg-muted)">HSI/2 或 HSE</text>
  <line x1="142" y1="80" x2="164" y2="100" stroke="var(--svg-muted)" stroke-width="1.5" marker-end="url(#ch2-clk)"/>
  <line x1="142" y1="138" x2="164" y2="114" stroke="var(--svg-teal)" stroke-width="1.5" marker-end="url(#ch2-clk2)"/>

  <!-- PLL -->
  <rect x="252" y="76" width="128" height="64" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="316" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">PLL ×9</text>
  <text x="316" y="113" text-anchor="middle" font-size="10" fill="var(--svg-ink)">8 MHz × 9</text>
  <text x="316" y="129" text-anchor="middle" font-size="10" fill="var(--svg-accent)">= 72 MHz</text>
  <line x1="228" y1="108" x2="250" y2="108" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#ch2-clk)"/>

  <!-- SYSCLK -->
  <rect x="404" y="76" width="102" height="64" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="455" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">SYSCLK</text>
  <text x="455" y="114" text-anchor="middle" font-size="10" fill="var(--svg-green)">72 MHz</text>
  <text x="455" y="130" text-anchor="middle" font-size="10" fill="var(--svg-muted)">SW = PLL</text>
  <line x1="380" y1="108" x2="402" y2="108" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#ch2-clk)"/>

  <!-- AHB -->
  <rect x="530" y="76" width="94" height="64" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="577" y="96" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">AHB /1</text>
  <text x="577" y="114" text-anchor="middle" font-size="10" fill="var(--svg-ink)">HCLK 72 MHz</text>
  <text x="577" y="130" text-anchor="middle" font-size="10" fill="var(--svg-muted)">SysTick、DMA</text>
  <line x1="506" y1="108" x2="528" y2="108" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#ch2-clk)"/>

  <!-- APB1 / APB2 -->
  <rect x="652" y="42" width="126" height="58" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="715" y="62" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">APB1 /2</text>
  <text x="715" y="78" text-anchor="middle" font-size="10" fill="var(--svg-teal)">PCLK1 36 MHz</text>
  <text x="715" y="93" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TIM2–7 时钟 72 MHz</text>

  <rect x="652" y="116" width="126" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="715" y="136" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">APB2 /1</text>
  <text x="715" y="152" text-anchor="middle" font-size="10" fill="var(--svg-amber)">PCLK2 72 MHz</text>
  <text x="715" y="167" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TIM1/8 时钟 72 MHz</text>

  <line x1="624" y1="88" x2="650" y2="71" stroke="var(--svg-teal)" stroke-width="1.5" marker-end="url(#ch2-clk2)"/>
  <line x1="624" y1="128" x2="650" y2="145" stroke="var(--svg-amber)" stroke-width="1.5" marker-end="url(#ch2-clk)"/>

  <!-- Lower targets -->
  <rect x="404" y="182" width="150" height="56" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="479" y="202" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">ADC /6</text>
  <text x="479" y="219" text-anchor="middle" font-size="10" fill="var(--svg-teal)">ADCCLK 12 MHz</text>
  <text x="479" y="233" text-anchor="middle" font-size="10" fill="var(--svg-muted)">≤ 14 MHz</text>
  <line x1="652" y1="174" x2="556" y2="184" stroke="var(--svg-muted)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch2-clk)"/>

  <rect x="22" y="204" width="330" height="72" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="38" y="224" font-size="11" font-weight="700" fill="var(--svg-ink)">关键约束（F1）</text>
  <text x="38" y="242" font-size="10" fill="var(--svg-muted)">PCLK1 ≤ 36 MHz；PCLK2 ≤ 72 MHz；ADCCLK ≤ 14 MHz</text>
  <text x="38" y="259" font-size="10" fill="var(--svg-muted)">72 MHz 时 Flash 等待周期必须设为 2 WS 并开启预取</text>

  <!-- Bottom notes -->
  <line x1="22" y1="300" x2="778" y2="300" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="22" y="320" font-size="10" fill="var(--svg-ink)">时钟源选择：</text>
  <text x="100" y="320" font-size="10" fill="var(--svg-muted)">HSI 8 MHz（无晶振可跑，精度较差）</text>
  <text x="362" y="320" font-size="10" fill="var(--svg-teal)">HSE 8 MHz（精度高，需等待 HSERDY）</text>
  <text x="22" y="339" font-size="10" fill="var(--svg-muted)">定时器时钟规则：APB 预分频 ≠ 1 时，TIMxCLK = 2 × PCLK；等于 1 时，TIMxCLK = PCLK。</text>
  <text x="540" y="339" font-size="10" fill="var(--svg-amber)">Flash 等待周期随频率增加，必须先设后切。</text>
</svg>
```

### F4 的 PLL 与分频

F4 的 PLL 更灵活：输入先经 `PLLM` 分频到 1–2 MHz 的 VCO 输入，再乘 `PLLN` 得到 VCO 输出，最后经 `PLLP` 分频得到 SYSCLK，经 `PLLQ` 分频得到 48 MHz 的 USB/SDIO 时钟。以 F407 常见的 8 MHz 晶振为例，取 `PLLM=8`、`PLLN=336`、`PLLP=2`、`PLLQ=7`，得到 168 MHz SYSCLK 与 48 MHz USB 时钟；再取 AHB `/1`、APB1 `/4`、APB2 `/2`，得到 `HCLK=168 MHz`、`PCLK1=42 MHz`、`PCLK2=84 MHz`。此时定时器时钟分别为：APB1 定时器 84 MHz（因为 `/4 ≠ 1`），APB2 定时器 168 MHz（因为 `/2 ≠ 1`）。F4 的 ADC 时钟由 PCLK2 经 `/2、/4、/6、/8` 分频，最高 36 MHz；168 MHz 配置下 PCLK2 为 84 MHz，`/2` 得 42 MHz 超限，通常取 `/4` 得 21 MHz（`/6` 得 14 MHz、`/8` 得 10.5 MHz）。F4 的 Flash 在 168 MHz 下需要 5 个等待周期（3.3 V 供电），并且通常要开启 I-Cache、D-Cache 与预取；这些必须在切换 SYSCLK 之前完成，否则会取到错误指令。各步手算见折叠块。

<details>
<summary>数学推导（可选看）：F1/F4 时钟树手算与总线频率</summary>

#### F1：PLL 与分频

$$
f_{\text{PLL}} = f_{\text{PLLin}} \times \text{PLLMUL}
$$

要跑到最高 72 MHz，取 `HSE = 8 MHz`、`PLLSRC = HSE`、`PLLMUL = 9`：

$$
f_{\text{SYSCLK}} = 8\ \text{MHz} \times 9 = 72\ \text{MHz}
$$

若只用 HSI，PLL 输入固定为 `HSI/2 = 4 MHz`，即使 ×16 也只有 64 MHz。

得到 SYSCLK 后，经 AHB 预分频得 `HCLK`，再经 APB1、APB2 预分频得 `PCLK1`、`PCLK2`。F1 约束为 `PCLK1 ≤ 36 MHz`、`PCLK2 ≤ 72 MHz`，典型 72 MHz 配置取 AHB `/1`、APB1 `/2`、APB2 `/1`：

$$
f_{\text{HCLK}} = 72\ \text{MHz}, \quad
f_{\text{PCLK1}} = \frac{72}{2} = 36\ \text{MHz}, \quad
f_{\text{PCLK2}} = \frac{72}{1} = 72\ \text{MHz}
$$

#### F1：定时器时钟与 ADC 时钟

APB 预分频不为 1 时，定时器时钟是 PCLK 的 2 倍；为 1 时等于 PCLK：

$$
f_{\text{TIM,APB1}} = 2 \times 36 = 72\ \text{MHz}, \qquad
f_{\text{TIM,APB2}} = 72\ \text{MHz}
$$

ADC 时钟由 PCLK2 经 `ADCPRE` 分频：

$$
f_{\text{ADC}} = \frac{72\ \text{MHz}}{6} = 12\ \text{MHz} \le 14\ \text{MHz}
$$

#### F4：VCO、SYSCLK 与 USB

$$
f_{\text{VCO}} = \frac{f_{\text{in}}}{\text{PLLM}} \times \text{PLLN}, \qquad
f_{\text{SYSCLK}} = \frac{f_{\text{VCO}}}{\text{PLLP}}, \qquad
f_{\text{USB}} = \frac{f_{\text{VCO}}}{\text{PLLQ}}
$$

取 `PLLM=8`、`PLLN=336`、`PLLP=2`、`PLLQ=7`：

$$
f_{\text{VCO}} = \frac{8}{8} \times 336 = 336\ \text{MHz}, \quad
f_{\text{SYSCLK}} = \frac{336}{2} = 168\ \text{MHz}, \quad
f_{\text{USB}} = \frac{336}{7} = 48\ \text{MHz}
$$

APB1 `/4`、APB2 `/2` 后：

$$
f_{\text{TIM,APB1}} = 2 \times 42 = 84\ \text{MHz}, \qquad
f_{\text{TIM,APB2}} = 2 \times 84 = 168\ \text{MHz}
$$

ADC 时钟由 PCLK2=84 MHz 分频：取 `/4` 得 $84/4 = 21\ \text{MHz} \le 36\ \text{MHz}$；若取 `/2` 得 42 MHz 则超限（`/6` 得 14 MHz、`/8` 得 10.5 MHz）。168 MHz、3.3 V 下 Flash 等待周期为 5 WS。

</details>

### 时钟配置的顺序与验证

无论 F1 还是 F4，安全切换时钟的顺序都是：**使能 HSE 并等待就绪 → 配置 Flash 等待周期与预取 → 设置 AHB/APB 预分频 → 配置 PLL 参数 → 使能 PLL 并等待锁定 → 切换 SYSCLK 到 PLL → 等待 SWS 反映新时钟 → 更新 `SystemCoreClock`**。顺序颠倒会带来两类问题：先切高频再设 Flash 等待周期，CPU 在取指时就会读到错误数据；先切 SYSCLK 再设 APB 分频，APB1 可能在瞬间超过 36 MHz。等待标志时建议加超时，避免晶振未起振时死循环。

验证时钟时，可以把 MCO 引脚配置为输出 SYSCLK、PLL/2 或 HSI，用示波器直接测量：F1 的 MCO 在 PA8，PLL/2 在 72 MHz 时为 36 MHz；F4 的 MCO1 也在 PA8，可选 SYSCLK/4（42 MHz）。更简单的软件验证是让 SysTick 产生 1 ms 中断并翻转 GPIO，在示波器上确认周期；串口波特率也能反过来暴露时钟问题，若 115200 收到乱码，先查时钟树再怀疑串口线。

## SysTick 与帧率无关的延时

### 24 位递减计数器

SysTick 是 Cortex-M 内核自带的 24 位递减计数器，寄存器位于 `0xE000E010`：`CTRL` 控制使能、中断与时钟源，`LOAD` 存放重装值，`VAL` 是当前值。时钟源可选 HCLK 或 HCLK/8。要让 1 ms 产生一次中断，重装值应为：

$$
\text{LOAD} = \frac{f_{\text{HCLK}}}{1000} - 1
$$

F1 在 72 MHz 下取 71999，F4 在 168 MHz 下取 167999。若只使用 HCLK/8，F1 的计数频率是 9 MHz，重装值应为 8999。重装值上限为 24 位，因此 HCLK/8 时最长可产生约 1.86 s 的周期；超过这个时长就不能只靠 SysTick 单次定时，需要软件分频或改用 RTC。具体数字与溢出范围见折叠块。

<details>
<summary>数学推导（可选看）：SysTick 重装值、计数范围与回绕判断</summary>

#### 1 ms 重装值

SysTick 从 `LOAD` 递减到 0，再重装，计数次数为 `LOAD + 1`，因此：

$$
\text{LOAD} = \frac{f_{\text{HCLK}}}{1000} - 1
$$

F1 在 72 MHz 下：

$$
\text{LOAD} = \frac{72\,000\,000}{1000} - 1 = 71\,999
$$

F4 在 168 MHz 下为 167999；若使用 HCLK/8，F1 计数频率 9 MHz，重装值 8999。

#### 单次最长定时

24 位计数器最大重装值为 $2^{24}-1 = 16\,777\,215$。以 HCLK/8 计：

$$
T_{\max} = \frac{2^{24}}{9\ \text{MHz}} \approx 1.86\ \text{s}
$$

超过这个时长需要软件累计节拍或改用 RTC。

#### 回绕安全的时间比较

`g_ms` 是无符号 32 位，约 49.7 天回绕一次。判断“是否到达目标时刻”应写成：

$$
(\text{int32\_t})(\text{now} - \text{next}) \ge 0
$$

只要两次比较的间隔小于 $2^{31}$ ms（约 24.8 天），即使 `now` 回绕到 0，差值依然正确。直接比较 `g_ms >= next` 会在回绕后失效。

</details>

寄存器级配置、1 ms 节拍与基于节拍的延时可以写成一个紧凑模块（以下假设 HCLK 已配为 72 MHz）：

```c
static volatile uint32_t g_ms;

void SysTick_Handler(void)
{
    g_ms++;
}

static void systick_init_1ms(void)
{
    SysTick->LOAD = 71999u;                 /* 72 MHz / 1000 - 1 */
    SysTick->VAL  = 0u;                     /* 清当前值，避免立即溢出 */
    SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk |
                    SysTick_CTRL_TICKINT_Msk |
                    SysTick_CTRL_ENABLE_Msk; /* HCLK、开中断、使能 */
}

static void delay_ms(uint32_t ms)
{
    uint32_t start = g_ms;
    while ((uint32_t)(g_ms - start) < ms) {
        __WFI();                            /* 可选：睡眠等待节拍，降低空转功耗 */
    }
}
```

`g_ms` 必须是 `volatile`，否则主循环中 `while (g_ms - start < ms)` 可能被优化成只读一次内存。主循环里用“目标时刻”而不是“累计延时”来安排任务，可以避免任务执行时间漂移：先取 `now = g_ms`，令 `next = now + period`，下次唤醒条件为 `(int32_t)(g_ms - next) >= 0`。这样即使 `g_ms` 跨过 `0xFFFFFFFF` 回到 0，差值仍是有符号正确的。

这里不能用简单的 `for (i = 0; i < ms; i++);` 代替：空循环时长取决于编译器优化与主频，换优化等级就会变；SysTick 的 1 ms 节拍由硬件和 HCLK 决定，只要时钟正确，延时就是“帧率无关”的。`__WFI()` 适合主循环空转；中断里不能调用 `delay_ms()`，否则会阻塞同优先级或更低优先级中断。若需微秒级延时，可用 DWT 的 `CYCCNT` 或单次定时器。

SysTick 中断优先级通常应低于关键外设中断，让控制环与通信中断能抢占节拍；若像 FreeRTOS 那样把 SysTick 与 PendSV 设到最低，则要确保优先级数值更小（更高优先级）的中断中不调用 RTOS API。裸机阶段可把 SysTick 放在最低或次低优先级，但不能低到被高优先级中断长期饿死，否则 `g_ms` 不走、所有基于节拍的逻辑都会失效。

## 按键读取与软件消抖

### 采样状态机

机械按键在闭合与断开瞬间会弹跳 5–20 ms，引脚电平在高低之间快速抖动。若用 `if ((GPIOA->IDR & 1u) == 0u)` 直接触发动作，一次按下可能被识别成多次。软件消抖的经典做法是**每隔固定时间采样，电平连续稳定超过阈值才接受**。下面的状态机每 10 ms 采样一次，电平变化后重置计时，连续 20 ms 不变才更新稳定状态；只在“稳定状态从松开变为按下”时产生一次按下事件：

```c
static uint8_t  s_stable = 1u;      /* 1=松开，0=按下（低有效） */
static uint8_t  s_candidate = 1u;
static uint32_t s_change_ms = 0u;
static uint32_t s_last_sample = 0u;

/* 在主循环中调用；now 为 g_ms */
void button_poll(uint32_t now)
{
    static uint32_t last_sample;
    if ((uint32_t)(now - last_sample) < 10u) return;
    last_sample = now;

    uint8_t raw = ((GPIOA->IDR & 1u) == 0u) ? 1u : 0u;  /* 1=按下 */

    if (raw != s_candidate) {
        s_candidate = raw;
        s_change_ms = now;
        return;
    }
    if (s_candidate != s_stable && (uint32_t)(now - s_change_ms) >= 20u) {
        uint8_t old = s_stable;
        s_stable = s_candidate;
        if (old == 1u && s_stable == 0u) {
            /* 一次干净的“按下”事件 */
            on_button_pressed();
        }
    }
}
```

这段逻辑有三个关键点。第一，**采样周期 10 ms 与稳定窗 20 ms** 是工程折中：10 ms 足以避开大部分毫秒级毛刺，20 ms 能过滤常见机械抖动；强干扰环境可延长到 30–50 ms，代价是响应变慢。第二，**按下事件只在稳定沿产生**，释放也要经过 20 ms 才确认，因此长按不会重复触发；若需“长按”或“双击”，应在此基础上扩展计时器与状态。第三，状态机必须用 `now - s_change_ms` 的差值而不是绝对时间，才能安全跨过 `g_ms` 回绕。

硬件消抖可作为第一道防线：按键两端并联 100 nF 电容，配合 10 kΩ 上拉形成约 1 ms 的 RC 时间常数；若要靠 RC 达到 20 ms，电容要到数微法，体积和恢复时间都不划算。实际工程通常是“小电容滤高频 + 软件窗口”；走线较长时再加串联电阻与 TVS，避免 ESD 误触发。

## 完整代码与预期结果

下面给出两个可直接编译的完整程序：F1 版本完成 72 MHz 时钟、SysTick 1 ms、按键消抖与 LED 闪烁切换；F4 版本完成 168 MHz 时钟与 PC13 1 Hz 闪烁，用来对照两种 GPIO 与时钟配置。两者都使用寄存器级写法，不依赖 HAL。

### F1：72 MHz + SysTick + 消抖

适用 STM32F103C8T6，LED 接 PC13（低电平点亮），按键接 PA0 与 GND（低有效），内部上拉。按实际板卡调整引脚即可。

```c
/* main_f1.c —— STM32F103C8（F1）：72 MHz、SysTick 1 ms、按键消抖、LED 模式切换 */
#include <stdint.h>
#include "stm32f10x.h"

static volatile uint32_t g_ms;
static volatile uint8_t  g_led_on;

void SysTick_Handler(void)
{
    g_ms++;
}

static void clock_init_72m(void)
{
    RCC->CR |= RCC_CR_HSEON;
    while ((RCC->CR & RCC_CR_HSERDY) == 0u) { }      /* 量产代码应加超时回退 HSI */

    FLASH->ACR = FLASH_ACR_PRFTBE | FLASH_ACR_LATENCY_2;

    RCC->CFGR &= ~(RCC_CFGR_HPRE | RCC_CFGR_PPRE1 | RCC_CFGR_PPRE2 |
                   RCC_CFGR_PLLSRC | RCC_CFGR_PLLMULL | RCC_CFGR_ADCPRE);
    RCC->CFGR |= RCC_CFGR_HPRE_DIV1 | RCC_CFGR_PPRE1_DIV2 |
                 RCC_CFGR_PPRE2_DIV1 | RCC_CFGR_PLLSRC |
                 RCC_CFGR_PLLMULL9 | RCC_CFGR_ADCPRE_DIV6;

    RCC->CR |= RCC_CR_PLLON;
    while ((RCC->CR & RCC_CR_PLLRDY) == 0u) { }

    RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_PLL;
    while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL) { }

    SystemCoreClock = 72000000u;
}

int main(void)
{
    clock_init_72m();

    RCC->APB2ENR |= (1u << 2) | (1u << 4);   /* GPIOA + GPIOC */
    (void)RCC->APB2ENR;

    /* PC13：推挽输出，2 MHz */
    GPIOC->CRH = (GPIOC->CRH & ~(0xFu << 20)) | (0x2u << 20);
    GPIOC->BSRR = (1u << 13);                /* 初始熄灭（高电平） */

    /* PA0：输入上拉（CNF=10, MODE=00, ODR=1） */
    GPIOA->CRL = (GPIOA->CRL & ~0xFu) | 0x8u;
    GPIOA->ODR |= 1u;

    SysTick->LOAD = 72000u - 1u;
    SysTick->VAL  = 0u;
    NVIC_SetPriority(SysTick_IRQn, 15u);     /* 节拍放最低优先级，避免打断关键中断 */
    SysTick->CTRL = 7u;                      /* HCLK、中断、使能 */

    uint8_t  stable = 1u, candidate = 1u, mode = 0u;
    uint32_t change_ms = 0u, last_sample = 0u, next_toggle = 0u;

    for (;;) {
        uint32_t now = g_ms;

        if ((uint32_t)(now - last_sample) >= 10u) {
            last_sample = now;
            uint8_t raw = ((GPIOA->IDR & 1u) == 0u) ? 1u : 0u;

            if (raw != candidate) {
                candidate = raw;
                change_ms = now;
            } else if (candidate != stable &&
                       (uint32_t)(now - change_ms) >= 20u) {
                uint8_t old = stable;
                stable = candidate;
                if (old == 1u && stable == 0u) {
                    mode ^= 1u;              /* 每次按下切换：慢闪/快闪 */
                }
            }
        }

        uint32_t period = (mode == 0u) ? 500u : 100u;
        if ((int32_t)(now - next_toggle) >= 0) {
            next_toggle = now + period;
            g_led_on ^= 1u;
            if (g_led_on) {
                GPIOC->BSRR = (1u << (13 + 16));  /* 输出低，LED 亮 */
            } else {
                GPIOC->BSRR = (1u << 13);         /* 输出高，LED 灭 */
            }
        }
    }
}
```

预期结果：上电后 LED 以 500 ms 翻转一次（约 1 Hz）；按一次按键，LED 变为 100 ms 翻转（约 5 Hz 的闪烁周期，肉眼为快速闪动）；再按一次恢复慢闪。按键按下瞬间的抖动不会造成多次切换；用示波器测 PA0 与 PC13，按下后 PA0 稳定为低，20 ms 内 `mode` 只改变一次。调试器中 `g_ms` 每 1 s 增加 1000，`SystemCoreClock` 为 `72,000,000`。若 LED 完全不亮，先确认 `RCC->APB2ENR` 的 GPIOC 位与 `CRH` 的引脚编号；若按键一次跳多次，检查是否误把 `stable` 的更新写在了消抖分支之外，或采样周期被其他阻塞代码拉长。

### F4：168 MHz 时钟与 PC13 闪烁

适用 STM32F407（8 MHz HSE，LED 接 PC13 低有效）。F4 的 HSE 引脚与 PC13 因板卡而异，按原理图调整；代码不含按键，重点在 `PLLM/N/P/Q`、Flash 等待周期与 F4 GPIO 寄存器。

```c
/* main_f4.c —— STM32F407（F4）：HSE 8 MHz → PLL 168 MHz，PC13 1 Hz 闪烁 */
#include <stdint.h>
#include "stm32f4xx.h"

static volatile uint32_t g_ms;

void SysTick_Handler(void)
{
    g_ms++;
}

static void clock_init_168m(void)
{
    RCC->CR |= RCC_CR_HSEON;
    while ((RCC->CR & RCC_CR_HSERDY) == 0u) { }

    /* PLLM=8, PLLN=336, PLLP=2 (/2), PLLSRC=HSE, PLLQ=7 → 168 MHz / 48 MHz */
    RCC->PLLCFGR = (8u << 0) | (336u << 6) | (0u << 16) |
                   (1u << 22) | (7u << 24);

    RCC->CR |= RCC_CR_PLLON;
    while ((RCC->CR & RCC_CR_PLLRDY) == 0u) { }

    /* 168 MHz / 3.3 V：5 个等待周期；先设置 Flash，再切时钟 */
    FLASH->ACR = FLASH_ACR_ICEN | FLASH_ACR_DCEN |
                 FLASH_ACR_PRFTEN | 5u;

    RCC->CFGR = (RCC->CFGR & ~(RCC_CFGR_HPRE | RCC_CFGR_PPRE1 |
                               RCC_CFGR_PPRE2 | RCC_CFGR_SW)) |
                RCC_CFGR_HPRE_DIV1 | RCC_CFGR_PPRE1_DIV4 |
                RCC_CFGR_PPRE2_DIV2;
    RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_PLL;
    while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL) { }

    SystemCoreClock = 168000000u;
}

static void delay_ms(uint32_t ms)
{
    uint32_t start = g_ms;
    while ((uint32_t)(g_ms - start) < ms) { }
}

int main(void)
{
    clock_init_168m();

    RCC->AHB1ENR |= (1u << 2);               /* GPIOC on AHB1 */
    (void)RCC->AHB1ENR;

    GPIOC->MODER   = (GPIOC->MODER & ~(3u << 26)) | (1u << 26); /* PC13 输出 */
    GPIOC->OTYPER &= ~(1u << 13);                                /* 推挽 */
    GPIOC->OSPEEDR &= ~(3u << 26);                               /* 低速 */
    GPIOC->PUPDR   &= ~(3u << 26);                               /* 无上下拉 */
    GPIOC->BSRR = (1u << 13);                                    /* 熄灭 */

    SysTick->LOAD = 168000u - 1u;
    SysTick->VAL  = 0u;
    NVIC_SetPriority(SysTick_IRQn, 15u);
    SysTick->CTRL = 7u;

    for (;;) {
        GPIOC->BSRR = (1u << (13 + 16));     /* 低：亮 */
        delay_ms(500u);
        GPIOC->BSRR = (1u << 13);            /* 高：灭 */
        delay_ms(500u);
    }
}
```

预期结果：LED 以约 1 Hz 闪烁；`SystemCoreClock = 168,000,000`。若把 MCO1（PA8）配置为 SYSCLK/4，示波器应看到 42 MHz；把 APB1 定时器配置为 1 ms 中断，其计数时钟应为 84 MHz，而不是 42 MHz。若程序在 `clock_init_168m()` 中卡死，检查 HSE 是否起振、`PLLRDY` 是否置位；若 LED 闪烁频率约为预期的一半，检查是否把 APB 分频或 SysTick 重装值按错误频率计算。

### 寄存器与 HAL 对照

HAL 并没有改变硬件行为，只是把地址、位掩码和初始化顺序封装成函数。把同一件事的两种写法并排看，能快速建立“HAL 底层在做什么”的直觉：

| 动作 | 寄存器写法 | HAL 写法 |
| --- | --- | --- |
| 使能 GPIOC 时钟 | `RCC->APB2ENR \|= (1u << 4);` | `__HAL_RCC_GPIOC_CLK_ENABLE();` |
| 配置 PC13 输出 | 清 `CRH[23:20]` 后写 `0x2` | 填 `GPIO_InitTypeDef`，调 `HAL_GPIO_Init()` |
| 输出高/低 | `BSRR = 1u << 13` / `1u << 29` | `HAL_GPIO_WritePin(GPIOC, 1u<<13, GPIO_PIN_SET/RESET)` |
| 1 ms 延时 | SysTick + `g_ms` 轮询 | `HAL_Delay(500)`（内部依赖 SysTick 与 `HAL_IncTick`） |
| 时钟树 | 写 `RCC->CFGR`、`PLLCFGR`、`FLASH->ACR` | CubeMX 生成 `SystemClock_Config()` |

HAL 的优点是移植快、对新手友好；寄存器写法的优点是代码体积小、时序透明、调试时能直接对照参考手册。量产项目常见做法是“时钟与底层初始化用寄存器或 LL，业务用 HAL”，或全程使用 LL。遇到“外设不工作”时都应回到 `RCC` 使能位与 `GPIO` 模式寄存器，因为 HAL 只是把这些位写进去，并不会替你检查硬件。

## 面试高频与速查

**Q：GPIO 有哪八种模式？F1 和 F4 的寄存器怎么对应？**
A：输入侧分浮空、上拉、下拉、模拟四种；输出侧分推挽、开漏、复用推挽、复用开漏四种。F1 用 `CRL/CRH` 的 `CNF` 与 `MODE` 四位组合表示；F4 拆成 `MODER`、`OTYPER`、`OSPEEDR`、`PUPDR`、`AFR`。配置前先开端口时钟，否则写寄存器无效。

**Q：推挽和开漏有什么区别？什么时候必须用开漏？**
A：推挽有上下两个管子，能主动输出高和低；开漏只有下管，只能拉低，高电平靠上拉电阻建立。开漏适合“线与”场景：I2C 总线、多个设备共享的低有效中断线、不同电压域之间的电平转换；缺点是上升沿慢、静态功耗高。普通 LED、数字输出用推挽。

**Q：为什么 GPIO 要先开时钟？没开会怎样？**
A：外设时钟关闭时寄存器不响应总线访问，写操作被忽略、读回常为 0 或复位值，且不会报错——典型症状是“代码没错但引脚不动”。F1 用 `RCC->APB2ENR`，F4 用 `RCC->AHB1ENR`；使能后读回一次寄存器，确保写已完成。

**Q：为什么用 `BSRR` 而不是 `ODR |=`？**
A：`ODR |=` 是读—改—写，主循环与中断同时操作时可能丢失更新；`BSRR` 一次写入由硬件原子完成，低 16 位置位、高 16 位复位，互不干扰。中断里翻转另一位时尤其要注意。

**Q：F1 的 72 MHz 怎么配？为什么 APB1 要 `/2`？**
A：HSE 8 MHz 经 PLL ×9 得 72 MHz；AHB `/1`；APB1 上限 36 MHz，所以 `/2`；APB2 上限 72 MHz，`/1`。同时 Flash 等待周期设为 2 WS 并开预取，顺序是先设 Flash、再切 PLL。还要把 `ADCPRE` 设 `/6` 得 12 MHz。

**Q：为什么 APB1 定时器时钟是 72 MHz 而不是 36 MHz？**
A：STM32 的定时器时钟在 APB 预分频不为 1 时自动 ×2：`PCLK1=36 MHz` 时 `TIM2–7` 时钟为 72 MHz；`PCLK2=72 MHz` 且分频为 1 时，`TIM1/8` 仍为 72 MHz。算 PSC/ARR 前必须先确认 `TIMxCLK`，否则 PWM 或定时会差一倍。

**Q：SysTick 的 1 ms 重装值怎么算？为什么 `g_ms` 要 `volatile`？**
A：`LOAD = HCLK/1000 - 1`，72 MHz 下为 71999，168 MHz 下为 167999。中断里改 `g_ms`、主循环里读，若不写 `volatile`，编译器可能把读操作提到循环外，延时直接失效。延迟/超时判断还要用有符号差值处理 32 位回绕。

**Q：按键消抖怎么做？为什么不能直接在中断里翻转 LED？**
A：机械按键抖动 5–20 ms，常用 10 ms 采样 + 20 ms 稳定窗状态机，只在稳定沿产生一次事件；硬件上并 100 nF 电容滤高频。中断里只置标志/入队，翻转 LED、状态切换放主循环，避免 ISR 变长导致丢节拍。

**Q：F1 工程移到 F4，需要改什么？**
A：GPIO 寄存器从 `CRL/CRH` 改为 `MODER/OTYPER/PUPDR/OSPEEDR/AFR`；时钟从 `CFGR` 的 `PLLMUL` 改为 `PLLCFGR` 的 `PLLM/N/P/Q`；Flash 等待周期按 168 MHz 设 5 WS 并开 Cache；时钟使能从 APB2 改 AHB1；SysTick 重装值按 168 MHz 重算。

**Q：上电默认时钟是多少？为什么“没配时钟”时串口是乱码？**
A：复位后默认使用 HSI 8 MHz（F1）或 HSI 16 MHz（F4）；如果代码按 72 MHz 或 168 MHz 算波特率、SysTick 或延时，实际频率不符，串口会乱码、延时变长，但 GPIO 点灯通常还能跑。排查时先读 `RCC->CFGR` 的 SW/SWS，再核对 `SystemCoreClock`。

**一句话记住**

- 先开时钟再写寄存器；写 `BSRR` 不写 `ODR |=`。
- 推挽能拉高拉低，开漏只能拉低、靠上拉建高，I2C 必须开漏；上电默认是 HSI，所有延时/波特率都按实际时钟算。
- F1 72 MHz = 8 MHz × 9，APB1 `/2`、APB2 `/1`、ADC `/6`；定时器时钟看 APB 分频是否 ×2。
- SysTick 重装值 = HCLK/1000 − 1，节拍变量加 `volatile`，回绕用有符号差值。
- 按键消抖 = 固定采样 + 稳定窗 + 只取稳定沿；ISR 只置标志。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 写 GPIO 寄存器无反应，读回总是 0 | 没有使能对应 GPIO 端口时钟，或时钟使能后没有读回同步 | 检查 F1 `RCC->APB2ENR` / F4 `RCC->AHB1ENR`；写后读回一次；用调试器查看 `RCC` 寄存器 |
| 时钟初始化卡死，程序不进入 `main` 后续 | HSE 晶振未起振或负载电容不匹配，死等 `HSERDY`；或 PLL 配置超限 | 加超时并回退 HSI；核对晶振频率、负载电容与 `PLLM/N/P/Q`；用 MCO 测输出 |
| 72 MHz 下程序随机 HardFault 或取指错误 | 先切 PLL 后设 Flash 等待周期，或 F1 等待周期误设为 0/1 | 先写 `FLASH->ACR` 的 `LATENCY=2` 与预取，再切 SYSCLK；F4 在 168 MHz 设为 5 WS |
| 定时器/PWM 频率刚好是预期的一半 | 忽略 APB 预分频不等于 1 时定时器时钟翻倍，按 PCLK 而非 TIMxCLK 计算 | 先求 `TIMxCLK`（F1 72 MHz、F4 84/168 MHz），再算 PSC/ARR |
| 按键松开时读数随机跳变，或一按触发多次 | 引脚浮空无上拉；或未做软件消抖；或中断里直接翻转状态 | 配置输入上拉并加外部 10 kΩ；使用 20 ms 稳定窗状态机；中断只置标志 |
| 开漏输出高电平只有 1 V 左右，或 I2C 不通信 | 开漏模式没有上拉电阻，或上拉过大导致上升沿过慢 | 加 4.7 kΩ（100 kHz）或 2.2 kΩ（400 kHz）上拉；用示波器看上升时间与高电平 |
| SysTick 延时恒定偏短/偏长，且换优化等级后变化 | 用 `for` 空循环作延时；或 `g_ms` 未加 `volatile`；或重装值差 1 | 用 SysTick 节拍；`volatile uint32_t`；`LOAD = f/1000 - 1`；用 `(int32_t)(now - next)` 处理回绕 |
| 上电后 LED 能闪，但串口乱码、延时明显变长或变短 | 时钟仍是 HSI 8 MHz，或 PLL 没切成功（只看 `PLLRDY` 没看 `SWS`） | 读 `RCC->CFGR` 的 SW/SWS；确认 `SystemCoreClock`；按实际时钟重算波特率与 SysTick |
| 按键/传感器引脚读数恒为 0 或恒为 1 | 输入模式配成浮空、上下拉没选对，或外部电路与内部上下拉冲突 | 低有效按键用上拉输入，高有效用下拉；用万用表量引脚电平；调 `IDR` 对照 |
| F4 的 PWM/UART 引脚没有输出 | `MODER` 没设复用、`AFR` 没选对 AF 号，或时钟使能写到了 APB | 查数据手册 AF 映射表；`MODER=10`、`OTYPER` 按需；时钟在 `AHB1ENR`/`APB1ENR` |
| 中断里调用 `delay_ms()` 导致系统卡死 | SysTick 优先级低，ISR 中等节拍永远等不到；或关中断后等节拍 | 中断内禁止用节拍延时；改用硬件定时器/状态机；检查 `NVIC_SetPriority` |
| 换板后 LED 常亮/常灭，代码与原板一致 | LED 接法与有效电平不同（阳极/阴极接法），或引脚编号不同 | 看原理图确认有效电平与引脚；把板级宏集中定义；用万用表测引脚电压 |

### 排错命令与定位步骤

**步骤 1：读寄存器，确认“时钟开没开、模式配对没配对”。** 用 GDB 连接后直接看外设寄存器，比反复烧代码快：

```text
(gdb) monitor reset halt
(gdb) p/x RCC->APB2ENR          # F1：GPIOC 为 bit4，GPIOA 为 bit2
(gdb) p/x RCC->CFGR             # SW/SWS 反映当前系统时钟源
(gdb) p/x RCC->CR               # HSERDY/PLLRDY
(gdb) p/x GPIOC->CRH            # PC13 是否为 0x2 推挽 2 MHz
(gdb) p/x GPIOC->ODR            # 输出电平
(gdb) p/x GPIOA->IDR            # 按键输入（低有效按下为 0）
```

没有 GDB 时用 OpenOCD 直接读地址：`mdw 0x40021018 1`（APB2ENR）、`mdw 0x40011004 1`（GPIOC CRH）、`mdw 0x40021004 1`（RCC CFGR）。预期与代码中的位一致；读回全 0 通常是时钟没开或地址写错。

**步骤 2：用 MCO 或 SysTick 翻转验证时钟真的跑到了目标频率。**

```c
/* F1：PA8 配置为 MCO，输出 PLL/2 = 36 MHz（72 MHz 配置下） */
RCC->APB2ENR |= (1u << 2);                          /* GPIOA */
GPIOA->CRH = (GPIOA->CRH & ~(0xFu << 0)) | (0xBu << 0); /* PA8 复用推挽 50 MHz */
RCC->CFGR  = (RCC->CFGR & ~RCC_CFGR_MCO) | RCC_CFGR_MCO_PLLCLK_DIV2;
```

```bash
# 示波器/频率计夹 PA8：期望 36 MHz；若为 4 MHz 说明还在 HSI 经 PLL，若 8 MHz 说明 PLL 未切
```

没有示波器时，把 PA8 改成推挽输出并在 1 ms 节拍里翻转，逻辑分析仪/示波器测应为 500 Hz 方波；再简单地用 GDB 观察 `g_ms` 每秒加 1000、`SystemCoreClock` 是否等于目标值。

**步骤 3：看按键波形与消抖窗口。** 逻辑分析仪或示波器单次触发抓 PA0 下降沿：机械按键通常能看到 5–20 ms 的抖动脉冲。对照代码，确认按下后第一次“稳定低”至少持续 20 ms 才产生事件；若一次按下 `g_press` 增加多次，检查 ISR 里是否清 `PR`、消抖窗口是否用了 `now - change_ms`、是否有阻塞代码把采样周期拉长。

**步骤 4：串口日志/点灯分段定位。** 在 `clock_init` 前后、`SysTick` 启动后分别翻转一个测试引脚（或点亮不同 LED），用示波器看执行到了哪一步；也可临时把 `printf` 重定向到 UART，打印 `RCC->CFGR`、`SystemCoreClock`。注意早期打印要先按 HSI 8 MHz 初始化 UART，再切时钟并重设波特率，否则第一行就是乱码。

### 工程实践建议

- **时钟配置只留一个入口**：`clock_init()` 集中处理 HSE 超时、Flash 等待周期、APB 分频与 `SystemCoreClock`，业务代码不要再改 `RCC`；HSI 回退路径也要能跑（虽然精度差）。
- **板级定义集中管理**：把 LED、按键、时钟源、晶振频率写成宏或 `board.h`，换板子只改一处；按键有效电平、LED 有效电平写清楚，避免“低有效/高有效”混乱。
- **初始化顺序固定**：开时钟 → 配 GPIO → 配外设 → 配 NVIC → 使能；配置完成后再开外设总使能，避免中途产生误触发；改 `RCC->CFGR` 前后按“Flash → 分频 → PLL → 切换 → 等 SWS”的顺序。
- **时间基准只用 SysTick/定时器**：禁用空循环延时；`delay_ms` 只用于初始化阶段，主循环尽量用“目标时刻”非阻塞调度；中断里不调用延时。
- **`volatile` 与原子操作成对出现**：ISR 与主循环共享的变量加 `volatile`；多字节共享数据要临界区或双缓冲；GPIO 批量置位用 `BSRR`。
- **每次改动都验证时钟与引脚**：示波器/逻辑分析仪看 MCO、PWM 或 1 ms 翻转引脚；量产固件保留 SWD 或串口日志入口，出问题能读回 `RCC/GPIO` 状态。

## 实战小任务

**任务：把 72 MHz 时钟“测出来”，再做一个 1 ms 非阻塞按键切频。**

目标：在 15–30 分钟内，用 F103C8 验证时钟真的跑到 72 MHz、SysTick 真的是 1 ms，并把 LED 闪烁频率切换改成非阻塞实现。

步骤：

1. 编译烧录“F1：72 MHz + SysTick + 消抖”的代码，确认 LED 约 1 Hz 翻转、按键可切换快慢闪。
2. 在 `clock_init_72m()` 中把 `SystemCoreClock` 赋值前后各加一个临时 `g_ms` 相关检查；用 GDB 在 `main` 停住，执行：
   ```text
   (gdb) p/x RCC->CFGR
   (gdb) p/x RCC->CR
   (gdb) p SystemCoreClock
   (gdb) p/x SysTick->LOAD
   ```
   记录 `SW/SWS`、`PLLRDY`、`HSERDY` 与 `LOAD` 是否分别为 PLL、1、1、71999。
3. 把 PA8 配成 MCO 输出 PLL/2（代码见排错步骤 2），用示波器或频率计测 PA8：应为 36 MHz。若没有仪器，改为让 PA8 在 `TIM4` 1 ms 中断（或 SysTick）里翻转，测 500 Hz 方波；再退而求其次，在 GDB 里观察 `g_ms` 每秒增加 1000。
4. 给 `main` 添加一个计数器：每 1000 次主循环判断 `g_ms`，确认 1 s 内 `g_ms` 增加约 1000（允许任务占用造成的少量误差）；同时按 10 次按键，确认 `mode` 只切换 10 次。
5. **故意把 `SysTick->LOAD` 改成 `71999 / 2`**，观察 LED 变成 2 倍速；再改回，理解“延时精度由时钟与重装值共同决定”。
6. 记录一份“时钟体检表”：HSE 是否就绪、PLL 是否锁定、SWS 是否为 PLL、PCLK1/PCLK2、TIMxCLK、ADCCLK、SysTick LOAD、实测 MCO 频率。

预期输出：`RCC->CFGR` 的 SW/SWS 为 PLL，`RCC->CR` 的 HSERDY/PLLRDY 为 1，`LOAD=71999`；PA8 输出 36 MHz（或翻转引脚 500 Hz）；`g_ms` 每秒约 +1000；10 次按键对应 10 次模式切换。

验收标准：

- 能不看教程独立算出 `LOAD=71999`，并解释为什么不是 72000。
- 能指出 `RCC->APB2ENR`、`GPIOC->CRH`、`RCC->CFGR` 各自控制什么，并用 GDB 读出预期值。
- 按键 10 次只切换 10 次；连按/长按不重复触发。
- 把 `LOAD` 减半后能预测并验证 LED 速率变化。

可选扩展：把 HSE 超时回退 HSI 补进 `clock_init_72m()`（超时约 10 万次循环后回退，`SystemCoreClock = 8000000`）；或把 F4 工程跑起来，用 MCO1 输出 SYSCLK/4 验证 42 MHz。

## 本章小结

- 外设寄存器是带副作用的存储器映射地址，必须用 `volatile` 访问；多执行流共享时优先用 `BSRR` 等原子寄存器，避免读—改—写丢位。时钟没使能时写寄存器不会报错，这是“引脚不动”的头号原因。
- GPIO 有输入/输出、推挽/开漏、上拉/下拉、复用/普通等八种组合；F1 用 `CNF/MODE`，F4 用 `MODER/OTYPER/OSPEEDR/PUPDR/AFR`，移植时逐项映射，复用功能必须核对 AF 编号。
- 推挽能主动拉高拉低，开漏只能拉低、依靠上拉建立高电平，适合“线与”总线；LED 接法与限流电阻必须按有效电平与引脚电流能力设计，PC13 不宜大电流长期灌入。
- F1 用 `HSE × PLLMUL` 得到 SYSCLK，72 MHz 需 APB1 `/2`、APB2 `/1`、Flash 2 WS、ADC `/6`；F4 用 `PLLM/N/P` 得到 168 MHz、`PLLQ` 得到 48 MHz，APB1 `/4`、APB2 `/2`、Flash 5 WS；定时器时钟在 APB 分频不为 1 时翻倍。
- SysTick 用 24 位递减计数产生 1 ms 节拍，重装值 `HCLK/1000 - 1`；延时与超时都应基于 `volatile` 节拍差值（有符号比较处理回绕），而不是空循环或绝对时间。
- 按键消抖本质是“固定采样 + 稳定窗”状态机，只在稳定沿产生事件；硬件 RC 滤高频，软件 20 ms 窗口负责机械抖动。ISR 只置标志/入队，耗时处理回主循环。

## 动手练习与思考题

1. **时钟树算例**：某 STM32F103 使用 8 MHz HSE，配置为 `PLLMUL=8`、AHB `/1`、APB1 `/2`、APB2 `/1`、ADC `/8`。请计算 SYSCLK、HCLK、PCLK1、PCLK2、TIM2 的计数时钟与 ADCCLK；并说明若要回到 72 MHz 应改哪个位，Flash 等待周期是否要改。

<details>
<summary>参考答案与解题思路</summary>

`PLLMUL=8` 时：

$$
f_{\text{SYSCLK}} = 8\ \text{MHz} \times 8 = 64\ \text{MHz}
$$

AHB `/1` 得 `HCLK = 64 MHz`；APB1 `/2` 得 `PCLK1 = 32 MHz`；APB2 `/1` 得 `PCLK2 = 64 MHz`。TIM2 挂在 APB1，且 APB1 预分频为 2（不为 1），故定时器时钟为 $2 \times 32 = 64\ \text{MHz}$。ADC 由 PCLK2 经 `/8` 分频，`ADCCLK = 64/8 = 8 MHz`，低于 14 MHz 上限。

要回到 72 MHz，把 `PLLMUL` 从 `×8` 改为 `×9`（`RCC_CFGR_PLLMULL9`）即可，APB1 仍 `/2` 得 36 MHz、APB2 `/1` 得 72 MHz、ADC `/6` 得 12 MHz。64 MHz 与 72 MHz 都需要 2 个 Flash 等待周期，若原来已设为 2 WS 则不必改，但仍要确认预取开启。

</details>

2. **SysTick 与 HSI 误差**：某 F1 板卡没有焊接 HSE，只能用 HSI 经 PLL 得到 64 MHz。若仍按 72 MHz 计算 SysTick 重装值与 UART 波特率，分别会出现什么偏差？若把 SysTick 改为 HCLK/8 以延长定时范围，重装值应为多少（按 64 MHz 计算）？

<details>
<summary>参考答案与解题思路</summary>

SysTick 按 72 MHz 算得 `LOAD = 71999`，实际 HCLK 为 64 MHz，则中断周期为 $(71999+1)/64\,000\,000 \approx 1.125\ \text{ms}$，即每 1 ms 实际慢了约 12.5%，所有基于节拍的延时都会变长 12.5%。UART 按 72 MHz 算出的 `BRR` 对应固定分频比，实际 64 MHz 下波特率只有目标的 $64/72 \approx 88.9\%$，例如目标 115200 实际约 102400，接收端会因采样点累积漂移而乱码。

若 SysTick 用 HCLK/8，计数频率为 $64/8 = 8\ \text{MHz}$，1 ms 对应：

$$
\text{LOAD} = \frac{8\,000\,000}{1000} - 1 = 7999
$$

HSI 自身还有 ±1% 或更大的频率误差，“按 64 MHz 算”只解决分频比问题，不能消除 RC 振荡器随温度与电压的漂移；高波特率或精确时间基准应使用 HSE。

</details>

3. **GPIO 与按键设计**：要把一个低有效按键接到 PA0，并用 PC13 的低电平点亮 LED。请写出 F1 的 `CRL/CRH` 与 `ODR/BSRR` 配置要点；若按键按下时实测 PA0 在 0.8 V 左右而不是 0 V，可能的原因是什么？若 LED 限流电阻为 1 kΩ，红色 LED 压降 2.0 V，估算电流并判断 PC13 是否适合直接驱动。

<details>
<summary>参考答案与解题思路</summary>

PA0 配置为上拉输入：`GPIOA->CRL` 的 bits[3:0] 写 `0b1000`（`CNF=10`、`MODE=00`），再令 `GPIOA->ODR |= 1` 选择上拉。PC13 配置为推挽输出 2 MHz：清 `GPIOC->CRH` bits[23:20] 后写 `0b0010`；初始灭灯可写 `GPIOC->BSRR = 1u<<13`，点亮写 `GPIOC->BSRR = 1u<<(13+16)`。

按下时 PA0 应被按键直接拉到 GND，若只有 0.8 V，可能是按键接触电阻大、地线阻抗高/未共地、附近有强上拉或灌入电流，也可能是引脚被配置成了输出高而与按键“对拉”；用万用表分别测按键两端与 MCU 地，确认是引脚还是地电位抬高。

LED 电流估算：

$$
I = \frac{V_{\text{DD}} - V_f}{R} = \frac{3.3 - 2.0}{1000} = 1.3\ \text{mA}
$$

1.3 mA 对普通 GPIO 很轻，但 PC13 属于备份域引脚，数据手册对其最大灌电流有额外限制，长时间大电流可能损坏引脚或影响 RTC 备份域。工程上建议用 1 kΩ 以上、低电流 LED，或改用普通 GPIO 加三极管/MOSFET 驱动；若必须直接驱动，务必核对具体型号的 `I_IO` 与 PC13 限制。

</details>

4. **消抖状态机推演**：按键低有效，初始松开。在 `t=0` ms 按下，触点在 0、2、4、7 ms 抖动，`t=8` ms 后稳定为低；在 `t=100` ms 释放，触点在 100、102、105 ms 抖动，107 ms 后稳定为高。若每 10 ms 采样一次、稳定窗 20 ms，请写出稳定状态与按下事件的时刻，并说明若把采样周期改为 50 ms 会有什么影响。

<details>
<summary>参考答案与解题思路</summary>

采样时刻为 10、20、30……ms。$t=10$ ms 采样到低，`candidate` 由 1 变 0，记录 `change_ms=10`；$t=20$ ms 仍为低，但距变化仅 10 ms，未满 20 ms；$t=30$ ms 仍为低，距变化 20 ms，确认稳定为低，产生一次按下事件。释放时 `t=100` ms 附近抖动，采样到高的时刻取决于采样点；若 $t=110$ ms 与 120 ms 都采到高，则到 130 ms（距首次高 20 ms）确认稳定为高。按下事件只在“稳定由 1 变 0”时产生，释放不会触发。

若采样周期改为 50 ms，采样点变为 50、100、150 ms。`t=50` ms 首次采到低，最早也要到 100 ms 才满足 20 ms 稳定窗并确认，响应延迟可达约 100 ms；同时 20 ms 稳定窗小于采样间隔，实际变成“两次采样一致即可”，抗抖动能力取决于采样点位置，可能漏掉短毛刺，也可能把恰好落在采样点的抖动当成稳定。因此采样周期应明显小于稳定窗（如 10 ms 采样、20–30 ms 稳定窗），且两者都小于交互可接受的响应时间。

</details>
