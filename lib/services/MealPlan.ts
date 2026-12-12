import { getSupabaseClient } from "@/lib/supabase/client";
import { MealPlanEntry } from "@/types/MealPlan";

// Module-level cache keyed by userId + week_start_date to prevent cross-user leaks
const mealPlanCache = new Map<string, MealPlanEntry[]>();
// Mutation generation counter per user/week - incremented on each upsert/update/delete
const cacheGeneration = new Map<string, number>();

// Track pending GET requests to invalidate them on mutation
// Map<cacheKey, Set<generationAtStart>>
const pendingReads = new Map<string, Set<number>>();

function cacheKey(userId: string, weekStart: string): string {
  return `${userId}:${weekStart}`;
}

function getGeneration(key: string): number {
  return cacheGeneration.get(key) ?? 0;
}

function incrementGeneration(key: string): void {
  cacheGeneration.set(key, getGeneration(key) + 1);
  // Also increment generation for any pending reads of this key
  const pending = pendingReads.get(key);
  if (pending) {
    for (const gen of pending) {
      cacheGeneration.set(`${key}:pending:${gen}`, getGeneration(`${key}:pending:${gen}`) + 1);
    }
  }
}

// Register a pending read for a key
function registerPendingRead(key: string, generation: number): void {
  if (!pendingReads.has(key)) {
    pendingReads.set(key, new Set());
  }
  pendingReads.get(key)!.add(generation);
}

// Unregister a pending read
function unregisterPendingRead(key: string, generation: number): void {
  const pending = pendingReads.get(key);
  if (pending) {
    pending.delete(generation);
    if (pending.size === 0) {
      pendingReads.delete(key);
    }
  }
}

/**
 * Clears the locally cached meal plans.
 * Should be called upon user logout to prevent data leaking between sessions.
 */
export function clearMealPlanCache() {
  mealPlanCache.clear();
  cacheGeneration.clear();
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
  
  // Return cached data if available and not forced refresh
  if (!forceRefresh && mealPlanCache.has(key)) {
    return mealPlanCache.get(key)!;
  }

  // Capture generation before fetch to detect mutations during request
  const generationAtStart = getGeneration(key);
  
  // Register this pending read
  registerPendingRead(key, generationAtStart);

  try {
    const res = await fetch(`/api/meal-plans?week_start=${weekStart}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${refreshToken.data.session?.access_token}`,
      },
    });

    if (!res.ok) {
      // surface the status + API message so a bad week_start / auth failure is
      // diagnosable instead of a generic "failed to fetch"
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Failed to fetch meal plan (${res.status} ${res.statusText})${detail ? `: ${detail}` : ""}`
      );
    }

    const data = await res.json();
    
    // Unregister pending read
    unregisterPendingRead(key, generationAtStart);
    
    // If a mutation occurred during the fetch, the generation will have changed.
    // Don't return stale data - throw to let caller handle retry.
    if (getGeneration(key) !== generationAtStart) {
      throw new Error("Meal plan data changed during fetch, please retry");
    }
    
    // Safe to cache and return
    mealPlanCache.set(key, data.entries);
    
    return data.entries;
  } catch (error) {
    // Unregister pending read on error too
    unregisterPendingRead(key, generationAtStart);
    throw error;
  }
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

  // Invalidate cache for this user + week by incrementing generation
  const userId = refreshToken.data.session.user.id;
  const key = cacheKey(userId, entry.week_start_date);
  mealPlanCache.delete(key);
  incrementGeneration(key);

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

  const updatedEntry = (await res.json()).entry;
  
  // Invalidate cache for this user + week by incrementing generation
  // Use the returned entry's week to target the specific cache key
  const userId = refreshToken.data.session.user.id;
  const key = cacheKey(userId, updatedEntry.week_start_date);
  mealPlanCache.delete(key);
  incrementGeneration(key);
  
  // Also invalidate any pending reads for this key that haven't completed yet
  const pending = pendingReads.get(key);
  if (pending) {
    for (const gen of pending) {
      cacheGeneration.set(`${key}:pending:${gen}`, getGeneration(`${key}:pending:${gen}`) + 1);
    }
  }

  return updatedEntry;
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

  // Invalidate cache for this user - we don't know the week from DELETE response,
  // so invalidate all weeks for this user (both cached and pending-read weeks)
  const userId = refreshToken.data.session.user.id;
  const userPrefix = `${userId}:`;

  // Invalidate cached weeks
  for (const key of mealPlanCache.keys()) {
    if (key.startsWith(userPrefix)) {
      mealPlanCache.delete(key);
      incrementGeneration(key);
    }
  }

  // Invalidate pending reads for uncached weeks (keys in pendingReads but not in mealPlanCache)
  for (const key of pendingReads.keys()) {
    if (key.startsWith(userPrefix)) {
      const pending = pendingReads.get(key);
      if (pending) {
        for (const gen of pending) {
          cacheGeneration.set(`${key}:pending:${gen}`, getGeneration(`${key}:pending:${gen}`) + 1);
        }
      }
    }
  }
}