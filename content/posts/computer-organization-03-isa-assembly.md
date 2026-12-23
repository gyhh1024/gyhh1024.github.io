---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-organization
series_order: 3
series_title: 计算机组成原理
tags: [计算机组成原理, ISA, RISC-V, x86-64, ABI, 机器码]
title: 计算机组成原理 03 · 指令集架构：RISC-V 与 x86-64 深度剖析
summary: 对比 CISC 与 RISC 设计哲学，用位域图拆解 RV32I 六种指令格式与立即数重排的硬件动机，详解 ABI 栈帧约定并逐条手算递归函数机器码。
---

## 本章目标与前置知识

指令集架构（Instruction Set Architecture, **ISA**）是软件世界与硬件世界之间的**法律契约**：它规定了有哪些寄存器、每条指令的二进制编码长什么样、支持什么寻址方式、异常如何陷入，却**刻意不规定**芯片内部是用单周期、五段流水线还是乱序超标量来实现它。学完本章，你应当能够：

- 说清 RISC（RISC-V）与 CISC（x86-64）在定长/变长编码、Load-Store 约束、硬件译码复杂度上的本质权衡。
- 默写并看懂 RISC-V RV32I 的全部 6 种指令格式（R/I/S/B/U/J），从硬件布线角度解释为何 `rs1/rs2/rd` 位置锁死、符号位固定在第 31 位、B/J 型要“打乱”立即数比特。
- 准确完成 5 类立即数拼接、符号扩展以及五种典型寻址模式（含 x86 SIB 寻址）的地址计算。
- 理解 RISC-V 与 x86-64 System V 的函数调用 ABI（Caller-saved / Callee-saved 寄存器与 16 字节栈对齐），手工追踪递归阶乘 `fact(3)` 的完整栈帧演变。
- 亲手将递归汇编逐条编码为 32 位十六进制机器码，并写出一个零依赖 C 语言 RV32I 编码器加以验证。

**前置知识**：第 1 章的补码表示与符号扩展保值性、第 2 章的 32×32 双读单写寄存器堆（`x0 ≡ 0`）。

## CISC 与 RISC：两种截然不同的工程哲学

20 世纪 70 年代内存极度昂贵、编译器优化还很弱，处理器设计者倾向于在一条机器指令里塞进“从内存读数 + 相加 + 写回内存”甚至“整段字符串拷贝”（如 `rep movsb`），形成**复杂指令集（CISC）**，代表是 x86 / x86-64。到了 80 年代，Patterson 与 Hennessy 等人发现 80% 的时间 CPU 只跑极少数简单指令，复杂指令反而拖慢时钟周期、吃光译码器面积，于是提出了**精简指令集（RISC）**，其现代集大成者是完全开源的 **RISC-V**。

| 对比维度 | CISC（以 x86-64 为例） | RISC（以 RISC-V RV32I 为例） |
| --- | --- | --- |
| 指令长度 | **变长** 1~15 字节（前缀+opcode+ModR/M+SIB+位移+立即数） | **定长 32 位**（压缩扩展 RVC 可选 16 位） |
| 访存架构 | 寄存器-内存（Reg-Mem），`add eax, [rbx+rcx*4+8]` 一条搞定 | 严格 **Load-Store**：只有 `lw/sw` 碰内存，ALU 只碰寄存器 |
| 通用寄存器 | 16 个 64 位 GPR（`rax`~`r15`，部分指令有隐含寄存器束缚） | 32 个正交 GPR（`x0`~`x31`，其中 `x0` 硬连线为 0） |
| 条件码 | 隐式状态寄存器 `RFLAGS`（CF/ZF/SF/OF），易造成额外依赖 | **无全局条件码**，比较与分支合二为一（如 `beq`/`bge`） |
| 前端译码 | 极重：必须逐字节探测长度边界，再拆成内部微操作（µop） | 极轻：每 4 字节一条，可轻松并行译码 4~8 条 |
| 代码密度 | 更高（节省 I-Cache） | 基础 RV32I 略低，但启用 RVC 16 位压缩扩展后与 Thumb-2 相当 |

> [!NOTE]
> 现代高性能 x86-64 处理器（如 Intel/AMD Zen 系列）其实早已“**外 CISC 内 RISC**”：前端复杂的译码器把变长 x86 指令翻译成定长的内部微操作（µops），后端核心执行引擎跑的依然是纯粹的 RISC 数据流！代价则是前端译码与 µop Cache 消耗了可观的硅片面积与功耗。

## RISC-V RV32I 六种指令格式与硬件极简主义

RISC-V RV32I 仅有区区 **40 条核心指令**，所有指令统统 **32 位定长**、4 字节对齐，并且只归纳为 **6 种格式**：R（寄存器-寄存器）、I（立即数/加载/`jalr`）、S（存储）、B（条件分支）、U（高位立即数 `lui`/`auipc`）、J（无条件跳转 `jal`）。

