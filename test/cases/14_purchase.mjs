// =============================================================================
// 14_purchase.mjs · 발주와 입고 (§4.4 · 0102)
//
// 발주는 나눠 들어올 수 있다. 전에는 첫 로트 하나만 붙어도 발주가 통째로
// 입고 완료가 되어, 두 번째 입고를 그 발주에 못 붙이고 최소 재고선 알림도
// 남은 미입고분을 못 셌다.
//
// 시스템은 여기서 판정하지 않는다. 무엇이 합격인지 묻지 않고, 적힌 수량을
// 더해 발주 수량에 닿았는지만 본다. 많이 들어와도 막지 않는다 (§2).
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, reverify } from '../fixtures.mjs';
import { loadPurchaseForms, RECEIVE_ORDERS_SQL } from '../../lib/purchase-forms-db.ts';

/** 발주 하나. 수량은 사용 단위다 (§4.2) */
async function newOrder(t, m, itemId, qty, opts = {}) {
  return t.val(
    `insert into purchase_order (po_no, item_id, supplier_id, qty, unit_price,
       ordered_at, ordered_by, status)
     values ($1,$2,$3,$4,$5, current_date, $6, $7) returning id`,
    [opts.po_no ?? `PO-T-${Math.random().toString(36).slice(2, 9)}`,
     itemId, opts.supplier ?? m.supplier, qty, opts.price ?? 1000, m.admin,
     opts.status ?? 'ORDERED']);
}

/** 그 발주로 자재를 넣는다. */
async function receive(t, m, po, itemId, qty) {
  return newMaterialLot(t, m, itemId, { qty, po });
}

const stateOf = (t, po) =>
  t.one(`select status, po_received(id)::numeric as got from purchase_order where id = $1`,
        [po]);

export default [

{
  id: 'PO-01', expect: '통과',
  name: '절반만 들어오면 발주중으로 남는다',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 20);
    await receive(t, m, po, m.reagent, 8);

    const s = await stateOf(t, po);
    t.eq(Number(s.got), 8, '입고 누계');
    t.eq(s.status, 'ORDERED', '발주 상태');
  },
},

{
  id: 'PO-02', expect: '통과',
  name: '나머지가 들어오면 입고 완료로 넘어간다',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 20);
    await receive(t, m, po, m.reagent, 8);
    await receive(t, m, po, m.reagent, 12);

    const s = await stateOf(t, po);
    t.eq(Number(s.got), 20, '입고 누계');
    t.eq(s.status, 'RECEIVED', '발주 상태');
  },
},

{
  id: 'PO-03', expect: '통과',
  name: '두 번째 입고도 같은 발주에 붙는다',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 20);
    await receive(t, m, po, m.reagent, 8);

    /*
     * 화면의 "연결할 발주" 고르개는 status='ORDERED' 만 담는다. 절반 들어온
     * 발주가 거기 남아 있지 않으면 나머지를 붙일 자리가 없다 - 그것이 이
     * 이관을 만든 까닭이다.
     */
    const open = await t.val(
      `select count(*)::int from purchase_order where id = $1 and status = 'ORDERED'`, [po]);
    t.eq(open, 1, '고르개에 남아 있는가');

    await receive(t, m, po, m.reagent, 12);
    t.eq((await stateOf(t, po)).status, 'RECEIVED', '마저 붙인 뒤');
  },
},

{
  id: 'PO-04', expect: '통과',
  name: '발주보다 많이 들어와도 막지 않는다',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 10);
    await t.resolves(() => receive(t, m, po, m.reagent, 25));

    const s = await stateOf(t, po);
    t.eq(Number(s.got), 25, '입고 누계');
    t.eq(s.status, 'RECEIVED', '발주 상태');
  },
},

{
  id: 'PO-05', expect: '통과',
  name: '취소된 발주는 물건이 들어와도 취소로 남는다',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 10, { status: 'CANCELLED' });
    await receive(t, m, po, m.reagent, 10);

    /* 취소는 사람이 내린 결정이다. 뒤늦게 물건이 왔다고 시스템이 되돌리지 않는다 */
    t.eq((await stateOf(t, po)).status, 'CANCELLED', '발주 상태');
  },
},

