interface OwnedIngredient {
  /**
   * Primary id of user_ingredient
   */
  id: string;
  /**
   * The quantity of the owned ingredient.
   * Stored as text in the DB / API response; coerced to number | null
   * by getOwnedIngredients() before use.
   */
  quantity: number | null;
  /**
   * The expiry date of the owned ingredient (ISO date string or null)
   */
  expires_at: string | null;
  ingredient: Ingredient;
}