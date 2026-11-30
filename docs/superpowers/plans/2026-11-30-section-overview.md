# 구역 대표 화면 «개요» 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 생산 · 자재 · 출하 하위 차림표 맨 앞에 «개요» 탭을 두고, 그 구역의 오늘 할 일(일정 · 발주 · 입고 · 출고)과 그 단추를 한 화면에 모은다.

**Architecture:** 생산 차례(빈 자리에 수주 배치를 놓고 여유 · 가속을 판정)는 `lib/production-queue.ts` 순수 함수 하나가 셈하고, DB 읽기는 `lib/order-plan-db.ts` 의 로더가 한다. 자재 개요는 그 차례를 가상 배치로 바꿔 `order_material_check`(이관 0188 로 «THIS 없으면 전부»)에 넘긴다. 화면은 서버 컴포넌트 셋, 발주 · 입고 창은 기존 클라이언트 폼을 그대로 쓴다.

**Tech Stack:** Next.js 16.3 App Router (서버 컴포넌트, `searchParams: Promise`), Postgres(Supabase) · PGlite 시험, TypeScript, DOF Design (`components/shell` · `components/ui` · `components/table`).

**Spec:** `docs/superpowers/specs/2026-11-30-section-overview-design.md`

## Global Constraints

- 긴 줄표(em dash · en dash) 금지, 붙임표(-)만. 화면 문구 · 주석 · 커밋 메시지 한글.
- 'use client' 파일의 함수를 서버에서 부르지 않는다(타입 import 는 괜찮다). 공용 셈은 `lib/`.
- 시험: `node test/run.mjs` (PGlite 에 이관 전부를 올리고 test/cases 를 돈다). 타입: `npx tsc --noEmit`.
- 운영 이관: `.env.deploy` 의 `MIGRATION_DATABASE_URL`, 한 트랜잭션 · `set local role app_role` · `select set_config('app.user_id','00000000-0000-0000-0000-000000000000', true)`, 시험 실행 rollback 뒤 commit, COMMIT 확인.
- 커밋: 공용 폴더라 `git add <파일들> && git commit -m "..." -- <파일들>`. push 전 `git log origin/main..main` 에 남의 커밋이 있는지 본다. 로컬 확인 없이 main push.
- 이관 번호는 커밋 직전 `ls db/migrations` 로 다시 본다 (지금 0188).
- 문구는 다른 화면과 같은 목소리로 짧게. 설계 메모(«Claude 판단» 같은 말)를 화면에 내지 않는다.

## Review Focus

- 열린 수주가 하나도 없을 때: 세 개요가 예외 없이 0 과 빈 판으로 뜬다 → Task 2 `PQ-07`.
- 공정 시간표도 간격 기본값도 없는 제품: 날짜를 못 셈을 한 줄로 말하고 가속 판정을 하지 않는다 → Task 2 `PQ-05`.
- 출고 마감일이 없는 주문: 차례 맨 뒤, 판정은 «마감일 없음» → Task 2 `PQ-05`.
- 오늘 전에 시작한 진행 중 지시: 오늘 자리를 차지한다(구간 겹침) → Task 2 `PQ-02`.
- 경영열람이 `/shipping` 주소를 직접 열 때: 막힘 안내가 아니라 수주 탭으로 넘어간다 → Task 4 Step 4.

---

### Task 1: 이관 0188 - 수주 자재 셈이 «이 주문» 없이도 전부를 돌려준다

**Files:**
- Create: `db/migrations/0188_order_check_all.sql`
- Modify: `test/cases/42_order_plan.mjs` (사례 `OP-11` 추가)

**Interfaces:**
- Produces: `order_material_check(p_batches jsonb)` - 넘긴 배치에 `kind` 가 `THIS` 인 것이 하나도 없으면 모든 활성 품목 줄을 돌려준다. 열 · 차례는 0185 그대로.

- [ ] **Step 1: 실패하는 시험 `OP-11` 쓰기** - «THIS 없는 셈은 일정의 계획이 쓰는 품목을 다 돌려준다»: `putInForce` · `plan(t, m, { sheets: 5 })` 로 계획 하나를 만든 뒤
  `select count(*)::int from order_material_check('[]'::jsonb)` > 0 이고, 같은 계획의 `material_needs(current_date, current_date + 365)` 품목 수 이상인지 `t.ok`.
  THIS 배치 하나를 넣어 부르면 지금처럼 그 판의 품목만 돌려주는지도 `t.ok` (줄 수 ≤ THIS 없을 때). 끝에 `tidy` · `restoreDm`.
