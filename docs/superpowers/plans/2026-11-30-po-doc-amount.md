# 발주서 금액 (기안 금액과 나란히) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DHR 발주 한 건에 구매 발주서 번호 · 발주일 · 금액 · 메모를 기안 금액 옆에 두고, 발주서 금액이 있으면 입고 단가 · 발주 중 금액이 그 값을 따르게 한다.

**Architecture:** `purchase_order` 에 `doc_*` 칸 넷을 더하고, 발주의 쓰는 개당 단가는 SQL 함수 `po_price(uuid)` 한 곳이 정한다. 입고 창 자료(lib/purchase-forms-db) · 경영 «발주 중» 금액이 이 함수를 부른다. 발주 탭은 기안 · 발주서 금액과 할인을 보인다. 입력은 Claude 가 운영 DB 에 직접 한다 (폼 없음).

**Tech Stack:** Next.js 16 App Router 서버 컴포넌트, Supabase Postgres, PGlite 시험 실행기 (test/run.mjs).

**Spec:** docs/superpowers/specs/2026-11-30-po-doc-amount-design.md

## Global Constraints

- 기안 금액(`unit_price` · `total_amount`)은 덮어쓰지 않는다.
- 금액은 원 · VAT 별도. 발주 `qty` · 단가는 사용 단위 기준 (§4.2).
- `po_price` 순서: `doc_amount / qty` → `unit_price` → `total_amount / qty`.
- 화면 글은 한 목소리, 설계 메모를 화면에 흘리지 않는다. 긴 줄표 금지.
- 시험은 `env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test`, `.env.deploy` 를 읽는 호출과 다른 Bash 호출로.
- 운영 이관은 MIGRATION_DATABASE_URL 로 트랜잭션 안 시험 실행 → rollback → commit. 자료는 `set local role app_role` · app.user_id 000000.
- 커밋은 임시 인덱스로 내 파일만, push 전 `git log origin/main..main` 확인, 이관 번호는 커밋 직전 `ls db/migrations` 로 확인.
- 코드가 `po_price` 를 부르므로 **운영 이관을 먼저 올리고** 그 뒤 push 한다.

## Review Focus

1. 일부만 입고된 발주 - 경영 «발주 중» 금액은 남은 수량 x 발주서 개당 값이어야 한다 → Task 2 PO-15.
2. 기안 단가가 없고(대부분) 발주서 금액만 있는 발주 - `po_price` 가 발주서 값을 낸다 → Task 1 PO-12.
3. 발주서 금액이 기안보다 큰 경우 (에탄올처럼) - 화면은 «할인» 이 아니라 «더 큼» 으로 보여야 한다 → Task 3 화면 규칙.
4. 읽기 전용 역할(경영열람)이 경영 현황을 열 때 `po_price` 를 부를 수 있어야 한다 → Task 1 PO-14.
5. 음수 발주서 금액 → Task 1 PO-13 이 막는다.

---

### Task 1: 발주서 칸과 `po_price` (이관 0192)

**Files:**
- Create: `db/migrations/0192_po_doc_amount.sql`
- Test: `test/cases/14_purchase.mjs` (PO-12 ~ PO-14 덧붙임)

**Interfaces:**
- Produces: 칸 `purchase_order.doc_no text`, `doc_on date`, `doc_amount numeric check (doc_amount is null or doc_amount >= 0)` (제약 이름 `purchase_order_doc_amount_ck`), `doc_note text`. 함수 `po_price(p_po uuid) returns numeric` (stable, search_path 고정), app_role · app_readonly 에 execute.

- [ ] **Step 1: 실패하는 시험** (14_purchase.mjs 끝, 파일의 `newOrder` · `receive` 를 쓴다)
  - PO-12 «발주의 쓰는 단가 - 발주서 금액 ÷ 수량이 먼저, 없으면 기안 단가, 없으면 총액 ÷ 수량»: 수량 100 · 단가 1000 발주 → `po_price` 1000. `total_amount = 50000, unit_price = null` → 500. `doc_amount = 68000` → 680 (단가 · 총액이 있어도).
  - PO-13 (거부) «발주서 금액은 0 이상»: `doc_amount = -1` → SQLSTATE 23514.
  - PO-14 «app_role 이 발주서 칸을 적고, 읽기 전용 역할이 po_price 를 부른다»: `t.asRole('app_role', ...)` 로 doc_no · doc_on · doc_amount · doc_note 갱신 성공, `t.asRole('app_readonly', ...)` 로 `select po_price($1)` 가 doc 값을 낸다.
- [ ] **Step 2:** 실행 → PO-12 ~ 14 가 `doc_amount` · `po_price` 없음으로 실패하는지 본다.
- [ ] **Step 3:** 0192 작성 - 칸은 `add column if not exists`, 제약은 pg_constraint 확인 뒤 추가, 칸 주석, 함수, grant (app_readonly 는 0184 처럼 있을 때만).
- [ ] **Step 4:** 실행 → 통과, 전체 녹색.

