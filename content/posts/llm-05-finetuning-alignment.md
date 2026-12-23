---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 5
series_title: 大模型
tags: [大模型, LLM, 对齐, 推理优化]
title: 大模型 05 · 微调、LoRA 与对齐：PPO/DPO/GRPO
summary: 从指令微调 SFT 讲到参数高效微调 LoRA/QLoRA 的秩分解推导，完整拆解 RLHF 三阶段、PPO 目标与 KL 约束、DPO 解析解与 GRPO，并讨论奖励模型、幻觉与评估。
---

## 本章目标与前置知识

预训练让模型“会续写”，却未必“会办事”：它可能答非所问、啰嗦，或在不确定时编得理直气壮。**SFT（监督微调）**用示范教它“照着做”，**偏好优化**用成对比较教它“哪种更好”。本章沿数据、参数、目标、显存四条线，串起 SFT、LoRA/QLoRA、RLHF/PPO、DPO 与 GRPO，并算清训练哪些参数、驻留几个模型、奖励如何被钻空子。

读完本章你应当能够：

- 写出带 prompt 掩码的 SFT 损失，解释暴露偏差、对齐税与灾难性遗忘。
- 从秩分解推导 LoRA 的更新与参数量，手算 7B 模型的显存账本并解释 QLoRA 的 4-bit 账。
- 画出 RLHF 三阶段，写出 Bradley-Terry 损失、带 KL 约束的 PPO 裁剪目标与四模型账本。
- 从 KL 正则目标推导 DPO 的闭式损失与隐式奖励，说明其离线局限与常见变体。
- 手算 GRPO 的组内相对优势，比较 PPO/DPO/GRPO，并设计抗奖励黑客的奖励与评测。

**前置知识**：第 1 章的交叉熵、第 2 章的 Transformer 与注意力，以及反向传播中“激活要占显存”的直觉。

## 从预训练到 SFT：模仿学习与指令数据

三个阶段解决三个问题，不能混为一谈：

| 阶段 | 数据 | 损失作用于 | 学到的能力 | 典型规模 |
| --- | --- | --- | --- | --- |
| 预训练 | 无标注文本 | 全部 token | 语言、知识、世界模型 | 万亿 token 级 |
| SFT | 指令与回答对 | 仅回答 token | 指令遵循、格式、对话风格 | 千到十万条 |
| 偏好优化 | 成对/排序回答 | 相对好坏 | 有用、无害、诚实 | 万到百万对 |

SFT 是**模仿学习**：给定输入 $x$（system、user、工具结果与多轮历史），最大化示范回答 $y$ 的似然，只在回答部分计算损失：

$$
\mathcal{L}_{\text{SFT}}(\theta)=-\mathbb{E}_{(x,y)\sim\mathcal{D}}\left[\frac{1}{|y|}\sum_{t=1}^{|y|}\log \pi_\theta(y_t\mid x,y_{<t})\right]
$$

实现时把 prompt 的 label 设为 `-100`。**为什么必须掩码？** 假设 3,200 条样本，prompt 平均 180 token、回答平均 420 token。若不掩码，每个样本 600 个受监督 token，其中 30% 的梯度在教模型“复述问题”，还诱导续写而非作答。掩码后每 epoch 有效监督 token 从 $3200\times600$ 降到 $3200\times420$；按 batch 32、3 个 epoch 为 300 步。因此**数据质量、模板一致性与任务配比比堆量更重要**。

**指令数据来源**：人工种子定标准；强模型蒸馏扩规模但继承教师偏见；线上日志需脱敏去噪；拒绝采样由规则/奖励模型/人工挑出最好回答；工具与多轮轨迹是 Agent 能力的基础。工程上还要处理：

- **模板一致**：训练与推理的 BOS、角色分隔符、EOS 必须一致；多轮只对 assistant 轮算损失，工具 observation 掩码。
- **packing 与去污染**：短样本拼接需块对角注意力或位置重置，防止互相“看见”；MinHash 去重、n-gram 检查评测泄漏；训练集混入原题，后续分数都不可信。
- **配比**：通用、领域、多轮、工具、安全、长上下文按目标分布配比，窄数据会把模型带偏。

**SFT 的边界**：训练看真前缀、推理看自己生成的前缀，一步错步步错，即**暴露偏差**；两个回答都“像”示范时，SFT 无法表达哪个更好；它擅长教格式与任务映射，却难以高效注入新知识，且容易造成**对齐税**与**灾难性遗忘**。缓解靠小学习率、早停、混通用数据、LoRA、拒绝采样与独立回归评测。

## 参数高效微调：LoRA 的秩分解与显存账本

### 全参微调的显存账本

混合精度 AdamW 下，每个可训练参数通常要存：

| 组成 | 每参数字节 | 7B 占用 | 作用 |
| --- | --- | --- | --- |
| 权重 fp16 | 2 | 13.5 GB | 前向与反向 |
| 梯度 fp16 | 2 | 13.5 GB | 反向累积 |
| 主权重 fp32 | 4 | 27.0 GB | 防止更新被舍入吃掉 |
| Adam 一阶 $m$ | 4 | 27.0 GB | 梯度平滑 |
| Adam 二阶 $v$ | 4 | 27.0 GB | 自适应步长 |
| **合计** | **16** | **107.8 GB** | 不含激活 |

$6.74\times10^9\times16=107.8\text{ GB}$，约 100 GiB，还不含激活、通信缓冲与碎片，所以 7B 全参通常要多张 80 GB 卡配 ZeRO/FSDP。激活随 batch、序列长度与层数增长；梯度检查点只存每层输入、反向重算前向，可把激活压到约平方根量级，代价是约三成额外计算。更麻烦的是部署：一份底座只适配一个任务。

### LoRA：把更新限制在低秩子空间

LoRA 假设微调更新 $\Delta W$ 是低秩的。对冻结的 $W_0\in\mathbb{R}^{d\times k}$，不直接改 $W_0$，而是：

$$
W = W_0 + \Delta W = W_0 + \frac{\alpha}{r}BA,\qquad A\in\mathbb{R}^{r\times k},\; B\in\mathbb{R}^{d\times r},\quad r\ll\min(d,k)
$$

前向变为 $h=W_0x+\frac{\alpha}{r}BAx$。$A$ 高斯初始化、$B$ 全零初始化，训练起点 $\Delta W=0$，模型与底座完全一致；若两者都零则梯度永为零。$\alpha$ 是缩放系数，常取 $r$ 或 $2r$；除以 $r$ 是为了让增大秩时不必重搜学习率，$\alpha$ 成为独立的“更新强度”旋钮。

