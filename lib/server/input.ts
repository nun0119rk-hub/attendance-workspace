import { dateTime, validClock, validDate } from '../time';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function requireValue(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new AppError(status, message);
}

export function object(input: unknown): Record<string, unknown> {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), '入力内容を確認してください。');
  return input as Record<string, unknown>;
}

export function string(input: unknown, label: string, max: number, required = false) {
  requireValue(typeof input === 'string' || (!required && input == null), label + 'を入力してください。');
  const value = typeof input === 'string' ? input.trim() : '';
  requireValue((!required || value) && value.length <= max, `${label}は${max}文字以内で入力してください。`);
  return value;
}

export function choice<T extends string>(input: unknown, options: readonly T[], label: string): T {
  requireValue(typeof input === 'string' && options.includes(input as T), label + 'を選択してください。');
  return input as T;
}

export function integer(input: unknown, min: number, max: number, label: string) {
  requireValue(typeof input === 'number' && Number.isInteger(input) && input >= min && input <= max,
    `${label}は${min}から${max}の整数で入力してください。`);
  return input;
}

export function date(input: unknown, label = '日付') {
  requireValue(validDate(input), label + 'を入力してください。');
  return input;
}

export function clock(input: unknown, label: string, optional = false) {
  if (optional && (input === '' || input == null)) return '';
  requireValue(validClock(input), label + 'は時:分で入力してください。');
  return input;
}

export function dateAndTime(input: unknown, label: string) {
  requireValue(typeof input === 'string' && /^(19|20|21)\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(:[0-5]\d)?$/.test(input),
    label + 'の日時を入力してください。');
  const [day, at] = input.split('T');
  requireValue(validDate(day) && validClock(at.slice(0, 5)), label + 'の日時を確認してください。');
  return new Date(dateTime(day, at)).toISOString();
}

export function email(input: unknown) {
  const value = string(input, 'メールアドレス', 254, true).toLowerCase();
  requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'メールアドレスを確認してください。');
  return value;
}

export function password(input: unknown) {
  requireValue(typeof input === 'string' && input.length >= 12 && input.length <= 128, 'パスワードは12〜128文字で入力してください。');
  return input;
}

export function optionalId(input: unknown) {
  const value = string(input, 'ID', 80);
  requireValue(!value || /^[\w-]+$/.test(value), '指定された項目を確認してください。');
  return value;
}
