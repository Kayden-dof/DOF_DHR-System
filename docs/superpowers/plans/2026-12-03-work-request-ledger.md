# 요청 대장 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** F705 작업요청서를 작업 지시 없이 먼저 등록하는 요청 대장으로 올리고, 요청에서 배치를 내거나 잇고, 만든 샘플의 인계를 남겨 그 로트 재고를 줄인다.

**Architecture:** 새 표 셋 - 요청(`request_ledger`, F705 1 · 2번 칸 + 번호 · 접수일 · 상태), 이음(`request_ledger_wo`, 지시마다 하나 + 3번 칸), 인계(`request_handover`). 기존 `work_request` 는 이관이 옮기고 읽는 곳을 뷰 `v_work_request`(지금과 같은 칸 · 키 work_order_id)로 바꿔 지시서 payload `req` 가 그대로다. 인계 트리거가 `product_lot.qty_available` 를 줄이고 취소가 되돌린다.

**Tech Stack:** Postgres(PGlite 시험) · Next.js 서버 액션 · `test/run.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-03-work-request-ledger-design.md`

## Global Constraints

- 공용 폴더 `Downloads\dof-dhr` main 에서 바로, worktree 금지, 내 파일만 커밋. 시험은 `env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test`.
- 운영 DB 는 0201 한 파일만 한 트랜잭션 시험(rollback · 두 번) 뒤 commit. `deploy-db --prod` 금지. 멱등.
- 지시서 payload `req` = `request_dept, requester, purpose, purpose_note, urgent, lines, notes, complete_by(text), instruction` - 같은 칸 · 같은 차례 · 같은 값.
- 요청 번호 `SR-YYMMDD-nn` (접수일, 그 날 두 자리 차례), 등록 때 한 번 정하고 고정.
- 목적 값은 F705 그대로 `SALES · PLAN · RND · OTHER`. 상태 `OPEN · DONE · CANCELLED` (진행은 저장하지 않는다).
- 인계는 출하 승인 · 멸균 보고서를 보지 않는다. `DISPOSED` 로트 거부. 남은 수량보다 많으면 거부.
- 단추 옆 안내(고정 문구): 인계 «인계하면 그 로트의 남은 수량이 줄어듭니다», 요청 취소 «취소한 요청은 다시 열 수 없습니다».
- 화면 문구에 설계 메모 금지, 긴 줄표 금지.

## Review Focus

- 인계를 취소한 뒤 같은 로트를 다시 인계 - 남은 수량이 맞아야 한다 (RQ-05).
- 요청을 닫은(DONE · CANCELLED) 뒤 배치 잇기 · 인계 더하기 - 거부 (RQ-07).
- 연구용 로트 인계 - 출고는 막혀 있어도 인계는 된다 (RQ-05).
- 이음을 푼 지시의 지시서 첫 장 - F705 가 비고(`req` null) 다시 이으면 돌아온다 (RQ-03).
- 기존 F705 가 있던 지시의 payload `req` 가 이관 전과 같다 (RQ-02).

---

### Task 1: 요청 · 이음 · 인계 자료와 규칙 (이관 0201)

**Files:**
- Create: `db/migrations/0201_request_ledger.sql`, `test/cases/58_request_ledger.mjs`
- Modify: `test/run.mjs` (`'58_request_ledger.mjs': '[0201] 요청 대장 - F705 요청 · 이음 · 인계'`)

**Interfaces:**
- Produces (SQL):
  - `request_ledger` (id, request_no unique, received_on date not null, request_dept, requester, purpose check, purpose_note, urgent, lines jsonb array, notes, status text check `OPEN|DONE|CANCELLED` default OPEN, closed_reason, closed_by, closed_at, registered_by, registered_at)
  - `request_ledger_wo` (id, request_id, work_order_id, complete_by date, instruction text, linked_by, linked_at, unlinked_at, unlinked_by, unlink_reason) - `work_order_id` 는 이어진 것(unlinked_at null) 중 하나 (부분 유일)
  - `request_handover` (id, request_id, product_lot_id, qty int > 0, handed_on date, receiver text not blank, note, registered_by, registered_at, cancelled_at, cancelled_by, cancel_reason)
  - `next_request_no(p_on date) returns text` (같은 접수일의 마지막 번호 + 1, 동시 등록은 advisory lock)
  - 뷰 `v_work_request` (work_order_id, request_dept, requester, purpose, purpose_note, urgent, lines, notes, complete_by, instruction, request_id, request_no) - 이어진 이음만
  - 트리거: 요청 insert 에 번호 · 접수일 채움 · 번호 고정(update 거부) · 닫힌 요청 고치기 거부 · 닫기/취소는 사유(취소는 필수); 이음 insert 는 요청 OPEN 일 때만; 인계 insert 는 요청 OPEN · 로트 DISPOSED 아님 · qty ≤ qty_available 이면 `qty_available -= qty`, 취소(update cancelled_at)는 사유 필수 · 한 번만 · `qty_available += qty`; 감사 · 지우기 막기(S03)
  - 이관 끝: 기존 `work_request` 행마다 요청(접수일 = 그 지시 발행일(서울), 번호 그 날로) + 이음(3번 칸) 하나. 이미 옮긴 지시는 건너뛴다(멱등).

