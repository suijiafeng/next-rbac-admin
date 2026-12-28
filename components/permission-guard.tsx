'use client';

import React from 'react';
import { canRoleOpenTab } from '@/lib/tab-access';
import { Role, type PermissionValue } from '@/constants/permission';
import { useAuthContext } from '@/components/providers/AuthProvider';

interface PermissionGuardProps {
  pageKey?: string;
  allowedRoles?: Role[];
  permissions?: PermissionValue[];
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

const PermissionGuard: React.FC<PermissionGuardProps> = ({
  allowedRoles,
  pageKey,
  permissions,
  children,
  fallback = null,
}) => {
  const { user, role, loading, hasPermission, permissions: granted } = useAuthContext();

  if (loading) {
    return null;
  }

  if (!user || !role || (pageKey && !canRoleOpenTab(role, pageKey, granted))) {
    return <>{fallback}</>;
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(role as Role)) {
    return <>{fallback}</>;
  }

  if (
    permissions &&
    permissions.length > 0 &&
    !permissions.some(hasPermission)
  ) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
};

export default PermissionGuard;
