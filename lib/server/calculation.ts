import { ruleDefaults, type Assignment, type Attendance, type DayRow, type DayStatus, type Person, type RuleSettings,
  type Settlement, type Times, type Totals } from '../model';
import { addDays, addMonths, calendarDays, dateTime, eachDate, localClock, localDate, midnight, weekStart } from '../time';
import { attendance } from './attendance';
import { assignments, effectiveHoliday, holidays, plannedSeconds, shifts, workRules } from './config';
import type { Queryable } from './db';
import { eligible, people } from './people';

type Interval = [number, number];
const overlap = ([from, to]: Interval, [start, end]: Interval) => Math.max(0, Math.min(to, end) - Math.max(from, start));
const key = (employeeId: string, date: string) => employeeId + ':' + date;
const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
const floorSeconds = (ms: number) => Math.floor(ms / 1000);
export const emptyTotals = (): Totals => ({ days: 0, workSeconds: 0, extraSeconds: 0, overtimeSeconds: 0, nightSeconds: 0, statutorySeconds: 0, missing: 0 });

function intervals(times: Times): Interval[] {
  if (!times.out) return [];
  const continuous: Interval[] = [];
  let start = Date.parse(times.in);
  for (const pause of times.breaks) {
    if (!pause.end) return [];
    continuous.push([start, Date.parse(pause.start)]);
    start = Date.parse(pause.end);
  }
  continuous.push([start, Date.parse(times.out)]);
  return continuous;
}

function hours(record: Attendance | null, settings: RuleSettings, statutory: (day: string) => boolean) {
  if (!record) return { workSeconds: 0, breakSeconds: 0, nightSeconds: 0, statutorySeconds: 0 };
  const { times, date } = record;
  const breakMs = times.breaks.reduce((total, item) => total + (item.end ? Date.parse(item.end) - Date.parse(item.start) : 0), 0);
  const work = intervals(times);
  let workMs = 0;
  let nightMs = 0;
  let holidayMs = 0;
  for (const interval of work) {
    workMs += interval[1] - interval[0];
    for (const day of [date, addDays(date, 1)]) {
      if (statutory(day)) holidayMs += overlap(interval, [midnight(day), midnight(addDays(day, 1))]);
    }
    for (const day of [addDays(date, -1), date, addDays(date, 1)]) {
      const endDay = settings.nightEnd > settings.nightStart ? day : addDays(day, 1);
      nightMs += overlap(interval, [dateTime(day, settings.nightStart), dateTime(endDay, settings.nightEnd)]);
    }
  }
  return { workSeconds: floorSeconds(workMs), breakSeconds: floorSeconds(breakMs),
    nightSeconds: floorSeconds(nightMs), statutorySeconds: floorSeconds(holidayMs) };
}

function currentStatus(record: Attendance | null, date: string, today: string, expected: boolean, unscheduled: boolean, now: number): DayStatus {
  if (!record) {
    if (unscheduled) return 'unscheduled';
    return expected ? date > today ? 'planned' : 'missing' : 'off';
  }
  if (record.approved) return 'approved';
  if (record.times.out) return 'completed';
  if (now - Date.parse(record.times.in) > 86_400_000) return 'incomplete';
  return record.times.breaks.some(item => !item.end) ? 'break' : 'working';
}

function cycleStart(day: string, settings: RuleSettings) {
  const months = monthIndex(day) - monthIndex(settings.flexAnchor);
  let start = addMonths(settings.flexAnchor, Math.floor(months / settings.flexMonths) * settings.flexMonths);
  if (start > day) start = addMonths(start, -settings.flexMonths);
  return start;
}

interface FlexGroup {
  cycleStart: string;
  start: string;
  end: string;
  settings: RuleSettings;
  assignment: Assignment;
  work: Map<string, number>;
  planned: number;
}

