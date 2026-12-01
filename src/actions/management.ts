/**
 * ==========================================================
 * MODUL       : src/actions/management.ts
 * KLASIFIKASI : API
 * TUJUAN      : Server Action area manajemen: project, user, role, jadwal, libur, settings, KPI, automation,
 *               request (proposal/perpanjangan/beban kerja), notifikasi, profil.
 * DIPANGGIL   : halaman manajemen & member work center
 * MEMANGGIL   : service terkait (permission dicek di service)
 * RISIKO      : -
 * ==========================================================
 */
"use server";
import { mutation, authed, serialize } from "@/server/action-utils";
import * as projects from "@/server/services/project.service";
import * as users from "@/server/services/user.service";
import * as schedule from "@/server/services/schedule.service";
import * as settings from "@/server/services/settings.service";
import { updateAppName } from "@/server/services/branding.service";
import * as kpi from "@/server/services/kpi.service";
import * as automation from "@/server/services/automation.service";
import * as requests from "@/server/services/request.service";
import * as notifications from "@/server/services/notification.service";
import { registerFcmToken, unregisterFcmToken } from "@/server/services/push.service";
import { getRequestMeta } from "@/server/auth/session";
import type { KpiConfig } from "@/server/domain/kpi";
import type { DayRule } from "@/server/domain/business-hours";
import type { AppearanceSettings } from "@/lib/theme-colors";

// ---------------- Project ----------------
export const saveProjectAction = async (id: string | null, input: projects.ProjectInput) =>
  mutation((ctx) => (id ? projects.updateProject(ctx, id, input) : projects.createProject(ctx, input)).then((p) => p.id), "Project disimpan");
export const archiveProjectAction = async (id: string, archive: boolean) =>
  mutation((ctx) => projects.archiveProject(ctx, id, archive).then(() => true), archive ? "Project diarsipkan" : "Project diaktifkan kembali");

// ---------------- User & Role ----------------
export const createUserAction = async (input: Parameters<typeof users.createUser>[1]) => mutation((ctx) => users.createUser(ctx, input).then((u) => u.id), "User dibuat");
export const updateUserAction = async (id: string, input: Parameters<typeof users.updateUser>[2]) => mutation((ctx) => users.updateUser(ctx, id, input).then(() => true), "User diperbarui");
export const setUserActiveAction = async (id: string, active: boolean) => mutation((ctx) => users.setUserActive(ctx, id, active).then(() => true), active ? "User diaktifkan" : "User dinonaktifkan");
export const setSkillsAction = async (id: string, skills: { categoryId: string; level: number }[]) => mutation((ctx) => users.setMemberSkills(ctx, id, skills).then(() => true), "Skill disimpan");
export const saveRoleAction = async (id: string | null, input: Parameters<typeof users.saveRole>[2]) => mutation((ctx) => users.saveRole(ctx, id, input), "Role disimpan");
export const deleteRoleAction = async (id: string) => mutation((ctx) => users.deleteRole(ctx, id).then(() => true), "Role dihapus");
export const setOverridesAction = async (userId: string, o: { key: string; granted: boolean }[]) => mutation((ctx) => users.setUserPermissionOverrides(ctx, userId, o).then(() => true), "Override permission disimpan");
export const updateProfileAction = async (input: { name: string; phone?: string | null; position?: string | null }) => mutation((ctx) => users.updateOwnProfile(ctx, input).then(() => true), "Profil diperbarui");

// ---------------- Jadwal & libur ----------------
export const addScheduleVersionAction = async (input: { scheduleId: string; effectiveFrom: string; timezone?: string; days: DayRule[] }) =>
  mutation((ctx) => schedule.addScheduleVersion(ctx, input).then(() => true), "Versi jadwal baru disimpan");
export const createUserScheduleAction = async (input: { userId: string; name: string; effectiveFrom: string; days: DayRule[] }) =>
  mutation((ctx) => schedule.createUserSchedule(ctx, input).then(() => true), "Jadwal khusus dibuat");
export const deleteUserScheduleAction = async (id: string) => mutation((ctx) => schedule.deleteUserSchedule(ctx, id).then(() => true), "Jadwal khusus dihapus");
export const createHolidayAction = async (input: { date: string; name: string; type: "NATIONAL" | "COMPANY" }) => mutation((ctx) => schedule.createHoliday(ctx, input).then(() => true), "Hari libur ditambahkan");
export const deleteHolidayAction = async (id: string) => mutation((ctx) => schedule.deleteHoliday(ctx, id).then(() => true), "Hari libur dihapus");

