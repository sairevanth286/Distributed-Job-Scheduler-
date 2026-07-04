import { useState, type FormEvent } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, Boxes, BriefcaseBusiness, ChevronRight, CircleUserRound, Clock3, Database,
  Gauge, ListTodo, LogOut, Menu, Pause, Play, Plus, RefreshCw, Search, Server,
  Settings2, X, Zap
} from 'lucide-react';
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import { api, formatDate, formatDuration } from './api';
import { useAuth } from './auth';
import { EmptyState, MetricCard, Spinner, StatusBadge } from './components';

type Row = Record<string, any>;

export function App() {
  const { token } = useAuth();
  return <Routes>
    <Route path="/login" element={token ? <Navigate to="/" /> : <LoginPage />} />
    <Route path="/register" element={token ? <Navigate to="/" /> : <RegisterPage />} />
    <Route path="/*" element={token ? <Shell /> : <Navigate to="/login" replace />} />
  </Routes>;
}

function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('demo@pulsequeue.dev');
  const [password, setPassword] = useState('DemoPass123!');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true);
    try { await auth.login(email, password); navigate('/'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Login failed'); }
    finally { setBusy(false); }
  };
  return <AuthLayout title="Welcome back" subtitle="Sign in to your operations console.">
    <form onSubmit={submit} className="auth-form">
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      {error && <div className="form-error">{error}</div>}
      <button className="button primary wide" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <p className="auth-switch">New to PulseQueue? <NavLink to="/register">Create an account</NavLink></p>
    </form>
  </AuthLayout>;
}

function RegisterPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '', displayName: '', organizationName: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true);
    try { await auth.register(form); navigate('/'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Registration failed'); }
    finally { setBusy(false); }
  };
  return <AuthLayout title="Build your control plane" subtitle="Start with an organization and your first operator account.">
    <form onSubmit={submit} className="auth-form">
      <div className="form-row">
        <label>Your name<input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required /></label>
        <label>Organization<input value={form.organizationName} onChange={(e) => setForm({ ...form, organizationName: e.target.value })} required /></label>
      </div>
      <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
      <label>Password<input type="password" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
      {error && <div className="form-error">{error}</div>}
      <button className="button primary wide" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      <p className="auth-switch">Already registered? <NavLink to="/login">Sign in</NavLink></p>
    </form>
  </AuthLayout>;
}

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <main className="auth-page">
    <section className="auth-art">
      <div className="brand brand-large"><span><Zap size={20} fill="currentColor" /></span>PulseQueue</div>
      <div className="auth-copy"><p className="eyebrow">DISTRIBUTED BY DESIGN</p>
        <h1>Every job.<br />Right worker.<br /><em>Exactly once.</em></h1>
        <p>A production-minded scheduler for reliable background execution at scale.</p>
      </div>
      <div className="nodes"><i /><i /><i /><i /></div>
    </section>
    <section className="auth-panel"><div className="auth-box"><h2>{title}</h2><p>{subtitle}</p>{children}</div></section>
  </main>;
}

function Shell() {
  const auth = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const titles: Record<string, string> = {
    '/': 'System overview', '/projects': 'Projects', '/queues': 'Queues',
    '/jobs': 'Job explorer', '/workers': 'Workers', '/jobs/new': 'Create job'
  };
  const title = location.pathname.startsWith('/jobs/') && location.pathname !== '/jobs/new'
    ? 'Job details' : titles[location.pathname] ?? 'PulseQueue';
  const links = [
    ['/', Gauge, 'Overview'], ['/projects', BriefcaseBusiness, 'Projects'],
    ['/queues', Boxes, 'Queues'], ['/jobs', ListTodo, 'Jobs'], ['/workers', Server, 'Workers']
  ] as const;
  return <div className="app-shell">
    <aside className={`sidebar ${open ? 'open' : ''}`}>
      <div className="brand"><span><Zap size={17} fill="currentColor" /></span>PulseQueue</div>
      <button className="mobile-close" onClick={() => setOpen(false)}><X /></button>
      <nav><p>OPERATIONS</p>{links.map(([to, Icon, label]) =>
        <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)}>
          <Icon size={18} />{label}<ChevronRight className="nav-arrow" size={14} />
        </NavLink>)}
      </nav>
      <div className="sidebar-footer">
        <div className="account-avatar"><CircleUserRound size={19} /></div>
        <div><strong>{auth.account?.user.displayName ?? auth.account?.user.display_name ?? 'Operator'}</strong>
          <small>{auth.account?.organization.name}</small></div>
        <button title="Sign out" onClick={auth.logout}><LogOut size={17} /></button>
      </div>
    </aside>
    <div className="main-area">
      <header className="topbar"><button className="menu-button" onClick={() => setOpen(true)}><Menu /></button>
        <div><p>OPERATIONS CONSOLE</p><h1>{title}</h1></div>
        <div className="live-pill"><span /> Live</div>
      </header>
      <div className="page"><Routes>
        <Route index element={<Dashboard />} />
        <Route path="projects" element={<Projects />} />
        <Route path="queues" element={<Queues />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="jobs/new" element={<NewJob />} />
        <Route path="jobs/:id" element={<JobDetail />} />
        <Route path="workers" element={<Workers />} />
      </Routes></div>
    </div>
  </div>;
}

