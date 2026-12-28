import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTION_META,
  AUDIT_TIME_ZONE,
  actionsForRiskLevel,
  escapeCsvCell,
  formatAuditLogsCsv,
  getActionLabel,
  getActionRisk,
  intersectRiskWhere,
  parseAuditDetail,
  parseAuditLogFilters,
} from '@/lib/audit-meta';
import type { AuditAction } from '@/lib/audit-log';

describe('audit-meta 元数据完整性与风险映射', () => {
  it('覆盖全部 AuditAction，无遗漏未分级动作', () => {
    const expectedActions: AuditAction[] = [
      'role.grant_admin',
      'role.revoke_admin',
      'user.create',
      'user.update',
      'role.permissions',
      'role.create',
      'role.update',
      'role.delete',
      'user.delete',
      'user.suspend',
      'user.unsuspend',
      'user.reset_password',
      'user.login',
      'user.password_change',
      'settings.update',
      'change.submit',
      'change.approve',
      'change.reject',
      'change.withdraw',
      'temp.grant',
      'temp.revoke',
      'temp.expire',
      'audit.export',
      'exam.submit',
      'exam.withdraw',
      'exam.approve',
      'exam.reject',
      'goods.submit',
      'goods.approve',
      'goods.reject',
      'goods.shelf',
    ];
    for (const action of expectedActions) {
      expect(AUDIT_ACTION_META[action]).toBeDefined();
      expect(getActionLabel(action)).not.toBe(action);
      expect(getActionRisk(action)).not.toBe('unknown');
    }
    expect(actionsForRiskLevel('high')).toContain('role.permissions');
    expect(actionsForRiskLevel('high')).toContain('change.approve');
    expect(actionsForRiskLevel('medium')).toContain('audit.export');
    expect(actionsForRiskLevel('low')).toContain('change.withdraw');
  });
});

