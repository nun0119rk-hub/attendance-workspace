'use client';

import { useState } from 'react';
import { CalendarDays, Clock3, Copy, Plus, RotateCcw, Save } from 'lucide-react';
import { dayKinds, ruleDefaults, ruleTypes, weekdays, type Assignment, type DayKind, type Holiday, type Organization, type RuleType, type Shift, type WorkRule } from '@/lib/model';
import { addDays, dayOfWeek, duration, eachDate, monthEnd, shortDate } from '@/lib/time';
import { useWorkspace } from './context';
import { FormDialog, numberOf, valueOf, type DirectoryData } from './admin-directory';
import { api, Badge, Button, CardHead, Empty, Field, FieldError, HolidayBadge, Loading, Modal,
  MonthPicker, PageHeading, PersonCell, Problem, Tabs, url, useData } from './ui';

interface RuleData { rules: WorkRule[]; assignments: Assignment[]; shifts: Shift[] }
type RuleTab = 'rules' | 'assignments' | 'shifts';
type ConfigDialog = { kind: 'rule'; row?: WorkRule; copy?: boolean } | { kind: 'assign' } | { kind: 'shift'; row?: Shift };

export function RulesView() {
  const app = useWorkspace();
  const [tab, setTab] = useState<RuleTab>('rules');
  const [month, setMonth] = useState(app.today.slice(0,7));
  const [employeeId, setEmployee] = useState('');
  const [dialog, setDialog] = useState<ConfigDialog | null>(null);
  const data = useData<RuleData>(url('rules', { month }), app.version);
  const directory = useData<DirectoryData>(url('directory'), app.version);
  const people = directory?.data?.people || [];
  const byId = new Map(people.map(row => [row.id, row]));
  const ruled = data?.data;
  const active = ruled?.rules.filter(row => row.active) || [];
  const assignments = ruled?.assignments.filter(row => !employeeId || row.employeeId === employeeId) || [];
  const shifts = ruled?.shifts.filter(row => !employeeId || row.employeeId === employeeId) || [];
  const addText = { rules: '勤務制度を追加', assignments: '社員に割り当て', shifts: 'シフトを登録' }[tab];
  return <>
    <PageHeading title="勤務制度・シフト" subtitle="固定・フレックス・シフトの設定と適用期間を管理します。" actions={
      <Button variant="primary" icon={<Plus size={17}/>} disabled={!ruled || (tab !== 'rules' && (!people.length || !active.length))}
        onClick={() => setDialog({ kind: tab === 'rules' ? 'rule' : tab === 'assignments' ? 'assign' : 'shift' })}>{addText}</Button>}/>
    <Tabs tabs={[[ 'rules', '勤務制度' ], ['assignments', '割当履歴'], ['shifts', 'シフト予定']]} current={tab} select={value => { setTab(value); setEmployee(''); }}/>
    {tab !== 'rules' && <div className="section-toolbar">
      {tab === 'shifts' && <MonthPicker month={month} setMonth={setMonth}/>}
      <select aria-label="社員の絞り込み" value={employeeId} onChange={event => setEmployee(event.target.value)}>
        <option value="">すべての社員</option>{people.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </div>}
    {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : !ruled ? <Loading/> :
      <section className="card">
        {tab === 'rules' && (ruled.rules.length ? <div className="table-scroll">
          <table className="data-table"><thead><tr><th>勤務制度</th><th>種類</th><th>設定</th><th>状態</th><th>操作</th></tr></thead>
            <tbody>{ruled.rules.map(row => <tr key={row.id}>
              <td><strong>{row.name}</strong><small className="td-note">{row.code}</small></td><td><Badge tone="blue">{ruleTypes[row.type]}</Badge></td>
              <td>{row.type === 'fixed' ? row.settings.start + '〜' + row.settings.end + '／休憩 ' + row.settings.breakMinutes + '分' :
                row.type === 'flex' ? '清算 ' + row.settings.flexMonths + 'か月／標準 ' + duration(row.settings.plannedMinutes * 60) : '日別にシフトを登録'}</td>
              <td><Badge tone={row.active ? 'teal' : 'slate'}>{row.active ? '利用中' : '停止中'}</Badge></td>
              <td><div className="table-actions"><Button variant="ghost" onClick={() => setDialog({ kind: 'rule', row })}>編集</Button>
                <Button variant="ghost" icon={<Copy size={15}/>} onClick={() => setDialog({ kind: 'rule', row, copy: true })}>複製</Button></div></td>
            </tr>)}</tbody></table></div> : <Empty text="勤務制度を追加してください。"/>)}
        {tab === 'assignments' && (assignments.length ? <div className="table-scroll">
          <table className="data-table"><thead><tr><th>社員</th><th>勤務制度</th><th>適用開始日</th><th>適用終了日</th></tr></thead>
            <tbody>{assignments.map(row => <tr key={row.id}><td><PersonCell name={byId.get(row.employeeId)?.name || row.employeeId}
              text={byId.get(row.employeeId)?.department}/></td><td>{row.ruleName}</td><td>{row.start}</td><td>{row.end || '継続'}</td></tr>)}</tbody></table>
        </div> : <Empty text="勤務制度の割当がありません。"/>)}
        {tab === 'shifts' && (shifts.length ? <div className="table-scroll">
          <table className="data-table"><thead><tr><th>日付</th><th>社員</th><th>開始</th><th>終了</th><th>休憩</th><th>状態</th><th>操作</th></tr></thead>
            <tbody>{shifts.map(row => <tr key={row.employeeId + row.date}><td>{shortDate(row.date)}</td>
              <td><PersonCell name={byId.get(row.employeeId)?.name || row.employeeId} text={byId.get(row.employeeId)?.department}/></td>
              <td>{row.off ? '—' : row.start}</td><td>{row.off ? '—' : row.end + (row.end < row.start ? '（翌日）' : '')}</td>
              <td>{row.off ? '—' : row.breakMinutes + '分'}</td><td><Badge tone={row.off ? 'slate' : 'blue'}>{row.off ? 'シフト休' : '勤務予定'}</Badge></td>
              <td><Button variant="ghost" onClick={() => setDialog({ kind: 'shift', row })}>編集</Button></td>
            </tr>)}</tbody></table></div> : <Empty text="対象月のシフト予定がありません。"/>)}
      </section>}
    {dialog?.kind === 'rule' && <RuleDialog row={dialog.row} copy={dialog.copy} close={() => setDialog(null)}/>}
    {dialog?.kind === 'assign' && <AssignmentDialog people={people} rules={active} close={() => setDialog(null)}/>}
    {dialog?.kind === 'shift' && <ShiftDialog row={dialog.row} people={people} close={() => setDialog(null)}/>}
  </>;
}

function WeekdayOptions({ none = false }: { none?: boolean }) {
  return <>{none && <option value="-1">日付ごとに休日カレンダーで設定</option>}
    {weekdays.map((name, index) => <option value={index} key={name}>{name}曜日</option>)}</>;
}

function RuleDialog({ row, copy, close }: { row?: WorkRule; copy?: boolean; close: () => void }) {
  const [type, setType] = useState<RuleType>(row?.type || 'fixed');
  const existing = row && !copy;
  const settings = { ...ruleDefaults, ...row?.settings };
  const clocks = (data: FormData, names: string[]) => Object.fromEntries(names.map(name => [name, valueOf(data,name)]));
  const minutes = (data: FormData, names: string[]) => Object.fromEntries(names.map(name => [name, numberOf(data,name)]));
  return <FormDialog title={existing ? '勤務制度を編集' : '勤務制度を追加'} close={close} wide path="rule/save" message="勤務制度を保存しました。"
    payload={data => ({ id: existing ? row.id : undefined, code: valueOf(data,'code'), name: valueOf(data,'name'), type,
      active: valueOf(data,'active') === 'true', settings: {
        ...clocks(data, ['start','end','nightStart','nightEnd','flexAnchor','flexStart','flexEnd','coreStart','coreEnd']),
        ...minutes(data, ['breakMinutes','plannedMinutes','statutoryWeekday','workWeekStart','dailyLimit','weeklyLimit','flexMonths','flexTarget','flexSubperiodLimit']),
      } })}>
    <div className="form-grid">
      <Field label="制度コード"><input name="code" required maxLength={24} defaultValue={existing ? row.code : ''}/></Field>
      <Field label="勤務制度名"><input name="name" required maxLength={100} defaultValue={copy ? row?.name + ' 改定' : row?.name || ''}/></Field>
      <Field label="種類"><select value={type} disabled={Boolean(existing)} onChange={event => setType(event.target.value as RuleType)}>
        {Object.entries(ruleTypes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      <Field label="状態"><select name="active" defaultValue={existing && !row.active ? 'false' : 'true'}>
        <option value="true">利用中</option><option value="false">停止中</option></select></Field>
    </div>
    {existing ? <p className="muted">計算条件を変更する場合は制度を複製し、新しい適用開始日で社員に割り当てます。</p> : <>
      {type === 'fixed' && <div className="form-grid">
        <Field label="所定始業"><input name="start" type="time" required defaultValue={settings.start}/></Field>
        <Field label="所定終業"><input name="end" type="time" required defaultValue={settings.end}/></Field>
        <Field label="所定休憩（分）"><input name="breakMinutes" type="number" min="0" max="1439" required defaultValue={settings.breakMinutes}/></Field>
      </div>}
      {type === 'flex' && <div className="form-grid">
        <Field label="清算期間（月）"><select name="flexMonths" defaultValue={settings.flexMonths}>
          {[1,2,3].map(value => <option key={value} value={value}>{value}か月</option>)}</select></Field>
        <Field label="清算期間の起算日" hint="月の1日〜28日"><input name="flexAnchor" type="date" required defaultValue={settings.flexAnchor}/></Field>
        <Field label="1日の標準時間（分）"><input name="plannedMinutes" type="number" min="1" max="1440" required defaultValue={settings.plannedMinutes}/></Field>
        <Field label="清算期間の所定総時間（分）" hint="0は勤務日数×標準時間"><input name="flexTarget" type="number" min="0" max="132480" required defaultValue={settings.flexTarget}/></Field>
        <Field label="フレキシブルタイム開始"><input name="flexStart" type="time" defaultValue={settings.flexStart}/></Field>
        <Field label="フレキシブルタイム終了"><input name="flexEnd" type="time" defaultValue={settings.flexEnd}/></Field>
        <Field label="コアタイム開始"><input name="coreStart" type="time" defaultValue={settings.coreStart}/></Field>
        <Field label="コアタイム終了"><input name="coreEnd" type="time" defaultValue={settings.coreEnd}/></Field>
        <Field label="月区分の週換算上限（分）" hint="清算期間が1か月を超える場合"><input name="flexSubperiodLimit" type="number" min="1" max="10080"
          defaultValue={settings.flexSubperiodLimit} required/></Field>
      </div>}
      <div className="admin-divider"><h3>時間外・休日の計算設定</h3></div>
      <div className="form-grid">
        <Field label="法定休日の曜日"><select name="statutoryWeekday" defaultValue={settings.statutoryWeekday}><WeekdayOptions none/></select></Field>
        <Field label="週の起算曜日"><select name="workWeekStart" defaultValue={settings.workWeekStart}><WeekdayOptions/></select></Field>
        <Field label="1日の基準上限（分）"><input name="dailyLimit" type="number" min="1" max="1440" defaultValue={settings.dailyLimit} required/></Field>
        <Field label="1週の基準上限（分）"><input name="weeklyLimit" type="number" min="1" max="10080" defaultValue={settings.weeklyLimit} required/></Field>
        <Field label="深夜帯の開始"><input name="nightStart" type="time" required defaultValue={settings.nightStart}/></Field>
        <Field label="深夜帯の終了"><input name="nightEnd" type="time" required defaultValue={settings.nightEnd}/></Field>
      </div>
    </>}
  </FormDialog>;
}

function AssignmentDialog({ people, rules, close }: { people: DirectoryData['people']; rules: WorkRule[]; close: () => void }) {
  const app = useWorkspace();
  return <FormDialog title="勤務制度の割当" close={close} path="rule/assign" message="勤務制度を割り当てました。"
    payload={data => ({ employeeId: valueOf(data,'employeeId'), ruleId: valueOf(data,'ruleId'), start: valueOf(data,'start'), end: valueOf(data,'end') })}>
    <div className="form-grid">
      <Field label="社員"><select name="employeeId" required><option value="">選択してください</option>
        {people.map(row => <option key={row.id} value={row.id}>{row.name}（{row.employeeNo}）</option>)}</select></Field>
      <Field label="勤務制度"><select name="ruleId" required><option value="">選択してください</option>
        {rules.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
      <Field label="適用開始日"><input name="start" type="date" required defaultValue={app.today}/></Field>
      <Field label="適用終了日"><input name="end" type="date"/></Field>
    </div>
    <p className="muted">終了日のない前の割当は、新しい適用開始日の前日で終了します。</p>
  </FormDialog>;
}

function ShiftDialog({ row, people, close }: { row?: Shift; people: DirectoryData['people']; close: () => void }) {
  const app = useWorkspace();
  const [off, setOff] = useState(row?.off || false);
  return <FormDialog title={row ? 'シフトを編集' : 'シフトを登録'} close={close} path="shift/save" message="シフトを保存しました。"
    payload={data => ({ employeeId: row?.employeeId || valueOf(data,'employeeId'), date: row?.date || valueOf(data,'date'),
      off, start: valueOf(data,'start'), end: valueOf(data,'end'), breakMinutes: numberOf(data,'breakMinutes') })}>
    <div className="form-grid">
      <Field label="社員"><select name="employeeId" required disabled={Boolean(row)} defaultValue={row?.employeeId || ''}><option value="">選択してください</option>
        {people.map(item => <option key={item.id} value={item.id}>{item.name}（{item.employeeNo}）</option>)}</select></Field>
      <Field label="日付"><input name="date" type="date" required disabled={Boolean(row)} defaultValue={row?.date || app.today}/></Field>
      <Field label="予定区分"><select value={off ? 'off' : 'on'} onChange={event => setOff(event.target.value === 'off')}>
        <option value="on">勤務予定</option><option value="off">シフト休</option></select></Field>
    </div>
    {!off && <div className="form-grid">
      <Field label="開始時刻"><input name="start" type="time" required defaultValue={row && !row.off ? row.start : '09:00'}/></Field>
      <Field label="終了時刻" hint="開始より前の時刻は翌日"><input name="end" type="time" required defaultValue={row && !row.off ? row.end : '18:00'}/></Field>
      <Field label="予定休憩（分）"><input name="breakMinutes" type="number" min="0" max="1439" required defaultValue={row && !row.off ? row.breakMinutes : 60}/></Field>
    </div>}
  </FormDialog>;
}

export function CalendarView() {
  const app = useWorkspace();
  const [month, setMonth] = useState(app.today.slice(0,7));
  const [selected, setSelected] = useState<string | null>(null);
  const data = useData<{ rows: Holiday[] }>(url('holidays', { month }), app.version);
  const first = month + '-01';
  const last = monthEnd(month);
  const grid = eachDate(addDays(first, -dayOfWeek(first)), addDays(last, 6 - dayOfWeek(last)));
  const days = new Map(data?.data?.rows.map(row => [row.date,row]) || []);
  return <>
    <PageHeading title="休日カレンダー" subtitle="祝日、会社休日、振替出勤日を設定します。"
      actions={<Button variant="primary" icon={<Plus size={17}/>} onClick={() => setSelected(month === app.today.slice(0,7) ? app.today : first)}>日付を設定</Button>}/>
    <div className="section-toolbar"><MonthPicker month={month} setMonth={setMonth}/></div>
    {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : !data?.data ? <Loading/> :
      <section className="card calendar-card">
        <CardHead title="休日・出勤日" icon={<CalendarDays size={19}/>}
          action={<div className="calendar-legend"><HolidayBadge kind="statutory"/><HolidayBadge kind="scheduled"/><HolidayBadge kind="working"/></div>}/>
        <div className="calendar-grid">
          {weekdays.map((name,index) => <div className={`calendar-header weekday-${index}`} key={name}>{name}</div>)}
          {grid.map(date => {
            const item = days.get(date);
            const kind = item?.kind || ([0,6].includes(dayOfWeek(date)) ? 'scheduled' : 'working');
            const outside = !date.startsWith(month);
            return <button type="button" className={`calendar-day ${outside ? 'outside' : ''} ${date === app.today ? 'current-day' : ''} ${kind === 'statutory' ? 'legal-day' : ''}`}
              key={date} aria-label={date + (item ? ' ' + item.name : '')} disabled={outside} onClick={() => setSelected(date)}>
              <strong>{Number(date.slice(-2))}</strong>{!outside && item && <Badge tone={kind === 'statutory' ? 'rose' : kind === 'working' ? 'blue' : 'violet'}>{item.name}</Badge>}
              {!outside && !item && kind === 'scheduled' && <small>週休日</small>}
            </button>;
          })}
        </div>
      </section>}
    {selected && <HolidayDialog initial={selected} record={days.get(selected)} close={() => setSelected(null)}/>}
  </>;
}

function HolidayDialog({ initial, record, close }: { initial: string; record?: Holiday; close: () => void }) {
  const app = useWorkspace();
  const [date, setDate] = useState(initial);
  const [name, setName] = useState(record?.name || '');
  const [kind, setKind] = useState<DayKind>(record?.kind || 'scheduled');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(restore: boolean) {
    setBusy(true); setError('');
    try { await api('holiday/save', { date, kind, name, restore }); app.changed(restore ? '休日の初期設定を復元しました。' : '休日カレンダーを更新しました。'); close(); }
    catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  }
  return <Modal title="休日・出勤日の設定" close={close} busy={busy}>
    <form className="detail-stack" onSubmit={event => { event.preventDefault(); void save(false); }}>
      <div className="form-grid">
        <Field label="日付"><input required type="date" value={date} onChange={event => setDate(event.target.value)}/></Field>
        <Field label="区分"><select value={kind} onChange={event => setKind(event.target.value as DayKind)}>
          {Object.entries(dayKinds).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="名称" wide><input required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="年末休業、振替出勤など"/></Field>
      </div>
      <FieldError error={error}/>
      <div className="dialog-actions">
        {record && record.source !== 'cabinet' && date === initial && <Button icon={<RotateCcw size={16}/>} disabled={busy} onClick={() => save(true)}>初期設定に戻す</Button>}
        <Button variant="primary" type="submit" disabled={busy} icon={<Save size={16}/>}>保存</Button>
      </div>
    </form>
  </Modal>;
}

export function SettingsView() {
  const app = useWorkspace();
  const data = useData<{ org: Organization }>(url('settings'), app.version);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <><PageHeading title="運用設定" subtitle="週報の締切と代理打刻の運用を設定します。"/>
    {data?.error ? <Problem error={data.error} retry={() => app.changed()}/> : !data?.data ? <Loading/> :
      <section className="card settings-card">
        <CardHead title="週報・打刻" icon={<Clock3 size={19}/>}/>
        <form className="card-body detail-stack" key={JSON.stringify(data.data.org)} onSubmit={async event => {
          event.preventDefault(); const form = new FormData(event.currentTarget); setError(''); setBusy(true);
          try {
            await api('settings/save', { proxyPunch: form.has('proxyPunch'), reportWeekStart: numberOf(form,'reportWeekStart'),
              deadlineDays: numberOf(form,'deadlineDays'), deadlineTime: valueOf(form,'deadlineTime'), resubmitDays: numberOf(form,'resubmitDays') });
            app.changed('運用設定を保存しました。');
          } catch (error) { setError((error as Error).message); } finally { setBusy(false); }
        }}>
          <div className="form-grid">
            <Field label="週報期間の開始曜日"><select name="reportWeekStart" defaultValue={data.data.org.reportWeekStart}><WeekdayOptions/></select></Field>
            <Field label="締切までの日数" hint="週の終了日からの日数"><input type="number" name="deadlineDays" min="0" max="14" required defaultValue={data.data.org.deadlineDays}/></Field>
            <Field label="締切時刻（JST）"><input type="time" name="deadlineTime" required defaultValue={data.data.org.deadlineTime}/></Field>
            <Field label="再提出期限（日）" hint="差戻し日からの日数。0は期限なし"><input type="number" name="resubmitDays" min="0" max="90" required defaultValue={data.data.org.resubmitDays}/></Field>
          </div>
          <label className="check-field"><input type="checkbox" name="proxyPunch" defaultChecked={data.data.org.proxyPunch}/>
            <span>管理者による社員の代理打刻を許可する</span></label>
          <FieldError error={error}/>
          <div className="dialog-actions"><Button type="submit" variant="primary" disabled={busy} icon={<Save size={17}/>}>保存</Button></div>
        </form>
      </section>}
  </>;
}
