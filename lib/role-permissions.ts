import { prisma } from '@/lib/prisma';
import { canAssignPermission } from '@/lib/permission-map';

export async function validPermissionIds(role: string, ids: unknown) {
  if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) return false;
  if (!ids.length) return true;
  const permissions = await prisma.permission.findMany({
    where: { id: { in: ids } }, select: { code: true },
  });
  return permissions.length === ids.length && permissions.every(p => canAssignPermission(role, p.code));
}
