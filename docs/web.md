# Web and mobile app

`apps/web` is the graphical front-end of Picciuli: a web application that can
also be **installed** on a computer or a phone (a Progressive Web App). It
talks only to the
[API server](api-server.md), so every device sees the same data.

## Using it

Open the front-end address (in production `https://app.picciuli.party`), then
**Sign in** or **Create an account**. With native login enabled, sign-in,
registration, email verification, password recovery and authenticator codes
stay in Picciuli. Zitadel still stores identities, checks passwords and issues
tokens; Picciuli's confidential backend forwards credentials over HTTPS without
storing them. Existing accounts and their books are unchanged.

Registration requires email verification before the first sign-in. **Forgot
password?** sends a link back to Picciuli; opening an email link does not consume
its code until you submit the form. Required password changes and authenticator
setup are also handled in the app. Accounts requiring unsupported security keys
or SMS/email second factors are rejected rather than silently skipping MFA.

To install it:

- **Android (Chrome, Edge):** menu → *Install app* (or *Add to home screen*).
- **iPhone and iPad (Safari):** Share → *Add to Home Screen*.
- **Windows, macOS, Linux (Chrome, Edge):** the install icon in the address
  bar, or the account menu (top right) → *Install the app*.

The installed app opens in its own window, stays signed in (the login is
renewed silently, for up to 30 days, or 14 days without use) and updates
itself: when a new version is deployed, a banner offers to reload. It starts
without a network, but data is only read and written online; a banner says
when you are offline.

## Screens

On wide screens the tabs at the top switch screens; on phones the bar at the
bottom shows Overview, Accounts, Budgets and Investments, and **More** has the
rest (Categories, Periods, Reports, Recurring, Settings). Every list row opens when clicked; its **⋯** menu has the other actions.
A category, period or budget opens its transactions with their total and what
is left of the budget (`e` or **⋯ › Edit** edits it); a transaction there opens
in the editor.
Every transaction list except the Overview's (an account's register and the
category, period and budget dialogs) has a **Search transactions** box and
**Previous** / **Next** buttons, with 25 transactions per page. Search matches
words in descriptions, notes, accounts, categories, dates and amounts across
the whole list, not just the current page; clear it to see all transactions
again. Changing the account resets the search and page. In the
category, period and budget dialogs, the transaction count and **Total** cover
every page and narrow to the search results. Budget remaining, calendar figures
and the register's running balances always refer to the original full data,
regardless of search or page.
Accounts and categories are reordered by dragging the **⠿** handle at the
start of their row, with the mouse or a finger; a subcategory moves only among
the subcategories of the same parent, and a category takes its subcategories
along.

