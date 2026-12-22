import { splitFoodItems } from "./food-items";

type Feedback = {
  id: string; authorPictureUrl: string | null;
  authorId: string | null; authorName: string | null; comment: string;
  score: number | null; selectedFoods: string[] | null; updatedAt: string;
};
type Meal = { id: string; diningDate: string; food: string; opinions: Feedback[] };

export const shared = (opinion: Feedback) => opinion.score !== null || Boolean(opinion.comment.trim());

export function averageScore(visits: Meal[]) {
  const scores = visits.flatMap(v => v.opinions.map(o => o.score)).filter((score): score is number => score !== null);
  return scores.length ? scores.reduce((sum,score) => sum + score,0) / scores.length : null;
}

export function recentFeedback<T extends Meal>(visits: T[], query: string) {
  const entries = visits.flatMap(visit => visit.opinions.filter(shared).map(opinion => ({
    opinion, visit, match: Boolean(query && [opinion.authorName, opinion.comment, ...(opinion.selectedFoods ?? [])]
      .some(value => value?.toLowerCase().includes(query))),
  }))).sort((a,b) => b.visit.diningDate.localeCompare(a.visit.diningDate) ||
    b.opinion.updatedAt.localeCompare(a.opinion.updatedAt));
  const seen = new Set<string>();
  // Show up to two members, giving written feedback precedence over a score alone.
  const ordered = [...entries.filter(e => e.opinion.comment.trim()), ...entries.filter(e => !e.opinion.comment.trim())];
  const distinct = ordered.filter(({opinion}) => {
    const key = opinion.authorId ?? opinion.authorName ?? "legacy";
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return distinct.slice(0,2).sort((a,b) => Number(b.match) - Number(a.match));
}

export function dishesForBranch(visits: Meal[]) {
  const dishes = new Map<string, { name: string; orders: number; feedback: { opinion: Feedback; visit: Meal }[] }>();
  for (const visit of visits) {
    const items = splitFoodItems(visit.food);
    for (const name of items) {
      const dish = dishes.get(name) ?? { name, orders: 0, feedback: [] };
      dish.orders++;
      for (const opinion of visit.opinions) {
        // A whole-order verdict is only unambiguous for a single-item meal.
        if (shared(opinion) && (opinion.selectedFoods?.includes(name) || (!opinion.selectedFoods && items.length === 1))) {
          dish.feedback.push({ opinion, visit });
        }
      }
      dishes.set(name, dish);
    }
  }
  return [...dishes.values()].sort((a,b) => b.orders - a.orders || b.feedback.length - a.feedback.length);
}
