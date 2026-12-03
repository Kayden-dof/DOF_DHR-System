import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { withActor } from '@/lib/db';
import { fmtDate } from '@/lib/fmt';
import { logPrint, printGate, viewParam, pastPrintLots } from '@/lib/print';
import { PrintDenied } from '@/components/denied';
import PrintFrame from '@/components/print-frame';

export const dynamic = 'force-dynamic';

/* ---------------------------------------------------------------------------
   출하 승인 요청서 (§7)

   출하 전 · 배치 안에서 고른 제품 로트 묶음 단위.

   처음에는 로트 하나에 잔여 전량을 자동으로 실어 발행했는데, 실제 업무는
   배치에서 생산된 규격들을 보고 미출고 잔여 중 무엇을 몇 개 요청할지 골라서
   품질책임자에게 가져간다 (사용자 지시 2026-08-27). 화면에서 고른 선택이
   이 주소의 sel 에 실려 오고, 그 내용 그대로 한 장에 발행된다.

   요청서 번호는 RR-{배치번호}-{발행회차} 다. 인쇄 회차가 배치·양식별로
   원자적으로 증가하므로 별도 채번 없이 유일하다. 출고를 기록할 때 이 번호를
   옮겨 적어, 어느 종이로 승인된 출고인지가 이어진다.

   판정란은 비워서 인쇄한다. 시스템은 판정하지 않는다 (§1).
--------------------------------------------------------------------------- */

interface Head {
  batch_no: string; wo_no: string; item_name: string; raw_lot_no: string;
}

interface Row {
  id: string; lot_no: string; item_code: string; item_name: string;
  qty_produced: number; qty_sample: number; qty_available: number;
  manufactured_on: string; expiry_date: string;
  shipped: number; steril_cert: string | null; spec: string; shelf_basis: string;
  /** 요청 대장 인계 · 불량 (v_lot_outflow 0206) - 잔여가 생산 - 기출고와 다른 까닭. 자료 식별자 밖 */
  handed: number; scrapped: number;
}

/* 규격 문구는 DB 의 spec_label() 하나에서만 만든다 (0057 · 3차 검수 결함 1) */

/** sel=로트id:수량,로트id:수량 를 푼다. 형식이 어긋난 조각은 버린다. */
function parseSel(sel: string | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const part of (sel ?? '').split(',')) {
    const m = part.match(/^([0-9a-f-]{36}):(\d+)$/);
    if (m && Number(m[2]) > 0) out.set(m[1], Number(m[2]));
  }
  return out;
}

