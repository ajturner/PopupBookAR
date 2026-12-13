/**
 * Parfocal links: read and write the shared URL parameters described in SPEC.md.
 *
 * One file with no dependencies, so each app can copy it in rather than depend on a
 * package. Behavior is pinned by test/vectors.json, which ports (such as NatureScope's
 * Dart one) run too. Change the two together.
 */

// ------------------------------------------------------------------ constants

/** Subject schemes. They cannot be used as source aliases. */
export const RESERVED_SCHEMES = ["inaturalist", "gbif", "wikidata", "ebird", "arcgis", "hub", "osm", "src"] as const;

/** Origins a `return` link may point to (apps.json), unless the caller passes its own list. */
export const DEFAULT_RETURN_ORIGINS = ["https://ajturner.github.io", "https://naturescope.netlify.app"];

export const LIMITS = { sources: 8, filters: 16, label: 120, length: 4000, minRadius: 10, maxRadius: 50000 } as const;

const RESERVED = new Set<string>(RESERVED_SCHEMES);
const ALIAS = /^[a-z][a-z0-9-]{0,31}$/;
const APP_ID = /^[a-z][a-z0-9-]{0,31}$/;
const ITEM_ID = /^([0-9a-f]{32})(?:\/(\d+))?$/i;
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

// ---------------------------------------------------------------------- types

export interface LatLng {
  lat: number;
  lng: number;
  alt?: number;
}

export interface Location {
  lat?: number;
  lng?: number;
  /** Meters. */
  radius?: number;
  label?: string;
  /** Meters above the ground. */
  alt?: number;
  /** A place name or address to look up. */
  q?: string;
  /** west, south, east, north */
  bbox?: [number, number, number, number];
}

export interface Orientation {
  /** Degrees clockwise from true north, 0 to 360. */
  heading?: number;
  /** Degrees from the horizon, −90 (down) to 90 (up). */
  pitch?: number;
  roll?: number;
  fov?: number;
  target?: LatLng;
}

export interface Subject {
  scheme: string;
  type: string;
  id: string;
  /** `/=` on the end: this subject only, nothing under it. */
  exact: boolean;
  /** Whether the scheme is one listed in SPEC.md. Unknown schemes are kept but apps skip them. */
  known: boolean;
}

export type SourceRef =
  | { kind: "layer"; url: string }
  | { kind: "service"; url: string }
  | { kind: "item"; id: string; layer?: number; url?: string }
  | { kind: "hub"; site: string }
  | { kind: "url"; url: string }
  | { kind: "name"; name: string };

export interface Source {
  alias: string;
  /** True when the link named the alias (`src.trees=`); false when it was assigned. */
  aliased: boolean;
  ref: SourceRef;
  /** The value as written in the link. */
  raw: string;
  hidden: boolean;
}

export type Term =
  | { kind: "eq"; value: string }
  | { kind: "like"; parts: string[] }
  | { kind: "range"; min?: string; max?: string };

export interface Pattern {
  not: boolean;
  terms: Term[];
}

export interface Filter {
  /** A source alias, or `*` for every source. */
  alias: string;
  /** A field name, or a role starting with `@`. Absent for a CQL2 filter. */
  field?: string;
  pattern?: Pattern;
  cql2?: string;
}

export interface TimeFilter {
  /** Absent: applies to every source. */
  alias?: string;
  value: string;
}

export interface ParfocalLink {
  location: Location;
  orientation: Orientation;
  subjects: Subject[];
  sources: Source[];
  filters: Filter[];
  time: TimeFilter[];
  months?: number[];
  srcmode: "add" | "only";
  from?: string;
  return?: string;
  /** Parameters this convention does not define, in order, for the app to use or ignore. */
  extra: Array<[string, string]>;
  /** What was dropped or changed while reading, in plain words. */
  warnings: string[];
}

export interface ParseOptions {
  /** Origins `return` may point to. Defaults to DEFAULT_RETURN_ORIGINS. */
  returnOrigins?: string[];
}

// ------------------------------------------------------------------- parsing

