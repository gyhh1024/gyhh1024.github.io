---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 1
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 01 · ARM Cortex-M 启动文件、链接脚本与内存布局
summary: 从复位取向量到进入 main，讲清启动文件、链接脚本和 .map 各管什么。附可编译最小工程、OpenOCD/GDB 排错命令与 HardFault 定位，学完能查启动失败、段溢出和中断不进。
---

## 本章目标与前置知识

按下复位键的瞬间，CPU 并不知道 C 语言的 `main` 在哪里，也不知道全局变量应该放在 SRAM 的哪个地址。它只做两件极其机械的事：从地址 `0x00000000` 取出一个字装入栈指针 MSP，再从 `0x00000004` 取出一个字装入程序计数器 PC。此后的一切——时钟、内存段、C 运行时环境——都要靠启动文件、链接脚本与少量汇编代码亲手搭起来。本章沿着这条最短、也最容易被忽略的路径，从上电一路追踪到 `main`。

这不是背给别人听的“面试八股”，而是 bring-up 现场最值钱的一张地图：新板子不亮、程序进不了 `main`、全局变量初值莫名变 0、栈踩进 `.bss`，排查的第一步都落在本章。读完后你未必要能手写全部汇编，但必须能看懂、能改、能定位。

学完本章，你应当能：

- **能写**：独立编写或修改 `startup_*.s` 与 `*.ld`，把向量表、`.text`、`.data`、`.bss`、堆和栈放到正确位置。
- **能算**：用 `arm-none-eabi-size` 与 `.map` 核算 Flash/SRAM 占用，判断段溢出、`.data` 加载地址错位、栈预留不足等风险。
- **能查**：用 OpenOCD/GDB 读取 MSP、PC、向量表前两个字与 `.map`，定位“上电即死”、HardFault、`Default_Handler` 死循环和旧固件未擦除。
- **能答**：在面试里讲清“从上电到 `main` 的启动流程”“向量表为什么放最前”“`.data` 为什么有两份地址”“栈顶为什么在 SRAM 末尾”。
- **能迁移**：换到 STM32F4 或别的 Cortex-M 型号时，知道该换启动文件、链接脚本、向量表长度和 Flash 等待周期中的哪些东西。

**前置知识**：C 语言的指针、结构体、位运算与 `volatile`；能读懂基础的 ARM 汇编指令（`ldr`、`str`、`bl`、`b`、`cmp`）；熟悉十六进制与二进制换算；了解交叉编译、链接与 Flash 烧录的基本概念。示例基于 STM32F103C8T6（Cortex-M3，64 KB Flash / 20 KB SRAM）与 STM32F407（Cortex-M4，1 MB Flash / 192 KB SRAM），工具链为 `arm-none-eabi-gcc`。

## 程序员视角：这章用在哪

**工作场景一：新板子 bring-up。** 硬件同事把样板焊好、电源和 SWD 都接了，你烧进第一个程序，灯不亮、串口没输出、调试器也说“连上了但停不下来”。这时候 90% 的问题出在启动链路：`BOOT0` 接错、向量表没放对、`_estack` 不合法、链接脚本把 `.data` 加载地址搞错、`SystemInit` 死等晶振。会看 MSP/PC 和 `.map` 的人，十分钟能定位；不会的人只能反复“重新生成工程”。

**工作场景二：移植、Bootloader 与 OTA。** 产品要支持串口/无线升级，通常做法是写一个 Bootloader 放在 `0x08000000`，应用放到 `0x08004000` 或更高，启动时把 `SCB->VTOR` 指到应用向量表再跳过去。应用里的中断能不能正常响应、`_estack` 与 `_sidata` 要不要改、链接脚本的 `ORIGIN` 要不要挪，全都靠本章知识。第 8 章的 A/B 分区与 OTA 会直接复用这里。

**工作场景三：内存紧张时的排查。** 加了几个缓冲区和 `printf` 之后，程序跑几分钟就“随机死”。原因往往不是玄学，而是栈深超过链接脚本的预留、踩进了 `.bss` 或堆。`.map`、`size`、`-fstack-usage`、栈哨兵填充就是这类问题的常规武器，也是代码评审里最容易被忽略的交付物。工具链与开源参考：`arm-none-eabi-gcc` 与 binutils（`size`、`nm`、`objdump`）、OpenOCD + ST-Link、GDB、CMSIS、ST 的 HAL/LL 与 CubeMX 生成工程；想读真实工程可以看 libopencm3、Zephyr、RT-Thread 的启动文件与链接脚本，它们比任何教程都接近量产写法。

- **面试关联**：嵌入式岗几乎必问“从上电到 main”“启动文件做了什么”“BOOT0 怎么用”“`.data` 为什么两份地址”“栈放哪里”，本章每个小节都是答案来源。
- **工具链**：`arm-none-eabi-gcc`、OpenOCD、GDB；会看 `.map` 与反汇编，比会调 HAL 更能区分候选人的水平。
- **开源/量产品鉴**：Zephyr 的 linker script、libopencm3 的启动文件、ST 的 startup 模板，都是可对照的范本。
- **可以后置的细节**：位带别名、MPU、FSMC、Thumb-2 具体编码、`.ARM.attributes` 的含义；先把“取向量 → 搬数据 → 进 main”主线跑通。
- **本章交付物**：一个能编译、能烧录、能在 GDB 里核对 `_estack`/`_sidata`/`.map` 的最小工程，以及一份“启动失败排查清单”。

## Cortex-M 架构与 4 GB 存储器映射

### 寄存器、执行状态与 Thumb-2

Cortex-M 系列采用典型的“加载—存储”架构：运算只能在通用寄存器之间进行，外设与内存通过总线访问。程序员可见的寄存器包括 `R0`–`R12`、`R13`（栈指针 SP）、`R14`（链接寄存器 LR）和 `R15`（程序计数器 PC），外加程序状态寄存器 `xPSR` 以及 `PRIMASK`、`BASEPRI`、`FAULTMASK`、`CONTROL` 等特殊寄存器。

栈指针有两套物理寄存器：**MSP（主栈指针）**和 **PSP（进程栈指针）**。复位后默认使用 MSP，异常处理一律使用 MSP；RTOS 通常让任务使用 PSP，把 MSP 留给内核与中断，这样任务栈溢出不会立刻踩坏中断栈。`CONTROL[1]` 选择当前使用哪套栈，`CONTROL[0]` 选择线程模式的特权级别。刚上电时处理器处于线程模式、特权级，使用 MSP。

Cortex-M 只执行 **Thumb-2** 指令集，不再支持传统的 32 位 ARM 状态。Thumb-2 将 16 位与 32 位指令混合编码，兼具代码密度与能力。这带来一个必须牢记的细节：**函数地址的最低有效位（bit 0）表示指令状态**，Thumb 函数的地址在跳转时 bit 0 必须为 1。C 编译器生成的函数指针自动带上这一位；手写汇编或从二进制表里取函数指针时，若漏掉它，跳转会立刻触发 UsageFault 的 INVSTATE。向量表中的 `Reset_Handler` 等条目正是“地址 + 1”的形式，所以看到类似 `0x08000101` 的复位向量不必惊讶——真正的代码位于 `0x08000100`。

### 存储器映射：四个必须记住的窗口

Cortex-M 将 32 位地址空间划成若干固定区域，STM32 在此基础上填充具体的 Flash、SRAM 与外设：

| 地址范围 | 区域 | STM32F103 实例 | 说明 |
| --- | --- | --- | --- |
| `0x00000000`–`0x1FFFFFFF` | Code | Flash 位于 `0x08000000`，64 KB | 复位后从 `0x00000000` 取向量；`BOOT0=0` 时将 Flash 别名到零地址 |
| `0x20000000`–`0x3FFFFFFF` | SRAM | 20 KB，起始 `0x20000000` | 变量、堆、栈；F4 的 CCM 位于 `0x10000000`，DMA 不可访问 |
| `0x40000000`–`0x5FFFFFFF` | Peripheral | RCC `0x40021000`、GPIO、UART 等 | 外设寄存器；读写有副作用，必须用 `volatile` 指针 |
| `0x60000000`–`0x9FFFFFFF` | External RAM/device | FSMC/FMC 扩展 | NOR/PSRAM/NAND/LCD 等，本系列暂不涉及 |
| `0xA0000000`–`0xDFFFFFFF` | External device | 保留/外部设备 | 本系列暂不涉及 |
| `0xE0000000`–`0xE00FFFFF` | Private Peripheral Bus | NVIC、SCB、SysTick、MPU | 内核私有外设，不可被普通总线外设占用 |

