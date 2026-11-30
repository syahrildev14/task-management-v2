/** MODUL : src/app/(app)/ai/[id]/page.tsx — membuka percakapan AI dari riwayat. */
import { requirePageAuth } from "@/server/auth/session";
import { listConversations } from "@/server/ai/assistant.service";
import { aiStatus } from "@/server/ai/config.service";
import { serialize } from "@/server/action-utils";
import { AiWorkspace } from "../workspace";

export const metadata = { title: "AI Assistant" };

export default async function AiConversationPage({ params }: PageProps<"/ai/[id]">) {
  const ctx = await requirePageAuth("aiassistant.use");
  const { id } = await params;
  const [convs, status] = await Promise.all([listConversations(ctx), aiStatus(ctx.orgId)]);
  return <AiWorkspace conversations={serialize(convs) as never} activeId={id} status={status} canManage={ctx.permissions.has("aiassistant.manage")} />;
}
