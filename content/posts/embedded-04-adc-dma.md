---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: embedded
series_order: 4
series_title: 嵌入式
tags: [嵌入式, STM32, FreeRTOS]
title: 嵌入式 04 · ADC 采样、DMA 搬运与乒乓缓冲
summary: 从逐次逼近 ADC 原理与采样时间取舍出发，讲透 DMA 通道与乒乓双缓冲，实现高速连续采集、电压换算、滑动滤波与 DAC 输出。
---

## 本章目标与前置知识

温度、光照、电位器电压都是连续量，而 MCU 只认识离散的数字。ADC 把这层物理世界翻译成 12 位整数，DMA 又在 CPU 不知情时把成百上千个样本搬进内存。真正难的不是“读一次 ADC”，而是让采样率、源阻抗、DMA 缓冲与主循环处理形成稳定的流水线：既不能在采样窗口内让输入还没充稳，也不能在搬运时让旧数据被覆盖。

阅读并完成本章练习后，你应当能够：

- 用逐次逼近（SAR）模型解释 ADC 的采样—保持—比较过程，算出 12 位、3.3 V 参考下的 LSB 与量化误差。
- 根据源阻抗与采样电容推导 RC 建立时间，判断 55.5 或 239.5 周期是否足够，并解释 ADC 时钟上限与转换周期。
- 配置单次、连续、扫描、规则组/注入组，理解 EOC、OVR、外部触发与规则/注入的优先级。
- 配置 ADC + DMA 的循环搬运，用半传输/完成中断实现乒乓双缓冲，并解释数据一致性与覆盖条件。
- 实现电压换算、滑动平均与中值滤波，评估滤波带来的噪声抑制、群延迟与吞吐代价。
- 用定时器触发 + DMA 让 DAC 输出指定波形，并用示波器验证频率、幅值与失真来源。

**前置知识**：第 2 章的时钟树与 GPIO 模拟模式；第 3 章的定时器、TRGO 与中断优先级；C 语言的数组、指针与位运算；了解电压、参考源与 RC 充电。示例以 STM32F103C8（F1，72 MHz，12 位 ADC）为主，并给出 F4（168 MHz，ADC 最高 36 MHz）的通道映射与双缓冲差异。

## SAR ADC 原理与采样时间

### 逐次逼近与量化

逐次逼近型 ADC 内部有一个采样保持电容、一个比较器和一个逐次逼近寄存器。转换开始时，采样开关闭合，输入电压通过源阻抗 $R_{\text{AIN}}$ 对采样电容 $C_{\text{ADC}}$ 充电；开关断开后，SAR 从最高位开始逐位试探：把当前猜测值经内部 DAC 转成电压，与电容上保持的电压比较，决定该位是 1 还是 0。12 位 ADC 需要 12 次比较，因此一次转换至少需要 12.5 个 ADC 时钟（含采样与流水线开销）。

若参考电压为 $V_{\text{REF}}$、分辨率为 $N$ 位，理想情况下每个码字代表一个 LSB：

$$
V_{\text{LSB}} = \frac{V_{\text{REF}}}{2^N}, \qquad
V_{\text{in}} \approx \frac{\text{raw}}{2^N} \times V_{\text{REF}}
$$

在 3.3 V、12 位下，$V_{\text{LSB}} = 3.3/4096 \approx 0.806\ \text{mV}$。把输入电压量化成整数时，最大量化误差为半个 LSB（约 0.4 mV）；这是理论下限，实际还受参考源噪声、输入偏置、采样保持与电源纹波影响。很多代码用 `raw * 3.3 / 4095` 换算，把满量程码 4095 映射到 $V_{\text{REF}}$；从理想传输函数看，码 4095 对应的是 $V_{\text{REF}} - V_{\text{LSB}}$，因此 /4095 得到的是“按满量程校准”的显示值，/4096 更接近真实输入。两者相差约 0.024%，在 3.3 V 下约 0.8 mV；做精密测量时应先用已知电压标定，而不是纠结分母是 4095 还是 4096。

