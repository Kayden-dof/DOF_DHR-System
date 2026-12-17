// =============================================================================
// 92_multi_issue.mjs - 작업 지시 여러 건 한 번에 발행
// 근거: 사용자 2026-12-16. 같은 판 · 원재료 로트 · 장입 수량 · 발행자로 1~10건.
//       지시서 하나에 배치 하나는 그대로, 모두 한 트랜잭션.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

export default [

{
  id: 'MI-01', expect: '통과',
  name: '같은 원재료 로트로 지시 2건 - 지시번호 · 배치번호가 건마다 다르고 둘 다 그 로트를 가리킨다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 100 });
    const a = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    const b = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    t.ok(a.woNo !== b.woNo, '지시번호가 다르다');
    t.ok(a.batchNo !== b.batchNo, '배치번호가 다르다');
    const n = await t.val(`select count(*)::int from work_order where material_lot_id = $1 and id in ($2, $3)`,
                          [rawLot, a.id, b.id]);
    t.eq(n, 2, '그 로트를 가리키는 지시');
  },
},

{
  id: 'MI-02', expect: '통과',
  name: 'actions.ts - MAX_BATCHES = 10 · batch_count 읽기 · 계획 · 연구용은 1건 · 반복 안에서 채번 · withActor 하나',
  async run(t) {
    const s = src('app/(admin)/production/actions.ts');
    t.ok(/const MAX_BATCHES = 10;/.test(s), 'MAX_BATCHES = 10');
    const start = s.indexOf('export async function issueWorkOrder');
    const end = s.indexOf('export async function', start + 10);
    const fn = s.slice(start, end > 0 ? end : undefined);
    t.ok(fn.includes("form.get('batch_count')"), 'batch_count 를 읽는다');
    t.ok(fn.includes("throw new Error('배치 계획에서 낼 때는 1건씩 냅니다')"), '계획은 1건');
    t.ok(fn.includes("throw new Error('연구용 샘플은 1건씩 냅니다')"), '연구용은 1건');
    const loop = fn.indexOf('for (let k = 0; k < count; k++)');
    t.ok(loop > 0, '반복이 있다');
    t.ok(fn.indexOf("next_number('WORK_ORDER')") > loop && fn.indexOf("next_number('BATCH'") > loop, '반복 안에서 채번');
    t.eq((fn.match(/withActor\(/g) ?? []).length, 1, 'issueWorkOrder 안 withActor');
  },
},

{
  id: 'MI-03', expect: '통과',
  name: 'issue-form.tsx - batch_count 칸 · 계획 · 연구용이면 막음 · 장입 합계',
  async run(t) {
    const s = src('app/(admin)/production/issue-form.tsx');
    t.ok(s.includes('name="batch_count"'), 'batch_count 칸');
    t.ok(s.includes('disabled={!!fromPlan || rnd}'), '계획 · 연구용이면 막음');
    t.ok(s.includes('장입 합계'), '장입 합계 안내');
  },
},

{
  id: 'MI-04', expect: '통과',
  name: '여러 건이면 장입 합계가 로트 잔여를 넘을 때 서버가 거부 · 폼이 미리 알림 (사용자 12-16)',
  async run(t) {
    const s = src('app/(admin)/production/actions.ts');
    const start = s.indexOf('export async function issueWorkOrder');
    const end = s.indexOf('export async function', start + 10);
    const fn = s.slice(start, end > 0 ? end : undefined);
    const g = fn.indexOf('if (count > 1) {');
    t.ok(g > 0, 'count > 1 일 때만 본다');
    const body = fn.slice(g, g + 600);
    t.ok(body.includes('select qty_available from material_lot'), '로트 잔여를 읽는다');
    t.ok(/if \(need > left\)\s*\{\s*throw new Error/.test(body), 'need 가 left 보다 크면 거부');
    t.ok(g < fn.indexOf('for (let k = 0; k < count; k++)'), '채번 전에 막는다');
    const f = src('app/(admin)/production/issue-form.tsx');
    t.ok(f.includes('const over = count > 1'), '폼의 판정');
    t.ok(f.includes('잔여보다 많아 발행되지 않습니다'), '폼의 안내');
  },
},

{
  id: 'MI-06', expect: '통과',
  name: '발행 폼 시작일 - 지시마다 배치 계획을 시작일 + k × 간격으로 잇는다 (사용자 12-16)',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 100 });
    const wos = [await newWorkOrder(t, m, { rawLot, sheets: 20 }), await newWorkOrder(t, m, { rawLot, sheets: 20 })];
    for (let k = 0; k < wos.length; k++) {
      await t.rows(
        `insert into batch_plan (label, device_master_id, start_on, start_min, work_order_id, sheets, note, created_by)
         values ($1, $2::uuid, $3::date + $4::int, $5, $6::uuid, $7, '', $8)`,
        [wos[k].batchNo, m.dm, '2026-12-17', k * 5, 540, wos[k].id, 20, m.admin]);
    }
    const ps = await t.rows(
      `select label, to_char(start_on, 'YYYY-MM-DD') as d, start_min from batch_plan
        where work_order_id in ($1, $2) order by start_on`, [wos[0].id, wos[1].id]);
    t.eq(ps.map((p) => p.d).join(','), '2026-12-17,2026-12-22', '시작일');
    t.eq(ps[0].label, wos[0].batchNo, '첫 계획 이름 = 첫 배치번호');
    t.eq(Number(ps[0].start_min), 540, '시작 시각 09:00');
    const s = src('app/(admin)/production/actions.ts');
    t.ok(s.includes('insert into batch_plan (label, device_master_id, start_on, start_min, work_order_id, sheets, note, created_by)'), '발행에서 계획을 넣는다');
    t.ok(s.includes("const startOn = planIdIn ? '' :"), '계획에서 열었으면 받지 않는다');
    const f = src('app/(admin)/production/issue-form.tsx');
    t.ok(f.includes('name="start_on"'), '시작일 칸');
    t.ok(f.includes('name="gap_days"'), '간격 칸');
  },
},

