---
category: 编程开发实战
date: 2026-12-01
draft: false
series: embedded
series_order: 1
series_title: 嵌入式开发入门
tags: [嵌入式, 单片机]
title: 嵌入式 01 · 概览与开发环境
---

## 本篇你要学会

- 说清 MCU、MPU、SoC 三者的边界，能根据联网、算力、功耗和实时性需求挑一块开发板。
- 理解交叉编译（Cross Compilation），说清 arm-none-eabi-gcc 名字里每一段的含义，并成功跑起第一条编译命令。
- 会用 ST-Link 烧录程序，会用 SecureCRT 或 minicom 打开串口，看到单片机发出的第一行字。
- 画出寄存器、LL、HAL 三层的层次关系，知道初学阶段该先学哪一层。
- 独立搭出一个最小点灯工程，弄清启动文件、链接脚本和 main 函数各自负责什么。

## 从一颗闪着的灯说起

把一块蓝色的 STM32 最小系统板插上电脑，写十几行代码，编译、烧录，板载的 LED 就开始一秒一闪。这个过程中没有显示器、没有操作系统、甚至没有键盘，程序直接从 Flash 里取指令执行，这就是嵌入式开发最朴素的形态。它和写桌面程序最大的区别在于：你的程序就是这台设备的大脑，一断电，一切归零，所以每一次点亮都值得亲眼确认。

嵌入式系统（Embedded System）指嵌入在设备内部、为特定功能服务的计算机系统。空调里的温控板、电动车的电池管理单元、无人机的飞控、扫地机器人的主控，都是它。常见特点是资源受限、长期无人值守、对实时性有要求、软硬件紧耦合。这些特点决定了它的开发方式：代码要小，启动要快，出问题时可能没有屏幕可看，只能靠串口和示波器。

## MCU、MPU 与 SoC：三个容易混的词

**微控制器（Microcontroller Unit, MCU）** 是把处理器核、Flash、SRAM 和常用外设（GPIO、定时器、串口、ADC 等）集成在一颗芯片里的器件。它通常不带内存管理单元（Memory Management Unit, MMU），不能跑完整的 Linux，习惯上跑裸机程序或实时操作系统（Real-Time Operating System, RTOS）。我们全程使用的 STM32F103C8T6 就是典型 MCU：Cortex-M3 内核，主频 72 MHz，64 KB Flash，20 KB SRAM，48 个引脚，资料极多，一块最小系统板十几块钱，非常适合入门。

**微处理器（Microprocessor Unit, MPU）** 更强调算力，芯片本身通常只负责运算，内存、存储、外设挂在板子上，并且带有 MMU，可以运行 Linux 这类需要虚拟内存（Virtual Memory）的系统。树莓派（Raspberry Pi）主控就是一颗 MPU，配套一整块单板计算机（Single Board Computer, SBC）。

**片上系统（System on Chip, SoC）** 描述的是集成方式而非定位：把处理器、图形处理、内存控制器、无线模块、各种外设塞进同一颗硅片。今天的 MCU 和 MPU 基本都是 SoC，所以"MCU 还是 SoC"这种问法本身就不太成立，真正要回答的是"这颗芯片带不带 MMU、能不能跑 Linux"。

选型时按需求倒推：只做采集和控制、对成本和功耗敏感、希望实时响应，选 STM32 一类的 MCU；需要 Wi-Fi、蓝牙、扫码、语音这类联网功能，选 ESP32；需要摄像头、图形界面、跑复杂协议栈，选树莓派一类的 Linux 单板机。若想两者都要，常见做法是"MCU 做实时控制 + 树莓派做联网与界面"。