```svg
<!-- caption: 图 3-1：RISC-V RV32I 六种指令格式（R/I/S/B/U/J）的 32 位位域对齐与立即数重排 -->
<svg viewBox="0 0 760 315" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="315" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">RISC-V RV32I 六种指令格式位域对齐（总宽 32 bit，左侧为 MSB 31）</text>

  <!-- Bit ruler: x=76 to x=716 => 640px for 32 bits => 20px per bit! -->
  <g font-family="var(--font-mono)" font-size="10.5" fill="var(--svg-muted)" text-anchor="middle">
    <text x="86" y="46">31</text>
    <text x="206" y="46">25</text>
    <text x="226" y="46">24</text>
    <text x="306" y="46">20</text>
    <text x="326" y="46">19</text>
    <text x="406" y="46">15</text>
    <text x="426" y="46">14</text>
    <text x="466" y="46">12</text>
    <text x="486" y="46">11</text>
    <text x="566" y="46">7</text>
    <text x="586" y="46">6</text>
    <text x="706" y="46">0</text>
  </g>

  <!-- Vertical alignment guide highlights for rs2, rs1, rd, opcode -->
  <rect x="216" y="52" width="100" height="236" fill="var(--svg-teal)" fill-opacity="0.06"/>
  <rect x="316" y="52" width="100" height="236" fill="var(--svg-accent)" fill-opacity="0.06"/>
  <rect x="476" y="52" width="100" height="236" fill="var(--svg-green)" fill-opacity="0.06"/>
  <rect x="576" y="52" width="140" height="236" fill="var(--svg-rose)" fill-opacity="0.05"/>

  <!-- Row helper: y = 56, 94, 132, 170, 208, 246; height = 30 -->
  <!-- R-type -->
  <text x="40" y="76" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">R</text>
  <rect x="76" y="56" width="140" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="146" y="75" text-anchor="middle" font-size="11" fill="var(--svg-ink)" font-family="var(--font-mono)">funct7 (7)</text>
  <rect x="216" y="56" width="100" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="266" y="75" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">rs2 (5)</text>
  <rect x="316" y="56" width="100" height="30" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="366" y="75" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">rs1 (5)</text>
  <rect x="416" y="56" width="60" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="446" y="75" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f3(3)</text>
  <rect x="476" y="56" width="100" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="526" y="75" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">rd (5)</text>
  <rect x="576" y="56" width="140" height="30" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="646" y="75" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">opcode (7)</text>

  <!-- I-type -->
  <text x="40" y="114" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">I</text>
  <rect x="76" y="94" width="240" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="196" y="113" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[11:0]  (bit31=符号)</text>
  <rect x="316" y="94" width="100" height="30" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="366" y="113" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">rs1 (5)</text>
  <rect x="416" y="94" width="60" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="446" y="113" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f3(3)</text>
  <rect x="476" y="94" width="100" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="526" y="113" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">rd (5)</text>
  <rect x="576" y="94" width="140" height="30" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="646" y="113" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">opcode (7)</text>

  <!-- S-type -->
  <text x="40" y="152" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">S</text>
  <rect x="76" y="132" width="140" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="146" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[11:5] (7)</text>
  <rect x="216" y="132" width="100" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="266" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">rs2 (5)</text>
  <rect x="316" y="132" width="100" height="30" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="366" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">rs1 (5)</text>
  <rect x="416" y="132" width="60" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="446" y="151" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f3(3)</text>
  <rect x="476" y="132" width="100" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="526" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[4:0] (5)</text>
  <rect x="576" y="132" width="140" height="30" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="646" y="151" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">opcode (7)</text>

  <!-- B-type -->
  <text x="40" y="190" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">B</text>
  <rect x="76" y="170" width="140" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="146" y="189" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[12|10:5]</text>
  <rect x="216" y="170" width="100" height="30" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="266" y="189" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)" font-family="var(--font-mono)">rs2 (5)</text>
  <rect x="316" y="170" width="100" height="30" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="366" y="189" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-accent)" font-family="var(--font-mono)">rs1 (5)</text>
  <rect x="416" y="170" width="60" height="30" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="446" y="189" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">f3(3)</text>
  <rect x="476" y="170" width="100" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="526" y="189" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[4:1|11]</text>
  <rect x="576" y="170" width="140" height="30" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="646" y="189" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">opcode (7)</text>

  <!-- U-type -->
  <text x="40" y="228" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">U</text>
  <rect x="76" y="208" width="400" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="276" y="227" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[31:12]  (高 20 位，低 12 位补 0)</text>
  <rect x="476" y="208" width="100" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="526" y="227" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">rd (5)</text>
  <rect x="576" y="208" width="140" height="30" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="646" y="227" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">opcode (7)</text>

  <!-- J-type -->
  <text x="40" y="266" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">J</text>
  <rect x="76" y="246" width="400" height="30" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="276" y="265" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-amber)" font-family="var(--font-mono)">imm[20 | 10:1 | 11 | 19:12]  (20 bit，隐含最低位 0)</text>
  <rect x="476" y="246" width="100" height="30" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="526" y="265" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)" font-family="var(--font-mono)">rd (5)</text>
  <rect x="576" y="246" width="140" height="30" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="646" y="265" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">opcode (7)</text>

  <!-- Bottom annotation -->
  <text x="380" y="302" text-anchor="middle" font-size="11.5" fill="var(--svg-muted)">铁律：rs1 恒在 [19:15]、rs2 恒在 [24:20]、rd 恒在 [11:7]、符号位恒在 bit 31——译码零等待即可并行读寄存器堆！</text>
</svg>
```