F103 的 Flash 从 `0x08000000` 开始，但复位时硬件固定从 `0x00000000` 取前两个字。芯片内部有一块“启动别名区”，由 `BOOT0/BOOT1` 引脚决定它映到哪块存储：`BOOT0=0` 映到主 Flash，这是运行用户程序的标准设置；`BOOT0=1, BOOT1=0` 映到系统存储器中的出厂 Bootloader，用于串口或 USB 下载；`BOOT0=1, BOOT1=1` 映到 SRAM，适合调试极小的引导代码。F4 的启动逻辑类似，但系统 Bootloader 更丰富，可通过 USB DFU、USART 等升级。量产板通常把 `BOOT0` 经 10 kΩ 下拉、引出测试点，既保证默认从 Flash 启动，又保留串口救砖的后路。

```svg
<!-- caption: 图 1-1：STM32F103 的 4 GB 存储器映射与 Flash 起始处的向量表 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch1-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">STM32F103（F1）4 GB 存储器映射与启动向量</text>
  <text x="30" y="50" font-size="10" fill="var(--svg-muted)">地址从低到高（示意，不按比例）；复位后硬件只读取 0x00000000 与 0x00000004 两个字</text>

  <!-- Memory regions -->
  <rect x="28" y="64" width="310" height="52" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="42" y="83" font-size="12" font-weight="700" fill="var(--svg-ink)">Code 0x0000_0000 – 0x1FFF_FFFF</text>
  <text x="42" y="101" font-size="10" fill="var(--svg-muted)">Flash 64 KB @ 0x0800_0000；BOOT0=0 时别名到零地址</text>

  <rect x="28" y="124" width="310" height="52" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="42" y="143" font-size="12" font-weight="700" fill="var(--svg-ink)">SRAM 0x2000_0000 – 0x3FFF_FFFF</text>
  <text x="42" y="161" font-size="10" fill="var(--svg-muted)">20 KB；_estack = 0x2000_5000，栈向低地址增长</text>

  <rect x="28" y="184" width="310" height="52" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="42" y="203" font-size="12" font-weight="700" fill="var(--svg-ink)">Peripheral 0x4000_0000 – 0x5FFF_FFFF</text>
  <text x="42" y="221" font-size="10" fill="var(--svg-muted)">RCC 0x4002_1000、GPIO、USART、TIM；访问有副作用</text>

  <rect x="28" y="244" width="310" height="52" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="42" y="263" font-size="12" font-weight="700" fill="var(--svg-ink)">Cortex-M 内部 0xE000_0000 – 0xE00F_FFFF</text>
  <text x="42" y="281" font-size="10" fill="var(--svg-muted)">NVIC 0xE000_E100、SCB、SysTick 0xE000_E010、MPU</text>

  <rect x="28" y="306" width="310" height="32" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="183" y="326" text-anchor="middle" font-size="10" fill="var(--svg-muted)">F1 支持位带别名区；F4 的 SRAM 与 CCM 布局不同，详见各章</text>

  <!-- Vector table panel -->
  <rect x="366" y="64" width="406" height="268" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="382" y="84" font-size="12" font-weight="700" fill="var(--svg-ink)">Flash 起始处的向量表（0x0800_0000）</text>
  <text x="382" y="101" font-size="10" fill="var(--svg-muted)">F103C8：16 个内核异常 + 43 个外设 IRQ，共 59 项 × 4 B = 236 B</text>

  <g font-family="var(--font-mono)" font-size="10">
    <text x="382" y="124" fill="var(--svg-accent)">0x00</text>
    <text x="424" y="124" fill="var(--svg-ink)">_estack</text>
    <text x="540" y="124" fill="var(--svg-teal)">0x2000_5000 → MSP</text>

    <text x="382" y="144" fill="var(--svg-accent)">0x04</text>
    <text x="424" y="144" fill="var(--svg-ink)">Reset_Handler</text>
    <text x="540" y="144" fill="var(--svg-teal)">0x0800_0101 → PC</text>

    <text x="382" y="164" fill="var(--svg-muted)">0x08</text>
    <text x="424" y="164" fill="var(--svg-muted)">NMI / HardFault / MemManage</text>
    <text x="382" y="184" fill="var(--svg-muted)">0x0C–0x18</text>
    <text x="424" y="184" fill="var(--svg-muted)">BusFault / UsageFault / 保留</text>
    <text x="382" y="204" fill="var(--svg-muted)">0x2C–0x3C</text>
    <text x="424" y="204" fill="var(--svg-muted)">SVCall / PendSV / SysTick</text>
    <text x="382" y="224" fill="var(--svg-accent)">0x40</text>
    <text x="424" y="224" fill="var(--svg-ink)">IRQ0 → WWDG_IRQHandler</text>
    <text x="382" y="244" fill="var(--svg-muted)">…</text>
    <text x="424" y="244" fill="var(--svg-muted)">USART1 / TIM2 / DMA1_Channel1 …</text>
    <text x="382" y="264" fill="var(--svg-muted)">0xE8</text>
    <text x="424" y="264" fill="var(--svg-muted)">IRQ42 → USBWakeUp_IRQHandler</text>
  </g>

  <line x1="338" y1="90" x2="362" y2="90" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#ch1-arrow)"/>
  <text x="570" y="292" text-anchor="middle" font-size="10" fill="var(--svg-muted)">上电复位：MSP ← [0x0000_0000]，PC ← [0x0000_0004]</text>
  <text x="570" y="312" text-anchor="middle" font-size="10" fill="var(--svg-teal)">BOOT0=0 时零地址别名指向 0x0800_0000</text>
  <text x="570" y="330" text-anchor="middle" font-size="10" fill="var(--svg-muted)">向量表对齐与重定位需参考具体器件的 VTOR 约束</text>
</svg>
```

### 内核外设与中断入口

`0xE0000000` 区域不属于 STM32 的任何 APB/AHB 外设，而是 Cortex-M 内核自带的 NVIC、SCB、SysTick 等。NVIC 的寄存器从 `0xE000E100` 开始：`ISER` 使能中断，`ICER` 关闭中断，`IPR` 设置优先级，`ISPR/ICPR` 手动挂起/清除。F1 与 F4 都实现了 4 位优先级，共 16 级；具体分组与响应过程留到第 3 章。这里先建立空间感：当向量表第 `0x40 + 4n` 项被写入一个函数地址，且 NVIC 中对应 IRQn 被使能、优先级允许时，硬件就能在该中断到来时自动保存现场、查表并跳转，无需软件轮询。

## 向量表、启动文件与复位接力

### 向量表的前 16 项由架构固定

Cortex-M 的向量表不是普通数组，而是硬件启动协议的一部分。前 16 项顺序固定，从 `0x00` 的初始 MSP 到 `0x3C` 的 SysTick，随后才是芯片厂商定义的外设中断：

| 偏移 | 异常/中断 | 用途 |
| --- | --- | --- |
| `0x00` | 初始 MSP | 复位时硬件自动装入 SP；必须指向 SRAM 内的合法字对齐地址 |
| `0x04` | Reset | 复位入口，通常指向 `Reset_Handler` |
| `0x08` | NMI | 不可屏蔽中断，如时钟安全系统 CSS |
| `0x0C` | HardFault | 所有未被更强机制接管的致命错误兜底 |
| `0x10` / `0x14` / `0x18` | MemManage / BusFault / UsageFault | 存储器保护、总线错误、非法指令或非对齐访问 |
| `0x1C`–`0x28` | 保留 | 架构保留，写零 |
| `0x2C` | SVCall | 执行 `SVC` 指令陷入，RTOS 系统调用常走这里 |
| `0x30` | DebugMon | 调试监控异常 |
| `0x38` | PendSV | 可挂起的系统调用，RTOS 上下文切换的标准落点 |
| `0x3C` | SysTick | 系统节拍定时器；裸机 1 ms 节拍或 RTOS 调度心跳 |
| `0x40` 起 | 外设 IRQ | WWDG、PVD、EXTI0、DMA1_Channel1、USART1 等，顺序由具体型号决定 |

F103C8 有 43 个外设中断，F407 有 82 个，向量表分别长 236 字节（`0xEC`）和 392 字节（`0x188`）。这个字节数会直接进入链接脚本的布局：若把向量表放在 Flash 最开始，后面的 `.text` 就只能从 `0x080000EC`（F103）或 `0x08000188`（F407）开始。若中途改了向量表长度却没有同步链接脚本，链接器会自动按实际段大小顺延，通常不会报错；但若有代码硬编码了向量表之后的地址，或者从别的芯片抄了启动文件，就会出错。手算过程见下面的折叠块。

<details>
<summary>数学推导（可选看）：向量表长度、0xEC 与 .text 起始地址怎么算</summary>

#### 向量表项数与字节数

F103C8：16 个内核异常 + 43 个外设中断 = 59 项，每项 4 B：

