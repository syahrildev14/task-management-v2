# Database Schema (MySQL 8 · Prisma)

Sumber kebenaran: `prisma/schema.prisma`. Migration: `prisma/migrations/`.

* `20261129000000_init` — seluruh tabel, FK, index, unique.
* `20261129000001_activity_log_immutable` — trigger `activity_logs_no_update` & `activity_logs_no_delete`.

Waktu disimpan **UTC** (`DATETIME(3)`), ditampilkan Asia/Jakarta. Kolom tanggal murni memakai `DATE`.

## Aturan data permanen

1. `organizationId` ada di setiap tabel bisnis; seluruh query service menyertakan organisasi user login.
2. `users`, `projects`, `tasks` memakai soft delete (`deletedAt`) — data KPI tidak boleh hilang.
3. `activity_logs` immutable (trigger DB + tidak ada fungsi ubah/hapus di aplikasi).
4. `work_schedule_versions` — perubahan jadwal = INSERT versi baru (`effectiveFrom`), tidak pernah UPDATE.
5. `tasks.actualMinutes`, `task_assignees.actualMinutes`, `task_kpi_results` dibekukan saat APPROVE.
6. `kpi_configurations` versioned; hasil menyimpan `configId`.

## Tabel

| Kelompok | Tabel | Catatan penting |
|---|---|---|
| Core | `organizations` | `taskSeq` counter kode task (increment atomik) |
| | `users` | email UNIQUE, `isActive`, `failedLoginCount`, `lockedUntil`, `capacityPercent`, `mustChangePassword` |
| | `roles`, `permissions`, `role_permissions`, `user_roles`, `user_permissions` | RBAC dinamis; `user_permissions.granted=false` mencabut |
| | `sessions` | `id` = SHA-256 token; index `expiresAt` |
| | `system_settings` | UNIQUE(organizationId, key), value JSON |
| | `rate_limit_buckets` | rate limit lintas instance |
| Project | `projects` | UNIQUE(organizationId, code); `statusBeforeArchive` |
| | `project_members` | role OWNER/SUPERVISOR/MEMBER (menggantikan tabel `project_owners` terpisah) |
| Task | `tasks` | UNIQUE(organizationId, code); UNIQUE(templateId, periodKey) anti duplikat automation; `version` optimistic lock; index (org,status,deletedAt), (org,dueDate), (project,status) |
| | `task_statuses` | label/warna/flag per status (`isWorkState`, `isPaused`, `isReview`, `isCompleted`) |
| | `task_assignees` | UNIQUE(taskId,userId); `isActive=false` saat dilepas (riwayat tetap) |
| | `task_time_segments` | `openKey` UNIQUE (NULL saat tertutup) = maks 1 segmen terbuka per assignee per task |
| | `task_checklists`, `task_comments`, `task_comment_mentions`, `task_attachments`, `task_tags`, `task_tag_relations`, `task_dependencies`, `task_categories` | lampiran: metadata DB, file di `STORAGE_DIR/<org>/<yyyy>/<mm>/<uuid>.<ext>` |
| Workload | `member_skills` (UNIQUE user+kategori), `task_skill_requirements`, `assignment_recommendations` (jejak rekomendasi & pilihan admin), `workload_adjustment_requests` | |
| Schedule | `work_schedules` (`userId` NULL = organisasi), `work_schedule_versions` (UNIQUE schedule+version), `holidays` (UNIQUE org+date) | |
| Approval | `task_proposals`, `task_approvals` (riwayat setiap approve/reject), `deadline_extensions` | keputusan diklaim `UPDATE … WHERE status='PENDING'` |
| Automation | `task_templates`, `task_template_checklists`, `task_template_assignees`, `automation_run_logs` | |
| KPI | `kpi_configurations`, `task_kpi_results` (UNIQUE task+user) | ringkasan member dihitung saat query (tidak disimpan) |
| Notification | `notifications` (`dedupeKey` UNIQUE), `notification_deliveries` (antrian push), `notification_preferences`, `fcm_tokens` (`tokenHash` UNIQUE) | |
| AI | `ai_provider_configs` (`apiKeyEncrypted` AES-GCM), `ai_conversations`, `ai_messages`, `ai_action_drafts` (`idempotencyKey` UNIQUE), `ai_tool_execution_logs` | |
| Audit | `activity_logs` | actor, org, action, entity, old/new JSON (tersaring), IP, UA; index org+createdAt, entity, task, actor |

## Data turunan yang sengaja disimpan

| Kolom | Alasan |
|---|---|
| `tasks.actualMinutes`, `task_assignees.actualMinutes` | pembekuan saat approve (jadwal bisa berubah kemudian) |
| `task_kpi_results.*` | KPI tidak boleh berubah retroaktif |
| `organizations.taskSeq` | nomor task berurutan tanpa race |

Selain itu (workload, utilisasi, leaderboard, progres project) **dihitung saat query** dari timestamp.

## Catatan MySQL

Trigger membutuhkan hak `TRIGGER`. Bila binary logging aktif dan user bukan SUPER, set
`log_bin_trust_function_creators=1` (sudah diatur di `docker-compose.yml`).
