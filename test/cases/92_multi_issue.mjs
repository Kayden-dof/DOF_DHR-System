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
    t.ok(fn.indexOf("next_number('WORK_ORDER')") > loop && fn.indexOf("next_number('BATCH')") > loop, '반복 안에서 채번');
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

];
