import { notFound } from 'next/navigation';
import { requireUser, batchBack } from '@/lib/session';
import { withActor } from '@/lib/db';
import { fmtDate, fmtDateTime, chem } from '@/lib/fmt';
import { logPrint, printGate, viewParam } from '@/lib/print';
import { PrintDenied } from '@/components/denied';
import PrintFrame, { Sheet, SignRow, FormSheet } from '@/components/print-frame';
import { type BrForm, type FillReturn, type CutLot } from '@/lib/br-form';
import { fillOne, linkedSolution, solutionFormRows, type SolutionLink, type SolutionDoc } from '@/lib/br-sheet';
import { dayRecordPayload, dayRecordIssues, hashable, type RecRow } from '@/lib/print-payload';
import { chunkRows } from '@/lib/print-pages';
import { markFlags, flagOps, type FlagRow } from '@/lib/flag-mark';
import MarkScroll from '@/components/mark-scroll';

export const dynamic = 'force-dynamic';

/* ---------------------------------------------------------------------------
   제조기록서 (§7)

   일차 마감 시점 · 지시서 + 일차 + 작업자 단위
   배치번호, 일차·작업일, 작업자·순환자, 공정별 시작·종료,
   투입 자재 로트·수량, 재포장 수량, 작업자·생산 책임자 서명란

   인쇄하면 이 묶음이 잠긴다 (S04). 잠금 단위가 기록지 묶음 단위와 같아야
   같은 날 두 사람이 작업했을 때 각자 자기 것만 마감할 수 있다.

   순환자는 서명하지 않는다. 이름만 표시한다. 책임 주체는 작업자 하나다.
--------------------------------------------------------------------------- */

/* ---------------------------------------------------------------------------
   공정 기록이 A4 몇 장이 되는가

   쪽 번호 n / N 은 §7 이 모든 인쇄물에 요구한 항목이다. 종이가 흩어졌을 때
   몇 장짜리였는지를 그 장만 보고 알아야 한다. 그러려면 N 이 실제 매수와
   같아야 하고, 지금은 그것을 셀 사람이 여기밖에 없다.

   ── 값의 근거 ─────────────────────────────────────────────────────────────
   A4 세로 297mm 에서 위아래 여백 30mm 를 빼면 267mm 가 남는다.
   첫 장은 머리글 · 지시 내용 표 · 꼬리글이 약 115mm 를 쓰므로 공정 기록에
   150mm 가 남고, 한 줄이 투입 자재 두어 건을 담으면 약 15mm 다. 그래서 열 줄.
   이어지는 장은 표 머리글과 꼬리글만 있어 약 230mm 가 남아 열여덟 줄.

   DX2401 은 공정이 12개이므로 대개 한 장이다. 재작업 회차가 쌓인 날에만
   두 장이 된다.

   브라우저가 실제로 자르는 자리는 globals.css 의 @media print 가 정한다.
   여기 값이 그보다 넉넉해야 종이가 모자라지 않는다 - 모자란 쪽보다 남는
   쪽이 낫다.
--------------------------------------------------------------------------- */
const ROWS_FIRST = 10;
const ROWS_NEXT = 18;