// ---------------- Settings & KPI ----------------
export const saveSettingsAction = async (input: settings.SystemSettings) => mutation((ctx) => settings.updateSettings(ctx, input).then(() => true), "Pengaturan disimpan");
export const saveAppearanceAction = async (input: AppearanceSettings) => mutation((ctx) => settings.updateAppearance(ctx, input).then(() => true), "Warna tema disimpan");
// Nama sistem (sidebar, login, judul tab). mutation() → refresh() sehingga layout memuat nama baru.
export const saveAppNameAction = async (name: string) => mutation((ctx) => updateAppName(ctx, name), "Nama sistem disimpan");
export const saveKpiConfigAction = async (config: KpiConfig, note?: string) => mutation((ctx) => kpi.saveKpiConfig(ctx, config, note).then((r) => r.version), "Konfigurasi KPI versi baru disimpan");

// ---------------- Automation ----------------
export const saveTemplateAction = async (id: string | null, input: automation.TemplateInput) => mutation((ctx) => automation.saveTemplate(ctx, id, input), "Template disimpan");
export const deleteTemplateAction = async (id: string) => mutation((ctx) => automation.deleteTemplate(ctx, id));
export const runTemplateAction = async (id: string) => mutation((ctx) => automation.runTemplateManually(ctx, id));
export const setTemplatesActiveAction = async (target: automation.BulkTarget, active: boolean) =>
  mutation((ctx) => automation.setTemplatesActive(ctx, target, active));
export const deleteTemplatesAction = async (target: automation.BulkTarget) => mutation((ctx) => automation.deleteTemplates(ctx, target));

// ---------------- Requests ----------------
export const createProposalAction = async (input: Parameters<typeof requests.createProposal>[1]) => mutation((ctx) => requests.createProposal(ctx, input).then(() => true), "Pengajuan dikirim");
export const cancelProposalAction = async (id: string) => mutation((ctx) => requests.cancelProposal(ctx, id).then(() => true), "Pengajuan dibatalkan");
export const decideProposalAction = async (id: string, d: { approve: boolean; reason?: string; overrides?: { estimatedMinutes?: number; dueDate?: string | null; priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT" } }) =>
  mutation(
    (ctx) => requests.decideProposal(ctx, id, { ...d, overrides: d.overrides ? { ...d.overrides, dueDate: d.overrides.dueDate === undefined ? undefined : d.overrides.dueDate ? new Date(d.overrides.dueDate) : null } : undefined }).then((t) => t?.id ?? null),
    d.approve ? "Pengajuan disetujui" : "Pengajuan ditolak",
  );
export const requestExtensionAction = async (input: Parameters<typeof requests.requestExtension>[1]) => mutation((ctx) => requests.requestExtension(ctx, input).then(() => true), "Permintaan perpanjangan dikirim");
export const decideExtensionAction = async (id: string, d: { approve: boolean; note?: string; approvedDueDate?: string; approvedAdditionalMinutes?: number }) =>
  mutation((ctx) => requests.decideExtension(ctx, id, { ...d, approvedDueDate: d.approvedDueDate ? new Date(d.approvedDueDate) : undefined }).then(() => true), d.approve ? "Perpanjangan disetujui" : "Perpanjangan ditolak");
export const createWorkloadRequestAction = async (input: Parameters<typeof requests.createWorkloadRequest>[1]) => mutation((ctx) => requests.createWorkloadRequest(ctx, input).then(() => true), "Permintaan dikirim");
export const decideWorkloadRequestAction = async (id: string, d: { approve: boolean; note?: string; apply?: { addAssigneeId?: string; transferToUserId?: string; newDueDate?: string } }) =>
  mutation((ctx) => requests.decideWorkloadRequest(ctx, id, { ...d, apply: d.apply ? { ...d.apply, newDueDate: d.apply.newDueDate ? new Date(d.apply.newDueDate) : undefined } : undefined }).then(() => true), d.approve ? "Permintaan disetujui" : "Permintaan ditolak");

// ---------------- Notifikasi ----------------
export const markNotificationReadAction = async (id: string) => mutation((ctx) => notifications.markRead(ctx, id).then(() => true));
export const markAllNotificationsReadAction = async () => mutation((ctx) => notifications.markAllRead(ctx), "Semua notifikasi ditandai terbaca");
export const listNotificationsAction = async (unreadOnly = false) => authed(async (ctx) => serialize({ ...(await notifications.listNotifications(ctx, { unreadOnly, take: 15 })), unread: await notifications.unreadCount(ctx) }));
export const updateNotificationPrefsAction = async (prefs: { type: string; inApp: boolean; push: boolean }[]) => mutation((ctx) => notifications.updatePreferences(ctx, prefs).then(() => true), "Preferensi disimpan");
export const registerFcmTokenAction = async (token: string) => authed(async (ctx) => registerFcmToken(ctx, token, (await getRequestMeta()).userAgent).then(() => true));
export const unregisterFcmTokenAction = async (token: string) => authed((ctx) => unregisterFcmToken(ctx, token).then(() => true));
