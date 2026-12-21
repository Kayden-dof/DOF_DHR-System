// =============================================================================
// 66_outflow_equipment.mjs - 로트가 나간 길 · 설비 사용 · 화면 연결 (0206 · 연결 감사 묶음 E)
// 근거: 사용자 2026-12-03 «전체 연결이 어떻게 되어있는지 전수 감사를 해서 서로간의 데이터 연결이 끊이지 않도록
//       연결해놔줄것»
//
// 인계 · 불량이 로트 수량 줄에 함께 나오는지, 개체 찾기가 불량 · 연구용을 아는지, 설비 사용이 공정 기록과 시각 칸
// 두 원천을 합치는지, 자재 로트를 가리키는 기록을 빠짐없이 아는지, 화면들이 같은 규칙을 읽는지 본다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder, reverify } from '../fixtures.mjs';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

const lotOf = (t, m, wo, qty = 10) => as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [wo, m.fin, qty]));

const mkReq = (t, m) => as(t, m.admin, () => t.val(
  `insert into request_ledger (received_on, request_dept, requester, purpose, lines)
   values (current_date, '품질부서', '김해중', 'OTHER', '[{"model":"PD05050510","qty":"5"}]'::jsonb) returning id`));

const scrap = (t, m, lot, qty) => as(t, m.admin, () => t.rows(
  `insert into product_nonconformity (product_lot_id, operation_id, qty, outcome, reason_code, registered_by)
   values ($1, $4, $2, 'SCRAP', '외관 불량', $3)`, [lot, qty, m.admin, m.ops['FI-DX2401-01']]));

export default [

{
  id: 'LO-01', expect: '확인',
  name: '로트가 나간 길 - 인계 · 불량이 수량 줄에 들고, 개체 찾기가 불량을 안다 (감사 4-7 · 4-13)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await lotOf(t, m, wo.id, 10);
    const lotNo = await t.val(`select lot_no from product_lot where id = $1`, [lot]);
    const req = await mkReq(t, m);
    await as(t, m.admin, () => t.rows(
      `insert into request_handover (request_id, product_lot_id, qty, handed_on, receiver)
       values ($1,$2,3,current_date,'김해중')`, [req, lot]));
    await scrap(t, m, lot, 2);
    const [o] = await t.rows(`select * from v_lot_outflow where product_lot_id = $1`, [lot]);
    t.eq([o.produced, o.handed, o.scrapped, o.shipped, o.left_qty, o.research].join(','),
      [10, 3, 2, 0, 5, false].join(','), '생산 10 · 인계 3 · 불량 2 · 출고 0 · 남음 5');
    t.eq(o.receivers, '김해중', '받은 사람');
    const standing = async () => (await t.rows(`select standing from find_unit($1)`, [`${lotNo}-007`]))[0]?.standing;
    t.eq(await standing(), '일부 인계 · 불량 (개체 미상)', '남은 것이 있으면 일부');
    await scrap(t, m, lot, 5);
    t.eq(await standing(), '인계 · 불량됨 (개체 미상)', '다 나가면 어디로 갔는지');
  },
},

{
  id: 'LO-02', expect: '확인',
  name: '불량만으로 0 이 된 로트는 «불량 처리됨», 연구용 로트는 «연구용 샘플 · 남음» (감사 4-12 · 4-13)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await lotOf(t, m, wo.id, 4);
    const lotNo = await t.val(`select lot_no from product_lot where id = $1`, [lot]);
    await scrap(t, m, lot, 4);
    t.eq((await t.rows(`select standing from find_unit($1)`, [`${lotNo}-002`]))[0]?.standing, '불량 처리됨', '불량으로 0');

    await reverify(t, m.dm, m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
    const rwo = await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id, sheet_count,
         issued_by_prod, issued_by_qa, purpose)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND') returning id`,
      [m.dm, rawLot, m.admin, m.qa]);
    const rlot = await lotOf(t, m, rwo, 6);
    const rNo = await t.val(`select lot_no from product_lot where id = $1`, [rlot]);
    t.eq((await t.rows(`select standing from find_unit($1)`, [`${rNo}-003`]))[0]?.standing, '연구용 샘플 · 남음', '연구용');
    t.eq(await t.val(`select research from v_lot_outflow where product_lot_id = $1`, [rlot]), true, '뷰도 연구용을 안다');
  },
},

