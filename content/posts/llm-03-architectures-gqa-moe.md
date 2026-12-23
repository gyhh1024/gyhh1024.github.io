---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 3
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 03 · GQA、MLA 与 MoE：现代架构演进
summary: 对比 Encoder/Decoder/Decoder-only 三大架构，算清 MHA/MQA/GQA/MLA 的 KV 显存与计算账本，并剖析 MoE 路由、负载均衡与长上下文技术。
---

## 本章目标与前置知识

第 2 章的多头注意力能跑通，但进入真实推理后，账单立刻刺眼：一个 32 层、32 头、$d_{\text{head}}=128$ 的 7B 模型，在 4K 上下文、batch=1 时仅 KV Cache 就要 **2 GiB**；batch 提到 8，就是 16 GiB，比 fp16 权重还大。MQA、GQA、MLA、MoE、滑动窗口等演进，都可理解为“质量、显存、计算、上下文长度”四个约束下的工程折中。

读完本章你应当能够：

- 对比三大架构的训练目标、注意力方向与适用任务，解释 Decoder-only 为何成为生成式模型主流。
- 推导 KV Cache 公式，手算 MHA/MQA/GQA/MLA 的每 token 缓存、4K 总量与 batch 倍数。
- 解释 GQA 的分组共享与 MLA 的低秩压缩、解耦 RoPE、矩阵吸收，以及各自的代价。
- 说清 MoE 的 Top-k 路由、专家容量因子、负载均衡损失，以及激活参数与总参数的区别。
- 梳理滑动窗口、稀疏注意力与 RoPE 外推（PI、NTK-aware、YaRN）的原理与代价。

**前置知识**：第 2 章的 MHA、因果掩码、RoPE 与参数账本；矩阵乘法形状规则；显存单位换算（$1\text{ GiB}=2^{30}\text{ B}$）。

## 三大架构：Encoder-Decoder、Encoder-only 与 Decoder-only

Transformer 最初是 Encoder-Decoder 结构：编码器双向读入源序列，解码器在因果掩码下逐词生成，并通过**交叉注意力（cross-attention）**读取编码器输出。后来分化为三条路线：

- **Encoder-only**：以 BERT 为代表。所有位置双向互看，训练目标是**掩码语言建模（MLM）**——遮住 15% 的 token（80% 换成 `[MASK]`、10% 随机、10% 不变），从左右上下文还原。它擅长分类、检索与语义表示，但没有自回归生成接口；BERT-base 约 110M 参数、12 层、$d=768$，至今仍是 embedding/rerank 的性价比之选。
- **Encoder-Decoder**：以 T5、BART、Whisper 为代表。编码器双向理解输入，解码器因果生成输出。T5 用**跨度破坏（span corruption）**，把连续片段替换成哨兵 token 让解码器重建；BART 用加噪-去噪目标。推理时编码器只跑一次，适合翻译、摘要、语音转写等边界清晰的任务。
- **Decoder-only**：以 GPT、Llama、Qwen、DeepSeek 为代表。整段文本用因果注意力，训练目标就是第 1 章的**因果语言建模（CLM）**，每个位置都预测下一个 token。没有编码器与交叉注意力，结构最统一；同一模型通过 prompt 即可完成问答、摘要、代码生成，并展现上下文学习能力。

| 架构 | 代表模型 | 训练目标 | 注意力方向 | 推理特点 | 典型任务 |
| --- | --- | --- | --- | --- | --- |
| Encoder-only | BERT、RoBERTa、DeBERTa | MLM（15% 掩码） | 双向自注意力 | 一次前向，无自回归 | 分类、检索、embedding |
| Encoder-Decoder | T5、BART、Whisper | 跨度重建/去噪 | 编码器双向 + 解码器因果 + 交叉注意力 | 编码一次，解码逐词 | 翻译、摘要、语音 |
| Decoder-only | GPT、Llama、Qwen、DeepSeek | CLM（逐 token 预测） | 因果自注意力 | KV Cache 自回归 | 通用生成、对话、推理 |

**为什么 Decoder-only 成为主流？** 训练目标与推理行为一致，不存在目标错配；CLM 对每个位置都计算损失，监督密度高于只对 15% 位置计损的 MLM；只需维护一个因果注意力栈，KV Cache、并行训练与长上下文优化都围绕它展开；从 GPT-3 到 Llama、DeepSeek，Scaling Laws 与涌现能力几乎都在这一路线被验证。不过 Encoder-only 在检索、embedding、rerank 等只需“理解”的场景仍更省算力，Encoder-Decoder 在翻译与语音上依旧有优势。

## KV Cache 与 MHA → MQA → GQA

### KV Cache 的显存公式

自回归解码时，第 $t$ 步只输入最新 token，但注意力要与前文所有 K、V 做点积；把每层每个 token 的 K、V 缓存起来，每步只算新 token 的 Q 并读缓存，这就是 **KV Cache**。设层数为 $L$、K/V 头数为 $n_{kv}$、每头维度为 $d_{\text{head}}$、上下文长度为 $s$、batch 为 $b$、每元素字节数为 $\text{bytes}$（fp16 时为 2），则：

$$
M_{\text{KV}}=2\cdot L\cdot n_{kv}\cdot d_{\text{head}}\cdot s\cdot b\cdot \text{bytes}
$$

系数 2 来自 K 与 V 两份缓存。MHA 取 $n_{kv}=n_{\text{heads}}$；**MQA（Multi-Query Attention）**让所有查询头共享 1 组 K/V，即 $n_{kv}=1$；**GQA（Grouped-Query Attention）**把查询头分成 $G$ 组，每组共享 1 组 K/V，即 $n_{kv}=G$，当 $G=n_{\text{heads}}$ 时退化为 MHA，当 $G=1$ 时退化为 MQA。

