export const schema = `
CREATE TABLE IF NOT EXISTS departments (
  id text PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS employees (
  id text PRIMARY KEY, employee_no text NOT NULL UNIQUE, department_id text NOT NULL REFERENCES departments(id),
  name text NOT NULL, email text NOT NULL UNIQUE, hire_date date NOT NULL, retirement_date date,
  employment text NOT NULL, is_active boolean NOT NULL DEFAULT true,
  CHECK (retirement_date IS NULL OR retirement_date >= hire_date)
);
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY, employee_id text NOT NULL UNIQUE REFERENCES employees(id),
  email text NOT NULL UNIQUE, password_hash text NOT NULL, is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz
);
CREATE TABLE IF NOT EXISTS roles (role_code text PRIMARY KEY, role_name text NOT NULL);
INSERT INTO roles VALUES ('admin', '管理者'), ('employee', '社員') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS user_roles (
  user_id text NOT NULL REFERENCES users(id), role_code text NOT NULL REFERENCES roles(role_code),
  PRIMARY KEY (user_id, role_code)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE IF NOT EXISTS login_attempts (
  identity text PRIMARY KEY, first_at timestamptz NOT NULL, failures integer NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS work_rules (
  id text PRIMARY KEY, rule_code text NOT NULL UNIQUE, rule_type text NOT NULL CHECK (rule_type IN ('fixed','flex','shift')),
  name text NOT NULL, settings_json jsonb NOT NULL, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS employee_work_rules (
  id text PRIMARY KEY, employee_id text NOT NULL REFERENCES employees(id),
  work_rule_id text NOT NULL REFERENCES work_rules(id), valid_from date NOT NULL, valid_to date,
  assigned_by text REFERENCES users(id), UNIQUE (employee_id, valid_from),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS rule_assignment_idx ON employee_work_rules(employee_id, valid_from, valid_to);
CREATE TABLE IF NOT EXISTS holiday_calendar (
  holiday_date date PRIMARY KEY, name text NOT NULL,
  holiday_type text NOT NULL CHECK (holiday_type IN ('working','statutory','scheduled')),
  source text NOT NULL
);
CREATE TABLE IF NOT EXISTS shifts (
  employee_id text REFERENCES employees(id), work_date date NOT NULL,
  starts text NOT NULL, ends text NOT NULL, break_minutes integer NOT NULL CHECK (break_minutes >= 0),
  is_off boolean NOT NULL DEFAULT false, PRIMARY KEY (employee_id, work_date)
);
CREATE TABLE IF NOT EXISTS attendance_records (
  id text PRIMARY KEY, employee_id text NOT NULL REFERENCES employees(id),
  work_date date NOT NULL, clock_in_at timestamptz NOT NULL, clock_out_at timestamptz,
  source text NOT NULL, approved_by text REFERENCES users(id), approved_at timestamptz,
  UNIQUE (employee_id, work_date), CHECK (clock_out_at IS NULL OR clock_out_at > clock_in_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_one_open ON attendance_records(employee_id) WHERE clock_out_at IS NULL;
CREATE INDEX IF NOT EXISTS attendance_date_idx ON attendance_records(work_date, employee_id);
CREATE TABLE IF NOT EXISTS break_records (
  id text PRIMARY KEY, attendance_record_id text NOT NULL REFERENCES attendance_records(id),
  break_start_at timestamptz NOT NULL, break_end_at timestamptz,
  CHECK (break_end_at IS NULL OR break_end_at > break_start_at)
);
CREATE INDEX IF NOT EXISTS breaks_attendance_idx ON break_records(attendance_record_id, break_start_at);
CREATE UNIQUE INDEX IF NOT EXISTS break_one_open ON break_records(attendance_record_id) WHERE break_end_at IS NULL;
CREATE TABLE IF NOT EXISTS attendance_events (
  id text PRIMARY KEY, attendance_record_id text NOT NULL REFERENCES attendance_records(id),
  actor_user_id text NOT NULL REFERENCES users(id), kind text NOT NULL CHECK (kind IN ('in','out','break_start','break_end')),
  recorded_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS event_attendance_idx ON attendance_events(attendance_record_id, recorded_at);
CREATE TABLE IF NOT EXISTS attendance_adjustments (
  id text PRIMARY KEY, attendance_record_id text NOT NULL REFERENCES attendance_records(id),
  changed_by text NOT NULL REFERENCES users(id), old_values_json jsonb, new_values_json jsonb NOT NULL,
  reason text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS attendance_requests (
  id text PRIMARY KEY, employee_id text NOT NULL REFERENCES employees(id), work_date date NOT NULL,
  proposed jsonb NOT NULL, original jsonb, reason text NOT NULL, comment text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','returned')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_pending_idx ON attendance_requests(employee_id, work_date) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS weekly_reports (
  id text PRIMARY KEY, employee_id text NOT NULL REFERENCES employees(id), period_start date NOT NULL, period_end date NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','submitted','returned','confirmed')),
  activities text NOT NULL DEFAULT '', results text NOT NULL DEFAULT '', issues text NOT NULL DEFAULT '',
  next_week text NOT NULL DEFAULT '', submitted_at timestamptz, returned_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(), revision integer NOT NULL DEFAULT 1,
  UNIQUE (employee_id, period_start), CHECK (period_end = period_start + 6)
);
CREATE INDEX IF NOT EXISTS weekly_period_idx ON weekly_reports(period_start, employee_id);
CREATE TABLE IF NOT EXISTS weekly_report_tasks (
  weekly_report_id text REFERENCES weekly_reports(id), sort_order integer NOT NULL,
  project_name text NOT NULL, task_description text NOT NULL, result text NOT NULL,
  hours numeric(6,2) NOT NULL CHECK (hours BETWEEN 0 AND 168),
  PRIMARY KEY (weekly_report_id, sort_order)
);
CREATE TABLE IF NOT EXISTS approvals (
  id text PRIMARY KEY, target_type text NOT NULL, target_id text NOT NULL,
  approver_user_id text NOT NULL REFERENCES users(id), action text NOT NULL,
  comment text NOT NULL DEFAULT '', acted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approvals_target_idx ON approvals(target_type, target_id, acted_at DESC);
CREATE TABLE IF NOT EXISTS audit_logs (
  id text PRIMARY KEY, actor_user_id text REFERENCES users(id), action text NOT NULL, target_type text NOT NULL,
  target_id text NOT NULL, before_json jsonb, after_json jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_date_idx ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS audit_action_idx ON audit_logs(action, created_at DESC);
`;
