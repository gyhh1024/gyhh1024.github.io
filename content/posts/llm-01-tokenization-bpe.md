---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 1
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 01 · 分词、BPE 与词表：从字节到 token
summary: 从语言模型的概率视角与 next-token prediction 出发，手算 BPE 合并过程，对比 WordPiece/Unigram 与字节级 BPE，理解词表大小与嵌入矩阵的权衡。
---

## 本章目标与前置知识

把一个句子送进大模型之前，它要先经过一道看似朴素、却深刻决定模型效率与成本的关卡：**分词（tokenization）**。模型并不直接阅读汉字、字母或字节，而是阅读一串整数 token id；文本被切成什么形状，直接决定了序列长度、嵌入矩阵大小、推理显存与计费，也决定了模型能“看见”多长的上下文。很多人把分词当作训练前的琐碎预处理，直到发现同一段中文在不同 tokenizer 下 token 数相差一倍、账单翻倍、上下文窗口突然装不下，才意识到它是整个系统里最容易被低估的杠杆。

读完本章你应当能够：

- 用链式法则写出序列概率，并由交叉熵计算困惑度（PPL）与 bits-per-byte，理解为什么比较不同分词器必须做归一化。
- 说清 token、token id、词表与嵌入矩阵的关系，估算词表大小对参数量与前向计算的影响。
- 完整手算 BPE 的 8 次合并，掌握频数加权、候选对选择、并列打破与词尾标记的作用。
- 对比 BPE、WordPiece、Unigram 与字节级 BPE 的准则、编码方式与代表模型，解释 OOV 与压缩率的差异。
- 写出 40 行左右可运行的 BPE 训练/编码器，并用 token 数估算上下文窗口与 API 计费。

**前置知识**：条件概率、对数的基本运算、softmax 的定义，以及能读懂简单的 Python。本章不要求实现 Transformer，后续第 2 章会补上注意力。

## 语言模型：从序列概率到 next-token prediction

### 链式法则、交叉熵与困惑度

语言模型最本质的定义，是给任意一个 token 序列 $x_1,\dots,x_T$ 分配一个概率。利用条件概率的链式法则，联合概率可以写成“每一步预测下一个 token”的连乘：

$$
P_\theta(x_1,\dots,x_T)=\prod_{t=1}^{T}P_\theta(x_t\mid x_{<t}),\qquad x_{<t}=(x_1,\dots,x_{t-1})
$$

这就是 **next-token prediction** 的全部含义。模型在第 $t$ 步接收前文 $x_{<t}$，输出词表上的 logits 向量 $z_t\in\mathbb{R}^{V}$，再经 softmax 变成概率分布：

$$
P_\theta(x_t=j\mid x_{<t})=\frac{\exp(z_{t,j})}{\sum_{k=1}^{V}\exp(z_{t,k})}
$$

训练时我们最大化训练语料的对数似然，等价于最小化逐 token 平均交叉熵：

$$
\mathcal{L}(\theta)=-\frac{1}{T}\sum_{t=1}^{T}\log P_\theta(x_t\mid x_{<t}),\qquad \mathrm{PPL}=\exp(\mathcal{L})
$$

困惑度（Perplexity）的直观解释是：模型每一步平均在多少个“同等可能”的候选里犹豫。若 $\mathrm{PPL}=10$，大致相当于每一步都在 10 个等概率 token 中盲选；数值越低，说明模型对下一个 token 越笃定。

**代入数字**：假设一个 4-token 续写中，模型给真实 token 的概率依次为 $0.5,0.25,0.5,0.8$。则

$$
\mathcal{L}=-\frac{\ln 0.5+\ln 0.25+\ln 0.5+\ln 0.8}{4}=\frac{0.693+1.386+0.693+0.223}{4}\approx 0.749\text{ nats/token}
$$

$$
\mathrm{PPL}=e^{0.749}\approx 2.115,\qquad \text{bits/token}=\frac{0.749}{\ln 2}\approx 1.081
$$

注意单位：自然对数给出 nats，除以 $\ln 2$ 才是 bits。更重要的是，**交叉熵永远是“每 token”的量**，而 token 的粒度由分词器决定。把一段 100 字节的文本分别用两个分词器编码：A 切成 40 个 token、平均每 token 交叉熵 0.6 nats，总计 24 nats；B 切成 60 个 token、平均 0.5 nats，总计 30 nats。按 token 看 B 似乎更好，但换算成 bits-per-byte 后，A 是 $\frac{24}{\ln 2\times 100}\approx 0.346$，B 是 $\frac{30}{\ln 2\times 100}\approx 0.433$，反而是 A 更优。比较不同词表的模型时，只报“每 token 困惑度”会得到误导性结论，必须统一到每字节或每字符。

### 分词在完整管线中的位置

一条文本进入模型，通常要走这样一条流水线：

1. **规范化**：Unicode NFKC、全半角统一、是否小写、是否合并连续空白。代码与数学文本通常保留大小写。
2. **预切分（pre-tokenization）**：用正则或空白把文本切成“词块”，例如 GPT-2 的正则会把空格、标点、数字与字母分开；预切分决定了 BPE 统计的边界。
3. **子词切分**：对每个词块应用学好的合并规则或词表查询，得到 token 串。
4. **映射成 id**：token 到整数 id，查嵌入矩阵 $E\in\mathbb{R}^{V\times d}$ 得到向量，送入 Transformer。
5. **解码**：把 token 字符串拼接还原文本。注意这未必是严格逆变换——规范化、大小写合并与空白处理都可能在往返中丢失信息。

