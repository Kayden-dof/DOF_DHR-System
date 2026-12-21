'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { splitLinks } from '@/lib/help/links';

/* ---------------------------------------------------------------------------
   사용안내 질문창 (사용자 2026-12-10 «현장 작업자랑 관리자 둘 다 · 경영에서도»)

   어느 화면에서든 머리줄의 «질문» 을 누르면 오른쪽에 창이 열린다. 지금 보는
   화면 주소를 함께 보내므로 «이 화면에서 무엇을 하나요?» 만으로도 답이 온다.

   ── 쓸데없는 질문은 서버가 먼저 거른다 ────────────────────────────────────
   거른 까닭은 답 자리에 흐린 글로 적는다. 같은 질문은 저장된 답을 바로 보여 준다
   (app/api/help/route.ts). 그 둘에는 바깥 AI 값이 들지 않는다.

   ── 입력칸 밑 안내는 두지 않는다 ────────────────────────────────────────
   질문 글은 바깥 AI(Anthropic)로 간다. 처음엔 그 사실을 입력칸 밑에 늘 적었는데
   사용자가 지우라고 했다 (2026-12-10 «이거 안내 지울것»). 다시 넣지 않는다.

   ── 답 속 화면 링크 ──────────────────────────────────────────────────────
   답이 [생산 › 요청](/production/requests) 꼴로 적은 화면은 누르면 그 화면으로 가고
   창이 닫힌다. links 는 화면 틀이 넘기는 «이 사람이 지금 열 수 있는 주소» 다 -
   거기 없는 주소는 이름만 보인다 (lib/help/links.ts · 사용자 2026-12-10).

   ── 숫자 질문은 DB 가 먼저 ──────────────────────────────────────────────
   «이번 달 몇 배치» 처럼 물으면 서버가 DB 로 세어 바로 답한다(kind 'db', 값이 들지
   않는다). 그 답 밑 «원하는 답이 아닙니다» 를 누르면 같은 질문을 after_db 로 다시
   보내 AI 가 판단한다 - DB 답은 앞선 말로 함께 간다 (사용자 2026-12-10).

   ── 창을 닫아도 대화는 남는다 ────────────────────────────────────────────
   이 부품은 화면 틀(layout)에 있어 화면을 옮겨도 사라지지 않는다. 앞서 나눈 말
   두 번까지를 다음 질문에 붙여 «그럼 취소는요?» 같은 이어 묻기가 된다.
   새로 고침하면 비워진다 - 대화를 서버에 다시 불러오지 않는다.

   머리줄에는 backdrop-blur 가 걸려 있어 fixed 가 잘린다. 창은 body 로 옮겨
   그린다 (components/find-unit.tsx 와 같은 까닭).
--------------------------------------------------------------------------- */

type Kind = 'answer' | 'cached' | 'note' | 'db';
interface Turn {
  q: string; a: string; kind: Kind; busy?: boolean;
  /** DB 답을 물리고 AI 에게 다시 물었다 (그 DB 답 쪽에 붙는다) */
  retried?: boolean;
  /** DB 답을 물린 뒤의 AI 답이다 */
  again?: boolean;
}

const STARTERS = ['이 화면에서는 무엇을 하나요?', '이 화면에서 자주 막히는 곳은 어디인가요?'];

