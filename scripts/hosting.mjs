// Verzamelt verbruik, snelheid en kosten van de hosting voor het dashboard.
// Gebruik: node scripts/hosting.mjs [vorige-data.json] > data.json
// Werkt alleen waar de netwerkproxy de toegang tot Vercel en Turso regelt; er staan hier geen sleutels in.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { BUDGET } from "../src/usage.js";

const V = "https://api.vercel.com", T = "https://api.turso.tech/v1", SITE = "https://platenkast.mahles.nl";
const PRICE = { "claude-opus-5-6": [4, 20] }; // dollar per miljoen tokens: invoer, uitvoer
const GUESS = { input: 2900, output: 300 }; // schatting per scan, tot er gemeten is
const curl = (...a) => execFileSync("curl", ["-s", "-m", "25", ...a], { encoding: "utf8", maxBuffer: 5e7 });
const get = (url, ...a) => {
  const d = JSON.parse(curl(...a, url));
  if (d.error) throw new Error(`${new URL(url).pathname}: ${d.error.message ?? d.error}`);
  return d;
};
const local = (t) => new Date(t).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const sum = (list, ...keys) => list.reduce((n, x) => n + keys.reduce((m, k) => m + (x[k] ?? 0), 0), 0);
const now = new Date(), DAY = 864e5;
const problems = [];
const attempt = (name, fn) => { try { return fn(); } catch (e) { problems.push(`${name}: ${String(e.message).split("\n")[0].replace(/Bearer \S+/g, "").slice(0, 160)}`); return null; } };

const vercel = attempt("Vercel", () => {
  const team = get(`${V}/v2/teams`).teams[0];
  const range = `teamId=${team.id}&from=${new Date(now - 29 * DAY).toISOString().slice(0, 10)}T00:00:00.000Z&to=${now.toISOString().slice(0, 10)}T23:59:59.999Z`;
  const use = get(`${V}/v2/usage?${range}&type=requests`).data, builds = get(`${V}/v2/usage?${range}&type=builds`).data;
  const gb = ["successful", "error", "timeout"].map((k) => `function_execution_${k}_gb_hours`);
  const calls = ["successful", "error", "timeout"].map((k) => `function_invocation_${k}_count`);
  const share = {};
  for (const d of use) for (const b of d.breakdown?.requests ?? []) share[b.title] = (share[b.title] ?? 0) + (b.percent / 100) * sum([d], "request_hit_count", "request_miss_count");
  return {
    plan: team.billing.plan, paused: Boolean(team.softBlock || team.blocked),
    requests: sum(use, "request_hit_count", "request_miss_count"), calls: sum(use, ...calls), failed: sum(use, calls[1], calls[2]),
    bytes: sum(use, "bandwidth_outgoing_bytes"), gbHours: sum(use, ...gb), builds: sum(builds, "build_completed_count", "build_failed_count"), buildsFailed: sum(builds, "build_failed_count"),
    deploys24h: get(`${V}/v6/deployments?teamId=${team.id}&limit=100&since=${now - DAY}`).deployments.length,
    days: use.map((d) => ({ day: d.date.slice(0, 10), requests: sum([d], "request_hit_count", "request_miss_count"), calls: sum([d], ...calls), bytes: d.bandwidth_outgoing_bytes ?? 0 })),
    projects: Object.entries(share).map(([name, n]) => ({ name, requests: Math.round(n) })).sort((a, b) => b.requests - a.requests),
  };
});

const turso = attempt("Turso", () => {
  const org = get(`${T}/organizations`)[0], O = `${T}/organizations/${org.slug}`;
  const month = `${now.toISOString().slice(0, 7)}-01T00:00:00Z`;
  const u = (from) => get(`${O}/usage?from=${from}&to=${now.toISOString().slice(0, 19)}Z`).organization.usage;
  const m = u(month), plan = get(`${O}/plans`).plans.find((p) => p.name === org.plan_id);
  return { plan: org.plan_id, price: Number(plan.price), blocked: org.blocked_reads || org.blocked_writes, rowsRead: m.rows_read, rowsWritten: m.rows_written, storage: m.storage_bytes, databases: m.databases, quota: plan.quotas, O };
});