盯着图 3-1 竖着的色带，就能悟出 RISC-V 设计师令人拍案叫绝的硬件洞察：
1. **寄存器编号永不挪窝**：无论哪类指令，只要用到 `rs1`，它一定在 `[19:15]`；`rs2` 一定在 `[24:20]`；`rd` 一定在 `[11:7]`。这样一来，CPU 在**还没译完 `opcode` 之前**，就可以直接把 `[19:15]` 和 `[24:20]` 甩进寄存器堆读端口开始读数，硬生生砍掉一段译码 MUX 延迟！
2. **符号位永远锁死在 `inst[31]`**：硬件做 32 位符号扩展时，高 20 位直接连线复制 `inst[31]`，无需任何控制信号切换扇出——连扇出负载都降到了最低。
3. **为什么 B 型和 J 型把立即数“拆得支离破碎”？** 对比 S 型与 B 型：`imm[10:5]` 和 `imm[4:1]` 依然留在和 S 型几乎完全相同的比特槽位里！设计师宁可让汇编器多写几行移位拼接代码（反正软件只编译一次），也要让芯片上**每一条立即数比特的 MUX 输入数量压到最少**。这种“宁苦编译器、不苦硬件”的思路贯彻了整套 RISC-V。

### 立即数拼接规则与五种寻址模式

硬件里的立即数生成器（`ImmGen`）按以下固定接线重组 32 位有符号立即数（其中 `inst[31]` 表示符号位重复拼接）：

| 格式 | 32 位立即数重组公式 | 数值范围与对齐特征 |
| :---: | --- | --- |
| I | `{ {21{inst[31]}}, inst[30:20] }` | $[-2048, +2047]$，字节偏移 |
| S | `{ {21{inst[31]}}, inst[30:25], inst[11:7] }` | $[-2048, +2047]$，字节偏移 |
| B | `{ {20{inst[31]}}, inst[7], inst[30:25], inst[11:8], 1'b0 }` | $[-4096, +4094]$，**2 字节对齐**（兼容 16 位 RVC 指令！） |
| U | `{ inst[31:12], 12'b0 }` | 高 20 位加载，配合 `addi` 拼出任意 32 位常量 |
| J | `{ {12{inst[31]}}, inst[19:12], inst[20], inst[30:21], 1'b0 }` | $\pm 1\,\text{MiB}$，**2 字节对齐** |

（**易错陷阱**：用 `lui` + `addi` 构造 32 位地址时，若低 12 位 `imm[11:0]` 的最高位为 `1`（即 $\ge \texttt{0x800}$），`addi` 会将其当负数做符号扩展！因此编译器必须给高 20 位提前 **`+1`** 抵消。）

这几类格式也自然支撑了处理器中的经典**寻址模式（Addressing Modes）**：
1. **立即数寻址**：操作数直接嵌在指令里，如 `addi x5, x0, 42`。
2. **寄存器寻址**：操作数在寄存器堆里，如 `add x3, x1, x2`。
3. **基址加偏移寻址**：`EA = R[rs1] + sext(imm)`，如 `lw x2, 12(sp)`（结构体字段、局部变量访问的主力）。
4. **PC 相对寻址**：`Target = PC + sext(imm)`，如 `beq` 与 `jal`，天生支持**位置无关代码（PIC）**。
5. **复杂比例变址寻址（x86-64 专属，RISC-V 无）**：x86 的 SIB 字节支持 `[base + index*scale + disp]`（`scale` $\in \{1,2,4,8\}$），一条 `mov eax, [rdi + rsi*4 + 16]` 直接访问 `int` 数组元素；RISC-V 则拆成 `slli` + `add` + `lw` 三条指令。

## 函数调用 ABI 与栈帧布局

光有跳转指令还不足以支撑递归和跨模块链接，软硬件必须再签一份**应用二进制接口（ABI）**来约定寄存器分工。RISC-V RV32 约定如下：

| 寄存器号 | ABI 别名 | 用途 | 保存责任方 |
| :---: | :---: | --- | --- |
| `x0` | `zero` | 硬连线常数 `0` | 不可写 |
| `x1` | `ra` | 返回地址（Return Address） | **Caller-saved**（若本函数还要调子函数则需自存） |
| `x2` | `sp` | 栈指针（向下生长，**16 字节对齐**） | **Callee-saved** |
| `x5`~`x7`, `x28`~`x31` | `t0`~`t6` | 临时寄存器 | **Caller-saved**（子函数可随意覆写） |
| `x8`~`x9`, `x18`~`x27` | `s0`~`s11` | 保存寄存器（`s0` 兼作可选帧指针 `fp`） | **Callee-saved**（谁改谁压栈恢复） |
| `x10`~`x11` | `a0`~`a1` | 前两个参数 / 函数返回值 | **Caller-saved** |
| `x12`~`x17` | `a2`~`a7` | 其余 6 个参数（超出部分才压栈） | **Caller-saved** |

对比 **x86-64 System V ABI**（Linux/macOS）：参数前 6 个走 `rdi, rsi, rdx, rcx, r8, r9`，返回值走 `rax`；`call` 指令会自动把返回地址**压入内存栈**（`rsp -= 8; [rsp] = rip`），而 RISC-V 的 `jal ra, target` 把返回地址写进寄存器 `ra`——因此**叶函数（不再调用别的函数）连一次访存压栈都不需要！**

