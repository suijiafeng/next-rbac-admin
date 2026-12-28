'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Grid,
  Input,
  Modal,
  Select,
  Skeleton,
  Space,
  Table,
  Tabs,
  Typography,
  message,
} from 'antd';
import {
  ArrowRightOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { request } from '@/lib/request';
import { usePermission } from '@/hooks/usePermission';
import { useAuthContext } from '@/components/providers/AuthProvider';
import { PERMISSIONS } from '@/constants/permission';
import { formatDateTime } from '@/lib/format';
import type { PageResponse } from '@/types/request';
import { roleChanges, type RolePermissions } from '@/lib/role-changes';
import type { ApprovalPreview } from '@/lib/role-approval';
import styles from './approvals-content.module.css';
import {
  roleLabel,
  parseRisks,
} from '@/lib/governance';

const { Text } = Typography;

type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
type ApprovalScope = 'todo' | 'all' | 'mine';

interface ChangeRequestItem {
  approval?: ApprovalPreview;
  id: number;
  type: string;
  status: RequestStatus;
  targetUserId: number;
  targetUsername: string;
  fromRole: string;
  toRole: string;
  reason: string | null;
  risks: string | null;
  requesterId: number;
  requesterUsername: string;
  decidedByUsername: string | null;
  decidedAt: string | null;
  createdAt: string;
}

interface UserOption {
  id: number;
  username: string;
  role: string;
  status?: number;
}

interface GovStats {
  scope?: 'all' | 'mine';
  pending: number;
  approved: number;
  rejected: number;
  withdrawn?: number;
  decided: number;
  totalChanges: number;
  activeGrants: number | null;
  expiredGrants: number | null;
  revokedGrants: number | null;
  autoReclaimRate: number | null;
}

const statuses: Record<RequestStatus, string> = {
  PENDING: '待审批',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  WITHDRAWN: '已撤回',
};

const STATUS_OPTIONS: Array<{ value: RequestStatus; label: string }> = [
  { value: 'PENDING', label: '待审批' },
  { value: 'APPROVED', label: '已通过' },
  { value: 'REJECTED', label: '已驳回' },
  { value: 'WITHDRAWN', label: '已撤回' },
];

type ActionMode = 'approve' | 'reject' | 'withdraw';
type RequestForm = { targetUserId: number; toRole: 'ADMIN' | 'USER'; reason?: string };

function RoleDiff({ from, to }: { from: string; to: string }) {
  return <Space size={6} wrap>{roleLabel(from)}<ArrowRightOutlined />{roleLabel(to)}</Space>;
}

function PermissionChanges({
  label,
  permissions,
  variant,
}: {
  label: string;
  permissions: string[];
  variant: 'add' | 'remove';
}) {
  if (!permissions.length) return null;
  const isRemove = variant === 'remove';
  return (
    <div className={styles.changes}>
      <div className={styles.changeHeading}>
        <span className={isRemove ? styles.changeHeadingRemove : styles.changeHeadingLabel}>{label}</span>
        <span>{permissions.length} 项</span>
      </div>
      <ul className={styles.permissionList} aria-label={label}>
        {permissions.map((name) => (
          <li key={name} className={styles.permissionItem}>
            <span className={`${styles.permSign} ${isRemove ? styles.permSignRemove : ''}`} aria-hidden="true">
              {isRemove ? '−' : '+'}
            </span>
            <span>{name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Impact({ from, to, roles, customRoles }: { from: string; to: string; roles: RolePermissions; customRoles?: string[] }) {
  if (!roles[from] || !roles[to]) return <Text type="secondary">未读取到角色权限，请刷新后核对</Text>;
  const { added, removed } = roleChanges(from, to, roles);
  const canTempGrant = roles[to].includes(PERMISSIONS.TEMP_GRANT) && !roles[from].includes(PERMISSIONS.TEMP_GRANT);
  return (
    <>
      {added.length > 0 || removed.length > 0 ? (
        <div className={styles.changesGrid}>
          <PermissionChanges label="新增权限" permissions={added} variant="add" />
          <PermissionChanges label="移除权限" permissions={removed} variant="remove" />
        </div>
      ) : (
        <Text type="secondary">权限无变化</Text>
      )}
      {!customRoles && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {to === 'USER' ? '降级将同时移除自定义角色' : '升级将保留自定义角色'}
        </Text>
      )}
      {(!!customRoles?.length || canTempGrant) && (
        <div className={styles.noticeRow}>
          {!!customRoles?.length && (
            <span className={styles.noticeTag}>
              {to === 'USER' ? '移除自定义角色' : '保留自定义角色'} · {customRoles.join('、')}
            </span>
          )}
          {canTempGrant && (
            <span className={styles.noticeTag}>可授予临时管理员</span>
          )}
        </div>
      )}
    </>
  );
}

export default function ApprovalsContent() {
  const { hasPermission } = usePermission();
  const { user: authUser } = useAuthContext();
  const compact = !Grid.useBreakpoint().md;
  const canApprove = hasPermission(PERMISSIONS.CHANGE_APPROVE);
  const canSubmit = hasPermission(PERMISSIONS.CHANGE_SUBMIT);

  const [scope, setScope] = useState<ApprovalScope>(canApprove ? 'todo' : 'mine');
  const [statusFilter, setStatusFilter] = useState<RequestStatus | ''>('');
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [currentUserId, setCurrentUserId] = useState<number | null>(authUser?.id ?? null);
  const [roles, setRoles] = useState<RolePermissions>({});
  const [list, setList] = useState<ChangeRequestItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [expanded, setExpanded] = useState<number>();
  const [actionMode, setActionMode] = useState<ActionMode>();
  const [withdrawReason, setWithdrawReason] = useState('');
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [stats, setStats] = useState<GovStats | null>(null);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [query, setQuery] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [moreUsers, setMoreUsers] = useState(false);
  const [userRevision, setUserRevision] = useState(0);
  const [selectedUser, setSelectedUser] = useState<UserOption>();
  const [userError, setUserError] = useState('');
  const [searching, setSearching] = useState(false);
  const [form] = Form.useForm<RequestForm>();
  const selectedToRole = Form.useWatch('toRole', form);
  const fromRolePreview = selectedUser?.role;
  const selectedSuspended = selectedUser?.status !== undefined && selectedUser.status !== 1;

  useEffect(() => {
    if (authUser?.id != null) setCurrentUserId(authUser.id);
  }, [authUser?.id]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadError('');
    setList([]);
    setExpanded(undefined);
    setActionMode(undefined);
    setWithdrawReason('');
    setActionError('');
    request<PageResponse<ChangeRequestItem> & { rolePermissions: RolePermissions; currentUserId?: number }>(
      '/api/change-requests',
      {
        params: {
          scope,
          status: scope === 'todo' ? '' : statusFilter,
          keyword: keyword.trim(),
          page,
          pageSize: 10,
        },
        signal,
      },
    ).then(({ data }) => {
      if (signal.aborted) return;
      setRoles(data.rolePermissions ?? {});
      if (typeof data.currentUserId === 'number') setCurrentUserId(data.currentUserId);
      setTotal(data.total);
      if (!data.list.length && page > 1) setPage(Math.max(1, Math.ceil(data.total / 10)));
      else setList(data.list);
    }).catch((error) => {
      if (!signal.aborted) setLoadError(error instanceof Error ? error.message : '无法读取申请');
    }).finally(() => {
      if (!signal.aborted) {
        setLoading(false);
        setHasLoaded(true);
      }
    });
    return () => controller.abort();
  }, [scope, statusFilter, keyword, page, revision]);

  useEffect(() => {
    const controller = new AbortController();
    request<GovStats>('/api/governance/stats', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setStats(data); })
      .catch(() => { if (!controller.signal.aborted) setStats(null); });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setSearching(true);
    setUserError('');
    if (userPage === 1) {
      setUsers([]);
      setMoreUsers(false);
    }
    const timer = setTimeout(() => {
      request<PageResponse<UserOption>>('/api/users', {
        params: { username: query.trim(), page: userPage, pageSize: 100 }, signal,
      }).then(({ data }) => {
        if (signal.aborted) return;
        const eligible = data.list.filter((u) => u.role !== 'SUPER_ADMIN');
        setUsers(current => {
          if (userPage === 1) return eligible;
          const seen = new Set(current.map(u => u.id));
          return [...current, ...eligible.filter(u => !seen.has(u.id))];
        });
        setMoreUsers(data.page * data.pageSize < data.total);
      }).catch((e) => {
        if (!signal.aborted) setUserError(e instanceof Error ? e.message : '无法读取用户列表');
      }).finally(() => { if (!signal.aborted) setSearching(false); });
    }, query && userPage === 1 ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, userPage, userRevision]);

  const refresh = () => setRevision((value) => value + 1);

  const submit = async (values: RequestForm) => {
    if (
      submitting
      || searching
      || !fromRolePreview
      || selectedUser?.id !== values.targetUserId
      || fromRolePreview === values.toRole
      || (selectedSuspended && values.toRole === 'ADMIN')
    ) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      await request('/api/change-requests', {
        method: 'POST',
        data: { type: 'ASSIGN_ROLE', expectedUsername: selectedUser.username, ...values, reason: values.reason?.trim() },
      });
      message.success('已提交角色变更申请');
      setOpen(false);
      setPage(1);
      setStatusFilter('');
      setKeywordInput('');
      setKeyword('');
      setScope('mine');
      refresh();
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : '未能提交申请，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const decide = async ({ id, approval }: ChangeRequestItem) => {
    if (!canApprove || acting || (actionMode !== 'approve' && actionMode !== 'reject') || expanded !== id || (actionMode === 'approve' && !approval)) return;
    setActing(true);
    try {
      const res = await request<boolean>(`/api/change-requests/${id}/decision`, {
        method: 'POST', data: { decision: actionMode, approvalVersion: actionMode === 'approve' ? approval?.version : undefined },
      });
      message.success(res.message);
      refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '无法确认审批结果，请核对最新记录');
    } finally {
      setActing(false);
      setActionMode(undefined);
    }
  };

  const withdraw = async (item: ChangeRequestItem) => {
    if (acting || actionMode !== 'withdraw' || expanded !== item.id) return;
    setActing(true);
    try {
      const trimmed = withdrawReason.trim();
      const res = await request<boolean>(`/api/change-requests/${item.id}/withdraw`, {
        method: 'POST',
        data: trimmed ? { reason: trimmed } : {},
      });
      message.success(res.message || '已撤回申请');
      setWithdrawReason('');
      refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '撤回失败，请刷新后核对');
    } finally {
      setActing(false);
      setActionMode(undefined);
    }
  };

  const columns: ColumnsType<ChangeRequestItem> = [
    { title: '变更对象', dataIndex: 'targetUsername', ellipsis: true },
    {
      title: '角色变更', key: 'diff', responsive: ['md'], width: 204,
      render: (_, r) => <RoleDiff from={r.fromRole} to={r.toRole} />,
    },
    { title: '申请人', dataIndex: 'requesterUsername', responsive: ['md'], ellipsis: true },
    {
      title: '状态', dataIndex: 'status', width: 100,
      render: (status: RequestStatus) => (
        <span
          className={
            status === 'PENDING'
              ? styles.attention
              : status === 'REJECTED'
                ? styles.rejected
                : status === 'WITHDRAWN'
                  ? styles.muted
                  : undefined
          }
        >
          {statuses[status] ?? status}
        </span>
      ),
    },
    { title: '提交时间', dataIndex: 'createdAt', responsive: ['md'], width: 188, render: formatDateTime },
  ];

  function details(r: ChangeRequestItem) {
    const pending = r.status === 'PENDING';
    const risks = pending ? [] : parseRisks(r.risks);
    const canWithdraw = pending && canSubmit && currentUserId !== null && r.requesterId === currentUserId;
    const hasActions = pending && (canApprove || canWithdraw);

    return (
      <div className={styles.details}>
        <div className={styles.line}><span>账号</span><span>{r.targetUsername} <Text type="secondary">#{r.targetUserId}</Text></span></div>
        {compact && (
          <>
            <div className={styles.line}><span>角色变更</span><RoleDiff from={r.fromRole} to={r.toRole} /></div>
            <div className={styles.line}><span>申请人</span><span>{r.requesterUsername}<br />{formatDateTime(r.createdAt)}</span></div>
          </>
        )}
        <div className={styles.line}><span>变更理由</span><span className={styles.reason}>{r.reason || '未填写'}</span></div>
        {pending && (canApprove && !r.approval
          ? <Text type="secondary">账号或角色信息已变化，请刷新后核对</Text>
          : <Impact roles={r.approval?.roles ?? roles} customRoles={r.approval?.customRoles} from={r.fromRole} to={r.toRole} />)}
        {risks.map((risk) => (
          <Text type="secondary" key={risk.text}>申请时提示　{risk.text}</Text>
        ))}
        {!pending && (
          <Text type="secondary">
            {r.decidedByUsername || r.requesterUsername}　{formatDateTime(r.decidedAt)}　{statuses[r.status] ?? r.status}
          </Text>
        )}
        {hasActions && (
          actionError ? (
            <div className={styles.actions} role="alert">
              <span>{actionError}</span>
              <Button onClick={refresh}>刷新申请列表</Button>
            </div>
          ) : actionMode === 'withdraw' ? (
            <div className={styles.actions}>
              <span role="status">撤回对 {r.targetUsername} 的角色变更申请？</span>
              <Input
                className={styles.withdrawInput}
                placeholder="可选：填写撤回说明"
                maxLength={200}
                disabled={acting}
                value={withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value)}
                onPressEnter={() => void withdraw(r)}
              />
              <Space wrap>
                <Button disabled={acting} onClick={() => { setActionMode(undefined); setWithdrawReason(''); }}>
                  返回
                </Button>
                <Button type="primary" danger loading={acting} onClick={() => void withdraw(r)}>
                  确认撤回申请
                </Button>
              </Space>
            </div>
          ) : actionMode ? (
            <div className={styles.actions}>
              <span role="status">{actionMode === 'approve'
                ? `批准将 ${r.targetUsername} 改为${roleLabel(r.toRole)}？`
                : `驳回对 ${r.targetUsername} 的变更申请？`}</span>
              <Space wrap>
                <Button autoFocus disabled={acting} onClick={() => setActionMode(undefined)}>返回核对</Button>
                <Button type="primary" danger={actionMode === 'reject'} loading={acting} onClick={() => void decide(r)}>
                  {actionMode === 'approve' ? `批准改为${roleLabel(r.toRole)}` : '确认驳回申请'}
                </Button>
              </Space>
            </div>
          ) : (
            <div className={styles.actions}>
              {canWithdraw && (
                <Button onClick={() => { setWithdrawReason(''); setActionMode('withdraw'); }}>
                  撤回申请
                </Button>
              )}
              {canApprove && (
                <>
                  <Button onClick={() => setActionMode('reject')}>驳回申请</Button>
                  {r.approval
                    ? <Button type="primary" onClick={() => setActionMode('approve')}>批准申请</Button>
                    : <Button onClick={refresh}>刷新角色权限</Button>}
                </>
              )}
            </div>
          )
        )}
      </div>
    );
  }

  const tabItems = canApprove
    ? [
        { key: 'todo', label: '待我审批' },
        { key: 'all', label: '全部记录' },
        { key: 'mine', label: '我发起的' },
      ]
    : [{ key: 'mine', label: '我发起的' }];

  const hasActiveFilters = Boolean(keyword.trim() || (scope !== 'todo' && statusFilter));

  const emptyText = loading
    ? '正在读取申请'
    : hasActiveFilters
      ? '当前筛选条件下没有匹配的申请'
      : scope === 'todo'
        ? '暂无待审批的申请'
        : scope === 'all'
          ? '暂无角色变更记录'
          : '还没有提交过申请';

  return (
    <Card
      variant="borderless"
      title="审批中心"
      extra={
        <Button type="primary" icon={<PlusOutlined />} disabled={acting || !canSubmit || !hasPermission(PERMISSIONS.USER_VIEW)} onClick={() => {
          form.resetFields();
          setSelectedUser(undefined);
          setSubmitError('');
          setQuery('');
          setUserPage(1);
          setUsers([]);
          setOpen(true);
        }}>
          发起角色变更
        </Button>
      }
    >
      {!hasLoaded && loading ? (
        <div aria-busy="true" aria-label="正在加载审批记录">
          <div className={styles.stats}>
            {[0, 1, 2, 3].map((idx) => (
              <Skeleton.Input key={idx} active size="small" style={{ width: 72 }} />
            ))}
          </div>
          <div className={styles.filterRow}>
            <Skeleton.Input active size="default" style={{ width: 220 }} />
            <Skeleton.Input active size="default" style={{ width: 132 }} />
            <Skeleton.Button active size="default" style={{ width: 64 }} />
          </div>
          <div className={styles.skeletonTable}>
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className={styles.skeletonRow}>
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
          {stats ? (
            <div className={styles.stats}>
              <span className={stats.pending > 0 ? styles.attention : undefined}>待审批 {stats.pending}</span>
              <span>已通过 {stats.approved}</span>
              <span>已驳回 {stats.rejected}</span>
              <span>已撤回 {stats.withdrawn ?? 0}</span>
              {stats.activeGrants != null && stats.expiredGrants != null && (
                <details>
                  <summary>临时授权统计</summary>
                  未回收 {stats.activeGrants}　已自动回收 {stats.expiredGrants}　自动回收占比 {stats.autoReclaimRate == null ? '—' : stats.autoReclaimRate + '%'}
                </details>
              )}
            </div>
          ) : (
            <div className={styles.stats} aria-hidden="true" />
          )}
          <Tabs
            activeKey={scope}
            onChange={(k) => {
              const nextScope = k as ApprovalScope;
              setPage(1);
              if (nextScope === 'todo') setStatusFilter('');
              setScope(nextScope);
            }}
            items={tabItems.map((item) => ({ ...item, disabled: acting }))}
          />

          <div className={styles.filterRow}>
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: 'var(--text-tertiary)' }} />}
              placeholder="搜索变更对象或申请人"
              style={{ width: 220 }}
              disabled={acting}
              value={keywordInput}
              onChange={(e) => {
                setKeywordInput(e.target.value);
                if (!e.target.value) {
                  setPage(1);
                  setKeyword('');
                }
              }}
              onPressEnter={() => {
                setPage(1);
                setKeyword(keywordInput.trim());
              }}
            />
            {scope !== 'todo' && (
              <Select
                allowClear
                placeholder="全部状态"
                style={{ width: 132 }}
                disabled={acting}
                value={statusFilter || undefined}
                onChange={(value) => {
                  setPage(1);
                  setStatusFilter((value || '') as RequestStatus | '');
                }}
                options={STATUS_OPTIONS}
              />
            )}
            <Button
              disabled={acting}
              onClick={() => {
                setPage(1);
                setKeyword(keywordInput.trim());
              }}
            >
              查询
            </Button>
            {hasActiveFilters && (
              <Button
                disabled={acting}
                onClick={() => {
                  setPage(1);
                  setKeywordInput('');
                  setKeyword('');
                  setStatusFilter('');
                }}
              >
                重置
              </Button>
            )}
          </div>

          {loadError ? (
            <Alert type="error" message={loadError} action={<Button onClick={refresh}>重新加载</Button>} />
          ) : (
            <Table<ChangeRequestItem>
              rowKey="id"
              loading={loading}
              columns={columns}
              dataSource={list}
              rowClassName={styles.requestRow}
              scroll={compact ? undefined : { x: 800 }}
              size={compact ? 'small' : 'middle'}
              locale={{ emptyText }}
              pagination={{ current: page, total, pageSize: 10, onChange: setPage, disabled: acting, hideOnSinglePage: true, showSizeChanger: false }}
              expandable={{
                expandRowByClick: true,
                columnWidth: 48,
                expandedRowKeys: expanded === undefined ? [] : [expanded],
                onExpand: (next, r) => {
                  if (acting) return;
                  setActionMode(undefined);
                  setWithdrawReason('');
                  setActionError('');
                  setExpanded(next ? r.id : undefined);
                },
                expandIcon: ({ expanded: showing, onExpand, record }) => (
                  <Button type="text" size="small" disabled={acting}
                    aria-label={`${showing ? '收起' : '查看'} ${record.targetUsername} 的角色申请`}
                    aria-expanded={showing} onClick={(e) => { e.stopPropagation(); onExpand(record, e); }}>
                    {showing ? '−' : '+'}
                  </Button>
                ),
                expandedRowRender: details,
              }}
            />
          )}
        </>
      )}

      <Modal
        title="发起角色变更"
        open={open}
        onCancel={() => { if (!submitting) setOpen(false); }}
        onOk={() => form.submit()}
        okButtonProps={{
          disabled:
            searching
            || !fromRolePreview
            || !selectedToRole
            || selectedToRole === fromRolePreview
            || (selectedSuspended && selectedToRole === 'ADMIN'),
        }}
        cancelButtonProps={{ disabled: submitting }}
        closable={!submitting}
        okText="提交变更申请"
        cancelText="取消"
        confirmLoading={submitting}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" autoComplete="off" onFinish={submit} disabled={submitting}>
          {userError && <Alert type="error" message={userError}
            action={<Button onClick={() => setUserRevision(n => n + 1)}>重新读取用户</Button>} />}
          <Form.Item
            label="目标用户"
            name="targetUserId"
            rules={[{ required: true, message: '请选择用户' }]}
          >
            <Select
              onChange={(id) => {
                setSelectedUser(users.find((user) => user.id === id));
                form.resetFields(['toRole']);
              }}
              showSearch
              placeholder="输入用户名搜索"
              filterOption={false}
              onSearch={value => {
                setSelectedUser(undefined);
                form.setFieldValue('targetUserId', undefined);
                form.setFieldValue('toRole', undefined);
                setQuery(value);
                setUserPage(1);
              }}
              loading={searching}
              popupRender={menu => (
                <>
                  {menu}
                  {moreUsers && !userError && <Button block type="text" loading={searching}
                    onMouseDown={e => e.preventDefault()} onClick={() => setUserPage(n => n + 1)}>加载更多用户</Button>}
                </>
              )}
              notFoundContent={searching ? '正在查找用户' : userError ? '无法读取用户' : moreUsers ? '本页无可变更的用户' : '没有匹配的用户'}
              options={users.map((u) => ({
                value: u.id,
                label: `${u.username}（当前：${roleLabel(u.role)}${u.status === 0 ? ' · 已停用' : ''}）`,
              }))}
            />
          </Form.Item>
          <Form.Item
            label="目标角色"
            name="toRole"
            rules={[{ required: true, message: '请选择目标角色' }]}
            extra={selectedSuspended ? '该账号已停用，不能提升为管理员' : undefined}
          >
            <Select
              placeholder="选择目标角色"
              options={[
                { value: 'ADMIN', label: '管理员', disabled: fromRolePreview === 'ADMIN' || selectedSuspended },
                { value: 'USER', label: '普通用户', disabled: fromRolePreview === 'USER' },
              ]}
            />
          </Form.Item>

          {fromRolePreview && selectedToRole && fromRolePreview !== selectedToRole && (
            <div className={styles.details}>
              <RoleDiff from={fromRolePreview} to={selectedToRole} />
              <Impact roles={roles} from={fromRolePreview} to={selectedToRole} />
            </div>
          )}

          <Form.Item label="变更理由" name="reason">
            <Input.TextArea rows={3} placeholder="例如，接手门店运营，需要维护员工账号" />
          </Form.Item>
          {submitError && <Alert type="error" message={submitError} />}
        </Form>
      </Modal>
    </Card>
  );
}
