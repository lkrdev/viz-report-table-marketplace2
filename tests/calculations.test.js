/** @jest-environment jsdom */
import { VisPluginTableModel } from '../src/vis_table_plugin';
import { INDEX_COLUMN } from '../src/constants';

const makeField = (name, label, extra = {}) => ({
  name,
  label,
  label_short: label,
  type: 'string',
  is_numeric: false,
  ...extra,
});

const makeMeasure = (name, label, extra = {}) => ({
  name,
  label,
  label_short: label,
  type: 'sum',
  is_numeric: true,
  value_format: '#,##0',
  ...extra,
});

const makeResponse = ({
  dimensions = [],
  measures = [],
  pivots = [],
  pivotFields = [],
  sorts = [],
  totals_data,
  subtotals_data,
  subtotal_sets,
  truncated,
  has_row_totals = false,
}) => ({
  fields: {
    dimension_like: dimensions,
    measure_like: measures,
    pivots: pivotFields,
  },
  pivots,
  sorts,
  ...(totals_data !== undefined ? { totals_data } : {}),
  ...(subtotals_data !== undefined ? { subtotals_data } : {}),
  ...(subtotal_sets !== undefined ? { subtotal_sets } : {}),
  ...(truncated !== undefined ? { truncated } : {}),
  has_row_totals,
});

