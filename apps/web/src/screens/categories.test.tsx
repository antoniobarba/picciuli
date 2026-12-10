import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithApi } from '../test/render';
import { Categories } from './Categories';

const category = (id: number, name: string, color: string | null) => ({
  id,
  name,
  parent_id: null,
  symbol: name.slice(0, 3).toUpperCase(),
  position: id,
  color,
});
const routes = {
  'GET /api/v1/categories': [category(1, 'Food', '#e07a2e'), category(2, 'Home', null)],
};

describe('category colours', () => {
  it('marks a coloured category with a dot and leaves a plain one alone', async () => {
    const { container } = renderWithApi(<Categories />, routes);
    const foodRow = (await screen.findByText('Food')).closest('tr')!;
    const homeRow = screen.getByText('Home').closest('tr')!;
    expect(within(foodRow).getByText('FOO')).toBeInTheDocument();
    expect(foodRow.querySelector('.category-dot')).toHaveStyle({ background: 'rgb(224, 122, 46)' });
    expect(homeRow.querySelector('.category-dot')).toBeNull();
    expect(within(homeRow).getByText('HOM')).toBeInTheDocument();
    expect(container.querySelectorAll('.category-dot')).toHaveLength(1);
  });

  it('picks a preset colour for a new category and saves it', async () => {
    const user = userEvent.setup();
    const { requests } = renderWithApi(<Categories />, routes);
    await user.click(await screen.findByRole('button', { name: '+ New category' }));
    // A new category starts without a colour.
    expect(screen.getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '#e07a2e' }));
    expect(screen.getByRole('button', { name: '#e07a2e' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'false');
    await user.type(screen.getByLabelText('Name'), 'Fun');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          path: '/api/v1/categories',
          body: expect.objectContaining({ name: 'Fun', color: '#e07a2e' }),
        }),
      ),
    );
  });

  it('sends a custom colour typed into the picker', async () => {
    const user = userEvent.setup();
    const { requests } = renderWithApi(<Categories />, routes);
    await user.click(await screen.findByRole('button', { name: '+ New category' }));
    const custom = screen.getByLabelText('Custom colour');
    fireEvent.change(custom, { target: { value: '#123456' } });
    // No preset matches the custom colour, so nothing is ticked.
    const picker = custom.closest<HTMLElement>('.color-picker')!;
    expect(within(picker).getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(picker).queryAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(0);
    await user.type(screen.getByLabelText('Name'), 'Fun');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          path: '/api/v1/categories',
          body: expect.objectContaining({ name: 'Fun', color: '#123456' }),
        }),
      ),
    );
  });

  it('clears the colour of a category from the edit form', async () => {
    const user = userEvent.setup();
    const { requests } = renderWithApi(<Categories />, routes);
    const foodRow = (await screen.findByText('Food')).closest('tr')!;
    await user.click(within(foodRow).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
    // The saved colour is ticked in the form.
    expect(screen.getByRole('button', { name: '#e07a2e' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'None' }));
    expect(screen.getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '#e07a2e' })).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          path: '/api/v1/categories/1',
          body: expect.objectContaining({ name: 'Food', color: null }),
        }),
      ),
    );
  });
});