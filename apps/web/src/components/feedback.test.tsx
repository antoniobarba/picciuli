import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithApi } from '../test/render';
import { useNotify } from './feedback';

function Toaster({ onUndo }: { onUndo: () => void }) {
  const notify = useNotify();
  return (
    <div>
      <button onClick={() => notify('Nothing happened')}>Plain</button>
      <button onClick={() => notify('Deleted “Coffee beans”', { action: { label: 'Undo', onAction: onUndo } })}>
        Delete
      </button>
    </div>
  );
}

describe('toasts', () => {
  it('renders the action button, runs it and dismisses the toast', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    renderWithApi(<Toaster onUndo={onUndo} />);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Deleted “Coffee beans”')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Deleted “Coffee beans”')).not.toBeInTheDocument();
  });

  it('dismisses on a click away from the action button, without running it', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    renderWithApi(<Toaster onUndo={onUndo} />);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByText('Deleted “Coffee beans”'));
    expect(onUndo).not.toHaveBeenCalled();
    expect(screen.queryByText('Deleted “Coffee beans”')).not.toBeInTheDocument();
  });

  it('dismisses a plain toast after 4 seconds and one with an action after 8', () => {
    vi.useFakeTimers();
    try {
      renderWithApi(<Toaster onUndo={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Plain' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.queryByText('Nothing happened')).not.toBeInTheDocument();
      expect(screen.getByText('Deleted “Coffee beans”')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.queryByText('Deleted “Coffee beans”')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
