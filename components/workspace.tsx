'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Activity, AlertCircle, Building2, CalendarDays, CalendarOff, CalendarRange, ChartNoAxesCombined,
  CheckCircle2, ChevronDown, ChevronRight, ClipboardList, Clock3, Eye, EyeOff, History, KeyRound, LayoutDashboard,
  LogIn, LogOut, Menu, Settings2, X, type LucideIcon } from 'lucide-react';
import type { Person, Role } from '@/lib/model';
import { localDate } from '@/lib/time';
import { adminScreens, screenNames, WorkspaceContext, type Screen, type ScreenParams } from './context';
import { Dashboard } from './dashboard';
import { AttendanceView, DayDialog, MonthlyView } from './time-views';
import { WeeklyView } from './report-views';
import { DirectoryView } from './admin-directory';
import { CalendarView, RulesView, SettingsView } from './admin-config';
import { AuditView, SummaryView } from './admin-summary';
import { api, Avatar, Badge, Brand, Button, Field, FieldError, IconButton, Loading, Modal, Problem } from './ui';

type Route = { name: Screen; params: ScreenParams; key: string };
type SessionData = { person: Person | null; demo: boolean; now: string };
type Notification = { text: string; error: boolean };
const defaultRoute: Route = { name: 'dashboard', params: {}, key: 'dashboard' };
const dailyNav: [Screen, LucideIcon][] = [
  ['dashboard', LayoutDashboard], ['attendance', Activity], ['month', CalendarRange], ['weekly', ClipboardList], ['summary', ChartNoAxesCombined],
];
const adminNav: [Screen, LucideIcon][] = [
  ['directory', Building2], ['rules', CalendarDays], ['calendar', CalendarOff], ['audit', History], ['settings', Settings2],
];
const roleName = (role: Role) => role === 'admin' ? '管理者' : '社員';

function clientRoute(): Route {
  const hash = window.location.hash.slice(1);
  const [name, search] = hash.split('?');
  if (!name || !Object.hasOwn(screenNames, name)) return defaultRoute;
  return { name: name as Screen, params: Object.fromEntries(new URLSearchParams(search)), key: hash };
}

