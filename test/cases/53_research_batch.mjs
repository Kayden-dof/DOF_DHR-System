// =============================================================================
// 53_research_batch.mjs - 연구용 샘플 배치 (0197)
// 근거: 사용자 2026-12-01 «품질이나 연구개발부서에서 샘플을 요청하는건 아마 형명이 없는게 만들어질 가능성이 좀 높은
//       편이라.. 그런 부분은 아예 별도로 관리되는게 좋을거 같아» · «재단하고 끝» · «그건 상황에 따라 끝단을 지정할수
//       있도록 해줘야 함» · 작업 지시에 용도 · 끝 공정을 두고 새는 길을 DB 에서 막는 안에 «네, 이 방식으로»
//
// 연구용 배치의 로트는 품목과 관계없이 출고 · 판매 재고 · 경영 숫자 · 수주 충당에 들어가지 않는다. 화면에서 숨기는
// 것으로는 모자라 DB 가 막는지를 본다. 정식 배치는 그대로다 (기존 시험 전체가 그 몫).
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder, reverify, approveLots, sterilReport } from '../fixtures.mjs';

const END_MSG = (name) => `이 연구용 배치의 끝 공정은 ${name}입니다. 끝 공정을 먼저 바꾸십시오`;

/** 연구용 지시 하나. endCode 가 없으면 끝 공정은 DB 의 기본값(재단 공정)에 맡긴다 */
async function researchWo(t, m, { endCode = null, sheets = 20 } = {}) {
  await reverify(t, m.dm, m.admin);
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
  const id = await t.val(
    `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
       material_lot_id, sheet_count, issued_by_prod, issued_by_qa, purpose, end_operation_id)
     values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, $3, $4, $5, 'RND', $6)
     returning id`,
    [m.dm, rawLot, sheets, m.admin, m.qa, endCode ? m.ops[endCode] : null]);
  return { id, rawLot };
}

/** 끝난 공정 기록 하나 (04 newRecord 와 같은 모양) */
function record(t, m, woId, opCode, lot = null) {
  return t.val(
    `insert into process_record (work_order_id, operation_id, product_lot_id, day_no, work_date,
       worker_id, attempt, ended_at)
     values ($1,$2,$3,1,current_date,$4,1,now()) returning id`,
    [woId, m.ops[opCode], lot, m.worker]);
}

/** 사유를 세우고 끝 공정을 바꾼다. 사유는 늘 다시 비운다 */
async function setEnd(t, m, woId, opId, why) {
  await t.setActor(m.admin);
  await t.rows(`select set_config('app.change_reason', $1, false)`, [why ?? '']);
  try {
    await t.rows(`update work_order set end_operation_id = $2 where id = $1`, [woId, opId]);
  } finally {
    await t.rows(`select set_config('app.change_reason', '', false)`);
    await t.setActor(null);
  }
}

export default [

{
  id: 'RB-01', expect: '확인',
  name: '연구용 발행의 끝 공정 기본값은 재단 공정 · 정식 지시는 용도 STD 에 끝 공정 없음 (전 공정)',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m);
    t.eq(await t.val(`select purpose from work_order where id = $1`, [r.id]), 'RND', '용도 연구용');
    t.eq(await t.val(`select end_operation_id::text from work_order where id = $1`, [r.id]),
         m.ops['WS-DX2401-07'], '끝 공정 기본값 = 재단');
    t.eq(await t.val(`select cut_operation_id($1)::text`, [m.dm]), m.ops['WS-DX2401-07'], '재단 공정 함수와 같다');
    t.eq(await t.val(`select wo_is_research($1)`, [r.id]), true, 'wo_is_research');

    const s = await newWorkOrder(t, m);
    t.eq(await t.val(`select purpose from work_order where id = $1`, [s.id]), 'STD', '정식이 기본값');
    t.eq(await t.val(`select end_operation_id from work_order where id = $1`, [s.id]), null, '정식은 끝 공정 없음');
    t.eq(await t.val(`select wo_is_research($1)`, [s.id]), false, '정식은 연구용이 아니다');
    t.eq(await t.val(`select wo_op_in_scope($1, $2)`, [s.id, m.ops['FI-DX2401-01']]), true, '정식은 모든 공정이 범위');
    t.eq(await t.val(`select wo_op_in_scope($1, $2)`, [r.id, m.ops['WS-DX2401-07']]), true, '끝 공정까지는 범위');
    t.eq(await t.val(`select wo_op_in_scope($1, $2)`, [r.id, m.ops['WS-DX2401-08']]), false, '끝 공정 뒤는 범위 밖');
  },
},

