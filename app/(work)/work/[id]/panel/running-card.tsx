'use client';

import { EndForm } from './end-form';
import { LabelPrintCard } from './label-print-card';
import { MaterialForm } from './material-form';
import { type LotOpt, type Op, type Rec } from './shared';

/* -------------------------------------------------------------------------- */

export function RunningCard({ woId, op, rec, lots, sheets, loadUnit, expiryWarnDays, onEnded }: {
  woId: string; op: Op; rec: Rec; lots: LotOpt[]; sheets: number;
  loadUnit: string | null; expiryWarnDays: number; onEnded?: (day?: number) => void;
}) {
  const recorded = new Set(rec.issues.map((x) => x.item_id));
  /* 로트 없이 쓰는 소모품은 적을 것이 없다. 남은 자재로 세지 않는다 (0129 · S05 와 같은 규칙) */
  const missing = op.bom.filter((b) => b.lot_tracked !== false && !recorded.has(b.item_id));

  return (
    <div>
      {/*
        * 자격 (GMP 점검 G3 · 2026-09-11).
        *
        * **막지 않는다.** 이미 하고 있는 작업을 시스템이 없던 일로 만들 수는
        * 없다 (§1 - 차단은 S01~S05 뿐). 목표는 사람 실수를 줄이는 것이지
        * 사람을 막는 것이 아니다 (사용자 2026-09-11).
        *
        * 자격 관리를 시작하지 않은 공정에는 아무것도 내지 않는다.
        */}
      {op.qual_managed && !op.qualified && (
        <p className="border-b border-warn/40 bg-warn-bg px-4 py-2.5 text-sm leading-relaxed text-ink">
          이 공정의 <b>유효한 자격이 없습니다.</b> 기록은 남길 수 있으나
          검토에서 짚힙니다. 생산관리자에게 알리십시오.
        </p>
      )}
      {/*
        * 자재 투입과 공정 마감을 위아래로 둔다 (UI/UX 검수 2026-11-11). 전에는 탭으로
        * 갈려 마감하려면 탭을 한 번 더 눌렀다.
        */}
      <MaterialForm woId={woId} rec={rec} op={op} lots={lots} sheets={sheets}
                    loadUnit={loadUnit} expiryWarnDays={expiryWarnDays} />
      {(op.label_items?.length ?? 0) > 0 && (
        <div className="border-t border-line">
          <LabelPrintCard woId={woId} rec={rec} items={op.label_items ?? []} />
        </div>
      )}
      <div className="border-t border-line">
        <EndForm woId={woId} rec={rec} op={op} missing={missing} onEnded={onEnded} />
      </div>
    </div>
  );
}
