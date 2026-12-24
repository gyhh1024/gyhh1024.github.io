---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 3
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 03 · GQA、MLA 与 MoE：现代架构演进
summary: 学完能读模型配置算清缓存显存与单卡并发，在分组查询、低秩压缩与混合专家之间做选型；附部署参数、压测排错步骤与面试速答，直接服务推理与选型。
---

## 本章目标与前置知识

第 2 章的多头注意力能跑通，但进入真实推理后，账单立刻刺眼：一个 32 层、32 头、`d_head = 128` 的 7B 模型，在 4K 上下文、batch=1 时仅 KV Cache 就要 **2 GiB**；batch 提到 8，就是 16 GiB，比 fp16 权重还大。MQA、GQA、MLA、MoE、滑动窗口等演进，都可理解为“质量、显存、计算、上下文长度”四个约束下的工程折中。

读完本章你应当能够：

- 对比 Encoder-only、Encoder-Decoder、Decoder-only 的训练目标、注意力方向与适用任务，知道什么场景该选哪一类。
- 读一个模型的 `config.json`，手算 MHA/MQA/GQA/MLA 的每 token 缓存、4K/8K 总量与 batch 倍数，并换算成“一张卡能开多少并发”。
- 解释 GQA 的分组共享与 MLA 的低秩压缩、解耦 RoPE、矩阵吸收，知道它们各自省的是显存、带宽还是参数。
- 说清 MoE 的 Top-k 路由、容量因子、token 丢弃与负载均衡，分清“激活参数”和“总参数”，能估 MoE 部署要多少显存。
- 梳理滑动窗口、稀疏注意力、线性/SSM 与 RoPE 外推（PI、NTK-aware、YaRN）的机制、代价与有效上下文评测。
- 面试能答：KV 公式、MHA/MQA/GQA/MLA 对比、MoE 负载均衡、长上下文优化，以及“80GB 卡上怎么调 batch 与上下文”。

**前置知识**：第 2 章的 MHA、因果掩码、RoPE 与参数账本；矩阵乘法形状规则；显存单位换算（`1 GiB = 2^30 B`，`1 GiB = 1.074 GB`）。不要求会推 MLA 的矩阵吸收，先记住“缓存什么、省了多少、代价是什么”。

## 程序员视角：这章用在哪

你选模型、租卡、配推理服务时，这章就是“显存预算表”。同样标称 8B，MHA 和 GQA-8 在 32K 上下文下的 KV 差 4 倍，直接决定一张 80GB 卡能开 3 个还是 15 个并发；标称 671B 的 MoE 虽然每 token 只激活 37B，权重却要按 671B 常驻显存，租卡时不能只按“激活参数”下单。API 的“128K 上下文”也不是免费的：长上下文请求的预填充、KV 占用与延迟都会涨，工程上要按业务实际长度选窗口、开前缀缓存、控制 batch。

实际工具链里，你会在这些地方碰到本章概念：Hugging Face 的 `config.json` 里有 `num_attention_heads`、`num_key_value_heads`、`head_dim`、`max_position_embeddings`、`rope_scaling`；vLLM 启动参数有 `--max-model-len`、`--gpu-memory-utilization`、`--max-num-seqs`、`--tensor-parallel-size`、`--kv-cache-dtype`、`--enable-prefix-caching`；MoE 模型要关注专家并行与 `--enable-expert-parallel`（不同框架参数名不同）；llama.cpp 侧关心 `-c` 上下文、`-ngl` 卸载层数与 KV 量化。看懂这些字段，比背架构图更能避免 OOM 和选错模型。

面试里，这章是区分“只会调 API”和“懂系统”的高频区：KV Cache 公式与 MHA→GQA→MLA 的演化、MoE 的激活/总参数、容量因子与 aux loss、长上下文的几种路线、RoPE 外推。建议先掌握“配置文件 → 显存账本 → 选型结论”，MLA 的矩阵吸收证明、稀疏注意力的复杂度推导、MoE aux loss 的梯度细节可先跳过；等你要改推理内核或做预训练时再展开。

- **模型选型/部署**：先算权重 + KV + 激活是否能放进目标卡，再谈吞吐；上下文与并发是乘法关系。
- **推理服务调参**：vLLM 的 `max_model_len`、`max_num_seqs`、`gpu_memory_utilization` 要一起调；长上下文优先看 KV 量化与前缀缓存。
- **MoE 部署**：按总参数估权重显存、按激活参数估计算量、按专家数估通信；三者不能混。
- **长上下文产品**：标称 128K 不等于有效 128K；要测 needle/RULER/业务长文问答，再决定窗口与切块策略。
- **面试**：先画 KV 公式，再讲 GQA/MLA 省在哪，最后落到“我会怎么配”；推导可后补。

## 三大架构：Encoder-Decoder、Encoder-only 与 Decoder-only

Transformer 最初是 Encoder-Decoder 结构：编码器双向读入源序列，解码器在因果掩码下逐词生成，并通过**交叉注意力（cross-attention）**读取编码器输出。后来分化为三条路线：

- **Encoder-only**：以 BERT 为代表。所有位置双向互看，训练目标是**掩码语言建模（MLM）**——遮住 15% 的 token（80% 换成 `[MASK]`、10% 随机、10% 不变），从左右上下文还原。它擅长分类、检索与语义表示，但没有自回归生成接口；BERT-base 约 110M 参数、12 层、`d = 768`，至今仍是 embedding/rerank 的性价比之选。
- **Encoder-Decoder**：以 T5、BART、Whisper 为代表。编码器双向理解输入，解码器因果生成输出。T5 用**跨度破坏（span corruption）**，把连续片段替换成哨兵 token 让解码器重建；BART 用加噪-去噪目标。推理时编码器只跑一次，适合翻译、摘要、语音转写等边界清晰的任务。
- **Decoder-only**：以 GPT、Llama、Qwen、DeepSeek 为代表。整段文本用因果注意力，训练目标就是第 1 章的**因果语言建模（CLM）**，每个位置都预测下一个 token。没有编码器与交叉注意力，结构最统一；同一模型通过 prompt 即可完成问答、摘要、代码生成，并展现上下文学习能力。

| 架构 | 代表模型 | 训练目标 | 注意力方向 | 推理特点 | 典型任务 |
| --- | --- | --- | --- | --- | --- |
| Encoder-only | BERT、RoBERTa、DeBERTa | MLM（15% 掩码） | 双向自注意力 | 一次前向，无自回归 | 分类、检索、embedding |
| Encoder-Decoder | T5、BART、Whisper | 跨度重建/去噪 | 编码器双向 + 解码器因果 + 交叉注意力 | 编码一次，解码逐词 | 翻译、摘要、语音 |
| Decoder-only | GPT、Llama、Qwen、DeepSeek | CLM（逐 token 预测） | 因果自注意力 | KV Cache 自回归 | 通用生成、对话、推理 |

**为什么 Decoder-only 成为主流？** 训练目标与推理行为一致，不存在目标错配；CLM 对每个位置都计算损失，监督密度高于只对 15% 位置计损的 MLM；只需维护一个因果注意力栈，KV Cache、并行训练与长上下文优化都围绕它展开；从 GPT-3 到 Llama、DeepSeek，Scaling Laws 与涌现能力几乎都在这一路线被验证。不过 Encoder-only 在检索、embedding、rerank 等只需“理解”的场景仍更省算力，Encoder-Decoder 在翻译与语音上依旧有优势。选型时先问“要生成还是只要表示”，别默认所有任务都上生成模型。

## KV Cache 与 MHA → MQA → GQA

### KV Cache 的显存公式

自回归解码时，第 `t` 步只输入最新 token，但注意力要与前文所有 K、V 做点积；把每层每个 token 的 K、V 缓存起来，每步只算新 token 的 Q 并读缓存，这就是 **KV Cache**。设层数为 `L`、K/V 头数为 `n_kv`、每头维度为 `d_head`、上下文长度为 `s`、batch 为 `b`、每元素字节数为 `bytes`（fp16 时为 2），则：

$$
M_{\text{KV}}=2\cdot L\cdot n_{kv}\cdot d_{\text{head}}\cdot s\cdot b\cdot \text{bytes}
$$

系数 2 来自 K 与 V 两份缓存。MHA 取 `n_kv = n_heads`；**MQA（Multi-Query Attention）**让所有查询头共享 1 组 K/V，即 `n_kv = 1`；**GQA（Grouped-Query Attention）**把查询头分成 `G` 组，每组共享 1 组 K/V，即 `n_kv = G`，当 `G = n_heads` 时退化为 MHA，当 `G = 1` 时退化为 MQA。

