# Neon 数据库配置

本项目通过 Prisma 连接 PostgreSQL。切换到 Neon 后，推荐使用两个连接地址：

```env
DATABASE_URL="postgresql://user:password@host-pooler.region.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
DIRECT_URL="postgresql://user:password@host.region.aws.neon.tech/neondb?sslmode=require"
```

## 参数说明

- `DATABASE_URL`：应用运行时连接地址，推荐使用 Neon pooler 地址。
- `DIRECT_URL`：Prisma 迁移、`db push` 等结构变更操作使用的直连地址。

当前 Prisma 配置只读取 `DATABASE_URL`。在发布任务中把已设置的直连地址传给迁移命令，应用进程仍使用连接池地址。

## 常用命令

```bash
DATABASE_URL="${DIRECT_URL:?请先设置数据库直连地址}" npm run db:deploy
```

该命令只应用仓库已有的版本迁移。生产库无需运行演示脚本。首次安装见 [正式环境首次安装](../README.md#正式环境首次安装)。
