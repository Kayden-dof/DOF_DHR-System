'use client';

import { useState } from 'react';
import { useActionState } from '@/components/keep-form';
import { fmtDate, fmtDateTime, shortId } from '@/lib/fmt';
import { RESET_CYCLES, type FormState } from '@/lib/forms';
import { retireRule } from './actions';
import RuleForm, { type ItemOption } from './rule-form';
import { Tag } from '@/components/ui';

/*
 * 자재 로트만 종류별 규칙을 낸다 (0097). 사내 번호 체계가 원자재 R · 포장재 P ·
 * 시약과 소모품 M 으로 접두어를 가르기 때문이다.
 *
 * 원액(SOLUTION)도 자재 로트 한 줄이라 여기서 규칙을 건다. 원액 로트의 번호는
 * 제조일로 만들어지고(0097), 사내에서 만든 것이라 입고 로트와 접두어를 달리
 * 두려는 제조소가 있다. 규칙을 안 걸면 공통 규칙이 번호를 낸다.
 *
 * 완제품(FIN)은 여기 없다. 완제품은 자재 로트가 아니라 제품 로트로 선다.
 * 이 목록은 설정이 아니라 스키마의 열거형이다 - 품목 종류가 무엇무엇인지는
 * 표가 정하지 제조소가 정하지 않는다.
 */
const MATERIAL_TYPES = [
  { value: 'RAW', label: '원자재' },
  { value: 'REAGENT', label: '시약' },
  { value: 'PROCESS', label: '공정 자재 · 소모품' },
  { value: 'SOLUTION', label: '원액' },
  { value: 'PACK', label: '포장재' },
];

export interface RuleRow {
  id: string;
  target: string;
  item_id: string | null;
  /** 종류별 규칙의 품목 종류 (0097). 공통 · 품목별 규칙이면 null */
  item_type: string | null;
  pattern: string;
  reset: string;
  seq_width: number;
  is_active: boolean;
  effective_from: string;
  registered_at: Date;
  registered_by_name: string;
  sample: string;
  item_code: string | null;
  item_name: string | null;
}

const cycleLabel = (c: string) => RESET_CYCLES.find((r) => r.code === c)?.label ?? c;

