import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRequireRole, mockFindMany, mockCount, mockWriteAuditLog } = vi.hoisted(() => ({
  mockRequireRole: vi.fn(),
  mockFindMany: vi.fn(),
  mockCount: vi.fn(),
  mockWriteAuditLog: vi.fn(),
}));

vi.mock('@/lib/permission', () => ({ requireRole: mockRequireRole }));
vi.mock('@/lib/prisma', () => ({
  prisma: { auditLog: { findMany: mockFindMany, count: mockCount } },
}));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mockWriteAuditLog }));

import { GET } from '@/app/api/admin/audit-logs/export/route';
import { AUDIT_EXPORT_LIMIT, actionsForRiskLevel } from '@/lib/audit-meta';

const SUPER_USER = { id: 1, username: 'super_admin', role: 'SUPER_ADMIN' };

const SAMPLE_ROW = {
  id: 42,
  actorId: 1,
  actorUsername: 'super_admin',
  action: 'role.permissions',
  targetType: 'role',
  targetId: '2',
  targetLabel: '=ADMIN',
  detail: JSON.stringify({
    addedPermissions: [{ code: 'user:edit', name: '编辑用户' }],
    removedPermissions: [],
  }),
  createdAt: new Date('2026-06-01T08:30:00Z'),
};

function makeRequest(params = '') {
  return new Request(`http://localhost/api/admin/audit-logs/export${params}`);
}

beforeEach(() => {
  vi.resetAllMocks();
  mockRequireRole.mockResolvedValue(SUPER_USER);
  mockFindMany.mockResolvedValue([SAMPLE_ROW]);
  mockCount.mockResolvedValue(1);
  mockWriteAuditLog.mockResolvedValue(undefined);
});

describe('GET /api/admin/audit-logs/export', () => {
  it('按筛选条件导出安全 CSV，使用 Asia/Shanghai 时区、take+1 无误报截断并记录导出审计', async () => {
    const res = await GET(makeRequest('?riskLevel=high&targetType=role&keyword=ADMIN'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain('attachment; filename="audit-logs-');
    expect(res.headers.get('x-export-count')).toBe('1');
    expect(res.headers.get('x-export-total')).toBe('1');
    expect(res.headers.get('x-export-truncated')).toBe('false');

    expect(mockFindMany).toHaveBeenCalledWith(expect.objectContaining({
      take: AUDIT_EXPORT_LIMIT + 1,
      orderBy: { id: 'desc' },
      where: expect.objectContaining({
        targetType: 'role',
        action: { in: actionsForRiskLevel('high') },
      }),
    }));
    // 未截断时无需额外 count 查询，也避免并发写入导致的误报截断
    expect(mockCount).not.toHaveBeenCalled();

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder('utf-8').decode(bytes);
    expect(text.startsWith('ID,时间,操作人,动作,风险等级,对象类型,对象,摘要,详情')).toBe(true);
    expect(text).toContain('16:30:00');
    expect(text).toContain("'=ADMIN");
    expect(text).toContain('调整角色权限');
    expect(text).toContain('权限 +1 项');

    expect(mockWriteAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      actorId: 1,
      actorUsername: 'super_admin',
      action: 'audit.export',
      targetType: 'audit',
      detail: expect.objectContaining({
        exported: 1,
        total: 1,
        truncated: false,
      }),
    }));
  });

  it('超过单次导出上限时按 take+1 截断为上限条数并在响应头和审计中标记', async () => {
    const overLimitRows = Array.from({ length: AUDIT_EXPORT_LIMIT + 1 }, (_, idx) => ({
      ...SAMPLE_ROW,
      id: idx + 1,
    }));
    mockFindMany.mockResolvedValueOnce(overLimitRows);
    mockCount.mockResolvedValueOnce(AUDIT_EXPORT_LIMIT + 50);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    expect(res.headers.get('x-export-count')).toBe(String(AUDIT_EXPORT_LIMIT));
    expect(res.headers.get('x-export-total')).toBe(String(AUDIT_EXPORT_LIMIT + 50));
    expect(res.headers.get('x-export-truncated')).toBe('true');
    expect(mockCount).toHaveBeenCalledOnce();
    expect(mockWriteAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      detail: expect.objectContaining({
        exported: AUDIT_EXPORT_LIMIT,
        truncated: true,
        total: AUDIT_EXPORT_LIMIT + 50,
      }),
    }));
  });

  it('筛选参数或日期非法时返回 400 且不查库不记审计', async () => {
    expect((await GET(makeRequest('?riskLevel=bad'))).status).toBe(400);
    expect((await GET(makeRequest('?startDate=2026-2-30'))).status).toBe(400);
    expect(mockFindMany).not.toHaveBeenCalled();
    expect(mockWriteAuditLog).not.toHaveBeenCalled();
  });

  it('未登录或非超管时返回 401 / 403', async () => {
    mockRequireRole.mockRejectedValueOnce(new Error('未登录'));
    expect((await GET(makeRequest())).status).toBe(401);

    mockRequireRole.mockRejectedValueOnce(new Error('无权限'));
    expect((await GET(makeRequest())).status).toBe(403);
    expect(mockFindMany).not.toHaveBeenCalled();
  });
});
