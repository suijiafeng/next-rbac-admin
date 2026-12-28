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
  Space,
  Table,
  Tabs,
  Typography,
  message,
} from 'antd';
import {
  ArrowRightOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { request } from '@/lib/request';
import { usePermission } from '@/hooks/usePermission';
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

interface ChangeRequestItem {
  approval?: ApprovalPreview;
  id: number;
  type: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  targetUserId: number;
  targetUsername: string;
  fromRole: string;
  toRole: string;
  reason: string | null;
  risks: string | null;
  requesterUsername: string;
  decidedByUsername: string | null;
  decidedAt: string | null;
  createdAt: string;
}

interface UserOption {
  id: number;
  username: string;
  role: string;
}

interface GovStats {
  pending: number;
  approved: number;
  rejected: number;
  decided: number;
  totalChanges: number;
  activeGrants: number;
  expiredGrants: number;
  revokedGrants: number;
  autoReclaimRate: number | null;
}

const statuses = { PENDING: '待审批', APPROVED: '已通过', REJECTED: '已驳回' };
type Decision = 'approve' | 'reject';
type RequestForm = { targetUserId: number; toRole: 'ADMIN' | 'USER'; reason?: string };

function RoleDiff({ from, to }: { from: string; to: string }) {
  return <Space size={6} wrap>{roleLabel(from)}<ArrowRightOutlined />{roleLabel(to)}</Space>;
}

function PermissionChanges({ label, permissions }: { label: string; permissions: string[] }) {
  if (!permissions.length) return null;
  return (
    <div className={styles.changes}>
      <div className={styles.changeHeading}>
        <span>{label}</span>
        <span>{permissions.length} 项</span>
      </div>
      <ul className={styles.permissionList} aria-label={label}>
        {permissions.map(name => <li key={name}>{name}</li>)}
      </ul>
    </div>
  );
}

function Impact({ from, to, roles, customRoles }: { from: string; to: string; roles: RolePermissions; customRoles?: string[] }) {
  if (!roles[from] || !roles[to]) return <Text type="secondary">未读取到角色权限，请刷新后核对</Text>;
  const { added, removed } = roleChanges(from, to, roles);
  return (
    <>
      <PermissionChanges label="新增权限" permissions={added} />
      <PermissionChanges label="移除权限" permissions={removed} />
      {!added.length && !removed.length && <Text type="secondary">权限没有变化</Text>}
      {!customRoles && <Text type="secondary">仅比较内置角色，{to === 'USER' ? '降级将移除自定义角色' : '升级将保留自定义角色'}</Text>}
      {!!customRoles?.length && (
        <span className={styles.attention}>
          {to === 'USER' ? '将移除自定义角色' : '将保留并计入自定义角色权限'}　{customRoles.join('、')}
        </span>
      )}
      {roles[to].includes(PERMISSIONS.TEMP_GRANT) && !roles[from].includes(PERMISSIONS.TEMP_GRANT) && (
        <span className={styles.attention}>该账号将能把其他用户临时提升为管理员</span>
      )}
    </>
  );
}

export default function ApprovalsContent() {
  const { hasPermission } = usePermission();
  const compact = !Grid.useBreakpoint().md;
  const canApprove = hasPermission(PERMISSIONS.CHANGE_APPROVE);

  const [scope, setScope] = useState<'todo' | 'mine'>(canApprove ? 'todo' : 'mine');
  const [roles, setRoles] = useState<RolePermissions>({});
  const [list, setList] = useState<ChangeRequestItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [expanded, setExpanded] = useState<number>();
  const [decision, setDecision] = useState<Decision>();
  const [deciding, setDeciding] = useState(false);
  const [decisionError, setDecisionError] = useState('');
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

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadError('');
    setList([]);
    setExpanded(undefined);
    setDecision(undefined);
    setDecisionError('');
    request<PageResponse<ChangeRequestItem> & { rolePermissions: RolePermissions }>('/api/change-requests', {
      params: { scope, page, pageSize: 10 }, signal,
    }).then(({ data }) => {
      if (signal.aborted) return;
      setRoles(data.rolePermissions ?? {});
      setTotal(data.total);
      if (!data.list.length && page > 1) setPage(Math.max(1, Math.ceil(data.total / 10)));
      else setList(data.list);
    }).catch((error) => {
      if (!signal.aborted) setLoadError(error instanceof Error ? error.message : '无法读取申请');
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [scope, page, revision]);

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
    if (submitting || searching || !fromRolePreview || selectedUser?.id !== values.targetUserId || fromRolePreview === values.toRole) return;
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
      setScope('mine');
      refresh();
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : '未能提交申请，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const decide = async ({ id, approval }: ChangeRequestItem) => {
    if (!canApprove || deciding || !decision || expanded !== id || (decision === 'approve' && !approval)) return;
    setDeciding(true);
    try {
      const res = await request<boolean>(`/api/change-requests/${id}/decision`, {
        method: 'POST', data: { decision, approvalVersion: decision === 'approve' ? approval?.version : undefined },
      });
      message.success(res.message);
      refresh();
    } catch (e) {
      setDecisionError(e instanceof Error ? e.message : '无法确认审批结果，请核对最新记录');
    } finally {
      setDeciding(false);
      setDecision(undefined);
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
      render: (status: ChangeRequestItem['status']) => (
        <span className={status === 'PENDING' ? styles.attention : undefined}>{statuses[status]}</span>
      ),
    },
    { title: '提交时间', dataIndex: 'createdAt', responsive: ['md'], width: 188, render: formatDateTime },
  ];

  function details(r: ChangeRequestItem) {
    const pending = r.status === 'PENDING';
    const risks = pending ? [] : parseRisks(r.risks);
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
        {!pending && <Text type="secondary">{r.decidedByUsername}　{formatDateTime(r.decidedAt)}　{statuses[r.status]}</Text>}
        {pending && canApprove && (
          decisionError ? (
            <div className={styles.actions} role="alert">
              <span>{decisionError}</span>
              <Button onClick={refresh}>刷新申请列表</Button>
            </div>
          ) : decision ? (
            <div className={styles.actions}>
              <span role="status">{decision === 'approve'
                ? `将 ${r.targetUsername} 改为${roleLabel(r.toRole)}，批准后立即生效。`
                : `驳回后不会修改 ${r.targetUsername} 的当前角色。`}</span>
              <Space wrap>
                <Button autoFocus disabled={deciding} onClick={() => setDecision(undefined)}>返回核对</Button>
                <Button type="primary" danger={decision === 'reject'} loading={deciding} onClick={() => decide(r)}>
                  {decision === 'approve' ? `批准改为${roleLabel(r.toRole)}` : '确认驳回申请'}
                </Button>
              </Space>
            </div>
          ) : (
            <div className={styles.actions}>
              <Button onClick={() => setDecision('reject')}>驳回申请</Button>
              {r.approval
                ? <Button type="primary" onClick={() => setDecision('approve')}>批准申请</Button>
                : <Button onClick={refresh}>刷新角色权限</Button>}
            </div>
          )
        )}
      </div>
    );
  }

  const tabItems = canApprove
    ? [
        { key: 'todo', label: '待我审批' },
        { key: 'mine', label: '我发起的' },
      ]
    : [{ key: 'mine', label: '我发起的' }];

  return (
    <Card
      variant="borderless"
      title="审批中心"
      extra={
        <Button type="primary" icon={<PlusOutlined />} disabled={deciding || !hasPermission(PERMISSIONS.CHANGE_SUBMIT) || !hasPermission(PERMISSIONS.USER_VIEW)} onClick={() => {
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
      {stats && (
        <div className={styles.stats}>
          <span className={stats.pending > 0 ? styles.attention : undefined}>待审批 {stats.pending}</span>
          <span>已通过 {stats.approved}</span>
          <span>已驳回 {stats.rejected}</span>
          <details>
            <summary>临时授权统计</summary>
            未回收 {stats.activeGrants}　已自动回收 {stats.expiredGrants}　自动回收占比 {stats.autoReclaimRate == null ? '—' : stats.autoReclaimRate + '%'}
          </details>
        </div>
      )}
      <Tabs
        activeKey={scope}
        onChange={(k) => { setPage(1); setScope(k as 'todo' | 'mine'); }}
        items={tabItems.map((item) => ({ ...item, disabled: deciding }))}
      />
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
          locale={{ emptyText: loading ? '正在读取申请' : scope === 'todo' ? '暂无待审批的申请' : '还没有提交过申请' }}
          pagination={{ current: page, total, pageSize: 10, onChange: setPage, disabled: deciding, hideOnSinglePage: true, showSizeChanger: false }}
          expandable={{
            expandRowByClick: true,
            columnWidth: 48,
            expandedRowKeys: expanded === undefined ? [] : [expanded],
            onExpand: (next, r) => {
              if (deciding) return;
              setDecision(undefined);
              setDecisionError('');
              setExpanded(next ? r.id : undefined);
            },
            expandIcon: ({ expanded: showing, onExpand, record }) => (
              <Button type="text" size="small" disabled={deciding}
                aria-label={`${showing ? '收起' : '查看'} ${record.targetUsername} 的角色申请`}
                aria-expanded={showing} onClick={(e) => { e.stopPropagation(); onExpand(record, e); }}>
                {showing ? '−' : '+'}
              </Button>
            ),
            expandedRowRender: details,
          }}
        />
      )}

      <Modal
        title="发起角色变更"
        open={open}
        onCancel={() => { if (!submitting) setOpen(false); }}
        onOk={() => form.submit()}
        okButtonProps={{ disabled: searching || !fromRolePreview || !selectedToRole || selectedToRole === fromRolePreview }}
        cancelButtonProps={{ disabled: submitting }}
        closable={!submitting}
        okText="提交审批"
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
                label: `${u.username}（当前：${roleLabel(u.role)}）`,
              }))}
            />
          </Form.Item>
          <Form.Item
            label="目标角色"
            name="toRole"
            rules={[{ required: true, message: '请选择目标角色' }]}
          >
            <Select
              placeholder="选择目标角色"
              options={[
                { value: 'ADMIN', label: '管理员', disabled: fromRolePreview === 'ADMIN' },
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
