import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { db, loadFirebaseAuth } from "../firebase";
import {
  DEFAULT_CALORIE_GOAL,
  DEFAULT_MEAL_COUNT,
  DEFAULT_PREP_DAYS,
  INITIAL_MEALS,
  LOCAL_STORAGE_AUTH_ACTIVE_KEY,
  LOCAL_STORAGE_FOOD_GROUPS_KEY,
  LOCAL_STORAGE_MEALS_KEY,
  LOCAL_STORAGE_SETTINGS_KEY,
  PLAN_DESCRIPTION_MAX_LENGTH,
  PLAN_NAME_MAX_LENGTH,
} from "../data/constants";
import {
  CUSTOM_FOOD_GROUP_ID_PREFIX,
  EMPTY_FOOD_GROUP_CATALOG,
  MAX_CUSTOM_FOOD_GROUPS,
  countFoodGroupUsage,
  createCustomFoodGroupId,
  moveIdInOrder,
  normalizeFoodGroupCatalog,
  removeFoodGroupFromMeals,
  resolveAllFoodGroups,
  resolveVisibleFoodGroups,
} from "../data/foodGroups";

import { normalizeMealDividers } from "../data/mealDividers";
import {
  dividerSaveKey,
  flushDividerSaves,
  queueDividerSave,
  restoreMealDividers,
} from "../data/mealDividerSaves";
import { haveSameMealDetails, resizeMeals } from "../data/meals";

const EMPTY_MEALS = resizeMeals({}, DEFAULT_MEAL_COUNT);

function normalizePositiveNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function normalizePositiveInteger(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function normalizeMealPlan(value) {
  return value && typeof value === "object" ? value : INITIAL_MEALS;
}

function normalizePlanName(value) {
  if (typeof value !== "string") {
    return "Meal plan";
  }

  const trimmed = value.trim();
  return trimmed.length > 0
    ? trimmed.slice(0, PLAN_NAME_MAX_LENGTH)
    : "Meal plan";
}

function normalizePlanDescription(value) {
  return typeof value === "string"
    ? value.trim().slice(0, PLAN_DESCRIPTION_MAX_LENGTH)
    : "";
}

// The catalog fields live on the plan doc now. They also still exist on legacy
// user docs, where the same reader handles the one-time migration.
function readCatalogFields(data) {
  const hasCatalog =
    Array.isArray(data?.customFoodGroups) ||
    Array.isArray(data?.hiddenFoodGroupIds) ||
    Array.isArray(data?.removedFoodGroupIds) ||
    Array.isArray(data?.foodGroupOrder);

  if (!hasCatalog) {
    return null;
  }

  return normalizeFoodGroupCatalog({
    custom: data.customFoodGroups,
    hidden: data.hiddenFoodGroupIds,
    removed: data.removedFoodGroupIds,
    order: data.foodGroupOrder,
  });
}

function toCatalogFields(catalog) {
  return {
    customFoodGroups: catalog.custom,
    hiddenFoodGroupIds: catalog.hidden,
    removedFoodGroupIds: catalog.removed,
    foodGroupOrder: catalog.order,
  };
}

function toDateOrNull(value) {
  if (value?.toDate && typeof value.toDate === "function") {
    return value.toDate();
  }

  if (value instanceof Date) {
    return value;
  }

  return null;
}

function calculatePlanCalories(meals, foodGroups) {
  return Math.round(
    Object.values(meals).reduce((mealAcc, mealFoods) => {
      return (
        mealAcc +
        foodGroups.reduce((foodAcc, food) => {
          const grams = mealFoods?.[food.id] || 0;
          return foodAcc + food.kCal * (grams / 100);
        }, 0)
      );
    }, 0),
  );
}

function mealsIncludeFoodGroup(meals, foodGroupId) {
  return Object.values(meals || {}).some(
    (mealFoods) =>
      mealFoods &&
      Object.prototype.hasOwnProperty.call(mealFoods, foodGroupId),
  );
}

function comparePlansByRecent(a, b) {
  const aTime = a.updatedAt?.getTime?.() ?? 0;
  const bTime = b.updatedAt?.getTime?.() ?? 0;
  return bTime - aTime;
}

function loadMealsFromLocalStorage() {
  try {
    const storedMeals = localStorage.getItem(LOCAL_STORAGE_MEALS_KEY);
    if (!storedMeals) {
      return INITIAL_MEALS;
    }

    const parsedMeals = JSON.parse(storedMeals);
    return parsedMeals && typeof parsedMeals === "object"
      ? parsedMeals
      : INITIAL_MEALS;
  } catch (error) {
    console.error("Failed to load meals from localStorage:", error);
    return INITIAL_MEALS;
  }
}

function loadSettingsFromLocalStorage() {
  try {
    const storedSettings = localStorage.getItem(LOCAL_STORAGE_SETTINGS_KEY);
    if (!storedSettings) {
      return {
        calorieGoal: DEFAULT_CALORIE_GOAL,
        prepDays: DEFAULT_PREP_DAYS,
        mealDividers: normalizeMealDividers(),
      };
    }

    const parsedSettings = JSON.parse(storedSettings);
    return {
      mealDividers: normalizeMealDividers(parsedSettings?.mealDividers),
      calorieGoal: normalizePositiveNumber(
        parsedSettings?.calorieGoal,
        DEFAULT_CALORIE_GOAL,
      ),
      prepDays: normalizePositiveInteger(
        parsedSettings?.prepDays,
        DEFAULT_PREP_DAYS,
      ),
    };
  } catch (error) {
    console.error("Failed to load planner settings from localStorage:", error);
    return {
      calorieGoal: DEFAULT_CALORIE_GOAL,
      prepDays: DEFAULT_PREP_DAYS,
      mealDividers: normalizeMealDividers(),
    };
  }
}

function loadFoodGroupCatalogFromLocalStorage() {
  try {
    const stored = localStorage.getItem(LOCAL_STORAGE_FOOD_GROUPS_KEY);
    if (!stored) {
      return EMPTY_FOOD_GROUP_CATALOG;
    }

    return normalizeFoodGroupCatalog(JSON.parse(stored));
  } catch (error) {
    console.error("Failed to load food groups from localStorage:", error);
    return EMPTY_FOOD_GROUP_CATALOG;
  }
}

function persistFoodGroupCatalogToLocalStorage(nextCatalog) {
  try {
    localStorage.setItem(
      LOCAL_STORAGE_FOOD_GROUPS_KEY,
      JSON.stringify({ v: 1, ...nextCatalog }),
    );
  } catch (error) {
    console.error("Failed to save food groups to localStorage:", error);
  }
}

function shouldRestorePreviousAuthSession() {
  try {
    return localStorage.getItem(LOCAL_STORAGE_AUTH_ACTIVE_KEY) === "true";
  } catch (error) {
    console.error(
      "Failed to read auth restore marker from localStorage:",
      error,
    );
    return false;
  }
}

function setAuthRestoreMarker(isActive) {
  try {
    if (isActive) {
      localStorage.setItem(LOCAL_STORAGE_AUTH_ACTIVE_KEY, "true");
      return;
    }

    localStorage.removeItem(LOCAL_STORAGE_AUTH_ACTIVE_KEY);
  } catch (error) {
    console.error(
      "Failed to update auth restore marker in localStorage:",
      error,
    );
  }
}

function persistSettingsToLocalStorage(nextSettings) {
  try {
    localStorage.setItem(
      LOCAL_STORAGE_SETTINGS_KEY,
      JSON.stringify(nextSettings),
    );
  } catch (error) {
    console.error("Failed to save planner settings to localStorage:", error);
  }
}

export function useSyncMeals() {
  const [user, setUser] = useState(null);
  const [meals, setMeals] = useState(loadMealsFromLocalStorage);
  const [settings, setSettings] = useState(loadSettingsFromLocalStorage);
  const [foodGroupCatalog, setFoodGroupCatalog] = useState(
    loadFoodGroupCatalogFromLocalStorage,
  );
  const [mealPlans, setMealPlans] = useState([]);
  const [activePlanId, setActivePlanId] = useState(null);
  const [isPlansLoading, setIsPlansLoading] = useState(shouldRestorePreviousAuthSession);
  const [dividerSyncFailure, setDividerSyncFailure] = useState(null);
  const [isInitialPlanSetupRequired, setIsInitialPlanSetupRequired] =
    useState(false);
  const authRuntimeRef = useRef(null);
  const authUnsubscribeRef = useRef(null);
  // Mirrors the catalog so the login handshake can read it without re-running.
  const foodGroupCatalogRef = useRef(foodGroupCatalog);
  const settingsRef = useRef(settings);
  const dividerSyncsRef = useRef(new Map());

  const syncPendingDividers = useCallback((userId, planId) => {
    const key = dividerSaveKey(userId, planId);
    const inFlight = dividerSyncsRef.current.get(key);
    if (inFlight) return inFlight;

    const sync = flushDividerSaves(userId, planId, (ids) =>
      updateDoc(doc(db, "users", userId, "mealPlans", planId), {
        mealDividers: ids,
        updatedAt: serverTimestamp(),
      }),
    ).then(() => {
      setDividerSyncFailure((current) => current === key ? null : current);
    }).catch((error) => {
      console.error("Failed to sync meal dividers to Firestore:", error);
      setDividerSyncFailure(key);
    }).finally(() => {
      dividerSyncsRef.current.delete(key);
    });
    dividerSyncsRef.current.set(key, sync);
    return sync;
  }, []);

  useEffect(() => {
    if (!db || !user?.uid || !activePlanId) return;
    const retry = () => void syncPendingDividers(user.uid, activePlanId);
    retry();
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
    };
  }, [user?.uid, activePlanId, syncPendingDividers]);

  const foodGroups = useMemo(
    () => resolveVisibleFoodGroups(foodGroupCatalog),
    [foodGroupCatalog],
  );
  const allFoodGroups = useMemo(
    () => resolveAllFoodGroups(foodGroupCatalog),
    [foodGroupCatalog],
  );

  const persistMealsToLocalStorage = (nextMeals) => {
    try {
      localStorage.setItem(LOCAL_STORAGE_MEALS_KEY, JSON.stringify(nextMeals));
    } catch (error) {
      console.error("Failed to save meals to localStorage:", error);
    }
  };

  const applySettingsLocally = useCallback((nextSettings) => {
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    persistSettingsToLocalStorage(nextSettings);
  }, []);

  const applyCatalogLocally = (nextCatalog) => {
    foodGroupCatalogRef.current = nextCatalog;
    setFoodGroupCatalog(nextCatalog);
    persistFoodGroupCatalogToLocalStorage(nextCatalog);
  };

  const ensureAuthReady = async () => {
    if (authRuntimeRef.current) {
      return authRuntimeRef.current;
    }

    const authDependencies = await loadFirebaseAuth();
    if (!authDependencies) {
      setIsPlansLoading(false);
      return null;
    }

    authRuntimeRef.current = authDependencies;

    if (!authUnsubscribeRef.current) {
      authUnsubscribeRef.current = authDependencies.onAuthStateChanged(
        authDependencies.auth,
        (firebaseUser) => {
          setUser(firebaseUser || null);
          setAuthRestoreMarker(Boolean(firebaseUser));

          if (!firebaseUser) {
            setMealPlans([]);
            setActivePlanId(null);
            setIsInitialPlanSetupRequired(false);
            setIsPlansLoading(false);
          }
        },
      );
    }

    return authDependencies;
  };

  useEffect(() => {
    return () => {
      if (authUnsubscribeRef.current) {
        authUnsubscribeRef.current();
      }
    };
  }, []);

  useEffect(() => {
    if (!shouldRestorePreviousAuthSession()) {
      return;
    }

    void ensureAuthReady();
  }, []);

  useEffect(() => {
    const syncMealPlansAfterLogin = async () => {
      if (!db || !user?.uid) {
        return;
      }

      const userDocRef = doc(db, "users", user.uid);
      const mealPlansRef = collection(db, "users", user.uid, "mealPlans");

      try {
        setIsPlansLoading(true);
        const [userSnapshot, plansSnapshot] = await Promise.all([
          getDoc(userDocRef),
          getDocs(query(mealPlansRef, orderBy("updatedAt", "desc"))),
        ]);

        const userData = userSnapshot.exists() ? userSnapshot.data() : null;

        const rawPlans = plansSnapshot.docs
          .map((planDoc) => {
            const data = planDoc.data();
            return {
              id: planDoc.id,
              name: normalizePlanName(data?.name),
              description: normalizePlanDescription(data?.description),
              meals: normalizeMealPlan(data?.meals),
              mealDividers: restoreMealDividers(user.uid, planDoc.id, data?.mealDividers),
              calorieGoal: normalizePositiveNumber(
                data?.calorieGoal,
                DEFAULT_CALORIE_GOAL,
              ),
              prepDays: normalizePositiveInteger(
                data?.prepDays,
                DEFAULT_PREP_DAYS,
              ),
              storedTotalKcal: data?.totalKcal,
              ownCatalog: readCatalogFields(data),
              createdAt: toDateOrNull(data?.createdAt),
              updatedAt: toDateOrNull(data?.updatedAt),
            };
          })
          .sort(comparePlansByRecent);

        if (rawPlans.length === 0) {
          setMealPlans([]);
          setActivePlanId(null);
          setIsInitialPlanSetupRequired(true);
          return;
        }

        // Plans saved before they owned a catalog simply start from the
        // predefined groups.
        const plans = rawPlans.map(
          ({ ownCatalog, storedTotalKcal, ...plan }) => {
            const catalog = ownCatalog || EMPTY_FOOD_GROUP_CATALOG;

            return {
              ...plan,
              catalog,
              totalKcal: normalizePositiveNumber(
                storedTotalKcal,
                calculatePlanCalories(
                  plan.meals,
                  resolveVisibleFoodGroups(catalog),
                ),
              ),
            };
          },
        );

        setMealPlans(plans);
        setIsInitialPlanSetupRequired(false);

        const preferredPlanId =
          typeof userData?.activePlanId === "string"
            ? userData.activePlanId
            : null;
        const selectedPlan =
          plans.find((plan) => plan.id === preferredPlanId) || plans[0];

        setActivePlanId(selectedPlan.id);
        setMeals(selectedPlan.meals);
        persistMealsToLocalStorage(selectedPlan.meals);
        applyCatalogLocally(selectedPlan.catalog);

        const selectedSettings = {
          mealDividers: selectedPlan.mealDividers,
          calorieGoal: selectedPlan.calorieGoal,
          prepDays: selectedPlan.prepDays,
        };

        applySettingsLocally(selectedSettings);

        if (preferredPlanId !== selectedPlan.id) {
          await setDoc(
            userDocRef,
            {
              activePlanId: selectedPlan.id,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        }
      } catch (error) {
        console.error(
          "Failed to sync meal plans during login handshake:",
          error,
        );
      } finally {
        setIsPlansLoading(false);
      }
    };

    void syncMealPlansAfterLogin();
  }, [user, applySettingsLocally]);

  const updateMeals = (updater) => {
    setMeals((prev) => {
      const nextMeals = typeof updater === "function" ? updater(prev) : updater;

      persistMealsToLocalStorage(nextMeals);

      if (db && user?.uid && activePlanId) {
        const planDocRef = doc(
          db,
          "users",
          user.uid,
          "mealPlans",
          activePlanId,
        );
        const nextTotalKcal = calculatePlanCalories(nextMeals, foodGroups);

        void updateDoc(planDocRef, {
          meals: nextMeals,
          totalKcal: nextTotalKcal,
          updatedAt: serverTimestamp(),
        }).catch((error) => {
          console.error("Failed to sync active meal plan to Firestore:", error);
        });

        setMealPlans((prevPlans) =>
          prevPlans
            .map((plan) =>
              plan.id === activePlanId
                ? {
                    ...plan,
                    meals: nextMeals,
                    totalKcal: nextTotalKcal,
                    updatedAt: new Date(),
                  }
                : plan,
            )
            .sort(comparePlansByRecent),
        );
      }

      return nextMeals;
    });
  };

  // The value can be a function of the current one, so a burst of taps on a
  // stepper each build on the last tap instead of on a stale render's value.
  const updateSettingField = (field, value, normalizer) => {
    const prev = settingsRef.current;
    const rawValue = typeof value === "function" ? value(prev[field]) : value;
    const nextValue = normalizer(rawValue, prev[field]);
    const nextSettings = {
      ...prev,
      [field]: nextValue,
    };

    // Persist and send from the event handler, outside React's state updater
    // (which can be replayed). Rapid edits build on this current snapshot.
    applySettingsLocally(nextSettings);

    if (db && user?.uid && activePlanId) {
      const planDocRef = doc(
        db,
        "users",
        user.uid,
        "mealPlans",
        activePlanId,
      );
      if (field === "mealDividers") {
        queueDividerSave(user.uid, activePlanId, nextValue);
        void syncPendingDividers(user.uid, activePlanId);
      } else {
        void updateDoc(planDocRef, {
          [field]: nextValue,
          updatedAt: serverTimestamp(),
        }).catch((error) => {
          console.error(`Failed to sync ${field} to Firestore:`, error);
        });
      }

      setMealPlans((prevPlans) =>
        prevPlans
          .map((plan) =>
            plan.id === activePlanId
              ? {
                  ...plan,
                  [field]: nextValue,
                  updatedAt: new Date(),
                }
              : plan,
          )
          .sort(comparePlansByRecent),
      );
    }
  };

  const setCalorieGoal = (value) => {
    updateSettingField("calorieGoal", value, normalizePositiveNumber);
  };

  const toggleMealDivider = (foodId) => {
    if (isPlansLoading || (user && !activePlanId)) return;
    updateSettingField("mealDividers", (current) => {
      const ids = normalizeMealDividers(current);
      return ids.includes(foodId)
        ? ids.filter((id) => id !== foodId)
        : [...ids, foodId];
    }, normalizeMealDividers);
  };

  const setPrepDays = (value) => {
    updateSettingField("prepDays", value, normalizePositiveInteger);
  };

  // The catalog belongs to the active plan, so it rides along with the plan
  // doc and keeps the denormalized calories in the same write.
  const applyFoodGroupCatalog = (nextRawCatalog) => {
    const nextCatalog = normalizeFoodGroupCatalog(nextRawCatalog);

    applyCatalogLocally(nextCatalog);

    if (!db || !user?.uid || !activePlanId) {
      return nextCatalog;
    }

    const nextTotalKcal = calculatePlanCalories(
      meals,
      resolveVisibleFoodGroups(nextCatalog),
    );

    void updateDoc(doc(db, "users", user.uid, "mealPlans", activePlanId), {
      ...toCatalogFields(nextCatalog),
      totalKcal: nextTotalKcal,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      console.error("Failed to sync food groups to the active plan:", error);
    });

    setMealPlans((prevPlans) =>
      prevPlans
        .map((plan) =>
          plan.id === activePlanId
            ? {
                ...plan,
                catalog: nextCatalog,
                totalKcal: nextTotalKcal,
                updatedAt: new Date(),
              }
            : plan,
        )
        .sort(comparePlansByRecent),
    );

    return nextCatalog;
  };

  // Hiding or deleting a group clears its grams, so totals and checklists never
  // count food that is no longer visible. Only this plan is affected.
  const purgeFoodGroupFromMeals = (foodGroupId) => {
    if (!mealsIncludeFoodGroup(meals, foodGroupId)) {
      return;
    }

    updateMeals((prev) => removeFoodGroupFromMeals(prev, foodGroupId));
  };

  const addFoodGroup = (draft) => {
    const catalog = foodGroupCatalogRef.current;
    if (catalog.custom.length >= MAX_CUSTOM_FOOD_GROUPS) {
      return;
    }

    const takenIds = new Set(allFoodGroups.map((food) => food.id));
    const id = createCustomFoodGroupId(draft.name, takenIds);

    applyFoodGroupCatalog({
      ...catalog,
      custom: [...catalog.custom, { ...draft, id }],
      order: [...allFoodGroups.map((food) => food.id), id],
    });
  };

  const updateFoodGroup = (id, draft) => {
    const catalog = foodGroupCatalogRef.current;

    applyFoodGroupCatalog({
      ...catalog,
      custom: catalog.custom.map((food) =>
        food.id === id ? { ...food, ...draft, id } : food,
      ),
    });
  };

  // Predefined groups have no entry to drop, so deleting one is recorded as a
  // removal on this plan's catalog. A brand new plan starts without it and
  // therefore gets the full predefined list back.
  const deleteFoodGroup = (id) => {
    const catalog = foodGroupCatalogRef.current;
    if (allFoodGroups.length <= 1) {
      return;
    }

    const isPredefined = !id.startsWith(CUSTOM_FOOD_GROUP_ID_PREFIX);
    purgeFoodGroupFromMeals(id);

    applyFoodGroupCatalog({
      custom: catalog.custom.filter((food) => food.id !== id),
      hidden: catalog.hidden.filter((hiddenId) => hiddenId !== id),
      order: catalog.order.filter((orderedId) => orderedId !== id),
      removed: isPredefined ? [...catalog.removed, id] : catalog.removed,
    });
  };

  const setFoodGroupHidden = (id, isHidden) => {
    const catalog = foodGroupCatalogRef.current;
    if (isHidden) {
      purgeFoodGroupFromMeals(id);
    }

    applyFoodGroupCatalog({
      ...catalog,
      hidden: isHidden
        ? [...catalog.hidden, id]
        : catalog.hidden.filter((hiddenId) => hiddenId !== id),
    });
  };

  const moveFoodGroup = (id, direction) => {
    applyFoodGroupCatalog({
      ...foodGroupCatalogRef.current,
      order: moveIdInOrder(
        allFoodGroups.map((food) => food.id),
        id,
        direction,
      ),
    });
  };

  const getFoodGroupUsage = (id) => ({
    mealCount: countFoodGroupUsage(meals, id),
  });

  // "current" turns whatever is on screen into a saved plan (the first sign-in),
  // "new" starts from scratch, "duplicate" copies the active plan wholesale.
  const buildPlanSource = (mode) => {
    if (mode === "new") {
      return {
        meals: EMPTY_MEALS,
        catalog: EMPTY_FOOD_GROUP_CATALOG,
        calorieGoal: DEFAULT_CALORIE_GOAL,
        prepDays: DEFAULT_PREP_DAYS,
        mealDividers: normalizeMealDividers(),
      };
    }

    const activePlan = mealPlans.find((plan) => plan.id === activePlanId);
    if (mode === "duplicate" && activePlan) {
      return {
        meals: activePlan.meals,
        mealDividers: normalizeMealDividers(activePlan.mealDividers),
        catalog: normalizeFoodGroupCatalog(activePlan.catalog),
        calorieGoal: activePlan.calorieGoal,
        prepDays: activePlan.prepDays,
      };
    }

    return {
      meals,
      catalog: foodGroupCatalogRef.current,
      mealDividers: settings.mealDividers,
      calorieGoal: settings.calorieGoal,
      prepDays: settings.prepDays,
    };
  };

  const createMealPlan = async ({
    name,
    description,
    mealCount,
    mealLabels,
    mealTimes,
    mode,
  } = {}) => {
    if (!db || !user?.uid) {
      return null;
    }

    const normalizedName = normalizePlanName(name);
    const normalizedDescription = normalizePlanDescription(description);
    const source = buildPlanSource(mode);
    if (mealCount) {
      source.meals = resizeMeals(
        source.meals,
        mealCount,
        mealLabels,
        mealTimes,
      );
    }
    const now = new Date();
    const totalKcal = calculatePlanCalories(
      source.meals,
      resolveVisibleFoodGroups(source.catalog),
    );

    try {
      const planDocRef = await addDoc(
        collection(db, "users", user.uid, "mealPlans"),
        {
          name: normalizedName,
          description: normalizedDescription,
          meals: source.meals,
          mealDividers: source.mealDividers,
          calorieGoal: source.calorieGoal,
          prepDays: source.prepDays,
          totalKcal,
          ...toCatalogFields(source.catalog),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      const nextPlan = {
        id: planDocRef.id,
        name: normalizedName,
        description: normalizedDescription,
        meals: source.meals,
        mealDividers: source.mealDividers,
        calorieGoal: source.calorieGoal,
        prepDays: source.prepDays,
        totalKcal,
        catalog: source.catalog,
        createdAt: now,
        updatedAt: now,
      };

      setMealPlans((prevPlans) =>
        [nextPlan, ...prevPlans].sort(comparePlansByRecent),
      );
      setActivePlanId(planDocRef.id);
      setIsInitialPlanSetupRequired(false);

      // A new or duplicated plan becomes the active one, so the planner has to
      // follow it instead of keeping the previous plan's numbers on screen.
      setMeals(source.meals);
      persistMealsToLocalStorage(source.meals);
      applyCatalogLocally(source.catalog);

      const nextSettings = {
        calorieGoal: source.calorieGoal,
        prepDays: source.prepDays,
        mealDividers: source.mealDividers,
      };
      applySettingsLocally(nextSettings);

      await setDoc(
        doc(db, "users", user.uid),
        {
          activePlanId: planDocRef.id,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      return planDocRef.id;
    } catch (error) {
      console.error("Failed to create meal plan:", error);
      return null;
    }
  };

  const updateMealPlanDetails = async (
    planId,
    { name, description, mealCount, mealLabels, mealTimes },
  ) => {
    if (!db || !user?.uid) {
      return;
    }

    const nextDetails = {
      name: normalizePlanName(name),
      description: normalizePlanDescription(description),
    };

    // Meals are only rewritten when their number, names or times change, so
    // renaming a plan never touches its grams.
    const plan = mealPlans.find(({ id }) => id === planId);
    const nextMeals =
      plan &&
      mealCount &&
      resizeMeals(plan.meals, mealCount, mealLabels, mealTimes);
    if (nextMeals && !haveSameMealDetails(plan.meals, nextMeals)) {
      nextDetails.meals = nextMeals;
      nextDetails.totalKcal = calculatePlanCalories(
        nextDetails.meals,
        resolveVisibleFoodGroups(plan.catalog),
      );

      if (planId === activePlanId) {
        setMeals(nextDetails.meals);
        persistMealsToLocalStorage(nextDetails.meals);
      }
    }

    setMealPlans((prevPlans) =>
      prevPlans
        .map((plan) =>
          plan.id === planId
            ? { ...plan, ...nextDetails, updatedAt: new Date() }
            : plan,
        )
        .sort(comparePlansByRecent),
    );

    try {
      await updateDoc(doc(db, "users", user.uid, "mealPlans", planId), {
        ...nextDetails,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.error("Failed to update meal plan details:", error);
    }
  };

  const selectMealPlan = async (planId) => {
    if (!db || !user?.uid) {
      return;
    }

    const selectedPlan = mealPlans.find((plan) => plan.id === planId);
    if (!selectedPlan) {
      return;
    }

    setActivePlanId(planId);
    setMeals(selectedPlan.meals);
    persistMealsToLocalStorage(selectedPlan.meals);

    const nextSettings = {
      mealDividers: restoreMealDividers(user.uid, planId, selectedPlan.mealDividers),
      calorieGoal: normalizePositiveNumber(
        selectedPlan.calorieGoal,
        DEFAULT_CALORIE_GOAL,
      ),
      prepDays: normalizePositiveInteger(
        selectedPlan.prepDays,
        DEFAULT_PREP_DAYS,
      ),
    };

    applySettingsLocally(nextSettings);
    applyCatalogLocally(normalizeFoodGroupCatalog(selectedPlan.catalog));
    setIsInitialPlanSetupRequired(false);

    try {
      await setDoc(
        doc(db, "users", user.uid),
        {
          activePlanId: planId,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      console.error("Failed to set active meal plan:", error);
    }
  };

  const deleteMealPlan = async (planId) => {
    if (!db || !user?.uid) {
      return;
    }

    const nextMealPlans = mealPlans.filter((plan) => plan.id !== planId);

    try {
      await deleteDoc(doc(db, "users", user.uid, "mealPlans", planId));
      setMealPlans(nextMealPlans);

      if (activePlanId !== planId) {
        return;
      }

      if (nextMealPlans.length === 0) {
        setActivePlanId(null);
        setIsInitialPlanSetupRequired(true);

        await setDoc(
          doc(db, "users", user.uid),
          {
            activePlanId: null,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
        return;
      }

      const nextActivePlan = [...nextMealPlans].sort(comparePlansByRecent)[0];
      await selectMealPlan(nextActivePlan.id);
    } catch (error) {
      console.error("Failed to delete meal plan:", error);
    }
  };

  const syncWithGoogle = async () => {
    const authDependencies = await ensureAuthReady();
    if (!authDependencies) {
      console.warn(
        "Firebase auth is not configured. Add VITE_FIREBASE_* env vars to enable sign-in.",
      );
      return false;
    }

    try {
      await authDependencies.signInWithPopup(
        authDependencies.auth,
        authDependencies.googleProvider,
      );
      setAuthRestoreMarker(true);
      return true;
    } catch (error) {
      console.error("Sign-in failed:", error);
      return false;
    }
  };

  const signOutUser = async () => {
    const authDependencies = authRuntimeRef.current;
    if (!authDependencies) {
      return false;
    }

    try {
      await authDependencies.signOut(authDependencies.auth);
      setAuthRestoreMarker(false);
      return true;
    } catch (error) {
      console.error("Sign-out failed:", error);
      return false;
    }
  };

  return {
    user,
    meals,
    setMeals: updateMeals,
    mealDividers: settings.mealDividers,
    toggleMealDivider,
    canEditMealDividers: !isPlansLoading && (!user || Boolean(activePlanId)),
    dividerSyncError: Boolean(user?.uid && activePlanId &&
      dividerSyncFailure === dividerSaveKey(user.uid, activePlanId)),
    retryDividerSync: () => {
      if (user?.uid && activePlanId) void syncPendingDividers(user.uid, activePlanId);
    },
    calorieGoal: settings.calorieGoal,
    prepDays: settings.prepDays,
    setCalorieGoal,
    setPrepDays,
    foodGroups,
    allFoodGroups,
    addFoodGroup,
    updateFoodGroup,
    deleteFoodGroup,
    setFoodGroupHidden,
    moveFoodGroup,
    getFoodGroupUsage,
    mealPlans,
    activePlanId,
    isPlansLoading,
    isInitialPlanSetupRequired,
    createMealPlan,
    updateMealPlanDetails,
    selectMealPlan,
    deleteMealPlan,
    syncWithGoogle,
    signOutUser,
  };
}
