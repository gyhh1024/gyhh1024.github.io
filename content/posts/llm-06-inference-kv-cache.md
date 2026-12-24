---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 6
series_title: 大模型
tags: [大模型, LLM, 对齐, 推理优化]
title: 大模型 06 · 推理、KV Cache 与量化优化
summary: 学完你能用 KV 账本估一张 GPU 能并发多少条请求，算清量化、采样与投机解码的收益，排查长上下文 OOM 与吞吐瓶颈，并在面试里讲清 PagedAttention 与连续批处理。
---

## 本章目标与前置知识

训练完成只是账单的开始：同一个 7B 模型，单请求长上下文时可能每秒只吐几十个 token，批量服务时吞吐却能翻十倍；有人用 INT4 把权重压到 3.5 GB，却换来更慢的矩阵乘和掉点；有人在 32k 上下文上 OOM，其实不是权重太大，而是 KV Cache 爆了。推理优化的第一步，是分清**算力/带宽**与**容量/碎片**两本账：prefill 决定首 token 有多快，decode 决定后续每个 token 有多贵，KV Cache 与量化决定一张卡能同时装下多少请求。

完成本章学习后，你应该能够：

- **判断服务卡在哪**：用算术强度区分 prefill 的算力瓶颈与 decode 的带宽瓶颈，估算 TTFT、TPOT 与端到端延迟。
- **算清 KV 账本**：用 `2 × L × n_kv × d_head × S × B × b` 手算 MHA/GQA/MQA 在 4k/8k、不同 batch 与精度下的占用与并发上限。
- **选对量化方案**：说清对称/非对称、per-tensor/per-channel/per-group 的误差与开销，比较 INT8、INT4、FP8，知道 GPTQ/AWQ/KV 量化各自在换什么。
- **调对解码参数**：理解温度、top-k、top-p、beam 对分布与任务的影响，能给开放对话和结构化输出分别配参数。
- **估算投机解码与 PagedAttention 收益**：接受率与 γ 怎么决定加速比，块表、写时复制与连续批处理如何消除碎片与排队。
- **做容量规划与排错**：给定 SLO、模型与卡型，算出并发与副本数；遇到长上下文 OOM、TPOT 抖动、量化掉点时知道先查哪里。

**前置知识**：第 2 章的注意力计算量、第 3 章的 KV Cache 与 MHA/GQA/MLA 结构、第 5 章的显存账本；了解矩阵乘 FLOP 计数与 GPU 显存层级即可。本章把第 3 章的结构演进落到可估算的字节账本与部署决策上。

## 程序员视角：这章用在哪

**第一类场景是把开源模型部署成服务。** 你要在 24 GB 或 80 GB 卡上跑 7B/13B/32B，决定用 vLLM、SGLang、TGI 还是 `llama.cpp`/Ollama，配量化格式、上下文长度、并发上限与 SLO。最容易踩的坑不是模型不会用，而是把权重账当成全部：7B fp16 权重 13.5 GB 看似 24 GB 卡绰绰有余，但 8k 上下文、batch 16 的 MHA 光 KV 就要 32 GiB，直接 OOM。用本章的 KV 账本先估一遍，再决定 GQA、KV 量化、限制 `max_model_len` 还是加卡。

**第二类场景是 RAG、长上下文与 Agent 的成本和延迟。** 检索塞进 8k～32k 上下文后，TTFT 变长、KV 占用大涨、每个 token 的解码都变慢；多轮 Agent 还会重复同一段 system prompt，前缀缓存能省掉重复 prefill。量化与批处理能降本，但会动质量与 TPOT；你需要能读懂“首 token 延迟、每 token 延迟、吞吐、goodput”四类指标，并用真实流量分布压测，而不是只测短问答。

**第三类场景是选型、面试与排错。** “7B 在 80 GB 卡上能并发多少条 4k”“INT4 权重为什么 decode 变快、prefill 不一定”“GQA 与 KV 量化叠加是多少倍”“投机解码为什么 batch 大了不赚”“PagedAttention 解决什么问题”都是高频题。线上排错则常见：权重不大却 OOM、GPU 利用率低、长 prompt 一来其他请求 TPOT 暴涨、量化后困惑度正常但代码掉点、投机解码没有加速。

**可以先跳过什么？** Roofline 与算术强度的完整推导、仿射量化与 Hessian 补偿的代数、AWQ 缩放的推导、投机解码的分布不变性证明；先记住“账本怎么算、参数往哪调、出问题查哪里”，需要压测或面试深挖时再点开折叠块。

- **部署工具链**：在线服务常用 vLLM、SGLang、TensorRT-LLM、TGI；本地/边缘用 `llama.cpp`、Ollama、LM Studio 与 GGUF；量化生态包括 GPTQ、AWQ、bitsandbytes、FP8。
- **容量与成本**：用 `2×L×n_kv×d_head×S×B×b` 算 KV 与并发，再把权重、激活、碎片和利用率算进成本。
- **调参抓手**：`max_model_len`、并发上限、KV 精度、`chunked_prefill`、前缀缓存、温度/top-p、投机解码开关。
- **面试关联**：prefill/decode 瓶颈、GQA、KV 量化、GPTQ/AWQ、投机解码、PagedAttention 与连续批处理。

## 自回归推理：prefill 与 decode 两本账

生成是逐 token 进行的，但推理并不是“每步都做同样的事”。一次请求分为两个阶段：

| 维度 | Prefill（预填充） | Decode（解码） |
| --- | --- | --- |
| 输入 | 整个 prompt 的 P 个 token | 上一步新生成的 1 个 token |
| 并行度 | 沿序列维并行，一次前向算完 | 每步只能算 1 个 token（自回归依赖） |
| 主要算子 | 大矩阵乘（GEMM）、注意力 | 矩阵向量乘（GEMV）、读 KV |
| 算术强度 | 高，随 P 增大 | 低，主要被权重与 KV 字节拖住 |
| 瓶颈 | 算力（长 prompt 时注意力 O(P²) 也显著） | 显存带宽与容量 |
| 对应指标 | TTFT（首 token 延迟） | TPOT（每输出 token 时间） |

**Prefill 是算力受限的**。以 7B 模型（`N=6.74B`）、prompt 长度 `P=2048` 为例：线性层与 MLP 约 `2NP ≈ 27.6 TFLOP`，注意力部分约 `4LP²d ≈ 2.2 TFLOP`，合计约 30 TFLOP；权重只从显存读一次（fp16 约 13.48 GB），算术强度约 `30e12 / 13.48e9 ≈ 2,200 FLOP/B`。以 A100 级 312 TFLOP/s、2 TB/s 估算，脊点约 `312/2 ≈ 156 FLOP/B`，prefill 远在脊点右侧，理想算力时间约 `30/312 ≈ 0.1 s`。**权重被 P 个 token 复用**，所以 prompt 越长、batch 越大，算力越值得压榨。注意这是理想值，实际还要乘 kernel 效率、调度与通信损耗。

**Decode 是带宽受限的**。每生成一个 token，都要把全部权重和该序列的历史 KV 读一遍。设单序列在上下文 S 下的 KV 字节数为 `M_KV`，批大小为 B，则一次 decode 的算术强度近似为：

$$
I_{\text{decode}}(B)\approx\frac{2BN}{2N+B\,M_{\text{KV}}}=\frac{B}{1+B\,M_{\text{KV}}/(2N)}
$$

其中 `2N` 是权重的字节数（fp16）。代入 7B、`S=4096`：MHA 的 `M_KV=2.15 GB` 时，`B=1` 得 `I≈0.86`，`B=8` 约 3.5，`B=32` 约 5.2；换成 GQA-8（`M_KV≈0.54 GB`）后 `B=32` 约 14——**离 156 的脊点仍差一个数量级**。这意味着 decode 阶段即使把算力翻倍，速度也几乎不动；真正有效的是减少字节（量化、GQA、缩短上下文）或增大 batch 复用权重。

**代入数字**（按 2 TB/s 带宽、权重 13.48 GB、KV 2.15 GB/序列@4k；GQA-8 为 0.54 GB/序列）：

| 场景 | 每步读取 | 单步时间 | 输出速度 | 算术强度 |
| --- | --- | --- | --- | --- |
| B=1，MHA@4k | 15.63 GB | 约 7.8 ms | 约 128 tok/s | 0.86 |
| B=1，GQA-8@4k | 14.02 GB | 约 7.0 ms | 约 143 tok/s | 0.96 |
| B=8，MHA@4k | 30.66 GB | 约 15.3 ms | 约 522 tok/s（聚合） | 3.52 |
| B=32，GQA-8@4k | 30.66 GB | 约 15.3 ms | 约 2,090 tok/s（聚合） | 14.1 |

这些是**理想带宽上限**，实际还要乘上 kernel 效率、调度与通信损耗。但它已经给出三条工程结论：第一，**batch 是吞吐的主要杠杆**，因为权重被复用；第二，长上下文会通过 KV 把 decode 拖慢，GQA 与 KV 量化直接改善这一点；第三，端到端延迟可写成 `TTFT + (N_out - 1) × TPOT`，长 prompt 与长回答要分别优化，不能只看“总吞吐”。整体链路与 Roofline 位置见图 6-1。