function Dashboard() {
  const metrics = useQuery({
    queryKey: ['metrics'], queryFn: () => api<Row>('/metrics/overview'),
    refetchInterval: 5_000
  });
  if (metrics.isLoading) return <Spinner />;
  if (metrics.isError) return <EmptyState title="Metrics unavailable" detail="Check that the API and database are running." />;
  const data = metrics.data!;
  const throughput = data.throughput.map((row: Row) => ({
    ...row, label: new Date(row.bucket).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }));
  return <>
    <div className="page-heading"><div><p>Realtime health across queues and workers.</p></div>
      <NavLink className="button primary" to="/jobs/new"><Plus size={17} /> Create job</NavLink></div>
    <section className="metric-grid">
      <MetricCard label="Pending jobs" value={data.counts.pending} helper="Waiting to be claimed" tone="blue" />
      <MetricCard label="Running now" value={data.counts.running} helper={`${data.workers.active_jobs}/${data.workers.capacity} worker slots`} tone="violet" />
      <MetricCard label="Completed" value={data.counts.completed} helper="In the last 24 hours" tone="green" />
      <MetricCard label="Failures" value={data.counts.failed} helper={`${data.successRate}% success rate`} tone="amber" />
    </section>
    <section className="dashboard-grid">
      <article className="panel chart-panel">
        <div className="panel-title"><div><h2>Throughput</h2><p>Completed and failed executions per hour</p></div><Activity size={20} /></div>
        <div className="chart">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={throughput}>
              <defs>
                <linearGradient id="completed" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#4f8cff" stopOpacity={0.35} /><stop offset="100%" stopColor="#4f8cff" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="#26324a" />
              <XAxis dataKey="label" tick={{ fill: '#7f8ca8', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#7f8ca8', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={{ background: '#111a2c', border: '1px solid #2b3852', borderRadius: 10 }} />
              <Area type="monotone" dataKey="completed" stroke="#4f8cff" fill="url(#completed)" strokeWidth={2} />
              <Area type="monotone" dataKey="failed" stroke="#f97066" fill="transparent" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </article>
      <article className="panel health-panel">
        <div className="panel-title"><div><h2>System health</h2><p>Current execution capacity</p></div><span className="health-score">{data.successRate}%</span></div>
        <div className="health-stat"><span><Server size={18} /> Online workers</span><strong>{data.workers.online}</strong></div>
        <div className="health-stat"><span><Clock3 size={18} /> Average latency</span><strong>{formatDuration(data.latency.average_ms)}</strong></div>
        <div className="health-stat"><span><Activity size={18} /> p95 latency</span><strong>{formatDuration(data.latency.p95_ms)}</strong></div>
        <div className="capacity"><div><span>Worker capacity</span><span>{data.workers.active_jobs} / {data.workers.capacity}</span></div>
          <progress value={data.workers.active_jobs} max={Math.max(data.workers.capacity, 1)} /></div>
      </article>
    </section>
  </>;
}

function Projects() {
  const client = useQueryClient();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api<{ data: Row[] }>('/projects') });
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ name: '', description: '' });
  const mutation = useMutation({
    mutationFn: () => api('/projects', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['projects'] }); setShow(false); setForm({ name: '', description: '' }); }
  });
  return <>
    <div className="page-heading"><p>Group queues, access, and workloads by product.</p>
      <button className="button primary" onClick={() => setShow(true)}><Plus size={17} /> New project</button></div>
    {projects.isLoading ? <Spinner /> : <div className="card-grid">
      {projects.data?.data.map((project) => <article className="project-card" key={project.id}>
        <div className="project-icon"><Database size={20} /></div><h2>{project.name}</h2>
        <p>{project.description || 'No description yet.'}</p>
        <div><span>{project.queue_count} queues</span><span>{project.pending_jobs} pending</span></div>
      </article>)}
      {!projects.data?.data.length && <EmptyState title="No projects yet" detail="Create one to receive a default queue and retry policy." />}
    </div>}
    {show && <Modal title="Create project" close={() => setShow(false)}>
      <form onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }} className="stack-form">
        <label>Project name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>Description<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        {mutation.error && <div className="form-error">{mutation.error.message}</div>}
        <button className="button primary" disabled={mutation.isPending}>Create project</button>
      </form>
    </Modal>}
  </>;
}

