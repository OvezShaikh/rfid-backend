const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');

const TZ = 'Asia/Kolkata';
const NAVY = '17365D';
const BLUE = '1F4E78';
const PALE = 'D9EAF7';
const LIGHT = 'F3F6FA';
const WHITE = 'FFFFFF';
const BORDER = 'B8C7D9';

function styleHeader(row) {
  row.height = 23;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: WHITE }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: WHITE } } };
  });
}

function applyTable(sheet, headerRow, lastRow, lastCol) {
  styleHeader(sheet.getRow(headerRow));
  for (let r = headerRow + 1; r <= lastRow; r += 1) {
    const row = sheet.getRow(r);
    row.height = 21;
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = {
        bottom: { style: 'hair', color: { argb: BORDER } },
        right: { style: 'hair', color: { argb: BORDER } },
      };
      if (r % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT } };
    });
  }
}

function addBranding(workbook, sheet, locationName, title, lastCol) {
  const logoPath = path.join(__dirname, '..', 'assets', 'unostarlogo.base64');
  if (fs.existsSync(logoPath)) {
    try {
      const base64 = fs.readFileSync(logoPath, 'utf8').replace(/\s/g, '');
      const imageId = workbook.addImage({ base64: 'data:image/png;base64,' + base64, extension: 'png' });
      sheet.addImage(imageId, { tl: { col: 0, row: 0 }, ext: { width: 210, height: 50 } });
    } catch (error) {
      console.warn('[stock-report] logo could not be embedded:', error.message);
    }
  }
  sheet.mergeCells(1, 3, 1, Math.max(lastCol, 6));
  const heading = sheet.getCell(1, 3);
  heading.value = 'UNOSTAR VALUE CHAIN';
  heading.font = { bold: true, size: 17, color: { argb: NAVY } };
  heading.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.mergeCells(2, 3, 2, Math.max(lastCol, 6));
  const subtitle = sheet.getCell(2, 3);
  subtitle.value = title;
  subtitle.font = { bold: true, size: 12, color: { argb: BLUE } };
  subtitle.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.mergeCells(3, 1, 3, Math.max(lastCol, 6));
  sheet.getCell(3, 1).value = 'Location: ' + locationName + '     |     Generated: ' +
    new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ }).format(new Date()) +
    ' IST';
  sheet.getCell(3, 1).font = { italic: true, size: 9, color: { argb: '526477' } };
  sheet.getCell(3, 1).alignment = { vertical: 'middle' };
  sheet.getRow(1).height = 34;
  sheet.getRow(2).height = 25;
  sheet.getRow(3).height = 21;
}

function setWidths(sheet, widths) {
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
}

