/**
 * iNaturalist taxa: living things are keyed on iNaturalist taxon ids across the
 * Parfocal apps. Tree inventories hold scientific names, so the lens looks names
 * up once and remembers the answer.
 */
import type { Taxon } from "./link";
import { load, save } from "./store";

const API = "https://api.inaturalist.org/v1/taxa";
const CACHE_KEY = "lens.taxa";

type Cache = { byId: Record<string, Taxon>; byName: Record<string, string | null> };
const cache: Cache = load<Cache>(CACHE_KEY, { byId: {}, byName: {} });

interface ApiTaxon {
  id: number;
  name: string;
  rank: string;
  preferred_common_name?: string;
  is_active?: boolean;
}

function toTaxon(t: ApiTaxon): Taxon {
  return { id: String(t.id), name: t.name, rank: t.rank, commonName: t.preferred_common_name };
}

/** Taxa by id; ids iNaturalist doesn't know map to null. */
export async function taxaById(ids: string[]): Promise<Map<string, Taxon | null>> {
  const out = new Map<string, Taxon | null>();
  const missing = ids.filter((id) => {
    if (cache.byId[id]) out.set(id, cache.byId[id]);
    return !cache.byId[id];
  });
  if (missing.length) {
    try {
      const response = await fetch(`${API}/${missing.join(",")}`);
      if (!response.ok) throw new Error(`iNaturalist answered ${response.status}`);
      const { results } = (await response.json()) as { results: ApiTaxon[] };
      for (const t of results) cache.byId[String(t.id)] = toTaxon(t);
      save(CACHE_KEY, cache);
    } catch (error) {
      console.warn("Could not look up taxa", error);
    }
    for (const id of missing) out.set(id, cache.byId[id] ?? null);
  }
  return out;
}

/** The taxon with exactly this scientific name, or null when iNaturalist has none. */
export async function taxonByName(name: string): Promise<Taxon | null> {
  const key = name.toLowerCase();
  if (key in cache.byName) {
    const id = cache.byName[key];
    return id ? (cache.byId[id] ?? null) : null;
  }
  try {
    const response = await fetch(`${API}?q=${encodeURIComponent(name)}&per_page=10`);
    if (!response.ok) throw new Error(`iNaturalist answered ${response.status}`);
    const { results } = (await response.json()) as { results: ApiTaxon[] };
    const match = results.find((t) => t.name.toLowerCase() === key && t.is_active !== false) ?? null;
    if (match) cache.byId[String(match.id)] = toTaxon(match);
    cache.byName[key] = match ? String(match.id) : null;
    save(CACHE_KEY, cache);
    return match ? toTaxon(match) : null;
  } catch (error) {
    // Not remembered: a failed request is worth trying again later.
    console.warn("Could not look up a taxon", error);
    return null;
  }
}
