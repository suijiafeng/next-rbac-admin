import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/permission';
import { Role } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { parsePagination } from '@/lib/pagination';
import { intersectRiskWhere, parseAuditLogFilters } from '@/lib/audit-meta';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await requireRole([Role.SUPER_ADMIN]);

    const { searchParams } = new URL(request.url);
    const { page, pageSize, skip, take } = parsePagination(searchParams, {
      defaultPageSize: 20,
      maxPageSize: 500,
    });

    const parsed = parseAuditLogFilters(searchParams);
    if (!parsed.ok) {
      return apiError(parsed.error, 400);
    }

    const { where, baseWhere } = parsed;
    const highWhere = intersectRiskWhere(baseWhere, 'high');
    const mediumWhere = intersectRiskWhere(baseWhere, 'medium');
    const lowWhere = intersectRiskWhere(baseWhere, 'low');

    const [list, total, high, medium, low] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip,
        take,
      }),
      prisma.auditLog.count({ where }),
      highWhere ? prisma.auditLog.count({ where: highWhere }) : Promise.resolve(0),
      mediumWhere ? prisma.auditLog.count({ where: mediumWhere }) : Promise.resolve(0),
      lowWhere ? prisma.auditLog.count({ where: lowWhere }) : Promise.resolve(0),
    ]);

    return apiSuccess({
      list,
      total,
      page,
      pageSize,
      riskSummary: { high, medium, low },
    });
  } catch (error) {
    return handleApiError(error, '获取审计日志失败', 'GET /api/admin/audit-logs error');
  }
}
