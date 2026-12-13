import { getSupabaseClient } from "@/lib/supabase/client";
import { MealPlanEntry } from "@/types/MealPlan";

// Module-level cache keyed by userId + week_start_date to prevent cross-user leaks
const mealPlanCache = new Map<string, MealPlanEntry[]>();
// Mutation generation counter per user/week - incremented on each upsert/update/delete
const cacheGeneration = new Map<string, number>();
// Non-resetting cache epoch - increments on each clearMealPlanCache to prevent
// cleared generations from making invalidated reads valid again
let cacheEpoch = 0;

function getCacheEpoch(): number {
  return cacheEpoch;
}

// Track pending GET requests to invalidate them on mutation
// Map<cacheKey, Map<generationAtStart, requestCount>>
// Uses reference counting so concurrent reads sharing a generation stay registered independently
const pendingReads = new Map<string, Map<number, number>>();

// Generate unique request IDs for pending read tracking
let requestIdCounter = 0;
function nextRequestId(): number {
  return ++requestIdCounter;
}

function cacheKey(userId: string, weekStart: string): string {
  return `${userId}:${weekStart}`;
}

function getGeneration(key: string): number {
  return cacheGeneration.get(key) ?? 0;
}

function incrementGeneration(key: string): void {
  cacheGeneration.set(key, getGeneration(key) + 1);
  // Note: We no longer increment :pending: keys since getMealPlan only checks the main generation key.
  // Pending reads are tracked via pendingReads map with reference counting, and they will be
  // invalidated when the main generation changes (since they capture generation at registration).
}

// Register a pending read for a key
function registerPendingRead(key: string, generation: number): number {
  const requestId = nextRequestId();
  if (!pendingReads.has(key)) {
    pendingReads.set(key, new Map());
  }
  const genMap = pendingReads.get(key)!;
  const count = genMap.get(generation) ?? 0;
  genMap.set(generation, count + 1);
  return requestId;
}

// Unregister a pending read
function unregisterPendingRead(key: string, generation: number): void {
  const genMap = pendingReads.get(key);
  if (genMap) {
    const count = genMap.get(generation) ?? 0;
    if (count <= 1) {
      genMap.delete(generation);
    } else {
      genMap.set(generation, count - 1);
    }
    if (genMap.size === 0) {
      pendingReads.delete(key);
    }
  }
}

/**
 * Clears the locally cached meal plans.
 * Should be called upon user logout to prevent data leaking between sessions.
 * Increments cache epoch so in-flight reads from the old epoch are invalidated.
 */
export function clearMealPlanCache() {
  mealPlanCache.clear();
  cacheGeneration.clear();
  cacheEpoch += 1;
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

  // Capture generation and cache epoch before fetch to detect mutations
  // and cache clears during request
  const generationAtStart = getGeneration(key);
  const epochAtStart = getCacheEpoch();
  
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
    
    // If a mutation occurred during the fetch, the generation will have changed.
    // Don't return stale data - throw to let caller handle retry.
    if (getGeneration(key) !== generationAtStart) {
      throw new Error("Meal plan data changed during fetch, please retry");
    }
    
    // If cache was cleared during fetch (epoch changed), don't cache or return stale data.
    // This prevents a cleared generation from matching an old read's captured generation.
    if (getCacheEpoch() !== epochAtStart) {
      throw new Error("Cache was cleared during fetch, please retry");
    }
    
    // Safe to cache and return
    mealPlanCache.set(key, data.entries);
    
    return data.entries;
  } finally {
    // Unregister exactly once, regardless of success or error path
    unregisterPendingRead(key, generationAtStart);
  }
}

/**
 * Create or update a meal plan entry
 */
export async function upsertMealPlanEntry(entry: Omit<MealPlanEntry, "id" | "created_at" | "updated_at">): Promise<MealPlanEntry> {
  const refreshToken = await getSupabaseClient().auth.getSession();
  if (!refreshToken.data.session) throw new Error("Failed to retrieve session");

  const userId = refreshToken.data.session.user.id;
  const key = cacheKey(userId, entry.week_start_date);

  try {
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
    mealPlanCache.delete(key);
    incrementGeneration(key);

    return (await res.json()).entry;
  } catch (error) {
    // Invalidate on ambiguous failure too (response lost, network error, etc.)
    mealPlanCache.delete(key);
    incrementGeneration(key);
    throw error;
  }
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

  const userId = refreshToken.data.session.user.id;
  const userPrefix = `${userId}:`;

  try {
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
  } catch (error) {
    // Invalidate on ambiguous failure too (response lost, network error, etc.)
    // Since we don't know which week was being updated, invalidate all weeks for this user
    for (const key of mealPlanCache.keys()) {
      if (key.startsWith(userPrefix)) {
        mealPlanCache.delete(key);
        incrementGeneration(key);
      }
    }
    for (const key of pendingReads.keys()) {
      if (key.startsWith(userPrefix)) {
        incrementGeneration(key);
      }
    }
    throw error;
  }
}

/**
 * Delete a meal plan entry
 */
export async function deleteMealPlanEntry(id: string): Promise<void> {
  const refreshToken = await getSupabaseClient().auth.getSession();
  if (!refreshToken.data.session) throw new Error("Failed to retrieve session");

  const userId = refreshToken.data.session.user.id;
  const userPrefix = `${userId}:`;

  try {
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

    // Invalidate cached weeks
    for (const key of mealPlanCache.keys()) {
      if (key.startsWith(userPrefix)) {
        mealPlanCache.delete(key);
        incrementGeneration(key);
      }
    }

    // Invalidate pending reads for uncached weeks (keys in pendingReads but not in mealPlanCache)
    // Use incrementGeneration(key) so getMealPlan's main generation check detects the change
    for (const key of pendingReads.keys()) {
      if (key.startsWith(userPrefix)) {
        incrementGeneration(key);
      }
    }
  } catch (error) {
    // Invalidate on ambiguous failure too (response lost, network error, etc.)
    // Since we don't know which week was being deleted, invalidate all
    for (const key of mealPlanCache.keys()) {
      if (key.startsWith(userPrefix)) {
        mealPlanCache.delete(key);
        incrementGeneration(key);
      }
    }
    for (const key of pendingReads.keys()) {
      if (key.startsWith(userPrefix)) {
        incrementGeneration(key);
      }
    }
    throw error;
  }
}