**代入数字（配置 A）**：`L = 32`、`n_heads = 32`、`d_head = 128`、fp16、`s = 4096`、`b = 1`。MHA 的每 token 每层缓存为 `2 × 32 × 128 × 2 = 16,384 B = 16 KiB`；乘 32 层得每 token `512 KiB`，再乘 4096 得 `2 GiB`。GQA-8 每层只需 `4 KiB`，4K 上下文共 `512 MiB`；MQA 每层 `512 B`，4K 共 `64 MiB`。若 batch=8，所有数字再乘 8：MHA 达到 `16 GiB`，已经超过该 7B 模型 fp16 权重的约 `13.5 GB`。

**代入数字（配置 B，70B 级）**：`L = 80`、`n_heads = 64`、`d_head = 128`、fp16、4K、batch=1。MHA 需 `2 × 64 × 128 × 2 × 80 × 4096 = 10 GiB`；GQA-8 只需 `1.25 GiB`；MQA 为 `160 MiB`。可见头数越多、层数越深，KV Cache 的绝对量越惊人。

解码是**访存受限**的：每生成一个 token 都要把权重与 KV Cache 从 HBM 读一遍。权重读取可被 batch 摊薄；KV 读取量则随上下文与 batch 线性增长。batch=1、4K 时 MHA 的 KV 读取为每 token `512 KiB`，相对 13.5 GB 权重还不算大；但上下文到 32K 或 batch=8 时，KV 就成为主项。GQA 把 `n_kv` 从 32 降到 8，相当于把这项读取降到 `1/4`，这是它最直接的收益。

GQA 还减少了 K/V 投影参数：MHA 每层注意力为 `4d²`；GQA-8 为 `2d² + 2d·(n_kv·d_head) = 2.5d²`，第 2 章 7B 配置下注意力参数从 2.15B 降到 1.34B。但 GQA/MQA 减少的是 K/V 的存储与带宽，查询头数不变，注意力分数与加权求和的计算量基本不变。

GQA 质量介于 MHA 与 MQA 之间：MQA 最省，但所有查询头共用一组 K/V，表达能力受限、训练不稳；GQA-8 通常接近 MHA，GQA-4 更激进。工程上常从 MHA 检查点**上训练（uptraining）**：同组 K/V 头做均值池化，再用约 5% 的预训练步数继续训练，比从头训练更省算力。

```python
def kv_bytes(L, n_kv, d_head, seq=4096, batch=1, bpe=2, latent=None):
    """latent=(d_c, d_rope) 时按 MLA 的缓存内容计算；返回每 token 每层与总量（字节）"""
    per_layer = (latent[0] + latent[1]) * bpe if latent else 2 * n_kv * d_head * bpe
    return per_layer, per_layer * L * seq * batch

print(f"{'scheme':<8}{'B/tok/layer':>14}{'4K MiB':>10}{'batch8 MiB':>13}")
for name, nkv, latent in [("MHA", 32, None), ("GQA-8", 8, None), ("GQA-4", 4, None),
                          ("MQA", 1, None), ("MLA", 0, (512, 64))]:
    per, one = kv_bytes(32, nkv, 128, latent=latent)
    _, eight = kv_bytes(32, nkv, 128, batch=8, latent=latent)
    print(f"{name:<8}{per:>14d}{one / 2**20:>10.0f}{eight / 2**20:>13.0f}")
```

预期输出（配置 A：32 层、`d_head = 128`、4K、fp16；MLA 取 `d_c = 512`、`d_h^R = 64`）：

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

<details>
<summary>数学推导（可选看）：KV Cache 公式的来源、GQA 的参数量与上训练</summary>

**（1）为什么是 2 份、为什么乘 L 与 s**

每个 token 在每层都要生成一份 K 和一份 V，形状都是 `n_kv × d_head`，各占 `n_kv·d_head·bytes` 字节；两份即 `2·n_kv·d_head·bytes`。缓存要覆盖 `L` 层、`s` 个历史 token（含当前 token，通常按最大序列长度预留）与 `b` 条并发序列，因此：

$$
M_{\mathrm{KV}}=2\,L\,n_{kv}\,d_{\mathrm{head}}\,s\,b\,\mathrm{bytes}
$$

实测时还要加上分配器碎片、page 表与对齐开销（PagedAttention 的块大小、显存对齐），通常比公式多 5%–15%。`s` 要按 `max_model_len` 预留，而不是按平均长度，否则长请求会触发抢占/重算。

**（2）参数量视角下的 GQA**

每层注意力参数：

$$
\underbrace{d^2}_{W_Q}+\underbrace{d\cdot(n_{kv}d_{\mathrm{head}})}_{W_K}+\underbrace{d\cdot(n_{kv}d_{\mathrm{head}})}_{W_V}+\underbrace{d^2}_{W_O}
=2d^2+2d\,n_{kv}d_{\mathrm{head}}
$$

MHA 时 `n_kv·d_head = d`，得 `4d²`；GQA-8（`d = 4096, n_heads = 32, d_head = 128, n_kv = 8`）为 `2d² + 2d·1024`，约为 `2.5d²`。注意查询头 `W_Q` 与输出 `W_O` 不变，因此 QK/AV 的乘加次数不变，变的只是 K/V 的投影、缓存与读取带宽。

**（3）上训练（uptraining）的做法**

从 MHA 检查点出发，把同一组内的 K/V 头在参数上做均值池化：若 `n_heads / n_kv = g`，第 `j` 组的新 K 头为 `(1/g)Σ_{i∈group j} W_K^i`，V 头同理。这样初始输出近似原 MHA，再继续训练约 5% 的预训练 token 数让模型适应共享。相比从头训 GQA，省下大部分预训练算力，也更稳定。MQA 的共享更激进，同样可用均值池化初始化，但通常需要更多恢复训练。

**（4）为什么头数越多，GQA 省得越多**

KV 大小与 `n_kv` 成正比；MHA 的 `n_kv = n_heads`。把 `n_kv` 固定为 8 时，`n_heads = 32` 的 MHA 与 GQA-8 相差 `32/8 = 4` 倍，`n_heads = 128` 时相差 `128/8 = 16` 倍。这也是 MLA 在“头数多”的模型上压缩比更高的原因：它的缓存维度与头数基本无关。

</details>

## MLA：低秩联合压缩与解耦 RoPE

GQA 的思路是“少存几组 K/V”，而 **MLA（Multi-head Latent Attention）**换了一个维度：**不存 K/V 本身，只存一个低秩潜向量，需要时再还原**。DeepSeek-V2 提出并大规模验证了该方案，后续 DeepSeek-V3/R1 也沿用。其核心是把每个 token 的隐藏状态 `h_t` 压成低维潜向量 `c_t^KV`（`d` 维 → `d_c` 维），再分别投影出内容部分的 K、V；注意力计算用还原出的 K、V，但**缓存里只放潜向量**，相当于把 K/V 的联合生成做成低秩分解。缓存中的潜向量维度 `d_c` 远小于 `2 · n_heads · d_head`，头数越多省得越多。

RoPE 带来一个麻烦：它是位置相关的乘法旋转，缓存 `c^KV` 后若再旋转 K，无法把位置“吸收”进投影矩阵；缓存旋转后的 K 又回到高维。MLA 用**解耦 RoPE（decoupled RoPE）**：额外用一条小分支生成共享的 RoPE key，query 也配一条 RoPE 分支。每个头的注意力分数变成“内容部分 + 位置部分”，其中位置部分用的 `k^R` 在所有头之间共享，维度只有 `d_h^R = 64`。于是每个 token 每层真正要缓存的内容只有 `c^KV`（512 维）与 `k^R`（64 维）。

**矩阵吸收**是 MLA 推理高效的关键。以内容部分为例，`q^C` 与 `k^C` 的点积可以先在 query 侧乘上 `W^UK`，直接与缓存的 `c^KV` 做点积，不必显式还原 `k^C`；value 侧可以先对 `c^KV` 加权求和，再一次性乘 `W^UV` 与 `W^O`。于是缓存里永远只有 `c^KV` 与 `k^R`，推理引擎只要在潜空间做注意力即可。