参数量从 $dk$ 降到 $r(d+k)$：

$$
\frac{r(d+k)}{dk}=r\left(\frac{1}{d}+\frac{1}{k}\right)
$$

$d=k=4096$、$r=8$ 时，全参 $16.78\text{M}$，LoRA 仅 $65{,}536$，比例 $0.39\%$。推理时可直接合并 $W_{\text{merged}}=W_0+\frac{\alpha}{r}BA$，结构不变、零额外延迟；不合并则每 token 多两次低秩乘，延迟很小，却能在同一底座上热插拔多个适配器。

### 手算 Llama-2-7B 的 LoRA 参数

Llama-2-7B：$L=32$、$d=4096$、FFN 维 $11008$、词表 $32000$，输入输出嵌入不共享。每层：

| 模块 | 形状 | 全参 | LoRA $r=8$ |
| --- | --- | --- | --- |
| q/k/v/o | 4096×4096 | 各 16.78M | 各 65,536 |
| gate/up | 11008×4096 | 各 45.09M | 各 120,832 |
| down | 4096×11008 | 45.09M | 120,832 |

每层全参 $4\times16.78\text{M}+3\times45.09\text{M}\approx202.4\text{M}$，32 层 $6.476\text{B}$，加输入/输出嵌入 $2\times32000\times4096=0.262\text{B}$ 得 $6.738\text{B}$，与 6.74B 对上。LoRA 每层 $4\times65{,}536+3\times120{,}832=624{,}640$：

- **全线性层**：$32\times624{,}640=19{,}988{,}480\approx20.0\text{M}$，占 **0.297%**；
- **仅 q/v**：$32\times2\times65{,}536=4{,}194{,}304\approx4.19\text{M}$，占 **0.062%**；
- $r=16$ 全线性层约 40.0M，占 **0.593%**。

“全线性层 + $r=8\sim16$”通常比只训 q/v 更接近全参效果，因为 MLP 也承载任务适配；显存或延迟极紧时才退到 q/v。**LoRA 省的是梯度与优化器显存，不是底座权重**：20M 适配器按 16 B 算仅 0.32 GB，而底座仍以 fp16 常驻 13.5 GB。

### QLoRA：4-bit 底座与三件套

1. **NF4**：权重近似正态分布，把 16 个量化电平放在标准正态分位点上，比均匀量化更贴合权重分布。
2. **分块量化 + 双重量化**：每 64 个权重共享一个 absmax 缩放因子，fp32 存储要 $32/64=0.5$ bit/参数；再把 256 个缩放因子分组、用 fp32 存组缩放，则因子降为 8-bit，平均开销 $(32+256\times8)/256/64\approx0.127$ bit/参数。
3. **分页优化器**：显存尖峰时把优化器状态换到统一内存，避免长序列直接 OOM。

于是底座平均位宽约 $4+0.127=4.127$ bit，7B 底座只需 $6.74\times10^9\times4.127/8\approx3.48\text{ GB}$；加 20M 适配器 0.32 GB 与 1～4 GB 激活，常驻开销落在 **5～8 GB** 量级，单张 16 GB 卡在短序列、小 batch 与梯度检查点下有希望跑通。代价是反量化开销与 4-bit 量化误差：它换的是“能训”，不是“最快”。

### 选型表

| 方案 | 可训练参数 | 训练显存（不含激活） | 效果与风险 | 适用 |
| --- | --- | --- | --- | --- |
| 全参微调 | 6.74B | 约 108 GB | 上限最高；易遗忘、过拟合、成本高 | 数据充足、多机、追求极限 |
| 冻结底座 + 顶层 | 百万到千万 | 15～20 GB | 稳定但适配有限 | 小数据、快速验证、分类头 |
| LoRA（all-linear） | 约 20M | 约 14 GB 起 | 接近全参；可合并、多适配器 | 单卡/少卡、多任务、快速迭代 |
| QLoRA（NF4） | 约 20M | 约 4～8 GB | 省显存；较慢、量化误差、超参敏感 | 消费级显卡、多组实验 |

显存对比见图 5-1；先用小数据 + LoRA 跑通评测闭环，再决定加秩或转全参；$r$ 从 8/16 起步，分布差大时升到 32/64；固定领域与通用评测，确认无对齐税。

