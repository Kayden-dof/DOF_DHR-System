'use client';

import { useBrSheet, formEmpty } from '../br-sheet';
import { Tag } from '@/components/ui';

/* ---------------------------------------------------------------------------
   공정 판의 기록서 단추 - 양식마다 하나 (본 기록서가 처음 · 2026-11-12)

   한 공정에 양식이 둘 이상이면(본 기록서 + 별첨) 별첨 단추가 아래에 붙는다.
   안 적은 별첨은 «해당할 때만» 이고 빈 칸으로 세지 않는다 (lib/br-sheet 머리말).
--------------------------------------------------------------------------- */
export function FormOpeners({ br, first, primary, onOpen, view = false }: {
  br: ReturnType<typeof useBrSheet>; first: string; primary: boolean; onOpen: () => void;
  /** 보기만 - 적은 것이 있는 양식만 내고 빈 칸을 세지 않는다 (마감된 일차) */
  view?: boolean;
}) {
  const forms = (br.sheet?.forms ?? []).filter((f) => !view || f.inUse);
  return (
    <>
      {forms.map((f, i) => {
        const left = formEmpty(f);
        const lead = i === 0 && primary;
        return (
          <button key={f.docId} type="button" disabled={br.pending}
                  onClick={() => br.pick(f.docId, onOpen)}
                  className={`${lead ? 'btn-primary' : 'btn-ghost'} w-full`}>
            {i === 0 ? first : `${f.label} ${view ? '보기' : '열기'}`}
            {view ? null
              : !f.inUse ? <Tag tone="quiet">해당할 때만</Tag>
              : left > 0 ? <span className={`chip ${lead ? 'bg-white/90' : 'bg-warn-bg'} text-warn`}>빈 칸 {left}</span>
              : null}
          </button>
        );
      })}
      {br.error && <p role="alert" className="text-sm font-semibold text-danger">{br.error}</p>}
    </>
  );
}
