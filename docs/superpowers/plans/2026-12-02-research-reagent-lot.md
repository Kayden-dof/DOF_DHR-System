# 연구용 시약 로트 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 품목마다 무제한 «연구용» 자재 로트(RS-품목코드)를 두어 연구용 배치만 쓰게 하고, 재고 · 소요 · 정식 원가에서 빼며, 연구용 생산 비용을 따로 셈한다.

**Architecture:** `material_lot.is_research` 칸 하나로 로트를 가른다. 재고를 바꾸는 트리거 셋(투입 · 투입 정정 · 재고 이동)은 연구용 로트면 수량을 건드리지 않고, 투입 트리거는 연구용 배치만 받는다. 값은 `lot_unit_price(로트, 작업일)` 한 곳에서 셈하고 원가 뷰가 그것을 부른다.

**Tech Stack:** Postgres(PGlite 시험) · Next.js 서버 액션 · `test/run.mjs` OQ 시험.

**Spec:** `docs/superpowers/specs/2026-12-02-research-reagent-lot-design.md`

## Global Constraints

- 공용 폴더 `Downloads\dof-dhr` main 에서 바로. worktree 금지. 커밋은 내 파일만 `git commit -F - -- <경로>`, 남의 고침이 섞인 파일은 임시 인덱스로 내 조각만.
- 시험은 `env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test` 로만.
- 운영 DB 는 0198 한 파일만 한 트랜잭션으로 시험(rollback) 뒤 적용(commit). `deploy-db --prod` 금지(0179 문제). 이관은 두 번 돌아도 같아야 한다.
- 인쇄물 payload 에 칸을 더하지 않는다.
- 연구용 로트 번호: `'RS-' || item.code`. 대상 품목: `type not in ('RAW','FIN')` 이고 `id <> research_item_id()`.
- 날짜는 종이 기준 - 값 셈의 날은 `process_record.work_date`.
- 정식 로트 · 정식 배치의 동작은 하나도 바뀌지 않는다 (기존 시험 전체 통과).
- 다른 세션(«기록서대로 투입»)이 `app/(work)/work/actions.ts` · `br-sheet.tsx` · `lib/br-form.ts` · `lib/br-sheet.ts` · `test/run.mjs` 를 커밋 전으로 고쳐 두었다. 그 파일을 고칠 차례(Task 3)에 아직 커밋 전이면 그 세션 커밋을 먼저 받는다.

## Review Focus

- 연구용 로트를 반납 · 정정 · 재고 조정(라벨 출력)으로 건드림 - 수량 칸이 0 아래로 가거나 0 위로 오르면 안 된다 (RL-03).
- 정식 배치가 화면을 거치지 않고(관리 «투입 더하기» · 강제 투입 · 공정 마감 자동 투입) 연구용 로트를 쓰는 길 - DB 가 막아야 한다 (RL-02 · RL-07).
- 연구용 로트 단가를 고친 뒤 · 새 입고가 들어온 뒤의 원가 - 새 입고는 지난 배치를 바꾸지 않는다 (RL-10).
- 품목에 입고 단가가 한 번도 없으면 - 연구용 투입 값은 0 이고 원가 화면이 «단가 없음» 을 말한다 (RL-10).
- 원액(20X PBS) 품목의 연구용 로트 - 연구용 배치는 쓸 수 있지만 원액 제조 원료로는 거부 (RL-05).

---

### Task 1: 연구용 로트 자료 · 투입 규칙 (이관 0198 앞부분)

**Files:**
- Create: `db/migrations/0198_research_reagent_lot.sql`, `test/cases/56_research_lot.mjs` (번호는 그때 비어 있는 다음 번호)
- Modify: `test/run.mjs` (SECTIONS 에 `'[0198] 연구용 시약 로트'`)

