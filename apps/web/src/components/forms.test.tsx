import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { AmountField } from './forms';

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <AmountField label="Amount" value={value} onChange={setValue} />;
}

describe('AmountField', () => {
  it('shows the result of an expression as a hint', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Amount'), '12.50+8.30');
    expect(screen.getByText('= 20.8')).toBeInTheDocument();
  });

  it('keeps a static hint and appends the result', async () => {
    render(<AmountField label="Amount" value="100-20.8" onChange={() => {}} hint="As a positive amount." />);
    expect(screen.getByText('= 79.2')).toBeInTheDocument();
    expect(document.querySelector('.hint')).toHaveTextContent('= 79.2 · As a positive amount.');
  });

  it('shows no hint for a plain amount', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Amount'), '12.50');
    expect(screen.queryByText(/=/)).not.toBeInTheDocument();
    expect(document.querySelector('.hint')).toBeNull();
  });

  it('replaces an expression with its result on blur', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    const input = screen.getByLabelText('Amount');
    await user.type(input, '12.50+8.30');
    await user.tab();
    expect(input).toHaveValue('20.8');
    expect(screen.queryByText(/=/)).not.toBeInTheDocument();
  });

  it('leaves a plain amount alone on blur', async () => {
    render(<Harness initial="12.50" />);
    const user = userEvent.setup();
    const input = screen.getByLabelText('Amount');
    await user.tab();
    expect(input).toHaveValue('12.50');
  });
});
