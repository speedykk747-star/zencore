-- ZEN Core — 001_zen_upgrade.sql
-- Categorized dense shorthand memory (`zen_memory`) + Cross-device task queue (`zen_tasks`)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Categorized Dense Shorthand Memory
CREATE TABLE IF NOT EXISTS zen_memory (
  category TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed concise shorthand rows
INSERT INTO zen_memory (category, content, version)
VALUES
  ('identity', 'user=K; assistant=ZEN; tone=calm,sharp,concise; tz=Asia/Kolkata(IST)', 1),
  ('hardware', 'primary=Windows_PC; mobile=Android; audio=mic+tts_handsfree', 1),
  ('tech_stack', 'fe=React19+Vite8+Tailwind4+TS; be=Express+Vercel; db=Supabase_PG; ai=Gemini+Groq', 1),
  ('preferences', 'ui=monochrome_black_grey_hud; voice=en-GB-RyanNeural; reply=short_spoken_plaintext', 1),
  ('constraints', 'zero_cost_stack; no_prose_memory_dumps; strict_dual_channel_speech_only', 1),
  ('projects.zen', 'personal_ai_hud; features=voice_clap_wake,guest_call_rooms,macrodroid_reminders,dual_channel_memory', 1)
ON CONFLICT (category) DO NOTHING;

-- 2. Cross-Device Task Queue (`zen_tasks`)
CREATE TABLE IF NOT EXISTS zen_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_device TEXT NOT NULL CHECK (target_device IN ('windows', 'cloud')),
  action TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_zen_tasks_status_device
  ON zen_tasks (status, target_device, created_at ASC);

-- Enable Supabase Realtime publication on zen_tasks
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'zen_tasks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE zen_tasks;
  END IF;
EXCEPTION
  WHEN OTHERS THEN NULL;
END $$;
