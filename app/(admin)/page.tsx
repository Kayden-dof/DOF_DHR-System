import Link from 'next/link';
import { requireUser, hasRole, blocksScreen } from '@/lib/session';
import { canOpen } from '@/lib/access';
import Denied from '@/components/denied';
import { withUser } from '@/lib/db';
import { openBatches, pendingDays } from '@/lib/production-db';
import { getBrand, EXPIRY_WARN_SQL } from '@/lib/brand';
import { fmtDate, num, chem } from '@/lib/fmt';
import {
  NUMBERING_TARGETS, M1_CRITICAL_TARGETS, WO_STATUS_LABEL, PL_STATUS_LABEL,
} from '@/lib/forms';
import { Panel, Empty, Tag, Progress } from '@/components/ui';
import { PageShell, StatStrip, type StatItem } from '@/components/shell';
import { statRows, mono } from '@/components/stat-rows';
import { Table, Th, Td, IdCell, TwoLine, ActionTh, RowLink } from '@/components/table';
import AuditTable from '@/components/audit-table';
import { withRefs } from '@/lib/audit-refs';
import { type AuditEntry } from './trace/audit/entry';
import BoardEdit from '@/components/board-edit';
import { normalizeBoard, type PanelId, type StatKey } from '@/lib/ui-pref';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '현황' };

/* ---------------------------------------------------------------------------
   관리자 현황

   지금 손을 대야 할 것만 위로 올린다. 숫자 나열이 아니라 "무엇이 막혀 있는가"와
   "무엇이 진행 중인가"를 먼저 보여 준다.

   판정성 문구를 쓰지 않는다 (§10). 이상이 없으면 아무것도 표시하지 않는다.
--------------------------------------------------------------------------- */

interface Counts {
  wo_open: number; wo_issued: number;
  lots_await_release: number;
  reorder: number; expiring: number; expired: number;
  eq_due: number; eq_gone: number;
  open_records: number; unprinted_days: number;
  so_open: number; so_late: number;
}

interface Lists {
  wo_open:        { batch_no: string; item_name: string; status: string; research: boolean }[];
  open_records:   { batch_no: string; op_name: string; worker: string; day_no: number }[];
  unprinted_days: { batch_no: string; worker: string; day_no: number }[];
  await_release:  { lot_no: string; item_name: string; status: string }[];
  expiring:       { lot_no: string; item_name: string; status: string; days_left: number | null }[];
  reorder:        { code: string; name: string; on_hand: string; min_stock: string }[];
  eq_due:         { code: string; name: string; valid_until: string | null; days_left: number | null }[];
  so_open:        { customer_po_no: string; left_qty: number; days_left: number | null }[];
}

/*
 * 오늘 조치할 일 (사용자 2026-12-21 · Maison «오늘 조치할 일»). 기한이 14일 안이거나 지난 것을
 * 한 줄에 모은다. 새 표를 만들지 않고 이미 있는 기한을 읽는다 - 설비 유효일 · 자재 유효기한 ·
 * 수주 출고 마감일 · 요청의 완료예정일(지시마다) · 지시가 아직 없는 배치 계획의 시작일.
 * 누르면 그 줄이 있는 화면으로 간다.
 */
const TODO_DAYS = 14;
const TODO_KIND: Record<string, string> = {
  EQ: '설비', LOT: '자재', SO: '수주', REQ: '요청', PLAN: '배치 계획',
};
interface TodoRow { kind: string; title: string; sub: string | null; days_left: number | null; href: string }

