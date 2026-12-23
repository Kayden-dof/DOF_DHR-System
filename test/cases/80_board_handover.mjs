// =============================================================================
// 80_board_handover.mjs - 경영 현황 달별 수입 · 지출의 «샘플 인계» (0213)
// 근거: 사용자 2026-12-10 «샘플 인계 줄도 경영 화면에 넣어줘»
//
// 요청 대장의 인계(0201)를 인계일의 달에 잡는다. 원가는 출고분 원가와 같은 셈(개당 원가 x 수량).
// 취소한 인계는 빠진다. 연구용 샘플도 이 칸에서만 세고 수량을 따로 낸다. 출고 · 생산 투입에는 들지 않는다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder, reverify } from '../fixtures.mjs';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

const mkReq = (t, m) => as(t, m.admin, () => t.val(
  `insert into request_ledger (received_on, request_dept, requester, purpose, lines)
   values (current_date, '품질부서', '김해중', 'OTHER', '[{"product":"메디포젠","model":"PD05050510","qty":"20"}]'::jsonb)
   returning id`));

const handover = (t, m, req, lot, qty) => as(t, m.admin, () => t.val(
  `insert into request_handover (request_id, product_lot_id, qty, handed_on, receiver)
   values ($1,$2,$3,current_date,'김해중') returning id`, [req, lot, qty]));

const lotOf = (t, m, woId, qty) =>
  as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [woId, m.fin, qty]));

async function researchWo(t, m) {
  await reverify(t, m.dm, m.admin);
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
  return t.val(
    `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id, sheet_count,
       issued_by_prod, issued_by_qa, purpose)
     values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND') returning id`,
    [m.dm, rawLot, m.admin, m.qa]);
}

/** 이번 달 줄 (없으면 0) */
async function month(t) {
  const r = (await t.rows(
    `select handed_qty, handed_rs_qty, handed_cost::numeric::float8 as handed_cost,
            shipped_qty, made_material::numeric::float8 as made_material
       from v_board_money where month = date_trunc('month', current_date)::date`))[0];
  return r ?? { handed_qty: 0, handed_rs_qty: 0, handed_cost: 0, shipped_qty: 0, made_material: 0 };
}

const unitCost = async (t, lot) => Number(await t.val(
  `select coalesce((shared_cost + own_cost + shared_conv_cost + own_conv_cost) / nullif(qty_produced, 0), 0)::float8
     from v_product_lot_cost where product_lot_id = $1`, [lot]));

export default [

{
  id: 'BH-01', expect: '확인',
  name: '인계는 그 달 «샘플 인계» 에 수량 · 원가(개당 원가 x 수량)로 · 연구용은 수량을 따로 · 취소하면 빠진다 · 출고 · 생산 투입은 그대로',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const before = await month(t);

    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    const rs = await lotOf(t, m, await researchWo(t, m), 6);
    const afterMade = await month(t);

    const h = await handover(t, m, r, lot, 4);
    await handover(t, m, r, rs, 2);
    const mid = await month(t);
    t.eq(mid.handed_qty - before.handed_qty, 6, '정식 4 + 연구용 2');
    t.eq(mid.handed_rs_qty - before.handed_rs_qty, 2, '연구용 몫은 따로');
    const want = 4 * await unitCost(t, lot) + 2 * await unitCost(t, rs);
    t.ok(Math.abs((mid.handed_cost - before.handed_cost) - want) <= 1, `원가 = 개당 원가 x 수량 (${want})`);
    t.eq(mid.shipped_qty, before.shipped_qty, '인계는 출고가 아니다');
    t.eq(mid.made_material, afterMade.made_material, '인계가 생산 투입을 바꾸지 않는다');

    await as(t, m.admin, () => t.rows(
      `update request_handover set cancelled_at = now(), cancel_reason = '받는 사람을 잘못 적음' where id = $1`, [h]));
    const end = await month(t);
    t.eq(end.handed_qty - before.handed_qty, 2, '취소한 인계는 빠진다');
    t.eq(end.handed_rs_qty - before.handed_rs_qty, 2, '남은 것은 연구용 2');
  },
},

{
  id: 'BH-02', expect: '확인',
  name: '경영 현황 수입 · 지출 표에 «샘플 인계» 칸과 설명 · 셈은 v_board_money 한 곳',
  async run(t) {
    const fs = await import('node:fs');
    /* 질의는 lib/board-db 로 옮겼다 (12-23 인쇄와 같이 쓰려고) - 화면과 함께 본다 */
    const page = fs.readFileSync(new URL('../../app/(admin)/board/page.tsx', import.meta.url), 'utf8')
      + fs.readFileSync(new URL('../../lib/board-db.ts', import.meta.url), 'utf8');
    t.ok(page.includes('handed_qty, handed_rs_qty, handed_cost::text as handed_cost') && page.includes('from v_board_money'),
      '뷰에서 읽는다');
    t.ok(page.includes('<th className="th text-right">샘플 인계</th>'), '칸 머리');
    t.ok(page.includes('<Def term="샘플 인계">'), '설명');
    t.ok(!/from request_handover/.test(page), '화면이 따로 세지 않는다');
  },
},

];