$$
L_{\text{F103}} = (16 + 43) \times 4 = 236\ \text{B} = \text{0xEC}
$$

F407：82 个外设中断：

$$
L_{\text{F407}} = (16 + 82) \times 4 = 392\ \text{B} = \text{0x188}
$$

#### 对 .text 起始地址的影响

向量表紧贴 Flash 起始（`0x08000000`）时：

$$
\text{.text}_{\text{F103}} = \text{0x08000000} + \text{0xEC} = \text{0x080000EC}
$$

$$
\text{.text}_{\text{F407}} = \text{0x08000000} + \text{0x188} = \text{0x08000188}
$$

`0xEC` 是 4 的倍数，`0x188` 是 8 的倍数，都满足常见对齐要求。换芯片时必须同时更换启动文件与链接脚本中的向量表长度；具体外设中断数应以所选型号的启动文件或参考手册为准。

</details>

### 启动文件做了什么

启动文件（`startup_stm32f103c8.s` 或 CubeMX 生成的 `.s`）通常承担五件事：

1. **放置向量表**：在 `.isr_vector` 段中按顺序写入初始 MSP 与全部异常/中断入口地址。
2. **提供弱符号入口**：为每个中断写一个默认处理函数（通常死循环），并声明为弱符号；用户在 C 文件中定义同名函数即可覆盖它，无需改启动文件。
3. **复位入口**：初始化栈指针，搬运 `.data`、清零 `.bss`，调用 `SystemInit`、`__libc_init_array`，最后进入 `main`。
4. **异常兜底**：`Default_Handler` 捕获未实现的中断，避免程序跳飞到随机地址。
5. **维持链接契约**：把 `Reset_Handler` 暴露给链接脚本的 `ENTRY(Reset_Handler)`，并确保 `.isr_vector` 被放在镜像最前端。

为什么需要弱符号？一个 64 KB 的 F103 工程不可能实现全部 43 个外设中断。链接脚本用 `KEEP(*(.isr_vector))` 保住向量表，向量表又引用了全部处理函数；如果这些函数没有定义，链接会失败。弱符号给每个入口一个默认实现，只有当应用真的写了 `USART1_IRQHandler` 时，链接器才用强符号替换默认值。默认实现最好写成死循环而不是直接返回：直接返回可能在中断标志未清除时立刻再次进入，表现为“中断风暴”；死循环则让调试器能一眼停在现场，便于检查 `IPR`、`ISPR` 与栈内容。

下面这份启动文件可以直接用于 STM32F103C8（Cortex-M3、GCC 语法），稍后与链接脚本配合使用：

```asm
/* startup_stm32f103c8.s —— STM32F103C8（F1，Cortex-M3）最小完整启动文件 */
  .syntax unified
  .cpu cortex-m3
  .thumb

  /* 宏必须先用 .macro 定义，再在向量表中调用 */
  .macro IRQ handler
  .word \handler
  .weak \handler
  .thumb_set \handler, Default_Handler
  .endm

  .macro WEAK name
  .weak \name
  .thumb_set \name, Default_Handler
  .endm

  .section .isr_vector, "a", %progbits
  .type g_pfnVectors, %object
g_pfnVectors:
  .word _estack
  .word Reset_Handler
  .word NMI_Handler
  .word HardFault_Handler
  .word MemManage_Handler
  .word BusFault_Handler
  .word UsageFault_Handler
  .word 0
  .word 0
  .word 0
  .word 0
  .word SVC_Handler
  .word DebugMon_Handler
  .word 0
  .word PendSV_Handler
  .word SysTick_Handler
  /* 43 个外设中断，顺序与 F103 中密度器件参考手册一致 */
  IRQ WWDG_IRQHandler
  IRQ PVD_IRQHandler
  IRQ TAMPER_IRQHandler
  IRQ RTC_IRQHandler
  IRQ FLASH_IRQHandler
  IRQ RCC_IRQHandler
  IRQ EXTI0_IRQHandler
  IRQ EXTI1_IRQHandler
  IRQ EXTI2_IRQHandler
  IRQ EXTI3_IRQHandler
  IRQ EXTI4_IRQHandler
  IRQ DMA1_Channel1_IRQHandler
  IRQ DMA1_Channel2_IRQHandler
  IRQ DMA1_Channel3_IRQHandler
  IRQ DMA1_Channel4_IRQHandler
  IRQ DMA1_Channel5_IRQHandler
  IRQ DMA1_Channel6_IRQHandler
  IRQ DMA1_Channel7_IRQHandler
  IRQ ADC1_2_IRQHandler
  IRQ USB_HP_CAN1_TX_IRQHandler
  IRQ USB_LP_CAN1_RX0_IRQHandler
  IRQ CAN1_RX1_IRQHandler
  IRQ CAN1_SCE_IRQHandler
  IRQ EXTI9_5_IRQHandler
  IRQ TIM1_BRK_IRQHandler
  IRQ TIM1_UP_IRQHandler
  IRQ TIM1_TRG_COM_IRQHandler
  IRQ TIM1_CC_IRQHandler
  IRQ TIM2_IRQHandler
  IRQ TIM3_IRQHandler
  IRQ TIM4_IRQHandler
  IRQ I2C1_EV_IRQHandler
  IRQ I2C1_ER_IRQHandler
  IRQ I2C2_EV_IRQHandler
  IRQ I2C2_ER_IRQHandler
  IRQ SPI1_IRQHandler
  IRQ SPI2_IRQHandler
  IRQ USART1_IRQHandler
  IRQ USART2_IRQHandler
  IRQ USART3_IRQHandler
  IRQ EXTI15_10_IRQHandler
  IRQ RTC_Alarm_IRQHandler
  IRQ USBWakeUp_IRQHandler
  .size g_pfnVectors, .-g_pfnVectors

  .section .text.Reset_Handler, "ax", %progbits
  .weak Reset_Handler
  .type Reset_Handler, %function
Reset_Handler:
  ldr   r0, =_estack
  mov   sp, r0
  ldr   r0, =_sdata
  ldr   r1, =_edata
  ldr   r2, =_sidata
1:
  cmp   r0, r1
  bhs   2f
  ldr   r3, [r2], #4
  str   r3, [r0], #4
  b     1b
2:
  ldr   r0, =_sbss
  ldr   r1, =_ebss
  movs  r2, #0
3:
  cmp   r0, r1
  bhs   4f
  str   r2, [r0], #4
  b     3b
4:
  bl    SystemInit
  bl    __libc_init_array
  bl    main
  b     .
  .size Reset_Handler, .-Reset_Handler

  .section .text.Default_Handler, "ax", %progbits
  .type Default_Handler, %function
Default_Handler:
  b     .
  .size Default_Handler, .-Default_Handler

  /* 内核异常的弱符号别名：全部默认回落到 Default_Handler */
  WEAK NMI_Handler
  WEAK HardFault_Handler
  WEAK MemManage_Handler
  WEAK BusFault_Handler
  WEAK UsageFault_Handler
  WEAK SVC_Handler
  WEAK DebugMon_Handler
  WEAK PendSV_Handler
  WEAK SysTick_Handler
```

这里有两个容易忽视的细节：第一，`.macro` 必须先定义后使用，因此两个宏被放在向量表之前，而 `Default_Handler` 的标号可以后置，汇编器会在第二遍扫描时解析；第二，`.thumb_set` 会为弱符号设置 Thumb 位，使默认处理函数与用户 C 函数都能被正确跳转。若把宏留在使用之后，汇编器会报 `unknown macro`；若漏掉 `.weak`，则任何未实现的中断都会在链接阶段报未定义符号。

## 链接脚本：把段放到正确的地址

### MEMORY 与 SECTIONS 的分工

链接脚本解决两个问题：芯片有哪些物理存储区，以及每个输入段应该落到哪个输出段、放在哪个地址。`MEMORY` 声明 Flash 与 SRAM 的起始地址和长度；`SECTIONS` 决定输出段的顺序、对齐和加载地址（LMA）与运行地址（VMA）。

对于 STM32F103C8，Flash 是 `0x08000000` 起的 64 KB，SRAM 是 `0x20000000` 起的 20 KB。链接脚本首先要 `ENTRY(Reset_Handler)` 指明 ELF 入口，然后：

