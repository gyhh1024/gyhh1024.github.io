---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: computer-systems
series_order: 8
series_title: 计算机系统原理
tags: [epoll, 网络编程, 并发]
title: 计算机系统原理 08 · 系统级 I/O、并发与高并发网络编程
summary: 用程序员视角打通 I/O 与高并发：读懂三层文件表、写健壮读写与 epoll ET 服务器，掌握线程池、死锁与信号处理，并完成可压测的迷你 Reactor 项目与排错清单。
---

## 本章目标与前置知识

前七章我们把单机进程内部打磨得滴水不漏，但真正创造价值的程序必须与外部世界对话——读写磁盘文件、监听成千上万个 TCP 连接、并在多核之间高效安全地并发协作。本章作为全系列收官之战，将系统级 I/O、事件驱动网络模型与多线程同步融会贯通，构建起现代高性能后端服务器的完整基石。

学完本章后，你应当能够：

- 画出内核维护的**描述符表、打开文件表、v-node 表**三层结构，准确推演 `fork()`、`dup2()` 与两次独立 `open()` 对文件偏移量的不同影响。
- 解释网络与管道中**短读/短写（Short Count）**的成因，写出自动处理 `EINTR` 的 `rio_readn`/`rio_writen` 与带缓冲的 `rio_readlineb`，并知道它们为什么不能直接套在非阻塞 socket 上。
- 对比 `select`、`poll` 与 `epoll` 的复杂度与底层数据结构，透彻理解 **LT（水平触发）vs ET（边缘触发）** 以及 ET 必须配合 `O_NONBLOCK` 循环排空至 `EAGAIN` 的原因。
- 说出死锁的四个必要条件与破坏策略，熟练用 `mutex` + 双条件变量（`while` 守卫虚假唤醒）实现**生产者-消费者有界环形队列**。
- 独立编写并读懂**POSIX 迷你线程池**与基于 **`epoll` ET 非阻塞状态机**的高并发网络服务，并能做压测与排错。
- 面试能答：`epoll` 原理、LT/ET、`EPOLLONESHOT`、短读、`SIGPIPE`、条件变量、死锁、线程池锁粒度、Reactor/Proactor 与 `io_uring`。

**前置知识**：第 6 章进程 `fork` 与信号（`EINTR`/`SIGPIPE`）、第 7 章虚拟内存与动态分配。本章的复杂度分析与死锁证明放在折叠块中，主流程以可运行代码、压测和排错命令为主。

## 程序员视角：这章用在哪

“高并发”听起来玄，落到代码上常常就是几个朴素问题：**怎么同时盯住很多个连接、怎么保证读写完整、怎么在线程之间安全地传任务、出了事怎么查**。Nginx、Redis、Netty、Node.js/libuv 都在做类似的事：用事件循环（Linux 上通常是 `epoll`，BSD/macOS 上是 `kqueue`，Windows 上是 IOCP）监听大量 `fd`，只处理就绪的那些，而不是每个连接开一个线程阻塞在 `read` 上。你在面试里被问到的 C10K/C100K、LT/ET、Reactor，以及线上遇到的“连接一多就卡死”“CPU 100% 但 QPS 很低”“线程池任务越堆越多”，都在这章的范围里。

客户端和音视频/游戏/嵌入式同样离不开这套模型：GUI 事件循环、网络收包、解码任务、定时器、管道与子进程管理，本质都是“事件驱动 + 非阻塞 + 线程/进程协作”。TCP 是字节流，没有消息边界，短读、粘包、半包是常态；你写一个自定义协议，必须自己定义帧格式（换行、长度前缀或固定长度），并在事件循环里按状态机处理。线程池则适合把 CPU 密集或阻塞磁盘任务从 I/O 线程里摘出去，避免阻塞事件循环。

这一章也是排错能力的分水岭：会用 `ss` 看连接状态、用 `strace` 看 `accept4`/`recvfrom`/`sendto`/`epoll_wait`、用 `gdb` 看线程栈、用 `perf`/`top -H` 看哪个线程在烧 CPU，比背下 `epoll` 的红黑树实现更能救火。至于内核 `eventpoll` 源码、`epoll` 回调细节、无锁队列和 `io_uring` 的 SQE/CQE 布局，可以先跳过；先把“阻塞 socket + 线程池”写对，再升级到事件循环，最后才是 `io_uring`。面试关联：三层文件表、短读、select/poll/epoll、LT/ET、`EPOLLONESHOT`、`SIGPIPE`、条件变量与死锁、线程池锁粒度、Reactor/Proactor。

- **后端/中间件**：Nginx/Redis/Netty/libuv 的事件循环；连接数、backlog、`ulimit -n`、`TIME_WAIT`、fd 泄漏；服务端 `SIGPIPE` 与优雅退出。
- **协议与客户端**：TCP 粘包/半包、HTTP 头逐行读取、长度前缀协议；短读短写和 `EAGAIN` 处理；非阻塞连接与超时。
- **并发组件**：线程池 + 有界队列；任务拒绝策略；锁粒度；死锁；生产者-消费者。
- **面试关联**：fd 与文件表、`epoll` 原理、LT/ET、`EPOLLONESHOT`、条件变量 `while`、死锁四条件、线程池锁范围、Reactor/Proactor。
- **可以先跳过**：内核红黑树/等待队列源码、`epoll` 回调逐行实现、无锁队列、`io_uring` 细节；需要做极致性能时再深入。

## Unix 三层文件表：`open`、`dup2` 与 `fork` 的本质区别

Unix 哲学中最经典的一句话是“**一切皆文件**”——普通磁盘文件、管道、终端、甚至 TCP 套接字都统一暴露为一个小整数**文件描述符（File Descriptor, fd）**。但内核内部并不是直接把 `fd` 映射到磁盘文件的，而是精心设计了**三层表结构**：

1. **描述符表（Descriptor Table，每进程私有）**：下标即 `fd`（默认 `0=stdin`、`1=stdout`、`2=stderr`），每项包含 `FD_CLOEXEC` 等标志以及一个指向全局打开文件表表项的指针。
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

- 为什么 Shell 重定向 `cmd > log.txt` 只需 `dup2(log_fd, STDOUT_FILENO)`？它仅仅把本进程 `fd 1` 的指针改指 `log_fd` 对应的 OpenFile 表项，此后 `printf` 写 `fd 1` 就丝滑地落进了 `log.txt`。注意 `dup2` 会先关闭目标 `fd`（如果已打开），再复制；两个 fd 共享同一个偏移和状态。
- 为什么父子进程 `fork()` 后一起写同一个日志文件，不会互相覆盖，而是顺序接续（但可能交错）？因为它们共享同一个 OpenFile 表项（**共用同一个 `pos`**）；反之若各自独立调用 `open()`，则有两个独立 `pos`，先写者会被后写者无情覆写（除非加 `O_APPEND` 让内核在每次写前原子地定位到文件尾再写）。

| 场景 | 描述符表 | 打开文件表 | 读写偏移 |
| --- | --- | --- | --- |
| `dup2(old, new)` | 两个 fd 项指向同一 OpenFile | 共享一个表项 | 共享 |
| `fork()` | 子进程复制父进程的 fd 表 | 仍指向同一 OpenFile | 共享 |
| 两次独立 `open()` | 各自 fd | 两个独立 OpenFile | 独立 |
| `O_APPEND` | — | 同一 OpenFile | 每次写前定位到文件尾，追加写 |

还有一个常被忽略的细节：`close(fd)` 只是把该 OpenFile 的 `refcnt` 减 1；只有当 `refcnt` 降为 0 时，内核才真正释放 OpenFile 并关闭底层资源。所以 `fork` 后子进程关闭 fd 并不会影响父进程；`dup2` 出来的两个 fd 也各自需要 `close`。排查 fd 泄漏时，看的是 `/proc/<pid>/fd` 下的实际文件，而不是代码里 `close` 调了几次。

## 短读短写与 RIO 健壮 I/O 封装

初学者常误以为 `read(fd, buf, 1024)` 要么失败，要么一定读满 1024 字节。但在真实系统里，以下情况经常产生**短计数（Short Count）**——返回值大于 `0` 却小于请求的 `n`：遇到文件尾 `EOF`、TCP 协议栈分片导致当前内核接收缓冲只有一部分字节、管道读写端吞吐差、以及最隐蔽的**被信号中断（返回 `-1` 且 `errno == EINTR`）**。

另外，`write(fd, buf, n)` 也可能只写一部分就返回；对非阻塞 socket，还会返回 `-1` 且 `errno == EAGAIN`。因此：

- **阻塞 fd 上的 RIO**：循环读写直到读满/写完、EOF 或致命错误；`EINTR` 自动重试。
- **非阻塞 fd 上的事件循环**：不能阻塞在 `write` 里等；要把未发完的数据留在用户态输出缓冲区，`EAGAIN` 时注册 `EPOLLOUT`，内核可写后再继续。RIO 的 `rio_writen` 只重试 `EINTR`，遇到 `EAGAIN` 会返回 `-1`，它不适合直接用于非阻塞 socket。

CSAPP 设计了健壮 I/O（**RIO**）无缓冲循环读写封装：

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

