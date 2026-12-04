# momo-kit

Take mobile money payments in Ghana from TypeScript. Works with Paystack, Flutterwave, Hubtel and MTN MoMo, and the code is the same whichever one you use.

Demo (sandbox, no real money): https://momo-kit.safeship.workers.dev

I kept rewriting the same MoMo code for every project: work out the network from the number, call the provider, poll, check the webhook. So I put it in one place.

## Install

Not on npm yet. Copy `src/` into your project or install from GitHub:

```
npm i github:thisbboya/momo-kit
```

No dependencies. Runs on Cloudflare Workers, Node 18+, Deno and Bun (anything with `fetch` and Web Crypto).

## Usage

```ts
import { Momo, PaystackProvider } from "momo-kit";

const momo = new Momo(new PaystackProvider({ secretKey: env.PAYSTACK_SECRET }));

const charge = await momo.charge({ amount: 20, phone: "024 123 4567", reference: "order_42" });
// charge.status === "pending", charge.next === "approve_on_phone"
// tell the customer to approve on their phone

const done = await momo.waitFor("order_42"); // polls until it's not pending (2 min max by default)
if (done.status === "success") {
  // give them their stuff
}
```

Amounts are in cedis (20 means GHS 20.00). Phone numbers can be written any normal way: `0241234567`, `+233 24 123 4567`, `233241234567`.

### Webhooks

```ts
const event = await momo.confirm("paystack", await req.text(), req.headers);
if (!event) return new Response("bad signature", { status: 401 });
if (event.status === "success") markPaid(event.reference);
```

`confirm` checks the signature and then asks the provider for the status again, so a faked webhook can't mark an order as paid. Hubtel and MTN don't sign their callbacks at all, so for those the re-check is the only thing you can trust.

### More than one provider

```ts
const momo = new Momo(new MtnMomoProvider({ ... }), new PaystackProvider({ ... }));
```

If the first one can't start the charge (it's down, or MTN gets a Telecel number), the next one is tried. It never retries a charge that might have gone through.

### Phone numbers

```ts
import { parsePhone } from "momo-kit";
parsePhone("055 123 4567"); // { e164: "233551234567", local: "0551234567", network: "mtn" }
```

| Network | Prefixes |
| --- | --- |
| MTN | 024, 025, 053, 054, 055, 059 |
| Telecel | 020, 050 |
| AirtelTigo | 026, 027, 056, 057 |

## Providers

| | Setup | Webhook check |
| --- | --- | --- |
| `PaystackProvider` | `secretKey` | HMAC-SHA512 (`x-paystack-signature`) |
| `FlutterwaveProvider` | `secretKey`, `webhookHash` | `verif-hash` header |
| `HubtelProvider` | `clientId`, `clientSecret`, `posSalesId`, `callbackUrl` | not signed, re-checked |
| `MtnMomoProvider` | `apiUser`, `apiKey`, `subscriptionKey`, `environment` | not signed, re-checked |
| `MockProvider` | nothing | HMAC-SHA256 (`x-mock-signature`) |

The adapters are written from each provider's public docs and tested against mocked responses. I haven't run all of them against live accounts, so try yours in the provider's test mode before going live. If something's off, open an issue or a PR.

MTN's sandbox only takes EUR, so momo-kit sends EUR when `environment` is `"sandbox"` and GHS otherwise.

## Testing without a provider

`MockProvider` acts like a real one. The last digit of the phone number picks what happens:

- `1` the customer declines
- `2` stays pending forever
- `3` the provider errors when charging
- anything else succeeds after `approveAfterMs` (3 seconds by default)

`mock.webhookFor(reference)` gives you a signed webhook body and headers to feed to your handler.

## Errors

Everything throws `MomoError` with a `code`: `invalid_phone`, `invalid_amount`, `provider_error`, `not_found` or `unsupported`.

## Development

```
npm install
npm test
npm run dev      # demo site on localhost
```

## License

MIT
