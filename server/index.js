import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as storageService from './services/storageService.js';
import * as aiBrainService from './services/aiBrainService.js';
import { TOOL_SCHEMAS, executeTool } from './services/toolRegistry.js';
import * as authService from './services/authService.js';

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

  // POST /api/agent — Loads full database state (system + saved memories & tasks) on every turn
  app.post('/api/agent', requireAuth, async (req, res) => {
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

      // Fetch full live state from storageService (includes system/core memories, saved memories, and tasks)
      const currentState = await storageService.getState();

      const agentResult = await aiBrainService.processMessage({
        message: rawMessage.trim(),
        history: sanitizedHistory,
        state: currentState,
      });

      return res.json(agentResult);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Agent processing error.',
      });
    }
  });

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

  // Public Guest Call Room API (no operator auth — scoped strictly to roomId)
  app.get('/api/call/:roomId', async (req, res) => {
    try {
      const room = await storageService.getCallRoom(req.params.roomId);
      if (!room) {
        return res.status(404).json({ error: 'Call room not found.' });
      }
      if (room.status === 'expired' || room.status === 'completed') {
        return res.status(410).json({
          error:
            room.status === 'expired'
              ? 'This call room has expired.'
              : 'This call has already ended.',
          status: room.status,
          recipientName: room.recipientName,
        });
      }
      return res.json({
        recipientName: room.recipientName,
        status: room.status,
        initialGreeting: room.initialGreeting,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load call room.',
      });
    }
  });

  app.post('/api/call/:roomId/turn', async (req, res) => {
    try {
      const roomId = req.params.roomId;
      const room = await storageService.getCallRoom(roomId);
      if (!room) {
        return res.status(404).json({ error: 'Call room not found.' });
      }
      if (room.status !== 'active') {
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
  });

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