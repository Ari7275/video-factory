import { NavLink, Outlet } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Clapperboard, Gauge, LayoutGrid, Plus, Settings } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

function NavItem({ to, icon, label, end }: { to: string; icon: React.ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition [&_svg]:size-4',
          isActive ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
        )
      }
    >
      {icon}
      {label}
    </NavLink>
  );
}

export function AppLayout() {
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 60_000 });
  const ok = health.data?.ok;
  return (
    <div className="flex h-full">
      <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-panel/60">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <div className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-amber-500 text-primary-foreground shadow-lg shadow-primary/20">
            <Clapperboard className="size-4" />
          </div>
          <div>
            <p className="text-sm font-semibold leading-none">Video Factory</p>
            <p className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">Local AI editor</p>
          </div>
        </div>
        <nav className="flex flex-col gap-0.5 px-2">
          <NavItem to="/" end icon={<LayoutGrid />} label="Projects" />
          <NavItem to="/new" icon={<Plus />} label="New project" />
          <NavItem to="/usage" icon={<Gauge />} label="AI usage" />
          <NavItem to="/settings" icon={<Settings />} label="Settings & health" />
        </nav>
        <div className="mt-auto p-3">
          <NavLink to="/settings" className="flex items-center gap-2 rounded-md border border-border bg-background/50 px-2.5 py-2 text-xs text-muted-foreground hover:text-foreground">
            <span className={cn('size-2 rounded-full', ok === undefined ? 'bg-muted-foreground' : ok ? 'bg-success' : 'bg-destructive')} />
            {ok === undefined ? 'Checking system…' : ok ? 'All systems ready' : 'Setup needs attention'}
          </NavLink>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border px-8 py-6">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <div className="mt-1 text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
