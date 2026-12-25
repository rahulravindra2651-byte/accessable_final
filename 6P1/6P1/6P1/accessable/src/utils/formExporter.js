import { jsPDF } from 'jspdf';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PDF_MARGIN_MM = 14;
const PDF_CONTENT_WIDTH_MM = A4_WIDTH_MM - PDF_MARGIN_MM * 2;
const DOCX_PAGE_MARGIN_TWIPS = 1080; // 0.75 in
const DOCX_MAX_IMAGE_PX = { width: 540, height: 680 };

/**
 * Builds an ordered list of { label, value, answered } entries from detected
 * form fields plus any extra keys present in formData.
 */
export const buildOrderedEntries = (fields = [], formData = {}) => {
  const seen = new Set();
  const entries = [];

  fields.forEach((field) => {
    if (!field || !field.label || seen.has(field.label)) return;
    seen.add(field.label);
    const rawValue = formData[field.label];
    const hasValue = rawValue !== undefined && rawValue !== null && String(rawValue).trim() !== '';
    entries.push({
      label: field.label,
      value: hasValue ? String(rawValue).trim() : 'Not answered',
      answered: hasValue,
      bbox: field.bbox || null,
      baseline: field.baseline || null,
      isSyntheticBbox: Boolean(field.isSyntheticBbox),
    });
  });

  Object.entries(formData || {}).forEach(([label, rawValue]) => {
    if (seen.has(label)) return;
    seen.add(label);
    const hasValue = rawValue !== undefined && rawValue !== null && String(rawValue).trim() !== '';
    entries.push({
      label,
      value: hasValue ? String(rawValue).trim() : 'Not answered',
      answered: hasValue,
      bbox: null,
    });
  });

  const answeredCount = entries.filter((entry) => entry.answered).length;
  return { entries, answeredCount, totalCount: entries.length };
};

/**
 * Computes proportional dimensions that fit inside maxWidth x maxHeight.
 */
export const fitDimensions = (srcWidth, srcHeight, maxWidth, maxHeight) => {
  const safeW = Number(srcWidth) > 0 ? Number(srcWidth) : maxWidth;
  const safeH = Number(srcHeight) > 0 ? Number(srcHeight) : maxHeight;
  const scale = Math.min(maxWidth / safeW, maxHeight / safeH);
  return {
    width: Math.max(1, Math.round(safeW * scale * 100) / 100),
    height: Math.max(1, Math.round(safeH * scale * 100) / 100),
    scale,
  };
};

/**
 * Decodes a base64 image data URI into a Uint8Array and jsPDF image format.
 * Returns null if the URI is missing or malformed.
 */
export const decodeImageDataUri = (dataUri) => {
  if (typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) {
    return null;
  }

  const marker = ';base64,';
  const markerIndex = dataUri.indexOf(marker);
  if (markerIndex === -1) return null;

  const mime = dataUri.slice('data:image/'.length, markerIndex).toLowerCase();
  const base64 = dataUri.slice(markerIndex + marker.length).trim();
  if (!base64) return null;

  try {
    let bytes;
    if (typeof window !== 'undefined' && typeof window.atob === 'function') {
      const binary = window.atob(base64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    } else {
      return null;
    }

    const format = mime === 'png' ? 'PNG' : mime === 'jpeg' || mime === 'jpg' ? 'JPEG' : null;
    if (!format) return null;

    return { bytes, format };
  } catch {
    return null;
  }
};

/**
 * Reads an image File into a PNG/JPEG data URI so both jsPDF and docx ImageRun
 * always receive a supported format without FileReader race conditions.
 */
export const readFileAsNormalizedImage = (file) =>
  new Promise((resolve) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      resolve(null);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = (event) => {
      const result = event.target?.result;
      if (typeof result !== 'string') {
        resolve(null);
        return;
      }

      if (file.type === 'image/png' || file.type === 'image/jpeg') {
        resolve(result);
        return;
      }

      // Convert WebP/GIF/BMP/SVG images to PNG via canvas for Word & PDF compatibility.
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(result);
        }
      };
      img.onerror = () => resolve(result);
      img.src = result;
    };
    reader.readAsDataURL(file);
  });

const hasNonLatin1Characters = (text) =>
  Array.from(String(text || '')).some((ch) => ch.codePointAt(0) > 255);

