# 연구용 샘플 배치 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 작업 지시에 용도(정식 · 연구용 샘플)와 끝 공정을 두고, 연구용 배치의 산출물이 출고 · 판매 재고 · 경영 현황 · 수주 충당에 새지 않게 DB 에서 막는다. 주문 등록 «(선택)» 표시도 바로잡는다.

**Architecture:** 이관 0197 하나에 칸 · 판정 함수 · 트리거 · 고친 뷰를 모은다. 새는 길은 판정 함수(`wo_is_research` · `pl_is_research` · `wo_op_in_scope`)를 한 벌만 두고 모든 자리가 그것을 부른다. 화면은 같은 함수를 질의에 걸어 공정 · 로트를 거르고 «연구용 샘플» 꼬리표를 붙인다.

**Tech Stack:** Postgres(PGlite 시험) · Next.js 서버 액션 · `test/run.mjs` OQ 시험.

**Spec:** `docs/superpowers/specs/2026-12-01-research-batch-design.md`

## Global Constraints

- 공용 폴더 `Downloads\dof-dhr` main 에서 바로 한다. worktree 를 만들지 않는다. 커밋은 내 파일만 `git commit -F - -- <경로>`.
- 시험은 `env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test` 로만 돌린다. `.env.deploy` 를 읽은 셸에서 `npm test` 금지.
- 운영 DB 는 Claude 가 올린다: `node --env-file=.env.deploy scripts/deploy-db.mjs --prod`. DB 먼저, 코드 나중.
- 용도는 enum 이 아니라 `text not null default 'STD' check (purpose in ('STD','RND'))`.
- 정식 배치의 지금 동작은 하나도 바뀌지 않는다 (기존 시험 전체 통과).
- 'use client' 파일의 함수를 서버에서 부르지 않는다. 화면 문구에 설계 메모를 흘리지 않는다. 긴 줄표 금지.
- 되돌릴 수 없는 용도 고르기 옆 안내 문구(고정): «연구용 샘플은 발행 뒤 정식으로 바꿀 수 없습니다. 이 배치의 제품은 출고 · 재고 · 경영 현황에 들어가지 않습니다».
- 끝 공정 뒤 기록 거부 문구(고정): «이 연구용 배치의 끝 공정은 %s입니다. 끝 공정을 먼저 바꾸십시오» (%s = 공정 이름).
- 꼬리표 글자: «연구용 샘플», 부품은 `components/ui.tsx` 의 `Tag` (tone `warn`).

## 정한 것 (계획 단계 판단)

- 연구용 샘플 품목은 고정 id 로 심는다: `research_item_id()` = `'5e5ea0c0-0197-4000-8000-000000000001'`. 코드 `RS-SAMPLE`, 이름 «연구용 샘플 (형명 없음)», FIN, EA/EA. 관리 화면에서 코드를 고쳐도 판정이 흔들리지 않게 id 로 본다.
- 연구용 로트 채번: 이관이 품목별 PRODUCT_LOT 규칙 `RS-{YY}{MM}{DD}{SEQ:2}` (DAILY, 2자리)을 심는다. 운영의 공통 규칙 `GM-{YY}{MM}{DD}{SEQ:2}` 와 나란하다. `registered_by` 는 활성 공통 PRODUCT_LOT 규칙의 등록자. 공통 규칙이 없는 설치(시험 DB 의 이관 시점)에서는 심지 않는다 - 채번 규칙은 원래 이관이 아니라 화면에서 넣는 값이다.
- `so_line_covered` 는 고치지 않는다. 연구용 지시는 수주 줄에 잇지 못하고(트리거) 수주에 이어진 계획에서도 낼 수 없으므로(트리거) 구조상 0 이다. 시험으로 못박는다.
- 멸균 위탁은 `wo_runs_to_last(wo)` (정식이거나, 끝 공정이 그 판의 마지막 공정) 일 때만. DX2401 처럼 멸균 뒤에 완제품 검사가 있으면 연구용은 끝 공정을 마지막 공정으로 고르고 완제품 검사는 건너뛰기(0149)로 처리한다. 끝 공정 고르기 옆에 «멸균 위탁까지 보내려면 마지막 공정을 끝으로 고르십시오» 를 둔다.
- 재단 함수 두 개(`cut_product_lot` · `cut_product_lot_field`)는 옛 5인자 판을 지우고 `p_size_note text default null` 을 더한 6인자로 다시 만든다. 5인자로 부르는 곳은 그대로 돈다. 권한은 옛 판과 같게(app_role 실행, public · app_readonly 회수).
- 끝 공정 바꾸기 사유는 DB 가 요구한다: `end_operation_id` 가 바뀌는 update 에서 `app.change_reason` 이 비면 거부. 감사추적은 기존 `trg_audit` 가 남긴다.

