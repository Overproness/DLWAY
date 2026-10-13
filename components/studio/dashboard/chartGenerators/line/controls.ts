// Returns an HTML string for the line chart control panel
// injected above the iframe in ChartArea (future use)
// For now this is a spec / hook for when controls move outside the iframe

export interface LineControls {
  smoothing: number;      // 0–1
  showArea: boolean;
  showDots: boolean;
  showLabels: boolean;
  showTooltip: boolean;
  opacity: number;
}

export const LINE_CONTROL_DEFAULTS: LineControls = {
  smoothing: 0.5,
  showArea: true,
  showDots: true,
  showLabels: false,
  showTooltip: true,
  opacity: 90,
};