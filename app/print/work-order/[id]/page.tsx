import { notFound } from 'next/navigation';
import { requireUser, batchBack } from '@/lib/session';
import { withActor } from '@/lib/db';
import { fmtDate } from '@/lib/fmt';
import { logPrint, printGate, viewParam } from '@/lib/print';
import { PrintDenied } from '@/components/denied';
import PrintFrame, { PaperSheet } from '@/components/print-frame';
import F705, { F705_EDGE, type WorkRequest } from './f705';

export const dynamic = 'force-dynamic';

/* ---------------------------------------------------------------------------
   작업 지시서 (§7)

   착수 전 · 배치 단위
   지시서·배치번호, 제품표준서 개정번호, 원재료 로트번호, 장입 장수,
   필요 용기 수, 시약 소요량, 공정 순서, 생산·품질 서명란

   원재료 로트번호는 들어간다. 배치당 1개로 확정되고 동물유래물질 추적이
   요구되기 때문이다. 시약·포장재 로트번호는 들어가지 않는다. 착수 전에
   확정되지 않는다.
--------------------------------------------------------------------------- */

interface Wo {
  wo_no: string; batch_no: string; sheet_count: number; dmr_revision: string;
  planned_units: number | null;
  product_code: string | null; product_name: string | null;
  issued_at: Date; item_code: string; item_name: string;
  raw_lot_no: string; thickness_band: string | null; raw_item_code: string;
  supplier_name: string; supplier_lot_no: string; coa_no: string; coa_date: string;
  prod_name: string; qa_name: string; device_master_id: string;
  /* 종이의 낱말이 제품에서 나온다 (0101). 갈림 공정 이름과 장입 단위 */
  split_op: string | null; load_unit: string | null;
}
interface OpRow {
  seq: number; code: string; name: string; after_cutting: boolean;
  typical_day: number | null;
  materials: { item_code: string; item_name: string; usage_uom: string;
               basis: string; required: string | null }[];
  /** 공정에 걸린 설비. 소요량 표의 설비 열에 만료일과 함께 찍힌다 */
  equipment: { code: string; name: string; valid_until: string | null; check_cycle?: string | null }[];
}

