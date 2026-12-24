---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 2
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 02 · 自注意力、缩放点积与 RoPE 位置编码
summary: 学完能写对因果注意力与旋转位置编码，看懂缩放点积在防什么，并用代码验证掩码不泄露未来；附显存估算、训练排错清单与面试速答，长文与部署都用得上。
---

## 本章目标与前置知识

第 1 章把文本变成了 token 序列，但序列本身还没有任何“顺序感”。循环神经网络（RNN）曾试图用一个随时间滚动的隐藏状态来建模顺序，却把整条序列压进了一条串行流水线；Transformer 的做法则激进得多：**让每个位置直接看见所有位置**，用一次矩阵乘法替代 `T` 步递归。本章从 RNN 的瓶颈讲到自注意力，解释缩放点积里的 `1/√d_k` 到底在防什么，再把位置编码、RMSNorm、SwiGLU 与残差拼成完整的 Transformer Block，并逐项算清参数账本。

读完本章你应当能够：

- 读懂“输入 `X` → Q/K/V → 分数矩阵 → 掩码 → softmax → 加权求和”这几步在代码里对应哪些矩阵运算，并说清张量形状与参数量。
- 解释 `QKᵀ` 为什么必须除以 `√d_k`：点积方差随 `d_k` 增长、softmax 饱和、梯度消失与 fp16 溢出各是什么机制。
- 写出多头因果注意力，验证未来位置权重严格为 0、不会信息泄漏，并知道训练可并行、推理要靠 KV Cache。
- 解释 RoPE 如何用旋转把相对位置写进 Q/K 点积，区分正弦编码、学习式绝对编码、RoPE、ALiBi，并知道位置插值、NTK-aware、YaRN 分别改了什么。
- 算清 7B 级模型的注意力/FFN/嵌入参数与前向 FLOPs，知道 `SDPA`、FlashAttention 与 KV Cache 各管哪一段显存。
- 面试能答：为什么缩放、为什么多头、因果掩码、RoPE 相对性、Pre-Norm/SwiGLU，以及 NaN 与长文退化的排查路径。

**前置知识**：第 1 章的 token 与嵌入、矩阵乘法与转置、softmax、随机变量方差；复数部分只需知道 `e^{iθ} = cosθ + i sinθ` 表示平面旋转。推导看不懂不影响你写对代码，先记住结论和量级。

## 程序员视角：这章用在哪

你调 API 或自部署模型时，“上下文窗口”“长文为什么这么贵”“首 token 延迟与生成速度”背后的计算，几乎都来自本章。注意力的分数矩阵大小是 `T × T`：序列从 4k 翻到 16k，分数元素数涨 16 倍，显存与预填充时间一起涨；卡在长上下文的中段信息找不到、128k 标称却用不满，则往往和位置编码、RoPE 外推以及长文训练数据有关。理解了这一层，你才能判断一个需求是该换更大窗口的模型、做 RAG 分块，还是加缓存与并发。

真正动手时，这章的知识会以三种形式出现：一是调 Hugging Face 时选择 `attn_implementation`（`eager`、`sdpa`、`flash_attention_2`），开错或强制 `output_attentions=True` 会把 `T×T` 矩阵物化出来，长序列直接 OOM；二是推理框架里的上下文与 KV 配置，比如 vLLM 的 `--max-model-len`、`--gpu-memory-utilization`，llama.cpp 的上下文长度参数，背后都是 KV Cache 账本；三是模型配置中的 `rope_scaling`、`max_position_embeddings`、`num_key_value_heads`，长文扩展做没做、RoPE 基频有没有调、GQA 省了多少，都在这几个字段里。

面试官尤其爱从这章切入：`1/√d_k` 是不是为了“让数值变小”、为什么不是除以 `√T`、RoPE 为什么只作用于 Q/K、ALiBi 和 RoPE 各适合什么场景、Pre-Norm 和 Post-Norm 的区别。建议先掌握矩阵形状、因果掩码、参数量与 RoPE 的结论，再回头翻折叠块里的方差推导和复数旋转。推不出来的细节可以跳过，但“代码里哪一步对应哪个公式、错了会表现成什么现象”要能立刻答出来。

- **调 API / RAG**：按 `T²` 估长上下文成本；上下文窗口与首 token 延迟不是线性关系；长文档先分块再考虑扩窗。
- **私有化推理**：核对 `max_position_embeddings`、`rope_scaling`、`num_key_value_heads`；用 SDPA/FlashAttention，关闭生产环境的 `output_attentions`。
- **微调与排查**：NaN、loss 不降、输出重复或“看到未来”，先查掩码方向、缩放、位置索引与精度；`sdpa` 与手写实现的数值差异要会定位。
- **选型与估算**：按 `4d²L` 估注意力参数、`3dd_ffL` 估 FFN、`2Vd` 估嵌入；按 `T²` 与 KV 公式估显存。
- **面试与取舍**：方差推导、softmax 雅可比、复数旋转证明可以先跳过；结论、量级、排错路径和 RoPE/ALiBi 对比必须能讲。

## 从 RNN 的顺序瓶颈到自注意力

RNN 在每个时间步读入一个 token，把上一刻的隐藏状态揉进当前状态。它的计算图是一条链：要得到最后一步的隐藏状态，必须依次算完前面所有步。这带来三个结构性缺陷。第一是**顺序瓶颈**：每个时间步都依赖上一步，GPU 上成千上万个核心只能干等，无法沿时间维并行。第二是**路径过长**：序列开头的信息要传到末尾，必须经过 `T` 次非线性变换；反向传播时梯度要连乘 `T` 个雅可比矩阵，容易指数衰减或爆炸，这就是经典的梯度消失/爆炸。第三是**固定容量瓶颈**：不管序列多长，信息都必须压缩进固定维度的隐藏状态，前面的细节被反复覆盖。LSTM、GRU 用门控机制把梯度路径“拉直”了一些，但串行本质没有改变。

自注意力换了一个思路。对每个位置 `t`，先生成三个向量：**query** 表示“我在找什么”，**key** 表示“我有什么标签”，**value** 表示“我实际携带的内容”。位置 `t` 的输出，是所有位置 value 的加权和，权重由它的 query 与各位置 key 的匹配程度决定。这样任意两个位置之间都有一条长度为 1 的信息通路，整层可以完全并行计算；代价是计算量随序列长度平方增长，且每个位置都要和所有位置比较。

把输入矩阵记为 `X`（形状 `T × d`：`T` 个 token、每个 `d` 维），三个投影矩阵 `W_Q`、`W_K`、`W_V` 的形状都是 `d × d_k`，得到 `Q`、`K`、`V`（形状都是 `T × d_k`）。注意：**自注意力本身对位置是置换等变的**——把输入序列打乱，输出只会跟着打乱，模型无法区分“猫追狗”和“狗追猫”。这个性质不是缺陷，而是提醒我们位置信息必须由外部注入，这正是本章后半部分要解决的问题。

<details>
<summary>数学推导（可选看）：RNN 的链式梯度、路径长度与自注意力的并行性</summary>

**（1）RNN 的递推与梯度路径**

$$
h_t=\tanh\left(W_h h_{t-1}+W_x x_t\right),\qquad y_t=W_o h_t
$$

损失对早期隐状态的梯度要沿时间连乘：

$$
\frac{\partial \mathcal{L}}{\partial h_1}=\frac{\partial \mathcal{L}}{\partial h_T}\prod_{t=2}^{T}\frac{\partial h_t}{\partial h_{t-1}},\qquad
\frac{\partial h_t}{\partial h_{t-1}}=\operatorname{diag}\left(1-\tanh^2(\cdot)\right)W_h
$$

连乘 `T` 个矩阵，其谱范数若长期小于 1 则指数衰减（梯度消失），大于 1 则指数增长（梯度爆炸）。这就是“长程依赖难学”的数学来源，不是调参能根治的。

**（2）自注意力的路径长度与复杂度**

在注意力图中，任意两个位置之间都有直接边，信息从位置 `i` 到位置 `j` 的路径长度为 1；前向计算只涉及矩阵乘与 softmax，没有沿 `T` 的串行依赖。单层自注意力的主要计算为 `QKᵀ` 与 `WV` 两次 `T × T × d_k` 量级的矩阵乘，复杂度 `O(T²d_k)`；Q/K/V/输出投影为 `O(Td²)`。当 `T ≫ d` 时，`T²` 项主导，这就是长上下文昂贵的根源。

**（3）置换等变**

设 `P` 是置换矩阵，`X' = PX`，则 `Q' = PQ`、`K' = PK`、`V' = PV`，而

$$
\operatorname{softmax}\left(\frac{PQK^\top P^\top}{\sqrt{d_k}}\right)PV
=P\operatorname{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}\right)V
$$

因为 softmax 按行作用、置换只重排行，最后输出也被同一置换重排。结论：不加位置信息时，模型对词序完全不敏感；位置编码是必需项，不是可选项。

</details>

## 缩放点积注意力：公式、方差与多头

### 公式与一个小算例

最常用的注意力形式是 **scaled dot-product attention**：

$$
\mathrm{Attention}(Q,K,V)=\mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}\right)V
$$

形状上：`QKᵀ` 是 `T × T` 的两两相似度分数，除以 `√d_k` 后按**行**做 softmax（每一行是一个 query 对所有 key 的分配概率），再乘 `V` 得到 `T × d_k` 的输出。若 query 有 `T` 个、key 有 `S` 个，则分数矩阵是 `T × S`；自回归解码时新 token 只有 1 个 query，而 key/value 是 `S` 个历史 token。

**手算两 token、`d_k = 2` 的例子**：取 `Q = K = V = I₂`，用代码把分数矩阵、softmax 权重和输出一次算出来：

```python
import numpy as np

Q = K = V = np.eye(2)                 # 两 token、d_k=2 的恒等例子
scores = Q @ K.T / np.sqrt(2)         # 缩放后的分数矩阵
w = np.exp(scores - scores.max(axis=1, keepdims=True))  # 逐行减最大值，数值稳定
w /= w.sum(axis=1, keepdims=True)     # 逐行归一化
print("scores =\n", np.round(scores, 3))
print("W =\n", np.round(w, 4))
print("WV =\n", np.round(w @ V, 4))
```

