---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 3
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 03 · NVIC 中断系统与定时器/PWM
summary: 从 NVIC 优先级分组、EXTI 到定时器 PWM 与输入捕获，讲清中断嵌套与时间基准。附 3 个可跑寄存器程序、示波器/逻辑分析仪排错与舵机实战，学完能配中断、算 PWM、测频率。
---

## 本章目标与前置知识

轮询让程序“一直问外设好了没有”，中断则让外设“好了主动叫 CPU”。从中断向量到 ISR 的第一条指令，CPU 要完成压栈、取向量、更新优先级状态；从定时器计数器到舵机脉宽，又要把 72 MHz 的时钟精确切成 20 ms 与 0.5–2.5 ms。本章把这套“时间 + 事件”的机制从寄存器层拆开，并用三个完整程序验证：一个 1 ms 节拍 + 按键中断，一个呼吸灯 + 舵机 PWM，一个输入捕获测频。

学完本章，你应当能：

- **能配**：会写 `SCB->AIRCR` 设置优先级分组、给中断分配抢占/子优先级，能独立配置 EXTI 边沿中断与 NVIC 使能。
- **能算**：根据 `TIMxCLK` 手算 `PSC/ARR/CCR`，得到 1 ms 时基、1 kHz 呼吸灯、50 Hz 舵机 PWM 与输入捕获量程。
- **能写**：按“短、清、不阻塞、可重入”写 ISR，用 `PRIMASK/BASEPRI` 保护最小临界区；用非阻塞方式做按键消抖与状态切换。
- **能查**：用调试器读 `NVIC/EXTI/TIM` 寄存器，用示波器/逻辑分析仪量周期、占空比、脉宽与抖动，定位“不进中断、中断风暴、PWM 无输出、捕获值乱跳”。
- **能答**：面试里讲清优先级分组、中断响应与尾链、`PSC/ARR` 为什么加 1、APB 定时器为何翻倍、PWM 与输入捕获的取舍。
- **能迁移**：区分 F1 与 F4 的定时器位宽、时钟（72 MHz 对 84/168 MHz）与 NVIC 差异，换芯片时知道重算什么。

**前置知识**：第 1–2 章的启动、GPIO、时钟树与 SysTick；C 语言的函数指针、`volatile` 与位操作；理解“上升沿/下降沿”“占空比”和“周期”的含义。示例以 STM32F103C8（F1，72 MHz）为主，并给出 F4（168 MHz，APB1 定时器 84 MHz）的差异；所有定时器参数都先按 `TIMxCLK` 而非 `PCLK` 计算。

## 程序员视角：这章用在哪

**工作场景一：让系统“按点做事”。** 产品里的 1 ms 系统节拍、10 ms 按键扫描、100 ms 传感器采样、20 ms 控制环，本质都是定时器中断或基于节拍的非阻塞调度。裸机项目里最常见的架构是“TIM 提供时基 + 主循环按时间戳跑任务 + 中断只置标志”；写不出稳定的时基，后面的控制与通信都会抖。

**工作场景二：电机、舵机与执行器控制。** 云台、小车、机械臂、风扇调速都靠 PWM：舵机要 50 Hz、0.5–2.5 ms 脉宽；直流电机要 10–20 kHz PWM 调压；LED 调光要 1 kHz 以上避免闪烁。PWM 频率、占空比、分辨率、更新方式（`ARPE/OCxPE`）里的任何一个算错，示波器上立刻现形。反过来，测外部 PWM 频率/脉宽、测编码器或霍尔信号，就要用输入捕获。

**工作场景三：中断驱动的通信与故障保护。** UART 收字节、SPI 传输完成、ADC 采样完成、过流/急停 EXTI、看门狗提前喂狗，都依赖“中断能及时响应且不丢事件”。中断优先级没规划好，会出现“高优先级事件被低优先级长 ISR 挡住”“临界区太长导致丢字节”“ISR 里 `printf` 卡死系统”。这类问题在 RTOS 项目里会被放大，第 7 章会接着讲。工具与开源参考：ST 的 HAL/LL 定时器驱动、CubeMX 的 TIM 配置；libopencm3、Zephyr 的 `counter`/`pwm` 驱动；调试时用 ST-Link + GDB 读 `NVIC->IP/ISER`、`TIMx->CNT/CCR`，用示波器/逻辑分析仪（Saleae、DSLogic、廉价 24 MHz 分析仪）量波形；开源飞控与云台项目里能看到大量舵机 PWM 与输入捕获的实战代码。

- **面试关联**：NVIC 优先级分组、中断响应过程、中断里能/不能做什么、定时器 1 ms 计算、PWM 占空比、输入捕获测频，是嵌入式岗的高频组合题。
- **工具链**：GDB 读外设寄存器、示波器/逻辑分析仪看波形、CubeMX 对照参数；会用仪器比会背公式更能加分。
- **可以后置的细节**：尾链/迟到达的精确周期数、高级定时器的死区与刹车、编码器接口模式、`RCR` 重复计数；先把通用定时器与 NVIC 用熟。
- **交付物**：一个 1 ms 时基 + 按键中断 + 舵机 PWM 的最小工程，以及一张自己的“中断优先级规划表”。

## NVIC 优先级分组与中断响应

### 抢占优先级、子优先级与分组

Cortex-M3/M4 的 NVIC 支持 4 位优先级，共 16 个可编程级别。ST 把这 4 位拆成两部分：**抢占优先级（Preemption Priority）**决定“能不能打断正在执行的 ISR”，**子优先级（Subpriority）**只决定“多个同抢占级中断同时挂起时谁先执行”，不能互相抢占。拆分方式由 `SCB->AIRCR` 的 `PRIGROUP[2:0]` 决定：

| `PRIGROUP` | 抢占位数 | 子优先级位数 | 抢占级数 | 典型用途 |
| --- | :---: | :---: | :---: | --- |
| `0b011`（3） | 4 | 0 | 16 | 全部按抢占级，不要子优先级 |
| `0b100`（4） | 3 | 1 | 8 | 需要少量同级排队 |
| `0b101`（5） | 2 | 2 | 4 | 常用：4 级抢占、4 级子优先级 |
| `0b110`（6） | 1 | 3 | 2 | 简单两级抢占 |
| `0b111`（7） | 0 | 4 | 1 | 全部同级，禁用嵌套 |

写 `AIRCR` 时必须同时写入密钥 `0x05FA`，否则写操作被忽略。例如选 2 位抢占、2 位子优先级：

```c
SCB->AIRCR = 0x05FA0000u | (5u << 8);   /* PRIGROUP = 0b101 */
```

此时实际写入 `IPR` 的优先级字节高 4 位有效。数值越小优先级越高：抢占级 0 最高，3 最低；子优先级同理。若把 EXTI0 设为抢占 1、子 0，把 TIM4 设为抢占 2、子 0，则优先级字节分别为 `0x40` 与 `0x80`，EXTI0 可以打断 TIM4。若两者抢占级同为 1，子优先级不同，则谁也不能打断谁，只能在同时挂起时按子优先级排序；子优先级相同则由中断号小的先响应。编码细节放在折叠块里。

务必先在初始化时确定分组，再写各中断优先级；运行中修改分组会重新解释已有 `IPR` 值，可能让原本的嵌套关系瞬间改变。`AIRCR` 的优先级分组是全局资源，RTOS 与裸机库都依赖它，工程中应只在一个地方统一配置。

<details>
<summary>数学推导（可选看）：优先级字节怎么由抢占级与子优先级拼出来</summary>

#### 编码公式

4 位有效优先级从高位到低位依次是“抢占位 + 子优先级位”。设子优先级占 `s` 位，则：

$$
\text{prio} = (\text{preempt} \ll s) \mid \text{sub}
$$

实际写入 `IPR` 时放在字节高 4 位，即 `IPR[n] = prio << 4`。

#### 2 位抢占 + 2 位子优先级的例子

EXTI0 取抢占 1、子 0：

$$
\text{prio} = (1 \ll 2) \mid 0 = 4 = \text{0b0100}, \qquad \text{IPR} = 4 \ll 4 = \text{0x40}
$$

TIM4 取抢占 2、子 0：

$$
\text{prio} = (2 \ll 2) \mid 0 = 8 = \text{0b1000}, \qquad \text{IPR} = 8 \ll 4 = \text{0x80}
$$

抢占 1 的数值小于抢占 2，所以 EXTI0 可抢占 TIM4。若只凭“数值越小越高”的直觉，容易忽略分组会改变高位/低位的含义：同一个 `0x40`，在 4 位全抢占时表示“抢占 4”，在 2 位抢占 + 2 位子优先时表示“抢占 1、子 0”。

</details>

### 中断响应全过程

当外设中断到来且 NVIC 允许时，CPU 在当前指令边界完成以下动作：

