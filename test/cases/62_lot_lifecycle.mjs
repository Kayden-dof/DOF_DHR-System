// =============================================================================
// 62_lot_lifecycle.mjs - 제품 로트 생애 한 벌 (0202 · 연결 감사 묶음 A)
// 근거: 사용자 2026-12-03 «전체 연결이 어떻게 되어있는지 전수 감사를 해서 서로간의 데이터 연결이 끊이지 않도록
//       연결해놔줄것»
//
// 출고 · 인계 · 불량 · 멸균 위탁 · 배치 취소 · 손 상태 바꾸기가 같은 로트의 수량 · 상태를 한 규칙으로 움직이는가.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder, reverify, sterilReport } from '../fixtures.mjs';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

const lotOf = (t, m, woId, qty = 10) =>
  as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [woId, m.fin, qty]));
const packed = (t, m, lot) =>
  as(t, m.admin, () => t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]));
const st = (t, lot) => t.one(`select status::text as status, qty_available::int as qty from product_lot where id = $1`, [lot]);
const ship = (t, m, lot, qty) => as(t, m.admin, () => t.val(
  `insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by, sales_order_line_id)
   values ($1, '시험 고객사', $2, current_date, $3, t_order_line($1)) returning id`, [lot, qty, m.admin]));
const scrap = (t, m, lot, qty) => as(t, m.admin, () => t.rows(
  `insert into product_nonconformity (product_lot_id, operation_id, qty, outcome, reason_code, registered_by)
   values ($1, $2, $3, 'SCRAP', '외관 불량', $4)`, [lot, m.ops['FI-DX2401-01'], qty, m.admin]));
const req = (t, m) => as(t, m.admin, () => t.val(
  `insert into request_ledger (request_dept, requester, purpose, lines)
   values ('품질부서', '김해중', 'OTHER', '[]'::jsonb) returning id`));
const handover = (t, m, r, lot, qty) => as(t, m.admin, () => t.val(
  `insert into request_handover (request_id, product_lot_id, qty, handed_on, receiver)
   values ($1,$2,$3,current_date,'김해중') returning id`, [r, lot, qty]));
const cancelHandover = (t, m, id) => as(t, m.admin, () => t.rows(
  `update request_handover set cancelled_at = now(), cancel_reason = '잘못 적음' where id = $1`, [id]));
/** 멸균 위탁 하나 - 회수 · 보고서 번호까지 적을지 고른다 */
async function steril(t, m, lot, qty, { received = true } = {}) {
  return as(t, m.admin, async () => {
    /* 화면 차례 - 위탁 등록(로트 담기) → 발송일 → 회수일 · 보고서 번호 */
    const sb = await t.val(
      `insert into steril_batch (batch_no, vendor_name, registered_by)
       values ('ST-L-' || substr(md5(random()::text), 1, 10), '시험 멸균처', $1) returning id`, [m.admin]);
    await t.rows(`insert into steril_batch_lot (steril_batch_id, product_lot_id, qty) values ($1,$2,$3)`, [sb, lot, qty]);
    await t.rows(`update steril_batch set shipped_at = current_date where id = $1`, [sb]);
    if (received) {
      await t.rows(`update steril_batch set received_at = current_date, cert_no = 'SR-' || substr(md5(random()::text), 1, 6)
                     where id = $1`, [sb]);
    }
    return sb;
  });
}

export default [

{
  id: 'LL-01', expect: '확인',
  name: '출고 뒤 나머지를 불량으로 0 을 만들어 «폐기» 가 된 로트는 출고를 지우면 수량과 함께 그 전 상태로 돌아온다 (감사 4-1)',
  async run(t) {
    const m = await master(t);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await lotOf(t, m, wo, 10);
    await packed(t, m, lot);
    await sterilReport(t, m, wo);
    const before = (await st(t, lot)).status;
    const sh = await ship(t, m, lot, 7);
    await scrap(t, m, lot, 3);
    t.eq(await st(t, lot), { status: 'DISPOSED', qty: 0 }, '불량으로 0 → 폐기');
    await as(t, m.admin, () => t.rows(`delete from shipment where id = $1`, [sh]));
    t.eq(await st(t, lot), { status: before, qty: 7 }, '출고를 지우면 7 · 그 전 상태');
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 7, '다시 출고할 수 있다');
  },
},