预期输出：

```text
scores =
 [[0.707 0.   ]
 [0.    0.707]]
W =
 [[0.6698 0.3302]
 [0.3302 0.6698]]
WV =
 [[0.6698 0.3302]
 [0.3302 0.6698]]
```

含义是：位置 1 的 query 与自己的 key 对齐得更好，所以它把约 67% 的注意力留给自己、33% 分给位置 2；输出是 value 的加权平均。真实的 `Q`、`K`、`V` 是学出来的，每个头可以学会关注不同的模式。

<details>
<summary>数学推导（可选看）：从矩阵形式到逐元素 softmax</summary>

**（1）形状与逐元素写法**

`Q`、`K`、`V` 均为 `T × d_k`。分数矩阵第 `i` 行第 `j` 列是

$$
S_{ij}=\frac{q_i^\top k_j}{\sqrt{d_k}}=\frac{1}{\sqrt{d_k}}\sum_{r=1}^{d_k}q_{i,r}k_{j,r}
$$

**（2）逐行归一化**

$$
W_{ij}=\frac{\exp(S_{ij})}{\sum_{j'=1}^{T}\exp(S_{ij'})},\qquad
O_i=\sum_{j=1}^{T}W_{ij}v_j
$$

`O` 的形状为 `T × d_k`；在多头场景，每个头独立做这套计算，再用输出投影混合。上例中 `S` 的行只有两个元素，`exp(0.707)/(exp(0.707)+exp(0)) ≈ 0.6698`，`exp(0)/(exp(0.707)+exp(0)) ≈ 0.3302`，所以得到上面的权重矩阵。

**（3）与“查字典”的类比**

可以把 `Q` 想成查询向量、`K` 想成键、`V` 想成值：先用 query 与所有 key 做点积得到相关性，再按相关性对 value 做加权平均。与数据库的软匹配不同，这里的权重是连续概率，且 `Q/K/V` 都由同一输入经可学习投影得到。

</details>

### 为什么除以 `√d_k`：方差推导

设 `q`、`k` 的每个分量独立同分布，均值为 0、方差为 1。点积是 `d_k` 个乘积之和：每个乘积的方差为 1，`d_k` 项相加后点积的方差就是 `d_k`，标准差是 `√d_k`。若不缩放，`d_k = 64` 时分数标准差约 8，`d_k = 128` 时约 11.3，`d_k = 256` 时约 16；除以 `√d_k` 后方差被归一化为 1，无论维度多大，logits 都落在 softmax 的“有感区”。

为什么方差失控会出问题？softmax 的雅可比矩阵元素是 `p_i(δ_ij − p_j)`。当某个 logit 比其余大出十几个单位时，`p` 接近 one-hot，`p_i(1−p_i) ≈ 0`，**梯度几乎消失**；同时未缩放的分数在 fp16/bf16 下也更容易溢出。以 `T = 1024` 个 key 为例，若不缩放，`d_k = 64` 的分数最大值约为 `3.2 × 8 ≈ 25`，softmax 几乎必然坍缩成 one-hot；缩放后最大值约 3.2，分布仍然平滑。下面这段 NumPy 代码直接验证方差与饱和程度：

```python
import numpy as np

# 1) 验证点积方差：不缩放与除以 sqrt(d_k) 后的标准差
rng = np.random.default_rng(0)
d_k, n = 64, 2000
Q = rng.standard_normal((n, d_k))
K = rng.standard_normal((n, d_k))
scores = Q @ K.T
scaled = scores / np.sqrt(d_k)
print("raw std =", round(float(scores.std()), 2), "| scaled std =", round(float(scaled.std()), 2))

# 2) 看 softmax 是否饱和：T=1024 个 key 下最大概率与熵
T = 1024
q = rng.standard_normal((1, d_k))
K2 = rng.standard_normal((T, d_k))
for name, logits in [("no scale", (q @ K2.T).ravel()),
                     ("1/sqrt(d_k)", (q @ K2.T).ravel() / np.sqrt(d_k))]:
    p = np.exp(logits - logits.max())
    p /= p.sum()
    print(f"{name:11s} max prob = {p.max():.3f}, entropy = {-(p * np.log(p)).sum():.2f}")
```

预期输出：

```text
raw std = 8.02 | scaled std = 1.0
no scale    max prob = 0.982, entropy = 0.10
1/sqrt(d_k) max prob = 0.026, entropy = 6.36
```

一个容易记错的点：缩放因子取决于**每个分数的方差随 `d_k` 线性增长**，而不是随序列长度 `T` 增长。`T` 只影响“取最大值”的样本数，不改变单个分数的尺度；除以 `√T` 或 `d_k` 都没有理论依据。若 `q`、`k` 的分量方差不等于 1（例如初始化缩放到 0.5），严格来说应除以 `√(Var(qᵀk))`，工程上通常仍用 `√d_k`，配合 QK-norm 或调整初始化来稳定。

<details>
<summary>数学推导（可选看）：点积方差、softmax 饱和与梯度消失</summary>

**（1）点积的方差**

设 `q_r`、`k_r` 独立同分布，`E[q_r] = E[k_r] = 0`，`Var(q_r) = Var(k_r) = 1`。因为二者独立且均值为 0：

$$
\mathbb{E}[q_r k_r]=\mathbb{E}[q_r]\mathbb{E}[k_r]=0,\qquad
\operatorname{Var}(q_r k_r)=\mathbb{E}[q_r^2k_r^2]-0=1
$$

各项相互独立，方差可加：

$$
\operatorname{Var}(q^\top k)=\sum_{r=1}^{d_k}\operatorname{Var}(q_r k_r)=d_k,\qquad
\operatorname{std}(q^\top k)=\sqrt{d_k}
$$

一般地，若分量的方差为 `σ²`，则 `Var(q_r k_r) = σ⁴`，从而 `Var(qᵀk) = d_k σ⁴`，标准差为 `σ²√d_k`。常见初始化取 `σ = 1/√d`，此时 `σ² = 1/d`，`std(qᵀk) = √(d_k)/d`。

**（2）softmax 的雅可比与饱和**

对一行 logits `z`，softmax 输出 `p_i`，其雅可比为

$$
\frac{\partial p_i}{\partial z_j}=p_i(\delta_{ij}-p_j)
$$

这是一个对角占优的矩阵，对角线元素为 `p_i(1−p_i)`。`p_i` 接近 0 或 1 时，`p_i(1−p_i)` 接近 0：若某个 logit 远大于其余，`p` 近似 one-hot，所有梯度分量都趋近 0，反向传播几乎收不到信号。

**（3）数值例子**

不缩放时，`d_k = 64`，每个分数近似 `N(0, 64)`，标准差 8；`T = 1024` 个 key 中最大值的期望约为 `8 × √(2 ln 1024) ≈ 8 × 3.72 ≈ 29.8`，实际观测常接近 25。缩放后标准差为 1，最大值约 3.7。前者的 softmax 几乎是 one-hot，`p_max` 接近 1、熵接近 0；后者分布仍有几千个有效候选，熵明显更高。

**（4）为什么是 `d_k` 而不是 `T`**

方差是单个分数 `q_iᵀk_j` 的方差，它只和向量维度 `d_k` 有关，与 key 的数量 `T` 无关。`T` 增大只会让“取最大值”的样本更多、最大值略增，并不会让每个分数的尺度系统性增长；`√T` 不是方差归一化因子。若模型实际激活方差不等于 1，应以 `σ²√d_k` 为缩放尺度；QK-norm 是在点积前把 `q`、`k` 归一化，等价于让 `σ` 稳定，属于结构性的稳定手段。

</details>

### 多头注意力

单头只能学一种相似度模式。**多头注意力（Multi-Head Attention，MHA）**把 `d` 维拆成 `h` 个 `d_k = d/h` 的子空间，每个头独立做一次注意力，再拼接后线性混合。每个头有自己的 `W_Q`、`W_K`、`W_V`，最后用 `W_O` 把 `h` 个 `d_k` 维输出拼回 `d` 维。总参数量（无偏置）为 `4d²`：Q、K、V 各 `d × d`，输出投影 `W_O` 也是 `d × d`。工程上常见不同的头分工：有的头盯相邻 token，有的头做句法依存，有的头专门复制前文实体。

计算量上，注意力分数与加权求和约为 `4TSd` FLOPs，Q/K/V 与输出投影约为 `6Td²`；当 `T ≫ d` 时，`T²` 的注意力项占主导，这也是长上下文昂贵的原因。第 3 章会把 K/V 头数进一步压缩，得到 MQA 与 GQA。

<details>
<summary>数学推导（可选看）：多头拆分、参数量与注意力量级</summary>

**（1）多头公式**

$$
\mathrm{head}_i=\mathrm{Attention}\left(XW_Q^i,XW_K^i,XW_V^i\right),\qquad
\mathrm{MHA}(X)=\mathrm{Concat}\left(\mathrm{head}_1,\dots,\mathrm{head}_h\right)W_O
$$

其中 `W_Q^i, W_K^i, W_V^i ∈ R^(d × d_k)`，`d_k = d/h`；`W_O ∈ R^(d × d)`。拼接后的维度是 `h·d_k = d`，所以输出投影可以把它混回 `d` 维。

**（2）参数量**

Q/K/V 投影各 `d × d`，合计 `3d²`；`W_O` 为 `d × d`，合计 `4d²`。若带偏置，再加 `4d`。以 `d = 4096` 为例，单层注意力参数 `4 × 4096² ≈ 67.1M`；32 层约 `2.147B`。

**（3）FLOPs**

`QKᵀ` 对每个头是 `T × d_k` 乘 `d_k × T`，FLOPs 约 `2T²d_k`；`h` 个头合计 `2T²d`。`WV` 同样约 `2T²d`，注意力部分合计约 `4T²d`。Q/K/V 三次投影各约 `2Td²`，合计 `6Td²`；输出投影再加 `2Td²`，合计约 `8Td²`。有些粗算把 QKV 合并或省略输出项，只记 `6Td²` 量级，面试时说明口径即可。注意 `T` 与 `d` 谁主导取决于上下文：`T = 4k, d = 4k` 时两者同量级；`T = 128k` 时二次项远大于投影项。