由此可以看清分词器的两个核心输出：**词表大小 $V$** 与**序列长度 $T$**。$V$ 决定嵌入矩阵与输出 softmax 的规模，$T$ 决定注意力 $O(T^2)$ 的计算量、KV Cache 占用量、位置编码长度与 API 账单。分词本质上是在这两个量之间做权衡。

## 词表大小的账本：嵌入矩阵、压缩率与 OOV

### 嵌入矩阵与输出头

词表里的每个 token 对应嵌入矩阵的一行，因此嵌入层参数量为 $V\times d$。如果输入嵌入与输出投影**不共享权重**（untied），还要再算一个 $d\times V$ 的输出头，总参数量为 $2Vd$；若共享权重（tied），则为 $Vd$。以 $d=4096$ 为例：

| 词表 $V$ | 单矩阵 $Vd$ | 双矩阵 $2Vd$ | 词表来源 |
| --- | --- | --- | --- |
| `32,000` | `131.1M` | `262.1M` | Llama-2 7B |
| `50,257` | `205.9M` | `411.7M` | GPT-2 |
| `128,256` | `525.3M` | `1,050.7M` | Llama-3 8B |
| `150,000`（约） | `614.4M` | `1,228.8M` | 多语大词表模型 |

表中参数量统一按 $d=4096$ 估算，“词表来源”只说明该词表规模的出处；GPT-2 的实际 $d=768$，后文单独计算。

**代入数字**：Llama-2 7B 的词表 $V=32{,}000$、$d=4096$、输入输出不共享，嵌入与输出头合计约 $262.1\text{M}$，在 $6.74\text{B}$ 总参数中约占 $3.9\%$。而 GPT-2 small 的词表 $V=50{,}257$、$d=768$，嵌入与输出共享（二者共用同一个矩阵），仅嵌入一项就有 $38.6\text{M}$，占 $124\text{M}$ 总参数的约 $31\%$。也就是说，**词表成本对中小模型极其沉重，对大模型则相对温和**。

输出头还带来每 token 的正向计算：一次 $d\times V$ 的矩阵乘约需 $2Vd$ FLOPs，外加 $V$ 次 exp 与求和。GPT-2 small 中，输出头约占每 token 前向 FLOPs 的 $31\%$；而 7B 级模型中这一比例降到约 $2\%$。这解释了一个常见现象：小模型往往倾向使用更小的词表，而大模型更有余裕承载 10 万以上的大词表。

```svg
<!-- caption: 图 1-1：d=4096 时词表规模与嵌入/输出头参数量的关系，双矩阵口径下 150k 词表约为 32k 的 4.7 倍 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">词表规模 vs 嵌入/输出头参数量（d = 4096，单位：十亿参数）</text>

  <rect x="176" y="42" width="15" height="12" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="197" y="52" font-size="10" fill="var(--svg-ink)">单矩阵 Vd（共享权重）</text>
  <rect x="404" y="42" width="15" height="12" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="425" y="52" font-size="10" fill="var(--svg-ink)">双矩阵 2Vd（输入输出不共享）</text>

  <!-- grid and y axis -->
  <line x1="95" y1="300" x2="768" y2="300" stroke="var(--svg-border)" stroke-width="1.4"/>
  <line x1="95" y1="256" x2="768" y2="256" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="95" y1="212" x2="768" y2="212" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="95" y1="167" x2="768" y2="167" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="95" y1="123" x2="768" y2="123" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <line x1="95" y1="79" x2="768" y2="79" stroke="var(--svg-border)" stroke-width="0.7" stroke-dasharray="4 4"/>
  <text x="86" y="304" text-anchor="end" font-size="10" fill="var(--svg-muted)">0</text>
  <text x="86" y="260" text-anchor="end" font-size="10" fill="var(--svg-muted)">0.25</text>
  <text x="86" y="216" text-anchor="end" font-size="10" fill="var(--svg-muted)">0.50</text>
  <text x="86" y="171" text-anchor="end" font-size="10" fill="var(--svg-muted)">0.75</text>
  <text x="86" y="127" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.00</text>
  <text x="86" y="83" text-anchor="end" font-size="10" fill="var(--svg-muted)">1.25</text>
  <text x="24" y="196" text-anchor="middle" font-size="10" fill="var(--svg-muted)" transform="rotate(-90 24 196)">参数量（十亿）</text>

  <!-- V=32,000: single 0.131, double 0.262 -->
  <rect x="133" y="277" width="38" height="23" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="152" y="271" text-anchor="middle" font-size="10" fill="var(--svg-ink)">0.13</text>
  <rect x="177" y="254" width="38" height="46" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="196" y="248" text-anchor="middle" font-size="10" fill="var(--svg-ink)">0.26</text>
  <text x="175" y="318" text-anchor="middle" font-size="10" fill="var(--svg-ink)">32,000</text>
  <text x="175" y="334" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Llama-2 7B</text>

  <!-- V=50,257: single 0.206, double 0.412 -->
  <rect x="298" y="264" width="38" height="36" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="317" y="258" text-anchor="middle" font-size="10" fill="var(--svg-ink)">0.21</text>
  <rect x="342" y="227" width="38" height="73" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="361" y="221" text-anchor="middle" font-size="10" fill="var(--svg-ink)">0.41</text>
  <text x="340" y="318" text-anchor="middle" font-size="10" fill="var(--svg-ink)">50,257</text>
  <text x="340" y="334" text-anchor="middle" font-size="10" fill="var(--svg-muted)">GPT-2 词表</text>

  <!-- V=128,256: single 0.525, double 1.051 -->
  <rect x="463" y="207" width="38" height="93" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="482" y="201" text-anchor="middle" font-size="10" fill="var(--svg-ink)">0.53</text>
  <rect x="507" y="114" width="38" height="186" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="526" y="108" text-anchor="middle" font-size="10" fill="var(--svg-ink)">1.05</text>
  <text x="505" y="318" text-anchor="middle" font-size="10" fill="var(--svg-ink)">128,256</text>
  <text x="505" y="334" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Llama-3 8B</text>

  <!-- V=150,000: single 0.614, double 1.229 -->
  <rect x="628" y="191" width="38" height="109" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="647" y="185" text-anchor="middle" font-size="10" fill="var(--svg-ink)">0.61</text>
  <rect x="672" y="83" width="38" height="217" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="691" y="77" text-anchor="middle" font-size="10" fill="var(--svg-ink)">1.23</text>
  <text x="670" y="318" text-anchor="middle" font-size="10" fill="var(--svg-ink)">150,000</text>
  <text x="670" y="334" text-anchor="middle" font-size="10" fill="var(--svg-muted)">多语词表</text>

  <text x="400" y="352" text-anchor="middle" font-size="10" fill="var(--svg-muted)">双矩阵口径下，150k 词表的嵌入开销约是 32k 词表的 4.7 倍；这也是小模型偏爱小词表的原因。</text>
</svg>
```