**代入数字（配置 A）**：$L=32$、$n_{\text{heads}}=32$、$d_{\text{head}}=128$、fp16、$s=4096$、$b=1$。MHA 的每 token 每层缓存为 $2\times 32\times 128\times 2=16{,}384\text{ B}=16\text{ KiB}$；乘 32 层得每 token $512\text{ KiB}$，再乘 4096 得 $2\text{ GiB}$。GQA-8 每层只需 $4\text{ KiB}$，4K 上下文共 $512\text{ MiB}$；MQA 每层 $512\text{ B}$，4K 共 $64\text{ MiB}$。若 batch=8，所有数字再乘 8：MHA 达到 $16\text{ GiB}$，已经超过该 7B 模型 fp16 权重的约 $13.5\text{ GB}$。

**代入数字（配置 B，70B 级）**：$L=80$、$n_{\text{heads}}=64$、$d_{\text{head}}=128$、fp16、4K、batch=1。MHA 需 $2\times 64\times 128\times 2\times 80\times 4096=10\text{ GiB}$；GQA-8 只需 $1.25\text{ GiB}$；MQA 为 $160\text{ MiB}$。可见头数越多、层数越深，KV Cache 的绝对量越惊人。

解码是**访存受限**的：每生成一个 token 都要把权重与 KV Cache 从 HBM 读一遍。权重读取可被 batch 摊薄；KV 读取量则随上下文与 batch 线性增长。batch=1、4K 时 MHA 的 KV 读取为每 token $512\text{ KiB}$，相对 13.5 GB 权重还不算大；但上下文到 32K 或 batch=8 时，KV 就成为主项。GQA 把 $n_{kv}$ 从 32 降到 8，相当于把这项读取降到 $1/4$，这是它最直接的收益。

GQA 还减少了 K/V 投影参数：MHA 每层注意力为 $4d^2$；GQA-8 为 $2d^2+2d\cdot(n_{kv}d_{\text{head}})=2.5d^2$，第 2 章 7B 配置下注意力参数从 2.15B 降到 1.34B。但 GQA/MQA 减少的是 K/V 的存储与带宽，查询头数不变，注意力分数与加权求和的计算量基本不变。

GQA 质量介于 MHA 与 MQA 之间：MQA 最省，但所有查询头共用一组 K/V，表达能力受限、训练不稳；GQA-8 通常接近 MHA，GQA-4 更激进。工程上常从 MHA 检查点**上训练（uptraining）**：同组 K/V 头做均值池化，再用约 5% 的预训练步数继续训练，比从头训练更省算力。

```python
def kv_bytes(L, n_kv, d_head, seq=4096, batch=1, bpe=2, latent=None):
    """latent=(d_c, d_rope) 时按 MLA 的缓存内容计算"""
    per_layer = (latent[0] + latent[1]) * bpe if latent else 2 * n_kv * d_head * bpe
    return per_layer, per_layer * L * seq * batch

print(f"{'scheme':<8}{'B/tok/layer':>14}{'4K MiB':>10}{'batch8 MiB':>13}")
for name, nkv, latent in [("MHA", 32, None), ("GQA-8", 8, None), ("GQA-4", 4, None),
                          ("MQA", 1, None), ("MLA", 0, (512, 64))]:
    per, one = kv_bytes(32, nkv, 128, latent=latent)
    _, eight = kv_bytes(32, nkv, 128, batch=8, latent=latent)
    print(f"{name:<8}{per:>14d}{one / 2**20:>10.0f}{eight / 2**20:>13.0f}")
```

预期输出（配置 A：32 层、$d_{\text{head}}=128$、4K、fp16；MLA 取 $d_c=512$、$d_h^R=64$）：

```text
scheme     B/tok/layer    4K MiB   batch8 MiB
MHA              16384      2048        16384
GQA-8             4096       512         4096
GQA-4             2048       256         2048
MQA                512        64          512
MLA               1152       144         1152
```

```svg
<!-- caption: 图 3-1：同一 32 层/32 头配置下 4K 上下文的 KV Cache 对比：MHA 2 GiB、GQA-8 512 MiB、GQA-4 256 MiB、MQA 64 MiB、MLA 144 MiB -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">4K 上下文 KV Cache（32 层、32 头、d_head=128、fp16、batch=1）</text>

  <!-- grid -->
  <line x1="305" y1="58" x2="305" y2="300" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="435" y1="58" x2="435" y2="300" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="565" y1="58" x2="565" y2="300" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="695" y1="58" x2="695" y2="300" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>

  <!-- MHA: 2048 MiB -->
  <text x="166" y="88" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">MHA (n_kv=32)</text>
  <rect x="175" y="70" width="520" height="28" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="686" y="89" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">2048 MiB · 1.00×</text>

  <!-- GQA-8: 512 MiB -->
  <text x="166" y="134" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">GQA-8 (n_kv=8)</text>
  <rect x="175" y="116" width="130" height="28" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="313" y="135" font-size="10.5" fill="var(--svg-ink)">512 MiB · 4.00×</text>

  <!-- GQA-4: 256 MiB -->
  <text x="166" y="180" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">GQA-4 (n_kv=4)</text>
  <rect x="175" y="162" width="65" height="28" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="248" y="181" font-size="10.5" fill="var(--svg-ink)">256 MiB · 8.00×</text>

  <!-- MQA: 64 MiB -->
  <text x="166" y="226" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">MQA (n_kv=1)</text>
  <rect x="175" y="208" width="17" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="200" y="227" font-size="10.5" fill="var(--svg-ink)">64 MiB · 32.00×</text>

  <!-- MLA: 144 MiB -->
  <text x="166" y="272" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-ink)">MLA (d_c=512+64)</text>
  <rect x="175" y="254" width="37" height="28" rx="5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="220" y="273" font-size="10.5" fill="var(--svg-ink)">144 MiB · 14.22×</text>

  <!-- axis -->
  <line x1="175" y1="300" x2="705" y2="300" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="175" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="305" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">512</text>
  <text x="435" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">1024</text>
  <text x="565" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">1536</text>
  <text x="695" y="318" text-anchor="middle" font-size="10" fill="var(--svg-muted)">2048</text>
  <text x="740" y="318" font-size="10" fill="var(--svg-muted)">MiB</text>

  <text x="24" y="342" font-size="10" fill="var(--svg-muted)">MHA/GQA/MQA 通过减少 K/V 头数压缩；MLA 用 1 条 512 维潜向量 + 64 维 RoPE key 替代全部 K/V，保留全部 32 个查询头。×为相对 MHA 的压缩倍数。</text>
</svg>
```

