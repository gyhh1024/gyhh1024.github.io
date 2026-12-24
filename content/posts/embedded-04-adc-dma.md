---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 4
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 04 · ADC 采样、DMA 搬运与乒乓缓冲
summary: 从 SAR ADC 采样时间、规则/注入组到 DMA 乒乓双缓冲，打通连续采集、滤波换算与 DAC 波形输出。附可跑工程、overrun 定位与示波器/GDB 排错，学完能搭稳定的数据采集流水线。
---

## 本章目标与前置知识

温度、光照、电位器电压都是连续量，而 MCU 只认识离散的数字。ADC 把这层物理世界翻译成 12 位整数，DMA 又在 CPU 不知情时把成百上千个样本搬进内存。真正难的不是“读一次 ADC”，而是让采样率、源阻抗、DMA 缓冲与主循环处理形成稳定的流水线：既不能在采样窗口内让输入还没充稳，也不能在搬运时让旧数据被覆盖。

学完本章，你应当能：

- **能配**：独立配置单次、连续、扫描模式与规则组/注入组，正确处理 `EOC`、`OVR`、`JEOC` 与外部触发。
- **能算**：根据源阻抗与采样时间判断读数是否可信；手算 `LSB`、采样率、DMA 半块间隔与 overrun 预算。
- **能写**：搭出“ADC 扫描 + DMA 循环 + HT/TC 中断 + 乒乓处理”的连续采集框架，并实现中值 + 滑动平均 + 电压换算。
- **能查**：用调试器读 `ADC/DMA` 寄存器、用示波器/万用表验证输入与 DAC 输出、用测试引脚测处理耗时，定位读数偏低、抖动、串位、overrun 与 DAC 无输出。
- **能答**：面试里讲清 SAR 采样时间与源阻抗、规则/注入组、为什么多通道必须配 DMA、乒乓缓冲与 `4095/4096` 的取舍。
- **能迁移**：知道 F1（DMA1 Channel1、HT/TC 乒乓）与 F4（DMA2 Stream、DBM 双缓冲、ADC 时钟 36 MHz 上限）的差异，换芯片时知道先改什么。

**前置知识**：第 2 章的时钟树与 GPIO 模拟模式；第 3 章的定时器、TRGO 与中断优先级；C 语言的数组、指针与位运算；了解电压、参考源与 RC 充电。示例以 STM32F103C8（F1，72 MHz，12 位 ADC）为主，并给出 F4（168 MHz，ADC 最高 36 MHz）的通道映射与双缓冲差异。

## 程序员视角：这章用在哪

**工作场景一：传感器与电池电压采集。** 温度、光照、压力、电池电压、电位器、电机电流，最终都要进 ADC。产品里“温度显示跳来跳去”“电池电量突然从 80% 掉到 20%”“电流保护误触发”，一半是前端与采样时间问题，一半是滤波与标定问题。会看源阻抗、会算采样窗口、会配 DMA 的人，能把“偶尔跳一下”变成可复现、可量化的现象。

**工作场景二：高速连续采集与波形。** 振动、音频、电源纹波、电机相电流都需要高采样率连续数据。单次轮询读 ADC 根本跟不上，必须用“定时器触发 + ADC + DMA + 乒乓缓冲”流水线：DMA 写一块，CPU 处理另一块。overrun（处理太慢导致数据被覆盖）是这类项目的头号线上故障，必须靠预算与统计提前发现。

**工作场景三：DAC 输出与自检。** 产线校准、传感器激励、音频输出、闭环给定，常用 DAC + DMA + 定时器输出正弦/三角/任意波形。用 DAC 输出已知电压回接 ADC，是最便宜的自检/标定手段之一；示波器上看阶梯与低通效果，也能反过来验证时钟与 DMA 配置是否正确。工具与开源参考：ST 的 HAL/LL ADC、DMA、DAC 驱动；CubeMX 的 ADC+DMA 生成代码；开源项目里的 `adc_dma.c`、SimpleFOC 的电流采样、Zephyr 的 ADC API、音频/数据采集卡的乒乓缓冲实现。调试用 ST-Link + GDB 读 `ADC1->SR`、`DMA1->ISR`、`DMA1_Channel1->CNDTR`，用示波器/万用表看 PA0/PA4 与 `VREF+`；逻辑分析仪可抓 TIM6 更新与 DAC 阶梯。

- **面试关联**：SAR 采样时间与源阻抗、规则/注入组、多通道为什么必须 DMA、乒乓双缓冲、overrun、滑动平均/中值、`4095` 与 `4096`，是模拟/驱动/嵌入式岗的高频题。
- **工具链**：GDB 读 ADC/DMA 寄存器、示波器看 DAC 阶梯、万用表校参考电压、逻辑分析仪抓触发；会用仪器比背公式更能区分水平。
- **可以后置的细节**：SAR 内部开关电容的精确模型、二阶 RC 建立、DMA 总线仲裁带宽、DAC 输出缓冲的驱动能力；先把“配通 + 算对 + 不丢数”做扎实。
- **交付物**：一个“双通道 ADC + DMA 乒乓 + 滤波 + 电压换算 + DAC 跟随”的可运行工程，以及一份 overrun 预算与自检记录。

## SAR ADC 原理与采样时间

### 逐次逼近与量化

逐次逼近型 ADC 内部有一个采样保持电容、一个比较器和一个逐次逼近寄存器。转换开始时，采样开关闭合，输入电压通过源阻抗 `R_AIN` 对采样电容 `C_ADC` 充电；开关断开后，SAR 从最高位开始逐位试探：把当前猜测值经内部 DAC 转成电压，与电容上保持的电压比较，决定该位是 1 还是 0。12 位 ADC 需要 12 次比较，因此一次转换至少需要 12.5 个 ADC 时钟（含采样与流水线开销）。

若参考电压为 `VREF`、分辨率为 `N` 位，理想情况下每个码字代表一个 LSB：

$$
V_{\text{LSB}} = \frac{V_{\text{REF}}}{2^{12}} = \frac{3.3}{4096} \approx 0.806\ \text{mV}
$$

把输入电压量化成整数时，最大量化误差为半个 LSB（约 0.4 mV）；这是理论下限，实际还受参考源噪声、输入偏置、采样保持与电源纹波影响。很多代码用 `raw * 3.3 / 4095` 换算，把满量程码 4095 映射到 `VREF`；从理想传输函数看，码 4095 对应的是 `VREF - V_LSB`，因此 `/4095` 得到的是“按满量程校准”的显示值，`/4096` 更接近真实输入。两者相差约 0.024%，在 3.3 V 下约 0.8 mV；做精密测量时应先用已知电压标定，而不是纠结分母是 4095 还是 4096。详细推导见折叠块。

<details>
<summary>数学推导（可选看）：LSB、量化误差与 4095/4096 的差别</summary>

#### 量化台阶与电压换算

每个码字代表一个 LSB，输入电压与原始码的关系为：

$$
V_{\text{LSB}} = \frac{V_{\text{REF}}}{2^N}, \qquad
V_{\text{in}} \approx \frac{\text{raw}}{2^N} \times V_{\text{REF}}
$$

3.3 V、12 位时：

$$
V_{\text{LSB}} = \frac{3.3}{4096} \approx 0.806\ \text{mV}
$$

最大量化误差为半个 LSB：

$$
\frac{V_{\text{LSB}}}{2} \approx 0.403\ \text{mV}
$$

#### `/4095` 与 `/4096`

理想传输函数中，码 4095 对应 $V_{\text{REF}} - V_{\text{LSB}}$；若把 4095 直接映射到 `VREF`，相当于把每个码放大约 $4096/4095 \approx 1.000244$ 倍，满量程处偏差约 0.8 mV，相对误差约 0.024%。`/4096` 更接近物理输入，`/4095` 更符合“满量程校准”的直觉；做产品时用两点标定吸收增益与偏置即可。

#### 转换周期

12 位 SAR 需要 12 次逐位比较，加上采样与流水线开销，一次转换 = 采样时间 + 12.5 个 ADC 周期。这个 12.5 会出现在后面的所有吞吐计算里。

</details>

### 采样时间与源阻抗的定量取舍

采样阶段的目标是让 `C_ADC` 上的电压达到输入电压的误差小于半个 LSB。等效 RC 回路的充电过程由源阻抗、内部开关电阻与采样电容决定；12 位精度要求约 9 个时间常数的建立时间。F1 的采样保持电容约 8 pF（以数据手册为准），假设源阻抗 10 kΩ、内部开关电阻可忽略，时间常数约 80 ns，9 倍约 0.72 µs。若 ADC 时钟为 12 MHz，一个采样周期为 83.3 ns，选择 55.5 个采样周期就是 4.63 µs，余量充足。若源阻抗升到 100 kΩ，时间常数约 0.8 µs，9 倍约 7.2 µs，55.5 周期就不够了；此时应把采样时间加到 239.5 周期（约 19.96 µs），或在 ADC 前加运放电压跟随器，把源阻抗降到几百欧。传感器分压电阻取 100 kΩ 时，这个坑非常常见：代码读到的值总比万用表低，且随通道切换更明显。完整推导与参数见折叠块。

<details>
<summary>数学推导（可选看）：RC 建立时间、55.5/239.5 周期与吞吐</summary>

#### 采样窗口内的充电过程

采样开关闭合时，采样电容经源阻抗与内部开关电阻充电，一阶模型为：