1. **挂起与仲裁**：NVIC 将对应中断置为 pending，比较其抢占优先级与当前执行优先级（包括正在服务的异常），决定是否响应。
2. **压栈**：硬件把 `R0–R3、R12、LR、PC、xPSR` 共 8 个寄存器压入当前栈（异常入口始终使用 MSP），共 32 字节；F4 若使用 FPU 且当前有浮点上下文，还会按需压入 S0–S15、FPSCR 等 18 个字，并置位 `EXC_RETURN` 的相应位。
3. **取向量**：CPU 从向量表偏移 `0x40 + 4 × IRQn` 取出处理函数地址，更新 `IPSR`、`PC` 与 `LR`（`EXC_RETURN` 编码返回模式）。
4. **执行 ISR**：进入 C 函数后，编译器生成的序言可能再压入若干寄存器，并保存 `LR`。
5. **异常返回**：ISR 返回时执行 `BX LR`，硬件根据 `EXC_RETURN` 弹栈并恢复现场。若此时还有挂起中断，可能触发**尾链（Tail-chaining）**：跳过弹栈再压栈，直接进入下一个 ISR；若中断来得太晚（在压栈期间才到达），则可能发生**迟到达（Late-arriving）**，改为先服务更高优先级的中断。

中断延迟由“硬件进入（12 个周期，M3/M4）+ 当前指令完成 + 取向量与 Flash 等待 + ISR 序言”构成。12 个周期在 72 MHz 下约 0.17 µs；加上 2 个 Flash 等待周期、栈访问与 C 序言，典型从引脚变化到 ISR 第一条有效指令约 0.3–0.6 µs。F4 在 168 MHz 下同样约十几个周期，但 Flash 等待周期为 5，需结合预取/缓存评估。尾链把两次异常切换的开销从“返回 + 再次进入”（约 24 周期）降到约 6 个周期；迟到达则避免先执行低优先级 ISR 再被抢占，缩短了高优先级事件的响应时间。实时性分析时，不能只看“中断服务函数写了多少行”，还要算上进入/退出、被更高优先级中断抢占的时间以及长临界区造成的阻塞。

```svg
<!-- caption: 图 3-1：抢占优先级与子优先级的中断嵌套时序，以及同抢占级中断的排队规则 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch3-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">NVIC 嵌套时序：抢占级决定“能否打断”，子优先级只决定“谁先排队”</text>
  <text x="40" y="54" font-size="11" fill="var(--svg-muted)">示例分组：2 位抢占 + 2 位子优先级（PRIGROUP = 0b101）</text>

  <!-- Legend -->
  <rect x="40" y="66" width="14" height="12" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="60" y="76" font-size="10" fill="var(--svg-ink)">主循环 / 线程</text>
  <rect x="170" y="66" width="14" height="12" rx="2" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="190" y="76" font-size="10" fill="var(--svg-ink)">TIM4 ISR（抢占 2，子 0）</text>
  <rect x="360" y="66" width="14" height="12" rx="2" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="380" y="76" font-size="10" fill="var(--svg-ink)">EXTI0 ISR（抢占 1，子 0）</text>

  <!-- Timeline base -->
  <line x1="40" y1="155" x2="760" y2="155" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="40" y1="215" x2="760" y2="215" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="40" y1="275" x2="760" y2="275" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="30" y="160" text-anchor="end" font-size="10" fill="var(--svg-muted)">主</text>
  <text x="30" y="220" text-anchor="end" font-size="10" fill="var(--svg-muted)">TIM4</text>
  <text x="30" y="280" text-anchor="end" font-size="10" fill="var(--svg-muted)">EXTI0</text>

  <!-- Main bars -->
  <rect x="40" y="132" width="140" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="110" y="147" text-anchor="middle" font-size="10" fill="var(--svg-ink)">主循环运行</text>
  <rect x="390" y="132" width="370" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="575" y="147" text-anchor="middle" font-size="10" fill="var(--svg-ink)">主循环继续</text>

  <!-- TIM4 bars -->
  <rect x="180" y="192" width="90" height="22" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <rect x="270" y="192" width="120" height="22" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="215" y="207" text-anchor="middle" font-size="10" fill="var(--svg-ink)">TIM4 运行</text>
  <text x="330" y="207" text-anchor="middle" font-size="10" fill="var(--svg-ink)">TIM4 恢复</text>

  <!-- EXTI0 bar -->
  <rect x="270" y="252" width="120" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="330" y="267" text-anchor="middle" font-size="10" fill="var(--svg-ink)">EXTI0 抢占并执行</text>

  <!-- Arrows and markers -->
  <line x1="180" y1="128" x2="180" y2="186" stroke="var(--svg-teal)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch3-arrow)"/>
  <text x="188" y="124" font-size="10" fill="var(--svg-teal)">TIM4 中断到达</text>
  <line x1="270" y1="186" x2="270" y2="246" stroke="var(--svg-amber)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch3-arrow)"/>
  <text x="278" y="244" font-size="10" fill="var(--svg-amber)">EXTI0 到达：抢占级更高，立即打断 TIM4</text>
  <line x1="390" y1="186" x2="390" y2="128" stroke="var(--svg-teal)" stroke-width="1.5" marker-end="url(#ch3-arrow)"/>
  <text x="402" y="124" font-size="10" fill="var(--svg-teal)">TIM4 返回：主循环恢复</text>
  <line x1="270" y1="246" x2="270" y2="214" stroke="var(--svg-amber)" stroke-width="1.5" marker-end="url(#ch3-arrow)"/>
  <text x="120" y="242" font-size="10" fill="var(--svg-muted)">EXTI0 用完即返回</text>

  <!-- Bottom notes -->
  <rect x="40" y="300" width="720" height="42" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="54" y="318" font-size="10" fill="var(--svg-ink)">同抢占级：若 EXTI0 与 TIM4 都是抢占 1，EXTI0 不能打断 TIM4；它只能等 TIM4 返回后，凭更高的子优先级先执行。</text>
  <text x="54" y="334" font-size="10" fill="var(--svg-muted)">若多个同抢占级中断同时挂起，按子优先级排序；仍相同则按中断号（向量表顺序）裁决。</text>
</svg>
```

### EXTI 与中断服务函数

EXTI 负责把 GPIO 的边沿变成中断。F1 需先开 `AFIO` 时钟，用 `AFIO->EXTICR[0]` 把 EXTI0 映射到 PA0；F4 则先开 `SYSCFG` 时钟，用 `SYSCFG->EXTICR[0]` 完成同样的事。然后选择触发边沿（`RTSR` 上升、`FTSR` 下降）、在 `IMR` 中解除屏蔽，并在 `PR` 中清除历史挂起位。ISR 里第一件事是清 `PR`，否则退出后可能立刻再次进入。EXTI 的挂起位是“写 1 清零”，不要用 `|=` 去清。

ISR 的工程规范可以浓缩为四句话：**短、清、不阻塞、可重入**。短，指只做采样、入队、置标志，把耗时计算留给主循环/任务；清，指处理完外设标志，避免中断风暴；不阻塞，指不调用 `delay`、`printf`、`malloc` 或等待总线；可重入，指共享变量用 `volatile` 或原子操作，不在 ISR 与主循环里同时做非原子的读—改—写。若需要临界区，可用 `PRIMASK` 关中断，但必须保存并恢复原状态，且临界区只包住几条指令：

```c
uint32_t primask = __get_PRIMASK();
__disable_irq();
g_shared++;
__set_PRIMASK(primask);
```

`__disable_irq()` 会屏蔽所有可配置中断（NMI/HardFault 除外），临界区过长会直接拉高最坏响应延迟；M3/M4 也可用 `BASEPRI` 只屏蔽低于某优先级的中断，给高优先级实时任务留出通道。RTOS 接管后应使用 `taskENTER_CRITICAL()`，而不是裸 `PRIMASK`。

## 通用定时器：把 72 MHz 切成 1 ms

F1 的 TIM2–TIM5 是 16 位通用定时器，TIM6/TIM7 是基本定时器，TIM1/TIM8 是带死区与刹车的高级定时器；F4 的 TIM2/TIM5 为 32 位，其余为 16 位。所有定时器共享同一套时基单元：`PSC` 对 `TIMxCLK` 预分频，`CNT` 计数，`ARR` 决定溢出周期：

$$
f_{\text{update}} = \frac{f_{\text{TIMxCLK}}}{(\text{PSC}+1)(\text{ARR}+1)}
$$

其中 `PSC` 与 `ARR` 都是 16 位寄存器（F4 的 TIM2/5 的 ARR 可到 32 位），写入值从 0 开始。`CNT` 向上计数到 `ARR` 后回到 0，产生更新事件（UEV）；若 `URS=1`，只有计数器溢出才产生更新中断，软件写 `EGR.UG` 不会触发中断。`ARPE=1` 使 `ARR` 具备预装载缓冲，改周期时在下次更新事件才生效，能避免 PWM 波形出现半周期毛刺。

以 F1 的 1 ms 时基为例，TIM4 挂在 APB1 上，`TIMxCLK = 72 MHz`。先取 `PSC=71`，把计数频率降到 1 MHz（每计数 1 µs）；再取 `ARR=999`，得到 1 ms 一次更新中断。反过来验证：`(PSC+1)(ARR+1) = 72000`。若需要 100 ms，可令 `PSC=7199`、`ARR=999`，或 `PSC=71`、`ARR=9999`（16 位范围内）；若需要 1 s，`PSC=7199`、`ARR=9999` 得 1 Hz。选择参数时优先让 `PSC` 小一些、`ARR` 大一些，以提高占空比/比较值分辨率；但 `ARR` 必须装得下目标周期，16 位定时器在 1 MHz 计数下最大只能到 65.535 ms，超出就要增大 `PSC` 或做软件分频。F4 的 APB1 定时器时钟是 84 MHz，要得到 1 ms，可取 `PSC=83`、`ARR=999`；F4 的 APB2 定时器时钟是 168 MHz，取 `PSC=167`、`ARR=999`。这里的 `TIMxCLK` 是第 2 章“APB 分频不为 1 时定时器时钟翻倍”规则的直接应用。完整手算与参数选择的推导见折叠块。