### 采样时间与源阻抗的定量取舍

采样阶段的目标是让 $C_{\text{ADC}}$ 上的电压达到输入电压的误差小于半个 LSB。等效 RC 回路的充电过程为：

$$
V_C(t) = V_{\text{in}}\left(1 - e^{-t/\tau}\right), \qquad \tau = (R_{\text{AIN}} + R_{\text{ADC}})C_{\text{ADC}}
$$

要求 $e^{-t/\tau} < 1/2^{N+1}$，于是：

$$
t_{\text{sample}} \ge \tau \ln 2^{N+1} = \tau \ln 8192 \approx 9.01\tau
$$

F1 的采样保持电容约 8 pF（以数据手册为准），假设源阻抗 10 kΩ、内部开关电阻可忽略，则 $\tau \approx 80\ \text{ns}$，9.01τ 约 0.72 µs。若 ADC 时钟为 12 MHz，一个采样周期为 83.3 ns，选择 55.5 个采样周期就是 4.63 µs，约为 9τ 的 6 倍，余量充足。若源阻抗升到 100 kΩ，$\tau \approx 0.8\ \mu\text{s}$，9.01τ 约 7.2 µs，55.5 周期就不够了；此时应把采样时间加到 239.5 周期（约 19.96 µs），或在 ADC 前加运放电压跟随器，把源阻抗降到几百欧。传感器分压电阻取 100 kΩ 时，这个坑非常常见：代码读到的值总比万用表低，且随通道切换更明显。

采样时间寄存器按通道配置：F1 的 `SMPR1/SMPR2` 每通道 3 位，可选 1.5、7.5、13.5、28.5、41.5、55.5、71.5、239.5 个周期；F4 的 `SMPR1/SMPR2` 也是每通道 3 位，但可选值与 F1 类似。总转换时间为“采样周期 + 12.5 个转换周期”。在 12 MHz ADC 时钟下，最短 1.5 周期对应 $14/12\ \text{MHz} \approx 1.167\ \mu\text{s}$，理论吞吐约 857 ksps；55.5 周期对应 $68/12\ \text{MHz} \approx 5.67\ \mu\text{s}$，单通道约 176.5 ksps。采样时间不是“越短越快越好”，它必须与源阻抗匹配。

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

STM32 的 ADC 转换序列分为**规则组（Regular）**与**注入组（Injected）**。规则组最多 16 个通道（F1 的 `SQR1` 用 4 位长度，F4 最多 16 个），通常用于常规巡检；注入组最多 4 个通道，像“中断”一样可以打断正在进行的规则组转换，适合电机电流、过流保护等需要高优先级的采样。规则组转换完成后置 `EOC`，注入组置 `JEOC`；若数据尚未被读走又完成一次转换，会置 `OVR`（规则组溢出），原数据可能被覆盖，必须检查。

工作模式由 `CR1/CR2` 控制：

- **单次（Single）**：置 `SWSTART` 或外部触发后，按序列转换一轮就停止；读取 `DR` 后需再次启动。适合低速、按需采样。
- **连续（Continuous）**：置 `CONT=1`，一轮结束后自动从头开始，适合配合 DMA 做连续采集。
- **扫描（Scan）**：`SCAN=1`，按 `SQRx` 中的顺序依次转换多个通道；每个通道转换完成把结果写入 `DR`，若没有 DMA，`DR` 会被后续通道覆盖，因此多通道扫描几乎必须配合 DMA。
- **间断（Discontinuous）**：每触发一次只转换序列中的一部分（1、2、3…个通道），适合分组采集。

F1 的规则组顺序写在 `SQR3/SQR2/SQR1`，长度写在 `SQR1[23:20]`；例如两通道扫描，`SQ1=0`、`SQ2=1`、`L=1`，即 `SQR1 = 1 << 20`、`SQR3 = (1 << 5) | 0`。注入组用 `JSQR`，`JDR1..4` 读结果。F4 的规则组/注入组类似，但寄存器位域与 F1 不同，且 F4 的 ADC 有独立 `ADC_CCR` 公共寄存器、可配置多 ADC 同步模式。

