// =============================================================================
// 82_screen_fixes_1210.mjs - 사용안내 지식을 쓰다 드러난 화면 여섯 곳 (2026-12-10)
// 근거: 사용자 2026-12-10 «여기서 고쳐»
//
//   1. 성적서 없는 입고 - DB 문장(S02)이 «허용 범위를 벗어난 값입니다» 로 뭉개졌다
//   2. 재고 › 완제품 «상태» 가 CUT · PACKED 영문
//   3. 재고 증감 로트 목록에 기한 지난 로트가 없어 «재고 폐기» 를 못 적었다
//   4. 공급자 화면 - 생산관리자에게 칸을 보이고 저장은 시스템관리자만
//   5. 품질책임자 · 경영열람이 현장 주소를 열면 «역할 없음»
//   6. 비밀번호 초기화 - 서버 · DB 는 시스템관리자도 되는데 화면은 개발 계정에게만 칸
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

export default [

{
  id: 'SF-01', expect: '확인',
  name: '성적서 없는 입고 - DB 는 검사 위반(23514)으로 S02 문장을 내고, 화면 문구 변환이 그 문장을 살린다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const e = await t.rejects(
      () => newMaterialLot(t, m, m.reagent, { coa_no: '' }),
      { code: '23514' });
    t.ok(/^S02: /.test(e?.message ?? ''), `DB 문장이 S02 로 시작한다 (${e?.message ?? ''})`);
    t.eq(e?.constraint ?? null, null, '제약 이름이 없다 - 트리거가 낸 것');
    await t.setActor(null);

    const db = src('lib/db.ts');
    const at = db.indexOf(`code === '23514'`);
    const body = db.slice(at, db.indexOf('}', db.indexOf(`'허용 범위를 벗어난 값입니다'`, at)));
    /* 문장은 살리고 머리의 규정 번호만 뗀다 (전수 감사 U-02) */
    t.ok(/!err\.constraint && err\.message && \/\^S\\d\{2\}:\/\.test\(err\.message\)\) return plain\(err\.message\)/.test(body),
         '제약 이름 없는 S 문장은 문장을 살려 돌려준다');
  },
},

{
  id: 'SF-02', expect: '확인',
  name: '재고 › 완제품 상태는 한글 이름표로 보인다',
  async run(t) {
    const page = src('app/(admin)/material/stock/page.tsx');
    t.ok(page.includes('{PL_STATUS_LABEL[f.status] ?? f.status}'), '상태 칸이 이름표를 쓴다');
    t.ok(!/>\s*\{f\.status\}\s*</.test(page), '영문 상태를 그대로 찍는 곳이 없다');
  },
},

{
  id: 'SF-03', expect: '확인',
  name: '기한 지난 로트의 남은 양 - 증감 목록에 «기한 경과» 로 나오고, «재고 폐기» 로 0 이 되며 상태는 기한 경과로 남는다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const lot = await newMaterialLot(t, m, m.reagent, {
      qty: 10, expiry: await t.val(`select ((timezone('Asia/Seoul', now()))::date - 1)::text`) });
    await t.val(`select expire_material_lots()`);
    t.eq(await t.val(`select status::text from material_lot where id = $1`, [lot]), 'EXPIRED', '기한 경과가 됐다');

    await t.rows(
      `insert into stock_movement (material_lot_id, type, qty, reason_code, registered_by)
       values ($1, 'DISPOSAL_STOCK', -10, '기한경과', $2)`, [lot, m.admin]);
    t.eq(Number(await t.val(`select qty_available from material_lot where id = $1`, [lot])), 0, '남은 양 0');
    t.eq(await t.val(`select status::text from material_lot where id = $1`, [lot]), 'EXPIRED', '상태는 기한 경과 그대로 (소진으로 바뀌지 않는다)');
    await t.setActor(null);

    const page = src('app/(admin)/material/movement/page.tsx');
    t.ok(/or \(ml\.status = 'EXPIRED' and ml\.qty_available > 0\)/.test(page), '목록 조회가 남은 양 있는 기한 경과 로트를 넣는다');
    t.ok(src('app/(admin)/material/movement/movement-forms.tsx').includes(`{l.expired ? ' · 기한 경과' : ''}`), '고르기 칸에 표시');
  },
},

{
  id: 'SF-04', expect: '확인',
  name: '공급자 화면 - 저장 문지기가 품목 화면과 같다 (생산관리자 · 시스템관리자)',
  async run(t) {
    const sup = src('app/(admin)/settings/suppliers/actions.ts');
    const items = src('app/(admin)/settings/items/actions.ts');
    const gate = (s) => /const admin = \(\) => requireRole\((\[[^\]]+\])/.exec(s)?.[1];
    t.eq(gate(sup), `['SYS_ADMIN', 'PROD_MGR']`, '공급자');
    t.eq(gate(sup), gate(items), '품목 화면과 같은 문지기');
  },
},

{
  id: 'SF-05', expect: '확인',
  name: '현장 주소를 연 품질책임자 · 경영열람은 «역할 없음» 이 아니라 그 역할의 첫 화면으로',
  async run(t) {
    const work = src('app/(work)/layout.tsx');
    t.ok(work.includes('if (!isWorker(seat) && !isAdmin(seat)) redirect(homePath(seat));'), '현장 틀이 homePath 로 보낸다');
    const { homePath } = await import('../../lib/roles.ts');
    t.eq(homePath(['VIEWER']), '/board', '경영열람 → 경영 현황');
    t.eq(homePath(['QP']), '/production', '품질책임자 → 생산');
    t.eq(homePath([]), '/no-role', '역할이 없을 때만 역할 없음');
  },
},

{
  id: 'SF-06', expect: '확인',
  name: '비밀번호 초기화 칸 - 화면 조건이 서버 · DB 와 같다 (시스템관리자나 개발 계정)',
  async run(t) {
    const row = src('app/(admin)/settings/users/user-row.tsx');
    t.ok(row.includes('canReset={meIsDeveloper || meIsSysAdmin}'), '시스템관리자에게도 칸');
    t.ok(row.includes('<b className="text-ink">시스템관리자</b>나 <b className="text-ink">개발 계정</b>만 초기화'), '안내 문장');
    const act = src('app/(admin)/settings/users/actions.ts');
    t.ok(act.includes(`!me.is_developer && !me.roles.includes('SYS_ADMIN')`), '서버 조건 (0098)');
    t.ok(src('app/login/login-form.tsx').includes('시스템관리자나 <b className="text-ink">{owners.join'), '로그인 화면 안내');
  },
},

];
