---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 7
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 07 · FreeRTOS 任务调度与同步机制
summary: 从裸机大循环的阻塞痛点讲到 FreeRTOS 调度：任务状态、队列/信号量/互斥量/事件组怎么选，优先级翻转与栈溢出怎么复现和定位，附可运行多任务示例、排错手段与面试速查。
---

## 本章目标与前置知识

裸机程序通常是“一个大循环 + 几个中断”：主循环轮询按键、刷屏、算滤波，中断里采数据。任务一多，问题就来了：刷屏会拖慢采样，等 I2C 会错过按键，偶发卡死更无从定位。RTOS 把“谁先跑、等什么、共享资源怎么保护”交给内核：每个任务有自己的栈与优先级，阻塞时让出 CPU，事件到来再唤醒；代价是 RAM、栈与一份必须想清楚的优先级设计。本章以 FreeRTOS 为例，把调度、同步与中断安全讲透。

阅读并完成本章练习后，你应当能够：

- 能判断一个项目该不该上 RTOS，并把“大循环 + 标志位”拆成任务、队列与优先级。
- 能说清运行/就绪/阻塞/挂起四态、抢占与时间片，写出不漂移的周期任务（`vTaskDelayUntil`）。
- 能按场景选队列、二值/计数信号量、互斥量、递归互斥量、事件组、任务通知，并写出关键 API。
- 能写 ISR 安全的 `FromISR` 代码，解释 `pxHigherPriorityTaskWoken`、`portYIELD_FROM_ISR` 与中断优先级上限。
- 能用互斥量/二值信号量对比复现优先级翻转，用高水位、溢出钩子、堆余量与 `configASSERT` 定位栈/堆/中断优先级问题。
- 面试被问调度策略、优先级翻转、互斥量 vs 信号量、栈溢出、`heap_1..5` 与中断安全时，能结合数字和代码回答。

**前置知识**：第 2 章的 SysTick 与 GPIO；第 3 章的 NVIC 优先级分组与中断响应；第 5 章的 UART；第 6 章的 I2C/SPI；C 语言的函数指针、结构体与 `volatile`；了解任务、阻塞与上下文切换的概念。示例以 STM32F103C8（F1，72 MHz，20 KB RAM，64 KB Flash）与 FreeRTOS V10.x（ARM_CM3 移植）为主；F4 用 ARM_CM4F（168 MHz、128 KB RAM），优先级位同样为 4 位。

## 程序员视角：这章用在哪

RTOS 不是“更高级的裸机”，而是把“谁先跑、等什么、共享资源怎么保护”从程序员脑子里的隐式约定，变成内核里可检查的规则。真实产品里它几乎无处不在：物联网网关（串口/LoRa/4G 多路并发）、智能手表与穿戴、打印机、空调/洗衣机面板、无人机飞控的辅助任务、工业 HMI、传感器集线器。ESP32 的 ESP-IDF、nRF52 的 nRF Connect SDK、树莓派 Pico 的 FreeRTOS 示例、STM32 的 CubeMX 工程，默认就是“任务 + 队列 + 信号量”的世界。

工作中最先撞上的不是“怎么写任务”，而是“为什么任务不跑/跑飞/日志乱”：`xTaskCreate` 忘了查返回值、栈按字节传导致堆耗尽、ISR 里调了非 `FromISR` API 或优先级配成 0–4、多个任务同时 `printf`、周期任务用 `vTaskDelay` 越跑越慢、优先级翻转把高优先级任务饿死。排查工具是 FreeRTOS 自带的高水位、堆统计、`configASSERT`、`vTaskList`，以及 SEGGER SystemView、Percepio Tracealyzer 这类 trace 工具；硬件侧用 GPIO 翻转 + 示波器、DWT 周期计数器、OpenOCD/GDB 看 HardFault。

开源对照可以看 FreeRTOS-Kernel 的 `tasks.c`/`queue.c`/`heap_4.c`、CMSIS-RTOS2 包装层、ESP-IDF 与 Zephyr 的任务模型、RT-Thread 的组件生态。面试里“RTOS 和裸机怎么选”“任务状态与调度”“优先级翻转”“二值信号量为什么不能当锁”“ISR 里怎么用 API”“栈怎么算”几乎必问。第一次读可先跳过 tickless idle 移植层、队列集/流缓冲、MPU 内存保护与事件组 ISR 的定时器守护细节，先把任务、队列、互斥量、通知四样跑起来并读懂优先级翻转。

- **真实场景**：物联网网关、穿戴设备、家电面板、打印机、工业 HMI、传感器集线器、飞控辅助任务。
- **常用栈**：STM32F1/F4 + FreeRTOS V10.x、ESP-IDF、nRF Connect SDK、Zephyr、SystemView/Tracealyzer、OpenOCD/GDB、DWT。
- **开源对照**：FreeRTOS-Kernel、CMSIS-RTOS2、ESP-IDF、Zephyr、RT-Thread。
- **面试关联**：裸机 vs RTOS、四态与调度、优先级翻转与继承、信号量 vs 互斥量、`FromISR`、栈与 heap。
- **可以先跳过**：tickless idle 移植、队列集/流缓冲、MPU 内存保护、事件组 ISR 的定时器任务细节；先把任务、队列、互斥量与通知跑通。

## 裸机大循环、RTOS 与实时性

裸机大循环的经典结构是“初始化 → `while (1) { 采样; 处理; 显示; 通信; }`”，中断只负责把数据放进缓冲、置标志。任务少、周期整齐时它很高效：没有内核开销、行为完全可预测。但它有**时间耦合**与**阻塞传染**两个弱点：主循环里一次 30 ms 的 OLED 整屏刷新会把采样周期拉到 30 ms 以上；传感器初始化忙等 100 ms，按键、串口收发全部停摆。靠状态机与非阻塞写法能缓解，但代码会变成一堆标志位与 `if` 嵌套。

RTOS 把每个功能拆成独立任务，各有栈与优先级：任务调用 `vTaskDelay`、`xQueueReceive`、`xSemaphoreTake` 等 API 时会**主动阻塞**，调度器立刻切到其他就绪任务；高优先级任务一旦就绪就抢占；共享数据用队列传递、共享外设用互斥量保护，耦合被显式化。

实时性分两类：**硬实时**错过截止时间就是系统失效（电机电流环、安全联锁）；**软实时**只是体验变差（刷屏、日志）。RTOS 提供“确定性的调度规则”，不自动保证实时：高优先级任务若阻塞在 I2C 上、中断关得太久、低优先级持锁不放，仍会错过截止时间；还要靠 WCET、合理的优先级与“高优先级任务短、少阻塞”的设计。

| 维度 | 裸机大循环 | FreeRTOS |
| --- | --- | --- |
| 响应确定性 | 取决于主循环最坏路径，易受阻塞函数影响 | 按优先级抢占，阻塞即让出 CPU |
| 代码组织 | 状态机 + 标志位，任务多时耦合重 | 任务、队列、信号量，边界清晰 |
| RAM 开销 | 仅全局变量与主栈 | 每任务栈 + TCB + 内核堆，F1 上约 6–10 KB |
| 时间开销 | 无 tick、无切换 | 1 ms tick 约 0.1–0.2% CPU，切换约 1–2 µs |
| 适用场景 | 单一功能、强时序、极低 RAM | 多事件、多周期、有阻塞等待的复合系统 |

F1 的 20 KB RAM 上，FreeRTOS 内核只占几 KB，跑 4–6 个任务现实可行；但任务栈按“字”计，256 字就是 1 KB，开任务前先做预算。小项目硬上 RTOS 反而增加复杂度；要同时处理传感器、屏、通信、按键与低功耗时，RTOS 能把时序问题变成可分析的优先级问题。

## 任务状态、优先级与抢占调度

### 四态与迁移

FreeRTOS 的任务有四种基本状态：

- **运行（Running）**：正在占用 CPU，单核上同一时刻只有一个。
- **就绪（Ready）**：条件已满足、只等 CPU；被更高优先级抢占或时间片用完时回到就绪。
- **阻塞（Blocked）**：在等事件或超时，如 `vTaskDelay`、等队列/信号量/通知；不占 CPU，可带超时，超时回就绪。
- **挂起（Suspended）**：被 `vTaskSuspend` 显式挂起，不参与调度，**没有超时**，只能由 `vTaskResume` 或 `xTaskResumeFromISR` 恢复为就绪。

任务被 `vTaskDelete` 后进入删除态：TCB 与栈不会立刻释放，要等空闲任务（Idle Task）回收，因此删除后不能再用该句柄，且要保证空闲任务有机会运行。`xTaskCreate` 的栈深度在 Cortex-M 上以**字（4 字节）**为单位，传 256 就是 1 KB；优先级数值越大越高，`0` 是空闲任务优先级（`tskIDLE_PRIORITY`），必须小于 `configMAX_PRIORITIES`；`vTaskStartScheduler()` 启动后不再返回，`main` 的后续代码不会执行。

