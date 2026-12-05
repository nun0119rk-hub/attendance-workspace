'use client';

import { useState } from 'react';
import { Check, ClipboardList, FileText, MessageSquare, Plus, Save, Search, Send, Trash2 } from 'lucide-react';
import { reportStates, type Department, type HistoryItem, type Organization, type TaskLine, type WeeklyReport, type WeeklyRow } from '@/lib/model';
import { addDays, dateText, localClock, localDate, shortDate, weekStart } from '@/lib/time';
import { useWorkspace, type ScreenParams } from './context';
import { api, Button, CardHead, Empty, Field, FieldError, IconButton, Loading, Modal, PageHeading, PersonCell, Problem, ReportBadge,
  Tabs, url, useData, WeekPicker } from './ui';
import { DownloadButtons } from './time-views';

interface ReportData { report: WeeklyReport | null; history: HistoryItem[] }
interface OwnData extends ReportData { start: string; org: Organization; periods: { start: string; end: string; status: WeeklyReport['status'] }[] }
interface TeamData { start: string; org: Organization; rows: WeeklyRow[] }
const sections = [['activities', '業務内容'], ['results', '作業実績・成果'], ['issues', '課題・相談事項'], ['nextWeek', '来週の予定']] as const;
const emptyTask = (): TaskLine => ({ project: '', task: '', result: '', hours: 0 });

export function WeeklyView({ params }: { params: ScreenParams }) {
  const app = useWorkspace();
  const admin = app.person.role === 'admin';
  const [tab, setTab] = useState<'team' | 'own'>(admin && params.tab !== 'own' ? 'team' : 'own');
  return <>
    <PageHeading title="週報" subtitle={admin ? '週ごとの提出状況を確認し、自分の週報を作成できます。' : '業務の実績と来週の予定を記録し、週報を提出します。'}/>
    {admin && <Tabs tabs={[[ 'team', 'チームの週報' ], ['own', '自分の週報']]} current={tab} select={setTab}/>}
    {tab === 'team' ? <Team initialState={params.state || ''}/> : <Own/>}
  </>;
}

function Own() {
  const app = useWorkspace();
  const [week, setWeek] = useState('');
  const data = useData<OwnData>(url('weekly', { week }), app.version);
  const current = data?.data;
  const start = current?.start || week || weekStart(app.today);
  const now = weekStart(app.today, current?.org.reportWeekStart);
  return <>
    <div className="section-toolbar">
      <WeekPicker start={start} setStart={setWeek} nextDisabled={start >= now}/>
      {current?.periods.length ? <select aria-label="作成済みの週報" value={current.periods.some(item => item.start === start) ? start : ''}
        onChange={event => setWeek(event.target.value)}>
        <option value="">作成済みの週報を選択</option>{current.periods.map(item =>
          <option key={item.start} value={item.start}>{dateText(item.start, true)}　{reportStates[item.status]}</option>)}
      </select> : null}
    </div>
    {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : !current ? <Loading/> :
      <ReportEditor data={current} key={start + ':' + (current.report?.revision ?? 0)}/>}
  </>;
}

