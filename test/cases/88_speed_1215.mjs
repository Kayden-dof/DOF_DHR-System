/*
 * 전수 감사 4순위 - 속도 (2026-12-15 · 사용자 «권고대로 진행»)
 *
 * 값은 그대로이고 덜 셀 뿐이다. 그래서 새 정의를 앞 정의와 줄마다 견준다.
 * 앞 정의는 이관 파일에서 그대로 읽어 온다 - 손으로 옮겨 적지 않는다.
 *   PF-01 v_br_time (C-03 · 0219) - 0181 정의와 같은 줄, 거름이 받아 줄 값을 버리지 않는다
 *   PF-02 v_batch_cost (C-02 · 0219) - 0205 정의와 같은 값
 *   PF-03 설비 목록 질의 (C-01) - 설비마다 다시 세던 값과 같다
 * 이 파일 혼자 돌면 자기 자료로, 전체로 돌면 앞 시험들이 남긴 자료까지 견준다.
 */
import { readFileSync } from 'node:fs';
import { masterData as master, newWorkOrder, newMaterialLot } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

/** 이관 파일에 적힌 뷰 정의의 몸 (create or replace view ... as 뒤부터 첫 ; 앞까지) */
function viewBody(file, name) {
  const s = src(`db/migrations/${file}`);
  const head = `create or replace view ${name} as`;
  const at = s.indexOf(head);
  if (at < 0) throw new Error(`${file} 에 ${name} 정의가 없다`);
  return s.slice(at + head.length, s.indexOf(';', at));
}

/** 두 질의의 줄 차이 (양쪽으로 except all) */
const diff = (t, a, b) => t.val(
  `with a as (${a}), b as (${b})
   select ((select count(*) from (select * from a except all select * from b) x)
         + (select count(*) from (select * from b except all select * from a) y))::int`);

let PR = null;      // PF-01 이 만든 기록 - PF-02 · PF-03 이 이어 쓴다
let EQ = null;