$$
V_C(t) = V_{\text{in}}\left(1 - e^{-t/\tau}\right), \qquad \tau = (R_{\text{AIN}} + R_{\text{ADC}})C_{\text{ADC}}
$$

要求残余误差小于半个 LSB，即 $e^{-t/\tau} < 1/2^{N+1}$，于是：

$$
t_{\text{sample}} \ge \tau \ln 2^{N+1} = \tau \ln 8192 \approx 9.01\tau
$$

#### 10 kΩ 与 100 kΩ 的对比

F1 采样电容约 8 pF，忽略内部开关电阻：

- 源阻抗 10 kΩ：$\tau \approx 80\ \text{ns}$，$9.01\tau \approx 0.72\ \mu\text{s}$。12 MHz 下 55.5 周期为 $55.5/12\ \text{MHz} = 4.63\ \mu\text{s}$，约为 $9.01\tau$ 的 6 倍，余量充足。
- 源阻抗 100 kΩ：$\tau \approx 0.8\ \mu\text{s}$，$9.01\tau \approx 7.2\ \mu\text{s}$。55.5 周期只有 4.63 µs，不够；239.5 周期为 $239.5/12\ \text{MHz} \approx 19.96\ \mu\text{s}$，才满足要求。更好的工程解法是加运放跟随器，把源阻抗降到几百欧，而不是一味加长采样时间。

#### 采样档位与吞吐

F1 的 `SMPR1/SMPR2` 每通道 3 位，可选 1.5、7.5、13.5、28.5、41.5、55.5、71.5、239.5 个周期；F4 类似。总转换时间 = 采样周期 + 12.5 个转换周期。

12 MHz ADC 时钟下：

- 1.5 周期：总 14 周期，$14/12\ \text{MHz} \approx 1.167\ \mu\text{s}$，理论吞吐约 857 ksps；
- 55.5 周期：总 68 周期，$68/12\ \text{MHz} \approx 5.67\ \mu\text{s}$，单通道吞吐约 176.5 ksps；
- 239.5 周期：总 252 周期，$252/12\ \text{MHz} = 21.0\ \mu\text{s}$，单通道吞吐约 47.6 ksps。

采样时间不是“越短越快越好”，它必须与源阻抗匹配；降低吞吐换来的可能是完全错误的读数。

</details>

```svg
<!-- caption: 图 4-1：SAR ADC 的采样保持等效电路与采样窗口内的 RC 建立过程 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch4-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">SAR ADC：采样窗口内必须让 C_ADC 充到半个 LSB 以内</text>

  <!-- Equivalent circuit -->
  <rect x="24" y="52" width="340" height="160" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="194" y="72" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">采样保持等效回路</text>
  <circle cx="58" cy="118" r="16" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="58" y="122" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Vin</text>
  <line x1="74" y1="118" x2="100" y2="118" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <rect x="100" y="106" width="52" height="24" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="126" y="122" text-anchor="middle" font-size="10" fill="var(--svg-ink)">R_AIN</text>
  <line x1="152" y1="118" x2="196" y2="118" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="196" y1="100" x2="196" y2="136" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="196" y="92" text-anchor="middle" font-size="10" fill="var(--svg-muted)">采样开关</text>
  <line x1="196" y1="118" x2="232" y2="118" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="232" y1="112" x2="232" y2="154" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="232" y1="154" x2="290" y2="154" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="232" y1="154" x2="232" y2="160" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="224" y1="160" x2="240" y2="160" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="227" y1="166" x2="237" y2="166" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="230" y1="172" x2="234" y2="172" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="252" y="174" font-size="10" fill="var(--svg-muted)">C_ADC ≈ 8 pF</text>
  <line x1="290" y1="154" x2="290" y2="118" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <line x1="290" y1="118" x2="318" y2="118" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <rect x="318" y="98" width="38" height="40" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="337" y="115" text-anchor="middle" font-size="10" fill="var(--svg-ink)">SAR</text>
  <text x="337" y="129" text-anchor="middle" font-size="10" fill="var(--svg-ink)">比较器</text>
  <text x="40" y="198" font-size="10" fill="var(--svg-muted)">τ = (R_AIN + R_ADC) × C_ADC；t_sample ≥ 9.01τ（12 位）</text>

  <!-- Timing / settling graph -->
  <rect x="384" y="52" width="392" height="234" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <text x="580" y="72" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">采样窗口内的电容电压</text>
  <line x1="420" y1="88" x2="420" y2="244" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="420" y1="244" x2="750" y2="244" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="410" y="94" text-anchor="end" font-size="10" fill="var(--svg-muted)">V</text>
  <text x="754" y="248" font-size="10" fill="var(--svg-muted)">t</text>
  <line x1="420" y1="102" x2="750" y2="102" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="654" y="96" font-size="10" fill="var(--svg-muted)">V_in</text>
  <line x1="420" y1="188" x2="750" y2="188" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="622" y="183" font-size="10" fill="var(--svg-muted)">±0.5 LSB 带</text>
  <path d="M 420 244 C 450 170, 470 118, 510 108 C 550 103, 610 102, 750 102" fill="none" stroke="var(--svg-teal)" stroke-width="2.5"/>
  <path d="M 420 244 C 450 195, 470 168, 510 150 C 550 135, 610 126, 750 124" fill="none" stroke="var(--svg-amber)" stroke-width="2"/>
  <line x1="540" y1="88" x2="540" y2="250" stroke="var(--svg-accent)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <text x="544" y="88" font-size="10" fill="var(--svg-accent)">采样结束，开关断开</text>
  <text x="470" y="276" font-size="10" fill="var(--svg-teal)">源阻抗小：55.5 周期足够</text>
  <text x="470" y="294" font-size="10" fill="var(--svg-amber)">源阻抗大：需 239.5 周期或加缓冲</text>

  <!-- Formula panel -->
  <rect x="24" y="286" width="340" height="56" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="38" y="306" font-size="10" fill="var(--svg-ink)">12 位、V_REF=3.3 V：V_LSB = 3.3/4096 ≈ 0.806 mV</text>
  <text x="38" y="326" font-size="10" fill="var(--svg-muted)">转换总时间 = 采样周期 + 12.5 个 ADC 周期</text>
</svg>
```

## ADC 模式、规则组与注入组

### 规则组、注入组与四种模式

STM32 的 ADC 转换序列分为**规则组（Regular）**与**注入组（Injected）**。规则组最多 16 个通道（F1 的 `SQR1` 用 4 位长度，F4 最多 16 个），通常用于常规巡检；注入组最多 4 个通道，像“中断”一样可以打断正在进行的规则组转换，适合电机电流、过流保护等需要高优先级的采样。规则组转换完成后置 `EOC`，注入组置 `JEOC`；若数据尚未被读走又完成一次转换，会置 `OVR`（规则组溢出），原数据可能被覆盖，必须检查。

工作模式由 `CR1/CR2` 控制：

- **单次（Single）**：置 `SWSTART` 或外部触发后，按序列转换一轮就停止；读取 `DR` 后需再次启动。适合低速、按需采样。
- **连续（Continuous）**：置 `CONT=1`，一轮结束后自动从头开始，适合配合 DMA 做连续采集。
- **扫描（Scan）**：`SCAN=1`，按 `SQRx` 中的顺序依次转换多个通道；每个通道转换完成把结果写入 `DR`，若没有 DMA，`DR` 会被后续通道覆盖，因此多通道扫描几乎必须配合 DMA。
- **间断（Discontinuous）**：每触发一次只转换序列中的一部分（1、2、3…个通道），适合分组采集。

F1 的规则组顺序写在 `SQR3/SQR2/SQR1`，长度写在 `SQR1[23:20]`；例如两通道扫描，`SQ1=0`、`SQ2=1`、`L=1`，即 `SQR1 = 1 << 20`、`SQR3 = (1 << 5) | 0`。注入组用 `JSQR`，`JDR1..4` 读结果。F4 的规则组/注入组类似，但寄存器位域与 F1 不同，且 F4 的 ADC 有独立 `ADC_CCR` 公共寄存器、可配置多 ADC 同步模式。

### 参考电压与时钟约束

参考电压的选择直接影响精度。F1 的 `VREF+` 在部分封装中与 `VDDA` 共用，F4 通常有独立 `VREF+` 引脚；把 `VREF+` 接到 3.3 V 的模拟电源时，电源纹波会直接进入转换结果。高精度采集应在 `VREF+`/`VDDA` 就近放 100 nF + 1 µF 去耦，模拟地与数字地单点连接；若输入信号超过 `VREF+`，读数会顶到 4095，甚至通过输入保护二极管影响相邻通道。ADC 时钟上限也要遵守：F1 的 ADCCLK 不得超过 14 MHz（72 MHz 下通常 `/6 = 12 MHz`），F4 最高 36 MHz（PCLK2=84 MHz 时 `/2 = 42 MHz` 超限，通常取 `/4 = 21 MHz`）。

## DMA 搬运与乒乓双缓冲

### 通道、传输模式与标志

DMA 让外设与内存之间直接搬运，不占用 CPU 逐字读写。F1 的 ADC1 使用 DMA1 Channel1，ADC3 用 DMA1 Channel5（具体以参考手册映射表为准）；F4 的 ADC1 使用 DMA2 Stream0 Channel0，ADC2 用 DMA2 Stream2 Channel1，ADC3 用 DMA2 Stream0/1 Channel2。F1 的 DMA 通道没有硬件双缓冲寄存器，通常用“循环模式 + 半传输/传输完成中断”实现乒乓；F4 的 DMA 支持双缓冲模式（DBM，`SxCR.DBM=1`，`M0AR/M1AR` 两块内存自动切换），可在硬件层完成交替。

