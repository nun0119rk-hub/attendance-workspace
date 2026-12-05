import { NextRequest, NextResponse } from 'next/server';
import { cookieName, session, login, logout, reset, issueReset, changePassword, sessionSeconds } from '@/lib/server/auth';
import { audit, database, demoEnabled, iso, type Database } from '@/lib/server/db';
import { AppError, choice, date, object, optionalId, requireValue, string } from '@/lib/server/input';
import { adminOnly, authorizedTarget, departments, employee, people, saveDepartment, saveEmployee, type Actor } from '@/lib/server/people';
import { assignRule, assignments, dateRange, monthCalendar, organization, saveHoliday, saveRule, saveShift, shifts, updateOrganization, workRules } from '@/lib/server/config';
import { approveAttendance, attendanceDetail, correct, correctionRequests, openAttendance, pendingCorrections, punch, reviewCorrection } from '@/lib/server/attendance';
import { calculatedAttendance, departmentTotals, emptyTotals } from '@/lib/server/calculation';
import { ownReports, reviewWeekly, saveWeekly, weeklyDetail, weeklyList } from '@/lib/server/weekly';
import { attendanceSheet, departmentSheet, download, summarySheet, weeklySheet } from '@/lib/server/export';
import type { DayRow, WeeklyRow } from '@/lib/model';
import { addDays, localDate, monthEnd, weekStart } from '@/lib/time';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path?: string[] }> };
const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

function visibleActor(person: Actor | null) {
  if (!person) return null;
  const { userId: _, ...details } = person;
  return details;
}

function cookie(response: NextResponse, request: NextRequest, token: string) {
  const secure = process.env.COOKIE_SECURE === '1' || (process.env.APP_ORIGIN || request.url).startsWith('https:');
  response.cookies.set(cookieName, token, { httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: token ? sessionSeconds : 0 });
  return response;
}

async function payload(request: NextRequest) {
  const expected = new URL(process.env.APP_ORIGIN || request.url).origin;
  requireValue(request.headers.get('origin') === expected, 'リクエスト元を確認できません。', 403);
  requireValue(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json',
    'リクエスト形式を確認してください。', 415);
  const reader = request.body?.getReader();
  requireValue(reader, '入力内容を確認してください。');
  const decoder = new TextDecoder();
  let body = '';
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > 262_144) {
      await reader.cancel();
      throw new AppError(413, '入力データが大きすぎます。');
    }
    body += decoder.decode(chunk.value, { stream: true });
  }
  let parsed: unknown;
  try { parsed = JSON.parse(body + decoder.decode()); } catch { throw new AppError(400, '入力内容を確認してください。'); }
  return object(parsed);
}

function monthParam(input: string | null) {
  const month = input || localDate().slice(0, 7);
  date(month + '-01', '対象月');
  return month;
}

function pageParam(input: string | null) {
  const value = Number(input || 1);
  requireValue(Number.isInteger(value) && value >= 1 && value <= 1000, 'ページ番号を確認してください。');
  return value;
}

function failure(error: unknown, key: string) {
  if (error instanceof AppError) return reply({ error: error.message }, error.status);
  if (error && typeof error === 'object' && 'code' in error && error.code === '23505') return reply({ error: '同じ内容が登録済みです。' }, 409);
  const message = error && typeof error === 'object' && 'message' in error ? error.message : String(error);
  console.error('Attendance API', key, message);
  return reply({ error: '処理できませんでした。時間をおいてお試しください。' }, 500);
}

export async function GET(request: NextRequest, context: Context) {
  const key = (await context.params).path?.join('/') || '';
  const params = request.nextUrl.searchParams;
  try {
    const db = await database();
    if (key === 'health') {
      await db.query('SELECT 1');
      return reply({ ok: true, app: 'attendance', instance: process.env.APP_INSTANCE_ID });
    }
    const actor = await session(db, request.cookies.get(cookieName)?.value);
    if (key === 'session') return reply({ person: visibleActor(actor), demo: demoEnabled(), now: new Date().toISOString() });
    requireValue(actor, 'ログインしてください。', 401);
    return await read(key, db, actor, params);
  } catch (error) {
    return failure(error, key);
  }
}