describe('calculations.js baseline coverage', () => {
  describe('buildTotals and calculateOthers', () => {
    const dims = [makeField('sales.region', 'Region')];
    const measures = [
      makeMeasure('sales.revenue', 'Revenue', { value_format: '$#,##0' }),
      makeMeasure('sales.avg_price', 'Avg Price', { type: 'average', value_format: '$#,##0.00' }),
      makeMeasure('sales.customers', 'Customers', { type: 'count_distinct', value_format: '#,##0' }),
    ];

    const rows = [
      {
        'sales.region': { value: 'North' },
        'sales.revenue': { value: 6000, rendered: '$6,000' },
        'sales.avg_price': { value: 20, rendered: '$20.00' },
        'sales.customers': { value: 100, rendered: '100' },
      },
      {
        'sales.region': { value: 'South' },
        'sales.revenue': { value: 4000, rendered: '$4,000' },
        'sales.avg_price': { value: 30, rendered: '$30.00' },
        'sales.customers': { value: 80, rendered: '80' },
      },
    ];

    it('builds totals with html rendering fallback, links, reportIn scaling, and calculateOthers', () => {
      const qr = makeResponse({
        dimensions: dims,
        measures,
        truncated: true,
        totals_data: {
          'sales.revenue': {
            value: 15000,
            html: '<b>$15,000</b>',
            links: [{ label: 'Drill', url: '/drill' }],
          },
          'sales.avg_price': { value: 35, rendered: '$35.00' },
          'sales.customers': { value: 210, rendered: '210' },
        },
      });

      const model = new VisPluginTableModel(rows, qr, {
        calculateOthers: true,
        useUnit: true,
        'reportIn|sales.revenue': '1000',
        'unit|sales.revenue': '$',
      });

      const totalRow = model.data.find(r => r.type === 'total');
      expect(totalRow).toBeDefined();
      expect(totalRow.data['sales.region'].value).toBe('TOTAL');
      expect(totalRow.data['sales.revenue'].value).toBe(15);
      expect(totalRow.data['sales.revenue'].rendered).toBe('$15');
      expect(totalRow.data['sales.revenue'].links[0].type).toBe('measure_default');

      const othersRow = model.data.find(r => r.id === 'Others');
      expect(othersRow).toBeDefined();
      expect(othersRow.data['sales.region'].value).toBe('Others');
      // Scaled total (15) minus unscaled leaf sum (10000) for sum measure; estimate average for non-additive measures
      expect(othersRow.data['sales.avg_price'].value).toBe(30);
      expect(othersRow.data['sales.avg_price'].cell_style).toContain('estimate');
      expect(othersRow.data['sales.customers'].value).toBe(150);
    });

    it('places TOTAL and Others labels in INDEX_COLUMN when indexColumn is enabled', () => {
      const qr = makeResponse({
        dimensions: dims,
        measures: [makeMeasure('sales.revenue', 'Revenue', { value_format: '' })],
        truncated: true,
        totals_data: {
          'sales.revenue': { value: 12000, rendered: '12000' },
        },
      });

      const model = new VisPluginTableModel(rows, qr, {
        indexColumn: true,
        calculateOthers: true,
      });

      const totalRow = model.data.find(r => r.type === 'total');
      const othersRow = model.data.find(r => r.id === 'Others');
      expect(totalRow.data[INDEX_COLUMN].value).toBe('TOTAL');
      expect(othersRow.data[INDEX_COLUMN].value).toBe('Others');
      expect(othersRow.data['sales.revenue'].value).toBe(2000);
      expect(othersRow.data['sales.revenue'].rendered).toBe('2000');
    });
  });

  describe('checkSubtotalsData and client subtotal fallbacks', () => {
    const dims = [
      makeField('sales.region', 'Region'),
      makeField('sales.category', 'Category'),
      makeField('sales.sku', 'SKU'),
    ];
    const measures = [
      makeMeasure('sales.revenue', 'Revenue', { value_format: '$#,##0' }),
      makeMeasure('sales.margin_pct', 'Margin %', { type: 'number', value_format: '0.0%' }),
      makeMeasure('sales.avg_price', 'Avg Price', { type: 'average', value_format: '$#,##0' }),
      makeMeasure('sales.note', 'Note', { type: 'string', is_numeric: false, value_format: '' }),
    ];

    const rows = [
      {
        'sales.region': { value: 'North' },
        'sales.category': { value: 'Hardware' },
        'sales.sku': { value: 'H1' },
        'sales.revenue': { value: 3000, rendered: '$3,000' },
        'sales.margin_pct': { value: 0.4, rendered: '40.0%' },
        'sales.avg_price': { value: 100, rendered: '$100' },
        'sales.note': { value: 'ok', rendered: 'ok' },
      },
      {
        'sales.region': { value: 'North' },
        'sales.category': { value: 'Hardware' },
        'sales.sku': { value: 'H2' },
        'sales.revenue': { value: 1000, rendered: '$1,000' },
        'sales.margin_pct': { value: 0.2, rendered: '20.0%' },
        'sales.avg_price': { value: 200, rendered: '$200' },
        'sales.note': { value: 'ok2', rendered: 'ok2' },
      },
    ];

    it('hydrates SQL subtotals_data including ratio measures, nulls, and reportIn scaling', () => {
      const qr = makeResponse({
        dimensions: dims,
        measures,
        subtotal_sets: [['sales.region'], ['sales.region', 'sales.category']],
        subtotals_data: {
          1: [
            {
              'sales.region': { value: 'North', rendered: 'North' },
              'sales.revenue': { value: 5000, rendered: '$5,000' },
              'sales.margin_pct': { value: 0.35, rendered: '35.0%' },
              'sales.avg_price': { value: null },
              'sales.note': { value: null },
            },
          ],
          2: [
            {
              'sales.region': { value: 'North', rendered: 'North' },
              'sales.category': { value: 'Hardware', rendered: 'Hardware' },
              'sales.revenue': { value: 4000, rendered: '$4,000' },
              'sales.margin_pct': { value: 0.3, rendered: '30.0%' },
              'sales.avg_price': { value: 150, rendered: '$150' },
              'sales.note': { value: '' },
            },
          ],
        },
      });

      const model = new VisPluginTableModel(rows, qr, {
        rowSubtotals: true,
        subtotalDepth: '(all)',
        useUnit: true,
        'reportIn|sales.revenue': '1000',
        'unit|sales.revenue': '$',
      });

      const l1 = model.data.find(r => r.id === 'Subtotal|North');
      const l2 = model.data.find(r => r.id === 'Subtotal|North|Hardware');
      expect(l1.data['sales.revenue'].value).toBe(5);
      expect(l1.data['sales.revenue'].rendered).toBe('$5');
      expect(l1.data['sales.margin_pct'].value).toBe(0.35);
      expect(l1.data['sales.avg_price'].value).toBeNull();
      expect(l2.data['sales.revenue'].value).toBe(4);
      expect(l2.data['sales.margin_pct'].value).toBe(0.3);
    });

    it('computes client fallback averages, blanks string measures, and suppresses percentage sums', () => {
      const qr = makeResponse({ dimensions: dims, measures });
      const model = new VisPluginTableModel(rows, qr, {
        rowSubtotals: true,
        subtotalDepth: '1',
      });

      const l1 = model.data.find(r => r.id === 'Subtotal|North');
      expect(l1.data['sales.revenue'].value).toBe(4000);
      expect(l1.data['sales.avg_price'].value).toBe(150);
      expect(l1.data['sales.margin_pct'].value).toBeNull();
      expect(l1.data['sales.margin_pct'].rendered).toBe('');
      expect(l1.data['sales.note'].value).toBe('');
      expect(l1.data['sales.note'].rendered).toBe('');
    });
  });

  describe('addColumnSubTotals (2-level pivots)', () => {
    const dims = [makeField('sales.region', 'Region')];
    const measures = [makeMeasure('sales.revenue', 'Revenue', { value_format: '$#,##0' })];
    const pivotFields = [
      makeField('sales.year', 'Year'),
      makeField('sales.quarter', 'Quarter'),
    ];
    const pivots = [
      { key: '2025|Q1', data: { 'sales.year': '2025', 'sales.quarter': 'Q1' }, sort_values: { 'sales.year': '2025', 'sales.quarter': 'Q1' }, is_total: false },
      { key: '2025|Q2', data: { 'sales.year': '2025', 'sales.quarter': 'Q2' }, sort_values: { 'sales.year': '2025', 'sales.quarter': 'Q2' }, is_total: false },
      { key: '2026|Q1', data: { 'sales.year': '2026', 'sales.quarter': 'Q1' }, sort_values: { 'sales.year': '2026', 'sales.quarter': 'Q1' }, is_total: false },
      { key: '2026|Q2', data: { 'sales.year': '2026', 'sales.quarter': 'Q2' }, sort_values: { 'sales.year': '2026', 'sales.quarter': 'Q2' }, is_total: false },
    ];
    const rows = [
      {
        'sales.region': { value: 'North' },
        'sales.revenue': {
          '2025|Q1': { value: 100 },
          '2025|Q2': { value: 150 },
          '2026|Q1': { value: 200 },
          '2026|Q2': { value: 250 },
        },
      },
    ];

    it('adds per-top-pivot subtotal columns and sums pivoted values across line items and totals', () => {
      const qr = makeResponse({
        dimensions: dims,
        measures,
        pivotFields,
        pivots,
        sorts: [{ name: 'sales.quarter', desc: true }],
        totals_data: {
          'sales.revenue': {
            '2025|Q1': { value: 100 },
            '2025|Q2': { value: 150 },
            '2026|Q1': { value: 200 },
            '2026|Q2': { value: 250 },
          },
        },
      });

      const model = new VisPluginTableModel(rows, qr, {
        colSubtotals: true,
        'comparison|sales.revenue': 'sales.year',
        'var_num|sales.revenue': true,
        'var_pct|sales.revenue': true,
      });

      const sub2025 = model.getColumnById('$$$_subtotal_$$$.2025.sales.revenue');
      const sub2026 = model.getColumnById('$$$_subtotal_$$$.2026.sales.revenue');
      expect(sub2025.subtotal).toBe(true);
      expect(sub2026.subtotal).toBe(true);

      const northRow = model.data.find(r => r.id === 'North');
      const totalRow = model.data.find(r => r.type === 'total');
      expect(northRow.data[sub2025.id].value).toBe(250);
      expect(northRow.data[sub2026.id].value).toBe(450);
      expect(totalRow.data[sub2026.id].value).toBe(450);
      expect(totalRow.data[sub2026.id].cell_style).toContain('total');

      // Top-level pivot variance compares 2026 subtotal (450) vs 2025 subtotal (250)
      const varAbsCol = model.columns.find(c => c.isVariance && c.variance_type === 'absolute');
      const varPctCol = model.columns.find(c => c.isVariance && c.variance_type === 'percentage');
      expect(varAbsCol).toBeDefined();
      expect(northRow.data[varAbsCol.id].value).toBe(200);
      expect(northRow.data[varPctCol.id].value).toBeCloseTo(0.8);
    });
  });

  describe('variance calculations (vs_measure and by_pivot)', () => {
    it('calculates vs_measure absolute/percent variances, reverse switch, negatives, and divide-by-zero infinity', () => {
      const dims = [
        makeField('sales.region', 'Region'),
        makeField('sales.category', 'Category'),
      ];
      const measures = [
        makeMeasure('sales.actual', 'Actual', { value_format: '$#,##0' }),
        makeMeasure('sales.budget', 'Budget', { value_format: '$#,##0' }),
      ];
      const rows = [
        {
          'sales.region': { value: 'North' },
          'sales.category': { value: 'A' },
          'sales.actual': { value: 120 },
          'sales.budget': { value: 100 },
        },
        {
          'sales.region': { value: 'North' },
          'sales.category': { value: 'B' },
          'sales.actual': { value: 50 },
          'sales.budget': { value: 0 },
        },
      ];
      const qr = makeResponse({
        dimensions: dims,
        measures,
        totals_data: {
          'sales.actual': { value: 170 },
          'sales.budget': { value: 100 },
        },
      });

      const cfg = {
        rowSubtotals: true,
        'comparison|sales.actual': 'sales.budget',
        'switch|sales.actual': true,
        'var_num|sales.actual': true,
        'var_pct|sales.actual': true,
        'comparison|sales.budget': 'nonexistent.measure',
        'comparison|stale.measure': 'sales.actual',
      };

      const model = new VisPluginTableModel(rows, qr, cfg);

      expect(cfg['comparison|sales.budget']).toBe('no_variance');
      expect(cfg['comparison|stale.measure']).toBeUndefined();

      const absCol = model.columns.find(c => c.isVariance && c.variance_type === 'absolute');
      const pctCol = model.columns.find(c => c.isVariance && c.variance_type === 'percentage');
      expect(absCol.hide).toBe(false);
      expect(pctCol.hide).toBe(false);

      // switch=true reverses baseline & comparison: budget - actual
      const rowA = model.data.find(r => r.id === 'North|A');
      const rowB = model.data.find(r => r.id === 'North|B');
      const subRow = model.data.find(r => r.type === 'subtotal');
      const totRow = model.data.find(r => r.type === 'total');

      expect(rowA.data[absCol.id].value).toBe(-20);
      expect(rowA.data[absCol.id].cell_style).toContain('negative');
      expect(rowA.data[pctCol.id].value).toBeCloseTo(-20 / 120);
      expect(rowB.data[absCol.id].value).toBe(-50);
      expect(subRow.data[absCol.id].cell_style).toContain('subtotal');
      expect(totRow.data[absCol.id].cell_style).toContain('total');

      // Non-reversed divide-by-zero yields ∞
      const modelUnreversed = new VisPluginTableModel(rows, qr, {
        'comparison|sales.actual': 'sales.budget',
        'var_num|sales.actual': true,
        'var_pct|sales.actual': true,
      });
      const pctCol2 = modelUnreversed.columns.find(c => c.isVariance && c.variance_type === 'percentage');
      const rowB2 = modelUnreversed.data.find(r => r.id === 'North|B');
      expect(rowB2.data[pctCol2.id].value).toBeNull();
      expect(rowB2.data[pctCol2.id].rendered).toBe('∞');
    });

    it('calculates by_pivot variances across 1-level pivots with groupVarianceColumns and columnOrder', () => {
      const dims = [makeField('sales.region', 'Region')];
      const measures = [
        makeMeasure('sales.revenue', 'Revenue', { value_format: '$#,##0' }),
        makeMeasure('sales.target', 'Target', { value_format: '$#,##0' }),
      ];
      const pivotFields = [makeField('sales.year', 'Year')];
      const pivots = [
        { key: '2025', data: { 'sales.year': '2025' }, sort_values: { 'sales.year': '2025' }, is_total: false },
        { key: '2026', data: { 'sales.year': '2026' }, sort_values: { 'sales.year': '2026' }, is_total: false },
      ];
      const rows = [
        {
          'sales.region': { value: 'North' },
          'sales.revenue': { '2025': { value: 100 }, '2026': { value: 150 } },
          'sales.target': { '2025': { value: 90 }, '2026': { value: 120 } },
        },
      ];
      const qr = makeResponse({ dimensions: dims, measures, pivotFields, pivots });

      const varId = '$$$_variance_$$$|absolute|2026.sales.revenue|2025.sales.revenue';
      const model = new VisPluginTableModel(rows, qr, {
        groupVarianceColumns: true,
        allowMeasureOrder: true,
        columnOrder: { [varId]: 42 },
        'comparison|sales.revenue': 'sales.year',
        'var_num|sales.revenue': true,
        'var_pct|sales.revenue': true,
        'comparison|sales.target': 'sales.revenue',
        'var_num|sales.target': true,
        'var_pct|sales.target': false,
      });

      const byPivotAbs = model.getColumnById(varId);
      expect(byPivotAbs.pos).toBe(42);
      expect(byPivotAbs.sort[0].value).toBe(1.5);
      expect(model.data[0].data[varId].value).toBe(50);

      const vsMeasure2026 = model.getColumnById('$$$_variance_$$$|absolute|2026.sales.target|2026.sales.revenue');
      expect(model.data[0].data[vsMeasure2026.id].value).toBe(-30);
    });
  });
});
