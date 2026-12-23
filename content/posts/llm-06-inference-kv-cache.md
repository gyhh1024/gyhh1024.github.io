---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 6
series_title: 大模型
tags: [大模型, LLM, 对齐, 推理优化]
title: 大模型 06 · 推理、KV Cache 与量化优化
summary: 拆解自回归 prefill/decode 两阶段与 KV Cache 显存账本，算清 MHA/GQA 的 KV 占用，讲透 INT8/INT4/FP8 量化、GPTQ/AWQ、解码策略、投机解码与 vLLM PagedAttention。
---

## 本章目标与前置知识

训练完成只是账单的开始：同一个 7B 模型，单请求长上下文时可能每秒只吐几十个 token，批量服务时吞吐却能翻十倍；有人用 INT4 把权重压到 3.5 GB，却换来更慢的矩阵乘和掉点；有人在 32k 上下文上 OOM，其实不是权重太大，而是 KV Cache 爆了。推理优化的第一步，是分清**算力/带宽**与**容量/碎片**两本账：prefill 决定首 token 有多快，decode 决定后续每个 token 有多贵，KV Cache 与量化决定一张卡能同时装下多少请求。

读完本章你应当能够：

- 说清 prefill 与 decode 的瓶颈差异，用算术强度判断内存受限还是算力受限，并估算 TTFT 与 TPOT。
- 推导 KV Cache 公式，手算 MHA/GQA/MQA 在不同上下文、batch 与精度下的占用和并发数。
- 写出仿射量化公式，区分对称/非对称与 per-tensor/per-channel/per-group，比较 INT8/INT4/FP8。
- 解释 GPTQ 与 AWQ 的核心思想、KV 量化，以及温度/top-k/top-p/beam 的取舍并手算示例分布。
- 用接受率推导投机解码的期望收益，说清 PagedAttention 与连续批处理如何消除碎片与排队，并做容量规划。

**前置知识**：第 2 章的注意力计算量、第 3 章的 KV Cache 与 MHA/GQA/MLA 结构、第 5 章的显存账本；了解矩阵乘的 FLOP 计数与 GPU 显存层级即可。第 3 章从结构演进角度解释了“为什么需要 GQA”，本章把它落到可估算的字节账本与部署决策上。

## 自回归推理：prefill 与 decode 的两本账

生成是逐 token 进行的，但推理并不是“每步都做同样的事”。一次请求分为两个阶段：

| 维度 | Prefill（预填充） | Decode（解码） |
| --- | --- | --- |
| 输入 | 整个 prompt 的 $P$ 个 token | 上一步新生成的 1 个 token |
| 并行度 | 沿序列维并行，一次前向算完 | 每步只能算 1 个 token（自回归依赖） |
| 主要算子 | 大矩阵乘（GEMM）、注意力 | 矩阵向量乘（GEMV）、读 KV |
| 算术强度 | 高，随 $P$ 增大 | 低，主要被权重与 KV 字节拖住 |
| 瓶颈 | 算力（长 prompt 时注意力 $O(P^2)$ 也显著） | 显存带宽与容量 |
| 对应指标 | TTFT（首 token 延迟） | TPOT（每输出 token 时间） |

**Prefill 是算力受限的**。以 7B 模型（$N=6.74\text{B}$）、prompt 长度 $P=2048$ 为例：线性层与 MLP 约 $2NP\approx27.6\text{ TFLOP}$，注意力部分约 $4LP^2d\approx2.2\text{ TFLOP}$，合计约 30 TFLOP；权重只从显存读一次（fp16 约 13.48 GB），算术强度约 $30\times10^{12}/13.48\times10^9\approx2{,}200\text{ FLOP/B}$。以 A100 级 312 TFLOP/s、2 TB/s 估算，脊点约 $312/2\approx156\text{ FLOP/B}$，prefill 远在脊点右侧，理想算力时间约 $30/312\approx0.1\text{ s}$。**权重被 $P$ 个 token 复用**，所以 prompt 越长、batch 越大，算力越值得压榨。