export default [

{
  id: 'PF-01', expect: '확인',
  name: '시각 칸 뷰는 앞 정의(0181)와 같은 줄을 낸다 - 앞거름이 받아 줄 칸을 버리지 않는다 (C-03 · 0219)',
  async run(t) {
    /* 1. 거름은 두 풀이 함수의 필요조건이다 - 걸러진 값은 함수도 null */
    const samples = ['08:54~10:05', '11/07 08:54~11/10 08:05', '추가 충진 O, X|10:27~10:38', ' 9:05 ~ 22:10 ',
      '23:00~01:30', '25:00~26:00', '12:3~13:00', 'abc 10:00~11:00', '10:00', '~10:00', '30', ' 2.5 ', '0.25',
      '1,5', '30분', 'O', '적합', '-', ''];
    t.eq(await t.val(
      `select count(*)::int from unnest($1::text[]) s
        where not (s ~ '\\d:\\d\\d\\s*~') and br_time_hours(s, current_date) is not null`, [samples]), 0,
      '«시:분 ~» 가 아닌 값은 시각 풀이도 null');
    t.eq(await t.val(
      `select count(*)::int from unnest($1::text[]) s, unnest(array['min', 'h']) u
        where not (s ~ '^\\s*\\d+(\\.\\d+)?\\s*$') and br_duration_hours(s, u) is not null`, [samples]), 0,
      '숫자가 아닌 값은 걸린 시간 풀이도 null');

    /* 2. 자기 자료 - 시각 · 날짜 붙은 시각 · 보기 딸린 시각 · 분 · 시간 · rpm · 글 · 틀린 시각 */
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const form = { page: { w: 842, h: 595 }, pages: [{ texts: [], tables: [{ rows: [
      { cells: [{ c: 0, t: '처리' }, { c: 1, t: '처리 시간' }, { c: 2, t: '30 ~ 35 분' }, { c: 3 }] },
      { cells: [{ c: 0 }, { c: 1, t: '진탕속도' }, { c: 2, t: '60 ~70 rpm' }, { c: 3 }] },
      { cells: [{ c: 0 }, { c: 1, t: '건조 시간' }, { c: 2, t: '48 ~ 72 h' }, { c: 3, t: '시간' }] },
    ] }] }] };
    const today = await t.val(`select (timezone('Asia/Seoul', now()))::date::text`);
    await t.setActor(m.admin);
    try {
      const d = await t.val(
        `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
         values ('PF-TEST', 'WS-DX2401-01', 'BR', 'F706-PF-01', '속도 시험 기록서', 'Rev.00', $1, $2::jsonb)
         returning id`, [m.admin, JSON.stringify(form)]);
      PR = await t.val(
        `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at, ended_at)
         values ($1, $2, 1, $4::date, $3, now() - interval '30 days', now() - interval '40 days') returning id`,
        [wo.id, m.ops['WS-DX2401-01'], m.worker, today]);
      const cells = [
        ['p0t0r0c3', '30'], ['p0t0r1c3', '65'], ['p0t0r2c3', '50'],
        ['p0t1r0c0', '08:54~10:05'], ['p0t1r0c1', '11/07 08:54~11/10 08:05'],
        ['p0t1r0c2', '추가 충진 O, X|10:27~10:38'], ['p0t1r0c3', '23:00~01:30'], ['p0t1r0c4', '25:00~26:00'],
        ['p0t1r0c5', '12:3~13:00'], ['p0t1r0c6', '적합'], ['p0t1r0c7', '2.5'],
      ];
      for (const [f, v] of cells) {
        await t.rows(`insert into br_entry (process_record_id, doc_id, field, value, entered_by) values ($1,$2,$3,$4,$5)`,
          [PR, d, f, v, m.admin]);
      }
      await t.rows(
        `insert into equipment (code, name, purchase_price, useful_life_months, salvage_value, monthly_hours)
         values ('PF-EQ-1', '속도 시험 설비', 9600000, 60, 0, 160)`);
      EQ = await t.val(`select id from equipment where code = 'PF-EQ-1'`);
      await t.rows(`insert into br_time_equipment (process_record_id, doc_id, field, equipment_ids, set_by)
                    values ($1,$2,'p0t1r0c0', array[$3::uuid], $4), ($1,$2,'p0t0r0c3', array[$3::uuid], $4)`,
        [PR, d, EQ, m.admin]);
    } finally {
      await t.setActor(null);
    }

    const got = await t.rows(`select field, hours::float8 as h, kind from v_br_time where process_record_id = $1 order by field`, [PR]);
    t.eq(got.map((r) => `${r.field}:${r.h}:${r.kind}`).join(' '),
      'p0t0r0c3:0.5:duration p0t0r2c3:50:duration p0t1r0c0:1.1833:range p0t1r0c1:71.1833:range '
      + 'p0t1r0c2:0.1833:range p0t1r0c3:2.5:range',
      '분 · 시간 칸, 시각 · 날짜 붙은 시각 · 보기 딸린 시각 · 밤 넘긴 시각 - rpm · 틀린 시각 · 글 · 단위 없는 숫자는 빠진다');

    const old = viewBody('0181_duration_cells.sql', 'v_br_time');
    t.eq(await diff(t, old, 'select * from v_br_time'), 0, '앞 정의와 줄마다 같다 (이 DB 의 시각 칸 전부)');
  },
},

{
  id: 'PF-02', expect: '확인',
  name: '배치 원가 뷰는 앞 정의(0205)와 배치마다 같은 값을 낸다 (C-02 · 0219)',
  async run(t) {
    const m = await master(t);
    /* 재고 조정 소모 하나 (공정 소모) - 재단 전 자재 셈의 세 번째 갈래 */
    if (PR) {
      const wo = await t.val(`select work_order_id from process_record where id = $1`, [PR]);
      const lot = await newMaterialLot(t, m, m.reagent, { qty: 10 });
      await t.setActor(m.admin);
      try {
        await t.rows(
          `insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
           values ($1, 'ADJUSTMENT', -2, $2, '공정 소모', '속도 시험', $3)`, [lot, wo, m.admin]);
      } finally {
        await t.setActor(null);
      }
    }
    const n = await t.val(`select count(*)::int from v_batch_cost where pre_cut_labour > 0 or pre_cut_cost > 0`);
    t.ok(n > 0, `값이 있는 배치가 있다 (${n})`);
    const old = viewBody('0205_cost_needs_price.sql', 'v_batch_cost');
    t.eq(await diff(t, old, 'select * from v_batch_cost'), 0, '앞 정의와 배치마다 같다 (이 DB 의 배치 전부)');
    t.eq(await t.val(`select count(*)::int from v_batch_cost`), await t.val(`select count(*)::int from work_order`),
      '지시마다 한 줄');
  },
},

{
  id: 'PF-03', expect: '확인',
  name: '설비 목록은 가동시간 · 사용 횟수를 한 번씩 세어 잇는다 - 설비마다 다시 세던 값과 같다 (C-01)',
  async run(t) {
    const page = src('app/(admin)/equipment/page.tsx');
    t.ok(!page.includes('where h.equipment_id = e.id'), '설비 줄마다 시각 뷰를 다시 세지 않는다');
    const at = page.indexOf('equipment: await db.rows<EquipRow>(');
    const open = page.indexOf('`', at);
    const sql = page.slice(open + 1, page.indexOf('`', open + 1));
    t.ok(!sql.includes('${'), '질의에 끼워 넣는 값이 없다');

    const month = `date_trunc('month', timezone('Asia/Seoul', now()))::date`;
    const bad = await t.val(
      `with q as (${sql})
       select count(*)::int from q join equipment e on e.id = q.id
        where q.rec_month_hours is distinct from (select round(sum(h.hours), 1) from v_equipment_hours h
                                                   where h.equipment_id = e.id and h.month = ${month})
           or q.rec_avg_hours is distinct from (select round(avg(h.hours), 1) from v_equipment_hours h
                                                 where h.equipment_id = e.id
                                                   and h.month >= (${month} - interval '3 months')::date
                                                   and h.month < ${month})
           or q.used is distinct from (select count(*)::int from v_process_equipment ve where ve.equipment_id = e.id)
           or q.uses is distinct from (select count(distinct u.process_record_id)::int from v_equipment_use u
                                        where u.equipment_id = e.id)`);
    t.eq(bad, 0, '설비마다 다시 센 값과 같다');
    t.eq(await t.val(`with q as (${sql}) select count(*)::int from q`), await t.val(`select count(*)::int from equipment`),
      '설비마다 한 줄');
    if (EQ) {
      const r = await t.one(`with q as (${sql}) select rec_month_hours::float8 as h, uses from q where id = $1`, [EQ]);
      t.eq([r.h, r.uses], [1.7, 1], '이 달 가동시간 (1.1833 + 0.5 → 1.7) · 사용 1회');
    }
  },
},

];