对于需要逐行读取文本协议（如 HTTP 请求头 `\r\n`）的场景，如果每次 `read(fd, &c, 1)` 只读 1 字节，系统调用上下文切换开销会爆炸；**带缓冲版 `rio_readlineb`** 在用户态维护一个 8 KB 内部缓冲区 `rio_t`，一次 `read` 批量预读再在用户态按行切片，兼顾速度与短计数安全。完整实现如下（已补上所需头文件，可与上一段 RIO 代码放同一文件）：

```c
#include <errno.h>
#include <string.h>
#include <unistd.h>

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

使用要点：

- `rio_readn` 返回的是“实际读到的字节数”，可能小于 `n`（EOF）或 `-1`（错误）；调用方必须检查返回值，不能假设读满。
- `rio_readlineb` 返回 `0` 表示 EOF，`-1` 表示错误；它最多读 `maxlen - 1` 字节并补 `'\0'`，超长行会被截断，协议解析要能处理“一行太长”的情况（丢弃/返回错误/关闭连接）。
- 网络服务通常还要处理 `SIGPIPE`：对端关闭后继续 `write` 会收到 `SIGPIPE`，默认动作是终止进程；启动时忽略它（`signal(SIGPIPE, SIG_IGN)` 或 `sigaction`）并在写 socket 时用 `MSG_NOSIGNAL`，把错误变成 `EPIPE` 返回值，由业务关闭连接。
- **阻塞与超时**：`read` 可能永远阻塞；给 socket 设置 `SO_RCVTIMEO` 或改用非阻塞 + 事件循环/超时机制。注意 `SO_RCVTIMEO` 是阻塞读的超时，不适用于 `epoll` 事件循环里的非阻塞读。

## I/O 多路复用演进：`select`、`poll` 到 `epoll`

如果要同时服务 100,000 个并发长连接（经典的 C10K / C100K 问题），为每个连接开一个线程会瞬间耗尽栈内存和上下文切换开销。**I/O 多路复用（I/O Multiplexing）**让单个线程同时盯住所有 `fd`，谁有数据就绪就只处理谁。

| 机制 | 最大 fd 限制 | 内核数据结构 | 每次等待拷贝与扫描复杂度 | 触发模式 |
| --- | --- | --- | --- | --- |
| **`select`** | 默认 `FD_SETSIZE = 1024`（固定位图） | 每次调用从用户态整张拷入内核 | 拷贝 `O(n)` + 轮询扫描 `O(n)` | 仅水平触发 LT |
| **`poll`** | 无硬上限（`pollfd` 动态数组） | 每次调用仍整张拷入内核 | 拷贝 `O(n)` + 轮询扫描 `O(n)` | 仅水平触发 LT |
| **`epoll`** | 仅受系统内存与 `ulimit -n` 限制 | 内核常驻**红黑树 `rbr`** + **双向就绪链表 `rdllist`** | 注册 `O(log n)`；`epoll_wait` `O(k)`（`k` 为活跃数） | **LT 与 ET** |

当 10 万个连接里同一毫秒只有 10 个活跃时，`select`/`poll` 每次都要傻傻扫描全部 10 万项；而 **`epoll` 的事件回调机制**只在网卡中断唤醒某个 socket 的瞬间，把它对应的 `epitem` 节点挂入 **`rdllist` 就绪链表**，`epoll_wait` 直接摘取那 10 个就绪事件返回。这里的关键不是“红黑树比数组快多少”，而是**内核记住了你关心哪些 fd，并且只把就绪的还给你**。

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
> 1. 文件描述符**必须设为非阻塞 `O_NONBLOCK`**，否则循环排空到最后一次读时线程会阻塞卡死整个事件循环。
> 2. 收到可读事件后**必须 `while` 循环读取直到 `read`/`recv` 返回 `-1` 且 `errno == EAGAIN`（或 `EWOULDBLOCK`）**；若只读一部分就停手，内核不会再提醒你，剩余字节会在缓冲区里永远饥饿。
>
> 另外，如果采用**多线程 Reactor**（多个工作线程共享同一个 `epfd` 调 `epoll_wait` 或把就绪 `fd` 派发给线程池处理），还务必叠加 **`EPOLLONESHOT`** 标志：否则当线程 A 刚读了一半请求还在解析时，新到的 TCP 分片可能再次触发 `EPOLLIN` 把同一个 `fd` 交给线程 B，导致**两线程并发乱序读写同一条连接**。使用 `EPOLLONESHOT` 后，内核保证同一时间最多只有 1 个线程拿到该 `fd`，处理完毕后再由该线程调用 `epoll_ctl(EPOLL_CTL_MOD)` 重新武装事件。

`epoll` 的使用要点：

- `epoll_create1(0)` 创建实例，返回 epfd；`epoll_ctl(ADD/MOD/DEL)` 增删改；`epoll_wait` 等待；`data.ptr`（或 `data.fd`）用来携带你的连接上下文。
- `epoll_wait` 返回 `-1` 且 `errno == EINTR` 时，不要当错误退出；检查停止标志后继续等待。
- 监听 `fd` 在 ET 模式下也要循环 `accept` 到 `EAGAIN`，否则同时到达的多个连接会留在全连接队列里饥饿。
- `epoll` 不是“零拷贝”也不是“没有开销”：每次就绪事件仍要 `recv`/`send` 系统调用，数据仍要从内核缓冲拷到用户缓冲；理解这一点才能正确评估性能。

<details>
<summary>数学推导（可选看）：为什么 select/poll 是 O(n)，epoll 是 O(k)</summary>

设监控的连接数为 `n`，某次等待时真正活跃的连接数为 `k`，单次用户态/内核态拷贝或扫描的代价为常数 `c`。

**select/poll**：每次调用都要把 `n` 个描述符/事件从用户态拷进内核，并轮流检查每个 fd 是否就绪：

$$
T_{\text{select/poll}} \approx c_{\text{copy}} \cdot n + c_{\text{scan}} \cdot n = O(n)
$$

即使只有 `k = 10` 个连接活跃，也要为 10 万个 `fd` 付费。

**epoll**：注册 `fd` 时一次性插入内核红黑树（`epoll_ctl` 均摊 `O(log n)`，添删时）；网卡收包/可写事件通过回调把就绪的 `epitem` 挂到 `rdllist`；`epoll_wait` 只把就绪节点拷回用户态：

$$
T_{\text{epoll}} \approx c_{\text{pop}} \cdot k = O(k)
$$

当 `k << n` 时，`O(k)` 与 `O(n)` 的差距随连接数拉大而显著。注意：如果所有连接都同时活跃（`k ≈ n`），epoll 的“只返回就绪”优势就不明显，甚至可能因为回调/链表开销而略慢；这就是为什么“高并发”场景下要尽量让多数连接处于空闲或少量活跃，而不是所有连接一起忙。

**LT 与 ET 的区别**可以用“电平”和“边沿”理解：

- LT：只要缓冲区非空（电平为高），每次 `epoll_wait` 都会报告；你读了一半，下次还报告。
- ET：只在状态从“无数据”变“有数据”时报告一次；你必须一次把数据读到 `EAGAIN`（或读到应用层完整帧），否则剩余数据不会触发新事件。

ET 少通知、少重复处理，适合高性能服务器，但对“必须排空”的纪律要求高；LT 更宽容，写错了最多多唤醒几次，不会立刻丢事件。生产上如果团队对 ET 不熟，LT 常常是更稳的选择；用 ET 就要把 `EAGAIN` 循环、`EPOLLOUT` 管理、`EPOLLONESHOT`（多线程）一并设计好。

</details>

### 架构视野：从 Reactor 到 Proactor 与 `io_uring`

前文实现的状态机配合线程池属于经典的 **Reactor（反应堆）模型**：应用先向 `epoll` 注册兴趣事件，由内核告知“某个 `fd` 现在**可以**非阻塞地读/写了”，然后**应用自己**发起 `recv`/`send` 把字节在内核缓冲与用户缓冲之间搬运一遍；若是纯计算型任务则交给 Worker 线程池，I/O 线程绝不阻塞。Nginx、Redis、libevent、libuv 的 Linux 后端都遵循这个思路。

再往前一步是 **Proactor（前摄器）模型**：应用直接向内核递交“帮我把数据读进这段用户缓冲区，**读完之后**再通知我”。Windows 的 IOCP 是典型 Proactor；在 Linux 5.1+ 上，**`io_uring`** 通过用户态与内核态共享的两条无锁环形队列（提交队列 SQ 与完成队列 CQ），覆盖常规磁盘文件的异步 I/O，并在后续内核版本中逐步补齐 socket 的 send/recv/accept 等操作（具体支持范围随内核版本变化，使用前查目标内核文档）。在高 QPS 存储与代理场景里，成熟实现能减少 `epoll_wait` + `read`/`write` 的系统调用次数和拷贝；但 `io_uring` 的接口、权限（部分环境会限制 `io_uring_setup`）与生态成熟度需要评估，不要为了“新”而新。

但无论上层抽象如何进化，本章讲透的**三层文件表、非阻塞状态机、`EAGAIN` 语义、部分读写、背压与并发的锁粒度控制**依然是每一位系统工程师的核心内功。

## POSIX 线程同步、死锁条件与有界队列

I/O 多路复用擅长高并发网络调度，但遇到 CPU 密集型计算或阻塞磁盘任务时，仍需要多核**线程（`pthread`）**协作。线程之间共享同一进程的地址空间（代码、堆、全局变量），只有**栈、寄存器和线程局部存储（TLS）**私有。

共享带来零拷贝快感，也带来致命的数据竞争。两个线程同时执行 `cnt++`（拆成 `load`、`add`、`store` 三条指令），一旦交错落入**进度图（Progress Graph）的不安全区（Unsafe Region）**，就会丢失更新。用 `_Atomic`、`pthread_mutex_t` 或信号量把“读—改—写”变成临界区，才是正确做法；`volatile` 不是同步原语。三大同步原语各司其职：

1. **互斥锁（`pthread_mutex_t`）**：保证同一时刻最多只有 1 个线程进入临界区；默认是非递归锁，同一线程重复加锁会死锁。
2. **条件变量（`pthread_cond_t`）**：让线程在某个谓词不成立时原子地**释放锁并休眠**，被通知唤醒后重新抢锁。**务必用 `while (!cond)` 而非 `if (!cond)`**——因为 POSIX 允许**虚假唤醒（Spurious Wakeup）**，且多个消费者醒来时条件可能已被前者抢先破坏。
3. **计数信号量（`sem_t`）**：维护一个非负整数计数值，支持原子 `P`（`sem_wait`，减 1，若为 0 则阻塞）与 `V`（`sem_post`，加 1 并唤醒等待者）。用 `mutex=1`、`slots=N`、`items=0` 三信号量同样可以优雅实现生产者-消费者模型。

条件变量的标准用法：

```c
pthread_mutex_lock(&mu);
while (!ready) {                    /* 必须 while，不能 if */
    pthread_cond_wait(&cv, &mu);    /* 原子地释放 mu 并休眠，醒来后重新持有 mu */
}
/* 这里 ready 为真，且持有锁；做临界区操作 */
pthread_mutex_unlock(&mu);
```

### 死锁的四个必要条件与破除之道

当线程 1 锁住 `A` 等 `B`，线程 2 锁住 `B` 等 `A`，双方永久互等形成**死锁（Deadlock）**。死锁产生必须同时满足四个条件：

1. **互斥（Mutual Exclusion）**：资源同一时刻只能由一个线程独占。
2. **占有且等待（Hold and Wait）**：线程持有一把锁的同时去请求另一把锁。
3. **不可抢占（No Preemption）**：已分配的锁不能被强制剥夺。
4. **循环等待（Circular Wait）**：存在一个线程等待环路。

工程上最实用、零开销的破除手段是破坏**循环等待**——**全局统一加锁顺序（Lock Ordering）**：所有线程无论在何处需要同时获取两把锁，必须严格按同一全序（例如按账户唯一 id，或按互斥锁的地址/编号排序）依次加锁。另外，`transfer(A, A)` 这种“自转账”会请求同一把非递归锁两次，必须提前特判；不要直接比较两个指向不同对象的指针（C 标准未定义），用 `uintptr_t` 或业务 id 排序。

<details>
<summary>数学推导（可选看）：循环等待的图论解释与加锁全序为什么有效</summary>

把线程和锁建模成有向图：若线程 `T` 持有锁 `L_1` 并等待锁 `L_2`，画一条边 `L_1 → L_2`；若线程 `T` 正在等待锁 `L`，可理解为从“当前持有的资源”指向“等待的资源”。死锁意味着存在一个等待环路：

$$
L_1 \to L_2 \to \dots \to L_m \to L_1
$$

**统一加锁顺序**给每把锁赋一个全序 `rank(L)`（例如按账户 id 或 `uintptr_t` 地址从小到大）。如果所有线程都只在持有较低序号锁时申请较高序号锁，那么任何等待边都满足：

$$
\operatorname{rank}(L_i) < \operatorname{rank}(L_{i+1})
$$

沿环路累加会得到：

$$
\operatorname{rank}(L_1) < \operatorname{rank}(L_2) < \dots < \operatorname{rank}(L_m) < \operatorname{rank}(L_1)
$$

这是矛盾的，因此不存在等待环，循环等待条件被破坏，死锁不可能发生（前提是加锁顺序在**所有**代码路径上都一致，且没有其他资源/条件变量/不可抢占资源参与）。注意：破坏四个条件中的任意一个都足以防止死锁，但“统一顺序”最便宜、最常用；也可以用 `pthread_mutex_trylock` 失败回退、超时锁或一次性申请所有锁，但会引入重试、活锁或复杂度。

**自死锁**是另一个常见特例：非递归锁被同一线程加两次。`transfer(A, A)` 会在 `lock(A)` 后再次 `lock(A)`，等待自己释放锁，永远不返回。解法是入口特判 `if (from == to) return;`，或使用递归锁（但递归锁会掩盖设计问题，不推荐滥用）。

**条件变量里的“丢失唤醒”**与信号章节的 `pause` 类似：检查谓词和进入等待必须是一个原子动作；`pthread_cond_wait` 通过“释放锁 + 休眠”的原子性以及“被唤醒后重新抢锁”的语义，配合 `while` 守卫，保证谓词在真正处理前是新的。用 `if` 会在虚假唤醒或竞争下直接进入错误分支。

</details>

## 完整 C 实战一：POSIX 迷你线程池（有界环形队列）

下面的 `threadpool.c` 完整实现了一个基于 `mutex` + 双条件变量（`not_empty`、`not_full`）有界环形缓冲区的多线程线程池，支持任务提交、并发执行与优雅排空退出。编译运行：`gcc -std=c11 -O2 -pthread threadpool.c -o threadpool && ./threadpool`。

```c
#include <pthread.h>
#include <stdint.h>      /* intptr_t：把整数装进 void* 传给任务函数 */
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