</details>

## 因果掩码：训练并行与推理串行

自回归语言模型在预测第 `t` 个 token 时只能看 `x_1, ..., x_{t-1}`，不能偷看未来。训练时我们虽然一次性把整段序列送入模型，却必须防止位置 `i` 的表示读到 `j > i` 的信息。做法是在 softmax 之前给分数矩阵加上掩码：上三角（`j > i`）位置填 `-∞`，因为 `e^{-∞} = 0`，未来位置的权重严格为 0。于是第 0 行只有对角线一个可用元素，softmax 后恒为 1；第 1 行只看位置 0 与 1；依此类推。实现时用上三角布尔矩阵把未来位置填成 `-inf`，再调用 softmax 即可；注意要在 softmax **之前**掩码，让行内最大值归一化自然处理数值稳定性。只要对角线上元素始终可见，就不会出现整行都是 `-inf` 导致 `NaN` 的情况。

因果掩码带来了一个漂亮的训练/推理不对称：**训练时一次前向即可并行算出全部 `T` 个位置的预测**，对每个位置 `t` 计算“用前 `t` 个 token 预测第 `t+1` 个”的损失，梯度同时回传；**推理时只能一个 token 一个 token 地生成**，但可以把历史的 K、V 缓存下来（**KV Cache**），每步只算新 token 的 Q 并与缓存的 K、V 相乘，避免重复计算前文。第 3 章将围绕 KV Cache 展开显存账本。

一个常见的疑惑是“训练时位置 `i` 明明能看到 `j > i` 的原始输入，真的没泄露吗？”——输入 `x_j` 本身当然已知，但位置 `i` 的输出只依赖 `x_{≤i}`，因为掩码把 `j > i` 的注意力权重清零；位置 `i` 的损失也只用 `x_{i+1}` 作为监督，而 `x_{i+1}` 是允许作为预测目标的。整个训练过程等价于对每个位置做一次独立的 next-token prediction，这正是 teacher forcing 的并行化实现。

<details>
<summary>数学推导（可选看）：因果掩码矩阵、逐行 softmax 与 teacher forcing</summary>

**（1）掩码定义**

$$
M_{ij}=\begin{cases}0,&j\le i\\-\infty,&j>i\end{cases},\qquad
\mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}+M\right)
$$

在实现里，`-∞` 通常写成 `-1e9`（fp32）或 `torch.finfo(dtype).min`，避免 `-inf - (-inf)` 产生 `NaN`。也可用 `masked_fill(mask, float("-inf"))`；PyTorch 的 `softmax` 会先减去行最大值，因此 `-inf` 不会导致 `exp` 溢出。

**（2）逐行结构**

第 `i` 行最多有 `i+1` 个有效元素。第 0 行只有 `S_00`，softmax 后权重为 1；第 1 行在 `(S_10, S_11)` 上归一化；一般地：

$$
W_{ij}=\frac{\exp(S_{ij})}{\sum_{j'=1}^{i+1}\exp(S_{ij'})},\qquad j\le i;\qquad W_{ij}=0,\quad j>i
$$

**（3）与 teacher forcing 的等价性**

训练样本是完整序列 `x_1, ..., x_T`。位置 `t` 的模型输出只依赖 `x_{≤t}`，损失监督是 `x_{t+1}`。由于 `x_{t+1}` 在输入中位于位置 `t+1`，而该位置对位置 `t` 的注意力被掩码清零，所以损失不会通过注意力读到“答案本身”。对所有 `t` 求和后，等价于 `T` 个独立的 next-token 预测样本；这正是训练可并行的原因。推理时没有完整序列，只能逐 token 生成，并用 KV Cache 复用历史。

**（4）KV Cache 的由来**

第 `t` 步生成时，若不用缓存，需要重新对前 `t` 个 token 做投影得到全部 K/V；用了缓存后，只算新 token 的 `k_t`、`v_t` 并追加，历史 `K_{<t}`、`V_{<t}` 直接复用。于是每步注意力的 Q 只有 1 个，K/V 是 `t` 个；计算量从 `O(t²d)` 降到 `O(td)` 量级，但显存随 `t` 线性增长——这就是第 3 章要算的账。

</details>

## 位置编码：正弦、RoPE 与 ALiBi

### 正弦绝对编码

原始 Transformer 用一组固定频率的正弦与余弦函数生成位置向量，再与词嵌入相加。低维分量频率高、波长短，负责刻画相邻位置；高维分量频率低、波长长，负责区分相距很远的段落。任意固定偏移 `k` 都可以表示为位置向量上的一个线性变换（旋转），因此模型有可能从绝对编码中学会相对关系；它不需要学习参数，也能外推到比训练更长的位置，但外推效果并不理想。GPT-2、BERT 这类模型则直接学习一个 `T_max × d` 的位置嵌入表，简单有效，却完全无法处理超过训练长度的位置。

<details>
<summary>数学推导（可选看）：正弦位置编码的频率、线性变换与外推局限</summary>

**（1）定义**

$$
PE_{(pos,2i)}=\sin\left(\frac{pos}{10000^{2i/d}}\right),\qquad
PE_{(pos,2i+1)}=\cos\left(\frac{pos}{10000^{2i/d}}\right)
$$

其中 `pos` 是位置，`i = 0, …, d/2−1` 是维度对的序号。每个维度对是一个二维旋转，角频率为

$$
\omega_i=10000^{-2i/d}
$$

**（2）为什么能表达相对位置**

对固定的偏移 `k`，存在与 `pos` 无关的旋转矩阵 `R(k)`，使得 `PE(pos+k) = R(k) PE(pos)`（对每个二维对分别成立）。因此 `qᵀk` 可以写成只依赖相对偏移的形式。但这只是“可表达”，模型是否学会、外推是否稳定取决于训练分布。

**（3）外推局限**

训练时未见过的 `pos` 会落入训练分布之外：频率最高的维度在长距离上快速振荡，模型没有见过这些相位组合；位置索引本身也没有“超过训练长度后仍保持同一含义”的约束。学习式绝对编码更糟：位置 `pos` 超过表长直接没有行可查。工程上通常不依赖正弦编码做长文外推。

</details>

### RoPE：把位置写成复数旋转

**旋转位置编码（Rotary Position Embedding，RoPE）**不再“加”位置，而是把位置“乘”进 Q 和 K：把 `d` 维向量两两配对，每一对看作一个二维向量，按位置 `m` 旋转角度 `mθ_i`，其中 `θ_i = 10000^{-2i/d}`，`i = 0, 1, …, d/2−1`。对向量 `(x, y)` 的作用就是 `(x cos mθ_i − y sin mθ_i, x sin mθ_i + y cos mθ_i)`。用复数写更干净：把 `(x, y)` 记作 `z = x + iy`，旋转就是乘以 `e^{i m θ_i}`。

**相对位置性质**：设第 `i` 对维度的复数表示为 `q_i`、`k_i`。旋转后 query 在位置 `m`、key 在位置 `n`，则内积中只剩相对角 `(m−n)θ_i`：

$$
\left\langle R_m q,R_n k\right\rangle=\left\langle q,R_{n-m}k\right\rangle
$$

等价地，用实向量写就是 `qᵀ R_mᵀ R_n k = qᵀ R_{n−m} k`。这意味着注意力分数只关心两个 token 的**相对距离**，而绝对位置仍然通过旋转角 `mθ_i`、`nθ_i` 进入了计算。旋转是正交变换，不改变向量模长，也不引入额外的可学习参数；RoPE 只作用于 Q 与 K，不作用于 V，也不加在词嵌入上。

各维度对的角频率差异很大。以 `d = 128` 为例：

| 维度对 `i` | `θ_i` | 波长 `2π/θ_i` | 直观作用 |
| --- | --- | --- | --- |
| 0 | `1.000` | 约 6.3 token | 相邻位置快速变化 |
| 1 | `0.866` | 约 7.3 token | 局部模式 |
| 32 | `0.010` | 约 628 token | 中程结构 |
| 63 | `1.15×10^-4` | 约 54,410 token | 长程位置 |

也就是说，RoPE 用一组从“几 token”到“几万 token”的波长，同时编码局部语序与长程距离。下面的 NumPy 代码实现相邻维配对的 RoPE，并验证相对位置性质：

```python
import numpy as np

def rope(x, pos, base=10000.0):
    """x: (..., d)，d 为偶数；pos: 位置（标量或数组）；相邻两维配对旋转"""
    d = x.shape[-1]
    theta = base ** (-np.arange(0, d, 2) / d)       # 每个维度对的角频率
    ang = np.asarray(pos)[..., None] * theta
    c, s = np.cos(ang), np.sin(ang)
    x1, x2 = x[..., 0::2], x[..., 1::2]
    out = np.empty_like(x)
    out[..., 0::2] = x1 * c - x2 * s
    out[..., 1::2] = x1 * s + x2 * c
    return out

rng = np.random.default_rng(1)
q, k, m, n = rng.standard_normal(8), rng.standard_normal(8), 5, 2
lhs = float(rope(q, m) @ rope(k, n))
rhs = float(q @ rope(k, n - m))
print(f"<R_m q, R_n k> = {lhs:.6f}")
print(f"<q, R_(n-m) k> = {rhs:.6f}")
print("rotation keeps norm:", f"{np.linalg.norm(rope(q, m)):.6f} == {np.linalg.norm(q):.6f}")
```

预期输出：

```text
<R_m q, R_n k> = -1.126183
<q, R_(n-m) k> = -1.126183
rotation keeps norm: 2.060784 == 2.060784
```

注意，工业实现有两种配对约定：上面的实现按相邻两维配对（`x[..., 0::2]` 与 `x[..., 1::2]`），Hugging Face 的 Llama 实现则把前一半与后一半配对（`rotate_half`）；两种写法对相对位置性质完全等价，只是排列不同。**混用两种约定会导致效果异常**，迁移权重或自写 kernel 时要对齐。

