// Extracts plain text from a PDF resume with pdfreader, rebuilding lines from
// the positioned text items. Two-column pages (e.g. a sidebar next to the main
// content) are read one column at a time instead of straight across.
const { PdfReader } = require('pdfreader');

// pdfreader reports x/y in page units (16pt each) and width (w) in pixels at 96dpi
const PX_PER_PAGE_UNIT = 16 * (96 / 72);
const SAME_LINE_TOLERANCE = 0.3; // page units
const WORD_GAP = 0.1;            // page units; smaller gaps are kerning inside a word
const GUTTER_STEP = 0.25;        // page units between candidate column boundaries
const GUTTER_HALF_WIDTH = 0.5;   // page units; a gutter is an empty strip at least 16pt wide
const PAGE_NUMBER = /^(page\s*)?\d{1,2}(\s*(of|\/)\s*\d{1,2})?$/i;

const itemEnd = (item) => item.x + (item.w || 0) / PX_PER_PAGE_UNIT;

// Groups items into lines, top to bottom
const groupLines = (items) => {
  const lines = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(item.y - line.y) <= SAME_LINE_TOLERANCE) {
      line.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  return lines;
};

// Joins one line's items left to right, adding spaces at visible gaps
const lineText = (items) => {
  let text = '';
  let prevEnd = null;
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    const gap = prevEnd === null ? 0 : item.x - prevEnd;
    if (gap > WORD_GAP && !/\s$/.test(text) && !/^\s/.test(item.text)) text += ' ';
    text += item.text;
    prevEnd = itemEnd(item);
  }
  return text.trim();
};

const linesToText = (items) => groupLines(items).map((line) => lineText(line.items)).filter(Boolean);

// Finds the x position of a column gutter: an empty vertical strip, at least
// 16pt wide, that almost no line crosses, with plenty of text on both sides.
// Returns null for single-column pages. (Right-aligned dates in a
// single-column resume don't count: too few lines sit right of the strip.
// Gaps between words are far narrower than a gutter.)
const findGutter = (lines, pageWidth) => {
  if (lines.length < 10 || !pageWidth) return null;
  const minSide = Math.max(5, lines.length * 0.25);
  let best = null;

  for (let x = pageWidth * 0.2; x <= pageWidth * 0.75; x += GUTTER_STEP) {
    const from = x - GUTTER_HALF_WIDTH;
    const to = x + GUTTER_HALF_WIDTH;
    let crossing = 0;
    let left = 0;
    let right = 0;
    for (const { items } of lines) {
      if (items.some((item) => item.x < to && itemEnd(item) > from)) crossing++;
      if (items.some((item) => itemEnd(item) <= from)) left++;
      if (items.some((item) => item.x >= to)) right++;
    }
    if (left < minSide || right < minSide) continue;
    // Prefer the fewest crossings, then the most balanced split
    const score = crossing * 1000 + Math.abs(left - right);
    if (!best || score < best.score) best = { x, crossing, score };
  }
  if (!best || best.crossing > lines.length * 0.1 || !looksLikeColumns(lines, best.x)) return null;
  return best.x;
};

const MIN_COLUMN_TEXT_SHARE = 0.2;
const COLUMN_EDGE_TOLERANCE = 1; // page units

// A real second column holds a good share of the page's text, and its lines
// start at a shared left edge. Right-aligned dates and stray wrapped words in a
// single-column resume fail both: little text, ragged left edges.
const looksLikeColumns = (lines, gutter) => {
  const items = lines.flatMap((line) => line.items);
  const chars = (list) => list.reduce((sum, item) => sum + item.text.trim().length, 0);
  const total = chars(items);
  const rightItems = items.filter((item) => item.x >= gutter);
  const leftShare = chars(items.filter((item) => itemEnd(item) <= gutter)) / total;
  const rightShare = chars(rightItems) / total;
  if (leftShare < MIN_COLUMN_TEXT_SHARE || rightShare < MIN_COLUMN_TEXT_SHARE) return false;

  // First item right of the gutter on each line
  const starts = lines
    .map((line) => line.items.filter((item) => item.x >= gutter).sort((a, b) => a.x - b.x)[0])
    .filter(Boolean)
    .map((item) => item.x);
  const columnEdge = Math.min(...starts);
  const aligned = starts.filter((x) => x - columnEdge <= COLUMN_EDGE_TOLERANCE).length;
  return aligned >= starts.length * 0.6;
};

// Lines that cross the gutter (e.g. a full-width name) split the page into
// bands; within each band the left column is read before the right one.
const pageToLines = ({ width, items }) => {
  const textItems = items.filter((item) => item.text.trim());
  const lines = groupLines(textItems);
  const gutter = findGutter(lines, width);
  if (gutter === null) return lines.map((line) => lineText(line.items)).filter(Boolean);

  const output = [];
  let band = [];
  const flushBand = () => {
    output.push(...linesToText(band.filter((item) => itemEnd(item) <= gutter)));
    output.push(...linesToText(band.filter((item) => itemEnd(item) > gutter)));
    band = [];
  };
  for (const line of lines) {
    if (line.items.some((item) => item.x < gutter && itemEnd(item) > gutter)) {
      flushBand();
      output.push(lineText(line.items));
    } else {
      band.push(...line.items);
    }
  }
  flushBand();
  return output.filter(Boolean);
};

// Extracts all text from a PDF. Page numbers like "Page 1 of 2" are dropped.
// Rejects if the PDF is damaged or unreadable.
const extractPdfText = (buffer) => new Promise((resolve, reject) => {
  const pages = [];
  let settled = false;

  // pdf2json reads the Buffer's whole underlying memory, but Node packs small
  // Buffers (under ~4 KB) into a shared pool at an offset. Small PDFs then fail
  // with "bad XRef entry", so parse an unpooled copy.
  const data = Buffer.alloc(buffer.length);
  buffer.copy(data);

  new PdfReader().parseBuffer(data, (err, item) => {
    if (settled) return;
    if (err) {
      settled = true;
      return reject(new Error(err.parserError || String(err)));
    }
    if (!item) {
      settled = true;
      const text = pages
        .map((page) => pageToLines(page).filter((line) => !PAGE_NUMBER.test(line)).join('\n'))
        .filter(Boolean)
        .join('\n\n');
      return resolve(text);
    }
    if (item.page) {
      pages.push({ width: item.width, items: [] });
    } else if (item.text !== undefined && pages.length) {
      pages[pages.length - 1].items.push(item);
    }
  });
});

module.exports = { extractPdfText };
