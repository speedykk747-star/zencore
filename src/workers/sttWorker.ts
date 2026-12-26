import { pipeline } from '@huggingface/transformers';

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let transcriberPromise: Promise<AsrPipeline> | null = null;

async function getTranscriber(): Promise<AsrPipeline> {
  if (!transcriberPromise) {
    transcriberPromise = pipeline(
      'automatic-speech-recognition',
      'onnx-community/moonshine-base-ONNX',
      { dtype: 'q8' },
    ) as unknown as Promise<AsrPipeline>;
  }
  return transcriberPromise;
}

self.addEventListener('message', async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'load') {
    try {
      await getTranscriber();
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({
        type: 'error',
        id: msg.id ?? null,
        error: err instanceof Error ? err.message : 'Failed to load Moonshine ONNX model.',
      });
    }
    return;
  }

  if (msg.type === 'transcribe' && msg.audio instanceof Float32Array) {
    const id = msg.id ?? null;
    try {
      const asr = await getTranscriber();
      const output = await asr(msg.audio);
      const text = Array.isArray(output)
        ? String(output[0]?.text || '').trim()
        : String(output?.text || '').trim();
      self.postMessage({ type: 'result', id, text });
    } catch (err) {
      self.postMessage({
        type: 'error',
        id,
        error: err instanceof Error ? err.message : 'Transcription failed.',
      });
    }
  }
});
