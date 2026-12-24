---
category: 系统开发与人工智能
date: 2026-12-23
draft: false
series: llm
series_order: 1
series_title: 大模型
tags: [大模型, LLM, Transformer, 深度学习]
title: 大模型 01 · 分词、BPE 与词表：从字节到 token
summary: 学完能用目标分词器实测中文与代码的 token 数，算清上下文、显存和调用账单；手写可运行 BPE，附预算脚本、排错步骤与面试速答，几分钟就能上手。
---

## 本章目标与前置知识

把一个句子送进大模型之前，它要先经过一道看似朴素、却深刻决定模型效率与成本的关卡：**分词（tokenization）**。模型并不直接阅读汉字、字母或字节，而是阅读一串整数 token id；文本被切成什么形状，直接决定了序列长度、嵌入矩阵大小、推理显存与计费，也决定了模型能“看见”多长的上下文。很多人把分词当作训练前的琐碎预处理，直到发现同一段中文在不同 tokenizer 下 token 数相差一倍、账单翻倍、上下文窗口突然装不下，才意识到它是整个系统里最容易被低估的杠杆。

读完本章你应当能够：

- 用目标 tokenizer 实测一段中文、英文或代码的 token 数，把它换算成上下文占用、KV Cache 与 API 费用，而不是拿“字数”拍脑袋。
- 解释词表大小 `V` 与序列长度 `T` 各自决定什么账本，并对 32k、50k、128k、150k 词表做嵌入显存与压缩率的选型估算。
- 手算并写出可运行的 BPE：加权频数、词尾标记、并列打破规则、严格按合并顺序编码，一个都不含糊。
- 区分 BPE、WordPiece、Unigram 与字节级 BPE 的编码行为，能排查词表、特殊 token、`</w>`/`##`/`▁` 与 chat template 不一致。
- 面试能答清 next-token prediction、交叉熵/困惑度、bits-per-byte、压缩率与“词表是不是越大越好”，并给出能落地的数字。

**前置知识**：条件概率、对数的基本运算、softmax 的定义，以及能读懂简单的 Python。本章不要求实现 Transformer，后续第 2 章会补上注意力。

## 程序员视角：这章用在哪

你调用大模型 API 时，账单按 token 计费，上下文窗口按 token 截断，RAG 的切块大小、Agent 的历史裁剪、流式输出的预算，全都要用 token 而不是字数来算。同一篇 1 万字的中文需求文档，用英文偏重的旧词表可能要 2 万 token，用 12 万级多语词表大约 1 万 token：前者直接撑爆 16k 窗口，后者还能留出回答空间；RAG 里切块粒度不对，检索召回和费用会一起变差。很多“模型答到一半忘了前文”“账单莫名翻倍”的工单，根因不在模型，而在 token。

私有化部署和微调时，分词器更是配置一致性的一部分。vLLM、llama.cpp、Hugging Face `transformers` 都要读同一个 tokenizer 目录；训练端和推理端的词表、BOS/EOS、chat template 稍有差异，就会出现乱码、重复、答非所问。微调前还要数一遍数据有多少 token，判断要租几卡、跑几轮；词表大小又直接占掉嵌入区和输出头的显存。把这些账算清，比背 BPE 论文更能省下真金白银。

常见工具链也值得熟悉：OpenAI 系用 `tiktoken`，开源模型用 Hugging Face `tokenizers` / `AutoTokenizer`，SentencePiece 系模型多带 `tokenizer.model`，推理框架通常提供 `/tokenize` 一类接口。面试里，分词器几乎是必问的“看似简单”：BPE 怎么合并、WordPiece 和 Unigram 差在哪、为什么比较模型要看 bits-per-byte、`</w>` 有什么用。本章的链式法则与 EM 推导可以先跳过，先记住“V 和 T 两个账本”与“必须实测”；等面试或要做领域扩词表时，再打开折叠块。

- **调 API / 做 RAG**：用目标 tokenizer 量 prompt 与文档，按 token 留出回答预算，再定切块大小与召回条数。
- **私有化部署**：锁死 tokenizer 版本与哈希，核对 BOS/EOS、特殊 token、chat template，别让推理框架自动升级词表。
- **微调与成本评估**：先统计训练语料的 token 总数，再估训练步数、租卡时长；词表越大，嵌入与输出头越占显存。
- **监控与账单**：把 `prompt_tokens`、`completion_tokens`、缓存命中 token 分开记，按请求维度出报表，异常先查 tokenizer 与截断策略。
- **面试与取舍**：先给结论和数量级，再举一个自己算过的例子；BPE 最优性、Unigram 的 EM 细节、Bit-level 编码可先跳过。

## 语言模型：从序列概率到 next-token prediction

### 链式法则、交叉熵与困惑度

语言模型最本质的定义，是给任意一个 token 序列 `x_1, ..., x_T` 分配一个概率。利用条件概率的链式法则，联合概率可以写成“每一步预测下一个 token”的连乘；这就是 **next-token prediction** 的全部含义。模型在第 `t` 步接收前文，输出词表上的 logits 向量，再经 softmax 变成概率分布。训练时我们最大化训练语料的对数似然，等价于最小化逐 token 平均交叉熵：

$$
\mathcal{L}(\theta)=-\frac{1}{T}\sum_{t=1}^{T}\log P_\theta(x_t\mid x_{<t}),\qquad \mathrm{PPL}=e^{\mathcal{L}}
$$

困惑度（Perplexity，PPL）的直观解释是：模型每一步平均在多少个“同等可能”的候选里犹豫。PPL 为 10，大致相当于每一步都在 10 个等概率 token 中盲选；数值越低，说明模型对下一个 token 越笃定。下面这段代码算一个 4-token 续写的交叉熵、PPL 与 bits/token，并演示为什么比较不同分词器必须做归一化：

