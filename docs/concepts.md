# Concepts

## Amounts, signs and dates

- Every amount is an `int` counting **minor units** (cents). Nothing is ever
  stored as a float. Use [`picciuli.money`](api/money.md) to parse and format.
- Signs are **from your point of view**: positive means money coming to you,
  negative means money going away.
- Dates are `datetime.date` values. Every date range is **inclusive** on both
  ends.

### Limits

Every service enforces the bounds of [`picciuli.limits`](api/limits.md) and
raises `ValidationError` beyond them:

| Value                                                   | Limit                       |
|---------------------------------------------------------|-----------------------------|
| any single amount (split, opening balance, goal target or saved amount, budget, cost, proceeds, fee, tax) | `abs(amount) <= 10**15` minor units |
| share quantity, price, exchange rate                    | about `9.2e10`, 8 decimal places |
| identifiers                                             | `1` to `2**63 - 1`          |
| splits per transaction                                  | 100                         |
| names (accounts, categories, securities, periods, currency symbol, providers, price source) | 200 characters |
| descriptions and notes                                  | 2000 characters             |
| split memos                                             | 500 characters              |
| security symbols                                        | 32 characters               |
| category symbols                                        | 12 characters               |

10^15 minor units is 10 trillion with two minor digits, 1 billion with six.
Balances and totals are sums of bounded values; they are computed without
overflow, so they may be larger, and books written before the limits existed
stay readable.

## Accounts