**Decode 是带宽受限的**。每生成一个 token，都要把全部权重和该序列的历史 KV 读一遍。设单序列在上下文 $S$ 下的 KV 字节数为 $M_{\text{KV}}$，批大小为 $B$，则一次 decode 的算术强度近似为：

$$
I_{\text{decode}}(B)\approx\frac{2BN}{2N+B\,M_{\text{KV}}}=\frac{B}{1+B\,M_{\text{KV}}/(2N)}
$$

其中 $2N$ 是权重的字节数（fp16）。代入 7B、$S=4096$、MHA 的 $M_{\text{KV}}=2.15\text{ GB}$：$B=1$ 时 $I\approx0.86\text{ FLOP/B}$，$B=8$ 时约 $3.5$，$B=32$ 时约 $11$——**离 156 的脊点仍差一个数量级**。这意味着 decode 阶段即使把算力翻倍，速度也几乎不动；真正有效的是减少字节（量化、GQA、缩短上下文）或增大 batch 复用权重。

**代入数字**（按 2 TB/s 带宽、权重 13.48 GB、KV 2.15 GB/序列@4k）：

| 场景 | 每步读取 | 单步时间 | 输出速度 | 算术强度 |
| --- | --- | --- | --- | --- |
| B=1，MHA@4k | 15.63 GB | 约 7.8 ms | 约 128 tok/s | 0.86 |
| B=1，GQA-8@4k | 14.02 GB | 约 7.0 ms | 约 143 tok/s | 0.96 |
| B=8，MHA@4k | 30.66 GB | 约 15.3 ms | 约 522 tok/s（聚合） | 3.52 |
| B=32，GQA-8@4k | 30.66 GB | 约 15.3 ms | 约 2,090 tok/s（聚合） | 14.1 |

这些是**理想带宽上限**，实际还要乘上 kernel 效率、调度与通信损耗。但它已经给出三条工程结论：第一，**batch 是吞吐的主要杠杆**，因为权重被复用；第二，长上下文会通过 KV 把 decode 拖慢，GQA 与 KV 量化直接改善这一点；第三，端到端延迟可写成 $T\approx\mathrm{TTFT}+(N_{\text{out}}-1)\times\mathrm{TPOT}$，长 prompt 与长回答要分别优化，不能只看“总吞吐”。整体链路与 Roofline 位置见图 6-1。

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

## KV Cache：公式、手算与并发容量

自回归生成第 $t$ 个 token 时，需要前面所有 token 的 Key 与 Value。若每步重算，复杂度会从 $O(S)$ 退化为 $O(S^2)$；**KV Cache** 把每层、每个历史 token 的 K/V 存下来，decode 时只算新 token 的 Q、K、V，再与缓存拼接。它用显存换计算，是长上下文推理的基石，也是 OOM 的头号原因。

对解码器模型，KV Cache 的总字节数为：

$$
M_{\text{KV}}=2\times L\times n_{\text{kv}}\times d_{\text{head}}\times S\times B\times b
$$

其中 $L$ 是层数，$n_{\text{kv}}$ 是 K/V 头数，$d_{\text{head}}$ 是每头维度；$2$ 表示 K 与 V 各一份；$S$ 为上下文长度，$B$ 为 batch，$b$ 为每元素字节数（fp16 为 2）。**MHA、GQA、MQA 的唯一区别就在 $n_{\text{kv}}$**：MHA 有 $n_{\text{kv}}=n_{\text{heads}}$；GQA 把 $n_{\text{heads}}$ 个查询头分成 $n_{\text{kv}}$ 组共享 K/V；MQA 取 $n_{\text{kv}}=1$。

**手算 Llama-2-7B**（$L=32$、$n_{\text{heads}}=32$、$d_{\text{head}}=128$、fp16）：

