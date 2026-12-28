import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/change-requests/[id]/decision/route';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  changeRequest: { findUnique: vi.fn(), update: vi.fn() },
  role: { findUnique: vi.fn() },
  userRole: { deleteMany: vi.fn(), upsert: vi.fn() },
}));
vi.mock('@/lib/permission', () => ({ requirePermission: mocks.authorize }));
vi.mock('@/lib/prisma', () => ({ prisma: { ...mocks, $transaction: vi.fn() } }));
vi.mock('@/lib/audit-log', () => ({ writeAuditLog: vi.fn() }));

const pending = {
  id: 2, type: 'ASSIGN_ROLE', status: 'PENDING', targetUserId: 7,
  targetUsername: 'reader', fromRole: 'USER', toRole: 'ADMIN',
};
const send = (decision: unknown) => POST(new Request('http://localhost/api/change-requests/2/decision', {
  method: 'POST', body: JSON.stringify({ decision }),
}), { params: { id: '2' } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ user: { id: 1, username: 'reviewer' } });
  mocks.role.findUnique.mockResolvedValue({ id: 4 });
});

describe('角色审批', () => {
  it('审批降为普通用户时清理遗留自定义角色', async () => {
    mocks.changeRequest.findUnique.mockResolvedValue({ ...pending, fromRole: 'ADMIN', toRole: 'USER' });
    expect((await send('approve')).status).toBe(200);
    expect(mocks.userRole.deleteMany).toHaveBeenCalledWith({ where: { userId: 7, role: { name: { not: 'SUPER_ADMIN' } } } });
  });
});
