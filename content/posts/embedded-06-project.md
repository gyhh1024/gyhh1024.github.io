---
category: 编程开发实战
date: 2026-12-06
draft: false
series: embedded
series_order: 6
series_title: 嵌入式开发入门
tags: [嵌入式, 单片机]
title: 嵌入式 06 · 传感器、低功耗与综合项目
---

## 本篇你要学会

- 理解模数转换（Analog-to-Digital Conversion, ADC）的采样原理，会由原始读数换算电压，并知道采样时间为什么重要。
- 接好 DHT11、BMP280 和光敏电阻，知道各自该用什么接口、有哪些坑。
- 掌握睡眠、停止、待机三种低功耗模式的区别与唤醒方式，会估算系统的平均电流和续航。
- 把传感器采集、RTOS 任务、串口上报和 Python 上位机画图串成一个完整的环境监测小站。
- 形成自己的硬件调试方法论，并看清接下来可以往哪些方向深入。

## ADC 与 DAC：模拟世界的两扇门

前面五章的外设都工作在 0 和 1 之间，而温度、气压、光照是连续变化的模拟量。传感器先把物理量变成电压，ADC 再把电压切成数字，这条链路就是本章项目的起点。

ADC 做的是采样、保持、量化三步：采样保持电路把某个瞬间的输入电压"冻"在电容上，随后逐次逼近（Successive Approximation）逻辑把它与参考电压逐位比较，得到一个 n 位二进制数。STM32F103 的 ADC 是 12 位，参考电压 VREF+ 通常为 3.3 V，输入电压与读数的关系是

$$N = \frac{V_{in}}{V_{REF+}} \times 4095, \qquad V_{in} = \frac{N}{4096} \times V_{REF+}$$

一个最低有效位（Least Significant Bit, LSB）约 0.8 mV。模拟噪声、参考电压偏差和采样时间不足都会让读数更不准。输入端通常要求 0 到 VREF+，接分压电路时要留够余量。

**采样时间**最容易被忽略。ADC 内部有采样电容，输入要通过信号源内阻给它充电，阻值越大需要的时间越长。光敏电阻分压用 10 kΩ 量级，属于高阻源，采样时间要选长一些（例如 55.5 或 239.5 个 ADC 周期，以手册为准），否则读数偏低、遮光时跳得厉害；在引脚并一个 100 nF 电容到地也很有帮助。

下面的函数以 8 次平均读取 PA0 上的光敏分压，返回 0 到 4095 的原始值；返回 0xFFFF 表示超时，调用方要判：

```c
#include "main.h"

uint16_t adc_read_avg(void)
{
    uint32_t sum = 0;
    for (int i = 0; i < 8; i++) {
        HAL_ADC_Start(&hadc1);
        if (HAL_ADC_PollForConversion(&hadc1, 10) != HAL_OK) {
            HAL_ADC_Stop(&hadc1);
            return 0xFFFF;                       /* 超时，不能当成有效读数 */
        }
        sum += HAL_ADC_GetValue(&hadc1);         /* 12 位，范围 0~4095 */
        HAL_ADC_Stop(&hadc1);
    }
    return (uint16_t)(sum / 8);                  /* 平均：约多出 1.5 位有效分辨率 */
}
```

平均不是免费的，8 次采样的总时间不能超过控制周期。多通道采集时，标准做法是扫描模式加 DMA 成批搬运，采样时刻由定时器触发，间隔才不受调度影响。采样率、分辨率与功耗总要取舍，先想清楚需求再开。

DAC 是反方向：把数字量变成连续电压。**STM32F103 没有片上 DAC**，F4、G4 等系列才有；F103 用 PWM 加 RC 低通滤波来近似，PWM 频率越高、截止频率越低，纹波越小，但建立时间越长。需要真 DAC 时，选芯片就要把这一条写进需求。

## 三种常用传感器

| 传感器 | 接口 | 量程与典型精度 | 速度 | 特点 |
| --- | --- | --- | --- | --- |
| DHT11 | 单总线 | 20~90%RH，0~50°C，±5%RH、±2°C | 两次读取间隔至少 1 s | 便宜，时序挑剔，温度只有整数 |
| BMP280 | I2C 或 SPI | 300~1100 hPa，±1 hPa；-40~85°C | 快 | 需要读校准系数并补偿，精度高 |
| 光敏电阻 | ADC 模拟输入 | 相对量，非线性 | 看 ADC 配置 | 便宜，需要分压和标定 |