<details>
<summary>数学推导（可选看）：更新频率、1 ms 参数与 16 位量程怎么手算</summary>

#### 更新事件频率

计数器每 `(PSC+1)(ARR+1)` 个定时器时钟溢出一次，因此：

$$
f_{\text{update}} = \frac{f_{\text{TIMxCLK}}}{(\text{PSC}+1)(\text{ARR}+1)}
$$

#### F1 的 1 ms

`TIMxCLK = 72 MHz`，要求 1 kHz：

$$
(\text{PSC}+1)(\text{ARR}+1) = \frac{72\,000\,000}{1000} = 72\,000
$$

取 `PSC=71`、`ARR=999`：

$$
f_{\text{update}} = \frac{72\,000\,000}{(71+1)(999+1)} = 1000\ \text{Hz}
$$

#### 16 位量程与分辨率

`PSC=71` 时计数频率 1 MHz，16 位 `ARR` 最大 65535，单次最长周期为：

$$
T_{\max} = \frac{65536}{1\ \text{MHz}} = 65.536\ \text{ms}
$$

因此 1 MHz 计数下最长只能产生约 65.5 ms 的周期；100 ms 需 `PSC=7199`、`ARR=999`，或 `PSC=71`、`ARR=9999`（后者仍小于 65535，可行）；1 s 取 `PSC=7199`、`ARR=9999`。

#### F4 的 1 ms

APB1 定时器时钟 84 MHz：

$$
(\text{PSC}+1)(\text{ARR}+1) = 84\,000
$$

取 `PSC=83`、`ARR=999`；APB2 定时器 168 MHz 取 `PSC=167`、`ARR=999`。

选择原则：在 `ARR` 不溢出的前提下尽量让 `PSC` 小，以提高比较值分辨率（PWM 的占空比级数等于 `ARR+1`）；但 `ARR` 越大，更新中断频率越低、可调范围越窄，需要按控制周期权衡。

</details>

高级定时器 TIM1/TIM8 还有重复计数寄存器 `RCR`、互补输出与死区，普通 PWM 与舵机通常用 TIM3/TIM4 即可。配置时注意：先写 `PSC`、`ARR`，再 `EGR.UG` 把预装载值装入影子寄存器，清 `SR`，最后开 `DIER` 与 `CR1.CEN`；若先开中断再改周期，可能在初始化期间触发一次未预期的更新中断。

## PWM：呼吸灯与 50 Hz 舵机

### 占空比与频率

PWM（脉冲宽度调制）用定时器比较器在 `CNT` 与 `CCR` 相等时翻转输出。以向上计数、PWM 模式 1 为例：`CNT < CCR` 时输出有效电平（通常为高），`CNT >= CCR` 时输出无效电平。因此周期由 `ARR` 决定，高电平时间由 `CCR` 决定：

$$
D = \frac{\text{CCR}}{\text{ARR}+1}
$$

注意分母是 `ARR+1` 而非 `ARR`；当 `CCR=0` 时占空比为 0，当 `CCR=ARR+1` 时理论上为 100%，但 `CCR` 通常限制在 `0..ARR`，所以最大占空比为 `ARR/(ARR+1)`，近似 100%。在 F1 的 TIM3_CH1（PA6）上配置 1 kHz PWM：`PSC=71`、`ARR=999`，计数频率 1 MHz，`CCR` 在 `0..999` 变化，占空比分辨率约 0.1%。若改 `ARR=99`，频率变 10 kHz，但占空比只有 100 级；呼吸灯如果级数太少，低亮度段会看到台阶。这是“频率—分辨率”的经典取舍：需要高频又细腻的调光时，提高定时器时钟或使用更高位数的定时器/软件抖动。

舵机则是一个“固定频率、变化脉宽”的负载。常见航模舵机要求 50 Hz（周期 20 ms），控制脉宽 0.5–2.5 ms 对应 0°–180°，1.5 ms 对应中位。F1 的 TIM3 挂 APB1，`TIMxCLK=72 MHz`，`PSC=71` 后每计数 1 µs，`ARR=19999` 得 20 ms，`CCR=500..2500` 对应 0.5–2.5 ms；F4 的 APB1 定时器为 84 MHz，若同样要 1 µs 分辨率，取 `PSC=83`、`ARR=19999`。舵机对脉宽误差通常容忍 ±10–20 µs，1 µs 分辨率足够；但若把 20 ms 周期算成 19.5 ms 或把 0.5 ms 脉宽算成 0.45 ms，可能会出现端点不到位或抖动。用示波器测 PA6 的脉宽，比只看代码更可靠。脉宽与占空比的手算放在折叠块里。

<details>
<summary>数学推导（可选看）：PWM 频率、分辨率与舵机 20 ms 参数</summary>

#### 频率与占空比

PWM 周期由 `ARR` 决定，高电平由 `CCR` 决定：

$$
f_{\text{PWM}} = \frac{f_{\text{TIMxCLK}}}{(\text{PSC}+1)(\text{ARR}+1)}, \qquad
D = \frac{\text{CCR}}{\text{ARR}+1}
$$

1 kHz、`PSC=71`（1 MHz 计数）、`ARR=999`：

$$
f_{\text{PWM}} = \frac{72\,000\,000}{72 \times 1000} = 1000\ \text{Hz}, \qquad D = \frac{\text{CCR}}{1000}
$$

占空比级数为 `ARR+1 = 1000`，分辨率 0.1%；若 `ARR=99`，频率变 10 kHz，但只有 100 级。

#### 舵机 50 Hz

要求周期 20 ms，取 1 µs 分辨率：

$$
(\text{PSC}+1)(\text{ARR}+1) = 72\,000 \times 20\,000
$$

取 `PSC=71`、`ARR=19999`，则：

$$
T = \frac{(71+1)(19999+1)}{72\,000\,000} = 20\ \text{ms}
$$

`CCR=500` 对应 0.5 ms（0°），`CCR=1500` 对应 1.5 ms（90°），`CCR=2500` 对应 2.5 ms（180°）；`CCR=0` 或 `CCR>ARR` 会产生异常脉宽，代码里要限幅。F4 APB1 定时器 84 MHz 取 `PSC=83`、`ARR=19999` 同样得 1 µs 计数与 20 ms 周期。

#### 分辨率与频率的取舍

`ARR` 越大，占空比级数越多、频率越低；`ARR` 越小，频率越高、级数越少。调光需要“频率高于人眼闪烁阈值 + 级数足够细腻”；舵机需要“周期严格 20 ms + 脉宽分辨率 1 µs”。两类需求分别选参数，不要一套参数硬套。

</details>

```svg
<!-- caption: 图 3-2：50 Hz 舵机脉宽（0.5/1.5/2.5 ms）与 1 kHz PWM 占空比示意 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch3-pwm" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">舵机 50 Hz 脉宽与 1 kHz PWM 占空比：ARR 定周期，CCR 定高电平</text>

  <!-- Servo section -->
  <text x="34" y="56" font-size="11" font-weight="700" fill="var(--svg-ink)">舵机：TIM3_CH1（PA6），PSC=71，ARR=19999，周期 20 ms</text>
  <g font-family="var(--font-mono)" font-size="10">
    <text x="34" y="82" fill="var(--svg-muted)">0°</text>
    <text x="34" y="130" fill="var(--svg-muted)">90°</text>
    <text x="34" y="178" fill="var(--svg-muted)">180°</text>
  </g>
  <line x1="72" y1="92" x2="760" y2="92" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="72" y1="140" x2="760" y2="140" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="72" y1="188" x2="760" y2="188" stroke="var(--svg-border)" stroke-width="1"/>

  <!-- 0.5ms pulse: scale 20ms -> 660px, 0.5ms -> 16.5px; draw exaggerated for visibility -->
  <path d="M 72 92 L 90 92 L 90 74 L 110 74 L 110 92 L 400 92 L 400 74 L 420 74 L 420 92 L 760 92" fill="none" stroke="var(--svg-teal)" stroke-width="2"/>
  <text x="122" y="70" font-size="10" fill="var(--svg-teal)">0.5 ms</text>
  <text x="430" y="110" font-size="10" fill="var(--svg-muted)">20 ms 周期（示意图脉宽已放大，实际 0.5 ms ≈ 周期的 1/40）</text>

  <path d="M 72 140 L 90 140 L 90 122 L 160 122 L 160 140 L 400 140 L 400 122 L 470 122 L 470 140 L 760 140" fill="none" stroke="var(--svg-amber)" stroke-width="2"/>
  <text x="176" y="118" font-size="10" fill="var(--svg-amber)">1.5 ms（中位）</text>

  <path d="M 72 188 L 90 188 L 90 170 L 240 170 L 240 188 L 400 188 L 400 170 L 550 170 L 550 188 L 760 188" fill="none" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="256" y="166" font-size="10" fill="var(--svg-accent)">2.5 ms</text>

  <!-- Divider -->
  <line x1="34" y1="214" x2="766" y2="214" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="34" y="238" font-size="11" font-weight="700" fill="var(--svg-ink)">呼吸灯：TIM4_CH1（PB6），PSC=71，ARR=999，周期 1 ms</text>

  <!-- PWM duty bars -->
  <g font-family="var(--font-mono)" font-size="10">
    <text x="34" y="268" fill="var(--svg-muted)">CCR=250</text>
    <text x="34" y="306" fill="var(--svg-muted)">CCR=500</text>
    <text x="34" y="344" fill="var(--svg-muted)">CCR=750</text>
  </g>
  <line x1="112" y1="260" x2="760" y2="260" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="112" y1="298" x2="760" y2="298" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="112" y1="336" x2="760" y2="336" stroke="var(--svg-border)" stroke-width="1"/>
  <rect x="112" y="244" width="162" height="16" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="286" y="256" font-size="10" fill="var(--svg-teal)">25% 占空比</text>
  <rect x="112" y="282" width="324" height="16" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="448" y="294" font-size="10" fill="var(--svg-amber)">50%</text>
  <rect x="112" y="320" width="486" height="16" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="610" y="332" font-size="10" fill="var(--svg-accent)">75%</text>
  <text x="440" y="354" text-anchor="middle" font-size="10" fill="var(--svg-muted)">f = TIMxCLK / ((PSC+1)(ARR+1))；高电平时间 = CCR / TIMxCLK × (PSC+1)</text>
</svg>
```