```svg
<!-- caption: 图 5-1：LoRA 低秩分解 W = W0 + (α/r)·B·A 与 7B 训练显存的量级对比（全参 / LoRA / QLoRA） -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-5-1a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-5-1g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="784" height="344" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="28" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--svg-ink)">LoRA：冻结 W0、只训练低秩增量 ΔW = (α/r)·B·A；QLoRA 再把底座量化到 4-bit</text>

  <!-- left panel: decomposition -->
  <rect x="24" y="44" width="416" height="232" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <text x="40" y="66" font-size="11" font-weight="700" fill="var(--svg-ink)">低秩分解：W = W0 + (α/r)·B·A，r ≪ min(d,k)</text>
  <text x="40" y="84" font-size="10" fill="var(--svg-muted)">A 高斯初始化、B 全零初始化 → 训练起点与底座完全一致</text>

  <!-- x -->
  <rect x="40" y="222" width="44" height="30" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="62" y="241" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">x</text>
  <!-- W0 -->
  <rect x="106" y="216" width="136" height="42" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <text x="174" y="234" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-muted)">W0: d × k</text>
  <text x="174" y="250" text-anchor="middle" font-size="10" fill="var(--svg-muted)">冻结，不更新</text>
  <!-- A -->
  <rect x="106" y="128" width="136" height="42" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="174" y="146" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">A: r × k</text>
  <text x="174" y="162" text-anchor="middle" font-size="10" fill="var(--svg-ink)">可训练</text>
  <!-- B -->
  <rect x="272" y="128" width="108" height="42" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="326" y="146" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-teal)">B: d × r</text>
  <text x="326" y="162" text-anchor="middle" font-size="10" fill="var(--svg-ink)">可训练</text>
  <!-- plus -->
  <circle cx="386" cy="237" r="13" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.4"/>
  <text x="386" y="242" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">+</text>
  <!-- h -->
  <rect x="406" y="222" width="26" height="30" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <text x="419" y="241" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">h</text>

  <!-- arrows -->
  <line x1="86" y1="237" x2="102" y2="237" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-5-1a)"/>
  <line x1="244" y1="237" x2="371" y2="237" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-5-1a)"/>
  <path d="M 62 220 L 62 149 L 102 149" fill="none" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-5-1a)"/>
  <line x1="244" y1="149" x2="268" y2="149" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr-5-1a)"/>
  <path d="M 326 172 L 326 196 L 374 196 L 374 222" fill="none" stroke="var(--svg-teal)" stroke-width="1.4" marker-end="url(#arr-5-1g)"/>
  <line x1="399" y1="237" x2="404" y2="237" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-5-1a)"/>

  <text x="40" y="266" font-size="10" fill="var(--svg-ink)">r=8，d=k=4096：65,536 vs 16.78M（0.39%）；r=16 全线性 7B 约 40M（0.59%）</text>

  <!-- right panel: memory bars -->
  <rect x="452" y="44" width="324" height="232" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <text x="466" y="66" font-size="11" font-weight="700" fill="var(--svg-ink)">7B 训练显存（GB，不含激活）</text>

  <text x="466" y="92" font-size="10" font-weight="600" fill="var(--svg-ink)">全参微调</text>
  <text x="758" y="92" text-anchor="end" font-size="10" font-family="monospace" fill="var(--svg-rose)">107.8</text>
  <rect x="466" y="98" width="274" height="20" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <rect x="466" y="98" width="274" height="20" rx="4" fill="var(--svg-rose)" opacity="0.55"/>

  <text x="466" y="144" font-size="10" font-weight="600" fill="var(--svg-ink)">LoRA all-linear</text>
  <text x="758" y="144" text-anchor="end" font-size="10" font-family="monospace" fill="var(--svg-teal)">13.8</text>
  <rect x="466" y="150" width="36" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <rect x="466" y="150" width="36" height="20" rx="4" fill="var(--svg-teal)" opacity="0.6"/>

  <text x="466" y="196" font-size="10" font-weight="600" fill="var(--svg-ink)">QLoRA NF4</text>
  <text x="758" y="196" text-anchor="end" font-size="10" font-family="monospace" fill="var(--svg-green)">3.8</text>
  <rect x="466" y="202" width="12" height="20" rx="3" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>

  <text x="466" y="244" font-size="10" fill="var(--svg-muted)">全参：6.74B × 16 B/param；LoRA：fp16 底座 13.5 + 适配器 0.3；</text>
  <text x="466" y="259" font-size="10" fill="var(--svg-muted)">QLoRA：4.127 bit/param 底座 3.5 + 适配器 0.3；不含激活与碎片。</text>

  <rect x="24" y="290" width="752" height="46" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="40" y="308" font-size="10.5" font-weight="700" fill="var(--svg-green)">选型要点：LoRA 省的是梯度与优化器显存，底座仍以 fp16 常驻；QLoRA 量化冻结底座，用速度与量化误差换显存门槛。</text>
  <text x="40" y="325" font-size="10" fill="var(--svg-ink)">训练后可把 (α/r)·B·A 合并回 W0，推理结构与原模型完全相同；不合并则可热插拔多个适配器。</text>
</svg>
```

```svg
<!-- caption: 图 5-2：RLHF 三阶段流程（SFT → 奖励模型 → 偏好优化）与 PPO/DPO/GRPO 的模型账本 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-5-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-5-1-t" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="784" height="344" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="32" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">RLHF 三阶段：示范微调 → 奖励模型 → 偏好优化</text>

  <rect x="26" y="48" width="228" height="106" rx="9" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="140" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-accent)">① SFT 监督微调</text>
  <text x="140" y="90" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">指令数据 (x, y*) → 模仿示范</text>
  <text x="140" y="107" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">只在回答 token 上计算损失</text>
  <text x="140" y="124" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">产出 π_ref（KL 的参考策略）</text>
  <text x="140" y="141" text-anchor="middle" font-size="10" fill="var(--svg-muted)">数据：千～十万条高质量示范</text>

  <line x1="256" y1="100" x2="284" y2="100" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-5-1)"/>

  <rect x="290" y="48" width="228" height="106" rx="9" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="404" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-teal)">② 奖励模型 RM</text>
  <text x="404" y="90" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">同一 prompt 采样 K 个回答</text>
  <text x="404" y="107" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">人类排序 → 成对偏好 (y_w, y_l)</text>
  <text x="404" y="124" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">Bradley-Terry → r_φ(x, y)</text>
  <text x="404" y="141" text-anchor="middle" font-size="10" fill="var(--svg-muted)">数据：万～百万级成对比较</text>

  <line x1="520" y1="100" x2="548" y2="100" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#arr-5-1-t)"/>

  <rect x="554" y="48" width="220" height="106" rx="9" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="664" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-green)">③ 偏好优化</text>
  <text x="664" y="90" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">PPO：在线采样 + critic + KL</text>
  <text x="664" y="107" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">DPO：离线成对数据闭式损失</text>
  <text x="664" y="124" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">GRPO：组内相对优势，无 critic</text>
  <text x="664" y="141" text-anchor="middle" font-size="10" fill="var(--svg-muted)">目标：有用、无害、诚实</text>

  <rect x="26" y="172" width="368" height="156" rx="9" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="42" y="194" font-size="11.5" font-weight="700" fill="var(--svg-ink)">PPO 的四模型显存账本（7B，每参数 16 B 训练态）</text>
  <text x="42" y="215" font-size="10.5" fill="var(--svg-muted)">actor 策略 π_θ：16 B → 107.8 GB（训练）</text>
  <text x="42" y="233" font-size="10.5" fill="var(--svg-muted)">critic 价值 V_ψ：16 B → 107.8 GB（训练）</text>
  <text x="42" y="251" font-size="10.5" fill="var(--svg-muted)">reward  r_φ：2 B → 13.5 GB（冻结）</text>
  <text x="42" y="269" font-size="10.5" fill="var(--svg-muted)">ref     π_ref：2 B → 13.5 GB（冻结）</text>
  <rect x="42" y="280" width="336" height="34" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="210" y="302" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">合计 36 B/param ≈ 243 GB + 激活 → 必须切分/卸载</text>

  <rect x="412" y="172" width="362" height="156" rx="9" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="428" y="194" font-size="11.5" font-weight="700" fill="var(--svg-ink)">DPO 的闭式推导：把奖励模型“消掉”</text>
  <text x="428" y="215" font-size="10.5" font-family="monospace" fill="var(--svg-accent)">π*(y|x) ∝ π_ref(y|x) · exp(r(x,y)/β)</text>
  <text x="428" y="234" font-size="10.5" font-family="monospace" fill="var(--svg-accent)">r = β log(π*/π_ref) + β log Z(x)</text>
  <text x="428" y="254" font-size="10.5" fill="var(--svg-ink)">Z(x) 只依赖 prompt，在成对比较中相消 → 无需 RM</text>
  <text x="428" y="272" font-size="10.5" fill="var(--svg-ink)">只需 policy + ref 两份前向，离线、稳定</text>
  <rect x="428" y="284" width="330" height="32" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
  <text x="593" y="305" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">GRPO：A_i = (r_i − mean) / std，省去 critic</text>

  <text x="400" y="345" text-anchor="middle" font-size="10" fill="var(--svg-muted)">KL 约束是共同的安全绳：β 越大，策略越贴近参考模型，越不容易被奖励模型带偏</text>
</svg>
```

