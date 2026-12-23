// =============================================================================
// 89_customer_monthly.mjs - 경영 현황 «거래처별 주문 · 출고» (달별)
// 근거: 사용자 2026-12-15 «경영에 업체별 매출 금액 및 주문량에 대한 매월 데이터가 수집되고 있다면
//       그걸 보여주는것도 필요할거같다»
//
// 새 자료는 없다. 수주 장부 · 판매 단가 · 무상 수량 · 출고 표를 거래처 x 달로 묶기만 한다.
// 출고 금액은 v_board_money 의 출고 금액과 같은 셈이라 한 달의 거래처 합 = 그 달 출고 금액.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder, sterilReport } from '../fixtures.mjs';
import { CUSTOMER_MONTHLY_SQL, groupByCustomer } from '../../lib/customer-monthly.ts';

async function readyLot(t, m, qty = 30) {
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
  const wo = await newWorkOrder(t, m, { rawLot });
  await t.setActor(m.admin);
  const item = await t.val(`select id from item where code = 'PD05050510'`);
  const lot = await t.val(`select cut_product_lot($1,$2,$3,0)`, [wo.id, item, qty]);
  await t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]);
  await sterilReport(t, m, wo.id);
  return lot;
}

const newCustomer = (t, m, name) => t.val(
  `insert into customer (name, created_by) values ($1, $2) returning id`, [name, m.admin]);

async function order(t, m, c, po, { qty, price = null, free = 0, on = 'current_date' }) {
  const o = await t.val(
    `insert into sales_order (customer_id, customer_po_no, ordered_on, created_by)
     values ($1, $2, ${on}, $3) returning id`, [c, po, m.admin]);
  const l = await t.val(
    `insert into sales_order_line (sales_order_id, item_id, qty, unit_price, free_qty, seq)
     values ($1, (select id from item where code = 'PD05050510'), $2, $3, $4, 1) returning id`,
    [o, qty, price, free]);
  LINES.push(l);
  return { o, l };
}

const ship = (t, m, lot, line, name, qty) => t.val(
  `insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by, sales_order_line_id)
   values ($1, $2, $3, current_date, $4, $5) returning id`, [lot, name, qty, m.admin, line]);

/*
 * 시험 40 SF-01 은 PD05050510 의 판매 단가(v_sales_price)를 그 시험의 줄만으로 본다. 여기서 적은 단가는
 * 끝나면 걷는다 - 주문서 · 줄은 지울 수 없다 (S03)
 */
const LINES = [];
const tidy = (t) => t.rows(`update sales_order_line set unit_price = null where id = any($1::uuid[])`, [LINES.splice(0)]);

const thisMonth = (t) => t.val(`select date_trunc('month', timezone('Asia/Seoul', now()))::date::text`);

