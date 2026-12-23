---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 4
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 04 · 预训练、Scaling Laws 与分布式并行
summary: 梳理预训练目标与数据工程，手算 Chinchilla 缩放律最优分配，剖析训练稳定性、DP/TP/PP/SP 并行与 ZeRO 显存账本及 FlashAttention 的 IO 优化。
---

## 本章目标与前置知识

前三章回答了“模型长什么样”；本章回答“怎样把它训出来”。预训练是算力、数据与系统工程的联合优化：目标函数决定学会什么，数据决定上限，缩放律决定给定算力下造多大模型、喂多少 token，并行与显存决定能否落地，稳定性决定能否跑完。

读完本章你应当能够：

- 说清 CLM/MLM/去噪的差异，并描述数据管线（清洗、去重、配比、合成数据、去污染）。
- 写出 Chinchilla 损失并用拉格朗日乘子求最优 $N^*$、$D^*$，解释“20 token/参数”的经验与局限。
- 诊断 loss spike、梯度爆炸与 fp16 溢出，用 warmup、梯度裁剪、z-loss、bf16 等稳定训练。
- 区分 DP/TP/PP/SP 的切分对象、通信与瓶颈，计算流水线气泡与 3D 并行配置。
- 推导 ZeRO-1/2/3 的 16P 账本，手算给定模型与卡数的每卡显存。
- 解释 FlashAttention 的在线 softmax、IO 复杂度与显存节省。

**前置知识**：第 2、3 章的 Transformer 与 KV Cache；矩阵乘法 FLOPs、显存换算与交叉熵；了解 GPU 的 HBM/SRAM 层次。

## 预训练目标与数据工程

### 三种目标：CLM、MLM 与去噪

**因果语言建模（CLM）**是 Decoder-only 模型的默认目标：对序列 $x_1,\dots,x_T$，最小化

$$
\mathcal{L}_{\text{CLM}}=-\frac{1}{T}\sum_{t=1}^{T}\log P_\theta\left(x_t\mid x_{<t}\right)
$$

实现时输入与标签错开一位，所有位置都计算损失（padding 除外）；因果掩码保证位置 $t$ 看不到未来，一次前向即可并行算出全部预测。**掩码语言建模（MLM）**是 Encoder-only 的目标：随机遮挡 15% 的 token（80% 换成 `[MASK]`、10% 随机、10% 不变），让模型用左右上下文还原；它只有被遮位置产生监督，优点是可以双向建模，缺点是没有直接的自回归生成接口。**去噪目标**介于两者之间：T5 把输入中的若干连续片段替换成哨兵 token，让解码器重建被破坏的部分；BART 用多种加噪方式训练去噪器；UL2 则把多种去噪器混合起来。这类目标天然适配 Encoder-Decoder 结构。

| 目标 | 输入/掩码方式 | 预测对象 | 监督密度 | 代表模型 |
| --- | --- | --- | --- | --- |
| CLM | 因果掩码，输入与标签错位 | 下一个 token | 每个位置 | GPT、Llama、Qwen |
| MLM | 随机遮 15%（80/10/10） | 被遮 token | 仅被遮位置 | BERT、RoBERTa |
| 去噪 | 片段替换哨兵/加噪 | 被破坏片段 | 被破坏位置 | T5、BART、UL2 |

目标函数决定能力形态：CLM 对齐生成，MLM 擅长表示，去噪适合“输入-输出”映射。现代大模型几乎都用 CLM；但数据配比、课程与监督形式（长上下文、代码、数学）会显著改变能力，这也是数据工程重要的原因。

### 数据管线：从网页到可用 token

工业级预训练语料通常经过五道工序：

1. **采集与抽取**：从网页、代码、书籍、论文、百科、多语种语料获取文本；HTML/PDF 抽成纯文本、识别语言、移除导航与模板。来源多样性决定知识面与风格。
2. **清洗与质量过滤**：用启发式规则（长度、符号比例、重复行）与质量分类器筛掉低质页面，并做安全过滤。经验是“质量优先于数量”。
3. **去重**：哈希精确去重 + MinHash/LSH 或 SimHash 近重复检测，覆盖文档级与子串级。重复文本会让模型记住原文、浪费算力、放大污染；去重还能提升泛化与稳定性。
4. **配比（mixture）**：给网页、代码、数学、多语种等分配权重，常用温度采样 $p_i\propto w_i^{1/T}$ 平滑，避免大语料淹没小语料。代码/数学比例提高常带动推理，但可能牺牲语言流畅度；配比值得系统消融。
5. **合成数据与去污染**：合成数据（改写、教材式讲解、推理链）能低成本扩充稀缺能力，但须过滤、去重、保多样性，否则会同质化甚至“模型坍缩”。**去污染**是把评测集/测试题的近重复内容从训练语料剔除（常用 n-gram 重叠检测），否则基准分数虚高。

