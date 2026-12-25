import { TextEncoder, TextDecoder } from 'util';

if (typeof global.TextEncoder === 'undefined') {
  global.TextEncoder = TextEncoder;
}
if (typeof global.TextDecoder === 'undefined') {
  global.TextDecoder = TextDecoder;
}

const { Packer } = require('docx');
const { extractFormFields } = require('./formProcessor');
const {
  buildOrderedEntries,
  createPdfDocument,
  createWordDocument,
  decodeImageDataUri,
  exportFormDocument,
  fitDimensions,
} = require('./formExporter');

// Minimal valid 1x1 transparent PNG data URI
const SAMPLE_PNG_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('formExporter', () => {
  test('buildOrderedEntries preserves field order and marks unanswered fields', () => {
    const fields = [
      { label: 'Full Name', bbox: { x0: 10, y0: 20, x1: 80, y1: 35 } },
      { label: 'Email', bbox: { x0: 10, y0: 50, x1: 60, y1: 65 } },
      { label: 'Phone', bbox: { x0: 10, y0: 80, x1: 65, y1: 95 } },
    ];
    const formData = { 'Full Name': 'Rahul R', Phone: '9876543210' };

    const result = buildOrderedEntries(fields, formData);

    expect(result.totalCount).toBe(3);
    expect(result.answeredCount).toBe(2);
    expect(result.entries.map((e) => [e.label, e.value, e.answered])).toEqual([
      ['Full Name', 'Rahul R', true],
      ['Email', 'Not answered', false],
      ['Phone', '9876543210', true],
    ]);
  });

  test('fitDimensions preserves aspect ratio within bounds', () => {
    const landscape = fitDimensions(1600, 800, 210, 297);
    expect(landscape.width).toBeCloseTo(210, 1);
    expect(landscape.height).toBeCloseTo(105, 1);

    const portrait = fitDimensions(600, 1200, 540, 680);
    expect(portrait.height).toBeCloseTo(680, 1);
    expect(portrait.width).toBeCloseTo(340, 1);
  });

  test('decodeImageDataUri parses valid PNG/JPEG and rejects malformed URIs', () => {
    const decoded = decodeImageDataUri(SAMPLE_PNG_URI);
    expect(decoded).not.toBeNull();
    expect(decoded.format).toBe('PNG');
    expect(decoded.bytes).toBeInstanceOf(Uint8Array);
    expect(decoded.bytes.length).toBeGreaterThan(0);

    expect(decodeImageDataUri(null)).toBeNull();
    expect(decodeImageDataUri('data:image/png;base64,')).toBeNull();
    expect(decodeImageDataUri('not-a-data-uri')).toBeNull();
  });

  test('createPdfDocument generates summary page and handles annotated scan + pagination', () => {
    const fields = Array.from({ length: 30 }, (_, idx) => ({
      label: `Field ${idx + 1}`,
      bbox: { x0: 20, y0: 40 + idx * 10, x1: 120, y1: 48 + idx * 10 },
    }));
    const formData = {
      'Field 1': 'Alice Example',
      'Field 2': 'alice@example.com with a very long address line that wraps cleanly across lines',
    };

    const docWithoutImage = createPdfDocument({ fields, formData, exportDate: '2026-12-25' });
    expect(docWithoutImage.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    const pdfArrayBuffer = docWithoutImage.output('arraybuffer');
    expect(pdfArrayBuffer.byteLength).toBeGreaterThan(500);

    const docWithImage = createPdfDocument({
      fields: fields.slice(0, 3),
      formData,
      uploadedImage: SAMPLE_PNG_URI,
      imageDimensions: { width: 800, height: 1131 },
      exportDate: '2026-12-25',
    });
    expect(docWithImage.getNumberOfPages()).toBe(2);
  });

  test('createWordDocument builds a valid .docx archive with and without scanned image', async () => {
    const fields = [
      { label: 'Full Name' },
      { label: 'Age' },
    ];
    const formData = { 'Full Name': 'Rahul R' };

    const docNoImage = createWordDocument({ fields, formData, exportDate: '2026-12-25' });
    const bufferNoImage = await Packer.toBuffer(docNoImage);
    expect(bufferNoImage[0]).toBe(0x50); // 'P'
    expect(bufferNoImage[1]).toBe(0x4b); // 'K' (ZIP archive)

    const docWithImage = createWordDocument({
      fields,
      formData,
      uploadedImage: SAMPLE_PNG_URI,
      imageDimensions: { width: 1000, height: 500 },
      exportDate: '2026-12-25',
    });
    const bufferWithImage = await Packer.toBuffer(docWithImage);
    expect(bufferWithImage[0]).toBe(0x50);
    expect(bufferWithImage[1]).toBe(0x4b);
    expect(bufferWithImage.byteLength).toBeGreaterThan(bufferNoImage.byteLength);
  });

  test('exportFormDocument triggers docx download cleanly when URL APIs exist', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    URL.createObjectURL = jest.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = jest.fn();

    try {
      const filename = await exportFormDocument({
        format: 'docx',
        fields: [{ label: 'Name' }],
        formData: { Name: 'Test User' },
        uploadedImage: SAMPLE_PNG_URI,
        imageDimensions: { width: 800, height: 600 },
      });

      expect(filename).toMatch(/^form_export_\d{4}-\d{2}-\d{2}\.docx$/);
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  test('extractFormFields narrows label bbox before underscores and preserves baseline', () => {
    const ocrLines = [
      {
        text: 'Name: _______________',
        bbox: { x0: 360, y0: 250, x1: 720, y1: 282 },
        baseline: { x0: 360, y0: 276, x1: 720, y1: 276 },
        words: [
          { text: 'Name:', bbox: { x0: 360, y0: 250, x1: 455, y1: 282 } },
          { text: '_______________', bbox: { x0: 470, y0: 270, x1: 720, y1: 280 } },
        ],
      },
      'DOB: ',
    ];

    const fields = extractFormFields(ocrLines, 'eng');
    expect(fields).toHaveLength(2);
    expect(fields[0].label).toBe('Name');
    expect(fields[0].bbox.x1).toBe(455);
    expect(fields[0].baseline.y0).toBe(276);
    expect(fields[0].isSyntheticBbox).toBe(false);

    expect(fields[1].label).toBe('Dob');
    expect(fields[1].isSyntheticBbox).toBe(true);
  });

  test('createPdfDocument places answer near real bbox coordinates instead of top-left', () => {
    const fields = [
      {
        label: 'Name',
        bbox: { x0: 400, y0: 400, x1: 500, y1: 440 },
        baseline: { x0: 400, y0: 434, x1: 500, y1: 434 },
        isSyntheticBbox: false,
      },
    ];

    const doc = createPdfDocument({
      fields,
      formData: { Name: 'Rahul' },
      uploadedImage: SAMPLE_PNG_URI,
      imageDimensions: { width: 1000, height: 1000 },
      exportDate: '2026-12-25',
    });

    const page1Content = doc.internal.pages[1].join('\n');
    // Match PDF text placement "<x> <y> Td" followed by "(Rahul)" on Page 1.
    // On 1000x1000 fitted to 210x297 (scale 0.21, offsetY=43.5), x1=500 -> x~108mm (~306pt),
    // baseline=434 -> y~134.6mm from top (~460pt from bottom in PDF coords).
    const match = page1Content.match(/([\d.]+)\s+([\d.]+)\s+Td\s*\n\s*\(Rahul\)/);
    expect(match).not.toBeNull();
    const xPt = parseFloat(match[1]);
    const yPt = parseFloat(match[2]);
    expect(xPt).toBeGreaterThan(280); // > 98mm from left
    expect(yPt).toBeLessThan(550);    // well below top of page (841.89pt)
  });
});