function ReportEditor({ data }: { data: OwnData }) {
  const app = useWorkspace();
  const report = data.report;
  const end = report?.end || addDays(data.start, 6);
  const editable = !report || report.status === 'draft' || report.status === 'returned';
  const [text, setText] = useState({ activities: report?.activities || '', results: report?.results || '', issues: report?.issues || '', nextWeek: report?.nextWeek || '' });
  const [tasks, setTasks] = useState<TaskLine[]>(report?.tasks.length ? report.tasks : [emptyTask()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const deadline = addDays(end, data.org.deadlineDays);
  const returned = report?.status === 'returned';
  const resubmitBy = returned && data.org.resubmitDays > 0 && report.returnedAt ?
    addDays(localDate(report.returnedAt), data.org.resubmitDays) : null;
  async function save(submit: boolean) {
    setBusy(true); setError('');
    try {
      await api('weekly/save', { ...text, start: data.start, revision: report?.revision || 0, tasks, submit });
      app.changed(submit ? (returned ? '週報を再提出しました。' : '週報を提出しました。') : '下書きを保存しました。');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="card report-editor">
    <CardHead title="自分の週報" icon={<ClipboardList size={20}/>}
      subtitle={(resubmitBy ? '再提出期限 ' + dateText(resubmitBy) : '提出期限 ' + dateText(deadline)) + ' ' + data.org.deadlineTime}
      action={<ReportBadge status={report?.status || 'none'}/>}/>
    <div className="card-body detail-stack">
      {editable ? <form className="detail-stack" onSubmit={event => { event.preventDefault(); void save(true); }}>
        <div className="form-grid report-fields">{sections.map(([key, name]) =>
          <Field label={name} key={key}><textarea rows={4} maxLength={6000}
            value={text[key]} onChange={event => setText({ ...text, [key]: event.target.value })}/></Field>)}</div>
        <div className="line-heading"><h3>作業明細</h3><Button variant="soft" icon={<Plus size={16}/>} disabled={tasks.length >= 40}
          onClick={() => setTasks([...tasks, emptyTask()])}>明細を追加</Button></div>
        {tasks.map((line, index) => <div className="task-line" key={index}>
          <Field label="プロジェクト"><input maxLength={150} value={line.project}
            onChange={event => setTasks(tasks.map((item,i) => i === index ? { ...item, project: event.target.value } : item))}/></Field>
          <Field label="作業内容"><input maxLength={300} value={line.task}
            onChange={event => setTasks(tasks.map((item,i) => i === index ? { ...item, task: event.target.value } : item))}/></Field>
          <Field label="成果"><input maxLength={300} value={line.result}
            onChange={event => setTasks(tasks.map((item,i) => i === index ? { ...item, result: event.target.value } : item))}/></Field>
          <Field label="作業時間（h）"><input type="number" min="0" max="168" step="0.01" value={line.hours || ''}
            onChange={event => setTasks(tasks.map((item,i) => i === index ? { ...item, hours: Number(event.target.value) } : item))}/></Field>
          <IconButton label={'明細 ' + (index + 1) + ' を削除'} onClick={() => setTasks(tasks.filter((_,i) => i !== index))}><Trash2 size={17}/></IconButton>
        </div>)}
        <div className="inline-totals">作業時間合計 <strong>{taskSum(tasks)} h</strong></div>
        <FieldError error={error}/>
        <div className="dialog-actions"><Button disabled={busy} icon={<Save size={17}/>} onClick={() => save(false)}>下書き保存</Button>
          <Button type="submit" variant="primary" disabled={busy} icon={<Send size={17}/>}>{returned ? '週報を再提出' : '週報を提出'}</Button></div>
      </form> : report && <ReportContent report={report}/>}
      <ReportHistory history={data.history}/>
    </div>
  </section>;
}

function Team({ initialState }: { initialState: string }) {
  const app = useWorkspace();
  const [week, setWeek] = useState('');
  const initial = { q: '', department: '', state: initialState };
  const [values, setValues] = useState(initial);
  const [filters, setFilters] = useState(initial);
  const [selected, setSelected] = useState<WeeklyRow | null>(null);
  const directory = useData<{ departments: Department[] }>(url('directory'), app.version);
  const data = useData<TeamData>(url('weekly/team', { week, ...filters }), app.version);
  const current = data?.data;
  const start = current?.start || week || weekStart(app.today);
  return <>
    <div className="section-toolbar split-toolbar">
      <WeekPicker start={start} setStart={setWeek} nextDisabled={start >= weekStart(app.today, current?.org.reportWeekStart)}/>
      <DownloadButtons type="weekly" params={{ week: start, ...filters }}/>
    </div>
    <section className="card">
      <form className="filters filters-small" onSubmit={event => { event.preventDefault(); setFilters(values); }}>
        <Field label="社員"><input value={values.q} placeholder="氏名・社員番号" onChange={event => setValues({ ...values, q: event.target.value })}/></Field>
        <Field label="部署"><select value={values.department} onChange={event => setValues({ ...values, department: event.target.value })}>
          <option value="">すべての部署</option>{directory?.data?.departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></Field>
        <Field label="状態"><select value={values.state} onChange={event => setValues({ ...values, state: event.target.value })}>
          <option value="">すべての状態</option><option value="unsubmitted">未提出</option>
          {Object.entries(reportStates).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select></Field>
        <Button type="submit" variant="primary" icon={<Search size={16}/>}>検索</Button>
      </form>
      {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : !current ? <Loading/> :
        !current.rows.length ? <Empty text="該当する週報がありません。"/> : <div className="table-scroll">
          <table className="data-table"><thead><tr><th>社員</th><th>部署</th><th>提出状態</th><th>提出日時</th><th>作業時間</th><th>確認</th></tr></thead>
            <tbody>{current.rows.map(row => <tr key={row.employeeId}>
              <td><PersonCell name={row.name} text={row.employeeNo}/></td><td>{row.department}</td>
              <td><ReportBadge status={row.status}/></td><td>{row.submittedAt ? shortDate(localDate(row.submittedAt)) + ' ' + localClock(row.submittedAt) : '—'}</td>
              <td className="time-cell">{row.id ? row.taskHours + ' h' : '—'}</td><td>
                <Button variant="ghost" disabled={!row.id} onClick={() => setSelected(row)}>詳細</Button></td>
            </tr>)}</tbody></table></div>}
    </section>
    {selected && <Review selected={selected} close={() => setSelected(null)}/>}
  </>;
}

function taskSum(tasks: TaskLine[]) {
  return Math.round(tasks.reduce((total, item) => total + item.hours, 0) * 100) / 100;
}

function ReportContent({ report }: { report: WeeklyReport }) {
  return <>
    <div className="form-grid report-fields read-report">{sections.map(([field, name]) =>
      <div className="text-block" key={field}><h3>{name}</h3><p>{report[field] || '—'}</p></div>)}</div>
    <div className="text-block"><h3>作業明細</h3>{!report.tasks.length ? <p>—</p> :
      <div className="table-scroll inset-table"><table className="data-table"><thead><tr><th>プロジェクト</th><th>作業内容</th><th>成果</th><th>時間</th></tr></thead>
        <tbody>{report.tasks.map((item,index) => <tr key={index}><td className="wrap-cell">{item.project}</td><td className="wrap-cell">{item.task}</td>
          <td className="wrap-cell">{item.result || '—'}</td><td>{item.hours} h</td></tr>)}</tbody></table></div>}
    </div>
  </>;
}

const historyLabels: Record<string, string> = { submitted: '提出', confirmed: '確認', returned: '差戻し', comment: 'コメント' };
function ReportHistory({ history }: { history: HistoryItem[] }) {
  if (!history.length) return null;
  return <div className="text-block"><h3><MessageSquare size={17}/>提出・確認履歴</h3>
    <div className="comment-list">{history.map((row,index) =>
      <div key={index}><strong>{row.actor}　{historyLabels[row.action] || row.action}</strong>
        <small>{shortDate(localDate(row.at))} {localClock(row.at)}</small>{row.comment && <p>{row.comment}</p>}</div>)}</div>
  </div>;
}

function Review({ selected, close }: { selected: WeeklyRow; close: () => void }) {
  const app = useWorkspace();
  const data = useData<ReportData>(url('weekly/detail', { id: selected.id }), app.version);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const report = data?.data?.report;
  async function act(action: 'confirmed' | 'returned' | 'comment') {
    if (!report) return;
    setBusy(true); setError('');
    try {
      await api('weekly/review', { id: report.id, revision: report.revision, action, comment });
      app.changed(action === 'confirmed' ? '週報を確認済みにしました。' : action === 'returned' ? '週報を差し戻しました。' : 'コメントを登録しました。');
      close();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title="週報の詳細" subtitle={selected.name + '　' + selected.department} wide close={close} busy={busy}>
    {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : !report ? <Loading/> :
      <div className="detail-stack">
        <div className="line-heading"><h3>{shortDate(report.start)}〜{shortDate(report.end)}</h3><ReportBadge status={report.status}/></div>
        <ReportContent report={report}/><ReportHistory history={data.data?.history || []}/>
        {report.status !== 'draft' && <Field label="コメント" hint="差戻しにはコメントが必要です。">
          <textarea rows={3} maxLength={3000} value={comment} onChange={event => setComment(event.target.value)}/>
        </Field>}
        <FieldError error={error}/>
        {report.status !== 'draft' && <div className="dialog-actions">
          <Button disabled={busy || !comment.trim()} icon={<MessageSquare size={16}/>} onClick={() => act('comment')}>コメントを追加</Button>
          {report.status === 'submitted' && <><Button variant="danger" disabled={busy} onClick={() => act('returned')}>差戻し</Button>
            <Button variant="primary" disabled={busy} icon={<Check size={17}/>} onClick={() => act('confirmed')}>確認済みにする</Button></>}
        </div>}
      </div>}
  </Modal>;
}
