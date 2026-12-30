import { monthlyTrips, SERVICES, formatMonth, tripPickupRows } from './domain.mjs';

const SERVICE_LABELS = Object.fromEntries(SERVICES.map(service => [service.key, service.label]));
let logoPromise, enginePromise;
const PDF_VENDOR='/LTS-Registro-Viaggi/assets/vendor/';
function loadVendorScript(file){
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=PDF_VENDOR+file;script.async=true;
    script.onload=()=>resolve();
    script.onerror=()=>{script.remove();reject(new Error('Generatore PDF non disponibile. Riprova.'));};
    document.head.append(script);
  });
}
/** Defer expensive library parsing until explicitly requesting a PDF.
 * Both vendored scripts stay in the offline service worker precache. */
export function loadPdfEngine(){
  if(!enginePromise)enginePromise=(async()=>{
    if(typeof globalThis.jspdf?.jsPDF!=='function')await loadVendorScript('jspdf.umd.min.js');
    const jsPDF=globalThis.jspdf?.jsPDF;
    if(typeof jsPDF!=='function')throw new Error('Generatore PDF non disponibile. Riprova.');
    if(typeof jsPDF.API?.autoTable!=='function')await loadVendorScript('jspdf.plugin.autotable.min.js');
    if(typeof jsPDF.API?.autoTable!=='function')throw new Error('Generatore tabella PDF non disponibile. Riprova.');
    return jsPDF;
  })().catch(error=>{enginePromise=null;throw error;});
  return enginePromise;
}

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
    trip.secondCity ? tripPickupRows(trip).map((p,i)=>`${i+1}. ${p.city}`).join('\n') : trip.city,
    trip.secondClient ? tripPickupRows(trip).map((p,i)=>`${i+1}. ${p.client}`).join('\n') : trip.client,
    trip.services.map(service => SERVICE_LABELS[service]).filter(Boolean).join('\n') || '—',
  ]);
}

// ---------------------------------------------------------------------------
// LTS PDF Smart AutoFit V2: one full-width table on one portrait A4 page.
// Words are never split and nothing overlaps: every column is at least as wide
// as its longest word, text is wrapped here (only at spaces) with jsPDF font
// metrics and handed to autoTable already broken into lines.
// ---------------------------------------------------------------------------
const PT_MM = 25.4 / 72;
const LINE_FACTOR = 1.15;
const BASE_FONT = 9.1;
/** Smallest body size used to keep a whole month on one A4 page. Text stays vector and zoomable. */
export const MIN_PDF_FONT = 3;
const PAGE_WIDTH = 210;
const PAGE_BOTTOM = 285;          // mm: table and notes end 2 mm above the footer text (baseline 289 mm)
const MARGINS = [11, 9, 7];       // side margins, original first
const HEAD = ['DATA', 'CONTAINER', 'CITTÀ', 'CLIENTE', 'SERVIZI'];
const FIT_TOLERANCE = 0.45;       // mm kept free in every cell against metric rounding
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

/** Cached jsPDF metrics: unit widths (em) per font style and word. */
function metrics(doc) {
  const cache = new Map();
  const k = doc.internal?.scaleFactor ?? 72 / 25.4;
  const unit = (text, bold) => {
    const key = (bold ? 'b' : 'n') + text;
    let value = cache.get(key);
    if (value === undefined) {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      value = typeof doc.getStringUnitWidth === 'function' ? doc.getStringUnitWidth(text)
        : doc.getTextWidth(text) * k / (doc.getFontSize?.() || 9);
      cache.set(key, value);
    }
    return value;
  };
  return { unit, mm: (units, fontSize) => units * fontSize / k };
}

/** A cell as paragraphs of words with their unit widths. */
function cellModel(text, bold, m) {
  const space = m.unit(' ', bold);
  // "1."/"2." stay with the value that follows and "·" with the one before it,
  // so a pickup marker never ends a line on its own.
  const glue = line => line.split(' ').filter(Boolean).reduce((out, word) => {
    if (word === '·' && out.length) out[out.length - 1] += ' ·';
    else if (out.length && /^\d\.$/u.test(out[out.length - 1])) out[out.length - 1] += ' ' + word;
    else out.push(word);
    return out;
  }, []);
  const paragraphs = String(text).split('\n').map(line => glue(line).map(word => ({ word, unit: m.unit(word, bold) })));
  const longest = Math.max(0, ...paragraphs.flat().map(item => item.unit));
  const natural = Math.max(0, ...paragraphs.map(words => words.reduce((sum, item) => sum + item.unit, 0) + Math.max(0, words.length - 1) * space));
  return { paragraphs, space, longest, natural };
}

