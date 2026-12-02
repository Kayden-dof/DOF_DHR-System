// =============================================================================
// 55_written_issue.mjs - 기록서대로 투입
// 근거: 사용자 2026-12-02 «0.8L PBS 쓴다고 기입하는데.. 왜 사용량 정보가 없다고 함?»
//   B261201-01 세척 2일차 기록서에 20X PBS 관리번호 L261105-01 과 «0.8 L, 1개» 를 적었는데, 기록서 칸과
//   투입(material_issue)이 따로라 0194 br_unissued_lots 가 «투입에 없습니다» 라고만 했다.
//   기록서 세부공정 줄에서 고른 양을 읽어(lib/br-form readQty · writtenQty) 한 번 누름으로 넣는다.
//   넣는 길은 현장 투입과 같은 insert 다 - 본인 기록 · 잠긴 일차 · 잔량 차감을 DB 가 본다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
let seq = 0;

/* 운영 F706-DX2401-05 의 앞 표 모양 그대로 (20X PBS 관리번호 · 1X PBS 용액 제조 두 줄) */
const WS05 = () => ({ page: { w: 842, h: 595 }, pages: [{ texts: [], tables: [{
  x: 0, y: 0, w: 600, cols: [100, 100, 100, 100, 100, 100],
  rows: [
    { h: 20, cells: [{ c: 0, t: '세부공정' }, { c: 1, t: '관리항목' }, { c: 2, t: '허용범위' },
                     { c: 3, t: '결과' }, { c: 4, t: '작업(검사)자' }, { c: 5, t: '일자' }] },
    { h: 20, cells: [{ c: 0, t: '20X PBS 제조' }, { c: 1, t: '관리번호 부여' }, { c: 2, t: '사용기한 이내' },
                     { c: 3, t: 'L\n별첨문서(F706-DX2401-03-01) 첨부' }, { c: 4 }, { c: 5 }] },
    { h: 20, cells: [{ c: 0, t: '1X PBS 용액 제조', rs: 2 }, { c: 1, t: '정제수' },
                     { c: 2, t: '10장 이하 15.2 L, 1개\n10장 초과 15.2 L, 2개' },
                     { c: 3, t: '□ 15.2 L, 1개\n□ 15.2 L, 2개' }, { c: 4 }, { c: 5 }] },
    { h: 20, cells: [{ c: 1, t: '20X PBS (pH 5~7)' }, { c: 2, t: '10장 이하 0.8 L, 1개\n10장 초과 0.8 L, 2개' },
                     { c: 3, t: '□ 0.8 L, 1개\n□ 0.8 L, 2개' }, { c: 4 }, { c: 5 }] },
  ] }] }] });
const BASE = { batchNo: 'B1', productLotNo: null, productModel: null, rawItemCode: 'RM-006', rawLotNo: 'R1',
  sheets: 9, loadUnit: '장', worker: '갑', workDate: '2026-12-02', issues: [], notes: [], noLotCodes: [] };
const E = (value) => ({ value, by: '갑', at: '2026-12-02' });

/* 현장 투입이 하는 그대로 (app/(work)/work/actions.ts issueMaterial · issueFromSheet · issueAsWritten) */
const fieldIssue = (t, pr, lot, qty, by) => t.rows(
  `insert into material_issue (process_record_id, material_lot_id, qty, issued_by) values ($1,$2,$3,$4)`,
  [pr, lot, qty, by]);

async function asUser(t, userId, fn) {
  await t.rows(`select set_config('app.user_id', $1, false)`, [userId ?? '']);
  try { return await t.asRole('app_role', fn); }
  finally { await t.rows(`select set_config('app.user_id', '', false)`); }
}

