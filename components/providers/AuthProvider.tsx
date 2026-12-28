'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import type { AuthInfo, ProfileResponse } from '@/types/auth';
import type { PermissionValue } from '@/constants/permission';

interface AuthContextValue extends AuthInfo {
  loading: boolean;
  refreshAuth: () => Promise<void>;
  clearAuth: () => void;
  hasPermission: (permission: PermissionValue) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const defaultAuthInfo: AuthInfo = {
  user: null,
  role: null,
  permissions: [],
};

export function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [authInfo, setAuthInfo] = useState<AuthInfo>(defaultAuthInfo);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  const clearAuth = useCallback(() => {
    requestId.current++;
    setAuthInfo(defaultAuthInfo);
    setLoading(false);
  }, []);

  const refreshAuth = useCallback(async (background = false) => {
    const id = ++requestId.current;
    try {
      if (!background) setLoading(true);

      const response = await fetch('/api/profile', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });

      if (id !== requestId.current) return;
      if (!response.ok) {
        if (!background || response.status === 401 || response.status === 403) clearAuth();
        return;
      }

      const result: ProfileResponse = await response.json();

      if (id !== requestId.current) return;
      if (result.code !== 0 || !result.data) {
        clearAuth();
        return;
      }

      const next = result.data;
      setAuthInfo(prev => {
        if (prev.user?.id === next.user?.id && prev.role === next.role &&
            prev.permissions.length === next.permissions.length &&
            next.permissions.every(p => prev.permissions.includes(p))) {
          return { ...next, permissions: prev.permissions };
        }
        return next;
      });
    } catch (error) {
      console.error('refreshAuth error:', error);
      if (id === requestId.current && !background) clearAuth();
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [clearAuth]);

  useEffect(() => {
    if (pathname === '/login' || pathname === '/register') {
      clearAuth();
      return;
    }

    // 路由切换和重新回到窗口时同步权限，不卸载正在编辑的表单。
    const update = () => { void refreshAuth(true); };
    update();
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  }, [clearAuth, pathname, refreshAuth]);

  const hasPermission = useCallback(
    (permission: PermissionValue) => {
      return authInfo.permissions.includes(permission);
    },
    [authInfo.permissions],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...authInfo,
      loading,
      refreshAuth,
      clearAuth,
      hasPermission,
    }),
    [authInfo, loading, refreshAuth, clearAuth, hasPermission],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuthContext 必须在 AuthProvider 内使用');
  }

  return context;
}