```svg
<!-- caption: 图 6-1：prefill/decode 两阶段与 Roofline 视角——prefill 撞算力屋顶，decode 卡在带宽斜坡 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-6-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-6-1-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="784" height="344" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="30" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">自回归推理两阶段：prefill 并行算 prompt，decode 逐 token 读权重与 KV</text>

  <rect x="24" y="42" width="142" height="74" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="95" y="63" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">Prompt 输入</text>
  <text x="95" y="81" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">P 个 token</text>
  <text x="95" y="98" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">如 P = 2048</text>

  <line x1="168" y1="79" x2="194" y2="79" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-6-1)"/>

  <rect x="198" y="42" width="246" height="74" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="321" y="62" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">① Prefill 预填充</text>
  <text x="321" y="80" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">一次并行前向处理 P 个 token</text>
  <text x="321" y="97" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">GEMM 密集；权重读 1 次、复用 P 次</text>
  <text x="321" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)">产出首 token 与 KV Cache → 算力受限</text>

  <line x1="446" y1="79" x2="472" y2="79" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#arr-6-1-a)"/>

  <rect x="476" y="42" width="300" height="74" rx="8" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="626" y="62" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">② Decode 解码循环（每步 1 token）</text>
  <text x="626" y="80" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">读全部权重 + 历史 KV；写回新 KV</text>
  <text x="626" y="97" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">GEMV 访存为主；batch 复用权重</text>
  <text x="626" y="111" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TTFT 之后按 TPOT 逐步推进 → 带宽受限</text>

  <text x="128" y="134" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TTFT ≈ prefill 时间 + 排队</text>
  <text x="626" y="134" text-anchor="middle" font-size="10" fill="var(--svg-muted)">TPOT ≈ decode 单步时间；总延迟 = TTFT + (N_out − 1)·TPOT</text>

  <!-- Roofline panel -->
  <rect x="24" y="146" width="752" height="192" rx="9" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.1"/>
  <text x="40" y="166" font-size="11" font-weight="700" fill="var(--svg-ink)">Roofline 视角（7B、A100 级：峰值 312 TFLOP/s，带宽 2 TB/s，脊点 156 FLOP/B）</text>

  <!-- axes: x 90..740, y 190..320 -->
  <rect x="90" y="190" width="650" height="130" fill="var(--svg-bg)" opacity="0.35"/>
  <line x1="90" y1="320" x2="746" y2="320" stroke="var(--svg-ink)" stroke-width="1.3"/>
  <line x1="90" y1="320" x2="90" y2="188" stroke="var(--svg-ink)" stroke-width="1.3"/>

  <!-- roof and slope: slope (90,307) -> (495,200) -> (740,200) -->
  <polyline points="90,307 495,200 740,200" fill="none" stroke="var(--svg-accent)" stroke-width="2.6" stroke-linejoin="round"/>
  <line x1="495" y1="200" x2="495" y2="320" stroke="var(--svg-rose)" stroke-width="1" stroke-dasharray="4 3"/>
  <text x="499" y="313" font-size="10" fill="var(--svg-rose)">脊点 156</text>
  <text x="250" y="236" font-size="10.5" fill="var(--svg-accent)" transform="rotate(-19 250 236)">带宽斜坡：P = I × 2 TB/s</text>
  <text x="676" y="193" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">算力屋顶 312 TFLOP/s</text>

  <!-- prefill point: (682,200) -->
  <circle cx="682" cy="200" r="5.5" fill="var(--svg-green)" stroke="var(--svg-bg)" stroke-width="1.4"/>
  <text x="678" y="184" text-anchor="end" font-size="10.5" font-weight="600" fill="var(--svg-green)">prefill P=2048：I≈2200，撞屋顶</text>

  <!-- decode point: (227,271) -->
  <circle cx="227" cy="271" r="5.5" fill="var(--svg-amber)" stroke="var(--svg-bg)" stroke-width="1.4"/>
  <text x="238" y="266" font-size="10.5" font-weight="600" fill="var(--svg-amber)">decode B=8@4k：I≈3.5 → 有效算力仅约 7 TFLOP/s</text>

  <!-- tick labels -->
  <text x="90" y="335" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-muted)">0.5</text>
  <text x="227" y="335" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-amber)">3.5</text>
  <text x="495" y="335" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-rose)">156</text>
  <text x="682" y="335" text-anchor="middle" font-size="10" font-family="monospace" fill="var(--svg-green)">2200</text>
  <text x="415" y="352" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">算术强度 I（FLOP/Byte，对数刻度）</text>
  <text x="20" y="250" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)" transform="rotate(-90 20 250)">有效算力 (TFLOP/s)</text>
</svg>
```

<details>
<summary>数学推导（可选看）：算术强度、Roofline 脊点与两阶段 FLOPs</summary>

#### 算术强度与脊点

算术强度定义为 `I = FLOPs / Bytes`。机器峰值算力 `Peak`（FLOP/s）与显存带宽 `BW`（B/s）决定脊点 `I_roof = Peak / BW`：

$$
I_{\text{roof}}=\frac{\text{Peak}}{\text{BW}},\qquad I<I_{\text{roof}}\ \Rightarrow\ \text{memory-bound},\qquad I>I_{\text{roof}}\ \Rightarrow\ \text{compute-bound}
$$

对 A100 级 `Peak≈312 TFLOP/s`、`BW≈2 TB/s`，`I_roof≈156 FLOP/B`。prefill 的强度约 2,200，远离脊点，属于算力受限（compute-bound）；decode 的强度在 1～15 之间，远低于脊点，属于带宽受限（memory-bound）。

#### Prefill 的 FLOPs

线性层与 MLP 对 `P` 个 token 的前向 FLOPs 约 `2NP`（矩阵乘 `y=Wx` 的乘加各算一次）。注意力的 QKᵀ 与 AV 两次矩阵乘约 `4LP²d`（`d` 为模型宽度，`L` 为层数，按全部头合并计）。7B、`P=2048`：

$$
\text{FLOPs}_{\text{prefill}}\approx 2NP+4LP^2d \approx 27.6+2.2=29.8\ \text{TFLOP}
$$

权重字节数为 `2N`（fp16），只读一次，因此 `I≈29.8e12/13.48e9≈2,210 FLOP/B`；理想时间 `29.8e12/312e12≈0.096 s`。

#### Decode 的算术强度

批大小 B 时，每步生成 B 个 token，需要的乘加约 `2BN` FLOPs，需要读取权重 `2N` 字节与 B 条序列的 KV `B·M_KV` 字节（忽略激活与临时缓冲）：

$$
I_{\text{decode}}(B)=\frac{2BN}{2N+B M_{\text{KV}}}=\frac{B}{1+B M_{\text{KV}}/(2N)}
$$

代入 7B（`2N=13.48 GB`）、`M_KV=2.15 GB`：`B=1` 得 0.86，`B=8` 得 3.52，`B=32` 得 5.24；当 B 很大时 `I` 渐近于 `2N/M_KV≈6.3`。对 GQA-8（`M_KV≈0.54 GB`），`B=32` 得约 14.1，渐近约 25。两种情况都远低于 156，这就是“decode 再堆算力也没用”的数学解释。

#### 时间与延迟分解

读取字节 `Bytes(B)=2N+B M_KV`，单步时间约为 `Bytes(B)/BW`；理想聚合输出速度 `B·BW/Bytes(B)`。端到端：

$$
T_{\text{total}}\approx \mathrm{TTFT}+(N_{\text{out}}-1)\cdot \mathrm{TPOT}
$$

其中 TTFT 由 prefill 时间与排队组成，TPOT 由 decode 单步与调度组成。长 prompt 主要抬 TTFT，长回答与 KV 增长主要抬 TPOT。

</details>

## KV Cache：公式、手算与并发容量

自回归生成第 t 个 token 时，需要前面所有 token 的 Key 与 Value。若每步重算，复杂度会从 `O(S)` 退化为 `O(S²)`；**KV Cache** 把每层、每个历史 token 的 K/V 存下来，decode 时只算新 token 的 Q、K、V，再与缓存拼接。它用显存换计算，是长上下文推理的基石，也是 OOM 的头号原因。

对解码器模型，KV Cache 的总字节数为：

$$
M_{\text{KV}}=2\times L\times n_{\text{kv}}\times d_{\text{head}}\times S\times B\times b
$$

其中 `L` 是层数，`n_kv` 是 K/V 头数，`d_head` 是每头维度；`2` 表示 K 与 V 各一份；`S` 为上下文长度，`B` 为 batch，`b` 为每元素字节数（fp16 为 2）。**MHA、GQA、MQA 的唯一区别就在 `n_kv`**：MHA 有 `n_kv=n_heads`；GQA 把 `n_heads` 个查询头分成 `n_kv` 组共享 K/V；MQA 取 `n_kv=1`。

**手算 Llama-2-7B**（`L=32`、`n_heads=32`、`d_head=128`、fp16）：

- 每个 token 每层：`2×32×128×2 = 16 KiB`；32 层合计 **512 KiB/token**；4k 上下文为 **2 GiB/序列**，8k 为 4 GiB；batch=8、4k 时为 16 GiB。
- 若改成 **GQA-8**（`n_kv=8`）：每 token 降到 128 KiB，4k 仅 **0.5 GiB/序列**，是 MHA 的四分之一；MQA（`n_kv=1`）则只有 16 KiB/token、4k 约 64 MiB。
- **Llama-3-8B**（`L=32`、`n_kv=8`、`d_head=128`）同样是 128 KiB/token，但其 8k 上下文正好是 1 GiB/序列。

**并发容量算例**：一张 80 GiB 卡（为便于心算，把标称 80 GB 卡近似为 80 GiB，真实可用显存略小），7B 权重 fp16 占 12.56 GiB，运行时开销按 8 GiB 预留，KV 预算为 `80-12.56-8=59.4 GiB`。按每条 4k 序列计：

| 配置 | 每序列 KV | 可并发 4k 序列 |
| --- | --- | --- |
| MHA fp16 | 2.00 GiB | 29 条 |
| GQA-8 fp16 | 0.50 GiB | 118 条 |
| MHA + INT8 KV | 1.00 GiB | 59 条 |
| GQA-8 + INT8 KV | 0.25 GiB | 237 条 |

**GQA 与 KV 量化是并发数的两个乘数**：GQA-8 直接乘以 4，INT8 KV 再乘以 2，合起来把并发从 29 条推到 237 条。代价是模型质量与实现复杂度：GQA 需要在训练时就确定头数，不能临时改；KV 量化通常按 token 或按通道计算尺度，能省一半缓存，但对长上下文与注意力 logits 敏感，必须用目标任务验证。其他路线包括滑动窗口注意力（只保留最近 W 个 token 的 KV，旧信息依赖位置编码与模型能力）、MLA 这类把 KV 压到低维潜向量的结构，以及前缀缓存（相同 system prompt 的 KV 只算一次）。

<details>
<summary>数学推导（可选看）：KV 公式的来历、共享比与并发上限</summary>

#### 逐 token、逐层的字节数

对一层解码器，每个历史 token 要保存 `n_kv` 个头的 K 与 V，每头维度 `d_head`，每个元素 `b` 字节，因此每 token 每层：

$$
m_{\text{layer}}=2\times n_{\text{kv}}\times d_{\text{head}}\times b
$$

`L` 层、`S` 个 token 的单条序列为 `L×m_layer×S`；再乘 batch `B`，即得主公式。7B MHA：`2×32×128×2=16,384 B=16 KiB/token/layer`；32 层为 `512 KiB/token`；`S=4096` 为 `2 GiB`。

#### 共享比

设查询头数为 `n_heads`，KV 头数为 `n_kv`，则 KV 占用相对 MHA 的比例为 `n_kv/n_heads`。GQA-8 对 32 个查询头即 `8/32=1/4`；MQA 即 `1/32`。每 token 字节数分别为 `512 KiB`、`128 KiB`、`16 KiB`。注意查询头数不变，所以注意力的计算量不变，省的只是 KV 的存储与读取。

#### 并发上限

给定 KV 预算 `M_budget`（显存总量减权重、运行时开销与安全余量），单条序列占用 `M_seq`，则并发上限约为：

