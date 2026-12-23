---
category: 编程开发实战
date: 2026-12-05
draft: false
series: embedded
series_order: 5
series_title: 嵌入式开发入门
tags: [嵌入式, 单片机]
title: 嵌入式 05 · RTOS 实时系统
---

## 本篇你要学会

- 说清裸机大循环在什么情况下会力不从心，以及"硬实时"和"软实时"的真正含义。
- 用 FreeRTOS 创建任务，用队列在任务间传数据，用信号量响应中断，用互斥量保护共享外设。
- 复现优先级翻转，理解互斥量的优先级继承为什么能缓解它。
- 读懂 FreeRTOS 的内存分配方案，配置栈溢出检测并定位栈不够用的任务。
- 知道中断与任务之间调用 API 的边界。

## 大循环的极限在哪里

上一章我们轮流访问了串口、I2C 传感器和 SPI 屏幕，做法通常是 `while (1)` 里依次调用。设备少、逻辑简单时这样最直接，但有两件事会迅速让代码失控。其一是**阻塞**：整屏刷新一次可能要二三十毫秒，这段时间里按键没人管，紧急事件也被拖后。其二是**时序耦合**：每个功能都要求"每 10 ms 做一次"，你只能把它们塞进同一个节拍，稍微加一个耗时操作，所有周期全部失准。

当然可以改用状态机加时间片，但状态会越拆越多，一个业务流程被切碎在十几个 `if` 里，维护成本飞涨。实时操作系统（Real-Time Operating System, RTOS）换了个角度：把每个业务流程写成一个独立的"任务"，每个任务看起来都像在独占 CPU；谁该运行由调度器决定，任务卡在等数据、等延时上时会把 CPU 让给别人。裸机并没有过时，几十行就能写完的温控器用 RTOS 反而更重，判断标准是"并发逻辑是否已经多到互相妨碍"。

## 实时不是快，是准时

"实时"在嵌入式里的定义和日常语义不同：系统必须在规定的时间内给出正确结果，快慢本身不是目的。硬实时（Hard Real-Time）指错过截止时间就构成失败，比如安全气囊的触发、电机过流切断、飞控的姿态环；软实时（Soft Real-Time）错过只影响体验，比如屏幕刷新、温湿度上报、日志打印。介于两者之间的还有固实时（Firm Real-Time）：偶尔错过不要紧，但迟到的结果已经没价值，直接丢弃。

RTOS 的卖点是**确定性**：调度延迟、中断响应时间、任务切换时间都有确定的上界，而不像通用操作系统那样会突然被大量后台任务或页面换入换出拖住。FreeRTOS 是 MIT 许可的开源 RTOS，内核精简、可裁剪，支持 Cortex-M 全系列。它用 SysTick 产生周期性的节拍（Tick），默认每 1 ms 一次，`configTICK_RATE_HZ` 设成 1000 就是 1 kHz；所有以毫秒为单位的延时都换算成节拍数。

## 任务与调度：每个函数都有自己的一辈子

任务是一个永不返回的函数，原型固定为 `void vTaskFunction(void *pvParameters)`。它创建后处于就绪或阻塞状态，调度器在就绪任务里挑优先级最高的运行；如果几个最高优先级相同，就在每个节拍轮流执行（时间片轮转，受 `configUSE_TIME_SLICING` 控制）。FreeRTOS 的优先级数值**越大越高**，`configMAX_PRIORITIES` 定义上限，0 留给空闲任务（Idle Task），自己的任务一般从 1 开始用。