/** Greedy wrap at spaces only. Returns null when a word cannot fit (no fragmentation). */
function wrapCell(cell, widthUnits) {
  const lines = [];
  for (const words of cell.paragraphs) {
    if (!words.length) { lines.push(''); continue; }
    let line = [], used = 0;
    for (const item of words) {
      if (item.unit > widthUnits + 1e-9) return null;
      const next = line.length ? used + cell.space + item.unit : item.unit;
      if (line.length && next > widthUnits + 1e-9) { lines.push(line.join(' ')); line = [item.word]; used = item.unit; }
      else { line.push(item.word); used = next; }
    }
    lines.push(line.join(' '));
  }
  return lines;
}

/** Same wrap allowed to cut a single word longer than the whole column (last resort, reported). */
function wrapCellForced(cell, widthUnits, m) {
  const pieces = { ...cell, paragraphs: cell.paragraphs.map(words => words.flatMap(item => {
    if (item.unit <= widthUnits) return [item];
    const out = []; let chunk = '';
    for (const char of item.word) {
      if (chunk && m.unit(chunk + char, false) > widthUnits) { out.push({ word: chunk, unit: m.unit(chunk, false) }); chunk = char; }
      else chunk += char;
    }
    if (chunk) out.push({ word: chunk, unit: m.unit(chunk, false) });
    return out;
  })) };
  return wrapCell(pieces, widthUnits);
}

function scaleFor(fontSize) {
  const s = fontSize / BASE_FONT;
  return {
    padV: Math.max(0.35, 1.1 * s), padH: Math.max(0.6, 1.3 * s),
    minCell: 5.5 * s, headFont: Math.min(8, fontSize), headPad: Math.max(0.45, 1.5 * s),
    noteScale: Math.min(1, fontSize / 7.5),
  };
}

/**
 * Column widths for one font: never below the longest word (no fragmentation),
 * natural widths when everything fits, otherwise the remaining space is shared
 * like an automatic HTML table and then refined to minimise the total height.
 */
function columnWidths(table, fontSize, available, layout) {
  const { m, cells, headUnits } = table;
  const pad = 2 * layout.padH + FIT_TOLERANCE;
  const min = [], nat = [];
  for (let c = 0; c < HEAD.length; c++) {
    let longest = m.mm(headUnits[c], layout.headFont) + 2 * layout.headPad + FIT_TOLERANCE - pad;
    let natural = longest;
    const naturals = [];
    for (const row of cells) {
      longest = Math.max(longest, m.mm(row[c].longest, fontSize));
      naturals.push(m.mm(row[c].natural, fontSize));
    }
    naturals.sort((a, b) => a - b);
    // A single exceptionally long value should not starve the other columns.
    natural = Math.max(longest, naturals[Math.floor((naturals.length - 1) * 0.9)] ?? 0);
    min.push(longest + pad); nat.push(natural + pad);
  }
  const sumMin = min.reduce((a, b) => a + b, 0);
  if (sumMin > available + 1e-9) return null;
  const sumNat = nat.reduce((a, b) => a + b, 0);
  let widths;
  if (sumNat <= available) widths = nat.map(w => w + (available - sumNat) * w / sumNat);
  else widths = min.map((w, c) => w + (available - sumMin) * (nat[c] - min[c]) / (sumNat - sumMin));
  const heightOf = list => tableHeight(table, fontSize, list, layout);
  let best = heightOf(widths);
  // Local refinement: move width between columns while the table gets shorter.
  for (const step of [4, 1.5]) {
    for (let pass = 0, improved = true; improved && pass < 4; pass++) {
      improved = false;
      for (let from = 0; from < widths.length; from++) for (let to = 0; to < widths.length; to++) {
        if (from === to || widths[from] - step < min[from]) continue;
        const trial = widths.slice(); trial[from] -= step; trial[to] += step;
        const height = heightOf(trial);
        if (height < best - 1e-6) { best = height; widths = trial; improved = true; }
      }
    }
  }
  return { widths, height: best };
}

