import Link from 'next/link';
import { notFound } from 'next/navigation';
import { todayKST } from '@/lib/kst';
import { requireUser, hasRole } from '@/lib/session';
import { withActor } from '@/lib/db';
import { getBrand } from '@/lib/brand';
import { chem } from '@/lib/fmt';
import { Tag } from '@/components/ui';
import { flagText, WO_STATUS_LABEL } from '@/lib/forms';
import WorkPanel, {
  type Op, type Rec, type LotOpt, type PersonOpt, type PlOpt,
  type SampleTier, type Skip, type Flag,
} from './work-panel';
import type { EquipOpt } from './br-sheet';
import { cutModels } from '@/lib/cut-models';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목에 배치번호를 넣는다. 배치 둘을 나란히 놓고 견주려면 탭 이름만 보고
 * 어느 쪽이 어느 배치인지 알아야 한다 (사용자 요청). 자료를 못 읽으면 조용히
 * 기본 제목으로 떨어진다 - 제목 때문에 화면이 죽으면 안 된다.
 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const b = await withActor(user.id, (db) =>
      db.val<string>(`select batch_no from work_order where id = $1`, [id]));
    return b ? { title: `${b} 현장` } : {};
  } catch {
    return {};
  }
}


interface Wo {
  id: string; batch_no: string; wo_no: string; sheet_count: number; status: string;
  item_name: string; item_code: string; dmr_revision: string;
  raw_lot_no: string; thickness_band: string | null; device_master_id: string;
  /* 화면의 낱말이 제품에서 나온다 (0101) */
  split_op: string | null; load_unit: string | null;
  /** 용도 (0197). 연구용이면 꼬리표 · 재단에 연구용 샘플 품목 · 끝 공정 뒤 공정을 내지 않는다 */
  purpose: string; rs_item: string | null;
}