- **`.isr_vector`**：放在 Flash 最前面，并用 `KEEP()` 防止 `--gc-sections` 把看似无人引用的向量表删掉。硬件只认零地址别名处的表，位置错了就取不到复位向量。
- **`.text` 与 `.rodata`**：代码与常量，执行时原地读 Flash，VMA = LMA。若在 F4 上把常量放 Flash 用 DMA 读，需要注意 DMA 不能访问 CCM，但能访问 Flash。
- **`.data`**：有初值的全局变量。运行地址在 SRAM（VMA），但初值必须保存在 Flash 中（LMA）；链接脚本用 `>RAM AT>FLASH` 表达这一分离，并导出 `_sidata = LOADADDR(.data)` 供启动文件搬运。若忘记 `AT>FLASH`，链接器会把 `.data` 也按 SRAM 地址加载进镜像，生成巨大的空洞或直接报区域溢出。
- **`.bss`**：无初值或初值为零的全局变量、静态变量，只占 SRAM，不占 Flash 文件体积；启动文件负责清零。
- **`._user_heap_stack`**：在 SRAM 中额外预留堆和栈空间。链接器不会自动知道栈会用多深，因此必须显式留出 `_Min_Stack_Size`；堆供 `malloc` 使用，若工程不使用动态分配可设为 0。
- **`_estack`**：栈顶地址，通常取 SRAM 末尾并向下增长。Cortex-M 的栈是满递减栈，AAPCS 要求 8 字节对齐，因此栈顶应对齐到 8 的倍数。

下面的链接脚本与前述启动文件配套，同时补齐了 `__libc_init_array` 所需的 `.preinit_array`、`.init_array`、`.fini_array` 符号：

```ld
/* STM32F103C8Tx_FLASH.ld —— 64 KB Flash / 20 KB SRAM，GCC ld */
ENTRY(Reset_Handler)

_estack = ORIGIN(RAM) + LENGTH(RAM);   /* 0x20005000 */
_Min_Heap_Size  = 0x200;                /* 512 B */
_Min_Stack_Size = 0x400;                /* 1 KB */

MEMORY
{
  FLASH (rx)  : ORIGIN = 0x08000000, LENGTH = 64K
  RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 20K
}

SECTIONS
{
  .isr_vector :
  {
    . = ALIGN(4);
    KEEP(*(.isr_vector))
    . = ALIGN(4);
  } >FLASH

  .text :
  {
    . = ALIGN(4);
    *(.text*)
    *(.rodata*)
    *(.glue_7) *(.glue_7t)
    . = ALIGN(4);
    _etext = .;
  } >FLASH

  .preinit_array :
  {
    PROVIDE_HIDDEN(__preinit_array_start = .);
    KEEP(*(.preinit_array*))
    PROVIDE_HIDDEN(__preinit_array_end = .);
  } >FLASH
  .init_array :
  {
    PROVIDE_HIDDEN(__init_array_start = .);
    KEEP(*(SORT(.init_array.*)))
    KEEP(*(.init_array*))
    PROVIDE_HIDDEN(__init_array_end = .);
  } >FLASH
  .fini_array :
  {
    PROVIDE_HIDDEN(__fini_array_start = .);
    KEEP(*(SORT(.fini_array.*)))
    KEEP(*(.fini_array*))
    PROVIDE_HIDDEN(__fini_array_end = .);
  } >FLASH

  _sidata = LOADADDR(.data);            /* .data 初值在 Flash 中的起始地址 */

  .data :
  {
    . = ALIGN(4);
    _sdata = .;
    *(.data*)
    . = ALIGN(4);
    _edata = .;
  } >RAM AT>FLASH

  .bss :
  {
    . = ALIGN(4);
    _sbss = .;
    *(.bss*)
    *(COMMON)
    . = ALIGN(4);
    _ebss = .;
  } >RAM

  ._user_heap_stack :
  {
    . = ALIGN(8);
    PROVIDE(end = .);
    PROVIDE(_end = .);
    . = . + _Min_Heap_Size;
    . = . + _Min_Stack_Size;
    . = ALIGN(8);
  } >RAM

  .ARM.attributes 0 : { *(.ARM.attributes) }
  /DISCARD/ : { *(.note.GNU-stack) }
}
```

这份脚本里，`.data` 的运行地址是 `0x20000000`，加载地址则紧接在 `.text` 之后，例如 `0x080005AC`；`_sidata` 就是后者。`.bss` 的地址在 `.data` 之后，启动代码清零的范围是 `_sbss` 到 `_ebss`。`._user_heap_stack` 没有实际内容，但通过“位置计数器前进”占住了 SRAM 空间，`size` 会把这块计入 `bss`；因此 `.bss` 的数值既包含真正的零初始化变量，也包含堆栈预留。这样链接器就能在 SRAM 不够时直接报错，而不是等到运行时栈悄悄踩进 `.bss`。

### 为什么栈顶不是 `_ebss`

一个常见误解是“`.bss` 之后就是栈，所以 `_estack = _ebss` 即可”。这在只有少量变量时可能碰巧工作，但有三重风险：第一，链接器不知道运行时栈会增长多少，`.bss` 之后未必留有余量；第二，若启用了 `malloc`，堆与栈会从同一片空间相向增长，缺少边界很容易互相踩踏；第三，栈顶未按 8 字节对齐时，浮点或 64 位参数压栈可能触发对齐错误。正确做法是让 `_estack` 固定在 SRAM 末尾，并用 `._user_heap_stack` 或 MPU / 栈哨兵显式预留栈和堆。栈实际用了多少，要靠调试器读取 SP、填充栈内存观察高水位，或用 GCC 的 `-fstack-usage` 静态分析，不能只看链接脚本的预留值。

## 从 Reset_Handler 到 main：复制、清零与初始化

### 硬件复位后的第一条指令

```svg
<!-- caption: 图 1-2：从复位取向量到 main 的接力流程，以及 .data/.bss 在 Flash 与 SRAM 之间的搬运 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch1-flow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ch1-copy" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">上电后的段搬运：Flash 中的初值如何进入 SRAM</text>

  <!-- Flash image -->
  <text x="40" y="56" font-size="11" font-weight="700" fill="var(--svg-ink)">Flash 镜像（LMA）</text>
  <rect x="40" y="66" width="250" height="34" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="52" y="88" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">.isr_vector 0x0800_0000 (236 B)</text>
  <rect x="40" y="104" width="250" height="34" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="52" y="126" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">.text + .rodata (只读，原地执行)</text>
  <rect x="40" y="142" width="250" height="34" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="52" y="164" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">.data 初值 (28 B) ← _sidata</text>
  <text x="40" y="194" font-size="10" fill="var(--svg-muted)">LMA：加载地址，镜像实际存放处</text>
  <text x="40" y="211" font-size="10" fill="var(--svg-muted)">VMA：运行地址，CPU 访问时使用的地址</text>

  <!-- Arrows -->
  <path d="M 292 159 C 355 159, 355 115, 410 115" fill="none" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#ch1-copy)"/>
  <text x="334" y="100" font-size="10" fill="var(--svg-teal)">复制 28 B</text>
  <path d="M 292 178 C 350 178, 360 255, 410 255" fill="none" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#ch1-copy)"/>
  <text x="308" y="225" font-size="10" fill="var(--svg-amber)">清零 256 B</text>

  <!-- SRAM -->
  <text x="416" y="56" font-size="11" font-weight="700" fill="var(--svg-ink)">SRAM 运行时（VMA）</text>
  <rect x="416" y="84" width="280" height="38" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="428" y="108" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">.data 0x2000_0000–0x2000_001B</text>
  <rect x="416" y="128" width="280" height="38" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="428" y="152" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">.bss 0x2000_001C–0x2000_011B (256 B)</text>
  <rect x="416" y="172" width="280" height="32" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="428" y="193" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">heap (512 B) → 向高地址增长</text>
  <rect x="416" y="210" width="280" height="38" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="428" y="234" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">stack (1 KB) ← _estack=0x2000_5000</text>
  <text x="548" y="266" text-anchor="middle" font-size="10" fill="var(--svg-muted)">栈向低地址增长，与堆相向而行</text>

  <!-- Boot sequence -->
  <text x="40" y="294" font-size="10" font-weight="700" fill="var(--svg-ink)">复位接力：</text>
  <g font-size="10" fill="var(--svg-ink)">
    <rect x="40" y="304" width="96" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="88" y="322" text-anchor="middle">取 MSP / PC</text>
    <line x1="136" y1="318" x2="154" y2="318" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch1-flow)"/>
    <rect x="158" y="304" width="104" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="210" y="322" text-anchor="middle">Reset_Handler</text>
    <line x1="262" y1="318" x2="280" y2="318" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch1-flow)"/>
    <rect x="284" y="304" width="94" height="28" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="331" y="322" text-anchor="middle">复制 .data</text>
    <line x1="378" y1="318" x2="396" y2="318" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch1-flow)"/>
    <rect x="400" y="304" width="82" height="28" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="441" y="322" text-anchor="middle">清零 .bss</text>
    <line x1="482" y1="318" x2="500" y2="318" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch1-flow)"/>
    <rect x="504" y="304" width="74" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="541" y="322" text-anchor="middle">SystemInit</text>
    <line x1="578" y1="318" x2="596" y2="318" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch1-flow)"/>
    <rect x="600" y="304" width="90" height="28" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="645" y="322" text-anchor="middle">__libc_init</text>
    <line x1="690" y1="318" x2="708" y2="318" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ch1-flow)"/>
    <rect x="712" y="304" width="48" height="28" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="736" y="322" text-anchor="middle">main</text>
  </g>
</svg>
```

