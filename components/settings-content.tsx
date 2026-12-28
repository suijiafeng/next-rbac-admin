'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Skeleton,
  Space,
  Switch,
  Table,
  Tag,
  Tabs,
  Tooltip,
  Typography,
} from 'antd';
import {
  AuditOutlined,
  DownloadOutlined,
  GlobalOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import { request } from '@/lib/request';
import { formatDateStampInZone } from '@/lib/format';
import { roleLabel } from '@/lib/governance';
import {
  AUDIT_ACTION_META,
  AUDIT_RISK_LABELS,
  AUDIT_TIME_ZONE,
  getActionLabel,
  getActionRisk,
  parseAuditDetail,
} from '@/lib/audit-meta';
import type { AuthInfo } from '@/types/auth';
import type { UserItem } from '@/types/user';
import type { PageResponse } from '@/types/request';
import type { TabsProps } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import styles from '@/components/settings-content.module.css';

const { Text } = Typography;

interface SystemSettings {
  site_name: string;
  site_description: string;
  site_logo: string;
  session_duration: string;
  max_login_attempts: string;
  allow_register: string;
  maintenance_mode: string;
}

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

const settingsLabelClassName = 'inline-block w-[110px]';

// 角色显示元信息（中文名 + 克制 Tag 颜色）
const ROLE_META: Record<string, { label: string; color: string }> = {
  SUPER_ADMIN: { label: '超级管理员', color: 'geekblue' },
  ADMIN: { label: '管理员', color: 'blue' },
  USER: { label: '普通用户', color: 'default' },
};
const getRoleMeta = (roleName: string) =>
  ROLE_META[roleName] ?? { label: roleName, color: 'default' };

const formatDateTime = (value: string | Date | null | undefined) => {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const getUserPermissionColumns = (options: {
  operatingId: number | null;
  currentUserId: number | null;
  onToggleStatus: (user: UserItem) => void;
  onChangeRole: (user: UserItem, targetRole: 'ADMIN' | 'USER') => void;
  onResetPassword: (user: UserItem) => void;
}): ColumnsType<UserItem> => {
  const { operatingId, currentUserId, onToggleStatus, onChangeRole, onResetPassword } = options;

  return [
    { title: '用户名', dataIndex: 'username', key: 'username', width: 140 },
    { title: '昵称', dataIndex: 'nickname', key: 'nickname', width: 140 },
    {
      title: '邮箱',
      dataIndex: 'email',
      key: 'email',
      ellipsis: true,
      render: (email: string | null) => email || '-',
    },
    {
      title: '角色',
      dataIndex: 'role',
      key: 'role',
      width: 112,
      render: (role: string) => getRoleMeta(role).label,
    },
    {
      title: '加入时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: (v: string) => formatDateTime(v),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: number) =>
        status === 1 ? (
          <Text type="secondary">正常</Text>
        ) : (
          <Tooltip title="已停用，禁止登录及提升为管理员">
            <Tag color="error">已停用</Tag>
          </Tooltip>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 260,
      render: (_value: unknown, user: UserItem) => {
        const isBusy = operatingId === user.id;
        const isSelf = user.id === currentUserId;
        const isSuperAdminRow = user.role === 'SUPER_ADMIN';

        // 角色切换目标：ADMIN ↔ USER；SUPER_ADMIN 不允许切换；已停用账号不允许提升为管理员
        let roleSwitchNode: React.ReactNode = null;
        if (!isSuperAdminRow) {
          const targetRole: 'ADMIN' | 'USER' = user.role === 'ADMIN' ? 'USER' : 'ADMIN';
          const targetLabel = ROLE_META[targetRole].label;
          const isDemote = user.role === 'ADMIN';
          const isSuspendedPromote = !isDemote && user.status !== 1;
          roleSwitchNode = isSuspendedPromote ? (
            <Tooltip title="该账号已停用，启用后才能提升为管理员">
              <Button type="link" size="small" disabled>
                升为管理员
              </Button>
            </Tooltip>
          ) : (
            <Popconfirm
              title={`将 ${user.username} 改为${targetLabel}？`}
              description={isDemote ? '失去管理员权限，账号保留' : '授予管理员权限'}
              onConfirm={() => onChangeRole(user, targetRole)}
              okText={`改为${targetLabel}`}
              cancelText="取消"
              okButtonProps={{ danger: isDemote, loading: isBusy }}
            >
              <Button type="link" size="small" danger={isDemote} disabled={isBusy || isSelf} loading={isBusy}>
                {isDemote ? '降为普通用户' : '升为管理员'}
              </Button>
            </Popconfirm>
          );
        }

        return (
          <Space size="small">
            <Popconfirm
              title={`${user.status === 1 ? '暂停' : '启用'}账号 ${user.username}？`}
              onConfirm={() => onToggleStatus(user)}
              okText={user.status === 1 ? '暂停账号' : '启用账号'}
              cancelText="取消"
              okButtonProps={{ loading: isBusy }}
            >
              <Button type="link" size="small" disabled={isBusy || isSelf || isSuperAdminRow} loading={isBusy}>
                {user.status === 1 ? '暂停' : '启用'}
              </Button>
            </Popconfirm>
            <Popconfirm
              title={`重置 ${user.username} 的密码？`}
              description="生成随机临时密码"
              onConfirm={() => onResetPassword(user)}
              okText="重置密码"
              cancelText="取消"
              okButtonProps={{ loading: isBusy }}
            >
              <Button type="link" size="small" disabled={isBusy || isSelf} loading={isBusy}>
                重置密码
              </Button>
            </Popconfirm>
            {roleSwitchNode}
          </Space>
        );
      },
    },
  ];
};

const SettingsContent = () => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [siteForm] = Form.useForm();
  const [passwordForm] = Form.useForm();
  const [currentRole, setCurrentRole] = useState<string>('');
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);

  const [siteDirty, setSiteDirty] = useState(false);
  const maintenanceOn = Boolean(Form.useWatch('maintenance_mode', siteForm));

  // —— 权限管理 tab：用户 + 角色 —— //
  const [allUsers, setAllUsers] = useState<UserItem[]>([]);
  const [roles, setRoles] = useState<Array<{ id: number; name: string; description: string | null; userCount: number }>>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  // 当前筛选选中的角色名（默认 ADMIN）
  const [selectedRoleName, setSelectedRoleName] = useState<string>('ADMIN');
  const [usersLoading, setUsersLoading] = useState(false);
  const [operatingId, setOperatingId] = useState<number | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);

  // —— 添加分配弹窗 —— //
  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [candidates, setCandidates] = useState<UserItem[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | undefined>();
  // 弹窗里要分配的目标角色（后端 PATCH 仅接受 ADMIN/USER）
  const [addTargetRole, setAddTargetRole] = useState<'ADMIN' | 'USER'>('ADMIN');
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [resetPasswordNotice, setResetPasswordNotice] = useState<{ username: string; password: string } | null>(null);

  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditExporting, setAuditExporting] = useState(false);
  const [auditFilter, setAuditFilter] = useState<string>('');
  const [auditActorFilter, setAuditActorFilter] = useState<string>('');
  const [auditDateRange, setAuditDateRange] = useState<[string, string] | null>(null);
  const [appliedAuditFilters, setAppliedAuditFilters] = useState<{
    action: string;
    actorUsername: string;
    dateRange: [string, string] | null;
  }>({ action: '', actorUsername: '', dateRange: null });
  const [auditPagination, setAuditPagination] = useState({ current: 1, pageSize: 20, total: 0 });
  const [auditDetail, setAuditDetail] = useState<AuditLogItem | null>(null);

  const isSuperAdmin = currentRole === 'SUPER_ADMIN';

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      const result = await request<SystemSettings>('/api/settings');
      const settings = result.data;
      siteForm.setFieldsValue({
        session_duration: Number(settings.session_duration),
        max_login_attempts: Number(settings.max_login_attempts),
        allow_register: settings.allow_register === 'true',
        maintenance_mode: settings.maintenance_mode === 'true',
      });
      setSiteDirty(false);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '获取设置失败');
    } finally {
      setLoading(false);
    }
  }, [siteForm]);

  const loadCurrentUser = useCallback(async () => {
    try {
      const result = await request<AuthInfo>('/api/profile');
      setCurrentRole(result.data.role ?? result.data.user?.role ?? '');
      setCurrentUserId(result.data.user?.id ?? null);
    } catch {
    }
  }, []);

  // 一次性拉取全量用户，前端按当前选中角色过滤
  const loadAllUsers = useCallback(async () => {
    try {
      setUsersLoading(true);
      const result = await request<PageResponse<UserItem>>('/api/users', {
        params: { pageSize: 1000 },
      });
      setAllUsers(result.data.list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '获取用户列表失败');
    } finally {
      setUsersLoading(false);
    }
  }, []);

  // 角色列表来自角色管理
  const loadRoles = useCallback(async () => {
    try {
      setRolesLoading(true);
      const result = await request<Array<{ id: number; name: string; description: string | null; userCount: number }>>(
        '/api/roles',
      );
      setRoles(result.data);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '获取角色列表失败');
    } finally {
      setRolesLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(
    async (
      page = 1,
      pageSize = 20,
      action = auditFilter,
      actorUsername = auditActorFilter,
      dateRange = auditDateRange,
    ) => {
      try {
        setAuditLoading(true);
        const trimmedActor = actorUsername.trim();
        setAppliedAuditFilters({ action, actorUsername: trimmedActor, dateRange });
        const result = await request<PageResponse<AuditLogItem>>('/api/admin/audit-logs', {
          params: {
            page,
            pageSize,
            action,
            actorUsername: trimmedActor,
            startDate: dateRange?.[0] ?? '',
            endDate: dateRange?.[1] ?? '',
          },
        });
        setAuditLogs(result.data.list);
        setAuditPagination({ current: result.data.page, pageSize: result.data.pageSize, total: result.data.total });
      } catch (error) {
        message.error(error instanceof Error ? error.message : '获取审计日志失败');
      } finally {
        setAuditLoading(false);
      }
    },
    [auditFilter, auditActorFilter, auditDateRange],
  );

  const handleExportAuditLogs = async () => {
    if (auditExporting || auditPagination.total === 0) {
      if (auditPagination.total === 0) message.info('暂无数据');
      return;
    }
    setAuditExporting(true);
    try {
      const searchParams = new URLSearchParams();
      if (appliedAuditFilters.action) searchParams.set('action', appliedAuditFilters.action);
      if (appliedAuditFilters.actorUsername) searchParams.set('actorUsername', appliedAuditFilters.actorUsername);
      if (appliedAuditFilters.dateRange?.[0]) searchParams.set('startDate', appliedAuditFilters.dateRange[0]);
      if (appliedAuditFilters.dateRange?.[1]) searchParams.set('endDate', appliedAuditFilters.dateRange[1]);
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
      setAuditExporting(false);
    }
  };

  useEffect(() => {
    loadSettings();
    loadCurrentUser();
  }, [loadSettings, loadCurrentUser]);

  const visibleUsers = useMemo(
    () => allUsers.filter((u) => u.role === selectedRoleName),
    [allUsers, selectedRoleName],
  );

  const handleTabChange = (key: string) => {
    if (key === 'permissions') {
      if (allUsers.length === 0) loadAllUsers();
      if (roles.length === 0) loadRoles();
    }
    if (key === 'audit' && auditLogs.length === 0) {
      loadAuditLogs(1, auditPagination.pageSize, auditFilter);
    }
  };

  const openAddAdmin = async () => {
    setAddAdminOpen(true);
    setSelectedCandidateId(undefined);
    setCandidates([]);
    // 弹窗默认要分配的角色 = 当前筛选选中的角色（若是 SUPER_ADMIN 则降级为 ADMIN）
    setAddTargetRole(selectedRoleName === 'USER' ? 'USER' : 'ADMIN');
    try {
      setCandidatesLoading(true);
      // 拉取所有启用状态的用户作为候选（具体能否分配在 handleAddAdmin 里再判）
      const result = await request<PageResponse<UserItem>>('/api/users', {
        params: { pageSize: 100, status: 1 },
      });
      setCandidates(result.data.list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '获取候选用户失败');
    } finally {
      setCandidatesLoading(false);
    }
  };

  const searchCandidates = async (keyword: string) => {
    try {
      setCandidatesLoading(true);
      const result = await request<PageResponse<UserItem>>('/api/users', {
        params: { pageSize: 100, status: 1, username: keyword },
      });
      setCandidates(result.data.list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '搜索失败');
    } finally {
      setCandidatesLoading(false);
    }
  };

  const handleAddAdmin = async () => {
    if (!selectedCandidateId) return;
    const target = candidates.find((u) => u.id === selectedCandidateId);
    // 防御：目标若已是该角色则提示
    if (target && target.role === addTargetRole) {
      message.info(`该用户已经是${ROLE_META[addTargetRole].label}`);
      return;
    }
    // 不能给 SUPER_ADMIN 改角色
    if (target && target.role === 'SUPER_ADMIN') {
      message.warning('超级管理员的角色不可修改');
      return;
    }
    if (target && addTargetRole === 'ADMIN' && target.status !== 1) {
      message.warning('目标账号已停用，不能提升为管理员');
      return;
    }
    try {
      setAddingAdmin(true);
      await request(`/api/users/${selectedCandidateId}/role`, {
        method: 'PATCH',
        data: { role: addTargetRole },
      });
      message.success(`已分配为${ROLE_META[addTargetRole].label}`);
      // 本地状态同步
      if (target) {
        setAllUsers((prev) =>
          prev.map((u) => (u.id === target.id ? { ...u, role: addTargetRole } : u)),
        );
      } else {
        await loadAllUsers();
      }
      setAddAdminOpen(false);

    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleChangeRole = async (user: UserItem, targetRole: 'ADMIN' | 'USER') => {
    try {
      setOperatingId(user.id);
      await request(`/api/users/${user.id}/role`, {
        method: 'PATCH',
        data: { role: targetRole },
      });
      message.success(`已切换为${ROLE_META[targetRole].label}`);
      setAllUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, role: targetRole } : u)),
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setOperatingId(null);
    }
  };

  const handleToggleStatus = async (user: UserItem) => {
    const isSuspending = user.status === 1;
    const newStatus = isSuspending ? 0 : 1;
    try {
      setOperatingId(user.id);
      await request(`/api/users/${user.id}`, {
        method: 'PUT',
        data: {
          username: user.username,
          nickname: user.nickname,
          email: user.email,
          status: newStatus,
        },
      });
      message.success(isSuspending ? '已暂停该用户' : '已启用');
      setAllUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, status: newStatus } : u)),
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setOperatingId(null);
    }
  };

  const handleResetPassword = async (user: UserItem) => {
    try {
      setOperatingId(user.id);
      const result = await request<{ defaultPassword: string }>(`/api/users/${user.id}/password/reset`, {
        method: 'POST',
      });
      setResetPasswordNotice({
        username: user.username,
        password: result.data.defaultPassword,
      });
      message.success(`已重置 ${user.username} 的密码`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    } finally {
      setOperatingId(null);
    }
  };

  const handleSaveSite = async () => {
    try {
      const values = await siteForm.validateFields();
      setSaving(true);
      await request('/api/settings', {
        method: 'PUT',
        data: {
          session_duration: String(values.session_duration),
          max_login_attempts: String(values.max_login_attempts),
          allow_register: String(values.allow_register),
          maintenance_mode: String(values.maintenance_mode),
        },
      });
      message.success('网站设置已保存');
      setSiteDirty(false);

    } catch (error) {
      if (error instanceof Error) {
        message.error(error.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    try {
      const values = await passwordForm.validateFields();
      setPasswordSaving(true);
      await request('/api/profile/password', {
        method: 'PUT',
        data: { oldPassword: values.oldPassword, newPassword: values.newPassword },
      });
      message.success('密码已修改，请重新登录');
      passwordForm.resetFields();
    } catch (error) {
      if (error instanceof Error) {
        message.error(error.message);
      }
    } finally {
      setPasswordSaving(false);
    }
  };

  const permissionColumns = getUserPermissionColumns({
    operatingId,
    currentUserId,
    onToggleStatus: handleToggleStatus,
    onChangeRole: handleChangeRole,
    onResetPassword: handleResetPassword,
  });

  const auditColumns: ColumnsType<AuditLogItem> = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 156,
      render: (v: string) => formatDateTime(v),
    },
    {
      title: '操作人',
      dataIndex: 'actorUsername',
      key: 'actorUsername',
      width: 128,
      ellipsis: true,
    },
    {
      title: '动作',
      dataIndex: 'action',
      key: 'action',
      width: 128,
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
    },
    {
      title: '对象',
      key: 'target',
      ellipsis: true,
      render: (_v, row) => row.targetLabel || row.targetId || '—',
    },
    {
      title: '详情',
      dataIndex: 'detail',
      key: 'detail',
      width: 96,
      render: (_v, row) =>
        row.detail ? (
          <Button
            type="link"
            size="small"
            onClick={(event) => {
              event.stopPropagation();
              setAuditDetail(row);
            }}
          >
            查看详情
          </Button>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ];

  const tabItems: TabsProps['items'] = [
    {
      key: 'site',
      label: (
        <span>
          <GlobalOutlined className="mr-1.5" />
          网站设置
          {siteDirty && <span className={styles.dirtyBadge}>(未保存)</span>}
        </span>
      ),
      children: (
        <Card variant="borderless">
          {loading ? (
            <div className={styles.settingSection} aria-busy="true" aria-label="正在加载安全策略">
              <Text strong className={styles.settingSectionTitle}>安全策略</Text>
              <div className={styles.formSkeleton}>
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx}>
                    <Skeleton.Input active size="small" style={{ width: 120, marginBottom: 8, display: 'block' }} />
                    <Skeleton.Input active size="default" style={{ width: idx < 2 ? 160 : 64 }} />
                  </div>
                ))}
                <Skeleton.Button active size="default" style={{ width: 120 }} />
              </div>
            </div>
          ) : (
          <Form
            form={siteForm}
            layout="vertical"
            className={`${styles.form} ${styles.websiteForm}`}
            onValuesChange={() => setSiteDirty(true)}
          >
            <div className={styles.settingSection}>
              <Text strong className={styles.settingSectionTitle} style={{ marginBottom: 12 }}>安全策略</Text>

              {maintenanceOn && (
                <Alert
                  type="warning"
                  showIcon
                  className={styles.maintenanceAlert}
                  message="维护模式已开启"
                  description="当前仅超级管理员可登录系统，普通用户与管理员将被拒绝。如需对外恢复服务，请关闭维护模式后保存。"
                />
              )}

              <Form.Item
                label={<span className={settingsLabelClassName}>会话时长（天）</span>}
                name="session_duration"
                extra="超时后需重新登录"
                rules={[
                  { required: true, message: '请输入会话时长' },
                  { type: 'number', min: 1, max: 30, message: '请输入 1~30 之间的整数' },
                ]}
              >
                <InputNumber min={1} max={30} precision={0} className={styles.narrowNumberInput} suffix="天" />
              </Form.Item>
              <Form.Item
                label={<span className={settingsLabelClassName}>最大登录尝试次数</span>}
                name="max_login_attempts"
                extra="连续错误达上限后临时锁定"
                rules={[
                  { required: true, message: '请输入最大登录尝试次数' },
                  { type: 'number', min: 1, max: 20, message: '请输入 1~20 之间的整数' },
                ]}
              >
                <InputNumber min={1} max={20} precision={0} className={styles.narrowNumberInput} suffix="次" />
              </Form.Item>
              <Form.Item
                label={<span className={settingsLabelClassName}>允许用户注册</span>}
                name="allow_register"
                valuePropName="checked"
                extra="关闭后仅管理员可新增账号"
              >
                <Switch checkedChildren="开启" unCheckedChildren="关闭" />
              </Form.Item>
              <Form.Item
                label={<span className={settingsLabelClassName}>维护模式</span>}
                name="maintenance_mode"
                valuePropName="checked"
                extra="开启后仅超级管理员可登录"
              >
                <Switch checkedChildren="开启" unCheckedChildren="关闭" />
              </Form.Item>
            </div>

            <Form.Item className="mb-0">
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                disabled={!siteDirty}
                onClick={handleSaveSite}
              >
                保存网站设置
              </Button>
            </Form.Item>
          </Form>
          )}
        </Card>
      ),
    },
    {
      key: 'password',
      label: (
        <span>
          <KeyOutlined className="mr-1.5" />
          修改密码
        </span>
      ),
      children: (
        <Card variant="borderless">
          <Form form={passwordForm} layout="vertical" className={styles.form}>
            <Form.Item
              label={<span className={settingsLabelClassName}>当前密码</span>}
              name="oldPassword"
              rules={[{ required: true, message: '请输入当前密码' }]}
            >
              <Input.Password placeholder="请输入当前密码" />
            </Form.Item>
            <Form.Item
              label={<span className={settingsLabelClassName}>新密码</span>}
              name="newPassword"
              rules={[
                { required: true, message: '请输入新密码' },
                { min: 6, message: '密码长度不少于 6 位' },
              ]}
            >
              <Input.Password placeholder="请输入新密码" />
            </Form.Item>
            <Form.Item
              label={<span className={settingsLabelClassName}>确认新密码</span>}
              name="confirmPassword"
              dependencies={['newPassword']}
              rules={[
                { required: true, message: '请再次输入新密码' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('newPassword') === value) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error('两次输入的密码不一致'));
                  },
                }),
              ]}
            >
              <Input.Password placeholder="请再次输入新密码" />
            </Form.Item>
            <Form.Item className="mb-0">
              <Button type="primary" icon={<KeyOutlined />} loading={passwordSaving} onClick={handleChangePassword}>
                修改密码
              </Button>
            </Form.Item>
          </Form>
        </Card>
      ),
    },
    ...(isSuperAdmin
      ? [
          {
            key: 'permissions',
            label: (
              <span>
                <SafetyCertificateOutlined className="mr-1.5" />
                权限
              </span>
            ),
            children: (
              <Card variant="borderless">
                {resetPasswordNotice && (
                  <Alert
                    type="success"
                    showIcon
                    closable
                    className={styles.maintenanceAlert}
                    onClose={() => setResetPasswordNotice(null)}
                    message={`已重置 ${resetPasswordNotice.username} 的密码`}
                    description={
                      <Space size={6} wrap>
                        <span>临时密码：</span>
                        <Text code copyable strong>{resetPasswordNotice.password}</Text>
                        <Text type="secondary">请尽快通知用户登录修改</Text>
                      </Space>
                    }
                  />
                )}
                <Space className={styles.adminToolbar} wrap>
                  <Button type="primary" icon={<PlusOutlined />} onClick={openAddAdmin}>
                    分配角色
                  </Button>
                  {/* 角色筛选 —— 来自 /api/roles */}
                  <Segmented
                    value={selectedRoleName}
                    onChange={(v) => setSelectedRoleName(String(v))}
                    options={
                      roles.length > 0
                        ? roles.map((r) => {
                            const meta = getRoleMeta(r.name);
                            const count = allUsers.filter((u) => u.role === r.name).length;
                            return {
                              label: (
                                <span>
                                  {meta.label}
                                  <span style={{ marginLeft: 6, color: 'var(--text-tertiary)', fontSize: 12 }}>
                                    {count}
                                  </span>
                                </span>
                              ),
                              value: r.name,
                            };
                          })
                        : [
                            { label: '管理员', value: 'ADMIN' },
                            { label: '普通用户', value: 'USER' },
                          ]
                    }
                  />
                  <Button
                    icon={<ReloadOutlined />}
                    onClick={() => {
                      loadAllUsers();
                      loadRoles();
                    }}
                    loading={usersLoading || rolesLoading}
                  >
                    刷新
                  </Button>
                </Space>
                <Table
                  rowKey="id"
                  loading={usersLoading}
                  dataSource={visibleUsers}
                  columns={permissionColumns}
                  scroll={{ x: 960 }}
                  pagination={{ pageSize: 10, showSizeChanger: false }}
                  size="middle"
                  locale={{
                    emptyText: (
                      <Empty
                        description={`暂无${getRoleMeta(selectedRoleName).label}`}
                      />
                    ),
                  }}
                />
              </Card>
            ),
          },
          {
            key: 'audit',
            label: (
              <span>
                <AuditOutlined className="mr-1.5" />
                操作审计
              </span>
            ),
            children: (
              <Card variant="borderless">
                <Space className={styles.adminToolbar} wrap style={{ marginBottom: 12 }}>
                  {/* 动作筛选 */}
                  <Select
                    allowClear
                    placeholder="按动作筛选"
                    style={{ width: 180 }}
                    value={auditFilter || undefined}
                    onChange={(v) => {
                      const next = v || '';
                      setAuditFilter(next);
                      loadAuditLogs(1, auditPagination.pageSize, next, auditActorFilter, auditDateRange);
                    }}
                    options={Object.entries(AUDIT_ACTION_META).map(([value, meta]) => ({
                      value,
                      label: meta.label,
                    }))}
                  />
                  {/* 操作人筛选 */}
                  <Input
                    allowClear
                    placeholder="操作人用户名"
                    style={{ width: 150 }}
                    value={auditActorFilter}
                    onChange={(e) => setAuditActorFilter(e.target.value)}
                    onPressEnter={() => loadAuditLogs(1, auditPagination.pageSize, auditFilter, auditActorFilter, auditDateRange)}
                  />
                  {/* 时间范围 */}
                  <DatePicker.RangePicker
                    style={{ width: 240 }}
                    onChange={(_, strings) => {
                      const range = strings[0] && strings[1] ? [strings[0], strings[1]] as [string, string] : null;
                      setAuditDateRange(range);
                      loadAuditLogs(1, auditPagination.pageSize, auditFilter, auditActorFilter, range);
                    }}
                    format="YYYY-MM-DD"
                    placeholder={['开始日期', '结束日期']}
                  />
                  <Space size={8}>
                    <Button
                      type="primary"
                      onClick={() => loadAuditLogs(1, auditPagination.pageSize, auditFilter, auditActorFilter, auditDateRange)}
                      loading={auditLoading}
                    >
                      查询
                    </Button>
                    <Button
                      onClick={() => {
                        setAuditFilter('');
                        setAuditActorFilter('');
                        setAuditDateRange(null);
                        loadAuditLogs(1, auditPagination.pageSize, '', '', null);
                      }}
                    >
                      重置
                    </Button>
                    <Button
                      icon={<DownloadOutlined />}
                      loading={auditExporting}
                      disabled={auditLoading || auditPagination.total === 0}
                      onClick={handleExportAuditLogs}
                    >
                      导出筛选 CSV
                    </Button>
                    <Button
                      icon={<ReloadOutlined />}
                      onClick={() => loadAuditLogs(auditPagination.current, auditPagination.pageSize, auditFilter, auditActorFilter, auditDateRange)}
                      loading={auditLoading}
                    >
                      刷新
                    </Button>
                  </Space>
                </Space>
                <Table
                  rowKey="id"
                  loading={auditLoading}
                  dataSource={auditLogs}
                  columns={auditColumns}
                  scroll={{ x: 720 }}
                  size="middle"
                  onRow={(record) =>
                    record.detail
                      ? {
                          className: styles.clickableRow,
                          onClick: () => {
                            if (!window.getSelection()?.toString()) setAuditDetail(record);
                          },
                        }
                      : {}
                  }
                  pagination={{
                    current: auditPagination.current,
                    pageSize: auditPagination.pageSize,
                    total: auditPagination.total,
                    showSizeChanger: true,
                    showTotal: (t) => `共 ${t} 条`,
                    pageSizeOptions: ['20', '50', '100'],
                    onChange: (page, pageSize) => loadAuditLogs(page, pageSize, auditFilter, auditActorFilter, auditDateRange),
                  }}
                />
              </Card>
            ),
          },
        ]
      : []),
  ];

  const parsedAuditDetail = useMemo(
    () => (auditDetail ? parseAuditDetail(auditDetail.action, auditDetail.detail) : null),
    [auditDetail],
  );

  return (
    <>
      <Card
        variant="borderless"
        title="系统设置"
        extra={
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              loadSettings();
              loadCurrentUser();
            }}
            loading={loading}
          >
            刷新设置
          </Button>
        }
      >
        <Tabs items={tabItems} onChange={handleTabChange} />
      </Card>

      <Modal
        title={<><UserSwitchOutlined /> 分配角色</>}
        open={addAdminOpen}
        onCancel={() => setAddAdminOpen(false)}
        onOk={handleAddAdmin}
        okText="确认分配角色"
        cancelText="取消"
        okButtonProps={{ disabled: !selectedCandidateId, loading: addingAdmin }}
        destroyOnHidden
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <div>
            <div style={{ marginBottom: 6, fontSize: 13, color: 'var(--text-secondary)' }}>目标用户</div>
            <Select
              showSearch
              placeholder="输入用户名搜索并选择启用账号"
              style={{ width: '100%' }}
              value={selectedCandidateId}
              onChange={setSelectedCandidateId}
              onSearch={(value) => { void searchCandidates(value); }}
              loading={candidatesLoading}
              filterOption={false}
              options={candidates.map((u) => ({
                value: u.id,
                label: `${u.username}（${u.nickname || '-'}）${u.email ? ` · ${u.email}` : ''} · ${getRoleMeta(u.role).label}`,
                disabled: u.role === 'SUPER_ADMIN',
              }))}
              allowClear
              notFoundContent={candidatesLoading ? '加载中…' : '无匹配用户'}
            />
          </div>

          <div>
            <div style={{ marginBottom: 6, fontSize: 13, color: 'var(--text-secondary)' }}>目标角色</div>
            <Select
              style={{ width: '100%' }}
              value={addTargetRole}
              onChange={(v) => setAddTargetRole(v)}
              loading={rolesLoading}
              options={
                roles.length > 0
                  ? roles
                      .filter((r) => r.name === 'ADMIN' || r.name === 'USER')
                      .map((r) => ({
                        value: r.name as 'ADMIN' | 'USER',
                        label: (
                          <span>
                            <Tag color={getRoleMeta(r.name).color} style={{ marginRight: 8 }}>
                              {getRoleMeta(r.name).label}
                            </Tag>
                            <span style={{ color: 'var(--text-tertiary)', fontSize: 12 }}>
                              {r.description || '—'}
                            </span>
                          </span>
                        ),
                      }))
                  : [
                      { value: 'ADMIN', label: <Tag color="blue">管理员</Tag> },
                      { value: 'USER', label: <Tag>普通用户</Tag> },
                    ]
              }
            />
          </div>

          <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            仅列出启用账号；分配后将覆盖原角色。
          </div>
        </Space>
      </Modal>

      <Modal
        title="操作详情"
        open={!!auditDetail}
        onCancel={() => setAuditDetail(null)}
        footer={null}
        width={600}
        centered
        styles={{ body: { maxHeight: 'calc(100vh - 140px)', overflowY: 'auto' } }}
        destroyOnHidden
      >
        {auditDetail && parsedAuditDetail && (
          <div>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="时间">{formatDateTime(auditDetail.createdAt)}</Descriptions.Item>
              <Descriptions.Item label="操作人">{auditDetail.actorUsername}</Descriptions.Item>
              <Descriptions.Item label="动作">{getActionLabel(auditDetail.action)}</Descriptions.Item>
              <Descriptions.Item label="对象">
                {auditDetail.targetType === 'settings' ? `设置：${auditDetail.targetLabel || '—'}` : auditDetail.targetLabel || auditDetail.targetId || '—'}
              </Descriptions.Item>
              {parsedAuditDetail.roleChange && (
                <Descriptions.Item label="角色变更">
                  {roleLabel(parsedAuditDetail.roleChange.from)} → {roleLabel(parsedAuditDetail.roleChange.to)}
                </Descriptions.Item>
              )}
              {parsedAuditDetail.statusTransition && (
                <Descriptions.Item label={parsedAuditDetail.statusTransition.title}>
                  {parsedAuditDetail.statusTransition.fromLabel} → {parsedAuditDetail.statusTransition.toLabel}
                </Descriptions.Item>
              )}
              {parsedAuditDetail.permissionDiff && parsedAuditDetail.permissionDiff.added.length > 0 && (
                <Descriptions.Item label="新增权限">
                  {parsedAuditDetail.permissionDiff.added.map((p) => p.name).join('、')}
                </Descriptions.Item>
              )}
              {parsedAuditDetail.permissionDiff && parsedAuditDetail.permissionDiff.removed.length > 0 && (
                <Descriptions.Item label="移除权限">
                  {parsedAuditDetail.permissionDiff.removed.map((p) => p.name).join('、')}
                </Descriptions.Item>
              )}
              {parsedAuditDetail.fields.map((item) => (
                <Descriptions.Item key={`${item.label}-${item.value}`} label={item.label}>
                  <span className="break-all">{item.value}</span>
                </Descriptions.Item>
              ))}
            </Descriptions>
            {parsedAuditDetail.rawJson && (
              <details className={styles.rawDetails}>
                <summary>查看原始 JSON</summary>
                <pre className={styles.detailBlock}>{parsedAuditDetail.rawJson}</pre>
              </details>
            )}
          </div>
        )}
      </Modal>
    </>
  );
};

export default SettingsContent;
