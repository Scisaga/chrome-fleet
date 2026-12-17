import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { Writable } from 'node:stream';
import { AgentError } from './model.js';

export function timeout() {
  return Object.assign(new Error(), { name: 'TimeoutError' });
}
export type Event = { method: string; sessionId?: string; params: any };
// Chrome speaks NUL-separated JSON on inherited descriptors 3/4. No port,
// WebSocket, target IDs or general-purpose commands are exposed to REST.
export class CdpPipe extends EventEmitter {
  private child: ChildProcess;
  private pending = new Map<number, (error?: Error, result?: any) => void>();
  private serial = 0;
  private closed = false;
  readonly exited: Promise<number | null>;
  constructor(args: string[], timezone: string) {
    super();
    this.child = spawn(process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args, {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
      env: { ...process.env, TZ: timezone },
    });
    const input = this.child.stdio[3]!,
      output = this.child.stdio[4]!;
    const close = () => {
      if (this.closed) return;
      this.closed = true;
      for (const finish of this.pending.values())
        finish(new AgentError('AGENT_CONNECTION_LOST', 'Chrome 管道连接中断', 502));
      this.emit('close');
    };
    input.on('error', close);
    output.on('error', close);
    output.on('end', close);
    this.exited = new Promise((done) => {
      this.child.once('error', () => done(null));
      this.child.once('exit', (code) => done(code));
    });
    void this.exited.then(close);
    let size = 0,
      parts: Buffer[] = [];
    output.on('data', (data: Buffer) => {
      while (data.length) {
        const end = data.indexOf(0);
        const part = end < 0 ? data : data.subarray(0, end);
        size += part.length;
        if (size > 96 * 1024 * 1024) {
          output.destroy();
          close();
          return;
        }
        parts.push(part);
        if (end < 0) break;
        const json = Buffer.concat(parts).toString();
        parts = [];
        size = 0;
        data = data.subarray(end + 1);
        let message;
        try {
          message = JSON.parse(json);
        } catch {
          close();
          return;
        }
        if (message.id)
          this.pending.get(message.id)?.(
            message.error ? new Error('CDP command failed') : undefined,
            message.result,
          );
        else this.emit('event', message);
      }
    });
  }
  send(method: string, params: object = {}, sessionId?: string, ms = 30000): Promise<any> {
    if (this.closed)
      return Promise.reject(new AgentError('AGENT_CONNECTION_LOST', 'Chrome 管道连接已关闭', 502));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, result?: any) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error) reject(error);
        else resolve(result);
      };
      const timer = setTimeout(() => finish(timeout()), ms);
      this.pending.set(id, finish);
      (this.child.stdio[3] as Writable).write(
        JSON.stringify({ id, method, params, sessionId }) + '\0',
        (error) => {
          if (error) finish(error);
        },
      );
    });
  }
}
