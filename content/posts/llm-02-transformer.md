---
category: 人工智能
date: 2026-11-11
draft: false
series: llm
series_order: 2
series_title: 大模型技术导论
tags: [大模型, LLM]
title: 大模型 02 · Transformer 与注意力机制
---

## 本篇你要学会

- 说清 RNN 的两个瓶颈，以及自注意力（Self-Attention）为什么能同时缓解它们。
- 用 Q、K、V 三个角色解释注意力，并能亲手算一遍 2×2 的小例子。
- 理解多头注意力与位置编码各自解决什么问题。
- 画出 Transformer 一层的结构：残差、LayerNorm、前馈网络。
- 分清 Encoder-Decoder 与 Decoder-only 两种路线，知道主流大模型为什么选后者。

## 从 RNN 到自注意力

上一章提到 RNN 的硬伤，现在说得具体一点。RNN 在每个时间步做的是 $h_t = f(h_{t-1}, x_t)$：第 $t$ 步必须等第 $t-1$ 步算完，所以训练时无法沿序列维度并行；信息还要沿着时间步一站站传递，距离一远就衰减，实践中 LSTM 对几百个 token 以外的内容已经吃力。

2014 年，注意力（Attention）作为 Seq2Seq 模型的附属部件出现，用来帮解码器直接查看编码器的各个位置。2017 年的 Transformer 干脆把它变成唯一主角：序列里每个位置都和所有位置打一次分，直接建立联系。于是两个瓶颈一起被缓解——打分和加权可以写成矩阵乘法，并行计算；任意两个位置之间的路径长度都变成 1，不再随距离衰减。

自注意力，指的是 Query、Key、Value 全部来自同一段输入，序列自己查自己。与之相对的是交叉注意力（Cross-Attention）：Query 来自解码器，Key 和 Value 来自编码器的输出。

## Q、K、V：一次可微的检索

把注意力想成去图书馆找资料。你带着问题（Query）进门，每个书架上贴着标签（Key），标签和你问题的匹配度决定你从哪个书架取内容（Value）。区别在于：这里的标签和内容不是人写的，而是同一批输入向量分别乘以三个可学习矩阵得到的。

写成公式就是：

$$\mathrm{Attention}(Q,K,V)=\mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}\right)V$$

拆开看每一步：

- $QK^\top$：每个 query 和每个 key 做点积，结果越大表示越"对得上"。
- 除以 $\sqrt{d_k}$：点积的方差会随维度 $d_k$ 增大，不缩放的话 softmax 容易饱和，梯度接近零。
- softmax 按行归一化，得到一组和为 1 的注意力权重。
- 再乘以 $V$：对序列中所有位置的 value 做加权平均。

### 手算一个 2×2 的例子

设只有两个 token，每个 token 的 query、key、value 都是二维向量，并且 $Q=K=V$ 都是单位矩阵。那么 $QK^\top$ 是单位矩阵，除以 $\sqrt{2}$ 后，第一行的分数是 0.707 和 0，第二行是 0 和 0.707。按行做 softmax：第一行约为 0.67 和 0.33，第二行反过来。用代码验证：

```python
import numpy as np

Q = np.array([[1.0, 0.0], [0.0, 1.0]])   # 两个 token 的 query
K = np.array([[1.0, 0.0], [0.0, 1.0]])   # 对应的 key
V = np.array([[1.0, 0.0], [0.0, 1.0]])   # 对应的 value
d_k = Q.shape[1]

scores = Q @ K.T / np.sqrt(d_k)          # 2x2 相似度矩阵
scores -= scores.max(axis=1, keepdims=True)  # 每行减去最大值，数值更稳
weights = np.exp(scores)
weights /= weights.sum(axis=1, keepdims=True)  # 按行做 softmax
print(weights.round(2))                  # [[0.67 0.33] [0.33 0.67]]
print((weights @ V).round(2))            # [[0.67 0.33] [0.33 0.67]]
```

看输出的第一行：token 1 的新表示是 $0.67\,v_1 + 0.33\,v_2$，它把两个位置的信息按相关程度混合在了一起。真实模型的 $d_k$ 通常是 64 或 128，但计算逻辑与这个 2×2 例子完全一样。

