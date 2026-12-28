import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { canAssignPermission } from '@/lib/permission-map';
import { permissionNames } from '@/lib/role-changes';
import type { PermissionValue } from '@/constants/permission';

export interface PermissionSnapshot {
  id: number;
  code: string;
  name: string;
}

export interface PermissionDiff {
  added: Array<{ code: string; name: string }>;
  removed: Array<{ code: string; name: string }>;
  beforeCount: number;
  afterCount: number;
}

export const roleSelect = {
  id: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  rolePermissions: {
    select: { permission: { select: { id: true, code: true, name: true } } },
  },
  _count: { select: { userRoles: true } },
} as const;

export function formatRole({ rolePermissions, _count, ...role }: Prisma.RoleGetPayload<{ select: typeof roleSelect }>) {
  return {
    ...role,
    userCount: _count.userRoles,
    permissions: rolePermissions.map(rp => rp.permission).filter(p => canAssignPermission(role.name, p.code)),
  };
}

export async function resolveValidPermissions(role: string, ids: unknown): Promise<PermissionSnapshot[] | null> {
  if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) return null;
  if (!ids.length) return [];
  const permissions = await prisma.permission.findMany({
    where: { id: { in: ids } },
    select: { id: true, code: true, name: true },
  });
  if (permissions.length !== ids.length || !permissions.every(p => canAssignPermission(role, p.code))) {
    return null;
  }
  return permissions.sort((a, b) => a.code.localeCompare(b.code));
}

export async function validPermissionIds(role: string, ids: unknown) {
  return (await resolveValidPermissions(role, ids)) !== null;
}

export function diffPermissions(
  before: Array<{ code: string; name?: string }>,
  after: Array<{ code: string; name?: string }>,
): PermissionDiff {
  const beforeMap = new Map<string, string>();
  for (const item of before) {
    beforeMap.set(item.code, item.name || permissionNames[item.code as PermissionValue] || item.code);
  }
  const afterMap = new Map<string, string>();
  for (const item of after) {
    afterMap.set(item.code, item.name || permissionNames[item.code as PermissionValue] || item.code);
  }

  const added = Array.from(afterMap.entries())
    .filter(([code]) => !beforeMap.has(code))
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.code.localeCompare(b.code));

  const removed = Array.from(beforeMap.entries())
    .filter(([code]) => !afterMap.has(code))
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.code.localeCompare(b.code));

  return {
    added,
    removed,
    beforeCount: beforeMap.size,
    afterCount: afterMap.size,
  };
}
