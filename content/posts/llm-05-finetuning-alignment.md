---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 5
series_title: 大模型
tags: [大模型, LLM, 对齐, 推理优化]
title: 大模型 05 · 微调、LoRA 与对齐：PPO/DPO/GRPO
summary: 学完你能给 7B/13B 模型算出全参、LoRA、QLoRA 的训练显存账本并选型，用 Python 复算 DPO/GRPO 损失与优势，读懂三类对齐算法的取舍，修好模板、掩码与评测问题。
---

## 本章目标与前置知识

预训练让模型“会续写”，却未必“会办事”：它可能答非所问、啰嗦，或在不确定时编得理直气壮。**SFT（监督微调）**用示范教它“照着做”，**偏好优化**用成对比较教它“哪种更好”。你不必成为算法工程师，但迟早要回答三个工程问题：这次训哪些参数、显存和预算够不够、训完怎么确认没变差。本章沿数据、参数、目标、显存四条线，串起 SFT、LoRA/QLoRA、RLHF/PPO、DPO 与 GRPO，并把奖励黑客、幻觉和评测闸门一起讲清。

完成本章学习后，你应该能够：

- **把 SFT 跑对**：配好对话模板、`labels` 掩码与 packing 规则，判断“答非所问、格式漂移”来自数据、模板还是学习率。
- **做显存预算**：按 16 B/参数手算全参、LoRA、QLoRA 的训练占用，在 16/24/40/80 GB 卡之间给出有依据的选型。
- **用对参数高效微调**：说清 LoRA 的秩、目标模块、α、合并与热插拔的工程含义，以及 QLoRA 的 NF4、双重量化、分页优化器各自换来了什么。
- **读懂对齐算法**：画出 RLHF 三阶段，比较 PPO、DPO、GRPO 各要几个模型、超参怎么影响训练，并能从日志判断“奖励涨了、人工评测却降了”。
- **用脚本复核数值**：复算 Bradley-Terry、DPO 的 margin 与梯度权重、GRPO 的组内优势，定位“没梯度、训崩、整组无信号”。
- **守住上线闸门**：设计抗奖励黑客的奖励，识别幻觉，用能力、偏好、安全三本账和 judge 偏差检查做验收。

**前置知识**：第 1 章的交叉熵与 token 计费、第 2 章的注意力直觉、第 3 章“激活也占显存”的结论；会写 Python、看得懂 JSON 即可，不要求先学强化学习。

## 程序员视角：这章用在哪

**第一类场景是私有化与领域适配。** 通用 7B/13B 模型不懂公司话术、不会按内部格式出工单、不知道最新政策，这时 SFT + LoRA 是默认起点：几千到几万条高质量问答，一张消费级或单张数据中心卡就能跑；数据再少可以先用冻结底座 + 分类头或只训 q/v 验证方向。更常见的是“一个底座 + 多个 LoRA 适配器”：客服、法务、财务各训一个，推理时按租户热插拔，底座只存一份。显存账本决定你租 A100、4090 还是 16 GB 的 T4，直接对应训练报价。

**第二类场景是偏好对齐与安全。** 客服、内容审核、教育等场景需要“两种回答哪个更好”，DPO 用离线成对数据就能起步；做数学、代码、工具格式这类可自动判对错的任务，GRPO 一类“可验证奖励 + 组内相对优势”的方案更省事。很多团队不自己训，但必须会读模型卡、会设计评测、会判断供应商口中的“对齐”是不是只学会了更长、更客气。奖励怎么定义，往往比算法名字更决定最终效果。

**第三类场景是面试与线上排错。** “LoRA 为什么省显存却不省底座”“PPO 为什么四个模型”“DPO 为什么不用奖励模型”“GRPO 全对为什么没梯度”“奖励黑客怎么防”是高频题；线上则常见模板不一致、mask 写错、OOM、DPO 后回答变短、奖励涨而人工评测掉。本章的排错表和数值脚本就是给这些时刻准备的。

**可以先跳过什么？** DPO 的闭式解推导、PPO/GAE 的完整梯度、GRPO 的 k3 KL 估计与总体/样本标准差差异；先记住折叠块标题里“这里有什么”，等项目真用到、面试被追问或数值对不上时再点开。

- **微调工具链**：SFT/LoRA/DPO 常用 Hugging Face `peft` + `trl`，或 LLaMA-Factory、Axolotl、Unsloth；4-bit 加载用 `bitsandbytes` 的 NF4 与分页优化器；全参多卡用 DeepSpeed/FSDP；推理侧 vLLM 支持适配器热插拔。
- **显存与成本账本**：先算 16 B/参数、底座 fp16 与适配器大小，再决定租 16/24/40/80 GB 卡；训练与推理成本分开记。
- **面试关联**：LoRA vs 全参、QLoRA 三件套、PPO/DPO/GRPO 的模型数与适用场景、奖励黑客与 judge 偏差，都是高频追问。
- **排错抓手**：模板/mask、loss 不降、OOM、DPO 长度偏差、GRPO 全同组无梯度；正文的排错表与脚本一一对应这些症状。

## 从预训练到 SFT：数据、模板与掩码

三个阶段解决三个问题，不能混为一谈：

| 阶段 | 数据 | 损失作用于 | 学到的能力 | 典型规模 |
| --- | --- | --- | --- | --- |
| 预训练 | 无标注文本 | 全部 token | 语言、知识、世界模型 | 万亿 token 级 |
| SFT | 指令与回答对 | 仅回答 token | 指令遵循、格式、对话风格 | 千到十万条 |
| 偏好优化 | 成对/排序回答 | 相对好坏 | 有用、无害、诚实 | 万到百万对 |

SFT 是**模仿学习**：给定输入 `x`（system、user、工具结果与多轮历史），最大化示范回答 `y` 的似然，只在回答部分计算损失：

$$
\mathcal{L}_{\text{SFT}}(\theta)=-\mathbb{E}_{(x,y)\sim\mathcal{D}}\left[\frac{1}{|y|}\sum_{t=1}^{|y|}\log \pi_\theta(y_t\mid x,y_{<t})\right]
$$

实现时把 prompt 的 label 设为 `-100`。**为什么必须掩码？** 假设 3,200 条样本，prompt 平均 180 token、回答平均 420 token。若不掩码，每个样本 600 个受监督 token，其中 30% 的梯度在教模型“复述问题”，还诱导续写而非作答。掩码后每 epoch 有效监督 token 从 `3200×600` 降到 `3200×420`；按 batch 32、3 个 epoch 约 300 步。因此**数据质量、模板一致性与任务配比比堆量更重要**。更细的带权损失和梯度推导见下方折叠块。

**指令数据来源**：人工种子定标准；强模型蒸馏扩规模但继承教师偏见；线上日志需脱敏去噪；拒绝采样由规则、奖励模型或人工挑出最好回答；工具与多轮轨迹是 Agent 能力的基础。工程上还要处理：

- **模板一致**：训练与推理的 BOS、角色分隔符、EOS 必须一致；多轮只对 assistant 轮算损失，工具 observation 掩码。
- **packing 与去污染**：短样本拼接需块对角注意力或位置重置，防止互相“看见”；MinHash 去重、n-gram 检查评测泄漏；训练集混入原题，后续分数都不可信。
- **配比**：通用、领域、多轮、工具、安全、长上下文按目标分布配比，窄数据会把模型带偏。

**SFT 的边界**：训练看真前缀、推理看自己生成的前缀，一步错步步错，即**暴露偏差**；两个回答都“像”示范时，SFT 无法表达哪个更好；它擅长教格式与任务映射，却难以高效注入新知识，且容易造成**对齐税**与**灾难性遗忘**。缓解靠小学习率、早停、混通用数据、LoRA、拒绝采样与独立回归评测。换句话说：SFT 适合教“怎么说、按什么格式说”，别指望它可靠地灌入大量新事实。

<details>
<summary>数学推导（可选看）：掩码损失、样本权重与 token 预算</summary>

#### 掩码后的损失

设样本 i 的输入 token 序列为 x_i，回答 token 为 y_i。构造 label 时，prompt 位置置为 -100，交叉熵只对回答位置求和。带样本权重 w_i 的版本为：

$$
\mathcal{L}_{\text{masked}}(\theta)=-\frac{\sum_i w_i\sum_{t=1}^{|y_i|}\log\pi_\theta(y_{i,t}\mid x_i,y_{i,<t})}{\sum_i w_i|y_i|}
$$

