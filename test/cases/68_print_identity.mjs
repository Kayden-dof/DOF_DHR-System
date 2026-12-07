// =============================================================================
// 68_print_identity.mjs - 편철 표지 · 라벨요청서 자료 식별자에서 로트 상태 · 남은 수량을 뺀다 (순수 함수)
// 근거: 연결 감사 2026-12-03 4-6 · 사용자 2026-12-07 «순차적으로 전부 다 진행해줘» - 출고 · 멸균 발송 때마다
//       배치 기록은 그대로인데 열람이 «값이 다릅니다» 를 띄웠다. lib/print-identity.ts
// =============================================================================

import { readFileSync } from 'node:fs';
import { lotsForIdentity } from '../../lib/print-identity.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const lot = (status, qty_available) => ({
  lot_no: 'PD-261201-01', item_code: 'PD05050510', item_name: '5x5', qty_produced: 100, qty_sample: 2,
  qty_available, manufactured_on: '2026-12-01', expiry_date: '2029-11-30', status,
});

export default [

{
  id: 'PID-01', expect: '통과',
  name: '로트 상태 · 남은 수량이 바뀌어도 식별자에 들어가는 값은 같다',
  async run(t) {
    const before = JSON.stringify({ head: { batch_no: 'B1' }, lots: lotsForIdentity([lot('RELEASED', 98)]) });
    const after  = JSON.stringify({ head: { batch_no: 'B1' }, lots: lotsForIdentity([lot('SHIPPED', 0)]) });
    t.eq(after, before, '출고 · 멸균 뒤에도 같은 값');
  },
},

{
  id: 'PID-02', expect: '통과',
  name: '생산 · 샘플 수량, 제조번호, 기한은 그대로 덮는다 - 바뀌면 값이 달라진다',
  async run(t) {
    const a = lotsForIdentity([lot('RELEASED', 98)]);
    t.eq(Object.keys(a[0]).sort(), ['expiry_date', 'item_code', 'item_name', 'lot_no', 'manufactured_on', 'qty_produced', 'qty_sample'], '두 칸만 빠진다');
    const b = lotsForIdentity([{ ...lot('RELEASED', 98), qty_produced: 99 }]);
    t.ok(JSON.stringify(a) !== JSON.stringify(b), '생산 수량이 바뀌면 다르다');
  },
},

{
  id: 'PID-03', expect: '통과',
  name: '편철 표지 · 라벨요청서가 이 함수를 거쳐 식별자를 만든다',
  async run(t) {
    t.ok(/lots: lotsForIdentity\(lots\)/.test(src('app/print/cover/[id]/page.tsx')), '편철 표지');
    t.ok(/lots: lotsForIdentity\(lots\)/.test(src('app/print/label-request/[id]/page.tsx')), '라벨요청서');
  },
},

];
