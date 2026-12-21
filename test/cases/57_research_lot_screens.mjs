// =============================================================================
// 57_research_lot_screens.mjs - 연구용 시약 로트 화면 (0198)
// 근거: 56_research_lot 와 같다 (사용자 2026-12-01 · 12-02). 막는 것은 DB 가 하고(56), 여기서는 화면이 연구용 로트를
//       빼거나 보이고, 투입 액션이 «아직 없는» 연구용 로트를 research_lot_for 로 바꾸는지 원본을 읽어 본다 (선례 54).
// =============================================================================

import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const count = (s, w) => s.split(w).length - 1;

export default [

{
  id: 'RLS-01', expect: '통과',
  name: '현장 · 관리 투입: 연구용 배치면 품목마다 «연구용 RS-…» 를 맨 앞에, 정식 목록에는 연구용 로트가 없고, 투입 액션이 rs: 를 research_lot_for 로 바꾼다',
  async run(t) {
    const page = src('app/(work)/work/[id]/page.tsx');
    t.ok(page.includes(`'rs:' ||`), '현장 lots 질의가 rs: 줄을 만든다');
    t.ok(page.includes('not ml.is_research'), '현장 정식 lots 에 연구용 로트가 없다');
    const act = src('app/(work)/work/actions.ts');

    const rec = src('app/(admin)/production/[id]/record/[pr]/page.tsx');
    t.ok(rec.includes(`'rs:' ||`) && rec.includes('is_research'), '관리 «투입 더하기» 로트 목록');

    /* rs: 를 바꾸는 일은 한 곳 (최종 검토 I-2 - 기록서 투입이 빠져 uuid 오류가 났다) */
    const lib = src('lib/research-lot.ts');
    t.ok(/export async function resolveLotId\(/.test(lib) && lib.includes(`'rs:'`) && /research_lot_for\(/.test(lib),
      'lib/research-lot.ts resolveLotId');
    t.ok(count(act, 'resolveLotId(') >= 2, '현장 투입 · 기록서 투입 두 액션이 resolveLotId 를 쓴다');
    t.ok(/issueFromSheet[\s\S]{0,700}resolveLotId\(/.test(act), '기록서 투입(issueFromSheet)이 바꾼다');
    const ra = src('app/(admin)/production/record-actions.ts');
    t.ok(ra.includes('resolveLotId('), '관리 강제 투입이 바꾼다');

    const br = src('app/(work)/work/[id]/br-sheet.tsx');
    t.ok(/research\?: boolean/.test(br), '기록서 로트 타입에 연구용 표시');
    t.ok(/max=\{lot\.research \? undefined : Number\(lot\.qty_available\)\}/.test(br), '기록서 수량 패드는 연구용이면 한도 없음');
    t.ok(/LotNoPicker[\s\S]{0,400}!l\.research/.test(br), '별첨 로트번호 칸에서 연구용 줄을 뺀다');
  },
},

{
  id: 'RLS-02', expect: '통과',
  name: '자재 화면은 연구용 로트를 빼고, 재고 화면에 «연구용 로트» 단가 고침, 경영 › 원가에 «연구용 샘플» 이 따로 선다',
  async run(t) {
    t.ok(src('app/(admin)/material/page.tsx').includes('not ml.is_research'), '자재 목록');
    t.ok(count(src('app/(admin)/material/movement/page.tsx'), 'is_research') >= 3, '재고 이동 세 곳');
    t.ok(count(src('app/(admin)/material/overview/page.tsx'), 'is_research') >= 2, '자재 개요 최근 입고 두 곳');
    t.ok(src('app/(admin)/production/solution/[id]/page.tsx').includes('is_research'), '원액 기록서 로트 (관리)');
    t.ok(src('app/(work)/work/solution/[id]/page.tsx').includes('is_research'), '원액 기록서 로트 (현장)');
    t.ok(count(src('lib/item-list.ts'), 'is_research') >= 2, '품목 목록 재고 · 최근 단가');

    const stock = src('app/(admin)/material/stock/page.tsx');
    t.ok(stock.includes('연구용 로트') && stock.includes('ml.is_research') && stock.includes('ResearchLotPrice'),
      '재고 화면 «연구용 로트» 목록');
    const act = src('app/(admin)/material/actions.ts');
    t.ok(/export async function setResearchLotPrice\(/.test(act) && /and is_research/.test(act),
      '연구용 로트 단가만 고치는 액션');
    t.ok(src('app/(admin)/material/stock/research-lot-price.tsx')
      .includes('고치면 이 로트를 쓴 연구용 배치가 다시 셈됩니다'), '단가 칸 옆 안내');

    const cost = src('app/(admin)/board/cost/page.tsx');
    t.ok(cost.includes('연구용 샘플') && /wo_is_research\(wo\.id\)\s/.test(cost) && cost.includes('lot_unit_price('),
      '경영 › 원가 «연구용 샘플» 칸 · 단가 없는 연구용 투입');
  },
},

];
