import { fmtDate, num } from '@/lib/fmt';
import { md } from '@/lib/timeline';
import { PL_STATUS_LABEL, WO_STATUS_LABEL } from '@/lib/forms';
import { Panel, Empty, Tag } from '@/components/ui';
import type { Outlook } from '@/lib/board-outlook-db';

/* ---------------------------------------------------------------------------
   경영 현황의 «앞으로» 판 셋 (사용자 2026-12-23). 수주 마감 판정은 «출고할 수주» 표의 칸이라 여기 없다.

     출고 대기 물량       단계 띠 + 한 줄 막대 - 어디에 쌓여 있는지가 길이로 보인다
     남은 원재료          표준 배치 몇 번분인가. 적은 것 먼저 - 맨 위가 병목
     배치별 수율 · 원가   최근 배치. 개/장 은 막대를 곁들여 배치끼리 견준다

   셈은 lib/board-outlook (시험 BO-*). 판을 못 센 경우(null)는 그렇다고 적는다 - 0 과 헷갈리지 않게.
--------------------------------------------------------------------------- */

const won = (v: number | null) => (v == null ? '-' : `${Math.round(v).toLocaleString('ko-KR')}원`);
const qty = (v: number, uom: string) => `${num(Math.round(v * 100) / 100)}${uom ? ` ${uom}` : ''}`;

function NotCounted({ what }: { what: string }) {
  return <Empty hint="자료가 어긋나 이번에는 세지 못했습니다. 다시 열어도 같으면 알려 주십시오">{what}을(를) 셀 수 없습니다</Empty>;
}

