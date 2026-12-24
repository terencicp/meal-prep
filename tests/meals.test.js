import assert from "node:assert/strict";
import test from "node:test";
import {
  getMealLabel,
  getMealNames,
  getMealsLostByResize,
  haveSameMealNames,
  resizeMeals,
} from "../src/data/meals.js";

const three = { Dinner: { eggs: 45 }, Breakfast: { seeds: 70 }, Lunch: {} };

test("plans default to three meals, in order whatever the map order", () => {
  assert.deepEqual(getMealNames(undefined), ["Breakfast", "Lunch", "Dinner"]);
  assert.deepEqual(getMealNames({}), ["Breakfast", "Lunch", "Dinner"]);
  assert.deepEqual(getMealNames(three), ["Breakfast", "Lunch", "Dinner"]);
});

test("adding a meal keeps the existing grams and starts empty", () => {
  const four = resizeMeals(three, 4);
  assert.deepEqual(four, { ...three, "Meal 4": {} });
  assert.deepEqual(getMealNames(four), ["Breakfast", "Lunch", "Dinner", "Meal 4"]);
});

test("removing meals drops the last ones and reports those with food", () => {
  assert.deepEqual(getMealNames(resizeMeals(three, 1)), ["Breakfast"]);
  assert.deepEqual(getMealsLostByResize(three, 1), ["Dinner"]);
  assert.deepEqual(getMealsLostByResize(three, 3), []);
  assert.deepEqual(getMealsLostByResize(three, 4), []);
});

test("renaming a meal keeps its key and grams, and blank restores the default", () => {
  const renamed = resizeMeals(three, 4, { "Meal 4": " Snack ", Dinner: "Supper" });
  assert.deepEqual(renamed.Dinner, { eggs: 45, name: "Supper" });
  assert.equal(getMealLabel(renamed, "Meal 4"), "Snack");
  assert.equal(getMealLabel(renamed, "Lunch"), "Lunch");
  assert.equal(haveSameMealNames(three, renamed), false);

  // Resizing without labels leaves existing ones alone.
  assert.equal(getMealLabel(resizeMeals(renamed, 5), "Meal 4"), "Snack");

  const reset = resizeMeals(renamed, 3, { Dinner: "  " });
  assert.deepEqual(reset.Dinner, { eggs: 45 });
  assert.equal(haveSameMealNames(three, reset), true);
});

test("a numeric label does not count as food", () => {
  assert.deepEqual(getMealsLostByResize({ ...three, "Meal 4": { name: "16" } }, 3), []);
});