### 压缩率、上下文窗口与 OOV

词表越大，常见片段越容易被整体收入词表，序列就越短；词表越小，序列越长。经验上，英文在主流 tokenizer 下约 3–4 个字符对应 1 个 token，一个 token 大致相当于 0.75 个英文单词；中文则高度依赖词表：早期 5 万级英文词表上，一个汉字常被拆成 2–3 个 UTF-8 字节 token，而 12 万级多语词表可以把常见汉字与高频词合并，接近 1 个汉字 1 个 token，部分高频词甚至 2–3 个汉字 1 个 token。

**代入数字**：同一篇 10,000 字的中文文档，若分词器 A 平均每字 2 个 token，得到 20,000 个 token；分词器 B 平均每字 1 个 token，得到 10,000 个 token。二者带来的后果是：

- 注意力分数矩阵大小从 $2\times 10^8$ 量级降到 $1\times 10^8$ 量级，按 $O(T^2)$ 算正好差 **4 倍**；
- 解码时的 KV Cache 与 token 数成正比，差 **2 倍**；
- 若模型上下文上限为 16k token，A 直接放不下，B 恰好能放下；
- 按 token 计费时，成本直接差一倍。

**OOV（Out-of-Vocabulary）** 是另一条线索。按词切分时，没见过的词只能映射成 `[UNK]`，模型无法理解；按字符切分没有 OOV，但序列极长；子词切分介于两者之间：常见词保持完整，罕见词退化成更小的片段。字节级 BPE 更进一步，以 256 个字节为最小单元，任何 Unicode 文本、代码、颜文字都能被编码，**OOV 被彻底消除**，代价是一个汉字可能需要多个字节 token。

| 粒度 | 序列长度 | 语义完整性 | OOV | 典型做法 |
| --- | --- | --- | --- | --- |
| 词（word） | 最短 | 最好 | 严重 | 早期统计 MT |
| 字符（char） | 很长 | 偏弱 | 无 | 中文早期模型 |
| 子词（subword） | 适中 | 较好 | 很少 | BERT、T5、Llama |
| 字节（byte） | 偏长 | 需从字节学起 | 无 | GPT-2、tiktoken、Llama-3 |

把上面两笔账写成 20 行脚本，选型时可以立刻估算词表成本与上下文占用：

```python
configs = [("Llama-2 7B", 32000, 4096, False), ("GPT-2 small", 50257, 768, True),
           ("Llama-3 8B", 128256, 4096, False), ("多语 150k", 150000, 4096, False)]
for name, V, d, tied in configs:
    single = V * d
    total = single if tied else 2 * single
    print(f"{name:12s} V={V:6d} d={d:4d} 单矩阵={single/1e6:6.1f}M 实际嵌入开销={total/1e6:7.1f}M")

print("--- 10,000 字中文文档的上下文账本 ---")
for tpc in (1.0, 2.0):
    T = int(10000 * tpc)
    print(f"{tpc:.0f} token/字: tokens={T:6d}, 16k 窗口可容纳={T <= 16384}, 注意力元素={T*T/1e8:.1f} 亿")
```

预期输出（最后一行说明 `tied` 参数：GPT-2 共享嵌入与输出头，其余按不共享计）：

```text
Llama-2 7B   V= 32000 d=4096 单矩阵= 131.1M 实际嵌入开销=  262.1M
GPT-2 small  V= 50257 d= 768 单矩阵=  38.6M 实际嵌入开销=   38.6M
Llama-3 8B   V=128256 d=4096 单矩阵= 525.3M 实际嵌入开销= 1050.7M
多语 150k      V=150000 d=4096 单矩阵= 614.4M 实际嵌入开销= 1228.8M
--- 10,000 字中文文档的上下文账本 ---
1 token/字: tokens= 10000, 16k 窗口可容纳=True, 注意力元素=1.0 亿
2 token/字: tokens= 20000, 16k 窗口可容纳=False, 注意力元素=4.0 亿
```

## BPE 算法：从字符词表到子词词表

### 训练：频数加权的相邻对统计