### 呼吸灯与舵机扫描

呼吸灯的本质是让 `CCR` 按三角波或正弦规律缓慢变化。线性三角波实现简单、占空比变化均匀；若对人眼亮度做正弦补偿，可用查表或 `sin` 近似。关键是更新频率：`CCR` 每 10–20 ms 改一次，1 kHz 的载波频率远高于人眼闪烁阈值，看到的是平均亮度变化；若每 100 ms 才改一次，会看到跳变。直接在主循环里用 `delay_ms(20)` 更新的方式最简单，但会阻塞其他任务；RTOS 中应改成定时器中断或任务周期更新。

舵机扫描同样要控制更新节奏：每 20 ms 更新一次目标脉宽，让舵机内部 PID 跟随；若连续快速改脉宽（例如每 1 ms 改一次），舵机可能发出异响、电流增大。工程上把“控制周期”与“PWM 周期”分开：PWM 由定时器硬件持续输出 50 Hz，软件只需每 20–50 ms 更新 `CCR`。还要注意舵机供电：舵机启动/堵转电流可达数百毫安，不能直接从 MCU 的 3.3 V 取电；应与 MCU 共地，但电源分开，电机端加去耦电容。

## 输入捕获：测量频率与脉宽

输入捕获利用定时器通道检测引脚边沿，在边沿瞬间把 `CNT` 拷贝到 `CCR`。若在相邻两个上升沿捕获，捕获值之差就是一个周期内的计数个数：计数频率 1 MHz 时，差值 1000 对应 1 ms 周期，即 1 kHz；10 kHz 对应 100 个计数；50 kHz 只剩 20 个计数，量化误差约 ±5%。在 F1 的 TIM2_CH1（PA0）上，取 `PSC=71`，计数频率 1 MHz（1 µs/计数），`ARR=0xFFFF`。若输入 1 kHz 方波，相邻捕获值差为 1000；若输入 10 kHz，差值为 100；50 kHz 时差值仅 20，所以高频测量要么降低 `PSC`（如 `PSC=7`，计数频率 9 MHz，50 kHz 对应 180 个计数，误差约 ±0.56%），要么用输入捕获的预分频/滤波与多次测量平均。若被测频率低到周期超过 16 位计数范围（1 MHz 下约 65.5 ms，即低于 15.3 Hz），就必须统计更新溢出次数，或增大 `PSC` 以牺牲分辨率换量程。

捕获配置的要点：`CCMR1` 的 `CC1S=01` 把通道映射为输入，`IC1F` 选择数字滤波（抑制毛刺），`CC1P` 选择上升/下降沿；`CCER` 的 `CC1E` 使能捕获；`DIER` 的 `CC1IE` 开捕获中断。读取 `CCR1` 会自动清除 `CC1IF`，但 `UIF` 需要手动清。若既要测周期又要测高电平时间，可用“PWM 输入模式”：同一引脚的上升沿捕获到 IC1、下降沿捕获到 IC2，或使用两个通道分别捕获，得到周期与占空比。F1 的 TIM2 是 16 位，F4 的 TIM2/5 是 32 位，后者在低频测量时更从容。捕获精度、量程与高频误差的手算见折叠块。

<details>
<summary>数学推导（可选看）：捕获周期、频率与量化误差怎么算</summary>

#### 周期与频率

相邻两次同向边沿捕获的计数差为 $\Delta \text{CNT}$，计数频率为 $f_{\text{CNT}}$：

$$
T = \frac{\Delta \text{CNT}}{f_{\text{CNT}}}, \qquad f_{\text{signal}} = \frac{1}{T}
$$

F1 上 `PSC=71`，`f_CNT = 72 MHz / 72 = 1 MHz`，每个计数 1 µs。

- 1 kHz：$\Delta \text{CNT} = 1000$，$T = 1\ \text{ms}$；
- 10 kHz：$\Delta \text{CNT} = 100$，$T = 100\ \mu\text{s}$；
- 50 kHz：$\Delta \text{CNT} = 20$，量化误差约 $1/20 = 5\%$。

#### 降低 PSC 提高分辨率

取 `PSC=7`，计数频率为 $72\ \text{MHz}/8 = 9\ \text{MHz}$，每计数约 $0.111\ \mu\text{s}$。50 kHz 周期 20 µs 对应约 180 个计数，误差约 $1/180 \approx 0.56\%$。但 16 位计数器在 9 MHz 下最长只计：

$$
T_{\max} = \frac{65536}{9\ \text{MHz}} \approx 7.28\ \text{ms}
$$

对应最低不溢出频率约 $137\ \text{Hz}$。量程与分辨率成反比，这是输入捕获的核心取舍。

#### 低频与溢出

1 MHz 计数、16 位最长 65.5 ms，约 15.3 Hz 以下周期就会溢出。处理方式：在更新中断里累加 `g_overflow`，捕获时把“溢出次数 × 65536 + 捕获差”合并；或增大 `PSC`；或换 F4 的 32 位 TIM2/TIM5。

</details>

一个常被忽视的问题是输入电压域。PA0 是否能承受 5 V 信号，要以具体型号数据手册中的 `FT` 标记为准，不能想当然；不确定时用电阻分压或电平转换。信号源与板卡必须共地，否则捕获到的是漂移的干扰。若信号边沿缓慢或带毛刺，可在 `CCMR1` 中启用数字滤波（如 `IC1F=0011` 采样 8 次），代价是引入几个时钟周期的延迟。

## 完整代码与预期结果

以下三个程序都假设启动代码已通过 `SystemInit()` 把 F1 配到 72 MHz（第 1、2 章的做法）；若你的工程使用自定义时钟初始化，请先调用它。LED 接 PC13 低有效，按键接 PA0 低有效并启用内部上拉。

### 程序一：NVIC 分组 + EXTI + TIM4 1 ms 节拍

程序把 TIM4 设为 1 ms 中断，把 EXTI0 设为按键下降沿中断；分组为 2 位抢占 + 2 位子优先级，EXTI0 抢占级 1、TIM4 抢占级 2。EXTI0 用 20 ms 锁定窗口过滤抖动，主循环以节拍驱动 LED 闪烁，按键切换快慢模式。

