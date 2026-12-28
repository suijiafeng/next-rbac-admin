import { prisma } from '@/lib/prisma';
import { configuredPermissions } from '@/lib/permission-map';
import { approvalPreview, approvalRoleSelect } from '@/lib/role-approval';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS, Role } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { parsePagination } from '@/lib/pagination';
import { resolveRoleFromNames } from '@/lib/user-role';
import { writeAuditLog } from '@/lib/audit-log';
import { evalRoleChangeRisks, roleLabel } from '@/lib/governance';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { user: actor, role } = await requirePermission(PERMISSIONS.CHANGE_VIEW);

    const { searchParams } = new URL(request.url);
    const { page, pageSize, skip, take } = parsePagination(searchParams, {
      defaultPageSize: 20,
      maxPageSize: 200,
    });
    const scope = searchParams.get('scope') || 'todo'; // todo（待审批）| mine（我发起的）
    const status = searchParams.get('status') || '';

    // 审批权限只授予超级管理员
    const canApprove = role === Role.SUPER_ADMIN;

    const where: Record<string, unknown> = {};
    if (status) where.status = status;

    // 没有审批权限的人，或显式查看"我发起的"，都只能看到自己提交的请求
    if (scope === 'mine' || !canApprove) {
      where.requesterId = actor.id;
    } else if (scope === 'todo') {
      where.status = 'PENDING';
    }

    const [list, total, roles] = await Promise.all([
      prisma.changeRequest.findMany({ where, orderBy: { id: 'desc' }, skip, take }),
      prisma.changeRequest.count({ where }),
      prisma.role.findMany({ where: { name: { in: [Role.USER, Role.ADMIN] } }, select: approvalRoleSelect }),
    ]);

    const rolePermissions = Object.fromEntries(roles.map(r => [r.name, configuredPermissions(r)]));
    const pendingIds = canApprove ? list.filter(r => r.status === 'PENDING').map(r => r.targetUserId) : [];
    const users = pendingIds.length ? await prisma.user.findMany({
      where: { id: { in: pendingIds } },
      select: { id: true, username: true, userRoles: { select: { role: { select: approvalRoleSelect } } } },
    }) : [];
    const accounts = new Map(users.map(user => [user.id, user]));
    const requests = list.map(change => {
      const user = accounts.get(change.targetUserId);
      const target = roles.find(r => r.name === change.toRole);
      if (!user || !target || change.status !== 'PENDING') return change;
      return { ...change, approval: approvalPreview(change, user, target) };
    });
    return apiSuccess({ list: requests, total, page, pageSize, canApprove, rolePermissions });
  } catch (error) {
    return handleApiError(error, '获取变更请求失败', 'GET /api/change-requests error');
  }
}

export async function POST(request: Request) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.CHANGE_SUBMIT);

    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError('申请内容无效', 400);
    const { type, targetUserId, toRole, reason } = body as Record<string, unknown>;
    if (type !== 'ASSIGN_ROLE') return apiError('暂不支持的变更类型', 400);
    if (typeof targetUserId !== 'number' || !Number.isSafeInteger(targetUserId) || targetUserId <= 0 ||
        (toRole !== 'ADMIN' && toRole !== 'USER')) {
      return apiError('请指定用户和有效的目标角色', 400);
    }
    if (reason != null && typeof reason !== 'string') return apiError('变更理由应为文字', 400);

    const target = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        username: true,
        userRoles: { select: { role: { select: { name: true } } } },
      },
    });
    if (!target) {
      return apiError('目标用户不存在', 404);
    }

    if ('expectedUsername' in body && body.expectedUsername !== target.username) {
      return apiError('用户名已变更，请重新选择用户', 409);
    }

    const fromRole = resolveRoleFromNames(target.userRoles.map((ur) => ur.role.name));
    if (fromRole === 'SUPER_ADMIN') {
      return apiError('不能变更超级管理员的角色', 403);
    }
    if (fromRole === toRole) {
      return apiError(`该用户已经是${roleLabel(toRole)}`, 400);
    }

    const grant = await prisma.tempGrant.findFirst({
      where: { userId: target.id, status: 'ACTIVE' },
      select: { id: true },
    });
    if (grant) return apiError('该用户的临时权限尚未回收，请在临时授权页核对', 409);

    const risks = evalRoleChangeRisks({ fromRole, toRole });

    const changeRequest = await prisma.$transaction(async (tx) => {
      const created = await tx.changeRequest.create({
        data: {
          type: 'ASSIGN_ROLE',
          status: 'PENDING',
          targetUserId: target.id,
          targetUsername: target.username,
          fromRole,
          toRole,
          reason: reason?.trim() || null,
          risks: risks.length ? JSON.stringify(risks) : null,
          requesterId: actor.id,
          requesterUsername: actor.username,
        },
      });

      await writeAuditLog({
        actorId: actor.id,
        actorUsername: actor.username,
        action: 'change.submit',
        targetType: 'user',
        targetId: target.id,
        targetLabel: target.username,
        detail: { from: fromRole, to: toRole, changeRequestId: created.id },
      }, tx);
      return created;
    });

    return apiSuccess(changeRequest, '已提交审批');
  } catch (error) {
    return handleApiError(error, '提交变更请求失败', 'POST /api/change-requests error');
  }
}