**代入数字（配置 C）**：`L = 60`、`n_heads = 128`、`d_head = 128`、`d_c = 512`、`d_h^R = 64`、fp16、4K、batch=1。若用 MHA，每 token 每层缓存 `2 × 128 × 128 × 2 = 64 KiB`，4K 上下文合计 `15 GiB`；MLA 每层只缓存 `(512 + 64) × 2 = 1,152 B`，4K 合计 `270 MiB`，压缩 **56.9 倍**。与同配置的 GQA-8 相比（`960 MiB`），MLA 还小 **3.56 倍**，却保留了全部 128 个查询头；与 MQA（`120 MiB`）相比则略大，但 MQA 只有 1 组 K/V，质量折损明显。注意 MLA 的压缩比随头数增加而提高：同样的 `d_c = 512`、`d_h^R = 64`，在 32 头的配置 A 中只压缩 14.2 倍，因为潜向量维度与头数无关，头数越多，省下的越多。

MLA 也有代价：实现更复杂，训练要维护多组投影与解耦 RoPE 分支，推理引擎要正确做矩阵吸收；吸收式推理下每头在 576 维潜空间做点积，注意力 FLOPs 高于 MHA 的 128 维（配置 A 下约 `9.26` 对 `2.15 GFLOPs/token`），但 KV 读取从每 token `512 KiB` 降到 `36 KiB`，省下的访存远大于多出的算力；`d_c` 是超参，太小会损失质量。DeepSeek-V2 报告称，其相比上一代模型把 KV Cache 降低约一个数量级，并显著提升生成吞吐。工程上，能否吃到 MLA 的收益，取决于推理框架是否实现了吸收与对应 kernel；只把模型权重跑起来、却退回显式还原 K/V，会既慢又费显存。

<details>
<summary>数学推导（可选看）：MLA 的低秩投影、解耦 RoPE、矩阵吸收与缓存公式</summary>

**（1）低秩联合压缩**

$$
c_t^{KV}=W^{DKV}h_t\in\mathbb{R}^{d_c},\qquad
k_t^C=W^{UK}c_t^{KV},\qquad
v_t^C=W^{UV}c_t^{KV}
$$

其中 `h_t ∈ R^d` 是该层输入隐藏状态，`d_c ≪ 2·n_heads·d_head`。`W^DKV` 形状 `d_c × d`，`W^UK`、`W^UV` 形状 `(n_heads·d_head) × d_c`。训练时 K、V 通过 `c^KV` 还原；推理缓存只存 `c^KV`。

**（2）解耦 RoPE**

$$
k_t^R=\mathrm{RoPE}\left(W^{KR}h_t\right)\in\mathbb{R}^{d_h^R},\qquad
q_t^R=\mathrm{RoPE}\left(W^{QR}h_t\right)
$$

`k_t^R` 在所有头之间共享，`q_t^R` 每个头一份（维度 `d_h^R`）。第 `h` 个头的注意力分数为：

$$
\mathrm{score}_{t,j}^{(h)}
=\left(q_{t,h}^C\right)^\top k_{j,h}^C
+\left(q_{t,h}^R\right)^\top k_{j}^R
$$

第一项是内容匹配，第二项是位置匹配。RoPE 只作用在低维 `q^R`、`k^R` 分支上，不碰 `c^KV`，因此位置旋转不会破坏低秩缓存。

**（3）缓存公式**

每个 token 每层缓存 `c_t^KV`（`d_c` 维）与 `k_t^R`（`d_h^R` 维），都不含头数因子：

$$
M_{\mathrm{KV}}^{\mathrm{MLA}}
=(d_c+d_h^R)\cdot L\cdot s\cdot b\cdot\mathrm{bytes}
$$

配置 C：`(512+64)×2 = 1,152 B` 每 token 每层；`1,152×60×4096 = 283,115,520 B ≈ 270 MiB`。配置 A 的 32 层：`1,152×32×4096 = 150,994,944 B = 144 MiB`。

**（4）矩阵吸收**

内容部分：

$$
\left(q_{t,h}^C\right)^\top k_{j,h}^C
=\left(q_{t,h}^C\right)^\top W_h^{UK}c_j^{KV}
=\left(W_h^{UK\top}q_{t,h}^C\right)^\top c_j^{KV}
=\left(\tilde q_{t,h}^C\right)^\top c_j^{KV}
$$

也就是把 `W^{UK}` 吸收到 query 侧，直接用变换后的 query 与缓存的 `c_j^KV` 做点积，不必显式还原 `k_j^C`。value 侧：

$$
\sum_j a_{hj}v_{j,h}^C
=\sum_j a_{hj}W_h^{UV}c_j^{KV}
=W_h^{UV}\left(\sum_j a_{hj}c_j^{KV}\right)
$$

先对 `c^KV` 加权求和，再一次性乘 `W^{UV}` 与 `W^O`。于是缓存里永远只有 `c^KV` 与 `k^R`。代价是每头在 `d_c + d_h^R` 维上做点积，注意力 FLOPs 高于 `d_head` 维的 MHA；但 KV 读取从 `2·n_heads·d_head·bytes` 降到 `(d_c+d_h^R)·bytes`，长上下文与高并发下省下的带宽占主导。

**（5）压缩比随头数变化**

压缩比 `= (2·n_heads·d_head)/(d_c+d_h^R)`。固定 `d_c = 512, d_h^R = 64, d_head = 128` 时，`n_heads = 32` 得 `8192/576 ≈ 14.2`，`n_heads = 128` 得 `32768/576 ≈ 56.9`。所以 MLA 特别适合头数多（如 128 头）的超大模型；对 32 头模型，压缩收益就没有那么夸张。

</details>

## MoE：路由、容量与负载均衡

前几节改的是注意力，**MoE（Mixture-of-Experts）**改的是 FFN：把一个稠密 FFN 换成 `E` 个专家 FFN，每个 token 只激活其中 `k` 个，由门控网络路由。于是**总参数随 `E` 增长，每 token 计算量只随 `k` 增长**。

设 token 表示为 `x_t`，路由器输出对 `E` 个专家的打分 `g_t = softmax(W_g x_t)`，取分数最高的 `k` 个专家，用对应权重对专家输出加权求和。Top-1 代表是 Switch Transformer，Top-2 代表是 Mixtral 8x7B 与 DeepSeekMoE；DeepSeek 系列也有 sigmoid 门控与共享专家等变体。

### 专家容量因子与 token 丢弃

如果所有 token 都挤向同几个专家，GPU 上的负载会严重不均甚至溢出。工程上为每个专家设置容量：`cap = ceil(T·k/E × c_f)`，其中 `T` 是批内 token 数，`c_f` 是**容量因子（capacity factor）**，常取 `1.0`～`1.25`。若某专家已满，超出的 token 会被丢弃（该专家的贡献记为 0，或走回退路径）。`c_f` 越大越不易丢 token，但空闲槽位与算力浪费越大；太小则大量 token 被丢，训练信号受损。

**小算例**：`T = 8`、`E = 4`、`k = 2`、`c_f = 1.25`，容量为 `ceil(8×2/4 × 1.25) = 5`。前 4 个 token 选专家 0、1，后 4 个选专家 0、2，各专家分配数为 `[8, 4, 4, 0]`，专家 0 溢出 3 个，丢弃 3 个分配；若 `c_f = 2.0`，容量为 8，不再丢弃，但每层预留槽位翻倍。

### 负载均衡损失

没有约束时，路由器会“赢家通吃”：少数专家先获得更多 token，梯度更大、效果更好，又吸引更多 token，最终其余专家得不到训练。为此加入辅助损失（Switch/GShard 形式）：`L_aux = α·E·Σ f_i P_i`，其中 `f_i = n_i/(T·k)` 是分配占比（`Σ f_i = 1`），`P_i` 是该批 token 对专家 `i` 的平均路由概率，`α` 通常取 0.01 左右。路由均匀时 `f_i = P_i = 1/E`，该项取 1，这是训练追求的均衡基准；若某些专家同时被分配很多 token、又拥有较高的平均路由概率，乘积和会明显高于 1。`f_i` 由离散的 Top-k 选择决定、不可微，梯度主要通过 `P_i` 回传，把高 `f_i` 专家的 `P_i` 压低，从而缓解马太效应。

严格说它不是严格的散度下界，`f` 与 `P` 错配时可能低于 1，工程上会同时监控各专家分配数与丢弃率。若把 `f_i` 定义为“选中该专家的 token 占比”而不除以 `k`，均匀取值是 `k`，只差常数因子。此外，Switch 还用 z-loss 惩罚 router logits 过大以稳定训练。