数据预算上，Chinchilla 的经验是约 **20 token/参数**；现代模型常大幅“过度训练”：Llama-3 8B 用约 15T token（约 1875 token/参数），70B 用 15T（约 214/参数），DeepSeek-V3 约 14.8T。训练是一次性成本、推理是长期成本；调用量大时，更小模型配更多数据的总拥有成本更低。另一个经验是尽量在**唯一数据上只训一个 epoch**，重复多轮会加剧记忆与过拟合。

## Chinchilla 缩放律与算力最优分配

### 损失函数与拟合常数

缩放律研究损失如何随模型、数据、算力变化。Kaplan 等人的早期工作给出 $N\propto C^{0.73}$、$D\propto C^{0.27}$，倾向把算力优先堆到参数；Chinchilla 重新拟合后发现两者应近似同步扩张。其参数化损失为：

$$
L(N,D)=E+\frac{A}{N^{\alpha}}+\frac{B}{D^{\beta}}
$$

其中 $N$ 是非嵌入参数量、$D$ 是训练 token 数，$E$ 是不可约损失；拟合得 $E=1.69$、$A=406.4$、$B=410.7$、$\alpha=0.34$、$\beta=0.28$。训练算力近似为：

$$
C\approx 6ND
$$

系数 6 来自前向约 $2ND$、反向约 $4ND$；这里只统计矩阵乘主体，长序列下注意力二次项另算。给定 $C$，问题变成：

$$
\min_{N,D}\; E+\frac{A}{N^{\alpha}}+\frac{B}{D^{\beta}}\qquad \text{s.t.}\quad 6ND=C
$$

### 拉格朗日推导

把约束写成 $D=K/N$，令 $K=C/6$，代入得单变量函数：

$$
F(N)=A N^{-\alpha}+B K^{-\beta}N^{\beta}
$$

对 $N$ 求导并令其为 0：

$$
-\alpha A N^{-\alpha-1}+\beta B K^{-\beta}N^{\beta-1}=0
\;\Longrightarrow\;
\alpha A N^{-\alpha}=\beta B D^{-\beta}
$$

这个条件意味着**参数项的边际收益等于数据项的边际收益**。整理得闭式解：

$$
N^{*}=\left(\frac{\alpha A}{\beta B}\right)^{\frac{1}{\alpha+\beta}}K^{\frac{\beta}{\alpha+\beta}},\qquad
D^{*}=\frac{K}{N^{*}}
$$

代入 $\alpha=0.34$、$\beta=0.28$，有 $N^{*}\propto C^{0.452}$、$D^{*}\propto C^{0.548}$：数据量应比参数量扩张略快，数据/参数比缓慢上升。下面代码把闭式解与“20 token/参数”经验点放在一起对比：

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

**代入数字**：$C=10^{24}$ 时 $N^*\approx41.3\text{B}$、$D^*\approx4.04\text{T}$，预测损失约 1.911；把 $N$ 拉到 100B（数据降到 1.67T）损失约 1.919，缩到 20B（数据升到 8.33T）约 1.917——最优点附近很平坦。

这里有一个容易混淆的点：Chinchilla 的著名经验是 **70B 配 1.4T（约 20 token/参数）**，对应约 $5.88\times10^{23}$ FLOPs；但把拟合的 $A,B,\alpha,\beta$ 直接代入拉格朗日优化，同一算力下最优点是约 32.5B/3.02T，预测损失只差约 0.007。这说明**最优点附近损失面极其平坦，“20:1”是量级经验，不是从这组常数严格推出的唯一点**；拟合口径与数据质量都会移动它。工程上要避免“模型太大而数据严重不足”或“数据过度重复”，并在训练与推理成本间联合优化。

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

## 训练稳定性：从 warmup 到 loss spike

