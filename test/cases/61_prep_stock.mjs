// =============================================================================
// 61_prep_stock.mjs - 현장 준비 카드 «챙길 것» 의 재고 칸 (순수 함수, DB 를 쓰지 않는다)
// 근거: 사용자 2026-12-03 B261201-01 바로잡기 뒤 «연구용 시약 로트가 제대로 인지되고 있는지 점검» - 연구용 배치의
//       준비 카드가 연구용 로트(재고 무제한)를 모르고 정식 재고가 적으면 «모자람» 을 띄웠다. lib/prep-stock.ts
// =============================================================================

import { readFileSync } from 'node:fs';
import { prepStock, prepShort } from '../../lib/prep-stock.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const L = (item_id, qty_available, research) => ({ item_id, qty_available, ...(research ? { research: true } : {}) });

export default [

{
  id: 'PREP-01', expect: '통과',
  name: '정식 배치: 품목마다 로트 잔여를 더하고, 필요량보다 적으면 모자람',
  async run(t) {
    const s = prepStock([L('nacl', '200'), L('nacl', '50.5'), L('etoh', '10')]);
    t.eq(s.get('nacl'), { have: 250.5, research: false }, '염화나트륨 두 로트를 더한다');
    t.eq(prepShort(s.get('nacl'), { known: true, qty: 293 }), true, '293 g 이 필요하면 모자람');
    t.eq(prepShort(s.get('etoh'), { known: true, qty: 2.4 }), false, '2.4 L 면 넉넉함');
    t.eq(prepShort(s.get('h2o2'), { known: true, qty: 1 }), true, '로트가 하나도 없으면 재고 0 · 모자람');
  },
},

{
  id: 'PREP-02', expect: '통과',
  name: '연구용 배치: «연구용 RS-…» 줄이 있는 품목은 재고 무제한 - 정식 재고가 0 이어도 모자람이 아니다',
  async run(t) {
    /* 화면 lots 의 rs: 줄은 qty_available 0 · research true 로 온다 (page.tsx) */
    const s = prepStock([L('nacl', '0', true), L('nacl', '100'), L('naoh', '0', true)]);
    t.eq(s.get('nacl'), { have: 100, research: true }, '연구용 줄이 있으면 연구용, 정식 잔여는 그대로 센다');
    t.eq(prepShort(s.get('nacl'), { known: true, qty: 293 }), false, '정식 100 < 293 이어도 모자람 아님');
    t.eq(prepShort(s.get('naoh'), { known: true, qty: 1 }), false, '정식 로트가 없어도 모자람 아님');
  },
},

{
  id: 'PREP-03', expect: '통과',
  name: '연구용 배치라도 연구용 줄이 없는 품목(원재료 · 완제품)은 정식 재고로 모자람을 본다',
  async run(t) {
    const s = prepStock([L('nacl', '0', true), L('raw', '2')]);
    t.eq(s.get('raw'), { have: 2, research: false }, '원재료는 연구용 로트를 두지 않는다');
    t.eq(prepShort(s.get('raw'), { known: true, qty: 6 }), true, '6장이 필요한데 2장이면 모자람');
  },
},

{
  id: 'PREP-04', expect: '통과',
  name: '필요량을 모르면(구성표 양 없음) 모자람을 짚지 않는다',
  async run(t) {
    const s = prepStock([L('nacl', '0')]);
    t.eq(prepShort(s.get('nacl'), { known: false, qty: 0 }), false, '양을 모르면 짚지 않는다');
  },
},

{
  id: 'PREP-05', expect: '통과',
  name: '현장 준비 카드가 이 함수로 재고를 보고, 연구용 품목은 «연구용 · 재고 무제한» 이라 적는다',
  async run(t) {
    /* 준비 카드는 현장 화면을 나누며 panel/prep-card.tsx 로 옮겼다 (2026-12-07 개선 6) */
    const wp = src('app/(work)/work/[id]/panel/prep-card.tsx');
    t.ok(/import \{[^}]*prepStock[^}]*\} from '@\/lib\/prep-stock'/.test(wp), 'lib/prep-stock 를 가져온다');
    t.ok(/function PrepCard[\s\S]{0,4000}prepStock\(lots\)/.test(wp), '준비 카드가 prepStock(lots) 로 센다');
    t.ok(/function PrepCard[\s\S]{0,6000}prepShort\(/.test(wp), '모자람은 prepShort 로 본다');
    t.ok(/function PrepCard[\s\S]{0,6000}연구용 · 재고 무제한/.test(wp), '연구용 품목은 «연구용 · 재고 무제한»');
    t.ok(!/function PrepCard[\s\S]{0,4000}const onHand = new Map/.test(wp), '준비 카드 안의 옛 재고 셈은 없다');
  },
},

];
