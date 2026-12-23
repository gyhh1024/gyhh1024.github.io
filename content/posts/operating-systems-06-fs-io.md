---
category: 计算机核心课程
date: 2026-09-27
draft: false
series: operating-systems
series_order: 6
series_title: 操作系统
tags: [操作系统, 内核]
title: 操作系统 06 · 文件系统与 I/O
---

## 本篇你要学会

- 说清 VFS、inode、dentry 各自抽象了什么，理解"文件名不是文件"。
- 动手做软链接与硬链接实验，解释两者的本质区别。
- 理解 ext4 日志如何防止断电毁掉文件系统，记住常见 RAID 级别的取舍。
- 画出五种 I/O 模型的差别，会用 epoll 并分清水平触发与边缘触发。
- 知道零拷贝 sendfile 省掉了什么，说出高并发 echo 服务的设计要点。

上一章结束时我们有了能正确协作的进程，最后一章看它们的数据怎么落盘、怎么高效进出。

## VFS 抽象与 inode、dentry

Linux 支持 ext4、xfs、NFS、procfs 等几十种文件系统，但应用程序永远只调 open、read、write。秘诀是内核里的虚拟文件系统（Virtual File System, VFS）：它定义一套统一的内存对象和接口，任何文件系统实现这套接口，就能挂载（mount）进同一棵目录树。procfs 里 cat /proc/cpuinfo 能读到 CPU 信息——文件背后根本没有磁盘，这正是"一切皆文件"抽象威力的体现。

VFS 的两个核心对象：

- inode（索引节点）：文件的本体"身份证"，存权限、大小、时间戳和数据块位置——唯独不存文件名。每个 inode 有全文件系统唯一的编号。
- dentry（目录项）：把名字映射到 inode 的胶水。目录本身也是文件，内容就是一张"名字 → inode"表；按路径查找文件，就是一串 dentry 解析，内核用 dentry cache 加速它。

```bash
echo hello > a.txt
stat a.txt                  # inode 编号、权限、时间戳一览
ls -li a.txt                # -i 只看 inode 编号
df -i                       # 各文件系统的 inode 总量与用量
```

注意 df -i 的输出：inode 是创建文件系统时预分配的，inode 用完，磁盘还有空间也建不了新文件。

## 软链接 vs 硬链接实验

```bash
echo hello > a.txt
ln a.txt a_hard             # 硬链接：同一个 inode 挂两个名字
ln -s a.txt a_soft          # 软链接：一个存着路径的新文件
ls -li a.txt a_hard a_soft  # a.txt 与 a_hard 的 inode 编号相同
rm a.txt
cat a_hard                  # 正常输出 hello：inode 还有名字活着
cat a_soft                  # 报错：指向的路径不存在了
```

结论一句话：硬链接是同一个 inode 的多个名字，软链接是一个存着路径的独立文件。展开对比：

| 维度 | 硬链接 | 软链接（符号链接）|
|---|---|---|
| 本质 | 同一 inode 多个名字 | 独立 inode，内容是路径 |
| 跨文件系统 | 不可以 | 可以 |
| 指向目录 | 通常不允许（防成环）| 允许 |
| 原文件删除后 | 数据仍在，直到链接数归零 | 变成悬空链接 |

数据真正释放的时机是 inode 的链接计数降到 0——"删除文件"删的只是名字。

## 日志文件系统：断电也不怕

写一个文件要改多处：inode 元数据、数据块、目录项。写到一半断电，磁盘就处于"半新半旧"的不一致状态，老文件系统只能靠开机全盘 fsck 碰运气。ext4 的答案是日志（Journal）：先把"打算做什么"完整写进日志区并落盘，再执行真正的修改，成功后日志即可清除；断电重启后重放（replay）日志，要么补完要么回滚，文件系统总能回到一致状态。ext4 默认 data=ordered 模式：元数据走日志，数据先于元数据落盘；另有全记日志的 journal 和更快但窗口更大的 writeback，可用 mount 参数切换。

这带出一个应用层的铁律：write 返回成功只代表数据进了内核的页缓存（Page Cache），断电照样丢；要持久化必须调用 fsync 强制刷盘。数据库每次提交事务都要 fsync，慢就慢在这，但这是正确性的代价。

### RAID 概览

多块磁盘组队提升可靠性和带宽，即 RAID（Redundant Array of Independent Disks，独立磁盘冗余阵列）：

