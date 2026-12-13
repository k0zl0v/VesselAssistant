/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SessionGate } from '../SessionGate';
import { en } from '../../i18n/en';
import { openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import { AppError } from '../../services/errors';

describe('SessionGate (FR-10: name and role at every launch)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    db = await openTestDb({ session: null });
  });

  afterEach(() => {
    db.close();
  });

  function mount(onStarted = vi.fn()) {
    const view = render(
      <SessionGate openDb={async () => db} onStarted={onStarted}>
        <p>APP CONTENT</p>
      </SessionGate>,
    );
    return { ...view, onStarted };
  }

  async function sessionRows() {
    return db.select<{ operator_name: string; operator_role: string }>(
      `SELECT operator_name, operator_role FROM app_session`,
    );
  }

  it('does not render children before start()', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: en['session.title'] })).toBeInTheDocument();
    expect(screen.queryByText('APP CONTENT')).toBeNull();
  });

  it('empty name → session.name_required, nothing written, children hidden', async () => {
    const user = userEvent.setup();
    const { onStarted } = mount();
    await user.type(await screen.findByLabelText(en['session.name']), '   ');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));

    expect(screen.getByText(en['session.name_required'])).toBeInTheDocument();
    expect(await sessionRows()).toEqual([]);
    expect(screen.queryByText('APP CONTENT')).toBeNull();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('name + role → app_session row written, children rendered, onStarted called once; operator and viewer have no PIN field', async () => {
    const user = userEvent.setup();
    const { onStarted } = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Ivan Petrov');
    await user.selectOptions(screen.getByLabelText(en['session.role']), en['session.role.viewer']);
    expect(screen.queryByLabelText(en['session.pin'])).toBeNull();
    await user.click(screen.getByRole('button', { name: en['session.start'] }));

    expect(await screen.findByText('APP CONTENT')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: en['session.title'] })).toBeNull();
    expect(await sessionRows()).toEqual([{ operator_name: 'Ivan Petrov', operator_role: 'viewer' }]);
    expect(onStarted).toHaveBeenCalledOnce();
    expect(onStarted.mock.calls[0]![0]).toMatchObject({ operator_name: 'Ivan Petrov', operator_role: 'viewer' });
  });

  it('ADR-0012: a supervisor without a PIN set by the administrator is not let in', async () => {
    const user = userEvent.setup();
    const { onStarted } = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Ivan Petrov');
    await user.selectOptions(screen.getByLabelText(en['session.role']), en['session.role.supervisor']);
    expect(screen.getByTestId('session-pin-hint')).toHaveTextContent(en['session.pin_hint']);
    await user.type(screen.getByLabelText(en['session.pin']), '1234');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No PIN is set for Ivan Petrov in this role.');
    expect(screen.queryByText('APP CONTENT')).toBeNull();
    expect(await sessionRows()).toEqual([]);
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('ADR-0012: the first administrator sets the PIN twice; afterwards only the right PIN lets the administrator in', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Капитан');
    await user.selectOptions(screen.getByLabelText(en['session.role']), en['session.role.admin']);
    expect(screen.getByTestId('session-pin-hint')).toHaveTextContent(en['session.pin_first_admin']);
    await user.type(screen.getByLabelText(en['session.pin']), '4826');
    await user.type(screen.getByLabelText(en['session.pin_confirm']), '4827');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    expect(screen.getByRole('alert')).toHaveTextContent(en['session.pin_mismatch']);
    expect(await db.select(`SELECT * FROM role_pins`)).toEqual([]);

    await user.clear(screen.getByLabelText(en['session.pin_confirm']));
    await user.type(screen.getByLabelText(en['session.pin_confirm']), '4826');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    await screen.findByText('APP CONTENT');
    expect(await sessionRows()).toEqual([{ operator_name: 'Капитан', operator_role: 'admin' }]);
    first.unmount();

    const { onStarted } = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Капитан');
    await user.selectOptions(screen.getByLabelText(en['session.role']), en['session.role.admin']);
    expect(screen.queryByLabelText(en['session.pin_confirm'])).toBeNull();
    const pin = screen.getByLabelText<HTMLInputElement>(en['session.pin']);
    expect(pin.type).toBe('password');
    await user.type(pin, '0000');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong PIN. Attempts left before a lockout: 4.');
    expect(pin.value).toBe('');
    expect(onStarted).not.toHaveBeenCalled();

    await user.type(pin, '4826');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    expect(await screen.findByText('APP CONTENT')).toBeInTheDocument();
    expect(onStarted).toHaveBeenCalledOnce();
  });

  it('H-31: a remount asks again with an empty name and the operator role; the last sign-in is shown, not pre-filled', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Ivan Petrov');
    await user.selectOptions(screen.getByLabelText(en['session.role']), en['session.role.admin']);
    await user.type(screen.getByLabelText(en['session.pin']), '4826');
    await user.type(screen.getByLabelText(en['session.pin_confirm']), '4826');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    await screen.findByText('APP CONTENT');
    first.unmount();

    mount();
    const name = await screen.findByLabelText<HTMLInputElement>(en['session.name']);
    expect(await screen.findByTestId('session-last-login')).toHaveTextContent(/Ivan Petrov \(Administrator\)/);
    expect(name.value).toBe('');
    expect(screen.getByLabelText<HTMLSelectElement>(en['session.role']).value).toBe('operator');
    expect(screen.queryByText('APP CONTENT')).toBeNull();

    // The recent operators are one click away, the role still has to be chosen.
    await user.click(screen.getByTestId('session-recent-Ivan Petrov'));
    expect(name.value).toBe('Ivan Petrov');
    expect(screen.getByLabelText<HTMLSelectElement>(en['session.role']).value).toBe('operator');
  });

  it('shift handover: the next operator sees what the previous watch changed, grouped by operator and table', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Ivan Petrov');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    await screen.findByText('APP CONTENT');
    first.unmount();
    // Ivan's watch: one vessel and one cargo written under his session.
    await db.execute(`INSERT INTO vessels (id, name) VALUES ('v-h', 'NORD STAR')`);
    await db.execute(`INSERT INTO cargoes (id, name) VALUES ('c-h', 'SFM')`);
    await db.execute(`UPDATE cargoes SET name = 'SFM 2' WHERE id = 'c-h'`);

    mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Olga Sidorova');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    await screen.findByText('APP CONTENT');
    const panel = await screen.findByTestId('shift-handover');
    expect(panel).toHaveTextContent('Ivan Petrov: 3 changes');
    expect(panel).toHaveTextContent(`${en['audit.entity.cargoes']} · ${en['session.handover.action.insert']}: 1`);
    expect(panel).toHaveTextContent(`${en['audit.entity.cargoes']} · ${en['session.handover.action.update']}: 1`);
    expect(panel).toHaveTextContent(`${en['audit.entity.vessels']} · ${en['session.handover.action.insert']}: 1`);
    await user.click(screen.getByTestId('shift-handover-dismiss'));
    expect(screen.queryByTestId('shift-handover')).toBeNull();
  });

  it('shift handover: nothing is shown when the same operator signs in again or nobody else changed anything', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Ivan Petrov');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    await screen.findByText('APP CONTENT');
    first.unmount();
    await db.execute(`INSERT INTO vessels (id, name) VALUES ('v-s', 'NORD STAR')`);

    mount();
    await user.type(await screen.findByLabelText(en['session.name']), 'Ivan Petrov');
    await user.click(screen.getByRole('button', { name: en['session.start'] }));
    await screen.findByText('APP CONTENT');
    expect(screen.queryByTestId('shift-handover')).toBeNull();
  });

  it('S-22: given a database written by a newer build, when the app starts, then the sign-in form is replaced by the refusal and nothing can be started', async () => {
    const openDb = vi.fn(async () => {
      throw new AppError('db.schema_newer', { db_version: 18, app_version: 17 });
    });
    render(
      <SessionGate openDb={openDb}>
        <p>APP CONTENT</p>
      </SessionGate>,
    );

    const alert = await screen.findByTestId('schema-newer');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('18');
    expect(alert).toHaveTextContent('17');
    expect(screen.queryByLabelText(en['session.name'])).toBeNull();
    expect(screen.queryByRole('button', { name: en['session.start'] })).toBeNull();
    expect(screen.queryByText('APP CONTENT')).toBeNull();
  });
});