**代入数字**：沿用上面的例子，`f = [0.5, 0.25, 0.25, 0]`；若该批平均路由概率为 `P = [0.532, 0.221, 0.221, 0.026]`，则 `L_aux = 4 × (0.5×0.532 + 0.25×0.221 + 0.25×0.221 + 0×0.026) = 1.506`。均匀时取 1.0，这里 1.506 高于基准，说明专家 0 过载；取 `α = 0.01`，该损失项为 0.0151。它本身不大，但足以在长训练中把路由器从“全压专家 0”推回均衡。下面的代码把路由、容量、丢弃与辅助损失算在一起：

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
P /= P.sum(axis=1, keepdims=True)     # 每 token 的路由概率
topk = np.argsort(-P, axis=1)[:, :k]  # Top-k 选择（不可微）
cnt = np.bincount(topk.ravel(), minlength=E)  # 每个专家分到的分配数
f = cnt / (T * k)                     # 分配占比，sum(f)=1
p_bar = P.mean(axis=0)                # 平均路由概率
aux = E * np.sum(f * p_bar)           # 均匀时取 1（均衡基准）
cap = int(np.ceil(T * k / E * cf))    # 每专家容量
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

<details>
<summary>数学推导（可选看）：MoE 路由、容量溢出与负载均衡损失的梯度</summary>

**（1）路由与加权**

$$
\mathbf{g}_t=\mathrm{softmax}\left(W_g x_t\right)\in\mathbb{R}^{E},\qquad
\mathcal{T}_t=\mathrm{TopK}\left(\mathbf{g}_t\right)
$$

$$
y_t=\sum_{i\in\mathcal{T}_t}\tilde{g}_{t,i}\,E_i(x_t)
$$

`E_i` 是第 `i` 个专家（通常是 SwiGLU FFN），`g̃_{t,i}` 是选中权重（有的实现会在选中 `k` 个权重上重新归一化）。Top-k 选择是离散操作，不可微；梯度只经过被选中的专家与权重 `g̃`。

**（2）容量与丢弃**

$$
\mathrm{cap}=\left\lceil\frac{T\cdot k}{E}\cdot c_f\right\rceil
$$

若专家 `i` 收到的 token 数 `n_i > cap`，多出的 `n_i − cap` 个分配被丢弃（或走回退）。注意 `cap` 按“每专家”算，而不是全局；`T` 是当前 micro-batch 的 token 数，所以 `c_f` 与 batch 大小、专家数、k 一起影响丢弃率。

**（3）负载均衡损失的梯度**

Switch 形式：

$$
\mathcal{L}_{\text{aux}}=\alpha\,E\sum_{i=1}^{E}f_iP_i,\qquad
f_i=\frac{n_i}{Tk},\qquad
P_i=\frac{1}{T}\sum_{t=1}^{T}g_{t,i}
$$

`f_i` 只由 Top-k 的硬分配计数得到，`∂f_i/∂g = 0`（几乎处处）；`P_i` 对路由 logits 可微。于是：

$$
\frac{\partial \mathcal{L}_{\text{aux}}}{\partial g_{t,i}}
=\frac{\alpha E f_i}{T}
$$

路由概率越高、该专家分配占比越大，惩罚梯度越大，把它往下压；但 `f_i` 本身也受路由影响，训练中二者共同演化。均匀时 `f_i = P_i = 1/E`，`L_aux = αE·E·(1/E²) = α`；注意这里未乘 `α` 时的基准是 1.0，所以代码里 `aux` 打印 1.506，真实 loss 项是 `α·aux`。`f` 与 `P` 错配时，`Σ f_iP_i` 可以低于 `1/E` 的基准，因此它并非严格散度，只是工程上的均衡代理；监控上要同时看 `max(n_i)/min(n_i)` 与丢弃率。

**（4）为什么不用 `f_i` 的梯度**

Top-k 的 `argmax` 不可微，若强行用 straight-through 或 Gumbel 近似，会引入噪声与额外超参；把梯度只放在 `P_i` 上简单、稳定，且足以改变路由分布。很多实现还会加入 router z-loss 控制 logits 规模，避免 softmax 饱和。

</details>

### 激活参数 vs 总参数

MoE 最容易被误解的一点是“参数多但计算省”。以 `d = 4096`、`d_ff = 14336`、`E = 8`、`k = 2`、32 层为例：每个 SwiGLU 专家约 `176.2M` 参数，8 个合计 `1.409B`；每 token 只走 2 个，激活 `352.3M`。32 层下来 FFN 总参数 `45.1B`、激活 `11.27B`；再加注意力约 2.15B 与嵌入/输出头约 0.26B，总参数约 `47.5B`，每 token 激活约 `13.7B`。Mixtral 8x7B 为 46.7B 总参数、约 12.9B 激活；DeepSeek-V3 为 671B 总参数、37B 激活。

于是 MoE 的权衡很清晰：**计算量按激活参数算，显存按总参数算**。部署时全部专家都要常驻显存（或做 CPU/NVMe offload），否则用**专家并行（expert parallelism）**加 all-to-all 把 token 发到对应专家；负载不均、token 丢弃与通信构成训练的主要难点。另一个常被忽略的点是：**MoE 不改变 KV Cache**——KV Cache 只由层数、K/V 头数、头维与上下文长度决定，增加专家数不会增加它。实践中还会用共享专家、细粒度专家切分提升参数效率。

## 长上下文：滑动窗口、稀疏注意力与位置外推

上下文长度直接放大注意力的二次开销与 KV Cache 的线性开销，因此现代模型从三个层面同时下手：**改注意力模式**、**改位置编码**、**补长文数据与评测**。

### 滑动窗口与稀疏注意力

**滑动窗口注意力（Sliding Window Attention，SWA）**让每个 token 只关注前 `W` 个 token，把单层复杂度从 `O(T²)` 降到 `O(T·W)`，KV Cache 也可以只保留最近 `W` 个 token（或按层不同窗口）。Mistral 7B 用窗口 4096、32 层：每层只看 4K，但信息可逐层向前传播，理论感受野可达 `32 × 4096 ≈ 131k` token；代价是远距信息要经多层“接力”，精确检索不如全注意力。

**稀疏注意力**放宽全连接：Longformer 用“局部窗口 + 全局 token + 膨胀窗口”，BigBird 用“局部 + 全局 + 随机”组合；工程上更常用块稀疏或可学习模式，需配合定制 kernel 才有真实加速。另一条路线是**线性注意力 / 状态空间模型（SSM）**，用递归状态或核技巧把复杂度降到 `O(T)`，代表如 Mamba；它们长程检索与精确复制弱于全注意力，因此也出现“注意力层 + SSM 层”的混合架构。

### RoPE 的长度外推

第 2 章提到，RoPE 在训练窗口内是相对位置编码，但位置超过训练长度后旋转角进入未见区间，注意力分布会漂移。常见扩展方法有：

- **位置插值（Position Interpolation，PI）**：把位置除以扩展倍数，`m' = m/s`，`s = L_new/L_train`。例如 4K 扩到 32K 时 `s = 8`，位置被压回训练区间；代价是相邻 token 角度差变小、局部区分度下降，通常需少量长文继续训练。
- **NTK-aware 缩放**：不动位置，改为调大基频 `b' = b·s^{d/(d−2)}`。高频维度（短波长）基本不变、保持局部区分，低频维度（长波长）被拉长、覆盖更长距离，比朴素 PI 更平滑。
- **YaRN**：按波长把维度分三区——波长远小于训练长度的保持外推，远大于训练长度的做插值，中间区域线性过渡（NTK-by-parts）；同时加入与 `s` 相关的注意力温度缩放，补偿长上下文下注意力分布变平。实践中通常配合长文继续预训练。Llama-3 直接把基频从 10000 提到 500,000，就是在预训练阶段为长上下文预留频率空间。

| 技术 | 复杂度 / KV | 核心机制 | 代表 | 代价 |
| --- | --- | --- | --- | --- |
| 全注意力 | `O(T²)` / `O(T)` | 所有位置互看 | 原始 Transformer | 长文昂贵 |
| 滑动窗口 | `O(TW)` / `O(W)` | 只看最近 `W` 个 | Mistral 7B | 远距检索弱 |
| 稀疏/块稀疏 | 约 `O(T√T)` 或 `O(T)` | 局部 + 全局 + 随机/块模式 | Longformer、BigBird | 模式与 kernel 复杂 |
| 线性注意力/SSM | `O(T)` / 固定状态 | 递归状态或核分解 | Mamba | 精确召回较弱 |
| RoPE 外推 | 不改复杂度 | PI / NTK / YaRN / 调基频 | Llama-3、Qwen | 需长文继续训练与评测 |

