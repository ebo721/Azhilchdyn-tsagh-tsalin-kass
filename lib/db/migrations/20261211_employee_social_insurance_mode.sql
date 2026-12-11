ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS social_insurance_mode text NOT NULL DEFAULT 'prorated';
ALTER TABLE employee_salary_history
  ADD COLUMN IF NOT EXISTS social_insurance_mode text NOT NULL DEFAULT 'prorated';

ALTER TABLE employees DISABLE TRIGGER USER;
ALTER TABLE employee_salary_history DISABLE TRIGGER USER;

UPDATE employees
  SET social_insurance_mode = 'fixed'
  WHERE NOT payroll_tax_exempt
    AND social_insurance_salary > 0
    AND (social_insurance_salary = 792000 OR social_insurance_salary < base_salary);
UPDATE employee_salary_history
  SET social_insurance_mode = 'fixed'
  WHERE NOT payroll_tax_exempt
    AND social_insurance_salary > 0
    AND (social_insurance_salary = 792000 OR social_insurance_salary < base_salary);

ALTER TABLE employees ENABLE TRIGGER USER;
ALTER TABLE employee_salary_history ENABLE TRIGGER USER;
