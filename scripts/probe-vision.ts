import { modelConfig } from '../apps/control-plane/src/config.js';
import { probeModel } from '../apps/control-plane/src/ollama.js';

const config = modelConfig(process.env);
if (!config) throw Error('LLM_URL is required');
for (const numCtx of new Set([8192, config.numCtx])) {
  try {
    const result = await probeModel({ ...config, numCtx });
    const stats = await fetch(config.url + '/api/ps', {
      headers: config.headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => r.json() as Promise<any>)
      .catch(() => undefined);
    const model = stats?.models?.find((m: any) => m.name === config.model);
    console.log({
      ...result,
      loadedContext: model?.context_length,
      loadedBytes: model?.size,
      vramBytes: model?.size_vram,
    });
  } catch (error) {
    console.error({ numCtx, code: (error as any).code ?? 'PROBE_FAILED' });
    process.exitCode = 1;
  }
}
