import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRequireRole, mockFindMany, mockCount } = vi.hoisted(() => ({
  mockRequireRole: vi.fn(),
  mockFindMany: vi.fn(),
  mockCount: vi.fn(),
}));

vi.mock('@/lib/permission', () => ({ requireRole: mockRequireRole }));
vi.mock('@/lib/prisma', () => ({
  prisma: { auditLog: { findMany: mockFindMany, count: mockCount } },
}));

import { GET } from '@/app/api/admin/audit-logs/route';
import { actionsForRiskLevel } from '@/lib/audit-meta';

const SUPER_USER = { id: 1, username: 'super', role: 'SUPER_ADMIN' };

const MOCK_LOGS = [
  { id: 10, action: 'user.login', actorUsername: 'admin', createdAt: new Date() },
];

function makeRequest(params = '') {
  return new Request(`http://localhost/api/admin/audit-logs${params}`);
}

beforeEach(() => {
  vi.resetAllMocks();
  mockFindMany.mockResolvedValue(MOCK_LOGS);
  mockCount.mockResolvedValue(1);
});

describe('GET /api/admin/audit-logs', () => {
  it('返回审计日志列表', async () => {
    mockRequireRole.mockResolvedValue(SUPER_USER);

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.code).toBe(0);
    expect(body.data.list).toHaveLength(1);
    expect(body.data.total).toBe(1);
    expect(body.data.riskSummary).toEqual({ high: 1, medium: 1, low: 1 });
  });

  it('按 action 参数过滤', async () => {
    mockRequireRole.mockResolvedValue(SUPER_USER);

    const res = await GET(makeRequest('?action=user.login'));
    const body = await res.json();
    expect(mockFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ action: 'user.login' }),
    }));
    expect(body.data.riskSummary).toEqual({ high: 0, medium: 0, low: 1 });
  });

  it('按 actorUsername 参数模糊过滤', async () => {
    mockRequireRole.mockResolvedValue(SUPER_USER);

    await GET(makeRequest('?actorUsername=adm'));
    expect(mockFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ actorUsername: { contains: 'adm', mode: 'insensitive' } }),
    }));
  });

  it('按日期范围过滤', async () => {
    mockRequireRole.mockResolvedValue(SUPER_USER);

    await GET(makeRequest('?startDate=2024-01-01&endDate=2024-01-31'));
    expect(mockFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ createdAt: expect.any(Object) }),
    }));
  });

  it('按 targetType、riskLevel 与 keyword 多维组合过滤并返回风险汇总', async () => {
    mockRequireRole.mockResolvedValue(SUPER_USER);
    mockCount
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);

    const res = await GET(makeRequest('?targetType=role&riskLevel=high&keyword=ADMIN'));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(mockFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        targetType: 'role',
        action: { in: actionsForRiskLevel('high') },
        OR: expect.arrayContaining([
          { targetLabel: { contains: 'ADMIN', mode: 'insensitive' } },
          { detail: { contains: 'ADMIN', mode: 'insensitive' } },
        ]),
      }),
    }));
    expect(body.data.total).toBe(4);
    expect(body.data.riskSummary).toEqual({ high: 4, medium: 2, low: 1 });
  });

  it.each([
    '?targetType=unknown',
    '?riskLevel=extreme',
    '?startDate=2026-02-30',
    '?startDate=2026-2-30',
    '?startDate=12345',
    '?startDate=2026-06-15T12:00:00%2B08:00&endDate=2026-06-15T11:00:00%2B08:00',
    '?startDate=2026-06-20&endDate=2026-06-10',
  ])('非法筛选参数 %s 返回 400 且不查询数据库', async (query) => {
    mockRequireRole.mockResolvedValue(SUPER_USER);
    const res = await GET(makeRequest(query));
    expect(res.status).toBe(400);
    expect(mockFindMany).not.toHaveBeenCalled();
  });

  it('无权限时返回 403', async () => {
    mockRequireRole.mockRejectedValue(new Error('无权限'));
    const res = await GET(makeRequest());
    expect(res.status).toBe(403);
  });
});
