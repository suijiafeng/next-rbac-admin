import { prisma } from '@/lib/prisma';
import { writeAuditLog } from '@/lib/audit-log';

type Reclaim = { source: 'expiry'; cutoff: Date } | { source: 'manual'; actor: { id: number; username: string } };

export async function reclaimGrant(id: number, request: Reclaim) {
  return prisma.$transaction(async tx => {
    const grant = await tx.tempGrant.findUnique({ where: { id } });
    if (!grant) return 'missing';
    if (grant.status !== 'ACTIVE') return 'ended';

    // 列表刷新、定时任务和手动回收可能命中同一条记录。只有首次结束授权的请求能移除角色。
    const actor = request.source === 'manual' ? request.actor : null;
    const changed = await tx.tempGrant.updateMany({
      where: {
        id, status: 'ACTIVE',
        ...(request.source === 'expiry' ? { expiresAt: { lt: request.cutoff } } : {}),
      },
      data: {
        status: actor ? 'REVOKED' : 'EXPIRED',
        revokedAt: new Date(),
        revokedByUsername: actor?.username ?? null,
      },
    });
    if (changed.count !== 1) return 'ended';

    const other = await tx.tempGrant.findFirst({
      where: { userId: grant.userId, grantedRole: grant.grantedRole, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!other) {
      await tx.userRole.deleteMany({
        where: { userId: grant.userId, role: { name: grant.grantedRole } },
      });
    }
    await writeAuditLog({
      actorId: actor?.id ?? null,
      actorUsername: actor?.username ?? 'system',
      action: actor ? 'temp.revoke' : 'temp.expire',
      targetType: 'user',
      targetId: grant.userId,
      targetLabel: grant.username,
      detail: { grantId: grant.id, grantedRole: grant.grantedRole, expiresAt: grant.expiresAt },
    }, tx);
    return 'reclaimed';
  }, { isolationLevel: 'Serializable' });
}

export async function expireDueGrants(): Promise<number> {
  const cutoff = new Date();
  let expired = 0;
  let lastId = 0;
  const batchSize = 100;
  while (true) {
    const due = await prisma.tempGrant.findMany({
      where: { id: { gt: lastId }, status: 'ACTIVE', expiresAt: { lt: cutoff } },
      select: { id: true }, orderBy: { id: 'asc' }, take: batchSize,
    });
    for (const grant of due) {
      const request = { source: 'expiry' as const, cutoff };
      let result;
      try {
        result = await reclaimGrant(grant.id, request);
      } catch (error) {
        if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2034') throw error;
        // 同一授权可能刚被另一个处理者提交。重新读取一次，再次冲突则向调用方报告失败。
        result = await reclaimGrant(grant.id, request);
      }
      if (result === 'reclaimed') expired++;
      lastId = grant.id;
    }
    if (due.length < batchSize) return expired;
  }
}