复位时，硬件不需要任何软件参与，就把 `_estack` 与 `Reset_Handler` 装入 MSP 和 PC。之所以还要在 `Reset_Handler` 开头再写一次 `ldr r0, =_estack; mov sp, r0`，一是为了不依赖链接器对向量表首字的处理，二是为了在调试器“跳过复位、直接停到 Reset_Handler”时也能得到确定的栈。随后启动代码依次完成：

1. **复制 `.data`**：`r0` 指向 SRAM 中的 `_sdata`，`r1` 指向 `_edata`，`r2` 指向 Flash 中的 `_sidata`。循环每次从 Flash 读一个字写入 SRAM，直到到达末尾。数据量必须是 4 的倍数，链接脚本已用 `ALIGN(4)` 保证。
2. **清零 `.bss`**：`r0` 从 `_sbss` 到 `_ebss`，`r2` 恒为 0，逐字写入。C 标准要求未显式初始化的静态存储期对象初值为零，这一步就是兑现该语义。
3. **调用 `SystemInit`**：由 ST 的 `system_stm32f10x.c` 或 `system_stm32f4xx.c` 提供，负责配置 HSE/PLL、Flash 等待周期、F4 的 FPU 与向量表重定位等。它属于 C 函数，必须在 `.data` 复制与 `.bss` 清零之后调用，否则它可能读到尚未搬运的全局变量，或把零写到错误的位置。不同模板的调用顺序可能略有差异，只要满足“C 代码运行前完成 C 运行时初始化”即可。
4. **调用 `__libc_init_array`**：newlib 提供的 C 运行时初始化函数，依次调用 `_init`、`.preinit_array`、`.init_array` 中的函数指针，即全局 C++ 对象的构造函数与 `__attribute__((constructor))` 函数；随后才进入 `main`。缺少 `.init_array` 的链接脚本会让这个调用落空，表现为 C++ 全局对象没有构造、`printf` 的某些初始化未完成。
5. **进入 `main`**：`main` 正常返回后不应让 CPU 跑飞，启动文件用 `b .` 原地循环；更严谨的做法是关闭中断后进入低功耗或触发复位。

### 完整点灯程序与 `.data`/`.bss` 验证

下面的 `main.c` 在 `SystemInit` 之后运行，打开 GPIOC 时钟、把 PC13 配成推挽输出、粗延时翻转 LED，同时放置一个带初值的全局变量与一个零初始化数组，用来在调试器里核对 `.data` 与 `.bss` 的搬运结果。代码适用于 STM32F103C8（Blue Pill 板载 LED 接 PC13，低电平点亮）：

```c
/* main.c —— STM32F103C8（F1）启动链验证：寄存器点灯 + .data/.bss 观察 */
#include <stdint.h>
#include "stm32f10x.h"

volatile uint32_t g_data = 0x12345678u;   /* 必须位于 .data，初值存放在 Flash */
volatile uint32_t g_bss[64];              /* 必须位于 .bss，启动时被清零 */

static void rough_delay(volatile uint32_t n)
{
    while (n--) {
        __NOP();
    }
}

int main(void)
{
    /* 1. 打开 GPIOC 时钟（F1 的 GPIOC 挂在 APB2） */
    RCC->APB2ENR |= (1u << 4);
    (void)RCC->APB2ENR;                   /* 读回，确保时钟使能生效 */

    /* 2. PC13：推挽输出，2 MHz（CRH 中第 13 引脚占 bits[23:20]） */
    GPIOC->CRH = (GPIOC->CRH & ~(0xFu << 20)) | (0x2u << 20);

    for (;;) {
        GPIOC->BSRR = (1u << (13 + 16));  /* 写 BSRR 高 16 位：PC13 输出低，LED 亮 */
        rough_delay(3000000u);
        GPIOC->BSRR = (1u << 13);         /* 写 BSRR 低 16 位：PC13 输出高，LED 灭 */
        rough_delay(3000000u);
    }
}
```

预期现象：开发板的 PC13 LED 以约 1–2 Hz 闪烁。调试器停在 `main` 后，在 Watch 窗口观察 `g_data` 应为 `0x12345678`，`g_bss[0]` 应为 `0`；查看 `_sidata`、`_sdata`、`_ebss` 与 `_estack` 的值，应与 `.map` 中的地址一致。若 `g_data` 变成 `0` 或 `g_bss` 出现随机值，优先怀疑复位入口没有执行搬运，而不是 LED 电路。

## 编译、烧录与 `.map` 精读

### 编译、链接与镜像生成

把启动文件、链接脚本与 `main.c` 放在同一工程目录，`main.c` 需要包含 STM32F10x 标准外设头文件与 CMSIS。下面给出一条可直接改路径使用的编译命令（`startup_stm32f103c8.s`、`system_stm32f10x.c`、`main.c` 以及对应头文件需在工程内）：

```bash
# STM32F103C8（F1）工程：编译、链接、生成 .map 与 .bin
arm-none-eabi-gcc -mcpu=cortex-m3 -mthumb -O2 -g -Wall -Wextra \
  -ffunction-sections -fdata-sections -DSTM32F10X_MD \
  -Iinc -ICMSIS \
  startup_stm32f103c8.s main.c system_stm32f10x.c \
  -T STM32F103C8Tx_FLASH.ld \
  -Wl,--gc-sections -Wl,-Map=blink.map \
  -specs=nano.specs -specs=nosys.specs \
  -o blink.elf

arm-none-eabi-size blink.elf
arm-none-eabi-objcopy -O binary blink.elf blink.bin

# 通过 ST-Link 烧录并校验（SWD：SWDIO=PA13，SWCLK=PA14，GND，3.3V）
openocd -f interface/stlink.cfg -f target/stm32f1x.cfg \
  -c "program blink.elf verify reset exit"
```

链接时没有加 `-nostartfiles`，因此 newlib 的 `crti.o` 等仍会参与链接，为 `__libc_init_array` 提供 `_init`；但程序入口由向量表和 `ENTRY(Reset_Handler)` 决定，`crt0` 的 `_start` 不会被调用，其代码段通常也会被 `--gc-sections` 回收。若误加 `-nostartfiles` 后出现 `undefined reference to _init`，正是这个原因。`-specs=nano.specs` 启用 newlib-nano 以节省 Flash；`-specs=nosys.specs` 提供最小系统调用桩，避免链接 `_write` 等失败。

### `.map` 与 `size` 的读法

`arm-none-eabi-size` 给出四列：`text` 是只读代码与常量（含向量表与 `.rodata`），`data` 是已初始化数据，`bss` 是零初始化数据与静态预留空间，`dec` 是三者之和。对本次构建，`size` 与 `.map` 的关键内容类似：

```text
$ arm-none-eabi-size blink.elf
   text    data     bss     dec     hex filename
   1452      28    1792    3272     cc8 blink.elf

blink.map 关键片段（节选）：
.isr_vector     0x08000000      0xec  startup_stm32f103c8.o
.text           0x080000ec     0x480  main.o / startup_stm32f103c8.o / ...
.rodata         0x0800056c      0x40  ...
.data           0x20000000      0x1c  main.o
                0x080005ac      0x1c  load address 0x080005ac
.bss            0x2000001c     0x100  main.o
._user_heap_stack
                0x2000011c     0x600
                0x20000718     0x000  PROVIDE(end = .)
_estack = 0x20005000

GDB 验证：
(gdb) break main
(gdb) continue
Breakpoint 1, main () at main.c:16
(gdb) p/x _estack
$1 = 0x20005000
(gdb) p/x _sidata
$2 = 0x080005ac
(gdb) x/4xw 0x20000000
0x20000000: 0x12345678  ...
(gdb) p/x g_bss[0]
$3 = 0x0
```

由此可以算出静态占用（手算过程放在折叠块里，现场只要记住“Flash 看 text+data，RAM 看 data+bss，栈要另算”）：

<details>
<summary>数学推导（可选看）：Flash 与 RAM 占用比例怎么手算</summary>

#### 静态占用

`size` 输出 `text=1452`、`data=28`、`bss=1792`，则：

$$
\text{Flash}_{\text{used}} = \text{text} + \text{data} = 1452 + 28 = 1480\ \text{B}
$$