{
  id: 'MI-07', expect: '통과',
  name: '발행 폼에서 적은 작업 요청 - 요청 대장 한 줄 · 이음에 완료예정일 · 지시사항, 지시서 첫 장이 읽는다 (사용자 12-16)',
  async run(t) {
    /* 사용자 2026-12-16 «이거 왜 자꾸 비어.. 작업 지시서 발행할때 나한테 요청을 해» */
    const m = await master(t);
    await t.setActor(m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 100 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    const reqId = await t.val(
      `insert into request_ledger (request_dept, requester, purpose, purpose_note, urgent, lines, notes)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7) returning id`,
      ['영업팀', '홍길동', 'SALES', null, false,
       JSON.stringify([{ product: '메디포젠 (DX2401)', qty: '320', due: '2026-12-31' }]), '특이 없음']);
    await t.rows(
      `insert into request_ledger_wo (request_id, work_order_id, complete_by, instruction) values ($1::uuid, $2, $3::date, $4)`,
      [reqId, wo.id, '2026-12-31', '1차 배치']);
    const [r] = await t.rows(
      `select request_dept, requester, to_char(complete_by, 'YYYY-MM-DD') as complete_by, instruction, lines
         from v_work_request where work_order_id = $1`, [wo.id]);
    t.eq(r.request_dept, '영업팀', '요청부서');
    t.eq(r.requester, '홍길동', '담당자');
    t.eq(r.complete_by, '2026-12-31', '완료예정일');
    t.eq(r.instruction, '1차 배치', '지시사항');
    t.eq(r.lines[0].qty, '320', '품목 줄 수량');
    const s = src('app/(admin)/production/actions.ts');
    const at = s.indexOf("if (reqMode === 'new') {");
    t.ok(at > 0 && s.indexOf('insert into request_ledger (request_dept, requester, purpose, purpose_note, urgent, lines, notes)', at) > at,
      '새로 적으면 요청 대장에 넣는다');
  },
},

{
  id: 'MI-08', expect: '통과',
  name: '번호의 날짜 - 지시번호는 발행한 날, 배치번호는 배치 시작일 (사용자 12-17 «WO-261216-01 은 맞고, 배치번호는 B261217-01»)',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    /* 운영과 같은 규칙 (WO-YYMMDD-NN · BYYMMDD-NN, 날마다 1 부터) */
    await t.rows(`update numbering_rule set is_active = false where target in ('WORK_ORDER', 'BATCH') and is_active`);
    for (const [target, pattern] of [['WORK_ORDER', 'WO-{YY}{MM}{DD}-{SEQ:2}'], ['BATCH', 'B{YY}{MM}{DD}-{SEQ:2}']]) {
      await t.rows(
        `insert into numbering_rule (target, pattern, reset, seq_width, effective_from, registered_by)
         values ($1::numbering_target, $2, 'DAILY', 2, '2026-01-01', $3)`, [target, pattern, m.admin]);
    }
    const today = await t.val(`select to_char(timezone('Asia/Seoul', now()), 'YYMMDD')`);
    const wo = await t.val(`select next_number('WORK_ORDER')`);
    t.ok(wo.startsWith(`WO-${today}-`), `지시번호는 오늘 (${wo})`);
    /* 시작일 + k × 간격 - 발행이 쓰는 식 그대로 */
    const b0 = await t.val(`select next_number('BATCH', null, $1::date + $2::int)`, ['2031-03-04', 0]);
    const b1 = await t.val(`select next_number('BATCH', null, $1::date + $2::int)`, ['2031-03-04', 5]);
    const b2 = await t.val(`select next_number('BATCH', null, $1::date + $2::int)`, ['2031-03-04', 0]);
    t.eq(b0, 'B310304-01', '첫 배치는 시작일');
    t.eq(b1, 'B310309-01', '둘째 배치는 시작일 + 5 일');
    t.eq(b2, 'B310304-02', '같은 시작일 둘째는 그날 다음 순번');
    const bt = await t.val(`select next_number('BATCH', null, $1::date + $2::int)`, [null, 0]);
    t.ok(bt.startsWith(`B${today}-`), `시작일이 없으면 오늘 (${bt})`);
    const s = src('app/(admin)/production/actions.ts');
    const start = s.indexOf('export async function issueWorkOrder');
    const end = s.indexOf('export async function', start + 10);
    const fn = s.slice(start, end > 0 ? end : undefined);
    t.ok(fn.includes("select next_number('BATCH', null, $1::date + $2::int)"), '배치번호는 시작일로 채번');
    t.ok(fn.includes("select to_char(start_on, 'YYYY-MM-DD') from batch_plan where id = $1::uuid"), '계획에서 내면 계획 시작일');
    t.ok(fn.includes('select exists (select 1 from work_order where batch_no = $1)'), '손으로 맞춘 번호는 건너뛴다');
  },
},

];