**Interfaces:**
- Produces (SQL):
  - `material_lot.is_research boolean not null default false` + 품목마다 하나(부분 유일 색인 `where is_research`)
  - 제약 `material_lot_qty_received_check` → `qty_received > 0 or is_research`, `material_lot_source` 에 `or (is_research and supplier_id is null and coa_no is null and made_on is null)` 갈래
  - `research_lot_for(p_item uuid) returns uuid` (security definer, search_path 고정) - 있으면 그 로트, 없으면 만든다. 대상 밖 품목은 «연구용 로트를 둘 수 없는 품목입니다»
  - `ml_is_research(p_lot uuid) returns boolean`
  - 트리거: 투입 insert 때 연구용 로트 × 정식 배치 거부 «연구용 로트 %s 는 연구용 샘플 배치에만 씁니다»; `trg_mi_consume`(0013) · `trg_mi_amend`(0056) · `trg_sm_apply`(0015) 는 연구용 로트면 수량 · 상태를 바꾸지 않고 돌아간다; `trg_ml_s02`(0144) 는 연구용 로트를 통과; 연구용 로트의 `purchase_order_id` 거부; 원액 원료(type `SOLUTION` 재고 이동 · 0119 원료 줄)에 연구용 로트 거부

- [ ] **Step 1: 실패하는 시험** - 조각 1 의 `researchWo` · `record` 도우미를 이 파일에 다시 둔다.
  - RL-01 (확인) `research_lot_for(m.reagent)` 두 번 → 같은 id, `lot_no = 'RS-RG-001'`, `qty_available = 0`, 성적서 · 공급자 없음. `research_lot_for(m.raw)` · `(m.fin)` 거부.
  - RL-02 (거부) 정식 배치 공정 기록에 연구용 로트 투입 거부 (메시지에 «연구용 샘플 배치에만»).
  - RL-03 (확인) 연구용 배치에 연구용 로트 7 투입 → 로트 `qty_available` 0 · 상태 AVAILABLE 그대로. 같은 투입을 정정(`amend_material_issue`)해도 · 반납(`return_material_issue`)해도 그대로.
  - RL-04 (확인) 연구용 로트 투입으로 S05 마감(`complete_process`)이 된다.
  - RL-05 (거부) 연구용 로트에 `purchase_order_id` 넣기 · 원액 제조 원료로 쓰기 거부.
- [ ] **Step 2: 실패 확인** - `env -u DATABASE_URL -u MIGRATION_DATABASE_URL node test/run.mjs > <scratch>/oq.txt; grep 합계` → RL 실패 (is_research 없음).
- [ ] **Step 3: 구현** - 세 수량 트리거는 마지막 정의를 옮기고 맨 앞에 `if ml_is_research(...) then return new; end if;`.
- [ ] **Step 4: 통과 확인** - 전체 실패 0.

### Task 2: 공정 마감 · 라벨 · 소요 · 재고 뷰 · 값 (이관 0198 뒷부분)