export default async function WorkBatchPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const askView = (await searchParams).view === '1';

  const { expiryWarnDays } = await getBrand();

  const d = await withActor(user.id, async (db) => {
    const wo = await db.one<Wo>(
      `select wo.id, wo.batch_no, wo.wo_no, wo.sheet_count, wo.status::text as status,
              wo.dmr_revision, wo.device_master_id,
              split_op_name(dm.id) as split_op, dm.load_unit,
              wo.purpose, case when wo.purpose = 'RND' then research_item_id() end as rs_item,
              i.name as item_name, i.code as item_code,
              ml.lot_no as raw_lot_no, ml.thickness_band
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
         join material_lot ml on ml.id = wo.material_lot_id
        where wo.id = $1`, [id]);
    if (!wo) return null;

    return {
      wo,
      ops: await db.rows<Op>(
        `select o.id, o.seq, o.code, o.name, o.after_cutting, o.typical_day,
                o.takes_rework,
                coalesce((
                  select json_agg(json_build_object(
                    'item_id', b.component_item_id, 'item_code', ci.code,
                    'item_name', ci.name, 'usage_uom', ci.usage_uom,
                    'alt_uom', ci.alt_uom, 'alt_ratio', ci.alt_ratio,
                    'basis', b.basis::text, 'lot_tracked', ci.lot_tracked,
                    /* 원액(20X PBS) - 재고가 없으면 투입 화면에서 만든다 (사용자 2026-11-25) */
                    'solution', ci.type = 'SOLUTION', 'shelf_life_months', ci.shelf_life_months,
                    /* 개당 자재의 개수는 expected_units 한 곳 (0194) - 공정 단위로는 그 배치의 개수 */
                    'required', required_qty(o.id, b.component_item_id, $2, expected_units($4::uuid)),
                    'required_max', required_qty_max(o.id, b.component_item_id, $2),
                    'per_unit', case when b.basis = 'PER_UNIT' then b.qty_per_unit end)
                    order by ci.code)
                    from dmr_bom b join item ci on ci.id = b.component_item_id
                   where b.operation_id = o.id), '[]'::json) as bom,
                -- 이 공정에 걸린 설비. 없으면 현장 화면에 칸 자체가 나오지 않는다
                coalesce((
                  select json_agg(json_build_object(
                    'id', q.id, 'code', q.code, 'name', q.name,
                    'valid_until', q.valid_until::text,
                    'check_cycle', (select e.check_cycle from equipment e where e.id = q.id))
                    order by q.code)
                    from operation_equipment_list(o.id) q), '[]'::json) as equipment,
                /*
                 * 이 사람이 오늘 이 공정 자격이 있는가 (GMP 점검 G3 · 0108).
                 *
                 * **자격 줄이 한 줄도 없는 공정은 묻지 않는다** - 자격 관리를
                 * 아직 시작하지 않은 공정까지 전부 짚으면 그 표시가 늘 떠 있게
                 * 되고, 늘 떠 있는 표시는 아무도 안 본다.
                 */
                exists (select 1 from worker_qualification wq
                         where wq.operation_code = o.code) as qual_managed,
                worker_qualified($3, o.code,
                                 (timezone('Asia/Seoul', now()))::date) as qualified,
                /*
                 * 현행 제조기록서 양식이 있는가 (기록서 중심 화면 2026-11-11). 있으면
                 * 시작하자마자 기록서를 연다. lib/br-sheet currentForm 과 같은 조건이다.
                 */
                exists (select 1 from mfg_doc d
                          join device_master dm on dm.id = o.device_master_id
                         where d.product_code = dm.product_code and d.op_code = o.code
                           and d.kind = 'BR' and d.form is not null
                           and br_form_in_scope(d.device_master_id, d.is_current, o.device_master_id)) as has_form,
                /* 이 공정에서 출력하는 라벨 - 라벨 출력 수량 칸 (0186) */
                coalesce((
                  select json_agg(json_build_object(
                    'item_id', li.id, 'code', li.code, 'name', li.name,
                    'ribbon_code', ri.code, 'ribbon_name', ri.name, 'ribbon_mm', li.ribbon_mm,
                    'ribbon_ok', ri.alt_uom = 'm' and ri.alt_ratio > 0,
                    /* 출력 수량만큼 그 라벨 재고도 줄인다 (0187 · 차트 라벨) */
                    'consumes', li.print_consumes)
                    order by li.code)
                    from item li left join item ri on ri.id = li.ribbon_item_id
                   /* 판마다 출력 공정이 다를 수 있다 (0211 · Rev.00 은 08, Rev.01 은 07) */
                   where li.print_op_code is not null and li.is_active
                     and label_print_op(li.id, o.device_master_id) = o.code), '[]'::json) as label_items
           from dmr_operation o
          where o.device_master_id = $1
            and wo_op_in_scope($4, o.id)   -- 연구용 샘플은 끝 공정까지 (0197)
          order by o.seq`,
        [wo.device_master_id, wo.sheet_count, user.id, wo.id]),
      records: await db.rows<Rec>(
        `select pr.id, pr.operation_id, pr.day_no, pr.attempt, pr.product_lot_id,
                pr.work_date::text as work_date,
                pl.lot_no as product_lot_no, pr.started_at, pr.ended_at,
                pr.equipment_id, pr.rework_qty, pr.no_material_reason, pr.worker_id,
                /* 이 기록의 개당 자재 개수 (0194 expected_units - 제품 로트면 생산 + 재포장) */
                expected_units(pr.work_order_id, pr.product_lot_id, pr.rework_qty) as units,
                pr.equipment_ref, pr.extra_equipment_refs,
                u.full_name as worker_name,
                coalesce((
                  select json_agg(json_build_object(
                    'id', mi.id,
                    'item_id', i.id, 'item_code', i.code, 'item_name', i.name,
                    'lot_no', ml.lot_no, 'qty', mi.qty, 'usage_uom', i.usage_uom,
                    'amend_reason', mi.amend_reason,
                    /* 이 배치에서 이 로트로 돌아간 양. 정정 사실을 줄 옆에 적는다 */
                    'returned', (select sum(sm.qty) from stock_movement sm
                                  where sm.type = 'RETURN'
                                    and sm.material_lot_id = mi.material_lot_id
                                    and sm.work_order_id = pr.work_order_id))
                    order by mi.issued_at)
                    from material_issue mi
                    join material_lot ml on ml.id = mi.material_lot_id
                    join item i on i.id = ml.item_id
                   where mi.process_record_id = pr.id), '[]'::json) as issues,
                /* 라벨 출력 (0186) - 기록서에는 나가지 않는다 */
                coalesce((
                  select json_agg(json_build_object(
                    'id', lp.id, 'label_code', li.code, 'label_name', li.name, 'qty', lp.qty,
                    'ribbon_m', lp.qty * li.ribbon_mm / 1000.0,
                    'by_id', lp.recorded_by, 'by_name', bu.full_name,
                    'at', to_char(timezone('Asia/Seoul', lp.recorded_at), 'MM/DD HH24:MI'))
                    order by lp.recorded_at)
                    from label_print lp
                    join item li on li.id = lp.label_item_id
                    join app_user bu on bu.id = lp.recorded_by
                   where lp.process_record_id = pr.id), '[]'::json) as label_prints
           from process_record pr
           join app_user u on u.id = pr.worker_id
           left join product_lot pl on pl.id = pr.product_lot_id
          where pr.work_order_id = $1
          order by pr.day_no, pr.attempt`, [id]),
      lots: await db.rows<LotOpt>(
        `select x.id, x.lot_no, x.item_id, x.item_code, x.item_name, x.usage_uom, x.qty_available, x.expiry_date,
                x.solution, x.sheet_entries, x.research
           from (
             select ml.id::text as id, ml.lot_no, i.id as item_id, i.code as item_code, i.name as item_name,
                    i.usage_uom, ml.qty_available, ml.expiry_date,
                    i.type = 'SOLUTION' as solution,
                    /* 원액 로트면 PBS 제조기록서에 적은 칸 수 - 0 이면 아직 적지 않았다 */
                    case when ml.made_on is not null then
                      (select count(*)::int from solution_br_entry e
                        where e.material_lot_id = ml.id and e.value <> '') end as sheet_entries,
                    false as research, 1 as k
               from material_lot ml join item i on i.id = ml.item_id
              where ml.status = 'AVAILABLE' and ml.qty_available > 0 and i.type <> 'RAW'
                /* 기한이 지난 로트는 매일 넘기기 전에도 내지 않는다 - 관리자 정정 목록과 같은 거름 (감사 1-1) */
                and (ml.expiry_date is null or ml.expiry_date >= (timezone('Asia/Seoul', now()))::date)
                and not ml.is_research
             union all
             /*
              * 연구용 샘플 배치면 품목마다 «연구용 RS-…» 를 맨 앞에 (0198 · 사용자 2026-12-02 «품목마다»).
              * 아직 없는 로트도 나오고, 고르면 투입 액션이 research_lot_for 로 만든다.
              */
             select 'rs:' || i.id, 'RS-' || i.code, i.id, i.code, i.name, i.usage_uom, 0::numeric, null::date,
                    i.type = 'SOLUTION', null::int, true, 0
               from item i
              where $1::boolean and i.is_active and i.type not in ('RAW', 'FIN') and i.id <> research_item_id()
           ) x
          order by x.k, x.item_code, x.expiry_date nulls last, x.lot_no`, [wo.purpose === 'RND']),
      /*
       * 대장의 쓰는 설비 전부 - 기록서 기기번호 칸의 «전체 설비 보기» (사용자 2026-11-11
       * «기록에 없는경우라면 버튼 한번 더 눌러서 전체 리스트»).
       */
      allEquipment: await db.rows<EquipOpt>(
        `select e.id, e.code, e.name, e.check_cycle,
                (select max(ev.valid_until) from equipment_validation ev
                  where ev.equipment_id = e.id)::text as valid_until
           from equipment e where e.is_active order by e.code`),
      people: await db.rows<PersonOpt>(
        `select u.id, u.full_name from app_user u
           join user_role r on r.user_id = u.id and r.role = 'WORKER'
          where u.is_active and u.id <> $1 order by u.full_name`, [user.id]),
      productLots: await db.rows<PlOpt>(
        `select pl.id, pl.lot_no, i.code as item_code, i.name as item_name,
                pl.qty_produced, pl.qty_sample
           from product_lot pl join item i on i.id = pl.item_id
          where pl.work_order_id = $1 order by i.code`, [id]),
      /*
       * 재단은 현장에서 일어난다. 잘라 낸 사람이 그 자리에서 형명별 수량을
       * 적을 수 있으려면 고를 형명과 뽑을 샘플 수가 화면에 있어야 한다.
       */
      cutOpId: await db.val<string | null>(
        `select cut_operation_id($1)`, [wo.device_master_id]),
      /* 생산 수량 구간별 시료 수. 근거 문구도 함께 내보낸다 (§6) */
      sampleTiers: await db.rows<SampleTier>(
        `select min_qty, max_qty, sample_qty from sample_plan
          where device_master_id = $1 order by min_qty`, [wo.device_master_id]),
      sampleBasis: await db.val<string | null>(
        `select sample_basis from device_master where id = $1`, [wo.device_master_id]),
      /* 이 제품의 형명 중 원재료 두께 구간의 것 (lib/cut-models) */
      finished: await cutModels(db, wo.device_master_id, wo.thickness_band, wo.purpose === 'RND'),
      lockedDays: await db.rows<{ day_no: number }>(
        `select day_no from day_lock where work_order_id = $1 and worker_id = $2`,
        [id, user.id]),
      /* 재단 이후 공정을 건너뛴 제품 로트 (0149 · 멸균 선량 샘플의 멸균 등) */
      skips: await db.rows<Skip>(
        `select s.id, s.operation_id, s.product_lot_id, s.reason, u.full_name as by_name,
                to_char(timezone('Asia/Seoul', s.skipped_at), 'YYYY-MM-DD HH24:MI') as at
           from process_skip s join app_user u on u.id = s.skipped_by
          where s.work_order_id = $1 and s.cancelled_at is null
          order by s.skipped_at`, [id]),
      /* 확인해 볼 항목 - 배치 화면과 같은 판정 (review_flags). 공정 마감 전에 그 공정 것을 보인다 */
      flags: (await db.rows<Flag>(`select kind, detail, day_no, ref from review_flags($1)`, [id]))
        .map((r) => ({ ...r, detail: flagText(r.detail) })),
    };
  });

  if (!d) notFound();
  const { wo } = d;
  /*
   * 보기 전용 (사용자 2026-12-17 «여기서 쓰진 못해도 구버전 배치를 볼수있게»).
   * 지난 배치 목록에서 열었거나(?view=1), 종료된 배치를 관리자 역할 없이 열면 적는 자리를
   * 내지 않는다. 관리자 역할이 찍어서 연 종료 배치는 전처럼 정정 기록을 더할 수 있다.
   * 화면만 닫는다 - 진행 중 배치는 ?view=1 이 붙어도 보기 전용으로 연다.
   */
  const canManage = hasRole(user, 'SYS_ADMIN', 'PROD_MGR');
  const view = askView || (wo.status === 'DONE' && !canManage);

  return (
    <div className="space-y-5">
      <div>
        {/* 현장 규칙(56px)대로. 글줄 링크(36px)였다 (디자인 점검 2026-11-06) */}
        <Link href="/work"
              className="-ml-3 inline-flex h-[var(--tap)] items-center gap-2 rounded-lg px-3 text-base font-semibold
                         text-muted transition-colors hover:bg-surface-sub hover:text-ink">
          <span aria-hidden className="text-xl leading-none">‹</span> 배치 목록으로
        </Link>
        <div className="mt-1 card py-4">
          <div className="flex flex-wrap items-center gap-3">
            {/* 이 화면의 제목은 배치번호다. h1 로 적어 두면 읽어 주는 도구와
                점검 도구가 그것을 제목으로 안다 */}
            <h1 className="font-mono text-2xl font-semibold text-ink">{wo.batch_no}</h1>
            <Tag tone="brand">{wo.item_name}</Tag>
            {wo.purpose === 'RND' && <Tag tone="warn">연구용 샘플</Tag>}
            {/*
              * 배치 상태를 말한다 (4차 감사 E4).
              *
              * status 를 조회해 놓고 그리지 않았다. app/(work) 전체에
              * CANCELLED 를 다루는 곳이 없어서, **취소된 배치가 살아 있는 것과
              * 똑같이 보였다.** 목록은 상태로 거르는데 상세는 주소로 그대로
              * 열리므로 (뒤로가기 · 열어 둔 탭) 하루치를 기록하고 인쇄해 잠그는
              * 일이 가능했다.
              *
              * 막지 않는다 - 차단은 다섯 개뿐이다 (§1). 알려 주지 않은 것이
              * 문제였다.
              */}
            {wo.status !== 'IN_PROCESS' && wo.status !== 'ISSUED' && (
              <Tag tone={wo.status === 'CANCELLED' ? 'danger' : 'quiet'}>
                {WO_STATUS_LABEL[wo.status] ?? wo.status}
              </Tag>
            )}
          </div>

          {wo.status === 'CANCELLED' && (
            <p className="mt-3 rounded-md border border-danger/40 bg-danger-bg px-3 py-2
                          text-sm leading-relaxed text-ink">
              <b>이 배치는 취소되었습니다.</b> 여기에 적은 기록도 그대로 남고 지울 수
              없습니다. 취소된 배치에 기록할 일이 아니면 배치 목록으로 돌아가십시오.
            </p>
          )}

          {/*
            * 종료된 배치도 같은 자리에서 말한다 (사용자 지적 2026-09-11).
            *
            * 취소만 알리고 종료는 조용했다. 그런데 화면은 종료된 배치에도
            * **다음 일차를 시작할 자리를 그대로 내준다.** 들어와 보면 빈 일차가
            * 기다리고 있으니 아직 할 일이 남은 배치로 읽힌다.
            *
            * 종료는 사람이 누른 것이고(생산 > 배치 종료) 그 뒤에 편철 표지가
            * 나간다. 여기에 한 일차를 더 적으면 이미 나간 표지의 매수와
            * 실제 묶음이 어긋난다.
            *
            * 막지 않는다 - 차단은 다섯 개뿐이고 (§1), 종료를 되돌리는 자리가
            * 없으므로 여기서 막으면 정정 기록을 적을 길까지 함께 막힌다
            * (§2.1 "막기만 하고 푸는 자리를 안 내면 그것은 덫이다").
            */}
          {view && (
            <p className="mt-3 rounded-md border border-line bg-surface-sub px-3 py-2
                          text-sm leading-relaxed text-ink">
              <b>보기 전용입니다.</b> 적은 기록과 제조기록서를 읽기만 하고, 여기서는 새로 적거나 고치지
              않습니다.{wo.status === 'DONE' ? ' 이 배치는 종료되었습니다.' : ''}
            </p>
          )}
          {wo.status === 'DONE' && !view && (
            <p className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-2
                          text-sm leading-relaxed text-ink">
              <b>이 배치는 종료되었습니다.</b> 아래에 다음 일차를 시작할 수 있으나,
              종료 뒤에 나간 편철 표지의 기록서 매수는 그대로입니다. 정정 기록을
              더할 일이 아니면 배치 목록으로 돌아가십시오.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
            <span>지시서 <span className="font-mono text-ink">{wo.wo_no}</span></span>
            <span>장입 <b className="tnum text-ink">{wo.sheet_count}</b>장</span>
            <span>원재료 <span className="font-mono text-ink">{wo.raw_lot_no}</span></span>
            {wo.thickness_band && <span>두께 <b className="text-ink">{wo.thickness_band}</b></span>}
            <span>개정 <span className="font-mono text-ink">{wo.dmr_revision}</span></span>
          </div>
        </div>
      </div>

      <WorkPanel
        woId={wo.id}
        canManage={canManage}
        woDone={wo.status === 'DONE'}
        view={view}
        batchNo={wo.batch_no}
        sheets={wo.sheet_count}
        splitOp={wo.split_op}
        loadUnit={wo.load_unit}
        /* 화학식 아래첨자 (H₂O₂ · 사용자 2026-11-25) - 저장된 이름은 그대로, 화면에 낼 때만 */
        ops={d.ops.map((o) => ({ ...o, name: chem(o.name) }))}
        records={d.records}
        lots={d.lots}
        allEquipment={d.allEquipment}
        people={d.people}
        productLots={d.productLots}
        cutOpId={d.cutOpId ?? null}
        finished={d.finished}
        sampleTiers={d.sampleTiers}
        sampleBasis={d.sampleBasis ?? null}
        band={wo.thickness_band}
        meId={user.id}
        lockedDays={d.lockedDays.map((r) => r.day_no)}
        skips={d.skips}
        flags={d.flags.map((f) => ({ ...f, detail: chem(f.detail) }))}
        expiryWarnDays={expiryWarnDays}
            today={todayKST()}
    />
    </div>
  );
}
