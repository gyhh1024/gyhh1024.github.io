---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 4
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 04 · 预训练、Scaling Laws 与分布式并行
summary: 学完能估算预训练要多少卡时与租金，读懂规模缩放律、显存切分与四种并行策略；附损失尖峰排查、预算脚本与面试速答，训练选型不再拍脑袋。
---

## 本章目标与前置知识

前三章回答了“模型长什么样”；本章回答“怎样把它训出来”。预训练是算力、数据与系统工程的联合优化：目标函数决定学会什么，数据决定上限，缩放律决定给定算力下造多大模型、喂多少 token，并行与显存决定能否落地，稳定性决定能否跑完。

读完本章你应当能够：

- 说清 CLM、MLM、去噪三种目标的差异与数据管线五道工序，知道去重、配比、合成数据与去污染为什么决定模型上限。
- 用 `C ≈ 6ND` 与 Chinchilla 拟合式估算训练算力，换算 GPU-hours、训练天数与租金，并解释“20 token/参数”与“过度训练”各自适用什么场景。
- 读懂 ZeRO-1/2/3 与 FSDP 的 16P 账本，按模型参数量与卡数手算每卡显存，判断哪一档能放进 80 GiB 卡。
- 区分 DP、TP、PP、SP 切什么、通信什么、瓶颈在哪，会算流水线气泡并给出 3D 并行配置。
- 诊断 loss spike、梯度爆炸与 fp16 溢出，用 warmup、梯度裁剪、bf16、z-loss 等组合处理，并知道什么时候回滚。
- 解释 FlashAttention 的在线 softmax 与 IO 优化，明确它不减少 FLOPs、不改变 KV Cache。
- 面试能答：Scaling Laws、Chinchilla、ZeRO、DP/TP/PP/SP、FlashAttention、loss spike 排查，以及“给你预算怎么配”。

**前置知识**：第 2、3 章的 Transformer 与 KV Cache；矩阵乘法 FLOPs、显存换算与交叉熵；了解 GPU 的 HBM/SRAM 层次。Lagrange 乘子、在线 softmax 证明与通信量推导可先跳过，先记住账本和调参旋钮。

## 程序员视角：这章用在哪

大多数应用开发者不会从零预训练一个大模型，但“要不要继续预训练、微调还是直接调 API”“这张卡能不能跑得动”这些问题绕不开本章。业务想做一个垂直领域模型，常见路径是拿开源 7B/8B 做继续预训练 + SFT，而不是从零训；这时候你要估“领域 token 有 50 亿，7B 模型训 1 个 epoch 要多少卡时、租多少钱”，要判断是租 8 卡还是 64 卡、要几天，以及数据够不够、重复几轮会不会过拟合。Chinchilla 与 `6ND` 就是把这些讨论从“感觉”变成“账单”的工具。

运维与训练侧，本章直接对应你会在日志里看到的词：`loss_scale`、`grad_norm`、`warmup`、`zero_stage`、`tensor_parallel_size`、`pipeline_parallel_size`、`micro_batch_size`、`NCCL timeout`、`CUDA out of memory`。DeepSpeed、PyTorch FSDP、Megatron-LM、Hugging Face Accelerate 的配置项，本质都在回答“切参数、切梯度、切优化器状态、切激活，还是切流水线”。理解 16P 与气泡公式，你就能在 OOM 或吞吐异常时判断：是该加卡、改 ZeRO 阶段、开激活重计算，还是 TP 跨机了。

这一章也是面试“系统感”的重灾区：Chinchilla 的 20 token/参数、ZeRO 各阶段公式、TP 为什么限制在机内、PP 气泡怎么算、FlashAttention 到底省什么、loss spike 怎么回滚。建议先掌握预算公式、显存账本、并行选型与排错顺序；Lagrange 推导、FlashAttention 的 HBM 复杂度证明、环形 all-reduce 的通信量推导可以等你要做训练 infra 时再翻折叠块。对应用开发者来说，“能把一次训练/微调的预算和风险讲清”比会推公式更值钱。

- **预算与选型**：用 `C ≈ 6ND` 算 GPU-hours，再乘单价与冗余；对比“小模型 + 多数据”和“大模型 + 少数据”的训练/推理总成本。
- **微调与继续预训练**：先算数据 token 数、epoch 与显存，优先 LoRA/QLoRA；全参微调再考虑 ZeRO/FSDP。
- **训练排障**：loss spike 先查数据、再查学习率与精度、最后加稳定器；OOM 先算 16P、激活与重计算，再调并行。
- **集群调参**：TP 放机内、PP 跨机、DP 最外；ZeRO-1/2 作默认，ZeRO-3/FSDP 在装不下时用；监控 MFU、通信与气泡。
- **面试**：先给账本和结论，再讲推导；Chinchilla、ZeRO、并行策略、FlashAttention 是必背四件套。

## 预训练目标与数据工程

### 三种目标：CLM、MLM 与去噪

**因果语言建模（CLM）**是 Decoder-only 模型的默认目标：对序列 `x_1, ..., x_T`，最小化逐 token 负对数似然的平均。实现时输入与标签错开一位，所有位置都计算损失（padding 除外）；因果掩码保证位置 `t` 看不到未来，一次前向即可并行算出全部预测。**掩码语言建模（MLM）**是 Encoder-only 的目标：随机遮挡 15% 的 token（80% 换成 `[MASK]`、10% 随机、10% 不变），让模型用左右上下文还原；它只有被遮位置产生监督，优点是可以双向建模，缺点是没有直接的自回归生成接口。**去噪目标**介于两者之间：T5 把输入中的若干连续片段替换成哨兵 token，让解码器重建被破坏的部分；BART 用多种加噪方式训练去噪器；UL2 则把多种去噪器混合起来。这类目标天然适配 Encoder-Decoder 结构。

| 目标 | 输入/掩码方式 | 预测对象 | 监督密度 | 代表模型 |
| --- | --- | --- | --- | --- |
| CLM | 因果掩码，输入与标签错位 | 下一个 token | 每个位置 | GPT、Llama、Qwen |
| MLM | 随机遮 15%（80/10/10） | 被遮 token | 仅被遮位置 | BERT、RoBERTa |
| 去噪 | 片段替换哨兵/加噪 | 被破坏片段 | 被破坏位置 | T5、BART、UL2 |

目标函数决定能力形态：CLM 对齐生成，MLM 擅长表示，去噪适合“输入-输出”映射。现代大模型几乎都用 CLM；但数据配比、课程与监督形式（长上下文、代码、数学）会显著改变能力，这也是数据工程重要的原因。

<details>
<summary>数学推导（可选看）：CLM 的交叉熵、MLM 的 15% 掩码与去噪目标</summary>

**（1）CLM**

$$
\mathcal{L}_{\text{CLM}}=-\frac{1}{T}\sum_{t=1}^{T}\log P_\theta\left(x_t\mid x_{<t}\right)
$$

输入是 `x_1, ..., x_{T-1}`，标签是 `x_2, ..., x_T`，每个位置 `t` 都产生一个监督信号；padding 位置用 `-100` 忽略。

**（2）MLM**

随机选 15% 的位置 `M`，其中 80% 替换为 `[MASK]`、10% 替换为随机 token、10% 保持不变；只对 `M` 中的位置计算损失：

$$
\mathcal{L}_{\text{MLM}}=-\frac{1}{|M|}\sum_{t\in M}\log P_\theta\left(x_t\mid \tilde x\right)
$$

`x̃` 是加噪后的输入，`|M|` 是被遮位置数。监督密度约 15%，但每个位置都能看到双向上下文。80/10/10 的设计是为了让 `[MASK]` 不只在微调时出现，同时保留一部分“原样预测”的信号。

**（3）去噪**

把输入 `x` 经噪声函数 `q(·)` 变成 `x̃`，目标是最小化 `-log P_θ(x | x̃)`（或只对损坏片段计损）。T5 的 span corruption 把若干连续 span 换成哨兵，解码器输出对应 span 的内容；BART 的加噪包括 token 遮罩、删除、置换与旋转。与 CLM 的区别是 `x̃` 与 `x` 不再错位一一对应，监督密度取决于损坏比例。

</details>

### 数据管线：从网页到可用 token

工业级预训练语料通常经过五道工序：

1. **采集与抽取**：从网页、代码、书籍、论文、百科、多语种语料获取文本；HTML/PDF 抽成纯文本、识别语言、移除导航与模板。来源多样性决定知识面与风格。
2. **清洗与质量过滤**：用启发式规则（长度、符号比例、重复行）与质量分类器筛掉低质页面，并做安全过滤。经验是“质量优先于数量”。
3. **去重**：哈希精确去重 + MinHash/LSH 或 SimHash 近重复检测，覆盖文档级与子串级。重复文本会让模型记住原文、浪费算力、放大污染；去重还能提升泛化与稳定性。
4. **配比（mixture）**：给网页、代码、数学、多语种等分配权重，常用温度采样平滑，避免大语料淹没小语料。代码/数学比例提高常带动推理，但可能牺牲语言流畅度；配比值得系统消融。
5. **合成数据与去污染**：合成数据（改写、教材式讲解、推理链）能低成本扩充稀缺能力，但须过滤、去重、保多样性，否则会同质化甚至“模型坍缩”。**去污染**是把评测集/测试题的近重复内容从训练语料剔除（常用 n-gram 重叠检测），否则基准分数虚高。

数据预算上，Chinchilla 的经验是约 **20 token/参数**；现代模型常大幅“过度训练”：Llama-3 8B 用约 15T token（约 1875 token/参数），70B 用 15T（约 214/参数），DeepSeek-V3 约 14.8T。训练是一次性成本、推理是长期成本；调用量大时，更小模型配更多数据的总拥有成本更低。另一个经验是尽量在**唯一数据上只训一个 epoch**，重复多轮会加剧记忆与过拟合。

| 工序 | 目标 | 常见做法/工具 | 验收信号 |
| --- | --- | --- | --- |
| 抽取 | 干净纯文本、语言与元数据 | HTML/PDF 解析、语言识别、模板去重 | 抽样可读、语言比例符合预期 |
| 清洗 | 去掉低质与有害内容 | 长度/符号/重复行规则、质量分类器 | 低质率下降、保留率可接受 |
| 去重 | 消除精确与近重复 | 哈希、MinHash/LSH、SimHash | 重复率、去重后 token 数与抽样 |
| 配比 | 控制代码/数学/多语/网页比例 | 温度采样、消融实验 | 下游任务与验证 loss 一起看 |
| 合成/去污染 | 补能力、防评测泄漏 | 过滤/去重/多样性检查、n-gram 重叠 | 污染率、合成数据占比与多样性 |

<details>
<summary>数学推导（可选看）：温度采样配比、去重的 n-gram 重叠与去污染</summary>

**（1）温度采样配比**

设来源 `i` 的原始 token 数为 `n_i`，目标权重为 `w_i`，温度 `T ≥ 0`。采样概率常用：

$$
p_i=\frac{w_i^{1/T}}{\sum_j w_j^{1/T}}
$$