/**
 * Read a link. Accepts a full URL, a query string (with or without `?`) or URLSearchParams.
 * Shared parameters are read from the query string; any after a `?` inside the hash are
 * read too, for links already in the wild, but the query string wins.
 */
export function parse(input: string | URL | URLSearchParams, options: ParseOptions = {}): ParfocalLink {
  const link: ParfocalLink = {
    location: {},
    orientation: {},
    subjects: [],
    sources: [],
    filters: [],
    time: [],
    srcmode: "add",
    extra: [],
    warnings: [],
  };
  const warn = (message: string) => link.warnings.push(message);

  if (typeof input === "string" && input.length > LIMITS.length) {
    warn(`The link is longer than ${LIMITS.length} characters.`);
  }
  const entries = readEntries(input);

  const pending: Array<{ alias?: string; raw: string }> = [];
  const off: string[] = [];

  for (const [key, rawValue] of entries) {
    const value = rawValue.trim();
    const lower = key.toLowerCase();
    switch (lower) {
      case "lat":
      case "latitude":
        link.location.lat = inRange(value, -90, 90, "lat", warn);
        continue;
      case "lng":
      case "lon":
      case "long":
      case "longitude":
        link.location.lng = inRange(value, -180, 180, "lng", warn);
        continue;
      case "radius": {
        const r = number(value, "radius", warn);
        if (r !== undefined) {
          const clamped = Math.min(LIMITS.maxRadius, Math.max(LIMITS.minRadius, r));
          if (clamped !== r) warn(`radius ${r} was clamped to ${clamped}.`);
          link.location.radius = clamped;
        }
        continue;
      }
      case "label":
        if (value) link.location.label = truncate(value, warn);
        continue;
      case "alt":
        link.location.alt = number(value, "alt", warn);
        continue;
      case "q":
      case "place":
      case "address":
        if (value) link.location.q = truncate(value, warn);
        continue;
      case "bbox":
        link.location.bbox = bbox(value, warn);
        continue;
      case "heading": {
        const h = number(value, "heading", warn);
        if (h !== undefined) link.orientation.heading = ((h % 360) + 360) % 360;
        continue;
      }
      case "pitch":
        link.orientation.pitch = clampTo(value, -90, 90, "pitch", warn);
        continue;
      case "roll": {
        const r = number(value, "roll", warn);
        if (r !== undefined) link.orientation.roll = ((((r + 180) % 360) + 360) % 360) - 180;
        continue;
      }
      case "fov":
        link.orientation.fov = inRange(value, 1, 180, "fov", warn);
        continue;
      case "target":
        link.orientation.target = point(value, warn);
        continue;
      case "subject": {
        const subject = parseSubject(value);
        if (subject) link.subjects.push(subject);
        else warn(`subject "${value}" is not <scheme>/<type>/<id>.`);
        continue;
      }
      case "src":
      case "catalog":
        if (value) pending.push({ raw: value });
        continue;
      case "off":
        off.push(...value.split(",").map((a) => a.trim()).filter(Boolean));
        continue;
      case "srcmode":
        link.srcmode = value === "only" ? "only" : "add";
        continue;
      case "time":
        if (value) link.time.push({ value });
        continue;
      case "month":
        link.months = months(value, warn);
        continue;
      case "from":
        if (APP_ID.test(value)) link.from = value;
        else warn(`from "${value}" is not an app id.`);
        continue;
      case "return":
        link.return = checkReturn(value, options.returnOrigins ?? DEFAULT_RETURN_ORIGINS, warn);
        continue;
    }
    if (lower.startsWith("src.")) {
      if (value) pending.push({ alias: key.slice(4), raw: value });
      continue;
    }
    if (lower.startsWith("time.")) {
      if (value) link.time.push({ alias: key.slice(5), value });
      continue;
    }
    if (lower.startsWith("filter.")) {
      const filter = parseFilterEntry(key.slice(7), rawValue, warn);
      if (filter) link.filters.push(filter);
      continue;
    }
    link.extra.push([key, rawValue]);
  }

  link.sources = resolveSources(pending, warn);
  for (const alias of off) {
    const source = link.sources.find((s) => s.alias === alias);
    if (source) source.hidden = true;
  }

  if (link.filters.length > LIMITS.filters) {
    warn(`Only the first ${LIMITS.filters} filters were kept.`);
    link.filters = link.filters.slice(0, LIMITS.filters);
  }
  const aliases = new Set(link.sources.map((s) => s.alias));
  for (const f of link.filters) {
    if (f.alias !== "*" && !aliases.has(f.alias)) warn(`filter.${f.alias} names no source in this link.`);
  }
  return link;
}

