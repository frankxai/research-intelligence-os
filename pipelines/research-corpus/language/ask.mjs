#!/usr/bin/env node
// The two library tools from a terminal, for agents that cannot reach the research server.
//
//   node ask.mjs --library <library.json> "pricing page for writers"
//   node ask.mjs --library <library.json> --check "A headline you wrote"
//   optional: --type offer   --brand academy   --limit 3

import { readFileSync } from 'node:fs';
import { checkLanguage, parseLibrary, searchLanguage } from '../worker/src/language.mjs';

const options = {};
const words = [];
for (let i = 2; i < process.argv.length; i += 1) {
  const a = process.argv[i];
  if (a === '--check') options.check = true;
  else if (a.startsWith('--')) options[a.slice(2)] = process.argv[i += 1];
  else words.push(a);
}
if (!options.library || !words.length) {
  console.error('Usage: node ask.mjs --library <library.json> [--check] [--type t] [--brand b] [--limit n] "text"');
  process.exit(2);
}
const library = parseLibrary(readFileSync(options.library, 'utf8'));
const text = words.join(' ');
const result = options.check
  ? checkLanguage(library, { text, ...(options.brand ? { brand: options.brand } : {}) })
  : searchLanguage(library, {
    query: text, limit: Number(options.limit ?? 3),
    ...(options.type ? { page_type: options.type } : {}), ...(options.brand ? { brand: options.brand } : {}),
  }, new Date().toISOString().slice(0, 10));
console.log(JSON.stringify(result, null, 1));
if (options.check && !result.clear) process.exitCode = 1;