```python
import math

# 模型给 4 个真实 token 的条件概率
probs = [0.5, 0.25, 0.5, 0.8]
ce = -sum(math.log(p) for p in probs) / len(probs)   # nats/token
print(f"CE = {ce:.3f} nats/token, PPL = {math.exp(ce):.3f}, bits/token = {ce / math.log(2):.3f}")

# 同一段 100 字节文本：A 切 40 token、B 切 60 token
for name, n_tok, ce_tok in [("A", 40, 0.6), ("B", 60, 0.5)]:
    total_nats = n_tok * ce_tok
    bpb = total_nats / (math.log(2) * 100)          # bits per byte
    print(f"{name}: tokens={n_tok}, total={total_nats:.1f} nats, bits-per-byte={bpb:.3f}")
```

预期输出：

```text
CE = 0.749 nats/token, PPL = 2.115, bits/token = 1.080
A: tokens=40, total=24.0 nats, bits-per-byte=0.346
B: tokens=60, total=30.0 nats, bits-per-byte=0.433
```

注意单位：自然对数给出 nats，除以 `ln 2` 才是 bits。更重要的是，**交叉熵永远是“每 token”的量**，而 token 的粒度由分词器决定。按 token 看，B 的 0.5 nats 似乎比 A 的 0.6 更好；换算成 bits-per-byte 后，A 的 0.346 反而小于 B 的 0.433，说明 A 对原始字节的压缩与预测更优。比较不同词表的模型时，只报“每 token 困惑度”会得到误导性结论，必须统一到每字节或每字符。

<details>
<summary>数学推导（可选看）：链式法则、softmax 交叉熵与 bits-per-byte 归一化</summary>

**（1）联合概率如何拆成逐 token 条件概率**

对任意序列，条件概率的链式法则给出：

$$
P_\theta(x_1,\dots,x_T)=\prod_{t=1}^{T}P_\theta(x_t\mid x_{<t}),\qquad x_{<t}=(x_1,\dots,x_{t-1})
$$

模型在第 `t` 步输出 logits，经 softmax 得到词表分布：

$$
P_\theta(x_t=j\mid x_{<t})=\frac{\exp(z_{t,j})}{\sum_{k=1}^{V}\exp(z_{t,k})}
$$

**（2）从最大似然到交叉熵**

最大化对数似然等价于最小化负对数似然，再对 token 数取平均，就得到逐 token 平均交叉熵。PPL 由定义 `exp(CE)` 得到；若换成以 2 为底的对数，则得到 bits/token，两者只差一个常数因子 `ln 2`。

**（3）bits-per-byte 的换算**

设一段文本有 `B` 个字节、被切成 `T` 个 token，平均每 token 交叉熵为 `ce`（nats），则总信息量为 `T * ce` nats，归一化到每字节：

$$
\mathrm{BPB}=\frac{T\cdot \mathrm{ce}}{B\ln 2}
$$

本例 A：`40 × 0.6 / (100 × ln 2) ≈ 0.346`；B：`60 × 0.5 / (100 × ln 2) ≈ 0.433`。因为分母是固定的原始字节数，BPB 可以在不同词表、不同模型之间直接比较；代价是它仍受文本分布与 tokenizer 影响，报告时应同时给出语料与 tokenizer 版本。

</details>

### 分词在完整管线中的位置

一条文本进入模型，通常要走这样一条流水线：

1. **规范化**：Unicode NFKC、全半角统一、是否小写、是否合并连续空白。代码与数学文本通常保留大小写。
2. **预切分（pre-tokenization）**：用正则或空白把文本切成“词块”，例如 GPT-2 的正则会把空格、标点、数字与字母分开；预切分决定了 BPE 统计的边界。
3. **子词切分**：对每个词块应用学好的合并规则或词表查询，得到 token 串。
4. **映射成 id**：token 到整数 id，查嵌入矩阵 `E`（形状 `V × d`）得到向量，送入 Transformer。
5. **解码**：把 token 字符串拼接还原文本。注意这未必是严格逆变换——规范化、大小写合并与空白处理都可能在往返中丢失信息。

由此可以看清分词器的两个核心输出：**词表大小 `V`** 与**序列长度 `T`**。它们各自决定一笔账，工程上要分开算：

| 输出 | 决定什么 | 工程后果 | 你能做什么 |
| --- | --- | --- | --- |
| 词表 `V` | 嵌入矩阵 `V×d`、输出头 `d×V`、softmax 宽度 | 显存、每 token 输出层计算、长尾 token 训练不足 | 选 tokenizer、做领域扩词表、共享嵌入与输出权重 |
| 序列长度 `T` | 注意力 `O(T²)` 计算、KV Cache、位置编码长度、API 用量 | 长文成本、并发能力、上下文能否装下、账单 | 选多语大词表、控制切块、压缩历史、缓存命中 |

## 词表大小的账本：嵌入矩阵、压缩率与 OOV

### 嵌入矩阵与输出头

词表里的每个 token 对应嵌入矩阵的一行，因此嵌入层参数量为 `V × d`。如果输入嵌入与输出投影**不共享权重**（untied），还要再算一个 `d × V` 的输出头，总参数量为 `2Vd`；若共享权重（tied），则为 `Vd`。以 `d = 4096` 为例：

| 词表 `V` | 单矩阵 `Vd` | 双矩阵 `2Vd` | 词表来源 |
| --- | --- | --- | --- |
| `32,000` | `131.1M` | `262.1M` | Llama-2 7B |
| `50,257` | `205.9M` | `411.7M` | GPT-2 |
| `128,256` | `525.3M` | `1,050.7M` | Llama-3 8B |
| `150,000`（约） | `614.4M` | `1,228.8M` | 多语大词表模型 |

表中参数量统一按 `d = 4096` 估算，“词表来源”只说明该词表规模的出处；GPT-2 的实际 `d = 768`，后文单独计算。

**代入数字**：Llama-2 7B 的词表 `V = 32,000`、`d = 4096`、输入输出不共享，嵌入与输出头合计约 `262.1M`，在 `6.74B` 总参数中约占 `3.9%`。而 GPT-2 small 的词表 `V = 50,257`、`d = 768`，嵌入与输出共享（二者共用同一个矩阵），仅嵌入一项就有 `38.6M`，占 `124M` 总参数的约 `31%`。也就是说，**词表成本对中小模型极其沉重，对大模型则相对温和**。