此外，x86-64 System V ABI 还有两项极易在内核与编译器调试中遇到的独特设计：
1. **Red Zone（红区）优化**：在用户态叶函数里，栈指针 `rsp` 下方的 **128 字节**被 ABI 承诺“绝不会被信号处理程序或异常破坏”（硬件中断进内核态会切换内核栈），于是叶函数可以省掉 `sub rsp, N` 和 `add rsp, N` 两条指令，直接把局部变量塞进 `[rsp-8]`、`[rsp-16]`。但操作系统**内核代码**编译时必须加上 `-mno-red-zone`，因为内核态发生中断时会直接在当前栈上压入中断帧！
2. **帧指针省略（`-fomit-frame-pointer`）**：在现代 64 位代码里，`s0/fp`（RISC-V）或 `rbp`（x86-64）通常被释放为普通 callee-saved 通用寄存器，调试器改靠 `.eh_frame` 中的 DWARF 展开表回溯调用栈；只有当函数包含动态变长栈分配（`alloca` / VLA）或开启 `perf` 栈采样时，才强制保留帧指针。

## 深入对比：x86-64 变长编码字节拆解与位置无关代码

为了切身体会 RISC-V 定长格式究竟替芯片省了多少麻烦，我们把一条典型的 x86-64 访存加法指令拆解到字节级：

```asm
add eax, dword ptr [rdi + rsi*4 + 16]   ; 机器码（4 字节）: 03 44 B7 10
```

| 字节 | 十六进制 | 二进制 | 字段职责剖析 |
| :---: | :---: | :---: | --- |
| 0 | `0x03` | `0000_0011` | **Opcode**：`ADD r32, r/m32`（若涉及 `r8~r15` 或 64 位操作数，前面还需插 `REX` 前缀 `0x40~0x4F`！） |
| 1 | `0x44` | `01_000_100` | **ModR/M**：`mod=01`（带 1 字节有符号位移），`reg=000`（`eax`），`rm=100`（转交 SIB 字节解析） |
| 2 | `0xB7` | `10_110_111` | **SIB**：`scale=10`（比例因子 $2^2=4$），`index=110`（`rsi`），`base=111`（`rdi`） |
| 3 | `0x10` | `0001_0000` | **Disp8**：符号扩展位移 `+16` |

你可以想象 x86 前端译码器面临的噩梦：在没读完前缀和 `ModR/M` 之前，根本不知道**下一条指令从哪一个字节开始**！因此超标量 x86 CPU 必须靠高功耗的预译码（Pre-decode）电路标记边界并把译码后的定长微操作缓存进 **µop Cache**。相比之下，RISC-V 在任何时刻只需按 `PC + 4*k` 切块，译码电路的硅片面积和功耗仅为 x86 的零头。

### 位置无关代码（PIC）与 `auipc` 机制

在现代操作系统里，共享库（`.so` / `.dll`）每次启动都会因 **ASLR（地址空间布局随机化）**被加载到不同的虚拟地址。如果指令里写死绝对地址 `lui t0, hi`，动态加载器就必须逐处打补丁（重定位）。RISC-V 专门设计了 U 型指令 **`auipc rd, imm20`**（Add Upper Immediate to PC）：

$$
R[\mathrm{rd}] = \mathrm{PC} + (\mathrm{imm20} \ll 12)
$$

编译器先发一条 `auipc t0, hi_rel`，再紧跟一条 `addi t0, t0, lo_rel` 或 `lw a0, lo_rel(t0)`，就能**相对当前 `PC` 寻址 $\pm 2\,\text{GiB}$ 范围内的任意全局变量**！无论整个共享库被搬到内存哪个角落，只要指令与数据段之间的相对距离不变，一个字节都不用改写——这就是现代 Linux/RISC-V **位置无关代码（PIC）**的硬件基石。

同样，链接器（Linker）在合并多个 `.o` 目标文件时，会利用 R_RISCV_PCREL_HI20 / LO12_I 与 R_RISCV_CALL 重定位项，回填跨文件的 `auipc + jalr` 偏移量，从而把单个模块内局限于 $\pm 1\,\text{MiB}$ 的 `jal` 扩展为全 32 位地址空间的函数调用。

### 压缩指令扩展（RVC）与系统调用接口

如果担心 32 位定长指令在嵌入式 Flash 或 L1 I-Cache 里比 x86 占地方，RISC-V 官方准备了 **16 位压缩扩展（RVC，C 扩展）**：它把高频出现的指令（如只用到 `x8~x15` 常用寄存器或小立即数的 `addi`, `lw`, `sw`, `mv`, `jal`）压缩成 16 位短编码（通过最低两位 `inst[1:0] != 2'b11` 与 32 位指令硬件瞬时区分！）。解码器前端只需把 16 位指令零延迟一对一还原成标准 32 位指令送入后端，就能在几乎不增加微架构复杂度的前提下砍掉 **25%~30% 的代码体积**——这正是为何第 3 章的 B/J 型立即数最低位按 **2 字节对齐**而非 4 字节对齐！而在需要请求操作系统服务或触发调试断点时，RV32I 通过 `I` 型编码下的 `ecall`（环境调用）与 `ebreak`（断点）同步陷入内核态。

## 实战手推：递归阶乘 `fact(n)` 的汇编、栈帧与机器码

考虑下面这段 C 语言递归函数（注：RV32I 基础集不含乘法，实际使用标准的 **RV32IM** 乘法扩展指令 `mul`，其 opcode 仍为 R 型 `0x33`、`funct7 = 0x01`）：

```c
int fact(int n) {
    if (n <= 1) return 1;
    return n * fact(n - 1);
}
```

手工编译为 RV32IM 汇编并假定 `fact` 入口地址从 `0x00` 开始（每条占 4 字节，共 15 条指令）：