{
  id: 'RB-02', expect: '거부',
  name: '용도는 발행 뒤 바꿀 수 없다 - 정식 → 연구용 · 연구용 → 정식 둘 다',
  async run(t) {
    const m = await master(t);
    const s = await newWorkOrder(t, m);
    const r = await researchWo(t, m);
    await t.setActor(m.admin);
    try {
      await t.rejects(
        () => t.rows(`update work_order set purpose = 'RND', end_operation_id = $2 where id = $1`,
                     [s.id, m.ops['WS-DX2401-07']]),
        { message: '용도' });
      await t.rejects(
        () => t.rows(`update work_order set purpose = 'STD', end_operation_id = null where id = $1`, [r.id]),
        { message: '용도' });
    } finally {
      await t.setActor(null);
    }
  },
},

{
  id: 'RB-03', expect: '거부',
  name: '끝 공정은 연구용만 · 그 판의 공정만 · 종료한 지시는 못 바꾼다 · 사유 없이는 못 바꾼다',
  async run(t) {
    const m = await master(t);
    const s = await newWorkOrder(t, m);
    await t.rejects(() => setEnd(t, m, s.id, m.ops['WS-DX2401-07'], '정식에 끝 공정'), { message: '연구용' });

    /* 다른 판의 공정 */
    await t.setActor(m.admin);
    const otherDm = await t.val(
      `insert into device_master (item_id, revision, status, effective_from)
       values ($1, 'Rev.RB3', 'DRAFT', current_date + 400) returning id`, [m.fin]);
    const otherOp = await t.val(
      `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
       values ($1, 1, 'WS-RB3-01', '다른 판 공정', false) returning id`, [otherDm]);
    await t.setActor(null);

    const r = await researchWo(t, m);
    await t.rejects(() => setEnd(t, m, r.id, otherOp, '다른 판'), { message: '이 제품표준서의 공정' });
    await t.rejects(() => setEnd(t, m, r.id, m.ops['WS-DX2401-08'], ''), { message: '사유' });

    const done = await researchWo(t, m);
    await t.setActor(m.admin);
    await t.rows(`update work_order set status = 'DONE' where id = $1`, [done.id]);
    await t.setActor(null);
    await t.rejects(() => setEnd(t, m, done.id, m.ops['WS-DX2401-08'], '종료 뒤'), { message: '종료' });
  },
},

{
  id: 'RB-04', expect: '확인',
  name: '기록된 공정보다 앞으로 끝 공정을 당기지 못한다 · 뒤로 밀기는 사유와 함께 되고 감사추적에 남는다',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m);
    await record(t, m, r.id, 'WS-DX2401-06');
    await t.rejects(() => setEnd(t, m, r.id, m.ops['WS-DX2401-05'], '당기기'), { message: '이미 기록' });

    await setEnd(t, m, r.id, m.ops['WS-DX2401-08'], '포장까지 보기로 함');
    t.eq(await t.val(`select end_operation_id::text from work_order where id = $1`, [r.id]),
         m.ops['WS-DX2401-08'], '끝 공정 = 포장');
    t.eq(await t.val(
      `select reason from audit_log where table_name = 'work_order' and record_id = $1 and action = 'UPDATE'
        order by id desc limit 1`, [r.id]), '포장까지 보기로 함', '감사추적에 사유');
  },
},

{
  id: 'RB-05', expect: '거부',
  name: '끝 공정이 재단인 연구용 배치에 포장 공정 기록을 넣으면 거부 - 끝 공정을 먼저 바꾸라고 말한다',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m);
    const lot = await cut(t, m, r.id, m.fin);
    await t.rejects(() => record(t, m, r.id, 'WS-DX2401-08', lot), { message: END_MSG('재단') });
    t.ok(await record(t, m, r.id, 'WS-DX2401-07'), '끝 공정(재단) 기록은 된다');
  },
},

