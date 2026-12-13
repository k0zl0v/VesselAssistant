/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';

function FormDialogUnderTest({ onClose, dirty }: { onClose: () => void; dirty?: boolean }) {
  const [tons, setTons] = useState('');
  return (
    <Dialog title="Партия" onClose={onClose} testId="d" dirty={dirty}>
      <label htmlFor="t">Тонны</label>
      <input id="t" value={tons} onChange={(e) => setTons(e.target.value)} data-testid="tons" />
    </Dialog>
  );
}

const backdrop = () => screen.getByTestId('d').parentElement!;

describe('Dialog: a filled form is not lost to one slip (PROJ-0021/04, Research/06 H-4)', () => {
  beforeEach(() => setLang('ru'));
  afterEach(() => {
    cleanup();
    __resetForTests();
  });

  it('an untouched form closes on Escape at once', async () => {
    const onClose = vi.fn();
    render(<FormDialogUnderTest onClose={onClose} />);
    await userEvent.setup().keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('Escape on a form with typed data asks; «Продолжить ввод» keeps the data, «Отбросить» closes', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<FormDialogUnderTest onClose={onClose} />);
    await user.type(screen.getByTestId('tons'), '1200');

    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('dialog-discard').textContent).toContain(ru['ui.dialog.discard.text']);

    await user.click(screen.getByTestId('dialog-discard-cancel'));
    expect(screen.queryByTestId('dialog-discard')).toBeNull();
    expect(screen.getByTestId<HTMLInputElement>('tons').value).toBe('1200');

    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('dialog-discard-confirm'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('Escape while the question is shown means «keep editing», not a second step to losing the data', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<FormDialogUnderTest onClose={onClose} />);
    await user.type(screen.getByTestId('tons'), '5');
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('dialog-discard')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the × button asks the same question for typed data', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<FormDialogUnderTest onClose={onClose} />);
    await user.type(screen.getByTestId('tons'), '7');
    await user.click(screen.getByRole('button', { name: ru['ui.dialog.close'] }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('dialog-discard')).toBeInTheDocument();
  });

  it('a click beside a form never closes it, filled or not', async () => {
    const onClose = vi.fn();
    render(<FormDialogUnderTest onClose={onClose} />);
    fireEvent.mouseDown(backdrop());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('tons'), { target: { value: '9' } });
    fireEvent.mouseDown(backdrop());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('dialog-discard')).toBeNull();
  });

  it('a dialog without input fields still closes on a click beside it', () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Пусто" onClose={onClose} testId="d">
        <p>Нет груза</p>
      </Dialog>,
    );
    fireEvent.mouseDown(backdrop());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('an explicit dirty={false} (a form that reset itself after a save) closes without asking', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<FormDialogUnderTest onClose={onClose} dirty={false} />);
    await user.type(screen.getByTestId('tons'), '1');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
