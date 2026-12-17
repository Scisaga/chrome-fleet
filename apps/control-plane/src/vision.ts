import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { id, now } from '@chrome-fleet/core';
import {
  DesktopActionSchema,
  FleetError,
  type DesktopAction,
  type DesktopFrame,
  type DesktopOpenSchema,
  type Job,
  type Profile,
} from '@chrome-fleet/contracts';
import { access, capabilityView, requireCredential } from './runtime.js';
import { generate, verifyModel } from './ollama.js';
import type { FleetService } from './service.js';

const answer = z.object({ action: z.literal('done'), evidence: z.string().min(1).max(2000) }).strict();
const human = z.object({ action: z.literal('human') }).strict();
const decision = z.union([answer, human, DesktopActionSchema]);
type Settings = z.output<typeof DesktopOpenSchema>;
type Session = {
  id: string;
  pid: string;
  owner: string;
  token: number;
  expires: number;
  settings: Settings;
  frame?: Omit<DesktopFrame, 'base64'>;
  pending?: Promise<unknown>;
  closing?: boolean;
};
const blocked = () => new FleetError('PROFILE_BUSY', '桌面正由人工或其他任务使用', 409);
const stale = () => new FleetError('FRAME_STALE', '画面已过期或已使用，请重新观察', 409);
const expired = () => new FleetError('CONTROL_EXPIRED', '桌面控制已结束或不属于当前调用者', 403);
const mustConfirm = () => new FleetError('HUMAN_REQUIRED', '此操作需要人工接管', 409);
function checkSites(p: Profile, origins: string[]) {
  if (!origins.length || origins.some((site) => !access(p).visionOrigins.includes(site)))
    throw new FleetError('ORIGIN_DENIED', '网站未获此实例授权', 403);
}
function allowedAction(
  action: DesktopAction,
  settings: Pick<Settings, 'allowedActions' | 'inputs'>,
  frame: Omit<DesktopFrame, 'base64'>,
) {
  if (!settings.allowedActions.includes(action.action)) throw mustConfirm();
  if ('x' in action && (action.x >= frame.width || action.y >= frame.height)) throw stale();
  if (action.action === 'input') {
    if (!Object.hasOwn(settings.inputs, action.input)) throw mustConfirm();
    return { action: 'input', text: settings.inputs[action.input] };
  }
  return action;
}
const frameSchema = z
  .object({
    frameId: z.string().uuid(),
    width: z.number().int().positive().max(3840),
    height: z.number().int().positive().max(2160),
    mimeType: z.literal('image/png'),
    expiresAt: z.string().datetime(),
    base64: z
      .string()
      .max(16 << 20)
      .startsWith('iVBORw0KGgo'),
  })
  .strict();

