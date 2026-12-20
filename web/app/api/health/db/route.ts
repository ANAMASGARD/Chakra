import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { dbHealthChecks } from "@/db/schema";

export async function GET() {
  // These write probes are for local development. Production storage lives in FastAPI.
  if (process.env.VERCEL) return new Response(null, { status: 404 });
  const db = getDb();
  const inserted = await db
    .insert(dbHealthChecks)
    .values({ source: "api-health/db" })
    .returning({ id: dbHealthChecks.id });

  const [latest] = await db
    .select({
      id: dbHealthChecks.id,
      source: dbHealthChecks.source,
      checkedAt: dbHealthChecks.checkedAt,
    })
    .from(dbHealthChecks)
    .orderBy(desc(dbHealthChecks.id))
    .limit(1);

  return Response.json({
    ok: true,
    insertedId: inserted[0]?.id ?? null,
    latest,
  });
}
