import type { Prisma } from '@prisma/client';
import { ROLE_PERMISSION_MAP, Role } from '../constants/permission';
import { roleLabel } from '../lib/governance';
import { permissionNames } from '../lib/role-changes';

// 仅新角色和旧库中未出现过的权限码使用默认值，不能恢复管理员已撤销的权限。
export async function initialRoles(tx: Prisma.TransactionClient) {
  const existing = new Set((await tx.permission.findMany({ select: { code: true } })).map(p => p.code));
  await tx.permission.createMany({
    data: Object.entries(permissionNames).map(([code, name]) => ({ code, name })),
    skipDuplicates: true,
  });
  const permissions = await tx.permission.findMany({ select: { id: true, code: true } });
  const ids = new Map(permissions.map(p => [p.code, p.id]));
  async function add(name: Role) {
    const previous = await tx.role.findUnique({ where: { name }, select: { id: true } });
    const role = await tx.role.upsert({
      where: { name }, update: {}, create: { name, description: roleLabel(name) },
    });
    await tx.rolePermission.createMany({
      data: ROLE_PERMISSION_MAP[name].filter(code => !previous || !existing.has(code)).map(code => {
        const permissionId = ids.get(code);
        if (!permissionId) throw new Error('权限清单不完整');
        return { roleId: role.id, permissionId };
      }),
      skipDuplicates: true,
    });
    return role;
  }
  const superAdminRole = await add(Role.SUPER_ADMIN);
  const adminRole = await add(Role.ADMIN);
  const userRole = await add(Role.USER);
  return { superAdminRole, adminRole, userRole };
}