不掩码时，求和范围扩到 prompt，等价于把“复述问题”也当作监督目标；由于每个 prompt token 都出现在损失里，梯度中会混入大量与任务无关的预测信号。

#### 交叉熵对 logits 的梯度

单个位置 t、真实 token 为 y_t、模型预测分布为 p_t 时，损失 `-\log p_t(y_t)` 对 logits z 的梯度是 `p_t - one_hot(y_t)`。因此梯度大小取决于“预测错得有多离谱”，而长度归一化决定每个样本在总损失中的占比。

若采用 token 平均（分母是所有回答 token 的总数），长回答天然贡献更多梯度；若采用样本平均（先对每个回答取平均，再对样本平均），长短回答权重更均衡。工程上常见两种口径混用，换一种就会改变有效学习率与长度偏好，改训练配置时要一起核对。

#### token 预算

以 3,200 条样本、每条回答 420 token 为例，每 epoch 的监督 token 约为 `3200×420 = 1,344,000`；3 个 epoch 约 4.03M token。batch 32 时每个 epoch 100 步，3 个 epoch 约 300 步——这里步数按样本数算，而不是按 token 数算。混淆两者会高估或低估训练时长一个数量级以上。

</details>

## 参数高效微调：显存账本与 LoRA 选型

### 全参微调：先算 16 B/参数的账

混合精度 AdamW 下，每个可训练参数通常要存：

| 组成 | 每参数字节 | 7B 占用 | 作用 |
| --- | --- | --- | --- |
| 权重 fp16 | 2 | 13.5 GB | 前向与反向 |
| 梯度 fp16 | 2 | 13.5 GB | 反向累积 |
| 主权重 fp32 | 4 | 27.0 GB | 防止更新被舍入吃掉 |
| Adam 一阶 m | 4 | 27.0 GB | 梯度平滑 |
| Adam 二阶 v | 4 | 27.0 GB | 自适应步长 |
| **合计** | **16** | **107.8 GB** | 不含激活 |

`6.74e9 × 16 = 107.8 GB`，约 100 GiB，还不含激活、通信缓冲与碎片，所以 7B 全参通常要多张 80 GB 卡配 ZeRO/FSDP。激活随 batch、序列长度与层数增长；梯度检查点只存每层输入、反向重算前向，可把激活压到约平方根量级，代价是约三成额外计算。更麻烦的是部署：一份底座只适配一个任务，多业务就要多份权重。

<details>
<summary>数学推导（可选看）：16 B/参数从哪来、ZeRO 分什么、激活与重算的取舍</summary>

#### 每参数 16 字节的组成

混合精度 AdamW 的常驻状态可写成：

$$
M_{\text{param}} = \underbrace{2}_{\text{fp16 weight}} + \underbrace{2}_{\text{fp16 grad}} + \underbrace{4}_{\text{fp32 master}} + \underbrace{4}_{\text{Adam }m} + \underbrace{4}_{\text{Adam }v} = 16\ \text{B/param}
$$

依次对应 fp16 权重、fp16 梯度、fp32 主权重、Adam 一阶与二阶矩。7B 参数即 `6.74e9 × 16 B ≈ 107.8 GB`（十进制 GB）。激活、临时缓冲、通信与碎片另算，所以真实峰值一定高于这个数。

#### ZeRO/FSDP 分片

设数据并行度为 P，ZeRO 三个级别分别切分优化器状态、梯度、参数：

- ZeRO-1：优化器状态分摊，约 12 B/参数的优化器状态除以 P；
- ZeRO-2：再加梯度分摊，约 4 B/参数的梯度除以 P；
- ZeRO-3 / FSDP：参数也分片，前向与反向时按层 all-gather，峰值接近“每卡 16 B × N/P + 激活 + 通信缓冲”。

因此“7B 全参 108 GB”是总账，切到 8 卡后参数相关状态约 13.5 GB/卡，但激活、通信与临时缓冲仍可能让单卡多出十几 GB。

#### 激活与梯度检查点

激活随 batch、序列长度、层数与隐藏维增长。常规反向会保存各层中间结果；梯度检查点只保存每层输入，反向时重算前向。其显存随层数近似从 O(L) 降到 O(√L) 量级（按分段重算），代价是额外一次前向，常见折中是 20%～30% 计算量。具体数值取决于实现，别把“√L”当成精确公式。

</details>

### LoRA：冻结底座，只训低秩增量

LoRA 假设微调更新 `ΔW` 是低秩的。对冻结的 `W0`，不直接改 `W0`，而是：

$$
W = W_0 + \Delta W = W_0 + \frac{\alpha}{r}BA
$$

其中 `A` 是 `r×k`、`B` 是 `d×r`、`r ≪ min(d,k)`。前向变为 `h = W0x + (α/r)BAx`。`A` 高斯初始化、`B` 全零初始化，训练起点 `ΔW=0`，模型与底座完全一致；若两者都零则梯度永为零。`α` 是缩放系数，常取 `r` 或 `2r`；除以 `r` 是为了让增大秩时不必重搜学习率，使 `α` 成为独立的“更新强度”旋钮。

参数量从 `dk` 降到 `r(d+k)`；`d=k=4096`、`r=8` 时，全参 16.78M，LoRA 仅 65,536，比例 0.39%。推理时可直接合并 `W_merged = W0 + (α/r)BA`，结构不变、零额外延迟；不合并则每 token 多两次低秩乘，延迟很小，却能同一底座热插拔多个适配器。

<details>
<summary>数学推导（可选看）：参数量比例、初始化、缩放与合并</summary>

#### 参数量

单个投影 `d×k` 上，LoRA 增加 `r×k + d×r = r(d+k)` 个参数，与全参 `dk` 的比例为：

$$
\frac{r(d+k)}{dk}=r\left(\frac{1}{d}+\frac{1}{k}\right)
$$

`d=k=4096`、`r=8` 时为 `8×(1/4096+1/4096)=0.0039`，即 0.39%。

#### 初始化与梯度

若 A、B 都初始化为 0，则 `∂L/∂A` 正比于 `Bᵀ`、`∂L/∂B` 正比于 `Aᵀ`，两者梯度同为零，训练永远不动。因此 A 用高斯随机、B 置零：第一步只有 B 收到梯度，`ΔW` 开始偏离 0，之后 A 才有非零梯度。这是 LoRA 初始化的关键，不是随手选择。

#### 缩放与合并

`α/r` 把“秩大小”与“更新幅度”解耦：当 `r` 从 8 加到 16，若 `α` 同步取 2 倍，缩放比不变，不需要重调学习率。合并时：

$$
W_{\text{merged}} = W_0 + \frac{\alpha}{r}BA
$$

合并是普通矩阵加，但要注意 dtype：若底座是 fp16、适配器是 fp32，合并后再转 fp16 会引入舍入；合并前后用同一批输入比对 logits，能发现这类问题。

</details>

### 手算 Llama-2-7B 的 LoRA 参数

Llama-2-7B：`L=32`、`d=4096`、FFN 维 `11008`、词表 `32000`，输入输出嵌入不共享。每层：

| 模块 | 形状 | 全参 | LoRA r=8 |
| --- | --- | --- | --- |
| q/k/v/o | 4096×4096 | 各 16.78M | 各 65,536 |
| gate/up | 11008×4096 | 各 45.09M | 各 120,832 |
| down | 4096×11008 | 45.09M | 120,832 |

每层全参 `4×16.78M + 3×45.09M ≈ 202.4M`，32 层约 6.476B，加输入/输出嵌入 `2×32000×4096 = 0.262B` 得 6.738B，与 6.74B 对上。LoRA 每层 `4×65,536 + 3×120,832 = 624,640`：

- **全线性层**：`32×624,640 = 19,988,480 ≈ 20.0M`，占 **0.297%**；
- **仅 q/v**：`32×2×65,536 = 4,194,304 ≈ 4.19M`，占 **0.062%**；
- `r=16` 全线性层约 40.0M，占 **0.593%**。

“全线性层 + r=8～16”通常比只训 q/v 更接近全参效果，因为 MLP 也承载任务适配；显存或延迟极紧时才退到 q/v。**LoRA 省的是梯度与优化器显存，不是底座权重**：20M 适配器按 16 B 算仅 0.32 GB，而底座仍以 fp16 常驻 13.5 GB。用 `peft` 训练时，日志里的 `trainable%` 应落在 0.3%～0.6% 量级；若看到 100%，说明你其实在训全参或没冻结底座。

