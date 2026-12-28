import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  require: vi.fn(), transaction: vi.fn(), target: vi.fn(), role: vi.fn(), upsert: vi.fn(), grant: vi.fn(), audit: vi.fn(),
  outsideUpsert: vi.fn(), outsideGrant: vi.fn(),
  findMany: vi.fn(), count: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({ prisma: {
  $transaction: mocks.transaction, userRole: { upsert: mocks.outsideUpsert },
  tempGrant: { create: mocks.outsideGrant, findMany: mocks.findMany, count: mocks.count },
} }));
vi.mock('@/lib/permission', () => ({ requirePermission: mocks.require }));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mocks.audit }));
vi.mock('@/lib/temp-grant', () => ({ expireDueGrants: vi.fn() }));
import { GET, POST } from '@/app/api/temp-grants/route';
import { BUSINESS_HOURS } from '@/lib/governance';
const tx = { user: { findUnique: mocks.target }, role: { findUnique: mocks.role }, userRole: { upsert: mocks.upsert }, tempGrant: { create: mocks.grant } };
const body = { targetUserId: 7, grantedRole: 'ADMIN', hours: 1, reason: '临时处理工单', businessHoursOnly: false };
const send = (value: unknown) => POST(new Request('http://localhost/api/temp-grants', { method: 'POST', body: JSON.stringify(value) }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.require.mockResolvedValue({ user: { id: 1, username: 'super', role: 'SUPER_ADMIN' } });
  mocks.transaction.mockImplementation(async (work) => work(tx));
  mocks.target.mockResolvedValue({ id: 7, username: 'reader', status: 1, userRoles: [{ role: { name: 'USER' } }] });
  mocks.role.mockResolvedValue({ id: 2, name: 'ADMIN' });
  mocks.grant.mockResolvedValue({ id: 1, username: 'reader' });
});

describe('临时授权事务边界', () => {
  it.each([[8, false], [9, true], [20, true], [21, false]])('服务端 %i 点返回第 101 条记录的生效状态', async (hour, effective) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2030, 0, 1, hour));
      mocks.count.mockResolvedValue(101);
      mocks.findMany.mockResolvedValue([{
        id: 1, status: 'ACTIVE', condition: JSON.stringify(BUSINESS_HOURS), expiresAt: new Date(2030, 0, 2),
      }]);
      const response = await GET(new Request('http://localhost/api/temp-grants?page=11&pageSize=10'));
      expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 100, take: 10 }));
      expect((await response.json()).data).toMatchObject({ total: 101, list: [{ id: 1, status: 'ACTIVE', effective }] });
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    { id: 7, role: 'ADMIN', temporaryAdmin: false },
    { id: 1, role: 'ADMIN', temporaryAdmin: true },
    { id: 1, role: 'USER', temporaryAdmin: false },
  ])('拒绝自授、临时转授及普通账号发起授权 %j', async user => {
    mocks.require.mockResolvedValue({ user });
    expect((await send(body)).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('目标账号在选中后停用时拒绝授权，不新增任何角色、授权或成功审计', async () => {
    mocks.target.mockResolvedValueOnce({ id: 7, username: 'reader', status: 0, userRoles: [{ role: { name: 'USER' } }] });
    const response = await send(body);
    expect(response.status).toBe(409);
    expect((await response.json()).message).toContain('停用');
    expect(mocks.target).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ status: true }) }));
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.grant).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('常驻管理员仍可授予临时权限', async () => {
    mocks.require.mockResolvedValue({ user: { id: 1, username: 'admin', role: 'ADMIN', temporaryAdmin: false } });
    expect((await send(body)).status).toBe(200);
  });
  it.each([null, [], { ...body, reason: {} }, { ...body, businessHoursOnly: 'false' }, { ...body, targetUserId: 1.5 }, { ...body, hours: '1' }])('非法类型在任何写入前被拒绝：%j', async (input) => {
    expect((await send(input)).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('角色、授权记录及审计在同一串行化事务中写入', async () => {
    expect((await send(body)).status).toBe(200);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.grant).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'temp.grant', targetId: 7 }), tx);
    expect(mocks.outsideUpsert).not.toHaveBeenCalled();
    expect(mocks.outsideGrant).not.toHaveBeenCalled();
  });
  it('授权记录写入失败时向事务抛错，不继续写审计', async () => {
    mocks.grant.mockRejectedValue(new Error('write failed'));
    expect((await send(body)).status).toBe(500);
    expect(mocks.audit).not.toHaveBeenCalled();
    const transactionResult = mocks.transaction.mock.results[0].value;
    await expect(transactionResult).rejects.toThrow('write failed');
  });
  it('事务审计失败同样失败，不能返回授权成功', async () => {
    mocks.audit.mockRejectedValue(new Error('audit failed'));
    expect((await send(body)).status).toBe(500);
    await expect(mocks.transaction.mock.results[0].value).rejects.toThrow('audit failed');
  });
  it('并发串行化冲突返回409', async () => {
    mocks.transaction.mockRejectedValue({ code: 'P2034' });
    expect((await send(body)).status).toBe(409);
  });
  it('不存在/已是管理员的目标不写入', async () => {
    mocks.target.mockResolvedValueOnce(null);
    expect((await send(body)).status).toBe(404);
    mocks.target.mockResolvedValueOnce({ id: 7, username: 'reader', status: 1, userRoles: [{ role: { name: 'ADMIN' } }] });
    expect((await send(body)).status).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