参考电压的选择直接影响精度。F1 的 `VREF+` 在部分封装中与 `VDDA` 共用，F4 通常有独立 `VREF+` 引脚；把 `VREF+` 接到 3.3 V 的模拟电源时，电源纹波会直接进入转换结果。高精度采集应在 `VREF+`/`VDDA` 就近放 100 nF + 1 µF 去耦，模拟地与数字地单点连接；若输入信号超过 `VREF+`，读数会顶到 4095，甚至通过输入保护二极管影响相邻通道。ADC 时钟上限也要遵守：F1 的 ADCCLK 不得超过 14 MHz（72 MHz 下通常 `/6 = 12 MHz`），F4 最高 36 MHz（168 MHz 下 `/6 = 28 MHz`，`/4 = 42 MHz` 超限）。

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

乒乓缓冲的核心约束是：**CPU 处理一块的时间 < DMA 写下一块的时间**。以上述两通道、12 MHz ADC、55.5 周期采样为例：

- 每次转换（采样 + 12.5 周期）= 68 个 ADC 周期，约 5.67 µs。
- 扫描两通道，一对样本约 11.33 µs；DMA 每搬 128 个半字（64 对）触发 HT，间隔约 0.725 ms。
- 若单通道，则 128 个样本间隔约 0.725 ms，但通道数减半。

如果主循环处理 64 对样本、做中值/滑动平均只花几十微秒，余量很充足；若在主循环里又做 `printf`、OLED 刷新或 Flash 擦写，处理时间可能超过 0.725 ms，DMA 就会在你读 Half A 时开始覆盖它。代码中应统计 overrun 次数，并把“处理耗时 < 块间隔”当成硬指标。常见缓解方式：增大缓冲（如 512/1024 个半字，代价是延迟增加）、降低采样率或通道数、把处理放到更高优先级任务/中断、在 DMA 之外增加一级“就绪队列”，或者直接用 F4 的 DBM 避免每块重配地址。还要注意：DMA 写内存与 CPU 读内存同时发生时，Cortex-M 的总线仲裁会插入等待周期，极限带宽下要留出余量；`volatile` 只阻止编译器优化，不能替代内存屏障与正确的时序设计。

## 采样率、吞吐、滤波与电压换算

### 采样率与吞吐计算

单通道吞吐由“采样周期 + 转换周期”决定：

$$
f_s = \frac{f_{\text{ADC}}}{N_{\text{sample}} + 12.5}
$$

12 MHz、55.5 周期时为 $12\,000\,000/68 \approx 176.5\ \text{ksps}$。若扫描 2 个通道，每个通道仍是 176.5 ksps，但总转换率翻倍，每对样本 11.33 µs，整个序列的“对速率”约 88.2 k 对/s。DMA 需要按这个速率搬运：每对 2 个半字（4 B），88.2k 对/s 约 353 kB/s，远低于 F1 DMA 能力，但会持续占用总线周期；若同时有 SPI/I2C DMA，要核算总线竞争。12 位结果放在 16 位半字里，DMA 的 `MSIZE/PSIZE` 都设 16 位，内存对齐自然满足。

采样时间也不能无限加大：55.5 周期在 12 MHz 下 4.63 µs，239.5 周期则约 19.96 µs，单通道吞吐降到约 49.1 ksps。对于 50/60 Hz 工频干扰，采样率与工频成整数比会有混叠风险，工程上可用过采样（如 1 kHz 采样做 16 点平均）或模拟前端加 RC 低通，再配合数字滤波。

### 滑动平均与中值滤波

摄像头、传感器与电源噪声叠加在 ADC 读数上。滑动平均（Moving Average）对最近 $N$ 个样本求均值：

