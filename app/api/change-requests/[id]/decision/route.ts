import { prisma } from '@/lib/prisma';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { writeAuditLog } from '@/lib/audit-log';
import { roleLabel } from '@/lib/governance';
import { resolveRoleFromNames } from '@/lib/user-role';
import { approvalPreview, approvalRoleSelect, type ApprovalPreview } from '@/lib/role-approval';
import { permissionNames } from '@/lib/role-changes';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: { id: string } }) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.CHANGE_APPROVE);
    const id = Number(context.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return apiError('申请编号无效', 400);

    const body = await request.json().catch(() => null);
    const decision = body?.decision;
    if (decision !== 'approve' && decision !== 'reject') return apiError('请选择批准或驳回', 400);
    const approve = decision === 'approve';

    return await prisma.$transaction(async (tx) => {
      const cr = await tx.changeRequest.findUnique({ where: { id } });
      if (!cr) return apiError('找不到这条申请', 404);
      if (cr.status !== 'PENDING') return apiError('这条申请已处理', 409);

      let roleId: number | undefined;
      let approvedPreview: ApprovalPreview | undefined;
      if (approve) {
        if (cr.type !== 'ASSIGN_ROLE' || !['ADMIN', 'USER'].includes(cr.toRole) ||
            !['ADMIN', 'USER'].includes(cr.fromRole) || cr.fromRole === cr.toRole) {
          return apiError('角色变更无效，请驳回后重新申请', 409);
        }
        const user = await tx.user.findUnique({
          where: { id: cr.targetUserId },
          select: { username: true, status: true, userRoles: { select: { role: { select: approvalRoleSelect } } } },
        });
        if (!user) return apiError('目标用户已不存在', 404);
        if (user.username !== cr.targetUsername) return apiError('用户名已变更，请核对账号后重新申请', 409);
        if (cr.toRole === 'ADMIN' && user.status !== 1) {
          return apiError('目标账号已停用，不能提升为管理员，请驳回申请', 409);
        }
        // 临时管理员和常驻管理员使用同一个角色关联，回收任务会移除这条关联。
        const grant = await tx.tempGrant.findFirst({
          where: { userId: cr.targetUserId, status: 'ACTIVE' },
          select: { id: true },
        });
        if (grant) return apiError('请先在临时授权页回收该用户的临时权限', 409);
        const current = resolveRoleFromNames(user.userRoles.map(({ role }) => role.name));
        if (current !== cr.fromRole) return apiError('用户角色已变化，请核对并重新申请', 409);
        const role = await tx.role.findUnique({ where: { name: cr.toRole }, select: approvalRoleSelect });
        if (!role) return apiError('目标角色已不存在', 409);
        const preview = approvalPreview(cr, user, role);
        if (!preview || body.approvalVersion !== preview.version) {
          return apiError('角色或权限已变化，请刷新后重新核对', 409);
        }
        roleId = role.id;
        approvedPreview = preview;
      }

      // 只有成功将待审批记录改为终态的请求才能写入角色和审计。
      const updated = await tx.changeRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: approve ? 'APPROVED' : 'REJECTED',
          decidedById: actor.id,
          decidedByUsername: actor.username,
          decidedAt: new Date(),
        },
      });
      if (updated.count !== 1) return apiError('这条申请已处理', 409);

      if (roleId !== undefined) {
        const userId = cr.targetUserId;
        await tx.userRole.deleteMany({
          where: { userId, role: { name: cr.toRole === 'USER' ? { not: 'SUPER_ADMIN' } : { in: ['ADMIN', 'USER'] } } },
        });
        await tx.userRole.upsert({
          where: { userId_roleId: { userId, roleId } },
          update: {},
          create: { userId, roleId },
        });
      }

      const beforePerms = approvedPreview?.roles[cr.fromRole] ?? [];
      const afterPerms = approvedPreview?.roles[cr.toRole] ?? [];
      const addedPermissions = approve
        ? afterPerms
            .filter((code) => !beforePerms.includes(code))
            .map((code) => ({ code, name: permissionNames[code] }))
        : undefined;
      const removedPermissions = approve
        ? beforePerms
            .filter((code) => !afterPerms.includes(code))
            .map((code) => ({ code, name: permissionNames[code] }))
        : undefined;

      await writeAuditLog({
        actorId: actor.id, actorUsername: actor.username,
        action: approve ? 'change.approve' : 'change.reject',
        targetType: 'user', targetId: cr.targetUserId, targetLabel: cr.targetUsername,
        detail: {
          from: cr.fromRole,
          to: cr.toRole,
          changeRequestId: cr.id,
          ...(cr.reason ? { reason: cr.reason } : {}),
          ...(approvedPreview?.customRoles.length ? { customRoles: approvedPreview.customRoles } : {}),
          ...(approve
            ? {
                beforeCount: beforePerms.length,
                afterCount: afterPerms.length,
                addedPermissions,
                removedPermissions,
              }
            : {}),
        },
      }, tx);
      return apiSuccess(true, approve
        ? cr.targetUsername + ' 已变更为' + roleLabel(cr.toRole)
        : '已驳回 ' + cr.targetUsername + ' 的角色变更申请');
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('审批状态已变化，请刷新后核对', 409);
    }
    return handleApiError(error, '审批失败，请刷新后核对结果', 'POST /api/change-requests/[id]/decision error');
  }
}