代码走读（也是面试常问的“为什么这样写”）：

- **锁只保护队列状态**：`worker_loop` 在取出任务后立刻 `pthread_mutex_unlock(&pool->lock)`，再执行 `t.fn(t.arg)`。如果把任务执行放在锁内，线程池会退化成单线程，且任务内部若再次 `tp_submit` 会自死锁。
- **`while` 守卫**：`while (pool->count == 0 && !pool->shutdown)` 防止虚假唤醒和多消费者竞争；`tp_submit` 里对 `count == cap` 也用 `while`。
- **有界队列**：`queue_cap` 是背压手段；队列满时提交者阻塞，防止内存无限增长。生产环境通常再加“拒绝策略/超时”，避免慢任务把上游拖死。
- **优雅退出**：`tp_destroy` 先置 `shutdown` 并 `broadcast` 两个条件变量，再 `join` 所有 worker；worker 会先排空队列中已有任务再退出，不会丢任务。如果希望“立即丢弃”，需要另设取消/丢弃逻辑。
- **任务错误隔离**：示例任务很简单；真实任务函数要保证异常/错误不会让 worker 线程退出；C 里没有异常，但 `longjmp`/段错误会直接带崩进程，需要在任务入口做防御或在架构上隔离进程。

## 完整 C 实战二：`epoll` ET 非阻塞状态机

当面对海量慢连接或半包粘包 TCP 流时，把每个连接建模为一个独立的**非阻塞状态机 `conn_t`**（结合前面的线程池可升级为经典的 **Reactor + Worker 线程池**架构）是 Nginx、Redis 和 Netty 共同的底层范式。下面的 `epoll_et_sm.c` 是一个可运行的回显服务器骨架：`gcc -std=c11 -O2 -Wall epoll_et_sm.c -o echo_sm`，运行后另开终端 `printf "hello epoll\n" | nc 127.0.0.1 8080`。

```c
/* epoll_et_sm.c — Linux 平台编译：gcc -std=c11 -O2 -Wall epoll_et_sm.c -o echo_sm */
#define _GNU_SOURCE          /* 暴露 MSG_NOSIGNAL 等 Linux 扩展；也可用严格 POSIX 宏 + 忽略 SIGPIPE */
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

预期交互输出：

```text
# 服务端终端
[echo_sm] listening on 127.0.0.1:8080 (epoll ET + nonblocking)

