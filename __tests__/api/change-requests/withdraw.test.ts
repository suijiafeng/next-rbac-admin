import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '@/constants/permission';
import { POST } from '@/app/api/change-requests/[id]/withdraw/route';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  transaction: vi.fn(),
  audit: vi.fn(),
  changeRequest: { findUnique: vi.fn(), updateMany: vi.fn() },
}));

vi.mock('@/lib/permission', () => ({ requirePermission: mocks.authorize }));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mocks.audit }));

const tx = { changeRequest: mocks.changeRequest };

const pendingRequest = {
  id: 12,
  type: 'ASSIGN_ROLE',
  status: 'PENDING',
  targetUserId: 8,
  targetUsername: 'alice',
  fromRole: 'USER',
  toRole: 'ADMIN',
  requesterId: 3,
  requesterUsername: 'ops_admin',
};

function callWithdraw(id = '12', body?: unknown) {
  return POST(
    new Request(`http://localhost/api/change-requests/${id}/withdraw`, {
      method: 'POST',
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: { id } },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ user: { id: 3, username: 'ops_admin' }, role: 'ADMIN' });
  mocks.transaction.mockImplementation(async (work) => work(tx));
  tx.changeRequest.findUnique.mockResolvedValue(pendingRequest);
  tx.changeRequest.updateMany.mockResolvedValue({ count: 1 });
  mocks.audit.mockResolvedValue(undefined);
});

describe('POST /api/change-requests/[id]/withdraw', () => {
  it('申请人可在串行化事务内撤回待审批申请并记录审计', async () => {
    const res = await callWithdraw('12', { reason: ' 选错目标账号 ' });
    expect(res.status).toBe(200);
    expect(mocks.authorize).toHaveBeenCalledWith(PERMISSIONS.CHANGE_SUBMIT);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(tx.changeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 12, status: 'PENDING', requesterId: 3 },
      data: expect.objectContaining({
        status: 'WITHDRAWN',
        decidedById: 3,
        decidedByUsername: 'ops_admin',
      }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 3,
        actorUsername: 'ops_admin',
        action: 'change.withdraw',
        targetType: 'user',
        targetId: 8,
        targetLabel: 'alice',
        detail: { from: 'USER', to: 'ADMIN', changeRequestId: 12, reason: '选错目标账号' },
      }),
      tx,
    );
  });

  it('允许不传请求体直接撤回', async () => {
    const res = await callWithdraw('12');
    expect(res.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'change.withdraw',
        detail: { from: 'USER', to: 'ADMIN', changeRequestId: 12 },
      }),
      tx,
    );
  });

  it('非申请人尝试撤回他人申请时返回 403 且不写入', async () => {
    mocks.authorize.mockResolvedValue({ user: { id: 1, username: 'super_admin' }, role: 'SUPER_ADMIN' });
    const res = await callWithdraw('12');
    expect(res.status).toBe(403);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'REJECTED', 'WITHDRAWN'])('状态为 %s 时不可撤回，返回 409', async (status) => {
    tx.changeRequest.findUnique.mockResolvedValueOnce({ ...pendingRequest, status });
    const res = await callWithdraw('12');
    expect(res.status).toBe(409);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
  });

  it('申请不存在返回 404，已被并发处理返回 409', async () => {
    tx.changeRequest.findUnique.mockResolvedValueOnce(null);
    expect((await callWithdraw('999')).status).toBe(404);

    tx.changeRequest.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await callWithdraw('12')).status).toBe(409);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('参数非法或撤回说明超长返回 400 且不开启事务', async () => {
    expect((await callWithdraw('abc')).status).toBe(400);
    expect((await callWithdraw('12', '{bad-json')).status).toBe(400);
    expect((await callWithdraw('12', { reason: 123 })).status).toBe(400);
    expect((await callWithdraw('12', { reason: 'x'.repeat(201) })).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('审计失败时事务拒绝并回滚，并发冲突返回 409', async () => {
    mocks.audit.mockRejectedValueOnce(new Error('audit unavailable'));
    expect((await callWithdraw('12')).status).toBe(500);
    await expect(mocks.transaction.mock.results[0].value).rejects.toThrow('audit unavailable');

    mocks.transaction.mockRejectedValueOnce({ code: 'P2034' });
    expect((await callWithdraw('12')).status).toBe(409);
  });

  it('无权限或未登录返回 403 / 401', async () => {
    mocks.authorize.mockRejectedValueOnce(new Error('无权限'));
    expect((await callWithdraw('12')).status).toBe(403);

    mocks.authorize.mockRejectedValueOnce(new Error('未登录'));
    expect((await callWithdraw('12')).status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