{
  id: 'RB-06', expect: '거부',
  name: '재단 앞 공정을 끝으로 고른 연구용 배치는 재단해도 제조번호가 생기지 않는다',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m, { endCode: 'WS-DX2401-06' });
    await t.rejects(() => cut(t, m, r.id, m.fin), { message: END_MSG('동결건조') });
    t.eq(await t.val(`select count(*)::int from product_lot where work_order_id = $1`, [r.id]), 0, '로트 0건');
  },
},

{
  id: 'RB-07', expect: '거부',
  name: '연구용 샘플 품목은 연구용 배치에서만 재단 로트가 되고 크기 메모가 필수 · 정식 형명 로트에는 메모를 받지 않는다',
  async run(t) {
    const m = await master(t);
    const rs = await t.val(`select research_item_id()::text`);
    const s = await newWorkOrder(t, m);
    await t.rejects(() => cut(t, m, s.id, rs, '3x3 2개'), { message: '연구용 샘플 품목은 연구용' });

    const r = await researchWo(t, m);
    await t.rejects(() => cut(t, m, r.id, rs, '  '), { message: '크기' });
    const lot = await cut(t, m, r.id, rs, '3x3 2개, 4x6 1개');
    t.eq(await t.val(`select size_note from product_lot where id = $1`, [lot]), '3x3 2개, 4x6 1개', '크기 메모가 남는다');
    t.eq(await t.val(`select pl_is_research($1)`, [lot]), true, 'pl_is_research');

    const r2 = await researchWo(t, m);
    await t.rejects(() => cut(t, m, r2.id, m.fin, '메모'), { message: '크기 메모는 연구용 샘플 품목' });
  },
},

{
  id: 'RB-08', expect: '거부',
  name: '연구용 배치의 로트는 정식 형명이어도 포장 · 출하 승인 · 멸균 보고서까지 갖춰도 출고되지 않는다',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m, { endCode: 'FI-DX2401-01' });
    const lot = await packed(t, m, r.id);
    await approveLots(t, r.id);
    await sterilReport(t, m, r.id);
    t.eq(await t.val(`select lot_ship_left($1)`, [lot]), 0, '연구용 로트의 출고 가능 수량 0');
    await t.rejects(
      () => t.rows(`insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by, sales_order_line_id)
                    values ($1, '시험 고객사', 1, current_date, $2, t_order_line($1))`, [lot, m.admin]),
      { message: '연구용 샘플' });

    /* 대조군: 같은 준비를 한 정식 로트는 출고할 수 있다 */
    const s = await newWorkOrder(t, m);
    const sl = await packed(t, m, s.id);
    await approveLots(t, s.id);
    await sterilReport(t, m, s.id);
    t.ok(await t.val(`select lot_ship_left($1) > 0`, [sl]), '정식 로트는 출고 가능 수량이 있다');
  },
},

{
  id: 'RB-09', expect: '확인',
  name: '연구용 로트는 완제품 재고 · 주문 계획의 완제품 재고 · 일별 · 월별 산출 · 경영 기간 숫자에 들어가지 않는다',
  async run(t) {
    const m = await master(t);
    const line = await t.val(`select t_order_line($1)`, [await anyLotOf(t, m)]);
    const before = await counts(t, line);

    const r = await researchWo(t, m, { endCode: 'FI-DX2401-01' });
    await packed(t, m, r.id);
    t.eq(await counts(t, line), before, '연구용 로트를 더해도 숫자가 그대로');

    const s = await newWorkOrder(t, m);
    await packed(t, m, s.id);
    const after = await counts(t, line);
    t.eq(after.stock, before.stock + 1, '대조군: 정식 로트는 완제품 재고에 든다');
    t.eq(after.daily, before.daily + 1, '대조군: 일별 산출에 든다');
    t.eq(after.period, before.period + 1, '대조군: 경영 기간에 든다');
    t.eq(after.monthly, before.monthly + 1, '대조군: 월별 산출에 든다');
    t.eq(after.plan, before.plan + 5, '대조군: 주문 계획의 완제품 재고에 든다');
  },
},

