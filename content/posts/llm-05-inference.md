---
category: 人工智能
date: 2026-11-14
draft: false
series: llm
series_order: 5
series_title: 大模型技术导论
tags: [大模型, LLM]
title: 大模型 05 · 推理优化与部署
---

## 本篇你要学会

- 说清自回归生成的两个阶段，以及 KV Cache 为什么能加速、代价是什么。
- 会用 temperature、top-k、top-p 调节采样，并能预判它们的效果。
- 能估算权重、KV Cache 与激活占用的显存，判断一个模型能不能放进显卡。
- 理解 INT8、INT4 量化的直观含义与精度代价。
- 知道 vLLM、llama.cpp 的定位，能读懂 TTFT、TPOT、吞吐这些指标。

## 自回归生成与 KV Cache

上一章讲完对齐，这一章看模型真正跑起来的样子。推理分两个阶段。**预填充（Prefill）**：把整段提示一次送进模型，算出每个位置的 Key 和 Value，并产出第一个 token，这一步计算量大，是算力密集型。**解码（Decode）**：之后每次只生成一个 token，把它接到序列末尾再做一次前向，逐个往外吐，这一步每次只算一个位置，主要受显存带宽限制。

麻烦在于，生成第 $t$ 个 token 时，注意力要和前面所有位置的 Key、Value 打交道。如果不做缓存，每一步都要把前 $t-1$ 个 token 重新过一遍，总计算量是 $O(n^3)$ 级别；有了 KV Cache，每层每个历史位置的 Key 和 Value 只算一次并存下来，新 token 只算自己的 Query、Key、Value，再拿 Query 和缓存的 Key、Value 做注意力。这样每步是 $O(t)$，总计 $O(n^2)$。代价也很直接：缓存占显存，并且随序列长度和并发数线性增长。

$$\text{KV bytes}=2\times L\times H_{kv}\times d_h\times S\times B\times b$$

其中 $L$ 是层数，$H_{kv}$ 是 Key/Value 的头数，$d_h$ 是每个头的维度，$S$ 是序列长度，$B$ 是并发数，$b$ 是每个元素的字节数，开头的 2 表示 Key 和 Value 各存一份。很多新模型用分组查询注意力（Grouped-Query Attention, GQA）让多个 Query 头共享一组 Key/Value 头，$H_{kv}$ 因此比 Query 头数小得多，KV Cache 也就跟着缩小。

```python
# 估算 7B 模型的权重与 KV Cache（按 1024^3 换算成 GiB）
params, layers, kv_heads, head_dim = 7e9, 32, 32, 128
batch, seq, b = 1, 4096, 2            # b=2 表示 bf16

weights = params * b
kv = 2 * layers * kv_heads * head_dim * seq * batch * b
print(f"权重 {weights / 1024**3:.1f} GiB, KV Cache {kv / 1024**3:.2f} GiB")
# 权重 13.0 GiB, KV Cache 2.00 GiB
```

也就是说，7B 模型单条 4K 上下文的请求，KV Cache 约 2 GiB；并发 8 条就是 16 GiB。上下文拉到 32K，单条就要 16 GiB。这也是长上下文服务又贵又难做的原因。

## 解码策略：temperature、top-k 与 top-p

模型每步输出的是词表上的原始打分（logits）。把它变成概率有几种玩法。**温度（Temperature）** 先做一次缩放：

$$p_i=\frac{\exp(z_i/T)}{\sum_j \exp(z_j/T)}$$

$T=1$ 保持原分布；$T<1$ 让高分的词更突出，输出更保守；$T>1$ 把分布压平，输出更多样但更容易跑偏；$T$ 趋近 0 就退化成贪心解码（Greedy Decoding），每次取概率最大的词。

**top-k** 只保留概率最高的 k 个候选再归一化；**top-p**（也称核采样，Nucleus Sampling）按概率从高到低累加，保留累计概率刚达到 p 的最小集合，再归一化。top-k 的候选数固定，top-p 的候选数随分布形状变化，通常更灵活。

拿一组 logits $[2.0, 1.0, 0.5, 0.0]$ 算一算：

| 设置 | 候选 1 | 候选 2 | 候选 3 | 候选 4 |
|---|---|---|---|---|
| 原始 logits | 2.0 | 1.0 | 0.5 | 0.0 |
| $T=0.2$ | 0.993 | 0.007 | 0.001 | 0.000 |
| $T=1.0$ | 0.579 | 0.213 | 0.129 | 0.078 |
| $T=2.0$ | 0.409 | 0.248 | 0.193 | 0.150 |
| top-k=2（$T=1$） | 0.731 | 0.269 | 0 | 0 |
| top-p=0.8（$T=1$） | 0.731 | 0.269 | 0 | 0 |

