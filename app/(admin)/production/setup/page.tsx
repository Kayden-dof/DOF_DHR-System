import { redirect } from 'next/navigation';

/*
 * 생산 › 제품은 설정 › 제품표준서로 모았다 (메뉴 위치 감사 2026-12-18 · 사용자 «진행하자»).
 *
 * 같은 작업대(DmrWorkbench)가 두 곳에 있었고, 공정 시간표는 어디서 열어도 설정으로 갔다. 제품 셋업은
 * 드물게 하는 기준정보 일이라 설정 › 제품 묶음(제품 세우기 · 제품표준서 · 사용기간 · 형명 체계 · 문서 대조)
 * 한 곳에 둔다. 생산관리자는 설정 › 제품표준서를 전부터 연다. 옛 주소로 온 사람을 ?dm= · ?p= 째 넘겨보낸다.
 */
export default async function MovedToSettingsDmr({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of [v].flat()) if (x !== undefined) q.append(k, x);
  redirect(q.size ? `/settings/dmr?${q.toString()}` : '/settings/dmr');
}
