// 정산 화면(v67)의 셈: 기간 나누기, 앞뒤로 넘기기, 막대가 하루도 빠뜨리지 않는지, 목표까지 남은 돈
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const grab = re => { const m = app.match(re); assert.ok(m, String(re)); return m[0]; };

function settle(rows, now, goals = {}) {
  const INC = {}; for (const r of rows) (INC[r.day] ||= []).push({ kind: 'inc', plat: '배민', cnt: 0, promo: 0, ...r });
  const els = {}, el = q => els[q] ||= { hidden: false, textContent: '', innerHTML: '', style: {}, querySelector: s => el(q + ' ' + s) };
  const src = grab(/const DOW = .*;\n/) + grab(/const kOf = .*;\n/) + grab(/const kDate = .*;\n/) + grab(/const kAdd = .*;\n/) + grab(/const mdTxt = .*;\n/) + grab(/const dayTxt = .*;\n/) + grab(/const weekOf = .*\n/)
    + grab(/const rowsOn = .*;\n/) + grab(/const rowsIn = .*;\n/) + grab(/function stlDed\(g\) .*\n/) + grab(/function sumUp\(rows\) \{[\s\S]*?\n\}/) + grab(/const monAdd = .*;\n/) + grab(/const manTxt = .*;\n/)
    + 'let stlP = "week", stlEdit = false;' + grab(/const lastOf = .*;\n/) + grab(/const stlSpan = .*;\n/) + grab(/function stlStep\([\s\S]*?\n\}/) + grab(/function stlTitle\([\s\S]*?\n\}/) + grab(/function stlParts\([\s\S]*?\n\}/) + grab(/function stlThan\([\s\S]*?\n\}/) + grab(/function paintGoal\([\s\S]*?\n\}/)
    + ';return { stlSpan, stlStep, stlTitle, stlParts, stlThan, paintGoal, sumUp, rowsIn, kAdd, manTxt };';
  const env = { INC, today: () => now, pad: n => String(n).padStart(2, '0'), won: n => Math.round(n).toLocaleString('ko-KR'), isCost: r => r.kind === 'cost', rowAmt: r => (r.amt || 0) + (r.promo || 0), D: () => ({ tax: 3.3, ins: 1, fee: 0, goal: goals.mon || 0, week: goals.week || 0 }), $: el };
  const f = new Function(...Object.keys(env), src)(...Object.values(env));
  f.goal = (p, k = now) => { const [a, z] = f.stlSpan(p, k); f.paintGoal(p, a, z, now >= a && now <= z, f.sumUp(f.rowsIn(a, z))); return { hidden: el('#stlGoal').hidden, tit: el('#gTit').innerHTML, txt: el('#gTxt').textContent, bar: el('#stlGoal .gb i').style.width }; };
  return f;
}

