import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { withUser } from '@/lib/db';
import { canOpen } from '@/lib/access';
import { fmtDate, num } from '@/lib/fmt';
import { md } from '@/lib/timeline';
import { PL_STATUS_LABEL, WO_STATUS_LABEL } from '@/lib/forms';
import { loadBoard } from '@/lib/board-db';
import { boardFigures } from '@/lib/board-figures';
import { riskText, verdictOf, VERDICT_LABEL } from '@/lib/board-outlook';
import { groupByCustomer } from '@/lib/customer-monthly';
import { niceMax, shortWon, type MonthPoint } from '@/lib/month-flow';
import PrintBar from '../docs-check/print-bar';

export const dynamic = 'force-dynamic';
export const metadata = { title: '경영 현황 보고서' };

/* ---------------------------------------------------------------------------
   경영 현황 보고서 (사용자 2026-12-23 «경영 현황을 프린트 할수 있도록 · 1장 내지 2장으로 경영진이 한번에
   뽑아서 보고 인지 할수 있을정도의 자세함»)

   A4 가로 두 장 (사용자 12-23 «가로 형태로 가능한가?»). 화면의 묶음 순서를 그대로 따르고, 한 장을 좌우 두 단으로 쓴다.

     1쪽  요약 숫자 한 줄 / 왼쪽 지금 챙길 것(출고할 수주 · 생산 판정) · 진행 배치 / 오른쪽 출고 대기 · 남은 원재료
     2쪽  왼쪽 실적(달별 그래프 · 달별 표) / 오른쪽 배치별 수율 · 원가 · 거래처별 이번 달

   숫자는 화면과 같은 자료(lib/board-db · board-figures · board-outlook)에서 온다 - 종이만의 셈은 없다.
   기록이 아니다. 인쇄 대장에 남지 않고 아무것도 잠그지 않는다 (추적 보고서와 같은 갈래).
   표가 길어지면 줄을 자른다 (몇 줄 더 있는지 적는다) - 두 장을 넘기지 않는 것이 이 종이의 약속이다.
--------------------------------------------------------------------------- */

const won = (v: number | string | null | undefined) =>
  v == null || v === '' ? '-' : `${Math.round(Number(v)).toLocaleString('ko-KR')}원`;
const n0 = (v: number | null | undefined) => (v == null ? '-' : num(v));

