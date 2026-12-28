/**
 * 统一的日期/时间格式化工具，避免在各组件里重复 new Date(...).toLocaleString。
 */

const LOCALE = 'zh-CN';

/** 格式化为「日期 + 时间」，如 2026/6/28 22:08:16。空值返回 '-'。 */
export function formatDateTime(value: string | number | Date | null | undefined): string {
  if (value == null || value === '') return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString(LOCALE);
}

/** 按指定时区格式化为「日期 + 时间」（用于服务端导出等与主机时区无关的场景）。空值返回 '-'。 */
export function formatDateTimeInZone(
  value: string | number | Date | null | undefined,
  timeZone: string,
): string {
  if (value == null || value === '') return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString(LOCALE, { timeZone });
}

/** 按指定时区格式化为 YYYY-MM-DD 日期戳（用于导出文件名等与主机时区无关的场景）。 */
export function formatDateStampInZone(
  value: string | number | Date = new Date(),
  timeZone = 'Asia/Shanghai',
): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** 仅格式化日期，如 2026/6/28。空值返回 '-'。 */
export function formatDate(value: string | number | Date | null | undefined): string {
  if (value == null || value === '') return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString(LOCALE);
}