# 客户端终端
hello epoll
```

代码走读：

- **监听 fd 也走 ET**：`accept` 必须循环到 `EAGAIN`，否则一次只接一个连接，剩余的连接会卡在全连接队列。
- **连接 fd 非阻塞**：`set_nonblocking(cfd)` 是 ET 的前提；`recv`/`send` 在 `EAGAIN` 时立刻返回，事件循环不被阻塞。
- **发送缓冲管理**：`SEND_RESP` 状态下循环 `send`；如果内核发送缓冲满（`EAGAIN`），通过 `mod_epoll(..., EPOLLOUT)` 挂起，等可写事件再继续；发送完切回 `EPOLLIN`，避免 `EPOLLOUT` 常驻导致 CPU 100% 空转。
- **`SIGPIPE` 与 `MSG_NOSIGNAL`**：启动时忽略 `SIGPIPE`，`send` 带 `MSG_NOSIGNAL`，对端异常关闭时得到错误返回而不是进程被杀。
- **这个骨架的局限**：它把一次 `recv` 到的所有字节整体回显，不按行解析；没有多行流水线/粘包的逐帧处理；没有背压（如果客户端只发不收，`c->buf` 会满）；没有优雅退出和连接统计；`EPOLLONESHOT` 也没加（单线程事件循环不需要，多线程 Reactor 需要）。下一节的 `mini_reactor` 项目会逐项补齐这些；这也是从“能跑”到“能上线”的距离。
- **特性宏**：示例开头用 `_GNU_SOURCE` 暴露 `MSG_NOSIGNAL` 等 Linux 扩展；若你坚持严格 POSIX 宏，可以去掉 `MSG_NOSIGNAL` 并依赖启动时的 `SIGPIPE` 忽略（但推荐两者都保留，防御更完整）。不同 libc 的特性宏暴露范围略有差异。

## 面试高频与速查

**Q：`fd`、打开文件表、v-node 三层是什么关系？`fork`/`dup2`/两次 `open` 的偏移怎么变？**
A：fd 是进程描述符表下标；描述符表项指向全系统共享的打开文件表项（保存偏移 `pos` 与引用计数），打开文件表项再指向 v-node/inode（文件元数据）。`dup2` 让两个 fd 指向同一打开文件表项，共享偏移；`fork` 复制描述符表但共享打开文件表项，共享偏移；两次独立 `open` 产生两个打开文件表项，偏移独立。`close` 只减引用计数，最后一个 close 才真正释放。

**Q：什么是短读/短写？怎么保证读满 `n` 字节、写完 `n` 字节？**
A：`read`/`write` 可能只处理一部分（EOF、TCP 分片、管道、信号中断 `EINTR`），返回值小于请求值。阻塞式用循环：读时记录已读并重试 `EINTR`，读到 `n` 或 EOF/错误；写时循环直到全部写完，`EINTR` 重试。非阻塞 socket 上 `EAGAIN` 不是错误：要把未完成的数据留在用户缓冲，等 `EPOLLOUT` 再续写；不能直接套用阻塞式 `rio_writen`。

**Q：`select`、`poll`、`epoll` 的区别？为什么 `epoll` 在大量连接时更优？**
A：`select` 用固定位图（`FD_SETSIZE` 默认 1024），每次调用拷贝并扫描全部 fd，复杂度 `O(n)`；`poll` 用动态数组，没有硬上限，但同样每次拷贝、扫描 `O(n)`；`epoll` 在内核维护红黑树 + 就绪链表，注册一次，`epoll_wait` 只返回就绪的 `k` 个，复杂度 `O(k)`，且支持 LT/ET。注意 `epoll` 仍需 `recv`/`send` 系统调用和用户/内核拷贝，`k` 接近 `n` 时优势不明显。

**Q：LT 和 ET 的区别？ET 为什么必须非阻塞并读到 `EAGAIN`？**
A：LT 是电平触发：只要缓冲区有数据，每次 `epoll_wait` 都通知；ET 是边沿触发：状态从无到有时只通知一次。ET 下如果只读一部分就停下，内核不会再提醒，剩余数据会饥饿；因此要循环读到 `EAGAIN`（或应用层完整帧）。同时必须 `O_NONBLOCK`，否则最后一次读会阻塞整个事件循环。LT 更宽容，ET 更高效但纪律要求高。

**Q：`EPOLLONESHOT` 解决什么问题？**
A：多线程共享 epfd 时，同一个 fd 的就绪事件可能被多个线程同时拿到，导致两个线程并发读写同一连接、乱序或数据损坏。`EPOLLONESHOT` 让事件只通知一次，处理线程必须用 `EPOLL_CTL_MOD` 重新武装；在此期间其他线程拿不到该 fd。单线程事件循环不需要它；多线程 Reactor/线程池派发时应当使用。

**Q：服务端为什么会因为 `SIGPIPE` 挂掉？怎么处理？**
A：对端关闭后继续 `write`/`send`，内核发出 `SIGPIPE`，默认动作是终止进程。处理：启动时忽略 `SIGPIPE`（`signal(SIGPIPE, SIG_IGN)` / `sigaction`），`send` 带 `MSG_NOSIGNAL`，检查返回值并关闭连接；同时处理 `EPIPE`/`ECONNRESET`。不要用“捕获后继续写”硬撑，连接已经不可用。

**Q：条件变量为什么必须 `while` 而不是 `if`？`signal` 和 `broadcast` 怎么选？**
A：POSIX 允许虚假唤醒；多个消费者被唤醒时，条件可能已被先醒者破坏；因此醒来后必须重新检查谓词。`signal` 只唤醒一个等待者，适合“一个事件只需一个消费者处理”；`broadcast` 唤醒全部，适合状态变化影响所有等待者（如关闭、队列清空）。用 `while` 守卫 + 正确的谓词是根本；`signal`/`broadcast` 选错会导致丢失唤醒或惊群。

**Q：死锁的四个必要条件是什么？工程上怎么破？**
A：互斥、占有且等待、不可抢占、循环等待。最常用的是破坏循环等待：全局统一加锁顺序（按 id/地址全序）；也可用 `trylock` 回退、超时锁、一次性申请资源。还要防自死锁（`transfer(A,A)` 对同一非递归锁加两次）。加锁顺序必须所有路径一致，并写进团队规范/代码审查。

**Q：线程池为什么要“锁外执行任务”？有多少坑？**
A：锁内执行任务会让并行度退化为 1，且任务若再次提交到同一线程池会自死锁；持锁执行慢任务还会阻塞生产者和其它 worker。正确做法是锁内只取任务/更新队列，锁外执行。另一个坑是 `tp_destroy` 的退出语义：要让 worker 排空队列再退出，并用 `broadcast` 唤醒所有等待者；有界队列满时提交者会阻塞，需要拒绝/超时策略。

**Q：Reactor 和 Proactor 的区别？`io_uring` 是什么？**
A：Reactor 是“内核告诉你 fd 可读/可写，应用自己 `recv`/`send`”；Proactor 是“应用提交读写请求，内核完成后通知”。Windows IOCP 是典型 Proactor；Linux 5.1 引入 `io_uring`，用 SQ/CQ 共享环形队列支持异步 I/O，后续内核逐步补齐 socket 操作。选择时考虑内核版本、部署环境权限、生态与可维护性；本章的 `epoll` 状态机仍是理解异步 I/O 的基础。

**一句话记住：**

- `epoll` 的胜利是“只返回就绪的 `k` 个”，不是“零开销”；ET 的代价是“必须排空”。
- 短读短写是常态，**循环 + 缓冲**才是正确姿势；非阻塞里的 `EAGAIN` 要等 `EPOLLOUT`，不是错误。
- 线程池的锁只保护队列，任务在锁外跑；条件变量永远 `while` 守卫。
- 死锁先破“循环等待”：**全局统一加锁顺序**；自转账先特判。
- 线上三件套：`ss` 看连接、`strace` 看系统调用、`gdb`/`perf` 看线程和热点。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| --- | --- | --- |
| 高并发服务器运行一段时间后毫无预兆悄然退出 | 客户端异常断开后服务端继续 `write`/`send`，内核发出 **`SIGPIPE`**（默认动作终止进程） | 启动时设 `signal(SIGPIPE, SIG_IGN)` 或 `sigaction`，并在 `send` 传入 `MSG_NOSIGNAL`；检查返回值 |
| ET 模式下连接偶尔卡死、数据明明已到却收不到 | 没循环读到 **`EAGAIN`**（或 `accept` 并发来两条只接了一条） | 所有 ET 监听的 `fd` 设 `O_NONBLOCK` 并死磕排空循环至 `EAGAIN`；监听 fd 也要 `while accept` |
| `pthread_cond_wait` 用 `if` 导致从空队列弹出垃圾任务 | 发生**虚假唤醒**或被其他消费者抢先取走元素 | **铁律**：永远写 `while (cond_not_met) pthread_cond_wait(...)` |
| 写完 `send` 后忘了把 `EPOLLOUT` 切回 `EPOLLIN` | 只要发送缓冲有空位，`EPOLLOUT` 就持续就绪造成 CPU **100% 空转** | 写完数据立刻 `mod_epoll(..., EPOLLIN)`（见 `drive_conn` 末尾）；只在有未发完数据时关注 `EPOLLOUT` |
| 忘记 `SO_REUSEADDR`，服务重启报 `Address already in use` | 上一个连接仍停留在 TCP **`TIME_WAIT`** 状态（2 MSL） | `bind` 前设置 `setsockopt(..., SO_REUSEADDR, ...)`；注意它只解决重启绑定，不是安全/连接复用魔法 |
| 多线程共享 epfd，两个线程同时处理同一连接 | 缺少 `EPOLLONESHOT`，或事件派发后未重新武装 | 加 `EPOLLONESHOT`；处理完成用 `EPOLL_CTL_MOD` 重新注册；或改用单线程事件循环 + 线程池做任务 |
| 服务端只能处理一次请求，后续连接无响应/超时 | `accept` 只调一次；或 ET 下 `epoll_wait` 返回后没有继续 accept 到 `EAGAIN` | 监听 fd 设为非阻塞并 `while (accept >= 0)`；检查 accept 的 `EAGAIN`/`EINTR`/`EMFILE` 处理 |
| `write`/`send` 返回值没检查，长响应偶尔被截断 | 内核发送缓冲满或网络拥塞导致部分写；阻塞 socket 也可能短写 | 用循环发送/用户态写缓冲；非阻塞时 `EAGAIN` 挂起 `EPOLLOUT`；不要假设一次写完 |
| 线程数/连接数一多就 `Too many open files` | `ulimit -n` 太低，或连接/文件 fd 泄漏（忘记 close） | 调高 `ulimit -n` 并检查 `/proc/<pid>/fd` 数量；设置 `MAX_CONNS`/连接超时；`accept` 遇到 `EMFILE` 要降级/告警 |
| 队列满时请求被无限阻塞，上游雪崩 | 线程池队列无界或提交阻塞无超时 | 用有界队列 + 拒绝策略/超时；监控队列长度、任务耗时；把慢任务隔离到独立线程池 |
| 监听端口连接被拒绝/超时，但程序没报错 | `listen` 的 backlog 被 `net.core.somaxconn` 截断，或全连接队列满 | 查 `cat /proc/sys/net/core/somaxconn`、`ss -lnt` 的 `Send-Q`/`Recv-Q`；调大 backlog 与 `somaxconn`，并确保事件循环及时 accept |
| 服务关了但客户端仍显示连接/端口占用 | 进程未退出、连接处于 `TIME_WAIT`/`CLOSE_WAIT`，或子进程继承了 fd | `ss -tanp` 看状态与进程；`CLOSE_WAIT` 多为应用没 close；`TIME_WAIT` 是正常回收；检查 `O_CLOEXEC` 与 fork 后 fd 泄漏 |
| `epoll_wait` 偶尔返回 `-1`，事件循环退出 | 把 `EINTR` 当错误；信号（如 `SIGUSR1`）打断了等待 | 检查 `errno == EINTR`，看停止标志后 `continue`；同时检查业务代码是否在事件循环里做了阻塞操作 |

### 排错命令与定位步骤

1. **看端口与连接状态**：`ss -lntp` 看监听、backlog、进程；`ss -tanp state established`、`ss -tan state time-wait` 看 ESTABLISHED/TIME_WAIT；`ss -s` 看汇总。`ss -tanp | grep CLOSE_WAIT` 若很多，通常是应用没关闭连接。`lsof -p <pid>` 或 `ls -l /proc/<pid>/fd` 看 fd 泄漏；`ulimit -n`、`cat /proc/<pid>/limits` 看上限。
2. **用 `strace` 看系统调用与事件**：`strace -f -e trace=socket,bind,listen,accept,accept4,recvfrom,recvmsg,sendto,sendmsg,epoll_wait,epoll_ctl -p <pid>` 或 `-o net.log`；关注 `accept`/`accept4` 是否循环、`recvfrom` 是否读到 `EAGAIN`、`sendto` 是否短写、`epoll_wait` 是否频繁空转。`strace -c -f -p <pid>` 看系统调用次数与耗时占比；`ptrace` 权限受限时检查 `kernel.yama.ptrace_scope`/容器 `CAP_SYS_PTRACE`。必要时用 `tcpdump -i lo port 8080 -nn -w cap.pcap`（需权限）配合 `curl -v`/`nc` 确认请求是否到达、响应是否完整，避免把“应用没发”误判成“网络丢包”。
3. **看线程与 CPU 热点**：`top -H -p <pid>` 或 `ps -L -o pid,tid,pcpu,stat,comm -p <pid>` 找哪个线程在烧 CPU；`perf top -p <pid>`、`perf record -g -p <pid>` + `perf report` 看热点。`EPOLLOUT` 常驻或忙轮询会让某线程 100% CPU 但 QPS 很低，这时检查事件注册与 `EAGAIN` 处理；锁竞争/大量 `futex` 表现为线程多但吞吐低。
4. **卡死/死锁时看栈**：`gdb -p <pid>` 后 `thread apply all bt`；看线程是否都停在 `pthread_mutex_lock`/`futex`/`pthread_cond_wait`，以及各自持有的锁；`info threads` 切换线程。`pstack <pid>`（若安装）可快速抓栈。核心转储：`ulimit -c unlimited`，崩溃后 `gdb ./srv core` 看所有线程。
5. **看资源上限与内核参数**：`cat /proc/sys/net/core/somaxconn`（监听 backlog 上限）、`cat /proc/sys/net/ipv4/ip_local_port_range`（客户端临时端口范围）、`ulimit -n`、`cat /proc/<pid>/limits`；`sysctl net.ipv4.tcp_tw_reuse` 等参数不要盲改，先确认是连接回收问题还是应用泄漏。

### 工程实践建议

- **I/O 线程绝不阻塞**：事件循环里不做 DNS、磁盘同步读写、日志同步落盘、`sleep`、`pthread_join`；CPU/阻塞任务交给线程池，结果通过队列/pipe 回事件循环。
- **背压优先于“无限缓冲”**：连接输入/输出缓冲设上限；输出满了就停止读、暂停派发；队列有界并定义拒绝/超时策略；否则内存会被慢客户端拖爆。
- **资源上限写进配置与监控**：`MAX_CONNS`、`ulimit -n`、`somaxconn`、backlog、连接空闲超时、请求超时；监控 fd 数、队列长度、连接状态分布、p99 延迟。
- **信号与优雅退出**：忽略 `SIGPIPE`；`SIGTERM` 时停止 accept、排空在途请求/关闭连接、打印统计再退出；不要依赖 `SIGKILL` 做优雅清理。
- **锁粒度与并发模型**：单线程事件循环优先；需要多线程时用 `EPOLLONESHOT` 或把连接绑定到固定线程，避免同一连接被多线程并发读写；线程池锁只保护队列。
- **不要过早追求 `io_uring`/自研框架**：先用成熟库（libevent/libuv/Boost.Asio/Netty）或经过验证的 `epoll` 模型；把 `strace`/`ss`/`perf`/`gdb` 排错链路练熟，比换新 API 更能提升线上稳定性。

## 实战小任务（项目实战）：迷你 Reactor 高并发服务器

这是全书的收官项目：把前面的 `epoll_et_sm.c` 升级成一个**能压测、能优雅退出、有统计、能处理粘包/流水线**的 `mini_reactor`。用 30～60 分钟完成；如果你已经读懂前面的代码，主要时间会花在理解“输入/输出缓冲与事件切换”上。

### 项目结构

```text
mini_reactor/
├── Makefile
├── mini_reactor.c
└── scripts/
    └── load_test.py