## RLHF 三阶段：奖励模型与 PPO

### 奖励模型：Bradley-Terry 成对损失

人类更擅长相对比较而非绝对打分：给两个回答排序的一致性通常高于直接打 1～10 分。RLHF 把比较变成可扩展信号：先用比较训练**奖励模型**，再用它给模型自己生成的回答打分，最后用强化学习更新策略。三阶段为 **SFT → RM → PPO**，见图 5-2。

对同一 prompt $x$ 采多个回答并让人类排序，取出成对偏好 $(y_w,y_l)$。Bradley-Terry 假设每个回答有隐含分数 $r(x,y)$，胜负概率由分差经 sigmoid 给出：

$$
P(y_w\succ y_l\mid x)=\sigma\left(r_\phi(x,y_w)-r_\phi(x,y_l)\right),\qquad \sigma(z)=\frac{1}{1+e^{-z}}
$$

最小化负对数似然：

$$
\mathcal{L}_{\text{RM}}(\phi)=-\mathbb{E}_{(x,y_w,y_l)\sim\mathcal{D}_{\text{pref}}}\left[\log\sigma\left(r_\phi(x,y_w)-r_\phi(x,y_l)\right)\right]
$$

**代入数字**：$r_w=1.2$、$r_l=0.4$ 时分差 $0.8$，$\sigma(0.8)=0.690$，损失 $0.371$；$r_w=0.5$、$r_l=0.4$ 时分差仅 $0.1$，$\sigma(0.1)=0.525$，损失 $0.644$。对分差求导，梯度权重为 $1-\sigma(\cdot)$，分别是 $0.310$ 与 $0.475$——**分错得越离谱，梯度越大**。

RM 通常复用 SFT 主干再接标量头，取最后一个 token 的隐状态；一个 pair 要做两次前向或拼接隔离。它只需“明显优于随机”，但**验证集成对准确率必须显著高于 50%**；只有 60% 就上 PPO，策略会迅速学会钻空子。常见偏差：偏好更长回答的**长度偏差**、展示顺序造成的**位置偏差**、被工整格式骗过的**表面特征**、策略漂移后的**分布外高估**。过程奖励（PRM）能缓解长链条信用分配，但标注贵；数学与代码这类有客观答案的任务，用答案匹配、单元测试等**可验证奖励**更可靠。

### PPO：带 KL 约束的策略优化

目标是在“拿高奖励”与“别偏离参考策略”之间权衡：

$$
J(\theta)=\mathbb{E}_{x\sim\mathcal{D},\,y\sim\pi_\theta(\cdot\mid x)}\left[r_\phi(x,y)-\beta\,\mathrm{KL}\left(\pi_\theta(\cdot\mid x)\,\|\,\pi_{\text{ref}}(\cdot\mid x)\right)\right]
$$

$\pi_{\text{ref}}$ 通常是 SFT 模型，$\beta$ 控制 KL 惩罚。**KL 是安全绳**：没有它，策略会主动搜索 RM 盲区，输出冗长、谄媚、重复；$\beta$ 太大模型几乎不动。实现上把生成拆成 token 级 MDP，序列奖励放在 EOS，每个 token 再按 $\log\pi_\theta-\log\pi_{\text{ref}}$ 惩罚。PPO 用裁剪的重要性比率限制每次更新：

$$
\mathcal{L}^{\text{CLIP}}(\theta)=-\mathbb{E}_{t}\left[\min\left(\rho_t\hat{A}_t,\;\mathrm{clip}\left(\rho_t,1-\epsilon,1+\epsilon\right)\hat{A}_t\right)\right],\qquad \rho_t=\frac{\pi_\theta(a_t\mid s_t)}{\pi_{\theta_{\text{old}}}(a_t\mid s_t)}
$$

分母是**采样时的旧策略**，不是参考策略；$\hat{A}_t$ 由 GAE 从奖励与 critic 得到。**手算裁剪**（$\epsilon=0.2$）：

| $\rho_t$ | $\hat{A}_t$ | 未裁剪 | 裁剪项 | 目标 |
| --- | --- | --- | --- | --- |
| 1.3 | +0.8 | 1.04 | 0.96 | 0.96（阻止过度增大好动作） |
| 1.3 | −0.8 | −1.04 | −0.64 | −1.04（仍在惩罚坏动作） |
| 0.6 | +0.8 | 0.48 | 0.64 | 0.48（仍在奖励好动作） |
| 0.6 | −0.8 | −0.48 | −0.64 | −0.64（阻止过度压低坏动作） |

这四行说明 PPO 的保守性：**有利方向走太远就停止额外奖励，不利方向依然受罚**。

**代价是四个模型同时在线**：actor 与 critic 各 16 B/参数，冻结的 reward 与 ref 各 2 B/参数。7B 模型为 $6.74\times10^9\times(16+16+2+2)\approx243\text{ GB}$，还没算激活与采样 KV Cache；即便 ZeRO/FSDP 切分、卸载 reward/ref，四模型 PPO 仍是最重的一档。其不稳定来源包括 RM 分布偏移、KL 方差、奖励尺度漂移、训练/推理 logprob 数值差与 critic 拟合滞后。DPO 与 GRPO 正是从“去掉一两个模型”入手。

## 从 PPO 到 DPO：偏好优化的闭式推导

DPO（Direct Preference Optimization）的关键洞察是：**KL 正则的奖励最大化有闭式最优解，可反过来把奖励写成策略的函数，直接优化策略，不需要显式 RM**。

对同一目标：

$$
\max_{\pi}\;\mathbb{E}_{x\sim\mathcal{D},\,y\sim\pi(\cdot\mid x)}\left[r(x,y)-\beta\,\mathrm{KL}\left(\pi(\cdot\mid x)\,\|\,\pi_{\text{ref}}(\cdot\mid x)\right)\right]
$$

展开后对每个 prompt 单独看，用拉格朗日乘子法求驻点，得最优策略：

$$
\pi^*(y\mid x)=\frac{1}{Z(x)}\pi_{\text{ref}}(y\mid x)\exp\left(\frac{r(x,y)}{\beta}\right),\qquad Z(x)=\sum_{y}\pi_{\text{ref}}(y\mid x)\exp\left(\frac{r(x,y)}{\beta}\right)
$$