**DHT11** 用单总线（Single-Wire）：一根数据线双向通信，靠脉冲宽度表达 0 和 1。主机先拉低至少 18 ms 作为起始信号，然后释放；传感器回 80 µs 低电平加 80 µs 高电平，接着连续发 40 位数据。每一位从 50 µs 低电平开始，高电平持续 26~28 µs 表示 0，约 70 µs 表示 1。这 40 位依次是湿度整数、湿度小数、温度整数、温度小数、校验和，高位先出。它对时序很敏感，读的过程中被中断打断就可能校验失败，常见做法是关中断或用一个定时器做输入捕获。两次读取间隔不要小于 1 s，自己搭电路时别忘在数据脚加 4.7 kΩ 到 10 kΩ 上拉。

**BMP280** 是 Bosch 的气压温度传感器，支持 I2C 和 SPI。7 位地址是 0x76 或 0x77，取决于 SDO 脚接高还是接低；芯片 ID 寄存器 0xD0 读出 0x58 可确认在线。它输出的是未补偿的原始值，必须先从 0x88 到 0x9F 读出出厂校准系数，再按数据手册里的补偿公式算出温度与气压，跳过这一步直接读原始值，误差会大到没法看。常见模块带稳压和电平转换，但供电与 I2C 上拉电压是否一致要看原理图。

**光敏电阻**的阻值随光照增强而减小，要把它变成电压得接分压电阻。把光敏电阻接在 VCC 与 ADC 引脚之间，10 kΩ 电阻接在引脚与 GND 之间，则

$$R_{LDR} = R \cdot \left(\frac{V_{CC}}{V_{out}} - 1\right)$$

光照越强，分压点电压和 ADC 读数越大。它的响应非线性且受温度影响，适合做"亮/暗/多亮"的相对判断，不适合当照度计使用；需要精确照度就该换 BH1750 之类的数字传感器。

## 低功耗：该睡的时候真的睡

电池供电的节点大部分时间都在等下一次采样，把这些时间让芯片睡掉，续航能从几天变成几个月。STM32F1 有三档睡眠模式：

- **睡眠（Sleep）**：只停内核时钟，外设时钟照常，任何中断都能唤醒；适合短时间等事件，省电有限。
- **停止（Stop）**：主时钟和大部分外设时钟关闭，1.8 V 域保持供电，SRAM 和寄存器内容还在，靠 EXTI 线、RTC 闹钟等唤醒；唤醒时钟会回落到 HSI 8 MHz，必须重新配置时钟树。这一档是周期采样节点的主力。
- **待机（Standby）**：1.8 V 域断电，SRAM 内容丢失，只有备份域和唤醒引脚工作，唤醒等同于一次复位，程序从头跑。功耗最低，代价是唤醒后要重新初始化。

低功耗不是调一个函数就完了：还要关闭不用的外设时钟和电源、拔掉 LED、把未使用引脚固定电平（浮空输入会漏电）。下面以 Stop 为例，进入前确认数据发完，醒来后先把时钟切回去：

```c
#include "main.h"

void low_power_wait(void)
{
    /* hadc1、hrtc 等已在初始化里使能；唤醒源用 RTC 闹钟或 EXTI 按键 */
    HAL_PWR_EnterSTOPMode(PWR_LOWPOWERREGULATOR_ON, PWR_STOPENTRY_WFI);
    SystemClock_Config();     /* 醒来后 SYSCLK 是 HSI 8MHz，重新切回 PLL 72MHz */
}
```

还要记住 `HAL_PWR_EnterSTOPMode` 需要先使能 PWR 时钟（`__HAL_RCC_PWR_CLK_ENABLE()`）。跑了 FreeRTOS 的工程不要让任务各自随意进 Stop，该用空闲钩子或 tickless idle 让整个系统一起睡，否则 SysTick 会不断把芯片叫醒；HAL 时基也要改到独立定时器上。

**怎么测**是另一个问题。静态电流可用万用表微安档串在供电路径上测，但内阻造成的压降可能让单片机复位；还要拔掉调试器和串口模块，它们可能通过 IO 反向供电。平均电流要看完整周期，用示波器配合小阻值采样电阻，或直接用功耗分析仪；按

$$I_{avg} = \frac{I_{on} t_{on} + I_{off} t_{off}}{t_{on} + t_{off}}$$

估算。例如每 2 s 唤醒一次，唤醒后平均 8 mA 工作 60 ms，其余时间 Stop 约 20 µA，平均电流约 0.26 mA，2000 mAh 电池理论上能撑约 7700 小时、接近 10 个月。

## 综合项目：环境监测小站

硬件清单：STM32F103C8T6 最小系统板、DHT11、BMP280 模块、光敏电阻加 10 kΩ 电阻、USB 转 TTL、ST-Link。接线原则是电源共地：DHT11 数据脚接 PA0（需上拉），BMP280 的 SCL、SDA 接 PB6、PB7（I2C1，模块自带上拉也要确认），光敏分压接 PA1（ADC1_IN1）。串口继续用 PA9、PA10，115200 8N1。