长上下文不是改个配置就能兑现的：位置编码决定“能不能放得下”，长文数据决定“会不会用”，评测（needle-in-haystack、RULER、LongBench 等）决定“宣称的上下文”与“有效上下文”差多少。很多模型标称 128K，但在中段检索与多跳推理上明显下滑；工程上应针对自己的任务测有效上下文。评测时还要控制变量：同一 prompt 模板、同一位置分布、同一解码参数，否则测出来的差异可能只是模板造成的。

<details>
<summary>数学推导（可选看）：滑动窗口/稀疏注意力的复杂度、RoPE 外推因子与有效上下文</summary>

**（1）复杂度**

全注意力：分数矩阵 `T×T`，`QKᵀ` 与 `WV` 各 `O(T²d)`，KV 缓存 `O(T)`。滑动窗口：每个位置只看前 `W` 个 key（严格说当前 token 加 `W−1` 个历史，具体实现差 1），计算 `O(TWd)`，每层 KV 缓存 `O(W)`；`L` 层感受野至多 `L·W`（信息可逐层向左传播），但并不是每个远距 token 都能被精确检索。块稀疏：把 `T` 维切成块，只计算选中的块对，复杂度取决于非零块数；线性/SSM：用固定大小状态 `O(d_state)` 递推，单层 `O(T)`，但状态容量受维度限制。

**（2）RoPE 外推因子**

PI：`m' = m/s`，`s = L_new/L_train`。NTK-aware：基频从 `b` 调到

$$
b'=b\cdot s^{\frac{d}{d-2}}
$$

YaRN 的 NTK-by-parts 按波长 `λ_i = 2π/θ_i` 与训练上下文 `L_train` 的比值分区：`λ_i / L_train` 很小（高频）的维度不插值，很大（低频）的维度插值，中间用线性斜坡混合；再对注意力 logits 乘温度 `1/√s` 或相应 `t` 因子。Llama-3 直接把 `rope_theta` 从 10000 调到 500000，使低频维度的波长在预训练阶段就覆盖更长距离。

**（3）有效上下文的度量**

把目标信息放在不同深度（如 10%、50%、90% 位置），测模型检索成功率；或让模型做多跳、聚合、代码跨文件引用等任务。常见现象是“开头/结尾好、中间差”（lost in the middle），以及随长度增加准确率下降。验收时应报告“在 X 长度、Y 位置、Z 任务上的准确率”，而不是只写“支持 128K”。

</details>

## 同一配置下的横向对比

把配置 A（`L = 32`、`n_heads = 32`、`d_head = 128`、`d = 4096`、fp16、4K、batch=1）的账本汇总如下。注意 MLA 的“注意力 FLOPs”按吸收式推理估算：每个头在 `512 + 64` 维潜空间上做 QK 点积、在 512 维上做 V 加权；GQA/MQA 的查询头数不变，因此 QK/AV 计算量相同。

| 方案 | K/V 头数或缓存内容 | 每 token 每层缓存 | 4K 单请求 | batch=8 | 相对 MHA 压缩 | 解码注意力 FLOPs / token | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MHA | `n_kv = 32` | 16,384 B | 2 GiB | 16 GiB | 1× | 约 2.15 GFLOPs | 质量基线，显存最贵 |
| GQA-8 | `n_kv = 8` | 4,096 B | 512 MiB | 4 GiB | 4× | 约 2.15 GFLOPs | 质量接近 MHA，主流选择 |
| GQA-4 | `n_kv = 4` | 2,048 B | 256 MiB | 2 GiB | 8× | 约 2.15 GFLOPs | 更激进，需验证质量 |
| MQA | `n_kv = 1` | 512 B | 64 MiB | 512 MiB | 32× | 约 2.15 GFLOPs | 最省，质量折损与训练难度大 |
| MLA | `c^KV` 512 维 + `k^R` 64 维 | 1,152 B | 144 MiB | 1.125 GiB | 14.2× | 约 9.26 GFLOPs | 保留全部查询头，实现复杂 |

在 70B 级配置 B（`L = 80`、`n_heads = 64`、`d_head = 128`、4K、batch=1）下：MHA 为 10 GiB，GQA-8 为 1.25 GiB，MQA 为 160 MiB，MLA 为 360 MiB（压缩 28.4 倍）。头数更多的配置 C（`L = 60`、`n_heads = 128`）下：MHA 15 GiB、GQA-8 960 MiB、MQA 120 MiB、MLA 270 MiB（压缩 56.9 倍）。可以总结出三点：

1. **GQA 是当前最稳妥的通用解**：实现简单、训练稳定、质量接近 MHA，把 KV 显存与带宽降到 1/4～1/8；Llama-2 70B、Llama-3、Mistral 等大量模型采用。
2. **MLA 是“头数多、上下文长”场景的显存利器**：以更多注意力计算和更复杂实现换取数量级的 KV 压缩，特别适合 `n_heads` 很大的模型；DeepSeek-V2/V3 证明了它在超大模型上的可行性。
3. **MoE 与 KV Cache 正交**：MoE 放大的是 FFN 总参数与激活参数，KV Cache 仍按注意力配置计算；因此“MoE + GQA/MLA”可以叠加使用，但总显存与 all-to-all 通信要另算。长上下文则会把上述所有 KV 数字再乘上上下文倍数，必须和位置外推、长文数据一起规划。

## 面试高频与速查

**Q：KV Cache 的显存怎么算？为什么乘 2？** A：`2 × L × n_kv × d_head × s × b × bytes`。K 与 V 各一份所以乘 2；`L` 是层数，`n_kv` 是 K/V 头数，`s` 是上下文长度，`b` 是并发 batch，`bytes` 是每元素字节（fp16 为 2）。例：32 层、32 头、`d_head = 128`、fp16、4K = 2 GiB；batch 8 就是 16 GiB。

**Q：MHA、MQA、GQA 的区别？为什么 GQA 能接近 MHA？** A：MHA 每个查询头一组 K/V；MQA 全部查询头共享 1 组；GQA 把查询头分 G 组，每组共享 1 组 K/V。GQA 保留了多组 K/V，组内共享只损失少量表达能力，实验上 GQA-8 接近 MHA，同时 KV 降为 1/4；MQA 更省但质量与训练稳定性代价大。实际常用 MHA 权重均值池化上训练约 5% 步数。

**Q：MLA 为什么能压缩这么多？代价是什么？** A：把 K/V 联合压成低秩潜向量 `c^KV`，缓存只存 `c^KV` 与共享的 RoPE key `k^R`；用解耦 RoPE 把位置从内容里拆出来，再用矩阵吸收避免显式还原 K/V。缓存维度与头数无关，头数越多压缩比越高（32 头约 14 倍、128 头约 57 倍）。代价是实现复杂、注意力 FLOPs 更高（潜空间点积更宽），需要推理框架支持吸收，`d_c` 太小损失质量。

**Q：MoE 的“激活参数”和“总参数”分别决定什么？** A：计算量按激活参数（每 token 走 k 个专家），显存按总参数（所有专家常驻）。47.5B 总参数、13.7B 激活的 MoE，fp16 权重约 95 GB，不能因为只激活 13.7B 就按 27 GB 估显存；要么多卡专家并行，要么量化/offload。

**Q：容量因子 `c_f` 怎么选？丢 token 有什么后果？** A：`cap = ceil(T·k/E × c_f)`。`c_f` 小则丢 token 多、训练信号受损；大则不丢但空闲槽位多、算力浪费，还要更多显存。常见 1.0–1.25，训练中监控每个专家分配数与丢弃率；推理通常不需要容量丢弃，直接走全部 token。

**Q：负载均衡损失为什么用 `f_i` 和 `P_i`？** A：`f_i` 是专家分到的 token 占比（硬分配），`P_i` 是平均路由概率（可微）。`L_aux = αEΣf_iP_i` 在均匀时取 1；若某些专家既分得多又概率高，损失上升，梯度通过 `P_i` 把它们的路由概率压低，缓解赢家通吃。它只是均衡代理、不是严格散度，要配合监控。

**Q：MoE 会改变 KV Cache 吗？** A：不会。KV Cache 只取决于层数、K/V 头数、头维与上下文；专家只替换 FFN。MoE 模型可以同时用 GQA/MLA 省 KV；但 MoE 增加了总权重、专家并行通信与负载均衡问题，这些要另算。

