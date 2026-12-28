'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Col,
  Empty,
  Row,
  Skeleton,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ValueType, NameType } from 'recharts/types/component/DefaultTooltipContent';
import { request } from '@/lib/request';
import { getActionLabel } from '@/lib/audit-meta';

const { Text } = Typography;

const chartTooltipProps = {
  contentStyle: {
    backgroundColor: 'var(--bg-elevated)',
    border: '1px solid var(--border-base)',
    borderRadius: 8,
    color: 'var(--text-primary)',
    boxShadow: 'var(--shadow-elevated)',
  },
  labelStyle: { color: 'var(--text-primary)' },
  itemStyle: { color: 'var(--text-primary)' },
};

const PIE_COLORS = ['#1677ff', '#13c2c2', '#52c41a', '#faad14', '#722ed1', '#597ef7', '#8c8c8c', '#ff7a45'];

interface StatsData {
  userCount: number;
  activeUserCount: number;
  roleCount: number;
  permissionCount: number;
  newUsersTrend: Array<{ date: string; count: number }>;
  auditActionCounts: Array<{ action: string; count: number }>;
  loginFailCount: number;
}

export default function DashboardContent() {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const statsRes = await request<StatsData>('/api/admin/stats');
      setStats(statsRes.data);
    } catch {
      // 静默处理
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const timer = setInterval(() => {
      // 标签页隐藏时暂停轮询，避免后台无谓请求
      if (document.visibilityState === 'visible') {
        loadData();
      }
    }, 60_000);

    // 从后台切回前台时立即刷新一次
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadData();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadData]);

  const s = stats;

  return (
    <Card
      variant="borderless"
      title="治理概览"
      extra={
        <Button icon={<ReloadOutlined />} onClick={loadData} loading={loading && stats !== null}>
          刷新数据
        </Button>
      }
    >
      {loading && stats === null ? (
        <div aria-busy="true" aria-label="正在加载治理概览">
          <div className="stat-strip" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="stat-cell">
                <Skeleton.Input active size="small" style={{ width: 64, height: 14, display: 'block' }} />
                <Skeleton.Input active size="default" style={{ width: 88, height: 24, marginTop: 6, display: 'block' }} />
                <Skeleton.Input active size="small" style={{ width: 72, height: 14, marginTop: 6, display: 'block' }} />
              </div>
            ))}
          </div>
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={14}>
              <Card variant="borderless" title={<Text strong>近 30 天新增用户趋势</Text>}>
                <Skeleton active paragraph={{ rows: 6 }} title={false} />
              </Card>
            </Col>
            <Col xs={24} xl={10}>
              <Card variant="borderless" title={<Text strong>近 30 天操作分布</Text>}>
                <Skeleton active paragraph={{ rows: 6 }} title={false} />
              </Card>
            </Col>
          </Row>
        </div>
      ) : (
        <div style={{ padding: 0 }}>
          {/* 核心治理指标条（置于首屏顶部） */}
          <div className="stat-strip" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            {[
              {
                label: '总用户数',
                value: s?.userCount ?? 0,
                sub: `活跃 ${s?.activeUserCount ?? 0} 人`,
                warn: false,
              },
              {
                label: '近 30 天新增',
                value: s?.newUsersTrend.reduce((a, b) => a + b.count, 0) ?? 0,
                sub: '注册用户',
                warn: false,
              },
              {
                label: '角色 / 权限',
                value: `${s?.roleCount ?? 0} / ${s?.permissionCount ?? 0}`,
                sub: '角色数 / 权限条目',
                warn: false,
              },
              {
                label: '登录失败',
                value: s?.loginFailCount ?? 0,
                sub: '近 30 天',
                warn: (s?.loginFailCount ?? 0) > 0,
              },
            ].map((item) => (
              <div key={item.label} className="stat-cell">
                <div className="stat-label">{item.label}</div>
                <div className="stat-value" style={item.warn ? { color: 'var(--color-danger)' } : undefined}>
                  {item.value}
                </div>
                <div className="stat-sub">{item.sub}</div>
              </div>
            ))}
          </div>

          {/* 趋势与操作分布并排 */}
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={14}>
              <Card variant="borderless" title={<Text strong>近 30 天新增用户趋势</Text>} style={{ height: '100%' }}>
                {s?.newUsersTrend && s.newUsersTrend.length > 0 ? (
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart
                      data={s.newUsersTrend}
                      margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="regGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#1677ff" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#1677ff" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: 'var(--chart-muted)' }}
                        tickLine={false}
                        axisLine={false}
                        interval={4}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: 'var(--chart-muted)' }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <ReTooltip
                        {...chartTooltipProps}
                        formatter={(v: ValueType | undefined) => [`${v ?? 0} 人`, '新增用户']}
                        cursor={{ stroke: 'var(--chart-grid)', strokeWidth: 1 }}
                      />
                      <Area
                        type="linear"
                        dataKey="count"
                        stroke="var(--chart-stroke)"
                        strokeWidth={1.5}
                        fill="url(#regGrad)"
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <Empty description="暂无注册数据" style={{ padding: '40px 0' }} />
                )}
              </Card>
            </Col>

            <Col xs={24} xl={10}>
              <Card variant="borderless" title={<Text strong>近 30 天操作分布</Text>} style={{ height: '100%' }}>
                {s?.auditActionCounts && s.auditActionCounts.length > 0 ? (
                  <ResponsiveContainer width="100%" height={210}>
                    <PieChart>
                      <Pie
                        data={s.auditActionCounts.map((r) => ({
                          name: getActionLabel(r.action),
                          value: r.count,
                        }))}
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={82}
                        paddingAngle={2}
                        dataKey="value"
                      >
                        {s.auditActionCounts.map((_, idx) => (
                          <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <ReTooltip
                        {...chartTooltipProps}
                        formatter={(v: ValueType | undefined, name: NameType | undefined) => [v ?? 0, name ?? '']}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <Empty description="暂无操作记录" style={{ padding: '40px 0' }} />
                )}

                <div style={{ marginTop: 8 }}>
                  {s?.auditActionCounts.slice(0, 5).map((r, idx) => (
                    <div key={r.action} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: PIE_COLORS[idx % PIE_COLORS.length],
                            flexShrink: 0,
                          }}
                        />
                        <Text style={{ fontSize: 12 }} ellipsis>{getActionLabel(r.action)}</Text>
                      </div>
                      <Text strong style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                        {r.count}
                      </Text>
                    </div>
                  ))}
                </div>
              </Card>
            </Col>
          </Row>
        </div>
      )}
    </Card>
  );
}