function readEntries(input: string | URL | URLSearchParams): Array<[string, string]> {
  if (input instanceof URLSearchParams) return [...input];
  let search = "";
  let hash = "";
  if (input instanceof URL) {
    search = input.search;
    hash = input.hash;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      search = url.search;
      hash = url.hash;
    } catch {
      return [];
    }
  } else {
    const at = input.indexOf("#");
    search = at >= 0 ? input.slice(0, at) : input;
    hash = at >= 0 ? input.slice(at) : "";
  }
  const primary = [...new URLSearchParams(search)];
  const q = hash.indexOf("?");
  if (q < 0) return primary;
  const present = new Set(primary.map(([k]) => k.toLowerCase()));
  const fromHash = [...new URLSearchParams(hash.slice(q + 1))].filter(([k]) => !present.has(k.toLowerCase()));
  return [...primary, ...fromHash];
}

function number(value: string, name: string, warn: (m: string) => void): number | undefined {
  if (value === "") return undefined;
  const n = Number(value);
  if (Number.isFinite(n)) return n;
  warn(`${name} "${value}" is not a number.`);
  return undefined;
}

function inRange(value: string, min: number, max: number, name: string, warn: (m: string) => void): number | undefined {
  const n = number(value, name, warn);
  if (n === undefined) return undefined;
  if (n < min || n > max) {
    warn(`${name} ${n} is outside ${min} to ${max} and was dropped.`);
    return undefined;
  }
  return n;
}

function clampTo(value: string, min: number, max: number, name: string, warn: (m: string) => void): number | undefined {
  const n = number(value, name, warn);
  if (n === undefined) return undefined;
  const clamped = Math.min(max, Math.max(min, n));
  if (clamped !== n) warn(`${name} ${n} was clamped to ${clamped}.`);
  return clamped;
}

function truncate(value: string, warn: (m: string) => void): string {
  const chars = [...value];
  if (chars.length <= LIMITS.label) return value;
  warn(`Text longer than ${LIMITS.label} characters was shortened.`);
  return chars.slice(0, LIMITS.label).join("");
}

function point(value: string, warn: (m: string) => void): LatLng | undefined {
  const parts = value.split(",").map((p) => Number(p.trim()));
  if ((parts.length === 2 || parts.length === 3) && parts.every(Number.isFinite)) {
    const [lat = NaN, lng = NaN, alt] = parts;
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return alt === undefined ? { lat, lng } : { lat, lng, alt };
  }
  warn(`target "${value}" is not lat,lng or lat,lng,alt.`);
  return undefined;
}

function bbox(value: string, warn: (m: string) => void): [number, number, number, number] | undefined {
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length === 4 && parts.every(Number.isFinite)) {
    const [w = NaN, s = NaN, e = NaN, n = NaN] = parts;
    if (Math.abs(w) <= 180 && Math.abs(e) <= 180 && Math.abs(s) <= 90 && Math.abs(n) <= 90 && s <= n) {
      return [w, s, e, n];
    }
  }
  warn(`bbox "${value}" is not west,south,east,north.`);
  return undefined;
}

function months(value: string, warn: (m: string) => void): number[] | undefined {
  const out: number[] = [];
  for (const token of value.split(",").map((t) => t.trim()).filter(Boolean)) {
    const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(token);
    const a = m ? Number(m[1]) : NaN;
    const b = m?.[2] !== undefined ? Number(m[2]) : a;
    if (!(a >= 1 && a <= 12 && b >= 1 && b <= 12)) {
      warn(`month "${token}" is not a month or range of months.`);
      continue;
    }
    for (let i = a; ; i = (i % 12) + 1) {
      if (!out.includes(i)) out.push(i);
      if (i === b) break;
    }
  }
  return out.length ? out : undefined;
}

