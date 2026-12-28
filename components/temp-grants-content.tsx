'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { InfoCircleOutlined, PlusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { request } from '@/lib/request';
import type { PageResponse } from '@/types/request';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/constants/permission';
import {
  roleLabel,
  evalTempGrantRisks,
  conditionLabel,
  type Risk,
} from '@/lib/governance';

const { Text } = Typography;

interface TempGrantItem {
  id: number;
  userId: number;
  username: string;
  grantedRole: string;
  fromRole: string;
  condition: string | null;
  reason: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  effective: boolean;
  grantedByUsername: string;
  grantedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedByUsername: string | null;
}

interface UserOption {
  id: number;
  username: string;
  role: string;
  status: number;
}

const STATUS_TAG: Record<string, { color: string; text: string }> = {
  ACTIVE: { color: 'processing', text: '生效中' },
  SUSPENDED: { color: 'default', text: '已挂起' },
  EXPIRED: { color: 'default', text: '已过期' },
  REVOKED: { color: 'error', text: '已回收' },
};

const HOUR_OPTIONS = [1, 2, 4, 8, 24].map((h) => ({ value: h, label: `${h} 小时` }));
const PAGE_SIZE = 10;

function remaining(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms < 0) return '已到期';
  if (ms < 60_000) return '剩余不足 1 分钟';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `剩 ${h} 小时 ${m} 分` : `剩 ${m} 分`;
}