输出头还带来每 token 的正向计算：一次 `d × V` 的矩阵乘约需 `2Vd` FLOPs，外加 `V` 次 exp 与求和。GPT-2 small 中，输出头约占每 token 前向 FLOPs 的 `31%`；而 7B 级模型中这一比例降到约 `2%`。这解释了一个常见现象：小模型往往倾向使用更小的词表，而大模型更有余裕承载 10 万以上的大词表。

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

词表越大，常见片段越容易被整体收入词表，序列就越短；词表越小，序列越长。经验上，英文在主流 tokenizer 下约 3–4 个字符对应 1 个 token，一个 token 大致相当于 0.75 个英文单词；中文则高度依赖词表：早期 5 万级英文词表上，一个汉字常被拆成 2–3 个 UTF-8 字节 token，而 12 万级多语词表可以把常见汉字与高频词合并，接近 1 个汉字 1 个 token，部分高频词甚至 2–3 个汉字 1 个 token。**注意这是经验区间，不是可外推的常数：同一句话在不同版本 tokenizer 上就能差 20% 以上，预算必须实测。**

**代入数字**：同一篇 10,000 字的中文文档，若分词器 A 平均每字 2 个 token，得到 20,000 个 token；分词器 B 平均每字 1 个 token，得到 10,000 个 token。二者带来的后果是：

- 注意力分数矩阵大小从 `4 亿` 量级降到 `1 亿` 量级，按 `O(T²)` 算正好差 **4 倍**；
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
# 不同词表规模下的嵌入/输出头参数量，以及 1 万字中文文档的上下文账本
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

> [!NOTE]
> 词表不是越大越好：大词表把序列压短、中文与代码更省 token，但嵌入矩阵更大、长尾 token 训练更稀、输出层更宽。中小模型（小于 1B）用 32k 往往更划算，7B 以上用 128k 也常见；真正该做的是在**自己的语料**上测压缩率，再把嵌入参数占比与平均 token 数一起看。

## BPE 算法：从字符词表到子词词表

### 训练：频数加权的相邻对统计

**Byte Pair Encoding（BPE）** 的思想简单到近乎粗暴：从最小单元（字符或字节）出发，反复把语料中**最高频的相邻符号对**合并成一个新符号，直到词表达到目标大小。它最初是数据压缩算法，2016 年被引入神经机器翻译后成为主流子词方案。

给定语料，BPE 训练的完整流程是：

1. 统计每个词的频次，并在词尾附加 `</w>` 作为词边界标记（字节级实现则用预切分正则代替）。
2. 初始词表为所有出现过的字符（或 256 个字节）。
3. 每轮统计所有相邻符号对的**频数加权计数**：一个词出现 `f` 次，它内部的每个相邻对就贡献 `f`。
4. 选计数最高的对 `(a, b)` 合并为新符号 `ab`，加入词表；频数并列时按事先约定的规则打破（教材实现取字典序最小，工业实现各有不同）。
5. 重复直到词表达到目标 `V`，或所有对频数降到 1 以下（合并无收益）。

为了让手算可控，取一个经典的小语料：

| 词 | 频次 | 初始切分 |
| --- | --- | --- |
| `low` | 5 | `l o w </w>` |
| `lower` | 2 | `l o w e r </w>` |
| `newest` | 6 | `n e w e s t </w>` |
| `widest` | 3 | `w i d e s t </w>` |

初始词表有 11 个符号 `l, o, w, e, r, n, s, t, i, d, </w>`，共 95 个符号实例。对初始切分统计相邻对，前几名是：`(e,s)` 9 次（来自 `newest` 6 次与 `widest` 3 次）、`(s,t)` 9 次、`(t,</w>)` 9 次、`(w,e)` 8 次（`lower` 2 次与 `newest` 6 次）、`(l,o)` 与 `(o,w)` 各 7 次。三个并列 9 次的对中取字典序最小的 `(e,s)`。逐步手算如下（“候选”列给出该步频数最高的三个对）：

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

词表共 11 个基础符号加 8 个合并产物，`|V| = 19`。注意 `est</w>` 同时服务了 `newest` 与 `widest`，这正是子词共享的威力：即使遇到没见过的词，也能拆成已有片段。编码时**按学到的合并顺序**依次应用，遇到重叠时从左到右取第一个匹配，而不是重新统计频数。于是新词 `lowest` 被编码为 `low` + `est</w>`，`newer` 被编码为 `n` + `ew` + `e` + `r` + `</w>`——后者虽然切得碎，但每个片段都在词表里，不会出现 `[UNK]`。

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

这个朴素实现每轮都要全量重扫语料，训练复杂度约为 `O(M·N)`（`M` 为合并次数，`N` 为语料符号数）。真实训练会在预切分后的唯一词块上统计，用优先队列维护候选对计数、用链表维护切分，把复杂度压到 `O(N log N)` 量级；tiktoken 更进一步，直接以“合并优先级”数组对整个词块做贪心编码。

<details>
<summary>数学推导（可选看）：BPE 的目标函数、加权计数与复杂度</summary>

**（1）BPE 在优化什么**

把语料按某种子词切分编码后，总 token 数越少，序列越短、后续 Transformer 的注意力与 KV 成本越低。BPE 的每一次合并都贪心地减少当前语料的总 token 数：若符号对 `(a, b)` 在所有词块中的加权出现次数为 `c(a,b)`，合并它会让总 token 数减少 `c(a,b)`。因此“每轮取频数最高的对”就是在局部目标上做最速下降；它不保证全局最优，但便宜、稳定、可增量更新。

**（2）加权计数公式**

设词表（去重后的词块集合）为 `W`，词 `w` 在语料中出现 `f(w)` 次，当前切分为 `s(w)`，则：

$$
c(a,b)=\sum_{w\in W} f(w)\cdot \#\{(i,j):\ s_i=a,\ s_{i+1}=b\}
$$

词尾标记相当于把每个词的结束位置也变成一个可合并的符号，使 `est` 与 `est</w>` 成为不同的 token；这保留了“词中”与“词尾”的分布差异。

