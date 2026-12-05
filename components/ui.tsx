'use client';

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, CalendarDays, ChevronLeft, ChevronRight, Clock3, LoaderCircle, X } from 'lucide-react';
import { dayKinds, dayStates, reportStates, type DayKind, type DayStatus, type ReportStatus } from '@/lib/model';
import { addDays, addMonths, shortDate } from '@/lib/time';

export class ClientError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function url(path: string, params: Record<string, string | number | null | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '') query.set(key, String(value));
  }
  return '/api/' + path + (query.size ? '?' + query : '');
}

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path.startsWith('/') ? path : url(path), body === undefined ? { signal, cache: 'no-store' } : {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, signal, cache: 'no-store',
  });
  if (response.status === 401 && body === undefined) window.dispatchEvent(new Event('attendance:session-ended'));
  const result = await response.json();
  if (!response.ok) throw new ClientError(result.error || '処理できませんでした。', response.status);
  return result as T;
}

export function useData<T>(path: string, version = 0) {
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, undefined, controller.signal).then(data => setResult({ path, data })).catch(error => {
      if (!controller.signal.aborted) setResult({ path, error: error.message || '接続できませんでした。' });
    });
    return () => controller.abort();
  }, [path, version]);
  return result?.path === path ? result : undefined;
}

export async function saveDownload(path: string) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error || 'ダウンロードできませんでした。');
  }
  const objectUrl = URL.createObjectURL(await response.blob());
  const name = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/)?.[1];
  const action = document.createElement('a');
  action.href = objectUrl;
  action.download = name ? decodeURIComponent(name) : 'download';
  document.body.append(action);
  action.click();
  action.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Clock3 size={23} strokeWidth={2.1}/></span><span>勤務表管理</span></div>;
}

export function Button({ children, icon, variant = 'outline', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: ReactNode; variant?: 'primary' | 'outline' | 'soft' | 'ghost' | 'danger' | 'hero';
}) {
  return <button type="button" {...props} className={`button button-${variant} ${props.className || ''}`}>{icon}{children}</button>;
}

export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" {...props} title={label} aria-label={label} className={`icon-button ${className}`}>{children}</button>;
}

