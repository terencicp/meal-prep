import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_FOOD_GROUP_CATALOG,
  MAX_CUSTOM_FOOD_GROUPS,
  PREDEFINED_FOOD_GROUPS,
  normalizeFoodGroupCatalog,
  resolveAllFoodGroups,
  updateFoodGroupInCatalog,
} from "../src/data/foodGroups.js";

const values = {
  name: "Rice",
  description: "Cooked",
  kCal: 130,
  carbs: 28,
  fats: 0.3,
  protein: 2.7,
  waste: 0.4,
  substitutable: false,
};

test("an edited predefined group keeps its id and place", () => {
  const edited = updateFoodGroupInCatalog(EMPTY_FOOD_GROUP_CATALOG, "seeds", values);
  // Saved and read back, as Firestore and localStorage do.
  const stored = normalizeFoodGroupCatalog(JSON.parse(JSON.stringify(edited)));
  const all = resolveAllFoodGroups(stored);

  assert.deepEqual(
    all.map((food) => food.id),
    PREDEFINED_FOOD_GROUPS.map((food) => food.id),
  );
  const { name, kCal, waste, substitutable } = all[0];
  assert.deepEqual(
    { name, kCal, waste, substitutable },
    { name: "Rice", kCal: 130, waste: 0.4, substitutable: false },
  );
});

test("a second edit replaces the first", () => {
  const first = updateFoodGroupInCatalog(EMPTY_FOOD_GROUP_CATALOG, "seeds", values);
  const second = updateFoodGroupInCatalog(first, "seeds", { ...values, kCal: 140 });

  assert.equal(second.custom.length, 1);
  assert.equal(resolveAllFoodGroups(second)[0].kCal, 140);
});

test("repeated edits and edits of deleted groups never become custom groups", () => {
  const edit = { ...values, id: "seeds" };

  assert.equal(normalizeFoodGroupCatalog({ custom: [edit, edit] }).custom.length, 1);
  assert.deepEqual(
    normalizeFoodGroupCatalog({ custom: [edit], removed: ["seeds"] }).custom,
    [],
  );
});

test("a full list still accepts edits of stored groups only", () => {
  const custom = Array.from({ length: MAX_CUSTOM_FOOD_GROUPS }, (_, i) => ({
    ...values,
    name: `Food ${i}`,
    id: `custom_${i}`,
  }));
  const full = normalizeFoodGroupCatalog({ custom });

  assert.equal(updateFoodGroupInCatalog(full, "seeds", values), full);
  assert.equal(
    updateFoodGroupInCatalog(full, "custom_3", values).custom[3].name,
    "Rice",
  );
});

test("foods are on the shopping list unless switched off", () => {
  const off = updateFoodGroupInCatalog(EMPTY_FOOD_GROUP_CATALOG, "nuts", {
    ...values,
    shoppable: false,
  });
  const stored = normalizeFoodGroupCatalog(JSON.parse(JSON.stringify(off)));

  assert.deepEqual(
    resolveAllFoodGroups(stored)
      .filter((food) => !food.shoppable)
      .map((food) => food.id),
    ["nuts"],
  );
  // Groups saved before the setting existed have no value for it.
  const older = normalizeFoodGroupCatalog({ custom: [{ ...values, id: "custom_a" }] });
  assert.equal(older.custom[0].shoppable, true);
});
