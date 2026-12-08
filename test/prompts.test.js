'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPrompt, MODES, DETAILS, MODE_TASKS, DETAIL_RULES, SYSTEM } = require('../lib/prompts');

test('every mode x detail builds a prompt with the right task and length rule', () => {
  for (const mode of MODES) {
    for (const detail of DETAILS) {
      const p = buildPrompt({ mode, detail, today: '2026-12-07' });
      assert.equal(p.mode, mode);
      assert.equal(p.detail, detail);
      assert.ok(p.user.includes(MODE_TASKS[mode]), `${mode} task missing`);
      assert.ok(p.user.includes(DETAIL_RULES[detail]), `${detail} rule missing`);
      assert.ok(p.user.includes('2026-12-07'));
      assert.match(p.user, /JSON/);
      assert.equal(p.system, SYSTEM);
    }
  }
});

test('unknown mode/detail fall back to scene/normal', () => {
  const p = buildPrompt({ mode: 'hack', detail: 'extreme' });
  assert.equal(p.mode, 'scene');
  assert.equal(p.detail, 'normal');
});

test('money prompt forbids guessing and lists valid notes', () => {
  const t = MODE_TASKS.money;
  assert.match(t, /1000/);
  assert.match(t, /unsure/);
  assert.match(t, /give no total/);
});

test('system prompt bans face identification and markdown', () => {
  assert.match(SYSTEM, /Never identify a person/);
  assert.match(SYSTEM, /no markdown/);
  assert.match(SYSTEM, /Never guess/);
});

test('follow-up question and previous answer are included and trimmed', () => {
  const long = 'x'.repeat(900);
  const p = buildPrompt({ mode: 'text', question: '  what is the total?  ', previousAnswer: 'A receipt.' });
  assert.match(p.user, /"what is the total\?"/);
  assert.match(p.user, /A receipt\./);
  const p2 = buildPrompt({ mode: 'text', question: long });
  assert.ok(!p2.user.includes('x'.repeat(501)));
});

test('no question means no follow-up text', () => {
  const p = buildPrompt({ mode: 'medicine', detail: 'quick' });
  assert.doesNotMatch(p.user, /now asks/);
});
