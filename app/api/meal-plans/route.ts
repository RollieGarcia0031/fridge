import { NextResponse } from "next/server";
import { createSupabaseServerClient as supabase } from "@/lib/supabase/server";

const VALID_MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
type MealType = (typeof VALID_MEAL_TYPES)[number];

function isValidMealType(v: unknown): v is MealType {
  return typeof v === "string" && VALID_MEAL_TYPES.includes(v as MealType);
}

function isValidDayOfWeek(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6;
}

function isValidWeekStart(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/**
 * GET /api/meal-plans?week_start=2026-12-07
 * Returns all meal plan entries for the given week (Monday-Sunday)
 */
export async function GET(req: Request) {
  try {
    const bearer = req.headers.get("Authorization");
    if (!bearer) return new NextResponse("No bearer received", { status: 401 });

    const token = bearer.replace("Bearer ", "");
    const {
      data: { user },
      error,
    } = await (await supabase()).auth.getUser(token);

    if (error || !user?.id)
      return new NextResponse("user not found", { status: 401 });

    const url = new URL(req.url);
    const weekStart = url.searchParams.get("week_start");

    if (!weekStart || !isValidWeekStart(weekStart)) {
      return NextResponse.json(
        { error: "week_start query param (YYYY-MM-DD) is required" },
        { status: 400 }
      );
    }

    const { data, error: queryError } = await (await supabase())
      .from("meal_plans")
      .select("*")
      .eq("user_id", user.id)
      .eq("week_start_date", weekStart)
      .order("day_of_week", { ascending: true })
      .order(
        "meal_type",
        { ascending: true }
      );

    if (queryError) throw queryError;

    return NextResponse.json({ entries: data }, { status: 200 });
  } catch (e) {
    console.error(e);
    return new NextResponse("Unknown error occurred", { status: 500 });
  }
}

/**
 * POST /api/meal-plans
 * Creates or updates a meal plan entry (upsert on unique key)
 * Body: { week_start_date, day_of_week, meal_type, recipe_id?, recipe_name, recipe_json, servings?, notes? }
 */
export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new NextResponse(null, { status: 401 });

    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error,
    } = await (await supabase()).auth.getUser(token);
    if (error || !user?.id) return new NextResponse(null, { status: 401 });

    const body = await req.json();
    const {
      week_start_date,
      day_of_week,
      meal_type,
      recipe_id,
      recipe_name,
      recipe_json,
      servings = 1,
      notes,
    } = body;

    // Validation
    if (!isValidWeekStart(week_start_date)) {
      return NextResponse.json(
        { error: "week_start_date (YYYY-MM-DD) is required" },
        { status: 400 }
      );
    }
    if (!isValidDayOfWeek(day_of_week)) {
      return NextResponse.json(
        { error: "day_of_week (0-6) is required" },
        { status: 400 }
      );
    }
    if (!isValidMealType(meal_type)) {
      return NextResponse.json(
        { error: "meal_type must be one of: breakfast, lunch, dinner, snack" },
        { status: 400 }
      );
    }
    if (!recipe_name || typeof recipe_name !== "string") {
      return NextResponse.json(
        { error: "recipe_name is required" },
        { status: 400 }
      );
    }
    if (!recipe_json || typeof recipe_json !== "object") {
      return NextResponse.json(
        { error: "recipe_json is required" },
        { status: 400 }
      );
    }

    const { data, error: upsertError } = await (await supabase())
      .from("meal_plans")
      .upsert(
        {
          user_id: user.id,
          week_start_date,
          day_of_week,
          meal_type,
          recipe_id: recipe_id ?? null,
          recipe_name,
          recipe_json,
          servings: typeof servings === "number" && servings > 0 ? servings : 1,
          notes: notes ?? null,
        },
        { onConflict: "user_id,week_start_date,day_of_week,meal_type" }
      )
      .select("*")
      .single();

    if (upsertError) {
      console.error(upsertError);
      return NextResponse.json({ error: upsertError.message }, { status: 500 });
    }

    return NextResponse.json({ entry: data }, { status: 201 });
  } catch (e) {
    console.error(e);
    let message = "Unknown error occurred";
    if (e instanceof Error) message = e.message;
    return new NextResponse(message, { status: 500 });
  }
}

/**
 * PATCH /api/meal-plans
 * Updates servings and/or notes for an existing entry
 * Body: { id, servings?, notes? }
 */
export async function PATCH(req: Request) {
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new NextResponse(null, { status: 401 });

    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error,
    } = await (await supabase()).auth.getUser(token);
    if (error || !user?.id) return new NextResponse(null, { status: 401 });

    const body = await req.json();
    const { id, servings, notes } = body;

    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};
    if (typeof servings === "number" && servings > 0) updates.servings = servings;
    if (notes !== undefined) updates.notes = notes ?? null;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: "servings or notes must be provided" },
        { status: 400 }
      );
    }

    const { data, error: updateError } = await (await supabase())
      .from("meal_plans")
      .update(updates)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (updateError) {
      console.error(updateError);
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    return NextResponse.json({ entry: data }, { status: 200 });
  } catch (e) {
    console.error(e);
    let message = "Unknown error occurred";
    if (e instanceof Error) message = e.message;
    return new NextResponse(message, { status: 500 });
  }
}

/**
 * DELETE /api/meal-plans
 * Deletes a meal plan entry
 * Body: { id }
 */
export async function DELETE(req: Request) {
  try {
    const bearer = req.headers.get("Authorization");
    if (!bearer) return new NextResponse(null, { status: 401 });

    const token = bearer.replace("Bearer ", "");
    const {
      data: { user },
      error,
    } = await (await supabase()).auth.getUser(token);
    if (error || !user?.id) return new NextResponse(null, { status: 401 });

    const { id } = await req.json();
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    const { error: deleteError } = await (await supabase())
      .from("meal_plans")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (deleteError) {
      console.error(deleteError);
      throw deleteError;
    }

    return new NextResponse(null, { status: 204 });
  } catch (e) {
    console.error(e);
    let message = "Unknown error occurred";
    if (e instanceof Error) message = e.message;
    return new NextResponse(message, { status: 500 });
  }
}