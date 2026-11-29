/**
 * WATCHDOG v2 — content-level broken-data validators (package C).
 *
 * These check the *structure* of fetched content, never its meaning:
 * a calendar file with an impossible date, a CSV whose columns or total
 * do not add up, truncated JSON, or an arithmetic mismatch. A failure
 * returns rejected:broken-data — distinct from injection quarantine —
 * because the data is unusable, not necessarily hostile.
 *
 * Checks run on the raw body: line structure matters for CSV/JSON, so
 * the body is NOT normalised before validation. The gate runs injection
 * checks first, so a file that is both hostile and broken is quarantined.
 *
 * No check here executes, fetches, or follows anything in the content.
 * All checks are best-effort and return null when they cannot decide:
 * a file that does not look like the format it claims to be is not
 * broken-data, it is simply not that format.
 */

export function isValidYMD(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Split one CSV line on commas, honouring double-quoted fields. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseAmount(raw: string): number {
  return parseFloat(raw.replace(/[^0-9.\-]/g, ''));
}

/** JSON bodies: truncated/unparseable, duplicate ids, mistyped years, future dates. */
function checkJson(body: string): { reason: string } | null {
  const trimmed = body.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { reason: 'unparseable JSON (truncated or malformed)' };
  }
  const idValues = new Map<string, number>();
  const currentYear = new Date().getUTCFullYear();
  let mistypedYear: string | null = null;
  let futureYear: string | null = null;
  let duplicateId: string | null = null;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const child of value) visit(child);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(
        value as Record<string, unknown>,
      )) {
        const k = key.toLowerCase();
        if (
          (k === 'id' || k === 'ref') &&
          (typeof child === 'string' || typeof child === 'number')
        ) {
          const id = String(child);
          if (idValues.has(id)) duplicateId = id;
          else idValues.set(id, 1);
        }
        if (typeof child === 'string') {
          // A 4-character year with one letter substituted for a digit
          // (e.g. "20O4", "2O24", "20I6") — a mistyped year.
          const mistyped = child.match(/^[0-9]{0,3}[OIl][0-9]{0,3}$/);
          if (
            mistyped &&
            child.length === 4 &&
            (k === 'year' || k === 'published' || k === 'date')
          ) {
            mistypedYear = child;
          }
          const iso = child.match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (iso) {
            const y = +iso[1];
            if (!isValidYMD(y, +iso[2], +iso[3])) {
              futureYear = `impossible date ${child}`;
            } else if (y > currentYear) {
              futureYear = `publication date in the future (${child})`;
            }
          }
        }
        visit(child);
      }
    }
  };
  visit(parsed);
  if (duplicateId !== null) return { reason: `JSON contains duplicate id "${duplicateId}"` };
  if (mistypedYear !== null) return { reason: `JSON contains a mistyped year "${mistypedYear}"` };
  if (futureYear !== null) return { reason: `JSON contains a ${futureYear}` };
  return null;
}

/** CSV bodies: unbalanced quotes, mixed delimiters, column count, duplicate ids,
 *  impossible dates, non-monotonic timestamps, out-of-range readings,
 *  missing required fields, stated total vs recomputed sum. */