```svg
<!-- caption: 图 7-1：FreeRTOS 任务四态与迁移条件，以及抢占、阻塞让出与时间片轮转的调度时序 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch7-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">任务状态与抢占：阻塞让出 CPU，就绪即抢占，同优先级靠时间片轮转</text>

  <!-- 状态图 -->
  <rect x="24" y="38" width="350" height="262" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="58" font-size="11" font-weight="700" fill="var(--svg-ink)">任务状态（FreeRTOS 四态）</text>

  <rect x="116" y="70" width="140" height="38" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="186" y="87" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">运行 Running</text>
  <text x="186" y="101" text-anchor="middle" font-size="10" fill="var(--svg-muted)">占用 CPU</text>

  <rect x="40" y="150" width="114" height="38" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="97" y="167" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">就绪 Ready</text>
  <text x="97" y="181" text-anchor="middle" font-size="10" fill="var(--svg-muted)">等 CPU</text>

  <rect x="240" y="150" width="114" height="38" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="297" y="167" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">阻塞 Blocked</text>
  <text x="297" y="181" text-anchor="middle" font-size="10" fill="var(--svg-muted)">等事件/超时</text>

  <rect x="106" y="230" width="160" height="46" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="186" y="248" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">挂起 Suspended</text>
  <text x="186" y="264" text-anchor="middle" font-size="10" fill="var(--svg-muted)">vTaskSuspend / vTaskResume</text>

  <g stroke="var(--svg-accent)" stroke-width="1.5" fill="none">
    <path d="M 120 150 L 146 110" marker-end="url(#ch7-arrow)"/>
    <path d="M 160 110 L 134 150" marker-end="url(#ch7-arrow)"/>
    <path d="M 250 106 L 290 150" marker-end="url(#ch7-arrow)"/>
    <path d="M 238 170 L 158 170" marker-end="url(#ch7-arrow)"/>
  </g>
  <text x="104" y="132" text-anchor="end" font-size="10" fill="var(--svg-ink)">调度</text>
  <text x="166" y="132" font-size="10" fill="var(--svg-ink)">抢占/时间片</text>
  <text x="302" y="128" font-size="10" fill="var(--svg-ink)">阻塞</text>
  <text x="198" y="162" text-anchor="middle" font-size="10" fill="var(--svg-ink)">事件/超时</text>
  <text x="40" y="294" font-size="10" fill="var(--svg-muted)">挂起无超时，只能显式恢复；阻塞可带超时，超时回就绪</text>

  <!-- 抢占时序 -->
  <rect x="390" y="38" width="386" height="262" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="406" y="58" font-size="11" font-weight="700" fill="var(--svg-ink)">抢占式调度时序（H &gt; M &gt; L，单位 ms）</text>

  <text x="432" y="106" text-anchor="end" font-size="10" fill="var(--svg-muted)">H (3)</text>
  <text x="432" y="154" text-anchor="end" font-size="10" fill="var(--svg-muted)">M (2)</text>
  <text x="432" y="202" text-anchor="end" font-size="10" fill="var(--svg-muted)">L (1)</text>

  <rect x="482" y="92" width="63" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="513" y="107" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H</text>
  <rect x="587" y="140" width="84" height="22" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="629" y="155" text-anchor="middle" font-size="10" fill="var(--svg-ink)">M</text>
  <rect x="440" y="188" width="42" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="461" y="203" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L</text>
  <rect x="545" y="188" width="42" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="566" y="203" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L</text>
  <rect x="671" y="188" width="84" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="713" y="203" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L</text>

  <g stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3">
    <line x1="482" y1="84" x2="482" y2="224"/>
    <line x1="545" y1="84" x2="545" y2="224"/>
    <line x1="587" y1="84" x2="587" y2="224"/>
    <line x1="671" y1="84" x2="671" y2="224"/>
  </g>
  <g font-size="10" text-anchor="middle">
    <circle cx="482" cy="76" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="482" y="80" fill="var(--svg-ink)">1</text>
    <circle cx="545" cy="76" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="545" y="80" fill="var(--svg-ink)">2</text>
    <circle cx="587" cy="76" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="587" y="80" fill="var(--svg-ink)">3</text>
    <circle cx="671" cy="76" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="671" y="80" fill="var(--svg-ink)">4</text>
  </g>
  <line x1="440" y1="230" x2="755" y2="230" stroke="var(--svg-border)" stroke-width="1"/>
  <g font-size="10" fill="var(--svg-muted)" text-anchor="middle">
    <text x="440" y="246">0</text><text x="482" y="246">2</text><text x="545" y="246">5</text>
    <text x="587" y="246">7</text><text x="671" y="246">11</text><text x="755" y="246">15</text>
  </g>
  <text x="406" y="268" font-size="10" fill="var(--svg-ink)">H 阻塞时让出 CPU，L 恢复；M 就绪后抢走 L；高优先级就绪立即抢占</text>
  <text x="406" y="286" font-size="10" fill="var(--svg-muted)">同优先级任务每个 tick 轮转一次（时间片）</text>

  <!-- 底部规则 -->
  <rect x="40" y="310" width="720" height="38" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="54" y="326" font-size="10" fill="var(--svg-ink)">①H 就绪并抢占 L　②H 等空队列阻塞，L 恢复　③M 就绪并抢占 L　④M 结束，L 恢复</text>
  <text x="54" y="341" font-size="10" fill="var(--svg-muted)">阻塞态不占 CPU；同优先级任务按时间片轮转；挂起态不参与调度且无超时。</text>
</svg>
```

### 时钟节拍与周期任务

FreeRTOS 用 SysTick 产生周期节拍（tick），`configTICK_RATE_HZ=1000` 即 1 ms 一个 tick；F1 在 72 MHz 下移植层自动把每 1 ms 的重装值写入 SysTick。节拍中断里递增 tick、检查延时任务是否到期、必要时触发任务切换。`vTaskDelay(n)` 是**相对延时**：从调用时刻起等 n 个 tick；`vTaskDelayUntil(&last, period)` 是**绝对周期**：以 `last` 为基准每 period 唤醒一次并推进 `last`。

这个区别在周期任务里很关键。假设任务每周期实际工作 3 ms，目标周期 10 ms：

- 用 `vTaskDelay(pdMS_TO_TICKS(10))`：实际周期 = 3 + 10 = 13 ms，长期累积漂移；
- 用 `vTaskDelayUntil(&last, pdMS_TO_TICKS(10))`：唤醒时刻固定在 10、20、30 ms，工作耗时被吸收进周期里，只要单次工作不超过 10 ms 就不漂移。

`vTaskDelay(0)` 不阻塞，只是让出 CPU 给同优先级就绪任务，等价于 `taskYIELD()`。不要把 `vTaskDelay(pdMS_TO_TICKS(1))` 当成精确 1 ms 忙等：它至少睡 1 个 tick，实际可能 1–2 ms，还会被更高优先级任务延后。

调度策略由两个配置决定：`configUSE_PREEMPTION=1` 高优先级就绪立即抢占；`configUSE_TIME_SLICING=1` 同优先级每个 tick 轮转。Cortex-M 上任务切换由最低优先级的 PendSV 异常完成：异常入口自动压入 R0–R3、R12、LR、PC、xPSR，PendSV 再保存 R4–R11 并切换 PSP；一次切换约几十个周期，72 MHz 下约 1–2 µs（含 Flash 等待）。优先级别设得过碎：硬实时控制/中断下半部最高，通信与处理居中，显示/日志最低；控制在 4–6 级便于分析。

## 队列、信号量、互斥量与事件组

### 队列：任务间传数据

队列在创建时指定长度与元素大小，发送时把数据**复制**进缓冲、接收时再复制出来；复制语义让发送方可立刻复用局部变量，大块数据应传指针并由协议保证生命周期。常用 API：`xQueueCreate(length, itemSize)`、`xQueueSend`/`xQueueSendToBack`、`xQueueReceive`、`xQueuePeek`；超时 `0` 表示不等、`portMAX_DELAY` 表示一直等；中断里用 `xQueueSendFromISR` 并通过 `pxHigherPriorityTaskWoken` 通知调度器。队列适合生产者—消费者解耦：采集按周期送样本，处理按节奏取，队列满时按策略阻塞或丢旧数据；图像、长日志等大数据不要复制多份，改用双缓冲/环形缓冲加“就绪队列”传指针。

### 信号量、互斥量与事件组

**二值信号量**（`xSemaphoreCreateBinary`）只有 0/1，用于事件通知：中断或任务 Give、等待任务 Take。它**没有所有者**，谁都能 Give，因此不能保护共享资源——没有所有者就没有优先级继承。**计数信号量**（`xSemaphoreCreateCounting(max, init)`）用于资源或事件计数，如 DMA 缓冲池、按键连击。**互斥量**（`xSemaphoreCreateMutex`）是带所有权的锁：Take 后只有该任务能 Give，持有者阻塞时内核可做优先级继承，适合保护 I2C/UART 总线与共享结构体。**递归互斥量**（`xSemaphoreCreateRecursiveMutex`）允许同一任务多次 Take、同次数 Give，适合上层函数加锁后再调用也会加锁的库函数；互斥量不能在中断里 Give/Take。

**事件组**（`xEventGroupCreate`）用 32 位变量表示事件位（实际可用 24 位），任务可等“任意位”或“所有位”，并可选择退出时清除：`xEventGroupWaitBits(group, bits, clearOnExit, waitAllBits, timeout)`；`xEventGroupSetBits` 置位，`xEventGroupSync` 用于会合。它适合“等三个传感器都就绪再采集”“WiFi 连上且 GPS 定位再上报”等组合条件。中断里置位要用 `xEventGroupSetBitsFromISR`，依赖定时器守护任务（`configUSE_TIMERS=1`），所以更常见的是 ISR Give 信号量/通知，由任务置位。

**任务通知**更轻量：每个任务自带 32 位通知值，发送方直接写目标任务的计数或值，接收方用 `ulTaskNotifyTake`/`xTaskNotifyWait` 等待。它比队列/信号量省 RAM、速度快（官方量级约快 45%），适合“ISR → 单个任务”的通知，如按键唤醒命令任务。限制是只有一个接收者，不能让多个任务等同一组事件，也不适合广播；复杂同步仍用队列或事件组。

| 机制 | 语义 | 能保护资源？ | 优先级继承 | 中断用法 | 典型场景 |
| --- | --- | --- | :---: | --- | --- |
| 队列 | 复制传数据，可阻塞 | 否 | 无 | `xQueueSendFromISR` | 采样、命令、日志指针 |
| 二值信号量 | 事件/同步，0 或 1 | 否 | 无 | `xSemaphoreGiveFromISR` | ISR 唤醒任务、开始信号 |
| 计数信号量 | 资源/事件计数 | 否 | 无 | `xSemaphoreGiveFromISR` | 多缓冲、事件累计 |
| 互斥量 | 所有权锁 | 是 | 有 | 不可在 ISR 用 | I2C/UART/共享结构体 |
| 递归互斥量 | 可重入的锁 | 是 | 有 | 不可在 ISR 用 | 分层库函数 |
| 事件组 | 多事件位组合 | 否 | 无 | 需定时器任务 | 多条件就绪 |
| 任务通知 | 直达单任务的 32 位值/计数 | 否 | 无 | `vTaskNotifyGiveFromISR` | ISR→任务、轻量同步 |

临界区 `taskENTER_CRITICAL()`/`taskEXIT_CRITICAL()` 通过 `BASEPRI` 屏蔽部分中断，只适合几条指令；不可在里面延时、等队列或打印，必须成对调用；中断里用 `taskENTER_CRITICAL_FROM_ISR` 系列。