export function Workspace() {
  const [session, setSession] = useState<SessionData>();
  const [pageLoad, setPageLoad] = useState('');
  const [attempt, retry] = useState(0);
  const [route, setRoute] = useState<Route>(defaultRoute);
  const [today, setToday] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<Notification>();
  const [showPassword, setShowPassword] = useState(false);
  const [day, setDay] = useState<{ employeeId: string; date: string }>();
  const menu = useRef<HTMLDetailsElement>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    const updateRoute = () => { setRoute(clientRoute()); setMobileNav(false); };
    const onSessionEnded = () => {
      setDay(undefined); setShowPassword(false);
      setSession(current => current && { ...current, person: null });
    };
    updateRoute();
    window.addEventListener('popstate', updateRoute);
    window.addEventListener('hashchange', updateRoute);
    window.addEventListener('attendance:session-ended', onSessionEnded);
    api<SessionData>('session', undefined, controller.signal).then(async response => {
      const address = new URL(window.location.href);
      const demo = address.searchParams.get('demo');
      if (response.demo && (demo === 'admin' || demo === 'employee') && response.person?.role !== demo) {
        const login = await api<{ person: Person }>('demo-login', { role: demo }, controller.signal);
        response.person = login.person;
      }
      if (address.searchParams.has('demo')) {
        address.searchParams.delete('demo');
        window.history.replaceState(null, '', address);
      }
      if (!controller.signal.aborted) { setToday(localDate(response.now)); setSession(response); setPageLoad(''); }
    }).catch(error => { if (!controller.signal.aborted) setPageLoad(error.message || 'アプリに接続できませんでした。'); });
    return () => {
      controller.abort();
      window.removeEventListener('popstate', updateRoute);
      window.removeEventListener('hashchange', updateRoute);
      window.removeEventListener('attendance:session-ended', onSessionEnded);
      window.clearTimeout(noticeTimer.current);
    };
  }, [attempt]);

  const serverNow = session?.now;
  useEffect(() => {
    if (!serverNow) return;
    const offset = Date.parse(serverNow) - Date.now();
    const timer = window.setInterval(() => {
      const day = localDate(Date.now() + offset);
      if (day !== today) { setToday(day); setVersion(value => value + 1); }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [serverNow, today]);

  const notify = useCallback((text: string, error = false) => {
    setNotice({ text, error });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(undefined), 5_500);
  }, []);
  const changed = useCallback((message?: string) => {
    setVersion(value => value + 1);
    if (message) notify(message);
  }, [notify]);
  const go = useCallback((name: Screen, params: ScreenParams = {}) => {
    const search = new URLSearchParams(params);
    const key = name + (search.size ? '?' + search : '');
    if (window.location.hash !== '#' + key) window.history.pushState(null, '', '#' + key);
    setRoute({ name, params, key });
    setMobileNav(false);
    window.scrollTo({ top: 0 });
  }, []);

  if (pageLoad && !session) return <div className="start-screen"><Brand/><Problem error={pageLoad} retry={() => { setPageLoad(''); retry(value => value + 1); }}/></div>;
  if (!session || !today) return <div className="start-screen"><Brand/><Loading text="勤務表を開いています…"/></div>;
  if (!session.person) return <Login demo={session.demo} onLogin={person => {
    setSession({ ...session, person });
    setNotice(undefined);
    if (person.role !== 'admin' && adminScreens.includes(route.name)) go('dashboard');
    changed();
  }}/>;

  const person = session.person;
  const admin = person.role === 'admin';
  const active = !admin && adminScreens.includes(route.name) ? defaultRoute : route;
  const nav = (items: [Screen, LucideIcon][]) => items.filter(([screen]) => admin || !adminScreens.includes(screen))
    .map(([screen, Icon]) => <button key={screen} type="button" className={`nav-item ${active.name === screen ? 'nav-current' : ''}`}
      aria-current={active.name === screen ? 'page' : undefined} onClick={() => go(screen)}><Icon size={19}/><span>{screenNames[screen]}</span></button>);
  async function leave() {
    if (menu.current) menu.current.open = false;
    try {
      await api('logout', {});
      setSession(current => current && { ...current, person: null });
      setDay(undefined); setShowPassword(false); setNotice(undefined);
      go('dashboard');
    } catch (error) { notify((error as Error).message, true); }
  }
  const providers = { person, demo: session.demo, today, version, changed, notify, go, day: (employeeId: string, date: string) => setDay({ employeeId, date }) };
  return <WorkspaceContext.Provider value={providers}>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault(); document.getElementById('main-content')?.focus();
    }}>本文へ移動</a>
    {mobileNav && <button type="button" className="nav-overlay" aria-label="メニューを閉じる" onClick={() => setMobileNav(false)}/>}
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <button className="brand-button" type="button" onClick={() => go('dashboard')}><Brand/></button>
      <nav aria-label="メインメニュー">
        <div className="nav-group">{nav(dailyNav)}</div>
        {admin && <div className="nav-group management-nav"><h2>管理</h2>{nav(adminNav)}</div>}
      </nav>
      <div className="sidebar-person"><Avatar name={person.name}/><div><strong>{person.name}</strong><small>{person.department}・{roleName(person.role)}</small></div></div>
    </aside>
    <div className="workspace-main">
      <header className="topbar">
        <div className="header-left">
          <IconButton label="メニューを開く" className="mobile-trigger" aria-expanded={mobileNav} onClick={() => setMobileNav(!mobileNav)}><Menu size={23}/></IconButton>
          <div className="breadcrumb"><span>勤怠管理</span><ChevronRight size={15}/><strong>{screenNames[active.name]}</strong></div>
        </div>
        <div className="header-tools">
          {session.demo && <Badge tone="blue">デモ</Badge>}
          <details className="profile-menu" ref={menu}>
            <summary aria-label="アカウントメニュー"><Avatar name={person.name}/><ChevronDown size={15}/></summary>
            <div className="profile-popover">
              <div><strong>{person.name}</strong><small>{person.email}</small></div>
              <Button variant="ghost" icon={<KeyRound size={17}/>} onClick={() => { if (menu.current) menu.current.open = false; setShowPassword(true); }}>パスワード変更</Button>
              <Button variant="ghost" icon={<LogOut size={17}/>} onClick={leave}>ログアウト</Button>
            </div>
          </details>
        </div>
      </header>
      <main className="content" id="main-content" tabIndex={-1} key={active.key}>
        {active.name === 'dashboard' && <Dashboard/>}
        {active.name === 'attendance' && <AttendanceView params={active.params}/>}
        {active.name === 'month' && <MonthlyView params={active.params}/>}
        {active.name === 'weekly' && <WeeklyView params={active.params}/>}
        {active.name === 'summary' && <SummaryView/>}
        {active.name === 'directory' && <DirectoryView/>}
        {active.name === 'rules' && <RulesView/>}
        {active.name === 'calendar' && <CalendarView/>}
        {active.name === 'audit' && <AuditView/>}
        {active.name === 'settings' && <SettingsView/>}
      </main>
    </div>
    {day && <DayDialog employeeId={day.employeeId} day={day.date} close={() => setDay(undefined)} key={day.employeeId + day.date}/>}
    {showPassword && <PasswordDialog reset={false} close={() => setShowPassword(false)} saved={() => notify('パスワードを変更しました。')}/>}
    {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
      {notice.error ? <AlertCircle size={20}/> : <CheckCircle2 size={20}/>}<span>{notice.text}</span>
      <IconButton label="通知を閉じる" onClick={() => setNotice(undefined)}><X size={16}/></IconButton></div>}
  </WorkspaceContext.Provider>;
}