```

### 协议与功能

| 客户端发送 | 服务端响应 | 说明 |
| --- | --- | --- |
| `PING\n` | `PONG\n` | 心跳/连通性检查 |
| `ECHO <text>\n` | `<text>\n` | 回显文本，支持一次发送多行（流水线/粘包） |
| `STATS\n` | `STATS conns=... accepted=... closed=... rejected=... lines=... bytes_in=... bytes_out=...\n` | 当前连接数与累计计数 |
| `QUIT\n` | `BYE\n`，随后关闭连接 | 主动关闭 |
| 其他 | `ERR unknown\n` | 未知命令 |

单行最长 8 KB；服务端采用 `epoll` ET + 非阻塞；支持部分读/部分写、输出背压、`SIGINT`/`SIGTERM` 优雅退出、`SIGUSR1` 打印统计；连接上限 512（可通过 `MAX_CONNS` 调整，压测超过默认 `ulimit -n` 时先调高）。

### 完整服务端代码 `mini_reactor.c`

```c
/* mini_reactor.c — epoll ET + 非阻塞 + 背压 + 优雅退出的行协议服务器
 * 构建：make            运行：./mini_reactor 8080
 * 仅支持 Linux；C11 编译器，POSIX 环境。
 */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/socket.h>
#include <unistd.h>

#define MAX_EVENTS       128
#define MAX_CONNS        512
#define BACKLOG          512
#define IN_CAP           8192
#define OUT_CAP          32768
#define EPOLL_TIMEOUT_MS 500

typedef struct conn {
    int fd;
    char in[IN_CAP];
    size_t in_len;
    char out[OUT_CAP];
    size_t out_off;
    size_t out_len;
    int peer_eof;
    int closing;
    struct conn *prev;
    struct conn *next;
} conn_t;

static int g_epfd = -1;
static int g_listenfd = -1;
static conn_t *g_conns = NULL;
static int g_conn_count = 0;
static long g_accepted = 0, g_closed = 0, g_rejected = 0;
static long g_lines = 0, g_bytes_in = 0, g_bytes_out = 0;
static volatile sig_atomic_t g_stop = 0;
static volatile sig_atomic_t g_stats_req = 0;

static void print_stats(const char *why) {
    fprintf(stderr,
            "[stats:%s] conns=%d accepted=%ld closed=%ld rejected=%ld lines=%ld bytes_in=%ld bytes_out=%ld\n",
            why, g_conn_count, g_accepted, g_closed, g_rejected, g_lines, g_bytes_in, g_bytes_out);
}

static int set_nonblocking(int fd) {
    int fl = fcntl(fd, F_GETFL, 0);
    if (fl < 0) return -1;
    return fcntl(fd, F_SETFL, fl | O_NONBLOCK);
}

static void conn_arm(conn_t *c, uint32_t events);
static void conn_close(conn_t *c);

