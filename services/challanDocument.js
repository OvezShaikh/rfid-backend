const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const db = require('../config/db');
const emailTrigger = require('./emailTrigger');
const { renderDispatchEmailPdf } = require('./dispatchEmailPdf');
const QRCode = require('qrcode');
const { getOrCreateAcknowledgement } = require('./challanAcknowledgement');

const mm = (value) => (value * 72) / 25.4;
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'unostar-logo.png');
const DEFAULT_TO_ADDRESS = 'Supa Parner Industrial Area, Village Apdhup, Ahilyanagar - 414301';

async function getChallanDataById(challanId) {
  const [headers] = await db.query([
    'SELECT dc.*, source.location_name AS from_name,',
    'destination.location_name AS destination_location_name',
    'FROM delivery_challans dc',
    'LEFT JOIN locations source ON source.id = dc.from_location_id',
    'LEFT JOIN locations destination ON destination.id = dc.to_location_id',
    'WHERE dc.id = ? LIMIT 1',
  ].join(' '), [challanId]);

  if (!headers.length) {
    const error = new Error('Delivery challan ' + challanId + ' was not found.');
    error.statusCode = 404;
    throw error;
  }

  const [sets] = await db.query([
    'SELECT cs.set_id, c.vehicle_type, COUNT(comp.id) AS parts_count',
    'FROM challan_sets cs JOIN containers c ON cs.set_id = c.set_id',
    'LEFT JOIN components comp ON c.set_id = comp.set_id',
    'WHERE cs.challan_id = ? GROUP BY cs.set_id, c.vehicle_type ORDER BY cs.set_id',
  ].join(' '), [challanId]);

  const [components] = await db.query([
    'SELECT item_totals.type, SUM(item_totals.qty) AS qty FROM (',
    'SELECT comp.type, COUNT(*) AS qty FROM components comp',
    'JOIN challan_sets cs ON comp.set_id = cs.set_id',
    "WHERE cs.challan_id = ? AND LOWER(TRIM(comp.type)) <> 'layer pad' GROUP BY comp.type",
    'UNION ALL',
    'SELECT comp.type, COUNT(*) AS qty FROM components comp',
    'JOIN challan_loose_components clc ON clc.asset_id = comp.asset_id',
    "WHERE clc.challan_id = ? AND LOWER(TRIM(comp.type)) <> 'layer pad' GROUP BY comp.type",
    ') item_totals GROUP BY item_totals.type',
  ].join(' '), [challanId, challanId]);

  const [[separatorRow]] = await db.query([
    'SELECT COALESCE(SUM(CASE',
    "WHEN LOWER(TRIM(c.vehicle_type)) = 'motorcycle' THEN 2",
    "WHEN LOWER(TRIM(c.vehicle_type)) = 'scooter' THEN 3 ELSE 0 END), 0) AS qty",
    'FROM challan_sets cs JOIN containers c ON c.set_id = cs.set_id',
    'WHERE cs.challan_id = ?',
  ].join(' '), [challanId]);

  const [[looseCountRow]] = await db.query(
    'SELECT COUNT(*) AS qty FROM challan_loose_components WHERE challan_id = ?',
    [challanId]
  );

  const acknowledgement = await getOrCreateAcknowledgement(challanId);
  const configuredFrontendUrl = process.env.FRONTEND_URL || 'https://rfid-frontend-bice.vercel.app';
  const frontendBaseUrl = configuredFrontendUrl.endsWith('/') ? configuredFrontendUrl.slice(0, -1) : configuredFrontendUrl;
  const acknowledgementUrl = frontendBaseUrl + '/acknowledge/' + acknowledgement.token;
  const acknowledgementQr = await QRCode.toDataURL(acknowledgementUrl, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 180,
  });

  const separatorQty = Number(separatorRow?.qty || 0);
  if (separatorQty > 0) components.push({ type: 'Layer Pad', qty: separatorQty });

  return {
    ...headers[0],
    sets,
    components,
    loose_components_count: Number(looseCountRow?.qty || 0),
    acknowledgement_url: acknowledgementUrl,
    acknowledgement_qr: acknowledgementQr,
    acknowledgement_status: acknowledgement.status,
    acknowledged_at: acknowledgement.acknowledged_at,
  };
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
}

