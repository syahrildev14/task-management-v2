/**
 * MODUL       : src/app/(app)/workload/recommend/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Assignment Recommendation — simulasi kandidat terbaik untuk estimasi/deadline/kategori tertentu.
 */
import { requirePageAnyAuth } from "@/server/auth/session";
import { db } from "@/server/db";
import { PageHeader } from "@/components/common";
import { RecommendTool } from "./tool";

export const metadata = { title: "Rekomendasi Assignee" };

export default async function RecommendPage() {
  const ctx = await requirePageAnyAuth(["workload.recommend", "task.assign"]);
  const categories = await db.taskCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, name: true } });
  return (
    <>
      <PageHeader title="Rekomendasi Assignee" description="Kandidat diurutkan berdasarkan kapasitas sebelum deadline (45%), utilisasi (20%), skill (15%), overdue (10%), riwayat tepat waktu (10%). Bobot dapat dikalibrasi." />
      <RecommendTool categories={categories} />
    </>
  );
}
