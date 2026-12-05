'use client';

import { useEffect, useRef, useState } from 'react';
import { BriefcaseBusiness, CalendarDays, CircleCheck, ClipboardList, Clock3, Coffee, FileClock, FileText, Hourglass,
  ListChecks, LogIn, LogOut, PencilLine, Play, Timer, Users } from 'lucide-react';
import type { Attendance, DayRow, Punch, Totals, WeeklyRow } from '@/lib/model';
import { punchLabels } from '@/lib/model';
import { addDays, dateText, duration, localClock, localDate, shortDate, stampTime } from '@/lib/time';
import { useWorkspace } from './context';
import { api, Button, CardHead, ClientError, DayBadge, Empty, Loading, PageHeading, PersonCell, Problem, ReportBadge, Tile, url, useData } from './ui';

interface DashboardData {
  date: string;
  now: string;
  week: string;
  days: DayRow[];
  weekly: WeeklyRow[];
  open: Attendance | null;
  ownDays: DayRow[];
  ownReport: WeeklyRow | null;
  totals: Totals;
  pending: number;
}

export function Dashboard() {
  const app = useWorkspace();
  const admin = app.person.role === 'admin';
  const state = useData<DashboardData>(url('dashboard'), app.version);
  return <>
    <PageHeading title="ダッシュボード" subtitle={dateText(state?.data?.date || app.today, true)} actions={admin ?
      <Button icon={<FileText size={17}/>} onClick={() => app.go('summary')}>集計・出力</Button> :
      <Button icon={<CalendarDays size={17}/>} onClick={() => app.go('month')}>月間勤務表</Button>}/>
    {state?.error ? <Problem error={state.error} retry={() => app.changed()}/> : state?.data ? <>
      <PunchCard data={state.data}/>
      {admin ? <AdminDashboard data={state.data}/> : <PersonalDashboard data={state.data}/>}
    </> : <Loading/>}
  </>;
}

const primaryPunch: Record<Punch, string> = { in: '出勤する', break_start: '休憩開始', break_end: '休憩終了', out: '退勤する' };

function PunchCard({ data }: { data: DashboardData }) {
  const app = useWorkspace();
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ event: Punch; key: string } | undefined>(undefined);
  const [now, setNow] = useState(() => Date.parse(data.now));
  useEffect(() => {
    const difference = Date.parse(data.now) - Date.now();
    const timer = window.setInterval(() => setNow(Date.now() + difference), 300);
    return () => window.clearInterval(timer);
  }, [data.now]);
  const today = data.days.find(item => item.employeeId === app.person.id);
  const record = data.open || today?.attendance;
  const times = record?.times;
  const onBreak = Boolean(times?.breaks.some(item => !item.end));
  const done = Boolean(times?.out);
  const stale = Boolean(data.open && now - Date.parse(data.open.times.in) > 86_400_000);
  const breakSeconds = times?.breaks.reduce((total, value) => total + (value.end ? (Date.parse(value.end) - Date.parse(value.start)) / 1000 : 0), 0) ?? 0;
  const status = stale ? '勤怠の確認が必要' : done ? '退勤済み' : onBreak ? '休憩中' : times ? '勤務中' : '未出勤';
  async function press(event: Punch) {
    setBusy(true);
    if (attempt.current?.event !== event) attempt.current = { event, key: crypto.randomUUID() };
    try {
      const result = await api<{ at: string }>('punch', { event, requestId: attempt.current.key });
      attempt.current = undefined;
      app.changed(punchLabels[event] + 'を ' + localClock(result.at, true) + ' に記録しました。');
    } catch (error) {
      if (error instanceof ClientError && error.status < 500) attempt.current = undefined;
      app.notify(error instanceof ClientError ? error.message : '打刻を確認できませんでした。同じ操作をもう一度お試しください。', true);
      app.changed();
    }
    finally { setBusy(false); }
  }
  const clock = localClock(now, true);
  return <section className="punch-card" aria-label="本日の打刻">
    <div className="punch-main">
      <div className="punch-title"><Clock3 size={18}/><h2>本日の打刻</h2><span className="hero-status"><i className={onBreak ? 'hero-amber' : times && !done ? 'hero-green' : ''}/>{status}</span></div>
      <div className="punch-clock"><time>{clock.slice(0,5)}<span>{clock.slice(5)}</span></time><span className="punch-zone">JST</span></div>
      <div className="punch-actions">
        {!times && <Button variant="hero" icon={<LogIn size={18}/>} disabled={busy || !app.person.active || app.person.hireDate > data.date} onClick={() => press('in')}>{primaryPunch.in}</Button>}
        {times && !done && !stale && <>
          <Button variant={onBreak ? 'hero' : 'ghost'} icon={onBreak ? <Play size={17}/> : <Coffee size={18}/>} disabled={busy}
            onClick={() => press(onBreak ? 'break_end' : 'break_start')}>{primaryPunch[onBreak ? 'break_end' : 'break_start']}</Button>
          <Button variant="hero" icon={<LogOut size={18}/>} disabled={busy || onBreak} onClick={() => press('out')}>{primaryPunch.out}</Button>
        </>}
        {(done || stale) && <Button variant="ghost" icon={<ListChecks size={18}/>} onClick={() => app.day(app.person.id, record?.date || data.date)}>打刻を確認</Button>}
        {record && record.date < data.date && <span className="hero-note">{shortDate(record.date)}から継続中</span>}
      </div>
    </div>
    <div className="punch-record">
      <div className="punch-record-item"><span><LogIn size={17}/>出勤</span><strong>{stampTime(times?.in || null, record?.date)}</strong></div>
      <div className="punch-record-item"><span><Coffee size={17}/>休憩</span><strong>{times && breakSeconds ? duration(breakSeconds) : '—'}</strong></div>
      <div className="punch-record-item"><span><LogOut size={17}/>退勤</span><strong>{stampTime(times?.out || null, record?.date)}</strong></div>
    </div>
  </section>;
}