以 F1 的 ADC1 扫描两通道为例：`CNDTR=256`，`CPAR=&ADC1->DR`，`CMAR=g_dma_buf`，`MINC=1`、`PSIZE=16 位`、`MSIZE=16 位`、`CIRC=1`，并开启 `HTIE` 与 `TCIE`。每完成 128 次搬运产生**半传输中断（HT）**，每完成 256 次产生**传输完成中断（TC）**并回绕。由于每个样本是 16 位半字，缓冲长 256 个半字 = 128 对通道样本；前半段存 64 对，后半段存 64 对。HT 到来时前半段已稳定，DMA 正写后半段；TC 到来时后半段已稳定，DMA 回绕写前半段。CPU 只要在下一个半段被覆盖前处理完当前半段，就实现了“采集与处理并行”的乒乓流水。

```svg
<!-- caption: 图 4-2：ADC 循环 DMA 的乒乓缓冲：半传输与传输完成中断交替通知 CPU -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="ch4-dma" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ch4-cpu" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">乒乓双缓冲：一半给 DMA 写，另一半给 CPU 处理</text>

  <!-- Buffer -->
  <rect x="40" y="58" width="330" height="58" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.5"/>
  <rect x="40" y="58" width="165" height="58" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="122" y="82" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Half A：0..127</text>
  <text x="122" y="100" text-anchor="middle" font-size="10" fill="var(--svg-muted)">64 对 ADC 样本</text>
  <text x="287" y="82" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Half B：128..255</text>
  <text x="287" y="100" text-anchor="middle" font-size="10" fill="var(--svg-muted)">64 对 ADC 样本</text>
  <text x="40" y="142" font-size="10" fill="var(--svg-muted)">g_dma_buf[256]（uint16_t）；CNDTR = 256，CIRC = 1</text>
  <text x="40" y="160" font-size="10" fill="var(--svg-muted)">HT 在搬运 128 次后触发，TC 在 256 次后触发并回绕</text>

  <!-- Timeline -->
  <line x1="40" y1="254" x2="760" y2="254" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="40" y="190" font-size="10" font-weight="700" fill="var(--svg-ink)">时间轴（每格 ≈ 0.725 ms）</text>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="72" y="244">t0</text>
    <text x="228" y="244">t1</text>
    <text x="384" y="244">t2</text>
    <text x="540" y="244">t3</text>
    <text x="696" y="244">t4</text>
  </g>

  <!-- DMA bars -->
  <rect x="72" y="204" width="156" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="150" y="220" text-anchor="middle" font-size="10" fill="var(--svg-ink)">DMA 写 Half A</text>
  <rect x="228" y="204" width="156" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="306" y="220" text-anchor="middle" font-size="10" fill="var(--svg-ink)">DMA 写 Half B</text>
  <rect x="384" y="204" width="156" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="462" y="220" text-anchor="middle" font-size="10" fill="var(--svg-ink)">DMA 写 Half A</text>
  <rect x="540" y="204" width="156" height="24" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="618" y="220" text-anchor="middle" font-size="10" fill="var(--svg-ink)">DMA 写 Half B</text>

  <!-- CPU bars -->
  <rect x="228" y="276" width="156" height="24" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="306" y="292" text-anchor="middle" font-size="10" fill="var(--svg-ink)">CPU 处理 Half A</text>
  <rect x="384" y="276" width="156" height="24" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="462" y="292" text-anchor="middle" font-size="10" fill="var(--svg-ink)">CPU 处理 Half B</text>
  <rect x="540" y="276" width="156" height="24" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
  <text x="618" y="292" text-anchor="middle" font-size="10" fill="var(--svg-ink)">CPU 处理 Half A</text>

  <!-- Markers -->
  <line x1="228" y1="190" x2="228" y2="248" stroke="var(--svg-accent)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch4-dma)"/>
  <text x="234" y="190" font-size="10" fill="var(--svg-accent)">HT：Half A 就绪</text>
  <line x1="384" y1="190" x2="384" y2="248" stroke="var(--svg-accent)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch4-dma)"/>
  <text x="390" y="190" font-size="10" fill="var(--svg-accent)">TC：Half B 就绪，回绕</text>
  <line x1="540" y1="238" x2="540" y2="248" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="546" y="238" font-size="10" fill="var(--svg-teal)">若 CPU 未处理完，后一半会覆盖</text>

  <text x="40" y="330" font-size="10" fill="var(--svg-ink)">CPU 必须在下一块被写完前处理完当前块；否则产生 overrun，数据一致性被破坏。</text>
  <text x="40" y="348" font-size="10" fill="var(--svg-muted)">F4 可用 DMA 双缓冲模式（DBM）在 M0AR/M1AR 间硬件切换；F1 用 HT/TC 实现等效乒乓。</text>
</svg>
```

### 数据一致性与覆盖预算

乒乓缓冲的核心约束是：**CPU 处理一块的时间 < DMA 写下一块的时间**。以上述两通道、12 MHz ADC、55.5 周期采样为例：每次转换（采样 + 12.5 周期）共 68 个 ADC 周期，约 5.67 µs；扫描两通道，一对样本约 11.33 µs；DMA 每搬 128 个半字（64 对）触发 HT，间隔约 0.725 ms。若单通道，则 128 个样本间隔约 0.725 ms，但通道数减半。完整推导见折叠块。

如果主循环处理 64 对样本、做中值/滑动平均只花几十微秒，余量很充足；若在主循环里又做 `printf`、OLED 刷新或 Flash 擦写，处理时间可能超过 0.725 ms，DMA 就会在你读 Half A 时开始覆盖它。代码中应统计 overrun 次数，并把“处理耗时 < 块间隔”当成硬指标。常见缓解方式：增大缓冲（如 512/1024 个半字，代价是延迟增加）、降低采样率或通道数、把处理放到更高优先级任务/中断、在 DMA 之外增加一级“就绪队列”，或者直接用 F4 的 DBM 避免每块重配地址。还要注意：DMA 写内存与 CPU 读内存同时发生时，Cortex-M 的总线仲裁会插入等待周期，极限带宽下要留出余量；`volatile` 只阻止编译器优化，不能替代内存屏障与正确的时序设计。

<details>
<summary>数学推导（可选看）：半块间隔、overrun 预算与数据速率</summary>

#### 单次转换与一对样本

12 MHz ADC 时钟、55.5 周期采样，总转换时间：

$$
T_{\text{conv}} = \frac{55.5 + 12.5}{12\ \text{MHz}} = \frac{68}{12\ \text{MHz}} \approx 5.67\ \mu\text{s}
$$

两通道扫描，一对样本（CH0、CH1）：

$$
T_{\text{pair}} = 2 \times 5.67\ \mu\text{s} \approx 11.33\ \mu\text{s}
$$

#### 半块与整块时间

缓冲 256 个半字 = 128 对样本；半传输 128 个半字 = 64 对：

$$
T_{\text{half}} = 64 \times 11.33\ \mu\text{s} \approx 0.725\ \text{ms}
$$

整块（TC）约 1.45 ms，之后回绕覆盖。CPU 必须在 0.725 ms 内处理完当前半块，否则 DMA 开始写它时会发生覆盖/数据不一致。单通道时每 128 个样本触发 HT，间隔仍约 0.725 ms，但每次只有 128 个样本。

#### 数据速率

每对样本 2 个半字 = 4 B，每秒 1/11.33 µs ≈ 88.2k 对：

$$
R_{\text{DMA}} \approx 88.2\text{k} \times 4\ \text{B} \approx 353\ \text{kB/s}
$$

远低于 F1 DMA 能力，但会持续占用总线周期；若同时有 SPI/I2C DMA，要核算总线竞争。

#### overrun 的判定

处理时间 $T_{\text{proc}}$ 必须满足 $T_{\text{proc}} < T_{\text{half}}$。若主循环处理半块需要 2 ms，则超过 0.725 ms，overrun 必然发生。缓解：缓冲加倍到 512 个半字（半块 1.45 ms）、降通道数或采样率、提高采样时间降吞吐、把滤波移到优先级更高的任务/中断、优化算法（块平均代替逐点排序）或使用 F4 的 DBM。缓冲越大延迟越高，要结合控制环带宽评估。

</details>

## 采样率、吞吐、滤波与电压换算

### 采样率与吞吐计算

单通道吞吐由“采样周期 + 12.5 个转换周期”决定：

$$
f_s = \frac{f_{\text{ADC}}}{N_{\text{sample}} + 12.5}
$$

12 MHz、55.5 周期时约 176.5 ksps。扫描 2 个通道时总转换率仍是 176.5 ksps，但每个通道各分到约 88.2 ksps，每对样本 11.33 µs；扫描 4 个通道时每通道约 44.1 ksps，每轮序列 22.67 µs。DMA 需要按这个总速率搬运：每对 2 个半字（4 B），88.2k 对/s 约 353 kB/s。12 位结果放在 16 位半字里，DMA 的 `MSIZE/PSIZE` 都设 16 位，内存对齐自然满足。

