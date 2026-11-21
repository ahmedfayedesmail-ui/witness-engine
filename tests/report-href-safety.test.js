import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildReport, REPORT_CSP } from '../src/report.js';

// Evidence paths end up in href attributes of report.html, which the control plane serves.
// Only relative artifact paths and http(s) URLs may become links, and the report carries
// a script-free CSP so a missed case still cannot run script.

function resultWithEvidence(evidenceList) {
  return {
    schema: 'witness-scan.v5', runId: 'href-safety', mode: 'full', startUrl: 'https://example.test',
    personas: ['guest'], authorization: { authorized: true }, license: { plan: 'Pro' },
    summary: { personasExecuted: 1, pagesVisited: 1, confirmedFindings: evidenceList.length },
    findings: evidenceList.map((evidence, index) => ({
      code: 'BEHAVIOR-' + index, severity: 'medium', confidence: 'observed', title: 'Finding ' + index,
      page: 'https://example.test/', persona: 'guest', evidence
    })),
    businessTruth: [], graph: { nodes: [], edges: [] }, contracts: []
  };
}

function hrefs(html) {
  return [...html.matchAll(/href="([^"]*)"/g)].map(match => match[1]);
}

test('report refuses script, data and protocol-relative evidence links', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-report-href-'));
  try {
    const hostile = [
      'javascript:alert(document.domain)',
      'Javascript:alert(1)',
      ' javascript:alert(1)',
      'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//attacker.example/x.png',
      '\\\\attacker.example\\share\\x.png'
    ];
    const html = await buildReport(resultWithEvidence(hostile.flatMap(value => [{ screenshot: value }, { replayScript: value }])), dir);
    for (const href of hrefs(html)) {
      assert.doesNotMatch(href, /^\s*(javascript|vbscript|data):/i, href);
      assert.ok(!href.startsWith('//') && !href.startsWith('\\'), href);
    }
    assert.doesNotMatch(html, /href="[^"]*script:/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('report keeps relative artifact paths and http(s) links', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-report-href-'));
  try {
    const html = await buildReport(resultWithEvidence([
      { screenshot: 'evidence/guest-BEHAVIOR-001-1.png', replayScript: 'replay/BEHAVIOR-001-guest.mjs' },
      { screenshot: 'https://artifacts.example.test/shot.png' }
    ]), dir);
    const links = hrefs(html);
    assert.ok(links.includes('evidence/guest-BEHAVIOR-001-1.png'));
    assert.ok(links.includes('replay/BEHAVIOR-001-guest.mjs'));
    assert.ok(links.includes('https://artifacts.example.test/shot.png'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('report declares a script-free Content-Security-Policy', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-report-href-'));
  try {
    const html = await buildReport(resultWithEvidence([]), dir);
    assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">`));
    assert.match(REPORT_CSP, /default-src 'none'/);
    assert.doesNotMatch(REPORT_CSP, /script-src/);
    assert.doesNotMatch(html, /<script/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