## MLA：低秩联合压缩与解耦 RoPE

GQA 的思路是“少存几组 K/V”，而 **MLA（Multi-head Latent Attention）**换了一个维度：**不存 K/V 本身，只存一个低秩潜向量，需要时再还原**。DeepSeek-V2 提出并大规模验证了该方案，后续 DeepSeek-V3/R1 也沿用。其核心是把每个 token 的隐藏状态 $h_t\in\mathbb{R}^{d}$ 压成低维潜向量：

$$
c_t^{KV}=W^{DKV}h_t\in\mathbb{R}^{d_c},\qquad k_t^C=W^{UK}c_t^{KV},\qquad v_t^C=W^{UV}c_t^{KV}
$$

其中 $d_c\ll 2n_{\text{heads}}d_{\text{head}}$。注意力用还原出的 $k_t^C,v_t^C$，但**缓存里只放 $c_t^{KV}$**，相当于把 K/V 的联合生成做成低秩分解。

RoPE 带来一个麻烦：它是位置相关的乘法旋转，缓存 $c_t^{KV}$ 后若再旋转 K，无法把位置“吸收”进投影矩阵；缓存旋转后的 K 又回到高维。MLA 用**解耦 RoPE（decoupled RoPE）**：额外用一条小分支生成共享的 RoPE key，query 也配一条 RoPE 分支：

$$
k_t^R=\mathrm{RoPE}\left(W^{KR}h_t\right)\in\mathbb{R}^{d_h^R},\qquad q_t^R=\mathrm{RoPE}\left(W^{QR}h_t\right)
$$

每个头的注意力分数变成“内容部分 + 位置部分”：

$$
\mathrm{score}_{t,j}^{(h)}=\left(q_{t,h}^C\right)^\top k_{j,h}^C+\left(q_{t,h}^R\right)^\top k_{j}^R
$$

$k_j^R$ 在所有头之间共享，维度只有 $d_h^R=64$。于是每个 token 每层真正要缓存的内容只有：

$$
\underbrace{c_t^{KV}}_{d_c=512}+\underbrace{k_t^R}_{d_h^R=64}\quad\Longrightarrow\quad M_{\text{KV}}^{\text{MLA}}=(d_c+d_h^R)\cdot L\cdot s\cdot b\cdot\text{bytes}
$$

**矩阵吸收**是 MLA 推理高效的关键。以内容部分为例：

$$
\left(q_{t,h}^C\right)^\top k_{j,h}^C=\left(q_{t,h}^C\right)^\top W_h^{UK}c_j^{KV}=\left(W_h^{UK\top}q_{t,h}^C\right)^\top c_j^{KV}
$$

也就是把 $W^{UK}$ 吸收到 query 侧，直接用变换后的 query 与缓存的 $c_j^{KV}$ 做点积，不必显式还原 $k_j^C$；value 侧可以先对 $c_j^{KV}$ 加权求和，再一次性乘 $W^{UV}$ 与 $W^O$。于是缓存里永远只有 $c^{KV}$ 与 $k^R$。

**代入数字（配置 C）**：$L=60$、$n_{\text{heads}}=128$、$d_{\text{head}}=128$、$d_c=512$、$d_h^R=64$、fp16、4K、batch=1。若用 MHA，每 token 每层缓存 $2\times 128\times 128\times 2=64\text{ KiB}$，4K 上下文合计 $15\text{ GiB}$；MLA 每层只缓存 $(512+64)\times 2=1{,}152\text{ B}$，4K 合计 $270\text{ MiB}$，压缩 **56.9 倍**。与同配置的 GQA-8 相比（$960\text{ MiB}$），MLA 还小 **3.56 倍**，却保留了全部 128 个查询头；与 MQA（$120\text{ MiB}$）相比则略大，但 MQA 只有 1 组 K/V，质量折损明显。注意 MLA 的压缩比随头数增加而提高：同样的 $d_c=512$、$d_h^R=64$，在 32 头的配置 A 中只压缩 14.2 倍，因为潜向量维度与头数无关，头数越多，省下的越多。

MLA 也有代价：实现更复杂，训练要维护多组投影与解耦 RoPE 分支，推理引擎要正确做矩阵吸收；吸收式推理下每头在 576 维潜空间做点积，注意力 FLOPs 高于 MHA 的 128 维（配置 A 下约 $9.26$ 对 $2.15\text{ GFLOPs/token}$），但 KV 读取从每 token $512\text{ KiB}$ 降到 $36\text{ KiB}$，省下的访存远大于多出的算力；$d_c$ 是超参，太小会损失质量。DeepSeek-V2 报告称，其相比上一代模型把 KV Cache 降低约一个数量级，并显著提升生成吞吐。

## MoE：路由、容量与负载均衡

前几节改的是注意力，**MoE（Mixture-of-Experts）**改的是 FFN：把一个稠密 FFN 换成 $E$ 个专家 FFN，每个 token 只激活其中 $k$ 个，由门控网络路由。于是**总参数随 $E$ 增长，每 token 计算量只随 $k$ 增长**。

设 token 表示为 $x_t\in\mathbb{R}^{d}$，路由器输出对 $E$ 个专家的打分：

$$
\mathbf{g}_t=\mathrm{softmax}\left(W_g x_t\right)\in\mathbb{R}^{E},\qquad \mathcal{T}_t=\mathrm{TopK}\left(\mathbf{g}_t\right)
$$

$$
y_t=\sum_{i\in\mathcal{T}_t}\tilde{g}_{t,i}\,E_i(x_t)
$$

其中 $E_i$ 是第 $i$ 个专家（通常就是 SwiGLU FFN），$\tilde{g}_{t,i}$ 是选中权重（有的实现会在这 $k$ 个权重上重新归一化；DeepSeek 系列也有 sigmoid 门控变体）。Top-1 代表是 Switch Transformer，Top-2 代表是 Mixtral 8x7B 与 DeepSeekMoE。