export default async function Dashboard() {
  const user = await requireUser();
  /* 경영열람은 경영 현황으로 보낸다 (사용자 결정 2026-11-27 · lib/access.ts) */
  if (blocksScreen(user, '/')) return <Denied what="현황" need="생산관리자 또는 시스템관리자" />;
  const admin = hasRole(user, 'SYS_ADMIN', 'VIEWER');

  const d = await withUser(user, async (db) => ({
    /* 계정에 저장한 현황 배치 (0228). 없으면 기본 */
    board: await db.val<unknown>(
      `select board from user_ui_pref where user_id = $1`, [user.id]),
    todo: await db.rows<TodoRow>(
      `with t as (select (timezone('Asia/Seoul', now()))::date as d)
       select kind, title, sub, days_left, href from (
         /* 설비 - 검교정 대상만, 기록이 없으면 맨 위 (설비 화면 «기한» 과 같은 잣대) */
         select 'EQ' as kind, s.code as title, s.name as sub,
                (s.valid_until - t.d) as days_left, '/equipment?f=due' as href
           from v_equipment_status s, t
          where s.is_active
            and not exists (select 1 from equipment e where e.id = s.id and e.check_cycle = 'NONE')
            and (s.valid_until is null or s.valid_until <= t.d + ${TODO_DAYS})
         union all
         /* 쓸 수 있는 자재 로트의 유효기한 */
         select 'LOT', ml.lot_no, i.name, (ml.expiry_date - t.d), '/trace/material/' || ml.id
           from material_lot ml join item i on i.id = ml.item_id, t
          where ml.status = 'AVAILABLE' and ml.expiry_date is not null
            and ml.expiry_date <= t.d + ${TODO_DAYS}
         union all
         /* 출고할 수주의 출고 마감일 (0173) */
         select 'SO', o.customer_po_no, c.name, (o.ship_by - t.d), '/shipping/orders?q=' || o.customer_po_no
           from sales_order o join customer c on c.id = o.customer_id, t
          where so_status(o.id) in ('OPEN','PARTIAL') and o.ship_by is not null
            and o.ship_by <= t.d + ${TODO_DAYS}
         union all
         /* 열린 요청에 이은 지시의 완료예정일 - 지시가 끝났거나 취소되면 뺀다 */
         select 'REQ', r.request_no, concat(wo.batch_no, ' · 완료예정일 ', x.complete_by::text), (x.complete_by - t.d), '/production/requests/' || r.id
           from request_ledger_wo x
           join request_ledger r on r.id = x.request_id
           join work_order wo on wo.id = x.work_order_id, t
          where x.unlinked_at is null and r.status = 'OPEN'
            and wo.status not in ('DONE','CANCELLED')
            and x.complete_by is not null and x.complete_by <= t.d + ${TODO_DAYS}
         union all
         /* 시작일이 다가왔는데 지시를 아직 안 낸 배치 계획 (지난 지 7일 넘은 것은 묵은 계획으로 본다) */
         select 'PLAN', bp.label, i.name, (bp.start_on - t.d), '/production/plan'
           from batch_plan bp
           join device_master dm on dm.id = bp.device_master_id
           join item i on i.id = dm.item_id, t
          where bp.work_order_id is null
            and bp.start_on between t.d - 7 and t.d + ${TODO_DAYS}
       ) x
       order by days_left nulls first, kind, title
       limit 30`),
    c: await db.one<Counts>(
      `select
        (select count(*)::int from work_order
          where status in ('ISSUED','IN_PROCESS','CUT'))                    as wo_open,
        (select count(*)::int from work_order where status = 'ISSUED')      as wo_issued,
        /* 출고 대기 - 지금 출고할 수 있는 수량이 남은 로트. 출고 화면과 같은 셈 (lot_ship_left · 0180 - 상태 · 멸균 보고서 · 멸균 수량) */
        (select count(*)::int from product_lot
          where lot_ship_left(id) > 0)                                      as lots_await_release,
        (select count(*)::int from v_reorder_alert)                         as reorder,
        (select count(*)::int from material_lot
          where status = 'AVAILABLE' and expiry_date is not null
            and expiry_date < (timezone('Asia/Seoul', now()))::date + ${EXPIRY_WARN_SQL})   as expiring,
        (select count(*)::int from material_lot where status = 'EXPIRED')   as expired,
        /* 검교정 대상이 아닌 설비는 세지 않는다 (0126 · 설비 화면 숫자와 같은 셈) */
        (select count(*)::int from v_equipment_status s
          where is_active
            and not exists (select 1 from equipment e
                             where e.id = s.id and e.check_cycle = 'NONE')
            and (valid_until is null
                 or valid_until < (timezone('Asia/Seoul', now()))::date + ${EXPIRY_WARN_SQL})) as eq_due,
        (select count(*)::int from v_equipment_status s
          where is_active
            and not exists (select 1 from equipment e
                             where e.id = s.id and e.check_cycle = 'NONE')
            and (valid_until is null
                 or valid_until < (timezone('Asia/Seoul', now()))::date))      as eq_gone,
        /* 취소한 배치의 기록은 세지 않는다 - 그 배치 화면의 «남은 일» 이 비는 것과 같은 규칙 (연결 감사 3-11) */
        (select count(*)::int from process_record pr join work_order wo on wo.id = pr.work_order_id
          where pr.ended_at is null and wo.status <> 'CANCELLED')           as open_records,
        (select count(*)::int from (
           select pr.work_order_id, pr.day_no, pr.worker_id
             from process_record pr join work_order wo on wo.id = pr.work_order_id
            where wo.status <> 'CANCELLED'
            group by 1,2,3
           having not exists (select 1 from day_lock dl
                               where dl.work_order_id = pr.work_order_id
                                 and dl.day_no = pr.day_no
                                 and dl.worker_id = pr.worker_id)) s)       as unprinted_days,
        /*
         * 출고할 수주 (사용자 2026-11-26 «현황에 하나 더»). 수주 화면의 «진행 중인 주문» 과 같은 잣대 -
         * 접수 · 일부 출고 (so_status). 줄이 아니라 주문서를 센다. 받는 화면이 주문서 카드로 보이기 때문
         */
        (select count(*)::int from sales_order o
          where so_status(o.id) in ('OPEN','PARTIAL'))                      as so_open,
        /* 남은 날은 출고 마감일로만 센다 - 납품요청일은 고객 발주서의 값이다 (0173 · 사용자 «7일 지남이 왜») */
        (select count(*)::int from sales_order o
          where so_status(o.id) in ('OPEN','PARTIAL')
            and o.ship_by < (timezone('Asia/Seoul', now()))::date)          as so_late`),
    covered: await db.rows<{ target: string }>(
      `select distinct target::text as target from numbering_rule
        where is_active and item_id is null`),
    ready: await db.val<number>(
      `select count(*)::int from device_master where verified_at is not null`),
    batches: await openBatches(db, 6),
    expiring: await db.rows<{
      id: string; lot_no: string; item_name: string; expiry_date: string;
      qty: string; days_left: number;
    }>(
      `select ml.id, ml.lot_no, i.name as item_name, ml.expiry_date::text as expiry_date,
              ml.qty_available as qty,
              (ml.expiry_date - (timezone('Asia/Seoul', now()))::date) as days_left
         from material_lot ml join item i on i.id = ml.item_id
        where ml.status = 'AVAILABLE' and ml.expiry_date is not null
          and ml.expiry_date < (timezone('Asia/Seoul', now()))::date + ${EXPIRY_WARN_SQL}
        order by ml.expiry_date limit 6`),
    /*
     * 마감하지 않은 일차. "미마감 일차" 숫자를 눌러 갈 곳이 없었다. 숫자만
     * 띄워 놓고 그 숫자가 무엇으로 이루어졌는지 볼 자리를 주지 않으면 그
     * 숫자는 아무 일도 시키지 못한다.
     *
     * 묶음 키가 (지시서, 일차, 작업자)다. 같은 날 두 사람이 작업하면 기록지가
     * 두 장 나오고 각자 자기 것만 마감한다 (§4.9).
     */
    pending: await pendingDays(db, 7),
    /*
     * 띠의 숫자에 든 항목. 숫자 옆에 뜻풀이가 아니라 그 숫자를 이루는 것이
     * 나와야 한다 (사용자 지시). 일곱 칸을 각각 조회하면 왕복이 일곱 번이라
     * 한 번에 받는다.
     *
     * 아홉 줄까지만 받는다. 여덟 줄을 띄우고 남은 수를 적는데, 남은 수는
     * 위에서 이미 센 값을 쓴다 - 잘라 온 배열의 길이로 세면 잘린 것을 전부인
     * 줄 안다.
     */
    lists: await db.one<Lists>(
      `select
        (select coalesce(json_agg(x), '[]'::json) from (
           select wo.batch_no, i.name as item_name, wo.status::text as status,
                  wo_is_research(wo.id) as research
             from work_order wo
             join device_master dm on dm.id = wo.device_master_id
             join item i on i.id = dm.item_id
            where wo.status in ('ISSUED','IN_PROCESS','CUT')
            order by wo.issued_at desc limit 9) x)                         as wo_open,

        (select coalesce(json_agg(x), '[]'::json) from (
           select wo.batch_no, o.name as op_name, u.full_name as worker, pr.day_no
             from process_record pr
             join work_order wo on wo.id = pr.work_order_id
             join dmr_operation o on o.id = pr.operation_id
             join app_user u on u.id = pr.worker_id
            where pr.ended_at is null and wo.status <> 'CANCELLED'
            order by pr.work_date desc, pr.day_no desc limit 9) x)         as open_records,

        (select coalesce(json_agg(x), '[]'::json) from (
           /* 위에서 센 것과 같은 키로 묶는다. 이름으로 묶으면 동명이인이
              한 줄로 접혀 숫자와 목록이 갈린다 */
           select wo.batch_no, u.full_name as worker, pr.day_no
             from process_record pr
             join work_order wo on wo.id = pr.work_order_id
             join app_user u on u.id = pr.worker_id
            where wo.status <> 'CANCELLED'
              and not exists (select 1 from day_lock dl
                               where dl.work_order_id = pr.work_order_id
                                 and dl.day_no = pr.day_no
                                 and dl.worker_id = pr.worker_id)
            group by pr.work_order_id, pr.worker_id, pr.day_no, wo.batch_no, u.full_name
            order by max(pr.work_date) desc limit 9) x)                    as unprinted_days,

        (select coalesce(json_agg(x), '[]'::json) from (
           select pl.lot_no, i.name as item_name, pl.status::text as status
             from product_lot pl join item i on i.id = pl.item_id
            where lot_ship_left(pl.id) > 0
            order by pl.manufactured_on limit 9) x)                        as await_release,

        (select coalesce(json_agg(x), '[]'::json) from (
           select ml.lot_no, i.name as item_name, ml.status::text as status,
                  (ml.expiry_date - (timezone('Asia/Seoul', now()))::date) as days_left
             from material_lot ml join item i on i.id = ml.item_id
            where ml.status = 'EXPIRED'
               or (ml.status = 'AVAILABLE' and ml.expiry_date is not null
                   and ml.expiry_date < (timezone('Asia/Seoul', now()))::date + ${EXPIRY_WARN_SQL})
            order by ml.expiry_date nulls last limit 9) x)                 as expiring,

        (select coalesce(json_agg(x), '[]'::json) from (
           select code, name, on_hand, min_stock
             from v_reorder_alert order by code limit 9) x)                as reorder,

        (select coalesce(json_agg(x), '[]'::json) from (
           select code, name, valid_until::text as valid_until,
                  (valid_until - (timezone('Asia/Seoul', now()))::date) as days_left
             from v_equipment_status s
            where is_active
              and not exists (select 1 from equipment e
                               where e.id = s.id and e.check_cycle = 'NONE')
              and (valid_until is null
                   or valid_until < (timezone('Asia/Seoul', now()))::date + ${EXPIRY_WARN_SQL})
            order by valid_until nulls first limit 9) x)                   as eq_due,

        (select coalesce(json_agg(x), '[]'::json) from (
           select o.customer_po_no,
                  (select coalesce(sum(greatest(so_line_left(l.id), 0)), 0)::int
                     from sales_order_line l where l.sales_order_id = o.id) as left_qty,
                  (o.ship_by - (timezone('Asia/Seoul', now()))::date) as days_left
             from sales_order o
            where so_status(o.id) in ('OPEN','PARTIAL')
            order by o.ship_by nulls last, o.due_on nulls last, o.ordered_on limit 9) x) as so_open`),
    /*
     * 감사추적 화면과 같은 자료를 같은 뷰에서 읽는다 (0077). 전에는 표 이름과
     * 시각만 한 줄로 냈고, 무엇이 바뀌었는지는 감사추적으로 건너가야 보였다.
     *
     * 스무 줄을 받아 열 줄만 펼쳐 둔다 - 접는 것은 화면이 한다.
     */
    recent: await db.rows<AuditEntry>(
      `select id::text as id, table_name, record_id::text as record_id, action,
              acted_at, reason, actor_name, old_value, new_value, label
         from v_audit_entry order by v_audit_entry.id desc /* 번호로 - id::text 별칭이면 글자 순이 된다 (감사 C-09) */ limit 20`),
  }));
  /* 감사추적 화면과 같이 번호를 이름으로 푼다 (lib/audit-refs.ts) */
  const recent = await withRefs(user, d.recent);

  /*
   * 며칠 남으면 눈에 띄게 할지는 설정이 정한다 (6차 감사 N1).
   * 전에는 이 화면이 7일, 설비 화면이 30일로 서로 다르게 보고 있었다.
   */
  const { expiryWarnDays: warnDays } = await getBrand();

  const c = d.c!;
  const have = new Set(d.covered.map((r) => r.target));
  const blocking = NUMBERING_TARGETS.filter(
    (t) => M1_CRITICAL_TARGETS.includes(t.code) && !have.has(t.code));

  const setup: { text: React.ReactNode; href: string; label: string }[] = [];
  if (blocking.length > 0 && admin) {
    setup.push({
      text: <>{blocking.map((t) => t.label).join(' · ')} 채번 규칙이 없습니다. 번호를 만들 수 없습니다.</>,
      href: '/settings/numbering', label: '채번 규칙',
    });
  }
  if ((d.ready ?? 0) === 0 && admin) {
    setup.push({
      text: <>서면 대조가 확인된 제품표준서가 없습니다. 작업 지시를 발행할 수 없습니다.</>,
      href: '/settings/dmr', label: '제품표준서',
    });
  }

  /*
   * 숫자 띠는 늘 같은 자리에 같은 항목이 있어야 훑을 수 있다. 있을 때만 나오는
   * 항목과 늘 나오는 항목을 섞지 않는다. 0은 흐리게 나오므로 감출 필요가 없고,
   * 감추면 오히려 "그 항목이 어디 갔나" 하고 찾게 된다.
   */
  const L = d.lists!;

  /* 남은 날을 사람 말로. 지난 것은 지났다고 적는다 */
  const dLeft = (n: number | null, none: string) =>
    n === null ? none : n < 0 ? `${-n}일 지남` : `${n}일 남음`;

  /*
   * 숫자를 누르면 그 숫자가 센 것만 걸러 연다 (UI/UX 검수 2026-11-11). 전에는
   * 거르지 않은 목록으로 가서, 숫자를 이룬 줄을 다시 찾아야 했다. 받는 화면이
   * 같은 잣대로 거른다 - 생산 status=OPEN · due, 자재 due=expiry, 출고 화면.
   */
  const statOf: Record<StatKey, StatItem> = {
    wo_open: { label: '진행 중인 배치', value: c.wo_open, unit: '건', href: '/production?status=OPEN',
      detail: statRows(L.wo_open.map((r) => ({
        left: mono(r.batch_no), sub: r.research ? `${r.item_name} · 연구용 샘플` : r.item_name,
        right: WO_STATUS_LABEL[r.status] ?? r.status,
      })), '진행 중인 배치가 없습니다', c.wo_open) },

    open_records: { label: '마감 안 된 공정', value: c.open_records, unit: '건', href: '/production?due=records',
      tone: c.open_records > 0 ? 'info' : undefined,
      detail: statRows(L.open_records.map((r) => ({
        left: mono(r.batch_no), sub: `${chem(r.op_name)} · ${r.worker}`,
        right: `${r.day_no}일차`,
      })), '끝나지 않은 공정이 없습니다', c.open_records) },

    unprinted_days: { label: '미마감 일차', value: c.unprinted_days, unit: '건', href: '/production?due=days',
      tone: c.unprinted_days > 0 ? 'warn' : undefined,
      detail: statRows(L.unprinted_days.map((r) => ({
        left: mono(r.batch_no), sub: r.worker, right: `${r.day_no}일차`,
      })), '마감하지 않은 일차가 없습니다', c.unprinted_days) },

    await_release: { label: '출고 대기', value: c.lots_await_release, unit: '로트', href: '/shipping/ship',
      tone: c.lots_await_release > 0 ? 'info' : undefined,
      detail: statRows(L.await_release.map((r) => ({
        left: mono(r.lot_no), sub: r.item_name, right: PL_STATUS_LABEL[r.status] ?? r.status,
      })), '출고를 기다리는 로트가 없습니다', c.lots_await_release) },

    expiring: { label: '기한 임박 자재', value: c.expiring + c.expired, unit: '건', href: '/material?due=expiry',
      tone: c.expired > 0 ? 'danger' : c.expiring > 0 ? 'warn' : undefined,
      detail: statRows(L.expiring.map((r) => ({
        left: mono(r.lot_no), sub: r.item_name,
        right: r.status === 'EXPIRED' ? '기한 경과' : dLeft(r.days_left, '기한 없음'),
      })), '기한이 임박한 자재가 없습니다', c.expiring + c.expired) },

    reorder: { label: '최소 재고선 아래', value: c.reorder, unit: '종', href: '/material/orders',
      tone: c.reorder > 0 ? 'warn' : undefined,
      detail: statRows(L.reorder.map((r) => ({
        left: mono(r.code), sub: r.name, right: `${num(r.on_hand)} / ${num(r.min_stock)}`,
      })), '재고선 아래인 품목이 없습니다', c.reorder) },

    eq_due: { label: '설비 밸리데이션', value: c.eq_due, unit: '대', href: '/equipment?f=due',
      tone: c.eq_gone > 0 ? 'danger' : c.eq_due > 0 ? 'warn' : undefined,
      detail: statRows(L.eq_due.map((r) => ({
        left: mono(r.code), sub: r.name,
        right: r.valid_until === null ? '기록 없음' : dLeft(r.days_left, '기록 없음'),
      })), '기한이 다가온 설비가 없습니다', c.eq_due) },

    so_open: { label: '출고할 수주', value: c.so_open, unit: '건', href: '/shipping/orders',
      tone: c.so_late > 0 ? 'danger' : c.so_open > 0 ? 'info' : undefined,
      detail: statRows(L.so_open.map((r) => ({
        left: mono(r.customer_po_no), sub: `남은 ${num(r.left_qty)}`,
        right: dLeft(r.days_left, '마감일 없음'),
      })), '출고할 수주가 없습니다', c.so_open) },
  };

  /* 계정에 저장한 배치대로 숫자 칸과 판을 고르고 늘어놓는다 (현황 편집 · 0228) */
  const layout = normalizeBoard(d.board);
  /* 열 수 없는 화면으로 가는 일은 빼 둔다 - 눌러도 «권한 없음» 만 나온다 */
  const TODO_SCREEN: Record<string, string> = {
    EQ: '/equipment', LOT: '/trace', SO: '/shipping/orders', REQ: '/production/requests', PLAN: '/production/plan',
  };
  const todo = d.todo.filter((t) => canOpen(TODO_SCREEN[t.kind] ?? t.href, user.seat, user.screens));
  const stats: StatItem[] = layout.stats.map((k) => statOf[k]);

  const hour = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', hour: 'numeric', hour12: false,
  }).format(new Date()));
  const greeting = hour < 11 ? '아침' : hour < 17 ? '오후' : '저녁';

  /*
   * 눈썹 자리에 오늘 날짜를 둔다. 다른 화면이 구역 이름을 놓는 자리인데,
   * 현황에서 "현황"이라고 다시 적는 것은 아무것도 말하지 않는다. 작업일이
   * 기록의 축인 시스템이라 날짜가 그 자리에 있을 값이다.
   */
  const today = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
  }).format(new Date());

  /* 판마다 하나씩 만들어 두고, 저장한 차례 · 폭대로 늘어놓는다 */
  const panelOf: Record<PanelId, React.ReactNode> = {
    todo: (
      <Panel
        title="오늘 조치할 일"
        note={`기한 ${TODO_DAYS}일 안 · 지난 것`}
      >
        {todo.length === 0 ? (
          <Empty hint="설비 유효일 · 자재 유효기한 · 수주 출고 마감 · 요청 완료예정일 · 배치 계획 시작일을 모읍니다">
            {TODO_DAYS}일 안에 기한이 닿는 일이 없습니다
          </Empty>
        ) : (
          <ul className="-mb-px">
            {todo.map((t) => (
              <li key={`${t.kind}-${t.title}-${t.href}`} className="border-b border-line-soft">
                <Link href={t.href} className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface-sub">
                  <span className="w-16 shrink-0 text-xs text-faint">{TODO_KIND[t.kind] ?? t.kind}</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-sm text-ink">{t.title}</span>
                    {t.sub && <span className="ml-2 truncate text-xs text-muted">{t.sub}</span>}
                  </span>
                  <span className={`tnum shrink-0 text-xs font-semibold ${
                    t.days_left === null || t.days_left < 0 ? 'text-danger'
                      : t.days_left <= 3 ? 'text-warn' : 'text-muted'}`}>
                    {t.kind === 'EQ' && t.days_left === null ? '기록 없음'
                      : t.days_left === 0 ? '오늘' : dLeft(t.days_left, '')}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    ),
    batches: (
      <Panel
        title="진행 중인 배치"
        action={
          <Link href="/production" className="text-xs font-semibold text-brand hover:underline">
            전체 보기
          </Link>
        }
      >
        {d.batches.length === 0 ? (
          <Empty hint="작업 지시를 발행하면 여기에 나타납니다">
            진행 중인 배치가 없습니다
          </Empty>
        ) : (
          <Table grow={2}>
            <thead>
              <tr>
                <Th>배치 · 지시서</Th>
                <Th>제품</Th>
                <Th>최근 공정</Th>
                <Th>공정 진행</Th>
                <Th right>장입</Th>
                <Th right>일차</Th>
                <Th right>로트</Th>
                <Th>상태</Th>
                <ActionTh />
              </tr>
            </thead>
            <tbody>
              {d.batches.map((b) => (
                <RowLink key={b.id} href={`/production/${b.id}`}>
                  <IdCell
                    id={b.batch_no}
                    sub={b.wo_no}
                    tone={b.status === 'IN_PROCESS' ? 'brand' : undefined}
                  />
                  <TwoLine top={b.item_name} bottom={b.item_code} />
                  <Td nowrap className=" text-muted">{b.last_op ?? '착수 전'}</Td>
                  {/* 목록을 열어 놓고 묻는 것은 늘 "이 배치가 어디쯤인가" 다 */}
                  <Td nowrap><Progress done={b.ops_done} total={b.ops_total} percent /></Td>
                  <Td right>{b.sheet_count}</Td>
                  <Td right className="text-muted">{b.day_count || ''}</Td>
                  <Td right className="text-muted">{b.lot_count || ''}</Td>
                  <Td>
                    <Tag tone={b.status === 'IN_PROCESS' ? 'brand'
                      : b.status === 'CUT' ? 'info' : 'quiet'}>
                      {WO_STATUS_LABEL[b.status] ?? b.status}
                    </Tag>
                  </Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    ),
    /*
     * 임박한 자재가 없으면 이 패널 자체를 내지 않는다. "없습니다"가 적힌
     * 빈 상자는 자리만 차지하고, 아무것도 없는 것이 정상이다 (§10).
     */
    expiring: d.expiring.length > 0 ? (
      <Panel
        title="유효기한 임박"
        note={`${warnDays}일 이내`}
        action={
          <Link href="/material" className="text-xs font-semibold text-brand hover:underline">
            자재로
          </Link>
        }
      >
        {/* 폭을 다 쓰므로 한 줄에 여럿 놓는다. 몇 건 안 되는 목록이 길게 늘어서지 않게 */}
        <ul className="-mb-px grid sm:grid-cols-2 lg:grid-cols-3">
          {d.expiring.map((e) => (
            <li key={e.id} className="flex items-center gap-3 border-b border-line-soft px-3 py-3">
              {/* 기한 상태는 오른쪽 글자가 말한다. 왼쪽 색 기둥은 걷었다 (Q-Design) */}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-ink">{e.item_name}</div>
                <div className="font-mono text-xs text-faint">{e.lot_no}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className={`tnum text-xs font-semibold ${
                  e.days_left <= 0 ? 'text-danger' : 'text-warn'}`}>
                  {e.days_left <= 0 ? '기한 경과' : `${e.days_left}일`}
                </div>
                <div className="tnum text-xs text-muted">{fmtDate(e.expiry_date)}</div>
              </div>
            </li>
          ))}
        </ul>
      </Panel>
    ) : null,
    pending: (
      <Panel
        title="마감 대기"
        action={
          <Link href="/production" className="text-xs font-semibold text-brand hover:underline">
            생산으로
          </Link>
        }
      >
        {d.pending.length === 0 ? (
          <Empty hint="현장 화면에서 공정 기록이 시작되면 그 일차가 여기 모입니다">
            마감을 기다리는 일차가 없습니다
          </Empty>
        ) : (
          <Table grow={0}>
            <thead>
              <tr>
                <Th>배치</Th>
                <Th>작업일</Th>
                <Th>작업자</Th>
                <Th right>기록</Th>
                <Th>진행</Th>
                <ActionTh />
              </tr>
            </thead>
            <tbody>
              {d.pending.map((p) => (
                <RowLink key={`${p.wo_id}-${p.day_no}-${p.worker_name}`}
                         href={`/production/${p.wo_id}`}>
                  <IdCell
                    id={p.batch_no}
                    sub={`${p.day_no}일차`}
                    tone={p.open > 0 ? 'info' : 'warn'}
                  />
                  <Td nowrap className="tnum text-muted">{fmtDate(p.work_date)}</Td>
                  <Td nowrap>{p.worker_name}</Td>
                  <Td right>{p.records}</Td>
                  <Td>
                    {p.open > 0
                      ? <Tag tone="info">공정 {p.open}건 진행 중</Tag>
                      : <Tag tone="warn">기록서 미발행</Tag>}
                  </Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    ),
    recent: (
      <Panel
        title="최근 활동"
        action={admin
          ? <Link href="/trace/audit" className="text-xs font-semibold text-brand hover:underline">감사추적</Link>
          : null}
      >
        {/* 감사추적 화면과 같은 표다 (components/audit-table.tsx) */}
        {/*
          * 다섯 줄만 먼저 보인다 (사용자 지시 2026-09-02). 나머지는 접혀
          * 있고 펼칠 수 있다. 첫 화면에서 이 표가 세로를 다 먹지 않게 한다.
          */}
        <AuditTable entries={recent} collapseTo={5} />
      </Panel>
    ),
  };

  return (
    <PageShell
      section={today}
      title={`${greeting} 인사드립니다, ${user.full_name} 님`}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <BoardEdit layout={{ stats: layout.stats, panels: layout.panels }} saved={d.board != null} />
          <Link href="/production" className="btn-primary">생산으로</Link>
        </div>
      }
      stats={<StatStrip items={stats} />}
    >
      {setup.length > 0 && (
        <section className="card border-warn/30 bg-warn-bg">
          <div className="flex items-start gap-3 p-4">
            <Tag tone="warn">설정 필요</Tag>
            <div className="space-y-2">
              {setup.map((s, i) => (
                <div key={i} className="flex flex-wrap items-center gap-3">
                  <p className="text-sm leading-relaxed text-ink">{s.text}</p>
                  <Link href={s.href} className="btn-ghost">{s.label}</Link>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/*
        * 판은 저장한 차례대로. «넓게» 는 두 칸을 다 쓰고, «반 폭» 둘이 나란히 선다.
        * 표가 든 판은 기본이 넓게다 - 9열 표가 반 칸에 눌리면 상태 열이 가로 스크롤 밖으로
        * 밀린다 (디자인 점검 2026-11-06).
        */}
      <div className="dhr-board-grid">
        {layout.panels.map((p) => panelOf[p.id] && (
          <div key={p.id} className={p.wide ? 'is-wide' : undefined}>{panelOf[p.id]}</div>
        ))}
      </div>
    </PageShell>
  );
}
