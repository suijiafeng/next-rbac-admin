import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/change-requests/route';
import { ROLE_PERMISSION_MAP } from '@/constants/permission';
import { roleChanges } from '@/lib/role-changes';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  transaction: vi.fn(),
  grant: vi.fn(),
  outsideGrant: vi.fn(),
  findUnique: vi.fn(),
  outsideFindUnique: vi.fn(),
  findManyUsers: vi.fn(),
  findManyRoles: vi.fn(),
  findManyRequests: vi.fn(),
  countRequests: vi.fn(),
  findPending: vi.fn(),
  audit: vi.fn(),
  create: vi.fn(),
}));
vi.mock('@/lib/permission', () => ({ requirePermission: mocks.authorize }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    tempGrant: { findFirst: mocks.outsideGrant },
    user: { findUnique: mocks.outsideFindUnique, findMany: mocks.findManyUsers },
    role: { findMany: mocks.findManyRoles },
    changeRequest: { findMany: mocks.findManyRequests, count: mocks.countRequests },
    $transaction: mocks.transaction,
  },
}));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mocks.audit }));

const tx = {
  user: { findUnique: mocks.findUnique },
  tempGrant: { findFirst: mocks.grant },
  changeRequest: { findFirst: mocks.findPending, create: mocks.create },
};
const send = (body: unknown) => POST(new Request('http://localhost/api/change-requests', {
  method: 'POST', body: JSON.stringify(body),
}));
const change = { type: 'ASSIGN_ROLE', targetUserId: 8, toRole: 'ADMIN', reason: ' 负责账号维护 ' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ user: { id: 1, username: 'admin' }, role: 'ADMIN' });
  mocks.transaction.mockImplementation(async work => work(tx));
  mocks.findUnique.mockResolvedValue({ id: 8, username: 'member', status: 1, userRoles: [{ role: { name: 'USER' } }] });
  mocks.grant.mockResolvedValue(null);
  mocks.findPending.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: 3 });
  mocks.findManyRequests.mockResolvedValue([]);
  mocks.countRequests.mockResolvedValue(0);
  mocks.findManyRoles.mockResolvedValue([]);
  mocks.findManyUsers.mockResolvedValue([]);
});

describe('申请角色变更', () => {
  it('权限预览同时列出获得和失去的能力', () => {
    const { added, removed } = roleChanges('USER', 'ADMIN', ROLE_PERMISSION_MAP);
    expect(added).toContain('授予临时权限');
    expect(added).not.toContain('编辑角色');
    expect(removed).toContain('参加考试');
    expect(roleChanges('ADMIN', 'USER', ROLE_PERMISSION_MAP)).toEqual({ added: removed, removed: added });
  });
  it.each([null, { ...change, toRole: 'SUPER_ADMIN' }, { ...change, reason: {} }, { ...change, targetUserId: 3.5 }])(
    '拒绝无效请求 %j', async body => {
      expect((await send(body)).status).toBe(400);
      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );
  it('角色不变时不生成申请或审计', async () => {
    expect((await send({ ...change, toRole: 'USER' })).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('目标已改名或存在临时权限时不创建申请或审计（全量校验在事务内完成）', async () => {
    expect((await send({ ...change, expectedUsername: 'old' })).status).toBe(409);
    mocks.grant.mockResolvedValue({ id: 7 });
    expect((await send(change)).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.outsideFindUnique).not.toHaveBeenCalled();
    expect(mocks.outsideGrant).not.toHaveBeenCalled();
  });
  it('目标账号非启用状态（status !== 1）时禁止申请提升为管理员，但允许申请降为普通用户', async () => {
    mocks.findUnique.mockResolvedValueOnce({ id: 8, username: 'member', status: 0, userRoles: [{ role: { name: 'USER' } }] });
    const promoteRes = await send(change);
    expect(promoteRes.status).toBe(409);
    expect((await promoteRes.json()).message).toContain('停用');
    expect(mocks.create).not.toHaveBeenCalled();

    mocks.findUnique.mockResolvedValueOnce({ id: 8, username: 'member', status: 2, userRoles: [{ role: { name: 'USER' } }] });
    expect((await send(change)).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();

    mocks.findUnique.mockResolvedValueOnce({ id: 8, username: 'member', status: 0, userRoles: [{ role: { name: 'ADMIN' } }] });
    const demoteRes = await send({ ...change, toRole: 'USER' });
    expect(demoteRes.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromRole: 'ADMIN', toRole: 'USER' }),
    });
  });
  it('目标已有待审批申请时拒绝重复提案，不写入记录或审计', async () => {
    mocks.findPending.mockResolvedValueOnce({ id: 99 });
    const res = await send(change);
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain('已有待审批');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('并发串行化冲突返回 409', async () => {
    mocks.transaction.mockRejectedValueOnce({ code: 'P2034' });
    expect((await send(change)).status).toBe(409);
  });
  it('读取、校验、申请与审计全部在同一串行化事务内完成', async () => {
    expect((await send(change)).status).toBe(200);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(mocks.outsideFindUnique).not.toHaveBeenCalled();
    expect(mocks.outsideGrant).not.toHaveBeenCalled();
    expect(mocks.findUnique).toHaveBeenCalledOnce();
    expect(mocks.grant).toHaveBeenCalledOnce();
    expect(mocks.findPending).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromRole: 'USER', toRole: 'ADMIN', reason: '负责账号维护' }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'change.submit',
        targetId: 8,
        detail: expect.objectContaining({ from: 'USER', to: 'ADMIN', changeRequestId: 3, reason: '负责账号维护' }),
      }),
      tx,
    );
  });
  it('写审计失败时不返回提交成功', async () => {
    mocks.audit.mockRejectedValue(new Error('audit unavailable'));
    expect((await send(change)).status).toBe(500);
    await expect(mocks.transaction.mock.results[0].value).rejects.toThrow('audit unavailable');
  });
});

describe('查询角色变更列表', () => {
  it('超管可通过 scope=all 检索全部历史并按状态和关键字筛选', async () => {
    mocks.authorize.mockResolvedValue({ user: { id: 1, username: 'super' }, role: 'SUPER_ADMIN' });
    const res = await GET(new Request('http://localhost/api/change-requests?scope=all&status=WITHDRAWN&keyword=alice'));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.currentUserId).toBe(1);
    expect(mocks.findManyRequests).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: 'WITHDRAWN',
        OR: [
          { targetUsername: { contains: 'alice', mode: 'insensitive' } },
          { requesterUsername: { contains: 'alice', mode: 'insensitive' } },
        ],
      }),
    }));
    expect(mocks.findManyRequests.mock.calls[0][0].where).not.toHaveProperty('requesterId');
  });

  it('非超管即使传入 scope=all 也只能看到自己提交的申请', async () => {
    mocks.authorize.mockResolvedValue({ user: { id: 5, username: 'admin' }, role: 'ADMIN' });
    const res = await GET(new Request('http://localhost/api/change-requests?scope=all&status=APPROVED'));
    expect(res.status).toBe(200);
    expect(mocks.findManyRequests).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ requesterId: 5, status: 'APPROVED' }),
    }));
  });

  it('非法 scope 或 status 返回 400', async () => {
    expect((await GET(new Request('http://localhost/api/change-requests?scope=other'))).status).toBe(400);
    expect((await GET(new Request('http://localhost/api/change-requests?status=UNKNOWN'))).status).toBe(400);
    expect(mocks.findManyRequests).not.toHaveBeenCalled();
  });
});