**Files:** Modify `db/migrations/0198_research_reagent_lot.sql`, `test/cases/56_research_lot.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `lot_unit_price(p_lot uuid, p_on date) returns numeric` - 정식이면 `unit_price`, 연구용이면 `coalesce(자기 unit_price, 같은 품목 연구용 아닌 로트 중 unit_price 가 있고 received_at::date <= p_on 인 가장 늦은 입고의 unit_price)`. 다시 만든 `complete_process`(0194) · `trg_label_print_after`(0187) · `material_needs`(0185) · `order_material_check`(0188) · `v_material_stock`(0015) · `v_reorder_alert`(0172) · `v_material_spend`(0120) · `v_batch_cost` · `v_product_lot_cost`(0192, 투입량 x 단가 자리를 `lot_unit_price(ml.id, pr.work_date)`).

- [ ] **Step 1: 실패하는 시험**
  - RL-06 (확인) 연구용 배치의 소모품(로트 없이 쓰는 품목, 구성표 PER_UNIT) 마감 → 그 품목 연구용 로트에서 소요량 한 줄 투입, 정식 로트 재고 그대로. 정식 배치는 정식 로트에서 (대조군).
  - RL-07 (확인) 연구용 배치의 라벨 출력은 리본 · 차트 라벨을 정식 재고에서 빼지 않는다 (0186 시험 도우미 참고).
  - RL-08 (확인) `v_material_stock` · `v_reorder_alert` · `v_material_spend` 에 연구용 로트가 없다.
  - RL-09 (확인) `material_needs` · `order_material_check` 가 연구용 배치의 시약 소요를 세지 않고 연구용 로트를 가진 재고로 세지 않는다 (원재료 소요는 센다).
  - RL-10 (확인) 값: 품목에 단가 1000 입고(어제) → 연구용 투입 3 의 배치 원가 자재 3000. 오늘 단가 2000 입고가 들어와도 그 배치는 3000. 연구용 로트에 단가 500 적으면 1500. 입고 단가가 없는 품목이면 0. `v_item_cost` · 정식 배치 원가는 그대로.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** - 마지막 정의를 옮기고 조건만 더한다(조각 1 처럼 스크립트로 떼어 와 끼운다). `complete_process` 의 소모품 줄: 연구용 배치면 `insert into material_issue (process_record_id, material_lot_id, qty, issued_by) values (p_pr, research_lot_for(c.item_id), c.need, …)` 한 줄.
- [ ] **Step 4: 통과 확인.**

### Task 3: 현장 · 관리 투입 화면

**Files:**
- Modify: `app/(work)/work/[id]/page.tsx` (lots 질의), `app/(work)/work/actions.ts` (issueMaterial), 현장 투입 폼(로트 고르기가 있는 work-panel 자리), `app/(admin)/production/record-actions.ts` · `app/(admin)/production/[id]/record/[pr]/page.tsx` (투입 더하기 · 강제 투입의 로트 목록)
- Create: `test/cases/57_research_lot_screens.mjs` (원본 읽기 시험)

**Interfaces:**
- Consumes: `research_lot_for`, `is_research`.
- Produces: 로트 고르기 값 `rs:<item_id>` - 투입 액션이 `select research_lot_for($1)` 로 바꿔 넣는다.

- [ ] **Step 1: 실패하는 시험** - RLS-01: 현장 lots 질의가 연구용 배치일 때 대상 품목마다 `'rs:' || i.id` 줄을 «연구용 RS-…» 로 맨 앞에 더한다 · 정식 lots 질의는 `not ml.is_research` · 두 투입 액션이 `rs:` 를 `research_lot_for` 로 바꾼다 · 연구용 줄은 수량 한도(max)를 걸지 않는다.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** - 시험 · `npx tsc --noEmit`.

### Task 4: 자재 화면에서 빼기 · 연구용 로트 목록 · 연구용 원가

**Files:**
- Modify: 자재 로트를 직접 읽는 화면 질의에 `not ml.is_research` (`app/(admin)/material/page.tsx` · `stock` · `overview` · `movement` · `orders` · `solution/[id]` · `app/(work)/work/solution/[id]/page.tsx` · `app/(admin)/settings/suppliers/page.tsx` · `app/(admin)/page.tsx` 유효기한 숫자 · `lib/item-list.ts` · `lib/item-products.ts` - 각 파일에서 재고 · 입고 · 유효기한 · 원액 원료 목록인 질의만)
- Modify: `app/(admin)/material/stock/page.tsx` 에 «연구용 로트» 목록 + `app/(admin)/material/actions.ts` 에 `setResearchLotPrice(_p, form)` (칸 `id` · `unit_price`, 빈 값이면 null)
- Modify: `app/(admin)/board/cost/page.tsx` «연구용 샘플» 칸 (`v_batch_cost` 에서 `wo_is_research` 인 배치: 배치번호 · 끝 공정 · 원재료 · 자재(pre+post) · 공수 · 설비 · 합계 · 로트 크기 메모, 달 합계)
- Modify: `test/cases/57_research_lot_screens.mjs`

- [ ] **Step 1: 실패하는 시험** - RLS-02: 위 화면 질의마다 `is_research` · 연구용 로트 목록 · `setResearchLotPrice` · 단가 칸 옆 «고치면 이 로트를 쓴 연구용 배치가 다시 셈됩니다» · 원가 화면 «연구용 샘플» 과 `wo_is_research(`.
- [ ] **Step 2: 실패 확인.** **Step 3: 구현.** **Step 4: 통과 확인** - `npm test` 전체(치수 · SQL 자리 수 포함) · tsc.

### Task 5: 전체 검토 · 운영 반영 · 배포

- [ ] 새 검토자(가장 강한 모델)에게 전체 변경 검토 → Critical · Important 고침(시험 RED→GREEN) · Minor 는 메모.
- [ ] 운영: 0198 한 파일 한 트랜잭션 시험(rollback, 두 번 돌려 멱등 확인) → 적용(commit) → IQ 읽기 점검.
- [ ] 커밋(내 파일만, 남의 고침과 섞인 파일은 임시 인덱스) · `git log origin/main..main` 확인 · push · Vercel 성공 확인.
