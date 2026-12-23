---
category: 编程开发实战
date: 2026-12-03
draft: false
series: embedded
series_order: 3
series_title: 嵌入式开发入门
tags: [嵌入式, 单片机]
title: 嵌入式 03 · 中断与定时器
---

## 本篇你要学会

- 理解 NVIC 的抢占优先级与子优先级，画出一条中断从触发到返回的完整路径。
- 说清中断服务函数里哪些事能做、哪些事碰不得，知道 `volatile` 在中断场景里的作用。
- 用预分频器和自动重装寄存器算出任意周期的定时，独立算出 1 ms 的配置参数。
- 用 PWM 做出呼吸灯，并理解舵机控制为什么就是"固定频率、改变脉宽"。
- 用输入捕获测量外部信号频率，并处理计数器溢出。

## 轮询很累，中断很省

上一章的按键扫描放在主循环里，每一圈都要记得去读一次引脚。程序一忙，按键就漏了；用 `for` 循环空转来延时，换个编译优化等级延时又变了。嵌入式系统里有大量"到点要做"和"出事先处理"的任务，CPU 没义务一直盯着它们。中断（Interrupt）的思路是反过来：外设有事主动来敲门，CPU 暂停当前工作去处理，处理完再回来接着干。

代价是必须把"现场"保存好。CPU 正在算一笔账，被叫走去处理别的，回来还得知道账算到哪儿了。Cortex-M 的硬件会自动把 R0 到 R3、R12、LR、PC 和状态寄存器压栈，返回时再弹出，这个过程需要的时间称为中断延迟（Interrupt Latency），在零等待周期下约 12 个时钟周期。也就是说，72 MHz 的 STM32F103 从外设置起标志到进入中断服务函数，最快大约 0.17 微秒，但 Flash 等待周期、更高优先级中断、当前指令都会让它变长。

## NVIC：中断的调度台

Cortex-M 内核自带嵌套向量中断控制器（Nested Vectored Interrupt Controller, NVIC）。它负责三件事：接收并挂起中断请求、比较优先级、决定先执行哪个。STM32F103 的中断数量随型号而异（C8T6 有 43 个可屏蔽中断），每个中断用 4 位表示优先级，于是有 16 级，数值越小优先级越高。

这 4 位还能在"抢占"和"子优先级"之间切分。抢占优先级（Preemption Priority）决定能不能打断正在执行的中断服务函数：高抢占优先级可以打断低抢占优先级，形成嵌套；子优先级（Subpriority）只在两个中断同时挂起时决定谁先执行，不能嵌套。CubeMX 生成的 HAL 工程默认用分组 4，也就是 4 位全给抢占、没有子优先级，实际操作中这样最省心。设置外部中断通常是这样两行：

```c
HAL_NVIC_SetPriority(TIM2_IRQn, 1, 0);   /* 抢占优先级 1，子优先级 0 */
HAL_NVIC_EnableIRQ(TIM2_IRQn);
```

抢占优先级不必设得很满，够分清紧急程度就行，通常串口收发比定时器节拍紧、故障保护又比串口紧。优先级分组的配置会作用于整个 NVIC，一个工程里只应设置一次。

## 中断服务函数：快进快出

启动文件里有一张向量表，每个中断入口先放一个 `weak` 同名的空函数，比如 `TIM2_IRQHandler`。你在代码里写同名函数，链接时就会覆盖弱符号，外设一触发就跳到这里。HAL 又包了一层：你在 `TIM2_IRQHandler` 里调用 `HAL_TIM_IRQHandler(&htim2)`，由它判断是哪一路事件，再回调 `HAL_TIM_PeriodElapsedCallback`。因此用 HAL 时，中断函数千万不能自己只写 `HAL_TIM_PeriodElapsedCallback` 而忘了 `TIM2_IRQHandler`，否则回调根本不会被调用。

中断服务函数（Interrupt Service Routine, ISR）的黄金法则是：**能不做就不做，做就快点做完**。可以做的有读状态寄存器、清中断标志、把数据搬进缓冲区、置一个标志、给 RTOS 的队列或信号量发消息。不要做的有：