export default [

{
  id: 'CM-01', expect: '통과',
  name: '거래처 x 달 - 주문 건 · 수량 · 금액(무상 뺌) · 출고 수량 · 금액 · 단가 없는 수량 · 취소한 주문은 뺀다 · 읽기 전용 역할로 읽힌다',
  async run(t) {
    const m = await master(t);
    try {
    const a = await newCustomer(t, m, 'CM01 가 거래처');
    const b = await newCustomer(t, m, 'CM01 나 거래처');
    const lot = await readyLot(t, m, 30);

    const a1 = await order(t, m, a, 'CM01-A1', { qty: 10, price: 25000, free: 2 });
    await order(t, m, a, 'CM01-A2', { qty: 4 });                          // 단가 없음
    const x = await order(t, m, a, 'CM01-AX', { qty: 99, price: 1000 });  // 취소한다
    await t.rows(`update sales_order set cancelled_at = now(), cancelled_by = $2, cancel_reason = '중복 접수'
                   where id = $1`, [x.o, m.admin]);
    const b1 = await order(t, m, b, 'CM01-B1', { qty: 5, price: 30000 });
    /* 지난달 주문은 지난달 줄로 */
    await order(t, m, b, 'CM01-B0', { qty: 3, price: 30000, on: "current_date - interval '1 month'" });

    await ship(t, m, lot, a1.l, 'CM01 가 거래처', 5);
    await ship(t, m, lot, b1.l, 'CM01 나 거래처', 5);

    const month = await thisMonth(t);
    const rows = (await t.asRole('app_readonly', () => t.rows(CUSTOMER_MONTHLY_SQL)))
      .filter((r) => r.name.startsWith('CM01'));
    const ra = rows.find((r) => r.key === a && r.month === month);
    t.eq(ra.orders, 2, '살아 있는 주문서 둘 (취소 하나는 뺀다)');
    t.eq(ra.order_qty, 14, '주문 수량 10 + 4');
    t.eq(Number(ra.order_won), 200000, '주문 금액 = (10 - 무상 2) x 25,000');
    t.eq(ra.order_unpriced, 4, '단가 없는 주문 수량');
    t.eq(ra.shipped_qty, 5, '출고 수량');
    t.eq(Number(ra.shipped_won), 100000, '출고 금액 = 5 x 25,000 x 8 ÷ 10');

    const rb = rows.filter((r) => r.key === b);
    t.eq(rb.length, 2, '나 거래처는 이번 달 · 지난달 두 줄');
    t.eq(rb[0].month, month, '달은 최근 것부터');
    t.eq(Number(rb[0].shipped_won), 150000, '나 거래처 출고 5 x 30,000');
    t.eq(rb[1].order_qty, 3, '지난달 주문');
    t.eq(rb[1].shipped_qty, 0, '지난달 출고 없음');

    const g = groupByCustomer(rows);
    t.eq(g.map((x) => x.name), ['CM01 나 거래처', 'CM01 가 거래처'], '금액이 큰 거래처가 먼저 (나 390,000 > 가 300,000)');
    t.eq(g[0].total.order_qty, 8, '12달 합 주문 수량 5 + 3');
    t.eq(g[0].total.shipped_won, 150000, '12달 합 출고 금액');
    } finally { await tidy(t); }
  },
},

{
  id: 'CM-02', expect: '통과',
  name: '한 달의 거래처 출고 금액 · 수량 합 = 경영 «수입 · 지출» 의 그 달 출고 금액 · 수량 (무상 수량이 있는 줄도)',
  async run(t) {
    const m = await master(t);
    try {
      const c = await newCustomer(t, m, 'CM02 거래처');
      const lot = await readyLot(t, m, 10);
      const x = await order(t, m, c, 'CM02-1', { qty: 7, price: 10000, free: 3 });
      await ship(t, m, lot, x.l, 'CM02 거래처', 4);

      const month = await thisMonth(t);
      const rows = (await t.rows(CUSTOMER_MONTHLY_SQL)).filter((r) => r.month === month);
      const mine = rows.find((r) => r.key === c);
      t.eq(Number(mine.shipped_won), Math.round(4 * 10000 * 4 / 7), '출고 금액 = 4 x 10,000 x (7 - 3) ÷ 7');

      const sum = rows.reduce((a, r) => a + Number(r.shipped_won), 0);
      const sumQty = rows.reduce((a, r) => a + Number(r.shipped_qty), 0);
      const board = await t.one(
        `select revenue::float8 as revenue, shipped_qty from v_board_money where month = $1::date`, [month]);
      t.ok(Math.abs(sum - Number(board.revenue)) <= rows.length,
        `거래처 합 ${sum} ≈ 출고 금액 ${board.revenue} (거래처마다 반올림 차이만)`);
      t.eq(sumQty, board.shipped_qty, '거래처 출고 수량 합 = 그 달 출고 수량');
    } finally { await tidy(t); }
  },
},

{
  id: 'CM-03', expect: '확인',
  name: '경영 현황 판 - 수주를 여는 사람에게만 · 셈은 lib/customer-monthly 한 곳',
  async run(t) {
    const fs = await import('node:fs');
    /* 질의는 lib/board-db 로 옮겼다 (12-23 인쇄와 같이 쓰려고) - 화면과 함께 본다 */
    const page = fs.readFileSync(new URL('../../app/(admin)/board/page.tsx', import.meta.url), 'utf8')
      + fs.readFileSync(new URL('../../lib/board-db.ts', import.meta.url), 'utf8');
    t.ok(page.includes('customerMonths: canOrders ? await db.rows<CustomerMonthRow>(CUSTOMER_MONTHLY_SQL) : []'), '수주를 여는 사람만 읽는다');
    t.ok(page.includes('title="거래처별 주문 · 출고"'), '판 제목');
    t.ok(page.includes('<Def term="주문">') && page.includes('<Def term="출고">'), '설명');
  },
},

];