An account is a place where money is kept or owed. Its
[type](api/model.md#picciuli.model.AccountType) decides whether it is an
**asset** (checking, savings, cash, investment, other asset) or a **liability**
(credit card, loan, mortgage, other liability).

Liabilities hold **negative** balances while you owe money. A mortgage of
150,000 has a balance of `-15000000`. This is why net worth is simply the sum of
all balances. Liabilities can have [debt terms](#debts).

Balances are never stored; they are always calculated:

```
balance(day) = opening balance (if opening_date is unset or <= day)
             + sum of the account splits dated on or before day
```

- **Opening date.** When set, no transaction can be dated earlier than it.
- **Closing.** A closed account keeps its history but rejects new transactions.
  Its transactions cannot be edited until the account is reopened. An account can
  only be closed when its balance is zero. Accounts that were never used can be
  deleted.

## Savings goals

A **savings goal** sets aside part of the money of a checking, savings, cash or
other asset account for a purpose: an emergency fund, a holiday, a car. One
account can hold several goals (names are unique within the account). Each goal
has a positive **target amount**, a **saved amount**, an optional **target
date** and a **priority** (high, normal or low), which only orders the goals.
Investment and liability accounts cannot hold goals.

The saved amount is assigned by hand ([`book.goals`][picciuli.Book.goals]): it
does not move money, transactions never change it, and goals never change
balances, budgets or net worth. It may exceed the target, and the goals of an
account may claim more than its balance; the
[`report`][picciuli.services.GoalService.report] then shows a **shortfall** for
that account, comparing the saved amounts with its balance at the end of the
planning day:

```
remaining      = max(target - saved, 0)
months_left    = months from the planning month to the target month, both included
monthly_amount = remaining / months_left, rounded up to the minor unit
```

A goal is *reached* when nothing remains, *undated* without a target date, and
*overdue* when its target date has passed: the report then gives the remaining
amount instead of a monthly amount. A goal due later this month needs the whole
remaining amount this month.

Goals survive closing their account. An account with goals cannot be deleted,
or changed to a type that cannot hold goals, until they are moved or deleted.

## Transactions and splits

A transaction has a date, a description, notes, and a list of **splits**. There
are two kinds of split:

- An **account split** changes the balance of one of your accounts.
- An **external split** is money crossing the boundary of your accounts: income
  (positive) or expense (negative), with an optional category.

One rule applies to every transaction:

> **The account splits add up to the same total as the external splits.**

Money cannot appear or disappear: what the outside world gives or takes is
exactly what your accounts gain or lose. All the common cases follow from this
rule:

| Situation                      | Account splits                     | External splits                  |
|--------------------------------|------------------------------------|----------------------------------|
| Salary                         | checking +2000                     | +2000 Salary                     |
| Groceries paid by card         | card −50                           | −50 Food                         |
| Paying the card bill           | checking −50, card +50             | *(none: transfer)*               |
| Saving money                   | checking −100, savings +100        | *(none: transfer)*               |
| Receiving a loan               | checking +5000, loan −5000         | *(none: transfer)*               |
| Mortgage instalment            | checking −600, mortgage +450       | −150 Interest                    |
| Supermarket, split receipt     | card −100                          | −60 Food, −40 Home               |
| Bank fee nobody categorized    | checking −2                        | −2 *(uncategorized)*             |

The library offers shortcuts for the most common cases:
[`record_expense`][picciuli.services.TransactionService.record_expense],
[`record_income`][picciuli.services.TransactionService.record_income] and
[`record_transfer`][picciuli.services.TransactionService.record_transfer].

The [`kind`][picciuli.model.Transaction.kind] property classifies a transaction
from its external splits:

- *transfer*: there are no external splits;
- *income*: all external splits are positive;
- *expense*: all external splits are negative;
- *mixed*: there are external splits of both signs.

## Recurring transactions

A [schedule](api/model.md#picciuli.model.Schedule) is a template of splits
(any transaction that does not move shares: a salary, the rent, a transfer to
savings, a mortgage instalment with its interest...) and a rule saying when it
repeats: every *n* days, weeks, months or years from its first occurrence.
Monthly and yearly schedules fall on a day of the month; on 29, 30 or 31 they
fall on the last day of shorter months (31 means "the last day of every
month"), without drifting. A schedule can stop after an end day or a number of
occurrences, and can be paused.

Nothing happens on its own. Call
[`catch_up`][picciuli.services.ScheduleService.catch_up] with the user's
current day, for example when an application starts:

- **automatic** schedules record every due occurrence, each on its own day,
  so opening the app after a month away adds everything that was missed;
- schedules that **wait for confirmation** (bills whose amount changes) are
  listed instead. [`post`][picciuli.services.ScheduleService.post] records
  the next occurrence, optionally with another day or other splits for this
  time only, and [`skip`][picciuli.services.ScheduleService.skip] moves past
  it.

When an occurrence cannot be recorded, for example because its account was
closed, the schedule stops there and keeps the reason in `last_error`; the
other schedules go on. Fixing the schedule clears it.

Recorded transactions are ordinary transactions that remember their schedule
in `schedule_id`; editing them never changes the schedule. Deleting a schedule
keeps its transactions. An account used by a schedule cannot be deleted;
deleting a category moves the schedules' splits like the transactions'.
[`occurrences`][picciuli.services.ScheduleService.occurrences] projects the
upcoming occurrences, for calendars and lists of upcoming bills.

## Debts

Credit cards, loans, mortgages and other liabilities can have
[debt terms](api/model.md#picciuli.model.DebtTerms), set with
[`set_terms`][picciuli.services.DebtService.set_terms]: the annual interest
rate in percent, the payment (the fixed monthly payment of a loan, or the
minimum payment floor of a card), the day payments are due, the account they
usually come from and the category of the interest. Cards also have a minimum
payment percentage, a statement day and a credit limit. Loans, mortgages and
other liabilities can also have up to 10
[fixed charges](api/model.md#picciuli.model.DebtCharge) included in every
payment, such as an insurance premium or a collection fee, each with its
amount, expense category and label. Only the current rate is kept: a new rate
applies from then on.

Interest is computed **per type**:

- **Loans, mortgages and other liabilities** accrue one month of interest,
  `owed × rate / 12`, on what is owed at the start of the payment day. A
  payment into the loan is split into interest (an external split in the
  interest category), the fixed charges (an external split each, in their
  categories) and principal (the rest, which reduces the debt). The interest
  is paid first, then the charges in order, so a payment too small for
  everything leaves out the principal, then the last charges:
  [`loan_payment_split`][picciuli.services.DebtService.loan_payment_split]
  computes it and
  [`record_loan_payment`][picciuli.services.DebtService.record_loan_payment]
  records it. A schedule with a
  [loan payment](api/model.md#picciuli.model.ScheduleDebt) link moves money
  from one account into the loan and is split the same way each time it posts.
- **Credit cards** accrue interest every day: each statement charges the
  average daily balance owed during the cycle times `rate / 365` per day,
  unless the previous statement was paid in full by its due day (the grace
  period). Card payments stay plain transfers. The minimum payment is the
  percentage of the statement balance, at least the floor, at most the balance.

With `propose_interest` and `propose_minimum`, a card proposes its interest
charge on every statement day and its minimum payment on every due day, as
recurring transactions that wait for confirmation. They are managed by the
terms (changing the days moves them, turning them off deletes them) and can
only be paused, posted, skipped or deleted. Their amounts are predicted from
the transactions recorded so far, so a late-entered purchase or payment
changes them: the minimum payment is reduced by what was paid into the card
since the statement, and an occurrence with nothing to charge or pay is
skipped on its own by `catch_up`. When posting a minimum payment, choose the
account the money comes from (the usual one by default) and, if needed,
another amount.

[`list`][picciuli.services.DebtService.list] forecasts when each debt is paid
off at its minimum payment, with interest.
[`plan`][picciuli.services.DebtService.plan] simulates paying them all off
month by month: every debt accrues interest and gets its minimum payment, and
what is left of the budget (the first month's minimum payments, plus an extra
payment every month and one-off lump sums) goes to the debt with the highest
interest rate first (the *avalanche* method), which costs the least interest.
`include_account_ids` plans exactly the selected open debts; `min_rate` leaves
out the debts with a lower rate, with their minimum payments: a cheap mortgage,
for example, can be paid as agreed while the plan targets the expensive debts.
[`plan_state`][picciuli.services.DebtService.plan_state] and
[`save_plan_state`][picciuli.services.DebtService.save_plan_state] remember the
planner's choices — the rate threshold, which debts are in the plan, the
one-off lump sums and the extra payment every month — in the book itself, so
any device recalls them next session.

A loan's fixed charges are paid every month it is still owed, as part of its
payment, but do not reduce it: the forecasts and the plans report them apart
from the interest, and count them in the total paid.

The [rollover](api/model.md#picciuli.model.Rollover) decides what happens to
the payment of a debt once it is paid off: it goes to the next debt (the
classic method), it is freed up, or a percentage of it goes on.

## Categories

Categories form a two-level tree: top-level categories with optional
subcategories, ordered by position. Category names, like account names, are
unique regardless of case.

A category that is in use cannot simply be deleted: you must say where its
splits go (`reassign_to`, which can also be `None` for uncategorized). Deleting a
category also deletes its budgets.

## Periods

A period is a named range of days, for example a month, a pay cycle or a
holiday. Periods may overlap. An *open-ended* period has no end day. Creating a
new open-ended period closes the earlier open-ended ones on the day before it
starts, so "start next month" naturally ends the current month.

[`summary`][picciuli.services.PeriodService.summary] reports for a period:

- net flow per category, with subcategories rolled up into their parent;
- the uncategorized total;
- total income and total expenses;
- each account's opening and closing balance.

Transfers never count as income or expense. Income and expenses add up the
categories by their net flow, so a refund or reimbursement booked in an expense
category lowers the expenses instead of counting as income. Uncategorized
splits count one by one, by their sign.

### Monthly periods

With [`Settings.period_start_day`][picciuli.model.Settings] set (new books
start on day 1; books created before this feature have it off), periods can be
created on their own: one per month, starting on that day, for example your
payday. A period that would start on a Saturday or Sunday starts on the Friday
before, unless `period_weekend_shift` is off. Each is named after the month it
covers most: with payday 27, the period from 27 October to 26 November is
"November".

[`ensure_monthly`][picciuli.services.PeriodService.ensure_monthly] creates the
missing monthly periods up to the one containing a day, each with the budgets
of the period before it. After changing the start day,
[`regenerate`][picciuli.services.PeriodService.regenerate] previews (with
`dry_run=True`) and applies new dates and names to the existing periods: their
budgets are kept and nothing is deleted.

## Budgets

A budget is a non-negative allowance for one category in one period. A budget
on a top-level category covers its subcategories too. The
[`report`][picciuli.services.BudgetService.report] compares each budget with
the actual net flow:

- `remaining = budget + actual`;
- spending is negative, so overspending makes `remaining` negative;
- the report totals count each flow only once.

Only external flows consume budgets. To plan your savings, use
[savings goals](#savings-goals) instead.

## Investments

An **investment account** can hold shares of **securities** (stocks, ETFs,
funds...) as well as cash. Its ledger and its market value are kept apart:

```
ledger balance  = uninvested cash + cost of the shares held
market value    = uninvested cash + Σ quantity × latest price × exchange rate
unrealized gain = market value − ledger balance
```

The ledger only records **money that moved**, so it stays exact and balanced.
Price changes are **not** transactions: the market value is computed on demand
from the quantities held and the stored prices.

### Buying

An account split on an investment account can carry a security and a
**quantity** (an exact decimal number of shares, up to 8 decimal places).
Buying 1 share for 35 € from your checking account is a transfer that also
moves the share:

| Account splits                            | External splits      |
|-------------------------------------------|----------------------|
| checking −35, investment +35 (+1 share)   | *(none: transfer)*   |
| …with a 1 € fee: checking −36             | −1 Fees              |

[`record_buy`][picciuli.services.InvestmentService.record_buy] builds these
splits. The amount of the share split is its **cost basis**. A fee is recorded
as an expense; add it to the cost instead if you want it in the cost basis.
The money can also come from the cash already in the investment account.

### Prices change

When the price moves to 37.20 €, nothing is written to the ledger. The
[valuation][picciuli.services.InvestmentService.valuation] reports a market
value of 37.20 € and an unrealized gain of 2.20 €. The balance of the account
is still 35 €.

Prices are stored at most **once per security and day**, and
[exchange rates](#currencies) once per currency and day. A valuation on a day
uses the latest price and rate known on or before that day. A holding without a
price counts at cost and is flagged.

### Selling

Selling removes the shares at their cost and records the **realized gain** as
external income (or a loss as an expense). Selling that share for 40 € gives:

| Account splits                             | External splits          |
|--------------------------------------------|--------------------------|
| investment −35 (−1 share), checking +40    | +5 Capital gains         |

[`record_sell`][picciuli.services.InvestmentService.record_sell] computes the
cost of the shares sold with the book's **cost method**, chosen in the settings:

- **Weighted average cost** (default): every share costs the average of the
  shares held. This is how the Italian *regime amministrato* works.
- **FIFO**: the oldest shares are sold first.

Selling every share removes the whole remaining cost, so nothing is left
behind. Fees and taxes withheld on a sale are deducted from the money received
and recorded as expenses. A recorded sale keeps its amounts: changing the cost
method or editing an earlier purchase does not rewrite it.
[`update_buy`][picciuli.services.InvestmentService.update_buy] and
[`update_sell`][picciuli.services.InvestmentService.update_sell] replace a
recorded trade in place, as if it were recorded again: an edited sale gets its
cost computed anew, without counting the sale itself.

Every buy and sale also stores its **trade**: the arguments it was recorded
with (kind, accounts, security, quantity, amount, fee, tax and their
categories), exposed as `Transaction.trade`. The apps use it to reopen the
transaction in the Buy or Sell form. Editing the splits of a trade directly
turns it into an ordinary transaction, and its trade is dropped.

Other events are ordinary transactions. A **dividend** is income into the
investment (or checking) account. A **stock split** or bonus shares is a single
share split with a zero amount, for example `investment 0 (+9 shares)`.
Quantities can never become negative, and an account can only be closed once
it holds no shares and its balance is zero.

### Currencies

Each security is quoted in a currency (an ISO code such as `USD`). The book's
**currency code** (for example `EUR`) is set in the settings. A security quoted
in another currency is converted with the **exchange rate**: the value of one
unit of that currency in the book currency. Changing the book currency code
deletes the stored rates, because they would no longer be relative to the book
currency.

Rates come from an [exchange-rate provider](api/rates.md), chosen in the
settings independently of the price provider. The built-in one reads Yahoo
Finance currency pairs (free, no API key, updated during the day). Rates are
stored at most once per currency and day, like prices.

### Price providers

A [price provider](api/prices.md) downloads quotes. The book settings select
which one [`refresh_prices`][picciuli.services.InvestmentService.refresh_prices]
uses. Each refresh stores the latest quote as the price of its trading day,
replacing the earlier quote of that day. It also stores, through the
exchange-rate provider, the rates the securities need. It can download the
daily history too. Refreshing every minute
therefore keeps one price per day that follows the market, and a user interface
can show values that move during the day without filling the database.

The built-in provider is **Yahoo Finance**. It is free and needs no API key. It
covers the US exchanges and most European ones: `AAPL`, `VWCE.DE` (XETRA),
`SWDA.MI` (Borsa Italiana), `VUSA.L` (London), `IWDA.AS` (Amsterdam). It also
covers currency pairs. Its endpoints are unofficial: they may change or be rate
limited.

!!! note "Securities bought on gettex"
    gettex (Munich) offers no free price service, and Yahoo Finance has no gettex
    listing. Prices on gettex follow the main exchanges closely, so give an ETF
    bought there the symbol of another listing of the same ISIN. XETRA (`.DE`)
    is usually the best match, for example `VWCE.DE` for IE00BK5BQT80. The
    symbol only tells the library where to read prices; it does not change your
    transactions.

## Settings

The book stores a currency symbol and its number of minor digits. They tell user
interfaces how to display amounts; they never change stored values. It also
stores the ISO currency code, the cost method for sales, the selected price
provider (see [Investments](#investments)) and the day monthly periods start on
(see [Monthly periods](#monthly-periods)).
