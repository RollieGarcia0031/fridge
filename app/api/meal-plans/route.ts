import { NextResponse } from "next/server";
import { createSupabaseServerClient, createSupabaseClientWithToken } from "@/lib/supabase/server";
import { z } from "zod";

const VALID_MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;

// Zod schemas
const getQuerySchema = z.object({
  week_start: z.string().date().refine(
    (d) => new Date(d).getUTCDay() === 1, // must be Monday (UTC)
    { message: "week_start must be a Monday (YYYY-MM-DD)" }
  ),
});

const postBodySchema = z.object({
  week_start_date: z.string().date().refine(
    (d) => new Date(d).getUTCDay() === 1,
    { message: "week_start_date must be a Monday (YYYY-MM-DD)" }
  ),
  day_of_week: z.number().int().min(0).max(6),
  meal_type: z.enum(VALID_MEAL_TYPES),
  recipe_id: z.string().uuid().nullable().optional(),
  recipe_name: z.string().min(1).max(255),
  recipe_json: z.record(z.string(), z.unknown()).refine(
    (obj) => !Array.isArray(obj) && Object.keys(obj).length > 0,
    { message: "recipe_json must be a non-empty object" }
  ),
  servings: z.number().int().positive().default(1),
  notes: z.string().max(2000).nullable().optional(),
});

const patchBodySchema = z.object({
  id: z.string().uuid(),
  servings: z.number().int().positive().optional(),
  notes: z.string().max(2000).nullable().optional(),
}).refine((data) => data.servings !== undefined || data.notes !== undefined, {
  message: "servings or notes must be provided",
});

const deleteBodySchema = z.object({
  id: z.string().uuid(),
});

function validateRequest<T>(schema: z.ZodSchema<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new NextResponse(
      JSON.stringify({ error: "Invalid request", issues: result.error.flatten() }),
      { status: 400 }
    );
  }
  return result.data;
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
    } = await (await createSupabaseServerClient()).auth.getUser(token);

    if (error || !user?.id)
      return new NextResponse("user not found", { status: 401 });

    const url = new URL(req.url);
    const query = Object.fromEntries(url.searchParams.entries());
    
    let weekStart: string;
    try {
      weekStart = validateRequest(getQuerySchema, query).week_start;
    } catch (e) {
      if (e instanceof NextResponse) throw e;
      throw new NextResponse(JSON.stringify({ error: "Invalid week_start" }), { status: 400 });
    }

    // Use token-authenticated client for DB operations
    const tokenClient = createSupabaseClientWithToken(token);
    const { data, error: queryError } = await tokenClient
      .from("meal_plans")
      .select("*")
      .eq("user_id", user.id)
      .eq("week_start_date", weekStart)
      .order("day_of_week", { ascending: true })
      .order("meal_type", { ascending: true });

    if (queryError) throw queryError;

    return NextResponse.json({ entries: data }, { status: 200 });
  } catch (e) {
    if (e instanceof NextResponse) return e;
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
    } = await (await createSupabaseServerClient()).auth.getUser(token);
    if (error || !user?.id) return new NextResponse(null, { status: 401 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const validated = validateRequest(postBodySchema, body);

    // Use token-authenticated client for DB operations
    const tokenClient = createSupabaseClientWithToken(token);
    const { data, error: upsertError } = await tokenClient
      .from("meal_plans")
      .upsert(
        {
          user_id: user.id,
          ...validated,
        },
        { onConflict: "user_id,week_start_date,day_of_week,meal_type" }
      )
      .select("*")
      .single();

    if (upsertError) {
      console.error(upsertError);
      return NextResponse.json({ error: "Failed to save entry" }, { status: 500 });
    }

    return NextResponse.json({ entry: data }, { status: 201 });
  } catch (e) {
    if (e instanceof NextResponse) return e;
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
    } = await (await createSupabaseServerClient()).auth.getUser(token);
    if (error || !user?.id) return new NextResponse(null, { status: 401 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const validated = validateRequest(patchBodySchema, body);

    // Use token-authenticated client for DB operations
    const tokenClient = createSupabaseClientWithToken(token);
    const { data, error: updateError } = await tokenClient
      .from("meal_plans")
      .update({
        ...(validated.servings !== undefined && { servings: validated.servings }),
        ...(validated.notes !== undefined && { notes: validated.notes }),
      })
      .eq("id", validated.id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (updateError) {
      console.error(updateError);
      return NextResponse.json({ error: "Failed to update entry" }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    return NextResponse.json({ entry: data }, { status: 200 });
  } catch (e) {
    if (e instanceof NextResponse) return e;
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
    } = await (await createSupabaseServerClient()).auth.getUser(token);
    if (error || !user?.id) return new NextResponse(null, { status: 401 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    const validated = validateRequest(deleteBodySchema, body);

    // Use token-authenticated client for DB operations
    const tokenClient = createSupabaseClientWithToken(token);
    const { error: deleteError } = await tokenClient
      .from("meal_plans")
      .delete()
      .eq("id", validated.id)
      .eq("user_id", user.id);

    if (deleteError) {
      console.error(deleteError);
      throw deleteError;
    }

    return new NextResponse(null, { status: 204 });
  } catch (e) {
    if (e instanceof NextResponse) return e;
    console.error(e);
    let message = "Unknown error occurred";
    if (e instanceof Error) message = e.message;
    return new NextResponse(message, { status: 500 });
  }
}