**（3）复杂度与工程实现**

朴素实现每轮扫描全部词块（总符号数 `N`），共 `M` 轮，时间 `O(MN)`；教材小语料 `N=95, M=8` 完全够用。工业实现只在唯一词块上统计（`N` 变成唯一词块数），用最大堆维护候选对、用双向链表或并查集维护切分，近似 `O(N log N)`；再配合预切分正则、缓存与并行，可以在几十 GB 语料上训练。注意并列规则会改变合并顺序，从而改变最终词表；复现论文或对齐某个模型时，必须使用其原始实现与并列规则。

</details>

## WordPiece、Unigram 与字节级 BPE

### WordPiece：用似然增益代替频数

BERT 使用的 **WordPiece** 与 BPE 形似而神不同：它仍从字符出发、逐个合并相邻片段，但选择标准不是“谁出现得多”，而是“合并后对语言模型似然的提升有多大”。这个比值接近点互信息（PMI）：只有当 `a` 与 `b` 的共现显著高于随机组合时，合并才有价值。因此 WordPiece 更愿意合并“经常一起出现且各自不常见”的搭配，而不像 BPE 那样被高频短语主导。编码阶段，WordPiece 采用**从左到右的最长匹配**，非词首片段加 `##` 前缀，例如 `playing` 切成 `play` `##ing`；词表里找不到的字符会用 `[UNK]` 兜底，BERT 还配有 `[CLS]`、`[SEP]`、`[MASK]` 等特殊 token。

### Unigram：先大后小，用 EM 剪枝

**Unigram** 走的是相反方向：先准备一个很大的候选词表（例如所有高频子串），把每个 token 视为独立符号，用 EM 算法估计每个 token 的概率：E 步用前向-后向算法计算每个 token 在语料中的期望出现次数，M 步更新概率；然后反复删掉“删掉后语料负对数似然上升最少”的一批 token，直到词表达到目标大小。编码不再是合并规则，而是在所有可能切分中寻找概率最大的那条路径。这条路径用动态规划（Viterbi）在 `O(T·|V|)` 内求解。Unigram 的额外好处是天然支持**子词采样**：按概率从多条切分中采样，可以起到数据增强与正则化作用。SentencePiece 的 Unigram 模式（T5 等模型使用）以及字节回退机制，让它在多语种场景很受欢迎。

<details>
<summary>数学推导（可选看）：WordPiece 似然增益与 Unigram 的 Viterbi 目标</summary>

**（1）WordPiece 的合并准则**

对相邻片段 `a`、`b`，用语料中的片段频数估计概率，合并分数定义为：

$$
\mathrm{score}(a,b)=\frac{p(ab)}{p(a)\,p(b)}
$$

分子是 `a` 与 `b` 相邻合并后作为一个整体的概率，分母是二者独立出现概率的乘积。比值大于 1 表示共现超出独立假设，越大越值得合并；这与点互信息 `log(p(ab)/(p(a)p(b)))` 单调对应。WordPiece 每次选分数最高的对合并，直到达到目标词表或分数不再增长。

**（2）Unigram 的切分目标**

设候选词表为 `V`，每个 token `t` 有概率 `p(t)`。对字符串 `x`，所有合法切分组成集合 `T(x)`；Unigram 选择负对数似然最小（等价于概率最大）的切分：

$$
\hat{\mathbf{t}}=\arg\max_{\mathbf{t}\in\mathcal{T}(x)}\sum_{i=1}^{|\mathbf{t}|}\log p(t_i)
$$

因为目标对切分路径可加，可以用前向动态规划（Viterbi）在 `O(T·|V|)` 内求最优路径；训练时的 EM 中，E 步用前向-后向计算每个候选 token 的期望使用次数，M 步按期望次数重估 `p(t)`，再按“删除后损失上升最小”剪枝。剪枝后重新用 Viterbi 编码。

</details>

### 字节级 BPE：GPT-2 与 tiktoken 的选择

**字节级 BPE** 把基础单元从“字符”换成 256 个字节。任何文本先按 UTF-8 变成字节序列，再做 BPE 合并；因此词表天然覆盖所有 Unicode 字符、代码与 emoji，**不存在 OOV**。GPT-2 的词表是 256 个字节 + 50,000 次合并 + 1 个特殊 token，共 50,257；它先把字节映射成可打印的 Unicode 字符（避免空白与控制字符在序列化时出问题），并用正则做预切分。GPT-4 系列使用的 tiktoken（`cl100k_base` 约 10 万、`o200k_base` 约 20 万）同样基于字节级 BPE，只是把预切分正则和合并优先级做得更精细；Llama-3 也改用 128,256 的字节级 BPE 词表。相比之下，Llama-1/2 使用 SentencePiece 的 BPE 模式（32k 词表，以 `▁` 表示空格）——这也是为什么不同模型的“32k 上下文”能容纳的实际文本量并不相同。

| 方法 | 基础单元 | 合并/选择准则 | 编码方式 | 代表模型 | OOV |
| --- | --- | --- | --- | --- | --- |
| BPE | 字符或字节 | 加权频数最大 | 按合并顺序贪心 | GPT-2、Llama-3、Qwen | 字节级无 |
| WordPiece | 字符 | 似然增益比值 `p(ab)/(p(a)p(b))` | 最长匹配，`##` 续接 | BERT、DistilBERT | `[UNK]` |
| Unigram | 候选子串 | EM 概率 + 剪枝 | Viterbi 求最大概率切分 | T5、ALBERT、mT5 | 可字节回退 |
| 字节级 BPE | 256 字节 | 字节序列上的加权频数 | 按 rank 数组贪心 | GPT-2、tiktoken | 无 |

**选型时怎么想**：中文、日文、代码混排的业务，优先 100k 级以上的多语/字节级词表，省下的 token 往往比多出的嵌入参数更值钱；模型小于 1B、显存吃紧时，32k 词表更稳；需要完全消除 OOV、兼容任意符号时，选字节级 BPE 或带字节回退的 SentencePiece。部署时别只看“词表大小”，还要看 tokenizer 的预切分与 chat template 是否和你的数据/接口匹配。

