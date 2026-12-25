export type VoyageStatus = 'open' | 'closed';

/** FR-19 wheat protein grades; migration 0005 enforces the same set in SQLite. */
export const PROTEIN_ALLOWED: readonly number[] = [10.5, 11.5, 12.5, 13.5];

export interface Voyage {
  id: string;
  vessel_id: string;
  voyage_no: string;
  loading_port_id: string | null;
  discharging_port_id: string | null;
  status: VoyageStatus;
  arrived_at: string | null;
  nor_at: string | null;
  berthed_at: string | null;
  operations_started_at: string | null;
  operations_ended_at: string | null;
  departed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateVoyageInput {
  vessel_id: string;
  voyage_no: string;
  loading_port_id?: string | null;
  discharging_port_id?: string | null;
}

export interface CargoLot {
  id: string;
  voyage_id: string;
  source_vessel: string;
  cargo_id: string;
  hold_id: string;
  protein_percent: number | null;
  sf: number;
  planned_tons: number;
  loaded_tons: number;
  bl_no: string | null;
  load_sequence: number;
  loaded_at: string;
}

export interface AddLotInput {
  voyage_id: string;
  source_vessel: string;
  cargo_id: string;
  hold_id: string;
  protein_percent?: number | null;
  sf: number;
  planned_tons: number;
  loaded_tons: number;
  bl_no?: string | null;
  loaded_at?: string;
  /** Date of the loading in the local time of the port; `loaded_at` is an instant in UTC and may be of the day before. */
  event_date?: string;
  /**
   * If true, the operator has confirmed they want to load past the
   * hold's FillPercent capacity (AT-05 / TZ §8 rule 2). Defaults to
   * false; the service throws `AppError('lot.add_overload')` when the lot would
   * overshoot capacity and this flag is unset.
   */
  acknowledge_overload?: boolean;
}

export interface CargoLayerRow {
  id: string;
  cargo_lot_id: string;
  voyage_id: string;
  hold_id: string;
  source_vessel: string;
  loaded_tons: number;
  remaining_tons: number;
  load_sequence: number;
  layer_status: 'active' | 'depleted';
}

export interface AvailableBySource {
  source_vessel: string;
  remaining_tons: number;
}

export interface DischargeInput {
  voyage_id: string;
  hold_id: string;
  tons: number;
  event_date: string;
  time_from?: string | null;
  time_to?: string | null;
  description?: string | null;
}

export interface DischargeResult {
  operation_id: string;
  allocations: {
    cargo_layer_id: string;
    cargo_lot_id: string;
    source_vessel: string;
    discharged_tons: number;
  }[];
}
