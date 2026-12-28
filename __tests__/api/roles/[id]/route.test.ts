import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRequirePermission, mockFindUnique, mockUpdate, mockDelete, mockTransaction, mockPermissionFindMany } = vi.hoisted(() => ({
  mockRequirePermission: vi.fn(),
  mockFindUnique: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
  mockTransaction: vi.fn(),
  mockPermissionFindMany: vi.fn(),
}));

vi.mock('@/lib/permission', () => ({ requirePermission: mockRequirePermission }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    role: { findUnique: mockFindUnique, update: mockUpdate, delete: mockDelete },
    permission: { findMany: mockPermissionFindMany },
    $transaction: mockTransaction,
  },
}));

import { PUT, DELETE } from '@/app/api/roles/[id]/route';

const MOCK_ROLE = {
  id: 2,
  name: 'CUSTOM',
  description: '自定义',
  createdAt: new Date(),
  updatedAt: new Date(),
  rolePermissions: [],
  _count: { userRoles: 0 },
};

const tx = {
  role: { findUnique: mockFindUnique, findUniqueOrThrow: mockFindUnique, updateMany: mockUpdate, deleteMany: mockDelete },
  rolePermission: { deleteMany: vi.fn(), createMany: vi.fn() },
  auditLog: { create: vi.fn() },
};

function makeParams(id: string) {
  return Promise.resolve({ id });
}

function makePutRequest(body: unknown) {
  return new Request('http://localhost/api/roles/2', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockTransaction.mockImplementation(work => work(tx));
  mockUpdate.mockResolvedValue({ count: 1 });
  mockDelete.mockResolvedValue({ count: 1 });
});

describe('PUT /api/roles/[id]', () => {
  it('成功更新角色', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique
      .mockResolvedValueOnce(MOCK_ROLE)
      .mockResolvedValueOnce({ ...MOCK_ROLE, description: '新描述' });

    const res = await PUT(makePutRequest({ description: '新描述' }), { params: makeParams('2') });
    const body = await res.json();
    expect(body.code).toBe(0);
    expect(body.message).toBe('更新成功');
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'role.update' }) });
  });

  it('ID 非法时返回 400', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    const res = await PUT(makePutRequest({}), { params: makeParams('abc') });
    expect(res.status).toBe(400);
  });

  it('角色不存在时返回 404', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValueOnce(null);
    const res = await PUT(makePutRequest({ description: 'x' }), { params: makeParams('99') });
    expect(res.status).toBe(404);
  });

  it('清空权限和审计共用事务，写审计失败时不能返回成功', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue(MOCK_ROLE);
    tx.auditLog.create.mockRejectedValueOnce(new Error('audit unavailable'));
    const res = await PUT(makePutRequest({ permissionIds: [], updatedAt: MOCK_ROLE.updatedAt }), { params: makeParams('2') });
    expect(res.status).toBe(500);
    expect(tx.rolePermission.deleteMany).toHaveBeenCalled();
    await expect(mockTransaction.mock.results[0].value).rejects.toThrow('audit unavailable');
  });

  it.each([undefined, '2000-01-01T00:00:00.000Z'])('缺少版本或版本过期时不覆盖权限 %s', async updatedAt => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue(MOCK_ROLE);
    const res = await PUT(makePutRequest({ permissionIds: [], updatedAt }), { params: makeParams('2') });
    expect(res.status).toBe(409);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('读取后若其他请求抢先提交，不清除权限或写入审计', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue(MOCK_ROLE);
    mockUpdate.mockResolvedValueOnce({ count: 0 });
    const res = await PUT(makePutRequest({ permissionIds: [], updatedAt: MOCK_ROLE.updatedAt }), { params: makeParams('2') });
    expect(res.status).toBe(409);
    expect(mockUpdate.mock.calls[0][0].where).toEqual({ id: 2, updatedAt: MOCK_ROLE.updatedAt });
    expect(mockUpdate.mock.calls[0][0].data.updatedAt.getTime()).toBeGreaterThan(MOCK_ROLE.updatedAt.getTime());
    expect(tx.rolePermission.deleteMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('修改 SUPER_ADMIN 权限时返回 403', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValueOnce({ ...MOCK_ROLE, name: 'SUPER_ADMIN' });
    const res = await PUT(makePutRequest({ permissionIds: [1, 2] }), { params: makeParams('1') });
    expect(res.status).toBe(403);
  });

  it('修改权限时审计日志记录增减明细和前后数量', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'super' } });
    const existingRole = {
      ...MOCK_ROLE,
      rolePermissions: [
        { permission: { id: 1, code: 'user:view', name: '查看用户' } },
        { permission: { id: 2, code: 'goods:submit', name: '录入与提交货品' } },
      ],
    };
    mockFindUnique
      .mockResolvedValueOnce(existingRole)
      .mockResolvedValueOnce({
        ...MOCK_ROLE,
        rolePermissions: [
          { permission: { id: 1, code: 'user:view', name: '查看用户' } },
          { permission: { id: 3, code: 'user:edit', name: '编辑用户' } },
        ],
      });
    mockPermissionFindMany.mockResolvedValueOnce([
      { id: 1, code: 'user:view', name: '查看用户' },
      { id: 3, code: 'user:edit', name: '编辑用户' },
    ]);

    const res = await PUT(
      makePutRequest({ permissionIds: [1, 3], updatedAt: MOCK_ROLE.updatedAt.toISOString() }),
      { params: makeParams('2') },
    );
    expect(res.status).toBe(200);
    expect(tx.rolePermission.createMany).toHaveBeenCalledWith({
      data: [{ roleId: 2, permissionId: 1 }, { roleId: 2, permissionId: 3 }],
    });
    const auditPayload = tx.auditLog.create.mock.calls[0][0].data;
    expect(auditPayload.action).toBe('role.permissions');
    expect(JSON.parse(auditPayload.detail)).toMatchObject({
      permissionIds: [1, 3],
      beforeCount: 2,
      afterCount: 2,
      addedPermissions: [{ code: 'user:edit', name: '编辑用户' }],
      removedPermissions: [{ code: 'goods:submit', name: '录入与提交货品' }],
    });
  });

  it('无权限时返回 403', async () => {
    mockRequirePermission.mockRejectedValue(new Error('无权限'));
    const res = await PUT(makePutRequest({}), { params: makeParams('2') });
    expect(res.status).toBe(403);
  });
});

