// =============================================================================
// 58_request_ledger.mjs - 요청 대장 (0201)
// 근거: 사용자 2026-12-01 «품질이나 연구개발부서에서 샘플을 요청하는건 아마 형명이 없는게 만들어질 가능성이 좀 높은
//       편이라.. 그런 부분은 아예 별도로 관리되는게 좋을거 같아» · 12-03 «둘 다 넣기 (권고)» · «A F705 올리기 (권고)»
//
// F705 작업요청서를 지시 없이 먼저 등록하고(요청), 지시를 잇고(이음 - 3번 칸은 지시마다), 만든 샘플을 넘긴 것(인계)을
// 남긴다. 인계는 그 로트의 남은 수량을 줄이고 취소하면 돌린다. 지시서 payload 는 v_work_request 로 지금과 같다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder, reverify, sterilReport } from '../fixtures.mjs';

const PAYLOAD = `request_dept, requester, purpose, purpose_note, urgent, lines, notes,
                 complete_by::text as complete_by, instruction`;

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

/** 요청 하나. on: 접수일 */
function mkReq(t, m, { on = '2031-01-05', dept = '품질부서', who = '김해중', purpose = 'OTHER' } = {}) {
  return as(t, m.admin, () => t.val(
    `insert into request_ledger (received_on, request_dept, requester, purpose, lines)
     values ($1::date, $2, $3, $4, '[{"product":"메디포젠","model":"PD05050510","qty":"20"}]'::jsonb) returning id`,
    [on, dept, who, purpose]));
}

const link = (t, m, req, wo, completeBy = null) => as(t, m.admin, () => t.val(
  `insert into request_ledger_wo (request_id, work_order_id, complete_by) values ($1,$2,$3::date) returning id`,
  [req, wo, completeBy]));

const handover = (t, m, req, lot, qty) => as(t, m.admin, () => t.val(
  `insert into request_handover (request_id, product_lot_id, qty, handed_on, receiver)
   values ($1,$2,$3,current_date,'김해중') returning id`, [req, lot, qty]));

const cancelHandover = (t, m, id, why) => as(t, m.admin, () => t.rows(
  `update request_handover set cancelled_at = now(), cancel_reason = $2 where id = $1`, [id, why]));

const left = async (t, lot) => Number(await t.val(`select qty_available from product_lot where id = $1`, [lot]));

async function lotOf(t, m, woId, qty = 10) {
  return as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [woId, m.fin, qty]));
}

async function researchWo(t, m) {
  await reverify(t, m.dm, m.admin);
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
  return t.val(
    `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id, sheet_count,
       issued_by_prod, issued_by_qa, purpose)
     values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND') returning id`,
    [m.dm, rawLot, m.admin, m.qa]);
}

export default [

{
  id: 'RLG-01', expect: '확인',
  name: '요청은 지시 없이 등록되고 번호는 접수일 SR-YYMMDD-nn · 같은 날 둘째는 -02 · 번호는 직접 고칠 수 없다',
  async run(t) {
    const m = await master(t);
    const a = await mkReq(t, m, { on: '2031-01-05' });
    const b = await mkReq(t, m, { on: '2031-01-05' });
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [a]), 'SR-310105-01', '첫 요청 번호');
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [b]), 'SR-310105-02', '같은 날 둘째');
    t.eq(await t.val(`select status from request_ledger where id = $1`, [a]), 'OPEN', '처음 상태');
    await t.rejects(() => as(t, m.admin, () => t.rows(`update request_ledger set request_no = 'SR-X' where id = $1`, [a])),
      { message: '번호' });
  },
},

{
  id: 'RLG-10', expect: '확인',
  name: '열린 요청의 접수일을 고치면 번호가 그 날짜의 다음 차례로 바뀌고 옛 번호는 감사기록에 남는다 · 닫힌 요청은 그대로 (0227)',
  async run(t) {
    const m = await master(t);
    const a = await mkReq(t, m, { on: '2031-02-22' });
    const b = await mkReq(t, m, { on: '2031-02-21' });
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [a]), 'SR-310222-01', '처음 번호');
    await as(t, m.admin, () => t.rows(`update request_ledger set received_on = '2031-02-21' where id = $1`, [a]));
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [a]), 'SR-310221-02', '21일의 다음 차례');
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [b]), 'SR-310221-01', '같은 날 먼저 것은 그대로');
    t.eq(await t.val(
      `select old_value->>'request_no' from audit_log where table_name = 'request_ledger' and record_id::text = $1
          and new_value->>'request_no' = 'SR-310221-02'`, [a]), 'SR-310222-01', '옛 번호는 감사기록에');
    // 날짜를 안 바꾼 저장은 번호도 그대로
    await as(t, m.admin, () => t.rows(`update request_ledger set notes = '메모' where id = $1`, [a]));
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [a]), 'SR-310221-02', '다른 칸만 고치면 그대로');
    // 직접 고치기는 여전히 거부
    await t.rejects(() => as(t, m.admin, () => t.rows(`update request_ledger set request_no = 'SR-310221-09' where id = $1`, [a])),
      { message: '번호' });
    // 취소(상태 바꾸기)는 번호를 건드리지 않고, 닫힌 요청은 고칠 수 없다
    await as(t, m.admin, () => t.rows(
      `update request_ledger set status = 'CANCELLED', closed_reason = '시험' where id = $1`, [b]));
    await t.rejects(() => as(t, m.admin, () => t.rows(`update request_ledger set received_on = '2031-02-20' where id = $1`, [b])),
      { message: '닫힌' });
    t.eq(await t.val(`select request_no from request_ledger where id = $1`, [b]), 'SR-310221-01', '닫힌 요청 번호 그대로');
  },
},

