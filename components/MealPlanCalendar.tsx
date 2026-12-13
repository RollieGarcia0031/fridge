"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { IoChevronBack, IoChevronForward, IoCalendarOutline, IoAddCircleOutline } from "react-icons/io5";
import { TailSpin } from "react-loader-spinner";
import { AnimatePresence } from "framer-motion";
import { useDashboardContext } from "@/context/DashboardContext";
import MealPlanEntryDialog from "./MealPlanEntryDialog";
import { MealPlanEntry } from "@/types/MealPlan";
import { getMondayISO } from "@/lib/date";

const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
const MEAL_TYPE_LABELS: Record<string, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
};
const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_LABELS_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function getWeekStartDate(weekStart: string): Date {
  return new Date(weekStart + "T00:00:00");
}

function formatWeekRange(weekStart: string): string {
  const start = getWeekStartDate(weekStart);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  return `${start.toLocaleDateString("en-US", options)} – ${end.toLocaleDateString("en-US", options)}`;
}

function isCurrentWeek(weekStart: string): boolean {
  return weekStart === getMondayISO();
}

export default function MealPlanCalendar() {
  const {
    mealPlanEntries,
    isLoadingMealPlan,
    mealPlanError,
    setMealPlanError,
    currentWeekStart,
    navigateWeek,
    fetchMealPlan,
    goToCurrentWeek,
  } = useDashboardContext()!;

  const [dialogState, setDialogState] = useState<{
    open: boolean;
    dayOfWeek: number;
    mealType: string;
    entry: MealPlanEntry | null;
    weekStart: string;
    instanceId: number;
  }>({
    open: false,
    dayOfWeek: 0,
    mealType: "breakfast",
    entry: null,
    weekStart: "",
    instanceId: 0,
  });

  // Track which week fetch is current using request ID pattern to prevent race conditions
  const fetchRequestIdRef = useRef(0);
  const isCurrentWeekLoadingRef = useRef(false);
  // Incrementing counter for dialog instance identity
  const dialogInstanceIdRef = useRef(0);

  // Fetch meal plan when week changes
  useEffect(() => {
    const requestId = ++fetchRequestIdRef.current;
    isCurrentWeekLoadingRef.current = true;
    fetchMealPlan(currentWeekStart).finally(() => {
      // Only clear if this is still the latest request
      if (requestId === fetchRequestIdRef.current) {
        isCurrentWeekLoadingRef.current = false;
      }
    });
  }, [currentWeekStart, fetchMealPlan]);

  // Helper to find entry for a specific day/meal
  const getEntry = (dayOfWeek: number, mealType: string): MealPlanEntry | undefined => {
    // Convert display index (0=Mon) back to 0=Sun
    const dbDayOfWeek = (dayOfWeek + 1) % 7;
    return mealPlanEntries.find(e => 
      e.week_start_date === currentWeekStart &&
      e.day_of_week === dbDayOfWeek && 
      e.meal_type === mealType
    );
  };

  const handleCellClick = (dayOfWeek: number, mealType: string) => {
    // Don't allow editing when meal plan failed to load or is loading - prevents
    // overwriting unloaded meals with upserts to the same week/day/meal key
    // Also check isCurrentWeekLoadingRef to prevent race condition during week navigation
    if (mealPlanError || isLoadingMealPlan || isCurrentWeekLoadingRef.current) return;
    
    const entry = getEntry(dayOfWeek, mealType);
    // Extra guard: ensure entry belongs to current week (should always pass due to getEntry filter)
    if (entry && entry.week_start_date !== currentWeekStart) return;
    
    const instanceId = ++dialogInstanceIdRef.current;
    setDialogState({
      open: true,
      dayOfWeek: (dayOfWeek + 1) % 7, // Convert back to 0=Sun for storage
      mealType,
      entry: entry ?? null,
      weekStart: currentWeekStart, // Capture current week to prevent save-to-wrong-week
      instanceId,
    });
  };

  const handleDialogClose = (requestingInstanceId?: number) => {
    setDialogState(prev => {
      // Only close if the requesting instance matches the active dialog
      if (requestingInstanceId !== undefined && prev.instanceId !== requestingInstanceId) {
        return prev;
      }
      return { open: false, dayOfWeek: 0, mealType: "breakfast", entry: null, weekStart: "", instanceId: 0 };
    });
  };

  return (
    <div className="card p-6 bg-bg-card border-white/10 flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigateWeek(-1)}
            className="p-2 bg-bg-subtle border border-border rounded-lg hover:border-primary/40 hover:bg-bg-subtle/50 transition-colors"
            aria-label="Previous week"
          >
            <IoChevronBack className="text-lg text-text" />
          </button>
          
          <div className="text-center flex-1">
            <div className="flex items-center justify-center gap-2 mb-1">
              <IoCalendarOutline className="text-text-muted" />
              <span className="font-semibold text-text">{formatWeekRange(currentWeekStart)}</span>
            </div>
            {isCurrentWeek(currentWeekStart) && (
              <span className="text-[10px] font-bold uppercase tracking-widest bg-accent/15 text-accent px-2 py-0.5 rounded-full">
                This Week
              </span>
            )}
          </div>

          <button
            onClick={() => navigateWeek(1)}
            className="p-2 bg-bg-subtle border border-border rounded-lg hover:border-primary/40 hover:bg-bg-subtle/50 transition-colors"
            aria-label="Next week"
          >
            <IoChevronForward className="text-lg text-text" />
          </button>
        </div>

        <button
          onClick={goToCurrentWeek}
          disabled={isCurrentWeek(currentWeekStart)}
          className="text-[10px] font-bold uppercase tracking-widest text-primary hover:text-primary/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors px-2 py-1"
        >
          Today
        </button>
      </div>

      {/* Loading State */}
      {isLoadingMealPlan && mealPlanEntries.length === 0 && (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-full bg-bg-subtle flex items-center justify-center text-2xl mx-auto">
              📅
            </div>
            <p className="text-text-muted">Loading meal plan...</p>
          </div>
        </div>
      )}

      {/* Calendar Grid - always rendered to prevent flicker */}
      <div className="flex-1 overflow-auto relative">
        {/* Loading Overlay */}
        {isLoadingMealPlan && (
          <div className="absolute inset-0 bg-bg-card/80 backdrop-blur-sm flex items-center justify-center z-10">
            <div className="text-center space-y-2">
              <TailSpin height="32" width="32" color="var(--primary)" />
              <p className="text-text-muted text-sm">Loading meal plan...</p>
            </div>
          </div>
        )}

        <div className={isLoadingMealPlan ? "pointer-events-none opacity-60" : ""}>
          {/* Day headers */}
          <div className="grid grid-cols-8 gap-1 mb-2">
            {/* Empty corner cell for meal label column */}
            <div className="text-center text-[10px] font-bold uppercase tracking-widest text-text-muted py-2 px-1" />
            {DAY_LABELS.map((day, i) => (
              <div key={i} className="text-center text-[10px] font-bold uppercase tracking-widest text-text-muted py-2 px-1">
                {day}
              </div>
            ))}
          </div>

          {/* Meal rows */}
          <div className="grid grid-cols-8 gap-1">
            {MEAL_TYPES.map((mealType) => (
              <Fragment key={mealType}>
                {/* Meal Type Label */}
                <div className="col-span-1 flex items-center justify-center px-1 py-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-text-muted">
                    {MEAL_TYPE_LABELS[mealType]}
                  </span>
                </div>

                {/* Days for this meal type */}
                {DAY_LABELS.map((_, dayIndex) => {
                  const entry = getEntry(dayIndex, mealType);
                  return (
                    <div key={dayIndex}>
                      <button
                        onClick={() => handleCellClick(dayIndex, mealType)}
                        disabled={isLoadingMealPlan || !!mealPlanError}
                        className={`w-full aspect-square relative p-2 bg-bg-subtle/50 border rounded-lg transition-all hover:border-primary/40 hover:bg-bg-subtle ${
                          entry ? "border-primary/30 bg-primary/5" : "border-border"
                        } ${isLoadingMealPlan || !!mealPlanError ? "opacity-50 cursor-not-allowed" : ""}`}
                        aria-label={entry 
                          ? `${DAY_LABELS_FULL[dayIndex]} ${MEAL_TYPE_LABELS[mealType]}: ${entry.recipe_name}` 
                          : `Add ${MEAL_TYPE_LABELS[mealType].toLowerCase()} for ${DAY_LABELS_FULL[dayIndex]}`}
                        aria-disabled={isLoadingMealPlan || !!mealPlanError}
                      >
                        {entry ? (
                          <div className="h-full flex flex-col justify-between">
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-sm truncate">{entry.recipe_name}</span>
                              {entry.servings > 1 && (
                                <span className="text-[10px] font-bold text-text-muted bg-bg-subtle px-1.5 py-0.5 rounded">
                                  ×{entry.servings}
                                </span>
                              )}
                            </div>
                            {entry.notes && (
                              <span className="text-xs text-text-muted truncate line-clamp-1">{entry.notes}</span>
                            )}
                          </div>
                        ) : (
                          <div className="h-full flex items-center justify-center">
                            <IoAddCircleOutline className="text-text-muted/50 text-xl hover:text-primary/80 transition-colors" />
                          </div>
                        )}
                      </button>
                    </div>
                  );
                })}
              </Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* Error State - shown when fetch failed */}
      {mealPlanError && !isLoadingMealPlan && (
        <div className="flex-1 flex flex-col items-center justify-center text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-red-500/10 flex items-center justify-center text-2xl">
            ⚠️
          </div>
          <p className="font-medium text-text">Couldn&apos;t load meal plan</p>
          <p className="text-sm text-text-muted max-w-xs">
            {mealPlanError}
          </p>
          <button
            onClick={() => {
              setMealPlanError(null);
              fetchMealPlan(currentWeekStart);
            }}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-lg font-medium hover:bg-primary/90 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* Empty State - shown when no entries for current week */}
      {mealPlanEntries.length === 0 && !isLoadingMealPlan && !mealPlanError && (
        <div className="flex-1 flex flex-col items-center justify-center text-center opacity-50 space-y-4">
          <div className="w-16 h-16 rounded-full bg-bg-subtle flex items-center justify-center text-2xl">
            📅
          </div>
          <p className="font-medium text-text">No meals planned this week</p>
          <p className="text-sm text-text-muted max-w-xs">
            Click any cell to add a meal from your saved recipes or generate a new one with AI.
          </p>
        </div>
      )}

      {/* Dialog */}
      <AnimatePresence>
        {dialogState.open && (
          <MealPlanEntryDialog
            dayOfWeek={dialogState.dayOfWeek}
            mealType={dialogState.mealType as 'breakfast' | 'lunch' | 'dinner' | 'snack'}
            entry={dialogState.entry}
            weekStart={dialogState.weekStart}
            onClose={handleDialogClose}
            instanceId={dialogState.instanceId}
          />
        )}
      </AnimatePresence>
    </div>
  );
}