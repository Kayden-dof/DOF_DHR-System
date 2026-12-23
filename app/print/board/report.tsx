import { BrandMark } from '@/components/brand-mark';
import { fmtDate, num } from '@/lib/fmt';
import { md } from '@/lib/timeline';
import { PL_STATUS_LABEL, WO_STATUS_LABEL } from '@/lib/forms';
import type { BoardData } from '@/lib/board-db';
import type { boardFigures } from '@/lib/board-figures';
import { verdictOf, VERDICT_LABEL, type RiskLine } from '@/lib/board-outlook';
import type { Verdict } from '@/lib/production-queue';
import { groupByCustomer } from '@/lib/customer-monthly';
import { shortWon, type MonthPoint } from '@/lib/month-flow';
import './report.css';

/* ---------------------------------------------------------------------------
   경영 현황 보고서의 두 장 (A4 가로). 모양은 report.css, 자료와 문은 page.tsx.

     1쪽 «지금»   핵심 수치 / 출고할 수주 · 진행 중인 배치 | 출고 대기 물량 · 남은 원재료 / 결론
     2쪽 «실적»   핵심 수치 / 달별 그래프 · 달별 표 | 배치별 수율 · 원가 · 거래처별 이번 달 / 결론

   한 장은 머리 → 수치 → 근거 → 결론 순서로 읽힌다. 결론은 자료에서 고른 사실만 적는다 - 의견을 지어내지 않는다.
   표는 정한 줄 수에서 자르고 몇 줄이 더 있는지 적는다. 두 장을 넘기지 않는다.
--------------------------------------------------------------------------- */

const SHEET = 'sheet sheet--land brd';
const ORD = 8, RUN = 5, MAT = 9, MON = 6, YLD = 7, CUS = 5;

/* 위 칸은 줄이 꽉 찼을 때의 높이를 늘 차지한다 - 줄이 적은 날에도 아래 제목이 같은 자리에 있다
   (사용자 2026-12-23 «줄이 줄어도 제목의 위치는 고정하는 형태»). ORD · YLD 를 바꾸면 같이 바꾼다 */
const SLOT = {
  orders: { height: '70mm' }, pipe: { height: '45.5mm' }, flow: { height: '46.5mm' }, yields: { height: '64mm' },
};

const n1 = (v: number) => num(Math.round(v * 10) / 10);
const n2 = (v: number) => num(Math.round(v * 100) / 100);
const won = (v: number | string | null | undefined) =>
  v == null || v === '' ? '-' : `${Math.round(Number(v)).toLocaleString('ko-KR')}원`;
/** 큰 수치 자리의 돈 - 만 단위까지 (억으로 줄이면 1.3억 처럼 뭉개진다) */
const wonShort = (v: number | string | null | undefined) => {
  const x = Math.round(Number(v ?? 0));
  return Math.abs(x) >= 1e4 ? `${num(Math.round(x / 1e4))}만` : num(x);
};

/** 판정 옆 짧은 풀이 (화면 riskText 의 종이 꼴) */
function riskShort(r: RiskLine): string {
  if (r.verdict === 'late') {
    if (r.heldLate) return '계획이 마감 뒤 끝남';
    return r.slackDays != null && r.slackDays < 0 ? `마감 ${-r.slackDays}일 넘김` : '마감 넘김';
  }
  return r.slackDays != null ? `여유 ${r.slackDays}일` : '';
}
const VERDICT_DOT: Partial<Record<Verdict, string>> = { late: 'red', tight: 'orange', ok: 'green' };

