'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { request } from '@/lib/request';
import type { ApiResponse } from '@/types/request';
import { canAssignPermission } from '@/lib/permission-map';
import { formatMembershipNote, type RoleCountSummary } from '@/lib/role-membership';
import styles from '@/components/permissions-content.module.css';

const { Text } = Typography;

interface PermissionItem {
  id: number;
  code: string;
  name: string;
  description?: string | null;
}

interface RoleItem {
  id: number;
  name: string;
  updatedAt: string;
  description: string | null;
  userCount: number;
  permissions: PermissionItem[];
}

interface RoleCardProps {
  role: RoleItem;
  selected: boolean;
  deleting?: boolean;
  dirty: boolean;
  disabled: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

type RoleModalValues = {
  name: string;
  description?: string;
};

const moduleLabels: Record<string, string> = {
  user: '用户管理', role: '角色管理', settings: '系统设置', change: '角色审批',
  temp: '临时授权', exam: '培训考试', goods: '货品管理', ops: '运营看板',
};

const systemRoles = new Set(['SUPER_ADMIN', 'ADMIN', 'USER']);

const groupPermissionsByModule = (permissionList: PermissionItem[]) => {
  return permissionList.reduce<Record<string, PermissionItem[]>>((permissionGroupMap, permissionItem) => {
    const moduleKey = permissionItem.code.split(/[:.]/)[0] ?? permissionItem.code;

    if (!permissionGroupMap[moduleKey]) {
      permissionGroupMap[moduleKey] = [];
    }

    permissionGroupMap[moduleKey].push(permissionItem);
    return permissionGroupMap;
  }, {});
};

function permissionSummary(role: RoleItem) {
  return role.name.toUpperCase() === 'SUPER_ADMIN' ? '全部权限' : `${role.permissions.length} 项权限`;
}

const RoleCard = ({
  role,
  selected,
  deleting = false,
  dirty,
  disabled,
  onSelect,
  onEdit,
  onDelete,
}: RoleCardProps) => {
  const system = systemRoles.has(role.name.toUpperCase());
  return (
    <div className={`${styles.roleCard} ${selected ? styles.roleCardSelected : ''}`}>
      <button
        type="button"
        className={styles.roleSelect}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onSelect}
      >
        <span className={styles.roleName}>{role.name}</span>
        {role.description && <span>{role.description}</span>}
        <span className={styles.mutedText}>
          {system ? '系统角色' : '自定义'} · {permissionSummary(role)} · 关联 {role.userCount} 人
          {dirty && <span className={styles.pending}> · 未保存</span>}
        </span>
      </button>
      <Tooltip title="编辑描述">
        <Button
          type="text" aria-label={`编辑 ${role.name} 的描述`} icon={<EditOutlined />}
          onClick={onEdit} disabled={disabled} className={styles.iconButton}
        />
      </Tooltip>
      {!system && (
        <Popconfirm
          title={`删除角色 ${role.name}？`}
          description={role.userCount ? `请先移出该角色的 ${role.userCount} 名成员` : '删除后无法恢复'}
          onConfirm={onDelete} okText="删除角色" cancelText="取消"
          okButtonProps={{ danger: true, disabled: role.userCount > 0, loading: deleting }}
        >
          <Button
            type="text" aria-label={`删除角色 ${role.name}`} icon={<DeleteOutlined />}
            disabled={disabled} loading={deleting} className={styles.iconButton}
          />
        </Popconfirm>
      )}
    </div>
  );
};