```c
#include "main.h"
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include <stdio.h>

typedef struct {
    uint32_t tick;
    uint16_t adc;
} sample_t;

static QueueHandle_t sample_q;

static void producer_task(void *arg)
{
    sample_t s;
    TickType_t last = xTaskGetTickCount();
    for (;;) {
        s.tick = xTaskGetTickCount();
        s.adc  = (uint16_t)(s.tick & 0x0FFFU);   /* 占位数据，实际换成 ADC 读取 */
        xQueueSend(sample_q, &s, portMAX_DELAY);
        xTaskDelayUntil(&last, pdMS_TO_TICKS(100));   /* 严格每 100 ms 一次 */
    }
}

static void consumer_task(void *arg)
{
    sample_t s;
    for (;;) {
        if (xQueueReceive(sample_q, &s, portMAX_DELAY) == pdTRUE) {
            printf("tick=%lu adc=%u\r\n", (unsigned long)s.tick, s.adc);
        }
    }
}

int main(void)
{
    HAL_Init();
    SystemClock_Config();

    sample_q = xQueueCreate(8, sizeof(sample_t));   /* 长度 8 项的队列 */
    configASSERT(sample_q != NULL);

    xTaskCreate(producer_task, "adc", 128, NULL, 2, NULL);   /* 128 字 = 512 字节 */
    xTaskCreate(consumer_task, "log", 256, NULL, 1, NULL);
    vTaskStartScheduler();                          /* 调度器接管，一般不再返回 */
    for (;;) { }
}
```

这里有三个容易忽略的细节。第一，`xTaskCreate` 的栈深度单位是**字**而不是字节，Cortex-M 上 1 字等于 4 字节，128 字只有 512 字节，写复杂函数时很容易不够。第二，周期任务用 `xTaskDelayUntil` 而不是 `vTaskDelay`：前者以固定时刻为基准，执行耗时不会累积成漂移；后者是"从现在起睡多久"。第三，消费者任务里的 `printf` 是阻塞的，115200 波特率下几十个字符就要几毫秒，生产频率一高就会积压，实际项目应改用 DMA 加缓冲区。

## 队列、信号量与互斥量

裸机里任务之间靠全局变量联络，RTOS 下全局变量会引出竞争，官方给出的正路是这几种"通信对象"：

| 用途 | 创建 | 发送或释放 | 接收或获取 |
| --- | --- | --- | --- |
| 队列 | `xQueueCreate` | `xQueueSend` / `xQueueSendFromISR` | `xQueueReceive` / `xQueueReceiveFromISR` |
| 二值信号量 | `xSemaphoreCreateBinary` | `xSemaphoreGive` / `xSemaphoreGiveFromISR` | `xSemaphoreTake` |
| 计数信号量 | `xSemaphoreCreateCounting` | `xSemaphoreGive` / `xSemaphoreGiveFromISR` | `xSemaphoreTake` |
| 互斥量 | `xSemaphoreCreateMutex` | `xSemaphoreGive` | `xSemaphoreTake` |

队列把数据**拷贝**进队列再拷贝出来，传的是值不是指针，天然避免了生命周期问题；通信超时用 `portMAX_DELAY` 表示一直等，数字 0 表示不等立即返回。信号量不带数据，只表示"资源可用"或"事件发生"：二值信号量适合中断通知任务，计数信号量适合统计多个事件或管理多个同类资源。互斥量（Mutex）长相和信号量一样，但它有"拥有者"，只能由获取它的任务释放，并且带优先级继承。

中断里必须用带 `FromISR` 后缀的接口，并处理"是否需要切换任务"的标志：

```c
static SemaphoreHandle_t key_sem;

void HAL_GPIO_EXTI_Callback(uint16_t GPIO_Pin)     /* 在中断上下文里执行 */
{
    if (GPIO_Pin == GPIO_PIN_0) {
        BaseType_t woken = pdFALSE;
        xSemaphoreGiveFromISR(key_sem, &woken);    /* 通知任务，而不是直接干活 */
        portYIELD_FROM_ISR(woken);                 /* 若有更高优先级任务被唤醒，切换 */
    }
}

static void key_task(void *arg)
{
    for (;;) {
        if (xSemaphoreTake(key_sem, portMAX_DELAY) == pdTRUE) {
            handle_key();                          /* 耗时逻辑放在任务里 */
        }
    }
}
```