| Screen | What you can do |
|--------|-----------------|
| Overview | Month calendar with each day's net flow (`↔` = only transfers, `↻` = a recurring transaction due) and the selected period as a band; double-click a day to record a new transaction on it. The *Recurring* card lists the bills waiting for confirmation (**Confirm** opens them prefilled to adjust the amount or day, **Skip** passes this one), the recurring transactions that could not be added and why, and what is due in the next 14 days. The day's transactions, all on one list (`↻` marks those recorded by a recurring transaction; **⋯ › Make recurring…** repeats one), and the period's categories against their budgets; a category's report button opens Reports on that period and category (with its subcategories) for the whole portfolio, and the *Uncategorized* row's on the splits without a category. Below them, *Budgets* totals the budgets and *Unbudgeted* the spending no budget covers (a budget covers its category and, for a top-level one, its subcategories), adding up whole categories like the period's expenses do: each category with a negative net flow, and the uncategorized splits as one. On a phone the table folds away the *Budget* and *Left* columns, keeping the category, the actual and the report buttons. Swipe the calendar to change month on a phone. |
| Accounts | Accounts with balance, market value, progress (for an account in debt, toward zero from the lowest point of the debt) and the ETA: the month a debt should reach zero at the account's average monthly flow over the last 3 complete months (fewer for a newer account); for a debt with terms, the month it is paid off at the minimum payment, with interest. **Savings goals** opens the Goals screen. Create, edit, close or reopen, reorder (drag the handle) and delete. A card, loan or mortgage is entered as **how much you owe** (a positive amount) and can **track the interest rate and the payments**: the rate, the monthly payment (or a card's minimum percentage and floor, statement day and credit limit), the due day, the account paying it and the interest category (a new one named after the debt is suggested; pick a shared one to collect all interest together). A loan or mortgage can also list **fixed charges** included in every payment, such as an insurance premium or a fee, each with its amount and expense category: they are paid after the interest and do not reduce the debt. A card can propose its interest charge and its minimum payment for you to confirm. A row opens the **register** with running balances. |
| Categories | The two-level tree, with subcategories folded: clicking a top-level category (or `enter` on it) shows or hides its subcategories (**▸** / **▾**). Create, edit, reorder (drag the handle), delete (moving the transactions of a category in use). A subcategory, or a top-level category without any, shows the category's transactions when clicked; **⋯ › Transactions** does it for a top-level category with subcategories (including them). With them come their total and what is left of its budget in the period covering today. |
| Periods | Create, edit and delete periods. A row shows the transactions dated in the period, their net total and what is left of all its budgets. |
| Budgets | Budgets of a period with their progress; copy them from another period. A row shows the transactions of the budget's category (and subcategories, for a top-level one) in the period, their total and what is left. |
| Investments | Holdings at market value, securities and their latest prices; find a security online, buy, sell (with a preview of the cost basis and gain), enter prices, refresh prices, download the price history, live prices. |
| Reports | Choose categories (a top-level category includes its subcategories; tick a subcategory too to show it apart, so the category keeps only the rest) and either a period or a range of days typed or picked by hand. **All** ticks every top-level category, the uncategorized splits and the transfers. *Uncategorized*, set apart below the categories since it is not one, reports the splits without a category. The period or days stay at the top; the accounts and categories below them can be hidden (a summary of what is ticked shows instead). `←` and `→` move to the previous or next period, or shift the days by as many days as they span (3–8 January becomes 28 December – 2 January or 9–14 January). Lists the splits booked in those categories in that stretch of time, searchable and paged, with their total; a pie chart and legend show each category's total and share (expenses and income are sized by their amount), and hovering or tapping a slice shows its total at once. With no accounts ticked the report covers the whole portfolio, so transfers between accounts cancel out. Tick some accounts to see only their cash flow: only transactions touching them count, and only for the ticked accounts' share (an expense paid partly from another account counts only for the part paid from the ticked ones), moves between them cancel out, and money moved to or from any other account (say, the principal of a loan payment) can be ticked under *Transfers with*, signed as seen from the ticked accounts. A split opens its transaction in the editor. **History** (at the top of Reports) charts the last 6, 12, 24 or 60 months, or periods (each runs until its last day or today; overlapping periods each count in full), one point per month or period, the one still running counting up to today: **net worth** with assets and debts (investments at market value, using the prices and exchange rates known on each point's last day, at cost when there are none), **income and expenses** with what is left over, **spending by category** (a top-level category includes its subcategories; the five biggest are ticked, tick others to compare, and an income category shows below zero), **debts** with what is owed on each liability going down, and **savings**, the savings accounts and investments going up. Each chart sums up the latest value and its change over the span; hover or tap a point for its amounts. `←` and `→` (or **‹** and **›**) move back or forward by the whole span. |
| Settings | Currency, decimal digits, currency code, cost method and providers; **Monthly periods**: the day each period starts on (for example your payday, or *Off* to create periods by hand) and whether a weekend start moves to the Friday before; saving offers to align your existing periods, listing every change first; export your data as a SQLite file (it opens with the Picciuli library); import a SQLite file, such as a previous export, choosing to **merge** it with your data or to **replace** your data; delete all your data, sign out. |
| Recurring | Salary, rent, subscriptions, loan payments, savings: any expense, income, transfer or split, repeated every *n* days, weeks, months or years (optionally on the last day of the month), until a date, a number of times or forever. Each one is either **added automatically** or **waits for you to confirm it** (for bills whose amount changes). A transfer into a loan with terms is a **loan payment**, split into principal, interest and fixed charges each time. Edit, record the next one now, skip it, pause or resume, delete (its transactions are kept). *Needs attention* marks one that could not be added (hover for the reason). A card's proposed interest charges and minimum payments show here too; editing one opens the card's terms. |
| Debts | At the top, what the debts add up to (owed, minimum payments a month, interest until paid off at them) and **Leave out debts below … % a year**: typing a rate ticks each card's **In the plan** checkbox from it (checked = rate at or above the threshold), the unchecked debts — such as a cheap mortgage — are dimmed and stay out of the totals and the payoff plan (they are named below the field), and ticking the boxes by hand overrides the threshold. A card for each debt with terms, highest rate first: what you owe, the rate, the minimum or monthly payment, the next due day, when it is paid off at that payment and the interest (and a loan's fixed charges) until then, how much of a card's credit is used, and the card's next proposed interest charge and minimum payment (**Confirm** records them: change the amount if your statement says otherwise, and choose the account paying a minimum payment). **+ Loan payment** (`p`) records a payment into a loan, split into principal, interest and fixed charges, optionally repeated every month. The **payoff plan** pays the debt with the highest interest rate first (the avalanche method, the least interest overall): debt-free date, interest and total paid, a table of the payoff order with each debt's rate, balance, interest and payoff month, and a chart of what is owed over time. Change the extra payment every month with the slider, add one-off payments, and choose what happens to the payment of a paid-off debt (roll it into the next one, free it up, or split it), each with its pros and cons. The checkbox selection, the minimum rate and the one-off payments are saved in the book and recalled on any device; the values remembered on the device by older versions are brought over once (past one-off payments are dropped). |
| Goals | Savings goals grouped by account (`0`): an emergency fund, a holiday and a car can share one savings account. Each card shows the saved amount against the target with a progress bar, the priority (high goals first), what remains, the target date and how much to set aside **every month** to be on time (counting this month and the target month); a goal without a date asks for one, and a goal past its date shows what is still missing. The saved amount is set by hand (**Edit**): it does not move money, and deposits or withdrawals do not change it. Above the cards, each account shows its balance, the money assigned to goals and what is unassigned, and a warning when its goals claim more than its balance. **+ New goal** (`n`) needs a checking, savings, cash or other asset account; deleting a goal keeps the money in the account. |

