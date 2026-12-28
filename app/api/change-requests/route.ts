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

const VALID_SCOPES = new Set(['todo', 'mine', 'all']);
const VALID_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']);

class ChangeRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export async function GET(request: Request) {
  try {
    const { user: actor, role } = await requirePermission(PERMISSIONS.CHANGE_VIEW);

    const { searchParams } = new URL(request.url);
    const { page, pageSize, skip, take } = parsePagination(searchParams, {
      defaultPageSize: 20,
      maxPageSize: 200,
    });
    const scope = (searchParams.get('scope') || 'todo').trim();
    const status = (searchParams.get('status') || '').trim().toUpperCase();
    const keyword = (searchParams.get('keyword') || '').trim();

    if (!VALID_SCOPES.has(scope)) {
      return apiError('视图范围参数不合法', 400);
    }
    if (status && !VALID_STATUSES.has(status)) {
      return apiError('申请状态参数不合法', 400);
    }

    // 审批权限只授予超级管理员
    const canApprove = role === Role.SUPER_ADMIN;

    const where: Record<string, unknown> = {};
    if (status) where.status = status;
    if (keyword) {
      where.OR = [
        { targetUsername: { contains: keyword, mode: 'insensitive' } },
        { requesterUsername: { contains: keyword, mode: 'insensitive' } },
      ];
    }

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
    return apiSuccess({
      list: requests,
      total,
      page,
      pageSize,
      canApprove,
      currentUserId: actor.id,
      rolePermissions,
    });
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

    const trimmedReason = reason?.trim() || null;
    const hasExpectedUsername = 'expectedUsername' in body;
    const expectedUsername = hasExpectedUsername ? (body as Record<string, unknown>).expectedUsername : undefined;

    // 读取目标账号、校验停用/临时权限/重复待审、创建单据与写入审计共用 Serializable 事务，消除 TOCTOU 竞态。
    const changeRequest = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetUserId },
        select: {
          id: true,
          username: true,
          status: true,
          userRoles: { select: { role: { select: { name: true } } } },
        },
      });
      if (!target) {
        throw new ChangeRequestError('目标用户不存在', 404);
      }
      if (hasExpectedUsername && expectedUsername !== target.username) {
        throw new ChangeRequestError('用户名已变更，请重新选择用户', 409);
      }

      const fromRole = resolveRoleFromNames(target.userRoles.map((ur) => ur.role.name));
      if (fromRole === 'SUPER_ADMIN') {
        throw new ChangeRequestError('不能变更超级管理员的角色', 403);
      }
      if (fromRole === toRole) {
        throw new ChangeRequestError(`该用户已经是${roleLabel(toRole)}`, 400);
      }
      if (toRole === 'ADMIN' && target.status !== 1) {
        throw new ChangeRequestError('目标账号已停用，不能提升为管理员', 409);
      }

      const grant = await tx.tempGrant.findFirst({
        where: { userId: target.id, status: 'ACTIVE' },
        select: { id: true },
      });
      if (grant) {
        throw new ChangeRequestError('该用户的临时权限尚未回收，请在临时授权页核对', 409);
      }

      const existingPending = await tx.changeRequest.findFirst({
        where: { targetUserId: target.id, status: 'PENDING' },
        select: { id: true },
      });
      if (existingPending) {
        throw new ChangeRequestError('该用户已有待审批的角色变更申请，请等待审批或先撤回原申请', 409);
      }

      const risks = evalRoleChangeRisks({ fromRole, toRole });

      const created = await tx.changeRequest.create({
        data: {
          type: 'ASSIGN_ROLE',
          status: 'PENDING',
          targetUserId: target.id,
          targetUsername: target.username,
          fromRole,
          toRole,
          reason: trimmedReason,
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
        detail: {
          from: fromRole,
          to: toRole,
          changeRequestId: created.id,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
        },
      }, tx);
      return created;
    }, { isolationLevel: 'Serializable' });

    return apiSuccess(changeRequest, '已提交审批');
  } catch (error) {
    if (error instanceof ChangeRequestError) {
      return apiError(error.message, error.status);
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('申请状态已变化，请刷新后重试', 409);
    }
    return handleApiError(error, '提交变更请求失败', 'POST /api/change-requests error');
  }
}