## 面试高频与速查

**Q：为什么 tokenizer 会影响 API 账单和上下文窗口？** A：计费与截断都按 token。不同词表对同一段中文的 token 数可差近一倍；上下文窗口是 token 上限，不是字数上限。回答时补一句：所以预算要用目标 tokenizer 的 `encode` 长度来算，并为 system prompt、chat template 和输出留余量。

**Q：困惑度 PPL 和 bits-per-byte 有什么区别？为什么比较模型要用 BPB？** A：PPL 是 `exp(平均交叉熵)`，单位是“每 token”；不同词表把文本切成的 token 数不同，每 token 熵不能直接比。BPB 把总信息量除以原始字节数，分母统一，才能跨 tokenizer 比较；报告时同时给语料与 tokenizer 版本。

**Q：手算 BPE：`low×5, lower×2, newest×6, widest×3`，为什么第 1 次合并选 `(e,s)`？** A：加权计数下 `(e,s)`、`(s,t)`、`(t,</w>)` 都是 9，并列时按约定取字典序最小 `(e,s)`。注意频数是词频加权：`newest` 的每个相邻对贡献 6，`widest` 贡献 3，所以 `(e,s)` 是 6+3=9。并列规则不是小事，会改变整个合并序列。

**Q：BPE 编码时为什么必须按合并顺序、从左到右？** A：合并列表就是规则优先级。编码新词时按学到的顺序逐条应用，能合并就合并，所以 `lowest → low + est</w>`、`newer → n + ew + e + r + </w>`。如果直接查最长子串或重新统计频数，结果与训练时不一致，模型看到的就是分布外的切分。

**Q：BPE、WordPiece、Unigram 三者的核心区别？** A：BPE 按加权频数合并，编码按合并顺序贪心；WordPiece 按似然增益合并，编码用最长匹配并加 `##`；Unigram 从大候选集用 EM 剪枝，编码用 Viterbi 找最大概率切分，还能采样子词。字节级 BPE 把基础单元换成 256 字节，彻底消除 OOV。

**Q：词表是不是越大越好？** A：不是。大词表让序列更短、中文与代码更省 token，但嵌入与输出头按 `Vd` 增长、softmax 更宽、长尾 token 训练不足；小词表省参数但序列长，推高注意力与 KV 成本。用目标语料测压缩率、看嵌入占比、结合模型大小与调用量决定，30k–150k 是现代常见区间。

**Q：`</w>` 和 `##`、`▁` 分别是什么？** A：`</w>` 是 BPE 的词尾标记，让模型区分“词中片段”和“词尾片段”；`##` 是 WordPiece 的非词首后缀标记；`▁` 是 SentencePiece 表示空格的符号。它们都是切分约定，训练与推理必须一致，跨实现迁移时要重新核对。

**Q：训练 normal、推理乱码/重复，怎么查分词器？** A：先核对训练端与推理端的 tokenizer 文件哈希、词表大小、BOS/EOS/PAD、`</w>`/`##`/`▁` 与特殊 token；再对同一句话打印 `encode` 后的 id、`convert_ids_to_tokens` 与 `decode`；最后检查 chat template 是否多加了 BOS 或把角色标记当普通文本。不要只对 `model` 做版本锁，tokenizer 也要锁 revision。

**Q：给你一段 1 万字中文文档，怎么估 token 与费用？** A：先用目标 tokenizer 实测每字 token 数（中文常见 1–2 token/字），得到 `prompt_tokens`；按“输入单价 × prompt + 输出单价 × 预留输出”算单次费用，再乘日调用量；同时检查 `prompt + 输出 + 模板开销` 是否小于上下文窗口。要留 15%–25% 余量，流式与工具调用还要单算。

**一句话记住：**

- token 不是字，也不是词；预算必须用目标 tokenizer 实测。
- `V` 管嵌入与输出头的显存，`T` 管注意力、KV Cache、上下文与账单。
- BPE 看加权频数，WordPiece 看似然增益，Unigram 用 EM 剪枝加 Viterbi，字节级 BPE 无 OOV。
- 编码按合并顺序贪心；训练与推理的 tokenizer 必须锁版本、锁模板。
- 比较不同词表的模型，用 bits-per-byte，不用“每 token 困惑度”。

## 常见坑与失效场景

| 症状 | 根因 | 排查与修复 |
| --- | --- | --- |
| 同一段中文的 token 数比预期多一倍，账单超支 | 选用了偏英文的词表，汉字被拆成多个字节 token | 用目标 tokenizer 实测语料压缩率；换多语词表或在领域语料上扩词表并继续预训练 |
| 训练 loss 正常，但推理输出乱码或重复 | 推理端 tokenizer 与训练端不一致（词表、特殊 token、规范化不同） | 固定 tokenizer 版本与哈希；检查 `bos/eos/pad`、`</w>` 与预切分逻辑 |
| 自己实现的 BPE 训练结果与预期不同 | 频数并列时的打破规则、或编码时未按 merge 顺序应用 | 明确并列规则；编码按 rank 顺序、从左到右非重叠匹配；用上面的小语料做回归测试 |
| 增大词表后小模型效果反而变差 | 嵌入与 softmax 占比过高，长尾 token 训练不足 | 做词表与模型规模的配比实验；对嵌入做 tying；检查低频 token 的梯度更新次数 |
| 用字数或字符数估算上下文与费用 | token 与字符不成固定比例，中文、代码、数字差异巨大 | 一律用目标 tokenizer 的 `encode` 长度估算；为特殊字符留余量 |
| 把 `</w>` 当成普通字符或忘记加词尾 | 词边界信息缺失，子词跨词合并 | 训练前显式加词尾或采用预切分正则；解码时正确处理词尾映射 |
| 用户输入里的 `<|im_end|>`、`[INST]` 等被当成指令执行 | 用户文本未做特殊 token 转义，与 chat template 的标记冲突 | 对用户输入做特殊 token 过滤/转义；用 tokenizer 的 `add_special_tokens=False` 分段拼接；不要手拼模板字符串 |
| 推理端每轮自动升级 tokenizer 后，旧 checkpoint 效果变差 | 依赖 `latest` 或大小写不同的镜像，`tokenizer.json` 被替换 | 在部署清单中固定 tokenizer revision 与文件哈希；CI 里对 `tokenizer.json` 做校验 |
| 截断/流式输出末尾出现 `�` | 字节级 BPE 在 token 边界截断，切开了多字节 UTF-8 字符 | 尽量按字符/行边界截断；流式解码使用 `errors="replace"` 或保留足够字节再解码 |
| 同一句话在两套 SDK 里 token 数不同 | 一套用 `tiktoken`、一套用 HF tokenizer，预切分与特殊 token 不同 | 统一到同一实现并记录版本；对输入做“编码-解码”往返测试；计费与截断都以服务端为准 |