最后两行结果相同纯属巧合：前两个候选的累计概率是 0.792，刚好超过 0.8。用代码实际采样一下：

```python
import numpy as np

logits = np.array([2.0, 1.0, 0.5, 0.0])   # 四个候选词的打分

def sample(logits, temperature=1.0, top_k=None, top_p=None, seed=0):
    rng = np.random.default_rng(seed)
    p = np.exp((logits - logits.max()) / temperature)
    p /= p.sum()
    if top_k is not None:                 # 只保留概率最高的 k 个
        keep = np.argsort(-p)[:top_k]
        p = np.where(np.isin(np.arange(p.size), keep), p, 0.0)
    if top_p is not None:                 # 保留累计概率刚达到 p 的最小集合
        keep, cum = [], 0.0
        for i in np.argsort(-p):
            keep.append(i)
            cum += p[i]
            if cum >= top_p:
                break
        p = np.where(np.isin(np.arange(p.size), keep), p, 0.0)
    p /= p.sum()
    return int(rng.choice(p.size, p=p))

for T in (0.2, 1.0, 2.0):
    print(f"T={T}:", [sample(logits, T, seed=s) for s in range(10)])
print("top_k=2:", [sample(logits, 1.0, top_k=2, seed=s) for s in range(10)])
print("top_p=0.8:", [sample(logits, 1.0, top_p=0.8, seed=s) for s in range(10)])
```

经验法则：写代码、查事实、做抽取，温度调到 0 到 0.3，必要时只做贪心；写文案、头脑风暴，用 0.8 到 1.0 并配 top-p 0.9 左右；翻译、摘要这类需要稳定的任务，可以用束搜索（Beam Search）或低温度。不要同时把 top-k 和 top-p 都设得很小，候选被砍得太狠，输出会重复、单调。

## 显存估算：权重、KV Cache 与激活

把一次推理的显存拆开看：

$$M_{\text{total}}\approx M_{\text{weights}}+M_{\text{KV}}+M_{\text{activation}}+M_{\text{overhead}}$$

权重最简单：参数量乘每个参数的字节数。

| 精度 | 每参数字节 | 7B 权重 | 70B 权重 |
|---|---|---|---|
| FP16 / BF16 | 2 | 约 14 GB | 约 140 GB |
| INT8 | 1 | 约 7 GB | 约 70 GB |
| INT4 | 0.5 | 约 3.5 GB | 约 35 GB |

激活值在预填充阶段最显眼：注意力分数矩阵与序列长度的平方成正比，提示越长，峰值越高。推理框架常用分块预填充（Chunked Prefill）把长提示切成小块，压低峰值。再加上 CUDA 上下文、框架开销和显存碎片，实际占用通常还要多出一两个 GB。

拿 7B、bf16 举例：权重约 13 GiB，4K 上下文单条请求的 KV 约 2 GiB，两者相加 15 GiB，24 GB 的显卡刚好够单条对话；如果要并发 8 条，KV 变成 16 GiB，总量逼近 29 GiB，就得换 40 GB 以上的卡，或者用 INT8 权重、GQA 更彻底的模型、更短上下文来腾空间。估算时把这几项都列出来，比只看"模型多大"靠谱得多。

## 量化：用更少的比特存权重

量化（Quantization）就是把浮点权重映射成低比特整数。最直观的是对称的绝对值最大量化（Absmax）：取张量里绝对值最大的数，令它对应整数 127，其余按比例缩放：

$$s=\frac{\max_i |x_i|}{127},\qquad q_i=\mathrm{round}(x_i/s),\qquad \hat{x}_i=q_i\cdot s$$

INT8 把每个权重从 2 字节压到 1 字节，显存减半，质量通常接近无损。INT4 再减半，但只有 16 个量化级别，必须配合分组：每 32 或 64 个权重共用一组缩放系数，组越细精度越高，元数据也越多。训练后量化（Post-Training Quantization, PTQ）不重新训练，GPTQ 用少量校准数据逐层最小化量化误差，AWQ 则重点保护那些对输出影响大的"显著权重"。

```python
import numpy as np

x = np.array([0.12, -0.75, 1.50, 0.33], dtype=np.float32)
scale = np.abs(x).max() / 127                # 对称量化，映射到 [-127, 127]
q = np.round(x / scale).astype(np.int8)      # 每个权重只占 1 字节
x_hat = q.astype(np.float32) * scale         # 反量化回浮点
print(q, np.round(x_hat, 3))
print("最大误差:", np.abs(x - x_hat).max().round(3))
```