- 每个 token 每层：$2\times32\times128\times2=16\text{ KiB}$；32 层合计 **512 KiB/token**；4k 上下文为 **2 GiB/序列**，8k 为 4 GiB；batch=8、4k 时为 16 GiB。
- 若改成 **GQA-8**（$n_{\text{kv}}=8$）：每 token 降到 128 KiB，4k 仅 **0.5 GiB/序列**，是 MHA 的四分之一；MQA（$n_{\text{kv}}=1$）则只有 16 KiB/token、4k 约 64 MiB。
- **Llama-3-8B**（$L=32$、$n_{\text{kv}}=8$、$d_{\text{head}}=128$）同样是 128 KiB/token，但其 8k 上下文正好是 1 GiB/序列。

**并发容量算例**：一张 80 GiB 卡（为便于心算，把标称 80 GB 卡近似为 80 GiB，真实可用显存略小），7B 权重 fp16 占 12.56 GiB，运行时开销按 8 GiB 预留，KV 预算为 $80-12.56-8=59.4\text{ GiB}$。按每条 4k 序列计：

| 配置 | 每序列 KV | 可并发 4k 序列 |
| --- | --- | --- |
| MHA fp16 | 2.00 GiB | 29 条 |
| GQA-8 fp16 | 0.50 GiB | 118 条 |
| MHA + INT8 KV | 1.00 GiB | 59 条 |
| GQA-8 + INT8 KV | 0.25 GiB | 237 条 |

**GQA 与 KV 量化是并发数的两个乘数**：GQA-8 直接乘以 4，INT8 KV 再乘以 2，合起来把并发从 29 条推到 237 条。代价是模型质量与实现复杂度：GQA 需要在训练时就确定头数，不能临时改；KV 量化通常按 token 或按通道计算尺度，能省一半缓存，但对长上下文与注意力 logits 敏感，必须用目标任务验证。其他路线包括滑动窗口注意力（只保留最近 $W$ 个 token 的 KV，旧信息依赖位置编码与模型能力）、MLA 这类把 KV 压到低维潜向量的结构，以及前缀缓存（相同 system prompt 的 KV 只算一次）。

## 量化数学：尺度、零点、粒度与浮点格式

量化的本质是把浮点数映射到有限个整数格点。最常用的是**仿射量化**：

$$
q=\operatorname{clip}\left(\operatorname{round}\left(\frac{x}{s}\right)+z,\;0,\;2^{b}-1\right),\qquad \hat{x}=s\,(q-z)
$$

$s$ 是尺度（scale），$z$ 是零点（zero-point），$b$ 是位宽。**非对称**量化用数据的最小/最大值定尺度，并用零点把实数 0 对齐到某个整数：

$$
s=\frac{x_{\max}-x_{\min}}{2^{b}-1},\qquad z=\operatorname{round}\left(-\frac{x_{\min}}{s}\right)
$$

**对称**量化强制 $z=0$，用最大绝对值定尺度，整数区间取 $[-2^{b-1},2^{b-1}-1]$：

$$
s=\frac{\max_i |x_i|}{2^{b-1}-1}
$$

**手算**：设权重范围 $[-0.12,0.10]$，用 4-bit 非对称：$s=0.22/15\approx0.014667$，$z=\operatorname{round}(0.12/0.014667)=8$。对 $x=-0.05$：$q=\operatorname{round}(-3.409+8)=5$，$\hat{x}=0.014667\times(5-8)=-0.044$，误差 $+0.006$；对 $x=0.10$：$q=15$，$\hat{x}=0.10267$，误差 $+0.00267$。若改用 4-bit 对称：$s=0.12/7\approx0.017143$，$x=0.10$ 时 $q=6$、$\hat{x}=0.10286$，误差略大。非对称多用一个零点位，但对偏斜分布更省；对称实现简单、适合权重。

**粒度决定误差上限**：

- **per-tensor**：整个张量一个 $s$，实现最省，但一个离群值会把所有小值挤到很少的格点；
- **per-channel**（权重按输出通道、激活按 token）：每行/每 token 一个 $s$，显著降低离群影响；
- **per-group**：每 $g$ 个权重一个 $s$（如 $g=128$），更细，但引入额外尺度开销：fp16 的 $s$ 与 $z$ 共 32 bit，摊到 128 个权重是 $0.25$ bit/参数，4-bit 实际约 4.25 bit/参数；7B 权重从 3.37 GB 增到约 3.58 GB。

