const db = require('../config/db');
const ExcelJS = require('exceljs');
const emailTrigger = require('./emailTrigger');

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

async function buildWorkbook(period, referenceDate = new Date()) {
  const range = rangeFor(period, referenceDate);
  const start = mysqlDate(range.start);
  const end = mysqlDate(range.end);
  const [[dispatch]] = await db.query(`
    SELECT COUNT(DISTINCT dc.id) AS challans, COUNT(cs.set_id) AS sets
    FROM delivery_challans dc LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
    WHERE dc.created_at BETWEEN ? AND ?
  `, [start, end]);
  const [[returns]] = await db.query(`
    SELECT COUNT(*) AS returned_sets,
      AVG(TIMESTAMPDIFF(SECOND, dispatch_time, returned_at) / 3600.0) AS avg_hours
    FROM containers WHERE status = 'returned' AND returned_at BETWEEN ? AND ?
      AND dispatch_time IS NOT NULL
  `, [start, end]);
  const [[exceptions]] = await db.query(
    'SELECT COUNT(*) AS total FROM exceptions WHERE created_at BETWEEN ? AND ?', [start, end]
  );
  const [[outstanding]] = await db.query(
    "SELECT COUNT(*) AS total FROM containers WHERE status = 'dispatched'"
  );
  const [[overdue]] = await db.query(`
    SELECT COUNT(*) AS total FROM delivery_challans
    WHERE status = 'dispatched' AND created_at < NOW() - INTERVAL 24 HOUR
      AND from_location_id <> to_location_id
  `);

  const [customerRows] = await db.query(`
    SELECT COALESCE(dest.location_name, 'Unassigned') AS customer,
      COUNT(DISTINCT dc.id) AS challans, COUNT(cs.set_id) AS sets
    FROM delivery_challans dc
    LEFT JOIN locations dest ON dest.id = dc.to_location_id
    LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
    WHERE dc.created_at BETWEEN ? AND ?
    GROUP BY dest.id, dest.location_name ORDER BY sets DESC
  `, [start, end]);
  const [stockRows] = await db.query(`
    SELECT l.location_name, comp.type AS component_type, COUNT(comp.asset_id) AS quantity
    FROM components comp JOIN locations l ON l.id = comp.current_location_id
    GROUP BY l.id, l.location_name, comp.type ORDER BY l.location_name, comp.type
  `);
  const [dailyRows] = await db.query(`
    SELECT DATE(dc.created_at) AS day, COUNT(DISTINCT dc.id) AS challans,
      COUNT(cs.set_id) AS sets
    FROM delivery_challans dc LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
    WHERE dc.created_at BETWEEN ? AND ? GROUP BY DATE(dc.created_at) ORDER BY day
  `, [start, end]);
  const [challanRows] = await db.query(`
    SELECT dc.challan_no, dc.vehicle_no, dc.status, dc.created_at,
      src.location_name AS from_location, dest.location_name AS to_location,
      COUNT(cs.set_id) AS sets
    FROM delivery_challans dc
    LEFT JOIN locations src ON src.id = dc.from_location_id
    LEFT JOIN locations dest ON dest.id = dc.to_location_id
    LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
    WHERE dc.created_at BETWEEN ? AND ?
    GROUP BY dc.id ORDER BY dc.created_at DESC
  `, [start, end]);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UnoTrace MIS';
  workbook.created = new Date();

  const summary = workbook.addWorksheet('Executive Summary');
  summary.addRows([
    ['UNOSTAR VALUE CHAIN - MANAGEMENT INFORMATION SYSTEM'],
    ['Report Period', period.toUpperCase()],
    ['From', start],
    ['To', end],
    [],
    ['Metric', 'Value'],
    ['Delivery Challans', Number(dispatch?.challans || 0)],
    ['Sets Dispatched', Number(dispatch?.sets || 0)],
    ['Sets Returned', Number(returns?.returned_sets || 0)],
    ['Currently Outstanding Sets', Number(outstanding?.total || 0)],
    ['Average Turnaround (Hours)', Number(returns?.avg_hours || 0)],
    ['Exceptions', Number(exceptions?.total || 0)],
    ['Overdue Challans (>24 hours)', Number(overdue?.total || 0)],
  ]);
  summary.getRow(1).font = { bold: true, size: 14 };
  summary.getRow(6).font = { bold: true };
  summary.columns = [{ width: 38 }, { width: 24 }];

  const addSheet = (name, rows, headers) => {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(headers);
    sheet.addRows(rows.map((row) => headers.map((key) => row[key] ?? '')));
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.columns = headers.map((key) => ({ header: key, key, width: Math.max(16, key.length + 4) }));
    return sheet;
  };
  addSheet('Customer Summary', customerRows, ['customer', 'challans', 'sets']);
  addSheet('Location Stock', stockRows, ['location_name', 'component_type', 'quantity']);
  addSheet('Daily Dispatch', dailyRows, ['day', 'challans', 'sets']);
  addSheet('Challan Register', challanRows, ['challan_no', 'from_location', 'to_location', 'vehicle_no', 'sets', 'status', 'created_at']);

  return {
    buffer: await workbook.xlsx.writeBuffer(),
    label: `${start} to ${end}`,
    totals: {
      challans: Number(dispatch?.challans || 0),
      sets: Number(dispatch?.sets || 0),
      returnedSets: Number(returns?.returned_sets || 0),
      outstandingSets: Number(outstanding?.total || 0),
      exceptions: Number(exceptions?.total || 0),
      overdueChallans: Number(overdue?.total || 0),
      avgTurnaroundHours: Number(returns?.avg_hours || 0).toFixed(1),
    },
  };
}

async function runMisReport(period, referenceDate = new Date()) {
  const report = await buildWorkbook(period, referenceDate);
  const result = await emailTrigger.trigger(`mis_${period}`, {
    period_label: report.label,
    total_challans: report.totals.challans,
    total_sets: report.totals.sets,
    returned_sets: report.totals.returnedSets,
    outstanding_sets: report.totals.outstandingSets,
    exceptions: report.totals.exceptions,
    overdue_challans: report.totals.overdueChallans,
    avg_turnaround_hours: report.totals.avgTurnaroundHours,
  }, {
    attachments: [{
      filename: `UnoTrace-MIS-${period}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      content: Buffer.from(report.buffer),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }],
  });
  return result;
}

module.exports = { runMisReport, buildWorkbook };