function rowLines(table, fontSize, widths, layout, r) {
  let lines = 1;
  for (let c = 0; c < widths.length; c++) {
    const units = (widths[c] - 2 * layout.padH - FIT_TOLERANCE) * table.m.k / fontSize;
    const key = c + ':' + Math.round(units * 200);
    const cache = table.cells[r][c].cache ??= new Map();
    let count = cache.get(key);
    if (count === undefined) { count = wrapCell(table.cells[r][c], units)?.length ?? Infinity; cache.set(key, count); }
    if (count > lines) lines = count;
  }
  return lines;
}

function tableHeight(table, fontSize, widths, layout) {
  const lineHeight = fontSize * LINE_FACTOR * PT_MM;
  let height = layout.headFont * LINE_FACTOR * PT_MM + 2 * layout.headPad;
  for (let r = 0; r < table.cells.length; r++)
    height += Math.max(layout.minCell, rowLines(table, fontSize, widths, layout, r) * lineHeight + 2 * layout.padV);
  return height;
}

/** Administrative note cards in 1-3 columns, also wrapped only at spaces. */
function noteLayout(ctx, layout, available) {
  if (!ctx.notes.length) return { height: 0, columns: 0 };
  const k = layout.noteScale, m = ctx.m;
  let best = null;
  for (const columns of [2, 3, 1]) {
    const width = available / columns, inner = width - 4;
    const cards = ctx.notes.map(note => {
      const place = wrapCell(cellModel(`${note.city} · ${note.client}`, false, m), inner * m.k / (6.4 * k));
      const text = wrapCell(cellModel(`Nota: ${note.note}`, true, m), inner * m.k / (7.2 * k));
      const title = m.mm(m.unit(`${note.date} · ${note.container}`, true), 7.4 * k) <= inner;
      return place && text && title ? { ...note, place, text, height: Math.max(11 * k, (4 + 3.1) * k + place.length * 2.8 * k + text.length * 3.2 * k) } : null;
    });
    if (cards.includes(null)) continue;
    const perColumn = Math.ceil(cards.length / columns);
    const grid = Array.from({ length: perColumn }, (_, row) => Array.from({ length: columns }, (_, column) => cards[row + column * perColumn] ?? null));
    const height = 9 * k + 7 * k * LINE_FACTOR * PT_MM + 2.8 * k + grid.reduce((sum, row) => sum + Math.max(...row.filter(Boolean).map(card => card.height)), 0);
    if (!best || height < best.height - 0.5) best = { height, columns, width, grid };
  }
  return best ?? { height: Infinity, columns: 0 };
}

function headerFor(ctx, compact) {
  return compact ? { compact, tableTop: ctx.tableTopCompact } : { compact, tableTop: ctx.tableTop };
}

/** Full layout for one combination, or null when it cannot fit without splitting words. */
function plan(ctx, fontSize, { inline, margin, compact }) {
  const layout = { fontSize, inline, margin, ...scaleFor(fontSize), ...headerFor(ctx, compact) };
  const table = inline ? ctx.inlineTable : ctx.stackedTable;
  const available = PAGE_WIDTH - 2 * margin;
  const columns = columnWidths(table, fontSize, available, layout);
  if (!columns) return null;
  const notes = noteLayout(ctx, layout, available);
  layout.widths = columns.widths;
  layout.notes = notes;
  layout.bottom = layout.tableTop + columns.height + notes.height;
  layout.fits = layout.bottom <= PAGE_BOTTOM;
  return layout;
}

/** Largest font (0.1 pt) that fits for one combination, by binary search. */
function largestFont(ctx, options) {
  let low = Math.round(MIN_PDF_FONT * 10), high = Math.round(BASE_FONT * 10), best = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const layout = plan(ctx, middle / 10, options);
    if (layout?.fits) { best = layout; low = middle + 1; } else high = middle - 1;
  }
  return best;
}