/* ── 출고 대기 물량 ─────────────────────────────────────────────────────── */
export function PipelinePanel({ pipe, leftToShip }: { pipe: Outlook['pipe']; leftToShip: number }) {
  return (
    <div id="board-pipe" className="scroll-mt-6">
      <Panel title="출고 대기 물량"
             note={pipe ? `${num(pipe.total)}개 · 출하 승인 ${num(pipe.releasable)}개${leftToShip > 0 ? ` · 출고할 수주 남음 ${num(leftToShip)}개` : ''}` : undefined}
             info="재단해 제조번호가 붙은 뒤 아직 나가지 않은 수량입니다. 시료와 이미 출고한 몫은 빠집니다. 연구용 샘플은 넣지 않습니다.">
        {!pipe ? <NotCounted what="출고 대기 물량" /> : pipe.total === 0 ? (
          <Empty hint="재단에서 제조번호를 붙이면 단계마다 쌓입니다">출고를 기다리는 제품이 없습니다</Empty>
        ) : (
          <div className="dhr-pipe">
            <div className="dhr-pipe-bar" role="img"
                 aria-label={pipe.stages.map((s) => `${PL_STATUS_LABEL[s.stage]} ${s.qty}개`).join(', ')}>
              {pipe.stages.map((s, i) => s.qty > 0 && (
                <span key={s.stage} className={`dhr-pipe-seg dhr-pipe-${i + 1}`} style={{ flexGrow: s.qty }} />
              ))}
            </div>
            <ol className="dhr-pipe-steps">
              {pipe.stages.map((s, i) => (
                <li key={s.stage} className="dhr-pipe-step" data-zero={s.qty === 0 || undefined}>
                  <span className="text-xs text-muted"><i className={`dhr-pipe-key dhr-pipe-${i + 1}`} />{PL_STATUS_LABEL[s.stage]}</span>
                  <b className="tnum text-lg text-ink">{num(s.qty)}<span className="ml-0.5 text-xs font-normal text-muted">개</span></b>
                  <span className="text-xs text-faint">
                    {s.lots > 0 ? <>제조번호 {s.lots}건{s.oldest && <> · 가장 오래된 {md(s.oldest)}</>}</> : '없음'}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ── 남은 원재료 ────────────────────────────────────────────────────────── */
const SHOW = 6;
export function MaterialsPanel({ materials }: { materials: Outlook['materials'] }) {
  return (
    <div id="board-material" className="scroll-mt-6">
      <Panel title="남은 원재료 · 배치분"
             note="표준 배치 한 번 기준 · 적은 것부터"
             info="제품마다 가장 최근 정식 배치(장입 장수 · 형명)를 한 번 더 돌린다고 보고, 자재 › 소요 · 부족과 같은 셈으로 셉니다. 일정에 올린 계획과 진행 중 지시가 쓸 몫은 먼저 뺍니다. 맨 위 품목이 다음 배치를 막는 병목입니다.">
        {!materials ? <NotCounted what="남은 원재료" /> : materials.length === 0 ? (
          <Empty hint="정식 배치를 한 번 발행하면 그 배치를 잣대로 셉니다">잣대로 삼을 배치가 없습니다</Empty>
        ) : materials.map((m) => (
          <div key={m.productCode} className="border-t border-line-soft first:border-t-0">
            <p className="px-4 pt-3 text-xs text-muted">
              <b className="text-ink">{m.productName || m.productCode}</b> · 장입 {m.sheets}장 · 잣대 배치 <span className="font-mono">{m.batchNo}</span>
            </p>
            {m.rows.length === 0 ? <p className="px-4 py-3 text-sm text-muted">구성표에서 셀 자재가 없습니다.</p> : (
              <div className="qd-table-scroll">
                <table className="qd-table qd-table--hangul" data-grow="1">
                  <thead>
                    <tr>
                      <th className="th">품목</th>
                      <th className="th text-right">한 배치</th>
                      <th className="th text-right">쓸 수 있는 재고</th>
                      <th className="th text-right">지금 배치분</th>
                      <th className="th">발주 중</th>
                      <th className="th text-right">들어오면</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.rows.slice(0, SHOW).map((r) => (
                      <tr key={`${r.code}|${r.band ?? ''}`}>
                        <td className="td">
                          <div className="text-sm">{r.name}{r.band && <span className="text-faint"> · {r.band}</span>}</div>
                          <div className="font-mono text-xs text-faint">{r.code}</div>
                        </td>
                        <td className="td tnum text-right text-muted">{qty(r.perBatch, r.uom)}</td>
                        <td className="td tnum text-right">{qty(Math.max(0, r.free), r.uom)}</td>
                        <td className="td tnum text-right">
                          <b className={r.now === 0 ? 'text-danger' : r.now <= 1 ? 'text-warn' : 'text-ink'}>{r.now}</b>
                          <span className="text-xs text-muted"> 배치</span>
                        </td>
                        <td className="td text-sm">
                          {r.onOrder > 0
                            ? <>{qty(r.onOrder, r.uom)}{r.nextOn && <span className="text-xs text-faint"> · {md(r.nextOn)} 예정</span>}</>
                            : <span className="text-faint">-</span>}
                        </td>
                        <td className="td tnum text-right">{r.onOrder > 0 ? <>{r.withOrder}<span className="text-xs text-muted"> 배치</span></> : <span className="text-faint">-</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {m.rows.length > SHOW && (
              <p className="px-4 pb-3 pt-1 text-xs text-faint">나머지 {m.rows.length - SHOW}품목은 {m.rows[SHOW].now}배치분 이상 남았습니다.</p>
            )}
          </div>
        ))}
      </Panel>
    </div>
  );
}

/* ── 배치별 수율 · 원가 ─────────────────────────────────────────────────── */
export function YieldPanel({ yields }: { yields: Outlook['yields'] }) {
  const max = Math.max(0, ...(yields?.rows ?? []).map((r) => r.perSheet ?? 0));
  return (
    <div id="board-yield" className="scroll-mt-6">
      <Panel title="배치별 수율 · 원가"
             note={yields && yields.avgPerSheet != null
               ? `최근 ${yields.rows.length}배치 · 끝난 배치 평균 ${num(Math.round(yields.avgPerSheet * 10) / 10)}개/장${yields.avgUnit != null ? ` · 개당 자재 ${won(yields.avgUnit)}` : ''}`
               : undefined}
             info="장입한 장 수와 재단해 나온 개수(시료 포함)입니다. 원가는 그 배치에 든 자재(원재료 · 공정 자재)이고, 공수 · 설비를 더한 값을 옆에 둡니다. 재단 뒤 공정이 남은 배치는 원가가 아직 다 들지 않아 «진행 중» 으로 표시하고 평균에서 뺍니다. 자재 원가는 매입 단가가 적힌 로트만 셉니다 - 단가가 빠진 자재가 있으면 그만큼 낮게 나옵니다.">
        {!yields ? <NotCounted what="배치별 수율" /> : yields.rows.length === 0 ? (
          <Empty hint="재단에서 제조번호를 붙이면 배치마다 나옵니다">재단한 배치가 없습니다</Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">배치</th>
                  <th className="th">제조일</th>
                  <th className="th text-right">장입</th>
                  <th className="th text-right">생산</th>
                  <th className="th">개/장</th>
                  <th className="th text-right">불량</th>
                  <th className="th text-right">개당 자재</th>
                  <th className="th text-right">공수 · 설비 포함</th>
                </tr>
              </thead>
              <tbody>
                {yields.rows.map((r) => (
                  <tr key={r.wo_id}>
                    <td className="td whitespace-nowrap">
                      <div className="font-mono text-sm font-semibold">{r.batch_no}</div>
                      <div className="text-xs text-faint">{r.item_code}{r.open && <> · <Tag tone="brand">{WO_STATUS_LABEL[r.status] ?? r.status}</Tag></>}</div>
                    </td>
                    <td className="td tnum">{r.made_on ? fmtDate(r.made_on) : '-'}</td>
                    <td className="td tnum text-right">{r.sheets}<span className="text-xs text-muted">장</span></td>
                    <td className="td tnum text-right">{num(r.produced)}<span className="text-xs text-muted">개</span></td>
                    <td className="td whitespace-nowrap">
                      {r.perSheet == null ? '-' : (
                        <span className="inline-flex items-center gap-2">
                          <span className="qd-progress shrink-0" style={{ width: '4.5rem' }} aria-hidden>
                            <span className="qd-progress-fill" style={{ width: `${max > 0 ? (r.perSheet / max) * 100 : 0}%` }} />
                          </span>
                          <b className="tnum text-sm">{num(Math.round(r.perSheet * 10) / 10)}</b>
                        </span>
                      )}
                    </td>
                    <td className="td tnum text-right">{r.scrap > 0 ? <b className="text-danger">{num(r.scrap)}</b> : <span className="text-faint">0</span>}</td>
                    <td className={`td tnum text-right ${r.open ? 'text-muted' : 'font-semibold'}`}>{won(r.unitMaterial)}</td>
                    <td className="td tnum text-right text-muted">{won(r.unitTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