`T = 1` 时按原始 token 比例采样，大数据源会淹没小数据源；`T → ∞` 时趋近均匀；`T < 1` 会放大权重差异，让高权重源占比更高。工程上常把 `p_i` 再乘以总量得到各源 token 预算，并定期重新加权（数据配比不是一次设定就永远不变）。

**（2）n-gram 重叠与去重**

对文档做 `n`-gram 哈希（常见 `n = 8–13`），统计每个 n-gram 出现的文档或次数；若某文档的 n-gram 中超过阈值比例是“重复”的，则删除或保留一份。MinHash/LSH 用 Jaccard 相似度近似：

$$
J(A,B)=\frac{|A\cap B|}{|A\cup B|}
$$

把集合哈希成签名后分桶，相似文档落入同一桶；相比两两比较 `O(N²)`，LSH 可把候选对压到接近线性。子串级去重用后缀数组或滚动哈希，处理模板复制、URL 参数与代码片段重复。

**（3）去污染**

对评测集的每个问题/文档做 n-gram 索引，训练语料中命中超过阈值的片段标记为污染，删除或替换。阈值太松会漏掉改写，太紧会误删正常知识；报告时应给出污染率、命中样例与“去污染前后分数差”。合成数据同理要做与评测集的近重复检查，并监控生成内容的多样性（如 distinct-n、长度分布、模板占比）。

</details>

## Chinchilla 缩放律与算力最优分配

### 损失函数与拟合常数

缩放律研究损失如何随模型、数据、算力变化。Kaplan 等人的早期工作给出 `N ∝ C^0.73`、`D ∝ C^0.27`，倾向把算力优先堆到参数；Chinchilla 重新拟合后发现两者应近似同步扩张。其参数化损失为：

$$
L(N,D)=E+\frac{A}{N^{\alpha}}+\frac{B}{D^{\beta}}
$$

其中 `N` 是非嵌入参数量、`D` 是训练 token 数，`E` 是不可约损失；拟合得 `E = 1.69`、`A = 406.4`、`B = 410.7`、`α = 0.34`、`β = 0.28`。训练算力近似为：

$$
C\approx 6ND
$$

系数 6 来自前向约 `2ND`、反向约 `4ND`；这里只统计矩阵乘主体，长序列下注意力二次项另算。给定 `C`，问题变成在 `6ND = C` 约束下最小化 `L(N,D)`。

### 拉格朗日推导

把约束写成 `D = K/N`，令 `K = C/6`，代入得单变量函数 `F(N) = A·N^(−α) + B·K^(−β)·N^β`。对 `N` 求导并令其为 0，得到“参数项的边际收益等于数据项的边际收益”：

$$
\alpha A N^{-\alpha}=\beta B D^{-\beta}
$$

整理得闭式解：

$$
N^{*}=\left(\frac{\alpha A}{\beta B}\right)^{\frac{1}{\alpha+\beta}}K^{\frac{\beta}{\alpha+\beta}},\qquad
D^{*}=\frac{K}{N^{*}}
$$

代入 `α = 0.34`、`β = 0.28`，有 `N* ∝ C^0.452`、`D* ∝ C^0.548`：数据量应比参数量扩张略快，数据/参数比缓慢上升。下面代码把闭式解与“20 token/参数”经验点放在一起对比：

```python
E, A, B, alpha, beta = 1.69, 406.4, 410.7, 0.34, 0.28

def loss(N, D):
    return E + A / N**alpha + B / D**beta

def optimal(C):
    """C = 6ND 约束下最小化 L(N,D) 的闭式解"""
    K = C / 6
    N_opt = (alpha * A / (beta * B)) ** (1 / (alpha + beta)) * K ** (beta / (alpha + beta))
    return N_opt, K / N_opt

print(f"{'C(FLOPs)':>10} {'N*':>8} {'D*':>8} {'D*/N*':>7} {'L':>7}")
for C in (1e22, 1e23, 1e24, 1e25):
    N, D = optimal(C)
    print(f"{C:10.0e} {N/1e9:7.2f}B {D/1e12:7.2f}T {D/N:7.1f} {loss(N, D):7.3f}")

C70 = 6 * 70e9 * 1.4e12                      # 70B / 1.4T 对应约 5.88e23 FLOPs
N_opt, D_opt = optimal(C70)
print(f"\n70B/1.4T : L = {loss(70e9, 1.4e12):.4f}")
print(f"fit optimum: {N_opt/1e9:.1f}B / {D_opt/1e12:.2f}T, L = {loss(N_opt, D_opt):.4f}")
```

预期输出：

```text
  C(FLOPs)       N*       D*   D*/N*       L
     1e+22    5.16B    0.32T    62.6   2.139
     1e+23   14.60B    1.14T    78.2   2.005
     1e+24   41.30B    4.04T    97.7   1.911
     1e+25  116.82B   14.27T   122.1   1.845

70B/1.4T : L = 1.9366
fit optimum: 32.5B / 3.02T, L = 1.9300
```

**代入数字**：`C = 10^24` 时 `N* ≈ 41.3B`、`D* ≈ 4.04T`，预测损失约 1.911；把 `N` 拉到 100B（数据降到 1.67T）损失约 1.919，缩到 20B（数据升到 8.33T）约 1.917——最优点附近很平坦。

这里有一个容易混淆的点：Chinchilla 的著名经验是 **70B 配 1.4T（约 20 token/参数）**，对应约 `5.88 × 10^23` FLOPs；但把拟合的 `A, B, α, β` 直接代入拉格朗日优化，同一算力下最优点是约 32.5B/3.02T，预测损失只差约 0.007。这说明**最优点附近损失面极其平坦，“20:1”是量级经验，不是从这组常数严格推出的唯一点**；拟合口径与数据质量都会移动它。工程上要避免“模型太大而数据严重不足”或“数据过度重复”，并在训练与推理成本间联合优化。

```svg
<!-- caption: 图 4-1：固定 C=1e24 FLOPs 时损失随模型规模 N 的 U 形曲线，最优点约 N*=41B、D*=4.0T，曲线非常平坦 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">固定算力 C = 1e24 FLOPs：损失随模型规模 N 的变化（D = C / 6N）</text>

  <!-- grid -->
  <line x1="90" y1="278" x2="760" y2="278" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="90" y1="235" x2="760" y2="235" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="90" y1="191" x2="760" y2="191" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="90" y1="147" x2="760" y2="147" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="90" y1="104" x2="760" y2="104" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="90" y1="60" x2="760" y2="60" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="90" y1="300" x2="760" y2="300" stroke="var(--svg-border)" stroke-width="1.4"/>
  <line x1="90" y1="60" x2="90" y2="300" stroke="var(--svg-border)" stroke-width="1.4"/>

  <!-- y tick labels -->
  <text x="82" y="304" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.905</text>
  <text x="82" y="282" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.91</text>
  <text x="82" y="239" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.92</text>
  <text x="82" y="195" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.93</text>
  <text x="82" y="151" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.94</text>
  <text x="82" y="108" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.95</text>
  <text x="82" y="64" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.96</text>
  <text x="24" y="190" text-anchor="middle" font-size="10" fill="var(--svg-muted)" transform="rotate(-90 24 190)">预训练损失 L</text>

  <!-- x tick labels -->
  <text x="90" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">10B</text>
  <text x="306" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">30B</text>
  <text x="544" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">100B</text>
  <text x="760" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">300B</text>

  <!-- U curve -->
  <polyline points="90,176.3 169.9,224.5 226.5,248.4 306.4,268.2 369.4,273.0 443.0,266.6 543.6,237.4 623.5,197.5 680.1,160.0 760,93.8"
            fill="none" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <circle cx="90" cy="176.3" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="169.9" cy="224.5" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="226.5" cy="248.4" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="306.4" cy="268.2" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="443.0" cy="266.6" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="543.6" cy="237.4" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="623.5" cy="197.5" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="680.1" cy="160.0" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="760" cy="93.8" r="3.5" fill="var(--svg-accent)"/>

  <!-- optimum -->
  <line x1="369.4" y1="273" x2="369.4" y2="300" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="3 3"/>
  <circle cx="369.4" cy="273" r="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <rect x="86" y="92" width="242" height="48" rx="7" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="98" y="112" font-size="10.5" font-weight="700" fill="var(--svg-ink)">最优点 N* ≈ 41.3B，D* ≈ 4.04T</text>
  <text x="98" y="130" font-size="10" fill="var(--svg-muted)">预测损失 L ≈ 1.911（C = 1e24）</text>
  <line x1="300" y1="140" x2="364" y2="262" stroke="var(--svg-rose)" stroke-width="1.2"/>

  <text x="400" y="338" text-anchor="middle" font-size="10" fill="var(--svg-muted)">模型参数量 N（对数刻度）</text>
  <text x="400" y="354" text-anchor="middle" font-size="10" fill="var(--svg-muted)">拟合：L = E + A/N^α + B/D^β，E=1.69, A=406.4, B=410.7, α=0.34, β=0.28；曲线平坦，N 在 20B–100B 间损失相对最优点仅上升约 0.006–0.008。</text>
</svg>
```

**缩放律的边界**：它拟合的是预训练交叉熵，不是下游准确率，且依赖数据分布、tokenizer、学习率调度与结构；数据质量、上下文或目标一变，常数就漂移。此外，Chinchilla 的“最优”只最小化训练算力，不含推理成本；推理调用量巨大时，缩小模型、加多数据（如 8B 训 15T）往往更划算，这就是“推理感知的缩放”。

<details>
<summary>数学推导（可选看）：拉格朗日乘子求 N*、D* 与训练算力/GPU-hours 换算</summary>

**（1）约束优化**

目标是在 `6ND = C` 下最小化 `E + A N^(−α) + B D^(−β)`。把 `D = C/(6N)` 代入，记 `K = C/6`：

$$
F(N)=A N^{-\alpha}+B K^{-\beta}N^{\beta}
$$

求导：

$$
F'(N)=-\alpha A N^{-\alpha-1}+\beta B K^{-\beta}N^{\beta-1}=0
$$

两边同乘 `N^(α+1)`：

$$
\alpha A=\beta B K^{-\beta}N^{\alpha+\beta}
$$

由 `K = ND`，`K^(−β) = D^(−β)N^(−β)`，代回即得

$$
\alpha A N^{-\alpha}=\beta B D^{-\beta}
$$

左边是“增加参数带来的损失下降”，右边是“增加数据带来的损失下降”；最优时二者相等。解出：

$$
N^{*}=\left(\frac{\alpha A}{\beta B}\right)^{\frac{1}{\alpha+\beta}}K^{\frac{\beta}{\alpha+\beta}},\qquad
D^{*}=\frac{K}{N^{*}}=K^{\frac{\alpha}{\alpha+\beta}}\left(\frac{\beta B}{\alpha A}\right)^{\frac{1}{\alpha+\beta}}
$$

代入 `α = 0.34, β = 0.28`：`β/(α+β) = 0.4516`，`α/(α+β) = 0.5484`，所以 `N* ∝ C^0.452`、`D* ∝ C^0.548`。

**（2）过拟合/欠拟合两端**

