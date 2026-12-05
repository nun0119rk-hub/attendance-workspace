'use client';

import { useState } from 'react';
import { CalendarDays, Clock3, History, Search, Timer, Users } from 'lucide-react';
import type { Department, Totals } from '@/lib/model';
import { duration, localClock, localDate } from '@/lib/time';
import { useWorkspace } from './context';
import { Badge, Button, CardHead, Empty, Field, Loading, Modal, MonthPicker, PageHeading, Pager, PersonCell, Problem, Tabs, Tile, url, useData } from './ui';
import { DownloadButtons } from './time-views';

type SummaryRow = { employeeId: string; employeeNo: string; name: string; department: string; totals: Totals };
type SummaryData = { rows: SummaryRow[]; departments: { name: string; employees: number; totals: Totals }[] };

export function SummaryView() {
  const app = useWorkspace();
  const [month, setMonth] = useState(app.today.slice(0,7));
  const [department, setDepartment] = useState('');
  const [tab, setTab] = useState<'summary' | 'departments'>('summary');
  const directory = useData<{ departments: Department[] }>(url('directory'), app.version);
  const result = useData<SummaryData>(url('summary', { month, department }), app.version);
  const data = result?.data;
  const sum = (field: keyof Totals) => data?.rows.reduce((total, row) => total + row.totals[field], 0) || 0;
  return <>
    <PageHeading title="集計・出力" subtitle="月次の勤務実績を社員別・部署別に確認し、出力できます。"
      actions={<DownloadButtons type={tab} params={{ month, department }}/>}/>
    <div className="section-toolbar">
      <MonthPicker month={month} setMonth={setMonth}/>
      <select aria-label="部署" value={department} onChange={event => setDepartment(event.target.value)}><option value="">すべての部署</option>
        {directory?.data?.departments.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select>
    </div>
    {result?.error ? <Problem error={result.error} retry={() => app.changed()}/> : !data ? <Loading/> : <>
      <div className="metric-grid">
        <Tile title="対象社員" value={data.rows.length} unit="名" icon={<Users size={20}/>}/>
        <Tile title="勤務日数（延べ）" value={sum('days')} unit="日" tone="teal" icon={<CalendarDays size={20}/>}/>
        <Tile title="総実働時間" value={duration(sum('workSeconds'))} tone="violet" icon={<Timer size={20}/>}/>
        <Tile title="法定時間外" value={duration(sum('overtimeSeconds'))} tone="amber" icon={<Clock3 size={20}/>}/>
      </div>
      <Tabs tabs={[[ 'summary', '社員別' ], ['departments', '部署別']]} current={tab} select={setTab}/>
      <section className="card">
        <CardHead title={tab === 'summary' ? '社員別の月次集計' : '部署別の月次集計'}/>
        {!(tab === 'summary' ? data.rows : data.departments).length ? <Empty/> : <div className="table-scroll">
          <table className="data-table"><thead><tr><th>{tab === 'summary' ? '社員' : '部署'}</th><th>{tab === 'summary' ? '部署' : '対象人数'}</th>
            <th>勤務日数</th><th>実働</th><th>所定外</th><th>法定時間外</th><th>深夜</th><th>法定休日労働</th><th>未打刻・打刻漏れ</th></tr></thead>
            <tbody>{tab === 'summary' ? data.rows.map(row => <tr key={row.employeeId}>
              <td><PersonCell name={row.name} text={row.employeeNo}/></td><td>{row.department}</td><TotalsCells totals={row.totals}/></tr>) :
              data.departments.map(row => <tr key={row.name}><td><strong>{row.name}</strong></td><td>{row.employees}名</td><TotalsCells totals={row.totals}/></tr>)}</tbody>
          </table></div>}
      </section>
      <p className="section-note">フレックスタイム制の所定外は清算期間の最終日、法定時間外は対象の月区分・清算期間の最終日に計上します。期間中は暫定値です。</p>
    </>}
  </>;
}

function TotalsCells({ totals }: { totals: Totals }) {
  return <><td className="time-cell">{totals.days}</td><td className="time-cell time-strong">{duration(totals.workSeconds)}</td>
    <td className="time-cell">{duration(totals.extraSeconds)}</td><td className="time-cell">{duration(totals.overtimeSeconds)}</td>
    <td className="time-cell">{duration(totals.nightSeconds)}</td><td className="time-cell">{duration(totals.statutorySeconds)}</td>
    <td>{totals.missing > 0 ? <Badge tone="rose">{totals.missing} 件</Badge> : '0 件'}</td></>;
}

type AuditRow = { id: string; actor: string | null; action: string; target: string; type: string; at: string; before: unknown; after: unknown };
const eventLabels: Record<string, string> = {
  'login.success': 'ログイン', 'login.failed': 'ログイン失敗', logout: 'ログアウト', 'attendance.punch': '本人打刻',
  'attendance.proxy': '代理打刻', 'attendance.adjust': '勤怠修正', 'attendance.approve': '勤怠承認',
  'attendance.request': '修正申請', 'attendance.request.approved': '修正申請の承認', 'attendance.request.returned': '修正申請の差戻し',
  'weekly.save': '週報の下書き保存', 'weekly.submit': '週報提出', 'weekly.resubmit': '週報の再提出', 'weekly.confirmed': '週報確認',
  'weekly.returned': '週報差戻し', 'weekly.comment': '週報コメント', 'role.change': '権限変更', 'employee.create': '社員登録',
  'employee.update': '社員情報の更新', 'department.create': '部署登録', 'department.update': '部署更新', 'rule.create': '勤務制度登録',
  'rule.update': '勤務制度更新', 'assignment.create': '勤務制度割当', 'assignment.close': '制度割当の終了', 'shift.create': 'シフト登録',
  'shift.update': 'シフト更新', 'holiday.update': '休日設定', 'holiday.restore': '休日設定の初期化', 'settings.update': '運用設定の更新',
  'password.issue': '再設定コード発行', 'password.reset': 'パスワード再設定', 'password.change': 'パスワード変更',
  'export.attendance': '勤怠一覧出力', 'export.summary': '月次集計出力', 'export.departments': '部署別集計出力',
  'export.weekly': '週報一覧出力', 'export.personal': '月間勤務表出力',
};

export function AuditView() {
  const app = useWorkspace();
  const [values, setValues] = useState({ q: '', from: '', to: '', action: '' });
  const [filters, setFilters] = useState(values);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const result = useData<{ rows: AuditRow[]; more: boolean }>(url('audit', { ...filters, page }), app.version);
  return <><PageHeading title="監査ログ" subtitle="ログインや勤怠修正・承認、データ出力などの操作履歴を確認します。"/>
    <section className="card">
      <form className="filters" onSubmit={event => { event.preventDefault(); setFilters(values); setPage(1); }}>
        <Field label="操作者・対象"><input value={values.q} maxLength={100} placeholder="氏名・対象ID"
          onChange={event => setValues({ ...values, q: event.target.value })}/></Field>
        <Field label="操作種別"><select value={values.action} onChange={event => setValues({ ...values, action: event.target.value })}>
          <option value="">すべての操作</option><option value="login.">ログイン</option><option value="attendance.">勤怠</option>
          <option value="weekly.">週報</option><option value="role.">権限</option><option value="export.">出力</option><option value="shift.">シフト</option>
        </select></Field>
        <Field label="開始日"><input type="date" value={values.from} onChange={event => setValues({ ...values, from: event.target.value })}/></Field>
        <Field label="終了日"><input type="date" value={values.to} onChange={event => setValues({ ...values, to: event.target.value })}/></Field>
        <Button type="submit" variant="primary" icon={<Search size={16}/>}>検索</Button>
      </form>
      {result?.error ? <Problem error={result.error} retry={() => app.changed()}/> : !result?.data ? <Loading/> :
        !result.data.rows.length && page === 1 ? <Empty icon={<History size={23}/>} text="該当する操作履歴がありません。"/> :
          <><div className="table-scroll"><table className="data-table"><thead><tr><th>日時（JST）</th><th>操作者</th><th>操作</th><th>対象</th><th>確認</th></tr></thead><tbody>
            {result.data.rows.map(row => <tr key={row.id}><td className="time-cell">{localDate(row.at)} {localClock(row.at,true)}</td>
              <td>{row.actor || '不明'}</td><td><Badge tone={row.action.endsWith('failed') ? 'rose' : 'blue'}>{eventLabels[row.action] || row.action}</Badge></td>
              <td className="ellipsis-cell" title={row.target}>{row.target}</td>
              <td><Button variant="ghost" onClick={() => setSelected(row)}>詳細</Button></td>
            </tr>)}</tbody></table></div>
          <Pager page={page} change={setPage} more={result.data.more}/></>}
    </section>
    {selected && <Modal title={eventLabels[selected.action] || selected.action} subtitle={localDate(selected.at) + ' ' + localClock(selected.at, true) + '　' + (selected.actor || '不明')}
      close={() => setSelected(null)} wide>
      <div className="detail-stack"><div className="text-block"><h3>対象ID</h3><p>{selected.target}</p></div>
        <div className="before-after">{[[ '変更前', selected.before ], ['変更後', selected.after]].map(([label, value]) =>
          <div className="text-block" key={String(label)}><h3>{String(label)}</h3><pre>{value == null ? '—' : JSON.stringify(value,null,2)}</pre></div>)}</div>
      </div>
    </Modal>}
  </>;
}