**Byte Pair Encoding（BPE）** 的思想简单到近乎粗暴：从最小单元（字符或字节）出发，反复把语料中**最高频的相邻符号对**合并成一个新符号，直到词表达到目标大小。它最初是数据压缩算法，2016 年被引入神经机器翻译后成为主流子词方案。

给定语料，BPE 训练的完整流程是：

1. 统计每个词的频次，并在词尾附加 `</w>` 作为词边界标记（字节级实现则用预切分正则代替）。
2. 初始词表为所有出现过的字符（或 256 个字节）。
3. 每轮统计所有相邻符号对的**频数加权计数**：一个词出现 $f$ 次，它内部的每个相邻对就贡献 $f$。
4. 选计数最高的对 $(a,b)$ 合并为新符号 $ab$，加入词表；频数并列时按事先约定的规则打破（教材实现取字典序最小，工业实现各有不同）。
5. 重复直到词表达到目标 $V$，或所有对频数降到 1 以下（合并无收益）。

为了让手算可控，取一个经典的小语料：

| 词 | 频次 | 初始切分 |
| --- | --- | --- |
| `low` | 5 | `l o w </w>` |
| `lower` | 2 | `l o w e r </w>` |
| `newest` | 6 | `n e w e s t </w>` |
| `widest` | 3 | `w i d e s t </w>` |

初始词表有 11 个符号 `l,o,w,e,r,n,s,t,i,d,</w>`，共 95 个符号实例。对初始切分统计相邻对，前几名是：`(e,s)` 9 次（来自 `newest` 6 次与 `widest` 3 次）、`(s,t)` 9 次、`(t,</w>)` 9 次、`(w,e)` 8 次（`lower` 2 次与 `newest` 6 次）、`(l,o)` 与 `(o,w)` 各 7 次。三个并列 9 次的对中取字典序最小的 `(e,s)`。逐步手算如下（“候选”列给出该步频数最高的三个对）：

| 轮次 | 候选对（计数） | 选中并合并 | 关键变化 |
| --- | --- | --- | --- |
| 1 | `(e,s)` 9, `(s,t)` 9, `(t,</w>)` 9 | `e+s → es` | `newest`、`widest` 中出现 `es` |
| 2 | `(es,t)` 9, `(t,</w>)` 9, `(l,o)` 7 | `es+t → est` | 两个词变为 `est` |
| 3 | `(est,</w>)` 9, `(l,o)` 7, `(o,w)` 7 | `est+</w> → est</w>` | 词尾被吸收 |
| 4 | `(l,o)` 7, `(o,w)` 7, `(e,w)` 6 | `l+o → lo` | `low`、`lower` 变为 `lo` |
| 5 | `(lo,w)` 7, `(e,w)` 6, `(n,e)` 6 | `lo+w → low` | `low` 成为整体 |
| 6 | `(e,w)` 6, `(n,e)` 6, `(w,est</w>)` 6 | `e+w → ew` | `newest` 变为 `n ew est</w>` |
| 7 | `(ew,est</w>)` 6, `(n,ew)` 6, `(low,</w>)` 5 | `ew+est</w> → ewest</w>` | 尾部继续变长 |
| 8 | `(n,ewest</w>)` 6, `(low,</w>)` 5, `(d,est</w>)` 3 | `n+ewest</w> → newest</w>` | `newest` 成为一个 token |

8 次合并后，四个词的切分变成：

- `low` → `low` `</w>`
- `lower` → `low` `e` `r` `</w>`
- `newest` → `newest</w>`
- `widest` → `w` `i` `d` `est</w>`

词表共 11 个基础符号加 8 个合并产物，$|V|=19$。注意 `est</w>` 同时服务了 `newest` 与 `widest`，这正是子词共享的威力：即使遇到没见过的词，也能拆成已有片段。编码时**按学到的合并顺序**依次应用，遇到重叠时从左到右取第一个匹配，而不是重新统计频数。于是新词 `lowest` 被编码为 `low` + `est</w>`，`newer` 被编码为 `n` + `ew` + `e` + `r` + `</w>`——后者虽然切得碎，但每个片段都在词表里，不会出现 `[UNK]`。