### 专家容量因子与 token 丢弃

如果所有 token 都挤向同几个专家，GPU 上的负载会严重不均甚至溢出。工程上为每个专家设置容量：

$$
\mathrm{cap}=\left\lceil\frac{T\cdot k}{E}\cdot c_f\right\rceil
$$

$T$ 是批内 token 数，$c_f$ 是**容量因子（capacity factor）**，常取 $1.0$～$1.25$。若某专家已满，超出的 token 会被丢弃（该专家的贡献记为 0，或走回退路径）。$c_f$ 越大越不易丢 token，但空闲槽位与算力浪费越大；太小则大量 token 被丢，训练信号受损。

**小算例**：$T=8$、$E=4$、$k=2$、$c_f=1.25$，容量为 $\lceil 8\times2/4\times1.25\rceil=5$。前 4 个 token 选专家 0、1，后 4 个选专家 0、2，各专家分配数为 $[8,4,4,0]$，专家 0 溢出 3 个，丢弃 3 个分配；若 $c_f=2.0$，容量为 8，不再丢弃，但每层预留槽位翻倍。

### 负载均衡损失

没有约束时，路由器会“赢家通吃”：少数专家先获得更多 token，梯度更大、效果更好，又吸引更多 token，最终其余专家得不到训练。为此加入辅助损失（Switch/GShard 形式）：

$$
\mathcal{L}_{\text{aux}}=\alpha\,E\sum_{i=1}^{E}f_iP_i,\qquad f_i=\frac{n_i}{Tk},\qquad P_i=\frac{1}{T}\sum_{t=1}^{T}g_{t,i}
$$

$n_i$ 是分配给专家 $i$ 的次数，$f_i$ 是分配占比（$\sum_i f_i=1$），$P_i$ 是该批 token 对专家 $i$ 的平均路由概率，$\alpha$ 通常取 $0.01$ 左右。路由均匀时 $f_i=P_i=1/E$，该项取 1，这是训练追求的均衡基准；若某些专家同时被分配很多 token、又拥有较高的平均路由概率，乘积和会明显高于 1。$f_i$ 由离散的 Top-k 选择决定、不可微，梯度主要通过 $P_i$ 回传，把高 $f_i$ 专家的 $P_i$ 压低，从而缓解马太效应。严格说它不是严格的散度下界，$f$ 与 $P$ 错配时可能低于 1，工程上会同时监控各专家分配数与丢弃率。若把 $f_i$ 定义为“选中该专家的 token 占比”而不除以 $k$，均匀取值是 $k$，只差常数因子。此外，Switch 还用 z-loss 惩罚 router logits 过大以稳定训练。

**代入数字**：沿用上面的例子，$f=[0.5,0.25,0.25,0]$；若该批平均路由概率为 $P=[0.532,0.221,0.221,0.026]$，则

$$
\mathcal{L}_{\text{aux}}=4\times(0.5\times0.532+0.25\times0.221+0.25\times0.221+0\times0.026)=1.506
$$

均匀时取 1.0，这里 1.506 高于基准，说明专家 0 过载；取 $\alpha=0.01$，该损失项为 $0.0151$。它本身不大，但足以在长训练中把路由器从“全压专家 0”推回均衡。下面的代码把路由、容量、丢弃与辅助损失算在一起：

```python
import numpy as np

T, E, k, cf = 8, 4, 2, 1.25
logits = np.array([
    [2.0, 1.5, 0.5, -1.0], [2.0, 1.5, 0.5, -1.0],
    [2.0, 1.5, 0.5, -1.0], [2.0, 1.5, 0.5, -1.0],
    [2.0, 0.5, 1.5, -1.0], [2.0, 0.5, 1.5, -1.0],
    [2.0, 0.5, 1.5, -1.0], [2.0, 0.5, 1.5, -1.0],
])
P = np.exp(logits - logits.max(axis=1, keepdims=True))
P /= P.sum(axis=1, keepdims=True)
topk = np.argsort(-P, axis=1)[:, :k]
cnt = np.bincount(topk.ravel(), minlength=E)
f = cnt / (T * k)                     # 分配占比，sum(f)=1
p_bar = P.mean(axis=0)                # 平均路由概率
aux = E * np.sum(f * p_bar)           # 均匀时取 1（均衡基准）
cap = int(np.ceil(T * k / E * cf))
dropped = int(np.maximum(cnt - cap, 0).sum())
print("top-2:", topk.tolist())
print("counts:", cnt.tolist(), "| capacity:", cap, "| dropped:", dropped)
print("f =", np.round(f, 3).tolist(), "| P =", np.round(p_bar, 3).tolist())
print("aux =", round(float(aux), 3), "| loss term (alpha=0.01) =", round(0.01 * float(aux), 4))
```

预期输出：

```text
top-2: [[0, 1], [0, 1], [0, 1], [0, 1], [0, 2], [0, 2], [0, 2], [0, 2]]
counts: [8, 4, 4, 0] | capacity: 5 | dropped: 3
f = [0.5, 0.25, 0.25, 0.0] | P = [0.532, 0.221, 0.221, 0.026]
aux = 1.506 | loss term (alpha=0.01) = 0.0151
```

