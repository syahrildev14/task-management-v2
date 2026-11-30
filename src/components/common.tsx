/**
 * ==========================================================
 * MODUL       : src/components/common.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Komponen presentasi kecil yang dipakai ulang (server & client safe, tanpa state).
 * ==========================================================
 */
import Link from "next/link";
import { cn } from "@/lib/utils";
import { PRIORITY_CLASS, PRIORITY_LABEL, STATUS_CLASS, STATUS_LABEL, REQUEST_STATUS_CLASS, REQUEST_STATUS_LABEL, initials } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { AlertTriangle, Inbox } from "lucide-react";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_CLASS[status], className)}>{STATUS_LABEL[status] ?? status}</span>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  return <span className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", PRIORITY_CLASS[priority])}>{PRIORITY_LABEL[priority] ?? priority}</span>;
}

export function RequestBadge({ status }: { status: string }) {
  return <span className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium", REQUEST_STATUS_CLASS[status])}>{REQUEST_STATUS_LABEL[status] ?? status}</span>;
}

export function OverdueBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950 dark:text-red-300">
      <AlertTriangle className="size-3" /> Overdue
    </span>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = "default" }: { label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; tone?: "default" | "danger" | "success" | "warning" | "primary" }) {
  const toneCls = { default: "text-muted-foreground bg-muted", danger: "text-red-600 bg-red-100 dark:bg-red-950", success: "text-emerald-600 bg-emerald-100 dark:bg-emerald-950", warning: "text-amber-600 bg-amber-100 dark:bg-amber-950", primary: "text-primary bg-primary/10" }[tone];
  return (
    <Card size="sm">
      <CardContent className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">{label}</div>
          <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
          {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
        </div>
        {Icon && <div className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", toneCls)}><Icon className="size-4" /></div>}
      </CardContent>
    </Card>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center">
      <Inbox className="size-8 text-muted-foreground/60" />
      <div className="text-sm font-medium">{title}</div>
      {description && <p className="max-w-sm text-xs text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}

export function AvatarStack({ users, max = 3 }: { users: { id: string; name: string }[]; max?: number }) {
  const shown = users.slice(0, max);
  return (
    <div className="flex -space-x-1.5">
      {shown.map((u) => (
        <span key={u.id} title={u.name} className="flex size-6 items-center justify-center rounded-full border-2 border-background bg-primary/10 text-[10px] font-semibold text-primary">{initials(u.name)}</span>
      ))}
      {users.length > max && <span className="flex size-6 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px]">+{users.length - max}</span>}
      {users.length === 0 && <span className="text-xs text-muted-foreground">Belum ada</span>}
    </div>
  );
}

export function ProjectDot({ color, name, href }: { color?: string | null; name?: string | null; href?: string }) {
  if (!name) return <span className="text-xs text-muted-foreground">-</span>;
  const inner = (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="size-2 rounded-full" style={{ background: color ?? "#94a3b8" }} />
      <span className="truncate">{name}</span>
    </span>
  );
  return href ? <Link href={href} className="hover:underline">{inner}</Link> : inner;
}

export function UtilBar({ value, className }: { value: number; className?: string }) {
  const v = Number.isFinite(value) ? value : 2;
  const color = v > 1 ? "bg-red-500" : v > 0.85 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}>
      <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${Math.min(100, Math.round(v * 100))}%` }} />
    </div>
  );
}
