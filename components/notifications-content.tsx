'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Input,
  Modal,
  Select,
  Skeleton,
  Space,
  Table,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowRightOutlined,
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { request } from '@/lib/request';
import { formatDateStampInZone, formatDateTime } from '@/lib/format';
import { roleLabel } from '@/lib/governance';
import {
  AUDIT_ACTION_META,
  AUDIT_RISK_LABELS,
  AUDIT_RISK_SCORES,
  AUDIT_TARGET_TYPE_META,
  AUDIT_TIME_ZONE,
  getActionLabel,
  getActionRisk,
  getTargetTypeLabel,
  parseAuditDetail,
  type AuditRiskLevel,
  type AuditTargetType,
} from '@/lib/audit-meta';
import type { PageResponse } from '@/types/request';
import styles from '@/components/notifications-content.module.css';

const { Text } = Typography;

interface AuditLogItem {
  id: number;
  actorId: number | null;
  actorUsername: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetLabel: string | null;
  detail: string | null;
  createdAt: string;
}

interface RiskSummary {
  high: number;
  medium: number;
  low: number;
}

interface AuditFiltersState {
  action: string;
  targetType: AuditTargetType | '';
  riskLevel: AuditRiskLevel | '';
  actorUsername: string;
  keyword: string;
  dateRange: [string, string] | null;
}

const EMPTY_FILTERS: AuditFiltersState = {
  action: '',
  targetType: '',
  riskLevel: '',
  actorUsername: '',
  keyword: '',
  dateRange: null,
};

const EMPTY_RISK_SUMMARY: RiskSummary = { high: 0, medium: 0, low: 0 };

const PAGE_SIZE = 20;