```c
/* tim4_exti.c —— STM32F103C8（F1）：72 MHz、TIM4 1 ms、EXTI0 按键、NVIC 分组 */
#include <stdint.h>
#include "stm32f10x.h"

static volatile uint32_t g_ms;
static volatile uint32_t g_press;
static volatile uint8_t  g_mode;          /* 0=慢闪，1=快闪 */

static void nvic_init(void)
{
    SCB->AIRCR = 0x05FA0000u | (5u << 8);  /* 2 位抢占 + 2 位子优先级 */

    NVIC->IP[EXTI0_IRQn] = (1u << 6);      /* 抢占 1，子 0 → 0x40 */
    NVIC->IP[TIM4_IRQn]  = (2u << 6);      /* 抢占 2，子 0 → 0x80 */
    NVIC->ISER[0] = (1u << EXTI0_IRQn) | (1u << TIM4_IRQn);
}

static void exti0_init(void)
{
    RCC->APB2ENR |= (1u << 0) | (1u << 2);  /* AFIO + GPIOA */
    (void)RCC->APB2ENR;

    GPIOA->CRL = (GPIOA->CRL & ~0xFu) | 0x8u; /* PA0 上拉输入 */
    GPIOA->ODR |= 1u;

    AFIO->EXTICR[0] = 0u;                   /* EXTI0 ← PA0 */
    EXTI->FTSR |= (1u << 0);                /* 下降沿触发 */
    EXTI->IMR  |= (1u << 0);
    EXTI->PR    = (1u << 0);                /* 清历史挂起 */
}

static void tim4_init_1ms(void)
{
    RCC->APB1ENR |= (1u << 2);              /* TIM4 */
    (void)RCC->APB1ENR;

    TIM4->PSC = 71u;                        /* 72 MHz / 72 = 1 MHz */
    TIM4->ARR = 999u;                       /* 1 MHz / 1000 = 1 kHz */
    TIM4->CR1 |= TIM_CR1_URS;               /* 仅溢出产生更新中断 */
    TIM4->EGR  = TIM_EGR_UG;                /* 装入 PSC/ARR 影子寄存器 */
    TIM4->SR   = 0u;
    TIM4->DIER = TIM_DIER_UIE;
    TIM4->CR1 |= TIM_CR1_CEN;
}

void TIM4_IRQHandler(void)
{
    if (TIM4->SR & TIM_SR_UIF) {
        TIM4->SR &= ~TIM_SR_UIF;
        g_ms++;
    }
}

void EXTI0_IRQHandler(void)
{
    static uint32_t s_last = 0xFFFFFFFFu;
    if (EXTI->PR & (1u << 0)) {
        EXTI->PR = (1u << 0);               /* 写 1 清挂起 */
        uint32_t now = g_ms;
        if (s_last == 0xFFFFFFFFu || (uint32_t)(now - s_last) >= 20u) {
            s_last = now;
            g_press++;                      /* 一次按下事件 */
        }
    }
}

int main(void)
{
    RCC->APB2ENR |= (1u << 4);              /* GPIOC */
    (void)RCC->APB2ENR;
    GPIOC->CRH = (GPIOC->CRH & ~(0xFu << 20)) | (0x2u << 20);
    GPIOC->BSRR = (1u << 13);               /* 初始熄灭 */

    exti0_init();
    tim4_init_1ms();
    nvic_init();

    uint32_t next = 0u;
    uint8_t  led_on = 0u;

    for (;;) {
        uint32_t now = g_ms;

        if ((int32_t)(now - next) >= 0) {
            next = now + (g_mode ? 100u : 500u);
            led_on ^= 1u;
            if (led_on) {
                GPIOC->BSRR = (1u << (13 + 16)); /* 亮 */
            } else {
                GPIOC->BSRR = (1u << 13);        /* 灭 */
            }
        }
        /* 主循环只读 g_press 的“变化”，用简单边沿检测切换模式 */
        static uint32_t last_press;
        if (g_press != last_press) {
            last_press = g_press;
            g_mode ^= 1u;
        }
    }
}
```

预期结果：上电后 LED 约 1 Hz 闪烁；每按一次按键（低有效），`g_press` 加 1，LED 切换为约 5 Hz 的快闪；再按恢复。由于 EXTI0 抢占级高于 TIM4，若按键恰在 TIM4 ISR 执行期间到来，EXTI0 会立即抢占，`g_ms` 的更新被短暂推迟，但不会丢节拍。连续抖动只会在 20 ms 锁定窗口后算一次；用示波器看 PA0，按下稳定后 `g_press` 只变化一次。若你希望“按键消抖”更严格，可把窗口改为 30–50 ms，或把消抖移到主循环/任务中，ISR 只清标志并 `g_press++`。

### 程序二：1 kHz 呼吸灯 + 50 Hz 舵机扫描

TIM4_CH1（PB6）输出 1 kHz PWM 驱动 LED，TIM3_CH1（PA6）输出 50 Hz PWM 驱动舵机；SysTick 提供 20 ms 更新节拍。两路定时器共用 APB1 的 72 MHz 定时器时钟，`PSC=71` 后均为 1 µs 计数。

```c
/* pwm_servo.c —— STM32F103C8（F1）：TIM4 1 kHz 呼吸灯 + TIM3 50 Hz 舵机 */
#include <stdint.h>
#include "stm32f10x.h"

static volatile uint32_t g_ms;

void SysTick_Handler(void) { g_ms++; }

static void delay_ms(uint32_t ms)
{
    uint32_t start = g_ms;
    while ((uint32_t)(g_ms - start) < ms) { }
}

static void pwm_init(void)
{
    RCC->APB1ENR |= (1u << 1) | (1u << 2);  /* TIM3 + TIM4 */
    RCC->APB2ENR |= (1u << 0) | (1u << 2) | (1u << 3); /* AFIO + GPIOA + GPIOB */
    (void)RCC->APB2ENR;

    /* PA6 = TIM3_CH1，PB6 = TIM4_CH1：复用推挽 50 MHz（CNF=10, MODE=11） */
    GPIOA->CRL = (GPIOA->CRL & ~(0xFu << 24)) | (0xBu << 24);
    GPIOB->CRL = (GPIOB->CRL & ~(0xFu << 24)) | (0xBu << 24);

    /* TIM3：50 Hz，1 µs 计数，0.5–2.5 ms 脉宽 */
    TIM3->PSC = 71u;
    TIM3->ARR = 19999u;
    TIM3->CCMR1 = (6u << 4) | (1u << 3);    /* PWM1 + CCR 预装载 */
    TIM3->CCER  = 1u;                       /* CC1E，高有效 */
    TIM3->CCR1  = 1500u;                    /* 1.5 ms ≈ 90° */
    TIM3->CR1  |= TIM_CR1_ARPE;
    TIM3->EGR   = TIM_EGR_UG;
    TIM3->CR1  |= TIM_CR1_CEN;

    /* TIM4：1 kHz，1 µs 计数，CCR 决定占空比 */
    TIM4->PSC = 71u;
    TIM4->ARR = 999u;
    TIM4->CCMR1 = (6u << 4) | (1u << 3);
    TIM4->CCER  = 1u;
    TIM4->CCR1  = 0u;
    TIM4->CR1  |= TIM_CR1_ARPE;
    TIM4->EGR   = TIM_EGR_UG;
    TIM4->CR1  |= TIM_CR1_CEN;

    SysTick->LOAD = 72000u - 1u;
    SysTick->VAL  = 0u;
    SysTick->CTRL = 7u;
}

int main(void)
{
    pwm_init();

    for (;;) {
        /* 0→200 再 200→0：舵机 0.5→2.5→0.5 ms，LED 占空比 0→100%→0 */
        for (uint32_t s = 0; s <= 200u; s++) {
            uint32_t tri = (s <= 100u) ? (s * 10u) : ((200u - s) * 10u);
            TIM4->CCR1 = tri;               /* 0..1000 → 0..100% */
            TIM3->CCR1 = 500u + s * 10u;    /* 500..2500 µs */
            delay_ms(20u);
        }
        for (uint32_t s = 200u; s > 0u; s--) {
            uint32_t tri = (s <= 100u) ? (s * 10u) : ((200u - s) * 10u);
            TIM4->CCR1 = tri;
            TIM3->CCR1 = 500u + s * 10u;
            delay_ms(20u);
        }
    }
}
```

预期结果：PB6 上为 1 kHz 方波，占空比按三角波在 0–100% 间缓慢变化，LED 呈现约 8 s 周期的呼吸；PA6 上为 50 Hz 方波，脉宽从 0.5 ms 扫到 2.5 ms 再返回，周期 20 ms，对应常见舵机的 0°–180° 扫描。若用逻辑分析仪，应看到 TIM3 相邻上升沿间隔 20 ms，TIM4 相邻上升沿间隔 1 ms；若频率正好差 2 倍，检查是否把 APB1 分频算成了 36 MHz 而忽略了定时器倍频。

### 程序三：TIM2 输入捕获测频

PA0 输入 0–3.3 V 方波，TIM2_CH1 在上升沿捕获，PSC=71 得到 1 µs 分辨率，测量范围约 20 Hz–50 kHz（20 Hz 周期 50 ms 尚未溢出 16 位；低于约 15.3 Hz 会溢出，代码用 `g_overflow` 标记异常）。