- 调用 `HAL_Delay` 或任何阻塞等待：中断里等 100 ms，等于全系统停摆，而且同级中断永远进不来。
- 用 `printf` 打日志：串口发送 20 个字符在 115200 波特率下要 1.7 ms，中断预算直接爆掉。
- 做浮点运算和长循环：STM32F103 没有浮点单元，一次浮点乘除可能几百个周期。
- 访问主循环和中断共享的变量却不加 `volatile`：编译器把变量缓存在寄存器里，主循环看不到中断中的修改。
- 访问长于一个字的共享结构：Cortex-M3 对字节、半字、字对齐访问是原子的，但结构体不是，读写一半被中断很危险。

中断里必须清标志，否则一退出又立刻重入。标志位什么时候清、清哪一个，要看参考手册，清错位是最常见的"中断进一次就卡死"的原因。

## 通用定时器：一个会数数的计数器

定时器的核心就三个寄存器：计数器 CNT 每个时钟滴答加一；预分频器 PSC 把输入时钟先分频，系数为 `PSC + 1`；自动重装寄存器 ARR 决定数到多少后归零。CNT 从 0 数到 ARR 再回到 0，叫一次更新事件（Update Event），可以产生更新中断，也可以直接触发 DMA。用公式说：

$$f_{\text{CNT}} = \frac{f_{\text{TIM}}}{\text{PSC} + 1}, \qquad T_{\text{upd}} = \frac{(\text{PSC} + 1)(\text{ARR} + 1)}{f_{\text{TIM}}}$$

STM32F103 的 TIM2、TIM3、TIM4 都是 16 位通用定时器，挂在 APB1 上。APB1 分频系数不为 1 时，定时器时钟会翻倍，所以 36 MHz 的 PCLK1 给到 TIM2 的计时时钟是 72 MHz。**例题**：要每 1 ms 产生一次更新中断，如何取 PSC 和 ARR？设 PSC 等于 71，则计数频率是 72 MHz 除以 72，得 1 MHz，每个计数 1 µs；要 1 ms 就数 1000 个，ARR 取 999，因为从 0 数到 999 才是 1000 个计数。也可以取 PSC 等于 7199，把计数频率降到 10 kHz，再让 ARR 等于 9。两种方案都合法，前者分辨率高、周期短，适合做系统节拍。

```c
#include "stm32f103xb.h"

static volatile uint32_t g_ms = 0;      /* 毫秒计数，主循环随时可读 */

void TIM2_IRQHandler(void)
{
    if (TIM2->SR & TIM_SR_UIF) {        /* 确认是更新事件 */
        TIM2->SR = ~TIM_SR_UIF;         /* 写 0 清除标志 */
        g_ms++;
    }
}

int main(void)
{
    RCC->APB1ENR |= RCC_APB1ENR_TIM2EN; /* TIM2 挂在 APB1 */
    TIM2->PSC = 71;                     /* 72 MHz / 72 = 1 MHz，计数周期 1us */
    TIM2->ARR = 999;                    /* 1000 个计数 = 1 ms */
    TIM2->EGR = TIM_EGR_UG;             /* 立即装载 PSC/ARR 并产生一次更新 */
    TIM2->SR = 0;                       /* 清掉 UG 顺带置起的标志 */
    TIM2->DIER |= TIM_DIER_UIE;         /* 允许更新中断 */
    NVIC_SetPriority(TIM2_IRQn, 1);
    NVIC_EnableIRQ(TIM2_IRQn);
    TIM2->CR1 |= TIM_CR1_CEN;           /* 启动计数 */

    for (;;) {
        __asm__("wfi");                 /* 没事就睡，等中断把我叫醒 */
    }
}
```

`g_ms` 从此就是一个 1 ms 精度的时基，想延时 500 ms 不必再空转，只要比较两次读数。HAL 的做法是用 `HAL_TIM_Base_Init` 填 `Prescaler=71`、`Period=999`，再调用 `HAL_TIM_Base_Start_IT`，在 `HAL_TIM_PeriodElapsedCallback` 里加一。记得 `TIM2_IRQHandler` 里调用 `HAL_TIM_IRQHandler`，并且不要在中断里打印。

