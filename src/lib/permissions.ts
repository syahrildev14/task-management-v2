/**
 * ==========================================================
 * MODUL       : src/lib/permissions.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Katalog permission (sumber tunggal) + permission default per role awal.
 * DIPANGGIL   : prisma/seed.ts, src/server/auth/context.ts, navigasi sidebar (hanya untuk tampilan)
 * RISIKO      : Menyembunyikan menu BUKAN keamanan. Server selalu memeriksa ulang via requirePermission().
 * ==========================================================
 */
export const PERMISSIONS = {
  "dashboard.view": { group: "Dashboard", description: "Melihat dashboard pribadi" },
  "dashboard.viewAll": { group: "Dashboard", description: "Melihat dashboard seluruh organisasi" },
  "project.view": { group: "Project", description: "Melihat project yang diikuti" },
  "project.manage": { group: "Project", description: "Membuat & mengubah project" },
  "project.viewAll": { group: "Project", description: "Melihat seluruh project" },
  "task.view": { group: "Task", description: "Melihat task milik sendiri / project yang diikuti" },
  "task.manage": { group: "Task", description: "Membuat & mengubah task" },
  "task.delete": { group: "Task", description: "Menghapus (soft delete) task" },
  "task.approve": { group: "Task", description: "Approve / reject task & pengajuan" },
  "task.proposeOwn": { group: "Task", description: "Mengajukan task untuk diri sendiri" },
  "task.assign": { group: "Task", description: "Menetapkan assignee" },
  "task.reassign": { group: "Task", description: "Memindahkan assignee" },
  "workload.view": { group: "Workload", description: "Melihat workload tim" },
  "workload.manage": { group: "Workload", description: "Memproses penyesuaian beban kerja" },
  "workload.recommend": { group: "Workload", description: "Memakai rekomendasi assignee" },
  "user.view": { group: "User", description: "Melihat daftar user" },
  "user.manage": { group: "User", description: "Membuat & mengelola user" },
  "role.manage": { group: "Role", description: "Mengelola role & permission" },
  "workschedule.view": { group: "Jadwal Kerja", description: "Melihat jadwal kerja" },
  "workschedule.manage": { group: "Jadwal Kerja", description: "Mengatur jadwal kerja" },
  "holiday.manage": { group: "Jadwal Kerja", description: "Mengatur hari libur" },
  "tasktemplate.manage": { group: "Automation", description: "Mengelola template task" },
  "automation.manage": { group: "Automation", description: "Menjalankan & memantau automation" },
  "extension.request": { group: "Perpanjangan", description: "Mengajukan perpanjangan deadline" },
  "extension.approve": { group: "Perpanjangan", description: "Memutuskan perpanjangan deadline" },
  "kpi.view": { group: "KPI", description: "Melihat KPI seluruh member" },
  "kpi.manage": { group: "KPI", description: "Mengatur konfigurasi KPI" },
  "leaderboard.view": { group: "KPI", description: "Melihat leaderboard" },
  "activity.view": { group: "Activity", description: "Melihat activity log" },
  "aiassistant.use": { group: "AI Assistant", description: "Memakai AI Assistant" },
  "aiassistant.manage": { group: "AI Assistant", description: "Mengatur provider AI & melihat log AI" },
  "settings.manage": { group: "Sistem", description: "Mengubah pengaturan sistem" },
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionKey[];

/** Role sistem. super_admin selalu memiliki seluruh permission (dicek di context.ts). */
export const SYSTEM_ROLES: Record<string, { name: string; description: string; permissions: PermissionKey[] }> = {
  super_admin: {
    name: "Super Admin",
    description: "Akses penuh ke seluruh fitur",
    permissions: ALL_PERMISSIONS,
  },
  administrator: {
    name: "Administrator",
    description: "Mengelola operasional, user, task, dan konfigurasi",
    permissions: ALL_PERMISSIONS.filter((p) => p !== "role.manage"),
  },
  supervisor: {
    name: "Kepala Tim / Supervisor",
    description: "Mengelola task tim, approval, dan workload",
    permissions: [
      "dashboard.view", "dashboard.viewAll", "project.view", "project.viewAll", "project.manage",
      "task.view", "task.manage", "task.approve", "task.assign", "task.reassign", "task.proposeOwn",
      "workload.view", "workload.manage", "workload.recommend", "user.view",
      "workschedule.view", "extension.request", "extension.approve", "kpi.view", "leaderboard.view",
      "activity.view", "aiassistant.use", "tasktemplate.manage",
    ],
  },
  member: {
    name: "Member",
    description: "Mengerjakan task yang ditugaskan",
    permissions: [
      "dashboard.view", "project.view", "task.view", "task.proposeOwn", "workschedule.view",
      "extension.request", "leaderboard.view",
    ],
  },
};