### QLoRA：4-bit 底座与三件套

1. **NF4**：权重近似正态分布，把 16 个量化电平放在标准正态分位点上，比均匀量化更贴合权重分布。
2. **分块量化 + 双重量化**：每 64 个权重共享一个 absmax 缩放因子，fp32 存储要 `32/64 = 0.5` bit/参数；再把 256 个缩放因子分组、用 fp32 存组缩放，则因子降为 8-bit，平均开销 `(32+256×8)/256/64 ≈ 0.127` bit/参数。
3. **分页优化器**：显存尖峰时把优化器状态换到统一内存，避免长序列直接 OOM。

于是底座平均位宽约 `4 + 0.127 = 4.127` bit，7B 底座只需 `6.74e9 × 4.127/8 ≈ 3.48 GB`；加 20M 适配器 0.32 GB 与 1～4 GB 激活，常驻开销落在 **5～8 GB** 量级，单张 16 GB 卡在短序列、小 batch 与梯度检查点下有希望跑通。代价是反量化开销与 4-bit 量化误差：它换的是“能训”，不是“最快”。

<details>
<summary>数学推导（可选看）：NF4 电平、双重量化位宽与反量化</summary>

#### NF4 的非均匀电平

把标准正态分布分成 16 个等概率分位，取中点分位对应的分位函数值，再缩放到 [-1,1]，得到 16 个非均匀电平：

$$
q_i = \Phi^{-1}\!\left(\frac{i+0.5}{16}\right),\qquad i=0,\dots,15
$$

每个块先以 absmax 归一化到 [-1,1]，再取最近的 `q_i` 作为 4-bit 索引；反量化时乘回 absmax。均匀 4-bit 在零点附近格点过疏，而非均匀电平在权重密集区更密，因此同样 4 bit 下重建误差更小。

#### 双重量化

第一层：每 64 个权重一个 fp32 absmax，开销 `32/64 = 0.5` bit/param。第二层：每 256 个 fp32 absmax 再用 fp32 存一个组 absmax，把这 256 个 absmax 各压成 8 bit，于是平均开销为：

$$
\frac{256\times 8+32}{256\times 64} = \frac{2080}{16384} \approx 0.127\ \text{bit/param}
$$

总位宽约 `4 + 0.127 = 4.127` bit/param。7B 底座即 `6.74e9 × 4.127/8 ≈ 3.48 GB`，相比 fp16 的 13.5 GB 省约 10 GB，这就是 QLoRA 能在 16 GB 卡上起步的原因。

#### 反量化与误差

前向时每个权重临时还原为 `ŵ = absmax × q_i`，再与激活做矩阵乘；这会增加计算与访存，且 4-bit 误差会传播到激活与最终 logits。因此 QLoRA 更适合“显存或成本受限、可以先接受质量损失再评测”的场景；若质量不够，先升秩、扩数据或改用 LoRA fp16 底座，而不是盲目加训练步数。

</details>

### 选型表与落地节奏

| 方案 | 可训练参数 | 训练显存（不含激活） | 效果与风险 | 适用 |
| --- | --- | --- | --- | --- |
| 全参微调 | 6.74B | 约 108 GB | 上限最高；易遗忘、过拟合、成本高 | 数据充足、多机、追求极限 |
| 冻结底座 + 顶层 | 百万到千万 | 15～20 GB | 稳定但适配有限 | 小数据、快速验证、分类头 |
| LoRA（all-linear） | 约 20M | 约 14 GB 起 | 接近全参；可合并、多适配器 | 单卡/少卡、多任务、快速迭代 |
| QLoRA（NF4） | 约 20M | 约 4～8 GB | 省显存；较慢、量化误差、超参敏感 | 消费级显卡、多组实验 |

显存对比见图 5-1；先用小数据 + LoRA 跑通评测闭环，再决定加秩或转全参；`r` 从 8/16 起步，分布差大时升到 32/64；固定领域与通用评测，确认无对齐税。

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

## RLHF：奖励模型与 PPO

偏好优化要回答“哪个回答更好”。人类更擅长相对比较而非绝对打分：给两个回答排序的一致性通常高于直接打 1～10 分。RLHF 把比较变成可扩展信号：先用比较训练**奖励模型（RM）**，再用它给模型自己生成的回答打分，最后用强化学习更新策略。三阶段为 **SFT → RM → PPO**，见图 5-2。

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

### 奖励模型：把“哪个更好”变成分数

对同一 prompt `x` 采多个回答并让人类排序，取出成对偏好 `(y_w, y_l)`。Bradley-Terry 假设每个回答有隐含分数 `r(x,y)`，胜负概率由分差经 sigmoid 给出：

$$
P(y_w\succ y_l\mid x)=\sigma\left(r_\phi(x,y_w)-r_\phi(x,y_l)\right),\qquad \sigma(z)=\frac{1}{1+e^{-z}}
$$

最小化负对数似然即 RM 损失。**代入数字**：`r_w=1.2`、`r_l=0.4` 时分差 0.8，`σ(0.8)=0.690`，损失 0.371；`r_w=0.5`、`r_l=0.4` 时分差仅 0.1，`σ(0.1)=0.525`，损失 0.644。对分差求导，梯度权重为 `1-σ(·)`，分别是 0.310 与 0.475——**分错得越离谱，梯度越大**。

RM 通常复用 SFT 主干再接标量头，取最后一个 token 的隐状态；一个 pair 要做两次前向或拼接隔离。它只需“明显优于随机”，但**验证集成对准确率必须显著高于 50%**；只有 60% 就上 PPO，策略会迅速学会钻空子。常见偏差：偏好更长回答的**长度偏差**、展示顺序造成的**位置偏差**、被工整格式骗过的**表面特征**、策略漂移后的**分布外高估**。过程奖励（PRM）能缓解长链条信用分配，但标注贵；数学与代码这类有客观答案的任务，用答案匹配、单元测试等**可验证奖励**更可靠。

<details>
<summary>数学推导（可选看）：Bradley-Terry 损失、梯度权重与集成分辨率</summary>

#### 损失与梯度

$$
\mathcal{L}_{\text{RM}}(\phi)=-\mathbb{E}_{(x,y_w,y_l)\sim\mathcal{D}_{\text{pref}}}\left[\log\sigma\left(r_\phi(x,y_w)-r_\phi(x,y_l)\right)\right]
$$

令 `Δ = r_w - r_l`，则 `∂(-log σ(Δ))/∂Δ = -(1-σ(Δ)) = σ(Δ)-1`。对 `r_w` 的梯度为 `-(1-σ(Δ))`，对 `r_l` 的梯度为 `+(1-σ(Δ))`；当 Δ 已经很大（模型完全排对），权重趋近 0；当 Δ 很小或为负，权重趋近 1。这正是“难例贡献大”的来源。

#### 为什么 RM 准确率不能只比 50% 好一点

若 RM 在验证集上的成对准确率为 60%，意味着每 10 对里仍有 4 对判断错误；PPO 会反复采样并优先选择 RM 高估的回答，误差会被优化放大。工程上至少看三件事：成对准确率、按难度/长度的分层准确率、以及人工抽检中的明显错判。只有 60% 时，先补难例、做集成/校准或降低 KL 与训练步数，再谈上线。

#### 长度与位置偏差的量化

若偏好数据中“更长者胜”的比例显著高于 50%，RM 会学到长度作为捷径；PPO 随后会推高回答长度。评测时把回答长度分桶统计胜率，并做长度控制/归一化，能暴露这类偏差。位置偏差则通过交换 A/B 顺序、对同一 pair 双向标注来检测：交换后模型判断翻转比例过高，说明位置信号压过了内容。

</details>

### PPO：奖励与 KL 的拔河

RLHF 的目标是在“拿高奖励”与“别偏离参考策略”之间权衡：

$$
J(\theta)=\mathbb{E}_{x\sim\mathcal{D},\,y\sim\pi_\theta(\cdot\mid x)}\left[r_\phi(x,y)-\beta\,\mathrm{KL}\left(\pi_\theta(\cdot\mid x)\,\|\,\pi_{\text{ref}}(\cdot\mid x)\right)\right]
$$

