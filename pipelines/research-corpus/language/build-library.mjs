#!/usr/bin/env node
// Joins the captured wording with the hand-written notes into the one file the Worker reads.
//
//   node build-library.mjs --dir <corpus>/language [--out <library.json>]
//
// The quoted line always comes from the capture, so a note can never misquote a page. A note that
// points at a page nobody could read, or uses a value outside the lists below, stops the build.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const LISTS = {
  page_type: ['home', 'product', 'pricing', 'about', 'manifesto', 'research', 'course', 'community', 'careers', 'offer', 'newsletter'],
  level: ['belief', 'category', 'offer', 'mechanism'],
  audience: ['developers', 'teams', 'creators', 'learners', 'enterprises', 'sellers', 'writers', 'general'],
  technique: ['outcome-first', 'names-the-buyer', 'names-the-problem', 'verb-and-thing', 'product-directly-below', 'named-customers', 'measured-figure', 'dated-evidence', 'scarcity-argument', 'plain-category', 'status-honesty', 'price-clarity', 'free-start', 'agent-as-teammate', 'comparison', 'values-with-practice'],
  fits: ['starlight', 'queen', 'academy', 'agentic-income', 'gencreator', 'arcanea', 'frankx'],
};
// Excerpts stay short: enough to study the technique, never enough to replace the page.
export const MAX_LINE_WORDS = 20;
export const MAX_SUPPORT_WORDS = 25;

const clip = (s, max) => { const w = s.split(' ').filter(Boolean); return w.length > max ? `${w.slice(0, max).join(' ')} …` : s; };

function lineFrom(capture, from) {
  if (from === 'headline' || from === 'support') return capture[from];
  const heading = /^heading:(\d+)$/.exec(from);
  if (heading) return capture.headings?.[Number(heading[1])];
  throw new Error(`line_from must be headline, support or heading:<n>, got ${from}`);
}

export function buildCard(note, capture) {
  const fail = (why) => { throw new Error(`${note.id}: ${why}`); };
  if (!capture || capture.status !== 'read') fail(`page was not read (${capture?.status ?? 'no capture'})`);
  if (capture.flagged) fail('capture holds instruction-like or hidden text; review it by hand');
  for (const key of ['page_type', 'level']) if (!LISTS[key].includes(note[key] ?? capture[key])) fail(`unknown ${key}`);
  for (const key of ['audience', 'technique', 'fits']) {
    if (!Array.isArray(note[key]) || !note[key].length) fail(`${key} is empty`);
    for (const v of note[key]) if (!LISTS[key].includes(v)) fail(`unknown ${key} ${v}`);
  }
  for (const key of ['how', 'solves', 'proof', 'leave']) if (!note[key]?.trim()) fail(`${key} is empty`);
  const from = note.line_from ?? 'headline';
  const line = lineFrom(capture, from);
  if (!line) fail(`nothing captured at ${from}`);
  return {
    id: note.id, company: capture.company, url: capture.url, read_on: capture.read_on, wording_hash: capture.wording_hash,
    page_type: note.page_type ?? capture.page_type, level: note.level, audience: note.audience,
    line: clip(line, MAX_LINE_WORDS),
    support: from === 'support' ? '' : clip(capture.support, MAX_SUPPORT_WORDS),
    headings: capture.headings, ...(capture.plans?.length ? { plans: capture.plans } : {}), topics: note.topics ?? [], technique: note.technique,
    how: note.how, solves: note.solves, proof: note.proof, leave: note.leave, fits: note.fits,
  };
}

export function buildLibrary({ notes, rulings, capture, built_on }) {
  const ids = new Set();
  const cards = notes.map((note) => {
    if (ids.has(note.id)) throw new Error(`${note.id}: listed twice`);
    ids.add(note.id);
    return buildCard(note, capture(note.id));
  });
  for (const r of rulings) {
    if (!r.date || !r.rule || !r.brand) throw new Error('every ruling needs a date, a brand and a rule');
    for (const p of r.patterns ?? []) new RegExp(p, 'iu');
  }
  return { built_on, brands: LISTS.fits, cards, rulings };
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
  const dir = arg('dir');
  if (!dir) throw new Error('usage: build-library.mjs --dir <corpus>/language [--out <library.json>]');
  const read = (f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  const captures = read('captures.json');
  const library = buildLibrary({
    notes: read('notes.json'), rulings: read('rulings.json'),
    capture: (id) => captures[id],
    built_on: new Date().toISOString().slice(0, 10),
  });
  writeFileSync(arg('out') ?? path.join(dir, 'library.json'), `${JSON.stringify(library, null, 2)}\n`);
  console.log(`${library.cards.length} cards, ${library.rulings.length} rulings`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
