---
category: 人工智能
date: 2026-11-12
draft: false
series: llm
series_order: 3
series_title: 大模型技术导论
tags: [大模型, LLM]
title: 大模型 03 · 预训练与微调
---

## 本篇你要学会

- 理解预训练目标，以及数据工程里清洗、去重、配比、去污染各自防的是什么问题。
- 能用几十行 Python 跑一遍 BPE（Byte Pair Encoding）的合并过程。
- 说清训练稳定性的常见手段，以及数据并行、张量并行、流水线并行的分工。
- 掌握 LoRA（Low-Rank Adaptation）的原理，能估算全参微调与 LoRA 的显存差距。
- 会按数据量、算力与任务类型，在全参微调、冻结训练和 LoRA 之间做选择。

## 预训练：目标简单，数据麻烦

上一章看完 Transformer 的结构，这一章回答它怎么被训练出来。预训练（Pre-training）的目标就是第一章的 next token prediction：把海量语料拼成一条长流，切成固定长度的序列，让模型预测每个位置的下一个 token，损失取平均：

$$\mathcal{L}=-\frac{1}{T}\sum_{t=1}^{T}\log p_\theta(w_t\mid w_{<t})$$

目标函数一行就写完了，真正拉开差距的是数据。一个典型的大模型预训练语料来自网页抓取、代码仓库、书籍、论文、百科和多语言文本。原始网页又脏又重复，需要一条流水线：

1. **正文抽取与语言识别**：去掉导航栏、广告、模板文字，只保留正文，并识别语种。
2. **质量过滤**：用启发式规则（长度、符号比例、重复行比例、停用词比例）和分类器打分，把低质页面剔掉。
3. **去重**：URL 级、文档级、段落级都要去重，常用 MinHash 加局部敏感哈希（Locality-Sensitive Hashing, LSH）做近似匹配。
4. **去污染**：检查评测集里的题目是否出现在训练语料中，避免模型"背过答案"。
5. **配比与采样**：决定网页、代码、数学、多语言各占多少，高质量来源往往被重复采样若干轮。

去重不是洁癖。重复文本会让模型把有限容量浪费在背诵上，还容易记住不该记的内容；同一段文字出现几十次，它对梯度的贡献就相当于几十条样本，配比也就失真了。数据配比则没有万能公式，通常靠小规模消融实验（Ablation）来定，很多比例是各家不公开的细节。

## BPE：分词器是学出来的

第一章说 token 不等于词，这里看看 token 是怎么来的。BPE 最早是数据压缩算法：初始把每个词拆成字符，统计相邻符号对在整个语料里出现的次数，把最高频的一对合并成一个新符号，重复到词表达到目标大小。合并规则保存下来，编码新文本时按顺序套用。

```python
from collections import Counter

text = "low low low low lower lower newest newest"
seqs = {tuple(w) + ("·",): c for w, c in Counter(text.split()).items()}  # · 表示词尾
print("初始字符表:", " ".join(sorted({ch for s in seqs for ch in s})))

def merge(seq, pair):
    out, i = [], 0
    while i < len(seq):
        if i + 1 < len(seq) and (seq[i], seq[i + 1]) == pair:
            out.append(seq[i] + seq[i + 1])
            i += 2
        else:
            out.append(seq[i])
            i += 1
    return tuple(out)

for step in range(5):
    pairs = Counter()
    for s, c in seqs.items():
        for a, b in zip(s, s[1:]):
            pairs[(a, b)] += c
    (a, b), c = pairs.most_common(1)[0]
    new_seqs = Counter()
    for s, n in seqs.items():
        new_seqs[merge(s, (a, b))] += n
    seqs = new_seqs
    print(f"合并 {a}+{b}（{c} 次）:", {" ".join(s): n for s, n in seqs.items()})
```

跑完会看到 `l` 和 `o` 先合并成 `lo`，再和 `w` 合并，随后 `low` 与词尾 `·` 合并，最终 `low`、`lower` 各自成为少数几个 token。真实语料里这套流程会做几万到十几万次合并。

工程上的变体不少：GPT-2 用字节级 BPE（Byte-level BPE），把文本先转成 UTF-8 字节，词表覆盖所有字节，因此任何字符串都能编码，不会出现"未登录词"；SentencePiece 把空格也当成普通符号处理，便于多语言。词表大小是取舍：太小则序列变长、推理变慢，太大则嵌入矩阵和输出层占参数。分词器在预训练前就固定下来，训练与推理必须用同一个，否则 token 编号对不上。

