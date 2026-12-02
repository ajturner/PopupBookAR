/**
 * The Hub sites a person looks in: the ones they have switched on, and the
 * ones they have starred as favourites. Kept on the device for now; signing
 * in to ArcGIS could later supply the same lists from an account.
 */
import type { LatLon } from "../shared/geo";
import { HUB_WIDE, siteCovers, type HubSite } from "./hub";
import { load, save } from "./store";

const FAVORITES_KEY = "lens.favorites";
const SELECTED_KEY = "lens.sources";

export class SourceBook {
  private favorites: HubSite[] = load(FAVORITES_KEY, []);
  private selected: HubSite[] = load(SELECTED_KEY, []);

  listFavorites(): HubSite[] {
    return [...this.favorites];
  }

  listSelected(): HubSite[] {
    return [...this.selected];
  }

  isFavorite(url: string): boolean {
    return this.favorites.some((site) => site.url === url);
  }

  isSelected(url: string): boolean {
    return this.selected.some((site) => site.url === url);
  }

  /** Starring a site also switches it on: a favourite is somewhere you want to look. */
  setFavorite(site: HubSite, favorite: boolean): void {
    this.favorites = this.favorites.filter((s) => s.url !== site.url);
    if (favorite) {
      this.favorites.push(site);
      this.setSelected(site, true);
    }
    save(FAVORITES_KEY, this.favorites);
  }

  setSelected(site: HubSite, selected: boolean): void {
    this.selected = this.selected.filter((s) => s.url !== site.url);
    if (selected) this.selected.push(site);
    save(SELECTED_KEY, this.selected);
  }
}

export interface EffectiveSources {
  sources: HubSite[];
  /** True when nothing chosen applies here and the lens picked a source itself. */
  automatic: boolean;
}

/**
 * Which catalogs to search at a location. Chosen sources that don't cover the
 * place are skipped; if none are left (first use, or travelling somewhere
 * new), fall back to the most-used site here, then to all of ArcGIS Hub.
 */
export function effectiveSources(selected: HubSite[], near: HubSite[], here: LatLon): EffectiveSources {
  const applicable = selected.filter((site) => siteCovers(site, here) || !site.bounds);
  if (applicable.length > 0) return { sources: applicable, automatic: false };
  return { sources: [near[0] ?? HUB_WIDE], automatic: true };
}

export function describeSources({ sources, automatic }: EffectiveSources): string {
  const [first, ...rest] = sources;
  const names = rest.length === 0 ? first.title : `${first.title} and ${rest.length} more`;
  return automatic && first.url !== HUB_WIDE.url ? `From ${names}, the most-used Hub site here` : `From ${names}`;
}