function Login({ demo, onLogin }: { demo: boolean; onLogin: (person: Person) => void }) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reset, setReset] = useState(false);
  const [note, setNote] = useState('');
  async function login(body: Record<string, string>, useDemo = false) {
    setBusy(true); setError('');
    try { onLogin((await api<{ person: Person }>(useDemo ? 'demo-login' : 'login', body)).person); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void login({ email: String(data.get('email')), password: String(data.get('password')) });
  }
  return <div className="login-shell">
    <div className="login-visual" aria-hidden="true"><div className="login-orbit"><Clock3 size={104} strokeWidth={1.25}/></div></div>
    <main className="login-main">
      <Brand/>
      <div className="login-card">
        <h1>ログイン</h1>
        <p>勤務表管理のアカウントでログインしてください。</p>
        <form className="detail-stack" onSubmit={submit}>
          <Field label="メールアドレス"><input name="email" type="email" required maxLength={254} autoComplete="username" placeholder="name@example.jp"/></Field>
          <Field label="パスワード"><span className="password-field">
            <input name="password" type={visible ? 'text' : 'password'} required maxLength={128} autoComplete="current-password"/>
            <IconButton label={visible ? 'パスワードを隠す' : 'パスワードを表示'} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18}/> : <Eye size={18}/>}</IconButton></span></Field>
          <FieldError error={error}/>{note && <p className="success-note" role="status">{note}</p>}
          <Button type="submit" variant="primary" disabled={busy} icon={<LogIn size={18}/>}>ログイン</Button>
        </form>
        <Button className="reset-link" variant="ghost" onClick={() => setReset(true)}>パスワードを再設定</Button>
        {demo && <div className="login-demo">
          <p>サンプルデータで試す</p>
          <div className="button-pair">
            <Button disabled={busy} onClick={() => login({ role: 'admin' }, true)}>管理者デモ</Button>
            <Button disabled={busy} onClick={() => login({ role: 'employee' }, true)}>社員デモ</Button>
          </div>
        </div>}
      </div>
    </main>
    {reset && <PasswordDialog reset close={() => setReset(false)} saved={() => setNote('パスワードを再設定しました。新しいパスワードでログインできます。')}/>}
  </div>;
}

function PasswordDialog({ reset, close, saved }: { reset: boolean; close: () => void; saved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get('password');
    if (password !== form.get('confirm')) { setError('2つの新しいパスワードが一致しません。'); return; }
    setBusy(true); setError('');
    try {
      await api(reset ? 'reset' : 'password', { password, token: form.get('token'), current: form.get('current') });
      saved(); close();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title={reset ? 'パスワード再設定' : 'パスワード変更'} close={close} busy={busy}>
    <form className="detail-stack" onSubmit={submit}>
      {reset ? <Field label="再設定コード" hint="管理者が発行したコードを入力してください。"><input name="token" required maxLength={80} autoComplete="off"/></Field> :
        <Field label="現在のパスワード"><input name="current" type="password" required maxLength={128} autoComplete="current-password"/></Field>}
      <Field label="新しいパスワード" hint="12〜128文字で入力してください。"><input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password"/></Field>
      <Field label="新しいパスワード（確認）"><input name="confirm" type="password" required minLength={12} maxLength={128} autoComplete="new-password"/></Field>
      <FieldError error={error}/>
      <div className="dialog-actions"><Button variant="primary" type="submit" disabled={busy}>{reset ? '再設定' : '変更'}</Button></div>
    </form>
  </Modal>;
}