### 排错命令与定位步骤

先确认“是不是分词器问题”，再去查模型与参数。下面每一步都能留下可对比的证据；Windows 上可用 WSL/Git Bash 或对应的 PowerShell 命令。

**第 1 步：把 tokenizer 版本与关键配置钉死**

```bash
# 模型目录里与分词相关的文件；把哈希记进部署清单
ls -l tokenizer.json tokenizer.model tokenizer_config.json special_tokens_map.json
sha256sum tokenizer.json tokenizer_config.json 2>/dev/null

# 打印词表规模、特殊 token 与 chat template 是否齐全
python - <<'PY'
from transformers import AutoTokenizer
tok = AutoTokenizer.from_pretrained("./model", local_files_only=True)
for k in ("vocab_size", "bos_token_id", "eos_token_id", "pad_token_id", "unk_token_id"):
    print(k, "=", getattr(tok, k, None))
print("bos/eos token =", tok.bos_token, tok.eos_token)
print("has chat_template =", bool(getattr(tok, "chat_template", None)))
PY
```

示例输出（模型不同，值会不同）：

```text
vocab_size = 128256
bos_token_id = 128000
eos_token_id = 128001
pad_token_id = 128001
unk_token_id = None
bos/eos token = <|begin_of_text|> <|end_of_text|>
has chat_template = True
```

**第 2 步：对同一句话做“编码 → token 串 → 解码”往返**

```python
from transformers import AutoTokenizer

tok = AutoTokenizer.from_pretrained("./model", local_files_only=True)
text = "原告应当对举证责任承担举证证明责任。"
ids = tok.encode(text, add_special_tokens=False)
print("tokens:", len(ids), ids[:16])
print("pieces:", tok.convert_ids_to_tokens(ids[:16]))
back = tok.decode(ids)
print("roundtrip ok:", back == text)
```

若 `roundtrip ok` 为 `False`，先查规范化与空格合并；若 `pieces` 里出现大量 `Ġ`/`Ċ` 或单个字节片段，说明中文被拆得很碎，换多语词表或扩词表前先测压缩率。

**第 3 步：与计费/推理侧的 tokenizer 对照**

```python
import tiktoken

enc = tiktoken.get_encoding("cl100k_base")
text = "原告应当对举证责任承担举证证明责任。"
print("tiktoken tokens:", len(enc.encode(text)))
print("tiktoken pieces:", [enc.decode_single_token_bytes(i).decode("utf-8", "replace") for i in enc.encode(text)[:8]])
```

两套实现的数字不必相同，但你要知道**服务端按哪套计费、按哪套截断**；如果本地用 HF 估、线上按 tiktoken 计费，预算就会系统性偏差。

**第 4 步：把日志里的 token 用量拆开看**

```bash
# 假设推理服务把每次请求的 usage 写成 JSON 行；统计 prompt/completion 比例
grep '"usage"' logs/requests.jsonl | tail -n 5
python - <<'PY'
import json, statistics
rows = [json.loads(l)["usage"] for l in open("logs/requests.jsonl", encoding="utf-8")]
print("requests:", len(rows))
print("avg prompt:", round(statistics.mean(r.get("prompt_tokens", 0) for r in rows), 1))
print("avg completion:", round(statistics.mean(r.get("completion_tokens", 0) for r in rows), 1))
PY
```

若 `avg prompt` 突然翻倍，优先检查：是否换了 tokenizer、是否把工具返回的大段 JSON 原样塞进历史、是否 RAG 召回了过多长块、是否用户输入触发了模板重复拼接。定位到哪一层后，再决定是改切块、改历史裁剪还是换词表。

### 工程实践建议

- **预算先于选型**：先把目标业务语料各抽 100 条，用候选 tokenizer 实测 `tokens/字`、P50/P95 与最大上下文，再算单请求成本与并发容量。别用英文经验或“字数”拍数。
- **tokenizer 与模型一起版本化**：把 `tokenizer.json`、`tokenizer_config.json`、`special_tokens_map.json` 哈希写进部署清单；升级前用固定评测集做编码往返与输出抽样对比。
- **模板只走官方路径**：用 `apply_chat_template` 生成 prompt，不要手拼 `<|im_start|>` 等标记；用户内容与工具输出单独做特殊 token 转义。
- **预算要留余量**：`prompt + 预留输出 + 模板 + 工具结果` 至少留 15%–25% 窗口；流式输出按最大可能长度预留，别让回答被硬截断。
- **切块用 token 而不是字数**：RAG 按 300–600 token、10%–15% 重叠切；用 tokenizer 实测后再定字符数，检索与生成用同一把尺子。
- **监控按 token 维度**：分别统计输入、输出、缓存命中、重试与截断次数；日成本突变先看输入 token 与模型路由，再看单价。

## 实战小任务：给一段中文文档做 token 预算与计费

**目标（15–30 分钟）**：拿一段 2,000–3,000 字的中文业务文档（需求、合同、告警说明都行），用两套 tokenizer 量出 token 数，再算清单次请求成本、上下文余量与 RAG 切块建议，最后写一句能落地的结论。

**步骤 1：准备文本并实测 token 数**