大模型训练动辄数月、数千张卡，最怕的不是慢，而是**中途发散**：loss 尖峰（spike）、梯度暴涨、NaN，甚至几十步后回不来。以下手段是标准配置。

### 学习率调度与 warmup

训练初期 Adam 的二阶矩估计不可靠，参数又远离最优点，过大的学习率很容易把模型推入坏区域。**线性 warmup** 在最初 $T_w$ 步把学习率从 0 升到峰值，再按余弦退火下降到峰值的 10% 左右：

$$
\eta_t=\eta_{\max}\cdot\min\left(1,\frac{t}{T_w}\right)\cdot\frac{1}{2}\left[1+\cos\left(\pi\frac{\max(0,t-T_w)}{T-T_w}\right)\right]
$$

7B 级模型常用峰值学习率 $3\times10^{-4}$、warmup 约 2000 步；更大模型用更小的峰值（如 $1.5\times10^{-4}$）和更长 warmup。经验是：**batch 越大、模型越深、数据越杂，峰值应越保守**；warmup 通常占总步数的 0.1%～2%。

### 梯度裁剪与数值精度

**全局梯度裁剪（gradient clipping）**把整个参数梯度的 L2 范数限制在阈值 $c$（常用 1.0）：

$$
g\leftarrow g\cdot\min\left(1,\frac{c}{\|g\|_2}\right)
$$

它切掉“方向对但步子太大”的更新，是应对偶发尖峰最廉价的安全带；同时要监控梯度范数，长期贴近阈值往往说明学习率或数据有问题。

**bf16 与 fp16** 也影响稳定性。fp16 只有 5 位指数，最大约 65504，梯度或激活稍大就溢出，必须配合 loss scaling；bf16 有 8 位指数（与 fp32 同量级）和 7 位尾数，动态范围大、无需 loss scaling，精度略低但对大模型更友好。现代训练通常用“**fp32 主权重 + bf16 计算**”：前向/反向 bf16，参数更新保留 fp32 副本。

### loss spike 的成因与处理

**loss spike** 指 loss 在若干步内突然抬升，常伴随梯度范数激增。常见成因：脏数据、学习率过高、注意力 logits 持续增长、MoE 路由失衡、数值溢出。处理流程：

1. **先看数据**：检查 spike 前后 batch 的来源、长度与重复度；坏 batch 跳过并重载数据往往就能恢复。
2. **再看数值**：检查梯度范数、logits 最大值、attention 熵与 loss scale；fp16 溢出应切 bf16 或调 loss scaling。
3. **回滚**：若跳过后仍不恢复，从 spike 前检查点回滚（连同优化器状态），跳过可疑数据段继续训练；这是标准操作。
4. **加稳定器**：降低峰值学习率、延长 warmup、加大裁剪；必要时启用 z-loss、QK-norm 或 logit soft-capping。

**z-loss** 是 PaLM 等模型使用的稳定项，用来约束 softmax 的归一化常数：

$$
\mathcal{L}_{z}=\lambda\left(\log\sum_{j=1}^{V}e^{z_j}\right)^2
$$

其中 $z_j$ 是输出 logits，$\lambda$ 常取 $10^{-4}$ 量级。logits 整体变大时，$\log\sum e^{z_j}$ 增大，z-loss 惩罚它把 logits 拉回合理范围，避免 softmax 过度尖锐、梯度消失与溢出；对 MoE 的 router logits 同样适用。**QK-norm** 在点积前归一化 query/key，限制注意力 logits；**logit soft-capping** 用 $\text{cap}\cdot\tanh(z/\text{cap})$ 压缩 logits；Adam 的 $\beta_2$ 从 0.999 降到 0.95 能让二阶矩更快响应梯度尺度变化。这些手段按“数据 → 学习率 → 数值精度 → 结构稳定器”逐层加防线。

| 手段 | 做法 | 主要作用 |
| --- | --- | --- |
| Warmup + 余弦退火 | 峰值学习率前线性升温，之后余弦下降 | 避免早期大步长破坏参数 |
| 梯度裁剪 | 全局 L2 范数超过阈值则缩放 | 抑制偶发梯度尖峰 |
| bf16 + fp32 主权重 | 前向反向 bf16，参数更新 fp32 | 扩大动态范围，避免 fp16 溢出 |
| z-loss | $\lambda(\log\sum e^{z_j})^2$ | 约束 logits 规模，稳定 softmax |
| QK-norm / soft-capping | 归一化 Q/K 或压缩 logits | 防止注意力分数爆炸 |
| $\beta_2=0.95$ | 调小 Adam 二阶矩衰减 | 更快适应梯度尺度变化 |

