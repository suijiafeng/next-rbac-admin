import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '@/constants/permission';
import { POST } from '@/app/api/change-requests/[id]/decision/route';
import { GET } from '@/app/api/change-requests/route';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(), transaction: vi.fn(), audit: vi.fn(),
  changeRequest: { findUnique: vi.fn(), updateMany: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  tempGrant: { findFirst: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn() }, role: { findUnique: vi.fn(), findMany: vi.fn() },
  userRole: { deleteMany: vi.fn(), upsert: vi.fn() },
}));
vi.mock('@/lib/permission', () => ({ requirePermission: mocks.authorize }));
vi.mock('@/lib/prisma', () => ({ prisma: { ...mocks, $transaction: mocks.transaction } }));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mocks.audit }));

const tx = {
  tempGrant: mocks.tempGrant, changeRequest: mocks.changeRequest, user: mocks.user, role: mocks.role, userRole: mocks.userRole,
};
const pending = {
  id: 2, type: 'ASSIGN_ROLE', status: 'PENDING', targetUserId: 7,
  targetUsername: 'reader', fromRole: 'USER', toRole: 'ADMIN',
};
const role = (id: number, name: string, ...codes: string[]) => ({
  id, name, rolePermissions: codes.map(code => ({ permission: { code } })),
});
const reader = role(3, 'USER', PERMISSIONS.EXAM_TAKE);
const admin = role(4, 'ADMIN', PERMISSIONS.USER_VIEW);
const operator = role(6, 'operator', PERMISSIONS.GOODS_REVIEW, PERMISSIONS.CHANGE_APPROVE);
const account = (...roles: typeof reader[]) => ({ id: 7, username: 'reader', status: 1, userRoles: roles.map(role => ({ role })) });
async function review() {
  const res = await GET(new Request('http://localhost/api/change-requests'));
  return (await res.json()).data.list[0].approval;
}
let version: string;
const send = (decision: unknown, approvalVersion: string | null = version) => POST(new Request('http://localhost/api/change-requests/2/decision', {
  method: 'POST', body: JSON.stringify({ decision, approvalVersion }),
}), { params: { id: '2' } });

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ role: 'SUPER_ADMIN', user: { id: 1, username: 'reviewer' } });
  mocks.transaction.mockImplementation(async work => work(tx));
  tx.changeRequest.findUnique.mockResolvedValue(pending);
  tx.changeRequest.updateMany.mockResolvedValue({ count: 1 });
  tx.changeRequest.findMany.mockResolvedValue([pending]);
  tx.changeRequest.count.mockResolvedValue(1);
  tx.role.findMany.mockResolvedValue([reader, admin]);
  tx.user.findMany.mockResolvedValue([account(reader)]);
  tx.user.findUnique.mockResolvedValue(account(reader));
  tx.role.findUnique.mockResolvedValue(admin);
  version = (await review())?.version;
  mocks.authorize.mockClear();
});