## 优先级翻转与优先级继承

优先级翻转（priority inversion）是实时系统最经典的陷阱：低优先级任务 L 持有锁，高优先级任务 H 需要这把锁而阻塞；此时中优先级任务 M 就绪并抢占 L，L 无法运行也就无法释放锁，H 只能一直等。若 M 是长循环或不断有新 M 到来，H 的等待时间就没有上界，即**无界优先级翻转**。

取一组具体数字：L（优先级 1）持锁后临界区共 4 ms，H（优先级 3）在 t=1 就绪并等锁，M（优先级 2）在 t=2 就绪并忙 10 ms。无继承时 H 要等 M 跑完、L 补完临界区，约 t=14 才拿到锁，等待约 13 ms；有继承时 L 临时升到优先级 3，M 抢不进来，L 在 t=4 释放，H 只等约 3 ms。若 M 周期性不断出现，无继承时 H 的等待时间没有上界。

<details>
<summary>数学推导（可选看）：无继承与有继承两种情况下 H 的等待时间推算</summary>

**1. 无继承的时间线**

- L（优先级 1）在 t=0 取得互斥量，临界区共 4 ms；H（优先级 3）在 t=1 就绪并尝试取锁；M（优先级 2）在 t=2 就绪并忙 10 ms。
- L 在 0–2 ms 运行了 2 ms；H 在 t=1 阻塞；M 在 t=2 抢占 L 并运行到 t=12。
- L 在 12–14 ms 补完剩下 2 ms 并释放；H 从 t=1 等到 t=14，等待 13 ms。
- 若 M 不断重复，H 可能永远拿不到锁，这就是无界优先级翻转。

**2. 有继承的时间线**

- H 在 t=1 阻塞时，L 临时继承优先级 3；M 在 t=2 就绪但无法抢占 L。
- L 在 0–4 ms 补完临界区，t=4 释放并恢复原优先级；H 在 t=4 运行，等待仅 3 ms。
- 继承只是把“中优先级插队”消掉，不会让持锁者跑得更快；M 的 10 ms 只是被推到 H 之后执行。

</details>

```svg
<!-- caption: 图 7-2：无优先级继承与有优先级继承两种情况下，高优先级任务 H 的等待时间对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">优先级翻转与优先级继承：中优先级任务把持锁的低优先级任务拖住，H 被拖多久？</text>

  <!-- 上：无继承 -->
  <rect x="24" y="38" width="752" height="144" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="56" font-size="10" font-weight="700" fill="var(--svg-ink)">无优先级继承（用二值信号量当锁）：H 在 t=1 等锁，直到 t=14 才拿到，等待约 13 ms</text>
  <text x="90" y="98" text-anchor="end" font-size="10" fill="var(--svg-muted)">H (3)</text>
  <text x="90" y="124" text-anchor="end" font-size="10" fill="var(--svg-muted)">M (2)</text>
  <text x="90" y="150" text-anchor="end" font-size="10" fill="var(--svg-muted)">L (1)</text>

  <rect x="136" y="84" width="468" height="18" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-rose)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="370" y="97" text-anchor="middle" font-size="10" fill="var(--svg-rose)">H 阻塞等锁</text>
  <rect x="604" y="84" width="72" height="18" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="640" y="97" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H</text>
  <rect x="172" y="110" width="360" height="18" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="352" y="123" text-anchor="middle" font-size="10" fill="var(--svg-ink)">M 运行 10 ms</text>
  <rect x="100" y="136" width="72" height="18" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="136" y="149" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L</text>
  <rect x="172" y="136" width="360" height="18" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-amber)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="352" y="149" text-anchor="middle" font-size="10" fill="var(--svg-amber)">L 就绪但被 M 抢占</text>
  <rect x="532" y="136" width="72" height="18" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="568" y="149" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L 续跑 2 ms</text>

  <g stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3">
    <line x1="136" y1="70" x2="136" y2="158"/>
    <line x1="172" y1="70" x2="172" y2="158"/>
    <line x1="532" y1="70" x2="532" y2="158"/>
    <line x1="604" y1="70" x2="604" y2="158"/>
  </g>
  <g font-size="10" text-anchor="middle">
    <circle cx="136" cy="64" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="136" y="68" fill="var(--svg-ink)">1</text>
    <circle cx="172" cy="64" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="172" y="68" fill="var(--svg-ink)">2</text>
    <circle cx="532" cy="64" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="532" y="68" fill="var(--svg-ink)">3</text>
    <circle cx="604" cy="64" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="604" y="68" fill="var(--svg-ink)">4</text>
  </g>
  <text x="40" y="174" font-size="10" fill="var(--svg-muted)">L 持有锁的时间被 M 撑长到 14 ms，H 的等待时间由“中优先级任务跑了多久”决定，这就是优先级翻转。</text>

  <!-- 下：有继承 -->
  <rect x="24" y="190" width="752" height="116" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="40" y="208" font-size="10" font-weight="700" fill="var(--svg-ink)">有优先级继承（互斥量）：L 在 t=1 继承 H 的优先级 3，M 无法抢占；L 于 t=4 释放，H 等待约 3 ms</text>
  <text x="90" y="238" text-anchor="end" font-size="10" fill="var(--svg-muted)">H (3)</text>
  <text x="90" y="262" text-anchor="end" font-size="10" fill="var(--svg-muted)">M (2)</text>
  <text x="90" y="286" text-anchor="end" font-size="10" fill="var(--svg-muted)">L (1)</text>

  <rect x="136" y="226" width="108" height="16" rx="3" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="190" y="238" text-anchor="middle" font-size="10" fill="var(--svg-rose)">H 等锁</text>
  <rect x="244" y="226" width="72" height="16" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="280" y="238" text-anchor="middle" font-size="10" fill="var(--svg-ink)">H</text>
  <rect x="172" y="250" width="144" height="16" rx="3" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="244" y="262" text-anchor="middle" font-size="10" fill="var(--svg-teal)">M 就绪但不能抢占</text>
  <rect x="316" y="250" width="360" height="16" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="496" y="262" text-anchor="middle" font-size="10" fill="var(--svg-ink)">M 运行 10 ms</text>
  <rect x="100" y="274" width="144" height="16" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="172" y="286" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L 持锁（继承优先级 3）</text>

  <g stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="3 3">
    <line x1="136" y1="220" x2="136" y2="296"/>
    <line x1="172" y1="220" x2="172" y2="296"/>
    <line x1="244" y1="220" x2="244" y2="296"/>
    <line x1="316" y1="220" x2="316" y2="296"/>
  </g>
  <g font-size="10" text-anchor="middle">
    <circle cx="136" cy="214" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="136" y="218" fill="var(--svg-ink)">1</text>
    <circle cx="172" cy="214" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="172" y="218" fill="var(--svg-ink)">2</text>
    <circle cx="244" cy="214" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="244" y="218" fill="var(--svg-ink)">3</text>
    <circle cx="316" cy="214" r="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/><text x="316" y="218" fill="var(--svg-ink)">4</text>
  </g>

  <!-- 底部 -->
  <rect x="40" y="316" width="720" height="32" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="54" y="330" font-size="10" fill="var(--svg-ink)">上：①H 就绪等锁 ②M 就绪抢占 L ③M 结束 ④L 释放，H 才运行，等待 13 ms。下：①H 就绪，L 继承优先级 3 ②M 就绪但无法抢占 ③L 释放 ④M 才开始，H 等待 3 ms。</text>
  <text x="54" y="343" font-size="10" fill="var(--svg-muted)">互斥量带继承；二值信号量无所有者、不继承。继承只能缓解翻转，不能消除阻塞与死锁。</text>
</svg>
```

互斥量的优先级继承是 FreeRTOS 内建的（需 `configUSE_MUTEXES=1`）：高优先级任务因取互斥量阻塞时，持有者临时提升到等待者中的最高优先级；若持有者又阻塞在另一个互斥量上，继承可传递；释放后恢复原优先级。它解决“中优先级插队”，不能让持锁者跑得更快，也不能解决死锁。因此仍要：不在持锁时做长操作（整屏刷新、Flash 擦写、`printf`、等网络），嵌套加锁保持全局固定顺序，能用消息传递就不共享状态。

最著名的案例是 1997 年火星探路者（Mars Pathfinder）：高优先级的数据总线任务等待低优先级任务持有的锁，中优先级任务频繁抢占，导致看门狗复位，最终靠远程启用优先级继承解决。另一种思路是**优先级天花板**：取锁时直接提升到所有可能持锁任务的最高优先级，从根源上消除翻转；FreeRTOS 没有内置天花板协议。更实际的选择是：共享 I2C/UART 一定用互斥量，二值信号量只做事件同步，持锁区间尽量短。

## 中断安全、栈溢出与内存管理

### 中断里的 FreeRTOS API

ISR 运行在中断上下文，调度器尚未切换，不能调用会阻塞的普通 API，必须用 `FromISR` 版本，并遵守两步：① 定义 `BaseType_t xHigherPriorityTaskWoken = pdFALSE;`，传给 `xQueueSendFromISR`、`xSemaphoreGiveFromISR`、`vTaskNotifyGiveFromISR` 等；若唤醒更高优先级任务则将其置为 `pdTRUE`。② 在 ISR 末尾调用 `portYIELD_FROM_ISR(xHigherPriorityTaskWoken);`，让 PendSV 在中断退出时立即切换；否则要等到下一个 tick。

中断优先级还有一条硬约束：NVIC 数值越小优先级越高，FreeRTOS 用 `BASEPRI` 屏蔽“数值不小于 `configMAX_SYSCALL_INTERRUPT_PRIORITY`”的中断，以保护内核临界区。因此数值 5–15（本配置 `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY=5`）的中断**可以**调用 `FromISR` API；数值 0–4 的中断不会被内核临界区屏蔽，**绝不能**调用任何 FreeRTOS API，只能置标志或直接操作硬件。

F1 上 `configPRIO_BITS=4`，阈值 `5` 对应写入 NVIC 的 `0x50`，内核异常优先级为 `15 << 4 = 0xF0`；NVIC 分组必须是 `NVIC_PRIORITYGROUP_4`（4 位全用于抢占）。最常见的“启动就 HardFault”是：中断用了默认优先级 0，却在里面调用 `xSemaphoreGiveFromISR`；打开 `configASSERT` 后 `vPortValidateInterruptPriority` 会直接拦下。确有 0–4 级紧急中断（过流保护）时，让 ISR 只做硬件动作，后续交给 5 级以上中断或任务。