若 `N` 远大于最优，`D` 被压小，`B D^(−β)` 项上升，模型容量浪费；反之 `N` 太小，`A N^(−α)` 主导，数据再多也补不上容量。因为损失面在最优附近平坦，工程上 `N` 偏离最优 2–3 倍、损失只差千分之几，但 GPU-hours 与推理成本可能差很多——这就是为什么“最优”之外还要看预算与调用量。

**（3）训练算力、GPU-hours 与 MFU**

训练总算力 `C ≈ 6ND`（FLOPs）。若使用 `G` 张卡、单卡持续有效算力 `F_eff`（FLOP/s），墙钟时间：

$$
t_{\mathrm{train}}=\frac{C}{G\cdot F_{\mathrm{eff}}}\ \text{(s)}
$$

GPU-hours：

$$
\mathrm{GPU\text{-}hours}=\frac{C}{F_{\mathrm{eff}}\cdot 3600}
$$

`F_eff` 是“峰值算力 × MFU（模型算力利用率）”。大模型训练的 MFU 常见在 30%–50% 区间（受并行、通信、重计算、数据加载影响），预算时不要用峰值硬算，除非你要算的是一个乐观下界。租金 = GPU-hours × 单价；再加 10%–20% 的失败重跑、节点故障与评测开销。

**（4）推理感知的总成本**

设训练成本 `C_train`、推理阶段总生成 token 数为 `Q`、每 token 推理成本约 `c_infer(N)`（随参数量增大），则总成本 `C_total = C_train + Q·c_infer(N)`。推理量大时，`Q·c_infer` 主导，减小 `N`、增加 `D`（过度训练）可以把总成本压下来；这也是“Chinchilla 最优 ≠ 业务最优”的原因。比较方案时把训练与推理放同一张表，别只比训练损失。

</details>

## 训练稳定性：从 warmup 到 loss spike

大模型训练动辄数月、数千张卡，最怕的不是慢，而是**中途发散**：loss 尖峰（spike）、梯度暴涨、NaN，甚至几十步后回不来。以下手段是标准配置。

### 学习率调度与 warmup

训练初期 Adam 的二阶矩估计不可靠，参数又远离最优点，过大的学习率很容易把模型推入坏区域。**线性 warmup** 在最初 `T_w` 步把学习率从 0 升到峰值，再按余弦退火下降到峰值的 10% 左右。7B 级模型常用峰值学习率 `3×10^-4`、warmup 约 2000 步；更大模型用更小的峰值（如 `1.5×10^-4`）和更长 warmup。经验是：**batch 越大、模型越深、数据越杂，峰值应越保守**；warmup 通常占总步数的 0.1%～2%。

```python
import math

def lr_at(step, total, warmup, peak, min_ratio=0.1):
    """线性 warmup + 余弦退火；step 从 0 开始"""
    if step < warmup:
        return peak * step / warmup
    prog = (step - warmup) / max(1, total - warmup)
    return peak * (min_ratio + (1 - min_ratio) * 0.5 * (1 + math.cos(math.pi * prog)))

TOTAL, WARMUP, PEAK = 100_000, 2_000, 3e-4
for step in (0, 1_000, 2_000, 50_000, 100_000):
    print(f"step={step:6d} lr={lr_at(step, TOTAL, WARMUP, PEAK):.6e}")
```

预期输出：

```text
step=     0 lr=0.000000e+00
step=  1000 lr=1.500000e-04
step=  2000 lr=3.000000e-04
step= 50000 lr=1.693270e-04
step=100000 lr=3.000000e-05
```

### 梯度裁剪与数值精度

**全局梯度裁剪（gradient clipping）**把整个参数梯度的 L2 范数限制在阈值 `c`（常用 1.0）：`g ← g·min(1, c/‖g‖₂)`。它切掉“方向对但步子太大”的更新，是应对偶发尖峰最廉价的安全带；同时要监控梯度范数，长期贴近阈值往往说明学习率或数据有问题。

**bf16 与 fp16** 也影响稳定性。fp16 只有 5 位指数，最大约 65504，梯度或激活稍大就溢出，必须配合 loss scaling；bf16 有 8 位指数（与 fp32 同量级）和 7 位尾数，动态范围大、无需 loss scaling，精度略低但对大模型更友好。现代训练通常用“**fp32 主权重 + bf16 计算**”：前向/反向 bf16，参数更新保留 fp32 副本。

### loss spike 的成因与处理

**loss spike** 指 loss 在若干步内突然抬升，常伴随梯度范数激增。常见成因：脏数据、学习率过高、注意力 logits 持续增长、MoE 路由失衡、数值溢出。处理流程：

1. **先看数据**：检查 spike 前后 batch 的来源、长度与重复度；坏 batch 跳过并重载数据往往就能恢复。
2. **再看数值**：检查梯度范数、logits 最大值、attention 熵与 loss scale；fp16 溢出应切 bf16 或调 loss scaling。
3. **回滚**：若跳过后仍不恢复，从 spike 前检查点回滚（连同优化器状态），跳过可疑数据段继续训练；这是标准操作。
4. **加稳定器**：降低峰值学习率、延长 warmup、加大裁剪；必要时启用 z-loss、QK-norm 或 logit soft-capping。

**z-loss** 是 PaLM 等模型使用的稳定项，用来约束 softmax 的归一化常数：`L_z = λ·(log Σ_j e^{z_j})²`，其中 `z_j` 是输出 logits，`λ` 常取 `10^-4` 量级。logits 整体变大时，`log Σ e^{z_j}` 增大，z-loss 惩罚它把 logits 拉回合理范围，避免 softmax 过度尖锐、梯度消失与溢出；对 MoE 的 router logits 同样适用。**QK-norm** 在点积前归一化 query/key，限制注意力 logits；**logit soft-capping** 用 `cap·tanh(z/cap)` 压缩 logits；Adam 的 `β₂` 从 0.999 降到 0.95 能让二阶矩更快响应梯度尺度变化。这些手段按“数据 → 学习率 → 数值精度 → 结构稳定器”逐层加防线。

| 手段 | 做法 | 主要作用 |
| --- | --- | --- |
| Warmup + 余弦退火 | 峰值学习率前线性升温，之后余弦下降 | 避免早期大步长破坏参数 |
| 梯度裁剪 | 全局 L2 范数超过阈值则缩放 | 抑制偶发梯度尖峰 |
| bf16 + fp32 主权重 | 前向反向 bf16，参数更新 fp32 | 扩大动态范围，避免 fp16 溢出 |
| z-loss | `λ(log Σ e^z)²` | 约束 logits 规模，稳定 softmax |
| QK-norm / soft-capping | 归一化 Q/K 或压缩 logits | 防止注意力分数爆炸 |
| `β₂ = 0.95` | 调小 Adam 二阶矩衰减 | 更快适应梯度尺度变化 |

<details>
<summary>数学推导（可选看）：warmup/余弦调度、梯度裁剪、z-loss 与数值范围</summary>

**（1）学习率调度**

$$
\eta_t=\eta_{\max}\cdot\min\left(1,\frac{t}{T_w}\right)\cdot\frac{1}{2}\left[1+\cos\left(\pi\frac{\max(0,t-T_w)}{T-T_w}\right)\right]
$$

warmup 段学习率线性升到 `η_max`；之后余弦从 1 降到 0，若再保留 10% 底学习率则把余弦项映射到 `[0.1, 1]`。warmup 的作用是让 Adam 的 `m`、`v` 与模型参数先进入合理尺度；步数太少，早期大梯度会污染二阶矩；步数太多，浪费时间且可能让模型停在“容易拟合”的区域。

**（2）梯度裁剪**

$$
g\leftarrow g\cdot\min\left(1,\frac{c}{\|g\|_2}\right),\qquad
\|g\|_2=\sqrt{\sum_i g_i^2}
$$

它保持梯度方向不变、只缩短步长。注意裁剪要在所有参数（含分布式 all-reduce 后的完整梯度）上做，而不是每张卡各自裁；否则各卡缩放不同，等价于改了更新方向。裁剪阈值 `c = 1.0` 是常见默认，但要看梯度范数的历史分布，别把正常的大梯度也砍掉。

**（3）z-loss 的形式与作用**

$$
\mathcal{L}_{z}=\lambda\left(\log\sum_{j=1}^{V}e^{z_j}\right)^2
$$

设 `logZ = log Σ exp(z_j)`，则 `∂L_z/∂z_j = 2λ·logZ·softmax(z)_j`，方向是整体把 logits 往小拉；logits 越大，梯度越强。它约束的是 softmax 的“配分函数”而不是单个 logit，能防止 logits 整体漂移导致 softmax 饱和与 fp16 溢出。`λ` 取 `10^-4` 左右，太大伤效果，太小没作用。

**（4）fp16 与 bf16 的数值范围**

fp16：1 符号位 + 5 指数位 + 10 尾数位，最大有限值约 65504，最小正规格化数约 `6.1×10^-5`；超出范围会变成 `inf`/`NaN`，所以需要 loss scaling（把 loss 乘大、反向后再除回来）。

bf16：1 符号位 + 8 指数位 + 7 尾数位，指数范围与 fp32 相同（约 `±10^38`），动态范围大、无需 loss scaling，但相对精度约 `2^-7 ≈ 0.78%`，比 fp16 的 `2^-10 ≈ 0.098%` 粗。大模型对动态范围更敏感，对尾数精度较宽容，因此 bf16 成为主流；累积与归一化统计量仍用 fp32。

**（5）loss spike 的“回滚”逻辑**

若在 step `t` 检测到 `loss_t > 2 × median(loss_{t−k..t−1})` 或出现 NaN，则保存 `t−1` 的 checkpoint（含优化器状态与数据加载器位置），跳过之后 N 个 batch 或回滚到 `t−1` 前的 checkpoint；若回滚后再次在相同数据附近 spike，说明大概率是数据问题而非学习率；若在不同数据上都 spike，优先降学习率、延长 warmup、检查数值精度与 logits。

</details>

## 并行策略：DP、TP、PP 与 SP

模型或数据放不进单卡时就必须切分，四条路线切的东西不同，通信模式也不同。

**数据并行（DP）**把 batch 切成 `N` 份，每卡放完整模型、处理一份数据，反向结束对所有卡梯度做 **all-reduce** 求平均；Ring all-reduce 下每卡通信量约 `2(N−1)/N · P` 个元素。通信每步一次，适合最外层；缺点是每卡存完整模型状态——ZeRO/FSDP 正为此而生。

**张量并行（TP）**切分单层权重：Megatron-LM 用“列并行 + 行并行”，注意力按头切 Q/K/V 与输出投影，MLP 切隐藏维，两个线性层分别做列/行切，中间用一次 all-reduce 汇总；前向、反向都需 all-reduce。每层通信量约 `B·S·d` 个元素，但**每层都通信**，频率极高，因此 TP 通常限制在单机 NVLink 内（常见 TP=8）。TP 要求头数与隐藏维可整除；GQA 下 K/V 头少（如 8），TP 大于它时需复制或调整分组。