## Review Focus

- 연구용 지시인데 형명 있는 정식 형명으로 재단한 로트 - 품목이 정식이어도 출고 · 재고 · 경영에서 빠져야 한다 (RB-08 · RB-09 가 정식 형명 로트로 시험).
- 끝 공정을 바꾼 뒤 이미 적힌 기록 - 기록된 공정보다 앞으로 당기면 거부, 뒤로 미는 것은 허용 (RB-04).
- 수주에 이어진 배치 계획에서 연구용으로 발행 - 0164 트리거가 예외를 삼키므로 계획 쪽 트리거가 먼저 거부해야 한다 (RB-11).
- 기존 작업 지시 · 기존 시험 픽스처는 purpose 를 적지 않는다 - 기본값 STD 로 지금과 똑같이 돈다 (전체 시험 통과로 확인).
- 재단 앞 공정을 끝으로 고른 연구용 배치에서 재단 - 로트가 생기지 않고 끝 공정 문구로 거부 (RB-06).

---

### Task 1: 자료 · 판정 함수 · 작업 지시 규칙 (이관 0197 앞부분)

**Files:**
- Create: `db/migrations/0197_research_batch.sql`
- Create: `test/cases/53_research_batch.mjs`
- Modify: `test/run.mjs` (SECTIONS 에 `'53_research_batch.mjs': '[0197] 연구용 샘플 배치 - 용도 · 끝 공정 · 새는 길'` 을 52 다음에)

**Interfaces:**
- Produces (SQL):
  - `work_order.purpose text not null default 'STD'`, `work_order.end_operation_id uuid references dmr_operation(id)`
  - `product_lot.size_note text`
  - `research_item_id() returns uuid` (immutable)
  - `wo_is_research(p_wo uuid) returns boolean`, `pl_is_research(p_lot uuid) returns boolean`
  - `wo_end_seq(p_wo uuid) returns int` (정식이면 null)
  - `wo_op_in_scope(p_wo uuid, p_op uuid) returns boolean` (정식이면 true, 연구용이면 op.seq ≤ 끝 공정 seq)
  - `wo_runs_to_last(p_wo uuid) returns boolean`, `wo_packs_on_finish(p_wo uuid) returns boolean` (정식 true · 연구용은 끝 공정 seq > `cut_operation_id(판)` seq)
  - 트리거 `work_order_research_rules` (before insert or update on work_order)
- 시험 도우미 (53 파일 안): `researchWo(t, m, { endCode?, sheets? })` → `{ id }` - `newWorkOrder` 와 같은 insert 에 `purpose = 'RND'` (끝 공정은 기본값에 맡기거나 `endCode` 의 공정 id).

- [ ] **Step 1: 실패하는 시험 쓰기** - `53_research_batch.mjs` 에 아래 넷.
  - RB-01 (확인) 연구용 발행의 끝 공정 기본값은 `cut_operation_id(판)` (픽스처 판에서 `WS-DX2401-07` 재단), 정식 지시는 `purpose = 'STD'` · `end_operation_id is null`.
  - RB-02 (거부) 용도는 발행 뒤 바꿀 수 없다: STD→RND, RND→STD update 둘 다 거부 (메시지에 «용도» 포함).
  - RB-03 (거부) 끝 공정 조건: 정식 지시에 끝 공정 넣기 거부 · 다른 판의 공정 거부 · `DONE` · `CANCELLED` 지시의 끝 공정 바꾸기 거부 · `app.change_reason` 없이 바꾸기 거부.
  - RB-04 (거부·확인) 기록된 공정보다 앞으로 당기기 거부, 뒤로 밀기(재단 → 포장)는 사유와 함께 되고 감사추적(`audit_log` 의 work_order 행)에 사유가 남는다.
