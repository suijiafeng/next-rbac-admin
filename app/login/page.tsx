'use client';

import { useState } from 'react';
import { Button, Form, Input, message } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthContext } from '@/components/providers/AuthProvider';

interface LoginFormValues {
  username: string;
  password: string;
}

export default function LoginPage() {
  const [form] = Form.useForm<LoginFormValues>();
  const router = useRouter();
  const { refreshAuth } = useAuthContext();
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (values: { username: string; password: string }) => {
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(values),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.code !== 0) {
        message.error(result?.message || '登录服务暂时不可用，请稍后重试');
        setSubmitting(false);
        return;
      }
      await refreshAuth();
      router.replace('/dashboard');
    } catch {
      message.error('无法连接登录服务，请检查网络后重试');
      setSubmitting(false);
    }
  };

  return (
    <div className="login-wrap">
      <div className="glass-card">
        <div className="glass-title">登录管理后台</div>

        <Form
          form={form}
          layout="vertical"
          onFinish={handleLogin}
          autoComplete="on"
        >
          <Form.Item
            label="用户名"
            name="username"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input
              prefix={<UserOutlined />}
              autoComplete="username"
            />
          </Form.Item>

          <Form.Item
            label="密码"
            name="password"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password
              prefix={<LockOutlined />}
              autoComplete="current-password"
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 8 }}>
            <Button type="primary" htmlType="submit" block loading={submitting}>
              登录
            </Button>
          </Form.Item>
        </Form>

        <div className="glass-foot">
          还没有账号？<Link href="/register">立即注册</Link>
        </div>
      </div>
    </div>
  );
}