$$
\text{RAM}_{\text{static}} = \text{data} + \text{bss} = 28 + 1792 = 1820\ \text{B}
$$

#### 占 F103C8 容量的比例

F103C8 有 64 KB Flash 与 20 KB SRAM：

$$
\frac{1480}{65536} \approx 2.26\%, \qquad \frac{1820}{20480} \approx 8.89\%
$$

#### 为什么 data 要算进 Flash

`.data` 的初值必须以加载镜像的形式保存在 Flash 中，所以 Flash 占用是 `text + data` 而不是只算 `text`；运行时它又占 SRAM，所以 RAM 占用是 `data + bss`。若链接脚本把堆栈预留写进 `._user_heap_stack`，这块也会被 `size` 计入 `bss`；因此 `bss` 不等于“纯变量占用”，判断 RAM 是否安全要看“静态变量 + 堆上限 + 实测栈高水位”是否小于 SRAM 容量。

</details>

这里的 1792 B `bss` 已包含 256 B 的 `g_bss`、512 B 堆预留与 1024 B 栈预留。**不要把 `size` 的 `bss` 当作“纯变量占用”**：若堆栈预留写在 `._user_heap_stack`，它同样计入 `bss`，这正是 ld/lld 的常见行为。判断 RAM 是否安全，需要看的是“静态变量 + 堆上限 + 实测栈高水位”是否小于 SRAM 容量；只算 `data + bss` 而不看栈深，是嵌入式项目最典型的隐形溢出。

`.map` 中每个输入段前面会列出贡献它的目标文件，后面是加载地址。看到 `.data` 有两行地址时不必困惑：上一行是 VMA（运行地址），下一行是 LMA（加载地址），`AT>FLASH` 的效果就在这里体现。用 `arm-none-eabi-nm -n blink.elf` 可以按地址排序查看符号；用 `arm-none-eabi-objdump -h blink.elf` 查看节头；用 `arm-none-eabi-objdump -d blink.elf` 对照复位入口与 `main` 的反汇编。OpenOCD 的 `program ... verify reset exit` 会在写入后逐字节校验，若 SWD 连接失败，先检查供电、NRST、SWDIO/SWCLK 与 `BOOT0=0`，再检查芯片是否启用了读保护（RDP）。

SWD 调试时可以在 `main` 下断点，单步观察 `SystemInit` 返回后的 `SystemCoreClock`；也可以在 `Reset_Handler` 中设置断点并执行 `monitor reset halt`，查看 MSP、PC 与 `x/8xw 0x08000000`。如果调试器停在 `Default_Handler` 的死循环里，查看 `SCB->ICSR` 的 VECTACTIVE 字段即可知道当前异常号，再回查向量表与 NVIC 配置。

## 面试高频与速查

**Q：从上电复位到进入 `main`，CPU 具体做了哪些事？**
A：硬件先取向量：从零地址取一个字进 MSP，再取一个字进 PC；随后 `Reset_Handler` 重新设置 SP、把 `.data` 从 Flash 搬到 SRAM、清零 `.bss`，再调用 `SystemInit` 配置时钟、调用 `__libc_init_array` 跑构造函数，最后 `bl main`。现场背成五步：**取向量 → 搬数据 → 清 BSS → 配时钟/初始化 → 进 main**。

**Q：启动文件到底做了什么？为什么每个中断都要写弱符号？**
A：五件事：放向量表、给每个中断提供弱符号默认处理、写复位入口、用 `Default_Handler` 兜底、保证 `.isr_vector` 在最前面。弱符号让未实现的中断回落到死循环而不是链接失败；应用只要定义同名强符号就能覆盖，无需改启动文件。

**Q：向量表第一个字为什么是栈顶，而不是函数地址？Thumb 的 bit 0 又是怎么回事？**
A：这是 Cortex-M 的硬件协议：复位时先装载 MSP，再装载 PC；异常入口处硬件需要合法的栈。向量表第二字起的处理函数地址 bit 0 必须为 1，表示 Thumb 状态，所以 `0x08000101` 的真实入口是 `0x08000100`；手写函数指针漏掉这一位会触发 UsageFault。

**Q：`.data` 为什么有两份地址？`_sidata` 到底指哪一份？**
A：变量运行时必须可写，VMA 在 SRAM；掉电后 SRAM 不保存，初值只能存在 Flash，LMA 在 Flash。链接脚本用 `>RAM AT>FLASH` 表达，`_sidata = LOADADDR(.data)` 指向 Flash 中的那份初值，启动代码从它复制到 `_sdata` 直到 `_edata`。漏写 `AT>FLASH` 会造成加载视图错位或 RAM 溢出。

**Q：`BOOT0`、`BOOT1` 怎么决定启动？量产板怎么接？**
A：`BOOT0=0` 从主 Flash 启动；`BOOT0=1, BOOT1=0` 进系统 Bootloader（串口/USB 下载）；`BOOT0=1, BOOT1=1` 从 SRAM 启动。量产板一般把 `BOOT0` 下拉到地并留测试点，既默认跑用户程序，又能在救砖时拉高进 Bootloader。

**Q：为什么栈顶放在 SRAM 末尾，而不是紧挨 `.bss`？怎么发现栈溢出？**
A：链接器不知道运行时栈有多深，放在 `.bss` 后没有余量；堆和栈还会相向增长。栈顶放 SRAM 末尾并 8 字节对齐、再用 `._user_heap_stack` 预留，链接器才能检查溢出。实际高水位要靠调试器读 SP、栈填充哨兵或 `-fstack-usage` 观察，不能只看预留值。

**Q：程序停在 `Default_Handler` 或 HardFault，第一步查什么？**
A：先看 `SCB->ICSR` 的 VECTACTIVE 或 `IPSR` 确认异常号；再读 MSP 指向的压栈帧，取其中保存的 PC（HardFault 时通常是栈上第 7 个字）定位出错指令；最后回查向量表 `KEEP`、NVIC 使能位与外设标志是否清除。停在 `Default_Handler` 多半是中断处理函数没定义或向量表被 `--gc-sections` 删了。

**Q：把 F103 工程移到 F407，要改哪些地方？**
A：启动文件的向量表（外设中断数不同）、链接脚本的 Flash/SRAM 起点与长度、系统初始化（HSE/PLL、Flash 等待周期、F4 的 FPU 与缓存）、GPIO/RCC 寄存器写法；F4 应用偏移运行时还要设置 `SCB->VTOR`。不能把 F1 的二进制直接烧到 F4 上跑。

**Q：为什么加了 `-nostartfiles` 会报 `_init` 未定义？**
A：`__libc_init_array` 会引用 `_init`，它由 newlib 的 `crti.o` 提供；`-nostartfiles` 把这些启动对象去掉后就必须自己提供 `_init` 桩，或干脆不调用 `__libc_init_array`。普通裸机工程保留默认启动文件即可。

**一句话记住**

