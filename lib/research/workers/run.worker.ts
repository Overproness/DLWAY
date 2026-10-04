import { trainEvaluate } from '../execution/browserRuntime.mjs';
import type { ResearchRun } from '../types';
let cancelled = false;
self.onmessage = async (event: MessageEvent<{ type: string; document: unknown; rows?: Record<string, unknown>[] }>) => {
  if (event.data.type === 'cancel') { cancelled = true; return; }
  try {
    const tf = await import('@tensorflow/tfjs');
    await tf.setBackend('cpu'); await tf.ready();
    const result = await trainEvaluate(tf, event.data.document, event.data.rows, (row: ResearchRun['history'][number]) => self.postMessage({ type: 'observation', row }), () => cancelled);
    self.postMessage({ type: 'done', result }, [result.checkpoint.weightData]);
  } catch (error) { self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Training failed.' }); }
};
