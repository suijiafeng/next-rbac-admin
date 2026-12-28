import { PERMISSIONS, ROLE_PERMISSION_MAP } from '@/constants/permission';
import type { PermissionValue } from '@/constants/permission';

export type Role = 'USER' | 'ADMIN' | 'SUPER_ADMIN';

export function getPermissionsByRole(role: Role): PermissionValue[] {
  return ROLE_PERMISSION_MAP[role] ?? [];
}

export function hasPermission(role: Role, permission: PermissionValue): boolean {
  return getPermissionsByRole(role).includes(permission);
}

// 内置角色的默认值只用于初始化。授权时读取用户实际关联的角色和权限。
export const accessRoleSelect = {
  name: true,
  rolePermissions: { select: { permission: { select: { code: true } } } },
} as const;

export type StoredRole = {
  name: string;
  rolePermissions: { permission: { code: string } }[];
};

const known = new Set<string>(Object.values(PERMISSIONS));
// 旧版演示库曾给 ADMIN 写入角色编辑、系统设置等权限，不能在升级后自动开放。
const reserved = new Set<string>([
  PERMISSIONS.ROLE_CREATE, PERMISSIONS.ROLE_EDIT, PERMISSIONS.ROLE_DELETE,
  PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.SETTINGS_EDIT,
  PERMISSIONS.CHANGE_APPROVE, PERMISSIONS.TEMP_REVOKE, PERMISSIONS.EXAM_REVIEW,
]);

export function canAssignPermission(name: string, code: string): code is PermissionValue {
  if (!known.has(code)) return false;
  if (name === 'SUPER_ADMIN') return true;
  if (reserved.has(code)) return false;
  if (code === PERMISSIONS.ROLE_VIEW || code === PERMISSIONS.EXAM_AUTHOR || code === PERMISSIONS.TEMP_GRANT) {
    return name === 'ADMIN';
  }
  if (code === PERMISSIONS.EXAM_TAKE) return name !== 'ADMIN';
  return true;
}

export function configuredPermissions(role: StoredRole): PermissionValue[] {
  if (role.name === 'SUPER_ADMIN') return Object.values(PERMISSIONS);
  return role.rolePermissions
    .map(({ permission }) => permission.code)
    .filter((code): code is PermissionValue => canAssignPermission(role.name, code));
}
