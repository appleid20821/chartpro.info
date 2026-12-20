export type PineParamKind = 'int' | 'float' | 'bool' | 'string' | 'source' | 'color';
export type PineParamValue = number | boolean | string;
export type PineParamSource = 'input' | 'variable' | 'indicator';

export interface DetectedPineParam {
  id: string;
  label: string;
  varName: string;
  kind: PineParamKind;
  source: PineParamSource;
  value: PineParamValue;
  options?: string[];
  quoteChar?: '"' | "'";
  min: number;
  max: number;
  step: number;
  lineNumber: number;
  valueStart: number;
  valueEnd: number;
}

interface ArgToken {
  raw: string;
  trimmed: string;
  start: number;
  end: number;
}

function splitTopLevelArgs(argsStr: string, baseOffset: number): ArgToken[] {
  const result: ArgToken[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let quote: '"' | "'" | null = null;
  let tokenStart = 0;

  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === ',' && depthParen === 0 && depthBracket === 0) {
      const raw = argsStr.slice(tokenStart, i);
      result.push({
        raw,
        trimmed: raw.trim(),
        start: baseOffset + tokenStart,
        end: baseOffset + i,
      });
      tokenStart = i + 1;
    }
  }

  const tail = argsStr.slice(tokenStart);
  if (tail.trim().length > 0) {
    result.push({
      raw: tail,
      trimmed: tail.trim(),
      start: baseOffset + tokenStart,
      end: baseOffset + argsStr.length,
    });
  }
  return result;
}

function stripLineComment(line: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      return line.slice(0, i);
    }
  }
  return line;
}

function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function humanizeVarName(name: string): string {
  return name
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\bLen\b/gi, 'Length')
    .replace(/\bMult\b/gi, 'Multiplier')
    .replace(/\bPct\b/gi, '%')
    .replace(/\bEma\b/gi, 'EMA')
    .replace(/\bSma\b/gi, 'SMA')
    .replace(/\bRsi\b/gi, 'RSI')
    .replace(/\bMacd\b/gi, 'MACD')
    .replace(/\bBb\b/gi, 'BB')
    .replace(/\bAtr\b/gi, 'ATR')
    .replace(/\bAdx\b/gi, 'ADX')
    .replace(/\bCci\b/gi, 'CCI')
    .replace(/\bMfi\b/gi, 'MFI')
    .trim();
}

function inferNumericBounds(
  label: string,
  kind: 'int' | 'float',
  val: number,
  explicitMin?: number,
  explicitMax?: number,
  explicitStep?: number
): { min: number; max: number; step: number } {
  const lower = label.toLowerCase();
  let min = explicitMin;
  let max = explicitMax;
  let step = explicitStep;

  if (kind === 'int') {
    step = step ?? 1;
    if (min === undefined) {
      if (lower.includes('oversold') || lower.includes('overbought') || lower.includes('rsi') || lower.includes('stoch')) {
        min = 1;
      } else if (lower.includes('cci') || lower.includes('offset') || val < 0) {
        min = Math.min(-200, Math.floor(val * 2));
      } else {
        min = 1;
      }
    }
    if (max === undefined) {
      if (lower.includes('oversold') || lower.includes('overbought')) {
        max = 100;
      } else if (val >= 150) {
        max = Math.max(500, Math.ceil(val * 2.5));
      } else if (val >= 40) {
        max = Math.max(300, Math.ceil(val * 3));
      } else {
        max = Math.max(120, Math.ceil(Math.abs(val) * 5));
      }
    }
  } else {
    if (step === undefined) {
      step = Math.abs(val) < 1 ? 0.05 : 0.1;
    }
    if (min === undefined) {
      min = val < 0 ? Math.min(-10, Number((val * 3).toFixed(2))) : 0.1;
    }
    if (max === undefined) {
      if (lower.includes('mult') || lower.includes('factor') || lower.includes('dev')) {
        max = Math.max(8, Number((val * 3).toFixed(2)));
      } else if (lower.includes('pct') || lower.includes('%') || lower.includes('stop') || lower.includes('take')) {
        max = Math.max(30, Number((val * 4).toFixed(2)));
      } else {
        max = Math.max(20, Number((Math.abs(val) * 4).toFixed(2)));
      }
    }
  }

  if (min > val) min = val;
  if (max < val) max = val;
  return { min, max, step };
}

function unquoteString(raw: string): string | null {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return null;
}

const SOURCE_OPTIONS = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'] as const;
const SOURCE_IDENT_SET = new Set<string>([...SOURCE_OPTIONS, 'volume']);