把文档存成 `doc.txt`，运行下面的脚本；没装 `tiktoken` 就先 `pip install tiktoken`。如果你用的是私有模型，把 `AutoTokenizer` 分支换成自己的模型目录。

```python
# measure.py：实测同一文档在不同 tokenizer 下的 token 数，写入 measured.json
import json
from pathlib import Path

text = Path("doc.txt").read_text(encoding="utf-8")
print("chars =", len(text))

result = {}
try:
    import tiktoken
    for enc_name in ("cl100k_base", "o200k_base"):
        enc = tiktoken.get_encoding(enc_name)
        result[enc_name] = len(enc.encode(text))
except ImportError:
    print("未安装 tiktoken，请先 pip install tiktoken")

# 示例写死两份“已经量过”的结果时，可直接复用下面的预算脚本；
# 真实项目里把 result 写盘，由 budget.py 读取。
Path("measured.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print("measured =", result)
```

示例输出（以你的文本与 tokenizer 版本为准）：

```text
chars = 2600
measured = {'cl100k_base': 2140, 'o200k_base': 1780}
```

**步骤 2：用实测结果算预算与账单**

把 `measured.json` 里两套数字抄进下面的 `MEASURED`（或改成读文件），单价是**占位参数**，按你的供应商替换；这里只演示算法。

```python
# budget.py：输入实测 token 数，输出单请求成本、日成本与上下文余量
MEASURED = {"cl100k_base": 2140, "o200k_base": 1780}   # 来自步骤 1 的实测
IN_PRICE, OUT_PRICE = 0.5, 2.0        # 元 / 百万 token，占位单价，按实际替换
OUT_TOKENS = 800                      # 预留回答长度
TEMPLATE_OVERHEAD = 32                # system prompt + 模板等
CONTEXT = 8192
REQUESTS_PER_DAY = 1000

for name, prompt_tokens in MEASURED.items():
    used = prompt_tokens + OUT_TOKENS + TEMPLATE_OVERHEAD
    cost = (prompt_tokens * IN_PRICE + OUT_TOKENS * OUT_PRICE) / 1e6
    print(f"{name:12s} prompt={prompt_tokens} used={used} headroom={CONTEXT - used} "
          f"cost/req={cost:.6f}元 daily={cost * REQUESTS_PER_DAY:.3f}元")
    if used > CONTEXT:
        print("  ! 超过上下文窗口：先缩短 prompt 或换更大窗口的模型")
    print(f"  RAG 切块建议：约 {int(500 * 1.3)}–{int(600 * 1.3)} 字/块，重叠 10%–15%")
```

预期输出：

```text
cl100k_base  prompt=2140 used=2972 headroom=5220 cost/req=0.002670元 daily=2.670元
  RAG 切块建议：约 650–780 字/块，重叠 10%–15%
o200k_base   prompt=1780 used=2612 headroom=5580 cost/req=0.002490元 daily=2.490元
  RAG 切块建议：约 650–780 字/块，重叠 10%–15%
```

**步骤 3：写结论**

用三行交付：① 选哪个 tokenizer/模型（及理由）；② 单请求与日成本（标明单价是假设）；③ 上下文与切块方案（是否要留更多余量）。例如：“选 `o200k_base` 对应模型，prompt 比 `cl100k_base` 少 17%，日成本约降 7%，且 8k 窗口余量 5.5k；RAG 按 650 字/块、12% 重叠切。”

**预期输出**：`measured.json`、一份预算输出、一句结论。

**验收标准**：token 数来自实际 `encode` 长度而不是字数估算；成本公式正确（输入与输出分别乘单价）；上下文余量包含回答与模板开销；切块建议有 token 依据；能说出单价与 tokenizer 版本是假设/依赖项。

**可选扩展**：把 `CONTEXT` 改成 32768 或 131072 看余量变化；把输出长度从 800 调到 2000 观察成本结构变化；对同一文档用私有模型 tokenizer 再跑一遍，比较中文压缩率；把历史对话按 token 预算裁剪，写一个 `trim_history(messages, budget)` 函数并测试。

## 本章小结

- 分词的真正产物是 `V`（词表大小）与 `T`（序列长度）：前者主导嵌入/输出头显存与输出层计算，后者主导注意力、KV Cache、上下文与账单。
- 语言模型用链式法则把序列概率拆成逐 token 条件概率，训练最小化逐 token 交叉熵，困惑度是其指数；跨词表比较必须用 bits-per-byte 等按原始字节归一化的指标。
- BPE 从字符或字节出发，按加权频数合并相邻对；词尾标记、并列打破规则与“严格按合并顺序编码”共同决定最终行为，小语料手算与 40 行实现可以完全对齐。
- WordPiece 用似然增益选对并做最长匹配（`##`），Unigram 用 EM 剪枝加 Viterbi（可采样子词），字节级 BPE 以 256 字节兜底、无 OOV；选型看语种、模型规模与部署生态。
- 词表大小是权衡：大词表缩短序列、利好中文与代码，但嵌入与输出头更大、长尾 token 训练更稀；中小模型偏小词表，大模型可承载 10 万级。
- 工程上最容易翻车的不是公式，而是 tokenizer 版本/模板不一致、用字数估 token、截断切碎多字节字符、忽略特殊 token 注入；锁版本、实测、做往返测试、按 token 建预算与监控，是最便宜的四道防线。

下一章我们会把这些 token 送进 Transformer：从自注意力的缩放点积出发，解释为什么必须除以 `√d_k`，并推导 RoPE 位置编码如何用复数旋转把相对位置写进点积。

## 动手练习与思考题

**练习 1**：某模型对 5 个真实 token 给出的条件概率依次为 0.8、0.5、0.25、0.4、0.75。
1. 求平均交叉熵（nats）、困惑度与 bits/token。
2. 若分词器 A 把同一段 100 字节的文本切成 40 个 token，平均交叉熵为 0.6 nats；分词器 B 切成 60 个 token，平均交叉熵为 0.5 nats。谁的分词效率更高？请用 bits-per-byte 说明。

<details>
<summary>参考答案与解题思路</summary>

