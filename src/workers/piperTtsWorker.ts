import { TtsSession } from '@mintplex-labs/piper-tts-web';

const LOCKED_VOICE_ID = 'en_GB-northern_english_male-medium' as const;

let sessionPromise: Promise<TtsSession> | null = null;
let coldLoadMs: number | null = null;

async function getSession(): Promise<TtsSession> {
  if (!sessionPromise) {
    const start = performance.now();
    sessionPromise = TtsSession.create({
      voiceId: LOCKED_VOICE_ID,
    }).then((sess) => {
      if (coldLoadMs === null) {
        coldLoadMs = Math.round(performance.now() - start);
      }
      return sess;
    });
  }
  return sessionPromise;
}

self.addEventListener('message', async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'init') {
    try {
      await getSession();
      self.postMessage({ type: 'ready', coldLoadMs });
    } catch (err) {
      self.postMessage({
        type: 'error',
        id: msg.id ?? null,
        error: err instanceof Error ? err.message : 'Failed to load Piper TTS session.',
      });
    }
    return;
  }

  if (msg.type === 'synthesize' && typeof msg.text === 'string') {
    const id = msg.id ?? null;
    try {
      const session = await getSession();
      const infStart = performance.now();
      const blob = await session.predict(msg.text);
      const inferenceMs = Math.round(performance.now() - infStart);
      const buffer = await blob.arrayBuffer();
      (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
        {
          type: 'audio',
          id,
          buffer,
          mimeType: blob.type || 'audio/wav',
          inferenceMs,
          coldLoadMs,
        },
        [buffer],
      );
    } catch (err) {
      self.postMessage({
        type: 'error',
        id,
        error: err instanceof Error ? err.message : 'Piper TTS synthesis failed.',
      });
    }
  }
});
