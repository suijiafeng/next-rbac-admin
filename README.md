# next-rbac-admin

基于 Next.js 的角色权限后台。管理员发起角色变更，超级管理员审批。临时授权单独办理，按时段和有效期生效。审计日志可以按操作人、动作和时间筛选。

## 角色变更与临时授权

- **变更角色**　在审批中心用 `admin` 发起申请，再用 `super_admin` 展开记录核对理由及增减的权限。用户已改名或角色已变更时需要重新申请。临时授权须先回收。批准时会复核用户当前角色，角色写入、审批结果和审计记录在同一事务中完成。驳回不会变更角色。
- **临时授权**　`admin` 可直接给普通用户临时授予管理员权限，可限定每天 09:00–21:00 生效（按服务端本地时间）。只有超级管理员能提前收回。授权过期或超出指定时段后，[读取当前用户](lib/admin-user.ts)时就会过滤掉该角色。定时任务只清理记录，延迟执行不会延长授权。

<details>
<summary>查看审批记录、角色成员、授权时段和手机菜单</summary>

<table>
  <tr>
    <td valign="top">
      <img src="./docs/screenshots/approvals.webp" alt="审批中心里一条待审批的角色变更" width="400" />
      <br />
      审批中心：角色变更先看风险，通过之后才写入角色
    </td>
    <td valign="top">
      <img src="./docs/screenshots/permissions.webp" alt="权限管理里的角色成员数和权限勾选" width="400" />
      <br />
      权限管理：按角色关系计数，同一人可以同时有多个角色
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="./docs/screenshots/temp-grants.webp" alt="临时授权列表，含工作时间窗和已过期记录" width="400" />
      <br />
      临时授权：只在 09:00–21:00 生效，过期自动失效
    </td>
    <td valign="top">
      <img src="./docs/screenshots/mobile-nav.webp" alt="手机宽度下打开的侧栏抽屉" width="220" />
      <br />
      窄屏：侧栏收进抽屉，菜单仍按当前角色裁剪
    </td>
  </tr>
</table>

</details>

## 角色与会话

- 系统内置 `SUPER_ADMIN`、`ADMIN`、`USER`。同一用户可以有多条 `UserRole` 记录。侧栏和接口读取同一套角色授权。临时管理员只能创建普通账号。升级旧库时先运行 `npm run db:deploy` 补齐旧版缺少的权限码，已撤销的权限不会自动恢复。请核对已有自定义角色及各角色的业务权限。
- 会话使用 HMAC 签名的 `admin_session` Cookie。连续登录失败会触发锁定，注册按 IP 和设备限流。
- 已打开的标签页按用户保存在 `localStorage`。切换账号时只恢复当前用户的标签页。
- 培训考试、货品和运营看板使用演示数据。

技术栈为 Next.js 14、React 18、TypeScript、Ant Design 5、Prisma 6、PostgreSQL 和 Vitest。

## 本地运行

需要 Node.js 18.17+ 和 PostgreSQL。以下示例使用 PostgreSQL 16。

```bash
npm install
cp .env.example .env.local
```

`.env.local` 里至少写上数据库和会话密钥：

```bash
DATABASE_URL="postgresql://rbac:rbac_password@127.0.0.1:5432/rbac_db"
AUTH_SECRET="请替换为本地生成的随机密钥"
```

没有数据库时，用仓库里的 Compose 起 PostgreSQL 16（用户、密码、库名和端口与上面的连接串一致）：

```bash
docker compose up -d postgres
```

第一次启动时应用迁移、写入演示数据，再启动开发服务器。

```bash
npm run db:deploy
npm run db:generate
npm run db:seed
npm run dev
```

打开 <http://localhost:3000>。三个演示账号的密码都是 `123456`。

| 用户名 | 能看到什么 |
| --- | --- |
| `super_admin` | 全部治理页，包括审批和审计 |
| `admin` | 可以发起角色变更和临时授权，不能通过或驳回 |
| `user` | 治理概览和意见反馈 |

`npm test` 检查会话、权限判断和主要 API，`npm run build` 做生产构建。Neon 连接串的写法在 [docs/neon.md](./docs/neon.md)。

## 正式环境首次安装

服务需要独立的 PostgreSQL 数据库。先设置 `DATABASE_URL`、随机生成的 `AUTH_SECRET` 和定时任务使用的 `CRON_SECRET`。构建与发布分开，预览构建不会自动修改表结构。

1. 在构建环境执行 `npm ci` 和 `npm run build`。
2. 使用指向目标库的直连地址运行 `npm run db:deploy`。旧库如果以前仅用过 `db:push`，先核对现有表和迁移历史，建立迁移基线。不要把它当空库初始化。
3. 只对首次安装的空库，在运行初始化命令的进程中注入 `RBAC_INITIAL_USERNAME` 和 `RBAC_INITIAL_PASSWORD`，执行 `npm run db:bootstrap`。密码至少 12 个字符，UTF-8 编码不超过 72 字节。两个值从进程环境读取，用完即撤下，不写入配置文件。命令只创建内置角色、权限和一个超级管理员，并留下审计记录。已有账号或设置时会退出。
4. 启动服务，用首个管理员登录并核对权限。按需创建实际账号。手动回收和到期回收同时执行时，每条临时授权只结束一次。审计写入失败会回滚相应的角色和授权变更。

日常升级只运行构建与版本迁移，不重复创建管理员。`db:seed` 仅供演示，生产环境和已执行正式初始化的数据库都会拒绝运行。旧版演示库已有账号或演示库在其他主机时，需明确设置 `RBAC_DEMO_DATABASE=true`。

## 目录

```text
app/             页面路由和 API
components/      后台界面
lib/             会话、鉴权、临时授权
prisma/          表结构
scripts/seed.ts  演示账号和示例数据
__tests__/       Vitest
```

[MIT](./LICENSE)
