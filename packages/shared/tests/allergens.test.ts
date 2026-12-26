import { describe, expect, it } from "vitest";
import { checkAllergenSafety, detectAllergensInDish } from "../src/index.js";

function dish(name: string, description = "") {
  return {
    name,
    raw_description: description,
    sanitized_description: description,
    diet_type: "veg" as const,
    is_jain_friendly: true,
    allergens: [],
  };
}

describe("allergen detection from dish text alone (no allergen tags)", () => {
  it.each([
    ["Kheer", "topped with mixed nuts", ["peanut", "tree_nut"]],
    ["Dry Fruit Halwa", "", ["tree_nut"]],
    ["Pine Nut Pesto Rice", "", ["tree_nut"]],
    ["Seafood Platter", "", ["shellfish", "fish"]],
    ["Oyster Sauce Greens", "", ["shellfish"]],
    ["Protein Bowl", "with soybean", ["soy"]],
    ["Hakka Noodles", "", ["gluten"]],
    ["Veg Burger", "", ["gluten"]],
    ["Masala Buttermilk", "", ["dairy"]],
  ])("%s (%s) is flagged for %j", (name, description, expected) => {
    expect(detectAllergensInDish(dish(name, description)).sort()).toEqual([...expected].sort());
    for (const allergen of expected) {
      expect(checkAllergenSafety(dish(name, description), [allergen]).safe).toBe(false);
    }
  });

  it.each([
    ["Kheer", "nut-free kitchen"],
    ["Kheer", "contains no nuts"],
    ["Coconut Rice", "with nutmeg"],
    ["Gluten-Free Noodles", ""],
    ["Gluten Free Burger", ""],
    ["Rice Noodles", ""],
    ["Oyster Mushroom Stir Fry", ""],
  ])("%s (%s) is not flagged", (name, description) => {
    expect(detectAllergensInDish(dish(name, description))).toEqual([]);
  });

  it("does not widen a specific nut to every nut", () => {
    expect(detectAllergensInDish(dish("Cashew Nut Curry"))).toEqual(["tree_nut"]);
    expect(detectAllergensInDish(dish("Ground Nut Chutney"))).toEqual(["peanut"]);
    expect(detectAllergensInDish(dish("Plain Rice", "contains no tree nuts"))).toEqual([]);
  });
});