/* 用 EPOLL_CTL_MOD 重新武装：ET 模式下每次处理完都要明确下一次关心什么 */
static void conn_arm(conn_t *c, uint32_t events) {
    struct epoll_event ev;
    ev.events = events | EPOLLET;
    ev.data.ptr = c;
    if (epoll_ctl(g_epfd, EPOLL_CTL_MOD, c->fd, &ev) < 0) {
        conn_close(c);
    }
}

static void conn_close(conn_t *c) {
    if (!c) return;
    epoll_ctl(g_epfd, EPOLL_CTL_DEL, c->fd, NULL);
    close(c->fd);
    if (c->prev) c->prev->next = c->next;
    else g_conns = c->next;
    if (c->next) c->next->prev = c->prev;
    g_conn_count--;
    g_closed++;
    free(c);
}

/* 确保输出缓冲尾部能放下 need 字节；必要时把未发送部分搬到开头 */
static int out_reserve(conn_t *c, size_t need) {
    if (OUT_CAP - c->out_len >= need) return 1;
    if (c->out_off > 0) {
        size_t left = c->out_len - c->out_off;
        memmove(c->out, c->out + c->out_off, left);
        c->out_len = left;
        c->out_off = 0;
        if (OUT_CAP - c->out_len >= need) return 1;
    }
    return 0;
}

/* 把输入缓冲里的完整行变成响应；空间不足就保留输入，等 EPOLLOUT 后再处理 */
static void conn_process(conn_t *c) {
    if (c->closing) return;          /* QUIT 之后不再处理后续行，只等输出排空后关闭 */
    for (;;) {
        char *nl = memchr(c->in, '\n', c->in_len);
        if (!nl) return;
        size_t line_len = (size_t)(nl - c->in) + 1;
        size_t text_len = line_len - 1;
        if (text_len > 0 && c->in[text_len - 1] == '\r') text_len--;

        if (text_len == 4 && memcmp(c->in, "PING", 4) == 0) {
            if (!out_reserve(c, 5)) return;
            memcpy(c->out + c->out_len, "PONG\n", 5);
            c->out_len += 5;
        } else if (text_len >= 5 && memcmp(c->in, "ECHO ", 5) == 0) {
            size_t payload = text_len - 5;
            if (!out_reserve(c, payload + 1)) return;
            if (payload) memcpy(c->out + c->out_len, c->in + 5, payload);
            c->out_len += payload;
            c->out[c->out_len++] = '\n';
        } else if (text_len == 5 && memcmp(c->in, "STATS", 5) == 0) {
            if (!out_reserve(c, 256)) return;
            int n = snprintf(c->out + c->out_len, OUT_CAP - c->out_len,
                             "STATS conns=%d accepted=%ld closed=%ld rejected=%ld lines=%ld bytes_in=%ld bytes_out=%ld\n",
                             g_conn_count, g_accepted, g_closed, g_rejected, g_lines, g_bytes_in, g_bytes_out);
            if (n > 0) c->out_len += (size_t)n;
        } else if (text_len == 4 && memcmp(c->in, "QUIT", 4) == 0) {
            if (!out_reserve(c, 4)) return;
            memcpy(c->out + c->out_len, "BYE\n", 4);
            c->out_len += 4;
            c->closing = 1;
        } else {
            if (!out_reserve(c, 12)) return;
            memcpy(c->out + c->out_len, "ERR unknown\n", 12);
            c->out_len += 12;
        }

        c->in_len -= line_len;
        memmove(c->in, c->in + line_len, c->in_len);
        g_lines++;
        if (c->closing) return;
    }
}

/* 核心驱动：处理输入 → 发送输出 → 决定关注 EPOLLIN 还是 EPOLLOUT */
static void conn_drive(conn_t *c) {
    for (;;) {
        conn_process(c);

        while (c->out_off < c->out_len) {
            ssize_t n = send(c->fd, c->out + c->out_off, c->out_len - c->out_off, MSG_NOSIGNAL);
            if (n > 0) {
                c->out_off += (size_t)n;
                g_bytes_out += n;
            } else if (n < 0 && errno == EINTR) {
                continue;
            } else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
                conn_arm(c, EPOLLOUT);   /* 发送缓冲满，等可写事件 */
                return;
            } else {
                conn_close(c);           /* 对端关闭/重置等，直接清理 */
                return;
            }
        }
        c->out_off = 0;
        c->out_len = 0;

        if (c->closing || (c->peer_eof && c->in_len == 0)) {
            conn_close(c);
            return;
        }
        if (!memchr(c->in, '\n', c->in_len)) {
            if (c->peer_eof) {           /* 对端已关且残留半行，丢弃并关闭 */
                conn_close(c);
                return;
            }
            conn_arm(c, EPOLLIN);        /* 没有完整行，等更多输入 */
            return;
        }
        /* 还有完整行未处理（输出刚被排空），继续循环 */
    }
}

/* 读到 EAGAIN 为止；输入缓冲满且没有换行，视为协议错误/超长行 */
static void conn_on_readable(conn_t *c) {
    for (;;) {
        if (c->in_len == IN_CAP) {
            conn_process(c);
            if (c->closing) break;
            if (c->in_len == IN_CAP) {
                conn_close(c);
                return;
            }
        }
        ssize_t n = recv(c->fd, c->in + c->in_len, IN_CAP - c->in_len, 0);
        if (n > 0) {
            c->in_len += (size_t)n;
            g_bytes_in += n;
        } else if (n == 0) {
            c->peer_eof = 1;
            break;
        } else if (errno == EINTR) {
            continue;
        } else if (errno == EAGAIN || errno == EWOULDBLOCK) {
            break;
        } else {
            conn_close(c);
            return;
        }
    }
    conn_drive(c);
}

static void conn_on_event(conn_t *c, uint32_t events) {
    if (events & EPOLLERR) {
        conn_close(c);
        return;
    }
    if (events & (EPOLLIN | EPOLLHUP)) {
        conn_on_readable(c);
        return;
    }
    if (events & EPOLLOUT) {
        conn_drive(c);
    }
}

static void conn_add(int fd) {
    conn_t *c = calloc(1, sizeof(*c));
    if (!c) {
        close(fd);
        return;
    }
    c->fd = fd;
    c->prev = NULL;
    c->next = g_conns;
    if (g_conns) g_conns->prev = c;
    g_conns = c;
    g_conn_count++;
    g_accepted++;

    struct epoll_event ev;
    ev.events = EPOLLIN | EPOLLET;
    ev.data.ptr = c;
    if (epoll_ctl(g_epfd, EPOLL_CTL_ADD, fd, &ev) < 0) {
        conn_close(c);
    }
}

static void on_signal(int sig) {
    if (sig == SIGUSR1) g_stats_req = 1;
    else g_stop = 1;
}

static int install_signals(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = on_signal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;             /* 不设 SA_RESTART，让 epoll_wait 能被信号唤醒 */
    if (sigaction(SIGINT, &sa, NULL) < 0) return -1;
    if (sigaction(SIGTERM, &sa, NULL) < 0) return -1;
    if (sigaction(SIGUSR1, &sa, NULL) < 0) return -1;
    signal(SIGPIPE, SIG_IGN);    /* 写已关闭连接不要杀进程；send 再带 MSG_NOSIGNAL */
    return 0;
}

int main(int argc, char **argv) {
    int port = (argc > 1) ? atoi(argv[1]) : 8080;
    if (port <= 0 || port > 65535) {
        fprintf(stderr, "usage: %s [port]\n", argv[0]);
        return 1;
    }
    if (install_signals() < 0) {
        perror("sigaction");
        return 1;
    }

    g_listenfd = socket(AF_INET, SOCK_STREAM, 0);
    if (g_listenfd < 0) {
        perror("socket");
        return 1;
    }
    int one = 1;
    if (setsockopt(g_listenfd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one)) < 0) {
        perror("setsockopt SO_REUSEADDR");
        close(g_listenfd);
        return 1;
    }
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);   /* 演示用；生产请限制监听地址/加鉴权 */
    addr.sin_port = htons((uint16_t)port);
    if (bind(g_listenfd, (struct sockaddr *)&addr, sizeof(addr)) < 0 ||
        listen(g_listenfd, BACKLOG) < 0 || set_nonblocking(g_listenfd) < 0) {
        perror("bind/listen/nonblocking");
        close(g_listenfd);
        return 1;
    }

    g_epfd = epoll_create1(0);
    if (g_epfd < 0) {
        perror("epoll_create1");
        close(g_listenfd);
        return 1;
    }
    struct epoll_event lev;
    lev.events = EPOLLIN | EPOLLET;
    lev.data.ptr = NULL;          /* NULL 表示监听套接字 */
    if (epoll_ctl(g_epfd, EPOLL_CTL_ADD, g_listenfd, &lev) < 0) {
        perror("epoll_ctl ADD listenfd");
        close(g_listenfd);
        close(g_epfd);
        return 1;
    }

    fprintf(stderr, "[mini_reactor] listening on 0.0.0.0:%d (epoll ET + nonblocking)\n", port);
    struct epoll_event events[MAX_EVENTS];

    while (!g_stop) {
        int n = epoll_wait(g_epfd, events, MAX_EVENTS, EPOLL_TIMEOUT_MS);
        if (n < 0) {
            if (errno == EINTR) {
                if (g_stats_req) { g_stats_req = 0; print_stats("USR1"); }
                continue;
            }
            perror("epoll_wait");
            break;
        }
        if (g_stats_req) { g_stats_req = 0; print_stats("USR1"); }

        for (int i = 0; i < n; ++i) {
            if (events[i].data.ptr == NULL) {
                /* 监听 fd 也走 ET：必须 accept 到 EAGAIN */
                for (;;) {
                    int cfd = accept(g_listenfd, NULL, NULL);
                    if (cfd < 0) {
                        if (errno == EINTR) continue;
                        if (errno == EAGAIN || errno == EWOULDBLOCK) break;
                        if (errno == EMFILE || errno == ENFILE) {
                            /* 生产环境应预留一个 fd 来 accept+close，避免 ET 下卡住；这里靠 MAX_CONNS 规避 */
                            fprintf(stderr, "[warn] fd exhausted: %s\n", strerror(errno));
                            break;
                        }
                        perror("accept");
                        break;
                    }
                    if (g_conn_count >= MAX_CONNS) {
                        close(cfd);
                        g_rejected++;
                        continue;
                    }
                    if (set_nonblocking(cfd) < 0) {
                        close(cfd);
                        continue;
                    }
                    conn_add(cfd);
                }
            } else {
                conn_t *c = (conn_t *)events[i].data.ptr;
                conn_on_event(c, events[i].events);
            }
        }
    }

    fprintf(stderr, "[mini_reactor] shutting down...\n");
    close(g_listenfd);
    while (g_conns) conn_close(g_conns);
    print_stats("exit");
    close(g_epfd);
    return 0;
}
```

### 构建与压测脚本

`Makefile`：

```makefile
CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic
all: mini_reactor
mini_reactor: mini_reactor.c
	$(CC) $(CFLAGS) $< -o $@