async function dashboard(db: Database, actor: Actor) {
  const org = await organization(db);
  const today = localDate();
  const week = weekStart(today, org.reportWeekStart);
  const month = today.slice(0, 7);
  const admin = actor.role === 'admin';
  const [day, ownMonth, weekly, open, pending, recent] = await Promise.all([
    calculatedAttendance(db, today, today, admin ? null : [actor.id]),
    calculatedAttendance(db, month + '-01', monthEnd(month), [actor.id]),
    weeklyList(db, week, admin ? null : [actor.id]),
    openAttendance(db, actor.id),
    pendingCorrections(db, admin ? null : actor.id),
    admin ? null : calculatedAttendance(db, addDays(today, -6), today, [actor.id]),
  ]);
  return { date: today, now: new Date().toISOString(), week, org, days: day.rows, weekly, open,
    ownDays: recent?.rows || [], ownReport: weekly.find(row => row.employeeId === actor.id) ?? null,
    totals: ownMonth.summaries[0]?.totals || emptyTotals(), pending,
  };
}

function matches(row: { name: string; employeeNo: string; departmentId: string }, params: URLSearchParams) {
  const q = (params.get('q') || '').trim().toLocaleLowerCase('ja').slice(0, 100);
  const department = params.get('department');
  return (!department || row.departmentId === department) &&
    (!q || (row.name + ' ' + row.employeeNo).toLocaleLowerCase('ja').replaceAll('　', ' ').includes(q.replaceAll('　', ' ')));
}

function filterAttendance(rows: DayRow[], params: URLSearchParams) {
  const state = params.get('state');
  return rows.filter(row => {
    if (!matches(row, params)) return false;
    if (state === 'attention') return ['missing','incomplete','unscheduled'].includes(row.state) || row.flags.length > 0;
    if (state === 'missed') return ['missing','incomplete'].includes(row.state);
    if (state === 'punched') return Boolean(row.attendance);
    return !state || row.state === state;
  });
}

function filterWeekly(rows: WeeklyRow[], params: URLSearchParams) {
  const state = params.get('state');
  return rows.filter(row => matches(row, params) && (!state || row.status === state ||
    (state === 'unsubmitted' && (row.status === 'none' || row.status === 'draft'))));
}

function weekParam(input: string | null, start: number) {
  return input ? date(input, '週の開始日') : weekStart(localDate(), start);
}

