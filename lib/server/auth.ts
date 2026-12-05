import type { Database, Queryable } from './db';
import { audit, demoEnabled, one } from './db';
import { choice, email, password, requireValue, string } from './input';
import { newToken, passwordHash, tokenHash, verifyPassword } from './credentials';
import { demoEmails, demoPassword } from './seed';
import { employee, type Actor } from './people';
import { localDate } from '../time';

export const cookieName = 'attendance_session';
export const sessionSeconds = 12 * 60 * 60;
type Account = { id: string; employeeId: string; hash: string; active: boolean };

export async function session(db: Queryable, token: string | undefined) {
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const active = await one<{ employeeId: string }>(db, `SELECT u.employee_id AS "employeeId" FROM sessions s
    JOIN users u ON u.id=s.user_id JOIN employees e ON e.id=u.employee_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND u.is_active AND e.is_active
      AND (e.retirement_date IS NULL OR e.retirement_date >= $2)`, [tokenHash(token), localDate()]);
  return active ? employee(db, active.employeeId) : null;
}

export async function login(db: Database, body: Record<string, unknown>, demo = false) {
  let address: string;
  let secret: string;
  if (demo) {
    requireValue(demoEnabled(), 'デモログインは利用できません。', 404);
    address = demoEmails[choice(body.role, ['admin','employee'] as const, 'ロール')];
    secret = demoPassword;
  } else {
    address = email(body.email);
    requireValue(typeof body.password === 'string' && body.password.length > 0 && body.password.length <= 128,
      'メールアドレスまたはパスワードが違います。', 401);
    secret = body.password;
  }
  const identity = tokenHash(address);
  const attempt = await one<{ failures: number }>(db, `INSERT INTO login_attempts VALUES ($1,now(),1)
    ON CONFLICT (identity) DO UPDATE SET
      failures=CASE WHEN login_attempts.first_at<now()-interval '15 minutes' THEN 1 ELSE login_attempts.failures+1 END,
      first_at=CASE WHEN login_attempts.first_at<now()-interval '15 minutes' THEN now() ELSE login_attempts.first_at END
    RETURNING failures`, [identity]);
  requireValue(attempt && attempt.failures <= 10, 'ログインの試行回数が上限に達しました。15分後にお試しください。', 429);
  const account = await one<Account>(db, `SELECT u.id,u.employee_id AS "employeeId",u.password_hash AS hash,
    u.is_active AND e.is_active AND (e.retirement_date IS NULL OR e.retirement_date >= $2) AS active
    FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.email=$1`, [address, localDate()]);
  const verified = await verifyPassword(secret, account?.hash);
  if (!verified || !account?.active) {
    await audit(db, account?.id || null, 'login.failed', 'user', account?.id || 'unknown');
    requireValue(false, 'メールアドレスまたはパスワードが違います。', 401);
  }
  const token = newToken();
  const actor = await db.transaction(async tx => {
    const current = await one<{ active: boolean; hash: string }>(tx, `SELECT u.is_active AND e.is_active AS active,
      u.password_hash AS hash FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.id=$1 FOR UPDATE OF u`, [account.id]);
    requireValue(current?.active && current.hash === account.hash, 'メールアドレスまたはパスワードが違います。', 401);
    await tx.query('DELETE FROM login_attempts WHERE identity=$1 OR first_at<now()-interval \'1 day\'', [identity]);
    await tx.query('DELETE FROM sessions WHERE expires_at<=now()');
    await tx.query('INSERT INTO sessions VALUES ($1,$2,$3)', [tokenHash(token), account.id, new Date(Date.now() + sessionSeconds * 1000)]);
    await tx.query('UPDATE users SET last_login_at=now() WHERE id=$1', [account.id]);
    await audit(tx, account.id, 'login.success', 'user', account.id);
    return employee(tx, account.employeeId);
  });
  return { actor, token };
}

export async function logout(db: Database, actor: Actor, token: string) {
  await db.transaction(async tx => {
    await tx.query('DELETE FROM sessions WHERE token_hash=$1', [tokenHash(token)]);
    await audit(tx, actor.userId, 'logout', 'user', actor.userId);
  });
}

export async function issueReset(db: Database, actor: Actor, targetId: string) {
  const token = newToken();
  await db.transaction(async tx => {
    const target = await employee(tx, targetId);
    requireValue(target.active, '利用停止中のアカウントです。', 409);
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [target.userId]);
    await tx.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [target.userId]);
    await tx.query("INSERT INTO password_resets (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '30 minutes')",
      [tokenHash(token), target.userId]);
    await audit(tx, actor.userId, 'password.issue', 'user', target.userId);
  });
  return token;
}

export async function reset(db: Database, body: Record<string, unknown>) {
  const token = string(body.token, '再設定コード', 80, true);
  requireValue(/^[\w-]{43}$/.test(token), '再設定コードが無効です。', 400);
  const key = tokenHash(token);
  const candidate = await one<{ user: string }>(db, `SELECT user_id AS "user" FROM password_resets
    WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()`, [key]);
  requireValue(candidate, '再設定コードが無効か、期限が切れています。');
  const hash = await passwordHash(password(body.password));
  await db.transaction(async tx => {
    const user = await one<{ active: boolean }>(tx, 'SELECT is_active AS active FROM users WHERE id=$1 FOR UPDATE', [candidate.user]);
    requireValue(user?.active, '再設定コードが無効か、期限が切れています。');
    const consumed = await one(tx, `UPDATE password_resets SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL
      AND expires_at>now() RETURNING token_hash`, [key]);
    requireValue(consumed, '再設定コードが無効か、期限が切れています。');
    await tx.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hash, candidate.user]);
    await tx.query('DELETE FROM sessions WHERE user_id=$1', [candidate.user]);
    await audit(tx, candidate.user, 'password.reset', 'user', candidate.user);
  });
}

export async function changePassword(db: Database, actor: Actor, body: Record<string, unknown>, token: string) {
  const oldPassword = body.current;
  requireValue(typeof oldPassword === 'string' && oldPassword.length <= 128, '現在のパスワードを入力してください。');
  const current = await one<{ hash: string }>(db, 'SELECT password_hash AS hash FROM users WHERE id=$1', [actor.userId]);
  requireValue(current && await verifyPassword(oldPassword, current.hash), '現在のパスワードが違います。', 401);
  const hash = await passwordHash(password(body.password));
  await db.transaction(async tx => {
    const updated = await one(tx, 'UPDATE users SET password_hash=$1 WHERE id=$2 AND password_hash=$3 RETURNING id',
      [hash, actor.userId, current.hash]);
    requireValue(updated, '変更が競合しました。ログインし直してください。', 409);
    await tx.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [actor.userId,tokenHash(token)]);
    await tx.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [actor.userId]);
    await audit(tx, actor.userId, 'password.change', 'user', actor.userId);
  });
}
