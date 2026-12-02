/**
 * The park-design deck. Everything about the game is data in this file:
 * what each card costs, what it contributes, and how cards affect their
 * neighbours. Change the deck here and the tracker, rules, models and
 * printable cards all follow.
 */

export type Indicator = "play" | "nature" | "comfort" | "access" | "community";

export const INDICATORS: Array<{ id: Indicator; label: string }> = [
  { id: "play", label: "Play" },
  { id: "nature", label: "Nature" },
  { id: "comfort", label: "Comfort" },
  { id: "access", label: "Access" },
  { id: "community", label: "Community" },
];

/** Each indicator counts toward the score up to this many points. */
export const INDICATOR_TARGET = 8;

/** Default budget for a neighbourhood park, in dollars. */
export const DEFAULT_BUDGET = 500_000;

/** Cards whose centres are within this distance (metres on the table) are neighbours. */
export const NEIGHBOUR_DISTANCE = 0.12;

/** Printed card size and the marker on it, in metres. */
export const CARD_WIDTH = 0.063;
export const CARD_HEIGHT = 0.088;
export const MARKER_SIZE = CARD_WIDTH * 0.7;

/** Marker reserved for the site card, which anchors the design on the table. */
export const SITE_MARKER_ID = 0;

export type CardTypeId =
  | "trees"
  | "playground"
  | "benches"
  | "pond"
  | "garden"
  | "court"
  | "path"
  | "shelter"
  | "dogpark"
  | "lights";

export interface CardType {
  id: CardTypeId;
  title: string;
  /** What the card represents, printed on its face. */
  description: string;
  cost: number;
  effects: Partial<Record<Indicator, number>>;
  color: string;
  /** How many of this card are in a printed deck. */
  copies: number;
}

export const CARD_TYPES: CardType[] = [
  { id: "trees", title: "Shade trees", description: "A grove of canopy trees", cost: 20_000, effects: { nature: 3, comfort: 1 }, color: "#2f9e44", copies: 4 },
  { id: "playground", title: "Playground", description: "Swings, slide and climbing", cost: 120_000, effects: { play: 4, community: 1 }, color: "#f08c00", copies: 2 },
  { id: "benches", title: "Benches", description: "Places to sit and rest", cost: 10_000, effects: { comfort: 2 }, color: "#8d6e53", copies: 3 },
  { id: "pond", title: "Pond", description: "Open water and wetland edge", cost: 90_000, effects: { nature: 3, comfort: 1 }, color: "#1c7ed6", copies: 1 },
  { id: "garden", title: "Community garden", description: "Raised beds for neighbours", cost: 40_000, effects: { nature: 2, community: 2 }, color: "#74b816", copies: 2 },
  { id: "court", title: "Sports court", description: "Basketball and futsal", cost: 100_000, effects: { play: 3, community: 1 }, color: "#e8590c", copies: 2 },
  { id: "path", title: "Walking path", description: "Accessible paved loop", cost: 30_000, effects: { access: 3 }, color: "#868e96", copies: 3 },
  { id: "shelter", title: "Picnic shelter", description: "Covered tables for gatherings", cost: 60_000, effects: { comfort: 2, community: 3 }, color: "#c2255c", copies: 2 },
  { id: "dogpark", title: "Dog park", description: "Fenced off-leash area", cost: 50_000, effects: { play: 1, community: 2 }, color: "#7048e8", copies: 1 },
  { id: "lights", title: "Lighting", description: "Path and area lights", cost: 25_000, effects: { access: 2 }, color: "#fab005", copies: 2 },
];

export interface NeighbourRule {
  between: [CardTypeId, CardTypeId];
  effects: Partial<Record<Indicator, number>>;
  /** Shown to players so the score is never a mystery. */
  reason: string;
}

export const NEIGHBOUR_RULES: NeighbourRule[] = [
  { between: ["trees", "benches"], effects: { comfort: 2 }, reason: "Shaded seating" },
  { between: ["trees", "playground"], effects: { comfort: 1 }, reason: "Shade over the play area" },
  { between: ["benches", "playground"], effects: { community: 1 }, reason: "Caregivers can sit and watch" },
  { between: ["lights", "path"], effects: { access: 2 }, reason: "A lit path is usable after dark" },
  { between: ["lights", "court"], effects: { play: 1 }, reason: "Evening games" },
  { between: ["shelter", "garden"], effects: { community: 1 }, reason: "A place to share the harvest" },
  { between: ["shelter", "pond"], effects: { comfort: 1 }, reason: "Picnics with a view" },
  { between: ["path", "playground"], effects: { access: 1 }, reason: "Step-free route to play" },
  { between: ["pond", "playground"], effects: { play: -2 }, reason: "Open water beside small children" },
  { between: ["dogpark", "playground"], effects: { comfort: -2 }, reason: "Dogs right next to the play area" },
  { between: ["dogpark", "garden"], effects: { nature: -1 }, reason: "Dogs and vegetable beds don't mix" },
  { between: ["court", "garden"], effects: { comfort: -1 }, reason: "Stray balls in the garden" },
];

const COPIES_PER_TYPE = 10;

/** Marker ids 10–19 are shade trees, 20–29 playgrounds, and so on. */
export function markerIdFor(type: CardTypeId, copy: number): number {
  return (CARD_TYPES.findIndex((t) => t.id === type) + 1) * COPIES_PER_TYPE + copy;
}

export function cardTypeForMarker(markerId: number): CardType | null {
  return CARD_TYPES[Math.floor(markerId / COPIES_PER_TYPE) - 1] ?? null;
}

export interface DeckCard {
  markerId: number;
  /** Null for the site card. */
  type: CardType | null;
}

/** Every card in a printed deck: the site card, then each type's copies. */
export function fullDeck(): DeckCard[] {
  const cards: DeckCard[] = [{ markerId: SITE_MARKER_ID, type: null }];
  for (const type of CARD_TYPES) {
    for (let copy = 0; copy < type.copies; copy++) cards.push({ markerId: markerIdFor(type.id, copy), type });
  }
  return cards;
}

export function formatCost(dollars: number): string {
  return dollars >= 1000 ? `$${Math.round(dollars / 1000)}k` : `$${dollars}`;
}