把中断处理压缩到"取数据、发通知"这几十个周期，剩下的按键消抖、界面切换都丢给 `key_task`，这就是嵌入式里常说的"中断上半部、任务下半部"。用 `FromISR` 的 ISR，其 NVIC 优先级数值不能小于 `configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY`（即抢占优先级要足够低），否则会破坏内核临界区，这是 Cortex-M 上特有的坑。

## 优先级翻转：低优先级挡住了高优先级

设想三个任务：低优先级 L 持有 I2C 总线互斥量，正在读写传感器；高优先级 H 突然就绪，也来要总线；中优先级 M 平时无关紧要，但这时就绪了。H 抢占了 L，随后因等总线进入阻塞；L 本该立刻继续跑完释放资源，可 M 的优先级高于 L，调度器先跑 M。于是 H 只能等 L，L 只能等 M 跑完，一个中优先级的普通任务间接拖住了最高优先级的任务，这就是优先级翻转（Priority Inversion），严重时会导致高优先级任务的截止时间完全失控。

FreeRTOS 的互斥量实现了优先级继承（Priority Inheritance）：当 H 因等锁而阻塞时，持有者 L 临时继承 H 的优先级，从而能越过 M 先执行，释放锁后恢复原优先级，H 随即被唤醒。注意两点：只对互斥量生效，二值信号量没有拥有者，谈不上继承；继承只缩短阻塞时间，并不消除问题，多个互斥量之间的嵌套还可能变成死锁，所以规则是**锁住的时间越短越好、尽量不嵌套、获取锁时给超时**。共享的 I2C 总线是典型场景，用一个互斥量保护它：`xSemaphoreTake(bus_lock, pdMS_TO_TICKS(50))` 成功后再访问，最后一定 `xSemaphoreGive`。

## 内存管理与栈溢出

FreeRTOS 里的对象（任务控制块、任务栈、队列缓冲）默认都从它自己的堆里分配，总大小由 `configTOTAL_HEAP_SIZE` 决定，源码里有 `heap_1.c` 到 `heap_5.c` 五种实现：`heap_1` 只分配不释放，最简单最确定；`heap_4` 按首次适配分配并把相邻空闲块合并，是最常用的选择；`heap_5` 在它基础上支持多段不连续内存；`heap_3` 直接包装 C 库的 `malloc`/`free`。如果选用了 `heap_4` 却发现创建任务失败，先看 `configTOTAL_HEAP_SIZE` 是否太小，再看 `xTaskCreate` 的返回值——它失败时不会报错，只是任务没建起来。对内存要求特别严格的项目可以开启静态分配，用 `xTaskCreateStatic` 把栈和任务控制块放在编译期确定的位置。

栈溢出是 RTOS 里最难查的一类问题：现象是别的任务突然不跑、串口输出怪字符，甚至直接进 HardFault，真正的原因却是某个任务栈写穿了，踩到了堆上的邻居。开发阶段一定要打开检测：

```c
/* FreeRTOSConfig.h 片段，适用于 FreeRTOS 10.x / 11.x 内核 */
#define configUSE_PREEMPTION            1
#define configUSE_TIME_SLICING          1
#define configTICK_RATE_HZ              1000
#define configMAX_PRIORITIES            7
#define configMINIMAL_STACK_SIZE        128
#define configTOTAL_HEAP_SIZE           (12 * 1024)
#define configCHECK_FOR_STACK_OVERFLOW  2    /* 2：检查栈底图案是否被改写 */
#define configUSE_MUTEXES               1
```

打开检测后，每个任务切换时内核会看栈指针是否越界、栈底预设的 0xA5 图案是否被破坏，发现异常就调用钩子函数。钩子要用最短的路径报告任务名并停机，别再执行普通业务：

