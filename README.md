# PrepMaster

PrepMaster is a simple meal planning app focused on calorie awareness.

It helps you:

- Plan portions for each meal of the day: three by default, or anywhere from one to six
- See daily calories and macro totals while you plan
- Set a calorie goal to avoid eating too little or too much
- Follow your plan at each meal in a clean checklist view
- Swap out meal food groups easily for convenience
- Generate a shopping list and compare cost accross supermarkets
- Review your adherence to the diet on a calendar

## Meal planning

The app ships with predefined food groups, and you can add your own. You choose grams for each food group in each meal, and the app calculates calories and macros per meal and daily totals. The planner and settings are saved locally by default, and can sync with Google after logging in.

Hover along the left edge of a meal, between foods, to reveal a subtle split icon. Click it to add or remove a full-width divider and group foods you serve together on the plate. The icons also appear on keyboard focus and stay faintly visible on touch screens. Dividers are shared across every meal in the plan: changing one meal updates them all. They appear in the Eat checklist and save with the plan (including when duplicated). Existing dividers from individual meals are combined into the shared list.

In Eat, foods within a plate group have no lines between them. A single divider separates each group.

Signed-in divider edits are saved locally for the specific account and plan until the account save succeeds. If a save fails, reopening keeps those edits and retries; reconnecting, returning to the app, or the Retry button also retries. A message appears when account syncing fails.

### Firestore rules

The account sync rules are in [`firestore.rules`](firestore.rules), with the deployment path configured in `firebase.json`. Meal plans store shared dividers in the optional `mealDividers` list (up to 60 entries). Rules that omit this field from the meal plan's allowed fields reject divider saves, new plans, and duplicates.

Publish the rules file in Firebase Console under **Firestore Database → Rules**, or use the Firebase CLI:

```sh
firebase deploy --only firestore:rules --project YOUR_FIREBASE_PROJECT_ID
```

Use the same project ID as `VITE_FIREBASE_PROJECT_ID`. Updating or deploying the web app alone does not publish Firestore rules. After publishing, use **Retry** in the planner to sync pending divider edits.

## Food groups

1. Seeds (like rice, oats, lentils, chickpeas, etc.)
2. Starches (like potatoes, sweet potatoes, etc.)
3. Veggies (like broccoli, spinach, bell peppers, etc.)
4. Fruit (like banana, apple, berries, etc.)
5. Avocado
6. Nuts (like almonds, walnuts, cashews, etc.)
7. Meat (or fish)
8. Yogurt
9. Eggs

The `Food groups` button at the bottom of the `Meals` tab opens a modal where you can:

- **Add custom food groups** with a name, description, and calories, carbs, fats and protein per 100 g, plus an optional prep-loss multiplier (how much extra to buy to cover peel and trim — 1 means no loss).
- **Edit or delete any group**, predefined or custom. Changes to a predefined group apply only to the plan you are on, and a new plan starts with the original values.
- **Leave a group off the shopping list** by switching off `Shopping list` in its form, for foods you don't buy every week. It stays in your meals and calories, but not in the `Shop` tab or its price estimate.
- **Hide any group** you are not using right now, predefined or custom, and show it again at any time.
- **Reorder every group** with the up and down arrows. The order applies to the planner, the eating checklist, and the shopping list.

Hiding or deleting a group that still has grams in a meal clears those grams, so totals always match what you see. **Food groups belong to the meal plan you are on**, so a cutting plan and a bulking plan can each have their own list. They are stored locally and sync to your account when you are signed in.

## Meal plans

The `Meal plans` button, next to `Food groups`, lists every plan on your account. Each one holds its own meals, food groups, calorie goal and prep days, and can carry a short description.

- **New plan** starts clean: the predefined food groups, 0 g everywhere, and the default calorie goal.
- **Meals per day** starts at 3 and can be set from 1 to 6 when you create, duplicate or edit a plan. Extra meals are called Meal 4, Meal 5 and Meal 6 until you name them. Lowering the number removes the last meals and their grams.
- **Meal names** can be changed in the same form. Leave one blank to go back to its default name.
- **Meal times** sit next to the names. Eat opens on the meal closest to the current time, so it switches halfway between two meals and leaves room to eat early or late. The default times are 08:00, 13:00, 19:00, 21:00, 22:00 and 23:00. Clear a time to go back to its default.
- **Duplicate plan** copies the plan you are on, food groups and grams included, so you can vary one thing without rebuilding the rest.
- Tap a plan to switch to it, or the pencil to rename it, edit its description, change the number of meals, their names and times, or delete it.

The first time you sign in, the plan you have been building locally is saved as your first meal plan.

## How it works

### 1) Set calorie goal

Start in the `Meals` tab by setting your daily calorie goal, which helps you quickly see whether your planned meals are close to your goal. The bar is black when your meals are within 30 kcal of the goal, and yellow when they are further away.

### 2) Plan meals

Then, set grams for each food group in:

- Breakfast
- Lunch
- Dinner
- Any extra meals your plan has

As you edit grams, PrepMaster recalculates calories, carbs, fats, and protein in real time.

### 3) Eat

The `Eat` tab opens on the current meal, based on the times in your plan, and you can pick any other. It shows a checklist with the amount for each food group. You can also use the substitutions button to swap out food groups. Use the adherence button to track how consistently you've been sticking to your meal plan.

When you are signed in, checked foods sync across your devices and start empty each day. They are saved in that day's `tracker` document along with its adherence. Checks made offline stay on the device, for up to a week, until they can be saved. Substitutions stay on the device where you made them.

### 4) Shop

In the `Shop` tab, choose how many days you are shopping for to get a list of how much to buy per food group. The amounts are raw weights, so they are also what to cook: dry grains before they swell, vegetables before peel and trim come off. It also includes a price tracker to help you find the best deals by comparing the estimated total cost across different stores.

## Deployment

The app is live at <https://meal-preparation.vercel.app/>. Vercel deploys it automatically from GitHub: every push to `main` goes to production, and pushes to other branches get a preview deployment. Firestore rules are not part of this and are [published separately](#firestore-rules).