function checkReturn(value: string, origins: string[], warn: (m: string) => void): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    warn(`return is not a URL.`);
    return undefined;
  }
  if (url.protocol !== "https:" || !origins.includes(url.origin)) {
    warn(`return to ${url.origin} is not an app origin and was dropped.`);
    return undefined;
  }
  return value;
}

/** Read `<scheme>/<type>/<id>`, with an optional `/=` on the end for an exact match. */
export function parseSubject(value: string): Subject | undefined {
  const parts = value.split("/");
  let exact = false;
  if (parts.length >= 4 && parts[parts.length - 1] === "=") {
    exact = true;
    parts.pop();
  }
  if (parts.length < 3 || parts.some((p) => p === "")) return undefined;
  const scheme = (parts[0] ?? "").toLowerCase();
  return { scheme, type: parts[1] ?? "", id: parts.slice(2).join("/"), exact, known: RESERVED.has(scheme) };
}

export function formatSubject(subject: Subject | string): string {
  if (typeof subject === "string") return subject;
  return `${subject.scheme}/${subject.type}/${subject.id}${subject.exact ? "/=" : ""}`;
}

// -------------------------------------------------------------------- sources

/** Work out what a `src` value refers to, from its form (SPEC.md, "How a value is read"). */
export function classifySource(raw: string): SourceRef | undefined {
  const prefix = /^(item|url|hub|name):(.*)$/i.exec(raw);
  if (prefix) {
    const [, kind = "", rest = ""] = prefix;
    switch (kind.toLowerCase()) {
      case "item": {
        const m = ITEM_ID.exec(rest);
        return m ? item(m) : undefined;
      }
      case "url":
        return /^https:\/\//i.test(rest) ? { kind: "url", url: rest } : undefined;
      case "hub":
        return DOMAIN.test(rest) || /^https:\/\//i.test(rest) ? { kind: "hub", site: rest } : undefined;
      case "name":
        return rest ? { kind: "name", name: rest } : undefined;
    }
  }
  if (/^https:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return undefined;
    }
    if (/\/(FeatureServer|MapServer)\/\d+\/?$/i.test(url.pathname)) return { kind: "layer", url: raw };
    if (/\/(FeatureServer|MapServer)\/?$/i.test(url.pathname)) return { kind: "service", url: raw };
    const id = url.searchParams.get("id");
    if (/\/home\/item\.html$/i.test(url.pathname) && id && /^[0-9a-f]{32}$/i.test(id)) {
      const onArcGISOnline = /(^|\.)arcgis\.com$/i.test(url.hostname);
      return onArcGISOnline ? { kind: "item", id: id.toLowerCase() } : { kind: "item", id: id.toLowerCase(), url: raw };
    }
    return { kind: "url", url: raw };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return undefined; // http: and other schemes are not followed
  const m = ITEM_ID.exec(raw);
  if (m) return item(m);
  if (DOMAIN.test(raw)) return { kind: "hub", site: raw.toLowerCase() };
  if (/^[a-z0-9][a-z0-9-]*$/i.test(raw)) return { kind: "name", name: raw.toLowerCase() };
  return undefined;
}

function item(m: RegExpExecArray): SourceRef {
  const id = (m[1] ?? "").toLowerCase();
  return m[2] === undefined ? { kind: "item", id } : { kind: "item", id, layer: Number(m[2]) };
}

