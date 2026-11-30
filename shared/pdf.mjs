import { monthlyTrips, SERVICES, formatMonth } from './domain.mjs';

const SERVICE_LABELS = Object.fromEntries(SERVICES.map(service => [service.key, service.label]));
let logoPromise;

/** Load ahead of the share gesture; the PDF itself stays entirely on the device. */
export function loadPdfLogo(url = '/LTS-Registro-Viaggi/assets/lts-logo-pdf.png') {
  if (!logoPromise) logoPromise = fetch(url).then(response => {
    if (!response.ok) throw new Error('Logo aziendale non disponibile. Riprova.');
    return response.blob();
  }).then(blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Impossibile leggere il logo aziendale.'));
    reader.readAsDataURL(blob);
  })).catch(error => { logoPromise = null; throw error; });
  return logoPromise;
}

function displayDate(date) {
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year}`;
}

/** Explicit allowlist: monetary data and private notes never enter a report row. */
export function reportRows(state, month) {
  // The on-screen register remains newest first; the printed month reads as a
  // calendar, from its first day to its last, with earlier entries first on ties.
  return monthlyTrips(state, month).sort((a, b) => a.date.localeCompare(b.date)
    || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))).map(trip => [
    displayDate(trip.date),
    trip.container,
    trip.secondCity ? `1. ${trip.city}\n2. ${trip.secondCity}` : trip.city,
    trip.secondClient ? `1. ${trip.client}\n2. ${trip.secondClient}` : trip.client,
    trip.services.map(service => SERVICE_LABELS[service]).filter(Boolean).join('\n') || '—',
  ]);
}

const PT_MM = 25.4 / 72;
const LINE_FACTOR = 1.15;
const BASE_FONT = 9.1;
/** Smallest body size used to keep a whole month on one A4 page. Text stays vector and zoomable. */
export const MIN_PDF_FONT = 3;
const PAGE_BOTTOM = 284;          // mm: table and notes always end above the footer (baseline 289 mm)
const MARGIN = 11;
const CONTENT_WIDTH = 188;        // 210 mm A4 width minus the original 11 mm margins
const SINGLE_WIDTHS = [20, 35, 39, 49, 45];
const HALF_GAP = 4;
const HALF_WIDTH = (CONTENT_WIDTH - HALF_GAP) / 2;
const HEAD = ['DATA', 'CONTAINER', 'CITTÀ', 'CLIENTE', 'SERVIZI'];
const round1 = value => Math.round(value * 10) / 10;

/** Physical readability of the printed A4 sheet; never used to drop data. */
export function legibilityFor(fontSize) {
  const size = String(round1(fontSize)).replace('.', ',');
  if (fontSize >= 7) return { level: 'standard', message: '' };
  if (fontSize >= 6) return { level: 'compatto', message: `Testo compatto (${size} pt), leggibile in stampa.` };
  if (fontSize >= 5) return { level: 'minimo', message: `Testo piccolo (${size} pt): stampa ad alta qualità o ingrandisci sullo schermo.` };
  return { level: 'sotto-soglia', message: `Testo molto piccolo (${size} pt) per tenere tutti i viaggi in una pagina: ingrandisci sullo schermo; in stampa può servire una lente.` };
}

/** Same data on one line: "1. A · 2. B" and comma-separated services. */
function inlineRow(row) {
  return [row[0], row[1], row[2].replace(/\n(?=2\. )/u, ' · '), row[3].replace(/\n(?=2\. )/u, ' · '), row[4].split('\n').join(', ')];
}

function textWidth(doc, text, fontSize, bold) {
  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(fontSize);
  return doc.getTextWidth(String(text));
}

function makeLayout(doc, rows, fontSize, columns, inline) {
  const s = fontSize / BASE_FONT;
  const layout = {
    fontSize, columns, inline,
    padV: Math.max(0.3, 1.1 * s), padH: Math.max(0.5, 1.3 * s),
    minCell: 5.5 * s, headFont: Math.min(8, fontSize), headPad: Math.max(0.4, 1.5 * s),
    noteScale: Math.min(1, fontSize / 7.5),
    // Dense months only: same logo, palette and rules on fewer header lines,
    // and three note columns instead of two.
    compactHeader: fontSize < 6,
    noteColumns: fontSize < 5.6 ? 3 : 2,
  };
  if (columns === 1 && fontSize >= 7.5) layout.widths = SINGLE_WIDTHS;
  else {
    // Date and container are measured on the real text, so neither ever wraps.
    const total = columns === 1 ? CONTENT_WIDTH : HALF_WIDTH;
    const pad = 2 * layout.padH + 0.8;
    const date = Math.max(textWidth(doc, '00/00/0000', fontSize, false), textWidth(doc, HEAD[0], layout.headFont, true)) + pad;
    const container = Math.min(total * 0.3, Math.max(textWidth(doc, HEAD[1], layout.headFont, true),
      ...rows.map(row => textWidth(doc, row[1], fontSize, true))) + pad);
    const rest = total - date - container;
    layout.widths = [date, container, rest * 0.293, rest * 0.368, rest * 0.339];
  }
  return layout;
}

function rowHeights(doc, rows, layout) {
  return rows.map(row => {
    const lines = Math.max(...row.map((cell, index) => {
      doc.setFont('helvetica', index === 1 ? 'bold' : 'normal');
      doc.setFontSize(layout.fontSize);
      return doc.splitTextToSize(String(cell), layout.widths[index] - 2 * layout.padH).length;
    }));
    return Math.max(layout.minCell, lines * layout.fontSize * LINE_FACTOR * PT_MM + 2 * layout.padV);
  });
}

/** Balanced chronological split: left column first, then right column. */
function splitIndex(heights) {
  const total = heights.reduce((sum, height) => sum + height, 0);
  let best = Math.ceil(heights.length / 2), bestValue = Infinity, left = 0;
  for (let index = 1; index < heights.length; index++) {
    left += heights[index - 1];
    const value = Math.max(left, total - left);
    if (value < bestValue) { bestValue = value; best = index; }
  }
  return best;
}

/** Notes fill columns top to bottom, in date order, like the original two-column grid. */
function cardGrid(notes, columns) {
  const perColumn = Math.ceil(notes.length / columns);
  return Array.from({ length: perColumn }, (_, row) => Array.from({ length: columns }, (_, column) => notes[row + column * perColumn] ?? null));
}
const cardWidth = layout => CONTENT_WIDTH / layout.noteColumns;
const tableTopFor = (ctx, layout) => layout.compactHeader ? ctx.tableTopCompact : ctx.tableTop;

// Lines are measured with the same font, size and width used to draw them.
const notePlaceLines = (doc, card, k, width) => {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7 * k);
  return doc.splitTextToSize(`${card.city} · ${card.client}`, width - 4);
};
const noteTextLines = (doc, card, k, width) => {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2 * k);
  return doc.splitTextToSize(`Nota: ${card.note}`, width - 4);
};

function noteCardHeight(doc, card, k, width = 94) {
  const placeLines = notePlaceLines(doc, card, k, width).length;
  const noteLines = noteTextLines(doc, card, k, width).length;
  return Math.max(11 * k, (4 + 3.1) * k + placeLines * 2.8 * k + noteLines * 3.2 * k);
}

function estimateBottom(doc, ctx, layout) {
  const rows = layout.inline ? ctx.rows.map(inlineRow) : ctx.rows;
  const heights = rowHeights(doc, rows, layout);
  const head = layout.headFont * LINE_FACTOR * PT_MM + 2 * layout.headPad;
  let tableHeight;
  if (layout.columns === 1) tableHeight = heights.reduce((sum, h) => sum + h, 0);
  else {
    const split = splitIndex(heights);
    tableHeight = Math.max(heights.slice(0, split).reduce((a, b) => a + b, 0), heights.slice(split).reduce((a, b) => a + b, 0));
  }
  let bottom = tableTopFor(ctx, layout) + head + tableHeight;
  if (ctx.notes.length) {
    const k = layout.noteScale;
    bottom += 9 * k + 7 * k * LINE_FACTOR * PT_MM + 2.8 * k;
    for (const cards of cardGrid(ctx.notes, layout.noteColumns))
      bottom += Math.max(...cards.filter(Boolean).map(card => noteCardHeight(doc, card, k, cardWidth(layout))));
  }
  return bottom;
}

function render(jsPDF, ctx, layout) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  if (typeof doc.autoTable !== 'function') throw new Error('Generatore tabella PDF non disponibile.');
  doc.setProperties({ title: `Registro viaggi ${formatMonth(ctx.month)}`, subject: 'Resoconto mensile dei viaggi effettuati', author: ctx.driver, creator: 'LTS Registro Viaggi' });
  const { logoDataUrl, image, month, driver } = ctx;
  const tableTop = tableTopFor(ctx, layout);
  const bottomMargin = layout.legacy ? 15 : 297 - PAGE_BOTTOM;
  const headerDrawn = new Set();
  const drawHeader = () => {
    const page = doc.getCurrentPageInfo?.().pageNumber ?? doc.getNumberOfPages();
    if (headerDrawn.has(page)) return;
    headerDrawn.add(page);
    const logoWidth = layout.compactHeader ? 26 : 39;
    const logoHeight = Math.min(layout.compactHeader ? 13 : 20, logoWidth * image.height / image.width);
    doc.addImage(logoDataUrl, 'PNG', 199 - logoWidth, layout.compactHeader ? 7 : 10, logoWidth, logoHeight, 'lts-company-logo', 'FAST');
    doc.setTextColor('#173846');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    if (layout.compactHeader) {
      doc.text('REGISTRO VIAGGI', 11, 13);
      const titleWidth = doc.getTextWidth('REGISTRO VIAGGI');
      doc.setFontSize(10);
      doc.text(formatMonth(month), 11 + titleWidth + 3, 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(ctx.compactDriverLines.map((line, index) => index === ctx.compactDriverLines.length - 1 ? line + '   ·   Viaggi: ' + ctx.rows.length : line), 11, 18.5, { lineHeightFactor: 1.25 });
    } else {
      doc.text('REGISTRO VIAGGI', 11, 14);
      doc.setFontSize(10);
      doc.text(formatMonth(month), 11, 20);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(['Autista: ' + driver, 'Viaggi: ' + ctx.rows.length], 11, 25, { lineHeightFactor: 1.25 });
    }
    doc.setLineWidth(0.65);
    doc.setDrawColor('#bb2043');
    doc.line(11, tableTop - 4, 105, tableTop - 4);
    doc.setDrawColor('#16a4c5');
    doc.line(105, tableTop - 4, 199, tableTop - 4);
  };
  const rows = layout.inline ? ctx.rows.map(inlineRow) : ctx.rows;
  const table = (body, left, width) => doc.autoTable({
    startY: tableTop,
    margin: { top: tableTop, right: 210 - left - width, bottom: bottomMargin, left },
    head: [HEAD],
    body,
    theme: 'plain',
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: layout.fontSize, cellPadding: { top: layout.padV, bottom: layout.padV, left: layout.padH, right: layout.padH }, lineWidth: 0, textColor: '#203942', valign: 'top', overflow: 'linebreak', minCellHeight: layout.minCell },
    headStyles: { fillColor: '#e4f4f9', textColor: '#086b84', fontStyle: 'bold', fontSize: layout.headFont, cellPadding: layout.headPad },
    alternateRowStyles: { fillColor: '#f3f6f8' },
    columnStyles: Object.fromEntries(layout.widths.map((width, index) => [index, { cellWidth: width, ...(index === 1 ? { fontStyle: 'bold' } : {}) }])),
    willDrawPage: drawHeader,
  });
  let tableEnd;
  if (layout.columns === 1) {
    table(rows, MARGIN, CONTENT_WIDTH);
    tableEnd = doc.lastAutoTable?.finalY ?? tableTop;
  } else {
    const split = splitIndex(rowHeights(doc, rows, layout));
    table(rows.slice(0, split), MARGIN, HALF_WIDTH);
    const leftEnd = doc.lastAutoTable?.finalY ?? tableTop;
    doc.setPage(1);
    table(rows.slice(split), MARGIN + HALF_WIDTH + HALF_GAP, HALF_WIDTH);
    tableEnd = Math.max(leftEnd, doc.lastAutoTable?.finalY ?? tableTop);
  }
  // Only explicitly designated administrative notes appear after the trip table.
  // Existing private trip.note values and all monetary data remain excluded.
  if (ctx.notes.length) {
    // Compact note cards preserve the existing LTS PDF palette.
    // A note is never truncated: in the multi-page fallback autoTable may continue.
    const cardRows = cardGrid(ctx.notes, layout.noteColumns);
    const k = layout.noteScale;
    const width = cardWidth(layout);
    doc.autoTable({
      startY: tableEnd + 9 * k,
      margin: { top: tableTop + 8, right: 11, bottom: bottomMargin, left: 11 },
      head: [['NOTE PER L\'AMMINISTRAZIONE', ...Array(layout.noteColumns - 1).fill('')]],
      body: cardRows.map(row => row.map(() => '')),
      theme: 'grid', showHead: 'firstPage', rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica', fontSize: 6.4 * k,
        cellPadding: { top: 1 * k, bottom: 1 * k, left: 1.6, right: 1.6 },
        overflow: 'linebreak', textColor: '#203942',
        lineColor: '#dbe5e9', lineWidth: 0.15, valign: 'top',
      },
      headStyles: {
        fillColor: '#007e96', textColor: '#ffffff',
        fontStyle: 'bold', fontSize: 7 * k, cellPadding: 1.4 * k,
      },
      columnStyles: Object.fromEntries(Array.from({ length: layout.noteColumns }, (_, index) => [index, { cellWidth: width }])),
      didParseCell: data => {
        if (data.section === 'head' && data.column.index > 0) data.cell.text = [];
        if (data.section !== 'body') return;
        const card = cardRows[data.row.index]?.[data.column.index];
        if (!card) return;
        data.cell.styles.minCellHeight = noteCardHeight(doc, card, k, width);
      },
      didDrawCell: data => {
        if (data.section !== 'body') return;
        const card = cardRows[data.row.index]?.[data.column.index];
        if (!card) return;
        const x = data.cell.x + 1.7;
        let y = data.cell.y + 3.1 * k;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4 * k);
        doc.setTextColor('#173846');
        doc.text(`${card.date} · ${card.container}`, x, y);
        y += 3.1 * k;
        const placeLines = notePlaceLines(doc, card, k, width);
        doc.setFontSize(6.4 * k);
        doc.setTextColor('#203942');
        doc.text(placeLines, x, y);
        y += placeLines.length * 2.8 * k;
        const noteLines = noteTextLines(doc, card, k, width);
        doc.setTextColor('#006c82');
        doc.text(noteLines, x, y);
      },
      willDrawPage: drawHeader,
    });
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor('#657983');
    doc.text('LTS · Registro personale', 11, 289);
    doc.text(`Pagina ${page} / ${pages}`, 199, 289, { align: 'right' });
  }
  return doc;
}

/** Largest body font (0.1 pt steps) whose estimated layout ends above the footer. */
function largestFittingFont(doc, ctx, columns, inline) {
  let low = Math.round(MIN_PDF_FONT * 10), high = Math.round(BASE_FONT * 10), best = null;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const layout = makeLayout(doc, ctx.rows, middle / 10, columns, inline);
    if (estimateBottom(doc, ctx, layout) <= PAGE_BOTTOM) { best = middle / 10; low = middle + 1; }
    else high = middle - 1;
  }
  return best;
}

/**
 * Adaptive single-page A4 layout: the largest readable type in one or two
 * columns, verified on the rendered document. All rows and notes are kept.
 * No currency or tariff snapshots are sent to jsPDF, including PDF metadata.
 */
export function generateMonthlyPdf({ state, month, logoDataUrl, jsPDF = globalThis.jspdf?.jsPDF }) {
  const rows = reportRows(state, month);
  if (!rows.length) throw new Error('Non ci sono viaggi nel mese selezionato.');
  if (rows.length > 5000) throw new Error('Il mese contiene oltre 5.000 viaggi: genera il resoconto da un computer.');
  const driver = `${state.profile.firstName ?? ''} ${state.profile.lastName ?? ''}`.trim();
  if (!driver) throw new Error('Completa il nome e cognome autista nel profilo.');
  if (typeof jsPDF !== 'function') throw new Error('Generatore PDF non disponibile. Riapri l’app e riprova.');
  if (!logoDataUrl) throw new Error('Caricamento del logo in corso. Riprova tra un istante.');
  const probe = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  if (typeof probe.autoTable !== 'function') throw new Error('Generatore tabella PDF non disponibile.');
  probe.setFont('helvetica', 'normal');
  probe.setFontSize(9);
  const driverLines = probe.splitTextToSize(driver, 132);
  const adminNotes = monthlyTrips(state, month)
    .filter(trip => typeof trip.adminNote === 'string' && trip.adminNote.trim())
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
    .map(trip => ({
      date: displayDate(trip.date), container: trip.container,
      city: trip.secondCity ? `${trip.city} / ${trip.secondCity}` : trip.city,
      client: trip.secondClient ? `${trip.client} / ${trip.secondClient}` : trip.client,
      note: trip.adminNote,
    }));
  const compactDriverLines = probe.splitTextToSize('Autista: ' + driver, 120);
  const ctx = {
    rows, month, driver, logoDataUrl, image: probe.getImageProperties(logoDataUrl), notes: adminNotes, compactDriverLines,
    tableTop: Math.max(37, 29 + (driverLines.length - 1) * 9 * 1.1 / 2.83465 + 8),
    tableTopCompact: 25 + (compactDriverLines.length - 1) * 9 * 1.25 * PT_MM,
  };
  // Prefer the largest font; on equal size prefer one column and stacked cells.
  const variants = [[1, false], [1, true], [2, false], [2, true]];
  const candidates = variants.map(([columns, inline], order) => ({ columns, inline, order, font: largestFittingFont(probe, ctx, columns, inline) }))
    .filter(candidate => candidate.font !== null)
    .sort((a, b) => b.font - a.font || a.order - b.order);
  for (const candidate of candidates) {
    // The estimate is verified on the rendered document; step down if needed.
    for (let font = candidate.font; font >= MIN_PDF_FONT - 1e-9; font = round1(font - 0.1)) {
      const layout = makeLayout(probe, rows, font, candidate.columns, candidate.inline);
      const doc = render(jsPDF, ctx, layout);
      if (doc.getNumberOfPages() === 1) return finish(doc, layout, rows.length, month);
      if (font <= candidate.font - 0.5) break;
    }
  }
  // Physically impossible on one sheet: keep every row and note, as before, on more pages.
  const fallback = { ...makeLayout(probe, rows, 7.5, 1, false), legacy: true };
  return finish(render(jsPDF, ctx, fallback), fallback, rows.length, month);
}

function finish(doc, layout, tripCount, month) {
  const pages = doc.getNumberOfPages();
  const legibility = pages === 1 ? legibilityFor(layout.fontSize)
    : { level: 'piu-pagine', message: 'Troppi dati per una sola pagina leggibile: il resoconto continua su più pagine, senza omettere viaggi o note.' };
  return {
    blob: doc.output('blob'), fileName: `LTS-Viaggi-${month}.pdf`, pages, tripCount,
    singlePage: pages === 1, fontSize: layout.fontSize, columns: layout.columns, legibility,
  };
}

/** Invoke directly from a button to retain Safari's transient user activation. */
export async function shareOrDownloadPdf(report) {
  if (!(report?.blob instanceof Blob)) throw new Error('Genera prima il PDF.');
  const file = new File([report.blob], report.fileName, { type: 'application/pdf' });
  let canShare = false;
  try { canShare = Boolean(globalThis.navigator?.share && globalThis.navigator?.canShare?.({ files: [file] })); } catch { /* Download remains available. */ }
  if (canShare) {
    try {
      await navigator.share({ files: [file], title: 'LTS Registro Viaggi' });
      return 'shared';
    } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
      // A browser can support canShare but still reject sharing in a web view.
    }
  }
  const url = URL.createObjectURL(report.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = report.fileName;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
  return 'downloaded';
}
