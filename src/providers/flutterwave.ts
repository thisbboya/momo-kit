import { safeEqual } from "../crypto";
import { MomoError, type Charge, type Network, type Provider, type Status, type WebhookEvent } from "../types";

// Flutterwave v3 "mobile_money_ghana" charge. Docs: https://developer.flutterwave.com/docs/collecting-payments/mobile-money
const NET: Record<Network, string> = { mtn: "MTN", telecel: "VODAFONE", airteltigo: "TIGO" };
const status = (s: string): Status => (/^success/i.test(s) ? "success" : /fail|cancel/i.test(s) ? "failed" : "pending");

export class FlutterwaveProvider implements Provider {
  readonly name = "flutterwave";
  constructor(private o: { secretKey: string; webhookHash: string; fetch?: typeof fetch; base?: string }) {}
  private f(path: string, init: RequestInit = {}) {
    return (this.o.fetch ?? fetch)(`${this.o.base ?? "https://api.flutterwave.com/v3"}${path}`, {
      ...init, headers: { Authorization: `Bearer ${this.o.secretKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  }

  async charge(i: Parameters<Provider["charge"]>[0]): Promise<Charge> {
    const r = await this.f("/charges?type=mobile_money_ghana", { method: "POST", body: JSON.stringify({
      tx_ref: i.reference, amount: i.amount, currency: "GHS", network: NET[i.network], phone_number: `0${i.phone.slice(3)}`,
      email: i.email ?? `${i.phone}@momo-kit.invalid`,
    }) });
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok || j.status === "error") throw new MomoError("provider_error", j.message ?? `Flutterwave ${r.status}`, this.name, j);
    // Ghana MoMo answers with "pending" and the customer approves on their phone (or via a redirect for some networks).
    return { provider: this.name, reference: i.reference, status: status(j.data?.status ?? "pending"), next: "approve_on_phone",
      message: j.meta?.authorization?.note ?? j.message, amount: i.amount, currency: "GHS", phone: i.phone, network: i.network,
      providerId: j.data?.id != null ? String(j.data.id) : undefined, raw: j };
  }

  async verify(reference: string): Promise<Charge> {
    const r = await this.f(`/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`);
    const j = (await r.json().catch(() => ({}))) as any;
    if (r.status === 404 || (j.status === "error" && /no transaction/i.test(j.message ?? ""))) throw new MomoError("not_found", "No payment with that reference.", this.name, j);
    if (!r.ok) throw new MomoError("provider_error", j.message ?? `Flutterwave ${r.status}`, this.name, j);
    const d = j.data ?? {};
    const s = status(d.status ?? "");
    return { provider: this.name, reference, status: s, next: s === "pending" ? "approve_on_phone" : "none", amount: d.amount, currency: "GHS",
      phone: String(d.customer?.phone_number ?? ""), network: "mtn", providerId: d.id != null ? String(d.id) : undefined, raw: d };
  }

  /** Flutterwave sends your dashboard "secret hash" back in the verif-hash header. */
  async parseWebhook(body: string, headers: Headers): Promise<WebhookEvent | null> {
    if (!safeEqual(headers.get("verif-hash") ?? "", this.o.webhookHash)) return null;
    const e = JSON.parse(body);
    const d = e.data ?? e;
    return { provider: this.name, reference: d.tx_ref ?? d.txRef, status: status(d.status ?? ""), amount: d.amount, raw: e };
  }
}
