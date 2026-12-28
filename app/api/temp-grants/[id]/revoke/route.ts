import { requirePermission } from '@/lib/permission';
import { PERMISSIONS } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { reclaimGrant } from '@/lib/temp-grant';

export const dynamic = 'force-dynamic';

export async function POST(_request: Request, context: { params: { id: string } }) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.TEMP_REVOKE);
    const id = Number(context.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return apiError('授权编号无效', 400);

    const result = await reclaimGrant(id, { source: 'manual', actor });
    if (result === 'missing') return apiError('临时授权不存在', 404);
    if (result === 'ended') return apiError('该授权已结束', 409);
    return apiSuccess(true, '已回收');
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return apiError('授权状态已变化，请刷新后核对', 409);
    }
    return handleApiError(error, '回收失败', 'POST /api/temp-grants/[id]/revoke error');
  }
}