- 上电两字：先 SP、后 PC；Thumb 入口的 bit 0 是 1。
- 向量表必须在 Flash 最前，还要 `KEEP`，否则会被 `--gc-sections` 删掉。
- `.data` 两份地址：SRAM 里跑、Flash 里存，搬运源是 `_sidata`。
- 栈顶固定在 SRAM 末尾并向下长；`bss` 里的栈只是预算，不是实测水位。
- 启动顺序铁律：C 运行时环境没就绪前，不调用任何可能依赖全局变量的 C 函数；启动问题先抓 MSP/PC 与向量表前 8 字节，再翻 `.map`。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| 上电后 LED 不亮，调试器显示 PC 停在 `0x1FFFFxxx` | `BOOT0` 被拉高，芯片进入系统存储器 Bootloader，而不是主 Flash | 确认 `BOOT0=0`、`BOOT1` 悬空或接地；重新复位后烧录 |
| 程序运行到 `main` 前就 HardFault，`.map` 显示 `Reset_Handler` 正常 | 向量表首字不是合法 SRAM 地址，或 `_estack` 未按 8 字节对齐/超出 SRAM | 检查 `MEMORY` 的 `RAM` 长度与 `_estack`；用 `monitor reset halt` 查看 MSP 与向量表前 8 字节 |
| 全局变量初值全部为 0，`g_data` 读不到 `0x12345678` | 启动文件未复制 `.data`，或 `_sidata` 未指向 `.data` 的 LMA | 核对 `_sidata = LOADADDR(.data)` 与 `AT>FLASH`；在复制循环前后下断点看 `r0/r2` |
| 未初始化数组仍含随机值，布尔标志偶发误判 | 启动文件未清零 `.bss`，或清零范围到 `_ebss` 提前结束 | 检查 `_sbss/_ebss` 符号与 `.bss` 输出段定义；确认循环按字写入并覆盖全部区间 |
| 链接报 `region RAM overflowed`，但代码量很小 | `.data`/`.bss` 过大，或栈/堆预留占满 SRAM；`.data` 未加 `AT>FLASH` 导致加载地址也落入 RAM | 看 `.map` 中最大的输入段；把大数组改为 `const` 放 Flash，或缩小堆栈预留、换更大 SRAM 型号 |
| 中断触发后进入 `Default_Handler` 死循环 | 外设中断处理函数未定义，弱符号回落到默认死循环；或向量表被 `--gc-sections` 删除 | 定义同名 ISR；确认 `KEEP(*(.isr_vector))` 与 `ENTRY(Reset_Handler)`；检查中断号顺序 |
| `__libc_init_array` 链接报未定义 `_init`，或 C++ 全局对象构造未执行 | 使用了 `-nostartfiles`，或链接脚本缺少 `.init_array` 符号 | 保留 `crti.o` 或自行提供 `_init`；在链接脚本中补齐 `__init_array_start/end` 等符号 |
| 程序偶发跑飞，栈深估算不足 | 只预留 1 KB 栈，深递归、`printf` 或大局部数组把栈踩进 `.bss` | 增大 `_Min_Stack_Size`，避免在栈上放大数组；用栈填充法或 `-fstack-usage` 实测高水位 |
| 烧录后旧程序仍在运行 | Flash 未真正擦除，或 `verify` 后未复位；也可能烧录的是旧 `.elf` | 使用 `program blink.elf verify reset exit`；确认 `.map` 与 `.bin` 的时间戳；必要时 `monitor reset halt` 后重新烧录 |
| 换成自写 Bootloader 后应用中断全部跑飞 | 应用向量表在偏移处，但 `SCB->VTOR` 仍指向 `0x08000000`；或跳转前没关中断/复位外设 | 应用启动第一件事设置 `SCB->VTOR = APP_BASE`，链接脚本把 Flash `ORIGIN` 改为应用基址；跳转前关中断、清挂起、设 MSP |
| 调试器能连上，但下载后 PC 停在 `0x00000000` 附近 | 向量表首字为 0（`.isr_vector` 未被链接进镜像，或 `_estack` 未定义），或启动文件没参与链接 | 看 `.map` 中 `.isr_vector` 是否有 0xEC；确认启动文件在编译命令里；检查 `ENTRY(Reset_Handler)` |
| `size` 显示 RAM 未满，但变量被踩、随机死机 | 只算了 `data+bss`，没算实际栈深；或大局部数组、深递归、中断里 `printf` | 用 `-fstack-usage`、栈哨兵填充实测；大数组改静态；缩短 ISR 与深调用链；必要时增大 `_Min_Stack_Size` |

### 排错命令与定位步骤

**步骤 1：先看占用与符号，确认镜像结构。**

```bash
# 1) 看各段大小与总占用
arm-none-eabi-size -A build/blink.elf

# 2) 按地址列出关键符号，核对 _estack/_sidata/_sdata/_edata/_sbss/_ebss
arm-none-eabi-nm -n build/blink.elf | grep -E ' (_estack|_sidata|_sdata|_edata|_sbss|_ebss|Reset_Handler|main)$'

# 3) 看向量表第一个字是否等于 _estack、第二个字是否为 Thumb 入口
arm-none-eabi-objdump -s -j .isr_vector build/blink.elf
```

预期：`_estack` 在 SRAM 末尾（如 `0x20005000`）；`.isr_vector` 第一行为 `20005000`，第二行形如 `01010008`（小端，即 `0x08000101`）。若第二个字是 `00000000`，说明向量表没被正确生成或链接。

**步骤 2：用 OpenOCD 停住内核，读 MSP/PC 与向量表。**

```bash
# 不需要 GDB，直接让 OpenOCD 复位停住并打印寄存器与向量表
openocd -f interface/stlink.cfg -f target/stm32f1x.cfg \
  -c "init; reset halt; reg sp pc; mdw 0x08000000 8; exit"
```

预期输出中 `sp` 应为 `0x20005000` 左右（SRAM 范围内），`pc` 应为 `0x08000xxx`（Flash 内），`mdw` 的前两个字分别是 `20005000` 和 `08000101`（地址加 1 的 Thumb 入口）。若 `pc` 落在 `0x1ffffxxx` 或 `0x00000000`，回到 `BOOT0` 与向量表检查。

**步骤 3：GDB 在复位入口单步，验证 `.data` 循环。**

```text
(gdb) monitor reset halt
(gdb) x/8xw 0x08000000          # 向量表前 8 个字
(gdb) b Reset_Handler
(gdb) c
(gdb) p/x $sp                   # 应为 0x20005000
(gdb) p/x _sidata               # .data 的 Flash 加载地址
(gdb) p/x &g_data               # 应落在 .data 区间内
(gdb) si 12                     # 单步过复制循环，或 b *(_sdata+...) 观察
(gdb) x/4xw &g_data             # 应能看到 0x12345678
```

**步骤 4：卡在 HardFault/`Default_Handler` 时，读异常号与压栈现场。**

```text
(gdb) p/x $sp
(gdb) x/8xw $sp                 # 异常压栈帧：R0-R3、R12、LR、PC、xPSR
(gdb) p/x *(unsigned int*)0xE000ED04   # SCB->ICSR：低 9 位为 VECTACTIVE
(gdb) p/x *(unsigned int*)0xE000ED28   # SCB->CFSR：看是总线/用法/存储器哪类错误
(gdb) info registers
```

异常栈帧中第 7 个字（`$sp + 0x18`）是出错时保存的 PC，拿它对照反汇编即可找到触发指令；F4 使用 FPU 时栈帧可能扩展，需结合 `EXC_RETURN` 判断偏移。若 VECTACTIVE 是外设 IRQ 号而函数停在 `Default_Handler`，说明该中断没有实现；若是 3（HardFault），结合 CFSR 判断是取指、非对齐还是非法状态。

**步骤 5：串口不可用时的“点灯法”粗定位。**

在 `Reset_Handler` 的 `main` 调用前、`SystemInit` 前后分别插入翻转 PC13 的代码（或写一个 `early_blink()`），用示波器/肉眼判断执行到哪一步。适合没有 SWO、串口还没初始化的 bring-up 早期。

### 工程实践建议

- **启动文件与链接脚本进版本库**，不要每次都靠 CubeMX 覆盖生成；升级工具链后先看一次 `.map` 差异。
- **给 `Reset_Handler` 里每个阶段留可观测点**：调试阶段可以在 `SystemInit` 前后翻转测试引脚，或保留一个 `.noinit` 阶段的“启动阶段码”，死机后读它最快定位。
- **把 `-Wl,--print-memory-usage` 加进构建**，CI 里保存 `.map` 与 `size` 输出，Flash/RAM 超阈值即告警。
- **Bootloader 跳转前做三件事**：关全局中断、清 NVIC 挂起与 SysTick、设置 MSP 与 `SCB->VTOR`；应用链接脚本的 `ORIGIN` 与 Bootloader 的跳转地址必须一致。
- **量产固件保留救砖路径**：`BOOT0` 测试点、串口/USB DFU 入口或 SWD 焊盘；同时用读保护防止固件被读出，但要确认 RDP 等级不会锁死调试口。
- **不要用“能跑”判断栈安全**：每次大改后检查栈高水位；中断里禁止 `printf`、`malloc` 与深递归。

## 实战小任务

**任务：给最小工程“做体检”，用 15–30 分钟核对启动链的每个契约。**

目标：在 F103C8（Blue Pill 或最小系统板）上编译并烧录第 1 章的 `main.c`，用 `size`、`.map`、OpenOCD/GDB 核对向量表、`.data` 搬运与栈顶，并故意制造一次启动失败再定位它。

步骤：

1. 建目录并放入 `startup_stm32f103c8.s`、`STM32F103C8Tx_FLASH.ld`、`main.c`、CMSIS 与标准外设头文件；按“编译、烧录与 `.map` 精读”的命令生成 `blink.elf`、`blink.map`、`blink.bin`。
2. 记录 `arm-none-eabi-size blink.elf` 的四列数值，并在 `blink.map` 中找到 `.isr_vector`、`.text`、`.data` 的 VMA/LMA、`.bss` 与 `._user_heap_stack`，填一张自己的“内存体检表”。
3. 执行 `openocd -f interface/stlink.cfg -f target/stm32f1x.cfg -c "init; reset halt; reg sp pc; mdw 0x08000000 4; exit"`，记录 `sp`、`pc` 与向量表前两个字。
4. 用 GDB 在 `main` 停住，执行 `p/x _estack`、`p/x _sidata`、`x/4xw &g_data`、`p/x g_bss[0]`。
5. **故意破坏一次**：把链接脚本里的 `>RAM AT>FLASH` 改成 `>RAM` 重新编译，观察链接报错或 `size` 异常；再改回。随后把 `_estack` 改为 `ORIGIN(RAM) + 0x100`（落在 `.bss` 中间）重新烧录，观察是否立即 HardFault，并用步骤 4 的现场信息解释原因。
6. 恢复正确版本，确认 LED 以约 1 Hz 闪烁、`g_data` 为 `0x12345678`。