export class Vision {
  private controls = new Map<string, Session>();
  private jobs = new Map<string, { abort: AbortController; done: Promise<void>; takeover: boolean }>();
  constructor(private service: FleetService) {}
  private assertLease(pid: string, owner: string, token: number) {
    const lease = this.service.db.lease(pid);
    if (lease?.owner !== owner || lease.token !== token || lease.expires_at <= Date.now()) throw expired();
  }
  private check(p: Profile, owner: string, origins: string[], write: boolean) {
    requireCredential(this.service.db, owner, p.id, 'desktop:read', ...(write ? ['desktop:control'] : []));
    const caps = capabilityView(p, !!this.service.config.llm);
    const cap = write ? caps.desktopControl : caps.desktopRead;
    if (!cap.available) throw new FleetError(cap.reason!, '此实例未开放所需的外部桌面权限', 403);
    checkSites(p, origins);
  }
  private get(pid: string, owner: string, controlId: string) {
    const c = this.controls.get(pid);
    if (!c || c.closing || c.id !== controlId || c.owner !== owner || c.expires <= Date.now())
      throw expired();
    this.assertLease(pid, controlId, c.token);
    this.check(this.service.profile(pid, false), owner, c.settings.origins, true);
    return c;
  }
  async open(pid: string, owner: string, settings: Settings) {
    this.check(this.service.profile(pid, false), owner, settings.origins, true);
    const controlId = id('control'),
      ms = settings.durationSeconds * 1000;
    const token = this.service.db.acquire(pid, controlId, ms);
    if (!token) throw blocked();
    const session: Session = { id: controlId, pid, owner, token, settings, expires: Date.now() + ms };
    this.controls.set(pid, session);
    try {
      session.pending = this.service.ensureStart(pid, false, token);
      await session.pending;
      session.pending = undefined;
      this.get(pid, owner, controlId);
      return { controlId, expiresAt: new Date(session.expires).toISOString() };
    } catch (error) {
      this.release(session);
      throw error;
    }
  }
  private release(c: Session) {
    if (this.controls.get(c.pid) === c) this.controls.delete(c.pid);
    this.service.db.release(c.pid, c.id, c.token);
  }
  private async stop(c: Session) {
    c.closing = true;
    c.frame = undefined;
    await c.pending?.catch(() => {});
    this.release(c);
  }
  async close(pid: string, owner: string, controlId: string) {
    const c = this.controls.get(pid);
    if (!c || c.id !== controlId || c.owner !== owner) throw expired();
    await this.stop(c);
    return { closed: true };
  }
  expire() {
    for (const c of this.controls.values()) {
      try {
        this.get(c.pid, c.owner, c.id);
      } catch {
        if (!c.closing) void this.stop(c);
      }
    }
  }
  private async frame(p: Profile, task: string, token: number, origins: string[]) {
    const raw = await this.service.agent(p, '/desktop/observe', { task, origins }, token, 10000);
    const parsed = frameSchema.safeParse(raw);
    if (!parsed.success || Date.parse(parsed.data.expiresAt) <= Date.now()) throw stale();
    return parsed.data;
  }
  async observe(pid: string, owner: string, body: { controlId: string } | { origins: string[] }) {
    if ('controlId' in body) {
      const c = this.get(pid, owner, body.controlId);
      if (c.pending) throw blocked();
      c.frame = undefined;
      const pending = this.frame(this.service.profile(pid), c.id, c.token, c.settings.origins);
      c.pending = pending;
      try {
        const result = await pending;
        this.get(pid, owner, c.id);
        const { base64, ...meta } = result;
        c.frame = meta;
        return result;
      } finally {
        c.pending = undefined;
      }
    }
    this.check(this.service.profile(pid, false), owner, body.origins, false);
    const task = id('observe'),
      token = this.service.db.acquire(pid, task, 120000);
    if (!token) throw blocked();
    try {
      const p = await this.service.ensureStart(pid, false, token);
      this.check(p, owner, body.origins, false);
      const result = await this.frame(p, task, token, body.origins);
      this.assertLease(pid, task, token);
      this.check(this.service.profile(pid, false), owner, body.origins, false);
      return result;
    } finally {
      this.service.db.release(pid, task, token);
    }
  }
  async step(
    pid: string,
    owner: string,
    body: { controlId: string; frameId: string; action: DesktopAction },
  ) {
    const c = this.get(pid, owner, body.controlId);
    if (
      c.pending ||
      !c.frame ||
      c.frame.frameId !== body.frameId ||
      Date.parse(c.frame.expiresAt) <= Date.now()
    )
      throw stale();
    const action = allowedAction(body.action, c.settings, c.frame);
    c.frame = undefined;
    const pending = this.service.agent(
      this.service.profile(pid),
      '/desktop/step',
      { task: c.id, origins: c.settings.origins, frameId: body.frameId, action },
      c.token,
      10000,
    );
    c.pending = pending;
    try {
      await pending;
      return { applied: true };
    } catch (error) {
      if (
        error instanceof FleetError &&
        (error.code === 'AGENT_CONNECTION_LOST' || (error.details as any)?.outcomeUnknown)
      ) {
        this.release(c);
        throw new FleetError('OUTCOME_UNKNOWN', '请人工核对最后一步，控制已结束', 409);
      }
      throw error;
    } finally {
      c.pending = undefined;
    }
  }
  async takeover(pid: string) {
    const c = this.controls.get(pid);
    if (c) await this.stop(c);
    const job = this.jobs.get(pid);
    if (job) {
      job.takeover = true;
      job.abort.abort();
      await job.done;
    }
  }
  cancel(pid: string) {
    this.jobs.get(pid)?.abort.abort();
  }
  run(j: Job, token: number) {
    const abort = new AbortController();
    const task = { abort, takeover: false, done: Promise.resolve() };
    this.jobs.set(j.profileId, task);
    const result = this.loop(j, token, abort, () => task.takeover);
    task.done = result
      .then(
        () => {},
        () => {},
      )
      .finally(() => this.jobs.delete(j.profileId));
    return result;
  }
  private async loop(j: Job, token: number, controller: AbortController, takeover: () => boolean) {
    const service = this.service,
      config = service.config.llm!;
    const pid = j.profileId,
      write = j.kind === 'vision_run',
      opts = j.payload,
      origins = opts.origins;
    const start = Date.now() - (j.activeElapsedMs || 0);
    const remaining = () => opts.timeoutMs - (Date.now() - start);
    const timeout = AbortSignal.timeout(Math.max(0, remaining()));
    const signal = AbortSignal.any([controller.signal, timeout]);
    const check = () => {
      if (signal.aborted || service.job(j.id).cancelRequested) throw mustConfirm();
      this.assertLease(pid, j.id, token);
      requireCredential(service.db, j.principal, pid, 'vision:read', ...(write ? ['automate'] : []));
      const p = service.profile(pid, false);
      checkSites(p, origins);
      service.requireRuntime(p, j.kind, opts);
      return p;
    };
    const pause = (reason: string) => {
      j.status = 'waiting_for_human';
      j.reason = reason;
      j.activeElapsedMs = Date.now() - start;
      service.saveJob(j);
      service.event(j, j.status);
    };
    let staleFrames = 0;
    const history: DesktopAction[] = [];
    try {
      check();
      await service.ensureStart(pid, false, token);
      check();
      await verifyModel(config, signal);
      for (;;) {
        const p = check();
        const frame = await this.frame(p, j.id, token, origins);
        check();
        let result: unknown;
        if (!write) {
          const schema = z
            .object(Object.fromEntries(opts.fields.map((f: string) => [f, z.string().max(4096)])))
            .strict();
          result = {
            fields: await generate(config, signal, schema, frame.base64, { prompt: opts.prompt }),
            verification: 'visual',
          };
        } else {
          const candidate = await generate(config, signal, decision, frame.base64, {
            goal: opts.goal,
            acceptance: opts.acceptance,
            history,
            coordinates:
              '将整张图片的宽、高各归一化到 1000，左上角为 (0,0)，点击目标中心。已执行的动作见 history。',
            inputs: Object.keys(opts.inputs),
            allowedActions: opts.allowedActions,
            completedSteps: j.completedSteps,
            maxSteps: opts.maxSteps,
          });
          check();
          if (candidate.action === 'human') throw mustConfirm();
          if (candidate.action === 'done')
            result = {
              evidence: candidate.evidence,
              verification: 'visual',
              completedSteps: j.completedSteps,
            };
          else {
            if (j.completedSteps >= opts.maxSteps)
              throw new FleetError('STEP_LIMIT', '已达到最大步数，未验证完成', 409);
            try {
              if (Date.parse(frame.expiresAt) <= Date.now()) throw stale();
              // Only model actions use normalized coordinates. External clients use source pixels.
              if ('x' in candidate && (candidate.x >= 1000 || candidate.y >= 1000)) throw mustConfirm();
              const pixels =
                'x' in candidate
                  ? {
                      ...candidate,
                      x: Math.floor((candidate.x * frame.width) / 1000),
                      y: Math.floor((candidate.y * frame.height) / 1000),
                    }
                  : candidate;
              const action = allowedAction(pixels, opts, frame);
              j.inFlightStep = j.completedSteps;
              service.saveJob(j);
              service.event(j, 'step_started');
              await service.agent(
                p,
                '/desktop/step',
                { task: j.id, frameId: frame.frameId, origins, action },
                token,
                10000,
              );
              delete j.inFlightStep;
              history.push(candidate);
              staleFrames = 0;
              j.completedSteps++;
              j.progress = Math.floor((95 * j.completedSteps) / opts.maxSteps);
              j.activeElapsedMs = Date.now() - start;
              j.cancelRequested = service.job(j.id).cancelRequested;
              service.saveJob(j);
              service.event(j, 'step_completed');
              await delay(200);
            } catch (error) {
              if (error instanceof FleetError && error.code === 'FRAME_STALE' && ++staleFrames <= 3) {
                delete j.inFlightStep;
                service.saveJob(j);
                continue;
              }
              throw error;
            }
            continue;
          }
        }
        check();
        j.visionResultRef = service.vault.put(result);
        return { verification: 'visual', completedSteps: j.completedSteps };
      }
    } catch (error) {
      if (
        error instanceof FleetError &&
        (error.code === 'AGENT_CONNECTION_LOST' || (error.details as any)?.outcomeUnknown)
      )
        throw error;
      delete j.inFlightStep;
      if (service.job(j.id).cancelRequested)
        throw new FleetError('OPERATION_CANCELLED', '视觉任务已取消', 409);
      if (timeout.aborted) throw new FleetError('TASK_TIMEOUT', '视觉任务超时', 408);
      if (takeover()) return pause('人工接管已暂停视觉任务，恢复后将重新观察');
      if (
        error instanceof FleetError &&
        [
          'FRAME_STALE',
          'WINDOW_AMBIGUOUS',
          'HUMAN_REQUIRED',
          'MODEL_UNAVAILABLE',
          'MODEL_NO_VISION',
        ].includes(error.code)
      )
        return pause(error.message);
      throw error;
    }
  }
}