| 级别 | 思路 | 容错 | 可用容量 |
|---|---|---|---|
| RAID 0 | 条带化并行读写 | 无 | 全部 |
| RAID 1 | 两两镜像 | 坏 1 块 | 一半 |
| RAID 5 | 分布式奇偶校验 | 坏 1 块 | n-1 |
| RAID 6 | 双重校验 | 坏 2 块 | n-2 |
| RAID 10 | 先镜像再条带 | 每组可坏 1 块 | 一半 |

记住一句反直觉的话：RAID 不是备份。它只扛磁盘硬件损坏，rm 和文件系统损坏会被忠实同步到每一块盘。

## 五种 I/O 模型与 epoll

### 五种 I/O 模型对比

经典分类（出自《UNIX 网络编程》）里，一次读操作分两阶段：等数据就绪、把数据从内核拷到用户空间。五种模型的差别就在这两个阶段：

| 模型 | 等待就绪 | 数据拷贝 | 一句话点评 |
|---|---|---|---|
| 阻塞 I/O | 阻塞 | 阻塞 | 最简单，一线程一连接 |
| 非阻塞 I/O | 轮询，立即返回 | 阻塞 | 忙轮询白烧 CPU |
| I/O 多路复用 | epoll 阻塞 | 阻塞 | 一个线程看管大量连接 |
| 信号驱动 I/O | SIGIO 通知 | 阻塞 | 通知时序难控，少用 |
| 异步 I/O | 不阻塞 | 不阻塞 | 内核全程代办，io_uring（Linux 5.1+）|

前四种在第二阶段都要自己拷数据（同步 I/O），只有异步 I/O 两阶段全不阻塞。

### epoll 水平触发与边缘触发

多路复用的事实标准是 epoll，三步走：epoll_create 建实例、epoll_ctl 注册要监视的文件描述符（fd）、epoll_wait 收事件。它比老式 select 强在事件用红黑树 + 就绪链表管理，不随连接数线性变慢。触发模式有两种：

- 水平触发（Level-Triggered, LT，默认）：只要缓冲区还有数据没读，每次 epoll_wait 都会继续报告。编程简单，一次读不完下次再说。
- 边缘触发（Edge-Triggered, ET，注册 EPOLLET）：只在状态从无到有的瞬间报告一次。必须配非阻塞 fd，并把数据循环读到 EAGAIN 为止，否则剩下的数据永远等不到通知。

写一个完整的边缘触发 echo 服务（发什么回什么），验证上面所有规则：

```c
// echo_et.c：边缘触发的最小 echo 服务，完整可运行
// 编译：gcc echo_et.c -o echo_et   运行：./echo_et 8080
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/epoll.h>
#include <sys/socket.h>
#include <netinet/in.h>

static void set_nonblock(int fd) {
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);  // ET 必须非阻塞
}
int main(int argc, char **argv) {
    int port = argc > 1 ? atoi(argv[1]) : 8080;
    int lfd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(port);
    if (bind(lfd, (struct sockaddr *)&addr, sizeof addr) < 0) { perror("bind"); return 1; }
    listen(lfd, 128);
    set_nonblock(lfd);

    int ep = epoll_create1(0);
    struct epoll_event ev = { .events = EPOLLIN | EPOLLET, .data.fd = lfd };
    epoll_ctl(ep, EPOLL_CTL_ADD, lfd, &ev);
    struct epoll_event evs[64];

    for (;;) {
        int n = epoll_wait(ep, evs, 64, -1);
        for (int i = 0; i < n; i++) {
            int fd = evs[i].data.fd;
            if (fd == lfd) {                          // 新连接：ET 下也要 accept 到 EAGAIN
                int c;
                while ((c = accept(lfd, NULL, NULL)) > 0) {
                    set_nonblock(c);
                    struct epoll_event cev = { .events = EPOLLIN | EPOLLET, .data.fd = c };
                    epoll_ctl(ep, EPOLL_CTL_ADD, c, &cev);
                }
            } else {                                  // 客户端：循环读到 EAGAIN
                char buf[4096];
                for (;;) {
                    ssize_t r = read(fd, buf, sizeof buf);
                    if (r > 0) {
                        ssize_t w = 0;                // 写返回值也要检查
                        while (w < r) w += write(fd, buf + w, r - w);
                    } else if (r == 0 || errno != EAGAIN) {
                        close(fd);                    // 对端关闭或出错：释放连接
                        break;
                    } else {
                        break;                        // EAGAIN：这轮数据读空了
                    }
                }
            }
        }
    }
}
```

