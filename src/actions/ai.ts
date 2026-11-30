/**
 * ==========================================================
 * MODUL       : src/actions/ai.ts
 * KLASIFIKASI : API
 * TUJUAN      : Server Action AI Assistant: kirim pesan, konfirmasi/batal draft, riwayat, konfigurasi provider.
 * DIPANGGIL   : components/ai/* (floating panel & halaman /ai), /settings/ai
 * MEMANGGIL   : ai/assistant.service, ai/drafts, ai/config.service
 * RISIKO      : confirmDraftAction adalah SATU-SATUNYA jalur eksekusi mutasi AI dan hanya dipicu tombol
 *               KONFIRMASI di UI oleh user yang sedang login.
 * ==========================================================
 */
"use server";
import { authed, mutation, serialize } from "@/server/action-utils";
import { sendMessage, getConversation, listConversations, deleteConversation } from "@/server/ai/assistant.service";
import { confirmDraft, cancelDraft } from "@/server/ai/drafts";
import { saveAiConfig, deleteAiConfig, aiConfigSchema, listAvailableModels } from "@/server/ai/config.service";

/** Daftar model dari provider (dropdown di /settings/ai). Hanya mengembalikan id model, tidak pernah API key. */
export async function listAiModelsAction(input: { configId?: string | null; provider: string; baseUrl?: string | null; apiKey?: string }) {
  return authed((ctx) => listAvailableModels(ctx, input));
}
import type { z } from "zod";

export async function sendAiMessageAction(input: { conversationId?: string | null; message: string }) {
  return authed(async (ctx) => serialize(await sendMessage(ctx, input)));
}

export async function confirmAiDraftAction(draftId: string, idempotencyKey: string, editedPayload?: unknown) {
  return mutation(async (ctx) => serialize(await confirmDraft(ctx, draftId, idempotencyKey, editedPayload)), "Perubahan dari AI berhasil dijalankan");
}

export async function cancelAiDraftAction(draftId: string) {
  return authed((ctx) => cancelDraft(ctx, draftId).then(() => true), "Draft dibatalkan");
}

export async function getConversationAction(id: string) {
  return authed(async (ctx) => serialize(await getConversation(ctx, id)));
}

export async function listConversationsAction() {
  return authed(async (ctx) => serialize(await listConversations(ctx)));
}

export async function deleteConversationAction(id: string) {
  return mutation((ctx) => deleteConversation(ctx, id).then(() => true), "Percakapan dihapus");
}

export async function saveAiConfigAction(id: string | null, input: z.input<typeof aiConfigSchema>) {
  return mutation((ctx) => saveAiConfig(ctx, id, input), "Konfigurasi AI disimpan");
}

export async function deleteAiConfigAction(id: string) {
  return mutation((ctx) => deleteAiConfig(ctx, id).then(() => true), "Konfigurasi AI dihapus");
}
