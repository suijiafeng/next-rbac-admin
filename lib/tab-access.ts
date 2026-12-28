import { Role, rolePageMap, PERMISSIONS, type PermissionValue } from '@/constants/permission';

/** 旧版标签存在这个全局键里，换账号登录会把上一位用户的标签带过来。 */
export const LEGACY_TABS_STORAGE_KEY = 'next-admin-tabs';

export function tabsStorageKey(userId: number): string {
  return `${LEGACY_TABS_STORAGE_KEY}:${userId}`;
}

const permissionForPage: Record<string, PermissionValue> = {
  '/approvals': PERMISSIONS.CHANGE_VIEW,
  '/temp-grants': PERMISSIONS.TEMP_VIEW,
  '/exam-take': PERMISSIONS.EXAM_TAKE,
  '/exam-result': PERMISSIONS.EXAM_TAKE,
  '/exam-stats': PERMISSIONS.EXAM_STATS,
  '/goods-entry': PERMISSIONS.GOODS_SUBMIT,
  '/goods-listing': PERMISSIONS.GOODS_SUBMIT,
  '/goods-review': PERMISSIONS.GOODS_REVIEW,
  '/ops': PERMISSIONS.OPS_VIEW,
};

export function canRoleOpenTab(role: string, tabKey: string, permissions?: PermissionValue[]): boolean {
  if (tabKey === '/feedback') return role === Role.USER || role === Role.ADMIN;
  if (['/exam-take', '/exam-result'].includes(tabKey) && role !== Role.USER) return false;
  if (permissions) {
    if (tabKey === '/users') {
      return permissions.includes(PERMISSIONS.USER_VIEW) && (role !== Role.USER ||
        [PERMISSIONS.USER_CREATE, PERMISSIONS.USER_EDIT, PERMISSIONS.USER_DELETE].some(p => permissions.includes(p)));
    }
    if (tabKey === '/exams') {
      const exam = role === Role.ADMIN ? PERMISSIONS.EXAM_AUTHOR : role === Role.USER ? PERMISSIONS.EXAM_TAKE : PERMISSIONS.EXAM_REVIEW;
      return permissions.includes(exam);
    }
    if (permissionForPage[tabKey]) return permissions.includes(permissionForPage[tabKey]);
  }
  if (tabKey === '/dashboard') return true;
  const pages = rolePageMap[role as Role] as readonly string[] | undefined;
  if (!pages) return false;
  if (pages.includes('*')) return true;
  return pages.includes(tabKey);
}

export function filterTabsForRole<T extends { key: string }>(tabs: T[], role: string, permissions?: PermissionValue[]): T[] {
  return tabs.filter((tab) => canRoleOpenTab(role, tab.key, permissions));
}