```c
/* capture.c —— STM32F103C8（F1）：TIM2_CH1 输入捕获测频，PA0 输入 0–3.3 V 方波 */
#include <stdint.h>
#include "stm32f10x.h"

static volatile uint32_t g_period_us;
static volatile uint32_t g_freq_hz;
static volatile uint32_t g_overflow;
static uint32_t s_last_cap;
static uint8_t  s_have_cap;

void TIM2_IRQHandler(void)
{
    if (TIM2->SR & TIM_SR_CC1IF) {
        uint32_t cap = TIM2->CCR1;          /* 读 CCR1 清 CC1IF */
        if (!s_have_cap) {
            s_have_cap = 1u;
            s_last_cap = cap;
        } else {
            uint32_t delta = (cap - s_last_cap) & 0xFFFFu;
            if (delta != 0u) {
                g_period_us = delta;
                g_freq_hz = 1000000u / delta;
            }
            s_last_cap = cap;
        }
    }
    if (TIM2->SR & TIM_SR_UIF) {
        TIM2->SR &= ~TIM_SR_UIF;
        g_overflow++;
    }
}

static void capture_init(void)
{
    RCC->APB1ENR |= (1u << 0);              /* TIM2 */
    RCC->APB2ENR |= (1u << 2);              /* GPIOA */
    (void)RCC->APB2ENR;

    GPIOA->CRL = (GPIOA->CRL & ~0xFu) | 0x4u; /* PA0 浮空输入 */

    TIM2->PSC = 71u;                        /* 1 MHz，1 µs/计数 */
    TIM2->ARR = 0xFFFFu;
    TIM2->CCMR1 = 0x01u;                    /* CC1S=01：IC1 映射到 TI1 */
    TIM2->CCER  = 0x01u;                    /* CC1E=1，上升沿捕获 */
    TIM2->DIER  = (1u << 1) | (1u << 0);    /* CC1IE + UIE */
    TIM2->EGR   = TIM_EGR_UG;
    TIM2->SR    = 0u;

    SCB->AIRCR = 0x05FA0000u | (5u << 8);   /* 2 位抢占 + 2 位子优先级 */
    NVIC->IP[TIM2_IRQn] = (1u << 6);        /* 抢占 1，子 0 */
    NVIC->ISER[0] = (1u << TIM2_IRQn);
    TIM2->CR1 |= TIM_CR1_CEN;
}

int main(void)
{
    capture_init();
    for (;;) { }
}
```

预期结果：输入 1 kHz、10 kHz、50 kHz 方波时，调试器 Watch 窗口中 `g_period_us` 分别约为 1000、100、20，`g_freq_hz` 为 1000、10000、50000。1 kHz 时误差主要来自信号源与晶振精度，50 kHz 时量化误差约 ±5%；若需要更高精度，可将 `PSC` 改为 7 得到 9 MHz 计数（量程缩短到约 7.3 ms），或使用多次捕获求平均。`g_overflow` 在 20 Hz 以上应保持 0；若不为 0，说明输入频率过低或没有信号，需要增大 `PSC` 或改用溢出计数。PA0 只能接不超过其耐压范围的信号，5 V 信号请先分压或电平转换，并与板卡共地。

## 面试高频与速查

**Q：抢占优先级和子优先级有什么区别？`PRIGROUP` 怎么用？**
A：抢占级决定“能不能打断正在执行的 ISR”，子优先级只在同抢占级中断同时挂起时决定谁先执行，不能抢占。`PRIGROUP` 把 4 位优先级拆成抢占位和子优先级位；写 `SCB->AIRCR` 必须带 `0x05FA` 密钥。分组是全局配置，只在初始化时设一次。

**Q：中断响应全过程是怎样的？硬件压了哪些寄存器？**
A：挂起并仲裁 → 硬件把 R0–R3、R12、LR、PC、xPSR 共 8 个寄存器压入 MSP（32 字节，F4 有浮点上下文时再加 18 个字）→ 从向量表取 ISR 地址 → 执行 ISR → `BX LR` 触发异常返回、硬件弹栈。尾链让连续两个中断跳过弹栈再压栈；迟到达让更高优先级中断后来居上。

**Q：72 MHz 下中断延迟大概多少？怎么估最坏延迟？**
A：硬件进入约 12 个周期，72 MHz 下约 0.17 µs；加上 Flash 等待、取向量与 C 序言，典型 0.3–0.6 µs。最坏延迟还要加“当前指令完成时间 + 更高优先级 ISR 的执行时间 + 关中断临界区最长时长”，所以临界区要短、ISR 要短。

**Q：EXTI 中断怎么配？为什么清挂起不能写 `EXTI->PR |= bit`？**
A：开 AFIO/SYSCFG 时钟 → `EXTICR` 选端口 → `RTSR/FTSR` 选边沿 → `IMR` 解除屏蔽 → 清 `PR` → NVIC 使能。`PR` 是写 1 清零，`|=` 会先读回再写回，可能把刚置位的其他挂起位也清掉，正确写法是 `EXTI->PR = bit`。

**Q：中断服务函数有哪些规矩？什么时候用 `PRIMASK`、什么时候用 `BASEPRI`？**
A：短、清标志、不阻塞、可重入；ISR 里不 `delay`、不 `printf`、不 `malloc`、不等总线。`PRIMASK` 屏蔽所有可配置中断，适合几条指令的临界区；`BASEPRI` 只屏蔽低于某优先级的中断，适合“保护共享数据但不挡高优先级实时中断”。

**Q：定时器 1 ms 怎么算？为什么 `PSC` 和 `ARR` 都要加 1？**
A：更新频率 = `TIMxCLK / ((PSC+1)(ARR+1))`。F1 的 72 MHz 取 `PSC=71`、`ARR=999`；F4 的 APB1 定时器 84 MHz 取 `PSC=83`、`ARR=999`。寄存器值是“分频系数减 1”“计数次数减 1”，所以计算时必须 +1，漏掉就正好差一倍。

**Q：为什么 F1 的 TIM4 时钟是 72 MHz，而 APB1 只有 36 MHz？**
A：STM32 的定时器时钟源在 APB 预分频不为 1 时自动 ×2，保证定时器仍有较高分辨率。F1 的 APB1 `/2` 得 36 MHz，所以 TIM2–7 为 72 MHz；F4 的 APB1 `/4` 得 42 MHz，定时器为 84 MHz；APB2 `/2` 得 84 MHz，定时器为 168 MHz。算参数前先确认 `TIMxCLK`。

**Q：PWM 频率和占空比怎么算？`ARPE`、`OCxPE` 有什么用？**
A：频率 = `TIMxCLK / ((PSC+1)(ARR+1))`，占空比 = `CCR/(ARR+1)`。`ARPE` 让新的 `ARR` 在下次更新事件生效，`OCxPE` 让新的 `CCR` 在更新事件生效，避免改参数时出现半周期毛刺或比较点错位。初始化时先写 PSC/ARR，再 `EGR.UG`，再开 `CEN`。

**Q：输入捕获测频的原理与误差来源？高频和低频分别怎么处理？**
A：在边沿到来时把 `CNT` 锁存到 `CCR`，相邻同向边沿的差值就是周期计数；频率 = 计数频率 / 差值。误差主要来自 ±1 计数（量化）、中断延迟、信号抖动与时钟精度。高频降低 `PSC` 提高分辨率、多次平均；低频增大 `PSC` 或统计溢出，或换 32 位定时器。

**Q：舵机为什么是 50 Hz？0.5–2.5 ms 对应什么？**
A：常见航模舵机内部按 20 ms 周期采样控制脉宽，0.5 ms 对应 0°、1.5 ms 对应 90°、2.5 ms 对应 180°。STM32 用 1 µs 计数、`ARR=19999` 产生 20 ms，`CCR` 取 500–2500；更新节奏应 20–50 ms 一次，不要每 1 ms 改脉宽。

**一句话记住**

