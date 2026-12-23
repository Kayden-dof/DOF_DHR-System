import { requireUser, canWrite, blocksScreen } from '@/lib/session';
import { withUser } from '@/lib/db';
import { fmtDate } from '@/lib/fmt';
import Denied from '@/components/denied';
import { Panel, Empty, Tag, Truncated } from '@/components/ui';
import { SubNav } from '../../nav';
import { PRODUCTION_NAV } from '../../sections';
import { PageShell, FilterBar } from '@/components/shell';
import { Table, Th, Td, IdCell, TwoLine, ActionTh, RowLink } from '@/components/table';
import { NewRequestForm } from './request-forms';
import { REQUEST_PURPOSES as PURPOSES, REQUEST_PURPOSE_LABEL as PURPOSE_LABEL } from '@/lib/request-ledger';
import { todayKST } from '@/lib/kst';

/* 브라우저 탭 · 열린 화면 탭의 이름. 없으면 모두 시스템 이름으로 떠 어느 화면인지 알 수 없다 (2026-12-23) */
export const metadata = { title: '요청' };

/* ---------------------------------------------------------------------------
   요청 대장 (0201 · 사용자 2026-12-03 «A F705 올리기»)

   품질 · 연구개발 · 영업이 낸 F705 작업요청서를 지시 없이 먼저 적고, 이어진 배치와 인계를 한 줄로 본다.
   «진행» 은 저장하지 않는다 - 이어진 배치나 인계가 있는 열린 요청이다.
--------------------------------------------------------------------------- */
type Search = Promise<{ purpose?: string; status?: string; q?: string }>;

interface Row {
  id: string; request_no: string; received_on: string; request_dept: string | null; requester: string | null;
  purpose: string | null; urgent: boolean; stage: string; items: string | null; due: string | null;
  batches: string | null; handed: number;
}

const STAGE: Record<string, { label: string; tone: string }> = {
  OPEN: { label: '접수', tone: 'info' },
  PROGRESS: { label: '진행', tone: 'brand' },
  DONE: { label: '완료', tone: 'ok' },
  CANCELLED: { label: '취소', tone: 'faint' },
};

