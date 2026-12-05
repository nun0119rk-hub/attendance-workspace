'use client';

import { useState, type FormEvent } from 'react';
import { CalendarDays, Check, ClipboardList, Clock3, Coffee, Download, FileSpreadsheet, History, Hourglass, PenLine, Plus, Search, Timer, Trash2 } from 'lucide-react';
import { dayStates, punchLabels, type Attendance, type CorrectionRequest, type DayRow, type Department, type Person, type Punch, type Settlement, type Times, type Totals } from '@/lib/model';
import { dateText, duration, localClock, localDate, localInput, shortDate, stampTime } from '@/lib/time';
import { useWorkspace, type ScreenParams } from './context';
import { api, Badge, Button, CardHead, DayBadge, Empty, Field, FieldError, HolidayBadge, IconButton, Loading, Modal, MonthPicker,
  PageHeading, Pager, PersonCell, Problem, saveDownload, Tabs, Tile, url, useData } from './ui';

interface DirectoryData { people: Person[]; departments: Department[] }
interface AttendanceData { rows: DayRow[]; count: number }
interface MonthData { month: string; person: Person; rows: DayRow[]; totals: Totals; settlements: Settlement[] }
interface DayDetailData {
  person: Person; attendance: Attendance | null; requests: CorrectionRequest[]; proxy: boolean;
  events: { event: Punch; actor: string; at: string }[];
  adjustments: { reason: string; before: Times | null; after: Times; actor: string; at: string }[];
}

function DownloadButtons({ type, params, compact = false }: { type: string; params: Record<string, string | number>; compact?: boolean }) {
  const app = useWorkspace();
  const [busy, setBusy] = useState('');
  async function request(format: 'csv' | 'xlsx') {
    setBusy(format);
    try { await saveDownload(url('export', { ...params, type, format })); }
    catch (error) { app.notify((error as Error).message, true); }
    finally { setBusy(''); }
  }
  return <div className={`button-pair ${compact ? 'button-compact' : ''}`}>
    <Button disabled={Boolean(busy)} icon={<Download size={16}/>} onClick={() => request('csv')}>CSV</Button>
    <Button disabled={Boolean(busy)} icon={<FileSpreadsheet size={16}/>} onClick={() => request('xlsx')}>Excel</Button>
  </div>;
}
export { DownloadButtons };