**INT8 / INT4 与 FP8 的取舍**：

- **INT8**：W8A8 需要权重与激活都量化；激活常有离群通道，直接 per-tensor 会崩。**SmoothQuant** 把激活的离群幅度按通道“迁移”到权重：$Y=(X\,\mathrm{diag}(s)^{-1})(\mathrm{diag}(s)\,W)$，取 $s_j=(\max|X_j|)^{\alpha}/(\max|W_j|)^{1-\alpha}$（$\alpha\approx0.5$），再分别做 per-token 激活量化与 per-channel 权重量化。
- **INT4**：权重 4-bit、激活仍 fp16（W4A16）主要省显存与带宽，配合 GPTQ/AWQ 可在很多模型上保持可用质量；3-bit 与 2-bit 掉点明显，需要更激进的算法或接受能力损失。注意低比特权重在 prefill 的算力受限阶段收益有限，主要收益在 decode 与容量。
- **FP8**：E4M3 有 4 位指数、3 位尾数，动态范围到约 448；E5M2 有 5 位指数、2 位尾数，范围到约 57344，常用于梯度。FP8 的指数位比 INT8 多，天然更能容纳离群值，配合块级缩放（如权重 $128\times128$ 块、激活 $1\times128$ 块各用一个 fp32 尺度）可在 Hopper 及更新架构上做接近无损的推理与训练。它需要硬件支持，且不同框架对 block scale 的布局与 kernel 支持不一。

## GPTQ、AWQ 与 KV 量化

**GPTQ** 是逐层重建式后训练量化：对某层的权重 $W$ 与校准输入 $X$，最小化输出误差

$$
\min_{\hat{W}}\;\lVert WX-\hat{W}X\rVert_2^2
$$

它利用 Hessian 近似 $H=2XX^{\mathsf{T}}$，把权重按列逐列量化，并用 $H^{-1}$ 把当前列的量化误差补偿到尚未量化的列上（$w_{:,j>q}\leftarrow w_{:,j>q}-e\cdot H^{-1}_{q,j>q}/H^{-1}_{q,q}$）。这样一步量化带来的误差会被后续权重“吸收”。工程上要准备校准集（几百条代表性文本）、设置 group size（常见 128）与是否启用 `desc_act`（按激活幅度排序列）；4-bit 在多数模型上接近原精度，3-bit 开始明显退化。优点是推理 kernel 成熟、吞吐好；风险是校准集与真实流量分布不一致时会过拟合，离群通道也可能被量化噪声伤到。

**AWQ** 走的是“激活感知的缩放”路线：不靠反向传播，而是观察激活幅度，保护约 1% 的显著通道。它先统计每通道激活的平均幅度，取缩放系数 $s_j=(\mathrm{mean}|X_j|)^{\alpha}$，对权重与激活做等价变换 $W'=W\cdot\mathrm{diag}(s)$、$X'=X\cdot\mathrm{diag}(s)^{-1}$，再在小校准集上搜索 $\alpha$，然后对 $W'$ 做逐组 INT4 量化。因为只是缩放，不需要重建与 Hessian，实现简单、对校准集不敏感；最终也是 W4A16。经验上 GPTQ 与 AWQ 在 4-bit 下互有胜负，取决于模型、校准数据与评测任务；与其迷信某个名字，不如固定流程做**量化后回归评测**（通用、领域、长上下文、代码）。

| 方法 | 位宽 | 校准 | 核心思想 | 典型用途 |
| --- | --- | --- | --- | --- |
| LLM.int8() | W8A8 | 少量 | 离群特征保留 fp16，其余 INT8 | 早期 W8A8 推理 |
| SmoothQuant | W8A8 | 校准 | 通道缩放把激活离群迁移到权重 | 通用 8-bit 服务 |
| GPTQ | W4A16 | 数百条 | Hessian 误差补偿逐列重建 | 4-bit GPU 推理 |
| AWQ | W4A16 | 小校准集 | 激活感知缩放保护显著通道 | 4-bit GPU 部署 |
| FP8 | W8A8 / 块缩放 | 校准 | E4M3/E5M2 + 块尺度 | 新架构训练/推理 |

