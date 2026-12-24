// Loaded into the server under test (node --import). It keeps the server on this computer:
// - The server listens on 127.0.0.1 only.
// - Requests to outside services never leave. The file answers.json in the folder FAKE_SERVICES says what a
//   service answers, by host name. A service without an answer fails like a broken network connection.
//   Each request is written to requests.jsonl in the same folder.
import { appendFileSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, host, ...rest) {
  return listen.call(this, port, host === '0.0.0.0' ? '127.0.0.1' : host, ...rest);
};

const folder = process.env.FAKE_SERVICES;
globalThis.fetch = async (input, init) => {
  const url = new URL(input?.url ?? input);
  let answer;
  if (folder) {
    appendFileSync(path.join(folder, 'requests.jsonl'), JSON.stringify({ url: url.href, body: init?.body ?? null }) + '\n');
    answer = JSON.parse(readFileSync(path.join(folder, 'answers.json'), 'utf8'))[url.hostname];
  }
  if (!answer) throw new TypeError(`fetch failed: the test has no answer for ${url.hostname}`);
  return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
};
