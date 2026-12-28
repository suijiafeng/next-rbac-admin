-- 旧库只补从未有过的权限码。已有权限的增删由管理员决定。新库仍由 bootstrap 初始化。
WITH catalog(code, name, default_roles) AS (
  VALUES
    ('user:view', '查看用户', ARRAY['USER', 'ADMIN']),
    ('user:create', '创建用户', ARRAY['ADMIN']),
    ('user:edit', '编辑用户', ARRAY['ADMIN']),
    ('user:delete', '删除用户', ARRAY[]::text[]),
    ('settings:view', '查看设置', ARRAY[]::text[]),
    ('settings:edit', '修改设置', ARRAY[]::text[]),
    ('role:view', '查看角色', ARRAY['ADMIN']),
    ('role:create', '创建角色', ARRAY[]::text[]),
    ('role:edit', '编辑角色', ARRAY[]::text[]),
    ('role:delete', '删除角色', ARRAY[]::text[]),
    ('change:view', '查看角色申请', ARRAY['ADMIN']),
    ('change:submit', '发起角色变更', ARRAY['ADMIN']),
    ('change:approve', '审批角色变更', ARRAY[]::text[]),
    ('temp:view', '查看临时授权', ARRAY['ADMIN']),
    ('temp:grant', '授予临时权限', ARRAY['ADMIN']),
    ('temp:revoke', '收回临时权限', ARRAY[]::text[]),
    ('exam:take', '参加考试', ARRAY['USER']),
    ('exam:author', '出题', ARRAY['ADMIN']),
    ('exam:review', '审核试卷', ARRAY[]::text[]),
    ('exam:stats', '查看成绩看板', ARRAY['ADMIN']),
    ('goods:submit', '录入与提交货品', ARRAY['ADMIN']),
    ('goods:review', '审核货品', ARRAY[]::text[]),
    ('ops:view', '查看运营看板', ARRAY['ADMIN'])
), added AS (
  INSERT INTO "permissions" ("code", "name", "updatedAt")
  SELECT code, name, CURRENT_TIMESTAMP FROM catalog
  WHERE EXISTS (SELECT 1 FROM "roles" WHERE "name" = 'SUPER_ADMIN')
  ON CONFLICT ("code") DO NOTHING
  RETURNING "id", "code"
)
INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT r."id", added."id"
FROM added
JOIN catalog ON catalog.code = added."code"
JOIN "roles" r ON (r."name" = 'SUPER_ADMIN' OR r."name" = ANY(catalog.default_roles))
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
