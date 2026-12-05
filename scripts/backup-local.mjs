import { cp, mkdir, open, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const [action = 'backup', snapshot] = process.argv.slice(2);
const label = new Date().toISOString().replaceAll(':','-');

async function copyDatabase(from, to) {
  if (!await stat(resolve(from,'PG_VERSION')).catch(() => null)) throw new Error('PostgreSQL data directory was not found.');
  const lockPath = from + '.attendance.lock';
  const lock = await open(lockPath, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error('Stop the app before backing up. If the previous window closed unexpectedly, start and stop the app once.');
    throw error;
  });
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid }));
    await mkdir(to, { recursive: false });
    for (const item of await readdir(from)) {
      if (item === '.attendance-snapshot') continue;
      await cp(resolve(from, item), resolve(to, item), { recursive: true, errorOnExist: true, force: false });
    }
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

try {
  if (action === 'backup') {
    const destination = resolve(root, 'backups', label);
    await mkdir(resolve(root, 'backups'), { recursive: true });
    await copyDatabase(resolve(root, 'data'), destination);
    await writeFile(resolve(destination, '.attendance-snapshot'), label, { flag: 'wx' });
    console.log(destination);
  } else if (action === 'restore' && typeof snapshot === 'string' && /^\d{4}-\d{2}-\d{2}T[\d.-]+Z$/.test(snapshot)) {
    const destination = resolve(root, 'recoveries', label);
    const source = resolve(root, 'backups', snapshot);
    if (!await stat(resolve(source, '.attendance-snapshot')).catch(() => null)) throw new Error('The selected backup is incomplete or missing.');
    await mkdir(resolve(root, 'recoveries'), { recursive: true });
    await copyDatabase(source, destination);
    console.log('Start.cmd --data-dir "' + destination + '"');
  } else {
    throw new Error('Usage: node scripts/backup-local.mjs [backup|restore SNAPSHOT_NAME]');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
