import ExcelJS from 'exceljs';
import type { Response } from 'express';

export type Col = { header: string; key: string; width?: number; numFmt?: string };

const BRAND = 'FF08463A', HEAD_TEXT = 'FFFFFFFF', ZEBRA = 'FFF1F6F4';

/** A right-to-left sheet with a branded, frozen header row, zebra rows and an auto filter. */
export function addSheet(wb: ExcelJS.Workbook, name: string, cols: Col[], rows: Record<string, unknown>[], title?: string) {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: title ? 2 : 1 }] });
  if (title) {
    ws.mergeCells(1, 1, 1, cols.length);
    const t = ws.getCell(1, 1);
    t.value = title;
    t.font = { bold: true, size: 14, color: { argb: BRAND } };
    t.alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getRow(1).height = 26;
  }
  const headerRow = ws.getRow(title ? 2 : 1);
  cols.forEach((c, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: HEAD_TEXT } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    ws.getColumn(i + 1).width = c.width ?? Math.max(12, c.header.length + 4);
    if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt;
  });
  headerRow.height = 24;
  rows.forEach((r, ri) => {
    const row = ws.addRow(cols.map((c) => r[c.key] ?? ''));
    if (ri % 2) row.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } }; });
    row.alignment = { horizontal: 'right', vertical: 'middle' };
  });
  ws.autoFilter = { from: { row: title ? 2 : 1, column: 1 }, to: { row: title ? 2 : 1, column: cols.length } };
  return ws;
}

export function newWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'إيواء';
  wb.created = new Date();
  return wb;
}

export async function sendWorkbook(res: Response, wb: ExcelJS.Workbook, fileName: string) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  await wb.xlsx.write(res);
  res.end();
}

/** CSV with a UTF-8 byte-order mark so Excel opens Arabic text correctly. */
export function sendCsv(res: Response, cols: Col[], rows: Record<string, unknown>[], fileName: string) {
  const esc = (v: unknown) => { const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const body = [cols.map((c) => esc(c.header)).join(','), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(','))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.send('﻿' + body);
}

/** Reads the first sheet of an .xlsx or a .csv into rows keyed by the header text. */
export async function readTable(buf: Buffer, fileName: string): Promise<{ headers: string[]; rows: { row: number; values: Record<string, string> }[] }> {
  if (/\.csv$/i.test(fileName)) {
    const text = buf.toString('utf8').replace(/^﻿/, '');
    const lines = parseCsv(text).filter((l) => l.some((c) => c.trim()));
    const headers = (lines[0] ?? []).map((h) => h.trim());
    return { headers, rows: lines.slice(1).map((l, i) => ({ row: i + 2, values: Object.fromEntries(headers.map((h, j) => [h, (l[j] ?? '').trim()])) })) };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  // The first sheet people see (templates keep a hidden sheet of drop-down values).
  const ws = wb.worksheets.find((w) => w.state === 'visible') ?? wb.worksheets[0];
  return ws ? tableOf(ws) : { headers: [], rows: [] };
}

type Table = { headers: string[]; rows: { row: number; values: Record<string, string> }[] };

function tableOf(ws: ExcelJS.Worksheet): Table {
  let headerRow = 1;
  // Skip a title row if the template's first row is a merged title.
  if (ws.getRow(1).cellCount <= 1 && ws.getRow(2).cellCount > 1) headerRow = 2;
  const headers: string[] = [];
  ws.getRow(headerRow).eachCell((c, col) => { headers[col - 1] = cellText(c.value).trim(); });
  const rows: Table['rows'] = [];
  ws.eachRow((r, n) => {
    if (n <= headerRow) return;
    const values: Record<string, string> = {};
    let any = false;
    headers.forEach((h, i) => { const v = cellText(r.getCell(i + 1).value).trim(); values[h] = v; if (v) any = true; });
    if (any) rows.push({ row: n, values });
  });
  return { headers, rows };
}

/** Every visible sheet of an .xlsx by its name (for templates with linked sheets). */
export async function readSheets(buf: Buffer): Promise<Record<string, Table>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  return Object.fromEntries(wb.worksheets.filter((w) => w.state === 'visible').map((w) => [w.name, tableOf(w)]));
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
  }
  return String(v);
}

function parseCsv(text: string) {
  const out: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out;
}
