import { hmacHex, safeEqual } from "../crypto";
import { MomoError, type Charge, type Provider, type Status, type WebhookEvent } from "../types";

/**
 * Fake provider for testing. No money, no accounts.
 * The last digit of the phone number decides what happens:
 *   ends in 1 → customer declines (failed)
 *   ends in 2 → stays pending forever (customer never approves)
 *   ends in 3 → provider error when charging
 *   anything else → succeeds after `approveAfterMs`
 */
export class MockProvider implements Provider {
  readonly name = "mock";
  private store = new Map<string, Charge & { at: number }>();
  constructor(private opts: { approveAfterMs?: number; webhookSecret?: string; now?: () => number } = {}) {}
  private now() { return this.opts.now?.() ?? Date.now(); }

  async charge(i: Parameters<Provider["charge"]>[0]): Promise<Charge> {
    const prev = this.store.get(i.reference);
    if (prev) return this.verify(i.reference); // same reference = same payment
    const last = i.phone.slice(-1);
    if (last === "3") throw new MomoError("provider_error", "Sandbox: the network is not responding.", this.name);
    const c = { provider: this.name, reference: i.reference, status: "pending" as Status, next: "approve_on_phone" as const, message: "Approve the payment on your phone.", amount: i.amount, currency: "GHS" as const, phone: i.phone, network: i.network, providerId: `mock_${i.reference}`, at: this.now() };
    this.store.set(i.reference, c);
    const { at, ...out } = c;
    return out;
  }

  async verify(reference: string): Promise<Charge> {
    const c = this.store.get(reference);
    if (!c) throw new MomoError("not_found", "No payment with that reference.", this.name);
    if (c.status === "pending") {
      const last = c.phone.slice(-1);
      if (last === "1") Object.assign(c, { status: "failed", next: "none", message: "The customer declined." });
      else if (last !== "2" && this.now() - c.at >= (this.opts.approveAfterMs ?? 3000)) Object.assign(c, { status: "success", next: "none", message: "Paid." });
    }
    const { at, ...out } = c;
    return out;
  }

  /** Builds a signed webhook like the real providers send, for testing your handler. */
  async webhookFor(reference: string): Promise<{ body: string; headers: Headers }> {
    const c = await this.verify(reference);
    const body = JSON.stringify({ event: "charge.updated", data: { reference, status: c.status, amount: c.amount } });
    return { body, headers: new Headers({ "x-mock-signature": await hmacHex("SHA-256", this.opts.webhookSecret ?? "mock-secret", body) }) };
  }

  async parseWebhook(body: string, headers: Headers): Promise<WebhookEvent | null> {
    const sig = headers.get("x-mock-signature") ?? "";
    if (!safeEqual(sig, await hmacHex("SHA-256", this.opts.webhookSecret ?? "mock-secret", body))) return null;
    const d = JSON.parse(body).data;
    return { provider: this.name, reference: d.reference, status: d.status, amount: d.amount, raw: JSON.parse(body) };
  }
}