{
  id: 'RB-10', expect: '거부',
  name: '연구용 지시는 수주 줄에 잇지 못하고 수주 줄에 연구용 품목을 적지 못한다 · 그 줄의 충당은 늘지 않는다',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m);
    const line = await t.val(`select t_order_line($1)`, [await anyLotOf(t, m)]);
    const covered = await t.val(`select so_line_covered($1)`, [line]);
    await t.rejects(
      () => t.rows(`insert into work_order_so_line (work_order_id, sales_order_line_id, linked_by) values ($1,$2,$3)`,
                   [r.id, line, m.admin]),
      { message: '연구용' });
    await t.rejects(
      () => t.rows(`insert into sales_order_line (sales_order_id, item_id, qty)
                    select sales_order_id, research_item_id(), 1 from sales_order_line where id = $1`, [line]),
      { message: '연구용' });
    t.eq(await t.val(`select so_line_covered($1)`, [line]), covered, '충당 그대로');
  },
},

{
  id: 'RB-11', expect: '거부',
  name: '수주 줄에 이어진 배치 계획에서는 연구용 지시를 낼 수 없다 · 이어지지 않은 계획은 된다',
  async run(t) {
    const m = await master(t);
    const line = await t.val(`select t_order_line($1)`, [await anyLotOf(t, m)]);
    const plan = (soLine) => t.val(
      `insert into batch_plan (label, device_master_id, start_on, sheets, sales_order_line_id, created_by)
       values ('RB-' || substr(md5(random()::text), 1, 6), $1, current_date, 20, $2, $3) returning id`,
      [m.dm, soLine, m.admin]);
    const linked = await plan(line);
    const free = await plan(null);
    /* 계획은 기록이 아니라 지운다 - 남기면 08 정리가 주문 줄을 지울 때 계획이 고쳐져 증명이 깨진다 (42 와 같다) */
    try {
      const r = await researchWo(t, m);
      await t.rejects(() => t.rows(`update batch_plan set work_order_id = $2 where id = $1`, [linked, r.id]),
        { message: '연구용' });
      await t.rows(`update batch_plan set work_order_id = $2 where id = $1`, [free, r.id]);
      t.eq(await t.val(`select work_order_id::text from batch_plan where id = $1`, [free]), r.id, '이어지지 않은 계획에는 잇는다');
    } finally {
      await t.rows(`delete from batch_plan where id = any($1::uuid[])`, [[linked, free]]);
    }
  },
},

{
  id: 'RB-12', expect: '거부',
  name: '재단에서 끝난 연구용 로트는 멸균 위탁에 넣지 못한다 · 마지막 공정까지 가는 연구용은 된다 · 종료 때 포장 완료로 올리는 조건',
  async run(t) {
    const m = await master(t);
    const cutOnly = await researchWo(t, m);
    /* 재단에서 끝나는 연구용 로트는 손으로도 포장 완료가 되지 않는다 (0202) - 재단 완료 그대로 위탁에 넣어 본다 */
    const lot = await cut(t, m, cutOnly.id, m.fin);
    await t.setActor(m.admin);
    try {
      await t.rejects(() => t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]),
        { message: '재단에서 끝나는 연구용' });
    } finally { await t.setActor(null); }
    t.eq(await t.val(`select lot_steril_room($1)`, [lot]), 0, '보낼 수 있는 수량 0');
    await t.setActor(m.admin);
    try {
      const sb = await t.val(
        `insert into steril_batch (batch_no, vendor_name, registered_by) values ('ST-RB12', '시험', $1) returning id`, [m.admin]);
      await t.rejects(() => t.rows(`insert into steril_batch_lot (steril_batch_id, product_lot_id, qty) values ($1,$2,1)`, [sb, lot]),
        { message: '연구용' });
    } finally { await t.setActor(null); }
    t.eq(await t.val(`select count(*)::int from steril_batch_lot where product_lot_id = $1`, [lot]), 0, '멸균 위탁 0건');

    const toLast = await researchWo(t, m, { endCode: 'FI-DX2401-01' });
    const lot2 = await packed(t, m, toLast.id);
    await sterilReport(t, m, toLast.id);
    t.eq(await t.val(`select count(*)::int from steril_batch_lot where product_lot_id = $1`, [lot2]), 1, '마지막 공정까지면 된다');

    const toPack = await researchWo(t, m, { endCode: 'WS-DX2401-08' });
    t.eq(await t.val(`select wo_packs_on_finish($1)`, [cutOnly.id]), false, '재단 끝은 종료해도 재단 완료 그대로');
    t.eq(await t.val(`select wo_packs_on_finish($1)`, [toPack.id]), true, '포장 끝은 포장 완료로');
    t.eq(await t.val(`select wo_packs_on_finish($1)`, [(await newWorkOrder(t, m)).id]), true, '정식은 그대로');
  },
},

