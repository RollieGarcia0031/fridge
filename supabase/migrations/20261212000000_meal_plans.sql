-- Meal plans: user assigns recipes to specific days/meal-types
create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start_date date not null,           -- Monday of the week (ISO week)
  day_of_week int not null check (day_of_week between 0 and 6), -- 0=Sun .. 6=Sat
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'dinner', 'snack')),
  recipe_id uuid references public.saved_recipes(id) on delete set null,
  recipe_name text not null,               -- denormalized for display when recipe deleted
  recipe_json jsonb not null,              -- full recipe snapshot (ingredients, instructions, etc.)
  servings int default 1,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (user_id, week_start_date, day_of_week, meal_type)
);

create index if not exists idx_meal_plans_user_week
  on public.meal_plans (user_id, week_start_date);

alter table public.meal_plans enable row level security;

drop policy if exists "Users manage their meal plans" on public.meal_plans;
create policy "Users manage their meal plans"
  on public.meal_plans
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- updated_at trigger
drop trigger if exists trigger_meal_plans_updated_at on public.meal_plans;
create trigger trigger_meal_plans_updated_at
  before update on public.meal_plans
  for each row
  execute function public.update_updated_at();