$$
N_{\text{seq}}=\left\lfloor \frac{M_{\text{budget}}}{M_{\text{seq}}}\right\rfloor,\qquad M_{\text{seq}}=2L n_{\text{kv}}d_{\text{head}}S b
$$

7B、80 GiB、4k：`M_budget=59.4 GiB`；MHA `M_seq=2.0 GiB` 得 29；GQA-8 `M_seq=0.5 GiB` 得 118；INT8 KV（`b=1`）再各乘 2，得 59 与 237。这些是**容量上限**，不是吞吐承诺：并发越高，batch 越大，单步读取与计算增加，TPOT 也会上升。实际压测要把 `batch × 上下文` 的 KV 与运行时开销一起计入，并给碎片与峰值留余量（常见 5%～10%）。

#### 前缀缓存能省多少

若多条请求共享长度为 `P_shared` 的前缀，且缓存命中，则这部分 KV 与 prefill 计算可复用；对 N 条请求、总前缀相同的情况，节省的 KV 为 `(N-1)×M_shared`，prefill 也相应减少。但缓存键必须包含模型、模板、精度与位置信息，任何一项变化都要失效。

</details>

## 量化数学：尺度、零点、粒度与浮点格式

量化的本质是把浮点数映射到有限个整数格点。最常用的是**仿射量化**：

$$
q=\operatorname{clip}\left(\operatorname{round}\left(\frac{x}{s}\right)+z,\;0,\;2^{b}-1\right),\qquad \hat{x}=s\,(q-z)
$$

`s` 是尺度（scale），`z` 是零点（zero-point），`b` 是位宽。**非对称**量化用数据的最小/最大值定尺度与零点，把实数 0 对齐到某个整数：

$$
s=\frac{x_{\max}-x_{\min}}{2^{b}-1},\qquad z=\operatorname{round}\left(-\frac{x_{\min}}{s}\right)
$$

**对称**量化强制 `z=0`，用最大绝对值定尺度，整数区间取 `[-2^{b-1}, 2^{b-1}-1]`，即 `s = max|x| / (2^{b-1}-1)`。

**手算**：设权重范围 `[-0.12,0.10]`，用 4-bit 非对称：`s=0.22/15≈0.014667`，`z=round(0.12/0.014667)=8`。对 `x=-0.05`：`q=round(-3.409+8)=5`，`x̂=0.014667×(5-8)=-0.044`，误差 `+0.006`；对 `x=0.10`：`q=15`，`x̂=0.10267`，误差 `+0.00267`。若改用 4-bit 对称：`s=0.12/7≈0.017143`，`x=0.10` 时 `q=6`、`x̂=0.10286`，误差略大。非对称多用一个零点位，但对偏斜分布更省；对称实现简单、适合权重。

**粒度决定误差上限**：

- **per-tensor**：整个张量一个 `s`，实现最省，但一个离群值会把所有小值挤到很少的格点；
- **per-channel**（权重按输出通道、激活按 token）：每行/每 token 一个 `s`，显著降低离群影响；
- **per-group**：每 `g` 个权重一个 `s`（如 `g=128`），更细，但引入额外尺度开销：fp16 的 `s` 与 `z` 共 32 bit，摊到 128 个权重是 `0.25` bit/参数，4-bit 实际约 4.25 bit/参数；7B 权重从 3.37 GB 增到约 3.58 GB。

**INT8 / INT4 与 FP8 的取舍**：

- **INT8**：W8A8 需要权重与激活都量化；激活常有离群通道，直接 per-tensor 会崩。**SmoothQuant** 把激活的离群幅度按通道“迁移”到权重，再分别做 per-token 激活量化与 per-channel 权重量化。
- **INT4**：权重 4-bit、激活仍 fp16（W4A16）主要省显存与带宽，配合 GPTQ/AWQ 可在很多模型上保持可用质量；3-bit 与 2-bit 掉点明显，需要更激进的算法或接受能力损失。注意低比特权重在 prefill 的算力受限阶段收益有限，主要收益在 decode 与容量。
- **FP8**：E4M3 有 4 位指数、3 位尾数，动态范围到约 448；E5M2 有 5 位指数、2 位尾数，范围到约 57344，常用于梯度。FP8 的指数位比 INT8 多，天然更能容纳离群值，配合块级缩放（如权重 `128×128` 块、激活 `1×128` 块各用一个 fp32 尺度）可在 Hopper 及更新架构上做接近无损的推理与训练。它需要硬件支持，且不同框架对 block scale 的布局与 kernel 支持不一。

<details>
<summary>数学推导（可选看）：对称/非对称误差、粒度开销与 SmoothQuant 等价变换</summary>

#### 对称量化的尺度

对称量化把 `[-max|x|, max|x|]` 映射到 `[-(2^{b-1}-1), 2^{b-1}-1]`，零点为 0：

$$
s=\frac{\max|x|}{2^{b-1}-1},\qquad q=\operatorname{clip}\left(\operatorname{round}\left(\frac{x}{s}\right),\;-(2^{b-1}-1),\;2^{b-1}-1\right),\qquad \hat{x}=s q
$$

4-bit 时 `2^{b-1}-1=7`。权重范围 `[-0.12,0.10]`：`s=0.12/7≈0.017143`；`x=0.10` 得 `q=round(5.833)=6`，`x̂=0.10286`，误差 `+0.00286`。非对称在 `x=0.10` 的误差为 `+0.00267`，略小；但它要多存一个零点 `z`（通常 4～8 bit），且反量化多一次减法。

#### 量化误差的上界

对非对称 `b`-bit，相邻格点间距为 `s=(x_max-x_min)/(2^b-1)`，舍入误差的绝对值至多 `s/2`（截断到端点时另算）。所以“粒度越细、`s` 越小、误差上界越小”。per-tensor 的 `s` 由全局最大/最小决定，一旦有离群值，主体权重的 `s` 被拉大，误差上界随之变大；per-channel/per-group 把 `s` 分到局部，主体权重的 `s` 更小。

#### per-group 的额外位宽

每组 `g` 个权重共享一个 fp16 尺度与一个 fp16 零点（共 32 bit），摊到每个权重为 `32/g` bit；`g=128` 时 `0.25` bit/参数，所以名义 4-bit 实际约 4.25 bit/参数。若只用对称量化（无零点），开销为 `16/g` bit/参数，`g=128` 时为 0.125 bit。尺度越细越准，但尺度数量增多、kernel 开销与访存也增加；128 是常见折中。

#### SmoothQuant 的等价变换

激活的离群通道按通道缩放：取对角矩阵 `S=diag(s_j)`，做

$$
Y=(X S^{-1})(S W)
$$

这是恒等变换（`S^{-1}S=I`），但把激活的离群幅度迁移到了权重上：`s_j` 大时 `X` 被压小、`W` 被放大。取

$$
s_j=\frac{(\max|X_j|)^{\alpha}}{(\max|W_j|)^{1-\alpha}},\qquad \alpha\approx 0.5
$$

再对 `X S^{-1}` 做 per-token 动态 INT8 量化、对 `S W` 做 per-channel 权重 INT8 量化。`α` 是迁移强度：`α=1` 把离群全搬到权重，`α=0` 相当于不搬；工程上会在校准集上搜索 `α` 并做精度回归。

</details>

## GPTQ、AWQ 与 KV 量化

**GPTQ** 是逐层重建式后训练量化：对某层的权重 `W` 与校准输入 `X`，最小化输出误差

$$
\min_{\hat{W}}\;\lVert WX-\hat{W}X\rVert_2^2
$$

它利用 Hessian 近似 `H=2XX^T`，把权重按列逐列量化，并用 `H^{-1}` 把当前列的量化误差补偿到尚未量化的列上（`w_{:,j>q} ← w_{:,j>q} - e · H^{-1}_{q,j>q}/H^{-1}_{q,q}`）。这样一步量化带来的误差会被后续权重“吸收”。工程上要准备校准集（几百条代表性文本）、设置 group size（常见 128）与是否启用 `desc_act`（按激活幅度排序列）；4-bit 在多数模型上接近原精度，3-bit 开始明显退化。优点是推理 kernel 成熟、吞吐好；风险是校准集与真实流量分布不一致时会过拟合，离群通道也可能被量化噪声伤到。

**AWQ** 走的是“激活感知的缩放”路线：不靠反向传播，而是观察激活幅度，保护约 1% 的显著通道。它先统计每通道激活的平均幅度，取缩放系数 `s_j=(mean|X_j|)^α`，对权重与激活做等价变换 `W'=W·diag(s)`、`X'=X·diag(s)^{-1}`，再在小校准集上搜索 `α`，然后对 `W'` 做逐组 INT4 量化。因为只是缩放，不需要重建与 Hessian，实现简单、对校准集不敏感；最终也是 W4A16。经验上 GPTQ 与 AWQ 在 4-bit 下互有胜负，取决于模型、校准数据与评测任务；与其迷信某个名字，不如固定流程做**量化后回归评测**（通用、领域、长上下文、代码）。

| 方法 | 位宽 | 校准 | 核心思想 | 典型用途 |
| --- | --- | --- | --- | --- |
| LLM.int8() | W8A8 | 少量 | 离群特征保留 fp16，其余 INT8 | 早期 W8A8 推理 |
| SmoothQuant | W8A8 | 校准 | 通道缩放把激活离群迁移到权重 | 通用 8-bit 服务 |
| GPTQ | W4A16 | 数百条 | Hessian 误差补偿逐列重建 | 4-bit GPU 推理 |
| AWQ | W4A16 | 小校准集 | 激活感知缩放保护显著通道 | 4-bit GPU 部署 |
| FP8 | W8A8 / 块缩放 | 校准 | E4M3/E5M2 + 块尺度 | 新架构训练/推理 |

**KV 量化**是另一条独立的账：KV 随上下文线性增长，而权重固定。把 KV 从 fp16 降到 INT8/FP8，容量与带宽都减半；按 token 动态定尺度通常比 per-tensor 更稳。它直接影响长上下文的质量与并发：一个 2 GiB 的 4k 序列降到 1 GiB，80 GiB 卡上并发近乎翻倍。实践原则：**先确认模型是否对 KV 量化敏感，再决定是否开启；用长上下文与需要精确记忆的任务做回归，不能只看短问答的困惑度。**

<details>
<summary>数学推导（可选看）：逐层重建、Hessian 误差补偿与 AWQ 缩放</summary>

#### 逐层重建目标

量化一层权重后，希望该层输出误差最小：

$$
\min_{\hat{W}}\;\lVert WX-\hat{W}X\rVert_2^2
$$

