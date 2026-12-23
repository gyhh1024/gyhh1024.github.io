---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 8
series_title: 计算机系统原理
tags: [epoll, 网络编程, 并发]
title: 计算机系统原理 08 · 系统级 I/O、并发与高并发网络编程
summary: 拆解 Unix 三层文件表、RIO 健壮读写、epoll 内核红黑树与 LT/ET 差异、线程同步与死锁条件，并实现迷你线程池与非阻塞状态机。
---

## 本章目标与前置知识

前七章我们把单机进程内部打磨得滴水不漏，但真正创造价值的程序必须与外部世界对话——读写磁盘文件、监听成千上万个 TCP 连接、并在多核之间高效安全地并发协作。本章作为全系列收官之战，将系统级 I/O、事件驱动网络模型与多线程同步融会贯通，构建起现代高性能后端服务器的完整基石。

学完本章后，你应当能够：

- 画出内核维护的**描述符表、打开文件表、v-node 表**三层结构，准确推演 `fork()`、`dup2()` 与两次独立 `open()` 对文件偏移量的不同影响。
- 解释网络与管道中**短读/短写（Short Count）**的成因，写出自动处理 `EINTR` 的 `rio_readn`/`rio_writen` 健壮封装。
- 对比 `select`、`poll` 与 `epoll` 的复杂度与底层数据结构，透彻理解 **LT（水平触发）vs ET（边缘触发）** 以及 ET 必须配合 `O_NONBLOCK` 循环排空至 `EAGAIN` 的原因。
- 说出死锁的四个必要条件与破坏策略，熟练用 `mutex` + 双条件变量（`while` 守卫虚假唤醒）实现**生产者-消费者有界环形队列**。
- 独立编写并读懂**POSIX 迷你线程池**与基于 **`epoll` ET 非阻塞状态机**的高并发网络服务骨架。

**前置知识**：第 6 章进程 `fork` 与信号（`EINTR`/`SIGPIPE`）、第 7 章虚拟内存与动态分配。

## Unix 三层文件表：`open`、`dup2` 与 `fork` 的本质区别

Unix 哲学中最经典的一句话是“**一切皆文件**”——普通磁盘文件、管道、终端、甚至 TCP 套接字都统一暴露为一个小整数**文件描述符（File Descriptor, fd）**。但内核内部并不是直接把 `fd` 映射到磁盘文件的，而是精心设计了**三层表结构**：

1. **描述符表（Descriptor Table，每进程私有）**：下标即 `fd`（默认 `0=stdin`, `1=stdout`, `2=stderr`），每项包含 `FD_CLOEXEC` 等标志以及一个指向全局打开文件表表项的指针。
2. **打开文件表（Open File Table，全系统共享）**：每个表项保存当前**文件读写偏移量 `pos`**、打开模式（`O_RDONLY`/`O_APPEND`）以及**引用计数 `refcnt`**（归零时才真正销毁该表项）。
3. **v-node / inode 表（全系统共享）**：保存文件本身的静态元数据（权限、大小、类型、磁盘块指针）。

```svg
<!-- caption: 图 8-1：Unix 内核三层文件表结构——对比 dup2 重定向、fork 继承共享偏移与两次独立 open 的不同指向 -->
<svg viewBox="0 0 760 305" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrF" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arrFT" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arrFA" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="289" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">内核三层文件表：描述符表（私有）→ 打开文件表（共享 pos）→ v-node 表（元数据）</text>

  <!-- Column headers -->
  <text x="122" y="58" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-accent)">1. 描述符表（每进程私有）</text>
  <text x="382" y="58" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-teal)">2. 打开文件表（全局共享）</text>
  <text x="640" y="58" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">3. v-node 表（文件实体）</text>

  <!-- Process A descriptor table -->
  <rect x="28" y="70" width="188" height="106" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="122" y="88" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">父进程 P（含 dup2 示例）</text>
  <rect x="42" y="96" width="160" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="122" y="111" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">fd 1 (stdout) ── dup2</text>
  <rect x="42" y="122" width="160" height="22" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="122" y="137" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">fd 3 (log.txt)</text>
  <rect x="42" y="148" width="160" height="22" rx="3" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="122" y="163" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">fd 4 (独立 open log)</text>

  <!-- Process B (forked child) -->
  <rect x="28" y="194" width="188" height="68" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.3" stroke-dasharray="5 3"/>
  <text x="122" y="213" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-accent)">子进程 C（fork() 拷贝）</text>
  <rect x="42" y="222" width="160" height="24" rx="3" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="122" y="238" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">fd 3 (与父共享 pos!)</text>

  <!-- Open File Table entries -->
  <rect x="276" y="84" width="212" height="72" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="382" y="106" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-teal)">OpenFile A（同一表项）</text>
  <text x="382" y="124" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">refcnt = 3 | pos = 128</text>
  <text x="382" y="142" text-anchor="middle" font-size="10" fill="var(--svg-muted)">由 P:fd1、P:fd3、C:fd3 共同引用</text>

  <rect x="276" y="182" width="212" height="66" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <text x="382" y="204" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-amber)">OpenFile B（独立表项）</text>
  <text x="382" y="222" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">refcnt = 1 | pos = 0</text>
  <text x="382" y="238" text-anchor="middle" font-size="10" fill="var(--svg-muted)">独立偏移，互不干扰！</text>

  <!-- v-node entry -->
  <rect x="546" y="122" width="188" height="90" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="640" y="146" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-green)">v-node: log.txt</text>
  <text x="640" y="167" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">inode #8842 | size=4096</text>
  <text x="640" y="186" text-anchor="middle" font-size="10" fill="var(--svg-muted)">权限 rw-r--r-- / 数据块指针</text>
  <text x="640" y="202" text-anchor="middle" font-size="10" fill="var(--svg-muted)">指向同一底层磁盘文件</text>

  <!-- Arrows -->
  <line x1="202" y1="107" x2="272" y2="112" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arrF)"/>
  <line x1="202" y1="133" x2="272" y2="128" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arrF)"/>
  <path d="M 202 234 L 244 234 L 244 142 L 272 142" fill="none" stroke="var(--svg-accent)" stroke-width="1.6" stroke-dasharray="4 2" marker-end="url(#arrF)"/>
  <line x1="202" y1="159" x2="272" y2="206" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#arrFA)"/>

  <line x1="488" y1="120" x2="542" y2="152" stroke="var(--svg-teal)" stroke-width="1.7" marker-end="url(#arrFT)"/>
  <line x1="488" y1="215" x2="542" y2="186" stroke="var(--svg-amber)" stroke-width="1.7" marker-end="url(#arrFA)"/>

  <text x="380" y="284" text-anchor="middle" font-size="11" fill="var(--svg-muted)">关键结论：close(fd) 只将 refcnt 减 1；只有当 refcnt 降为 0 时内核才真正释放 OpenFile 并关闭底层资源！</text>
</svg>
```