async function read(key: string, db: Database, actor: Actor, params: URLSearchParams) {
  switch (key) {
    case 'dashboard':
      return reply(await dashboard(db, actor));
    case 'month': {
      const month = monthParam(params.get('month'));
      const target = authorizedTarget(actor, params.get('employee'));
      const person = await employee(db, target);
      const result = await calculatedAttendance(db, month + '-01', monthEnd(month), [target]);
      return reply({ month, person: visibleActor(person), rows: result.rows.reverse(),
        totals: result.summaries[0]?.totals || emptyTotals(), settlements: result.summaries[0]?.settlements || [] });
    }
    case 'attendance': {
      adminOnly(actor);
      const { start, end } = dateRange(params.get('from'), params.get('to'));
      const target = optionalId(params.get('employee'));
      const page = pageParam(params.get('page'));
      const calculated = await calculatedAttendance(db, start, end, target ? [target] : null);
      const all = filterAttendance(calculated.rows, params);
      return reply({ start, end, count: all.length, rows: all.slice(25 * (page - 1), 25 * page) });
    }
    case 'attendance/detail': {
      const target = authorizedTarget(actor, params.get('employee'));
      const day = date(params.get('date'));
      const person = await employee(db, target);
      const info = await attendanceDetail(db, target, day);
      const org = await organization(db);
      return reply({ ...info, person: visibleActor(person), proxy: org.proxyPunch });
    }
    case 'attendance/requests': {
      const rows = await correctionRequests(db, actor.role === 'admin' ? null : actor.id, undefined, pageParam(params.get('page')));
      return reply({ rows: rows.slice(0,25), more: rows.length > 25 });
    }
    case 'weekly': {
      const org = await organization(db);
      const start = weekParam(params.get('week'), org.reportWeekStart);
      return reply({ start, org, ...await ownReports(db, actor, start) });
    }
    case 'weekly/team': {
      adminOnly(actor);
      const org = await organization(db);
      const start = weekParam(params.get('week'), org.reportWeekStart);
      return reply({ start, org, rows: filterWeekly(await weeklyList(db, start), params) });
    }
    case 'weekly/detail':
      return reply(await weeklyDetail(db, actor, optionalId(params.get('id'))));
    case 'directory': {
      adminOnly(actor);
      const [staff, teams] = await Promise.all([people(db), departments(db)]);
      return reply({ people: staff.map(visibleActor), departments: teams });
    }
    case 'rules': {
      adminOnly(actor);
      const month = monthParam(params.get('month'));
      const [rules, history, plans] = await Promise.all([workRules(db), assignments(db), shifts(db, null, month + '-01', monthEnd(month))]);
      return reply({ rules, assignments: history, shifts: plans });
    }
    case 'holidays': {
      adminOnly(actor);
      const month = monthParam(params.get('month'));
      return reply({ rows: await monthCalendar(db, month) });
    }
    case 'settings':
      adminOnly(actor);
      return reply({ org: await organization(db) });
    case 'summary': {
      adminOnly(actor);
      const month = monthParam(params.get('month'));
      const { summaries } = await calculatedAttendance(db, month + '-01', monthEnd(month), null);
      const rows = summaries.filter(item => matches(item, params));
      return reply({ rows, departments: departmentTotals(rows) });
    }
    case 'audit': {
      adminOnly(actor);
      return reply(await auditRows(db, params));
    }
    case 'export':
      return exportFile(db, actor, params);
    default:
      throw new AppError(404, '指定されたページが見つかりません。');
  }
}

async function auditRows(db: Database, params: URLSearchParams) {
  const action = string(params.get('action'), '操作種別', 80);
  const search = string(params.get('q'), '検索語', 100);
  const from = params.get('from') ? date(params.get('from'), '開始日') : null;
  const to = params.get('to') ? date(params.get('to'), '終了日') : null;
  requireValue(!from || !to || from <= to, '開始日と終了日を確認してください。');
  const page = pageParam(params.get('page'));
  const rows = await db.query<{ id: string; actor: string | null; action: string; target: string; type: string;
    at: string | Date; before: unknown; after: unknown }>(`SELECT a.id,e.name AS actor,a.action,a.target_id AS target,
    a.target_type AS type,a.created_at AS at,a.before_json AS before,a.after_json AS after
    FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id LEFT JOIN employees e ON e.id=u.employee_id
    WHERE ($1='' OR a.action LIKE $1||'%') AND ($2='' OR strpos(lower(COALESCE(e.name,'')||' '||a.target_id||' '||a.action),lower($2))>0)
    AND ($3::date IS NULL OR (a.created_at AT TIME ZONE 'Asia/Tokyo')::date >= $3)
    AND ($4::date IS NULL OR (a.created_at AT TIME ZONE 'Asia/Tokyo')::date <= $4)
    ORDER BY a.created_at DESC,a.id DESC LIMIT 26 OFFSET $5`, [action, search, from, to, 25 * (page - 1)]);
  return { rows: rows.slice(0,25).map(row => ({ ...row, at: iso(row.at) })), more: rows.length > 25 };
}

