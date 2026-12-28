/**
 * 审计日志元数据、多维筛选构造、CSV 安全导出与详情结构化解析（纯函数，无服务端依赖）。
 * 服务端路由与客户端界面共享同一份定义，避免动作文案、风险分级与转义逻辑漂移。
 */

import type { AuditAction } from '@/lib/audit-log';
import { formatDateTimeInZone } from '@/lib/format';
import { roleLabel } from '@/lib/governance';
import { permissionNames } from '@/lib/role-changes';
import type { PermissionValue } from '@/constants/permission';

export type AuditRiskLevel = 'high' | 'medium' | 'low';
export type AuditTargetType = 'user' | 'role' | 'settings' | 'exam' | 'goods' | 'audit';

export const AUDIT_EXPORT_LIMIT = 2000;
export const AUDIT_TIME_ZONE = 'Asia/Shanghai';
const AUDIT_TZ_OFFSET = '+08:00';
const MIN_AUDIT_YEAR = 1970;
const MAX_AUDIT_YEAR = 9999;

export interface AuditActionMeta {
  label: string;
  risk: AuditRiskLevel;
  color: string;
}

export const AUDIT_ACTION_META: Record<AuditAction, AuditActionMeta> = {
  'user.create': { label: '新增用户', risk: 'low', color: 'cyan' },
  'user.update': { label: '编辑用户', risk: 'low', color: 'cyan' },
  'user.delete': { label: '删除用户', risk: 'high', color: 'red' },
  'user.suspend': { label: '暂停用户', risk: 'medium', color: 'warning' },
  'user.unsuspend': { label: '启用用户', risk: 'low', color: 'success' },
  'user.reset_password': { label: '重置密码', risk: 'medium', color: 'purple' },
  'user.password_change': { label: '修改密码', risk: 'low', color: 'gold' },
  'user.login': { label: '用户登录', risk: 'low', color: 'green' },
  'role.grant_admin': { label: '授予管理员', risk: 'high', color: 'blue' },
  'role.revoke_admin': { label: '撤销管理员', risk: 'medium', color: 'orange' },
  'role.permissions': { label: '调整角色权限', risk: 'high', color: 'cyan' },
  'role.create': { label: '创建角色', risk: 'medium', color: 'cyan' },
  'role.update': { label: '编辑角色', risk: 'low', color: 'cyan' },
  'role.delete': { label: '删除角色', risk: 'high', color: 'red' },
  'settings.update': { label: '修改设置', risk: 'medium', color: 'geekblue' },
  'change.submit': { label: '发起变更', risk: 'low', color: 'blue' },
  'change.approve': { label: '审批通过', risk: 'high', color: 'green' },
  'change.reject': { label: '审批驳回', risk: 'low', color: 'red' },
  'change.withdraw': { label: '撤回变更', risk: 'low', color: 'default' },
  'temp.grant': { label: '临时授权', risk: 'medium', color: 'geekblue' },
  'temp.revoke': { label: '回收授权', risk: 'low', color: 'orange' },
  'temp.expire': { label: '到期回收', risk: 'low', color: 'default' },
  'audit.export': { label: '导出审计日志', risk: 'medium', color: 'geekblue' },
  'exam.submit': { label: '提交试卷审批', risk: 'medium', color: 'blue' },
  'exam.withdraw': { label: '撤回试卷', risk: 'low', color: 'orange' },
  'exam.approve': { label: '试卷通过', risk: 'medium', color: 'green' },
  'exam.reject': { label: '试卷驳回', risk: 'medium', color: 'red' },
  'goods.submit': { label: '提交货品', risk: 'low', color: 'blue' },
  'goods.approve': { label: '货品审核通过', risk: 'low', color: 'green' },
  'goods.reject': { label: '货品审核驳回', risk: 'low', color: 'red' },
  'goods.shelf': { label: '调整货品上架状态', risk: 'low', color: 'cyan' },
};

export const AUDIT_TARGET_TYPE_META: Record<AuditTargetType, { label: string }> = {
  user: { label: '用户' },
  role: { label: '角色' },
  settings: { label: '系统设置' },
  exam: { label: '试卷' },
  goods: { label: '货品' },
  audit: { label: '审计日志' },
};

export const AUDIT_RISK_LABELS: Record<AuditRiskLevel | 'unknown', string> = {
  high: '高',
  medium: '中',
  low: '低',
  unknown: '未知',
};