function AdminDashboard({ data }: { data: DashboardData }) {
  const app = useWorkspace();
  const checkedIn = data.days.filter(row => row.attendance).length;
  const missing = data.days.filter(row => ['missing','incomplete'].includes(row.state)).length;
  const submitted = data.weekly.filter(row => row.status === 'submitted').length;
  const dayPreview = data.days.slice(0,6);
  return <>
    <div className="metric-grid">
      <Tile title="出勤済み" value={checkedIn} unit="名" note={data.days.length + '名中'} icon={<Users size={20}/>} action={() => app.go('attendance', { state: 'punched' })}/>
      <Tile title="未打刻・打刻漏れ" value={missing} unit="名" note="本日" tone="rose" icon={<Clock3 size={20}/>}
        action={() => app.go('attendance', { state: 'missed' })}/>
      <Tile title="週報の確認待ち" value={submitted} unit="件" note="今週" tone="violet" icon={<ClipboardList size={20}/>}
        action={() => app.go('weekly', { tab: 'team', state: 'submitted' })}/>
      <Tile title="勤怠修正の申請" value={data.pending} unit="件" note="確認待ち" tone="amber" icon={<PencilLine size={19}/>}
        action={() => app.go('attendance', { tab: 'requests' })}/>
    </div>
    <div className="dashboard-columns">
      <section className="card today-card">
        <CardHead title="本日の出勤状況" icon={<Users size={19}/>} action={<Button variant="ghost" onClick={() => app.go('attendance')}>勤怠一覧</Button>}/>
        {dayPreview.length ? <div className="table-scroll">
          <table className="data-table dashboard-table"><thead><tr><th>社員</th><th>出勤</th><th>退勤</th><th>状態</th></tr></thead>
            <tbody>{dayPreview.map(row => <tr key={row.employeeId}>
              <td><button type="button" className="person-link" onClick={() => app.day(row.employeeId, row.date)}>
                <PersonCell name={row.name} text={row.department}/></button></td>
              <td className="time-cell">{stampTime(row.attendance?.times.in || null, row.date)}</td>
              <td className="time-cell">{stampTime(row.attendance?.times.out || null, row.date)}</td>
              <td><DayBadge state={row.state}/></td>
            </tr>)}</tbody>
          </table></div> : <Empty text="対象の社員がいません。"/>}
      </section>
      <WeeklyRing data={data}/>
    </div>
  </>;
}

