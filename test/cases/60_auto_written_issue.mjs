// =============================================================================
// 60_auto_written_issue.mjs - 적으면 바로 투입
// 근거: 사용자 2026-12-03 «넣고 자동으로도»
//   12-02 세척 기록서에 20X PBS 관리번호와 «0.8 L, 1개» 를 적었는데 «기록서대로 투입» 단추가 배포되기
//   전이라 재고가 그대로였다. 이제 칸을 적는 저장(saveBrEntry)이 그 단추가 내놓을 줄을 바로 넣는다.
//   원액(SOLUTION)만 · 본인 기록 · 잠기지 않은 일차 · 쓸 수 있는 로트에 잔량이 될 때만이다.
//   어느 줄을 고르는지(기록서에서 양 읽기)는 55_written_issue 가 본다. 여기서는 넣는 쪽을 본다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
let seq = 0;

/*
 * 기록 하나: 세척 2일차, 기록서 관리번호 칸에 그 로트, 1X PBS 줄에 «0.8 L, 1개».
 * 양식은 비워 둔다 - 칸 값만으로 br_unissued_lots(0194)가 로트를 찾는다.
 */
async function written(t, m, o = {}) {
  seq += 1;
  const item = await t.val(
    `insert into item (code, name, type, purchase_uom, usage_uom) values ($1, $2, $3, 'L', 'L') returning id`,
    [`AU-PBS-${seq}`, `시험 20X PBS ${seq}`, o.type ?? 'SOLUTION']);
  /* 원액 로트는 화면과 같이 make_solution_lot 으로 만든다 (원료 시약 두 로트에서 꺼냄 · 16_solution brew). 시약은 픽스처 그대로 */
  let lot;
  if ((o.type ?? 'SOLUTION') === 'SOLUTION') {
    const a = await newMaterialLot(t, m, m.reagent, { qty: 10 });
    const b = await newMaterialLot(t, m, m.reagent2, { qty: 10 });
    await t.setActor(m.admin);
    lot = await t.val(
      `select make_solution_lot($1, (timezone('Asia/Seoul', now()))::date, $2, array[$3,$4]::uuid[], array[3,2]::numeric[], null)`,
      [item, o.qty ?? 3.4, a, b]);
    await t.setActor(null);
  } else {
    lot = await newMaterialLot(t, m, item, { qty: o.qty ?? 3.4 });
  }
  const lotNo = await t.val(`select lot_no from material_lot where id = $1`, [lot]);
  const wo = await newWorkOrder(t, m, { sheets: 10 });
  await t.setActor(m.admin);
  const doc = await t.val(
    `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
     values ('AU-TEST', $1, 'BR', $2, '적으면 바로 투입 시험', 'Rev.00', $3,
             '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]}]}'::jsonb) returning id`,
    [o.op ?? 'WS-DX2401-05', `F706-AU-${seq}`, m.admin]);
  const pr = await t.val(
    `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, no_material_reason)
     values ($1,$2,$3,(timezone('Asia/Seoul', now()))::date,$4,$5) returning id`,
    [wo.id, m.ops[o.op ?? 'WS-DX2401-05'], o.day ?? 2, m.worker, o.noMaterial ?? null]);
  await t.rows(
    `insert into br_entry (process_record_id, doc_id, field, value, entered_by) values
       ($1,$2,'p0t0r1c3',$3,$4), ($1,$2,'p0t0r3c3','0.8 L, 1개',$4)`, [pr, doc, lotNo, m.admin]);
  await t.setActor(null);
  return { item, lot, lotNo, wo, pr };
}

/* 기록서에서 읽은 줄 (lib/br-sheet unissuedOf 가 내는 모양). 양은 «0.8 L, 1개» → 0.8 */
const unissued = async (t, pr) => (await t.rows(
  `select u.material_lot_id::text as lot_id, u.lot_no, u.item_name, i.usage_uom as uom
     from br_unissued_lots($1) u join material_lot ml on ml.id = u.material_lot_id join item i on i.id = ml.item_id`,
  [pr])).map((x) => ({ ...x, qty: 0.8, text: '0.8 L, 1개' }));

