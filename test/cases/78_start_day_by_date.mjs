// =============================================================================
// 78_start_day_by_date.mjs - 공정 시작은 적은 작업일의 일차로 (0212)
// 근거: 사용자 2026-12-09 «4일차에 붙으면 안될거같긴한데» → «적은 작업일의 일차로»
//       B261201-01: 동결건조를 4일차(12-04)에서 소급 입력해 마감하자 7일차로 갔는데, 화면이 4일차에
//       머문 채 재단(작업일 12-07)을 시작해 4일차에 들어갔다.
//
// 고른 일차에 다른 날 기록이 있으면 그 날짜의 일차 · 날짜 셈으로 맞는 빈 일차 · 마지막 일차 + 걸친
// 날 수로 넣는지, 빈 일차 · 같은 날 · 맞는 자리가 없거나 잠긴 일차면 고른 일차에 남는지 본다.
// =============================================================================

import { masterData as master, newWorkOrder } from '../fixtures.mjs';

async function asUser(t, userId, fn) {
  await t.rows(`select set_config('app.user_id', $1, false)`, [userId ?? '']);
  try {
    return await t.asRole('app_role', fn);
  } finally {
    await t.rows(`select set_config('app.user_id', '', false)`);
  }
}

/* 현장 화면과 같은 길: 작업자가 app_role 로 고른 일차 · 작업일을 넣는다. 들어간 일차를 돌려준다 */
async function start(t, m, wo, { op, daysAgo, day }) {
  return asUser(t, m.worker, () => t.val(
    `insert into process_record (work_order_id, operation_id, day_no, work_date,
       worker_id, no_material_reason, started_at)
     values ($1,$2,$4,current_date - $3::int,$5,'자재 사용 없음', now() - make_interval(days => $3::int))
     returning day_no`, [wo.id, m.ops[op], daysAgo, day, m.worker]));
}

async function prep(t) {
  const m = await master(t);
  const wo = await newWorkOrder(t, m);
  await t.rows(`update work_order set issued_at = now() - interval '10 days' where id = $1`, [wo.id]);
  return { m, wo };
}

export default [

{
  id: 'SD-01', expect: '통과',
  name: 'B261201-01 모양: 3일 전 1일차를 고른 채 1일 전 작업일로 시작 → 3일차 (1 + 걸친 2일)',
  async run(t) {
    const { m, wo } = await prep(t);
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-03', daysAgo: 3, day: 1 }), 1, '1일차');
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-04', daysAgo: 1, day: 1 }), 3, '3일차로 들어간다');
  },
},

{
  id: 'SD-02', expect: '통과',
  name: '그 날짜인 일차가 있으면 그 일차 · 사이 날은 날짜 셈으로 맞는 빈 일차',
  async run(t) {
    const { m, wo } = await prep(t);
    await start(t, m, wo, { op: 'WS-DX2401-03', daysAgo: 5, day: 1 });
    /* 빈 4일차를 골라 2일 전으로 (건너뛰어 연 일차) - 빈 일차는 그대로 */
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-04', daysAgo: 2, day: 4 }), 4, '빈 4일차는 그대로');
    /* 1일차를 고른 채 2일 전 → 그 날짜인 4일차 */
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-05', daysAgo: 2, day: 1 }), 4, '그 날짜의 4일차');
    /* 4일차를 고른 채 4일 전 → 1일차 + 1 = 2일차 (4일차 앞이라 자리가 있다) */
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-06', daysAgo: 4, day: 4 }), 2, '사이 날 2일차');
  },
},

{
  id: 'SD-03', expect: '통과',
  name: '같은 날 · 빈 일차는 고른 대로 · 맞는 자리가 없으면 고른 일차에 남는다 (막지 않는다)',
  async run(t) {
    const { m, wo } = await prep(t);
    await start(t, m, wo, { op: 'WS-DX2401-03', daysAgo: 3, day: 1 });
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-04', daysAgo: 3, day: 1 }), 1, '같은 날은 그 일차');
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-05', daysAgo: 1, day: 2 }), 2, '빈 2일차는 그대로');
    /* 2일차(1일 전)를 고른 채 2일 전 → 1 + 1 = 2 인데 2일차는 다른 날이다. 자리가 없어 남는다 */
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-06', daysAgo: 2, day: 2 }), 2, '자리가 없으면 고른 일차');
  },
},

{
  id: 'SD-04', expect: '통과',
  name: '갈 일차가 이미 마감(인쇄)됐으면 옮기지 않는다 - 고른 일차에 남는다',
  async run(t) {
    const { m, wo } = await prep(t);
    await start(t, m, wo, { op: 'WS-DX2401-03', daysAgo: 3, day: 1 });
    await start(t, m, wo, { op: 'WS-DX2401-04', daysAgo: 1, day: 3 });
    /* 3일차를 마감하고 잠근다 - 마감 안 한 공정이 있으면 잠그지 못한다 */
    const d3 = await t.val(`select id from process_record where work_order_id = $1 and day_no = 3`, [wo.id]);
    await asUser(t, m.worker, () => t.rows(`select complete_process_at($1, now() - interval '1 day')`, [d3]));
    await asUser(t, m.worker, () => t.rows(`select lock_day($1, 3, $2)`, [wo.id, m.worker]));
    t.eq(await start(t, m, wo, { op: 'WS-DX2401-05', daysAgo: 1, day: 1 }), 1, '잠긴 3일차로 가지 않는다');
  },
},

];
