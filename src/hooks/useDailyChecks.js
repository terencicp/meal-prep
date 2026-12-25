import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";
import {
  LOCAL_STORAGE_DAILY_CHECKS_KEY,
  LOCAL_STORAGE_PREP_STATE_KEY,
} from "../data/constants";
import {
  addPendingChecks,
  applyCheckChanges,
  flushPendingChecks,
  readSavedChecks,
  removeSavedChecks,
  restoreDailyChecks,
  summarizeChecks,
} from "../data/dailyChecks";
import { getLocalDateKey } from "../data/dates";

const PENDING_DAYS_KEPT = 7;

function loadStore() {
  const read = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch (error) {
      console.error(`Failed to read ${key} from localStorage:`, error);
      return null;
    }
  };
  return restoreDailyChecks(
    read(LOCAL_STORAGE_DAILY_CHECKS_KEY),
    read(LOCAL_STORAGE_PREP_STATE_KEY),
    getLocalDateKey(),
    getLocalDateKey(-PENDING_DAYS_KEPT),
  );
}

function persistStore(store) {
  try {
    localStorage.setItem(LOCAL_STORAGE_DAILY_CHECKS_KEY, JSON.stringify(store));
  } catch (error) {
    console.error("Failed to save checks to localStorage:", error);
  }
}

// The foods checked on `dateKey`, shared by every device on the account through
// that day's tracker doc. What's on screen is the last saved checks plus the
// changes this device hasn't saved yet. A new day has its own doc, so checks
// start empty without anything having to reset them.
//
// `isReady` is true once the account's active plan is loaded: adherence depends
// on its meals, so nothing is saved before that.
export function useDailyChecks({
  userId,
  isReady,
  dateKey,
  meals,
  visibleFoodIds,
  onDaySaved,
}) {
  const [store, setStore] = useState(loadStore);
  const storeRef = useRef(store);
  const planRef = useRef({ meals, visibleFoodIds });
  const savedDayRef = useRef(null);
  const [savedDayKey, setSavedDayKey] = useState(null);
  const isFlushingRef = useRef(false);
  const canSync = Boolean(db && userId && isReady);

  useLayoutEffect(() => {
    planRef.current = { meals, visibleFoodIds };
  }, [meals, visibleFoodIds]);

  // Also moves checks out of the older prep state on the first run.
  useEffect(() => {
    persistStore(storeRef.current);
  }, []);

  const updateStore = useCallback((changes) => {
    storeRef.current = { ...storeRef.current, ...changes };
    setStore(storeRef.current);
    persistStore(storeRef.current);
  }, []);

  const flush = useCallback(async () => {
    if (!canSync || isFlushingRef.current) {
      return;
    }

    isFlushingRef.current = true;
    try {
      await flushPendingChecks({
        getPending: () => storeRef.current.pending,
        // A transaction reads the day first, so checks made on another device
        // are merged with instead of overwritten.
        saveDay: (day, changes) => {
          const dayRef = doc(db, "users", userId, "tracker", day);
          return runTransaction(db, async (transaction) => {
            const snapshot = await transaction.get(dayRef);
            const summary = summarizeChecks(
              planRef.current.meals,
              applyCheckChanges(readSavedChecks(snapshot.data()), changes),
              planRef.current.visibleFoodIds,
            );
            transaction.set(dayRef, {
              dateKey: day,
              ...summary,
              updatedAt: serverTimestamp(),
            });
            return summary;
          });
        },
        onSaved: (day, sent, summary) => {
          const pending = removeSavedChecks(storeRef.current.pending, day, sent);
          if (day === getLocalDateKey()) {
            savedDayRef.current = summary;
            updateStore({
              pending,
              savedDateKey: day,
              saved: readSavedChecks(summary),
            });
          } else {
            updateStore({ pending });
          }
          onDaySaved(day, summary);
        },
      });
    } catch (error) {
      console.error("Failed to sync checks; they stay on this device:", error);
    } finally {
      isFlushingRef.current = false;
    }
  }, [canSync, userId, onDaySaved, updateStore]);

  useEffect(() => {
    if (!canSync) {
      return;
    }

    const retry = () => void flush();
    retry();
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
    };
  }, [canSync, flush]);

  useEffect(() => {
    if (!canSync) {
      return;
    }

    return onSnapshot(
      doc(db, "users", userId, "tracker", dateKey),
      { includeMetadataChanges: true },
      (snapshot) => {
        // Offline, a day that was never read looks like one without checks.
        if (snapshot.metadata.fromCache) {
          return;
        }
        const day = snapshot.data() || null;
        savedDayRef.current = day;
        updateStore({ savedDateKey: dateKey, saved: readSavedChecks(day) });
        setSavedDayKey(`${userId}/${dateKey}`);
      },
      (error) => console.error("Failed to follow today's checks:", error),
    );
  }, [canSync, userId, dateKey, updateStore]);

  // Editing or switching the plan changes the day's adherence. This doesn't run
  // when another device saves, or two devices on different plans would keep
  // correcting each other.
  const isDayLoaded = canSync && savedDayKey === `${userId}/${dateKey}`;
  useEffect(() => {
    const day = savedDayRef.current;
    const checks = readSavedChecks(day);
    if (!isDayLoaded || Object.keys(checks).length === 0) {
      return;
    }

    const summary = summarizeChecks(meals, checks, visibleFoodIds);
    if (
      summary.totalItems !== day.totalItems ||
      summary.checkedItems !== day.checkedItems
    ) {
      const { pending } = storeRef.current;
      updateStore({ pending: { ...pending, [dateKey]: { ...pending[dateKey] } } });
      void flush();
    }
  }, [isDayLoaded, dateKey, meals, visibleFoodIds, flush, updateStore]);

  const setFoodsChecked = (mealName, foodIds, isChecked) => {
    updateStore({
      pending: addPendingChecks(
        storeRef.current.pending,
        dateKey,
        mealName,
        foodIds,
        isChecked,
      ),
    });
    void flush();
  };

  const checkedItemsByMeal = useMemo(
    () =>
      applyCheckChanges(
        store.savedDateKey === dateKey ? store.saved : {},
        store.pending[dateKey],
      ),
    [store, dateKey],
  );

  return { checkedItemsByMeal, setFoodsChecked };
}
