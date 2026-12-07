/* ---------------------------------------------------------------------------
   배치 제안에 넣을 판의 값 읽기 (정밀 점검 E · 2026-11-27). 서버만 부른다.

   «주문에서 계획» (생산 › 일정) · 계획 올리기 (addPlansFromOrder) · 출고 마감일 제안
   (estimateShipBy) 이 같은 판에서 같은 값을 읽어 lib/order-plan.ts proposeBatches 에 넣는다.
   전에는 셋이 따로 읽어 출고 마감일 제안만 시료 구간을 형명이 하나일 때만 읽고, 시간표 없는 판의
   배치 간격 기본값을 몰라 같은 주문에 다른 배치 수 · 날짜를 냈다.

     tiers      판의 시료 구간 (sample_plan)
     steps      판의 공정 시간표 (없으면 null)
     startMin   첫 단계 시각
     defaultGap 시간표 없는 판의 배치 간격 기본값 - 그 제품 가장 최근 종료 지시의 첫 ~ 마지막 기록일 근무일 수
     sized      판에 유효 크기가 적혀 있는가
--------------------------------------------------------------------------- */
import type { Db } from './db';
import { tidySteps } from './timeline-db';
import { addDays, isOff, type Step, type WorkCalendar } from './timeline';
import { firstStepMin, type ProposedBatch, type SampleTier } from './order-plan';
import { queueOrders, QUEUE_LINES_SQL, type QueueHeld, type QueueLine, type QueueResult, type QueueTimeline } from './production-queue';

/** 형명이 드는 시행 중인 판. 판이 없으면 dm 이 null, 장당 개수를 모르면 per_sheet 가 null */
export interface ItemPlate {
  item_id: string; code: string; dm: string | null; dm_label: string | null;
  per_sheet: number | null; sheet_min: number | null; sheet_max: number | null;
}

/** 형명마다 그 형명이 드는 시행 중인 판 - order_plan_lines 와 같은 고르기 (형명 코드 차례) */
export async function pickPlates(db: Db, itemIds: string[]): Promise<ItemPlate[]> {
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (ids.length === 0) return [];
  return db.rows<ItemPlate>(
    `select i.id::text as item_id, i.code, d.id::text as dm,
            coalesce(d.product_code, di.code) || ' ' || d.revision as dm_label,
            model_per_sheet(d.id, i.id) as per_sheet, d.sheet_min, d.sheet_max
       from item i
       /* 그 형명이 드는 현행 판 - order_plan_lines 와 같은 함수 (0196 dm_for_item) */
       left join device_master d on d.id = dm_for_item(i.id)
       left join item di on di.id = d.item_id
      where i.id = any($1::uuid[])
      order by i.code`, [ids]);
}

/* ---------------------------------------------------------------------------
   수주를 넣을 때 모자라는 자재 (0182 · 사용자 2026-11-30 «수주를 진행한다고 예측했을때 부족한 재고 수량이
   있는지 수주 입력시에 알려주면»)

   제안 배치(proposeBatches)를 같은 장수끼리 묶어 order_material_check 에 넘긴다. 같은 장수 배치는 구성표 ·
   원료 소요가 같으므로 묶어도 셈이 같고, 필요일은 그 가운데 첫 배치의 시작일이다.
--------------------------------------------------------------------------- */
export interface VirtualBatch { dm: string; item: string; sheets: number; n: number; on: string; kind: 'THIS' | 'OTHER' }

export function virtualBatches(dm: string, item: string, batches: ProposedBatch[], kind: VirtualBatch['kind']): VirtualBatch[] {
  const out = new Map<number, VirtualBatch>();
  for (const b of batches) {
    const v = out.get(b.sheets);
    if (v) { v.n += 1; if (b.startOn < v.on) v.on = b.startOn; }
    else out.set(b.sheets, { dm, item, sheets: b.sheets, n: 1, on: b.startOn, kind });
  }
  return [...out.values()];
}

export interface StockRow {
  item_id: string; code: string; name: string; type: string; uom: string; band: string | null;
  /** 이 주문 · 이미 잡힌(일정의 계획 · 진행 중 지시 · 다른 주문) · 원액 제조분 */
  this_qty: number; other_qty: number; via_qty: number; via: string | null;
  need: number; unknown: boolean; first_need_on: string | null;
  stock: number; on_order: number; next_expected_on: string | null;
  short: number; lead_days: number | null; order_by: string | null;
}

