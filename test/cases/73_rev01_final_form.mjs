// =============================================================================
// 73_rev01_final_form.mjs - DX2401 Rev.01 확정본 제조기록서 양식 읽기
// 근거: 사용자 2026-12-07 «작업표준서 및 제조기록서 개정된 (Rev.01) 있어. 전체 확인해주고, 관련해서
//   DHR 시스템에 바로 반영 진행해줘» - F706-DX2401-01~09 Rev.01 확정본(개정일자 2026.11.27).
//   확정본은 개정안(v17)과 모양이 다르다.
//     별첨 20X PBS   허용범위 «160 g» 한 값 + «1L 기준 허용오차 ± 0.2 g» + «제조배수 X ___»
//     07 재단         형명표가 세부공정 표 가운데서 시작 · 치수 측정표(«NO. | #1 | #2») · 쪽 머리의
//                     «제조번호 | GM- | 모델명 | PD | 합격수량 | ea» 짝 줄 · 이물질 쪽의 재단 줄
//                     («합격 수량») · 머리 줄 없이 이어지는 마지막 쪽
//     머리표          원재료 수량 결과 칸에 «장» · 포장 · 멸균 모델명 칸에 «PD» 가 인쇄됨
// =============================================================================

const W = 100;
const table = (ncol, rows) => ({ x: 0, y: 0, w: ncol * W, cols: Array(ncol).fill(W), rows: rows.map((cells) => ({ h: 20, cells })) });
const form = (...pages) => ({ page: { w: 842, h: 595 }, pages: pages.map((tables) => ({ texts: [], tables })) });
const BASE = { batchNo: 'B261207-01', woNo: 'WO-261207-01', productLotNo: 'GM261207-001', productModel: 'PD05050510',
  rawItemCode: 'RM-006', rawLotNo: 'R1', sheets: 12, loadUnit: '장', worker: '갑', workDate: '2026-12-07',
  issues: [], notes: [], noLotCodes: [] };
const cells = (pages) => pages.flatMap((p, pi) => p.tables.flatMap((t, ti) =>
  t.rows.flatMap((r, ri) => r.cells.map((c) => ({ ...c, at: `p${pi}t${ti}r${ri}c${c.c}` })))));
const at = (pages, id) => cells(pages).find((c) => c.at === id);

/* 확정본 F706-DX2401-03-01 칭량 표 (열 8개: 허용범위 2칸 · 결과 2칸) */
const PBS = () => form([table(8, [
  [{ c: 0, t: '세부공정' }, { c: 1, t: '관리항목' }, { c: 2, cs: 2, t: '허용범위' }, { c: 4, cs: 2, t: '결과' },
   { c: 6, t: '작업(검사)자' }, { c: 7, t: '일자' }],
  [{ c: 0, rs: 3, t: '20X PBS 제조\n(칭량)' }, { c: 1, t: '염화나트륨' }, { c: 2, t: '160 g' },
   { c: 3, rs: 3, t: '1L 기준\n허용오차\n± 0.2 g' }, { c: 4, rs: 3, t: '제조배수\nX _______' }, { c: 5, t: 'g' },
   { c: 6, rs: 3 }, { c: 7, rs: 3 }],
  [{ c: 1, t: '염화칼륨' }, { c: 2, t: '4.0 g' }, { c: 5, t: 'g' }],
  [{ c: 1, t: '정제수' }, { c: 2, t: '1 L' }, { c: 5, t: 'L' }],
])]);