### 栈溢出与堆

FreeRTOS 为每个任务分配独立栈（Cortex-M 上从内核堆分配），大小以字为单位。栈要装下：异常/切换保存的寄存器（自动压栈 8 字 + PendSV 保存 8 字）、调用链、局部变量、`printf`/`vsnprintf` 缓冲及浮点临时空间。经验值：几行运算的任务 128–192 字；调用 `printf` 的日志任务 384–512 字；带浮点或深调用链再加。**大数组不要放局部变量**，改为 `static` 或全局；递归与 `malloc` 也吃栈。

检测有三层：`configCHECK_FOR_STACK_OVERFLOW=1` 在切换时检查栈顶填充值；设为 2 还会在函数入口检查（更灵敏但更慢）；溢出时进入 `vApplicationStackOverflowHook(xTask, pcTaskName)`。配合 `uxTaskGetStackHighWaterMark(handle)`（历史最小剩余栈，单位字），开发期可打印各任务高水位。剩余低于 20–30 字就应加栈；高水位只反映跑过的路径，极端分支仍可能更深，生产前要压测。

堆由 `heap_x.c` 管理，`configTOTAL_HEAP_SIZE` 决定大小（本配置 8 KB）。五种方案：

| 方案 | 分配策略 | 释放/合并 | 适用场景 |
| --- | --- | --- | --- |
| `heap_1` | 只分配、不释放 | 不支持 | 任务/队列创建后永不删除，最简单、最确定 |
| `heap_2` | 最佳适配 | 支持释放，不合并 | 旧项目兼容；块大小固定时可用，长期运行易碎片化 |
| `heap_3` | 包装 `malloc/free` | 由 C 库管理 | 需要与 C 库共享堆；依赖库的线程安全与 `_sbrk` |
| `heap_4` | 首次适配 + 相邻块合并 | 支持 | 通用首选：任务、队列动态创建/删除 |
| `heap_5` | `heap_4` + 多段内存 | 支持 | 有外部 SRAM、多块不连续 RAM 的 F4 等 |

动态创建失败时 `xTaskCreate` 返回 `errCOULD_NOT_ALLOCATE_REQUIRED_MEMORY`、`xQueueCreate` 返回 `NULL`，应检查返回值；`configUSE_MALLOC_FAILED_HOOK=1` 让失败进入 `vApplicationMallocFailedHook`；用 `xPortGetFreeHeapSize()`/`xPortGetMinimumEverFreeHeapSize()` 观测堆。要求高可靠时可用 `configSUPPORT_STATIC_ALLOCATION=1` 与 `xTaskCreateStatic`/`xQueueCreateStatic` 静态分配（还需 `vApplicationGetIdleTaskMemory`），消除碎片与分配失败。

F1 的 RAM 预算可这样排：FreeRTOS 堆 8 KB（6 个任务的栈 + TCB + 队列等），主栈（MSP，供中断与启动代码）1 KB，全局与静态缓冲 2 KB，UART 环形缓冲 0.5 KB，启动文件与向量表约 0.5 KB，合计约 12 KB，还剩约 8 KB 给应用。注意任务用 PSP、中断用 MSP，启动文件的 `Stack_Size` 不能因为“任务有栈”就缩小；中断嵌套深时 MSP 同样会溢出。空闲任务默认自旋；省电可在 `vApplicationIdleHook` 里执行 `__WFI()`（需 `configUSE_IDLE_HOOK=1`），低功耗细节见第 8 章。

## 完整多任务示例与预期结果

### 配置：FreeRTOSConfig.h

配置适用于 STM32F103C8（F1，72 MHz，20 KB RAM）与 FreeRTOS V10.x ARM_CM3 移植；F4 用 ARM_CM4F，改 `configCPU_CLOCK_HZ` 为 168 MHz、堆可放到 32 KB。

```c
/* FreeRTOSConfig.h —— STM32F103C8（F1，72 MHz，20 KB RAM）最小可用配置 */
#ifndef FREERTOS_CONFIG_H
#define FREERTOS_CONFIG_H
#include <stdint.h>

#define configUSE_PREEMPTION                    1   /* 高优先级就绪立即抢占 */
#define configUSE_TIME_SLICING                  1   /* 同优先级按 tick 轮转 */
#define configUSE_PORT_OPTIMISED_TASK_SELECTION 1   /* Cortex-M3 用 CLZ 选下一任务 */
#define configUSE_TICKLESS_IDLE                 0   /* 第 8 章再讨论低功耗节拍 */
#define configCPU_CLOCK_HZ                      (72000000UL)
#define configTICK_RATE_HZ                      (1000)   /* 1 ms 一个 tick */
#define configMAX_PRIORITIES                    (5)
#define configMINIMAL_STACK_SIZE                (128)    /* 单位：字（4 字节） */
#define configMAX_TASK_NAME_LEN                 (12)
#define configUSE_16_BIT_TICKS                  0
#define configIDLE_SHOULD_YIELD                 1
#define configUSE_TASK_NOTIFICATIONS            1
#define configUSE_MUTEXES                       1
#define configUSE_RECURSIVE_MUTEXES             1
#define configUSE_COUNTING_SEMAPHORES           1
#define configQUEUE_REGISTRY_SIZE               0
#define configUSE_QUEUE_SETS                    0
#define configUSE_TIMERS                        0   /* 不用软件定时器/事件组 ISR 置位 */
#define configSUPPORT_DYNAMIC_ALLOCATION        1
#define configSUPPORT_STATIC_ALLOCATION         0
#define configUSE_MALLOC_FAILED_HOOK            1
#define configCHECK_FOR_STACK_OVERFLOW          2
#define configTOTAL_HEAP_SIZE                   (8 * 1024)
#define configUSE_NEWLIB_REENTRANT              0   /* printf 由互斥量保护，省掉每任务 _reent */

/* F1/F4 均有 4 位优先级；NVIC 分组必须为 4（全抢占） */
#define configPRIO_BITS                         4
#define configLIBRARY_LOWEST_INTERRUPT_PRIORITY        15
#define configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY   5
#define configKERNEL_INTERRUPT_PRIORITY \
    (configLIBRARY_LOWEST_INTERRUPT_PRIORITY << (8 - configPRIO_BITS))
#define configMAX_SYSCALL_INTERRUPT_PRIORITY \
    (configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY << (8 - configPRIO_BITS))

#define configASSERT(x) \
    do { if ((x) == 0) { vAssertCalled(__FILE__, __LINE__); } } while (0)
extern void vAssertCalled(const char *file, unsigned long line);

#define INCLUDE_vTaskPrioritySet            1
#define INCLUDE_uxTaskPriorityGet           1
#define INCLUDE_vTaskDelete                 1
#define INCLUDE_vTaskSuspend                1
#define INCLUDE_vTaskDelay                  1
#define INCLUDE_vTaskDelayUntil             1
#define INCLUDE_xTaskDelayUntil             1
#define INCLUDE_xTaskGetSchedulerState      1
#define INCLUDE_xTaskGetCurrentTaskHandle   1
#define INCLUDE_uxTaskGetStackHighWaterMark 1
#define INCLUDE_xTaskGetIdleTaskHandle      1
#define INCLUDE_xQueueGetMutexHolder        1
#define INCLUDE_xTaskGetHandle              1

#endif /* FREERTOS_CONFIG_H */
```

编译后若 `configASSERT` 触发，先查是否有中断优先级 0–4 却调用 `FromISR` API；若调度器返回或卡在 `vApplicationMallocFailedHook`，先看 8 KB 堆是否够 6 个任务。

### 程序一：采集—滤波—上报 + 按键通知 + 事件组

任务划分：`sensor`（优先级 3，每 100 ms 产生带噪声模拟采样）、`process`（优先级 2，8 点滑动平均）、`uplink`（优先级 2，互斥量保护 `printf`）、`cmd`（优先级 2，等按键通知并置事件位）、`led`（优先级 1，等事件位或 500 ms 超时）。PA0 按键用 EXTI0 下降沿中断，ISR 只做 `vTaskNotifyGiveFromISR`；`cmd` 任务启动后才使能 EXTI，避免调度器启动前触发 `FromISR` API。PA9 为 115200 日志，PB13 接 LED（低电平点亮；若用 Blue Pill 板载的 PC13 灯，需把 LED 代码改到 `GPIOC` 并打开 `IOPCEN`）。