{
  id: 'RB-13', expect: '확인',
  name: '다시 만든 재단 함수 두 개는 search_path 를 고정한다 (0062 가 막은 임시 표 바꿔치기)',
  async run(t) {
    for (const sig of ['cut_product_lot(uuid,uuid,integer,integer,date,text)',
                       'cut_product_lot_field(uuid,uuid,integer,integer,date,text)']) {
      const conf = await t.val(`select coalesce(array_to_string(proconfig, ','), '') from pg_proc where oid = $1::regprocedure`, [sig]);
      t.ok(/search_path=/.test(conf), `${sig} 에 search_path (${conf || '없음'})`);
    }
  },
},

{
  id: 'RB-14', expect: '확인',
  name: '형명별 원가(v_item_cost)에 연구용 로트가 들어가지 않는다 - 정식 형명으로 재단해도 · 연구용 품목 줄도 없다',
  async run(t) {
    const m = await master(t);
    const sum = () => t.one(
      `select (select coalesce(sum(qty), 0)::int from v_item_cost where item_id = $1) as cost_qty,
              (select count(*)::int from v_item_cost where item_id = research_item_id()) as rs_rows`, [m.fin]);
    const before = await sum();
    const r = await researchWo(t, m, { endCode: 'FI-DX2401-01' });
    await packed(t, m, r.id);
    t.eq(await sum(), before, '연구용 로트를 더해도 형명별 원가 그대로');
    t.eq(before.rs_rows, 0, '연구용 샘플 품목 줄이 없다');
  },
},

];

/** 정식 형명 PD05050510 으로 5개 재단하고 «포장 완료» 로 올린다 */
async function packed(t, m, woId) {
  const lot = await cut(t, m, woId, m.fin);
  await t.setActor(m.admin);
  await t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]);
  await t.setActor(null);
  return lot;
}

/** 주문 줄을 낼 때 쓸 PD05050510 로트 하나 (t_order_line 이 로트의 형명으로 줄을 낸다) */
async function anyLotOf(t, m) {
  const s = await newWorkOrder(t, m);
  return cut(t, m, s.id, m.fin, null, 1);
}

/** 연구용이 새면 달라질 숫자들. 오늘(서울) 제조 기준 */
async function counts(t, line) {
  const today = `(timezone('Asia/Seoul', now()))::date`;
  return {
    stock: await t.val(`select count(*)::int from v_finished_stock where code = 'PD05050510'`),
    daily: await t.val(`select coalesce(sum(lots), 0)::int from v_output_daily where made_on = ${today}`),
    period: await t.val(`select coalesce(sum(lots), 0)::int from v_board_period where period = 'day' and bucket = ${today}`),
    monthly: await t.val(`select coalesce(sum(lots), 0)::int from v_board_period
                           where period = 'month' and bucket = date_trunc('month', ${today})::date`),   // 0224
    plan: await t.val(`select coalesce((select fg_stock from order_plan_lines() where line_id = $1), -1)`, [line]),
  };
}

/** 재단 - 관리 화면과 같은 함수. 메모는 6번째 인자 */
async function cut(t, m, woId, itemId, note = null, produced = 5) {
  await t.setActor(m.admin);
  try {
    return await t.val(`select cut_product_lot($1,$2,$3,0,null,$4)`, [woId, itemId, produced, note]);
  } finally {
    await t.setActor(null);
  }
}