```svg
<!-- caption: 图 3-2：MoE 路由矩阵与容量溢出：8 个 token、4 个专家、Top-2、容量因子 1.25 时每个专家容量为 5，专家 0 溢出 3 个分配 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">MoE 路由矩阵：8 个 token × 4 个专家，Top-2、容量因子 1.25（每个专家容量 = 5）</text>

  <!-- headers -->
  <text x="200" y="62" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--svg-muted)">token</text>
  <text x="250" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">E0</text>
  <text x="330" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">E1</text>
  <text x="410" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">E2</text>
  <text x="490" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">E3</text>
  <text x="250" y="75" text-anchor="middle" font-size="10" fill="var(--svg-muted)">cap 5</text>
  <text x="330" y="75" text-anchor="middle" font-size="10" fill="var(--svg-muted)">cap 5</text>
  <text x="410" y="75" text-anchor="middle" font-size="10" fill="var(--svg-muted)">cap 5</text>
  <text x="490" y="75" text-anchor="middle" font-size="10" fill="var(--svg-muted)">cap 5</text>

  <!-- rows: t0-t3 -> E0,E1 ; t4-t7 -> E0,E2 ; E0 kept for t0-t4, dropped t5-t7 -->
  <text x="200" y="98" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t0</text>
  <rect x="222" y="84" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="250" y="98" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="302" y="84" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="330" y="98" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="382" y="84" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="410" y="98" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="462" y="84" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="98" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="124" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t1</text>
  <rect x="222" y="110" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="250" y="124" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="302" y="110" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="330" y="124" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="382" y="110" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="410" y="124" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="462" y="110" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="124" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="150" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t2</text>
  <rect x="222" y="136" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="250" y="150" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="302" y="136" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="330" y="150" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="382" y="136" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="410" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="462" y="136" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="176" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t3</text>
  <rect x="222" y="162" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="250" y="176" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="302" y="162" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="330" y="176" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="382" y="162" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="410" y="176" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="462" y="162" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="176" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="202" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t4</text>
  <rect x="222" y="188" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="250" y="202" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="302" y="188" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="330" y="202" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="382" y="188" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="410" y="202" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="462" y="188" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="202" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="228" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t5</text>
  <rect x="222" y="214" width="56" height="20" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="250" y="228" text-anchor="middle" font-size="10" fill="var(--svg-rose)">×</text>
  <rect x="302" y="214" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="330" y="228" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="382" y="214" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="410" y="228" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="462" y="214" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="228" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="254" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t6</text>
  <rect x="222" y="240" width="56" height="20" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="250" y="254" text-anchor="middle" font-size="10" fill="var(--svg-rose)">×</text>
  <rect x="302" y="240" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="330" y="254" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="382" y="240" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="410" y="254" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="462" y="240" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="254" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <text x="200" y="280" text-anchor="end" font-size="10.5" fill="var(--svg-ink)">t7</text>
  <rect x="222" y="266" width="56" height="20" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="250" y="280" text-anchor="middle" font-size="10" fill="var(--svg-rose)">×</text>
  <rect x="302" y="266" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="330" y="280" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>
  <rect x="382" y="266" width="56" height="20" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="410" y="280" text-anchor="middle" font-size="10" fill="var(--svg-teal)">●</text>
  <rect x="462" y="266" width="56" height="20" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="280" text-anchor="middle" font-size="10" fill="var(--svg-muted)">·</text>

  <!-- stats panel -->
  <rect x="548" y="50" width="232" height="252" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="562" y="72" font-size="11" font-weight="700" fill="var(--svg-ink)">本批统计（T=8, E=4, k=2）</text>
  <text x="562" y="94" font-size="10" fill="var(--svg-ink)">分配数：E0=8, E1=4,</text>
  <text x="562" y="110" font-size="10" fill="var(--svg-ink)">E2=4, E3=0</text>
  <text x="562" y="132" font-size="10" fill="var(--svg-ink)">容量 = ceil(8×2/4 × 1.25) = 5</text>
  <text x="562" y="150" font-size="10" fill="var(--svg-rose)">E0 溢出 3 个，标记为 ×</text>
  <text x="562" y="172" font-size="10" fill="var(--svg-ink)">f = [0.50, 0.25, 0.25, 0]</text>
  <text x="562" y="190" font-size="10" fill="var(--svg-ink)">P = [0.532, 0.221, 0.221, 0.026]</text>
  <text x="562" y="212" font-size="10" fill="var(--svg-ink)">aux = 4·Σ f_i·P_i = 1.506</text>
  <text x="562" y="230" font-size="10" fill="var(--svg-ink)">均匀时取 1.0；α=0.01 时</text>
  <text x="562" y="248" font-size="10" fill="var(--svg-ink)">损失项 = 0.0151</text>
  <text x="562" y="270" font-size="10" fill="var(--svg-muted)">f_i：分配占比；P_i：平均</text>
  <text x="562" y="286" font-size="10" fill="var(--svg-muted)">路由概率（本批 8 个 token）</text>

  <!-- legend -->
  <rect x="24" y="306" width="14" height="12" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="44" y="316" font-size="10" fill="var(--svg-ink)">选中且保留</text>
  <rect x="150" y="306" width="14" height="12" rx="3" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="170" y="316" font-size="10" fill="var(--svg-ink)">选中但溢出</text>
  <rect x="278" y="306" width="14" height="12" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="298" y="316" font-size="10" fill="var(--svg-ink)">未选中</text>

  <text x="24" y="342" font-size="10" fill="var(--svg-muted)">容量因子越高越不易丢 token，但空闲槽位与算力浪费越大；Top-k 与 E 决定激活参数，全部专家都要常驻显存。</text>
</svg>
```

### 激活参数 vs 总参数

MoE 最容易被误解的一点是“参数多但计算省”。以 $d=4096$、$d_{ff}=14336$、$E=8$、$k=2$、32 层为例：每个 SwiGLU 专家约 $176.2\text{M}$ 参数，8 个合计 $1.409\text{B}$；每 token 只走 2 个，激活 $352.3\text{M}$。32 层下来 FFN 总参数 $45.1\text{B}$、激活 $11.27\text{B}$；再加注意力约 2.15B 与嵌入/输出头约 0.26B，总参数约 $47.5\text{B}$，每 token 激活约 $13.7\text{B}$。Mixtral 8x7B 为 46.7B 总参数、约 12.9B 激活；DeepSeek-V3 为 671B 总参数、37B 激活。

于是 MoE 的权衡很清晰：**计算量按激活参数算，显存按总参数算**。部署时全部专家都要常驻显存（或做 CPU/NVMe offload），否则用**专家并行（expert parallelism）**加 all-to-all 把 token 发到对应专家；负载不均、token 丢弃与通信构成训练的主要难点。另一个常被忽略的点是：**MoE 不改变 KV Cache**——KV Cache 只由层数、K/V 头数、头维与上下文长度决定，增加专家数不会增加它。实践中还会用共享专家、细粒度专家切分提升参数效率。

