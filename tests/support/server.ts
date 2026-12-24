import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The port for the server under test. The browser tests use the next one. */
export const PORT = Number(process.env.TEST_PORT || 3310);

/** Runs server.ts in an empty folder of its own, so a real .env in the project plays no part. */
export class TestServer {
  readonly folder = mkdtempSync(path.join(tmpdir(), 'easylog-test-'));
  readonly url = `http://127.0.0.1:${PORT}`;
  output = '';
  exitCode: number | null = null;
  private child?: ChildProcess;

  constructor(envFile?: string) {
    if (envFile !== undefined) writeFileSync(path.join(this.folder, '.env'), envFile);
    this.answers({});
    writeFileSync(path.join(this.folder, 'requests.jsonl'), '');
  }

  /** What the outside services answer from now on, by host name. The others cannot be reached. */
  answers(byHost: Record<string, unknown>) {
    writeFileSync(path.join(this.folder, 'answers.json'), JSON.stringify(byHost));
  }

  /** The requests to outside services so far. */
  requests(): { url: string; body: string | null }[] {
    const lines = readFileSync(path.join(this.folder, 'requests.jsonl'), 'utf8').split('\n');
    return lines.filter(Boolean).map((line) => JSON.parse(line));
  }

  /** Starts the server and waits until it answers or has quit. */
  async start() {
    const { GEMINI_API_KEY, K_SERVICE, ...env } = process.env;
    const child = spawn(
      'node',
      [
        '--import', pathToFileURL(path.join(ROOT, 'tests/support/local-only.mjs')).href,
        '--import', pathToFileURL(path.join(ROOT, 'node_modules/tsx/dist/loader.mjs')).href,
        path.join(ROOT, 'server.ts')
      ],
      { cwd: this.folder, env: { ...env, NODE_ENV: 'production', PORT: String(PORT), FAKE_SERVICES: this.folder } }
    );
    this.child = child;
    child.stdout.on('data', (text) => (this.output += text));
    child.stderr.on('data', (text) => (this.output += text));
    const ended = new Promise<void>((resolve) => child.on('close', (code) => { this.exitCode = code; resolve(); }));
    while (this.exitCode === null && !this.output.includes('listening')) {
      await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 50))]);
    }
  }

  async stop() {
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      const closed = new Promise((resolve) => child.on('close', resolve));
      child.kill();
      await closed;
    }
    rmSync(this.folder, { recursive: true, force: true });
  }

  async post(route: string, body?: unknown) {
    const response = await fetch(this.url + route, {
      method: 'POST',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    });
    return { status: response.status, type: response.headers.get('content-type') ?? '', body: await response.text() };
  }

  async get(route: string) {
    return (await fetch(this.url + route)).json() as Promise<any>;
  }
}