export default async function BoardReport() {
  const user = await requireUser();
  if (blocksScreen(user, '/board')) return <Denied what="경영 현황" need="시스템관리자 · 생산관리자 · 경영열람" />;
  const canOrders = canOpen('/shipping/orders', user.seat, user.screens);

  const d = await withUser(user, (db) => loadBoard(db, { canOrders }));
  const f = boardFigures(d);
  const ol = d.outlook;
  const verdicts = verdictOf(ol.risk?.result ?? null);
  const riskOf = new Map((ol.risk?.lines ?? []).map((r) => [r.lineId, r]));
  const printedAt = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date());

  /* 위험한 줄을 먼저, 그다음 마감 이른 순. 8줄까지 */
  const rank = (lineId: string) => {
    const v = riskOf.get(lineId)?.verdict;
    return v === 'late' ? 0 : v === 'tight' ? 1 : 2;
  };
  const orders = [...d.orders].sort((a, b) => rank(a.line_id) - rank(b.line_id)
    || (a.ship_by ?? '9999').localeCompare(b.ship_by ?? '9999'));
  const ORD = 10, RUN = 8, MAT = 6, YLD = 10, CUS = 8;

  const months = d.buckets.filter((b) => b.period === 'month').slice(0, 6);
  const moneyOf = new Map(d.money.map((m) => [m.month.slice(0, 7), m]));
  const customers = groupByCustomer(d.customerMonths)
    .map((c) => ({ c, m: c.months.find((x) => x.month.slice(0, 7) === f.thisMonth) }))
    .filter((x) => x.m && (Number(x.m.orders) > 0 || Number(x.m.shipped_qty) > 0))
    .sort((a, b) => Number(b.m!.shipped_won ?? 0) - Number(a.m!.shipped_won ?? 0));

  const kpis: { k: string; v: string; sub?: string; tone?: 'warn' | 'danger' }[] = [
    { k: '오늘 생산', v: `${n0(f.day?.produced ?? 0)}개`, sub: `제조번호 ${f.day?.lots ?? 0}건` },
    { k: '생산 중 배치', v: `${f.running.length}건`, sub: `이번 달 지시서 ${d.issued.length}건 · 이번 주 ${f.issuedWeek}건` },
    { k: '이번 주 생산', v: `${n0(f.week?.produced ?? 0)}개`, sub: `${f.weekBatches.length}배치` },
    { k: '이번 달 생산', v: `${n0(f.month?.produced ?? 0)}개`, sub: `${f.monthBatches.length}배치` },
    { k: '이번 주 출고', v: `${n0(f.week?.shipped ?? 0)}개` },
    { k: '출고할 수주', v: `${f.orderCount}건`, sub: `남은 ${num(f.leftToShip)}개${f.riskLate ? ` · 가속 필요 ${f.riskLate}` : ''}${f.riskTight ? ` · 빠듯함 ${f.riskTight}` : ''}`,
      tone: f.riskLate ? 'danger' : f.riskTight || f.late ? 'warn' : undefined },
    { k: '이번 달 불량률', v: f.month?.produced ? `${num(f.month.scrap_pct ?? 0)}%` : '-', sub: `특채 ${f.month?.concession ?? 0}개`,
      tone: Number(f.month?.scrap_pct ?? 0) > 0 ? 'danger' : undefined },
    { k: '출고 대기', v: ol.pipe ? `${num(ol.pipe.total)}개` : '-', sub: ol.pipe ? `출하 승인 ${num(ol.pipe.releasable)}개` : '셀 수 없음' },
    { k: '이번 달 출고 금액', v: won(f.thisMoney?.revenue ?? 0) },
    { k: '이번 달 자재 입고', v: won(f.month?.spend ?? 0) },
  ];

  return (
    <>
      <PrintBar back="/board" title="경영 현황 보고서" />

      {/* ── 1쪽 ─────────────────────────────────────────────────────────── */}
      <div className={SHEET}>
        <Head page={1} date={f.today} />

        <div className="grid grid-cols-10 border-l border-t border-black">
          {kpis.map((x) => (
            <div key={x.k} className="border-b border-r border-black px-1.5 py-1">
              <div className="text-[9px] text-[#444]">{x.k}</div>
              <div className={`tnum text-[13px] font-bold ${x.tone === 'danger' ? 'text-[#b42318]' : x.tone === 'warn' ? 'text-[#9a5b00]' : ''}`}>{x.v}</div>
              {x.sub && <div className="text-[8.5px] text-[#444]">{x.sub}</div>}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-x-5">
          <div>
        <Group>지금 챙길 것</Group>
        <Title>출고할 수주 · 생산 판정 <Sm>생산 › 개요와 같은 셈 · 지금 차례로 만들면 마감 안에 드는가</Sm></Title>
        {orders.length === 0 ? <None>출고할 수주가 없습니다.</None> : (
          <table className="print-table w-full">
            <thead><tr>
              <th className="w-[19%]">주문 · 거래처</th><th className="w-[13%]">형명</th>
              <th className="w-[7%] text-right">주문</th><th className="w-[7%] text-right">남음</th>
              <th className="w-[12%]">출고 마감</th><th>생산 판정</th>
            </tr></thead>
            <tbody>
              {orders.slice(0, ORD).map((o) => {
                const r = riskOf.get(o.line_id);
                const v = verdicts.get(o.line_id);
                return (
                  <tr key={o.line_id}>
                    <td><span className="font-mono">{o.customer_po_no}</span> <span className="text-[8.5px]">{o.customer_name}</span></td>
                    <td className="font-mono">{o.code}</td>
                    <td className="text-right tnum">{num(o.qty)}</td>
                    <td className="text-right tnum font-bold">{num(o.left_qty)}</td>
                    <td className="tnum">{o.ship_by ? fmtDate(o.ship_by) : '-'}{o.days_left != null && o.days_left < 0 && <b> · {-o.days_left}일 지남</b>}</td>
                    <td>{r ? <><b className={r.verdict === 'late' ? 'text-[#b42318]' : 'text-[#9a5b00]'}>{VERDICT_LABEL[r.verdict]}</b> · {riskText(r)}</>
                      : v ? VERDICT_LABEL[v] ?? '-' : '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <More n={orders.length - ORD} what="줄" />

        <Group>생산에서 출고까지</Group>
          <section>
            <Title>공정 진행 중인 배치 <Sm>끝난 공정 ÷ 전체 공정</Sm></Title>
            {f.running.length === 0 ? <None>공정 진행 중인 배치가 없습니다.</None> : (
              <table className="print-table w-full">
                <thead><tr><th>배치</th><th>형명</th><th className="text-right">진척</th><th>최근 공정</th></tr></thead>
                <tbody>
                  {f.running.slice(0, RUN).map((b) => (
                    <tr key={b.id}>
                      <td className="font-mono">{b.batch_no}</td>
                      <td className="font-mono">{b.item_code}</td>
                      <td className="text-right tnum"><b>{b.ops_total > 0 ? Math.round((b.ops_done / b.ops_total) * 100) : 0}%</b> <span className="text-[8.5px]">{b.ops_done}/{b.ops_total}</span></td>
                      <td>{b.last_op ?? '착수 전'}{b.status === 'CUT' && <span className="text-[8.5px]"> · {WO_STATUS_LABEL.CUT}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <More n={f.running.length - RUN} what="배치" />
          </section>
          </div>
          <div>
        <Group blank />
          <section>
            <Title>출고 대기 물량 <Sm>개 · 시료 · 출고분 뺌</Sm></Title>
            {!ol.pipe ? <None>셀 수 없습니다.</None> : (
              <table className="print-table w-full">
                <thead><tr><th>단계</th><th className="text-right">수량</th><th className="text-right">제조번호</th><th>가장 오래된</th></tr></thead>
                <tbody>
                  {ol.pipe.stages.map((s) => (
                    <tr key={s.stage}>
                      <td>{PL_STATUS_LABEL[s.stage]}</td>
                      <td className="text-right tnum font-bold">{num(s.qty)}</td>
                      <td className="text-right tnum">{s.lots}</td>
                      <td className="tnum">{s.oldest ? md(s.oldest) : '-'}</td>
                    </tr>
                  ))}
                  <tr><td><b>합계</b></td><td className="text-right tnum font-bold">{num(ol.pipe.total)}</td><td /><td /></tr>
                </tbody>
              </table>
            )}
          </section>

        <Title>남은 원재료 · 배치분 <Sm>최근 정식 배치 한 번 기준 · 계획 · 진행 중 지시 몫을 먼저 뺌 · 적은 것부터</Sm></Title>
        {!ol.materials ? <None>셀 수 없습니다.</None> : ol.materials.length === 0 ? <None>잣대로 삼을 배치가 없습니다.</None> : ol.materials.map((m) => (
          <div key={m.productCode} className="mb-1">
            <p className="text-[9px]"><b>{m.productName || m.productCode}</b> · 장입 {m.sheets}장 · 잣대 {m.batchNo}</p>
            <table className="print-table w-full">
              <thead><tr>
                <th className="w-[34%]">품목</th><th className="text-right">한 배치</th><th className="text-right">쓸 수 있는 재고</th>
                <th className="text-right">지금</th><th>발주 중 · 예정</th><th className="text-right">들어오면</th>
              </tr></thead>
              <tbody>
                {m.rows.slice(0, MAT).map((r) => (
                  <tr key={`${r.code}|${r.band ?? ''}`}>
                    <td><span className="font-mono text-[8.5px]">{r.code}</span> {r.name}{r.band ? ` · ${r.band}` : ''}</td>
                    <td className="text-right tnum">{num(Math.round(r.perBatch * 100) / 100)} {r.uom}</td>
                    <td className="text-right tnum">{num(Math.round(Math.max(0, r.free) * 100) / 100)} {r.uom}</td>
                    <td className="text-right tnum"><b className={r.now === 0 ? 'text-[#b42318]' : ''}>{r.now}배치</b></td>
                    <td>{r.onOrder > 0 ? <>{num(Math.round(r.onOrder * 100) / 100)} {r.uom}{r.nextOn && ` · ${md(r.nextOn)}`}</> : '-'}</td>
                    <td className="text-right tnum">{r.onOrder > 0 ? `${r.withOrder}배치` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <More n={m.rows.length - MAT} what="품목" tail={m.rows[MAT] ? `${m.rows[MAT].now}배치분 이상` : ''} />
          </div>
        ))}

          </div>
        </div>
        <Foot user={user.full_name} at={printedAt} />
      </div>

      {/* ── 2쪽 ─────────────────────────────────────────────────────────── */}
      <div className={SHEET}>
        <Head page={2} date={f.today} />

        <div className="grid grid-cols-2 gap-x-5">
          <div>
        <Group>실적</Group>
        <Title>달별 흐름 <Sm>최근 {f.flow.length}달 · 막대 생산 · 출고(개) / 출고 금액 · 자재 입고(원)</Sm></Title>
        {f.flow.length === 0 ? <None>기록이 없습니다.</None> : (
          <div className="grid grid-cols-2 gap-x-3">
            <MiniBars data={f.flow} a="produced" b="shipped" la="생산" lb="출고" tick={(v) => num(v)} />
            <MiniBars data={f.flow} a="revenue" b="spend" la="출고 금액" lb="자재 입고" tick={shortWon} />
          </div>
        )}

        <Title>달별 <Sm>생산 = 제조번호가 붙은 개수 · 불량률 = 불량 ÷ 생산 · 금액 원 · VAT 별도</Sm></Title>
        <table className="print-table w-full">
          <thead><tr>
            <th>달</th><th className="text-right">배치 · 장입</th><th className="text-right">생산</th><th className="text-right">출고</th>
            <th className="text-right">불량률</th><th className="text-right">특채</th>
            <th className="text-right">출고 금액</th><th className="text-right">출고분 원가</th><th className="text-right">자재 입고</th>
          </tr></thead>
          <tbody>
            {months.length === 0 ? <tr><td colSpan={9}>기록이 없습니다.</td></tr> : months.map((b) => {
              const m = moneyOf.get(b.bucket.slice(0, 7));
              return (
                <tr key={b.bucket}>
                  <td className="tnum">{b.bucket.slice(0, 7)}</td>
                  <td className="text-right tnum">{num(b.sheets)}장</td>
                  <td className="text-right tnum font-bold">{num(b.produced)}</td>
                  <td className="text-right tnum">{num(b.shipped)}</td>
                  <td className="text-right tnum">{b.produced ? `${num(b.scrap_pct ?? 0)}%` : '-'}</td>
                  <td className="text-right tnum">{num(b.concession)}</td>
                  <td className="text-right tnum">{won(m?.revenue ?? 0)}</td>
                  <td className="text-right tnum">{won(m?.shipped_cost ?? 0)}</td>
                  <td className="text-right tnum">{won(b.spend)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

          </div>
          <div>
        <Group blank />
        <Title>배치별 수율 · 원가 <Sm>
          최근 배치{ol.yields?.avgPerSheet != null && ` · 끝난 배치 평균 ${num(Math.round(ol.yields.avgPerSheet * 10) / 10)}개/장`}
          {ol.yields?.avgUnit != null && ` · 개당 자재 ${won(ol.yields.avgUnit)}`} · 진행 중 배치는 원가가 덜 듦
        </Sm></Title>
        {!ol.yields ? <None>셀 수 없습니다.</None> : ol.yields.rows.length === 0 ? <None>재단한 배치가 없습니다.</None> : (
          <table className="print-table w-full">
            <thead><tr>
              <th>배치</th><th>제조일</th><th className="text-right">장입</th><th className="text-right">생산</th>
              <th className="text-right">개/장</th><th className="text-right">불량</th>
              <th className="text-right">개당 자재</th><th className="text-right">공수 · 설비 포함</th>
            </tr></thead>
            <tbody>
              {ol.yields.rows.slice(0, YLD).map((r) => (
                <tr key={r.wo_id}>
                  <td><span className="font-mono">{r.batch_no}</span>{r.open && <span className="text-[8.5px]"> · {WO_STATUS_LABEL[r.status] ?? r.status}</span>}</td>
                  <td className="tnum">{r.made_on ? fmtDate(r.made_on) : '-'}</td>
                  <td className="text-right tnum">{r.sheets}</td>
                  <td className="text-right tnum">{num(r.produced)}</td>
                  <td className="text-right tnum font-bold">{r.perSheet == null ? '-' : num(Math.round(r.perSheet * 10) / 10)}</td>
                  <td className="text-right tnum">{num(r.scrap)}</td>
                  <td className="text-right tnum">{won(r.unitMaterial)}</td>
                  <td className="text-right tnum">{won(r.unitTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {canOrders && (
          <>
            <Group>돈</Group>
            <Title>거래처별 이번 달 <Sm>{f.thisMonth} · 주문은 주문일, 출고는 출고일 기준 · 원 · VAT 별도</Sm></Title>
            {customers.length === 0 ? <None>이번 달 주문 · 출고가 없습니다.</None> : (
              <table className="print-table w-full">
                <thead><tr>
                  <th className="w-[30%]">거래처</th><th className="text-right">주문 건</th><th className="text-right">주문 수량</th>
                  <th className="text-right">주문 금액</th><th className="text-right">출고 수량</th><th className="text-right">출고 금액</th>
                </tr></thead>
                <tbody>
                  {customers.slice(0, CUS).map(({ c, m }) => (
                    <tr key={c.key}>
                      <td>{c.name}</td>
                      <td className="text-right tnum">{num(Number(m!.orders))}</td>
                      <td className="text-right tnum">{num(Number(m!.order_qty))}</td>
                      <td className="text-right tnum">{won(m!.order_won)}</td>
                      <td className="text-right tnum">{num(Number(m!.shipped_qty))}</td>
                      <td className="text-right tnum font-bold">{won(m!.shipped_won)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <More n={customers.length - CUS} what="거래처" />
          </>
        )}

          </div>
        </div>
        <p className="mt-2 text-[8.5px] leading-snug text-[#444]">
          출고 금액은 출고한 달에 잡는 출고 수량 × 주문 줄 단가(무상 수량 뺌)이며 입금과 다릅니다. 원가는 자재 원가이고 공수 · 설비는
          단가가 적힌 만큼만 듭니다. 연구용 샘플은 생산 · 출고 대기 · 수율에 넣지 않습니다. 판정은 말만 합니다 - 계획은 생산에서 올립니다.
        </p>
        <Foot user={user.full_name} at={printedAt} />
      </div>
    </>
  );
}

/* 한 장에 들게 표 글씨 · 칸 여백을 줄인다 (추적 보고서와 같은 덮개) */
const SHEET = `sheet sheet--land text-[10px] leading-snug text-black [&_td]:!px-[3px] [&_td]:!py-[1.5px] [&_td]:!text-[9px]
  [&_th]:!px-[3px] [&_th]:!py-[1.5px] [&_th]:!text-[9px]`;

function Head({ page, date }: { page: number; date: string }) {
  return (
    <header className="mb-2 flex items-end justify-between border-b-2 border-black pb-1">
      <div>
        <h1 className="text-[16px] font-bold">경영 현황 보고서</h1>
        <p className="text-[10px]">기준일 {fmtDate(date)}</p>
      </div>
      <span className="text-[10px]">A4 가로 · {page} / 2</span>
    </header>
  );
}
function Foot({ user, at }: { user: string; at: string }) {
  return (
    <footer className="mt-3 flex justify-between border-t border-black pt-1 text-[8.5px]">
      <span>조회용 출력 · 화면 «경영 현황» 과 같은 자료</span>
      <span>{user} · {at}</span>
    </footer>
  );
}
/* 오른쪽 단의 첫 자리 - 왼쪽 묶음 머리와 높이만 맞춘다 (빈 회색 띠를 찍지 않는다) */
function Group({ children, blank }: { children?: React.ReactNode; blank?: boolean }) {
  if (blank) return <div aria-hidden className="mt-3 h-[17px]" />;
  return <h2 className="mt-3 bg-[#eee] px-1 py-0.5 text-[11.5px] font-bold">{children}</h2>;
}
function Title({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-0.5 mt-1.5 border-b border-black pb-0.5 text-[10.5px] font-bold">{children}</h3>;
}
function Sm({ children }: { children: React.ReactNode }) {
  return <span className="ml-1 text-[8.5px] font-normal text-[#444]">{children}</span>;
}
function None({ children }: { children: React.ReactNode }) {
  return <p className="py-0.5 text-[9.5px] text-[#444]">{children}</p>;
}
function More({ n, what, tail = '' }: { n: number; what: string; tail?: string }) {
  if (n <= 0) return null;
  return <p className="text-[8.5px] text-[#444]">외 {n}{what}{tail ? ` · ${tail}` : ''} - 화면에서 봅니다.</p>;
}

/* 종이용 작은 막대 - 화면 그래프(MonthCharts)와 같은 자료 · 같은 눈금 셈(niceMax). 색 대신 검정 · 회색 */
function MiniBars({ data, a, b, la, lb, tick }: {
  data: MonthPoint[]; a: 'produced' | 'revenue'; b: 'shipped' | 'spend'; la: string; lb: string; tick: (v: number) => string;
}) {
  const max = niceMax(Math.max(...data.flatMap((x) => [x[a], x[b]])));
  return (
    <figure className="m-0">
      <figcaption className="mb-0.5 flex gap-3 text-[8.5px]">
        <span><i className="mr-1 inline-block size-2 bg-black align-middle" />{la}</span>
        <span><i className="mr-1 inline-block size-2 bg-[#aaa] align-middle" />{lb}</span>
        <span className="ml-auto text-[#444]">눈금 끝 {tick(max)}</span>
      </figcaption>
      <div className="flex h-[26mm] items-end gap-[3px] border-b border-black">
        {data.map((x) => (
          <div key={x.month} className="flex h-full flex-1 items-end justify-center gap-[1px]">
            <span className="w-[40%] bg-black" style={{ height: `${max > 0 ? (x[a] / max) * 100 : 0}%` }} />
            <span className="w-[40%] bg-[#aaa]" style={{ height: `${max > 0 ? (x[b] / max) * 100 : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-[3px] text-[7.5px]">
        {data.map((x) => <span key={x.month} className="flex-1 text-center tnum">{x.month.slice(5)}</span>)}
      </div>
    </figure>
  );
}
