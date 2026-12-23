/* ---------------------------------------------------------------------------
   오늘 조치할 일 읽기. 서버만 부른다.

   기한이 며칠 안이거나 지난 것을 한 줄에 모은다 (사용자 2026-12-21 · Maison «오늘 조치할 일»).
   새 표를 만들지 않고 이미 있는 기한을 읽는다 - 설비 유효일 · 자재 유효기한 · 발주 입고 예정일 ·
   수주 출고 마감일 · 요청의 완료예정일(지시마다) · 지시가 아직 없는 배치 계획의 시작일. 누르면 그 줄이 있는 화면으로 간다.

   현황의 판과 아침 알림(2026-12-23)이 같은 질의를 쓴다. 두 곳이 다른 잣대면 알림에 뜬 일이
   현황에는 없는 일이 생긴다.
--------------------------------------------------------------------------- */
import type { Db } from './db';
import type { SessionUser } from './session';
import type { TodoRow } from './todo';
import { canOpen } from './access';

export const TODO_SQL = `with t as (select (timezone('Asia/Seoul', now()))::date as d)
       select kind, title, sub, days_left, href from (
         /* 설비 - 검교정 대상만, 기록이 없으면 맨 위 (설비 화면 «기한» 과 같은 잣대) */
         select 'EQ' as kind, s.code as title, s.name as sub,
                (s.valid_until - t.d) as days_left, '/equipment?f=due' as href
           from v_equipment_status s, t
          where s.is_active
            and not exists (select 1 from equipment e where e.id = s.id and e.check_cycle = 'NONE')
            and (s.valid_until is null or s.valid_until <= t.d + $1::int)
         union all
         /* 쓸 수 있는 자재 로트의 유효기한 */
         select 'LOT', ml.lot_no, i.name, (ml.expiry_date - t.d), '/trace/material/' || ml.id
           from material_lot ml join item i on i.id = ml.item_id, t
          where ml.status = 'AVAILABLE' and ml.expiry_date is not null
            and ml.expiry_date <= t.d + $1::int
         union all
         /* 다 들어오지 않은 발주의 입고 예정일 - 일부만 들어온 것도 발주중이다 (사용자 2026-12-23 «넣어야지 그것도») */
         select 'PO', po.po_no, concat(i.name, ' · 입고 예정일 ', po.expected_at::text),
                (po.expected_at - t.d), '/material/orders?q=' || po.po_no
           from purchase_order po join item i on i.id = po.item_id, t
          where po.status = 'ORDERED' and po.expected_at is not null
            and po.expected_at <= t.d + $1::int
         union all
         /* 출고할 수주의 출고 마감일 (0173) */
         select 'SO', o.customer_po_no, c.name, (o.ship_by - t.d), '/shipping/orders?q=' || o.customer_po_no
           from sales_order o join customer c on c.id = o.customer_id, t
          where so_status(o.id) in ('OPEN','PARTIAL') and o.ship_by is not null
            and o.ship_by <= t.d + $1::int
         union all
         /* 열린 요청에 이은 지시의 완료예정일 - 지시가 끝났거나 취소되면 뺀다 */
         select 'REQ', r.request_no, concat(wo.batch_no, ' · 완료예정일 ', x.complete_by::text), (x.complete_by - t.d), '/production/requests/' || r.id
           from request_ledger_wo x
           join request_ledger r on r.id = x.request_id
           join work_order wo on wo.id = x.work_order_id, t
          where x.unlinked_at is null and r.status = 'OPEN'
            and wo.status not in ('DONE','CANCELLED')
            and x.complete_by is not null and x.complete_by <= t.d + $1::int
         union all
         /* 시작일이 다가왔는데 지시를 아직 안 낸 배치 계획 (지난 지 7일 넘은 것은 묵은 계획으로 본다) */
         select 'PLAN', bp.label, i.name, (bp.start_on - t.d), '/production/plan'
           from batch_plan bp
           join device_master dm on dm.id = bp.device_master_id
           join item i on i.id = dm.item_id, t
          where bp.work_order_id is null
            and bp.start_on between t.d - 7 and t.d + $1::int
       ) x
       order by days_left nulls first, kind, title
       limit $2`;

export function todoRows(db: Db, days: number, limit: number): Promise<TodoRow[]> {
  return db.rows<TodoRow>(TODO_SQL, [days, limit]);
}

const TODO_SCREEN: Record<string, string> = {
  EQ: '/equipment', LOT: '/trace', PO: '/material/orders', SO: '/shipping/orders', REQ: '/production/requests', PLAN: '/production/plan',
};

/** 그 사람이 열 수 있는 화면의 일만 */
export function openTodos(rows: TodoRow[], user: Pick<SessionUser, 'seat' | 'screens'>): TodoRow[] {
  return rows.filter((t) => canOpen(TODO_SCREEN[t.kind] ?? t.href, user.seat, user.screens));
}
