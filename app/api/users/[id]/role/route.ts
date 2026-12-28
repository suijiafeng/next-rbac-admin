import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/permission';
import { Role } from '@/constants/permission';
import { resolveRoleFromNames } from '@/lib/user-role';
import { writeAuditLog } from '@/lib/audit-log';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: { id: string } }) {
  try {
    const currentUser = await requireRole([Role.SUPER_ADMIN]);
    const id = Number(context.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return apiError('用户 ID 不合法', 400);

    const body = await request.json().catch(() => null);
    const role = body?.role;
    if (role !== 'ADMIN' && role !== 'USER') {
      return apiError('角色值无效，只能设置为 ADMIN 或 USER', 400);
    }
    if (id === currentUser.id) return apiError('不能修改自己的角色', 400);

    return await prisma.$transaction(async tx => {
      const target = await tx.user.findUnique({
        where: { id },
        select: {
          id: true, username: true, nickname: true, email: true, status: true,
          userRoles: { select: { role: { select: { name: true } } } },
        },
      });
      if (!target) return apiError('用户不存在', 404);
      const from = resolveRoleFromNames(target.userRoles.map(item => item.role.name));
      if (from === 'SUPER_ADMIN') return apiError('不能修改超级管理员的角色', 403);
      if (role === 'ADMIN' && target.status !== 1) {
        return apiError('目标账号已停用，不能提升为管理员', 409);
      }

      const grant = await tx.tempGrant.findFirst({
        where: { userId: id, status: 'ACTIVE' }, select: { id: true },
      });
      if (grant) return apiError('请先在临时授权页回收该用户的临时权限', 409);
      const targetRole = await tx.role.findUnique({ where: { name: role } });
      if (!targetRole) return apiError('目标角色不存在', 400);

      await tx.userRole.deleteMany({
        where: { userId: id, role: { name: role === 'USER' ? { not: 'SUPER_ADMIN' } : { in: ['ADMIN', 'USER'] } } },
      });
      await tx.userRole.upsert({
        where: { userId_roleId: { userId: id, roleId: targetRole.id } },
        update: {}, create: { userId: id, roleId: targetRole.id },
      });
      await writeAuditLog({
        actorId: currentUser.id, actorUsername: currentUser.username,
        action: role === 'ADMIN' ? 'role.grant_admin' : 'role.revoke_admin',
        targetType: 'user', targetId: id, targetLabel: target.username,
        detail: { from, to: role },
      }, tx);
      return apiSuccess({
        id, username: target.username, nickname: target.nickname ?? '',
        email: target.email, status: target.status, role,
      }, '角色更新成功');
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error instanceof Error && error.message === '无权限') {
      return apiError('无权限，仅超级管理员可操作', 403);
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('角色或授权已变化，请刷新后核对', 409);
    }
    return handleApiError(error, '角色更新失败', 'PATCH /api/users/[id]/role error');
  }
}