### Task 2: 입고 창 · 경영 «발주 중» 이 `po_price` 를 쓴다

**Files:**
- Modify: `lib/purchase-forms-db.ts` (receiveOrders: `unit_price` → `po_price(id) as unit_price`)
- Modify: `app/(admin)/board/page.tsx` (pendingPo: `coalesce(po.unit_price, po.total_amount / nullif(po.qty, 0))` → `po_price(po.id)`, 주석 갱신)
- Test: `test/cases/14_purchase.mjs` (PO-15)

**Interfaces:**
- Consumes: `po_price(uuid)` (Task 1).
- receive-form.tsx 는 고치지 않는다 - `OrderOpt.unit_price` 가 이제 쓰는 단가라 미리 채우기와 «발주와 다름» 알림이 그대로 발주서 값을 쓴다.

- [ ] **Step 1: 실패하는 시험** PO-15 «입고 창은 발주서 개당 값으로 단가를 채운다 · 일부 입고된 발주의 남은 금액도 그 값으로»: `loadPurchaseForms({ rows: (q, p) => t.rows(q, p), val: (q, p) => t.val(q, p) })` (import `../../lib/purchase-forms-db.ts`)의 `receiveOrders` 에서 그 발주 줄 `Number(unit_price) === 680` (수량 100, doc 68000, 기안 1000). 40 입고 뒤 `select round(greatest(qty - po_received(id), 0) * po_price(id)) from purchase_order` = 40800.
- [ ] **Step 2:** 실행 → 단가 1000 으로 실패.
- [ ] **Step 3:** 두 질의 고침.
- [ ] **Step 4:** 실행 → 통과 · 전체 녹색 · `npx tsc --noEmit` 통과.

### Task 3: 발주 탭에 기안 · 발주서 금액

**Files:**
- Modify: `app/(admin)/material/orders/page.tsx` (질의에 `po.doc_no, po.doc_on::text as doc_on, po.doc_amount, po.doc_note`, OrderRow 타입, «단가» 칸)

- [ ] **Step 1:** 머리 «단가» → «금액». 칸 내용:
  - 첫 줄: 기안 금액 = `total_amount` 있으면 그것, 없으면 `unit_price x qty`, 둘 다 없으면 비움. 발주서 금액이 있으면 앞에 작은 «기안» 글.
  - 발주서 금액이 있으면 둘째 줄 굵게 «발주서 68,000», 그 밑 작은 글: 기안보다 작으면 «할인 39,800 (37%)», 크면 «기안보다 4,400 큼», 같으면 없음. 그 밑 `doc_no` · `doc_on`(fmtDate), `doc_note` 는 title 로.
  - 발주서 금액이 없으면 지금처럼 단가 · 총액.
- [ ] **Step 2:** `npx tsc --noEmit` 통과, 전체 시험 녹색.

### Task 4: 운영 반영 · 받은 발주서 5장 적기 · 배포

- [ ] **Step 1:** 운영에 0192 시험 실행 → rollback → commit, `po_price` · 칸 확인.
- [ ] **Step 2:** app_role · app.user_id 000000 · app.change_reason «구매 발주서 반영 (사용자 2026-11-30)» 으로 한 트랜잭션 (시험 실행 뒤 commit):
  - PO-261130-01: doc `[도프]발주서261130-1`, 2026-12-01, 68000, 메모 «유포지 100x100 4 x 17,000»
  - PO-261130-02: 같은 번호 · 날짜, 8750, «유포지 40x20 1 x 8,750»
  - PO-261117-01: `[도프]발주서261119-3`, 2026-11-20, 6360000, «단상자 5,000 x 1,196 + 포장 박스 및 운송 380,000»
  - PO-261125-01 · 02: `[도프]발주서261125-1`, 2026-11-25, 160000 씩, «CI 1 Roll 160,000»
  - 로트 R261029-06 unit_price 3700 → 8100, change_reason «자재 로트 정정 · 발주서 [도프]발주서261027-4 에탄올 4022-3300 1 병 8,100 (사용자 2026-11-30)»
  - 확인: 각 `po_price`, 경영 «발주 중» 합 (솔바텍 76,750 · 아름 6,360,000 포함).
- [ ] **Step 3:** 임시 인덱스로 0192 · 14_purchase.mjs · purchase-forms-db.ts · board/page.tsx · orders/page.tsx · 설계 · 계획 커밋, push, Vercel 상태 확인.
- [ ] **Step 4:** 기억 (발주서 관리 절차 새 기억 + MEMORY.md 한 줄), 공유 노트 한 줄.
