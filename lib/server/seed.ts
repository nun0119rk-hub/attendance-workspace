import { addDays, dateTime, dayOfWeek, eachDate, localDate, localClock, weekStart } from '../time';
import { ruleDefaults, type Role, type RuleType } from '../model';
import type { Queryable } from './db';
import { passwordHash } from './credentials';

export const demoPassword = 'DemoWork-2026';
export const demoEmails: Record<Role, string> = { admin: 'admin@demo.example', employee: 'employee@demo.example' };

async function insertUser(db: Queryable, employeeId: string, userId: string, email: string, password: string, role: Role) {
  await db.query('INSERT INTO users (id,employee_id,email,password_hash) VALUES ($1,$2,$3,$4)', [userId, employeeId, email, password]);
  await db.query('INSERT INTO user_roles VALUES ($1,$2)', [userId, role]);
}

export async function bootstrap(db: Queryable) {
  const demo = process.env.APP_DEMO === '1';
  const demoData = (await db.query("SELECT key FROM settings WHERE key = 'demo_data'")).length > 0;
  if (demoData && !demo) throw new Error('The selected database contains demo accounts. Choose a separate APP_DATA_DIR.');
  if ((await db.query('SELECT id FROM users LIMIT 1')).length) return;

  if (demo) {
    await seedDemo(db);
    return;
  }
  const email = (process.env.BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const password = process.env.BOOTSTRAP_PASSWORD || '';
  if (!email || !password) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 12 || password.length > 128) {
    throw new Error('Invalid BOOTSTRAP_EMAIL or BOOTSTRAP_PASSWORD (12–128 characters).');
  }
  await db.query("INSERT INTO departments (id,code,name) VALUES ('general','GENERAL','管理部') ON CONFLICT DO NOTHING");
  await db.query(`INSERT INTO employees (id,employee_no,department_id,name,email,hire_date,employment)
    VALUES ('initial-admin','ADMIN','general',$1,$2,$3,'regular')`,
  [(process.env.BOOTSTRAP_NAME || 'システム管理者').slice(0, 100), email, localDate()]);
  await insertUser(db, 'initial-admin', 'initial-user', email, await passwordHash(password), 'admin');
}