{
  id: 'EU-01', expect: '확인',
  name: '설비 사용은 공정 기록의 설비와 시각 칸에서 고른 설비를 함께 - 시각은 종이 칸 값 (감사 2-5)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
    await t.rows(`insert into equipment (code, name) values ($1, '시험 설비 A'), ($2, '시험 설비 B')`,
      [`EU-A-${tag}`, `EU-B-${tag}`]);
    const doc = await t.val(
      `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
       values ('EU-TEST', 'WS-DX2401-01', 'BR', $1, '설비 시험 기록서', 'Rev.00', $2,
               '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]}]}'::jsonb) returning id`,
      [`F706-EU-${tag}`, m.admin]);
    const pr = await as(t, m.admin, async () => {
      const id = await t.val(
        `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, equipment_id, started_at)
         values ($1,$2,1,(timezone('Asia/Seoul', now()))::date,$3,$4, now()) returning id`,
        [wo.id, m.ops['WS-DX2401-01'], m.worker, `EU-A-${tag}`]);
      await t.rows(`insert into br_entry (process_record_id, doc_id, field, value, entered_by)
                    values ($1,$2,'p0t0r0c1','09:00~12:00',$3), ($1,$2,'p0t0r1c1','13:00~14:00',$3)`, [id, doc, m.admin]);
      await t.rows(`insert into br_time_equipment (process_record_id, doc_id, field, equipment_ids, set_by)
                    values ($1,$2,'p0t0r0c1', array(select id from equipment where code = $3), $4)`,
        [id, doc, `EU-B-${tag}`, m.admin]);
      return id;
    });
    const rows = await t.rows(
      `select code, via_record, via_time, hours::text as hours, times from v_equipment_use
        where process_record_id = $1 order by code`, [pr]);
    t.eq(rows.length, 2, '설비 둘');
    const [a, b] = rows;
    t.ok(a.code === `EU-A-${tag}` && a.via_record && !a.via_time && a.hours === null
      && a.times === '09:00~12:00 · 13:00~14:00', '공정 기록 설비 A - 그 기록의 시각 칸 전부');
    t.ok(b.code === `EU-B-${tag}` && !b.via_record && b.via_time && Number(b.hours) === 3
      && b.times === '09:00~12:00', '시각 칸에서 고른 설비 B - 고른 줄의 시각 · 3시간');
  },
},

{
  id: 'ML-USED', expect: '확인',
  name: '자재 로트를 가리키는 기록을 외래키 전부로 안다 - 장입된 원재료 로트는 «쓰임» (감사 1-16)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    t.eq(await t.val(`select material_lot_used($1)`, [wo.rawLot]), true, '장입된 원재료 로트');
    const fresh = await newMaterialLot(t, m, m.reagent, { qty: 5 });
    t.eq(await t.val(`select material_lot_used($1)`, [fresh]), false, '아무도 가리키지 않는 로트');
  },
},

