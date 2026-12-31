import test from 'node:test';
import assert from 'node:assert/strict';
const { call } = await import('../web/store.js');
const reply = (...list) => { const seen = []; globalThis.fetch = async (u, o) => { seen.push(o.method); const x = list[Math.min(seen.length, list.length) - 1]; if (x === 'down') throw new TypeError('Failed to fetch'); return new Response(x === 200 ? 'ok' : '<html>', { status: x, headers: { 'x-from': 'github' } }); }; return seen; };

test('読み込みの一時的な失敗は試し直し、書き込みは試し直さない', async () => {
  let seen = reply(502, 200);
  assert.equal(await call('GET', '/x', null, true), 'ok'); assert.equal(seen.length, 2);
  seen = reply('down', 200);
  assert.equal(await call('GET', '/x', null, true), 'ok'); assert.equal(seen.length, 2);
  seen = reply(502);
  await assert.rejects(call('POST', '/x', {}), /GitHubが一時的に応答していません（502）/); assert.equal(seen.length, 1);
  seen = reply(404);
  await assert.rejects(call('GET', '/x'), (e) => e.status === 404); assert.equal(seen.length, 1);
});
