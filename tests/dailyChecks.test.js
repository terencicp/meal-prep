import assert from "node:assert/strict";
import test from "node:test";
import {
  addPendingChecks,
  applyCheckChanges,
  flushPendingChecks,
  readSavedChecks,
  removeSavedChecks,
  restoreDailyChecks,
  summarizeChecks,
} from "../src/data/dailyChecks.js";

const DAY = "2026-12-25";
const meals = { Breakfast: { seeds: 70, fruit: 70 }, Lunch: { eggs: 45, nuts: 0 } };
const visible = ["seeds", "fruit", "eggs", "nuts"];

function createServer() {
  const days = {};
  return {
    days,
    save: async (dateKey, changes) => {
      const checks = applyCheckChanges(readSavedChecks(days[dateKey]), changes);
      days[dateKey] = summarizeChecks(meals, checks, visible);
      return days[dateKey];
    },
  };
}

function createDevice(server) {
  const device = {
    pending: {},
    check: (mealName, foodId, isChecked = true) => {
      device.pending = addPendingChecks(device.pending, DAY, mealName, [foodId], isChecked);
    },
    flush: (saveDay = server.save) =>
      flushPendingChecks({
        getPending: () => device.pending,
        saveDay,
        onSaved: (dateKey, sent) => {
          device.pending = removeSavedChecks(device.pending, dateKey, sent);
        },
      }),
  };
  return device;
}

test("the summary counts planned foods and keeps the checked ones", () => {
  const checks = { Breakfast: { seeds: true }, Lunch: { avocado: true } };
  const summary = summarizeChecks(meals, checks, visible);
  assert.equal(summary.totalItems, 3);
  assert.equal(summary.checkedItems, 1);
  assert.equal(summary.completionPercentage, 33);
  assert.deepEqual(readSavedChecks(summary), checks);
});

test("days saved before checks were synced have none", () => {
  assert.deepEqual(readSavedChecks({ byMeal: { Lunch: { checked: 1, total: 1 } } }), {});
  assert.deepEqual(readSavedChecks(undefined), {});
});

test("devices merge their checks, and one without any changes nothing", async () => {
  const server = createServer();
  const phone = createDevice(server);
  const laptop = createDevice(server);
  phone.check("Breakfast", "seeds");
  await phone.flush();
  await laptop.flush();
  assert.equal(server.days[DAY].completionPercentage, 33);

  laptop.check("Lunch", "eggs");
  await laptop.flush();
  phone.check("Breakfast", "seeds", false);
  await phone.flush();
  assert.deepEqual(readSavedChecks(server.days[DAY]), { Lunch: { eggs: true } });
});

test("a failed save stays pending and is saved later", async () => {
  const server = createServer();
  const phone = createDevice(server);
  phone.check("Lunch", "eggs");
  await assert.rejects(phone.flush(async () => { throw new Error("offline"); }));
  assert.deepEqual(phone.pending, { [DAY]: { Lunch: { eggs: true } } });
  await phone.flush();
  assert.deepEqual(phone.pending, {});
  assert.equal(server.days[DAY].checkedItems, 1);
});

test("a food toggled during a save is saved again", async () => {
  const server = createServer();
  const phone = createDevice(server);
  phone.check("Lunch", "eggs");
  let saves = 0;
  await phone.flush((dateKey, changes) => {
    saves += 1;
    if (saves === 1) {
      phone.check("Lunch", "eggs", false);
    }
    return server.save(dateKey, changes);
  });
  assert.equal(saves, 2);
  assert.deepEqual(readSavedChecks(server.days[DAY]), {});
});

test("checks from the older prep state become pending, only for today", () => {
  const legacy = { dateKey: DAY, checkedItemsByMeal: { Lunch: { eggs: true } } };
  const restore = (stored, today = DAY) =>
    restoreDailyChecks(stored, legacy, today, "2026-12-18").pending;
  assert.deepEqual(restore(null), { [DAY]: { Lunch: { eggs: true } } });
  assert.deepEqual(restore(null, "2026-12-26"), {});
  assert.deepEqual(restore({ pending: { "2026-12-17": {}, "2026-12-18": {} } }), {
    "2026-12-18": {},
  });
});