| 平台 | 内核与主频 | 内存规模 | 典型系统 | 适合场景 |
| --- | --- | --- | --- | --- |
| STM32F103C8T6 | Cortex-M3，72 MHz | 64 KB Flash，20 KB SRAM | 裸机 / FreeRTOS | 入门教学、电机控制、低功耗采集 |
| STM32F407 | Cortex-M4F，168 MHz | 512 KB Flash，192 KB SRAM | 裸机 / FreeRTOS | 音频、图像处理、复杂控制 |
| ESP32 | Xtensa LX6 双核，240 MHz | 4 MB Flash 起，520 KB SRAM | ESP-IDF / FreeRTOS | 物联网、Wi-Fi 蓝牙网关 |
| 树莓派 4B | Cortex-A72 四核，1.5 GHz | 内存 2 GB 起，系统在 SD 卡 | Linux | 边缘计算、视觉、服务器 |

## 交叉编译：在电脑上造另一颗芯片的程序

你在电脑上写 C 代码，本机的 GCC 生成的是 x86 指令，STM32 根本不认识。编译器、汇编器、链接器这一套工具必须换成专门生成 ARM 指令的版本，这就是交叉编译工具链（Toolchain）。"交叉"指的是编译所在的平台（宿主机，Host）与程序运行的平台（目标机，Target）不同。

工具链的名字 `arm-none-eabi-gcc` 可以拆成三段：`arm` 是目标指令集，`none` 表示没有操作系统（裸机），`eabi` 是嵌入式应用二进制接口（Embedded Application Binary Interface）。如果看到 `arm-linux-gnueabihf-gcc`，说明它是给跑 Linux 的 ARM 板子用的，带硬浮点，不要拿它编译裸机工程。工具链里除了 gcc，还有几个常用成员：`arm-none-eabi-objcopy` 负责把 ELF 转成二进制或十六进制，`arm-none-eabi-size` 统计代码与数据占用的空间，`arm-none-eabi-objdump` 反汇编，`arm-none-eabi-gdb` 配合调试器在线调试。

Linux 下的安装命令：

```bash
sudo apt install gcc-arm-none-eabi binutils-arm-none-eabi \
    libnewlib-arm-none-eabi gdb-multiarch openocd minicom
arm-none-eabi-gcc --version          # 确认编译器可用
arm-none-eabi-gcc -dumpmachine       # 应输出 arm-none-eabi
```

macOS 可用 `brew install --cask gcc-arm-embedded` 和 `brew install openocd minicom`；Windows 则到 ARM 官网下载 GNU Toolchain 安装包，把 `bin` 目录加进 `PATH`，然后重开终端。装完先用上面的 `-dumpmachine` 验证，看到 `arm-none-eabi` 才算成功。

源码到可执行文件要经过预处理、编译、汇编、链接四步：`.c` 变成 `.o` 目标文件，再由链接器按链接脚本（Linker Script）拼成 `.elf`。ELF 带调试信息和段信息，烧录器直接认它；`objcopy` 去掉这些元数据，才得到能写进 Flash 的 `.bin` 或 `.hex`。

## 烧录与串口：让程序跑起来，让眼睛看到

**烧录** 常见两条路：SWD（Serial Wire Debug）调试接口，以及串口下载。SWD 只需 `SWDIO`、`SWCLK`、`GND`、`3V3` 四根线，能下载也能断点调试，最推荐。烧录器选 ST-Link V2、DAP-Link 或 J-Link；STM32 板子上 SWD 的四个引脚通常就在排针末端。接线前务必确认目标板本身的供电电压，不要把 5 V 接到 3.3 V 的引脚上。

**串口调试** 是嵌入式工程师的"显示器"。买一个 USB 转 TTL 模块（芯片常见 CH340、CP2102），把模块的 `RXD` 接单片机的 `TX`、`TXD` 接单片机的 `RX`，`GND` 与板子共地。电脑上会多出一个 COM 口或 `/dev/ttyUSB0`。串口助手可以用 Windows 上的 SecureCRT、PuTTY，也可以直接用 Linux 的 minicom。参数约定为 115200 波特率、8 位数据、无校验、1 位停止位（简称 8N1），关闭硬件流控。

```bash
minicom -D /dev/ttyUSB0 -b 115200   # 打开串口；退出先按 Ctrl+A，再按 X
# 第一次使用若提示无权限：sudo usermod -aG dialout $USER，重新登录生效
```

