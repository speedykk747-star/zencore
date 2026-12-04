-- ZEN Core — Global Supabase Schema Migration
-- Run this in your Supabase SQL Editor to provision all persistent tables.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Global Settings (synced across Desktop & Android)
CREATE TABLE IF NOT EXISTS zen_settings (
  id text PRIMARY KEY DEFAULT 'default',
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Global Persistent Memories
CREATE TABLE IF NOT EXISTS zen_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL DEFAULT 'general',
  content text NOT NULL,
  importance int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_zen_memories_created_at ON zen_memories (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_zen_memories_importance ON zen_memories (importance DESC, created_at DESC);

-- 3. Guest Call Rooms (with full messages[] transcript & real-time status)
CREATE TABLE IF NOT EXISTS zen_call_rooms (
  room_id text PRIMARY KEY,
  recipient_name text,
  recipient_email text,
  purpose text,
  status text NOT NULL DEFAULT 'ringing',
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary text,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_zen_call_rooms_updated_at ON zen_call_rooms (updated_at DESC);

-- Enable Supabase Realtime for zen_call_rooms so the main HUD receives instant call updates
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'zen_call_rooms'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE zen_call_rooms;
  END IF;
EXCEPTION
  WHEN OTHERS THEN NULL;
END $$;

-- 4. Persistent Tasks Queue
CREATE TABLE IF NOT EXISTS tasks (
  id text PRIMARY KEY,
  title text NOT NULL,
  priority text NOT NULL DEFAULT 'medium',
  due_date text,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Scheduled Reminders & MacroDroid Alarms
CREATE TABLE IF NOT EXISTS reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  message text,
  target_at timestamptz NOT NULL,
  dispatch_at timestamptz NOT NULL,
  recurrence text NOT NULL DEFAULT 'none',
  status text NOT NULL DEFAULT 'pending',
  triggered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reminders_pending_dispatch
  ON reminders (status, dispatch_at ASC)
  WHERE status = 'pending';