describe('parseAuditLogFilters 多维筛选与严格日期校验', () => {
  it('解析对象类型、风险等级、关键字与 Asia/Shanghai 日期边界', () => {
    const params = new URLSearchParams({
      targetType: 'role',
      riskLevel: 'high',
      actorUsername: 'super',
      keyword: 'ADMIN',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
    });
    const result = parseAuditLogFilters(params);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.baseWhere).toMatchObject({
      targetType: 'role',
      actorUsername: { contains: 'super', mode: 'insensitive' },
      OR: expect.arrayContaining([
        { targetLabel: { contains: 'ADMIN', mode: 'insensitive' } },
        { detail: { contains: 'ADMIN', mode: 'insensitive' } },
      ]),
    });
    expect(result.where.action).toEqual({ in: actionsForRiskLevel('high') });
    expect(result.baseWhere.action).toBeUndefined();

    const range = result.baseWhere.createdAt as { gte: Date; lte: Date };
    expect(range.gte.toISOString()).toBe('2026-05-31T16:00:00.000Z');
    expect(range.lte.toISOString()).toBe('2026-06-30T15:59:59.999Z');
  });

  it('带明确时区的 ISO 时间戳精确保留时刻，不改写小时且拦截同日倒序', () => {
    const valid = parseAuditLogFilters(new URLSearchParams({
      startDate: '2026-06-15T09:30:00+08:00',
      endDate: '2026-06-15T18:45:30+08:00',
    }));
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    const range = valid.baseWhere.createdAt as { gte: Date; lte: Date };
    expect(range.gte.toISOString()).toBe('2026-06-15T01:30:00.000Z');
    expect(range.lte.toISOString()).toBe('2026-06-15T10:45:30.000Z');

    const reversed = parseAuditLogFilters(new URLSearchParams({
      startDate: '2026-06-15T12:00:00+08:00',
      endDate: '2026-06-15T11:00:00+08:00',
    }));
    expect(reversed).toEqual({ ok: false, error: '开始日期不能晚于结束日期' });
  });

  it('同时传入冲突的 action 与 riskLevel 时产生空交集', () => {
    const result = parseAuditLogFilters(new URLSearchParams({
      action: 'user.login',
      riskLevel: 'high',
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.where.action).toEqual({ in: [] });
    expect(intersectRiskWhere(result.baseWhere, 'high')).toBeNull();
    expect(intersectRiskWhere(result.baseWhere, 'low')).toEqual({ action: 'user.login' });
  });

  it.each([
    ['targetType=invalid', '对象类型参数不合法'],
    ['riskLevel=critical', '风险等级参数不合法'],
    ['startDate=2026-02-31', '开始日期格式不合法'],
    ['startDate=2026-02-29', '开始日期格式不合法'],
    ['startDate=2026-2-30', '开始日期格式不合法'],
    ['startDate=12345', '开始日期格式不合法'],
    ['startDate=1969-12-31', '开始日期格式不合法'],
    ['startDate=2026-06-01T10:00:00', '开始日期格式不合法'],
    ['startDate=2026-06-01T25:00:00Z', '开始日期格式不合法'],
    ['startDate=9999-12-31T23:59:59.999-08:00', '开始日期格式不合法'],
    ['startDate=1970-01-01T00:00:00%2B08:00', '开始日期格式不合法'],
    ['endDate=not-a-date', '结束日期格式不合法'],
    ['endDate=9999-12-31T23:59:59.999-08:00', '结束日期格式不合法'],
    ['endDate=2026-04-31T00:00:00Z', '结束日期格式不合法'],
    ['startDate=2026-06-15&endDate=2026-06-01', '开始日期不能晚于结束日期'],
  ])('拒绝非法或宽松筛选参数 %s', (query, expectedError) => {
    const result = parseAuditLogFilters(new URLSearchParams(query));
    expect(result).toEqual({ ok: false, error: expectedError });
  });

  it('允许未跨 4 位 UTC 年份的 9999 年末时间戳', () => {
    const result = parseAuditLogFilters(new URLSearchParams({
      endDate: '9999-12-31T15:59:59.999Z',
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.baseWhere.createdAt as { lte: Date }).lte.getUTCFullYear()).toBe(9999);
  });
});

describe('parseAuditDetail 结构化、状态流转与权限 Diff 解析', () => {
  it('解析角色权限变更的新增、移除明细与数量变化', () => {
    const raw = JSON.stringify({
      permissionIds: [1, 3],
      description: '运营角色',
      beforeCount: 2,
      afterCount: 2,
      addedPermissions: [{ code: 'goods:review', name: '审核货品' }],
      removedPermissions: [{ code: 'user:delete', name: '删除用户' }],
    });
    const parsed = parseAuditDetail('role.permissions', raw);
    expect(parsed.summary).toBe('权限 +1 项 / -1 项');
    expect(parsed.permissionDiff).toEqual({
      added: [{ code: 'goods:review', name: '审核货品' }],
      removed: [{ code: 'user:delete', name: '删除用户' }],
      beforeCount: 2,
      afterCount: 2,
    });
    expect(parsed.fields).toEqual([{ label: '角色描述', value: '运营角色' }]);
  });

  it('解析审批通过的角色变更、自定义角色及权限差异', () => {
    const raw = JSON.stringify({
      from: 'USER',
      to: 'ADMIN',
      changeRequestId: 12,
      reason: '负责日常运营',
      customRoles: ['operator'],
      beforeCount: 2,
      afterCount: 4,
      addedPermissions: [{ code: 'user:edit', name: '编辑用户' }],
      removedPermissions: [{ code: 'exam:take', name: '参加考试' }],
    });
    const parsed = parseAuditDetail('change.approve', raw);
    expect(parsed.summary).toBe('普通用户 → 管理员 · 权限 +1 项 / -1 项');
    expect(parsed.roleChange).toEqual({
      from: 'USER',
      to: 'ADMIN',
      customRoles: ['operator'],
      changeRequestId: 12,
    });
    expect(parsed.statusTransition).toBeUndefined();
    expect(parsed.fields).toContainEqual({ label: '说明 / 理由', value: '负责日常运营' });
  });

  it('exam.* 审计解析为试卷状态流转而非角色变更', () => {
    const submit = parseAuditDetail(
      'exam.submit',
      JSON.stringify({ from: 'DRAFT', to: 'PENDING', dataSource: '演示数据' }),
    );
    expect(submit.roleChange).toBeUndefined();
    expect(submit.statusTransition).toEqual({
      title: '试卷状态流转',
      from: 'DRAFT',
      to: 'PENDING',
      fromLabel: '草稿',
      toLabel: '待审批',
    });
    expect(submit.summary).toBe('草稿 → 待审批');
    expect(submit.fields).toEqual([{ label: '数据来源', value: '演示数据' }]);

    const approve = parseAuditDetail(
      'exam.approve',
      JSON.stringify({ from: 'PENDING', to: 'APPROVED' }),
    );
    expect(approve.roleChange).toBeUndefined();
    expect(approve.summary).toBe('待审批 → 已发布');
  });

  it('兼容临时授权、登录 IP、空权限新建角色、审计导出中文筛选与非法 JSON', () => {
    const temp = parseAuditDetail(
      'temp.grant',
      JSON.stringify({ grantedRole: 'ADMIN', hours: 4, businessHoursOnly: true }),
    );
    expect(temp.summary).toBe('管理员 4 小时 · 仅工作时间');

    const login = parseAuditDetail('user.login', JSON.stringify({ ip: '10.0.0.1' }));
    expect(login.fields).toContainEqual({ label: '登录 IP', value: '10.0.0.1' });

    const createdEmpty = parseAuditDetail('role.create', JSON.stringify({ permissionIds: [] }));
    expect(createdEmpty.summary).toBe('暂未分配权限');
    expect(createdEmpty.fields).toContainEqual({ label: '权限 ID 列表', value: '无（暂未分配权限）' });

    const exported = parseAuditDetail(
      'audit.export',
      JSON.stringify({
        exported: 25,
        total: 25,
        truncated: false,
        filters: { riskLevel: 'high', targetType: 'role', action: 'role.permissions' },
      }),
    );
    expect(exported.summary).toBe('导出 25 / 25 条');
    expect(exported.fields).toContainEqual({
      label: '筛选条件',
      value: '风险等级：高风险 · 对象类型：角色 · 动作：调整角色权限',
    });

    const legacy = parseAuditDetail('role.permissions', JSON.stringify({ permissionIds: [1, 2, 3] }));
    expect(legacy.summary).toBe('已配置 3 项权限');

    const broken = parseAuditDetail('user.update', '{invalid-json');
    expect(broken.summary).toBe('{invalid-json');
  });
});

describe('CSV 安全转义与统一时区序列化', () => {
  it('中和公式注入前缀并正确处理逗号、引号和换行', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-2*3')).toBe("'-2*3");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('\t=1')).toBe("'\t=1");
    expect(escapeCsvCell('  =HYPERLINK("http://evil")')).toBe(`"'  =HYPERLINK(""http://evil"")"`);
    expect(escapeCsvCell('a,b\nc')).toBe('"a,b\nc"');
  });

  it('生成带 UTF-8 BOM 且统一按 Asia/Shanghai 格式化时间的 CSV', () => {
    const csv = formatAuditLogsCsv([
      {
        id: 1,
        createdAt: new Date('2026-06-01T10:00:00Z'),
        actorUsername: 'super_admin',
        action: 'change.withdraw',
        targetType: 'user',
        targetId: '7',
        targetLabel: '=malicious',
        detail: JSON.stringify({ from: 'USER', to: 'ADMIN', reason: '误操作' }),
      },
    ], AUDIT_TIME_ZONE);
    expect(csv.startsWith('\uFEFFID,时间,操作人,动作,风险等级,对象类型,对象,摘要,详情\n')).toBe(true);
    expect(csv).toContain('18:00:00');
    expect(csv).toContain('撤回变更');
    expect(csv).toContain("'=malicious");
    expect(csv).toContain('普通用户 → 管理员');
  });
});
