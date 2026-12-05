'use client';

import { useState, type ReactNode } from 'react';
import { Building2, Clipboard, KeyRound, Plus, Save, Search, UserPlus } from 'lucide-react';
import type { Department, Person } from '@/lib/model';
import { useWorkspace } from './context';
import { api, Badge, Button, Empty, Field, FieldError, Loading, Modal, PageHeading, PersonCell, Problem, Tabs, url, useData } from './ui';

export interface DirectoryData { people: Person[]; departments: Department[] }
export const valueOf = (data: FormData, field: string) => String(data.get(field) || '');
export const numberOf = (data: FormData, field: string) => Number(valueOf(data, field));
const employmentNames: Record<string, string> = { regular: '正社員', contract: '契約社員', part_time: 'パート・アルバイト' };
type Dialog = { kind: 'person'; record: Person | null } | { kind: 'department'; record: Department | null } | { kind: 'reset'; record: Person };

export function FormDialog({ title, subtitle, path, payload, message, close, wide, children, enabled = true }: {
  title: string; subtitle?: string; path: string; payload: (data: FormData) => unknown; message: string; close: () => void;
  wide?: boolean; children: ReactNode; enabled?: boolean;
}) {
  const app = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <Modal title={title} subtitle={subtitle} close={close} busy={busy} wide={wide}>
    <form className="detail-stack" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { await api(path, payload(new FormData(event.currentTarget))); app.changed(message); close(); }
      catch (error) { setError((error as Error).message); } finally { setBusy(false); }
    }}>
      {children}<FieldError error={error}/>
      <div className="dialog-actions"><Button disabled={busy} onClick={close}>キャンセル</Button>
        <Button type="submit" variant="primary" disabled={busy || !enabled} icon={<Save size={16}/>}>{busy ? '保存中…' : '保存'}</Button></div>
    </form>
  </Modal>;
}

