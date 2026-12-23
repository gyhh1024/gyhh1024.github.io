---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 2
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 02 · 自注意力、缩放点积与 RoPE 位置编码
summary: 从 RNN 的瓶颈讲到自注意力，推导缩放点积的 1/√d_k 方差理由、多头注意力与因果掩码，并用复数旋转推导 RoPE 及 Transformer Block 全貌。
---

## 本章目标与前置知识

第 1 章把文本变成了 token 序列，但序列本身还没有任何“顺序感”。循环神经网络（RNN）曾试图用一个随时间滚动的隐藏状态来建模顺序，却把整条序列压进了一条串行流水线；Transformer 的做法则激进得多：**让每个位置直接看见所有位置**，用一次矩阵乘法替代 $T$ 步递归。本章从 RNN 的瓶颈讲到自注意力，推导缩放点积的 $1/\sqrt{d_k}$ 到底在防什么，再把位置编码、RMSNorm、SwiGLU 与残差拼成完整的 Transformer Block，并逐项算清参数账本。

读完本章你应当能够：

- 解释 RNN 的顺序瓶颈、长程依赖与梯度路径问题，对比自注意力的并行性与 $O(1)$ 路径长度。
- 写出 Q/K/V 与 scaled dot-product attention 的公式，推导点积方差随 $d_k$ 增长以及 softmax 饱和的机制。
- 实现多头注意力与因果掩码，理解上三角 $-\infty$ 如何保证自回归训练不泄露未来。
- 从复数旋转推导 RoPE，验证“点积只依赖相对位置”的性质，并对比正弦绝对编码与 ALiBi。
- 拼出 Pre-Norm Transformer Block（RMSNorm、残差、SwiGLU），手算 7B 级模型参数量并解释每项来源。
- 运行 NumPy/PyTorch 小例子，验证缩放、RoPE 相对性与参数账本。

**前置知识**：第 1 章的 token 与嵌入、矩阵乘法与转置、softmax、随机变量方差；复数部分只需知道 $e^{i\theta}=\cos\theta+i\sin\theta$ 表示平面旋转。

## 从 RNN 的顺序瓶颈到自注意力

RNN 在每个时间步读入一个 token，把上一刻的隐藏状态揉进当前状态：

$$
h_t=\tanh\left(W_h h_{t-1}+W_x x_t\right),\qquad y_t=W_o h_t
$$

它的计算图是一条链：要得到 $h_T$，必须依次算完 $h_1,h_2,\dots,h_{T-1}$。这带来三个结构性缺陷。第一是**顺序瓶颈**：每个时间步都依赖上一步，GPU 上成千上万个核心只能干等，无法沿时间维并行。第二是**路径过长**：序列开头的信息要传到末尾，必须经过 $T$ 次非线性变换；反向传播时梯度要连乘 $T$ 个雅可比矩阵，容易指数衰减或爆炸，这就是经典的梯度消失/爆炸。第三是**固定容量瓶颈**：不管序列多长，信息都必须压缩进固定维度的 $h_t$，前面的细节被反复覆盖。LSTM、GRU 用门控机制把梯度路径“拉直”了一些，但串行本质没有改变。

自注意力换了一个思路。对每个位置 $t$，先生成三个向量：**query** 表示“我在找什么”，**key** 表示“我有什么标签”，**value** 表示“我实际携带的内容”。位置 $t$ 的输出，是所有位置 value 的加权和，权重由它的 query 与各位置 key 的匹配程度决定。这样任意两个位置之间都有一条长度为 1 的信息通路，整层可以完全并行计算；代价是计算量随序列长度平方增长，且每个位置都要和所有位置比较。

把输入矩阵记为 $X\in\mathbb{R}^{T\times d}$（$T$ 个 token、每个 $d$ 维），则：

$$
Q=XW_Q,\quad K=XW_K,\quad V=XW_V,\qquad W_Q,W_K,W_V\in\mathbb{R}^{d\times d_k}
$$

这里 $Q\in\mathbb{R}^{T\times d_k}$、$K\in\mathbb{R}^{T\times d_k}$、$V\in\mathbb{R}^{T\times d_k}$。注意：**自注意力本身对位置是置换等变的**——把输入序列打乱，输出只会跟着打乱，模型无法区分“猫追狗”和“狗追猫”。这个性质不是缺陷，而是提醒我们位置信息必须由外部注入，这正是本章后半部分要解决的问题。

