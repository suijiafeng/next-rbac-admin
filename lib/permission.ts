import { getCurrentAdminUser } from '@/lib/admin-user';
import { Role } from '@/constants/permission';
import type { PermissionValue } from '@/constants/permission';

// 角色类型单一来源：复用 constants/permission.ts 的 Role 枚举
export { Role };

export { getPermissionsByRole, hasPermission } from '@/lib/permission-map';

export async function requireAdminUser() {
  const currentUser = await getCurrentAdminUser();

  if (!currentUser) {
    throw new Error('未登录');
  }

  return currentUser;
}

export async function requireRole(allowRoles: Role[]) {
  const currentUser = await requireAdminUser();

  if (!allowRoles.includes(currentUser.role as Role)) {
    throw new Error('无权限');
  }

  return currentUser;
}

/**
 * 获取当前登录用户的完整权限信息
 */
export async function getCurrentAdminAuth() {
  const currentUser = await requireAdminUser();
  const role = currentUser.role as Role;
  const { permissions } = currentUser;

  return {
    user: currentUser,
    role,
    permissions,
  };
}

/**
 * 服务端权限校验
 */
export async function requirePermission(permission: PermissionValue) {
  const authInfo = await getCurrentAdminAuth();

  if (!authInfo.permissions.includes(permission)) {
    throw new Error('无权限');
  }

  return authInfo;
}