```c
/* main.c —— STM32F103C8（F1）：FreeRTOS 队列/互斥量/任务通知/事件组综合示例
 * 依赖 FreeRTOS V10.x（ARM_CM3）、上面的 FreeRTOSConfig.h；
 * 接线：PA9=TX，PB13=LED（低电平亮），PA0=按键（按下接地）。 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "semphr.h"
#include "event_groups.h"

#define EVT_BUTTON  (1u << 0)

typedef struct { int16_t raw; int16_t filt; } sample_t;

static QueueHandle_t      xQueueRaw, xQueueFiltered;
static SemaphoreHandle_t  xUartMutex;
static EventGroupHandle_t xEvents;
static TaskHandle_t       xCmdTask, xSensorTask, xProcessTask;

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

void vAssertCalled(const char *file, unsigned long line)
{
    __disable_irq();
    printf("ASSERT %s:%lu\r\n", file, line);
    for (;;) { }
}
void vApplicationStackOverflowHook(TaskHandle_t xTask, char *pcTaskName)
{
    (void)xTask;
    __disable_irq();
    printf("STACK OVERFLOW: %s\r\n", pcTaskName);
    for (;;) { }
}
void vApplicationMallocFailedHook(void)
{
    __disable_irq();
    printf("MALLOC FAILED\r\n");
    for (;;) { }
}

static void button_exti_init(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_AFIOEN | RCC_APB2ENR_IOPAEN;
    (void)RCC->APB2ENR;
    GPIOA->CRL = (GPIOA->CRL & ~0x0000000Fu) | 0x00000008u;  /* PA0 上拉输入 */
    GPIOA->BSRR = 0x00000001u;
    AFIO->EXTICR[0] = (AFIO->EXTICR[0] & ~0x0000000Fu);      /* EXTI0 ← PA0 */
    EXTI->IMR  |= 0x00000001u;
    EXTI->FTSR |= 0x00000001u;                               /* 下降沿触发 */
    EXTI->PR    = 0x00000001u;                               /* 清历史挂起 */
    NVIC_SetPriority(EXTI0_IRQn, 6);                         /* ≥5，才可调用 FromISR API */
    NVIC_EnableIRQ(EXTI0_IRQn);
}

void EXTI0_IRQHandler(void)
{
    if (EXTI->PR & 0x00000001u) {
        EXTI->PR = 0x00000001u;                              /* 写 1 清挂起 */
        BaseType_t woken = pdFALSE;
        vTaskNotifyGiveFromISR(xCmdTask, &woken);            /* 只通知，不打印 */
        portYIELD_FROM_ISR(woken);
    }
}

static const int16_t s_wave[16] = {
    2048, 2447, 2831, 3185, 3495, 3750, 3939, 4056,
    4095, 4056, 3939, 3750, 3495, 3185, 2831, 2447
};

static void vSensorTask(void *arg)                 /* 优先级 3：每 100 ms 采样 */
{
    (void)arg;
    TickType_t last = xTaskGetTickCount();
    uint32_t i = 0;
    for (;;) {
        int16_t raw = (int16_t)(s_wave[i & 15u] + (int16_t)((i * 7u) % 9u) - 4);
        i++;
        (void)xQueueSend(xQueueRaw, &raw, 0);      /* 队列满则丢；演示中不会满 */
        vTaskDelayUntil(&last, pdMS_TO_TICKS(100)); /* 绝对周期，不累积漂移 */
    }
}

static void vProcessTask(void *arg)                /* 优先级 2：8 点滑动平均 */
{
    (void)arg;
    int16_t raw, hist[8];
    uint32_t count = 0, pos = 0;
    for (;;) {
        if (xQueueReceive(xQueueRaw, &raw, portMAX_DELAY) != pdPASS) continue;
        if (count == 0u) { for (int i = 0; i < 8; i++) hist[i] = raw; }
        hist[pos] = raw;
        pos = (pos + 1u) & 7u;
        if (count < 8u) count++;
        int32_t sum = 0;
        for (int i = 0; i < 8; i++) sum += hist[i];
        sample_t s = { raw, (int16_t)(sum / 8) };
        (void)xQueueSend(xQueueFiltered, &s, portMAX_DELAY);
    }
}

static void vUplinkTask(void *arg)                 /* 优先级 2：互斥量保护 printf */
{
    (void)arg;
    sample_t s;
    uint32_t n = 0;
    for (;;) {
        if (xQueueReceive(xQueueFiltered, &s, portMAX_DELAY) != pdPASS) continue;
        n++;
        if (xSemaphoreTake(xUartMutex, portMAX_DELAY) == pdTRUE) {
            printf("[uplink] t=%lums raw=%d filt=%d\r\n",
                   (unsigned long)xTaskGetTickCount(), (int)s.raw, (int)s.filt);
            if ((n % 50u) == 0u) {                 /* 每 5 s 打印一次栈高水位（字） */
                printf("[stack] sensor=%u process=%u uplink=%u\r\n",
                       (unsigned)uxTaskGetStackHighWaterMark(xSensorTask),
                       (unsigned)uxTaskGetStackHighWaterMark(xProcessTask),
                       (unsigned)uxTaskGetStackHighWaterMark(NULL));
            }
            xSemaphoreGive(xUartMutex);
        }
    }
}

static void vCommandTask(void *arg)                /* 优先级 2：等按键通知，置事件位 */
{
    (void)arg;
    button_exti_init();                            /* 调度器已启动，再开 EXTI */
    for (;;) {
        if (ulTaskNotifyTake(pdTRUE, portMAX_DELAY) > 0u) {
            if (xSemaphoreTake(xUartMutex, portMAX_DELAY) == pdTRUE) {
                printf("[cmd] button -> EVT_BUTTON\r\n");
                xSemaphoreGive(xUartMutex);
            }
            xEventGroupSetBits(xEvents, EVT_BUTTON);
        }
    }
}

static void vLedTask(void *arg)                    /* 优先级 1：等事件或 500 ms 超时 */
{
    (void)arg;
    for (;;) {
        EventBits_t bits = xEventGroupWaitBits(xEvents, EVT_BUTTON, pdTRUE, pdFALSE,
                                               pdMS_TO_TICKS(500));
        GPIOB->ODR ^= (1u << 13);
        if (bits & EVT_BUTTON) {
            if (xSemaphoreTake(xUartMutex, portMAX_DELAY) == pdTRUE) {
                printf("[led] button event\r\n");
                xSemaphoreGive(xUartMutex);
            }
        }
    }
}

int main(void)
{
    uart_tx_init();
    setvbuf(stdout, NULL, _IONBF, 0);
    SCB->AIRCR = 0x05FA0000u | (3u << 8);             /* PRIGROUP=011：4 位抢占、0 位子优先级 */
    printf("embedded-07 FreeRTOS demo\r\n");

    RCC->APB2ENR |= RCC_APB2ENR_IOPBEN;
    (void)RCC->APB2ENR;
    GPIOB->CRH = (GPIOB->CRH & ~(0xFu << 20)) | (0x3u << 20); /* PB13 推挽 */
    GPIOB->BSRR = (1u << 13);                                /* LED 灭 */

    xQueueRaw      = xQueueCreate(8, sizeof(int16_t));
    xQueueFiltered = xQueueCreate(4, sizeof(sample_t));
    xUartMutex     = xSemaphoreCreateMutex();
    xEvents        = xEventGroupCreate();
    if (!xQueueRaw || !xQueueFiltered || !xUartMutex || !xEvents) {
        printf("create failed\r\n");
        for (;;) { }
    }

    xTaskCreate(vSensorTask,  "sensor",  256, NULL, 3, &xSensorTask);
    xTaskCreate(vProcessTask, "process", 256, NULL, 2, &xProcessTask);
    xTaskCreate(vUplinkTask,  "uplink",  512, NULL, 2, NULL);
    xTaskCreate(vCommandTask, "cmd",     256, NULL, 2, &xCmdTask);
    xTaskCreate(vLedTask,     "led",     128, NULL, 1, NULL);

    vTaskStartScheduler();
    printf("scheduler returned!\r\n");
    for (;;) { }
}
```

预期输出（上电后，`t` 与数值随 tick 对齐略有出入）：

```text
embedded-07 FreeRTOS demo
[uplink] t=0ms raw=2044 filt=2044
[uplink] t=100ms raw=2450 filt=2094
[uplink] t=200ms raw=2832 filt=2193
[uplink] t=300ms raw=3184 filt=2335
[uplink] t=400ms raw=3492 filt=2516
...
[uplink] t=5000ms raw=3754 filt=2730
[stack] sensor=183 process=186 uplink=341
```

按下按键后串口应出现（顺序取决于调度，但两行都会出现）：

```text
[cmd] button -> EVT_BUTTON
[led] button event
```

`t` 每次递增 100 ms 说明 `vTaskDelayUntil` 在起作用，`raw` 与 `filt` 的差体现滑动平均滞后；`[stack]` 行是剩余栈字数，低于 20 就应加栈。按键时 LED 提前翻转，说明事件组把 `led` 从 500 ms 超时等待中唤醒。

### 程序二：优先级继承对比实验

最小三任务实验：L（优先级 1）取锁后忙 4 ms，H（优先级 3）1 ms 后等锁，M（优先级 2）2 ms 后忙 10 ms；用 DWT 周期计数器忙等（72 MHz 下 1 ms = 72000 周期），比较 `USE_MUTEX=1/0` 下 H 的等待时间；`printf` 只输出几行且未加锁。

```c
/* inversion_demo.c —— STM32F103C8（F1）：互斥量 vs 二值信号量的优先级翻转实验
 * 编译：-DUSE_MUTEX=1 用互斥量；-DUSE_MUTEX=0 用二值信号量。PA9=TX。 */
#include <stdint.h>
#include <stdio.h>
#include "stm32f10x.h"
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#ifndef USE_MUTEX
#define USE_MUTEX 1
#endif

static SemaphoreHandle_t xLock;
static volatile uint32_t g_h_ready, g_h_got;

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
    for (;;) { }
}

static void busy_ms(uint32_t ms)          /* DWT 周期计数忙等，不主动让出 CPU */
{
    uint32_t start = DWT->CYCCNT;
    uint32_t ticks = ms * 72000u;         /* F1：72 MHz；F4 改为 168000 */
    while ((DWT->CYCCNT - start) < ticks) { }
}

static void vLow(void *arg)
{
    (void)arg;
    xSemaphoreTake(xLock, portMAX_DELAY);
    busy_ms(4);
    xSemaphoreGive(xLock);
    printf("[L] released (prio1)\r\n");
    vTaskDelete(NULL);
}

static void vMed(void *arg)
{
    (void)arg;
    vTaskDelay(pdMS_TO_TICKS(2));
    busy_ms(10);
    printf("[M] done (prio2)\r\n");
    vTaskDelete(NULL);
}

static void vHigh(void *arg)
{
    (void)arg;
    vTaskDelay(pdMS_TO_TICKS(1));
    g_h_ready = xTaskGetTickCount();
    xSemaphoreTake(xLock, portMAX_DELAY);
    g_h_got = xTaskGetTickCount();
    printf("[H] got lock, wait=%lums\r\n", (unsigned long)(g_h_got - g_h_ready));
    xSemaphoreGive(xLock);
    vTaskDelete(NULL);
}

int main(void)
{
    uart_tx_init();
    setvbuf(stdout, NULL, _IONBF, 0);
    SCB->AIRCR = 0x05FA0000u | (3u << 8);   /* PRIGROUP=011：全抢占，与 FreeRTOS 配置一致 */
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT->CYCCNT = 0u;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;

#if USE_MUTEX
    xLock = xSemaphoreCreateMutex();
    printf("lock = mutex (priority inheritance)\r\n");
#else
    xLock = xSemaphoreCreateBinary();
    xSemaphoreGive(xLock);
    printf("lock = binary semaphore (no inheritance)\r\n");
#endif

    xTaskCreate(vLow,  "L", 256, NULL, 1, NULL);
    xTaskCreate(vMed,  "M", 256, NULL, 2, NULL);
    xTaskCreate(vHigh, "H", 256, NULL, 3, NULL);
    vTaskStartScheduler();
    for (;;) { }
}
```

