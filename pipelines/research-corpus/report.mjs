// Private handoff for exported research. A receipt pins the complete sanitized
// document, while source_sha256 pairs the original bytes with the producer's notes.
import { createHash } from 'node:crypto';
import { sanitize } from './two-engine/untrusted.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fields = ['engine', 'report_id', 'model', 'date', 'citations', 'confidence', 'rights', 'access', 'source_sha256'];

function requireField(ok, name) {
  if (!ok) throw new Error('invalid ' + name);
}

export const isReportId = s => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(s);
export const reportName = (engine, id) => `report-${engine}.${id}.md`;

export function prepareReport(domain, bytes, meta) {
  requireField(meta && typeof meta === 'object' && !Array.isArray(meta), 'metadata');
  requireField(Object.keys(meta).every(k => fields.includes(k) || k === 'previous_sha256'), 'unknown field');
  requireField(meta.source_sha256 === sha256(bytes), 'source_sha256');
  if ('previous_sha256' in meta) requireField(typeof meta.previous_sha256 === 'string'
    && /^[a-f0-9]{64}$/.test(meta.previous_sha256), 'previous_sha256');
  for (const k of ['engine', 'report_id']) {
    requireField(isReportId(meta[k]), k);
  }
  for (const k of ['model', 'rights']) {
    const s = meta[k];
    requireField(typeof s === 'string' && s.trim() && s.length <= 160 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(s)
      && sanitize(s).text === s, k);
  }
  requireField(typeof meta.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.date)
    && Number.isFinite(Date.parse(meta.date)) && new Date(meta.date).toISOString().startsWith(meta.date), 'date');
  requireField(['low', 'medium', 'high', 'unknown'].includes(meta.confidence), 'confidence');
  requireField(meta.access === 'private-corpus', 'access');

  const { text, flagged } = sanitize(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (flagged) throw new Error('report needs human review');
  const links = new Set(text.match(/https:\/\/[^\s<>"\x60)\]]+/gu));
  requireField(Array.isArray(meta.citations) && meta.citations.length > 0 && meta.citations.every(link => {
    if (!links.has(link) || !URL.canParse(link)) return false;
    const url = new URL(link);
    return !url.username && !url.password;
  }), 'citations');

  // Stable field order; previous_sha256 is a write condition, not part of the evidence.
  const provenance = Object.fromEntries(fields.map(k => [k, meta[k]]));
  const key = `${domain}/${reportName(meta.engine, meta.report_id)}`;
  const doc = [
    '---', 'kind: deep-research', `domain: ${domain}`, `source: ${meta.engine}`,
    'verification: unverified-ai-synthesis', 'trust: untrusted-web-derived',
    `provenance: ${JSON.stringify(provenance)}`, '---', text,
  ].join('\n');
  // The current Worker returns at most 60,000 UTF-16 code units per research_read.
  if (doc.length > 60000) throw new Error('document exceeds MCP read limit');
  return { key, doc, sha256: sha256(doc) };
}

export function verifyRead(receipt, result) {
  if (result?.key !== receipt.key || result.truncated !== false || typeof result.text !== 'string'
      || sha256(result.text) !== receipt.sha256) throw new Error('incomplete or mismatched research_read');
  return JSON.parse(result.text.match(/^provenance: (.*)$/m)[1]);
}