程序里往串口写一行字，电脑屏幕上就能看到，调试立刻有了落脚点。后面几章会反复用到这个办法。

## 寄存器、LL 与 HAL：三层到底谁在谁上面

同一个"把 PC13 拉低"，ST 官方提供了三种写法。**寄存器（Register）** 是直接改芯片的配置寄存器，最贴近硬件，代码短、效率高，但可读性差、移植麻烦；**LL（Low Layer）** 是轻量的内联函数封装，基本一条语句对应一个寄存器操作，保留效率和可控性；**HAL（Hardware Abstraction Layer）** 是面向功能的驱动库，带句柄、状态机和超时，用起来省心，代价是代码体积大、执行路径长。它们的关系是：

```text
应用代码 (main.c)
   ├── HAL 驱动 (HAL_GPIO_WritePin ...)      ← 面向功能、带状态机
   │      └── 底层寄存器读写
   ├── LL 驱动 (LL_GPIO_SetOutputPin ...)    ← 轻量内联封装
   │      └── 底层寄存器读写
   └── 直接操作寄存器 (GPIOC->BSRR = ...)    ← CMSIS 头文件定义的结构体
            └── 外设寄存器 (内存映射地址)
```

学习顺序建议"先寄存器、后 HAL"：先用寄存器点灯，弄懂时钟使能、引脚配置、寄存器位操作，再看 HAL 就能看出它在做什么；进入项目后改用 HAL 和 STM32CubeMX 生成初始化代码，提高开发速度。两者可以混用，但同一个外设初始化时不要混着来，否则后写的会覆盖先写的。HAL 不是万能的，某些时序严格或需要极限性能的场合，直接写寄存器仍然是最稳妥的办法；STM32F1、F4 的 HAL 版本也会随 Cube 软件包更新，细节以你手中版本的源码为准。

## 最小点灯工程长什么样

不用任何生成器，一个能跑的工程至少需要三个文件：

- `startup_stm32f103xb.s`：启动文件，建立栈和中断向量表，跳转到 SystemInit 与 main。
- `stm32f103c8t6.ld`：链接脚本，Flash 从 0x08000000 起 64 KB，RAM 从 0x20000000 起 20 KB。
- `main.c`：业务代码。

启动文件会在上电后清空 `.bss` 段、拷贝 `.data` 段，然后进入 `main`。链接脚本把所有代码段、数据段安排到正确的地址，所以目标文件即使编译成功，链接脚本不对也照样跑不起来。下面的 `main.c` 做了三件事：开 GPIOC 时钟、把 PC13 配成推挽输出、循环翻转。

```c
#include "stm32f103xb.h"

static void delay(volatile uint32_t n)
{
    while (n--) { __asm__("nop"); }   /* 空转延时，仅用于演示 */
}

int main(void)
{
    RCC->APB2ENR |= RCC_APB2ENR_IOPCEN;             /* 1. 打开 GPIOC 时钟 */
    GPIOC->CRH = (GPIOC->CRH & ~(0xFUL << 20)) | (0x2UL << 20); /* 2. PC13 推挽输出 2 MHz */
    for (;;) {
        GPIOC->BSRR = 1UL << 13;    /* 输出高：BSRR 低 16 位写 1 */
        delay(400000);
        GPIOC->BRR = 1UL << 13;     /* 输出低：BRR 对应位置 1 */
        delay(400000);
    }
}
```

编译、转换、烧录的命令如下，路径按实际文件位置替换。`-mcpu` 与 `-mthumb` 指定生成 Cortex-M3 的 Thumb 指令。

```bash
arm-none-eabi-gcc -mcpu=cortex-m3 -mthumb -O2 -Wall -nostdlib \
    -T stm32f103c8t6.ld startup_stm32f103xb.s main.c -lgcc -o blink.elf
arm-none-eabi-objcopy -O binary blink.elf blink.bin
arm-none-eabi-size blink.elf                       # 看 text/data/bss 各占多少
openocd -f interface/stlink.cfg -f target/stm32f1x.cfg \
    -c "program blink.elf verify reset exit"       # 通过 SWD 烧录并复位
```

