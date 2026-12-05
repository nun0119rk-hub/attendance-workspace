import type { Attendance, BreakPeriod, CorrectionRequest, Times } from '../model';
import { addDays, dayMs, localDate } from '../time';
import { lockEmployee, organization } from './config';
import { audit, id, iso, isoOrNull, json, one, recordApproval, type Database, type Queryable } from './db';
import { choice, date, dateAndTime, object, optionalId, requireValue, string } from './input';
import { authorizedTarget, eligible, employee, type Actor } from './people';

type RawAttendance = {
  id: string; employeeId: string; date: string; in: string | Date; out: string | Date | null;
  approved: boolean; breaks: BreakPeriod[];
};

export async function attendance(db: Queryable, employees: string[], from?: string, to?: string) {
  if (!employees.length) return [];
  const rows = await db.query<RawAttendance>(`SELECT a.id,employee_id AS "employeeId",work_date::text AS date,
    clock_in_at AS "in",clock_out_at AS out,approved_at IS NOT NULL AS approved,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('start',b.break_start_at,'end',b.break_end_at) ORDER BY b.break_start_at)
      FROM break_records b WHERE b.attendance_record_id=a.id), '[]'::jsonb) AS breaks
    FROM attendance_records a WHERE employee_id=ANY($1::text[]) AND ($2::date IS NULL OR work_date>=$2)
      AND ($3::date IS NULL OR work_date<=$3) ORDER BY work_date`, [employees, from || null, to || null]);
  return rows.map((row): Attendance => ({
    id: row.id, employeeId: row.employeeId, date: row.date, approved: row.approved,
    times: { in: iso(row.in), out: isoOrNull(row.out), breaks: row.breaks.map(item => ({ start: iso(item.start), end: isoOrNull(item.end) })) },
  }));
}

export async function openAttendance(db: Queryable, employeeId: string) {
  const day = await one<{ date: string }>(db, `SELECT work_date::text AS date FROM attendance_records
    WHERE employee_id=$1 AND clock_out_at IS NULL`, [employeeId]);
  return day ? (await attendance(db, [employeeId], day.date, day.date))[0] : null;
}