解码阶段本来就受显存带宽限制，权重越小，每一步要搬的数据越少，速度往往也越快，所以量化同时省显存和提速度。但量化是有损的：INT4 模型在闲聊上常常看不出差别，在数学、代码、长链条推理上更容易掉点，不同量化方法和不同模型之间差异很大。上线前一定要在自己的任务上做对比评测，别只看别人给的分数。llama.cpp 的 GGUF 生态里就有 Q4_K_M、Q5_K_M 等不同档位，名字里的 K 表示采用 k-quant 分组策略。

## 推理框架与吞吐指标

vLLM 面向 GPU 服务，核心是 PagedAttention：把 KV Cache 切成固定大小的块，像操作系统的虚拟内存一样按需分配、用页表管理，大幅减少碎片，并支持连续批处理（Continuous Batching）——每个解码步都能动态加入新请求、移除已完成的请求，让 GPU 不空转。它还提供前缀缓存、张量并行等能力。llama.cpp 则用 C/C++ 实现，主打本地和端侧：读 GGUF 格式，支持 CPU 推理、把部分层卸载到 GPU（CUDA、Metal 等），单机就能跑 7B、13B 的量化模型。更偏向生产的还有 TensorRT-LLM、SGLang 等，Ollama 则是 llama.cpp 之上的封装，方便本地启动。

看服务指标时，别只盯着"每秒多少 token"：

| 指标 | 含义 | 主要受什么影响 |
|---|---|---|
| TTFT | 首 token 延迟 | 提示长度、预填充算力、排队情况 |
| TPOT | 每个输出 token 的耗时 | 权重带宽、批大小、KV 长度 |
| 吞吐 | 每秒所有请求的总 token 数 | 批处理、并行度、硬件 |
| 并发承载 | 同时服务的请求数 | 权重、KV Cache、激活显存 |

举个直觉例子：7B、bf16 的权重约 14 GB，如果显存带宽是 1 TB/s，单条请求每生成一个 token 至少要搬一遍权重，约 14 毫秒，对应每秒约 70 个 token 的上限。批处理能让多条请求共享这一遍权重读取，吞吐随之上去了，但每条请求的延迟可能变长。所以调参要在吞吐和延迟之间取舍：聊天场景看 TTFT 和 TPOT，离线批处理看总吞吐。分块预填充、前缀缓存、合理设置最大并发，都是常见的优化手段。

## 常见的坑

- **以为 KV Cache 只有好处**：它省了重复计算，却把显存变成随序列长度和并发线性增长的负担。长上下文服务要先算 KV 账。
- **把温度设为 0 还配 top-p**：温度趋近 0 时分布已经退化成 one-hot，top-p 基本不起作用；不同框架对参数组合的处理也有细微差别。
- **top-k 和 top-p 都设得很小**：候选太少，输出会重复、卡壳。通常只重点调一个，另一个作为保险。
- **显存只算权重**：忘了 KV Cache 和激活值，本地能跑起来，一上线加并发就 OOM。
- **量化完不做评测**：4-bit 在数学和代码上掉点明显，方法之间差异也大。用自己任务的评测集对比再决定。
- **把吞吐当延迟**：高并发把总吞吐拉上去，单条请求的响应可能更慢。两个指标要分开看、分开优化。

## 小结

- 推理分预填充和解码两个阶段；KV Cache 避免重复计算历史 token 的 Key、Value，代价是显存。
- temperature 调分布的平坦度，top-k 与 top-p 截断候选；事实任务用低温，创作任务适当高温。
- 显存约等于权重、KV Cache、激活与框架开销之和；KV 与层数、KV 头数、序列长度、并发数成正比。
- 量化用更少比特存权重，INT8 接近无损，INT4 要按任务评估；vLLM 强在 GPU 高并发，llama.cpp 强在本地部署。
- TTFT、TPOT、吞吐、显存要一起看，按场景取舍。

## 动手练习

1. 把 KV 计算器里的 `kv_heads` 从 32 改成 8（模拟 GQA），上下文设为 32K、并发设为 4，看看省下多少显存。提示：KV 与 `kv_heads` 成正比。
2. 用采样代码分别以 $T=0.5$ 和 $T=1.5$ 各采样 100 次，统计四个候选的出现次数，和表里的概率对照。提示：固定 seed 只保证结果可复现，不保证与理论频率完全一致。
3. 对一组随机数分别做 INT8 和"每 32 个数一组"的 INT4 量化，比较平均误差与最大误差。提示：分组越细误差越小，但每组都要存缩放系数。

下一章是最后一章，把模型接到真实系统里：向量检索、RAG 流水线、工具调用与 Agent 循环，以及怎么写出可靠的提示词。