{
  id: 'PO-06', expect: '통과',
  name: '최소 재고선은 아직 안 온 만큼만 발주중으로 센다',
  async run(t) {
    const m = await master(t);
    /* 재고를 0 으로 두고 기준선을 세운다 */
    await t.rows(`update item set min_stock = 100 where id = $1`, [m.reagent2]);

    const po = await newOrder(t, m, m.reagent2, 60);
    const before = await t.one(
      `select on_hand::numeric as h, on_order::numeric as n
         from v_reorder_alert where id = $1`, [m.reagent2]);
    t.eq(Number(before.n), 60, '입고 전 발주중');

    await receive(t, m, po, m.reagent2, 25);
    const after = await t.one(
      `select on_hand::numeric as h, on_order::numeric as n
         from v_reorder_alert where id = $1`, [m.reagent2]);

    /*
     * 전에는 발주 수량을 통째로 셌다. 25 가 들어와 재고로 잡혔는데 발주중도
     * 60 그대로라, 보유 + 발주중이 85 로 부풀었다.
     *
     * 보유는 늘어난 만큼으로 본다 - 이 시험은 자료가 쌓인 DB 를 물려받으므로
     * 절대값을 박으면 앞 시험이 뭘 넣었는지에 따라 흔들린다.
     */
    t.eq(Number(after.n), 35, '남은 발주중');
    t.eq(Number(after.h) - Number(before.h), 25, '늘어난 보유');
  },
},

{
  id: 'PO-07', expect: '통과',
  name: '상태가 그대로면 감사추적에 빈 변경을 쌓지 않는다',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 30);

    const seen = () => t.val(
      `select count(*)::int from audit_log
        where table_name = 'purchase_order' and record_id = $1 and action = 'UPDATE'`, [po]);

    await receive(t, m, po, m.reagent, 5);
    const a = await seen();
    await receive(t, m, po, m.reagent, 5);
    const b = await seen();

    /*
     * 둘 다 ORDERED 인 채다. 같은 값을 다시 써도 트리거는 UPDATE 를 잡으므로,
     * 막지 않으면 로트를 넣을 때마다 "발주를 바꿨다" 가 쌓여 진짜 변경이
     * 그 속에 묻힌다 (§10).
     */
    t.eq(b, a, '빈 변경이 늘지 않았는가');

    await receive(t, m, po, m.reagent, 20);
    t.eq((await seen()) > b, true, '실제로 넘어갈 때는 남는가');
  },
},

{
  id: 'PO-08', expect: '통과',
  name: '직접 고친 최소 재고선은 다시 셈이 덮지 않고, 되돌리면 다시 잡힌다 (0175)',
  async run(t) {
    const m = await master(t);
    const line = () => t.one(
      `select min_stock::numeric as s, min_stock_auto::numeric as a, min_stock_manual as hand
         from item where id = $1`, [m.reagent2]);

    /* 구성표 품목: 다시 셈이 선을 자동값으로 잡는다 */
    await t.rows(`update item set min_stock_manual = false where id = $1`, [m.reagent2]);
    await t.val(`select suggest_min_stock(90)`);
    const a = await line();
    t.eq(Number(a.a) > 0, true, '자동값이 셈해졌는가');
    t.eq(Number(a.s), Number(a.a), '선 = 자동값');

    /* 사람이 고치면 다시 셈이 선을 두고 자동값만 다시 적는다 */
    await t.rows(`update item set min_stock = 7, min_stock_manual = true, min_stock_auto = 1 where id = $1`,
                 [m.reagent2]);
    await t.val(`select suggest_min_stock(90)`);
    const b = await line();
    t.eq(Number(b.s), 7, '직접 고친 선이 남는가');
    t.eq(Number(b.a), Number(a.a), '자동값은 새로 셈해지는가');

    /* 되돌리면(재고 화면 resetMinStock 과 같은 쓰기) 다음 다시 셈부터 다시 자동값이 선을 정한다 */
    await t.rows(`update item set min_stock = 99, min_stock_manual = false where id = $1`, [m.reagent2]);
    await t.val(`select suggest_min_stock(90)`);
    const c = await line();
    t.eq(Number(c.s), Number(a.a), '되돌린 뒤 선 = 자동값');
    t.eq(c.hand, false, '직접 표시가 풀렸는가');
  },
},

