/**
 * ==========================================================
 * MODUL       : src/server/audit.ts
 * KLASIFIKASI : DATA
 * TUJUAN      : Penulis tunggal activity_logs (audit trail immutable).
 * DIPANGGIL   : seluruh service mutasi — selalu DI DALAM transaksi yang sama dengan perubahan datanya,
 *               sehingga perubahan tanpa log (atau log tanpa perubahan) mustahil terjadi.
 * MEMANGGIL   : prisma activityLog.create
 * RISIKO      : Event bolong = KPI & audit tidak bisa direkonstruksi. Secret ikut tercatat = kebocoran.
 * ==========================================================
 */
import type { DbOrTx } from "@/server/db";
import type { AuthContext } from "@/server/auth/context";

// ATURAN: field ini tidak pernah boleh masuk log (password, token, API key).
const SENSITIVE_KEYS = /pass(word)?|secret|token|api[_-]?key|private[_-]?key|authorization/i;

function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  // Batas kedalaman 6 mencegah objek siklik/raksasa membengkakkan log.
  if (depth > 6) return "[depth-limit]";
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.test(k) ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string" && value.length > 5000) return value.slice(0, 5000) + "…";
  return value;
}

/** Pelaku minimal: orgId + userId (null = sistem/automation). */
export type AuditActor = { orgId: string; userId?: string | null; ip?: string | null; userAgent?: string | null };

export type AuditEntry = {
  action: string;
  entityType: string;
  entityId: string;
  projectId?: string | null;
  taskId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
};

/**
 * Catat satu event audit.
 * @param client tx dari transaksi pemanggil (WAJIB untuk mutasi) agar atomik dengan perubahan data.
 * @param actor  AuthContext pelaku, atau {orgId} untuk aksi sistem (automation/scheduler) -> actorId null.
 */
export async function writeAudit(
  client: DbOrTx,
  actor: AuthContext | AuditActor,
  entry: AuditEntry,
) {
  await client.activityLog.create({
    data: {
      organizationId: actor.orgId,
      actorId: actor.userId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      projectId: entry.projectId ?? null,
      taskId: entry.taskId ?? null,
      oldValue: entry.oldValue === undefined ? undefined : (redact(entry.oldValue) as object),
      newValue: entry.newValue === undefined ? undefined : (redact(entry.newValue) as object),
      ipAddress: actor.ip ?? null,
      userAgent: actor.userAgent?.slice(0, 255) ?? null,
    },
  });
}

export const systemActor = (orgId: string) => ({ orgId, userId: null, ip: null, userAgent: null }) as const;