export const AUDIT_RISK_SCORES: Record<AuditRiskLevel | 'unknown', number> = {
  high: 100,
  medium: 60,
  low: 20,
  unknown: 0,
};

export const EXAM_STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  PENDING: '待审批',
  APPROVED: '已发布',
  REJECTED: '已驳回',
};

export function examStatusLabel(status: string): string {
  return EXAM_STATUS_LABELS[status] ?? status;
}

const VALID_RISK_LEVELS = new Set<string>(['high', 'medium', 'low']);
const VALID_TARGET_TYPES = new Set<string>(Object.keys(AUDIT_TARGET_TYPE_META));

export function isValidRiskLevel(value: string): value is AuditRiskLevel {
  return VALID_RISK_LEVELS.has(value);
}

export function isValidTargetType(value: string): value is AuditTargetType {
  return VALID_TARGET_TYPES.has(value);
}

export function getActionMeta(action: string): AuditActionMeta | undefined {
  return AUDIT_ACTION_META[action as AuditAction];
}

export function getActionLabel(action: string): string {
  return getActionMeta(action)?.label ?? action;
}

export function getActionRisk(action: string): AuditRiskLevel | 'unknown' {
  return getActionMeta(action)?.risk ?? 'unknown';
}

export function getRiskLabel(action: string): string {
  return AUDIT_RISK_LABELS[getActionRisk(action)];
}

export function getTargetTypeLabel(targetType: string): string {
  return AUDIT_TARGET_TYPE_META[targetType as AuditTargetType]?.label ?? targetType;
}

export function actionsForRiskLevel(level: AuditRiskLevel): AuditAction[] {
  return (Object.entries(AUDIT_ACTION_META) as [AuditAction, AuditActionMeta][])
    .filter(([, meta]) => meta.risk === level)
    .map(([action]) => action);
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_TZ_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-](\d{2}):(\d{2}))$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < MIN_AUDIT_YEAR || year > MAX_AUDIT_YEAR) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year
    && check.getUTCMonth() === month - 1
    && check.getUTCDate() === day
  );
}

/**
 * 严格解析审计日期边界：
 * - `YYYY-MM-DD` 统一按业务时区（Asia/Shanghai, +08:00）补齐当天起止毫秒；
 * - 带明确时区偏移（`Z` 或 `±HH:MM`）的 ISO-8601 时间戳严格保留原时刻，不调用 `setHours()`；
 * - 其余宽松格式（如 `2026-2-30`、`12345`、缺时区时间、越界年份）一律拒绝并返回 null。
 */
