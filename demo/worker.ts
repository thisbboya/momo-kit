// Demo site for momo-kit. Uses the sandbox only, so no real money moves.
import { Momo, MockProvider, MomoError, parsePhone } from "../src/index";

interface Env { ASSETS: Fetcher; LIMIT: RateLimit }

// Kept in memory, so a payment can be "lost" if Cloudflare moves you to another server.
// Fine for a demo. In a real app the provider holds the state.
const momo = new Momo(new MockProvider({ approveAfterMs: 6000 }));

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const ip = req.headers.get("cf-connecting-ip") ?? "x";
    if (!(await env.LIMIT.limit({ key: ip })).success) return json({ error: "Slow down a bit." }, 429);
    try {
      if (url.pathname === "/api/phone") return json(parsePhone(url.searchParams.get("n") ?? ""));
      if (url.pathname === "/api/charge" && req.method === "POST") {
        const b = (await req.json().catch(() => ({}))) as { phone?: string; amount?: number };
        const reference = `demo_${crypto.randomUUID().slice(0, 8)}`;
        return json(await momo.charge({ phone: String(b.phone ?? ""), amount: Number(b.amount), reference }));
      }
      if (url.pathname === "/api/status") return json(await momo.verify(url.searchParams.get("ref") ?? ""));
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof MomoError) return json({ error: e.message, code: e.code }, 400);
      return json({ error: "Something broke." }, 500);
    }
  },
};