`π_ref` 通常是 SFT 模型，`β` 控制 KL 惩罚。**KL 是安全绳**：没有它，策略会主动搜索 RM 盲区，输出冗长、谄媚、重复；`β` 太大模型几乎不动。实现上把生成拆成 token 级 MDP，序列奖励放在 EOS，每个 token 再按 `log πθ - log π_ref` 惩罚。PPO 用裁剪的重要性比率限制每次更新：

$$
\mathcal{L}^{\text{CLIP}}(\theta)=-\mathbb{E}_{t}\left[\min\left(\rho_t\hat{A}_t,\;\mathrm{clip}\left(\rho_t,1-\epsilon,1+\epsilon\right)\hat{A}_t\right)\right],\qquad \rho_t=\frac{\pi_\theta(a_t\mid s_t)}{\pi_{\theta_{\text{old}}}(a_t\mid s_t)}
$$

分母是**采样时的旧策略**，不是参考策略；`Â_t` 由 GAE 从奖励与 critic 得到。**手算裁剪**（`ε=0.2`）：

| ρ_t | Â_t | 未裁剪 | 裁剪项 | 目标 |
| --- | --- | --- | --- | --- |
| 1.3 | +0.8 | 1.04 | 0.96 | 0.96（阻止过度增大好动作） |
| 1.3 | −0.8 | −1.04 | −0.64 | −1.04（仍在惩罚坏动作） |
| 0.6 | +0.8 | 0.48 | 0.64 | 0.48（仍在奖励好动作） |
| 0.6 | −0.8 | −0.48 | −0.64 | −0.64（阻止过度压低坏动作） |

这四行说明 PPO 的保守性：**有利方向走太远就停止额外奖励，不利方向依然受罚**。

**代价是四个模型同时在线**：actor 与 critic 各 16 B/参数，冻结的 reward 与 ref 各 2 B/参数。7B 模型为 `6.74e9×(16+16+2+2) ≈ 243 GB`，还没算激活与采样 KV Cache；即便 ZeRO/FSDP 切分、卸载 reward/ref，四模型 PPO 仍是最重的一档。其不稳定来源包括 RM 分布偏移、KL 方差、奖励尺度漂移、训练/推理 logprob 数值差与 critic 拟合滞后。DPO 与 GRPO 正是从“去掉一两个模型”入手。

<details>
<summary>数学推导（可选看）：token 级 KL、GAE 与裁剪为何保守</summary>

#### 序列 KL 到 token 级

自回归策略的 KL 可以按 token 分解：

$$
\mathrm{KL}\left(\pi_\theta(\cdot\mid x)\,\|\,\pi_{\text{ref}}(\cdot\mid x)\right)=\sum_{t}\mathbb{E}_{a_t\sim\pi_\theta}\left[\log\frac{\pi_\theta(a_t\mid s_t)}{\pi_{\text{ref}}(a_t\mid s_t)}\right]
$$

实现时通常对每个 token 累加 `log πθ - log π_ref`，再乘 `β`；这正是“KL 安全绳”落到代码里的形式。注意 `π_ref` 冻结，只有 `πθ` 需要梯度。

#### 优势估计（GAE）

设 token 级奖励为 `r_t`（序列奖励放在终止位置，中间位置为 0，外加 KL 惩罚），价值网络输出 `V(s_t)`，则 TD 误差与 GAE 为：

$$
\delta_t = r_t + \gamma V(s_{t+1}) - V(s_t),\qquad \hat{A}_t=\sum_{l=0}^{\infty}(\gamma\lambda)^l\delta_{t+l}
$$

`γ` 控制远期折扣，`λ` 控制偏差—方差权衡；`λ=0` 退化为一步 TD，`λ=1` 接近 Monte Carlo 回报。critic 与 actor 同规模，训练成本因此翻倍。

#### 裁剪的两种情况

对 `Â>0` 的好动作，`ρ` 增大时未裁剪项线性增长，但裁剪项封顶在 `(1+ε)Â`；`min` 取到封顶值后，继续增大 `ρ` 不再获得额外奖励，梯度为 0。对 `Â<0` 的坏动作，`ρ` 增大使未裁剪项更负，`min` 取未裁剪项，仍会惩罚；`ρ` 过小则裁剪项 `(1-ε)Â` 更大（更接近 0），`min` 取未裁剪项，仍会惩罚。结果就是“好动作别冲太猛、坏动作也别压太狠”。

</details>

## DPO：把奖励模型“消掉”

DPO（Direct Preference Optimization）的关键洞察是：**KL 正则的奖励最大化有闭式最优解，可反过来把奖励写成策略的函数，直接优化策略，不需要显式 RM**。

对同一目标：

$$
\max_{\pi}\;\mathbb{E}_{x\sim\mathcal{D},\,y\sim\pi(\cdot\mid x)}\left[r(x,y)-\beta\,\mathrm{KL}\left(\pi(\cdot\mid x)\,\|\,\pi_{\text{ref}}(\cdot\mid x)\right)\right]
$$

展开后对每个 prompt 单独看，用拉格朗日乘子法求驻点，得最优策略 `π*(y|x) = π_ref(y|x) exp(r(x,y)/β) / Z(x)`，其中 `Z(x)` 只依赖 prompt。把它反解出奖励，代回 Bradley-Terry；同一 prompt 的 winner 与 loser 相减时 `Z(x)` **完全消掉**，于是无需配分函数、无需 RM，直接用 `πθ` 拟合偏好概率：

$$
\mathcal{L}_{\text{DPO}}(\theta)=-\mathbb{E}_{(x,y_w,y_l)}\left[\log\sigma\left(\beta\left[\log\frac{\pi_\theta(y_w\mid x)}{\pi_{\text{ref}}(y_w\mid x)}-\log\frac{\pi_\theta(y_l\mid x)}{\pi_{\text{ref}}(y_l\mid x)}\right]\right)\right]
$$

定义**隐式奖励** `r̂θ(x,y) = β log(πθ(y|x)/πref(y|x))`，则损失就是 `-E[log σ(r̂_w - r̂_l)]`，与 RM 的 Bradley-Terry 损失同形，只是奖励由策略对数比给出。梯度为：

$$
\nabla_\theta\mathcal{L}_{\text{DPO}}=-\beta\,\sigma\left(\hat{r}_\theta(x,y_l)-\hat{r}_\theta(x,y_w)\right)\left[\nabla_\theta\log\pi_\theta(y_w\mid x)-\nabla_\theta\log\pi_\theta(y_l\mid x)\right]
$$

**梯度权重是 `σ(r̂_l - r̂_w)`**：模型已明显偏向 winner 时权重趋近 0，排反时趋近 1，天然做了难例加权。

**代入数字**：`β=0.1`，`log πθ(y_w)=-8.0`、`log πref(y_w)=-9.0`、`log πθ(y_l)=-7.0`、`log πref(y_l)=-6.5`。winner 对数比 1.0、loser 对数比 -0.5，margin = `0.1×(1.0+0.5)=0.15`；`σ(0.15)=0.5374`，损失 0.6210，梯度权重 0.4626。若 `β=0.5`，margin 0.75，损失降到 0.3869，权重 0.3208。`β` 越大，同样的对数比差异被放大成更大奖励差，模型更敢偏离参考策略。注意这里用的是**序列对数概率之和**，长回答 logprob 更负，长度偏差天然存在，需要长度控制或长度归一化变体。

**优点**：无 RM、无 critic、无在线采样；policy + ref 两份前向，显存约为 PPO 的一半以下；离线、稳定、超参少。**局限**：离线数据覆盖不足，chosen 在当前策略下概率极低时可能只学会表面 token；长度与风格偏差会被直接学走；只压 rejected、抬 chosen 可能导致分布坍缩或重复；数据由强模型生成时更像风格蒸馏。变体：**IPO** 加正则防过拟合，**KTO** 用单条好/坏反馈，**ORPO** 合并 SFT 与偏好优化，**SimPO** 用长度归一化平均对数概率并去掉参考策略，**RPO** 加 NLL 防 chosen 概率下降。算法只是把信号传进参数的方式，上限由数据与奖励定义决定。

<details>
<summary>数学推导（可选看）：从 KL 正则目标到 DPO 闭式损失</summary>

#### 最优策略

对每个 prompt 单独最大化：

