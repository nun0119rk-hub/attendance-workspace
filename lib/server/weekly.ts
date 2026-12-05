import type { HistoryItem, TaskLine, WeeklyReport, WeeklyRow } from '../model';
import { addDays, dateTime, localDate, weekStart } from '../time';
import { lockEmployee, organization } from './config';
import { audit, id, iso, isoOrNull, one, recordApproval, type Database, type Queryable } from './db';
import { choice, date, integer, object, optionalId, requireValue, string } from './input';
import { eligible, people, type Actor } from './people';

type RawReport = Omit<WeeklyReport, 'tasks' | 'submittedAt' | 'updatedAt' | 'returnedAt'> & {
  submittedAt: string | Date | null; returnedAt: string | Date | null; updatedAt: string | Date;
};
const reportSelect = `SELECT id,employee_id AS "employeeId",period_start::text AS start,period_end::text AS end,status,
  activities,results,issues,next_week AS "nextWeek",submitted_at AS "submittedAt",returned_at AS "returnedAt",
  updated_at AS "updatedAt",revision FROM weekly_reports`;

function mappedReport(row: RawReport, tasks: TaskLine[]): WeeklyReport {
  return { ...row, tasks, submittedAt: isoOrNull(row.submittedAt), updatedAt: iso(row.updatedAt), returnedAt: isoOrNull(row.returnedAt) };
}

export async function ownReports(db: Queryable, actor: Actor, start: string) {
  const periods = await db.query<{ start: string; end: string; status: WeeklyReport['status'] }>(
    'SELECT period_start::text AS start,period_end::text AS end,status FROM weekly_reports WHERE employee_id=$1 ORDER BY period_start DESC LIMIT 104',
    [actor.id]);
  const report = await one<RawReport>(db, reportSelect + ' WHERE employee_id=$1 AND period_start=$2', [actor.id, start]);
  return { periods, ...await reportWithHistory(db, report) };
}

async function reportWithHistory(db: Queryable, report?: RawReport) {
  if (!report) return { report: null, history: [] as HistoryItem[] };
  const tasks = await db.query<TaskLine>(`SELECT project_name AS project,task_description AS task,result,hours::float8 AS hours
    FROM weekly_report_tasks WHERE weekly_report_id=$1 ORDER BY sort_order`, [report.id]);
  const history = await db.query<Omit<HistoryItem, 'at'> & { at: string | Date }>(`SELECT e.name AS actor,a.action,a.comment,a.acted_at AS at
    FROM approvals a JOIN users u ON u.id=a.approver_user_id JOIN employees e ON e.id=u.employee_id
    WHERE a.target_type='weekly' AND a.target_id=$1 ORDER BY a.acted_at DESC`, [report.id]);
  return { report: mappedReport(report, tasks), history: history.map(item => ({ ...item, at: iso(item.at) })) };
}

export async function weeklyDetail(db: Queryable, actor: Actor, key: string) {
  const report = await one<RawReport>(db, reportSelect + ' WHERE id=$1', [key]);
  requireValue(report && (actor.role === 'admin' || report.employeeId === actor.id), '週報が見つかりません。', 404);
  return reportWithHistory(db, report);
}

export async function weeklyList(db: Queryable, start: string, ids: string[] | null = null) {
  const persons = await people(db, ids);
  const end = addDays(start, 6);
  const rows = await db.query<{ employeeId: string; id: string; status: WeeklyReport['status']; end: string; submittedAt: Date | string | null; taskHours: number }>(
    `SELECT w.employee_id AS "employeeId",w.id,w.status,w.period_end::text AS end,w.submitted_at AS "submittedAt",
    COALESCE((SELECT sum(hours) FROM weekly_report_tasks t WHERE t.weekly_report_id=w.id),0)::float8 AS "taskHours"
    FROM weekly_reports w WHERE w.period_start=$1 AND ($2::text[] IS NULL OR w.employee_id=ANY($2))`, [start, ids]);
  const byId = new Map(rows.map(row => [row.employeeId, row]));
  return persons.filter(person => eligible(person, start, end) || byId.has(person.id)).map((person): WeeklyRow => {
    const row = byId.get(person.id);
    return { employeeId: person.id, employeeNo: person.employeeNo, name: person.name, departmentId: person.departmentId,
      department: person.department, id: row?.id || null, status: row?.status || 'none', end: row?.end || null,
      submittedAt: isoOrNull(row?.submittedAt ?? null), taskHours: row?.taskHours || 0 };
  });
}

function taskLines(input: unknown, submit: boolean) {
  requireValue(Array.isArray(input) && input.length <= 40, '作業明細は40行以内で入力してください。');
  return input.map(item => {
    const row = object(item);
    const project = string(row.project, 'プロジェクト', 150);
    const task = string(row.task, '作業内容', 300);
    const result = string(row.result, '成果', 300);
    const hours = row.hours;
    requireValue(typeof hours === 'number' && Number.isFinite(hours) && hours >= 0 && hours <= 168
      && Math.abs(Math.round(hours * 100) - hours * 100) < 1e-8, '作業時間は0〜168時間を小数第2位までで入力してください。');
    requireValue(!submit || !(project || task || result || hours) || (project && task), '明細のプロジェクト名と作業内容を入力してください。');
    return { project, task, result, hours };
  }).filter(row => row.project || row.task || row.result || row.hours);
}