```svg
<!-- caption: 图 1-2：BPE 的 8 次合并序列与最终切分，词尾标记参与合并并决定编码结果 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">BPE 合并序列（8 次）与最终切分：词频加权 + 并列取字典序</text>

  <!-- Row 1: merges 1-4 -->
  <rect x="16" y="44" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="32" y="68" font-size="11" font-weight="700" fill="var(--svg-accent)">1</text>
  <text x="48" y="67" font-size="11" font-weight="700" fill="var(--svg-ink)">e + s → es</text>
  <text x="48" y="84" font-size="10" fill="var(--svg-muted)">频数 9 · 三者并列</text>

  <rect x="211" y="44" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="227" y="68" font-size="11" font-weight="700" fill="var(--svg-accent)">2</text>
  <text x="243" y="67" font-size="11" font-weight="700" fill="var(--svg-ink)">es + t → est</text>
  <text x="243" y="84" font-size="10" fill="var(--svg-muted)">频数 9 · 与 t+词尾并列</text>

  <rect x="406" y="44" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="422" y="68" font-size="11" font-weight="700" fill="var(--svg-accent)">3</text>
  <text x="438" y="67" font-size="11" font-weight="700" fill="var(--svg-ink)">est + &lt;/w&gt; → est&lt;/w&gt;</text>
  <text x="438" y="84" font-size="10" fill="var(--svg-muted)">频数 9 · 唯一最高</text>

  <rect x="601" y="44" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="617" y="68" font-size="11" font-weight="700" fill="var(--svg-accent)">4</text>
  <text x="633" y="67" font-size="11" font-weight="700" fill="var(--svg-ink)">l + o → lo</text>
  <text x="633" y="84" font-size="10" fill="var(--svg-muted)">频数 7 · 与 o+w 并列</text>

  <!-- Row 2: merges 5-8 -->
  <rect x="16" y="106" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="32" y="130" font-size="11" font-weight="700" fill="var(--svg-accent)">5</text>
  <text x="48" y="129" font-size="11" font-weight="700" fill="var(--svg-ink)">lo + w → low</text>
  <text x="48" y="146" font-size="10" fill="var(--svg-muted)">频数 7 · 唯一最高</text>

  <rect x="211" y="106" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="227" y="130" font-size="11" font-weight="700" fill="var(--svg-accent)">6</text>
  <text x="243" y="129" font-size="11" font-weight="700" fill="var(--svg-ink)">e + w → ew</text>
  <text x="243" y="146" font-size="10" fill="var(--svg-muted)">频数 6 · 多组并列</text>

  <rect x="406" y="106" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="422" y="130" font-size="11" font-weight="700" fill="var(--svg-accent)">7</text>
  <text x="438" y="129" font-size="10.5" font-weight="700" fill="var(--svg-ink)">ew + est&lt;/w&gt; → ewest&lt;/w&gt;</text>
  <text x="438" y="146" font-size="10" fill="var(--svg-muted)">频数 6 · 与 n+ew 并列</text>

  <rect x="601" y="106" width="184" height="52" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="617" y="130" font-size="11" font-weight="700" fill="var(--svg-accent)">8</text>
  <text x="633" y="129" font-size="10.5" font-weight="700" fill="var(--svg-ink)">n + ewest&lt;/w&gt; → newest&lt;/w&gt;</text>
  <text x="633" y="146" font-size="10" fill="var(--svg-muted)">频数 6 · 唯一最高</text>

  <!-- Final segmentation panel -->
  <rect x="16" y="172" width="768" height="172" rx="10" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="34" y="194" font-size="11" font-weight="700" fill="var(--svg-ink)">8 次合并后的切分：词表 |V| = 11 个基础符号 + 8 个合并产物 = 19</text>

  <text x="34" y="224" font-size="10" fill="var(--svg-muted)">low ×5</text>
  <rect x="132" y="209" width="44" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="154" y="224" text-anchor="middle" font-size="10" fill="var(--svg-ink)">low</text>
  <rect x="182" y="209" width="46" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="205" y="224" text-anchor="middle" font-size="10" fill="var(--svg-ink)">&lt;/w&gt;</text>

  <text x="34" y="254" font-size="10" fill="var(--svg-muted)">lower ×2</text>
  <rect x="132" y="239" width="44" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="154" y="254" text-anchor="middle" font-size="10" fill="var(--svg-ink)">low</text>
  <rect x="182" y="239" width="26" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="195" y="254" text-anchor="middle" font-size="10" fill="var(--svg-ink)">e</text>
  <rect x="214" y="239" width="26" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="227" y="254" text-anchor="middle" font-size="10" fill="var(--svg-ink)">r</text>
  <rect x="246" y="239" width="46" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="269" y="254" text-anchor="middle" font-size="10" fill="var(--svg-ink)">&lt;/w&gt;</text>

  <text x="34" y="284" font-size="10" fill="var(--svg-muted)">newest ×6</text>
  <rect x="132" y="269" width="86" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="175" y="284" text-anchor="middle" font-size="10" fill="var(--svg-ink)">newest&lt;/w&gt;</text>

  <text x="34" y="314" font-size="10" fill="var(--svg-muted)">widest ×3</text>
  <rect x="132" y="299" width="26" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="145" y="314" text-anchor="middle" font-size="10" fill="var(--svg-ink)">w</text>
  <rect x="164" y="299" width="26" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="177" y="314" text-anchor="middle" font-size="10" fill="var(--svg-ink)">i</text>
  <rect x="196" y="299" width="26" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="209" y="314" text-anchor="middle" font-size="10" fill="var(--svg-ink)">d</text>
  <rect x="228" y="299" width="58" height="21" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="257" y="314" text-anchor="middle" font-size="10" fill="var(--svg-ink)">est&lt;/w&gt;</text>

  <!-- Right side: unseen word encoding -->
  <text x="400" y="220" font-size="10" font-weight="700" fill="var(--svg-ink)">编码未见词：严格按合并顺序、从左到右贪心</text>
  <rect x="400" y="232" width="362" height="26" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="412" y="249" font-size="10.5" fill="var(--svg-ink)">lowest → low | est&lt;/w&gt;</text>
  <rect x="400" y="264" width="362" height="26" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="412" y="281" font-size="10.5" fill="var(--svg-ink)">newer → n | ew | e | r | &lt;/w&gt;</text>
  <text x="400" y="310" font-size="10" fill="var(--svg-muted)">词表只增不减；词尾标记让模型区分词中片段与词尾片段。</text>
</svg>
```

> [!NOTE]
> 词尾标记 `</w>` 让模型区分“词中的 es”与“词尾的 est”。如果没有它，`newest` 与 `estimate` 会共享更多无意义的片段，词边界信息也会丢失。字节级 BPE 不再需要 `</w>`，因为预切分正则已经承担了划界职责。

### 40 行 Python 实现与验证

下面的实现完整覆盖“统计词频 → 学合并 → 按合并顺序编码 → 解码”，可直接运行：

