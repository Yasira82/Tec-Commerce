# Commerce `/app` — what the page shows when its data does not load (design, no code)

**Status: [Draft] — design for review, rev. 15, 13 Dec 2026.** Rev. 15: the send-order rule never revives an ended session; *session ended* is final while the page is open (R17). Rev. 14: conflicting answers are ordered by when their requests were sent, not when the answers arrived, so an older answer never overrides newer evidence (R16). Rev. 13: a blocked generation governs whether a refresh may start, not what the session is shown to be; a 2xx sent after the block is evidence the session is usable (R15). Rev. 12: the notice's wording describes the tab's one session state now, and each entry's case says only why that action is unknown; the mixed `temporary` + 503 case is tested (R14). Rev. 11: an explicit order for the notice's wording across all four cases, with no «the rest» (R14). Rev. 10: consistency with R12 throughout — an unknown outcome is an entry in the *unknown outcomes* notice everywhere (§3.1, §4, §5); the toast is for success and proven rejection only; every unknown-outcome text names its action(s) (R13). Rev. 9: several mutations can be in flight at once, so every unknown outcome is kept and named in one notice, and none is dropped (R12). Rev. 8: a mutation whose 401 ends in a refused refresh still has an unknown outcome, and the *session ended* screen says so (R11); a heading in §3.1 no longer implies a 401 proves the mutation did not run. Rev. 7: a status code alone never proves a mutation was rejected; only a documented endpoint contract can, and none exists today, so every non-2xx answer outside the 401 path is *outcome unknown* (R9); §2 separates the mutation's toast from the affected list's state (R10). Rev. 6: every mutation failure that cannot be proven not to have run shows the *outcome unknown* message, not a failure message; §2 now agrees with §3.1; the list-reload rule is stated once for all cases (R8). Rev. 5: after a mutation's 401, a `temporary` refresh shows a neutral message too, since the action's outcome is unknown (R6); the review mutation is tested in the shared logic only, and its integration test waits for the route fix, because the route does not exist (R7). Rev. 4: the reload after a renewed mutation is defined and tested: it runs under the new session, and a failure shows its state instead of leaving old data as if confirmed. Rev. 3: the message after a renewed mutation no longer implies it did not run; Try again is one manual attempt, never several (R4); the review route stays a separate defect (R5). Rev. 2: the reviewer's notes on rev. 1 — a refresh's outcome is remembered per generation, so a late 401 cannot start one on its own (R1); mutations are never retried automatically (R2); the «no automatic redirect» guarantee is bounded to what this design covers (R3); a broken review route found and recorded (§6). Rev. 1: the reviewer's four notes on rev. 0. They cover: the single-flight's scope and result (§3.1); a refresh that rotated on the server but whose answer was lost (§3.2); the Sign in button's outcome for each case (§3.3); and tests that prove the session's state, not only the HTTP answers (§5). Nothing is built. It is written under the C-123
decision (KB #324, rev. 3.6: Option B, *apps hold no refresh token; the Hub stays the only renewer*). Under that
decision, Commerce is one of three **temporary** exceptions that still store a refresh token. Facts are
[Code Verified] on Tec-Commerce `main` `81833be` (13 Dec 2026), unless marked otherwise.

## 1. What the page does today

`src/app/app/page.tsx` loads three lists. Each has its own failure path:

| List | On 401 | On any other failure |
|---|---|---|
| Products (`/api/bff/commerce/products`) | calls the page's own `refreshToken()`, retries once, and on a second failure **does nothing** | `catch { /* silent */ }` |
| Orders (`/api/bff/commerce/orders`) | the same | the same |
| Seller orders (`…/orders?role=seller`) | **no handling**: it just does not set the list | the same |

**What the person sees** when a load fails: the list stays empty, and the tab's *empty* state is drawn.
`ProductsTab` says «No products yet», and `OrdersTab` says «No orders yet», with a button to shop. **A failure
reads as a fact about their shop.** That breaks No Silent Failure (C-123 decision §3) and the kernel's rule
against silent failure.

**A fourth problem, not raised before: two refreshes at once.** On load, products and orders are fetched at
the same time. With an expired session, both get a 401, and **both call `/api/auth/refresh` with the same
refresh token**. A refresh token is single-use: the first call rotates it, and the second is refused («Refresh
token already used»), with a 401 that means «refused». With #101's route, that second 401 is a refusal.
- **Today it is harmless by accident.** The page ignores the refresh's answer and retries anyway, and the retry
  carries whatever cookies the first refresh wrote.
- **Once the page acts on a refusal,** which is what this design adds (§3), the second 401 would end a session
  that the first refresh had just renewed.

**The page must never send two refreshes at once.** This design does not work without single-flight.

`refreshToken()` also returns `res.ok` only. It cannot tell a refusal (401) from a temporary failure (503), and
the page treats both alike.

## 2. The page's states — one per list

| State | When | What the person sees |
|---|---|---|
| **loading** | the request is in flight | the existing skeleton |
| **ready** | a 2xx answer with a list (the list may be empty) | the list, or the tab's empty state, which is now only ever drawn from a real empty list |
| **temporary failure** | network error, timeout, 5xx, 408, 429; a refresh that answered 503 | «Couldn't load your products. Try again.» with a **Try again** button. Nothing is cleared. The session is kept |
| **session ended** | a 401 that a refresh could not fix: the refresh answered 401, or there is no refresh path (see §3) | «Your session has ended.» with a **Sign in** button. The empty state is never drawn |

**Rules:**
- **The empty state is drawn only from a 2xx with an empty list.** Never from a failure.
- **One state for the whole page when the session has ended.** If any list reaches *session ended*, the page
  shows that once, not a message per tab.
- **Try again** repeats that list's request. It does not reload the page.
- **The mutations** (delete, review, status) — two things are kept apart (R10):
  - **the mutation's own result** is shown by a toast only when it is proven (success, or a rejection proven by
    a contract), and otherwise by an entry in the *unknown outcomes* notice (§3.1, R12); never by a list state.
    Which one depends on what the page can prove (§3.1, R8, R9);
  - **the affected list's state** may change afterwards, by the session and reload rules of §3.1: a reload
    that succeeds or fails shows its §2 state; after `temporary` the list shows *temporary failure*; after
    `refused` the page shows *session ended*.