## 并行策略：DP、TP、PP 与 SP

模型或数据放不进单卡时就必须切分，四条路线切的东西不同，通信模式也不同。

**数据并行（DP）**把 batch 切成 $N$ 份，每卡放完整模型、处理一份数据，反向结束对所有卡梯度做 **all-reduce** 求平均；Ring all-reduce 下每卡通信量约 $\frac{2(N-1)}{N}P$ 个元素。通信每步一次，适合最外层；缺点是每卡存完整模型状态——ZeRO/FSDP 正为此而生。

**张量并行（TP）**切分单层权重：Megatron-LM 用“列并行 + 行并行”，注意力按头切 Q/K/V 与输出投影，MLP 切隐藏维，两个线性层分别做列/行切，中间用一次 all-reduce 汇总；前向、反向都需 all-reduce。每层通信量约 $B\cdot S\cdot d$ 个元素，但**每层都通信**，频率极高，因此 TP 通常限制在单机 NVLink 内（常见 TP=8）。TP 要求头数与隐藏维可整除；GQA 下 K/V 头少（如 8），TP 大于它时需复制或调整分组。

**流水线并行（PP）**按层把模型切成 $p$ 段，每段放在不同卡上，前向按阶段传递激活、反向按阶段回传梯度；为减少空闲，把一个 batch 切成 $m$ 个微批次（micro-batch）轮流填充流水线。**气泡率**（空闲时间占比）为：

$$
\text{bubble}=\frac{p-1}{m+p-1}
$$

例如 $p=8$ 时，$m=16/32/64$ 的气泡分别为 30.4%/17.9%/9.9%。增加微批次能压气泡，但增加激活显存；1F1B 与交错式调度可进一步降低空闲。PP 只在阶段边界通信，量级小、适合跨节点，代价是气泡与阶段均衡。

**序列并行（SP）**切激活的序列维：把 LayerNorm、dropout、残差等沿序列切到多卡，进注意力/MLP 前 all-gather、之后 reduce-scatter，降低激活显存；通常与 TP 配合（Megatron sequence parallel）。长序列还会用上下文并行/环形注意力。

| 策略 | 切分对象 | 通信原语 | 通信量级与频次 | 适用场景与瓶颈 |
| --- | --- | --- | --- | --- |
| DP | 数据 batch | 梯度 all-reduce | 每步约 $\frac{2(N-1)}{N}P$，频次低 | 通用；每卡需放全模型状态 |
| TP | 层内权重/头 | 激活 all-reduce | 每层约 $B S d$，频次高 | 单机 NVLink；跨节点延迟大 |
| PP | 按层分段 | 点对点激活 | 阶段边界约 $B S d$，频次低 | 跨节点；气泡与阶段均衡 |
| SP | 序列维激活 | all-gather / reduce-scatter | 每层约 $B S d/TP$ | 与 TP 配合，降激活显存 |
| ZeRO/FSDP | 参数/梯度/优化器状态 | all-gather / reduce-scatter | 按阶段切分，见下节 | 大模型显存瓶颈；通信更频繁 |

**3D 并行的典型配置**：70B 模型、64 张卡，TP=8（机内）、PP=4（每段 20 层）、DP=2。模型状态约 $16P/(TP\cdot PP)=1120/32=35\text{ GB}$/卡（未计 ZeRO），加上激活、缓冲与通信桶，80 GB 卡较紧；可叠 ZeRO-1/2 或改为 TP=8、PP=8、DP=1（17.5 GB/卡，但气泡更深）。经验：**TP 放机内、PP 跨机、DP 放最外层**。

## ZeRO 显存账本

### 16P 分解

混合精度 Adam 训练下，每个参数对应 5 份状态：

- fp16/bf16 参数：$2P$ 字节；
- fp16/bf16 梯度：$2P$ 字节；
- fp32 主权重（master weights）：$4P$ 字节；
- Adam 一阶矩 $m$：$4P$ 字节；
- Adam 二阶矩 $v$：$4P$ 字节。

