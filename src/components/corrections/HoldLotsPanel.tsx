import '../../styles/corrections.css';
import { formatTons, roundTo3 } from '../../calc/round';
import { useT } from '../../i18n';
import type { LayerView } from '../../services/DischargeHistory';

interface Props {
  holdNo: number;
  /** Layers of the hold, top first (as `listLayers` returns them). */
  lots: LayerView[];
  onCorrect: (lot: LayerView) => void;
  onReverse: (lot: LayerView) => void;
}

/** Something was written off the layer: its lot is locked until those discharges are reversed. */
export const isDischargedFrom = (l: LayerView): boolean => roundTo3(l.loaded_tons - l.remaining_tons) > 0;

/** The lots of the selected hold with «Исправить» and «Сторно» (PROJ-0021/03). */
export function HoldLotsPanel({ holdNo, lots, onCorrect, onReverse }: Props) {
  const t = useT();
  return (
    <section className="table-card hold-lots" aria-labelledby="hold-lots-heading" data-testid="hold-lots">
      <div className="refs-card-head">
        <h2 id="hold-lots-heading" className="card-title">
          {t('corr.lots.title', { no: holdNo })}
        </h2>
        <span className="card-subtitle">{t('corr.lots.subtitle')}</span>
      </div>
      {lots.length === 0 ? (
        <p className="hold-lots-empty">{t('corr.lots.empty')}</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('corr.lots.col.layer')}</th>
              <th>{t('corr.lots.col.source')}</th>
              <th>{t('corr.lots.col.cargo')}</th>
              <th className="num">{t('corr.lots.col.loaded')}</th>
              <th className="num">{t('corr.lots.col.remain')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lots.map((l) => {
              const locked = isDischargedFrom(l);
              return (
                <tr key={l.id} data-testid={`hold-lot-${l.load_sequence}`}>
                  <td className="mono">{t('layers.layer', { n: l.load_sequence })}</td>
                  <td>{l.source_vessel}</td>
                  <td>{l.cargo_name}</td>
                  <td className="num">{formatTons(l.loaded_tons)}</td>
                  <td className="num">{formatTons(l.remaining_tons)}</td>
                  <td className="hold-lots-actions">
                    {locked ? (
                      <span className="muted hold-lots-locked" data-testid="hold-lot-locked">
                        {t('corr.lots.locked')}
                      </span>
                    ) : (
                      <>
                        <button type="button" className="btn btn-sm" onClick={() => onCorrect(l)} data-testid="hold-lot-correct">
                          {t('corr.lots.correct')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger-outline"
                          onClick={() => onReverse(l)}
                          data-testid="hold-lot-storno"
                        >
                          {t('corr.lots.storno')}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