预期输出：`size` 的 `text` 约 1.4–1.6 KB、`data` 几十字节、`bss` 约 1.7 KB（含堆栈预留）；OpenOCD 打印 `sp = 0x20005000`、`pc` 在 Flash 内，`mdw 0x08000000` 前两字为 `20005000` 与 `08000101` 左右；GDB 中 `g_data` 为 `0x12345678`、`g_bss[0]` 为 0。

验收标准：

- 能在 `.map` 中指认 `.isr_vector`、`.data` 的 VMA 与 LMA，并说出 `_sidata` 对应哪一行。
- 能解释 `0x08000101` 中最低位 1 的含义，以及 `sp` 为什么等于 `_estack`。
- 故意改坏 `AT>FLASH` 或 `_estack` 后，能说出症状与根因，并成功恢复。
- 团队里换一块板子时，你能按这套流程在 30 分钟内判断“是启动链问题还是硬件问题”。

可选扩展：给工程加一个 HardFault 处理函数，把压栈 PC 写入一个全局变量，并在重启后用 GDB 读出；或做一个偏移 `0x08004000` 的最小 Bootloader，跳转前设置 `SCB->VTOR`，验证应用中断仍能工作。

## 本章小结

- 上电时硬件只做两件事：从零地址取 MSP、从 `0x04` 取 PC；`BOOT0/BOOT1` 决定零地址别名指向主 Flash、系统 Bootloader 还是 SRAM。Thumb 入口地址的 bit 0 必须为 1。
- 向量表前 16 项由架构固定，后面是外设中断；F103C8 共 236 B，F407 共 392 B。`.isr_vector` 必须放 Flash 最前并用 `KEEP` 保住。
- 启动文件负责放向量表、提供弱符号默认处理、搬运 `.data`、清零 `.bss`、调用 `SystemInit` 与 `__libc_init_array`，最后进入 `main`；顺序铁律是“C 运行时环境就绪后再调用 C 函数”。
- 链接脚本用 `MEMORY` 描述物理存储，用 `SECTIONS` 决定段位置；`.data` 用 `>RAM AT>FLASH` 实现 VMA/LMA 分离，`_sidata = LOADADDR(.data)` 是复制源；`_estack` 固定在 SRAM 末尾并向下增长。
- 算容量时 Flash 看 `text + data`，RAM 看 `data + bss`，但 `bss` 可能已含堆栈预留；栈深必须实测，不能只信预留值。
- 排查启动问题按“向量表前两字 → MSP/PC → `.map` → 异常号与压栈帧 → 反汇编”的顺序走，比盲改代码快得多。

## 动手练习与思考题

1. **向量表与 `.text` 起始地址**：STM32F103C8 有 43 个外设中断，向量表从 `0x08000000` 开始。若 `.isr_vector` 紧贴 Flash 起始且不插入额外对齐，`.text` 的对齐边界从哪个地址开始？把器件换成有 82 个外设中断的 STM32F407 后，这个地址变为多少？

<details>
<summary>参考答案与解题思路</summary>

F103C8 向量表项数为 $16 + 43 = 59$，每项 4 B，总长 $59 \times 4 = 236\ \text{B} = \text{0xEC}$。因此 `.text` 从 $0x08000000 + 0xEC = 0x080000EC$ 开始，且 `0xEC` 本身是 4 的倍数，满足 `.text` 的 4 字节对齐要求。

F407 有 82 个外设中断，总项数 $16 + 82 = 98$，长度 $98 \times 4 = 392\ \text{B} = \text{0x188}$，因此 `.text` 从 $0x08000188$ 开始。`0x188` 是 8 的倍数，也符合常见对齐要求。注意不同 F4 型号的外设中断数量可能不同，应以具体启动文件中的向量项数为准；这个计算也解释了为什么换芯片时必须同时替换启动文件与链接脚本。

</details>

2. **Flash 与 RAM 占用核算**：某 F103C8 工程链接后 `size` 为 `text = 6200 B`、`data = 64 B`、`bss = 2288 B`（其中已含 512 B 堆与 1024 B 栈预留）。请计算 Flash 与静态 RAM 占用比例；若实测栈高水位达到 1400 B，说明为什么“`bss` 里已经有 1024 B 栈预留”仍可能不安全，并给出改进方案。

<details>
<summary>参考答案与解题思路</summary>

Flash 占用为 `text + data`，因为 `.data` 的初值必须在 Flash 中留一份加载镜像：

$$
\text{Flash}_{\text{used}} = 6200 + 64 = 6264\ \text{B}, \qquad
\frac{6264}{65536} \approx 9.56\%
$$

静态 RAM 占用为 `data + bss`：

$$
\text{RAM}_{\text{static}} = 64 + 2288 = 2352\ \text{B}, \qquad
\frac{2352}{20480} \approx 11.48\%
$$

`bss` 中的 1024 B 是链接脚本按 `_Min_Stack_Size` 预留的**上限预算**，并不代表程序实际栈深；若实测高水位 1400 B，则真实栈会超出这块预留 376 B，继续向下写入 `._user_heap_stack` 之前的区域，甚至覆盖 `.bss` 变量。改进方式是把 `_Min_Stack_Size` 提高到至少 1536 B 或 2048 B 并重新核算 RAM，同时排查深递归、在栈上分配大数组、在中断中调用 `printf` 等栈消耗源；若 RAM 紧张，可优化数据结构、改用静态缓冲区，或换用 SRAM 更大的型号。

</details>

3. **为什么 `.data` 需要两份地址**：请解释 `.data` 的 VMA 与 LMA 分别是什么、为什么不能把可写全局变量直接放在 Flash 中执行；若链接脚本漏写 `AT>FLASH`，会发生什么？`_sidata` 应该取哪一行地址？

<details>
<summary>参考答案与解题思路</summary>

`.data` 保存有初值的可写全局变量，运行时 CPU 用 `str` 等指令修改它，因此 VMA 必须是可读写的 SRAM 地址；但掉电后 SRAM 不保存内容，初值必须放在非易失的 Flash 中，于是 LMA（加载地址）位于 Flash。两者的差值由启动代码搬运，使变量在 `main` 之前就具备正确初值。

若漏写 `AT>FLASH`，链接器会把 `.data` 按 VMA 放入 RAM 区域，但 ELF 加载器仍会尝试把初值写入 RAM；对裸机而言，这会让镜像的加载视图与 Flash 布局错位，可能造成 RAM 区域溢出、镜像巨大空洞，或调试器加载后初值仍然丢失。`_sidata` 必须取 `.data` 的加载地址，即 `LOADADDR(.data)`，对应 `.map` 中 `.data` 下方以 `load address` 标注的那一行；`_sdata` 与 `_edata` 则取 SRAM 中的 VMA 起止地址。启动代码从 `_sidata` 读、向 `_sdata` 写，直到 `_edata`。

</details>

4. **启动顺序排错**：某工程把 `SystemInit()` 放在复制 `.data` 之前，且 `.bss` 清零放在 `main` 之前的最后一步。结果 `SystemCoreClock` 在 `main` 中显示为 0，某些依赖 `SystemInit` 写入的全局变量也没有生效。请分析原因，并说明启动顺序应满足哪些依赖关系。

<details>
<summary>参考答案与解题思路</summary>

`SystemInit` 是 C 函数，可能读写全局变量（例如设置 `SystemCoreClock`）。如果它在复制 `.data` 之前运行，它写入的全局变量地址会落在 SRAM 的 `.data` 区域；随后启动代码执行复制循环，把 Flash 中的旧初值覆盖回去，于是 `SystemCoreClock` 等变量被“回滚”为初值。若 `.bss` 清零更晚，还会把 `SystemInit` 依赖的未初始化状态清掉。

启动顺序应满足：先保证 C 语言运行时环境可用（`.data` 有正确初值、`.bss` 已清零），再调用任何可能依赖全局变量的 C 函数；`SystemInit` 与 `__libc_init_array` 都应在数据搬运完成后调用。可以按“设置 MSP → 复制 `.data` → 清零 `.bss` → `SystemInit` → `__libc_init_array` → `main`”排列。若某些模板把 `SystemInit` 放在复制前，必须确认它不依赖任何已初始化全局变量，否则就是一个隐蔽的时序 bug。

</details>
