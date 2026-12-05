import writeExcelFile from 'write-excel-file/node';
import { duration, localClock, localDate, stampTime } from '../time';
import { dayKinds, dayStates, reportStates, type DayRow, type WeeklyRow } from '../model';
import { departmentTotals, type EmployeeTotals } from './calculation';

type Cell = string | number;
export type ExportData = { name: string; columns: string[]; rows: Cell[][] };

export function attendanceSheet(rows: DayRow[]): ExportData {
  return {
    name: '勤怠一覧',
    columns: ['日付', '社員番号', '氏名', '部署', '勤務制度', '休日区分', '休日名', '状態', '出勤', '退勤', '休憩', '実働', '所定外', '法定時間外', '深夜', '法定休日労働', '確認項目'],
    rows: rows.map(row => [row.date, row.employeeNo, row.name, row.department, row.rule, dayKinds[row.kind], row.holiday,
      dayStates[row.state], stampTime(row.attendance?.times.in ?? null, row.date), stampTime(row.attendance?.times.out ?? null, row.date),
      row.attendance ? duration(row.breakSeconds) : '—', row.attendance?.times.out ? duration(row.workSeconds) : '—',
      duration(row.extraSeconds), duration(row.overtimeSeconds), row.attendance?.times.out ? duration(row.nightSeconds) : '—',
      row.attendance?.times.out ? duration(row.statutorySeconds) : '—', row.flags.join('・')]),
  };
}

export function summarySheet(summary: EmployeeTotals[]): ExportData {
  return {
    name: '月次集計',
    columns: ['社員番号', '氏名', '部署', '勤務日数', '実働', '所定外', '法定時間外', '深夜', '法定休日労働', '未打刻・打刻漏れ'],
    rows: summary.map(({ employeeNo, name, department, totals }) => [employeeNo, name, department, totals.days, duration(totals.workSeconds),
      duration(totals.extraSeconds), duration(totals.overtimeSeconds), duration(totals.nightSeconds), duration(totals.statutorySeconds), totals.missing]),
  };
}

export function departmentSheet(summary: EmployeeTotals[]): ExportData {
  return {
    name: '部署別集計',
    columns: ['部署', '対象者数', '勤務日数', '実働', '所定外', '法定時間外', '深夜', '法定休日労働', '未打刻・打刻漏れ'],
    rows: departmentTotals(summary).map(({ name, employees, totals }) => [name, employees, totals.days, duration(totals.workSeconds),
      duration(totals.extraSeconds), duration(totals.overtimeSeconds), duration(totals.nightSeconds), duration(totals.statutorySeconds), totals.missing]),
  };
}

export function weeklySheet(rows: WeeklyRow[], start: string): ExportData {
  return {
    name: '週報一覧',
    columns: ['週開始日', '週終了日', '社員番号', '氏名', '部署', '提出状態', '提出日時（JST）', '明細の作業時間（時間）'],
    rows: rows.map(row => [start, row.end || '', row.employeeNo, row.name, row.department, reportStates[row.status],
      row.submittedAt ? localDate(row.submittedAt) + ' ' + localClock(row.submittedAt) : '', row.taskHours]),
  };
}

function csvCell(cell: Cell) {
  if (typeof cell === 'number') return String(cell);
  const guarded = /^\s*[=+\-@]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
  return '"' + guarded.replaceAll('"', '""') + '"';
}

export async function download(data: ExportData, format: 'csv' | 'xlsx', suffix: string) {
  const filename = data.name + '_' + suffix + '.' + format;
  const headers = {
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
    'Cache-Control': 'no-store',
  };
  if (format === 'csv') {
    const text = [data.columns, ...data.rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    return new Response('\ufeff' + text + '\r\n', { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8' } });
  }
  const headings = data.columns.map(value => ({ value, fontWeight: 'bold' as const, color: '#ffffff', backgroundColor: '#243b76' }));
  const file = await writeExcelFile([headings, ...data.rows], {
    sheet: data.name,
    stickyRowsCount: 1,
    columns: data.columns.map(title => ({ width: Math.max(14, title.length * 2 + 4) })),
  }).toBuffer();
  return new Response(new Uint8Array(file), {
    headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  });
}