export async function orderMaterialCheck(db: Db, batches: VirtualBatch[]): Promise<StockRow[]> {
  const rows = await db.rows<{
    item_id: string; item_code: string; item_name: string; item_type: string; usage_uom: string; band: string | null;
    this_qty: string; other_qty: string; via_qty: string; via: string | null; need_qty: string; unknown: boolean;
    first_need_on: string | null; stock_qty: string; on_order_qty: string; next_expected_on: string | null;
    short_qty: string; lead_days: number | null; order_by: string | null;
  }>(`select * from order_material_check($1::jsonb)`, [JSON.stringify(batches)]);
  return rows.map((r) => ({
    item_id: r.item_id, code: r.item_code, name: r.item_name, type: r.item_type, uom: r.usage_uom, band: r.band,
    this_qty: Number(r.this_qty), other_qty: Number(r.other_qty), via_qty: Number(r.via_qty), via: r.via,
    need: Number(r.need_qty), unknown: r.unknown, first_need_on: r.first_need_on,
    stock: Number(r.stock_qty), on_order: Number(r.on_order_qty), next_expected_on: r.next_expected_on,
    short: Number(r.short_qty), lead_days: r.lead_days, order_by: r.order_by,
  }));
}

export interface DmPlanInputs {
  sized: boolean;
  tiers: SampleTier[];
  steps: Step[] | null;
  startMin: number;
  defaultGap: number | null;
}

