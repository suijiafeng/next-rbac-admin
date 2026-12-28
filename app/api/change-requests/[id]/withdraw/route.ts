import { prisma } from '@/lib/prisma';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { writeAuditLog } from '@/lib/audit-log';

export const dynamic = 'force-dynamic';

const MAX_WITHDRAW_REASON_LENGTH = 200;

export async function POST(request: Request, context: { params: { id: string } }) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.CHANGE_SUBMIT);
    const id = Number(context.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return apiError('申请编号无效', 400);

    const rawText = await request.text().catch(() => '');
    let withdrawReason: string | null = null;
    if (rawText.trim()) {
      let body: unknown;
      try {
        body = JSON.parse(rawText);
      } catch {
        return apiError('请求内容无效', 400);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return apiError('请求内容无效', 400);
      }
      const { reason } = body as Record<string, unknown>;
      if (reason != null && typeof reason !== 'string') {
        return apiError('撤回说明应为文字', 400);
      }
      const trimmed = typeof reason === 'string' ? reason.trim() : '';
      if (trimmed.length > MAX_WITHDRAW_REASON_LENGTH) {
        return apiError(`撤回说明不能超过 ${MAX_WITHDRAW_REASON_LENGTH} 个字符`, 400);
      }
      withdrawReason = trimmed || null;
    }

    return await prisma.$transaction(async (tx) => {
      const cr = await tx.changeRequest.findUnique({ where: { id } });
      if (!cr) return apiError('找不到这条申请', 404);
      if (cr.requesterId !== actor.id) return apiError('只能撤回自己发起的申请', 403);
      if (cr.status !== 'PENDING') return apiError('只有待审批的申请才能撤回', 409);

      const updated = await tx.changeRequest.updateMany({
        where: { id, status: 'PENDING', requesterId: actor.id },
        data: {
          status: 'WITHDRAWN',
          decidedById: actor.id,
          decidedByUsername: actor.username,
          decidedAt: new Date(),
        },
      });
      if (updated.count !== 1) return apiError('这条申请已处理', 409);

      await writeAuditLog({
        actorId: actor.id,
        actorUsername: actor.username,
        action: 'change.withdraw',
        targetType: 'user',
        targetId: cr.targetUserId,
        targetLabel: cr.targetUsername,
        detail: {
          from: cr.fromRole,
          to: cr.toRole,
          changeRequestId: cr.id,
          ...(withdrawReason ? { reason: withdrawReason } : {}),
        },
      }, tx);

      return apiSuccess(true, `已撤回 ${cr.targetUsername} 的角色变更申请`);
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('申请状态已变化，请刷新后核对', 409);
    }
    return handleApiError(error, '撤回申请失败，请刷新后核对结果', 'POST /api/change-requests/[id]/withdraw error');
  }
}
