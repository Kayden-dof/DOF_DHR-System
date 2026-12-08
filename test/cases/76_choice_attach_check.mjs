// =============================================================================
// 76_choice_attach_check.mjs - 고르기 아래 따로 붙은 확인 □ (출력 기록 첨부 · Log-data 첨부)
// 근거: 사용자 2026-12-08 «응» - DX2402 03 Rev.04 «□ 적합 □ 부적합 / 출력 기록 첨부 □» 가 «부적합 출력 기록 첨부»
//   를 보기 하나로 읽었다. 적합 · 부적합은 하나를 고르고, 첨부 □ 는 따로 표시. 값 "보기|■", 종이에는 제자리에.
//   같은 모양의 DX2401 02 Rev.01 «Log-data 확인 □ 적합 □ 부적합 / □ Log-data 첨부» 도 같이.
// =============================================================================

const W = 100;
const table = (ncol, rows) => ({ x: 0, y: 0, w: ncol * W, cols: Array(ncol).fill(W), rows: rows.map((cells) => ({ h: 20, cells })) });
const form = (...pages) => ({ page: { w: 842, h: 595 }, pages: pages.map((tables) => ({ texts: [], tables })) });
const BASE = { batchNo: 'B261208-01', woNo: 'WO-261208-01', productLotNo: null, productModel: null,
  rawItemCode: 'RM-016', rawLotNo: 'R1', sheets: 0, loadUnit: null, worker: '갑', workDate: '2026-12-08',
  issues: [], notes: [], noLotCodes: [] };
const cell = (pages, id) => pages.flatMap((p, pi) => p.tables.flatMap((tb, ti) =>
  tb.rows.flatMap((r, ri) => r.cells.map((c) => ({ ...c, at: `p${pi}t${ti}r${ri}c${c.c}` }))))).find((c) => c.at === id);
const entry = (value) => ({ value, by: '갑', at: '2026-12-08' });
const HEAD = [{ c: 0, t: '세부공정' }, { c: 1, t: '관리항목' }, { c: 2, t: '허용범위' }, { c: 3, t: '결과' }];

const F = () => form([table(4, [
  HEAD,
  [{ c: 0, t: '공정검사' }, { c: 1, t: '압력 · 온도 유지' }, { c: 2, t: '95 ~ 105 bar' }, { c: 3, t: '□ 적합   □ 부적합\n출력 기록 첨부 □' }],
  [{ c: 0, t: '공정검사' }, { c: 1, t: '유지 온도 · 압력' }, { c: 2, t: '34 ~ 40 ℃' }, { c: 3, t: 'Log-data 확인  □ 적합  □ 부적합\n□ Log-data 첨부' }],
  [{ c: 0, t: '충진' }, { c: 1, t: '추가 충진' }, { c: 2, t: '-' }, { c: 3, t: '□ 추가 충진 X\n□ 추가 충진 O' }],
])]);

export default [

{
  id: 'CAX-01', expect: '통과',
  name: '적합 · 부적합은 보기 둘, 첨부 □ 는 따로 - 둘을 함께 표시하고 종이에는 제자리에 찍는다',
  async run(t) {
    const { fillForm, choiceCheck } = await import('../../lib/br-form.ts');
    t.eq(choiceCheck('□ 1 L\n□ 2 L'), null, '보기 둘뿐인 글은 그대로');
    const blank = fillForm(F(), BASE).pages;
    const a = cell(blank, 'p0t0r1c3');
    t.eq(JSON.stringify([a.k, a.o, a.ax]), JSON.stringify(['choice', ['적합', '부적합'], '출력 기록 첨부']), '출력 기록 첨부');
    const b = cell(blank, 'p0t0r2c3');
    t.eq(JSON.stringify([b.o, b.ax]), JSON.stringify([['적합', '부적합'], 'Log-data 첨부']), 'Log-data 첨부');
    t.eq(JSON.stringify(cell(blank, 'p0t0r3c3').o), JSON.stringify(['추가 충진 X', '추가 충진 O']), '보통 고르기는 그대로');
    const done = fillForm(F(), { ...BASE, entries: { p0t0r1c3: entry('적합|■'), p0t0r2c3: entry('부적합') } }).pages;
    t.eq(cell(done, 'p0t0r1c3').t, '■ 적합   □ 부적합\n출력 기록 첨부 ■', '적합 + 첨부');
    t.eq(cell(done, 'p0t0r2c3').t, 'Log-data 확인  □ 적합  ■ 부적합\n□ Log-data 첨부', '부적합만 - 머리글 · 줄 그대로');
    const only = fillForm(F(), { ...BASE, entries: { p0t0r1c3: entry('|■') } }).pages;
    t.eq(cell(only, 'p0t0r1c3').t, '□ 적합   □ 부적합\n출력 기록 첨부 ■', '첨부만');
  },
},

{
  id: 'CAX-02', expect: '통과',
  name: '첨부는 필수 - 적합 · 부적합을 고르고 첨부 □ 도 표시해야 끝 (사용자 2026-12-08 «응 그렇게 해줘»)',
  async run(t) {
    const { fillForm, fieldsOf, cellDone } = await import('../../lib/br-form.ts');
    const at = (v, id = 'p0t0r1c3') => fieldsOf(fillForm(F(), { ...BASE, entries: { [id]: entry(v) } }).pages).find((c) => c.id === id);
    t.eq(cellDone(at('|■')), false, '첨부만');
    t.eq(cellDone(at('적합')), false, '적합만 - 첨부 없음');
    t.eq(cellDone(at('부적합')), false, '부적합만 - 첨부 없음');
    t.eq(cellDone(at('적합|■')), true, '적합 + 첨부');
    t.eq(cellDone(at('부적합|■')), true, '부적합 + 첨부');
    t.eq(cellDone(at('Log-data', 'p0t0r2c3')), false, 'Log-data 칸 빈 보기');
    t.eq(cellDone(at('적합', 'p0t0r2c3')), false, 'Log-data 칸 적합만');
    t.eq(cellDone(at('적합|■', 'p0t0r2c3')), true, 'Log-data 칸 적합 + 첨부');
    t.eq(cellDone(at('추가 충진 X', 'p0t0r3c3')), true, '보통 고르기는 그대로');
    t.eq(at('적합').op, undefined, '해당할 때만 적는 칸이 아니다 (마감 전 빈칸)');
  },
},

];