export async function loadDmPlanInputs(db: Db, dmIds: string[], cal: WorkCalendar): Promise<Map<string, DmPlanInputs>> {
  const ids = [...new Set(dmIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await db.rows<{
    dm: string; sized: boolean; tiers: { min: number; max: number | null; samples: number }[];
    gap_from: string | null; gap_to: string | null; steps: Step[] | null;
  }>(
    `select dm.id::text as dm, dm.usable_w is not null as sized,
            coalesce((select json_agg(json_build_object('min', sp.min_qty, 'max', sp.max_qty, 'samples', sp.sample_qty)
                                      order by sp.min_qty)
                        from sample_plan sp where sp.device_master_id = dm.id), '[]'::json) as tiers,
            to_char(g.f, 'YYYY-MM-DD') as gap_from, to_char(g.l, 'YYYY-MM-DD') as gap_to,
            (select t.steps from dmr_timeline t where t.device_master_id = dm.id) as steps
       from device_master dm
       left join lateral (
         select min(pr.work_date) as f, max(pr.work_date) as l from process_record pr
          where pr.work_order_id = (select wo.id from work_order wo
                                     where wo.status = 'DONE'
                                       and wo.device_master_id in (select d2.id from device_master d2 where d2.item_id = dm.item_id)
                                       /* 표본은 끝 공정까지 간 정식 배치 - 재단에서 끝난 연구용 배치는 짧다 (연결 감사 3-5) */
                                       and not wo_is_research(wo.id) and wo_runs_to_last(wo.id)
                                     order by wo.issued_at desc limit 1)) g on true
      where dm.id = any($1::uuid[])`, [ids]);
  const out = new Map<string, DmPlanInputs>();
  for (const r of rows) {
    const steps = r.steps?.length ? tidySteps(r.steps) : null;
    let defaultGap: number | null = null;
    if (r.gap_from && r.gap_to) {
      defaultGap = 0;
      for (let day = r.gap_from; day <= r.gap_to; day = addDays(day, 1)) if (!isOff(day, cal)) defaultGap++;
    }
    out.set(r.dm, { sized: r.sized, tiers: r.tiers, steps, startMin: firstStepMin(steps), defaultGap });
  }
  return out;
}

/* ---------------------------------------------------------------------------
   생산 차례 읽기 (구역 개요 · 2026-11-30). 생산 개요가 보이고, 자재 개요가 그 차례로 모자람을 센다.

     줄       «주문에서 계획» 의 제안 대상 줄(order_plan_lines) + 출고 마감 · 판의 제품
     잡힌 것  진행 중 지시(ISSUED · IN_PROCESS · CUT - 시작일은 첫 기록일, 없으면 발행일 · 일정 탭과 같은 값)와
              지시 없는(또는 이은 지시가 취소된) 배치 계획. 지시가 이어진 계획은 지시로 한 번만 센다.
     시간표   loadDmPlanInputs - 배치 제안 · 출고 마감일 제안과 같은 값
--------------------------------------------------------------------------- */
export async function loadProductionQueue(db: Db, cal: WorkCalendar, today: string): Promise<{
  lines: QueueLine[]; held: QueueHeld[]; result: QueueResult;
}> {
  const lines = (await db.rows<{
    line_id: string; order_id: string; customer_po_no: string; customer_name: string; item_id: string; item_code: string;
    dm: string | null; product: string | null; ship_by: string | null;
    left_qty: number; covered: number; fg_stock: number;
    per_sheet: number | null; sheet_min: number | null; sheet_max: number | null;
  }>(
    QUEUE_LINES_SQL)).map((r): QueueLine => ({
    lineId: r.line_id, orderId: r.order_id, poNo: r.customer_po_no, customer: r.customer_name,
    itemId: r.item_id, itemCode: r.item_code, dm: r.dm, product: r.product, shipBy: r.ship_by,
    leftQty: r.left_qty, covered: r.covered, fgStock: r.fg_stock,
    perSheet: r.per_sheet, sheetMin: r.sheet_min, sheetMax: r.sheet_max,
  }));

  const heldRows = await db.rows<{
    kind: 'PLAN' | 'WO'; label: string; dm: string; product: string; start_on: string; start_min: number | null; line_ids: string[]; end_seq: number | null;
  }>(
    `select 'WO' as kind, wo.batch_no as label, wo.device_master_id::text as dm,
            coalesce(dm.product_code, dm.item_id::text) as product,
            to_char(coalesce((select min(pr.work_date) from process_record pr where pr.work_order_id = wo.id),
                             timezone('Asia/Seoul', wo.issued_at)::date), 'YYYY-MM-DD') as start_on,
            null::int as start_min,
            coalesce((select array_agg(x.sales_order_line_id::text) from work_order_so_line x
                       where x.work_order_id = wo.id and x.unlinked_at is null), '{}') as line_ids,
            /* 연구용이면 끝 공정 차례 - 대기열 자리는 거기까지만 잡는다 (연결 감사 3-13) */
            wo_end_seq(wo.id) as end_seq
       from work_order wo join device_master dm on dm.id = wo.device_master_id
      where wo.status in ('ISSUED', 'IN_PROCESS', 'CUT')
     union all
     select 'PLAN', p.label, p.device_master_id::text, coalesce(dm.product_code, dm.item_id::text),
            to_char(p.start_on, 'YYYY-MM-DD'), p.start_min,
            case when p.sales_order_line_id is null then '{}'::text[] else array[p.sales_order_line_id::text] end,
            null::int
       from batch_plan p
       join device_master dm on dm.id = p.device_master_id
       left join work_order wo on wo.id = p.work_order_id
       left join sales_order_line sl on sl.id = p.sales_order_line_id
       left join sales_order so on so.id = sl.sales_order_id
      where (p.work_order_id is null or wo.status = 'CANCELLED')
        /* 취소된 주문 · 줄의 계획은 자리를 잡지 않는다 - 소요(material_needs · 0177)와 같은 거름 (연결 감사 5-13) */
        and (sl.id is null or (sl.cancelled_at is null and so.cancelled_at is null))`);

  const inputs = await loadDmPlanInputs(db, [...lines.map((l) => l.dm ?? ''), ...heldRows.map((h) => h.dm)], cal);
  const timelines = new Map<string, QueueTimeline>();
  for (const [dm, v] of inputs) timelines.set(dm, { steps: v.steps, startMin: v.startMin, gapDays: v.defaultGap, tiers: v.tiers });
  const held: QueueHeld[] = heldRows.map((h) => ({
    kind: h.kind, label: h.label, dm: h.dm, product: h.product, startOn: h.start_on,
    startMin: h.start_min ?? timelines.get(h.dm)?.startMin ?? firstStepMin(null), lineIds: h.line_ids,
    endSeq: h.end_seq,
  }));
  return { lines, held, result: queueOrders({ lines, held, timelines, calendar: cal, today }) };
}

/**
 * 생산 차례에 넣은 배치를 수주 자재 셈(order_material_check)의 가상 배치로 (자재 개요). 모두 «다른 주문(OTHER)» 이다 -
 * 이 주문(THIS)이 없으면 함수가 모든 품목을 돌려준다 (0188). 날짜를 못 센 배치는 오늘로 둔다.
 */
export function queueVirtualBatches(lines: QueueLine[], result: QueueResult, today: string): VirtualBatch[] {
  const byId = new Map(lines.map((l) => [l.lineId, l]));
  const out: VirtualBatch[] = [];
  for (const o of result.lines) {
    const l = byId.get(o.lineId);
    if (!l?.dm || o.batches.length === 0) continue;
    out.push(...virtualBatches(l.dm, l.itemId,
      o.batches.map((b) => ({ sheets: b.sheets, units: b.units, samples: 0, startOn: b.startOn ?? today, workEndOn: b.workEndOn, lastOn: b.lastOn })),
      'OTHER'));
  }
  return out;
}