```python
from collections import Counter

WORDS = {"low": 5, "lower": 2, "newest": 6, "widest": 3}

def train_bpe(words, num_merges=8):
    """返回合并列表、词表与训练后的切分；并列时取字典序最小的对"""
    seqs = {w: list(w) + ["</w>"] for w in words}
    merges = []
    for _ in range(num_merges):
        pairs = Counter()
        for w, f in words.items():
            for a, b in zip(seqs[w], seqs[w][1:]):
                pairs[(a, b)] += f
        if not pairs: break
        a, b = min(pairs, key=lambda p: (-pairs[p], p))  # 频数最高，并列取字典序最小
        merges.append((a, b))
        for w in seqs:
            s, out, i = seqs[w], [], 0
            while i < len(s):
                if i + 1 < len(s) and s[i] == a and s[i + 1] == b:
                    out.append(a + b); i += 2
                else:
                    out.append(s[i]); i += 1
            seqs[w] = out
    chars = {c for w in words for c in list(w) + ["</w>"]}
    return merges, sorted(chars | {a + b for a, b in merges}), seqs

def encode(word, merges):
    s = list(word) + ["</w>"]
    for a, b in merges:                      # 严格按学到的合并顺序
        out, i = [], 0
        while i < len(s):
            if i + 1 < len(s) and s[i] == a and s[i + 1] == b:
                out.append(a + b); i += 2
            else:
                out.append(s[i]); i += 1
        s = out
    return s

merges, vocab, seqs = train_bpe(WORDS, num_merges=8)
print(f"merges = {merges}\n|V| = {len(vocab)} vocab = {vocab}")
for w in WORDS: print(w, "->", seqs[w])
print("encode('lowest') =", encode("lowest", merges))
print("encode('newer')  =", encode("newer", merges))
```

预期输出（与手算完全一致）：

```text
merges = [('e', 's'), ('es', 't'), ('est', '</w>'), ('l', 'o'), ('lo', 'w'), ('e', 'w'), ('ew', 'est</w>'), ('n', 'ewest</w>')]
|V| = 19 vocab = ['</w>', 'd', 'e', 'es', 'est', 'est</w>', 'ew', 'ewest</w>', 'i', 'l', 'lo', 'low', 'n', 'newest</w>', 'o', 'r', 's', 't', 'w']
low -> ['low', '</w>']
lower -> ['low', 'e', 'r', '</w>']
newest -> ['newest</w>']
widest -> ['w', 'i', 'd', 'est</w>']
encode('lowest') = ['low', 'est</w>']
encode('newer')  = ['n', 'ew', 'e', 'r', '</w>']
```

这个朴素实现每轮都要全量重扫语料，训练复杂度约为 $O(M\cdot N)$（$M$ 为合并次数，$N$ 为语料符号数）。真实训练会在预切分后的唯一词块上统计，用优先队列维护候选对计数、用链表维护切分，把复杂度压到 $O(N\log N)$ 量级；tiktoken 更进一步，直接以“合并优先级”数组对整个词块做贪心编码。

## WordPiece、Unigram 与字节级 BPE

### WordPiece：用似然增益代替频数

BERT 使用的 **WordPiece** 与 BPE 形似而神不同：它仍从字符出发、逐个合并相邻片段，但选择标准不是“谁出现得多”，而是“合并后对语言模型似然的提升有多大”：

$$
\text{score}(a,b)=\frac{p(ab)}{p(a)\,p(b)}
$$

其中 $p(\cdot)$ 由语料中的片段频数估计。这个比值接近点互信息（PMI）：只有当 $a$ 与 $b$ 的共现显著高于随机组合时，合并才有价值。因此 WordPiece 更愿意合并“经常一起出现且各自不常见”的搭配，而不像 BPE 那样被高频短语主导。编码阶段，WordPiece 采用**从左到右的最长匹配**，非词首片段加 `##` 前缀，例如 `playing` 切成 `play` `##ing`；词表里找不到的字符会用 `[UNK]` 兜底，BERT 还配有 `[CLS]`、`[SEP]`、`[MASK]` 等特殊 token。

### Unigram：先大后小，用 EM 剪枝

**Unigram** 走的是相反方向：先准备一个很大的候选词表（例如所有高频子串），把每个 token 视为独立符号，用 EM 算法估计每个 token 的概率：E 步用前向-后向算法计算每个 token 在语料中的期望出现次数，M 步更新概率；然后反复删掉“删掉后语料负对数似然上升最少”的一批 token，直到词表达到目标大小。编码不再是合并规则，而是在所有可能切分中寻找概率最大的那条路径：

$$
\hat{\mathbf{t}}=\arg\max_{\mathbf{t}\in\mathcal{T}(x)}\sum_{i=1}^{|\mathbf{t}|}\log p(t_i)
$$

$\mathcal{T}(x)$ 表示字符串 $x$ 的所有合法切分。这条式子用动态规划（Viterbi）在 $O(T\cdot |V|)$ 内求解。Unigram 的额外好处是天然支持**子词采样**：按概率从多条切分中采样，可以起到数据增强与正则化作用。SentencePiece 的 Unigram 模式（T5 等模型使用）以及字节回退机制，让它在多语种场景很受欢迎。

### 字节级 BPE：GPT-2 与 tiktoken 的选择