- 抢占级决定能否嵌套，子优先级只排队；写 `AIRCR` 带 `0x05FA`。
- ISR 四字诀：短、清、不阻塞、可重入；临界区只包最小几行。
- 定时器公式里 `PSC+1`、`ARR+1` 一个都不能少；先算 `TIMxCLK`。
- PWM：`ARR` 定周期，`CCR` 定高电平；改参数用预装载，更新事件生效。
- 捕获：高分辨率 ↔ 短量程；高频降 PSC，低频加溢出计数或换 32 位。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 中断完全不触发，`NVIC->ISER` 已置位 | 忘记使能外设时钟或 EXTI 的 AFIO/SYSCFG 时钟；或 `IMR` 未解除屏蔽；或优先级分组写错 | 顺序检查外设时钟、`AFIO->EXTICR`/`SYSCFG->EXTICR`、`RTSR/FTSR`、`IMR`、`NVIC->ISER`；确认写 `AIRCR` 时带了 `0x05FA` 密钥 |
| 按键一次触发很多次，或退出 ISR 后立刻又进 | ISR 没有清 `EXTI->PR`，或把 `PR` 当成普通寄存器做 `\|=`；或未做消抖 | 用写 1 清零 `EXTI->PR`；在 ISR 中做时间窗，或主循环消抖；不要用 `EXTI->PR \|= bit` |
| 高优先级中断迟迟得不到响应 | 低优先级 ISR 里关中断时间过长、调用 `printf`/`delay`，或在临界区里等待外设 | 缩短 ISR 与临界区；只做标志/入队；用 `BASEPRI` 替代全局关中断；把耗时工作移到主循环 |
| 同抢占级中断互相“抢”却无法嵌套 | 误以为子优先级可以抢占；或 `PRIGROUP` 配置与实际优先级字节不匹配 | 明确“抢占决定嵌套、子优先级决定排队”；按分组重新计算 `IPR` 值 |
| 定时器实际周期是预期的一半或两倍 | 把 `PCLK` 当成了 `TIMxCLK`；或 `PSC/ARR` 少加 1；或 F4 的 APB 预分频不同 | 先算 `TIMxCLK`；使用 `(PSC+1)(ARR+1)`；F1 72 MHz、F4 APB1 84 MHz/APB2 168 MHz 定时器时钟 |
| PWM 频率正确但占空比差一点，或改占空比时波形跳变 | 把占空比分母写成 `ARR` 而非 `ARR+1`；未开 `ARPE` 与 `CCR` 预装载 | 用 `CCR/(ARR+1)`；设置 `ARPE` 和 `OCxPE`；在更新事件后观察波形 |
| 舵机抖动、发出异响或电流过大 | 周期不是 50 Hz；脉宽超出 0.5–2.5 ms；更新过快；舵机电源与 MCU 共地不良或供电不足 | 用示波器确认 20 ms 周期与脉宽；每 20–50 ms 更新一次；舵机独立供电并共地，加去耦电容 |
| 输入捕获值偶尔跳变或为 0 | 信号边沿抖动、未共地、输入幅值不足；或首捕获未丢弃导致第一次周期错误；或低频溢出未处理 | 加数字滤波/施密特；丢弃首捕获；低频增大 `PSC` 或统计溢出；共地并确认 0–3.3 V 电平 |
| 高频测频误差大 | 计数分辨率不足（如 1 µs 计数测 50 kHz 只有 20 个计数）；或中断延迟造成捕获丢失 | 降低 `PSC` 提高分辨率，或多次测量平均；避免在更高优先级 ISR 中长时间关中断 |
| 中断里调用 `printf` 后串口乱码或死机 | `printf` 不可重入、可能阻塞且栈消耗大；与主循环共享 UART | ISR 只把数据放入环形缓冲，由主循环/任务发送；必要时用 `FromISR` API 或 DMA |
| PWM 完全无输出，或引脚恒高/恒低 | GPIO 没配复用推挽；`CCxE` 没使能；`CCR=0` 或大于 `ARR`；外设时钟没开 | 查 `CRL/CRH` 复用配置、`CCER`、`CCR/ARR` 与 `RCC` 时钟；示波器直接看 PA6 |
| 定时器不计数，`CNT` 一直为 0 | 外设时钟没开；`CR1.CEN` 没置位；先开中断后写参数导致异常；或调试器停住了定时器 | 查 `RCC->APB1ENR/APB2ENR`、`CR1.CEN`；初始化顺序改为“PSC/ARR → UG → 清 SR → DIER → CEN”；调试时确认 `DBGMCU` 冻结设置 |
| 改完优先级分组后嵌套关系全乱 | 运行中修改 `AIRCR.PRIGROUP`，已有 `IPR` 被重新解释 | 只在初始化时设一次分组；若必须改，改完重写全部 `IPR` 并重算 |
| 定时器中断进一次后再也不进 | ISR 里没清 `SR.UIF`（或清错位），或 NVIC 挂起位未清；或 ISR 里死等某个标志 | ISR 先清 `UIF`；必要时写 `NVIC->ICPR`；检查 ISR 内是否有 `while` 等待 |

### 排错命令与定位步骤

**步骤 1：先读寄存器，确认“时钟、使能、标志、优先级”四件事。** GDB 连接后直接看外设：

```text
(gdb) monitor reset halt
(gdb) p/x SCB->AIRCR              # 看 PRIGROUP（低 3 位）与密钥是否写入
(gdb) p/x NVIC->ISER[0]           # 对应中断是否使能
(gdb) p/x NVIC->IP[6]             # EXTI0_IRQn=6；TIM4_IRQn=30，看实际优先级字节
(gdb) p/x EXTI->IMR               # 中断屏蔽
(gdb) p/x EXTI->PR                # 是否仍有挂起未清
(gdb) p/x TIM4->CR1               # CEN 是否为 1
(gdb) p/x TIM4->SR                # UIF 是否为 1
(gdb) p/x TIM4->CNT               # 计数器是否在动（连续读两次比较）
```

连续两次 `p/x TIM4->CNT` 若不变，问题在时钟或 `CEN`，不在 ISR。OpenOCD 下等价命令：`mdw 0xE000E100 1`（ISER0）、`mdw 0xE000E400 8`（IPR）、`mdw 0x40000824 1`（TIM4 CNT）、`mdw 0x40010414 1`（EXTI PR）。

**步骤 2：用示波器/逻辑分析仪看波形，先确认硬件输出。** 测 PWM 时把探头接 PA6/PB6，触发方式选上升沿，量周期、脉宽与高电平幅值：

- 1 kHz 呼吸灯：相邻上升沿 1.000 ms；占空比随 `CCR` 变化；若周期 2 ms 或 0.5 ms，先查 `PSC/ARR` 与 `TIMxCLK`。
- 50 Hz 舵机：周期 20.00 ms，脉宽 0.5/1.5/2.5 ms；用光标测脉宽，别只凭肉眼。
- 按键：单次触发抓 PA0 下降沿，看 5–20 ms 抖动；再对照 `g_press` 变化次数。

没有示波器时，用第二路 GPIO 在中断里翻转 + 逻辑分析仪；连逻辑分析仪也没有，就在 GDB 里读 `g_ms`/`g_press` 与 `CNT` 做交叉验证。

**步骤 3：用断点与计数验证 ISR 是否按预期进入。**

```text
(gdb) b EXTI0_IRQHandler
(gdb) b TIM4_IRQHandler
(gdb) c
# 按一次键；命中断点后：
(gdb) p/x EXTI->PR            # 应为 0x1（若 ISR 尚未清）
(gdb) p g_press
(gdb) finish
# 连续按 10 次，统计 EXTI0 命中次数；若远大于 10，检查消抖窗口/清 PR
```

在 `TIM4_IRQHandler` 里数 1000 次命中，`g_ms` 应增加约 1000，可在约 1 s 内验证节拍。

**步骤 4：怀疑中断风暴/丢事件时，看“谁关了中断、多久”。** 在 `__disable_irq()` 前后翻转测试引脚，示波器测低电平宽度；或读 `PRIMASK/BASEPRI`；若高优先级中断延迟异常，优先排查主循环里的长临界区、ISR 里的 `printf`、以及 Flash 擦写等长耗时操作。

### 工程实践建议

- **先画中断优先级规划表再写代码**：列出中断源、触发频率、最坏执行时间、抢占级/子优先级、共享数据；分组只在初始化设一次，`AIRCR` 只写一处。
- **ISR 只做最小动作**：清标志、读/存数据、置位标志或入队；滤波、计算、打印、状态机放主循环；共享变量加 `volatile`，多字节交换用临界区或双缓冲。
- **PWM 参数按“计数频率 1 MHz”设计**：舵机/普通 PWM 都取 `PSC=71`（F1）或 `PSC=83`（F4），`CCR` 直接等于 µs 数，可读性最好；改周期用 `ARPE`，改占空比确保在更新事件生效，避免半周期毛刺。
- **输入捕获先保证信号质量**：共地、0–3.3 V 电平、必要时分压/施密特；开启数字滤波；丢弃第一次捕获；低频统计溢出；高频降 `PSC` 并多次平均。
- **舵机与电机独立供电**：与 MCU 共地但不共用 3.3 V；电源端加 100 µF 电解 + 100 nF 陶瓷去耦；PWM 输出串 100 Ω 左右保护，避免电机干扰灌入 MCU。
- **调试留痕**：为关键中断留“计数变量 / 测试引脚翻转”，用逻辑分析仪或示波器验证节拍与抖动；量产固件保留串口日志或 SWO 通道，方便现场排查。

## 实战小任务

**任务：给 1 ms 节拍 + 按键中断做一次“时序体检”，并验证消抖窗口与优先级。**

目标：在 15–30 分钟内，用 `tim4_exti.c` 验证 TIM4 的 1 ms 节拍、EXTI0 的 20 ms 消抖窗口，以及抢占优先级对嵌套的影响；所有结论都要有波形或计数证据。

步骤：

1. 编译烧录 `tim4_exti.c`，确认 LED 约 1 Hz 闪烁；按键接 PA0–GND，按一次变约 5 Hz 快闪，再按恢复。
2. 在 `TIM4_IRQHandler` 里加一行测试代码：把 PB0（或任意空闲引脚）配成推挽输出并每 1000 次中断翻转一次（即 1 Hz），或直接把 `g_ms` 送到 DAC/PWM 引脚。用示波器/逻辑分析仪测该引脚：周期应为 2 s（每 1 s 翻转），对应 1000 次 1 ms 节拍。
3. 用逻辑分析仪抓 PA0：记录一次按键的抖动脉冲宽度；对照 `g_press`，确认只加 1。把 `EXTI0_IRQHandler` 里的 `20u` 改成 `5u`，连续按键 20 次，记录是否出现同一次按下 `g_press` 加 2 以上；再改成 `30u` 重复，比较稳定性。
4. 把 `EXTI0` 的抢占级从 1 改成 2（与 TIM4 相同），重新烧录。在 `TIM4_IRQHandler` 中加一个约 100 µs 的忙等（或用循环计数），按下按键，观察 `EXTI0` 是否要等 TIM4 返回；再把抢占级改回 1，观察 `EXTI0` 立刻抢占。用测试引脚翻转或 `g_press` 响应时刻说明差异。
5. 把 `TIM4->ARR` 从 999 改为 1999（2 ms），确认 LED 闪烁周期相应变慢一倍，并用 `(PSC+1)(ARR+1)/TIMxCLK` 解释。