clean:
	rm -f mini_reactor
.PHONY: all clean
```

`scripts/load_test.py`（Python 3.7+，仅用标准库）：

```python
#!/usr/bin/env python3
"""scripts/load_test.py — 用 asyncio 压测 mini_reactor 的 ECHO 协议。
用法: python3 scripts/load_test.py [host] [port] [conns] [rounds]
"""
import asyncio
import sys
import time


async def one_client(host, port, rounds, cid):
    reader, writer = await asyncio.open_connection(host, port)
    ok = 0
    for i in range(rounds):
        msg = f"hello-{cid}-{i}"
        writer.write(f"ECHO {msg}\n".encode())
        await writer.drain()
        line = await reader.readline()
        if line == (msg + "\n").encode():
            ok += 1
    writer.close()
    await writer.wait_closed()
    return ok


async def main():
    host = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8080
    conns = int(sys.argv[3]) if len(sys.argv) > 3 else 200
    rounds = int(sys.argv[4]) if len(sys.argv) > 4 else 50
    t0 = time.perf_counter()
    try:
        results = await asyncio.wait_for(
            asyncio.gather(*(one_client(host, port, rounds, i) for i in range(conns))),
            timeout=60,
        )
    except asyncio.TimeoutError:
        print("timeout: server may be stuck or overloaded")
        raise SystemExit(2)
    elapsed = time.perf_counter() - t0
    total = sum(results)
    expected = conns * rounds
    print(f"conns={conns} rounds={rounds} lines={total}/{expected} "
          f"elapsed={elapsed:.2f}s qps={total / elapsed:.0f}")
    if total != expected:
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
```

### 运行方式

把三个文件按上面的结构保存好，然后：

```bash
cd mini_reactor
make                       # 若用 gcc：gcc -std=c11 -O2 -Wall -Wextra -Wpedantic mini_reactor.c -o mini_reactor
ulimit -n 4096             # 压测 200 连接一般不需要；想更高连接数先调大
./mini_reactor 8080
```

另一个终端做功能测试（一次写入 4 行，验证流水线/粘包处理）：

```bash
python3 - <<'PY'
import socket
s = socket.create_connection(("127.0.0.1", 8080))
s.sendall(b"PING\nECHO hello\nSTATS\nQUIT\n")
data = b""
while True:
    chunk = s.recv(4096)
    if not chunk:
        break
    data += chunk
