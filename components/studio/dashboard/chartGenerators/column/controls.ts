export interface ColumnControls {
  barSize: number;
  showLabels: boolean;
  showTooltip: boolean;
  opacity: number;
}

export const COLUMN_CONTROL_DEFAULTS: ColumnControls = {
  barSize: 40,
  showLabels: false,
  showTooltip: true,
  opacity: 90,
};