采样时间也不能无限加大：55.5 周期在 12 MHz 下 4.63 µs；239.5 周期约 19.96 µs，连同 12.5 个转换周期共 21.0 µs，单通道吞吐降到约 47.6 ksps。对于 50/60 Hz 工频干扰，采样率与工频成整数比会有混叠风险，工程上可用过采样（如 1 kHz 采样做 16 点平均）或模拟前端加 RC 低通，再配合数字滤波。更完整的吞吐与通道分配计算见折叠块。

<details>
<summary>数学推导（可选看）：单/多通道吞吐、采样时间与工频混叠</summary>

#### 单通道吞吐

$$
f_s = \frac{f_{\text{ADC}}}{N_{\text{sample}} + 12.5}
$$

12 MHz、55.5 周期：

$$
f_s = \frac{12\,000\,000}{55.5 + 12.5} \approx 176.5\ \text{ksps}
$$

239.5 周期：

$$
f_s = \frac{12\,000\,000}{239.5 + 12.5} = \frac{12\,000\,000}{252} \approx 47.6\ \text{ksps}
$$

1.5 周期时总 14 周期，$12\,000\,000/14 \approx 857\ \text{ksps}$。

#### 多通道扫描

总转换率不变，每通道采样率 = 总转换率 / 通道数：

- 2 通道：每通道约 $176.5/2 = 88.2\ \text{ksps}$，每对样本 $2 \times 5.67 = 11.33\ \mu\text{s}$；
- 4 通道：每通道约 $176.5/4 = 44.1\ \text{ksps}$，每轮序列 $4 \times 5.67 = 22.67\ \mu\text{s}$。

2 通道、每对 4 B 时，DMA 速率约 $88.2\text{k} \times 4 = 353\ \text{kB/s}$。

#### 工频混叠

若采样率为 50 Hz 的整数倍，50 Hz 干扰会在频谱上折叠到直流或低频，表现为读数缓慢漂移；工程上用非整数比采样、过采样平均，或在模拟端加 RC 低通（截止频率低于采样率的一半）。过采样 $N$ 点平均可把白噪声方差降为 $1/N$，但会引入群延迟，控制环要计入。

</details>

### 滑动平均与中值滤波

摄像头、传感器与电源噪声叠加在 ADC 读数上。滑动平均（Moving Average）对最近 `N` 个样本求均值：若噪声为白噪声、方差为 `σ²`，`N` 点平均后方差降为 `σ²/N`，信噪比提升约 `10log10(N)` dB；8 点平均约 9 dB，16 点约 12 dB。代价是群延迟：`N` 点平均对线性变化的延迟约 `(N-1)/2` 个采样周期；8 点、0.725 ms/块时约 2.5 ms，若用于快速闭环控制要计入相位滞后。实现时用 32 位累加防止溢出，维护环形缓冲或“累加和 + 减去最旧值”的滑动窗口。

中值滤波（Median）把最近 `N` 个样本排序后取中间值，能有效剔除单点尖峰（如电机换向、继电器动作造成的毛刺），对慢变信号几乎无偏；但排序耗时与 `N` 成正比，`N` 通常取 3、5、7。工程上常见组合是“先中值去尖峰，再滑动平均降噪声”，即本节的实现方式：每 64 个样本求块平均（先降一半噪声与数据量），再对块平均做 5 点中值，最后做 8 点滑动平均。注意块平均本身会引入约 32 个样本的等效窗口延迟，加上中值/滑动平均，总延迟约 4–6 ms；对温度、光照这类慢变量完全可接受，对电流环则需要重新评估。

电压换算建议用整数运算避免浮点开销：

```c
uint32_t mv = (uint32_t)raw * 3300u / 4095u;   /* 按满量程校准 */
```

若 MCU 有 FPU（F4）或需要更高精度，可用浮点并做两点标定：在已知电压 `V1`、`V2` 下读取 `r1`、`r2`，用线性拟合 `V = a·r + b` 修正增益与偏置；这比单独换 4095/4096 更能吸收参考源误差。例：3.3 V 参考、输入 1.650 V 时，理想码约 2048，按 `/4095` 算得 1650 mV；输入 0.800 V 时理想码约 993，算得 800 mV。读数偏低且随通道切换变化，优先检查采样时间与源阻抗；读数抖动大，优先检查参考源、地线与滤波。噪声、群延迟与标定的手算见折叠块。

<details>
<summary>数学推导（可选看）：滑动平均的噪声、群延迟、尖峰抑制与两点标定</summary>

#### 滑动平均

$$
y[n] = \frac{1}{N}\sum_{k=0}^{N-1} x[n-k]
$$

白噪声方差为 $\sigma^2$ 时，$N$ 点平均后方差：

$$
\sigma_y^2 = \frac{\sigma^2}{N}
$$

信噪比提升约：

$$
10\log_{10} N\ \text{dB}
$$

8 点约 9.03 dB，16 点约 12.04 dB。

#### 群延迟

对线性变化信号，$N$ 点平均的等效延迟为：

$$
\tau_{\text{group}} = \frac{N-1}{2}\ \text{samples}
$$

即 8 点、每 0.725 ms 一块时约 $3.5 \times 0.725 \approx 2.54\ \text{ms}$；若前面还有 64 点块平均，块平均本身约 32 个样本的窗口延迟（0.725 ms/块下约 23 ms 的样本级等效），工程上要按实际链路累计。

#### 单点尖峰

输入每 100 块出现一次 +200 LSB 的尖峰：

- 8 点滑动平均把它摊到 8 个输出上，每个输出约抬升 $200/8 = 25\ \text{LSB}$，形成持续 8 块的“鼓包”，尖峰被削弱但仍存在；
- 5 点中值滤波把尖峰完全剔除（只要尖峰在 5 点窗口中是唯一极值，中值仍为正常值）；但对持续多块的干扰可能保留。

所以“中值 + 滑动平均”兼顾去尖峰与降噪声。

#### 两点标定

在已知电压 $V_1, V_2$ 下读取 $r_1, r_2$，线性拟合：

$$
V = a \cdot r + b, \qquad
a = \frac{V_2 - V_1}{r_2 - r_1}, \qquad
b = V_1 - a \cdot r_1
$$

例：3.3 V 参考、输入 1.650 V 时理想码约 2048，按 /4095 算得 1650 mV；输入 0.800 V 时理想码约 993，算得 800 mV。标定能吸收参考源偏差、分压电阻误差与 ADC 增益/偏置误差。

</details>

## DAC 输出与波形验证

F1 的 DAC 通道 1 输出在 PA4，通道 2 在 PA5，均为 12 位、满量程 0–3.3 V（以 `VREF+` 为准）。输出关系为 `V_out = DOR / 4096 × V_REF`。软件可以直接写 `DHR12R1` 让输出变化，也可以用定时器触发 + DMA 自动送出采样表，生成正弦、三角或任意波形。F1 的 DAC 通道 1 对应 DMA1 Channel3，触发源可选 TIM6 TRGO；把 TIM6 配成 64 kHz 更新事件，DMA 循环搬运 64 点正弦表，就能得到 1 kHz 正弦。

TIM6 的 `TRGO` 需设为更新事件（`MMS=010`），DAC 的 `TSEL1=000` 选中 TIM6 TRGO，`TEN1=1`、`DMAEN1=1`。DMA 每收到一次请求就把表中下一个 12 位值写入 `DHR12R1`，DAC 在触发边沿把 `DHR` 转入 `DOR`；循环模式下表送完自动回绕。由于 DAC 输出是零阶保持，示波器上会看到阶梯状正弦，阶梯频率 64 kHz；在输出端加一个 RC 低通（例如 1 kΩ + 10 nF，截止约 15.9 kHz）可平滑阶梯，但会轻微衰减 1 kHz 幅值并引入相移，需按实际负载选择。F4 的 DAC1 对应 DMA1 Stream5 Channel7，TIM6 的定时器时钟是 84 MHz；保持 1 kHz/64 点时可取 `PSC=0, ARR=1311`（84 MHz/1312 ≈ 64.02 kHz，输出约 1.0004 kHz），或 `PSC=1, ARR=655`（42 MHz/656 ≈ 64.02 kHz）。F1 的 DAC 输出缓冲可配置，带负载时需查数据手册的驱动能力与建立时间。手算过程见折叠块。

<details>
<summary>数学推导（可选看）：DAC 电压、正弦表频率与 RC 低通</summary>

#### 输出电压

$$
V_{\text{out}} = \frac{\text{DOR}}{4096} \times V_{\text{REF}}
$$

写入 `DHR12R1` 的值范围 0–4095，对应 0 到 `VREF × 4095/4096`。DAC 建立时间与输出缓冲会影响带载时的实际波形。

#### 正弦频率

DAC 每个触发更新一个表点，输出频率为：

$$
f_{\text{out}} = \frac{f_{\text{TIM6}}}{N_{\text{table}}}
$$

TIM6 更新频率：

$$
f_{\text{TIM6}} = \frac{72\,000\,000}{(\text{PSC}+1)(\text{ARR}+1)}
$$

取 `PSC=0`、`ARR=1124`：

$$
f_{\text{TIM6}} = \frac{72\,000\,000}{1 \times 1125} = 64\,000\ \text{Hz}, \qquad
f_{\text{out}} = \frac{64\,000}{64} = 1000\ \text{Hz}
$$