$$
y[n] = \frac{1}{N}\sum_{k=0}^{N-1} x[n-k]
$$

若噪声为白噪声、方差为 $\sigma^2$，$N$ 点平均后方差降为 $\sigma^2/N$，信噪比提升约 $10\log_{10} N$ dB；8 点平均约 9 dB，16 点约 12 dB。代价是群延迟：$N$ 点平均对线性变化的延迟约 $(N-1)/2$ 个采样周期；8 点、0.725 ms/块时约 2.5 ms，若用于快速闭环控制要计入相位滞后。实现时用 32 位累加防止溢出，维护环形缓冲或“累加和 + 减去最旧值”的滑动窗口。

中值滤波（Median）把最近 $N$ 个样本排序后取中间值，能有效剔除单点尖峰（如电机换向、继电器动作造成的毛刺），对慢变信号几乎无偏；但排序耗时与 $N$ 成正比，$N$ 通常取 3、5、7。工程上常见组合是“先中值去尖峰，再滑动平均降噪声”，即本节的实现方式：每 64 个样本求块平均（先降一半噪声与数据量），再对块平均做 5 点中值，最后做 8 点滑动平均。注意块平均本身会引入约 32 个样本的等效窗口延迟，加上中值/滑动平均，总延迟约 4–6 ms；对温度、光照这类慢变量完全可接受，对电流环则需要重新评估。

电压换算建议用整数运算避免浮点开销：

```c
uint32_t mv = (uint32_t)raw * 3300u / 4095u;   /* 按满量程校准 */
```

若 MCU 有 FPU（F4）或需要更高精度，可用浮点并做两点标定：在已知电压 $V_1, V_2$ 下读取 $r_1, r_2$，用线性拟合 $V = a \cdot r + b$ 修正增益与偏置；这比单独换 4095/4096 更能吸收参考源误差。例：3.3 V 参考、输入 1.650 V 时，理想码约 2048，按 /4095 算得 1650 mV；输入 0.800 V 时理想码约 993，算得 800 mV。读数偏低且随通道切换变化，优先检查采样时间与源阻抗；读数抖动大，优先检查参考源、地线与滤波。

## DAC 输出与波形验证

F1 的 DAC 通道 1 输出在 PA4，通道 2 在 PA5，均为 12 位、满量程 0–3.3 V（以 `VREF+` 为准）。输出关系为：

$$
V_{\text{out}} = \frac{\text{DOR}}{4096} \times V_{\text{REF}}
$$

软件可以直接写 `DHR12R1` 让输出变化，也可以用定时器触发 + DMA 自动送出采样表，生成正弦、三角或任意波形。F1 的 DAC 通道 1 对应 DMA1 Channel3，触发源可选 TIM6 TRGO；把 TIM6 配成 64 kHz 更新事件，DMA 循环搬运 64 点正弦表，就能得到 1 kHz 正弦：

$$
f_{\text{out}} = \frac{f_{\text{TIM6}}}{N_{\text{table}}} = \frac{72\,000\,000 / (0 + 1)(1124 + 1)}{64} = 1000\ \text{Hz}
$$

