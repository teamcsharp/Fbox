import { PassThrough, Writable } from 'node:stream';
import { expect, it } from 'vitest';
import { serveMcpStream } from '../apps/desktop/src/main/mcp-stream';

it('drains asynchronous responses and the final unterminated line before shutdown', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on('data', (chunk) => chunks.push(String(chunk)));
  let release!: (value: unknown) => void;
  let finished = false;
  const done = serveMcpStream(() => new Promise((resolve) => { release = resolve; }), input, output)
    .then(() => { finished = true; });
  input.end('{"id":1}');
  await new Promise((resolve) => setImmediate(resolve));
  expect(finished).toBe(false);
  release({ jsonrpc: '2.0', id: 1, result: {} });
  await done;
  expect(JSON.parse(chunks.join('')).id).toBe(1);
});

it('waits for the stdout write callback', async () => {
  const input = new PassThrough();
  let flush!: () => void;
  const output = new Writable({ write(_chunk, _encoding, callback) { flush = callback; } });
  let finished = false;
  const done = serveMcpStream(async () => ({ id: 2 }), input, output).then(() => { finished = true; });
  input.end('{}\n');
  await new Promise((resolve) => setImmediate(resolve));
  expect(finished).toBe(false);
  flush();
  await done;
});

it('handles split UTF-8, CRLF, malformed lines and notifications', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on('data', (chunk) => chunks.push(String(chunk)));
  const done = serveMcpStream(async (message) => (message as { notification?: boolean }).notification ? null : message, input, output);
  const bytes = Buffer.from('\n{bad}\r\n{"text":"é"}\r\n{"notification":true}\n');
  for (const byte of bytes) input.write(Buffer.from([byte]));
  input.end();
  await done;
  const responses = chunks.join('').trim().split('\n').map((line) => JSON.parse(line));
  expect(responses).toEqual([{ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { text: 'é' }]);
});

it('rejects handler and stream failures without unhandled rejections', async () => {
  for (const kind of ['handler', 'input', 'output']) {
    const input = new PassThrough();
    const output = new PassThrough();
    const done = serveMcpStream(async () => { throw new Error('handler failed'); }, input, output);
    const rejected = expect(done).rejects.toThrow('failed');
    if (kind === 'handler') input.end('{}\n');
    else (kind === 'input' ? input : output).destroy(new Error(`${kind} failed`));
    await rejected;
  }
});

it('drains a private-pipe EOF marker without requiring a half-close', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on('data', (chunk) => chunks.push(String(chunk)));
  const done = serveMcpStream(async (message) => message, input, output, 'private-eof');
  input.write('{"id":9}\nprivate-eof\n');
  await done;
  expect(input.readableEnded).toBe(false);
  expect(chunks.join('')).toBe('{"id":9}\n');
  input.destroy();
});