export default async function RequestsPage({ searchParams }: { searchParams: Search }) {
  const user = await requireUser();
  if (blocksScreen(user, '/production/requests')) return <Denied what="요청 대장" need="생산관리자 또는 시스템관리자" />;
  const sp = await searchParams;
  const purpose = sp.purpose && PURPOSE_LABEL[sp.purpose] ? sp.purpose : null;
  const stage = sp.status && STAGE[sp.status] ? sp.status : null;
  const q = (sp.q || '').trim() || null;

  const d = await withUser(user, async (db) => ({
    rows: await db.rows<Row>(
      `select x.* from (
         select r.id, r.request_no, r.received_on::text as received_on, r.request_dept, r.requester, r.purpose, r.urgent,
                case when r.status <> 'OPEN' then r.status
                     /* 취소한 배치는 «진행» 으로 세지 않는다 (연결 감사 3-7) */
                     when exists (select 1 from request_ledger_wo w join work_order wo on wo.id = w.work_order_id
                                   where w.request_id = r.id and w.unlinked_at is null and wo.status <> 'CANCELLED')
                       or exists (select 1 from request_handover h where h.request_id = r.id and h.cancelled_at is null)
                     then 'PROGRESS' else 'OPEN' end as stage,
                (select string_agg(concat_ws(' ', nullif(l->>'model', ''), nullif(l->>'note', ''),
                                             case when nullif(l->>'qty', '') is not null then 'x' || (l->>'qty') end), ' · ')
                   from jsonb_array_elements(r.lines) l) as items,
                (select min(nullif(l->>'due', '')) from jsonb_array_elements(r.lines) l) as due,
                (select string_agg(wo.batch_no || case when wo.status = 'CANCELLED' then ' (취소)' else '' end,
                                   ' · ' order by wo.issued_at)
                   from request_ledger_wo w join work_order wo on wo.id = w.work_order_id
                  where w.request_id = r.id and w.unlinked_at is null) as batches,
                coalesce((select sum(h.qty) from request_handover h
                           where h.request_id = r.id and h.cancelled_at is null), 0)::int as handed
           from request_ledger r
          where ($1::text is null or r.purpose = $1)
            and ($3::text is null or r.request_no ilike concat('%', $3::text, '%')
                 or r.request_dept ilike concat('%', $3::text, '%') or r.requester ilike concat('%', $3::text, '%'))
       ) x
       where ($2::text is null or x.stage = $2)
       order by x.received_on desc, x.request_no desc limit 200`, [purpose, stage, q]),
    today: todayKST(),
  }));

  const link = (k: 'purpose' | 'status', v: string | null) => {
    const p = new URLSearchParams();
    const next = { purpose, status: stage, q, [k]: v };
    if (next.purpose) p.set('purpose', next.purpose);
    if (next.status) p.set('status', next.status);
    if (next.q) p.set('q', next.q);
    return `/production/requests?${p.toString()}`;
  };

  return (
    <PageShell
      section="생산"
      title="요청"
      lede={<>
        F705 작업요청서를 배치보다 먼저 적습니다. 요청에서 연구용 · 정식 배치를 내고, 만든 샘플을 넘긴 것을 인계로 남깁니다.
      </>}
      action={canWrite(user) ? <NewRequestForm today={d.today ?? ''} /> : null}
      nav={<SubNav items={PRODUCTION_NAV} />}
    >
      <FilterBar
        items={[
          { href: link('status', null), label: '전체', on: !stage },
          ...Object.entries(STAGE).map(([code, s]) => ({ href: link('status', code), label: s.label, on: stage === code })),
        ]}
        extra={
          <form className="flex flex-wrap gap-2">
            {stage && <input type="hidden" name="status" value={stage} />}
            <select aria-label="작업목적" name="purpose" defaultValue={purpose ?? ''} className="input w-40">
              <option value="">목적 전체</option>
              {PURPOSES.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
            </select>
            <input aria-label="요청 찾기" name="q" defaultValue={q ?? ''} autoComplete="off" placeholder="번호 · 부서 · 요청자" className="input w-56" />
            <button className="btn-ghost">찾기</button>
          </form>
        }
      />

      <Truncated shown={d.rows.length} cap={200} hint="찾는 요청이 없으면 목적 · 단계로 거르거나 번호 · 부서 · 요청자로 검색하십시오" />

      <Panel>
        {d.rows.length === 0 ? (
          <Empty hint={purpose || stage || q ? '위에서 전체로 돌리거나 찾는 말을 지워 보십시오.' : '위의 요청 등록에서 시작합니다.'}>
            요청이 없습니다
          </Empty>
        ) : (
          <Table grow={2}>
            <thead>
              <tr>
                <Th>번호 · 접수일</Th>
                <Th>요청부서 · 요청자</Th>
                <Th>목적</Th>
                <Th>품목</Th>
                <Th>필요일</Th>
                <Th>배치</Th>
                <Th right>인계</Th>
                <Th>상태</Th>
                <ActionTh />
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <RowLink key={r.id} href={`/production/requests/${r.id}`}>
                  <IdCell id={r.request_no} sub={fmtDate(r.received_on)} />
                  <TwoLine top={r.request_dept ?? ''} bottom={r.requester ?? ''} />
                  <Td nowrap>
                    {r.purpose ? PURPOSE_LABEL[r.purpose] : ''}
                    {r.urgent && <> <Tag tone="warn">긴급</Tag></>}
                  </Td>
                  <Td className="text-muted">{r.items ?? ''}</Td>
                  <Td nowrap className="tnum text-muted">{r.due ?? ''}</Td>
                  <Td mono className="text-muted">{r.batches ?? ''}</Td>
                  <Td right className="tnum">{r.handed || ''}</Td>
                  <Td><Tag tone={STAGE[r.stage]?.tone ?? 'quiet'}>{STAGE[r.stage]?.label ?? r.stage}</Tag></Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </PageShell>
  );
}
