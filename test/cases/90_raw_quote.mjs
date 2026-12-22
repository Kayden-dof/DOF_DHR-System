// =============================================================================
// 90_raw_quote.mjs - 경영 «원가» 의 돼지진피 견적 단가 (DB 없음, 계산만)
// 근거: 사용자 2026-12-16 «Porcine Dermis Kg 당 $896.10 - 원재료 단가다.. 경영화면에 반영해줘.
//       저게 kg 당 단가고 +@ 금액으로 관세랑 운송비 같은게 있긴할거라»
//       견적서 QUO-DOF-04072025: 6 kg + 4 kg x US$896.10 + 포장 US$450 = US$9,411 + 운송비
// =============================================================================

import { RM006_QUOTE, rawQuoteCost } from '../../lib/raw-quote.ts';

const eq = (a, b, what) => { if (Math.abs(a - b) > 0.005) throw new Error(`${what}: ${a} ≠ ${b}`); };

export default [

{
  id: 'RD-01', expect: '통과',
  name: '실제 발주서 금액 그대로 - 5 kg x US$985.71 = US$4,928.55 · 포장 더해 US$5,378.55 · 9월 평균 1,359.7원 → 7,313,214원 · 운송비 · 관세 · 통관은 «미정»',
  async run() {
    const c = rawQuoteCost(RM006_QUOTE);
    eq(c.kg, 5, 'kg');
    eq(c.goodsUsd, 4928.55, '물품');
    eq(c.knownUsd, 5378.55, '물품 + 포장');
    if (c.dutyKrw !== null) throw new Error('운송비를 모르면 관세도 모른다');
    if (c.missing.join() !== '항공 운송비,관세,통관 · 국내 운송') throw new Error(`미정 ${c.missing}`);
    if (Math.round(c.knownKrw) !== 7313214) throw new Error(`원화 ${c.knownKrw} - DHR 발주서 금액 7,313,214원과 같아야 한다`);
  },
},

{
  id: 'RD-02', expect: '통과',
  name: '운송비 · 관세(CIF 기준) · 통관비를 넣으면 kg 당 · 장당에 얹힌다 · 잰 장당 무게는 어림이 아니다',
  async run() {
    const q = { ...RM006_QUOTE, usdPerKg: 896.1, fx: 1000, freightUsd: 589, dutyPct: 8, clearKrw: 200000, sheetCm: [20, 20],
      lines: [{ spec: 'a', kg: 10, mm: [1.5, 2], sheetGram: 100 }] };
    const c = rawQuoteCost(q);
    eq(c.knownUsd, 8961 + 450 + 589, 'CIF');
    eq(c.dutyKrw, 10000 * 1000 * 0.08, '관세');
    eq(c.knownKrw, 10000000 + 800000 + 200000, '합계');
    eq(c.krwPerKg, 1100000, 'kg 당');
    if (c.missing.length) throw new Error('다 안다');
    const l = c.lines[0];
    if (l.estimated) throw new Error('잰 무게');
    eq(l.krwPerSheet, 110000, '장당');
    eq(l.krwPerCm2, 110000 / 400, 'cm² 당');
    eq(l.sheets, 100, '장 수');
  },
},

{
  id: 'RD-03', expect: '통과',
  name: '장당 무게는 첫 입고 실측(5 kg = 63장) - 장당 값 = DHR 로트 단가(7,313,214 ÷ 63) · 모르면 25 x 25 cm x 두께 x 밀도로 어림',
  async run() {
    const real = rawQuoteCost(RM006_QUOTE).lines[0];
    if (real.estimated) throw new Error('실측인데 어림');
    eq(real.sheetGram, 5000 / 63, '실측 g');
    eq(real.sheets, 63, '5 kg 이면 63장');
    if (Math.round(real.krwPerSheet) !== 116083) throw new Error(`장당 ${real.krwPerSheet}`);
    const q = { ...RM006_QUOTE, lines: [{ ...RM006_QUOTE.lines[0], sheetGram: null }] };
    const l = rawQuoteCost(q).lines[0];
    if (!l.estimated) throw new Error('어림 표시');
    eq(l.sheetGram, 625 * 0.075 * 1.1, 'g');
  },
},

];