```asm
; fact(int n): 参数 n 在 a0 (x10), 返回值放 a0 (x10)
0x00  fact:  addi sp, sp, -16      ; 开辟 16B 栈帧 (ABI 要求 16B 对齐)
0x04         sw   ra, 12(sp)       ; 保存返回地址 ra (x1)
0x08         sw   s0, 8(sp)        ; 保存 callee-saved 寄存器 s0 (x8)
0x0c         addi t0, x0, 1        ; t0 (x5) = 1
0x10         bge  t0, a0, base     ; 若 1 >= n (即 n <= 1)，跳去 base (0x28, 偏移 +24)
0x14         addi s0, a0, 0        ; s0 = n (跨递归调用保护 n)
0x18         addi a0, a0, -1       ; a0 = n - 1
0x1c         jal  ra, fact         ; 递归调用 fact(n-1) (偏移 0x00 - 0x1c = -28)
0x20         mul  a0, s0, a0       ; a0 = n * fact(n-1) (RV32M: funct7=0x01)
0x24         jal  x0, done         ; 无条件跳至 done (0x2c, 偏移 +8)
0x28  base:  addi a0, x0, 1        ; 返回值 1
0x2c  done:  lw   s0, 8(sp)        ; 恢复 s0
0x30         lw   ra, 12(sp)       ; 恢复 ra
0x34         addi sp, sp, 16       ; 回收 16B 栈帧
0x38         jalr x0, 0(ra)        ; ret: 跳转回调用者
```

调用 `fact(3)` 时（设调用前 `sp = 0x7FFFF000`），栈指针向低地址逐层生长 3 个各 16 字节的栈帧：

```svg
<!-- caption: 图 3-2：调用 fact(3) 时的 RISC-V 栈帧向下生长布局（16 字节对齐，共 3 层深度） -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="760" height="270" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">递归调用 fact(3) 到达基线条件 fact(1) 时的栈内存快照（高地址在上）</text>

  <!-- Memory column x=220..520 -->
  <!-- Frame 0: caller -->
  <rect x="220" y="42" width="300" height="32" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="370" y="62" text-anchor="middle" font-size="12" fill="var(--svg-muted)">调用者 main() 的栈帧</text>
  <text x="208" y="74" text-anchor="end" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">0x7FFFF000</text>

  <!-- Frame 1: fact(3) -->
  <rect x="220" y="74" width="300" height="24" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="370" y="90" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)" font-family="var(--font-mono)">ra = main 返回地址   [sp+12]</text>
  <rect x="220" y="98" width="300" height="24" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="370" y="114" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-teal)" font-family="var(--font-mono)">saved s0 (旧值)      [sp+8]</text>
  <rect x="220" y="122" width="300" height="16" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3,2"/>
  <text x="370" y="134" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">对齐填充 (8 字节)</text>
  <text x="208" y="138" text-anchor="end" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">0x7FFFEFF0</text>
  <text x="536" y="110" font-size="11.5" font-weight="700" fill="var(--svg-accent)">← fact(3) 帧 (16B)</text>
  <text x="536" y="126" font-size="10.5" fill="var(--svg-muted)">s0 = 3</text>

  <!-- Frame 2: fact(2) -->
  <rect x="220" y="138" width="300" height="24" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="370" y="154" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)" font-family="var(--font-mono)">ra = 0x20 (fact 内)  [sp+12]</text>
  <rect x="220" y="162" width="300" height="24" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="370" y="178" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-teal)" font-family="var(--font-mono)">saved s0 = 3         [sp+8]</text>
  <rect x="220" y="186" width="300" height="16" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3,2"/>
  <text x="370" y="198" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">对齐填充 (8 字节)</text>
  <text x="208" y="202" text-anchor="end" font-size="10.5" fill="var(--svg-muted)" font-family="var(--font-mono)">0x7FFFEFE0</text>
  <text x="536" y="174" font-size="11.5" font-weight="700" fill="var(--svg-accent)">← fact(2) 帧 (16B)</text>
  <text x="536" y="190" font-size="10.5" fill="var(--svg-muted)">s0 = 2</text>

  <!-- Frame 3: fact(1) -->
  <rect x="220" y="202" width="300" height="24" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="370" y="218" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)" font-family="var(--font-mono)">ra = 0x20 (fact 内)  [sp+12]</text>
  <rect x="220" y="226" width="300" height="24" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="370" y="242" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-teal)" font-family="var(--font-mono)">saved s0 = 2         [sp+8]</text>
  <text x="208" y="253" text-anchor="end" font-size="11" font-weight="700" fill="var(--svg-rose)" font-family="var(--font-mono)">0x7FFFEFD0</text>
  <text x="536" y="232" font-size="11.5" font-weight="700" fill="var(--svg-rose)">← sp 当前指向 (a0=1)</text>

  <!-- Growth direction arrow on left -->
  <line x1="88" y1="64" x2="88" y2="236" stroke="var(--svg-rose)" stroke-width="2.2"/>
  <polygon points="82,232 88,246 94,232" fill="var(--svg-rose)"/>
  <text x="88" y="148" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-rose)" transform="rotate(-90 88 148)">栈向低地址生长</text>
</svg>
```

### 手算两条最易错的打乱格式机器码

