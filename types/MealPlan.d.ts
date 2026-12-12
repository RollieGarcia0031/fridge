import { Recipe } from "./Recipe";

export interface MealPlanEntry {
  id: string;
  week_start_date: string;      // ISO date (YYYY-MM-DD) of week's Monday
  day_of_week: number;          // 0=Sun .. 6=Sat
  meal_type: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  recipe_id: string | null;
  recipe_name: string;
  recipe_json: Recipe;          // reuse existing Recipe type from Recipe.d.ts
  servings: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}