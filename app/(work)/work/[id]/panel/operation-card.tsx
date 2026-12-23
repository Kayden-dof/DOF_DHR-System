'use client';

import { useEffect, useRef, useState } from 'react';
import { fmtDate, num, chem } from '@/lib/fmt';
import { fmtDateTime } from '@/lib/fmt';
import { BrSheetView, SheetViewer, useBrSheet, emptyOf, type EquipOpt, type SheetCtx } from '../br-sheet';
import { setTimeEquipment } from '../../actions';
import { CutPanel } from './cut-panel';
import { EndForm } from './end-form';
import { FormOpeners } from './form-openers';
import { IssueRow } from './issue-row';
import { MaterialForm } from './material-form';
import { RecordFixForm } from './record-fix-form';
import { RunningCard } from './running-card';
import { skippable, type FinOpt, type Flag, type LotOpt, type Op, type PersonOpt, type PlOpt, type Rec, type SampleTier, type Skip } from './shared';
import { SkipCard } from './skip-card';
import { StartCard } from './start-card';

/* -------------------------------------------------------------------------- */

export function OperationCard({
  woId, day, op, rec, lots, people, productLots, locked, sheets, splitOp, loadUnit,
  expiryWarnDays,
  attemptCount,
  isCut, finished, sampleTiers, sampleBasis, band, cutDate, dayDate, suggestDate, dayChoices, onMoved,
  allEquipment, onEnded, scrollOnMount, doneLotIds, lotsLeft, pastRecs,
  skips = [], recordedLotIds = [], flags = [], view = false,
}: {
  /** 보기 전용 (사용자 2026-12-17) - pastRecs 를 모두 보기로만 낸다 */
  view?: boolean;
  /** 이 공정의 확인해 볼 항목 */
  flags?: Flag[];
  /** 이 공정을 건너뛴 제품 로트 (0149) */
  skips?: Skip[];
  /** 이 공정을 기록한(진행 중 포함) 제품 로트 - 건너뛸 수 없다 */
  recordedLotIds?: string[];
  /** 건너뛰어 연 새 일차의 날짜 - 시작 칸의 작업일을 이 날로 채운다 */
  suggestDate?: string | null;
  allEquipment: EquipOpt[];
  /** 이 공정을 다른 일차 · 다른 사람이 마감한 기록 (최근 것부터). 기록서를 보기만으로 연다 */
  pastRecs: Rec[];
  /** 공정을 마감했다. 현장 판이 다음 공정으로 넘긴다 (day: 끝나는 일차로 갔으면 그 일차 · 0148) */
  onEnded: (day?: number) => void;
  scrollOnMount: boolean;
  /** 재단 이후 공정에서 이미 마감한 제품 로트 */
  doneLotIds: string[];
  /** 재단 이후 공정에 아직 남은 제품 로트가 있는가 */
  lotsLeft: boolean;
  woId: string; day: number; op: Op; rec: Rec | null; lots: LotOpt[];
  people: PersonOpt[]; productLots: PlOpt[]; locked: boolean; sheets: number;
  splitOp: string | null; loadUnit: string | null; expiryWarnDays: number;
  attemptCount: number;
  isCut: boolean; finished: FinOpt[]; band: string | null;
  sampleTiers: SampleTier[]; sampleBasis: string | null;
  /** 이 일차의 작업일. 재단이면 제조일 기본값이 된다 */
  cutDate: string;
  /** 이 일차에 이미 적힌 작업일 (없으면 null). 시작 칸이 다른 날을 고르면 알린다 */
  dayDate: string | null;
  /** 기록을 옮길 수 있는 일차 */
  dayChoices: number[];
  /** 기록을 다른 일차로 옮겼다. 현장 판이 그 일차를 연다 */
  onMoved: (day: number) => void;
}) {
  const running = !!rec && !rec.ended_at;
  /* 일차 · 작업일 · 시각 고치기 (0139). 마감 전 기록만 */
  const [fixing, setFixing] = useState(false);
  /* 마감된 일차여도 읽는다 - 적은 것을 보기만으로 연다 (사용자 2026-11-12) */
  const br = useBrSheet(op.has_form && rec ? rec.id : null);
  const hasForm = !!op.has_form && !br.noForm;
  const [open, setOpen] = useState(false);
  /* «앞서 마감한 기록» 에서 고른 기록 - 보기만 */
  const [viewId, setViewId] = useState<string | null>(null);
  /* 시작하면 기록서를 바로 연다 (사용자 2026-11-11 «작업 시작하면 제조기록서가 바로 뜨고») */
  const [wantOpen, setWantOpen] = useState(false);
  const [restart, setRestart] = useState(false);
  /* 공정 시작이 고른 일차와 다른 일차로 갔다 (0212). 시작 카드는 닫히므로 여기에 남긴다 */
  const [startNote, setStartNote] = useState<string | null>(null);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (scrollOnMount) top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  useEffect(() => {
    if (wantOpen && running && br.sheet) { setOpen(true); setWantOpen(false); }
    if (wantOpen && br.noForm) setWantOpen(false);
  }, [wantOpen, running, br.sheet, br.noForm]);

  const ctx: SheetCtx = {
    woId, linked: op.equipment, allEquipment, bom: op.bom, lots,
    issues: rec?.issues ?? [], expiryWarnDays, sheets, loadUnit,
  };
  /*
   * 시각 줄에 고를 설비 (0179) - 그 공정에 걸린 설비와 이 기록에 쓴 설비. 겹치면 하나로
   */
  const timeOpts: EquipOpt[] = [
    ...op.equipment,
    ...allEquipment.filter((e) => (br.sheet?.equipRefs ?? []).includes(e.id)),
  ].filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i);
  const recorded = new Set((rec?.issues ?? []).map((x) => x.item_id));
  /*
   * 기록서 자재 칸에 «-»(사용 안 함)로 적은 자재 (사용자 2026-11-20 «파우치 라벨이랑 인디케이터는
   * 사용 안할수도»). 빠진 자재로 세지 않고, 공정 마감 때 사유(«사용 안 함 · 파우치 라벨»)로 남긴다.
   */
  const unusedCodes = new Set((br.sheet?.pages ?? [])
    .flatMap((p) => p.tables.flatMap((t) => t.rows.flatMap((r) => r.cells)))
    .filter((c) => c.k === 'lot' && c.v === '-' && c.ic).map((c) => c.ic as string));
  const unused = op.bom.filter((b) => unusedCodes.has(b.item_code) && !recorded.has(b.item_id))
    .map((b) => b.item_name);
  const missing = op.bom.filter((b) =>
    b.lot_tracked !== false && !recorded.has(b.item_id) && !unusedCodes.has(b.item_code));
  /* 마감한 공정이면 시작 양식을 곧장 내지 않는다. 재단 이후 공정에 남은 로트가 있으면 낸다 */
  const showStart = !rec || (!!rec.ended_at && (restart || lotsLeft));

  /*
   * 앞서 마감한 기록 (사용자 2026-11-12 «마감된 공정을 누르면 제조기록서를 다시 한번 살펴
   * 볼수 있도록. 수정은 당연히 안돼지만 적은 내용은 볼수있게»). 다른 일차 · 다른 사람의
   * 기록이라 여기서는 보기만이다. 재단 이후 공정은 로트마다 기록이 있어 셋이 넘으면 접는다.
   */
  const pastButton = (r: Rec) => (
    <button key={r.id} type="button" onClick={() => setViewId(r.id)} className="btn-ghost w-full">
      {r.day_no}일차 · {r.worker_name}
      {r.attempt > 1 && ` · ${r.attempt}회차`}
      {r.product_lot_no && <> · <span className="font-mono">{r.product_lot_no}</span></>}
      {' '}제조기록서 보기
    </button>
  );
  /* 보기 전용: 기록서가 없는 공정은 언제 · 누가 했는지와 넣은 자재 수를 적는다 */
  const viewLine = (r: Rec) => (
    <p key={r.id} className="rounded-md bg-surface-sub px-3 py-2 text-sm leading-relaxed text-ink">
      {r.day_no}일차 · {r.worker_name}
      {r.attempt > 1 && ` · ${r.attempt}회차`}
      {r.product_lot_no && <> · <span className="font-mono">{r.product_lot_no}</span></>}
      {' '}· 시작 <span className="tnum">{fmtDateTime(r.started_at)}</span>
      {r.ended_at ? <> · 종료 <span className="tnum">{fmtDateTime(r.ended_at)}</span></> : ' · 마감 안 됨'}
      {r.issues.length > 0 && <> · 넣은 자재 <b className="tnum">{r.issues.length}</b>줄</>}
    </p>
  );
  const pastBlock = view ? (
    <div className="space-y-2 pt-4">
      <p className="text-xs text-muted">이 공정의 기록 · 보기 전용</p>
      {pastRecs.length === 0
        ? <p className="text-sm text-muted">이 공정에 적은 기록이 없습니다.</p>
        : op.has_form ? pastRecs.map(pastButton) : pastRecs.map(viewLine)}
    </div>
  ) : op.has_form && pastRecs.length > 0 ? (
    <div className={`space-y-2 ${rec ? 'border-t border-line-soft pt-3' : 'pt-4'}`}>
      <p className="text-xs text-muted">앞서 마감한 기록</p>
      {pastRecs.slice(0, 3).map(pastButton)}
      {pastRecs.length > 3 && (
        <details>
          <summary className="cursor-pointer py-4 leading-6 text-sm font-semibold text-muted">
            나머지 <b className="tnum">{pastRecs.length - 3}</b>건
          </summary>
          <div className="mt-2 space-y-2">{pastRecs.slice(3).map(pastButton)}</div>
        </details>
      )}
    </div>
  ) : null;

  return (
    <section ref={top} className="card scroll-mt-4 overflow-hidden">
      <header className="section-head bg-brand-soft">
        <div>
          <h2 className="text-base font-semibold text-ink">{chem(op.name)}</h2>
          <p className="text-xs text-muted">{op.code}</p>
        </div>
        {rec && (
          <div className="ml-auto text-right text-xs text-muted">
            <div>{rec.day_no}일차 · <span className="tnum">{fmtDate(rec.work_date)}</span></div>
            <div>시작 <span className="tnum">{fmtDateTime(rec.started_at)}</span></div>
            {rec.ended_at && <div>종료 <span className="tnum">{fmtDateTime(rec.ended_at)}</span></div>}
            {rec.attempt > 1 && <div className="text-warn">{rec.attempt}회차</div>}
          </div>
        )}
      </header>

      {startNote && (
        <p className="border-b border-line-soft bg-warn-bg px-4 py-2.5 text-sm leading-relaxed text-ink">{startNote}</p>
      )}

      {/*
        * 일차 · 작업일 · 시각 고치기 (0139 · 사용자 2026-11-20 «작성 일차(작업일)를 고칠 수
        * 있는 권한»). 마감 전 내 기록만 - 잠긴 묶음은 열지 않는다. 남의 기록은 배치 화면에서
        * 생산관리자가 고친다. 누가 고칠 수 있는지는 DB 가 본다.
        */}
      {rec && !locked && (fixing ? (
        <RecordFixForm woId={woId} rec={rec} dayChoices={dayChoices}
                       onCancel={() => setFixing(false)}
                       onDone={(n) => { setFixing(false); onMoved(n); }} />
      ) : (
        <div className="border-b border-line-soft py-2 text-right">
          <button type="button" onClick={() => setFixing(true)} className="btn-quiet">
            일차 · 작업일 · 시각 고치기
          </button>
        </div>
      ))}

      {!rec && pastBlock}

      {skippable(op) && !locked && (
        <SkipCard woId={woId} op={op} productLots={productLots} skips={skips} recordedLotIds={recordedLotIds} />
      )}

      {view ? null : locked ? (
        <div className="space-y-3 py-4">
          {!view && <p className="text-sm text-muted">마감된 일차입니다.</p>}
          {rec && hasForm && (br.sheet ? (
            <FormOpeners br={br} first="제조기록서 보기" primary={false} view onOpen={() => setOpen(true)} />
          ) : (
            <SheetLoading br={br} cls="btn-ghost" />
          ))}
        </div>
      ) : showStart ? (
        <StartCard woId={woId} day={day} dayDate={dayDate} suggestDate={suggestDate} op={op} people={people}
                   productLots={productLots} attempt={attemptCount + 1}
                   done={!!rec?.ended_at && !op.after_cutting} splitOp={splitOp}
                   doneLotIds={doneLotIds} skippedLotIds={skips.map((s) => s.product_lot_id)}
                   onStarted={(d, note) => {
                     setRestart(false); setStartNote(note ?? null);
                     if (d && d !== day) onMoved(d);
                     if (op.has_form) setWantOpen(true);
                   }} />
      ) : rec && rec.ended_at ? (
        /*
         * 마감한 공정 (UI/UX 검수 2026-11-11). 전에는 같은 자리에 시작 양식이 다시 떠
         * 다음 손이 «2회차 시작» 으로 갔다. 재작업은 한 번 더 눌러야 열린다.
         */
        <div className="space-y-3 py-4">
          <p className="rounded-md bg-ok-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            <b>{chem(op.name)}</b>을 마감했습니다.
            {' '}시작 <span className="tnum">{fmtDateTime(rec.started_at)}</span>
            {' '}· 종료 <span className="tnum">{fmtDateTime(rec.ended_at)}</span>
          </p>
          {hasForm && br.sheet && (
            <FormOpeners br={br} first="제조기록서 보기 · 고치기" primary={false} onOpen={() => setOpen(true)} />
          )}
          <button type="button" onClick={() => setRestart(true)} className="btn-quiet w-full">
            재작업으로 다시 시작 ({attemptCount + 1}회차)
          </button>
        </div>
      ) : rec && hasForm ? (
        /*
         * 기록서가 있는 공정 (기록서 중심 화면 2026-11-11). 설비 · 자재 · 확인 · 마감을
         * 기록서 창에서 한다. 양식에 칸이 없는 자재만 아래 접힘에서 넣는다.
         */
        <div className="space-y-3 py-4">
          {op.qual_managed && !op.qualified && (
            <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
              이 공정의 <b>유효한 자격이 없습니다.</b> 기록은 남길 수 있으나 검토에서 짚힙니다.
              생산관리자에게 알리십시오.
            </p>
          )}
          {br.sheet ? (
            <FormOpeners br={br} first="제조기록서 열기" primary onOpen={() => setOpen(true)} />
          ) : (
            <SheetLoading br={br} cls="btn-primary" />
          )}
          <details className="rounded-md border border-line-soft px-3 py-2">
            <summary className="cursor-pointer py-4 leading-6 text-sm font-semibold text-muted">
              기록서에 칸이 없는 자재 넣기
            </summary>
            <MaterialForm woId={woId} rec={rec} op={op} lots={lots} sheets={sheets}
                          loadUnit={loadUnit} expiryWarnDays={expiryWarnDays} />
          </details>
          <EndForm woId={woId} rec={rec} op={op} missing={missing} unused={unused} flags={flags}
                   empty={br.sheet ? emptyOf(br.sheet) : 0} onEnded={onEnded} />
        </div>
      ) : rec ? (
        <RunningCard woId={woId} op={op} rec={rec} lots={lots} sheets={sheets}
                     loadUnit={loadUnit} expiryWarnDays={expiryWarnDays} onEnded={onEnded} />
      ) : null}

      {rec && pastBlock}

      {open && br.sheet && (
        <BrSheetView sheet={br.sheet} onSheet={br.setSheet} onClose={() => setOpen(false)}
                     busy={br.pending} ctx={ctx} readOnly={locked}
                     timeEquip={{ opts: timeOpts, save: (docId, field, ids) => setTimeEquipment(br.sheet!.recordId, docId, field, ids) }}
                     endSlot={running && rec ? (cancel) => (
                       <EndForm woId={woId} rec={rec} op={op} missing={missing} unused={unused} flags={flags} compact
                                empty={emptyOf(br.sheet!)} onCancel={cancel}
                                onEnded={(d) => { setOpen(false); onEnded(d); }} />
                     ) : undefined} />
      )}
      {viewId && <SheetViewer recordId={viewId} ctx={ctx} onClose={() => setViewId(null)} />}

      {/*
        * 재단 결과는 재단한 사람이 재단한 자리에서 적는다 (사용자 지적).
        * 공정을 시작해야 칸이 열린다 - 시작하지 않은 사람이 결과부터 적는 일을
        * 막는 건 DB 가 하지만, 화면에서도 순서를 보여 준다.
        */}
      {isCut && rec && (
        <CutPanel woId={woId} finished={finished} lots={productLots}
                  sampleTiers={sampleTiers} sampleBasis={sampleBasis} band={band}
                  splitOp={splitOp}
                  /* 제조일은 재단 기록의 작업일 - 일차의 첫 날이 아니다 (사용자 2026-12-09 B261201-01) */
                  cutDate={rec.work_date || cutDate} />
      )}

      {rec && rec.issues.length > 0 && (
        <div className="border-t border-line">
          {/* 묶음 제목 - 안내 문구가 이 이름으로 이 자리를 가리킨다 (전수 감사 U-09) */}
          <h3 className="px-4 pt-3 text-xs font-semibold text-muted">넣은 자재</h3>
          {/*
            * 투입한 줄. 잘못 적었으면 눌러서 고친다 (§1 지우지는 않는다).
            * 인쇄해서 잠긴 뒤에는 열리지 않는다 - 그때는 다음 일차에 정정
            * 기록으로 남긴다.
            */}
          {rec.issues.map((x) => (
            <IssueRow key={x.id} woId={woId} x={x} locked={locked} />
          ))}

          {/*
            * 반납은 로트로 돌아간다. 어느 줄에서 돌아왔는지는 자료에 없으므로
            * 줄마다 붙이지 않고 로트별로 한 번만 적는다. 같은 로트를 두 줄에
            * 넣었을 때 줄마다 "반납 2통" 이 뜨면 4통이 돌아간 것처럼 읽힌다.
            */}
          {[...new Map(
            rec.issues
              .filter((x) => x.returned && Number(x.returned) > 0)
              .map((x) => [x.lot_no, x]),
          ).values()].map((x) => (
            <p key={x.lot_no}
               className="border-t border-line-soft bg-warn-bg px-4 py-2 text-xs leading-relaxed text-ink">
              <b className="font-mono">{x.lot_no}</b> 반납{' '}
              <b className="tnum">{num(x.returned)}</b> {x.usage_uom} · 이 배치에서 원 로트로 되돌림
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------
   기록서를 읽는 동안 · 읽지 못했을 때 (전수 감사 L-02 · 사용자 2026-12-15)

   전에는 «기록서를 읽는 중» 단추가 꺼진 채로 남았다. 읽기가 실패해도 오류를 보이지
   않고 다시 읽을 길이 없어, 새로 고침 말고는 빠져나갈 수 없었다.
--------------------------------------------------------------------------- */
function SheetLoading({ br, cls }: {
  br: { pending: boolean; error: string | null; load: () => void }; cls: string;
}) {
  if (br.error && !br.pending) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-danger" role="alert">기록서를 읽지 못했습니다 - {br.error}</p>
        <button type="button" onClick={br.load} className={`${cls} w-full`}>기록서 다시 읽기</button>
      </div>
    );
  }
  return <button type="button" disabled className={`${cls} w-full`}>기록서를 읽는 중</button>;
}
