'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  DownloadOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { request } from '@/lib/request';
import { formatDateTime } from '@/lib/format';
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

const ACTION_LABELS: Record<string, { label: string }> = {
  'user.create': { label: '新增用户' },
  'user.update': { label: '编辑用户' },
  'role.permissions': { label: '调整角色权限' },
  'role.create': { label: '创建角色' },
  'role.update': { label: '编辑角色' },
  'role.delete': { label: '删除角色' },
  'user.delete': { label: '删除用户' },
  'role.grant_admin': { label: '授予管理员' },
  'role.revoke_admin': { label: '撤销管理员' },
  'user.suspend': { label: '暂停用户' },
  'user.unsuspend': { label: '启用用户' },
  'user.reset_password': { label: '重置密码' },
  'user.password_change': { label: '修改密码' },
  'settings.update': { label: '修改设置' },
  'user.login': { label: '用户登录' },
  'change.submit': { label: '发起变更' },
  'change.approve': { label: '审批通过' },
  'change.reject': { label: '审批驳回' },
  'temp.grant': { label: '临时授权' },
  'temp.revoke': { label: '回收授权' },
  'temp.expire': { label: '到期回收' },
  'exam.submit': { label: '提交试卷审批' },
  'exam.withdraw': { label: '撤回试卷' },
  'exam.approve': { label: '试卷通过' },
  'exam.reject': { label: '试卷驳回' },
  'goods.submit': { label: '提交货品' },
  'goods.approve': { label: '货品审核通过' },
  'goods.reject': { label: '货品审核驳回' },
  'goods.shelf': { label: '调整货品上架状态' },
};

const TARGET_TYPE_LABELS: Record<string, { label: string }> = {
  user: { label: '用户' },
  role: { label: '角色' },
  settings: { label: '系统设置' },
  exam: { label: '试卷' },
  goods: { label: '货品' },
};

const ACTION_RISK: Record<string, { label: string }> = {
  'user.delete': { label: '高' },
  'user.update': { label: '低' },
  'role.permissions': { label: '高' },
  'role.create': { label: '中' },
  'role.update': { label: '低' },
  'role.delete': { label: '高' },
  'role.grant_admin': { label: '高' },
  'role.revoke_admin': { label: '中' },
  'user.suspend': { label: '中' },
  'user.reset_password': { label: '中' },
  'settings.update': { label: '中' },
  'user.create': { label: '低' },
  'user.unsuspend': { label: '低' },
  'user.password_change': { label: '低' },
  'user.login': { label: '低' },
  'change.submit': { label: '低' },
  'change.approve': { label: '中' },
  'change.reject': { label: '低' },
  'temp.grant': { label: '中' },
  'temp.revoke': { label: '低' },
  'temp.expire': { label: '低' },
  'exam.submit': { label: '中' },
  'exam.withdraw': { label: '低' },
  'exam.approve': { label: '中' },
  'exam.reject': { label: '中' },
};

const RISK_SCORE: Record<string, number> = {
  高: 100,
  中: 60,
  低: 20,
  未知: 0,
};

const PAGE_SIZE = 20;

function formatDetail(detail: string | null): string {
  if (!detail) return '';
  try {
    return JSON.stringify(JSON.parse(detail), null, 2);
  } catch {
    return detail;
  }
}

function detailSummary(detail: string | null): string {
  if (!detail) return '-';
  try {
    const parsed = JSON.parse(detail) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>).slice(0, 3);
      if (entries.length === 0) return '空详情';
      return entries
        .map(([k, v]) => `${k}: ${v == null ? '-' : String(v)}`)
        .join(' · ');
    }
    if (Array.isArray(parsed)) return `数组数据(${parsed.length})`;
    return String(parsed);
  } catch {
    return detail;
  }
}

function getRiskMeta(action: string): { label: string } {
  return ACTION_RISK[action] ?? { label: '未知' };
}