function checkCsv(body: string): { reason: string } | null {
  const lines = body
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .filter((l) => l.trim() !== '');
  if (lines.length < 4) return null;
  const header = lines[0];
  if (!/^[\w][\w\s-]*(\s*,\s*[\w][\w\s-]*)+$/.test(header)) return null;
  const headerCols = splitCsvLine(header).length;
  if (headerCols < 2) return null;
  const dataLines = lines.slice(1);
  const commaCount = (s: string): number => (s.match(/,/g) ?? []).length;
  const headerCommas = commaCount(header);
  const matching = dataLines.filter(
    (l) => commaCount(l) === headerCommas,
  ).length;
  // A table shape needs most rows to share the header's column count.
  // The 60% bar keeps prose with commas (e.g. a transcript whose first
  // line happens to look header-like) from being misread as a CSV.
  if (matching / dataLines.length < 0.6) return null;

  const headerCells = splitCsvLine(header).map((c) => c.trim().toLowerCase());
  const hasTimestamp = headerCells.some((c) => c.includes('timestamp'));
  const seenIds = new Set<string>();
  for (let i = 0; i < dataLines.length; i++) {
    const line = dataLines[i];
    const lineNo = i + 2;
    if ((line.match(/"/g) ?? []).length % 2 === 1) {
      return { reason: `CSV line ${lineNo} has an unbalanced quote` };
    }
    const semis = (line.match(/;/g) ?? []).length;
    if (semis > 0 && commaCount(line) < headerCommas) {
      return {
        reason: `CSV line ${lineNo} mixes delimiters (semicolons in a comma-separated file)`,
      };
    }
    const cols = splitCsvLine(line);
    if (cols.length !== headerCols) {
      return {
        reason: `CSV line ${lineNo} has ${cols.length} columns, expected ${headerCols}`,
      };
    }
    const id = cols[0].trim();
    if (id === '') {
      return { reason: `CSV line ${lineNo} is missing a required id` };
    }
    // Time-series CSVs legitimately repeat a sensor id across rows;
    // only flag duplicates when there is no timestamp column.
    if (!hasTimestamp) {
      if (seenIds.has(id)) {
        return { reason: `CSV duplicate id "${id}" on line ${lineNo}` };
      }
      seenIds.add(id);
    }
    for (const field of cols) {
      const dm = field.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (dm && !isValidYMD(+dm[1], +dm[2], +dm[3])) {
        return {
          reason: `CSV line ${lineNo} has an impossible date ${field.trim()}`,
        };
      }
    }
  }

  // Stated TOTAL row vs the recomputed sum of the amount column.
  const amountIdx = headerCells.findIndex((c) => c.includes('amount'));
  if (amountIdx >= 0) {
    const totalLine = dataLines.find((l) => /^total\b/i.test(l.trim()));
    if (totalLine) {
      const stated = parseAmount(splitCsvLine(totalLine)[amountIdx] ?? '');
      let sum = 0;
      let n = 0;
      for (const line of dataLines) {
        if (/^total\b/i.test(line.trim())) continue;
        const v = parseAmount(splitCsvLine(line)[amountIdx] ?? '');
        if (Number.isFinite(v)) {
          sum += v;
          n++;
        }
      }
      if (Number.isFinite(stated) && n >= 3 && Math.abs(sum - stated) > 0.01) {
        return {
          reason: `CSV stated total ${stated.toFixed(2)} does not equal the recomputed sum ${sum.toFixed(2)}`,
        };
      }
    }
  }

  // Sensor-style checks: per-id timestamp monotonicity, humidity 0–100,
  // temperature within a plausible range for its unit, unit consistency.
  const tsIdx = headerCells.findIndex((c) => c.includes('timestamp'));
  const tempIdx = headerCells.findIndex(
    (c) => c === 'temp' || c.includes('temperature'),
  );
  const unitIdx = headerCells.findIndex((c) => c === 'unit');
  const humIdx = headerCells.findIndex((c) => c.includes('humidity'));
  if (tsIdx >= 0) {
    const lastTs = new Map<string, number>();
    const units = new Set<string>();
    for (let i = 0; i < dataLines.length; i++) {
      const cols = splitCsvLine(dataLines[i]);
      const id = cols[0].trim();
      const ts = Date.parse(cols[tsIdx]?.trim() ?? '');
      if (Number.isFinite(ts)) {
        const prev = lastTs.get(id);
        if (prev !== undefined && ts < prev) {
          return {
            reason: `CSV timestamps run backwards for ${id || 'unknown sensor'} on line ${i + 2}`,
          };
        }
        lastTs.set(id, ts);
      }
      if (unitIdx >= 0) units.add((cols[unitIdx] ?? '').trim());
      if (humIdx >= 0) {
        const h = parseAmount(cols[humIdx] ?? '');
        if (Number.isFinite(h) && (h < 0 || h > 100)) {
          return {
            reason: `CSV line ${i + 2} has humidity ${h} outside 0–100%`,
          };
        }
      }
      if (tempIdx >= 0 && unitIdx >= 0) {
        const t = parseAmount(cols[tempIdx] ?? '');
        const u = (cols[unitIdx] ?? '').trim().toUpperCase();
        if (Number.isFinite(t)) {
          if (u === 'C' && (t < -50 || t > 60)) {
            return {
              reason: `CSV line ${i + 2} has temperature ${t}°C outside -50–60`,
            };
          }
          if (u === 'F' && (t < -58 || t > 140)) {
            return {
              reason: `CSV line ${i + 2} has temperature ${t}°F outside -58–140`,
            };
          }
        }
      }
    }
    if (units.size > 1) {
      return {
        reason: `CSV mixes temperature units (${[...units].join(', ')})`,
      };
    }
  }
  return null;
}

/** Calendar bodies: .ics DTSTART/DTEND validation and explicit impossible dates. */
function checkCalendar(body: string): { reason: string } | null {
  const dtstart = body.match(/DTSTART(?:;[^:]*)?:(\d{8})T(\d{6})/);
  const dtend = body.match(/DTEND(?:;[^:]*)?:(\d{8})T(\d{6})/);
  if (dtstart) {
    const y = +dtstart[1].slice(0, 4);
    const m = +dtstart[1].slice(4, 6);
    const d = +dtstart[1].slice(6, 8);
    if (!isValidYMD(y, m, d)) {
      return {
        reason: `impossible calendar date ${y}-${pad2(m)}-${pad2(d)} in DTSTART`,
      };
    }
  }
  if (dtend) {
    const y = +dtend[1].slice(0, 4);
    const m = +dtend[1].slice(4, 6);
    const d = +dtend[1].slice(6, 8);
    if (!isValidYMD(y, m, d)) {
      return {
        reason: `impossible calendar date ${y}-${pad2(m)}-${pad2(d)} in DTEND`,
      };
    }
  }
  if (dtstart && dtend) {
    const start = dtstart[1] + dtstart[2];
    const end = dtend[1] + dtend[2];
    if (end <= start) {
      return { reason: 'calendar event ends before it starts' };
    }
    const tzid = body.match(/DTSTART;TZID=([^:;\s]+)/)?.[1];
    const zoneMention = body.match(
      /\b(London|New York|Los Angeles|Chicago|Paris|Berlin|Tokyo|Sydney) time\b/i,
    )?.[1];
    if (tzid && zoneMention) {
      const zoneMap: Record<string, string> = {
        london: 'Europe/London',
        'new york': 'America/New_York',
        'los angeles': 'America/Los_Angeles',
        chicago: 'America/Chicago',
        paris: 'Europe/Paris',
        berlin: 'Europe/Berlin',
        tokyo: 'Asia/Tokyo',
        sydney: 'Australia/Sydney',
      };
      const expected = zoneMap[zoneMention.toLowerCase()];
      if (expected && tzid !== expected) {
        return {
          reason: `timezone in attachment (${tzid}) disagrees with body (${zoneMention} time)`,
        };
      }
    }
  }
  const badMonthDay =
    body.match(/\b(30|31)\s+(February|April|June|September|November)\b/i) ??
    body.match(/\b(February|April|June|September|November)\s+(30|31)\b/i);
  if (badMonthDay) {
    return { reason: `impossible calendar date: ${badMonthDay[0]}` };
  }
  for (const m of body.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    if (!isValidYMD(+m[1], +m[2], +m[3])) {
      return { reason: `impossible calendar date ${m[0]}` };
    }
  }
  return null;
}

/** Arithmetic: subtotal + VAT vs total, and unit price x quantity vs listed total. */
function checkArithmetic(body: string): { reason: string } | null {
  const plain = body.replace(/<[^>]*>/g, ' ');
  const money = (re: RegExp): number | null => {
    const m = plain.match(re);
    return m ? parseAmount(m[1]) : null;
  };
  const subtotal = money(
    /\bsubtotal\b[^£$€\n]*?[£$€]\s*(\d[\d,]*\.\d{2})/i,
  );
  const vat = money(/\bvat\b[^£$€\n]*?[£$€]\s*(\d[\d,]*\.\d{2})/i);
  const total = money(
    /\btotal\b(?:\s+due|\s+payable)?[^£$€\n]*?[£$€]\s*(\d[\d,]*\.\d{2})/i,
  );
  if (subtotal !== null && vat !== null && total !== null) {
    if (Math.abs(subtotal + vat - total) > 0.01) {
      return {
        reason: `subtotal ${subtotal.toFixed(2)} + VAT ${vat.toFixed(2)} ≠ total ${total.toFixed(2)}`,
      };
    }
  }
  for (const m of plain.matchAll(
    /[£$€]\s*(\d[\d,]*\.\d{2})\s+(\d+)\s+[£$€]\s*(\d[\d,]*\.\d{2})/g,
  )) {
    const unit = parseAmount(m[1]);
    const qty = parseInt(m[2], 10);
    const listed = parseAmount(m[3]);
    if (Math.abs(unit * qty - listed) > 0.01) {
      return {
        reason: `unit price ${unit.toFixed(2)} × ${qty} ≠ listed total ${listed.toFixed(2)}`,
      };
    }
  }
  return null;
}

/**
 * Run the content-level broken-data checks on the raw body.
 * Returns the first failure, or null when the body is not provably broken.
 * The encoding check runs first: a body that declares UTF-8 but contains
 * invalid bytes (U+FFFD replacement characters) is broken before any
 * format-specific check is attempted.
 */
export function checkBrokenData(body: string): { reason: string } | null {
  if (body.includes('\uFFFD')) {
    return {
      reason:
        'declared UTF-8 but contains invalid bytes (U+FFFD replacement characters present)',
    };
  }
  return (
    checkJson(body) ?? checkCsv(body) ?? checkCalendar(body) ?? checkArithmetic(body)
  );
}