function resolveSources(pending: Array<{ alias?: string; raw: string }>, warn: (m: string) => void): Source[] {
  const sources: Source[] = [];
  const taken = new Set<string>();
  // Named aliases first, so an assigned one never takes a name the link uses explicitly.
  for (const p of pending) if (p.alias) taken.add(p.alias);
  let overLimit = false;
  pending.forEach((p, index) => {
    if (sources.length >= LIMITS.sources) {
      if (!overLimit) warn(`Only the first ${LIMITS.sources} sources were kept.`);
      overLimit = true;
      return;
    }
    const ref = classifySource(p.raw);
    if (!ref) {
      warn(`src "${p.raw}" is not a name, https URL, item id or Hub site.`);
      return;
    }
    let alias = p.alias;
    if (alias !== undefined) {
      if (!ALIAS.test(alias) || RESERVED.has(alias)) {
        warn(`"${alias}" cannot be a source alias.`);
        return;
      }
      if (sources.some((s) => s.alias === alias)) {
        warn(`Source alias "${alias}" is used twice; the first was kept.`);
        return;
      }
    } else {
      const wanted = ref.kind === "name" ? ref.name : undefined;
      alias = wanted && ALIAS.test(wanted) && !RESERVED.has(wanted) && !taken.has(wanted) ? wanted : `s${index + 1}`;
      while (taken.has(alias)) alias = `${alias}-${index + 1}`;
    }
    taken.add(alias);
    sources.push({ alias, aliased: p.alias !== undefined, ref, raw: p.raw, hidden: false });
  });
  return sources;
}

export function formatSource(ref: SourceRef): string {
  switch (ref.kind) {
    case "layer":
    case "service":
    case "url":
      return ref.url;
    case "item":
      return ref.url ?? (ref.layer === undefined ? ref.id : `${ref.id}/${ref.layer}`);
    case "hub":
      return ref.site;
    case "name":
      return ref.name;
  }
}

// -------------------------------------------------------------------- filters

function parseFilterEntry(rest: string, value: string, warn: (m: string) => void): Filter | undefined {
  const dot = rest.indexOf(".");
  const alias = dot < 0 ? rest : rest.slice(0, dot);
  const field = dot < 0 ? undefined : rest.slice(dot + 1);
  if (alias !== "*" && !ALIAS.test(alias)) {
    warn(`filter.${rest}: "${alias}" is not a source alias.`);
    return undefined;
  }
  if (field === undefined) {
    return value.trim() ? { alias, cql2: value.trim() } : undefined;
  }
  if (!field) {
    warn(`filter.${rest} has no field.`);
    return undefined;
  }
  return { alias, field, pattern: parsePattern(value) };
}

const STAR = Symbol("star");
const RANGE = Symbol("range");
type Token = string | typeof STAR | typeof RANGE;

/** Read a filter pattern: `a|b`, `!a`, `Quercus*`, `30..200`, with `\` taking a character literally. */
export function parsePattern(value: string): Pattern {
  let i = 0;
  let not = false;
  if (value.startsWith("!")) {
    not = true;
    i = 1;
  }
  const terms: Term[] = [];
  let tokens: Token[] = [];
  let text = "";
  let sawRange = false;
  const flush = () => {
    if (text) tokens.push(text);
    text = "";
  };
  const endTerm = () => {
    flush();
    terms.push(toTerm(tokens));
    tokens = [];
    sawRange = false;
  };
  for (; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\") {
      text += i + 1 < value.length ? value[++i] : "\\";
    } else if (ch === "|") {
      endTerm();
    } else if (ch === "*") {
      flush();
      tokens.push(STAR);
    } else if (ch === "." && value[i + 1] === "." && !sawRange) {
      flush();
      tokens.push(RANGE);
      sawRange = true;
      i++;
    } else {
      text += ch;
    }
  }
  endTerm();
  return { not, terms };
}

function toTerm(tokens: Token[]): Term {
  const at = tokens.indexOf(RANGE);
  const literal = (ts: Token[]) => ts.map((t) => (t === STAR ? "*" : t === RANGE ? ".." : t)).join("");
  if (at >= 0) {
    const min = literal(tokens.slice(0, at)).trim();
    const max = literal(tokens.slice(at + 1)).trim();
    const term: Term = { kind: "range" };
    if (min) term.min = min;
    if (max) term.max = max;
    return term;
  }
  if (tokens.includes(STAR)) {
    const parts = [""];
    for (const t of tokens) {
      if (t === STAR) parts.push("");
      else parts[parts.length - 1] += t as string;
    }
    return { kind: "like", parts };
  }
  return { kind: "eq", value: literal(tokens) };
}