function Queues() {
  const client = useQueryClient();
  const queues = useQuery({ queryKey: ['queues'], queryFn: () => api<{ data: Row[] }>('/queues'), refetchInterval: 5_000 });
  const action = useMutation({
    mutationFn: ({ id, command }: { id: string; command: string }) => api(`/queues/${id}/${command}`, { method: 'POST' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['queues'] })
  });
  return <>
    <div className="page-heading"><p>Priority, concurrency, and workload health by queue.</p>
      <NavLink className="button primary" to="/jobs/new"><Plus size={17} /> Enqueue job</NavLink></div>
    <div className="table-panel">
      <table><thead><tr><th>Queue</th><th>State</th><th>Priority</th><th>Concurrency</th><th>Pending</th><th>Running</th><th>24h success</th><th /></tr></thead>
      <tbody>{queues.data?.data.map((queue) => <tr key={queue.id}>
        <td><strong>{queue.name}</strong><small>{queue.project_name}</small></td>
        <td><StatusBadge status={queue.state} /></td><td>{queue.priority}</td>
        <td>{queue.running} / {queue.concurrency_limit}</td><td>{queue.pending}</td><td>{queue.running}</td>
        <td><span className="success-number">{queue.completed_24h}</span> / {queue.failed_24h} failed</td>
        <td><button className="icon-button" title={queue.state === 'PAUSED' ? 'Resume' : 'Pause'}
          onClick={() => action.mutate({ id: queue.id, command: queue.state === 'PAUSED' ? 'resume' : 'pause' })}>
          {queue.state === 'PAUSED' ? <Play size={16} /> : <Pause size={16} />}</button></td>
      </tr>)}</tbody></table>
      {!queues.isLoading && !queues.data?.data.length && <EmptyState title="No queues" detail="Create a project to provision its default queue." />}
      {queues.isLoading && <Spinner />}
    </div>
  </>;
}

function Jobs() {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const query = new URLSearchParams({ ...(status ? { status } : {}), ...(search ? { search } : {}) });
  const jobs = useQuery({
    queryKey: ['jobs', status, search], queryFn: () => api<{ data: Row[]; pagination: Row }>(`/jobs?${query}`),
    refetchInterval: 3_000
  });
  return <>
    <div className="page-heading"><p>Trace each job from enqueue through its final execution.</p>
      <NavLink className="button primary" to="/jobs/new"><Plus size={17} /> Create job</NavLink></div>
    <div className="filters"><div className="search-box"><Search size={17} /><input placeholder="Search name or exact ID" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>
        {['QUEUED','SCHEDULED','CLAIMED','RUNNING','COMPLETED','RETRYING','FAILED','DEAD_LETTERED','CANCELLED'].map((s) => <option key={s}>{s}</option>)}
      </select></div>
    <div className="table-panel"><table><thead><tr><th>Job</th><th>Queue</th><th>Status</th><th>Attempt</th><th>Worker</th><th>Created</th><th /></tr></thead>
      <tbody>{jobs.data?.data.map((job) => <tr key={job.id}>
        <td><strong>{job.name}</strong><small className="mono">{job.id.slice(0, 8)}</small></td><td>{job.queue_name}</td>
        <td><StatusBadge status={job.status} /></td><td>{job.attempt} / {job.max_attempts}</td><td>{job.worker_name ?? '—'}</td>
        <td>{formatDate(job.created_at)}</td><td><NavLink className="icon-button" to={`/jobs/${job.id}`}><ChevronRight size={16} /></NavLink></td>
      </tr>)}</tbody></table>
      {jobs.isLoading && <Spinner />}
      {!jobs.isLoading && !jobs.data?.data.length && <EmptyState title="No matching jobs" detail="Adjust the filter or enqueue a new workload." />}
    </div>
  </>;
}

