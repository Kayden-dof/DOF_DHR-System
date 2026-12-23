'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { Star } from '@/components/icons/Star';
import { toggleFavorite } from '@/app/ui-pref-actions';
import { screenGuide } from '@/app/guide-actions';
import type { FindScreen } from '@/components/find-unit';
import { BackIcon, useBack } from '@/components/back-fab';
import Toasts from '@/components/toast';
import type { FormState } from '@/lib/forms';

/* ---------------------------------------------------------------------------
   본문 머리 띠 - 경로 · 즐겨찾기 별 · 도움말 · 열린 화면 탭 (사용자 2026-12-21 · Maison UX)

   Maison 대시보드에서 가져온 것 넷이다.
     1. 경로   «생산 › 작업 지시 › B261217-01». 앞 칸을 누르면 그 목록으로 돌아간다 (← 목록 대신)
     2. 별     지금 화면을 즐겨찾기에 넣고 뺀다. 레일 맨 위에 모인다 (계정에 저장 · 0228)
     3. 도움말 이 화면에서 하는 일 · 차례 · 막힐 때를 옆 서랍으로 (질문창과 같은 지식)
     4. 탭 줄  이번에 연 화면이 탭으로 쌓인다. 눌러 오가고 × 로 닫는다. 두 화면을 견주며 일할 때
               (배치 하나와 일정 · 발주와 재고) 레일을 다시 찾아가지 않게 한다.

   탭 줄은 이 창(브라우저 탭)에만 둔다 - sessionStorage, 로그인별 열쇠. 창을 닫거나 다시 로그인하면
   사라진다 (사용자 2026-12-23 «로그인이 다시 진행됐을때 … 새로 접속한 새로운 상태여야»). 제조 기록이 아니고 다른 PC 로 따라갈 까닭도 없다. 즐겨찾기만 DB 에 둔다.

   이름은 화면 제목(document.title 의 « · » 앞)을 그대로 쓴다 - 화면마다 이미 다른 이름이 붙어 있다
   (app/(admin)/page.tsx metadata 주석: 탭을 여러 개 열어 견주는 일이 있어 탭마다 다른 이름).
--------------------------------------------------------------------------- */

interface OpenTab { href: string; path: string; title: string }
const TAB_MAX = 8;
const TABS_KEY = 'dhr-tabs-';

/** 주소가 걸리는 메뉴 화면. 가장 길게 맞는 것 하나 (/production/abc → /production) */
function screenFor(path: string, screens: FindScreen[]): FindScreen | null {
  let best: FindScreen | null = null;
  for (const s of screens) {
    const hit = s.path === '/' ? path === '/' : path === s.path || path.startsWith(s.path + '/');
    if (hit && (!best || s.path.length > best.path.length)) best = s;
  }
  return best;
}

/* 화면 제목 - «B261217-01 · 주식회사 도프 DHR» 에서 앞쪽 */
function pageTitle(): string {
  return document.title.split(' · ')[0].trim();
}

