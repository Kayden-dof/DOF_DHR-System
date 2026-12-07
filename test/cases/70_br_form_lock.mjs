// =============================================================================
// 70_br_form_lock.mjs - 기록이 적힌 기록서 양식은 그 자리에서 바꾸지 못한다 (0209)
// 근거: 연결 감사 2026-12-03 2-2 · 사용자 2026-12-07 «순차적으로 전부 다 진행해줘» - 적재 스크립트만
//       건너뛰고 DB 는 막지 않았다. 고친 양식은 새 개정(새 문서 줄)으로.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newWorkOrder } from '../fixtures.mjs';

const FORM = '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]}]}';
const FORM2 = '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]},{"texts":[],"tables":[]}]}';

async function setup(t, docNo) {
  const m = await master(t);
  const doc = await t.val(
    `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
     values ('FL-TEST', 'WS-DX2401-03', 'BR', $2, '시험 기록서', 'Rev.00', $1, $3::jsonb) returning id`,
    [m.admin, docNo, FORM]);
  const wo = await newWorkOrder(t, m);
  await t.setActor(m.admin);
  const pr = await t.val(
    `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
     values ($1,$2,1,current_date,$3, now()) returning id`, [wo.id, m.ops['WS-DX2401-03'], m.worker]);
  await t.setActor(null);
  return { m, doc, pr };
}

export default [

{
  id: 'FL-01', expect: '통과',
  name: '아무도 적지 않은 양식은 모양을 고칠 수 있다',
  async run(t) {
    const { doc } = await setup(t, 'F706-FL-01');
    await t.resolves(() => t.rows(`update mfg_doc set form = $2::jsonb where id = $1`, [doc, FORM2]));
  },
},

{
  id: 'FL-02', expect: '거절',
  name: '한 칸이라도 적힌 양식은 모양 · 개정 · 판 묶음을 바꾸면 거절된다',
  async run(t) {
    const { m, doc, pr } = await setup(t, 'F706-FL-02');
    await t.setActor(m.worker);
    await t.rows(`insert into br_entry (process_record_id, doc_id, field, value, entered_by)
                  values ($1,$2,'p0t0r0c0','확인',$3)`, [pr, doc, m.worker]);
    await t.setActor(null);
    const msg = '기록이 적힌 기록서 양식';
    await t.rejects(() => t.rows(`update mfg_doc set form = $2::jsonb where id = $1`, [doc, FORM2]), { message: msg });
    await t.rejects(() => t.rows(`update mfg_doc set revision = 'Rev.01' where id = $1`, [doc]), { message: msg });
    await t.rejects(() => t.rows(`update mfg_doc set doc_no = 'F706-FL-XX' where id = $1`, [doc]), { message: msg });
  },
},

{
  id: 'FL-03', expect: '통과',
  name: '적힌 양식도 현행 표시 · 제목 · 비고는 바꾼다 (새 개정을 올리면 옛 판을 내린다)',
  async run(t) {
    const { m, doc, pr } = await setup(t, 'F706-FL-03');
    await t.setActor(m.worker);
    await t.rows(`insert into br_entry (process_record_id, doc_id, field, value, entered_by)
                  values ($1,$2,'p0t0r0c0','확인',$3)`, [pr, doc, m.worker]);
    await t.setActor(null);
    await t.resolves(() => t.rows(`update mfg_doc set is_current = false, note = '개정으로 대체' where id = $1`, [doc]));
    t.eq(await t.val(`select br_form_written($1)`, [doc]), true, '적힘으로 본다');
  },
},

{
  id: 'FL-04', expect: '통과',
  name: '적재 스크립트에 --allow-written 우회가 없고, 적힘 판정은 DB 함수 하나를 쓴다',
  async run(t) {
    const s = readFileSync(new URL('../../scripts/load-br-forms.mjs', import.meta.url), 'utf8');
    t.ok(!/ALLOW_WRITTEN/.test(s), '우회 변수가 없다');
    t.ok((s.match(/br_form_written\(m\.id\)/g) ?? []).length === 2, '모양 · 판 묶음 둘 다 같은 판정');
  },
},

];