**KV 量化**是另一条独立的账：KV 随上下文线性增长，而权重固定。把 KV 从 fp16 降到 INT8/FP8，容量与带宽都减半；按 token 动态定尺度通常比 per-tensor 更稳。它直接影响长上下文的质量与并发：一个 2 GiB 的 4k 序列降到 1 GiB，80 GiB 卡上并发近乎翻倍。实践原则：**先确认模型是否对 KV 量化敏感，再决定是否开启；用长上下文与需要精确记忆的任务做回归，不能只看短问答的困惑度。**

## 解码策略：温度、top-k、top-p 与 beam

模型每步输出 logits $z\in\mathbb{R}^{V}$，采样前依次经过温度、惩罚与截断。**温度**缩放 logits 后再 softmax：

$$
p_i=\frac{\exp(z_i/T)}{\sum_j \exp(z_j/T)}
$$

$T=1$ 保持原分布；$T<1$ 让分布更尖（更确定、更保守）；$T>1$ 让分布更平（更多样、也更容易跑偏）；$T\to0$ 退化为贪心。**top-k** 只保留概率最高的 $k$ 个 token 并重新归一化；**top-p（nucleus）** 保留累计概率首次达到 $p$ 的最小集合；二者常与温度串联使用：先除以 $T$，再 top-k，再 top-p，最后采样。**重复惩罚**（presence/frequency penalty）通常在 softmax 前对已出现 token 的 logit 做减法。

**手算分布**：logits $=[2.0,1.0,0.5,0.0]$。

| 策略 | 结果分布 | 说明 |
| --- | --- | --- |
| $T=1$ | [0.5793, 0.2131, 0.1293, 0.0784] | 原始 softmax |
| $T=0.5$ | [0.8310, 0.1125, 0.0414, 0.0152] | 更尖，top-1 更稳 |
| $T=2$ | [0.4087, 0.2479, 0.1931, 0.1504] | 更平，尾部更易被采到 |
| top-k=2 | [0.7311, 0.2689, 0, 0] | 只留前两名，重归一化 |
| top-p=0.9 | [0.6285, 0.2312, 0.1402, 0] | 前 3 项累计 0.9216 ≥ 0.9，截断后重归一化 |

**贪心与 beam search** 适合答案唯一、可自动判分的任务（翻译、抽取、代码修复），但开放对话里容易重复、乏味、陷入局部最优。**Beam search** 维护 $B$ 条候选，按对数概率之和（或长度归一化后的分数）扩展；它优化的是“最可能的序列”，而不是“多样且好”的对话。开放生成通常用温度 + top-p（如较低温度配合 0.9 左右的 top-p），需要确定性的结构化输出则用约束解码把 JSON Schema 变成解码时的合法性约束（第 7 章 Function Calling 的基础）。**评测必须固定解码参数**，否则温度、top-p 与随机种子会把差异放大成噪声。

## 投机解码与 vLLM PagedAttention

**投机解码（speculative decoding）**利用“小模型起草、大模型验收”来打破 decode 的串行瓶颈。草稿模型 $q$ 先自回归生成 $\gamma$ 个候选 token，目标模型 $p$ 用一次前向并行验证这 $\gamma$ 个位置：对每个位置按

$$
\alpha(x)=\min\left(1,\frac{p(x)}{q(x)}\right)
$$

接受；一旦拒绝，就从残差分布 $\operatorname{norm}(\max(0,p-q))$ 采样一个纠正 token，并丢弃后续草稿。**它不改变目标分布**：被接受 token 的概率是 $q(x)\min(1,p(x)/q(x))=\min(p(x),q(x))$，加上残差部分恰好还原 $p(x)$；若 $\gamma$ 个全部接受，再从 $p$ 补采一个 token。记单 token 接受率为 $\alpha$，则每轮目标前向的期望产出 token 数为：