```svg
<!-- caption: 图 2-1：RoPE 在二维平面上的旋转：query 旋转 mθ、key 旋转 nθ，点积只依赖相对角 (m−n)θ -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar2a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ar2r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="ar2t" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="ar2g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">RoPE 二维几何：query 转 mθ、key 转 nθ，点积只依赖相对角 (m−n)θ</text>

  <!-- Left circle: query at position m -->
  <text x="190" y="52" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">位置 m 的 query</text>
  <circle cx="190" cy="178" r="82" fill="none" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>
  <line x1="100" y1="178" x2="280" y2="178" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="190" y1="98" x2="190" y2="258" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- q at 20 deg -->
  <line x1="190" y1="178" x2="267" y2="150" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#ar2a)"/>
  <text x="274" y="146" font-size="11" font-weight="700" fill="var(--svg-accent)">q</text>
  <!-- R_m q at 80 deg -->
  <line x1="190" y1="178" x2="204" y2="97" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#ar2r)"/>
  <text x="180" y="88" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-rose)">R_m q</text>
  <!-- arc m*theta -->
  <path d="M 225.7 165.0 A 38 38 0 0 0 196.6 140.6" fill="none" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="232" y="132" font-size="11" font-weight="700" fill="var(--svg-rose)">mθ</text>

  <!-- Right circle: key at position n -->
  <text x="610" y="52" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">位置 n 的 key</text>
  <circle cx="610" cy="178" r="82" fill="none" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>
  <line x1="520" y1="178" x2="700" y2="178" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="610" y1="98" x2="610" y2="258" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- k at 20 deg -->
  <line x1="610" y1="178" x2="687" y2="150" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#ar2t)"/>
  <text x="694" y="146" font-size="11" font-weight="700" fill="var(--svg-teal)">k</text>
  <!-- R_n k at 50 deg -->
  <line x1="610" y1="178" x2="663" y2="115" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar2g)"/>
  <text x="672" y="104" font-size="11" font-weight="700" fill="var(--svg-green)">R_n k</text>
  <!-- arc n*theta -->
  <path d="M 645.7 165.0 A 38 38 0 0 0 634.4 148.9" fill="none" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="652" y="140" font-size="11" font-weight="700" fill="var(--svg-green)">nθ</text>

  <!-- Center annotation -->
  <text x="400" y="160" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">相对角差</text>
  <text x="400" y="182" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-accent)">(m − n)θ</text>
  <line x1="286" y1="140" x2="372" y2="140" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="428" y1="140" x2="514" y2="140" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="3 3"/>

  <!-- Bottom formula panel -->
  <rect x="18" y="276" width="764" height="72" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="298" font-size="10.5" fill="var(--svg-ink)">二维：⟨R_m q, R_n k⟩ = |q|·|k|·cos(Δφ + (m−n)θ)，Δφ 是 q、k 的原始夹角</text>
  <text x="34" y="318" font-size="10.5" fill="var(--svg-ink)">高维：⟨R_m q, R_n k⟩ = Re Σ q_i · conj(k_i) · e^(i(m−n)θ_i)，θ_i = 10000^(−2i/d)</text>
  <text x="34" y="338" font-size="10.5" fill="var(--svg-muted)">结论：分数只含相对距离 m−n；旋转保持向量模长；RoPE 只作用于 Q、K，不作用于 V。</text>
</svg>
```

还有一个关键工程问题：**长度外推**。RoPE 在训练长度内表现很好，但位置一旦超过训练窗口，旋转角进入未见过的区间，注意力分数会失真。常见补救包括位置插值（把位置 `m` 压成 `m/s`，其中 `s = L_new / L_train`）、NTK-aware 缩放（调大基频 `b`，例如把 10000 改成 500000，或按 `b' = b·s^{d/(d−2)}` 计算）以及 YaRN 等混合方案，第 3 章会统一讨论。

<details>
<summary>数学推导（可选看）：RoPE 的旋转矩阵、相对位置证明与长度外推方案</summary>

**（1）二维旋转与复数形式**

对第 `i` 对维度，旋转角为 `mθ_i`，旋转矩阵为

$$
R_{\theta_i}(m)=\begin{pmatrix}\cos m\theta_i&-\sin m\theta_i\\\sin m\theta_i&\cos m\theta_i\end{pmatrix},\qquad
\theta_i=10000^{-2i/d}
$$

把 `(x, y)` 记作复数 `z = x + iy`，旋转即 `z ↦ z·e^{i m θ_i}`。整个 `d` 维向量由 `d/2` 个二维对组成，RoPE 对每一对独立旋转。

**（2）相对位置性质的证明**

旋转矩阵正交，`R_mᵀ = R_{-m}`，且同频率的旋转可交换、可加：`R_mᵀ R_n = R_{n−m}`。于是

$$
(R_m q)^\top(R_n k)=q^\top R_m^\top R_n k=q^\top R_{n-m}k
$$

用复数写：设 `q_i, k_i` 为第 `i` 对的复数，则

$$
\left\langle R_m q,R_n k\right\rangle
=\mathrm{Re}\sum_{i=1}^{d/2} q_i\overline{k_i}\,e^{\,i(m-n)\theta_i}
$$

指数上只剩 `m−n`，所以点积只依赖相对距离。又因为 `R_m` 是正交矩阵，`‖R_m q‖ = ‖q‖`，旋转不改变模长。

**（3）两种配对方式**

相邻配对：`(x_0, x_1), (x_2, x_3), …`；前后配对（`rotate_half`）：`(x_0, x_{d/2}), (x_1, x_{d/2+1}), …`。二者只是维度重排的差异，只要 Q/K 用同一约定、且权重按对应排列加载，结果等价。Hugging Face 的 `LlamaRotaryEmbedding` 使用 `rotate_half`，自写 kernel 若用相邻配对，必须同时改 `q_proj/k_proj` 的权重排列或做 `permute`，否则相对位置性质看起来“对”，实际配错了维度。

**（4）长度外推：PI、NTK-aware 与 YaRN**

- **位置插值（PI）**：`m' = m/s`，`s = L_new/L_train`，把长位置压回训练范围。代价是相邻 token 的角度差变小，局部区分度下降，通常要做少量长文继续训练。
- **NTK-aware 缩放**：不压位置，而是调大基频 `b' = b·s^{d/(d−2)}`。高频维度（短波长）基本不变、保留局部区分；低频维度（长波长）被拉长、覆盖更远距离。
- **YaRN**：按波长把维度分三区——波长明显小于训练长度的保持外推，明显大于训练长度的做插值，中间区域线性过渡（NTK-by-parts）；并加入与 `s` 相关的注意力温度缩放，补偿长上下文下注意力分布变平。

</details>

### ALiBi 与其他相对方案

**ALiBi（Attention with Linear Biases）**连位置嵌入都省了：它直接在注意力 logits 上减去一个与距离成正比的惩罚，`softmax(q_iᵀk_j/√d_k − m_h(i−j))`，其中 `m_h` 是每个头各自的斜率，通常按几何级数 `2^{-8h/H}` 从大到小分配；越靠后的头惩罚越轻、看得越远，越靠前的头越关注近邻。ALiBi 的优点是训练时没见过的长度也能平滑外推（有实验显示在 1k 上训练、在更长序列上仍有合理表现），且不增加参数量。局限是它只注入“距离”而非“位置”，对需要精确绝对定位的任务不如 RoPE 灵活。BLOOM、MPT 等模型采用了 ALiBi，而 Llama、Qwen、PaLM、GPT-NeoX 等则选择了 RoPE。

| 方案 | 注入方式 | 可学习参数 | 相对/绝对 | 长度外推 | 代表模型 |
| --- | --- | --- | --- | --- | --- |
| 正弦绝对编码 | 加到词嵌入 | 无 | 绝对（可表相对） | 一般 | 原始 Transformer |
| 学习式绝对编码 | 加到词嵌入 | `T_max × d` | 绝对 | 不能外推 | GPT-2、BERT |
| RoPE | 旋转 Q、K | 无 | 相对 | 需插值/调基频 | Llama、Qwen、PaLM |
| ALiBi | 加到注意力 logits | 无 | 相对（线性偏置） | 较好 | BLOOM、MPT |

<details>
<summary>数学推导（可选看）：ALiBi 的线性距离偏置与斜率分配</summary>

**（1）公式**

$$
\mathrm{softmax}\left(\frac{q_i^\top k_j}{\sqrt{d_k}}-m_h(i-j)\right),\qquad j\le i
$$

其中 `-m_h(i−j)` 是加到 logits 上的偏置：距离越远，惩罚越大，权重越小。与 RoPE 不同，ALiBi 不改 Q/K 向量，因此不涉及旋转与配对，推理时也不需要保存旋转后的 K；它只依赖位置差。

**（2）斜率分配**

头数为 `H` 时，常用几何级数

$$
m_h=2^{-8h/H},\qquad h=1,\dots,H
$$

靠近 1 的大斜率头关注近邻，接近 0 的小斜率头可以看得更远；不同头获得不同的距离尺度。这个分配没有可学习参数，不随序列长度变化。

**（3）与 RoPE 的取舍**

ALiBi 的偏置随距离线性增长，长距离注意力被平滑压低，因此外推时不容易出现旋转角“错位”；代价是它无法表达“精确的第 k 个位置”这类信息，且线性惩罚在训练长度内可能不如 RoPE 的相对旋转表达细腻。RoPE 的角频率覆盖多尺度，对需要位置敏感的任务更灵活，但超出训练长度时要配合插值/调频与长文继续训练。

</details>

## Transformer Block：RMSNorm、残差与 SwiGLU

把一层“注意力 + 前馈网络”按 Pre-Norm 方式叠起来，就得到现代 Decoder-only 模型的基本积木：`x' = x + Attn(RMSNorm(x))`，`x'' = x' + FFN(RMSNorm(x'))`。

