import { useT } from '../../i18n';
import { DOC_LANGS, type DocLang } from '../../services/documents/text';

interface Props {
  value: DocLang;
  onChange: (lang: DocLang) => void;
}

/** NFR-13: the language of the exported document, independent of the UI language (default: the UI one). */
export function DocLangPicker({ value, onChange }: Props) {
  const t = useT();
  return (
    <span className="doc-lang">
      <span className="doc-lang-label" id="doc-lang-label">
        {t('documents.lang.label')}
      </span>
      <span className="segmented" role="group" aria-labelledby="doc-lang-label" data-testid="doc-lang">
        {DOC_LANGS.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={value === l}
            onClick={() => onChange(l)}
            data-testid={`doc-lang-${l}`}
          >
            {l.toUpperCase()}
          </button>
        ))}
      </span>
    </span>
  );
}