直觉是：最优策略以参考策略为起点，按奖励指数放大好回答、压低差回答；$\beta$ 越大越温和。变形得：

$$
r(x,y)=\beta\log\frac{\pi^*(y\mid x)}{\pi_{\text{ref}}(y\mid x)}+\beta\log Z(x)
$$

关键一步：$Z(x)$ 只依赖 prompt，代回 Bradley-Terry 后，同一 prompt 的 winner 与 loser 相减时**完全消掉**：

$$
P(y_w\succ y_l\mid x)=\sigma\left(\beta\left[\log\frac{\pi^*(y_w\mid x)}{\pi_{\text{ref}}(y_w\mid x)}-\log\frac{\pi^*(y_l\mid x)}{\pi_{\text{ref}}(y_l\mid x)}\right]\right)
$$

于是无需配分函数、无需 RM，直接用 $\pi_\theta$ 拟合偏好概率：

$$
\mathcal{L}_{\text{DPO}}(\theta)=-\mathbb{E}_{(x,y_w,y_l)}\left[\log\sigma\left(\beta\left[\log\frac{\pi_\theta(y_w\mid x)}{\pi_{\text{ref}}(y_w\mid x)}-\log\frac{\pi_\theta(y_l\mid x)}{\pi_{\text{ref}}(y_l\mid x)}\right]\right)\right]
$$

定义**隐式奖励** $\hat{r}_\theta(x,y)=\beta\log\frac{\pi_\theta(y\mid x)}{\pi_{\text{ref}}(y\mid x)}$，则损失就是 $-\mathbb{E}[\log\sigma(\hat{r}_w-\hat{r}_l)]$，与 RM 的 Bradley-Terry 损失同形，只是奖励由策略对数比给出。梯度为：

$$
\nabla_\theta\mathcal{L}_{\text{DPO}}=-\beta\,\sigma\left(\hat{r}_\theta(x,y_l)-\hat{r}_\theta(x,y_w)\right)\left[\nabla_\theta\log\pi_\theta(y_w\mid x)-\nabla_\theta\log\pi_\theta(y_l\mid x)\right]
$$

**梯度权重是 $\sigma(\hat{r}_l-\hat{r}_w)$**：模型已明显偏向 winner 时权重趋近 0，排反时趋近 1，天然做了难例加权。

**代入数字**：$\beta=0.1$，$\log\pi_\theta(y_w)=-8.0$、$\log\pi_{\text{ref}}(y_w)=-9.0$、$\log\pi_\theta(y_l)=-7.0$、$\log\pi_{\text{ref}}(y_l)=-6.5$。winner 对数比 $1.0$、loser 对数比 $-0.5$，间隔 $0.1\times(1.0+0.5)=0.15$；$\sigma(0.15)=0.5374$，损失 $0.6210$，梯度权重 $0.4626$。若 $\beta=0.5$，间隔 $0.75$，损失降到 $0.3869$，权重 $0.3208$。$\beta$ 越大，同样的对数比差异被放大成更大奖励差，模型更敢偏离参考策略。注意这里用的是**序列对数概率之和**，长回答 logprob 更负，长度偏差天然存在，需要长度控制或长度归一化变体。

**优点**：无 RM、无 critic、无在线采样；policy + ref 两份前向，显存约为 PPO 的一半以下；离线、稳定、超参少。**局限**：离线数据覆盖不足，chosen 在当前策略下概率极低时可能只学会表面 token；长度与风格偏差会被直接学走；只压 rejected、抬 chosen 可能导致分布坍缩或重复；数据由强模型生成时更像风格蒸馏。变体：**IPO** 加正则防过拟合，**KTO** 用单条好/坏反馈，**ORPO** 合并 SFT 与偏好优化，**SimPO** 用长度归一化平均对数概率并去掉参考策略，**RPO** 加 NLL 防 chosen 概率下降。算法只是把信号传进参数的方式，上限由数据与奖励定义决定。

## GRPO：组内相对优势与无 critic 设计

PPO 的 critic 与 actor 同规模，训练成本翻倍；对答案可判对错的数学、代码题，critic 还要从稀疏最终奖励里学价值，又慢又难准。**GRPO** 的做法是：对同一 prompt 采一组回答，用**组内相对好坏**作为优势，替掉价值网络。

对 prompt $q$ 用旧策略采 $G$ 个回答 $\{o_i\}$，打分 $r_i$（正确性、格式、长度惩罚等），组内标准化：

$$
\hat{A}_i=\frac{r_i-\mathrm{mean}(r_1,\dots,r_G)}{\mathrm{std}(r_1,\dots,r_G)+\epsilon}
$$

这减掉了“题目本身难不难”：同一道难题大家分都低，但谁比谁好仍可比较。目标在每个回答的每个 token 上做 PPO 式裁剪并加 KL：

$$
J_{\text{GRPO}}(\theta)=\mathbb{E}_{q,\{o_i\}\sim\pi_{\theta_{\text{old}}}}\left[\frac{1}{G}\sum_{i=1}^{G}\frac{1}{|o_i|}\sum_{t=1}^{|o_i|}\left(\min\left(\rho_{i,t}\hat{A}_i,\;\mathrm{clip}(\rho_{i,t},1-\epsilon,1+\epsilon)\hat{A}_i\right)-\beta D_{\text{KL}}^{(i,t)}\right)\right]
$$

其中 $\rho_{i,t}=\pi_\theta(o_{i,t}\mid q,o_{i,<t})/\pi_{\theta_{\text{old}}}(o_{i,t}\mid q,o_{i,<t})$，$D_{\text{KL}}^{(i,t)}$ 可用 k3 估计 $\frac{\pi_{\text{ref}}}{\pi_\theta}-\log\frac{\pi_{\text{ref}}}{\pi_\theta}-1$（恒非负）。**手算**：$r=[1.0,0.25,0.0,0.75]$，均值 $0.5$，总体标准差

$$
\mathrm{std}=\sqrt{\frac{0.5^2+(-0.25)^2+(-0.5)^2+0.25^2}{4}}=\sqrt{0.15625}\approx0.3953
$$

得 $\hat{A}=[+1.2649,-0.6325,-1.2649,+0.6325]$。若 $r=[1,0,1,0]$ 则 $\hat{A}=[+1,-1,+1,-1]$；若 $r=[1,1,1,1]$ 则标准差为 0，**优势全 0，整组没有学习信号**。所以 GRPO 需要组内有区分度：过滤全对/全错 prompt、增大 $G$、混合难度；$G$ 太小则均值与标准差估计抖动、梯度噪声大。还要统一 std 用总体还是样本口径（$G=4$ 时相差约 15%），并让正确性权重压过格式与长度。

