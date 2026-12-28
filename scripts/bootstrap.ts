import { config as loadEnv } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { initialRoles } from './initial-roles';

const username = process.env.RBAC_INITIAL_USERNAME?.trim();
const password = process.env.RBAC_INITIAL_PASSWORD;
loadEnv({ path: '.env.local' });
loadEnv({ path: '.env' });

const prisma = new PrismaClient();
class SetupError extends Error {}

async function bootstrap() {
  if (!username || !/^[A-Za-z0-9_.-]{3,64}$/.test(username)) {
    throw new SetupError('请设置 RBAC_INITIAL_USERNAME，使用 3 至 64 位字母、数字、点、横线或下划线');
  }
  if (!password || password.trim().length < 12 || bcrypt.truncates(password) || password === username) {
    throw new SetupError('请设置独立的初始密码，至少 12 个字符且不超过 72 字节');
  }
  const hash = await bcrypt.hash(password, 12);
  await prisma.$transaction(async tx => {
    if (await tx.user.count() || await tx.role.count() || await tx.permission.count() || await tx.systemSetting.count()) {
      throw new SetupError('数据库已有账号、权限或设置，已停止初始化');
    }
    // 两个初始化进程不能同时把同一个空库设置为不同用途。
    await tx.systemSetting.create({ data: { key: 'initialization_mode', value: 'managed' } });
    const { superAdminRole } = await initialRoles(tx);
    const account = await tx.user.create({
      data: {
        username, password: hash, status: 1,
        userRoles: { create: { roleId: superAdminRole.id } },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: null, actorUsername: 'system', action: 'user.create', targetType: 'user',
        targetId: String(account.id), targetLabel: account.username, detail: JSON.stringify({ source: 'bootstrap' }),
      },
    });
  }, { isolationLevel: 'Serializable' });
  console.log('首个超级管理员已创建，请使用初始化时指定的账号登录。');
}

bootstrap().catch(error => {
  console.error(error instanceof SetupError ? error.message : '初始化失败，请检查数据库连接、迁移记录和初始化状态。');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