`__asm__("wfi")` 是等待中断指令，让 CPU 在空闲时进入睡眠，这也是第 6 章低功耗的起点。它和"主循环不停查按键"相比，既省电又不浪费 CPU。

## PWM：用占空比调光

同样的定时器，把输出比较通道打开，就能在引脚上产生脉冲宽度调制（Pulse Width Modulation, PWM）信号。CNT 每个周期和比较寄存器 CCR 比较：小于 CCR 时输出有效电平，否则输出无效电平。在递增计数、PWM 模式 1 下，占空比就是

$$D = \frac{\text{CCR}}{\text{ARR} + 1}$$

频率由 PSC 和 ARR 决定，占空比由 CCR 决定，两者互不干扰。要输出到引脚，还得把引脚配成复用推挽，例如 TIM3_CH1 对应 PA6。下面的例子把频率设成 1 kHz，占空比在 0 到 1000 之间来回走，产生呼吸效果：

```c
/* 假设 htim3 已按 PSC=71、ARR=999 初始化，PA6 为 TIM3_CH1 复用推挽 */
HAL_TIM_PWM_Start(&htim3, TIM_CHANNEL_1);

int duty = 0, step = 1;
for (;;) {
    __HAL_TIM_SET_COMPARE(&htim3, TIM_CHANNEL_1, duty);   /* 内部写 CCR1 */
    HAL_Delay(2);
    duty += step;
    if (duty >= 1000 || duty <= 0) { step = -step; }      /* 到顶或到底就折返 */
}
```

为什么选 1 kHz？人眼的视觉暂留决定了高于约 100 Hz 的闪烁就看不出来，1 kHz 留足余量，同时开关损耗、电磁干扰也不夸张。要真正"呼吸"得柔和，占空比的变化步长和延时配合很重要：步长 1、延时 2 ms，从灭到亮约 2 秒，再 2 秒，这条三角波就够了；自己调这两个参数会有直观感受。如果接的是低电平点亮的 LED，占空比和亮度正好反相，把代码注释里的极性说明想清楚就行。

## 舵机：20 ms 的节奏，0.5 ms 的角度

舵机（Servo）内部有电机、减速齿轮和电位器反馈，控制信号只有一根线：固定 50 Hz 的周期，脉冲宽度落在 0.5 ms 到 2.5 ms 之间，对应 0° 到 180°。常见 SG90 就是这类，但廉价舵机对脉宽范围、供电电压都很敏感，买来先查手册。

分子还是那个公式：让定时器每 1 µs 计一个数，即 PSC 等于 71，ARR 取 19999，得到 20 ms 周期。于是

$$\text{CCR} = 500 + \frac{2000}{180} \times \theta$$

0° 对应 CCR 等于 500，180° 对应 2500。把角度换成比较值：

```c
/* htim3: PSC=71, ARR=19999，计数单位 1us；信号线接 PA6 (TIM3_CH1) */
void servo_set_angle(int angle)
{
    if (angle < 0)   angle = 0;
    if (angle > 180) angle = 180;
    uint32_t ccr = 500 + (2000UL * (uint32_t)angle) / 180;
    __HAL_TIM_SET_COMPARE(&htim3, TIM_CHANNEL_1, ccr);
}
```

舵机的电流冲击很大，堵转时瞬态电流可达数百毫安甚至 1 A 以上，**不要从 STM32 的 3.3 V 引脚取电**。舵机电源单独给 5 V，和单片机共地，控制信号直接接 GPIO，必要时串一个几百欧的限流电阻。供电不足时表现是舵机抖动、复位、单片机死机，先查电源再怀疑代码。

## 输入捕获：把 CNT 读进 CCR

输入捕获（Input Capture）是定时器的反方向使用：不用 CCR 比较输出，而是外部信号的边沿到来时，把当前的 CNT 值锁存到 CCR。捕获两次上升沿，两次的差值就是一个周期对应的计数，于是

$$f_{\text{in}} = \frac{f_{\text{CNT}}}{\Delta N}$$

