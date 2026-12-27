#!/usr/bin/env node
// Runs a fixed question file against a built library and prints or saves the top results.
// Scoring is done afterwards by a judge that did not build the library.
//
//   node run-questions.mjs --library <library.json> --questions <questions.json> [--split tuning|held-out] [--out <results.json>]

import { readFileSync, writeFileSync } from 'node:fs';
import { parseLibrary, searchLanguage } from '../worker/src/language.mjs';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const library = parseLibrary(readFileSync(arg('library'), 'utf8'));
const { questions } = JSON.parse(readFileSync(arg('questions'), 'utf8'));
const day = new Date().toISOString().slice(0, 10);
const results = questions.filter((q) => !arg('split') || q.split === arg('split')).map((q) => ({
  id: q.id, question: q.question,
  top: searchLanguage(library, { query: q.question }, day).examples
    .map(({ id, company, page_type, line, support, how, score }) => ({ id, company, page_type, line, support, how, score })),
}));
if (arg('out')) writeFileSync(arg('out'), `${JSON.stringify(results, null, 2)}\n`);
for (const r of results) console.log(`${r.id} ${r.question.slice(0, 90)}\n    ${r.top.map((t) => `${t.id}:${t.score}`).join('  ')}`);
