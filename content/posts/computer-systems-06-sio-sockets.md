---
category: 计算机核心课程
date: 2026-10-04
draft: false
series: computer-systems
series_order: 6
series_title: 计算机系统原理
tags: [计算机系统, CSAPP]
title: 计算机系统原理 06 · 系统级 I/O 与网络编程
---

## 本篇你要学会

- 用"一切皆文件"的视角理解文件描述符（File Descriptor）与 Unix I/O，写出能正确处理短计数（Short Count）的鲁棒读取。
- 用 Socket API 从零搭起一个 TCP 回显服务器与客户端，并理解其中每一步的内核行为。
- 对比三种并发服务器方案：fork 多进程、多线程、select/poll/epoll 事件驱动，最终把整个系列的知识串成一张图。

## 一切皆文件：文件描述符

上一章弄清了内存从哪里来，本章解决数据从哪里进出。Unix 的答案是文件描述符：一个非负整数，索引到进程的打开文件表。内核为每个进程预置三个描述符：0 标准输入、1 标准输出、2 标准错误；之后每次 open 或 socket 都返回当前可用的最小编号。设备、管道、终端、网络连接，在 read/write 眼里几乎一视同仁——这就是"一切皆文件"。但有两个特点必须内化。第一，read 与 write 是裸的：不带缓冲、不做格式化（缓冲与格式化是 stdio 在用户态额外做的，所以混用 printf 与 write 可能输出乱序，必要时先 fflush）。第二，短计数是常态而非异常：read 可能只读到请求的一部分就返回——普通文件通常一次读完，但网络套接字、管道、终端经常分段到达。因此健壮代码必须循环凑数，这就是鲁棒 I/O（Robust I/O）：

```c
/* rio_readn：凑满 n 字节才返回，正确处理 EINTR 与 EOF */
#include <unistd.h>
#include <errno.h>

ssize_t rio_readn(int fd, void *buf, size_t n) {
    size_t left = n;
    char *p = buf;
    while (left > 0) {
        ssize_t r = read(fd, p, left);
        if (r > 0) { left -= (size_t)r; p += r; }
        else if (r == 0) break;              /* EOF：读到多少算多少 */
        else if (errno == EINTR) continue;   /* 被信号打断：重试 */
        else return -1;                      /* 真错误 */
    }
    return (ssize_t)(n - left);
}
```

## 用 Socket API 搭一个 TCP 回显服务器

TCP 服务器的固定五步：socket 创建套接字、bind 绑定地址端口、listen 开启监听、accept 取出一条已建立的连接、对返回的新描述符 read/write。客户端则是 socket 加 connect，双方由内核中的 TCP 协议栈连通。以下代码使用 POSIX 接口，Linux 与 macOS 可直接编译，Windows 建议 WSL：

```c
/* echo_server.c：TCP 回显服务器（省略错误检查以聚焦主流程） */
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <arpa/inet.h>
#include <sys/socket.h>

int main(void) {
    int lfd = socket(AF_INET, SOCK_STREAM, 0);            /* 1. 建套接字 */
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);             /* 网络字节序，第 1 章的伏笔 */
    addr.sin_port = htons(8888);

    int one = 1;
    setsockopt(lfd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one); /* 免 TIME_WAIT 干扰 */

    bind(lfd, (struct sockaddr *)&addr, sizeof addr);     /* 2. 绑定端口 */
    listen(lfd, 16);                                      /* 3. 开始监听 */
    printf("回显服务器监听 8888 ...\n");

    for (;;) {
        int cfd = accept(lfd, NULL, NULL);                /* 4. 接一条连接 */
        char buf[1024];
        ssize_t n;
        while ((n = read(cfd, buf, sizeof buf)) > 0)      /* 5. 读多少回多少 */
            if (write(cfd, buf, (size_t)n) != n) break;
        close(cfd);                                       /* 对端关闭后 read 返回 0 */
    }
}
```

```c
/* echo_client.c：连接、发送、收回显、打印 */
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <arpa/inet.h>
#include <sys/socket.h>

int main(void) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(8888);
    inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);
    connect(fd, (struct sockaddr *)&addr, sizeof addr);

    char msg[] = "hello, socket";
    write(fd, msg, strlen(msg));                 /* 工程代码应循环写满 */
    char buf[64] = {0};
    ssize_t n = read(fd, buf, sizeof buf - 1);
    printf("收到 %zd 字节: %s\n", n, buf);
    close(fd);
    return 0;
}
```

```bash
gcc echo_server.c -o server && gcc echo_client.c -o client
./server &          # 后台起服务器
./client            # 另开终端运行，应打印：收到 13 字节: hello, socket
```

三个细节呼应前文：htonl/htons 是第 1 章字节序知识的直接应用，网络字节序规定为大端；read 返回 0 表示对端关闭，是循环退出的正确信号；示例为聚焦主流程省略了错误检查，工程代码必须检查每一个返回值。