export default [

{
  id: 'AW-01', expect: '통과',
  name: '칸 글에서 양 읽기 - «0.8 L» · «0.8 L, 2개» 만, 단위가 사용 단위와 같을 때만',
  async run(t) {
    const { readQty } = await import('../../lib/br-form.ts');
    t.eq(readQty('0.8 L, 1개', 'L'), 0.8, '0.8 L x 1');
    t.eq(readQty('0.8 L, 2개', 'L'), 1.6, '0.8 L x 2');
    t.eq(readQty('15.2 L, 2개', 'L'), 30.4, '15.2 L x 2');
    t.eq(readQty('  0.8L,1개 ', 'L'), 0.8, '띄어쓰기는 가리지 않는다');
    t.eq(readQty('4 L', 'L'), 4, '개수가 없으면 그 양');
    t.eq(readQty('0.8 l, 1개', 'L'), 0.8, '단위 대소문자는 가리지 않는다');
    t.eq(readQty('800 g', 'L'), null, '단위가 다르면 읽지 않는다');
    t.eq(readQty('800 mL', 'L'), null, '환산하지 않는다');
    t.eq(readQty('1 L 병 ____ 개', 'L'), null, '빈칸이 딸린 보기는 읽지 않는다');
    t.eq(readQty('37 ℃ 설정', 'L'), null, '양이 아닌 보기');
    t.eq(readQty('0 L', 'L'), null, '0 은 양이 아니다');
    t.eq(readQty('', 'L'), null, '빈 칸');
    t.eq(readQty(undefined, 'L'), null, '값 없음');
  },
},

{
  id: 'AW-02', expect: '통과',
  name: '그 자재의 관리항목 줄이 하나이고 값이 있을 때만 양을 낸다 (고르기 · 단위 붙은 수치)',
  async run(t) {
    const { writtenQty } = await import('../../lib/br-form.ts');
    const pick = (v) => ({ k: 'choice', o: ['0.8 L, 1개', '0.8 L, 2개'], v });
    const water = { item: '정제수', cell: { k: 'choice', o: ['15.2 L, 1개'], v: '15.2 L, 1개' } };
    const w = writtenQty([water, { item: '20X PBS (pH 5~7)', cell: pick('0.8 L, 1개') }], '20X PBS', 'L');
    t.eq(w, { qty: 0.8, text: '0.8 L, 1개', item: '20X PBS (pH 5~7)' }, '관리항목 «20X PBS (pH 5~7)» = 자재 «20X PBS»');
    t.eq(writtenQty([{ item: '20X PBS', cell: pick(undefined) }], '20X PBS', 'L'), null, '고르지 않았으면 없다');
    t.eq(writtenQty([{ item: '20X PBS', cell: pick('0.8 L, 1개') }, { item: '20X PBS (pH 5~7)', cell: pick('0.8 L, 1개') }],
      '20X PBS', 'L'), null, '그 자재 줄이 둘이면 어느 양인지 모른다');
    t.eq(writtenQty([water], '20X PBS', 'L'), null, '그 자재 줄이 없으면 없다');
    t.eq(writtenQty([{ item: '정제수', cell: { k: 'number', v: '5', u: 'L' } }], '정제수', 'L')?.qty, 5,
      '수치 칸은 인쇄된 단위와 함께 읽는다');
    t.eq(writtenQty([{ item: '정제수', cell: { k: 'number', v: '5' } }], '정제수', 'L'), null, '단위가 없는 수치는 읽지 않는다');
    t.eq(writtenQty([{ item: '에탄올', cell: { k: 'time', v: '09:00~10:00' } }], '에탄올', 'L'), null, '시각 칸은 읽지 않는다');
    t.eq(writtenQty([{ item: '20X PBS', cell: { k: 'choice', o: ['0.8 L, 1개'], v: '0.8 L, 1개|메모' } }], '20X PBS', 'L')?.qty,
      0.8, '고르기 값의 덧붙인 글(|)은 떼고 읽는다');
  },
},

{
  id: 'AW-03', expect: '통과',
  name: '운영 세척 기록서 모양에서 고른 «0.8 L, 1개» · «0.8 L, 2개» 를 읽는다 - 관리번호 칸은 양이 아니다',
  async run(t) {
    const { fillForm, writtenQty } = await import('../../lib/br-form.ts');
    const one = fillForm(WS05(), { ...BASE, entries: { p0t0r1c3: E('L261105-01'), p0t0r3c3: E('0.8 L, 1개') } });
    t.eq(one.steps.map((s) => s.item), ['정제수', '20X PBS (pH 5~7)'], '세부공정 줄 (관리번호 부여 줄은 빠진다)');
    t.eq(writtenQty(one.steps, '20X PBS', 'L')?.qty, 0.8, '0.8 L, 1개 → 0.8 L');
    const two = fillForm(WS05(), { ...BASE, entries: { p0t0r3c3: E('0.8 L, 2개') } });
    t.eq(writtenQty(two.steps, '20X PBS', 'L')?.qty, 1.6, '0.8 L, 2개 → 1.6 L');
    const none = fillForm(WS05(), { ...BASE, entries: { p0t0r1c3: E('L261105-01') } });
    t.eq(writtenQty(none.steps, '20X PBS', 'L'), null, '양을 고르지 않았으면 읽지 않는다 («자재 기록» 으로)');
  },
},

{
  id: 'AW-04', expect: '통과',
  name: '같은 insert - 남의 기록은 막히고, 본인 기록이면 잔량이 0.8 줄고 알림이 사라지며, 잠긴 일차는 막힌다',
  async run(t) {
    const m = await master(t);
    seq += 1;
    const item = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom) values ($1, $2, 'REAGENT', 'L', 'L') returning id`,
      [`WI-PBS-${seq}`, `시험 20X PBS ${seq}`]);
    const lot = await newMaterialLot(t, m, item, { qty: 3.4 });
    const lotNo = await t.val(`select lot_no from material_lot where id = $1`, [lot]);
    const wo = await newWorkOrder(t, m, { sheets: 10 });

    await t.setActor(m.admin);
    const doc = await t.val(
      `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
       values ('WI-TEST', 'WS-DX2401-05', 'BR', $1, '기록서대로 투입 시험', 'Rev.00', $2,
               '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]}]}'::jsonb) returning id`,
      [`F706-WI-${seq}`, m.admin]);
    const pr = await t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
       values ($1,$2,2,current_date,$3) returning id`, [wo.id, m.ops['WS-DX2401-05'], m.worker]);
    await t.rows(
      `insert into br_entry (process_record_id, doc_id, field, value, entered_by) values
         ($1,$2,'p0t0r1c3',$3,$4), ($1,$2,'p0t0r3c3','0.8 L, 1개',$4)`, [pr, doc, lotNo, m.admin]);
    await t.setActor(null);

    const un = async () => (await t.rows(`select material_lot_id::text as id from br_unissued_lots($1)`, [pr]))
      .map((r) => r.id);
    const left = async () => Number(await t.val(`select qty_available from material_lot where id = $1`, [lot]));
    t.eq(await un(), [lot], '투입 전: 기록서에 적은 로트가 빠졌다고 알린다');

    await t.rejects(() => asUser(t, m.worker2, () => fieldIssue(t, pr, lot, 0.8, m.worker2)),
      { message: '다른 사람의 공정 기록에는 자재를 기록할 수 없습니다' });
    t.eq(await left(), 3.4, '남의 기록에서 막히면 재고 그대로');

    await t.resolves(() => asUser(t, m.worker, () => fieldIssue(t, pr, lot, 0.8, m.worker)));
    t.eq(await left(), 2.6, '3.4 - 0.8');
    t.eq(await un(), [], '투입하면 알림이 사라진다');

    /* 잠긴 일차 (S04) - 화면은 단추를 내지 않고, DB 도 받지 않는다. 같은 공정 기록은 회차가 겹쳐 다른 공정으로 */
    const pr3 = await t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, no_material_reason)
       values ($1,$2,3,current_date,$3,'자재 사용 없음') returning id`, [wo.id, m.ops['WS-DX2401-06'], m.worker]);
    await t.setActor(m.worker);
    await t.rows(`select complete_process($1)`, [pr3]);
    await t.rows(`select lock_day($1, 3, $2)`, [wo.id, m.worker]);
    await t.setActor(null);
    t.eq(await t.val(`select is_locked($1, 3, $2)`, [wo.id, m.worker]), true, '3일차 잠김');
    await t.rejects(() => asUser(t, m.worker, () => fieldIssue(t, pr3, lot, 0.8, m.worker)));
    t.eq(await left(), 2.6, '잠긴 일차에서 막히면 재고 그대로');
  },
},

{
  id: 'AW-05', expect: '통과',
  name: '액션은 양을 서버에서 다시 읽어 현장 투입과 같은 insert 로 넣고, 화면은 잠긴 일차 · 보기만에서 단추를 내지 않는다',
  async run(t) {
    const act = src('app/(work)/work/actions.ts');
    const body = act.slice(act.indexOf('export async function issueAsWritten('));
    const fn = body.slice(0, body.indexOf('\n}\n') + 2);
    t.ok(fn.length > 100, '액션 issueAsWritten 이 있다');
    t.ok(/const now = await brSheet\(db, recordId, docId\)/.test(fn), '지금 기록서를 다시 읽는다');
    t.ok(/unissued\?\.find\(\(x\) => x\.lot_id === lotId\)/.test(fn), '빠진 로트 가운데서 고른다');
    t.ok(fn.includes('«자재 기록» 으로 투입을 남기십시오'), '양을 못 읽으면 «자재 기록» 으로 보낸다');
    t.ok(/insert into material_issue \(process_record_id, material_lot_id, qty, issued_by\)\s*values \(\$1,\$2,\$3,\$4\)`, \[recordId, lotId, u\.qty, me\.id\]/.test(fn),
      '현장 투입과 같은 insert (본인 · 잠금 · 잔량은 DB)');
    t.ok(!fn.includes('force_material_issue'), '관리자 투입 더하기 길을 타지 않는다');
    t.ok(fn.includes("set_config('app.change_reason'"), '감사추적에 칸 글을 남긴다');

    const lib = src('lib/br-sheet.ts');
    t.ok(lib.includes('unissued: await unissuedOf(db, recordId, mainFilled.steps)'), '본 기록서 줄에서만 읽는다 (별첨 시약 줄은 아니다)');
    t.ok(/!item_issued && alone \? writtenQty\(/.test(lib), '같은 품목 투입이 있거나 빠진 로트가 둘 이상이면 양을 내지 않는다');

    const ui = src('app/(work)/work/[id]/br-sheet.tsx');
    t.ok(ui.includes('const written = ro || api ? [] :'), '잠긴 일차 · 보기만 · 원액 로트 화면에서는 단추가 없다');
    t.ok(ui.includes('issueAsWritten(sheet.recordId, ctx.woId, lotId, sheet.docId)'), '단추는 로트만 보낸다 (양은 서버가 읽는다)');
    t.ok(ui.includes('생산관리자가 배치 화면의 «투입 더하기» 로 넣습니다'), '잠긴 일차 안내는 그대로');
    t.ok(ui.includes('바로 재고에서 빠집니다'), '단추 옆 안내');
  },
},

];
