import { describe, it, expect } from "vitest";
import { Momo, MockProvider, PaystackProvider, FlutterwaveProvider, HubtelProvider, MtnMomoProvider, parsePhone, MomoError } from "../src/index";
import { hmacHex } from "../src/crypto";

describe("parsePhone", () => {
  it("reads every Ghana format and finds the network", () => {
    for (const p of ["0241234567", "233241234567", "+233 24 123 4567", "00233241234567"]) expect(parsePhone(p)).toEqual({ e164: "233241234567", local: "0241234567", network: "mtn" });
    expect(parsePhone("0201234567").network).toBe("telecel");
    expect(parsePhone("0571234567").network).toBe("airteltigo");
  });
  it("refuses bad numbers", () => {
    expect(() => parsePhone("12345")).toThrow(MomoError);
    expect(() => parsePhone("0311234567")).toThrow(/MTN, Telecel or AirtelTigo/);
  });
});

describe("Momo with the sandbox", () => {
  it("runs a payment from pending to success", async () => {
    let t = 0;
    const momo = new Momo(new MockProvider({ approveAfterMs: 1000, now: () => t }));
    const c = await momo.charge({ amount: 20, phone: "0241234567", reference: "r1" });
    expect(c).toMatchObject({ status: "pending", next: "approve_on_phone", network: "mtn", phone: "233241234567" });
    t = 1500;
    expect((await momo.verify("r1")).status).toBe("success");
  });
  it("covers decline and never-approved", async () => {
    const momo = new Momo(new MockProvider({ approveAfterMs: 0 }));
    await momo.charge({ amount: 5, phone: "0241234561", reference: "d" });
    expect((await momo.verify("d")).status).toBe("failed");
    await momo.charge({ amount: 5, phone: "0241234562", reference: "p" });
    expect((await momo.waitFor("p", { timeoutMs: 30, everyMs: 10 })).status).toBe("pending");
  });
  it("treats the same reference as the same payment", async () => {
    const momo = new Momo(new MockProvider());
    const a = await momo.charge({ amount: 5, phone: "0241234567", reference: "same" });
    const b = await momo.charge({ amount: 5, phone: "0241234567", reference: "same" });
    expect(b.providerId).toBe(a.providerId);
  });
  it("falls over to the next provider only when the first couldn't start", async () => {
    const momo = new Momo(new MtnMomoProvider({ apiUser: "u", apiKey: "k", subscriptionKey: "s" }), new MockProvider());
    const c = await momo.charge({ amount: 5, phone: "0201234567", reference: "tel" }); // Telecel: MTN refuses
    expect(c.provider).toBe("mock");
  });
  it("rejects bad amounts", async () => {
    const momo = new Momo(new MockProvider());
    await expect(momo.charge({ amount: 0, phone: "0241234567", reference: "x" })).rejects.toThrow(/Amount/);
    await expect(momo.charge({ amount: 1.005, phone: "0241234567", reference: "x" })).rejects.toThrow(/Amount/);
  });
  it("confirms only correctly signed webhooks", async () => {
    const mock = new MockProvider({ approveAfterMs: 0 });
    const momo = new Momo(mock);
    await momo.charge({ amount: 9, phone: "0241234567", reference: "w" });
    const { body, headers } = await mock.webhookFor("w");
    expect((await momo.confirm("mock", body, headers))?.verified.status).toBe("success");
    expect(await momo.confirm("mock", body.replace("9", "900"), headers)).toBeNull();
  });
});

describe("Paystack", () => {
  const calls: any[] = [];
  const f = (async (u: string, i: any) => {
    calls.push({ u, b: i?.body ? JSON.parse(i.body) : null });
    if (u.endsWith("/charge")) return Response.json({ status: true, data: { reference: "ps1", status: "pay_offline", display_text: "Approve on phone", amount: 2000 } });
    return Response.json({ status: true, data: { reference: "ps1", status: "success", amount: 2000 } });
  }) as any;
  const p = new PaystackProvider({ secretKey: "sk_test_x", fetch: f });
  it("sends a GHS charge in pesewas with Paystack's network code", async () => {
    const c = await new Momo(p).charge({ amount: 20, phone: "0201234567", reference: "ps1" });
    expect(calls[0].b).toMatchObject({ amount: 2000, currency: "GHS", mobile_money: { phone: "0201234567", provider: "vod" } });
    expect(c).toMatchObject({ status: "pending", next: "approve_on_phone", amount: 20 });
    expect((await p.verify("ps1")).status).toBe("success");
  });
  it("checks the HMAC-SHA512 signature", async () => {
    const body = JSON.stringify({ event: "charge.success", data: { reference: "ps1", status: "success", amount: 2000 } });
    const good = new Headers({ "x-paystack-signature": await hmacHex("SHA-512", "sk_test_x", body) });
    expect((await p.parseWebhook(body, good))?.status).toBe("success");
    expect(await p.parseWebhook(body, new Headers({ "x-paystack-signature": "bad" }))).toBeNull();
  });
});

describe("Flutterwave", () => {
  it("uses the Ghana network names and checks verif-hash", async () => {
    let sent: any;
    const f = (async (_u: string, i: any) => { sent = JSON.parse(i.body); return Response.json({ status: "success", data: { id: 7, status: "pending" } }); }) as any;
    const p = new FlutterwaveProvider({ secretKey: "s", webhookHash: "hash123", fetch: f });
    await p.charge({ amount: 10, phone: "233571234567", network: "airteltigo", reference: "fw1" });
    expect(sent).toMatchObject({ network: "TIGO", phone_number: "0571234567", currency: "GHS" });
    const body = JSON.stringify({ data: { tx_ref: "fw1", status: "successful", amount: 10 } });
    expect((await p.parseWebhook(body, new Headers({ "verif-hash": "hash123" })))?.status).toBe("success");
    expect(await p.parseWebhook(body, new Headers({ "verif-hash": "nope" }))).toBeNull();
  });
});

describe("Hubtel and MTN (unsigned callbacks)", () => {
  it("Hubtel re-checks status instead of trusting the callback", async () => {
    const f = (async (u: string) => (u.includes("status") ? Response.json({ data: { status: "Failed", amount: 5 } }) : Response.json({ ResponseCode: "0001", Data: {} }))) as any;
    const p = new HubtelProvider({ clientId: "a", clientSecret: "b", posSalesId: "123", callbackUrl: "https://x.test/cb", fetch: f });
    const e = await p.parseWebhook(JSON.stringify({ Data: { ClientReference: "h1", Status: "Success" } }));
    expect(e?.status).toBe("failed"); // the callback said Success; Hubtel's status API said Failed
  });
  it("MTN gets a token once and maps SUCCESSFUL", async () => {
    let tokens = 0;
    const f = (async (u: string) => {
      if (u.endsWith("/token/")) { tokens++; return Response.json({ access_token: "t", expires_in: 3600 }); }
      if (u.endsWith("/requesttopay")) return new Response(null, { status: 202 });
      return Response.json({ status: "SUCCESSFUL", amount: "5", externalId: "m1" });
    }) as any;
    const p = new MtnMomoProvider({ apiUser: "u", apiKey: "k", subscriptionKey: "s", fetch: f });
    await p.charge({ amount: 5, phone: "233241234567", network: "mtn", reference: "m1" });
    expect((await p.verify("m1")).status).toBe("success");
    expect(tokens).toBe(1);
  });
});