这张图瞬间解释了两个经典面试/实战谜题：

- 为什么 Shell 重定向 `cmd > log.txt` 只需 `dup2(log_fd, STDOUT_FILENO)`？它仅仅把本进程 `fd 1` 的指针改指 `log_fd` 对应的 OpenFile 表项，此后 `printf` 写 `fd 1` 就丝滑地落进了 `log.txt`。
- 为什么父子进程 `fork()` 后一起写同一个日志文件，不会互相覆盖，而是顺序接续（但可能交错）？因为它们共享同一个 OpenFile 表项（**共用同一个 `pos`**）；反之若各自独立调用 `open()`，则有两个独立 `pos`，先写者会被后写者无情覆写（除非加 `O_APPEND` 让内核原子地把 `pos` 移到文件尾再写）！

## 短读短写与 RIO 健壮 I/O 封装

初学者常误以为 `read(fd, buf, 1024)` 要么失败，要么一定读满 1024 字节。但在真实系统里，以下情况经常产生**短计数（Short Count）**——返回值大于 `0` 却小于请求的 `n`：遇到文件尾 `EOF`、TCP 协议栈分片导致当前内核接收缓冲只有一部分字节、管道读写端吞吐差、以及最隐蔽的**被信号中断（返回 `-1` 且 `errno == EINTR`）**。

为此 CSAPP 设计了健壮 I/O（**RIO**）无缓冲循环读写封装：

```c
#include <errno.h>
#include <unistd.h>

/* 健壮地读满 n 字节（除非遇到 EOF 或致命错误），自动重启 EINTR */
ssize_t rio_readn(int fd, void *usrbuf, size_t n) {
    size_t nleft = n;
    ssize_t nread;
    char *bufp = (char *)usrbuf;

    while (nleft > 0) {
        if ((nread = read(fd, bufp, nleft)) < 0) {
            if (errno == EINTR) nread = 0;  /* 被信号中断，立即重试 */
            else return -1;
        } else if (nread == 0) {
            break;                          /* EOF */
        }
        nleft -= (size_t)nread;
        bufp += nread;
    }
    return (ssize_t)(n - nleft);
}

/* 健壮地写完 n 字节（网络编程中应提前忽略 SIGPIPE，让错误返回 EPIPE） */
ssize_t rio_writen(int fd, const void *usrbuf, size_t n) {
    size_t nleft = n;
    ssize_t nwritten;
    const char *bufp = (const char *)usrbuf;

    while (nleft > 0) {
        if ((nwritten = write(fd, bufp, nleft)) <= 0) {
            if (nwritten < 0 && errno == EINTR) nwritten = 0;
            else return -1;
        }
        nleft -= (size_t)nwritten;
        bufp += nwritten;
    }
    return (ssize_t)n;
}
```

对于需要逐行读取文本协议（如 HTTP 请求头 `\r\n`）的场景，如果每次 `read(fd, &c, 1)` 只读 1 字节，系统调用上下文切换开销会爆炸；**带缓冲版 `rio_readlineb`** 在用户态维护一个 8 KB 内部缓冲区 `rio_t`，一次 `read` 批量预读再在用户态按行切片，兼顾速度与短计数安全。完整实现如下：