- [ ] **Step 2: 돌려서 실패 확인** - `env -u DATABASE_URL -u MIGRATION_DATABASE_URL node test/run.mjs 2>&1 | tail -40`. Expected: RB-01~04 실패 (column "purpose" does not exist).
- [ ] **Step 3: 이관 앞부분 쓰기** - 칸 셋, 연구용 품목 insert (`on conflict (id) do nothing`), 채번 규칙(위 «정한 것»), 판정 함수 일곱, `work_order_research_rules`. 트리거 규칙: insert 에서 RND 이고 끝 공정 null 이면 `cut_operation_id(new.device_master_id)` 로 채운다 · STD 인데 끝 공정이 있으면 거부 · 끝 공정은 `new.device_master_id` 의 공정 · update 에서 purpose 변경 거부 · 끝 공정 변경은 status ∉ (DONE, CANCELLED), 사유 필수, 기록된 공정 최대 seq 이상. `work_order_root_immutable`(0131) 이 새 칸 update 를 막는지 먼저 보고, 막으면 그 함수의 허용 목록에 `end_operation_id` 를 더한다. 판정 함수는 app_role · app_readonly 에 실행 권한.
- [ ] **Step 4: 돌려서 통과 확인** - 같은 명령. Expected: RB-01~04 통과, 전체 실패 0.
- [ ] **Step 5: 커밋하지 않는다** - 이관은 Task 3 끝까지 한 파일로 자란다. 운영 반영 전 한 번에 커밋한다 (Task 8).

### Task 2: 끝 공정 · 재단 (이관 0197 가운데)

**Files:**
- Modify: `db/migrations/0197_research_batch.sql`
- Modify: `test/cases/53_research_batch.mjs`

**Interfaces:**
- Consumes: Task 1 의 함수 · 칸.
- Produces: `cut_product_lot(uuid, uuid, int, int, date default null, text default null)`, `cut_product_lot_field(uuid, uuid, int, int, date, text default null)`; 트리거 `process_record_end_op` (before insert on process_record), `product_lot_research_rules` (before insert on product_lot).

- [ ] **Step 1: 실패하는 시험 쓰기**
  - RB-05 (거부) 끝 공정이 재단인 연구용 지시에 포장(`WS-DX2401-08`) 공정 기록을 넣으면 «이 연구용 배치의 끝 공정은 재단입니다. 끝 공정을 먼저 바꾸십시오».
  - RB-06 (거부) 끝 공정을 `WS-DX2401-06` 으로 둔 연구용 지시에서 `cut_product_lot` → 같은 끝 공정 문구, 로트 0건.
  - RB-07 (거부·확인) 연구용 샘플 품목: 정식 지시에서 재단 거부 · 연구용 지시에서 크기 메모 없이 거부 · 메모 «3x3 2개, 4x6 1개» 로 되고 `size_note` 에 남는다 · 정식 형명 로트에 메모를 주면 거부.
- [ ] **Step 2: 돌려서 실패 확인** - Expected: RB-05~07 실패.
- [ ] **Step 3: 구현** - `process_record_end_op`: `wo_op_in_scope(new.work_order_id, new.operation_id)` 가 거짓이면 고정 문구로 거부. `product_lot_research_rules`: 연구용 지시의 재단 공정이 끝 공정 밖이면 같은 문구 · 연구용 품목은 연구용 지시만 · 연구용 품목은 `btrim(size_note) <> ''` 필수 · 그 밖 품목은 `size_note is null`. 재단 함수 둘은 0097 · 0039 본문 그대로에 `size_note` 를 insert 에 더한다 (`nullif(btrim(p_size_note), '')`).
- [ ] **Step 4: 돌려서 통과 확인** - Expected: RB-01~07 통과, 전체 실패 0 (기존 재단 시험이 5인자로 그대로 돈다).

### Task 3: 새는 길 막기 (이관 0197 뒷부분)

**Files:**
- Modify: `db/migrations/0197_research_batch.sql`
- Modify: `test/cases/53_research_batch.mjs`

**Interfaces:**
- Consumes: Task 1 · 2.
- Produces: 트리거 `shipment_0_research` (before insert on shipment - 이름 앞자리로 다른 출고 트리거보다 먼저 돈다), `work_order_so_line_research`, `batch_plan_research` (before update of work_order_id), `sales_order_line_research` (before insert or update of item_id), `steril_batch_lot_research` (before insert). 다시 만든 `lot_ship_left`, `v_finished_stock`, `order_plan_lines`, `v_board_period`, `v_output_daily`, `v_output_monthly`, `v_product_lot_cost`, `v_board_money`, `v_wo_wip_nc` (각각 마지막 정의 0180 · 0015 · 0196 · 0120 · 0044 · 0192 · 0191 · 0047 을 그대로 옮기고 연구용 조건만 더한다).

