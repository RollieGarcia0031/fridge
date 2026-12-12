import { getSupabaseClient } from "@/lib/supabase/client";
import { MealPlanEntry } from "@/types/MealPlan";

// Module-level cache keyed by userId + week_start_date to prevent cross-user leaks
const mealPlanCache = new Map<string, MealPlanEntry[]>();

function cacheKey(userId: string, weekStart: string): string {
  return `${userId}:${weekStart}`;
}

/**
 * Clears the locally cached meal plans.
 * Should be called upon user logout to prevent data leaking between sessions.
 */
export function clearMealPlanCache() {
  mealPlanCache.clear();
}

/**
 * Retrieve all meal plan entries for a given week
 * @param weekStart - ISO date string (YYYY-MM-DD) of the week's Monday
 * @param forceRefresh - Whether to bypass the cache and fetch fresh data
 */
export async function getMealPlan(
  weekStart: string,
  forceRefresh = false
): Promise<MealPlanEntry[]> {
  const refreshToken = await getSupabaseClient().auth.getSession();
  const userId = refreshToken.data.session?.user?.id;
  
  if (!userId) throw new Error("No authenticated user");

  const key = cacheKey(userId, weekStart);
  if (!forceRefresh && mealPlanCache.has(key)) {
    return mealPlanCache.get(key)!;
  }

  const res = await fetch(`/api/meal-plans?week_start=${weekStart}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${refreshToken.data.session?.access_token}`,
    },
  });

  if (!res.ok) throw new Error("Failed to fetch meal plan");

  const data = await res.json();
  mealPlanCache.set(key, data.entries);
  return data.entries;
}

/**
 * Create or update a meal plan entry
 */
export async function upsertMealPlanEntry(entry: Omit<MealPlanEntry, "id" | "created_at" | "updated_at">): Promise<MealPlanEntry> {
  const refreshToken = await getSupabaseClient().auth.getSession();
  if (!refreshToken.data.session) throw new Error("Failed to retrieve session");

  const res = await fetch("/api/meal-plans", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${refreshToken.data.session.access_token}`,
    },
    body: JSON.stringify(entry),
  });

  if (!res.ok) throw new Error("Failed to save meal plan entry");

  // Invalidate cache for this user + week
  const userId = refreshToken.data.session.user.id;
  mealPlanCache.delete(cacheKey(userId, entry.week_start_date));

  return (await res.json()).entry;
}

/**
 * Update servings and/or notes for an existing entry
 */
export async function updateMealPlanEntry(
  id: string,
  patch: Partial<Pick<MealPlanEntry, "servings" | "notes">>
): Promise<MealPlanEntry> {
  const refreshToken = await getSupabaseClient().auth.getSession();
  if (!refreshToken.data.session) throw new Error("Failed to retrieve session");

  const res = await fetch("/api/meal-plans", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${refreshToken.data.session.access_token}`,
    },
    body: JSON.stringify({ id, ...patch }),
  });

  if (!res.ok) throw new Error("Failed to update meal plan entry");

  // We don't know the week from the response, so clear all cache for this user
  const userId = refreshToken.data.session.user.id;
  for (const key of mealPlanCache.keys()) {
    if (key.startsWith(`${userId}:`)) {
      mealPlanCache.delete(key);
    }
  }

  return (await res.json()).entry;
}

/**
 * Delete a meal plan entry
 */
export async function deleteMealPlanEntry(id: string): Promise<void> {
  const refreshToken = await getSupabaseClient().auth.getSession();
  if (!refreshToken.data.session) throw new Error("Failed to retrieve session");

  const res = await fetch("/api/meal-plans", {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${refreshToken.data.session.access_token}`,
    },
    body: JSON.stringify({ id }),
  });

  if (!res.ok) throw new Error("Failed to delete meal plan entry");

  // Clear cache for this user
  const userId = refreshToken.data.session.user.id;
  for (const key of mealPlanCache.keys()) {
    if (key.startsWith(`${userId}:`)) {
      mealPlanCache.delete(key);
    }
  }
}