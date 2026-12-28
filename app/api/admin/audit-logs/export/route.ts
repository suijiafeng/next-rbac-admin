import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/permission';
import { Role } from '@/constants/permission';
import { apiError, handleApiError } from '@/lib/api-response';
import { writeAuditLog } from '@/lib/audit-log';
import { formatDateStampInZone } from '@/lib/format';
import {
  AUDIT_EXPORT_LIMIT,
  AUDIT_TIME_ZONE,
  formatAuditLogsCsv,
  parseAuditLogFilters,
} from '@/lib/audit-meta';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireRole([Role.SUPER_ADMIN]);

    const { searchParams } = new URL(request.url);
    const parsed = parseAuditLogFilters(searchParams);
    if (!parsed.ok) {
      return apiError(parsed.error, 400);
    }

    const { where, filters } = parsed;
    const rawList = await prisma.auditLog.findMany({
      where,
      orderBy: { id: 'desc' },
      take: AUDIT_EXPORT_LIMIT + 1,
    });

    const truncated = rawList.length > AUDIT_EXPORT_LIMIT;
    const list = truncated ? rawList.slice(0, AUDIT_EXPORT_LIMIT) : rawList;
    const total = truncated
      ? Math.max(await prisma.auditLog.count({ where }), list.length + 1)
      : list.length;

    await writeAuditLog({
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'audit.export',
      targetType: 'audit',
      targetLabel: '审计日志导出',
      detail: {
        filters,
        exported: list.length,
        total,
        truncated,
      },
    });

    const csv = formatAuditLogsCsv(list, AUDIT_TIME_ZONE);
    const dateStamp = formatDateStampInZone(new Date(), AUDIT_TIME_ZONE);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="audit-logs-${dateStamp}.csv"`,
        'Cache-Control': 'no-store',
        'X-Export-Count': String(list.length),
        'X-Export-Total': String(total),
        'X-Export-Truncated': truncated ? 'true' : 'false',
      },
    });
  } catch (error) {
    return handleApiError(error, '导出审计日志失败', 'GET /api/admin/audit-logs/export error');
  }
}