F4 的 TIM6 时钟 84 MHz，64 点、1 kHz 需约 64 kHz 更新：`PSC=0, ARR=1311` 得 $84\,000\,000/1312 \approx 64.02\ \text{kHz}$，输出约 1.0004 kHz；或 `PSC=1, ARR=655` 得 $42\,000\,000/656 \approx 64.02\ \text{kHz}$。

#### 零阶保持与 RC 低通

DAC 零阶保持产生 64 kHz 的阶梯纹理。1 kΩ + 10 nF 的一阶 RC 截止频率：

$$
f_c = \frac{1}{2\pi R C} = \frac{1}{2\pi \times 1000 \times 10 \times 10^{-9}} \approx 15.9\ \text{kHz}
$$

对 1 kHz 基波衰减很小、相移约几度；对 64 kHz 阶梯有明显抑制作用。负载较重时需加运放缓冲，否则输出幅值与建立时间都会变差。

</details>

## 完整代码与预期结果

以下两个程序都假设启动代码已调用 `SystemInit()` 把 F1 时钟配到 72 MHz；若没有，请先执行第 2 章的 72 MHz 时钟配置。程序一完成双通道扫描、DMA 乒乓、滤波与 DAC 跟随；程序二完成定时器触发 DMA 的正弦波输出。

### 程序一：ADC 扫描 + DMA 乒乓 + 中值/滑动平均 + DAC 跟随

PA0 接 0–3.3 V 信号（光照/电位器），PA1 接第二路；PA4 为 DAC 输出。缓冲 256 个半字，HT/TC 各对应 64 对样本。

```c
/* adc_dma_pingpong.c —— STM32F103C8（F1）：ADC1 双通道扫描 + DMA1 Ch1 乒乓 + 滤波 + DAC */
#include <stdint.h>
#include "stm32f10x.h"

#define ADC_BUF_HALFWORDS 256u
#define ADC_BLOCK_PAIRS   64u

static uint16_t g_dma_buf[ADC_BUF_HALFWORDS];
static volatile uint8_t  s_ready[2];
static volatile uint32_t g_overrun;
static volatile uint32_t g_dma_err;
static volatile uint32_t g_blocks;
static volatile uint16_t g_filtered_raw[2];
static volatile uint32_t g_mv[2];

static uint16_t s_med_hist[2][5];
static uint32_t s_med_pos[2];
static uint16_t s_ma_hist[2][8];
static uint32_t s_ma_pos[2];

static uint16_t median5(const uint16_t *v)
{
    uint16_t a[5];
    for (int i = 0; i < 5; i++) a[i] = v[i];
    for (int i = 1; i < 5; i++) {
        uint16_t k = a[i];
        int j = i - 1;
        while (j >= 0 && a[j] > k) {
            a[j + 1] = a[j];
            j--;
        }
        a[j + 1] = k;
    }
    return a[2];
}

static void process_half(uint32_t half)
{
    const uint16_t *p = &g_dma_buf[half * 128u];
    uint32_t sum0 = 0u, sum1 = 0u;

    for (uint32_t i = 0; i < ADC_BLOCK_PAIRS; i++) {
        sum0 += p[2u * i];
        sum1 += p[2u * i + 1u];
    }

    uint16_t avg[2] = { (uint16_t)(sum0 / ADC_BLOCK_PAIRS),
                        (uint16_t)(sum1 / ADC_BLOCK_PAIRS) };

    for (uint32_t ch = 0; ch < 2u; ch++) {
        s_med_hist[ch][s_med_pos[ch]] = avg[ch];
        s_med_pos[ch] = (s_med_pos[ch] + 1u) % 5u;
        uint16_t med = median5(s_med_hist[ch]);

        s_ma_hist[ch][s_ma_pos[ch]] = med;
        s_ma_pos[ch] = (s_ma_pos[ch] + 1u) % 8u;

        uint32_t sum = 0u;
        for (uint32_t i = 0; i < 8u; i++) sum += s_ma_hist[ch][i];
        uint16_t filt = (uint16_t)(sum / 8u);

        g_filtered_raw[ch] = filt;
        g_mv[ch] = (uint32_t)filt * 3300u / 4095u;
    }

    DAC->DHR12R1 = g_filtered_raw[0];      /* DAC 跟随第一路滤波结果 */
    g_blocks++;
}

void DMA1_Channel1_IRQHandler(void)
{
    uint32_t isr = DMA1->ISR;
    if (isr & (1u << 2)) {                 /* HTIF1：前半段就绪 */
        DMA1->IFCR = (1u << 2);
        if (s_ready[0]) g_overrun++;
        s_ready[0] = 1u;
    }
    if (isr & (1u << 1)) {                 /* TCIF1：后半段就绪并回绕 */
        DMA1->IFCR = (1u << 1);
        if (s_ready[1]) g_overrun++;
        s_ready[1] = 1u;
    }
    if (isr & (1u << 3)) {                 /* TEIF1 */
        DMA1->IFCR = (1u << 3) | (1u << 0);
        g_dma_err++;
    }
}

static void adc_dma_init(void)
{
    RCC->APB2ENR |= (1u << 2) | (1u << 9); /* GPIOA + ADC1 */
    RCC->AHBENR  |= (1u << 0);             /* DMA1 */
    RCC->APB1ENR |= (1u << 29);            /* DAC */
    (void)RCC->APB2ENR;
    (void)RCC->AHBENR;

    /* ADC 时钟：PCLK2 72 MHz / 6 = 12 MHz（≤ 14 MHz） */
    RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_ADCPRE) | RCC_CFGR_ADCPRE_DIV6;

    /* PA0/PA1：模拟输入；PA4：DAC 模拟输出 */
    GPIOA->CRL &= ~(0xFFu | (0xFu << 16));

    /* ADC1 上电、等待稳定、校准 */
    ADC1->CR2 |= (1u << 0);                /* ADON */
    for (volatile uint32_t i = 0; i < 1000u; i++) { }
    ADC1->CR2 |= (1u << 3);                /* RSTCAL */
    while (ADC1->CR2 & (1u << 3)) { }
    ADC1->CR2 |= (1u << 2);                /* CAL */
    while (ADC1->CR2 & (1u << 2)) { }

    ADC1->CR1 |= (1u << 8);                /* SCAN */
    ADC1->SQR1 = (1u << 20);               /* L=1：2 个转换 */
    ADC1->SQR3 = (1u << 5) | 0u;           /* SQ1=CH0，SQ2=CH1 */
    ADC1->SMPR2 = (5u << 0) | (5u << 3);   /* CH0/CH1：55.5 周期 */

    /* 规则组：连续、DMA、SWSTART 触发 */
    ADC1->CR2 |= (1u << 1) | (1u << 8) | (7u << 17) | (1u << 20);

    /* DMA1 Channel1：ADC1_DR → g_dma_buf，循环、半字、HT/TC 中断 */
    DMA1_Channel1->CCR = 0u;
    DMA1_Channel1->CPAR = (uint32_t)&ADC1->DR;
    DMA1_Channel1->CMAR = (uint32_t)g_dma_buf;
    DMA1_Channel1->CNDTR = ADC_BUF_HALFWORDS;
    DMA1_Channel1->CCR = (1u << 7) | (1u << 8) | (1u << 10) |
                         (1u << 5) | (1u << 2) | (1u << 1) | (1u << 0);
    NVIC->IP[DMA1_Channel1_IRQn] = (1u << 6);
    NVIC->ISER[0] |= (1u << DMA1_Channel1_IRQn);

    /* DAC1：PA4，软件写 DHR 即更新，无触发 */
    DAC->CR |= (1u << 0);                  /* EN1 */
    DAC->DHR12R1 = 0u;

    /* 启动 ADC 连续扫描（SWSTART） */
    ADC1->CR2 |= (1u << 22);
}

int main(void)
{
    adc_dma_init();

    for (;;) {
        for (uint32_t h = 0; h < 2u; h++) {
            if (s_ready[h]) {
                s_ready[h] = 0u;
                process_half(h);
            }
        }
    }
}
```

预期结果：PA0 输入 1.650 V、PA1 输入 0.800 V 时，调试器中 `g_filtered_raw[0]` 约 2048、`g_filtered_raw[1]` 约 993，`g_mv[0]` 约 1650 mV、`g_mv[1]` 约 800 mV；`g_blocks` 以约 1379 次/s 增长（每 0.725 ms 一块）；`g_overrun` 与 `g_dma_err` 应保持 0；PA4 的 DAC 输出约 1.65 V，可用万用表验证。上电最初约 8 个块（5.8 ms）会因中值/滑动平均历史为零而偏低，随后收敛。若 `g_filtered_raw` 一直为 0，检查 ADC 是否校准、`SQR3/SMPR2` 是否写对、DMA 是否使能；若 overrun 持续增加，检查主循环是否被其他阻塞代码拖慢。

### 程序二：TIM6 + DMA 输出 1 kHz 正弦波