- [ ] **Step 2: 시험이 실패하는지 보기** - `node test/run.mjs 2>&1 | grep -A3 "OP-11"` → `OP-11` 실패(줄 수 0).
- [ ] **Step 3: `0188_order_check_all.sql` 쓰기** - 0185 의 `create or replace function order_material_check(p_batches jsonb)` 몸 전체를 그대로 옮기고
  마지막 `where r.mine` 을 `where (r.mine or not exists (select 1 from vb where vb.kind = 'THIS'))` 로만 바꾼다. 머리 주석(왜 · 무엇이 바뀌나 · 수주 창은 THIS 없으면 부르지 않아 동작 그대로), `comment on function` 끝에 «THIS 없으면 전부 (0188)».
- [ ] **Step 4: 시험 통과 보기** - `node test/run.mjs` → 전체 통과, `OP-11` 통과.
- [ ] **Step 5: 운영 시험 실행** - 트랜잭션 안에서 파일을 실행하고 `select count(*) from order_material_check('[]'::jsonb)` 를 찍은 뒤 rollback. 0 보다 큰 줄 수(지금 계획이 없으면 0 일 수 있음 - 그때는 SD 주문의 OTHER 배치 `[{"dm":"<DX2401 Rev.00>","item":"<PD05050510>","sheets":20,"n":3,"on":"2026-12-01","kind":"OTHER"},{"...","sheets":9,"n":1,...}]` 로 불러 PM-004 모자람 804 가 나오는지).
- [ ] **Step 6: 운영 적용** - 같은 실행을 commit, `COMMIT` 출력 확인.
- [ ] **Step 7: 커밋** - `git add db/migrations/0188_order_check_all.sql test/cases/42_order_plan.mjs && git commit -m "수주 자재 셈 - 이 주문 배치가 없으면 모든 품목을 (0188 · 개요용)" -- 두 파일`

### Task 2: 생산 차례 순수 함수 `lib/production-queue.ts`

**Files:**
- Modify: `lib/order-plan.ts` (proposeBatches 의 날짜 잇기를 `nextSlot` 으로 꺼낸다 - 동작 그대로)
- Create: `lib/production-queue.ts`
- Create: `test/cases/46_production_queue.mjs`, Modify: `test/run.mjs` SECTIONS (43 다음에 `'46_production_queue.mjs': '[개요] 생산 차례 · 여유 · 가속'`)

**Interfaces:**
- Produces (`lib/order-plan.ts`):
  `export function nextSlot(startOn: string, t: { steps: Step[] | null; startMin: number; gapDays: number | null }, cal: WorkCalendar): { workEndOn: string | null; lastOn: string | null; next: string | null }`
  - 시간표가 있으면 proposeBatches 의 지금 셈 그대로(planBatch → workEndOn · lastOn, next = workEndOn 다음 근무일).
  - 시간표가 없고 gapDays 가 있으면 `next = lastOn = addWorkdays(startOn, gapDays)`, workEndOn = null. 둘 다 없으면 셋 다 null.
  - proposeBatches 는 이것을 불러 쓰고, 시간표 없는 판의 `lastOn` 은 지금처럼 null 로 둔다(제안 화면 그대로).