/**
 * The largest font is searched with the narrowest margin; at that font the
 * look closest to the original wins (full header, stacked cells, wider margins).
 */
function candidateLayouts(ctx) {
  const searched = [];
  for (const compact of [false, true]) for (const inline of [false, true]) {
    const option = { compact, inline, margin: MARGINS[MARGINS.length - 1] };
    const layout = largestFont(ctx, option);
    if (layout) searched.push({ option, layout });
  }
  if (!searched.length) return [];
  const font = Math.max(...searched.map(item => item.layout.fontSize));
  // At most 4% of the size (0.3 pt cap) is traded for the original look
  // (full header, stacked cells, wider margins): dense months keep legibility.
  const tolerance = Math.min(0.3, Math.round(font * 0.04 * 10) / 10);
  const preferred = [];
  search: for (const compact of [false, true]) for (const inline of [false, true]) for (const margin of MARGINS) {
    for (let size = font; size >= Math.max(MIN_PDF_FONT, font - tolerance) - 1e-9; size = round1(size - 0.1)) {
      const option = { compact, inline, margin };
      const layout = plan(ctx, size, option);
      if (layout?.fits) { preferred.push({ option, layout }); break search; }
    }
  }
  return [...preferred, ...searched.sort((a, b) => b.layout.fontSize - a.layout.fontSize)];
}

