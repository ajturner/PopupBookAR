/** Scores a park design from the cards on the table. Pure and UI-free. */
import {
  CARD_TYPES,
  DEFAULT_BUDGET,
  INDICATORS,
  INDICATOR_TARGET,
  NEIGHBOUR_DISTANCE,
  NEIGHBOUR_RULES,
  type CardTypeId,
  type Indicator,
} from "./deck";

export interface Placement {
  markerId: number;
  type: CardTypeId;
  /** Position on the table in metres. Any consistent frame works: only distances matter. */
  x: number;
  z: number;
}

export interface Note {
  reason: string;
  effects: Partial<Record<Indicator, number>>;
  /** True when every effect is a penalty. */
  negative: boolean;
}

export interface Evaluation {
  spent: number;
  budget: number;
  overBudget: boolean;
  indicators: Record<Indicator, number>;
  notes: Note[];
  /** 0–100: how fully the design meets every indicator's target. */
  score: number;
}

const typeById = new Map(CARD_TYPES.map((type) => [type.id, type]));

export function evaluate(placements: Placement[], budget = DEFAULT_BUDGET): Evaluation {
  const indicators = Object.fromEntries(INDICATORS.map((i) => [i.id, 0])) as Record<Indicator, number>;
  const add = (effects: Partial<Record<Indicator, number>>) => {
    for (const [indicator, amount] of Object.entries(effects)) indicators[indicator as Indicator] += amount ?? 0;
  };

  let spent = 0;
  for (const placement of placements) {
    const type = typeById.get(placement.type);
    if (!type) continue;
    spent += type.cost;
    add(type.effects);
  }

  // Each pair of neighbouring cards triggers a rule at most once.
  const notes: Note[] = [];
  for (let a = 0; a < placements.length; a++) {
    for (let b = a + 1; b < placements.length; b++) {
      const first = placements[a];
      const second = placements[b];
      if (Math.hypot(first.x - second.x, first.z - second.z) > NEIGHBOUR_DISTANCE) continue;
      for (const rule of NEIGHBOUR_RULES) {
        const [p, q] = rule.between;
        if ((first.type === p && second.type === q) || (first.type === q && second.type === p)) {
          add(rule.effects);
          notes.push({
            reason: rule.reason,
            effects: rule.effects,
            negative: Object.values(rule.effects).every((v) => (v ?? 0) < 0),
          });
        }
      }
    }
  }

  for (const indicator of INDICATORS) indicators[indicator.id] = Math.max(0, indicators[indicator.id]);

  const met = INDICATORS.reduce((sum, i) => sum + Math.min(indicators[i.id], INDICATOR_TARGET) / INDICATOR_TARGET, 0);
  return {
    spent,
    budget,
    overBudget: spent > budget,
    indicators,
    notes,
    score: Math.round((met / INDICATORS.length) * 100),
  };
}
