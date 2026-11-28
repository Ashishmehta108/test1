import { aliasedTable, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { leads, users } from "@/db/schema";
import { getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { LEAD_FIELDS, leadWhere, leadState, readLeadFilters } from "@/lib/leads";

export const dynamic = "force-dynamic";

const MAX_EXPORT_ROWS = 50_000;

// GET /leads/export?<same filters as the page> — admin only. The leads as a spreadsheet file.
export async function GET(req: Request) {
  const me = await getUser();
  if (!me) return new Response("Please sign in.", { status: 401, headers: { "Cache-Control": "no-store" } });
  if (me.role !== "admin") return new Response("Only an admin can download the lead list.", { status: 403, headers: { "Cache-Control": "no-store" } });

  const filters = readLeadFilters(new URL(req.url).searchParams);
  const db = await getDb();
  const holder = aliasedTable(users, "holder");
  const found = await db
    .select({ lead: leads, heldByName: holder.name })
    .from(leads)
    .leftJoin(holder, eq(holder.id, leads.heldBy))
    .where(leadWhere(filters, me.id))
    .orderBy(desc(leads.createdAt))
    .limit(MAX_EXPORT_ROWS);

  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
  const rows: string[][] = [[...LEAD_FIELDS.map((f) => f.label), "Status", "Held or contacted by", "Contacted on"]];
  const now = Date.now();
  for (const { lead, heldByName } of found) {
    const state = leadState(lead, now);
    rows.push([
      ...LEAD_FIELDS.map((f) => (lead[f.key] as string | null) ?? ""),
      state,
      state === "open" ? "" : (heldByName ?? ""),
      day(lead.contactedAt),
    ]);
  }

  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
