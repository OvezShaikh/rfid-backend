const path = require('path');
const PDFDocument = require('pdfkit');

const mm = (value) => (value * 72) / 25.4;
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'unostar-logo.png');
const DEFAULT_TO_ADDRESS = 'Supa Parner Industrial Area, Village Apdhup, Ahilyanagar - 414301';

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
}

function renderDispatchEmailPdf(data) {
  return new Promise((resolve, reject) => {
    // Match the existing frontend ChallanPrint page size and fixed print layout.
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
        Subject: 'Dispatch delivery challan',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const left = margin;
    const right = pageWidth - margin;
    const width = right - left;
    const black = '#000000';
    const gray = '#EEEEEE';
    const val = (value, fallback = '') => value == null || value === '' ? fallback : String(value);
    const line = (x1, y1, x2, y2, lineWidth = 0.6) => {
      doc.save().lineWidth(lineWidth).strokeColor(black)
        .moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
    };
    const rect = (x, y, w, h, fill) => {
      if (fill) doc.save().fillColor(fill).rect(x, y, w, h).fill().restore();
      doc.save().lineWidth(0.6).strokeColor(black).rect(x, y, w, h).stroke().restore();
    };

    let y = margin;

    // Header: logo and company identity as shown in the frontend challan.
    const logoW = mm(22);
    const logoH = mm(15);
    try {
      doc.image(LOGO_PATH, left, y + mm(1), { fit: [logoW, logoH], align: 'left', valign: 'center' });
    } catch (error) {
      console.warn('[dispatch-email-pdf] Logo could not be rendered:', error.message);
    }
    const companyX = left + logoW + mm(2);
    const companyW = width - logoW - mm(2);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(black)
      .text('Unostar Value Chain Pvt. Ltd.', companyX, y + mm(1.5), { width: companyW });
    doc.font('Helvetica').fontSize(6.2)
      .text('Plot no. PAP-67, Supa - Parner Industrial Park, Taluka - Parner, Dist.-Ahilyanagar',
        companyX, y + mm(7.5), { width: companyW });
    y += mm(17);
    line(left, y, right, y, 1.1);

    y += mm(2);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(black)
      .text('DELIVERY CHALLAN', left, y, { width, align: 'center' });
    y += mm(7);

    // Recipient and challan metadata block.
    const infoY = y;
    // Allow enough vertical room for the recipient address and the QR block,
    // matching the frontend ChallanPrint address panel.
    const infoH = mm(53);
    const splitX = left + width * 0.47;
    rect(left, infoY, width, infoH);
    line(splitX, infoY, splitX, infoY + infoH);
    doc.font('Helvetica-Bold').fontSize(7.5).text('To,', left + mm(2), infoY + mm(2));
    doc.font('Helvetica-Bold').fontSize(8.5)
      .text(val(data.to_name, 'Uno Minda Limited'), left + mm(2), infoY + mm(7), { width: splitX - left - mm(4) });

    const recipientAddress = val(data.to_address, DEFAULT_TO_ADDRESS);
    const recipientAddressX = left + mm(2);
    const recipientAddressY = infoY + mm(13);
    const recipientAddressWidth = splitX - left - mm(4);
    doc.font('Helvetica').fontSize(6.8)
      .text(recipientAddress, recipientAddressX, recipientAddressY,
        { width: recipientAddressWidth, lineGap: 1 });

    // Match the frontend QR dimensions (64 CSS px ≈ 17 mm) and center it
    // directly below the recipient address, inside the same address box.
    if (data.acknowledgement_qr) {
      const addressHeight = doc.heightOfString(recipientAddress, {
        width: recipientAddressWidth,
        lineGap: 1,
      });
      const qrBuffer = Buffer.from(data.acknowledgement_qr.split(',')[1], 'base64');
      const qrSize = mm(17);
      const qrX = left + ((splitX - left) - qrSize) / 2;
      const qrY = recipientAddressY + addressHeight + mm(2);
      doc.image(qrBuffer, qrX, qrY, { width: qrSize, height: qrSize });
      doc.font('Helvetica-Bold').fontSize(5.8).fillColor(black)
        .text('SCAN TO VIEW / ACKNOWLEDGE', left + mm(1), qrY + qrSize + mm(0.7), {
          width: splitX - left - mm(2),
          align: 'center',
        });
    }

    const details = [
      ['Challan No. :', val(data.challan_no)],
      ['Date :', formatDate(data.challan_date || data.created_at)],
      ['L.R. No. :', val(data.lr_no)],
      ['Vehicle No. :', val(data.vehicle_no)],
      ['Driver Name :', val(data.driver_name)],
      ['Mob. :', val(data.driver_mob)],
    ];
    const detailsX = splitX + mm(1.5);
    const detailsW = right - detailsX - mm(1.5);
    const detailRowH = infoH / details.length;
    details.forEach(([label, value], index) => {
      const rowY = infoY + index * detailRowH;
      if (index) line(splitX, rowY, right, rowY, 0.45);
      doc.font('Helvetica').fontSize(6.7).fillColor(black)
        .text(label, detailsX, rowY + mm(1.5), { width: mm(23) });
      doc.font(index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.7)
        .text(value, detailsX + mm(23), rowY + mm(1.5), { width: detailsW - mm(24), ellipsis: true });
    });
    y = infoY + infoH + mm(2);

    const sets = data.sets || [];
    const motorcycle = sets.filter((set) => String(set.vehicle_type || '').trim().toLowerCase() === 'motorcycle').length;
    const scooter = sets.filter((set) => String(set.vehicle_type || '').trim().toLowerCase() === 'scooter').length;
    const looseCount = Number(data.loose_components_count || 0);
    const summaryH = mm(9);
    rect(left, y, width, summaryH);
    doc.font('Helvetica-Bold').fontSize(6.3).fillColor(black)
      .text('Dispatch Summary:', left + mm(2), y + mm(3), { continued: true })
      .font('Helvetica')
      .text('  Total Sets: ' + sets.length + '   Motorcycle: ' + motorcycle + '   Scooter: ' + scooter + '   Loose Components: ' + looseCount);
    y += summaryH + mm(2);

    doc.font('Helvetica').fontSize(7).fillColor(black).text('Dear Sir,', left, y);
    y += mm(4);
    doc.font('Helvetica').fontSize(6.6)
      .text('Kindly receive the following materials in good condition. Please acknowledge receipt by returning one duly signed and stamped copy of the delivery challan to us.',
        left, y, { width, height: mm(9), lineGap: 1 });
    y += mm(10);

    // Five material rows and the large blank table area match the frontend print view.
    const footerH = mm(29);
    const footerY = pageHeight - margin - footerH;
    const tableBottom = footerY - mm(2);
    const tableH = tableBottom - y;
    rect(left, y, width, tableH);
    const headerH = mm(8);
    doc.save().fillColor(gray).rect(left, y, width, headerH).fill().restore();
    line(left, y + headerH, right, y + headerH, 0.6);

    const cols = [mm(13), mm(23), width - mm(13 + 23 + 17 + 20), mm(17), mm(20)];
    const x = [left];
    cols.forEach((w) => x.push(x[x.length - 1] + w));
    for (let i = 1; i < x.length - 1; i += 1) line(x[i], y, x[i], tableBottom, 0.55);

    const headers = ['Sr. No.', 'Material Code', 'Description of Material', 'UOM', 'Quantity'];
    headers.forEach((label, index) => {
      doc.font('Helvetica-Bold').fontSize(5.8).fillColor(black)
        .text(label, x[index] + mm(0.5), y + mm(2.5), { width: cols[index] - mm(1), align: 'center' });
    });

    const quantities = new Map();
    (data.components || []).forEach((item) => {
      quantities.set(String(item.type || '').trim().toLowerCase(), Number(item.qty || 0));
    });
    const rows = [
      ['1)', '', 'Pallets', 'NOS', quantities.get('pallet') || 0],
      ['2)', '', 'Sleeves', 'NOS', quantities.get('sleeve') || 0],
      ['3)', '', 'Top Lid', 'NOS', quantities.get('lid') || 0],
      ['4)', '', 'Insert', 'NOS', quantities.get('insert') || 0],
      ['5)', '', 'Separator', 'NOS', quantities.get('layer pad') || 0],
    ];
    const rowH = mm(8);
    rows.forEach((row, rowIndex) => {
      const rowY = y + headerH + rowIndex * rowH;
      line(left, rowY + rowH, right, rowY + rowH, 0.45);
      row.forEach((cell, colIndex) => {
        doc.font(colIndex === 4 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.5).fillColor(black)
          .text(String(cell), x[colIndex] + mm(0.8), rowY + mm(2.3), {
            width: cols[colIndex] - mm(1.6),
            align: colIndex === 0 || colIndex === 3 ? 'center' : colIndex === 4 ? 'right' : 'left',
            ellipsis: true,
          });
      });
    });

    // Footer split and signature area.
    rect(left, footerY, width, footerH);
    const mid = left + width / 2;
    line(mid, footerY, mid, footerY + footerH);
    doc.font('Helvetica').fontSize(6.5).fillColor(black)
      .text('GST No. : ______________________', left + mm(2), footerY + mm(2))
      .text('Dispatched Through _________________', left + mm(2), footerY + mm(8))
      .font('Helvetica-Bold').text('For Unostar Value Chain Pvt. Ltd.', left + mm(2), footerY + mm(15))
      .text('Dispatch Supervisor', left + mm(2), footerY + mm(21))
      .text('Dispatch in Shift - (1/2/3)', left + mm(2), footerY + mm(25));
    doc.font('Helvetica').fontSize(6.5)
      .text("Receiver's Signature with Rubber Stamp", mid + mm(2), footerY + mm(22),
        { width: width / 2 - mm(4), align: 'center' });

    doc.end();
  });
}

module.exports = { renderDispatchEmailPdf };
