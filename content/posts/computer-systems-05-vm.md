---
category: 计算机核心课程
date: 2026-10-03
draft: false
series: computer-systems
series_order: 5
series_title: 计算机系统原理
tags: [计算机系统, CSAPP]
title: 计算机系统原理 05 · 虚拟内存与动态分配
---

## 本篇你要学会

- 说出虚拟内存（Virtual Memory）的三大作用：作为磁盘的缓存、简化内存管理、提供进程间保护。
- 描述一次地址翻译的完整流程：页表、TLB、多级页表与缺页处理。
- 理解 malloc 的经典实现思路：空闲链表、首次/最佳适配、分裂与合并。
- 使用 valgrind 与 AddressSanitizer 定位越界、泄漏与悬垂指针（Dangling Pointer）三类内存错误。

## 为什么需要虚拟内存

上一章的结尾说，地址空间是攻防的舞台；本章就来拆这个舞台。如果程序直接使用物理内存地址，三个灾难随之而来：每个程序都要与其他程序协商内存布局；任何进程都能读写别家数据；物理内存一满，程序束手无策。虚拟内存一次性解决全部三个问题：CPU 发出的都是虚拟地址，由硬件 MMU（Memory Management Unit，内存管理单元）借助操作系统维护的页表（Page Table）翻译成物理地址。由此派生三大作用。其一，作为缓存：虚拟内存把磁盘当作主存的后备，内存里只保留活跃的页（Page，通常 4KB），冷页可换出到磁盘，程序可用的"内存"因此远超物理容量。其二，简化管理：每个进程独占一套从零开始的连续地址空间，链接器可以按第 2 章那张固定布局图工作，物理内存放在哪里程序完全不用操心；同一份共享库还能映射进多个进程共享。其三，提供保护：页表项带权限位，读、写、执行分开授权，越权访问触发异常，内核转手给进程发一个段错误（Segmentation Fault）——正是上一章表格里的"故障"类异常。

### 一次地址翻译的全过程

虚拟地址被拆成两段：高位是虚拟页号（VPN, Virtual Page Number），低位是页内偏移，偏移在翻译中原样照搬：

```text
虚拟地址：+----------------+--------------------+
          |  虚拟页号 VPN   |    页内偏移         |
          +----------------+--------------------+
                 |
                 v
   1. 查 TLB（翻译缓存）：命中 → 直接得到物理页号
   2. 未命中 → 查页表（x86-64 常用 4 级，每级用 9 位做索引）
   3. 页表项无效或权限不符 → 缺页异常，内核介入换页
                 |
                 v
物理地址：+----------------+--------------------+
          |  物理页号 PPN   |    页内偏移（原样）  |
          +----------------+--------------------+
```

两个数字帮你建立尺度：4KB 页意味着偏移占 12 位（$2^{12} = 4096$）；48 位虚拟地址共有 $2^{36}$ 个页，若用单级页表，光表就要几百 GB，所以现代 CPU 用 4 级页表按需建立，稀疏的地址空间只占稀疏的表。TLB 命中时翻译几乎零开销，但 TLB 本身也是一种缓存——第 3 章的教训同样适用：访问步长太大，照样把它打穿。

## malloc 的实现原理

第 2 章地址空间图里"堆"那一段，由动态内存分配器管理：malloc 要在任意时刻、以任意尺寸响应请求，free 归还的块还要能复用。实现的核心数据结构是空闲链表（Free List）：把堆切成一个个块（Block），每块头部记录自身大小与使用状态，空闲块串成链表。分配时的检索策略主要有两种：首次适配（First Fit）从头找到第一个够大的块，速度快，但会在链表头部积累小碎片；最佳适配（Best Fit）扫描全表取最小的够用块，浪费少但慢，而且剩下的小碎片几乎无人能用。找到的块若远大于请求，就分裂（Split）成两块：前半分配，后半留作空闲。释放时则要合并（Coalesce）：若相邻块恰好也空闲，就合并成大块，否则碎片越积越多——想知道"前一个邻居"是否空闲需要额外信息，经典做法是在块尾再放一个边界标记（Boundary Tag）。

用一百行以内的代码把这套机制完整跑起来（隐式链表 + 首次适配 + 分裂与合并）：