- [ ] **Step 1: 실패하는 시험** (`58_request_ledger.mjs`)
  - RQ-01 요청을 지시 없이 등록 → 번호 `SR-` + 접수일 YYMMDD + `-01`, 같은 날 둘째는 `-02`, 번호 고치기 거부.
  - RQ-02 기존 방식으로 `work_request` 를 적은 지시(이관 전 상태를 시험이 만든 뒤 0201 의 옮기기 부분을 다시 부르는 함수 `migrate_work_requests()`)가 요청 + 이음이 되고, `v_work_request` 의 그 지시 줄이 `work_request` 줄과 칸 · 값이 같다.
  - RQ-03 요청 하나에 지시 둘 잇기 · 한 지시에 요청 둘 거부 · 이음을 풀면(사유) 그 지시는 `v_work_request` 에 없고 다시 잇기 된다.
  - RQ-04 3번 칸은 이음마다 - 같은 요청의 두 지시가 다른 완료예정일을 가진다.
  - RQ-05 인계: 정식 로트 5 → 남은 수량 5 줄어듦 · 남은 수량보다 많이 거부 · 폐기 로트 거부 · 취소(사유 없이 거부, 사유와 함께 되돌아옴, 두 번 취소 거부) · 연구용 로트(0197 배치)도 인계된다 · 취소 뒤 다시 인계.
  - RQ-06 인계 뒤 `v_finished_stock` · `lot_ship_left` 가 줄어든 수량을 본다.
  - RQ-07 요청 닫기(DONE) · 취소(사유 필수) 뒤 이음 · 인계 · 요청 고치기 거부.
- [ ] **Step 2: 실패 확인.** **Step 3: 구현.** 옮기기는 `migrate_work_requests()` 함수로 두고 이관 끝에서 한 번 부른다. **Step 4: 통과 확인** (전체 실패 0).

### Task 2: 지시서 F705 · 발행 · 배치 화면

**Files:**
- Modify: `app/print/work-order/[id]/page.tsx` (`req` 를 `v_work_request` 에서 - 칸 · 차례 그대로)
- Modify: `app/(admin)/production/[id]/request-actions.ts` (`saveWorkRequest` → 이어진 요청이 없으면 요청을 만들고 잇기, 있으면 그 요청의 1 · 2번 칸과 이 지시 이음의 3번 칸을 고친다), 새 `linkRequest` · `unlinkRequest`
- Modify: `app/(admin)/production/[id]/request-form.tsx`, `app/(admin)/production/[id]/page.tsx` (이어진 요청 번호 · 링크 · 잇기 고르기)
- Modify: `app/(admin)/production/page.tsx` (`?request=<id>&purpose=RND|STD` 로 발행 폼을 요청 값으로 채워 연다 - `fromPlan` 과 같은 방식), `app/(admin)/production/issue-form.tsx` (`fromRequest` 칸 · 숨은 `request_id` · 용도 미리 고름), `app/(admin)/production/actions.ts` `issueWorkOrder` (발행 뒤 이음 insert)
- Create: `test/cases/59_request_screens.mjs`

- [ ] **Step 1: 실패하는 시험** - RQS-01: 인쇄 `req` 질의가 `from v_work_request` 이고 칸 차례가 같다 · `issueWorkOrder` 가 `request_ledger_wo` 에 잇는다 · 발행 폼이 `request_id` 를 낸다 · 배치 화면이 요청 번호와 `/production/requests/` 링크를 낸다.
- [ ] **Step 2 ~ 4:** 실패 확인 · 구현 · 통과(시험 · tsc).

### Task 3: 요청 대장 · 요청 한 건 화면

**Files:**
- Create: `app/(admin)/production/requests/page.tsx` (대장 + 등록), `app/(admin)/production/requests/[id]/page.tsx` (한 건), `app/(admin)/production/requests/request-forms.tsx` (등록 · 고치기 · 인계 · 닫기 · 취소 · 잇기), `app/(admin)/production/requests/actions.ts`
- Modify: `app/(admin)/sections.ts` (`PRODUCTION_NAV` 에 `{ href: '/production/requests', label: '요청' }`), `lib/forms.ts` (감사 이름표 `request_ledger` · `request_ledger_wo` · `request_handover`)
- Modify: `test/cases/59_request_screens.mjs`

- [ ] **Step 1: 실패하는 시험** - RQS-02: 대장 질의가 번호 · 접수일 · 요청부서 · 요청자 · 목적 · 필요일 · 이어진 배치 · 인계 합계 · 상태를 내고 목적 · 상태 · 검색으로 거른다 · 한 건 화면에 «연구용 배치 발행» (`purpose=RND`) · «정식 배치 발행» · «배치 잇기» · «인계 더하기» · «요청 닫기» · «요청 취소» · 고정 안내 문구 둘 · 인계 로트 목록이 이어진 배치 로트 먼저 · 형명 줄 옆 인계 합계 · 고치기 옆 «인쇄한 지시서 m건의 첫 장이 바뀝니다» · 메뉴 «요청».
- [ ] **Step 2 ~ 4:** 실패 확인 · 구현 · 통과(`npm test` 전체 · tsc).

### Task 4: 전체 검토 · 운영 반영 · 배포

- [ ] 새 검토자(가장 강한 모델) 전체 검토 → Critical · Important 고침(RED→GREEN) · Minor 메모.
- [ ] 운영: 이관 전 기존 F705 지시의 payload `req` 를 계산해 두고, 0201 한 트랜잭션 시험(두 번) 안에서 `v_work_request` 로 같은 값인지 견준 뒤 rollback → commit.
- [ ] 커밋(내 파일만) · `git log origin/main..main` 확인 · push · Vercel 성공 확인.
