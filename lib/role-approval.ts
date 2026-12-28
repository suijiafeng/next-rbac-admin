import { createHash } from 'node:crypto';
import { accessForRoles, accessRoleSelect, type StoredRole } from '@/lib/permission-map';
import { resolveRoleFromNames } from '@/lib/user-role';
import type { RolePermissions } from '@/lib/role-changes';

export const approvalRoleSelect = { ...accessRoleSelect, id: true };
type ApprovalRole = StoredRole & { id: number };

export interface ApprovalPreview {
  version: string;
  roles: RolePermissions;
  customRoles: string[];
}

export function approvalPreview(
  change: { id: number; targetUserId: number; targetUsername: string; fromRole: string; toRole: string },
  user: { username: string; userRoles: { role: ApprovalRole }[] },
  target: ApprovalRole,
): ApprovalPreview | undefined {
  const current = user.userRoles.map(({ role }) => role).sort((a, b) => a.id - b.id);
  if (user.username !== change.targetUsername || resolveRoleFromNames(current.map(r => r.name)) !== change.fromRole
    || target.name !== change.toRole || !['USER', 'ADMIN'].includes(target.name) || change.fromRole === target.name) return;

  // 对应审批写入规则。升为管理员保留自定义角色，降为普通用户清除自定义角色。
  const custom = current.filter(r => !['USER', 'ADMIN', 'SUPER_ADMIN'].includes(r.name.toUpperCase()));
  const after = target.name === 'ADMIN' ? [target, ...custom] : [target];
  const snapshot = [...current, target].map(r => [
    r.id, r.name, r.rolePermissions.map(p => p.permission.code).sort(),
  ]);
  const version = createHash('sha256').update(JSON.stringify([
    change.id, change.targetUserId, change.targetUsername, change.fromRole, change.toRole, snapshot,
  ])).digest('hex');
  return {
    version,
    roles: {
      [change.fromRole]: Array.from(accessForRoles(current).permissions),
      [change.toRole]: Array.from(accessForRoles(after).permissions),
    },
    customRoles: custom.map(r => r.name),
  };
}