- [ ] **Step 1: 실패하는 시험 쓰기** - 연구용 지시에서 정식 형명 `PD05050510` 로 재단한 로트를 쓴다.
  - RB-08 (거부) 그 로트를 «포장 완료» 로 올리고 출하 승인 · 멸균 보고서까지 적어도 출고 insert 거부 (메시지에 «연구용 샘플»), `lot_ship_left` = 0.
  - RB-09 (확인) 그 로트가 `v_finished_stock` · `order_plan_lines` 완제품 재고 · `v_output_daily` · `v_board_period` · `v_product_lot_cost` 에 없다. 같은 조건의 정식 로트는 있다 (대조군).
  - RB-10 (거부) 연구용 지시를 `work_order_so_line` 에 잇기 거부 · 수주 줄에 연구용 품목 거부 · 그 수주 줄의 `so_line_covered` 는 연구용 지시 때문에 늘지 않는다.
  - RB-11 (거부) 수주 줄에 이어진 `batch_plan` 의 `work_order_id` 를 연구용 지시로 채우면 거부, 이어지지 않은 계획은 된다.
  - RB-12 (거부·확인) 끝 공정이 재단인 연구용 로트는 `steril_batch_lot` 거부, 끝 공정이 마지막 공정이면 된다. `wo_packs_on_finish` 는 재단 끝 false · 포장 끝 true · 정식 true.
- [ ] **Step 2: 돌려서 실패 확인** - Expected: RB-08~12 실패.
- [ ] **Step 3: 구현** - 위 Produces 대로. 뷰는 `create or replace view` (칸 그대로), 제외 조건은 `not wo_is_research(wo.id)` 또는 `not pl_is_research(pl.id)`.
- [ ] **Step 4: 돌려서 통과 확인** - Expected: RB-01~12 통과, 전체 실패 0.

### Task 4: 발행 · 끝 공정 바꾸기 · 종료 (화면)

**Files:**
- Modify: `app/(admin)/production/actions.ts` (`issueWorkOrder` · `finishWorkOrder` · 새 `setEndOperation`)
- Modify: `app/(admin)/production/issue-form.tsx`
- Modify: `app/(admin)/production/[id]/page.tsx`, `app/(admin)/production/[id]/batch-forms.tsx` (끝 공정 바꾸기 폼 `EndOperationForm`)
- Create: `test/cases/54_research_screens.mjs` (원본 읽기 시험, 선례 52) · `test/run.mjs` 에 `'54_research_screens.mjs': '[0197] 연구용 샘플 배치 - 화면'`

**Interfaces:**
- Consumes: `work_order.purpose` · `end_operation_id`, `wo_packs_on_finish`, `cut_operation_id`.
- Produces: 서버 액션 `setEndOperation(_p: FormState, form: FormData): Promise<FormState>` - 폼 칸 `id` · `end_operation_id` · `reason`, `withActor(me.id, …, { reason })`.

- [ ] **Step 1: 실패하는 시험 쓰기** - RS-01: issue-form 에 `name="purpose"` · `name="end_operation_id"` · 고정 안내 문구 · 연구용이면 수주 잇기를 숨기는 분기, actions 의 insert 에 `purpose` · `end_operation_id`, `finishWorkOrder` 의 PACKED 올림에 `wo_packs_on_finish`, `setEndOperation` 가 `reason` 을 넘긴다.
- [ ] **Step 2: 실패 확인** - Expected: RS-01 실패.
- [ ] **Step 3: 구현** - 발행 폼: «용도» 두 갈래(기본 정식), 연구용이면 «끝 공정» select(고른 판의 공정, 기본 재단 공정)와 멸균 안내, 수주 잇기 숨김, 고정 안내 문구. 액션: RND 면 `so_line` 을 받지 않는다. 배치 화면: 꼬리표, 끝 공정 바꾸기(사유 필수, 종료 · 취소면 숨김), 끝 공정 기록이 마감되면 «끝 공정까지 마쳤습니다. 배치를 종료하십시오» 안내.
- [ ] **Step 4: 통과 확인** - Expected: RS-01 통과, `npx tsc --noEmit` 깨끗.

### Task 5: 재단 · 공정 범위 · 인쇄

**Files:**
- Modify: `lib/cut-models.ts` (`cutModels(db, dm, band, research = false)` - 연구용이면 `research_item_id()` 품목을 끝에 더한다)
- Modify: `app/(admin)/production/actions.ts` `cutLot`, `app/(work)/work/actions.ts` `cutAtField` (`size_note` 를 6번째 인자로)
- Modify: `app/(admin)/production/[id]/batch-forms.tsx` 재단 폼, `app/(work)/work/[id]/work-panel.tsx` 재단 폼 (연구용 품목을 고르면 «크기 · 개수 메모» 칸 `size_note` required)
- Modify: 공정 나열 질의에 `wo_op_in_scope` 를 건다: `lib/production-db.ts` (ops_total · ops_done), `lib/batch-open.ts`, `app/(work)/work/[id]/page.tsx`, `app/(admin)/production/[id]/page.tsx`, `app/print/work-order/[id]/page.tsx`, `app/print/cover/[id]/page.tsx`, 제조기록서 인쇄가 공정을 판에서 나열하는 곳(`lib/br-sheet.ts` · `lib/print-payload.ts` 중 판 기준 나열이 있으면)
- Modify: `test/cases/54_research_screens.mjs`