**RMSNorm** 是对 LayerNorm 的简化：只做均方根缩放与逐维增益，不减均值、不加偏置。少一次均值统计与减法，kernel 更简单、带宽更省，实践里效果与 LayerNorm 相当，Llama、T5 等广泛采用。**残差连接**让梯度可以沿恒等路径直接回传，极大缓解深层网络的优化困难；从表示学习的角度看，它也让每一层只需学习“在已有表示上做增量修正”。Pre-Norm 把归一化放在子层入口，使主干始终保持较大的方差，训练比 Post-Norm 稳定得多，代价是最后通常要补一个 final RMSNorm。

**FFN** 是逐位置的两层（或三层）非线性变换。原始 Transformer 用两层 MLP，中间维度通常是 `4d`，激活函数用 GELU 或 ReLU。Llama 等模型采用 **SwiGLU**：用一条门控支路逐元素调制另一条支路，再降维。它有三个矩阵，若设中间维度 `d_ff ≈ 8d/3`，参数量为 `3d·d_ff ≈ 8d²`，与“两层 `4d` MLP”的 `2d·4d = 8d²` 持平，但多出的门控带来更强的表达能力。FFN 占去模型的大多数参数，可以粗略理解为“以 key-value 记忆的形式存放事实知识”的模块。

```svg
<!-- caption: 图 2-2：Pre-Norm Transformer Block 的数据流：RMSNorm + 因果多头注意力 + 残差 + SwiGLU FFN，两次残差构成恒等主干 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">Pre-Norm Transformer Block：RMSNorm → 注意力 → 残差 → RMSNorm → SwiGLU → 残差</text>

  <!-- input and arrows -->
  <text x="20" y="128" font-size="12" font-weight="700" fill="var(--svg-ink)">x</text>
  <line x1="38" y1="124" x2="62" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>

  <!-- RMSNorm 1 -->
  <rect x="62" y="98" width="86" height="52" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="105" y="120" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">RMSNorm</text>
  <text x="105" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">缩放 γ</text>
  <line x1="148" y1="124" x2="166" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>

  <!-- Attention -->
  <rect x="166" y="98" width="124" height="52" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="228" y="120" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">因果多头注意力</text>
  <text x="228" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">QKᵀ/√d_k + 掩码 → softmax</text>
  <line x1="290" y1="124" x2="305" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>

  <!-- Add 1 -->
  <circle cx="321" cy="124" r="15" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="321" y="129" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">+</text>
  <line x1="336" y1="124" x2="354" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>

  <!-- RMSNorm 2 -->
  <rect x="354" y="98" width="86" height="52" rx="7" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="397" y="120" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">RMSNorm</text>
  <text x="397" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">缩放 γ</text>
  <line x1="440" y1="124" x2="458" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>

  <!-- SwiGLU -->
  <rect x="458" y="98" width="124" height="52" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="520" y="120" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">SwiGLU FFN</text>
  <text x="520" y="137" text-anchor="middle" font-size="10" fill="var(--svg-muted)">3 个矩阵 + SiLU 门控</text>
  <line x1="582" y1="124" x2="600" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>

  <!-- Add 2 -->
  <circle cx="616" cy="124" r="15" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="616" y="129" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">+</text>
  <line x1="631" y1="124" x2="676" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#ar1)"/>
  <text x="684" y="128" font-size="12" font-weight="700" fill="var(--svg-ink)">y</text>

  <!-- Residual 1 -->
  <circle cx="48" cy="124" r="3.2" fill="var(--svg-amber)"/>
  <path d="M 48 124 L 48 190 Q 48 205 63 205 L 305 205 Q 320 205 320 190 L 320 140" fill="none" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="120" y="224" font-size="10" fill="var(--svg-amber)">残差连接：恒等路径直达加法节点</text>

  <!-- Residual 2 -->
  <circle cx="346" cy="124" r="3.2" fill="var(--svg-amber)"/>
  <path d="M 346 124 L 346 216 Q 346 231 361 231 L 601 231 Q 616 231 616 216 L 616 140" fill="none" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="430" y="250" font-size="10" fill="var(--svg-amber)">残差连接：第二段同样保留恒等主干</text>

  <line x1="20" y1="262" x2="780" y2="262" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="24" y="282" font-size="10.5" fill="var(--svg-ink)">Pre-Norm：x′ = x + Attn(RMSNorm(x))，x″ = x′ + FFN(RMSNorm(x′))；最后一个 Block 后再接 final RMSNorm。</text>
  <text x="24" y="301" font-size="10.5" fill="var(--svg-ink)">RMSNorm：x / √(mean(x²)+ε) ⊙ γ（无均值中心化）；SwiGLU 比 GELU-FFN 多一个门控矩阵，hidden 约 8d/3。</text>
  <text x="24" y="320" font-size="10.5" fill="var(--svg-ink)">单层参数 ≈ 4d² + 3·d·d_ff + 2d；d=4096, d_ff=11008, L=32, V=32000, 不共享嵌入 → 6.74B。</text>
  <text x="24" y="339" font-size="10.5" fill="var(--svg-muted)">前向 FLOPs/token ≈ 2P（约 13.5 GFLOPs），训练 ≈ 6P/token；第 4 章会用这套账本估算算力与并行切分。</text>
</svg>
```

### 手算 7B 级模型参数量

取 Llama-2 7B 的真实配置：`d = 4096`、`L = 32` 层、`h = 32` 个头、`d_k = 128`、`d_ff = 11008`、`V = 32000`、输入输出嵌入不共享、线性层无偏置。逐项计算：

| 组件 | 公式 | 参数量 |
| --- | --- | --- |
| 单层注意力（MHA） | `4d²` | 67.11M |
| 单层 FFN（SwiGLU） | `3d·d_ff` | 135.27M |
| 单层两个 RMSNorm | `2d` | 8.2K |
| 单层合计 | `4d² + 3d·d_ff + 2d` | 202.38M |
| 32 层合计 | 单层 × 32 | 6.476B |
| 嵌入 + 输出头 | `2Vd` | 0.262B |
| **总计** | | **6.738B** |

这与 Llama-2 7B 公开的约 6.74B 参数吻合。由此还能得到两个常用估算：前向每 token 约 `2P ≈ 13.5 GFLOPs`，训练每 token 约 `6P ≈ 40.4 GFLOPs`（前向 `2P` + 反向 `4P`，忽略注意力二次项与重计算）。第 4 章会看到，这两个数字是估算训练总算力、显存与并行切分的基础。顺便指出，若把这 32 个头的 K/V 合并成 8 组（GQA），注意力参数从 2.15B 降到 1.34B，总参数降到约 5.93B；若再换成 Llama-3 8B 的配置（`V = 128256`、`d_ff = 14336`），则正好得到约 8.03B——第 3 章将解释原因。

<details>
<summary>数学推导（可选看）：RMSNorm、Pre-Norm 残差与 SwiGLU 的参数/梯度</summary>

**（1）Pre-Norm 与 Post-Norm**

$$
x'=x+\mathrm{Attn}\left(\mathrm{RMSNorm}(x)\right),\qquad
x''=x'+\mathrm{FFN}\left(\mathrm{RMSNorm}(x')\right)
$$

Pre-Norm 的主干是恒等映射，反向时梯度可沿 `x` 直接回传，不经过归一化与子层；Post-Norm 写成 `x' = Norm(x + Attn(x))`，深层堆叠时梯度要反复穿过归一化，训练更依赖 warmup 与较小学习率。代价是 Pre-Norm 的表示范数会随深度增长，所以最后通常加一个 final RMSNorm。

**（2）RMSNorm**

$$
\mathrm{RMSNorm}(x)=\frac{x}{\sqrt{\frac{1}{d}\sum_{i=1}^{d}x_i^2+\epsilon}}\odot\gamma
$$

只除以均方根、不减均值；`γ` 是逐维可学习增益，`ε` 防止除零。参数量 `d`；因为不减均值，计算图比 LayerNorm 少一次均值与减法，带宽更省。

**（3）SwiGLU**

$$
\mathrm{SwiGLU}(x)=W_{\mathrm{down}}\left(\mathrm{SiLU}(W_{\mathrm{gate}}x)\odot W_{\mathrm{up}}x\right),\qquad
\mathrm{SiLU}(z)=z\cdot\sigma(z)
$$

三个矩阵：`W_gate`、`W_up` 为 `d × d_ff`，`W_down` 为 `d_ff × d`，合计 `3d·d_ff`。给定 `d_ff = 11008, d = 4096`，单层 `3 × 4096 × 11008 ≈ 135.27M`；`d_ff ≈ 8d/3` 时约为 `8d²`，与两层 `4d` MLP 的 `16d²`？注意两层 MLP 是 `d×4d` 与 `4d×d`，合计 `8d²`，所以二者同量级。实际模型常把 `d_ff` 取整到 256 的倍数。

**（4）参数与 FLOPs 汇总**

单层参数 `4d² + 3d·d_ff + 2d`；`L` 层再加嵌入与输出头 `2Vd`（或共享时 `Vd`）。前向每 token 的矩阵乘约为 `2P` FLOPs，训练反向约 `4P`，合计 `6P`；这忽略了注意力 `T²` 项与激活重计算，长序列时要另加。

</details>

## 完整小例子：从公式到可运行代码

把上述组件放进一个 64 维、4 头、FFN 隐藏维 128 的迷你 Block，用 PyTorch 实现并检查因果掩码与参数量：