### 零拷贝 sendfile

把磁盘文件发到网络的经典写法是 read 加 write：磁盘 → 内核页缓存 → 用户缓冲区 → 套接字缓冲区 → 网卡，四次拷贝、两次系统调用、两次上下文切换，而用户空间对数据根本没加工。sendfile 系统调用让内核直接把数据从页缓存送进套接字缓冲区，网卡支持收集（scatter-gather）DMA 时连内核内部拷贝都省掉，用户态零拷贝、上下文切换只剩一对：

```bash
dd if=/dev/zero of=big.bin bs=1M count=100   # 造一个 100MB 文件
strace -c cat big.bin > /dev/null            # cat 走的是 read + write
# 对比：开启 sendfile 的服务器（如 nginx 的 sendfile on;）发文件时
# strace 里出现的是 sendfile 而不是成对的 read/write
```

mmap 是另一条省拷贝的路：把文件映射进地址空间，用户代码直接读写页缓存，适合需要就地处理的场景。

## 高并发 echo 服务的设计要点

把这一章和上一章串起来，一个能扛上万连接的 echo 服务要点如下：

1. 非阻塞 fd 加 epoll 事件循环，单线程管数万连接，这早已是常识（C10K）；冲百万连接（C10M）靠多核分片而不是单线程拼命。
2. 写不完要记状态：套接字发送缓冲区满时，把剩余数据放应用层缓冲，注册 EPOLLOUT 等可写事件再续写。
3. 每连接内存要小而固定：预分配缓冲池，避免高并发下的分配抖动和碎片。
4. 多进程或多线程 worker 配 SO_REUSEPORT，让内核把新连接分流到多个监听者，天然负载均衡。
5. 慢连接要踢：给读写挂超时，别让几个不活跃连接拖垮整个事件循环。
6. 盯指标：每秒连接数、吞吐、延迟分位数；追求极致时把系统调用换 io_uring。

## 常见的坑

- 删了正在被写的日志文件，磁盘空间却不释放：进程还握着 fd，inode 链接数没归零；要么让进程关闭重开，要么 truncate 清空，lsof 能查到这些"幽灵文件"。
- 软链接用相对路径，移动后就断了：软链接存的是原样路径，按它自己所在目录解析；挪动链接文件或者删除原文件都会变成悬空链接。
- ET 模式读了一次就去等下一个事件：剩余数据不会再有通知，连接表现为"假死"；必须循环读到 EAGAIN，这是边缘触发第一大坑。
- 非阻塞 write 没检查返回值：缓冲区满时只写入了一半，以为发完了实际丢数据；按返回值续写，写不进就挂 EPOLLOUT。
- 以为 RAID 5 等于备份：阵列只能扛物理盘损坏，误删除和文件系统损坏照样原样复制到每块盘；备份需要独立的、有历史版本的副本。
- 写完就断电丢数据反怪文件系统：write 只保证到页缓存，没 fsync 就没有持久化承诺，这是应用与内核的契约，不是 bug。

## 小结

- VFS 用统一对象抹平文件系统差异；inode 是文件本体，dentry 是名字到 inode 的映射。
- 硬链接是同一 inode 的多个名字，软链接是存路径的独立文件；数据活到链接数归零。
- ext4 日志先记录后执行，断电重放恢复一致；应用要持久化必须 fsync。
- 五种 I/O 模型的分水岭在两阶段是否阻塞；epoll 是万级连接标配，ET 高效但必须非阻塞加读空。
- sendfile 砍掉用户态往返，echo 服务的真功夫在缓冲管理与连接状态机。

## 动手练习

1. 把 echo_et.c 改成水平触发版本：去掉 EPOLLET，故意每次只读几个字节，对比两种模式的行为差异。提示：LT 下次还会通知，ET 不会，差距一目了然。
2. 用 nc 开两个终端同时连你的 echo 服务，观察它是否都能响应，思考单线程为何能并发。提示：事件循环在连接之间快速切换，不是同时执行。
3. 写程序向文件写 100 万行，分别统计"只 write"和"write 加 fsync"两种方式的耗时。提示：两者的差就是持久化的真实代价，数据库的提交延迟由此而来。

六章到此收官。回头再看第 1 章那张启动流程图：系统调用、进程、调度、内存、锁、文件，每一层你都已经能说清它在做什么——这就是操作系统的全部主线。
