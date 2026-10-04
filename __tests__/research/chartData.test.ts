import { it, expect } from 'vitest';
import { computeWidgetChartData } from '@/components/studio/dashboard/chartData';
import { createShelfState, DEFAULT_MARKS, type DashboardWidget } from '@/components/studio/dashboard/types';
import { scientificCode } from '@/components/studio/dashboard/chartGenerators/shared/scientific';
it('renders all scientific observations with filters, exact epochs, zeros and missing values', () => {
  const shelves = createShelfState(); shelves.columns = [{ id: 'epoch', name: 'epoch', type: 'dimension' }]; shelves.rows = [{ id: 'loss', name: 'loss', type: 'measure', agg: 'avg' }];
  const widget: DashboardWidget = { id: 'chart', datasetId: 'data', chartType: 'line', shelves, marks: { ...DEFAULT_MARKS, scientific: { numericX: true } }, x: 0, y: 0, width: 400, height: 300 };
  const records = Array.from({ length: 6001 }, (_, i) => ({ epoch: i * 2, loss: i === 1 ? null : i }));
  const context = { parameters: [], calculatedFields: [], sources: [], aggregateCache: {}, datasetCache: { data: { name: 'Measured', headers: ['epoch', 'loss'], rows: [], records } }, conditionsFor: () => [] };
  const original = computeWidgetChartData(widget, context); expect(original.chartData).toHaveLength(6001); expect(original.chartData[0]).toEqual({ name: '0', loss: 0 }); expect(original.chartData[1]).toEqual({ name: '2' });
  const filtered = computeWidgetChartData(widget, { ...context, conditionsFor: () => [{ id: 'filter', field: 'epoch', fieldType: 'measure', op: 'gte', numValue: 11998, scope: 'visual' }] });
  expect(filtered.chartData).toEqual([{ name: '11998', loss: 5999 }, { name: '12000', loss: 6000 }]);
});
it('uses the chosen heatmap palette and rejects invalid logarithmic domains explicitly', () => {
  const heatmap = scientificCode('heatmap', [{ name: 'actual', class_0: 1 }], { measureKeys: ['class_0'], groupByKey: 'name', scientific: { numericX: false, sharedDomain: [0, 1] }, palette: ['#000000', '#ff0000'] });
  expect(heatmap).toContain('interpolateRgbBasis(COLORS'); expect(heatmap).toContain('#ff0000');
  const line = scientificCode('line', [{ name: '0', loss: 1 }], { measureKeys: ['loss'], groupByKey: 'name', scientific: { numericX: true, logX: true } });
  expect(line).toContain('Log axes require positive observations');
});
