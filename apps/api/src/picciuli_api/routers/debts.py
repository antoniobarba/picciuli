"""Debt endpoints: payoff forecasts, plans and loan payments."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, status

from picciuli import UNSET, LumpSum
from picciuli.limits import MAX_AMOUNT
from picciuli_api.deps import BookDep
from picciuli_api.schemas.accounts import AccountOut
from picciuli_api.schemas.base import Date, PathId, QueryDate, QueryId
from picciuli_api.schemas.debts import (
    DebtPlanIn,
    DebtPlanOut,
    DebtPlanStateIn,
    DebtPlanStateOut,
    DebtStatusOut,
    LoanPaymentIn,
    LoanPaymentSplitOut,
)
from picciuli_api.schemas.transactions import TransactionOut

__all__ = ["router"]

router = APIRouter(prefix="/debts", tags=["debts"])


@router.get("")
def list_debts(book: BookDep, today: QueryDate = None) -> list[DebtStatusOut]:
    """List the open liabilities with debt terms and when they are paid off.

    Balances count the transactions up to `today` (default: the server date);
    payoff dates assume the minimum payment from the following month on.
    """
    return [
        DebtStatusOut(
            account=AccountOut.model_validate(status_.account),
            balance=status_.balance,
            owed=status_.owed,
            minimum_payment=status_.minimum_payment,
            next_due=status_.next_due,
            payoff=status_.payoff,
            interest_to_payoff=status_.interest_to_payoff,
            charges_to_payoff=status_.charges_to_payoff,
        )
        for status_ in book.debts.list(today=today)
    ]


@router.post("/plan")
def plan_payoff(book: BookDep, body: DebtPlanIn) -> DebtPlanOut:
    """Simulate paying off the debts, highest interest rate first (avalanche)."""
    return DebtPlanOut.model_validate(
        book.debts.plan(
            extra=body.extra,
            lump_sums=[LumpSum(item.date, item.amount) for item in body.lump_sums],
            rollover=body.rollover,
            rollover_percent=body.rollover_percent,
            min_rate=body.min_rate,
            include_account_ids=body.include_account_ids,
            today=body.today,
        )
    )


@router.get("/plan-state")
def get_plan_state(book: BookDep) -> DebtPlanStateOut:
    """The payoff planner state saved in the book.

    `included_account_ids` is `null` when the planner state was never
    saved; the selection is then derived from `min_rate` by the client.
    """
    return DebtPlanStateOut.model_validate(book.debts.plan_state())


@router.put("/plan-state")
def put_plan_state(book: BookDep, body: DebtPlanStateIn) -> DebtPlanStateOut:
    """Save the payoff planner state, replacing everything saved before.

    The threshold, the included debts, the one-off payments and the extra
    payment every month are all replaced at once; read the current state
    first to change part of it.
    """
    return DebtPlanStateOut.model_validate(
        book.debts.save_plan_state(
            min_rate=body.min_rate,
            included_account_ids=body.included_account_ids,
            lump_sums=[LumpSum(item.date, item.amount) for item in body.lump_sums],
            extra=body.extra,
        )
    )


@router.get("/{account_id:int}/payment-split")
def payment_split(
    book: BookDep,
    account_id: PathId,
    date: Date,
    amount: Annotated[int, Query(gt=0, le=MAX_AMOUNT)],
    exclude_transaction_id: QueryId = None,
) -> LoanPaymentSplitOut:
    """How a payment into a loan divides into interest, fixed charges and principal.

    Pass the payment being edited as `exclude_transaction_id`.
    """
    split = book.debts.loan_payment_split(
        account_id, date, amount, exclude_transaction_id=exclude_transaction_id
    )
    return LoanPaymentSplitOut.model_validate(split)


@router.post("/{account_id:int}/payments", status_code=status.HTTP_201_CREATED)
def record_payment(
    book: BookDep, account_id: PathId, body: LoanPaymentIn
) -> TransactionOut:
    """Record a payment into a loan, split into principal, interest and charges."""
    category = (
        body.interest_category_id
        if "interest_category_id" in body.model_fields_set
        else UNSET
    )
    transaction = book.debts.record_loan_payment(
        body.date,
        body.amount,
        loan_account_id=account_id,
        from_account_id=body.from_account_id,
        interest_category_id=category,
        description=body.description,
        notes=body.notes,
    )
    return TransactionOut.model_validate(transaction)
