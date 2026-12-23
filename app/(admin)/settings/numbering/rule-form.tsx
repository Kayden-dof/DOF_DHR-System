'use client';

import { useEffect, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import { RESET_CYCLES } from '@/lib/forms';
import type { FormState } from '@/lib/forms';
import { InfoTip } from '@/components/info-tip';
import { saveRule, previewPattern, type Preview } from './actions';
import { Tag } from '@/components/ui';

export interface ExistingRule {
  id: string;
  pattern: string;
  reset: string;
  seq_width: number;
  item_id: string | null;
  item_type?: string | null;
}

export interface ItemOption { id: string; code: string; name: string }

const TOKENS = [
  { t: '{YYYY}', d: '연도 4자리' },
  { t: '{YY}', d: '연도 2자리' },
  { t: '{MM}', d: '월' },
  { t: '{DD}', d: '일' },
  { t: '{SEQ:4}', d: '순번' },
  { t: '{ITEM}', d: '품목 코드' },
  { t: '{MODEL}', d: '형명 뒤 8자리' },
  { t: '{BATCH}', d: '생산 배치번호' },
];

const cycleLabel = (c: string) => RESET_CYCLES.find((r) => r.code === c)?.label ?? c;

export default function RuleForm({
  target,
  targetLabel,
  existing,
  activeRules = [],
  items,
  types,
  fixedItemId,
  today,
  onDone,
}: {
  target: string;
  targetLabel: string;
  /** 처음 칸을 채울 규칙. 무엇을 교체하는지는 이것이 아니라 고른 범위가 정한다 */
  existing: ExistingRule | null;
  /** 이 대상의 활성 규칙 전부. 고른 범위에 활성 규칙이 있는지 보는 데 쓴다 */
  activeRules?: ExistingRule[];
  /** 품목별 규칙을 만들 수 있는 대상이면 목록이 온다. 빈 배열이면 공통만 */
  items: ItemOption[];
  /** 품목 종류 고르개. 주면 종류별 규칙을 낼 수 있다 (0097) */
  types?: { value: string; label: string }[];
  /** 교체일 때 그 규칙이 이미 매인 품목. 바꾸지 못한다 */
  fixedItemId?: string | null;
  today: string;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(saveRule, {});
  const [pattern, setPattern] = useState(existing?.pattern ?? '');
  const [reset, setReset] = useState(existing?.reset ?? 'YEARLY');
  const [seqWidth, setSeqWidth] = useState(existing?.seq_width ?? 4);
  const [itemId, setItemId] = useState(fixedItemId ?? existing?.item_id ?? '');
  /* 품목 종류별 규칙 (0097). 종류를 고르면 그 종류의 품목이 전부 이 형식이 된다 */
  const [itemType, setItemType] = useState(existing?.item_type ?? '');
  const [preview, setPreview] = useState<Preview>({});

  const itemCode = items.find((i) => i.id === itemId)?.code ?? null;

  /*
   * 고른 범위(품목 · 종류)에 이미 활성 규칙이 있는가. 있으면 교체이고 없으면 등록이다.
   *
   * 서버가 같은 기준으로 정한다 (actions.ts). 여기서는 글과 단추를 그 기준에 맞출
   * 뿐이다 - 교체라고 적어 놓고 다른 규칙을 내리거나, 등록이라고 적어 놓고 규칙을
   * 내리면 화면이 거짓말을 하는 것이다.
   */
  const current = activeRules.find(
    (r) => (r.item_id ?? '') === itemId && (r.item_type ?? '') === itemType) ?? null;
  const typeLabel = types?.find((t) => t.value === itemType)?.label ?? null;

  useEffect(() => {
    const id = setTimeout(() => {
      previewPattern(pattern, seqWidth, itemCode).then(setPreview);
    }, 250);
    return () => clearTimeout(id);
  }, [pattern, seqWidth, itemCode]);

  /*
   * 순번 토큰이 없으면 회차마다 같은 번호가 나온다 - 대개는 결함이다.
   *
   * 그런데 `{BATCH}` 는 예외다. 미리보기는 배치를 모르니 1·2회차가 똑같이
   * `{BATCH}` 로 보이지만, 실제로는 배치마다 다른 번호가 선다. 그것을 못
   * 가리면 멸균 배치 규칙(`{BATCH}`)을 세울 때마다 빨간 경고가 뜬다
   * (사용자 지적 2026-09-07). 거짓 경보는 사람이 경고를 안 믿게 만든다.
   */
  const hasBatchToken = pattern.includes('{BATCH}');
  const sameTwice = !!preview.first && preview.first === preview.second;
  const noSeqToken = sameTwice && !hasBatchToken;
  const cycleChanged = !!current && current.reset !== reset;
  const samePattern = !!current && current.pattern === pattern.trim();

  // 성공하면 폼을 접고 결과만 남긴다. 등록됐다는 확인이 화면에 없으면
  // 같은 규칙을 두 번 넣게 된다. 그러면 활성 규칙 중복으로 거부되거나,
  // 교체 경로에서는 이력만 지저분해진다.
  if (state.ok && state.message) {
    return (
      <div className="border-t border-line bg-ok-bg px-4 py-4">
        <p className="text-sm leading-relaxed text-ink">
          <Tag tone="ok" className="mr-2">완료</Tag>
          {state.message}
        </p>
        <button type="button" onClick={onDone} className="btn-ghost mt-3">
          닫기
        </button>
      </div>
    );
  }

  return (
    <form action={formAction} className="border-t border-line bg-canvas px-4 py-4">
      <input type="hidden" name="target" value={target} />

      <p className="mb-3 text-xs leading-relaxed text-muted">
        {current ? (
          <>
            <b className="text-ink">규칙 교체</b> - {typeLabel ? `${typeLabel} 종류의 ` : ''}기존 규칙{' '}
            <code className="font-mono">{current.pattern}</code>을 내리고 새 규칙을
            등록합니다. 다른 범위의 규칙은 그대로입니다. 한 번에 처리되므로 채번이 끊기는
            순간은 없습니다.
          </>
        ) : typeLabel ? (
          <>
            <b className="text-ink">{typeLabel} 종류 규칙 등록</b> - 이 종류에는 활성 규칙이
            없어 새로 등록합니다. 다른 규칙은 내리지 않습니다.
          </>
        ) : items.length > 0 ? (
          <>
            <b className="text-ink">품목별 규칙</b> - 고른 품목만 이 형식으로 채번됩니다.
            공통 규칙은 그대로 두고 그 위에 얹습니다.
          </>
        ) : (
          <>
            <b className="text-ink">{targetLabel}</b> 채번 규칙을 등록합니다.
          </>
        )}{' '}
        <b className="text-ink">등록한 규칙은 수정할 수 없습니다.</b> 바꾸려면 내리고 새로
        등록해야 하며, 그 이력이 남습니다.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`pattern-${target}`}>패턴</label>
          <input
            id={`pattern-${target}`}
            name="pattern"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            placeholder="DX-{YY}{MM}-{SEQ:4}"
            required
            className="input font-mono"
            autoComplete="off"
          />
        </div>

        {items.length > 0 && (
          /*
           * 품목별 규칙은 공통 규칙보다 우선한다 (§4.10). 품목을 고르면 그
           * 품목만 이 형식으로 채번되고, 나머지는 공통 규칙을 계속 쓴다.
           *
           * 교체할 때는 고른 품목을 바꾸지 못한다. 바꾸면 교체가 아니라
           * 다른 규칙을 새로 만드는 것이고, 내리려던 규칙은 그대로 살아 있게 된다.
           */
          <div className="sm:col-span-2 has-tip">
            <label className="label" htmlFor={`item-${target}`}>적용 품목</label>
            <select
              id={`item-${target}`}
              name="item_id"
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              disabled={fixedItemId !== undefined && fixedItemId !== null}
              required
              className="input"
            >
              <option value="">품목을 선택하십시오</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.code} · {i.name}</option>
              ))}
            </select>
            <InfoTip label="적용 품목">
              품목을 선택하면 그 품목만 이 형식으로 채번되고, 나머지는 공통 규칙을 씁니다.
            </InfoTip>
          </div>
        )}

        {types && items.length === 0 && (
          /*
           * 종류별 규칙 (0097). 사내 번호 체계가 자재 로트 접두어를 원자재 R ·
           * 포장재 P · 시약 M 으로 가른다. 품목마다 규칙을 만들면 품목 수만큼
           * 규칙이 생기므로 종류로 한 번에 건다.
           *
           * 고르는 차례는 품목별 > 종류별 > 공통이다. 좁은 것이 먼저다.
           */
          <div className="sm:col-span-2 has-tip">
            <label className="label" htmlFor={`type-${target}`}>적용 품목 종류</label>
            <select id={`type-${target}`} name="item_type" value={itemType}
                    onChange={(e) => setItemType(e.target.value)} className="input">
              <option value="">종류를 가리지 않음 (공통 규칙)</option>
              {types.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            <InfoTip label="적용 품목 종류">
              종류를 고르면 그 종류의 품목만 이 형식으로 채번되고, 나머지는 공통 규칙을
              씁니다. 품목별 규칙이 있으면 그쪽이 먼저입니다. 이미 규칙이 있는 종류를
              고르면 그 규칙만 교체되고, 없는 종류를 고르면 다른 규칙은 그대로 둔 채
              새로 등록됩니다.
            </InfoTip>
          </div>
        )}

        <div>
          <label className="label" htmlFor={`reset-${target}`}>순번 초기화 주기</label>
          <select
            id={`reset-${target}`}
            name="reset"
            value={reset}
            onChange={(e) => setReset(e.target.value)}
            className="input"
          >
            {RESET_CYCLES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label} - {c.note}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor={`width-${target}`}>순번 자릿수</label>
            <input
              id={`width-${target}`}
              name="seq_width"
              type="number"
              min={1}
              max={10}
              value={seqWidth}
              onChange={(e) => setSeqWidth(Number(e.target.value))}
              className="input tnum"
            />
          </div>
          <div>
            <label className="label" htmlFor={`eff-${target}`}>시행일</label>
            <input
              id={`eff-${target}`}
              name="effective_from"
              type="date"
              defaultValue={today}
              required
              className="input tnum"
            />
          </div>
        </div>
      </div>

      {/* 토큰 도움말 -------------------------------------------------------- */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {TOKENS.map((k) => (
          <button
            key={k.t}
            type="button"
            onClick={() => setPattern((p) => p + k.t)}
            title={k.d}
            className="rounded-md border border-line-strong bg-surface px-2 py-1 font-mono text-xs
                       text-muted hover:border-brand hover:text-brand"
          >
            {k.t}
          </button>
        ))}
      </div>

      {/* 미리보기 ----------------------------------------------------------- */}
      <div className="mt-4 rounded-md border border-line bg-surface px-4 py-3 has-tip">
        <p className="label">형식 미리보기</p>
        {preview.error ? (
          <p className="text-sm text-danger">{preview.error}</p>
        ) : preview.first ? (
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="font-mono text-lg font-semibold tnum text-ink">{preview.first}</span>
            <span className="font-mono text-sm tnum text-muted">→ {preview.second}</span>
          </div>
        ) : (
          <p className="text-sm text-faint">패턴을 입력하면 형식이 표시됩니다.</p>
        )}
        <InfoTip label="형식 미리보기">
          순번 1·2회차의 형식입니다. 실제 다음 순번은 관리 화면에서도 보이지 않습니다.
        </InfoTip>
      </div>

      {/* 경고 --------------------------------------------------------------- */}
      {noSeqToken && (
        <Alert tone="danger">
          패턴에 순번 토큰이 없습니다. 1회차와 2회차가 같은 번호로 나옵니다
          첫 발행 이후 전부 중복이 됩니다. <code className="font-mono">{'{SEQ:4}'}</code>를
          입력하십시오.
        </Alert>
      )}

      {hasBatchToken && sameTwice && (
        <Alert tone="warn">
          <b>배치마다 다른 번호가 섭니다.</b> 미리보기는 어느 배치인지 모르므로
          <code className="font-mono"> {'{BATCH}'} </code>를 그대로 보여 줍니다.
          순번 토큰이 없으므로 <b>같은 배치로 두 번 발행하면 같은 번호</b>가 되어
          막힙니다 - 멸균처럼 한 배치에 한 번만 나가는 자리에서는 그것이 규칙을
          지키는 방식입니다. 두 번 나갈 수 있으면
          <code className="font-mono"> {'{SEQ:1}'} </code>을 뒤에 붙이십시오.
        </Alert>
      )}

      {cycleChanged && (
        <Alert tone={samePattern ? 'danger' : 'warn'}>
          <b>순번이 이어지지 않습니다.</b> 초기화 주기를 {cycleLabel(current!.reset)}에서{' '}
          {cycleLabel(reset)}로 바꾸면 카운터의 주기 키가 달라져 승계가 일어나지 않고 1번부터
          시작합니다.
          {samePattern && (
            <>
              {' '}
              <b>패턴까지 기존과 같으므로 이미 발행된 번호가 그대로 다시 나옵니다.</b> 패턴을
              함께 바꾸십시오.
            </>
          )}
        </Alert>
      )}

      {state.error && <Alert tone="danger">{state.error}</Alert>}

      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '처리 중…' : current ? '규칙 교체' : '규칙 등록'}
        </button>
        <button type="button" onClick={onDone} className="btn-ghost">
          닫기
        </button>
      </div>
    </form>
  );
}

function Alert({ tone, children }: { tone: 'danger' | 'warn'; children: React.ReactNode }) {
  const cls =
    tone === 'danger'
      ? 'bg-danger-bg text-danger border-danger/30'
      : 'bg-warn-bg text-warn border-warn/30';
  return (
    <p role="alert" className={`mt-3 rounded-md border px-3 py-2 text-sm leading-relaxed ${cls}`}>
      {children}
    </p>
  );
}