function render(jsPDF, ctx, layout, { allowPages = false } = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  if (typeof doc.autoTable !== 'function') throw new Error('Generatore tabella PDF non disponibile.');
  doc.setProperties({ title: `Registro viaggi ${formatMonth(ctx.month)}`, subject: 'Resoconto mensile dei viaggi effettuati', author: ctx.driver, creator: 'LTS Registro Viaggi' });
  const { logoDataUrl, image, month, driver } = ctx;
  const { tableTop, margin, compact } = layout;
  const right = PAGE_WIDTH - margin;
  const headerDrawn = new Set();
  const drawHeader = () => {
    const page = doc.getCurrentPageInfo?.().pageNumber ?? doc.getNumberOfPages();
    if (headerDrawn.has(page)) return;
    headerDrawn.add(page);
    const logoWidth = compact ? 26 : 39;
    const logoHeight = Math.min(compact ? 13 : 20, logoWidth * image.height / image.width);
    doc.addImage(logoDataUrl, 'PNG', right - logoWidth, compact ? 7 : 10, logoWidth, logoHeight, 'lts-company-logo', 'FAST');
    doc.setTextColor('#173846');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    if (compact) {
      doc.text('REGISTRO VIAGGI', margin, 13);
      const titleWidth = doc.getTextWidth('REGISTRO VIAGGI');
      doc.setFontSize(10);
      doc.text(formatMonth(month), margin + titleWidth + 3, 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(ctx.compactDriverLines.map((line, index) => index === ctx.compactDriverLines.length - 1 ? line + '   ·   Viaggi: ' + ctx.rows.length : line), margin, 18.5, { lineHeightFactor: 1.25 });
    } else {
      doc.text('REGISTRO VIAGGI', margin, 14);
      doc.setFontSize(10);
      doc.text(formatMonth(month), margin, 20);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(['Autista: ' + driver, 'Viaggi: ' + ctx.rows.length], margin, 25, { lineHeightFactor: 1.25 });
    }
    doc.setLineWidth(0.65);
    doc.setDrawColor('#bb2043');
    doc.line(margin, tableTop - 4, PAGE_WIDTH / 2, tableTop - 4);
    doc.setDrawColor('#16a4c5');
    doc.line(PAGE_WIDTH / 2, tableTop - 4, right, tableTop - 4);
  };
  const table = layout.inline ? ctx.inlineTable : ctx.stackedTable;
  const fontSize = layout.fontSize;
  const body = table.cells.map(row => row.map((cell, c) => {
    const units = (layout.widths[c] - 2 * layout.padH - FIT_TOLERANCE) * ctx.m.k / fontSize;
    return (wrapCell(cell, units) ?? wrapCellForced(cell, units, ctx.m)).join('\n');
  }));
  const bottomMargin = allowPages ? 15 : 297 - PAGE_BOTTOM;
  doc.autoTable({
    startY: tableTop,
    margin: { top: tableTop, right: margin, bottom: bottomMargin, left: margin },
    head: [HEAD],
    body,
    theme: 'plain',
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize, cellPadding: { top: layout.padV, bottom: layout.padV, left: layout.padH, right: layout.padH }, lineWidth: 0, textColor: '#203942', valign: 'top', overflow: 'linebreak', minCellHeight: layout.minCell },
    headStyles: { fillColor: '#e4f4f9', textColor: '#086b84', fontStyle: 'bold', fontSize: layout.headFont, cellPadding: layout.headPad },
    alternateRowStyles: { fillColor: '#f3f6f8' },
    columnStyles: Object.fromEntries(layout.widths.map((width, index) => [index, { cellWidth: width, ...(index === 1 ? { fontStyle: 'bold' } : {}) }])),
    willDrawPage: drawHeader,
  });
  const tableEnd = doc.lastAutoTable?.finalY ?? tableTop;
  // Only explicitly designated administrative notes appear after the trip table.
  // Existing private trip.note values and all monetary data remain excluded.
  const notes = layout.notes;
  if (notes?.plain) {
    // Last resort only: one note per row, full width, nothing omitted.
    doc.autoTable({
      startY: tableEnd + 6, margin: { top: tableTop + 8, right: margin, bottom: bottomMargin, left: margin },
      head: [['NOTE PER L\'AMMINISTRAZIONE']], body: notes.plain.map(text => [text]), theme: 'grid',
      styles: { font: 'helvetica', fontSize: layout.fontSize, overflow: 'linebreak', textColor: '#006c82', lineColor: '#dbe5e9', lineWidth: 0.15 },
      headStyles: { fillColor: '#007e96', textColor: '#ffffff', fontStyle: 'bold' }, willDrawPage: drawHeader,
    });
  } else if (notes?.columns) {
    const k = layout.noteScale;
    const { grid, width } = notes;
    doc.autoTable({
      startY: tableEnd + 9 * k,
      margin: { top: tableTop + 8, right: margin, bottom: bottomMargin, left: margin },
      head: [['NOTE PER L\'AMMINISTRAZIONE', ...Array(notes.columns - 1).fill('')]],
      body: grid.map(row => row.map(() => '')),
      theme: 'grid', showHead: 'firstPage', rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 6.4 * k, cellPadding: { top: 1 * k, bottom: 1 * k, left: 1.6, right: 1.6 }, overflow: 'linebreak', textColor: '#203942', lineColor: '#dbe5e9', lineWidth: 0.15, valign: 'top' },
      headStyles: { fillColor: '#007e96', textColor: '#ffffff', fontStyle: 'bold', fontSize: 7 * k, cellPadding: 1.4 * k },
      columnStyles: Object.fromEntries(Array.from({ length: notes.columns }, (_, index) => [index, { cellWidth: width }])),
      didParseCell: data => {
        if (data.section === 'head' && data.column.index > 0) data.cell.text = [];
        if (data.section !== 'body') return;
        const card = grid[data.row.index]?.[data.column.index];
        if (card) data.cell.styles.minCellHeight = card.height;
      },
      didDrawCell: data => {
        if (data.section !== 'body') return;
        const card = grid[data.row.index]?.[data.column.index];
        if (!card) return;
        const x = data.cell.x + 1.7;
        let y = data.cell.y + 3.1 * k;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4 * k);
        doc.setTextColor('#173846');
        doc.text(`${card.date} · ${card.container}`, x, y);
        y += 3.1 * k;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.4 * k);
        doc.setTextColor('#203942');
        doc.text(card.place, x, y);
        y += card.place.length * 2.8 * k;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2 * k);
        doc.setTextColor('#006c82');
        doc.text(card.text, x, y);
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
    doc.text('LTS · Registro personale', margin, 289);
    doc.text(`Pagina ${page} / ${pages}`, right, 289, { align: 'right' });
  }
  return doc;
}

function tableModel(rows, m) {
  return { m, cells: rows.map(row => row.map((cell, c) => cellModel(cell, c === 1, m))), headUnits: HEAD.map(label => m.unit(label, true)) };
}