```c
#define RIO_BUFSIZE 8192

typedef struct {
    int rio_fd;                    /* 绑定的文件描述符 */
    ssize_t rio_cnt;               /* 内部缓冲区剩余未读字节数 */
    char *rio_bufptr;              /* 下一个待读字节指针 */
    char rio_buf[RIO_BUFSIZE];     /* 用户态预读缓冲区 */
} rio_t;

static void rio_readinitb(rio_t *rp, int fd) {
    rp->rio_fd = fd;
    rp->rio_cnt = 0;
    rp->rio_bufptr = rp->rio_buf;
}

/* 内部预读：缓冲区耗尽时批量 read 填充，并自动忽略 EINTR */
static ssize_t rio_read(rio_t *rp, char *usrbuf, size_t n) {
    while (rp->rio_cnt <= 0) {
        rp->rio_cnt = read(rp->rio_fd, rp->rio_buf, sizeof(rp->rio_buf));
        if (rp->rio_cnt < 0) {
            if (errno != EINTR) return -1;
        } else if (rp->rio_cnt == 0) {
            return 0;              /* EOF */
        } else {
            rp->rio_bufptr = rp->rio_buf;
        }
    }
    size_t cnt = (size_t)rp->rio_cnt < n ? (size_t)rp->rio_cnt : n;
    memcpy(usrbuf, rp->rio_bufptr, cnt);
    rp->rio_bufptr += cnt;
    rp->rio_cnt -= (ssize_t)cnt;
    return (ssize_t)cnt;
}

/* 健壮按行读取：最多读 maxlen - 1 字节并自动补 '\0' */
ssize_t rio_readlineb(rio_t *rp, char *usrbuf, size_t maxlen) {
    size_t n;
    char c, *bufp = usrbuf;
    for (n = 1; n < maxlen; ++n) {
        ssize_t rc = rio_read(rp, &c, 1);
        if (rc == 1) {
            *bufp++ = c;
            if (c == '\n') { n++; break; }
        } else if (rc == 0) {
            if (n == 1) return 0;  /* 直接遇到 EOF，无任何数据 */
            break;
        } else {
            return -1;
        }
    }
    *bufp = '\0';
    return (ssize_t)(n - 1);
}
```

## I/O 多路复用演进：`select`、`poll` 到 `epoll`

如果要同时服务 100,000 个并发长连接（经典的 C10K / C100K 问题），为每个连接开一个线程会瞬间耗尽栈内存和上下文切换开销。**I/O 多路复用（I/O Multiplexing）**让单个线程同时盯住所有 `fd`，谁有数据就绪就只处理谁。

| 机制 | 最大 fd 限制 | 内核数据结构 | 每次等待拷贝与扫描复杂度 | 触发模式 |
| --- | --- | --- | --- | --- |
| **`select`** | 默认 `FD_SETSIZE = 1024`（固定位图） | 每次调用从用户态整张拷入内核 | 拷贝 $O(n)$ + 轮询扫描 **$O(n)$** | 仅水平触发 LT |
| **`poll`** | 无硬上限（`pollfd` 动态数组） | 每次调用仍整张拷入内核 | 拷贝 $O(n)$ + 轮询扫描 **$O(n)$** | 仅水平触发 LT |
| **`epoll`** | 仅受系统内存与 `ulimit -n` 限制 | 内核常驻**红黑树 `rbr`** + **双向就绪链表 `rdllist`** | 注册 $O(\log n)$；`epoll_wait` **$O(k)$**（$k$ 为活跃数） | **LT 与 ET** |

当 10 万个连接里同一毫秒只有 10 个活跃时，`select`/`poll` 每次都要傻傻扫描全部 10 万项；而 **`epoll` 的事件回调机制**只在网卡中断唤醒某个 socket 的瞬间，把它对应的 `epitem` 节点挂入 **`rdllist` 就绪链表**，`epoll_wait` 直接摘取那 10 个就绪事件返回！

