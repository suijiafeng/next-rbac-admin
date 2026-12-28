import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { canAssignPermission } from '@/lib/permission-map';

export const roleSelect = {
  id: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  rolePermissions: {
    select: { permission: { select: { id: true, code: true, name: true } } },
  },
  _count: { select: { userRoles: true } },
} as const;

export function formatRole({ rolePermissions, _count, ...role }: Prisma.RoleGetPayload<{ select: typeof roleSelect }>) {
  return {
    ...role,
    userCount: _count.userRoles,
    permissions: rolePermissions.map(rp => rp.permission).filter(p => canAssignPermission(role.name, p.code)),
  };
}

export async function validPermissionIds(role: string, ids: unknown) {
  if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) return false;
  if (!ids.length) return true;
  const permissions = await prisma.permission.findMany({
    where: { id: { in: ids } }, select: { code: true },
  });
  return permissions.length === ids.length && permissions.every(p => canAssignPermission(role, p.code));
}