print(data.decode(), end="")
PY
```

预期输出（这里的计数是确定的：四条请求共 27 字节；`STATS` 在执行时已回显 `PONG` 5 字节和 `hello` 6 字节，所以它报告 `bytes_out=11`；`STATS` 这一行自身 78 字节，加上最后的 `BYE` 4 字节后，退出时 `bytes_out=93`、`lines=4`）：

```text
PONG
hello
STATS conns=1 accepted=1 closed=0 rejected=0 lines=2 bytes_in=27 bytes_out=11
BYE
```

压测：

```bash
python3 scripts/load_test.py 127.0.0.1 8080 200 50
```

预期输出（耗时和 qps 随机器变化，但 `lines=10000/10000` 必须成立）：

```text
conns=200 rounds=50 lines=10000/10000 elapsed=0.35s qps=28571
```

运行期间在第三个终端观察：

```bash
ss -Htan state established '( sport = :8080 )' | wc -l   # 压测中应接近 200 条连接（-H 去掉表头）
ls /proc/$(pgrep -n mini_reactor)/fd | wc -l              # 应约等于连接数 + 基础 fd，压测后回落
kill -USR1 $(pgrep -n mini_reactor)                       # 服务端 stderr 打印一次统计
```

按 `Ctrl+C` 结束服务，预期服务端输出：

```text
[mini_reactor] shutting down...
[stats:exit] conns=0 accepted=200 closed=200 rejected=0 lines=10000 bytes_in=... bytes_out=...
```

也可以用 `strace` 抓一轮短压测，确认系统调用路径：

```bash
strace -f -e trace=socket,bind,listen,accept,accept4,recvfrom,sendto,epoll_wait,epoll_ctl -o net.log ./mini_reactor 8080
# 另开终端只跑少量请求，例如 2 个连接 x 2 轮，然后 Ctrl+C
grep -E 'accept4?|recvfrom|sendto|epoll_wait' net.log | head -20
```

### 验收标准

- `make` 无错误；若开了 `-Wall -Wextra -Wpedantic`，没有明显告警（不同编译器/libc 可能有个别告警，需逐条判断）。
- 功能测试一次发送 `PING`、`ECHO hello`、`STATS`、`QUIT` 四行，依次收到 `PONG`、`hello`、`STATS ...`、`BYE`，且连接最终关闭；这证明**粘包/流水线**被正确处理。
- `load_test.py` 输出 `lines=10000/10000` 且退出码为 0；qps 随机器变化，但 200 个并发连接不应超时或丢包。
- 压测期间 `ss` 显示约 200 条 ESTABLISHED 连接；压测后连接数回落到 0，`/proc/<pid>/fd` 数量回落，说明没有连接/fd 泄漏。
- `kill -USR1 <pid>` 能在服务端 stderr 打印统计；`Ctrl+C` 能干净退出，打印 `[stats:exit]`，且 `pgrep` 不再找到服务进程。
- `strace` 中能看到 `accept`/`accept4`、`recvfrom`、`sendto`、`epoll_wait`；空闲时 CPU 接近 0（`top -H -p <pid>` 不空转），说明没有 `EPOLLOUT` 常驻或忙轮询。
- 可选：在 `ECHO` 的响应里发送超长行（>8 KB 无换行），服务端会关闭连接而不是内存无限增长；连接数超过 512 时看到 `rejected` 增长。

### 可选扩展（把本章知识串起来）

- **接入线程池**：增加 `SUM <n>` 命令（计算 1 到 n 的平方和，故意耗时 10 ms）；把任务提交给第 8 章线程池，连接上 `EPOLLONESHOT`，worker 完成后通过 pipe/eventfd 唤醒事件循环并用 `EPOLL_CTL_MOD` 重新武装 `EPOLLOUT`。这是真正的 Reactor + Worker；注意连接生命周期和关闭时的任务取消。
- **多进程 `SO_REUSEPORT`**：多个进程各自 `bind` 同一端口（Linux 3.9+），内核按连接分发；需要处理 `fork` 后的 listen fd 与信号转发，适合多核吞吐。
- **HTTP/1.1 静态文件服务器**：在行协议之上解析请求行/头，支持 `GET`、`Content-Length`、`Connection: keep-alive`；用 `sendfile` 或 `mmap` 做文件发送；对比短连接/长连接和 `TCP_NODELAY` 的延迟。
- **连接超时**：用时间轮/最小堆或 `epoll_wait` 超时扫描空闲连接，关闭慢客户端，防止 fd 被占满。
- **压测进阶**：用 `wrk`/`hey` 做 HTTP 压测，对比 `top -H`、`perf stat`、`ss` 指标；把 `MAX_CONNS`、`BACKLOG`、`ulimit -n`、`somaxconn` 当成可调参数做实验。

## 本章小结

- **一切皆文件，但 fd 只是索引**：描述符表（私有）→ 打开文件表（共享偏移/引用计数）→ v-node（文件元数据）；`dup2`/`fork` 共享 OpenFile，两次 `open` 偏移独立；`close` 只减引用计数。
- **短读短写是常态**：读写要循环、`EINTR` 要重试、EOF 要区分；阻塞 fd 用 RIO，非阻塞 fd 用“用户态缓冲 + `EAGAIN` + `EPOLLOUT`”，不要把阻塞式封装硬套到事件循环。
- **`select`/`poll` 与 `epoll`**：前者每次拷贝/扫描 `O(n)`，后者内核常驻红黑树 + 就绪链表、`epoll_wait` 只返回就绪的 `k` 个；LT 宽容、ET 高效但必须非阻塞并排空到 `EAGAIN`；多线程共享 epfd 时加 `EPOLLONESHOT`。
- **线程同步**：锁保护临界区，条件变量永远 `while` 守卫，线程池锁只保护队列；死锁四条件中，统一加锁顺序最实用；`transfer(A,A)` 要防自死锁。
- **服务端工程化**：`SIGPIPE` 忽略 + `MSG_NOSIGNAL`；有界缓冲/队列做背压；优雅退出；`ulimit -n`、`somaxconn`、`MAX_CONNS`、超时与统计要纳入监控；`strace`/`ss`/`gdb`/`perf` 是排错主线。
- **从“能跑”到“能上线”**：`epoll_et_sm.c` 演示了事件循环骨架，`mini_reactor` 补上了逐行协议、部分写、背压、信号、统计和压测；下一层是线程池/`io_uring`/成熟框架，但底层语义始终是这些。

### 全系列回顾

恭喜你走完了《计算机系统原理》的全部八章！回顾这条从零到一的完整知识链：

1. **比特与编码（第 1 章）**：大小端、补码代数边界、IEEE 754 浮点与无分支位运算。
2. **机器级表示（第 2 章）**：x86-64 寄存器 ABI、寻址与 `cmov`、递归栈帧、结构体对齐与栈溢出防线。
3. **链接与装载（第 3 章）**：ELF 双视角、强弱符号、`PC32`/`32` 重定位字节手算、静态库顺序与 GOT/PLT 延迟绑定。
4. **CPU 执行性能（第 4 章）**：超标量关键路径、优化障碍、多路累积打破 RAW 依赖链与分支预测惩罚。
5. **存储层次性能（第 5 章）**：Cache 组相联、矩阵分块工作集推导、伪共享与 Roofline 算术强度模型。
6. **异常与进程（第 6 章）**：四类异常、`fork`/`execve`/`waitpid`、信号位图、异步安全与 `sigprocmask` 消竞态。
7. **内存与分配器（第 7 章）**：四级页表翻译、TLB/COW/mmap、边界标记与亲手实现的迷你 `malloc`。
8. **I/O 与高并发（第 8 章）**：三层文件表、RIO 短计数、`epoll` 红黑树与 LT/ET、线程池死锁破除及非阻塞状态机。

当你下次再敲下一行 `printf`、起一个 Web 服务、或排查一条诡异的线上卡顿时，脑海里浮现的将不再是飘在半空的黑盒语法，而是一整座从物理电平一路通向高并发集群的透明玻璃大厦！更重要的是，你已经拥有一套可复用的方法：**先看数据布局与访问模式，再看边界与错误路径，最后用工具（`perf`/`strace`/`gdb`/`ss`/ASan）验证假设**。

## 动手练习与思考题

**练习 1**：假设磁盘文件 `foo.txt` 初始内容为 `"abcdef"`（6 字节）。请分别写出下列两段代码最终打印的字符是什么，并用内核三层文件表解释原因：
- 代码 A：先 `fd1 = open("foo.txt", O_RDONLY);` 再 `fork();` 子进程读 1 字节并打印，父进程等子进程结束后读 1 字节并打印。
- 代码 B：先 `fork();` 然后父子进程各自独立调用 `open("foo.txt", O_RDONLY);` 并读 1 字节打印。

<details>
<summary>参考答案与解题思路</summary>

- **代码 A**：子进程打印 **`a`**，父进程打印 **`b`**。因为 `fork()` 发生在 `open()` 之后，父子两张描述符表的 `fd1` 指向**同一个全局 OpenFile 表项**（共享偏移量 `pos`）。子进程读走 `'a'` 后 `pos` 变为 `1`，父进程再读自然取到 `'b'`。
- **代码 B**：子进程打印 **`a`**，父进程也打印 **`a`**。因为各自独立调用 `open()` 会创建**两个独立的 OpenFile 表项**，各自维护一份初始值为 `0` 的 `pos`，互不干扰。

补充：如果代码 A 里没有 `wait` 就并发读，父子谁先读不确定，输出顺序可能是 `a,b` 或 `b,a`，但两个字节一定不同；`O_APPEND` 只影响写偏移，不影响这里的读逻辑。如果 `fd1` 是 `dup`/`dup2` 出来的两个 fd，也同样共享 OpenFile 和偏移。

</details>

**练习 2**：为什么在 `epoll` 边缘触发（ET）模式下，`listenfd` 不能只调用一次 `accept()`，而必须写成 `while ((cfd = accept(...)) >= 0)`？请描述会出现什么生产事故。

<details>
<summary>参考答案与解题思路</summary>

假如某个瞬间同时到达了 5 个客户端完成 TCP 三次握手并进入全连接队列（Accept Queue），内核将 `listenfd` 标记为可读并在 ET 模式下**只发送 1 次通知**。如果代码只调用 1 次 `accept()`，剩下 4 个已完成握手的连接就会继续憋在队列里！若此后一段时间内再也没有第 6 个新连接到来，那 4 个客户端将**彻底卡死、超时失败**（饥饿）。只有设 `listenfd` 为 `O_NONBLOCK` 并死循环 `accept()` 直到 `EAGAIN`，才能保证队列被完全排空。

还要处理 `EINTR`（重试）、`EMFILE`/`ENFILE`（fd 耗尽，通常要预留 fd 或告警降级）；生产上同时检查 `somaxconn` 与 `listen` backlog，避免全连接队列溢出丢 SYN。ET 的纪律是：**每次通知都要把内核队列/缓冲区排空到 `EAGAIN`**。

</details>

**练习 3**：某银行转账程序定义了函数 `transfer(Account *from, Account *to, int amt)`，里面这样加锁：`lock(&from->mu); lock(&to->mu); ...`。
1. 请构造一个场景说明它会发生死锁（同时点明满足了哪 4 个必要条件）。
2. 请用最少的代码改动彻底根除该死锁，并考虑 `from == to` 自转账怎么办？

<details>
<summary>参考答案与解题思路</summary>

1. 死锁场景：线程 1 调 `transfer(&A, &B, 100)` 锁住 `A.mu` 准备去锁 `B.mu`；同时线程 2 调 `transfer(&B, &A, 50)` 锁住 `B.mu` 准备去锁 `A.mu`。满足互斥、占有且等待（各持一锁等另一锁）、不可抢占及循环等待（线程 1 等 B、线程 2 等 A）。
2. 根治方案：**按账户唯一 id（或锁地址的全序）统一加锁**，并前置特判自转账。不要直接比较两个不同对象的指针（C 标准未定义），可用 `uintptr_t` 或业务 id：

```c
void transfer(Account *from, Account *to, int amt) {
    if (from == to) return;              /* 防止同一把非递归互斥锁自死锁！ */
    Account *first = from, *second = to;
    if (first->id > second->id) {        /* 全序：小 id 先加锁 */
        first = to;
        second = from;
    }
    pthread_mutex_lock(&first->mu);
    pthread_mutex_lock(&second->mu);
    /* 执行余额检查与转账操作 */
    pthread_mutex_unlock(&second->mu);
    pthread_mutex_unlock(&first->mu);
}
```

补充：如果还有第三个账户或更多锁，同样按 id 排序；若无法统一顺序，可考虑 `pthread_mutex_trylock` 回退、超时锁或单锁保护整个转账，但会牺牲并发度。所有代码路径必须遵守同一顺序，否则仍可能死锁。

</details>

**练习 4**：在本章 `threadpool.c` 中，为什么 `worker_loop` 要在调用 `t.fn(t.arg)` **之前**先执行 `pthread_mutex_unlock(&pool->lock)`？如果手滑把 `t.fn(t.arg)` 放进了锁里面，会产生哪两个严重后果？

<details>
<summary>参考答案与解题思路</summary>

1. **并行度退化为 1（假线程池）**：`pool->lock` 沦为全局大锁，任意时刻只有 1 个工作线程能干活，另外 3 个线程和所有调用 `tp_submit` 的生产者全被挡在锁外傻等，多核性能退化成单核甚至更慢。
2. **重入死锁风险**：如果某个任务函数 `t.fn` 内部尝试调用 `tp_submit(pool, sub_task, ...)` 向同一个线程池提交子任务，它会去抢自己已经持有的 `pool->lock`，**立刻触发自死锁**！把锁的粒度严格收缩到“仅保护共享队列指针与计数器”是并发编程的黄金法则。

补充：锁内执行慢任务还会让 `tp_destroy`/生产者长时间等待，放大尾延迟；正确做法是锁内取任务、锁外执行，任务完成后如需更新共享结果，再用另一把细粒度锁或原子操作保护。`_Atomic` 加法比全局锁更适合计数器类更新。

</details>
