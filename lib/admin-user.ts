import type { Prisma } from '@prisma/client';
import { PERMISSIONS } from '@/constants/permission';
import { getAdminSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { accessRoleSelect, configuredPermissions, type StoredRole } from '@/lib/permission-map';
import { resolveRoleFromNames } from '@/lib/user-role';
import { isConditionSatisfiedNow } from '@/lib/governance';

/** 一条仍标记为 ACTIVE 的临时授权（读取时再判断是否真正生效）。 */
export interface ActiveTempGrant {
  grantedRole: string;
  condition?: string | null;
  expiresAt: Date;
  /** 缺省视为查询已限定 ACTIVE。显式非 ACTIVE 的记录不参与抑制。 */
  status?: string;
}

/**
 * 按读取时刻过滤角色名。
 *
 * 临时授权会把角色写进 UserRole，回收任务没跑时那一行还在。
 * 这里以 temp_grants 为准：某个角色只要存在 ACTIVE 授权，就只有在
 * 「未过期且 ABAC 条件当前满足」时才保留。没有对应 ACTIVE 授权的角色
 * 视为常驻角色，原样保留。同一角色有多条授权时，有一条仍有效即保留。
 *
 * 与 cron 的到期条件一致：expiresAt < now 视为已过期（等于 now 仍有效）。
 */
export function effectiveRoleNames(
  roleNames: string[],
  grants: ActiveTempGrant[],
  now: Date = new Date(),
): string[] {
  const elevated = new Set<string>();
  const allowed = new Set<string>();

  for (const grant of grants) {
    if (grant.status != null && grant.status !== 'ACTIVE') continue;
    const role = grant.grantedRole.toUpperCase();
    elevated.add(role);
    if (grant.expiresAt.getTime() < now.getTime()) continue;
    if (!isConditionSatisfiedNow(grant.condition, now)) continue;
    allowed.add(role);
  }

  if (elevated.size === 0) return roleNames;

  return roleNames.filter((name) => {
    const key = name.toUpperCase();
    return !elevated.has(key) || allowed.has(key);
  });
}

/**
 * 只使用生效中的角色。内置角色沿用原有优先级，自定义角色按实际授权补充。
 * 查询失败时拒绝本次鉴权，不把无法核实的临时角色当作常驻角色；
 * 查询成功时过期授权立即失效，不依赖 cron 先删掉 UserRole。
 */
export async function resolveUserAccess(
  userId: number,
  assignments: { role: StoredRole }[],
  db: Pick<Prisma.TransactionClient, 'tempGrant'> = prisma,
) {
  try {
    const grants = await db.tempGrant.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { grantedRole: true, condition: true, expiresAt: true },
    });
    const roles = assignments.map(({ role }) => role);
    const active = effectiveRoleNames(roles.map(r => r.name), grants);
    const role = resolveRoleFromNames(active.filter(name => ['SUPER_ADMIN', 'ADMIN', 'USER'].includes(name)));
    // 旧库降级时可能留下自定义角色。明确绑定 USER 后只取当前内置角色，临时提升时也不恢复遗留权限。
    const explicitUser = active.includes('USER');
    const selected = roles.filter(r => active.includes(r.name) &&
      (r.name === role || (!explicitUser && !['SUPER_ADMIN', 'ADMIN', 'USER'].includes(r.name.toUpperCase()))));
    const temporaryAdmin = role === 'ADMIN' && grants.some(g => g.grantedRole.toUpperCase() === 'ADMIN');
    const permissions = new Set(selected.flatMap(configuredPermissions));
    if (temporaryAdmin) permissions.delete(PERMISSIONS.TEMP_GRANT);
    return { role, permissions: Array.from(permissions), temporaryAdmin };
  } catch (error) {
    console.error('临时授权有效性评估失败:', error);
    throw new Error('临时授权校验失败，请稍后重试');
  }
}

export async function getCurrentAdminUser() {
  const session = await getAdminSession();

  if (!session?.userId) {
    return null;
  }

  // 回收操作同时结束授权并删除角色。两次读取共用快照，避免把回收中的临时角色当成常驻角色。
  return prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({
      where: {
        id: session.userId,
      },
      select: {
        id: true,
        username: true,
        nickname: true,
        email: true,
        avatar: true,
        status: true,
        authVersion: true,
        createdAt: true,
        updatedAt: true,
        userRoles: {
          select: {
            role: {
              select: accessRoleSelect,
            },
          },
        },
      },
    });

    if (!user || user.status !== 1) {
      return null;
    }

    const tokenAuthVersion = session.authVersion ?? 0;

    if (tokenAuthVersion !== user.authVersion) {
      return null;
    }

    const { userRoles, ...rest } = user;
    return { ...rest, ...await resolveUserAccess(user.id, userRoles, tx) };
  }, { isolationLevel: 'RepeatableRead' });
}
