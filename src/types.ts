export type Network = "mtn" | "telecel" | "airteltigo";
export type Status = "pending" | "success" | "failed";

export type ChargeInput = {
  /** Amount in the major unit, e.g. 12.5 = GH₵12.50. */
  amount: number;
  currency?: "GHS";
  /** Any Ghana format: 0241234567, 233241234567, +233 24 123 4567. */
  phone: string;
  /** Optional: detected from the number when left out. */
  network?: Network;
  /** Your unique id for this payment. Reuse it to retry safely. */
  reference: string;
  email?: string;
  description?: string;
};

export type Charge = {
  provider: string;
  reference: string;
  status: Status;
  /** What the customer must do next. */
  next?: "approve_on_phone" | "enter_otp" | "none";
  message?: string;
  amount: number;
  currency: "GHS";
  phone: string;
  network: Network;
  /** The provider's own id, when it gives one. */
  providerId?: string;
  raw?: unknown;
};

export type WebhookEvent = { provider: string; reference: string; status: Status; amount?: number; raw: unknown };

export interface Provider {
  readonly name: string;
  charge(input: Required<Pick<ChargeInput, "amount" | "phone" | "network" | "reference">> & ChargeInput): Promise<Charge>;
  /** Asks the provider for the true status. Always do this before giving value. */
  verify(reference: string): Promise<Charge>;
  /** Checks the signature and returns the event, or null if it is forged or unknown. */
  parseWebhook(body: string, headers: Headers): Promise<WebhookEvent | null>;
}

export class MomoError extends Error {
  constructor(public code: "invalid_phone" | "invalid_amount" | "provider_error" | "not_found" | "unsupported", message: string, public provider?: string, public raw?: unknown) {
    super(message);
  }
}
