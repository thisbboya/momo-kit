/**
 * momo-kit: mobile money payments in Ghana, same code for every provider.
 *
 *   const momo = new Momo(new PaystackProvider({ secretKey }));
 *   const c = await momo.charge({ amount: 20, phone: "024 123 4567", reference: "order_42" });
 *   // c.next === "approve_on_phone" → tell the customer to approve
 *   const done = await momo.waitFor("order_42");   // polls verify() until success/failed
 *
 * Don't give anything away on a webhook alone. confirm() asks the provider
 * for the real status before it returns.
 */
import { checkAmount, parsePhone } from "./phone";
import { MomoError, type Charge, type ChargeInput, type Provider, type WebhookEvent } from "./types";

export * from "./types";
export { parsePhone } from "./phone";
export { MockProvider } from "./providers/mock";
export { PaystackProvider } from "./providers/paystack";
export { FlutterwaveProvider } from "./providers/flutterwave";
export { HubtelProvider } from "./providers/hubtel";
export { MtnMomoProvider } from "./providers/mtn";

export class Momo {
  /** Providers in order: if the first fails to start a charge, the next is tried. */
  private providers: Provider[];
  constructor(...providers: Provider[]) {
    if (!providers.length) throw new Error("momo-kit: pass at least one provider");
    this.providers = providers;
  }

  async charge(input: ChargeInput): Promise<Charge> {
    checkAmount(input.amount);
    const p = parsePhone(input.phone);
    const network = input.network ?? p.network;
    let last: unknown;
    for (const prov of this.providers) {
      try {
        return await prov.charge({ ...input, phone: p.e164, network, currency: "GHS" });
      } catch (e) {
        last = e;
        // Only move on when the provider couldn't start it; never retry a charge that may have gone through.
        if (!(e instanceof MomoError) || !["provider_error", "unsupported"].includes(e.code)) throw e;
      }
    }
    throw last;
  }

  /** The provider's true status for a payment. */
  async verify(reference: string, provider?: string): Promise<Charge> {
    const list = provider ? this.providers.filter((p) => p.name === provider) : this.providers;
    let last: unknown = new MomoError("not_found", "No payment with that reference.");
    for (const p of list) {
      try { return await p.verify(reference); } catch (e) { last = e; if (!(e instanceof MomoError && e.code === "not_found")) throw e; }
    }
    throw last;
  }

  /** Polls until the payment is no longer pending, or the time runs out. */
  async waitFor(reference: string, o: { timeoutMs?: number; everyMs?: number; provider?: string } = {}): Promise<Charge> {
    const end = Date.now() + (o.timeoutMs ?? 120_000);
    for (;;) {
      const c = await this.verify(reference, o.provider);
      if (c.status !== "pending" || Date.now() >= end) return c;
      await new Promise((r) => setTimeout(r, o.everyMs ?? 4000));
    }
  }

  /**
   * Handles a provider webhook safely: checks the signature, then re-verifies with the provider.
   * Returns null for forged or unknown requests (answer them with 401 and do nothing).
   */
  async confirm(provider: string, body: string, headers: Headers): Promise<(WebhookEvent & { verified: Charge }) | null> {
    const p = this.providers.find((x) => x.name === provider);
    if (!p) return null;
    const e = await p.parseWebhook(body, headers);
    if (!e?.reference) return null;
    const verified = await p.verify(e.reference);
    return { ...e, status: verified.status, verified };
  }
}