合计 $16P$ 字节。以 7.5B 模型为例，$16\times7.5=120\text{ GB}$，单卡根本放不下；而其中优化器状态（master + m + v）就有 $12P=90\text{ GB}$，占 75%。**ZeRO（Zero Redundancy Optimizer）**的思路就是把这些状态切到 $N$ 张卡上，用通信换显存：

| 阶段 | 切分内容 | 每卡模型状态显存 | 通信特点 |
| --- | --- | --- | --- |
| 基线 | 不切分 | $16P$ | 无额外通信 |
| ZeRO-1 | 优化器状态 | $4P+\dfrac{12P}{N}$ | 每步 all-gather 优化器状态 |
| ZeRO-2 | 梯度 + 优化器状态 | $2P+\dfrac{14P}{N}$ | 反向 reduce-scatter 梯度，all-gather 优化器状态 |
| ZeRO-3 | 参数 + 梯度 + 优化器状态 | $\dfrac{16P}{N}$ | 每层 all-gather 参数、reduce-scatter 梯度，通信最频繁 |

**代入数字**：7.5B 模型、8 卡：基线 120 GB；ZeRO-1 为 $4\times7.5+12\times7.5/8=30+11.25=41.25\text{ GB}$；ZeRO-2 为 $15+13.125=28.125\text{ GB}$；ZeRO-3 为 15 GB。70B 模型、64 卡：基线 1120 GB；ZeRO-1 约 293.1 GB；ZeRO-2 约 155.3 GB；ZeRO-3 为 17.5 GB。下面代码直接计算这四组数：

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

## FlashAttention：用 IO 换速度

### 标准注意力的访存问题

第 2 章的注意力实现会显式算出 $S=QK^\top/\sqrt{d}$ 与 $P=\mathrm{softmax}(S)$，再算 $PV$。对每个头，$S$ 与 $P$ 都是 $N\times N$：当 $N=8192$、32 头、fp16 时，仅一个 $S$ 就要 $8192^2\times2\times32\approx4\text{ GiB}$，还要反复写出、读回做 softmax 与矩阵乘。GPU 算力早已过剩，瓶颈常在 HBM 读写。**FlashAttention** 不做近似，而是**分块 + 在线 softmax + 反向重计算**：Q、K/V 分块搬进片上 SRAM，永远不把完整 $N\times N$ 写回 HBM。

### 在线 softmax

对一行 query，标准 softmax 要先看到所有 key 才能算归一化。在线 softmax 维护三个量：当前最大值 $m$、当前指数和 $l$、当前加权输出 $\mathrm{acc}$。每来一个新 K/V 块，先算块内分数 $S$，再更新：

$$
m_{\text{new}}=\max\left(m,\ \mathrm{rowmax}(S)\right),\qquad
\alpha=e^{\,m-m_{\text{new}}}
$$

$$
l_{\text{new}}=\alpha\,l+\mathrm{rowsum}\left(e^{\,S-m_{\text{new}}}\right),\qquad
\mathrm{acc}_{\text{new}}=\alpha\,\mathrm{acc}+e^{\,S-m_{\text{new}}}V_{\text{block}}
$$

最后输出 $\mathrm{acc}/l$。它与一次性 softmax 完全等价：最大值被刷新时，旧累加量按 $e^{m-m_{\text{new}}}$ 缩放，归一化因子同步缩放，比值不变。下面用 NumPy 对比：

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

结果在浮点误差内完全一致；标准实现存 $128^2=16{,}384$ 个分数，分块每块只需 $32^2=1{,}024$ 个。真实实现里块大小由 SRAM 决定，反向用保存的 $m,l$ 与重算的块内分数恢复 softmax，不必保存 $N\times N$ 的 $P$。

### IO 复杂度与显存节省

记 SRAM 能容纳 $M$ 个元素，Q 块大小 $B_r\approx M/d$。每个 Q 块都要把全部 K、V（各 $N\times d$）读一遍，共 $N/B_r$ 个 Q 块，于是总 HBM 访问约：

$$
\Theta\left(\frac{N}{B_r}\cdot Nd\right)=\Theta\left(\frac{N^2d^2}{M}\right)
$$

