import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLanguage, closeness, isStale, parseLibrary, parseQuery, searchLanguage } from './src/language.mjs';
import worker from './src/index.mjs';

const DAY = '2026-12-23';
const card = (over) => ({
  id: 'a-home', company: 'A', url: 'https://a.example/', read_on: DAY, page_type: 'home', level: 'offer', audience: ['teams'],
  line: 'Plan every release from one calm board', support: 'Your whole team sees what ships next and who owns it.', headings: ['Frequently asked questions'],
  topics: ['planning'], technique: ['outcome-first'], how: 'Says what the team does.', solves: 'A vague opening.', proof: 'Product shown.', leave: 'Nothing.', fits: ['queen'], ...over,
});
const library = parseLibrary({
  brands: ['queen', 'arcanea'],
  cards: [
    card(),
    card({ id: 'b-pricing', company: 'B', page_type: 'pricing', audience: ['creators'], line: 'Pay only when your video earns', support: '', topics: ['video', 'plans'], fits: ['arcanea'] }),
    card({ id: 'c-1', company: 'C', topics: ['planning'], line: 'Planning for teams one' }),
    card({ id: 'c-2', company: 'C', topics: ['planning'], line: 'Planning for teams two' }),
    card({ id: 'c-3', company: 'C', topics: ['planning'], line: 'Planning for teams three' }),
  ],
  rulings: [
    { date: DAY, brand: 'estate', rule: 'No em dashes.', patterns: ['—'] },
    { date: DAY, brand: 'arcanea', rule: 'No memory metaphors.', patterns: ['\\bworld that remembers\\b'] },
  ],
});
const ids = (args) => searchLanguage(library, args, DAY).examples.map((e) => e.id);

test('a page kind named in the query decides the first result', () => {
  assert.equal(ids({ query: 'pricing for a video tool' })[0], 'b-pricing');
  assert.deepEqual(parseQuery('course page for beginners').page_types, ['course']);
});

test('a page_type filter is strict, and a brand lifts cards that fit it', () => {
  assert.deepEqual(ids({ query: 'planning', page_type: 'pricing' }), ['b-pricing']);
  assert.equal(ids({ query: 'opening', brand: 'arcanea' })[0], 'b-pricing');
});

test('one company never fills the list', () => {
  assert.equal(ids({ query: 'planning', limit: 10 }).filter((i) => i.startsWith('c-')).length, 2);
});

test('a missing page kind is reported instead of hidden', () => {
  assert.match(searchLanguage(library, { query: 'careers page' }, DAY).gap, /No careers pages/);
  assert.equal('gap' in searchLanguage(library, { query: 'pricing' }, DAY), false);
});

test('bad input is refused with a reason', () => {
  assert.throws(() => ids({ query: ' ' }), /query is required/);
  assert.throws(() => ids({ query: 'x', page_type: 'blog' }), /page_type must be one of/);
  assert.throws(() => ids({ query: 'x', limit: 11 }), /1 to 10/);
  assert.throws(() => checkLanguage(library, {}), /text is required/);
  assert.throws(() => parseLibrary('{"cards":[]}'), /missing cards/);
});

test('cards go stale after 90 days, and an unreadable date counts as stale', () => {
  assert.equal(isStale({ read_on: '2026-09-24' }, DAY), false);
  assert.equal(isStale({ read_on: '2026-09-23' }, DAY), true);
  assert.equal(isStale({ read_on: 'soon' }, DAY), true);
});

test('rulings for another brand are left out', () => {
  assert.deepEqual(searchLanguage(library, { query: 'planning', brand: 'queen' }, DAY).rulings.map((r) => r.brand), ['estate']);
});

test('copy check catches the same line, small swaps and lifted phrases', () => {
  const source = 'Plan every release from one calm board';
  assert.equal(closeness('Plan every release from one calm board!', source), 'same line');
  assert.match(closeness('Plan every launch from one calm board', source), /few words changed/);
  assert.match(closeness('We built this so you can plan every release from one calm board with friends and family nearby', source), /lifts the phrase/);
  assert.equal(closeness('Run your release calendar with the people who own it', source), null);
});

test('short headings and headings two companies share never count as copying', () => {
  const heading = 'Ship every plan with total calm';
  const only = (...companies) => ({ ...library, cards: companies.map((company) => card({ id: company, company, line: `Line of ${company} alone here`, headings: ['Frequently asked questions', heading] })) });
  assert.equal(checkLanguage(only('A'), { text: 'Frequently asked questions' }).clear, true);
  assert.equal(checkLanguage(only('A'), { text: heading }).too_close[0].company, 'A');
  assert.equal(checkLanguage(only('A', 'B'), { text: heading }).clear, true);
});

test('the kind of page asked for leads, however many unrelated pages share rare words', () => {
  const noise = Array.from({ length: 80 }, (_, i) => card({ id: `n${i}`, company: `N${i}`, page_type: 'home', topics: ['culture', 'innovative'], line: `Innovative culture number ${i}` }));
  const jobs = ['x', 'y', 'z'].map((id) => card({ id, company: id, page_type: 'careers', topics: ['hiring'], line: `Work with ${id}` }));
  const found = searchLanguage({ ...library, cards: [...noise, ...jobs] }, { query: 'careers page about our innovative culture' }, '2026-12-24').examples;
  assert.deepEqual(found.slice(0, 3).map((c) => c.page_type), ['careers', 'careers', 'careers']);
  assert.equal(found.length, 5);
});

test('copy check finds a near copy inside a longer draft and names broken rulings', () => {
  const out = checkLanguage(library, { text: 'Hello there.\nPlan every launch from one calm board.\nBuild a world that remembers — today.', brand: 'arcanea' });
  assert.deepEqual(out.too_close.map((n) => n.company), ['A']);
  assert.equal(out.breaks_rulings.length, 2);
  assert.equal(out.clear, false);
  assert.equal(checkLanguage(library, { text: 'Lead a crew of agents from your desk' }).clear, true);
});

// The Worker routes, with a stand-in for the private bucket.
const env = { RESEARCH_TOKEN: 'test-token', CORPUS: { get: async () => ({ text: async () => JSON.stringify(library) }) } };
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const call = (path, body, token = 'test-token', e = env) => worker.fetch(new Request(`https://w.example${path}`, {
  method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body),
}), e);

test('the tools need the token and answer over MCP and HTTP', async () => {
  assert.equal((await call('/language/search', { query: 'planning' }, 'wrong')).status, 401);
  const list = await (await call('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
  assert.ok(['language_search', 'language_check'].every((n) => list.result.tools.some((t) => t.name === n)));
  const res = await (await call('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'language_search', arguments: { query: 'pricing for video' } } })).json();
  assert.equal(JSON.parse(res.result.content[0].text).examples[0].id, 'b-pricing');
  assert.equal((await (await call('/language/check', { text: 'Fine words here' })).json()).clear, true);
});

test('a missing library gives a clear error', async () => {
  const res = await call('/language/search', { query: 'x' }, 'test-token', { ...env, CORPUS: { get: async () => null } });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /has not been uploaded/);
});