## 三种并发服务器方案

上面的服务器一次只服务一个连接——accept 之后便埋头回显，其他客户端只能排队。并发化有三条经典路线：

| 方案 | 思路 | 优点 | 缺点 |
|------|------|------|------|
| fork 多进程 | 每连接 fork 一个子进程 | 隔离最强，子进程崩溃互不牵连 | 创建与切换开销大，内存占用高 |
| 多线程 | 每连接 pthread_create 一个线程 | 比进程轻，共享地址空间便于通信 | 需要锁与条件变量，一处崩溃全进程遭殃 |
| I/O 多路复用 | select/poll/epoll 单线程事件循环 | 单机支撑数万长连接（C10K） | 回调式状态机，代码结构复杂 |

select 用位图收集所有描述符，上限通常 1024，且每次调用都要全量扫描，开销随连接数线性增长；poll 改用数组去掉了上限，但仍是线性扫描；epoll（Linux 特有，FreeBSD 用 kqueue，Windows 用 IOCP）让内核维护就绪列表，调用方只拿活跃连接，开销取决于活跃数而非总数，是高并发服务器的标配。线程方案里，若多个线程频繁更新各自的计数器，记得第 3 章的伪共享要用行填充化解；fork 方案里，父进程若不 waitpid 回收子进程，会产生僵尸进程（Zombie）——第 4 章的 SIGCHLD 处理函数正是为此而生。

## 收尾：把整个系列串成一张图

六章走完，回头看，全部知识其实是一条从字符到网络的流水线：

```text
 你写下的源码
    │ 预处理 → 编译 → 汇编 → 链接（第 1、2 章）
    v
 ELF 可执行文件 ──加载──> 进程虚拟地址空间（第 2 章：代码/数据/堆/栈）
    │                          │
    │                    页表 + MMU 翻译（第 5 章），缓存层次供数（第 3 章）
    v                          v
 CPU 逐条取指执行 <──异常控制流──> 内核（第 4 章：中断/系统调用/信号）
                                   │
                          文件描述符与 Socket（第 6 章）
                                   │
                                   v
                              网卡与整个世界
```

一条 write 调用，串起了调用约定（第 1 章）、系统调用陷阱（第 4 章）、内核与文件描述符（第 6 章）、数据流经的缓存与内存（第 3 章）、以及支撑这一切的虚拟内存（第 5 章）。系统编程的乐趣正在于此：每一层都不是黑箱，而你如今有了一把能拆开所有层级的螺丝刀。

## 常见的坑

- **假设一次 read 能收到一条完整消息**。TCP 是字节流，没有消息边界：一条消息可能分五次到达，两条消息也可能粘在一次 read 里；需要定长、分隔符或长度前缀协议。
- **write 返回正数就当写完了**。套接字的写同样有短计数，必须像 rio_readn 一样循环凑满。
- **服务器重启报 Address already in use**。旧连接处于 TIME_WAIT，端口未释放；监听套接字设置 SO_REUSEADDR 即可。
- **fork 出的子进程无人回收**。退出后变僵尸，占用进程表项；在 SIGCHLD 处理函数里循环 waitpid。
- **epoll 循环里用阻塞描述符**。一次 read 卡住，整个事件循环停摆；描述符应设为非阻塞，数据没到就下次再来。
- **printf 调试网络程序时"输出不见了"**。stdout 连终端是行缓冲、重定向到文件是全缓冲；怀疑输出丢失时先 fflush，或直接用 write。

## 小结

- 文件描述符是进程访问一切 I/O 的统一入口，短计数决定了鲁棒 I/O 封装的必要性。
- TCP 服务器骨架只有五步：socket、bind、listen、accept、read/write；字节序转换贯穿始终。
- 并发方案按场景选择：进程重而隔离、线程轻而共享、事件驱动扩展性最强；三者都靠第 4 章的信号与进程知识兜底。
- 系列闭环：编译链接造出进程，虚拟内存与缓存供养它，异常控制流让它与内核对话，I/O 与网络让它通向世界。

## 动手练习

- 把回显协议升级为长度前缀协议：消息前 4 字节（网络字节序）表示正文长度，客户端与服务器都按长度凑读（提示：复用 rio_readn，先读 4 字节头再读正文）。
- 用 fork 把回显服务器改成并发版，并在父进程注册 SIGCHLD 处理函数回收子进程（提示：处理函数里 `while (waitpid(-1, NULL, WNOHANG) > 0);`）。
- 查阅 epoll_wait 的手册页，把服务器改成单线程事件循环版本，再用 `ab -c 100 -n 10000` 压测对比三种方案的吞吐（提示：描述符记得设 O_NONBLOCK）。
