-- DESTRUCTIVE ROLLBACK: drops social_insurance_mode from employees and employee_salary_history.
ALTER TABLE employee_salary_history DROP COLUMN IF EXISTS social_insurance_mode;
ALTER TABLE employees DROP COLUMN IF EXISTS social_insurance_mode;
