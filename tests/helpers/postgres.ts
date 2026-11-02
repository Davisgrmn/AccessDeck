import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, unlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { postgresTools } from '../../scripts/runtime.mjs';

// Never reads .env or connects to the developer's application database.
export async function temporaryDatabase() {
  const directory = await mkdtemp(join(tmpdir(), 'accessdeck-management-test-'));
  const tools = postgresTools();
  const password = randomBytes(24).toString('hex');
  const passwordFile = join(directory, 'password');
  let started = false;
  let pool: pg.Pool | undefined;
  function run(command: string, args: string[]) {
    const result = spawnSync(command, args, { encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(`Temporary PostgreSQL failed: ${result.stderr || result.error?.message}`);
  }
  async function cleanup() {
    await pool?.end();
    if (started) run(tools.pgCtl, ['-D', join(directory, 'data'), '-m', 'fast', '-w', '-t', '20', 'stop']);
    await rm(directory, { recursive: true, force: true });
  }
  try {
    await writeFile(passwordFile, password, { mode: 0o600 });
    run(tools.initdb, ['-D', join(directory, 'data'), '--username=accessdeck_test', '--encoding=UTF8', '--no-locale', '--auth-local=scram-sha-256', '--auth-host=scram-sha-256', `--pwfile=${passwordFile}`]);
    await unlink(passwordFile);
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
    const address = probe.address();
    if (!address || typeof address === 'string') throw new Error('No test port available.');
    const port = address.port;
    await new Promise<void>((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
    run(tools.pgCtl, ['-D', join(directory, 'data'), '-l', join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port} -k ''`, '-w', '-t', '20', 'start']);
    started = true;
    const url = `postgresql://accessdeck_test:${password}@127.0.0.1:${port}/postgres`;
    pool = new pg.Pool({ connectionString: url, max: 10 });
    return { pool, url, cleanup };
  } catch (error) { await cleanup(); throw error; }
}
