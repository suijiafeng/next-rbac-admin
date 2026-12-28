import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/temp-grants/[id]/revoke/route';
import { expireDueGrants } from '@/lib/temp-grant';

const db = vi.hoisted(() => ({
  transaction: vi.fn(), audit: vi.fn(), due: vi.fn(), require: vi.fn(),
  tx: {
    tempGrant: { findUnique: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn() },
    userRole: { deleteMany: vi.fn() },
  },
}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: db.transaction, tempGrant: { findMany: db.due } } }));
vi.mock('@/lib/permission', () => ({ requirePermission: db.require }));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: db.audit }));

const grant = { id: 8, username: 'staff', userId: 5, grantedRole: 'ADMIN', status: 'ACTIVE', expiresAt: new Date(0) };
const revoke = () => POST(new Request('http://localhost/', { method: 'POST' }), { params: { id: '8' } });

beforeEach(() => {
  vi.resetAllMocks();
  db.require.mockResolvedValue({ user: { id: 1, username: 'reviewer' } });
  db.transaction.mockImplementation(work => work(db.tx));
  db.due.mockResolvedValue([{ id: 8 }]);
  db.tx.tempGrant.findUnique.mockResolvedValue(grant);
  db.tx.tempGrant.updateMany.mockResolvedValue({ count: 1 });
});

describe('临时角色回收', () => {
  it('手动回收的状态变更、移除角色和审计共用一次事务', async () => {
    expect((await revoke()).status).toBe(200);
    expect(db.tx.tempGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 8, status: 'ACTIVE' },
      data: expect.objectContaining({ status: 'REVOKED', revokedByUsername: 'reviewer' }),
    });
    expect(db.tx.userRole.deleteMany).toHaveBeenCalledWith({ where: { userId: 5, role: { name: 'ADMIN' } } });
    expect(db.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'temp.revoke', actorId: 1 }), db.tx);
  });

  it('定时回收重新确认过期时间，统计真正回收的条数', async () => {
    expect(await expireDueGrants()).toBe(1);
    expect(db.tx.tempGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 8, status: 'ACTIVE', expiresAt: { lt: expect.any(Date) } },
      data: expect.objectContaining({ status: 'EXPIRED' }),
    });
    expect(db.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'temp.expire', actorId: null }), db.tx);
  });

  it('另一请求已回收时不重复删除角色或记录审计', async () => {
    db.tx.tempGrant.updateMany.mockResolvedValue({ count: 0 });
    expect(await expireDueGrants()).toBe(0);
    expect((await revoke()).status).toBe(409);
    expect(db.tx.userRole.deleteMany).not.toHaveBeenCalled();
    expect(db.audit).not.toHaveBeenCalled();
  });

  it('有其他有效授权时保留该角色', async () => {
    db.tx.tempGrant.findFirst.mockResolvedValue({ id: 12 });
    expect((await revoke()).status).toBe(200);
    expect(db.tx.userRole.deleteMany).not.toHaveBeenCalled();
  });

  it('审计失败时拒绝整个事务', async () => {
    db.audit.mockRejectedValue(new Error('audit unavailable'));
    expect((await revoke()).status).toBe(500);
    await expect(db.transaction.mock.results[0].value).rejects.toThrow('audit unavailable');
  });

  it('已结束、找不到或无权回收时不写入', async () => {
    db.tx.tempGrant.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...grant, status: 'EXPIRED' });
    expect((await revoke()).status).toBe(404);
    expect((await revoke()).status).toBe(409);
    db.require.mockRejectedValue(new Error('无权限'));
    expect((await revoke()).status).toBe(403);
    expect(db.tx.tempGrant.updateMany).not.toHaveBeenCalled();
  });
});
