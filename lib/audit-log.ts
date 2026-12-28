import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

export type AuditAction =
  | 'role.grant_admin'
  | 'role.revoke_admin'
  | 'user.create'
  | 'user.update'
  | 'role.permissions'
  | 'role.create'
  | 'role.update'
  | 'role.delete'
  | 'user.delete'
  | 'user.suspend'
  | 'user.unsuspend'
  | 'user.reset_password'
  | 'user.login'
  | 'user.password_change'
  | 'settings.update'
  // —— 权限治理事件 ——
  | 'change.submit'
  | 'change.approve'
  | 'change.reject'
  | 'change.withdraw'
  | 'temp.grant'
  | 'temp.revoke'
  | 'temp.expire'
  | 'audit.export'
  | 'exam.submit'
  | 'exam.withdraw'
  | 'exam.approve'
  | 'exam.reject'
  | 'goods.submit'
  | 'goods.approve'
  | 'goods.reject'
  | 'goods.shelf';

export interface AuditLogInput {
  actorId: number | null;
  actorUsername: string;
  action: AuditAction;
  targetType: 'user' | 'role' | 'settings' | 'exam' | 'goods' | 'audit';
  targetId?: string | number | null;
  targetLabel?: string | null;
  detail?: unknown;
}

export async function writeAuditLog(input: AuditLogInput, tx?: Prisma.TransactionClient) {
  try {
    await (tx ?? prisma).auditLog.create({
      data: {
        actorId: input.actorId,
        actorUsername: input.actorUsername,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId !== undefined && input.targetId !== null ? String(input.targetId) : null,
        targetLabel: input.targetLabel ?? null,
        detail: input.detail !== undefined ? JSON.stringify(input.detail) : null,
      },
    });
  } catch (error) {
    if (tx) throw error;
    console.error('writeAuditLog failed:', error);
  }
}