- Produces (`lib/production-queue.ts`, 'use client' 아님):
  ```ts
  export interface QueueTimeline { steps: Step[] | null; startMin: number; gapDays: number | null; tiers: SampleTier[] }
  export interface QueueLine {
    lineId: string; orderId: string; poNo: string; customer: string; itemId: string; itemCode: string;
    dm: string | null; product: string | null; shipBy: string | null;
    leftQty: number; covered: number; fgStock: number;
    perSheet: number | null; sheetMin: number | null; sheetMax: number | null;
  }
  export interface QueueHeld { kind: 'PLAN' | 'WO'; label: string; dm: string; product: string; startOn: string; startMin: number; lineIds: string[] }
  export interface QueuedBatch { sheets: number; units: number; startOn: string; workEndOn: string | null; lastOn: string | null }
  export type Verdict = 'ok' | 'tight' | 'late' | 'none' | 'unknown';
  export interface LineOutlook {
    lineId: string; batches: QueuedBatch[];
    heldLate: { label: string; lastOn: string }[];   // 이 줄에 이은 계획 · 지시 가운데 마감 뒤에 끝나는 것
    finishOn: string | null; slackDays: number | null; verdict: Verdict;
    accel: { weeks: number; fromOn: string; finishOn: string } | null;
    accelShortDays: number | null;                   // 주 2배치로도 늦는 날 수
    note: string | null;                             // 셀 수 없는 까닭
  }
  export interface QueueResult { lines: LineOutlook[]; totalBatches: number; lastOn: string | null; weeksLeft: number | null }
  export function queueOrders(input: { lines: QueueLine[]; held: QueueHeld[]; timelines: Map<string, QueueTimeline>; calendar: WorkCalendar; today: string }): QueueResult
  ```

알고리즘 (테스트가 다 정하지 않는 부분):
- 제품(product)마다 자리를 늘어놓는다: s0 = `nextWorkday(today)`, 다음 자리 = `nextSlot(...).next`. 자리 구간 = [startOn, workEndOn ?? (next 의 전날) ?? startOn] - 잡힌 배치의 구간도 같은 규칙.
- 잡힌 배치(held)도 같은 판의 시간표로 `nextSlot` 을 돌려 구간 · lastOn 을 얻는다. 자리 구간과 겹치는 잡힌 배치가 있으면 그 자리는 건너뛴다.
- 줄 차례: shipBy 이른 순, 없는 것은 뒤, 같으면 poNo · itemCode. 줄마다 만들 개수 = leftQty - covered. > 0 이면 `proposeBatches`(dueOn null) 로 장수만 얻고, 그 배치들을 그 제품의 빈 자리에 차례로 넣는다.
- finishOn = 이 줄에 이은 held 의 lastOn 과 넣은 배치 lastOn 가운데 가장 늦은 날. slack = daysBetween(finishOn, shipBy).
- 판정: shipBy 없음 → `none`. 날짜 못 셈 → `unknown`(note). slack ≥ 한 자리 간격(s1.startOn - s0.startOn 일 수, 못 세면 7) → `ok`, 0 ≤ slack < 간격 → `tight`, slack < 0 → `late`.
- 가속(late 이고 넣은 배치 B ≥ 2): 넣은 자리 p0..p(B-1), lastOn(p(B-k-1)) ≤ shipBy 인 가장 작은 k (1 ≤ k ≤ ⌊B/2⌋) → `accel = { weeks: k, fromOn: p0.startOn, finishOn: lastOn(p(B-k-1)) }`. 없으면 `accelShortDays = daysBetween(shipBy, lastOn(p(⌈B/2⌉-1)))`. held 가 늦은 것은 가속으로 셈하지 않고 heldLate 에만.
- totalBatches = 넣은 배치 수 합, lastOn = 모든 줄 finishOn 의 최댓값, weeksLeft = lastOn ? ⌈daysBetween(today, lastOn) / 7⌉ : null.

시험 공통: `CAL = { ...DEFAULT_CALENDAR, holidays: [] }`, today `'2026-11-30'`(월), 시간표 없음 · `gapDays: 5` → 자리 시작 11-30 · 12-07 · 12-14 · 12-21 · 12-28, lastOn 은 다음 자리 시작일. 줄 하나 = 1,100개 · 장당 16 · 장입 1~20 → 배치 [20, 20, 20, 9].

