/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '../../i18n/en';
import { __resetForTests } from '../../i18n/index';
import type { CheckOutcome, DownloadEvent, PendingUpdate, UpdaterHost } from '../../services/UpdateService';
import { NavigationProvider, type Screen } from '../../shell/navigation';
import { UpdateNotice } from '../../shell/UpdateNotice';
import { UpdatePanel } from '../UpdatePanel';

vi.mock('../../errorReporting', () => ({ reportError: vi.fn(async () => undefined) }));

// S-25 (PROJ-0021/09): «О программе» → «Проверить обновления»; a notice at start when a new version
// is out; no connection is a calm message, never an error panel.

function pending(downloadAndInstall: PendingUpdate['downloadAndInstall'] = async () => undefined): PendingUpdate {
  return {
    version: '0.3.1',
    currentVersion: '0.3.0',
    notes: 'Fixes the SOF export.',
    date: '2027-01-10T09:00:00Z',
    downloadAndInstall,
  };
}

function updater(check: UpdaterHost['check']): UpdaterHost & { relaunch: ReturnType<typeof vi.fn> } {
  return { check, relaunch: vi.fn(async () => undefined) } as UpdaterHost & { relaunch: ReturnType<typeof vi.fn> };
}

const NOTHING_AT_START = async (): Promise<CheckOutcome> => ({ kind: 'offline', details: 'error sending request' });

afterEach(() => __resetForTests());

describe('UpdatePanel on the About screen (S-25)', () => {
  it('S-25: given version 0.3.1 published over 0.3.0, when «Check for updates» is pressed, then both versions and the notes show; install reports progress, installs and restarts', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    const install = vi.fn(
      (onEvent: (e: DownloadEvent) => void) =>
        new Promise<void>((resolve) => {
          onEvent({ event: 'Started', data: { contentLength: 1000 } });
          onEvent({ event: 'Progress', data: { chunkLength: 420 } });
          release = resolve;
        }),
    );
    const host = updater(async () => pending(install));
    render(<UpdatePanel host={host} startup={NOTHING_AT_START} />);

    await user.click(screen.getByTestId('update-check'));

    const status = await screen.findByTestId('update-available');
    expect(status).toHaveTextContent('Version 0.3.1 is available (installed: 0.3.0).');
    expect(screen.getByTestId('update-notes')).toHaveTextContent('Fixes the SOF export.');
    await user.click(screen.getByTestId('update-install'));
    expect(await screen.findByTestId('update-progress')).toHaveTextContent('Downloading: 42%');
    expect(screen.getByTestId('update-install')).toBeDisabled();
    expect(host.relaunch).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(host.relaunch).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('update-progress')).toHaveTextContent(en['updates.installing']);
  });

  it('S-25: given the installed version is the latest, when checked, then «This is the latest version» shows', async () => {
    const user = userEvent.setup();
    render(<UpdatePanel host={updater(async () => null)} startup={NOTHING_AT_START} />);
    await user.click(screen.getByTestId('update-check'));
    expect(await screen.findByTestId('update-status')).toHaveTextContent(en['updates.up_to_date']);
  });

  it('S-25: given no internet, when checked, then a calm message says work goes on and the update can come from a USB stick — no error panel', async () => {
    const user = userEvent.setup();
    const host = updater(async () => Promise.reject('error sending request for url (https://github.com/x/latest.json)'));
    render(<UpdatePanel host={host} startup={NOTHING_AT_START} />);
    await user.click(screen.getByTestId('update-check'));

    const status = await screen.findByTestId('update-status');
    expect(status).toHaveTextContent(en['updates.offline']);
    expect(status).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('update-check')).toBeEnabled();
  });

  it('given no latest.json published yet, when checked, then a calm «no update information» message, no error panel', async () => {
    const user = userEvent.setup();
    render(
      <UpdatePanel
        host={updater(async () => Promise.reject('Could not fetch a valid release JSON from the remote'))}
        startup={NOTHING_AT_START}
      />,
    );
    await user.click(screen.getByTestId('update-check'));
    expect(await screen.findByTestId('update-status')).toHaveTextContent(en['updates.unavailable']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('given the connection drops during the download, when installing, then the calm offline message replaces the progress and nothing restarts', async () => {
    const user = userEvent.setup();
    const host = updater(async () => pending(async () => Promise.reject('error sending request for url (x)')));
    render(<UpdatePanel host={host} startup={NOTHING_AT_START} />);
    await user.click(screen.getByTestId('update-check'));
    await user.click(await screen.findByTestId('update-install'));
    expect(await screen.findByTestId('update-status')).toHaveTextContent(en['updates.offline']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(host.relaunch).not.toHaveBeenCalled();
  });

  it('given a package whose signature does not verify, when installing, then the error panel names the failure with details and nothing restarts', async () => {
    const user = userEvent.setup();
    const host = updater(async () => pending(async () => Promise.reject('signature verification failed')));
    render(<UpdatePanel host={host} startup={NOTHING_AT_START} />);
    await user.click(screen.getByTestId('update-check'));
    await user.click(await screen.findByTestId('update-install'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en['updates.failed']);
    expect(alert).toHaveTextContent('signature verification failed');
    expect(host.relaunch).not.toHaveBeenCalled();
  });

  it('S-25: given the start-up check already found 0.3.1, when About opens, then the update shows without a second request', async () => {
    const check = vi.fn(async () => null);
    render(<UpdatePanel host={updater(check)} startup={async () => ({ kind: 'available', update: pending() })} />);
    expect(await screen.findByTestId('update-available')).toHaveTextContent('0.3.1');
    expect(check).not.toHaveBeenCalled();
  });
});

describe('UpdateNotice at start (S-25)', () => {
  function mount(startup: () => Promise<CheckOutcome>) {
    const navigate = vi.fn((_: Screen) => undefined);
    render(
      <NavigationProvider value={{ screen: 'load-plan', navigate }}>
        <UpdateNotice startup={startup} />
      </NavigationProvider>,
    );
    return navigate;
  }

  it('S-25: given a new version at start, when the shell opens, then an unobtrusive notice names it; «Details» opens About, «Later» hides it', async () => {
    const user = userEvent.setup();
    const navigate = mount(async () => ({ kind: 'available', update: pending() }));
    const notice = await screen.findByTestId('update-notice');
    expect(notice).toHaveTextContent('Version 0.3.1 of VesselAssistant is available.');
    expect(notice).toHaveAttribute('role', 'status');
    await user.click(screen.getByTestId('update-notice-open'));
    expect(navigate).toHaveBeenCalledWith('about');
    await user.click(screen.getByTestId('update-notice-dismiss'));
    expect(screen.queryByTestId('update-notice')).toBeNull();
  });

  it.each<CheckOutcome>([
    { kind: 'offline', details: 'error sending request' },
    { kind: 'unavailable', details: 'Could not fetch a valid release JSON from the remote' },
    { kind: 'failed', details: 'signature verification failed' },
    { kind: 'up_to_date' },
  ])('S-25: given the start-up check ends $kind, when the shell opens, then nothing is shown', async (outcome) => {
    let settled = false;
    mount(async () => {
      settled = true;
      return outcome;
    });
    await waitFor(() => expect(settled).toBe(true));
    await Promise.resolve();
    expect(screen.queryByTestId('update-notice')).toBeNull();
  });
});
