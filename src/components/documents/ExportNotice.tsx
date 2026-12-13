import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useState } from 'react';
import { useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import type { DocumentRevision } from '../../services/DocumentRevisionService';
import { Icon } from '../ui/Icon';
import '../../styles/input.css';

interface Props {
  revision: DocumentRevision;
  onDismiss: () => void;
  testId: string;
}

/**
 * «Файл сохранён» after an export (PROJ-0021/04, Research/06 H-27, I-14): the file, its
 * revision and «Показать в папке» right next to the button that exported it — the Load Plan
 * export used to finish without a word.
 */
export function ExportNotice({ revision, onDismiss, testId }: Props) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const path = revision.local_file_path;
  const file = revision.file_name ?? path ?? '';
  return (
    <div className="banner banner-positive export-notice" role="status" data-testid={testId}>
      <Icon name="check" size={14} />
      <span className="export-notice-text">
        <span title={path ?? undefined}>{t('export.notice.saved', { file })}</span>
        {' · '}
        <span className="mono">{t('export.notice.revision', { revision: revision.revision })}</span>
      </span>
      {path && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={async () => {
            setError(null);
            try {
              await revealItemInDir(path);
            } catch (e) {
              setError(describeError(e));
            }
          }}
          data-testid={`${testId}-reveal`}
        >
          {t('export.notice.reveal')}
        </button>
      )}
      <button
        type="button"
        className="btn btn-icon btn-quiet btn-sm"
        onClick={onDismiss}
        aria-label={t('export.notice.dismiss')}
        data-testid={`${testId}-dismiss`}
      >
        <Icon name="close" size={13} />
      </button>
      {error && (
        <span className="field-error" role="alert" data-testid={`${testId}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}
