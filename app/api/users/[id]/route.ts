import { prisma } from '@/lib/prisma';
import { resolveRoleFromNames } from '@/lib/user-role';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS } from '@/constants/permission';
import { writeAuditLog } from '@/lib/audit-log';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { userSelect, formatUser } from '@/lib/user-helpers';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: {
    id: string;
  };
}

export async function GET(
  _request: Request,
  context: RouteContext,
) {
  try {
    await requirePermission(PERMISSIONS.USER_VIEW);

    const id = Number(context.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return apiError('用户 ID 不合法', 400);
    }

    const user = await prisma.user.findUnique({
      where: {
        id,
      },
      select: userSelect,
    });

    if (!user) {
      return apiError('用户不存在', 404);
    }

    return apiSuccess(formatUser(user));
  } catch (error) {
    return handleApiError(error, '获取用户详情失败', 'GET /api/users/[id] error');
  }
}

export async function PUT(
  request: Request,
  context: RouteContext,
) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.USER_EDIT);

    const id = Number(context.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return apiError('用户 ID 不合法', 400);
    }

    const body = await request.json();
    const { username, nickname, email, status } = body;
    const nextStatus = Number(status ?? 1);

    if (!username || !nickname) {
      return apiError('用户名和昵称不能为空', 400);
    }

    if (![0, 1].includes(nextStatus)) {
      return apiError('用户状态参数不合法', 400);
    }

    return await prisma.$transaction(async tx => {
      const currentUser = await tx.user.findUnique({ where: { id }, select: userSelect });
      if (!currentUser) return apiError('用户不存在', 404);
      if (resolveRoleFromNames(currentUser.userRoles.map(ur => ur.role.name)) === 'SUPER_ADMIN') {
        return apiError('不能编辑超级管理员账号', 403);
      }

      const existedUser = await tx.user.findFirst({
        where: { id: { not: id }, OR: [{ username }, ...(email ? [{ email }] : [])] },
        select: { id: true },
      });
      if (existedUser) return apiError('用户名或邮箱已存在', 400);

      const data = { username, nickname, email: email || null, status: nextStatus };
      const updated = await tx.user.update({ where: { id }, data, select: userSelect });
      const fields = (Object.keys(data) as (keyof typeof data)[]).filter(key => currentUser[key] !== data[key]);
      if (fields.length > 0) {
        await writeAuditLog({
          actorId: actor.id,
          actorUsername: actor.username,
          action: currentUser.status === nextStatus ? 'user.update' : nextStatus === 0 ? 'user.suspend' : 'user.unsuspend',
          targetType: 'user',
          targetId: id,
          targetLabel: updated.username,
          detail: { fields },
        }, tx);
      }
      return apiSuccess(formatUser(updated), '编辑成功');
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      if (error.code === 'P2034') return apiError('用户资料已变化，请刷新后核对', 409);
      if (error.code === 'P2002') return apiError('用户名或邮箱已存在', 409);
    }
    return handleApiError(error, '编辑用户失败', 'PUT /api/users/[id] error');
  }
}

export async function DELETE(
  _request: Request,
  context: RouteContext,
) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.USER_DELETE);

    const id = Number(context.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return apiError('用户 ID 不合法', 400);
    }

    return await prisma.$transaction(async tx => {
      const currentUser = await tx.user.findUnique({ where: { id }, select: userSelect });
      if (!currentUser) return apiError('用户不存在', 404);
      if (resolveRoleFromNames(currentUser.userRoles.map(ur => ur.role.name)) === 'SUPER_ADMIN') {
        return apiError('超级管理员不能删除', 403);
      }
      if (actor.id === id) return apiError('不能删除自己的账号', 400);

      await tx.user.delete({ where: { id } });
      await writeAuditLog({
        actorId: actor.id,
        actorUsername: actor.username,
        action: 'user.delete',
        targetType: 'user',
        targetId: id,
        targetLabel: currentUser.username,
      }, tx);
      return apiSuccess(true, '删除成功');
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('用户资料已变化，请刷新后核对', 409);
    }
    return handleApiError(error, '删除用户失败', 'DELETE /api/users/[id] error');
  }
}
