// =============================================================================
// 75_dx2402_blanks.mjs - DX2402 확정 양식의 남은 밑줄 빈칸을 적는 칸으로
// 근거: 사용자 2026-12-08 «응 당연히» (0211 의 Rev.01 06 · 07 빈칸 칸과 같은 방식으로 DX2402 전부).
//   □ 없는 빈칸 글 → 빈칸 글 칸(fill), 여럿을 함께 표시하는 □ 글 → fill + □ 자리(bx),
//   이름표 자리에 인쇄된 빈칸 글(병 1 · CO₂ 봄베 번호)도 적는 칸. 값 "a|b|c" 는 밑줄 · □ 의 글 차례.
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

/* F706-DX2402-01 Rev.03 모양을 줄인 것 */
const F01 = () => form([table(4, [
  HEAD,
  [{ c: 0, t: '원재료 불출' }, { c: 1, t: '불출 수량 · 시각' }, { c: 2, t: '수불대장 기록' }, { c: 3, t: '______ 개    불출 ____ : ____' }],
  [{ c: 0, t: '형명별 적합 수량' }, { c: 1, t: '두께 3 · 너비 4 mm' }, { c: 2, t: '길이 20 · 30 mm' },
   { c: 3, t: '□ PC032004 ___ EA   □ PC033004 ___ EA' }],
  [{ c: 0, t: '병 배정' }, { c: 1, t: '병 1   PC03______   ____ g   □1 L  □2 L' }, { c: 3, t: '병 2   PC03______   ____ g   □1 L  □2 L' }],
  [{ c: 0, t: '정제수 헹굼' }, { c: 1, t: '회차 확인' }, { c: 2, t: '8회' }, { c: 3, t: '1□ 2□ 3□\n종료 시 ______ ℃' }],
  [{ c: 0, t: '반출 (위탁)' }, { c: 1, t: '반출 수량 · 반출일' }, { c: 2, t: '-' }, { c: 3, t: '______ EA\n반출 ____ . ____ . ____' }],
  [{ c: 0, t: '1차 불활화' }, { c: 1, t: '중단 · 재시작' }, { c: 2, t: '-' }, { c: 3, t: '중단 ____ : ____    재시작 ____ : ____' }],
])]);

export default [

{
  id: 'DXB-01', expect: '통과',
  name: '□ 없는 빈칸 글은 빈칸 글 칸 - 수치 · 시각 · 날짜 자리를 가리고, 적은 값이 밑줄 자리에 찍힌다',
  async run(t) {
    const { fillForm, blankTokens } = await import('../../lib/br-form.ts');
    const blank = fillForm(F01(), BASE).pages;
    const qty = cell(blank, 'p0t0r1c3');
    t.eq([qty.k, qty.op, qty.lb], ['fill', undefined, '원재료 불출 · 불출 수량 · 시각 · 수불대장 기록'], '필수 칸');
    t.eq(blankTokens(qty.bt).filter((x) => x.k).map((x) => x.k).join(','), 'n,hh,mm', '수치 · 시 · 분');
    t.eq(blankTokens(cell(blank, 'p0t0r5c3').bt).filter((x) => x.k).map((x) => x.k).join(','), 'n,y,mo,d', '수치 · 날짜');
    t.eq(cell(blank, 'p0t0r6c3').op, true, '중단 · 재시작은 해당할 때만');
    const done = fillForm(F01(), { ...BASE, entries: { p0t0r1c3: entry('12|09|30'), p0t0r5c3: entry('120|2026|12|08') } }).pages;
    t.eq(cell(done, 'p0t0r1c3').t, '12 개    불출 09 : 30', '인쇄 글');
    t.eq(cell(done, 'p0t0r5c3').t, '120 EA\n반출 2026 . 12 . 08', '날짜 인쇄 글');
  },
},

{
  id: 'DXB-02', expect: '통과',
  name: '여럿을 함께 표시하는 □ 글 - 형명별 수량을 둘 다 적고, 수량을 적은 형명의 □ 는 저절로 ■ · 회차 □ 는 누른 것만',
  async run(t) {
    const { fillForm, fieldsOf, multiBox } = await import('../../lib/br-form.ts');
    t.eq(multiBox('□ 없음    □ 있음 ____ : ____'), false, '하나를 고르는 보기는 그대로 고르기');
    const blank = fillForm(F01(), BASE).pages;
    const pc = cell(blank, 'p0t0r2c3');
    t.eq([pc.k, pc.bx, pc.op], ['fill', true, true], '형명 줄은 만든 형명만 - 조건부');
    t.ok(fieldsOf(blank).some((c) => c.id === 'p0t0r2c3'), '적을 칸 목록에 든다');
    const done = fillForm(F01(), { ...BASE, entries: {
      p0t0r2c3: entry('|20||15'),
      p0t0r4c3: entry('v|v||25.1'),
    } }).pages;
    t.eq(cell(done, 'p0t0r2c3').t, '■ PC032004 20 EA   ■ PC033004 15 EA', '형명 둘 다');
    t.eq(cell(done, 'p0t0r4c3').t, '1■ 2■ 3□\n종료 시 25.1 ℃', '회차 · 온도');
    const one = fillForm(F01(), { ...BASE, entries: { p0t0r2c3: entry('|20') } }).pages;
    t.eq(cell(one, 'p0t0r2c3').t, '■ PC032004 20 EA   □ PC033004 ___ EA', '안 적은 형명은 밑줄 그대로');
  },
},

{
  id: 'DXB-03', expect: '통과',
  name: '이름표 자리에 인쇄된 «병 1 PC03___ ___ g □1 L □2 L» 도 적는 칸 - 병마다 이름, 둘째 병부터 조건부',
  async run(t) {
    const { fillForm } = await import('../../lib/br-form.ts');
    const blank = fillForm(F01(), BASE).pages;
    const b1 = cell(blank, 'p0t0r3c1');
    const b2 = cell(blank, 'p0t0r3c3');
    t.eq([b1.k, b1.lb, b1.op], ['choice', '병 배정 · 병 1', undefined], '병 1 - 필수');
    t.eq([b2.k, b2.lb, b2.op], ['choice', '병 배정 · 병 2', true], '병 2 - 조건부');
    t.eq(JSON.stringify(b1.o), JSON.stringify(['1 L', '2 L']), '보기');
    const done = fillForm(F01(), { ...BASE, entries: { p0t0r3c1: entry('1 L|2004|85.2') } }).pages;
    t.eq(cell(done, 'p0t0r3c1').t, '병 1   PC032004   85.2 g   ■ 1 L  □ 2 L', '인쇄 글');
  },
},

];