```svg
<!-- caption: 图 8-2：Linux epoll 内核架构——红黑树管理全量监控 fd，事件回调将就绪节点挂入 rdllist，并对比 LT/ET 差异 -->
<svg viewBox="0 0 760 285" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrEp" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arrEpB" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="8" y="8" width="744" height="269" rx="12" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="380" y="32" text-anchor="middle" font-size="14" font-weight="600" fill="var(--svg-ink)">epoll 内核 eventpoll 结构与 LT / ET 触发行为对比</text>

  <!-- Left: eventpoll kernel internals -->
  <rect x="24" y="52" width="444" height="206" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="246" y="73" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">内核 struct eventpoll（由 epoll_create1 维护）</text>

  <!-- rb_tree -->
  <rect x="42" y="86" width="176" height="122" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="130" y="106" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-accent)">红黑树 rbr（全量 fd）</text>
  <!-- Simple tree nodes -->
  <circle cx="130" cy="130" r="13" fill="var(--svg-surface)" stroke="var(--svg-accent)"/>
  <text x="130" y="134" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-ink)">fd7</text>
  <circle cx="88" cy="172" r="13" fill="var(--svg-surface)" stroke="var(--svg-accent)"/>
  <text x="88" y="176" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-ink)">fd4</text>
  <circle cx="172" cy="172" r="13" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="172" y="176" text-anchor="middle" font-size="9.5" font-family="monospace" fill="var(--svg-green)">fd9</text>
  <line x1="120" y1="140" x2="97" y2="162" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="140" y1="140" x2="163" y2="162" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="130" y="199" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">epoll_ctl 增删改 O(log n)</text>

  <!-- rdllist -->
  <rect x="268" y="86" width="182" height="122" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="359" y="106" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-green)">就绪双向链表 rdllist</text>
  <rect x="284" y="122" width="64" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="316" y="142" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">fd9</text>
  <rect x="368" y="122" width="64" height="32" rx="4" fill="var(--svg-surface)" stroke="var(--svg-green)"/>
  <text x="400" y="142" text-anchor="middle" font-size="10.5" font-family="monospace" fill="var(--svg-ink)">fd23</text>
  <line x1="348" y1="138" x2="366" y2="138" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="359" y="178" text-anchor="middle" font-size="9.5" fill="var(--svg-ink)">epoll_wait 仅拷出 k 个活跃节点</text>
  <text x="359" y="194" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">复杂度 O(k)，与总连接数无关！</text>

  <!-- Callback arrow from rb_tree fd9 to rdllist -->
  <line x1="186" y1="168" x2="264" y2="138" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arrEp)"/>
  <text x="242" y="236" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-teal)">网卡收包中断 → ep_poll_callback 挂入 rdllist 并唤醒进程</text>

  <!-- Right: LT vs ET comparison -->
  <rect x="488" y="52" width="248" height="206" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="612" y="73" text-anchor="middle" font-size="12" font-weight="600" fill="var(--svg-ink)">收到 100B 数据，只读了 40B</text>

  <rect x="504" y="88" width="216" height="72" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="612" y="108" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-amber)">LT（水平触发，默认）</text>
  <text x="612" y="126" text-anchor="middle" font-size="10" fill="var(--svg-ink)">缓冲区仍余 60B（非空电平）</text>
  <text x="612" y="143" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-amber)">下次 epoll_wait 会持续再次通知！</text>

  <rect x="504" y="172" width="216" height="74" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="612" y="192" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--svg-rose)">ET（边缘触发，EPOLLET）</text>
  <text x="612" y="210" text-anchor="middle" font-size="10" fill="var(--svg-ink)">仅在数据从无→有跳变时通知 1 次</text>
  <text x="612" y="227" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">必须 O_NONBLOCK 循环读到 EAGAIN！</text>
</svg>
```

> [!IMPORTANT]
> 使用 **ET（`EPOLLET`）** 模式时有两条死规则：
> 1. 文件描述符**必须设为非阻塞 `O_NONBLOCK`**，否则循环排空到最后一次读时线程会阻塞卡死整个事件循环！
> 2. 收到可读事件后**必须 `while` 循环读取直到 `read`/`accept` 返回 `-1` 且 `errno == EAGAIN`（或 `EWOULDBLOCK`）**；若只读一部分就停手，内核不会再提醒你，剩余字节会在缓冲区里永远饥饿！
>
> 另外，如果采用**多线程 Reactor**（多个工作线程共享同一个 `epfd` 调 `epoll_wait` 或把就绪 `fd` 派发给线程池处理），还务必叠加 **`EPOLLONESHOT`** 标志：否则当线程 A 刚读了一半请求还在解析时，新到的 TCP 分片可能再次触发 `EPOLLIN` 把同一个 `fd` 交给线程 B，导致**两线程并发乱序读写同一条连接**！使用 `EPOLLONESHOT` 后，内核保证同一时间最多只有 1 个线程拿到该 `fd`，处理完毕后再由该线程调用 `epoll_ctl(EPOLL_CTL_MOD)` 重新武装事件。

## POSIX 线程同步、死锁条件与有界队列

I/O 多路复用擅长高并发网络调度，但遇到 CPU 密集型计算或阻塞磁盘任务时，仍需要多核**线程（`pthread`）**协作。线程之间共享同一进程的地址空间（代码、堆、全局变量），只有**栈、寄存器和线程局部存储（TLS）**私有。

共享带来零拷贝快感，也带来致命的数据竞争。两个线程同时执行 `cnt++`（拆成 `load`、`add`、`store` 三条指令），一旦交错落入**进度图（Progress Graph）的不安全区（Unsafe Region）**，就会丢失更新！三大同步原语各司其职：

1. **互斥锁（`pthread_mutex_t`）**：保证同一时刻最多只有 1 个线程进入临界区。
2. **条件变量（`pthread_cond_t`）**：让线程在某个谓词不成立时原子地**释放锁并休眠**，被通知唤醒后重新抢锁。**务必用 `while (!cond)` 而非 `if (!cond)`**——因为 POSIX 允许**虚假唤醒（Spurious Wakeup）**，且多个消费者醒来时条件可能已被前者抢先破坏！
3. **计数信号量（`sem_t`）**：维护一个非负整数计数值，支持原子 `P`（`sem_wait`，减 1，若为 0 则阻塞）与 `V`（`sem_post`，加 1 并唤醒等待者）。用 `mutex=1`、`slots=N`、`items=0` 三信号量同样可以优雅实现生产者-消费者模型。

### 死锁的四个必要条件与破除之道

当线程 1 锁住 `A` 等 `B`，线程 2 锁住 `B` 等 `A`，双方永久互等形成**死锁（Deadlock）**。死锁产生必须同时满足四个条件：