**Recurring transactions and monthly periods** are brought up to date when the
app starts, and again when it comes back to the foreground on a new day, using
your device's date: every due automatic transaction is added on its own date
(even after weeks away), the current monthly period is created with the budgets
of the previous one, and a message says what was done.

**Importing.** *Merge* reuses accounts, categories, securities and periods that
have the same name (securities also by ISIN, periods by their days) and skips
transactions and recurring transactions identical to ones you already have, so importing the same file
twice adds nothing; your settings are kept and the file must use the same
currency and decimal digits (unless your book is still empty). Savings goals
identical to yours are skipped; a goal with the same name but different values
in the same account stops the import, so yours is never overwritten. *Replace*
deletes all your data first and adopts the file's settings. Either way the
import is all-or-nothing, and the file must follow the same rules as data
entered by hand (for example balanced transactions), otherwise nothing is
imported. Files from an older Picciuli version must be opened once with an
up-to-date Picciuli library (`Book.open`) before they can be imported.

The transaction form has four kinds: **Expense**,
**Income**, **Transfer** and **Split**. In the split editor a live line shows
both totals, and the form refuses to save until they match. Editing a purchase
or sale of shares opens the **Buy shares** / **Sell shares** form instead, so
the quantity, cost or proceeds, paying or receiving account, fee, tax and
category can all be changed; saving rebuilds the transaction as a new trade
would (a sale's cost basis is computed again, ignoring the sale itself). A
trade whose splits were changed by hand opens in the split editor with its
quantities kept as they are.

Dates can be typed as `2025-02-03`, `3/2/2025`, `3/2`, `3`, `today`, `+7` or
`-30`, or picked with the calendar button. Amounts accept both `1,234.50` and
`1.234,50`; a single comma is a decimal separator (`12,50`).

## Keyboard

Keyboard shortcuts work on wide screens; press `?` for the full
list and `ctrl+k` for the command palette.

| Key | Action |
|-----|--------|
| `1` … `9`, `s` | Switch screen, settings |
| `n` / `e` / `d` | New / edit / delete the selected item |
| `shift+↑ ↓` | Move the selected account or category up / down |
| `alt+↑ ↓`; `space`, `↑ ↓`, `space` | On a focused **⠿** handle: move the row one step; or pick it up, choose its place and drop it (`esc` cancels) |
| `← → ↑ ↓`, `pgup` `pgdn`, `t`, `g` | Calendar: day, week, month, today, go to a date |
| `[` `]`, `p` | Previous / next period covering the day, start a period |
| `f`, `b`, `x`, `p`, `r`, `h`, `l` | Investments: find, buy, sell, price, refresh, history, live prices |
| `ctrl+s`, `esc` | Save / close a form |

## Development

```bash
cd apps/web
npm ci
npm run dev          # http://localhost:5173, against the production API and login
npm test             # unit and component tests (Vitest)
npm run lint && npm run typecheck
npm run build        # production files in dist/, without source maps
npm run build:desktop  # the same app for the desktop package (no login, no service worker)
npm run api-types    # regenerate src/api/schema.d.ts after changing the API
```

Production builds do not publish source maps. To debug a local production
build, run `PICCIULI_SOURCEMAP=true npm run build`; never deploy that output.
`deepmerge`, a build-time dependency of the service-worker generator, has no
upstream fix for GHSA-gcqx-w48m-w2h4, so `vendor/deepmerge` holds a patched
copy that `package.json` substitutes through `overrides`. Drop it when
`workbox-build` no longer needs a vulnerable version.

`npm run dev` reads `.env.development`: it signs in through the Zitadel
application *Picciuli front-end (development)* (redirect URI
`http://localhost:5173/callback`) and reaches the API through the Vite proxy,
so the API does not need to allow the local origin. Set `PICCIULI_API_PROXY`
to use another API, or override any value in `.env.development.local`.

The code is organized as follows:

```
src/api/         typed client (openapi-fetch) and TanStack Query hooks;
                 schema.d.ts is generated from apps/api/openapi.json
src/auth/        native identity screens and OpenID Connect with PKCE
                 (oidc-client-ts); server operations are in picciuli_api/login.py
src/lib/         logic without components:
                 money.ts, dates.ts, calendar.ts, forms.ts, format.ts
src/components/  calendar, dialogs, form fields, menus
src/forms/       transaction, recurring transaction, account, period and investment forms
src/screens/     one module per screen; History.tsx draws the Reports history
                 charts with Recharts, loaded only when that tab opens
src/app/         shell, routes, keyboard help, command palette, live prices
```

Amounts stay integers in minor units and quantities and prices stay decimal
strings, exactly as in the API, so no floating-point rounding ever happens.

### Token storage

The app is an OpenID Connect public client (Authorization Code with PKCE). It
keeps the access, ID and refresh tokens in `localStorage`, so an installed app
stays signed in between launches. Any script running in the page, through an
XSS bug or a malicious browser extension, could read them; a strict
Content-Security-Policy (`script-src 'self'`) and React's escaping are the
first line of defence, and the following limits bound what a stolen token is
worth:

- Access tokens (JWT) live one hour.
- Refresh tokens rotate on every use: a used one is rejected. They expire after
  14 days without use and 30 days after sign-in, whatever happens.
- Renewal happens on demand, one tab at a time (Web Locks), so tabs never
  present the same single-use refresh token twice.
- Sign-out revokes the access and refresh tokens at Zitadel and deletes them
  locally (native sign-out deletes them even when revocation fails). Tabs follow
  sign-in and sign-out in other tabs through `storage` events.

If a refresh token is stolen and used first, the attacker can keep renewing it
until the absolute expiry, and the legitimate app is signed out at its next
renewal. Sign-out on that device does not revoke the attacker's rotated token:
an administrator removes the user's sessions and tokens in the Zitadel console.

Alternatives considered:

- **Access token in memory, refresh token in `sessionStorage`.** An installed
  PWA loses `sessionStorage` when its window closes, so every launch would
  need a silent authorization through the identity provider. With native
  login that would need an iframe flow through `/login`, and every page would
  still be able to read the refresh token while the app is open, so the gain
  is small and the cost to users is a sign-in on most launches.
- **Backend-for-frontend with an HttpOnly cookie** (the native login already
  sets `__Host-picciuli-session` on the API). This keeps every token away from
  JavaScript and is the strongest option, but the API would have to hold the
  OIDC tokens server-side, proxy or authenticate every request by cookie,
  and add CSRF protection. It is the next step if the threat model changes.

## Deployment

The production image (`apps/web/Dockerfile`) contains only static files served
by Caddy. Its settings come from environment variables and reach the browser
as `/config.json`, so the same image works for every installation:

| Variable                   | Meaning                                     |
|----------------------------|---------------------------------------------|
| `PICCIULI_API_URL`         | API address, e.g. `https://api.example.com` |
| `PICCIULI_OIDC_ISSUER`     | Zitadel address                             |
| `PICCIULI_OIDC_CLIENT_ID`  | client id of the front-end application      |
| `PICCIULI_OIDC_PROJECT_ID` | Zitadel project id (the API's audience)     |
| `PICCIULI_NATIVE_LOGIN`   | `true` after the native backend and Zitadel application are configured; defaults to `false` |

The [deployment guide](deployment.md) explains how it is wired into the stack.

### Enabling native login

Roll out the images before switching the application's login URL. Hosted login
remains available for the Zitadel console and Swagger UI; do **not** replace
the instance-wide login URL.

1. Provision an `IAM_LOGIN_CLIENT` service-account PAT. The existing deployment's
   login-client PAT can be used; do not give the web application an administrator
   PAT. Install a copy as `/opt/picciuli/secrets/login-client.pat`, with directory
   mode `700`, file mode `400`, and owner `10001:10001` (the API container user).
   Neither this PAT nor the encryption key belongs in browser configuration.
2. Set the following in the server's `.env`:

   ```ini
   LOGIN_ORIGIN=https://app.example.com
   LOGIN_ORG_ID=<Zitadel organization resource ID, not project ID>
   PICCIULI_LOGIN_COOKIE_SECRET=<at least 32 random characters>
   NATIVE_LOGIN=true
   ```

   `WEB_CLIENT_ID` must identify the web application's OIDC client. Generate the
   independent cookie key with `openssl rand -base64 48`. Rotating it expires
   in-progress login flows and the native logout cookies.
3. Recreate the API/web containers and reload Caddy with the new stack
   definition. `/api/auth/*` must be proxied from the **web origin** to the API;
   the provided Caddy configuration does this. These are private browser
   endpoints, not part of the versioned book API or its generated OpenAPI client.
4. In **the web application's** Zitadel OIDC configuration, select Login V2 and
   set its custom base URI to `https://app.example.com/`. Zitadel appends
   `login?authRequest=...`, so do not append `/login` to the base URI. Keep
   authorization code, PKCE, refresh tokens and the existing `/callback` URI.
   The equivalent configuration is
   `loginVersion: { loginV2: { baseUri: "https://app.example.com/" } }`.

   The supplied stack initially **requires Login V2 instance-wide**. In Zitadel
   4.16 this also overrides application-specific base URIs, so the web app will
   still redirect to hosted login until that override is disabled. First
   explicitly configure the other OIDC applications (including the management
   console, Swagger and development clients) to use Login V2 with the existing
   hosted base URI, `https://auth.example.com/ui/v2/login/`, preserving their
   other settings. Then, authenticated as an administrator, update
   `PUT /v2/features/instance` with:

   ```json
   {
     "loginV2": {
       "required": false,
       "baseUri": "https://auth.example.com/ui/v2/login/"
     }
   }
   ```

   Keep the instance base URI unchanged; do not reset all instance features.
   This setting is persisted in Zitadel, separately from the server's `.env`.
   Configure future OIDC applications explicitly for Login V2 too. Verify that
   authorization for the web client redirects to `app.example.com/login`, while
   the console and other clients still redirect to hosted Login V2.
5. Keep registration and local password login enabled in the organization.
   Configure and test SMTP with a Picciuli sender name. New verification/reset
   messages use Picciuli links; already-sent messages keep their old links.
6. Verify registration, email delivery, password reset, MFA and sign-out before
   ending the rollout. Roll back by restoring the application's previous login
   base URI and setting `NATIVE_LOGIN=false`; do not remove the old Zitadel login
   container.

Login cookies are encrypted, HttpOnly, host-only, SameSite=Lax, and Secure on
HTTPS. Login flows expire after ten minutes; Zitadel sessions have a 30-day
lifetime. Session tokens never reach JavaScript. The OIDC access and refresh
tokens are kept as described in [Token storage](#token-storage). Native
sign-out terminates the current Zitadel session and revokes the app's tokens;
it does not sign out other devices.
Anonymous endpoints are limited to 30 requests per minute per client address
(IPv6: per /64), and guesses to 10 per 15 minutes per username, user ID and
Zitadel session, per API process. Native sign-in also requires a Zitadel lockout
policy (see [Account lockout and MFA](deployment.md#account-lockout-and-mfa)).
Keep the supplied single-process deployment or add a shared edge rate limiter
when scaling it.

For local native-login development, run the API with `PICCIULI_LOGIN_ORIGIN` set
to `http://localhost:5173`, the development client ID and the same server-only
organization/PAT/key settings. Point `PICCIULI_API_PROXY` at that API, set
`VITE_NATIVE_LOGIN=true` in `.env.development.local`, and set only the development
application's Login V2 base URI to `http://localhost:5173/`. HTTP cookies are
allowed only for localhost development. Never copy a PAT into a `VITE_*` variable.
