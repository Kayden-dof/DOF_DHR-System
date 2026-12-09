// =============================================================================
// 77_ship_lots_sql.mjs - 출고 화면의 공용 조회문 LOTS 를 끼워 쓴 세 조회문이 그대로 돈다
// 근거: 사용자 2026-12-09 «출고 화면 접근 에러 나는데?». 0197 (12-01) 이 LOTS 끝 줄에 SQL 줄 주석 `--` 를 달아,
//       LOTS 뒤에 붙는 조건 · 괄호까지 주석이 되었다. «멸균 보고서 생략» 조회문이 syntax error at or near "join"
//       으로 멈춰 화면 전체가 죽었고(운영 React 441), «멸균 보고서 대기» 는 조건 없이 돌았다.
//       화면(page.tsx)은 상수를 export 할 수 없으므로 원본에서 LOTS 를 읽어 화면과 같은 모양으로 붙여 본다.
// =============================================================================

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { masterData as master, newWorkOrder, sterilReport } from '../fixtures.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const LOTS = src('app/(admin)/shipping/ship/page.tsx').match(/const LOTS = `([\s\S]*?)`;/)[1];

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

/* 끼워 쓰는 조각의 마지막 줄에 `--` 가 있으면 뒤에 붙는 글이 주석이 된다 */
function* sources(dir) {
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx)$/.test(e.name)) yield p;
  }
}

export default [

{
  id: 'SHIP-SQL-01', expect: '통과',
  name: '출고 화면 - 출고 가능 · 멸균 보고서 대기 · 생략 조회문이 돌고, LOTS 뒤에 붙인 조건이 살아 있다',
  async run(t) {
    const m = await master(t);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [wo, m.fin, 20]));
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]));
    await sterilReport(t, m, wo);

    const ready = await as(t, m.admin, () => t.rows(
      `select x.id from (
         ${LOTS} and pl.item_id = $1 and lot_ship_left(pl.id) > 0
       ) x order by x.lot_no`, [m.fin]));
    t.ok(ready.some((x) => x.id === lot), '보고서가 적힌 로트는 출고 가능에 나온다');

    const waiting = await as(t, m.admin, () => t.rows(
      `${LOTS} and lot_ship_left(pl.id) = 0 order by pl.expiry_date, pl.lot_no`));
    t.ok(!waiting.some((x) => x.id === lot), '출고할 수 있는 로트는 «멸균 보고서 대기» 에 나오지 않는다 (조건이 주석이 되지 않았다)');

    const skipped = await as(t, m.admin, () => t.rows(
      `select x.*, u.full_name as skipped_by_name
         from (${LOTS} and lot_steril_report(pl.id) is null) x
         join steril_report_skip s on s.product_lot_id = x.id
         join app_user u on u.id = s.skipped_by
        order by s.skipped_at desc`));
    t.ok(!skipped.some((x) => x.id === lot), '«멸균 보고서 생략» 조회문이 문법 오류 없이 돌고, 보고서가 있는 로트는 끼지 않는다');
  },
},

{
  id: 'SHIP-SQL-02', expect: '통과',
  name: '다른 조회문에 끼워 쓰는 SQL 조각은 마지막 줄에 `--` 주석을 두지 않는다',
  async run(t) {
    const bad = [];
    for (const dir of ['app', 'lib']) {
      for (const f of sources(dir)) {
        const s = src(f);
        for (const m of s.matchAll(/const\s+(\w+)\s*=\s*`([\s\S]*?)`/g)) {
          const last = m[2].replace(/\s+$/, '').split('\n').pop();
          if (/\s--\s/.test(last) && s.includes('${' + m[1] + '}')) bad.push(`${f} ${m[1]}`);
        }
      }
    }
    t.eq(bad, [], '끝 줄 주석은 /* */ 로');
  },
},

];