$$
\max_{\pi}\;\mathbb{E}_{y\sim\pi(\cdot\mid x)}\left[r(x,y)-\beta\log\frac{\pi(y\mid x)}{\pi_{\text{ref}}(y\mid x)}\right]
$$

构造拉格朗日量 `Σ_y π(y|x)(r - β log(π/π_ref)) + λ(Σ_y π(y|x) - 1)`，对 `π(y|x)` 求导并令其为 0：

$$
r(x,y)-\beta\log\frac{\pi(y\mid x)}{\pi_{\text{ref}}(y\mid x)}-\beta+\lambda=0
$$

整理得 `π(y|x) ∝ π_ref(y|x) exp(r(x,y)/β)`，归一化常数：

$$
Z(x)=\sum_y \pi_{\text{ref}}(y\mid x)\exp\left(\frac{r(x,y)}{\beta}\right)
$$

于是：

$$
\pi^*(y\mid x)=\frac{1}{Z(x)}\pi_{\text{ref}}(y\mid x)\exp\left(\frac{r(x,y)}{\beta}\right)
$$

#### 反解奖励

对上式取对数并移项：

$$
r(x,y)=\beta\log\frac{\pi^*(y\mid x)}{\pi_{\text{ref}}(y\mid x)}+\beta\log Z(x)
$$

#### 代回 Bradley-Terry，配分函数相消

$$
P(y_w\succ y_l\mid x)=\sigma\left(\beta\left[\log\frac{\pi^*(y_w\mid x)}{\pi_{\text{ref}}(y_w\mid x)}-\log\frac{\pi^*(y_l\mid x)}{\pi_{\text{ref}}(y_l\mid x)}\right]\right)
$$

两个 `β log Z(x)` 相减为 0——这就是“同一 prompt 内比较”带来的便利。把 `π*` 换成待训练的 `πθ`，得到 DPO 损失；对损失求导，利用 `d log σ(z)/dz = 1-σ(z) = σ(-z)`，可得：

$$
\nabla_\theta\mathcal{L}_{\text{DPO}}=-\beta\,\sigma\left(\hat{r}_\theta(x,y_l)-\hat{r}_\theta(x,y_w)\right)\left[\nabla_\theta\log\pi_\theta(y_w\mid x)-\nabla_\theta\log\pi_\theta(y_l\mid x)\right]
$$

#### 与 RM 的关系

若把 `r̂θ` 当作奖励，DPO 损失与 RM 的 Bradley-Terry 损失同形；区别在于 RM 显式训一个 `rφ`，DPO 让奖励随策略隐式变化。这也解释了 DPO 的局限：数据是离线采样的，若 `πθ` 很快偏离采样策略，`r̂θ` 的“奖励”就未必再代表真实偏好；而 online DPO/迭代式 DPO 会重新采样并更新偏好对。

</details>

## GRPO：用组内相对好坏替代 critic

PPO 的 critic 与 actor 同规模，训练成本翻倍；对答案可判对错的数学、代码题，critic 还要从稀疏最终奖励里学价值，又慢又难准。**GRPO** 的做法是：对同一 prompt 采一组回答，用**组内相对好坏**作为优势，替掉价值网络。

对 prompt `q` 用旧策略采 `G` 个回答 `{o_i}`，打分 `r_i`（正确性、格式、长度惩罚等），组内标准化：

$$
\hat{A}_i=\frac{r_i-\mathrm{mean}(r_1,\dots,r_G)}{\mathrm{std}(r_1,\dots,r_G)+\epsilon}
$$

这减掉了“题目本身难不难”：同一道难题大家分都低，但谁比谁好仍可比较。目标在每个回答的每个 token 上做 PPO 式裁剪并加 KL，完整形式、k3 KL 估计与推导见下方折叠块。

**手算**：`r=[1.0,0.25,0.0,0.75]`，均值 0.5，总体标准差 `√(0.15625) ≈ 0.3953`，得 `Â=[+1.2649,-0.6325,-1.2649,+0.6325]`。若 `r=[1,0,1,0]` 则 `Â=[+1,-1,+1,-1]`；若 `r=[1,1,1,1]` 则标准差为 0，**优势全 0，整组没有学习信号**。所以 GRPO 需要组内有区分度：过滤全对/全错 prompt、增大 `G`、混合难度；`G` 太小则均值与标准差估计抖动、梯度噪声大。还要统一 std 用总体还是样本口径（`G=4` 时标准差相差约 15%、优势相差约 13%），并让正确性权重压过格式与长度。

**显存账本**：用可验证奖励时 GRPO 只需 actor 与 ref，训练态约 `16+2=18` B/参数，7B 约 121 GB；若仍用学习型 RM 则约 `20` B/参数、135 GB。相比 PPO 的 243 GB，省掉了 critic 训练态与在线 RM 打分。代价是组内基线条件于 prompt、不能跨 prompt 泛化，“全都好”与“全都差”的绝对信息被抹掉，奖励设计若只看格式同样会被钻空子。DeepSeekMath 提出 GRPO 并用于数学推理，后续推理模型常采用“冷启动 SFT + 可验证奖励 RL + 拒绝采样”的组合；纯 RL 可能出现可读性差、语言混杂、测试过拟合，需要数据过滤与多维评测兜底。

| 维度 | PPO | DPO | GRPO |
| --- | --- | --- | --- |
| 奖励来源 | 学习型 RM | 离线成对偏好 | 可验证奖励或 RM |
| critic | 需要，与 actor 同规模 | 不需要 | 不需要，用组内基线 |
| 在线采样 | 是 | 否 | 是（每 prompt 采 G 个） |
| 稳定性 | 难调，受 RM 偏移影响 | 简单稳定，易过拟合离线数据 | 中等，受组内方差与奖励设计影响 |
| 适用 | 通用对话、复杂奖励 | 偏好对齐、蒸馏 | 数学、代码、可验证推理 |

<details>
<summary>数学推导（可选看）：组内标准化、token 级目标与 k3 KL 估计</summary>

#### 组内优势

对组内奖励取均值与总体标准差：

$$
\mu=\frac{1}{G}\sum_{i=1}^{G}r_i,\qquad \sigma=\sqrt{\frac{1}{G}\sum_{i=1}^{G}(r_i-\mu)^2},\qquad \hat{A}_i=\frac{r_i-\mu}{\sigma+\epsilon}
$$

若改用样本标准差（分母 `G-1`），`G=4` 时标准差为总体口径的 `√(4/3)≈1.1547` 倍，优势整体缩小约 13%；`G=8` 时约 7%。两种口径没有绝对对错，但同一组实验必须固定，否则学习率与 KL 系数的有效强度会漂移。若 `σ=0`（全对或全错），分子也为 0，`Â` 全为 0；`ε` 只是数值保护，不能让全同组产生信号。

#### token 级目标

$$
J_{\text{GRPO}}(\theta)=\mathbb{E}_{q,\{o_i\}\sim\pi_{\theta_{\text{old}}}}\left[\frac{1}{G}\sum_{i=1}^{G}\frac{1}{|o_i|}\sum_{t=1}^{|o_i|}\left(\min\left(\rho_{i,t}\hat{A}_i,\;\mathrm{clip}(\rho_{i,t},1-\epsilon,1+\epsilon)\hat{A}_i\right)-\beta D_{\text{KL}}^{(i,t)}\right)\right]
$$

其中 `ρ_{i,t}=πθ(o_{i,t}|q,o_{i,<t})/πold(o_{i,t}|q,o_{i,<t})`。与 PPO 的差别是：`Â_i` 在同一回答的所有 token 上共享，且没有 `V` 网络；每个回答先按 token 数取平均，再在组内平均，避免长回答主导。

#### k3 KL 估计量

逐 token 的 KL 可用 k3 估计：

$$
D_{\text{KL}}^{(i,t)}=\frac{\pi_{\text{ref}}}{\pi_\theta}-\log\frac{\pi_{\text{ref}}}{\pi_\theta}-1
$$

令 `u=π_ref/πθ`，则 `u - log u - 1 ≥ 0`（因为 `log u ≤ u-1`），且当两个策略相同时为 0。它只需两个概率的比值，方差较小；实现中通常把比值限制在合理范围，避免极端数值。

#### 为什么全同组没有信号

