// 12/22 점검에서 나온 오류가 다시 생기지 않는지: 두 번 저장, 마이너스·미래 날짜, 날짜가 어제로 남음, 저장 실패 때 위치 버려짐
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const grab = re => { const m = app.match(re); assert.ok(m, String(re)); return m[0]; };

test('저장 단추를 빠르게 두 번 눌러도 한 번만 저장하고, 실패하면 바로 다시 누를 수 있다', async () => {
  const once = new Function(grab(/const once = fn => .*;\n/) + 'return once;')();
  let n = 0;
  const save = once(async () => { n++; await new Promise(r => setTimeout(r, 5)); return true; });
  await Promise.all([save(), save()]);
  await save();
  assert.equal(n, 1);
  let m = 0;
  const bad = once(async () => { m++; });
  await bad(); await bad();
  assert.equal(m, 2);
});

test('마이너스 금액과 미래 날짜는 저장하지 않는다', () => {
  const said = [];
  const okMoney = new Function('today', 'toast', grab(/function okMoney\(k, \.\.\.n\) \{[\s\S]*?\n\}/) + 'return okMoney;')(() => '2026-12-22', m => said.push(m));
  assert.equal(okMoney('2026-12-22', 1000, 0), true);
  assert.equal(okMoney('2026-12-22', -1000, 0), false);
  assert.equal(okMoney('2026-12-23', 1000, 0), false);
  assert.equal(said.length, 2);
  for (const id of ['iSave', 'cSave', 'shotSave', 'vSave', 'eSave', 'kSave']) assert.ok(app.includes("$('#" + id + "').onclick = once("), id);
});

test('수입 넣기 창은 열 때마다 오늘 날짜로 시작한다', () => {
  const el = { value: '2026-12-21', classList: { add() { } } };
  const openAdd = new Function('$', 'today', 'vReset', grab(/const openAdd = k => .*;\n/) + 'return openAdd;')(() => el, () => '2026-12-22', () => { });
  openAdd(); assert.equal(el.value, '2026-12-22');
  openAdd('2026-12-05'); assert.equal(el.value, '2026-12-05');
});

test('위치 저장이 실패하면 버리지 않고 다음에 다시 저장한다', async () => {
  const run = new Function('db', 'let buf = [1, 2];' + grab(/async function flush\(\) \{[\s\S]*?\n\}/) + 'return { flush, left: () => buf };')(async () => { throw new Error('꽉 참'); });
  await assert.rejects(run.flush());
  assert.deepEqual(run.left(), [1, 2]);
});
