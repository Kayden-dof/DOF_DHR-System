import { requireUser, canWrite, blocksScreen } from '@/lib/session';
import { fixAt } from '@/lib/unblock';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { FormWindow } from '@/components/form-window';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { settingsNav } from '../../sections';
import { fmtDate } from '@/lib/fmt';
import { Panel, Empty } from '@/components/ui';
import { ShelfLifeForm, type ItemOption } from '../suppliers/supplier-forms';
import { todayKST } from '@/lib/kst';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다.
 */
export const metadata = { title: '사용기간' };

/* ---------------------------------------------------------------------------
   사용기간 (메뉴 위치 감사 2026-12-18 · 사용자 «진행하자»)

   완제품 형명별 사용기간(개월)과 그 근거인 안정성 시험 보고서. 전에는 설정 › 공급자 화면 아래
   «사용기간 등록» 판으로 붙어 있었다 - 공급자와는 상관없는 제품 기준정보라 설정 › 제품 묶음으로 옮겼다.
   폼 · 서버 동작 · 여는 사람은 그대로다 (공급자 화면과 같은 권한).
--------------------------------------------------------------------------- */

interface ShelfRow {
  item_code: string; item_name: string; months: number; effective_from: string;
  study_report_no: string; study_date: string | null; approved_by_name: string;
}

export default async function ShelfLifePage({ searchParams }: {
  searchParams: Promise<{ shelf?: string }>;
}) {
  const user = await requireUser();
  /* 품목 수정 창에서 «사용기간 이력으로 바꾸기» 로 넘어온 형명 (UI/UX 검수 2026-11-11) */
  const pick = (await searchParams).shelf;
  if (blocksScreen(user, '/settings/shelf-life')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;

  /* 품질책임자는 보되 고치지 않는다 (공급자 화면과 같다) */
  const writable = canWrite(user);

  const d = await withActor(user.id, async (db) => ({
    items: await db.rows<ItemOption>(
      `select id, code, name, usage_uom, type::text as type from item
        where is_active and type = 'FIN' order by code`),
    shelf: await db.rows<ShelfRow>(
      `select i.code as item_code, i.name as item_name, h.months, h.effective_from, h.study_report_no,
              h.study_date, u.full_name as approved_by_name
         from shelf_life_history h
         join item i on i.id = h.item_id
         join app_user u on u.id = h.approved_by
        order by h.registered_at desc limit 50`),
    today: todayKST(),
  }));

  return (
    <PageShell
      section="설정"
      title="사용기간"
      lede="완제품 형명별 사용기간입니다. 제품 로트의 유효기한이 이 값으로 정해지며, 근거인 안정성 시험 보고서 번호가 필요합니다."
      action={writable && (
        /* 품목 고치기에서 형명을 싣고 넘어왔으면 창을 연 채로 시작한다 */
        <FormWindow label="사용기간 등록" start={!!pick}>
          <ShelfLifeForm items={d.items} today={d.today ?? ''} pick={pick}
                         fix={fixAt(user, '/settings/items', '?type=FIN')} />
        </FormWindow>
      )}
      nav={<SubNav items={settingsNav(user.seat, user.screens)} />}
    >
      <div id="shelf-life">
        <Panel title="등록 이력" note={`최근 ${d.shelf.length}건`}>
          {d.shelf.length === 0 ? (
            <Empty hint="형명마다 사용기간을 등록해야 제품 로트에 유효기한이 붙습니다.">
              등록된 사용기간이 없습니다
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="qd-table qd-table--hangul">
                <thead>
                  <tr>
                    <th className="th">형명</th><th className="th text-right">개월</th>
                    <th className="th">적용일</th><th className="th">보고서</th>
                    <th className="th">시험 일자</th><th className="th">승인</th>
                  </tr>
                </thead>
                <tbody>
                  {d.shelf.map((h, i) => (
                    <tr key={i}>
                      <td className="td font-mono" title={h.item_name}>{h.item_code}</td>
                      <td className="td tnum text-right">{h.months}</td>
                      <td className="td tnum text-muted">{fmtDate(h.effective_from)}</td>
                      <td className="td font-mono">{h.study_report_no}</td>
                      {/* 서면에 날짜가 없으면 비어 있는 것이 사실이다 (§1) */}
                      <td className="td tnum text-muted">{h.study_date ? fmtDate(h.study_date) : ''}</td>
                      <td className="td text-muted">{h.approved_by_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </PageShell>
  );
}
