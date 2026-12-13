/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RolePinsPanel } from '../RolePinsPanel';
import { en } from '../../i18n/en';
import { openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import { SessionService } from '../../services/SessionService';

const FAST = { iterations: 1_000 };

describe('RolePinsPanel (ADR-0012): the administrator manages role PINs', () => {
  let db: NodeDb;

  beforeEach(async () => {
    db = await openTestDb({ session: null });
  });

  afterEach(() => {
    db.close();
  });

  const mount = () => render(<RolePinsPanel openDb={async () => db} />);
  const signIn = (name: string, role: 'admin' | 'supervisor' | 'operator', pin?: string) =>
    new SessionService(db, FAST).start({ operator_name: name, operator_role: role, pin });

  it('is hidden from an operator and from an administrator row that did not pass the PIN check', async () => {
    await signIn('Анна', 'operator');
    const { container, unmount } = mount();
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toBeEmptyDOMElement();
    unmount();

    await db.execute(`UPDATE app_session SET operator_role = 'admin' WHERE id = 1`);
    const second = mount();
    await new Promise((r) => setTimeout(r, 50));
    expect(second.container).toBeEmptyDOMElement();
  });

  it('the administrator sets a supervisor PIN (only its hash is stored), then removes it; the last administrator PIN stays', async () => {
    await signIn('Капитан', 'admin', '4826');
    const user = userEvent.setup();
    mount();
    const panel = await screen.findByTestId('role-pins-panel');
    expect(within(panel).getByTestId('role-pin-admin-Капитан')).toBeInTheDocument();

    await user.type(within(panel).getByLabelText(en['pins.form.name']), 'Петров');
    await user.type(within(panel).getByLabelText(en['pins.form.pin']), '1357');
    await user.type(within(panel).getByLabelText(en['pins.form.confirm']), '1358');
    await user.click(within(panel).getByTestId('role-pins-save'));
    expect(within(panel).getByRole('alert')).toHaveTextContent(en['session.pin_mismatch']);

    await user.type(within(panel).getByLabelText(en['pins.form.pin']), '1357');
    await user.type(within(panel).getByLabelText(en['pins.form.confirm']), '1357');
    await user.click(within(panel).getByTestId('role-pins-save'));
    expect(await within(panel).findByTestId('role-pins-done')).toHaveTextContent('PIN saved for Петров (Supervisor).');
    expect(within(panel).getByTestId('role-pin-supervisor-Петров')).toBeInTheDocument();

    const [stored] = await db.select<{ hash: string }>(`SELECT hash FROM role_pins WHERE person_name = 'Петров'`);
    expect(stored!.hash).not.toContain('1357');

    await user.click(within(within(panel).getByTestId('role-pin-supervisor-Петров')).getByRole('button', { name: en['pins.remove'] }));
    expect(await within(panel).findByTestId('role-pins-done')).toHaveTextContent('PIN removed for Петров (Supervisor).');
    expect(within(panel).queryByTestId('role-pin-supervisor-Петров')).toBeNull();

    // The last administrator PIN stays.
    await user.click(within(within(panel).getByTestId('role-pin-admin-Капитан')).getByRole('button', { name: en['pins.remove'] }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent(en['error.pin.last_admin']);
  });
});