**流水线并行（PP）**按层把模型切成 `p` 段，每段放在不同卡上，前向按阶段传递激活、反向按阶段回传梯度；为减少空闲，把一个 batch 切成 `m` 个微批次（micro-batch）轮流填充流水线。**气泡率**（空闲时间占比）为：

$$
\text{bubble}=\frac{p-1}{m+p-1}
$$

例如 `p = 8` 时，`m = 16/32/64` 的气泡分别为 30.4%/17.9%/9.9%。增加微批次能压气泡，但增加激活显存；1F1B 与交错式调度可进一步降低空闲。PP 只在阶段边界通信，量级小、适合跨节点，代价是气泡与阶段均衡。

**序列并行（SP）**切激活的序列维：把 LayerNorm、dropout、残差等沿序列切到多卡，进注意力/MLP 前 all-gather、之后 reduce-scatter，降低激活显存；通常与 TP 配合（Megatron sequence parallel）。长序列还会用上下文并行/环形注意力。

| 策略 | 切分对象 | 通信原语 | 通信量级与频次 | 适用场景与瓶颈 |
| --- | --- | --- | --- | --- |
| DP | 数据 batch | 梯度 all-reduce | 每步约 `2(N−1)/N·P`，频次低 | 通用；每卡需放全模型状态 |
| TP | 层内权重/头 | 激活 all-reduce | 每层约 `B·S·d`，频次高 | 单机 NVLink；跨节点延迟大 |
| PP | 按层分段 | 点对点激活 | 阶段边界约 `B·S·d`，频次低 | 跨节点；气泡与阶段均衡 |
| SP | 序列维激活 | all-gather / reduce-scatter | 每层约 `B·S·d/TP` | 与 TP 配合，降激活显存 |
| ZeRO/FSDP | 参数/梯度/优化器状态 | all-gather / reduce-scatter | 按阶段切分，见下节 | 大模型显存瓶颈；通信更频繁 |

**3D 并行的典型配置**：70B 模型、64 张卡，TP=8（机内）、PP=4（每段 20 层）、DP=2。模型状态约 `16P/(TP·PP) = 1120/32 = 35 GB`/卡（未计 ZeRO），加上激活、缓冲与通信桶，80 GB 卡较紧；可叠 ZeRO-1/2 或改为 TP=8、PP=8、DP=1（17.5 GB/卡，但气泡更深）。经验：**TP 放机内、PP 跨机、DP 放最外层**。

<details>
<summary>数学推导（可选看）：DP/TP/PP/SP 的通信量、流水线气泡与 3D 并行配置</summary>

**（1）DP 的梯度 all-reduce**

每卡持有完整参数 `P` 与各自 batch 的梯度。反向结束后做环状 all-reduce：每卡发送/接收总量约 `2(N−1)/N · P` 个元素（reduce-scatter 与 all-gather 各约 `(N−1)/N·P`）。若用 `b` 字节/元素，每步通信 `2(N−1)/N·P·b` 字节；`N` 大时趋近 `2P·b`。通信可与反向计算重叠（bucket），但 bucket 太小会碎片化、太大则拖晚。

**（2）TP 的通信**

Megatron 的列并行线性层把权重按列切：`Y = XW`，`X` 复制、`W` 切分，各卡得到部分输出，随后行并行层在 `Y` 的列方向切、各卡做局部乘加后 all-reduce 求和。每层两次 all-reduce（注意力与 MLP 各一次或合并），每次通信量约 `B·S·d` 个元素。因为每层都通信、且前向反向各有，TP 的通信频率远高于 DP/PP；跨节点时网络延迟与带宽会把它拖垮，所以 TP 通常 ≤ 单机 GPU 数（NVLink 域，常见 8）。

**（3）PP 气泡的推导**

一个 batch 切成 `m` 个微批次，`p` 个阶段。稳态下每阶段每单位时间处理一个微批次；流水线填满需要 `p−1` 个时间单位，排空再过 `p−1` 个时间单位，总时间约 `(m+p−1)` 个单位，其中有效计算 `m` 个单位，空闲 `p−1` 个单位，因此：

$$
\text{bubble}=\frac{p-1}{m+p-1}
$$

`p = 8, m = 16`：`7/23 ≈ 30.4%`；`m = 32`：`7/39 ≈ 17.9%`；`m = 64`：`7/71 ≈ 9.9%`。增大 `m` 会提高激活显存（需保存 `m` 个微批次的中间激活或做重计算），也可能受全局 batch 限制。1F1B 调度让各阶段交替做前向/反向，进一步压低空闲；交错式（interleaved）把模型切成更多段，气泡更小但通信更多。

**（4）3D 并行的显存与卡数**

总卡数 `N_total = TP × PP × DP`。模型状态（16P）按 `TP × PP` 切分，DP 复制完整副本，因此每卡模型状态约 `16P/(TP·PP)`；激活与 KV 随 DP 不变、随 TP/PP/SP 与微批次数变化。例：70B、64 卡、TP=8、PP=4、DP=2，每卡 `1120/32 = 35 GB`。实际还要加激活、通信桶、CUDA context 与碎片，80 GB 卡较紧；可叠加 ZeRO-1/2 把优化器状态进一步切分（见下节）。

</details>

## ZeRO 显存账本

### 16P 分解

混合精度 Adam 训练下，每个参数对应 5 份状态：

- fp16/bf16 参数：`2P` 字节；
- fp16/bf16 梯度：`2P` 字节；
- fp32 主权重（master weights）：`4P` 字节；
- Adam 一阶矩 `m`：`4P` 字节；
- Adam 二阶矩 `v`：`4P` 字节。

合计 `16P` 字节。以 7.5B 模型为例，`16 × 7.5 = 120 GB`，单卡根本放不下；而其中优化器状态（master + m + v）就有 `12P = 90 GB`，占 75%。**ZeRO（Zero Redundancy Optimizer）**的思路就是把这些状态切到 `N` 张卡上，用通信换显存：

| 阶段 | 切分内容 | 每卡模型状态显存 | 通信特点 |
| --- | --- | --- | --- |
| 基线 | 不切分 | `16P` | 无额外通信 |
| ZeRO-1 | 优化器状态 | `4P + 12P/N` | 每步 all-gather 优化器状态 |
| ZeRO-2 | 梯度 + 优化器状态 | `2P + 14P/N` | 反向 reduce-scatter 梯度，all-gather 优化器状态 |
| ZeRO-3 | 参数 + 梯度 + 优化器状态 | `16P/N` | 每层 all-gather 参数、reduce-scatter 梯度，通信最频繁 |

**代入数字**：7.5B 模型、8 卡：基线 120 GB；ZeRO-1 为 `4×7.5 + 12×7.5/8 = 30 + 11.25 = 41.25 GB`；ZeRO-2 为 `15 + 13.125 = 28.125 GB`；ZeRO-3 为 15 GB。70B 模型、64 卡：基线 1120 GB；ZeRO-1 约 293.1 GB；ZeRO-2 约 155.3 GB；ZeRO-3 为 17.5 GB。下面代码直接计算这四组数：

```python
def zero_memory(P, gpus):
    """P: 参数量；返回基线、ZeRO-1、ZeRO-2、ZeRO-3 的每卡模型状态（字节）"""
    base = 16 * P
    z1 = 4 * P + 12 * P / gpus
    z2 = 2 * P + 14 * P / gpus
    z3 = 16 * P / gpus
    return base, z1, z2, z3

for P, name in [(7.5e9, "7.5B"), (70e9, "70B")]:
    for g in (8, 64):
        b, z1, z2, z3 = zero_memory(P, g)
        print(f"{name:5s} x{g:2d}: base {b/1e9:6.1f}G  Z1 {z1/1e9:6.2f}G  Z2 {z2/1e9:6.2f}G  Z3 {z3/1e9:5.2f}G")
```

预期输出：

```text
7.5B  x 8: base  120.0G  Z1  41.25G  Z2  28.12G  Z3 15.00G
7.5B  x64: base  120.0G  Z1  31.41G  Z2  16.64G  Z3  1.88G
70B   x 8: base 1120.0G  Z1 385.00G  Z2 262.50G  Z3 140.00G
70B   x64: base 1120.0G  Z1 293.12G  Z2 155.31G  Z3 17.50G
```

注意，这只是**模型状态**，真实显存还要加激活、临时缓冲、通信桶与显存碎片，通常还要再留 10～30 GB 余量。激活内存与 batch、序列长度、层数成正比，训练时可用**激活重计算（activation checkpointing）**用一次额外前向换掉大部分激活显存。ZeRO-3 每层都要 all-gather 参数，通信量明显高于 ZeRO-1/2，必须与计算重叠；ZeRO-1/2 的通信开销小得多，是更常见的默认选择。ZeRO-3 在 PyTorch 中的对应实现就是 FSDP；DeepSpeed 还支持把状态 offload 到 CPU/NVMe，进一步换取显存。