把 `W` 按列展开，逐列量化；设当前量化第 q 列产生误差 `e = (w_q - ŵ_q)`，则 `WX` 的误差为 `e x_q`。若把剩余列做调整 `δ`，使 `δ X ≈ -e x_q`，则总误差可被抵消。

#### Hessian 与补偿

`L = ||(W-Ŵ)X||²` 对 `W` 的二阶近似为 `H = 2XX^T`。对二次型做拉格朗日优化，可得第 q 列量化后，后续列的最优补偿为：

$$
w_{:,j>q}\leftarrow w_{:,j>q}-e\cdot\frac{(H^{-1})_{q,j>q}}{(H^{-1})_{q,q}}
$$

直观上，`H^{-1}` 中与 q 列相关性强的列会被多补偿；`H` 不可逆或病态时，需要加阻尼 `λI`（`H+λI`）。GPTQ 逐列重复“量化—补偿”，直到整层完成；`desc_act` 会按激活幅度重排序列，让影响大的列先处理，通常更准但更慢。

#### AWQ 的缩放

AWQ 不求解重建，而是保护显著通道。激活按通道的幅度为 `X_j`，取：

$$
s_j=(\mathrm{mean}|X_j|)^{\alpha},\qquad W'=W\cdot\mathrm{diag}(s),\qquad X'=X\cdot\mathrm{diag}(s)^{-1}
$$

因为 `W'X'=WX`，输出不变；但权重被放大后，某些通道的量化相对误差变小。`α` 在 0～1 之间搜索，常见 0.5 左右；搜索目标通常是量化后输出的误差或困惑度。它比 GPTQ 简单，但只做缩放，对极端离群与非常敏感的层未必够，仍要配合回归评测。

#### KV 量化的尺度

按 token 对 K 的每个通道动态计算 absmax：`s_{t,j}=max|K_{t,j}|/(2^{b-1}-1)`，`q=round(K_{t,j}/s_{t,j})`；解码时 `K̂=s·q`。按 token 定尺度能适应不同位置的幅度，比 per-tensor 稳；代价是每 token 多存一个小尺度，且反量化有额外开销。KV 量化对长上下文与精确检索类任务更敏感，必须单独回归。

</details>

## 解码策略：温度、top-k、top-p 与 beam

模型每步输出 logits `z ∈ R^V`，采样前依次经过温度、惩罚与截断。**温度**缩放 logits 后再 softmax：

$$
p_i=\frac{\exp(z_i/T)}{\sum_j \exp(z_j/T)}
$$

`T=1` 保持原分布；`T<1` 让分布更尖（更确定、更保守）；`T>1` 让分布更平（更多样、也更容易跑偏）；`T→0` 退化为贪心。**top-k** 只保留概率最高的 `k` 个 token 并重新归一化；**top-p（nucleus）** 保留累计概率首次达到 `p` 的最小集合；二者常与温度串联使用：先除以 `T`，再 top-k，再 top-p，最后采样。**重复惩罚**（presence/frequency penalty）通常在 softmax 前对已出现 token 的 logit 做减法。

**手算分布**：logits `=[2.0,1.0,0.5,0.0]`。

| 策略 | 结果分布 | 说明 |
| --- | --- | --- |
| T=1 | [0.5793, 0.2131, 0.1293, 0.0784] | 原始 softmax |
| T=0.5 | [0.8310, 0.1125, 0.0414, 0.0152] | 更尖，top-1 更稳 |
| T=2 | [0.4087, 0.2479, 0.1931, 0.1504] | 更平，尾部更易被采到 |
| top-k=2 | [0.7311, 0.2689, 0, 0] | 只留前两名，重归一化 |
| top-p=0.9 | [0.6285, 0.2312, 0.1402, 0] | 前 3 项累计 0.9216 ≥ 0.9，截断后重归一化 |

**贪心与 beam search** 适合答案唯一、可自动判分的任务（翻译、抽取、代码修复），但开放对话里容易重复、乏味、陷入局部最优。**Beam search** 维护 B 条候选，按对数概率之和（或长度归一化后的分数）扩展；它优化的是“最可能的序列”，而不是“多样且好”的对话。开放生成通常用温度 + top-p（如较低温度配合 0.9 左右的 top-p），需要确定性的结构化输出则用约束解码把 JSON Schema 变成解码时的合法性约束（第 7 章 Function Calling 的基础）。**评测必须固定解码参数**，否则温度、top-p 与随机种子会把差异放大成噪声。

<details>
<summary>数学推导（可选看）：温度、截断重归一化、beam 打分与重复惩罚</summary>

#### 温度缩放

对 logits 除以 `T` 后做 softmax；`T` 越大，分布越接近均匀，熵越高；`T` 越小，最大 logit 的优势越被放大。低温降低方差、提高稳定性，但会牺牲多样性与探索；高温增加多样性，也提高跑偏与幻觉的概率。`T→0` 时 softmax 收敛到 one-hot，等价于 argmax。

#### top-k 与 top-p 的重归一化

top-k：保留集合 `K = {i | p_i 排前 k}`，`p'_i = p_i / Σ_{j∈K} p_j`（`i∈K`）。top-p：把 token 按概率降序排列，找最小集合 `P` 使 `Σ_{i∈P} p_i ≥ p`，再在 `P` 内重归一化。因此 top-p 的候选数随分布尖锐度变化：分布尖时可能只留 1～2 个，分布平时留更多。

#### beam 的长度归一化

第 b 条候选的得分通常为 `Σ_t log p(y_t | ...)` 除以长度惩罚 `(5+|y|)^α/(6)^α` 或 `|y|^α`，避免长句因对数概率累加更负而被系统性地低估。beam 优化的是近似 MAP，而非“人类偏好”；开放对话里不如采样自然。

#### 重复惩罚

presence penalty 对已出现 token 的 logit 减固定值，frequency penalty 按出现次数线性减；也可做 no-repeat n-gram 的硬约束。它们能把重复压下去，但过强会破坏代码、数字与重复结构（如表格分隔符），需要按任务设阈值。

</details>

## 投机解码与 vLLM PagedAttention

**投机解码（speculative decoding）**利用“小模型起草、大模型验收”来打破 decode 的串行瓶颈。草稿模型 `q` 先自回归生成 `γ` 个候选 token，目标模型 `p` 用一次前向并行验证这 `γ` 个位置：对每个位置按

$$
\alpha(x)=\min\left(1,\frac{p(x)}{q(x)}\right)
$$

接受；一旦拒绝，就从残差分布 `norm(max(0,p-q))` 采样一个纠正 token，并丢弃后续草稿。**它不改变目标分布**：被接受 token 的概率是 `q(x)min(1,p(x)/q(x))=min(p(x),q(x))`，加上残差部分恰好还原 `p(x)`；若 `γ` 个全部接受，再从 `p` 补采一个 token。记单 token 接受率为 `α`，则每轮目标前向的期望产出 token 数为：

$$
\mathbb{E}[\text{tokens}]=1+\sum_{i=1}^{\gamma}\alpha^{i}
$$

**手算**：`α=0.9`、`γ=4` 时 `E=1+0.9+0.81+0.729+0.6561=4.0951`，相当于一次目标前向产出约 4 个 token；若草稿成本是目标前向的 `5%` 每 token，则一轮成本为 `1+4×0.05=1.2`，理想加速约 `4.095/1.2≈3.4` 倍。若 `α` 只有 `0.5`，`E=1.9375`，加速掉到约 1.6 倍。可见**草稿质量与 γ 的平衡决定收益**：草稿太弱，接受率低；草稿太强，成本又高。Medusa 在目标模型上加多个解码头、EAGLE 在特征层做草稿、树形注意力并行验证多个分支，都是围绕“低成本草稿 + 一次目标验证”做文章。投机解码在低 batch、带宽受限时收益最大；当 batch 已经很大、目标模型算力吃满时，收益会被验证开销吃掉。

**PagedAttention** 解决的是 KV Cache 的**内存管理**问题。朴素实现为每条请求预留 `max_len` 个 token 的连续显存；实际生成长度往往远小于上限，于是大量显存被空占。举例：7B MHA、每 token 512 KiB，按 `max_len=4096` 预留要 2 GiB，但请求只生成 100 token，真正用到的只有约 50 MiB，浪费近 2 GiB。PagedAttention 借鉴虚拟内存分页：把 KV Cache 切成固定大小的**块**（如每块 16 个 token），物理块按需从池中分配；每条序列维护一张**块表**，把逻辑块映射到物理块，注意力 kernel 按块表读取。块表映射、共享与按需分配见图 6-2。

