import { randomUUID } from 'node:crypto';
import { readFile, rm, chmod } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { hostname } from 'node:os';
import { z } from 'zod';
import { AgentError, type FenceGate } from './model.js';

const socketPath = '/tmp/fleet-runtime/extension.sock';
const maxChunk = 1024 * 1024;
const maxResult = 32 * maxChunk;
const errors: Record<string, string> = {
  COOKIE_PERMISSION_DENIED: '扩展未获得覆盖本次范围的 Cookie 和站点权限',
  COOKIE_STORE_UNAVAILABLE: '无法确认普通配置的 Cookie 存储',
  COOKIE_WRITE_FAILED: 'Chrome 未能保存 Cookie',
  PAGE_NOT_FOUND: '页面不存在或已关闭',
  WINDOW_AMBIGUOUS: '请明确选择当前窗口及标签页',
  NAVIGATION_FAILED: '网页导航失败',
  BROWSER_TIMEOUT: '等待浏览器完成操作超时',
  HUMAN_REQUIRED: '此页面或操作需要人工接管',
  ORIGIN_DENIED: '当前网站不在授权范围',
  FRAME_STALE: '窗口、画面或焦点已变化，请重新观察',
  EXTENSION_OPERATION_FAILED: '扩展操作失败',
};
type Operation = 'status' | 'cookies.read' | 'cookies.write' | 'tab' | 'view';
export interface Binding {
  task: string;
  fence: number;
}
interface Pending extends Binding {
  length?: number;
  data: string;
  finish(error?: AgentError, result?: unknown): void;
}
const disconnected = () =>
  new AgentError('EXTENSION_UNAVAILABLE', 'Chrome Fleet 扩展未连接，请检查安装和授权', 409);
const unknown = () =>
  new AgentError('EXTENSION_INTERRUPTED', '扩展连接中断，请人工核对写入结果', 409, { outcomeUnknown: true });

/** Chrome's native stdio framing is preserved across the private socket. */
export class Extension {
  readonly instance = hostname() + '/' + randomUUID();
  private server = createServer((socket) => this.accept(socket));
  private socket?: Socket;
  private pending = new Map<string, Pending>();
  private constructor(
    readonly id: string,
    readonly version: string,
  ) {}
  static async listen() {
    const { id, version } = JSON.parse(await readFile('/opt/fleet/extension.json', 'utf8'));
    const runtime = new Extension(id, version);
    await rm(socketPath, { force: true });
    await new Promise<void>((resolve, reject) => {
      runtime.server.once('error', reject);
      runtime.server.listen(socketPath, resolve);
    });
    await chmod(socketPath, 0o600);
    return runtime;
  }
  close() {
    this.socket?.destroy();
    this.server.close();
  }
  get ready() {
    return !!this.socket && !this.socket.destroyed;
  }
  private send(socket: Socket, message: unknown) {
    const bytes = Buffer.from(JSON.stringify(message));
    if (bytes.length >= maxChunk) throw new AgentError('MESSAGE_TOO_LARGE', '扩展单条请求过大', 413);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(bytes.length);
    socket.write(Buffer.concat([size, bytes]));
  }
  private accept(socket: Socket) {
    let buffer: Buffer = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(), 5000);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(timer);
      if (socket !== this.socket) return;
      this.socket = undefined;
      for (const request of this.pending.values()) request.finish(disconnected());
    });
    this.send(socket, { v: 1, op: 'hello', instance: this.instance });
    socket.on('data', (chunk) => {
      try {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 4) {
          const n = buffer.readUInt32LE();
          if (n < 2 || n > maxChunk) throw disconnected();
          if (buffer.length < n + 4) break;
          const part = JSON.parse(buffer.subarray(4, n + 4).toString());
          buffer = buffer.subarray(n + 4);
          if (part.v !== 1 || part.instance !== this.instance) throw disconnected();
          if (socket !== this.socket) {
            if (part.op !== 'ready' || part.id !== this.id || part.version !== this.version || this.ready)
              throw disconnected();
            clearTimeout(timer);
            this.socket = socket;
            continue;
          }
          const pending = this.pending.get(part.id);
          if (!pending) continue; // discarded late response
          if (
            pending.task !== part.task ||
            pending.fence !== part.fence ||
            part.offset !== pending.data.length ||
            !Number.isSafeInteger(part.length) ||
            part.length < 1 ||
            part.length > maxResult ||
            typeof part.data !== 'string' ||
            !part.data ||
            (pending.length !== undefined && pending.length !== part.length)
          )
            throw disconnected();
          pending.length = part.length;
          pending.data += part.data;
          if (pending.data.length > part.length) throw disconnected();
          if (pending.data.length === part.length) {
            const result = JSON.parse(pending.data);
            if (result.error) {
              const code = Object.hasOwn(errors, result.error) ? result.error : 'EXTENSION_OPERATION_FAILED';
              pending.finish(new AgentError(code, errors[code]!, 409));
            } else pending.finish(undefined, result);
          }
        }
      } catch {
        socket.destroy();
      }
    });
  }
  async call<T>(binding: Binding, op: Operation, args: unknown = {}, timeout = 15000): Promise<T> {
    const socket = this.socket;
    if (!socket || socket.destroyed) throw disconnected();
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const finish = (error?: AgentError, result?: unknown) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error && (op === 'cookies.write' || op === 'tab') && error.code === 'EXTENSION_UNAVAILABLE')
          reject(unknown());
        else if (error) reject(error);
        else resolve(result as T);
      };
      const timer = setTimeout(() => finish(disconnected()), timeout);
      this.pending.set(id, { ...binding, data: '', finish });
      try {
        this.send(socket, { v: 1, instance: this.instance, id, ...binding, op, args });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  async health(gate: FenceGate) {
    const meta = { id: this.id, version: this.version };
    if (this.ready) {
      try {
        const status = await this.call({ task: 'health', fence: gate.token }, 'status', {}, 1500);
        return {
          ...meta,
          ready: true,
          ...z
            .object({
              cookies: z.boolean(),
              tabs: z.boolean(),
              vision: z.boolean(),
              origins: z.array(z.string().max(512)).max(256),
            })
            .parse(status),
        };
      } catch {
        /* Missing permission information must never imply access. */
      }
    }
    return { ...meta, ready: false, cookies: false, tabs: false, vision: false, origins: [] as string[] };
  }
}