{
  id: 'RLG-11', expect: '확인',
  name: '완료예정일이 요청 납기를 따라간다 - 이을 때 비면 채우고, 납기를 고치면 같이 바뀌고, 따로 정한 날짜 · 끝난 지시는 그대로 (0229)',
  async run(t) {
    const m = await master(t);
    const lines = (due) => JSON.stringify([{ product: '메디포젠', model: 'PD05050510', qty: '320', due }]);
    const setDue = (id, due) => as(t, m.admin, () => t.rows(
      `update request_ledger set lines = $2::jsonb where id = $1`, [id, lines(due)]));
    const by = (wo) => t.val(`select complete_by::text from v_work_request where work_order_id = $1`, [wo]);

    /* 사람이 적는 꼴을 읽고, 날짜가 아니면 비운다. 여러 줄이면 이른 납기 */
    const due = (l) => t.val(`select request_due($1::jsonb)::text`, [JSON.stringify(l)]);
    t.eq(await due([{ due: '2031.01.15' }]), '2031-01-15', '점');
    t.eq(await due([{ due: '2031-1-5' }]), '2031-01-05', '줄표');
    t.eq(await due([{ due: '2031. 1. 15.' }]), '2031-01-15', '빈칸 · 끝 점');
    t.eq(await due([{ due: '2031.03.01' }, { due: '2031.02.01' }, {}]), '2031-02-01', '이른 납기');
    t.eq(await due([{ due: '1월 말' }, { due: '2031.02.31' }]), null, '날짜가 아니면 비운다');
    t.eq(await due([]), null, '줄이 없으면 비운다');

    const r = await mkReq(t, m);
    await setDue(r, '2032.01.15');
    const w1 = (await newWorkOrder(t, m)).id, w2 = (await newWorkOrder(t, m)).id, w3 = (await newWorkOrder(t, m)).id;
    await link(t, m, r, w1);
    await link(t, m, r, w2, '2032-01-10');
    await link(t, m, r, w3);
    t.eq(await by(w1), '2032-01-15', '비우고 이으면 납기로');
    t.eq(await by(w2), '2032-01-10', '적은 날짜는 그대로');

    await as(t, m.admin, () => t.rows(`update work_order set status = 'CANCELLED', cancelled_reason = '시험' where id = $1`, [w3]));
    await setDue(r, '2032.02.20');
    t.eq(await by(w1), '2032-02-20', '납기를 고치면 따라간다');
    t.eq(await by(w2), '2032-01-10', '따로 정한 날짜는 그대로');
    t.eq(await by(w3), '2032-01-15', '취소한 지시는 그대로');

    /* 발행일보다 이른 납기로 고쳐도 요청은 고쳐지고, 지시의 날짜는 엉뚱하게 바뀌지 않는다 */
    await setDue(r, '2020.02.20');
    t.eq(await by(w1), '2032-02-20', '발행일보다 이른 납기는 옮기지 않는다');
  },
},

{
  id: 'RLG-12', expect: '거부',
  name: '완료예정일은 발행일 · 배치 시작일보다 이를 수 없다 - 현황에 «341일 지남» 이 뜬 것 (사용자 12-22 · 0229)',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const w = (await newWorkOrder(t, m)).id;
    await t.rejects(() => link(t, m, r, w, '2020-01-15'), { message: '완료예정일' });
    const x = await link(t, m, r, w, '2032-01-15');
    const set = (d) => as(t, m.admin, () => t.rows(`update request_ledger_wo set complete_by = $2::date where id = $1`, [x, d]));
    await t.rejects(() => set('2020-01-15'), { message: '완료예정일' });
    await as(t, m.admin, () => t.rows(
      `insert into batch_plan (label, device_master_id, start_on, start_min, work_order_id, sheets, note, created_by)
       values ('시험 계획', $1, '2032-01-10', 540, $2, 20, '', $3)`, [m.dm, w, m.admin]));
    await t.rejects(() => set('2032-01-09'), { message: '시작일' });
    await set('2032-01-10');
    await set(null);
    t.eq(await t.val(`select complete_by::text from request_ledger_wo where id = $1`, [x]), null, '일부러 비울 수 있다');
  },
},