**字节级 BPE** 把基础单元从“字符”换成 256 个字节。任何文本先按 UTF-8 变成字节序列，再做 BPE 合并；因此词表天然覆盖所有 Unicode 字符、代码与 emoji，**不存在 OOV**。GPT-2 的词表是 256 个字节 + 50,000 次合并 + 1 个特殊 token，共 50,257；它先把字节映射成可打印的 Unicode 字符（避免空白与控制字符在序列化时出问题），并用正则做预切分。GPT-4 系列使用的 tiktoken（`cl100k_base` 约 10 万、`o200k_base` 约 20 万）同样基于字节级 BPE，只是把预切分正则和合并优先级做得更精细；Llama-3 也改用 128,256 的字节级 BPE 词表。相比之下，Llama-1/2 使用 SentencePiece 的 BPE 模式（32k 词表，以 `▁` 表示空格）——这也是为什么不同模型的“32k 上下文”能容纳的实际文本量并不相同。

| 方法 | 基础单元 | 合并/选择准则 | 编码方式 | 代表模型 | OOV |
| --- | --- | --- | --- | --- | --- |
| BPE | 字符或字节 | 加权频数最大 | 按合并顺序贪心 | GPT-2、Llama-3、Qwen | 字节级无 |
| WordPiece | 字符 | 似然增益 $p(ab)/(p(a)p(b))$ | 最长匹配，`##` 续接 | BERT、DistilBERT | `[UNK]` |
| Unigram | 候选子串 | EM 概率 + 剪枝 | Viterbi 求最大概率切分 | T5、ALBERT、mT5 | 可字节回退 |
| 字节级 BPE | 256 字节 | 字节序列上的加权频数 | 按 rank 数组贪心 | GPT-2、tiktoken | 无 |

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 同一段中文的 token 数比预期多一倍，账单超支 | 选用了偏英文的词表，汉字被拆成多个字节 token | 用目标 tokenizer 实测语料压缩率；换多语词表或在领域语料上扩词表并继续预训练 |
| 训练 loss 正常，但推理输出乱码或重复 | 推理端 tokenizer 与训练端不一致（词表、特殊 token、规范化不同） | 固定 tokenizer 版本与哈希；检查 `bos/eos/pad`、`</w>` 与预切分逻辑 |
| 自己实现的 BPE 训练结果与预期不同 | 频数并列时的打破规则、或编码时未按 merge 顺序应用 | 明确并列规则；编码按 rank 顺序、从左到右非重叠匹配；用上面的小语料做回归测试 |
| 增大词表后小模型效果反而变差 | 嵌入与 softmax 占比过高，长尾 token 训练不足 | 做词表与模型规模的配比实验；对嵌入做 tying；检查低频 token 的梯度更新次数 |
| 用字数或字符数估算上下文与费用 | token 与字符不成固定比例，中文、代码、数字差异巨大 | 一律用目标 tokenizer 的 `encode` 长度估算；为特殊字符留余量 |
| 把 `</w>` 当成普通字符或忘记加词尾 | 词边界信息缺失，子词跨词合并 | 训练前显式加词尾或采用预切分正则；解码时正确处理词尾映射 |

## 本章小结

- 语言模型用链式法则把序列概率拆成逐 token 条件概率，训练目标是最小化逐 token 交叉熵，困惑度是其指数形式；比较不同分词器时必须用 bits-per-byte 等归一化指标。
- 分词器的两个输出——词表大小 $V$ 与序列长度 $T$——分别主导嵌入/输出头的参数与计算，以及注意力的二次开销、KV Cache 与上下文占用。
- BPE 从字符或字节出发，反复合并频数最高的相邻对；词尾标记、频数加权与并列打破规则共同决定最终词表；编码必须严格按合并顺序进行。
- WordPiece 用似然增益选对并做最长匹配，Unigram 用 EM 剪枝并通过 Viterbi 求最大概率切分，字节级 BPE 以 256 字节兜底、彻底消除 OOV。
- 词表大小不是越大越好：嵌入矩阵按 $Vd$ 线性增长，长尾 token 训练不足，但更大的词表能缩短序列、提升中文与代码的压缩率、扩大有效上下文。30k–150k 是现代模型的常见区间。

下一章我们会把这些 token 送进 Transformer：从自注意力的缩放点积出发，解释为什么必须除以 $\sqrt{d_k}$，并推导 RoPE 位置编码如何用复数旋转把相对位置写进点积。

## 动手练习与思考题

**练习 1**：某模型对 5 个真实 token 给出的条件概率依次为 $0.8,0.5,0.25,0.4,0.75$。
1. 求平均交叉熵（nats）、困惑度与 bits/token。
2. 若分词器 A 把同一段 100 字节的文本切成 40 个 token，平均交叉熵为 0.6 nats；分词器 B 切成 60 个 token，平均交叉熵为 0.5 nats。谁的分词效率更高？请用 bits-per-byte 说明。

<details>
<summary>参考答案与解题思路</summary>

1. 逐项取负自然对数：
   $$
   \mathcal{L}=-\frac{\ln 0.8+\ln 0.5+\ln 0.25+\ln 0.4+\ln 0.75}{5}
   =\frac{0.223+0.693+1.386+0.916+0.288}{5}\approx 0.701
   $$
   所以平均交叉熵约 $0.701$ nats/token，$\mathrm{PPL}=e^{0.701}\approx 2.016$，bits/token 为 $0.701/\ln 2\approx 1.012$。

2. 按 token 看，第二个分词器（0.5 nats/token）似乎更优；但换算到字节：
   - 40 token 方案总信息量 $40\times 0.6=24$ nats，bits/byte $=\frac{24}{\ln 2\times 100}\approx 0.346$；
   - 60 token 方案总信息量 $60\times 0.5=30$ nats，bits/byte $=\frac{30}{\ln 2\times 100}\approx 0.433$。

   bits/byte 越低，说明对原始字节的压缩与预测越好，因此 **40 token 方案更优**。这也说明“每 token 困惑度”不能在词表不同的模型之间直接比较：token 切得越碎，单步预测往往越容易，但 token 总数更多。