export default [

{
  id: 'R1F-01', expect: '통과',
  name: '별첨 칭량 - «160 g» ± 0.2 g 를 1 L 기준 범위로 읽고, 제조배수는 정제수 양 ÷ 1 L 로 적는다',
  async run(t) {
    const { fillForm } = await import('../../lib/br-form.ts');
    const blank = fillForm(PBS(), { ...BASE, appendix: true }).pages;
    const nacl = at(blank, 'p0t0r1c5');
    t.eq(nacl.k, 'number', '염화나트륨 결과는 제조배수 칸이 아니라 오른쪽 g 칸');
    t.eq(JSON.stringify(nacl.bs), JSON.stringify({ id: 'p0t0r3c5', base: 1, lo: 159.8, hi: 160.2, u: 'g' }), '160 ± 0.2 g (1 L 기준)');
    t.eq(at(blank, 'p0t0r2c5').bs?.lo, 3.8, '4.0 ± 0.2 g');
    t.eq(at(blank, 'p0t0r3c5').bb, 1, '정제수 결과가 기준 생산량 칸 (1 L)');
    t.eq(at(blank, 'p0t0r1c4').k, undefined, '제조배수 칸은 적는 칸이 아니다');
    const five = fillForm(PBS(), { ...BASE, appendix: true,
      entries: { p0t0r3c5: { value: '5', by: '갑', at: '2026-12-07' } } }).pages;
    t.eq(at(five, 'p0t0r1c4').t, '제조배수\nX 5', '정제수 5 L → 제조배수 5');
  },
},

{
  id: 'R1F-02', expect: '통과',
  name: '07 재단 - 형명표 · 치수 짝 줄 · 측정표 · 이물질 쪽 재단 줄 · 머리 줄 없는 마지막 쪽',
  async run(t) {
    const { fillForm } = await import('../../lib/br-form.ts');
    const f = form(
      /* 형명표: 세부공정 머리 줄 아래에서 «두께 체크 | □ 0.5-1» 로 시작한다 */
      [table(5, [
        [{ c: 0, t: '세부공정' }, { c: 1, cs: 2, t: '결과' }, { c: 3, t: '작업(검사)자' }, { c: 4, t: '일자' }],
        [{ c: 0, t: '재단' }, { c: 1, cs: 2, t: '아래 형명표에 체크' }, { c: 3 }, { c: 4 }],
        [{ c: 0, t: '두께 체크' }, { c: 1, cs: 2, t: '□ 0.5-1' }, { c: 3, cs: 2, t: '□ 1-1.5' }],
        [{ c: 0, t: '가로X세로(cm)' }, { c: 1, t: '모델명 체크' }, { c: 2, t: '수량' }, { c: 3, t: '모델명 체크' }, { c: 4, t: '수량' }],
        [{ c: 0, t: '5X5' }, { c: 1, t: '□ PD05050510' }, { c: 2 }, { c: 3, t: '□ PD05051015' }, { c: 4 }],
      ])],
      /* 치수 쪽: 세부공정 머리 · 짝 줄 · 측정표 */
      [table(6, [
        [{ c: 0, t: '세부공정' }, { c: 1, t: '관리항목' }, { c: 2, t: '허용범위' }, { c: 3, t: '결과' }, { c: 4, t: '작업(검사)자' }, { c: 5, t: '일자' }],
        [{ c: 0, t: '공정검사' }, { c: 1, t: '치수' }, { c: 2, t: '+ 10% 이내' }, { c: 3, t: '치수 기재' }, { c: 4 }, { c: 5 }],
        [{ c: 0, t: '제조번호' }, { c: 1, t: 'GM-' }, { c: 2, t: '모델명' }, { c: 3, t: 'PD' }, { c: 4, t: '합격수량' }, { c: 5, t: 'ea' }],
        [{ c: 0, t: 'NO.' }, { c: 1, t: '#1' }, { c: 2, t: '#2' }, { c: 3, t: 'NO.' }, { c: 4, t: '가로' }, { c: 5, t: '세로' }],
        [{ c: 0, t: '1' }, { c: 1 }, { c: 2 }, { c: 3, t: '1' }, { c: 4 }, { c: 5 }],
      ])],
      /* 이물질 쪽: 재단 줄 «NO | 제조번호 | 모델명 | 합격 수량 | 확인자 | 일자» */
      [table(6, [
        [{ c: 0, t: 'NO' }, { c: 1, t: '제조번호' }, { c: 2, t: '모델명' }, { c: 3, t: '합격 수량' }, { c: 4, t: '확인자' }, { c: 5, t: '일자' }],
        [{ c: 0 }, { c: 1, t: 'GM-' }, { c: 2, t: 'PD' }, { c: 3 }, { c: 4, rs: 2 }, { c: 5, rs: 2 }],
        [{ c: 0 }, { c: 1, t: 'GM-' }, { c: 2, t: 'PD' }, { c: 3 }],
      ])],
      /* 머리 줄 없이 이어지는 마지막 쪽 - 위 세부공정 머리 줄 뜻 (작업자 · 일자) */
      [table(6, [
        [{ c: 0, t: '라벨인쇄요청' }, { c: 1, t: '라벨인쇄기록지' }, { c: 2, t: '수량 확인' },
         { c: 3, t: '라벨인쇄기록지 F706-03 첨부 □' }, { c: 4 }, { c: 5 }],
      ])],
    );
    const r = fillForm(f, { ...BASE, cutLots: [{ lot_no: 'GM261207-001', code: 'PD05050510', qty: 20 }] });
    const p = r.pages;
    t.eq(at(p, 'p0t0r2c1').lb, '두께 체크 · 0.5-1', '형명표 두께 칸');
    t.eq(at(p, 'p0t0r4c2').k, 'number', '형명표 수량 칸 (작업자 열 뜻을 물려받지 않는다)');
    t.eq(at(p, 'p0t0r4c4').sg, undefined, '형명표 오른쪽 수량 칸은 서명 칸이 아니다');
    t.eq(at(p, 'p0t0r1c3').sg, 'worker', '재단 줄 작업자 칸');
    t.eq(at(p, 'p1t0r2c1').k, 'text', '짝 줄 제조번호');
    t.eq(at(p, 'p1t0r2c5').k, 'number', '짝 줄 합격수량');
    t.eq(at(p, 'p1t0r4c4').lb, '치수 · 1번 · 가로', '측정값 칸 이름');
    t.eq(at(p, 'p1t0r4c5').sg, undefined, '측정값 칸은 일자 칸이 아니다');
    t.eq(at(p, 'p2t0r1c1').t, 'GM261207-001', '첫 재단 줄 = 첫 제품 로트');
    t.eq(at(p, 'p2t0r1c3').t, '20', '합격 수량 = 제품 로트 수량');
    t.eq(at(p, 'p2t0r1c4').ck, true, '확인자 칸');
    t.eq(r.cut.filter((x) => x.row === 0).length, 3, '재단 줄 0 에 제조번호 · 모델명 · 수량 (치수 짝 줄은 세지 않는다)');
    t.eq(at(p, 'p3t0r0c4').sg, 'worker', '마지막 쪽은 세부공정 열 뜻 - 작업자');
    t.eq(JSON.stringify(at(p, 'p3t0r0c3').o), JSON.stringify(['라벨인쇄기록지 F706-03 첨부']), '끝에 붙은 □ 의 보기');
  },
},

{
  id: 'R1F-03', expect: '통과',
  name: '머리표 - 원재료 수량 결과 «장» 칸에 장입 수, 포장 · 멸균 «PD» 칸에 모델명',
  async run(t) {
    const { fillForm } = await import('../../lib/br-form.ts');
    const p = fillForm(form([
      table(6, [
        [{ c: 0, t: '투입자재' }, { c: 1, t: '자재명' }, { c: 2, t: '자재규격' }, { c: 3, t: '부여로트번호' }, { c: 4, t: '작업(검사)자' }, { c: 5, t: '일자' }],
        [{ c: 0 }, { c: 1, t: '돼지 진피' }, { c: 2, t: 'RM-006' }, { c: 3 }, { c: 4 }, { c: 5 }],
      ]),
      table(6, [
        [{ c: 0, t: '세부공정' }, { c: 1, t: '관리항목' }, { c: 2, t: '허용범위' }, { c: 3, t: '결과' }, { c: 4, t: '작업(검사)자' }, { c: 5, t: '일자' }],
        [{ c: 0, t: '원자재(돼지 진피)\n투입량' }, { c: 1, t: '수량' }, { c: 2, t: '1 ~ 20 장' }, { c: 3, t: '장' }, { c: 4 }, { c: 5 }],
      ]),
    ]), BASE).pages;
    t.eq(at(p, 'p0t1r1c3').t, '12 장', '장입 수');
    const q = fillForm(form([table(3, [
      [{ c: 0, t: '제품명' }, { c: 1, t: '제조번호(로트번호)' }, { c: 2, t: '모델명' }],
      [{ c: 0, t: '메디포젠' }, { c: 1, t: 'GM-\n(배치번호 B              )' }, { c: 2, t: 'PD' }],
    ])]), BASE).pages;
    t.eq(at(q, 'p0t0r1c2').t, 'PD05050510', '모델명');
    t.eq(at(q, 'p0t0r1c1').t, 'GM261207-001\n(배치번호 B261207-01)', '제조번호 · 배치번호');
  },
},

];