{
  id: 'RLG-02', expect: '확인',
  name: '기존 F705(work_request)는 요청 + 이음으로 옮겨지고 v_work_request 가 지시서 payload 칸 · 값을 그대로 낸다 · 두 번 옮겨도 하나',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    await as(t, m.admin, () => t.rows(
      `insert into work_request (work_order_id, request_dept, requester, purpose, purpose_note, urgent, lines, notes,
         complete_by, instruction, registered_by)
       values ($1, '연구개발', '홍길동', 'OTHER', '시험용', true,
               '[{"product":"메디포젠","model":"","qty":"5","due":"2031.02.01","note":"3x3"}]'::jsonb,
               '특이 없음', '2031-02-01', '연구용으로 진행', current_user_id())`, [wo.id]));
    const before = await t.one(`select ${PAYLOAD} from work_request where work_order_id = $1`, [wo.id]);
    await t.rows(`select migrate_work_requests()`);
    await t.rows(`select migrate_work_requests()`);
    t.eq(await t.one(`select ${PAYLOAD} from v_work_request where work_order_id = $1`, [wo.id]), before, 'payload 칸 · 값 그대로');
    t.eq(await t.val(`select count(*)::int from request_ledger_wo where work_order_id = $1`, [wo.id]), 1, '이음 하나');
    t.eq(await t.val(
      `select r.received_on = (timezone('Asia/Seoul', w.issued_at))::date
         from request_ledger r join request_ledger_wo x on x.request_id = r.id join work_order w on w.id = x.work_order_id
        where x.work_order_id = $1`, [wo.id]), true, '접수일 = 지시 발행일');
  },
},

{
  id: 'RLG-03', expect: '거부',
  name: '한 요청에 지시 둘 · 한 지시에 요청 둘은 거부 · 이음을 풀면(사유) 지시서 F705 가 비고 다시 이을 수 있다',
  async run(t) {
    const m = await master(t);
    const r1 = await mkReq(t, m);
    const r2 = await mkReq(t, m);
    const w1 = (await newWorkOrder(t, m)).id;
    const w2 = (await newWorkOrder(t, m)).id;
    const x1 = await link(t, m, r1, w1);
    await link(t, m, r1, w2);
    await t.rejects(() => link(t, m, r2, w1), { code: '23505' });
    await t.rejects(() => as(t, m.admin, () => t.rows(
      `update request_ledger_wo set unlinked_at = now() where id = $1`, [x1])), { message: '사유' });
    await as(t, m.admin, () => t.rows(
      `update request_ledger_wo set unlinked_at = now(), unlink_reason = '잘못 이음' where id = $1`, [x1]));
    t.eq(await t.val(`select count(*)::int from v_work_request where work_order_id = $1`, [w1]), 0, '이음을 풀면 F705 없음');
    await link(t, m, r2, w1);
    t.eq(await t.val(`select request_id::text from v_work_request where work_order_id = $1`, [w1]), r2, '다시 이음');
  },
},

{
  id: 'RLG-04', expect: '확인',
  name: '3번 칸(완료예정일 · 지시사항)은 지시마다 - 같은 요청의 두 지시가 다른 완료예정일',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const w1 = (await newWorkOrder(t, m)).id;
    const w2 = (await newWorkOrder(t, m)).id;
    await link(t, m, r, w1, '2031-03-01');
    await link(t, m, r, w2, '2031-03-15');
    t.eq(await t.val(`select complete_by::text from v_work_request where work_order_id = $1`, [w1]), '2031-03-01', '첫 지시');
    t.eq(await t.val(`select complete_by::text from v_work_request where work_order_id = $1`, [w2]), '2031-03-15', '둘째 지시');
  },
},