```svg
<!-- caption: 图 6-2：PagedAttention 的块表映射、前缀共享与按需分配（块大小 16 token） -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-6-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr-6-2-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="784" height="344" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="30" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--svg-ink)">PagedAttention：块表把逻辑 KV 块映射到物理块池，支持共享与写时复制</text>

  <!-- Request A -->
  <text x="28" y="68" font-size="11" font-weight="700" fill="var(--svg-ink)">请求 A（4 块）</text>
  <g font-size="10">
    <rect x="154" y="52" width="52" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="180" y="70" text-anchor="middle" fill="var(--svg-teal)">L0</text>
    <rect x="214" y="52" width="52" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="240" y="70" text-anchor="middle" fill="var(--svg-teal)">L1</text>
    <rect x="274" y="52" width="52" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="300" y="70" text-anchor="middle" fill="var(--svg-teal)">L2</text>
    <rect x="334" y="52" width="52" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="360" y="70" text-anchor="middle" fill="var(--svg-teal)">L3</text>
    <!-- block table A -->
    <rect x="154" y="98" width="52" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="180" y="116" text-anchor="middle" fill="var(--svg-green)">P1</text>
    <rect x="214" y="98" width="52" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="240" y="116" text-anchor="middle" fill="var(--svg-green)">P4</text>
    <rect x="274" y="98" width="52" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="300" y="116" text-anchor="middle" fill="var(--svg-teal)">P7</text>
    <rect x="334" y="98" width="52" height="28" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="360" y="116" text-anchor="middle" fill="var(--svg-teal)">P9</text>
  </g>
  <text x="132" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">块表 A</text>
  <line x1="180" y1="80" x2="180" y2="96" stroke="var(--svg-teal)" stroke-width="1.2" marker-end="url(#arr-6-2)"/>
  <line x1="240" y1="80" x2="240" y2="96" stroke="var(--svg-teal)" stroke-width="1.2" marker-end="url(#arr-6-2)"/>
  <line x1="300" y1="80" x2="300" y2="96" stroke="var(--svg-teal)" stroke-width="1.2" marker-end="url(#arr-6-2)"/>
  <line x1="360" y1="80" x2="360" y2="96" stroke="var(--svg-teal)" stroke-width="1.2" marker-end="url(#arr-6-2)"/>

  <!-- Request B -->
  <text x="28" y="158" font-size="11" font-weight="700" fill="var(--svg-ink)">请求 B（3 块）</text>
  <g font-size="10">
    <rect x="154" y="142" width="52" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="180" y="160" text-anchor="middle" fill="var(--svg-amber)">L0</text>
    <rect x="214" y="142" width="52" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="240" y="160" text-anchor="middle" fill="var(--svg-amber)">L1</text>
    <rect x="274" y="142" width="52" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="300" y="160" text-anchor="middle" fill="var(--svg-amber)">L2</text>
    <rect x="154" y="188" width="52" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="180" y="206" text-anchor="middle" fill="var(--svg-green)">P1</text>
    <rect x="214" y="188" width="52" height="28" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="240" y="206" text-anchor="middle" fill="var(--svg-green)">P4</text>
    <rect x="274" y="188" width="52" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="300" y="206" text-anchor="middle" fill="var(--svg-amber)">P12</text>
  </g>
  <text x="132" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">块表 B</text>
  <line x1="180" y1="170" x2="180" y2="186" stroke="var(--svg-green)" stroke-width="1.2" marker-end="url(#arr-6-2-g)"/>
  <line x1="240" y1="170" x2="240" y2="186" stroke="var(--svg-green)" stroke-width="1.2" marker-end="url(#arr-6-2-g)"/>
  <line x1="300" y1="170" x2="300" y2="186" stroke="var(--svg-amber)" stroke-width="1.2"/>

  <text x="28" y="238" font-size="10" fill="var(--svg-green)">P1、P4 为共享前缀块，引用计数 = 2；写入时复制（CoW）</text>
  <text x="28" y="255" font-size="10" fill="var(--svg-muted)">碎片：最多浪费最后一块内部（&lt; 16 token），不再整段预留</text>

  <!-- Physical pool: 16 blocks -->
  <rect x="432" y="44" width="344" height="226" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="604" y="62" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">物理块池（每块 16 token）</text>
  <g font-size="10">
    <!-- row 0: P0..P3 -->
    <rect x="446" y="72" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="482" y="94" text-anchor="middle" fill="var(--svg-muted)">P0 空闲</text>
    <rect x="530" y="72" width="72" height="36" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
    <text x="566" y="94" text-anchor="middle" fill="var(--svg-green)">P1 ref=2</text>
    <rect x="614" y="72" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="650" y="94" text-anchor="middle" fill="var(--svg-muted)">P2 空闲</text>
    <rect x="698" y="72" width="64" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="730" y="94" text-anchor="middle" fill="var(--svg-muted)">P3 空闲</text>
    <!-- row 1: P4..P7 -->
    <rect x="446" y="116" width="72" height="36" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
    <text x="482" y="138" text-anchor="middle" fill="var(--svg-green)">P4 ref=2</text>
    <rect x="530" y="116" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="566" y="138" text-anchor="middle" fill="var(--svg-muted)">P5 空闲</text>
    <rect x="614" y="116" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="650" y="138" text-anchor="middle" fill="var(--svg-muted)">P6 空闲</text>
    <rect x="698" y="116" width="64" height="36" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="730" y="138" text-anchor="middle" fill="var(--svg-teal)">P7 · A</text>
    <!-- row 2: P8..P11 -->
    <rect x="446" y="160" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="482" y="182" text-anchor="middle" fill="var(--svg-muted)">P8 空闲</text>
    <rect x="530" y="160" width="72" height="36" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/>
    <text x="566" y="182" text-anchor="middle" fill="var(--svg-teal)">P9 · A</text>
    <rect x="614" y="160" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="650" y="182" text-anchor="middle" fill="var(--svg-muted)">P10 空闲</text>
    <rect x="698" y="160" width="64" height="36" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
    <text x="730" y="182" text-anchor="middle" fill="var(--svg-amber)">P12 · B</text>
    <!-- row 3: P13..P15 + free -->
    <rect x="446" y="204" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="482" y="226" text-anchor="middle" fill="var(--svg-muted)">P13 空闲</text>
    <rect x="530" y="204" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="566" y="226" text-anchor="middle" fill="var(--svg-muted)">P14 空闲</text>
    <rect x="614" y="204" width="72" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="650" y="226" text-anchor="middle" fill="var(--svg-muted)">P15 空闲</text>
  </g>

  <!-- bottom band -->
  <rect x="28" y="278" width="744" height="58" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="44" y="298" font-size="10.5" font-weight="700" fill="var(--svg-accent)">连续批处理（continuous batching）</text>
  <text x="44" y="315" font-size="10.5" fill="var(--svg-ink)">每个迭代步重新组 batch：完成的序列立即退出、新请求立即加入，不必等最长序列跑完；长 prompt 可切块 prefill，避免阻塞 decode。</text>
  <text x="44" y="330" font-size="10" fill="var(--svg-muted)">块表还支持 beam search / 并行采样的写时复制共享，以及跨请求的前缀缓存。</text>
</svg>
```

块表的直接收益有三：**按需分配**（用多少块拿多少块，内部碎片最多一块）、**共享**（并行采样、beam search 的相同前缀共享物理块，写入时复制）、**前缀缓存**（相同 system prompt 或文档前缀的 KV 跨请求复用）。在调度层，**连续批处理（continuous batching）**在每个迭代步重新决定 batch 成员：完成的序列立即退出，新请求立即加入，而不是等整批最长的序列结束；**chunked prefill** 把长 prompt 切成块，与 decode 混排，避免一个 8k prompt 把其他请求的 TPOT 拉爆；显存吃紧时还可以抢占（recompute 或 swap）低优先级序列。这套组合把 GPU 从“等最长序列”的静态批处理中解放出来，是现代推理引擎的基本盘。

<details>
<summary>数学推导（可选看）：接受率、残差采样与期望产出；分页的浪费上界</summary>

#### 接受概率与分布不变性

草稿 token `x~q`，以概率 `min(1, p(x)/q(x))` 接受。对任意 x，被接受且输出 x 的概率为：

$$
q(x)\min\left(1,\frac{p(x)}{q(x)}\right)=\min(p(x),q(x))
$$

未被接受时，从残差分布 `r(x)=norm(max(0,p(x)-q(x)))` 采样。可以验证，从残差采到 x 的概率为 `max(0,p(x)-q(x))`；两部分相加：

$$
\min(p(x),q(x))+\max(0,p(x)-q(x))=p(x)
$$

所以最终输出严格服从 `p`，投机解码不改变目标分布。单 token 接受率为：

$$
\alpha=\mathbb{E}_{x\sim q}\left[\min\left(1,\frac{p(x)}{q(x)}\right)\right]=\sum_x \min(p(x),q(x))=1-\mathrm{TV}(p,q)
$$

即两分布的 total variation 距离越小，接受率越高。若 γ 个草稿全部接受，再按 `p` 补采一个 token，因此一轮最多产出 `γ+1` 个 token。

#### 期望产出

每个草稿 token 被接受的事件可近似看作独立、概率为 `α`（实际相邻 token 的条件分布不同，这里用平均接受率近似）。一轮产出 `1 + 被接受的草稿数`，其期望为：

$$
\mathbb{E}[\text{tokens}]=1+\alpha+\alpha^2+\cdots+\alpha^{\gamma}=1+\sum_{i=1}^{\gamma}\alpha^{i}
$$

若草稿每个 token 的成本为目标前向的 `c` 倍，则一轮成本约 `1+γc`，理想加速比为 `E/(1+γc)`。`α=0.9, γ=4, c=0.05` 得 `4.0951/1.2≈3.41`；`α=0.5` 得 `1.9375/1.2≈1.61`。随着 `γ` 增大，`E` 趋近 `1/(1-α)`，但草稿成本线性增加，因此存在最优 `γ`；低接受率时应减小 `γ` 或换草稿模型。

#### 分页的浪费上界

块大小 `B_tok`，序列实际长度 `n`，则分配块数 `⌈n/B_tok⌉`，内部碎片至多 `B_tok-1` 个 token，即每序列最多浪费 `(B_tok-1)×每 token 字节`。连续预留时，浪费为 `(max_len-n)×每 token 字节`。7B MHA、`max_len=4096`、`n=100`：预留 `4096×512 KiB=2 GiB`，实际 `100×512 KiB=50 MiB`，浪费约 1.95 GiB；分页时 `⌈100/16⌉=7` 块，占 112 槽，浪费 12 token=6 MiB。分页同时让共享前缀的物理块被多序列引用，进一步降低总占用。

</details>

## 吞吐、延迟与部署选型

推理服务要同时汇报三类指标：**延迟**（TTFT、TPOT/ITL、端到端 P50/P95/P99）、**吞吐**（每秒请求数、每秒输出 token 数）与**有效吞吐 goodput**（满足 SLO 的请求比例或速率）。它们相互拉扯：加大 batch 提高吞吐，但会抬高排队与 TPOT；把 prompt 切块能平滑长请求，却增加调度开销；KV 量化提升并发，但可能损伤长上下文质量。容量规划的顺序应是：先定 SLO（例如 TTFT 不超过 2 s、TPOT 不超过 100 ms），再算单卡能承载的并发与吞吐，最后反推所需副本数。

**容量算例**：13B 模型、`L=40`、`n_heads=40`、`d_head=128`、GQA-8；权重 fp16 约 24.2 GiB，80 GiB 卡预留 10 GiB 运行时开销，KV 预算约 45.8 GiB；序列长度 4096。

- MHA（`n_kv=40`）：每 token `2×40×40×128×2 = 800 KiB`，每序列 3.125 GiB → 约 **14 条**并发；
- GQA-8：每 token 160 KiB，每序列 0.625 GiB → 约 **73 条**；
- GQA-8 + INT8 KV：每序列 0.3125 GiB → 约 **146 条**。

把权重换成 INT4（底座约 6.5 GB 加尺度约 0.3 GB），KV 预算升到约 63 GiB，GQA-8 可到约 100 条、配 INT8 KV 到约 200 条。注意这些数字是**容量上限**，不是吞吐承诺：并发上去了，TPOT 也会因 batch 变大而上升，必须回到实测曲线里找 SLO 内的最优点。

**部署框架选型**（按设计取向，而非固定排名）：