预期输出：测试引脚每 1 s 翻转；PA0 抖动约 5–20 ms；20 ms 窗口下每次按键 `g_press` 只加 1；5 ms 窗口下部分按键会多计；抢占同为 2 时 EXTI0 不能打断 TIM4，改回 1 后可打断；`ARR=1999` 后节拍变 2 ms。

验收标准：

- 能用公式与实测解释“为什么 1 ms 是 `PSC=71, ARR=999`”，并能预测 `ARR` 改变后的结果。
- 能说出 `EXTI->PR` 的清除方式与不清的后果；能解释 20 ms 窗口与 5 ms 窗口的差异。
- 能画出/口述抢占级 1 与 2 时 TIM4 与 EXTI0 的时序差异（可参考图 3-1）。
- 全程用示波器/逻辑分析仪或 GDB 计数验证，而不是“看代码觉得对”。

可选扩展：把 PA6（TIM3_CH1 的 50 Hz PWM）飞线到 PA0，用程序三的 TIM2 捕获验证周期 20000 µs、高电平 1500 µs；或把优先级改成 4 级抢占 + 0 子优先级，比较 ISR 行为。

## 本章小结

- NVIC 的 4 位优先级按 `PRIGROUP` 拆成抢占优先级与子优先级；抢占级决定能否打断，子优先级只在同抢占级挂起时排序；写 `AIRCR` 必须带 `0x05FA` 密钥，分组只在初始化设一次。
- 中断响应包含挂起仲裁、硬件压栈 8 个字、取向量、ISR 序言与异常返回；尾链与迟到达是硬件优化。72 MHz 下硬件进入约 0.17 µs，实际延迟还要算上 Flash 等待、ISR 与临界区。
- EXTI 由 AFIO/SYSCFG 映射、边沿选择、`IMR` 与 `PR` 组成；ISR 应短小、清标志、不阻塞，共享数据用 `volatile`/临界区保护，`PRIMASK` 只包最小代码段，长临界区用 `BASEPRI`。
- 定时器更新频率为 `TIMxCLK / ((PSC+1)(ARR+1))`；F1 72 MHz 下 1 ms 取 `PSC=71, ARR=999`，F4 APB1 84 MHz 下取 `PSC=83, ARR=999`；APB 分频不为 1 时定时器时钟翻倍。
- PWM 占空比为 `CCR/(ARR+1)`；1 kHz 呼吸灯取 `PSC=71, ARR=999`，50 Hz 舵机取 `PSC=71, ARR=19999`、`CCR=500..2500`；改参数用预装载，更新事件生效。
- 输入捕获用边沿时刻的 `CNT` 差求周期；分辨率由计数频率决定，量程受 16 位溢出限制；提高分辨率会缩短量程，需按被测频率权衡，必要时统计溢出或换 32 位定时器。
- 调试时先确认时钟源与 `TIMxCLK`，再用示波器/逻辑分析仪看波形，最后才查代码；大多数“定时器不对”都是时钟或参数公式问题。

## 动手练习与思考题

1. **优先级分组与嵌套判断**：`PRIGROUP=0b101`（2 位抢占 + 2 位子优先级）。IRQ A 的抢占级为 1、子优先级为 2；IRQ B 的抢占级为 1、子优先级为 0；IRQ C 的抢占级为 2、子优先级为 0。请判断：A 正在执行时 B 到达，B 能否抢占 A？C 正在执行时 A 到达呢？若 A 与 B 同时挂起，谁先执行？给出对应的 4 位优先级数值。

<details>
<summary>参考答案与解题思路</summary>

优先级字节高 4 位有效，`优先级值 = (抢占级 << 子优先级位数) | 子优先级`。2 位子优先级时：

- A：`(1 << 2) | 2 = 6 = 0b0110`；
- B：`(1 << 2) | 0 = 4 = 0b0100`；
- C：`(2 << 2) | 0 = 8 = 0b1000`。

A 正在执行时 B 到达：二者抢占级相同（都为 1），B 不能抢占 A，只能挂起等待 A 返回。若 A 与 B 同时挂起，B 的子优先级 0 高于 A 的 2，B 先执行。C 正在执行时 A 到达：A 的抢占级 1 高于 C 的抢占级 2（数值更小、优先级更高），A 可以抢占 C。注意子优先级不会影响“C 与 A”的抢占关系，真正起决定作用的是抢占级 1 < 2。

</details>

2. **定时器参数计算**：F1 的 TIM3 时钟为 72 MHz，想输出 10 kHz、占空比 30% 的 PWM，且希望占空比至少有 100 级调节。请给出一组 `PSC/ARR/CCR` 并验证频率与占空比；若改用 F4 的 APB1 定时器（84 MHz）并保持 10 kHz、100 级，又该取多少？若频率改为 1 kHz，`ARR=999`、`PSC=71` 时占空比等级是多少？

<details>
<summary>参考答案与解题思路</summary>

F1：为获得至少 100 级占空比，可取 `PSC=71`（1 MHz）、`ARR=99`，得到 10 kHz、恰好 100 级；例如 `PSC=71, ARR=99, CCR=30`：$f = 72\,000\,000 / (72 \times 100) = 10\,000\ \text{Hz}$，$D = 30/100 = 30\%$。若希望更多级，取 `PSC=11`（6 MHz）、`ARR=599`，同样 10 kHz，但占空比有 600 级，`CCR=180` 对应 30%。

F4 APB1 定时器时钟 84 MHz：取 `PSC=6`（12 MHz）、`ARR=1199`，得到 10 kHz 与 1200 级，`CCR=360` 得 30%；若只要 100 级，也可取 `PSC=83`（1 MHz）、`ARR=99`、`CCR=30`。

1 kHz、`PSC=71`、`ARR=999` 时，计数频率 1 MHz，占空比等级为 `ARR+1=1000` 级，分辨率 0.1%；`CCR=300` 对应 30%。

</details>

3. **输入捕获误差与量程**：用 F1 的 TIM2（PSC=71，1 µs 计数，16 位）测 50 kHz 方波，捕获差值为多少？相对误差最大约多少？若改为 `PSC=7`，差值与误差变为多少？此时可测量的最低频率（不溢出）约为多少？若既要测 10 Hz 又要保持高分辨率，应如何改进？

<details>
<summary>参考答案与解题思路</summary>

50 kHz 周期为 $20\ \mu\text{s}$，1 µs 计数下捕获差值约 20，量化误差 ±1 计数，相对误差约 $1/20 = 5\%$。改为 `PSC=7` 后，计数频率为 $72\ \text{MHz}/8 = 9\ \text{MHz}$，每个计数约 $1/9\ \mu\text{s} \approx 0.111\ \mu\text{s}$；50 kHz 周期约 20 µs，对应约 180 个计数，相对误差约 $1/180 \approx 0.56\%$。但 16 位计数器在 9 MHz 下最多计 $65536/9 \approx 7.28\ \text{ms}$，对应的最低不溢出频率约 $1/7.28\ \text{ms} \approx 137\ \text{Hz}$。

要同时覆盖 10 Hz（周期 100 ms）与高分辨率，可以：在低频时增大 `PSC` 或使用 32 位定时器（F4 的 TIM2/TIM5）；用溢出计数扩展 16 位量程（每次 UIF 累加 65536，捕获时把溢出计数并入差值，注意捕获与溢出同到的边界）；或采用“测周法 + 测频法”自适应切换/多次平均。工程上更常用 32 位定时器或输入捕获 + DMA/定时器从模式，避免在 ISR 中处理复杂边界。

</details>

4. **PWM 与舵机调参**：某 50 Hz 舵机项目用 F1 的 TIM3（`TIMxCLK=72 MHz`），代码写成 `PSC=71`、`ARR=19999`，但示波器测得周期为 10 ms。请指出最可能的原因，并给出两种修正方式。若要把 0° 脉宽改成 0.5 ms、中位 1.5 ms、180° 为 2.5 ms，`CCR` 应如何取值？若舵机供电直接取自 MCU 的 3.3 V，可能看到什么现象？

<details>
<summary>参考答案与解题思路</summary>

周期 10 ms 说明实际计数为 10 ms，即等效 `(PSC+1)(ARR+1)` 只有 720000。最可能的原因：`ARR` 实际被写成了 9999（或 `PSC` 被写成了 35），或把 APB1 的 `PCLK1=36 MHz` 当成了定时器时钟，算参数时按 36 MHz 又乘了 2 或没乘 2 导致反推错；也可能是 `CR1.CEN` 前先跑了一轮旧配置、或代码里另一处重新初始化。先读回 `TIM3->PSC`、`TIM3->ARR` 与 `RCC->CFGR` 确认。修正方式：保持 `PSC=71`、`ARR=19999` 并重新 `EGR.UG`；或若需要周期减半的 50 Hz 变体，用 `PSC=35`、`ARR=19999`。

`CCR` 直接取 µs 数值：`CCR=500` 对应 0.5 ms，`CCR=1500` 对应 1.5 ms，`CCR=2500` 对应 2.5 ms；注意不要超过 `ARR`，并在代码里限幅。若舵机直接从 3.3 V 取电，启动/堵转电流可达数百毫安，可能造成电源跌落、MCU 复位、舵机抖动或异响；应独立供电并与 MCU 共地，电源端加去耦电容。

</details>