export default function PageBar({ screens, favorites, who, sid, tools }: {
  screens: FindScreen[];
  favorites: string[];
  who: string;
  /** 로그인마다 다른 값 (세션 발급 시각). 역할을 바꾸거나 잠금을 풀 때는 그대로다 */
  sid: string;
  /** 시각 · 찾기 · 질문 · 알림. 전에는 이 위에 한 줄을 따로 차지했다 (2026-12-23 · 전체 UX 점검 9) */
  tools?: React.ReactNode;
}) {
  const { go: back } = useBack();
  const path = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const [note, setNote] = useState<FormState | undefined>(undefined);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [pending, start] = useTransition();
  const [favs, setFavs] = useState(favorites);
  const [help, setHelp] = useState<{ menu: string; body: string } | null | 'loading'>(null);
  const [title, setTitle] = useState('');
  useEffect(() => { setFavs(favorites); }, [favorites]);

  const key = `${TABS_KEY}${who}-${sid}`;
  const href = path + (search.toString() ? `?${search.toString()}` : '');
  const screen = useMemo(() => screenFor(path, screens), [path, screens]);

  /* 앞 로그인의 탭 줄은 버린다 - 다른 계정의 것도 (공용 PC 에 앞 사람이 보던 화면 이름이 남지 않게) */
  useEffect(() => {
    try {
      for (const k of Object.keys(sessionStorage)) {
        if (k.startsWith(TABS_KEY) && k !== key) sessionStorage.removeItem(k);
      }
    } catch { /* 저장소를 못 쓰면 남은 것도 없다 */ }
  }, [key]);

  /* 화면을 옮기면 탭 줄에 올린다. 제목은 그 화면이 그린 뒤에 바뀌므로 잠깐 기다려 읽는다 */
  useEffect(() => {
    let saved: OpenTab[] = [];
    try { saved = JSON.parse(sessionStorage.getItem(key) ?? '[]'); } catch { saved = []; }
    if (!Array.isArray(saved)) saved = [];
    const put = (t: string) => {
      setTitle(t);
      const i = saved.findIndex((x) => x.path === path);
      const tab = { href, path, title: t || screen?.label || path };
      const next = i >= 0 ? saved.map((x, j) => (j === i ? tab : x)) : [...saved, tab].slice(-TAB_MAX);
      saved = next;
      setTabs(next);
      try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* 가득 찼으면 그만 */ }
    };
    put(pageTitle());
    const t = setTimeout(() => put(pageTitle()), 400);
    return () => clearTimeout(t);
  }, [href, path, key, screen]);

  function closeTab(p: string) {
    const next = tabs.filter((t) => t.path !== p);
    setTabs(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* */ }
    if (p === path) router.push(next.at(-1)?.href ?? (screen?.path ?? '/'));
  }
  function closeOthers() {
    const next = tabs.filter((t) => t.path === path);
    setTabs(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* */ }
  }

  const starred = screen ? favs.includes(screen.path) : false;
  function star() {
    if (!screen) return;
    start(async () => {
      const r = await toggleFavorite(screen.path);
      if (!r.ok) { setNote({ error: r.error ?? '즐겨찾기를 바꾸지 못했습니다' }); return; }
      setFavs(r.favorites ?? []);
      setNote({ ok: true, message: r.favorites?.includes(screen.path) ? '즐겨찾기에 넣었습니다. 레일 맨 위에 있습니다.' : '즐겨찾기에서 뺐습니다.' });
      router.refresh();
    });
  }

  async function openHelp() {
    setHelp('loading');
    setHelp(await screenGuide(path).catch(() => null) ?? { menu: screen?.label ?? '', body: '' });
  }
  useEffect(() => {
    if (!help) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setHelp(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [help]);
  useEffect(() => { setHelp(null); }, [path]);

  /* 경로: 구역 › 화면 › (상세면) 그 화면 제목 */
  const crumbs: { label: string; href?: string }[] = [];
  if (screen) {
    if (screen.group !== screen.label) crumbs.push({ label: screen.group });
    crumbs.push({ label: screen.label, href: screen.path === path ? undefined : screen.path });
    if (screen.path !== path && title && title !== screen.label) crumbs.push({ label: title });
  } else if (title) {
    crumbs.push({ label: title });
  }

  return (
    <>
      <Toasts states={[note]} />
      <div className="dhr-topbar hidden lg:block">
      <div className="dhr-topbar-row">
        <button type="button" onClick={back} aria-label="뒤로" title="뒤로" className="dhr-topbar-back"><BackIcon className="size-4" /></button>
        <nav aria-label="지금 위치" className="min-w-0 flex-1">
          <ol className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
            {crumbs.map((c, i) => (
              <li key={i} className="flex min-w-0 items-center gap-1.5">
                {i > 0 && <span aria-hidden className="text-faint">›</span>}
                {c.href
                  ? <Link href={c.href} className="truncate hover:text-ink hover:underline">{c.label}</Link>
                  : <span className={`truncate ${i === crumbs.length - 1 ? 'font-semibold text-ink' : ''}`}
                          aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
              </li>
            ))}
          </ol>
        </nav>
        {screen && screen.path !== '/work' && (
          <button type="button" onClick={star} disabled={pending}
                  aria-pressed={starred}
                  aria-label={starred ? `${screen.label} 즐겨찾기에서 빼기` : `${screen.label} 즐겨찾기에 넣기`}
                  title={starred ? '즐겨찾기에서 빼기' : '즐겨찾기에 넣기 (레일 맨 위에 모입니다)'}
                  className={`qd-text-action inline-flex h-8 items-center gap-1 px-1 ${starred ? 'text-warn' : 'text-faint'}`}>
            <Star on={starred} />
          </button>
        )}
        <button type="button" onClick={openHelp} className="qd-text-action inline-flex h-8 items-center gap-1 px-1 text-xs"
                aria-haspopup="dialog" title="이 화면 도움말">
          <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center border border-current text-[10px] leading-none">?</span>
          도움말
        </button>
        {tools}
      </div>
      </div>

      {/* 탭이 하나뿐이어도, 아직 못 읽었어도 줄은 늘 선다 - 둘째 탭이 생길 때 본문이 아래로 밀리지 않게
          (사용자 2026-12-23 «탭이 있든 없든 스크롤이 아래로 밀리지 않도록») */}
        <div className="qd-pagebar hidden lg:block">
        <div className="dhr-tabs">
          <ul className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none]" aria-label="열린 화면">
            {tabs.map((t) => {
              const on = t.path === path;
              return (
                <li key={t.path} className={`dhr-tab${on ? ' dhr-tab--on' : ''}`}>
                  <Link href={t.href} aria-current={on ? 'page' : undefined} title={t.title}
                        className="dhr-tab-link">
                    {t.title}
                  </Link>
                  {tabs.length > 1 && (
                    <button type="button" onClick={() => closeTab(t.path)} aria-label={`${t.title} 탭 닫기`}
                            className="dhr-tab-close">×</button>
                  )}
                </li>
              );
            })}
          </ul>
          {tabs.length > 1 && (
            <button type="button" onClick={closeOthers} className="shrink-0 px-3 text-xs text-muted hover:text-ink">
              이 탭만 두기
            </button>
          )}
        </div>
        </div>

      {help && createPortal(
        <div className="fixed inset-0 z-[70] flex justify-end bg-ink/20" onMouseDown={(e) => { if (e.target === e.currentTarget) setHelp(null); }}>
          <aside role="dialog" aria-modal="true" aria-label="이 화면 도움말"
                 className="flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-[var(--sh-3)]">
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <p className="text-xs text-faint">이 화면 도움말</p>
                <h2 className="mt-0.5 text-base font-semibold text-ink">
                  {help === 'loading' ? '읽는 중…' : (help.menu || screen?.label || '도움말')}
                </h2>
              </div>
              <button type="button" onClick={() => setHelp(null)} className="btn-ghost shrink-0" autoFocus>닫기</button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 text-sm leading-relaxed text-body">
              {help !== 'loading' && (help.body
                ? <GuideBody body={help.body} />
                : <p className="text-muted">이 화면의 도움말이 아직 없습니다. 오른쪽 위 «질문» 으로 물어보십시오.</p>)}
            </div>
            <p className="border-t border-line px-5 py-3 text-xs text-faint">
              더 궁금하면 오른쪽 위 «질문» 에 물어보십시오. 같은 지식으로 답합니다.
            </p>
          </aside>
        </div>,
        document.body,
      )}
    </>
  );
}

/*
 * 안내 글은 «이름: 내용» 줄과 «- » 목록 줄로 되어 있다 (lib/help/guide-data.ts). 이름 줄은 굵게,
 * 목록은 들여 쓴다. 꾸미는 것은 이것뿐이다 - 글은 고치지 않는다.
 */
function GuideBody({ body }: { body: string }) {
  const lines = body.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((l, i) => {
        if (!l.trim()) return <div key={i} className="h-1" />;
        const indent = (l.match(/^\s*/)?.[0].length ?? 0);
        const t = l.trim();
        if (/^\[.*\]$/.test(t)) return <p key={i} className="pt-2 text-xs font-semibold text-faint">{t}</p>;
        const m = !t.startsWith('-') ? t.match(/^([^:：]{1,14})[:：]\s*(.*)$/) : null;
        if (m) {
          return (
            <p key={i} className="pt-2">
              <span className="block text-xs font-semibold text-ink">{m[1]}</span>
              {m[2] && <span>{m[2]}</span>}
            </p>
          );
        }
        return (
          <p key={i} style={{ paddingLeft: Math.min(indent, 6) * 6 + (t.startsWith('-') ? 4 : 0) }}
             className={t.startsWith('-') ? 'text-body' : ''}>
            {t}
          </p>
        );
      })}
    </div>
  );
}