1. **互斥（Mutual Exclusion）**：资源同一时刻只能由一个线程独占。
2. **占有且等待（Hold and Wait）**：线程持有一把锁的同时去请求另一把锁。
3. **不可抢占（No Preemption）**：已分配的锁不能被强制剥夺。
4. **循环等待（Circular Wait）**：存在一个线程等待环路 $T_1 \to T_2 \to \dots \to T_1$。

工程上最实用、零开销的破除手段是破坏**循环等待**——**全局统一加锁顺序（Lock Ordering）**：所有线程无论在何处需要同时获取两把锁，必须严格按同一全序（例如按互斥锁内存地址大小，或按业务编号 `lock_id` 从小到大）依次加锁！

## 完整 C 实战一：POSIX 迷你线程池（有界环形队列）

下面的 `threadpool.c` 完整实现了一个基于 `mutex` + 双条件变量（`not_empty`、`not_full`）有界环形缓冲区的多线程线程池，支持任务提交、并发执行与优雅排空退出（`gcc -std=c11 -O2 -pthread threadpool.c -o threadpool && ./threadpool`）：

```c
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>

typedef struct {
    void (*fn)(void *);
    void *arg;
} task_t;

typedef struct {
    task_t *buf;
    size_t cap;           /* 有界环形队列容量 */
    size_t head, tail;
    size_t count;
    int shutdown;         /* 优雅退出标志 */

    pthread_mutex_t lock;
    pthread_cond_t not_empty;
    pthread_cond_t not_full;

    pthread_t *workers;
    size_t n_workers;
} threadpool_t;

static void *worker_loop(void *arg) {
    threadpool_t *pool = (threadpool_t *)arg;
    for (;;) {
        pthread_mutex_lock(&pool->lock);
        /* 必须用 while 防止虚假唤醒与多消费者竞争 */
        while (pool->count == 0 && !pool->shutdown) {
            pthread_cond_wait(&pool->not_empty, &pool->lock);
        }
        if (pool->count == 0 && pool->shutdown) {
            pthread_mutex_unlock(&pool->lock);
            return NULL;
        }
        task_t t = pool->buf[pool->head];
        pool->head = (pool->head + 1) % pool->cap;
        pool->count--;
        pthread_cond_signal(&pool->not_full);
        pthread_mutex_unlock(&pool->lock);

        /* 在锁外执行真正任务，避免阻塞其他工人和生产者 */
        t.fn(t.arg);
    }
}

static threadpool_t *tp_create(size_t n_workers, size_t queue_cap) {
    threadpool_t *pool = calloc(1, sizeof(*pool));
    if (!pool) return NULL;
    pool->buf = malloc(queue_cap * sizeof(task_t));
    pool->workers = malloc(n_workers * sizeof(pthread_t));
    if (!pool->buf || !pool->workers) {
        free(pool->buf); free(pool->workers); free(pool);
        return NULL;
    }
    pool->cap = queue_cap;
    pool->n_workers = n_workers;
    pthread_mutex_init(&pool->lock, NULL);
    pthread_cond_init(&pool->not_empty, NULL);
    pthread_cond_init(&pool->not_full, NULL);

    for (size_t i = 0; i < n_workers; ++i) {
        pthread_create(&pool->workers[i], NULL, worker_loop, pool);
    }
    return pool;
}

static int tp_submit(threadpool_t *pool, void (*fn)(void *), void *arg) {
    pthread_mutex_lock(&pool->lock);
    while (pool->count == pool->cap && !pool->shutdown) {
        pthread_cond_wait(&pool->not_full, &pool->lock);
    }
    if (pool->shutdown) {
        pthread_mutex_unlock(&pool->lock);
        return -1;
    }
    pool->buf[pool->tail] = (task_t){.fn = fn, .arg = arg};
    pool->tail = (pool->tail + 1) % pool->cap;
    pool->count++;
    pthread_cond_signal(&pool->not_empty);
    pthread_mutex_unlock(&pool->lock);
    return 0;
}

static void tp_destroy(threadpool_t *pool) {
    pthread_mutex_lock(&pool->lock);
    pool->shutdown = 1;
    pthread_cond_broadcast(&pool->not_empty);
    pthread_cond_broadcast(&pool->not_full);
    pthread_mutex_unlock(&pool->lock);

    for (size_t i = 0; i < pool->n_workers; ++i) {
        pthread_join(pool->workers[i], NULL);
    }
    pthread_mutex_destroy(&pool->lock);
    pthread_cond_destroy(&pool->not_empty);
    pthread_cond_destroy(&pool->not_full);
    free(pool->buf);
    free(pool->workers);
    free(pool);
}

/* 示例任务：计算平方并原子累加到全局结果 */
static pthread_mutex_t g_res_lock = PTHREAD_MUTEX_INITIALIZER;
static long g_sum = 0;

static void square_job(void *arg) {
    long x = (long)(intptr_t)arg;
    long sq = x * x;
    pthread_mutex_lock(&g_res_lock);
    g_sum += sq;
    pthread_mutex_unlock(&g_res_lock);
}

int main(void) {
    threadpool_t *pool = tp_create(4, 8);
    if (!pool) return 1;

    for (long i = 1; i <= 10; ++i) {
        tp_submit(pool, square_job, (void *)(intptr_t)i);
    }
    tp_destroy(pool); /* 等待队列内所有任务执行完再回收线程 */

    /* 1^2 + 2^2 + ... + 10^2 = 10*11*21/6 = 385 */
    printf("[threadpool] 1^2 + ... + 10^2 = %ld (expected 385)\n", g_sum);
    return 0;
}
```

