CREATE TABLE IF NOT EXISTS public_holidays (
  id text PRIMARY KEY,
  date date NOT NULL,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  office_rest boolean NOT NULL DEFAULT true,
  shift_rest boolean NOT NULL DEFAULT true,
  five_two_rest boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