test('기간: 주는 월요일부터, 달과 해는 끝까지, 넘길 때 달을 건너뛰지 않는다', () => {
  const s = settle([], '2026-12-29');
  assert.deepEqual(s.stlSpan('week', '2026-12-29'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(s.stlSpan('month', '2028-02-10'), ['2028-02-01', '2028-02-29']);
  assert.equal(s.stlStep('month', '2026-12-31', -1), '2026-11-30');
  assert.equal(s.stlStep('month', '2026-03-31', -1), '2026-02-28');
  assert.equal(s.stlStep('year', '2028-02-29', -1), '2027-02-28');
  assert.equal(s.stlStep('week', '2026-12-29', -1), '2026-12-22');
  assert.equal(s.stlTitle('week', '2026-12-28', '2027-01-03'), '12월 28일 ~ 1월 3일');
  assert.equal(s.stlTitle('month', '2025-11-01', '2025-11-30'), '2025년 11월');
});

test('막대는 기간의 모든 날을 한 번씩만 담는다', () => {
  const s = settle([], '2026-12-29');
  for (const [p, k] of [['week', '2026-12-29'], ['month', '2026-12-01'], ['month', '2027-02-01'], ['month', '2026-08-15'], ['year', '2028-05-05']]) {
    const [a, z] = s.stlSpan(p, k); let at = a;
    for (const x of s.stlParts(p, a, z)) { assert.equal(x.a, at, p + k); assert.ok(x.z >= x.a); at = s.kAdd(x.z, 1); }
    assert.equal(at, s.kAdd(z, 1), p + k);
  }
});

test('주간 목표: 남은 돈과 하루 몫, 오늘 이미 벌었으면 내일부터로 나눈다', () => {
  const s = settle([{ day: '2026-12-28', amt: 100000 }], '2026-12-29', { week: 700000 });
  let g = s.goal('week'); assert.match(g.tit, /700,000원 <em>14%/); assert.equal(g.txt, '번 돈 100,000원, 600,000원 더 벌면 돼요\n남은 6일 동안 하루 100,000원씩');
  g = s.goal('day'); assert.equal(g.tit, '오늘 몫 100,000원'); assert.equal(g.bar, '0.0%');
  const t = settle([{ day: '2026-12-28', amt: 100000 }, { day: '2026-12-29', amt: 50000 }], '2026-12-29', { week: 700000 });
  assert.equal(t.goal('week').txt, '번 돈 150,000원, 550,000원 더 벌면 돼요\n남은 5일 동안 하루 110,000원씩');
  g = t.goal('day'); assert.equal(g.tit, '오늘 몫 100,000원'); assert.equal(g.bar, '50.0%'); assert.match(g.txt, /50,000원 더 벌면 돼요/);
  assert.equal(settle([{ day: '2026-12-28', amt: 710000 }], '2026-12-29', { week: 700000 }).goal('week').txt, '다 채웠어요. 10,000원 더 벌었어요');
  assert.equal(settle([{ day: '2026-12-28', amt: 710000 }], '2026-12-29', { week: 700000 }).goal('day').txt, '이번 주 목표를 이미 채웠어요');
  assert.equal(settle([{ day: '2026-12-22', amt: 500000 }], '2026-12-29', { week: 700000 }).goal('week', '2026-12-22').txt, '200,000원 모자랐어요');
});

test('목표가 없으면 정하라고 알려 주고, 하루·한 해에는 안 나온다', () => {
  const s = settle([], '2026-12-29');
  assert.equal(s.goal('week').tit, '주간 목표'); assert.equal(s.goal('month').tit, '월 목표');
  assert.ok(s.goal('day').hidden); assert.ok(s.goal('year').hidden);
});

test('지난주 이맘때까지만 견준다', () => {
  const s = settle([{ day: '2026-12-21', amt: 50000 }, { day: '2026-12-22', amt: 50000 }, { day: '2026-12-26', amt: 900000 }, { day: '2026-12-28', amt: 120000 }], '2026-12-29');
  assert.match(s.stlThan('week', '2026-12-28', '2027-01-03', true, s.sumUp(s.rowsIn('2026-12-28', '2027-01-03'))), /지난주 이맘때보다 20% 많아요/);
  assert.equal(s.manTxt(-23000), '−2.3');
  assert.equal(s.manTxt(-400), '0');
});

test('하루 목표(오늘 몫)는 화면에 보이는 100원 올림 숫자와 달성 문구가 같다', () => {
  // 700,000 / 6 = 116,666.67 → 오늘 몫은 116,700원
  const a = settle([{ day: '2026-12-29', amt: 116667 }], '2026-12-29', { week: 700000 }).goal('day');
  assert.equal(a.tit, '오늘 몫 116,700원');
  assert.match(a.txt, /100원 더 벌면 돼요/);
  const b = settle([{ day: '2026-12-29', amt: 116700 }], '2026-12-29', { week: 700000 }).goal('day');
  assert.equal(b.txt, '다 채웠어요');
  const c = settle([{ day: '2026-12-29', amt: 120000 }], '2026-12-29', { week: 700000 }).goal('day');
  assert.equal(c.txt, '다 채웠어요. 3,300원 더 벌었어요');
});

test('아래 메뉴는 오늘·정산·내 기록이고, 정산은 주간 목표가 있는 이번 주로 열린다', () => {
  assert.deepEqual([...html.matchAll(/<button data-t="(\w+)"/g)].map(m => m[1]), ['home', 'stl', 'inc']);
  assert.match(app, /let stlP = 'week'/);
  for (const id of ['stlTop', 'stlMoney', 'stlGoal', 'stlBars', 'stlTools', 'stlList']) assert.ok(html.includes('id="' + id + '"'), id);
});