const app = attempt("Database", () => {
  const db = `${turso.O}/databases/platenkast`, host = get(db).database.Hostname;
  const { jwt } = get(`${db}/auth/tokens?expiration=10m&authorization=read-only`, "-X", "POST");
  const ask = (sql) => {
    const body = JSON.stringify({ requests: [{ type: "execute", stmt: { sql } }, { type: "close" }] });
    const r = JSON.parse(execFileSync("curl", ["-s", "-m", "25", "-K", "-", "-H", "Content-Type: application/json", "-d", body, `https://${host}/v2/pipeline`], { encoding: "utf8", input: `header = "Authorization: Bearer ${jwt}"\n` })).results[0];
    if (r.type !== "ok") throw new Error(r.error?.message ?? "vraag mislukt");
    return r.response.result.rows.map((row) => row.map((c) => (c.type === "integer" ? Number(c.value) : c.value)));
  };
  const has = ask("SELECT COUNT(*) FROM sqlite_master WHERE name = 'claude_usage'")[0][0];
  const from = local(now).slice(0, 7);
  return {
    users: ask("SELECT COUNT(*) FROM users")[0][0], items: ask("SELECT COUNT(*) FROM items")[0][0],
    wanted: ask("SELECT COUNT(DISTINCT release_id) FROM items WHERE list = 'wants'")[0][0],
    measured: ask(`SELECT COUNT(*) FROM prices WHERE day = '${local(now)}'`)[0][0],
    scans: ask(`SELECT strftime('%Y-%m', created_at / 1000, 'unixepoch'), COUNT(*) FROM events WHERE type = 'photo' GROUP BY 1`),
    claude: has ? ask(`SELECT substr(day, 1, 7), model, SUM(calls), SUM(input_tokens), SUM(output_tokens) FROM claude_usage GROUP BY 1, 2`) : null, month: from,
  };
});

const claude = app && (() => {
  const cost = (model, i, o) => { const [a, b] = PRICE[model] ?? [4, 20]; return (i * a + o * b) / 1e6; };
  const each = cost("", GUESS.input, GUESS.output), months = {};
  for (const [m, n] of app.scans) months[m] = { month: m, scans: n, dollars: n * each, measured: false };
  for (const [m, model, n, i, o] of app.claude ?? []) {
    if (!months[m]?.measured) months[m] = { month: m, scans: 0, dollars: 0, input: 0, output: 0, measured: true };
    months[m].scans += n; months[m].dollars += cost(model, i, o); months[m].input += i; months[m].output += o;
    if (!PRICE[model]) problems.push(`Prijs van ${model} is onbekend; gerekend met 4 en 20 dollar.`);
  }
  const list = Object.values(months).sort((a, b) => a.month.localeCompare(b.month)), real = list.filter((m) => m.measured && m.scans);
  const perScan = real.length ? sum(real, "dollars") / sum(real, "scans") : each;
  return { month: app.month, months: list, perScan, measured: real.length > 0, logging: app.claude !== null, maxUser: BUDGET / 1e4, maxMonth: (app.users * BUDGET) / 1e4 };
})();

const speed = attempt("Snelheid", () => Object.fromEntries([["page", "/"], ["api", "/api/me"]].map(([k, path]) => {
  const ms = Array.from({ length: 9 }, () => { const [code, t] = curl("-o", "/dev/null", "-w", "%{http_code} %{time_starttransfer}", SITE + path).split(" "); if (code !== "200") throw new Error(`${path} gaf ${code}`); return Math.round(Number(t) * 1000); });
  const sorted = [...ms].sort((a, b) => a - b);
  return [k, { first: ms[0], middle: sorted[4], slowest: sorted[8] }];
})));

let history = [];
try { history = JSON.parse(readFileSync(process.argv[2], "utf8")).history ?? []; } catch { /* eerste keer */ }
history = [...history.filter((h) => h.day !== local(now)), { day: local(now), page: speed?.page.middle ?? null, api: speed?.api.middle ?? null, storage: turso?.storage ?? null, wanted: app?.wanted ?? null }].slice(-90);
if (turso) delete turso.O;
if (app) { delete app.scans; delete app.claude; delete app.month; }
console.log(JSON.stringify({ at: now.toISOString(), vercel, turso, app, claude, speed, history, problems }, null, 1));
if (problems.length) process.exitCode = 1;
