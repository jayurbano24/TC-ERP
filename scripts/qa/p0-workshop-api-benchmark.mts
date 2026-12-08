/**
 * Mide latencia HTTP de APIs Taller (requiere sesión autenticada).
 *
 * Uso:
 *   set P0_BENCH_BASE=https://tc-erp.vercel.app
 *   set P0_BENCH_COOKIE=<document.cookie de producción>
 *   npx --yes tsx scripts/qa/p0-workshop-api-benchmark.mts
 */

const BASE = (process.env.P0_BENCH_BASE || 'http://localhost:3000').replace(/\/$/, '');
const COOKIE = process.env.P0_BENCH_COOKIE || '';
const RUNS = Math.min(Math.max(Number(process.env.P0_BENCH_RUNS) || 5, 1), 20);

type Sample = { ms: number; status: number; bytes: number };

async function fetchTimed(path: string): Promise<Sample> {
  const started = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    headers: COOKIE ? { cookie: COOKIE } : {},
    credentials: COOKIE ? undefined : 'include',
  });
  const body = await res.arrayBuffer();
  return {
    ms: performance.now() - started,
    status: res.status,
    bytes: body.byteLength,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))]!;
}

async function bench(label: string, path: string) {
  const samples: Sample[] = [];
  for (let i = 0; i < RUNS; i++) {
    samples.push(await fetchTimed(path));
  }
  const ok = samples.filter((s) => s.status >= 200 && s.status < 300);
  const ms = ok.map((s) => s.ms).sort((a, b) => a - b);
  const report = {
    label,
    path,
    runs: RUNS,
    ok: ok.length,
    p50: Math.round(percentile(ms, 50)),
    p95: Math.round(percentile(ms, 95)),
    max: Math.round(ms[ms.length - 1] ?? 0),
    bytes: ok[0]?.bytes ?? 0,
  };
  console.log(JSON.stringify(report));
  return report;
}

const endpoints = [
  ['workshop/tasks', '/api/v1/workshop/tasks?tab=diagnostico&limit=25'],
  ['workshop/counts', '/api/v1/workshop/counts'],
  ['workshop/locate', '/api/v1/workshop/locate?q=TC-100179'],
  ['workshop/queue', '/api/v1/workshop/queue?tab=diagnostico&limit=25'],
] as const;

console.log(`# base=${BASE} runs=${RUNS} auth_cookie=${COOKIE ? 'provided' : 'missing'}`);
const out: Awaited<ReturnType<typeof bench>>[] = [];
for (const [label, path] of endpoints) {
  out.push(await bench(label, path));
}

const summaryPath = process.env.P0_BENCH_OUT || '.tmp-p0-workshop-api-benchmark.json';
await import('node:fs/promises').then((fs) =>
  fs.writeFile(summaryPath, JSON.stringify({ base: BASE, runs: RUNS, endpoints: out }, null, 2)),
);
console.log(`# wrote ${summaryPath}`);