async function seedDemo(db: Queryable) {
  const today = localDate();
  const start = addDays(today, -60);
  const currentWeek = weekStart(today);
  const password = await passwordHash(demoPassword);
  await db.query("INSERT INTO settings VALUES ('demo_data','true')");
  await db.query(`INSERT INTO departments (id,code,name) VALUES
    ('general','ADMIN','管理部'), ('engineering','ENG','開発部'), ('design','DES','デザイン部'),
    ('operations','OPS','運用部')`);
  const rules: [RuleType, string, object][] = [
    ['fixed', '標準勤務', {}],
    ['flex', '開発部フレックス', { coreStart: '11:00', coreEnd: '15:00', flexStart: '07:00', flexEnd: '22:00' }],
    ['shift', '運用シフト', {}],
  ];
  for (const [type, name, overrides] of rules) {
    await db.query('INSERT INTO work_rules (id,rule_code,rule_type,name,settings_json) VALUES ($1,$2,$3,$4,$5)',
      [type, type.toUpperCase(), type, name, JSON.stringify({ ...ruleDefaults, statutoryWeekday: 0, ...overrides })]);
  }

  const people: [string, string, RuleType][] = [
    ['高橋 美咲', 'general', 'fixed'], ['佐藤 直樹', 'engineering', 'flex'],
    ['田中 結衣', 'design', 'fixed'], ['鈴木 大輔', 'engineering', 'flex'],
    ['伊藤 彩乃', 'operations', 'shift'], ['渡辺 健太', 'engineering', 'fixed'],
    ['山本 莉子', 'design', 'fixed'], ['中村 翔太', 'operations', 'shift'],
    ['小林 遥', 'engineering', 'flex'], ['加藤 蓮', 'operations', 'shift'],
    ['吉田 七海', 'design', 'fixed'], ['山田 陽介', 'engineering', 'fixed'],
  ];
  for (let index = 0; index < people.length; index++) {
    const [name, department, type] = people[index];
    const employee = 'demo-' + index;
    const user = 'demo-user-' + index;
    const role = index === 0 ? 'admin' : 'employee';
    const email = index < 2 ? demoEmails[role] : `staff${index + 1}@demo.example`;
    await db.query(`INSERT INTO employees (id,employee_no,department_id,name,email,hire_date,employment)
      VALUES ($1,$2,$3,$4,$5,$6,'regular')`, [employee, `EMP-${String(index + 1).padStart(3, '0')}`, department, name, email, start]);
    await insertUser(db, employee, user, email, password, role);
    await db.query('INSERT INTO employee_work_rules (id,employee_id,work_rule_id,valid_from) VALUES ($1,$2,$3,$4)',
      ['assignment-' + index, employee, type, start]);
  }

  const holidays = new Set((await db.query<{ date: string }>(`SELECT holiday_date::text AS date FROM holiday_calendar
    WHERE holiday_date BETWEEN $1 AND $2`, [start, today])).map(row => row.date));
  if (holidays.has(today) || [0, 6].includes(dayOfWeek(today))) {
    await db.query(`INSERT INTO holiday_calendar VALUES ($1,'デモ出勤日','working','demo')
      ON CONFLICT (holiday_date) DO UPDATE SET name=EXCLUDED.name, holiday_type='working', source='demo'`, [today]);
  }

  const records: unknown[] = [];
  const breaks: unknown[] = [];
  const shifts: unknown[] = [];
  const reports: unknown[] = [];
  const tasks: unknown[] = [];
  const times = (date: string, time: string) => new Date(dateTime(date, time)).toISOString();
  for (let index = 0; index < people.length; index++) {
    const employee = 'demo-' + index;
    const [, , type] = people[index];
    for (const date of eachDate(addDays(today, -32), addDays(today, 8))) {
      if (date !== today && ([0, 6].includes(dayOfWeek(date)) || holidays.has(date))) continue;
      if (type === 'shift') shifts.push({ employee, date, start: '10:00', end: '19:00' });
      if (date > today || (date === today && ([0, 5, 7, 10, 11].includes(index) || localClock() < '10:30'))) continue;
      if (date < today && (Number(date.slice(-2)) + index * 5) % 23 === 0) continue;
      const attendance = `seed-${index}-${date}`;
      const clockIn = times(date, type === 'shift' ? '10:00' : type === 'flex' ? `09:${14 + index * 2}` : index % 3 === 0 ? '09:06' : '08:58');
      const endTime = (type === 'shift' ? '19' : '18') + ':' + String((index * 13 + Number(date.slice(-2))) % 45).padStart(2, '0');
      const clockOut = date === today && (index < 5 || localClock() <= endTime) ? null : times(date, endTime);
      records.push({ attendance, employee, date, clockIn, clockOut });
      if (date < today || localClock() >= '12:30') {
        const parked = date === today && (index === 4 || localClock() < '13:30');
        breaks.push({ attendance, start: times(date, parked ? (localClock() < '13:30' ? '12:30' : '13:30') : '12:30'), end: parked ? null : times(date, '13:30') });
      }
    }
    for (const week of [addDays(currentWeek, -7), currentWeek]) {
      const statuses = ['draft','submitted','confirmed','submitted','returned','submitted','confirmed','draft','submitted','confirmed'];
      const status = week < currentWeek ? 'confirmed' : statuses[index];
      if (!status) continue;
      const report = `report-${index}-${week}`;
      const stamp = times(week, '17:30');
      reports.push({ report, employee, week, status, stamp,
        submitted: status === 'draft' ? null : stamp, returned: status === 'returned' ? stamp : null });
      tasks.push({ report, project: type === 'shift' ? 'サービス運用' : '社内ポータル' });
    }
  }
  await db.query(`INSERT INTO shifts SELECT employee,date::date,start,"end",60,false
    FROM jsonb_to_recordset($1::jsonb) AS x(employee text,date text,start text,"end" text)`, [JSON.stringify(shifts)]);
  await db.query(`INSERT INTO attendance_records (id,employee_id,work_date,clock_in_at,clock_out_at,source)
    SELECT attendance,employee,date::date,"clockIn"::timestamptz,"clockOut"::timestamptz,'demo'
    FROM jsonb_to_recordset($1::jsonb) AS x(attendance text,employee text,date text,"clockIn" text,"clockOut" text)`, [JSON.stringify(records)]);
  await db.query(`INSERT INTO break_records SELECT 'break-'||attendance,attendance,start::timestamptz,"end"::timestamptz
    FROM jsonb_to_recordset($1::jsonb) AS x(attendance text,start text,"end" text)`, [JSON.stringify(breaks)]);
  await db.query(`INSERT INTO weekly_reports (id,employee_id,period_start,period_end,status,activities,results,issues,next_week,updated_at,submitted_at,returned_at)
    SELECT report,employee,week::date,week::date+6,status,'担当タスクの進捗確認と改善作業を行いました。',
    'チームレビューを実施し、対応項目を更新しました。','関係部署との調整を継続します。','次回リリースに向けて検証を進めます。',
    stamp::timestamptz, submitted::timestamptz, returned::timestamptz
    FROM jsonb_to_recordset($1::jsonb) AS x(report text,employee text,week text,status text,stamp text,submitted text,returned text)`,
  [JSON.stringify(reports)]);
  await db.query(`INSERT INTO weekly_report_tasks SELECT report,0,project,'定例タスクと改善作業','レビュー完了',24
    FROM jsonb_to_recordset($1::jsonb) AS x(report text,project text)`, [JSON.stringify(tasks)]);
}