```svg
<!-- caption: 图 4-2：7.5B 模型、8 卡时四种显存方案的每卡模型状态对比：基线 120 GB、ZeRO-1 41.25 GB、ZeRO-2 28.125 GB、ZeRO-3 15 GB -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">ZeRO 显存账本：7.5B 模型、8 卡、fp16 + Adam 混合精度（每卡模型状态，GB）</text>

  <!-- legend -->
  <rect x="150" y="42" width="14" height="12" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="170" y="52" font-size="10" fill="var(--svg-ink)">fp16 参数 2P</text>
  <rect x="300" y="42" width="14" height="12" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="320" y="52" font-size="10" fill="var(--svg-ink)">fp16 梯度 2P</text>
  <rect x="450" y="42" width="14" height="12" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="470" y="52" font-size="10" fill="var(--svg-ink)">优化器状态 12P（master + m + v）</text>

  <!-- grid -->
  <line x1="260" y1="64" x2="260" y2="258" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="350" y1="64" x2="350" y2="258" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="440" y1="64" x2="440" y2="258" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="530" y1="64" x2="530" y2="258" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="620" y1="64" x2="620" y2="258" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="710" y1="64" x2="710" y2="258" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>

  <!-- baseline: 15 + 15 + 90 -->
  <text x="160" y="94" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">基线（16P）</text>
  <rect x="170" y="74" width="67.5" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
  <text x="203.75" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">15</text>
  <rect x="237.5" y="74" width="67.5" height="32" rx="0" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.1"/>
  <text x="271.25" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">15</text>
  <rect x="305" y="74" width="405" height="32" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.1"/>
  <text x="507" y="94" text-anchor="middle" font-size="10" fill="var(--svg-ink)">90（master 30 + m 30 + v 30）</text>
  <text x="718" y="94" font-size="10.5" font-weight="700" fill="var(--svg-ink)">120 GB</text>

  <!-- ZeRO-1: 15 + 15 + 11.25 -->
  <text x="160" y="140" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">ZeRO-1</text>
  <rect x="170" y="120" width="67.5" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
  <text x="203.75" y="140" text-anchor="middle" font-size="10" fill="var(--svg-ink)">15</text>
  <rect x="237.5" y="120" width="67.5" height="32" rx="0" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.1"/>
  <text x="271.25" y="140" text-anchor="middle" font-size="10" fill="var(--svg-ink)">15</text>
  <rect x="305" y="120" width="50.6" height="32" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.1"/>
  <text x="330" y="140" text-anchor="middle" font-size="10" fill="var(--svg-ink)">11.25</text>
  <text x="363" y="140" font-size="10.5" font-weight="700" fill="var(--svg-ink)">41.25 GB</text>

  <!-- ZeRO-2: 15 + 1.875 + 11.25 -->
  <text x="160" y="186" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">ZeRO-2</text>
  <rect x="170" y="166" width="67.5" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
  <text x="203.75" y="186" text-anchor="middle" font-size="10" fill="var(--svg-ink)">15</text>
  <rect x="237.5" y="166" width="8.4" height="32" rx="2" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.1"/>
  <rect x="245.9" y="166" width="50.6" height="32" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.1"/>
  <text x="271.2" y="186" text-anchor="middle" font-size="10" fill="var(--svg-ink)">11.25</text>
  <text x="304" y="186" font-size="10.5" font-weight="700" fill="var(--svg-ink)">28.13 GB</text>

  <!-- ZeRO-3: 1.875 + 1.875 + 11.25 -->
  <text x="160" y="232" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">ZeRO-3</text>
  <rect x="170" y="212" width="8.4" height="32" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
  <rect x="178.4" y="212" width="8.4" height="32" rx="2" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.1"/>
  <rect x="186.8" y="212" width="50.6" height="32" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.1"/>
  <text x="212" y="232" text-anchor="middle" font-size="10" fill="var(--svg-ink)">11.25</text>
  <text x="245" y="232" font-size="10.5" font-weight="700" fill="var(--svg-ink)">15.00 GB</text>

  <!-- axis -->
  <line x1="170" y1="258" x2="710" y2="258" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="170" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="260" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">20</text>
  <text x="350" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">40</text>
  <text x="440" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">60</text>
  <text x="530" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">80</text>
  <text x="620" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">100</text>
  <text x="710" y="274" text-anchor="middle" font-size="10" fill="var(--svg-muted)">120</text>
  <text x="400" y="294" text-anchor="middle" font-size="10" fill="var(--svg-muted)">每卡模型状态显存（GB，十进制）</text>

  <text x="24" y="320" font-size="10" fill="var(--svg-muted)">优化器状态占总显存 75%，所以 ZeRO-1 先把优化器切到 8 卡，显存从 120 GB 降到 41.25 GB；ZeRO-2 再把梯度切分，降到 28.13 GB；</text>
  <text x="24" y="338" font-size="10" fill="var(--svg-muted)">ZeRO-3 连参数也切，降到 15 GB，但每层需 all-gather 参数，通信最频繁。激活、临时缓冲与显存碎片另计。</text>
</svg>
```

<details>
<summary>数学推导（可选看）：16P 的来源、ZeRO 各阶段每卡显存与通信</summary>

**（1）16P 的逐项来源**

| 状态 | 精度 | 每参数字节 | 作用 |
| --- | --- | --- | --- |
| 参数 | bf16/fp16 | 2 | 前向/反向计算 |
| 梯度 | bf16/fp16 | 2 | 反向累积 |
| 主权重 | fp32 | 4 | 优化器更新、避免精度损失 |
| Adam 一阶矩 `m` | fp32 | 4 | 梯度一阶矩 |
| Adam 二阶矩 `v` | fp32 | 4 | 梯度二阶矩 |
| 合计 | | 16 | |

**（2）ZeRO 各阶段的切分**

记卡数为 `N`，参数量为 `P`。

- **ZeRO-1**：只切优化器状态（`12P`），参数与梯度每卡仍完整（`2P + 2P = 4P`），所以每卡 `4P + 12P/N`。每步更新时各卡只更新自己负责的 1/N 参数，再 all-gather 最新参数（或按需广播）。
- **ZeRO-2**：再切梯度（`2P`），每卡参数完整 `2P`，梯度本地只存 `2P/N`，优化器状态 `12P/N`，合计 `2P + 14P/N`。反向时用 reduce-scatter 直接得到分片梯度，省去完整梯度 all-reduce。
- **ZeRO-3**：参数、梯度、优化器状态全部切分，每卡 `2P/N + 2P/N + 12P/N = 16P/N`。前向/反向每层按需 all-gather 参数，用完释放；反向再 reduce-scatter 梯度。通信频次最高，但显存最省。

**（3）为什么 16P 是“模型状态”而非总显存**

激活（每层输入、注意力中间量、FFN 中间量、dropout mask 等）与 batch、序列长度、层数、并行方式有关；以 `B` 为微批大小、`S` 为序列长度，单层激活约 `O(B·S·d)`，`L` 层累计；用重计算可把大部分激活从显存换成算力。通信桶与临时 all-gather 缓冲也要预留。因此“16P/N 能不能放下”只是第一道判断，实际要加激活与缓冲。

**（4）ZeRO-1/2 的通信量级**

ZeRO-1：每步 all-gather 优化器状态/参数，量级约 `12P·b/N`（与 DP 的梯度 all-reduce 同阶，但只在优化器步发生）。ZeRO-2：反向 reduce-scatter 梯度（`2P·b` 量级）+ 优化器步 all-gather；与普通 DP 的 all-reduce 算法等价但显存更省。ZeRO-3：每层 all-gather 参数（`2P·b` 量级，按层分摊）+ 反向 reduce-scatter，通信量与模型层数、micro-batch 相关；必须与计算重叠，否则吞吐下降明显。

</details>

## FlashAttention：用 IO 换速度

### 标准注意力的访存问题

第 2 章的注意力实现会显式算出 `S = QKᵀ/√d` 与 `P = softmax(S)`，再算 `PV`。对每个头，`S` 与 `P` 都是 `N × N`：当 `N = 8192`、32 头、fp16 时，仅一个 `S` 就要 `8192² × 2 × 32 ≈ 4 GiB`，还要反复写出、读回做 softmax 与矩阵乘。GPU 算力早已过剩，瓶颈常在 HBM 读写。**FlashAttention** 不做近似，而是**分块 + 在线 softmax + 反向重计算**：Q、K/V 分块搬进片上 SRAM，永远不把完整 `N × N` 写回 HBM。

### 在线 softmax

对一行 query，标准 softmax 要先看到所有 key 才能算归一化。在线 softmax 维护三个量：当前最大值 `m`、当前指数和 `l`、当前加权输出 `acc`。每来一个新 K/V 块，先算块内分数 `S`，再更新 `m_new = max(m, rowmax(S))`、缩放旧累加量 `α = exp(m − m_new)`，并累加新块的 `exp(S − m_new)` 与加权 value。最后输出 `acc/l`。它与一次性 softmax 完全等价：最大值被刷新时，旧累加量按 `exp(m − m_new)` 缩放，归一化因子同步缩放，比值不变。下面用 NumPy 对比：

```python
import numpy as np

def standard_attention(Q, K, V):
    S = Q @ K.T / np.sqrt(Q.shape[1])          # N x N，显式物化
    P = np.exp(S - S.max(axis=1, keepdims=True))
    P /= P.sum(axis=1, keepdims=True)
    return P @ V

def flash_attention(Q, K, V, block=32):
    """分块 + 在线 softmax：不物化 N x N 的 S/P 矩阵（仅演示数学等价）"""
    N, d = Q.shape
    out = np.zeros((N, V.shape[1]))
    for i in range(0, N, block):
        qi = Q[i:i + block]
        m = np.full((qi.shape[0], 1), -np.inf)   # running max
        l = np.zeros((qi.shape[0], 1))            # running sum
        acc = np.zeros((qi.shape[0], V.shape[1]))
        for j in range(0, N, block):
            kj, vj = K[j:j + block], V[j:j + block]
            s = qi @ kj.T / np.sqrt(d)
            m_new = np.maximum(m, s.max(axis=1, keepdims=True))
            p = np.exp(s - m_new)
            alpha = np.exp(m - m_new)
            l = alpha * l + p.sum(axis=1, keepdims=True)
            acc = alpha * acc + p @ vj
            m = m_new
        out[i:i + block] = acc / l
    return out

rng = np.random.default_rng(0)
N, d = 128, 32
Q, K, V = (rng.standard_normal((N, d)) for _ in range(3))
A = standard_attention(Q, K, V)
B = flash_attention(Q, K, V, block=32)
print("max |standard - flash| =", f"{np.abs(A - B).max():.2e}")
print("score matrix floats: standard =", N * N, ", flash per block =", 32 * 32)
```

预期输出：

```text
max |standard - flash| = 5.00e-16
score matrix floats: standard = 16384 , flash per block = 1024
```

结果在浮点误差内完全一致；标准实现存 `128² = 16,384` 个分数，分块每块只需 `32² = 1,024` 个。真实实现里块大小由 SRAM 决定，反向用保存的 `m, l` 与重算的块内分数恢复 softmax，不必保存 `N × N` 的 `P`。

### IO 复杂度与显存节省

记 SRAM 能容纳 `M` 个元素，Q 块大小 `B_r ≈ M/d`。每个 Q 块都要把全部 K、V（各 `N × d`）读一遍，共 `N/B_r` 个 Q 块，于是总 HBM 访问约 `Θ(N²d²/M)`；而标准实现把 `N × N` 的 `S`、`P` 写出又读回，HBM 访问为 `Θ(N² + Nd)`。当 `d² ≪ M` 时（如 `d = 64`、`M ≈ 2.5` 万个 fp32 元素，`d²/M ≈ 0.16`）访存显著更少；`d = 128` 时 `d²/M ≈ 0.64`，仍有收益。显存从 `O(N²)` 降到 `O(N)`：只保存输出 `O(Nd)`、统计量 `m, l` 共 `O(N)` 与重算所需的 Q/K/V；反向多算一遍注意力，但省下的访存与显存更值钱。

工程要点：**因果注意力**只算下三角块，约省一半计算与 IO；FlashAttention-2 改进工作划分，FlashAttention-3 面向 Hopper；PyTorch 2.x 的 `scaled_dot_product_attention` 会自动分派到 FlashAttention 后端。需要强调：**FlashAttention 优化注意力内核的 IO，不减少 KV Cache，也不改变 `O(N²)` FLOPs**；解码的 KV 显存与读取仍要靠 GQA/MLA、PagedAttention 与 KV 量化。

| 优化 | 作用层次 | 主要收益 | 不改变什么 |
| --- | --- | --- | --- |
| FlashAttention | 注意力内核的 HBM/SRAM IO | 长序列训练/预填充更快，显存 `O(N²) → O(N)` | FLOPs 仍是 `O(N²d)`，KV Cache 不变 |
| GQA/MQA/MLA | KV Cache 的存储结构 | 解码显存与带宽下降数倍 | 不减少查询头数（MQA 除外）与模型层数 |
| PagedAttention | KV Cache 的显存管理 | 减少碎片、提高 batch 与吞吐 | 不改变单 token 的 KV 大小 |
| 激活重计算 | 训练激活显存 | 用算力换显存，支持更大 batch/序列 | 不减少模型状态显存 |

<details>
<summary>数学推导（可选看）：在线 softmax 的等价性、HBM 访问复杂度与 FlashAttention 的 IO 账本</summary>