## 训练稳定性与并行策略

大模型训练最怕的不是慢，而是损失突然飙升（Loss Spike）。常见诱因包括：某批数据异常、学习率偏高、半精度溢出、梯度爆炸。常用的对策有：

- **学习率预热（Warmup）**：前几千步把学习率从很小线性拉高，再按余弦或线性衰减。
- **梯度裁剪（Gradient Clipping）**：把梯度范数限制在阈值（如 1.0）以内。
- **混合精度**：用 bf16 代替 fp16，动态范围更大，省去损失缩放；若必须用 fp16，要配合 Loss Scaling。
- **监控与回滚**：记录损失、梯度范数、更新范数，出现尖峰就跳过该批数据或回滚到上一个检查点。
- **辅助损失**：如 z-loss 约束输出层的 logits 数值，减少溢出。

单卡放不下模型时，就要并行。三种基本策略的分工如下：

```text
数据并行 (Data Parallel)
  GPU0: 完整模型 + 批次 A        每张卡都有完整参数，只喂不同数据
  GPU1: 完整模型 + 批次 B        反向传播后同步梯度 (All-Reduce)
  GPU2: 完整模型 + 批次 C

张量并行 (Tensor Parallel)
  GPU0: 权重矩阵的左半 + 激活的左半   同一层内部把矩阵切块
  GPU1: 权重矩阵的右半 + 激活的右半   每层前后需要通信，要求高速互联

流水线并行 (Pipeline Parallel)
  GPU0: 第 1-8 层  ->  GPU1: 第 9-16 层  ->  GPU2: 第 17-24 层
  按层切分，不同微批次像流水线一样依次流过，会有"气泡"空闲
```

实际训练通常三者组合：数据并行作为最外层，节点内用张量并行，节点间用流水线并行。数据并行还会遇到"每张卡都要存一份优化器状态"的问题，DeepSpeed 的 ZeRO 把优化器状态、梯度、参数依次切分到各卡，显存压力逐级下降。另一个常被忽略的维度是激活值：序列越长、批越大，中间激活占的显存越多，常用激活重计算（Activation Recomputation）以额外计算换取显存。

## 参数高效微调：LoRA

全参微调（Full Fine-tuning）要更新全部权重，优化器状态和梯度也是全量的。以 7B 模型、bf16 混合精度、AdamW 为例，每个可训练参数大致需要：2 字节梯度、4 字节 fp32 主权重、8 字节的一阶和二阶动量，合计约 16 字节，光这些就约 112 GB，还不算激活值。

LoRA 的思路是：冻结预训练权重 $W_0$，只学习一个低秩增量 $\Delta W = BA$，其中 $B$ 是 $d\times r$，$A$ 是 $r\times k$，秩 $r$ 远小于原始维度。前向变成：

$$W'=W_0+\frac{\alpha}{r}BA$$

初始化时 $A$ 随机、$B$ 为零，所以训练起点与原模型完全一致。只训练 $A$ 和 $B$，可训练参数从 $d\times k$ 降到 $r(d+k)$。训练完还可以把增量合并回 $W_0$，推理时没有任何额外延迟。

```python
import torch
import torch.nn as nn

class LoRALinear(nn.Module):
    def __init__(self, in_features, out_features, r=8, alpha=16):
        super().__init__()
        self.base = nn.Linear(in_features, out_features, bias=False)
        self.base.weight.requires_grad_(False)        # 冻结原权重
        self.A = nn.Linear(in_features, r, bias=False)
        self.B = nn.Linear(r, out_features, bias=False)
        nn.init.kaiming_uniform_(self.A.weight, a=5 ** 0.5)
        nn.init.zeros_(self.B.weight)                 # B 为 0，起步时增量为 0
        self.scale = alpha / r

    def forward(self, x):
        return self.base(x) + self.scale * self.B(self.A(x))

layer = LoRALinear(4096, 4096, r=8)
x = torch.randn(2, 4096)
print(layer(x).shape)   # torch.Size([2, 4096])
```

以 7B 模型为例，粗略对比几种方案的显存（bf16 权重与梯度、fp32 主权重与 AdamW 状态，不含激活值）：

| 方案 | 可训练参数 | 权重 | 梯度与优化器状态 | 合计 |
|---|---|---|---|---|
| 全参微调 | 7B | 14 GB | 约 98 GB | 约 112 GB |
| 冻结主干，只训部分层 | 约 0.5B | 14 GB | 约 7 GB | 约 21 GB |
| LoRA（r=16，挂在 q/v 投影上） | 约 7M | 14 GB | 约 0.1 GB | 约 14.1 GB |
| QLoRA（4-bit 基座 + LoRA） | 约 7M | 约 3.5 GB | 约 0.1 GB | 约 3.6 GB |

