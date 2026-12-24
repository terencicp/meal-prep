import {
  DEFAULT_MEAL_COUNT,
  MEAL_LABEL_MAX_LENGTH,
  MEAL_NAMES,
} from "./constants.js";

// A plan's meals are the keys of its `meals` map, so the count needs no field
// of its own. Firestore does not keep map order, so names always come from
// MEAL_NAMES. Counting up to the last known meal keeps the list free of gaps.
export function getMealNames(meals) {
  const lastIndex = MEAL_NAMES.findLastIndex((name) => meals?.[name]);
  return MEAL_NAMES.slice(0, lastIndex >= 0 ? lastIndex + 1 : DEFAULT_MEAL_COUNT);
}

// The keys never change, so checked items and adherence history survive a
// rename. A custom label sits next to the meal's grams, under `name`.
export function getMealLabel(meals, mealName) {
  return meals?.[mealName]?.name || mealName;
}

// Added meals start empty; meals past the count are dropped with their grams.
// `labels` maps meal names to new labels; a blank one restores the default.
export function resizeMeals(meals, count, labels = {}) {
  return Object.fromEntries(
    MEAL_NAMES.slice(0, count).map((mealName) => {
      const { name, ...foods } = meals?.[mealName] || {};
      const label = (labels[mealName] ?? name ?? "")
        .trim()
        .slice(0, MEAL_LABEL_MAX_LENGTH);
      return [
        mealName,
        label && label !== mealName ? { ...foods, name: label } : foods,
      ];
    }),
  );
}

export function haveSameMealNames(a, b) {
  const names = getMealNames(a);
  return (
    names.length === getMealNames(b).length &&
    names.every((name) => getMealLabel(a, name) === getMealLabel(b, name))
  );
}

// The meals that shrinking to `count` would drop while they still hold food.
export function getMealsLostByResize(meals, count) {
  return getMealNames(meals)
    .slice(count)
    .filter((mealName) =>
      Object.values(meals?.[mealName] || {}).some(
        (grams) => typeof grams === "number" && grams > 0,
      ),
    );
}