export default function TempGrantsContent() {
  const { hasPermission } = usePermission();
  const canRevoke = hasPermission(PERMISSIONS.TEMP_REVOKE);

  const [list, setList] = useState<TempGrantItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [clockOffset, setClockOffset] = useState(0);
  const now = Date.now() + clockOffset;
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const refresh = () => setRevision(value => value + 1);
  const [loading, setLoading] = useState(false);
  const [revoking, setRevoking] = useState<number | null>(null);

  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [query, setQuery] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [moreUsers, setMoreUsers] = useState(false);
  const [searching, setSearching] = useState(false);
  const [userError, setUserError] = useState('');
  const [userRevision, setUserRevision] = useState(0);
  const [form] = Form.useForm<{
    targetUserId: number;
    hours: number;
    reason?: string;
    businessHoursOnly?: boolean;
  }>();
  const hours = Form.useWatch('hours', form);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadError('');
    setList([]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    request<PageResponse<TempGrantItem> & { serverTime: number; refreshAfter: number | null }>('/api/temp-grants', {
      params: { page, pageSize: PAGE_SIZE }, signal,
    }).then(({ data }) => {
      if (signal.aborted) return;
      setTotal(data.total);
      setClockOffset(data.serverTime - Date.now());
      if (data.refreshAfter != null) timer = setTimeout(refresh, Math.max(1000, data.refreshAfter));
      if (!data.list.length && page > 1) setPage(Math.max(1, Math.ceil(data.total / PAGE_SIZE)));
      else setList(data.list);
    }).catch(error => {
      if (!signal.aborted) setLoadError(error instanceof Error ? error.message : '无法读取临时授权');
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [page, revision]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setSearching(true);
    setUserError('');
    if (userPage === 1) setUsers([]);
    const timer = setTimeout(() => {
      request<PageResponse<UserOption>>('/api/users', {
        params: { username: query.trim(), status: 1, page: userPage, pageSize: 50 }, signal,
      }).then(({ data }) => {
        if (signal.aborted) return;
        const eligible = data.list.filter(user => user.status === 1 && user.role === 'USER');
        setUsers(current => userPage === 1 ? eligible : [...current, ...eligible]);
        setMoreUsers(data.page * data.pageSize < data.total);
      }).catch(error => {
        if (!signal.aborted) setUserError(error instanceof Error ? error.message : '无法读取用户列表');
      }).finally(() => { if (!signal.aborted) setSearching(false); });
    }, query && userPage === 1 ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, userPage, userRevision]);

  const openModal = () => {
    form.resetFields();
    setQuery('');
    setUserPage(1);
    setMoreUsers(false);
    setUsers([]);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields().catch(() => undefined);
    if (!values || submitting || searching || !users.some(u => u.id === values.targetUserId)) return;
    setSubmitting(true);
    try {
      const res = await request('/api/temp-grants', {
        method: 'POST',
        data: {
          targetUserId: values.targetUserId,
          grantedRole: 'ADMIN',
          hours: values.hours,
          reason: values.reason,
          businessHoursOnly: values.businessHoursOnly || false,
        },
      });
      message.success(res.message || '已授予');
      setOpen(false);
      setPage(1);
      refresh();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '授予失败');
    } finally {
      setSubmitting(false);
    }
  };

  const revoke = async (id: number) => {
    setRevoking(id);
    try {
      await request(`/api/temp-grants/${id}/revoke`, { method: 'POST' });
      message.success('已回收');
      refresh();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '回收失败');
    } finally {
      setRevoking(null);
    }
  };

  const previewRisks: Risk[] = hours
    ? evalTempGrantRisks({ grantedRole: 'ADMIN', hours })
    : [];

  const columns: ColumnsType<TempGrantItem> = [
    { title: '用户', dataIndex: 'username', width: 130, render: (v: string) => <Text strong>{v}</Text> },
    {
      title: '临时角色',
      dataIndex: 'grantedRole',
      width: 110,
      render: (v: string) => <Tag color="blue">{roleLabel(v)}</Tag>,
    },
    {
      title: '生效约束',
      dataIndex: 'condition',
      width: 190,
      render: (c: string | null) => c
        ? <Tooltip title="按服务器时间判断"><Tag>{conditionLabel(c)}</Tag></Tooltip>
        : <Text type="secondary">无约束</Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (s: string, r) => {
        const status = s !== 'ACTIVE' ? s : new Date(r.expiresAt).getTime() < now ? 'EXPIRED' : r.effective ? 'ACTIVE' : 'SUSPENDED';
        const t = STATUS_TAG[status] ?? { color: 'default', text: s };
        return <Tag color={t.color}>{t.text}</Tag>;
      },
    },
    { title: '授予人', dataIndex: 'grantedByUsername', width: 120 },
    {
      title: '到期时间',
      dataIndex: 'expiresAt',
      width: 220,
      render: (v: string, r) => (
        <Space direction="vertical" size={0}>
          <Text>{new Date(v).toLocaleString('zh-CN')}</Text>
          {r.status === 'ACTIVE' && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {remaining(v, now)}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      fixed: 'right',
      render: (_, r) => {
        if (r.status !== 'ACTIVE' || !canRevoke || new Date(r.expiresAt).getTime() < now) {
          return <Text type="secondary">—</Text>;
        }
        return (
          <Button
            type="link"
            size="small"
            danger
            icon={<ThunderboltOutlined />}
            loading={revoking === r.id}
            onClick={() => revoke(r.id)}
          >
            立即回收
          </Button>
        );
      },
    },
  ];

  return (
    <Card
      variant="borderless"
      title={
        <Space size={6}>
          <span>临时授权</span>
          <Tooltip title="把普通用户临时提升为管理员，到期由系统自动回收（每次拉取列表与定时任务都会扫描回收）。">
            <InfoCircleOutlined style={{ color: 'var(--text-tertiary)' }} />
          </Tooltip>
        </Space>
      }
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={openModal} disabled={!hasPermission(PERMISSIONS.TEMP_GRANT) || !hasPermission(PERMISSIONS.USER_VIEW)}>
          授予临时权限
        </Button>
      }
    >
      {loadError ? <Alert type="error" message={loadError} action={<Button onClick={refresh}>重新加载</Button>} /> : <Table<TempGrantItem>
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 920 }}
        pagination={{ current: page, total, pageSize: PAGE_SIZE, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        expandable={{
          rowExpandable: (r) => Boolean(r.reason),
          expandedRowRender: (r) => <Text type="secondary">授予理由：{r.reason || '（未填写）'}</Text>,
        }}
      />}

      <Modal
        title="授予临时权限"
        open={open}
        onCancel={() => { if (!submitting) setOpen(false); }}
        okButtonProps={{ disabled: searching || !!userError }}
        onOk={submit}
        okText="确认授予"
        confirmLoading={submitting}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" autoComplete="off" disabled={submitting}>
          {userError && <Alert type="error" message={userError}
            action={<Button onClick={() => setUserRevision(n => n + 1)}>重新读取用户</Button>} />}
          <Form.Item
            label="目标用户"
            name="targetUserId"
            rules={[{ required: true, message: '请选择用户' }]}
          >
            <Select
              showSearch
              placeholder="输入用户名搜索普通用户"
              loading={searching}
              filterOption={false}
              onSearch={value => {
                form.setFieldValue('targetUserId', undefined);
                setQuery(value);
                setUserPage(1);
              }}
              popupRender={menu => (
                <>
                  {menu}
                  {moreUsers && !userError && <Button block type="text" loading={searching}
                    onMouseDown={e => e.preventDefault()} onClick={() => setUserPage(n => n + 1)}>加载更多用户</Button>}
                </>
              )}
              options={users.map((u) => ({ value: u.id, label: u.username }))}
              notFoundContent={searching ? '正在查找用户' : userError ? '无法读取用户' : moreUsers ? '本页无可提升的用户' : '没有可提升的普通用户'}
            />
          </Form.Item>
          <Form.Item label="临时角色">
            <Input value="管理员 (ADMIN)" disabled />
          </Form.Item>
          <Form.Item
            label="有效时长"
            name="hours"
            rules={[{ required: true, message: '请选择时长' }]}
          >
            <Select placeholder="选择有效时长" options={HOUR_OPTIONS} />
          </Form.Item>

          <Form.Item
            label="仅工作时间内生效（ABAC 约束）"
            name="businessHoursOnly"
            valuePropName="checked"
            tooltip="仅在服务器时间 09:00–21:00 生效，时段外自动挂起，到期前仍可回收"
          >
            <Switch checkedChildren="仅工作时间" unCheckedChildren="不限时段" />
          </Form.Item>

          {hours ? (
            <div
              style={{
                marginBottom: 16,
                padding: '10px 12px',
                background: 'var(--fill-quaternary, #fafafa)',
                borderRadius: 8,
              }}
            >
              <Text type="secondary" style={{ marginRight: 8 }}>
                风险：
              </Text>
              {previewRisks.length ? (
                <Space size={4} wrap>
                  {previewRisks.map((r, i) => (
                    <Tag key={i} color={r.level === 'high' ? 'red' : 'orange'}>
                      {r.text}
                    </Tag>
                  ))}
                </Space>
              ) : (
                <Text type="secondary">无</Text>
              )}
            </div>
          ) : null}

          <Form.Item label="授予理由" name="reason">
            <Input.TextArea rows={3} placeholder="简要说明授予原因（便于审计回溯）" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
