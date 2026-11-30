-- Expand only. Retain immutable identity snapshots after account deletion.
CREATE TABLE IF NOT EXISTS public.login_sessions (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL,
  username text NOT NULL,
  role text NOT NULL,
  token_version integer NOT NULL,
  ip text,
  device text NOT NULL,
  browser text NOT NULL,
  country text,
  city text,
  logged_in_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz
);
CREATE INDEX IF NOT EXISTS login_sessions_time_idx ON public.login_sessions (logged_in_at);
CREATE INDEX IF NOT EXISTS login_sessions_user_idx ON public.login_sessions (user_id);