{
  id: 'RLG-05', expect: '확인',
  name: '인계는 남은 수량을 줄이고 · 넘치면 거부 · 폐기 로트 거부 · 취소는 사유와 함께 한 번 · 돌아온다 · 연구용 로트도 · 다시 인계',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    const h = await handover(t, m, r, lot, 5);
    t.eq(await left(t, lot), 5, '5 줄어듦');
    await t.rejects(() => handover(t, m, r, lot, 6), { message: '남은 수량' });

    await t.rejects(() => cancelHandover(t, m, h, ''), { message: '사유' });
    await cancelHandover(t, m, h, '받는 사람을 잘못 적음');
    t.eq(await left(t, lot), 10, '취소하면 돌아온다');
    await t.rejects(() => cancelHandover(t, m, h, '또'), { message: '이미' });
    await handover(t, m, r, lot, 7);
    t.eq(await left(t, lot), 3, '다시 인계');

    const gone = await lotOf(t, m, (await newWorkOrder(t, m)).id, 4);
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'DISPOSED' where id = $1`, [gone]));
    await t.rejects(() => handover(t, m, r, gone, 1), { message: '폐기' });

    const rs = await lotOf(t, m, await researchWo(t, m), 6);
    await handover(t, m, r, rs, 2);
    t.eq(await left(t, rs), 4, '연구용 로트도 인계된다');
  },
},

{
  id: 'RLG-06', expect: '확인',
  name: '인계 뒤 완제품 재고 · 출고 가능 수량이 줄어든 만큼을 본다',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await lotOf(t, m, wo, 10);
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]));
    await as(t, m.admin, () => sterilReport(t, m, wo));
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 10, '인계 전 출고 가능 10');
    await handover(t, m, r, lot, 4);
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 6, '인계 뒤 6');
    t.eq(Number(await t.val(`select qty_available from v_finished_stock where id = $1`, [lot])), 6, '완제품 재고 6');
  },
},

{
  id: 'RLG-07', expect: '거부',
  name: '닫은(완료) · 취소한 요청에는 잇기 · 인계 · 고치기를 받지 않는다 · 취소는 사유 필수',
  async run(t) {
    const m = await master(t);
    const done = await mkReq(t, m);
    await as(t, m.admin, () => t.rows(`update request_ledger set status = 'DONE' where id = $1`, [done]));
    const w = (await newWorkOrder(t, m)).id;
    await t.rejects(() => link(t, m, done, w), { message: '닫힌 요청' });
    const lot = await lotOf(t, m, (await newWorkOrder(t, m)).id, 3);
    await t.rejects(() => handover(t, m, done, lot, 1), { message: '닫힌 요청' });
    await t.rejects(() => as(t, m.admin, () => t.rows(
      `update request_ledger set requester = '다른 사람' where id = $1`, [done])), { message: '닫힌 요청' });

    const c = await mkReq(t, m);
    await t.rejects(() => as(t, m.admin, () => t.rows(
      `update request_ledger set status = 'CANCELLED' where id = $1`, [c])), { message: '사유' });
    await as(t, m.admin, () => t.rows(
      `update request_ledger set status = 'CANCELLED', closed_reason = '요청 철회' where id = $1`, [c]));
    t.eq(await t.val(`select closed_by is not null and closed_at is not null from request_ledger where id = $1`, [c]),
      true, '닫은 사람 · 때가 남는다');
  },
},

{
  id: 'RLG-08', expect: '확인',
  name: '개체 찾기(find_unit)가 인계를 안다 - 다 인계한 로트의 개체는 «인계됨» · 일부면 «일부 인계 (개체 미상)» (최종 검토 1)',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const all = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    await handover(t, m, r, all, 10);
    const no = await t.val(`select lot_no from product_lot where id = $1`, [all]);
    const u = await t.one(`select standing, customer_name from find_unit($1)`, [no + '-07']);
    t.eq(u.standing, '인계됨', '다 인계한 로트의 개체');
    t.ok(String(u.customer_name).includes('김해중'), '받은 사람이 보인다');
    const part = await lotOf(t, m, (await newWorkOrder(t, m)).id, 10);
    await handover(t, m, r, part, 4);
    const no2 = await t.val(`select lot_no from product_lot where id = $1`, [part]);
    t.eq(await t.val(`select standing from find_unit($1)`, [no2 + '-07']), '일부 인계 (개체 미상)', '일부 인계');
  },
},

{
  id: 'RLG-09', expect: '확인',
  name: '인계 뒤 남은 것을 출고해 «출고 완료» 가 된 로트의 인계를 취소하면 출고 전 상태로 돌아와 다시 출고할 수 있다 (최종 검토 2)',
  async run(t) {
    const m = await master(t);
    const r = await mkReq(t, m);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await lotOf(t, m, wo, 10);
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]));
    await as(t, m.admin, () => sterilReport(t, m, wo));
    const h = await handover(t, m, r, lot, 5);
    await as(t, m.admin, () => t.rows(
      `insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by, sales_order_line_id)
       values ($1, '시험 고객사', 5, current_date, $2, t_order_line($1))`, [lot, m.admin]));
    t.eq(await t.val(`select status::text from product_lot where id = $1`, [lot]), 'SHIPPED', '남은 5 출고로 출고 완료');
    await cancelHandover(t, m, h, '인계 수량을 잘못 적음');
    t.ok(await t.val(`select status::text <> 'SHIPPED' from product_lot where id = $1`, [lot]), '출고 전 상태로');
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 5, '돌아온 5 를 다시 출고할 수 있다');
  },
},

];