function drawChallanPdf(data) {
  return new Promise((resolve, reject) => {
    const pageWidth = mm(120);
    const pageHeight = mm(250);
    const margin = mm(4);
    const doc = new PDFDocument({
      size: [pageWidth, pageHeight],
      margins: { top: margin, right: margin, bottom: margin, left: margin },
      compress: true,
      info: {
        Title: 'Delivery Challan ' + (data.challan_no || ''),
        Author: 'Unostar Value Chain Pvt. Ltd.',
        Subject: 'RFID dispatch delivery challan',
      },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const left = margin;
    const right = pageWidth - margin;
    const contentWidth = right - left;
    const black = '#000000';
    const gray = '#EEEEEE';
    const line = (x1, y1, x2, y2, width = 0.7) => {
      doc.save().lineWidth(width).strokeColor(black).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
    };
    const box = (x, y, width, height, fill = null) => {
      if (fill) doc.save().fillColor(fill).rect(x, y, width, height).fill().restore();
      doc.save().lineWidth(0.7).strokeColor(black).rect(x, y, width, height).stroke().restore();
    };
    const value = (input, fallback = '') => (input == null || input === '' ? fallback : String(input));

    let y = margin;
    const logoWidth = mm(22);
    const logoHeight = mm(15);
    if (fs.existsSync(LOGO_PATH)) {
      try {
        doc.image(LOGO_PATH, left, y, { fit: [logoWidth, logoHeight], align: 'left', valign: 'center' });
      } catch (error) {
        console.warn('[challan-pdf] Could not render Unostar logo:', error.message);
      }
    }
    const companyX = left + logoWidth + mm(2);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(black)
      .text('Unostar Value Chain Pvt. Ltd.', companyX, y + mm(2), { width: contentWidth - logoWidth - mm(2) });
    doc.font('Helvetica').fontSize(6.2)
      .text('Plot no. PAP-67, Supa - Parner Industrial Park, Taluka - Parner, Dist.-Ahilyanagar',
        companyX, y + mm(8), { width: contentWidth - logoWidth - mm(2), lineGap: 1 });
    y += mm(17);
    line(left, y, right, y, 1.5);

    y += mm(2);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(black)
      .text('DELIVERY CHALLAN', left, y, { width: contentWidth, align: 'center' });
    y += mm(7);

    const infoY = y;
    const infoHeight = mm(43);
    const leftWidth = contentWidth * 0.47;
    box(left, infoY, contentWidth, infoHeight);
    line(left + leftWidth, infoY, left + leftWidth, infoY + infoHeight);
    doc.font('Helvetica-Bold').fontSize(7.5).text('To,', left + mm(2), infoY + mm(2));
    doc.font('Helvetica-Bold').fontSize(8.5)
      .text(value(data.to_name, 'Uno Minda Limited'), left + mm(2), infoY + mm(7), { width: leftWidth - mm(4) });
    doc.font('Helvetica').fontSize(6.8)
      .text(value(data.to_address, DEFAULT_TO_ADDRESS), left + mm(2), infoY + mm(13),
        { width: leftWidth - mm(4), height: mm(25), lineGap: 1 });

    const detailX = left + leftWidth + mm(1.5);
    const detailWidth = contentWidth - leftWidth - mm(3);
    const detailRows = [
      ['Challan No. :', value(data.challan_no)],
      ['Date :', formatDate(data.challan_date || data.created_at)],
      ['L.R. No. :', value(data.lr_no)],
      ['Vehicle No. :', value(data.vehicle_no)],
      ['Driver Name :', value(data.driver_name)],
      ['Mob. :', value(data.driver_mob)],
    ];
    const rowHeight = infoHeight / detailRows.length;
    detailRows.forEach(([label, text], index) => {
      const rowY = infoY + index * rowHeight;
      if (index > 0) line(left + leftWidth, rowY, right, rowY, 0.45);
      doc.font('Helvetica').fontSize(6.7).fillColor(black)
        .text(label, detailX, rowY + mm(1.5), { width: mm(23) });
      doc.font(index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.7)
        .text(text, detailX + mm(23), rowY + mm(1.5), { width: detailWidth - mm(24), ellipsis: true });
    });
    y = infoY + infoHeight + mm(2);

    const motorcycle = (data.sets || []).filter((set) => String(set.vehicle_type || '').trim().toLowerCase() === 'motorcycle').length;
    const scooter = (data.sets || []).filter((set) => String(set.vehicle_type || '').trim().toLowerCase() === 'scooter').length;
    const totalSets = (data.sets || []).length;
    const looseCount = Number(data.loose_components_count || 0);
    const summaryHeight = mm(9);
    box(left, y, contentWidth, summaryHeight);
    doc.font('Helvetica-Bold').fontSize(6.3).fillColor(black)
      .text('Dispatch Summary:', left + mm(2), y + mm(3), { continued: true })
      .font('Helvetica').text('  Total Sets: ' + totalSets + '   Motorcycle: ' + motorcycle + '   Scooter: ' + scooter + '   Loose Components: ' + looseCount);
    y += summaryHeight + mm(2);

    doc.font('Helvetica').fontSize(7).fillColor(black).text('Dear Sir,', left, y);
    y += mm(4);
    doc.font('Helvetica').fontSize(6.6)
      .text('Kindly receive the following materials in good condition. Please acknowledge receipt by returning one duly signed and stamped copy of the delivery challan to us.',
        left, y, { width: contentWidth, height: mm(9), lineGap: 1 });
    y += mm(10);

    const footerHeight = mm(29);
    const footerY = pageHeight - margin - footerHeight;
    const tableBottom = footerY - mm(2);
    const tableHeight = tableBottom - y;
    box(left, y, contentWidth, tableHeight);
    const headerHeight = mm(8);
    doc.save().fillColor(gray).rect(left, y, contentWidth, headerHeight).fill().restore();
    line(left, y + headerHeight, right, y + headerHeight, 0.7);

    const col = {
      serial: mm(13),
      code: mm(23),
      description: contentWidth - mm(13 + 23 + 17 + 20),
      uom: mm(17),
      quantity: mm(20),
    };
    const colX = [left, left + col.serial, left + col.serial + col.code,
      left + col.serial + col.code + col.description,
      left + col.serial + col.code + col.description + col.uom, right];
    for (let index = 1; index < colX.length - 1; index += 1) line(colX[index], y, colX[index], tableBottom, 0.55);
    const headers = [
      ['Sr. No.', col.serial],
      ['Material Code', col.code],
      ['Description of Material', col.description],
      ['UOM', col.uom],
      ['Quantity', col.quantity],
    ];
    let hx = left;
    headers.forEach(([label, width]) => {
      doc.font('Helvetica-Bold').fontSize(5.8).fillColor(black)
        .text(label, hx + mm(0.5), y + mm(2.5), { width: width - mm(1), align: 'center' });
      hx += width;
    });

    const quantities = new Map();
    (data.components || []).forEach((component) => {
      quantities.set(String(component.type || '').trim().toLowerCase(), Number(component.qty || 0));
    });
    const rows = [
      ['1)', '', 'Pallets', 'NOS', quantities.get('pallet') || 0],
      ['2)', '', 'Sleeves', 'NOS', quantities.get('sleeve') || 0],
      ['3)', '', 'Top Lid', 'NOS', quantities.get('lid') || 0],
      ['4)', '', 'Insert', 'NOS', quantities.get('insert') || 0],
      ['5)', '', 'Separator', 'NOS', quantities.get('layer pad') || 0],
    ];
    const itemRowHeight = mm(8);
    rows.forEach((row, index) => {
      const rowY = y + headerHeight + index * itemRowHeight;
      if (rowY + itemRowHeight <= tableBottom) {
        line(left, rowY + itemRowHeight, right, rowY + itemRowHeight, 0.45);
        let x = left;
        row.forEach((cell, cellIndex) => {
          const width = headers[cellIndex][1];
          doc.font(cellIndex === 4 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.5).fillColor(black)
            .text(String(cell), x + mm(0.8), rowY + mm(2.3), {
              width: width - mm(1.6),
              align: cellIndex === 0 || cellIndex === 3 ? 'center' : cellIndex === 4 ? 'right' : 'left',
              ellipsis: true,
            });
          x += width;
        });
      }
    });

    if (data.acknowledgement_qr) {
      const qrBuffer = Buffer.from(data.acknowledgement_qr.split(',')[1], 'base64');
      const qrSize = mm(20);
      doc.image(qrBuffer, right - qrSize - mm(2), tableBottom - qrSize - mm(2), {
        width: qrSize, height: qrSize,
      });
      doc.font('Helvetica').fontSize(5.5).fillColor(black)
        .text('Scan to acknowledge DC', right - mm(35), tableBottom - mm(7), { width: mm(33), align: 'center' });
    }

    box(left, footerY, contentWidth, footerHeight);
    const footerMid = left + contentWidth / 2;
    line(footerMid, footerY, footerMid, footerY + footerHeight);
    doc.font('Helvetica').fontSize(6.5).fillColor(black)
      .text('GST No. : ______________________', left + mm(2), footerY + mm(2))
      .text('Dispatched Through _________________', left + mm(2), footerY + mm(8))
      .font('Helvetica-Bold').text('For Unostar Value Chain Pvt. Ltd.', left + mm(2), footerY + mm(15))
      .text('Dispatch Supervisor', left + mm(2), footerY + mm(21))
      .text('Dispatch in Shift - (1/2/3)', left + mm(2), footerY + mm(25));
    doc.font('Helvetica').fontSize(6.5)
      .text("Receiver's Signature with Rubber Stamp", footerMid + mm(2), footerY + mm(22),
        { width: contentWidth / 2 - mm(4), align: 'center' });

    doc.end();
  });
}

async function generateChallanPdf(challanId) {
  const data = await getChallanDataById(challanId);
  const content = await drawChallanPdf(data);
  const safeNumber = String(data.challan_no || ('DC-' + challanId)).replace(/[^a-zA-Z0-9_-]/g, '_');
  return { data, filename: safeNumber + '.pdf', content };
}

async function sendDcCreatedEmail({ challanId, challanNo, toId, vehicleNo, driverName }) {
  const data = await getChallanDataById(challanId);
  const content = await renderDispatchEmailPdf(data);
  const safeNumber = String(data.challan_no || ('DC-' + challanId)).replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = safeNumber + '.pdf';
  const itemCount = (data.components || []).reduce((total, component) => total + Number(component.qty || 0), 0);
  const result = await emailTrigger.trigger('dc_created', {
    location_id: toId || data.to_location_id,
    dc_number: challanNo || data.challan_no,
    from_location: data.from_name || 'Unknown',
    to_location: data.destination_location_name || 'Unknown',
    vehicle_no: vehicleNo || data.vehicle_no || '-',
    driver_name: driverName || data.driver_name || '-',
    item_count: itemCount,
    created_at: new Date(data.challan_date || data.created_at || Date.now())
      .toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
  }, {
    attachments: [{ filename, content, contentType: 'application/pdf' }],
  });

  if (!result?.sent) {
    console.warn('[email] dc_created not sent:', result?.reason || result?.error || 'unknown reason');
  }
  return result;
}

module.exports = { getChallanDataById, generateChallanPdf, sendDcCreatedEmail };
), '');
  const acknowledgementUrl = frontendBaseUrl + '/acknowledge/' + acknowledgement.token;
  const acknowledgementQr = await QRCode.toDataURL(acknowledgementUrl, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 180,
  });

  const separatorQty = Number(separatorRow?.qty || 0);
  if (separatorQty > 0) components.push({ type: 'Layer Pad', qty: separatorQty });

  return {
    ...headers[0],
    sets,
    components,
    loose_components_count: Number(looseCountRow?.qty || 0),
    acknowledgement_url: acknowledgementUrl,
    acknowledgement_qr: acknowledgementQr,
    acknowledgement_status: acknowledgement.status,
    acknowledged_at: acknowledgement.acknowledged_at,
  };
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
}