```c
/* dac_sine.c —— STM32F103C8（F1）：TIM6 TRGO + DMA1 Ch3 + DAC1，1 kHz 正弦 */
#include <stdint.h>
#include "stm32f10x.h"

static const uint16_t sine64[64] = {
    2048, 2249, 2447, 2642, 2831, 3013, 3185, 3347,
    3495, 3630, 3750, 3853, 3939, 4007, 4056, 4085,
    4095, 4085, 4056, 4007, 3939, 3853, 3750, 3630,
    3495, 3347, 3185, 3013, 2831, 2642, 2447, 2249,
    2048, 1847, 1649, 1454, 1265, 1083,  911,  749,
     601,  466,  346,  243,  157,   89,   40,   11,
       1,   11,   40,   89,  157,  243,  346,  466,
     601,  749,  911, 1083, 1265, 1454, 1649, 1847
};

int main(void)
{
    RCC->APB1ENR |= (1u << 4) | (1u << 29); /* TIM6 + DAC */
    RCC->APB2ENR |= (1u << 2);              /* GPIOA */
    RCC->AHBENR  |= (1u << 0);              /* DMA1 */
    (void)RCC->APB2ENR;
    (void)RCC->AHBENR;

    GPIOA->CRL &= ~(0xFu << 16);            /* PA4 模拟 */

    /* DAC1：使能、TIM6 TRGO 触发、开 DMA 请求 */
    DAC->CR = (1u << 0) | (1u << 2) | (1u << 12); /* EN1 | TEN1 | DMAEN1；TSEL1=000 */

    /* DMA1 Channel3：DAC1_DHR12R1 ← sine64，循环、半字 */
    DMA1_Channel3->CCR = 0u;
    DMA1_Channel3->CPAR = (uint32_t)&DAC->DHR12R1;
    DMA1_Channel3->CMAR = (uint32_t)sine64;
    DMA1_Channel3->CNDTR = 64u;
    DMA1_Channel3->CCR = (1u << 7) | (1u << 8) | (1u << 10) |
                         (1u << 5) | (1u << 0);

    /* TIM6：72 MHz / 1125 = 64 kHz 更新；64 点 → 1 kHz */
    TIM6->CR2 = 2u << 4;                    /* MMS=010：更新事件作 TRGO */
    TIM6->PSC = 0u;
    TIM6->ARR = 1124u;
    TIM6->EGR = TIM_EGR_UG;
    TIM6->CR1 |= TIM_CR1_CEN;               /* 启动后触发 DAC DMA */

    for (;;) { }
}
```

预期结果：PA4 输出约 1 kHz 正弦波，中心约 1.65 V、峰峰值约 3.3 V；示波器上可见 64 kHz 的阶梯纹理，叠加以 1 kΩ + 10 nF 的 RC 低通后会变成平滑正弦，幅值略降。若只有直流或没有波形，依次检查：DAC 时钟与 `EN1`、`TEN1`、`DMAEN1` 是否置位；PA4 是否设为模拟；DMA 是否选 Channel3 且 `CIRC=1`；TIM6 的 `MMS` 是否为更新事件；`TIM6->CR1` 是否启动。F4 上需改用 DMA1 Stream5 Channel7，并按 84 MHz 重算 `ARR`。

## 面试高频与速查

**Q：SAR ADC 的采样时间怎么定？为什么源阻抗大了读数会偏低？**
A：采样开关闭合时输入通过源阻抗给采样电容充电，12 位要求建立到半 LSB 以内，约 9 个 RC 时间常数；总转换时间 = 采样周期 + 12.5 个 ADC 周期。源阻抗大、采样窗口短，电容没充到位，读数就偏低；要加长采样时间（如 239.5 周期）、加运放跟随器或降低源阻抗。F1 12 MHz 下 55.5 周期约 5.67 µs，239.5 周期约 21 µs。

**Q：为什么多通道扫描必须配 DMA？不配会怎样？**
A：规则组只有一个 `DR`，每个通道转换完都把结果写进同一地址，后一个通道会覆盖前一个；没有 DMA 时只能逐通道单次转换或靠间断模式。配 DMA 后每次 `EOC` 触发搬运，`CPAR` 固定指向 `DR`，`CMAR` 递增，按 `SQR` 顺序落进缓冲。注意 `OVR`：数据没被读走又转换完会覆盖，需要检查。

**Q：规则组和注入组有什么区别？什么时候用注入组？**
A：规则组最多 16 个通道，按序列常规扫描；注入组最多 4 个通道，可像中断一样打断规则组，结果在 `JDR1..4`，适合电机电流、过流保护等高优先级采样。规则组完成置 `EOC`，注入组置 `JEOC`；两者都要注意数据被覆盖。

**Q：单次、连续、扫描、间断模式分别适合什么场景？**
A：单次用于按需采样（低功耗、按键触发）；连续 + DMA 用于高速流水线采集；扫描配合 DMA 用于多通道巡检；间断模式用于每次触发只采序列的一部分（如每次触发采 2 个通道、分几组完成）。选模式先看“触发来源”和“结果由谁搬走”。

**Q：F1 怎么用 DMA 实现乒乓双缓冲？F4 有什么不同？**
A：F1 的 DMA 通道用循环模式 `CIRC=1`，配合 `HTIE`（半传输）与 `TCIE`（传输完成）中断：HT 表示前半块就绪、DMA 在写后半块；TC 表示后半块就绪、DMA 回绕写前半块。CPU 在 HT/TC 里只置标志，主循环处理已就绪的半块。F4 的 DMA 支持 DBM 双缓冲，`M0AR/M1AR` 自动切换，更省中断与重配。

**Q：overrun 是什么？怎么算预算、怎么排查？**
A：overrun 指 CPU 还没处理完当前块，DMA 已经开始覆盖它（或 `OVR` 置位丢样本）。预算：半块时间 = 半块样本数 × 单样本转换时间；两通道、55.5 周期、12 MHz 时每对 11.33 µs、64 对约 0.725 ms，CPU 必须在此时间内处理完。排查：统计 `g_overrun`、用测试引脚测 `process_half()` 耗时、检查主循环里是否有 `printf`/Flash 擦写/长临界区；解决：增大缓冲、降采样率或通道数、把处理移到更高优先级任务、用 F4 DBM。

**Q：ADC 读数抖动大、或者比万用表低，先查什么？**
A：偏低且随通道切换：先查采样时间与源阻抗、通道间电荷共享、`VREF+` 是否准确、GPIO 是否模拟输入。抖动大：查 `VDDA/VREF+` 去耦、模拟地回流、输入 RC 滤波、工频混叠（采样率与 50/60 Hz 整数比）。软件端再考虑中值 + 滑动平均；不要用滤波掩盖前端问题。

**Q：滑动平均与中值滤波各有什么代价？**
A：滑动平均把白噪声方差降为 `1/N`、信噪比提升 `10log10(N)` dB，但引入约 `(N-1)/2` 个采样周期的群延迟，闭环控制要计入相位滞后；中值滤波擅长剔除单点尖峰，对慢变信号几乎无偏，但排序耗时随 `N` 增长。常见组合是“先中值去尖峰，再滑动平均降噪声”。

**Q：`raw * 3300 / 4095` 和 `/4096` 该用哪个？**
A：`/4095` 把满量程码映射到 `VREF`，符合“满量程校准”的直觉；`/4096` 更接近理想传输函数。两者相差约 0.024%（3.3 V 下约 0.8 mV），小于大多数前端误差。产品上用两点标定（增益 + 偏置）吸收参考源与分压误差，比纠结分母更有效；全链路口径要统一。

**Q：DAC 输出 1 kHz 正弦怎么配？为什么示波器上有阶梯？**
A：TIM6 更新事件作 TRGO（`MMS=010`），DAC 选 TIM6 触发（`TEN1=1`），DMA 循环把 64 点表搬到 `DHR12R1`（`DMAEN1=1`）；TIM6 配 64 kHz（`PSC=0, ARR=1124`），输出即 1 kHz。DAC 是零阶保持，阶梯频率为 64 kHz；加 RC 低通（如 1 kΩ + 10 nF，截止约 15.9 kHz）可平滑，但会带来轻微衰减与相移。

**一句话记住**

