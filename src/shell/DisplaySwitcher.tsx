import { useT } from '../i18n';
import { SCALES, THEMES, setTheme, stepScale, useDisplay } from './display';

/** Rail footer: day / night / contrast theme and the 100 / 115 / 130 % UI scale. */
export function DisplaySwitcher() {
  const t = useT();
  const { theme, scale } = useDisplay();
  return (
    <div className="display-switcher">
      <span className="rail-pills" role="group" aria-label={t('display.theme_label')}>
        {THEMES.map((th) => (
          <button
            key={th}
            type="button"
            className={`lang-pill ${theme === th ? 'active' : ''}`}
            aria-pressed={theme === th}
            onClick={() => setTheme(th)}
            data-testid={`display-theme-${th}`}
          >
            {t(`display.theme.${th}`)}
          </button>
        ))}
      </span>
      <span className="rail-pills" role="group" aria-label={t('display.scale_label')}>
        <button
          type="button"
          className="lang-pill"
          onClick={() => stepScale(-1)}
          disabled={scale === SCALES[0]}
          aria-label={t('display.scale_down')}
          title={t('display.scale_down')}
          data-testid="display-scale-down"
        >
          {t('display.scale_down_glyph')}
        </button>
        <output className="display-scale-value mono" aria-live="polite" data-testid="display-scale-value">
          {t('display.scale_value', { percent: scale })}
        </output>
        <button
          type="button"
          className="lang-pill"
          onClick={() => stepScale(1)}
          disabled={scale === SCALES[SCALES.length - 1]}
          aria-label={t('display.scale_up')}
          title={t('display.scale_up')}
          data-testid="display-scale-up"
        >
          {t('display.scale_up_glyph')}
        </button>
      </span>
    </div>
  );
}