```python
import math
import torch
import torch.nn as nn
import torch.nn.functional as F

class RMSNorm(nn.Module):
    def __init__(self, d, eps=1e-6):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(d))
        self.eps = eps

    def forward(self, x):
        rms = torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + self.eps)
        return self.weight * x * rms

class Attention(nn.Module):
    def __init__(self, d, n_heads):
        super().__init__()
        self.n_heads, self.d_head = n_heads, d // n_heads
        self.qkv = nn.Linear(d, 3 * d, bias=False)
        self.proj = nn.Linear(d, d, bias=False)

    def forward(self, x):
        B, T, D = x.shape
        q, k, v = self.qkv(x).chunk(3, dim=-1)           # 一次投影拆出 Q/K/V
        q, k, v = (t.view(B, T, self.n_heads, self.d_head).transpose(1, 2) for t in (q, k, v))
        scores = q @ k.transpose(-2, -1) / math.sqrt(self.d_head)
        causal = torch.triu(torch.ones(T, T, dtype=torch.bool, device=x.device), diagonal=1)
        weights = scores.masked_fill(causal, float("-inf")).softmax(dim=-1)  # 先掩码再 softmax
        y = (weights @ v).transpose(1, 2).reshape(B, T, D)
        return self.proj(y), weights

class Block(nn.Module):
    def __init__(self, d, n_heads, d_ff):
        super().__init__()
        self.norm1, self.norm2 = RMSNorm(d), RMSNorm(d)
        self.attn = Attention(d, n_heads)
        self.w_gate = nn.Linear(d, d_ff, bias=False)
        self.w_up = nn.Linear(d, d_ff, bias=False)
        self.w_down = nn.Linear(d_ff, d, bias=False)

    def forward(self, x):
        a, w = self.attn(self.norm1(x))
        x = x + a
        h = self.norm2(x)
        x = x + self.w_down(F.silu(self.w_gate(h)) * self.w_up(h))
        return x, w

def count(m):
    return sum(p.numel() for p in m.parameters())

torch.manual_seed(0)
block = Block(d=64, n_heads=4, d_ff=128)
emb = nn.Embedding(256, 64)
out, w = block(torch.randn(1, 3, 64))
print("block params =", count(block), "| with embedding =", count(block) + count(emb))
print("out shape =", tuple(out.shape))
print("future weights (row 0, pos 1-2) =", [round(w[0, 0, 0, 1].item(), 4), round(w[0, 0, 0, 2].item(), 4)])
print("row sums =", [round(v, 4) for v in w[0, 0].sum(-1).tolist()])
```

预期输出：

```text
block params = 41088 | with embedding = 57472
out shape = (1, 3, 64)
future weights (row 0, pos 1-2) = [0.0, 0.0]
row sums = [1.0, 1.0, 1.0]
```

手算核对参数量：注意力 `4 × 64² = 16,384`，SwiGLU `3 × 64 × 128 = 24,576`，两个 RMSNorm `2 × 64 = 128`，合计 `41,088`；再加词表 256 的嵌入 `256 × 64 = 16,384`，总计 `57,472`。输出第 0 行对未来位置的注意力权重严格为 0、每一行权重和为 1，说明因果掩码与 softmax 都工作正常。把这里的 `d, n_heads, d_ff` 换成真实配置，参数量公式就与上一节的账本完全一致。

> [!NOTE]
> 这段实现为了看清数学，把 `T×T` 的分数矩阵显式物化了；生产代码不要这样写。PyTorch 用 `F.scaled_dot_product_attention(q, k, v, is_causal=True)`，Hugging Face 用 `attn_implementation="sdpa"` 或 `"flash_attention_2"`，让框架走分块内核，避免 `O(T²)` 显存。

## 面试高频与速查

**Q：为什么注意力要除以 `√d_k`？为什么不是 `√T` 或 `d_k`？** A：点积是 `d_k` 个独立乘积之和；当 `q`、`k` 的分量方差为 1 时，点积方差为 `d_k`、标准差为 `√d_k`。除以 `√d_k` 把方差归一化到 1，避免 logits 过大导致 softmax 饱和与梯度消失。`T` 只决定取多少个分数，不改变单个分数的尺度；除以 `d_k` 会把方差压得过小。

**Q：softmax 饱和为什么会导致梯度消失？** A：softmax 的雅可比对角元是 `p_i(1−p_i)`；某个 logit 远大于其余时 `p` 接近 one-hot，`p_i(1−p_i)` 趋近 0，反向梯度几乎传不回去。未缩放时 `d_k = 64` 的分数标准差约 8，`T = 1024` 个 key 下最大值可达 20 以上，几乎必饱和。

**Q：多头注意力为什么有效？参数量怎么算？** A：把 `d` 维拆成 `h` 个 `d_k = d/h` 的子空间，不同头可以关注不同模式（相邻、句法、复制前文等），最后用 `W_O` 混合。无偏置时 Q/K/V 各 `d²`，输出投影 `d²`，合计 `4d²`；头数改变的是“分几组看”，总维度与参数量不变。

**Q：因果掩码怎么实现？为什么训练能并行、推理不能？** A：在 softmax 前把 `j > i` 的分数填 `-inf`，未来权重为 0；每行最多看 `i+1` 个位置。训练时整段序列一次前向，每个位置只依赖前文，损失同时回传，所以并行；推理时没有完整序列，只能逐 token 生成，并用 KV Cache 复用历史 K/V。

**Q：RoPE 为什么能表达相对位置？为什么只作用于 Q/K？** A：每个维度对按 `mθ_i` 旋转，旋转矩阵满足 `R_mᵀR_n = R_{n−m}`，点积只含 `(m−n)θ_i`；Q 与 K 分别旋转后做内积，相对距离自然进入分数。V 只是被加权的内容，不参与“匹配”，所以不需要旋转；词嵌入加位置会占用表示空间，旋转不改变模长、也不引入参数。

**Q：RoPE 和 ALiBi 哪个外推好？PI、NTK-aware、YaRN 分别改什么？** A：ALiBi 用线性距离偏置，未见长度上更平滑，但只编码距离、不擅长精确位置；RoPE 多尺度更强，但直接外推会进入未见角度，需要 PI（压位置 `m/s`）、NTK-aware（调大基频）、YaRN（按波长分区插值 + 温度缩放），通常还要长文继续训练。生产上还要用有效上下文评测验证。

**Q：Pre-Norm、RMSNorm、SwiGLU 各解决什么？** A：Pre-Norm 把归一化放到子层入口，让残差主干保持恒等路径，深层更好训；RMSNorm 去掉减均值与偏置，只做均方根缩放，省带宽、效果相当；SwiGLU 用门控支路提升 FFN 表达，三个矩阵、`d_ff ≈ 8d/3`，与两层 `4d` MLP 参数量同量级。

**Q：手算一个 7B 模型：`d = 4096, L = 32, d_ff = 11008, V = 32000`，MHA、不共享嵌入。** A：单层注意力 `4d² ≈ 67.1M`，FFN `3dd_ff ≈ 135.3M`，RMSNorm 忽略；32 层约 `6.48B`，嵌入与输出头 `2Vd ≈ 0.262B`，总计约 `6.74B`。前向约 `2P ≈ 13.5 GFLOPs/token`，训练约 `6P ≈ 40.4 GFLOPs/token`。

**Q：训练出现 NaN 或“看到未来”，怎么定位？** A：先做扰动测试：改动未来位置 token，比较前面位置的输出，若有变化则掩码写反或漏加；再检查 softmax 前是否有整行 `-inf`、`-inf` 是否参与非法运算、是否用了 fp16 且未缩放；最后看位置索引是否越界、RoPE 配对是否与权重一致。梯度范数、logits 最大值与 `torch.autograd.set_detect_anomaly(True)` 能帮助定位到具体层。

**一句话记住：**

- 缩放看 `d_k`，不看 `T`；`√d_k` 把点积方差拉回 1。
- 掩码加在 softmax 之前，对角线必须可见；训练并行靠它，推理串行靠 KV Cache。
- 多头 = 分 `h` 个 `d_k` 子空间各看一种模式，参数 `4d²`。
- RoPE 旋转 Q/K、点积只剩相对角；长度外推要改缩放并继续训练。
- 7B MHA：`4d²` 注意力 + `3dd_ff` FFN + `2Vd` 嵌入；长文先算 `T²` 与 KV 账，再谈优化。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 训练早期 loss 变成 `NaN` 或梯度爆炸 | 未做 `1/√d_k` 缩放，logits 方差过大；或 fp16 下 softmax 溢出 | 检查缩放因子；用 bf16 或对 logits 做数值稳定处理；监控梯度范数 |
| 模型输出只重复前文、完全不看上下文 | 忘记加位置编码，或位置编码加在错误的维度/位置 | 确认 RoPE 作用于每层 Q、K；检查位置索引从 0 开始且未越界 |
| 训练 loss 很低，但推理时“看到了未来” | 掩码方向写反（下三角被遮）或掩码加在 softmax 之后未重归一化 | 用上三角 `diagonal=1` 构造掩码；单元测试检查第 0 行只有对角线为 1 |
| 长上下文外推后质量骤降 | RoPE 位置超出训练窗口，旋转角进入未见区间 | 使用位置插值、NTK-aware 或 YaRN；检查 `rope_theta` 与缩放配置 |
| 显存随序列长度平方增长、长文本 OOM | 显式物化了 `T×T` 的注意力矩阵与中间激活 | 用 FlashAttention 等分块实现；训练时开启激活重计算 |
| 手算参数与官方不一致 | 混淆了 GQA/MQA、tied embedding、bias 或 SwiGLU 的中间维度 | 逐项按 `4d²`、`3dd_ff`、`2Vd` 列表核对；确认是否共享嵌入、是否带偏置 |
| 多头注意力输出与单头相同 | `d_k` 仍取 `d`，或各头使用了同一组投影 | 确认每个头 `d_k = d/h`、各自独立的 `W_Q^i, W_K^i, W_V^i` |
| 注意力权重全为 0 或整行 `NaN` | 掩码把对角线也遮住，整行都是 `-inf`；或对 `-inf` 做了减法/归一化 | 检查 `diagonal` 是否为 1（不是 0）；确保每行至少有一个可见位置；padding mask 与 causal mask 分开处理 |
| 长序列 infer 时速度不升反降 | 开了 `output_attentions=True` 或 `attn_implementation="eager"`，物化了注意力矩阵 | 生产环境关掉 `output_attentions`，改用 `sdpa`/`flash_attention_2`；不要为了画热力图影响线上吞吐 |
| 同一模型在不同框架输出略有差异 | `sdpa`/FlashAttention 与 eager 的浮点归约顺序不同；fp16 累积误差 | 用 `allclose` 加合理容差比较；关键评测固定实现与精度；不要用逐位相等做回归断言 |
| RoPE 换实现后效果异常 | 相邻配对与 `rotate_half` 前后配对混用，或权重加载时没有对应重排 | 对齐 Q/K 投影权重与位置编码实现；用相对位置性质与短序列输出做回归测试 |
| 加载长上下文模型后仍答不好长文 | 只改了 `rope_scaling`，没做长文继续训练；或配置没被框架识别 | 打印模型配置确认 `rope_scaling`/`rope_theta`；看框架日志是否 warning；用 needle 测试做有效上下文评估 |