- ADC 采样时间必须匹配源阻抗：源阻抗大，就加长采样或加运放跟随。
- 多通道扫描必须 DMA；单通道才敢直接读 `DR`。
- 乒乓铁律：CPU 处理一块的时间 < DMA 写下一块的时间；把 `g_overrun` 当仪表看。
- 滤波先中值去尖峰、再滑动平均降噪声；平均有群延迟，控制环要算进去。
- DAC 正弦 = TIM6 更新触发 + DMA 循环送表；阶梯用 RC 低通抹平。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| ADC 读数总是 0 或 4095 | 通道号写错（`SQR3` 的 `SQx` 位域）；输入为模拟但 GPIO 未配模拟；输入超量程；参考源/地未接 | 核对 `SQR3` 的 `SQ1` 通道号与 `SMPR2` 的采样时间；GPIO 配 `CNF=00` 模拟；输入限制在 0–`VREF+`；测 `VREF+`/`VDDA` |
| 高源阻抗传感器读数偏低、换通道后漂移 | 采样电容在采样窗口内未充稳；采样时间太短；通道间电荷共享 | 增大采样时间到 239.5 周期；加运放跟随/RC 缓冲；降低源阻抗；先短接通道放电 |
| ADC 读数抖动大、有毛刺 | 参考源/电源噪声；输入未滤波；地线回流；采样率与工频混叠 | `VREF+`/`VDDA` 加 100 nF+1 µF；输入 RC；单点接地；平均/中值；调整采样率 |
| 转换结果只有一半或异常，ADC 时钟超限 | F1 ADCCLK > 14 MHz 或 F4 > 36 MHz；分频写错 | F1 72 MHz 取 `/6=12 MHz`；F4 PCLK2=84 MHz 取 `/4=21 MHz`，`/2=42 MHz` 超限 |
| 多通道扫描只有最后一个通道值 | 没开 DMA 或 `SCAN=0`，`DR` 被后续通道覆盖；DMA 通道映射错 | 开 `SCAN` 与 `DMA`；用 `SQR` 排序；确认 DMA 通道与 `CPAR=&ADC->DR` |
| DMA 只搬一次就停，或数据不更新 | DMA 未设 `CIRC`；`CNDTR` 未重装；DMA 通道选错；`CPAR/CMAR` 地址不对 | 置 `CIRC`；核对 `CNDTR` 与 `CPAR`；查参考手册的 DMA 请求映射表 |
| 乒乓数据偶尔整块错乱，overrun 增加 | CPU 处理时间超过半块时间；主循环被 `printf`/Flash 擦写/长临界区阻塞；缓冲太小 | 增大缓冲；降低采样率；把滤波移入更高优先级任务；统计并约束处理时间；用 F4 DBM |
| 电压换算偏小约 0.8 mV 或整体偏移 | 用 `/4095` 与 `/4096` 混用；未做增益/偏置标定；`VREF` 不是 3.3 V | 明确换算口径；两点标定；以实测 `VREF+` 计算 |
| DAC 无输出或只有直流 | 未开 `EN1`；PA4 未设模拟；未开 `TEN1/DMAEN1`；DMA 通道/触发源错；TIM6 未启动 | 按顺序检查 DAC CR、GPIO、DMA1 Ch3、TIM6 MMS 与 CEN；示波器看 PA4 |
| DAC 正弦频率不对或阶梯明显 | TIM6 频率/表长算错；PSC/ARR 少加 1；没有低通；DAC 建立时间/负载过重 | 用 `f=72MHz/((PSC+1)(ARR+1))/64` 复算；加 RC 低通；减小负载或加缓冲 |
| 两通道数值互换或错位 | `SQR3` 的顺序与代码里 `p[2i]`、`p[2i+1]` 的通道定义不一致；或 `SQR1` 长度写错 | 对照 `SQR3` 的 SQ1/SQ2 与处理代码；用已知电压分别加在 PA0/PA1 验证顺序 |
| ADC 读数偶尔顶到 4095 | 输入超过 `VREF+`；传感器上电瞬态/负压；`VREF+` 悬空 | 输入钳位/限幅；`VREF+`/`VDDA` 正确供电并去耦；软件做范围检查与故障标志 |
| 程序卡在 ADC 校准等待或 DMA 中断进不来 | 未先置 `ADON` 就写 `RSTCAL/CAL`；DMA 中断位没开；NVIC 没使能；通道号错 | 按“ADON → 延时 → RSTCAL → CAL”顺序；查 `CCR` 的 HTIE/TCIE 与 `NVIC->ISER`；F1 ADC1 用 DMA1 Ch1 |

### 排错命令与定位步骤

**步骤 1：读 ADC/DMA 寄存器，确认“时钟、模式、长度、指针”四件事。** GDB 连接后直接看：

```text
(gdb) monitor reset halt
(gdb) p/x RCC->APB2ENR          # ADC1=bit9、GPIOA=bit2 是否使能
(gdb) p/x RCC->CFGR             # ADCPRE 分频是否为 /6
(gdb) p/x ADC1->CR1             # SCAN
(gdb) p/x ADC1->CR2             # ADON/CONT/DMA/EXTTRIG/SWSTART
(gdb) p/x ADC1->SQR1            # L=1（2 个转换）
(gdb) p/x ADC1->SQR3            # SQ1=0, SQ2=1
(gdb) p/x ADC1->SMPR2           # CH0/CH1 采样时间
(gdb) p/x ADC1->SR              # EOC/OVR/STRT
(gdb) p/x DMA1_Channel1->CCR    # CIRC/HTIE/TCIE/MINC/PSIZE/MSIZE/EN
(gdb) p/x DMA1_Channel1->CNDTR  # 剩余计数是否在递减（连续读两次）
(gdb) p/x DMA1->ISR             # HTIF/TCIF/TEIF
(gdb) p/x g_dma_buf[0]@8        # 缓冲里是否真有数
```

OpenOCD 等价：`mdw 0x40012408 1`（ADC1 CR2）、`mdw 0x4001244C 1`（ADC1 DR）、`mdw 0x40020008 1`（DMA1 CCR1）、`mdw 0x4002000C 1`（CNDTR1）。若 `CNDTR` 不递减，检查 `CIRC`、ADC `DMA` 位与通道映射；若缓冲有数但 `g_filtered_raw` 为 0，检查 `s_ready` 置位与主循环处理。

**步骤 2：用万用表/示波器核对输入与参考，先排除前端。** 万用表测 PA0 实际电压与 `VREF+`/`VDDA`；示波器看输入纹波与地噪声。用已知电压（分压电阻或可调电源）分别加 0.800 V、1.650 V，对照 `g_filtered_raw` 与 `g_mv`。若万用表 1.650 V 而读数为 1.55 V，先查采样时间/源阻抗与 `VREF+`，不要先改滤波系数。

**步骤 3：用测试引脚测“处理耗时 vs 半块间隔”。** 在 `DMA1_Channel1_IRQHandler` 进入时翻转 PB0、退出时翻转，在 `process_half()` 首尾翻转 PB1；用逻辑分析仪/示波器测：

- PB0 相邻翻转间隔应约 0.725 ms（HT/TC 交替，实际每个半块一次，约 1.45 ms 完整周期）；若间隔明显不对，查采样时间、通道数、`PSC/ARR` 与 `CNDTR`；
- PB1 高电平宽度即处理耗时；若接近或超过半块间隔，`g_overrun` 必然增长，需优化处理或增大缓冲。

**步骤 4：DAC 波形与 ADC 回环自检。** 示波器看 PA4：1 kHz 正弦、中心约 1.65 V、峰峰值约 3.3 V，可见 64 kHz 阶梯；无波形时按“DAC CR → PA4 模拟 → DMA1 Ch3 CIRC → TIM6 MMS/ARR/CEN”顺序查。把 PA4 经 RC 低通后回接 PA0，读 ADC 电压，与万用表/DAC 设定值对照，可同时验证 ADC 与 DAC 两条链路；量产时可把这套回环做成上电自检。

### 工程实践建议

- **前端优先于软件**：ADC 输入加 RC 低通与必要缓冲，源阻抗尽量低于 10 kΩ；`VDDA`/`VREF+` 就近 100 nF + 1 µF 去耦，模拟地单点回流；输入前加钳位保护，超压会顶到 4095 并可能影响相邻通道。
- **采样率避开工频整数比**：50/60 Hz 干扰下，采样率取非整数比或过采样平均；对慢变量用“块平均 + 中值 + 滑动平均”，对控制环单独评估群延迟，不要把慢变量的滤波参数直接搬到电流环。
- **DMA 缓冲与预算一起设计**：按“半块时间 = 半块样本数 × 单样本时间”算预算，给处理时间留 2 倍以上余量；统计 `g_overrun`/`g_dma_err` 并在调试器或日志中可见；F4 优先用 DBM 双缓冲减少中断与重配。
- **中断里只置标志**：DMA HT/TC 中断只清标志、置 `s_ready`、统计 overrun；滤波、换算、DAC 更新放主循环或任务；不要在中断里 `printf` 或做浮点长运算（F1 无 FPU）。
- **统一换算与标定口径**：全项目统一 `/4095` 或 `/4096`；量产做两点标定并把系数存 Flash；电池/温度等换算公式与故障阈值集中在一处，避免“各模块各算一套”。
- **DAC 输出要驱动与滤波**：查数据手册的输出缓冲与负载能力；重负载加运放跟随；波形输出加 RC 低通并按负载核算衰减/相移；表长与 TIM 频率要能整除，避免频率漂移。
- **调试留抓手**：保留 `g_blocks`、`g_overrun`、`g_dma_err`、`g_filtered_raw`、`g_mv` 等可观察变量；测试引脚（PB0/PB1）在量产版本可关闭或用宏控制。

## 实战小任务

**任务：用双通道 ADC + DMA 乒乓做一个“电压表”，并亲手测出 overrun 临界点。**

目标：在 15–30 分钟内，把 `adc_dma_pingpong.c` 跑通，验证采样/换算/滤波/乒乓间隔，并通过人为拖慢处理观察 `g_overrun`。

步骤：

1. 硬件：PA0 接电位器中点（两端接 3.3 V 与 GND），PA1 接已知直流电压（可用另一路分压或 DAC 输出经 RC 平滑后的电压），PA4 接万用表/示波器。
2. 编译烧录 `adc_dma_pingpong.c`。GDB 在 `main` 停住，观察 `g_filtered_raw`、`g_mv`、`g_blocks`、`g_overrun`、`g_dma_err`；缓慢旋转电位器，确认 `g_mv[0]` 在 0–3300 mV 跟随、`g_filtered_raw[0]` 在 0–4095 变化；PA4 万用表读数与 `g_mv[0]` 一致（±20 mV）。
3. 在 `DMA1_Channel1_IRQHandler` 入口/出口翻转 PB0，在 `process_half()` 入口/出口翻转 PB1（PB0/PB1 配推挽输出）。用逻辑分析仪或示波器测：HT/TC 间隔约 0.725 ms（每个半块一次，HT 与 TC 交替）、`process_half()` 耗时约几十微秒，远小于 0.725 ms。
4. **制造 overrun**：在 `process_half()` 开头插入约 0.8 ms 忙等（用 `DWT->CYCCNT` 轮询或经示波器校准的空循环，72 MHz 下约 57,600 个周期），重新烧录，观察 `g_overrun` 开始增长、`g_filtered_raw` 出现跳变；随后把 `ADC_BUF_HALFWORDS` 改为 512（注意 `ADC_BLOCK_PAIRS` 与半块偏移 `half * 256` 同步改），再次烧录，确认 `g_overrun` 回落到 0。记录“缓冲大小—可容忍处理时间”的对应关系。
5. **两点标定**：用万用表测 PA0 的两个已知电压（如 0.800 V、1.650 V），记录 `g_filtered_raw[0]` 与 `/4095` 算出的 `g_mv[0]`；按 `V = a·raw + b` 算出 `a`、`b`，验证标定后误差小于 10 mV。

