/**
 * MODUL       : src/app/(app)/settings/ai/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Konfigurasi AI Provider (OpenAI / Anthropic / OpenAI-compatible). API key hanya ditampilkan ter-mask.
 */
import { requirePageAuth } from "@/server/auth/session";
import { listAiConfigs } from "@/server/ai/config.service";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/common";
import { formatDateTime } from "@/lib/format";
import { AiConfigDialog, DeleteAiConfigButton } from "./client";

export const metadata = { title: "AI Provider" };

export default async function AiSettingsPage() {
  const ctx = await requirePageAuth("aiassistant.manage");
  const configs = await listAiConfigs(ctx);
  return (
    <>
      <PageHeader title="AI Provider" description="API key dienkripsi AES-256-GCM di server dan tidak pernah dikirim ke browser." actions={<AiConfigDialog />} />
      {configs.length === 0 && <EmptyState title="Belum ada provider" description="Tambahkan provider, atau isi variabel AI_PROVIDER/AI_MODEL/AI_API_KEY di .env sebagai fallback." />}
      <div className="grid gap-4 md:grid-cols-2">
        {configs.map((c) => (
          <Card key={c.id} className={c.isActive ? "" : "opacity-60"}>
            <CardContent className="flex flex-col gap-2">
              <div className="flex items-center justify-between"><span className="font-medium">{c.name}</span><span className="flex gap-1 text-xs">{c.isDefault && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-primary">Default</span>}{!c.isActive && <span className="rounded bg-muted px-1.5 py-0.5">Nonaktif</span>}</span></div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span>Provider</span><span className="text-right">{c.provider}</span>
                <span>Model</span><span className="text-right font-mono">{c.model}</span>
                <span>Base URL</span><span className="truncate text-right">{c.baseUrl ?? "default"}</span>
                <span>API key</span><span className="text-right font-mono">{c.apiKeyMasked ?? "—"}</span>
                <span>Temperature / max token</span><span className="text-right">{c.temperature} / {c.maxTokens}</span>
                <span>Diperbarui</span><span className="text-right">{formatDateTime(c.updatedAt)}</span>
              </div>
              <div className="mt-1 flex gap-2">
                <AiConfigDialog config={{ id: c.id, name: c.name, provider: c.provider, model: c.model, baseUrl: c.baseUrl ?? "", temperature: c.temperature, maxTokens: c.maxTokens, isActive: c.isActive, isDefault: c.isDefault }} />
                <DeleteAiConfigButton id={c.id} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