export function PageHeading({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

export function Tile({ title, value, unit, note, icon, tone = 'blue', action }: {
  title: string; value: ReactNode; unit?: string; note?: string; icon: ReactNode; tone?: string; action?: () => void;
}) {
  const blocks = <><span className={`tile-icon tone-${tone}`}>{icon}</span><span className="tile-label">{title}</span>
    <span className="tile-value">{value}{unit && <span className="tile-unit">{unit}</span>}</span>{note && <span className="tile-note">{note}</span>}</>;
  return action ? <button type="button" className="card tile tile-click" onClick={action}>{blocks}</button> : <div className="card tile">{blocks}</div>;
}

export function CardHead({ title, subtitle, icon, action }: { title: string; subtitle?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return <div className="card-head"><div><h2>{icon}{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>;
}

const dayTone: Record<DayStatus, string> = {
  missing: 'rose', working: 'green', break: 'amber', completed: 'blue', approved: 'teal',
  incomplete: 'rose', off: 'slate', planned: 'slate', unscheduled: 'amber',
};
const reportTone: Record<ReportStatus | 'none', string> = { none: 'slate', draft: 'slate', submitted: 'blue', returned: 'amber', confirmed: 'teal' };

export function Badge({ children, tone = 'slate', dot = false }: { children: ReactNode; tone?: string; dot?: boolean }) {
  return <span className={`badge tone-${tone}`}>{dot && <i/>}{children}</span>;
}
export function DayBadge({ state }: { state: DayStatus }) {
  return <Badge tone={dayTone[state]} dot={['working','break','missing','incomplete'].includes(state)}>{dayStates[state]}</Badge>;
}
export function ReportBadge({ status }: { status: ReportStatus | 'none' }) {
  return <Badge tone={reportTone[status]}>{reportStates[status]}</Badge>;
}
export function HolidayBadge({ kind }: { kind: DayKind }) {
  return <Badge tone={kind === 'statutory' ? 'rose' : kind === 'scheduled' ? 'slate' : 'blue'}>{dayKinds[kind]}</Badge>;
}

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const tones = ['blue','teal','violet','amber','rose','indigo'];
  const hash = [...name].reduce((result, next) => result + next.codePointAt(0)!, 0);
  return <span aria-hidden="true" className={`avatar tone-${tones[hash % tones.length]} ${large ? 'avatar-large' : ''}`}>{[...name.trim()][0] || '・'}</span>;
}

export function PersonCell({ name, text }: { name: string; text?: string }) {
  return <span className="person-cell"><Avatar name={name}/><span><strong>{name}</strong>{text && <small>{text}</small>}</span></span>;
}

export function Empty({ text = '該当するデータがありません。', icon }: { text?: string; icon?: ReactNode }) {
  return <div className="empty">{icon || <CalendarDays size={24}/>}<p>{text}</p></div>;
}
export function Loading({ text = '読み込み中…' }: { text?: string }) {
  return <div className="empty loading" role="status"><LoaderCircle size={23} className="spin"/><p>{text}</p></div>;
}
export function Problem({ error, retry }: { error: string; retry?: () => void }) {
  return <div className="empty problem" role="alert"><AlertCircle size={23}/><p>{error}</p>
    {retry && <Button onClick={retry}>再試行</Button>}</div>;
}
export function FieldError({ error }: { error?: string }) {
  return error ? <p className="field-error" role="alert"><AlertCircle size={16}/>{error}</p> : null;
}

export function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={`field ${wide ? 'field-wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Modal({ title, subtitle, children, close, busy = false, wide = false }: {
  title: string; subtitle?: string; children: ReactNode; close: () => void; busy?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={`dialog ${wide ? 'dialog-wide' : ''}`} aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    onClick={event => { if (event.target === event.currentTarget && !busy) close(); }}>
    <div className="dialog-inner"><div className="dialog-top"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <IconButton label="閉じる" disabled={busy} onClick={close}><X size={21}/></IconButton></div>
      <div className="dialog-body">{children}</div></div>
  </dialog>;
}

export function Tabs<T extends string>({ tabs, current, select }: { tabs: [T, string][]; current: T; select: (tab: T) => void }) {
  return <div className="tabs" role="group">{tabs.map(([key, label]) =>
    <button type="button" key={key} aria-pressed={current === key} onClick={() => select(key)}>{label}</button>)}</div>;
}

export function MonthPicker({ month, setMonth }: { month: string; setMonth: (month: string) => void }) {
  return <div className="date-picker">
    <IconButton label="前の月" onClick={() => setMonth(addMonths(month + '-01', -1).slice(0, 7))}><ChevronLeft size={17}/></IconButton>
    <input aria-label="対象月" type="month" value={month} onChange={event => { if (event.target.value) setMonth(event.target.value); }}/>
    <IconButton label="次の月" onClick={() => setMonth(addMonths(month + '-01', 1).slice(0, 7))}><ChevronRight size={17}/></IconButton>
  </div>;
}

export function WeekPicker({ start, setStart, nextDisabled = false }: { start: string; setStart: (date: string) => void; nextDisabled?: boolean }) {
  return <div className="date-picker week-picker">
    <IconButton label="前の週" onClick={() => setStart(addDays(start, -7))}><ChevronLeft size={17}/></IconButton>
    <span><CalendarDays size={16}/>{shortDate(start)}〜{shortDate(addDays(start, 6))}</span>
    <IconButton label="次の週" disabled={nextDisabled} onClick={() => setStart(addDays(start, 7))}><ChevronRight size={17}/></IconButton>
  </div>;
}

export function Pager({ page, change, more, count }: { page: number; change: (page: number) => void; more: boolean; count?: number }) {
  return <div className="pager"><span>{count == null ? '' : count + '件'}</span><div>
    <IconButton label="前のページ" disabled={page <= 1} onClick={() => change(page - 1)}><ChevronLeft size={18}/></IconButton>
    <span>{page}</span><IconButton label="次のページ" disabled={!more} onClick={() => change(page + 1)}><ChevronRight size={18}/></IconButton>
  </div></div>;
}
