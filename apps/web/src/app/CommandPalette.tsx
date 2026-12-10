import { useMemo, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { useAccounts, useCategories, useMoney, useTransactionSearch } from '../api/queries';
import type { Transaction } from '../api/types';
import { Modal } from '../components/Modal';
import { Amount } from '../components/ui';
import { shortDate } from '../lib/dates';
import {
  byId,
  transactionAccounts,
  transactionCategory,
  transactionTitle,
  transferAmount,
} from '../lib/format';
import { useEditors } from './editors';

export interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

/** One row of the palette: a command, a transaction the search found, or the
 * way out to the whole transaction list. */
type Item =
  | { kind: 'command'; command: Command }
  | { kind: 'transaction'; transaction: Transaction }
  | { kind: 'search-all'; query: string };

const NO_RESULTS: Transaction[] = [];

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const editors = useEditors();
  const navigate = useNavigate();
  const money = useMoney();
  const accounts = byId(useAccounts(true).data);
  const categories = byId(useCategories().data);
  const search = useTransactionSearch(text, open);

  const matches = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((command) => words.every((word) => command.label.toLowerCase().includes(word)));
  }, [commands, text]);

  // Commands first, then the transactions, so one index runs over both groups.
  const searching = open && text.trim().length > 0;
  const results = searching ? (search.data ?? NO_RESULTS) : NO_RESULTS;
  /** True from the first keystroke until the matching transactions are in. */
  const waiting = searching && search.isPending;
  // The search is capped at ten: offer the whole list once some are in, or
  // while they load. A finished search without matches hides it again — the
  // list would find the same nothing.
  const showSearchAll = searching && (results.length > 0 || waiting);
  const items = useMemo<Item[]>(
    () => [
      ...matches.map((command): Item => ({ kind: 'command', command })),
      ...results.map((transaction): Item => ({ kind: 'transaction', transaction })),
      ...(showSearchAll ? [{ kind: 'search-all' as const, query: text.trim() }] : []),
    ],
    [matches, results, showSearchAll, text],
  );
  /** The row the cursor is on; clamped, as results come and go under it. */
  const selected = Math.min(index, items.length - 1);

  const run = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    setText('');
    setIndex(0);
    // Let the palette close before the item opens its own dialog.
    window.setTimeout(() => {
      if (item.kind === 'command') item.command.run();
      else if (item.kind === 'transaction') editors.editTransaction(item.transaction);
      else navigate(`/transactions?q=${encodeURIComponent(item.query)}`);
    }, 0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIndex(Math.min(selected + 1, items.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIndex(Math.max(selected - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(items[selected]);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Commands">
      <div className="palette">
        <input
          aria-label="Search commands"
          placeholder="Type a command…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul role="listbox" aria-label="Commands">
          {matches.length > 0 ? <li className="palette-group">Commands</li> : null}
          {matches.map((command, i) => (
            <li key={command.id} role="option" aria-selected={i === selected}>
              <button type="button" onClick={() => run(items[i])} onMouseEnter={() => setIndex(i)} tabIndex={-1}>
                <span>{command.label}</span>
                {command.hint ? <kbd>{command.hint}</kbd> : null}
              </button>
            </li>
          ))}
          {/* While a search is under way the transactions may still fill the list. */}
          {matches.length === 0 && results.length === 0 && !waiting ? (
            <li className="muted empty">No matching command</li>
          ) : null}
          {results.length === 0 ? null : (
            <>
              <li className="palette-group">Transactions</li>
              {results.map((transaction, i) => {
                const at = matches.length + i;
                return (
                  <li key={transaction.id} role="option" aria-selected={at === selected}>
                    <button
                      type="button"
                      className="palette-transaction"
                      onClick={() => run(items[at])}
                      onMouseEnter={() => setIndex(at)}
                      tabIndex={-1}
                    >
                      <span className="transaction-main">
                        <span className="transaction-title">{transactionTitle(transaction)}</span>
                        <span className="transaction-sub">
                          {shortDate(transaction.date)} · {transactionAccounts(transaction, accounts)} ·{' '}
                          {transactionCategory(transaction, categories)}
                        </span>
                      </span>
                      {transaction.kind === 'transfer' ? (
                        <Amount value={transferAmount(transaction)} money={money} muted />
                      ) : (
                        <Amount value={transaction.net_amount} money={money} />
                      )}
                    </button>
                  </li>
                );
              })}
            </>
          )}
          {showSearchAll ? (
            <li role="option" aria-selected={items.length - 1 === selected}>
              <button
                type="button"
                className="palette-search-all"
                onClick={() => run(items[items.length - 1])}
                onMouseEnter={() => setIndex(items.length - 1)}
                tabIndex={-1}
              >
                Search all transactions for “{text.trim()}”
              </button>
            </li>
          ) : null}
        </ul>
      </div>
    </Modal>
  );
}
