import { MomoError, type Charge, type Provider, type Status, type WebhookEvent } from "../types";

// MTN MoMo Open API, Collection product (Request to Pay). Docs: https://momodeveloper.mtn.com
// MTN only: Telecel and AirtelTigo numbers are refused.
const status = (s: string): Status => (s === "SUCCESSFUL" ? "success" : s === "FAILED" || s === "REJECTED" || s === "TIMEOUT" ? "failed" : "pending");

export class MtnMomoProvider implements Provider {
  readonly name = "mtn";
  private token?: { value: string; until: number };
  // MTN identifies payments by a UUID you choose (X-Reference-Id); we keep your reference ↔ UUID here
  // in memory. In production, store this mapping (or use UUIDs as your references).
  private ids = new Map<string, string>();
  constructor(private o: { apiUser: string; apiKey: string; subscriptionKey: string; environment?: "sandbox" | "mtnghana"; base?: string; callbackUrl?: string; fetch?: typeof fetch }) {}
  private get base() { return this.o.base ?? (this.o.environment === "mtnghana" ? "https://proxy.momoapi.mtn.com" : "https://sandbox.momodeveloper.mtn.com"); }
  private get env() { return this.o.environment ?? "sandbox"; }
  private get f() { return this.o.fetch ?? fetch; }

  private async bearer() {
    if (this.token && this.token.until > Date.now() + 30_000) return this.token.value;
    const r = await this.f(`${this.base}/collection/token/`, { method: "POST", headers: { Authorization: `Basic ${btoa(`${this.o.apiUser}:${this.o.apiKey}`)}`, "Ocp-Apim-Subscription-Key": this.o.subscriptionKey } });
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok || !j.access_token) throw new MomoError("provider_error", "MTN token request failed. Check your API user, key and subscription key.", this.name, j);
    this.token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }
  private uuidFor(ref: string) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ref)) return ref;
    let id = this.ids.get(ref);
    if (!id) { id = crypto.randomUUID(); this.ids.set(ref, id); }
    return id;
  }

  async charge(i: Parameters<Provider["charge"]>[0]): Promise<Charge> {
    if (i.network !== "mtn") throw new MomoError("unsupported", "MTN MoMo can only charge MTN numbers.", this.name);
    const id = this.uuidFor(i.reference);
    const r = await this.f(`${this.base}/collection/v1_0/requesttopay`, { method: "POST", headers: {
      Authorization: `Bearer ${await this.bearer()}`, "X-Reference-Id": id, "X-Target-Environment": this.env,
      "Ocp-Apim-Subscription-Key": this.o.subscriptionKey, "Content-Type": "application/json", ...(this.o.callbackUrl ? { "X-Callback-Url": this.o.callbackUrl } : {}),
    }, body: JSON.stringify({ amount: String(i.amount), currency: this.env === "sandbox" ? "EUR" : "GHS", externalId: i.reference,
      payer: { partyIdType: "MSISDN", partyId: i.phone }, payerMessage: i.description ?? "Payment", payeeNote: i.reference }) });
    if (r.status !== 202) throw new MomoError("provider_error", `MTN request to pay failed (${r.status}).`, this.name, await r.text().catch(() => ""));
    return { provider: this.name, reference: i.reference, status: "pending", next: "approve_on_phone", message: "Approve the payment on your phone (dial *170# if no prompt appears).",
      amount: i.amount, currency: "GHS", phone: i.phone, network: "mtn", providerId: id };
  }

  async verify(reference: string): Promise<Charge> {
    const id = this.uuidFor(reference);
    const r = await this.f(`${this.base}/collection/v1_0/requesttopay/${id}`, { headers: { Authorization: `Bearer ${await this.bearer()}`, "X-Target-Environment": this.env, "Ocp-Apim-Subscription-Key": this.o.subscriptionKey } });
    const j = (await r.json().catch(() => ({}))) as any;
    if (r.status === 404) throw new MomoError("not_found", "No payment with that reference.", this.name, j);
    if (!r.ok) throw new MomoError("provider_error", `MTN status check failed (${r.status}).`, this.name, j);
    const s = status(j.status ?? "");
    return { provider: this.name, reference, status: s, next: s === "pending" ? "approve_on_phone" : "none", message: j.reason,
      amount: Number(j.amount ?? 0), currency: "GHS", phone: j.payer?.partyId ?? "", network: "mtn", providerId: id, raw: j };
  }

  /** MTN callbacks are not signed: like Hubtel, the status is always re-checked with MTN. */
  async parseWebhook(body: string): Promise<WebhookEvent | null> {
    const e = JSON.parse(body);
    const ref = e.externalId;
    if (!ref) return null;
    const v = await this.verify(ref).catch(() => null);
    return v ? { provider: this.name, reference: ref, status: v.status, amount: v.amount, raw: e } : null;
  }
}
