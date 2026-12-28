import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/change-requests/route';
import { ROLE_PERMISSION_MAP } from '@/constants/permission';
import { roleChanges } from '@/lib/role-changes';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(), grant: vi.fn(), findUnique: vi.fn(), audit: vi.fn(), create: vi.fn(),
}));
vi.mock('@/lib/permission', () => ({ requirePermission: async () => ({ user: { id: 1, username: 'admin' } }) }));
vi.mock('@/lib/prisma', () => ({
  prisma: { tempGrant: { findFirst: mocks.grant }, user: { findUnique: mocks.findUnique }, $transaction: mocks.transaction },
}));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mocks.audit }));

const tx = { changeRequest: { create: mocks.create } };
const send = (body: unknown) => POST(new Request('http://localhost/api/change-requests', {
  method: 'POST', body: JSON.stringify(body),
}));
const change = { type: 'ASSIGN_ROLE', targetUserId: 8, toRole: 'ADMIN', reason: ' 负责账号维护 ' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation(async work => work(tx));
  mocks.findUnique.mockResolvedValue({ id: 8, username: 'member', userRoles: [{ role: { name: 'USER' } }] });
  mocks.create.mockResolvedValue({ id: 3 });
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
  it('角色不变时不生成申请', async () => {
    expect((await send({ ...change, toRole: 'USER' })).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('目标已改名或存在临时权限时不创建申请', async () => {
    expect((await send({ ...change, expectedUsername: 'old' })).status).toBe(409);
    mocks.grant.mockResolvedValue({ id: 7 });
    expect((await send(change)).status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('申请与审计一并写入', async () => {
    expect((await send(change)).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromRole: 'USER', toRole: 'ADMIN', reason: '负责账号维护' }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'change.submit', targetId: 8 }), tx);
  });
  it('写审计失败时不返回提交成功', async () => {
    mocks.audit.mockRejectedValue(new Error('audit unavailable'));
    expect((await send(change)).status).toBe(500);
    await expect(mocks.transaction.mock.results[0].value).rejects.toThrow('audit unavailable');
  });
});