function drawChallanPdf(data) {
  return new Promise((resolve, reject) => {
    const pageWidth = mm(120);
    const pageHeight = mm(250);
    const margin = mm(4);
    const doc = new PDFDocument({
      size: [pageWidth, pageHeight],
      margins: { top: margin, right: margin, bottom: margin, left: margin },
      compress: true,
      info: {
        Title: 'Delivery Challan ' + (data.challan_no || ''),
        Author: 'Unostar Value Chain Pvt. Ltd.',
        Subject: 'RFID dispatch delivery challan',
      },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const left = margin;
    const right = pageWidth - margin;
    const contentWidth = right - left;
    const black = '#000000';
    const gray = '#EEEEEE';
    const line = (x1, y1, x2, y2, width = 0.7) => {
      doc.save().lineWidth(width).strokeColor(black).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
    };
    const box = (x, y, width, height, fill = null) => {
      if (fill) doc.save().fillColor(fill).rect(x, y, width, height).fill().restore();
      doc.save().lineWidth(0.7).strokeColor(black).rect(x, y, width, height).stroke().restore();
    };
    const value = (input, fallback = '') => (input == null || input === '' ? fallback : String(input));

    let y = margin;
    const logoWidth = mm(22);
    const logoHeight = mm(15);
    if (fs.existsSync(LOGO_PATH)) {
      try {
        doc.image(LOGO_PATH, left, y, { fit: [logoWidth, logoHeight], align: 'left', valign: 'center' });
      } catch (error) {
        console.warn('[challan-pdf] Could not render Unostar logo:', error.message);
      }
    }
    const companyX = left + logoWidth + mm(2);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(black)
      .text('Unostar Value Chain Pvt. Ltd.', companyX, y + mm(2), { width: contentWidth - logoWidth - mm(2) });
    doc.font('Helvetica').fontSize(6.2)
      .text('Plot no. PAP-67, Supa - Parner Industrial Park, Taluka - Parner, Dist.-Ahilyanagar',
        companyX, y + mm(8), { width: contentWidth - logoWidth - mm(2), lineGap: 1 });
    y += mm(17);
    line(left, y, right, y, 1.5);

    y += mm(2);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(black)
      .text('DELIVERY CHALLAN', left, y, { width: contentWidth, align: 'center' });
    y += mm(7);

    const infoY = y;
    const infoHeight = mm(43);
    const leftWidth = contentWidth * 0.47;
    box(left, infoY, contentWidth, infoHeight);
    line(left + leftWidth, infoY, left + leftWidth, infoY + infoHeight);
    doc.font('Helvetica-Bold').fontSize(7.5).text('To,', left + mm(2), infoY + mm(2));
    doc.font('Helvetica-Bold').fontSize(8.5)
      .text(value(data.to_name, 'Uno Minda Limited'), left + mm(2), infoY + mm(7), { width: leftWidth - mm(4) });
    doc.font('Helvetica').fontSize(6.8)
      .text(value(data.to_address, DEFAULT_TO_ADDRESS), left + mm(2), infoY + mm(13),
        { width: leftWidth - mm(4), height: mm(25), lineGap: 1 });

    const detailX = left + leftWidth + mm(1.5);
    const detailWidth = contentWidth - leftWidth - mm(3);
    const detailRows = [
      ['Challan No. :', value(data.challan_no)],
      ['Date :', formatDate(data.challan_date || data.created_at)],
      ['L.R. No. :', value(data.lr_no)],
      ['Vehicle No. :', value(data.vehicle_no)],
      ['Driver Name :', value(data.driver_name)],
      ['Mob. :', value(data.driver_mob)],
    ];
    const rowHeight = infoHeight / detailRows.length;
    detailRows.forEach(([label, text], index) => {
      const rowY = infoY + index * rowHeight;
      if (index > 0) line(left + leftWidth, rowY, right, rowY, 0.45);
      doc.font('Helvetica').fontSize(6.7).fillColor(black)
        .text(label, detailX, rowY + mm(1.5), { width: mm(23) });
      doc.font(index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.7)
        .text(text, detailX + mm(23), rowY + mm(1.5), { width: detailWidth - mm(24), ellipsis: true });
    });
    y = infoY + infoHeight + mm(2);

    const motorcycle = (data.sets || []).filter((set) => String(set.vehicle_type || '').trim().toLowerCase() === 'motorcycle').length;
    const scooter = (data.sets || []).filter((set) => String(set.vehicle_type || '').trim().toLowerCase() === 'scooter').length;
    const totalSets = (data.sets || []).length;
    const looseCount = Number(data.loose_components_count || 0);
    const summaryHeight = mm(9);
    box(left, y, contentWidth, summaryHeight);
    doc.font('Helvetica-Bold').fontSize(6.3).fillColor(black)
      .text('Dispatch Summary:', left + mm(2), y + mm(3), { continued: true })
      .font('Helvetica').text('  Total Sets: ' + totalSets + '   Motorcycle: ' + motorcycle + '   Scooter: ' + scooter + '   Loose Components: ' + looseCount);
    y += summaryHeight + mm(2);

    doc.font('Helvetica').fontSize(7).fillColor(black).text('Dear Sir,', left, y);
    y += mm(4);
    doc.font('Helvetica').fontSize(6.6)
      .text('Kindly receive the following materials in good condition. Please acknowledge receipt by returning one duly signed and stamped copy of the delivery challan to us.',
        left, y, { width: contentWidth, height: mm(9), lineGap: 1 });
    y += mm(10);

    const footerHeight = mm(29);
    const footerY = pageHeight - margin - footerHeight;
    const tableBottom = footerY - mm(2);
    const tableHeight = tableBottom - y;
    box(left, y, contentWidth, tableHeight);
    const headerHeight = mm(8);
    doc.save().fillColor(gray).rect(left, y, contentWidth, headerHeight).fill().restore();
    line(left, y + headerHeight, right, y + headerHeight, 0.7);

    const col = {
      serial: mm(13),
      code: mm(23),
      description: contentWidth - mm(13 + 23 + 17 + 20),
      uom: mm(17),
      quantity: mm(20),
    };
    const colX = [left, left + col.serial, left + col.serial + col.code,
      left + col.serial + col.code + col.description,
      left + col.serial + col.code + col.description + col.uom, right];
    for (let index = 1; index < colX.length - 1; index += 1) line(colX[index], y, colX[index], tableBottom, 0.55);
    const headers = [
      ['Sr. No.', col.serial],
      ['Material Code', col.code],
      ['Description of Material', col.description],
      ['UOM', col.uom],
      ['Quantity', col.quantity],
    ];
    let hx = left;
    headers.forEach(([label, width]) => {
      doc.font('Helvetica-Bold').fontSize(5.8).fillColor(black)
        .text(label, hx + mm(0.5), y + mm(2.5), { width: width - mm(1), align: 'center' });
      hx += width;
    });

    const quantities = new Map();
    (data.components || []).forEach((component) => {
      quantities.set(String(component.type || '').trim().toLowerCase(), Number(component.qty || 0));
    });
    const rows = [
      ['1)', '', 'Pallets', 'NOS', quantities.get('pallet') || 0],
      ['2)', '', 'Sleeves', 'NOS', quantities.get('sleeve') || 0],
      ['3)', '', 'Top Lid', 'NOS', quantities.get('lid') || 0],
      ['4)', '', 'Insert', 'NOS', quantities.get('insert') || 0],
      ['5)', '', 'Separator', 'NOS', quantities.get('layer pad') || 0],
    ];
    const itemRowHeight = mm(8);
    rows.forEach((row, index) => {
      const rowY = y + headerHeight + index * itemRowHeight;
      if (rowY + itemRowHeight <= tableBottom) {
        line(left, rowY + itemRowHeight, right, rowY + itemRowHeight, 0.45);
        let x = left;
        row.forEach((cell, cellIndex) => {
          const width = headers[cellIndex][1];
          doc.font(cellIndex === 4 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.5).fillColor(black)
            .text(String(cell), x + mm(0.8), rowY + mm(2.3), {
              width: width - mm(1.6),
              align: cellIndex === 0 || cellIndex === 3 ? 'center' : cellIndex === 4 ? 'right' : 'left',
              ellipsis: true,
            });
          x += width;
        });
      }
    });

    if (data.acknowledgement_qr) {
      const qrBuffer = Buffer.from(data.acknowledgement_qr.split(',')[1], 'base64');
      const qrSize = mm(20);
      doc.image(qrBuffer, right - qrSize - mm(2), tableBottom - qrSize - mm(2), {
        width: qrSize, height: qrSize,
      });
      doc.font('Helvetica').fontSize(5.5).fillColor(black)
        .text('Scan to acknowledge DC', right - mm(35), tableBottom - mm(7), { width: mm(33), align: 'center' });
    }

    box(left, footerY, contentWidth, footerHeight);
    const footerMid = left + contentWidth / 2;
    line(footerMid, footerY, footerMid, footerY + footerHeight);
    doc.font('Helvetica').fontSize(6.5).fillColor(black)
      .text('GST No. : ______________________', left + mm(2), footerY + mm(2))
      .text('Dispatched Through _________________', left + mm(2), footerY + mm(8))
      .font('Helvetica-Bold').text('For Unostar Value Chain Pvt. Ltd.', left + mm(2), footerY + mm(15))
      .text('Dispatch Supervisor', left + mm(2), footerY + mm(21))
      .text('Dispatch in Shift - (1/2/3)', left + mm(2), footerY + mm(25));
    doc.font('Helvetica').fontSize(6.5)
      .text("Receiver's Signature with Rubber Stamp", footerMid + mm(2), footerY + mm(22),
        { width: contentWidth / 2 - mm(4), align: 'center' });

    doc.end();
  });
}

async function generateChallanPdf(challanId) {
  const data = await getChallanDataById(challanId);
  const content = await drawChallanPdf(data);
  const safeNumber = String(data.challan_no || ('DC-' + challanId)).replace(/[^a-zA-Z0-9_-]/g, '_');
  return { data, filename: safeNumber + '.pdf', content };
}

async function sendDcCreatedEmail({ challanId, challanNo, toId, vehicleNo, driverName }) {
  const data = await getChallanDataById(challanId);
  const content = await renderDispatchEmailPdf(data);
  const safeNumber = String(data.challan_no || ('DC-' + challanId)).replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = safeNumber + '.pdf';
  const itemCount = (data.components || []).reduce((total, component) => total + Number(component.qty || 0), 0);
  const result = await emailTrigger.trigger('dc_created', {
    location_id: toId || data.to_location_id,
    dc_number: challanNo || data.challan_no,
    from_location: data.from_name || 'Unknown',
    to_location: data.destination_location_name || 'Unknown',
    vehicle_no: vehicleNo || data.vehicle_no || '-',
    driver_name: driverName || data.driver_name || '-',
    item_count: itemCount,
    created_at: new Date(data.challan_date || data.created_at || Date.now())
      .toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
  }, {
    attachments: [{ filename, content, contentType: 'application/pdf' }],
  });

  if (!result?.sent) {
    console.warn('[email] dc_created not sent:', result?.reason || result?.error || 'unknown reason');
  }
  return result;
}

module.exports = { getChallanDataById, generateChallanPdf, sendDcCreatedEmail };