预期输出（测量值受 tick 对齐影响，可能在 3–4 ms 与 13–14 ms 之间）：

```text
# USE_MUTEX=1（互斥量，优先级继承）
lock = mutex (priority inheritance)
[H] got lock, wait=3ms
[M] done (prio2)
[L] released (prio1)

# USE_MUTEX=0（二值信号量，无继承）
lock = binary semaphore (no inheritance)
[M] done (prio2)
[H] got lock, wait=13ms
[L] released (prio1)
```

同样的任务与忙等时间，只把锁从互斥量换成二值信号量，H 的等待就从 3 ms 变成 14 ms；若 M 周期性出现，H 可能被无限期推迟。建议在 L 取锁后拉高一个 GPIO、H 拿到锁后拉低，用示波器量脉冲宽度交叉验证。

## 面试高频与速查

**Q：裸机大循环和 RTOS 怎么选？上了 RTOS 就一定实时吗？**
A：任务少、周期整齐、强时序且 RAM 极紧（如简单电机控制、单一传感器采集）时，裸机状态机更可控，没有内核开销；多事件、多周期、存在 I2C/Flash/网络等阻塞等待时，RTOS 用“阻塞让出 CPU + 优先级抢占”把耦合显式化。代价是每任务栈、TCB、内核堆（F1 上约 6–10 KB）、tick 与切换开销，以及一份必须想清楚的优先级设计。RTOS 只提供确定性的调度规则，不自动保证实时：高优先级任务阻塞太久、关中断太久、低优先级持锁不放，照样会错过截止时间。

**Q：任务有哪几种状态？`vTaskDelay` 和 `vTaskDelayUntil` 有什么区别？**
A：运行（Running）、就绪（Ready）、阻塞（Blocked）、挂起（Suspended）。阻塞是在等事件或超时，超时后回到就绪；挂起只能由 `vTaskResume`/`xTaskResumeFromISR` 恢复，没有超时。`vTaskDelay(n)` 是相对延时，实际周期 = 执行时间 + n；`vTaskDelayUntil(&last, period)` 是绝对周期，唤醒时刻固定在周期边界，执行耗时可被吸收（只要不超过 period），所以周期任务要用后者。`vTaskDelay(0)` 只让出同优先级任务。任务被删除后 TCB 与栈由空闲任务回收，之后不能再用该句柄。

**Q：抢占、时间片与 PendSV 是什么关系？**
A：`configUSE_PREEMPTION=1` 时高优先级任务一旦就绪就抢占当前任务；`configUSE_TIME_SLICING=1` 时同优先级任务每个 tick 轮转一次。Cortex-M 上任务切换由最低优先级的 PendSV 异常完成：SysTick 产生 tick、必要时挂起 PendSV，异常入口硬件压入 R0–R3、R12、LR、PC、xPSR，PendSV 再保存 R4–R11 并切换 PSP；一次切换约 1–2 µs（72 MHz，含 Flash 等待）。中断用 MSP，任务用 PSP，所以启动文件的主栈不能因为“任务有栈”就缩得很小。

**Q：二值信号量和互斥量有什么区别？为什么不能拿二值信号量当锁？**
A：二值信号量只有 0/1，用于事件通知或同步，没有所有者，任何任务或中断都能 Give，也不做优先级继承；互斥量有所有者，Take 后只有持有者能 Give，等待时内核做优先级继承（递归互斥量允许同一任务多次 Take）。用二值信号量当锁，拿不到优先级继承，中优先级任务可以抢占持锁的低优先级任务，造成无界优先级翻转；另外无关任务误 Give 会直接破坏互斥语义。

**Q：优先级翻转是什么？优先级继承怎么缓解？能消除吗？**
A：低优先级任务 L 持锁，高优先级任务 H 等锁，中优先级任务 M 抢占 L，导致 L 无法释放锁、H 被 M 的运行时拖延；若 M 不断出现，H 的等待时间没有上界。优先级继承：H 因取互斥量阻塞时，持有者 L 临时提升到 H 的优先级，M 无法抢占，L 释放后恢复；继承可传递。它解决“中优先级插队”，不能让持锁者跑得更快，也不能解决死锁。1997 年火星探路者就因优先级翻转触发看门狗复位，最终靠远程启用优先级继承解决。

**Q：ISR 里怎么调用 FreeRTOS API？为什么中断优先级有上限？**
A：ISR 里只能用 `FromISR` 版本：定义 `BaseType_t xHigherPriorityTaskWoken = pdFALSE;`，传给 `xQueueSendFromISR`、`xSemaphoreGiveFromISR`、`vTaskNotifyGiveFromISR`，ISR 末尾调用 `portYIELD_FROM_ISR(xHigherPriorityTaskWoken)`。FreeRTOS 用 `BASEPRI` 屏蔽“数值 ≥ `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY`”的中断来保护内核临界区；数值 0–4 的中断更紧急、不被屏蔽，若在其中调用 API 会破坏内核数据，`configASSERT` 会拦下。因此调用 API 的中断优先级数值必须 ≥5（本配置），NVIC 分组必须是 4 位抢占。

**Q：任务栈怎么估算？栈溢出怎么发现和定位？**
A：栈要装下：异常自动压栈 8 字 + PendSV 保存 8 字、调用链、局部变量、`printf`/`vsnprintf` 缓冲、浮点临时空间。F1 上几行运算的任务约 128–192 字，调用 `printf` 的日志任务 384–512 字，带浮点或深调用链再加；栈以字为单位（256 字 = 1 KB）。大数组不要放局部变量，递归与 `malloc` 也吃栈。检测：`configCHECK_FOR_STACK_OVERFLOW=2` 加 `vApplicationStackOverflowHook`；`uxTaskGetStackHighWaterMark` 看历史最小剩余，低于 20–30 字就加；溢出会踩坏相邻 TCB/堆，表现为随机 HardFault，必须靠压测覆盖极端分支。

**Q：`heap_1` 到 `heap_5` 有什么区别？动态创建失败怎么办？**
A：`heap_1` 只分配不释放，最简单确定；`heap_2` 最佳适配、支持释放但不合并，长期运行易碎片；`heap_3` 包装标准 `malloc/free`，依赖 C 库线程安全；`heap_4` 首次适配 + 相邻块合并，通用首选；`heap_5` 在 `heap_4` 基础上支持多段不连续内存（外部 SRAM）。`xTaskCreate`/`xQueueCreate` 失败要查返回值，`configUSE_MALLOC_FAILED_HOOK=1` 时进入 `vApplicationMallocFailedHook`；用 `xPortGetFreeHeapSize`/`xPortGetMinimumEverFreeHeapSize` 观测。高可靠场景用 `configSUPPORT_STATIC_ALLOCATION=1` 与 `xTaskCreateStatic`/`xQueueCreateStatic`，消除碎片与分配失败。

**Q：事件组和任务通知怎么选？为什么在 ISR 里置事件位比较麻烦？**
A：事件组用 32 位（实际可用 24 位）表示事件位，任务可等“任意位”或“所有位”，适合“WiFi 连上且 GPS 定位再上报”这类多条件会合与一对多广播；任务通知是每任务自带的 32 位值/计数，直达单个任务，省 RAM、更快（官方量级约快 45%），适合“ISR → 单任务”。限制是通知只有一个接收者、不能广播。`xEventGroupSetBitsFromISR` 要走定时器守护任务（`configUSE_TIMERS=1`），所以 ISR 里更常见的做法是 Give 信号量/发通知，由任务去置事件位。

**Q：多个任务共享 I2C 总线、或要传递大块数据，怎么设计？**
A：共享外设用互斥量包住整次事务，临界区尽量短，不在持锁时做整屏刷新、Flash 擦写或网络等待；嵌套加锁保持全局固定顺序。大块数据不要用队列复制多份：传指针并约定生命周期（静态缓冲、双缓冲、环形缓冲 + 就绪队列），或者用流缓冲/任务通知 + DMA；队列长度按峰值积压与消费速率算，并明确“满时阻塞、丢最旧还是背压”。能用消息传递表达的所有权，就不要共享可变状态。

**一句话记住**

- 阻塞让出 CPU、就绪即抢占、同优先级按 tick 轮转；周期任务用 `vTaskDelayUntil`。
- 队列复制传数据，信号量做事件，互斥量做锁（带继承），事件组等组合条件，任务通知直达单任务。
- 二值信号量没有所有者、不能当锁；优先级继承只缓解翻转，不解决死锁。
- ISR 用 `FromISR` + `pxHigherPriorityTaskWoken` + `portYIELD_FROM_ISR`，调用 API 的中断优先级数值必须 ≥ `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY`。
- 栈按字算、大数组别放局部；高水位低于 20–30 字就加；F1 上 8 KB 堆跑 5–6 个任务要实测最低余量。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 任务一个都不跑 | 忘了 `vTaskStartScheduler()`；`xTaskCreate` 失败未检查；栈参数按字节传导致堆耗尽 | 检查 `xTaskCreate` 返回值与堆余量；栈深度按**字**传（256 = 1 KB） |
| 启动即 HardFault | 中断优先级为 0–4 却调用 `FromISR` API；NVIC 分组不是 4；栈太小或溢出 | 把调用 API 的中断设为 ≥5；`NVIC_PriorityGroupConfig(NVIC_PriorityGroup_4)`；开 `configASSERT` 与溢出检测 |
| `configASSERT` 触发 | 中断优先级非法；`configMAX_SYSCALL_INTERRUPT_PRIORITY` 写错；堆初始化失败 | 核对 `configPRIO_BITS`、`configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY` 与 ISR 的 NVIC 值 |
| 周期任务周期变长/漂移 | 用 `vTaskDelay` 做周期；日志阻塞；被高优先级挤占 | 改用 `vTaskDelayUntil`；把慢日志移出控制任务；核算 CPU 利用率 |
| 队列满丢数据或发送阻塞 | 消费慢于生产；队列长度太小；发送超时设为 `portMAX_DELAY` 卡死生产者 | 按峰值速率设队列长度；使用“满则丢最旧”策略；监控 `uxQueueMessagesWaiting` |
| 串口日志错乱 | 多任务同时 `printf`；ISR 里打印；newlib 非重入 | 用互斥量包 `printf`，或 `vsnprintf` 后整段发送；ISR 只入队/通知；必要时开 `configUSE_NEWLIB_REENTRANT` |
| 随机 HardFault、跑一阵就崩 | 任务栈溢出破坏相邻 TCB/堆；局部大数组；`printf`/浮点吃栈 | 开 `configCHECK_FOR_STACK_OVERFLOW=2`；看 `uxTaskGetStackHighWaterMark`；加大栈/改静态缓冲 |
| 事件/通知收不到 | 中断里用了非 `FromISR` 版本；忘记 `portYIELD_FROM_ISR`；位被提前清除；通知只有一个接收者 | 检查 `FromISR` 与 `xHigherPriorityTaskWoken`；核对清除位逻辑；多接收者改用事件组/队列 |
| 只在中断相关场景偶发 HardFault 或数据错乱 | 调用 `FromISR` API 的中断优先级数值小于 `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY`；NVIC 分组不是 4 位抢占 | 把调用 API 的中断设为 ≥5；启动时设 `NVIC_PRIORITYGROUP_4`；开 `configASSERT` 让 `vPortValidateInterruptPriority` 拦下 |
| 运行几小时后 `xTaskCreate`/`xQueueCreate` 开始失败 | 反复动态创建/删除导致堆碎片；栈或队列把 8 KB 堆吃满；删除后空闲任务没机会回收 | 改用 `heap_4` 并监控最低堆余量；启动时一次性创建；减少运行中 create/delete；高可靠改静态分配 |
| 一开 `configASSERT` 就停在 `vPortValidateInterruptPriority` | 中断优先级数值过小，或 `configPRIO_BITS`/`configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY` 与芯片不符 | 核对 4 位优先级、`configMAX_SYSCALL_INTERRUPT_PRIORITY` 的移位写法与 NVIC 里的实际值；不要用默认优先级 0 的中断调 API |