{
  id: 'PO-09', expect: '통과',
  name: '원액 원료의 선 = 처방 x 한 배치 사용량 x 4, 원액이 작성 중 판 구성표에만 있어도 (0176)',
  async run(t) {
    const m = await master(t);
    const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
    const mk = (code, name, type, uom, extra = '') => t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion${extra ? ', shelf_life_months' : ''})
       values ($1, $2, $3::item_type, $4, $4, 1${extra ? ', 24' : ''}) returning id`, [code, name, type, uom]);
    const fin = await mk(`PD-T9${tag}`, '시험 완제품', 'FIN', 'EA', 'fin');
    const sol = await mk(`SL-T9${tag}`, '시험 원액', 'SOLUTION', 'L');
    const rg = await mk(`RG-T9${tag}`, '시험 원액 원료', 'REAGENT', 'g');
    const pc = `TP9${tag}`;

    /* 시행 중 판: 원액이 구성표에 없다 (DX2401 Rev.00 처럼) */
    const act = await t.val(
      `insert into device_master (item_id, revision, status, product_code, effective_from)
       values ($1, 'Rev.00', 'DRAFT', $2, current_date) returning id`, [fin, pc]);
    await reverify(t, act, m.admin);
    /* 작성 중 판: 원액이 공정 둘에 1.6 L 씩 (DX2401 Rev.01 처럼) */
    const draft = await t.val(
      `insert into device_master (item_id, revision, status, product_code)
       values ($1, 'Rev.01', 'DRAFT', $2) returning id`, [fin, pc]);
    for (const [seq, code] of [[1, 'OP-A'], [2, 'OP-B']]) {
      const op = await t.val(
        `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
         values ($1, $2, $3, $3, false) returning id`, [draft, seq, code]);
      const bom = await t.val(
        `insert into dmr_bom (operation_id, component_item_id, basis) values ($1, $2, 'SHEET_TIER') returning id`,
        [op, sol]);
      await t.rows(`insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty) values ($1, 1, 30, 1.6)`, [bom]);
    }

    await t.rows(`update item set batch_use = 3.2 where id = $1`, [sol]);
    await t.rows(`insert into solution_recipe (solution_item_id, input_item_id, qty_per_unit) values ($1, $2, 28.8)`,
                 [sol, rg]);
    await t.val(`select suggest_min_stock(90)`);

    const r = await t.one(`select min_stock::numeric as s, min_stock_basis as b from item where id = $1`, [rg]);
    /* 28.8 g/L x 3.2 L x 4 배치. 지난 제조 비율이 아니라 처방으로 */
    t.eq(Number(r.s), 368.64, '처방 x 3.2 L x 4');
    t.eq(/배치당 3\.2 L/.test(r.b ?? '') && /1 L 당 처방/.test(r.b ?? ''), true, '근거에 사용량 · 처방');
    /* 원액 자체는 자체 생산이라 선을 두지 않는다 (0172) */
    t.eq(await t.val(`select min_stock from item where id = $1`, [sol]), null, '원액 선 없음');

    /* 품목 수정 창(saveRecipe)은 앱 권한으로 처방을 고치고 지운다 - 감사추적에 남는다 */
    await t.rows(`select set_config('app.user_id', $1, false)`, [m.admin]);
    await t.asRole('app_role', async () => {
      await t.rows(`update solution_recipe set qty_per_unit = 30 where solution_item_id = $1`, [sol]);
      await t.rows(`update item set batch_use = 2 where id = $1`, [sol]);
      await t.val(`select suggest_min_stock(90)`);
    });
    t.eq(Number(await t.val(`select min_stock from item where id = $1`, [rg])), 240, '고친 처방 30 x 2 L x 4');
    await t.asRole('app_role', () =>
      t.rows(`delete from solution_recipe where solution_item_id = $1`, [sol]));
    t.eq(await t.val(
      `select count(*)::int from audit_log where table_name = 'solution_recipe' and action = 'DELETE'
          and old_value->>'solution_item_id' = $1`, [sol]), 1, '지운 처방 줄이 감사추적에');

    await t.rows(`update device_master set status = 'DRAFT' where id = $1`, [act]);
  },
},

{
  id: 'PO-10', expect: '통과',
  name: '발주 취소 되돌리기 - 발주중으로, 다 받은 발주면 입고 완료로 (0189 · 사용자 2026-11-30)',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent, 20);
    await receive(t, m, po, m.reagent, 8);
    await t.rows(`update purchase_order set status = 'CANCELLED' where id = $1`, [po]);
    t.eq(await t.val(`select restore_po($1)`, [po]), 'ORDERED', '되돌린 상태');
    const s = await stateOf(t, po);
    t.eq(s.status, 'ORDERED', '발주중으로');
    t.eq(Number(s.got), 8, '받은 양은 그대로');

    const full = await newOrder(t, m, m.reagent, 10);
    await receive(t, m, full, m.reagent, 10);
    await t.rows(`update purchase_order set status = 'CANCELLED' where id = $1`, [full]);
    t.eq(await t.val(`select restore_po($1)`, [full]), 'RECEIVED', '다 받은 발주는 입고 완료로');

    await t.rejects(() => t.val(`select restore_po($1)`, [po]), { message: '취소된 발주가 아닙니다' });
  },
},

{
  id: 'PO-11', expect: '통과',
  name: '최소 재고선 옛 이관(0171 · 0172)을 다시 돌려도 사람이 정한 선을 덮지 않는다 (배포 재실행 · 2026-11-30)',
  async run(t) {
    const m = await master(t);
    const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
    const sol = await t.val(
      `insert into item (code, name, type, shelf_life_months, purchase_uom, usage_uom, conversion)
       values ($1, '시험 원액 PO-11', 'SOLUTION', 12, 'L', 'L', 1) returning id`, [`SL-T11${tag}`]);
    await t.rows(`update item set min_stock = 7, min_stock_manual = true where id = $1`, [m.reagent2]);
    await t.rows(`update item set min_stock = 5, min_stock_manual = true where id = $1`, [sol]);
    const file = (f) => readFileSync(new URL(`../../db/migrations/${f}`, import.meta.url), 'utf8');
    try {
      /* 배포(deploy:db)는 이관을 처음부터 다시 돌린다 - 그때 이 둘의 맨 끝 자료 고침이 다시 돈다 */
      await t.exec(file('0171_min_stock_standard_batch.sql'));
      await t.exec(file('0172_min_stock_not_in_house.sql'));
    } finally {
      /* 셈 함수를 마지막 정의로 되돌린다 */
      await t.exec(file('0175_min_stock_manual.sql'));
      await t.exec(file('0176_solution_recipe.sql'));
      await t.exec(file('0204_issue_net_one.sql'));   // 지금 정의는 0204 (현행 판 · 구성표 밖 · 쓴 양 한 곳)
      await t.exec(file('0205_cost_needs_price.sql'));   // 0204 가 되돌린 소요 · 원가를 0205 로
      await t.exec(file('0207_min_stock_per_unit_products.sql'));   // 지금 셈 함수 (제품 개수로 쓰는 공정 자재 = 제품 2,000개분)
      await t.exec(file('0226_po_order_unit_receive.sql'));   // 0205 가 되돌린 발주 → 로트 단가 트리거를 0226(무게로 받은 로트) 정의로 (12-18 발주 고치기 시험에서 드러남)
    }
    t.eq(Number(await t.val(`select min_stock from item where id = $1`, [m.reagent2])), 7, '구성표 품목에 직접 정한 선이 남는가');
    t.eq(Number(await t.val(`select min_stock from item where id = $1`, [sol])), 5, '원액에 직접 정한 선이 남는가');
    await t.rows(`update item set is_active = false where id = $1`, [sol]);
  },
},

/*
 * 구매 발주서 금액 (0195 · 사용자 2026-11-30 «내가 올리는 금액이랑 뭔가 발주되는 금액이 가격 할인이 있는
 * 모양이야.. 내가 기안 쓸때마다 발주서도 같이 줄테니까 따로 관리 좀 해줘»). 기안 금액은 그대로 두고 발주서
 * 금액을 옆에 둔다. 발주의 쓰는 개당 값은 po_price 한 곳이 정한다.
 */
{
  id: 'PO-12', expect: '통과',
  name: '발주의 쓰는 단가 - 발주서 금액 ÷ 수량이 먼저, 없으면 기안 단가, 없으면 기안 총액 ÷ 수량 (0195)',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent2, 100, { price: 1000 });
    const price = async () => Number(await t.val(`select po_price($1)`, [po]));
    t.eq(await price(), 1000, '기안 단가');
    await t.rows(`update purchase_order set unit_price = null, total_amount = 50000 where id = $1`, [po]);
    t.eq(await price(), 500, '기안 총액 ÷ 수량');
    await t.rows(`update purchase_order set unit_price = 1000, doc_amount = 68000 where id = $1`, [po]);
    t.eq(await price(), 680, '발주서 금액이 있으면 그것이 먼저');
  },
},

{
  id: 'PO-13', expect: '거부',
  name: '발주서 금액은 0 이상 (0195)',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent2, 10);
    await t.rejects(() => t.rows(`update purchase_order set doc_amount = -1 where id = $1`, [po]), { code: '23514' });
  },
},

{
  id: 'PO-14', expect: '통과',
  name: '앱 역할이 발주서 칸을 적고, 읽기 전용 역할(경영열람)이 po_price 를 부른다 (0195)',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent2, 4);
    await t.rows(`select set_config('app.user_id', $1, false)`, [m.admin]);
    try {
      await t.asRole('app_role', () => t.rows(
        `update purchase_order set doc_no = '[도프]발주서261130-1', doc_on = '2026-12-01',
                doc_amount = 68000, doc_note = '유포지 100x100 4 x 17,000' where id = $1`, [po]));
    } finally {
      await t.rows(`select set_config('app.user_id', '', false)`);
    }
    const r = await t.one(`select doc_no, doc_on::text as doc_on, doc_amount::numeric::text as amt, doc_note
                             from purchase_order where id = $1`, [po]);
    t.eq(r, { doc_no: '[도프]발주서261130-1', doc_on: '2026-12-01', amt: '68000', doc_note: '유포지 100x100 4 x 17,000' },
      '발주서 칸');
    t.eq(Number(await t.asRole('app_readonly', () => t.val(`select po_price($1)`, [po]))), 17000,
      '읽기 전용 역할도 쓰는 단가를 읽는다');
  },
},

{
  id: 'PO-15', expect: '통과',
  name: '입고 창은 발주서 개당 값으로 단가를 채운다 · 일부 입고된 발주의 남은 금액도 그 값으로 (0195)',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent2, 100, { price: 1000 });
    await t.rows(`update purchase_order set doc_amount = 68000 where id = $1`, [po]);
    const forms = await loadPurchaseForms({ rows: (q, p) => t.rows(q, p), val: (q, p) => t.val(q, p) });
    const row = forms.receiveOrders.find((o) => o.id === po);
    t.eq(Number(row && row.unit_price), 680, '입고 창의 단가는 발주서 개당 값');
    await receive(t, m, po, m.reagent2, 40);
    t.eq(Number(await t.val(
      `select round(greatest(qty - po_received(id), 0) * po_price(id)) from purchase_order where id = $1`, [po])),
      40800, '남은 60 x 680');
  },
},

{
  id: 'PO-16', expect: '통과',
  name: '입고 창을 여는 세 화면(발주 · 개요 · 자재 로트 · 재고 증감)이 같은 발주 질의를 쓴다 - 발주서 개당 값으로 채운다 (0195 검토)',
  async run(t) {
    const m = await master(t);
    const po = await newOrder(t, m, m.reagent2, 100, { price: 1000 });
    await t.rows(`update purchase_order set doc_amount = 68000 where id = $1`, [po]);
    const row = (await t.rows(RECEIVE_ORDERS_SQL)).find((o) => o.id === po);
    t.eq(Number(row && row.unit_price), 680, '발주 질의의 단가는 발주서 개당 값');
    /* 입고 창 자료를 따로 읽는 화면이 질의를 복사해 두면 다시 기안 단가로 갈라진다 */
    for (const f of ['app/(admin)/material/page.tsx', 'app/(admin)/material/movement/page.tsx']) {
      const src = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
      t.ok(src.includes('RECEIVE_ORDERS_SQL'), `${f} 가 같은 발주 질의를 쓴다`);
    }
  },
},

];