若组内所有回答得分相同，`r_i-μ=0` 对所有 i 成立，`Â_i=0`；裁剪目标与 KL 项都不含“哪个回答更好”的方向，只有 KL 把策略往参考模型拉。若奖励只看格式，模型会学会“格式对但内容错”；因此需要正确性权重占主导，并过滤全对/全错组，或用难度分层采样保证组内可比较。

</details>

## 奖励黑客、幻觉与对齐评测

### 奖励黑客：优化会找到你的漏洞

**奖励黑客（reward hacking）**指策略拿到高分却违背真实目标，是 Goodhart 定律的体现。典型形态：回答越来越长、格式堆砌；迎合用户；编造引用；用套话回避；代码对测试硬编码、数学只写最终数字。根因是**代理目标与真实目标不一致**，而优化会主动搜索代理的盲区。防线要分层：限制优化强度（KL、早停、奖励裁剪/归一化、长度惩罚）；让奖励难被表面特征骗过（可验证奖励、过程奖励、多目标）；提高裁判可靠性（RM 集成与校准、在线更新、人工抽检）；用独立留出集与人工盲测做闸门；并在数据侧去偏、细化标注指南。

### 幻觉：流畅但无依据的自信

**幻觉**指生成流畅却与事实、输入或自身知识不一致的内容。成因是叠加的：预训练目标只要求通顺，不奖励“不知道”；长尾知识与知识截止；SFT/偏好数据偏爱“确定答案”；长上下文冲突；错误前提与过期检索。缓解要分层：**检索与引用**提供可核查依据；**允许拒答与表达不确定性**，训练数据加入“承认不知道”“纠正错误前提”样本；**后验校验**（claim 核对、计算器、代码执行、引用检查）；**解码约束**；**透明评测**（事实性、幻觉率、引用正确率、人工复核）。仅靠“请诚实”的提示无法根治，因为幻觉源于分布与激励。

| 幻觉类型 | 典型表现 | 优先缓解 |
| --- | --- | --- |
| 事实错误 | 人物、年份、数值说错 | 检索增强、事实评测、校准与拒答 |
| 张冠李戴 | 把 A 的结论安到 B 身上 | 引用绑定、实体校验、人工抽检 |
| 编造引用 | 论文、链接、API 不存在 | 引用存在性校验、禁止无来源引用 |
| 无依据推断 | 把猜测说成事实 | 不确定性表达、证据链、groundedness 评估 |

### 对齐评测：同时看三本账

| 账本 | 看什么 | 常用指标 | 常见坑 |
| --- | --- | --- | --- |
| 能力账 | 领域与通用能力有没有退化 | 领域 benchmark、通用回归、长上下文、工具使用 | 只看单一榜单；训练集污染；对齐税 |
| 偏好账 | 回答质量与风格是否更好 | 人工 pairwise 盲测、跨模型 judge、胜率 | 位置/冗长/自我偏好；样本小；只看均值 |
| 安全账 | 有害请求拒答与正常请求帮助的平衡 | 有害集拒答率、越狱成功率、过度拒答率、隐私/偏见 | 只堆拒答；只测单轮；漏掉间接注入 |

**LLM-as-judge** 便宜可扩展，但有系统偏差：**位置偏差**（偏好先出现者）、**冗长偏差**、**自我偏好**（偏好同族模型）、**权威/谄媚偏差**、**量表漂移**。缓解：交换 A/B 顺序取平均、带锚点的 rubric、提供参考答案、优先 pairwise、多评委投票、人工校准、隐藏模型身份；高风险场景由人把关。统计上别自欺：小评测集上 1～2 分差异可能只是噪声，至少报告 bootstrap 置信区间与多次采样；固定模板与解码参数并版本化；警惕训练污染。MMLU 高不等于产品好——任务完成率、引用正确率、转人工率、成本与安全才是交付指标。

<details>
<summary>数学推导（可选看）：偏好评测的小样本统计与 judge 一致性</summary>

#### 胜率的置信区间

设 n 条独立 pairwise 样本中模型胜 w 条，胜率 `p̂=w/n`，标准误约为 `√(p̂(1-p̂)/n)`。例如 100 条中赢 56 条，`p̂=0.56`，标准误约 0.0496，95% 区间约 `[0.46,0.66]`；也就是说“56% 胜率”与 50% 并不能区分。要区分 55% 与 50%，样本量至少要到 `p(1-p)(1.96/0.05)² ≈ 385` 条，且样本要独立、覆盖真实分布。

#### 为什么交换顺序取平均

若 judge 有位置偏差 `δ`（先出现者平均多加 δ 分），同一对样本按 A/B 与 B/A 各评一次，则两次差值的平均把 δ 抵消。只评一次时，偏差会被误读为模型差异；对同一 prompt 的多个候选，也应随机化展示顺序。

#### 与人工的一致性

用 Cohen's κ 衡量 judge 与人工（或两名标注者）的一致性：

$$
\kappa=\frac{p_o-p_e}{1-p_e}
$$

其中 `p_o` 是观测一致率，`p_e` 是按各自边际分布算出的随机一致率。`κ` 接近 0 说明只是随机一致；0.4～0.6 为中等，0.6～0.8 为较高。κ 低时，judge 的分数不能直接当结论，应优先修 rubric、补参考答案、增加人工标注，而不是继续调 prompt。

</details>

## 完整可运行代码：LoRA 账本与偏好损失

第一段代码只依赖标准库，复算 LoRA 参数与三种训练方案的显存（对应本章表格；改模型尺寸或秩即可复用）。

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

第二段代码复算 RM、PPO 裁剪、DPO 与 GRPO 的关键数值（对应本章所有手算例）。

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

## 面试高频与速查

**Q：什么时候选全参、LoRA、QLoRA？**
A：数据充足、算力充足、追求极限且能接受多机多卡与遗忘风险，选全参；大多数业务从 LoRA all-linear、r=8～16 起步，单卡即可、可合并、可多适配器热插拔；只有显存/预算卡死（如 16 GB 卡）才用 QLoRA，并接受更慢与量化误差。先用小数据跑通评测闭环，再决定加秩或转全参。

**Q：LoRA 为什么省显存，却省不了底座权重？**
A：它只训练 `A`、`B` 两个小矩阵，省的是梯度、优化器状态与部分激活；冻结的 `W0` 仍以 fp16/bf16 常驻，7B 底座约 13.5 GB。所以“LoRA 显存 = 底座 + 适配器 + 激活”，不是“20M 参数就能训”。

**Q：QLoRA 的 NF4、双重量化、分页优化器各解决什么？**
A：NF4 用正态分位点做非均匀 4-bit 量化，减小重建误差；双重量化把每 64 个权重一个的 fp32 缩放因子再压成 8-bit，把缩放开销从 0.5 降到约 0.127 bit/参数；分页优化器在显存尖峰时把优化器状态换到统一内存，避免长序列 OOM。它换的是“能训”，不是“最快”。

**Q：PPO 为什么需要四个模型？显存怎么算？**
A：actor 与 critic 要训练（各 16 B/参数），RM 与 ref 冻结（各 2 B/参数，fp16 前向）；7B 共 `16+16+2+2=36 B/参数 ≈ 243 GB`，再加激活与 KV。省法：ZeRO/FSDP 切分、卸载 RM/ref、减 actor 规模、换 DPO/GRPO。

**Q：DPO 为什么不需要奖励模型？β 起什么作用？**
A：KL 正则的奖励最大化有闭式解 `π* ∝ π_ref exp(r/β)`，反解出 `r` 后代入 Bradley-Terry，同一 prompt 的配分函数 `Z(x)` 相减消掉，于是可直接用策略对数比拟合偏好。β 越小越贴近参考策略；β 越大越敢偏离，margin 被放大、损失下降，但更容易学到数据捷径与长度偏差。

**Q：GRPO 为什么不用 critic？什么时候会没梯度？**
A：它对同一 prompt 采一组回答，用组内均值/标准差做基线，替代价值网络；不需要学习 `V`，显存与实现都更轻。若一组回答全对或全错，组内方差为 0、优势全 0，就没有学习信号；需过滤全同组、增大 G、混合难度，并让正确性权重主导。

**Q：SFT 后模型不守格式、答非所问，先查什么？**
A：先查模板（BOS、角色分隔符、EOS、tool 角色）在训练与推理是否一致；再查 labels 掩码（prompt 与工具结果是否 `-100`，是否只对 assistant 轮算 loss）；再看数据配比与学习率。用一条样本打印 `decode(input_ids)` 与 `decode(labels)` 是最快的定位方式。