1. **`bge t0, a0, +24`（位于 `0x10`，B 型）**：`opcode=0x63`，`funct3=5 (101)`，`rs1=t0(x5=00101)`，`rs2=a0(x10=01010)`。偏移 `+24` 的 13 位二进制为 `0_0000_0001_1000`（`imm[12]=0`, `imm[11]=0`, `imm[10:5]=000000`, `imm[4:1]=1100`）。按图 3-1 填入槽位：
   - `[31]`=`0`，`[30:25]`=`000000`，`[24:20]`=`01010`，`[19:15]`=`00101`，`[14:12]`=`101`，`[11:8]`=`1100`，`[7]`=`0`，`[6:0]`=`1100011`。
   - 拼接：`0000000_01010_00101_101_11000_1100011` = **`0x00A2DC63`**。

2. **`jal ra, -28`（位于 `0x1c`，J 型）**：`opcode=0x6F`，`rd=ra(x1=00001)`。偏移 `-28` 的 21 位补码为 `1_11111111_1_1111100100`（即 `0x1FFFE4`）：`imm[20]=1`, `imm[19:12]=11111111`, `imm[11]=1`, `imm[10:1]=1111100100`。按图 3-1 填入：
   - `[31]`=`1`，`[30:21]`=`1111110010`（注：`-28` 低 11 位为 `11111100100`，取 `[10:1]` 即 `1111110010`！），`[20]`=`1`，`[19:12]`=`11111111`，`[11:7]`=`00001`，`[6:0]`=`1101111`。
   - 拼接：`1111_1110_0101_1111_1111_0000_1110_1111` = **`0xFE5FF0EF`**。

为了彻底消除手算陌生感，再把 `fact` 里其余三类核心格式的代表指令也逐位摊开对照：

| 地址 | 汇编指令 | 格式 | 关键位域取值 | 32 位十六进制 |
| :---: | --- | :---: | --- | :---: |
| `0x04` | `sw ra, 12(sp)` | S | `imm[11:5]=0000000`, `rs2=x1`, `rs1=x2`, `f3=010`, `imm[4:0]=01100`, `op=0x23` | `0x00112623` |
| `0x18` | `addi a0, a0, -1` | I | `imm[11:0]=111111111111`, `rs1=x10`, `f3=000`, `rd=x10`, `op=0x13` | `0xFFF50513` |
| `0x20` | `mul a0, s0, a0` | R | `f7=0000001`(M扩展), `rs2=x10`, `rs1=x8`, `f3=000`, `rd=x10`, `op=0x33` | `0x02A40533` |
| `0x2c` | `lw s0, 8(sp)` | I | `imm[11:0]=000000001000`, `rs1=x2`, `f3=010`, `rd=x8`, `op=0x03` | `0x00812403` |
| `0x38` | `jalr x0, 0(ra)` | I | `imm[11:0]=000000000000`, `rs1=x1`, `f3=000`, `rd=x0`, `op=0x67` | `0x00008067` |

在 `fact(3)` 真正运行时，硬件的调用与退栈轨迹同样值得走完一遍：`fact(3)` 保存旧 `s0` 与 `main` 返回地址，设 `s0=3` 后调 `fact(2)`；`fact(2)` 保存 `s0=3` 与 `ra=0x20`，设 `s0=2` 后调 `fact(1)`；`fact(1)` 命中 `bge t0, a0, base` 设 `a0=1`，恢复 `s0=2`、`ra=0x20` 并退栈回 `fact(2)` 的 `0x20`；接着 `mul a0, s0, a0` 算出 `2 * 1 = 2`，再次退栈回 `fact(3)` 的 `0x20` 算出 `3 * 2 = 6`，最终带着 `a0=6` 返回 `main` 且 `sp` 严丝合缝回到 `0x7FFFF000`！

## 完整可运行 C 语言迷你 RV32IM 编码器

下面的零依赖 C 程序实现了 R/I/S/B/J 五种核心编码函数，把整段 `fact(n)` 的 15 条指令精确编码并打印地址、十六进制机器码与汇编文本：