export default function HelpAsk({ className = 'btn-ghost inline-flex items-center gap-2', label = '질문', links = [] }: {
  className?: string; label?: string; links?: string[];
}) {
  const [open, setOpen] = useState(false);
  const openPaths = useMemo(() => new Set(links), [links]);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const path = usePathname();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [turns]);

  function patchLast(fn: (t: Turn) => Turn) {
    setTurns((ts) => ts.length ? [...ts.slice(0, -1), fn(ts[ts.length - 1])] : ts);
  }

  async function ask(text: string, afterDb = false) {
    const question = text.trim();
    if (!question || busy) return;
    /* 앞서 나눈 말: 실제로 답한 것만 두 번까지. DB 답도 든다 - 다시 물을 때 AI 가 그 숫자를 본다 */
    const prev = turns.filter((t) => t.kind !== 'note' && !t.busy && t.a).slice(-2).map((t) => ({ q: t.q, a: t.a }));
    setTurns((ts) => [...ts, { q: question, a: '', kind: 'answer', busy: true, again: afterDb }]);
    setQ('');
    setBusy(true);
    try {
      const res = await fetch('/api/help', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: question, path, prev, after_db: afterDb }),
      });
      if (res.headers.get('x-help') === 'stream' && res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = dec.decode(value, { stream: true });
          patchLast((t) => ({ ...t, a: t.a + chunk }));
        }
        patchLast((t) => ({ ...t, busy: false }));
      } else {
        const data = await res.json().catch(() => ({ kind: 'error', message: '다시 로그인해 주십시오.' }));
        if (data.kind === 'cached') patchLast((t) => ({ ...t, a: data.answer, kind: 'cached', busy: false }));
        else if (data.kind === 'db') patchLast((t) => ({ ...t, a: data.answer, kind: 'db', busy: false }));
        else patchLast((t) => ({ ...t, a: data.message ?? '답을 받지 못했습니다.', kind: 'note', busy: false }));
      }
    } catch {
      patchLast((t) => ({ ...t, a: '연결이 끊겼습니다. 다시 물어 주십시오.', kind: 'note', busy: false }));
    } finally {
      setBusy(false);
    }
  }

  /** DB 답을 물리고 같은 질문을 AI 에게 */
  function retry(i: number) {
    if (busy) return;
    const q0 = turns[i]?.q;
    if (!q0) return;
    setTurns((ts) => ts.map((t, j) => (j === i ? { ...t, retried: true } : t)));
    void ask(q0, true);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void ask(q);
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}
              aria-label="사용안내 질문" title="이 프로그램 쓰는 법을 묻습니다">
        <span aria-hidden className="grid h-5 w-5 place-items-center rounded-full border border-current text-xs leading-none">?</span>
        {label && <span>{label}</span>}
      </button>

      {open && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="사용안내 질문"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
          className="fixed inset-0 z-[80] flex justify-end bg-ink/20"
        >
          <section className="flex h-full w-full max-w-[440px] flex-col border-l border-line bg-surface shadow-[var(--sh-3)]">
            <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">사용안내 질문</h2>
                <p className="mt-0.5 text-xs text-muted">이 프로그램 쓰는 법을 답합니다</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="btn-ghost" aria-label="닫기">닫기</button>
            </header>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {turns.length === 0 ? (
                <div className="space-y-2">
                  <p className="text-sm text-muted">하려는 일이나 막힌 곳을 적어 주십시오. 지금 보는 화면을 함께 보냅니다.</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {STARTERS.map((s) => (
                      <button key={s} type="button" onClick={() => void ask(s)}
                              className="rounded-full border border-line px-3 py-1.5 text-left text-xs text-ink hover:bg-canvas">
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <ol className="space-y-5">
                  {turns.map((t, i) => (
                    <li key={i} className="space-y-2">
                      <p className="ml-8 rounded-lg bg-canvas px-3 py-2 text-sm text-ink whitespace-pre-wrap">{t.q}</p>
                      {t.again && <p className="text-xs text-faint">원하는 답이 아니라고 하셔서 AI가 다시 판단합니다.</p>}
                      <div className={`text-sm leading-relaxed whitespace-pre-wrap ${t.kind === 'note' ? 'text-muted' : 'text-ink'}`}>
                        {t.a
                          ? splitLinks(t.a, openPaths, t.busy).map((p, j) => typeof p === 'string' ? p : (
                              <Link key={j} href={p.href} onClick={() => setOpen(false)}
                                    className="font-semibold text-brand underline underline-offset-2">
                                {p.label}
                              </Link>
                            ))
                          : (t.busy ? <span className="text-faint">답을 쓰는 중입니다…</span> : null)}
                      </div>
                      {t.kind === 'cached' && <p className="text-xs text-faint">앞서 같은 질문에 드린 답입니다.</p>}
                      {t.kind === 'db' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs text-faint">DB에서 바로 센 값입니다.</p>
                          {!t.retried && (
                            <button type="button" onClick={() => retry(i)} disabled={busy}
                                    className="rounded-full border border-line px-3 py-1 text-xs text-ink hover:bg-canvas">
                              원하는 답이 아닙니다
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              <div ref={endRef} />
            </div>

            <form onSubmit={submit} className="border-t border-line px-5 py-4">
              <div className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(q); }
                  }}
                  rows={2}
                  maxLength={500}
                  aria-label="질문"
                  placeholder="예: 출하 요청은 어디서 적나요?"
                  className="input flex-1 resize-none"
                />
                <button type="submit" disabled={busy || !q.trim()} className="btn-primary shrink-0">묻기</button>
              </div>
            </form>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