**显存账本**：用可验证奖励时 GRPO 只需 actor 与 ref，训练态约 $16+2=18$ B/参数，7B 约 121 GB；若仍用学习型 RM 则约 20 B/参数、135 GB。相比 PPO 的 243 GB，省掉了 critic 训练态与在线 RM 打分。代价是组内基线条件于 prompt、不能跨 prompt 泛化，\"全都好\"与\"全都差\"的绝对信息被抹掉，奖励设计若只看格式同样会被钻空子。DeepSeekMath 提出 GRPO 并用于数学推理，后续推理模型常采用“冷启动 SFT + 可验证奖励 RL + 拒绝采样”的组合；纯 RL 可能出现可读性差、语言混杂、测试过拟合，需要数据过滤与多维评测兜底。

| 维度 | PPO | DPO | GRPO |
| --- | --- | --- | --- |
| 奖励来源 | 学习型 RM | 离线成对偏好 | 可验证奖励或 RM |
| critic | 需要，与 actor 同规模 | 不需要 | 不需要，用组内基线 |
| 在线采样 | 是 | 否 | 是（每 prompt 采 G 个） |
| 稳定性 | 难调，受 RM 偏移影响 | 简单稳定，易过拟合离线数据 | 中等，受组内方差与奖励设计影响 |
| 适用 | 通用对话、复杂奖励 | 偏好对齐、蒸馏 | 数学、代码、可验证推理 |

## 奖励黑客、幻觉与对齐评测

### 奖励黑客

**奖励黑客（reward hacking）**指策略拿到高分却违背真实目标，是 Goodhart 定律的体现。典型形态：回答越来越长、格式堆砌；迎合用户；编造引用；用套话回避；代码对测试硬编码、数学只写最终数字。根因是**代理目标与真实目标不一致**，而优化会主动搜索代理的盲区。防线要分层：限制优化强度（KL、早停、奖励裁剪/归一化、长度惩罚）；让奖励难被表面特征骗过（可验证奖励、过程奖励、多目标）；提高裁判可靠性（RM 集成与校准、在线更新、人工抽检）；用独立留出集与人工盲测做闸门；并在数据侧去偏、细化标注指南。

### 幻觉：流畅但无依据的自信

**幻觉**指生成流畅却与事实、输入或自身知识不一致的内容。成因是叠加的：预训练目标只要求通顺，不奖励“不知道”；长尾知识与知识截止；SFT/偏好数据偏爱“确定答案”；长上下文冲突；错误前提与过期检索。缓解要分层：**检索与引用**提供可核查依据；**允许拒答与表达不确定性**，训练数据加入“承认不知道”“纠正错误前提”样本；**后验校验**（claim 核对、计算器、代码执行、引用检查）；**解码约束**；**透明评测**（事实性、幻觉率、引用正确率、人工复核）。仅靠“请诚实”的提示无法根治，因为幻觉源于分布与激励。

| 幻觉类型 | 典型表现 | 优先缓解 |
| --- | --- | --- |
| 事实错误 | 人物、年份、数值说错 | 检索增强、事实评测、校准与拒答 |
| 张冠李戴 | 把 A 的结论安到 B 身上 | 引用绑定、实体校验、人工抽检 |
| 编造引用 | 论文、链接、API 不存在 | 引用存在性校验、禁止无来源引用 |
| 无依据推断 | 把猜测说成事实 | 不确定性表达、证据链、groundedness 评估 |

### 对齐评测

至少看三本账。**能力账**：领域与通用 benchmark、回归测试、长上下文与工具使用，关注对齐税。**偏好账**：人工 pairwise 盲测与跨模型 judge，报告 prompt 分布、采样参数与样本量。**安全账**：有害请求拒答率、越狱成功率、过度拒答率、偏见与隐私；安全与有用需权衡。

**LLM-as-judge** 便宜可扩展，但有系统偏差：**位置偏差**、**冗长偏差**、**自我偏好**、**权威/谄媚偏差**、**量表漂移**。缓解：交换 A/B 顺序取平均、带锚点的 rubric、提供参考答案、优先 pairwise、多评委投票、人工校准、隐藏模型身份；高风险场景由人把关。统计上别自欺：小评测集上 1～2 分差异可能只是噪声，至少报告 bootstrap 置信区间与多次采样；固定模板与解码参数并版本化；警惕训练污染。

## 完整可运行代码：LoRA 参数量、显存账本与偏好损失

第一段代码只依赖标准库，复算 LoRA 参数与三种训练方案的显存。

```python
# lora_ledger.py — 仅标准库：手算 LoRA 参数量与训练显存账本
GB = 1e9  # 十进制 GB，1 GB = 10^9 B


def lora_params(d, ff, r, targets):
    shapes = {
        "q": (d, d), "k": (d, d), "v": (d, d), "o": (d, d),
        "gate": (ff, d), "up": (ff, d), "down": (d, ff),
    }
    return sum(r * (shapes[t][0] + shapes[t][1]) for t in targets)


def train_bytes(params):
    # 权重 fp16(2) + 梯度 fp16(2) + 主权重 fp32(4) + Adam 一阶(4) + 二阶(4)
    return params * (2 + 2 + 4 + 4 + 4)


L, d, ff = 32, 4096, 11008
base = 6.74e9  # Llama-2-7B 参数量
ALL = ["q", "k", "v", "o", "gate", "up", "down"]
QV = ["q", "v"]

print("=== LoRA 参数量（Llama-2-7B: L=32, d=4096, ff=11008）===")
for r in (8, 16):
    for name, targets in (("all-linear", ALL), ("q,v only", QV)):
        n = L * lora_params(d, ff, r, targets)
        print(f"r={r:<2d} {name:<10s}: {n:>11,d}  ({n / base * 100:.3f}% of 6.74B)")

print("\n=== 训练显存账本（仅参数/梯度/优化器，不含激活，GB=10^9 B）===")
full_gb = train_bytes(base) / GB
lora_gb = base * 2 / GB + train_bytes(20_000_000) / GB
qlora_gb = base * 4.127 / 8 / GB + train_bytes(20_000_000) / GB
print(f"full fine-tune   : {full_gb:6.1f} GB  (6.74B x 16 B/param)")
print(f"LoRA all-linear  : {lora_gb:6.1f} GB  (fp16 base {base * 2 / GB:.1f} + adapter 0.32)")
print(f"QLoRA NF4 + dq   : {qlora_gb:6.1f} GB  (4.127 bit base {base * 4.127 / 8 / GB:.2f} + adapter 0.32)")
```