const ACTION_OPTIONS = Object.entries(AUDIT_ACTION_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

const TARGET_TYPE_OPTIONS = Object.entries(AUDIT_TARGET_TYPE_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

const RISK_OPTIONS: Array<{ value: AuditRiskLevel; label: string }> = [
  { value: 'high', label: '高风险' },
  { value: 'medium', label: '中风险' },
  { value: 'low', label: '低风险' },
];

function buildFilterQuery(filters: AuditFiltersState) {
  return {
    action: filters.action,
    targetType: filters.targetType,
    riskLevel: filters.riskLevel,
    actorUsername: filters.actorUsername.trim(),
    keyword: filters.keyword.trim(),
    startDate: filters.dateRange?.[0] ?? '',
    endDate: filters.dateRange?.[1] ?? '',
  };
}

export default function AuditLogsContent() {
  const [list, setList] = useState<AuditLogItem[]>([]);
  const [riskSummary, setRiskSummary] = useState<RiskSummary>(EMPTY_RISK_SUMMARY);
  const [riskOrder, setRiskOrder] = useState<'ascend' | 'descend' | null>(null);
  const rows = useMemo(() => {
    if (!riskOrder) return list;
    const score = (entry: AuditLogItem) => AUDIT_RISK_SCORES[getActionRisk(entry.action)];
    const direction = riskOrder === 'ascend' ? 1 : -1;
    return [...list].sort((a, b) => direction * (score(a) - score(b)));
  }, [list, riskOrder]);

  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

  // 已生效筛选条件（分页、刷新、导出严格以此为准）与输入框草稿解耦
  const [appliedFilters, setAppliedFilters] = useState<AuditFiltersState>(EMPTY_FILTERS);
  const [draftKeyword, setDraftKeyword] = useState('');
  const [draftActor, setDraftActor] = useState('');

  const activeLoad = useRef<AbortController>();
  const [detail, setDetail] = useState<AuditLogItem | null>(null);

  const load = useCallback(
    async (p: number, size: number, nextFilters: AuditFiltersState) => {
      activeLoad.current?.abort();
      const controller = new AbortController();
      activeLoad.current = controller;
      setLoading(true);
      setLoadError('');
      try {
        const res = await request<PageResponse<AuditLogItem> & { riskSummary?: RiskSummary }>(
          '/api/admin/audit-logs',
          {
            signal: controller.signal,
            params: {
              page: p,
              pageSize: size,
              ...buildFilterQuery(nextFilters),
            },
          },
        );
        if (controller.signal.aborted) return;

        if (res.data.list.length === 0 && p > 1 && res.data.total > 0) {
          const lastValidPage = Math.max(1, Math.ceil(res.data.total / size));
          if (lastValidPage !== p) {
            void load(lastValidPage, size, nextFilters);
            return;
          }
        }

        setList(res.data.list);
        setTotal(res.data.total);
        setRiskSummary(res.data.riskSummary ?? EMPTY_RISK_SUMMARY);
        setPage(p);
        setPageSize(size);
      } catch (error) {
        if (controller.signal.aborted) return;
        const text = error instanceof Error ? error.message : '获取审计日志失败';
        setList([]);
        setTotal(0);
        setRiskSummary(EMPTY_RISK_SUMMARY);
        setLoadError(text);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setHasLoaded(true);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void load(1, PAGE_SIZE, EMPTY_FILTERS);
    return () => activeLoad.current?.abort();
  }, [load]);

  const applyFilterPatch = (patch: Partial<AuditFiltersState>) => {
    const next = { ...appliedFilters, ...patch };
    setAppliedFilters(next);
    void load(1, pageSize, next);
  };

  const handleQuerySubmit = () => {
    const next: AuditFiltersState = {
      ...appliedFilters,
      keyword: draftKeyword.trim(),
      actorUsername: draftActor.trim(),
    };
    setAppliedFilters(next);
    void load(1, pageSize, next);
  };

  const handleReset = () => {
    setDraftKeyword('');
    setDraftActor('');
    setAppliedFilters(EMPTY_FILTERS);
    setRiskOrder(null);
    void load(1, pageSize, EMPTY_FILTERS);
  };

  const handleExport = async () => {
    if (exporting || total === 0) {
      if (total === 0) message.info('当前筛选条件下暂无可导出的日志');
      return;
    }
    setExporting(true);
    try {
      const searchParams = new URLSearchParams();
      for (const [key, value] of Object.entries(buildFilterQuery(appliedFilters))) {
        if (value) searchParams.set(key, value);
      }
      const query = searchParams.toString();
      const response = await fetch(`/api/admin/audit-logs/export${query ? `?${query}` : ''}`, {
        method: 'GET',
        credentials: 'include',
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || '导出审计日志失败');
      }

      const exportedCount = Number(response.headers.get('X-Export-Count') || '0');
      const totalMatched = Number(response.headers.get('X-Export-Total') || String(exportedCount));
      const truncated = response.headers.get('X-Export-Truncated') === 'true';

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit-logs-${formatDateStampInZone(new Date(), AUDIT_TIME_ZONE)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      if (truncated) {
        message.warning(`已导出前 ${exportedCount} 条（共匹配 ${totalMatched} 条，请缩小时间或条件范围导出全量）`);
      } else {
        message.success(`已导出 ${exportedCount} 条审计日志`);
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出审计日志失败');
    } finally {
      setExporting(false);
    }
  };

  const summaryTotal = riskSummary.high + riskSummary.medium + riskSummary.low;

  const parsedDetail = useMemo(
    () => (detail ? parseAuditDetail(detail.action, detail.detail) : null),
    [detail],
  );

  const columns: ColumnsType<AuditLogItem> = [
    {
      title: '操作人',
      dataIndex: 'actorUsername',
      width: 118,
      ellipsis: true,
      render: (name: string, row) => (
        <span>
          {name || '系统'} {row.actorId && <Text type="secondary">#{row.actorId}</Text>}
        </span>
      ),
    },
    {
      title: '动作',
      dataIndex: 'action',
      width: 114,
      render: (action: string) => getActionLabel(action),
    },
    {
      title: '风险',
      key: 'risk',
      dataIndex: 'action',
      width: 72,
      render: (action: string) => {
        const risk = getActionRisk(action);
        const label = AUDIT_RISK_LABELS[risk];
        if (risk === 'high') return <span className={styles.riskHigh}>{label}</span>;
        if (risk === 'medium') return <span className={styles.riskMedium}>{label}</span>;
        return <Text type="secondary">{label}</Text>;
      },
      sorter: true,
      sortOrder: riskOrder,
      showSorterTooltip: { title: '按本页风险排序' },
    },
    {
      title: '对象类型',
      dataIndex: 'targetType',
      width: 86,
      render: (type: string) => getTargetTypeLabel(type),
    },
    {
      title: '对象',
      key: 'target',
      width: 148,
      ellipsis: true,
      render: (_, row) => row.targetLabel || row.targetId || '—',
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 156,
      render: (v: string) => formatDateTime(v),
    },
    {
      title: '摘要',
      dataIndex: 'detail',
      width: 248,
      ellipsis: true,
      render: (raw: string | null, row) => {
        const summary = parseAuditDetail(row.action, raw).summary;
        return (
          <Tooltip title={summary === '-' ? undefined : summary}>
            <Text ellipsis className={styles.summaryText}>
              {summary}
            </Text>
          </Tooltip>
        );
      },
    },
    {
      title: '详情',
      key: 'view',
      width: 84,
      fixed: 'right',
      render: (_v, row) =>
        row.detail ? (
          <Button
            type="link"
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              setDetail(row);
            }}
          >
            查看详情
          </Button>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ];

  return (
    <>
      <Card
        variant="borderless"
        title="审计日志"
        extra={
          <Space>
            <Button
              icon={<DownloadOutlined />}
              onClick={handleExport}
              loading={exporting}
              disabled={loading || total === 0}
            >
              导出筛选 CSV
            </Button>
            <Button
              icon={<ReloadOutlined />}
              onClick={() => void load(page, pageSize, appliedFilters)}
              loading={loading}
            >
              刷新
            </Button>
          </Space>
        }
      >
        {!hasLoaded && loading ? (
          <div>
            <div className={styles.riskStrip} aria-busy="true" aria-label="正在加载审计日志">
              {[0, 1, 2, 3].map((idx) => (
                <Skeleton.Button key={idx} active size="small" style={{ width: 96, height: 32 }} />
              ))}
            </div>
            <div className={styles.filterRow}>
              <Skeleton.Input active size="default" style={{ width: 184 }} />
              <Skeleton.Input active size="default" style={{ width: 108 }} />
              <Skeleton.Input active size="default" style={{ width: 144 }} />
              <Skeleton.Input active size="default" style={{ width: 216 }} />
              <Skeleton.Button active size="default" style={{ width: 64 }} />
            </div>
            <div className={styles.skeletonTable}>
              {[0, 1, 2, 3, 4, 5].map((row) => (
                <div key={row} className={styles.skeletonRow}>
                  <Skeleton.Input active size="small" block />
                  <Skeleton.Input active size="small" block />
                  <Skeleton.Input active size="small" block />
                  <Skeleton.Input active size="small" block />
                  <Skeleton.Input active size="small" block />
                  <Skeleton.Input active size="small" block />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className={styles.riskStrip} role="group" aria-label="按风险等级快速筛选">
              <button
                type="button"
                className={`${styles.riskChip} ${appliedFilters.riskLevel === '' ? styles.riskChipActive : ''}`}
                aria-pressed={appliedFilters.riskLevel === ''}
                disabled={loading}
                onClick={() => applyFilterPatch({ riskLevel: '' })}
              >
                <span>全部风险</span>
                <span className={styles.riskCount}>{summaryTotal}</span>
              </button>
              <button
                type="button"
                className={`${styles.riskChip} ${appliedFilters.riskLevel === 'high' ? styles.riskChipActive : ''}`}
                aria-pressed={appliedFilters.riskLevel === 'high'}
                disabled={loading}
                onClick={() => applyFilterPatch({ riskLevel: appliedFilters.riskLevel === 'high' ? '' : 'high' })}
              >
                <span className={styles.riskHigh}>高风险</span>
                <span className={`${styles.riskCount} ${styles.riskHigh}`}>{riskSummary.high}</span>
              </button>
              <button
                type="button"
                className={`${styles.riskChip} ${appliedFilters.riskLevel === 'medium' ? styles.riskChipActive : ''}`}
                aria-pressed={appliedFilters.riskLevel === 'medium'}
                disabled={loading}
                onClick={() => applyFilterPatch({ riskLevel: appliedFilters.riskLevel === 'medium' ? '' : 'medium' })}
              >
                <span className={styles.riskMedium}>中风险</span>
                <span className={styles.riskCount}>{riskSummary.medium}</span>
              </button>
              <button
                type="button"
                className={`${styles.riskChip} ${appliedFilters.riskLevel === 'low' ? styles.riskChipActive : ''}`}
                aria-pressed={appliedFilters.riskLevel === 'low'}
                disabled={loading}
                onClick={() => applyFilterPatch({ riskLevel: appliedFilters.riskLevel === 'low' ? '' : 'low' })}
              >
                <span>低风险</span>
                <span className={styles.riskCount}>{riskSummary.low}</span>
              </button>
            </div>

            <div className={styles.filterRow}>
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: 'var(--text-tertiary)' }} />}
                placeholder="搜索对象 / 详情关键字"
                className={styles.filterControlKeyword}
                value={draftKeyword}
                onChange={(e) => setDraftKeyword(e.target.value)}
                onClear={() => {
                  setDraftKeyword('');
                  applyFilterPatch({ keyword: '' });
                }}
                onPressEnter={handleQuerySubmit}
              />
              <Select
                allowClear
                placeholder="对象类型"
                style={{ width: 108 }}
                value={appliedFilters.targetType || undefined}
                onChange={(v) => applyFilterPatch({ targetType: (v || '') as AuditTargetType | '' })}
                options={TARGET_TYPE_OPTIONS}
              />
              <Select
                allowClear
                placeholder="风险等级"
                style={{ width: 104 }}
                value={appliedFilters.riskLevel || undefined}
                onChange={(v) => applyFilterPatch({ riskLevel: (v || '') as AuditRiskLevel | '' })}
                options={RISK_OPTIONS}
              />
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="按动作筛选"
                style={{ width: 144 }}
                value={appliedFilters.action || undefined}
                onChange={(v) => applyFilterPatch({ action: v || '' })}
                options={ACTION_OPTIONS}
              />
              <Input
                allowClear
                placeholder="操作人用户名"
                className={styles.filterControlActor}
                value={draftActor}
                onChange={(e) => setDraftActor(e.target.value)}
                onClear={() => {
                  setDraftActor('');
                  applyFilterPatch({ actorUsername: '' });
                }}
                onPressEnter={handleQuerySubmit}
              />
              <DatePicker.RangePicker
                className={styles.filterControlDate}
                value={appliedFilters.dateRange ? [dayjs(appliedFilters.dateRange[0]), dayjs(appliedFilters.dateRange[1])] : null}
                format="YYYY-MM-DD"
                placeholder={['开始日期', '结束日期']}
                onChange={(_, strings) => {
                  const range =
                    strings[0] && strings[1] ? ([strings[0], strings[1]] as [string, string]) : null;
                  applyFilterPatch({ dateRange: range });
                }}
              />
              <span className={styles.filterActions}>
                <Button
                  type="primary"
                  onClick={handleQuerySubmit}
                  loading={loading}
                >
                  查询
                </Button>
                <Button onClick={handleReset} disabled={loading}>
                  重置
                </Button>
              </span>
            </div>

            {loadError && (
              <Alert
                type="error"
                className={styles.errorAlert}
                message={loadError}
                action={<Button size="small" onClick={() => void load(page, pageSize, appliedFilters)}>重新加载</Button>}
              />
            )}

            <Table
              rowKey="id"
              size="middle"
              loading={loading}
              dataSource={rows}
              locale={{ emptyText: loading ? '正在读取审计日志' : '当前条件下暂无审计记录' }}
              onChange={(_, __, sort, extra) => {
                if (extra.action === 'sort' && !Array.isArray(sort)) setRiskOrder(sort.order ?? null);
              }}
              columns={columns}
              scroll={{ x: 1026 }}
              onRow={(record) =>
                record.detail
                  ? {
                      className: styles.clickable,
                      onClick: () => {
                        if (!window.getSelection()?.toString()) setDetail(record);
                      },
                    }
                  : {}
              }
              pagination={{
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                pageSizeOptions: ['20', '50', '100'],
                showTotal: (t) => `共 ${t} 条`,
                onChange: (p, s) => void load(p, s, appliedFilters),
              }}
            />
          </>
        )}
      </Card>

      <Modal
        title="审计详情"
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={null}
        width={640}
        centered
        styles={{ body: { maxHeight: 'calc(100vh - 140px)', overflowY: 'auto' } }}
        destroyOnHidden
      >
        {detail && parsedDetail && (
          <div>
            <div className={styles.detailMeta}>
              <div className={styles.detailMetaItem}>
                <span className={styles.detailMetaLabel}>时间</span>
                <span>{formatDateTime(detail.createdAt)}</span>
              </div>
              <div className={styles.detailMetaItem}>
                <span className={styles.detailMetaLabel}>操作人</span>
                <span>
                  {detail.actorUsername || '系统'}
                  {detail.actorId ? ` #${detail.actorId}` : ''}
                </span>
              </div>
              <div className={styles.detailMetaItem}>
                <span className={styles.detailMetaLabel}>动作与风险</span>
                <span>
                  {getActionLabel(detail.action)} ·{' '}
                  <span
                    className={
                      getActionRisk(detail.action) === 'high'
                        ? styles.riskHigh
                        : getActionRisk(detail.action) === 'medium'
                          ? styles.riskMedium
                          : undefined
                    }
                  >
                    {AUDIT_RISK_LABELS[getActionRisk(detail.action)]}风险
                  </span>
                </span>
              </div>
              <div className={styles.detailMetaItem}>
                <span className={styles.detailMetaLabel}>对象</span>
                <span>
                  {getTargetTypeLabel(detail.targetType)} · {detail.targetLabel || detail.targetId || '—'}
                </span>
              </div>
            </div>

            {(parsedDetail.roleChange || parsedDetail.statusTransition || parsedDetail.permissionDiff) && (
              <div className={styles.diffSection}>
                <div className={styles.diffHeader}>
                  <span>
                    {parsedDetail.roleChange ? (
                      <Space size={6}>
                        <span>角色变更</span>
                        <span>{roleLabel(parsedDetail.roleChange.from)}</span>
                        <ArrowRightOutlined />
                        <span>{roleLabel(parsedDetail.roleChange.to)}</span>
                      </Space>
                    ) : parsedDetail.statusTransition ? (
                      <Space size={6}>
                        <span>{parsedDetail.statusTransition.title}</span>
                        <span>{parsedDetail.statusTransition.fromLabel}</span>
                        <ArrowRightOutlined />
                        <span>{parsedDetail.statusTransition.toLabel}</span>
                      </Space>
                    ) : (
                      '权限变更明细'
                    )}
                  </span>
                  <span className={styles.diffMetaGroup}>
                    {parsedDetail.permissionDiff?.beforeCount !== undefined &&
                      parsedDetail.permissionDiff?.afterCount !== undefined && (
                        <span className={styles.diffMeta}>
                          {parsedDetail.permissionDiff.beforeCount} 项 → {parsedDetail.permissionDiff.afterCount} 项
                        </span>
                      )}
                    {parsedDetail.permissionDiff && parsedDetail.permissionDiff.added.length > 0 && (
                      <span className={`${styles.deltaBadge} ${styles.deltaBadgeAdd}`}>
                        +{parsedDetail.permissionDiff.added.length}
                      </span>
                    )}
                    {parsedDetail.permissionDiff && parsedDetail.permissionDiff.removed.length > 0 && (
                      <span className={`${styles.deltaBadge} ${styles.deltaBadgeRemove}`}>
                        −{parsedDetail.permissionDiff.removed.length}
                      </span>
                    )}
                  </span>
                </div>

                {parsedDetail.permissionDiff?.beforeCount !== undefined &&
                  parsedDetail.permissionDiff?.afterCount !== undefined &&
                  Math.max(parsedDetail.permissionDiff.beforeCount, parsedDetail.permissionDiff.afterCount) > 0 && (() => {
                    const before = parsedDetail.permissionDiff.beforeCount;
                    const after = parsedDetail.permissionDiff.afterCount;
                    const max = Math.max(before, after, 1);
                    return (
                      <div className={styles.deltaVisual} aria-hidden="true">
                        <div className={styles.deltaBarRow}>
                          <span>变更前</span>
                          <div className={styles.deltaBarTrack}>
                            <div className={styles.deltaBarFillBefore} style={{ width: `${(before / max) * 100}%` }} />
                          </div>
                          <span className={styles.deltaBarValue}>{before}</span>
                        </div>
                        <div className={styles.deltaBarRow}>
                          <span>变更后</span>
                          <div className={styles.deltaBarTrack}>
                            <div className={styles.deltaBarFillAfter} style={{ width: `${(after / max) * 100}%` }} />
                          </div>
                          <span className={styles.deltaBarValue}>{after}</span>
                        </div>
                      </div>
                    );
                  })()}

                {parsedDetail.roleChange?.customRoles && parsedDetail.roleChange.customRoles.length > 0 && (
                  <div className={styles.diffMeta} style={{ marginBottom: 10 }}>
                    自定义角色 · {parsedDetail.roleChange.customRoles.join('、')}
                  </div>
                )}

                {parsedDetail.permissionDiff && (
                  <>
                    {parsedDetail.permissionDiff.added.length > 0 && (
                      <div className={styles.diffGroup}>
                        <div className={styles.diffGroupTitle}>
                          <span className={styles.diffAdded}>新增权限</span>
                          <span>{parsedDetail.permissionDiff.added.length} 项</span>
                        </div>
                        <ul className={styles.diffList}>
                          {parsedDetail.permissionDiff.added.map((perm) => (
                            <li key={perm.code} className={styles.diffItem}>
                              <span className={`${styles.diffSign} ${styles.diffSignAdd}`} aria-hidden="true">+</span>
                              <span className={styles.diffItemText}>
                                <span>{perm.name}</span>
                                <span className={styles.diffCode}>{perm.code}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {parsedDetail.permissionDiff.removed.length > 0 && (
                      <div className={styles.diffGroup}>
                        <div className={styles.diffGroupTitle}>
                          <span className={styles.diffRemoved}>移除权限</span>
                          <span>{parsedDetail.permissionDiff.removed.length} 项</span>
                        </div>
                        <ul className={styles.diffList}>
                          {parsedDetail.permissionDiff.removed.map((perm) => (
                            <li key={perm.code} className={styles.diffItem}>
                              <span className={`${styles.diffSign} ${styles.diffSignRemove}`} aria-hidden="true">−</span>
                              <span className={styles.diffItemText}>
                                <span>{perm.name}</span>
                                <span className={styles.diffCode}>{perm.code}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {parsedDetail.permissionDiff.added.length === 0 &&
                      parsedDetail.permissionDiff.removed.length === 0 && (
                        <Text type="secondary">权限项无变化</Text>
                      )}
                  </>
                )}
              </div>
            )}

            {parsedDetail.fields.length > 0 && (
              <div className={styles.fieldList}>
                {parsedDetail.fields.map((item) => (
                  <div key={`${item.label}-${item.value}`} className={styles.fieldRow}>
                    <span className={styles.fieldLabel}>{item.label}</span>
                    <span>{item.value}</span>
                  </div>
                ))}
              </div>
            )}

            {parsedDetail.rawJson && (
              <details className={styles.rawDetails}>
                <summary>查看原始 JSON</summary>
                <pre className={styles.detailBlock}>{parsedDetail.rawJson}</pre>
              </details>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