$$
\mathbb{E}[\text{tokens}]=1+\sum_{i=1}^{\gamma}\alpha^{i}
$$

**手算**：$\alpha=0.9$、$\gamma=4$ 时 $E=1+0.9+0.81+0.729+0.6561=4.0951$，相当于一次目标前向产出约 4 个 token；若草稿成本是目标前向的 $5\%$ 每 token，则一轮成本为 $1+4\times0.05=1.2$，理想加速约 $4.095/1.2\approx3.4$ 倍。若 $\alpha$ 只有 $0.5$，$E=1.9375$，加速掉到约 1.6 倍。可见**草稿质量与 $\gamma$ 的平衡决定收益**：草稿太弱，接受率低；草稿太强，成本又高。Medusa 在目标模型上加多个解码头、EAGLE 在特征层做草稿、树形注意力并行验证多个分支，都是围绕“低成本草稿 + 一次目标验证”做文章。投机解码在低 batch、带宽受限时收益最大；当 batch 已经很大、目标模型算力吃满时，收益会被验证开销吃掉。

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

## 吞吐、延迟与部署选型

推理服务要同时汇报三类指标：**延迟**（TTFT、TPOT/ITL、端到端 P50/P95/P99）、**吞吐**（每秒请求数、每秒输出 token 数）与**有效吞吐 goodput**（满足 SLO 的请求比例或速率）。它们相互拉扯：加大 batch 提高吞吐，但会抬高排队与 TPOT；把 prompt 切块能平滑长请求，却增加调度开销；KV 量化提升并发，但可能损伤长上下文质量。容量规划的顺序应是：先定 SLO（例如 TTFT 不超过 2 s、TPOT 不超过 100 ms），再算单卡能承载的并发与吞吐，最后反推所需副本数。

**容量算例**：13B 模型、$L=40$、$n_{\text{heads}}=40$、$d_{\text{head}}=128$、GQA-8；权重 fp16 约 24.2 GiB，80 GiB 卡预留 10 GiB 运行时开销，KV 预算约 45.8 GiB；序列长度 4096。

- MHA（$n_{\text{kv}}=40$）：每 token $2\times40\times40\times128\times2=800\text{ KiB}$，每序列 3.125 GiB → 约 **14 条**并发；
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

第一段代码用纯 Python 复算 MHA/GQA/MQA 的 KV 账本与 80 GiB 卡的并发容量。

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

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 权重不大却长上下文 OOM | KV Cache 随 $S$、batch 线性增长 | 算 KV 账本；用 GQA、KV 量化、限制 `max_model_len` 与并发 |
| 吞吐上不去、GPU 利用率低 | 静态批处理等最长序列；请求长度差异大 | 启用连续批处理与 chunked prefill；按真实长度分布压测 |
| 长 prompt 一来，其他请求 TPOT 暴涨 | prefill 与 decode 混排且 prefill 不可抢占 | chunked prefill；分离 prefill/decode；限制单步 token 预算 |
| 量化后困惑度正常，但代码/长文掉点 | 校准分布不匹配；离群通道或 KV 量化敏感 | 用业务数据校准；加 group 粒度；敏感层保留 fp16；任务回归 |
| 4-bit 权重加载后反而更慢 | W4A16 反量化开销；kernel 不支持该结构 | 换成熟 kernel/格式；确认 batch；对比 FP16/INT8 实测 |
| 输出重复、格式乱、答非所问 | 温度过高；top-p 过松；重复惩罚不足 | 降低温度与 top-p；加重复惩罚；确定性任务用贪心/约束解码 |
| 投机解码几乎没加速甚至更慢 | 草稿质量差、$\gamma$ 过大、batch 已很大 | 测接受率；减小 $\gamma$；换更好草稿；高 batch 时关闭 |
| 前缀缓存命中率低或结果异常 | prompt 模板变动、缓存键未含模型/参数版本 | 固定模板；缓存键加入模型与采样配置；变更时失效 |
| 容量规划按权重估算，上线即爆 | 漏算 KV、激活、碎片与运行时开销 | 用 KV 账本 + 安全余量；压测到 P95 而非均值 |

