import { writeAuditLog } from '@/lib/audit-log';
import { canAssignPermission } from '@/lib/permission-map';
import { diffPermissions, formatRole, resolveValidPermissions, roleSelect } from '@/lib/role-permissions';
import { prisma } from '@/lib/prisma';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.ROLE_EDIT);

    const { id } = await params;
    const roleId = Number(id);

    if (!Number.isInteger(roleId) || roleId <= 0) {
      return apiError('角色 ID 不合法', 400);
    }

    const body = await request.json();
    const { description, permissionIds, updatedAt } = body as {
      description?: string;
      permissionIds?: number[];
      updatedAt?: string;
    };

    const exists = await prisma.role.findUnique({
      where: { id: roleId },
      select: {
        id: true,
        name: true,
        description: true,
        updatedAt: true,
        rolePermissions: {
          select: { permission: { select: { id: true, code: true, name: true } } },
        },
      },
    });
    if (!exists) return apiError('角色不存在', 404);
    if (exists.name === 'SUPER_ADMIN' && permissionIds !== undefined) {
      return apiError('超级管理员权限不能被修改', 403);
    }
    if ((permissionIds !== undefined || updatedAt !== undefined) && updatedAt !== exists.updatedAt.toISOString()) {
      return apiError('角色版本已变化，请刷新后核对再保存', 409);
    }

    const nextPermissions = permissionIds !== undefined
      ? await resolveValidPermissions(exists.name, permissionIds)
      : null;
    if (permissionIds !== undefined && nextPermissions === null) {
      return apiError('包含不可分配的权限', 400);
    }

    const beforePermissions = (exists.rolePermissions ?? [])
      .map((rp) => rp.permission)
      .filter((p) => canAssignPermission(exists.name, p.code));
    const permissionDiff = nextPermissions !== null
      ? diffPermissions(beforePermissions, nextPermissions)
      : null;

    return await prisma.$transaction(async (tx) => {
      // 先按读取时的版本抢占更新权，保证同一毫秒内的两次保存也只有一次能覆盖权限。
      const changed = await tx.role.updateMany({
        where: { id: roleId, updatedAt: exists.updatedAt },
        data: { description, updatedAt: new Date(Math.max(Date.now(), exists.updatedAt.getTime() + 1)) },
      });
      if (!changed.count) return apiError('角色版本已变化，请刷新后核对再保存', 409);

      if (permissionIds !== undefined) {
        await tx.rolePermission.deleteMany({ where: { roleId } });
        if (permissionIds.length > 0) {
          await tx.rolePermission.createMany({
            data: permissionIds.map((pid) => ({ roleId, permissionId: pid })),
          });
        }
      }
      await writeAuditLog({
        actorId: actor.id, actorUsername: actor.username,
        action: permissionIds === undefined ? 'role.update' : 'role.permissions',
        targetType: 'role', targetId: roleId, targetLabel: exists.name,
        detail: permissionDiff
          ? {
              permissionIds,
              description,
              beforeCount: permissionDiff.beforeCount,
              afterCount: permissionDiff.afterCount,
              addedPermissions: permissionDiff.added,
              removedPermissions: permissionDiff.removed,
            }
          : { description },
      }, tx);
      const updated = await tx.role.findUniqueOrThrow({ where: { id: roleId }, select: roleSelect });
      return apiSuccess(formatRole(updated), '更新成功');
    });
  } catch (error) {
    return handleApiError(error, '更新角色失败', 'PUT /api/roles/[id] error');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.ROLE_DELETE);

    const { id } = await params;
    const roleId = Number(id);

    if (!Number.isInteger(roleId) || roleId <= 0) {
      return apiError('角色 ID 不合法', 400);
    }

    return await prisma.$transaction(async tx => {
      const role = await tx.role.findUnique({
        where: { id: roleId },
        select: { name: true, _count: { select: { userRoles: true } } },
      });
      if (!role) return apiError('角色不存在', 404);
      if (['SUPER_ADMIN', 'ADMIN', 'USER'].includes(role.name)) return apiError('系统角色不能删除', 403);
      if (role._count.userRoles > 0) return apiError('该角色下还有用户，不能删除', 400);

      const deleted = await tx.role.deleteMany({ where: { id: roleId, userRoles: { none: {} } } });
      if (!deleted.count) return apiError('角色成员已变化，请刷新后核对', 409);
      await writeAuditLog({
        actorId: actor.id, actorUsername: actor.username, action: 'role.delete',
        targetType: 'role', targetId: roleId, targetLabel: role.name,
      }, tx);
      return apiSuccess(null, '删除成功');
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('角色成员已变化，请刷新后核对', 409);
    }
    return handleApiError(error, '删除角色失败', 'DELETE /api/roles/[id] error');
  }
}