export async function punch(db: Database, actor: Actor, body: Record<string, unknown>) {
  const target = authorizedTarget(actor, body.employeeId);
  const event = choice(body.event, ['in','break_start','break_end','out'] as const, '打刻種別');
  const key = optionalId(body.requestId);
  requireValue(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(key), '打刻IDが無効です。');
  return db.transaction(async tx => {
    await lockEmployee(tx, target);
    requireValue(target === actor.id || (await organization(tx)).proxyPunch, '代理打刻は無効です。', 403);
    const now = new Date();
    const today = localDate(now);
    const person = target === actor.id ? actor : await employee(tx, target);
    requireValue(person.active && eligible(person, today), '現在は打刻できない社員です。', 409);
    const existing = await one<{ employeeId: string; actorId: string; kind: string; at: Date | string; date: string }>(tx,
      `SELECT a.employee_id AS "employeeId",e.actor_user_id AS "actorId",e.kind,e.recorded_at AS at,a.work_date::text AS date
      FROM attendance_events e JOIN attendance_records a ON e.attendance_record_id=a.id WHERE e.id=$1`, [key]);
    if (existing) {
      requireValue(existing.employeeId === target && existing.actorId === actor.userId && existing.kind === event, '打刻IDが重複しています。', 409);
      return { at: iso(existing.at), date: existing.date };
    }

    const open = await openAttendance(tx, target);
    let attendanceId: string;
    let workDate: string;
    if (event === 'in') {
      requireValue(!open, '退勤していない勤務があります。勤務を終了するか、勤怠修正を依頼してください。', 409);
      const previous = (await attendance(tx, [target], today, today))[0];
      requireValue(!previous, '本日の出勤は記録済みです。', 409);
      const other = await one(tx, 'SELECT id FROM attendance_records WHERE employee_id=$1 AND clock_out_at>$2', [target, now]);
      requireValue(!other, '現在の時刻と重複する勤務があります。', 409);
      attendanceId = id();
      workDate = today;
      await tx.query(`INSERT INTO attendance_records (id,employee_id,work_date,clock_in_at,source)
        VALUES ($1,$2,$3,$4,$5)`, [attendanceId, target, today, now, target === actor.id ? 'punch' : 'proxy']);
    } else {
      requireValue(open, '先に出勤を打刻してください。', 409);
      requireValue(now.getTime() > Date.parse(open.times.in) && now.getTime() - Date.parse(open.times.in) <= dayMs,
        '出勤時刻から24時間を超えています。勤怠修正を依頼してください。', 409);
      attendanceId = open.id;
      workDate = open.date;
      const last = open.times.breaks.at(-1);
      const onBreak = Boolean(last && !last.end);
      if (event === 'break_start') {
        requireValue(!onBreak, 'すでに休憩中です。', 409);
        requireValue(!last?.end || now.getTime() >= Date.parse(last.end), '前の休憩と時刻が重複しています。', 409);
        await tx.query('INSERT INTO break_records (id,attendance_record_id,break_start_at) VALUES ($1,$2,$3)', [id(), attendanceId, now]);
      } else if (event === 'break_end') {
        requireValue(onBreak && last && now.getTime() > Date.parse(last.start), '休憩開始の打刻を確認してください。', 409);
        await tx.query('UPDATE break_records SET break_end_at=$2 WHERE attendance_record_id=$1 AND break_end_at IS NULL', [attendanceId, now]);
      } else {
        requireValue(!onBreak, '退勤前に休憩を終了してください。', 409);
        requireValue(!last?.end || now.getTime() >= Date.parse(last.end), '前の休憩と時刻が重複しています。', 409);
        await tx.query('UPDATE attendance_records SET clock_out_at=$2 WHERE id=$1', [attendanceId, now]);
      }
    }
    await tx.query('INSERT INTO attendance_events VALUES ($1,$2,$3,$4,$5)', [key, attendanceId, actor.userId, event, now]);
    await audit(tx, actor.userId, target === actor.id ? 'attendance.punch' : 'attendance.proxy', 'attendance', attendanceId,
      null, { employeeId: target, date: workDate, event, at: now.toISOString() });
    return { at: now.toISOString(), date: workDate };
  });
}

function proposedTimes(input: unknown, day: string): Times {
  const values = object(input);
  const clockIn = dateAndTime(values.in, '出勤');
  const out = values.out ? dateAndTime(values.out, '退勤') : null;
  const from = Date.parse(clockIn);
  const end = out ? Date.parse(out) : Date.now();
  requireValue(localDate(clockIn) === day && from <= Date.now(), '出勤日時は対象日の現在以前にしてください。');
  requireValue(!out || (end > from && end <= from + dayMs && end <= Date.now()), '退勤日時は出勤後24時間以内かつ現在以前にしてください。');
  requireValue(Array.isArray(values.breaks) && values.breaks.length <= 40, '休憩は40件以内で入力してください。');
  const breaks = values.breaks.map(item => {
    const row = object(item);
    return { start: dateAndTime(row.start, '休憩開始'), end: row.end ? dateAndTime(row.end, '休憩終了') : null };
  }).sort((a, b) => a.start.localeCompare(b.start));
  let previous = from;
  for (const item of breaks) {
    const first = Date.parse(item.start);
    const last = item.end ? Date.parse(item.end) : Infinity;
    requireValue(first >= previous && first <= end && first <= from + dayMs
      && (item.end ? last > first && last <= end && last <= from + dayMs : !out),
    '休憩は勤務時間内に入力し、重複しないようにしてください。');
    previous = last;
  }
  return { in: clockIn, out, breaks };
}

