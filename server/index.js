import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as storageService from './services/storageService.js';
import * as aiBrainService from './services/aiBrainService.js';
import { TOOL_SCHEMAS, executeTool } from './services/toolRegistry.js';
import * as authService from './services/authService.js';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

/**
 * ZEN Core — Portable Express Backend
 *
 * Exports the Express `app` cleanly for Vercel serverless adaptation or direct
 * standalone Node.js execution (`node server/index.js`).
 */

export function createApiApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Auth middleware for protected operator routes
  async function requireAuth(req, res, next) {
    const token = authService.extractBearerToken(req);
    const session = await authService.verifySessionTokenAsync(token);
    if (!session) {
      return res.status(401).json({
        error: 'Unauthorized. Unlock ZEN Core with a valid passcode.',
      });
    }
    req.session = session;
    return next();
  }

  // Public runtime telemetry (exposes zero secrets — booleans and mode labels only)
  app.get('/api/auth/status', async (_req, res) => {
    const authConfig = await authService.getAuthConfigurationAsync();
    const brainStatus = aiBrainService.getBrainStatus();
    return res.json({
      requiresSetup: authConfig.requiresSetup,
      envSecretConfigured: authConfig.envSecretConfigured,
      claimedFallbackActive: authConfig.claimedFallbackActive,
      telemetry: {
        brain: brainStatus.mode.toUpperCase(),
        storage: storageService.getStorageMode().toUpperCase(),
      },
      appUrl: (process.env.APP_URL || process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, ''),
      realtime: storageService.getPublicRealtimeConfig(),
      tools: TOOL_SCHEMAS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  // One-time first-run passcode setup (only active when process.env.APP_SECRET is unset)
  app.post('/api/auth/setup', async (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = await authService.claimInitialPasscodeAsync(passcode);
    if (!result.ok) {
      const status = result.error.includes('already') ? 409 : 400;
      return res.status(status).json({ error: result.error });
    }
    const { token, expiresAt } = authService.issueSessionToken();
    return res.status(201).json({
      authenticated: true,
      token,
      expiresAt,
      mode: 'claimed-fallback',
    });
  });

  // POST /api/auth — Validates user passcode against process.env.APP_SECRET (or claimed fallback)
  app.post('/api/auth', async (req, res) => {
    const clientKey = req.ip || 'local';
    const rate = authService.checkRateLimit(clientKey);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many failed unlock attempts. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const config = await authService.getAuthConfigurationAsync();
    if (config.requiresSetup) {
      return res.status(409).json({
        error: 'APP_SECRET is not configured yet. Complete first-run passcode setup.',
        requiresSetup: true,
      });
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const valid = await authService.verifyPasscodeAsync(passcode);
    if (!valid) {
      authService.recordFailedAttempt(clientKey);
      return res.status(401).json({ error: 'Invalid passcode.' });
    }

    authService.clearFailedAttempts(clientKey);
    const { token, expiresAt } = authService.issueSessionToken();
    return res.json({
      authenticated: true,
      token,
      expiresAt,
      mode: config.envSecretConfigured ? 'env-secret' : 'claimed-fallback',
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = authService.extractBearerToken(req);
    if (token) {
      authService.revokeSessionToken(token);
    }
    return res.json({ authenticated: false });
  });

  // POST /api/agent & POST /api/chat — Loads full database state on every turn and awaits memory writes
  async function handleAgentChat(req, res) {
    try {
      const rawMessage = req.body?.message;
      if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
        return res.status(400).json({ error: 'A non-empty message string is required.' });
      }
      if (rawMessage.length > 4000) {
        return res.status(400).json({ error: 'Message exceeds maximum length of 4000 characters.' });
      }

      const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
      const sanitizedHistory = rawHistory
        .filter((item) => item && typeof item.role === 'string' && typeof item.content === 'string')
        .slice(-20)
        .map((item) => ({
          role: item.role === 'assistant' ? 'assistant' : 'user',
          content: item.content.slice(0, 2000),
        }));

      // Fetch full live state from storageService (global zen_memories, tasks, zen_settings)
      const currentState = await storageService.getState();
      const ua = String(req.headers['user-agent'] || '');
      const detectedDevice =
        req.body?.device === 'windows' || req.body?.device === 'android'
          ? req.body.device
          : /Android/i.test(ua)
            ? 'android'
            : /Windows/i.test(ua)
              ? 'windows'
              : 'web';

      const agentResult = await aiBrainService.processMessage({
        message: rawMessage.trim(),
        history: sanitizedHistory,
        state: currentState,
        device: detectedDevice,
      });

      return res.json(agentResult);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Agent processing error.',
      });
    }
  }

  app.post('/api/agent', requireAuth, handleAgentChat);
  app.post('/api/chat', requireAuth, handleAgentChat);

  // GET /api/state — Returns live tasks and memories from storageService
  app.get('/api/state', requireAuth, async (_req, res) => {
    try {
      const state = await storageService.getState();
      return res.json(state);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch state.',
      });
    }
  });

  // Task & Memory management endpoints for direct HUD drawer verification
  app.patch('/api/tasks/:id', requireAuth, async (req, res) => {
    try {
      const status = req.body?.status === 'completed' ? 'completed' : 'pending';
      const updated = await storageService.updateTaskStatus(req.params.id, status);
      if (!updated) {
        return res.status(404).json({ error: 'Task not found.' });
      }
      return res.json({ task: updated });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update task.',
      });
    }
  });

  app.delete('/api/tasks/:id', requireAuth, async (req, res) => {
    try {
      const deleted = await storageService.deleteTask(req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: 'Task not found.' });
      }
      return res.json({ deleted: true, id: req.params.id });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete task.',
      });
    }
  });

  app.delete('/api/memories/:id', requireAuth, async (req, res) => {
    try {
      const deleted = await storageService.deleteMemory(req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: 'Memory not found.' });
      }
      return res.json({ deleted: true, id: req.params.id });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete memory.',
      });
    }
  });

  // Live System Prompt Editor endpoints (database-persisted via storageService)
  app.get('/api/settings/system-prompt', requireAuth, async (_req, res) => {
    try {
      const data = await storageService.getSystemPrompt();
      return res.json(data);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load system prompt.',
      });
    }
  });

  app.put('/api/settings/system-prompt', requireAuth, async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
      const data = await storageService.setSystemPrompt(prompt);
      return res.json(data);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save system prompt.',
      });
    }
  });

  app.delete('/api/settings/system-prompt', requireAuth, async (_req, res) => {
    try {
      const data = await storageService.resetSystemPrompt();
      return res.json(data);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to reset system prompt.',
      });
    }
  });

  // Global Device & UI Settings (`zen_settings`)
  app.get('/api/settings', requireAuth, async (_req, res) => {
    try {
      const settings = await storageService.getSettings();
      return res.json({ settings });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load settings.',
      });
    }
  });

  app.put('/api/settings', requireAuth, async (req, res) => {
    try {
      const settings = await storageService.saveSettings(req.body || {});
      return res.json({ settings });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save settings.',
      });
    }
  });

  // Latest Guest Call Room Status (for HUD real-time sync / 3s polling fallback)
  app.get('/api/calls/latest', requireAuth, async (_req, res) => {
    try {
      const call = await storageService.getLatestCallRoom();
      return res.json({ call });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch latest call room.',
      });
    }
  });

  // Authenticated HUD briefing trigger
  app.post('/api/briefing', requireAuth, async (_req, res) => {
    try {
      const logEntry = await executeTool('get_briefing', {});
      if (logEntry.status === 'error') {
        return res.status(500).json({ error: logEntry.result.error });
      }
      return res.json({
        source: 'cron-briefing',
        briefing: logEntry.result,
        tool_log: logEntry,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate proactive briefing.',
      });
    }
  });

  // Zero-Cost Server-Side TTS Endpoint (`msedge-tts`, streams `audio/mpeg`)
  async function handleTtsStream(req, res) {
    const rawText =
      typeof req.body?.text === 'string'
        ? req.body.text
        : typeof req.query?.text === 'string'
          ? req.query.text
          : '';
    const cleanText = rawText.replace(/[*#_`~]/g, '').trim().slice(0, 1200);
    if (!cleanText) {
      return res.status(400).json({ error: 'Text is required for TTS.' });
    }

    const voice =
      typeof (req.body?.voice ?? req.query?.voice) === 'string' &&
      String(req.body?.voice ?? req.query?.voice).trim()
        ? String(req.body?.voice ?? req.query?.voice).trim()
        : 'en-GB-RyanNeural';

    let tts = null;
    try {
      tts = new MsEdgeTTS({ connectionTimeoutMs: 6000, synthesisTimeoutMs: 12000 });
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(cleanText);

      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');

      audioStream.on('error', (err) => {
        console.warn('[ZEN TTS] Stream error:', err?.message || err);
        if (!res.headersSent) {
          res.status(502).json({ error: 'TTS stream failed.' });
        } else {
          res.end();
        }
        tts?.close();
      });

      audioStream.on('end', () => {
        tts?.close();
      });

      res.on('close', () => {
        tts?.close();
      });

      audioStream.pipe(res);
    } catch (err) {
      tts?.close();
      if (!res.headersSent) {
        return res.status(502).json({
          error: err instanceof Error ? err.message : 'TTS synthesis failed.',
        });
      }
    }
  }

  app.post('/api/tts', handleTtsStream);
  app.get('/api/tts', handleTtsStream);
  app.post('/api/zen/tts', handleTtsStream);
  app.get('/api/zen/tts', handleTtsStream);

  // Google Speech-to-Text (`gemini-transcribe-1` · smart mode)
  app.post(
    '/api/zen/stt',
    express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '10mb' }),
    async (req, res) => {
      const startedAt = Date.now();
      try {
        let audioBase64 = '';
        let mimeType = 'audio/webm';

        if (Buffer.isBuffer(req.body) && req.body.length > 0) {
          audioBase64 = req.body.toString('base64');
          mimeType = String(req.headers['content-type'] || 'audio/webm').split(';')[0].trim();
        } else if (req.body && typeof req.body === 'object' && typeof req.body.audioBase64 === 'string') {
          audioBase64 = req.body.audioBase64.trim();
          mimeType = String(req.body.mimeType || 'audio/webm').split(';')[0].trim();
        }

        if (!audioBase64) {
          return res.status(400).json({ error: 'Audio clip is required.' });
        }

        const result = await aiBrainService.transcribeAudioWithGemini({
          audioBase64,
          mimeType,
        });

        return res.json({
          text: result.text,
          engine: result.engine,
          latencyMs: result.latencyMs || Date.now() - startedAt,
        });
      } catch (err) {
        return res.status(502).json({
          error: err instanceof Error ? err.message : 'gemini-transcribe-1 failed.',
          latencyMs: Date.now() - startedAt,
        });
      }
    },
  );

  // Public Guest Call Room API (no operator auth — scoped strictly to roomId)
  async function handleGetCallRoom(req, res) {
    try {
      const room = await storageService.getCallRoom(req.params.roomId);
      if (!room) {
        return res.status(404).json({ error: 'Room not found.' });
      }
      return res.status(200).json({
        room_id: room.room_id,
        recipient_name: room.recipientName,
        recipientName: room.recipientName,
        purpose: room.purpose,
        opening_message: room.initialGreeting,
        initialGreeting: room.initialGreeting,
        status: room.status,
        messages: room.messages,
        expires_at: room.expiresAt,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load call room.',
      });
    }
  }

  async function handleAnswerCallRoom(req, res) {
    try {
      const room = await storageService.markCallRoomActive(req.params.roomId);
      if (!room) {
        return res.status(404).json({ error: 'Room not found.' });
      }
      return res.json({ status: room.status, room_id: room.room_id });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to mark call active.',
      });
    }
  }

  async function handleCallRoomTurn(req, res) {
    try {
      const roomId = req.params.roomId;
      const room = await storageService.getCallRoom(roomId);
      if (!room) {
        return res.status(404).json({ error: 'Room not found.' });
      }
      if (room.status === 'expired' || room.status === 'completed' || room.status === 'ended') {
        return res.status(410).json({
          error:
            room.status === 'expired'
              ? 'This call room has expired.'
              : 'This call has already ended.',
          ended: true,
        });
      }

      if (req.body?.endCall === true) {
        const transcriptCount = Array.isArray(room.transcript) ? room.transcript.length : 0;
        const summary = `Guest call with ${room.recipientName} (${room.objective}) ended by guest after ${transcriptCount} turns.`;
        await storageService.completeCallRoom(roomId, summary);
        await storageService.addMemory({ category: 'general', fact: summary }).catch(() => {});
        return res.json({ reply: 'Goodbye.', ended: true });
      }

      const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!rawMessage) {
        return res.status(400).json({ error: 'A non-empty message string is required.' });
      }

      const updatedRoom = await storageService.appendCallTurn(roomId, {
        role: 'guest',
        content: rawMessage,
      });

      const turnResult = await aiBrainService.processGuestCallTurn({
        room: updatedRoom,
        guestMessage: rawMessage,
      });

      await storageService.appendCallTurn(roomId, {
        role: 'assistant',
        content: turnResult.reply,
      });

      if (turnResult.ended) {
        const summary =
          turnResult.summary ||
          `Guest call with ${room.recipientName} (${room.objective}) completed.`;
        await storageService.completeCallRoom(roomId, summary);
        await storageService.addMemory({ category: 'general', fact: summary }).catch(() => {});
      }

      return res.json({
        reply: turnResult.reply,
        ended: Boolean(turnResult.ended),
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to process guest call turn.',
      });
    }
  }

  app.get('/api/call/:roomId', handleGetCallRoom);
  app.get('/api/calls/:roomId', handleGetCallRoom);
  app.post('/api/call/:roomId/answer', handleAnswerCallRoom);
  app.post('/api/calls/:roomId/answer', handleAnswerCallRoom);
  app.post('/api/call/:roomId/turn', handleCallRoomTurn);
  app.post('/api/calls/:roomId/turn', handleCallRoomTurn);

  // MacroDroid Test Ring (authenticated HUD action)
  async function fireMacrodroidWebhook(baseUrl, { title, message, target_time_ist }) {
    const cleanUrl = String(baseUrl || '').trim();
    if (!cleanUrl || !cleanUrl.startsWith('http')) {
      throw new Error('MacroDroid Webhook URL is not configured.');
    }
    const separator = cleanUrl.includes('?') ? '&' : '?';
    const urlWithMsg = `${cleanUrl}${separator}msg=${encodeURIComponent(message || title)}`;
    const res = await fetch(urlWithMsg, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, message: message || title, target_time_ist }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`MacroDroid webhook returned HTTP ${res.status}`);
    }
    return res.status;
  }

  app.post('/api/reminders/test', requireAuth, async (req, res) => {
    try {
      const settings = await storageService.getSettings();
      const webhookUrl =
        typeof req.body?.webhookUrl === 'string' && req.body.webhookUrl.trim()
          ? req.body.webhookUrl.trim()
          : settings.macrodroidWebhookUrl;
      const nowIst = new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
      const status = await fireMacrodroidWebhook(webhookUrl, {
        title: 'ZEN Test Ring',
        message: 'Incoming call test from ZEN Core.',
        target_time_ist: nowIst,
      });
      return res.json({ ok: true, status });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'MacroDroid test failed.',
      });
    }
  });

  // GET / POST /api/cron/check-reminders — Authenticated via Authorization Bearer or ?secret=APP_SECRET
  async function handleCheckReminders(req, res) {
    try {
      const bearer = authService.extractBearerToken(req);
      const querySecret = typeof req.query?.secret === 'string' ? req.query.secret.trim() : '';
      const candidateSecret = bearer || querySecret;

      if (!candidateSecret || !(await authService.verifyPasscodeAsync(candidateSecret))) {
        return res.status(401).json({
          error: 'Unauthorized cron request. Provide Authorization: Bearer <APP_SECRET> or ?secret=<APP_SECRET>.',
        });
      }

      const claimed = await storageService.claimDueReminders();
      const settings = await storageService.getSettings();
      const webhookUrl = settings?.macrodroidWebhookUrl || '';

      const results = [];
      for (const rem of claimed) {
        const targetIst = new Date(rem.target_at).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });

        let webhookStatus = 'skipped_no_url';
        if (webhookUrl && webhookUrl.startsWith('http')) {
          try {
            const code = await fireMacrodroidWebhook(webhookUrl, {
              title: rem.title,
              message: rem.message || rem.title,
              target_time_ist: targetIst,
            });
            webhookStatus = `ok_${code}`;
          } catch (err) {
            webhookStatus = `err_${err instanceof Error ? err.message : 'failed'}`;
          }
        }

        let nextScheduled = null;
        if (rem.recurrence === 'daily' || rem.recurrence === 'weekdays') {
          nextScheduled = await storageService.scheduleNextRecurrence(rem).catch(() => null);
        }

        results.push({
          id: rem.id,
          title: rem.title,
          target_time_ist: targetIst,
          webhookStatus,
          nextScheduledId: nextScheduled?.id || null,
        });
      }

      return res.json({
        checkedAt: new Date().toISOString(),
        claimedCount: claimed.length,
        triggered: results,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to check reminders.',
      });
    }
  }

  app.get('/api/cron/check-reminders', handleCheckReminders);
  app.post('/api/cron/check-reminders', handleCheckReminders);

  // POST /api/cron/briefing — Protected by x-cron-secret header check against process.env.APP_SECRET
  app.post('/api/cron/briefing', async (req, res) => {
    try {
      const cronHeader = req.headers['x-cron-secret'];
      const providedSecret = Array.isArray(cronHeader) ? cronHeader[0] : cronHeader;

      if (!providedSecret || !(await authService.verifyPasscodeAsync(providedSecret))) {
        return res.status(401).json({
          error: 'Unauthorized cron request. Provide a valid x-cron-secret header.',
        });
      }

      const logEntry = await executeTool('get_briefing', {});
      if (logEntry.status === 'error') {
        return res.status(500).json({ error: logEntry.result.error });
      }

      return res.json({
        source: 'cron-briefing',
        briefing: logEntry.result,
        tool_log: logEntry,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate proactive briefing.',
      });
    }
  });

  return app;
}

const app = createApiApp();

// Allow direct standalone execution (`node server/index.js`) for local or container hosting
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  const PORT = Number(process.env.PORT) || 3000;
  const distDir = path.resolve(path.dirname(currentFile), '../dist');

  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ZEN Core API server listening on http://0.0.0.0:${PORT}`);
  });
}

export default app;