{
  id: 'SE-01', expect: '확인',
  name: '화면 연결 - 수량 줄 · 설비 · 취소 배치 · 인계 후보 · 입고 발주 · 단위 잠금 · 증감 유형 · 기록서 열쇠 (묶음 E)',
  async run(t) {
    const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    const has = (f, ...xs) => { const s = src(f); return xs.every((x) => s.includes(x)); };
    t.ok(has('app/(admin)/production/[id]/page.tsx', 'join v_lot_outflow o', "wo.purpose === 'RND' ? '남음' : '출하 가능'", 'print_seq'),
      '배치 화면 - 인계 · 불량 · 연구용 남음 · 인쇄 회차');
    t.ok(has('app/(admin)/trace/[kind]/[id]/page.tsx', 'join v_lot_outflow o'), '관리 추적');
    t.ok(has('app/print/cover/[id]/page.tsx', 'v_lot_outflow', "head.load_unit ?? '장'"), '표지 - 인계 · 불량 · 단위');
    t.ok(has('app/print/release-request/[id]/page.tsx', 'join v_lot_outflow o'), '출하 승인 요청서');
    t.ok(has('app/print/trace/page.tsx', 'from v_equipment_use u', '불량 ${num(scrapped)}'), '추적 인쇄 - 설비 · 불량');
    t.ok(has('app/print/equipment-log/[id]/page.tsx', 'from v_equipment_use ve', 've.times'), '설비 일지');
    /* 설비마다 다시 세지 않고 한 번 묶어 잇는다 (전수 감사 C-01) - 값은 시험 PF-03 이 견준다 */
    t.ok(has('app/(admin)/equipment/page.tsx', 'from v_equipment_use group by equipment_id', 'coalesce(eu.uses, 0) as uses'),
      '설비 화면 사용 횟수');
    t.ok(has('app/(admin)/page.tsx', "pr.ended_at is null and wo.status <> 'CANCELLED'", 'wo_is_research(wo.id) as research')
      && !src('app/(admin)/page.tsx').includes('lots_shippable'), '현황 - 취소 배치 거름 · 연구용 · 안 쓰는 셈 지움');
    t.ok(has('lib/production-db.ts', "where wo.status <> 'CANCELLED'"), '미마감 일차');
    t.ok(has('app/(admin)/production/requests/[id]/page.tsx', "' · 주문 ' || so.po_nos || ' 몫'", "l.status !== 'CANCELLED'"),
      '인계 후보 이름표 · 취소 배치는 진행이 아님');
    t.ok(has('app/(admin)/production/requests/page.tsx', "wo.status <> 'CANCELLED'"), '요청 목록 단계');
    t.ok(has('app/(admin)/board/page.tsx', "w.unlinked_at is null and wo.status <> 'CANCELLED') as batches"), '경영 주문 배치');
    t.ok(has('app/(admin)/material/receive-form.tsx', 'const pickItem = (id: string)'), '입고 - 열린 발주 하나면 미리 고름');
    t.ok(has('lib/item-list.ts', 'as unit_lots', 'as open_pos')
      && has('app/(admin)/settings/items/actions.ts', "from purchase_order where item_id = $1 and status = 'ORDERED'"), '단위 잠금 한 규칙');
    t.ok(has('app/(admin)/material/actions.ts', 'MOVEMENT_TYPES.some((m) => m.code === type)'), '증감 유형 거름');
    t.ok(has('app/(admin)/material/page.tsx', 'material_lot_used(ml.id) as used', '{!l.used && <DeleteLotForm'), '자재 로트 지우기 판정');
    t.ok(has('app/print/day-record/[id]/[day]/[worker]/page.tsx', 'look.returns.get(at.k)', 'look.solLots.get(at.k)'),
      '기록서 - 반납 · 원액 로트를 열쇠로');
    t.ok(has('app/(admin)/production/[id]/record/[pr]/page.tsx', 'br_unissued_lots($1)'), '관리자 정정 - 적혔는데 투입 안 된 로트');
    t.ok(has('app/(admin)/production/preview.ts', 'o.seq as operation_seq', 'not ml.is_research'), '미리보기 - 공정 차례 · 기한');
    t.ok(has('scripts/load-br-forms.mjs', 'br_form_written(m.id)'),
      '양식 적재 - 적힌 칸이 있으면 덮어쓰지 않음 (0209 부터 DB 판정 · 우회 없음)');
    t.ok(!src('app/(admin)/shipping/shipping-forms.tsx').includes('export function ApproveForm')
      && !src('app/(admin)/shipping/actions.ts').includes('export async function approveRelease'), '안 쓰는 출하 승인 부품 지움');
  },
},

];