**Interfaces:**
- Consumes: `wo_op_in_scope`, `research_item_id`, 6인자 재단 함수.

- [ ] **Step 1: 실패하는 시험 쓰기** - RS-02: 위 공정 나열 파일마다 `wo_op_in_scope` 가 있다 · `cutModels` 가 `research` 인자를 받는다 · 두 재단 액션이 `size_note` 를 넘긴다 · 두 재단 폼에 `name="size_note"`. 23_split_op SP-07 이 `cutModels` 를 그대로 돌리므로 기본값 false 로 그 시험이 그대로 통과해야 한다.
- [ ] **Step 2: 실패 확인** - Expected: RS-02 실패.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** - Expected: RS-01~02 · SP-07 통과, tsc 깨끗.

### Task 6: 화면의 새는 길 · 꼬리표

**Files:**
- Modify: `app/(admin)/board/page.tsx`, `app/(admin)/board/cost/page.tsx` (안 질의에서 연구용 지시 · 로트 제외)
- Modify: `app/(admin)/page.tsx` (완제품 재고 · «포장 완료» 숫자)
- Modify: `app/(admin)/shipping/steril/page.tsx` (후보에서 `wo_runs_to_last` 가 거짓인 연구용 로트 제외), 출하 승인 후보(`app/(admin)/shipping/page.tsx` · `shipping/actions.ts`)
- Modify: `app/print/label-request/[id]/page.tsx`, `app/print/release-request/[id]/page.tsx` (연구용 로트 제외)
- Modify: 꼬리표 - `app/(admin)/production/page.tsx` (배치 목록), `lib/production-db.ts` `OpenBatch` 에 `purpose` (생산 개요 진행 중), 배치 화면 · 현장 화면 · 작업 지시서 · 제조기록서 표지 · `app/print/trace/page.tsx`
- Modify: `test/cases/54_research_screens.mjs`

- [ ] **Step 1: 실패하는 시험 쓰기** - RS-03: 위 화면 질의마다 `wo_is_research` 또는 `pl_is_research` 가 있다 (steril 은 `wo_runs_to_last`), 꼬리표 파일마다 `연구용 샘플`.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** - Expected: RS-01~03 통과, tsc 깨끗.

### Task 7: 주문 등록 «(선택)» 표시

**Files:**
- Modify: `app/(admin)/shipping/orders/order-forms.tsx` (`LineInput` 에 `first: boolean` - 새 주문의 첫 줄이면 형명 select · 수량 `required`; 나머지 줄은 둘 중 하나라도 값이 있으면 둘 다 `required`, 그래서 controlled state 로 값을 본다)
- Modify: `test/cases/54_research_screens.mjs`

- [ ] **Step 1: 실패하는 시험 쓰기** - RS-04: `LineInput` 이 `first` 를 받고 select 와 수량 input 에 `required=` 가 있다.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현.** 서버 규칙(`createOrder` 의 형명 줄 1개 이상)은 그대로.
- [ ] **Step 4: 통과 확인** - Expected: RS-04 통과.

### Task 8: 전체 시험 · 운영 반영 · 배포

- [ ] **Step 1:** `env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test > <scratchpad>/oq.txt 2>&1; tail -15 <scratchpad>/oq.txt` → Expected: 실패 0. `npx tsc --noEmit` → 출력 없음.
- [ ] **Step 2: 운영 이관 시험 실행** - `.env.deploy` 의 MIGRATION_DATABASE_URL 로 0197 을 한 트랜잭션에서 돌리고 rollback. 기존 작업 지시가 모두 STD · 끝 공정 null, 연구용 품목 · RS 채번 규칙이 생기는지 본다.
- [ ] **Step 3: 운영 이관** - `node --env-file=.env.deploy scripts/deploy-db.mjs --prod` → 0197 적용 확인.
- [ ] **Step 4: 커밋** - `git log origin/main..main` · `git log main..origin/main` 확인 뒤 내 파일만: 이관 · 시험 둘 · run.mjs · 화면 파일들 · 설계 · 계획 문서. 메시지 «연구용 샘플 배치 - 용도 · 끝 공정 · 새는 길 막기 (0197 · 사용자 2026-12-01)» + 공동 작성 줄.
- [ ] **Step 5: push · 배포 확인** - `git push origin main`, Vercel 커밋 상태 성공까지 본다.