{
  id: 'LL-02', expect: '확인',
  name: '인계 → 나머지 불량으로 «폐기» → 인계 취소면 수량과 그 전 상태로 · 남은 수량이 있는데 손으로 폐기한 로트는 그대로 (감사 4-1)',
  async run(t) {
    const m = await master(t);
    const r = await req(t, m);
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    await packed(t, m, lot);
    const h = await handover(t, m, r, lot, 6);
    await scrap(t, m, lot, 4);
    t.eq(await st(t, lot), { status: 'DISPOSED', qty: 0 }, '0 → 폐기');
    await cancelHandover(t, m, h);
    t.eq(await st(t, lot), { status: 'PACKED', qty: 6 }, '인계 취소 → 포장 완료 · 6');

    const kept = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    await packed(t, m, kept);
    const h2 = await handover(t, m, r, kept, 4);
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'DISPOSED' where id = $1`, [kept]));
    await cancelHandover(t, m, h2);
    t.eq(await st(t, kept), { status: 'DISPOSED', qty: 10 }, '손으로 폐기한 로트는 그대로');
  },
},

{
  id: 'LL-03', expect: '거부',
  name: '인계도 멸균 출고 상한에 든다 - 멸균 5 · 인계 3 이면 출고 2 까지 · DB 도 같은 수 (감사 4-2)',
  async run(t) {
    const m = await master(t);
    const r = await req(t, m);
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    await packed(t, m, lot);
    await steril(t, m, lot, 5);
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 5, '멸균 5');
    await handover(t, m, r, lot, 3);
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 2, '인계 3 뒤 2');
    await t.rejects(() => ship(t, m, lot, 3), { message: '인계 3' });
    await ship(t, m, lot, 2);
    t.eq((await st(t, lot)).qty, 5, '남은 5 (멸균 안 된 것)');
  },
},

{
  id: 'LL-04', expect: '거부',
  name: '출고 전 검사가 상태를 본다 - 손으로 폐기한 로트 · 재단 완료 로트는 보고서가 있어도 나가지 않는다 (감사 4-5)',
  async run(t) {
    const m = await master(t);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await lotOf(t, m, wo, 10);
    await packed(t, m, lot);
    await sterilReport(t, m, wo);
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'DISPOSED' where id = $1`, [lot]));
    await t.rejects(() => ship(t, m, lot, 1), { message: '폐기 상태라 출고하지 않습니다' });
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'CUT' where id = $1`, [lot]));
    await t.rejects(() => ship(t, m, lot, 1), { message: '재단 완료 상태라' });
  },
},

{
  id: 'LL-05', expect: '거부',
  name: '멸균 위탁은 보낼 수 있는 수량까지 - 회수 전 위탁에 담긴 것을 빼고, 일부만 멸균한 «검사» 로트의 나머지는 목록에 남는다 (감사 4-3 · 4-4)',
  async run(t) {
    const m = await master(t);
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    t.eq(await t.val(`select lot_steril_room($1)`, [lot]), 0, '재단 완료는 0');
    await packed(t, m, lot);
    const s1 = await steril(t, m, lot, 6, { received: false });
    t.eq(await t.val(`select lot_steril_room($1)`, [lot]), 4, '회수 전 6 담김 → 4');
    await t.rejects(() => steril(t, m, lot, 5, { received: false }), { message: '보낼 수 있는 수량이 4개' });
    await as(t, m.admin, () => t.rows(
      `update steril_batch set received_at = current_date, cert_no = 'SR-X1' where id = $1`, [s1]));
    t.eq((await st(t, lot)).status, 'TESTED', '회수 → 검사');
    t.eq(await t.val(`select lot_steril_room($1)`, [lot]), 4, '검사 상태여도 나머지 4');
    await ship(t, m, lot, 6);
    t.eq(await t.val(`select lot_steril_room($1)`, [lot]), 4, '멸균분이 나가도 나머지 4 그대로');
    await steril(t, m, lot, 4);
    t.eq(await t.val(`select lot_steril_room($1)`, [lot]), 0, '다 보냄');
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 4, '나머지 4 도 출고 가능');
  },
},

{
  id: 'LL-06', expect: '거부',
  name: '남은 로트가 있는 배치는 취소하지 않는다 · 불량으로 다 빼면 취소된다 · 종료한 배치는 취소하지 않는다 (감사 3-1)',
  async run(t) {
    const m = await master(t);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await lotOf(t, m, wo, 5);
    const cancel = (id) => as(t, m.admin, () => t.rows(
      `update work_order set status = 'CANCELLED', cancelled_reason = '오염' where id = $1`, [id]));
    await t.rejects(() => cancel(wo), { message: '남은 수량이 있습니다' });
    await scrap(t, m, lot, 5);
    await cancel(wo);
    t.eq(await t.val(`select status::text from work_order where id = $1`, [wo]), 'CANCELLED', '다 뺀 뒤 취소');

    const done = (await newWorkOrder(t, m)).id;
    await as(t, m.admin, () => t.rows(`update work_order set status = 'DONE' where id = $1`, [done]));
    await t.rejects(() => cancel(done), { message: '종료한 배치는 취소하지 않습니다' });
  },
},

{
  id: 'LL-07', expect: '거부',
  name: '손 상태 바꾸기는 재단 · 포장 · 폐기 사이에서만 - 멸균 중을 포장으로 되돌리지 않는다 · 재단에서 끝나는 연구용 로트는 포장 완료가 안 된다 (감사 3-2 · 4-10)',
  async run(t) {
    const m = await master(t);
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    await packed(t, m, lot);
    await steril(t, m, lot, 10, { received: false });
    t.eq((await st(t, lot)).status, 'STERILIZING', '발송 → 멸균 중');
    await t.rejects(() => packed(t, m, lot), { message: '멸균 중 상태라' });
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'DISPOSED' where id = $1`, [lot]));
    await packed(t, m, lot);
    t.eq((await st(t, lot)).status, 'PACKED', '손으로 폐기한 것은 되돌릴 수 있다');

    await reverify(t, m.dm, m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
    const rnd = await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id, sheet_count,
         issued_by_prod, issued_by_qa, purpose)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND') returning id`,
      [m.dm, rawLot, m.admin, m.qa]);
    const rl = await lotOf(t, m, rnd, 4);
    await t.rejects(() => packed(t, m, rl), { message: '재단에서 끝나는 연구용' });
  },
},