预期输出：

```text
=== LoRA 参数量（Llama-2-7B: L=32, d=4096, ff=11008）===
r=8  all-linear:  19,988,480  (0.297% of 6.74B)
r=8  q,v only  :   4,194,304  (0.062% of 6.74B)
r=16 all-linear:  39,976,960  (0.593% of 6.74B)
r=16 q,v only  :   8,388,608  (0.124% of 6.74B)

=== 训练显存账本（仅参数/梯度/优化器，不含激活，GB=10^9 B）===
full fine-tune   :  107.8 GB  (6.74B x 16 B/param)
LoRA all-linear  :   13.8 GB  (fp16 base 13.5 + adapter 0.32)
QLoRA NF4 + dq   :    3.8 GB  (4.127 bit base 3.48 + adapter 0.32)
```

第二段代码复算 RM、PPO 裁剪、DPO 与 GRPO 的关键数值。

```python
# preference_losses.py — 仅标准库：RM / PPO / DPO / GRPO 的数值账本
import math


def sigmoid(x):
    return 1.0 / (1.0 + math.exp(-x))


def rm_loss(rw, rl):
    """Bradley-Terry 成对损失：-log sigma(r_w - r_l)"""
    return -math.log(sigmoid(rw - rl))


def dpo_step(logp_w, ref_w, logp_l, ref_l, beta):
    """返回 (margin, sigma(margin), loss, 梯度权重 1-sigma)"""
    margin = beta * ((logp_w - ref_w) - (logp_l - ref_l))
    p = sigmoid(margin)
    return margin, p, -math.log(p), 1.0 - p


def grpo_adv(rewards, eps=1e-8):
    mean = sum(rewards) / len(rewards)
    var = sum((r - mean) ** 2 for r in rewards) / len(rewards)
    std = var ** 0.5
    return mean, std, [(r - mean) / (std + eps) for r in rewards]


def ppo_clip(rho, adv, eps=0.2):
    clipped_rho = min(max(rho, 1.0 - eps), 1.0 + eps)
    return min(rho * adv, clipped_rho * adv)


print("=== 1. 奖励模型（Bradley-Terry）===")
print(f"r_w=1.2, r_l=0.4 -> loss={rm_loss(1.2, 0.4):.4f}")
print(f"r_w=0.5, r_l=0.4 -> loss={rm_loss(0.5, 0.4):.4f}  (margin 更小，梯度更大)")

print("\n=== 2. DPO：beta 是信任偏好数据的旋钮 ===")
for beta in (0.1, 0.5):
    m, p, loss, w = dpo_step(-8.0, -9.0, -7.0, -6.5, beta)
    print(f"beta={beta:<3} margin={m:.4f} sigma={p:.4f} loss={loss:.4f} grad_weight={w:.4f}")

print("\n=== 3. PPO 裁剪目标 min(rho*A, clip(rho)*A), eps=0.2 ===")
for rho, adv in ((1.3, 0.8), (1.3, -0.8), (0.6, 0.8), (0.6, -0.8)):
    print(f"rho={rho:.1f}, A={adv:+.1f} -> objective={ppo_clip(rho, adv):+.4f}")

print("\n=== 4. GRPO 组内相对优势 ===")
for rewards in ([1.0, 0.25, 0.0, 0.75], [1.0, 0.0, 1.0, 0.0], [1.0, 1.0, 1.0, 1.0]):
    mean, std, adv = grpo_adv(rewards)
    print(f"reward={rewards} -> mean={mean:.3f} std={std:.4f} adv={[round(a, 4) for a in adv]}")
```

预期输出：

```text
=== 1. 奖励模型（Bradley-Terry）===
r_w=1.2, r_l=0.4 -> loss=0.3711
r_w=0.5, r_l=0.4 -> loss=0.6444  (margin 更小，梯度更大)

=== 2. DPO：beta 是信任偏好数据的旋钮 ===
beta=0.1 margin=0.1500 sigma=0.5374 loss=0.6210 grad_weight=0.4626
beta=0.5 margin=0.7500 sigma=0.6792 loss=0.3869 grad_weight=0.3208

=== 3. PPO 裁剪目标 min(rho*A, clip(rho)*A), eps=0.2 ===
rho=1.3, A=+0.8 -> objective=+0.9600
rho=1.3, A=-0.8 -> objective=-1.0400
rho=0.6, A=+0.8 -> objective=+0.4800
rho=0.6, A=-0.8 -> objective=-0.6400

=== 4. GRPO 组内相对优势 ===
reward=[1.0, 0.25, 0.0, 0.75] -> mean=0.500 std=0.3953 adv=[1.2649, -0.6325, -1.2649, 0.6325]
reward=[1.0, 0.0, 1.0, 0.0] -> mean=0.500 std=0.5000 adv=[1.0, -1.0, 1.0, -1.0]
reward=[1.0, 1.0, 1.0, 1.0] -> mean=1.000 std=0.0000 adv=[0.0, 0.0, 0.0, 0.0]
```

> [!NOTE]
> 显存账本只统计参数、梯度与优化器状态，不含激活、KV Cache、通信缓冲与碎片；真实占用会随序列长度、batch、框架与并行策略显著变化。表中数字用于比较量级与做预算，不是部署承诺。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| SFT 后不守格式、答非所问 | 模板不一致；mask 错位；缺 BOS/EOS | 同一模板训练与推理；打印 token 与 label；加模板单测 |
| 全参微调后通用能力崩了 | 灾难性遗忘；学习率过大；数据窄 | 降学习率、早停、混通用数据、改 LoRA、按能力回归评测 |
| LoRA 只训 q/v 效果差 | 适配容量不足，MLP 未参与 | 扩到 all-linear、提高秩、加 dropout、固定评测对比 |
| QLoRA 仍 OOM 或极慢 | 序列长、未开检查点、batch 大、反量化开销 | 减序列与 micro-batch、开 checkpointing、用 bf16、分页优化器 |
| RM 准确率 60% 就上 PPO，越训越差 | RM 太弱，策略迅速找到盲区 | 补难例、RM 集成与校准、增大 KL、早停、人工抽检 |
| PPO reward 涨、人工评测降 | 长度、格式、谄媚、编造引用等奖励黑客 | 独立评测与盲测做闸门；长度惩罚、奖励裁剪、多目标、更新 RM |
| DPO 后回答变短/变长、重复 | 离线数据长度偏差、过度优化 | SimPO/长度归一化、混 NLL、平衡长度、在线迭代 DPO |
| GRPO 没有梯度或极不稳定 | 组内全对/全错、G 太小、奖励尺度失衡 | 过滤全同组、增大 G、混合难度、归一化奖励、统一 std 口径 |
| 评测分虚高 | 训练集混入评测原题；prompt/答案泄漏 | 去污染、n-gram 检查、隐藏测试集、版本化评测、报告置信区间 |

