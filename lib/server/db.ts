import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Pool, types } from 'pg';
import { organizationDefaults } from '../model';
import { publicHolidays } from './holidays';
import { schema } from './schema';
import { bootstrap } from './seed';

type Parameters = unknown[];
export interface Queryable {
  query<T>(sql: string, params?: Parameters): Promise<T[]>;
}
export interface Database extends Queryable {
  transaction<T>(run: (tx: Queryable) => Promise<T>): Promise<T>;
}

export const id = () => randomUUID();
export const iso = (date: Date | string) => new Date(date).toISOString();
export const isoOrNull = (date: Date | string | null) => date == null ? null : iso(date);
export const json = (value: unknown) => value == null ? null : JSON.stringify(value);
export const demoEnabled = () => process.env.APP_DEMO === '1' && !process.env.DATABASE_URL;

export async function one<T>(db: Queryable, sql: string, params?: Parameters) {
  return (await db.query<T>(sql, params))[0];
}

type DbState = { database?: Promise<Database> };
const state = globalThis as typeof globalThis & { attendanceDb?: DbState };
const manager = state.attendanceDb ??= {};

export function database() {
  manager.database ??= open().catch(error => {
    manager.database = undefined;
    throw error;
  });
  return manager.database;
}

async function open(): Promise<Database> {
  const connectionString = process.env.DATABASE_URL;
  if (connectionString && process.env.APP_DEMO === '1') throw new Error('Disable APP_DEMO when using DATABASE_URL.');
  const directory = resolve(process.env.APP_DATA_DIR || './data');
  let db: Database;
  let close: () => Promise<void>;
  let initialize: (db: Queryable) => Promise<void>;

  if (connectionString) {
    types.setTypeParser(1082, text => text);
    const pool = new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5_000 });
    pool.on('error', error => console.error('PostgreSQL idle connection error:', error.message));
    close = () => pool.end();
    db = {
      query: async <T>(sql: string, params?: Parameters) => (await pool.query(sql, params)).rows as T[],
      transaction: async <T>(run: (tx: Queryable) => Promise<T>) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await run({ query: async <R>(sql: string, params?: Parameters) => (await client.query(sql, params)).rows as R[] });
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
    };
    initialize = async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(193873034)');
      await tx.query(schema);
    };
  } else {
    await mkdir(directory, { recursive: true });
    const embedded = new PGlite(directory);
    close = () => embedded.close();
    const sql = (client: Pick<PGlite, 'query'>): Queryable => ({
      query: async <T>(statement: string, params?: Parameters) => (await client.query<T>(statement, params)).rows,
    });
    db = {
      ...sql(embedded),
      transaction: run => embedded.transaction(tx => run(sql(tx))),
    };
    initialize = async () => {};
    try {
      await embedded.waitReady;
      await embedded.exec(schema);
    } catch (error) {
      await close().catch(() => {});
      throw error;
    }
  }

  try {
    await db.transaction(async tx => {
      await initialize(tx);
      const initialized = await one(tx, "SELECT key FROM settings WHERE key = 'organization'");
      if (!initialized) {
        await tx.query('INSERT INTO settings VALUES ($1,$2)', ['organization', json(organizationDefaults)]);
        await tx.query(`INSERT INTO holiday_calendar (holiday_date,name,holiday_type,source)
          SELECT entry.date::date, entry.name, 'scheduled', 'cabinet'
          FROM jsonb_to_recordset($1::jsonb) AS entry(date text,name text) ON CONFLICT DO NOTHING`, [json(publicHolidays)]);
      }
      await bootstrap(tx);
    });
    return db;
  } catch (error) {
    await close();
    throw error;
  }
}

export function audit(db: Queryable, actor: string | null, action: string, type: string, target: string, before?: unknown, after?: unknown) {
  return db.query(`INSERT INTO audit_logs (id,actor_user_id,action,target_type,target_id,before_json,after_json)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id(), actor, action, type, target, json(before), json(after)]);
}

export function recordApproval(db: Queryable, actor: string, type: string, target: string, action: string, comment: string) {
  return db.query(`INSERT INTO approvals (id,target_type,target_id,approver_user_id,action,comment)
    VALUES ($1,$2,$3,$4,$5,$6)`, [id(), type, target, actor, action, comment]);
}