export function DirectoryView() {
  const app = useWorkspace();
  const [tab, setTab] = useState<'people' | 'departments'>('people');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('all');
  const [team, setTeam] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const result = useData<DirectoryData>(url('directory'), app.version);
  const data = result?.data;
  const rows = data?.people.filter(row => (!team || team === row.departmentId) && (active === 'all' || row.active === (active === 'active'))
    && (row.name + row.employeeNo + row.email).toLowerCase().includes(query.trim().toLowerCase())) || [];
  function openAdd() { setDialog({ kind: tab === 'people' ? 'person' : 'department', record: null }); }
  return <>
    <PageHeading title="社員・部署" subtitle="社員アカウント、所属部署、ログイン権限を管理します。"
      actions={<Button variant="primary" icon={tab === 'people' ? <UserPlus size={17}/> : <Plus size={17}/>} onClick={openAdd}
        disabled={!data}>{tab === 'people' ? '社員を登録' : '部署を登録'}</Button>}/>
    <Tabs tabs={[[ 'people', '社員' ], ['departments', '部署']]} current={tab} select={setTab}/>
    {result?.error ? <Problem error={result.error} retry={() => app.changed()}/> : !data ? <Loading/> :
      <section className="card">
        {tab === 'people' ? <>
          <div className="filters filters-small">
            <Field label="社員"><span className="search-field"><Search size={16}/><input placeholder="氏名・社員番号・メール"
              value={query} onChange={event => setQuery(event.target.value)}/></span></Field>
            <Field label="部署"><select value={team} onChange={event => setTeam(event.target.value)}><option value="">すべての部署</option>
              {data.departments.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></Field>
            <Field label="アカウント"><select value={active} onChange={event => setActive(event.target.value)}>
              <option value="all">すべて</option><option value="active">利用中</option><option value="disabled">停止中</option></select></Field>
          </div>
          {rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>社員</th><th>部署</th><th>雇用区分</th>
            <th>権限</th><th>メールアドレス</th><th>アカウント</th><th>操作</th></tr></thead><tbody>
            {rows.map(row => <tr key={row.id}>
              <td><PersonCell name={row.name} text={row.employeeNo}/></td><td>{row.department}</td><td>{employmentNames[row.employment]}</td>
              <td><Badge tone={row.role === 'admin' ? 'violet' : 'slate'}>{row.role === 'admin' ? '管理者' : '社員'}</Badge></td>
              <td className="wrap-cell">{row.email}</td><td><Badge tone={row.active ? 'teal' : 'slate'}>{row.active ? '利用中' : '停止中'}</Badge></td>
              <td><div className="table-actions"><Button variant="ghost" onClick={() => setDialog({ kind: 'person', record: row })}>編集</Button>
                <Button variant="ghost" disabled={!row.active} onClick={() => setDialog({ kind: 'reset', record: row })}>再設定</Button></div></td>
            </tr>)}</tbody></table></div> : <Empty text="該当する社員が見つかりません。"/>}
        </> : data.departments.length ? <div className="table-scroll"><table className="data-table">
          <thead><tr><th>部署</th><th>部署コード</th><th>所属人数</th><th>状態</th><th>操作</th></tr></thead><tbody>
          {data.departments.map(row => <tr key={row.id}><td><strong>{row.name}</strong></td><td>{row.code}</td>
            <td>{data.people.filter(person => person.departmentId === row.id && person.active).length}名</td>
            <td><Badge tone={row.active ? 'teal' : 'slate'}>{row.active ? '利用中' : '停止中'}</Badge></td>
            <td><Button variant="ghost" onClick={() => setDialog({ kind: 'department', record: row })}>編集</Button></td></tr>)}
        </tbody></table></div> : <Empty icon={<Building2 size={24}/>} text="部署を登録してください。"/>}
      </section>}
    {dialog?.kind === 'person' && data && <EmployeeDialog row={dialog.record} departments={data.departments} close={() => setDialog(null)}/>}
    {dialog?.kind === 'department' && <DepartmentDialog row={dialog.record} close={() => setDialog(null)}/>}
    {dialog?.kind === 'reset' && <ResetDialog row={dialog.record} close={() => setDialog(null)}/>}
  </>;
}

function EmployeeDialog({ row, departments, close }: { row: Person | null; departments: Department[]; close: () => void }) {
  const app = useWorkspace();
  const options = departments.filter(item => item.active || item.id === row?.departmentId);
  return <FormDialog title={row ? '社員情報を編集' : '社員を登録'} close={close} path="employee/save"
    message={row ? '社員情報を保存しました。' : '社員を登録しました。'} enabled={options.length > 0}
    payload={data => ({ id: row?.id, employeeNo: valueOf(data,'employeeNo'), name: valueOf(data,'name'), email: valueOf(data,'email'),
      departmentId: valueOf(data,'departmentId'), hireDate: valueOf(data,'hireDate'), retirementDate: valueOf(data,'retirementDate'),
      employment: valueOf(data,'employment'), role: valueOf(data,'role'), active: valueOf(data,'active') === 'true',
      password: valueOf(data,'password') })}>
    <div className="form-grid">
      <Field label="社員番号"><input name="employeeNo" maxLength={30} required defaultValue={row?.employeeNo}/></Field>
      <Field label="氏名"><input name="name" maxLength={100} required defaultValue={row?.name}/></Field>
      <Field label="メールアドレス" wide><input name="email" type="email" maxLength={254} required defaultValue={row?.email}/></Field>
      <Field label="所属部署"><select name="departmentId" required defaultValue={row?.departmentId || options[0]?.id}>
        {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
      <Field label="雇用区分"><select name="employment" defaultValue={row?.employment || 'regular'}>
        {Object.entries(employmentNames).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      <Field label="入社日"><input name="hireDate" type="date" required defaultValue={row?.hireDate || app.today}/></Field>
      <Field label="退職日"><input name="retirementDate" type="date" defaultValue={row?.retirementDate || ''}/></Field>
      <Field label="権限"><select name="role" defaultValue={row?.role || 'employee'}><option value="employee">社員</option><option value="admin">管理者</option></select></Field>
      <Field label="アカウント"><select name="active" defaultValue={row?.active === false ? 'false' : 'true'}>
        <option value="true">利用中</option><option value="false">停止中</option></select></Field>
      {!row && <Field label="初期パスワード" hint="12〜128文字で設定してください。" wide>
        <input name="password" required minLength={12} maxLength={128} type="password" autoComplete="new-password"/></Field>}
    </div>
    {!options.length && <FieldError error="利用中の部署を先に登録してください。"/>}
  </FormDialog>;
}

function DepartmentDialog({ row, close }: { row: Department | null; close: () => void }) {
  return <FormDialog title={row ? '部署を編集' : '部署を登録'} close={close} path="department/save" message="部署を保存しました。"
    payload={data => ({ id: row?.id, code: valueOf(data,'code'), name: valueOf(data,'name'), active: valueOf(data,'active') === 'true' })}>
    <div className="form-grid">
      <Field label="部署コード"><input name="code" required maxLength={24} defaultValue={row?.code}/></Field>
      <Field label="部署名"><input name="name" required maxLength={100} defaultValue={row?.name}/></Field>
      <Field label="状態"><select name="active" defaultValue={row?.active === false ? 'false' : 'true'}>
        <option value="true">利用中</option><option value="false">停止中</option></select></Field>
    </div>
  </FormDialog>;
}

function ResetDialog({ row, close }: { row: Person; close: () => void }) {
  const app = useWorkspace();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function issue() {
    setBusy(true); setError('');
    try { setCode((await api<{ token: string }>('employee/reset', { employeeId: row.id })).token); app.changed(); }
    catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  }
  return <Modal title="パスワード再設定" subtitle={row.name} close={close} busy={busy}>
    <div className="detail-stack">
      <p>再設定コードを発行できます。有効時間は30分で、対象の社員がログイン画面で使用します。</p>
      {code && <Field label="再設定コード"><input readOnly value={code} onFocus={event => event.target.select()}/></Field>}
      <FieldError error={error}/>
      <div className="dialog-actions">{code ? <Button variant="primary" icon={<Clipboard size={16}/>} onClick={async () => {
        try { await navigator.clipboard.writeText(code); app.notify('コードをコピーしました。'); }
        catch { setError('コードを選択してコピーしてください。'); }
      }}>コードをコピー</Button> : <Button variant="primary" disabled={busy} icon={<KeyRound size={16}/>} onClick={issue}>コードを発行</Button>}</div>
    </div>
  </Modal>;
}