预期输出：

```text
[threadpool] 1^2 + ... + 10^2 = 385 (expected 385)
```

## 完整 C 实战二：`epoll` ET 非阻塞状态机设计骨架

当面对海量慢连接或半包粘包 TCP 流时，把每个连接建模为一个独立的**非阻塞状态机 `conn_t`**（结合前面的线程池可升级为经典的 **Reactor + Worker 线程池**架构）是 Nginx、Redis 和 Netty 共同的底层范式：

```c
/* epoll_et_sm.c — Linux 平台编译：gcc -std=c11 -O2 -Wall epoll_et_sm.c -o echo_sm */
#define _POSIX_C_SOURCE 200809L
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/socket.h>
#include <unistd.h>

#define MAX_EVENTS 64
#define BUF_CAP    4096

typedef enum { ST_RECV_REQ, ST_SEND_RESP, ST_CLOSED } conn_state_t;

typedef struct {
    int fd;
    conn_state_t state;
    char buf[BUF_CAP];
    size_t rlen;          /* 已收到的字节数 */
    size_t woff;          /* 已发送的偏移量 */
} conn_t;

static int set_nonblocking(int fd) {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0) return -1;
    return fcntl(fd, F_SETFL, flags | O_NONBLOCK);
}

static void mod_epoll(int epfd, conn_t *c, uint32_t events) {
    struct epoll_event ev;
    ev.events = events | EPOLLET;
    ev.data.ptr = c;
    epoll_ctl(epfd, EPOLL_CTL_MOD, c->fd, &ev);
}

static void close_conn(int epfd, conn_t *c) {
    if (c->state == ST_CLOSED) return;
    epoll_ctl(epfd, EPOLL_CTL_DEL, c->fd, NULL);
    close(c->fd);
    c->state = ST_CLOSED;
    free(c);
}

/* ET 驱动的状态机：遇到 EAGAIN 立刻让出事件循环，绝不阻塞线程 */
static void drive_conn(int epfd, conn_t *c, uint32_t revents) {
    if (revents & (EPOLLERR | EPOLLHUP)) {
        close_conn(epfd, c);
        return;
    }

    if (c->state == ST_RECV_REQ && (revents & EPOLLIN)) {
        for (;;) {
            if (c->rlen == BUF_CAP) { close_conn(epfd, c); return; }
            ssize_t n = recv(c->fd, c->buf + c->rlen, BUF_CAP - c->rlen, 0);
            if (n > 0) {
                c->rlen += (size_t)n;
                /* 简化协议：检测到换行符 '\n' 认为一条完整请求到达，切到写状态 */
                if (memchr(c->buf, '\n', c->rlen) != NULL) {
                    c->state = ST_SEND_RESP;
                    c->woff = 0;
                    break;
                }
            } else if (n == 0) {
                close_conn(epfd, c);
                return;
            } else if (errno == EAGAIN || errno == EWOULDBLOCK) {
                return; /* 内核读缓冲已排空，保持监听 EPOLLIN 等下一批字节 */
            } else if (errno == EINTR) {
                continue;
            } else {
                close_conn(epfd, c);
                return;
            }
        }
    }

    if (c->state == ST_SEND_RESP) {
        while (c->woff < c->rlen) {
            ssize_t n = send(c->fd, c->buf + c->woff, c->rlen - c->woff, MSG_NOSIGNAL);
            if (n > 0) {
                c->woff += (size_t)n;
            } else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
                /* 内核发送缓冲满了，挂起等待 EPOLLOUT 可写事件 */
                mod_epoll(epfd, c, EPOLLOUT);
                return;
            } else if (n < 0 && errno == EINTR) {
                continue;
            } else {
                close_conn(epfd, c);
                return;
            }
        }
        /* 回显完毕，重置状态机继续接收下一条请求（长连接 Keep-Alive） */
        c->rlen = 0;
        c->woff = 0;
        c->state = ST_RECV_REQ;
        mod_epoll(epfd, c, EPOLLIN);
    }
}

int main(void) {
    signal(SIGPIPE, SIG_IGN); /* 关键：防止对端突然 RST 时写 socket 直接杀进程 */

    int listenfd = socket(AF_INET, SOCK_STREAM, 0);
    int opt = 1;
    setsockopt(listenfd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(8080);

    if (bind(listenfd, (struct sockaddr *)&addr, sizeof(addr)) < 0 ||
        listen(listenfd, 128) < 0 ||
        set_nonblocking(listenfd) < 0) {
        perror("server init");
        return 1;
    }

    int epfd = epoll_create1(0);
    struct epoll_event ev = {.events = EPOLLIN | EPOLLET, .data.ptr = NULL};
    epoll_ctl(epfd, EPOLL_CTL_ADD, listenfd, &ev);

    printf("[echo_sm] listening on 127.0.0.1:8080 (epoll ET + nonblocking)\n");
    struct epoll_event events[MAX_EVENTS];

    for (;;) {
        int nfds = epoll_wait(epfd, events, MAX_EVENTS, -1);
        if (nfds < 0) {
            if (errno == EINTR) continue;
            perror("epoll_wait");
            break;
        }
        for (int i = 0; i < nfds; ++i) {
            if (events[i].data.ptr == NULL) {
                /* listenfd 也处于 ET 模式，必须 while accept 排空到 EAGAIN！ */
                for (;;) {
                    int cfd = accept(listenfd, NULL, NULL);
                    if (cfd < 0) {
                        if (errno == EAGAIN || errno == EWOULDBLOCK) break;
                        if (errno == EINTR) continue;
                        break;
                    }
                    set_nonblocking(cfd);
                    conn_t *c = calloc(1, sizeof(*c));
                    c->fd = cfd;
                    c->state = ST_RECV_REQ;
                    struct epoll_event cev = {.events = EPOLLIN | EPOLLET, .data.ptr = c};
                    epoll_ctl(epfd, EPOLL_CTL_ADD, cfd, &cev);
                }
            } else {
                drive_conn(epfd, (conn_t *)events[i].data.ptr, events[i].events);
            }
        }
    }
    close(epfd);
    close(listenfd);
    return 0;
}
```

