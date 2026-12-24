#!/usr/bin/env node
// Reads public web pages with a plain fetch (no browser) and saves what a visitor reads first:
// headline, supporting line, section headings and buttons. A person or an agent then writes the card.
//
//   node read-pages.mjs --pages <pages.json> --out <captures.json>
//
// Pages already in the file are replaced and the rest are kept, so a few can be re-read at a time.
// pages.json: [{ "id": "linear-home", "company": "Linear", "url": "https://linear.app/", "page_type": "home" }]
//
// Captures hold other companies' words, so they belong in the private corpus, never in this repository.
// Sites that refuse automated reading are recorded as refused and left alone.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sanitize } from '../two-engine/untrusted.mjs';

export const USER_AGENT = 'Mozilla/5.0 (compatible; language-library/0.1)';
const PARALLEL = 5;
const TIMEOUT_MS = 20_000;
const MAX_HTML = 3_000_000;
const MAX_WORDS = { headline: 30, support: 60, heading: 18, button: 6 };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…' };
const codePoint = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
export const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

// Animated headlines wrap each letter or word in its own inline tag, so inline tags vanish without
// a space while block tags and line breaks become one.
const INLINE = /<\/?(span|b|strong|em|i|u|mark|a|font|small|sup|sub)\b[^>]*>/gi;
export const text = (html) => decode(html.replace(INLINE, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const words = (s) => s.split(' ').filter(Boolean);
const clip = (s, max) => (words(s).length > max ? `${words(s).slice(0, max).join(' ')} …` : s);
const unique = (list) => [...new Map(list.map((s) => [s.toLowerCase(), s])).values()];

// A plan is a short name with a price close behind it. The promise is the first full line nearby.
const AMOUNT = /[$€£]\s?\d|\b\d[\d.,]*\s?(?:€|EUR|USD)/i;
const NAME_TAG = /<(h[2-5]|p|span|div|strong)\b[^>]*>([^<]{2,40})<\/\1>/gi;
export function readPlans(body) {
  const names = [...body.matchAll(NAME_TAG)]
    .map((m) => ({ at: m.index, end: m.index + m[0].length, heading: m[1].toLowerCase().startsWith('h'), name: text(m[2]) }))
    .filter((n) => n.heading && /\p{L}/u.test(n.name) && words(n.name).length <= 3 && !AMOUNT.test(n.name) && !/\?|^faq|compare|question/i.test(n.name));
  const plans = [];
  for (const [i, n] of names.entries()) {
    const until = Math.min(names[i + 1]?.at ?? Infinity, n.end + 6000);
    const lines = body.slice(n.end, until).split(/<\/(?:p|div|li|h[1-6]|span|button|a)>|<br\b[^>]*>/i).map(text).filter(Boolean).slice(0, 14);
    const amount = lines.find((l) => AMOUNT.test(l) && words(l).length <= 8);
    const price = amount ?? lines.find((l) => /^(free|custom)( (pricing|plan|quote))?$/i.test(l)) ?? (/^free$/i.test(n.name) ? 'Free' : undefined);
    if (!price) continue;
    const promise = lines.find((l) => words(l).length >= 4 && l !== price && !l.includes('{')) ?? '';
    plans.push({ name: n.name, price: clip(price, 8), promise: clip(promise, 15) });
  }
  const list = [...new Map(plans.map((p) => [p.name.toLowerCase(), p])).values()].slice(0, 5);
  // One name near a price is usually a testimonial or a feature, so a plan table needs two amounts.
  return list.filter((p) => AMOUNT.test(p.price)).length >= 2 ? list : [];
}

export function extract(html) {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ');
  const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  const meta = (key) => {
    for (const [tag] of body.matchAll(/<meta\b[^>]*>/gi)) {
      const id = attr(tag, 'name') ?? attr(tag, 'property');
      const content = attr(tag, 'content');
      if (id && content && (id[2] ?? id[3]).toLowerCase() === key) return text(content[2] ?? content[3]);
    }
    return '';
  };
  const all = (tag) => [...body.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))];
  const h1 = all('h1').map((m) => ({ at: m.index + m[0].length, text: text(m[1]) })).find((h) => words(h.text).length > 1);
  const h2 = all('h2').map((m) => ({ at: m.index + m[0].length, text: text(m[1]) })).filter((h) => h.text);
  const lead = h1 ?? h2[0];
  const after = lead ? body.slice(lead.at, lead.at + 40_000) : '';
  const support = [...after.matchAll(/<(p|h2|h3|div)\b[^>]*>((?:(?!<(?:p|div|h[1-6]|ul|section)\b)[\s\S])*?)<\/\1>/gi)]
    .map((m) => text(m[2])).find((s) => words(s).length >= 6) ?? '';
  const buttons = unique([...after.slice(0, 15_000).matchAll(/<(a|button)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => text(m[2])).filter((s) => s && words(s).length <= MAX_WORDS.button)).slice(0, 4);
  return {
    title: text(all('title')[0]?.[1] ?? ''),
    description: clip(meta('description') || meta('og:description'), MAX_WORDS.support),
    headline: clip(lead?.text ?? '', MAX_WORDS.headline),
    headline_from: h1 ? 'h1' : lead ? 'h2' : 'none',
    support: clip(support, MAX_WORDS.support),
    headings: unique(h2.map((h) => clip(h.text, MAX_WORDS.heading))).slice(0, 12),
    buttons,
    plans: readPlans(body),
    word_count: words(text(body)).length,
  };
}

// Page text is untrusted: strip hidden characters and instruction-like phrases from every field.
export function clean(fields) {
  let flagged = 0;
  const one = (v) => {
    if (Array.isArray(v)) return v.map(one);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, one(x)]));
    if (typeof v !== 'string') return v;
    const r = sanitize(v);
    flagged += r.flagged;
    return r.text;
  };
  const out = one(fields);
  return { ...out, flagged };
}