function flexSettlement(group: FlexGroup, today: string) {
  const { settings, start, end, assignment, work } = group;
  const days = calendarDays(start, end) + 1;
  const cycleDays = calendarDays(group.cycleStart, addMonths(group.cycleStart, settings.flexMonths));
  const targetSeconds = settings.flexTarget ? Math.floor(settings.flexTarget * 60 * days / cycleDays) : group.planned;
  const actualSeconds = [...work.values()].reduce((total, value) => total + value, 0);
  const limitSeconds = Math.floor(settings.weeklyLimit * 60 * days / 7);
  const extraSeconds = Math.max(0, actualSeconds - targetSeconds);
  const due = new Map<string, { extra: number; overtime: number }>();
  let counted = 0;
  if (settings.flexMonths > 1) {
    for (let index = 0; index < settings.flexMonths; index++) {
      const first = [addMonths(group.cycleStart, index), start].sort().at(-1)!;
      const last = [addDays(addMonths(group.cycleStart, index + 1), -1), end].sort()[0];
      if (last < first) continue;
      const subperiodWork = eachDate(first, last).reduce((total, day) => total + (work.get(day) ?? 0), 0);
      const max = Math.floor(settings.flexSubperiodLimit * 60 * (calendarDays(first, last) + 1) / 7);
      const overtime = Math.max(0, subperiodWork - max);
      counted += overtime;
      due.set(last, { extra: 0, overtime });
    }
  }
  const finalOvertime = Math.max(0, actualSeconds - counted - limitSeconds);
  due.set(end, { extra: extraSeconds, overtime: (due.get(end)?.overtime || 0) + finalOvertime });
  const result: Settlement = { name: assignment.ruleName, start, end, actualSeconds, targetSeconds, limitSeconds, extraSeconds,
    overtimeSeconds: counted + finalOvertime, provisional: end >= today };
  return { result, due };
}

export interface EmployeeTotals {
  employeeId: string; employeeNo: string; name: string; department: string; departmentId: string;
  totals: Totals; settlements: Settlement[];
}

