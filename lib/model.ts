export type Role = 'admin' | 'employee';
export type RuleType = 'fixed' | 'flex' | 'shift';
export type Punch = 'in' | 'break_start' | 'break_end' | 'out';
export type ReportStatus = 'draft' | 'submitted' | 'returned' | 'confirmed';
export type DayStatus = 'missing' | 'working' | 'break' | 'completed' | 'approved' | 'incomplete' | 'off' | 'planned' | 'unscheduled';
export type DayKind = 'working' | 'statutory' | 'scheduled';

export interface Person {
  id: string;
  employeeNo: string;
  name: string;
  email: string;
  departmentId: string;
  department: string;
  employment: string;
  hireDate: string;
  retirementDate: string | null;
  active: boolean;
  role: Role;
  userId?: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  active: boolean;
}

export interface RuleSettings {
  start: string;
  end: string;
  breakMinutes: number;
  plannedMinutes: number;
  statutoryWeekday: number;
  workWeekStart: number;
  dailyLimit: number;
  weeklyLimit: number;
  nightStart: string;
  nightEnd: string;
  flexAnchor: string;
  flexMonths: number;
  flexTarget: number;
  flexSubperiodLimit: number;
  flexStart: string;
  flexEnd: string;
  coreStart: string;
  coreEnd: string;
}

export interface WorkRule {
  id: string;
  code: string;
  name: string;
  type: RuleType;
  settings: RuleSettings;
  active: boolean;
}

export interface Assignment {
  id: string;
  employeeId: string;
  ruleId: string;
  start: string;
  end: string | null;
  ruleName: string;
  type: RuleType;
}

export interface Shift {
  employeeId: string;
  date: string;
  start: string;
  end: string;
  breakMinutes: number;
  off: boolean;
}

export interface Holiday {
  date: string;
  name: string;
  kind: DayKind;
  source: string;
}

export interface Organization {
  proxyPunch: boolean;
  reportWeekStart: number;
  deadlineDays: number;
  deadlineTime: string;
  resubmitDays: number;
}

export const organizationDefaults: Organization = {
  proxyPunch: false, reportWeekStart: 1, deadlineDays: 1, deadlineTime: '12:00', resubmitDays: 0,
};

export const ruleDefaults: RuleSettings = {
  start: '09:00', end: '18:00', breakMinutes: 60, plannedMinutes: 480,
  statutoryWeekday: -1, workWeekStart: 0, dailyLimit: 480, weeklyLimit: 2400,
  nightStart: '22:00', nightEnd: '05:00',
  flexAnchor: '2026-01-01', flexMonths: 1, flexTarget: 0, flexSubperiodLimit: 3000,
  flexStart: '', flexEnd: '', coreStart: '', coreEnd: '',
};

export interface BreakPeriod { start: string; end: string | null }
export interface Times { in: string; out: string | null; breaks: BreakPeriod[] }
export interface Attendance {
  id: string;
  employeeId: string;
  date: string;
  times: Times;
  approved: boolean;
}

export interface DayRow {
  employeeId: string;
  employeeNo: string;
  name: string;
  department: string;
  departmentId: string;
  date: string;
  kind: DayKind;
  holiday: string;
  rule: string;
  type: RuleType | null;
  planStart: string;
  planEnd: string;
  state: DayStatus;
  attendance: Attendance | null;
  breakSeconds: number;
  workSeconds: number;
  extraSeconds: number | null;
  overtimeSeconds: number | null;
  nightSeconds: number;
  statutorySeconds: number;
  flags: string[];
}

export interface Totals {
  days: number;
  workSeconds: number;
  extraSeconds: number;
  overtimeSeconds: number;
  nightSeconds: number;
  statutorySeconds: number;
  missing: number;
}

export interface Settlement {
  name: string;
  start: string;
  end: string;
  actualSeconds: number;
  targetSeconds: number;
  limitSeconds: number;
  extraSeconds: number;
  overtimeSeconds: number;
  provisional: boolean;
}

export interface TaskLine { project: string; task: string; result: string; hours: number }
export interface WeeklyReport {
  id: string;
  employeeId: string;
  start: string;
  end: string;
  status: ReportStatus;
  activities: string;
  results: string;
  issues: string;
  nextWeek: string;
  tasks: TaskLine[];
  submittedAt: string | null;
  returnedAt: string | null;
  updatedAt: string;
  revision: number;
}

export interface WeeklyRow {
  employeeId: string;
  employeeNo: string;
  name: string;
  department: string;
  departmentId: string;
  id: string | null;
  status: ReportStatus | 'none';
  end: string | null;
  submittedAt: string | null;
  taskHours: number;
}

export interface HistoryItem { actor: string; action: string; comment: string; at: string }
export interface CorrectionRequest {
  id: string;
  employeeId: string;
  name: string;
  date: string;
  times: Times;
  reason: string;
  state: 'pending' | 'approved' | 'returned';
  comment: string;
  createdAt: string;
}

export const dayStates: Record<DayStatus, string> = {
  missing: '未打刻', working: '勤務中', break: '休憩中', completed: '退勤済み',
  approved: '承認済み', incomplete: '打刻漏れ', off: '休日', planned: '勤務予定', unscheduled: '予定未登録',
};

export const reportStates: Record<ReportStatus | 'none', string> = {
  none: '未作成', draft: '下書き', submitted: '提出済み', returned: '差戻し', confirmed: '確認済み',
};

export const ruleTypes: Record<RuleType, string> = { fixed: '固定時間制', flex: 'フレックスタイム制', shift: 'シフト制' };
export const dayKinds: Record<DayKind, string> = { working: '出勤日', statutory: '法定休日', scheduled: '所定休日' };
export const punchLabels: Record<Punch, string> = { in: '出勤', break_start: '休憩開始', break_end: '休憩終了', out: '退勤' };
export const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