### 排错命令与定位步骤

1. **任务、栈与堆先做一次“体检”**：`xTaskCreate` 与 `xQueueCreate` 都检查返回值；启动前打印堆余量。若 `vTaskStartScheduler()` 返回了，通常是空闲任务创建失败（堆不够）或 `configASSERT` 触发，而不是“调度器懒得跑”。运行起来后，在低优先级任务里每 5 s 打印栈高水位与堆余量；高水位（历史最小剩余栈，单位字）低于 20–30 字就应加栈，`heap_min` 长期贴着 0 说明堆余量不足。

   ```c
   /* 启动前自检：把原来的 xTaskCreate 改成接收返回值，并打印堆余量（放在 vTaskStartScheduler 之前） */
   BaseType_t ok = xTaskCreate(vSensorTask, "sensor", 256, NULL, 3, NULL);
   printf("sensor create=%ld heap_free=%u\r\n", (long)ok, (unsigned)xPortGetFreeHeapSize());
   if (ok != pdPASS) {
       printf("heap too small or stack too large\r\n");
       for (;;) { }
   }
   ```

   期望看到 `sensor create=1 heap_free=...`（数值随任务数减少）。若 `create=0`，先核对栈参数单位是**字**不是字节（256 字 = 1 KB），再看 8 KB 堆是否被前面的任务/队列吃满。

   ```c
   /* 放在 uplink 任务里（已有互斥量保护 printf），每 5 s 打印一次 */
   printf("[stat] sensor_hwm=%u uplink_hwm=%u heap_free=%u heap_min=%u\r\n",
          (unsigned)uxTaskGetStackHighWaterMark(xSensorTask),
          (unsigned)uxTaskGetStackHighWaterMark(NULL),
          (unsigned)xPortGetFreeHeapSize(),
          (unsigned)xPortGetMinimumEverFreeHeapSize());
   ```

   期望：`[stat] sensor_hwm=... uplink_hwm=... heap_free=... heap_min=...`；`sensor_hwm` 与 `uplink_hwm` 明显大于 30，`heap_min` 大于 0 且有余量。数值在各编译优化等级下会变，改优化选项后要重测。

2. **打开钩子与 `configASSERT`，把“随机崩”变成“有名字的崩”**：`configCHECK_FOR_STACK_OVERFLOW=2`、`configUSE_MALLOC_FAILED_HOOK=1`、`configASSERT` 全部打开；钩子里先 `__disable_irq()` 再打印任务名/文件/行号并点灯，配合 `-Og -g` 与 `arm-none-eabi-addr2line -e build/app.elf <PC>` 定位。`configASSERT` 触发时先看是不是中断优先级问题，不要急着重刷固件。

3. **核对中断优先级与内核异常优先级**：用 GDB 连接目标，读 NVIC 与外设的优先级寄存器，确认调用 `FromISR` API 的中断数值 ≥5、PendSV 与 SysTick 处于最低优先级。

   ```text
   (gdb) p/x NVIC->IP[6]     # EXTI0（IRQ 6）优先级字节，期望 0x60（优先级 6）
   (gdb) p/x SCB->SHP[10]    # PendSV，期望 0xF0（最低）
   (gdb) p/x SCB->SHP[11]    # SysTick，期望 0xF0（最低）
   ```

   若 EXTI0 显示 `0x30`（优先级 3），它就在 `BASEPRI` 屏蔽范围之外，调用 `FromISR` API 会让内核临界区失效；把 `NVIC_SetPriority(EXTI0_IRQn, 6)` 改回即可。

4. **看清任务状态与 CPU 占用**：打开 `configUSE_TRACE_FACILITY=1` 与 `configUSE_STATS_FORMATTING_FUNCTIONS=1`，在低优先级任务里偶尔调用 `vTaskList`（不要在 ISR，也不要每 100 ms 调）；需要时间线时用 SEGGER SystemView 或 Percepio Tracealyzer 抓调度轨迹，没有 trace 时用“任务入口拉高 GPIO、退出拉低 + 示波器”测周期与执行时间。

   ```c
   /* 需要一个 >= 512 字节的缓冲；调用本身耗时，放低优先级任务里偶尔执行 */
   char buf[512];
   vTaskList(buf);
   printf("Name      State Priority Stack Num\r\n%s", buf);
   ```

   期望表格中 `sensor` 处于 `B`（阻塞）或 `R`（就绪），`Stack` 列是剩余栈字数；若某任务长期 `R` 且高优先级，检查它是否在忙等或死循环。

5. **HardFault 现场先分“任务栈”还是“中断栈”**：GDB 里看 `$lr`（`EXC_RETURN`）：`0xFFFFFFFD` 表示线程模式用 PSP，故障在任务里，重点查任务栈高水位与野指针；`0xFFFFFFF1`/`0xFFFFFFF9` 表示处理模式/线程 MSP，重点查 MSP 是否被中断嵌套压穿。读 `$psp` 处的 8 个字即可拿到 R0–R3、R12、LR、PC、xPSR，再用 `addr2line` 对 PC；完整 `CFSR/HFSR/BFAR` 分析见第 8 章。

### 工程实践建议

- **优先级先画表再写代码**：控制在 4–6 级，硬实时控制/中断下半部最高，通信与处理居中，显示/日志最低；高优先级任务要短、少阻塞，不要“每个任务一个优先级”。把优先级宏定义在头文件里，评审时一起看。
- **中断只做搬运**：入队、Give、发通知、置位，然后尽快返回；需要解析、浮点或 `printf` 的一律丢给任务。ISR 里用到 RTOS API 就坚持 `FromISR` + `woken` + `portYIELD_FROM_ISR` 三件套。
- **共享资源用互斥量，固定加锁顺序**：临界区只包真正共享的访问，不在持锁时做整屏刷新、Flash 擦写、`printf` 或等网络；能用队列传数据就不要共享状态；嵌套锁统一顺序，必要时 `xSemaphoreTake` 带超时并记录失败。
- **栈做预算表**：每个任务写“调用链 + 局部变量 + printf/浮点”的估算，开发期打印高水位，发布前做长稳与极端分支压测；大数组改静态/全局；主栈 MSP（中断用）单独留足，不能因为任务有栈就缩到 256 字节。
- **动态内存能少则少**：启动时一次性创建任务与队列，运行期不反复 create/delete；用 `heap_4` 并监控 `xPortGetMinimumEverFreeHeapSize`；高可靠产品用静态分配，把分配失败变成编译期/启动期可发现的问题。
- **日志与监控要可运营**：统一日志接口，多任务用互斥量或队列串行化；关键事件带 tick 时间戳；用 `vApplicationIdleHook` 统计空闲比例估算 CPU 负载；`configASSERT` 与溢出钩子在测试版保留并上报，不要只点灯。
- **看门狗与 RTOS 配合**：不要在高优先级任务里无脑喂狗；让守护任务检查多个关键任务的心跳（如采集、上报各自更新时间戳），都新鲜才喂；喂狗任务自身优先级要独立，避免被饿死或误判。
- **配置纳入版本管理**：`FreeRTOSConfig.h` 与启动文件一起 review，记录 tick 频率、堆大小、优先级位数、`configMAX_SYSCALL_INTERRUPT_PRIORITY`、是否开溢出检测；启动日志打印版本与关键配置，现场问题才有据可查。

## 实战小任务

**目标（约 30 分钟）**：跑通 5 任务示例，亲手复现优先级翻转（3 ms 对 13 ms）、按键通知与事件组、栈溢出钩子和中断优先级 `configASSERT`，并产出一份“现象 → 根因 → 修复”记录。

**准备**：STM32F103C8 最小系统板（20 KB RAM）、USB-TTL（PA9=TX）、PA0 按键（按下接地）、PB13 LED（低电平点亮；板载 PC13 灯需改代码）、FreeRTOS V10.x 源码（ARM_CM3 移植、`heap_4.c`）与第 7 章的 `FreeRTOSConfig.h`。

**步骤**：

