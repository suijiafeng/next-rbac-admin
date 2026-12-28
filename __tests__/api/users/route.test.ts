import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockRequirePermission,
  mockFindMany,
  mockCount,
  mockFindFirst,
  mockRoleFind,
  mockUserCreate,
  mockBcryptHash,
  mockWriteAuditLog,
} = vi.hoisted(() => ({
  mockRequirePermission: vi.fn(),
  mockFindMany: vi.fn(),
  mockCount: vi.fn(),
  mockFindFirst: vi.fn(),
  mockRoleFind: vi.fn(),
  mockUserCreate: vi.fn(),
  mockBcryptHash: vi.fn(),
  mockWriteAuditLog: vi.fn(),
}));

vi.mock('@/lib/permission', () => ({ requirePermission: mockRequirePermission }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work({ user: { create: mockUserCreate } }),
    user: { findMany: mockFindMany, count: mockCount, findFirst: mockFindFirst, create: mockUserCreate },
    role: { findUnique: mockRoleFind },
  },
}));
vi.mock('bcryptjs', () => ({ default: { hash: mockBcryptHash } }));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: mockWriteAuditLog }));

import { GET, POST } from '@/app/api/users/route';

const ACTOR = { id: 1, username: 'admin', role: 'ADMIN' };
const RAW_USER = {
  id: 2,
  username: 'alice',
  nickname: 'Alice',
  email: null,
  status: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  userRoles: [{ role: { name: 'USER' } }],
};

function makeGet(search = '') {
  return new Request(`http://localhost/api/users${search}`);
}
function makePost(body: object) {
  return new Request('http://localhost/api/users', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePermission.mockResolvedValue({ user: ACTOR, role: 'ADMIN', permissions: [] });
  mockFindMany.mockResolvedValue([RAW_USER]);
  mockCount.mockResolvedValue(1);
  mockFindFirst.mockResolvedValue(null);
  mockRoleFind.mockResolvedValue({ id: 10, name: 'USER' });
  mockBcryptHash.mockResolvedValue('hashed');
  mockUserCreate.mockResolvedValue(RAW_USER);
  mockWriteAuditLog.mockResolvedValue(undefined);
});

// ─── GET ──────────────────────────────────────────────────────────────────────

describe('GET /api/users', () => {
  it('无权限时返回 403', async () => {
    mockRequirePermission.mockRejectedValue(new Error('无权限'));
    const res = await GET(makeGet());
    expect(res.status).toBe(403);
  });

  it('成功返回用户列表和分页信息', async () => {
    const res = await GET(makeGet());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.code).toBe(0);
    expect(body.data.list).toHaveLength(1);
    expect(body.data.total).toBe(1);
    expect(body.data).toHaveProperty('page');
    expect(body.data).toHaveProperty('pageSize');
  });

  it('status 参数非法时返回 400', async () => {
    const res = await GET(makeGet('?status=9'));
    expect(res.status).toBe(400);
  });

  it('status=0 筛选禁用用户', async () => {
    await GET(makeGet('?status=0'));
    const where = mockFindMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ status: 0 });
  });

  it('username 参数传入 findMany where', async () => {
    await GET(makeGet('?username=alice'));
    const where = mockFindMany.mock.calls[0][0].where;
    expect(where.username?.contains).toBe('alice');
  });
});

// ─── POST ─────────────────────────────────────────────────────────────────────