软件上拆成两个任务：采集任务每 2 s 读三种传感器，打包进结构体发到队列；上报任务取出后格式化打印。两者只通过队列通信，以后把气压和温湿度拆成两个任务时，只要再给 I2C 加一把互斥量。

```c
#include "main.h"
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include <stdio.h>

typedef struct {
    int16_t  temp_x10;     /* 0.1 摄氏度 */
    uint16_t hum_x10;      /* 0.1 %RH */
    uint32_t press_pa;     /* 帕 */
    uint16_t light;        /* 光敏 ADC 原始值 0~4095 */
    uint8_t  valid;        /* bit0: 温湿度有效，bit1: 气压有效 */
} env_t;

static QueueHandle_t env_q;

static void env_task(void *arg)
{
    TickType_t last = xTaskGetTickCount();
    for (;;) {
        env_t e = {0};
        int16_t t, h;

        if (dht11_read(&t, &h) == 0) {              /* 0 表示校验通过 */
            e.temp_x10 = t * 10;
            e.hum_x10  = (uint16_t)(h * 10);
            e.valid   |= 0x01;
        }
        if (bmp280_read(&e.press_pa, &e.temp_x10) == 0) {
            e.valid |= 0x02;                        /* 气压温度更精确，覆盖前者 */
        }
        e.light = adc_read_avg();

        xQueueSend(env_q, &e, portMAX_DELAY);
        xTaskDelayUntil(&last, pdMS_TO_TICKS(2000)); /* DHT11 间隔不能小于 1s */
    }
}

static void report_task(void *arg)
{
    env_t e;
    for (;;) {
        if (xQueueReceive(env_q, &e, portMAX_DELAY) == pdTRUE) {
            printf("T=%d H=%u P=%lu L=%u V=%u\r\n",
                   e.temp_x10, (unsigned)e.hum_x10,
                   (unsigned long)e.press_pa, (unsigned)e.light, (unsigned)e.valid);
        }
    }
}

int main(void)
{
    HAL_Init();
    SystemClock_Config();
    MX_GPIO_Init();                                 /* 以下 MX_ 函数由 CubeMX 生成 */
    MX_I2C1_Init();
    MX_ADC1_Init();
    MX_USART1_UART_Init();
    dht11_init();
    bmp280_init();

    env_q = xQueueCreate(4, sizeof(env_t));
    xTaskCreate(env_task, "env", 256, NULL, 2, NULL);
    xTaskCreate(report_task, "rpt", 256, NULL, 1, NULL);
    vTaskStartScheduler();
    for (;;) { }
}
```

`dht11_read`、`bmp280_read` 是传感器自己的驱动函数，写法与第 4 章相同；`V` 字段说明这次数据哪部分有效，DHT11 偶发校验失败时不至于让曲线断掉。`printf` 在 115200 下每行约 4 ms，2 s 周期完全够用；采样提到 20 Hz 以上就该换成队列加 DMA 发送。

上位机用 Python 读串口并实时画图，依赖 pyserial 与 matplotlib，安装命令是 `pip install pyserial matplotlib`。下面的脚本按行解析 `T=... H=...`，只保留最近 200 个点：

```python
import serial
import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation

PORT = "COM3"                       # Linux/macOS 改成 /dev/ttyUSB0
ser = serial.Serial(PORT, 115200, timeout=0.05)
xs, temps, hums = [], [], []

def parse(line):
    data = {}
    for item in line.split():
        if "=" in item:
            k, v = item.split("=", 1)
            try:
                data[k] = int(v)
            except ValueError:
                pass
    return data

def update(_):
    line = ser.readline().decode("ascii", errors="ignore").strip()
    if not line:
        return
    d = parse(line)
    if "T" not in d or "H" not in d:
        return
    xs.append(len(xs))
    temps.append(d["T"] / 10.0)
    hums.append(d["H"] / 10.0)
    del xs[:-200], temps[:-200], hums[:-200]      # 只留最近 200 个样本
    ax.clear()
    ax.plot(xs, temps, label="Temperature (C)")
    ax.plot(xs, hums, label="Humidity (%RH)")
    ax.set_xlabel("sample")
    ax.set_ylabel("value")
    ax.set_title("Environmental Monitor")
    ax.legend(loc="upper left")

fig, ax = plt.subplots()
ani = FuncAnimation(fig, update, interval=200)
plt.show()
```

串口空闲时 `readline` 会等到超时，所以 `timeout` 设小一些；曲线卡得厉害就把读串口放到后台线程。`ani` 变量要保留，否则动画对象会被垃圾回收。跑通后用手捂住 DHT11 或用手电照光敏电阻，曲线马上有反应，比看串口数字直观得多。

## 硬件调试方法论

