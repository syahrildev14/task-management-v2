/**
 * ==========================================================
 * MODUL       : src/components/shell/nav-config.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Struktur menu sidebar + permission yang dibutuhkan setiap menu.
 * DIPANGGIL   : app-sidebar.tsx, topbar (breadcrumb)
 * RISIKO      : Menyembunyikan menu hanya UX. Halaman & service tetap memeriksa permission di server.
 * ==========================================================
 */
import {
  Activity, BarChart3, Bot, Briefcase, CalendarDays, CalendarRange, CheckSquare, ClipboardCheck, Cog, Gauge, Inbox, KeyRound,
  LayoutDashboard, ListTodo, Repeat, Scale, ScrollText, Sun, Target, Trophy, UserCog, Users, Wand2,
} from "lucide-react";
import type { PermissionKey } from "@/lib/permissions";

export type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; anyOf?: PermissionKey[] };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    label: "Pusat Kerja",
    items: [
      { href: "/my-day", label: "My Day", icon: Sun },
      { href: "/my-tasks", label: "My Tasks", icon: CheckSquare, anyOf: ["task.view"] },
      { href: "/my-capacity", label: "My Capacity", icon: Gauge },
      { href: "/my-schedule", label: "My Schedule", icon: CalendarDays },
      { href: "/my-performance", label: "My Performance", icon: Target },
      { href: "/my-requests", label: "My Requests", icon: Inbox },
    ],
  },
  {
    label: "Manajemen",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, anyOf: ["dashboard.viewAll"] },
      { href: "/tasks", label: "Semua Task", icon: ListTodo, anyOf: ["task.manage", "task.approve"] },
      { href: "/projects", label: "Project", icon: Briefcase, anyOf: ["project.view"] },
      { href: "/approvals", label: "Approval Center", icon: ClipboardCheck, anyOf: ["task.approve", "extension.approve", "workload.manage"] },
      { href: "/workload", label: "Workload", icon: Scale, anyOf: ["workload.view"] },
      { href: "/workload/recommend", label: "Rekomendasi Assignee", icon: Wand2, anyOf: ["workload.recommend", "task.assign"] },
    ],
  },
  {
    label: "AI Assistant",
    items: [
      { href: "/ai", label: "AI Assistant", icon: Bot, anyOf: ["aiassistant.use"] },
      { href: "/ai/logs", label: "AI Execution Logs", icon: ScrollText, anyOf: ["aiassistant.manage"] },
    ],
  },
  {
    label: "Kinerja",
    items: [
      { href: "/leaderboard", label: "Leaderboard", icon: Trophy, anyOf: ["leaderboard.view"] },
      { href: "/kpi", label: "KPI", icon: BarChart3, anyOf: ["kpi.view", "kpi.manage"] },
      { href: "/activity", label: "Activity Log", icon: Activity, anyOf: ["activity.view"] },
    ],
  },
  {
    label: "Pengaturan",
    items: [
      { href: "/users", label: "User", icon: Users, anyOf: ["user.view"] },
      { href: "/roles", label: "Role & Permission", icon: KeyRound, anyOf: ["role.manage"] },
      { href: "/schedule", label: "Jadwal & Libur", icon: CalendarRange, anyOf: ["workschedule.view"] },
      { href: "/automation", label: "Automation", icon: Repeat, anyOf: ["tasktemplate.manage", "automation.manage"] },
      { href: "/settings", label: "Pengaturan Sistem", icon: Cog, anyOf: ["settings.manage", "aiassistant.manage"] },
      { href: "/profile", label: "Profil", icon: UserCog },
    ],
  },
];

export function visibleNav(perms: Set<string>): NavGroup[] {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.anyOf || i.anyOf.some((p) => perms.has(p))) })).filter((g) => g.items.length);
}

/** Label untuk breadcrumb berdasarkan segmen path. */
export const SEGMENT_LABEL: Record<string, string> = Object.fromEntries(
  NAV.flatMap((g) => g.items.map((i) => [i.href, i.label])).concat([
    ["/tasks/new", "Buat Task"], ["/notifications", "Notifikasi"], ["/automation/logs", "Automation Logs"], ["/settings/ai", "AI Provider"],
  ]),
);