| 框架 | 核心特点 | 适用 |
| --- | --- | --- |
| vLLM | PagedAttention、连续批处理、前缀缓存、OpenAI 兼容接口、量化生态广 | 通用 GPU 在线服务、快速验证 |
| SGLang | RadixAttention 前缀树复用、结构化输出与前端 DSL、调度优化 | 多轮/共享前缀、Agent 与结构化任务 |
| TensorRT-LLM | NVIDIA 编译优化、in-flight batching、FP8/INT4 kernel | 追求极致性能、深度绑定 NVIDIA |
| TGI | Hugging Face 生态、部署与监控集成 | HF 模型快速上线 |
| llama.cpp / Ollama | GGUF、CPU/Apple Silicon/边缘设备、门槛低 | 本地、边缘、原型 |

选型不只看框架名，还要看：模型结构是否被支持、目标量化格式是否有高效 kernel、需要的上下文长度与并发、是否要前缀缓存/工具调用/结构化输出、以及可观测性与故障恢复。上线前至少压测三种分布：短 prompt 短回答（对话）、长 prompt 短回答（RAG/摘要）、长 prompt 长回答（推理/写作）；只测一种流量，容量规划一定失真。

## 完整可运行代码：KV 账本、量化误差、采样与投机解码

第一段代码用纯 Python 复算 MHA/GQA/MQA 的 KV 账本与 80 GiB 卡的并发容量（对应本章表格，改 `L`、`n_kv`、`S` 即可复用）。

```python
# kv_ledger.py — 仅标准库：MHA/GQA/MQA 的 KV Cache 账本
GiB = 2 ** 30


def kv_bytes(L, n_kv, d_head, S, B=1, b=2):
    # 2 = K 与 V；b = 每元素字节数（fp16 为 2）
    return 2 * L * n_kv * d_head * S * B * b


configs = [
    ("Llama-2-7B MHA (32 kv)", 32, 32, 128),
    ("Llama-2-7B GQA-8", 32, 8, 128),
    ("Llama-2-7B MQA", 32, 1, 128),
    ("Llama-3-8B GQA-8", 32, 8, 128),
]

print("=== KV Cache 账本（fp16，S 为上下文长度，B=1）===")
print(f"{'config':<26}{'KiB/token':>11}{'S=4096':>10}{'S=8192':>10}{'B=8@4k':>10}")
for name, L, n_kv, d_head in configs:
    per_tok = kv_bytes(L, n_kv, d_head, 1) / 1024
    s4 = kv_bytes(L, n_kv, d_head, 4096) / GiB
    s8 = kv_bytes(L, n_kv, d_head, 8192) / GiB
    b8 = kv_bytes(L, n_kv, d_head, 4096, 8) / GiB
    print(f"{name:<26}{per_tok:>11.1f}{s4:>9.2f}G{s8:>9.2f}G{b8:>9.2f}G")

print("\n=== 80 GiB 卡的 KV 预算：Llama-2-7B，权重 12.56 GiB，运行时开销 8 GiB ===")
budget = 80 - 12.56 - 8
for label, n_kv, b in (("MHA fp16", 32, 2), ("GQA-8 fp16", 8, 2),
                       ("MHA int8 KV", 32, 1), ("GQA-8 int8 KV", 8, 1)):
    per_seq = kv_bytes(32, n_kv, 128, 4096, 1, b) / GiB
    print(f"{label:<15}: KV 预算 {budget:5.1f} GiB, 每序列 {per_seq:4.2f} GiB -> {int(budget // per_seq):4d} 条 4k 序列")
```

预期输出：

```text
=== KV Cache 账本（fp16，S 为上下文长度，B=1）===
config                      KiB/token    S=4096    S=8192    B=8@4k
Llama-2-7B MHA (32 kv)          512.0     2.00G     4.00G    16.00G
Llama-2-7B GQA-8                128.0     0.50G     1.00G     4.00G
Llama-2-7B MQA                   16.0     0.06G     0.12G     0.50G
Llama-3-8B GQA-8                128.0     0.50G     1.00G     4.00G

=== 80 GiB 卡的 KV 预算：Llama-2-7B，权重 12.56 GiB，运行时开销 8 GiB ===
MHA fp16       : KV 预算  59.4 GiB, 每序列 2.00 GiB ->   29 条 4k 序列
GQA-8 fp16     : KV 预算  59.4 GiB, 每序列 0.50 GiB ->  118 条 4k 序列
MHA int8 KV    : KV 预算  59.4 GiB, 每序列 1.00 GiB ->   59 条 4k 序列
GQA-8 int8 KV  : KV 预算  59.4 GiB, 每序列 0.25 GiB ->  237 条 4k 序列
```

第二段代码用 NumPy 复算量化粒度、采样分布与投机解码的接受率，并用蒙特卡洛校验期望。

```python
# quant_sample_spec.py — NumPy：量化误差、采样分布与投机解码期望
import numpy as np

rng = np.random.default_rng(7)
W = rng.normal(0, 0.05, size=(64, 256)).astype(np.float32)
W[0, :] += 0.8  # 模拟一个离群输出通道（per-channel 的核心动机）


def q_affine(x, bits=4, axis=None, group=None):
    qmax = 2 ** bits - 1
    if group is None:
        if axis is None:
            lo, hi = x.min(), x.max()
        else:
            lo, hi = x.min(axis=axis, keepdims=True), x.max(axis=axis, keepdims=True)
        s = (hi - lo) / qmax
        z = np.round(-lo / s)
        q = np.clip(np.round(x / s + z), 0, qmax)
        return (q - z) * s
    rows, cols = x.shape
    xr = x.reshape(rows, cols // group, group)
    lo = xr.min(axis=2, keepdims=True)
    hi = xr.max(axis=2, keepdims=True)
    s = (hi - lo) / qmax
    z = np.round(-lo / s)
    q = np.clip(np.round(xr / s + z), 0, qmax)
    return ((q - z) * s).reshape(rows, cols)


def mse(a, b):
    return float(np.mean((a - b) ** 2))


print("=== 1. INT4 非对称量化 MSE（含一个离群通道）===")
for name, rec in (
    ("per-tensor", q_affine(W, axis=None)),
    ("per-channel", q_affine(W, axis=1)),
    ("per-group(32)", q_affine(W, group=32)),
):
    print(f"{name:<14}: MSE = {mse(W, rec):.3e}")

print("\n=== 2. 温度与截断采样：logits = [2.0, 1.0, 0.5, 0.0] ===")


def softmax(z, T=1.0):
    e = np.exp((z - z.max()) / T)
    return e / e.sum()


logits = np.array([2.0, 1.0, 0.5, 0.0])
p1 = softmax(logits, 1.0)
print("T=1.0        :", np.round(p1, 4))
print("T=0.5        :", np.round(softmax(logits, 0.5), 4))
top2 = np.zeros_like(p1)
top2[np.argsort(-p1)[:2]] = p1[np.argsort(-p1)[:2]]
print("top-k=2      :", np.round(top2 / top2.sum(), 4))
order = np.argsort(-p1)
cum = np.cumsum(p1[order])
keep = order[: np.searchsorted(cum, 0.9) + 1]
topp = np.zeros_like(p1)
topp[keep] = p1[keep]
print("top-p=0.9    :", np.round(topp / topp.sum(), 4))

print("\n=== 3. 投机解码：p 为目标分布、q 为草稿分布 ===")
p = np.array([0.5, 0.3, 0.15, 0.05])
q = np.array([0.4, 0.3, 0.20, 0.10])
alpha = float(np.sum(q * np.minimum(1.0, p / q)))
print(f"单 token 接受率 alpha = E_q[min(1, p/q)] = {alpha:.3f}")
gamma = 4
expected = 1.0 + sum(alpha ** i for i in range(1, gamma + 1))
print(f"gamma={gamma} 时每轮目标前向平均产出 token 数 = {expected:.4f}")

# 蒙特卡洛校验：i.i.d. 采样，接受则继续草稿，拒绝则从残差分布补 1 个
resid = np.maximum(p - q, 0)
resid = resid / resid.sum()
rounds, n = 20000, gamma
total = 0
accepted = 0
attempted = 0
for _ in range(rounds):
    k = 0
    for _t in range(n):
        attempted += 1
        token = rng.choice(len(q), p=q)
        if rng.random() < min(1.0, p[token] / q[token]):
            k += 1
            accepted += 1
        else:
            break
    total += k + 1
print(f"20,000 轮模拟：平均每轮 {total / rounds:.4f} token，草稿逐 token 接受率 {accepted / attempted:.3f}")
print(f"若草稿成本为目标前向的 5%/token：理想加速比 ~ {expected / (1 + 0.05 * gamma):.2f}x")
```

预期输出：

```text
=== 1. INT4 非对称量化 MSE（含一个离群通道）===
per-tensor    : MSE = 4.425e-04
per-channel   : MSE = 2.973e-05
per-group(32) : MSE = 1.631e-05

=== 2. 温度与截断采样：logits = [2.0, 1.0, 0.5, 0.0] ===
T=1.0        : [0.5793 0.2131 0.1293 0.0784]
T=0.5        : [0.831  0.1125 0.0414 0.0152]
top-k=2      : [0.7311 0.2689 0.     0.    ]
top-p=0.9    : [0.6285 0.2312 0.1402 0.    ]

=== 3. 投机解码：p 为目标分布、q 为草稿分布 ===
单 token 接受率 alpha = E_q[min(1, p/q)] = 0.900
gamma=4 时每轮目标前向平均产出 token 数 = 4.0951
20,000 轮模拟：平均每轮 4.0904 token，草稿逐 token 接受率 0.899
若草稿成本为目标前向的 5%/token：理想加速比 ~ 3.41x
```

> [!NOTE]
> 上面的 decode 时间与加速比都是**理想上界**：真实性能还取决于 kernel 效率、KV 布局、调度、通信与负载分布。量化 MSE 也只反映权重重建误差，不等于任务精度；上线前必须用真实任务做端到端评测。

## 面试高频与速查

**Q：为什么推理分 prefill 和 decode？各自瓶颈是什么？**
A：prefill 一次并行处理整个 prompt，权重被 P 个 token 复用，算术强度高，通常是算力受限，决定 TTFT；decode 每步只生成 1 个 token，要读全部权重与历史 KV，算术强度低，通常是显存带宽受限，决定 TPOT。长 prompt 主要抬 TTFT，长回答与 KV 增长主要抬 TPOT。

**Q：KV Cache 怎么算？GQA-8 为什么能省四分之三？**
A：`2 × L × n_kv × d_head × S × B × b`；MHA 的 `n_kv=n_heads`，GQA-8 的 `n_kv=8`（32 头时），KV 按 `n_kv/n_heads=1/4` 缩小；查询头数不变，所以注意力计算量不变，省的只是 KV 存储与读取。KV 量化（fp16→int8）再减半。GQA 要在训练时定，不能临时改。