async function exportFile(db: Database, actor: Actor, params: URLSearchParams) {
  const type = choice(params.get('type'), ['attendance','summary','departments','weekly','personal'] as const, '出力するデータ');
  const format = choice(params.get('format'), ['csv','xlsx'] as const, '出力形式');
  if (type !== 'personal') adminOnly(actor);
  const month = monthParam(params.get('month'));
  let suffix = month;
  let data;
  if (type === 'weekly') {
    const org = await organization(db);
    suffix = weekParam(params.get('week'), org.reportWeekStart);
    data = weeklySheet(filterWeekly(await weeklyList(db, suffix), params), suffix);
  } else {
    const target = type === 'personal' ? authorizedTarget(actor, params.get('employee')) : optionalId(params.get('employee'));
    const range = type === 'attendance' && params.has('from') ? dateRange(params.get('from'), params.get('to')) :
      { start: month + '-01', end: monthEnd(month) };
    if (type === 'attendance' && params.has('from')) suffix = range.start + '_' + range.end;
    const { rows, summaries } = await calculatedAttendance(db, range.start, range.end, target ? [target] : null);
    if (type === 'summary') data = summarySheet(summaries.filter(row => matches(row, params)));
    else if (type === 'departments') data = departmentSheet(summaries.filter(row => matches(row, params)));
    else if (type === 'personal') data = attendanceSheet(rows.reverse());
    else data = attendanceSheet(filterAttendance(rows, params));
  }
  const file = await download(data, format, suffix);
  await audit(db, actor.userId, 'export.' + type, 'export', suffix, null, { format, count: data.rows.length,
    state: params.get('state') || '', department: params.get('department') || '', employeeId: params.get('employee') || '' });
  return file;
}

export async function POST(request: NextRequest, context: Context) {
  const key = (await context.params).path?.join('/') || '';
  try {
    const body = await payload(request);
    const db = await database();
    if (key === 'login' || key === 'demo-login') {
      const { actor, token } = await login(db, body, key === 'demo-login');
      return cookie(reply({ person: visibleActor(actor) }), request, token);
    }
    if (key === 'reset') {
      await reset(db, body);
      return reply({ ok: true });
    }
    const token = request.cookies.get(cookieName)?.value || '';
    const actor = await session(db, token);
    if (key === 'logout') {
      if (actor) await logout(db, actor, token);
      return cookie(reply({ ok: true }), request, '');
    }
    requireValue(actor, 'ログインしてください。', 401);
    return await write(key, db, actor, body, token);
  } catch (error) {
    return failure(error, key);
  }
}

async function write(key: string, db: Database, actor: Actor, body: Record<string, unknown>, token: string) {
  switch (key) {
    case 'password': await changePassword(db, actor, body, token); return reply({ ok: true });
    case 'punch': return reply(await punch(db, actor, body));
    case 'attendance/request': await correct(db, actor, body, true); return reply({ ok: true });
    case 'weekly/save': await saveWeekly(db, actor, body); return reply({ ok: true });
  }
  adminOnly(actor);
  switch (key) {
    case 'attendance/adjust': await correct(db, actor, body, false); break;
    case 'attendance/approve': await approveAttendance(db, actor, body); break;
    case 'attendance/review': await reviewCorrection(db, actor, body); break;
    case 'weekly/review': await reviewWeekly(db, actor, body); break;
    case 'employee/save': await saveEmployee(db, actor, body); break;
    case 'employee/reset': return reply({ token: await issueReset(db, actor, optionalId(body.employeeId)) });
    case 'department/save': await saveDepartment(db, actor, body); break;
    case 'rule/save': await saveRule(db, actor, body); break;
    case 'rule/assign': await assignRule(db, actor, body); break;
    case 'shift/save': await saveShift(db, actor, body); break;
    case 'holiday/save': await saveHoliday(db, actor, body); break;
    case 'settings/save': await updateOrganization(db, actor, body); break;
    default: throw new AppError(404, '指定されたページが見つかりません。');
  }
  return reply({ ok: true });
}