export async function saveWeekly(db: Database, actor: Actor, body: Record<string, unknown>) {
  const start = date(body.start, '週の開始日');
  const end = addDays(start, 6);
  const revision = integer(body.revision, 0, 2_000_000_000, '更新番号');
  const submit = body.submit === true;
  const activities = string(body.activities, '業務内容', 6000, submit);
  const results = string(body.results, '作業実績', 6000);
  const issues = string(body.issues, '課題・相談事項', 6000);
  const nextWeek = string(body.nextWeek, '来週の予定', 6000);
  const tasks = taskLines(body.tasks, submit);
  await db.transaction(async tx => {
    await lockEmployee(tx, actor.id);
    const org = await organization(tx);
    const today = localDate();
    const current = await one<RawReport>(tx, reportSelect + ' WHERE employee_id=$1 AND period_start=$2 FOR UPDATE', [actor.id,start]);
    requireValue(current || (start === weekStart(start, org.reportWeekStart) && start <= today && eligible(actor, start, end)),
      '在籍期間内の有効な週を指定してください。');
    requireValue((current?.revision || 0) === revision, '別の画面で週報が更新されました。再読み込みしてください。', 409);
    requireValue(!current || current.status === 'draft' || current.status === 'returned', '提出済みの週報は編集できません。', 409);
    if (!current) {
      const overlap = await one(tx, 'SELECT id FROM weekly_reports WHERE employee_id=$1 AND period_start<=$3 AND period_end>=$2',
        [actor.id, start, end]);
      requireValue(!overlap, '対象期間が既存の週報と重複します。作成済みの週報を選んでください。', 409);
    }
    if (submit && current?.status === 'returned' && current.returnedAt && org.resubmitDays > 0) {
      const boundary = dateTime(addDays(localDate(current.returnedAt), org.resubmitDays), org.deadlineTime);
      requireValue(Date.now() <= boundary, '再提出期限を過ぎています。管理者に連絡してください。', 409);
    }
    const key = current?.id || id();
    const newState = submit ? 'submitted' : current?.status === 'returned' ? 'returned' : 'draft';
    const stamp = submit ? new Date() : current?.submittedAt || null;
    await tx.query(`INSERT INTO weekly_reports (id,employee_id,period_start,period_end,status,activities,results,issues,next_week,submitted_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status,activities=EXCLUDED.activities,
      results=EXCLUDED.results,issues=EXCLUDED.issues,next_week=EXCLUDED.next_week,submitted_at=EXCLUDED.submitted_at,
      updated_at=now(),revision=weekly_reports.revision+1`,
    [key, actor.id, start, end, newState, activities, results, issues, nextWeek, stamp]);
    await tx.query('DELETE FROM weekly_report_tasks WHERE weekly_report_id=$1', [key]);
    for (const [index, line] of tasks.entries()) {
      await tx.query('INSERT INTO weekly_report_tasks VALUES ($1,$2,$3,$4,$5,$6)', [key, index, line.project, line.task, line.result, line.hours]);
    }
    const action = submit ? current?.status === 'returned' ? 'weekly.resubmit' : 'weekly.submit' : 'weekly.save';
    if (submit) await recordApproval(tx, actor.userId, 'weekly', key, newState, '');
    await audit(tx, actor.userId, action, 'weekly', key, current ? { status: current.status } : null, { start, status: newState });
  });
}

export async function reviewWeekly(db: Database, actor: Actor, body: Record<string, unknown>) {
  const key = optionalId(body.id);
  const action = choice(body.action, ['confirmed','returned','comment'] as const, '確認内容');
  const comment = string(body.comment, 'コメント', 3000, action !== 'confirmed');
  const revision = integer(body.revision, 1, 2_000_000_000, '更新番号');
  await db.transaction(async tx => {
    const report = await one<RawReport>(tx, reportSelect + ' WHERE id=$1 FOR UPDATE', [key]);
    requireValue(report && report.status !== 'draft', '提出済みの週報を確認できます。', 409);
    requireValue(report.revision === revision, '別の画面で週報が更新されました。再読み込みしてください。', 409);
    requireValue(action === 'comment' || report.status === 'submitted', 'この提出は処理済みです。', 409);
    const newState = action === 'comment' ? report.status : action;
    await tx.query(`UPDATE weekly_reports SET status=$2,updated_at=now(),revision=revision+1,
      returned_at=CASE WHEN $3='returned' THEN now() ELSE returned_at END WHERE id=$1`, [key, newState, action]);
    await recordApproval(tx, actor.userId, 'weekly', key, action, comment);
    await audit(tx, actor.userId, 'weekly.' + action, 'weekly', key, { status: report.status }, { status: newState, comment });
  });
}