**（1）在线 softmax 的更新公式**

对一行 query，已有统计量 `m, l, acc`；新块分数 `S`，则：

$$
m_{\text{new}}=\max\left(m,\ \mathrm{rowmax}(S)\right),\qquad
\alpha=e^{\,m-m_{\text{new}}}
$$

$$
l_{\text{new}}=\alpha\,l+\mathrm{rowsum}\left(e^{\,S-m_{\text{new}}}\right),\qquad
\mathrm{acc}_{\text{new}}=\alpha\,\mathrm{acc}+e^{\,S-m_{\text{new}}}V_{\text{block}}
$$

最后输出 `acc/l`。等价性：设前 `k` 块的全局最大值为 `m_k`、归一化分子为 `N_k`、分母为 `D_k`；新块用 `m_{k+1} = max(m_k, max S)` 后，旧的每项 `exp(s − m_k)` 写成 `exp(s − m_{k+1})·exp(m_{k+1} − m_k)`，即乘 `1/α`；旧分子、分母同乘 `1/α`，比值 `N/D` 不变，所以在线更新与一次性 softmax 等价（忽略浮点舍入）。

**（2）HBM 访问量**

标准实现：把 `S`（`N×N`）写出、读回做 softmax、写 `P`、读回做 `PV`；总访问约 `Θ(N² + Nd)` 量级（还有 `Q,K,V` 的读写）。

FlashAttention：Q 分块 `B_r × d`，K/V 分块 `B_c × d`，SRAM 容量 `M` 个元素。对每个 Q 块，要遍历全部 K/V（各 `N × d`），共 `N/B_r` 个 Q 块，因此 HBM 访问：

$$
\Theta\left(\frac{N}{B_r}\cdot Nd\right)
=\Theta\left(\frac{N^2d^2}{M}\right)
$$

这里用了 `B_r ≈ M/d`。当 `d² ≪ M` 时，`N²d²/M ≪ N²`，访存显著下降；`d = 128`、`M ≈ 2.5×10^4` 时 `d²/M ≈ 0.64`，仍有收益，但不如 `d = 64`（`0.16`）明显。FLOPs 仍是 `O(N²d)`，FlashAttention 减少的是 HBM 读写与中间矩阵显存，不是乘加本身。

**（3）显存**

标准：保存 `S`、`P`（各 `N×N`），`O(N²)`；Flash：保存输出 `O`（`N×d`）、`m` 与 `l`（各 `N`）、以及反向重算所需的 Q/K/V，`O(N)` 的额外显存。反向时用 `O`、`m`、`l` 重算块内 `P`，多一次前向计算，但避免保存 `N×N` 的 `P`。

**（4）因果注意力的省法**

因果掩码只保留下三角（约 `N(N+1)/2` 个元素），块级实现直接跳过全在“上三角”的块，约省一半 FLOPs 与 IO；边界块仍需计算并遮罩。这样长序列训练的实际计算约为全注意力的一半。

</details>

## 面试高频与速查

**Q：Chinchilla 的结论是什么？20 token/参数还成立吗？** A：Chinchilla 用 `L = E + A/N^α + B/D^β` 重新拟合，在 `C ≈ 6ND` 下用拉格朗日乘子得到 `N* ∝ C^0.452`、`D* ∝ C^0.548`，参数与数据应同步扩张，约 20 token/参数是量级经验。它只最小化训练算力，不含推理；推理量大时会更偏向“小模型 + 多数据”（过度训练），如 Llama-3 8B 用 15T token（约 1875 token/参数）。所以“20:1”是起点，不是铁律。

**Q：训练算力、GPU-hours、天数怎么估？** A：`C ≈ 6ND`（前向 2、反向 4）；GPU-hours `= C / (F_eff × 3600)`，天数 `= GPU-hours / 卡数 / 24`。`F_eff = 峰值 × MFU`，大模型 MFU 常见 30%–50%；预算再加 10%–20% 失败重跑。例：7B、2T token，`C = 8.4×10^22`，按有效 400 TFLOP/s 约 58,333 GPU-hours；64 卡约 38 天。

**Q：loss spike 怎么处理？** A：先看数据（坏 batch、重复、长度异常），跳过坏 batch 往往恢复；再看数值（grad norm、logits 最大值、loss scale、attention 熵），fp16 溢出切 bf16 或调 loss scaling；不行就回滚到 spike 前 checkpoint（含优化器状态与数据位置）；最后加稳定器（降峰值 LR、延长 warmup、加大裁剪、z-loss、QK-norm、soft-capping）。不要一上来就盲目调大 warmup 掩盖数据问题。

**Q：DP、TP、PP、SP 的区别？怎么组合？** A：DP 切 batch、每卡完整模型，通信是每步梯度 all-reduce；TP 切层内权重/头，每层 all-reduce，频率高，限制单机 NVLink（常见 TP=8）；PP 按层切、阶段间点对点传激活，可跨机，代价是气泡；SP 切序列维激活，常与 TP 配合降激活显存。经验是 TP 机内、PP 跨机、DP 最外层；3D 并行就是三者组合。

**Q：流水线气泡怎么算？** A：`bubble = (p−1)/(m+p−1)`，`p` 是阶段数、`m` 是微批次数。`p=8` 时 `m=16/32/64` 分别约 30.4%/17.9%/9.9%；增大 `m` 降气泡但增激活显存，1F1B/交错式可进一步优化。

**Q：ZeRO-1/2/3 分别切什么？7.5B、8 卡是多少？** A：混合精度 Adam 模型状态 `16P`（参数 2P + 梯度 2P + 主权重 4P + m 4P + v 4P）。ZeRO-1 切优化器状态：`4P + 12P/N`；ZeRO-2 再切梯度：`2P + 14P/N`；ZeRO-3 全切：`16P/N`。7.5B、8 卡：基线 120 GB，Z1 41.25 GB，Z2 28.125 GB，Z3 15 GB；激活与缓冲另计。FSDP 对应 ZeRO-3。

**Q：为什么优化器状态是 ZeRO 的第一刀？** A：`16P` 里优化器状态占 `12P`（75%），切它收益最大，且只在优化器步通信；梯度占 2P、参数占 2P，先切收益小、通信代价高。所以先 ZeRO-1，装不下再 ZeRO-2，最后 ZeRO-3。

**Q：FlashAttention 省了什么？没省什么？** A：省 HBM 读写与 `N×N` 中间矩阵显存（`O(N²) → O(N)`），通过分块与在线 softmax 不物化完整 `S/P`，反向重算；长序列训练/预填充更快。没省 FLOPs（仍 `O(N²d)`），也不减少 KV Cache；解码显存要靠 GQA/MLA、PagedAttention、KV 量化。因果场景约省一半计算。

**Q：给你 64 张 80GB 卡训练 70B，怎么配并行？** A：先算 `16P = 1120 GB`；TP=8（机内）、PP=4（20 层/段）、DP=2，模型状态 `1120/32 = 35 GB/卡`，加激活/缓冲很紧；可叠 ZeRO-1/2，或 PP=8、DP=1（17.5 GB/卡，但气泡更深）。TP 不要跨机；PP 跨机；DP 最外。还要看 GQA 的 K/V 头能否被 TP 整除。

**Q：为什么大模型训练用 bf16 而不是 fp16？** A：fp16 只有 5 位指数，最大约 65504，梯度/激活稍大就溢出，需要 loss scaling；bf16 有 8 位指数（与 fp32 同范围）和 7 位尾数，动态范围大、无需 loss scaling，精度略低但对大模型更友好。通常 bf16 计算 + fp32 主权重/累积。

**Q：为什么训练 loss 正常，推理却很差？** A：先查训练/推理一致性（tokenizer、chat template、精度、RoPE 配置、KV Cache 实现）；再查数据污染/评测泄漏；还要看是否过拟合、是否只有训练分布内的长文。训练 loss 是平均 token 级指标，不直接等于下游任务效果。

**一句话记住：**

- 训练算力 `6ND`，GPU-hours 除以有效算力；预算要乘 MFU 与失败冗余。
- Chinchilla：参数与数据同步扩张；20 token/参数是经验，推理大就“小模型 + 多数据”。
- 16P = 2P 参数 + 2P 梯度 + 12P 优化器状态；ZeRO-1/2/3 分别 `4P+12P/N`、`2P+14P/N`、`16P/N`。
- TP 机内、PP 跨机、DP 最外；气泡 `(p−1)/(m+p−1)`。
- FlashAttention 省 IO 与激活显存，不省 FLOPs 与 KV；loss spike 先数据、再数值、再回滚、最后加稳定器。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 训练几千步后 loss 尖峰或 NaN | 坏数据、学习率过高、logits 增长、fp16 溢出或 MoE 失衡 | 查数据与梯度范数；跳过坏 batch、回滚、降学习率；启用 bf16、裁剪、z-loss、QK-norm |
| 增大 TP 后吞吐下降 | 按层 all-reduce 跨了节点，被网络延迟拖垮 | TP 限单机 NVLink（通常 ≤8）；跨节点用 PP/DP；确认头数与 GQA 的 K/V 头可整除 |
| PP 吞吐远低于理论值 | 微批次数 `m` 太小、气泡占比高；或各阶段计算量不均 | 增大 `m`、用 1F1B/交错式调度、按计算量均衡切层；先用气泡公式估算 |
| 显存按公式够，仍 OOM | 漏算激活、通信桶、碎片与瞬时 all-gather 缓冲 | 开激活重计算、用 SP 切激活、减小 batch、调 bucket；给显存留 10～30 GB 余量 |
| ZeRO-3 训练变慢很多 | 每层 all-gather 参数/梯度，通信未与计算重叠 | 优先用 ZeRO-1/2；检查通信重叠、bucket 与拓扑；仅在显存不够时用 ZeRO-3/FSDP |
| 评测分数异常高，换数据后大跌 | 测试集污染（语料含评测题或近重复） | 做 n-gram 去污染、划分严格 held-out；报告污染检查结果 |
| 按 20 token/参数规划，推理成本失控 | 只优化训练算力，忽略推理调用量 | 结合训练+推理总成本选规模；推理量大时用更小模型、更多数据 |
| 以为 FlashAttention 能解决长上下文显存 | 混淆注意力矩阵显存与 KV Cache 显存 | 训练/预填充用 FlashAttention；解码长上下文用 GQA/MLA、PagedAttention、KV 量化 |
| `torchrun` 启动即卡死、NCCL 超时 | 网卡/端口/防火墙、rank 数与环境变量不一致；或某卡 OOM 后其余卡 hang | 查 `NCCL_DEBUG=INFO`、网卡与端口；先单机 8 卡复现；设合理 `NCCL_TIMEOUT`；检查每卡显存与数据加载 |
| 开了 ZeRO-3 但吞吐暴跌、GPU 利用率低 | 每层 all-gather 太频繁、bucket 太小、CPU offload 拖慢 | 增大 bucket、开通信重叠；优先 ZeRO-1/2；offload 仅在显存极限时用，并测 PCIe 带宽 |
| 多机训练某步后 loss 突然变 NaN，单机复现不了 | 某节点坏卡/坏数据分片；或 TP/PP 通信丢包导致梯度异常 | 对比各 rank 的 loss/grad_norm；隔离节点；固定数据顺序与随机种子重跑；检查 atop/NCCL 重传计数 |
| GPU-hours 估算比实际低一半 | 用峰值算力而非 MFU；漏算重计算、失败重跑、评测与数据加载 | 用实测 MFU 与有效算力；加 20%–40% 缓冲；按 step time 反推而不是按理论峰值 |
| 数据去重后 loss 变差、模型更差 | 去重阈值过激、误删高质量数据；或配比失衡 | 抽样核对去重前后内容；分源看 token 数与质量；做消融再上线；去重与配比要联动调 |
| 全参微调显存爆掉，但推理正常 | 训练需要 16P 状态（或混合精度 16P），推理只占 2P 权重 + KV | 用 LoRA/QLoRA、冻结大部分层、梯度检查点、ZeRO-2/3；先算 16P 再选方案 |