describe('POST /api/users', () => {
  it('无权限时返回 403', async () => {
    mockRequirePermission.mockRejectedValue(new Error('无权限'));
    const res = await POST(makePost({ username: 'u', nickname: 'n' }));
    expect(res.status).toBe(403);
  });

  it('缺少用户名或昵称时返回 400', async () => {
    const res = await POST(makePost({ username: 'u' }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain('不能为空');
  });

  it('status 参数非法时返回 400', async () => {
    const res = await POST(makePost({ username: 'u', nickname: 'n', status: 9 }));
    expect(res.status).toBe(400);
  });

  it('用户名已存在时返回 400', async () => {
    mockFindFirst.mockResolvedValue({ id: 99 });
    const res = await POST(makePost({ username: 'alice', nickname: 'Alice' }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain('已存在');
  });

  it('角色不存在时返回 400', async () => {
    mockRoleFind.mockResolvedValue(null);
    const res = await POST(makePost({ username: 'u', nickname: 'n', role: 'GHOST' }));
    expect(res.status).toBe(400);
  });

  it('非超管尝试创建超管账号时返回 403', async () => {
    mockRoleFind.mockResolvedValue({ id: 1, name: 'SUPER_ADMIN' });
    const res = await POST(makePost({ username: 'u', nickname: 'n', role: 'SUPER_ADMIN' }));
    expect(res.status).toBe(403);
  });

  it('临时管理员只能创建普通账号，不能留下常驻管理员', async () => {
    mockRequirePermission.mockResolvedValue({ user: { ...ACTOR, temporaryAdmin: true } });
    mockRoleFind.mockResolvedValueOnce({ id: 2, name: 'ADMIN' });
    expect((await POST(makePost({ username: 'u', nickname: 'n', role: 'ADMIN' }))).status).toBe(403);
    expect(mockUserCreate).not.toHaveBeenCalled();
    expect((await POST(makePost({ username: 'u', nickname: 'n' }))).status).toBe(200);
  });

  it('常驻管理员仍能创建管理员账号', async () => {
    mockRequirePermission.mockResolvedValue({ user: { ...ACTOR, temporaryAdmin: false } });
    mockRoleFind.mockResolvedValue({ id: 2, name: 'ADMIN' });
    expect((await POST(makePost({ username: 'u', nickname: 'n', role: 'ADMIN' }))).status).toBe(200);
  });

  it('超管可以创建超管账号', async () => {
    mockRequirePermission.mockResolvedValue({ user: { ...ACTOR, role: 'SUPER_ADMIN' }, role: 'SUPER_ADMIN', permissions: [] });
    mockRoleFind.mockResolvedValue({ id: 1, name: 'SUPER_ADMIN' });
    mockUserCreate.mockResolvedValue({ ...RAW_USER, userRoles: [{ role: { name: 'SUPER_ADMIN' } }] });
    const res = await POST(makePost({ username: 'u', nickname: 'n', role: 'SUPER_ADMIN' }));
    expect(res.status).toBe(200);
  });

  it('无权限分配目标角色时优先返回 403，即使同时传入停用状态也不先返回 400', async () => {
    mockRoleFind.mockResolvedValueOnce({ id: 1, name: 'SUPER_ADMIN' });
    const nonSuperRes = await POST(makePost({ username: 'u1', nickname: 'n1', status: 0, role: 'SUPER_ADMIN' }));
    expect(nonSuperRes.status).toBe(403);

    mockRequirePermission.mockResolvedValueOnce({ user: { ...ACTOR, temporaryAdmin: true } });
    mockRoleFind.mockResolvedValueOnce({ id: 2, name: 'ADMIN' });
    const tempAdminRes = await POST(makePost({ username: 'u2', nickname: 'n2', status: 0, role: 'ADMIN' }));
    expect(tempAdminRes.status).toBe(403);
    expect(mockUserCreate).not.toHaveBeenCalled();
  });

  it('停用状态不能直接创建 ADMIN 或 SUPER_ADMIN 账号，但可创建停用的 USER 账号', async () => {
    mockRequirePermission.mockResolvedValue({ user: { ...ACTOR, role: 'SUPER_ADMIN' }, role: 'SUPER_ADMIN', permissions: [] });
    mockRoleFind.mockResolvedValueOnce({ id: 2, name: 'ADMIN' });
    const adminRes = await POST(makePost({ username: 'u1', nickname: 'n1', status: 0, role: 'ADMIN' }));
    expect(adminRes.status).toBe(400);
    expect((await adminRes.json()).message).toContain('停用');

    mockRoleFind.mockResolvedValueOnce({ id: 1, name: 'SUPER_ADMIN' });
    const superRes = await POST(makePost({ username: 'u2', nickname: 'n2', status: 0, role: 'SUPER_ADMIN' }));
    expect(superRes.status).toBe(400);
    expect(mockUserCreate).not.toHaveBeenCalled();
    expect(mockWriteAuditLog).not.toHaveBeenCalled();

    mockRoleFind.mockResolvedValueOnce({ id: 10, name: 'USER' });
    const userRes = await POST(makePost({ username: 'u3', nickname: 'n3', status: 0, role: 'USER' }));
    expect(userRes.status).toBe(200);
    expect(mockUserCreate).toHaveBeenCalledOnce();
  });

  it('成功创建用户并返回初始密码', async () => {
    const res = await POST(makePost({ username: 'newuser', nickname: 'New' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveProperty('initialPassword');
    expect(body.message).toContain('成功');
  });

  it('创建用户的审计写入失败时不返回初始密码', async () => {
    mockWriteAuditLog.mockRejectedValueOnce(new Error('audit unavailable'));
    const res = await POST(makePost({ username: 'newuser', nickname: 'New' }));
    expect(res.status).toBe(500);
    expect((await res.json()).data).toBeNull();
    expect(mockWriteAuditLog.mock.calls[0][1].user.create).toBe(mockUserCreate);
  });

  it('成功后写入审计日志', async () => {
    await POST(makePost({ username: 'newuser', nickname: 'New' }));
    expect(mockWriteAuditLog).toHaveBeenCalledOnce();
    expect(mockWriteAuditLog.mock.calls[0][0].action).toBe('user.create');
  });
});