/* saveBrEntry 가 하는 그대로: 그 사람으로 · app_role · 한 트랜잭션 안에서 */
async function autoAs(t, actor, pr, list) {
  const { autoIssueWritten } = await import('../../lib/auto-issue.ts');
  await t.rows(`select set_config('app.user_id', $1, false)`, [actor ?? '']);
  await t.exec('begin');
  try {
    const out = await t.asRole('app_role', () => autoIssueWritten(t, actor, pr, list));
    await t.exec('commit');
    return out;
  } catch (e) {
    await t.exec('rollback');
    throw e;
  } finally {
    await t.rows(`select set_config('app.user_id', '', false)`);
  }
}

const left = async (t, lot) => Number(await t.val(`select qty_available from material_lot where id = $1`, [lot]));

export default [

{
  id: 'WA-01', expect: '통과',
  name: '원액 로트와 양을 본인 기록에 적으면 바로 투입이 들어가 재고가 줄고 알림이 사라진다 - 다시 불러도 한 번',
  async run(t) {
    const m = await master(t);
    const w = await written(t, m);
    const list = await unissued(t, w.pr);
    t.eq(list.map((x) => x.lot_id), [w.lot], '넣기 전: 기록서에 적은 로트가 빠졌다');

    const out = await autoAs(t, m.worker, w.pr, list);
    t.eq(out.map((x) => [x.lot_no, x.qty, x.uom]), [[w.lotNo, 0.8, 'L']], '넣은 줄을 돌려준다 (화면 안내)');
    t.eq(await left(t, w.lot), 2.6, '3.4 - 0.8');
    t.eq(await unissued(t, w.pr), [], '알림이 사라진다');
    const mi = await t.one(
      `select qty::float8 as qty, issued_by::text as by, forced from material_issue where process_record_id = $1`, [w.pr]);
    t.eq([mi.qty, mi.by, mi.forced], [0.8, m.worker, false], '현장 투입과 같은 줄 (작업자 · 강제 아님)');

    t.eq(await autoAs(t, m.worker, w.pr, list), [], '지난 목록으로 다시 불려도 두 번 넣지 않는다');
    t.eq(await left(t, w.lot), 2.6, '재고 그대로');
  },
},

{
  id: 'WA-02', expect: '통과',
  name: '원액이 아니거나 · 남이 적었거나 · 잔량이 모자라면 넣지 않고 알림이 남는다',
  async run(t) {
    const m = await master(t);

    const reagent = await written(t, m, { type: 'REAGENT' });
    t.eq(await autoAs(t, m.worker, reagent.pr, await unissued(t, reagent.pr)), [], '시약은 넣지 않는다 (투입 칸으로)');
    t.eq(await left(t, reagent.lot), 3.4, '시약 재고 그대로');
    t.eq((await unissued(t, reagent.pr)).length, 1, '알림이 남는다');

    const other = await written(t, m);
    t.eq(await autoAs(t, m.admin, other.pr, await unissued(t, other.pr)), [], '관리자 정정 칸은 넣지 않는다');
    t.eq(await autoAs(t, m.worker2, other.pr, await unissued(t, other.pr)), [], '남의 기록은 넣지 않는다');
    t.eq(await left(t, other.lot), 3.4, '재고 그대로');

    const short = await written(t, m, { qty: 0.5 });
    t.eq(await autoAs(t, m.worker, short.pr, await unissued(t, short.pr)), [], '잔량 0.5 < 0.8 이면 넣지 않는다');
    t.eq(await left(t, short.lot), 0.5, '재고 그대로');
    t.eq((await unissued(t, short.pr)).length, 1, '알림과 단추가 남는다');
  },
},

{
  id: 'WA-03', expect: '통과',
  name: '잠긴 일차는 넣지 않는다 (생산관리자의 «투입 더하기» 몫)',
  async run(t) {
    const m = await master(t);
    const w = await written(t, m, { op: 'WS-DX2401-06', day: 3, noMaterial: '자재 사용 없음' });
    await t.setActor(m.worker);
    await t.rows(`select complete_process($1)`, [w.pr]);
    await t.rows(`select lock_day($1, 3, $2)`, [w.wo.id, m.worker]);
    await t.setActor(null);
    t.eq(await t.val(`select is_locked($1, 3, $2)`, [w.wo.id, m.worker]), true, '3일차 잠김');
    t.eq(await autoAs(t, m.worker, w.pr, await unissued(t, w.pr)), [], '넣지 않는다');
    t.eq(await left(t, w.lot), 3.4, '재고 그대로');
  },
},

{
  id: 'WA-04', expect: '통과',
  name: '칸 저장이 적은 뒤 다시 읽은 기록서로 넣고, 넣는 길은 단추와 같은 insert 이며, 화면이 넣은 것을 알린다',
  async run(t) {
    const act = src('app/(work)/work/actions.ts');
    const body = act.slice(act.indexOf('export async function saveBrEntry('));
    const fn = body.slice(0, body.indexOf('\n}\n') + 2);
    t.ok(fn.indexOf('insert into br_entry') > 0 && fn.indexOf('autoIssueWritten(') > fn.indexOf('insert into br_entry'),
      '칸을 적은 뒤에 부른다');
    t.ok(fn.includes('const after = await brSheet(db, recordId, docId);')
      && fn.includes('autoIssueWritten(db, me.id, recordId, after?.unissued)'), '적은 뒤 다시 읽은 기록서의 줄로');
    t.ok(fn.includes('autoIssued: auto') && fn.includes('if (autoWo) bump(autoWo)'), '넣은 것을 돌려주고 배치 화면을 새로 그린다');

    const lib = src('lib/auto-issue.ts');
    t.ok(/insert into material_issue \(process_record_id, material_lot_id, qty, issued_by\)\s*values \(\$1,\$2,\$3,\$4\)`, \[recordId, u\.lot_id, qty, actorId\]/.test(lib),
      '단추(issueAsWritten)와 같은 insert - 본인 · 잠금 · 잔량은 DB 도 본다');
    t.ok(!lib.includes('force_material_issue'), '관리자 투입 더하기 길을 타지 않는다');
    t.ok(lib.includes("i.type = 'SOLUTION'") && lib.includes('not wo_is_research('), '원액만 · 연구용 배치 아님');
    t.ok(lib.includes("savepoint auto_issue") && lib.includes('rollback to savepoint auto_issue'),
      'DB 가 막으면 그 줄만 되돌리고 칸 적기는 남긴다');
    t.ok(!/^import [^t]/m.test(lib), '값 import 가 없다 (시험이 바로 부른다)');

    const ui = src('app/(work)/work/[id]/br-sheet.tsx');
    t.ok(ui.includes('sheet.autoIssued && sheet.autoIssued.length > 0') && ui.includes('기록서에 적은 대로 투입했습니다'),
      '넣은 것을 기록서 위에 알린다');
    /* 고치는 자리는 공정 화면의 «넣은 자재» 묶음 - 화면에 있는 이름으로 가리킨다 (전수 감사 U-09) */
    t.ok(ui.includes('«넣은 자재» 에서 그 줄을 눌러 정정합니다'), '틀렸을 때 고치는 길을 함께 알린다');
    t.ok(src('app/(work)/work/[id]/panel/operation-card.tsx').includes('>넣은 자재</h3>'), '그 묶음에 제목이 있다');
  },
},

{
  id: 'WA-05', expect: '통과',
  name: '한 저장에 같은 원액 로트 줄이 둘이면 합쳐 한 줄로 넣고, 합이 잔량을 넘으면 하나도 넣지 않는다 (전수 감사 F-10)',
  async run(t) {
    const m = await master(t);
    const w = await written(t, m);
    const [one] = await unissued(t, w.pr);
    const out = await autoAs(t, m.worker, w.pr, [one, { ...one, text: '0.8 L (2회째)' }]);
    t.eq(out.map((x) => [x.lot_no, x.qty]), [[w.lotNo, 1.6]], '한 줄 · 0.8 + 0.8');
    t.eq(await t.val(`select count(*)::int from material_issue where process_record_id = $1`, [w.pr]), 1, '투입 줄 하나');
    t.eq(await left(t, w.lot), 1.8, '3.4 - 1.6');

    const big = await written(t, m);
    const [b] = await unissued(t, big.pr);
    const none = await autoAs(t, m.worker, big.pr, [{ ...b, qty: 2 }, { ...b, qty: 2 }]);
    t.eq(none, [], '2 + 2 > 3.4 - 한 줄만 들어가 반쪽이 되지 않는다');
    t.eq(await left(t, big.lot), 3.4, '재고 그대로');
  },
},

];
