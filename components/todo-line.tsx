import Link from 'next/link';
import { TODO_KIND, URGENT_DAYS, todoDue, type TodoRow } from '@/lib/todo';

/** 조치할 일 한 줄 - 현황 판과 아침 알림이 같이 그린다 */
export function TodoLine({ row: t, onOpen }: { row: TodoRow; onOpen?: () => void }) {
  return (
    <li className="border-b border-line-soft">
      <Link href={t.href} onClick={onOpen} className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface-sub">
        <span className="w-16 shrink-0 text-xs text-faint">{TODO_KIND[t.kind] ?? t.kind}</span>
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className="whitespace-nowrap font-mono text-sm text-ink">{t.title}</span>
          {t.sub && <span className="min-w-0 text-xs text-muted">{t.sub}</span>}
        </span>
        <span className={`tnum shrink-0 text-xs font-semibold ${
          t.days_left === null || t.days_left < 0 ? 'text-danger'
            : t.days_left <= URGENT_DAYS ? 'text-warn' : 'text-muted'}`}>
          {todoDue(t)}
        </span>
      </Link>
    </li>
  );
}