async function correctionContext(db: Queryable, target: string, day: string, times: Times) {
  const person = await employee(db, target);
  requireValue(day >= person.hireDate && (!person.retirementDate || day <= person.retirementDate), '在籍期間内の日付を指定してください。');
  const neighbors = await attendance(db, [target], addDays(day, -1), addDays(day, 1));
  const overlap = await one(db, `SELECT id FROM attendance_records WHERE employee_id=$1 AND work_date<>$2
    AND ($4::timestamptz IS NULL OR clock_in_at<$4) AND (clock_out_at IS NULL OR clock_out_at>$3)`,
  [target, day, times.in, times.out]);
  requireValue(!overlap, '他の日の勤務と時刻が重複しています。', 409);
  return neighbors.find(row => row.date === day);
}

async function applyCorrection(db: Queryable, actor: Actor, target: string, day: string, times: Times, reason: string, before?: Attendance) {
  const key = before?.id || id();
  await db.query(`INSERT INTO attendance_records (id,employee_id,work_date,clock_in_at,clock_out_at,source)
    VALUES ($1,$2,$3,$4,$5,'adjustment') ON CONFLICT (id) DO UPDATE SET
    clock_in_at=EXCLUDED.clock_in_at,clock_out_at=EXCLUDED.clock_out_at,approved_by=NULL,approved_at=NULL`,
  [key, target, day, times.in, times.out]);
  await db.query('DELETE FROM break_records WHERE attendance_record_id=$1', [key]);
  for (const item of times.breaks) {
    await db.query('INSERT INTO break_records VALUES ($1,$2,$3,$4)', [id(), key, item.start, item.end]);
  }
  await db.query(`INSERT INTO attendance_adjustments (id,attendance_record_id,changed_by,old_values_json,new_values_json,reason)
    VALUES ($1,$2,$3,$4,$5,$6)`, [id(), key, actor.userId, json(before?.times), json(times), reason]);
  await audit(db, actor.userId, 'attendance.adjust', 'attendance', key, before ?? null, { employeeId: target, date: day, times, reason });
}

export async function correct(db: Database, actor: Actor, body: Record<string, unknown>, request: boolean) {
  requireValue(!request || !body.employeeId || body.employeeId === actor.id, '本人の勤怠を指定してください。', 403);
  const target = request ? actor.id : authorizedTarget(actor, body.employeeId);
  const day = date(body.date);
  const times = proposedTimes(body.times, day);
  const reason = string(body.reason, '修正理由', 1500, true);
  await db.transaction(async tx => {
    await lockEmployee(tx, target);
    const before = await correctionContext(tx, target, day, times);
    if (!request) {
      await applyCorrection(tx, actor, target, day, times, reason, before);
      return;
    }
    const pending = await one(tx, "SELECT id FROM attendance_requests WHERE employee_id=$1 AND work_date=$2 AND status='pending'", [target, day]);
    requireValue(!pending, 'この日の修正申請は確認待ちです。', 409);
    const key = id();
    await tx.query(`INSERT INTO attendance_requests (id,employee_id,work_date,proposed,original,reason)
      VALUES ($1,$2,$3,$4,$5,$6)`, [key, target, day, json(times), json(before?.times), reason]);
    await audit(tx, actor.userId, 'attendance.request', 'attendance_request', key, before?.times ?? null, { date: day, times, reason });
  });
}

type StoredRequest = Omit<CorrectionRequest, 'createdAt'> & { createdAt: Date | string; original: Times | null };
const requestsSelect = `SELECT r.id,r.employee_id AS "employeeId",e.name,r.work_date::text AS date,r.proposed AS times,
  r.reason,r.status AS state,r.comment,r.created_at AS "createdAt",r.original
  FROM attendance_requests r JOIN employees e ON e.id=r.employee_id`;

export async function correctionRequests(db: Queryable, target: string | null, day?: string, page = 1) {
  const rows = await db.query<StoredRequest>(requestsSelect + ` WHERE ($1::text IS NULL OR r.employee_id=$1)
    AND ($2::date IS NULL OR r.work_date=$2) ORDER BY (r.status='pending') DESC,r.created_at DESC,r.id
    LIMIT 26 OFFSET $3`, [target, day ?? null, (page - 1) * 25]);
  return rows.map(({ original: _, ...row }): CorrectionRequest => ({ ...row, createdAt: iso(row.createdAt) }));
}

