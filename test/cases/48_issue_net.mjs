// =============================================================================
// 48_issue_net.mjs - 투입 줄 순 투입량 한 곳 · 원가 배분 한 벌 · 단가 없는 로트 (0192)
// 근거: 겹침 · 끊김 점검 D (사용자 2026-11-30 «D 진행»). 운영 B261104-01 염화나트륨 292.2 g 줄을 전량 반납했는데
//       재단 전 자재 원가에 그대로 들어 있었다. 로트 원가는 수량 몫, 형명 원가는 면적 몫으로 따로 나눴다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const OP_ALKALI = 'WS-DX2401-03';
const OP_PACK = 'WS-DX2401-08';

/* 재단 전 시약 두 줄(둘째 줄은 잘못 넣음)과 재단 두 형명. 반납은 그 기록의 작업자가 한다 */
async function setup(t, m, { reagentPrice = 5000, rawPrice = 20000 } = {}) {
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50, unit_price: rawPrice ?? 1 });
  if (rawPrice == null) await t.rows(`update material_lot set unit_price = null where id = $1`, [rawLot]);
  const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });
  const reagentLot = await newMaterialLot(t, m, m.reagent, { qty: 20, unit_price: reagentPrice ?? 1 });
  if (reagentPrice == null) await t.rows(`update material_lot set unit_price = null where id = $1`, [reagentLot]);

  await t.setActor(m.admin);
  const need = Number(await t.val(`select required_qty($1,$2,20,0)`, [m.ops[OP_ALKALI], m.reagent]));
  const pr = await t.val(
    `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
     values ($1,$2,1,current_date,$3) returning id`, [wo.id, m.ops[OP_ALKALI], m.worker]);
  const issue = () => t.val(
    `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
     values ($1,$2,$3,$4) returning id`, [pr, reagentLot, need, m.admin]);
  const first = await issue();
  const second = await issue();
  await t.setActor(null);
  return { wo, rawLot, reagentLot, pr, need, first, second };
}

async function returnLine(t, m, mi, qty, why = '두 번 기록함') {
  await t.setActor(m.worker);
  try { await t.rows(`select return_material_issue($1, $2, $3)`, [mi, qty, why]); }
  finally { await t.setActor(null); }
}

const preCut = async (t, wo) => Number(await t.val(
  `select pre_cut_cost from v_batch_cost where work_order_id = $1`, [wo.id]));

