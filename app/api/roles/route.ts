import { NextResponse } from 'next/server';
import { formatRole, resolveValidPermissions, roleSelect } from '@/lib/role-permissions';
import { writeAuditLog } from '@/lib/audit-log';
import { prisma } from '@/lib/prisma';
import { requirePermission } from '@/lib/permission';
import { PERMISSIONS } from '@/constants/permission';
import { apiError, apiSuccess, handleApiError } from '@/lib/api-response';
import { summarizeRoleMemberships } from '@/lib/role-membership';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requirePermission(PERMISSIONS.ROLE_VIEW);

    const [roles, totalUsers, assignments] = await Promise.all([
      prisma.role.findMany({
        orderBy: { id: 'asc' },
        select: roleSelect,
      }),
      prisma.user.count(),
      prisma.userRole.findMany({
        select: {
          userId: true,
          user: { select: { username: true, nickname: true } },
          role: { select: { name: true } },
        },
      }),
    ]);

    const summary = summarizeRoleMemberships(
      totalUsers,
      assignments.map((row) => ({
        userId: row.userId,
        username: row.user.username,
        nickname: row.user.nickname,
        roleName: row.role.name,
      })),
    );

    return NextResponse.json({
      code: 0,
      data: roles.map(formatRole),
      message: 'success',
      summary,
    });
  } catch (error) {
    return handleApiError(error, '获取角色列表失败', 'GET /api/roles error');
  }
}

export async function POST(request: Request) {
  try {
    const { user: actor } = await requirePermission(PERMISSIONS.ROLE_CREATE);

    const body = await request.json();
    const { name, description, permissionIds } = body as {
      name: string;
      description?: string;
      permissionIds?: number[];
    };

    if (!name?.trim()) {
      return apiError('角色标识不能为空', 400);
    }

    const exists = await prisma.role.findUnique({ where: { name } });
    if (exists) return apiError('角色标识已存在', 400);

    if (['SUPER_ADMIN', 'ADMIN', 'USER'].includes(name.trim().toUpperCase())) {
      return apiError('系统角色名称不能重复使用', 400);
    }
    const assignedPermissions = permissionIds !== undefined
      ? await resolveValidPermissions(name, permissionIds)
      : [];
    if (assignedPermissions === null) {
      return apiError('包含不可分配的权限', 400);
    }

    const role = await prisma.$transaction(async tx => {
      const created = await tx.role.create({
        data: {
          name,
          description: description ?? null,
          rolePermissions: permissionIds?.length
            ? { create: permissionIds.map((pid) => ({ permissionId: pid })) }
            : undefined,
        },
        select: roleSelect,
      });
      await writeAuditLog({
        actorId: actor.id, actorUsername: actor.username, action: 'role.create',
        targetType: 'role', targetId: created.id, targetLabel: created.name,
        detail: {
          permissionIds: permissionIds ?? [],
          ...(assignedPermissions.length > 0
            ? {
                afterCount: assignedPermissions.length,
                addedPermissions: assignedPermissions.map(({ code, name: permName }) => ({ code, name: permName })),
              }
            : {}),
        },
      }, tx);
      return created;
    });

    return apiSuccess(formatRole(role), '创建成功');
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return apiError('角色标识已存在', 409);
    }
    return handleApiError(error, '创建角色失败', 'POST /api/roles error');
  }
}
