import { useMemo } from "react";
import { CALORIE_GOAL_TOLERANCE_KCAL } from "../data/constants";
import { getMealNames } from "../data/meals";

export function useMealCalculations({
  meals,
  calorieGoal,
  prepDays,
  foodGroups,
}) {
  const mealTotals = useMemo(() => {
    const totals = {};
    getMealNames(meals).forEach((meal) => {
      totals[meal] = { kCal: 0, carbs: 0, fats: 0, protein: 0 };
      foodGroups.forEach((food) => {
        const grams = meals[meal]?.[food.id] || 0;
        const factor = grams / 100;
        totals[meal].kCal += food.kCal * factor;
        totals[meal].carbs += food.carbs * factor;
        totals[meal].fats += food.fats * factor;
        totals[meal].protein += food.protein * factor;
      });
    });
    return totals;
  }, [meals, foodGroups]);

  const dailyTotals = useMemo(() => {
    const totals = { kCal: 0, carbs: 0, fats: 0, protein: 0, weight: 0 };
    Object.values(mealTotals).forEach((meal) => {
      totals.kCal += meal.kCal;
      totals.carbs += meal.carbs;
      totals.fats += meal.fats;
      totals.protein += meal.protein;
    });

    Object.values(meals).forEach((mealObj) => {
      foodGroups.forEach((food) => {
        totals.weight += mealObj?.[food.id] || 0;
      });
    });

    return totals;
  }, [mealTotals, meals, foodGroups]);

  // One day's worth of each food group, summed across every meal, as the weight
  // eaten and as the raw weight that weight starts from: dry grains before they
  // swell, vegetables before peel and trim come off.
  const dailyFoodTotals = useMemo(() => {
    return foodGroups
      .map((food) => {
        const dailyGrams = Object.values(meals).reduce(
          (acc, meal) => acc + (meal[food.id] || 0),
          0,
        );

        return {
          ...food,
          dailyGrams,
          dailyRawGrams: dailyGrams * food.waste,
        };
      })
      .filter((item) => item.dailyGrams > 0);
  }, [meals, foodGroups]);

  // Foods bought too rarely for the weekly shop can be left out of the list.
  const shoppingList = useMemo(() => {
    return dailyFoodTotals
      .filter((food) => food.shoppable)
      .map((food) => ({
        ...food,
        finalAmountKg: (food.dailyRawGrams * prepDays) / 1000,
        hasWasteMultiplier: food.waste > 1.0,
      }));
  }, [dailyFoodTotals, prepDays]);

  const macroKcalTotal =
    dailyTotals.carbs * 4 + dailyTotals.fats * 9 + dailyTotals.protein * 4;
  const carbsPct =
    macroKcalTotal > 0 ? ((dailyTotals.carbs * 4) / macroKcalTotal) * 100 : 0;
  const fatsPct =
    macroKcalTotal > 0 ? ((dailyTotals.fats * 9) / macroKcalTotal) * 100 : 0;
  const proteinPct =
    macroKcalTotal > 0 ? ((dailyTotals.protein * 4) / macroKcalTotal) * 100 : 0;

  const kcalPct = Math.min((dailyTotals.kCal / calorieGoal) * 100, 100);
  const kcalDiff = dailyTotals.kCal - calorieGoal;
  const absKcalDiff = Math.abs(Math.round(kcalDiff));
  const isOutsideTolerance = absKcalDiff > CALORIE_GOAL_TOLERANCE_KCAL;

  return {
    mealTotals,
    dailyTotals,
    shoppingList,
    carbsPct,
    fatsPct,
    proteinPct,
    kcalPct,
    kcalDiff,
    absKcalDiff,
    isOutsideTolerance,
  };
}
