import { MomoError, type Network } from "./types";

// Ghana mobile-money prefixes (after the leading 0). Telecel was Vodafone Cash.
const PREFIX: Record<string, Network> = {
  "24": "mtn", "25": "mtn", "53": "mtn", "54": "mtn", "55": "mtn", "59": "mtn",
  "20": "telecel", "50": "telecel",
  "26": "airteltigo", "27": "airteltigo", "56": "airteltigo", "57": "airteltigo",
};

/** Returns the number as 233XXXXXXXXX (no plus) and its network. */
export function parsePhone(input: string): { e164: string; local: string; network: Network } {
  let d = input.replace(/[^\d]/g, "");
  if (d.startsWith("00233")) d = d.slice(2);
  if (d.startsWith("233")) d = d.slice(3);
  if (d.startsWith("0")) d = d.slice(1);
  if (!/^\d{9}$/.test(d)) throw new MomoError("invalid_phone", "Enter a Ghana mobile number with 10 digits, like 024 123 4567.");
  const network = PREFIX[d.slice(0, 2)];
  if (!network) throw new MomoError("invalid_phone", "That number isn't on MTN, Telecel or AirtelTigo.");
  return { e164: `233${d}`, local: `0${d}`, network };
}

export function checkAmount(a: number) {
  if (!Number.isFinite(a) || a <= 0 || Math.round(a * 100) !== a * 100) throw new MomoError("invalid_amount", "Amount must be above 0 with at most 2 decimal places.");
  return Math.round(a * 100);
}
