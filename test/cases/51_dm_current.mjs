// =============================================================================
// 51_dm_current.mjs - 현행 판 하나 (0196)
// 근거: 겹침 · 끊김 점검 G (사용자 2026-11-30 «G 진행» · 지난 개정 «막기»). 판 상태에 «폐지» 가 없어
//       새 개정이 시행돼도 옛 개정이 ACTIVE 로 남아 둘 다 발행됐고, 자리마다 «현행» 을 따로 골랐다.
// =============================================================================

import { masterData as master, newMaterialLot, reverify } from '../fixtures.mjs';

let seq = 0;

/* 제품 하나(제품 코드 GXn)와 그 대표 완제품. 판은 rev() 로 더한다 */
async function product(t, m) {
  seq += 1;
  const code = `GX${seq}`;
  const item = await t.val(
    `insert into item (code, name, type, purchase_uom, usage_uom, conversion, shelf_life_months)
     values ($1, $2, 'FIN', 'EA', 'EA', 1, 24) returning id`, [`${code}001`, `현행 시험 완제품 ${seq}`]);
  return { code, item };
}

/* 판 하나. days: 시행일이 오늘(서울)에서 며칠 앞인가 */
async function rev(t, m, p, revision, days = 0) {
  await t.setActor(m.admin);
  try {
    const dm = await t.val(
      `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at,
         product_code, sheet_min, sheet_max)
       values ($1, $2, 'ACTIVE', (timezone('Asia/Seoul', now()))::date - $3::int, $4, now(), $5, 1, 30) returning id`,
      [p.item, revision, days, m.admin, p.code]);
    await t.rows(
      `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
       values ($1, 1, $2, '시험 공정', false)`, [dm, `WS-${p.code}-${revision}`]);
    await reverify(t, dm, m.admin);
    return dm;
  } finally {
    await t.setActor(null);
  }
}

async function issue(t, m, dm, revision) {
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
  await t.setActor(m.admin);
  try {
    return await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id,
         sheet_count, issued_by_prod, issued_by_qa)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, $2, $3, 20, $4, $5) returning id`,
      [dm, revision, rawLot, m.admin, m.qa]);
  } finally {
    await t.setActor(null);
  }
}

export default [

{
  id: 'DC-01', expect: '거부',
  name: '새 개정이 시행되면 지난 개정으로는 발행하지 않는다 - 이미 낸 지시는 그대로 (사용자 «막기»)',
  async run(t) {
    const m = await master(t);
    const p = await product(t, m);
    const r0 = await rev(t, m, p, 'Rev.00', 3);
    const before = await issue(t, m, r0, 'Rev.00');
    t.ok(before, '새 개정 전에는 Rev.00 으로 발행된다');

    const r1 = await rev(t, m, p, 'Rev.01', 0);
    t.eq(await t.val(`select dm_current_of($1)::text`, [r0]), r1, '현행은 Rev.01');
    t.eq(await t.val(`select dm_is_current($1)`, [r0]), false, 'Rev.00 은 지난 개정');
    await t.rejects(() => issue(t, m, r0, 'Rev.00'), { message: '지난 개정입니다. 현행 Rev.01' });
    t.ok(await issue(t, m, r1, 'Rev.01'), 'Rev.01 로는 발행된다');
    t.eq(await t.val(`select status::text from work_order where id = $1`, [before]), 'ISSUED', '이미 낸 지시는 그대로');
  },
},

{
  id: 'DC-02', expect: '확인',
  name: '시행일이 같으면 개정 번호가 큰 것이 현행 (Rev.10 > Rev.9) · 시행 전 개정은 현행이 아니다',
  async run(t) {
    const m = await master(t);
    const p = await product(t, m);
    const r9 = await rev(t, m, p, 'Rev.9', 1);
    const r10 = await rev(t, m, p, 'Rev.10', 1);
    const r11 = await rev(t, m, p, 'Rev.11', -5);   // 닷새 뒤 시행
    t.eq(await t.val(`select dm_current_of($1)::text`, [r9]), r10, 'Rev.10 이 현행 (글자 순이면 Rev.9)');
    t.eq(await t.val(`select dm_is_current($1)`, [r11]), false, '시행 전 개정은 현행이 아니다');
    t.eq(await t.val(`select dm_for_item($1)::text`, [p.item]), r10, '형명이 드는 판도 현행');
  },
},

{
  id: 'DC-03', expect: '확인',
  name: '제품 코드가 없는 판은 저마다 따로 - 같은 대표 형명이어도 서로를 지난 개정으로 만들지 않는다',
  async run(t) {
    const m = await master(t);
    t.eq(await t.val(`select product_code from device_master where id = $1`, [m.dm]), null, '시험 기준 판은 제품 코드 없음');
    t.eq(await t.val(`select dm_is_current($1)`, [m.dm]), true, '그 판은 그대로 현행');
  },
},

];
