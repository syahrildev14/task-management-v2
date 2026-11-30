/** MODUL : src/app/(app)/ai/page.tsx — AI Assistant dedicated page (percakapan baru + riwayat). */
import { requirePageAuth } from "@/server/auth/session";
import { listConversations } from "@/server/ai/assistant.service";
import { aiStatus } from "@/server/ai/config.service";
import { serialize } from "@/server/action-utils";
import { AiWorkspace } from "./workspace";

export const metadata = { title: "AI Assistant" };

export default async function AiPage() {
  const ctx = await requirePageAuth("aiassistant.use");
  const [convs, status] = await Promise.all([listConversations(ctx), aiStatus(ctx.orgId)]);
  return <AiWorkspace conversations={serialize(convs) as never} activeId={null} status={status} canManage={ctx.permissions.has("aiassistant.manage")} />;
}