export default [

{
  id: 'NI-01', expect: '확인',
  name: '전량 반납한 투입 줄은 배치 원가 · 추적 계보에서 빠진다',
  async run(t) {
    const m = await master(t);
    const b = await setup(t, m);
    t.eq(await preCut(t, b.wo), b.need * 2 * 5000, '반납 전에는 두 줄 다');

    await returnLine(t, m, b.second, b.need);
    const net = await t.one(
      `select issued_qty::numeric, returned_qty::numeric, net_qty::numeric from v_issue_net where material_issue_id = $1`,
      [b.second]);
    t.eq(Number(net.returned_qty), b.need, '반납량');
    t.eq(Number(net.net_qty), 0, '순 투입 0');
    t.eq(await preCut(t, b.wo), b.need * 5000, '반납한 줄은 원가에서 빠진다');

    const gen = await t.rows(
      `select qty::numeric from v_lot_genealogy where work_order_id = $1 and material_lot_id = $2`,
      [b.wo.id, b.reagentLot]);
    t.eq(gen.length, 1, '전량 반납한 줄은 계보에 나오지 않는다 (편철 표지와 같다)');
    t.eq(Number(gen[0].qty), b.need, '남은 줄은 그 양');
  },
},

{
  id: 'NI-02', expect: '확인',
  name: '배치 공통분은 면적 몫으로 나누고, 형명 원가는 로트 원가의 합이다',
  async run(t) {
    const m = await master(t);
    const b = await setup(t, m);
    await returnLine(t, m, b.second, b.need);

    await t.setActor(m.admin);
    await t.rows(`select complete_process($1)`, [b.pr]);
    const finB = await t.val(`select id from item where code = 'PD10150510'`);
    const lotA = await t.val(`select cut_product_lot($1,$2,24,0)`, [b.wo.id, m.fin]);   // 5x5 = 25 cm2
    const lotB = await t.val(`select cut_product_lot($1,$2,16,0)`, [b.wo.id, finB]);    // 10x15 = 150 cm2
    await t.setActor(null);

    const shared = 20 * 20000 + b.need * 5000;
    const cost = async () => Object.fromEntries((await t.rows(
      `select product_lot_id::text as id, shared_cost::numeric from v_product_lot_cost where work_order_id = $1`,
      [b.wo.id])).map((r) => [r.id, Number(r.shared_cost)]));
    const won = (v) => Math.round(v * 100) / 100;
    const same = async (label) => {
      const r = await t.one(
        `select (select sum(shared_cost + own_cost + shared_conv_cost + own_conv_cost) from v_item_cost where item_id = $1)::numeric as item,
                (select sum(shared_cost + own_cost + shared_conv_cost + own_conv_cost) from v_product_lot_cost where item_id = $1)::numeric as lots`,
        [finB]);
      t.eq(Number(r.item), Number(r.lots), `형명 원가 = 그 형명 로트 원가의 합 (${label})`);
    };

    /* 형명 체계가 꺼져 있으면(12_model_scheme 가 끈 채 끝난다) 넓이를 모른다 - 수량 몫 24 : 16 */
    const on = (await t.rows(`select id from model_scheme where prefix = 'PD' and is_active`)).map((x) => x.id);
    try {
      await t.rows(`update model_scheme set is_active = false where prefix = 'PD'`);
      let rows = await cost();
      t.eq(rows[lotA], won(shared * 24 / 40), '넓이를 모르면 수량 몫');
      await same('수량 몫');

      /* PD 체계를 켜면 넓이 24 x 25 = 600, 16 x 150 = 2400 - 공통분의 1/5 과 4/5 */
      await t.rows(`update model_scheme set is_active = true where prefix = 'PD'`);
      rows = await cost();
      t.eq(rows[lotA], won(shared * 600 / 3000), '5x5 로트는 면적 몫 1/5');
      t.eq(rows[lotB], won(shared * 2400 / 3000), '10x15 로트는 면적 몫 4/5');
      await same('면적 몫');
    } finally {
      await t.rows(`update model_scheme set is_active = (id = any($1::uuid[])) where prefix = 'PD'`, [on]);
    }
  },
},

{
  id: 'NI-03', expect: '확인',
  name: '포장 «수량 불일치» 는 반납을 뺀 양으로 본다',
  async run(t) {
    const m = await master(t);
    const b = await setup(t, m);
    await returnLine(t, m, b.second, b.need);

    await t.setActor(m.admin);
    await t.rows(`select complete_process($1)`, [b.pr]);
    const lot = await t.val(`select cut_product_lot($1,$2,10,0)`, [b.wo.id, m.fin]);
    const pouchLot = await newMaterialLot(t, m, m.pouch, { qty: 100, unit_price: 120 });
    const pr = await t.val(
      `insert into process_record (work_order_id, product_lot_id, operation_id, day_no, work_date, worker_id)
       values ($1,$2,$3,2,current_date,$4) returning id`, [b.wo.id, lot, m.ops[OP_PACK], m.worker]);
    const need = Number(await t.val(
      `select required_qty($1,$2,20,(select qty_produced from product_lot where id = $3))`,
      [m.ops[OP_PACK], m.pouch, lot]));
    await t.rows(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                  values ($1,$2,$3,$4)`, [pr, pouchLot, need, m.admin]);
    const extra = await t.val(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                               values ($1,$2,2,$3) returning id`, [pr, pouchLot, m.admin]);
    await t.setActor(null);

    const pouchFlag = async () => (await t.rows(`select kind, detail from review_flags($1)`, [b.wo.id]))
      .filter((r) => r.kind === '수량 불일치' && r.detail.includes('파우치') && r.detail.includes('기입'));
    t.eq((await pouchFlag()).length, 1, '2개 더 넣으면 수량 불일치');

    await returnLine(t, m, extra, 2, '더 꺼냄');
    const after = await pouchFlag();
    t.eq(after.length, 0, `반납을 빼면 맞다 (${after.map((r) => r.detail).join(' / ')})`);
  },
},

{
  id: 'NI-04', expect: '확인',
  name: '단가 없는 로트가 든 배치를 세고, 전량 반납하면 빠진다',
  async run(t) {
    const m = await master(t);
    const b = await setup(t, m, { reagentPrice: null, rawPrice: null });
    const lots = async () => (await t.rows(
      `select material_lot_id::text as id from v_cost_no_price where work_order_id = $1`, [b.wo.id])).map((r) => r.id).sort();
    t.eq(JSON.stringify(await lots()), JSON.stringify([b.rawLot, b.reagentLot].sort()), '장입 원재료와 투입 로트');

    await returnLine(t, m, b.first, b.need);
    await returnLine(t, m, b.second, b.need);
    t.eq(JSON.stringify(await lots()), JSON.stringify([b.rawLot]), '전량 반납한 로트는 빠진다');
  },
},

];
