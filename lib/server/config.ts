import { addDays, calendarDays, dateTime, dayOfWeek, localDate, monthEnd } from '../time';
import { organizationDefaults, ruleDefaults, type Assignment, type Holiday, type Organization, type RuleSettings, type Shift, type WorkRule } from '../model';
import { audit, id, json, one, type Database, type Queryable } from './db';
import { choice, clock, date, integer, object, optionalId, requireValue, string } from './input';
import { employee, type Actor } from './people';
import { publicHolidays } from './holidays';

export async function organization(db: Queryable) {
  const row = await one<{ value: Organization }>(db, "SELECT value FROM settings WHERE key='organization'");
  return { ...organizationDefaults, ...row?.value };
}

export async function updateOrganization(db: Database, actor: Actor, body: Record<string, unknown>) {
  const after: Organization = {
    proxyPunch: body.proxyPunch === true,
    reportWeekStart: integer(body.reportWeekStart, 0, 6, '週報の開始曜日'),
    deadlineDays: integer(body.deadlineDays, 0, 14, '週報締切までの日数'),
    deadlineTime: clock(body.deadlineTime, '締切時刻'),
    resubmitDays: integer(body.resubmitDays, 0, 90, '再提出期限'),
  };
  await db.transaction(async tx => {
    await tx.query("SELECT key FROM settings WHERE key='organization' FOR UPDATE");
    const before = await organization(tx);
    await tx.query("UPDATE settings SET value=$1 WHERE key='organization'", [json(after)]);
    await audit(tx, actor.userId, 'settings.update', 'settings', 'organization', before, after);
  });
}

export function workRules(db: Queryable) {
  return db.query<WorkRule>(`SELECT id,rule_code AS code,rule_type AS type,name,settings_json AS settings,is_active AS active
    FROM work_rules ORDER BY is_active DESC,rule_code`);
}

export function assignments(db: Queryable, employees: string[] | null = null, from: string | null = null, to: string | null = null) {
  return db.query<Assignment>(`SELECT a.id,a.employee_id AS "employeeId",a.work_rule_id AS "ruleId",a.valid_from::text AS start,
    a.valid_to::text AS end,wr.name AS "ruleName",wr.rule_type AS type FROM employee_work_rules a
    JOIN work_rules wr ON a.work_rule_id=wr.id
    WHERE ($1::text[] IS NULL OR a.employee_id=ANY($1))
    AND ($2::date IS NULL OR a.valid_to IS NULL OR a.valid_to >= $2)
    AND ($3::date IS NULL OR a.valid_from <= $3) ORDER BY a.valid_from DESC`, [employees, from, to]);
}

export function plannedSeconds(start: string, end: string, breakMinutes: number) {
  const day = '2026-01-01';
  const first = dateTime(day, start);
  const last = dateTime(end > start ? day : addDays(day, 1), end);
  return (last - first) / 1000 - 60 * breakMinutes;
}

function periodSettings(input: unknown, type: WorkRule['type']): RuleSettings {
  const data = object(input);
  const settings: RuleSettings = {
    ...ruleDefaults,
    statutoryWeekday: integer(data.statutoryWeekday, -1, 6, '法定休日の曜日'),
    workWeekStart: integer(data.workWeekStart, 0, 6, '週の起算曜日'),
    dailyLimit: integer(data.dailyLimit, 1, 1440, '1日の基準上限'),
    weeklyLimit: integer(data.weeklyLimit, 1, 10080, '1週の基準上限'),
    nightStart: clock(data.nightStart, '深夜帯の開始時刻'),
    nightEnd: clock(data.nightEnd, '深夜帯の終了時刻'),
  };
  requireValue(settings.nightStart !== settings.nightEnd, '深夜帯の開始と終了は異なる時刻を設定してください。');
  if (type === 'fixed') {
    settings.start = clock(data.start, '所定始業');
    settings.end = clock(data.end, '所定終業');
    settings.breakMinutes = integer(data.breakMinutes, 0, 1439, '所定休憩（分）');
    settings.plannedMinutes = plannedSeconds(settings.start, settings.end, settings.breakMinutes) / 60;
    requireValue(settings.start !== settings.end && settings.plannedMinutes > 0, '始業・終業と休憩時間を確認してください。');
  }
  if (type === 'flex') {
    settings.plannedMinutes = integer(data.plannedMinutes, 1, 1440, '1日の標準時間（分）');
    settings.flexAnchor = date(data.flexAnchor, '清算期間の起算日');
    requireValue(Number(settings.flexAnchor.slice(-2)) <= 28, '清算期間の起算日は1日から28日の間で設定してください。');
    settings.flexMonths = integer(data.flexMonths, 1, 3, '清算期間（月）');
    settings.flexTarget = integer(data.flexTarget, 0, 132480, '清算期間の所定総時間（分）');
    settings.flexSubperiodLimit = integer(data.flexSubperiodLimit, 1, 10080, '月区分の週換算上限（分）');
    settings.flexStart = clock(data.flexStart, 'フレキシブルタイム開始', true);
    settings.flexEnd = clock(data.flexEnd, 'フレキシブルタイム終了', true);
    settings.coreStart = clock(data.coreStart, 'コアタイム開始', true);
    settings.coreEnd = clock(data.coreEnd, 'コアタイム終了', true);
    for (const [first, last, label] of [[settings.flexStart, settings.flexEnd, 'フレキシブルタイム'],
      [settings.coreStart, settings.coreEnd, 'コアタイム']]) {
      requireValue((!first && !last) || (first && last && first < last), label + 'の開始・終了を確認してください。');
    }
    requireValue(!settings.flexStart || !settings.coreStart || (settings.flexStart <= settings.coreStart && settings.coreEnd <= settings.flexEnd),
      'コアタイムはフレキシブルタイムの範囲内に設定してください。');
  }
  return settings;
}