</details>

**练习 2**：沿用本章语料 `low×5, lower×2, newest×6, widest×3`，且并列时取字典序最小的对。
1. 完成第 3 次合并（得到 `est</w>`）后，列出频数最高的三组候选对；第 4 次合并选择哪一对？为什么？
2. 若只训练 5 次合并，`newest`、`lowest`、`widest` 分别会被切成什么？
3. 若把词尾标记 `</w>` 去掉，初始候选对频数会发生什么变化？至少举出一组受影响的计数。

<details>
<summary>参考答案与解题思路</summary>

1. 第 3 次合并后，四个词为：`low` → `l o w </w>`（×5），`lower` → `l o w e r </w>`（×2），`newest` → `n e w est</w>`（×6），`widest` → `w i d est</w>`（×3）。候选对为 `(l,o)` 7、`(o,w)` 7、`(e,w)` 6、`(n,e)` 6、`(w,est</w>)` 6。最高三组是 `(l,o)` 7、`(o,w)` 7、`(e,w)` 6；`(l,o)` 与 `(o,w)` 并列第一，按字典序取 `(l,o)`，合并为 `lo`。

2. 只训练 5 次合并，合并列表为 `e+s`、`es+t`、`est+</w>`、`l+o`、`lo+w`，最终切分为：
   - `newest` → `n` `e` `w` `est</w>`（第 6 次 `e+w` 尚未发生）；
   - `lowest`（未见过）→ `low` `est</w>`；
   - `widest` → `w` `i` `d` `est</w>`。

3. 去掉 `</w>` 后，`est` 与 `est</w>` 不再被区分，`newest` 末尾的 `(s,t)` 与 `(t,</w>)` 变成普通的 `(s,t)`，`(t,</w>)` 消失；同时 `(w,</w>)` 的 5 次计数消失，`(est,</w>)` 也不复存在，合并顺序会被彻底改写，`est</w>` 无法形成。词边界信息丢失后，`newest` 与 `estimate` 中的 `est` 会被混同。

</details>

**练习 3**：某开源模型词表 $V=128{,}256$，隐藏维度 $d=4096$，输入嵌入与输出头不共享。
1. 计算嵌入矩阵与输出头的参数量；若模型总参数为 8B，二者占比多少？
2. 同一篇 10,000 字中文文档，分词器 A 平均每字 2 token，分词器 B 平均每字 1 token。若上下文窗口为 16k token，谁能装下？两者的注意力分数矩阵规模与 KV Cache 相差多少倍？

<details>
<summary>参考答案与解题思路</summary>

1. 单矩阵 $Vd=128{,}256\times 4096=525{,}336{,}576\approx 525.3\text{M}$；两个矩阵合计约 $1{,}050.7\text{M}$，即约 $1.05\text{B}$。占 8B 的约 $13.1\%$。这说明大词表在 8B 级模型上已经是不容忽视的开销，也是很多模型选择共享嵌入与输出权重的原因之一。

2. A 得到 $10{,}000\times 2=20{,}000$ token，超过 16k 窗口，装不下；B 得到 $10{,}000$ token，可以装下。注意力分数矩阵的元素数为 $T^2$，二者之比为 $(20{,}000/10{,}000)^2=4$；KV Cache 与 token 数成正比，比值 $2$。

</details>

**练习 4**：假设你要为一个面向中文法律文书的模型设计分词器，团队在 32k 词表与 150k 词表之间争论。请从嵌入参数、序列长度、领域术语覆盖、训练数据量与多语扩展五个角度给出你的建议，并给出至少两个可量化的估算。

<details>
<summary>参考答案与解题思路</summary>

- **嵌入参数**：在 $d=4096$、输入输出不共享时，32k 词表约 $262\text{M}$，150k 约 $1.23\text{B}$；若模型是 7–8B 级，后者会额外增加近 1B 参数，训练与推理都更贵。若共享权重，则分别为约 $131\text{M}$ 与 $614\text{M}$，差距仍接近 0.5B。
- **序列长度**：法律文书术语密集，大词表能把“原告”“举证责任”等高频词合并，中文 token 数可从约 1.5–2 token/字降到约 1 token/字；10 万字文书对应的序列长度与 KV Cache 成正比，注意力开销按平方下降，长文档场景收益明显。
- **领域术语覆盖**：32k 词表会把大量法条术语拆碎，模型需要从片段重新组合语义；150k 可以收录更多术语，但若领域语料不足，长尾 token 训练不充分，反而“占着词表却学不好”。建议在通用词表基础上做领域增量合并，并保留字节回退。
- **训练数据量**：词表越大，每个 token 的统计量越稀疏。150k 词表需要更大、更多样的语料，否则高频 token 与长尾 token 的更新次数差距会更极端；可以用“每个 token 至少出现 N 次”的准则筛掉长尾。
- **多语扩展**：若未来要支持多语种或代码，150k 的字节级 BPE 扩展性更好；32k 虽然省参数，但会显著推高非中英文文本的 token 数。
- **可量化建议**：先在目标语料上分别训练 32k 与 150k 词表，比较压缩率（token/字）与每字 bits；若 150k 能把中文 token 数降低 30% 以上，且嵌入参数占比不超过总参数的 15%，再结合长文档场景决定。若模型小、数据少、以短文本为主，32k 更稳妥；若长文档多、术语多、算力充足，可折中选 64k–100k。

</details>