## 长上下文：滑动窗口、稀疏注意力与位置外推

上下文长度直接放大注意力的二次开销与 KV Cache 的线性开销，因此现代模型从三个层面同时下手：**改注意力模式**、**改位置编码**、**补长文数据与评测**。

### 滑动窗口与稀疏注意力

**滑动窗口注意力（Sliding Window Attention, SWA）**让每个 token 只关注前 $W$ 个 token，把单层复杂度从 $O(T^2)$ 降到 $O(T\cdot W)$，KV Cache 也可以只保留最近 $W$ 个 token。Mistral 7B 用窗口 4096、32 层：每层只看 4K，但信息可逐层向前传播，理论感受野可达 $32\times4096\approx131\text{k}$ token；代价是远距信息要经多层“接力”，精确检索不如全注意力。

**稀疏注意力**放宽全连接：Longformer 用“局部窗口 + 全局 token + 膨胀窗口”，BigBird 用“局部 + 全局 + 随机”组合；工程上更常用块稀疏或可学习模式，需配合定制 kernel 才有真实加速。另一条路线是**线性注意力 / 状态空间模型（SSM）**，用递归状态或核技巧把复杂度降到 $O(T)$，代表如 Mamba；它们长程检索与精确复制弱于全注意力，因此也出现“注意力层 + SSM 层”的混合架构。

### RoPE 的长度外推

第 2 章提到，RoPE 在训练窗口内是相对位置编码，但位置超过训练长度后旋转角进入未见区间，注意力分布会漂移。常见扩展方法有：

- **位置插值（Position Interpolation, PI）**：把位置除以扩展倍数，$m'=m/s$，$s=L_{\text{new}}/L_{\text{train}}$。例如 4K 扩到 32K 时 $s=8$，位置被压回训练区间；代价是相邻 token 角度差变小、局部区分度下降，通常需少量长文继续训练。
- **NTK-aware 缩放**：不动位置，改为调大基频 $b'=b\cdot s^{d/(d-2)}$。高频维度（短波长）基本不变、保持局部区分，低频维度（长波长）被拉长、覆盖更长距离，比朴素 PI 更平滑。
- **YaRN**：按波长把维度分三区——波长远小于训练长度的保持外推，远大于训练长度的做插值，中间区域线性过渡（NTK-by-parts）；同时加入与 $s$ 相关的注意力温度缩放，补偿长上下文下注意力分布变平。实践中通常配合长文继续预训练。Llama-3 直接把基频从 10000 提到 500,000，就是在预训练阶段为长上下文预留频率空间。

| 技术 | 复杂度 / KV | 核心机制 | 代表 | 代价 |
| --- | --- | --- | --- | --- |
| 全注意力 | $O(T^2)$ / $O(T)$ | 所有位置互看 | 原始 Transformer | 长文昂贵 |
| 滑动窗口 | $O(TW)$ / $O(W)$ | 只看最近 $W$ 个 | Mistral 7B | 远距检索弱 |
| 稀疏/块稀疏 | 约 $O(T\sqrt{T})$ 或 $O(T)$ | 局部 + 全局 + 随机/块模式 | Longformer、BigBird | 模式与 kernel 复杂 |
| 线性注意力/SSM | $O(T)$ / 固定状态 | 递归状态或核分解 | Mamba | 精确召回较弱 |
| RoPE 外推 | 不改复杂度 | PI / NTK / YaRN / 调基频 | Llama-3、Qwen | 需长文继续训练与评测 |

长上下文不是改个配置就能兑现的：位置编码决定“能不能放得下”，长文数据决定“会不会用”，评测（needle-in-haystack、RULER、LongBench 等）决定“宣称的上下文”与“有效上下文”差多少。很多模型标称 128K，但在中段检索与多跳推理上明显下滑；工程上应针对自己的任务测有效上下文。

## 同一配置下的横向对比

把配置 A（$L=32$、$n_{\text{heads}}=32$、$d_{\text{head}}=128$、$d=4096$、fp16、4K、batch=1）的账本汇总如下。注意 MLA 的“注意力 FLOPs”按吸收式推理估算：每个头在 $512+64$ 维潜空间上做 QK 点积、在 512 维上做 V 加权；GQA/MQA 的查询头数不变，因此 QK/AV 计算量相同。

| 方案 | K/V 头数或缓存内容 | 每 token 每层缓存 | 4K 单请求 | batch=8 | 相对 MHA 压缩 | 解码注意力 FLOPs / token | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MHA | $n_{kv}=32$ | 16,384 B | 2 GiB | 16 GiB | 1× | 约 2.15 GFLOPs | 质量基线，显存最贵 |
| GQA-8 | $n_{kv}=8$ | 4,096 B | 512 MiB | 4 GiB | 4× | 约 2.15 GFLOPs | 质量接近 MHA，主流选择 |
| GQA-4 | $n_{kv}=4$ | 2,048 B | 256 MiB | 2 GiB | 8× | 约 2.15 GFLOPs | 更激进，需验证质量 |
| MQA | $n_{kv}=1$ | 512 B | 64 MiB | 512 MiB | 32× | 约 2.15 GFLOPs | 最省，质量折损与训练难度大 |
| MLA | $c^{KV}$ 512 维 + $k^R$ 64 维 | 1,152 B | 144 MiB | 1.125 GiB | 14.2× | 约 9.26 GFLOPs | 保留全部查询头，实现复杂 |

在 70B 级配置 B（$L=80$、$n_{\text{heads}}=64$、$d_{\text{head}}=128$、4K、batch=1）下：MHA 为 10 GiB，GQA-8 为 1.25 GiB，MQA 为 160 MiB，MLA 为 360 MiB（压缩 28.4 倍）。头数更多的配置 C（$L=60$、$n_{\text{heads}}=128$）下：MHA 15 GiB、GQA-8 960 MiB、MQA 120 MiB、MLA 270 MiB（压缩 56.9 倍）。可以总结出三点：