describe('角色审批', () => {
  it('缺失版本或审批期间内置及自定义角色权限变化时不写入，仍可驳回', async () => {
    expect((await send('approve', null)).status).toBe(409);
    tx.role.findUnique.mockResolvedValueOnce(role(4, 'ADMIN', PERMISSIONS.USER_EDIT));
    expect((await send('approve')).status).toBe(409);
    tx.user.findUnique.mockResolvedValueOnce(account(role(3, 'USER', PERMISSIONS.GOODS_SUBMIT)));
    expect((await send('approve')).status).toBe(409);
    tx.user.findUnique.mockResolvedValueOnce(account(reader, operator));
    expect((await send('approve')).status).toBe(409);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.userRole.upsert).not.toHaveBeenCalled();
    expect((await send('reject', null)).status).toBe(200);
  });
  it('提升后遗留自定义角色重新生效，预览过滤受限权限并复核配置', async () => {
    tx.user.findMany.mockResolvedValue([account(reader, operator)]);
    const preview = await review();
    expect(preview.roles.USER).toEqual([PERMISSIONS.EXAM_TAKE]);
    expect(preview.roles.ADMIN.sort()).toEqual([PERMISSIONS.GOODS_REVIEW, PERMISSIONS.USER_VIEW].sort());
    expect(preview.customRoles).toEqual(['operator']);
    tx.user.findUnique.mockResolvedValueOnce(account(reader, role(6, 'operator', PERMISSIONS.GOODS_SUBMIT)));
    expect((await send('approve', preview.version)).status).toBe(409);
    tx.user.findUnique.mockResolvedValueOnce(account(operator, reader));
    expect((await send('approve', preview.version)).status).toBe(200);
  });
  it('非审批人不获得目标账号的权限快照', async () => {
    mocks.authorize.mockResolvedValue({ role: 'ADMIN', user: { id: 1 } });
    expect(await review()).toBeUndefined();
  });
  it('在同一事务内审批、替换角色并记录审计', async () => {
    expect((await send('approve')).status).toBe(200);
    expect(mocks.authorize).toHaveBeenCalledWith(PERMISSIONS.CHANGE_APPROVE);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(tx.changeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 2, status: 'PENDING' },
      data: expect.objectContaining({ status: 'APPROVED', decidedById: 1 }),
    });
    expect(tx.userRole.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { userId: 7, roleId: 4 } }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'change.approve',
      targetId: 7,
      detail: expect.objectContaining({
        from: 'USER',
        to: 'ADMIN',
        changeRequestId: 2,
        beforeCount: 1,
        afterCount: 1,
        addedPermissions: [{ code: PERMISSIONS.USER_VIEW, name: '查看用户' }],
        removedPermissions: [{ code: PERMISSIONS.EXAM_TAKE, name: '参加考试' }],
      }),
    }), tx);
  });
  it('审批期间目标账号非启用状态时禁止批准提升为管理员，但仍可驳回', async () => {
    tx.user.findUnique.mockResolvedValueOnce({ ...account(reader), status: 0 });
    const approveRes = await send('approve');
    expect(approveRes.status).toBe(409);
    expect((await approveRes.json()).message).toContain('停用');

    tx.user.findUnique.mockResolvedValueOnce({ ...account(reader), status: 2 });
    expect((await send('approve')).status).toBe(409);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.userRole.upsert).not.toHaveBeenCalled();

    expect((await send('reject')).status).toBe(200);
  });
  it('目标账号已更名时需重新提交', async () => {
    tx.user.findUnique.mockResolvedValue({ username: 'renamed', status: 1, userRoles: [{ role: { name: 'USER' } }] });
    expect((await send('approve')).status).toBe(409);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
  });
  it('审批降为普通用户时清理遗留自定义角色', async () => {
    const downgrade = { ...pending, fromRole: 'ADMIN', toRole: 'USER' };
    tx.changeRequest.findMany.mockResolvedValue([downgrade]);
    tx.changeRequest.findUnique.mockResolvedValue(downgrade);
    tx.role.findUnique.mockResolvedValue(reader);
    tx.user.findMany.mockResolvedValue([account(admin, operator)]);
    tx.user.findUnique.mockResolvedValue(account(admin, operator));
    const preview = await review();
    expect(preview.roles.ADMIN).toContain(PERMISSIONS.GOODS_REVIEW);
    expect(preview.roles.USER).not.toContain(PERMISSIONS.GOODS_REVIEW);
    expect((await send('approve', preview.version)).status).toBe(200);
    expect(tx.userRole.deleteMany).toHaveBeenCalledWith({ where: { userId: 7, role: { name: { not: 'SUPER_ADMIN' } } } });
  });
  it('有未回收的临时角色时禁止批准常驻角色变更，但可以驳回', async () => {
    tx.tempGrant.findFirst.mockResolvedValue({ id: 9 });
    expect((await send('approve')).status).toBe(409);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
    expect((await send('reject')).status).toBe(200);
    expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
  });
  it('驳回不触碰用户角色', async () => {
    expect((await send('reject')).status).toBe(200);
    expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
    expect(tx.userRole.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'change.reject' }), tx);
  });
  it('已被另一人处理时不再写入', async () => {
    tx.changeRequest.updateMany.mockResolvedValue({ count: 0 });
    expect((await send('approve')).status).toBe(409);
    expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each(['SUPER_ADMIN', 'ADMIN'])('申请后角色变成 %s 时需重新核对', async role => {
    tx.user.findUnique.mockResolvedValue({ username: 'reader', status: 1, userRoles: [{ role: { name: role } }] });
    expect((await send('approve')).status).toBe(409);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
  });
  it('异常角色或已删除的目标不能显示为批准成功', async () => {
    tx.changeRequest.findUnique.mockResolvedValueOnce({ ...pending, toRole: 'SUPER_ADMIN' });
    expect((await send('approve')).status).toBe(409);
    tx.user.findUnique.mockResolvedValueOnce(null);
    expect((await send('approve')).status).toBe(404);
    expect(tx.changeRequest.updateMany).not.toHaveBeenCalled();
  });
  it('审计失败时事务被拒绝', async () => {
    mocks.audit.mockRejectedValue(new Error('audit unavailable'));
    expect((await send('approve')).status).toBe(500);
    await expect(mocks.transaction.mock.results[0].value).rejects.toThrow('audit unavailable');
  });
  it('并发冲突返回 409，不重复提交', async () => {
    mocks.transaction.mockRejectedValue({ code: 'P2034' });
    expect((await send('approve')).status).toBe(409);
    expect(mocks.transaction).toHaveBeenCalledOnce();
  });
  it('错误参数和无权限用户无法写入', async () => {
    expect((await send('accept')).status).toBe(400);
    mocks.authorize.mockRejectedValue(new Error('无权限'));
    expect((await send('approve')).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
