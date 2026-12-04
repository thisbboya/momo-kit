const $ = (id) => document.getElementById(id);
const NAMES = { mtn: "MTN", telecel: "Telecel", airteltigo: "AirtelTigo" };
let timer;

async function api(path, opts) {
  const r = await fetch(path, opts);
  return r.json();
}

async function showNetwork() {
  const n = $("phone").value.trim();
  if (n.replace(/\D/g, "").length < 9) { $("net").textContent = ""; return; }
  const p = await api("/api/phone?n=" + encodeURIComponent(n));
  $("net").innerHTML = p.error ? p.error : `<b>${NAMES[p.network]}</b> · ${p.e164}`;
}

function show(status, text) {
  $("out").hidden = false;
  $("out").innerHTML = `<span class="dot ${status}"></span><span></span>`;
  $("out").lastChild.textContent = text;
}

async function pay() {
  clearTimeout(timer);
  $("pay").disabled = true;
  const c = await api("/api/charge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: $("phone").value, amount: Number($("amount").value) }) });
  if (c.error) { show("error", c.error); $("pay").disabled = false; return; }
  show("pending", `Sent. ${c.message}`);
  poll(c.reference);
}

async function poll(ref, tries = 0) {
  const c = await api("/api/status?ref=" + ref);
  if (c.error) { show("error", c.error); $("pay").disabled = false; return; }
  if (c.status === "pending" && tries < 10) { timer = setTimeout(() => poll(ref, tries + 1), 2000); return; }
  const text = c.status === "success" ? `Paid GHS ${c.amount.toFixed(2)}.` : c.status === "failed" ? c.message : "Still waiting. In a real app you'd stop here and let the webhook finish it.";
  show(c.status, text);
  $("pay").disabled = false;
}

$("phone").addEventListener("input", () => { clearTimeout(window._t); window._t = setTimeout(showNetwork, 250); });
$("pay").addEventListener("click", pay);
showNetwork();