QLoRA 把冻结的基座量化成 4-bit（NF4 格式），LoRA 分支仍用较高精度训练，于是单张 24 GB 的消费级显卡也能微调 7B 模型。注意表里没算激活值，长序列、大批次时它可能比权重还大，需要靠梯度检查点（Gradient Checkpointing）压下来。

LoRA 的常见超参：秩 $r$ 取 8 到 64，$\alpha$ 常取 $r$ 或 $2r$；挂载位置从最初的 $q$、$v$ 投影扩展到所有线性层效果通常更稳；学习率比全参微调高一个量级（如 $10^{-4}$ 量级）。实践表明，$r$ 增大到一定程度收益就饱和了，先把数据质量和覆盖的任务类型做好，比调秩更划算。

## 全参、冻结与 LoRA 怎么选

| 场景 | 推荐 | 理由 |
|---|---|---|
| 要注入大量新知识或改变推理风格，数据十万条以上，有多卡 | 全参微调 | 容量足，能学到深层变化 |
| 几千到几万条指令数据，1 到 8 张卡 | LoRA | 成本低，效果常接近全参，便于反复迭代 |
| 单卡消费级显卡，显存 16 到 24 GB | QLoRA | 4-bit 基座把权重压到几 GB |
| 只需要固定风格或格式，数据几百条 | 先试提示工程，再考虑 LoRA | 训练不是第一选择 |
| 分类、排序等判别任务 | 冻结主干加一个小分类头 | 便宜、稳定、够用 |

所谓冻结（Freeze）就是关掉一部分参数的梯度，只训练最后几层或新加的模块，比全参省显存，但能改变的行为有限。还有一点：指令微调的数据通常整理成"指令、输入、输出"三元组，套用模型自带的对话模板（Chat Template）再训练；数据量不是唯一指标，重复、低质、互相矛盾的样本会直接教坏模型。训练时务必留出验证集，别拿测试集调参。

## 常见的坑

- **数据重复或泄漏**：同一道评测题在训练集里出现多次，分数会虚高。训练前做去重和去污染，训练后单独测未见过的题。
- **全参微调学习率照搬预训练**：预训练常用 $10^{-4}$ 到 $10^{-3}$ 量级，微调一般从 $10^{-5}$ 起步，过大会把模型训崩或严重遗忘原有能力。
- **LoRA 只挂 $q$、$v$ 就下结论**：只训这两个投影也能用，但挂到全部线性层通常更稳；比较时别只换挂载位置而不做对照。
- **改了 $r$ 却忘了 $\alpha$**：有效缩放是 $\alpha/r$，只调秩会让更新幅度跟着变，实验结论就不可比了。
- **把训练损失低当成效果好**：生成任务要看人工或自动评测；损失很低但输出重复、跑题，往往是过拟合或数据有问题。
- **fp16 混合精度不做损失缩放**：梯度下溢变成 NaN，训练直接崩。能用 bf16 就用 bf16。

## 小结

- 预训练就是自监督的下一个 token 预测，数据清洗、去重、配比和防污染决定了模型上限。
- BPE 反复合并高频相邻符号，学出词表和合并规则；分词器在训练前固定，训练推理必须一致。
- 稳定性靠预热、梯度裁剪、bf16 和监控回滚；规模靠数据并行、张量并行、流水线并行与 ZeRO 组合。
- LoRA 冻结基座、训练低秩增量，可合并回原权重；选型看数据量、显存与任务类型。

## 动手练习

1. 把 BPE 例子的语料换成 `abab abab abcabc`，多跑几步，观察合并顺序与词表大小变化。提示：每一步把 `seqs` 里所有分词结果打印出来。
2. 用上面的 `LoRALinear` 替换一个 `nn.Linear(64, 64)`，统计可训练参数占比，并验证初始化时输出与原层一致。提示：$B$ 为零时增量恰好为零。
3. 按表里的假设估算 13B 模型全参微调与 LoRA 的显存，再想想激活值会带来多大变数。提示：13B 乘以 16 字节约 208 GB。

下一章进入对齐：SFT 之后的模型还缺什么，RLHF 和 DPO 又是怎样把"人类觉得更好"变成训练信号的。