export default function Report({ d, f, canOrders, user, at }: {
  d: BoardData; f: ReturnType<typeof boardFigures>; canOrders: boolean; user: string; at: string;
}) {
  const ol = d.outlook;
  const verdicts = verdictOf(ol.risk?.result ?? null);
  const riskOf = new Map((ol.risk?.lines ?? []).map((r) => [r.lineId, r]));

  /* 위험한 줄을 먼저, 그다음 마감 이른 순 */
  const rank = (id: string) => ({ late: 0, tight: 1 } as Record<string, number>)[riskOf.get(id)?.verdict ?? ''] ?? 2;
  const orders = [...d.orders].sort((a, b) => rank(a.line_id) - rank(b.line_id)
    || (a.ship_by ?? '9999').localeCompare(b.ship_by ?? '9999'));

  const pipeMax = Math.max(1, ...(ol.pipe?.stages ?? []).map((s) => s.qty));
  const mats = ol.materials ?? [];
  /* 제품 이름 줄까지 MAT 줄 안에 든다 - 제품 하나면 여덟 품목, 둘이면 셋씩, 셋이면 둘씩 */
  const matShown = mats.slice(0, 3);
  const matEach = Math.floor((MAT - matShown.length) / Math.max(1, matShown.length));

  const months = d.buckets.filter((b) => b.period === 'month').slice(0, MON);
  const moneyOf = new Map(d.money.map((m) => [m.month.slice(0, 7), m]));
  const flow = f.flow.slice(-MON);
  const yields = ol.yields?.rows ?? [];
  const yieldMax = Math.max(1, ...yields.map((r) => r.perSheet ?? 0));
  const customers = groupByCustomer(d.customerMonths)
    .map((c) => ({ c, m: c.months.find((x) => x.month.slice(0, 7) === f.thisMonth) }))
    .filter((x) => x.m && (Number(x.m.orders) > 0 || Number(x.m.shipped_qty) > 0))
    .sort((a, b) => Number(b.m!.shipped_won ?? 0) - Number(a.m!.shipped_won ?? 0));

  /* ── 결론 - 위 표에서 고른 사실 ── */
  const now: string[] = [];
  if (canOrders && f.orderCount > 0) {
    now.push(!ol.risk ? '수주의 생산 판정은 셀 수 없음.'
      : f.riskLate || f.riskTight
        ? `출고할 수주 가운데 가속 필요 ${f.riskLate}줄, 빠듯함 ${f.riskTight}줄임.`
        : '출고할 수주 가운데 마감을 넘기거나 빠듯한 줄 없음.');
  }
  for (const m of matShown) {
    const top = m.rows[0];
    if (!top) continue;
    const zero = m.rows.filter((r) => r.now === 0).length;
    const who = matShown.length > 1 ? `${m.productName || m.productCode || m.batchNo} ` : '';
    now.push(zero > 0
      ? `${who}다음 배치에 모자란 자재 ${zero}품목(${top.name}${zero > 1 ? ' 등' : ''})임.`
      : `${who}지금 자재로 ${top.now}배치 더 가능하며 ${top.name}부터 떨어짐.`);
  }
  if (ol.pipe) now.push(ol.pipe.releasable > 0 ? `바로 출고할 수 있는 제품은 ${num(ol.pipe.releasable)}개임.` : '출하 승인을 마친 재고는 없음.');

  const prev = flow.at(-2);
  const done: string[] = [`이번 달은 오늘까지 ${num(f.month?.produced ?? 0)}개를 생산함${prev && prev.produced > 0 ? `(지난달 전체 ${num(prev.produced)}개)` : ''}.`];
  if (f.month?.produced) done.push(`불량률은 ${num(f.month.scrap_pct ?? 0)}%임.`);
  if (ol.yields?.avgPerSheet != null) {
    done.push(`최근 끝난 배치는 한 장에서 평균 ${n1(ol.yields.avgPerSheet)}개가 나왔고${ol.yields.avgUnit != null ? ` 개당 자재 원가는 ${won(ol.yields.avgUnit)}임.` : ' 원가는 아직 없음.'}`);
  }

  return (
    <>
      {/* ── 1쪽 ─────────────────────────────────────────────────────────── */}
      <div className={SHEET}>
        <Head title="경영 현황 - 지금" sub={`기준일 ${fmtDate(f.today)} · 생산에서 출고까지`} />
        <dl className="brd-stats">
          <Stat k="생산 중 배치" v={num(f.running.length)} u="건" s={`이번 달 지시서 ${d.issued.length}건 발행`} />
          <Stat k="이번 주 생산" v={num(f.week?.produced ?? 0)} u="개" s={`${f.weekBatches.length}배치 · 오늘 ${num(f.day?.produced ?? 0)}개`} />
          <Stat key_ k="이번 달 생산" v={num(f.month?.produced ?? 0)} u="개" s={`${f.monthBatches.length}배치`} />
          {canOrders && <Stat k="출고할 수주" v={num(f.orderCount)} u="건" s={`남은 ${num(f.leftToShip)}개`} />}
          <Stat k="출고 대기" v={ol.pipe ? num(ol.pipe.total) : '-'} u="개" s={`이번 주 출고 ${num(f.week?.shipped ?? 0)}개`} />
        </dl>

        <div className="brd-cols" style={{ gridTemplateColumns: '1.32fr 1fr' }}>
          <div>
            {canOrders && (
              <section style={SLOT.orders}>
                <Sect note="지금 생산 차례로 마감 안에 드는지">출고할 수주</Sect>
                {orders.length === 0 ? <None>출고할 수주 없음</None> : (
                  <table className="brd-t">
                    <Cols w={[16, 17, 15.5, 9.5, 16, 26]} />
                    <thead><tr><th>주문번호</th><th>거래처</th><th>형명</th><th className="r">남은 수량</th><th>출고 마감</th><th>생산 판정</th></tr></thead>
                    <tbody>
                      {orders.slice(0, ORD).map((o) => {
                        const r = riskOf.get(o.line_id);
                        const v = verdicts.get(o.line_id);
                        const over = o.days_left != null && o.days_left < 0;
                        return (
                          <tr key={o.line_id}>
                            <td>{o.customer_po_no}</td>
                            <td>{o.customer_name}</td>
                            <td>{o.code}</td>
                            <td className="r"><b>{num(o.left_qty)}</b></td>
                            <td>{!o.ship_by ? '-' : over ? <>{md(o.ship_by).split(' ')[0]} <small>{-o.days_left!}일 지남</small></> : md(o.ship_by)}</td>
                            <td>{v ? <span className="brd-st" data-s={VERDICT_DOT[v]}>{VERDICT_LABEL[v] ?? '-'}</span> : '-'}{r && <small> {riskShort(r)}</small>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                <More n={orders.length - ORD} what="줄" />
              </section>
            )}

            <section>
              <Sect note="끝난 공정 ÷ 전체 공정">진행 중인 배치</Sect>
              {f.running.length === 0 ? <None>진행 중인 배치 없음</None> : (
                <table className="brd-t">
                  <Cols w={[15, 14, 29, 7, 35]} />
                  <thead><tr><th>배치번호</th><th>형명</th><th>진척</th><th className="r">%</th><th>최근 공정</th></tr></thead>
                  <tbody>
                    {f.running.slice(0, RUN).map((b) => {
                      const pct = b.ops_total > 0 ? Math.round((b.ops_done / b.ops_total) * 100) : 0;
                      return (
                        <tr key={b.id}>
                          <td>{b.batch_no}</td>
                          <td>{b.item_code}</td>
                          <td><Bar on pct={pct} /></td>
                          <td className="r"><b>{pct}</b></td>
                          <td>{b.last_op ?? '착수 전'} <small>{b.ops_done}/{b.ops_total}</small></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              <More n={f.running.length - RUN} what="배치" />
            </section>
          </div>

          <div>
            <section style={SLOT.pipe}>
              <Sect note="시료 · 출고분 제외">출고 대기 물량</Sect>
              {!ol.pipe ? <None>셀 수 없음</None> : (
                <table className="brd-t">
                  <Cols w={[21, 41, 17, 21]} />
                  <thead><tr><th>단계</th><th /><th className="r">수량</th><th className="r">가장 오래된 것</th></tr></thead>
                  <tbody>
                    {ol.pipe.stages.map((s) => (
                      <tr key={s.stage}>
                        <td>{PL_STATUS_LABEL[s.stage]}</td>
                        <td><Bar bare on={s.stage === 'RELEASE_APPROVED'} pct={(s.qty / pipeMax) * 100} /></td>
                        <td className="r"><b>{num(s.qty)}</b></td>
                        <td className="r">{s.oldest ? md(s.oldest) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section>
              <Sect note="최근 배치 한 번 기준, 적은 것부터">남은 원재료</Sect>
              {!ol.materials ? <None>셀 수 없음</None> : mats.length === 0 ? <None>잣대로 삼을 배치 없음</None> : (
                <table className="brd-t">
                  <Cols w={[38, 22, 17, 23]} />
                  <thead><tr><th>품목</th><th className="r">쓸 수 있는 재고</th><th className="r">지금</th><th className="r">발주분 포함</th></tr></thead>
                  <tbody>
                    {matShown.flatMap((m) => [
                      <tr key={m.productCode} className="brd-prod"><td colSpan={4}><b>{m.productName || m.productCode || m.batchNo}</b> <small>한 배치 {m.sheets}장</small></td></tr>,
                      ...m.rows.slice(0, matEach).map((r) => (
                        <tr key={`${m.productCode}|${r.code}|${r.band ?? ''}`}>
                          <td>{r.name}{r.band && <small> {r.band}</small>}</td>
                          <td className="r">{n2(Math.max(0, r.free))} <small>{r.uom}</small></td>
                          <td className="r">{r.now === 0 ? <span className="brd-st" data-s="red"><b>0</b></span> : <b>{num(r.now)}</b>} <small>배치</small></td>
                          <td className="r">{r.onOrder > 0 ? <>{num(r.withOrder)} <small>배치{r.nextOn && ` · ${md(r.nextOn)}`}</small></> : '-'}</td>
                        </tr>
                      )),
                    ])}
                  </tbody>
                </table>
              )}
              <More n={mats.reduce((a, m) => a + m.rows.length, 0) - matShown.reduce((a, m) => a + Math.min(matEach, m.rows.length), 0)} what="품목" />
            </section>
          </div>
        </div>
        <End page={1} user={user} at={at} text={now} note="판정은 생산 › 개요와 같은 셈이며 연구용 샘플은 제외함" />
      </div>

      {/* ── 2쪽 ─────────────────────────────────────────────────────────── */}
      <div className={SHEET}>
        <Head title="경영 현황 - 실적" sub={`기준일 ${fmtDate(f.today)} · 최근 ${MON}개월 · 금액은 VAT 별도`} />
        <dl className="brd-stats">
          <Stat key_ k="이번 달 출고 금액" v={wonShort(f.thisMoney?.revenue)} u="원" s={`출고 ${num(f.month?.shipped ?? 0)}개 · 자재 원가 ${wonShort(f.thisMoney?.shipped_cost)}원`} />
          <Stat k="이번 달 자재 입고" v={wonShort(f.month?.spend)} u="원" />
          <Stat k="이번 달 불량률" v={f.month?.produced ? num(f.month.scrap_pct ?? 0) : '-'} u="%" s={`불량 ${num(f.month?.scrap ?? 0)}개 · 특채 ${num(f.month?.concession ?? 0)}개`} />
          <Stat k="한 장에서 나온 개수" v={ol.yields?.avgPerSheet != null ? n1(ol.yields.avgPerSheet) : '-'} u="개" s="최근 끝난 배치 평균" />
          <Stat k="개당 자재 원가" v={ol.yields?.avgUnit != null ? num(Math.round(ol.yields.avgUnit)) : '-'} u="원" s="최근 끝난 배치 평균" />
        </dl>

        <div className="brd-cols" style={{ gridTemplateColumns: '1.18fr 1fr' }}>
          <div>
            <section style={SLOT.flow}>
              <Sect>달별 흐름</Sect>
              {flow.length === 0 ? <None>기록 없음</None> : (
                <div className="brd-charts">
                  <Bars data={flow} a="produced" b="shipped" la="생산" lb="출고" unit="개" label={(v) => num(v)} />
                  <Bars data={flow} a="revenue" b="spend" la="출고 금액" lb="자재 입고" unit="원" label={shortWon} />
                </div>
              )}
            </section>
            <section>
              <Sect note="원">달별 실적</Sect>
              {months.length === 0 ? <None>기록 없음</None> : (
                <table className="brd-t">
                  <Cols w={[13, 10, 11, 11, 11, 10, 17, 17]} />
                  <thead><tr>
                    <th>달</th><th className="r">장입(장)</th><th className="r">생산(개)</th><th className="r">출고(개)</th>
                    <th className="r">불량률</th><th className="r">특채(개)</th><th className="r">출고 금액</th><th className="r">자재 입고</th>
                  </tr></thead>
                  <tbody>
                    {months.map((b) => (
                      <tr key={b.bucket}>
                        <td>{b.bucket.slice(0, 7)}</td>
                        <td className="r">{num(b.sheets)}</td>
                        <td className="r"><b>{num(b.produced)}</b></td>
                        <td className="r">{num(b.shipped)}</td>
                        <td className="r">{b.produced ? `${num(b.scrap_pct ?? 0)}%` : '-'}</td>
                        <td className="r">{num(b.concession)}</td>
                        <td className="r">{num(Math.round(Number(moneyOf.get(b.bucket.slice(0, 7))?.revenue ?? 0)))}</td>
                        <td className="r">{num(Math.round(Number(b.spend)))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          <div>
            <section style={SLOT.yields}>
              <Sect note="원가는 개당, 진행 중 배치는 덜 듦">배치별 수율 · 원가</Sect>
              {!ol.yields ? <None>셀 수 없음</None> : yields.length === 0 ? <None>재단한 배치 없음</None> : (
                <table className="brd-t">
                  <Cols w={[24, 11, 12, 14, 9, 14, 16]} />
                  <thead><tr>
                    <th>배치번호</th><th className="r">장입</th><th className="r">생산</th><th /><th className="r">개/장</th>
                    <th className="r">자재</th><th className="r">공수 포함</th>
                  </tr></thead>
                  <tbody>
                    {yields.slice(0, YLD).map((r) => (
                      <tr key={r.wo_id}>
                        <td>{r.open ? <span className="brd-st" data-s="on" title={WO_STATUS_LABEL[r.status]}>{r.batch_no}</span> : r.batch_no}</td>
                        <td className="r">{num(r.sheets)}</td>
                        <td className="r">{num(r.produced)}</td>
                        <td><Bar bare pct={((r.perSheet ?? 0) / yieldMax) * 100} /></td>
                        <td className="r"><b>{r.perSheet == null ? '-' : n1(r.perSheet)}</b></td>
                        <td className="r">{r.unitMaterial == null ? '-' : won(r.unitMaterial)}</td>
                        <td className="r">{r.unitTotal == null ? '-' : won(r.unitTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {yields.slice(0, YLD).some((r) => r.open) && <p className="brd-more"><span className="brd-st" data-s="on">진행 중인 배치</span></p>}
            </section>

            {canOrders && (
              <section>
                <Sect note="주문은 주문일, 출고는 출고일 기준 · 원">거래처별 이번 달</Sect>
                {customers.length === 0 ? <None>이번 달 주문 · 출고 없음</None> : (
                  <table className="brd-t">
                    <Cols w={[32, 13, 21, 13, 21]} />
                    <thead><tr><th>거래처</th><th className="r">주문(개)</th><th className="r">주문 금액</th><th className="r">출고(개)</th><th className="r">출고 금액</th></tr></thead>
                    <tbody>
                      {customers.slice(0, CUS).map(({ c, m }) => (
                        <tr key={c.key}>
                          <td>{c.name}</td>
                          <td className="r">{num(Number(m!.order_qty))}</td>
                          <td className="r">{num(Math.round(Number(m!.order_won ?? 0)))}</td>
                          <td className="r">{num(Number(m!.shipped_qty))}</td>
                          <td className="r"><b>{num(Math.round(Number(m!.shipped_won ?? 0)))}</b></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <More n={customers.length - CUS} what="거래처" />
              </section>
            )}
          </div>
        </div>
        <End page={2} user={user} at={at} text={done}
             note="출고 금액은 출고 수량 × 주문 단가(무상 제외)이며 입금과 다름. 공수 · 설비는 단가가 적힌 만큼만 포함함" />
      </div>
    </>
  );
}

function Head({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="brd-head">
      <div><h1>{title}</h1><p>{sub}</p></div>
      <BrandMark print className="brd-logo" />
    </header>
  );
}
/** key_ = 그 장의 핵심 수치. 한 장에 하나만 퍼플 */
function Stat({ k, v, u, s, key_ }: { k: string; v: string; u: string; s?: string; key_?: boolean }) {
  return (
    <div className="brd-stat" data-key={key_ ? '' : undefined}>
      <dt>{k}</dt>
      <dd className="v">{v}{v !== '-' && <small>{u}</small>}</dd>
      {s && <dd className="s">{s}</dd>}
    </div>
  );
}
function Sect({ children, note }: { children: React.ReactNode; note?: string }) {
  return <h2 className="brd-sect">{children}{note && <span>{note}</span>}</h2>;
}
function Cols({ w }: { w: number[] }) {
  return <colgroup>{w.map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>;
}
function None({ children }: { children: React.ReactNode }) {
  return <p className="brd-none">{children}</p>;
}
function More({ n, what }: { n: number; what: string }) {
  return n > 0 ? <p className="brd-more">외 {n}{what}은 화면에서 확인</p> : null;
}
function Bar({ pct, on, bare }: { pct: number; on?: boolean; bare?: boolean }) {
  return <span className="brd-bar" data-on={on ? '' : undefined} data-bare={bare ? '' : undefined}><i style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></span>;
}
function End({ page, text, note, user, at }: { page: number; text: string[]; note: string; user: string; at: string }) {
  return (
    <div className="brd-end">
      <div className="brd-concl"><b>결론</b><p>{text.join(' ')}</p></div>
      <footer className="brd-foot"><span>{note}</span><span>{user} · {at} · {String(page).padStart(2, '0')}</span></footer>
    </div>
  );
}

/* 달별 막대. 주 계열만 퍼플, 비교 계열은 연회색. 값 축 · 격자는 없고 주 계열에 값을 바로 적는다 (나머지 값은 아래 표) */
function Bars({ data, a, b, la, lb, unit, label }: {
  data: MonthPoint[]; a: 'produced' | 'revenue'; b: 'shipped' | 'spend'; la: string; lb: string; unit: string; label: (v: number) => string;
}) {
  const max = Math.max(1, ...data.flatMap((x) => [x[a], x[b]]));
  return (
    <figure className="brd-chart">
      <figcaption><span><i />{la}</span><span><i className="c" />{lb}</span><span style={{ marginLeft: 'auto' }}>{unit}</span></figcaption>
      <div className="brd-plot">
        {data.map((x) => (
          <div key={x.month}>
            <i style={{ height: `${(x[a] / max) * 100}%` }}>{x[a] > 0 && <b>{label(x[a])}</b>}</i>
            <i className="c" style={{ height: `${(x[b] / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="brd-x">{data.map((x) => <span key={x.month}>{Number(x.month.slice(5))}월</span>)}</div>
    </figure>
  );
}