而标准实现把 $N\times N$ 的 $S$、$P$ 写出又读回，HBM 访问为 $\Theta(N^2+Nd)$。当 $d^2\ll M$ 时（如 $d=64$、$M\approx2.5$ 万个 fp32 元素，$d^2/M\approx0.16$）访存显著更少；$d=128$ 时 $d^2/M\approx0.64$，仍有收益。显存从 $O(N^2)$ 降到 $O(N)$：只保存输出 $O(Nd)$、统计量 $m,l$ 共 $O(N)$ 与重算所需的 Q/K/V；反向多算一遍注意力，但省下的访存与显存更值钱。

工程要点：**因果注意力**只算下三角块，约省一半计算与 IO；FlashAttention-2 改进工作划分，FlashAttention-3 面向 Hopper；PyTorch 2.x 的 `scaled_dot_product_attention` 会自动分派到 FlashAttention 后端。需要强调：**FlashAttention 优化注意力内核的 IO，不减少 KV Cache，也不改变 $O(N^2)$ FLOPs**；解码的 KV 显存与读取仍要靠 GQA/MLA、PagedAttention 与 KV 量化。

| 优化 | 作用层次 | 主要收益 | 不改变什么 |
| --- | --- | --- | --- |
| FlashAttention | 注意力内核的 HBM/SRAM IO | 长序列训练/预填充更快，显存 $O(N^2)\to O(N)$ | FLOPs 仍是 $O(N^2d)$，KV Cache 不变 |
| GQA/MQA/MLA | KV Cache 的存储结构 | 解码显存与带宽下降数倍 | 不减少查询头数（MQA 除外）与模型层数 |
| PagedAttention | KV Cache 的显存管理 | 减少碎片、提高 batch 与吞吐 | 不改变单 token 的 KV 大小 |
| 激活重计算 | 训练激活显存 | 用算力换显存，支持更大 batch/序列 | 不减少模型状态显存 |

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 训练几千步后 loss 尖峰或 NaN | 坏数据、学习率过高、logits 增长、fp16 溢出或 MoE 失衡 | 查数据与梯度范数；跳过坏 batch、回滚、降学习率；启用 bf16、裁剪、z-loss、QK-norm |
| 增大 TP 后吞吐下降 | 按层 all-reduce 跨了节点，被网络延迟拖垮 | TP 限单机 NVLink（通常 ≤8）；跨节点用 PP/DP；确认头数与 GQA 的 K/V 头可整除 |
| PP 吞吐远低于理论值 | 微批次数 $m$ 太小、气泡占比高；或各阶段计算量不均 | 增大 $m$、用 1F1B/交错式调度、按计算量均衡切层；先用气泡公式估算 |
| 显存按公式够，仍 OOM | 漏算激活、通信桶、碎片与瞬时 all-gather 缓冲 | 开激活重计算、用 SP 切激活、减小 batch、调 bucket；给显存留 10～30 GB 余量 |
| ZeRO-3 训练变慢很多 | 每层 all-gather 参数/梯度，通信未与计算重叠 | 优先用 ZeRO-1/2；检查通信重叠、bucket 与拓扑；仅在显存不够时用 ZeRO-3/FSDP |
| 评测分数异常高，换数据后大跌 | 测试集污染（语料含评测题或近重复） | 做 n-gram 去污染、划分严格 held-out；报告污染检查结果 |
| 按 20 token/参数规划，推理成本失控 | 只优化训练算力，忽略推理调用量 | 结合训练+推理总成本选规模；推理量大时用更小模型、更多数据 |
| 以为 FlashAttention 能解决长上下文显存 | 混淆注意力矩阵显存与 KV Cache 显存 | 训练/预填充用 FlashAttention；解码长上下文用 GQA/MLA、PagedAttention、KV 量化 |

## 本章小结

