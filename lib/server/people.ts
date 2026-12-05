import type { Department, Person, Role } from '../model';
import type { Database, Queryable } from './db';
import { audit, id, one } from './db';
import { date, choice, email, optionalId, password, requireValue, string } from './input';
import { passwordHash } from './credentials';

export interface Actor extends Person { userId: string }

const peopleSelect = `SELECT e.id,e.employee_no AS "employeeNo",e.name,e.email,e.department_id AS "departmentId",
  d.name AS department,e.employment,e.hire_date::text AS "hireDate",e.retirement_date::text AS "retirementDate",
  e.is_active AS active,u.id AS "userId",
  CASE WHEN EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='admin') THEN 'admin' ELSE 'employee' END AS role
  FROM employees e JOIN departments d ON d.id=e.department_id JOIN users u ON e.id=u.employee_id`;

export function people(db: Queryable, ids: string[] | null = null) {
  return db.query<Actor>(peopleSelect + ' WHERE ($1::text[] IS NULL OR e.id=ANY($1)) ORDER BY e.employee_no', [ids]);
}

export async function employee(db: Queryable, employeeId: string) {
  const person = await one<Actor>(db, peopleSelect + ' WHERE e.id=$1', [employeeId]);
  requireValue(person, '社員が見つかりません。', 404);
  return person;
}

export function eligible(person: Person, from: string, to = from) {
  return person.hireDate <= to && (!person.retirementDate || person.retirementDate >= from);
}

export function authorizedTarget(actor: Actor, value: unknown) {
  const target = optionalId(value) || actor.id;
  requireValue(actor.role === 'admin' || target === actor.id, 'この社員の情報を操作する権限がありません。', 403);
  return target;
}

export function adminOnly(actor: Actor) {
  requireValue(actor.role === 'admin', '管理者の権限が必要です。', 403);
}

export function departments(db: Queryable) {
  return db.query<Department>('SELECT id,code,name,is_active AS active FROM departments ORDER BY is_active DESC,code');
}

export async function saveDepartment(db: Database, actor: Actor, body: Record<string, unknown>) {
  const target = optionalId(body.id) || id();
  const code = string(body.code, '部署コード', 24, true);
  const name = string(body.name, '部署名', 100, true);
  const active = body.active !== false;
  await db.transaction(async tx => {
    await tx.query("SELECT key FROM settings WHERE key='organization' FOR UPDATE");
    const before = await one<Department>(tx, 'SELECT id,code,name,is_active AS active FROM departments WHERE id=$1', [target]);
    requireValue(!body.id || before, '部署が見つかりません。', 404);
    const duplicate = await one(tx, 'SELECT id FROM departments WHERE code=$1 AND id<>$2', [code, target]);
    requireValue(!duplicate, '同じ部署コードが登録されています。', 409);
    await tx.query(`INSERT INTO departments (id,code,name,is_active) VALUES ($1,$2,$3,$4)
      ON CONFLICT (id) DO UPDATE SET code=EXCLUDED.code,name=EXCLUDED.name,is_active=EXCLUDED.is_active,updated_at=now()`,
    [target, code, name, active]);
    await audit(tx, actor.userId, before ? 'department.update' : 'department.create', 'department', target, before, { code, name, active });
  });
}

export async function saveEmployee(db: Database, actor: Actor, body: Record<string, unknown>) {
  const target = optionalId(body.id) || id();
  const employeeNo = string(body.employeeNo, '社員番号', 30, true);
  const name = string(body.name, '氏名', 100, true);
  const address = email(body.email);
  const departmentId = optionalId(body.departmentId);
  const hireDate = date(body.hireDate, '入社日');
  const retirementDate = body.retirementDate ? date(body.retirementDate, '退職日') : null;
  requireValue(!retirementDate || retirementDate >= hireDate, '退職日は入社日以降にしてください。');
  const active = body.active !== false;
  const employment = choice(body.employment, ['regular', 'contract', 'part_time'] as const, '雇用区分');
  const role = choice(body.role, ['admin','employee'] as const, 'ロール');
  const hash = !body.id ? await passwordHash(password(body.password)) : null;
  await db.transaction(async tx => {
    await tx.query("SELECT key FROM settings WHERE key='organization' FOR UPDATE");
    const before = body.id ? await employee(tx, target) : null;
    const department = await one<{ active: boolean }>(tx, 'SELECT is_active AS active FROM departments WHERE id=$1', [departmentId]);
    requireValue(department && (department.active || before?.departmentId === departmentId), '利用できる部署を選択してください。');
    if (before?.role === 'admin' && before.active && (!active || role !== 'admin' || retirementDate)) {
      const other = await one(tx, `SELECT u.id FROM users u JOIN user_roles r ON r.user_id=u.id
        JOIN employees e ON e.id=u.employee_id
        WHERE r.role_code='admin' AND u.is_active AND e.is_active AND e.retirement_date IS NULL AND e.id<>$1`, [target]);
      requireValue(other, '利用可能な管理者を1人以上残してください。', 409);
    }
    const duplicate = await one(tx, 'SELECT id FROM employees WHERE (employee_no=$1 OR email=$2) AND id<>$3', [employeeNo,address,target]);
    requireValue(!duplicate, '社員番号またはメールアドレスが登録済みです。', 409);
    await tx.query(`INSERT INTO employees (id,employee_no,department_id,name,email,hire_date,retirement_date,employment,is_active)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO UPDATE SET
      employee_no=EXCLUDED.employee_no,department_id=EXCLUDED.department_id,name=EXCLUDED.name,email=EXCLUDED.email,
      hire_date=EXCLUDED.hire_date,retirement_date=EXCLUDED.retirement_date,employment=EXCLUDED.employment,is_active=EXCLUDED.is_active`,
    [target, employeeNo, departmentId, name, address, hireDate, retirementDate, employment, active]);
    const userId = before?.userId || id();
    if (before) {
      await tx.query('UPDATE users SET email=$2,is_active=$3 WHERE id=$1', [userId,address,active]);
      if (!active || role !== before.role || address !== before.email) {
        await tx.query('DELETE FROM sessions WHERE user_id=$1', [userId]);
        await tx.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [userId]);
      }
    } else {
      await tx.query('INSERT INTO users (id,employee_id,email,password_hash,is_active) VALUES ($1,$2,$3,$4,$5)', [userId,target,address,hash,active]);
    }
    await setRole(tx, userId, role);
    const after = { employeeNo, name, address, departmentId, hireDate, retirementDate, active, employment, role };
    await audit(tx, actor.userId, before ? 'employee.update' : 'employee.create', 'employee', target, before, after);
    if (before && before.role !== role) await audit(tx, actor.userId, 'role.change', 'employee', target, { role: before.role }, { role });
  });
}

async function setRole(db: Queryable, userId: string, role: Role) {
  await db.query('DELETE FROM user_roles WHERE user_id=$1 AND role_code<>$2', [userId, role]);
  await db.query('INSERT INTO user_roles VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, role]);
}