const drawPdfSummaryTableHeader = (doc, y) => {
  const labelColW = PDF_CONTENT_WIDTH_MM * 0.36;
  const valueColW = PDF_CONTENT_WIDTH_MM * 0.64;

  doc.setFillColor(30, 41, 59);
  doc.rect(PDF_MARGIN_MM, y, PDF_CONTENT_WIDTH_MM, 9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text('Field', PDF_MARGIN_MM + 3, y + 6);
  doc.text('Response', PDF_MARGIN_MM + labelColW + 3, y + 6);

  return { nextY: y + 9, labelColW, valueColW };
};

const renderPdfUnicodeSummaryPage = (doc, { entries, answeredCount, totalCount, languageName, exportDate }) => {
  const canvas = document.createElement('canvas');
  const scale = 2;
  const widthPx = 794;
  const heightPx = 1123;
  canvas.width = widthPx * scale;
  canvas.height = heightPx * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, widthPx, heightPx);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('AccessAble - Completed Form Summary', 40, 52);

  ctx.fillStyle = '#475569';
  ctx.font = '13px sans-serif';
  ctx.fillText(
    `Exported: ${exportDate}   |   Language: ${languageName}   |   Completed: ${answeredCount}/${totalCount}`,
    40,
    76
  );

  let y = 100;
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(40, y, widthPx - 80, 32);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('Field', 52, y + 21);
  ctx.fillText('Response', 310, y + 21);
  y += 32;

  entries.forEach((entry, idx) => {
    const rowH = 38;
    if (y + rowH > heightPx - 40) return;
    ctx.fillStyle = idx % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
    ctx.fillRect(40, y, widthPx - 80, rowH);
    ctx.strokeStyle = '#CBD5E1';
    ctx.strokeRect(40, y, widthPx - 80, rowH);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(entry.label.slice(0, 34), 52, y + 24);

    ctx.fillStyle = entry.answered ? '#1E293B' : '#64748B';
    ctx.font = entry.answered ? '13px sans-serif' : 'italic 13px sans-serif';
    ctx.fillText(entry.value.slice(0, 58), 310, y + 24);
    y += rowH;
  });

  const dataUrl = canvas.toDataURL('image/png');
  doc.addImage(dataUrl, 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
};

/**
 * Generates a formatted jsPDF document with an annotated scan (when available)
 * followed by a clean structured summary page.
 */
export const createPdfDocument = ({
  fields = [],
  formData = {},
  uploadedImage = null,
  imageDimensions = null,
  languageName = 'English',
  exportDate = new Date().toISOString().split('T')[0],
}) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const { entries, answeredCount, totalCount } = buildOrderedEntries(fields, formData);
  const decodedImage = decodeImageDataUri(uploadedImage);
  let hasAnnotatedPage = false;

  // Page 1: Annotated original scanned form (preserving aspect ratio)
  if (decodedImage) {
    try {
      const fitted = fitDimensions(
        imageDimensions?.width || A4_WIDTH_MM,
        imageDimensions?.height || A4_HEIGHT_MM,
        A4_WIDTH_MM,
        A4_HEIGHT_MM
      );
      const offsetX = (A4_WIDTH_MM - fitted.width) / 2;
      const offsetY = (A4_HEIGHT_MM - fitted.height) / 2;

      doc.addImage(
        uploadedImage,
        decodedImage.format,
        offsetX,
        offsetY,
        fitted.width,
        fitted.height,
        undefined,
        'FAST'
      );

      if (imageDimensions?.width && imageDimensions?.height) {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(11, 61, 145);

        entries.forEach((entry) => {
          if (!entry.answered || !entry.bbox || entry.isSyntheticBbox || hasNonLatin1Characters(entry.value)) {
            return;
          }

          const labelHeightPx = Math.max(10, entry.bbox.y1 - entry.bbox.y0);
          const labelHeightMm = labelHeightPx * fitted.scale;
          const fontSizePt = Math.min(Math.max(Math.round(labelHeightMm * 2.2), 10), 16);
          doc.setFontSize(fontSizePt);

          const gapPx = Math.max(8, labelHeightPx * 0.35);
          const rawX = offsetX + (entry.bbox.x1 + gapPx) * fitted.scale;
          const baselineY = entry.baseline?.y0 ?? entry.bbox.y1 - labelHeightPx * 0.15;
          const rawY = offsetY + baselineY * fitted.scale;

          // Keep text within printable page bounds even when OCR bbox spans full line width.
          const xPos = rawX > A4_WIDTH_MM - 40
            ? Math.min(Math.max(offsetX + entry.bbox.x0 * fitted.scale + 35, 16), A4_WIDTH_MM - 65)
            : Math.max(12, rawX);
          const yPos = Math.min(Math.max(rawY, 14), A4_HEIGHT_MM - 12);
          const maxWidth = Math.max(35, A4_WIDTH_MM - xPos - 10);
          const wrapped = doc.splitTextToSize(entry.value, maxWidth);
          doc.text(wrapped, xPos, yPos);
        });
      }

      hasAnnotatedPage = true;
    } catch (err) {
      console.warn('Could not embed background image in PDF:', err);
    }
  }

  if (hasAnnotatedPage) {
    doc.addPage();
  }

  const needsUnicodeCanvas =
    typeof document !== 'undefined' &&
    entries.some((e) => hasNonLatin1Characters(e.label) || hasNonLatin1Characters(e.value));

  if (needsUnicodeCanvas) {
    renderPdfUnicodeSummaryPage(doc, { entries, answeredCount, totalCount, languageName, exportDate });
    return doc;
  }

  // Structured Summary Page (native vector text)
  let y = PDF_MARGIN_MM + 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text('AccessAble - Completed Form Summary', PDF_MARGIN_MM, y);

  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Exported: ${exportDate}   |   Language: ${languageName}   |   Completed: ${answeredCount} of ${totalCount} fields`,
    PDF_MARGIN_MM,
    y
  );

  y += 6;
  const header = drawPdfSummaryTableHeader(doc, y);
  y = header.nextY;
  const { labelColW, valueColW } = header;

  if (entries.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(10);
    doc.setTextColor(100, 116, 139);
    doc.text('No form fields were recorded.', PDF_MARGIN_MM + 3, y + 8);
    return doc;
  }

  const lineHeightMm = 5;
  entries.forEach((entry, index) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const labelLines = doc.splitTextToSize(entry.label, labelColW - 6);

    doc.setFont('helvetica', entry.answered ? 'normal' : 'italic');
    const valueLines = doc.splitTextToSize(entry.value, valueColW - 6);

    const rowHeight = Math.max(labelLines.length, valueLines.length) * lineHeightMm + 6;

    if (y + rowHeight > A4_HEIGHT_MM - PDF_MARGIN_MM) {
      doc.addPage();
      y = drawPdfSummaryTableHeader(doc, PDF_MARGIN_MM).nextY;
    }

    doc.setFillColor(index % 2 === 0 ? 248 : 255, index % 2 === 0 ? 250 : 255, index % 2 === 0 ? 252 : 255);
    doc.setDrawColor(203, 213, 225);
    doc.rect(PDF_MARGIN_MM, y, PDF_CONTENT_WIDTH_MM, rowHeight, 'FD');

    // Column divider
    doc.line(PDF_MARGIN_MM + labelColW, y, PDF_MARGIN_MM + labelColW, y + rowHeight);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(labelLines, PDF_MARGIN_MM + 3, y + 5.5);

    doc.setFont('helvetica', entry.answered ? 'normal' : 'italic');
    doc.setTextColor(entry.answered ? 30 : 100, entry.answered ? 41 : 116, entry.answered ? 59 : 139);
    doc.text(valueLines, PDF_MARGIN_MM + labelColW + 3, y + 5.5);

    y += rowHeight;
  });

  return doc;
};

const createTableBorderConfig = () => {
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
  return {
    top: border,
    bottom: border,
    left: border,
    right: border,
    insideHorizontal: border,
    insideVertical: border,
  };
};

/**
 * Generates a formatted Word (.docx) Document with a structured data table
 * and an optional proportionally scaled scanned form image on page 2.
 */
export const createWordDocument = ({
  fields = [],
  formData = {},
  uploadedImage = null,
  imageDimensions = null,
  languageName = 'English',
  exportDate = new Date().toISOString().split('T')[0],
}) => {
  const { entries, answeredCount, totalCount } = buildOrderedEntries(fields, formData);
  const cellMargins = { top: 120, bottom: 120, left: 160, right: 160 };

  const headerRow = new TableRow({
    tableHeader: true,
    children: [
      new TableCell({
        width: { size: 36, type: WidthType.PERCENTAGE },
        shading: { fill: '1E293B', type: ShadingType.CLEAR },
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: 'Field', bold: true, color: 'FFFFFF', size: 22 })],
          }),
        ],
      }),
      new TableCell({
        width: { size: 64, type: WidthType.PERCENTAGE },
        shading: { fill: '1E293B', type: ShadingType.CLEAR },
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: 'Response', bold: true, color: 'FFFFFF', size: 22 })],
          }),
        ],
      }),
    ],
  });

  const dataRows = (entries.length > 0 ? entries : [{ label: 'Status', value: 'No form fields were recorded.', answered: false }]).map(
    (entry, index) => {
      const rowFill = index % 2 === 0 ? 'F8FAFC' : 'FFFFFF';
      return new TableRow({
        children: [
          new TableCell({
            width: { size: 36, type: WidthType.PERCENTAGE },
            shading: { fill: rowFill, type: ShadingType.CLEAR },
            margins: cellMargins,
            children: [
              new Paragraph({
                children: [new TextRun({ text: entry.label, bold: true, color: '0F172A', size: 22 })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 64, type: WidthType.PERCENTAGE },
            shading: { fill: rowFill, type: ShadingType.CLEAR },
            margins: cellMargins,
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: entry.value,
                    italics: !entry.answered,
                    color: entry.answered ? '1E293B' : '64748B',
                    size: 22,
                  }),
                ],
              }),
            ],
          }),
        ],
      });
    }
  );

  const children = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: 'AccessAble — Completed Form',
          bold: true,
          size: 36,
          color: '0F172A',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 320 },
      children: [
        new TextRun({
          text: `Exported: ${exportDate}   |   Language: ${languageName}   |   Completed: ${answeredCount} of ${totalCount} fields`,
          size: 20,
          color: '475569',
        }),
      ],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: createTableBorderConfig(),
      rows: [headerRow, ...dataRows],
    }),
  ];

  const decodedImage = decodeImageDataUri(uploadedImage);
  if (decodedImage) {
    const fitted = fitDimensions(
      imageDimensions?.width || DOCX_MAX_IMAGE_PX.width,
      imageDimensions?.height || DOCX_MAX_IMAGE_PX.height,
      DOCX_MAX_IMAGE_PX.width,
      DOCX_MAX_IMAGE_PX.height
    );

    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { after: 200 },
        children: [
          new TextRun({
            text: 'Original Scanned Form',
            bold: true,
            size: 28,
            color: '0F172A',
          }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new ImageRun({
            data: decodedImage.bytes,
            transformation: {
              width: Math.round(fitted.width),
              height: Math.round(fitted.height),
            },
          }),
        ],
      })
    );
  }

  return new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: DOCX_PAGE_MARGIN_TWIPS,
              right: DOCX_PAGE_MARGIN_TWIPS,
              bottom: DOCX_PAGE_MARGIN_TWIPS,
              left: DOCX_PAGE_MARGIN_TWIPS,
            },
          },
        },
        children,
      },
    ],
  });
};

const triggerBlobDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/**
 * Generates and downloads the filled form in either 'pdf' or 'docx' format.
 */
export const exportFormDocument = async ({
  format = 'pdf',
  fields = [],
  formData = {},
  uploadedImage = null,
  imageDimensions = null,
  languageName = 'English',
}) => {
  const exportDate = new Date().toISOString().split('T')[0];
  const filename = `form_export_${exportDate}`;

  if (format === 'pdf') {
    const pdfDoc = createPdfDocument({
      fields,
      formData,
      uploadedImage,
      imageDimensions,
      languageName,
      exportDate,
    });
    pdfDoc.save(`${filename}.pdf`);
    return `${filename}.pdf`;
  }

  if (format === 'docx') {
    const wordDoc = createWordDocument({
      fields,
      formData,
      uploadedImage,
      imageDimensions,
      languageName,
      exportDate,
    });
    const blob = await Packer.toBlob(wordDoc);
    triggerBlobDownload(blob, `${filename}.docx`);
    return `${filename}.docx`;
  }

  throw new Error(`Unsupported export format: ${format}`);
};
