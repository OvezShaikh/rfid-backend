const db = require('../config/db');
const ExcelJS = require('exceljs');
const emailTrigger = require('./emailTrigger');
const { addCharts, validate } = require('chartsheet');

function rangeFor(period, referenceDate = new Date()) {
  const date = new Date(referenceDate);
  const start = new Date(date);
  const end = new Date(date);
  if (period === 'daily') {
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (period === 'week') {
    const day = start.getDay() || 7;
    start.setDate(start.getDate() - day + 1);
    start.setHours(0, 0, 0, 0);
    end.setTime(start.getTime());
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);
  } else if (period === 'month') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    end.setMonth(start.getMonth() + 1, 0);
    end.setHours(23, 59, 59, 999);
  } else if (period === 'year') {
    start.setMonth(0, 1);
    start.setHours(0, 0, 0, 0);
    end.setMonth(11, 31);
    end.setHours(23, 59, 59, 999);
  } else {
    throw new Error('Unsupported MIS report period');
  }
  return { start, end };
}

function mysqlDate(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatDate(date) {
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(date);
}

function periodPresentation(period, range) {
  const start = range.start;
  const end = range.end;
  const presentations = {
    daily: {
      title: 'Daily Operations Summary',
      subtitle: 'A concise summary of RFID dispatch, returns and exceptions for the reporting day.',
      periodCaption: 'Report date',
      periodLabel: formatDate(start),
      subjectLabel: 'DAILY MIS REPORT',
      workbookTitle: 'DAILY MIS REPORT',
    },
    week: {
      title: 'Weekly Operations Summary',
      subtitle: 'Operational activity recorded during the reporting week.',
      periodCaption: 'Reporting week',
      periodLabel: `${formatDate(start)} - ${formatDate(end)}`,
      subjectLabel: 'WEEKLY MIS REPORT',
      workbookTitle: 'WEEKLY MIS REPORT',
    },
    month: {
      title: 'Monthly Operations Review',
      subtitle: 'Operational activity and movement summary for the reporting month.',
      periodCaption: 'Reporting month',
      periodLabel: new Intl.DateTimeFormat('en-IN', {
        month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata',
      }).format(start),
      subjectLabel: 'MONTHLY MIS REPORT',
      workbookTitle: 'MONTHLY MIS REPORT',
    },
    year: {
      title: 'Annual Operations Review',
      subtitle: 'Annual summary of RFID dispatch, returns and exceptions.',
      periodCaption: 'Reporting year',
      periodLabel: String(start.getFullYear()),
      subjectLabel: 'YEARLY MIS REPORT',
      workbookTitle: 'YEARLY MIS REPORT',
    },
  };
  const presentation = presentations[period];
  if (!presentation) throw new Error('Unsupported MIS report period');
  return presentation;
}

async function buildWorkbook(period, referenceDate = new Date()) {
  const range = rangeFor(period, referenceDate);
  const start = mysqlDate(range.start);
  const end = mysqlDate(range.end);
  const presentation = periodPresentation(period, range);

  const [[dispatch]] = await db.query(
    'SELECT COUNT(DISTINCT dc.id) AS challans, COUNT(cs.set_id) AS sets FROM delivery_challans dc LEFT JOIN challan_sets cs ON cs.challan_id = dc.id WHERE dc.created_at BETWEEN ? AND ?',
    [start, end]
  );
  const [[returns]] = await db.query(
    'SELECT COUNT(*) AS returned_sets, AVG(TIMESTAMPDIFF(SECOND, dispatch_time, returned_at) / 3600.0) AS avg_hours FROM containers WHERE status = \'returned\' AND returned_at BETWEEN ? AND ? AND dispatch_time IS NOT NULL',
    [start, end]
  );
  const [[exceptions]] = await db.query('SELECT COUNT(*) AS total FROM exceptions WHERE created_at BETWEEN ? AND ?', [start, end]);
  const [[outstanding]] = await db.query('SELECT COUNT(*) AS total FROM containers WHERE status = \'dispatched\'', []);
  const [[overdue]] = await db.query(
    'SELECT COUNT(*) AS total FROM delivery_challans WHERE status = \'dispatched\' AND created_at < NOW() - INTERVAL 24 HOUR AND from_location_id <> to_location_id',
    []
  );

  const [customerRows] = await db.query(
    'SELECT COALESCE(dest.location_name, \'Unassigned\') AS customer, COUNT(DISTINCT dc.id) AS challans, COUNT(cs.set_id) AS sets FROM delivery_challans dc LEFT JOIN locations dest ON dest.id = dc.to_location_id LEFT JOIN challan_sets cs ON cs.challan_id = dc.id WHERE dc.created_at BETWEEN ? AND ? GROUP BY dest.id, dest.location_name ORDER BY sets DESC',
    [start, end]
  );
  const [stockRows] = await db.query(
    'SELECT l.location_name, comp.type AS component_type, COUNT(comp.asset_id) AS quantity FROM components comp JOIN locations l ON l.id = comp.current_location_id GROUP BY l.id, l.location_name, comp.type ORDER BY l.location_name, comp.type',
    []
  );
  const [dailyRows] = await db.query(
    'SELECT DATE(dc.created_at) AS day, COUNT(DISTINCT dc.id) AS challans, COUNT(cs.set_id) AS sets FROM delivery_challans dc LEFT JOIN challan_sets cs ON cs.challan_id = dc.id WHERE dc.created_at BETWEEN ? AND ? GROUP BY DATE(dc.created_at) ORDER BY day',
    [start, end]
  );
  const [challanRows] = await db.query(
    'SELECT dc.challan_no, dc.vehicle_no, dc.status, dc.created_at, src.location_name AS from_location, dest.location_name AS to_location, COUNT(DISTINCT cs.set_id) AS sets, COALESCE(ack.status, \'pending\') AS acknowledgement_status FROM delivery_challans dc LEFT JOIN locations src ON src.id = dc.from_location_id LEFT JOIN locations dest ON dest.id = dc.to_location_id LEFT JOIN challan_sets cs ON cs.challan_id = dc.id LEFT JOIN challan_acknowledgements ack ON ack.challan_id = dc.id WHERE dc.created_at BETWEEN ? AND ? GROUP BY dc.id, dc.challan_no, dc.vehicle_no, dc.status, dc.created_at, src.location_name, dest.location_name, ack.status ORDER BY dc.created_at DESC',
    [start, end]
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UnoTrace MIS';
  workbook.created = new Date();

  const summary = workbook.addWorksheet('Executive Summary');
  const navy = '17365D';
  const blue = 'D9EAF7';
  const pale = 'F3F6FA';
  const white = 'FFFFFF';
  const border = { style: 'thin', color: { argb: 'D9E1EA' } };
  summary.columns = Array.from({ length: 12 }, () => ({ width: 14 }));
  summary.mergeCells('A1:L1');
  summary.getCell('A1').value = 'UNOSTAR VALUE CHAIN | ' + presentation.workbookTitle;
  summary.getCell('A1').font = { bold: true, size: 18, color: { argb: white } };
  summary.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
  summary.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left' };
  summary.getRow(1).height = 34;
  summary.mergeCells('A2:L2');
  summary.getCell('A2').value = 'Reporting Period: ' + presentation.periodLabel + ' | Generated: ' + formatDate(new Date());
  summary.getCell('A2').font = { italic: true, size: 10, color: { argb: '475467' } };
  summary.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pale } };
  summary.getRow(2).height = 22;

  const kpis = [
    ['DELIVERY CHALLANS', Number(dispatch && dispatch.challans || 0)],
    ['SETS DISPATCHED', Number(dispatch && dispatch.sets || 0)],
    ['SETS RETURNED', Number(returns && returns.returned_sets || 0)],
    ['OUTSTANDING SETS', Number(outstanding && outstanding.total || 0)],
    ['EXCEPTIONS', Number(exceptions && exceptions.total || 0)],
    ['OVERDUE CHALLANS', Number(overdue && overdue.total || 0)],
  ];
  kpis.forEach((item, index) => {
    const firstCol = index * 2 + 1;
    const lastCol = firstCol + 1;
    summary.mergeCells(4, firstCol, 4, lastCol);
    summary.mergeCells(5, firstCol, 6, lastCol);
    const labelCell = summary.getCell(4, firstCol);
    const valueCell = summary.getCell(5, firstCol);
    labelCell.value = item[0];
    labelCell.font = { bold: true, size: 9, color: { argb: white } };
    labelCell.alignment = { horizontal: 'center', vertical: 'middle' };
    labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
    valueCell.value = item[1];
    valueCell.font = { bold: true, size: 20, color: { argb: navy } };
    valueCell.alignment = { horizontal: 'center', vertical: 'middle' };
    valueCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: blue } };
    [4,5,6].forEach(row => {
      for (let col = firstCol; col <= lastCol; col++) summary.getCell(row, col).border = { top: border, bottom: border, left: border, right: border };
    });
  });
  summary.getRow(4).height = 22;
  summary.getRow(5).height = 25;
  summary.getRow(6).height = 18;
  summary.mergeCells('A8:L8');
  summary.getCell('A8').value = 'DETAILED SUMMARY OF ALL WORKSHEETS';
  summary.getCell('A8').font = { bold: true, size: 12, color: { argb: white } };
  summary.getCell('A8').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };

  const stockByLocation = new Map();
  const stockByComponent = new Map();
  stockRows.forEach(row => {
    const qty = Number(row.quantity || 0);
    stockByLocation.set(row.location_name, (stockByLocation.get(row.location_name) || 0) + qty);
    stockByComponent.set(row.component_type, (stockByComponent.get(row.component_type) || 0) + qty);
  });
  const totalStock = stockRows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const topCustomer = customerRows[0];
  const topLocation = Array.from(stockByLocation.entries()).sort((a,b) => b[1]-a[1])[0];
  const peakDay = dailyRows.slice().sort((a,b) => Number(b.sets || 0)-Number(a.sets || 0))[0];
  const pendingAcknowledgements = challanRows.filter(row => String(row.acknowledgement_status || '').toLowerCase() !== 'acknowledged').length;
  const summaryBlocks = [
    ['A10:F12', 'CUSTOMER SUMMARY', customerRows.length + ' customer/destination locations recorded. ' + Number(dispatch && dispatch.challans || 0) + ' challans and ' + Number(dispatch && dispatch.sets || 0) + ' dispatched sets in this period.' + (topCustomer ? ' Highest dispatch volume: ' + topCustomer.customer + ' (' + Number(topCustomer.sets || 0) + ' sets).' : '')],
    ['G10:L12', 'LOCATION STOCK', totalStock + ' tracked components across ' + stockByLocation.size + ' locations.' + (topLocation ? ' Highest current component count: ' + topLocation[0] + ' (' + topLocation[1] + ').' : '') + ' Component and location breakdown is in the Location Stock sheet.'],
    ['A14:F16', 'DAILY DISPATCH', dailyRows.length + ' active dispatch day(s), ' + Number(dispatch && dispatch.sets || 0) + ' sets dispatched. Average turnaround: ' + Number(returns && returns.avg_hours || 0).toFixed(1) + ' hours.' + (peakDay ? ' Peak day: ' + formatDate(new Date(peakDay.day)) + ' (' + Number(peakDay.sets || 0) + ' sets).' : ' No dispatches recorded in this period.')],
    ['G14:L16', 'CHALLAN REGISTER', challanRows.length + ' challans containing ' + challanRows.reduce((sum,row) => sum + Number(row.sets || 0),0) + ' sets. ' + pendingAcknowledgements + ' challan(s) are pending acknowledgement. Full challan-level details are in the Challan Register sheet.'],
  ];
  summaryBlocks.forEach(block => {
    summary.mergeCells(block[0]);
    const cell = summary.getCell(block[0].split(':')[0]);
    cell.value = block[1] + '\n' + block[2];
    cell.alignment = { wrapText: true, vertical: 'top' };
    cell.font = { size: 10, color: { argb: '344054' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pale } };
    cell.border = { top: border, bottom: border, left: border, right: border };
  });
  [10,11,12,14,15,16].forEach(row => { summary.getRow(row).height = row === 10 || row === 14 ? 28 : 22; });
  summary.mergeCells('A18:L18');
  summary.getCell('A18').value = 'VISUAL ANALYSIS';
  summary.getCell('A18').font = { bold: true, size: 12, color: { argb: white } };
  summary.getCell('A18').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
  summary.mergeCells('A19:L19');
  summary.getCell('A19').value = 'Charts are linked to the detailed worksheet data and refresh when the workbook is regenerated.';
  summary.getCell('A19').font = { italic: true, size: 9, color: { argb: '667085' } };

  const addSheet = (name, rows, headers) => {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(headers);
    sheet.addRows(rows.map(row => headers.map(key => row[key] == null ? '' : row[key])));
    sheet.getRow(1).font = { bold: true, color: { argb: white } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: 'A1', to: { row: Math.max(1, sheet.rowCount), column: headers.length } };
    sheet.columns = headers.map(key => ({ header: key, key, width: Math.max(16, key.length + 5) }));
    return sheet;
  };
  addSheet('Customer Summary', customerRows, ['customer', 'challans', 'sets']);
  addSheet('Location Stock', stockRows, ['location_name', 'component_type', 'quantity']);
  addSheet('Daily Dispatch', dailyRows, ['day', 'challans', 'sets']);
  addSheet('Challan Register', challanRows, ['challan_no', 'from_location', 'to_location', 'vehicle_no', 'sets', 'status', 'acknowledgement_status', 'created_at']);

  const chartData = workbook.addWorksheet('Chart Data');
  chartData.state = 'veryHidden';
  chartData.addRow(['Customer', 'Sets']);
  (customerRows.length ? customerRows : [{ customer: 'No dispatches', sets: 0 }]).forEach(row => chartData.addRow([row.customer, Number(row.sets || 0)]));
  chartData.addRow([]);
  chartData.addRow(['Location', 'Component Quantity']);
  (Array.from(stockByLocation.entries()).length ? Array.from(stockByLocation.entries()) : [['No stock', 0]]).forEach(row => chartData.addRow(row));
  chartData.addRow([]);
  chartData.addRow(['Component', 'Quantity']);
  (Array.from(stockByComponent.entries()).length ? Array.from(stockByComponent.entries()) : [['No components', 0]]).forEach(row => chartData.addRow(row));
  chartData.addRow([]);
  chartData.addRow(['Date', 'Sets', 'Challans']);
  (dailyRows.length ? dailyRows : [{ day: 'No activity', sets: 0, challans: 0 }]).forEach(row => chartData.addRow([row.day, Number(row.sets || 0), Number(row.challans || 0)]));
  chartData.addRow([]);
  chartData.addRow(['Acknowledgement', 'Challans']);
  const ackCounts = challanRows.reduce((acc, row) => {
    const key = String(row.acknowledgement_status || '').toLowerCase() === 'acknowledged' ? 'Acknowledged' : 'Pending';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  Object.entries(ackCounts).length ? Object.entries(ackCounts).forEach(row => chartData.addRow(row)) : chartData.addRow(['No challans', 0]);

  let buffer = await workbook.xlsx.writeBuffer();
  const chartSpecs = [];
  const customerEnd = Math.max(2, customerRows.length + 1);
  const locationStart = customerEnd + 3;
  const locationEnd = locationStart + Math.max(1, stockByLocation.size) - 1;
  const componentStart = locationEnd + 3;
  const componentEnd = componentStart + Math.max(1, stockByComponent.size) - 1;
  const dailyStart = componentEnd + 3;
  const dailyEnd = dailyStart + Math.max(1, dailyRows.length) - 1;
  const ackStart = dailyEnd + 3;
  const ackEnd = ackStart + Math.max(1, Object.keys(ackCounts).length) - 1;
  chartSpecs.push({ type: 'pie', title: 'Dispatch Share by Customer', sheet: 'Executive Summary', categories: '\'Chart Data\'!$A$2:$A$' + customerEnd, series: [{ name: 'Dispatched Sets', ref: '\'Chart Data\'!$B$2:$B$' + customerEnd }], anchor: { col: 0, row: 21 }, width: 520, height: 300, dataLabels: true, legend: 'r' });
  chartSpecs.push({ type: 'bar', title: 'Current Stock by Location', sheet: 'Executive Summary', categories: '\'Chart Data\'!$A$' + locationStart + ':$A$' + locationEnd, series: [{ name: 'Components', ref: '\'Chart Data\'!$B$' + locationStart + ':$B$' + locationEnd }], anchor: { col: 7, row: 21 }, width: 520, height: 300, dataLabels: true, legend: false, horizontal: true });
  chartSpecs.push({ type: 'doughnut', title: 'Current Stock by Component Type', sheet: 'Executive Summary', categories: '\'Chart Data\'!$A$' + componentStart + ':$A$' + componentEnd, series: [{ name: 'Components', ref: '\'Chart Data\'!$B$' + componentStart + ':$B$' + componentEnd }], anchor: { col: 0, row: 37 }, width: 520, height: 300, dataLabels: true, legend: 'r' });
  chartSpecs.push({ type: 'line', title: 'Daily Dispatch Trend', sheet: 'Executive Summary', categories: '\'Chart Data\'!$A$' + dailyStart + ':$A$' + dailyEnd, series: [{ name: 'Sets', ref: '\'Chart Data\'!$B$' + dailyStart + ':$B$' + dailyEnd }, { name: 'Challans', ref: '\'Chart Data\'!$C$' + dailyStart + ':$C$' + dailyEnd }], anchor: { col: 7, row: 37 }, width: 520, height: 300, legend: 'b' });
  chartSpecs.push({ type: 'pie', title: 'Challan Acknowledgement Status', sheet: 'Executive Summary', categories: '\'Chart Data\'!$A$' + ackStart + ':$A$' + ackEnd, series: [{ name: 'Challans', ref: '\'Chart Data\'!$B$' + ackStart + ':$B$' + ackEnd }], anchor: { col: 0, row: 53 }, width: 520, height: 300, dataLabels: true, legend: 'r' });
  buffer = await addCharts(buffer, chartSpecs);
  const check = await validate(buffer);
  if (!check.valid) throw new Error('MIS workbook chart validation failed: ' + (check.errors || []).join('; '));

  return {
    buffer, label: presentation.periodLabel, presentation,
    totals: {
      challans: Number(dispatch && dispatch.challans || 0),
      sets: Number(dispatch && dispatch.sets || 0),
      returnedSets: Number(returns && returns.returned_sets || 0),
      outstandingSets: Number(outstanding && outstanding.total || 0),
      exceptions: Number(exceptions && exceptions.total || 0),
      overdueChallans: Number(overdue && overdue.total || 0),
      avgTurnaroundHours: Number(returns && returns.avg_hours || 0).toFixed(1),
    },
  };
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>\"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[char]));
}

function componentTotals(rows, configs) {
  const totals = { Pallets: 0, Inserts: 0, Sleeves: 0, Lids: 0, 'Layer Pads': 0 };
  const layerPadsPer = { motorcycle: 2, scooter: 3 };
  rows.forEach(row => {
    const vehicle = String(row.vehicle_type || '').trim().toLowerCase();
    const count = Number(row.sets || 0);
    const config = configs.get(vehicle);
    if (!count) return;
    const fallbackConfig = vehicle === 'motorcycle' ? { required_inserts: 2 } : (vehicle === 'scooter' ? { required_inserts: 3 } : null);
    const effectiveConfig = config || fallbackConfig;
    if (!effectiveConfig) return;
    totals.Pallets += count;
    totals.Sleeves += count;
    totals.Lids += count;
    totals.Inserts += count * Number(effectiveConfig.required_inserts || 0);
    totals['Layer Pads'] += count * Number(layerPadsPer[vehicle] || 0);
  });
  return totals;
}

function normalizeComponentName(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (/^pallets?$/.test(normalized)) return 'Pallets';
  if (/^inserts?$/.test(normalized)) return 'Inserts';
  if (/^sleeves?$/.test(normalized)) return 'Sleeves';
  if (/^lids?$/.test(normalized)) return 'Lids';
  if (/^(layer ?pads?|pads?)$/.test(normalized)) return 'Layer Pads';
  return null;
}

function componentStockTotals(rows) {
  const totals = { Pallets: 0, Inserts: 0, Sleeves: 0, Lids: 0, 'Layer Pads': 0 };
  rows.forEach(row => {
    const name = normalizeComponentName(row.component_type);
    if (name) totals[name] += Number(row.quantity || 0);
  });
  return totals;
}

function componentRowsHtml(inward, outward, currentStock) {
  return ['Pallets', 'Inserts', 'Sleeves', 'Lids', 'Layer Pads'].map(name =>
    '<tr><td style="padding:12px 8px;border-bottom:1px solid #e7ecf2;font-size:13px;line-height:18px;white-space:nowrap;color:#243247">' + name + '</td>' +
    '<td style="padding:12px 5px;text-align:right;border-bottom:1px solid #e7ecf2;font-size:13px;line-height:18px;white-space:nowrap;color:#067647">' + (inward[name] || 0) + '</td>' +
    '<td style="padding:12px 5px;text-align:right;border-bottom:1px solid #e7ecf2;font-size:13px;line-height:18px;white-space:nowrap;color:#b54708">' + (outward[name] || 0) + '</td>' +
    '<td style="padding:12px 7px;text-align:right;border-bottom:1px solid #e7ecf2;font-size:13px;line-height:18px;white-space:nowrap;font-weight:bold;color:#17365d">' + (currentStock[name] || 0) + '</td></tr>'
  ).join('');
}
function challanRowsHtml(rows) {
  if (!rows.length) return '<tr><td colspan="5" style="padding:12px;color:#667085;font-size:13px">No challans were created during this reporting period.</td></tr>';
  return rows.map(row => {
    const acknowledged = String(row.acknowledgement_status || '').toLowerCase() === 'acknowledged';
    const status = acknowledged ? 'Acknowledged' : 'Pending';
    return '<tr><td style="padding:11px 5px;border-bottom:1px solid #e7ecf2;font-size:11px;line-height:16px;white-space:nowrap;color:#243247">' + escapeHtml(row.challan_no) + '</td>' +
      '<td style="padding:11px 4px;border-bottom:1px solid #e7ecf2;font-size:11px;line-height:16px;white-space:nowrap;color:#243247">' + escapeHtml(row.vehicle_no || '-') + '</td>' +
      '<td style="padding:11px 3px;text-align:right;border-bottom:1px solid #e7ecf2;font-size:11px;line-height:16px;white-space:nowrap;color:#243247">' + Number(row.sets || 0) + '</td>' +
      '<td style="padding:11px 4px;border-bottom:1px solid #e7ecf2;font-size:11px;line-height:16px;white-space:nowrap;color:' + (acknowledged ? '#067647' : '#B54708') + '">' + status + '</td>' +
      '<td style="padding:11px 4px;border-bottom:1px solid #e7ecf2;font-size:11px;line-height:16px;white-space:nowrap;color:#243247">' + escapeHtml(formatDate(new Date(row.created_at))) + '</td></tr>';
  }).join('');
}

async function buildCustomerReport(location, period, range, configs) {
  const start = mysqlDate(range.start);
  const end = mysqlDate(range.end);
  const locationId = location.id;
  const [dispatchByVehicle] = await db.query(
    'SELECT c.vehicle_type, COUNT(cs.set_id) AS sets FROM delivery_challans dc JOIN challan_sets cs ON cs.challan_id = dc.id JOIN containers c ON c.set_id = cs.set_id WHERE dc.to_location_id = ? AND dc.created_at BETWEEN ? AND ? GROUP BY c.vehicle_type',
    [locationId, start, end]
  );
  const [returnByVehicle] = await db.query(
    'SELECT c.vehicle_type, COUNT(DISTINCT JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.set_id\'))) AS sets FROM audit_logs al JOIN containers c ON c.set_id = JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.set_id\')) WHERE al.action_type = \'RETURNED\' AND al.created_at BETWEEN ? AND ? AND JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.moved_from_location_id\')) = ? GROUP BY c.vehicle_type',
    [start, end, String(locationId)]
  );
  const [outstandingByVehicle] = await db.query(
    'SELECT c.vehicle_type, COUNT(DISTINCT c.set_id) AS sets FROM containers c WHERE c.status = \'dispatched\' AND c.current_location_id = ? GROUP BY c.vehicle_type',
    [locationId]
  );
  const [componentStockRows] = await db.query(
    'SELECT comp.type AS component_type, COUNT(comp.asset_id) AS quantity FROM components comp WHERE comp.current_location_id = ? GROUP BY comp.type',
    [locationId]
  );
  const [challans] = await db.query(
    'SELECT dc.id, dc.challan_no, dc.vehicle_no, dc.status, dc.created_at, COUNT(DISTINCT cs.set_id) AS sets, COALESCE(ack.status, \'pending\') AS acknowledgement_status FROM delivery_challans dc LEFT JOIN challan_sets cs ON cs.challan_id = dc.id LEFT JOIN challan_acknowledgements ack ON ack.challan_id = dc.id WHERE dc.to_location_id = ? AND dc.created_at BETWEEN ? AND ? GROUP BY dc.id, dc.challan_no, dc.vehicle_no, dc.status, dc.created_at, ack.status ORDER BY dc.created_at DESC',
    [locationId, start, end]
  );
  const [[overdue]] = await db.query(
    'SELECT COUNT(*) AS total FROM delivery_challans WHERE to_location_id = ? AND status = \'dispatched\' AND created_at < NOW() - INTERVAL 24 HOUR AND from_location_id <> to_location_id',
    [locationId]
  );
  const [[exceptionCount]] = await db.query(
    'SELECT COUNT(DISTINCT e.exception_id) AS total FROM exceptions e JOIN challan_sets cs ON cs.set_id = e.set_id JOIN delivery_challans dc ON dc.id = cs.challan_id WHERE dc.to_location_id = ? AND e.created_at BETWEEN ? AND ?',
    [locationId, start, end]
  );
  const [[turnaround]] = await db.query(
    'SELECT AVG(returned_set.hours) AS avg_hours FROM (SELECT JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.set_id\')) AS set_id, TIMESTAMPDIFF(SECOND, MAX(c.dispatch_time), MIN(al.created_at)) / 3600.0 AS hours FROM audit_logs al JOIN containers c ON c.set_id = JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.set_id\')) WHERE al.action_type = \'RETURNED\' AND al.created_at BETWEEN ? AND ? AND c.dispatch_time IS NOT NULL AND JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.moved_from_location_id\')) = ? GROUP BY JSON_UNQUOTE(JSON_EXTRACT(al.details, \'$.set_id\'))) returned_set',
    [start, end, String(locationId)]
  );

  const sumSets = rows => rows.reduce((sum, row) => sum + Number(row.sets || 0), 0);
  const dispatchedSets = sumSets(dispatchByVehicle);
  const returnedSets = sumSets(returnByVehicle);
  const outstandingSets = sumSets(outstandingByVehicle);
  const dispatchedComponents = componentTotals(dispatchByVehicle, configs);
  const returnedComponents = componentTotals(returnByVehicle, configs);
  const outstandingComponents = componentTotals(outstandingByVehicle, configs);
  const currentStockComponents = {
    ...componentStockTotals(componentStockRows),
    // Layer Pads are virtual consumables, calculated exactly like containerController:
    // Motorcycle = 2 and Scooter = 3 per outstanding customer set.
    'Layer Pads': outstandingComponents['Layer Pads'],
  };
  const totalInwardComponents = Object.values(dispatchedComponents).reduce((sum, value) => sum + value, 0);
  const totalOutwardComponents = Object.values(returnedComponents).reduce((sum, value) => sum + value, 0);
  const totalCurrentComponentStock = Object.values(currentStockComponents).reduce((sum, value) => sum + value, 0);
  const pendingChallans = challans.filter(row => String(row.acknowledgement_status || '').toLowerCase() !== 'acknowledged').length;
  const remarks = [];
  if (pendingChallans) remarks.push(pendingChallans + ' challan(s) require acknowledgement.');
  if (Number(overdue && overdue.total || 0)) remarks.push(Number(overdue.total) + ' challan(s) are overdue by more than 24 hours.');
  if (Number(exceptionCount && exceptionCount.total || 0)) remarks.push(Number(exceptionCount.total) + ' exception(s) were recorded during this period.');
  if (!remarks.length) remarks.push('No pending acknowledgement or overdue challan exceptions were recorded for this customer.');
  const presentation = periodPresentation(period, range);
  return {
    location_id: locationId, location_name: location.location_name, location_name_html: escapeHtml(location.location_name),
    period_label: presentation.periodLabel, period_caption: presentation.periodCaption,
    report_type: presentation.subjectLabel,
    total_challans: challans.length, total_sets: dispatchedSets,
    returned_sets: returnedSets, outstanding_sets: outstandingSets,
    exceptions: Number(exceptionCount && exceptionCount.total || 0),
    overdue_challans: Number(overdue && overdue.total || 0),
    pending_challans: pendingChallans,
    avg_turnaround_hours: Number(turnaround && turnaround.avg_hours || 0).toFixed(1),
    total_inward_components: totalInwardComponents,
    total_outward_components: totalOutwardComponents,
    total_current_component_stock: totalCurrentComponentStock,
    component_rows: componentRowsHtml(dispatchedComponents, returnedComponents, currentStockComponents),
    component_text: ['Pallets: ' + dispatchedComponents.Pallets + ' | ' + returnedComponents.Pallets + ' | ' + currentStockComponents.Pallets, 'Inserts: ' + dispatchedComponents.Inserts + ' | ' + returnedComponents.Inserts + ' | ' + currentStockComponents.Inserts, 'Sleeves: ' + dispatchedComponents.Sleeves + ' | ' + returnedComponents.Sleeves + ' | ' + currentStockComponents.Sleeves, 'Lids: ' + dispatchedComponents.Lids + ' | ' + returnedComponents.Lids + ' | ' + currentStockComponents.Lids, 'Layer Pads: ' + dispatchedComponents['Layer Pads'] + ' | ' + returnedComponents['Layer Pads'] + ' | ' + currentStockComponents['Layer Pads']].join('\\n'),
    challan_rows: challanRowsHtml(challans),
    challan_text: challans.map(row => row.challan_no + ' | ' + (row.vehicle_no || '-') + ' | ' + Number(row.sets || 0) + ' sets | ' + (String(row.acknowledgement_status || '').toLowerCase() === 'acknowledged' ? 'Acknowledged' : 'Pending') + ' | ' + formatDate(new Date(row.created_at))).join('\\n') || 'No challans for this reporting period.',
    remarks: remarks.join(' '),
  };
}

async function runMisReport(period, referenceDate = new Date()) {
  const range = rangeFor(period, referenceDate);
  const [locations] = await db.query(
    'SELECT DISTINCT l.id, l.location_name FROM locations l JOIN email_groups g ON g.location_id = l.id AND g.is_active = 1 ORDER BY l.location_name',
    []
  );
  const [vehicleConfigRows] = await db.query('SELECT vehicle_type, required_inserts FROM vehicle_configs', []);
  const configs = new Map(vehicleConfigRows.map(row => [String(row.vehicle_type || '').trim().toLowerCase(), row]));
  const results = [];
  for (const location of locations) {
    const context = await buildCustomerReport(location, period, range, configs);
    const result = await emailTrigger.trigger('mis_' + period, context, { locationOnlyRecipients: true });
    results.push({ location_id: location.id, location_name: location.location_name, ...result });
  }
  return { period, locations_processed: locations.length, sent: results.filter(row => row.sent).length, skipped: results.filter(row => row.skipped).length, failed: results.filter(row => row.sent === false).length, results };
}
module.exports = { runMisReport, buildWorkbook };
