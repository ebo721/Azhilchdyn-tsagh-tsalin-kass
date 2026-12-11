CREATE TABLE IF NOT EXISTS payroll_social_insurance_rates (
  id serial PRIMARY KEY,
  effective_date date NOT NULL UNIQUE,
  rate numeric(5, 4) NOT NULL CHECK (rate IN (0.1150, 0.1250, 0.1350, 0.1450)),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