{
  id: 'LL-08', expect: '확인',
  name: '완제품 재고(v_finished_stock)는 폐기 로트를 빼고 · 화면은 같은 셈을 쓴다 (멸균 목록 · 출하 개요 · 출고 대기 · 상태 폼 · 끝 공정 문구)',
  async run(t) {
    const m = await master(t);
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    t.eq(await t.val(`select count(*)::int from v_finished_stock where id = $1`, [lot]), 1, '재고에 있다');
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'DISPOSED' where id = $1`, [lot]));
    t.eq(await t.val(`select count(*)::int from v_finished_stock where id = $1`, [lot]), 0, '폐기하면 재고가 아니다');

    const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    const sterilPage = src('app/(admin)/shipping/steril/page.tsx');
    t.ok(sterilPage.includes('lot_steril_room(pl.id) as qty_available') && sterilPage.includes('where lot_steril_room(pl.id) > 0'),
      '멸균 목록이 보낼 수 있는 수량으로');
    t.ok(!sterilPage.includes("pl.status in ('PACKED','STERILIZING')"), '상자 수도 같은 로트로');
    t.ok(src('app/(admin)/shipping/page.tsx').includes('lot_steril_room(pl.id) as qty'), '출하 개요도');
    t.ok(src('app/(admin)/shipping/ship/page.tsx').includes('멸균 위탁으로'), '보고서 있는 로트는 생략 대신 위탁으로');
    t.ok(src('app/(admin)/production/[id]/batch-forms.tsx').includes("c === 'DISPOSED' || PL_MANUAL_STATUS.includes(lot.status)"),
      '상태 폼은 재단 · 포장 · 폐기 사이만');
    t.ok(src('app/(admin)/production/[id]/page.tsx').includes('wo.end_done && d.openSteps.length === 0'),
      '«끝 공정까지 마쳤습니다» 는 남은 일이 없을 때만');
  },
},

];
