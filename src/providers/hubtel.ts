import { MomoError, type Charge, type Network, type Provider, type Status, type WebhookEvent } from "../types";

// Hubtel Receive Money (direct debit). Docs: https://developers.hubtel.com
const NET: Record<Network, string> = { mtn: "mtn-gh", telecel: "vodafone-gh", airteltigo: "tigo-gh" };
const status = (s: string): Status => (/^(success|paid)/i.test(s) ? "success" : /fail|declin|cancel|expire/i.test(s) ? "failed" : "pending");

export class HubtelProvider implements Provider {
  readonly name = "hubtel";
  constructor(private o: { clientId: string; clientSecret: string; posSalesId: string; callbackUrl: string; fetch?: typeof fetch }) {}
  private auth() { return `Basic ${btoa(`${this.o.clientId}:${this.o.clientSecret}`)}`; }
  private f(url: string, init: RequestInit = {}) {
    return (this.o.fetch ?? fetch)(url, { ...init, headers: { Authorization: this.auth(), "Content-Type": "application/json", ...(init.headers ?? {}) } });
  }

  async charge(i: Parameters<Provider["charge"]>[0]): Promise<Charge> {
    const r = await this.f(`https://rmp.hubtel.com/merchantaccount/merchants/${encodeURIComponent(this.o.posSalesId)}/receive/mobilemoney`, { method: "POST", body: JSON.stringify({
      CustomerMsisdn: i.phone, Channel: NET[i.network], Amount: i.amount, PrimaryCallbackUrl: this.o.callbackUrl,
      Description: i.description ?? "Payment", ClientReference: i.reference, CustomerEmail: i.email,
    }) });
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok || !["0000", "0001"].includes(String(j.ResponseCode))) throw new MomoError("provider_error", j.Message ?? `Hubtel ${r.status}`, this.name, j);
    return { provider: this.name, reference: i.reference, status: "pending", next: "approve_on_phone", message: j.Data?.Description ?? "Approve the payment on your phone.",
      amount: i.amount, currency: "GHS", phone: i.phone, network: i.network, providerId: j.Data?.TransactionId, raw: j };
  }

  async verify(reference: string): Promise<Charge> {
    const r = await this.f(`https://api-txnstatus.hubtel.com/transactions/${encodeURIComponent(this.o.posSalesId)}/status?clientReference=${encodeURIComponent(reference)}`);
    const j = (await r.json().catch(() => ({}))) as any;
    if (r.status === 404) throw new MomoError("not_found", "No payment with that reference.", this.name, j);
    if (!r.ok) throw new MomoError("provider_error", j.message ?? `Hubtel ${r.status}`, this.name, j);
    const d = j.data ?? j.Data ?? {};
    const s = status(d.status ?? d.Status ?? "");
    return { provider: this.name, reference, status: s, next: s === "pending" ? "approve_on_phone" : "none", amount: d.amount ?? d.Amount,
      currency: "GHS", phone: "", network: "mtn", providerId: d.transactionId ?? d.TransactionId, raw: d };
  }

  /**
   * Hubtel callbacks carry no signature. Never trust them: momo-kit returns the reference
   * from the callback but always re-checks the status with Hubtel before reporting it.
   */
  async parseWebhook(body: string): Promise<WebhookEvent | null> {
    const e = JSON.parse(body);
    const ref = e.Data?.ClientReference ?? e.data?.clientReference;
    if (!ref) return null;
    const v = await this.verify(ref).catch(() => null);
    if (!v) return null;
    return { provider: this.name, reference: ref, status: v.status, amount: v.amount, raw: e };
  }
}
