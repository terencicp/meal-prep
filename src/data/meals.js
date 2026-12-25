import {
  DEFAULT_MEAL_COUNT,
  DEFAULT_MEAL_TIMES,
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

function isMealTime(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

// A custom time sits next to the meal's grams too, under `time`.
export function getMealTime(meals, mealName) {
  const time = meals?.[mealName]?.time;
  return isMealTime(time) ? time : DEFAULT_MEAL_TIMES[mealName];
}

function toMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

// The meal whose time is closest to `time` ("HH:MM"), so eating somewhat early
// or late still finds the right one. Halfway between two meals, the later wins.
// Meals can be in any order: Meal 4 may be a snack at 11:00.
export function getMealAtTime(meals, time) {
  const now = toMinutes(time);
  const minutesOf = (mealName) => toMinutes(getMealTime(meals, mealName));
  const distanceTo = (mealName) => Math.abs(minutesOf(mealName) - now);
  return getMealNames(meals).sort(
    (a, b) => distanceTo(a) - distanceTo(b) || minutesOf(b) - minutesOf(a),
  )[0];
}

// Added meals start empty; meals past the count are dropped with their grams.
// `labels` and `times` map meal names to new values; a blank one restores the
// default.
export function resizeMeals(meals, count, labels = {}, times = {}) {
  return Object.fromEntries(
    MEAL_NAMES.slice(0, count).map((mealName) => {
      const { name, time, ...foods } = meals?.[mealName] || {};
      const label = (labels[mealName] ?? name ?? "")
        .trim()
        .slice(0, MEAL_LABEL_MAX_LENGTH);
      const mealTime = times[mealName] ?? time;
      const meal = { ...foods };
      if (label && label !== mealName) {
        meal.name = label;
      }
      if (isMealTime(mealTime) && mealTime !== DEFAULT_MEAL_TIMES[mealName]) {
        meal.time = mealTime;
      }
      return [mealName, meal];
    }),
  );
}

export function haveSameMealDetails(a, b) {
  const names = getMealNames(a);
  return (
    names.length === getMealNames(b).length &&
    names.every(
      (name) =>
        getMealLabel(a, name) === getMealLabel(b, name) &&
        getMealTime(a, name) === getMealTime(b, name),
    )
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
