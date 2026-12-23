// 12/22 점검에서 나온 오류가 다시 생기지 않는지: 두 번 저장, 마이너스·미래 날짜, 저장 실패 때 위치 버려짐
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const grab = re => { const m = app.match(re); assert.ok(m, String(re)); return m[0]; };

// 돈 적는 부분을 app.js 에서 그대로 떼어 와 흉내 낸 저장소로 돌린다
function money(rows = [], now = '2026-12-22') {
  let id = 0; const db = new Map(), says = [];
  for (const r of rows) db.set(++id, { ...r, id });
  const env = {
    today: () => now, pad: n => String(n).padStart(2, '0'), dayStart: k => Date.parse(k + 'T06:00:00+09:00'), won: n => Math.round(n).toLocaleString('ko-KR'), localStorage: { getItem: () => null }, D: () => ({ tax: 3.3, ins: 1, fee: 0 }),
    dayOf: r => r.day, isCost: r => r.kind === 'cost', rowAmt: r => (r.amt || 0) + (r.promo || 0), fail: false,
    range: async () => [...db.values()].map(r => ({ ...r })),
    swapRows: async (_, ids, add) => { if (env.fail) throw new Error('꽉 참'); await new Promise(r => setTimeout(r, 2)); for (const i of ids) db.delete(i); for (const r of add) { const k = r.id ?? ++id; db.set(k, { ...r, id: k }); } },
    toast: m => says.push(m), vSay: m => says.push(m), paintTab: async () => { }, widgetPush() { }, kgCalcPer: async () => { }, shownDay: () => now, closeEd() { }, openMoney() { }
  };
  const src = 'let INC = {};' + grab(/const PLATS = .*;\n/) + grab(/const mdTxt = .*;\n/) + grab(/const tOf = .*;\n/) + grab(/async function loadMoney\(\) .*\n/) + grab(/const rowsOn = .*;\n/) + grab(/function stlDed\(g\) .*\n/) + grab(/function sumUp\(rows\) \{[\s\S]*?\n\}/)
    + grab(/async function putMoney\([\s\S]*?\n\}/) + ';' + grab(/async function moneyBack\(.*\n/) + grab(/const memoOf = .*;\n/) + grab(/async function putMemo\(.*\n/) + grab(/const snapOf = .*;\n/) + grab(/let mQ = .*;\n/) + grab(/const moneyJob = .*;\n/) + grab(/async function moneyChanged\(\) .*\n/)
    + 'const mDraft = {};' + grab(/const eul = .*;\n/) + grab(/const undoAct = .*;\n/) + grab(/const kOf = .*;\n/) + grab(/const kDate = .*;\n/) + grab(/const kAdd = .*;\n/) + grab(/const usedApps = .*;\n/) + grab(/const myApps = .*;\n/) + grab(/async function putVoice\([\s\S]*?\n\}/) + ';' + grab(/function takeVoice\([\s\S]*?\n\}/)
    + ';return { putMemo, memoOf, putMoney, moneyJob, moneyBack, snapOf, loadMoney, rowsOn, sumUp, takeVoice, myApps, mDraft, idle: () => mQ };';
  const names = Object.keys(env).filter(n => n !== 'fail');
  return { ...new Function(...names, src)(...names.map(n => env[n])), env, db, says, sum: () => [...db.values()].reduce((a, r) => a + (r.amt || 0) + (r.promo || 0), 0) };
}
const inc = (amt, x) => ({ t: 1, day: '2026-12-22', kind: 'inc', plat: '배민', cnt: 1, amt, promo: 0, memo: '', ...x });

test('같은 앱 금액을 몇 번 고쳐도 한 줄이고, 나눠 적은 것은 합쳐 남기고, 되돌리면 그대로 돌아온다', async () => {
  const m = money([inc(10000, { cnt: 2, memo: '점심' }), inc(20000, { cnt: 3 }), inc(5000, { plat: '쿠팡이츠' })]); await m.loadMoney();
  const snap = m.snapOf('2026-12-22', 'i:배민');
  await Promise.all([31000, 32000, 33000].map(amt => m.moneyJob(() => m.putMoney('2026-12-22', 'inc', '배민', { amt, cnt: 6 })))); // 빠르게 세 번
  const rows = m.rowsOn('2026-12-22', 'i:배민');
  assert.equal(rows.length, 1); assert.equal(rows[0].amt, 33000); assert.deepEqual(rows[0].parts.map(p => [p.amt, p.memo]), [[10000, '점심'], [20000, '']]);
  assert.equal(m.sum(), 38000);
  await m.moneyJob(() => m.moneyBack([snap]));
  assert.deepEqual(m.rowsOn('2026-12-22', 'i:배민').map(r => r.amt).sort(), [10000, 20000]); assert.equal(m.sum(), 35000);
  await m.moneyJob(() => m.putMoney('2026-12-22', 'inc', '쿠팡이츠', { amt: 0 })); // 0 으로 지우면 줄도 없어진다
  assert.equal(m.rowsOn('2026-12-22', 'i:쿠팡이츠').length, 0);
});

test('메모: 나눠 적은 메모는 이어 보이고, 금액을 고쳐도 남고, 돈이 없는 줄에는 안 붙는다', async () => {
  const m = money([inc(10000, { memo: '점심' }), inc(20000, { memo: '비' })]), k = '2026-12-22'; await m.loadMoney();
  assert.equal(m.memoOf(k, 'i:배민'), '점심 / 비');
  await m.moneyJob(() => m.putMemo(k, 'i:배민', '할증')); assert.equal(m.memoOf(k, 'i:배민'), '할증'); assert.equal(m.sum(), 30000); assert.equal(m.db.size, 2);
  await m.moneyJob(() => m.putMoney(k, 'inc', '배민', { amt: 33000, cnt: 6 })); assert.equal(m.memoOf(k, 'i:배민'), '할증'); assert.equal(m.db.size, 1);
  await m.moneyJob(() => m.putMemo(k, 'i:쿠팡이츠', '없는 줄')); assert.equal(m.db.size, 1);
});

test('쓰는 앱은 적은 기록을 보고 앱이 알아서 고른다', async () => {
  const m = money([inc(5000, { plat: '요기요', day: '2026-12-20' }), inc(5000, { plat: '땡겨요', day: '2026-10-01' }), inc(3000, { kind: 'cost', plat: '기타', day: '2026-12-21' })]); await m.loadMoney();
  assert.deepEqual(m.myApps(), ['배민', '쿠팡이츠', '요기요']);
});

test('저장이 실패하면 알려 주고, 다음 저장은 다시 된다', async () => {
  const m = money(); await m.loadMoney();
  m.env.fail = true; await m.moneyJob(() => m.putMoney('2026-12-22', 'inc', '배민', { amt: 1000 }));
  assert.equal(m.db.size, 0); assert.match(m.says[0], /저장하지 못했어요/);
  m.env.fail = false; await m.moneyJob(() => m.putMoney('2026-12-22', 'inc', '배민', { amt: 1000 }));
  assert.equal(m.sum(), 1000);
});

test('말로 적기: 오늘 합계를 다시 말하면 바꾸고, 추가분이면 더하고, 앞날에는 안 적고, 짐작한 금액은 확인 전에 저장하지 않는다', async () => {
  const m = money(), say = async r => { m.takeVoice([].concat(r).map(x => ({ type: 'inc', cat: '배민', cnt: 0, amt: 0, promo: 0, day: '2026-12-22', ...x }))); await new Promise(r => setTimeout(r, 1)); await m.idle(); };
  await m.loadMoney();
  await say({ cnt: 8, amt: 30000 }); await say({ cnt: 20, amt: 80000 });
  assert.equal(m.sum(), 80000); assert.match(m.says.at(-1), /바꿨어요. 전에는 30,000원/);
  await say({ cnt: 1, amt: 4000 }); assert.equal(m.sum(), 84000); assert.match(m.says.at(-1), /더했어요. 모두 84,000원/);
  await say({ amt: 9000, day: '2026-12-24' }); assert.equal(m.sum(), 84000); assert.match(m.says.at(-1), /앞으로 올 날짜/);
  await say({ amt: 66004, guess: true, cat: '쿠팡이츠' }); assert.equal(m.sum(), 84000); assert.equal(m.mDraft['2026-12-22|i:쿠팡이츠'].v.amt, 66004);
  await say([{ type: 'cost', cat: '기름값', amt: 7000 }, { type: 'cost', cat: '기름값', amt: 5000 }]); assert.equal(m.sumUp(m.rowsOn('2026-12-22')).cost, 12000);
});

test('돈 칸에는 숫자만 들어가고(마이너스 없음), 달력에서 앞날은 누를 수 없다', () => {
  assert.match(app, /Number\(i\.value\.replace\(\/\\D\/g, ''\)\)/);
  assert.match(app, /i\.value\.replace\(\/\\D\/g, ''\)\.slice\(0, 9\)/);
  assert.match(app, /k > today\(\) \? ' disabled' : ''|k > tk \? ' disabled' : ''/);
});

test('위치 저장이 실패하면 버리지 않고 다음에 다시 저장한다', async () => {
  const run = new Function('db', 'let buf = [1, 2];' + grab(/async function flush\(\) \{[\s\S]*?\n\}/) + 'return { flush, left: () => buf };')(async () => { throw new Error('꽉 참'); });
  await assert.rejects(run.flush());
  assert.deepEqual(run.left(), [1, 2]);
});

test('한 줄로 합쳐 적은 날의 옛 zip 을 다시 불러와도 두 번 들어가지 않고, 새 줄은 모두 들어간다', async () => {
  const body = grab(/const key = i => \[i\.day[\s\S]*?return ni;/);
  const p = [{ cnt: 2, amt: 10000, promo: 0, memo: '점심' }, { cnt: 3, amt: 20000, promo: 0, memo: '' }];
  const rows = [{ day: '2026-12-20', kind: 'inc', plat: '배민', cnt: 6, amt: 33000, promo: 0, memo: '점심', parts: p }];
  const day = (d, x) => ({ day: d, kind: 'inc', plat: '배민', ...x }), put = [];
  const run = new Function('range', 'put', 'dayStart', 'r', "'use strict'; return (async () => { " + body + ' })()');
  const n = await run(async () => rows, async (s, o) => { put.push(o); }, () => 0, { inc: [...p.map(x => day('2026-12-20', x)), ...p.map(x => day('2026-12-21', x))] });
  assert.equal(n, 2);
  assert.deepEqual(put.map(o => [o.day, o.amt]), [['2026-12-21', 10000], ['2026-12-21', 20000]]);
});

test('운행을 저장하는 중에는 새 기록을 시작하지 않고, 달린 운행은 위치를 거절해도 지우지 않는다', () => {
  assert.match(grab(/async function stopNativeRec\(\) \{[\s\S]*?\n\}/), /S\.rec = false; S\.ending = true;/);
  assert.match(grab(/async function startRec\(\) \{[\s\S]*?\n\}/), /if \(S\.ending\) \{[^\n]*return; \}\n  if \(NATIVE\)/);
  assert.match(grab(/function setRecFace\(on\) \{[\s\S]*?\n\}/), /S\.ending = false/);
  assert.match(grab(/function onPosErr\(e\) \{[\s\S]*?\n\}/), /S\.rec && !S\.any\) dropRec/);
});

test('블랙박스 시계를 못 읽었으면 하루가 지나기 전에는 영상을 포기하지 않는다', () => {
  const sure = (auto, set, ago) => new Function('bbAutoSkew', 'bbSkewSet', grab(/function bbSure\(ev\) \{[^\n]*\}/) + 'return bbSure({ t: Date.now() - ' + ago + ' });')(auto, set);
  assert.equal(sure(null, false, 5 * 36e5), false);
  assert.equal(sure(null, false, 25 * 36e5), true);
  assert.equal(sure(0, false, 5 * 36e5), true);
  assert.equal(sure(null, true, 5 * 36e5), true);
  assert.equal((app.match(/bbSure\b/g) || []).length, 3); // 만든 곳 + '없음'을 적는 두 곳
});