### 排错命令与定位步骤

**第 1 步：看拓扑与卡状态，先排除硬件/网络**

```bash
# 多卡拓扑：TP 是否真的落在 NVLink 域内
nvidia-smi topo -m

# 卡状态与显存占用（1 秒采样，观察是否某卡爆显存或掉卡）
nvidia-smi --query-gpu=index,name,memory.used,memory.total,utilization.gpu,temperature.gpu --format=csv -l 1

# NCCL 调试：看走的是 NVLink 还是 PCIe/IB，是否有重传
NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,NET torchrun --nproc_per_node=8 train.py 2>&1 | tee nccl_init.log
grep -Ei "NCCL INFO|ring|tree|NET/IB|P2P" nccl_init.log | head -n 30
```

`nvidia-smi topo -m` 若显示 `SYS`/`PXB` 而不是 `NV#`，TP 跨了 PCIe/节点，吞吐下降就有解释；`NET/IB` 与重传计数高时，先查网卡与交换机。`NCCL_TIMEOUT` 不是根因，只是让 hang 更早暴露。

**第 2 步：单机小规模复现 + 打印显存与状态**

```python
import torch

# 训练循环里每隔 N 步打印（rank 0）
if step % 50 == 0:
    print(f"step={step} loss={loss.item():.4f} grad_norm={grad_norm:.3f} "
          f"lr={lr:.3e} loss_scale={scale:.0f} "
          f"mem_alloc={torch.cuda.memory_allocated()/2**30:.2f}GiB "
          f"mem_peak={torch.cuda.max_memory_allocated()/2**30:.2f}GiB")

# 怀疑显存分布：看各段占用（allocated/reserved、优化器状态、激活）
print(torch.cuda.memory_summary(device=None, abbreviated=True))

# 怀疑数值：在 backward 后检查有限性与范数
bad = not torch.isfinite(grad_norm)
if bad:
    print("non-finite grad at step", step, "loss", loss.item())
    torch.save({"step": step, "model": model.state_dict()}, "bad_step.pt")
    raise SystemExit(1)
```

若 `mem_peak` 接近卡容量、`mem_alloc` 却小很多，优先查碎片、临时 all-gather 与通信 bucket；若 `grad_norm` 长期贴近裁剪阈值，查学习率与数据；若 `loss_scale` 持续下降，fp16 在溢出，切 bf16 或检查初始化/归一化层。

**第 3 步：定位 loss spike 的 step 与数据**

```bash
# 从训练日志里找 loss 与 grad_norm 的异常点（示例：每行包含 step/loss/grad_norm）
grep -E "step=.*loss=" train.log | awk 'NR>1 && $2 ~ /loss=/{print}' | tail -n 40
# 用 Python 找突变点并打印前后 batch 的样本 id/来源
python - <<'PY'
import re
rows = []
for line in open("train.log", encoding="utf-8"):
    m = re.search(r"step=(\d+) loss=([\d.]+) grad_norm=([\d.]+)", line)
    if m:
        rows.append((int(m.group(1)), float(m.group(2)), float(m.group(3))))
for i in range(1, len(rows)):
    s, l, g = rows[i]
    prev = rows[i - 1][1]
    if l > prev * 1.5 or g > 10:
        print("spike at", s, "loss", l, "prev", prev, "grad_norm", g)
PY
```

定位到 step 后，从数据管线取该 step 的 batch（来源、长度、重复率、是否有异常字符），并对照 checkpoint 回滚；若同一批数据反复触发，删掉/修复该数据；若不同数据都触发，查学习率、精度与稳定器。

**第 4 步：核对并行配置与显存账本**

```bash
# DeepSpeed 配置里的 ZeRO 阶段与并行度
grep -E "zero_stage|stage|offload|tensor_parallel|pipeline|world_size" ds_config.json 2>/dev/null
# 训练启动命令与关键环境变量
ps -ef | grep -E "torchrun|deepspeed|train.py" | grep -v grep
env | grep -E "WORLD_SIZE|RANK|LOCAL_RANK|MASTER_ADDR|MASTER_PORT|NCCL"
```

把实际 `world_size`、TP、PP、DP 与 `16P` 账本对一遍：每卡模型状态 `≈ 16P/(TP·PP)` 再加激活与缓冲，若和日志里的 `mem_peak` 差很多，先查是不是漏算了激活、是否开了重计算、是否 `sequence_parallel` 生效。改并行前先写下预算，不要靠“加卡试试”。

### 工程实践建议

- **先问“要不要训”**：多数业务先 LoRA/QLoRA 微调或 RAG，继续预训练只在领域数据量大（数十亿 token 以上）、域差异大且有评测时考虑；全参预训练是最后手段。
- **预算按有效算力**：用实测 MFU/step time 反推，不用峰值自欺；加 20%–40% 失败与评测冗余；GPU-hours、电费/租金、存储与人力一起算。
- **数据先于规模**：去重、去污染、配比、质量过滤的收益常大于多训几个 epoch；合成数据要严格过滤与多样性监控，避免模型坍缩。
- **数值默认 bf16**：fp32 主权重、bf16 前向反向、梯度裁剪 1.0、warmup 与余弦退火；z-loss/QK-norm 仅在有证据时加，别把稳定器当万能药。
- **并行从简单到复杂**：单机先 TP/DP；多机再加 PP；ZeRO-1/2 优先，装不下再 ZeRO-3/FSDP；TP 不跨机，PP 均衡切层，DP 最外。
- **检查点与回滚是必需品**：定期保存模型 + 优化器 + 数据位置；spike 时能回滚到前一步；保留最近 N 个检查点与异常 step 的 batch 样本，别等事了才发现复现不了。
- **监控要能解释吞吐**：MFU、每步时间、通信/计算重叠、显存峰值、数据加载等待、各 rank 的 loss 与梯度范数；单看平均 loss 无法定位慢与不稳。
- **推理感知做取舍**：训完不是结束，把推理 QPS、上下文长度与单 token 成本算进总账；高调用量场景宁可小模型多数据。

## 实战小任务：给一次 7B 预训练算预算

**目标（15–30 分钟）**：假设要训练一个 7B 模型、喂 2T token，手头 64 张卡，单卡按 BF16 有效算力 400 TFLOP/s、租金 20 元/GPU-hour；算清 FLOPs、GPU-hours、天数、租金，并与 70B/1.4T、8B/15T 两个方案对比，最后给出选型建议。

**步骤 1：算 `C = 6ND`、GPU-hours、天数与租金**

```python
GPU_EFF = 400e12          # 单卡有效 FLOP/s（假设：BF16 峰值 × MFU 约 40%）
GPUS = 64
PRICE = 20.0              # 元 / GPU-hour（占位，按你的云厂商替换）

def budget(name, N, D):
    C = 6 * N * D
    gpu_hours = C / (GPU_EFF * 3600)
    days = gpu_hours / GPUS / 24
    cost = gpu_hours * PRICE
    print(f"{name:10s} N={N/1e9:5.1f}B D={D/1e12:5.2f}T C={C:.2e} "
          f"GPU-h={gpu_hours:11,.0f} days={days:6.1f} cost={cost/1e4:8.1f}万元 "
          f"tok/param={D/N:6.0f}")

budget("7B/2T", 7e9, 2e12)
budget("70B/1.4T", 70e9, 1.4e12)
budget("8B/15T", 8e9, 15e12)

# 加 15% 失败重跑与评测冗余后的预算
for name, N, D in (("7B/2T", 7e9, 2e12),):
    C = 6 * N * D
    gpu_hours = C / (GPU_EFF * 3600)
    print(f"{name} +15% 冗余: GPU-h={gpu_hours*1.15:,.0f}, 成本={gpu_hours*1.15*PRICE/1e4:.1f}万元")
```

预期输出：

```text
7B/2T      N=  7.0B D= 2.00T C=8.40e+22 GPU-h=     58,333 days=  38.0 cost=   116.7万元 tok/param=   286
70B/1.4T   N= 70.0B D= 1.40T C=5.88e+23 GPU-h=    408,333 days= 265.8 cost=   816.7万元 tok/param=    20
8B/15T     N=  8.0B D=15.00T C=7.20e+23 GPU-h=    500,000 days= 325.5 cost=  1000.0万元 tok/param=  1875
7B/2T +15% 冗余: GPU-h=67,083, 成本=134.2万元
```

**步骤 2：与 Chinchilla 最优对比**

```python
E, A, B, alpha, beta = 1.69, 406.4, 410.7, 0.34, 0.28

def loss(N, D):
    return E + A / N**alpha + B / D**beta

def optimal(C):
    K = C / 6
    N_opt = (alpha * A / (beta * B)) ** (1 / (alpha + beta)) * K ** (beta / (alpha + beta))
    return N_opt, K / N_opt

C = 6 * 7e9 * 2e12
N_opt, D_opt = optimal(C)
print(f"7B/2T: L={loss(7e9, 2e12):.4f} (D/N={2e12/7e9:.0f})")
print(f"同算力拟合最优: N*={N_opt/1e9:.1f}B D*={D_opt/1e12:.2f}T L={loss(N_opt, D_opt):.4f}")
print(f"按 20 token/参数: N={ (C/120)**0.5/1e9:.1f}B D={20*(C/120)**0.5/1e12:.2f}T L={loss((C/120)**0.5, 20*(C/120)**0.5):.4f}")
```

预期输出：

```text
7B/2T: L=2.0203 (D/N=286)
同算力拟合最优: N*=13.5B D*=1.04T L=2.0136
按 20 token/参数: N=26.5B D=0.53T L=2.0205
```

**步骤 3：算推理侧是否值得“过度训练”**

假设 7B 模型每百万 token 推理成本 0.3 元、70B 为 3 元（仅作示例参数），日调用 100 亿 token。算 30 天推理成本，讨论为什么 7B/2T 这种“过度训练”在推理量大时更划算；再给出你的选择：是 7B/2T、8B/15T 还是先做微调/调用 API。