function isColorLiteral(raw: string): boolean {
  const t = raw.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(t)) return true;
  if (/^color\.[a-zA-Z_][a-zA-Z0-9_]*$/.test(t)) return true;
  return false;
}

function parseOptionsList(valPart: string): string[] | undefined {
  const trimmed = valPart.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return undefined;
  const parts = splitTopLevelArgs(inner, 0);
  const opts: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const raw = p.trimmed;
    if (!raw) continue;
    const unquoted = unquoteString(raw);
    const val = unquoted !== null ? unquoted : raw;
    if (!seen.has(val)) {
      seen.add(val);
      opts.push(val);
    }
  }
  return opts.length > 0 ? opts : undefined;
}

function findMatchingParenAcrossCode(code: string, openIdx: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let inLineComment = false;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function maskLineCommentsPreserveLength(segment: string): string {
  let out = '';
  let quote: '"' | "'" | null = null;
  let inComment = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (inComment) {
      if (ch === '\n') {
        inComment = false;
        out += '\n';
      } else {
        out += ' ';
      }
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < segment.length) {
        i++;
        out += segment[i];
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && segment[i + 1] === '/') {
      inComment = true;
      out += '  ';
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    out += ch;
  }
  return out;
}

const TA_ARG_LABELS: Record<string, Record<number, { label: string; kind: 'int' | 'float' }>> = {
  ema: { 1: { label: 'EMA دوره', kind: 'int' } },
  sma: { 1: { label: 'SMA دوره', kind: 'int' } },
  wma: { 1: { label: 'WMA دوره', kind: 'int' } },
  rma: { 1: { label: 'RMA دوره', kind: 'int' } },
  vwma: { 1: { label: 'VWMA دوره', kind: 'int' } },
  hma: { 1: { label: 'HMA دوره', kind: 'int' } },
  rsi: { 1: { label: 'RSI دوره', kind: 'int' } },
  cci: { 1: { label: 'CCI دوره', kind: 'int' } },
  mfi: { 1: { label: 'MFI دوره', kind: 'int' } },
  atr: { 0: { label: 'ATR دوره', kind: 'int' } },
  highest: { 1: { label: 'Highest دوره', kind: 'int' } },
  lowest: { 1: { label: 'Lowest دوره', kind: 'int' } },
  stdev: { 1: { label: 'StdDev دوره', kind: 'int' } },
  roc: { 1: { label: 'ROC دوره', kind: 'int' } },
  mom: { 1: { label: 'Momentum دوره', kind: 'int' } },
  bb: {
    1: { label: 'Bollinger Length', kind: 'int' },
    2: { label: 'Bollinger Mult', kind: 'float' },
  },
  kc: {
    1: { label: 'Keltner Length', kind: 'int' },
    2: { label: 'Keltner Mult', kind: 'float' },
  },
  macd: {
    1: { label: 'MACD Fast', kind: 'int' },
    2: { label: 'MACD Slow', kind: 'int' },
    3: { label: 'MACD Signal', kind: 'int' },
  },
  stoch: { 3: { label: 'Stoch Length', kind: 'int' } },
  supertrend: {
    0: { label: 'Supertrend Factor', kind: 'float' },
    1: { label: 'Supertrend ATR', kind: 'int' },
  },
  dmi: {
    0: { label: 'DI Length', kind: 'int' },
    1: { label: 'ADX Smoothing', kind: 'int' },
  },
};

const NUM_LITERAL_RE = /^-?\d+(?:\.\d+)?$/;

/**
 * Automatically scans a Pine Script strategy and extracts all editable intervals,
 * numeric/boolean input.* parameters, top-level constants, and literal ta.* periods.
 * Never evaluates code; preserves exact source character spans for safe live patching.
 */
export function extractPineParameters(code: string): DetectedPineParam[] {
  if (!code || code.length > 65_536) return [];

  const params: DetectedPineParam[] = [];
  const lines = code.split('\n');
  let offset = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    const lineNo = lineIdx + 1;
    const cleanLine = stripLineComment(rawLine);
    const trimmed = cleanLine.trim();

    if (trimmed.length === 0) {
      offset += rawLine.length + 1;
      continue;
    }

    // 1. Detect all Pine v2-v6 input(...) and input.*(...) declarations (single-line or multiline)
    const inputMatch =
      /^(\s*)(?:(?:const|simple|series|var|varip)\s+)*(?:(?:int|float|bool|string|color)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(input(?:\.(int|integer|float|bool|string|source|color|timeframe|resolution|session|symbol|price|text_area))?)\s*\(/.exec(
        cleanLine
      );

    if (inputMatch) {
      const varName = inputMatch[2];
      const rawSubType = inputMatch[4];
      const openParenInLine = inputMatch[0].lastIndexOf('(');
      const openParenAbs = offset + openParenInLine;
      const closeParenAbs = findMatchingParenAcrossCode(code, openParenAbs);

      if (closeParenAbs > openParenAbs) {
        const innerArgsRaw = code.slice(openParenAbs + 1, closeParenAbs);
        const innerArgsMasked = maskLineCommentsPreserveLength(innerArgsRaw);
        const argsBaseOffset = openParenAbs + 1;
        const tokens = splitTopLevelArgs(innerArgsMasked, argsBaseOffset);

        let defToken: ArgToken | null = null;
        let defValueRaw = '';
        let defValueStart = -1;
        let defValueEnd = -1;
        let title: string | null = null;
        let explicitType: string | null = rawSubType ? `input.${rawSubType}` : null;
        let options: string[] | undefined;
        let minval: number | undefined;
        let maxval: number | undefined;
        let step: number | undefined;

        for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
          const tok = tokens[tIdx];
          const named = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([\s\S]+)$/.exec(tok.trimmed);
          if (named) {
            const key = named[1];
            const valPart = named[2].trim();
            if (key === 'defval') {
              defToken = tok;
              defValueRaw = valPart;
              const eqPos = tok.raw.indexOf('=');
              const afterEq = tok.raw.slice(eqPos + 1);
              const leadWs = afterEq.length - afterEq.trimStart().length;
              defValueStart = tok.start + eqPos + 1 + leadWs;
              defValueEnd = defValueStart + valPart.length;
            } else if (key === 'title') {
              title = unquoteString(valPart) ?? title;
            } else if (key === 'type') {
              explicitType = valPart;
            } else if (key === 'options') {
              options = parseOptionsList(valPart) ?? options;
            } else if (key === 'minval' && NUM_LITERAL_RE.test(valPart)) {
              minval = Number(valPart);
            } else if (key === 'maxval' && NUM_LITERAL_RE.test(valPart)) {
              maxval = Number(valPart);
            } else if (key === 'step' && NUM_LITERAL_RE.test(valPart)) {
              step = Number(valPart);
            }
          } else {
            if (tIdx === 0 && !defToken) {
              defToken = tok;
              defValueRaw = tok.trimmed;
              const leadWs = tok.raw.length - tok.raw.trimStart().length;
              defValueStart = tok.start + leadWs;
              defValueEnd = defValueStart + defValueRaw.length;
            } else if (tIdx === 1 && !title) {
              const maybeTitle = unquoteString(tok.trimmed);
              if (maybeTitle !== null) title = maybeTitle;
            }
          }
        }

        if (defToken && defValueStart >= 0) {
          const label = title || humanizeVarName(varName);
          const unquotedDef = unquoteString(defValueRaw);

          if (
            explicitType === 'input.bool' ||
            defValueRaw === 'true' ||
            defValueRaw === 'false'
          ) {
            params.push({
              id: `input:${lineIdx}:${varName}`,
              label,
              varName,
              kind: 'bool',
              source: 'input',
              value: defValueRaw === 'true',
              min: 0,
              max: 1,
              step: 1,
              lineNumber: lineNo,
              valueStart: defValueStart,
              valueEnd: defValueEnd,
            });
          } else if (
            explicitType === 'input.source' ||
            (unquotedDef === null && SOURCE_IDENT_SET.has(defValueRaw))
          ) {
            const srcOptions = Array.from(
              new Set<string>([...SOURCE_OPTIONS, defValueRaw])
            );
            params.push({
              id: `input:${lineIdx}:${varName}`,
              label,
              varName,
              kind: 'source',
              source: 'input',
              value: defValueRaw,
              options: options && options.length > 0 ? options : srcOptions,
              min: 0,
              max: srcOptions.length - 1,
              step: 1,
              lineNumber: lineNo,
              valueStart: defValueStart,
              valueEnd: defValueEnd,
            });
          } else if (
            explicitType === 'input.color' ||
            (unquotedDef === null && isColorLiteral(defValueRaw))
          ) {
            params.push({
              id: `input:${lineIdx}:${varName}`,
              label,
              varName,
              kind: 'color',
              source: 'input',
              value: defValueRaw,
              min: 0,
              max: 0,
              step: 1,
              lineNumber: lineNo,
              valueStart: defValueStart,
              valueEnd: defValueEnd,
            });
          } else if (
            unquotedDef !== null ||
            explicitType === 'input.string' ||
            explicitType === 'input.timeframe' ||
            explicitType === 'input.resolution' ||
            explicitType === 'input.session' ||
            explicitType === 'input.symbol' ||
            explicitType === 'input.text_area'
          ) {
            const strVal = unquotedDef !== null ? unquotedDef : defValueRaw;
            const quoteChar: '"' | "'" = defValueRaw.startsWith("'") ? "'" : '"';
            const mergedOptions =
              options && options.length > 0
                ? options.includes(strVal)
                  ? options
                  : [strVal, ...options]
                : undefined;
            params.push({
              id: `input:${lineIdx}:${varName}`,
              label,
              varName,
              kind: 'string',
              source: 'input',
              value: strVal,
              options: mergedOptions,
              quoteChar,
              min: 0,
              max: mergedOptions ? Math.max(0, mergedOptions.length - 1) : 0,
              step: 1,
              lineNumber: lineNo,
              valueStart: defValueStart,
              valueEnd: defValueEnd,
            });
          } else if (NUM_LITERAL_RE.test(defValueRaw)) {
            const numVal = Number(defValueRaw);
            const resolvedKind: 'int' | 'float' =
              explicitType === 'input.float' ||
              explicitType === 'input.price' ||
              ((!explicitType || explicitType === 'input') && defValueRaw.includes('.'))
                ? 'float'
                : 'int';
            const bounds = inferNumericBounds(label, resolvedKind, numVal, minval, maxval, step);
            const mergedOptions =
              options && options.length > 0
                ? options.includes(defValueRaw)
                  ? options
                  : [defValueRaw, ...options]
                : undefined;
            params.push({
              id: `input:${lineIdx}:${varName}`,
              label,
              varName,
              kind: resolvedKind,
              source: 'input',
              value: numVal,
              options: mergedOptions,
              min: bounds.min,
              max: bounds.max,
              step: bounds.step,
              lineNumber: lineNo,
              valueStart: defValueStart,
              valueEnd: defValueEnd,
            });
          }
        }

        // Advance past any extra lines consumed by a multiline input(...) call
        const consumedNewlines = (innerArgsRaw.match(/\n/g) || []).length;
        if (consumedNewlines > 0) {
          for (let k = 0; k < consumedNewlines && lineIdx + 1 < lines.length; k++) {
            offset += lines[lineIdx].length + 1;
            lineIdx++;
          }
        }
      }

      offset += lines[lineIdx].length + 1;
      continue;
    }

    // 2. Detect top-level constant numeric/boolean variable assignments: e.g. fastLen = 12
    const isTopLevel = !/^\s+/.test(cleanLine);
    if (isTopLevel) {
      const constMatch = /^(?:(?:int|float|bool|var)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?|true|false)\s*$/.exec(
        cleanLine
      );
      if (constMatch) {
        const varName = constMatch[1];
        const rawVal = constMatch[2];
        const eqIdx = cleanLine.indexOf('=');
        const valInLine = cleanLine.indexOf(rawVal, eqIdx + 1);
        const valueStart = offset + valInLine;
        const valueEnd = valueStart + rawVal.length;
        const label = humanizeVarName(varName);

        if (rawVal === 'true' || rawVal === 'false') {
          params.push({
            id: `var:${lineIdx}:${varName}`,
            label,
            varName,
            kind: 'bool',
            source: 'variable',
            value: rawVal === 'true',
            min: 0,
            max: 1,
            step: 1,
            lineNumber: lineNo,
            valueStart,
            valueEnd,
          });
        } else {
          const numVal = Number(rawVal);
          const kind: 'int' | 'float' = rawVal.includes('.') ? 'float' : 'int';
          const bounds = inferNumericBounds(label, kind, numVal);
          params.push({
            id: `var:${lineIdx}:${varName}`,
            label,
            varName,
            kind,
            source: 'variable',
            value: numVal,
            min: bounds.min,
            max: bounds.max,
            step: bounds.step,
            lineNumber: lineNo,
            valueStart,
            valueEnd,
          });
        }
        offset += rawLine.length + 1;
        continue;
      }
    }

    // 3. Detect inline literal intervals inside ta.*(...) calls (e.g. ta.macd(close, 12, 26, 9), ta.ema(close, 50))
    const taRegex = /\bta\.([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
    let taMatch: RegExpExecArray | null;
    while ((taMatch = taRegex.exec(cleanLine)) !== null) {
      const fnName = taMatch[1].toLowerCase();
      const spec = TA_ARG_LABELS[fnName];
      if (!spec) continue;

      const openIdx = taMatch.index + taMatch[0].length - 1;
      const closeIdx = findMatchingParen(cleanLine, openIdx);
      if (closeIdx <= openIdx) continue;

      const innerStr = cleanLine.slice(openIdx + 1, closeIdx);
      const tokens = splitTopLevelArgs(innerStr, offset + openIdx + 1);

      // Extract assigned LHS variable name if present for cleaner context (e.g. emaBase = ta.ema(close, 50))
      const lhsMatch = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=/.exec(cleanLine);
      const lhsName = lhsMatch ? lhsMatch[1] : fnName;

      for (const [argIdxStr, meta] of Object.entries(spec)) {
        const argIdx = Number(argIdxStr);
        const tok = tokens[argIdx];
        if (!tok) continue;
        if (!NUM_LITERAL_RE.test(tok.trimmed)) continue;

        const leadWs = tok.raw.length - tok.raw.trimStart().length;
        const valueStart = tok.start + leadWs;
        const valueEnd = valueStart + tok.trimmed.length;
        const numVal = Number(tok.trimmed);
        const kind: 'int' | 'float' = meta.kind === 'float' || tok.trimmed.includes('.') ? 'float' : 'int';
        const label =
          lhsMatch && Object.keys(spec).length === 1
            ? `${humanizeVarName(lhsName)} (${fnName.toUpperCase()})`
            : meta.label;
        const bounds = inferNumericBounds(label, kind, numVal);

        params.push({
          id: `ta:${lineIdx}:${fnName}:${argIdx}`,
          label,
          varName: `${lhsName}_${argIdx}`,
          kind,
          source: 'indicator',
          value: numVal,
          min: bounds.min,
          max: bounds.max,
          step: bounds.step,
          lineNumber: lineNo,
          valueStart,
          valueEnd,
        });
      }
    }

    offset += rawLine.length + 1;
  }

  return params;
}

function formatParamLiteral(
  kind: PineParamKind,
  value: PineParamValue,
  quoteChar: '"' | "'" = '"'
): string {
  if (kind === 'bool') {
    return value ? 'true' : 'false';
  }
  if (kind === 'string') {
    const raw = String(value ?? '');
    const escaped =
      quoteChar === "'"
        ? raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
        : raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `${quoteChar}${escaped}${quoteChar}`;
  }
  if (kind === 'source' || kind === 'color') {
    return String(value ?? '').trim() || (kind === 'source' ? 'close' : '#22c55e');
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return '1';
  if (kind === 'int') {
    return String(Math.round(num));
  }
  // Keep clean decimal formatting for float inputs (e.g. 2 -> "2.0", 2.25 -> "2.25")
  const fixed = Number(num.toFixed(4));
  return Number.isInteger(fixed) ? `${fixed}.0` : String(fixed);
}

/**
 * Replaces a single detected parameter's literal value in the Pine Script source cleanly.
 */
export function updatePineParameterInCode(
  code: string,
  param: DetectedPineParam,
  nextValue: PineParamValue
): string {
  if (param.valueStart < 0 || param.valueEnd > code.length || param.valueStart > param.valueEnd) {
    return code;
  }
  const replacement = formatParamLiteral(param.kind, nextValue, param.quoteChar ?? '"');
  return code.slice(0, param.valueStart) + replacement + code.slice(param.valueEnd);
}

/**
 * Atomically patches multiple detected parameters in a single reverse-offset pass
 * so earlier character spans remain 100% accurate and unselected parameters remain untouched.
 */
export function applyPineParametersInCode(
  code: string,
  updates: Array<{ param: DetectedPineParam; value: PineParamValue }>
): string {
  if (!updates.length) return code;
  const sorted = [...updates]
    .filter(
      (u) =>
        u.param.valueStart >= 0 &&
        u.param.valueEnd <= code.length &&
        u.param.valueStart <= u.param.valueEnd
    )
    .sort((a, b) => b.param.valueStart - a.param.valueStart);

  let next = code;
  let lastStart = Number.POSITIVE_INFINITY;
  for (const item of sorted) {
    if (item.param.valueEnd > lastStart) continue; // skip overlapping span defensively
    const replacement = formatParamLiteral(
      item.param.kind,
      item.value,
      item.param.quoteChar ?? '"'
    );
    next = next.slice(0, item.param.valueStart) + replacement + next.slice(item.param.valueEnd);
    lastStart = item.param.valueStart;
  }
  return next;
}