- **先供电，再信号**：万用表量 3.3 V 与 5 V 是否正常、地是否真的通；外设电流大就单独供电并共地。九成的"程序不跑"最后都查到供电或接线上。
- **最小系统先立住**：先让板子点亮一个 LED，再逐个加模块。每加一个模块都确认它没把系统拉垮，这叫一次只变一个变量。
- **先时钟后外设**：用 MCO 引脚输出时钟、或在主循环里翻转 GPIO，用示波器看频率是不是 72 MHz；时钟错了，串口波特率、定时器和采样率全错。
- **上逻辑分析仪**：I2C、SPI、UART 的问题看波形最快。逻辑分析仪看高低和字节，示波器看边沿、上拉和毛刺，两者不能互相替代。
- **打点观测**：在关键路径上翻转 GPIO，用示波器测耗时；打印任务栈高水位；进 HardFault 时查 `SCB->CFSR`、`SCB->HFSR`、`SCB->BFAR` 与栈里的 PC 值。
- **二分法与记录**：怀疑哪里就把系统切成两半验证，一次只改一处，并把接线、版本、改动画下来。

## 进阶路线

第一层是读熟手册：数据手册回答引脚、电气参数与封装，参考手册回答寄存器与行为，勘误表记录已知问题。第二层是深入外设：DMA、定时器互补 PWM 与死区、编码器接口、ADC 扫描、SPI 双缓冲。第三层是系统能力：事件组、任务通知、软件定时器与 trace 工具，以及 CAN、USB、以太网、LoRa、BLE 与电源设计。最后是硬件：读懂原理图、画自己的 PCB、处理电源与 EMC；或者走向 MPU 与嵌入式 Linux，把实时控制交给 MCU、联网与界面交给 Linux。

## 常见的坑

- **ADC 读高阻传感器偏低且抖动**：采样时间太短、没有去耦电容、参考电压不稳。加长采样时间、在引脚并 100 nF，必要时加运放跟随。
- **DHT11 总是校验失败**：读取过程被中断打断、两次读取间隔不够 1 s、上拉电阻缺失、供电不稳。用示波器抓一次完整波形最直接。
- **BMP280 数据离谱**：跳过了校准系数补偿，或者地址选错、把 0x76 与 0x77 混用。先读 0xD0 确认芯片 ID。
- **低功耗电流降不下来**：调试器和串口模块反向供电、LED 没拔、未用引脚浮空、稳压器静态电流大，或者只是打开了 Stop 却没关外设时钟。
- **Stop 唤醒后串口乱码、定时变快**：唤醒后主时钟是 HSI，波特率和 PLL 配置都没恢复。进 Stop 前存好状态，醒来先恢复时钟再发数据。
- **RTOS 里测低功耗怎么都下不去**：SysTick 和 HAL 时基在偷偷唤醒芯片，空闲任务也没进入低功耗钩子。用 tickless idle，或手动挂起调度器后再进 Stop。

## 小结

- ADC 把电压量化成数字，12 位、3.3 V 下每个 LSB 约 0.8 mV；采样时间要匹配源内阻，平均和 DMA 是提升质量与吞吐的常用手段。
- DHT11 是时序敏感的单总线和慢速传感器，BMP280 走 I2C/SPI 且必须做校准补偿，光敏电阻适合做相对光照检测。
- Stop 模式适合周期采样节点，唤醒后要重配时钟；续航靠平均电流估算，而平均电流要靠完整周期的实测。
- 小站的结构是"采集任务 + 队列 + 上报任务 + Python 可视化"，模块之间用队列解耦，扩展时只动局部。
- 调试先查供电和时钟，再看波形和日志；一次只改一个变量。手册、DMA、RTOS 进阶、嵌入式 Linux 是四条值得走的路。

## 动手练习

1. 接好光敏分压电路，用 ADC 读取并换算成电压和光敏电阻阻值，分别在遮光和台灯下记录三组数据，画出粗略的"光照—阻值"关系。提示：$V_{out} = N \times 3.3 / 4096$，再用分压公式反推 $R_{LDR}$。
2. 把综合项目的采集周期改成 5 s，其余时间进入 Stop，用万用表或功耗仪测平均电流，并代入本章公式估算电池续航。提示：测量前拔掉调试器，串口发完数据再睡。
3. 给项目加报警任务：温度超过 30°C 或光照低于阈值时点亮 LED 并打印，连续三次越界才触发，正常三次后解除。提示：采集任务把数据放进队列，报警任务维护越界计数器，避免噪声误报。

---

给这套小站加上电池和外壳，它就是一件能摆在桌上的作品。嵌入式的大门往往从点亮一颗 LED 开始；愿你读完第一本数据手册、画出第一块板子，把做的设备真正放到现实里去跑。