- 预训练目标中，CLM 监督每个位置、与生成一致；MLM 双向但只监督 15%；去噪适合 Encoder-Decoder。数据工程决定上限：清洗、去重、配比、合成数据与去污染缺一不可。
- Chinchilla 拟合 $L(N,D)=E+A/N^\alpha+B/D^\beta$，在 $C=6ND$ 下由拉格朗日乘子得 $N^*\propto C^{0.452}$、$D^*\propto C^{0.548}$；$C=10^{24}$ 时约 41.3B/4.04T。70B/1.4T 与拟合最优点损失差约 0.007；实际还要考虑推理成本。
- 稳定性靠组合拳：warmup + 余弦退火、梯度裁剪、bf16 + fp32 主权重、z-loss/QK-norm/soft-capping、$\beta_2=0.95$，以及 spike 时的数据排查、回滚与降学习率。
- 并行上，DP 切 batch、TP 切层内权重（限机内）、PP 切层（气泡 $(p-1)/(m+p-1)$）、SP 切序列激活；3D 并行按“TP 机内、PP 跨机、DP 外层”组合。
- ZeRO 把 16P 状态按阶段切分：ZeRO-1 为 $4P+12P/N$，ZeRO-2 为 $2P+14P/N$，ZeRO-3 为 $16P/N$；7.5B/8 卡从 120 GB 降到 41.25/28.125/15 GB，激活与缓冲另计。
- FlashAttention 用分块与在线 softmax 避免物化 $N\times N$ 矩阵，HBM 访问从 $\Theta(N^2+Nd)$ 降到约 $\Theta(N^2d^2/M)$，额外显存从 $O(N^2)$ 降到 $O(N)$；它优化 IO，不改变 FLOPs 与 KV Cache。

预训练只是起点：监督微调、人类偏好对齐与高效推理部署，是后续章节的主题。

## 动手练习与思考题

**练习 1**：训练预算为 $C=10^{23}$ FLOPs，使用 $L(N,D)=1.69+406.4/N^{0.34}+410.7/D^{0.28}$ 与 $C=6ND$。
1. 用拉格朗日条件求最优 $N^*$、$D^*$ 与预测损失。
2. 若按“20 token/参数”的经验取 $D=20N$，求对应的 $N$、$D$ 与损失；与最优解差多少？
3. 若该模型推理调用量极大，你会如何调整 $N$ 与 $D$？说明理由。

<details>
<summary>参考答案与解题思路</summary>

1. $K=C/6=1.667\times10^{22}$。由 $\alpha A N^{-\alpha}=\beta B D^{-\beta}$ 与 $ND=K$，得
   $$
   N^*=\left(\frac{0.34\times406.4}{0.28\times410.7}\right)^{1/0.62}K^{0.28/0.62}\approx 14.6\text{B}
   $$
   $$
   D^*=K/N^*\approx 1.14\text{T}
   $$
   损失 $L\approx1.69+406.4/(1.46\times10^{10})^{0.34}+410.7/(1.14\times10^{12})^{0.28}\approx2.005$。此时 $D^*/N^*\approx78$。
2. 由 $D=20N$ 与 $6ND=C$ 得 $120N^2=10^{23}$，故 $N\approx28.9\text{B}$、$D\approx578\text{B}$。损失约 $1.69+406.4/(2.89\times10^{10})^{0.34}+410.7/(5.78\times10^{11})^{0.28}\approx2.012$，比最优解高约 0.007 nat；20:1 不是严格最优点，但差距很小。
3. 若推理量极大，我会选比 $N^*$ 更小的模型、配更多 token，即使训练损失略高，也能显著降低每次调用的权重读取与算力成本；同时重新验证小模型的能力上限，必要时用蒸馏。本质是把“训练算力最优”换成“训练+推理总拥有成本最优”。

</details>

**练习 2**：某 13B 模型用混合精度 Adam 训练，模型状态按 $16P$ 计，激活约需 10 GB（不含其他缓冲），每卡可用 80 GB。
1. 用 16 卡时，分别计算基线、ZeRO-1、ZeRO-2、ZeRO-3 的每卡模型状态显存，并加上激活判断哪些能放下。
2. 若只有 8 卡，ZeRO-1 还能放下吗？至少需要哪一档？
3. 为什么优化器状态是 ZeRO 的第一刀？

<details>
<summary>参考答案与解题思路</summary>

1. 16 卡、$P=13\text{B}$：基线 208 GB；ZeRO-1 为 $52+9.75=61.75\text{ GB}$；ZeRO-2 为 $26+11.375=37.375\text{ GB}$；ZeRO-3 为 13 GB。加 10 GB 激活后约为 218、71.75、47.38、23 GB；基线放不下，ZeRO-1/2/3 均可（ZeRO-1 余量约 8 GB，较紧）。
2. 8 卡时 ZeRO-1 为 $52+19.5=71.5\text{ GB}$，加激活 81.5 GB，放不下；ZeRO-2 为 $26+22.75=48.75\text{ GB}$（加激活约 58.75 GB），可放下；ZeRO-3 为 26 GB。至少需要 ZeRO-2，或减少激活/用重计算。
3. 每参数 16 字节中，优化器状态（master 4 + m 4 + v 4）占 12 字节即 75%，是最大头；按数据并行度切分（ZeRO-1）就能把最大一块降为 $1/N$，而参数与梯度只占 4 字节，切分收益小、通信代价高。因此“先切优化器、再切梯度、最后切参数”性价比最高。