const PermissionsContent = () => {
  const [roleList, setRoleList] = useState<RoleItem[]>([]);
  const [membershipSummary, setMembershipSummary] = useState<RoleCountSummary | null>(null);
  const [permissionList, setPermissionList] = useState<PermissionItem[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  // 只保存用户主动改动的项。重新载入时，其他人的授权调整随最新版本展示。
  const [drafts, setDrafts] = useState<Record<number, Record<number, boolean>>>({});
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState<{ id: number; message: string }>();
  const [savingConfig, setSavingConfig] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [roleModalMode, setRoleModalMode] = useState<'create' | 'edit'>('create');
  const [editingRole, setEditingRole] = useState<RoleItem | null>(null);
  const [submittingRoleModal, setSubmittingRoleModal] = useState(false);
  const [deletingRoleId, setDeletingRoleId] = useState<number | null>(null);
  const [roleForm] = Form.useForm<RoleModalValues>();

  const selectedRole = useMemo(() => {
    return roleList.find((role) => role.id === selectedRoleId) ?? null;
  }, [roleList, selectedRoleId]);

  const isSelectedSuperAdminRole = selectedRole?.name.toUpperCase() === 'SUPER_ADMIN';

  const groupedPermissions = useMemo(() => {
    return groupPermissionsByModule(permissionList.filter(p => selectedRole && canAssignPermission(selectedRole.name, p.code)));
  }, [permissionList, selectedRole]);

  const loadData = useCallback(async () => {
    setLoadingData(true);
    setLoadError('');
    try {
      const [rolesResponse, permissionsResponse] = await Promise.all([
        request<RoleItem[]>('/api/roles'),
        request<PermissionItem[]>('/api/permissions'),
      ]);
      setRoleList(rolesResponse.data);
      setMembershipSummary(
        (rolesResponse as ApiResponse<RoleItem[]> & { summary?: RoleCountSummary }).summary ?? null,
      );
      setPermissionList(permissionsResponse.data);
      setDrafts(previous => {
        const next: typeof previous = {};
        for (const role of rolesResponse.data) {
          const edits = previous[role.id];
          if (!edits) continue;
          const assigned = new Set(role.permissions.map(p => p.id));
          for (const { id, code } of permissionsResponse.data) {
            if (id in edits && edits[id] !== assigned.has(id) && canAssignPermission(role.name, code)) {
              (next[role.id] ??= {})[id] = edits[id];
            }
          }
        }
        return next;
      });
      setSaveError(undefined);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '无法读取角色权限');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    if (!selectedRole && roleList.length > 0) setSelectedRoleId(roleList[0].id);
  }, [roleList, selectedRole]);

  const busy = savingConfig || loadingData || deletingRoleId !== null;
  const edits = selectedRole && drafts[selectedRole.id];
  const assigned = new Set(selectedRole?.permissions.map(p => p.id));
  const checked = (id: number) => isSelectedSuperAdminRole || (edits?.[id] ?? assigned.has(id));
  const added = permissionList.filter(p => edits?.[p.id] === true);
  const removed = permissionList.filter(p => edits?.[p.id] === false);
  const hasChanges = !isSelectedSuperAdminRole && (added.length > 0 || removed.length > 0);

  const setChecked = (items: PermissionItem[], value: boolean) => {
    if (!selectedRole || busy || isSelectedSuperAdminRole) return;
    const next = { ...edits };
    for (const item of items) {
      if (assigned.has(item.id) === value) delete next[item.id];
      else next[item.id] = value;
    }
    setDrafts(previous => ({ ...previous, [selectedRole.id]: next }));
  };

  const handleCancel = () => {
    if (!selectedRole) return;
    setDrafts(previous => ({ ...previous, [selectedRole.id]: {} }));
    setSaveError(undefined);
  };

  const handleSave = async () => {
    if (!selectedRole || isSelectedSuperAdminRole || busy) return;
    setSavingConfig(true);
    try {
      const permissionIds = new Set(assigned);
      added.forEach(p => permissionIds.add(p.id));
      removed.forEach(p => permissionIds.delete(p.id));
      const roleResponse = await request<RoleItem>(`/api/roles/${selectedRole.id}`, {
        method: 'PUT',
        data: {
          permissionIds: Array.from(permissionIds),
          updatedAt: selectedRole.updatedAt,
        },
      });
      setRoleList(previous => previous.map(role => role.id === selectedRole.id ? roleResponse.data : role));
      handleCancel();
      message.success(`已保存 ${selectedRole.name} 的权限`);
    } catch (error) {
      setSaveError({ id: selectedRole.id, message: error instanceof Error ? error.message : '保存失败' });
    } finally {
      setSavingConfig(false);
    }
  };

  const openCreateModal = useCallback(() => {
    setRoleModalMode('create');
    setEditingRole(null);
    roleForm.resetFields();
    setRoleModalOpen(true);
  }, [roleForm]);

  const openEditModal = useCallback((role: RoleItem) => {
    setRoleModalMode('edit');
    setEditingRole(role);
    roleForm.setFieldsValue({ name: role.name, description: role.description ?? '' });
    setRoleModalOpen(true);
  }, [roleForm]);

  const handleRoleModalOk = useCallback(async () => {
    try {
      const roleFormValues = await roleForm.validateFields();
      setSubmittingRoleModal(true);

      if (roleModalMode === 'create') {
        const roleResponse = await request<RoleItem>('/api/roles', {
          method: 'POST',
          data: {
            name: roleFormValues.name,
            description: roleFormValues.description || null,
          },
        });

        setRoleList((previousRoleList) => [...previousRoleList, roleResponse.data]);
        setSelectedRoleId(roleResponse.data.id);
        message.success('角色创建成功');
      }

      if (roleModalMode === 'edit' && editingRole) {
        const roleResponse = await request<RoleItem>(`/api/roles/${editingRole.id}`, {
          method: 'PUT',
          data: { description: roleFormValues.description || null, updatedAt: editingRole.updatedAt },
        });

        setRoleList((previousRoleList) =>
          previousRoleList.map((role) => (role.id === editingRole.id ? roleResponse.data : role)),
        );
        message.success('角色信息已更新');
      }

      setRoleModalOpen(false);
    } catch (error) {
      if (error instanceof Error) {
        message.error(error.message);
      }
    } finally {
      setSubmittingRoleModal(false);
    }
  }, [editingRole, roleForm, roleModalMode]);

  const handleDelete = useCallback(async (role: RoleItem) => {
    setDeletingRoleId(role.id);
    try {
      await request(`/api/roles/${role.id}`, { method: 'DELETE' });

      const nextRoleList = roleList.filter((roleItem) => roleItem.id !== role.id);
      setRoleList(nextRoleList);

      if (selectedRoleId === role.id) {
        setSelectedRoleId(nextRoleList[0]?.id ?? null);
      }

      message.success('角色已删除');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    } finally {
      setDeletingRoleId(null);
    }
  }, [roleList, selectedRoleId]);

  return (
    <Card
      variant="borderless"
      className={styles.page}
      title="权限管理"
      extra={
        <Button type="primary" icon={<PlusOutlined />} disabled={busy} onClick={openCreateModal}>
          新建角色
        </Button>
      }
    >
      {loadError && (
        <div role="alert" className={styles.feedback}>
          {loadError}<Button onClick={loadData}>重新加载</Button>
        </div>
      )}
      <Row gutter={[16, 16]} className={styles.layoutRow}>
        <Col xs={24} xl={8} className={styles.stretchCol}>
          <Card
            variant="borderless"
            className={styles.fillCard}
            title="角色列表"
            extra={<Text type="secondary">{roleList.length} 个角色</Text>}
            loading={loadingData && !roleList.length}
          >
            {membershipSummary && (
              <details className={styles.membershipNote}>
                <summary>共 {membershipSummary.totalUsers} 人，{membershipSummary.multiRoleUsers.length} 人兼任多个角色</summary>
                {formatMembershipNote(membershipSummary)}
              </details>
            )}
            {roleList.map((role) => (
              <RoleCard
                key={role.id}
                role={role}
                selected={role.id === selectedRoleId}
                deleting={deletingRoleId === role.id}
                disabled={busy}
                dirty={!!Object.keys(drafts[role.id] ?? {}).length}
                onSelect={() => setSelectedRoleId(role.id)}
                onEdit={() => openEditModal(role)}
                onDelete={() => handleDelete(role)}
              />
            ))}

            {!loadingData && !loadError && !roleList.length && (
              <div className={styles.emptyState}>暂无角色</div>
            )}
          </Card>
        </Col>

        <Col xs={24} xl={16} className={styles.stretchCol}>
          <Card
            variant="borderless"
            className={styles.fillCard}
            title={
              <span className={styles.permissionHeader}>
                <span>{selectedRole ? `${selectedRole.name} 的权限` : '权限配置'}</span>
                {selectedRole && (
                  <span className={styles.scope}>
                    关联 {selectedRole.userCount} 人 · {permissionSummary(selectedRole)}
                    {hasChanges && ` → 保存后 ${assigned.size + added.length - removed.length} 项`}
                  </span>
                )}
              </span>
            }
          >
            {selectedRole && (
              <div>
                {isSelectedSuperAdminRole && (
                  <div className={styles.lockNotice}>超级管理员拥有全部权限，无法单独移除</div>
                )}

                {Object.entries(groupedPermissions).map(([moduleKey, modulePermissionList]) => {
                  const checkedPermissionCount = modulePermissionList.filter((permission) =>
                    checked(permission.id),
                  ).length;
                  const checkedAllPermissions = checkedPermissionCount === modulePermissionList.length;
                  const moduleIndeterminate = checkedPermissionCount > 0 && checkedPermissionCount < modulePermissionList.length;

                  return (
                    <div key={moduleKey} className={styles.moduleCard}>
                      <div className={styles.moduleHeader}>
                        <Checkbox
                          checked={checkedAllPermissions}
                          indeterminate={moduleIndeterminate}
                          disabled={isSelectedSuperAdminRole || busy}
                          onChange={() => setChecked(modulePermissionList, !checkedAllPermissions)}
                        >
                          {moduleLabels[moduleKey] ?? moduleKey}
                        </Checkbox>
                        <Text type="secondary" className={styles.mutedText}>
                          {checkedPermissionCount} / {modulePermissionList.length}
                        </Text>
                      </div>

                      <div className={styles.moduleBody}>
                        <Row gutter={[8, 12]}>
                          {modulePermissionList.map((permission) => (
                            <Col key={permission.id} xs={24} sm={12} md={8} lg={6}>
                              <Checkbox
                                className={edits?.[permission.id] === undefined
                                  ? styles.permission : `${styles.permission} ${styles.changed}`}
                                checked={checked(permission.id)}
                                disabled={isSelectedSuperAdminRole || busy}
                                onChange={event => setChecked([permission], event.target.checked)}
                              >
                                {permission.name}
                                {edits?.[permission.id] !== undefined && (
                                  <span className={styles.changeLabel}>{edits[permission.id] ? '新增' : '移除'}</span>
                                )}
                                <span className={styles.codeText}>{permission.code}</span>
                              </Checkbox>
                            </Col>
                          ))}
                        </Row>
                      </div>
                    </div>
                  );
                })}

                {Object.keys(groupedPermissions).length === 0 && (
                  <div className={styles.emptyState}>
                    <Text type="secondary">系统暂未定义权限项</Text>
                  </div>
                )}

                {hasChanges && (
                  <div className={styles.footerActions}>
                    <div className={styles.summary} aria-live="polite">
                      <div>{selectedRole.name} · 关联 {selectedRole.userCount} 人，实际权限以当前生效的角色为准</div>
                      {!!added.length && <div>新增 {added.length} 项　{added.map(p => p.name).join('、')}</div>}
                      {!!removed.length && <div>移除 {removed.length} 项　{removed.map(p => p.name).join('、')}</div>}
                    </div>
                    {saveError?.id === selectedRole.id && (
                      <div role="alert" className={styles.feedback}>
                        <span>{saveError.message}。载入时会保留本次修改。</span>
                        <Button onClick={loadData} loading={loadingData}>载入最新权限</Button>
                      </div>
                    )}
                    <Button onClick={handleCancel} disabled={busy}>撤销本次修改</Button>
                    <Button type="primary" loading={savingConfig} disabled={loadingData} onClick={handleSave}>
                      保存权限
                    </Button>
                  </div>
                )}
              </div>
            )}
          </Card>
        </Col>
      </Row>

      <Modal
        title={roleModalMode === 'create' ? '新建角色' : '编辑角色'}
        open={roleModalOpen}
        onOk={handleRoleModalOk}
        onCancel={() => { if (!submittingRoleModal) setRoleModalOpen(false); }}
        confirmLoading={submittingRoleModal}
        cancelButtonProps={{ disabled: submittingRoleModal }}
        okText={roleModalMode === 'create' ? '创建角色' : '保存描述'}
        cancelText="取消"
        destroyOnHidden
        width={460}
      >
        <Form form={roleForm} layout="vertical" className={styles.modalForm}>
          <Form.Item
            label="角色标识"
            name="name"
            rules={[{ required: true, message: '请输入角色标识' }]}
            tooltip="角色的唯一标识，如 editor、reviewer，创建后不可修改"
          >
            <Input
              placeholder="如：editor"
              disabled={roleModalMode === 'edit'}
              className={styles.roleNameInput}
            />
          </Form.Item>
          <Form.Item label="角色描述" name="description">
            <Input.TextArea rows={3} placeholder="简要描述该角色的职责和使用场景" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
};

export default PermissionsContent;
