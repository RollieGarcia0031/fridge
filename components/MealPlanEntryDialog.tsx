"use client";

import { useEffect, useState, useRef } from "react";
import { IoIosCloseCircleOutline } from "react-icons/io";
import { Oval } from "react-loader-spinner";
import { toast } from "react-toastify";
import { useDashboardContext } from "@/context/DashboardContext";
import { getSavedRecipes } from "@/lib/services/Recipes";
import { MealPlanEntry } from "@/types/MealPlan";

interface MealPlanEntryDialogProps {
  /** The day of week (0=Sun .. 6=Sat) */
  dayOfWeek: number;
  /** The meal type */
  mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  /** Existing entry to edit, or null for new entry */
  entry: MealPlanEntry | null;
  /** The week start date (YYYY-MM-DD) captured when dialog opened */
  weekStart: string;
  /** Callback when dialog is closed (saved or cancelled) */
  onClose: (requestingInstanceId?: number) => void;
  /** Unique instance ID to prevent stale completions from closing the wrong dialog */
  instanceId: number;
}

const DAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MEAL_TYPE_LABELS: Record<string, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
};

export default function MealPlanEntryDialog({ dayOfWeek, mealType, entry, weekStart, onClose, instanceId }: MealPlanEntryDialogProps) {
  const { 
    generateRecipeNow, 
    addMealPlanEntry, 
    updateMealPlanEntry, 
    deleteMealPlanEntry
  } = useDashboardContext()!;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const { accountEpoch } = useDashboardContext()!;
  const [savedRecipes, setSavedRecipes] = useState<SavedRecipe[]>([]);
  const [isLoadingRecipes, setIsLoadingRecipes] = useState(false);
  const [recipesError, setRecipesError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(entry?.recipe_id ?? null);
  const [servings, setServings] = useState(entry?.servings ?? 1);
  const [notes, setNotes] = useState(entry?.notes ?? "");
  // Track epoch at mount to detect account changes while dialog is open
  const epochAtMountRef = useRef(accountEpoch);
  // Track generation epoch for cross-account protection
  const generationEpochRef = useRef<number | undefined>(undefined);
  // Track current instance ID for stale completion protection
  const dialogStateRef = useRef<{ instanceId: number }>({ instanceId: 0 });

  // Update instanceId ref when it changes
  useEffect(() => {
    dialogStateRef.current = { instanceId };
  }, [instanceId]);

  // Open dialog modally when it mounts
  useEffect(() => {
    dialogRef.current?.showModal();
    return () => {
      dialogRef.current?.close();
    };
  }, []);

  // Load saved recipes on mount
  useEffect(() => {
    async function loadRecipes() {
      setIsLoadingRecipes(true);
      setRecipesError(null);
      try {
        const data = await getSavedRecipes();
        setSavedRecipes(data);
      } catch (error) {
        console.error(error);
        setRecipesError(error instanceof Error ? error.message : "Failed to load recipes");
      } finally {
        setIsLoadingRecipes(false);
      }
    }
    loadRecipes();
  }, []);

  // Dismiss dialog if account changes while open (prevents cross-account draft submission)
  useEffect(() => {
    if (dialogRef.current?.open && accountEpoch !== epochAtMountRef.current) {
      dialogRef.current.close();
      onClose();
    }
  }, [accountEpoch, onClose]);

  const handleRetryRecipes = () => {
    async function loadRecipes() {
      setIsLoadingRecipes(true);
      setRecipesError(null);
      try {
        const data = await getSavedRecipes();
        setSavedRecipes(data);
      } catch (error) {
        console.error(error);
        setRecipesError(error instanceof Error ? error.message : "Failed to load recipes");
      } finally {
        setIsLoadingRecipes(false);
      }
    }
    loadRecipes();
  };

  const handleSave = async () => {
    // For new entries, a recipe must be selected
    // For existing entries, user can just update servings/notes without changing recipe
    const isNewEntry = !entry;
    const isChangingRecipe = selectedRecipeId !== (entry?.recipe_id ?? null);
    
    if (isNewEntry && !selectedRecipeId) {
      toast.error("Please select a recipe");
      return;
    }

    // Capture account epoch at start to prevent stale saves after auth change
    const epochAtStart = accountEpoch;

    try {
      setIsSaving(true);

      const resolvedWeekStart = entry?.week_start_date ?? weekStart;
      
      // Normalize servings to integer (API requires positive integer)
      const normalizedServings = Math.round(Math.max(1, servings));
      
      // Handle edit without recipe change first - skip recipe lookup entirely
      if (entry && !isChangingRecipe) {
        // Validate account hasn't changed during the edit
        if (epochAtStart !== accountEpoch) {
          toast.error("Session changed, please try again");
          return;
        }
        await updateMealPlanEntry(entry.id, { servings: normalizedServings, notes: notes || null });
        toast.success("Meal plan updated");
        onClose();
        return;
      }

      let recipeId: string | null = null;
      let recipe: Recipe | null = null;
      
      if (selectedRecipeId === "generate") {
        // Generate new recipe
        const generationResult = await generateRecipeNow();
        const recipeFromGen = generationResult.recipe;
        const generationEpoch = generationResult.generationEpoch;
        // Validate account hasn't changed during generation
        if (epochAtStart !== accountEpoch) {
          toast.error("Session changed, please try again");
          return;
        }
        // Dialog may have been closed by account change effect - check if still open
        if (!dialogRef.current?.open) {
          return;
        }
        if (!recipeFromGen) {
          toast.error("Failed to generate recipe");
          return;
        }
        recipe = recipeFromGen;
        recipeId = null;
        // Store generation epoch to pass to addMealPlanEntry for cross-account protection
        generationEpochRef.current = generationEpoch;
      } else if (selectedRecipeId) {
        // Use selected saved recipe
        const found = savedRecipes.find(r => r.id === selectedRecipeId);
        if (!found) {
          toast.error("Recipe not found");
          return;
        }
        recipe = found;
        recipeId = found.id;
      } else if (entry) {
        // "Keep current recipe" or editing without changing recipe - preserve existing recipe_json
        recipeId = entry.recipe_id;
        recipe = entry.recipe_json;
      }

      if (!recipe) {
        toast.error("Recipe data missing");
        return;
      }

      // Final account epoch check before mutation
      if (epochAtStart !== accountEpoch) {
        toast.error("Session changed, please try again");
        return;
      }

      const entryData = {
        week_start_date: resolvedWeekStart,
        day_of_week: dayOfWeek,
        meal_type: mealType,
        recipe_id: recipeId,
        recipe_name: recipe.recipe_name,
        recipe_json: recipe,
        servings: normalizedServings,
        notes: notes || null,
      };

      if (entry) {
        // Recipe changed - upsert
        await addMealPlanEntry(entryData, generationEpochRef.current);
        toast.success("Meal plan updated");
      } else {
        // New entry
        await addMealPlanEntry(entryData, generationEpochRef.current);
        toast.success("Meal added to plan");
      }
      // Verify this dialog instance still owns the active dialog before closing
      if (dialogStateRef.current?.instanceId === instanceId) {
        onClose(instanceId);
      }
    } catch (error) {
      console.error(error);
      toast.error("Failed to save meal plan entry");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!entry) return;
    try {
      setIsSaving(true);
      await deleteMealPlanEntry(entry.id);
      toast.success("Meal removed from plan");
      // Verify this dialog instance still owns the active dialog before closing
      if (dialogStateRef.current?.instanceId === instanceId) {
        onClose(instanceId);
      }
    } catch (error) {
      console.error(error);
      toast.error("Failed to delete meal plan entry");
    } finally {
      setIsSaving(false);
    }
  };

  // Handle native cancellation (Escape key) - prevent closing while saving
  const handleCancel = (e: React.SyntheticEvent<HTMLDialogElement>) => {
    if (isSaving) {
      e.preventDefault();
    } else {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="m-0 bg-transparent p-0 w-full max-w-xl"
      onCancel={handleCancel}
      aria-labelledby="dialog-title"
    >
      <div className="fixed inset-0 bg-black/60 z-[-1]" onClick={isSaving ? () => {} : () => onClose()} />
      <div className="card m-4 sm:m-auto p-6 bg-bg-card shadow-2xl border-white/10 max-h-[90dvh] flex flex-col gap-6 overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div className="space-y-1">
            <h2 id="dialog-title" className="flex items-center gap-3">
              <span className="w-1.5 h-6 bg-accent rounded-full" />
              {entry ? "Edit Meal" : "Add Meal"}
            </h2>
            <p className="text-text-muted text-sm">
              {DAY_LABELS[dayOfWeek]} · {MEAL_TYPE_LABELS[mealType]}
            </p>
          </div>
          <button
            onClick={isSaving ? () => {} : () => onClose()}
            disabled={isSaving}
            aria-label="Close meal dialog"
            className="p-2 -mr-2 text-text-muted hover:text-red-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <IoIosCloseCircleOutline className="text-3xl" />
          </button>
        </div>

        {/* Form */}
        <div className="flex-1 overflow-y-auto pr-1 -mr-1 space-y-4">
          {/* Recipe Selection */}
          <div className="space-y-3">
            <label className="text-[10px] font-bold uppercase tracking-widest text-text-muted block">
              Recipe
            </label>
            
            <div className="space-y-2">
              {/* Generate New Option */}
              <button
                type="button"
                onClick={() => setSelectedRecipeId("generate")}
                disabled={isSaving}
                aria-pressed={selectedRecipeId === "generate"}
                className={`w-full flex items-center gap-3 p-3 rounded-lg transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed ${
                  selectedRecipeId === "generate"
                    ? "bg-primary/5 border-primary"
                    : "bg-primary/10 border-primary/30 hover:bg-primary/20"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center text-primary shrink-0">
                  ⚡
                </div>
                <div className="flex-1 min-w-0">
                  <span className="font-medium text-text">Generate new recipe with AI</span>
                  <span className="text-xs text-text-muted block">Creates a new dish based on your fridge & filters</span>
                </div>
              </button>

              {/* Keep Current Recipe Option - for existing meals with any recipe (saved or generated) */}
              {entry && entry.recipe_json && (
                <button
                  type="button"
                  onClick={() => setSelectedRecipeId(entry.recipe_id ?? null)}
                  disabled={isSaving}
                  aria-pressed={selectedRecipeId === (entry.recipe_id ?? null)}
                  className={`w-full flex items-center gap-3 p-3 rounded-lg transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed ${
                    selectedRecipeId === (entry.recipe_id ?? null)
                      ? "bg-accent/5 border-accent"
                      : "bg-accent/10 border-accent/30 hover:bg-accent/20"
                  }`}
                >
                  <div className="w-8 h-8 rounded-lg bg-accent/20 flex items-center justify-center text-accent shrink-0">
                    ↩
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="font-medium text-text">Keep current recipe</span>
                    <span className="text-xs text-text-muted block">
                      {entry.recipe_id
                        ? "Retain the saved recipe for this meal"
                        : "Retain the generated recipe for this meal"}
                    </span>
                  </div>
                </button>
              )}

              {/* Saved Recipes */}
              {isLoadingRecipes ? (
                <div className="flex items-center justify-center py-4">
                  <Oval visible height="24" width="24" color="var(--primary)" />
                </div>
              ) : recipesError ? (
                <div className="text-center py-4 space-y-2">
                  <p className="text-text-muted text-sm">
                    Failed to load saved recipes: {recipesError}
                  </p>
                  <button
                    onClick={handleRetryRecipes}
                    disabled={isSaving}
                    className="px-4 py-2 bg-primary text-primary-foreground rounded-lg font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Retry
                  </button>
                </div>
              ) : savedRecipes.length === 0 ? (
                <p className="text-text-muted text-sm text-center py-4">
                  No saved recipes yet. Save a recipe from the suggestions or recipe page first.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {savedRecipes.map((saved) => (
                    <label
                      key={saved.id}
                      className={`flex items-center gap-3 p-3 bg-bg-subtle/50 border rounded-lg cursor-pointer transition-colors ${
                        selectedRecipeId === saved.id
                          ? "border-primary bg-primary/5"
                          : "border-border hover:border-primary/40"
                      }`}
                    >
                      <input
                        type="radio"
                        name="recipe"
                        value={saved.id}
                        checked={selectedRecipeId === saved.id}
                        onChange={() => setSelectedRecipeId(saved.id)}
                        disabled={isSaving}
                        className="w-4 h-4 shrink-0 accent-primary cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      />
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <span className="font-medium text-sm truncate block">{saved.recipe_name}</span>
                        <span className="text-xs text-text-muted truncate block">
                          {saved.ingredients.length} ingredient{saved.ingredients.length !== 1 ? "s" : ""}
                          {saved.instructions !== null ? " · full recipe" : ""}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Servings */}
          <div className="space-y-2">
            <label htmlFor="meal-servings" className="text-[10px] font-bold uppercase tracking-widest text-text-muted block">
              Servings
            </label>
            <input
              id="meal-servings"
              type="number"
              min={1}
              max={20}
              value={servings}
              onChange={(e) => setServings(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
              disabled={isSaving}
              className="w-full h-10 px-3 text-sm bg-bg-subtle border border-border rounded-lg focus:border-primary focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          {/* Notes */}
          <div className="space-y-2">
            <label htmlFor="meal-notes" className="text-[10px] font-bold uppercase tracking-widest text-text-muted block">
              Notes (optional)
            </label>
            <textarea
              id="meal-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., prep night before, double batch for leftovers..."
              rows={3}
              maxLength={2000}
              disabled={isSaving}
              className="w-full h-24 px-3 py-2 text-sm bg-bg-subtle border border-border rounded-lg focus:border-primary focus:outline-none resize-none disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-3 pt-4 border-t border-border/50">
          {entry && (
            <button
              onClick={handleDelete}
              disabled={isSaving}
              className="btn btn-ghost flex-1 h-10 text-red-500 hover:bg-red-500/10"
            >
              Delete
            </button>
          )}
          <button
            onClick={() => onClose()}
            disabled={isSaving}
            className="btn btn-ghost flex-1 h-10"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isSaving || (!entry && !selectedRecipeId)}
            className="btn btn-primary flex-1 h-10"
          >
            {isSaving ? (
              <span className="flex items-center gap-2">
                <Oval visible height="16" width="16" color="currentColor" />
                Saving...
              </span>
            ) : entry ? (
              "Save Changes"
            ) : (
              "Add to Plan"
            )}
          </button>
        </div>
      </div>
    </dialog>
  );
}