## 3. A 401, step by step

### 3.1 One refresh, shared by the whole tab

- **The scope is one per tab, for Commerce's session.** A single shared refresh operation serves **every**
  request in the tab: the three lists and the mutations (delete, review, status), and any later caller. It
  lives outside any one component, so a remount cannot start a second one. The Hub's `refreshSession` works
  this way (Tec-App #334).
- **The result is one, and the same for everyone.** The operation settles once, as one of:
  - `renewed`: the refresh answered 2xx, with both tokens;
  - `refused`: the refresh answered 401;
  - `temporary`: anything else, including a network error or a timeout.

  Every request waiting on it receives that same result. **No waiter starts a refresh of its own.**
- **A refresh's outcome is remembered for its generation** (R1). The generation is the session the requests
  were sent under. After a refresh of generation *g* settles:
  - `renewed`: a new generation begins. A 401 on a request sent under *g* is stale, and is handled as below;
  - `refused`: generation *g* is ended. Any later 401 of *g*, early or late, means *session ended*, with no
    refresh;
  - `temporary`: generation *g* is **blocked**. A 401 of *g* that arrives later, after the shared operation has
    finished, **does not start a refresh**: it reports *temporary failure*. Only the person's **Try again**
    lifts the block, and it starts **one** new refresh for *g*, shared as above.

  **Try again, exactly** (R4):
  - one press is **one manual attempt**. It lifts the block once, and starts at most one shared refresh;
  - while that attempt is in flight, the button is disabled, and further presses or simultaneous events (two
    lists' Try again, a remount) **join the same attempt** instead of starting another;
  - the attempt ends with one result, which every request that joined it receives. If it ends `temporary`, the
    generation is blocked again, until the next press.

  So nothing ever starts a second refresh for the same generation on its own. A network error ends the
  operation as `temporary` for all its waiters.
- **A 401 that predates a renewal is stale, and does not refresh again.** Each request notes which refresh
  generation it was sent under. If its 401 comes back after a refresh that was `renewed` since it was sent,
  the cookies have already been replaced, so the request is **retried, not refreshed again**. Only a 401 on a
  request sent under the current generation can start a new refresh.
- **Retries of a list** (a read): at most one per request after `renewed`. A second 401 on the retry means
  *session ended*.
- **Mutations are never retried automatically** (R2). This covers delete, review and status. A mutation that
  gets a 401 waits for the shared refresh like any request, but it is **not sent again** by the page:
  - after `renewed`: an entry in the *unknown outcomes* notice, in the *session renewed* wording (§4), which does
    **not** say the action failed, since the page cannot prove it did not run. Then the affected list is
    reloaded once, so the current state is on screen. That reload:
    - is a **new** request, sent under the **new** generation, with the renewed session. It does not reuse the
      earlier request, nor any answer received before the renewal;
    - follows §2 like any load: on success the list is replaced; on failure it shows *temporary failure* or
      *session ended*, and the list shown before is **not** left on screen as if it were current;
  - after `refused` (R11): *session ended*, **and** the mutation's outcome stays unknown. A refused refresh
    proves the session is over; it does not prove the original 401 came before any side effect. So:
    - the page shows *session ended* as in §2, once for the page;
    - **on that same screen**, not in a toast that could vanish behind it, the *unknown outcomes* notice, in the
      *session ended* wording (§4), naming the action(s). It stays until the page leaves (a sign-in) or the
      person dismisses it;
    - no failure toast; the mutation is not sent again; no list is reloaded (there is no session to load with);
  - after `temporary` (R6): an entry in the *unknown outcomes* notice, in the *session not confirmed* wording
    (§4), and **not** the failure toast. The page cannot prove the mutation did not run, and it could not
    confirm the session either, so the action's outcome is **unknown**. The mutation is **not** sent again. No list is reloaded automatically: the generation is
    blocked (above), so the affected list shows *temporary failure* with **Try again**, and the person checks the
    state from there.

  **Why mutations are never retried automatically.** The gateway rejects an invalid token in
  `jwt-auth.ts` before it forwards anything to the service (tec-core-backend `main` `9f51b2b`), so a 401 from
  the gateway means the mutation did not run. But the page cannot prove that a given 401 came from that check,
  and not from a later layer. Commerce's mutation routes send no idempotency key. A repeat that the person
  chooses is visible to them; an automatic one is not. An automatic retry would need an idempotency contract in
  the BFF and the service first: a separate design.
  - A mutation that fails with a 5xx, a network error or a timeout is likewise never repeated. It may have run.

- **What the person sees, by what the page can prove** (R8). One rule for every mutation:

  | The mutation's answer | Proven? | User-visible result |
  |---|---|---|
  | 2xx | ran | the existing success toast |
  | an answer that the endpoint's **documented contract** lists as «rejected before any side effect» (R9) | rejected, did not run | the existing failure toast, with the reason when there is one |
  | any other 4xx (400, 403, 404, 409, 422, …) without such a contract | outcome unknown | an entry in the *unknown outcomes* notice, *outcome unknown* wording |
  | 401 → refresh `renewed` | session renewed, outcome unknown | an entry, *session renewed* wording |
  | 401 → refresh `temporary` | outcome unknown | an entry, *session not confirmed* wording (R6) |
  | 401 → refresh `refused` | session ended; outcome unknown | no toast; *session ended*, with the notice on that screen in the *session ended* wording (R11) |
  | 5xx, 408, 429, a network error, a timeout | outcome unknown | an entry, *outcome unknown* wording |

  The two toast rows are the only ones that use the toast. Every other row is an entry in the notice (R12).

  - **408 and 429 count as unknown**, for the same reason as a 401: the page cannot prove which layer answered,
    so it cannot prove the request was not forwarded.
  - **A status code alone proves nothing about side effects** (R9). A 4xx can come after a write, from any
    layer. A rejection is proven only by a contract **per endpoint and per answer**: a documented statement
    that this endpoint returns this answer before any side effect, backed by a test of the endpoint itself
    (not of the page) that shows no state changed.
  - **No such contract exists today** for delete, review or status. So in this design the page's list of proven
    rejections is **empty**, and every non-2xx answer outside the 401 path is *outcome unknown*. An entry is
    added only together with its contract and its endpoint test, a separate task (§6). The missing review
    route's 404 is no exception: it is *outcome unknown* too, and says nothing about the app's other routes.
  - **The failure toast is used only where a contract proves a rejection.** No unknown case says «failed».
  - In every unknown case, the mutation is sent **once** and never again by the page.

- **Several mutations at once** (R12).
  - **It is possible today.** The page has no guard that serialises mutations: `handleDelete`, `handleReview`
    and `handleStatusUpdate` each send their request directly, so a delete on one product and a status change
    on an order can be in flight together, and both can get a 401 that joins the same shared refresh. [Code
    Verified: `main` `81833be`, `page.tsx`.] This design does not add serialisation.
  - **The page's toast holds one message.** `showToast` replaces the current toast and clears it after 3.5 s
    [Code Verified: same file, `showToast`]. Two unknown outcomes sent to it would leave only the last one.
  - **So an unknown outcome never goes to that toast.** The page keeps one list of **unknown outcomes** per tab,
    next to the shared refresh, outside any component, so a remount does not lose it. Every mutation whose
    outcome is unknown, by any row of the table above, adds **one entry**: the action and its item (for
    example «delete product “Lamp”», «status of order #1042 → shipped»). Two actions on the same item are two
    entries. An entry is never merged, replaced or dropped by another.
  - **One notice shows every entry.** It stays until the person dismisses it, or the page leaves for a
    sign-in. With one entry it names that action; with more, it says «these actions» and lists each one.
    Its wording follows the case: *session renewed*, *outcome unknown*, *session not confirmed* or *session
    ended* (§4).
  - **Two different things, kept apart** (R14):
    - **the session state is one per tab, not per action.** It is *ended* (a refresh was `refused`), *not
      confirmed*, or *usable*, and every request in the tab shares it. Two questions are kept apart (R15):
      - **refresh eligibility**: may a 401 start a refresh on its own? A generation is *blocked* after
        `temporary`, and stays blocked until **Try again** (§3.1, R1). A block decides **only** this;
      - **session usability**: what the page shows the session to be. After `temporary` it is *not confirmed*.
        It becomes *usable* again on evidence: a **2xx on an authenticated request that was sent after the
        block began**. Such an answer shows that the session's current token was accepted after the failed
        refresh. A 2xx on a request sent **before** the block, even if it arrives after, is not evidence: it
        may predate the expiry.
      - **A 2xx does not lift the block.** A 401 still starts no refresh on its own while the block holds: it
        reports *temporary failure* for its own request. Lists already in *temporary failure* are not retried by
        the 2xx; **Try again** does that, as before;
      - **Conflicting answers are ordered by send, not by arrival** (R16). Every request gets a send number, one
        counter per tab, increasing as requests leave. The block records the counter when it begins. Usability
        is set by the answer with the **highest send number seen so far** after the block mark: a 2xx makes it
        *usable*, a 401 makes it *not confirmed*. An answer whose send number is **lower** than the one that set
        the current usability does not change it, however late it arrives, because a newer request has already
        said more about the token. Arrival order never decides. Each answer still sets its **own** request's
        state as before (a 401 is *temporary failure* for its list);
      - **Except after *session ended*** (R17). The send-order rule applies only while the session has not
        ended. Once a refresh is `refused` (for example the one **Try again** starts on a blocked generation),
        the session is *ended*, and that is final while the page is open: **no** answer that arrives later,
        including a 2xx on a request sent before the refusal, makes it *usable* or *not confirmed*. The session
        comes back only through the sign-in path (§3.3), which leaves the page. A late 2xx still settles its own
        request, but the page keeps showing *session ended*, and the *unknown outcomes* notice stays as it is;
    - **an entry's case says only why that action's outcome is unknown** (`renewed`, `temporary`, `refused`, or
      `unknown` for a 5xx, 408, 429, network error, timeout or uncontracted 4xx). It records what happened when
      that action ran, and is never rewritten.
  - **The wording = the tab's session state now, then the entries.** One wording, by this fixed order:
    1. *session ended* — the tab's session is ended;
    2. *session not confirmed* — the tab's session usability is *not confirmed*, whatever the entries' cases;
    3. *outcome unknown* — the tab's session is usable, and at least one entry is not a renewed one (a
       `temporary` entry counts as not renewed);
    4. *session renewed* — the tab's session is usable, and every entry is a renewed one.

    So, with a `temporary` entry and a 503 entry, the wording is *session not confirmed*: it describes the tab,
    and it is true for the 503 entry as well, since the session is not confirmed for any action now. The 503
    entry keeps its case.

    **Why *outcome unknown* comes before *session renewed*:** the chosen wording must be true for every listed
    entry. «We couldn't confirm whether these actions went through» is true of a renewed entry too; «Your session
    was renewed» says nothing true about an entry that failed with a 503, and would read as if the renewal
    explained it. So *session renewed* is used only when it is the case of every entry.
  - **The order picks the wording only.** Each entry keeps its own case: it is stored with it, never changed by
    the wording, never merged and never dropped. Every entry is still listed.
  - **The wording follows the tab's session state as it changes.** If **Try again** renews a blocked generation,
    the tab's session becomes usable, and the wording moves from *session not confirmed* to *outcome unknown* or
    *session renewed* by rule 3 or 4; the entries stay as they were. *session ended* does not change while the
    page is open: only a sign-in leaves it, and that leaves the page.
  - **On *session ended*,** this notice is the one on that screen (R11), and it lists every entry, including
    any added by a late 401 of the ended generation.
  - **The toast is kept for success and for a rejection proven by a contract only.** No unknown outcome uses it.

- **When the affected list is reloaded after a mutation** (R8). One rule: **once, automatically, only when the
  session is usable**; never otherwise.
  - **Reloaded once:** after a 2xx (as today); after `renewed` (above); and after a 5xx, 408, 429, a network
    error, a timeout or any other non-2xx without a rejection contract, since the session was not in doubt. The reload is a **new** request under the current
    generation, and follows §2: on success the list is replaced; on failure it shows *temporary failure* or
    *session ended*, and the list shown before is **not** left on screen as if it were current. If the reload
    itself gets a 401, it is a read, and follows §3.1 like any list.
  - **Not reloaded:** after `temporary` (the generation is blocked; the list shows *temporary failure* with
    **Try again**); after `refused` (*session ended*); after a rejection proven by a contract (nothing changed). None exists today.
  - **What the reload does not prove.** After a timeout, the server may still finish the action after the reload
    answered. The reloaded list shows what the server reported at that moment, not that the action did not run.
    That is why the notice asks the person to check before repeating, and why the page never repeats it.

### 3.2 The steps, while Commerce is a temporary exception

(It stores a refresh token, and #101's route is the path.)
1. A list gets a 401.
2. The page calls `/api/auth/refresh`, once, shared (single-flight).
3. The refresh answers **2xx**: retry the list once. If the retry still gets a 401, the state is *session ended*.
4. The refresh answers **401**: the state is *session ended*.
5. The refresh answers **503**, another 5xx, or a network error: the state is *temporary failure*, and the
   session is kept. That is C6.

**A refresh that rotated on the server, but whose answer never arrived.** auth-service may spend the old
refresh token, then the answer is lost: a gateway 5xx, or a timeout after the rotation. The browser still
holds the old token, which is now spent.
- **The page does not treat this as *session ended*.** It shows *temporary failure*, as step 5 says, and keeps
  the session.
- **The next refresh is the problem.** It would present the spent token, and auth-service would refuse it
  («already used»), which the page then reads as *session ended*. From the browser, the page cannot tell this
  apart from a real refusal.
- **That recovery belongs to the server contract, not to this page.** The rotation design's grace window
  (`REFRESH_GRACE_S`, 20 s: a replay within it gets back the pair already issued; tec-core-backend
  `REFRESH_ROTATION_DESIGN.md` §2.5) is the fix, and it is **not built**. Until it is, this case can end a
  session that should have lived. That is a known gap.
- **This design adds no recovery mechanism of its own.** Any change here waits for #101's contract and the
  rotation design to settle it.

**Once Commerce stops storing a refresh token** (C-123 B: the exception closed): there is no refresh step. A
401 on a list means *session ended*.

### 3.3 The Sign in button

It runs Commerce's own `selfSignIn(Date.now(), { force: true })`: Pi, then the app's own sign-in, then the 200
landing. That is the path that keeps the visit counted for Commerce (C-123 decision §3, the visit table).

**What the button does with each outcome.** `selfSignIn` returns one of the outcomes below. **None of them
sends the person to the Hub on its own.** The Hub is offered as a second button, which the person chooses.

| Outcome | What it means (Commerce `main`, `self-sign-in.ts`) | What the page does |
|---|---|---|
| `navigating` | the app's own sign-in succeeded; the landing is loading | nothing; the page is leaving |
| `has-session` | `/api/auth/me` names the person (the cookies are present) | the lists are retried once; if they still get a 401, *session ended* stays, offering only **Sign in through the Hub** (no reload, so no loop) |
| `foreign-session` | this tab's Pi session belongs to the Hub (ADR-007); Pi cannot sign in here | the message «Sign in through the Hub» and that button. No automatic redirect |
| `no-pi` | Pi did not sign the person in: no SDK, Pi did not answer, **or the person cancelled**. **Today's code cannot tell these apart** | «Pi did not sign you in.» with **Try again** and **Sign in through the Hub**. A cancel is respected: nothing happens until the person chooses |
| `refused` | Pi signed in, but Commerce's sign-in route refused the token | the same as `no-pi`, and the failure is logged |
| `already-tried` | not reachable here: the button forces the attempt | — |

- **Telling a cancel apart from a missing SDK** needs a change in `piVisitSignIn`. That is not part of this
  design: the table above treats all three alike, and safely.
- **This page is deliberately stricter than `SignInGate`.** `SignInGate`, the door, still sends any failed
  sign-in to the Hub automatically. The page does not do that. Aligning the door is a separate decision.
- **No loop through the button.** Every outcome of the button either leaves the page (`navigating`), or stops
  on a screen that waits for the person. The older guard is outside this claim (above).
- **What the guarantee covers** (R3). No outcome of the Sign in button, and no failure state in §2, sends the
  person to the Hub on its own. **That is the whole of the claim.** It does not cover the rest of the page.
  - **The page keeps an older guard** that can still redirect on its own: when the page loads,
    `if (!token && !isAuthenticated) window.location.href = ssoUrl()`. This design does not change it, and does
    not claim the page as a whole never redirects.
  - **How often it fires is not established here.** `SignInGate` wraps the page and shows its door when there is
    no session, which suggests the guard is rarely reached. That is an inference, not a test. Its review stays
    in §6.

## 4. Text

Arabic and English. Commerce's existing language setting (`prefs.language`) decides which. The final wording is
written at build time; the meaning is fixed here. Every *unknown outcomes* message names its action(s), in the
singular or the plural (R12). `{action}` is the action and its item, for example «delete product “Lamp”»;
`{list}` is every entry, each in that form. «…» repeats the rest of the singular sentence:

| Key | English | Arabic |
|---|---|---|
| temporary failure | Couldn't load this. Check your connection and try again. | تعذّر التحميل. تأكد من الاتصال وحاول مرة أخرى. |
| Try again | Try again | حاول مرة أخرى |
| session ended | Your session has ended. Sign in to continue. | انتهت جلستك. سجّل الدخول للمتابعة. |
| Sign in | Sign in with Pi | سجّل الدخول بـ Pi |
| Pi did not sign in | Pi did not sign you in. | لم يُكمل Pi تسجيل دخولك. |
| notice: outcome unknown (5xx, 408, 429, network error, timeout, a 4xx without a contract) | We couldn't confirm whether this action went through: {action}. Check the current state before trying again. — with several: We couldn't confirm whether these actions went through: {list}. … | لم نتمكّن من التأكد هل تمّت هذه العملية أم لا: {action}. تحقّق من الحالة الحالية قبل إعادة المحاولة. — مع أكثر من عملية: لم نتمكّن من التأكد هل تمّت هذه العمليات أم لا: {list}. … |
| notice: session ended (refresh `refused`; shown on the *session ended* screen) | Your session ended, so we can't tell whether this action went through: {action}. After you sign in, check the current state before trying again. — with several: … whether these actions went through: {list}. | انتهت جلستك، لذلك لا نعرف هل تمّت هذه العملية أم لا: {action}. بعد تسجيل الدخول، تحقّق من الحالة الحالية قبل إعادة المحاولة. — مع أكثر من عملية: … هل تمّت هذه العمليات أم لا: {list}. |
| notice: session not confirmed (refresh `temporary`) | We couldn't confirm your session, so we can't tell whether this action went through: {action}. Check the current state before trying again. — with several: … whether these actions went through: {list}. … | تعذّر تأكيد جلستك، لذلك لا نعرف هل تمّت هذه العملية أم لا: {action}. تحقّق من الحالة الحالية قبل إعادة المحاولة. — مع أكثر من عملية: … هل تمّت هذه العمليات أم لا: {list}. … |
| notice: session renewed (refresh `renewed`) | Your session was renewed. Check the current state of this action: {action}, then try it again if needed. — with several: … of these actions: {list}, then try them again if needed. | تم تجديد جلستك. تحقّق من الحالة الحالية لهذه العملية: {action}، ثم أعد المحاولة إذا لزم الأمر. — مع أكثر من عملية: … لهذه العمليات: {list}، ثم أعد المحاولة إذا لزم الأمر. |
| Sign in through the Hub | Sign in through the Hub | سجّل الدخول من الـ Hub |

## 5. How it is proven

**Unit tests** (the page's load and refresh logic, with `fetch` stubbed). For each list:
- 2xx with a list → *ready*;
- 2xx with an empty list → the empty state;
- 503, network error, 500, 429 → *temporary failure*, never the empty state, no cookie cleared;
- 401 → refresh 2xx → retry 2xx → *ready*;
- 401 → refresh 2xx → retry 401 → *session ended*;
- 401 → refresh 401 → *session ended*;
- 401 → refresh 503 → *temporary failure*, session kept.

**The race and the shared operation:**
- products, orders, seller orders and a mutation all get a 401 together → **exactly one** call to
  `/api/auth/refresh`, and every waiter gets the same result;
- with a refresh that fails with a network error → every waiter gets `temporary`, and no second refresh starts
  until **Try again**;
- a stale 401 (sent before a refresh that was `renewed`) → a retry, with no second refresh;
- a remount while a refresh is in flight → no second refresh;
- **R1:** a refresh ends `temporary`; then a 401 of the same generation arrives late, after the shared operation
  finished → **no refresh starts**, and the state is *temporary failure*. Then **Try again** → exactly one
  refresh;
- **R1:** a refresh ends `refused` → a late 401 of the same generation → *session ended*, with no refresh;
- **R4:** with the generation blocked, three presses of Try again and a remount in the same moment →
  **exactly one** refresh; every joined request gets its result; the button is disabled while it runs;
- **R2,** for each of delete, review and status (for review, see R7 below):
  - a 401 → the shared refresh → `renewed` → **the mutation is sent exactly once in total** (the stand-in
    counts it); an entry for it is added to the *unknown outcomes* notice, in the *session renewed* wording; no
    toast is used; the affected list is reloaded once;
  - **the reload carries the new session:** the stand-in sees the **renewed** access token on it, and no request
    or answer from the earlier generation is reused;
  - **a reload that fails shows its state:** with the reload answered 503 (and, separately, 401 → refresh
    `refused`), the list shows *temporary failure* (and *session ended*). The old list is not shown as current;
  - **R6:** a 401 → the shared refresh → `temporary` → the mutation is sent **exactly once** in total; an entry
    naming it is added to the notice, in the *session not confirmed* wording; **no** toast appears (neither the
    failure toast nor any other); no list reload is sent; the affected list
    shows *temporary failure*;
  - **R8:** a 500, a 503, a 408, a 429, a network error, and a timeout, each separately → the mutation is sent
    **exactly once** in total (the stand-in counts it); an entry naming it is added to the notice, in the
    *outcome unknown* wording; **no** toast appears; the affected list is reloaded **once**, as a new request; a reload answered 503 shows
    *temporary failure*, and the old list is not shown as current;
  - **R11:** a 401 → the shared refresh → `refused` → the mutation is sent **exactly once** in total; *session
    ended* is shown once for the page, **with** the *outcome unknown, session ended* notice on the same screen;
    no failure toast; **no** list reload is sent; the notice is still there after a remount of the lists;
  - **R12:** a delete on product A and a status change on order B, sent together, both get a 401 and join
    **one** refresh, which ends `refused` → **exactly one** refresh; each mutation sent **exactly once**; *session
    ended* shown once, with one notice that lists **both** actions; no list reload; both entries still there
    after a remount;
  - **R12:** the same two with the refresh `renewed`, then with it `temporary`, and two 5xx answers 100 ms apart →
    the notice lists both entries in every case; the second never replaces the first; the 3.5 s toast is not
    used for either;
  - **R13, the texts:** for each wording in §4, one entry → the text names that action and its item; three
    entries → the plural text lists all three; in Arabic and in English;
  - **R13, the toast:** a 2xx → the success toast and no notice entry;
  - **R14, the mixed case:** one `temporary` entry and one 503 entry, together → the *session not confirmed*
    wording; **both** entries listed; the stored record shows `temporary` and `unknown`, unchanged; then **Try
    again** → `renewed` → the tab's session is usable → the *outcome unknown* wording (the 503 entry is not a
    renewed one); both entries still listed, their cases unchanged; and with a `temporary` entry and a `renewed`
    entry, after the same Try again → *outcome unknown* (the `temporary` entry is not a renewed one);
  - **R15, evidence after the block:** a refresh ends `temporary` (a `temporary` entry is added) → *session not
    confirmed*; then a list request **sent after** the block returns 2xx → usability *usable* → the *outcome
    unknown* wording; the entry's case is still `temporary`; **no** refresh starts; the block stays: a 401 on a
    request **sent after** that 2xx's request starts no refresh, reports *temporary failure*, and sets the wording back to *session not confirmed*;
  - **R16, an older 401 arrives last:** blocked; request B sent (send #2), then request A sent (#3); A's 2xx
    arrives → *usable*; B's 401 arrives after it → usability stays *usable* (#2 < #3), the wording stays
    *outcome unknown*; B's list shows *temporary failure*; **no** refresh starts;
  - **R16, a newer 401 arrives last:** blocked; A sent (#2), then B sent (#3); A's 2xx arrives → *usable*; B's
    401 arrives → *not confirmed* (#3 > #2), the wording back to *session not confirmed*; **no** refresh starts;
  - **R16, arrival order reversed:** the same two cases with the answers arriving in the opposite order → the
    same final usability in each case as above; in all four runs, exactly zero refreshes while the block holds;
  - **R17, no revival:** blocked; request A sent; **Try again** → the refresh is `refused` → *session ended*,
    with the notice; then A's 2xx arrives (A's send number is the highest seen) → the session stays *ended*;
    the wording stays *session ended*; the notice still lists every entry and is not hidden; **no** refresh
    starts; no list is reloaded;
  - **R15, not evidence:** a request **sent before** the block whose 2xx arrives after it → usability stays *not
    confirmed*, the wording stays *session not confirmed*;
  - **R14:** one `renewed` entry and one *outcome unknown* entry (a 503), together → the *outcome unknown*
    wording; **both** entries listed; each keeps its own case (the stored record shows `renewed` and `unknown`);
    then a `refused` entry joins → the *session ended* wording, all three listed; two `renewed` entries only →
    the *session renewed* wording;
  - **R12:** two entries of different cases (one `temporary`, one `refused`) → the *session ended* wording, and
    both entries listed; a late 401 of the ended generation adds its entry to the same notice;
  - **R9:** with today's empty list of proven rejections, a 400, 403, 404, 409 and 422, each separately → sent
    once; an entry naming it is added to the notice, in the *outcome unknown* wording; **no** toast appears; the
    list is reloaded once;
  - **R9, the mechanism:** with a test-only contract entry (one endpoint, one answer) → that answer shows the
    failure toast, no notice entry and no reload; the same status on **another** endpoint stays *outcome
    unknown*, an entry in the notice. This tests the
    page's rule only. **It does not prove any real endpoint's behaviour**: that proof is the endpoint test that
    must come with each real contract entry (§6).
- **R7, the review mutation.** Its route does not exist today (§6), so these tests prove **only the shared
  coordination logic** for review: the page's review call is stubbed at the target the page sends to, and the
  tests check the single-flight, the count of sends, the notice entries and the toasts. **They do not test a real review route,
  and nothing here claims one exists.** Review's integration test (below) waits for the route fix (R5); delete
  and status have theirs in this design.

**The session's state, not only the HTTP answers.** These are proven by an integration test, against the real
Next routes (`/api/auth/refresh`, the BFF routes) and a gateway stand-in that, like auth-service, accepts each
refresh token once and records every token presented to it:
- after `401 → refresh 2xx`, the response sets the rotated `tec_access_token` and `tec_refresh_token`;
- the retried list request carries the **new** access token;
- **the old refresh token is never presented again.** The stand-in's record shows each refresh token used once;
- a retry that fails does not clear valid cookies: no `Set-Cookie` that expires them, and no call to
  `/api/auth/logout`. The same holds after a failed **mutation** (delete and status; review only after the R5
  fix, see R7);
- a page-level failure never clears the session. Only the logout route does.

#101's existing full-cycle tests already cover the route half of this (19 tests); this adds the page half.

**Negative control:** each test fails against today's page.

**Seller orders:** the same cases.

**The C-123 acceptance tests** that apply, in Pi Browser:
- No Silent Failure on this page;
- a sign-in again after an expiry, through the Sign in button, **counted for Commerce**: a Pi sign-in in this
  app and an arrival;
- no sign-in loop.

## 6. Not in this design

- **Removing Commerce's refresh token** (closing the exception). That is a C-123 step of its own, with its two
  conditions.
- **The page's `ssoUrl()` redirect** when there is no token in JS. That is its own review: under C-123 it
  credits the visit to the Hub.
- **Revoke on logout,** and **the 7-day access token** (C-123 §4).
- **The `tec_user` id after an account move** (#101 records it).
- **The grace window for a lost refresh answer** (§3.2): auth-service, the rotation design. Not built.
- **An idempotency contract for mutations** (§3.1, R2), which would be needed before any automatic retry.
- **Rejection contracts for mutations** (§3.1, R9): per endpoint, which answers come before any side effect,
  each with a test of the endpoint itself. Until one exists, its answers are *outcome unknown*.
- **A broken route, found while writing rev. 2.** The page submits a review to
  `/api/bff/commerce/orders/{id}/review`, but no route exists at that path (only `products/[id]/review` and
  `orders/[id]/{cancel,status}`). [Code Verified: `main` `81833be`, `page.tsx` `handleReview`.] A review from
  the Orders tab therefore gets a 404 today. `handleReview` shows a toast only when the answer is ok, or when
  `fetch` throws, so on a 404 **the person sees nothing at all**: the review is lost without a word. It is a
  defect of its own, and a silent failure too.
  - **Its fix is a separate task** (R5): add the route or correct the page's target, and show a visible
    message for **every** unsuccessful answer, not only a thrown error.
  - That fix is not in this document's PR, nor in this design's implementation.
  - **Recording it here does not fix it.** It is not part of this design.
- **`SignInGate`'s automatic Hub fallback** (§3.3): a separate decision.
- **Assets and Ecommerce,** which have their own pages. This design can be reused there after its review.