**Q：长上下文有哪些优化路线？各自代价？** A：改注意力模式（SWA、块稀疏、线性/SSM，降低 `T²` 但远距精确检索弱）、改位置编码（PI、NTK-aware、YaRN，需长文继续训练）、改 KV 管理（GQA/MLA、PagedAttention、KV 量化、前缀缓存）、补长文数据与评测。标称上下文不等于有效上下文，要用 needle/RULER/业务测试验证。

**Q：给你一张 80GB 卡和一个 8B 模型，怎么估算最大并发？** A：先算权重占用（8B fp16 ≈ 16 GB，按 GiB 约 15 GiB），留出激活/上下文/碎片（比如 4 GiB），剩下作 KV 预算；再算单请求 KV = 公式 × 上下文，并发 = KV 预算 ÷ 单请求 KV。GQA-8、8K 时约 1 GiB/请求，80GB 卡可开 60 路左右；MHA 则只有 15 路。实际还要受 `max_num_seqs`、调度与显存碎片限制，要压测确认。

**Q：长上下文从 4K 扩到 32K，RoPE 该怎么改？** A：先看模型是否原生支持；否则选 PI（位置除以 8）、NTK-aware（调大基频）或 YaRN，并做长文继续训练；只改配置、不训练，模型“能算”但“不会用”。Llama-3 的做法是预训练阶段直接把 `rope_theta` 调到 500000。改完用 needle 与业务长文评测，不要只看 loss。

**一句话记住：**

- KV Cache = `2 × 层数 × K/V 头数 × 头维 × 上下文 × batch × 字节`，`s` 与 `b` 都是乘法。
- GQA 省 KV、MQA 省到极致、MLA 压缩潜向量 + 解耦 RoPE；头数越多 MLA 越香。
- MoE：计算看激活、显存看总参数、通信看专家并行；它不改 KV Cache。
- 长上下文：注意力模式、位置外推、KV 管理、长文数据与评测，一个都不能少。
- 部署先算账：权重 + KV + 激活 ≤ 卡显存；先算再调 `max_model_len`、`max_num_seqs` 与量化。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 4K 上下文、batch 8 时推理 OOM，但权重明明放得下 | 只估了模型权重，漏算 KV Cache 与激活；MHA 的 KV 随 batch/上下文线性增长 | 用 `M_KV` 公式先算账；改用 GQA/MLA、KV 量化、PagedAttention，或降低 batch/上下文 |
| 改了 GQA 后 loss 震荡、效果明显变差 | 从头训练 GQA 或 K/V 共享过激（如直接 MQA），未做上训练 | 从 MHA 检查点均值池化 K/V 头上训练约 5% 步数；先试 GQA-8，再逐步减组 |
| MLA 推理速度不升反降 | 没有做矩阵吸收，每步都显式还原 K/V；或 kernel 未适配潜空间维度 | 在推理引擎中实现 `W^UK` 吸收到 query、`W^UV` 吸收到输出投影；核对张量形状与框架版本 |
| MoE 训练后期只有少数专家在工作 | 负载均衡损失过小或未开启，路由器“赢家通吃” | 加 `L_aux`（`α ≈ 0.01`）与 z-loss；监控各专家分配数与最大/最小负载比 |
| 专家并行训练吞吐低、偶发卡死 | 各专家 token 数不均，all-to-all 通信成为瓶颈；容量不足导致丢弃 | 调容量因子与 Top-k、做负载均衡；使用 dropless 或专家选择路由；优化 all-to-all 重叠 |
| 长上下文标称 128K，实测中段信息找不到 | 只调大位置参数、缺少长文继续训练；或 RoPE 外推方式不匹配 | 采用 PI/NTK/YaRN 并做长文 continued pretraining；用 needle-in-haystack 与 RULER 分位置评测 |
| 滑动窗口模型回答不了远距离细节 | 单层窗口有限，远距信息只能逐层传播，检索精度不足 | 增大窗口、加入全局 token、关键层用全注意力，或改用稀疏/混合方案 |
| 按 `num_attention_heads` 算 KV，比实际大 4 倍 | 模型是 GQA/MQA，`config.json` 里有 `num_key_value_heads`，没读 | 读取 `num_key_value_heads`（缺失时才回退到 `num_attention_heads`），并核对 `head_dim` |
| MoE 部署只按激活参数下单，结果装不下 | 把“激活参数”当“显存参数”；专家权重必须全部常驻或 offload | 按总参数算权重显存，按激活参数算算力；用专家并行/量化/offload，并预留通信与激活 |
| 长文本请求把整机拖慢 | 少数超长请求占满 KV 与注意力预算，调度队列被阻塞 | 限制 `max_model_len` 或按长度分池；开 chunked prefill / prefix caching；监控长请求占比 |
| 调大 `max_model_len` 后吞吐骤降、OOM | KV 预算按最大长度预留，batch 被挤压 | 用 `gpu_memory_utilization` 留余量，按业务 P95 长度设窗口；KV 量化（fp8/int8）能省近一半 |

### 排错命令与定位步骤

**第 1 步：直接从 `config.json` 算 KV，别猜**

```python
import json

cfg = json.load(open("config.json", encoding="utf-8"))
L = cfg["num_hidden_layers"]
h = cfg["num_attention_heads"]
n_kv = cfg.get("num_key_value_heads", h)          # GQA/MQA 的关键字段
d_head = cfg.get("head_dim", cfg["hidden_size"] // h)
print(f"L={L} heads={h} n_kv={n_kv} d_head={d_head}")
print(f"GQA ratio = {h / n_kv:.1f}x, MLA? hidden_size={cfg['hidden_size']}")

for ctx in (4096, 8192, 32768):
    per_tok = 2 * L * n_kv * d_head * 2           # fp16
    print(f"ctx={ctx:6d}: KV/request={per_tok * ctx / 2**30:.2f} GiB")

# 单卡预算示例：80 GiB 卡，权重 15 GiB，留 4 GiB 给激活与碎片
budget = 80 - 15 - 4
one = 2 * L * n_kv * d_head * 2 * 8192 / 2**30
print(f"KV budget={budget} GiB -> 8K 并发约 {int(budget // one)} 路")
```

示例输出（以 Llama-3 8B 级配置为例）：

```text
L=32 heads=32 n_kv=8 d_head=128
GQA ratio = 4.0x, MLA? hidden_size=4096
ctx=  4096: KV/request=0.50 GiB
ctx=  8192: KV/request=1.00 GiB
ctx= 32768: KV/request=4.00 GiB
KV budget=61 GiB -> 8K 并发约 61 路
```

如果算出来 `n_kv` 等于 `h` 却听说模型是 GQA，检查是否读了旧版 `config.json` 或把 `num_key_value_heads` 放在了 `text_config` 等嵌套字段里（多模态模型常见）。若 `head_dim` 存在，要用它而不是 `hidden_size // h`（有些模型故意让二者不等）。

**第 2 步：看推理框架日志里的 KV 与并发上限**

```bash
vllm serve ./model \
  --max-model-len 8192 \
  --gpu-memory-utilization 0.90 \
  --max-num-seqs 32 \
  --enable-prefix-caching 2>&1 | tee vllm.log

# 另开终端：看服务是否起来、显存与日志关键行
curl -s http://127.0.0.1:8000/v1/models | head -c 300; echo
grep -Ei "kv cache|maximum concurrency|gpu blocks|graph capture" vllm.log | tail -n 12
nvidia-smi --query-gpu=memory.used,memory.total,utilization.gpu --format=csv
```

示例日志行（版本不同、措辞会略有差异）：

```text
GPU KV cache size: 450,000 tokens
Maximum concurrency for 8,192 tokens per request: 54.9x
```

把日志里的“KV cache token 数”与手算的“单请求 KV”相除，就得到框架估算的并发上限；若显著低于预期，检查是否 `max_model_len` 太大、是否有其他进程占卡、是否开了大量 CUDA graph 或 prefix cache 占用了显存。**先看日志里的 KV 容量，再改 `max_num_seqs`**，否则你只是在盲目压 batch。

**第 3 步：MoE 与长上下文的专项观察**