## 多头注意力与位置编码

一个注意力头只能学一种"相似度"模式。多头注意力（Multi-Head Attention）把 $d$ 维表示切成 $h$ 份，每份独立做一次注意力，再把结果拼起来过一个输出投影：

$$\mathrm{head}_i=\mathrm{Attention}(QW_i^Q,KW_i^K,VW_i^V)$$

$$\mathrm{MultiHead}=\mathrm{Concat}(\mathrm{head}_1,\dots,\mathrm{head}_h)W^O$$

它有点像卷积网络里的多个卷积核：有的头可能学会关注相邻词，有的头关注代词和它的指代对象，有的头关注句法结构。比如 $d=512$、$h=8$ 时，每个头的维度是 64，总计算量与单头差不多。

注意力还有一个天生的盲区：它不关心顺序。把输入的两个 token 交换位置，输出也只是跟着交换，每行加权平均的权重并不变。可"猫追狗"和"狗追猫"意思相反，所以必须显式注入位置信息。常见做法有三种：

- **正弦位置编码**：用固定公式给每个位置生成一个向量，直接加到词嵌入上。原始 Transformer 用的就是它。
- **可学习位置嵌入**：每个位置一个可训练向量，实现简单，但受训练时的最大长度限制。
- **旋转位置编码（Rotary Position Embedding, RoPE）**：把位置信息编码成对 query、key 的旋转，Llama 等模型采用，长度外推表现通常更好。

正弦编码的公式如下，偶数维用正弦，奇数维用余弦：

$$PE_{(pos,2i)}=\sin\left(\frac{pos}{10000^{2i/d}}\right),\qquad PE_{(pos,2i+1)}=\cos\left(\frac{pos}{10000^{2i/d}}\right)$$

```python
import numpy as np

def positional_encoding(max_len, d_model):
    pos = np.arange(max_len)[:, None]
    idx = np.arange(0, d_model, 2)[None, :]
    angle = pos / (10000 ** (idx / d_model))
    pe = np.zeros((max_len, d_model))
    pe[:, 0::2] = np.sin(angle)   # 偶数维
    pe[:, 1::2] = np.cos(angle)   # 奇数维
    return pe

pe = positional_encoding(4, 6)
print(pe.round(2))   # 每一行是一个位置的 6 维编码，共 4 行
```

## Transformer 的一层

把镜头拉近到 Decoder-only 模型的一层。数据流是：输入先过 LayerNorm，再做因果自注意力，结果加回原输入；然后过一个 LayerNorm 和前馈网络，结果再加回原输入。

$$x \leftarrow x+\mathrm{Attention}(\mathrm{LN}(x)),\qquad x \leftarrow x+\mathrm{FFN}(\mathrm{LN}(x))$$

**残差连接**就是那个"加回原输入"。它给梯度提供了一条直通通道，让几十层甚至上百层的网络能稳定训练；也可以把主路径理解成一条"残差流"，每层往里读写信息。

**LayerNorm** 对每个 token 的特征维做归一化，再乘上可学习的缩放 $\gamma$ 和平移 $\beta$：

$$\mathrm{LN}(x)=\gamma\odot\frac{x-\mu}{\sqrt{\sigma^2+\epsilon}}+\beta$$

这里不用 BatchNorm，是因为序列长度不齐、批大小又常受限，按单个 token 归一化不依赖 batch。至于把 LN 放在子层之前还是之后，就是 Pre-LN 与 Post-LN 的区别：原始 Transformer 是 Post-LN，训练深层模型需要精心的学习率预热；GPT-2 之后的模型普遍采用 Pre-LN，也就是上面的写法，更稳也更容易扩展。

**前馈网络（Feed-Forward Network, FFN）** 对每个位置独立地做一次"升维—非线性—降维"，中间维度通常是 $4d$：

$$\mathrm{FFN}(x)=W_2\,\mathrm{GELU}(W_1x)$$

现代模型还会把 GELU 换成 SwiGLU 等门控形式。别小看它：一层里大约三分之二的参数都在 FFN 里，很多研究者认为它承担了记忆事实知识的角色。