/** Write a pattern back as text. The inverse of parsePattern. */
export function formatPattern(pattern: Pattern | string): string {
  if (typeof pattern === "string") return pattern;
  const esc = (s: string) => s.replace(/[\\|*!]/g, "\\$&").replace(/\.(?=\.)/g, "\\.");
  const term = (t: Term) => {
    switch (t.kind) {
      case "eq":
        return esc(t.value);
      case "like":
        return t.parts.map(esc).join("*");
      case "range":
        return `${esc(t.min ?? "")}..${esc(t.max ?? "")}`;
    }
  };
  return (pattern.not ? "!" : "") + pattern.terms.map(term).join("|");
}

/** Whether a value matches a pattern: text case-insensitively, numbers and ISO dates by order. */
export function matches(pattern: Pattern | string, value: unknown): boolean {
  const p = typeof pattern === "string" ? parsePattern(pattern) : pattern;
  const any = value !== null && value !== undefined && p.terms.some((t) => termMatches(t, value));
  return p.not ? !any : any;
}

function termMatches(term: Term, value: unknown): boolean {
  const text = value instanceof Date ? value.toISOString() : String(value);
  switch (term.kind) {
    case "eq": {
      const a = numeric(text);
      const b = numeric(term.value);
      if (a !== undefined && b !== undefined) return a === b;
      return text.toLowerCase() === term.value.toLowerCase();
    }
    case "like": {
      const source = term.parts.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
      return new RegExp(`^${source}$`, "is").test(text);
    }
    case "range":
      return (term.min === undefined || compare(text, term.min) >= 0) && (term.max === undefined || compare(text, term.max) <= 0);
  }
}

function numeric(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function compare(a: string, b: string): number {
  const x = numeric(a);
  const y = numeric(b);
  if (x !== undefined && y !== undefined) return x - y;
  // ISO dates compare as text once both are cut to the shorter of the two
  const n = Math.min(a.length, b.length);
  const s = a.slice(0, n);
  const t = b.slice(0, n);
  return s < t ? -1 : s > t ? 1 : 0;
}

export interface SqlOptions {
  /** Whether the field holds numbers. Inferred from the pattern when absent. */
  numeric?: boolean;
}

/**
 * An ArcGIS SQL where clause for a pattern on one field. Text compares case-insensitively.
 * `!` excludes rows where the field is null as well, as SQL's NOT does.
 */
export function toArcGISWhere(field: string, pattern: Pattern | string, options: SqlOptions = {}): string {
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(field)) throw new Error(`"${field}" is not a field name.`);
  const p = typeof pattern === "string" ? parsePattern(pattern) : pattern;
  const isNumeric =
    options.numeric ??
    p.terms.every((t) => (t.kind === "eq" ? numeric(t.value) !== undefined : t.kind === "range" && [t.min, t.max].every((v) => v === undefined || numeric(v) !== undefined)));
  const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const bound = (v: string) => {
    if (isNumeric && numeric(v) !== undefined) return String(numeric(v));
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return `DATE ${quote(v)}`;
    if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(v)) return `TIMESTAMP ${quote(v.replace("T", " ").replace(/Z$/, ""))}`;
    return quote(v);
  };
  const clause = (t: Term): string => {
    switch (t.kind) {
      case "eq":
        return isNumeric && numeric(t.value) !== undefined ? `${field} = ${numeric(t.value)}` : `UPPER(${field}) = ${quote(t.value.toUpperCase())}`;
      case "like": {
        const needsEscape = t.parts.some((s) => /[%_\\]/.test(s));
        const body = t.parts.map((s) => s.toUpperCase().replace(/[\\%_]/g, "\\$&")).join("%");
        return `UPPER(${field}) LIKE ${quote(body)}${needsEscape ? " ESCAPE '\\'" : ""}`;
      }
      case "range": {
        const parts: string[] = [];
        if (t.min !== undefined) parts.push(`${field} >= ${bound(t.min)}`);
        if (t.max !== undefined) parts.push(`${field} <= ${bound(t.max)}`);
        return parts.length > 1 ? `(${parts.join(" AND ")})` : (parts[0] ?? "1=1");
      }
    }
  };
  const clauses = p.terms.map(clause);
  const body = clauses.length > 1 ? `(${clauses.join(" OR ")})` : (clauses[0] ?? "1=1");
  return p.not ? `NOT (${body})` : body;
}