## 本章小结

- Prefill 并行处理 prompt、权重复用 $P$ 次，通常是算力受限；decode 每步读全部权重与历史 KV，是带宽受限。`TTFT` 由 prefill 主导，`TPOT` 由 decode 主导。
- KV Cache 占用为 $2Ln_{\text{kv}}d_{\text{head}}SBb$；MHA/GQA/MQA 的差异就在 $n_{\text{kv}}$。7B MHA 每 token 512 KiB、4k 达 2 GiB；GQA-8 降到四分之一，配合 INT8 KV 可把并发推到四倍以上。
- 量化由尺度与零点定义；per-channel/per-group 能显著抑制离群误差，但引入尺度开销。INT8 常配 SmoothQuant，INT4 常用 GPTQ/AWQ，FP8 用块缩放；低比特主要省带宽与容量，prefill 算力受限时收益有限。
- 温度控制分布尖锐度，top-k/top-p 截断长尾；开放生成与确定性任务要用不同解码策略，评测必须固定解码参数。
- 投机解码用接受率与残差采样保持目标分布，期望收益为 $1+\sum\alpha^i$ 除以草稿成本；PagedAttention 用块表按需分配、共享与写时复制，配合连续批处理消除预留浪费与排队空转。
- 服务优化要同时看 TTFT、TPOT、吞吐与 goodput；容量规划从 SLO 出发，先算 KV 与并发，再用真实流量压测。

下一章把这套推理能力接上外部世界：用嵌入与 ANN 做 RAG 检索，用 Function Calling 与 ReAct 把工具接进模型，并讨论 MCP、Agent 可靠性与提示注入防护。

## 动手练习与思考题

**练习 1（KV Cache 手算）**：13B 模型，$L=40$、$n_{\text{heads}}=40$、$d_{\text{head}}=128$、fp16；序列长度 8192、batch=4。
1. MHA 与 GQA-8 的 KV 总占用各是多少 GiB？
2. 80 GiB 卡、权重 24.2 GiB、开销 10 GiB 时，两种配置各能并发多少条 8k 序列？
3. 若 KV 改成 INT8，结果如何？

<details>
<summary>参考答案与解题思路</summary>

1. MHA：每 token $2\times40\times40\times128\times2=819{,}200\text{ B}=800\text{ KiB}$；8192 token 为 $800\text{ KiB}\times8192=6.25\text{ GiB}$/序列；batch 4 为 **25 GiB**。GQA-8：每 token 160 KiB，8k 为 1.25 GiB/序列，batch 4 为 **5 GiB**。
2. KV 预算 $80-24.2-10=45.8\text{ GiB}$。MHA：$45.8/6.25\approx7.3$ → **7 条**；GQA-8：$45.8/1.25\approx36.6$ → **36 条**。
3. INT8 KV 使每序列减半：MHA 3.125 GiB → **14 条**；GQA-8 0.625 GiB → **73 条**。可见 GQA 与 KV 量化叠加，能把长上下文并发提升一个数量级；但需验证长上下文任务质量与 TPOT。

</details>

**练习 2（量化手算）**：某权重张量范围 $[-0.20,0.30]$，用 4-bit 非对称量化。
1. 求尺度 $s$ 与零点 $z$；实数 $x=0$ 与 $x=0.30$ 分别映射到哪个整数、重建值是多少？
2. 若改为 4-bit 对称量化，求 $s$ 与 $x=0.30$ 的重建值，比较误差。
3. 若采用 per-group、组大小 64，缩放与零点各用 fp16，额外位宽开销是多少？

<details>
<summary>参考答案与解题思路</summary>