TIM6 的 `TRGO` 需设为更新事件（`MMS=010`），DAC 的 `TSEL1=000` 选中 TIM6 TRGO，`TEN1=1`、`DMAEN1=1`。DMA 每收到一次请求就把表中下一个 12 位值写入 `DHR12R1`，DAC 在触发边沿把 `DHR` 转入 `DOR`；循环模式下表送完自动回绕。由于 DAC 输出是零阶保持，示波器上会看到阶梯状正弦，阶梯频率 64 kHz；在输出端加一个 RC 低通（例如 1 kΩ + 10 nF，截止约 15.9 kHz）可平滑阶梯，但会轻微衰减 1 kHz 幅值并引入相移，需按实际负载选择。F4 的 DAC1 对应 DMA1 Stream5 Channel7，TIM6 的定时器时钟是 84 MHz；保持 1 kHz/64 点时可取 `PSC=0, ARR=1311`（84 MHz/1312 ≈ 64.02 kHz，输出约 1.0004 kHz），或 `PSC=1, ARR=655`（42 MHz/656 ≈ 64.02 kHz）。F1 的 DAC 输出缓冲可配置，带负载时需查数据手册的驱动能力与建立时间。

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

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| --- | --- | --- |
| ADC 读数总是 0 或 4095 | 通道号写错（`SQR3` 的 `SQx` 位域）；输入为模拟但 GPIO 未配模拟；输入超量程；参考源/地未接 | 核对 `SQR3` 的 `SQ1` 通道号与 `SMPR2` 的采样时间；GPIO 配 `CNF=00` 模拟；输入限制在 0–`VREF+`；测 `VREF+`/`VDDA` |
| 高源阻抗传感器读数偏低、换通道后漂移 | 采样电容在采样窗口内未充稳；采样时间太短；通道间电荷共享 | 增大采样时间到 239.5 周期；加运放跟随/RC 缓冲；降低源阻抗；先短接通道放电 |
| ADC 读数抖动大、有毛刺 | 参考源/电源噪声；输入未滤波；地线回流；采样率与工频混叠 | `VREF+`/`VDDA` 加 100 nF+1 µF；输入 RC；单点接地；平均/中值；调整采样率 |
| 转换结果只有一半或异常，ADC 时钟超限 | F1 ADCCLK > 14 MHz 或 F4 > 36 MHz；分频写错 | F1 72 MHz 取 `/6=12 MHz`；F4 168 MHz 取 `/6=28 MHz`，不要用 `/4` 得 42 MHz |
| 多通道扫描只有最后一个通道值 | 没开 DMA 或 `SCAN=0`，`DR` 被后续通道覆盖；DMA 通道映射错 | 开 `SCAN` 与 `DMA`；用 `SQR` 排序；确认 DMA 通道与 `CPAR=&ADC->DR` |
| DMA 只搬一次就停，或数据不更新 | DMA 未设 `CIRC`；`CNDTR` 未重装；DMA 通道选错；`CPAR/CMAR` 地址不对 | 置 `CIRC`；核对 `CNDTR` 与 `CPAR`；查参考手册的 DMA 请求映射表 |
| 乒乓数据偶尔整块错乱，overrun 增加 | CPU 处理时间超过半块时间；主循环被 `printf`/Flash 擦写/长临界区阻塞；缓冲太小 | 增大缓冲；降低采样率；把滤波移入更高优先级任务；统计并约束处理时间；用 F4 DBM |
| 电压换算偏小约 0.8 mV 或整体偏移 | 用 `/4095` 与 `/4096` 混用；未做增益/偏置标定；`VREF` 不是 3.3 V | 明确换算口径；两点标定；以实测 `VREF+` 计算 |
| DAC 无输出或只有直流 | 未开 `EN1`；PA4 未设模拟；未开 `TEN1/DMAEN1`；DMA 通道/触发源错；TIM6 未启动 | 按顺序检查 DAC CR、GPIO、DMA1 Ch3、TIM6 MMS 与 CEN；示波器看 PA4 |
| DAC 正弦频率不对或阶梯明显 | TIM6 频率/表长算错；PSC/ARR 少加 1；没有低通；DAC 建立时间/负载过重 | 用 `f=72MHz/((PSC+1)(ARR+1))/64` 复算；加 RC 低通；减小负载或加缓冲 |

## 本章小结

