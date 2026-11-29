// Example cards of a History milestone, picked from the catalogue (HISTORIE-plan.md §5.3, step 6).
// A rule may combine: cards (exact IDs), sets, rarity (list), name (RegExp), number (RegExp) and
// before (ISO date, only cards from sets released earlier). Cards of the milestone's own set come
// first, then the rest in release order. Examples only illustrate; they never prove a first.
export function pickExamples(rule, milestone, cards, setDates, limit = 6) {
  if (!rule) return [];
  if (rule.cards?.length) {
    const ids = new Set(rule.cards);
    return cards.filter((c) => ids.has(c.id)).slice(0, limit);
  }
  const name = rule.name ? new RegExp(rule.name) : null,
    number = rule.number ? new RegExp(rule.number) : null;
  const hits = cards.filter(
    (c) =>
      (!rule.sets || rule.sets.includes(c.set_id)) &&
      (!rule.rarity || rule.rarity.includes(c.rarity)) &&
      (!name || name.test(c.name)) &&
      (!number || number.test(c.number)) &&
      (!rule.before || (setDates.get(c.set_id) || '9999') < rule.before),
  );
  const own = milestone.set;
  return hits
    .sort(
      (a, b) =>
        (a.set_id === own ? 0 : 1) - (b.set_id === own ? 0 : 1) ||
        String(setDates.get(a.set_id)).localeCompare(String(setDates.get(b.set_id))) ||
        String(a.number).localeCompare(String(b.number), 'en', { numeric: true }),
    )
    .slice(0, limit);
}