Decoder-only 还差最后一块拼图：**因果掩码（Causal Mask）**。训练时一次喂进整段文本，如果位置 $i$ 能看到位置 $j>i$ 的词，就等于提前偷看了答案。做法是在 softmax 之前把上三角的分数设成负无穷：

```python
import numpy as np

scores = np.array([[0.9, 0.2, 0.1], [0.3, 0.8, 0.4], [0.5, 0.6, 0.7]])
mask = np.triu(np.ones_like(scores, dtype=bool), k=1)   # 未来位置为 True
scores = np.where(mask, -np.inf, scores)
weights = np.exp(scores - scores.max(axis=1, keepdims=True))
weights /= weights.sum(axis=1, keepdims=True)
print(weights.round(2))
# 第 1 行只看自己，第 2 行看前两个，第 3 行看全部
```

## Encoder-Decoder 还是 Decoder-only

三种结构的分工可以列成一张表：

| 结构 | 代表模型 | 注意力方式 | 预训练目标 | 典型用途 |
|---|---|---|---|---|
| Encoder-only | BERT、RoBERTa | 双向自注意力 | 掩码语言模型 | 分类、信息抽取、向量检索 |
| Encoder-Decoder | T5、BART | 编码器双向，解码器因果，中间加交叉注意力 | 去噪、序列到序列 | 翻译、摘要、改写 |
| Decoder-only | GPT、Llama、Qwen | 因果自注意力 | 下一个 token 预测 | 生成、对话、上下文学习 |

Encoder-Decoder 里，解码器一边用因果注意力看自己已生成的 token，一边用交叉注意力看编码器输出的整段输入，翻译任务天然适合这种结构。Decoder-only 则把输入和输出拼成一条序列，只保留因果注意力，训练目标只有一个。它之所以成为通用大模型的主流，原因很实在：结构简单、容易扩大规模、同一套目标就能覆盖问答与生成，而且生成时只需缓存已经算过的 Key/Value（第五章细讲）。当然，翻译、语音这类输入输出分工明确的任务，Encoder-Decoder 仍然很有竞争力。

## 常见的坑

- **忘记除以 $\sqrt{d_k}$**：维度一大，点积的数值就大，softmax 输出接近 one-hot，梯度几乎为零，训练容易卡住。
- **忘记加因果掩码**：训练损失掉得飞快，一推理就露馅，因为模型从没学过"只看左边"。
- **位置编码的长度外推**：训练时只见过 4K 长度，直接拿去推理 32K，效果可能断崖式下降；RoPE 外推或插值并不是免费的。
- **多头维度算错**：头数 $h$ 必须整除 $d$，每个头的维度是 $d/h$；复现论文时要先核对这一点。
- **把注意力权重当解释**：权重高不等于因果重要，多层多头叠加之后，更不能直接把它当成模型"为什么这么答"的证据。

## 小结

- 自注意力让任意两个位置直接交互并支持并行，同时缓解了 RNN 的串行和长程依赖问题。
- Q、K、V 是一次可微的检索：缩放点积打分、按行 softmax、对 value 加权求和。
- 多头从不同子空间捕捉不同关系；位置编码补回注意力缺失的顺序信息。
- 一层由"LN + 注意力 + 残差"和"LN + FFN + 残差"组成；Decoder-only 用因果掩码保证自回归。

## 动手练习

1. 把 2×2 的例子扩展到 3 个 token，调整 Q、K 的数值，让某一行的 softmax 接近 $[1,0,0]$，并解释这意味着什么。提示：把对应点积调大即可。
2. 在因果掩码的例子里只保留每行最大的两个权重再做归一化，观察第一行会发生什么。提示：可见位置只有一个时，别让归一化出现除零。
3. 用 NumPy 写一个 $d=8$、2 个头的多头注意力前向，打印输出形状。提示：reshape 时把 head 维放在中间，最后再拼回去。

下一章把镜头拉远：这些层是怎样用海量文本训练出来的，数据如何清洗，LoRA 又是怎么把微调显存降下来的。