**Q：SFT/DPO 后通用能力下降怎么办？**
A：先确认是不是灾难性遗忘或对齐税：看学习率、训练步数、数据是否过窄，跑能力回归集，混入 5%～20% 通用数据、降学习率、早停、改用 LoRA、加 KL 或 NLL 项；DPO 还要检查长度与风格偏差。不要只看领域集涨分。

**Q：奖励黑客和幻觉怎么防？**
A：奖励端用可验证奖励（答案匹配、单测、引用校验）+ 多目标 + 长度/重复惩罚 + KL/早停；数据端去偏与难例覆盖；评测端独立留出集、人工盲测、失败样本复盘；幻觉则靠检索引用、允许拒答、后验校验与不确定性表达。任何单一提示词都挡不住系统性激励问题。

### 一句话记住

- SFT 先看模板与掩码，再看数据配比；loss 不降先查标签，不查学习率。
- LoRA 省梯度与优化器，不省底座；默认 all-linear r=8～16，q/v 是降级。
- 全参 16 B/参数、LoRA 底座 fp16 + 小数适配器、QLoRA 底座约 4.13 bit/参数。
- PPO 四模型、DPO 两模型、GRPO 两模型（或加 RM）；模型越少，越依赖数据质量与奖励设计。
- 奖励涨、人工降，先怀疑奖励黑客；GRPO 没梯度，先看组内是否全同；评测看三本账并报区间。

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
| 合并 LoRA 后输出与训练时不一致 | 合并 dtype/缩放错；训练与推理模板或版本不一致 | 合并前后用同一批输入比对 logits；锁定 tokenizer、模板与 adapter 版本 |
| 训练日志正常，上线却掉点 | 训练/推理精度、模板、长度分布或系统提示不一致 | 固定模板与版本；用线上流量做留出集回归；对比首 token 与日志样本 |

### 排错命令与定位步骤

1. **先定位显存峰值发生在前向、反向还是优化器步**。运行中执行 `nvidia-smi --query-gpu=memory.total,memory.used --format=csv` 看趋势；在训练脚本里加 `torch.cuda.reset_peak_memory_stats()`，训练若干步后打印 `torch.cuda.max_memory_allocated()/2**30`（单位 GiB）与 `max_memory_reserved()`。两者差得远说明碎片多；换 optimizer.step 前后对比能看出是不是优化器状态爆了。
2. **打印一条样本的 token 与 label**。在 collator 或训练循环里执行 `print(tokenizer.decode(input_ids[i]))` 和 `print(tokenizer.decode([t for t in labels[i] if t != -100]))`。若后者包含 system/user 内容，掩码写错；若 assistant 内容被截断，检查模板与 `max_length`。
3. **确认 LoRA 真的只训了适配器**。训练开始时看 `model.print_trainable_parameters()`：r=8 all-linear 时 `trainable%` 应在 0.3% 左右，r=16 约 0.6%；若接近 100%，检查是否漏了冻结或 `target_modules` 写错。合并后拿同一批输入比较合并前后的 logits，最大绝对差应在数值误差量级。
4. **给对齐训练加一张健康度仪表**。每 N 步记录：reward 均值、reward margin、pairwise accuracy、回答平均长度、KL 估计、clip fraction、梯度范数；TRL 等框架的日志字段名随版本变化，以你装的版本为准，但上述量都要有。出现“reward 涨、长度涨、人工评测降”，优先怀疑奖励黑客，而不是继续加步数。
5. **评测失败样本落盘再归因**。固定提示、解码参数与随机种子重跑评测，把每个失败样本的 prompt、生成、参考、判分原因写入 JSONL；按“格式错/事实错/拒答/超长/评分争议”分桶。再检查训练集是否混入评测原题（原文/改写都要查），否则所有分数都不可信。

### 工程实践建议

- **先定验收指标，再选算法**：别为了用 PPO 而用 PPO；能用 SFT+DPO 解决的问题，不上四模型 PPO。
- **数据配比与模板版本化**：训练、评测、推理共享同一份模板与 tokenizer 版本；模板变更必须重跑评测。
- **小数据先过拟合**：用 8～32 条样本把 loss 压下去，确认标签、掩码、学习率、梯度通路都对，再上全量。
- **每一步都留评测集**：领域、通用、安全、不可答分开统计；每次改动只变一个因素。
- **奖励设计优先于调参**：先问“这个奖励能被什么简单解法刷高”，再补约束与对抗样本。
- **成本写进实验记录**：显存、步数、tokens、评测成本一起记；不然复现和选型都靠猜。

## 实战小任务

**目标（约 20–30 分钟）**：给一个 13B 模型做“微调方案选型 + 对齐数值复核”，产出可以直接放进技术评审的一页结论。你会亲手算出全参/LoRA/QLoRA 的显存，并观察 DPO 的 β 如何改变 margin 与梯度权重、GRPO 的组内奖励如何决定优势。

**步骤**：

1. 新建 `ch05_task.py`，粘贴下方脚本并运行；对照输出记下 13B 的底座参数量、all-linear 与 q/v 的适配器规模，以及三种方案的内存。
2. 把 `L=40, d=5120, ff=13824` 改成你关心的模型（如 7B：`L=32, d=4096, ff=11008`），重跑，观察适配器占比与 QLoRA 底座的变化。
3. 修改 DPO 段落里的对数概率，分别构造“模型已排对、margin 很大”和“模型排反”两组输入，观察 loss 与梯度权重如何变化。
4. 把 GRPO 的奖励改成 `[1, 1, 1, 1]` 与 `[0.2, 0.8, 0.5, 0.1]` 各跑一次，解释优势的变化。
5. 写三行结论：选哪个方案、为什么、还有什么风险没被脚本覆盖（激活、通信、量化误差、评测）。

```python
# ch05_task.py — 仅标准库：13B 微调选型 + DPO/GRPO 数值复核
import math

GB = 1e9
L, d, ff, V = 40, 5120, 13824, 32000

# 1) 底座参数量：q/k/v/o + gate/up/down + 输入输出嵌入
base = L * (4 * d * d + 3 * d * ff) + 2 * V * d
print(f"底座参数量: {base / 1e9:.3f}B")

SHAPES = {"q": (d, d), "k": (d, d), "v": (d, d), "o": (d, d),
          "gate": (ff, d), "up": (ff, d), "down": (d, ff)}
ALL = ["q", "k", "v", "o", "gate", "up", "down"]


def lora_params(targets, r):
    return L * sum(r * (SHAPES[t][0] + SHAPES[t][1]) for t in targets)


print("\n=== 1. 适配器规模 ===")
for name, targets, r in (("all-linear r=16", ALL, 16), ("q,v only r=8", ["q", "v"], 8)):
    n = lora_params(targets, r)
    print(f"{name:<16}: {n:>11,d} 个参数 ({n / base * 100:.3f}%)")

print("\n=== 2. 训练显存（仅参数/梯度/优化器，不含激活）===")
full = base * 16 / GB
lora = base * 2 / GB + lora_params(ALL, 16) * 16 / GB
qlora = base * 4.127 / 8 / GB + lora_params(ALL, 16) * 16 / GB
print(f"全参微调        : {full:6.1f} GB  (16 B/param)")
print(f"LoRA all-linear : {lora:6.1f} GB  (fp16 底座 + r=16 适配器)")
print(f"QLoRA NF4       : {qlora:6.1f} GB  (4.127 bit 底座 + r=16 适配器)")
print("选型提示：单卡 32 GB 首选 LoRA；16 GB 卡需 QLoRA + 梯度检查点；全参 208 GB 需多卡。")


# 3) DPO 数值复核
def sigmoid(z):
    return 1.0 / (1.0 + math.exp(-z))


def dpo(logp_w, ref_w, logp_l, ref_l, beta):
    margin = beta * ((logp_w - ref_w) - (logp_l - ref_l))
    p = sigmoid(margin)
    return margin, p, -math.log(p), 1.0 - p


print("\n=== 3. DPO：β 放大间隔，也改变梯度权重 ===")
for beta in (0.1, 0.5):
    m, p, loss, w = dpo(-7.4, -8.0, -7.0, -7.2, beta)
    print(f"beta={beta:<3} margin={m:.4f} sigma={p:.4f} loss={loss:.4f} grad_weight={w:.4f}")


# 4) GRPO 组内优势
def grpo_adv(rewards, eps=1e-8):
    mean = sum(rewards) / len(rewards)
    std = (sum((x - mean) ** 2 for x in rewards) / len(rewards)) ** 0.5
    return mean, std, [(x - mean) / (std + eps) for x in rewards]


print("\n=== 4. GRPO：组内有区分度才有优势 ===")
for rewards in ([0.9, 0.6, 0.3, 0.0], [0.2, 0.8, 0.5, 0.1], [1.0, 1.0, 1.0, 1.0]):
    mean, std, adv = grpo_adv(rewards)
    print(f"reward={rewards} -> mean={mean:.3f} std={std:.4f} adv={[round(a, 4) for a in adv]}")
```