```bash
# MoE 训练：逐步打印各专家计数、丢弃率与路由概率（在训练循环里记录）
# 示例（把数组换成你实际 step 的统计）
python - <<'PY'
import numpy as np
counts = np.array([1800, 1400, 1200, 1000, 900, 800, 700, 392])
T, k = 4096, 2
f = counts / (T * k)
print("counts:", counts.tolist())
print("f:", np.round(f, 3).tolist(), "| max/min =", round(counts.max() / counts.min(), 2))
print("capacity(cf=1.25):", int(np.ceil(T * k / 8 * 1.25)), "| dropped:", int(np.maximum(counts - int(np.ceil(T*k/8*1.25)), 0).sum()))
PY

# 长上下文：看模型配置是否真的支持外推
python - <<'PY'
from transformers import AutoConfig
c = AutoConfig.from_pretrained("./model", local_files_only=True)
for k in ("max_position_embeddings", "rope_scaling", "rope_theta"):
    print(k, "=", getattr(c, k, None))
PY
```

若 MoE 的 `max/min` 长期失衡、`dropped` 持续偏高，优先查 aux loss 权重、容量因子与数据分布（某类 token 是否把路由拉偏）；若 `rope_scaling` 为 `None` 而 `max_position_embeddings` 很小，长文表现差就不是“模型不行”，而是没做扩展。

### 工程实践建议

- **选型先算三笔账**：权重（参数量 × 字节）、KV（公式 × 上下文 × 并发）、激活/碎片；三者之和小于卡容量再谈模型质量。MoE 权重按总参数算。
- **GQA 是默认，MLA 看头数与框架**：普通 7B–70B 部署优先 GQA-8；头数多、上下文长、框架支持 MLA 吸收时再考虑 MLA；不要为了省 KV 把 MHA 模型硬改 MQA。
- **上下文按业务 P95/P99 定**：不要为 1% 的 128K 请求让所有请求按 128K 预留 KV；按长度分池、限流或排队，配合 prefix caching 与 chunked prefill。
- **KV 量化与 PagedAttention 优先于盲目升卡**：fp8/int8 KV 通常能省近一半 KV 显存，PagedAttention 降低碎片；先量化再考虑换卡，注意精度评测。
- **MoE 部署看通信与均衡**：专家并行受 all-to-all 与负载不均影响；容量、路由与 batch 一起调；监控每个专家的 token 数、丢弃率与 GPU 利用率方差。
- **长上下文是产品问题**：标称窗口、有效窗口、成本窗口是三件事；用业务任务做长度/位置分桶评测，再决定窗口、切块与检索策略。
- **把配置解析做成巡检脚本**：每次上线新模型，自动打印 `L`、`heads`、`n_kv`、`d_head`、`max_position_embeddings`、`rope_scaling`，并按目标上下文算 KV 与并发；比拍脑袋调 batch 可靠。

## 实战小任务：80GB 单卡能开多少并发？

**目标（15–30 分钟）**：给一张 80 GiB 卡、一个 8B 级 GQA-8 模型与一个 47.5B 总参数/13.7B 激活的 MoE，分别算清权重、KV 与并发；用 MHA/GQA/MQA 对比说明“为什么部署默认选 GQA”，最后给出你的 `max_model_len` 与并发建议。

**步骤 1：算 8B 稠密模型**

```python
CARD_GIB = 80
PARAMS_B = 8.03
BYTES = 2                      # fp16
OVERHEAD_GIB = 4               # 激活、CUDA 上下文、碎片、通信桶的粗留量

weight_gib = PARAMS_B * 1e9 * BYTES / 2**30
kv_budget = CARD_GIB - weight_gib - OVERHEAD_GIB
print(f"weights={weight_gib:.2f} GiB, KV budget={kv_budget:.2f} GiB")

def kv_per_request_gib(ctx, layers=32, n_kv=8, d_head=128, bytes_per=2):
    return 2 * layers * n_kv * d_head * bytes_per * ctx / 2**30

for ctx in (4096, 8192, 32768, 131072):
    for n_kv, tag in ((32, "MHA"), (8, "GQA-8"), (1, "MQA")):
        one = kv_per_request_gib(ctx, n_kv=n_kv)
        print(f"ctx={ctx:6d} {tag:5s} KV/req={one:7.2f} GiB -> max_concurrency={int(kv_budget // one):3d}")
```

预期输出：

```text
weights=14.96 GiB, KV budget=61.04 GiB
ctx=  4096 MHA   KV/req=   2.00 GiB -> max_concurrency= 30
ctx=  4096 GQA-8 KV/req=   0.50 GiB -> max_concurrency=122
ctx=  4096 MQA   KV/req=   0.06 GiB -> max_concurrency=976
ctx=  8192 MHA   KV/req=   4.00 GiB -> max_concurrency= 15
ctx=  8192 GQA-8 KV/req=   1.00 GiB -> max_concurrency= 61
ctx=  8192 MQA   KV/req=   0.12 GiB -> max_concurrency=488
ctx= 32768 MHA   KV/req=  16.00 GiB -> max_concurrency=  3
ctx= 32768 GQA-8 KV/req=   4.00 GiB -> max_concurrency= 15
ctx= 32768 MQA   KV/req=   0.50 GiB -> max_concurrency=122
ctx=131072 MHA   KV/req=  64.00 GiB -> max_concurrency=  0
ctx=131072 GQA-8 KV/req=  16.00 GiB -> max_concurrency=  3
ctx=131072 MQA   KV/req=   2.00 GiB -> max_concurrency= 30
```

注意 MQA 那一行 `0.0625 GiB` 格式化成 `0.06`，并发是按未四舍五入的精确值除的，所以是 976 而不是 1017。这也提醒你：**别拿显示用的两位小数反推并发**，代码里用原始值算。

**步骤 2：算 MoE，看“激活参数”为什么不能当显存**

```python
for params_b, name in ((47.5, "MoE 总参数"), (13.7, "MoE 激活参数")):
    fp16 = params_b * 1e9 * 2 / 2**30
    int8 = params_b * 1e9 / 2**30
    print(f"{name}: fp16={fp16:.1f} GiB, int8={int8:.1f} GiB")

# 与 80 GiB 卡比较（留 4 GiB 给激活/KV/碎片）
print("fp16 总参数能否单卡:", 47.5 * 1e9 * 2 / 2**30 + 4 <= 80)
print("int8 总参数能否单卡:", 47.5 * 1e9 / 2**30 + 4 <= 80)
```

预期输出：

```text
MoE 总参数: fp16=88.5 GiB, int8=44.2 GiB
MoE 激活参数: fp16=25.5 GiB, int8=12.8 GiB
fp16 总参数能否单卡: False
int8 总参数能否单卡: True
```

结论：47.5B 总参数 fp16 权重约 88.5 GiB，单张 80 GiB 卡放不下；即使只激活 13.7B，也不能按 25.5 GiB 下单。int8 量化后约 44.2 GiB，理论可放进单卡，但还要加 KV、激活、通信与碎片，实际仍紧；更稳妥的是多卡专家并行或 int4/offload。**激活参数只决定每 token 的计算量，不决定权重显存。**

**步骤 3：写部署建议**

给出 3 行：① 8B 模型在 8K 上下文、GQA-8 下以约 61 路 KV 为理论上限，实际建议 `max_num_seqs` 从 24–32 起压测；② 若必须 32K，GQA-8 并发降到约 15，考虑 KV 量化或前缀缓存；③ 47.5B MoE fp16 单卡不可行，需 int8 或多卡，且要评估 all-to-all 通信。

**预期输出**：一张契约定的并发表、一段 MoE 显存对比、三条结论。

**验收标准**：公式与代码输出一致；能解释 `weight` 为何按 8.03B 而非“名义 8B”；能区分 GiB 与 GB；MoE 结论明确区分总参数与激活参数；建议里的 `max_num_seqs` 与 `max_model_len` 有数字依据，不是拍脑袋。

**可选扩展**：把 `bytes_per` 改成 1（fp8 KV）重算 KV 与并发；给 MLA 加 576 维缓存对比 GQA-8；把 `OVERHEAD_GIB` 改成 8 看并发如何下降；模拟 prefix caching 命中 50% 后 KV 预算的变化。

## 本章小结