/* ---------------------------------------------------------------------------
   재어 맞히지 않고 우리가 가른다 (4차 감사 B2)

   전에는 sheetsFor(records.length) 로 **몇 장이 될지 예측**하고 그 수를 종이에
   찍었다. 예측이 크면 있지도 않은 2쪽이 생기고(편철 표지가 그 수를 매수로
   옮겨 적으므로 검토자가 없는 종이를 찾는다), 작으면 브라우저가 자른 뒷장에
   배치번호도 자료 식별자도 쪽 번호도 없이 나갔다.

   §7 은 "몇 장이 될지 재어 맞히지 않는다" 고 못 박았다.

   이제 줄을 **우리가 나눠 장에 담는다.** 아래 값은 "브라우저가 몇 줄을
   넣을까" 라는 예측이 아니라 "우리가 한 장에 몇 줄을 담을까" 라는 결정이다.
   넉넉히 잡으면 장이 하나 늘 뿐이고, 늘어난 장에도 머리글과 쪽 번호가 붙는다.
--------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------
   공정 기록 표.

   장이 여럿일 때 이어지는 장이 같은 표를 다시 그린다. 그래서 함수로 뺀다.
   복제해 두면 한쪽만 고쳐져 두 장이 다른 표가 된다 (§10 "복제는 갈라진다").
--------------------------------------------------------------------------- */
function RecordTable({ rows, title }: { rows: RecRow[]; title: string }) {
  return (
      <>
        <h2 className="mt-5 text-sm font-bold text-black">{title}</h2>
        <table className="print-table mt-1.5">
          <thead>
            <tr>
              <th className="w-[5%] text-center">순번</th>
              <th className="w-[19%]">공정</th>
              <th className="w-[10%]">시작</th>
              <th className="w-[10%]">종료</th>
              <th className="w-[10%]">투입 설비</th>
              <th className="w-[31%]">투입 자재 (로트 / 수량)</th>
              <th className="w-[15%]">비고</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="text-center tnum">
                  {r.operation_seq}
                  {r.attempt > 1 && <div className="text-[9px]">{r.attempt}회차</div>}
                </td>
                <td>
                  {chem(r.operation_name)}
                  <div className="font-mono text-[9px]">{r.operation_code}</div>
                  {/*
                    * 재단 이후 공정은 제품 로트 단위다. 제조번호만 적으면 그 로트가
                    * 어떤 규격이고 몇 개인지를 다른 서류에서 찾아야 한다. 규격은
                    * 재단에서야 정해지므로 여기가 규격이 처음 확정되어 적히는 자리다.
                    */}
                  {r.product_lot_no && (
                    <div className="mt-0.5">
                      <div className="text-[9px] font-bold">
                        제조번호 <span className="font-mono">{r.product_lot_no}</span>
                      </div>
                      {r.product_item_name && (
                        <div className="text-[9px]">
                          {r.product_item_name}
                          <span className="ml-1 font-mono">{r.product_item_code}</span>
                        </div>
                      )}
                      {r.product_qty !== null && (
                        <div className="text-[9px] tnum">
                          {r.product_qty} 개
                          {r.product_sample ? ` (샘플 ${r.product_sample})` : ''}
                        </div>
                      )}
                    </div>
                  )}
                </td>
                <td className="tnum">{r.started_at ? fmtDateTime(r.started_at).slice(11) : ''}</td>
                <td className="tnum">{r.ended_at ? fmtDateTime(r.ended_at).slice(11) : ''}</td>
                {/*
                  * 설비는 비고가 아니다 (사용자 지적 2026-09-02).
                  *
                  * 전에는 재포장 수량 · 해당없음 사유와 한 칸에 섞여 있었다.
                  * 그런데 이 셋은 성격이 다르다 - 설비는 **그 공정을 무엇으로
                  * 했는가**이고, 나머지는 그 공정에 덧붙은 말이다. 밸리데이션
                  * 이력이 설비 단위로 관리되므로 (equipment_validation),
                  * 검토자가 종이에서 설비를 찾는 자리도 한 곳이어야 한다.
                  *
                  * 자료 식별자는 바뀌지 않는다 - 나르는 값이 그대로이고 놓는
                  * 자리만 옮겼다. 이미 인쇄된 종이의 대조가 깨지지 않는다.
                  */}
                <td className="font-mono">
                  {[r.equipment_id, ...(r.extra_equipment ?? [])].filter(Boolean).join(' · ')}
                </td>
                <td>
                  {/*
                    * 정정한 줄에는 그 사실을 함께 적는다. 종이에서 잘못 적은 줄을
                    * 한 줄 긋고 사유를 적는 것과 같다. 원래 값은 감사추적에 있다.
                    */}
                  {r.issues.map((x, j) => (
                    <div key={j}>
                      {x.item_name} · <span className="font-mono">{x.lot_no}</span> ·{' '}
                      <span className="tnum">{Number(x.qty)} {x.usage_uom}</span>
                      {x.amend_reason && (
                        <div className="text-[9px]">정정 · {x.amend_reason}</div>
                      )}
                    </div>
                  ))}
                  {r.steril.map((v, j) => (
                    <div key={`s${j}`} className="font-bold">
                      위탁 발송 <span className="tnum">{v.qty}</span> 개
                      <span className="ml-1.5 font-mono font-normal">{v.batch_no}</span>
                    </div>
                  ))}
                  {r.issues.length === 0 && r.steril.length === 0 && r.no_material_reason && (
                    <span>{r.no_material_reason}</span>
                  )}
                </td>
                <td>
                  {r.rework_qty ? <div className="tnum">재포장 {r.rework_qty}</div> : null}
                  {r.issues.length > 0 && r.no_material_reason && (
                    <div>{r.no_material_reason}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
    </>
  );
}

/* 열쇠(k)마다 값 목록 - 같은 열쇠가 둘이면 차례대로 (연결 감사 2-10) */
function keyed<R extends { k: string }, V>(rows: R[], pick: (r: R) => V): Map<string, V[]> {
  const m = new Map<string, V[]>();
  for (const r of rows) m.set(r.k, [...(m.get(r.k) ?? []), pick(r)]);
  return m;
}

export default async function DayRecordSheet({ params, searchParams }: {
  params: Promise<{ id: string; day: string; worker: string }>;
  searchParams: Promise<{ view?: string; hl?: string }>;
}) {
  const { id, day, worker } = await params;
  const sp = await searchParams;
  const view = viewParam(sp.view);
  const { denied } = await printGate(!!view);
  if (denied) return <PrintDenied />;
  /* 확인해 볼 항목에서 열었으면 그 항목이 가리키는 칸을 표시한다 (열람에서만 · «종류|ref») */
  return <DayRecordDoc id={id} dayNo={Number(day)} worker={worker} view={view}
                       hl={view && typeof sp.hl === 'string' ? sp.hl : undefined} />;
}

/* ---------------------------------------------------------------------------
   제조기록서 한 묶음

   낱장 발행과 묶음 발행이 같은 것을 그린다. 두 곳이 각자 그리면 갈라지고,
   종이가 정본인 시스템에서 그 어긋남은 되돌릴 수 없다 (§10).

   묶음 발행은 bare 로 부른다 - 인쇄 막대를 양식마다 내지 않는다.

   logPrint 는 여기서 부른다. **묶음 한 번에 대장 한 줄이 아니라 묶음마다 한
   줄**이 남아야 회차가 성립한다 (§7). 열 일차를 한 번에 뽑으면 열 줄이 남고
   각자 제 회차를 갖는다.
--------------------------------------------------------------------------- */
export async function DayRecordDoc({ id, dayNo, worker, bare = false, view = false, hl }: {
  id: string; dayNo: number; worker: string; bare?: boolean;
  /** 확인해 볼 항목 «종류|ref» - 그 항목이 가리키는 칸을 표시한다 (열람에서만) */
  hl?: string;
  /*
   * 열람. 묶음 발행(bare)은 받지 않는다 - 열람은 회차 하나를 여는 자리이고
   * 묶음은 여러 묶음을 한 문서로 내는 자리라 회차가 하나로 서지 않는다.
   */
  view?: boolean | number;
}) {
  const user = await requireUser();

  /*
   * 자료는 lib/print-payload 에서 온다. 인쇄물 조회가 같은 것을 읽어
   * 자료 식별자를 다시 계산하므로, 두 곳이 갈라지면 안 된다.
   */
  /* 확인해 볼 항목에서 열었을 때 관리자에게 그 공정 기록서를 고치는 길 (0155) */
  const canFix = !!hl && user.roles.some((x) => x === 'SYS_ADMIN' || x === 'PROD_MGR');
  /* 배치 화면의 확인해 볼 항목에서 열었으면 그 항목 (같은 종류 · ref · 이 일차) */
  const [hlKind, hlRef] = hl ? hl.split('|') : [];

  /* 아래 넷은 한 트랜잭션에서 읽는다 (최적화 2026-11-25 - 전에는 넷을 따로 열었다) */
  const { d, shownIssues, forced, recIds, flags, rnd } = await withActor(user.id, async (db) => ({
    d: await dayRecordPayload(db, id, dayNo, worker),
    /*
     * 종이에 찍을 투입 - 관리자 강제 투입(forced)까지 (lib/print-payload dayRecordIssues). 자료 식별자 밖이다.
     * payload 와 같은 트랜잭션에서 읽는다. 지난 회차 열람이면 그 회차를 찍은 때까지의 강제 투입만 그린다.
     */
    shownIssues: await dayRecordIssues(db, id, dayNo, worker, view
      ? (await db.val<string>(
          `select rp.printed_at::text from record_print rp
            where rp.kind = 'DAY_RECORD' and rp.work_order_id = $1 and rp.day_no = $2 and rp.worker_id = $3
              and ($4::int is null or rp.seq = $4::int)
            order by rp.seq desc limit 1`,
          [id, dayNo, worker, typeof view === 'number' ? view : null])) ?? null
      : null),
    /* 연구용 샘플인가 (0197). 자료 식별자(payload) 밖에서 읽는다 - 이미 나간 기록서의 식별자를 흔들지 않는다 */
    rnd: (await db.val<boolean>(`select wo_is_research($1)`, [id])) ?? false,
    /*
     * 관리자 정정한 칸 (0155). 칸 값은 이기되 그 줄의 작업자 · 일자를 바꾸지 않는다. 자료 식별자(payload)
     * 밖에서 읽는다 - 나간 종이의 식별자를 흔들지 않는다.
     */
    forced: await db.rows<{ k: string }>(
      /* 열쇠에 제조번호까지 - 재단 뒤 공정은 같은 공정 · 회차 기록이 로트마다 있어 정정 칸이 다른 로트 줄로 번졌다 */
      `select o.code || ':' || pr.attempt || ':' || coalesce(pl.lot_no, '') || ':' || e.doc_id || ':' || e.field as k
         from br_entry e join process_record pr on pr.id = e.process_record_id
         join dmr_operation o on o.id = pr.operation_id
         left join product_lot pl on pl.id = pr.product_lot_id
        where e.forced and pr.work_order_id = $1 and pr.day_no = $2 and pr.worker_id = $3`,
      [id, dayNo, worker]),
    recIds: canFix ? await db.rows<{ code: string; id: string; name: string }>(
      `select o.code, pr.id, o.name from process_record pr join dmr_operation o on o.id = pr.operation_id
        where pr.work_order_id = $1 and pr.day_no = $2 and pr.worker_id = $3 order by o.seq, pr.attempt`,
      [id, dayNo, worker]) : [],
    flags: hl ? await db.rows<FlagRow>(
      `select kind, detail, day_no, ref from review_flags($1)`, [id]) : [],
  }));
  const forcedKeys = new Set(forced.map((x) => x.k));
  const hlFlags: FlagRow[] = flags
    .filter((f) => f.kind === hlKind && f.ref === hlRef && (f.day_no === null || f.day_no === dayNo));

  if (!d || d.records.length === 0) notFound();
  const { head, records } = d;
  /* 배치번호 옆에 늘 붙는다 (0197) */
  const rs = rnd ? ' · 연구용 샘플' : '';
  const rotations = [...new Set(records.map((r) => r.rotation_name).filter(Boolean))];

  // 이 기록지에 걸린 위탁 멸균 배치와 규격별 발송 수량
  const sterilBatches = [
    ...new Map(
      records.flatMap((r) => r.steril).map((v) => [v.batch_no, v]),
    ).values(),
  ];
  /*
   * 이 기록지에 나오는 제품 로트를 규격별로 한 줄씩 모은다. 같은 로트가 여러
   * 공정에 걸쳐 나오므로 제조번호로 한 번만 남긴다.
   */
  const specLines = [
    ...new Map(
      records
        .filter((r) => r.product_lot_no)
        .map((r) => [r.product_lot_no!, {
          lot_no: r.product_lot_no!,
          item_code: r.product_item_code ?? '',
          item_name: r.product_item_name ?? '',
          produced: r.product_qty ?? 0,
          sample: r.product_sample ?? 0,
          steril: 0,
        }]),
    ).values(),
  ].sort((a, b) => a.item_code.localeCompare(b.item_code));

  for (const r of records) {
    if (!r.product_lot_no || r.steril.length === 0) continue;
    const line = specLines.find((l) => l.lot_no === r.product_lot_no);
    if (line) line.steril = r.steril.reduce((a, v) => a + v.qty, 0);
  }

  /* -------------------------------------------------------------------------
     회사 제조기록서(F706) 모양 (0130 · 사용자 2026-11-10 «제조기록서 모양으로»)

     공정마다 그 공정의 제조기록서 양식이 등록돼 있으면(mfg_doc.form) 그
     모양 그대로 가로 A4 로 낸다. 시스템이 아는 칸만 채우고 나머지는 종이에서
     적는다 (lib/br-form.ts). 양식이 없는 공정은 지금까지의 표로 낸다.

     자료 식별자는 바뀌지 않는다 - 담는 자료(payload)는 그대로이고 그리는
     모양만 바뀌었다. 양식 · 로트 없음 품목은 payload 밖에서 읽는다.

     ── 별첨 (2026-11-12) ────────────────────────────────────────────────
     한 공정에 양식이 둘 이상이면(F706-DX2401-03 + 별첨 F706-DX2401-03-01) 본
     기록서 뒤에 별첨을 붙인다. **별첨은 현장에서 한 칸이라도 적었을 때만** 붙는다.
     적은 칸(br)은 처음부터 양식을 가리지 않고 payload 에 들어 있었으므로 자료
     식별자는 그대로이고, 별첨 칸을 적을 수 없던 때 나간 종이는 별첨 칸이 비어
     있어 장 수 · 모양도 그대로다. 투입 · 시스템 기록은 본 기록서에만 찍는다
     (lib/br-sheet fillOne - 현장 화면과 같은 갈래).
  ------------------------------------------------------------------------- */
  const look = await withActor(user.id, async (db) => {
    const wdm = await db.one<{ product: string | null; dm: string; wo_no: string }>(
      `select dm.product_code as product, dm.id as dm, wo.wo_no from work_order wo
         join device_master dm on dm.id = wo.device_master_id where wo.id = $1`, [id]);
    const product = wdm?.product ?? null;
    const ops = [...new Set(records.map((r) => r.operation_code))];
    /* 그 지시의 제품표준서 판이 쓰는 양식 (0137 br_form_in_scope - 현장 화면과 같은 규칙) */
    const forms = product && wdm
      ? await db.rows<{ op_code: string; id: string; doc_no: string; form: BrForm }>(
          `select op_code, id, doc_no, form
             from mfg_doc
            where product_code = $1 and kind = 'BR' and form is not null
              and br_form_in_scope(device_master_id, is_current, $3::uuid)
              and op_code = any($2::text[])
            /* 공정 본 기록서가 먼저다 - 별첨(F706-…-03-01)은 번호가 길다 */
            order by op_code, length(doc_no), doc_no, revision desc`, [product, ops, wdm.dm])
      : [];
    const noLot = (await db.rows<{ code: string }>(
      `select code from item where not lot_tracked`)).map((x) => x.code);
    /*
     * 기록마다 반납한 양 (기록서 셈에서 뺀다 · 사용자 2026-11-20 «자동으로 빼기»). 자료 식별자
     * (payload) 밖에서 읽어 이미 나간 종이의 식별자는 그대로다. 차례는 payload 의 기록 차례와
     * 같게 둔다 (o.seq, attempt, 제조번호, pr.id) - 칸 하나하나가 같은 기록을 가리켜야 한다.
     */
    const returns = keyed(await db.rows<{ k: string; returns: FillReturn[] }>(
      `select o.code || ':' || pr.attempt || ':' || coalesce(pl.lot_no, '') as k,
              coalesce((
                select json_agg(json_build_object(
                  'item_code', i.code, 'item_name', i.name, 'lot_no', ml.lot_no,
                  'qty', sm.qty::text, 'usage_uom', i.usage_uom) order by i.code, ml.lot_no, sm.qty)
                  from stock_movement sm
                  join material_issue mi on mi.id = sm.material_issue_id
                  join material_lot ml on ml.id = mi.material_lot_id
                  join item i on i.id = ml.item_id
                 where mi.process_record_id = pr.id and sm.type = 'RETURN'), '[]'::json) as returns
         from process_record pr
         join dmr_operation o on o.id = pr.operation_id
         left join product_lot pl on pl.id = pr.product_lot_id
        where pr.work_order_id = $1 and pr.day_no = $2 and pr.worker_id = $3
        order by o.seq, pr.attempt, pl.lot_no nulls first, pr.id`, [id, dayNo, worker]), (x) => x.returns);
    /*
     * 기록마다 투입된 원액 로트 (본 기록서 «관리번호 부여» 칸의 처음 값) 와, 별첨(PBS 제조기록서)이
     * 따를 원액 로트들의 제조 기록 (사용자 2026-11-20 «PBS 제조기록서랑 연동»). 자료 식별자 밖이다.
     */
    const solLots = keyed(await db.rows<{ k: string; lots: string[] }>(
      `select o.code || ':' || pr.attempt || ':' || coalesce(pl.lot_no, '') as k,
              coalesce((select array_agg(distinct ml.lot_no order by ml.lot_no)
                          from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
                         where mi.process_record_id = pr.id and ml.made_on is not null), '{}') as lots
         from process_record pr
         join dmr_operation o on o.id = pr.operation_id
         left join product_lot pl on pl.id = pr.product_lot_id
        where pr.work_order_id = $1 and pr.day_no = $2 and pr.worker_id = $3
        order by o.seq, pr.attempt, pl.lot_no nulls first, pr.id`, [id, dayNo, worker]), (x) => x.lots);
    /* 원액 로트에 적은 PBS 제조기록서 칸 (0145). 로트 → 양식 → 칸 자리 */
    const solEntries = new Map<string, Record<string, Record<string, { value: string; by: string; at: string }>>>();
    for (const e of await db.rows<{ lot: string; doc_id: string; field: string; value: string; by: string; at: string }>(
      `select e.material_lot_id as lot, e.doc_id, e.field, e.value, u.full_name as by,
              to_char(timezone('Asia/Seoul', e.entered_at), 'YYYY-MM-DD') as at
         from solution_br_entry e join app_user u on u.id = e.entered_by
        where e.value <> ''`)) {
      const byDoc = solEntries.get(e.lot) ?? {};
      (byDoc[e.doc_id] ??= {})[e.field] = { value: e.value, by: e.by, at: e.at };
      solEntries.set(e.lot, byDoc);
    }
    /* 원액 로트가 적는 양식 - 별첨은 배치 판의 양식이 아니라 이 양식으로 그린다 (정밀 점검 C · lib/br-sheet) */
    const solForms = new Map<string, Record<string, SolutionDoc>>();
    for (const { lot_id: lot, ...f } of await solutionFormRows(db, null)) {
      solForms.set(lot, { ...(solForms.get(lot) ?? {}), [f.doc_no]: f });
    }
    const solutions = new Map<string, SolutionLink>();
    for (const x of await db.rows<SolutionLink['info'] & { id: string; inputs: SolutionLink['inputs'] }>(
      `select ml.id, ml.lot_no, ml.made_on::text as made_on, u.full_name as maker,
              coalesce((select json_agg(json_build_object(
                         'item_code', v.item_code, 'item_name', v.item_name, 'lot_no', v.material_lot_no,
                         'qty', v.qty::text, 'usage_uom', v.usage_uom, 'amend_reason', null)
                         order by v.item_code, v.material_lot_no)
                          from v_solution_input v where v.solution_lot_id = ml.id), '[]'::json) as inputs
         from material_lot ml left join app_user u on u.id = ml.registered_by
        where ml.made_on is not null`)) {
      solutions.set(x.lot_no, {
        info: { lot_no: x.lot_no, made_on: x.made_on, maker: x.maker }, inputs: x.inputs,
        lotId: x.id, entries: solEntries.get(x.id) ?? {}, forms: solForms.get(x.id) ?? {},
      });
    }
    /* 그 배치의 제품 로트 - 재단 줄 «제조번호 · 모델명 · 수량» 의 처음 값 (사용자 2026-11-25). 자료 식별자 밖이다 */
    const cutLots = await db.rows<CutLot>(
      `select pl.lot_no, i.code, pl.qty_produced as qty
         from product_lot pl join item i on i.id = pl.item_id
        where pl.work_order_id = $1
        order by pl.lot_no`, [id]);
    return { forms, noLot, woNo: wdm?.wo_no ?? null, returns, solLots, solutions, cutLots };
  });
  /*
   * 종이에 그리는 기록 (사용자 2026-12-03 «재발행 버튼 누르면 고쳐진 제조기록서가 불러와지질않네?»). payload
   * 의 투입은 forced 를 빼므로 잠긴 일차를 강제 투입으로 고쳐도 종이에 오르지 않았다. 그리는 데는 forced 까지
   * 든 투입을 쓰고, 자료 식별자(logPrint payload)는 아래에서 records 그대로 낸다. 같은 기록인지(공정 · 회차 ·
   * 제조번호)를 보고 잇는다 - 어긋나면 payload 의 투입 그대로.
   */
  const shown: RecRow[] = records.map((r, i) => {
    const s = shownIssues[i];
    return s && s.operation_code === r.operation_code && s.attempt === r.attempt
      && (s.product_lot_no ?? null) === (r.product_lot_no ?? null) ? { ...r, issues: s.issues } : r;
  });
  /* 지난 회차 열람에서 그 종이를 찍은 뒤 더한 강제 투입 - 그리지 않고 화면에만 알린다 */
  const later = shownIssues.reduce((a, s) => a + (s.later ?? 0), 0);
  const laterNote = later > 0 ? (
    <div className="no-print mx-auto mb-5 max-w-[210mm] rounded-lg border border-warn/40 bg-warn-bg px-4 py-3">
      <p className="text-sm leading-relaxed text-ink">
        이 종이를 찍은 뒤 관리자 투입 <b>{later}</b>건이 더해졌습니다. 이 화면은 그 종이대로 그 줄을 빼고 그립니다.
        재발행하면 새 종이에 오릅니다.
      </p>
    </div>
  ) : null;

  /* 줄을 장에 나눠 담는다. 장 수가 곧 pages 다 - 예측이 아니라 결과다 */
  const pageRows = chunkRows(shown, ROWS_FIRST, ROWS_NEXT);
  const sheetCount = pageRows.length + (specLines.length > 0 ? 1 : 0);
  /* 공정마다 양식 차례 - 본 기록서가 처음 */
  const formsOf = new Map<string, typeof look.forms>();
  for (const f of look.forms) formsOf.set(f.op_code, [...(formsOf.get(f.op_code) ?? []), f]);
  let marked = 0;
  /* 두 번째 트랜잭션에서 읽은 반납 · 원액 로트를 같은 기록(공정 · 회차 · 제조번호)에 잇는다. 차례 번호로 잇던 것을
     열쇠로 - 두 조회 사이에 기록이 하나 생겨도 다른 줄의 것이 찍히지 않는다 (연결 감사 2-10) */
  const taken = new Map<string, number>();
  const nth = (r: RecRow) => {
    const k = `${r.operation_code}:${r.attempt}:${r.product_lot_no ?? ''}`;
    const n = taken.get(k) ?? 0;
    taken.set(k, n + 1);
    return { k, n };
  };
  const plans = shown.flatMap((r) => {
    const at = nth(r);
    const docs = formsOf.get(r.operation_code);
    if (!docs?.length) return [];
    /*
     * 특이사항 칸에는 적힌 기록만 (사용자 2026-11-20 «시스템 기록에 대한 특이 사항은 언급하지 말것. 작성된
     * 기록에서의 문제만을 언급할것»). 전에는 «시스템 기록 · 시작 · 종료 · 회차 · 설비», 순환자, 제조번호,
     * 위탁 발송을 시스템이 적었다. 작업자가 마감 때 적은 재포장 수량 · 자재 미사용 사유만 남긴다.
     */
    const notes = [
      r.rework_qty ? `재포장 ${r.rework_qty}` : '',
      r.no_material_reason ? `자재 미사용 사유 · ${r.no_material_reason}` : '',
    ].filter(Boolean);
    const base = {
      batchNo: head.batch_no,
      /* 개정안 양식 머리표 (0137). 자료 식별자(payload)에는 넣지 않는다 - 지시서 번호는 이미 지시서에 찍힌다 */
      woNo: look.woNo,
      productLotNo: r.product_lot_no, productModel: r.product_item_code,
      rawItemCode: head.raw_item_code, rawLotNo: head.raw_lot_no,
      sheets: head.sheet_count, loadUnit: head.load_unit,
      worker: head.worker_name, workDate: fmtDate(head.work_date),
      issues: r.issues, returns: look.returns.get(at.k)?.[at.n] ?? [], noLotCodes: look.noLot,
      equipment: r.equipment_id, extraEquipment: r.extra_equipment ?? null, notes,
      solutionLots: look.solLots.get(at.k)?.[at.n] ?? [],
      cutLots: look.cutLots,
    };
    /* 현장에서 적은 칸 (0132) - 그 양식에 적힌 것만 */
    const entriesOf = (docId: string) => Object.fromEntries((r.br ?? [])
      .filter((e) => e.doc === docId)
      .map((e) => [e.field, { value: e.value, by: e.by, at: e.at,
        forced: forcedKeys.has(`${r.operation_code}:${r.attempt}:${r.product_lot_no ?? ''}:${docId}:${e.field}`) || undefined }]));
    /* 본 기록서를 먼저 채워 «관리번호 부여» 칸이 가리키는 원액 로트를 안다 (현장 화면과 같은 갈래) */
    const main = fillOne(docs[0].form, { ...base, entries: entriesOf(docs[0].id) }, false);
    const linked = linkedSolution(main.pages);
    const sol = linked ? look.solutions.get(linked) ?? null : null;
    return docs.flatMap((doc, i) => {
      /*
       * 별첨이 원액 로트를 따르면 그 로트에 적은 칸을, 그 로트가 적는 양식으로 (0145 · 정밀 점검 C).
       * 판마다 양식 칸 자리가 달라 배치 판의 양식으로 그리면 원액 칸이 비었다.
       */
      const sdoc = i > 0 && sol ? (sol.forms?.[doc.doc_no] ?? doc) : doc;
      const entries = i > 0 && sol ? (sol.entries?.[sdoc.id] ?? {}) : entriesOf(doc.id);
      /* 별첨은 적은 칸이 있거나 따르는 원액 로트가 있을 때만 (위 머리말 · PBS 제조기록서 연동) */
      if (i > 0 && Object.keys(entries).length === 0 && !sol) return [];
      const filled = i === 0 ? main : fillOne(sdoc.form, { ...base, entries }, true, sol);
      if (hlFlags.length) marked += markFlags(filled.pages, r.operation_code, hlFlags);
      return [{ r, size: sdoc.form.page, pages: filled.pages, lost: filled.lost }];
    });
  });
  const plain = shown.filter((r) => !formsOf.has(r.operation_code));
  const plainPages = plain.length ? chunkRows(plain, ROWS_FIRST, ROWS_NEXT) : [];
  const formPages = plans.reduce((a, p) => a + p.pages.length, 0);
  /*
   * 회사 양식 기록서에는 시스템이 서명 장(«제조기록서 확인») · 서명란을 덧붙이지 않는다 (사용자 2026-11-20
   * «이부분은 인쇄에 들어갈 필요가 없는데?? 품질에서 제공한 제조기록서 양식이 아니잖아»). 양식의 줄마다
   * 작업(검사)자 · 일자 · 확인자 칸이 서명 자리다. 양식이 없는 공정의 시스템 표는 그대로 서명란을 단다.
   */
  /*
   * 생산 규격 기록지(시스템이 만든 장)도 회사 양식 기록서에는 붙이지 않는다 (사용자 2026-11-20 «Remove it
   * too»). 제조번호 · 형명 · 수량은 재단 양식의 표와 각 장의 시스템 기록 줄에 있다.
   */
  const formSheetCount = formPages + plainPages.length;

  /* -------------------------------------------------------------------------
     뽑을 수 없으면 그 까닭을 종이 대신 화면으로 말한다

     인쇄가 곧 마감이다 (S04). 그런데 종료 시각이 없는 공정이 있으면 마감이
     거부된다 (0085) - 마감하면 그 칸이 영영 비기 때문이고, 맞는 거부다.

     ── 기다리지 않고 먼저 본다 (2026-09-16) ────────────────────────────────
     전에는 logPrint 가 던지는 거절을 잡아 이 안내를 냈다. 여는 것이 곧 발행이라
     그 자리에서 거절이 올라왔기 때문이다.

     이제 여는 것은 잠그지 않으므로 거절도 없다. 그대로 두면 **인쇄 단추를 누를
     때까지 아무도 모르고**, 그때는 단추 옆 한 줄로 밖에 말하지 못한다 - 어느
     공정이 비었는지가 빠진다.

     그래서 자료에서 직접 본다. 답은 처음부터 여기 있었고 기다릴 것이 없었다.

     열람은 막지 않는다. 이미 나간 종이를 다시 보는 자리다.

     판정하지 않는다. 무엇이 잘못됐다고 말하지 않고 **무엇이 비어 있어서
     아직 종이가 될 수 없는지**만 적는다 (§8.5).
  ------------------------------------------------------------------------- */
  const unclosed = view ? [] : records.filter((r) => !r.ended_at);
  if (unclosed.length > 0) {
    const open = unclosed;
    return (
      <main className="mx-auto max-w-2xl px-6 py-16">
        <h1 className="text-xl font-bold text-ink">아직 기록서가 될 수 없습니다</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          배치 <b className="text-ink">{head.batch_no}</b> · {dayNo}일차 ·{' '}
          {head.worker_name} 의 기록에 <b className="text-ink">종료 시각이 빈 공정</b>이
          있습니다. 기록서를 뽑으면 그 묶음이 잠기고
          <b className="text-ink"> 그 칸은 영영 빈 채로 남습니다.</b>
        </p>
        {open.length > 0 && (
          <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-ink">
            {open.map((r, i) => (
              <li key={i}>
                {chem(r.operation_name)}
                <span className="ml-1.5 font-mono text-xs text-muted">{r.operation_code}</span>
                {r.attempt > 1 && <span className="ml-1.5 text-xs">{r.attempt}회차</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-sm leading-relaxed text-muted">
          현장 화면에서 그 공정을 마감하면 됩니다. 작업자가 자리에 없으면
          배치 화면의 <b className="text-ink">대신 마감</b>으로 생산관리자가 풉니다.
        </p>
        <div className="mt-6 flex gap-2">
          <a href={`/production/${id}`} className="btn-ghost">배치로</a>
          <a href={`/print/day-record/${id}/all`} className="btn-quiet">
            지금까지의 기록 보기
          </a>
        </div>
      </main>
    );
  }

  const meta = await logPrint({
    view,
    /* 여는 것은 미리보기다. 회차는 인쇄 단추가 올린다 (2026-09-16) */
    preview: !view,
    actorId: user.id, actorName: user.full_name, kind: 'DAY_RECORD',
    workOrderId: id, dayNo, workerId: worker,
    payload: hashable({ head, records }),
    pages: plans.length > 0 ? formSheetCount : sheetCount,
    lockDay: true,
  });

  /* 생산 규격 기록지 한 장. 세로 양식과 회사 양식 두 갈래가 같은 장을 쓴다 */
  const specSheet = (page: number) => (
          <Sheet meta={meta} page={page}
                 title="생산 규격 기록지"
                 subtitle={<>배치 {head.batch_no}{rs} · {dayNo}일차 · {head.worker_name}</>}>
            <table className="print-table">
              <tbody>
                <tr>
                  <th className="w-[15%]">배치번호</th>
                  <td className="w-[35%] font-mono font-bold">{head.batch_no}</td>
                  <th className="w-[15%]">원재료 로트</th>
                  <td className="w-[35%] font-mono">{head.raw_lot_no}</td>
                </tr>
                <tr>
                  <th>제품</th>
                  <td>{head.item_name}</td>
                  <th>장입 수량</th>
                  <td className="tnum">{head.sheet_count} {head.load_unit ?? ''}</td>
                </tr>
              </tbody>
            </table>

            <h2 className="mt-5 text-sm font-bold text-black">규격별 생산 수량</h2>
            <table className="print-table mt-1.5">
              <thead>
                <tr>
                  <th className="w-[18%]">제조번호</th>
                  <th className="w-[18%]">모델명</th>
                  <th className="w-[26%]">규격</th>
                  <th className="w-[10%] text-right">생산</th>
                  <th className="w-[10%] text-right">샘플</th>
                  <th className="w-[18%] text-right">멸균 발송</th>
                </tr>
              </thead>
              <tbody>
                {specLines.map((l) => (
                  <tr key={l.lot_no}>
                    <td className="font-mono font-bold">{l.lot_no}</td>
                    <td className="font-mono">{l.item_code}</td>
                    <td>{l.item_name}</td>
                    <td className="text-right tnum">{l.produced}</td>
                    <td className="text-right tnum">{l.sample || ''}</td>
                    <td className="text-right tnum font-bold">{l.steril || ''}</td>
                  </tr>
                ))}
                <tr>
                  <th colSpan={3} className="text-right">합계</th>
                  <td className="text-right tnum font-bold">
                    {specLines.reduce((a, l) => a + l.produced, 0)}
                  </td>
                  <td className="text-right tnum">
                    {specLines.reduce((a, l) => a + l.sample, 0) || ''}
                  </td>
                  <td className="text-right tnum font-bold">
                    {specLines.reduce((a, l) => a + l.steril, 0) || ''}
                  </td>
                </tr>
              </tbody>
            </table>

            {sterilBatches.length > 0 && (
              <>
                <h2 className="mt-5 text-sm font-bold text-black">위탁 멸균</h2>
                {sterilBatches.map((b) => (
                  <table key={b.batch_no} className="print-table mt-1.5">
                    <tbody>
                      <tr>
                        <th className="w-[15%]">멸균 배치</th>
                        <td className="w-[35%] font-mono font-bold">{b.batch_no}</td>
                        <th className="w-[15%]">위탁 업체</th>
                        <td className="w-[35%]">{b.vendor_name}</td>
                      </tr>
                      <tr>
                        <th>발송일</th>
                        <td className="tnum">{b.shipped_at ? fmtDate(b.shipped_at) : ''}</td>
                        <th>멸균 성적서</th>
                        <td className="font-mono">{b.cert_no ?? ''}</td>
                      </tr>
                    </tbody>
                  </table>
                ))}
              </>
            )}

            <p className="mt-3 text-[10px] leading-relaxed text-black">
              규격은 {head.split_op ?? '제조번호 부여'} 공정에서 확정됩니다. 이 표의 수량은
              그 결과이며 시스템이 판정한 값이 아닙니다.
            </p>

            <SignRow roles={['작업자', '생산 책임자']} />
          </Sheet>
  );

  if (plans.length > 0) {
    let n = 0;
    const caption = <>배치 {head.batch_no}{rs} · {dayNo}일차 · {head.worker_name}</>;
    return (
      <PrintFrame
        raw
        bare={bare}
        meta={meta}
        title="제조기록서"
        subtitle={caption}
        back={batchBack(user, id)}
      >
        {/* 확인해 볼 항목에서 열었을 때 - 그 항목과 표시한 칸 (화면에서만) */}
        {hlFlags.length > 0 && (
          <div className="no-print mx-auto mb-5 max-w-[210mm] rounded-lg border border-danger/40 bg-danger-bg px-4 py-3">
            <p className="text-sm font-semibold text-ink">확인해 볼 항목</p>
            <ul className="mt-1 space-y-0.5 text-sm leading-relaxed text-ink">
              {hlFlags.map((f, i) => <li key={i}><b>{f.kind}</b> · {chem(f.detail)}</li>)}
            </ul>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              {marked > 0
                ? <>기록서에서 이 항목이 가리키는 칸 <b className="text-ink">{marked}</b>곳을 붉게 표시했습니다.</>
                : plans.some((p) => hlFlags.some((f) => flagOps(f).has(p.r.operation_code)))
                  ? '기록서에서 짚을 칸을 찾지 못했습니다.'
                  : '이 항목의 공정은 이 기록서에 없습니다.'}
            </p>
            {recIds.filter((x) => hlFlags.some((f) => flagOps(f).has(x.code))).map((x) => (
              <a key={x.id} href={`/production/${id}/record/${x.id}`} className="btn-ghost mt-2 mr-2">
                {chem(x.name)} 기록서 고치기
              </a>
            ))}
            <MarkScroll />
          </div>
        )}
        {laterNote}
        {plans.flatMap((p, k) => p.pages.map((pg, i) => {
          n += 1;
          return (
            <FormSheet key={`${k}-${i}`} meta={meta} page={pg} size={p.size}
                       formPage={{ n: i + 1, of: p.pages.length }}
                       sheet={{ n, of: formSheetCount }}
                       caption={caption}
                       extra={i === p.pages.length - 1 ? p.lost : undefined} />
          );
        }))}

        {/* 양식이 없는 공정은 지금까지의 표로 */}
        {plainPages.map((rows, k) => {
          n += 1;
          const lastPlain = k === plainPages.length - 1;
          return (
            <Sheet key={`p${k}`} meta={meta} page={n}
                   title="제조기록서"
                   subtitle={<>{caption} · 양식이 등록되지 않은 공정</>}>
              <RecordTable rows={rows} title="공정 기록" />
              {lastPlain && <SignRow roles={['작업자', '생산 책임자']} />}
            </Sheet>
          );
        })}

      </PrintFrame>
    );
  }

  return (
    <PrintFrame
      bare={bare}
      meta={meta}
      title="제조기록서"
      subtitle={<>배치 {head.batch_no}{rs} · {dayNo}일차 · {head.worker_name}</>}
      back={batchBack(user, id)}
      after={<>
        {/*
          * 이어지는 장. 줄이 한 장에 안 담기면 여기서 장을 더 낸다.
          * 예측이 아니라 우리가 나눈 결과이므로 쪽 번호가 실제와 어긋날 수 없다.
          */}
        {pageRows.slice(1).map((rows, k) => (
          <Sheet key={k} meta={meta} page={k + 2}
                 title="제조기록서"
                 subtitle={<>배치 {head.batch_no}{rs} · {dayNo}일차 · {head.worker_name} · 이어짐</>}>
            <RecordTable rows={rows} title="공정 기록 (이어짐)" />
          </Sheet>
        ))}
        {specLines.length > 0 ? (
        /*
          * 생산 규격 기록지.
          *
          * 규격은 재단에서야 정해진다. 그전 공정은 배치 하나로 흐르고, 재단
          * 뒤로는 규격별로 갈려 각자 제조번호를 갖는다. 그래서 규격 내역을
          * 공정 기록 사이에 끼워 넣으면 같은 배치가 여러 건인 것처럼 읽힌다.
          * 장을 나눠 뒤에 붙인다.
          */
        specSheet(sheetCount)
      ) : null}
      </>}
    >
      {laterNote}
      <table className="print-table">
        <tbody>
          <tr>
            <th className="w-[15%]">배치번호</th>
            <td className="w-[35%] font-mono font-bold">{head.batch_no}</td>
            <th className="w-[15%]">일차 / 작업일</th>
            <td className="w-[35%] tnum">
              {dayNo}일차 / {fmtDate(head.work_date)}
            </td>
          </tr>
          <tr>
            <th>제품</th>
            <td>{head.item_name} ({head.item_code})</td>
            <th>제품표준서 개정</th>
            <td className="font-mono">{head.dmr_revision}</td>
          </tr>
          <tr>
            <th>원재료 로트</th>
            <td className="font-mono font-bold">
              {head.raw_lot_no}
              <span className="ml-1.5 font-sans font-normal">({head.raw_item_code})</span>
            </td>
            <th>장입 수량{head.raw_thickness ? ' / 구간' : ''}</th>
            <td className="tnum">
              {head.sheet_count} {head.load_unit ?? ''}
              {head.raw_thickness && <> / {head.raw_thickness}</>}
            </td>
          </tr>
          <tr>
            <th>원재료 공급자</th>
            <td>
              {head.raw_supplier}
              <span className="ml-1.5 font-mono text-[10px]">{head.supplier_lot_no}</span>
            </td>
            <th>성적서</th>
            <td>
              <span className="font-mono">{head.raw_coa_no}</span>
              <span className="ml-1.5 tnum">{fmtDate(head.raw_coa_date)}</span>
            </td>
          </tr>
          <tr>
            <th>작업자</th>
            <td className="font-bold">{head.worker_name}</td>
            <th>순환자</th>
            <td>{rotations.length ? rotations.join(', ') : ''}</td>
          </tr>
        </tbody>
      </table>

      <RecordTable rows={pageRows[0]} title="공정 기록" />

      <p className="mt-2 text-[10px] leading-relaxed text-black">
        여기 적힌 것은 실제로 수행하고 투입한 내용입니다. 작업 지시서의 예정과 달라도
        시스템이 보정하지 않습니다. 순환자는 서명하지 않으며 이름만 표시합니다.
      </p>

      {/*
        * 작업자 옆에 생산 책임자를 둔다 (사용자 결정 2026-08-31).
        *
        * 본지에는 작업자만 있고 붙어 나가는 규격 기록지에만 생산 책임자가 있어,
        * 같은 묶음의 두 장이 서로 다른 결재선을 그리고 있었다. 종이가 정본인
        * 시스템에서 그 어긋남은 "누가 이 기록을 확인했는가" 에 두 개의 답이
        * 있다는 뜻이 된다.
        *
        * 시스템은 여기서도 판정하지 않는다 (§1). 빈 칸을 인쇄할 뿐이고 확인은
        * 사람이 종이 위에서 한다. 순환자는 여전히 서명하지 않는다 (§7).
        */}
      <SignRow roles={['작업자', '생산 책임자']} />
    </PrintFrame>
  );
}