export async function pendingCorrections(db: Queryable, target: string | null) {
  return (await one<{ count: number }>(db, `SELECT count(*)::int AS count FROM attendance_requests
    WHERE status='pending' AND ($1::text IS NULL OR employee_id=$1)`, [target]))?.count || 0;
}

function comparable(times?: Times | null) {
  return times ? [times.in, times.out, times.breaks.map(item => [item.start, item.end])] : null;
}

export async function reviewCorrection(db: Database, actor: Actor, body: Record<string, unknown>) {
  const key = optionalId(body.id);
  const action = choice(body.action, ['approved','returned'] as const, '申請の処理');
  const comment = string(body.comment, 'コメント', 1500, action === 'returned');
  await db.transaction(async tx => {
    const candidate = await one<{ employeeId: string }>(tx, 'SELECT employee_id AS "employeeId" FROM attendance_requests WHERE id=$1', [key]);
    requireValue(candidate, '申請が見つかりません。', 404);
    await lockEmployee(tx, candidate.employeeId);
    const current = await one<StoredRequest>(tx, requestsSelect + ' WHERE r.id=$1', [key]);
    requireValue(current?.state === 'pending', 'この申請は処理済みです。', 409);
    if (action === 'approved') {
      const before = await correctionContext(tx, current.employeeId, current.date, current.times);
      requireValue(JSON.stringify(comparable(before?.times)) === JSON.stringify(comparable(current.original)),
        '申請後に勤怠が変更されました。差戻して再申請してください。', 409);
      await applyCorrection(tx, actor, current.employeeId, current.date, current.times, current.reason, before);
    }
    await tx.query('UPDATE attendance_requests SET status=$2,comment=$3 WHERE id=$1', [key, action, comment]);
    await recordApproval(tx, actor.userId, 'attendance_request', key, action, comment);
    await audit(tx, actor.userId, 'attendance.request.' + action, 'attendance_request', key, { status: 'pending' }, { status: action, comment });
  });
}

export async function approveAttendance(db: Database, actor: Actor, body: Record<string, unknown>) {
  const target = authorizedTarget(actor, body.employeeId);
  const day = date(body.date);
  await db.transaction(async tx => {
    await lockEmployee(tx, target);
    const current = (await attendance(tx, [target], day, day))[0];
    requireValue(current?.times.out, '退勤が記録されている勤務を承認できます。', 409);
    if (current.approved) return;
    await tx.query('UPDATE attendance_records SET approved_at=now(),approved_by=$2 WHERE id=$1', [current.id, actor.userId]);
    await recordApproval(tx, actor.userId, 'attendance', current.id, 'approved', '');
    await audit(tx, actor.userId, 'attendance.approve', 'attendance', current.id, null, { employeeId: target, date: day });
  });
}

export async function attendanceDetail(db: Queryable, employeeId: string, day: string) {
  const current = (await attendance(db, [employeeId], day, day))[0] ?? null;
  const requests = await correctionRequests(db, employeeId, day);
  const events = current ? await db.query<{ event: string; actor: string; at: Date | string }>(`SELECT a.kind AS event,e.name AS actor,a.recorded_at AS at
    FROM attendance_events a JOIN users u ON u.id=a.actor_user_id JOIN employees e ON e.id=u.employee_id
    WHERE a.attendance_record_id=$1 ORDER BY a.recorded_at`, [current.id]) : [];
  const adjustments = current ? await db.query<{ reason: string; actor: string; at: Date | string; before: Times | null; after: Times }>(
    `SELECT a.reason,e.name AS actor,a.changed_at AS at,a.old_values_json AS before,a.new_values_json AS after
      FROM attendance_adjustments a JOIN users u ON u.id=a.changed_by JOIN employees e ON e.id=u.employee_id
      WHERE a.attendance_record_id=$1 ORDER BY a.changed_at DESC`, [current.id]) : [];
  return { attendance: current, requests, events, adjustments };
}