function parseDateBoundary(raw: string, boundary: 'start' | 'end'): Date | null {
  const dateOnly = DATE_ONLY_PATTERN.exec(raw);
  if (dateOnly) {
    const [, yStr, mStr, dStr] = dateOnly;
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    if (!isValidCalendarDate(year, month, day)) return null;
    const suffix = boundary === 'start'
      ? `T00:00:00.000${AUDIT_TZ_OFFSET}`
      : `T23:59:59.999${AUDIT_TZ_OFFSET}`;
    const parsed = new Date(`${yStr}-${mStr}-${dStr}${suffix}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const iso = ISO_DATETIME_TZ_PATTERN.exec(raw);
  if (iso) {
    const [, yStr, mStr, dStr, hStr, minStr, secStr, , tz, tzHStr, tzMinStr] = iso;
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    const hour = Number(hStr);
    const minute = Number(minStr);
    const second = secStr !== undefined ? Number(secStr) : 0;
    if (!isValidCalendarDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;
    if (tz !== 'Z') {
      const tzHour = Number(tzHStr);
      const tzMinute = Number(tzMinStr);
      if (tzHour > 23 || tzMinute > 59) return null;
    }
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return null;
    const utcYear = parsed.getUTCFullYear();
    if (utcYear < MIN_AUDIT_YEAR || utcYear > MAX_AUDIT_YEAR) return null;
    return parsed;
  }

  return null;
}

export interface AuditLogFilters {
  action: string;
  targetType: AuditTargetType | '';
  riskLevel: AuditRiskLevel | '';
  actorUsername: string;
  keyword: string;
  startDate: string;
  endDate: string;
}

export type AuditFilterResult =
  | {
      ok: true;
      filters: AuditLogFilters;
      baseWhere: Record<string, unknown>;
      where: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
    };

export function intersectRiskWhere(
  baseWhere: Record<string, unknown>,
  riskLevel: AuditRiskLevel,
): Record<string, unknown> | null {
  if (typeof baseWhere.action === 'string') {
    return getActionRisk(baseWhere.action) === riskLevel ? { ...baseWhere } : null;
  }
  return {
    ...baseWhere,
    action: { in: actionsForRiskLevel(riskLevel) },
  };
}

export function parseAuditLogFilters(searchParams: URLSearchParams): AuditFilterResult {
  const action = (searchParams.get('action') || '').trim();
  const targetTypeRaw = (searchParams.get('targetType') || '').trim();
  const riskLevelRaw = (searchParams.get('riskLevel') || '').trim();
  const actorUsername = (searchParams.get('actorUsername') || '').trim();
  const keyword = (searchParams.get('keyword') || '').trim();
  const startDate = (searchParams.get('startDate') || '').trim();
  const endDate = (searchParams.get('endDate') || '').trim();

  let targetType: AuditTargetType | '' = '';
  if (targetTypeRaw) {
    if (!isValidTargetType(targetTypeRaw)) {
      return { ok: false, error: '对象类型参数不合法' };
    }
    targetType = targetTypeRaw;
  }

  let riskLevel: AuditRiskLevel | '' = '';
  if (riskLevelRaw) {
    if (!isValidRiskLevel(riskLevelRaw)) {
      return { ok: false, error: '风险等级参数不合法' };
    }
    riskLevel = riskLevelRaw;
  }

  const baseWhere: Record<string, unknown> = {};
  if (action) baseWhere.action = action;
  if (targetType) baseWhere.targetType = targetType;
  if (actorUsername) baseWhere.actorUsername = { contains: actorUsername, mode: 'insensitive' };

  if (keyword) {
    baseWhere.OR = [
      { targetLabel: { contains: keyword, mode: 'insensitive' } },
      { targetId: { contains: keyword, mode: 'insensitive' } },
      { actorUsername: { contains: keyword, mode: 'insensitive' } },
      { detail: { contains: keyword, mode: 'insensitive' } },
    ];
  }

  if (startDate || endDate) {
    const createdAt: Record<string, Date> = {};
    if (startDate) {
      const start = parseDateBoundary(startDate, 'start');
      if (!start) return { ok: false, error: '开始日期格式不合法' };
      createdAt.gte = start;
    }
    if (endDate) {
      const end = parseDateBoundary(endDate, 'end');
      if (!end) return { ok: false, error: '结束日期格式不合法' };
      createdAt.lte = end;
    }
    if (createdAt.gte && createdAt.lte && createdAt.gte.getTime() > createdAt.lte.getTime()) {
      return { ok: false, error: '开始日期不能晚于结束日期' };
    }
    if (createdAt.gte || createdAt.lte) baseWhere.createdAt = createdAt;
  }

  let where: Record<string, unknown> = { ...baseWhere };
  if (riskLevel) {
    const intersected = intersectRiskWhere(baseWhere, riskLevel);
    where = intersected ?? { ...baseWhere, action: { in: [] } };
  }

  return {
    ok: true,
    filters: {
      action,
      targetType,
      riskLevel,
      actorUsername,
      keyword,
      startDate,
      endDate,
    },
    baseWhere,
    where,
  };
}

export interface PermissionDiffItem {
  code: string;
  name: string;
}

export interface ParsedAuditDetail {
  summary: string;
  roleChange?: {
    from: string;
    to: string;
    customRoles?: string[];
    changeRequestId?: number;
  };
  statusTransition?: {
    title: string;
    from: string;
    to: string;
    fromLabel: string;
    toLabel: string;
  };
  permissionDiff?: {
    added: PermissionDiffItem[];
    removed: PermissionDiffItem[];
    beforeCount?: number;
    afterCount?: number;
  };
  fields: Array<{ label: string; value: string }>;
  rawJson: string;
}

const DETAIL_FIELD_LABELS: Record<string, string> = {
  changeRequestId: '审批单号',
  grantId: '授权单号',
  grantedRole: '临时角色',
  hours: '有效时长',
  expiresAt: '到期时间',
  businessHoursOnly: '仅工作时间',
  reason: '说明 / 理由',
  description: '角色描述',
  role: '分配角色',
  fields: '变更字段',
  ip: '登录 IP',
  permissionIds: '权限 ID 列表',
  exported: '导出条数',
  total: '匹配总数',
  truncated: '是否截断',
  dataSource: '数据来源',
  session_duration: '会话时长（天）',
  max_login_attempts: '最大登录尝试次数',
  allow_register: '允许用户注册',
  maintenance_mode: '维护模式',
  site_name: '站点名称',
  site_description: '站点描述',
  site_logo: '站点图标',
};

const FILTER_FIELD_LABELS: Record<string, string> = {
  action: '动作',
  targetType: '对象类型',
  riskLevel: '风险等级',
  actorUsername: '操作人',
  keyword: '关键字',
  startDate: '开始日期',
  endDate: '结束日期',
};

const USER_FIELD_LABELS: Record<string, string> = {
  username: '用户名',
  nickname: '昵称',
  email: '邮箱',
  status: '账号状态',
};

function normalizePermissionList(value: unknown): PermissionDiffItem[] {
  if (!Array.isArray(value)) return [];
  const items: PermissionDiffItem[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      items.push({
        code: entry,
        name: permissionNames[entry as PermissionValue] ?? entry,
      });
    } else if (entry && typeof entry === 'object' && 'code' in entry) {
      const code = String((entry as { code: unknown }).code);
      const name = 'name' in entry && typeof (entry as { name: unknown }).name === 'string'
        ? (entry as { name: string }).name
        : permissionNames[code as PermissionValue] ?? code;
      items.push({ code, name });
    }
  }
  return items;
}

function formatFilterEntry(key: string, value: unknown): string {
  const label = FILTER_FIELD_LABELS[key] ?? key;
  const raw = String(value);
  if (key === 'action') return `${label}：${getActionLabel(raw)}`;
  if (key === 'targetType') return `${label}：${getTargetTypeLabel(raw)}`;
  if (key === 'riskLevel' && isValidRiskLevel(raw)) return `${label}：${AUDIT_RISK_LABELS[raw]}风险`;
  return `${label}：${raw}`;
}

function formatReadableFieldValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'grantedRole' || key === 'role') return roleLabel(String(value));
  if (key === 'hours' && typeof value === 'number') return `${value} 小时`;
  if (key === 'expiresAt') return formatDateTimeInZone(String(value), AUDIT_TIME_ZONE);
  if (key === 'businessHoursOnly') return value ? '是（09:00–21:00）' : '否（不限时段）';
  if (key === 'truncated') return value ? '是（已达单次导出上限）' : '否';
  if (key === 'fields' && Array.isArray(value)) {
    return value.map((item) => USER_FIELD_LABELS[String(item)] ?? String(item)).join('、');
  }
  if (key === 'permissionIds' && Array.isArray(value)) {
    return value.length > 0 ? value.map((v) => String(v)).join('、') : '无（暂未分配权限）';
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) return value.map((v) => String(v)).join('、') || '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function parseAuditDetail(action: string, rawDetail: string | null): ParsedAuditDetail {
  if (!rawDetail) {
    return { summary: '-', fields: [], rawJson: '' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawDetail);
  } catch {
    return { summary: rawDetail, fields: [{ label: '原始记录', value: rawDetail }], rawJson: rawDetail };
  }

  const rawJson = JSON.stringify(parsed, null, 2);

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const text = Array.isArray(parsed) ? `数组数据(${parsed.length})` : String(parsed);
    return { summary: text, fields: [{ label: '内容', value: text }], rawJson };
  }

  const record = parsed as Record<string, unknown>;
  const hasFromTo = typeof record.from === 'string' && typeof record.to === 'string';
  const isRoleAction = action.startsWith('role.') || action.startsWith('change.');
  const isExamAction = action.startsWith('exam.');

  const roleChange = hasFromTo && isRoleAction
    ? {
        from: record.from as string,
        to: record.to as string,
        customRoles: Array.isArray(record.customRoles)
          ? record.customRoles.map((item) => String(item))
          : undefined,
        changeRequestId: typeof record.changeRequestId === 'number' ? record.changeRequestId : undefined,
      }
    : undefined;

  const statusTransition = hasFromTo && isExamAction
    ? {
        title: '试卷状态流转',
        from: record.from as string,
        to: record.to as string,
        fromLabel: examStatusLabel(record.from as string),
        toLabel: examStatusLabel(record.to as string),
      }
    : undefined;

  const added = normalizePermissionList(record.addedPermissions);
  const removed = normalizePermissionList(record.removedPermissions);
  const hasPermDiff = 'addedPermissions' in record || 'removedPermissions' in record;
  const permissionDiff = hasPermDiff
    ? {
        added,
        removed,
        beforeCount: typeof record.beforeCount === 'number' ? record.beforeCount : undefined,
        afterCount: typeof record.afterCount === 'number' ? record.afterCount : undefined,
      }
    : undefined;

  const hiddenInFields = new Set([
    ...(roleChange || statusTransition ? ['from', 'to'] : []),
    ...(roleChange ? ['customRoles'] : []),
    'addedPermissions',
    'removedPermissions',
    'beforeCount',
    'afterCount',
    ...(hasPermDiff ? ['permissionIds'] : []),
  ]);

  const fields: Array<{ label: string; value: string }> = [];
  for (const [key, value] of Object.entries(record)) {
    if (hiddenInFields.has(key) || value === undefined) continue;
    if (key === 'filters' && value && typeof value === 'object') {
      const activeFilters = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== '' && v !== null && v !== undefined)
        .map(([k, v]) => formatFilterEntry(k, v));
      fields.push({ label: '筛选条件', value: activeFilters.length ? activeFilters.join(' · ') : '全部记录' });
      continue;
    }
    fields.push({
      label: DETAIL_FIELD_LABELS[key] ?? key,
      value: formatReadableFieldValue(key, value),
    });
  }

  const summaryParts: string[] = [];
  if (roleChange) {
    summaryParts.push(`${roleLabel(roleChange.from)} → ${roleLabel(roleChange.to)}`);
  } else if (statusTransition) {
    summaryParts.push(`${statusTransition.fromLabel} → ${statusTransition.toLabel}`);
  }

  if (permissionDiff) {
    const diffBits: string[] = [];
    if (permissionDiff.added.length > 0) diffBits.push(`+${permissionDiff.added.length} 项`);
    if (permissionDiff.removed.length > 0) diffBits.push(`-${permissionDiff.removed.length} 项`);
    if (diffBits.length > 0) {
      summaryParts.push(`权限 ${diffBits.join(' / ')}`);
    } else if (permissionDiff.afterCount !== undefined) {
      summaryParts.push(`共 ${permissionDiff.afterCount} 项权限`);
    }
  } else if (action === 'role.permissions' && Array.isArray(record.permissionIds)) {
    summaryParts.push(`已配置 ${record.permissionIds.length} 项权限`);
  } else if (action === 'role.create' && Array.isArray(record.permissionIds) && record.permissionIds.length === 0) {
    summaryParts.push('暂未分配权限');
  }

  if (action === 'temp.grant' && typeof record.hours === 'number') {
    summaryParts.push(`${roleLabel(String(record.grantedRole ?? 'ADMIN'))} ${record.hours} 小时`);
    if (record.businessHoursOnly) summaryParts.push('仅工作时间');
  } else if (action === 'audit.export' && typeof record.exported === 'number') {
    const totalText = typeof record.total === 'number' ? ` / ${record.total}` : '';
    summaryParts.push(`导出 ${record.exported}${totalText} 条`);
  } else if (action === 'user.update' && Array.isArray(record.fields)) {
    summaryParts.push(`变更：${formatReadableFieldValue('fields', record.fields)}`);
  }

  if (summaryParts.length === 0) {
    if (fields.length === 0) {
      summaryParts.push('空详情');
    } else {
      for (const item of fields.slice(0, 3)) {
        summaryParts.push(`${item.label}: ${item.value}`);
      }
    }
  }

  return {
    summary: summaryParts.join(' · '),
    roleChange,
    statusTransition,
    permissionDiff,
    fields,
    rawJson,
  };
}

export interface AuditLogExportRow {
  id: number;
  createdAt: string | Date;
  actorUsername: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetLabel: string | null;
  detail: string | null;
}

/**
 * 防止表格软件（Excel / Calc / Numbers）将单元格内容误解析为公式（CSV 注入防护）。
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const safe = /^(?:[\t\r]|[\s]*[=+\-@])/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function formatAuditLogsCsv(rows: AuditLogExportRow[], timeZone: string = AUDIT_TIME_ZONE): string {
  const headers = ['ID', '时间', '操作人', '动作', '风险等级', '对象类型', '对象', '摘要', '详情'];
  const lines = [
    headers.join(','),
    ...rows.map((row) =>
      [
        row.id,
        formatDateTimeInZone(row.createdAt, timeZone),
        row.actorUsername || '系统',
        getActionLabel(row.action),
        getRiskLabel(row.action),
        getTargetTypeLabel(row.targetType),
        row.targetLabel ?? row.targetId ?? '',
        parseAuditDetail(row.action, row.detail).summary,
        row.detail ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];
  return `\uFEFF${lines.join('\n')}`;
}