describe('DELETE /api/roles/[id]', () => {
  it('成功删除角色', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue({ ...MOCK_ROLE, _count: { userRoles: 0 } });

    const res = await DELETE(new Request('http://localhost'), { params: makeParams('2') });
    const body = await res.json();
    expect(body.code).toBe(0);
    expect(body.message).toBe('删除成功');
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'role.delete', targetId: '2' }) });
  });

  it('ID 非法时返回 400', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    const res = await DELETE(new Request('http://localhost'), { params: makeParams('-1') });
    expect(res.status).toBe(400);
  });

  it('角色不存在时返回 404', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue(null);
    const res = await DELETE(new Request('http://localhost'), { params: makeParams('99') });
    expect(res.status).toBe(404);
  });

  it.each(['SUPER_ADMIN', 'ADMIN', 'USER'])('内置角色 %s 即使没有成员也不能删除', async name => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue({ ...MOCK_ROLE, name });
    const res = await DELETE(new Request('http://localhost'), { params: makeParams('1') });
    expect(res.status).toBe(403);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('角色下有用户时不能删除', async () => {
    mockRequirePermission.mockResolvedValue({ user: { id: 1, username: 'admin' } });
    mockFindUnique.mockResolvedValue({ ...MOCK_ROLE, _count: { userRoles: 2 } });
    const res = await DELETE(new Request('http://localhost'), { params: makeParams('2') });
    expect(res.status).toBe(400);
  });

  it('无权限时返回 403', async () => {
    mockRequirePermission.mockRejectedValue(new Error('无权限'));
    const res = await DELETE(new Request('http://localhost'), { params: makeParams('2') });
    expect(res.status).toBe(403);
  });
});
