import { errorMessage } from '../components/forms';
import { useConfirm, useNotify } from '../components/feedback';
import { transactionTitle } from '../lib/format';
import { unwrap } from './client';
import { useApiMutation } from './queries';
import type { AccountSplitIn, ExternalSplitIn, SplitIn, Transaction, TransactionCreate } from './types';

/**
 * The `POST /api/v1/transactions` body that re-creates `transaction`: the same
 * date, description, notes and splits. Optional fields are carried over only
 * when the split has them, so a plain transaction is re-created without nulls.
 * A transaction recorded by a trade keeps its splits (shares and amounts) but
 * comes back as an ordinary transaction, without the trade record.
 */
export function transactionCreateBody(transaction: Transaction): TransactionCreate {
  const splits: SplitIn[] = transaction.splits.map((split) => {
    if (split.type === 'account') {
      const body: AccountSplitIn = { type: 'account', account_id: split.account_id, amount: split.amount };
      if (split.memo != null) body.memo = split.memo;
      if (split.security_id != null) body.security_id = split.security_id;
      if (split.quantity != null) body.quantity = split.quantity;
      return body;
    }
    const body: ExternalSplitIn = { type: 'external', amount: split.amount };
    if (split.category_id != null) body.category_id = split.category_id;
    if (split.memo != null) body.memo = split.memo;
    return body;
  });
  const body: TransactionCreate = { date: transaction.date, splits };
  if (transaction.description != null) body.description = transaction.description;
  if (transaction.notes != null) body.notes = transaction.notes;
  return body;
}

/**
 * Deletes a transaction and offers to undo it: a simple one is deleted right
 * away and the toast can re-create it, while a transaction recorded by a
 * recurring schedule keeps the confirm dialog and no undo, because re-creating
 * it would lose the link to its schedule.
 */
export function useDeleteTransaction() {
  const notify = useNotify();
  const confirm = useConfirm();
  const remove = useApiMutation((api, id: number) =>
    unwrap(api.DELETE('/api/v1/transactions/{transaction_id}', { params: { path: { transaction_id: id } } })),
  );
  const restore = useApiMutation((api, body: TransactionCreate) => unwrap(api.POST('/api/v1/transactions', { body })));

  return async (transaction: Transaction): Promise<void> => {
    const recurring = transaction.schedule_id != null;
    if (recurring && !(await confirm({ title: `Delete “${transactionTitle(transaction)}”?` }))) return;
    try {
      await remove.mutateAsync(transaction.id);
    } catch (error) {
      notify(errorMessage(error), { title: 'Cannot do that', kind: 'error' });
      return;
    }
    if (recurring) return;
    const body = transactionCreateBody(transaction);
    notify(`Deleted “${transactionTitle(transaction)}”`, {
      action: {
        label: 'Undo',
        onAction: () => {
          restore.mutate(body, {
            onError: (error) => notify(errorMessage(error), { title: 'Cannot undo', kind: 'error' }),
          });
        },
      },
    });
  };
}
