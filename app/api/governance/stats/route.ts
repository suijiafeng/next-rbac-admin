import { prisma } from '@/lib/prisma';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS, Role } from '@/constants/permission';
import { apiSuccess, handleApiError } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { user, role, permissions } = await requirePermission(PERMISSIONS.CHANGE_VIEW);

    const canApprove = role === Role.SUPER_ADMIN && permissions.includes(PERMISSIONS.CHANGE_APPROVE);
    const canViewTemp = permissions.includes(PERMISSIONS.TEMP_VIEW);
    const changeScope = canApprove ? {} : { requesterId: user.id };

    const [pending, approved, rejected, withdrawn] = await Promise.all([
      prisma.changeRequest.count({ where: { ...changeScope, status: 'PENDING' } }),
      prisma.changeRequest.count({ where: { ...changeScope, status: 'APPROVED' } }),
      prisma.changeRequest.count({ where: { ...changeScope, status: 'REJECTED' } }),
      prisma.changeRequest.count({ where: { ...changeScope, status: 'WITHDRAWN' } }),
    ]);

    let activeGrants: number | null = null;
    let expiredGrants: number | null = null;
    let revokedGrants: number | null = null;
    let autoReclaimRate: number | null = null;

    if (canViewTemp) {
      [activeGrants, expiredGrants, revokedGrants] = await Promise.all([
        prisma.tempGrant.count({ where: { status: 'ACTIVE' } }),
        prisma.tempGrant.count({ where: { status: 'EXPIRED' } }),
        prisma.tempGrant.count({ where: { status: 'REVOKED' } }),
      ]);
      autoReclaimRate =
        expiredGrants + revokedGrants > 0
          ? Math.round((expiredGrants / (expiredGrants + revokedGrants)) * 100)
          : null;
    }

    return apiSuccess({
      scope: canApprove ? 'all' : 'mine',
      pending,
      approved,
      rejected,
      withdrawn,
      decided: approved + rejected,
      totalChanges: pending + approved + rejected + withdrawn,
      activeGrants,
      expiredGrants,
      revokedGrants,
      autoReclaimRate,
    });
  } catch (error) {
    return handleApiError(error, '获取治理指标失败', 'GET /api/governance/stats error');
  }
}