1. **GQA 是当前最稳妥的通用解**：实现简单、训练稳定、质量接近 MHA，把 KV 显存与带宽降到 1/4～1/8；Llama-2 70B、Llama-3、Mistral 等大量模型采用。
2. **MLA 是“头数多、上下文长”场景的显存利器**：以更多注意力计算和更复杂实现换取数量级的 KV 压缩，特别适合 $n_{\text{heads}}$ 很大的模型；DeepSeek-V2/V3 证明了它在超大模型上的可行性。
3. **MoE 与 KV Cache 正交**：MoE 放大的是 FFN 总参数与激活参数，KV Cache 仍按注意力配置计算；因此“MoE + GQA/MLA”可以叠加使用，但总显存与 all-to-all 通信要另算。长上下文则会把上述所有 KV 数字再乘上上下文倍数，必须和位置外推、长文数据一起规划。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 4K 上下文、batch 8 时推理 OOM，但权重明明放得下 | 只估了模型权重，漏算 KV Cache 与激活；MHA 的 KV 随 batch/上下文线性增长 | 用 $M_{\text{KV}}$ 公式先算账；改用 GQA/MLA、KV 量化、PagedAttention，或降低 batch/上下文 |
| 改了 GQA 后 loss 震荡、效果明显变差 | 从头训练 GQA 或 K/V 共享过激（如直接 MQA），未做上训练 | 从 MHA 检查点均值池化 K/V 头上训练约 5% 步数；先试 GQA-8，再逐步减组 |
| MLA 推理速度不升反降 | 没有做矩阵吸收，每步都显式还原 K/V；或 kernel 未适配潜空间维度 | 在推理引擎中实现 $W^{UK}$ 吸收到 query、$W^{UV}$ 吸收到输出投影；核对张量形状 |
| MoE 训练后期只有少数专家在工作 | 负载均衡损失过小或未开启，路由器“赢家通吃” | 加 $\mathcal{L}_{\text{aux}}$（$\alpha\approx0.01$）与 z-loss；监控各专家分配数与最大/最小负载比 |
| 专家并行训练吞吐低、偶发卡死 | 各专家 token 数不均，all-to-all 通信成为瓶颈；容量不足导致丢弃 | 调容量因子与 Top-k、做负载均衡；使用 dropless 或专家选择路由；优化 all-to-all 重叠 |
| 长上下文标称 128K，实测中段信息找不到 | 只调大位置参数、缺少长文继续训练；或 RoPE 外推方式不匹配 | 采用 PI/NTK/YaRN 并做长文 continued pretraining；用 needle-in-haystack 与 RULER 分位置评测 |
| 滑动窗口模型回答不了远距离细节 | 单层窗口有限，远距信息只能逐层传播，检索精度不足 | 增大窗口、加入全局 token、关键层用全注意力，或改用稀疏/混合方案 |

## 本章小结

- Encoder-only（BERT/MLM）擅长理解与表示；Encoder-Decoder（T5/BART/Whisper）适合输入-输出边界清晰的任务；Decoder-only（GPT/Llama/Qwen）以逐 token 预测统一训练与推理，成为生成式大模型主流。
- KV Cache 显存为 $2L n_{kv} d_{\text{head}} s b\cdot\text{bytes}$。MHA 在 32 层/32 头/4K 下为 2 GiB；GQA-8 降到 512 MiB，MQA 降到 64 MiB；GQA 通过分组共享 K/V 在质量与显存间取平衡，且可用 MHA 检查点均值池化上训练。
- MLA 用低秩潜向量 $c^{KV}$ 联合压缩 K/V，加一条共享的解耦 RoPE key，缓存只存 $d_c+d_h^R$ 维；吸收矩阵 $W^{UK}$、$W^{UV}$ 后无需还原 K/V。同配置下可把 KV 压缩 14～57 倍，但注意力计算与实现复杂度更高。
- MoE 用 Top-k 路由把 FFN 换成多个专家：计算按激活参数、显存按总参数；容量因子控制 token 丢弃，负载均衡损失防止路由塌缩；MoE 不改变 KV Cache。
- 长上下文靠滑动窗口、稀疏注意力、线性/SSM 降低复杂度，并用 PI、NTK-aware、YaRN 或调基频扩展 RoPE；还要配合长文数据与有效上下文评测。

下一章把视角从“单次前向”拉到“如何把模型训出来”：预训练目标与数据工程、Chinchilla 缩放律的最优分配、训练稳定性，以及 DP/TP/PP/SP 并行与 ZeRO、FlashAttention 的显存和 IO 账本。

## 动手练习与思考题

**练习 1**：某模型 $L=48$、$n_{\text{heads}}=32$、$d_{\text{head}}=128$，使用 fp16、4K 上下文、batch=4。
1. 分别计算 MHA、GQA-8、GQA-4、MQA 的 KV Cache 总量。
2. 若把上下文扩到 16K、batch 不变，MHA 的 KV Cache 是多少？如果只有 80 GiB 显存且权重要占 60 GiB，还能放下吗？
3. GQA-8 的 K/V 头数从 32 降到 8，为什么注意力分数计算量几乎不变？

<details>
<summary>参考答案与解题思路</summary>

1. 每 token 每层缓存：MHA 为 $2\times32\times128\times2=16{,}384\text{ B}$；GQA-8 为 $4{,}096\text{ B}$；GQA-4 为 $2{,}048\text{ B}$；MQA 为 $512\text{ B}$。总量为每层缓存 $\times L\times s\times b$：
   - MHA：$16{,}384\times48\times4096\times4=12.88\text{ GB}$（约 $12\text{ GiB}$）；
   - GQA-8：$4{,}096\times48\times4096\times4\approx3.22\text{ GB}$（约 $3\text{ GiB}$）；
   - GQA-4：约 $1.5\text{ GiB}$；MQA：约 $384\text{ MiB}$。
2. 16K 时 MHA 的 KV Cache 是 4K 的 4 倍，约 $48\text{ GiB}$；叠加权重 60 GiB 已达 108 GiB，超过 80 GiB，放不下。仅从 KV 看，4K 时 MHA 约 $12\text{ GiB}$，权重加 KV 约 72 GiB，勉强可放但余量很小；换 GQA-8 后 KV 仅约 $3\text{ GiB}$，余量充足。
3. GQA 只减少 K/V 的**头数**，查询头仍是 32 个；每个查询头仍要对其所属组的 K 做 $d_{\text{head}}=128$ 维点积，总计算量为 $n_{\text{heads}}\cdot s\cdot d_{\text{head}}$，与 MHA 相同。省下的是 K/V 的存储与读取带宽（以及 K/V 投影参数），不是点积次数。

