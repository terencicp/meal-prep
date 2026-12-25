import assert from "node:assert/strict";
import test from "node:test";
import {
  getMealAtTime,
  getMealLabel,
  getMealNames,
  getMealsLostByResize,
  getMealTime,
  haveSameMealDetails,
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
  assert.equal(haveSameMealDetails(three, renamed), false);

  // Resizing without labels leaves existing ones alone.
  assert.equal(getMealLabel(resizeMeals(renamed, 5), "Meal 4"), "Snack");

  const reset = resizeMeals(renamed, 3, { Dinner: "  " });
  assert.deepEqual(reset.Dinner, { eggs: 45 });
  assert.equal(haveSameMealDetails(three, reset), true);
});

test("a numeric label does not count as food", () => {
  assert.deepEqual(getMealsLostByResize({ ...three, "Meal 4": { name: "16" } }, 3), []);
});

test("meals have default times until a plan sets its own", () => {
  const timed = resizeMeals(three, 4, {}, { Lunch: "10:30", Dinner: "19:00" });
  assert.deepEqual(timed.Lunch, { time: "10:30" });
  assert.deepEqual(timed.Dinner, { eggs: 45 });
  assert.equal(getMealTime(timed, "Lunch"), "10:30");
  assert.equal(getMealTime(timed, "Meal 4"), "21:00");
  assert.equal(haveSameMealDetails(resizeMeals(three, 4), timed), false);

  // Renaming or resizing leaves times alone; a blank one restores the default.
  assert.equal(getMealTime(resizeMeals(timed, 5, { Lunch: "Snack" }), "Lunch"), "10:30");
  assert.deepEqual(resizeMeals(timed, 4, {}, { Lunch: "" }).Lunch, {});
  assert.equal(getMealTime({ Lunch: { time: "25:00" } }, "Lunch"), "13:00");
});

test("the current meal is the closest one, so an hour early or late is fine", () => {
  const meals = resizeMeals(three, 4, {}, { Lunch: "11:00", Dinner: "15:00", "Meal 4": "19:00" });
  assert.equal(getMealAtTime(meals, "00:10"), "Breakfast");
  assert.equal(getMealAtTime(meals, "09:00"), "Breakfast");
  assert.equal(getMealAtTime(meals, "10:00"), "Lunch");
  assert.equal(getMealAtTime(meals, "12:00"), "Lunch");
  assert.equal(getMealAtTime(meals, "14:00"), "Dinner");
  assert.equal(getMealAtTime(meals, "23:59"), "Meal 4");
});

test("halfway between two meals, the current meal is the later one", () => {
  const meals = resizeMeals(three, 3, {}, { Lunch: "11:00" });
  assert.equal(getMealAtTime(meals, "09:29"), "Breakfast");
  assert.equal(getMealAtTime(meals, "09:30"), "Lunch");
});

test("the current meal follows the times, not the order of the meals", () => {
  const meals = resizeMeals(three, 4, {}, { "Meal 4": "11:00", Breakfast: "17:00" });
  assert.equal(getMealAtTime(meals, "07:00"), "Meal 4");
  assert.equal(getMealAtTime(meals, "13:30"), "Lunch");
  assert.equal(getMealAtTime(meals, "16:30"), "Breakfast");
  assert.equal(getMealAtTime(meals, "18:00"), "Dinner");
});