不同版本的 OpenOCD 接口配置文件名字略有差异，老版本用 `interface/stlink-v2.cfg`，以本机 `share/openocd/scripts` 下的实际文件为准。CubeMX 用户还有一条更省事的路：生成工程后在 IDE 里点下载即可。

成功标志是板上的 LED 以约一秒的周期闪烁。注意市面上很多 STM32F103 最小系统板的 LED 接在 PC13 且为低电平点亮，所以"写高"反而是灭；如果你的板子灯不亮或常亮，先用万用表量一下 PC13 电压，再看 LED 极性，不要急着怀疑代码。PC13 驱动能力较弱，只用它点 LED 就对了。

> 说明：本章以及后面各章的示例以 STM32F103C8T6（Blue Pill 类最小系统板）为主，GPIO 用 STM32F1 的 CRL/CRH 写法；凡是与 STM32F4 差异明显的地方，都会单独指出。

## 常见的坑

- **终端报"arm-none-eabi-gcc 不是内部或外部命令"**：安装包没有加进 PATH，或者加了但没重开终端；Linux 下也可能是只装了 gcc 没装 binutils。
- **串口全是乱码**：最常见是单片机和串口助手波特率不一致，其次是两边没有共地，或者开发板时钟没配对导致实际波特率偏了。
- **烧录器找不到芯片**：检查 SWDIO/SWCLK 有没有接反、板子是否上电、ST-Link 驱动是否装好；还可能是 BOOT0 没拉低，芯片进入系统存储器模式。
- **下载成功但程序不跑**：确认 BOOT0 接地、按过复位键、链接脚本里 Flash 起始地址是 0x08000000；用调试器停在 main 上并读一下 PC 最快。
- **编译通过但灯毫无反应**：九成是没开外设时钟或引脚模式配错，也就是第 2 章要讲的 GPIO 八种模式；也别忘了 LED 可能是低电平点亮。
- **拿 RS232 或 5 V 电平直接接串口**：TTL 串口和 RS232 电平不同，可能损坏芯片引脚，USB 转 TTL 模块要选 3.3 V 输出。

## 小结

- MCU 是带存储和常用外设的微控制器，MPU 是带 MMU、通常跑 Linux 的处理器，SoC 强调集成方式，选型看需求而非名词。
- 交叉编译是"在 x86 上生成 ARM 代码"，`arm-none-eabi` 表示裸机 ARM 工具链，学会拆解工具链的命名能少走很多弯路。
- 烧录用 SWD 最方便，看 log 靠串口，二者是嵌入式最小调试组合。
- 寄存器、LL、HAL 是同一件事的不同抽象层次，先理解寄存器再用 HAL 最扎实。
- 最小工程由启动文件、链接脚本和 main 组成，三者各司其职，缺一不可。

## 动手练习

1. 安装工具链并执行 `arm-none-eabi-gcc -dumpmachine` 与 `arm-none-eabi-size blink.elf`，分别解释输出里的 `arm-none-eabi` 和 `text/data/bss` 各代表什么。提示：`text` 是代码与只读数据，`data` 是需要加载到 RAM 的已初始化变量，`bss` 是未初始化变量。
2. 只改 `main.c` 里的延时值和 PC13 的输出顺序，让 LED 变成"长亮 2 秒、短闪一次"的节奏，并用手机秒表核对。提示：把两种延时长度排列组合即可，无需改时钟。
3. 在串口线接好后，用 minicom 或 SecureCRT 以 115200 和 9600 分别连接，观察乱码现象；然后改回 115200。提示：乱码但偶尔能看出字符，通常是波特率只差一档。

---

下一章我们钻进芯片内部：把 GPIO 的八种模式和时钟树一次讲透，并分别用寄存器和 HAL 点灯、读按键，看看你刚刚写的每一行到底在改哪个寄存器。