</details>

**练习 2**：某模型 $L=60$、$n_{\text{heads}}=128$、$d_{\text{head}}=128$、$d_c=512$、$d_h^R=64$，fp16、8K 上下文。
1. 计算 MHA 与 MLA 的 KV Cache 总量，并求压缩比。
2. 若把 $n_{\text{heads}}$ 降到 32（其他超参不变），MLA 相对 MHA 的压缩比会变大还是变小？为什么？
3. 为什么 MLA 要把 RoPE 分支单独拆出来，而不能直接把 RoPE 作用在压缩后的 $c^{KV}$ 上？

<details>
<summary>参考答案与解题思路</summary>

1. MHA：$2\times128\times128\times2=65{,}536\text{ B}$ 每 token 每层；$65{,}536\times60\times8192=32.21\text{ GB}\approx30\text{ GiB}$。MLA：$(512+64)\times2=1{,}152\text{ B}$ 每层；$1{,}152\times60\times8192\approx566\text{ MB}\approx540\text{ MiB}$。压缩比约 $30/0.527\approx56.9$（与上下文长度无关）。
2. 压缩比会变小。MLA 缓存的维度 $d_c+d_h^R$ 与头数无关，而 MHA 缓存 $2n_{\text{heads}}d_{\text{head}}$ 随头数线性增长。头数从 128 降到 32 时，MHA 缓存降到原来的 $1/4$，MLA 不变，压缩比从约 56.9 降到约 14.2。这说明 MLA 的收益随头数增加而放大。
3. RoPE 是位置相关的旋转，若直接作用在 $c^{KV}$ 上，位置信息会与压缩表示耦合，缓存后无法复用于不同位置，也无法通过矩阵吸收把投影折叠进 query；且每个头需要不同的旋转结果，会破坏共享低秩潜向量的压缩收益。解耦 RoPE 用低维共享分支 $k^R$ 专门承载位置，让 $c^{KV}$ 只负责内容。

</details>

**练习 3**：某 MoE 模型 $T=4096$ 个 token、$E=8$ 个专家、Top-2、容量因子 $c_f=1.25$。
1. 计算每个专家的容量；若 8 个专家实际分配数为 $[1800,1400,1200,1000,900,800,700,392]$，有多少分配会被丢弃？若 $c_f=2.0$ 呢？
2. 该批平均路由概率为 $P=[0.24,0.17,0.15,0.12,0.11,0.09,0.07,0.05]$，求 $f$ 与 $\mathcal{L}_{\text{aux}}$（$\alpha=0.01$），并与均匀时比较。
3. 若模型总参数 47B、每 token 激活 13B，训练时把专家并行到 8 张卡，显存和通信各有什么挑战？

<details>
<summary>参考答案与解题思路</summary>

1. 容量 $=\lceil 4096\times2/8\times1.25\rceil=\lceil1280\rceil=1280$。超过容量的有专家 0（$1800-1280=520$）与专家 1（$1400-1280=120$），共丢弃 640 个分配；若 $c_f=2.0$，容量为 2048，无专家溢出，丢弃 0 个。可见容量因子直接影响有效训练 token 数。
2. 总分配数 $Tk=8192$，$f_i=n_i/8192$，得 $f\approx[0.220,0.171,0.146,0.122,0.110,0.098,0.085,0.048]$。于是
   $$
   \mathcal{L}_{\text{aux}}=8\sum_i f_iP_i\approx 8\times 0.1477\approx 1.181
   $$
   均匀时 $f_i=P_i=0.125$，损失为 1.0；这里 1.18 高于基准，说明专家 0、1 同时占了较高的分配占比与路由概率。$\alpha=0.01$ 时损失项约 $0.0118$。
3. 显存上，全部专家都要驻留（47B fp16 约 94 GB），单卡放不下，需要专家并行把专家分片到 8 卡，并配合 ZeRO 切分优化器状态与梯度，同时预留激活与 KV Cache；通信上，每个 token 要发往其他卡上的专家，前向、反向都需 all-to-all，负载不均会让最慢的卡拖住整体，容量不足还会丢 token。

</details>

**练习 4**：某团队要把 4K 上下文的 7B 模型扩到 64K，同时把推理显存压到单卡 80 GiB 以内（权重约 14 GiB）。请从 KV Cache、位置编码、训练数据三方面给出方案，并用数字说明为什么不能只改 RoPE。

<details>
<summary>参考答案与解题思路</summary>

- **KV Cache**：若维持 MHA（32 层、32 头、$d_{\text{head}}=128$），64K、batch=1 的 KV 为 $16{,}384\times32\times65{,}536=32\text{ GiB}$，叠加 14 GiB 权重共 46 GiB，尚可；batch=2 时 KV 达 64 GiB（合计 78 GiB，几乎无余量），batch=4 达 128 GiB，不可行。应改用 GQA-8（64K 时约 8 GiB）或 MLA（约 2.25 GiB），并配合 KV 量化与 PagedAttention 管理碎片，按显存预算控制 batch。
- **位置编码**：直接把 RoPE 外推到 64K（$s=16$）会进入未见角度区间，质量下降。应使用 PI、NTK-aware 或 YaRN（或像 Llama-3 那样调大基频），并做长文 continued pretraining；只改位置参数不训练，模型“能算”但“不会用”。
- **训练数据**：扩展窗口需要长度分布匹配的长文语料（书籍、代码仓库、长文档），并做长度课程学习（如 4K→16K→64K 逐步扩）；同时用 needle-in-haystack、RULER 等分位置、分难度评测有效上下文。
- **结论**：只改 RoPE 只解决“位置索引能表示到 64K”，KV Cache 显存、长文数据与有效上下文评测一个都不能少。

</details>