export async function saveRule(db: Database, actor: Actor, body: Record<string, unknown>) {
  const key = optionalId(body.id) || id();
  const code = string(body.code, '制度コード', 24, true);
  const name = string(body.name, '勤務制度名', 100, true);
  const active = body.active !== false;
  await db.transaction(async tx => {
    await tx.query("SELECT key FROM settings WHERE key='organization' FOR UPDATE");
    const before = (await workRules(tx)).find(rule => rule.id === key);
    requireValue(!body.id || before, '勤務制度が見つかりません。', 404);
    const duplicate = await one(tx, 'SELECT id FROM work_rules WHERE rule_code=$1 AND id<>$2', [code, key]);
    requireValue(!duplicate, '同じ制度コードが登録されています。', 409);
    const type = before?.type || choice(body.type, ['fixed', 'flex', 'shift'] as const, '勤務制度の種類');
    const settings = before?.settings || periodSettings(body.settings, type);
    await tx.query(`INSERT INTO work_rules (id,rule_code,rule_type,name,settings_json,is_active) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (id) DO UPDATE SET rule_code=EXCLUDED.rule_code,name=EXCLUDED.name,is_active=EXCLUDED.is_active`,
    [key, code, type, name, json(settings), active]);
    await audit(tx, actor.userId, before ? 'rule.update' : 'rule.create', 'rule', key, before, { code, type, name, settings, active });
  });
}

export async function lockEmployee(db: Queryable, employeeId: string) {
  const record = await one(db, 'SELECT id FROM employees WHERE id=$1 FOR UPDATE', [employeeId]);
  requireValue(record, '社員が見つかりません。', 404);
}