- [ ] **Step 1: 실패하는 시험 쓰기** (`46_production_queue.mjs`, 43 꼴 · DB 안 씀)
  - `PQ-01` 차례대로 4 배치: shipBy `'2026-12-28'` → batches 시작일 `['2026-11-30','2026-12-07','2026-12-14','2026-12-21']`, finishOn `'2026-12-28'`, slackDays 0, verdict `'tight'`; shipBy `'2027-01-31'` → `'ok'`; totalBatches 4, weeksLeft 4.
  - `PQ-02` 잡힌 자리 건너뛰기: held 에 같은 제품 WO 하나(startOn `'2026-11-25'`, 이 줄과 무관) → 이 줄 첫 배치 `'2026-12-07'` (11-25 시작 배치가 11-30 자리 구간과 겹침).
  - `PQ-03` 가속: shipBy `'2026-12-21'` → verdict `'late'`, accel `{ weeks: 1, fromOn: '2026-11-30', finishOn: '2026-12-21' }`; shipBy `'2026-12-10'` → accel null, accelShortDays 4.
  - `PQ-04` 두 주문 차례: 입력 순서 [마감 12-31 줄, 마감 12-20 줄(320개 → 1 배치)] → 12-20 줄이 `'2026-11-30'` 자리, 12-31 줄의 첫 배치는 `'2026-12-07'`. 다른 제품 줄(product `'DX2402'`)은 자기 줄의 11-30 자리를 쓴다.
  - `PQ-05` 셀 수 없음: perSheet null → verdict `'unknown'`, note 있음, batches []; timeline 에 steps · gapDays 다 null → `'unknown'`; shipBy null → `'none'` 이고 차례는 마감 있는 줄 뒤.
  - `PQ-06` 잡힌 몫 판정: covered = leftQty 인 줄 + 그 줄을 lineIds 에 가진 PLAN(startOn `'2026-12-28'`), shipBy `'2026-12-31'` → batches [], finishOn `'2027-01-04'`, verdict `'late'`, heldLate `[{ label, lastOn: '2027-01-04' }]`, accel null.
  - `PQ-07` 빈 입력: lines [] → `{ lines: [], totalBatches: 0, lastOn: null, weeksLeft: null }`.
- [ ] **Step 2: 실패 보기** - `node test/run.mjs 2>&1 | grep -E "PQ-0|46_"` → import 실패(모듈 없음).
- [ ] **Step 3: `nextSlot` 꺼내기 · `queueOrders` 구현** (위 알고리즘).
- [ ] **Step 4: 통과 보기** - `node test/run.mjs` → `OL-*`(43) 전부 그대로 통과, `PQ-01`~`PQ-07` 통과. `npx tsc --noEmit` 통과.
- [ ] **Step 5: 커밋** - `lib/order-plan.ts lib/production-queue.ts test/cases/46_production_queue.mjs test/run.mjs`

### Task 3: DB 로더 · 공용 읽기

**Files:**
- Modify: `lib/order-plan-db.ts` (로더 둘 추가)
- Create: `lib/purchase-forms-db.ts` (발주 탭의 폼 자료 읽기를 옮김), Modify: `app/(admin)/material/orders/page.tsx` (그것을 부름 - 화면 그대로)
- Create: `lib/production-db.ts` (현황의 «진행 중인 배치» · «마감 대기» 질의를 그대로 옮김), Modify: `app/(admin)/page.tsx` (그것을 부름 - 화면 그대로)

**Interfaces:**
- Consumes: Task 2 `queueOrders` · 타입, 기존 `loadCalendar`, `loadDmPlanInputs`, `orderMaterialCheck`, `virtualBatches`.
- Produces:
  - `loadProductionQueue(db: Db, cal: WorkCalendar, today: string): Promise<{ lines: QueueLine[]; result: QueueResult }>` - lines 는 `order_plan_lines()` + `sales_order.ship_by` · 판의 product_code(없으면 item_id) · 거래처. held 는 진행 중 지시(ISSUED · IN_PROCESS · CUT, 시작일 = 첫 기록일 없으면 발행일 KST, lineIds = `work_order_so_line` 의 떼지 않은 줄) + 지시 없는(또는 이은 지시가 취소된) batch_plan(start_on · start_min, lineIds = sales_order_line_id). timelines 는 `loadDmPlanInputs` 결과에서.
  - `queueVirtualBatches(lines: QueueLine[], result: QueueResult): VirtualBatch[]` - 줄마다 넣은 배치를 `virtualBatches(dm, itemId, …, 'OTHER')` 꼴로 (startOn 이 그 차례 날짜).
  - `loadPurchaseForms(db: Db): Promise<{ items: ItemOpt[]; suppliers: SupplierOpt[]; receiveItems: ReceiveItemOpt[]; receiveOrders: OrderOpt[]; today: string }>` - 발주 탭의 질의 그대로(타입은 각 폼 파일에서 type import).
  - `openBatches(db: Db, limit: number)` · `pendingDays(db: Db, limit: number)` - 현황 질의 그대로, 반환 타입도 현황의 것.