1. 逐项取负自然对数：
   $$
   \mathcal{L}=-\frac{\ln 0.8+\ln 0.5+\ln 0.25+\ln 0.4+\ln 0.75}{5}
   =\frac{0.223+0.693+1.386+0.916+0.288}{5}\approx 0.701
   $$
   所以平均交叉熵约 0.701 nats/token，PPL 约 2.016，bits/token 约 1.012。

2. 按 token 看，第二个分词器（0.5 nats/token）似乎更优；但换算到字节：
   - 40 token 方案总信息量 24 nats，bits/byte 约 0.346；
   - 60 token 方案总信息量 30 nats，bits/byte 约 0.433。

   bits/byte 越低，说明对原始字节的压缩与预测越好，因此 **40 token 方案更优**。这也说明“每 token 困惑度”不能在词表不同的模型之间直接比较：token 切得越碎，单步预测往往越容易，但 token 总数更多。

</details>

**练习 2**：沿用本章语料 `low×5, lower×2, newest×6, widest×3`，且并列时取字典序最小的对。
1. 完成第 3 次合并（得到 `est</w>`）后，列出频数最高的三组候选对；第 4 次合并选择哪一对？为什么？
2. 若只训练 5 次合并，`newest`、`lowest`、`widest` 分别会被切成什么？
3. 若把词尾标记 `</w>` 去掉，初始候选对频数会发生什么变化？至少举出一组受影响的计数。

<details>
<summary>参考答案与解题思路</summary>

1. 第 3 次合并后，四个词为：`low → l o w </w>`（×5），`lower → l o w e r </w>`（×2），`newest → n e w est</w>`（×6），`widest → w i d est</w>`（×3）。候选对为 `(l,o)` 7、`(o,w)` 7、`(e,w)` 6、`(n,e)` 6、`(w,est</w>)` 6。最高三组是 `(l,o)` 7、`(o,w)` 7、`(e,w)` 6；`(l,o)` 与 `(o,w)` 并列第一，按字典序取 `(l,o)`，合并为 `lo`。

2. 只训练 5 次合并，合并列表为 `e+s`、`es+t`、`est+</w>`、`l+o`、`lo+w`，最终切分为：
   - `newest → n e w est</w>`（第 6 次 `e+w` 尚未发生）；
   - `lowest`（未见过）→ `low` + `est</w>`；
   - `widest → w i d est</w>`。

3. 去掉 `</w>` 后，`est` 与 `est</w>` 不再被区分，`newest` 末尾的 `(s,t)` 与 `(t,</w>)` 变成普通的 `(s,t)`，`(t,</w>)` 消失；同时 `(w,</w>)` 的 5 次计数消失，`(est,</w>)` 也不复存在，合并顺序会被彻底改写，`est</w>` 无法形成。词边界信息丢失后，`newest` 与 `estimate` 中的 `est` 会被混同。

</details>

**练习 3**：某开源模型词表 128,256，隐藏维度 4096，输入嵌入与输出头不共享。
1. 计算嵌入矩阵与输出头的参数量；若模型总参数为 8B，二者占比多少？
2. 同一篇 10,000 字中文文档，分词器 A 平均每字 2 token，分词器 B 平均每字 1 token。若上下文窗口为 16k token，谁能装下？两者的注意力分数矩阵规模与 KV Cache 相差多少倍？

<details>
<summary>参考答案与解题思路</summary>

1. 单矩阵 `Vd = 128,256 × 4096 = 525,336,576 ≈ 525.3M`；两个矩阵合计约 1,050.7M，即约 1.05B。占 8B 的约 13.1%。这说明大词表在 8B 级模型上已经是不容忽视的开销，也是很多模型选择共享嵌入与输出权重的原因之一。

2. A 得到 10,000 × 2 = 20,000 token，超过 16k 窗口，装不下；B 得到 10,000 token，可以装下。注意力分数矩阵的元素数为 `T²`，二者之比为 `(20,000/10,000)² = 4`；KV Cache 与 token 数成正比，比值 2。

</details>

**练习 4**：假设你要为一个面向中文法律文书的模型设计分词器，团队在 32k 词表与 150k 词表之间争论。请从嵌入参数、序列长度、领域术语覆盖、训练数据量与多语扩展五个角度给出你的建议，并给出至少两个可量化的估算。

<details>
<summary>参考答案与解题思路</summary>

- **嵌入参数**：在 `d = 4096`、输入输出不共享时，32k 词表约 262M，150k 约 1.23B；若模型是 7–8B 级，后者会额外增加近 1B 参数，训练与推理都更贵。若共享权重，则分别为约 131M 与 614M，差距仍接近 0.5B。
- **序列长度**：法律文书术语密集，大词表能把“原告”“举证责任”等高频词合并，中文 token 数可从约 1.5–2 token/字降到约 1 token/字；10 万字文书对应的序列长度与 KV Cache 成正比，注意力开销按平方下降，长文档场景收益明显。
- **领域术语覆盖**：32k 词表会把大量法条术语拆碎，模型需要从片段重新组合语义；150k 可以收录更多术语，但若领域语料不足，长尾 token 训练不充分，反而“占着词表却学不好”。建议在通用词表基础上做领域增量合并，并保留字节回退。
- **训练数据量**：词表越大，每个 token 的统计量越稀疏。150k 词表需要更大、更多样的语料，否则高频 token 与长尾 token 的更新次数差距会更极端；可以用“每个 token 至少出现 N 次”的准则筛掉长尾。
- **多语扩展**：若未来要支持多语种或代码，150k 的字节级 BPE 扩展性更好；32k 虽然省参数，但会显著推高非中英文文本的 token 数。
- **可量化建议**：先在目标语料上分别训练 32k 与 150k 词表，比较压缩率（token/字）与每字 bits；若 150k 能把中文 token 数降低 30% 以上，且嵌入参数占比不超过总参数的 15%，再结合长文档场景决定。若模型小、数据少、以短文本为主，32k 更稳妥；若长文档多、术语多、算力充足，可折中选 64k–100k。

</details>