1. $s=(0.30+0.20)/15=0.5/15\approx0.033333$，$z=\operatorname{round}(0.20/0.033333)=6$。$x=0$：$q=\operatorname{round}(0+6)=6$，$\hat{x}=0$，误差 0；$x=0.30$：$q=\operatorname{round}(9+6)=15$，$\hat{x}=0.033333\times(15-6)=0.30$，误差 0。区间端点恰好落在格点上。
2. 对称：$s=0.30/7\approx0.042857$；$x=0.30$ 时 $q=7$，$\hat{x}=0.30$，误差 0；但 $x=-0.20$ 时 $q=\operatorname{round}(-4.667)=-5$，$\hat{x}=-0.2143$，误差 $-0.0143$，比非对称略差。对称省一个零点、实现简单，但在区间不对称时误差更大。
3. 每组 64 个权重共享 fp16 的 $s$ 与 $z$（共 32 bit），额外 $32/64=0.5$ bit/参数；4-bit 实际约 4.5 bit/参数。组越小越精确，但尺度开销越大；$g=128$ 时为 0.25 bit/参数，是常见折中。

</details>

**练习 3（采样手算）**：logits $=[3.0,2.0,1.0,0.0]$。
1. 求 $T=1$ 与 $T=0.5$ 的 softmax 分布（保留 3 位小数）。
2. 求 top-p=0.8 时保留哪些 token，并给出重归一化后的分布。
3. $T=0.5$ 与 top-p 串联后，结果会怎样？为什么开放对话常这样用？

<details>
<summary>参考答案与解题思路</summary>

1. $T=1$：$e^3=20.0855$、$e^2=7.3891$、$e^1=2.7183$、$e^0=1$，和为 31.1929，分布约 $[0.644,0.237,0.087,0.032]$。$T=0.5$：logits 变为 $[6,4,2,0]$，$e^6=403.43$、$e^4=54.60$、$e^2=7.389$、$1$，和为 466.41，分布约 $[0.865,0.117,0.016,0.002]$。
2. $T=1$ 时累计：0.644、0.881、0.968、1.0；前 2 项已达 0.881 ≥ 0.8，保留前 2 个，重归一化为 $[0.644/0.881,0.237/0.881]\approx[0.731,0.269]$。
3. 串联时先除以 $T$ 再算概率再截断：$T=0.5$ 下前 2 项累计 $0.982\ge0.8$，保留 $[0.865,0.117]$，重归一化约 $[0.881,0.119]$。低温先压尖分布，top-p 再砍掉长尾，既能保持稳定又能避免语法上明显离谱的 token；但温度过低会重复、呆板，需结合重复惩罚与任务调参。

</details>

**练习 4（投机解码与 PagedAttention）**：草稿模型与目标模型的逐 token 接受率 $\alpha=0.7$，草稿长度 $\gamma=5$，草稿成本为目标前向的 4%/token。
1. 求每轮目标前向的期望产出 token 数与理想加速比。
2. 若 $\alpha$ 降到 0.4，加速比变成多少？说明什么？
3. 某请求实际生成 100 token，`max_len=4096`、块大小 16、7B MHA 每 token 512 KiB；比较连续预留与分页分配的 KV 占用。

<details>
<summary>参考答案与解题思路</summary>

1. $E=1+0.7+0.49+0.343+0.2401+0.16807=2.9412$；一轮成本 $1+5\times0.04=1.2$，理想加速约 $2.9412/1.2\approx\mathbf{2.45}$ 倍。
2. $\alpha=0.4$：$E=1+0.4+0.16+0.064+0.0256+0.01024=1.6598$；加速约 $1.6598/1.2\approx\mathbf{1.38}$ 倍。草稿一旦变差，收益迅速消失，验证与草稿成本反而成为负担；所以草稿模型要小而准，且 $\gamma$ 不宜盲目增大。
3. 连续预留：4096×512 KiB = **2 GiB**，实际只用 100×512 KiB = 50 MiB，浪费约 1.95 GiB/序列。分页：100 token 需要 $\lceil100/16\rceil=7$ 块，占 112 个槽位、共 56 MiB，块内浪费 12 token = 6 MiB。分页把“整段预留”的浪费压到“最多一块”，从而能容纳更多并发序列并支持共享。

</details>