## 缩放点积注意力：公式、方差与多头

### 公式与一个小算例

最常用的注意力形式是 **scaled dot-product attention**：

$$
\mathrm{Attention}(Q,K,V)=\mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}\right)V
$$

形状上：$QK^\top\in\mathbb{R}^{T\times T}$ 是两两相似度分数，除以 $\sqrt{d_k}$ 后按**行**做 softmax（每一行是一个 query 对所有 key 的分配概率），再乘 $V$ 得到 $T\times d_k$ 的输出。若 query 有 $T$ 个、key 有 $S$ 个，则分数矩阵是 $T\times S$。

**手算两 token、$d_k=2$ 的例子**：取 $Q=K=V=I_2$，则

$$
\frac{QK^\top}{\sqrt{2}}=\begin{pmatrix}1/\sqrt{2}&0\\0&1/\sqrt{2}\end{pmatrix}\approx\begin{pmatrix}0.707&0\\0&0.707\end{pmatrix}
$$

逐行 softmax：第一行 $e^{0.707}/(e^{0.707}+e^{0})\approx 0.6698$、$0.3302$；第二行对称地是 $0.3302$、$0.6698$。于是

$$
W=\begin{pmatrix}0.6698&0.3302\\0.3302&0.6698\end{pmatrix},\qquad WV=\begin{pmatrix}0.6698&0.3302\\0.3302&0.6698\end{pmatrix}
$$

含义是：位置 1 的 query 与自己的 key 对齐得更好，所以它把约 67% 的注意力留给自己、33% 分给位置 2；输出是 value 的加权平均。真实的 $Q,K,V$ 是学出来的，每个头可以学会关注不同的模式。

### 为什么除以 $\sqrt{d_k}$：方差推导

设 $q,k\in\mathbb{R}^{d_k}$ 的每个分量独立同分布，均值为 0、方差为 1。点积是 $d_k$ 个乘积之和：

$$
q^\top k=\sum_{i=1}^{d_k}q_i k_i
$$

由于 $q_i$ 与 $k_i$ 独立且均值为 0，有 $\mathbb{E}[q_i k_i]=\mathbb{E}[q_i]\mathbb{E}[k_i]=0$，而

$$
\mathrm{Var}(q_i k_i)=\mathbb{E}[q_i^2k_i^2]-\left(\mathbb{E}[q_i k_i]\right)^2=1\cdot 1-0=1
$$

各项独立，方差可加，于是 $\mathrm{Var}(q^\top k)=d_k$，标准差为 $\sqrt{d_k}$。若不缩放，$d_k=64$ 时分数标准差是 8，$d_k=128$ 时约 11.3，$d_k=256$ 时约 16。除以 $\sqrt{d_k}$ 后方差被归一化为 1，无论维度多大，logits 都落在 softmax 的“有感区”。

为什么方差失控会出问题？softmax 的雅可比矩阵元素是 $p_i(\delta_{ij}-p_j)$。当某个 logit 比其余大出十几个单位时，$p$ 接近 one-hot，$p_i(1-p_i)\approx 0$，**梯度几乎消失**；同时未缩放的分数在 fp16/bf16 下也更容易溢出。以 $T=1024$ 个 key 为例，若不缩放，$d_k=64$ 的分数最大值约为 $3.2\times\sqrt{64}\approx 25$，softmax 几乎必然坍缩成 one-hot；缩放后最大值约 3.2，分布仍然平滑。下面这段 NumPy 代码直接验证方差与饱和程度：