export async function calculatedAttendance(db: Queryable, start: string, end: string, ids: string[] | null) {
  const persons = await people(db, ids);
  const participants = persons.filter(person => eligible(person, start, end));
  const employeeIds = participants.map(person => person.id);
  if (!employeeIds.length) return { rows: [] as DayRow[], summaries: [] as EmployeeTotals[] };
  const calcStart = addDays(start, -94);
  const calcEnd = addDays(end, 94);
  const [records, allRules, allAssignments, daysOff, allShifts] = await Promise.all([
    attendance(db, employeeIds, calcStart, calcEnd), workRules(db), assignments(db, employeeIds, calcStart, calcEnd),
    holidays(db, calcStart, addDays(calcEnd, 1)), shifts(db, employeeIds, calcStart, addDays(calcEnd, 1)),
  ]);
  const rules = new Map(allRules.map(rule => [rule.id, rule]));
  const recordsByDay = new Map(records.map(row => [key(row.employeeId, row.date), row]));
  const shiftByDay = new Map(allShifts.map(row => [key(row.employeeId, row.date), row]));
  const calendar = new Map(daysOff.map(row => [row.date, row]));
  const now = Date.now();
  const today = localDate(now);
  const rows: DayRow[] = [];
  const summaries: EmployeeTotals[] = [];

  for (const person of participants) {
    const assignmentHistory = allAssignments.filter(item => item.employeeId === person.id);
    const assignedOn = (day: string) => assignmentHistory.find(item => item.start <= day && (!item.end || item.end >= day));
    const stateOn = (day: string) => {
      const assignment = assignedOn(day);
      const rule = assignment ? rules.get(assignment.ruleId) : undefined;
      const settings = rule?.settings || ruleDefaults;
      const shift = rule?.type === 'shift' ? shiftByDay.get(key(person.id, day)) : undefined;
      return { assignment, rule, settings, shift, ...effectiveHoliday(day, settings, calendar.get(day), shift) };
    };
    const totals = emptyTotals();
    const settlements: Settlement[] = [];
    const weeklyOrdinary = new Map<string, number>();
    const flex = new Map<string, FlexGroup>();
    const first = person.hireDate > calcStart ? person.hireDate : calcStart;
    const last = person.retirementDate && person.retirementDate < calcEnd ? person.retirementDate : calcEnd;

    for (const day of eachDate(first, last)) {
      const { rule, assignment, settings, shift, kind, holiday } = stateOn(day);
      const record = recordsByDay.get(key(person.id, day)) || null;
      const isShift = rule?.type === 'shift';
      const expected = isShift ? Boolean(shift && !shift.off) : kind === 'working';
      const plannedTime = expected ? isShift && shift ? plannedSeconds(shift.start, shift.end, shift.breakMinutes) : settings.plannedMinutes * 60 : 0;
      const planStart = expected ? isShift ? shift?.start || '' : rule?.type === 'fixed' ? settings.start : '' : '';
      const planEnd = expected ? isShift ? shift?.end || '' : rule?.type === 'fixed' ? settings.end : '' : '';
      const state = currentStatus(record, day, today, expected, isShift && !shift && kind === 'working', now);
      const measured = hours(record, settings, when => stateOn(when).kind === 'statutory');
      const ordinary = Math.max(0, measured.workSeconds - measured.statutorySeconds);
      const counted = Boolean(record?.times.out);
      let extraSeconds: number | null = null;
      let overtimeSeconds: number | null = null;
      if (rule && rule.type !== 'flex' && counted) {
        extraSeconds = Math.max(0, ordinary - plannedTime);
        const week = weekStart(day, settings.workWeekStart);
        const dailyOver = Math.max(0, ordinary - settings.dailyLimit * 60);
        const standard = ordinary - dailyOver;
        const previous = weeklyOrdinary.get(week) || 0;
        const limit = settings.weeklyLimit * 60;
        overtimeSeconds = dailyOver + Math.max(0, previous + standard - limit) - Math.max(0, previous - limit);
        weeklyOrdinary.set(week, previous + standard);
      }
      if (rule?.type === 'flex' && assignment) {
        const cycle = cycleStart(day, settings);
        const groupKey = assignment.id + ':' + cycle;
        let group = flex.get(groupKey);
        if (!group) {
          const cycleEnd = addDays(addMonths(cycle, settings.flexMonths), -1);
          group = { cycleStart: cycle, start: [cycle, assignment.start, person.hireDate].sort().at(-1)!,
            end: [cycleEnd, assignment.end ?? cycleEnd, person.retirementDate ?? cycleEnd].sort()[0], settings,
            assignment, work: new Map(), planned: 0 };
          flex.set(groupKey, group);
        }
        group.work.set(day, ordinary);
        group.planned += plannedTime;
      }
      if (day < start || day > end) continue;

      const flags: string[] = [];
      if (!rule && kind === 'working') flags.push('制度未設定');
      if (planStart && record && Date.parse(record.times.in) > dateTime(day, planStart)) flags.push('遅刻');
      if (planEnd && record?.times.out && Date.parse(record.times.out) < dateTime(planEnd > planStart ? day : addDays(day, 1), planEnd)) flags.push('早退');
      if (rule?.type === 'flex' && record && expected) {
        if (settings.coreStart && (localClock(record.times.in) > settings.coreStart
          || (record.times.out && Date.parse(record.times.out) < dateTime(day, settings.coreEnd)))) flags.push('コアタイム');
        if (settings.flexStart && (localClock(record.times.in) < settings.flexStart
          || (record.times.out && Date.parse(record.times.out) > dateTime(day, settings.flexEnd)))) flags.push('勤務可能時間帯外');
      }
      if (rule?.type === 'shift' && !shift && record) flags.push('予定外の勤務');
      if (record && !expected && kind !== 'working') flags.push('休日勤務');
      rows.push({ employeeId: person.id, employeeNo: person.employeeNo, name: person.name, department: person.department,
        departmentId: person.departmentId, date: day, kind, holiday, rule: rule?.name || '', type: rule?.type || null, planStart, planEnd,
        state, attendance: record, ...measured, extraSeconds, overtimeSeconds, flags });
      totals.workSeconds += measured.workSeconds;
      totals.nightSeconds += measured.nightSeconds;
      totals.statutorySeconds += measured.statutorySeconds;
      totals.extraSeconds += extraSeconds ?? 0;
      totals.overtimeSeconds += overtimeSeconds ?? 0;
      if (counted) totals.days++;
      if (state === 'missing' || state === 'incomplete') totals.missing++;
    }
    for (const group of flex.values()) {
      if (group.start > end || group.end < start) continue;
      const settlement = flexSettlement(group, today);
      settlements.push(settlement.result);
      for (const [day, amount] of settlement.due) {
        if (day < start || day > end) continue;
        totals.extraSeconds += amount.extra;
        totals.overtimeSeconds += amount.overtime;
      }
    }
    summaries.push({ employeeId: person.id, employeeNo: person.employeeNo, name: person.name, department: person.department,
      departmentId: person.departmentId, totals, settlements });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || a.employeeNo.localeCompare(b.employeeNo));
  return { rows, summaries };
}

export function departmentTotals(summaries: EmployeeTotals[]) {
  const totals = new Map<string, { name: string; employees: number; totals: Totals }>();
  for (const employee of summaries) {
    const entry = totals.get(employee.departmentId) || { name: employee.department, employees: 0, totals: emptyTotals() };
    entry.employees++;
    for (const field of Object.keys(entry.totals) as (keyof Totals)[]) entry.totals[field] += employee.totals[field];
    totals.set(employee.departmentId, entry);
  }
  return [...totals.values()].sort((a,b) => a.name.localeCompare(b.name, 'ja'));
}