export default function TargetCard({
  code, label, note, rules, items, today, writable = true,
}: {
  code: string;
  label: string;
  note: string;
  rules: RuleRow[];
  items: ItemOption[];
  today: string;
  /** 이 세션이 쓸 수 있는가. 못 쓰면 등록 · 교체 · 내림을 아예 그리지 않는다 */
  writable?: boolean;
}) {
  /*
   * 두 길을 갈라 둔다.
   *
   *   replace  공통 규칙을 내리고 새로 등록한다. 한 트랜잭션에서 끝난다
   *   item     품목별 규칙을 하나 더 얹는다. 내리는 것이 없다
   *
   * 하나로 두었더니 품목별 규칙을 얹으려고 연 폼이 교체 모드라, 등록하는 순간
   * 공통 규칙이 함께 내려갔다. 품목별 규칙은 공통 규칙과 나란히 사는 것이지
   * 대신하는 것이 아니다 (§4.10).
   */
  const [open, setOpen] = useState<'replace' | 'item' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [retireState, retireAction, retiring] = useActionState<FormState, FormData>(
    retireRule, {},
  );

  /*
   * 공통 규칙은 품목도 종류도 매이지 않은 활성 규칙이다.
   *
   * 전에는 «품목이 없는» 첫 활성 규칙을 공통으로 골랐다. 종류별 규칙(0097)도
   * 품목이 없으므로 셋 중 하나가 공통 자리에 앉고, 나머지 활성 규칙(포장재 P ·
   * 시약 M)은 «지난 규칙» 으로 숨었다. 화면은 R 만 쓰는 것처럼 보였는데 시약
   * 입고는 M 으로 번호가 났다 (사용자 2026-11-09 «시약 앞에 M 아니고 R»).
   */
  const active = rules.find((r) => r.is_active && !r.item_id && !r.item_type) ?? null;
  /* 종류별 활성 규칙 (0097). 공통 규칙보다 우선하고, 품목별 규칙보다는 뒤다 */
  const perType = rules.filter((r) => r.is_active && !r.item_id && r.item_type);
  /*
   * 품목별 활성 규칙. 공통 규칙보다 우선한다 (§4.10).
   *
   * 공통 규칙 하나만 보여 주고 있었더니, 품목별 규칙이 등록되어 있어도 화면은
   * 공통 규칙을 그대로 띄웠다. 실제 발행은 품목별 규칙을 쓰는데 화면은 다른
   * 형식을 보여 주는 셈이다.
   */
  const perItem = rules.filter((r) => r.is_active && r.item_id);
  const history = rules.filter((r) => r !== active && !perItem.includes(r) && !perType.includes(r));
  /* 폼이 고른 범위의 활성 규칙을 찾는 재료 */
  const activeRules = rules.filter((r) => r.is_active).map((r) => ({
    id: r.id, pattern: r.pattern, reset: r.reset, seq_width: r.seq_width,
    item_id: r.item_id, item_type: r.item_type,
  }));
  const typed = code === 'MATERIAL_LOT';

  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">{label}</h2>
        <code className="font-mono text-xs text-faint">{note}</code>
        {!active && (
          <Tag tone="warn">규칙 없음 · 채번 불가</Tag>
        )}
        <div className="ml-auto flex gap-2">
          {writable && !open && items.length > 0 && active && (
            <button onClick={() => setOpen('item')} className="btn-ghost">
              품목별 규칙
            </button>
          )}
          {writable && !open && (
            <button onClick={() => setOpen('replace')} className="btn-ghost">
              {typed ? '규칙 등록 · 교체' : active ? '규칙 교체' : '규칙 등록'}
            </button>
          )}
          {writable && active && !open && !confirming && (
            <button
              onClick={() => setConfirming(true)}
              className="btn-ghost text-muted"
            >
              내리기
            </button>
          )}
        </div>
      </header>

      {active ? (
        <div className="grid gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="패턴">
            <code className="font-mono text-sm font-semibold text-ink">{active.pattern}</code>
          </Field>
          <Field label="형식 예시">
            <span className="font-mono text-sm tnum text-brand">{active.sample}</span>
          </Field>
          <Field label="초기화 주기">{cycleLabel(active.reset)}</Field>
          <Field label="순번 자릿수">
            <span className="tnum">{active.seq_width}</span>
          </Field>
          <Field label="시행일">
            <span className="tnum">{fmtDate(active.effective_from)}</span>
          </Field>
          <Field label="등록자">{active.registered_by_name}</Field>
          <Field label="등록 일시">
            <span className="tnum">{fmtDateTime(active.registered_at)}</span>
          </Field>
          <Field label="규칙 ID">
            <span className="font-mono text-xs text-faint">{shortId(active.id)}</span>
          </Field>
        </div>
      ) : (
        <p className="px-4 py-4 text-sm leading-relaxed text-muted">
          활성 규칙이 없습니다. 이 대상으로 <code className="font-mono">next_number()</code>를
          부르면 예외가 납니다.
        </p>
      )}

      {perItem.length > 0 && (
        <div className="border-t border-line-soft">
          <p className="bg-surface-low px-4 py-2 text-xs font-semibold tracking-wide text-muted">
            품목별 규칙 {perItem.length}건 · 공통 규칙보다 우선합니다
          </p>
          <ul className="divide-y divide-line-soft">
            {perItem.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <span className="font-mono text-sm font-semibold text-ink">
                  {r.item_code}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted">{r.item_name}</span>
                <code className="font-mono text-xs text-body">{r.pattern}</code>
                <span className="font-mono text-xs tnum text-brand">{r.sample}</span>
                {writable && (
                  <RetireRow id={r.id} action={retireAction} pending={retiring} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {perType.length > 0 && (
        <div className="border-t border-line-soft">
          <p className="bg-surface-low px-4 py-2 text-xs font-semibold tracking-wide text-muted">
            종류별 규칙 {perType.length}건 · 그 종류의 품목은 공통 규칙 대신 이 형식을 씁니다
          </p>
          <ul className="divide-y divide-line-soft">
            {perType.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <span className="text-sm font-semibold text-ink">
                  {MATERIAL_TYPES.find((t) => t.value === r.item_type)?.label ?? r.item_type}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-faint">{r.item_type}</span>
                <code className="font-mono text-xs text-body">{r.pattern}</code>
                <span className="font-mono text-xs tnum text-brand">{r.sample}</span>
                {writable && (
                  <RetireRow id={r.id} action={retireAction} pending={retiring} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {retireState.ok && retireState.message && (
        <p className="border-t border-line bg-ok-bg px-4 py-3 text-sm leading-relaxed text-ink">
          <Tag tone="ok" className="mr-2">완료</Tag>
          {retireState.message}
        </p>
      )}

      {confirming && active && (
        <form action={retireAction} className="border-t border-line bg-warn-bg px-4 py-3">
          <input type="hidden" name="id" value={active.id} />
          <p className="text-sm leading-relaxed text-ink">
            <b>{label}</b> 규칙을 내립니다. 내린 규칙은 <b>다시 활성화할 수 없습니다.</b>{' '}
            새 규칙을 등록하기 전까지 이 대상은 채번할 수 없습니다.
          </p>
          {retireState.error && (
            <p role="alert" className="mt-2 text-sm text-danger">{retireState.error}</p>
          )}
          <div className="mt-3 flex gap-2">
            <button type="submit" disabled={retiring} className="btn-danger">
              {retiring ? '처리 중…' : '내린다'}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="btn-ghost"
            >
              닫기
            </button>
          </div>
        </form>
      )}

      {open === 'replace' && (
        <RuleForm
          target={code}
          targetLabel={label}
          existing={
            active
              ? { id: active.id, pattern: active.pattern, reset: active.reset,
                  seq_width: active.seq_width, item_id: null }
              : null
          }
          activeRules={activeRules}
          items={[]}
          types={code === 'MATERIAL_LOT' ? MATERIAL_TYPES : undefined}
          today={today}
          onDone={() => setOpen(null)}
        />
      )}

      {open === 'item' && (
        <RuleForm
          target={code}
          targetLabel={label}
          existing={null}
          activeRules={activeRules}
          items={items.filter((i) => !perItem.some((r) => r.item_id === i.id))}
          today={today}
          onDone={() => setOpen(null)}
        />
      )}

      {history.length > 0 && (
        <details className="border-t border-line">
          <summary className="cursor-pointer px-4 py-2 text-xs font-semibold text-muted hover:bg-canvas">
            지난 규칙 {history.length}건
          </summary>
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul">
              <thead>
                <tr>
                  <th className="th">패턴</th>
                  <th className="th">주기</th>
                  <th className="th">자릿수</th>
                  <th className="th">품목</th>
                  <th className="th">시행일</th>
                  <th className="th">등록</th>
                  <th className="th">상태</th>
                </tr>
              </thead>
              <tbody>
                {history.map((r) => (
                  <tr key={r.id}>
                    <td className="td font-mono ">{r.pattern}</td>
                    <td className="td ">{cycleLabel(r.reset)}</td>
                    <td className="td tnum ">{r.seq_width}</td>
                    <td className="td font-mono text-faint">
                      {r.item_code ?? (r.item_id ? shortId(r.item_id) : '공통')}
                    </td>
                    <td className="td tnum ">{fmtDate(r.effective_from)}</td>
                    <td className="td text-muted">
                      {r.registered_by_name} · {fmtDateTime(r.registered_at)}
                    </td>
                    <td className="td">
                      <span
                        className={`chip ${
                          r.is_active ? 'bg-ok-bg text-ok' : 'bg-canvas text-faint'
                        }`}
                      >
                        {r.is_active ? '활성' : '내림'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------
   품목별 · 종류별 규칙 내리기 (UI/UX 검수 2026-11-11)

   전에는 한 번 누르면 곧장 제출됐다. 내린 규칙은 다시 켤 수 없다 - 공통 규칙의
   내리기처럼 한 번 더 묻고, 무엇이 바뀌는지 그 자리에 적는다.
--------------------------------------------------------------------------- */
function RetireRow({ id, action, pending }: {
  id: string; action: (f: FormData) => void; pending: boolean;
}) {
  const [ask, setAsk] = useState(false);
  if (!ask) {
    return (
      <button type="button" onClick={() => setAsk(true)} className="qd-text-action">
        내리기
      </button>
    );
  }
  return (
    <form action={action} className="flex w-full flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="id" value={id} />
      <span className="text-xs text-warn">
        내리면 다시 켤 수 없습니다. 이 품목은 그다음 규칙(종류별 · 공통)으로 채번됩니다.
      </span>
      <button type="submit" disabled={pending} className="qd-text-action qd-text-action--danger">
        내린다
      </button>
      <button type="button" onClick={() => setAsk(false)} className="qd-text-action">닫기</button>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold text-muted">{label}</div>
      <div className="mt-0.5 text-sm text-ink">{children}</div>
    </div>
  );
}