function NewJob() {
  const navigate = useNavigate();
  const queues = useQuery({ queryKey: ['queues'], queryFn: () => api<{ data: Row[] }>('/queues') });
  const [form, setForm] = useState({
    queueId: '', name: '', taskType: 'echo', scheduleType: 'immediate',
    payload: '{\n  "message": "Hello from PulseQueue"\n}', delaySeconds: 60,
    scheduledFor: '', cronExpression: '0 * * * *', timezone: 'UTC', priority: 0, maxAttempts: 3
  });
  const mutation = useMutation({
    mutationFn: () => {
      const base: Row = { ...form, payload: JSON.parse(form.payload), delaySeconds: Number(form.delaySeconds), priority: Number(form.priority), maxAttempts: Number(form.maxAttempts) };
      for (const field of ['cronExpression', 'timezone', 'scheduledFor', 'delaySeconds']) {
        const allowed = (form.scheduleType === 'recurring' && ['cronExpression','timezone'].includes(field))
          || (form.scheduleType === 'scheduled' && field === 'scheduledFor')
          || (form.scheduleType === 'delayed' && field === 'delaySeconds');
        if (!allowed) delete base[field];
      }
      return api<Row>('/jobs', { method: 'POST', body: JSON.stringify(base) });
    },
    onSuccess: (job) => navigate(job.type === 'recurring' ? '/jobs' : `/jobs/${job.id}`)
  });
  return <div className="form-panel"><div className="form-intro"><div className="project-icon"><Zap size={22} /></div>
    <div><h2>Enqueue a workload</h2><p>Payloads are JSON and will be validated by the selected handler.</p></div></div>
    <form className="job-form" onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }}>
      <div className="form-row"><label>Queue<select required value={form.queueId} onChange={(e) => setForm({ ...form, queueId: e.target.value })}>
        <option value="">Select a queue…</option>{queues.data?.data.map((q) => <option key={q.id} value={q.id}>{q.project_name} / {q.name}</option>)}
      </select></label><label>Job name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label></div>
      <div className="form-row three"><label>Handler<select value={form.taskType} onChange={(e) => setForm({ ...form, taskType: e.target.value })}>
        <option value="echo">Echo</option><option value="email">Email</option><option value="report">Report</option><option value="http">HTTP request</option></select></label>
        <label>Priority<input type="number" min="-1000" max="1000" value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })} /></label>
        <label>Max attempts<input type="number" min="1" max="100" value={form.maxAttempts} onChange={(e) => setForm({ ...form, maxAttempts: Number(e.target.value) })} /></label></div>
      <label>Schedule<select value={form.scheduleType} onChange={(e) => setForm({ ...form, scheduleType: e.target.value })}>
        <option value="immediate">Run immediately</option><option value="delayed">Run after a delay</option>
        <option value="scheduled">Run at a specific time</option><option value="recurring">Recurring cron schedule</option></select></label>
      {form.scheduleType === 'delayed' && <label>Delay in seconds<input type="number" min="1" value={form.delaySeconds} onChange={(e) => setForm({ ...form, delaySeconds: Number(e.target.value) })} /></label>}
      {form.scheduleType === 'scheduled' && <label>Run at<input type="datetime-local" required value={form.scheduledFor} onChange={(e) => setForm({ ...form, scheduledFor: new Date(e.target.value).toISOString() })} /></label>}
      {form.scheduleType === 'recurring' && <div className="form-row"><label>Cron expression<input value={form.cronExpression} onChange={(e) => setForm({ ...form, cronExpression: e.target.value })} /></label>
        <label>Timezone<input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} /></label></div>}
      <label>JSON payload<textarea className="code-input" rows={10} value={form.payload} onChange={(e) => setForm({ ...form, payload: e.target.value })} spellCheck={false} /></label>
      {mutation.error && <div className="form-error">{mutation.error.message}</div>}
      <div className="form-actions"><NavLink className="button secondary" to="/jobs">Cancel</NavLink><button className="button primary" disabled={mutation.isPending}><Zap size={16} /> Enqueue job</button></div>
    </form>
  </div>;
}