预期输出：未加忙等时 `g_overrun=0`、`g_blocks` 约 1379/s、半块间隔约 0.725 ms；加 0.8 ms 忙等后 `g_overrun` 增长；缓冲改 512 后 `g_overrun` 重新为 0；标定后两个测试点误差小于 10 mV。

验收标准：

- 能画出 HT/TC 与 Half A/Half B 的时序关系（参考图 4-2），并解释为什么“CPU 处理一块要小于 0.725 ms”。
- 能说出 `g_overrun` 增长对应代码中的哪一步，以及三种修复手段（增大缓冲、降采样率/通道数、移走阻塞代码）各自代价。
- 能用万用表与 GDB 数据核对 `g_mv`，并完成一次两点标定。
- 能解释 `g_blocks` 约 1379/s 是怎么从“12 MHz、55.5 周期、2 通道、64 对半块”推出来的。

可选扩展：把 PA4 的 DAC 输出经 1 kΩ + 10 nF 低通回接 PA1，验证 ADC 读数与 DAC 设定一致；或改用定时器 TRGO 触发规则组（`EXTSEL=010`、`EXTTRIG=1`）实现精确固定采样率，对比 `SWSTART`/连续模式下的采样间隔抖动。

## 本章小结

- 12 位、3.3 V 参考下 `V_LSB` 约 0.806 mV，量化误差半 LSB 约 0.4 mV；SAR 一次转换 = 采样时间 + 12.5 个 ADC 周期，采样时间必须让 RC 建立到半 LSB 以内（12 位约 9τ）。
- 多通道扫描时规则组只有一个 `DR`，必须配合 DMA；规则组用于常规巡检，注入组可打断规则组，注意 `EOC/JEOC/OVR`。
- F1 的 ADC1 用 DMA1 Channel1、循环模式 + `HTIE/TCIE` 实现乒乓；F4 的 ADC1 用 DMA2 Stream0 Channel0，并可用 DBM 双缓冲。12 MHz、55.5 周期、2 通道时每对样本约 11.33 µs，64 对半块约 0.725 ms。
- 乒乓数据一致性的硬指标是“CPU 处理一块的时间 < DMA 写下一块的时间”；缓冲大小、采样率与处理负载必须一起核算，并统计 overrun，必要时增大缓冲或把处理移出主循环。
- 滑动平均把白噪声方差降到 `1/N`、信噪比提升 `10log10(N)` dB，但引入约 `(N-1)/2` 个采样周期的群延迟；中值滤波擅长去尖峰，二者组合适合慢变传感器；控制环要单独评估延迟。
- 电压换算 `/4095` 与 `/4096` 只差约 0.024%，精密测量靠两点标定；DAC 可用 TIM6 TRGO + DMA + 正弦表输出 1 kHz 波形，阶梯由 12 位量化与零阶保持造成，可用 RC 低通平滑。
- 排查顺序：先量输入与 `VREF+`、再读 ADC/DMA 寄存器、再测处理耗时与半块间隔，最后才调滤波参数；overrun 与读数异常都要有可观察变量与测试引脚。

## 动手练习与思考题

1. **采样时间与源阻抗**：某 12 位 ADC 的采样电容为 8 pF，源阻抗 47 kΩ，ADC 时钟 12 MHz。若选 55.5 周期采样，建立误差约为多少个 LSB？要达到半 LSB 以内，至少应选哪个采样时间档位？若在 ADC 前加一个输出阻抗 100 Ω 的运放跟随器，情况如何？

<details>
<summary>参考答案与解题思路</summary>

取 $\tau = R_{\text{AIN}} C_{\text{ADC}} = 47\,000 \times 8 \times 10^{-12} = 0.376\ \mu\text{s}$。55.5 周期在 12 MHz 下 $t = 55.5/12\ \text{MHz} = 4.625\ \mu\text{s}$，约为 $12.3\tau$。残余误差比 $e^{-12.3} \approx 4.5 \times 10^{-6}$，对应满量程 $4.5\times10^{-6} \times 4096 \approx 0.018$ LSB，理论上已远小于半 LSB。不过这是理想一阶模型，未计开关电阻、输入漏电与通道间电荷共享；实际 47 kΩ 已接近 F1 推荐上限，仍建议用 239.5 周期或加缓冲。

半 LSB 判据需要 $t \ge 9.01\tau \approx 3.39\ \mu\text{s}$；55.5 周期（4.625 µs）已满足，保守可选 239.5 周期（约 19.96 µs）。加 100 Ω 跟随器后，仅按源阻抗计 $\tau = 100 \times 8\ \text{pF} = 0.8\ \text{ns}$；即使把内部约 1 kΩ 开关电阻计入，$\tau$ 也约 8 ns，9.01τ 不到 0.1 µs，1.5 周期（125 ns）就已足够，55.5 周期余量很大。采样时间越长，单通道吞吐越低（55.5 周期约 176.5 ksps，239.5 周期约 47.6 ksps），需按系统带宽与源阻抗权衡。

</details>

2. **吞吐与乒乓预算**：F1 的 ADC 时钟 12 MHz，扫描 4 个通道，采样时间 55.5 周期，DMA 缓冲 512 个半字。求每个通道的采样率、半传输间隔、CPU 处理半块可用的最长时间；若 CPU 处理半块需要 2 ms，会发生什么，如何调整？

<details>
<summary>参考答案与解题思路</summary>

每次转换 68 个 ADC 周期，时间 $68/12\ \text{MHz} \approx 5.67\ \mu\text{s}$。4 通道序列一轮约 $4 \times 5.67 = 22.67\ \mu\text{s}$，每个通道采样率约 $1/22.67\ \mu\text{s} \approx 44.1\ \text{ksps}$（总转换率 176.5 ksps）。

缓冲 512 个半字 = 128 组四通道样本；半传输在 256 个半字 = 64 组后触发。半块时间 $64 \times 22.67\ \mu\text{s} \approx 1.45\ \text{ms}$。CPU 必须在下一块被覆盖前处理完当前块，即可用时间约 1.45 ms。

若处理需要 2 ms，则超过半块时间，DMA 会在 CPU 读取时开始覆盖当前半块（或触发 overrun），数据不一致。可采取：把缓冲扩大到 1024 个半字（半块约 2.9 ms）；降低通道数或采样率；提高采样时间以降低吞吐（但会拉长转换）；把滤波移到更高优先级任务/中断，或优化算法（如仅做块平均、减少排序）；使用 F4 的 DBM 与更大内存。单纯扩大缓冲会增加延迟，需结合控制环带宽评估。

</details>

3. **滤波器与 DAC**：用 8 点滑动平均处理 0.725 ms/块的数据，白噪声信噪比提升多少 dB？群延迟约多少 ms？若输入每 100 块出现一次 +200 LSB 的尖峰，滑动平均与 5 点中值滤波分别会把它削弱到什么程度（定性）？DAC 用 64 点表、TIM6 更新 64 kHz 输出正弦，若示波器看到频率为 500 Hz，最可能的原因是什么？

<details>
<summary>参考答案与解题思路</summary>

8 点平均对白噪声的方差降为 $1/8$，信噪比提升 $10\log_{10}8 \approx 9.03\ \text{dB}$。群延迟约 $(N-1)/2 = 3.5$ 个块周期；每块 0.725 ms，约 2.54 ms（若按块平均后再滑动平均，还要叠加块平均自身约 32 个样本的延迟）。

对单点 +200 LSB 尖峰：8 点滑动平均会把该尖峰摊到 8 个输出上，每个输出约抬升 $200/8 = 25\ \text{LSB}$，尖峰被削弱但仍会留下一个约 25 LSB、持续 8 块的“鼓包”；5 点中值滤波会把尖峰完全剔除（只要尖峰在 5 点窗口中是唯一极值，中值仍为正常值），对持续多块的干扰则可能保留。因此“中值 + 滑动平均”组合兼顾去尖峰与降噪声。

DAC 看到 500 Hz 而不是 1 kHz，最可能的原因：TIM6 更新频率只有 32 kHz（例如 `ARR` 算成了 2249，或时钟按 36 MHz/2 误算），或正弦表实际只送了 32 点、或 DMA 每两次触发才搬一次；先量 TIM6 更新频率（或 PA4 阶梯周期），再核对 `f = TIMxCLK/((PSC+1)(ARR+1))/表长`，以及 DMA 是否配置为半字、循环、正确通道。若频率恰为一半，重点检查 TIM6 时钟源与 APB1 预分频是否按 36 MHz 而非 72 MHz 计算。

</details>