```python
TOKENS_PER_DAY = 100e8                 # 100 亿 token / 天
for name, per_million in (("7B", 0.3), ("70B", 3.0)):
    daily = TOKENS_PER_DAY / 1e6 * per_million
    monthly = daily * 30
    print(f"{name}: 日 100 亿 token，30 天推理成本 = {monthly/1e4:.1f}万元")

# 粗算回本：70B/1.4T 比 7B/2T 多花约 700 万元训练费，推理每月省约 81 万元
extra_train = 816.7 - 116.7
monthly_saving = 90.0 - 9.0
print(f"训练差价≈{extra_train:.0f}万元，推理月省≈{monthly_saving:.0f}万元 -> 回本约 {extra_train/monthly_saving:.1f} 个月")
```

预期输出：

```text
7B: 日 100 亿 token，30 天推理成本 = 9.0万元
70B: 日 100 亿 token，30 天推理成本 = 90.0万元
训练差价≈700万元，推理月省≈81万元 -> 回本约 8.6 个月
```

注意这只算租金与 token 成本，没算 70B 需要更多卡、更复杂的并行与运维，也没算大模型带来的质量收益；真实决策要把这些一起放进表里。若质量差距值 81 万元/月以上，选 70B；若调用量还会增长、7B 的质量够用，7B/2T 或 8B/15T 的“过度训练”更划算。

**预期输出**：三张方案预算、一个 Chinchilla 对比、推理成本对比与一段选型结论。

**验收标准**：`6ND`、GPU-hours、天数换算正确；能解释 MFU 与“有效算力”为何不是峰值；能说出 `7B/2T` 的 `D/N = 286` 与 Chinchilla 20:1 的差异；推理成本假设标注清楚；最终建议结合训练与推理总成本，而不是只比训练 loss。

**可选扩展**：把 MFU 从 40% 调到 30%/50% 看成本变化；把租金改成 10/40 元；加入 64 卡变 256 卡的天数变化；算 8B/15T 相对 7B/2T 的推理节省能否在 N 个月内回本；加一个“失败重跑 20% + 存储/人力”的总预算表。

## 本章小结

- 预训练目标中，CLM 监督每个位置、与生成一致；MLM 双向但只监督 15%；去噪适合 Encoder-Decoder。数据工程决定上限：清洗、去重、配比、合成数据与去污染缺一不可。
- Chinchilla 拟合 `L(N,D) = E + A/N^α + B/D^β`，在 `C = 6ND` 下由拉格朗日乘子得 `N* ∝ C^0.452`、`D* ∝ C^0.548`；`C = 10^24` 时约 41.3B/4.04T，70B/1.4T 与拟合最优点损失差约 0.007，说明最优点附近平坦，“20:1”是量级经验。训练算力 `C ≈ 6ND`，GPU-hours 除以有效算力（峰值 × MFU），预算要加失败冗余；Chinchilla 只管训练成本，推理量大时“小模型 + 多数据”更划算。
- 稳定性靠组合拳：warmup + 余弦退火、梯度裁剪、bf16 + fp32 主权重、z-loss/QK-norm/soft-capping、`β₂ = 0.95`，以及 spike 时的数据排查、回滚与降学习率。
- 并行上，DP 切 batch、TP 切层内权重（限机内）、PP 切层（气泡 `(p−1)/(m+p−1)`）、SP 切序列激活；3D 并行按“TP 机内、PP 跨机、DP 外层”组合。
- ZeRO 把 16P 状态按阶段切分：ZeRO-1 为 `4P+12P/N`，ZeRO-2 为 `2P+14P/N`，ZeRO-3 为 `16P/N`；7.5B/8 卡从 120 GB 降到 41.25/28.125/15 GB，激活与缓冲另计。FSDP 对应 ZeRO-3。
- FlashAttention 用分块与在线 softmax 避免物化 `N×N` 矩阵，HBM 访问从约 `N² + Nd` 降到约 `N²d²/M`，额外显存从 `O(N²)` 降到 `O(N)`；它优化 IO，不改变 FLOPs 与 KV Cache。

预训练只是起点：监督微调、人类偏好对齐与高效推理部署，是后续章节的主题。

## 动手练习与思考题

**练习 1**：训练预算为 `C = 10^23` FLOPs，使用 `L(N,D) = 1.69 + 406.4/N^0.34 + 410.7/D^0.28` 与 `C = 6ND`。
1. 用拉格朗日条件求最优 `N*`、`D*` 与预测损失。
2. 若按“20 token/参数”的经验取 `D = 20N`，求对应的 `N`、`D` 与损失；与最优解差多少？
3. 若该模型推理调用量极大，你会如何调整 `N` 与 `D`？说明理由。

<details>
<summary>参考答案与解题思路</summary>

1. `K = C/6 = 1.667×10^22`。由 `αAN^(−α) = βBD^(−β)` 与 `ND = K`，得

$$
N^*=\left(\frac{0.34\times406.4}{0.28\times410.7}\right)^{1/0.62}K^{0.28/0.62}\approx 14.6\text{B}
$$

$$
D^*=K/N^*\approx 1.14\text{T}
$$

损失 `L ≈ 1.69 + 406.4/(1.46×10^10)^0.34 + 410.7/(1.14×10^12)^0.28 ≈ 2.005`。此时 `D*/N* ≈ 78`。

2. 由 `D = 20N` 与 `6ND = C` 得 `120N² = 10^23`，故 `N ≈ 28.9B`、`D ≈ 578B`。损失约 `2.012`，比最优解高约 0.007 nat；20:1 不是严格最优点，但差距很小。

3. 若推理量极大，我会选比 `N*` 更小的模型、配更多 token，即使训练损失略高，也能显著降低每次调用的权重读取与算力成本；同时重新验证小模型的能力上限，必要时用蒸馏。本质是把“训练算力最优”换成“训练+推理总拥有成本最优”。

</details>

**练习 2**：某 13B 模型用混合精度 Adam 训练，模型状态按 `16P` 计，激活约需 10 GB（不含其他缓冲），每卡可用 80 GB。
1. 用 16 卡时，分别计算基线、ZeRO-1、ZeRO-2、ZeRO-3 的每卡模型状态显存，并加上激活判断哪些能放下。
2. 若只有 8 卡，ZeRO-1 还能放下吗？至少需要哪一档？
3. 为什么优化器状态是 ZeRO 的第一刀？

<details>
<summary>参考答案与解题思路</summary>

1. 16 卡、`P = 13B`：基线 208 GB；ZeRO-1 为 `52 + 9.75 = 61.75 GB`；ZeRO-2 为 `26 + 11.375 = 37.375 GB`；ZeRO-3 为 13 GB。加 10 GB 激活后约为 218、71.75、47.38、23 GB；基线放不下，ZeRO-1/2/3 均可（ZeRO-1 余量约 8 GB，较紧）。

2. 8 卡时 ZeRO-1 为 `52 + 19.5 = 71.5 GB`，加激活 81.5 GB，放不下；ZeRO-2 为 `26 + 22.75 = 48.75 GB`（加激活约 58.75 GB），可放下；ZeRO-3 为 26 GB。至少需要 ZeRO-2，或减少激活/用重计算。

3. 每参数 16 字节中，优化器状态（master 4 + m 4 + v 4）占 12 字节即 75%，是最大头；按数据并行度切分（ZeRO-1）就能把最大一块降为 `1/N`，而参数与梯度只占 4 字节，切分收益小、通信代价高。因此“先切优化器、再切梯度、最后切参数”性价比最高。

</details>

**练习 3**：某 70B 模型在 64 张卡上训练，计划用 TP=8、PP=4、DP=2，每层 80 层，模型状态按 `16P` 计，暂不考虑 ZeRO。
1. 计算每卡模型状态显存，以及每段流水线的层数。
2. 若微批次数 `m = 16、32、64`，分别计算流水线气泡率。
3. 为什么 TP 通常限制在单机 8 卡内，而 PP 可以跨节点？如果把 TP 改成 16、PP 改成 2，会有什么问题？

<details>
<summary>参考答案与解题思路</summary>

1. 模型状态 `16×70 = 1120 GB`，按 `TP×PP = 32` 切分，每卡 `1120/32 = 35 GB`；每段 `80/4 = 20` 层；DP=2 为两份数据副本。35 GB 之外还要放激活、KV Cache、通信桶与碎片，80 GB 卡需控制 batch 与重计算，或叠加 ZeRO-1/2。

2. 气泡率 `= (p−1)/(m+p−1)`，`p = 4`：`m = 16/32/64` 时分别为 `3/19 ≈ 15.8%`、`3/35 ≈ 8.6%`、`3/67 ≈ 4.5%`。微批次越多气泡越小，但激活显存越高。

3. TP 每层都要 all-reduce，频率高、单次量级 `B·S·d`，依赖机内 NVLink 的高带宽低延迟；跨节点走 InfiniBand 会让通信成为瓶颈。PP 只在阶段边界传一次激活，量级小、频率低，可跨节点，代价是气泡与阶段均衡。若 TP=16、PP=2：TP 跨节点会严重拖慢；且 TP=16 要求注意力头与 GQA 的 K/V 头可整除或复制，约束更强。一般保持 TP≤8，把额外维度给 PP/DP。

</details>

**练习 4**：对 `N = 8192`、`h = 32`、`d = 128`、fp16、单头维度 128 的注意力：
1. 若显式物化 `S` 与 `P`，仅这两个 `N × N` 矩阵共占多少显存？输出 `O` 占多少？
2. 标准实现与 FlashAttention 的 HBM 访问量、显存复杂度分别是什么量级？为什么 FlashAttention 不减少 FLOPs 却能加速？
3. 解码阶段上下文为 8192 时，FlashAttention 能否替代 GQA/MLA 或 PagedAttention？为什么？

<details>
<summary>参考答案与解题思路</summary>

1. 单个 `N × N` 的 fp16 矩阵：`8192² × 2 = 134,217,728 B = 128 MiB`；32 个头共 `128 MiB × 32 = 4 GiB`。若 `S`、`P` 同时存在则 8 GiB。输出 `O` 为 `N × d`：`8192 × 128 × 2 × 32 = 64 MiB`。

2. 标准实现 HBM 访问为 `Θ(N² + Nd)`，需存 `N × N` 的 `S`/`P`，显存 `O(N²)`；FlashAttention 分块后 HBM 访问约 `Θ(N²d²/M)`（`M` 为 SRAM 元素数），额外显存降到 `O(N)`（输出、`m,l` 与重算所需的 Q/K/V）。两者 FLOPs 同为 `O(N²d)`；加速来自更少的 HBM 读写、片上复用与因果块跳过，而非减少乘加。`d = 128`、`M ≈ 2.5×10^4` 时 `d²/M ≈ 0.64`，访存仍明显下降。

3. 不能替代。FlashAttention 优化“给定 K/V 后如何算注意力”的内核 IO，不改变每 token 需缓存的 K/V 大小，也不管理 KV 显存分配；解码的显存与带宽由 KV Cache 决定，需要 GQA/MLA 压缩 K/V，或用 PagedAttention 减少碎片、提高 batch，再配合 KV 量化。三者互补：训练/预填充用 FlashAttention，解码用 GQA/MLA 加 PagedAttention。

</details>