function WeeklyRing({ data }: { data: DashboardData }) {
  const app = useWorkspace();
  const counts = [
    { label: '確認済み', count: data.weekly.filter(item => item.status === 'confirmed').length, color: '#2857d8', state: 'confirmed' },
    { label: '提出済み', count: data.weekly.filter(item => item.status === 'submitted').length, color: '#7899ff', state: 'submitted' },
    { label: '差戻し', count: data.weekly.filter(item => item.status === 'returned').length, color: '#efae4f', state: 'returned' },
  ];
  const submitted = counts[0].count + counts[1].count;
  counts.push({ label: '未提出', count: data.weekly.length - submitted - counts[2].count, color: '#e7ecf6', state: 'unsubmitted' });
  let through = 0;
  const stops = counts.filter(item => item.count > 0).map(item => {
    const from = through;
    through += item.count * 100 / data.weekly.length;
    return `${item.color} ${from}% ${through}%`;
  });
  return <section className="card weekly-ring-card">
    <CardHead title="週報の提出状況" subtitle={shortDate(data.week) + '〜' + shortDate(addDays(data.week, 6))} icon={<ClipboardList size={19}/>}/>
    <div className="ring-area"><div className="ring" style={stops.length ? { background: 'conic-gradient(' + stops.join(',') + ')' } : {}} role="img"
      aria-label={submitted + '名が提出済み、対象' + data.weekly.length + '名'}>
      <div><strong>{submitted}<small> / {data.weekly.length}</small></strong><span>提出済み</span></div></div></div>
    <div className="ring-legend">{counts.map(item => <button type="button" key={item.state} onClick={() => app.go('weekly', { tab: 'team', state: item.state })}>
      <span><i style={{ backgroundColor: item.color }}/>{item.label}</span><strong>{item.count}<small>名</small></strong>
    </button>)}</div>
    <div className="ring-footer"><Button onClick={() => app.go('weekly', { tab: 'team' })}>週報一覧</Button></div>
  </section>;
}

function PersonalDashboard({ data }: { data: DashboardData }) {
  const app = useWorkspace();
  const rows = new Map(data.ownDays.map(row => [row.date, row]));
  const days = Array.from({ length: 7 }, (_, i) => addDays(data.date, i - 6));
  return <>
    <div className="metric-grid">
      <Tile title="今月の勤務日数" value={data.totals.days} unit="日" icon={<BriefcaseBusiness size={20}/>} action={() => app.go('month')}/>
      <Tile title="今月の実働時間" value={duration(data.totals.workSeconds)} icon={<Timer size={20}/>} tone="teal" action={() => app.go('month')}/>
      <Tile title="今月の所定外" value={duration(data.totals.extraSeconds)} icon={<Hourglass size={20}/>} tone="violet" action={() => app.go('month')}/>
      <Tile title="勤怠修正の申請" value={data.pending} unit="件" note="確認待ち" tone="amber" icon={<PencilLine size={19}/>} action={() => app.go('month', { tab: 'requests' })}/>
    </div>
    <div className="dashboard-columns">
      <section className="card"><CardHead title="直近7日間の実働" icon={<Timer size={19}/>} action={<Button variant="ghost" onClick={() => app.go('month')}>勤務表</Button>}/>
        <div className="work-chart">
          {days.map(day => {
            const row = rows.get(day);
            const seconds = row?.workSeconds || 0;
            return <button key={day} type="button" disabled={!row} onClick={() => app.day(app.person.id, day)}
              aria-label={shortDate(day) + ' ' + duration(seconds, false)} className="work-bar">
              <strong>{seconds ? duration(seconds) : '—'}</strong><span className="bar-track"><i style={{ height: Math.min(100, seconds / 360) + '%' }}/></span>
              <small>{day.slice(5).replace('-', '/')}</small>
            </button>;
          })}
        </div>
      </section>
      <section className="card"><CardHead title="今週の週報" subtitle={shortDate(data.week) + '〜' + shortDate(addDays(data.week, 6))} icon={<FileClock size={19}/>}/>
        <div className="personal-week">
          <span className="personal-week-icon tone-violet">{data.ownReport?.status === 'confirmed' ? <CircleCheck size={28}/> : <ClipboardList size={28}/>}</span>
          <ReportBadge status={data.ownReport?.status || 'none'}/>
          {data.ownReport?.submittedAt && <p>提出日時 {dateText(localDate(data.ownReport.submittedAt))} {localClock(data.ownReport.submittedAt)}</p>}
          <Button variant="primary" icon={<FileText size={16}/>} onClick={() => app.go('weekly')}>週報を開く</Button>
        </div>
      </section>
    </div>
  </>;
}