// Changes when the visible promise changes, and ignores everything else on the page.
export const wordingHash = (c) => createHash('sha256')
  .update([c.headline, c.support].join('\n').toLowerCase()).digest('hex').slice(0, 16);

export async function readPage(page, fetcher = fetch, day = new Date().toISOString().slice(0, 10)) {
  const base = { ...page, read_on: day };
  try {
    const res = await fetcher(page.url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html', 'accept-language': 'en' }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if ([401, 403, 429, 451].includes(res.status)) return { ...base, status: 'refused', http: res.status };
    if (!res.ok) return { ...base, status: 'failed', http: res.status };
    const fields = clean(extract((await res.text()).slice(0, MAX_HTML)));
    const status = fields.headline ? 'read' : 'no-readable-text';
    return { ...base, status, http: res.status, final_url: res.url || page.url, ...fields, wording_hash: wordingHash(fields) };
  } catch (err) {
    return { ...base, status: 'failed', error: String(err?.message ?? err) };
  }
}

async function main(argv) {
  const arg = (name) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
  const [pagesFile, out] = [arg('pages'), arg('out')];
  if (!pagesFile || !out) throw new Error('usage: read-pages.mjs --pages <pages.json> --out <captures.json>');
  const queue = JSON.parse(readFileSync(pagesFile, 'utf8'));
  const captures = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
  const results = [];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let page = queue.shift(); page; page = queue.shift()) {
      const capture = await readPage(page);
      captures[page.id] = capture;
      results.push(capture);
    }
  }));
  const sorted = Object.fromEntries(Object.entries(captures).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(out, `${JSON.stringify(sorted, null, 2)}\n`);
  for (const r of results.sort((a, b) => a.id.localeCompare(b.id))) console.log(`${r.status.padEnd(16)} ${r.http ?? '-'} ${r.id}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
