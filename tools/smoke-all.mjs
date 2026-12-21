/**
 * Live smoke of EVERY dedicated tool over real MCP stdio (2026-12-21):
 * tools/list, then each featured tool called with its catalog example input
 * (capped to a few rows), plus run-gov-data-tool on one non-featured actor.
 * A tool passes when the run SUCCEEDED with rows, or failed loudly with a
 * readable message (never a silent empty).
 *
 * Usage: APIFY_TOKEN=... node tools/smoke-all.mjs [--max 5]
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { FEATURED } from '../src/tools.js';

const here = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(join(here, '..', 'src', 'catalog.json'), 'utf8')).actors;
const bySlug = new Map(catalog.map((a) => [a.slug, a]));
const CAP_KEYS = ['maxResults', 'maxItems', 'limit', 'maxRows'];

function cappedExample(entry) {
  const ex = (entry.examples && entry.examples[0] && entry.examples[0].input) || entry.exampleInput || {};
  const input = JSON.parse(JSON.stringify(ex));
  for (const k of CAP_KEYS) if (typeof input[k] === 'number' && input[k] > 5) input[k] = 5;
  return input;
}

const transport = new StdioClientTransport({ command: process.execPath, args: [join(here, '..', 'src', 'index.js')], env: { ...process.env } });
const client = new Client({ name: 'smoke-all', version: '1.0.0' });
await client.connect(transport);
const tools = (await client.listTools()).tools;
console.log(`tools/list: ${tools.length} tools`);
const results = [];

async function call(name, args, label) {
  const t0 = Date.now();
  try {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 280000 });
    const text = (r.content || []).map((c) => c.text || '').join('');
    let body = null; try { body = JSON.parse(text); } catch { /* not json */ }
    const rows = body && (body.rows_returned ?? (Array.isArray(body.rows) ? body.rows.length : null));
    const status = body && body.run_status;
    const ok = (!r.isError && status === 'SUCCEEDED' && rows > 0) || (r.isError && text.length > 20);
    results.push({ label, ok, status: status || (r.isError ? 'ERROR(loud)' : '?'), rows, secs: Math.round((Date.now() - t0) / 1000), note: r.isError ? text.slice(0, 160) : '' });
  } catch (e) {
    results.push({ label, ok: false, status: 'CALL_FAILED', rows: null, secs: Math.round((Date.now() - t0) / 1000), note: String(e.message).slice(0, 160) });
  }
  const last = results[results.length - 1];
  console.log(`${last.ok ? 'ok  ' : 'FAIL'} ${label.padEnd(48)} ${last.status} rows=${last.rows} ${last.secs}s ${last.note}`);
}

const names = new Set(tools.map((t) => t.name));
for (const slug of FEATURED) {
  const entry = bySlug.get(slug);
  if (!names.has(slug)) { results.push({ label: slug, ok: false, status: 'NOT_LISTED' }); console.log(`FAIL ${slug} not in tools/list`); continue; }
  if (!entry) { results.push({ label: slug, ok: false, status: 'NOT_IN_CATALOG' }); console.log(`FAIL ${slug} not in catalog`); continue; }
  await call(slug, cappedExample(entry), slug);
}
const extra = catalog.find((a) => !FEATURED.includes(a.slug) && a.slug === 'fema-nri-county-risk-profile') || catalog.find((a) => !FEATURED.includes(a.slug));
await call('run-gov-data-tool', { tool: extra.slug, input: cappedExample(extra) }, `run-gov-data-tool -> ${extra.slug}`);
await client.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} tools OK through MCP`);
process.exit(bad.length ? 1 : 0);