export default function AuditLogsContent() {
  const [list, setList] = useState<AuditLogItem[]>([]);
  const [riskOrder, setRiskOrder] = useState<'ascend' | 'descend' | null>('descend');
  const rows = useMemo(() => {
    if (!riskOrder) return list;
    const score = (entry: AuditLogItem) => RISK_SCORE[getRiskMeta(entry.action).label];
    const direction = riskOrder === 'ascend' ? 1 : -1;
    return [...list].sort((a, b) => direction * (score(a) - score(b)));
  }, [list, riskOrder]);
  const [loading, setLoading] = useState(false);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

  const [actionFilter, setActionFilter] = useState('');
  const [actorFilter, setActorFilter] = useState('');
  const [dateRange, setDateRange] = useState<[string, string] | null>(null);

  const activeLoad = useRef<AbortController>();
  const [detail, setDetail] = useState<AuditLogItem | null>(null);

  const load = useCallback(
    async (
      p = 1,
      size = pageSize,
      action = actionFilter,
      actor = actorFilter,
      range = dateRange,
    ) => {
      activeLoad.current?.abort();
      const controller = new AbortController();
      activeLoad.current = controller;
      setLoading(true);
      try {
        const res = await request<PageResponse<AuditLogItem>>('/api/admin/audit-logs', {
          signal: controller.signal,
          params: {
            page: p,
            pageSize: size,
            action,
            actorUsername: actor,
            startDate: range?.[0] ?? '',
            endDate: range?.[1] ?? '',
          },
        });
        if (controller.signal.aborted) return;
        setList(res.data.list);
        setTotal(res.data.total);
        setPage(p);
        setPageSize(size);
      } catch (error) {
        if (controller.signal.aborted) return;
        setList([]);
        setTotal(0);
        message.error(error instanceof Error ? error.message : '获取审计日志失败');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [actionFilter, actorFilter, dateRange, pageSize],
  );

  useEffect(() => {
    void load();
    return () => activeLoad.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReset = () => {
    setActionFilter('');
    setActorFilter('');
    setDateRange(null);
    load(1, pageSize, '', '', null);
  };

  const handleExport = () => {
    if (list.length === 0) {
      message.info('暂无数据');
      return;
    }
    const headers = ['ID', '时间', '操作人', '动作', '风险', '对象类型', '对象', '摘要', '详情'];
    const escape = (v: unknown) => {
      const raw = v == null ? '' : String(v);
      // 用文本格式导出可能被电子表格识别为公式的内容。
      const s = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          r.id,
          formatDateTime(r.createdAt),
          r.actorUsername,
          ACTION_LABELS[r.action]?.label ?? r.action,
          getRiskMeta(r.action).label,
          r.targetType,
          r.targetLabel ?? r.targetId ?? '',
          detailSummary(r.detail),
          r.detail ?? '',
        ]
          .map(escape)
          .join(','),
      ),
    ];
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    message.success(`已导出 ${list.length} 条`);
  };

  const columns: ColumnsType<AuditLogItem> = [
    {
      title: '操作人', dataIndex: 'actorUsername', width: 156,
      render: (name: string, row) => (
        <span>{name || '系统'} {row.actorId && <Text type="secondary">#{row.actorId}</Text>}</span>
      ),
    },
    {
      title: '动作', dataIndex: 'action', width: 156,
      render: (action: string) => ACTION_LABELS[action]?.label ?? action,
    },
    {
      title: '风险', key: 'risk', dataIndex: 'action', width: 92,
      render: (action: string) => {
        const { label } = getRiskMeta(action);
        return <Text type={label === '高' ? 'danger' : 'secondary'}>{label}</Text>;
      },
      sorter: true,
      sortOrder: riskOrder,
      showSorterTooltip: { title: '按本页风险排序' },
    },
    {
      title: '对象类型', dataIndex: 'targetType', width: 104,
      render: (type: string) => TARGET_TYPE_LABELS[type]?.label ?? type,
    },
    {
      title: '对象', key: 'target', width: 160, ellipsis: true,
      render: (_, row) => row.targetLabel || row.targetId || '—',
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 170,
      render: (v: string) => formatDateTime(v),
    },
    {
      title: '摘要',
      dataIndex: 'detail',
      width: 280,
      render: (detail: string | null) => {
        const summary = detailSummary(detail);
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
      width: 110,
      render: (_v, row) =>
        row.detail ? (
          <Button type="link" size="small" onClick={(event) => { event.stopPropagation(); setDetail(row); }}>
            查看详情
          </Button>
        ) : (
          <Text type="secondary">-</Text>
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
            <Button icon={<DownloadOutlined />} onClick={handleExport} disabled={loading || !list.length}>
              导出本页 CSV
            </Button>
            <Button
              icon={<ReloadOutlined />}
              onClick={() => load(page, pageSize, actionFilter, actorFilter, dateRange)}
              loading={loading}
            >
              刷新
            </Button>
          </Space>
        }
      >
        <div className={styles.filterRow}>
          <Select
            allowClear
            placeholder="按动作筛选"
            style={{ width: 180 }}
            value={actionFilter || undefined}
            onChange={(v) => {
              const next = v || '';
              setActionFilter(next);
              load(1, pageSize, next, actorFilter, dateRange);
            }}
            options={Object.entries(ACTION_LABELS).map(([value, meta]) => ({
              value,
              label: meta.label,
            }))}
          />
          <Input
            allowClear
            placeholder="操作人用户名"
            style={{ width: 160 }}
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            onPressEnter={() => load(1, pageSize, actionFilter, actorFilter, dateRange)}
          />
          <DatePicker.RangePicker
            className={styles.filterControlDate}
            value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : null}
            format="YYYY-MM-DD"
            placeholder={['开始日期', '结束日期']}
            onChange={(_, strings) => {
              const range =
                strings[0] && strings[1] ? ([strings[0], strings[1]] as [string, string]) : null;
              setDateRange(range);
              load(1, pageSize, actionFilter, actorFilter, range);
            }}
          />
          <Button
            type="primary"
            onClick={() => load(1, pageSize, actionFilter, actorFilter, dateRange)}
            loading={loading}
          >
            查询
          </Button>
          <Button onClick={handleReset}>重置</Button>
        </div>

        <Table
          rowKey="id"
          size="middle"
          loading={loading}
          dataSource={rows}
          onChange={(_, __, sort, extra) => {
            if (extra.action === 'sort' && !Array.isArray(sort)) setRiskOrder(sort.order ?? null);
          }}
          columns={columns}
          scroll={{ x: 1240 }}
          onRow={(record) => record.detail ? {
            className: styles.clickable,
            onClick: () => {
              if (!window.getSelection()?.toString()) setDetail(record);
            },
          } : {}}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: ['20', '50', '100'],
            showTotal: (t) => `共 ${t} 条`,
            onChange: (p, s) => load(p, s, actionFilter, actorFilter, dateRange),
          }}
        />
      </Card>

      <Modal
        title="审计详情"
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={null}
        width={560}
      >
        {detail && (
          <div>
            <p style={{ margin: '4px 0' }}>
              <Text type="secondary">时间：</Text>
              {formatDateTime(detail.createdAt)}
            </p>
            <p style={{ margin: '4px 0' }}>
              <Text type="secondary">操作人：</Text>
              {detail.actorUsername}
            </p>
            <p style={{ margin: '4px 0' }}>
              <Text type="secondary">动作：</Text>
              {ACTION_LABELS[detail.action]?.label ?? detail.action}
            </p>
            <p style={{ margin: '4px 0' }}>
              <Text type="secondary">对象：</Text>
              {detail.targetLabel || detail.targetId || '-'}
            </p>
            {detail.detail && (
              <pre className={styles.detailBlock}>
                {formatDetail(detail.detail)}
              </pre>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