- [ ] **Step 1: 로더 · 읽기 함수 쓰고 두 화면을 그것으로 바꾼다** (현황 · 발주 탭의 SQL 은 글자 하나 바꾸지 않고 옮긴다).
- [ ] **Step 2: 운영 읽기 확인** - 스크래치 스크립트(읽기 전용 트랜잭션)로 `loadProductionQueue` 가 SD_261110-02 에 배치 4(20 · 20 · 20 · 9)와 finishOn · verdict 를 내는지, `orderMaterialCheck(db, queueVirtualBatches(...))` 가 PM-004 모자람 804 · SL-001 9.4 를 내는지 찍는다 (0182 노트 값).
- [ ] **Step 3: `npx tsc --noEmit` · `node test/run.mjs` 통과.**
- [ ] **Step 4: 커밋** - 다섯 파일.

### Task 4: 차림표 · 권한 · 출하 첫 주소

**Files:**
- Modify: `app/(admin)/sections.ts`, `lib/access.ts`, `app/(admin)/shipping/layout.tsx`

- [ ] **Step 1:** `PRODUCTION_NAV` · `MATERIAL_NAV` · `SHIPPING_NAV` 맨 앞에 `{ href: '/production/overview', label: '개요' }` · `{ href: '/material/overview', label: '개요' }` · `{ href: '/shipping', label: '개요' }`. 출하 주석의 «첫 화면은 넘기기만» 설명을 고친다.
- [ ] **Step 2:** `ACCESS_ROWS` 각 묶음 맨 앞에 `{ group: '생산', label: '개요', path: '/production/overview', marks: '●●-●●' }` · `{ group: '자재', label: '개요', path: '/material/overview', marks: '●●-XX' }` · `{ group: '출하', label: '개요', path: '/shipping', marks: '●●-X-' }`.
- [ ] **Step 3:** 출하 레이아웃은 `here === '/shipping'` 이면 판정을 화면에 맡긴다(문지기가 `/board` 로 보내지 않게).
- [ ] **Step 4:** 확인 - `/shipping` 화면(Task 7)이 `canOpen('/shipping')` 아니면 지금처럼 그 사람이 여는 첫 출하 탭으로 `redirect` 하고, 여는 탭이 없으면 `Denied`. 경영열람 → `/shipping/orders`.
- [ ] **Step 5:** 커밋은 Task 7 과 함께 (Task 4 만 올리면 `/shipping` 탭이 넘기기 화면을 가리킨다 - 레일이 개요 없이 개요 탭으로 감).

### Task 5: 자재 개요 `app/(admin)/material/overview/page.tsx`

**Interfaces:** Consumes `loadProductionQueue` · `queueVirtualBatches` · `orderMaterialCheck` · `loadPurchaseForms`, 폼 `NewOrder`(presetItem · presetQty · label) · `ReceiveForm`(presetPo · label), `v_reorder_alert`.

- [ ] **Step 1: 합치기 순수 함수** `mergeNeeds(short: StockRow[], alerts: { id: string; code: string; name: string; usage_uom: string; on_hand: string; on_order: string; min_stock: string; lead_days: number | null }[]): NeedLine[]` 를 `lib/material-overview.ts` 에, 시험 `PQ-08`(46 에 추가): 같은 품목이 둘 다면 줄 하나 · 이유 둘 · 모자람은 큰 쪽; 원료 두께 구간 줄은 구간마다 따로, 재고선 줄은 구간 없는 줄과만 합친다; 차례는 orderBy 이른 순, 없는 것 뒤; 원액(type SOLUTION)은 `solution: true`. `NeedLine = { itemId, code, name, type, uom, band, need, stock, onOrder, short, orderBy: string | null, leadDays, reasons: ('ORDER' | 'MIN')[], solution: boolean }`.
- [ ] **Step 2: 화면** - 설계의 그림 차례: 숫자 띠(발주 필요 · 입고 기다림 · 입고 지연 · 최근 7일 입고 · 기한 임박) → «발주가 필요한 자재»(판 머리 note «열린 수주 전부를 생산 차례대로 놓고 셉니다», 줄마다 [발주] = `NewOrder label="발주"` 또는 원액은 증감 · 원액 탭 링크 «원액 제조») → «입고 기다리는 발주»(ORDERED · 받은 양 < 발주량, 예정일 · 남은/지난 날, `ReceiveForm label="입고"`) → «최근 입고 (7일)»(원액 제조분 빼고). 빈 판은 내지 않고, 셋 다 비면 `Empty`. 머리 action = `NewOrder`(빈 창). 순수 열람자면 폼 없음. metadata `{ title: '자재 개요' }`, `nav={<SubNav items={MATERIAL_NAV} />}`, `blocksScreen(user, '/material/overview')`.
- [ ] **Step 3:** `npx tsc --noEmit` · `node test/run.mjs` 통과 → 커밋 (`lib/material-overview.ts`, 화면, 시험).