export function AttendanceView({ params }: { params: ScreenParams }) {
  const app = useWorkspace();
  const [tab, setTab] = useState<'records' | 'requests'>(params.tab === 'requests' ? 'requests' : 'records');
  const initial = { q: '', department: '', from: app.today, to: app.today, state: params.state || '' };
  const [values, setValues] = useState(initial);
  const [filters, setFilters] = useState(initial);
  const [page, setPage] = useState(1);
  const directory = useData<DirectoryData>(tab === 'records' ? url('directory') : '', app.version);
  const data = useData<AttendanceData>(tab === 'records' ? url('attendance', { ...filters, page }) : '', app.version);
  function search(event: FormEvent) {
    event.preventDefault();
    setFilters(values);
    setPage(1);
  }
  return <>
    <PageHeading title="勤怠一覧" subtitle="社員の打刻を確認し、勤怠の修正と承認を行います。"
      actions={tab === 'records' && <DownloadButtons type="attendance" params={filters}/>}/>
    <Tabs tabs={[[ 'records', '打刻・勤怠' ], ['requests', '修正申請']]} current={tab} select={setTab}/>
    {tab === 'requests' ? <Requests/> : <section className="card">
      <form className="filters" onSubmit={search}>
        <Field label="社員"><input value={values.q} placeholder="氏名・社員番号" onChange={event => setValues({ ...values, q: event.target.value })}/></Field>
        <Field label="部署"><select value={values.department} onChange={event => setValues({ ...values, department: event.target.value })}>
          <option value="">すべての部署</option>{directory?.data?.departments.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></Field>
        <Field label="開始日"><input required type="date" value={values.from} onChange={event => setValues({ ...values, from: event.target.value })}/></Field>
        <Field label="終了日"><input required type="date" value={values.to} onChange={event => setValues({ ...values, to: event.target.value })}/></Field>
        <Field label="状態"><select value={values.state} onChange={event => setValues({ ...values, state: event.target.value })}>
          <option value="">すべての状態</option><option value="attention">要確認</option><option value="missed">未打刻・打刻漏れ</option>
          <option value="punched">出勤済み</option>{Object.entries(dayStates).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></Field>
        <Button type="submit" variant="primary" icon={<Search size={16}/>}>検索</Button>
      </form>
      {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : data?.data ?
        <><AttendanceTable rows={data.data.rows} team/><Pager page={page} change={setPage} more={data.data.count > page * 25} count={data.data.count}/></> : <Loading/>}
    </section>}
  </>;
}

export function MonthlyView({ params }: { params: ScreenParams }) {
  const app = useWorkspace();
  const admin = app.person.role === 'admin';
  const [tab, setTab] = useState<'month' | 'requests'>(params.tab === 'requests' ? 'requests' : 'month');
  const [month, setMonth] = useState(app.today.slice(0,7));
  const [person, setPerson] = useState(app.person.id);
  const directory = useData<DirectoryData>(admin ? url('directory') : '', app.version);
  const data = useData<MonthData>(tab === 'month' ? url('month', { month, employee: person }) : '', app.version);
  const current = data?.data;
  return <>
    <PageHeading title="月間勤務表" subtitle="日ごとの打刻と、月間の勤務実績を確認できます。"
      actions={tab === 'month' && <DownloadButtons type="personal" params={{ month, employee: person }}/>}/>
    {!admin && <Tabs tabs={[[ 'month', '勤務表' ], ['requests', '修正申請']]} current={tab} select={setTab}/>}
    {tab === 'requests' && !admin ? <Requests/> : <>
      <div className="section-toolbar">
        <MonthPicker month={month} setMonth={setMonth}/>
        {admin && <select aria-label="社員" value={person} onChange={event => setPerson(event.target.value)}>
          {(directory?.data?.people || [app.person]).map(row => <option key={row.id} value={row.id}>{row.name}（{row.employeeNo}）</option>)}
        </select>}
      </div>
      {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : current ? <>
        <div className="metric-grid">
          <Tile title="勤務日数" value={current.totals.days} unit="日" icon={<CalendarDays size={19}/>}/>
          <Tile title="実働時間" value={duration(current.totals.workSeconds)} tone="teal" icon={<Timer size={19}/>}/>
          <Tile title="所定外" value={duration(current.totals.extraSeconds)} tone="violet" icon={<Hourglass size={19}/>}/>
          <Tile title="法定時間外" value={duration(current.totals.overtimeSeconds)} tone="amber" icon={<Clock3 size={19}/>}/>
        </div>
        <section className="card">
          <CardHead title={current.person.name + ' さんの勤務表'} subtitle={current.person.department + '・' + current.person.employeeNo}/>
          <div className="inline-totals">
            <span>深夜 <strong>{duration(current.totals.nightSeconds)}</strong></span>
            <span>法定休日労働 <strong>{duration(current.totals.statutorySeconds)}</strong></span>
            <span>未打刻・打刻漏れ <strong>{current.totals.missing} 件</strong></span>
          </div>
          <AttendanceTable rows={current.rows}/>
        </section>
        {current.settlements.length > 0 && <section className="card spaced-card"><CardHead title="フレックスタイム清算" subtitle="清算期間途中の集計には暫定値を表示します。"/>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>清算期間</th><th>勤務制度</th><th>対象実働</th><th>所定</th><th>過不足</th><th>法定枠</th><th>法定時間外</th></tr></thead>
            <tbody>{current.settlements.map(row => <tr key={row.start + row.name}>
              <td>{shortDate(row.start)}〜{shortDate(row.end)} {row.provisional && <Badge tone="amber">暫定</Badge>}</td><td>{row.name}</td>
              <td className="time-cell">{duration(row.actualSeconds)}</td><td className="time-cell">{duration(row.targetSeconds)}</td>
              <td className="time-cell">{duration(row.actualSeconds - row.targetSeconds)}</td><td className="time-cell">{duration(row.limitSeconds)}</td>
              <td className="time-cell">{duration(row.overtimeSeconds)}</td>
            </tr>)}</tbody></table></div>
        </section>}
      </> : <Loading/>}
    </>}
  </>;
}

function AttendanceTable({ rows, team = false }: { rows: DayRow[]; team?: boolean }) {
  const app = useWorkspace();
  if (!rows.length) return <Empty/>;
  return <div className="table-scroll"><table className="data-table attendance-table">
    <thead><tr><th>日付</th>{team ? <th>社員</th> : <th>休日区分</th>}<th>出勤</th><th>退勤</th><th>休憩</th><th>実働</th>
      {!team && <><th>所定外</th><th>法定時間外</th><th>深夜</th><th>休日労働</th></>}<th>状態</th><th>確認</th></tr></thead>
    <tbody>{rows.map(row => {
      const times = row.attendance?.times;
      const future = row.date > app.today;
      return <tr key={row.employeeId + row.date} className={row.kind !== 'working' && !times ? 'day-off-row' : ''}>
        <td className="day-cell">{shortDate(row.date)}{!team && row.planStart && <small>{row.planStart}〜{row.planEnd}</small>}</td>
        {team ? <td><PersonCell name={row.name} text={row.department}/></td> :
          <td><HolidayBadge kind={row.kind}/>{row.holiday && <small className="td-note">{row.holiday}</small>}</td>}
        <td className="time-cell">{stampTime(times?.in || null, row.date)}</td><td className="time-cell">{stampTime(times?.out || null, row.date)}</td>
        <td className="time-cell">{times ? duration(row.breakSeconds) : '—'}</td>
        <td className="time-cell time-strong">{times?.out ? duration(row.workSeconds) : '—'}</td>
        {!team && <><td className="time-cell">{duration(row.extraSeconds)}</td><td className="time-cell">{duration(row.overtimeSeconds)}</td>
          <td className="time-cell">{times?.out ? duration(row.nightSeconds) : '—'}</td><td className="time-cell">{times?.out ? duration(row.statutorySeconds) : '—'}</td></>}
        <td><DayBadge state={row.state}/>{row.flags.length > 0 && <small className="td-note flag-note">{row.flags.join('・')}</small>}</td>
        <td><Button variant="ghost" disabled={future} onClick={() => app.day(row.employeeId, row.date)}>詳細</Button></td>
      </tr>;
    })}</tbody></table></div>;
}

function Requests() {
  const app = useWorkspace();
  const [selected, setSelected] = useState<CorrectionRequest | null>(null);
  const [page, setPage] = useState(1);
  const state = useData<{ rows: CorrectionRequest[]; more: boolean }>(url('attendance/requests', { page }), app.version);
  return <section className="card">
    <CardHead title="勤怠の修正申請" subtitle={app.person.role === 'employee' ? '勤務表の日付詳細から修正を申請できます。' : '申請時の打刻内容と修正理由を確認できます。'}/>
    {state?.error ? <Problem error={state.error} retry={() => app.changed()}/> : !state?.data ? <Loading/> :
      !state.data.rows.length && page === 1 ? <Empty text="修正申請はありません。"/> : <><div className="table-scroll">
        <table className="data-table"><thead><tr><th>社員</th><th>対象日</th><th>修正理由</th><th>申請日時</th><th>状態</th><th>確認</th></tr></thead>
          <tbody>{state.data.rows.map(item => <tr key={item.id}>
            <td><PersonCell name={item.name}/></td><td>{shortDate(item.date)}</td><td className="wrap-cell">{item.reason}</td>
            <td>{shortDate(localDate(item.createdAt))} {localClock(item.createdAt)}</td><td><RequestBadge state={item.state}/></td>
            <td><Button variant="ghost" onClick={() => setSelected(item)}>詳細</Button></td>
          </tr>)}</tbody></table></div><Pager page={page} change={setPage} more={state.data.more}/></>}
    {selected && <RequestDialog row={selected} close={() => setSelected(null)}/>}
  </section>;
}

function RequestBadge({ state }: { state: CorrectionRequest['state'] }) {
  return <Badge tone={state === 'approved' ? 'teal' : state === 'returned' ? 'rose' : 'amber'}>
    {state === 'approved' ? '承認済み' : state === 'returned' ? '差戻し' : '確認待ち'}
  </Badge>;
}

function TimeSummary({ times, day }: { times: Times | null; day?: string }) {
  return <div className="time-summary">
    <div><span>出勤</span><strong>{stampTime(times?.in || null, day)}</strong></div>
    <div><span>退勤</span><strong>{stampTime(times?.out || null, day)}</strong></div>
    <div><span>休憩</span>{times?.breaks.length ? times.breaks.map((item,index) =>
      <strong key={index}>{stampTime(item.start, day)}〜{stampTime(item.end, day)}</strong>) : <strong>—</strong>}</div>
  </div>;
}

function RequestDialog({ row, close }: { row: CorrectionRequest; close: () => void }) {
  const app = useWorkspace();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function resolve(action: 'approved' | 'returned') {
    setBusy(true);
    setError('');
    try {
      await api('attendance/review', { id: row.id, comment, action });
      app.changed(action === 'approved' ? '修正申請を承認しました。' : '修正申請を差し戻しました。');
      close();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const canReview = app.person.role === 'admin' && row.state === 'pending';
  return <Modal title="修正申請の詳細" subtitle={row.name + '　' + dateText(row.date, true)} close={close} busy={busy}>
    <div className="detail-stack"><RequestBadge state={row.state}/><TimeSummary times={row.times} day={row.date}/>
      <div className="text-block"><h3>修正理由</h3><p>{row.reason}</p></div>
      {canReview && <Field label="コメント" hint="差戻しにはコメントが必要です。"><textarea value={comment} rows={3} maxLength={1500} onChange={event => setComment(event.target.value)}/></Field>}
      {row.comment && <div className="text-block"><h3>コメント</h3><p>{row.comment}</p></div>}
      <FieldError error={error}/>
      {canReview && <div className="dialog-actions"><Button variant="danger" disabled={busy} onClick={() => resolve('returned')}>差戻し</Button>
        <Button variant="primary" disabled={busy} icon={<Check size={17}/>} onClick={() => resolve('approved')}>承認する</Button></div>}
    </div>
  </Modal>;
}

export function DayDialog({ employeeId, day, close }: { employeeId: string; day: string; close: () => void }) {
  const app = useWorkspace();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = useData<DayDetailData>(url('attendance/detail', { employee: employeeId, date: day }), app.version);
  const current = state?.data;
  const admin = app.person.role === 'admin';
  async function act(path: string, body: unknown, message: string) {
    setBusy(true);
    setError('');
    try { await api(path, body); app.changed(message); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const open = current?.attendance && !current.attendance.times.out;
  const onBreak = Boolean(current?.attendance?.times.breaks.some(row => !row.end));
  const targets: Punch[] = open ? onBreak ? ['break_end'] : ['break_start','out'] : current?.attendance ? [] : day === app.today ? ['in'] : [];
  return <Modal title={edit ? admin ? '勤怠を修正' : '勤怠修正を申請' : '勤怠の詳細'}
    subtitle={(current?.person.name ? current.person.name + '　' : '') + dateText(day, true)} close={close} busy={busy}>
    {state?.error ? <Problem error={state.error} retry={() => app.changed()}/> : !current ? <Loading/> : edit ?
      <TimesForm day={day} current={current.attendance?.times || null} admin={admin} employeeId={employeeId} done={() => setEdit(false)} setParentBusy={setBusy}/> :
      <div className="detail-stack">
        <TimeSummary times={current.attendance?.times || null} day={day}/>
        {current.attendance?.approved && <Badge tone="teal">承認済み</Badge>}
        {current.events.length > 0 && <div className="text-block"><h3>打刻履歴</h3>
          <ul className="timeline-list">{current.events.map((item,index) => <li key={index}><Clock3 size={15}/>
            <span>{punchLabels[item.event]}　{stampTime(item.at, day)}　{item.actor}</span></li>)}</ul></div>}
        {current.adjustments.length > 0 && <div className="text-block"><h3>修正履歴</h3>
          {current.adjustments.map((item,index) => <details className="history-item" key={index}>
            <summary>{shortDate(localDate(item.at))} {localClock(item.at)}　{item.actor}</summary>
            <p>{item.reason}</p><div className="before-after"><div><small>変更前</small><TimeSummary times={item.before} day={day}/></div>
              <div><small>変更後</small><TimeSummary times={item.after} day={day}/></div></div>
          </details>)}</div>}
        {current.requests.length > 0 && <div className="text-block"><h3>この日の修正申請</h3>
          {current.requests.map(item => <div className="request-line" key={item.id}><RequestBadge state={item.state}/>
            <span>{item.comment || item.reason}</span></div>)}</div>}
        {admin && current.proxy && employeeId !== app.person.id && targets.length > 0 && <div className="detail-actions">
          {targets.map(event => <Button key={event} disabled={busy} onClick={() => act('punch', { employeeId, event, requestId: crypto.randomUUID() },
            '代理で' + punchLabels[event] + 'を記録しました。')}>代理{punchLabels[event]}</Button>)}</div>}
        <FieldError error={error}/>
        {day <= app.today && <div className="dialog-actions">
          <Button icon={<PenLine size={16}/>} disabled={busy || (!admin && current.requests.some(item => item.state === 'pending'))}
            onClick={() => { setError(''); setEdit(true); }}>{admin ? '勤怠を修正' : '修正を申請'}</Button>
          {admin && current.attendance?.times.out && !current.attendance.approved &&
            <Button variant="primary" icon={<Check size={18}/>} disabled={busy}
              onClick={() => act('attendance/approve', { employeeId, date: day }, '勤怠を承認しました。')}>承認する</Button>}
        </div>}
      </div>}
  </Modal>;
}

function TimesForm({ current, day, employeeId, admin, done, setParentBusy }: {
  current: Times | null; day: string; employeeId: string; admin: boolean; done: () => void; setParentBusy: (value: boolean) => void;
}) {
  const app = useWorkspace();
  const [times, setTimes] = useState({ in: localInput(current?.in || null), out: localInput(current?.out || null),
    breaks: current?.breaks.map(item => ({ start: localInput(item.start), end: localInput(item.end) })) || [] });
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setParentBusy(true); setError('');
    try {
      await api(admin ? 'attendance/adjust' : 'attendance/request', { employeeId, date: day, times, reason });
      app.changed(admin ? '勤怠を修正しました。' : '修正申請を提出しました。');
      done();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); setParentBusy(false); }
  }
  return <form className="detail-stack" onSubmit={save}>
    <div className="form-grid">
      <Field label="出勤日時（JST）"><input type="datetime-local" step="1" value={times.in} required onChange={event => setTimes({ ...times, in: event.target.value })}/></Field>
      <Field label="退勤日時（JST）"><input type="datetime-local" step="1" value={times.out} onChange={event => setTimes({ ...times, out: event.target.value })}/></Field>
    </div>
    <div className="line-heading"><h3><Coffee size={16}/>休憩</h3><Button variant="soft" icon={<Plus size={15}/>} disabled={times.breaks.length >= 40}
      onClick={() => setTimes({ ...times, breaks: [...times.breaks, { start: '', end: '' }] })}>追加</Button></div>
    {times.breaks.map((item, index) => <div className="break-fields" key={index}>
      <Field label={'開始 ' + (index + 1)}><input required type="datetime-local" step="1" value={item.start}
        onChange={event => setTimes({ ...times, breaks: times.breaks.map((row, i) => i === index ? { ...row, start: event.target.value } : row) })}/></Field>
      <Field label={'終了 ' + (index + 1)}><input type="datetime-local" step="1" value={item.end}
        onChange={event => setTimes({ ...times, breaks: times.breaks.map((row, i) => i === index ? { ...row, end: event.target.value } : row) })}/></Field>
      <IconButton label={'休憩 ' + (index + 1) + ' を削除'} onClick={() => setTimes({ ...times, breaks: times.breaks.filter((_, i) => i !== index) })}><Trash2 size={17}/></IconButton>
    </div>)}
    <Field label="修正理由"><textarea required value={reason} rows={3} maxLength={1500} onChange={event => setReason(event.target.value)}/></Field>
    <FieldError error={error}/>
    <div className="dialog-actions"><Button disabled={busy} onClick={done}>戻る</Button>
      <Button variant="primary" type="submit" disabled={busy} icon={admin ? <History size={16}/> : <ClipboardList size={16}/>}>
        {admin ? '修正を保存' : '申請を提出'}
      </Button></div>
  </form>;
}