```python
import numpy as np

rng = np.random.default_rng(0)
d_k, n = 64, 2000
Q = rng.standard_normal((n, d_k))
K = rng.standard_normal((n, d_k))
scores = Q @ K.T
scaled = scores / np.sqrt(d_k)
print("raw std =", round(float(scores.std()), 2), "| scaled std =", round(float(scaled.std()), 2))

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

一个容易记错的点：缩放因子取决于**每个分数的方差随 $d_k$ 线性增长**，而不是随序列长度 $T$ 增长。$T$ 只影响“取最大值”的样本数，不改变单个分数的尺度；除以 $\sqrt{T}$ 或 $d_k$ 都没有理论依据。若 $q,k$ 的分量方差不等于 1（例如初始化缩放到 0.5），严格来说应除以 $\sqrt{\mathrm{Var}(q^\top k)}$，这一点留作练习。

### 多头注意力

单头只能学一种相似度模式。**多头注意力（Multi-Head Attention, MHA）**把 $d$ 维拆成 $h$ 个 $d_k=d/h$ 的子空间，每个头独立做一次注意力，再拼接后线性混合：

$$
\mathrm{head}_i=\mathrm{Attention}\left(XW_Q^i,XW_K^i,XW_V^i\right),\qquad \mathrm{MHA}(X)=\mathrm{Concat}\left(\mathrm{head}_1,\dots,\mathrm{head}_h\right)W_O
$$

总参数量（无偏置）为 $4d^2$：Q、K、V 各 $d\times d$，输出投影 $W_O$ 也是 $d\times d$。工程上常见不同的头分工：有的头盯相邻 token，有的头做句法依存，有的头专门复制前文实体。计算量上，注意力分数与加权求和约为 $4TSd$ FLOPs，Q/K/V 与输出投影约为 $6Td^2$；当 $T\gg d$ 时注意力项占主导，这也是长上下文昂贵的原因。第 3 章会把 K/V 头数进一步压缩，得到 MQA 与 GQA。

## 因果掩码：训练并行与推理串行

自回归语言模型在预测第 $t$ 个 token 时只能看 $x_1,\dots,x_{t-1}$，不能偷看未来。训练时我们虽然一次性把整段序列送入模型，却必须防止位置 $i$ 的表示读到 $j>i$ 的信息。做法是在 softmax 之前给分数矩阵加上掩码：

$$
M_{ij}=\begin{cases}0,&j\le i\\-\infty,&j>i\end{cases},\qquad \mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}+M\right)
$$

因为 $e^{-\infty}=0$，未来位置的权重严格为 0。于是第 0 行只有对角线一个可用元素，softmax 后恒为 1；第 1 行只看位置 0 与 1；依此类推。实现时用上三角布尔矩阵把未来位置填成 $-\infty$，再调用 softmax 即可；注意要在 softmax **之前**掩码，让行内最大值归一化自然处理数值稳定性。只要对角线上元素始终可见，就不会出现整行都是 $-\infty$ 导致 `NaN` 的情况。

因果掩码带来了一个漂亮的训练/推理不对称：**训练时一次前向即可并行算出全部 $T$ 个位置的预测**，对每个位置 $t$ 计算“用前 $t$ 个 token 预测第 $t+1$ 个”的损失，梯度同时回传；**推理时只能一个 token 一个 token 地生成**，但可以把历史的 K、V 缓存下来（**KV Cache**），每步只算新 token 的 Q 并与缓存的 K、V 相乘，避免重复计算前文。第 3 章将围绕 KV Cache 展开显存账本。

一个常见的疑惑是“训练时位置 $i$ 明明能看到 $j>i$ 的原始输入，真的没泄露吗？”——输入 $x_j$ 本身当然已知，但位置 $i$ 的输出只依赖 $x_{\le i}$，因为掩码把 $j>i$ 的注意力权重清零；位置 $i$ 的损失也只用 $x_{i+1}$ 作为监督，而 $x_{i+1}$ 是允许作为预测目标的。整个训练过程等价于对每个位置做一次独立的 next-token prediction，这正是 teacher forcing 的并行化实现。

## 位置编码：正弦、RoPE 与 ALiBi

### 正弦绝对编码

原始 Transformer 用一组固定频率的正弦与余弦函数生成位置向量，再与词嵌入相加：

$$
PE_{(pos,2i)}=\sin\left(\frac{pos}{10000^{2i/d}}\right),\qquad PE_{(pos,2i+1)}=\cos\left(\frac{pos}{10000^{2i/d}}\right)
$$

其中 $pos$ 是位置，$i=0,\dots,d/2-1$ 是维度对的序号。低维分量频率高、波长短，负责刻画相邻位置；高维分量频率低、波长长，负责区分相距很远的段落。任意固定偏移 $k$ 都可以表示为位置向量上的一个线性变换（旋转），因此模型有可能从绝对编码中学会相对关系；它不需要学习参数，也能外推到比训练更长的位置，但外推效果并不理想。GPT-2、BERT 这类模型则直接学习一个 $T_{\max}\times d$ 的位置嵌入表，简单有效，却完全无法处理超过训练长度的位置。

### RoPE：把位置写成复数旋转

**旋转位置编码（Rotary Position Embedding, RoPE）**不再“加”位置，而是把位置“乘”进 Q 和 K：把 $d$ 维向量两两配对，每一对看作一个二维向量，按位置 $m$ 旋转角度 $m\theta_i$，其中

$$
\theta_i=10000^{-2i/d},\qquad i=0,1,\dots,\frac{d}{2}-1
$$

二维旋转矩阵是

$$
R_{\theta_i}(m)=\begin{pmatrix}\cos m\theta_i&-\sin m\theta_i\\ \sin m\theta_i&\cos m\theta_i\end{pmatrix}
$$

对向量 $(x,y)$ 的作用就是 $(x\cos m\theta_i-y\sin m\theta_i,\;x\sin m\theta_i+y\cos m\theta_i)$。用复数写更干净：把 $(x,y)$ 记作 $z=x+iy$，旋转就是乘以 $e^{im\theta_i}$。

**相对位置性质**：设第 $i$ 对维度的复数表示为 $q_i,k_i$，未旋转时内积为 $\mathrm{Re}\sum_i q_i\overline{k_i}$。旋转后 query 在位置 $m$、key 在位置 $n$，则

$$
\left\langle R_m q,R_n k\right\rangle=\mathrm{Re}\sum_{i=1}^{d/2}q_i\overline{k_i}\,e^{\,i(m-n)\theta_i}
$$

指数上只剩 $m-n$。等价地，用实向量写就是 $q^\top R_m^\top R_n k=q^\top R_{n-m}k$。这意味着注意力分数只关心两个 token 的**相对距离**，而绝对位置仍然通过旋转角 $m\theta_i$、$n\theta_i$ 进入了计算。旋转是正交变换，不改变向量模长，也不引入额外的可学习参数；RoPE 只作用于 Q 与 K，不作用于 V，也不加在词嵌入上。

各维度对的角频率差异很大。以 $d=128$ 为例：

| 维度对 $i$ | $\theta_i$ | 波长 $2\pi/\theta_i$ | 直观作用 |
| --- | --- | --- | --- |
| 0 | 1.000 | 约 6.3 token | 相邻位置快速变化 |
| 1 | 0.866 | 约 7.3 token | 局部模式 |
| 32 | 0.010 | 约 628 token | 中程结构 |
| 63 | $1.15\times 10^{-4}$ | 约 54,410 token | 长程位置 |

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

注意，工业实现有两种配对约定：上面的实现按相邻两维配对（`x[..., 0::2]` 与 `x[..., 1::2]`），Hugging Face 的 Llama 实现则把前一半与后一半配对（`rotate_half`）；两种写法对相对位置性质完全等价，只是排列不同。还有一个关键工程问题：**长度外推**。RoPE 在训练长度内表现很好，但位置一旦超过训练窗口，旋转角进入未见过的区间，注意力分数会失真。常见补救包括位置插值（把位置 $m$ 压成 $m/s$，其中 $s=L_{\text{new}}/L_{\text{train}}$）、NTK-aware 缩放（调大基频 $b$，例如把 10000 改成 500000 或按 $b'=b\cdot s^{d/(d-2)}$ 计算）以及 YaRN 等混合方案，第 3 章会统一讨论。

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

### ALiBi 与其他相对方案

**ALiBi（Attention with Linear Biases）**连位置嵌入都省了：它直接在注意力 logits 上减去一个与距离成正比的惩罚：

$$
\mathrm{softmax}\left(\frac{q_i^\top k_j}{\sqrt{d_k}}-m_h\,(i-j)\right),\qquad j\le i
$$

其中 $m_h$ 是每个头各自的斜率，通常按几何级数 $2^{-8h/H}$ 从大到小分配；越靠后的头惩罚越轻、看得越远，越靠前的头越关注近邻。ALiBi 的优点是训练时没见过的长度也能平滑外推（有实验显示在 1k 上训练、在更长序列上仍有合理表现），且不增加参数量。局限是它只注入“距离”而非“位置”，对需要精确绝对定位的任务不如 RoPE 灵活。BLOOM、MPT 等模型采用了 ALiBi，而 Llama、Qwen、PaLM、GPT-NeoX 等则选择了 RoPE。

| 方案 | 注入方式 | 可学习参数 | 相对/绝对 | 长度外推 | 代表模型 |
| --- | --- | --- | --- | --- | --- |
| 正弦绝对编码 | 加到词嵌入 | 无 | 绝对（可表相对） | 一般 | 原始 Transformer |
| 学习式绝对编码 | 加到词嵌入 | $T_{\max}\times d$ | 绝对 | 不能外推 | GPT-2、BERT |
| RoPE | 旋转 Q、K | 无 | 相对 | 需插值/调基频 | Llama、Qwen、PaLM |
| ALiBi | 加到注意力 logits | 无 | 相对（线性偏置） | 较好 | BLOOM、MPT |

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

## Transformer Block：RMSNorm、残差与 SwiGLU

把一层“注意力 + 前馈网络”按 Pre-Norm 方式叠起来，就得到现代 Decoder-only 模型的基本积木：

$$
x'=x+\mathrm{Attn}\left(\mathrm{RMSNorm}(x)\right),\qquad x''=x'+\mathrm{FFN}\left(\mathrm{RMSNorm}(x')\right)
$$

**RMSNorm** 是对 LayerNorm 的简化：只做均方根缩放与逐维增益，不减均值、不加偏置：

$$
\mathrm{RMSNorm}(x)=\frac{x}{\sqrt{\frac{1}{d}\sum_{i=1}^{d}x_i^2+\epsilon}}\odot\gamma
$$

少一次均值统计与减法，kernel 更简单、带宽更省，实践里效果与 LayerNorm 相当，Llama、T5 等广泛采用。**残差连接**让梯度可以沿恒等路径直接回传，极大缓解深层网络的优化困难；从表示学习的角度看，它也让每一层只需学习“在已有表示上做增量修正”。Pre-Norm 把归一化放在子层入口，使主干始终保持较大的方差，训练比 Post-Norm 稳定得多，代价是最后通常要补一个 final RMSNorm。

**FFN** 是逐位置的两层（或三层）非线性变换。原始 Transformer 用两层 MLP：

$$
\mathrm{FFN}(x)=W_2\,\sigma(W_1x)
$$

中间维度通常是 $4d$，激活函数用 GELU 或 ReLU。Llama 等模型采用 **SwiGLU**：用一条门控支路逐元素调制另一条支路，再降维：

$$
\mathrm{SwiGLU}(x)=W_{\text{down}}\left(\mathrm{SiLU}(W_{\text{gate}}x)\odot W_{\text{up}}x\right),\qquad \mathrm{SiLU}(z)=z\cdot\sigma(z)
$$

它有三个矩阵，若设中间维度 $d_{ff}\approx\frac{8}{3}d$，参数量为 $3d\cdot d_{ff}\approx 8d^2$，与“两层 $4d$ MLP”的 $2d\cdot 4d=8d^2$ 持平，但多出的门控带来更强的表达能力。FFN 占去模型的大多数参数，可以粗略理解为“以 key-value 记忆的形式存放事实知识”的模块。

### 手算 7B 级模型参数量

取 Llama-2 7B 的真实配置：$d=4096$、$L=32$ 层、$h=32$ 个头、$d_k=128$、$d_{ff}=11008$、$V=32000$、输入输出嵌入不共享、线性层无偏置。逐项计算：

| 组件 | 公式 | 参数量 |
| --- | --- | --- |
| 单层注意力（MHA） | $4d^2$ | 67.11M |
| 单层 FFN（SwiGLU） | $3d\,d_{ff}$ | 135.27M |
| 单层两个 RMSNorm | $2d$ | 8.2K |
| 单层合计 | $4d^2+3d\,d_{ff}+2d$ | 202.38M |
| 32 层合计 | 单层 × 32 | 6.476B |
| 嵌入 + 输出头 | $2Vd$ | 0.262B |
| **总计** | | **6.738B** |

这与 Llama-2 7B 公开的约 6.74B 参数吻合。由此还能得到两个常用估算：前向每 token 约 $2P\approx 13.5\text{ GFLOPs}$，训练每 token 约 $6P\approx 40.4\text{ GFLOPs}$（前向 2P + 反向 4P，忽略注意力二次项与重计算）。第 4 章会看到，这两个数字是估算训练总算力、显存与并行切分的基础。顺便指出，若把这 32 个头的 K/V 合并成 8 组（GQA），注意力参数从 2.15B 降到 1.34B，总参数降到约 5.93B；若再换成 Llama-3 8B 的配置（$V=128256$、$d_{ff}=14336$），则正好得到约 8.03B——第 3 章将解释原因。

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
        q, k, v = self.qkv(x).chunk(3, dim=-1)
        q, k, v = (t.view(B, T, self.n_heads, self.d_head).transpose(1, 2) for t in (q, k, v))
        scores = q @ k.transpose(-2, -1) / math.sqrt(self.d_head)
        causal = torch.triu(torch.ones(T, T, dtype=torch.bool, device=x.device), diagonal=1)
        weights = scores.masked_fill(causal, float("-inf")).softmax(dim=-1)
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

手算核对参数量：注意力 $4\times 64^2=16{,}384$，SwiGLU $3\times 64\times 128=24{,}576$，两个 RMSNorm $2\times 64=128$，合计 $41{,}088$；再加词表 256 的嵌入 $256\times 64=16{,}384$，总计 $57{,}472$。输出第 0 行对未来位置的注意力权重严格为 0、每一行权重和为 1，说明因果掩码与 softmax 都工作正常。把这里的 $d,n_{\text{heads}},d_{ff}$ 换成真实配置，参数量公式就与上一节的账本完全一致。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 训练早期 loss 变成 `NaN` 或梯度爆炸 | 未做 $1/\sqrt{d_k}$ 缩放，logits 方差过大；或 fp16 下 softmax 溢出 | 检查缩放因子；用 bf16 或对 logits 做数值稳定处理；监控梯度范数 |
| 模型输出只重复前文、完全不看上下文 | 忘记加位置编码，或位置编码加在错误的维度/位置 | 确认 RoPE 作用于每层 Q、K；检查位置索引从 0 开始且未越界 |
| 训练 loss 很低，但推理时“看到了未来” | 掩码方向写反（下三角被遮）或掩码加在 softmax 之后未重归一化 | 用上三角 `diagonal=1` 构造掩码；单元测试检查第 0 行只有对角线为 1 |
| 长上下文外推后质量骤降 | RoPE 位置超出训练窗口，旋转角进入未见区间 | 使用位置插值、NTK-aware 或 YaRN；检查 `rope_theta` 与缩放配置 |
| 显存随序列长度平方增长、长文本 OOM | 显式物化了 $T\times T$ 的注意力矩阵与中间激活 | 用 FlashAttention 等分块实现；训练时开启激活重计算 |
| 手算参数与官方不一致 | 混淆了 GQA/MQA、tied embedding、bias 或 SwiGLU 的中间维度 | 逐项按 $4d^2$、$3dd_{ff}$、$2Vd$ 列表核对；确认是否共享嵌入、是否带偏置 |
| 多头注意力输出与单头相同 | $d_k$ 仍取 $d$，或各头使用了同一组投影 | 确认每个头 $d_k=d/h$、各自独立的 $W_Q^i,W_K^i,W_V^i$ |

## 本章小结

- RNN 的顺序依赖造成并行瓶颈、$O(T)$ 梯度路径与固定容量瓶颈；自注意力让任意两位置直接交互，路径长度为 1，整层可并行，复杂度为 $O(T^2d)$。
- 缩放点积注意力 $\mathrm{softmax}(QK^\top/\sqrt{d_k})V$ 中，点积方差随 $d_k$ 线性增长；除以 $\sqrt{d_k}$ 把方差归一化，避免 softmax 饱和与梯度消失。缩放取决于 $d_k$，不是 $T$。
- 多头注意力把 $d$ 维拆成 $h$ 个子空间，参数量为 $4d^2$；输出投影负责混合各头信息。
- 因果掩码在 softmax 前给上三角加 $-\infty$，训练时一次前向并行算全部位置，推理时用 KV Cache 逐 token 生成。
- 位置编码解决注意力的置换等变性：正弦编码固定、可外推性一般；学习式绝对编码无法外推；RoPE 用复数旋转把相对位置写进 Q/K 点积，只需对位置插值或调基频即可扩展；ALiBi 用线性距离偏置，外推较好。
- Pre-Norm Transformer Block 由 RMSNorm、因果多头注意力、残差与 SwiGLU FFN 组成；7B 级模型参数量约 $4d^2L+3dd_{ff}L+2Vd$，前向约 $2P$ FLOPs/token。

下一章我们不再只看单头/多头，而是追问：推理时 KV Cache 到底占多少显存？MQA、GQA 与 MLA 如何用更少的 K/V 头或低秩压缩省下这笔钱？MoE 又如何在不增加激活计算的前提下把总参数做大？

## 动手练习与思考题

**练习 1**：设 $q,k\in\mathbb{R}^{d_k}$ 的每个分量独立同分布，均值为 0、标准差为 $\sigma=0.5$。
1. 推导 $q^\top k$ 的方差与标准差。
2. 为了让缩放后的分数方差为 1，应该除以什么因子？与 $1/\sqrt{d_k}$ 相差多少？
3. 取 $d_k=128$，若不缩放，分数标准差是多少？在 fp16（最大可表示约 65504，但有效精度有限）下有什么风险？

<details>
<summary>参考答案与解题思路</summary>

1. $\mathrm{Var}(q_i k_i)=\mathbb{E}[q_i^2]\mathbb{E}[k_i^2]=\sigma^4=0.0625$，各项独立，因此
   $$
   \mathrm{Var}(q^\top k)=d_k\sigma^4=0.0625\,d_k,\qquad \mathrm{std}=0.25\sqrt{d_k}
   $$
2. 令缩放因子为 $c$，要求 $\mathrm{Var}(q^\top k/c)=1$，即 $c=\sqrt{\mathrm{Var}(q^\top k)}=0.25\sqrt{d_k}$。与 $1/\sqrt{d_k}$ 相比相差 $0.25$ 倍：直接除以 $\sqrt{d_k}$ 会把方差压到 $1/16$，logits 过小、softmax 过于平坦；除以 $d_k$ 更不对。这也说明严格做法应按实际激活方差的估计值自适应缩放，而 $1/\sqrt{d_k}$ 是假设各分量方差为 1 时的标准选择。
3. $d_k=128$ 时未缩放的标准差为 $0.25\times\sqrt{128}\approx 2.83$；scores 的典型范围约 $\pm 10$，极端值可达 20 以上，尚在 fp16 动态范围内，但 softmax 之前若还叠加其他项或激活方差更大，仍有溢出与饱和风险；bf16 动态范围大但尾数精度低，仍需关注数值稳定性。

</details>

**练习 2**：三个 token 的未缩放分数矩阵为
$$
S=\begin{pmatrix}1&2&3\\4&5&6\\7&8&9\end{pmatrix}
$$
取因果掩码（$j>i$ 置 $-\infty$），对每一行做 softmax，并计算 $W V$，其中 $V=\begin{pmatrix}1&0\\0&1\\1&1\end{pmatrix}$。

<details>
<summary>参考答案与解题思路</summary>

掩码后矩阵为
$$
S+M=\begin{pmatrix}1&-\infty&-\infty\\4&5&-\infty\\7&8&9\end{pmatrix}
$$
逐行 softmax：

- 第 0 行：只有一个有效元素，权重 $(1,0,0)$；
- 第 1 行：分数 $(4,5)$，$e^4/(e^4+e^5)=0.2689$、$0.7311$，权重 $(0.2689,0.7311,0)$；
- 第 2 行：分数 $(7,8,9)$，$e^7,e^8,e^9$ 归一化后约为 $(0.0900,0.2447,0.6652)$。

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

**练习 3**：对 RoPE 的二维旋转矩阵 $R_m=\begin{pmatrix}\cos m\theta&-\sin m\theta\\ \sin m\theta&\cos m\theta\end{pmatrix}$：
1. 证明 $R_m^\top R_n=R_{n-m}$，并说明它为什么保证“点积只依赖相对位置”。
2. 取 $d=4$，$m=10$、$n=4$，写出两对维度的相对角，并解释哪一对负责近距离、哪一对负责远距离。
3. 若把训练长度从 4k 扩到 32k，直接外推 RoPE 可能遇到什么问题？给出两种常见补救思路。

<details>
<summary>参考答案与解题思路</summary>

1. $R_m$ 是正交矩阵，$R_m^\top=R_{-m}$。于是
   $$
   R_m^\top R_n=R_{-m}R_n=R_{n-m}
   $$
   从而 $(R_m q)^\top(R_n k)=q^\top R_m^\top R_n k=q^\top R_{n-m}k$，只依赖 $n-m$。高维时对每个维度对分别成立，再按式相加，结论不变。

2. $d=4$ 时 $i=0,1$，$\theta_0=1$、$\theta_1=0.01$。相对角分别为：
   - 第 0 对：$(m-n)\theta_0=6\times 1=6\text{ rad}$，波长 $2\pi\approx 6.3$ token，变化快，负责近距离/局部顺序；
   - 第 1 对：$(m-n)\theta_1=6\times 0.01=0.06\text{ rad}$，波长约 628 token，变化慢，负责长距离。
   注意这里角度按弧度计，6 rad 已经接近一个完整周期，会产生混叠；这正是“高频维编码局部、低频维编码全局”的直观体现。

3. 直接外推时，位置索引超过训练窗口后旋转角进入模型未训练过的区间，不同频率的相位关系可能错位，注意力分数分布漂移，长文质量下降。补救思路：
   - **位置插值（PI）**：把位置映射为 $m/s$（$s=32k/4k=8$），压缩到训练范围，再短程微调；
   - **NTK-aware 缩放 / 调基频**：增大 $b$（如 10000→500000），或按 $b'=b\cdot s^{d/(d-2)}$ 调整各维频率，使长波长维度扩展而短波长维度基本不变；
   - **YaRN**：按波长把维度分为插值/外推区间并做混合，同时加注意力温度缩放；通常还需少量长文继续训练。

</details>

**练习 4**：某模型配置为 $d=4096$、$L=32$、$d_{ff}=14336$、$V=128256$、使用标准 MHA、输入输出嵌入不共享、线性层无偏置。
1. 分别计算注意力、FFN、嵌入与输出头的参数量，并与总参数量核对。
2. 若把 32 个注意力头改为 8 组 GQA（即 K/V 只有 8 组，每组 $d_k=128$），重算注意力与总参数量。这个结果与 Llama-3 8B 的 8.03B 是否接近？说明原因。

<details>
<summary>参考答案与解题思路</summary>

1. - 注意力：$4d^2L=4\times 4096^2\times 32\approx 2.147\text{B}$；
   - FFN：$3d\,d_{ff}L=3\times 4096\times 14336\times 32\approx 5.637\text{B}$；
   - 嵌入与输出头：$2Vd=2\times 128256\times 4096\approx 1.051\text{B}$；
   - RMSNorm：$2dL\approx 0.26\text{M}$，可忽略；
   - 总计约 $8.836\text{B}$。

2. GQA-8 时，Q 与 O 仍为 $d\times d$，K、V 各为 $d\times(n_{kv}d_k)=4096\times(8\times 128)=4096\times 1024$。单层注意力参数为 $2d^2+2d\cdot 1024\approx 33.55\text{M}+8.39\text{M}=41.94\text{M}$，32 层约 $1.342\text{B}$。总参数约为 $1.342+5.637+1.051\approx 8.030\text{B}$，与 Llama-3 8B 官方约 8.03B 几乎完全吻合——它正是 32 层、32 个 Q 头、8 组 K/V 头、$d_{ff}=14336$、128k 词表的配置。相比 MHA，注意力参数从 2.147B 降到 1.342B，省下约 0.81B。下一章会看到，K/V 头数减少不仅省参数，更关键的是把 KV Cache 与解码时的显存读取量大幅压低。

</details>