```c
#include <stdio.h>
#include <stdint.h>

static uint32_t mask(int32_t v, int bits) {
    return (uint32_t)v & ((1u << bits) - 1u);
}
static uint32_t enc_r(uint32_t f7, uint32_t rs2, uint32_t rs1,
                      uint32_t f3, uint32_t rd, uint32_t op) {
    return (f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op;
}
static uint32_t enc_i(int32_t imm, uint32_t rs1, uint32_t f3, uint32_t rd, uint32_t op) {
    return (mask(imm, 12) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op;
}
static uint32_t enc_s(int32_t imm, uint32_t rs2, uint32_t rs1, uint32_t f3, uint32_t op) {
    uint32_t m = mask(imm, 12);
    return ((m >> 5) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((m & 0x1Fu) << 7) | op;
}
static uint32_t enc_b(int32_t imm, uint32_t rs2, uint32_t rs1, uint32_t f3, uint32_t op) {
    uint32_t m = mask(imm, 13);
    return (((m >> 12) & 1u) << 31) | (((m >> 5) & 0x3Fu) << 25)
         | (rs2 << 20) | (rs1 << 15) | (f3 << 12)
         | (((m >> 1) & 0xFu) << 8) | (((m >> 11) & 1u) << 7) | op;
}
static uint32_t enc_j(int32_t imm, uint32_t rd, uint32_t op) {
    uint32_t m = mask(imm, 21);
    return (((m >> 20) & 1u) << 31) | (((m >> 1) & 0x3FFu) << 21)
         | (((m >> 11) & 1u) << 20) | (((m >> 12) & 0xFFu) << 12)
         | (rd << 7) | op;
}

typedef struct { uint32_t addr; const char *text; uint32_t code; } Insn;

int main(void) {
    const uint32_t x0 = 0, ra = 1, sp = 2, t0 = 5, s0 = 8, a0 = 10;
    const Insn fact[] = {
        {0x00, "addi sp, sp, -16",   enc_i(-16, sp, 0, sp, 0x13)},
        {0x04, "sw   ra, 12(sp)",    enc_s(12,  ra, sp, 2, 0x23)},
        {0x08, "sw   s0, 8(sp)",     enc_s(8,   s0, sp, 2, 0x23)},
        {0x0c, "addi t0, x0, 1",     enc_i(1,   x0, 0, t0, 0x13)},
        {0x10, "bge  t0, a0, +24",   enc_b(24,  a0, t0, 5, 0x63)},
        {0x14, "addi s0, a0, 0",     enc_i(0,   a0, 0, s0, 0x13)},
        {0x18, "addi a0, a0, -1",    enc_i(-1,  a0, 0, a0, 0x13)},
        {0x1c, "jal  ra, -28",       enc_j(-28, ra, 0x6F)},
        {0x20, "mul  a0, s0, a0",    enc_r(1,   a0, s0, 0, a0, 0x33)},
        {0x24, "jal  x0, +8",        enc_j(8,   x0, 0x6F)},
        {0x28, "addi a0, x0, 1",     enc_i(1,   x0, 0, a0, 0x13)},
        {0x2c, "lw   s0, 8(sp)",     enc_i(8,   sp, 2, s0, 0x03)},
        {0x30, "lw   ra, 12(sp)",    enc_i(12,  sp, 2, ra, 0x03)},
        {0x34, "addi sp, sp, 16",    enc_i(16,  sp, 0, sp, 0x13)},
        {0x38, "jalr x0, 0(ra)",     enc_i(0,   ra, 0, x0, 0x67)},
    };
    size_t n = sizeof(fact) / sizeof(fact[0]);
    for (size_t i = 0; i < n; i++) {
        printf("0x%02x: 0x%08x  %s\n", fact[i].addr, fact[i].code, fact[i].text);
    }
    return 0;
}
```

预期输出（每一行十六进制均与 RISC-V 官方工具链 `riscv32-unknown-elf-objdump -d` 逐位一致）：