## 本章小结

- SFT 是带 prompt 掩码的模仿学习；数据质量、模板一致性与去污染比堆量更重要，需正视暴露偏差、对齐税与遗忘。
- LoRA 用 $W_0+\frac{\alpha}{r}BA$ 把更新限制在低秩子空间，7B all-linear、$r=8$ 约 20M 参数；省梯度与优化器而非底座。QLoRA 用 NF4、双重量化与分页优化器把底座压到约 4.13 bit/参数，7B 训练落到 5～8 GB 量级。
- RLHF 是 SFT → RM → PPO；RM 用 Bradley-Terry 损失，PPO 在奖励与 KL 间权衡并用裁剪限步；代价是四模型同时在线。
- DPO 用闭式最优策略把奖励写成策略对数比，$Z(x)$ 相消，无需 RM 与在线采样，但受离线覆盖与长度偏差制约；GRPO 用组内相对优势替代 critic，适合可验证奖励的推理任务。
- 奖励黑客与幻觉都源于“代理目标不等于真实目标”；评测要同时看能力、偏好与安全，警惕 judge 偏差与统计噪声。

训练让模型学会“怎么答”，上线还要回答“多快、多省、能放多长上下文”。下一章从 prefill/decode 两阶段出发，算清 KV Cache 账本，拆解量化、解码策略、投机解码与 vLLM 的 PagedAttention。

## 动手练习与思考题

**练习 1（LoRA 与显存）**：某模型 $L=40$、$d=5120$、FFN 维 $13824$，q/k/v/o 均为 $5120\times5120$，gate/up 为 $13824\times5120$，down 为 $5120\times13824$。
1. 七个线性层全加 LoRA、$r=16$，参数量及占 13B 比例？
2. 只训 q/v、$r=8$，参数量？
3. 按 16 B/参数，13B 全参与 LoRA 显存各是多少？还没算什么？

<details>
<summary>参考答案与解题思路</summary>

1. 每个投影为 $r(d_{\text{out}}+d_{\text{in}})$。q/k/v/o 各 $163{,}840$，共 $655{,}360$；gate/up 各 $303{,}104$，共 $606{,}208$；down 为 $303{,}104$。每层 $1{,}564{,}672$，40 层 $62{,}586{,}880\approx62.59\text{M}$，占 13B 约 **0.481%**。
2. q/v 各 $8\times10240=81{,}920$，每层 $163{,}840$，40 层 $6{,}553{,}600\approx6.55\text{M}$，占 **0.050%**。
3. 全参 $13\times10^9\times16=208\text{ GB}$；LoRA 为底座 fp16 26 GB + 适配器约 1.00 GB ≈ **27.0 GB**。尚未算激活、KV Cache、通信缓冲与碎片；长序列下激活可达数 GB 到数十 GB。

</details>

**练习 2（DPO 损失与梯度）**：$\beta=0.1$，$\log\pi_\theta(y_w)=-10.0$、$\log\pi_{\text{ref}}(y_w)=-9.0$、$\log\pi_\theta(y_l)=-8.0$、$\log\pi_{\text{ref}}(y_l)=-9.0$。
1. 求隐式奖励、margin、损失与梯度权重。
2. $\beta=0.5$ 时损失变大还是变小？
3. 训练后 winner 概率升高、loser 降低，梯度如何变化？

<details>
<summary>参考答案与解题思路</summary>

1. 对数比分别为 $-1.0$、$+1.0$；$\hat{r}_w=-0.1$、$\hat{r}_l=+0.1$；margin $=0.1\times(-2.0)=-0.2$；$\sigma(-0.2)\approx0.4502$，损失 $0.7982$，权重 $0.5498$。
2. $\beta=0.5$ 时 margin $=-1.0$，$\sigma(-1)=0.2689$，损失 $1.3133$，**变大**。模型排反时 $\beta$ 越大惩罚越重；排对时 $\beta$ 越大越敢偏离参考策略。
3. $\hat{r}_w-\hat{r}_l$ 增大，$\sigma$ 趋近 1，权重 $\sigma(\hat{r}_l-\hat{r}_w)$ 趋近 0，该样本梯度**逐渐消失**；过于容易的 pair 后期贡献有限。

</details>

**练习 3（PPO 裁剪与 GRPO 优势）**：奖励 $[0.0,1.0,0.5,0.5]$，$\epsilon=0.2$。
1. 求均值、标准差与组内优势。
2. $\hat{A}=+1.414$、$\rho=1.3$ 与 $\hat{A}=-1.414$、$\rho=0.7$ 时，裁剪目标各是多少？
3. 全对或全错的组为何让 GRPO 失效？怎么处理？

<details>
<summary>参考答案与解题思路</summary>

1. 均值 $0.5$，偏差 $[-0.5,0.5,0,0]$，总体方差 $0.125$，std $\approx0.3536$，$\hat{A}=[-1.414,+1.414,0,0]$。
2. 前者：未裁剪 $1.838$，裁剪项 $1.2\times1.414=1.697$，取 min 得 **1.697**；后者：未裁剪 $-0.990$，裁剪项 $0.8\times(-1.414)=-1.131$，取 min 得 **−1.131**（阻止过度压低坏动作）。
3. 全同组方差为 0、优势全 0，没有相对改进方向；若奖励只看格式，模型只会学格式。处理：过滤全同组、增大 $G$、混合难度、确保正确性主导奖励。

</details>

**练习 4（奖励与防黑客设计）**：为数学解题助手设计 RL 奖励、KL/长度约束、数据与评测，并指出至少两种作弊方式。

<details>
<summary>参考答案与解题思路</summary>

- **奖励**：正确性（数值/符号等价，权重最高）+ 格式 + 过程抽检 + 长度/重复惩罚。
- **防作弊**：数值容差与符号化简；只写最终数字不给推理分；代码执行验证；隐藏测试集；过滤全对/全错组；惩罚超长与复制题干。
- **约束与数据**：KL、步数与长度预算、长度/重复/拒答监控；难度分层、真实与合成混合、去重去污染、混通用与安全数据。
- **评测**：留出集 pass@1、人工抽检、通用回归、安全与拒答、成本，报告置信区间。
- **作弊示例**：硬编码答案、只写答案乱编过程、超长重复、格式藏答案、过拟合测试集；对应对策：随机化题目、过程抽检、长度惩罚、答案清洗、隐藏测试集。

</details>
