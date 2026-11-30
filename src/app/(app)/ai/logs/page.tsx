/** MODUL : src/app/(app)/ai/logs/page.tsx — AI Usage / Execution Logs (tool calls & draft) untuk audit. */
import { requirePageAuth } from "@/server/auth/session";
import { aiExecutionLogs } from "@/server/ai/assistant.service";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/common";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "AI Execution Logs" };

export default async function AiLogsPage() {
  const ctx = await requirePageAuth("aiassistant.manage");
  const { logs, drafts, names } = await aiExecutionLogs(ctx);
  return (
    <>
      <PageHeader title="AI Execution Logs" description="Setiap tool yang dipanggil AI dan setiap draft mutasi tercatat (tanpa API key)." />
      <Tabs defaultValue="tools">
        <TabsList><TabsTrigger value="tools">Tool calls ({logs.length})</TabsTrigger><TabsTrigger value="drafts">Draft ({drafts.length})</TabsTrigger></TabsList>
        <TabsContent value="tools" className="mt-4 overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Waktu</TableHead><TableHead>User</TableHead><TableHead>Tool</TableHead><TableHead>Provider / model</TableHead><TableHead>Status</TableHead><TableHead>Durasi</TableHead><TableHead className="hidden lg:table-cell">Detail</TableHead></TableRow></TableHeader>
            <TableBody>
              {logs.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="text-xs whitespace-nowrap">{formatDateTime(l.createdAt)}</TableCell>
                  <TableCell className="text-sm">{names[l.userId]}</TableCell>
                  <TableCell><code className="text-xs">{l.toolName}</code></TableCell>
                  <TableCell className="text-xs">{l.provider} · {l.model}</TableCell>
                  <TableCell className={`text-xs font-medium ${l.success ? "text-emerald-600" : "text-red-600"}`}>{l.success ? "OK" : "Gagal"}</TableCell>
                  <TableCell className="text-xs tabular-nums">{l.durationMs} ms</TableCell>
                  <TableCell className="hidden max-w-md lg:table-cell"><Collapsible className="text-[11px]"><CollapsibleTrigger className="cursor-pointer text-muted-foreground hover:text-foreground">lihat</CollapsibleTrigger><CollapsibleContent><pre className="mt-1 max-h-40 overflow-auto rounded bg-muted p-2 whitespace-pre-wrap">{JSON.stringify(l.input, null, 1)}{"\n→ "}{l.error ?? l.outputSummary}</pre></CollapsibleContent></Collapsible></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TabsContent>
        <TabsContent value="drafts" className="mt-4 overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Waktu</TableHead><TableHead>User</TableHead><TableHead>Tipe</TableHead><TableHead>Status</TableHead><TableHead>Ringkasan</TableHead><TableHead>Dieksekusi</TableHead></TableRow></TableHeader>
            <TableBody>
              {drafts.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="text-xs whitespace-nowrap">{formatDateTime(d.createdAt)}</TableCell>
                  <TableCell className="text-sm">{names[d.userId]}</TableCell>
                  <TableCell className="text-xs">{d.actionType}</TableCell>
                  <TableCell className="text-xs font-medium">{d.status}</TableCell>
                  <TableCell className="max-w-md"><pre className="line-clamp-3 text-[11px] whitespace-pre-wrap">{d.summary}</pre>{d.error && <div className="text-[11px] text-red-600">{d.error}</div>}</TableCell>
                  <TableCell className="text-xs">{formatDateTime(d.executedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TabsContent>
      </Tabs>
    </>
  );
}
