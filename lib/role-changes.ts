import { PERMISSIONS, type PermissionValue } from '@/constants/permission';

export const permissionNames: Record<PermissionValue, string> = {
  [PERMISSIONS.USER_VIEW]: '查看用户',
  [PERMISSIONS.USER_CREATE]: '创建用户',
  [PERMISSIONS.USER_EDIT]: '编辑用户',
  [PERMISSIONS.USER_DELETE]: '删除用户',
  [PERMISSIONS.SETTINGS_VIEW]: '查看设置',
  [PERMISSIONS.SETTINGS_EDIT]: '修改设置',
  [PERMISSIONS.ROLE_VIEW]: '查看角色',
  [PERMISSIONS.ROLE_CREATE]: '创建角色',
  [PERMISSIONS.ROLE_EDIT]: '编辑角色',
  [PERMISSIONS.ROLE_DELETE]: '删除角色',
  [PERMISSIONS.CHANGE_VIEW]: '查看角色申请',
  [PERMISSIONS.CHANGE_SUBMIT]: '发起角色变更',
  [PERMISSIONS.CHANGE_APPROVE]: '审批角色变更',
  [PERMISSIONS.TEMP_VIEW]: '查看临时授权',
  [PERMISSIONS.TEMP_GRANT]: '授予临时权限',
  [PERMISSIONS.TEMP_REVOKE]: '收回临时权限',
  [PERMISSIONS.EXAM_TAKE]: '参加考试',
  [PERMISSIONS.EXAM_AUTHOR]: '出题',
  [PERMISSIONS.EXAM_REVIEW]: '审核试卷',
  [PERMISSIONS.EXAM_STATS]: '查看成绩看板',
  [PERMISSIONS.GOODS_SUBMIT]: '录入与提交货品',
  [PERMISSIONS.GOODS_REVIEW]: '审核货品',
  [PERMISSIONS.OPS_VIEW]: '查看运营看板',
};

export type RolePermissions = Record<string, PermissionValue[]>;

export function roleChanges(from: string, to: string, roles: RolePermissions) {
  const before = roles[from] ?? [];
  const after = roles[to] ?? [];
  return {
    added: after.filter((permission) => !before.includes(permission)).map((key) => permissionNames[key]),
    removed: before.filter((permission) => !after.includes(permission)).map((key) => permissionNames[key]),
  };
}