**Q：7B 模型、80 GiB 卡、4k 上下文能并发多少？**
A：权重 12.56 GiB、开销 8 GiB，KV 预算约 59.4 GiB；MHA fp16 每序列 2 GiB → 29 条；GQA-8 每序列 0.5 GiB → 118 条；GQA-8 + INT8 KV 每序列 0.25 GiB → 237 条。这些是容量上限，TPOT 会随并发上升，要按 SLO 压测取最优点。

**Q：INT4 权重为什么不一定全面变快？**
A：W4A16 省权重显存与带宽，decode 的带宽瓶颈受益明显；但需要反量化，prefill 阶段权重只读一次、算力占比高，反量化与低比特 kernel 可能拖慢；且 4-bit 有量化误差，需要校准与任务回归。GPTQ/AWQ 在 4-bit 下通常可用，3-bit 以下掉点明显；是否有高效 kernel 比格式名字更关键。

**Q：GPTQ 与 AWQ 的区别？**
A：GPTQ 是逐层重建，用 Hessian `H=2XX^T` 与 `H^{-1}` 把当前列量化误差补偿到后续列，依赖校准集与 group size；AWQ 是激活感知的缩放，保护约 1% 显著通道，`s_j=(mean|X_j|)^α`，对校准集不敏感、实现更简单。两者都是 W4A16，实际效果取决于模型、校准数据与任务，应做回归评测而非只看名字。

**Q：温度、top-k、top-p 怎么配？**
A：开放对话常用适中温度 + top-p（如 0.9 左右）加重复惩罚；事实/抽取/结构化输出用低温或贪心 + 约束解码；需要多样性时提高温度，但要同步加 top-k/top-p 砍长尾。评测必须固定这些参数与种子，否则分数不可比。

**Q：投机解码为什么无损？什么时候不划算？**
A：接受概率 `min(1,p/q)` 加上残差分布 `norm(max(0,p-q))` 的采样，恰好还原目标分布 `p`。收益来自一次目标前向验证多个草稿 token；`α` 低或草稿成本高时收益迅速下降；batch 很大、目标模型算力吃满时，验证开销会吃掉收益。低 batch、带宽受限时最划算。

**Q：PagedAttention 解决什么问题？**
A：解决 KV Cache 的预留浪费、外部碎片与共享问题。把 KV 切成固定大小块，按需分配，块表把逻辑块映射到物理块；内部碎片最多一块，相同前缀的块可共享（beam/并行采样用写时复制），支持前缀缓存。配合连续批处理与 chunked prefill，提升并发与 GPU 利用率；块表本身也有查表与 kernel 开销。

**Q：容量规划为什么不能只看权重？**
A：KV 随 `S × B` 线性增长，往往比权重更大；还要算激活、运行时开销、碎片与安全余量。上线前按对话、RAG、长输出三种流量压测，按 P95/P99 与 SLO 规划副本；只按均值或只测短问答，线上一定失真。

**Q：量化后困惑度正常，但代码/长文掉点，怎么查？**
A：先确认校准集与真实分布是否匹配、粒度是否太粗（per-tensor → per-channel/per-group）、敏感层是否保留 fp16；KV 量化要单独回归长上下文与检索；再对比 FP16/INT8/INT4 在同一任务集上的通过率与人工评分。困惑度只反映平均 token 预测，不等于任务精度。

### 一句话记住

- prefill 看算力、decode 看带宽；TTFT 管首字，TPOT 管后续，batch 管吞吐。
- KV 账本 = `2 × L × n_kv × d_head × S × B × b`；GQA 少头、KV 量化少 bit，都是乘数。
- 权重之外还有 KV 与激活；容量规划先减权重与开销，再除每序列 KV，最后给 SLO 留余量。
- 量化不是越低位越好：粒度、校准、kernel 与任务回归，一个都不能少。
- 投机解码看接受率；PagedAttention 看碎片与共享；连续批处理看排队与利用率。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 权重不大却长上下文 OOM | KV Cache 随 S、batch 线性增长 | 算 KV 账本；用 GQA、KV 量化、限制 `max_model_len` 与并发 |
| 吞吐上不去、GPU 利用率低 | 静态批处理等最长序列；请求长度差异大 | 启用连续批处理与 chunked prefill；按真实长度分布压测 |
| 长 prompt 一来，其他请求 TPOT 暴涨 | prefill 与 decode 混排且 prefill 不可抢占 | chunked prefill；分离 prefill/decode；限制单步 token 预算 |
| 量化后困惑度正常，但代码/长文掉点 | 校准分布不匹配；离群通道或 KV 量化敏感 | 用业务数据校准；加 group 粒度；敏感层保留 fp16；任务回归 |
| 4-bit 权重加载后反而更慢 | W4A16 反量化开销；kernel 不支持该结构 | 换成熟 kernel/格式；确认 batch；对比 FP16/INT8 实测 |
| 输出重复、格式乱、答非所问 | 温度过高；top-p 过松；重复惩罚不足 | 降低温度与 top-p；加重复惩罚；确定性任务用贪心/约束解码 |
| 投机解码几乎没加速甚至更慢 | 草稿质量差、γ 过大、batch 已很大 | 测接受率；减小 γ；换更好草稿；高 batch 时关闭 |
| 前缀缓存命中率低或结果异常 | prompt 模板变动、缓存键未含模型/参数版本 | 固定模板；缓存键加入模型与采样配置；变更时失效 |
| 容量规划按权重估算，上线即爆 | 漏算 KV、激活、碎片与运行时开销 | 用 KV 账本 + 安全余量；压测到 P95 而非均值 |
| 量化后并发翻倍，但 P95 延迟变差 | 并发升高后 batch 变大、TPOT 上升；KV 反量化开销 | 看 goodput 而非单看吞吐；按 SLO 设并发上限；对比 KV 量化开关 |
| 开了 chunked prefill 后 TTFT 变长 | 长 prompt 被切块排队，首 token 等待更久 | 按流量调 chunk 大小与调度权重；长 prompt 走独立池或限制长度 |

### 排错命令与定位步骤

1. **先分清是显存容量还是带宽/算力问题**。`nvidia-smi --query-gpu=memory.used,memory.total,utilization.gpu,utilization.memory --format=csv -l 1` 连续看几秒：显存接近满且利用率抖动，先查并发、`max_model_len` 与 KV；显存有余但 GPU 利用率低，查 batch、排队与 kernel。`nvidia-smi dmon` 可看更细的 SM/内存活动。
2. **用 KV 账本复算当前配置**。直接运行本章的 `kv_ledger.py`，把 `L`、`n_kv`、`S`、`B` 改成线上配置，得到每序列 KV 与并发上限；再与 vLLM/SGLang 启动日志中的 `GPU KV cache usage`、可分配块数或 `max_num_seqs` 对照。若理论上能放 100 条，实际只跑 30 条，先查预留碎片、权重精度、是否误开多副本与运行时开销。
3. **量化掉点用同一套任务集做 A/B**。固定提示与解码参数，分别跑 FP16、INT8、INT4 三份配置，记录领域集通过率、长上下文检索准确率、代码单测通过率与人工评分；不要只看困惑度。若某一层敏感，尝试对该层保留 fp16，或把 per-tensor 改 per-channel/per-group。
4. **投机解码先测接受率，再谈加速**。在草稿与目标模型之间记录每轮接受 token 数、γ、草稿耗时与目标验证耗时；用本章脚本按 `α` 与 `γ` 复算期望，若实测远低于理论，检查草稿模型是否与目标同分词器、温度/采样是否一致、是否在 batch 很大时才开启。
5. **长 prompt 抖动查调度**。记录每个请求的 TTFT、TPOT、prompt 长度、输出长度与到达时间；若长 prompt 到达时已有请求 TPOT 突增，开启 chunked prefill 或分离 prefill/decode，并做 `max_num_batched_tokens` 与并发上限的对照实验。压测至少覆盖短问答、长 prompt 短答、长 prompt 长答三种分布。

### 工程实践建议

- **先做账本，再做压测**：容量、KV、权重、开销先手算，压测时带着预期去对照；不要用权重占比代替容量规划。
- **把 SLO 写进配置**：TTFT/TPOT 上限、最大上下文、并发上限、量化格式、KV 精度都写进部署清单，变更走回归。
- **量化一定要任务回归**：至少覆盖通用、领域、长上下文、代码/工具四类；KV 量化单独开关、单独评估。
- **解码参数固定并版本化**：评测、灰度、回归用同一套温度/top-p/seed；对外接口把参数暴露清楚。
- **投机解码是低 batch 优化**：先看 batch 与接受率，batch 大或草稿弱时及时关掉，别让它拖慢整体。
- **监控 goodput 与 P99**：不只看平均吞吐；把排队、prefill 抢占、KV 使用率、块浪费与错误率一起看。

## 实战小任务

**目标（约 20–30 分钟）**：给一个 7B 在线服务做“容量 + 投机解码收益”一页纸评估。你会用 KV 账本算清 80 GiB 卡在不同配置下的并发上限，并用接受率与 γ 判断投机解码值不值得开。

**步骤**：

1. 新建 `ch06_task.py`，粘贴下方脚本并运行，核对 4 种 KV 配置的并发数与 batch=32 的占用。
2. 把 `S` 从 4096 改成 8192，重跑，观察并发怎么掉；再把 `n_kv` 从 8 改成 32，观察 MHA 与 GQA-8 的差距。
3. 把投机解码的 `alpha` 从 0.8 改成 0.4，观察每轮期望 token 与加速比的变化。
4. 写三行结论：目标并发、推荐 KV 精度与并发上限、是否开启投机解码（说明在什么 batch 下）。