function JobDetail() {
  const { id } = useParams();
  const client = useQueryClient();
  const job = useQuery({ queryKey: ['job', id], queryFn: () => api<Row>(`/jobs/${id}`), refetchInterval: 2_000 });
  const retry = useMutation({ mutationFn: () => api(`/jobs/${id}/retry`, { method: 'POST' }), onSuccess: () => void client.invalidateQueries({ queryKey: ['job', id] }) });
  if (job.isLoading) return <Spinner />;
  if (!job.data) return <EmptyState title="Job not found" detail="The job may have been removed." />;
  const data = job.data;
  return <>
    <div className="detail-heading"><div><div className="breadcrumb"><NavLink to="/jobs">Jobs</NavLink><ChevronRight size={14} />{data.id.slice(0, 8)}</div>
      <h2>{data.name}</h2><p className="mono">{data.id}</p></div>
      <div className="detail-actions"><StatusBadge status={data.status} />
        {['FAILED','DEAD_LETTERED','CANCELLED'].includes(data.status) && <button className="button secondary" onClick={() => retry.mutate()}><RefreshCw size={16} /> Retry</button>}</div></div>
    <section className="detail-grid"><article className="panel"><h3>Job metadata</h3>
      <dl className="metadata"><div><dt>Queue</dt><dd>{data.project_name} / {data.queue_name}</dd></div><div><dt>Handler</dt><dd>{data.task_type}</dd></div>
        <div><dt>Attempt</dt><dd>{data.attempt} / {data.max_attempts}</dd></div><div><dt>Worker</dt><dd>{data.worker_name ?? 'Not assigned'}</dd></div>
        <div><dt>Created</dt><dd>{formatDate(data.created_at)}</dd></div><div><dt>Scheduled</dt><dd>{formatDate(data.scheduled_for)}</dd></div></dl>
      <h3>Payload</h3><pre>{JSON.stringify(data.payload, null, 2)}</pre>{data.result && <><h3>Result</h3><pre>{JSON.stringify(data.result, null, 2)}</pre></>}</article>
      <article className="panel"><h3>Execution timeline</h3><div className="timeline">
        {data.executions.map((execution: Row) => <div className="timeline-item" key={execution.id}><span /><div><strong>Attempt {execution.attempt} · {execution.status}</strong>
          <p>{formatDate(execution.started_at ?? execution.claimed_at)} · {formatDuration(execution.duration_ms)}</p>
          {execution.error_message && <small className="error-text">{execution.error_message}</small>}</div></div>)}
        {!data.executions.length && <p className="muted">Waiting for a worker to claim this job.</p>}</div>
      <h3>Execution logs</h3><div className="log-view">{data.logs.map((entry: Row) => <div key={entry.id}><time>{new Date(entry.created_at).toLocaleTimeString()}</time>
        <span className={`log-${entry.level}`}>{entry.level.toUpperCase()}</span><p>{entry.message}</p></div>)}
        {!data.logs.length && <p className="muted">No logs yet.</p>}</div></article></section>
  </>;
}

function Workers() {
  const workers = useQuery({ queryKey: ['workers'], queryFn: () => api<{ data: Row[] }>('/workers'), refetchInterval: 5_000 });
  return <>
    <div className="page-heading"><p>Heartbeat, process identity, and slot utilization.</p><div className="live-pill"><span /> Auto-refresh 5s</div></div>
    <div className="worker-grid">{workers.data?.data.map((worker) => <article className="worker-card" key={worker.id}>
      <div className="worker-head"><div className="server-icon"><Server size={22} /></div><StatusBadge status={worker.effective_status} /></div>
      <h2>{worker.name}</h2><p>{worker.hostname} · PID {worker.process_id}</p>
      <div className="worker-stats"><div><span>Active jobs</span><strong>{worker.actual_active_jobs}</strong></div><div><span>Concurrency</span><strong>{worker.concurrency}</strong></div></div>
      <div className="capacity"><div><span>Utilization</span><span>{Math.round((worker.actual_active_jobs / worker.concurrency) * 100)}%</span></div>
        <progress value={worker.actual_active_jobs} max={worker.concurrency} /></div>
      <small>Last heartbeat {formatDate(worker.last_heartbeat_at)}</small>
    </article>)}
      {!workers.isLoading && !workers.data?.data.length && <EmptyState title="No workers registered" detail="Start the worker service to begin processing jobs." />}
      {workers.isLoading && <Spinner />}</div>
  </>;
}

function Modal({ title, close, children }: { title: string; close(): void; children: React.ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={close}><div className="modal" onMouseDown={(e) => e.stopPropagation()}>
    <div className="modal-head"><h2>{title}</h2><button className="icon-button" onClick={close}><X size={18} /></button></div>{children}
  </div></div>;
}