```text
0x00: 0xff010113  addi sp, sp, -16
0x04: 0x00112623  sw   ra, 12(sp)
0x08: 0x00812423  sw   s0, 8(sp)
0x0c: 0x00100293  addi t0, x0, 1
0x10: 0x00a2dc63  bge  t0, a0, +24
0x14: 0x00050413  addi s0, a0, 0
0x18: 0xfff50513  addi a0, a0, -1
0x1c: 0xfe5ff0ef  jal  ra, -28
0x20: 0x02a40533  mul  a0, s0, a0
0x24: 0x0080006f  jal  x0, +8
0x28: 0x00100513  addi a0, x0, 1
0x2c: 0x00812403  lw   s0, 8(sp)
0x30: 0x00c12083  lw   ra, 12(sp)
0x34: 0x01010113  addi sp, sp, 16
0x38: 0x00008067  jalr x0, 0(ra)
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 编码 `bge`/`jal` 时跳飞到错误地址 | 忘了 B/J 偏移量是相对**当前指令地址 PC** 计算（不是 PC+4），或把 2 字节对齐的最低位 `0` 又手动左移了一次 | `offset = target_addr - current_addr`，然后按原始比特索引直接截取 `[12]`/`[11]`/`[10:5]`/`[4:1]` |
| `lui` + `addi` 拼出的 32 位常数差了 `0x1000` | 当低 12 位 `lo >= 0x800` 时，`addi` 会符号扩展为负数（等于多减了 `0x1000`） | 标准公式：`hi = (val + 0x800) >> 12`，`lo = val - (hi << 12)` |
| 非叶函数调用子函数后返回进入死循环 | 子函数用 `jal ra, sub` 覆写了旧的 `ra`，但入口忘了保存 `ra` 到栈上 | 凡函数体内出现 `jal`/`jalr` 调用，入口必 `sw ra`、出口必 `lw ra` |
| 跨库调用崩溃或浮点 `fld`/`fsd` 触发对齐异常 | `sp` 未维持 ABI 要求的 **16 字节对齐**（例如只分配了 `-12`） | 哪怕只保存 4 字节变量，也要 `addi sp, sp, -16` 并在出口 `+16` |
| 拿 `riscv32` 小端序二进制文件做 `hexdump` 以为字节反了 | RISC-V 内存默认**小端序（Little-Endian）**，`0x00100293` 在内存中按 `93 02 10 00` 排布 | 用 `objdump -d` 或按 32 位小端 word 读取 |

## 本章小结

- CISC（x86-64）用变长指令和复杂寻址换取高代码密度，但拖重了译码器；RISC（RISC-V）坚持定长编码、Load-Store 与无全局条件码，把复杂度推给编译器，换取硬件极简。
- RV32I 的六种格式把 `rs1/rs2/rd` 与符号位 `inst[31]` 死死对齐，B/J 型故意拆散立即数以最小化硬件 MUX；B/J 隐含最低位 `0`，天然兼容 16 位压缩指令扩展。
- ABI 用 Caller/Callee-saved 分工与 `sp` 16 字节对齐支撑任意深度递归，叶函数甚至免压栈。

下一章（第 4 章），我们将把本章编码出来的每一条 32 位二进制比特喂进第 2 章造出的 ALU 与寄存器堆，从零画出完整的**RISC-V 单周期与多周期处理器数据通路**，并算清关键路径延迟与 CPI 账本！

## 动手练习与思考题

**练习 1（手动拼接 `lui` + `addi` 常量）**：请计算在 RV32I 中构造 32 位地址 `0x1234_5ABC` 所需的 `lui t0, hi` 与 `addi t0, t0, lo` 两个精确立即数（分别用十六进制与十进制给出）。

<details>
<summary>参考答案与解题思路</summary>

1. 直接拆开看低 12 位：`0xABC`（最高位为 `1`，补码值等于 `0xABC - 0x1000 = -1348`）。
2. 为抵消符号扩展的 `-0x1000`，给高 20 位提前加 1：
   - `hi = (0x12345ABC + 0x800) >> 12 = 0x12346`（十进制 `74566`）。
   - `lo = 0x12345ABC - 0x12346000 = -0x544`（十进制 **`-1348`**，12 位补码为 `0xABC`）。
3. 核验：`lui` 把 `0x12346000` 装入 `t0`，接着 `addi` 加上符号扩展后的 `0xFFFFFABC`，模 $2^{32}$ 相加恰好得到 **`0x12345ABC`**！

</details>

**练习 2（反汇编解码练习）**：给出一条 32 位 RV32I 机器码 `0xFE010EE3`，已知它位于地址 `0x0000_1020`。请先查看最低 7 位确定指令格式，再逐段还原汇编助记符与绝对跳转目标地址。

<details>
<summary>参考答案与解题思路</summary>

1. 展开为二进制：
   `0xFE010EE3 = 1111_1110_0000_0001_0000_1110_1110_0011`
2. 切分位域：
   - `opcode [6:0] = 1100011` = `0x63` → **B 型条件分支指令**。
   - `funct3 [14:12] = 000` → **`beq`**。
   - `rs1 [19:15] = 00010` → **`x2` (`sp`)**。
   - `rs2 [24:20] = 00000` → **`x0` (`zero`)**。
   - 重组 13 位立即数：`imm[12]=bit31=1`，`imm[11]=bit7=1`，`imm[10:5]=bits[30:25]=111111`，`imm[4:1]=bits[11:8]=1110`，`imm[0]=0`。
   - 拼接：`1_1_111111_1110_0`（13 位补码，取反加一得 `0_0_000000_0010_0 = 4`）→ 偏移 **`-4`**。
3. 最终还原：**`beq sp, x0, -4`**，跳转目标地址为 `0x1020 + (-4) = 0x101C`。

</details>

**练习 3（为什么 `x0` 不可写能让 ISA 更精简）**：请列出至少 4 条在 x86 中需要独立指令编码、但在 RV32I 中完全靠 `x0`（恒为 0）以**伪指令（Pseudo-instruction）**白嫖出来的操作，并写出它们的真实底层编码指令。

<details>
<summary>参考答案与解题思路</summary>

1. **`nop`（空操作）** → `addi x0, x0, 0`（写 `x0` 被硬件吞掉，无任何副作用）。
2. **`mv rd, rs`（寄存器拷贝）** → `addi rd, rs, 0`。
3. **`li rd, imm`（加载小立即数）** → `addi rd, x0, imm`。
4. **`neg rd, rs`（取负）** → `sub rd, x0, rs`。
5. **`j target`（无条件跳转不存返回地址）** → `jal x0, target`；**`ret`（函数返回）** → `jalr x0, 0(ra)`。
6. **`beqz rs, label`（为零则跳）** → `beq rs, x0, label`。

把一个寄存器硬连线成 `0`，直接帮 RISC-V 省掉了十余个冗余操作码，这正是正交 ISA 设计的典范。

</details>

**练习 4（尾递归消除与栈空间优化）**：本章的 `fact(n)` 每递归一层都要消耗 16 字节栈空间，当 `n = 100000` 时直接栈溢出。如果改写为带累加器的尾递归形式 `fact_tail(n, acc)`，请说明 RISC-V 汇编里可以用哪一条指令替换掉“保存 `ra` + `jal ra` + `lw ra` + `ret`”，从而做到 $O(1)$ 栈空间！

<details>
<summary>参考答案与解题思路</summary>

尾递归函数在调用自身之后**不再做任何运算**（不需要回来再乘 `s0`）。因此完全不必覆写 `ra`，也**不需要分配任何栈帧**：

```asm
; fact_tail(n=a0, acc=a1): 返回值在 a0
fact_tail:
    addi t0, x0, 1
    bge  t0, a0, base
    mul  a1, a1, a0     ; 先乘累加器: acc = acc * n
    addi a0, a0, -1     ; n = n - 1
    jal  x0, fact_tail  ; 尾调用直接跳回入口，不改写 ra！
base:
    addi a0, a1, 0
    jalr x0, 0(ra)      ; 直接带着原始 main 的 ra 返回！
```

核心魔法就是把 `jal ra, fact` 换成 **`jal x0, fact_tail`**（即无条件跳转 `j`），整个过程零访存、零压栈、运行速度与手写 `while` 循环完全等价！

</details>