### 排错命令与定位步骤

**第 1 步：隔离最小单元，先看形状、掩码与 NaN**

```python
import torch

torch.manual_seed(0)
B, T, H, dk = 1, 4, 2, 8
q = torch.randn(B, H, T, dk)
k = torch.randn(B, H, T, dk)
v = torch.randn(B, H, T, dk)
scores = q @ k.transpose(-1, -2) / dk ** 0.5
mask = torch.triu(torch.ones(T, T, dtype=torch.bool), diagonal=1)
scores = scores.masked_fill(mask, float("-inf"))
print("any nan in scores:", torch.isnan(scores).any().item())
w = scores.softmax(-1)
print("future weights row0:", w[0, 0, 0, 1:].tolist())
print("row sums:", w[0, 0].sum(-1).tolist())
print("nan after softmax:", torch.isnan(w).any().item())
```

预期输出（后两行说明掩码正确）：

```text
any nan in scores: False
future weights row0: [0.0, 0.0, 0.0]
row sums: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0]
nan after softmax: False
```

若 `row sums` 出现 0 或 `nan after softmax` 为 True，先查是不是把对角线也遮了、或者 mask 的 device/dtype 与 scores 不一致。若 `future weights` 非 0，检查 `triu` 的 `diagonal` 与 `masked_fill` 的先后顺序。

**第 2 步：未来扰动测试，直接证明“没看到未来”**

```python
import torch
import torch.nn.functional as F

def causal_attention(x, masked=True):
    q = k = v = x                      # 简化：同一输入做 Q/K/V，只为测因果性
    s = q @ k.transpose(-1, -2) / x.shape[-1] ** 0.5
    if masked:
        s = s.masked_fill(torch.triu(torch.ones_like(s, dtype=torch.bool), 1), float("-inf"))
    return F.softmax(s, dim=-1) @ v

x = torch.randn(2, 8, dtype=torch.float64)
x2 = x.clone(); x2[:, 5] = torch.randn(2)   # 只改未来位置 5
a, b = causal_attention(x), causal_attention(x2)
print("masked: output[:5] identical =", torch.allclose(a[:, :5], b[:, :5]))
print("unmasked: output[:5] identical =", torch.allclose(causal_attention(x, False)[:, :5], causal_attention(x2, False)[:, :5]))
```

预期输出：

```text
masked: output[:5] identical = True
unmasked: output[:5] identical = False
```

`masked` 为 `True` 时改动位置 5 不应影响位置 0–4；若影响，说明掩码/位置索引有问题。注意用 `float64` 可以避免不同实现归约顺序造成的误报。

**第 3 步：查梯度、logits 与精度**

```python
import torch
import torch.nn.functional as F

x = torch.randn(8, 64, requires_grad=True)
scores = (x @ x.T) / 64 ** 0.5
# 监控 logits 规模与梯度；真实训练里在 backward 后打印
print("logits max abs:", scores.abs().max().item())
loss = F.cross_entropy(scores, torch.arange(8))
loss.backward()
print("grad norm:", x.grad.norm().item(), "finite:", torch.isfinite(x.grad).all().item())
```

训练日志里同时记录 `grad_norm`、`logits_max`、`loss_scale`（若用 fp16）与 `max attention entropy`；loss 尖峰时先看这些指标是“数据坏了”还是“数值炸了”。fp16 + 无缩放 + 大 `d_k` 是最常见的组合雷区，优先切 bf16 或启用 loss scaling。

**第 4 步：查 RoPE 配置、精度与是否真的用上了 SDPA**

```bash
# 模型侧：确认位置与 KV 配置（Hugging Face 模型）
python - <<'PY'
from transformers import AutoConfig
cfg = AutoConfig.from_pretrained("./model", local_files_only=True)
for k in ("max_position_embeddings", "rope_theta", "rope_scaling", "num_attention_heads", "num_key_value_heads", "hidden_size"):
    print(k, "=", getattr(cfg, k, None))
PY

# 依赖与 GPU 侧：版本、显存与是否真的有 GPU
python -c "import torch, transformers; print('torch', torch.__version__, 'transformers', transformers.__version__, 'cuda', torch.cuda.is_available())"
nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu --format=csv
```

若 `max_position_embeddings` 是 4096 而你要跑 32k，框架要么报错、要么静默截断；若 `rope_scaling` 是 `None`，说明没启用外推方案，直接喂长文只会得到训练分布外的位置。排查长文质量先核对这几个字段，再谈模型能力。

### 工程实践建议

- **默认用 SDPA/FlashAttention，不要手写 `T×T` 物化**：`F.scaled_dot_product_attention(..., is_causal=True)` 或 HF 的 `attn_implementation="sdpa"`/`"flash_attention_2"`；只有教学、调试或需要注意力热力图时才用 eager。
- **因果掩码写成单元测试**：第 0 行只有对角线为 1、未来权重为 0、任意未来扰动不影响前面输出；这三条断言应进 CI，比人工看 loss 可靠。
- **RoPE 配置与权重一起版本化**：`rope_theta`、`rope_scaling`、采用相邻配对还是 `rotate_half`、位置索引是否从 0 开始；换框架/换 kernel 时做短序列输出对比。
- **长文扩展是“位置 + 数据 + 评测”三件事**：只调 `rope_scaling` 不会让模型学会用长文；至少做少量长文继续训练，并用 needle-in-haystack、RULER 或业务长文问答验证有效上下文。
- **推理侧盯住上下文与 KV**：`max_model_len`、`max_num_seqs`、`gpu_memory_utilization` 与 `num_key_value_heads` 一起看；上下文翻倍意味着 KV 线性翻倍，batch 再乘上去很容易 OOM。
- **精度选择**：训练优先 bf16 + fp32 主权重；推理用 bf16/fp16，注意力 logits 若有溢出迹象可加 QK-norm 或 soft-capping；不要把“换 bf16 后 NaN 少了”当成根因已解决，仍要查数据与掩码。
- **监控要能定位到层**：记录每层梯度范数、attention 熵、logits 最大值、最长序列长度分布；异常时先缩到单机小 batch 复现，再谈多机。

## 实战小任务：验证因果掩码，并算清注意力显存账

**目标（15–30 分钟）**：用 PyTorch 写一个 4 头因果注意力，证明未来 token 不影响前文输出；再对 4k、16k、64k 上下文估算 `T×T` 分数矩阵的显存，比较“显式物化”和 `F.scaled_dot_product_attention` 的差异，最后给出一句部署建议。

**步骤 1：跑泄漏测试**

```python
import torch
import torch.nn.functional as F

def attn(x, n_heads=4, masked=True):
    B, T, D = x.shape
    q = k = v = x.reshape(B, T, n_heads, D // n_heads).transpose(1, 2)
    if not masked:
        return F.scaled_dot_product_attention(q, k, v).transpose(1, 2).reshape(B, T, D)
    return F.scaled_dot_product_attention(q, k, v, is_causal=True).transpose(1, 2).reshape(B, T, D)

torch.manual_seed(0)
x = torch.randn(1, 12, 64, dtype=torch.float64)
x2 = x.clone(); x2[:, 7] = torch.randn(1, 64, dtype=torch.float64)   # 改未来位置 7
a, b = attn(x), attn(x2)
print("causal: out[:7] unchanged =", torch.allclose(a[:, :7], b[:, :7], atol=1e-12))
print("non-causal: out[:7] unchanged =", torch.allclose(attn(x, masked=False)[:, :7], attn(x2, masked=False)[:, :7], atol=1e-12))
```

预期输出：

```text
causal: out[:7] unchanged = True
non-causal: out[:7] unchanged = False
```

**步骤 2：算 4k/16k/64k 的分数矩阵账本**

```python
def score_memory(T, heads=32, bytes_per=2):
    per_head = T * T * bytes_per
    total = per_head * heads
    print(f"T={T:6d} | 单头 {per_head/2**20:8.1f} MiB | {heads} 头合计 {total/2**30:8.2f} GiB")

for T in (4096, 16384, 65536):
    score_memory(T)

# 参考：FP16 下 KV Cache（每 token 每层，L 层、n_kv 组）与 T 线性相关
def kv_gib(T, layers=32, n_kv=8, d_head=128, bytes_per=2):
    per_tok = 2 * layers * n_kv * d_head * bytes_per
    return T * per_tok / 2**30
print("KV (GQA-8, 32 层, 4k):", round(kv_gib(4096), 2), "GiB")
```

预期输出：

```text
T=  4096 | 单头     32.0 MiB | 32 头合计     1.00 GiB
T= 16384 | 单头    512.0 MiB | 32 头合计    16.00 GiB
T= 65536 | 单头   8192.0 MiB | 32 头合计   256.00 GiB
KV (GQA-8, 32 层, 4k): 0.5 GiB
```

核对：`T = 4096` 时单头 `4096² × 2 B = 32 MiB`，32 头合计 `1 GiB`；`T = 16384` 时单头 `512 MiB`、合计 `16 GiB`；`T = 65536` 时单头 `8 GiB`、合计 `256 GiB`。KV 那一行是 `2 × 32 层 × 8 组 × 128 维 × 2 B = 131,072 B/token`，4k 上下文约 `512 MiB`。**注意 `T×T` 分数矩阵随上下文按平方增长，而 KV 随上下文线性增长；64k 时前者是 256 GiB 量级，后者是 8 GiB 量级。**

**步骤 3：写结论**

把实测/估算结果写成两句：① 在 64k、32 头、fp16 下，显式物化分数矩阵需要约 256 GiB，单卡放不下，必须用 SDPA/FlashAttention；② 同配置 64k 下 GQA-8 的 KV Cache 约 8 GiB，加权重与激活仍要精打细算，因此要上 GQA/MLA、KV 量化或 PagedAttention。再检查 `F.scaled_dot_product_attention` 在 GPU 上是否走 Flash 后端（`torch.backends.cuda.flash_sdp_enabled()`）。