72 MHz 下把 PSC 设成 71，计数单位 1 µs，一个 1 kHz 方波的周期是 1000 个计数，正好能测。配置时有几个关键项：输入通道的映射（TIM2_CH1 对应 PA0）、边沿极性选上升沿、输入滤波器周期（ICF，滤掉毛刺）、输入预分频（每个边沿计数）。用 HAL 时流程是 `HAL_TIM_IC_Start_IT` 启动捕获中断，在 `HAL_TIM_IC_CaptureCallback` 里读数：

```c
static volatile uint32_t g_freq = 0;
static uint32_t last_cap = 0;

void HAL_TIM_IC_CaptureCallback(TIM_HandleTypeDef *htim)
{
    if (htim->Instance != TIM2 || htim->Channel != HAL_TIM_ACTIVE_CHANNEL_1)
        return;
    uint32_t now = HAL_TIM_ReadCapturedValue(htim, TIM_CHANNEL_1);
    uint32_t delta = (uint16_t)(now - last_cap);   /* 16 位计数，一次回绕仍正确 */
    last_cap = now;
    if (delta != 0) {
        g_freq = 1000000UL / delta;                /* 计数单位 1us */
    }
}
```

这里有两点值得留意。第一，CNT 是 16 位的，1 µs 一格最多只能数到 65.535 ms，对应最低约 15 Hz；测更慢的信号要么加大 PSC，要么额外统计溢出次数。第二，`(uint16_t)(now - last)` 利用了无符号减法，即使计数器刚刚回绕，差值仍然正确，但连续两次捕获间隔超过一个完整回绕就不行了。要测占空比，可以把通道配成 PWM 输入模式，或者同时捕获上升沿和下降沿，相减得到高电平时间。

## 常见的坑

- **中断函数名写错或漏写**：比如写成 `TIM2_IRQHandler` 之外的名字，程序能编译能下载，但中断永远不进，现象是"定时器像没启动"。
- **忘记清标志或清错位**：中断进一次就再也出不来，主循环像卡死。对照参考手册确认哪个位是写 0 清除。
- **在中断里调用 `HAL_Delay`、`printf` 或 HAL 的阻塞发送**：系统变慢甚至卡死；把这些工作挪到主循环，中断里只置标志。
- **共享变量没加 `volatile`**：优化开高后主循环看不到中断的更新。加了 `volatile` 不等于原子，多字节结构仍要保护。
- **舵机抖动或单片机复位**：九成是电源不够或没共地，不是 PWM 参数错。先量舵机供电电压。
- **输入捕获测到频率跳变**：输入滤波器太短、边沿选错，或信号频率低于捕获能测的下限而没处理溢出；也记得 `HAL_TIM_IC_Start_IT` 背后要有对应的中断入口。

## 小结

- 中断让外设主动通知 CPU，NVIC 用抢占优先级决定嵌套、用子优先级决定同时挂起时的顺序。
- 中断服务函数要快进快出：只清标志、搬数据、置标志，阻塞函数和长耗时操作一律外移。
- 定时器的周期由 PSC 和 ARR 决定，1 ms 在 72 MHz 下取 PSC=71、ARR=999，计数单位 1 µs。
- PWM 用 CCR 改变占空比；舵机就是 50 Hz 固定周期加 0.5~2.5 ms 脉宽。
- 输入捕获用两次边沿的 CNT 差值测周期，注意 16 位回绕和溢出。

## 动手练习

1. 用 TIM3 产生 1 kHz PWM 驱动 LED，占空比从 0 线性升到 100% 再降回 0，并估算从全灭到全亮所需时间。提示：改变调用 `__HAL_TIM_SET_COMPARE` 的间隔或步长。
2. 按例题算出的参数把 TIM2 配成 1 ms 中断，在中断里翻转一个 GPIO，用示波器或逻辑分析仪测实际周期，再故意把 ARR 改成 998 观察偏差。提示：测量点选在 ISR 里第一次翻转的那行，频率由示波器直接读出。
3. 用输入捕获测 1 kHz 方波，再测一个更慢的信号（例如 5 Hz），观察读数异常并说明原因。提示：注意 16 位计数器 1 µs 一格的量程。

---

下一章我们让单片机开口说话：先讲 UART 的帧格式和 `printf` 重定向，再拆开 I2C 与 SPI 的时序，最后把三种总线放到一张表里比较，帮你决定下一个传感器该接哪个口。
