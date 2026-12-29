// Weekly Chrome Web Store funnel report for Quietest (API v2 queryMetrics).
// Runs in GitHub Actions reusing the publish workflow's CWS_* secrets.
// Required env: CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN,
//               CWS_PUBLISHER_ID (new repo variable), CWS_EXTENSION_ID (existing var).
import { appendFileSync, writeFileSync } from "node:fs";

const METRICS = ["impressions", "page-views", "installs", "installs-7d", "uninstalls", "users-7d"];
const DAY = 86400000;
const fmt = (d) => ({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });
const iso = (d) => d.toISOString().slice(0, 10);

async function accessToken() {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.CWS_CLIENT_ID,
      client_secret: process.env.CWS_CLIENT_SECRET,
      refresh_token: process.env.CWS_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`token refresh failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function query(token, { from, to, metrics = METRICS, dimension } = {}) {
  const base = `https://chromewebstore.googleapis.com/v2/publishers/${process.env.CWS_PUBLISHER_ID}/items/${process.env.CWS_EXTENSION_ID}:queryMetrics`;
  const rows = [];
  let pageToken;
  do {
    const p = new URLSearchParams({ pageSize: "1000" });
    metrics.forEach((m) => p.append("metrics", m));
    if (dimension) p.append("dimensions", dimension);
    for (const [k, d] of [["firstDate", from], ["lastDate", to]])
      for (const [f, v] of Object.entries(fmt(d))) p.set(`timeSpec.${k}.${f}`, String(v));
    if (pageToken) p.set("pageToken", pageToken);
    const res = await fetch(`${base}?${p}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`queryMetrics failed: ${res.status} ${await res.text()}`);
    const body = await res.json();
    rows.push(...(body.metricRows ?? []));
    pageToken = body.nextPageToken;
  } while (pageToken);
  return rows;
}

const sum = (rows, metric) =>
  rows.reduce((n, r) => n + Number(r.metricValues?.find((v) => v.metric === metric)?.value ?? 0), 0);
const latest = (rows, metric) => {
  const sorted = [...rows].sort((a, b) =>
    (a.date.year - b.date.year) || (a.date.month - b.date.month) || (a.date.day - b.date.day));
  return Number(sorted.at(-1)?.metricValues?.find((v) => v.metric === metric)?.value ?? 0);
};
const latestDay = (rows) => {
  const key = (r) => `${r.date.year}-${r.date.month}-${r.date.day}`;
  const max = rows.reduce((m, r) => (key(r) > m ? key(r) : m), "");
  return rows.filter((r) => key(r) === max);
};
const byDimension = (rows, metric) => {
  const m = new Map();
  for (const r of rows) {
    const key = r.dimensionValues?.[0] || "(none)";
    m.set(key, (m.get(key) ?? 0) + Number(r.metricValues?.find((v) => v.metric === metric)?.value ?? 0));
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
const delta = (now, prev) => (prev === 0 ? "—" : `${now >= prev ? "+" : ""}${Math.round(((now - prev) / prev) * 100)}% vs prior week`);

export function render({ from, to, cur, prev, utm, versions, installTypes = [], installSources = [] }) {
  const installs = sum(cur, "installs"), uninstalls = sum(cur, "uninstalls");
  const lines = [
    `## Quietest store metrics — ${iso(from)} to ${iso(to)}`,
    "",
    `| Metric | This week | Change |`,
    `| --- | ---: | --- |`,
    ...[["impressions", "Impressions"], ["page-views", "Page views"], ["installs", "Installs"], ["uninstalls", "Uninstalls"]]
      .map(([m, label]) => `| ${label} | ${sum(cur, m)} | ${delta(sum(cur, m), sum(prev, m))} |`),
    `| 7-day active users (latest day) | ${latest(cur, "users-7d")} | ${delta(latest(cur, "users-7d"), latest(prev, "users-7d"))} |`,
    "",
    `**Net installs:** ${installs - uninstalls} · **Uninstall rate:** ${installs ? Math.round((uninstalls / installs) * 100) : 0}% of installs`,
    "",
    `**Installs cross-check:** daily installs sum to ${installs}; installs-7d on the latest day is ${latest(cur, "installs-7d")} (these should roughly agree)`,
    `**Installs by type:** ${byDimension(installTypes, "installs").map(([k, v]) => `${k} ${v}`).join(" · ") || "no data"}`,
    `**Installs by source:** ${byDimension(installSources, "installs").map(([k, v]) => `${k} ${v}`).join(" · ") || "no data"}`,
    `**Page views by UTM source:** ${byDimension(utm, "page-views").map(([k, v]) => `${k} ${v}`).join(" · ") || "no data"}`,
    "",
    `**7-day users by version:** ${byDimension(latestDay(versions), "users-7d").map(([k, v]) => `${k} ${v}`).join(" · ") || "no data"}`,
    "",
    `_Store-side aggregates only; impressions include direct listing visits, so don't read them as pure discovery._`,
  ];
  return lines.join("\n");
}

if (process.argv.includes("--mock")) {
  const row = (day, vals, dim) => ({
    date: { year: 2026, month: 12, day },
    dimensionValues: dim ? [dim] : [],
    metricValues: Object.entries(vals).map(([metric, value]) => ({ metric, value: String(value) })),
  });
  const cur = [row(12, { impressions: 40, "page-views": 25, installs: 6, "installs-7d": 11, uninstalls: 1, "users-7d": 30 }),
               row(13, { impressions: 55, "page-views": 31, installs: 8, "installs-7d": 14, uninstalls: 0, "users-7d": 34 })];
  const prev = [row(5, { impressions: 30, "page-views": 20, installs: 4, uninstalls: 1, "users-7d": 27 })];
  console.log(render({
    from: new Date("2026-12-12T00:00:00Z"), to: new Date("2026-12-18T00:00:00Z"), cur, prev,
    utm: [row(12, { "page-views": 9 }, "landing"), row(12, { "page-views": 5 }, "(none)")],
    versions: [row(12, { "users-7d": 30 }, "2.0.1"), row(13, { "users-7d": 34 }, "2.0.1"), row(13, { "users-7d": 2 }, "2.0.2")],
    installTypes: [row(12, { installs: 10 }, "webstore"), row(13, { installs: 4 }, "other")],
    installSources: [row(12, { installs: 14 }, "store")],
  }));
} else {
  for (const k of ["CWS_CLIENT_ID", "CWS_CLIENT_SECRET", "CWS_REFRESH_TOKEN", "CWS_PUBLISHER_ID", "CWS_EXTENSION_ID"])
    if (!process.env[k]) throw new Error(`missing env ${k}`);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const to = new Date(today - DAY);            // yesterday: last complete day
  const from = new Date(to - 6 * DAY);         // trailing 7 days
  const prevTo = new Date(from - DAY), prevFrom = new Date(prevTo - 6 * DAY);
  const token = await accessToken();
  const [cur, prev, utm, versions, installTypes, installSources] = await Promise.all([
    query(token, { from, to }),
    query(token, { from: prevFrom, to: prevTo }),
    query(token, { from, to, metrics: ["page-views"], dimension: "utm-source" }),
    query(token, { from, to, metrics: ["users-7d"], dimension: "app-version" }),
    query(token, { from, to, metrics: ["installs"], dimension: "install-type" }),
    query(token, { from, to, metrics: ["installs"], dimension: "install-source" }),
  ]);
  const md = render({ from, to, cur, prev, utm, versions, installTypes, installSources });
  console.log(md);
  writeFileSync("cws-weekly-report.md", md + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}