</details>

**练习 3**：某 70B 模型在 64 张卡上训练，计划用 TP=8、PP=4、DP=2，每层 80 层，模型状态按 $16P$ 计，暂不考虑 ZeRO。
1. 计算每卡模型状态显存，以及每段流水线的层数。
2. 若微批次数 $m=16$、32、64，分别计算流水线气泡率。
3. 为什么 TP 通常限制在单机 8 卡内，而 PP 可以跨节点？如果把 TP 改成 16、PP 改成 2，会有什么问题？

<details>
<summary>参考答案与解题思路</summary>

1. 模型状态 $16\times70=1120\text{ GB}$，按 TP×PP=32 切分，每卡 $1120/32=35\text{ GB}$；每段 $80/4=20$ 层；DP=2 为两份数据副本。35 GB 之外还要放激活、KV Cache、通信桶与碎片，80 GB 卡需控制 batch 与重计算，或叠加 ZeRO-1/2。
2. 气泡率 $=(p-1)/(m+p-1)$，$p=4$：$m=16/32/64$ 时分别为 $3/19\approx15.8\%$、$3/35\approx8.6\%$、$3/67\approx4.5\%$。微批次越多气泡越小，但激活显存越高。
3. TP 每层都要 all-reduce，频率高、单次量级 $B S d$，依赖机内 NVLink 的高带宽低延迟；跨节点走 InfiniBand 会让通信成为瓶颈。PP 只在阶段边界传一次激活，量级小、频率低，可跨节点，代价是气泡与阶段均衡。若 TP=16、PP=2：TP 跨节点会严重拖慢；且 TP=16 要求注意力头与 GQA 的 K/V 头可整除或复制，约束更强。一般保持 TP≤8，把额外维度给 PP/DP。

</details>

**练习 4**：对 $N=8192$、$h=32$、$d=128$、fp16、单头维度 128 的注意力：
1. 若显式物化 $S$ 与 $P$，仅这两个 $N\times N$ 矩阵共占多少显存？输出 $O$ 占多少？
2. 标准实现与 FlashAttention 的 HBM 访问量、显存复杂度分别是什么量级？为什么 FlashAttention 不减少 FLOPs 却能加速？
3. 解码阶段上下文为 8192 时，FlashAttention 能否替代 GQA/MLA 或 PagedAttention？为什么？

<details>
<summary>参考答案与解题思路</summary>

1. 单个 $N\times N$ 的 fp16 矩阵：$8192^2\times2=134{,}217{,}728\text{ B}=128\text{ MiB}$；32 个头共 $128\text{ MiB}\times32=4\text{ GiB}$。若 $S$、$P$ 同时存在则 8 GiB。输出 $O$ 为 $N\times d$：$8192\times128\times2\times32=64\text{ MiB}$。
2. 标准实现 HBM 访问为 $\Theta(N^2+Nd)$，需存 $N\times N$ 的 $S$/$P$，显存 $O(N^2)$；FlashAttention 分块后 HBM 访问约 $\Theta(N^2d^2/M)$（$M$ 为 SRAM 元素数），额外显存降到 $O(N)$（输出、$m,l$ 与重算所需的 Q/K/V）。两者 FLOPs 同为 $O(N^2d)$；加速来自更少的 HBM 读写、片上复用与因果块跳过，而非减少乘加。$d=128$、$M\approx2.5\times10^4$ 时 $d^2/M\approx0.64$，访存仍明显下降。
3. 不能替代。FlashAttention 优化“给定 K/V 后如何算注意力”的内核 IO，不改变每 token 需缓存的 K/V 大小，也不管理 KV 显存分配；解码的显存与带宽由 KV Cache 决定，需要 GQA/MLA 压缩 K/V，或用 PagedAttention 减少碎片、提高 batch，再配合 KV 量化。三者互补：训练/预填充用 FlashAttention，解码用 GQA/MLA + PagedAttention。

</details>
