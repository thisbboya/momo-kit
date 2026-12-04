import { hmacHex, safeEqual } from "../crypto";
import { MomoError, type Charge, type Network, type Provider, type Status, type WebhookEvent } from "../types";

// Paystack Charge API, mobile money (Ghana). Docs: https://paystack.com/docs/payments/payment-channels/#mobile-money
const NET: Record<Network, string> = { mtn: "mtn", telecel: "vod", airteltigo: "atl" };
const status = (s: string): Status => (s === "success" ? "success" : ["failed", "abandoned", "reversed"].includes(s) ? "failed" : "pending");

export class PaystackProvider implements Provider {
  readonly name = "paystack";
  constructor(private o: { secretKey: string; fetch?: typeof fetch; base?: string }) {}
  private f(path: string, init: RequestInit = {}) {
    return (this.o.fetch ?? fetch)(`${this.o.base ?? "https://api.paystack.co"}${path}`, {
      ...init, headers: { Authorization: `Bearer ${this.o.secretKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  }
  private map(d: any, fallback: Partial<Charge>): Charge {
    const s = status(d?.status ?? "");
    return {
      provider: this.name, reference: d?.reference ?? fallback.reference!, status: s,
      next: d?.status === "send_otp" ? "enter_otp" : s === "pending" ? "approve_on_phone" : "none",
      message: d?.display_text ?? d?.gateway_response ?? undefined,
      amount: d?.amount != null ? d.amount / 100 : fallback.amount!, currency: "GHS",
      phone: d?.authorization?.mobile_money_number ?? fallback.phone ?? "", network: fallback.network ?? "mtn",
      providerId: d?.id != null ? String(d.id) : undefined, raw: d,
    };
  }

  async charge(i: Parameters<Provider["charge"]>[0]): Promise<Charge> {
    const r = await this.f("/charge", { method: "POST", body: JSON.stringify({
      amount: Math.round(i.amount * 100), currency: "GHS", email: i.email ?? `${i.phone}@momo-kit.invalid`, reference: i.reference,
      mobile_money: { phone: `0${i.phone.slice(3)}`, provider: NET[i.network] },
    }) });
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok || j.status === false) throw new MomoError("provider_error", j.message ?? `Paystack ${r.status}`, this.name, j);
    return this.map(j.data, i);
  }

  async verify(reference: string): Promise<Charge> {
    const r = await this.f(`/transaction/verify/${encodeURIComponent(reference)}`);
    const j = (await r.json().catch(() => ({}))) as any;
    if (r.status === 404) throw new MomoError("not_found", "No payment with that reference.", this.name, j);
    if (!r.ok) throw new MomoError("provider_error", j.message ?? `Paystack ${r.status}`, this.name, j);
    return this.map(j.data, { reference });
  }

  /** Paystack signs the raw body with your secret key: HMAC-SHA512 in x-paystack-signature. */
  async parseWebhook(body: string, headers: Headers): Promise<WebhookEvent | null> {
    const sig = headers.get("x-paystack-signature") ?? "";
    if (!safeEqual(sig, await hmacHex("SHA-512", this.o.secretKey, body))) return null;
    const e = JSON.parse(body);
    if (!String(e.event ?? "").startsWith("charge.")) return null;
    return { provider: this.name, reference: e.data?.reference, status: status(e.data?.status ?? ""), amount: e.data?.amount != null ? e.data.amount / 100 : undefined, raw: e };
  }
}