export default async function ReleaseRequestSheet({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sel?: string; view?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const view = viewParam(sp.view);
  const { denied } = await printGate(!!view);
  if (denied) return <PrintDenied />;
  const user = await requireUser();

  /*
   * 무엇이 담겼는가를 어디서 읽는가 (0105).
   *
   *   발행 - 화면에서 고른 것이 주소의 sel 로 온다
   *   열람 - **대장에서 읽는다.** 그때 나간 종이가 무엇을 요청했는지는
   *          record_print_lot 에 남아 있다
   *
   * 열람에서 주소를 다시 읽지 않는다. 읽으면 주소를 손으로 고쳐 그때와 다른
   * 종이를 "그때 그것" 으로 보이게 할 수 있다.
   */
  const sel = view
    ? await pastPrintLots({
        actorId: user.id, kind: 'RELEASE_REQUEST', workOrderId: id,
        seq: typeof view === 'number' ? view : null,
      })
    : parseSel(sp.sel);

  /*
   * 열람인데 담긴 내용이 없다 - 0105 이전에 나간 종이다. 지어내지 않는다.
   * 그때 무엇을 요청했는지는 종이에만 있다.
   */
  if (view && sel.size === 0) {
    return (
      <div className="mx-auto max-w-[210mm] px-4 py-10">
        <div className="card px-4 py-6">
          <h1 className="text-sm font-bold text-ink">출하 승인 요청서</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink">
            이 회차에 무엇이 담겼는지가 대장에 남아 있지 않습니다.
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            담긴 제품 로트와 수량을 기록하기 시작한 것은 2026-09-09 부터입니다
            (0105). 그 전에 나간 종이는 종이로 확인하십시오.
          </p>
          <a href="/shipping" className="btn-ghost mt-4">돌아가기</a>
        </div>
      </div>
    );
  }
  if (sel.size === 0) notFound();

  const d = await withActor(user.id, async (db) => {
    const head = await db.one<Head>(
      `select wo.batch_no, wo.wo_no, i.name as item_name, ml.lot_no as raw_lot_no
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
         join material_lot ml on ml.id = wo.material_lot_id
        where wo.id = $1`, [id]);
    if (!head) return null;

    // 이 배치의 로트만 받는다. 다른 배치 로트가 섞여 들어오면 조용히 떨어진다
    const rows = await db.rows<Row>(
      `select pl.id, pl.lot_no, i.code as item_code, i.name as item_name,
              spec_label(i.code) as spec,
              shelf_life_basis(pl.shelf_life_ref, pl.item_id) as shelf_basis,
              pl.qty_produced, pl.qty_sample, pl.qty_available,
              pl.manufactured_on, pl.expiry_date,
              o.shipped, o.handed, o.scrapped,
              (select sb.cert_no from steril_batch_lot sbl
                 join steril_batch sb on sb.id = sbl.steril_batch_id
                where sbl.product_lot_id = pl.id and sb.cert_no is not null
                order by sb.received_at desc limit 1) as steril_cert
         from product_lot pl
         join item i on i.id = pl.item_id
         join v_lot_outflow o on o.product_lot_id = pl.id
        where pl.work_order_id = $1 and pl.id = any($2::uuid[])
          and not pl_is_research(pl.id)   -- 연구용 샘플은 출하 승인을 요청하지 않는다 (0197)
        order by i.code`, [id, [...sel.keys()]]);
    return { head, rows };
  });

  if (!d || d.rows.length === 0) notFound();
  const { head, rows } = d;
  const total = rows.reduce((a, r) => a + (sel.get(r.id) ?? 0), 0);

  const meta = await logPrint({
    view,
    /* 여는 것은 미리보기다. 회차는 인쇄 단추가 올린다 (2026-09-16) */
    preview: !view,
    actorId: user.id, actorName: user.full_name, kind: 'RELEASE_REQUEST',
    workOrderId: id,
    payload: { head, rows: rows.map((r) => ({ lot: r.lot_no, qty: sel.get(r.id) })) },
    /*
     * 그 종이에 담긴 것을 대장에도 남긴다 (0105). 전에는 주소에만 있어서,
     * 발행하고 나면 그 요청서가 무엇을 요청했는지 시스템이 몰랐다.
     */
    lots: rows.map((r) => ({ productLotId: r.id, qty: sel.get(r.id) ?? 0 })),
  });

  /*
   * 요청서 번호. 발행하는 순간 DB 가 정해 대장에 남긴 값을 그대로 쓴다 (0111).
   *
   * 전에는 여기서 조합했고, 편철 표지 · 출고 화면 · 시드가 같은 형식을 각자
   * 한 번씩 더 적고 있었다. 형식이 한 곳에서만 나와야 갈라지지 않는다 (§10).
   * 열람일 때는 그때 그 종이에 찍힌 값이 온다.
   */
  const requestNo = meta.docNo ?? '';

  return (
    <PrintFrame
      meta={meta}
      title="출하 승인 요청서"
      subtitle={<>요청서 번호 <b className="font-mono">{requestNo}</b> · 배치 {head.batch_no}</>}
      back="/shipping"
    >
      <table className="print-table">
        <tbody>
          <tr>
            <th className="w-[18%]">요청서 번호</th>
            <td className="w-[32%] font-mono text-base font-bold">{requestNo}</td>
            <th className="w-[18%]">배치번호</th>
            <td className="w-[32%] font-mono font-bold">{head.batch_no}</td>
          </tr>
          <tr>
            <th>제품명</th>
            <td className="font-bold">{head.item_name}</td>
            <th>지시서번호</th>
            <td className="font-mono">{head.wo_no}</td>
          </tr>
          <tr>
            <th>원재료 로트</th>
            <td className="font-mono">{head.raw_lot_no}</td>
            <th>요청 로트 수</th>
            <td className="tnum">{rows.length}건 · 합계 {total}개</td>
          </tr>
        </tbody>
      </table>

      <h2 className="mt-5 text-sm font-bold text-black">요청 내용</h2>
      <table className="print-table mt-1.5">
        <thead>
          <tr>
            <th className="w-[15%]">제조번호</th>
            <th className="w-[21%]">모델명 · 규격</th>
            <th className="w-[10%]">제조일</th>
            <th className="w-[10%]">유효기한</th>
            <th className="w-[8%] text-right">생산</th>
            <th className="w-[8%] text-right">기출고</th>
            <th className="w-[8%] text-right">잔여</th>
            <th className="w-[9%] text-right">요청 수량</th>
            <th className="w-[11%]">멸균 성적서</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="font-mono font-bold">{r.lot_no}</td>
              <td>
                <div className="font-mono font-bold">{r.item_code}</div>
                <div className="text-[10px]">{r.spec}</div>
              </td>
              <td className="tnum">{fmtDate(r.manufactured_on)}</td>
              {/*
                * 유효기한 밑에 그 근거를 적는다. 품질책임자가 이 종이 위에
                * 서명하는데, 무엇에 근거한 기한인지가 종이에 없으면 물어볼
                * 곳이 없다 (3차 검수 결함 5).
                */}
              <td className="tnum font-bold">{fmtDate(r.expiry_date)}
                <div className="text-[8px] font-normal leading-tight">{r.shelf_basis}</div>
              </td>
              <td className="text-right tnum">{r.qty_produced}</td>
              <td className="text-right tnum">
                {r.shipped || ''}
                {(r.handed > 0 || r.scrapped > 0) && (
                  <div className="text-[8px] leading-tight">
                    {[r.handed > 0 ? `인계 ${r.handed}` : '', r.scrapped > 0 ? `불량 ${r.scrapped}` : ''].filter(Boolean).join(' · ')}
                  </div>
                )}
              </td>
              <td className="text-right tnum">{r.qty_available}</td>
              <td className="text-right tnum text-base font-bold">{sel.get(r.id)}</td>
              <td className="font-mono text-[10px]">{r.steril_cert ?? ''}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={7} className="text-right font-bold">요청 합계</td>
            <td className="text-right tnum text-base font-bold">{total}</td>
            <td />
          </tr>
        </tbody>
      </table>

      <h2 className="mt-6 text-sm font-bold text-black">품질책임자 판정</h2>
      <table className="print-table mt-1.5">
        <thead>
          <tr>
            <th className="w-[25%]">판정</th>
            <th className="w-[25%]">판정 일자</th>
            <th className="w-[25%]">품질책임자 성명</th>
            <th className="w-[25%]">서명</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="sign-box" />
            <td className="sign-box" />
            <td className="sign-box" />
            <td className="sign-box" />
          </tr>
        </tbody>
      </table>

      <p className="mt-2 text-[10px] leading-relaxed text-black">
        판정란은 비워서 발행합니다. 시스템은 적합 여부를 판정하지 않으며 전자서명을 받지
        않습니다. 승인된 내용은 관리자가 시스템에 옮겨 적고, 출고를 기록할 때 이 요청서
        번호를 함께 기재합니다.
      </p>
    </PrintFrame>
  );
}