启动服务后另开终端测试（例如 `printf "hello epoll\n" | nc 127.0.0.1 8080`），预期交互输出为：

```text
# 服务端终端
[echo_sm] listening on 127.0.0.1:8080 (epoll ET + nonblocking)

# 客户端终端
hello epoll
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 高并发服务器运行一段时间后毫无预兆悄然退出 | 客户端异常断开后服务端继续 `write`/`send`，内核发出 **`SIGPIPE`**（默认动作终止进程） | 启动时设 `signal(SIGPIPE, SIG_IGN)` 并在 `send` 传入 `MSG_NOSIGNAL` |
| ET 模式下连接偶尔卡死、数据明明已到却收不到 | 没循环读到 **`EAGAIN`**（或 `accept` 并发来两条只接了一条） | 所有 ET 监听的 `fd` 设 `O_NONBLOCK` 并死磕排空循环至 `EAGAIN` |
| `pthread_cond_wait` 用 `if` 导致从空队列弹出垃圾任务 | 发生**虚假唤醒**或被其他消费者抢先取走元素 | **铁律**：永远写 `while (cond_not_met) pthread_cond_wait(...)` |
| 写完 `send` 后忘了把 `EPOLLOUT` 切回 `EPOLLIN` | 只要发送缓冲有空位，`EPOLLOUT` 就持续就绪造成 CPU **100% 空转** | 写完数据立刻 `mod_epoll(..., EPOLLIN)`（见 `drive_conn` 末尾） |
| 忘记 `SO_REUSEADDR`，服务重启报 `Address already in use` | 上一个连接仍停留在 TCP **`TIME_WAIT`** 状态（2 MSL） | `bind` 前设置 `setsockopt(..., SO_REUSEADDR, ...)` |

### 架构视野：从 Reactor 到 Proactor 与 `io_uring`

前文实现的状态机配合线程池属于经典的 **Reactor（反应堆）模型**：应用先向 `epoll` 注册兴趣事件，由内核告知“某个 `fd` 现在**可以**非阻塞地读/写了”，然后**应用自己**发起 `recv`/`send` 把字节在内核缓冲与用户缓冲之间搬运一遍；若是纯计算型任务则交给 Worker 线程池，I/O 线程绝不阻塞。

再往前一步是 **Proactor（前摄器）模型**：应用直接向内核递交“帮我把数据读进这段用户缓冲区，**读完之后**再通知我”。在 Linux 5.1+ 上，**`io_uring`** 通过用户态与内核态共享的两条无锁环形队列（提交队列 SQ 与完成队列 CQ），同时覆盖了网络 Socket 与常规磁盘文件的真正异步 I/O，在高 QPS 存储与代理场景里大幅削减了 `epoll_wait` + `read`/`write` 系统调用次数。但无论上层抽象如何进化，本章讲透的**三层文件表、非阻塞状态机、`EAGAIN` 语义与并发锁粒度控制**依然是每一位系统工程师的核心内功。

## 本章小结与全系列回顾

恭喜你走完了《计算机系统原理》的全部八章！回顾这条从零到一的完整知识链：

1. **比特与编码（第 1 章）**：大小端、补码代数边界、IEEE 754 浮点与无分支位运算。
2. **机器级表示（第 2 章）**：x86-64 寄存器 ABI、寻址与 `cmov`、递归栈帧、结构体对齐与栈溢出防线。
3. **链接与装载（第 3 章）**：ELF 双视角、强弱符号、`PC32`/`32` 重定位字节手算、静态库顺序与 GOT/PLT 延迟绑定。
4. **CPU 执行性能（第 4 章）**：超标量关键路径、优化障碍、多路累积打破 RAW 依赖链与分支预测惩罚。
5. **存储层次性能（第 5 章）**：Cache 组相联、矩阵分块工作集推导、伪共享与 Roofline 算术强度模型。
6. **异常与进程（第 6 章）**：四类异常、`fork`/`execve`/`waitpid`、信号位图、异步安全与 `sigprocmask` 消竞态。
7. **内存与分配器（第 7 章）**：四级页表翻译、TLB/COW/mmap、边界标记与亲手实现的迷你 `malloc`。
8. **I/O 与高并发（第 8 章）**：三层文件表、RIO 短计数、`epoll` 红黑树与 LT/ET、线程池死锁破除及非阻塞状态机。

当你下次再敲下一行 `printf`、起一个 Web 服务、或排查一条诡异的线上卡顿时，脑海里浮现的将不再是飘在半空的黑盒语法，而是一整座从物理电平一路通向高并发集群的透明玻璃大厦！

## 动手练习与思考题

**练习 1**：假设磁盘文件 `foo.txt` 初始内容为 `"abcdef"`（6 字节）。请分别写出下列两段代码最终打印的字符是什么，并用内核三层文件表解释原因：
- 代码 A：先 `fd1 = open("foo.txt", O_RDONLY);` 再 `fork();` 子进程读 1 字节并打印，父进程等子进程结束后读 1 字节并打印。
- 代码 B：先 `fork();` 然后父子进程各自独立调用 `open("foo.txt", O_RDONLY);` 并读 1 字节打印。

<details>
<summary>参考答案与解题思路</summary>

- **代码 A**：子进程打印 **`a`**，父进程打印 **`b`**。因为 `fork()` 发生在 `open()` 之后，父子两张描述符表的 `fd1` 指向**同一个全局 OpenFile 表项**（共享偏移量 `pos`）。子进程读走 `'a'` 后 `pos` 变为 `1`，父进程再读自然取到 `'b'`。
- **代码 B**：子进程打印 **`a`**，父进程也打印 **`a`**。因为各自独立调用 `open()` 会创建**两个独立的 OpenFile 表项**，各自维护一份初始值为 `0` 的 `pos`，互不干扰。

</details>

**练习 2**：为什么在 `epoll` 边缘触发（ET）模式下，`listenfd` 不能只调用一次 `accept()`，而必须写成 `while ((cfd = accept(...)) >= 0)`？请描述会出现什么生产事故。

<details>
<summary>参考答案与解题思路</summary>

假如某个瞬间同时到达了 5 个客户端完成 TCP 三次握手并进入全连接队列（Accept Queue），内核将 `listenfd` 标记为可读并在 ET 模式下**只发送 1 次通知**。如果代码只调用 1 次 `accept()`，剩下 4 个已完成握手的连接就会继续憋在队列里！若此后一段时间内再也没有第 6 个新连接到来，那 4 个客户端将**彻底卡死、超时失败**（饥饿）！只有设 `listenfd` 为 `O_NONBLOCK` 并死循环 `accept()` 直到 `EAGAIN`，才能保证队列被完全排空。

</details>

**练习 3**：某银行转账程序定义了函数 `transfer(Account *from, Account *to, int amt)`，里面这样加锁：`lock(&from->mu); lock(&to->mu); ...`。
1. 请构造一个场景说明它会发生死锁（同时点明满足了哪 4 个必要条件）。
2. 请用最少的代码改动彻底根除该死锁，并考虑 `from == to` 自转账怎么办？

<details>
<summary>参考答案与解题思路</summary>

1. 死锁场景：线程 1 调 `transfer(&A, &B, 100)` 锁住 `A.mu` 准备去锁 `B.mu`；同时线程 2 调 `transfer(&B, &A, 50)` 锁住 `B.mu` 准备去锁 `A.mu`。满足互斥、占有且等待（各持一锁等另一锁）、不可抢占及循环等待（$T_1 \to B \to T_2 \to A \to T_1$）。
2. 根治方案：**按账户地址（或唯一账户 `id`）全序加锁**，并前置特判自转账：

```c
void transfer(Account *from, Account *to, int amt) {
    if (from == to) return; /* 防止同一把非递归互斥锁自死锁！ */
    Account *first  = (from < to) ? from : to;
    Account *second = (from < to) ? to   : from;
    pthread_mutex_lock(&first->mu);
    pthread_mutex_lock(&second->mu);
    /* 执行余额检查与转账操作 */
    pthread_mutex_unlock(&second->mu);
    pthread_mutex_unlock(&first->mu);
}
```

</details>

**练习 4**：在本章 `threadpool.c` 中，为什么 `worker_loop` 要在调用 `t.fn(t.arg)` **之前**先执行 `pthread_mutex_unlock(&pool->lock)`？如果手滑把 `t.fn(t.arg)` 放进了锁里面，会产生哪两个严重后果？

<details>
<summary>参考答案与解题思路</summary>

1. **并行度退化为 1（假线程池）**：`pool->lock` 沦为全局大锁，任意时刻只有 1 个工作线程能干活，另外 3 个线程和所有调用 `tp_submit` 的生产者全被挡在锁外傻等，4 核性能退化成单核甚至更慢。
2. **重入死锁风险**：如果某个任务函数 `t.fn` 内部尝试调用 `tp_submit(pool, sub_task, ...)` 向同一个线程池提交子任务，它会去抢自己已经持有的 `pool->lock`，**立刻触发自死锁**！把锁的粒度严格收缩到“仅保护共享队列指针与计数器”是并发编程的黄金法则。

</details>
