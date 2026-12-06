/** Newline-delimited MCP transport. Shutdown waits for handlers and stdout write callbacks. */
import type { Readable, Writable } from 'node:stream';

/** Serve messages until EOF, including a final line without a newline; transport failures reject. */
export function serveMcpStream(
  handle: (message: unknown) => Promise<unknown>,
  input: Readable,
  output: Writable,
  eofLine?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let ended = false;
    let settled = false;
    const pending = new Set<Promise<void>>();
    const cleanup = () => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', fail);
      output.off('error', fail);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      input.pause();
      cleanup();
      reject(error);
    };
    const finish = () => {
      if (!settled && ended && pending.size === 0) {
        settled = true;
        cleanup();
        resolve();
      }
    };
    const dispatch = (line: string) => {
      if (!line.trim() || settled) return;
      const task = Promise.resolve().then(async () => {
        let message: unknown;
        let response: unknown;
        try { message = JSON.parse(line); }
        catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }; }
        if (!response) response = await handle(message);
        if (response != null && !settled) {
          await new Promise<void>((written, failed) => {
            output.write(JSON.stringify(response) + '\n', (error) => error ? failed(error) : written());
          });
        }
      });
      pending.add(task);
      void task.then(() => { pending.delete(task); finish(); }, fail);
    };
    const onData = (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        // Windows named pipes cannot half-close; the authenticated launcher sends an explicit EOF.
        if (eofLine && line === eofLine) { onEnd(); return; }
        dispatch(line);
      }
    };
    const onEnd = () => {
      dispatch(buffer);
      buffer = '';
      ended = true;
      finish();
    };
    input.setEncoding('utf8');
    input.on('error', fail);
    output.on('error', fail);
    input.on('end', onEnd);
    input.on('data', onData);
  });
}