- 12 位、3.3 V 参考下 `V_LSB ≈ 0.806 mV`；SAR ADC 需要“采样 + 12.5 周期”完成一次转换，采样时间必须让 RC 建立到半 LSB 以内，12 位要求约 $9.01\tau$。
- 扫描多通道时 `DR` 会被覆盖，必须配合 DMA；规则组用于常规巡检，注入组可打断规则组，注意 `EOC/JEOC/OVR`。
- F1 的 ADC1 用 DMA1 Channel1、DMA 循环 + HT/TC 实现乒乓；F4 的 ADC1 用 DMA2 Stream0 Channel0，并可用 DBM 双缓冲。
- 乒乓数据一致性的硬指标是“CPU 处理一块的时间 < DMA 写下一块的时间”；缓冲大小、采样率与处理负载必须一起核算，并统计 overrun。
- 滑动平均把白噪声方差降到 $1/N$，但引入 $(N-1)/2$ 个采样周期的群延迟；中值滤波擅长去尖峰，二者组合适合慢变传感器。
- 电压换算用整数 `raw*3300/4095` 够用，精密测量应做两点标定；DAC 可用 TIM6 TRGO + DMA + 正弦表输出 1 kHz 波形，阶梯由 12 位量化与零阶保持造成，可用 RC 低通平滑。

## 动手练习与思考题

1. **采样时间与源阻抗**：某 12 位 ADC 的采样电容为 8 pF，源阻抗 47 kΩ，ADC 时钟 12 MHz。若选 55.5 周期采样，建立误差约为多少个 LSB？要达到半 LSB 以内，至少应选哪个采样时间档位？若在 ADC 前加一个输出阻抗 100 Ω 的运放跟随器，情况如何？

<details>
<summary>参考答案与解题思路</summary>

取 $\tau = R_{\text{AIN}} C_{\text{ADC}} = 47\,000 \times 8 \times 10^{-12} = 0.376\ \mu\text{s}$。55.5 周期在 12 MHz 下 $t = 55.5/12\ \text{MHz} = 4.625\ \mu\text{s}$，约为 $12.3\tau$。残余误差比 $e^{-12.3} \approx 4.5 \times 10^{-6}$，对应满量程 $4.5\times10^{-6} \times 4096 \approx 0.018$ LSB，理论上已远小于半 LSB。不过这是理想一阶模型，未计开关电阻、输入漏电与通道间电荷共享；实际 47 kΩ 已接近 F1 推荐上限，仍建议用 239.5 周期或加缓冲。

半 LSB 判据需要 $t \ge 9.01\tau \approx 3.39\ \mu\text{s}$；55.5 周期（4.625 µs）已满足，保守可选 239.5 周期（约 19.96 µs）。加 100 Ω 跟随器后，仅按源阻抗计 $\tau = 100 \times 8\ \text{pF} = 0.8\ \text{ns}$；即使把内部约 1 kΩ 开关电阻计入，$\tau$ 也约 8 ns，9.01τ 不到 0.1 µs，1.5 周期（125 ns）就已足够，55.5 周期余量很大。采样时间越长，单通道吞吐越低（55.5 周期约 176.5 ksps，239.5 周期约 49.1 ksps），需按系统带宽与源阻抗权衡。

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

对单点 +200 LSB 尖峰：8 点滑动平均会把该尖峰摊到 8 个输出上，每个输出约抬升 $200/8 = 25$ LSB，尖峰被削弱但仍会留下一个约 25 LSB、持续 8 块的“鼓包”；5 点中值滤波会把尖峰完全剔除（只要尖峰在 5 点窗口中是唯一极值，中值仍为正常值），对持续多块的干扰则可能保留。因此“中值 + 滑动平均”组合兼顾去尖峰与降噪声。

DAC 看到 500 Hz 而不是 1 kHz，最可能是 TIM6 更新频率只有 32 kHz（例如 `ARR` 算成了 2249，或时钟按 36 MHz/2 误算），或正弦表实际只送了 32 点、或 DMA 每两次触发才搬一次；先量 TIM6 更新频率（或 PA4 阶梯周期），再核对 `f = TIMxCLK/((PSC+1)(ARR+1))/表长`，以及 DMA 是否配置为半字、循环、正确通道。若频率恰为一半，重点检查 TIM6 时钟源与 APB1 预分频是否按 36 MHz 而非 72 MHz 计算。

</details>
