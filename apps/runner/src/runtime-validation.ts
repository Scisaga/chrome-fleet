import { setTimeout as delay } from 'node:timers/promises';
import { RunnerError } from './policy.js';

type Agent = (path: string, body: Record<string, unknown>) => Promise<any>;

// Only called on the ephemeral validation profile created by the Runner.
export async function validateExtension(agent: Agent, proof: string, fencingToken: number) {
  const request = { fencingToken, task: 'validation', scope: ['*'], domains: ['fleet-validation.invalid'] };
  let document;
  for (let attempt = 0; ; attempt++) {
    try {
      document = (await agent('/cookies/export', request)).document;
      break;
    } catch (error) {
      if (attempt >= 20 || (error as RunnerError).code !== 'EXTENSION_UNAVAILABLE') throw error;
      await delay(500);
    }
  }
  const plain = document?.cookies?.find((c: any) => c.name === 'fleet-persistence-proof');
  const chips = document?.cookies?.find((c: any) => c.name === 'fleet-partition-proof');
  if (
    document?.format !== 'chrome-fleet.cookies' ||
    document.version !== 1 ||
    !plain?.httpOnly ||
    plain.value !== proof ||
    !chips?.secure ||
    chips.value !== proof ||
    chips.partitionKey !== 'https://top.example'
  )
    throw new RunnerError('EXTENSION_VALIDATION_FAILED', '普通 Chrome 的合成 Cookie 持久性检查失败', 502);
  const saved = await agent('/cookies/import', { ...request, document, mode: 'merge' });
  if (saved.imported !== document.cookies.length)
    throw new RunnerError('EXTENSION_VALIDATION_FAILED', '扩展写入未完成', 502);
  try {
    await agent('/cookies/export', { ...request, scope: ['denied.invalid'] });
  } catch (error) {
    if ((error as RunnerError).code === 'COOKIE_PERMISSION_DENIED') return;
    throw error;
  }
  throw new RunnerError('EXTENSION_VALIDATION_FAILED', '扩展未正确限制站点范围', 502);
}