```c
void vApplicationStackOverflowHook(TaskHandle_t xTask, char *pcTaskName)
{
    (void)xTask;
    taskDISABLE_INTERRUPTS();
    printf("stack overflow: %s\r\n", pcTaskName);   /* 仅作应急，别在此调用 RTOS API */
    for (;;) { }
}
```

平时也可以主动体检：`uxTaskGetStackHighWaterMark(任务句柄)` 返回任务运行以来栈剩余的最小字数，越接近 0 越危险，按峰值加 30% 的余量放大栈。注意它单位同样是字，在 Cortex-M 上乘 4 才是字节。中断使用的是主栈（MSP），任务使用各自的任务栈（PSP），所以"任务栈够大但中断里还是溢栈"的情况，要检查启动文件里给主栈分配了多大。

## 常见的坑

- **在中断里调用普通版 API**：`xQueueSend`、`xSemaphoreGive` 只能从任务调用；ISR 里必须改用 `FromISR` 版本并传 `pxHigherPriorityTaskWoken`。
- **栈按字节估算**：给任务 128 个"字节"结果实际只够 32 字，跑几个函数就溢栈；记住栈单位是字，用高水位再核实。
- **拿二值信号量当互斥量**：任何任务都能 give，也没有优先级继承，共享外设应该用 `xSemaphoreCreateMutex`。
- **优先级数字写反**：FreeRTOS 数值越大优先级越高，给任务 0 会落到空闲任务那一级，看起来"任务压根没运行"。
- **任务里没有阻塞点**：死循环不让出 CPU，同优先级任务和空闲任务都跑不起来，空闲任务不运行还会影响释放已删除任务所占的资源；周期任务请用延时。
- **FreeRTOS 接管了 SysTick，HAL 的时基失效**：`HAL_Delay` 卡死或行为异常。CubeMX 里把 HAL 的 Timebase Source 从 SysTick 换成任一基本定时器（如 TIM2）。

## 小结

- RTOS 把并发逻辑拆成任务，用优先级抢占和阻塞让出 CPU，换来清晰的模块划分与确定的响应时间。
- 硬实时看是否守住截止时间，而不是运算速度；软实时允许偶尔迟到。
- 队列传值、信号量传事件、互斥量保资源；中断中一律使用 `FromISR` 接口并配合 `portYIELD_FROM_ISR`。
- 优先级继承只作用于互斥量，能缓解优先级翻转，但避免死锁要靠短临界区、锁顺序和超时。
- 任务栈以字为单位，从 FreeRTOS 堆分配；打开栈溢出检测并定期看高水位，是 RTOS 调试的基本功。

## 动手练习

1. 创建三个任务：高优先级每 200 ms 打印一次心跳，低优先级持有互斥量并"忙"500 ms，中优先级在低优先级持锁期间运行为空循环 1 s。先在 FreeRTOSConfig 里关闭 `configUSE_MUTEXES` 改用二值信号量复现，再用互斥量观察差异。提示：用不同优先级和日志时间戳就能看出 H 被拖了多久。
2. 把本章的任务示例移植到自己的板子上，把生产者栈从 128 字逐步减小到 64 字，记录何时触发 `vApplicationStackOverflowHook`，再用 `uxTaskGetStackHighWaterMark` 验证。提示：打印任务本身栈消耗更大，先从消费者任务改。
3. 删除消费者任务里的 `printf`，改成把数据写入环形缓冲区并由低优先级任务慢慢发送，比较高优先级生产者任务的抖动。提示：先确认 `printf` 的阻塞时间，再用 GPIO 翻转配合示波器测量。

---

下一章我们离开"单个外设"的视角，做一个完整的小系统：采集温湿度、气压和光照，交给 RTOS 任务调度，通过串口上报，再用 Python 在上位机实时画出曲线；同时把低功耗设计和硬件调试的方法论补上，完成从零件到作品的那一步。