// ------------------------------------------------------------------- building

/** What `build` accepts: a parsed link, or the parts of one, with plain strings allowed. */
export interface LinkInput {
  location?: Location;
  orientation?: Orientation;
  subjects?: Array<Subject | string>;
  sources?: Array<{ alias?: string; aliased?: boolean; ref?: SourceRef; raw?: string; hidden?: boolean } | string>;
  filters?: Array<{ alias: string; field?: string; pattern?: Pattern | string; cql2?: string }>;
  time?: TimeFilter[];
  months?: number[];
  srcmode?: "add" | "only";
  from?: string;
  return?: string;
  extra?: Array<[string, string]>;
}

/** Write a link's query string, without the `?`, in the canonical order. */
export function build(link: LinkInput): string {
  const out: Array<[string, string]> = [];
  const add = (k: string, v: string | number | undefined) => {
    if (v !== undefined && v !== "") out.push([k, String(v)]);
  };
  const loc = link.location ?? {};
  add("lat", round(loc.lat, 6));
  add("lng", round(loc.lng, 6));
  add("radius", round(loc.radius, 1));
  add("label", loc.label);
  add("alt", round(loc.alt, 2));
  add("q", loc.q);
  if (loc.bbox) add("bbox", loc.bbox.map((n) => round(n, 6)).join(","));

  const o = link.orientation ?? {};
  add("heading", round(o.heading, 2));
  add("pitch", round(o.pitch, 2));
  add("roll", round(o.roll, 2));
  add("fov", round(o.fov, 2));
  if (o.target) add("target", [o.target.lat, o.target.lng, o.target.alt].filter((n) => n !== undefined).map((n) => round(n, 6)).join(","));

  for (const s of link.subjects ?? []) add("subject", formatSubject(s));

  const hidden: string[] = [];
  for (const s of link.sources ?? []) {
    if (typeof s === "string") {
      add("src", s);
      continue;
    }
    const value = s.raw ?? (s.ref ? formatSource(s.ref) : undefined);
    const named = s.aliased ?? s.alias !== undefined;
    add(named && s.alias ? `src.${s.alias}` : "src", value);
    if (s.hidden && s.alias) hidden.push(s.alias);
  }
  if (hidden.length) add("off", hidden.join(","));
  if (link.srcmode === "only") add("srcmode", "only");

  for (const f of link.filters ?? []) {
    if (f.field !== undefined && f.pattern !== undefined) add(`filter.${f.alias}.${f.field}`, formatPattern(f.pattern));
    else if (f.cql2) add(`filter.${f.alias}`, f.cql2);
  }
  for (const t of link.time ?? []) add(t.alias ? `time.${t.alias}` : "time", t.value);
  if (link.months?.length) add("month", link.months.join(","));
  add("from", link.from);
  add("return", link.return);
  for (const [k, v] of link.extra ?? []) out.push([k, v]);
  return out.map(([k, v]) => `${encode(k)}=${encode(v)}`).join("&");
}

/** Put a link's parameters on an app's address, before any `#` route. */
export function toUrl(base: string, link: LinkInput): string {
  const url = new URL(base);
  const query = build(link);
  url.search = "";
  const hash = url.hash;
  url.hash = "";
  return `${url.toString()}${query ? `?${query}` : ""}${hash}`;
}

function round(n: number | undefined, places: number): number | undefined {
  if (n === undefined || !Number.isFinite(n)) return undefined;
  return Number(n.toFixed(places));
}

/** Percent-encoding that leaves / : , @ * | readable, as URLSearchParams reads them back unchanged. */
function encode(s: string): string {
  return encodeURIComponent(s)
    .replace(/%20/g, "+")
    .replace(/%(2F|3A|2C|40|7C)/gi, (m) => decodeURIComponent(m));
}