export function monthlyPdfFileName(driver, month) {
  const name = String(driver ?? '').normalize('NFC').toLocaleUpperCase('it-IT')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'AUTISTA';
  return `${name}_${formatMonth(month).toUpperCase().replace(' ', '_')}.pdf`;
}

/**
 * Smart AutoFit: the largest readable type for one full-width table on one A4
 * page, verified on the rendered document. All rows and notes are kept.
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
  const m = metrics(probe);
  m.k = probe.internal?.scaleFactor ?? 72 / 25.4;
  probe.setFont('helvetica', 'normal');
  probe.setFontSize(9);
  const driverLines = probe.splitTextToSize(driver, 132);
  const compactDriverLines = probe.splitTextToSize('Autista: ' + driver, 120);
  const notes = monthlyTrips(state, month)
    .filter(trip => typeof trip.adminNote === 'string' && trip.adminNote.trim())
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
    .map(trip => ({
      date: displayDate(trip.date), container: trip.container,
      city:tripPickupRows(trip).map(p=>p.city).join(' / '),
      client:tripPickupRows(trip).map(p=>p.client).join(' / '),
      note: trip.adminNote,
    }));
  const ctx = {
    rows, month, driver, logoDataUrl, image: probe.getImageProperties(logoDataUrl), notes, m, compactDriverLines,
    stackedTable: tableModel(rows, m), inlineTable: tableModel(rows.map(inlineRow), m),
    tableTop: Math.max(37, 29 + (driverLines.length - 1) * 9 * 1.1 / 2.83465 + 8),
    tableTopCompact: 25 + (compactDriverLines.length - 1) * 9 * 1.25 * PT_MM,
  };
  for (const { option, layout } of candidateLayouts(ctx)) {
    // The plan is verified on the rendered document; step down if needed.
    for (let font = layout.fontSize; font >= Math.max(MIN_PDF_FONT, layout.fontSize - 0.5) - 1e-9; font = round1(font - 0.1)) {
      const attempt = font === layout.fontSize ? layout : plan(ctx, font, option);
      if (!attempt?.fits) continue;
      const doc = render(jsPDF, ctx, attempt);
      if (doc.getNumberOfPages() === 1) return finish(doc, attempt, rows.length, month, false, driver);
    }
  }
  // Physically impossible on one sheet: same full-width table, readable size, more pages.
  for (let font = 7.5; font >= MIN_PDF_FONT; font = round1(font - 0.5)) {
    const layout = plan(ctx, font, { compact: false, inline: false, margin: 11 }) ?? plan(ctx, font, { compact: false, inline: true, margin: 7 });
    if (layout) return finish(render(jsPDF, ctx, layout, { allowPages: true }), layout, rows.length, month, false, driver);
  }
  // A single value wider than the whole page: cut only that value, and say so.
  const layout = { fontSize: MIN_PDF_FONT, inline: true, margin: 7, ...scaleFor(MIN_PDF_FONT), ...headerFor(ctx, false),
    notes: { columns: 0, height: 0, plain: notes.map(note => `${note.date} · ${note.container} · ${note.city} · ${note.client} — Nota: ${note.note}`) } };
  layout.widths = HEAD.map(() => (PAGE_WIDTH - 14) / HEAD.length);
  return finish(render(jsPDF, ctx, layout, { allowPages: true }), layout, rows.length, month, true, driver);
}

function finish(doc, layout, tripCount, month, forcedBreak, driver) {
  const pages = doc.getNumberOfPages();
  let legibility = pages === 1 ? legibilityFor(layout.fontSize)
    : { level: 'piu-pagine', message: 'Troppi dati per una sola pagina leggibile: il resoconto continua su più pagine, senza omettere viaggi o note.' };
  if (forcedBreak) legibility = { level: 'piu-pagine', message: 'Un valore è più largo della pagina ed è stato diviso su più righe; nessun dato è stato omesso.' };
  return {
    blob: doc.output('blob'), fileName: monthlyPdfFileName(driver, month), pages, tripCount,
    singlePage: pages === 1, fontSize: layout.fontSize, columns: 1, legibility,
    layout: { margin: layout.margin, compactHeader: Boolean(layout.compact), inline: Boolean(layout.inline), noteColumns: layout.notes?.columns ?? 0, widths: layout.widths.map(round1) },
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
