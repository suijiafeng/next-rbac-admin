import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '@/constants/permission';

const { mockRequirePermission, mockChangeCount, mockGrantCount } = vi.hoisted(() => ({
  mockRequirePermission: vi.fn(),
  mockChangeCount: vi.fn(),
  mockGrantCount: vi.fn(),
}));

vi.mock('@/lib/permission', () => ({ requirePermission: mockRequirePermission }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    changeRequest: { count: mockChangeCount },
    tempGrant: { count: mockGrantCount },
  },
}));

import { GET } from '@/app/api/governance/stats/route';

beforeEach(() => {
  vi.resetAllMocks();
  mockRequirePermission.mockResolvedValue({
    user: { id: 1, username: 'super_admin' },
    role: 'SUPER_ADMIN',
    permissions: [PERMISSIONS.CHANGE_VIEW, PERMISSIONS.CHANGE_APPROVE, PERMISSIONS.TEMP_VIEW],
  });
});

describe('GET /api/governance/stats', () => {
  it('超管聚合全量审批单据（含已撤回）与临时授权统计并计算自动回收占比', async () => {
    mockChangeCount
      .mockResolvedValueOnce(2) // PENDING
      .mockResolvedValueOnce(5) // APPROVED
      .mockResolvedValueOnce(1) // REJECTED
      .mockResolvedValueOnce(3); // WITHDRAWN
    mockGrantCount
      .mockResolvedValueOnce(1) // ACTIVE
      .mockResolvedValueOnce(3) // EXPIRED
      .mockResolvedValueOnce(1); // REVOKED

    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(mockRequirePermission).toHaveBeenCalledWith(PERMISSIONS.CHANGE_VIEW);
    expect(mockChangeCount).toHaveBeenCalledWith({ where: { status: 'PENDING' } });
    expect(body.data).toEqual({
      scope: 'all',
      pending: 2,
      approved: 5,
      rejected: 1,
      withdrawn: 3,
      decided: 6,
      totalChanges: 11,
      activeGrants: 1,
      expiredGrants: 3,
      revokedGrants: 1,
      autoReclaimRate: 75,
    });
  });

  it('非超管（无 CHANGE_APPROVE）仅统计本人发起的变更单据', async () => {
    mockRequirePermission.mockResolvedValue({
      user: { id: 9, username: 'ops_admin' },
      role: 'ADMIN',
      permissions: [PERMISSIONS.CHANGE_VIEW, PERMISSIONS.TEMP_VIEW],
    });
    mockChangeCount.mockResolvedValue(1);
    mockGrantCount.mockResolvedValue(0);

    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.scope).toBe('mine');
    for (const call of mockChangeCount.mock.calls) {
      expect(call[0].where).toMatchObject({ requesterId: 9 });
    }
    expect(body.data.autoReclaimRate).toBeNull();
  });

  it('缺少 TEMP_VIEW 权限时不查询也不泄露临时授权统计', async () => {
    mockRequirePermission.mockResolvedValue({
      user: { id: 9, username: 'limited_admin' },
      role: 'ADMIN',
      permissions: [PERMISSIONS.CHANGE_VIEW],
    });
    mockChangeCount.mockResolvedValue(2);

    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(mockGrantCount).not.toHaveBeenCalled();
    expect(body.data).toMatchObject({
      scope: 'mine',
      pending: 2,
      activeGrants: null,
      expiredGrants: null,
      revokedGrants: null,
      autoReclaimRate: null,
    });
  });

  it('无权限时返回 403', async () => {
    mockRequirePermission.mockRejectedValue(new Error('无权限'));
    const res = await GET();
    expect(res.status).toBe(403);
  });
});
