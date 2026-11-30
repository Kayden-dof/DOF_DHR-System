// =============================================================================
// 47_customer_contract.mjs - 경영 현황의 «거래처 계약» (0184 자료를 경영에서 읽는다)
// 근거: 사용자 2026-11-30 «시덴코 관련해서 계약 정보나 이런건 경영에 뜨게 작업되어있나?» → «네, 더해 줘»
//
// 계약 정보(계약일 · 종료 예정 · 계약 형명 · 단가 · 메모)가 있는 쓰는 거래처만 낸다. 경영열람은
// 읽기 전용 역할(app_readonly)로 돌므로 그 역할로 읽힌다는 것까지 본다.
// =============================================================================

import { masterData as master } from '../fixtures.mjs';
import { CONTRACTS_SQL } from '../../lib/customer-contract.ts';

/* 거래처는 지울 수 없다 (S03). 계약 형명을 걷고 쓰지 않음으로 돌려 다른 시험의 목록에서 뺀다 */
async function tidy(t, ids) {
  for (const id of ids) {
    await t.rows(`delete from customer_item_price where customer_id = $1`, [id]);
    await t.rows(`update customer set is_active = false where id = $1`, [id]);
  }
}

const newCustomer = (t, m, name, cols = {}) => t.val(
  `insert into customer (name, created_by, contract_on, contract_until, contract_note, is_active)
   values ($1, $2, $3, $4, $5, $6) returning id`,
  [name, m.admin, cols.on ?? null, cols.until ?? null, cols.note ?? null, cols.active ?? true]);

export default [

{
  id: 'CC-01', expect: '통과',
  name: '계약 정보가 있는 쓰는 거래처만 · 계약 형명은 코드 순 단가와 함께 · 읽기 전용 역할로 읽힌다',
  async run(t) {
    const m = await master(t);
    const ids = [];
    try {
      const a = await newCustomer(t, m, 'CC01 계약 거래처', { on: '2026-10-15', note: '판매분만 정산' });
      ids.push(a);
      for (const [code, price] of [['PD10150510', 70000], ['PD05050510', 25000]]) {
        await t.rows(
          `insert into customer_item_price (customer_id, item_id, unit_price, created_by)
           values ($1, (select id from item where code = $2), $3, $4)`, [a, code, price, m.admin]);
      }
      /* 계약 형명만 있고 날짜 · 메모가 없는 거래처도 계약 거래처다 */
      const b = await newCustomer(t, m, 'CC01 형명만 거래처');
      ids.push(b);
      await t.rows(
        `insert into customer_item_price (customer_id, item_id, unit_price, created_by)
         values ($1, (select id from item where code = 'PD05050510'), 30000, $2)`, [b, m.admin]);
      ids.push(await newCustomer(t, m, 'CC01 계약 없는 거래처'));
      ids.push(await newCustomer(t, m, 'CC01 안 쓰는 거래처', { on: '2026-01-01', active: false }));

      const rows = await t.asRole('app_readonly', () => t.rows(CONTRACTS_SQL));
      const mine = rows.filter((r) => r.name.startsWith('CC01'));
      t.eq(mine.map((r) => r.name).sort(), ['CC01 계약 거래처', 'CC01 형명만 거래처'], '계약 정보가 있는 쓰는 거래처만');

      const ra = mine.find((r) => r.id === a);
      t.eq(ra.contract_on, '2026-10-15', '계약일');
      t.eq(ra.contract_until, null, '종료 예정일 없음');
      t.eq(ra.days_left, null, '종료일이 없으면 남은 날도 없다');
      t.eq(ra.contract_note, '판매분만 정산', '계약 메모');
      t.eq(ra.prices.map((p) => [p.code, Number(p.unit_price)]),
        [['PD05050510', 25000], ['PD10150510', 70000]], '계약 형명은 코드 순, 개당 단가');
    } finally { await tidy(t, ids); }
  },
},

{
  id: 'CC-02', expect: '통과',
  name: '종료 예정일까지 남은 날 - 지났으면 음수 · 종료일이 가까운 거래처가 먼저',
  async run(t) {
    const m = await master(t);
    const ids = [];
    try {
      const today = await t.val(`select (timezone('Asia/Seoul', now()))::date::text`);
      const past = await newCustomer(t, m, 'CC02 지난 거래처', {
        on: '2025-01-01', until: await t.val(`select ($1::date - 3)::text`, [today]) });
      const soon = await newCustomer(t, m, 'CC02 곧 끝나는 거래처', {
        on: '2025-01-01', until: await t.val(`select ($1::date + 10)::text`, [today]) });
      const open = await newCustomer(t, m, 'CC02 종료일 없는 거래처', { on: '2025-01-01' });
      ids.push(past, soon, open);

      const rows = (await t.asRole('app_readonly', () => t.rows(CONTRACTS_SQL)))
        .filter((r) => r.name.startsWith('CC02'));
      t.eq(rows.map((r) => r.id), [past, soon, open], '종료일 가까운 순, 종료일 없는 거래처는 끝');
      t.eq(rows.map((r) => r.days_left), [-3, 10, null], '남은 날');
    } finally { await tidy(t, ids); }
  },
},

];
