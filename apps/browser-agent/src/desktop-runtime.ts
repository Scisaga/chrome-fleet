import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Extension } from './extension.js';
import { AgentError, type FenceGate } from './model.js';
import { binding, RuntimeRequest } from './native-runtime.js';
import { X11Clipboard, validClipboardText } from './x11-clipboard.js';

const exec = promisify(execFile);
const stale = () => new AgentError('FRAME_STALE', '画面、控制权或窗口已变化，请重新观察', 409);
const point = { x: z.number().int().nonnegative(), y: z.number().int().nonnegative() };
const Action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('click'), ...point }).strict(),
  z.object({ action: z.literal('scroll'), ...point, delta: z.number().int().min(-10).max(10) }).strict(),
  z
    .object({
      action: z.literal('key'),
      key: z.enum(['Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']),
    })
    .strict(),
  z.object({ action: z.literal('input'), text: z.string().max(4096).refine(validClipboardText) }).strict(),
]);
const Observe = RuntimeRequest.extend({
  origins: z.array(z.string().url().max(2048)).min(1).max(32),
}).strict();
const View = z.object({
  width: z.number().int().positive().max(3840),
  height: z.number().int().positive().max(2160),
  left: z.number().int().nonnegative(),
  top: z.number().int().nonnegative(),
  tabId: z.number().int(),
  windowId: z.number().int(),
  documentId: z.string(),
  origin: z.string(),
  scrollX: z.number(),
  scrollY: z.number(),
});
type Frame = { id: string; task: string; fence: number; expires: number; fingerprint: string };
async function crop(view: z.infer<typeof View>) {
  const { width, height, left, top } = view;
  const { stdout: png } = await exec(
    '/usr/bin/import',
    [
      '-silent',
      '-window',
      'root',
      '-crop',
      width + 'x' + height + '+' + left + '+' + top,
      '+repage',
      '-strip',
      '-depth',
      '8',
      'png:-',
    ],
    { encoding: 'buffer', maxBuffer: 12 << 20, timeout: 3000 },
  );
  if (png.length < 24 || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) throw stale();
  return png;
}
export function installDesktopRuntime(
  app: FastifyInstance,
  gate: FenceGate,
  ext: Extension,
  ownsWindow: (id: number) => Promise<boolean>,
) {
  let frame: Frame | undefined;
  const clipboard = new X11Clipboard();
  const inspect = async (body: z.infer<typeof Observe>, action?: z.infer<typeof Action>) => {
    gate.assert(body.fencingToken);
    const view = View.parse(
      await ext.call(binding(body), 'view', {
        origins: body.origins,
        action: action?.action === 'input' ? { action: 'input' } : action,
      }),
    );
    if (!body.origins.includes(view.origin)) throw stale();
    const { stdout } = await exec('/usr/bin/xprop', ['-root', '_NET_ACTIVE_WINDOW'], { timeout: 1000 });
    const win = Number(stdout.match(/0x[0-9a-f]+/i)?.[0]);
    if (!win || !(await ownsWindow(win))) throw stale();
    return { win, ...view };
  };
  const capture = async (body: z.infer<typeof Observe>, action?: z.infer<typeof Action>) => {
    const view = await inspect(body, action);
    const png = await crop(view);
    const fingerprint = createHash('sha256').update(JSON.stringify(view)).update(png).digest('hex');
    if (JSON.stringify(view) !== JSON.stringify(await inspect(body, action))) throw stale();
    gate.assert(body.fencingToken);
    return { view, png, fingerprint };
  };
  app.post('/desktop/observe', async (req, reply) => {
    const body = Observe.parse(req.body);
    reply.header('Cache-Control', 'no-store');
    return gate.run(body.fencingToken, async () => {
      frame = undefined;
      const { view, png, fingerprint } = await capture(body);
      frame = { ...binding(body), fingerprint, id: randomUUID(), expires: Date.now() + 30000 };
      return {
        frameId: frame.id,
        width: view.width,
        height: view.height,
        expiresAt: new Date(frame.expires).toISOString(),
        mimeType: 'image/png',
        base64: png.toString('base64'),
      };
    });
  });
  app.post('/desktop/step', async (req) => {
    const body = Observe.extend({ frameId: z.string().uuid(), action: Action }).parse(req.body);
    const { action } = body;
    return gate.run(body.fencingToken, async () => {
      const current = frame;
      frame = undefined;
      if (
        !current ||
        current.task !== body.task ||
        current.fence !== body.fencingToken ||
        current.id !== body.frameId ||
        current.expires <= Date.now()
      )
        throw stale();
      const check = () => gate.assert(body.fencingToken);
      const paste = action.action === 'input';
      let wroteClipboard = false;
      try {
        let captured = await capture(body, action);
        // A focused text caret blinks. Require the exact original pixels and
        // trusted geometry again, even if that means waiting for a blink.
        if (captured.fingerprint !== current.fingerprint) {
          await new Promise((done) => setTimeout(done, 280));
          captured = await capture(body, action);
        }
        const { view, fingerprint } = captured;
        if (fingerprint !== current.fingerprint || Date.now() >= current.expires) throw stale();
        if (paste) {
          await clipboard.write(action.text, check);
          wroteClipboard = true;
          if (
            JSON.stringify(view) !== JSON.stringify(await inspect(body, action)) ||
            Date.now() >= current.expires
          )
            throw stale();
        }
        const args = [String(view.win), action.action];
        if ('x' in action) {
          if (action.x >= view.width || action.y >= view.height) throw stale();
          args.push(String(action.x + view.left), String(action.y + view.top));
          if ('delta' in action) args.push(String(action.delta));
        } else if ('key' in action) args.push(action.key);
        check();
        try {
          await exec('/usr/local/bin/fleet-x11-input', args, { timeout: 1500 });
          if (paste) await new Promise((done) => setTimeout(done, 150));
          check();
        } catch (error) {
          if ((error as any).code === 2) throw stale();
          throw new AgentError('INPUT_INTERRUPTED', '输入结果未知，请人工检查', 409, {
            outcomeUnknown: true,
          });
        }
        return { applied: true };
      } finally {
        if (wroteClipboard)
          await clipboard
            .write('', () => {})
            .catch(() => {
              throw new AgentError('INPUT_INTERRUPTED', '无法清空剪贴板，请人工核对', 409, {
                outcomeUnknown: true,
              });
            });
      }
    });
  });
}