export default async function WorkOrderSheet({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { id } = await params;
  const view = viewParam((await searchParams).view);
  const { denied } = await printGate(!!view);
  if (denied) return <PrintDenied />;
  return <WorkOrderDoc id={id} view={view} />;
}

/*
 * 지시서 장을 그린다. 낱장 인쇄와 작업 착수 묶음(./start · 사용자 2026-12-15)이 같은 것을
 * 쓴다. 묶음은 bare 로 부른다 - 인쇄 막대를 내지 않고 발행권을 묶음 단추에 올린다.
 * 문지기(printGate)는 부르는 쪽이 세운다.
 */
export async function WorkOrderDoc({ id, view = false, bare = false }: {
  id: string; view?: ReturnType<typeof viewParam>; bare?: boolean;
}) {
  const user = await requireUser();

  const d = await withActor(user.id, async (db) => {
    const wo = await db.one<Wo>(
      `select wo.wo_no, wo.batch_no, wo.sheet_count, wo.dmr_revision, wo.issued_at,
              wo.planned_units,
              wo.device_master_id, split_op_name(dm.id) as split_op, dm.load_unit,
              i.code as item_code, i.name as item_name,
              dm.product_code, dm.product_name,
              ml.lot_no as raw_lot_no, ml.thickness_band, ri.code as raw_item_code,
              s.name as supplier_name, ml.supplier_lot_no, ml.coa_no, ml.coa_date,
              up.full_name as prod_name, uq.full_name as qa_name
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
         join material_lot ml on ml.id = wo.material_lot_id
         join item ri on ri.id = ml.item_id
         join supplier s on s.id = ml.supplier_id
         join app_user up on up.id = wo.issued_by_prod
         join app_user uq on uq.id = wo.issued_by_qa
        where wo.id = $1`, [id]);
    if (!wo) return null;

    /*
     * 예정 생산 개수. 포장재처럼 제품 개수에 비례하는 자재는 이 값이 있어야
     * 소요량을 미리 계산할 수 있다. 형명은 재단에서 정해지므로 적지 않는다.
     */
    const units = wo.planned_units ?? 0;

    return {
      wo,
      /* 연구용 샘플인가 (0197). 자료 식별자(payload) 밖 - 이미 나간 지시서의 식별자를 흔들지 않는다 */
      rnd: (await db.val<boolean>(`select wo_is_research($1)`, [id])) ?? false,
      /* 옮겨 적은 작업요청 (F705-01 · 0136). 없으면 null */
      req: await db.one<WorkRequest>(
        `select request_dept, requester, purpose, purpose_note, urgent, lines, notes,
                complete_by::text as complete_by, instruction
           from v_work_request where work_order_id = $1`, [id]),   /* 요청 대장 (0201) - 칸 · 차례 그대로라 payload 가 같다 */
      ops: await db.rows<OpRow>(
        `select o.seq, o.code, o.name, o.after_cutting, o.typical_day,
                coalesce((
                  select json_agg(json_build_object(
                    'item_code', r.item_code, 'item_name', r.item_name,
                    'usage_uom', r.usage_uom, 'basis', r.basis::text,
                    'required', r.required) order by r.item_code)
                    from operation_requirements(o.id, $2, $3) r), '[]'::json) as materials,
                /*
                 * 공정에 걸린 설비와 밸리데이션 만료일. 발행 시점의 사실이
                 * 소요량 표의 설비 열에 함께 찍힌다. 기한이 지난 것이 있으면
                 * 착수 전에 이 종이에서 보인다 (사용자 지시). 막지는 않는다 (§2).
                 */
                coalesce((
                  select json_agg(json_build_object(
                    'code', e.code, 'name', e.name, 'check_cycle', e.check_cycle,
                    'valid_until', (select max(valid_until)::text
                                      from equipment_validation ev
                                     where ev.equipment_id = e.id))
                    order by e.code)
                    from operation_equipment oe
                    join equipment e on e.id = oe.equipment_id and e.is_active
                   where oe.operation_id = o.id and oe.is_active), '[]'::json) as equipment
           from dmr_operation o
          where o.device_master_id = $1
            and wo_op_in_scope($4::uuid, o.id)   -- 연구용 샘플은 끝 공정까지 (0197)
          order by o.seq`,
        [wo.device_master_id, wo.sheet_count, units, id]),
    };
  });

  if (!d) notFound();
  const { wo, ops, req, rnd } = d;
  /* 예정 제품 개수. 0 이면 아직 정해지지 않은 것이지 0 개가 아니다 */
  const units = wo.planned_units ?? 0;

  /* -------------------------------------------------------------------------
     필요 용기 수 (§7)

     전에는 장입 구간 기준 자재의 소요량을 **그냥 다 더했다.** 단위가 다른데
     더했다.

       NaCl 2 kg + 알칼리 2 통 + H2O2 2 통 + 에탄올 2 L + 파우치 4 EA = "12 개"

     현장은 이 숫자를 보고 용기를 꺼낸다. 실제 통은 넷인데 종이가 열둘이라고
     말했다. 조건이 없다. 모든 배치에서 틀렸다 (4차 감사 2026-09-02).

     단위별로 가른다. 서로 더할 수 있는 것만 더한다.
  ------------------------------------------------------------------------- */
  const containers = ops.flatMap((o) =>
    o.materials.filter((m) => m.basis === 'SHEET_TIER' && m.required !== null));

  const byUom = new Map<string, number>();
  for (const m of containers) {
    byUom.set(m.usage_uom, (byUom.get(m.usage_uom) ?? 0) + Number(m.required));
  }
  /* 많이 쓰는 단위부터. 같으면 이름순이라 종이가 배치마다 달라지지 않는다 */
  const containerParts = [...byUom.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([uom, n]) => `${n} ${uom}`);

  const meta = await logPrint({
    view,
    /* 여는 것은 미리보기다. 회차는 인쇄 단추가 올린다 (2026-09-16) */
    preview: !view,
    actorId: user.id, actorName: user.full_name, kind: 'WORK_ORDER',
    workOrderId: id,
    /*
     * 요청 내용은 있을 때만 싣는다 - 옮겨 적기 전에 나간 종이의 자료 식별자가
     * 그대로 맞도록 (0132 의 br 과 같은 까닭).
     */
    payload: req ? { wo, ops, req } : { wo, ops },
    /*
     * F705-01 작업요청 및 지시서 한 장 (사용자 2026-12-16 «2페이지 3페이지는 필요 없는데»).
     * 둘째 장부터 찍던 «공정 순서 및 자재 소요량» 표는 뺐다 - 공정 · 자재 · 설비는 제조기록서가
     * 그대로 싣고, 서명 · 수신확인은 F705 의 결재란 · 4 칸에 있다. ops 는 용기 수 계산과
     * 자료 식별자(payload)에 그대로 쓴다 - 이미 나간 지시서의 식별자를 흔들지 않는다.
     */
    pages: 1,
  });

  /* 연구용 샘플은 종이에도 찍는다 (0197) */
  const rs = rnd ? ' · 연구용 샘플' : '';
  const caption = <>작업 지시서 · 배치 {wo.batch_no} · 지시서 {wo.wo_no}{rs}</>;

  /*
   * 첫 장은 회사 양식 F705-01(Rev.02) 작업요청 및 지시서 (사용자 2026-11-11). 배치의
   * 사실(원재료 · 장입 · 표준서 · 발행)은 그 양식의 3 «생산팀 검토 & 지시사항» 에
   * 들어간다. 12-16 부터 이 한 장이 지시서 전부다 (위 pages 주석).
   */
  return (
    <PrintFrame
      meta={meta}
      title="작업 지시서"
      subtitle={<>배치 {wo.batch_no} · 지시서 {wo.wo_no}{rs}</>}
      back={batchBack(user, id)}
      raw
      bare={bare}
    >
      <PaperSheet meta={meta} page={1} caption={caption} strip={F705_EDGE}>
        <F705
          req={req ?? null}
          facts={{
            woNo: wo.wo_no,
            batchNo: wo.batch_no,
            /*
             * 제품 자리는 최상위 관리 코드이고, 형명(PD…)은 그 옆에 함께 적는다 - 둘 다
             * 필요한 값이다 (0031). F705 로 바꿀 때 형명이 빠졌던 것을 되살린다
             * (사용자 2026-11-20). 관리 코드가 없으면 형명이 곧 제품 자리에 나간다.
             */
            product: `${wo.product_name ?? wo.item_name} (${wo.product_code ?? wo.item_code})`
              + (wo.product_code ? ` · 형명 ${wo.item_code}` : ''),
            revision: wo.dmr_revision,
            rawLot: wo.raw_lot_no + (wo.thickness_band ? ` · 두께 ${wo.thickness_band}` : ''),
            supplier: `${wo.supplier_name} / ${wo.supplier_lot_no}`,
            coa: `${wo.coa_no} (${fmtDate(wo.coa_date)})`,
            load: `${wo.sheet_count} ${wo.load_unit ?? ''}`.trim(),
            containers: containerParts.length > 0 ? containerParts.join(' · ') : '해당 없음',
            planned: units,
            issued: fmtDate(wo.issued_at),
            issuers: `생산 ${wo.prod_name} / 품질 ${wo.qa_name}`,
          }}
        />
      </PaperSheet>

    </PrintFrame>
  );
}