### Task 6: 생산 개요 `app/(admin)/production/overview/page.tsx`

**Interfaces:** Consumes `loadProductionQueue`, `openBatches` · `pendingDays`, `batch_plan` · 진행 중 지시(이번 주 · 다음 주).

- [ ] **Step 1: 화면** - 숫자 띠(진행 중 배치 → `/production?status=OPEN` · 계획 → `/production/plan` · 수주 남은(개) · 남은 배치 · 남은 주(가속 필요 하나라도 있으면 danger) · 마감 안 된 일차 → `/production?due=days`) → «수주별 생산 현황»(줄마다: 주문 · 거래처 · 형명 · 출고 마감과 남은 날, 주문 │ 출고 │ 완제품 재고 │ 지시 · 계획에 잡힘 │ 계획 없음, 남은 배치(장수 목록) · 주 1배치로 N주 · 마지막 회수 MM-DD · 여유 N일, 판정 줄: ok 는 판정 줄 없음 · tight «빠듯함: 첫 배치가 밀리면 마감을 넘깁니다» · late+accel «가속 필요: MM-DD 주부터 N주를 주 2배치로 돌리면 마지막 회수 MM-DD» · late 무 accel «주 2배치로도 N일 늦습니다» · heldLate «계획 X 가 마감 뒤 MM-DD 에 끝납니다 - 일정에서 당기십시오» · unknown 은 note · none «출고 마감일이 없습니다», [주문에서 계획] → `/production/plan`) → «이번 주 · 다음 주 일정» → «진행 중 배치» · «마감 대기». 머리 action = 일정 링크(`canOpen('/production/plan')` 일 때). metadata `{ title: '생산 개요' }`.
- [ ] **Step 2:** `npx tsc --noEmit` 통과 → 커밋.

### Task 7: 출하 개요 `app/(admin)/shipping/page.tsx` (넘기기 화면을 바꿈)

- [ ] **Step 1: 화면** - 못 열면 Task 4 Step 4 의 넘김. 숫자 띠(출고할 수주 · 마감 지남 · 멸균 보낼 로트 · 회수 기다림 · 지금 출고 가능 로트 · 계약 종료 임박) → «출고 마감 이른 수주»(so_status OPEN · PARTIAL, 남은 수량, 출고 마감 · 남은 날, [출고] = `/shipping/ship?c=<customer_id>&l=<line_id>` 줄마다) → «멸균 위탁»(PACKED · qty_available > 0 로트 · `steril_batch` shipped_at 있고 received_at 없는 묶음과 보낸 지 N일, 멸균 위탁 탭 링크) → «지금 출고할 수 있는 로트»(`lot_ship_left(id) > 0`, 걸린 주문 줄이 있으면 [출고]) → «계약 종료 임박»(`contract_until` 오늘+60 이내 · 지난 것, 수주 탭 링크). 빈 판은 내지 않음. metadata `{ title: '출하 개요' }`.
- [ ] **Step 2:** `npx tsc --noEmit` · `node test/run.mjs` 통과 → Task 4 의 세 파일과 함께 커밋.

### Task 8: 배포 확인

- [ ] **Step 1:** `git log origin/main..main` 에 남의 커밋이 있는지 보고(있으면 함께 나가도 되는지 그 커밋만 확인), `git push origin main`.
- [ ] **Step 2:** Vercel 커밋 상태 `gh api repos/<owner>/<repo>/commits/<sha>/status` (또는 Vercel 배포 목록)로 성공 확인. 실패면 빌드 로그를 읽고 고친다.
- [ ] **Step 3:** 운영 주소에서 세 개요가 500 없이 뜨는지 (로그인 쿠키가 없으면 Vercel 런타임 로그의 오류 유무로) 확인.
