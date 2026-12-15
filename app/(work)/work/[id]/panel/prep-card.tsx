'use client';

import Link from 'next/link';
import { chem } from '@/lib/fmt';
import { altSuffix } from '@/lib/units';
import { prepStock, prepShort } from '@/lib/prep-stock';
import { type LotOpt, type Op, type PlOpt, type Rec, type Skip } from './shared';
import { InfoLine } from '@/components/info-tip';

/* ---------------------------------------------------------------------------
   오늘 할 것 · 챙길 것 (사용자 요청 2026-09-11)

   준비실에 서서 손에 든 종이를 찍으면 이 화면이 열린다. 그때 알아야 하는
   것은 셋이다 - 어제까지 어디까지 갔나, 오늘 무엇을 하나, 무엇을 챙기나.

   ── 오늘이 몇 일차인지 묻지 않는다 ──────────────────────────────────────
   사람에게 묻거나 날짜로 맞히지 않는다. **아직 끝나지 않은 공정 중 제품표준서가
   가장 이르다고 적은 것**이 오늘 할 일이다. 일이 끝나면 저절로 다음으로 넘어간다.
   `typical_day` 는 참고값이므로 다른 날에 해도 막지 않는다 (§3).

   ── 새 질의를 만들지 않는다 ────────────────────────────────────────────
   공정 · 기록 · 자재 로트가 이미 이 화면에 다 와 있다. 같은 것을 또 물으면
   두 값이 갈라질 자리가 생긴다 (§10 과 같은 이유).

   ── 판정하지 않는다 ────────────────────────────────────────────────────
   소요량은 제품표준서와 장입 장수로 계산한 **예정값**이다. 재고가 모자라 보이면
   짚되 막지 않는다 (§2 "경고만") - 통에 실제로 얼마나 남았는지는 사람이 본다.
--------------------------------------------------------------------------- */
export function PrepCard(
  { ops, records, lots, productLots, skips, woId, canManage, woDone, sheets, loadUnit, onGo, goLabel }: {
    ops: Op[]; records: Rec[]; lots: LotOpt[];
    productLots: PlOpt[]; skips: Skip[]; woId: string; canManage: boolean; woDone: boolean;
    sheets: number; loadUnit: string | null;
    /** 오늘 적을 일차가 지금 열린 일차와 다를 때만 온다 */
    onGo: (() => void) | null;
    goLabel: string | null;
  },
) {
  /*
   * 끝난 공정. 재단 이후 공정은 제품 로트마다 기록이 갈리므로 **하나라도
   * 안 끝났으면 안 끝난 것**으로 본다 - 준비물은 남은 것 기준으로 챙긴다.
   */
  const doneOf = (o: Op) => {
    const mine = records.filter((r) => r.operation_id === o.id);
    /*
     * 재단 이후 공정은 제품 로트마다 - 마감했거나 건너뛰었으면(0149 · 멸균 선량 샘플) 그 로트는 끝났다
     * (사용자 2026-11-25 «남은 공정이 0개 여야 하는데..? 멸균 스킵이라고 했잖아?»).
     */
    if (o.after_cutting && productLots.length > 0) {
      return productLots.every((p) =>
        mine.some((r) => r.product_lot_id === p.id && !!r.ended_at)
        || skips.some((s) => s.operation_id === o.id && s.product_lot_id === p.id));
    }
    return mine.length > 0 && mine.every((r) => !!r.ended_at);
  };
  const left = ops.filter((o) => !doneOf(o));
  /*
   * 모든 공정을 마쳤으면 다음 할 일 - 배치 종료 (사용자 2026-11-25 «공정 종료 버튼은 어디에?? 관리자가
   * 공정 종료 할수있는건가?»). 배치 종료는 되돌릴 수 없어 생산관리자 · 시스템관리자가 배치 화면에서 한다.
   */
  if (left.length === 0) {
    if (woDone) return null;
    return (
      <section className="card py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">모든 공정을 마쳤습니다</h2>
          <span className="text-sm text-muted">남은 공정 0개</span>
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          다음은 배치 종료입니다. 생산관리자 · 시스템관리자가 배치 화면에서 합니다. 종료하면 되돌릴 수 없고,
          그다음 편철 표지를 인쇄합니다.
        </p>
        {canManage && (
          <Link href={`/production/${woId}`} className="btn-primary mt-3 w-full justify-center">
            배치 화면에서 배치 종료
          </Link>
        )}
      </section>
    );
  }

  const todayDay = Math.min(...left.map((o) => o.typical_day ?? 99));
  const today = left.filter((o) => (o.typical_day ?? 99) === todayDay);

  /* 오늘 할 공정의 자재를 품목별로 모은다. 같은 자재가 두 공정에 걸리면 더한다 */
  const need = new Map<string, {
    name: string; uom: string; qty: number; known: boolean;
    alt_uom?: string | null; alt_ratio?: string | number | null;
  }>();
  for (const o of today) {
    for (const b of o.bom) {
      const cur = need.get(b.item_id)
        ?? { name: b.item_name, uom: b.usage_uom, qty: 0, known: true, alt_uom: b.alt_uom, alt_ratio: b.alt_ratio };
      if (b.required === null) cur.known = false;
      else cur.qty += Number(b.required);
      need.set(b.item_id, cur);
    }
  }

  /* 재고는 이미 이 화면에 온 로트를 더해 낸다. 연구용 줄이 있는 품목은 재고 무제한 (lib/prep-stock) */
  const stock = prepStock(lots);

  const unit = loadUnit ?? '';

  return (
    <section className="card py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-ink">
          오늘 할 것{todayDay !== 99 ? ` · 보통 ${todayDay}일차` : ''}
        </h2>
        <span className="text-sm text-muted">남은 공정 {left.length}개</span>
      </div>

      {/*
        * 카드가 가리키는 일차가 지금 열린 일차와 다를 때만 나온다. 같으면
        * 누를 것이 없으므로 그리지 않는다 - 늘 있는 단추는 안 보인다.
        */}
      {onGo && goLabel && (
        <button type="button" onClick={onGo}
                className="btn-primary mt-3 w-full">
          {goLabel}
        </button>
      )}

      <ul className="mt-3 space-y-1">
        {today.map((o) => (
          <li key={o.id} className="flex items-baseline gap-3">
            <span className="font-mono text-xs text-faint">{o.code}</span>
            <span className="text-lg font-semibold text-ink">{chem(o.name)}</span>
            {o.qual_managed && !o.qualified && (
              <span className="text-xs font-semibold text-warn">자격 없음</span>
            )}
          </li>
        ))}
      </ul>

      {need.size > 0 && (
        <>
          <p className="label mb-1 mt-4">챙길 것</p>
          <ul className="divide-y divide-line-soft border-y border-line-soft">
            {[...need.entries()].map(([id, n]) => {
              const s = stock.get(id);
              const have = s?.have ?? 0;
              const short = prepShort(s, n);
              return (
                <li key={id} className="flex flex-wrap items-baseline gap-x-4 py-2">
                  <span className="min-w-0 flex-1 text-base text-ink">{n.name}</span>
                  <span className="tnum text-lg font-semibold text-ink">
                    {n.known ? +n.qty.toFixed(6) : '-'} {n.uom}
                    {n.known && altSuffix(n.qty, n) && (
                      <span className="ml-1 text-sm font-normal text-muted">{altSuffix(n.qty, n).trim()}</span>
                    )}
                  </span>
                  {/* 재고도 단위를 붙인다 (사용자 2026-11-20 «왜 재고가 Kg 단위로 나와?» - 단위가 없어 무엇인지 몰랐다) */}
                  {s?.research ? (
                    <span className="text-sm text-muted">연구용 · 재고 무제한</span>
                  ) : (
                    <span className={`tnum text-sm ${short ? 'font-semibold text-warn' : 'text-muted'}`}>
                      재고 {+have.toFixed(6)} {n.uom}{altSuffix(have, n)}{short ? ' · 모자람' : ''}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <InfoLine className="mt-1.5" touch>
            제품표준서와 장입 {sheets}{unit} 으로 계산한 예정값입니다.
            실제로 넣은 양은 공정마다 그대로 적으십시오.
          </InfoLine>
        </>
      )}
    </section>
  );
}
