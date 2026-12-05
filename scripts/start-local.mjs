import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
const flags = process.argv.slice(2);
const flag = name => flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
const data = resolve(root, flag('--data-dir') || 'data');
const port = Number(flag('--port') || 4310);
const address = 'http://127.0.0.1:' + port;
const lockPath = data + '.attendance.lock';
const instance = randomUUID();

function launchBrowser(url) {
  if (flags.includes('--no-browser')) return;
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const browser = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  browser.on('error', () => console.log('Open this URL in your browser: ' + url));
  browser.unref();
}

async function ready(url, key) {
  if (!key) return false;
  try {
    const response = await fetch(url + '/api/health', { signal: AbortSignal.timeout(2500) });
    return response.ok && (await response.json()).instance === key;
  } catch { return false; }
}

function running(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

async function claim() {
  try { return await open(lockPath, 'wx'); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let lock;
    try { lock = JSON.parse(await readFile(lockPath, 'utf8')); }
    catch { throw new Error('Another launch is in progress. Try again in a moment.'); }
    if (running(lock.pid) || running(lock.server)) {
      const endpoint = 'http://127.0.0.1:' + Number(lock.port);
      if (await ready(endpoint, lock.instance)) { launchBrowser(endpoint); return null; }
      throw new Error('Attendance is already starting or running. Check the other window.');
    }
    await unlink(lockPath);
    return open(lockPath, 'wx');
  }
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or newer is required.');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a port between 1024 and 65535.');
  const serverDir = resolve(root, 'runtime');
  const serverFile = resolve(serverDir, 'server.js');
  await access(serverFile);
  await mkdir(data, { recursive: true });
  const lock = await claim();
  if (!lock) return;
  let server;
  let ended;
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, port, instance }));
    server = spawn(process.execPath, [serverFile], { cwd: serverDir, stdio: 'inherit', env: {
      ...process.env, APP_DEMO: '1', APP_DATA_DIR: data, APP_ORIGIN: address, APP_INSTANCE_ID: instance,
      COOKIE_SECURE: '0', DATABASE_URL: '', NEXT_TELEMETRY_DISABLED: '1',
      NODE_ENV: 'production', PORT: String(port), HOSTNAME: '127.0.0.1',
    } });
    ended = once(server, 'exit');
    void ended.catch(() => {});
    await lock.truncate(0);
    await lock.write(JSON.stringify({ pid: process.pid, server: server.pid, port, instance }), 0, 'utf8');
    const stop = () => server.kill();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    try {
      const until = Date.now() + 55_000;
      let alive = false;
      while (Date.now() < until && server.exitCode === null && server.signalCode === null) {
        if (await ready(address, instance) && server.exitCode === null) { alive = true; break; }
        await delay(300);
      }
      if (!alive) {
        server.kill();
        throw new Error('Could not start Attendance. Check the message above, or run Start.cmd --port 4311.');
      }
      console.log('Attendance is ready at ' + address + ' (Ctrl+C to stop).');
      launchBrowser(address);
      const [code] = await ended;
      if (code && code !== 130) process.exitCode = code;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill();
      await ended?.catch(() => {});
    }
    await lock.close();
    await unlink(lockPath);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
