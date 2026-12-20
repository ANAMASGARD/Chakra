import { probeObjectStorage } from "@/lib/neon-storage";

export async function GET() {
  // These write probes are for local development. Production storage lives in FastAPI.
  if (process.env.VERCEL) return new Response(null, { status: 404 });
  const result = await probeObjectStorage();
  return Response.json({ ok: true, ...result });
}
