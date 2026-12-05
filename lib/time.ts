import { weekdays } from './model';

const minute = 60_000;
export const dayMs = 86_400_000;
const jstOffset = 9 * 60 * minute;
const digit = (value: number) => String(value).padStart(2, '0');

export function localDate(time: Date | string | number = Date.now()) {
  return new Date(new Date(time).getTime() + jstOffset).toISOString().slice(0, 10);
}

export function localClock(time: Date | string | number = Date.now(), seconds = false) {
  return new Date(new Date(time).getTime() + jstOffset).toISOString().slice(11, seconds ? 19 : 16);
}

export function localInput(time: string | null) {
  return time ? `${localDate(time)}T${localClock(time, true)}` : '';
}

export function midnight(date: string) {
  return Date.parse(`${date}T00:00:00+09:00`);
}

export function dateTime(date: string, at: string) {
  return Date.parse(`${date}T${at}+09:00`);
}

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = midnight(value);
  return Number.isFinite(parsed) && localDate(parsed) === value;
}

export function validClock(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function addDays(date: string, days: number) {
  return localDate(midnight(date) + days * dayMs);
}

export function addMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, day)).toISOString().slice(0, 10);
}

export function dayOfWeek(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function weekStart(date: string, start = 1) {
  return addDays(date, -((dayOfWeek(date) - start + 7) % 7));
}

export function calendarDays(from: string, to: string) {
  return Math.round((midnight(to) - midnight(from)) / dayMs);
}

export function eachDate(from: string, to: string) {
  return Array.from({ length: Math.max(0, calendarDays(from, to) + 1) }, (_, index) => addDays(from, index));
}

export function monthEnd(month: string) {
  return addDays(addMonths(month.slice(0, 7) + '-01', 1), -1);
}

export function monthText(date: string) {
  const [year, month] = date.split('-').map(Number);
  return `${year}年${month}月`;
}

export function dateText(date: string, full = false) {
  const [year, month, day] = date.split('-').map(Number);
  return `${full ? `${year}年` : ''}${month}月${day}日（${weekdays[dayOfWeek(date)]}）`;
}

export function shortDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${weekdays[dayOfWeek(date)]}）`;
}

export function duration(seconds: number | null, compact = true) {
  if (seconds == null) return '—';
  const minutes = Math.floor(Math.abs(seconds) / 60);
  const prefix = seconds < 0 ? '−' : '';
  if (compact) return `${prefix}${Math.floor(minutes / 60)}:${digit(minutes % 60)}`;
  return `${prefix}${Math.floor(minutes / 60)}時間 ${minutes % 60}分`;
}

export function stampTime(value: string | null, origin?: string) {
  if (!value) return '—';
  const days = origin ? calendarDays(origin, localDate(value)) : 0;
  return `${days > 0 ? `+${days}日 ` : ''}${localClock(value)}`;
}
