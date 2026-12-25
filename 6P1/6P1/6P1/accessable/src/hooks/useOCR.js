import { useState } from 'react';
import Tesseract from 'tesseract.js';
import { getDocument, GlobalWorkerOptions, version } from 'pdfjs-dist';

// Configure PDF.js worker
if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) {
  // Use locally hosted worker in public folder, or fallback to unpkg CDN
  GlobalWorkerOptions.workerSrc = `${process.env.PUBLIC_URL || ''}/pdf.worker.min.mjs` || `https://unpkg.com/pdfjs-dist@${version}/build/pdf.worker.min.mjs`;
}

const extractLinesFromPageData = (data) => {
  if (Array.isArray(data?.lines) && data.lines.length > 0) {
    return data.lines;
  }

  if (!Array.isArray(data?.blocks)) {
    return [];
  }

  const extracted = [];
  data.blocks.forEach((block) => {
    (block?.paragraphs || []).forEach((paragraph) => {
      (paragraph?.lines || []).forEach((line) => {
        if (line?.text && line.text.trim().length > 0) {
          extracted.push(line);
        }
      });
    });
  });
  return extracted;
};

export const useOCR = (language = 'eng') => {
  const [loading, setLoading] = useState(false);

  const renderPdfToImage = async (pdfFile) => {
    const buffer = await pdfFile.arrayBuffer();
    const loadingTask = getDocument({ data: buffer });
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    canvas.width = viewport.width;
    canvas.height = viewport.height;

    await page.render({ canvasContext: context, viewport }).promise;
    return canvas.toDataURL('image/png');
  };

  const getImageDimensions = (src) => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.width, height: img.height });
      img.onerror = () => resolve({ width: 800, height: 1131 }); // A4 roughly
      img.src = src;
    });
  };

  const scanImage = async (file) => {
    if (!file) {
      throw new Error('No file selected for OCR.');
    }

    const isImage = file.type && file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf';

    if (!isImage && !isPdf) {
      throw new Error('Only image and PDF files are supported for OCR.');
    }

    setLoading(true);
    const source = isPdf ? await renderPdfToImage(file) : URL.createObjectURL(file);
    let worker = null;
    try {
      // Tesseract.js v7 omits blocks/lines unless blocks: true is explicitly requested.
      worker = await Tesseract.createWorker(language, 1, {
        langPath: 'https://tessdata.projectnaptha.com/4.0.0',
      });
      const { data } = await worker.recognize(source, {}, { text: true, blocks: true });

      const dimensions = await getImageDimensions(source);

      const text = data?.text?.trim() || '';
      let lines = extractLinesFromPageData(data);

      // Fallback: if Tesseract returned text without block/line coordinates, mark bboxes synthetic
      if (lines.length === 0 && text.length > 0) {
        lines = text.split('\n').filter(t => t.trim().length > 0).map((t, idx) => ({
          text: t,
          bbox: {
            x0: Math.round(dimensions.width * 0.1),
            y0: Math.round(dimensions.height * 0.1) + (idx * 32),
            x1: Math.round(dimensions.width * 0.35),
            y1: Math.round(dimensions.height * 0.1) + (idx * 32) + 20,
          },
          isSyntheticBbox: true,
        }));
      }

      return {
        lines,
        text,
        width: dimensions.width,
        height: dimensions.height,
        renderedImage: isPdf ? source : null
      };
    } finally {
      if (worker) {
        await worker.terminate().catch(() => {});
      }
      if (!isPdf) {
        URL.revokeObjectURL(source);
      }
      setLoading(false);
    }
  };

  return { scanImage, loading };
};