```c
/* mini_malloc.c：教学版分配器，演示空闲链表/分裂/合并（需 C11） */
#include <stdio.h>
#include <stdint.h>

#define HEAP_CAP 4096
#define ALIGN8(n) (((n) + 7) & ~(size_t)7)

typedef struct Block {
    size_t size;                 /* 载荷字节数（不含头部） */
    int used;
    struct Block *next, *prev;   /* 空闲与已用块串在同一条链表上 */
} Block;

static _Alignas(16) unsigned char heap[HEAP_CAP];
static Block *head;

static void heap_init(void) {
    head = (Block *)heap;
    head->size = HEAP_CAP - sizeof(Block);
    head->used = 0;
    head->next = head->prev = NULL;
}

static void *my_malloc(size_t n) {
    n = ALIGN8(n);
    for (Block *b = head; b; b = b->next)
        if (!b->used && b->size >= n) {              /* 首次适配 */
            if (b->size >= n + sizeof(Block) + 8) {  /* 余量足够则分裂 */
                Block *rest = (Block *)((char *)(b + 1) + n);
                rest->size = b->size - n - sizeof(Block);
                rest->used = 0;
                rest->prev = b;  rest->next = b->next;
                if (b->next) b->next->prev = rest;
                b->next = rest;  b->size = n;
            }
            b->used = 1;
            return b + 1;                            /* 跳过头部即载荷 */
        }
    return NULL;                                     /* 真实分配器此处会扩展堆 */
}

static void my_free(void *p) {
    if (!p) return;
    Block *b = (Block *)p - 1;
    b->used = 0;
    if (b->next && !b->next->used) {                 /* 与后继合并 */
        b->size += sizeof(Block) + b->next->size;
        b->next = b->next->next;
        if (b->next) b->next->prev = b;
    }
    if (b->prev && !b->prev->used) {                 /* 与前驱合并 */
        b->prev->size += sizeof(Block) + b->size;
        b->prev->next = b->next;
        if (b->next) b->next->prev = b->prev;
    }
}

int main(void) {
    heap_init();
    void *a = my_malloc(100), *b = my_malloc(200), *c = my_malloc(100);
    my_free(b);                                  /* 制造中间空洞 */
    void *d = my_malloc(150);
    printf("d 复用了 b 的空洞吗？ %s\n", d == b ? "是" : "否");
    my_free(a); my_free(c); my_free(d);          /* 依次释放，触发合并 */
    return 0;
}
```

运行可见 d 精确落在 b 原来的位置——这就是空闲块复用。真实的 glibc 分配器（ptmalloc）还加了按尺寸分类的分离空闲链表、小对象缓存以及大块直走 mmap 等策略，但骨架仍是上面这一套。

## 内存错误排查

三类最常见错误浓缩在一个程序里：

```c
/* bugs.c：越界写、悬垂指针、内存泄漏（Memory Leak）三连 */
#include <stdlib.h>
#include <stdio.h>

int main(void) {
    int *a = malloc(4 * sizeof(int));
    int *b = malloc(100);
    a[4] = 1;                    /* 错误 1：越界写，合法下标是 0..3 */
    printf("%d\n", a[4]);
    free(a);
    printf("%d\n", a[0]);        /* 错误 2：释放后继续使用 */
    return 0;                    /* 错误 3：b 忘了 free，泄漏 */
}
```

两大检测器各有所长：

```bash
gcc -g bugs.c -o bugs
valgrind --leak-check=full ./bugs
# 逐条列出 Invalid write / Invalid read，末尾汇总 definitely lost 字节数

gcc -g -fsanitize=address bugs.c -o bugs_asan
./bugs_asan
# 第一次出错立即终止，打印出错语句与分配点的完整调用栈
```

valgrind 用虚拟机方式运行现成的二进制，不需要重新编译，能查泄漏，代价是慢 10 到 50 倍；AddressSanitizer（ASan）是编译期插桩，在每个对象周围布置"红区"（Redzone），越界一碰就报警，开销约两倍，还能查栈与全局变量的越界，但要求重新编译且与 valgrind 互斥。推荐的组合是：日常开发开着 ASan 跑测试，发布前用 valgrind 复核泄漏。到这里，内存的来龙去脉都清楚了；最后一章让数据流动起来——系统级 I/O 与网络编程。

## 常见的坑

- **`p = realloc(p, n)`**。失败时返回 NULL，原内存没释放，指针还被覆盖成 NULL，两头全丢；正确写法用临时变量接住再赋值。
- **free 后不置 NULL 就继续用**。悬垂指针往往"看起来正常"，因为那块内存还没被复用；free 之后立刻 `p = NULL`，能让后续误用立即崩出来。
- **越界写堆内存当时不崩**。破坏的是分配器的块头部，症状可能推迟到很久以后的某次 free，报出诡异的 corrupted size；别信"没崩就是没错"。
- **认为 malloc(0) 一定返回 NULL**。标准允许返回 NULL 或一个可安全 free 的唯一指针，但两者都不该解引用。
- **混淆"没崩"与"没换页"**。申请 8GB 大数组不报错，可能只是虚拟内存允许、物理页按需分配；真跑起来频繁换页，性能骤降——这正是第 3 章层次结构的另一面。
- **同一个进程里同时用 ASan 与 valgrind**。两者都要接管内存行为，会直接冲突，一次选一个。

## 小结

- 虚拟内存一箭三雕：以磁盘为后备的缓存、统一而相互隔离的地址空间、按页粒度的保护。
- 地址翻译 = VPN 查 TLB/多级页表得到物理页号，再拼上原样的页内偏移；缺页异常让内核按需调页。
- 分配器 = 空闲链表 + 适配策略（首次/最佳）+ 分裂与合并；理解它才能预判碎片与性能。
- valgrind 免编译但慢，ASan 快而需重编译；两者都是系统程序员的常规体检工具。

## 动手练习

- 给 my_malloc 加统计：用全局变量记录当前已分配字节数与空闲块个数，每次分配释放后打印，观察分裂与合并的效果（提示：在两个函数里各加几行 printf 即可）。
- 删掉 my_free 里与后继合并的代码，反复 malloc/free 一千次，统计最大连续空闲块如何缩水（提示：这是外部碎片的直观演示）。
- 分别用 valgrind 与 ASan 检查 bugs.c，对比两份报告的详细程度与定位方式，然后修复全部三处错误，直到双工具零告警（提示：按越界、悬垂、泄漏的顺序逐个修）。
