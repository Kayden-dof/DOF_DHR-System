/* ---------------------------------------------------------------------------
   적으면 바로 투입 (사용자 2026-12-03 «넣고 자동으로도»)

   12-02 세척 기록서에 20X PBS 관리번호와 «0.8 L, 1개» 를 적었는데 «기록서대로 투입» 단추가 배포되기 전이라
   투입이 없었고 재고가 그대로였다. 칸을 적은 뒤 다시 읽은 기록서에서 그 단추가 내놓을 줄(lib/br-sheet
   unissuedOf 가 양을 읽은 줄)을 그 자리에서 넣는다. 다만 이럴 때만:
     - 원액(SOLUTION · 사내에서 만든 20X PBS 같은 용액). 구성표 자재는 공정 투입 칸으로 따로 넣는다.
     - 적은 사람이 그 기록의 작업자이고 일차가 잠기지 않았다 (관리자 정정 · 잠긴 일차는 넣지 않는다).
     - 연구용 배치가 아니다.
     - 로트가 쓸 수 있고(AVAILABLE · 기한 안) 잔량이 그 양 이상이다.
   어긋나면 넣지 않고 알림과 단추가 그대로 남는다. 넣다가 DB 가 막아도 그 줄만 되돌리고(savepoint)
   칸 적기는 남긴다. 넣는 길은 단추(issueAsWritten)와 같은 insert 다.
   넣은 뒤 양 칸을 고쳐도 투입은 따라가지 않는다 - «자재 기록» 의 투입 줄에서 정정한다.
   같은 로트 줄이 여럿이면 합쳐 한 줄로 넣는다 (전수 감사 F-10).

   트랜잭션 안(withActor)에서 불러야 한다. 시험이 바로 부르도록 값 import 가 없는 모듈로 둔다.
--------------------------------------------------------------------------- */
import type { Db } from './db';
import type { BrSheet } from './br-sheet';

type Written = NonNullable<BrSheet['unissued']>[number];
type Issued = NonNullable<BrSheet['autoIssued']>[number];

export async function autoIssueWritten(
  db: Db, actorId: string, recordId: string, unissued: Written[] | null | undefined,
): Promise<Issued[]> {
  /*
   * 같은 로트 줄은 먼저 합친다 (전수 감사 F-10). 한 기록서 두 칸에 같은 관리번호를 적으면 줄이 둘 오는데, 따로
   * 넣으면 잔량을 줄마다 따로 견주어 합이 넘쳐도 첫 줄은 들어가 반쪽 투입이 남는다. 합친 양으로 한 번 견준다.
   */
  const merged = new Map<string, Written>();
  for (const u of unissued ?? []) {
    if (!((u.qty ?? 0) > 0)) continue;
    const had = merged.get(u.lot_id);
    merged.set(u.lot_id, had
      ? { ...had, qty: Math.round(((had.qty ?? 0) + (u.qty ?? 0)) * 1e6) / 1e6,
          text: [had.text, u.text].filter(Boolean).join(' · ') }
      : u);
  }
  const want = [...merged.values()];
  if (!want.length) return [];
  const ok = await db.rows<{ id: string; left: string }>(
    `select ml.id::text as id, ml.qty_available::text as left
       from process_record pr
       join material_lot ml on ml.id = any($2::uuid[])
       join item i on i.id = ml.item_id
      where pr.id = $1 and pr.worker_id = $3::uuid
        and i.type = 'SOLUTION'
        and not is_locked(pr.work_order_id, pr.day_no, pr.worker_id)
        and not wo_is_research(pr.work_order_id)
        and ml.status = 'AVAILABLE'
        and (ml.expiry_date is null or ml.expiry_date >= (now() at time zone 'Asia/Seoul')::date)
        /*
         * 그 기록에 같은 품목 투입이 남아 있으면 넣지 않는다 - 지난 목록으로 불려도 두 번 넣지 않게. 남은 양은
         * 반납을 뺀 순량으로 본다(v_issue_net · 연결 감사 1-13): L1 을 다 되돌리고 L2 를 적으면 L2 를 넣는다.
         * 다만 그 로트를 한 번이라도 넣은 적이 있으면(되돌렸더라도) 사람이 손댄 것이라 다시 넣지 않는다.
         */
        and not exists (select 1 from material_issue mi
                          join v_issue_net n on n.material_issue_id = mi.id
                          join material_lot m2 on m2.id = mi.material_lot_id
                         where mi.process_record_id = pr.id and m2.item_id = ml.item_id and n.net_qty > 0)
        and not exists (select 1 from material_issue mi
                         where mi.process_record_id = pr.id and mi.material_lot_id = ml.id)`,
    [recordId, want.map((u) => u.lot_id), actorId]);
  const out: Issued[] = [];
  for (const u of want) {
    const qty = u.qty as number;
    const lot = ok.find((x) => x.id === u.lot_id);
    if (!lot || Number(lot.left) < qty) continue;
    await db.rows('savepoint auto_issue');
    try {
      /* 감사추적에 그 양이 어느 칸 글에서 왔는지 남긴다 (단추와 같은 말에 «적으면 바로») */
      await db.rows(`select set_config('app.change_reason', $1, true)`,
        [`기록서대로 투입 (적으면 바로) · ${u.item_name} ${u.lot_no} «${u.text ?? ''}»`]);
      await db.rows(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
         values ($1,$2,$3,$4)`, [recordId, u.lot_id, qty, actorId]);
      await db.rows('release savepoint auto_issue');
      out.push({ lot_no: u.lot_no, item_name: u.item_name, uom: u.uom, qty, text: u.text });
    } catch {
      await db.rows('rollback to savepoint auto_issue');
    }
  }
  return out;
}