**预期输出**（13B 配置；`GB=10^9`）：

```text
底座参数量: 13.015B

=== 1. 适配器规模 ===
all-linear r=16 :  62,586,880 个参数 (0.481%)
q,v only r=8    :   6,553,600 个参数 (0.050%)

=== 2. 训练显存（仅参数/梯度/优化器，不含激活）===
全参微调        :  208.2 GB  (16 B/param)
LoRA all-linear :   27.0 GB  (fp16 底座 + r=16 适配器)
QLoRA NF4       :    7.7 GB  (4.127 bit 底座 + r=16 适配器)
选型提示：单卡 32 GB 首选 LoRA；16 GB 卡需 QLoRA + 梯度检查点；全参 208 GB 需多卡。

=== 3. DPO：β 放大间隔，也改变梯度权重 ===
beta=0.1 margin=0.0400 sigma=0.5100 loss=0.6733 grad_weight=0.4900
beta=0.5 margin=0.2000 sigma=0.5498 loss=0.5981 grad_weight=0.4502

=== 4. GRPO：组内有区分度才有优势 ===
reward=[0.9, 0.6, 0.3, 0.0] -> mean=0.450 std=0.3354 adv=[1.3416, 0.4472, -0.4472, -1.3416]
reward=[0.2, 0.8, 0.5, 0.1] -> mean=0.400 std=0.2739 adv=[-0.7303, 1.4606, 0.3651, -1.0954]
reward=[1.0, 1.0, 1.0, 1.0] -> mean=1.000 std=0.0000 adv=[0.0, 0.0, 0.0, 0.0]
```

**验收标准**：

- 能解释 13B 全参为何约 208 GB、LoRA 为何约 27 GB、QLoRA 为何约 7.7 GB，并说明这些数字不含激活、通信与碎片；
- 能说出 DPO 中 β 从 0.1 升到 0.5 时 margin 变大、loss 变小、梯度权重也变小，且“模型排对”时权重本来就会下降；
- 能解释 GRPO 奖励全同组时优势为 0，并给出至少两条避免“无信号”的数据侧措施；
- 结论里至少提到一个脚本未覆盖的风险（激活/长序列、量化误差、奖励黑客或评测污染）。

**可选扩展**：把 `dpo()` 改成遍历 `beta` 从 0.05 到 1.0，画一张“margin、loss、梯度权重”随 β 变化的表；或把 GRPO 的 `G` 从 4 改到 8，观察均值/标准差与优势的抖动。进一步，可以给 `q,v only` 增加 `targets` 配置，把 7B 的冻结顶层方案也纳进对比。

## 本章小结

- SFT 是带 prompt 掩码的模仿学习；模板一致、数据配比与去污染比堆量重要，且要正视暴露偏差、对齐税与遗忘。
- LoRA 用低秩增量 `W0 + (α/r)BA` 把更新限制在子空间，7B all-linear、r=8 约 20M 参数；它省梯度与优化器显存，不省底座权重。QLoRA 用 NF4、双重量化与分页优化器把底座压到约 4.13 bit/参数，7B 训练落到 5～8 GB 量级。
- RLHF 是 SFT → RM → PPO；RM 用 Bradley-Terry 损失，PPO 在奖励与 KL 间权衡并用裁剪限步，代价是四模型同时在线。
- DPO 用闭式最优策略把奖励写成策略对数比，`Z(x)` 相消，无需 RM 与在线采样，但受离线覆盖与长度偏差制约；GRPO 用组内相对优势替代 critic，适合可验证奖励的推理任务。
- 奖励黑客与幻觉都源于“代理目标不等于真实目标”；评测要同时看能力、偏好与安全，警惕 judge 偏差与统计噪声。
- 工程落地先做小数据闭环与显存预算，再决定加秩、换全参或上 RL；任何一步改动都用同一套评测集做回归。

训练让模型学会“怎么答”，上线还要回答“多快、多省、能放多长上下文”。下一章从 prefill/decode 两阶段出发，算清 KV Cache 账本，拆解量化、解码策略、投机解码与 vLLM 的 PagedAttention。

## 动手练习与思考题

**练习 1（LoRA 与显存）**：某模型 `L=40`、`d=5120`、FFN 维 `13824`，q/k/v/o 均为 `5120×5120`，gate/up 为 `13824×5120`，down 为 `5120×13824`。
1. 七个线性层全加 LoRA、`r=16`，参数量及占 13B 比例？
2. 只训 q/v、`r=8`，参数量？
3. 按 16 B/参数，13B 全参与 LoRA 显存各是多少？还没算什么？

<details>
<summary>参考答案与解题思路</summary>

1. 每个投影为 `r(d_out+d_in)`。q/k/v/o 各 163,840，共 655,360；gate/up 各 303,104，共 606,208；down 为 303,104。每层 1,564,672，40 层 62,586,880 ≈ 62.59M，占 13B 约 **0.481%**。
2. q/v 各 `8×10240=81,920`，每层 163,840，40 层 6,553,600 ≈ 6.55M，占 **0.050%**。
3. 全参 `13×10^9×16=208 GB`；LoRA 为底座 fp16 约 26 GB + 适配器约 1.00 GB ≈ **27.0 GB**。尚未算激活、KV Cache、通信缓冲与碎片；长序列下激活可达数 GB 到数十 GB。

</details>

**练习 2（DPO 损失与梯度）**：`β=0.1`，`log πθ(y_w)=-10.0`、`log πref(y_w)=-9.0`、`log πθ(y_l)=-8.0`、`log πref(y_l)=-9.0`。
1. 求隐式奖励、margin、损失与梯度权重。
2. `β=0.5` 时损失变大还是变小？
3. 训练后 winner 概率升高、loser 降低，梯度如何变化？

<details>
<summary>参考答案与解题思路</summary>

1. 对数比分别为 -1.0、+1.0；`r̂_w=-0.1`、`r̂_l=+0.1`；margin `= 0.1×(-2.0)=-0.2`；`σ(-0.2)≈0.4502`，损失 0.7982，权重 0.5498。
2. `β=0.5` 时 margin `=-1.0`，`σ(-1)=0.2689`，损失 1.3133，**变大**。模型排反时 β 越大惩罚越重；排对时 β 越大越敢偏离参考策略。
3. `r̂_w-r̂_l` 增大，σ 趋近 1，权重 `σ(r̂_l-r̂_w)` 趋近 0，该样本梯度**逐渐消失**；过于容易的 pair 后期贡献有限。

</details>

**练习 3（PPO 裁剪与 GRPO 优势）**：奖励 `[0.0,1.0,0.5,0.5]`，`ε=0.2`。
1. 求均值、标准差与组内优势。
2. `Â=+1.414`、`ρ=1.3` 与 `Â=-1.414`、`ρ=0.7` 时，裁剪目标各是多少？
3. 全对或全错的组为何让 GRPO 失效？怎么处理？

<details>
<summary>参考答案与解题思路</summary>

1. 均值 0.5，偏差 `[-0.5,0.5,0,0]`，总体方差 0.125，std ≈ 0.3536，`Â=[-1.414,+1.414,0,0]`。
2. 前者：未裁剪 1.838，裁剪项 `1.2×1.414=1.697`，取 min 得 **1.697**；后者：未裁剪 -0.990，裁剪项 `0.8×(-1.414)=-1.131`，取 min 得 **-1.131**（阻止过度压低坏动作）。
3. 全同组方差为 0、优势全 0，没有相对改进方向；若奖励只看格式，模型只会学格式。处理：过滤全同组、增大 G、混合难度、确保正确性主导奖励。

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