```python
# ch06_task.py — 仅标准库：7B 服务容量与投机解码收益评估
GiB = 2 ** 30

WEIGHT_GIB = 12.56     # 7B fp16 权重
OVERHEAD_GIB = 8.0     # 运行时、激活、碎片与安全余量
TOTAL_GIB = 80.0
L, N_HEADS, D_HEAD, S = 32, 32, 128, 4096
B = 32


def kv_bytes(n_kv, seq_len, batch=1, bits=16):
    b = bits // 8
    return 2 * L * n_kv * D_HEAD * seq_len * batch * b


budget = TOTAL_GIB - WEIGHT_GIB - OVERHEAD_GIB
print(f"KV 预算 = {TOTAL_GIB} - {WEIGHT_GIB} - {OVERHEAD_GIB} = {budget:.2f} GiB")
print("\n=== 4k 上下文的并发上限 ===")
for name, n_kv, bits in (("MHA fp16", 32, 16), ("GQA-8 fp16", 8, 16),
                         ("MHA int8", 32, 8), ("GQA-8 int8", 8, 8)):
    per_seq = kv_bytes(n_kv, S, 1, bits) / GiB
    print(f"{name:<12}: 每序列 {per_seq:.2f} GiB -> {int(budget // per_seq):>4d} 条并发")

kv_b32 = kv_bytes(8, S, B, 16) / GiB
print(f"\nbatch={B}、GQA-8 fp16、4k：KV={kv_b32:.1f} GiB，"
      f"整卡约 {WEIGHT_GIB + OVERHEAD_GIB + kv_b32:.1f} GiB，"
      f"剩余可再放 {int((budget - kv_b32) // (kv_bytes(8, S, 1, 16) / GiB))} 条 4k 序列")

print("\n=== 投机解码：alpha 与 gamma 的收益 ===")
for alpha, gamma, draft_cost in ((0.8, 4, 0.05), (0.4, 4, 0.05)):
    expected = 1.0 + sum(alpha ** i for i in range(1, gamma + 1))
    speedup = expected / (1 + gamma * draft_cost)
    print(f"alpha={alpha:.1f} gamma={gamma} 草稿成本={draft_cost:.2f}/token -> "
          f"E[tokens]={expected:.4f} 理想加速={speedup:.2f}x")
print("提示：alpha=0.8 时低 batch 收益明显；alpha=0.4 时收益接近 1，先换草稿模型或关掉。")
```

**预期输出**：

```text
KV 预算 = 80.0 - 12.56 - 8.0 = 59.44 GiB

=== 4k 上下文的并发上限 ===
MHA fp16    : 每序列 2.00 GiB ->   29 条并发
GQA-8 fp16  : 每序列 0.50 GiB ->  118 条并发
MHA int8    : 每序列 1.00 GiB ->   59 条并发
GQA-8 int8  : 每序列 0.25 GiB ->  237 条并发

batch=32、GQA-8 fp16、4k：KV=16.0 GiB，整卡约 36.6 GiB，剩余可再放 86 条 4k 序列

=== 投机解码：alpha 与 gamma 的收益 ===
alpha=0.8 gamma=4 草稿成本=0.05/token -> E[tokens]=3.3616 理想加速=2.80x
alpha=0.4 gamma=4 草稿成本=0.05/token -> E[tokens]=1.6496 理想加速=1.37x
提示：alpha=0.8 时低 batch 收益明显；alpha=0.4 时收益接近 1，先换草稿模型或关掉。
```

**验收标准**：

- 能说出 59.44 GiB 的来历，并解释 29、118、59、237 四个并发数的关系（GQA ×4、INT8 KV ×2）；
- 能解释 batch=32 的 KV 占用 16 GiB 与整卡约 36.6 GiB 的算法，并指出“剩余 86 条”与“总并发 118 条”是同一回事；
- 能解释 `alpha=0.8 → 0.4` 时每轮期望从 3.36 掉到 1.65、理想加速从 2.80x 掉到 1.37x 的原因，并说明为什么高 batch 时要重新评估；
- 结论里至少提到一个脚本没覆盖的因素（prefill 时间、TPOT 随并发上升、KV 量化质量、草稿模型显存或调度开销）。

**可选扩展**：把权重换成 INT4（约 6.5 GB + 0.3 GB 尺度），重算预算与并发；把草稿成本从 5% 改到 15%，画出不同 `alpha` 下的最优 `gamma`；或给 MHA 加一组 `n_kv=16` 的 GQA-16，观察并发处于 MHA 与 GQA-8 之间。

## 本章小结

- Prefill 并行处理 prompt、权重被复用 P 次，通常算力受限；decode 每步读全部权重与历史 KV，是带宽受限。`TTFT` 由 prefill 主导，`TPOT` 由 decode 主导。
- KV Cache 占用为 `2Ln_kv d_head S B b`；MHA/GQA/MQA 的差异就在 `n_kv`。7B MHA 每 token 512 KiB、4k 达 2 GiB；GQA-8 降到四分之一，配合 INT8 KV 可把并发推到四倍以上。
- 量化由尺度与零点定义；per-channel/per-group 能显著抑制离群误差，但引入尺度开销。INT8 常配 SmoothQuant，INT4 常用 GPTQ/AWQ，FP8 用块缩放；低比特主要省带宽与容量，prefill 算力受限时收益有限。
- 温度控制分布尖锐度，top-k/top-p 截断长尾；开放生成与确定性任务要用不同解码策略，评测必须固定解码参数。
- 投机解码用接受率与残差采样保持目标分布，期望收益为 `1+Σα^i` 除以草稿成本；PagedAttention 用块表按需分配、共享与写时复制，配合连续批处理消除预留浪费与排队空转。
- 服务优化要同时看 TTFT、TPOT、吞吐与 goodput；容量规划从 SLO 出发，先算 KV 与并发，再用真实流量压测。

下一章把这套推理能力接上外部世界：用嵌入与 ANN 做 RAG 检索，用 Function Calling 与 ReAct 把工具接进模型，并讨论 MCP、Agent 可靠性与提示注入防护。

## 动手练习与思考题

**练习 1（KV Cache 手算）**：13B 模型，`L=40`、`n_heads=40`、`d_head=128`、fp16；序列长度 8192、batch=4。
1. MHA 与 GQA-8 的 KV 总占用各是多少 GiB？
2. 80 GiB 卡、权重 24.2 GiB、开销 10 GiB 时，两种配置各能并发多少条 8k 序列？
3. 若 KV 改成 INT8，结果如何？

<details>
<summary>参考答案与解题思路</summary>

1. MHA：每 token `2×40×40×128×2 = 819,200 B = 800 KiB`；8192 token 为 `800 KiB×8192 = 6.25 GiB`/序列；batch 4 为 **25 GiB**。GQA-8：每 token 160 KiB，8k 为 1.25 GiB/序列，batch 4 为 **5 GiB**。
2. KV 预算 `80-24.2-10 = 45.8 GiB`。MHA：`45.8/6.25 ≈ 7.3` → **7 条**；GQA-8：`45.8/1.25 ≈ 36.6` → **36 条**。
3. INT8 KV 使每序列减半：MHA 3.125 GiB → **14 条**；GQA-8 0.625 GiB → **73 条**。可见 GQA 与 KV 量化叠加，能把长上下文并发提升一个数量级；但需验证长上下文任务质量与 TPOT。

</details>

**练习 2（量化手算）**：某权重张量范围 `[-0.20, 0.30]`，用 4-bit 非对称量化。
1. 求尺度 `s` 与零点 `z`；实数 `x=0` 与 `x=0.30` 分别映射到哪个整数、重建值是多少？
2. 若改为 4-bit 对称量化，求 `s` 与 `x=0.30` 的重建值，比较误差。
3. 若采用 per-group、组大小 64，缩放与零点各用 fp16，额外位宽开销是多少？

<details>
<summary>参考答案与解题思路</summary>

1. `s=(0.30+0.20)/15=0.5/15≈0.033333`，`z=round(0.20/0.033333)=6`。`x=0`：`q=round(0+6)=6`，`x̂=0`，误差 0；`x=0.30`：`q=round(9+6)=15`，`x̂=0.033333×(15-6)=0.30`，误差 0。区间端点恰好落在格点上。
2. 对称：`s=0.30/7≈0.042857`；`x=0.30` 时 `q=7`，`x̂=0.30`，误差 0；但 `x=-0.20` 时 `q=round(-4.667)=-5`，`x̂=-0.2143`，误差 `-0.0143`，比非对称略差。对称省一个零点、实现简单，但在区间不对称时误差更大。
3. 每组 64 个权重共享 fp16 的 `s` 与 `z`（共 32 bit），额外 `32/64=0.5` bit/参数；4-bit 实际约 4.5 bit/参数。组越小越精确，但尺度开销越大；`g=128` 时为 0.25 bit/参数，是常见折中。

</details>

**练习 3（采样手算）**：logits `=[3.0,2.0,1.0,0.0]`。
1. 求 `T=1` 与 `T=0.5` 的 softmax 分布（保留 3 位小数）。
2. 求 top-p=0.8 时保留哪些 token，并给出重归一化后的分布。
3. `T=0.5` 与 top-p 串联后，结果会怎样？为什么开放对话常这样用？

<details>
<summary>参考答案与解题思路</summary>

1. `T=1`：`e^3=20.0855`、`e^2=7.3891`、`e^1=2.7183`、`e^0=1`，和为 31.1929，分布约 `[0.644,0.237,0.087,0.032]`。`T=0.5`：logits 变为 `[6,4,2,0]`，`e^6=403.43`、`e^4=54.60`、`e^2=7.389`、`1`，和为 466.41，分布约 `[0.865,0.117,0.016,0.002]`。
2. `T=1` 时累计：0.644、0.881、0.968、1.0；前 2 项已达 0.881 ≥ 0.8，保留前 2 个，重归一化为 `[0.644/0.881, 0.237/0.881] ≈ [0.731,0.269]`。
3. 串联时先除以 `T` 再算概率再截断：`T=0.5` 下前 2 项累计 `0.982≥0.8`，保留 `[0.865,0.117]`，重归一化约 `[0.881,0.119]`。低温先压尖分布，top-p 再砍掉长尾，既能保持稳定又能避免语法上明显离谱的 token；但温度过低会重复、呆板，需结合重复惩罚与任务调参。

</details>

**练习 4（投机解码与 PagedAttention）**：草稿模型与目标模型的逐 token 接受率 `α=0.7`，草稿长度 `γ=5`，草稿成本为目标前向的 4%/token。
1. 求每轮目标前向的期望产出 token 数与理想加速比。
2. 若 `α` 降到 0.4，加速比变成多少？说明什么？
3. 某请求实际生成 100 token，`max_len=4096`、块大小 16、7B MHA 每 token 512 KiB；比较连续预留与分页分配的 KV 占用。

<details>
<summary>参考答案与解题思路</summary>

1. `E=1+0.7+0.49+0.343+0.2401+0.16807=2.9412`；一轮成本 `1+5×0.04=1.2`，理想加速约 `2.9412/1.2≈2.45` 倍。
2. `α=0.4`：`E=1+0.4+0.16+0.064+0.0256+0.01024=1.6598`；加速约 `1.6598/1.2≈1.38` 倍。草稿一旦变差，收益迅速消失，验证与草稿成本反而成为负担；所以草稿模型要小而准，且 `γ` 不宜盲目增大。
3. 连续预留：`4096×512 KiB=2 GiB`，实际只用 `100×512 KiB=50 MiB`，浪费约 1.95 GiB/序列。分页：100 token 需要 `⌈100/16⌉=7` 块，占 112 个槽位、共 56 MiB，块内浪费 12 token = 6 MiB。分页把“整段预留”的浪费压到“最多一块”，从而能容纳更多并发序列并支持共享。

</details>
