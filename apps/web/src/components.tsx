import type { ReactNode } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock3 } from 'lucide-react';

export function StatusBadge({ status }: { status: string }) {
  return <span className={`status status-${status.toLowerCase().replace('_', '-')}`}>
    <span className="status-dot" />{status.replaceAll('_', ' ')}
  </span>;
}

export function MetricCard({
  label, value, helper, tone = 'blue'
}: { label: string; value: ReactNode; helper: string; tone?: 'blue' | 'green' | 'amber' | 'violet' }) {
  const icons = { blue: Activity, green: CheckCircle2, amber: AlertTriangle, violet: Clock3 };
  const Icon = icons[tone];
  return <article className="metric-card">
    <div className={`metric-icon ${tone}`}><Icon size={19} /></div>
    <div>
      <p>{label}</p>
      <strong>{value}</strong>
      <small>{helper}</small>
    </div>
  </article>;
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-state">
    <div className="empty-orbit"><Activity size={22} /></div>
    <h3>{title}</h3><p>{detail}</p>
  </div>;
}

export function Spinner() {
  return <div className="spinner" aria-label="Loading" />;
}