function addEditableRegister(workbook, location, sheetName, title, headers, widths, note) {
  const sheet = workbook.addWorksheet(sheetName);
  setWidths(sheet, widths);
  addBranding(workbook, sheet, location, title, headers.length);
  sheet.mergeCells(5, 1, 5, headers.length);
  sheet.getCell(5, 1).value = note;
  sheet.getCell(5, 1).font = { italic: true, color: { argb: '9C6500' }, size: 9 };
  sheet.getCell(5, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2CC' } };
  sheet.getCell(5, 1).alignment = { wrapText: true, vertical: 'middle' };
  sheet.getRow(5).height = 30;
  sheet.addRow([]);
  sheet.addRow(headers);
  for (let i = 0; i < 30; i += 1) sheet.addRow(new Array(headers.length).fill(''));
  applyTable(sheet, 7, 37, headers.length);
  sheet.autoFilter = { from: { row: 7, column: 1 }, to: { row: 37, column: headers.length } };
  sheet.views = [{ state: 'normal', zoomScale: 90 }];
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  sheet.pageSetup.margins = { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };
  return sheet;
}

async function buildStockReportWorkbook({ location, components, sets, layerPads, insertRequirements }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UnoTrace';
  workbook.subject = 'Location-wise stock and editable FLC registers';
  workbook.created = new Date();
  workbook.modified = new Date();

  const dashboard = workbook.addWorksheet('Material Dashboard');
  setWidths(dashboard, [31, 20, 20, 20, 20, 23]);
  addBranding(workbook, dashboard, location.location_name, 'MATERIAL STOCK DASHBOARD', 6);
  dashboard.mergeCells('A5:F5');
  dashboard.getCell('A5').value = 'LIVE STOCK SNAPSHOT';
  styleHeader(dashboard.getRow(5));
  dashboard.addRow(['Metric', 'Value', 'Remarks']);
  styleHeader(dashboard.getRow(6));
  const liveTotal = components.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const totalSets = sets.reduce((sum, item) => sum + Number(item.sets || 0), 0);
  dashboard.addRow(['Components at this location', liveTotal, 'Live count from registered components']);
  dashboard.addRow(['Outstanding dispatched sets', totalSets, 'Live count of dispatched containers at this location']);
  dashboard.addRow(['Calculated layer pads', Number(layerPads || 0), 'Calculated using vehicle pad configuration']);
  dashboard.addRow(['FLC set quantity', '', 'Enter manually after checking FLC stock']);
  dashboard.addRow([]);
  dashboard.mergeCells('A13:F13');
  dashboard.getCell('A13').value = 'LIVE COMPONENT STOCK BY TYPE';
  styleHeader(dashboard.getRow(13));
  dashboard.addRow(['Component Type', 'Available Quantity', 'FLC Category (edit)', 'Remarks', '', '']);
  styleHeader(dashboard.getRow(14));
  components.forEach((item) => dashboard.addRow([item.component_type || 'Unspecified', Number(item.quantity || 0), '', '', '', '']));
  const lastStockRow = Math.max(15, dashboard.rowCount);
  applyTable(dashboard, 14, lastStockRow, 4);
  dashboard.autoFilter = { from: { row: 14, column: 1 }, to: { row: lastStockRow, column: 4 } };
  dashboard.mergeCells('A' + (lastStockRow + 2) + ':F' + (lastStockRow + 2));
  dashboard.getCell('A' + (lastStockRow + 2)).value = 'Manual fields are intentionally left blank for review and completion before sending.';
  dashboard.getCell('A' + (lastStockRow + 2)).font = { italic: true, color: { argb: '9C6500' } };
  dashboard.getCell('A' + (lastStockRow + 2)).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2CC' } };
  dashboard.getCell('C15').dataValidation = { type: 'list', allowBlank: true, formulae: ['"New FLC,Old FLC,Not FLC"'] };
  for (let r = 16; r <= lastStockRow; r += 1) {
    dashboard.getCell('C' + r).dataValidation = { type: 'list', allowBlank: true, formulae: ['"New FLC,Old FLC,Not FLC"'] };
  }
  dashboard.views = [{ state: 'normal', zoomScale: 90 }];
  const reqTitleRow = lastStockRow + 4;
  dashboard.mergeCells(reqTitleRow, 1, reqTitleRow, 3);
  dashboard.getCell(reqTitleRow, 1).value = 'OUTSTANDING INSERT REQUIREMENT';
  styleHeader(dashboard.getRow(reqTitleRow));
  dashboard.addRow([]);
  dashboard.addRow(['Vehicle Type', 'Required Inserts', '']);
  styleHeader(dashboard.getRow(reqTitleRow + 2));
  (insertRequirements || []).forEach((item) => dashboard.addRow([item.vehicle_type, Number(item.quantity || 0), '']));
  dashboard.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, paperSize: 9 };

  const flc = workbook.addWorksheet('FLC Stock Summary');
  setWidths(flc, [25, 22, 20, 20, 22, 30]);
  addBranding(workbook, flc, location.location_name, 'NEW FLC & OLD FLC STOCK SUMMARY', 6);
  flc.mergeCells('A5:F5');
  flc.getCell('A5').value = 'NEW FLC';
  styleHeader(flc.getRow(5));
  flc.addRow(['Material', 'Warehouse Quantity', 'Uno Minda Quantity', 'Total Quantity', 'FLC Sets', 'Remarks / Manual Classification']);
  styleHeader(flc.getRow(6));
  ['Pallet / Pallet Lid & Sleeve', 'Separator', 'Insert'].forEach(name => flc.addRow([name, '', '', '', '', 'Enter quantities / confirm classification']));
  flc.mergeCells('A11:F11');
  flc.getCell('A11').value = 'OLD FLC';
  styleHeader(flc.getRow(11));
  flc.addRow(['Material', 'Warehouse Quantity', 'Uno Minda Quantity', 'Total Quantity', 'FLC Sets', 'Remarks / Manual Classification']);
  styleHeader(flc.getRow(12));
  ['Pallet', 'Lid', 'Sleeve', 'Separator', 'Insert MC', 'Insert SC'].forEach(name => flc.addRow([name, '', '', '', '', 'Enter quantities / confirm classification']));
  flc.mergeCells('A20:F20');
  flc.getCell('A20').value = 'FLC AVAILABILITY TOTALS';
  styleHeader(flc.getRow(20));
  flc.addRow(['Availability', 'New FLC', 'Old FLC', 'Total FLC', 'Verified By', 'Remarks']);
  styleHeader(flc.getRow(21));
  flc.addRow(['Unostar Supa Warehouse', '', '', '', '', '']);
  flc.addRow(['Uno Minda Plant', '', '', '', '', '']);
  flc.addRow(['Total FLC Availability', '', '', '', '', '']);
  applyTable(flc, 6, 9, 6);
  applyTable(flc, 12, 18, 6);
  applyTable(flc, 21, 24, 6);
  flc.getCell('D7').value = { formula: 'IF(COUNTA(B7:C7)=0,"",SUM(B7:C7))' };
  flc.getCell('D8').value = { formula: 'IF(COUNTA(B8:C8)=0,"",SUM(B8:C8))' };
  flc.getCell('D9').value = { formula: 'IF(COUNTA(B9:C9)=0,"",SUM(B9:C9))' };
  for (let r = 13; r <= 18; r += 1) flc.getCell('D' + r).value = { formula: 'IF(COUNTA(B' + r + ':C' + r + ')=0,"",SUM(B' + r + ':C' + r + '))' };
  flc.getCell('B24').value = { formula: 'IF(COUNTA(B22:B23)=0,"",SUM(B22:B23))' };
  flc.getCell('C24').value = { formula: 'IF(COUNTA(C22:C23)=0,"",SUM(C22:C23))' };
  flc.getCell('D24').value = { formula: 'IF(COUNTA(D22:D23)=0,"",SUM(D22:D23))' };
  flc.views = [{ state: 'normal', zoomScale: 90 }];
  flc.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, paperSize: 9 };

  addEditableRegister(
    workbook, location.location_name, 'Inward Register', 'INWARD MATERIAL REGISTER',
    ['Date', 'Supplier', 'Supplier Challan No.', 'Vehicle No.', 'Material', 'Quantity', 'Received By', 'Remarks'],
    [15, 24, 21, 18, 24, 14, 20, 30],
    'MANUAL ENTRY: Fill inward receipt details after checking the physical inward documents. No historical inward entries are generated automatically.'
  );
  addEditableRegister(
    workbook, location.location_name, 'Outward Register', 'OUTWARD MATERIAL REGISTER',
    ['Date', 'Customer / Location', 'Delivery Challan No.', 'Vehicle No.', 'Material', 'Quantity', 'Dispatched By', 'Remarks'],
    [15, 25, 21, 18, 24, 14, 20, 30],
    'MANUAL ENTRY: Verify and enter outward transaction details against the signed delivery challan before sending.'
  );

  return workbook.xlsx.writeBuffer();
}

module.exports = { buildStockReportWorkbook };
