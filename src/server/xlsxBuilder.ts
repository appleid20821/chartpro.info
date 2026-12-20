import { deflateRawSync } from 'node:zlib';

export type XlsxCellStyle = 'default' | 'header' | 'decimal' | 'percent' | 'integer' | 'ratio';

export interface XlsxCell {
  value: string | number | boolean | null | undefined;
  style?: XlsxCellStyle;
}

export interface XlsxSheetInput {
  name: string;
  headers: string[];
  rows: Array<Array<XlsxCell | string | number | boolean | null | undefined>>;
  columnWidths?: number[];
  autoFilter?: boolean;
  rightToLeft?: boolean;
}

const STYLE_INDEX: Record<XlsxCellStyle, number> = {
  default: 0,
  header: 1,
  decimal: 2,
  percent: 3,
  integer: 4,
  ratio: 5,
};

// Precompute standard IEEE 802.3 CRC-32 lookup table for ZIP entries
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeSheetName(raw: string, fallbackIdx: number): string {
  const cleaned = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${fallbackIdx + 1}`;
}

function escapeXml(raw: string): string {
  // Strip invalid XML 1.0 control characters (keep tab, LF, CR)
  const safe = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Prevents spreadsheet formula injection (CSV/Excel formula execution)
 * when writing untrusted strings into text cells.
 */
function neutralizeFormulaString(raw: string): string {
  const s = String(raw ?? '');
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function colIndexToLetter(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function renderCellXml(
  colIdx: number,
  rowNumOneBased: number,
  cell: XlsxCell | string | number | boolean | null | undefined,
  defaultStyle: XlsxCellStyle = 'default'
): string {
  const ref = `${colIndexToLetter(colIdx)}${rowNumOneBased}`;
  const isObj = cell !== null && typeof cell === 'object' && 'value' in cell;
  const rawVal = isObj ? cell.value : cell;
  const styleKey = (isObj && cell.style ? cell.style : defaultStyle) as XlsxCellStyle;
  const sIdx = STYLE_INDEX[styleKey] ?? 0;

  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return `<c r="${ref}" s="${sIdx}"/>`;
  }

  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal)) {
      return `<c r="${ref}" t="inlineStr" s="${sIdx}"><is><t>—</t></is></c>`;
    }
    return `<c r="${ref}" s="${sIdx}"><v>${rawVal}</v></c>`;
  }

  if (typeof rawVal === 'boolean') {
    const label = rawVal ? 'TRUE' : 'FALSE';
    return `<c r="${ref}" t="inlineStr" s="${sIdx}"><is><t>${label}</t></is></c>`;
  }

  const text = escapeXml(neutralizeFormulaString(String(rawVal)));
  return `<c r="${ref}" t="inlineStr" s="${sIdx}"><is><t xml:space="preserve">${text}</t></is></c>`;
}

function buildWorksheetXml(sheet: XlsxSheetInput): string {
  const colCount = Math.max(1, sheet.headers.length);
  const totalRows = 1 + sheet.rows.length;
  const lastCol = colIndexToLetter(colCount - 1);
  const dimensionRef = `A1:${lastCol}${totalRows}`;
  const rtlAttr = sheet.rightToLeft !== false ? ' rightToLeft="1"' : '';

  const colsXml = (() => {
    const widths = sheet.columnWidths ?? [];
    const parts: string[] = ['<cols>'];
    for (let i = 0; i < colCount; i++) {
      const headerLen = (sheet.headers[i] || '').length;
      const w = widths[i] ?? Math.min(34, Math.max(13, headerLen + 4));
      parts.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    }
    parts.push('</cols>');
    return parts.join('');
  })();

  const rowsXml: string[] = [];
  // Row 1: Header
  const headerCells = sheet.headers.map((h, idx) =>
    renderCellXml(idx, 1, { value: h, style: 'header' }, 'header')
  );
  rowsXml.push(`<row r="1" ht="24" customHeight="1">${headerCells.join('')}</row>`);

  // Data rows
  for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
    const rowNum = rIdx + 2;
    const row = sheet.rows[rIdx];
    const cells: string[] = [];
    for (let cIdx = 0; cIdx < colCount; cIdx++) {
      cells.push(renderCellXml(cIdx, rowNum, row[cIdx], 'default'));
    }
    rowsXml.push(`<row r="${rowNum}">${cells.join('')}</row>`);
  }

  const autoFilterXml =
    sheet.autoFilter !== false ? `<autoFilter ref="${dimensionRef}"/>` : '';

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="${dimensionRef}"/>` +
    `<sheetViews><sheetView workbookViewId="0"${rtlAttr}>` +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '</sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="19"/>' +
    colsXml +
    `<sheetData>${rowsXml.join('')}</sheetData>` +
    autoFilterXml +
    '</worksheet>'
  );
}

function buildStylesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="4">' +
    '<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
    '<numFmt numFmtId="165" formatCode="0.00&quot;%&quot;"/>' +
    '<numFmt numFmtId="166" formatCode="#,##0"/>' +
    '<numFmt numFmtId="167" formatCode="0.00"/>' +
    '</numFmts>' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border>' +
    '<left style="thin"><color rgb="FFD1D5DB"/></left>' +
    '<right style="thin"><color rgb="FFD1D5DB"/></right>' +
    '<top style="thin"><color rgb="FFD1D5DB"/></top>' +
    '<bottom style="thin"><color rgb="FFD1D5DB"/></bottom>' +
    '<diagonal/>' +
    '</border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="6">' +
    // 0: default
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>' +
    // 1: header
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    // 2: decimal (#,##0.00)
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/>' +
    // 3: percent (0.00"%")
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/>' +
    // 4: integer (#,##0)
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/>' +
    // 5: ratio (0.00)
    '<xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

function buildZipArchive(entries: ZipEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const compressed = deflateRawSync(uncompressed);
    const checksum = crc32(uncompressed);

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localChunks.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0, 14); // mod date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localChunks, centralDirBuf, eocd]);
}

/**
 * Generates a native OOXML (.xlsx) Excel workbook buffer with typed numeric cells,
 * frozen styled headers, RTL layout, and native AutoFilter enabled for instant sorting.
 */
export function buildXlsxWorkbook(sheets: XlsxSheetInput[]): Buffer {
  const safeSheets = sheets.length > 0 ? sheets : [{ name: 'Sheet1', headers: ['Empty'], rows: [] }];

  const sheetNames = safeSheets.map((s, idx) => sanitizeSheetName(s.name, idx));

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    safeSheets
      .map(
        (_, idx) =>
          `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('') +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    sheetNames
      .map(
        (name, idx) =>
          `<sheet name="${escapeXml(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
      )
      .join('') +
    '</sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    safeSheets
      .map(
        (_, idx) =>
          `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(buildStylesXml(), 'utf8') },
  ];

  safeSheets.forEach((sheet, idx) => {
    entries.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: Buffer.from(buildWorksheetXml(sheet), 'utf8'),
    });
  });

  return buildZipArchive(entries);
}
