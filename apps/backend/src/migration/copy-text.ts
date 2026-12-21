import type { MigrationColumn } from './entities';

/**
 * PostgreSQL COPY text-format row codec (SPEC §4/§7.1:
 * encoding "copy-text"). One row = one line, tab-separated fields,
 * \N = NULL, backslash escapes for \\ \t \n \r. Values are formatted
 * the way Postgres COPY TO would emit them for the column types in
 * the registry, and parsed back to JS values Prisma accepts.
 *
 * Decimal/BigInt travel as strings (Prisma accepts both); DateTime
 * as ISO-8601 UTC; Json as JSON text; text[] as Postgres array
 * literal {a,"b,c"}.
 */

function escapeField(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

function unescapeField(s: string): string {
  return s.replace(/\\(.)/g, (_m, c: string) =>
    c === 't' ? '\t' : c === 'n' ? '\n' : c === 'r' ? '\r' : c,
  );
}

function encodeArray(values: unknown[]): string {
  const parts = values.map((v) => {
    if (v === null || v === undefined) return 'NULL';
    const s = String(v);
    return /[{},"\\\s]/.test(s) || s === ''
      ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
      : s;
  });
  return `{${parts.join(',')}}`;
}

function decodeArray(s: string): string[] {
  if (s === '{}') return [];
  const inner = s.slice(1, -1);
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quoted) {
      if (c === '\\') cur += inner[++i];
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

export function encodeValue(value: unknown, type: string): string {
  if (value === null || value === undefined) return '\\N';
  if (type.endsWith('[]')) {
    return escapeField(encodeArray(Array.isArray(value) ? value : []));
  }
  switch (type) {
    case 'boolean':
      return value ? 't' : 'f';
    case 'timestamp':
      return value instanceof Date
        ? value.toISOString()
        : new Date(String(value)).toISOString();
    case 'jsonb':
      return escapeField(JSON.stringify(value));
    case 'bytea':
      return `\\x${Buffer.from(value as Buffer).toString('hex')}`;
    default:
      // text, integer, bigint, numeric, double precision, enums:
      // Prisma Decimal/BigInt stringify losslessly via toString().
      return escapeField(String(value));
  }
}

export function decodeValue(raw: string, type: string): unknown {
  if (raw === '\\N') return null;
  const s = unescapeField(raw);
  if (type.endsWith('[]')) return decodeArray(s);
  switch (type) {
    case 'boolean':
      return s === 't' || s === 'true';
    case 'integer':
      return Number.parseInt(s, 10);
    case 'double precision':
      return Number.parseFloat(s);
    case 'timestamp':
      return new Date(s);
    case 'jsonb':
      return JSON.parse(s);
    case 'bytea':
      return Buffer.from(s.replace(/^\\x/, ''), 'hex');
    default:
      // text / bigint / numeric / enum stay strings; Prisma coerces
      // numeric+bigint strings losslessly.
      return s;
  }
}

export function encodeRow(
  row: Record<string, unknown>,
  columns: MigrationColumn[],
): string {
  return columns.map((c) => encodeValue(row[c.name], c.type)).join('\t');
}

export function decodeRow(
  line: string,
  columns: MigrationColumn[],
): Record<string, unknown> {
  const fields = line.split('\t');
  const row: Record<string, unknown> = {};
  columns.forEach((c, i) => {
    row[c.name] = decodeValue(fields[i] ?? '\\N', c.type);
  });
  return row;
}