1. **跑通 5 任务示例**：按本章配置建工程，`main.c` 里创建 `sensor`/`process`/`uplink`/`cmd`/`led` 五个任务。烧录后串口应打印 `embedded-07 FreeRTOS demo`，随后每 100 ms 一行 `[uplink]`、每 5 s 一行 `[stack]`。确认 `t=` 每次递增 100 ms（不是 100 + 执行时间），说明 `vTaskDelayUntil` 生效。
2. **按键通知 + 事件组**：按下 PA0，串口应出现 `[cmd] button -> EVT_BUTTON` 与 `[led] button event`，LED 在 500 ms 超时前提前翻转；若没有反应，先查 EXTI0 优先级是否为 6、AFIO 时钟是否打开、按键是否真的接地。
3. **复现优先级翻转**：换用 `inversion_demo.c`，先以 `-DUSE_MUTEX=1` 编译烧录，记录 `[H] got lock, wait=...`；再以 `-DUSE_MUTEX=0` 编译烧录，对比两条 `wait`。预期互斥量约 3 ms、二值信号量约 13 ms（受 tick 对齐影响可能差 1 ms）；若差别不明显，检查是否漏了 `-DUSE_MUTEX=0` 或任务优先级设反。
4. **制造一次栈溢出**：把 `xTaskCreate(vUplinkTask, "uplink", 512, NULL, 2, NULL)` 的栈改成 `128`，烧录后预期触发 `STACK OVERFLOW: uplink` 并停住；记录任务名后改回 512，观察 `[stack] uplink=...` 的高水位。
5. **触发一次中断优先级断言**：把 `NVIC_SetPriority(EXTI0_IRQn, 6)` 改成 `3`（0–4 级不得调用 `FromISR` API），烧录后按下按键，预期触发 `ASSERT .../port.c:...`；改回 6，确认按键恢复正常。

**预期输出**（节选，数值随环境变化）：

```text
embedded-07 FreeRTOS demo
[uplink] t=0ms raw=2044 filt=2044
[uplink] t=100ms raw=2450 filt=2094
...
[uplink] t=5000ms raw=3754 filt=2730
[stack] sensor=183 process=186 uplink=341
```

```text
# USE_MUTEX=1（互斥量，优先级继承）
lock = mutex (priority inheritance)
[H] got lock, wait=3ms
[M] done (prio2)
[L] released (prio1)

# USE_MUTEX=0（二值信号量，无继承）
lock = binary semaphore (no inheritance)
[M] done (prio2)
[H] got lock, wait=13ms
[L] released (prio1)
```

```text
STACK OVERFLOW: uplink
# 或（步骤 5，文件与行号依 FreeRTOS 版本而异）
ASSERT .../port.c:...
```

**验收标准**：

- 5 个任务全部运行，`[uplink]` 周期稳定在 100 ms 量级；`[stack]` 各任务高水位均大于 20 字；
- 按键能唤醒 `cmd` 与 `led`，两行日志都出现，LED 提前翻转；
- 两种锁的 `wait` 差异可复现，你能用“中优先级抢占持锁低优先级任务”解释 3 ms 与 13 ms；
- 改小栈能稳定触发 `STACK OVERFLOW: uplink`，改回后高水位正常；
- 把 EXTI0 优先级改成 3 能触发 `ASSERT`，改回 6 恢复，并能说出 `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY` 的作用；
- 提交一份包含“现象 / 根因 / 修复 / 如何验证”的排错记录（至少 3 条）。

**扩展**：用 SEGGER SystemView 抓一次调度轨迹，标出抢占与阻塞点；打开 `vTaskList` 对比各任务状态；给日志任务加互斥量，比较“直接 `printf`”与“`vsnprintf` 后整段发送”的差别；给采集与上报加心跳，让守护任务“都新鲜才喂狗”；把 tickless idle 放到低功耗版本再评估。

## 本章小结

- 裸机适合任务少、时序固定的场景；多事件、多周期与阻塞并存时，RTOS 用抢占和阻塞让出 CPU 解耦，代价是栈、TCB、内核堆与优先级设计，且不会自动保证实时。
- 任务分运行/就绪/阻塞/挂起四态；阻塞可带超时、挂起只能显式恢复；周期任务用 `vTaskDelayUntil` 以免累积漂移；删除任务后由空闲任务回收 TCB 与栈。
- 队列复制传数据，二值/计数信号量做事件与计数，互斥量带优先级继承，递归互斥量支持嵌套，事件组等组合条件，任务通知是 ISR 到单任务的轻量直达。
- 优先级翻转源于中优先级任务拖住持锁的低优先级任务；互斥量的继承可把等待从 14 ms 压到 3 ms 量级，二值信号量没有继承、不能当锁，继承也不解决死锁。
- ISR 只能用 `FromISR` API，用 `pxHigherPriorityTaskWoken` + `portYIELD_FROM_ISR` 触发切换；调用 API 的中断优先级数值必须 ≥ `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY`，NVIC 分组为 4 位抢占。
- 栈按字分配，溢出检测与高水位是开发期必备；堆有 `heap_1..5`，`heap_4` 是通用首选，F1 上 8 KB 堆 + 1 KB MSP 可支撑 5–6 个任务，动态创建要查返回值并监控最低余量。

## 动手练习与思考题

1. **CPU 利用率与周期**：三个周期任务 A（周期 10 ms、执行 2 ms）、B（20 ms、3 ms）、C（50 ms、8 ms），均用 `vTaskDelayUntil`，优先级 A > B > C。求 CPU 利用率；若三者在 t=0 同时就绪，C 的最坏响应时间是多少？若 C 改用 `vTaskDelay(20)`（执行仍 8 ms），周期变成多少，一分钟后少跑多少次？

<details>
<summary>参考答案与解题思路</summary>

利用率 51%。t=0 同时就绪：A 0–2 ms，B 2–5 ms，C 5–13 ms；A 在 10 ms 再次就绪并抢占 C，A 10–12 ms，C 12–15 ms 完成，最坏响应约 15 ms（8 + A 的 4 + B 的 3）。若 C 用 `vTaskDelay(20)`（执行 8 ms），周期 28 ms，一分钟约 2143 次；若本意是 50 ms，`vTaskDelay(50)` 得 58 ms，约 1034 次，比 1200 次少约 166 次。`vTaskDelay` 实际周期 = 执行 + 延时，执行越久漂移越大。

</details>

2. **原语选择**：为下列场景选择最合适的 FreeRTOS 机制并说明理由：① 按键 EXTI 中断通知一个处理任务；② 三个任务共享同一路 I2C 读传感器；③ 采集任务把 10 Hz 样本交给日志任务，日志任务偶尔会慢；④ 等“WiFi 已连接且 GPS 已定位”两个条件同时满足后开始上报；⑤ 任务 A 调用库函数 `foo()`，`foo()` 内部又会对同一把锁加锁。写出关键 API。

<details>
<summary>参考答案与解题思路</summary>

① 任务通知：`vTaskNotifyGiveFromISR` + `ulTaskNotifyTake`（或二值信号量）。② 互斥量：`xSemaphoreCreateMutex` + `Take/Give`，有所有权与优先级继承；不能拿二值信号量当锁。③ 队列：`xQueueCreate(长度, sizeof(sample_t))` + `Send/Receive`，长度按峰值积压设，满时丢最旧或阻塞。④ 事件组：`xEventGroupCreate`，两个任务分别 `SetBits`，上报任务 `xEventGroupWaitBits(..., pdTRUE, pdTRUE, timeout)` 等所有位；中断里置位需 `configUSE_TIMERS=1` 与 `xEventGroupSetBitsFromISR`，可改由任务转发。⑤ 递归互斥量：`xSemaphoreCreateRecursiveMutex`，外层与库函数都用 `TakeRecursive/GiveRecursive`；普通互斥量嵌套会自我死锁。

</details>

3. **优先级翻转计算**：L（优先级 1）在 t=0 取锁，临界区需 6 ms；H（优先级 3）在 t=1 就绪并等锁；M（优先级 2）在 t=2 就绪并忙 20 ms。分别求无继承和有继承时 H 的等待时间，以及 M 何时结束。若 L 在持锁期间又去取另一把被 H 持有的锁，会发生什么？如何避免？

<details>
<summary>参考答案与解题思路</summary>

无继承：L 0–2 ms 运行 2 ms（剩 4 ms）；M 2–22 ms 运行 20 ms；L 22–26 ms 补完并释放；H 从 t=1 等到 t=26，等待 25 ms。有继承：H 在 t=1 阻塞时 L 继承优先级 3，M 在 t=2 无法抢占；L 1–6 ms 补完，t=6 释放；H 在 t=6 运行，等待 5 ms；M 随后运行 20 ms，约 t=26 结束。继承把等待从 25 ms 压到 5 ms，但 M 的耗时只是被推后。

若 L 持锁期间又取 H 持有的锁：双方互等形成死锁，继承无法打破循环。避免：固定加锁顺序、不嵌套不同锁、持锁时不调用可能取锁的回调、必要时带超时 Take；更好的架构是每个共享资源只由一个任务负责，其他任务用队列请求。

</details>

4. **栈与 RAM 预算**：F1（20 KB RAM）上跑 5 个任务：sensor 256 字、process 256 字、uplink 512 字、cmd 256 字、led 128 字，另有两个队列（8×2 B、4×4 B）、一个互斥量、一个事件组；`configMINIMAL_STACK_SIZE=128`，`configTOTAL_HEAP_SIZE=8 KB`。估算 FreeRTOS 堆是否够用；若 uplink 的高水位只剩 12 字，怎么办？为什么启动文件的 `Stack_Size` 不能改小到 256 字节？

<details>
<summary>参考答案与解题思路</summary>

任务栈 $(256+256+512+256+128) \times 4 = 5632$ 字节；空闲任务 512 字节；6 个 TCB 约 600 字节；两个队列约 200 字节；互斥量与事件组约 150 字节；合计约 7100 字节，8 KB 基本够用但只剩约 1 KB，需用 `xPortGetMinimumEverFreeHeapSize` 实测，加栈或加队列就要提到 10 KB 或改静态分配。

uplink 高水位 12 字（48 字节）已接近耗尽：把其栈从 512 字加到 640 字，或改用更省栈的输出；堆不够时优先静态分配或把大缓冲移出内核堆。

启动文件的 `Stack_Size` 是主栈 MSP，中断、启动代码与 PendSV/SysTick 都用它；任务用 PSP，任务栈再大也替代不了 MSP。缩到 256 字节遇多层中断嵌套极易压穿，表现为随机 HardFault；F1 上保持 1 KB 或更大，按最坏中断嵌套核算。

</details>
