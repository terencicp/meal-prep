// Checks are maps of meal name to food id to true. Changes have the same shape,
// but also hold `false` for foods that were unchecked.

export function applyCheckChanges(checks, changes) {
  const next = { ...checks };
  Object.entries(changes || {}).forEach(([mealName, foods]) => {
    const meal = { ...next[mealName] };
    Object.entries(foods).forEach(([foodId, isChecked]) => {
      if (isChecked) {
        meal[foodId] = true;
      } else {
        delete meal[foodId];
      }
    });
    next[mealName] = meal;
  });
  return next;
}

// The day's adherence, plus the checked foods themselves under `foods`, which
// is what lets another device show the same checks.
export function summarizeChecks(meals, checks, visibleFoodIds) {
  let totalItems = 0;
  let checkedItems = 0;
  const byMeal = {};

  new Set([...Object.keys(meals), ...Object.keys(checks)]).forEach((mealName) => {
    const mealChecks = checks[mealName] || {};
    // Only visible food groups count, so grams left behind by a removed group
    // can never hold adherence below 100%.
    const planned = visibleFoodIds.filter((id) => meals[mealName]?.[id] > 0);
    const checked = planned.filter((id) => mealChecks[id]).length;
    const foods = Object.keys(mealChecks).filter((id) => mealChecks[id]);

    // Checks on foods the current plan lacks are kept, so switching plans and
    // back during the day doesn't lose them.
    if (planned.length > 0 || foods.length > 0) {
      byMeal[mealName] = {
        checked,
        total: planned.length,
        percentage:
          planned.length > 0 ? Math.round((checked / planned.length) * 100) : 0,
        foods,
      };
      totalItems += planned.length;
      checkedItems += checked;
    }
  });

  return {
    totalItems,
    checkedItems,
    completionPercentage:
      totalItems > 0 ? Math.round((checkedItems / totalItems) * 100) : 0,
    byMeal,
  };
}

export function readSavedChecks(day) {
  const checks = {};
  Object.entries(day?.byMeal || {}).forEach(([mealName, meal]) => {
    if (Array.isArray(meal?.foods) && meal.foods.length > 0) {
      checks[mealName] = Object.fromEntries(meal.foods.map((id) => [id, true]));
    }
  });
  return checks;
}

export function addPendingChecks(pending, dateKey, mealName, foodIds, isChecked) {
  const day = pending[dateKey] || {};
  return {
    ...pending,
    [dateKey]: {
      ...day,
      [mealName]: {
        ...day[mealName],
        ...Object.fromEntries(foodIds.map((id) => [id, isChecked])),
      },
    },
  };
}

// Drops the changes that were saved. A food toggled again while the save was
// running stays pending, and so does the day, which is then saved once more.
export function removeSavedChecks(pending, dateKey, sent) {
  const { [dateKey]: day, ...otherDays } = pending;
  if (!day || day === sent) {
    return otherDays;
  }

  const remaining = {};
  Object.entries(day).forEach(([mealName, foods]) => {
    const unsaved = Object.entries(foods).filter(
      ([foodId, isChecked]) => sent[mealName]?.[foodId] !== isChecked,
    );
    if (unsaved.length > 0) {
      remaining[mealName] = Object.fromEntries(unsaved);
    }
  });
  return { ...otherDays, [dateKey]: remaining };
}

// Saves every pending day, one at a time. `saveDay` merges the changes into the
// day's saved checks; if it throws, that day stays pending for the next try.
export async function flushPendingChecks({ getPending, saveDay, onSaved }) {
  for (;;) {
    const [dateKey] = Object.keys(getPending()).sort();
    if (!dateKey) {
      return;
    }
    const sent = getPending()[dateKey];
    onSaved(dateKey, sent, await saveDay(dateKey, sent));
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// `legacy` is the older prep state, which kept today's checks only on the
// device. They become pending so they reach the account.
export function restoreDailyChecks(stored, legacy, todayKey, oldestKey) {
  if (isRecord(stored)) {
    return {
      savedDateKey: stored.savedDateKey ?? null,
      saved: isRecord(stored.saved) ? stored.saved : {},
      pending: Object.fromEntries(
        Object.entries(isRecord(stored.pending) ? stored.pending : {}).filter(
          ([dateKey, day]) => dateKey >= oldestKey && isRecord(day),
        ),
      ),
    };
  }

  const checks = legacy?.dateKey === todayKey && legacy.checkedItemsByMeal;
  return {
    savedDateKey: null,
    saved: {},
    pending:
      isRecord(checks) && Object.keys(checks).length > 0
        ? { [todayKey]: checks }
        : {},
  };
}