export async function assignRule(db: Database, actor: Actor, body: Record<string, unknown>) {
  const employeeId = optionalId(body.employeeId);
  const ruleId = optionalId(body.ruleId);
  const start = date(body.start, '適用開始日');
  const end = body.end ? date(body.end, '適用終了日') : null;
  requireValue(!end || end >= start, '適用終了日は開始日以降にしてください。');
  await db.transaction(async tx => {
    await lockEmployee(tx, employeeId);
    const target = await employee(tx, employeeId);
    requireValue(start >= target.hireDate && (!target.retirementDate || start <= target.retirementDate), '在籍期間の適用開始日を指定してください。');
    const rule = await one(tx, 'SELECT id FROM work_rules WHERE id=$1 AND is_active', [ruleId]);
    requireValue(rule, '利用可能な勤務制度を選択してください。');
    const overlap = await assignments(tx, [employeeId], start, end);
    const previous = overlap.find(item => item.start < start && item.end === null);
    requireValue(overlap.length === (previous ? 1 : 0), '適用期間が既存の割当と重複しています。', 409);
    if (previous) {
      const endPrevious = addDays(start, -1);
      await tx.query('UPDATE employee_work_rules SET valid_to=$2 WHERE id=$1', [previous.id, endPrevious]);
      await audit(tx, actor.userId, 'assignment.close', 'assignment', previous.id, previous, { ...previous, end: endPrevious });
    }
    const key = id();
    await tx.query('INSERT INTO employee_work_rules (id,employee_id,work_rule_id,valid_from,valid_to,assigned_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [key, employeeId, ruleId, start, end, actor.userId]);
    await audit(tx, actor.userId, 'assignment.create', 'assignment', key, null, { employeeId, ruleId, start, end });
  });
}

export function shifts(db: Queryable, employees: string[] | null, from: string, to: string) {
  return db.query<Shift>(`SELECT employee_id AS "employeeId",work_date::text AS date,starts AS start,
    ends AS end,break_minutes AS "breakMinutes",is_off AS off FROM shifts
    WHERE ($1::text[] IS NULL OR employee_id=ANY($1)) AND work_date BETWEEN $2 AND $3 ORDER BY work_date,employee_id`,
  [employees, from, to]);
}

export async function saveShift(db: Database, actor: Actor, body: Record<string, unknown>) {
  const employeeId = optionalId(body.employeeId);
  const day = date(body.date);
  const off = body.off === true;
  const start = off ? '00:00' : clock(body.start, 'シフト開始時刻');
  const end = off ? '00:00' : clock(body.end, 'シフト終了時刻');
  const minutes = off ? 0 : integer(body.breakMinutes, 0, 1439, '予定休憩（分）');
  requireValue(off || (start !== end && plannedSeconds(start, end, minutes) > 0), 'シフト時刻と休憩時間を確認してください。');
  await db.transaction(async tx => {
    await lockEmployee(tx, employeeId);
    const current = await assignments(tx, [employeeId], day, day);
    requireValue(current[0]?.type === 'shift', 'この日にシフト制が適用されている社員を選択してください。');
    const before = (await shifts(tx, [employeeId], day, day))[0];
    await tx.query(`INSERT INTO shifts VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (employee_id,work_date)
      DO UPDATE SET starts=EXCLUDED.starts,ends=EXCLUDED.ends,break_minutes=EXCLUDED.break_minutes,is_off=EXCLUDED.is_off`,
    [employeeId, day, start, end, minutes, off]);
    await audit(tx, actor.userId, before ? 'shift.update' : 'shift.create', 'shift', employeeId + '/' + day, before,
      { employeeId, date: day, start, end, breakMinutes: minutes, off });
  });
}

export function holidays(db: Queryable, from: string, to: string) {
  return db.query<Holiday>(`SELECT holiday_date::text AS date,name,holiday_type AS kind,source
    FROM holiday_calendar WHERE holiday_date BETWEEN $1 AND $2 ORDER BY holiday_date`, [from, to]);
}

export function monthCalendar(db: Queryable, month: string) {
  return holidays(db, month + '-01', monthEnd(month));
}

export async function saveHoliday(db: Database, actor: Actor, body: Record<string, unknown>) {
  const day = date(body.date);
  const restore = body.restore === true;
  const original = restore ? publicHolidays.find(item => item.date === day) : undefined;
  const name = restore ? original?.name || '' : string(body.name, '名称', 100, true);
  const kind = restore ? 'scheduled' : choice(body.kind, ['working','statutory','scheduled'] as const, '休日区分');
  const source = restore ? 'cabinet' : 'company';
  await db.transaction(async tx => {
    await tx.query("SELECT key FROM settings WHERE key='organization' FOR UPDATE");
    const before = (await holidays(tx, day, day))[0];
    if (!restore || original) {
      await tx.query(`INSERT INTO holiday_calendar VALUES ($1,$2,$3,$4)
        ON CONFLICT (holiday_date) DO UPDATE SET name=EXCLUDED.name,holiday_type=EXCLUDED.holiday_type,source=EXCLUDED.source`,
      [day, name, kind, source]);
    } else {
      await tx.query('DELETE FROM holiday_calendar WHERE holiday_date=$1', [day]);
    }
    await audit(tx, actor.userId, restore ? 'holiday.restore' : 'holiday.update', 'holiday', day, before,
      !restore || original ? { date: day, name, kind, source } : null);
  });
}

export function effectiveHoliday(day: string, settings: RuleSettings, override?: Holiday, shift?: Shift) {
  if (override && override.source !== 'cabinet') return { kind: override.kind, holiday: override.name };
  if (dayOfWeek(day) === settings.statutoryWeekday) return { kind: 'statutory' as const, holiday: override?.name || '法定休日' };
  if (shift?.off) return { kind: 'scheduled' as const, holiday: override?.name || 'シフト休' };
  if (override) return { kind: override.kind, holiday: override.name };
  if ([0, 6].includes(dayOfWeek(day))) return { kind: 'scheduled' as const, holiday: '週休日' };
  return { kind: 'working' as const, holiday: '' };
}

export function dateRange(from: unknown, to: unknown, defaultDay = localDate()) {
  const start = from ? date(from, '開始日') : defaultDay;
  const end = to ? date(to, '終了日') : start;
  requireValue(start <= end && calendarDays(start, end) <= 92, '開始日と終了日を確認してください。指定できる期間は93日までです。');
  return { start, end };
}
