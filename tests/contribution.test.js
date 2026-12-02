/** @jest-environment jsdom */
import { VisPluginTableModel } from '../src/vis_table_plugin';
import { buildReportTable } from '../src/view/table_renderer';
import { getTableExcelHtml } from '../src/download_link';

const makeField = (name, label, extra = {}) => ({ name, label, label_short: label, type: 'string', is_numeric: false, ...extra });
const makeMeasure = (name, label, extra = {}) => ({ name, label, label_short: label, type: 'sum', is_numeric: true, value_format: '#,##0', ...extra });
const makeResponse = ({ dimensions = [], measures = [], pivots = [], pivotFields = [], sorts = [], ...rest }) => ({
  fields: { dimension_like: dimensions, measure_like: measures, pivots: pivotFields },
  pivots,
  sorts,
  ...rest,
});

describe('Per-measure % of subtotal contribution columns', () => {
  const dims5 = [
    makeField('d.l1', 'Region'),
    makeField('d.l2', 'Country'),
    makeField('d.l3', 'Line'),
    makeField('d.l4', 'Category'),
    makeField('d.l5', 'Product'),
  ];
  const measures = [
    makeMeasure('m.sales', 'Sales', { value_format: '$#,##0' }),
    makeMeasure('m.units', 'Units'),
    makeMeasure('m.margin', 'Margin %', { type: 'number', value_format: '0.0%' }),
  ];

  // Visible leaves under CatA sum to 250 while SQL subtotal is 300 (simulating truncated / non-additive SQL subtotal)
  const rows5 = [
    { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'd.l4': { value: 'CatA' }, 'd.l5': { value: 'P1' }, 'm.sales': { value: 200 }, 'm.units': { value: 20 }, 'm.margin': { value: 0.4 } },
    { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'd.l4': { value: 'CatA' }, 'd.l5': { value: 'P2' }, 'm.sales': { value: 50 },  'm.units': { value: 0 },  'm.margin': { value: 0.2 } },
    { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'd.l4': { value: 'CatA' }, 'd.l5': { value: 'P3' }, 'm.sales': { value: null }, 'm.units': { value: null }, 'm.margin': { value: null } },
    { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'd.l4': { value: 'CatB' }, 'd.l5': { value: 'P4' }, 'm.sales': { value: 100 }, 'm.units': { value: 10 }, 'm.margin': { value: 0.3 } },
  ];

  const qr5WithSqlSubtotals = () => makeResponse({
    dimensions: dims5,
    measures,
    totals_data: { 'm.sales': { value: 1000 }, 'm.units': { value: 100 }, 'm.margin': { value: 0.35 } },
    subtotal_sets: [
      ['d.l1'],
      ['d.l1', 'd.l2'],
      ['d.l1', 'd.l2', 'd.l3'],
      ['d.l1', 'd.l2', 'd.l3', 'd.l4'],
    ],
    subtotals_data: {
      1: [{ 'd.l1': { value: 'North' }, 'm.sales': { value: 600 }, 'm.units': { value: 60 }, 'm.margin': { value: 0.35 } }],
      2: [{ 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'm.sales': { value: 500 }, 'm.units': { value: 50 }, 'm.margin': { value: 0.34 } }],
      3: [{ 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'm.sales': { value: 400 }, 'm.units': { value: 40 }, 'm.margin': { value: 0.33 } }],
      4: [
        { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'd.l4': { value: 'CatA' }, 'm.sales': { value: 300 }, 'm.units': { value: 20 }, 'm.margin': { value: 0.32 } },
        { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Core' }, 'd.l4': { value: 'CatB' }, 'm.sales': { value: 100 }, 'm.units': { value: 10 }, 'm.margin': { value: 0.30 } },
      ],
    },
  });

  const contribId = '$$$_contrib_$$$|m.sales';
  const unitsContribId = '$$$_contrib_$$$|m.units';

  it('computes fixed-depth contribution (L1, L2, L4) selectively using SQL subtotals and blanking nulls/above-base rows', () => {
    const modelL1 = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: true,
      subtotalDepth: '(all)',
      contributionDepth: '1',
      'contrib_pct|m.sales': true,
      'contrib_pct|m.units': true,
      'contrib_pct|m.margin': false,
    });

    expect(modelL1.hasContributionColumns).toBe(true);
    expect(modelL1.getColumnById(contribId).isContribution).toBe(true);
    expect(modelL1.getColumnById(contribId).getHeaderCellLabelByType('field')).toBe('Sales %');
    expect(modelL1.getColumnById('$$$_contrib_$$$|m.margin').id).toBeUndefined();

    const byId = id => modelL1.data.find(r => r.id === id);
    expect(byId('Total').data[contribId].value).toBeNull();
    expect(byId('Total').data[contribId].rendered).toBe('');
    expect(byId('Subtotal|North').data[contribId].rendered).toBe('100.0%');
    expect(byId('Subtotal|North|USA').data[contribId].value).toBeCloseTo(500 / 600);
    expect(byId('Subtotal|North|USA').data[contribId].rendered).toBe('83.3%');
    expect(byId('Subtotal|North|USA|Core').data[contribId].value).toBeCloseTo(400 / 600);
    expect(byId('Subtotal|North|USA|Core|CatA').data[contribId].rendered).toBe('50.0%');
    expect(byId('North|USA|Core|CatA|P1').data[contribId].value).toBeCloseTo(200 / 600);
    // Valid zero numerator -> 0.0%; null numerator -> blank '' (never '∅')
    expect(byId('North|USA|Core|CatA|P2').data[unitsContribId].value).toBe(0);
    expect(byId('North|USA|Core|CatA|P2').data[unitsContribId].rendered).toBe('0.0%');
    expect(byId('North|USA|Core|CatA|P3').data[contribId].value).toBeNull();
    expect(byId('North|USA|Core|CatA|P3').data[contribId].rendered).toBe('');

    // Fixed depth L2: Region and Total above base -> blank; Country = 100.0%
    const modelL2 = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: true,
      contributionDepth: '2',
      'contrib_pct|m.sales': true,
    });
    const byId2 = id => modelL2.data.find(r => r.id === id);
    expect(byId2('Total').data[contribId].rendered).toBe('');
    expect(byId2('Subtotal|North').data[contribId].rendered).toBe('');
    expect(byId2('Subtotal|North|USA').data[contribId].rendered).toBe('100.0%');
    expect(byId2('Subtotal|North|USA|Core').data[contribId].rendered).toBe('80.0%');
    expect(byId2('North|USA|Core|CatA|P1').data[contribId].rendered).toBe('40.0%');

    // Fixed depth L4: divides by SQL subtotal (300), NOT visible leaf sum (250)
    const modelL4 = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: true,
      contributionDepth: '4',
      'contrib_pct|m.sales': true,
    });
    const byId4 = id => modelL4.data.find(r => r.id === id);
    expect(byId4('Subtotal|North|USA|Core').data[contribId].rendered).toBe('');
    expect(byId4('Subtotal|North|USA|Core|CatA').data[contribId].rendered).toBe('100.0%');
    expect(byId4('North|USA|Core|CatA|P1').data[contribId].value).toBeCloseTo(200 / 300);
    expect(byId4('North|USA|Core|CatA|P1').data[contribId].rendered).toBe('66.7%');
  });

  it('computes Parent Subtotal (every level) and Grand Total modes identically across simple and collapsed styles', () => {
    for (const subtotalStyle of ['simple', 'collapsed']) {
      const modelParent = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
        rowSubtotals: true,
        subtotalStyle,
        contributionDepth: 'parent',
        'contrib_pct|m.sales': true,
      });
      const byId = id => modelParent.data.find(r => r.id === id);
      expect(byId('Total').data[contribId].rendered).toBe('100.0%');
      expect(byId('Subtotal|North').data[contribId].rendered).toBe('60.0%');
      expect(byId('Subtotal|North|USA').data[contribId].rendered).toBe('83.3%');
      expect(byId('Subtotal|North|USA|Core').data[contribId].rendered).toBe('80.0%');
      expect(byId('Subtotal|North|USA|Core|CatA').data[contribId].rendered).toBe('75.0%');
      expect(byId('North|USA|Core|CatA|P1').data[contribId].rendered).toBe('66.7%');
    }

    // Parent mode without totals_data gives top subtotal 100.0%
    const qrNoTotal = qr5WithSqlSubtotals();
    delete qrNoTotal.totals_data;
    const modelNoTotal = new VisPluginTableModel(rows5, qrNoTotal, {
      rowSubtotals: true,
      contributionDepth: 'parent',
      'contrib_pct|m.sales': true,
    });
    expect(modelNoTotal.data.find(r => r.id === 'Subtotal|North').data[contribId].rendered).toBe('100.0%');

    // Grand Total mode works even with rowSubtotals disabled
    const modelTotal = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: false,
      contributionDepth: 'total',
      'contrib_pct|m.sales': true,
    });
    expect(modelTotal.data.find(r => r.type === 'total').data[contribId].rendered).toBe('100.0%');
    expect(modelTotal.data.find(r => r.id === 'North|USA|Core|CatA|P1').data[contribId].rendered).toBe('20.0%');
  });

  it('handles client-only subtotals (no subtotals_data), ragged collapsed branches, zero/negative values, and hideSubtotals', () => {
    const dims = [makeField('d.l1', 'Region'), makeField('d.l2', 'Country'), makeField('d.l3', 'Product')];
    const meas = [makeMeasure('m.sales', 'Sales')];
    const rows = [
      // Ragged branch: Country is empty so collapsed mode skips L2 subtotal for South
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'A' }, 'm.sales': { value: 80 } },
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'B' }, 'm.sales': { value: -20 } },
      { 'd.l1': { value: 'South' }, 'd.l2': { value: '' },    'd.l3': { value: 'C' }, 'm.sales': { value: 50 } },
      { 'd.l1': { value: 'Zero' },  'd.l2': { value: 'Z1' },  'd.l3': { value: 'D' }, 'm.sales': { value: 0 } },
    ];
    const qr = makeResponse({ dimensions: dims, measures: meas });

    const model = new VisPluginTableModel(rows, qr, {
      rowSubtotals: true,
      subtotalStyle: 'collapsed',
      contributionDepth: '2',
      'contrib_pct|m.sales': true,
    });
    expect(model.hasSubtotals).toBe(true);
    // North|USA subtotal = 60 -> B is -20/60 = -33.3% with negative style
    const rowB = model.data.find(r => r.id === 'North|USA|B');
    expect(rowB.data[contribId].rendered).toBe('-33.3%');
    expect(rowB.data[contribId].cell_style).toContain('negative');
    // Ragged South|''|C falls back to South L1 subtotal (50) -> 100.0%
    const rowC = model.data.find(r => r.id === 'South||C');
    expect(rowC.data[contribId].rendered).toBe('100.0%');
    // Zero denominator -> blank '' (never '∞' or '∅')
    const rowD = model.data.find(r => r.id === 'Zero|Z1|D');
    expect(rowD.data[contribId].value).toBeNull();
    expect(rowD.data[contribId].rendered).toBe('');

    // When subtotals are toggled off, subtotal-based contributions render blank
    const hiddenModel = new VisPluginTableModel(rows, qr, {
      rowSubtotals: true,
      allowSubtotalToggle: true,
      hideSubtotals: true,
      contributionDepth: '1',
      'contrib_pct|m.sales': true,
    });
    expect(hiddenModel.hasSubtotals).toBe(false);
    expect(hiddenModel.data.find(r => r.id === 'North|USA|A').data[contribId].rendered).toBe('');
    // Config options still retain active dimension levels when subtotals are temporarily hidden
    expect(hiddenModel.getConfigOptions().contributionDepth.values).toEqual([
      { 'Off': 'off' },
      { 'Grand Total': 'total' },
      { 'Parent Subtotal': 'parent' },
      { Region: '1' },
      { Country: '2' },
    ]);
  });

  it('supports pivoted measures, drag-reordering with moveColumns, config options, and validateConfig cleanup', () => {
    const dims = [makeField('d.l1', 'Region'), makeField('d.l2', 'Product')];
    const meas = [makeMeasure('m.sales', 'Sales'), makeMeasure('m.units', 'Units')];
    const pivotFields = [makeField('p.year', 'Year')];
    const pivots = ['2025', '2026'].map(key => ({ key, data: { 'p.year': key }, sort_values: { 'p.year': key }, is_total: false }));
    const rows = [
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'A' }, 'm.sales': { '2025': { value: 60 }, '2026': { value: 30 } }, 'm.units': { '2025': { value: 6 }, '2026': { value: 3 } } },
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'B' }, 'm.sales': { '2025': { value: 40 }, '2026': { value: 70 } }, 'm.units': { '2025': { value: 4 }, '2026': { value: 7 } } },
    ];
    const qr = makeResponse({ dimensions: dims, measures: meas, pivotFields, pivots });
    const cfg = {
      rowSubtotals: true,
      allowMeasureOrder: true,
      'label|d.l1': 'Cluster',
      'contrib_pct|m.sales': true,
      'contrib_pct|m.stale': true,
    };

    const model = new VisPluginTableModel(rows, qr, cfg);
    expect(cfg['contrib_pct|m.stale']).toBeUndefined();

    const c2025 = '$$$_contrib_$$$|2025.m.sales';
    const c2026 = '$$$_contrib_$$$|2026.m.sales';
    const rowA = model.data.find(r => r.id === 'North|A');
    expect(rowA.data[c2025].rendered).toBe('60.0%');
    expect(rowA.data[c2026].rendered).toBe('30.0%');

    // Config options reflect custom dimension label and opt-in toggle visibility
    const opts = model.getConfigOptions();
    expect(opts.allowContributionDepthToggle.hidden).toBe(false);
    expect(opts.contributionDepth.values).toEqual([
      { 'Off': 'off' },
      { 'Grand Total': 'total' },
      { 'Parent Subtotal': 'parent' },
      { Cluster: '1' },
    ]);
    expect(opts['contrib_pct|m.sales'].label).toBe('Share %');
    expect(opts['contrib_pct|m.sales'].display_size).toBe('half');

    // Dragging m.sales (slot 0) past m.units (slot 10) moves its contribution columns with it
    const orderSpy = jest.fn();
    model.moveColumns(0, 10, orderSpy, 'measure');
    expect(model.getColumnById('2025.m.sales').pos).toBe(10);
    expect(model.getColumnById(c2025).pos).toBe(13);
    expect(orderSpy).toHaveBeenCalledWith(expect.objectContaining({ 'm.sales': 10, [c2025]: 13 }));
  });

  it('gates the hover pill <select> behind allowContributionDepthToggle, works without SQL subtotals, and exports to Excel', async () => {
    const dims = [makeField('d.l1', 'Region'), makeField('d.l2', 'Country'), makeField('d.l3', 'Product')];
    const meas = [makeMeasure('m.sales', 'Sales')];
    const rows = [
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'A' }, 'm.sales': { value: 75 } },
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'B' }, 'm.sales': { value: 25 } },
    ];
    const qr = makeResponse({ dimensions: dims, measures: meas }); // Client-only subtotals (no subtotals_data)

    // 1. Toggle OFF by default -> no #contributionDepthSelect in DOM
    const elOff = document.createElement('div');
    elOff.innerHTML = '<div id="visContainer"></div>';
    document.body.appendChild(elOff);
    const cfgOff = { rowSubtotals: true, 'contrib_pct|m.sales': true };
    const mOff = new VisPluginTableModel(rows, qr, cfgOff);
    await buildReportTable(cfgOff, mOff, jest.fn(), jest.fn(), elOff, null);
    expect(elOff.querySelector('#contributionDepthSelect')).toBeNull();
    elOff.remove();

    // 2. Toggle ON -> renders pill <select> with dimension labels and dispatches updateConfig on change
    const elOn = document.createElement('div');
    elOn.innerHTML = '<div id="visContainer"></div>';
    document.body.appendChild(elOn);
    const cfgOn = {
      rowSubtotals: true,
      allowContributionDepthToggle: true,
      contributionDepth: '1',
      'label|d.l1': 'Cluster',
      'contrib_pct|m.sales': true,
    };
    const updateConfigSpy = jest.fn();
    const mOn = new VisPluginTableModel(rows, qr, cfgOn);
    await buildReportTable(cfgOn, mOn, jest.fn(), updateConfigSpy, elOn, null);

    const controlEl = elOn.querySelector('#contributionDepthControl');
    expect(controlEl.getAttribute('title')).toContain('Share %');
    expect(controlEl.getAttribute('title')).toContain('Off');
    const selectEl = elOn.querySelector('#contributionDepthSelect');
    expect(selectEl).not.toBeNull();
    const optPairs = Array.from(selectEl.options).map(o => [o.value, o.textContent]);
    expect(optPairs).toEqual([
      ['off', 'Off'],
      ['parent', 'Parent Subtotal'],
      ['1', 'Cluster'],
      ['2', 'Country'],
    ]);
    expect(selectEl.value).toBe('1');

    selectEl.value = 'parent';
    selectEl.dispatchEvent(new Event('change'));
    expect(updateConfigSpy).toHaveBeenCalledWith({ contributionDepth: 'parent' });

    // Excel HTML export includes contribution header and percentage values automatically
    const excelHtml = getTableExcelHtml(elOn);
    expect(excelHtml).toContain('Sales %');
    expect(excelHtml).toContain('100.0%');
    expect(excelHtml).toContain('75.0%');
    expect(excelHtml).toContain('25.0%');

    elOn.remove();
  });

  it('supports Off mode while keeping the hover picker reachable, including on flat tables with Grand Total', async () => {
    const dims = [makeField('d.l1', 'Region'), makeField('d.l2', 'Product')];
    const meas = [makeMeasure('m.sales', 'Sales')];
    const rows = [
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'A' }, 'm.sales': { value: 60 } },
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'B' }, 'm.sales': { value: 40 } },
    ];
    const qr = makeResponse({ dimensions: dims, measures: meas, totals_data: { 'm.sales': { value: 100 } } });

    const el = document.createElement('div');
    el.innerHTML = '<div id="visContainer"></div>';
    document.body.appendChild(el);
    const cfgOff = {
      rowSubtotals: true,
      allowContributionDepthToggle: true,
      contributionDepth: 'off',
      'contrib_pct|m.sales': true,
    };
    const updateSpy = jest.fn();
    const mOff = new VisPluginTableModel(rows, qr, cfgOff);
    expect(mOff.hasContributionColumns).toBe(true);
    expect(mOff.contributionDepth).toBe('off');
    expect(mOff.getColumnById(contribId).id).toBeUndefined();
    await buildReportTable(cfgOff, mOff, jest.fn(), updateSpy, el, null);
    const selectOff = el.querySelector('#contributionDepthSelect');
    expect(selectOff).not.toBeNull();
    expect(selectOff.value).toBe('off');
    selectOff.value = '1';
    selectOff.dispatchEvent(new Event('change'));
    expect(updateSpy).toHaveBeenCalledWith({ contributionDepth: '1' });

    // Flat table with Grand Total keeps picker reachable with Off + Grand Total
    const cfgFlat = {
      rowSubtotals: false,
      allowContributionDepthToggle: true,
      contributionDepth: '1', // stale subtotal depth falls back to total
      'contrib_pct|m.sales': true,
    };
    const mFlat = new VisPluginTableModel(rows, qr, cfgFlat);
    expect(mFlat.contributionDepth).toBe('total');
    expect(mFlat.getConfigOptions().allowContributionDepthToggle.hidden).toBe(false);
    expect(mFlat.data.find(r => r.id === 'North|A').data[contribId].rendered).toBe('60.0%');
    await buildReportTable(cfgFlat, mFlat, jest.fn(), jest.fn(), el, null);
    const flatOpts = Array.from(el.querySelector('#contributionDepthSelect').options).map(o => [o.value, o.textContent]);
    expect(flatOpts).toEqual([['off', 'Off'], ['total', 'Grand Total']]);
    expect(el.querySelector('#contributionDepthSelect').value).toBe('total');
    el.remove();
  });

  it('clamps stale numeric contributionDepth when dynamic parameters shrink active levels via hideNullDimensionCols', () => {
    // 5-dim query where dynamic parameters set L4/L5 to NULL (3 active dims -> subtotal depths [1, 2])
    const dynDims = [
      makeField('d.l1', 'Channel'),
      makeField('d.l2', 'Country'),
      makeField('d.l3', 'Category'),
      makeField('d.l4', 'None'),
      makeField('d.l5', 'None'),
    ];
    const meas = [makeMeasure('m.sales', 'Sales')];
    const rows3Active = [
      { 'd.l1': { value: 'Retail' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Tops' }, 'd.l4': { value: null }, 'd.l5': { value: null }, 'm.sales': { value: 75 } },
      { 'd.l1': { value: 'Retail' }, 'd.l2': { value: 'USA' }, 'd.l3': { value: 'Bottoms' }, 'd.l4': { value: null }, 'd.l5': { value: null }, 'm.sales': { value: 25 } },
    ];
    const qr3 = makeResponse({ dimensions: dynDims, measures: meas, totals_data: { 'm.sales': { value: 200 } } });
    const mClamped = new VisPluginTableModel(rows3Active, qr3, {
      rowSubtotals: true,
      hideNullDimensionCols: true,
      contributionDepth: '3',
      'contrib_pct|m.sales': true,
    });
    expect(mClamped.subtotalDepths).toEqual([1, 2]);
    expect(mClamped.contributionDepth).toBe('2');
    expect(mClamped.data.find(r => r.type === 'line_item' && r.data['d.l3']?.value === 'Tops').data[contribId].rendered).toBe('75.0%');
    expect(mClamped.getConfigOptions().contributionDepth.values).toEqual([
      { 'Off': 'off' },
      { 'Grand Total': 'total' },
      { 'Parent Subtotal': 'parent' },
      { Channel: '1' },
      { Country: '2' },
    ]);

    // When all but 1 dynamic level are NULL (no subtotals left), fall back to Grand Total
    const rows1Active = [
      { 'd.l1': { value: 'Retail' }, 'd.l2': { value: null }, 'd.l3': { value: null }, 'd.l4': { value: null }, 'd.l5': { value: null }, 'm.sales': { value: 75 } },
      { 'd.l1': { value: 'Online' }, 'd.l2': { value: null }, 'd.l3': { value: null }, 'd.l4': { value: null }, 'd.l5': { value: null }, 'm.sales': { value: 125 } },
    ];
    const mSingle = new VisPluginTableModel(rows1Active, qr3, {
      rowSubtotals: true,
      hideNullDimensionCols: true,
      contributionDepth: '3',
      'contrib_pct|m.sales': true,
    });
    expect(mSingle.subtotalDepths).toEqual([]);
    expect(mSingle.contributionDepth).toBe('total');
    expect(mSingle.data.find(r => r.type === 'line_item' && r.data['d.l1']?.value === 'Retail').data[contribId].rendered).toBe('37.5%');
    expect(mSingle.getConfigOptions().contributionDepth.values).toEqual([
      { 'Off': 'off' },
      { 'Grand Total': 'total' },
    ]);

    const mSingleParent = new VisPluginTableModel(rows1Active, qr3, {
      rowSubtotals: true,
      hideNullDimensionCols: true,
      contributionDepth: 'parent',
      'contrib_pct|m.sales': true,
    });
    expect(mSingleParent.contributionDepth).toBe('total');
    expect(mSingleParent.data.find(r => r.type === 'line_item' && r.data['d.l1']?.value === 'Retail').data[contribId].rendered).toBe('37.5%');
  });

  it('shows escaped Share % denominator footer in cell tooltips and omits it when Share % is off or disabled', () => {
    const model = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: true,
      contributionDepth: '1',
      'label|d.l1': 'A & B <Top>',
      'reportIn|m.sales': '1000',
      'contrib_pct|m.sales': true,
      'contrib_pct|m.margin': false,
    });
    const tipSales = model.getCellToolTip('North|USA|Core|CatA|P1', contribId);
    expect(tipSales).toContain('Share % of A &amp; B &lt;Top&gt;.');
    expect(tipSales).toContain('Sales reported in 000s.');
    expect(tipSales).not.toContain('Sales % reported in 000s.');

    // Blank above-base cells should not render literal "null" in tooltip
    const tipTotal = model.getCellToolTip('Total', contribId);
    expect(tipTotal).not.toContain('null');

    // Measure without Share % enabled has no Share % footer
    const tipMargin = model.getCellToolTip('North|USA|Core|CatA|P1', 'm.margin');
    expect(tipMargin).not.toContain('Share % of');

    // Parent Subtotal & Grand Total footers
    const modelParent = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: true,
      contributionDepth: 'parent',
      'contrib_pct|m.sales': true,
    });
    expect(modelParent.getCellToolTip('North|USA|Core|CatA|P1', contribId)).toContain('Share % of Parent Subtotal.');

    const modelTotal = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: false,
      contributionDepth: 'total',
      'contrib_pct|m.sales': true,
    });
    expect(modelTotal.getCellToolTip('North|USA|Core|CatA|P1', contribId)).toContain('Share % of Grand Total.');

    const modelOff = new VisPluginTableModel(rows5, qr5WithSqlSubtotals(), {
      rowSubtotals: true,
      contributionDepth: 'off',
      'contrib_pct|m.sales': true,
    });
    expect(modelOff.getCellToolTip('North|USA|Core|CatA|P1', 'm.sales')).not.toContain('Share % of');
  });

  it('positions the floating action bar via actionBarPosition (top_right default, bottom_right, bottom_left)', async () => {
    const dims = [makeField('d.l1', 'Region'), makeField('d.l2', 'Product')];
    const meas = [makeMeasure('m.sales', 'Sales')];
    const rows = [
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'A' }, 'm.sales': { value: 60 } },
      { 'd.l1': { value: 'North' }, 'd.l2': { value: 'B' }, 'm.sales': { value: 40 } },
    ];
    const qr = makeResponse({ dimensions: dims, measures: meas });
    const baseCfg = {
      rowSubtotals: true,
      allowContributionDepthToggle: true,
      'contrib_pct|m.sales': true,
    };

    const el = document.createElement('div');
    el.innerHTML = '<div id="visContainer"></div>';
    document.body.appendChild(el);

    // Default (top_right) and unknown fallback
    const mDefault = new VisPluginTableModel(rows, qr, { ...baseCfg, actionBarPosition: 'invalid_val' });
    expect(mDefault.getConfigOptions().actionBarPosition).toEqual(expect.objectContaining({
      section: 'Theme',
      default: 'top_right',
      values: [
        { 'Top Right': 'top_right' },
        { 'Bottom Right': 'bottom_right' },
        { 'Bottom Left': 'bottom_left' },
      ],
    }));
    await buildReportTable({ ...baseCfg, actionBarPosition: 'invalid_val' }, mDefault, jest.fn(), jest.fn(), el, null);
    const pill = el.querySelector('#contributionDepthControl');
    const visContainer = el.querySelector('#visContainer');
    expect(pill.style.top).toBe('10px');
    expect(pill.style.bottom).toBe('');
    expect(pill.style.right).not.toBe('');
    expect(pill.style.left).toBe('');
    expect(visContainer.style.minHeight).toBe('');

    // Bottom Right
    const cfgBR = { ...baseCfg, actionBarPosition: 'bottom_right' };
    await buildReportTable(cfgBR, new VisPluginTableModel(rows, qr, cfgBR), jest.fn(), jest.fn(), el, null);
    expect(el.querySelector('#contributionDepthControl').style.top).toBe('');
    expect(el.querySelector('#contributionDepthControl').style.bottom).toBe('14px');
    expect(el.querySelector('#contributionDepthControl').style.right).not.toBe('');
    expect(el.querySelector('#contributionDepthControl').style.left).toBe('');
    expect(visContainer.style.minHeight).toBe('100%');

    // Bottom Left (re-rendered on same DOM node clears stale right/top)
    const cfgBL = { ...baseCfg, actionBarPosition: 'bottom_left' };
    await buildReportTable(cfgBL, new VisPluginTableModel(rows, qr, cfgBL), jest.fn(), jest.fn(), el, null);
    expect(el.querySelector('#contributionDepthControl').style.top).toBe('');
    expect(el.querySelector('#contributionDepthControl').style.bottom).toBe('14px');
    expect(el.querySelector('#contributionDepthControl').style.left).not.toBe('');
    expect(el.querySelector('#contributionDepthControl').style.right).toBe('');
    expect(visContainer.style.minHeight).toBe('100%');

    el.remove();
  });
});
