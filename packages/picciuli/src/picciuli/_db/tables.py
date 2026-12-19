"""SQLAlchemy table definitions (private).

ORM rows never leave the library: services convert them to the immutable
dataclasses of `picciuli.model` before returning.
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from picciuli.model import (
    AccountType,
    DebtLinkKind,
    GoalPriority,
    ScheduleFrequency,
    ScheduleMode,
    SecurityKind,
)

_ACCOUNT_TYPES = ", ".join(f"'{t.value}'" for t in AccountType)
_SECURITY_KINDS = ", ".join(f"'{k.value}'" for k in SecurityKind)
_FREQUENCIES = ", ".join(f"'{f.value}'" for f in ScheduleFrequency)
_SCHEDULE_MODES = ", ".join(f"'{m.value}'" for m in ScheduleMode)
_DEBT_LINKS = ", ".join(f"'{k.value}'" for k in DebtLinkKind)
_PRIORITIES = ", ".join(f"'{p.value}'" for p in GoalPriority)


class Base(DeclarativeBase):
    pass


class MetaRow(Base):
    __tablename__ = "meta"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(String)


class AccountRow(Base):
    __tablename__ = "accounts"
    __table_args__ = (
        CheckConstraint(f"type IN ({_ACCOUNT_TYPES})", name="ck_account_type"),
        CheckConstraint(
            "closed_on IS NULL OR opening_date IS NULL OR closed_on >= opening_date",
            name="ck_account_dates",
        ),
        CheckConstraint("position >= 1", name="ck_account_position"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(collation="NOCASE"), unique=True)
    type: Mapped[str] = mapped_column(String)
    opening_balance: Mapped[int] = mapped_column(Integer)
    opening_date: Mapped[dt.date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    closed_on: Mapped[dt.date | None] = mapped_column(Date)
    debt_terms: Mapped[DebtTermsRow | None] = relationship(
        foreign_keys="DebtTermsRow.account_id",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    # The credit card schedules managed by the debt terms (and loan payments).
    debt_links: Mapped[list[ScheduleDebtRow]] = relationship(
        viewonly=True, lazy="selectin"
    )


class DebtTermsRow(Base):
    """Interest and payment terms of a liability account."""

    __tablename__ = "debt_terms"
    __table_args__ = (
        CheckConstraint("annual_rate >= 0", name="ck_debt_terms_rate"),
        CheckConstraint("payment IS NULL OR payment > 0", name="ck_debt_terms_payment"),
        CheckConstraint(
            "payment_percent IS NULL OR payment_percent > 0",
            name="ck_debt_terms_percent",
        ),
        CheckConstraint(
            "due_day IS NULL OR due_day BETWEEN 1 AND 31", name="ck_debt_terms_due_day"
        ),
        CheckConstraint(
            "statement_day IS NULL OR statement_day BETWEEN 1 AND 31",
            name="ck_debt_terms_statement_day",
        ),
        CheckConstraint(
            "credit_limit IS NULL OR credit_limit > 0", name="ck_debt_terms_limit"
        ),
        CheckConstraint(
            "payment_account_id IS NULL OR payment_account_id != account_id",
            name="ck_debt_terms_payment_account",
        ),
        CheckConstraint(
            "payment_full_amount IS NULL OR payment_full_amount > 0",
            name="ck_debt_terms_payment_full_amount",
        ),
    )

    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True
    )
    # Percent per year scaled by 10**8 (see picciuli._decimal.SCALE).
    annual_rate: Mapped[int] = mapped_column(Integer)
    payment: Mapped[int | None] = mapped_column(Integer)
    # Percent scaled by 10**8.
    payment_percent: Mapped[int | None] = mapped_column(Integer)
    due_day: Mapped[int | None] = mapped_column(Integer)
    statement_day: Mapped[int | None] = mapped_column(Integer)
    credit_limit: Mapped[int | None] = mapped_column(Integer)
    payment_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT")
    )
    interest_category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    payment_full_amount: Mapped[int | None] = mapped_column(Integer)
    charges: Mapped[list[DebtChargeRow]] = relationship(
        cascade="all, delete-orphan",
        order_by="DebtChargeRow.position",
        lazy="selectin",
    )


class DebtChargeRow(Base):
    """A fixed charge included in every payment of a loan."""

    __tablename__ = "debt_charges"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_debt_charge_amount"),
        CheckConstraint("position >= 1", name="ck_debt_charge_position"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("debt_terms.account_id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    amount: Mapped[int] = mapped_column(Integer)
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT"), index=True
    )
    label: Mapped[str | None] = mapped_column(String)


class DebtPlanSettingsRow(Base):
    """The saved planner state of a book.

    A single row (id 1): its existence means the planner state was saved,
    which distinguishes an explicitly empty selection from never configured.
    """

    __tablename__ = "debt_plan_settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_debt_plan_settings_singleton"),
        CheckConstraint("extra >= 0", name="ck_debt_plan_settings_extra"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # Minimum rate threshold, percent scaled by 10**8 (see picciuli._decimal.SCALE);
    # NULL leaves the threshold unset.
    min_rate: Mapped[int | None] = mapped_column(Integer)
    # Extra payment every month, in minor units; zero when never set. The
    # default matches the version 12 migration, which backfills old rows.
    extra: Mapped[int] = mapped_column(Integer, server_default=text("0"))


class DebtPlanIncludedRow(Base):
    """A debt the planner includes.

    One row per included debt; meaningful only once the settings row exists.
    """

    __tablename__ = "debt_plan_included"

    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True
    )


class DebtPlanLumpSumRow(Base):
    """A one-off extra payment saved by the planner."""

    __tablename__ = "debt_plan_lump_sums"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_debt_plan_lump_sum_amount"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[dt.date] = mapped_column(Date)
    amount: Mapped[int] = mapped_column(Integer)


class SavingsGoalRow(Base):
    """Money set aside by hand in one account for a purpose."""

    __tablename__ = "savings_goals"
    __table_args__ = (
        CheckConstraint("target_amount > 0", name="ck_savings_goal_target"),
        CheckConstraint("saved_amount >= 0", name="ck_savings_goal_saved"),
        CheckConstraint(
            f"priority IN ({_PRIORITIES})", name="ck_savings_goal_priority"
        ),
        UniqueConstraint("account_id", "name", name="uq_savings_goal_account_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT")
    )
    name: Mapped[str] = mapped_column(String(collation="NOCASE"))
    target_amount: Mapped[int] = mapped_column(Integer)
    saved_amount: Mapped[int] = mapped_column(Integer)
    target_date: Mapped[dt.date | None] = mapped_column(Date)
    priority: Mapped[str] = mapped_column(String)


class CategoryRow(Base):
    __tablename__ = "categories"
    __table_args__ = (
        CheckConstraint("length(symbol) BETWEEN 1 AND 12", name="ck_category_symbol"),
        CheckConstraint(
            "parent_id IS NULL OR parent_id != id", name="ck_category_parent"
        ),
        CheckConstraint("position >= 1", name="ck_category_position"),
        CheckConstraint("color IS NULL OR length(color) = 7", name="ck_category_color"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(collation="NOCASE"), unique=True)
    symbol: Mapped[str] = mapped_column(String(12))
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    position: Mapped[int] = mapped_column(Integer)
    # Added by schema version 9 with ALTER TABLE, so it must stay the last
    # column. It is a display colour, `#rrggbb` in lower case, or NULL.
    color: Mapped[str | None] = mapped_column(String(7))


class PeriodRow(Base):
    __tablename__ = "periods"
    __table_args__ = (
        CheckConstraint(
            "end_date IS NULL OR start_date <= end_date", name="ck_period_dates"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String)
    start_date: Mapped[dt.date] = mapped_column(Date, index=True)
    end_date: Mapped[dt.date | None] = mapped_column(Date)


class BudgetRow(Base):
    __tablename__ = "budgets"
    __table_args__ = (
        CheckConstraint("amount >= 0", name="ck_budget_amount"),
        UniqueConstraint("category_id", "period_id", name="uq_budget_category_period"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(
        ForeignKey("categories.id", ondelete="CASCADE")
    )
    period_id: Mapped[int] = mapped_column(ForeignKey("periods.id", ondelete="CASCADE"))
    amount: Mapped[int] = mapped_column(Integer)


class TransactionRow(Base):
    __tablename__ = "transactions"

    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[dt.date] = mapped_column(Date, index=True)
    description: Mapped[str | None] = mapped_column(String)
    notes: Mapped[str | None] = mapped_column(Text)
    # Added by schema version 4 with ALTER TABLE, so it must stay the last
    # column. It has no foreign key, which SQLite cannot add to an existing
    # table in the same form as a new one: deleting a schedule clears it.
    schedule_id: Mapped[int | None] = mapped_column(Integer, index=True)
    splits: Mapped[list[SplitRow]] = relationship(
        back_populates="transaction",
        cascade="all, delete-orphan",
        order_by="SplitRow.position",
        lazy="selectin",
    )
    trade: Mapped[TradeRow | None] = relationship(
        cascade="all, delete-orphan", lazy="selectin"
    )


class TradeRow(Base):
    """The arguments of a purchase or sale, kept next to the splits they built."""

    __tablename__ = "trades"
    __table_args__ = (
        CheckConstraint("kind IN ('buy', 'sell')", name="ck_trade_kind"),
        CheckConstraint("quantity > 0", name="ck_trade_quantity"),
        CheckConstraint("amount > 0", name="ck_trade_amount"),
        CheckConstraint("fee >= 0 AND tax >= 0", name="ck_trade_fees"),
        CheckConstraint(
            "kind = 'sell' OR (tax = 0 AND tax_category_id IS NULL "
            "AND gain_category_id IS NULL)",
            name="ck_trade_buy",
        ),
    )

    transaction_id: Mapped[int] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT")
    )
    security_id: Mapped[int] = mapped_column(
        ForeignKey("securities.id", ondelete="RESTRICT")
    )
    # Number of shares scaled by 10**8 (see picciuli._decimal.SCALE).
    quantity: Mapped[int] = mapped_column(Integer)
    amount: Mapped[int] = mapped_column(Integer)
    other_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT")
    )
    fee: Mapped[int] = mapped_column(Integer)
    fee_category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    tax: Mapped[int] = mapped_column(Integer)
    tax_category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    gain_category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )


class SplitRow(Base):
    __tablename__ = "splits"
    __table_args__ = (
        CheckConstraint(
            "amount != 0 OR security_id IS NOT NULL", name="ck_split_amount"
        ),
        CheckConstraint(
            "account_id IS NULL OR category_id IS NULL", name="ck_split_kind"
        ),
        CheckConstraint(
            "(security_id IS NULL AND quantity IS NULL) OR "
            "(security_id IS NOT NULL AND quantity IS NOT NULL "
            "AND quantity != 0 AND account_id IS NOT NULL)",
            name="ck_split_security",
        ),
        Index("ix_splits_account", "account_id"),
        Index("ix_splits_category", "category_id"),
        Index("ix_splits_security", "security_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    transaction_id: Mapped[int] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT")
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    amount: Mapped[int] = mapped_column(Integer)
    memo: Mapped[str | None] = mapped_column(String)
    security_id: Mapped[int | None] = mapped_column(
        ForeignKey("securities.id", ondelete="RESTRICT")
    )
    # Number of shares scaled by 10**8 (see picciuli._decimal.SCALE).
    quantity: Mapped[int | None] = mapped_column(Integer)
    transaction: Mapped[TransactionRow] = relationship(back_populates="splits")


class ScheduleRow(Base):
    """A recurring transaction: a template of splits and when to repeat it."""

    __tablename__ = "schedules"
    __table_args__ = (
        CheckConstraint(f"frequency IN ({_FREQUENCIES})", name="ck_schedule_frequency"),
        CheckConstraint("every >= 1", name="ck_schedule_every"),
        CheckConstraint(
            "(frequency IN ('monthly', 'yearly') AND day_of_month BETWEEN 1 AND 31) "
            "OR (frequency IN ('daily', 'weekly') AND day_of_month IS NULL)",
            name="ck_schedule_day_of_month",
        ),
        CheckConstraint(
            "remaining IS NULL OR remaining >= 0", name="ck_schedule_remaining"
        ),
        CheckConstraint(f"mode IN ({_SCHEDULE_MODES})", name="ck_schedule_mode"),
        CheckConstraint("paused IN (0, 1)", name="ck_schedule_paused"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    description: Mapped[str | None] = mapped_column(String)
    notes: Mapped[str | None] = mapped_column(Text)
    frequency: Mapped[str] = mapped_column(String)
    every: Mapped[int] = mapped_column(Integer)
    day_of_month: Mapped[int | None] = mapped_column(Integer)
    # Day of the next occurrence; NULL once the schedule has finished.
    next_date: Mapped[dt.date | None] = mapped_column(Date, index=True)
    end_date: Mapped[dt.date | None] = mapped_column(Date)
    # Occurrences left, including `next_date`; NULL for no limit.
    remaining: Mapped[int | None] = mapped_column(Integer)
    mode: Mapped[str] = mapped_column(String)
    paused: Mapped[bool] = mapped_column(Boolean)
    last_error: Mapped[str | None] = mapped_column(Text)
    splits: Mapped[list[ScheduleSplitRow]] = relationship(
        cascade="all, delete-orphan",
        order_by="ScheduleSplitRow.position",
        lazy="selectin",
    )
    debt: Mapped[ScheduleDebtRow | None] = relationship(
        cascade="all, delete-orphan", lazy="selectin"
    )


class ScheduleDebtRow(Base):
    """Ties a schedule to a loan or a credit card."""

    __tablename__ = "schedule_debts"
    __table_args__ = (
        CheckConstraint(f"kind IN ({_DEBT_LINKS})", name="ck_schedule_debt_kind"),
        CheckConstraint(
            "kind = 'loan_payment' OR interest_category_id IS NULL",
            name="ck_schedule_debt_category",
        ),
    )

    schedule_id: Mapped[int] = mapped_column(
        ForeignKey("schedules.id", ondelete="CASCADE"), primary_key=True
    )
    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT"), index=True
    )
    kind: Mapped[str] = mapped_column(String)
    interest_category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )


class ScheduleSplitRow(Base):
    __tablename__ = "schedule_splits"
    __table_args__ = (
        CheckConstraint("amount != 0", name="ck_schedule_split_amount"),
        CheckConstraint(
            "account_id IS NULL OR category_id IS NULL", name="ck_schedule_split_kind"
        ),
        Index("ix_schedule_splits_account", "account_id"),
        Index("ix_schedule_splits_category", "category_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    schedule_id: Mapped[int] = mapped_column(
        ForeignKey("schedules.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT")
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    amount: Mapped[int] = mapped_column(Integer)
    memo: Mapped[str | None] = mapped_column(String)


class SecurityRow(Base):
    __tablename__ = "securities"
    __table_args__ = (
        CheckConstraint(f"kind IN ({_SECURITY_KINDS})", name="ck_security_kind"),
        CheckConstraint("length(currency) = 3", name="ck_security_currency"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(collation="NOCASE"), unique=True)
    symbol: Mapped[str | None] = mapped_column(String)
    isin: Mapped[str | None] = mapped_column(String(12), unique=True)
    currency: Mapped[str] = mapped_column(String(3))
    kind: Mapped[str] = mapped_column(String)
    notes: Mapped[str | None] = mapped_column(Text)


class PriceRow(Base):
    __tablename__ = "prices"
    __table_args__ = (
        CheckConstraint("price > 0", name="ck_price_positive"),
        UniqueConstraint("security_id", "date", name="uq_price_security_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    security_id: Mapped[int] = mapped_column(
        ForeignKey("securities.id", ondelete="CASCADE")
    )
    date: Mapped[dt.date] = mapped_column(Date)
    # Price scaled by 10**8.
    price: Mapped[int] = mapped_column(Integer)
    source: Mapped[str | None] = mapped_column(String)


class ExchangeRateRow(Base):
    __tablename__ = "exchange_rates"
    __table_args__ = (
        CheckConstraint("rate > 0", name="ck_exchange_rate_positive"),
        CheckConstraint("length(currency) = 3", name="ck_exchange_rate_currency"),
        UniqueConstraint("currency", "date", name="uq_exchange_rate_currency_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    currency: Mapped[str] = mapped_column(String(3))
    date: Mapped[dt.date] = mapped_column(Date)
    # Rate scaled by 10**8.
    rate: Mapped[int] = mapped_column(Integer)