**预期输出**：两行泄漏测试结果、三行显存账本、一段部署建议。

**验收标准**：因果测试两行分别 True/False；分数矩阵显存按 `T² × heads × bytes` 手算能与代码对上（注意 MiB/GiB 换算）；能说出 FlashAttention 省的是显存与 IO、不改变 `T²` FLOPs 与 KV 大小；结论与数字对应，不空喊“上 FlashAttention”。

**可选扩展**：把 `n_heads=32, d_head=128` 改成 GQA-8 重算 KV；在 CPU 上用 `torch.profiler` 对比 eager 与 SDPA 的峰值内存；给 RoPE 加上位置插值，比较 4k 训练、8k 推理时注意力熵的变化；把 `F.scaled_dot_product_attention` 的 `is_causal` 与手写 mask 输出做 `allclose` 回归。

## 本章小结

- RNN 的顺序依赖造成并行瓶颈、`O(T)` 梯度路径与固定容量瓶颈；自注意力让任意两位置直接交互，路径长度为 1，整层可并行，复杂度为 `O(T²d)`。
- 缩放点积注意力 `softmax(QKᵀ/√d_k)V` 中，点积方差随 `d_k` 线性增长；除以 `√d_k` 把方差归一化，避免 softmax 饱和与梯度消失。缩放取决于 `d_k`，不是 `T`。多头把 `d` 维拆成 `h` 个子空间、参数量为 `4d²`，输出投影负责混合各头信息。
- 因果掩码在 softmax 前给上三角加 `-inf`，训练时一次前向并行算全部位置，推理时用 KV Cache 逐 token 生成；写对掩码的判据是“未来扰动不影响前文”。
- 位置编码解决注意力的置换等变性：正弦编码固定、可外推性一般；学习式绝对编码无法外推；RoPE 用复数旋转把相对位置写进 Q/K 点积，只需对位置插值或调基频即可扩展；ALiBi 用线性距离偏置，外推较好。
- Pre-Norm Transformer Block 由 RMSNorm、因果多头注意力、残差与 SwiGLU FFN 组成；7B 级模型参数量约 `4d²L + 3dd_ffL + 2Vd`，前向约 `2P` FLOPs/token。
- 工程上：生产用 SDPA/FlashAttention，不物化 `T×T`；RoPE 配置与权重一起版本化；长文扩展要位置、数据、评测三件事一起做；显存先算 `T²` 与 KV 账。

下一章我们不再只看单头/多头，而是追问：推理时 KV Cache 到底占多少显存？MQA、GQA 与 MLA 如何用更少的 K/V 头或低秩压缩省下这笔钱？MoE 又如何在不增加激活计算的前提下把总参数做大？

## 动手练习与思考题

**练习 1**：设 `q`、`k` 的每个分量独立同分布，均值为 0、标准差为 `σ = 0.5`。
1. 推导 `qᵀk` 的方差与标准差。
2. 为了让缩放后的分数方差为 1，应该除以什么因子？与 `1/√d_k` 相差多少？
3. 取 `d_k = 128`，若不缩放，分数标准差是多少？在 fp16（最大可表示约 65504，但有效精度有限）下有什么风险？

<details>
<summary>参考答案与解题思路</summary>

1. 因为均值为 0 且独立，`Var(q_i k_i) = E[q_i²]E[k_i²] = σ⁴ = 0.0625`，各项独立可加，所以 `Var(qᵀk) = d_k σ⁴ = 0.0625 d_k`，标准差为 `0.25√d_k`。

2. 令缩放因子为 `c`，要求 `Var(qᵀk/c) = 1`，即 `c = √Var(qᵀk) = 0.25√d_k`。与 `1/√d_k` 相比相差 0.25 倍：直接除以 `√d_k` 会把方差压到 `1/16`，logits 过小、softmax 过于平坦；除以 `d_k` 更不对。严格做法应按实际激活方差的估计值自适应缩放，`1/√d_k` 是假设各分量方差为 1 时的标准选择。

3. `d_k = 128` 时未缩放的标准差为 `0.25 × √128 ≈ 2.83`；分数典型范围约 ±10，极端值可达 20 以上，尚在 fp16 动态范围内，但 softmax 之前若还叠加其他项或激活方差更大，仍有溢出与饱和风险；bf16 动态范围大但尾数精度低，仍需关注数值稳定性。

</details>

**练习 2**：三个 token 的未缩放分数矩阵为 `S = [[1,2,3],[4,5,6],[7,8,9]]`，取因果掩码（`j > i` 置 `-∞`），对每一行做 softmax，并计算 `WV`，其中 `V = [[1,0],[0,1],[1,1]]`。

<details>
<summary>参考答案与解题思路</summary>

掩码后矩阵为

$$
S+M=\begin{pmatrix}1&-\infty&-\infty\\4&5&-\infty\\7&8&9\end{pmatrix}
$$

逐行 softmax：

- 第 0 行：只有一个有效元素，权重 `(1, 0, 0)`；
- 第 1 行：分数 `(4, 5)`，`e^4/(e^4+e^5) ≈ 0.2689`、`0.7311`，权重 `(0.2689, 0.7311, 0)`；
- 第 2 行：分数 `(7, 8, 9)`，归一化后约为 `(0.0900, 0.2447, 0.6652)`。

于是

$$
W=\begin{pmatrix}1&0&0\\0.2689&0.7311&0\\0.0900&0.2447&0.6652\end{pmatrix}
$$

$$
WV=\begin{pmatrix}1&0\\0.2689&0.7311\\0.0900+0.6652&0.2447+0.6652\end{pmatrix}
=\begin{pmatrix}1&0\\0.2689&0.7311\\0.7553&0.9100\end{pmatrix}
$$

检查：第 0 行只依赖位置 0，第 1 行只依赖 0、1，第 2 行依赖全部三个位置，因果性成立。

</details>

**练习 3**：对 RoPE 的二维旋转矩阵 `R_m = [[cos mθ, −sin mθ], [sin mθ, cos mθ]]`：
1. 证明 `R_mᵀ R_n = R_{n−m}`，并说明它为什么保证“点积只依赖相对位置”。
2. 取 `d = 4`，`m = 10`、`n = 4`，写出两对维度的相对角，并解释哪一对负责近距离、哪一对负责远距离。
3. 若把训练长度从 4k 扩到 32k，直接外推 RoPE 可能遇到什么问题？给出两种常见补救思路。

<details>
<summary>参考答案与解题思路</summary>

1. `R_m` 是正交矩阵，`R_mᵀ = R_{−m}`。于是

$$
R_m^\top R_n=R_{-m}R_n=R_{n-m}
$$

从而 `(R_m q)ᵀ(R_n k) = qᵀ R_mᵀ R_n k = qᵀ R_{n−m} k`，只依赖 `n−m`。高维时对每个维度对分别成立，再按式相加，结论不变。

2. `d = 4` 时 `i = 0, 1`，`θ_0 = 1`、`θ_1 = 0.01`。相对角分别为：
   - 第 0 对：`(m−n)θ_0 = 6 × 1 = 6 rad`，波长 `2π ≈ 6.3` token，变化快，负责近距离/局部顺序；
   - 第 1 对：`(m−n)θ_1 = 6 × 0.01 = 0.06 rad`，波长约 628 token，变化慢，负责长距离。
   注意角度按弧度计，6 rad 已经接近一个完整周期，会产生混叠；这正是“高频维编码局部、低频维编码全局”的直观体现。

3. 直接外推时，位置索引超过训练窗口后旋转角进入模型未训练过的区间，不同频率的相位关系可能错位，注意力分数分布漂移，长文质量下降。补救思路：
   - **位置插值（PI）**：把位置映射为 `m/s`（`s = 32k/4k = 8`），压缩到训练范围，再短程微调；
   - **NTK-aware 缩放 / 调基频**：增大 `b`（如 10000→500000），或按 `b' = b·s^{d/(d−2)}` 调整各维频率，使长波长维度扩展而短波长维度基本不变；
   - **YaRN**：按波长把维度分为插值/外推区间并做混合，同时加注意力温度缩放；通常还需少量长文继续训练。

</details>

**练习 4**：某模型配置为 `d = 4096`、`L = 32`、`d_ff = 14336`、`V = 128256`、使用标准 MHA、输入输出嵌入不共享、线性层无偏置。
1. 分别计算注意力、FFN、嵌入与输出头的参数量，并与总参数量核对。
2. 若把 32 个注意力头改为 8 组 GQA（即 K/V 只有 8 组，每组 `d_k = 128`），重算注意力与总参数量。这个结果与 Llama-3 8B 的 8.03B 是否接近？说明原因。

<details>
<summary>参考答案与解题思路</summary>

1. - 注意力：`4d²L = 4 × 4096² × 32 ≈ 2.147B`；
   - FFN：`3d·d_ff·L = 3 × 4096 × 14336 × 32 ≈ 5.637B`；
   - 嵌入与输出头：`2Vd = 2 × 128256 × 4096 ≈ 1.051B`；
   - RMSNorm：`2dL ≈ 0.26M`，可忽略；
   - 总计约 `8.836B`。

2. GQA-8 时，Q 与 O 仍为 `d×d`，K、V 各为 `d×(n_kv·d_k) = 4096×(8×128) = 4096×1024`。单层注意力参数为 `2d² + 2d·1024 ≈ 33.55M + 8.39M = 41.94M`，32 层约 `1.342B`。总参数约为 `1.342 + 5.637 + 1.051 ≈ 8.030B`，与 Llama-3 8B 官方约 8.03B 几乎完全吻合——它正是 32 层、32 个 Q 头、8 组 K/V 头、`d_ff = 14336`、128k 词表的配置。相比 MHA，注意力参数从 2.147B 降到 1.342B，省下约 0.81B。下一章会看到，K/V 头数减少不仅省参数，更关键的是把 KV Cache 与解码时的显存读取量大幅压低。

</details>