- 三大架构各有所长：Encoder-only（BERT/MLM）擅长理解与表示；Encoder-Decoder（T5/BART/Whisper）适合边界清晰的输入-输出任务；Decoder-only（GPT/Llama/Qwen）以逐 token 预测统一训练与推理，成为生成式主流。
- KV Cache 显存为 `2·L·n_kv·d_head·s·b·bytes`。配置 A（32 层、32 头、fp16、4K）下 MHA 2 GiB、GQA-8 512 MiB、MQA 64 MiB；GQA 用分组共享 K/V 在质量与显存间取平衡，可用 MHA 检查点均值池化上训练。
- MLA 用低秩潜向量 `c^KV` 联合压缩 K/V，加一条共享的解耦 RoPE key，缓存只存 `d_c + d_h^R` 维；吸收 `W^UK`、`W^UV` 后无需还原 K/V。同配置下可把 KV 压缩 14–57 倍（头数越多越高），但注意力 FLOPs 与实现复杂度更高。
- MoE 用 Top-k 路由把 FFN 换成多个专家：计算按激活参数、显存按总参数；容量因子控制 token 丢弃，负载均衡损失防止路由塌缩；MoE 不改变 KV Cache，但与专家并行通信强相关。
- 长上下文靠滑动窗口、稀疏注意力、线性/SSM 降低复杂度，并用 PI、NTK-aware、YaRN 或调基频扩展 RoPE；还要配合长文数据与有效上下文评测，标称窗口不等于能用。
- 部署要落到数字：先读 `config.json` 算权重 + KV + 激活，再选 GQA/MLA、上下文与并发；KV 量化、PagedAttention、前缀缓存与 chunked prefill 是比换卡更便宜的优化。

下一章把视角从“单次前向”拉到“如何把模型训出来”：预训练目标与数据工程、Chinchilla 缩放律的最优分配、训练稳定性，以及 DP/TP/PP/SP 并行与 ZeRO、FlashAttention 的显存和 IO 账本。

## 动手练习与思考题

**练习 1**：某模型 `L = 48`、`n_heads = 32`、`d_head = 128`，使用 fp16、4K 上下文、batch=4。
1. 分别计算 MHA、GQA-8、GQA-4、MQA 的 KV Cache 总量。
2. 若把上下文扩到 16K、batch 不变，MHA 的 KV Cache 是多少？如果只有 80 GiB 显存且权重要占 60 GiB，还能放下吗？
3. GQA-8 的 K/V 头数从 32 降到 8，为什么注意力分数计算量几乎不变？

<details>
<summary>参考答案与解题思路</summary>

1. 每 token 每层缓存：MHA 为 `2×32×128×2 = 16,384 B`；GQA-8 为 `4,096 B`；GQA-4 为 `2,048 B`；MQA 为 `512 B`。总量为每层缓存 `× L × s × b`：
   - MHA：`16,384×48×4096×4 = 12,884,901,888 B ≈ 12 GiB`；
   - GQA-8：`4,096×48×4096×4 ≈ 3 GiB`；
   - GQA-4：约 `1.5 GiB`；MQA：约 `384 MiB`。
2. 16K 时 MHA 的 KV Cache 是 4K 的 4 倍，约 `48 GiB`；叠加权重 60 GiB 已达 108 GiB，超过 80 GiB，放不下。仅从 KV 看，4K 时 MHA 约 `12 GiB`，权重加 KV 约 72 GiB，勉强可放但余量很小；换 GQA-8 后 KV 仅约 `3 GiB`，余量充足。
3. GQA 只减少 K/V 的**头数**，查询头仍是 32 个；每个查询头仍要对其所属组的 K 做 `d_head = 128` 维点积，总计算量为 `n_heads × s × d_head`，与 MHA 相同。省下的是 K/V 的存储与读取带宽（以及 K/V 投影参数），不是点积次数。

</details>

**练习 2**：某模型 `L = 60`、`n_heads = 128`、`d_head = 128`、`d_c = 512`、`d_h^R = 64`，fp16、8K 上下文。
1. 计算 MHA 与 MLA 的 KV Cache 总量，并求压缩比。
2. 若把 `n_heads` 降到 32（其他超参不变），MLA 相对 MHA 的压缩比会变大还是变小？为什么？
3. 为什么 MLA 要把 RoPE 分支单独拆出来，而不能直接把 RoPE 作用在压缩后的 `c^KV` 上？

<details>
<summary>参考答案与解题思路</summary>

1. MHA：`2×128×128×2 = 65,536 B` 每 token 每层；`65,536×60×8192 = 32.21 GB ≈ 30 GiB`。MLA：`(512+64)×2 = 1,152 B` 每层；`1,152×60×8192 ≈ 566 MB ≈ 540 MiB`。压缩比约 `30/0.527 ≈ 56.9`（与上下文长度无关）。
2. 压缩比会变小。MLA 缓存的维度 `d_c+d_h^R` 与头数无关，而 MHA 缓存 `2·n_heads·d_head` 随头数线性增长。头数从 128 降到 32 时，MHA 缓存降到原来的 `1/4`，MLA 不变，压缩比从约 56.9 降到约 14.2。这说明 MLA 的收益随头数增加而放大。
3. RoPE 是位置相关的旋转，若直接作用在 `c^KV` 上，位置信息会与压缩表示耦合，缓存后无法复用于不同位置，也无法通过矩阵吸收把投影折叠进 query；且每个头需要不同的旋转结果，会破坏共享低秩潜向量的压缩收益。解耦 RoPE 用低维共享分支 `k^R` 专门承载位置，让 `c^KV` 只负责内容。

</details>

**练习 3**：某 MoE 模型 `T = 4096` 个 token、`E = 8` 个专家、Top-2、容量因子 `c_f = 1.25`。
1. 计算每个专家的容量；若 8 个专家实际分配数为 `[1800,1400,1200,1000,900,800,700,392]`，有多少分配会被丢弃？若 `c_f = 2.0` 呢？
2. 该批平均路由概率为 `P = [0.24,0.17,0.15,0.12,0.11,0.09,0.07,0.05]`，求 `f` 与 `L_aux`（`α = 0.01`），并与均匀时比较。
3. 若模型总参数 47B、每 token 激活 13B，训练时把专家并行到 8 张卡，显存和通信各有什么挑战？

<details>
<summary>参考答案与解题思路</summary>

1. 容量 `= ceil(4096×2/8×1.25) = ceil(1280) = 1280`。超过容量的有专家 0（`1800−1280 = 520`）与专家 1（`1400−1280 = 120`），共丢弃 640 个分配；若 `c_f = 2.0`，容量为 2048，无专家溢出，丢弃 0 个。可见容量因子直接影响有效训练 token 数。
2. 总分配数 `Tk = 8192`，`f_i = n_i/8192`，得 `f ≈ [0.220, 0.171, 0.146, 0.122, 0.110, 0.098, 0.085, 0.048]`。于是 `L_aux = 8 × Σ f_i P_i ≈ 8 × 0.1477 ≈ 1.181`；均匀时 `f_i = P_i = 0.125`，损失为 1.0；这里 1.18 高于基准，说明专家 0、1 同时占了较高的分配占比与路由概率。`α = 0.01` 时损失项约 `0.0118`。
3. 显存上，全部专家都要驻留（47B fp16 约 94 GB），单卡放不下，需要专家并行把专家分片到 8 卡，并配合 ZeRO 切分优化器状态与梯度，同时预留激活与 KV Cache；通信上，每个 token 要发往其他卡上的专家，前向、反向都需 all-to-all，负载不均会让最慢的卡拖住整体，容量不足还会丢 token。

</details>

**练习 4**：某团队要把 4K 上下文的 7B 模型扩到 64K，同时把推理显存压到单卡 80 GiB 以内（权重约 14 GiB）。请从 KV Cache、位置编码、训练数据三方面给出方案，并用数字说明为什么不能只改 RoPE。

<details>
<summary>参考答案与解题思路</summary>

- **KV Cache**：若维持 MHA（32 层、32 头、`d_head = 128`），64K、batch=1 的 KV 为 `16,384×32×65,536 = 32 GiB`，叠加 14 GiB 权重共 46 GiB，尚可；batch=2 时 KV 达 64 GiB（合计 78 GiB，几乎无余量），batch=4 达 128 GiB，不可行。应改用 GQA-8（64K 时约 8 GiB）或 MLA（约 2.25 GiB），并配合 KV 量化与 PagedAttention 管理碎片，按显存预算控制 batch。
- **位置编码**：直接把 RoPE 外推到 64K（`s = 16`）会进入未见角度区间，质量下降。应使用 PI、NTK-aware 或 YaRN（或像 Llama-3 那样调大基频），并做长文 continued pretraining；只改位置参数不训练，模型“能算”但“不会用”。
- **训练数据**：扩展窗口需要长度分布匹配的长文语料（书籍、代码仓库、长文档），并做长度课程学习（如 4K→16K→64K 逐步扩）；同时用 needle-in-haystack、RULER 等分位置、分难度评测有效上下文。
- **结论**：只改 RoPE 只解决“位置索引能表示到 64K”，KV Cache 显存、长文数据与有效上下文评测一个都不能少。

</details>
