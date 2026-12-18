import { probeObjectStorage } from "@/lib/neon-storage";

export async function GET() {
  const result = await probeObjectStorage();
  return Response.json({ ok: true, ...result });
}
