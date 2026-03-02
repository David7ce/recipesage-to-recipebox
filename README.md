# RecipeSage to RTK Converter

Convert RecipeSage JSON exports to My RecipeBox RTK format (ZIP archive).

## Features

- ✅ Converts RecipeSage schema.org Recipe format to RTK JSON structure
- ✅ Downloads recipe images from URLs and includes them in the archive
- ✅ Maps RecipeSage categories intelligently to RTK categories and tags (two independent entities)
- ✅ Uses only one category per recipe (first valid category found)
- ✅ Prioritizes tag on category/tag conflicts, and keeps tags unique + alphabetical
- ✅ Generates all required JSON files (recipes, categories, tags, calendar, shopping)
- ✅ Creates a ZIP archive ready for import into My RecipeBox

## Installation

```bash
npm install
```

## Usage

### Basic usage (uses defaults)

```bash
npm run convert
```

This will:

- Read from `recipesage_1772439054402_cbbfa03cc3cd34.json`
- Output to `output/` directory
- Create `output/my-recipes.rtk` (ZIP file)

### Custom input/output

```bash
node convert.js <input-file> <output-directory>
```

Example:

```bash
node convert.js my-recipes.json ./converted
```

## Understanding Categories vs Tags

In My RecipeBox, **categories** and **tags** are two independent entities:

### Categories (`categories.json`)

- **Purpose:** Main recipe classifications (e.g., Starter, Main Course, Dessert, Breakfast)
- **Scope:** Broad organizational structure
- **Emoji prefix:** `🍽️` (`🍽️ acompañamiento`, `🍽️ principal`, `🍽️ postre`, `🍽️ snack` ) (Type of Dish)
- **Example:** "Main Course", "Dessert", "Appetizer"
- **Usage in recipes:** Each recipe can belong to **only one** category (if multiple are detected, the first one is used)

### Tags (`tags.json`)

- **Purpose:** Additional attributes and metadata (e.g., Cooking style, cuisine type, cooking method)
- **Scope:** Specific characteristics and techniques
- **Emoji prefixes:**
  - `🍛` (`🍛 basico`, `🍛 carnes`, `🍛 ensalada`, `🍛 mix`, `🍛 pescado`, `🍛 postre`, `🍛 sopa / guiso` ) = Culinary category (ingredient-based)
  - `🏷️` (`🏷️ casero`, `🏷️ repostería (dulce)`, `🏷️ vegano`) = Cooking style (casero, rápido, etc.)
  - `🗺️` = (`🗺️ española`, `🗺️ japonés`, `🗺️ italiana`) Geographic region (española, italiana, etc.)
  - `🔧` = (`🔧 ahumado`, `🔧 al horno`, `🔧 a la plancha`, `🔧 frito`, `🔧 guisado`) = Cooking technique (guisado, al horno, etc.)
- **Example:** "Homemade", "Quick", "Stewed", "Spanish", "Vegetarian"
- **Usage in recipes:** Each recipe can have multiple tags, sorted alphabetically and without duplicates

## Output Structure

The converter creates:

```sh
output/
├── myrecipebox/                    # Uncompressed folder
│   ├── categories.json             # Recipe category definitions
│   ├── tags.json                   # Recipe tag definitions
│   ├── recipes_0.json              # All converted recipes
│   ├── calendar.json               # Empty array (for meal planning)
│   ├── shopping.json               # Empty array (for shopping lists)
│   └── *.png                       # Downloaded recipe images
└── my-recipes.rtk                  # ZIP archive ready for import
```

## Field Mapping

### RecipeSage → RTK

| Field            | RecipeSage                    | RTK                                                  |
|------------------|-------------------------------|------------------------------------------------------|
| Recipe name      | `name`                        | `title`                                              |
| Description      | `description`                 | `description`                                        |
| Preparation time | `prepTime`                    | `preparationTime` (PT30M → "30")                     |
| Cooking time     | `cookTime`                    | `cookingTime` (parsed from ISO format)               |
| Total time       | `totalTime`                   | `totalTime` (parsed from ISO format)                 |
| Servings         | `recipeYield`                 | `quantity`                                           |
| Ingredients list | `recipeIngredient[]`          | `ingredients` (newline-joined)                       |
| Steps            | `recipeInstructions[]`        | `instructions` (paragraph-joined)                    |
| Source URL       | `isBasedOn`                   | `url`                                                |
| Recipe images    | `image[]`                     | `originalPicture` + downloaded files in `pictures[]` |
| Rating           | `aggregateRating.ratingValue` | `rating`                                             |
| Modified date    | `datePublished`               | `lastModifiedDate` (ISO format)                      |
| Unique ID        | `identifier`                  | `uuid` (reused)                                      |
| Author notes     | `comment[0].text`             | `notes`                                              |

### RecipeCategory Mapping Strategy

RecipeSage uses emoji-prefixed categories in a flat list. The converter maps them as follows:

```md
🍽️ prefix  → CATEGORIES (type of dish)
            Examples: "🍽️ principal", "🍽️ postre", "🍽️ entrantes"
            Rule: if more than one category appears, only the first is kept

All others → TAGS (attributes and techniques)
            Examples: "🍛 carnes", "🏷️ casero", "🔧 guisado", "🗺️ española"
            Rule: unique + alphabetical order

Conflict    → If the same item can be interpreted as both category and tag,
              it is treated as TAG

No labels   → If a recipe has no category and/or no tags,
              the recipe is still included (empty arrays allowed)
```

#### Emoji Code Reference

| Emoji | Meaning           | Type     | Examples                     |
|-------|-------------------|----------|------------------------------|
| 🍛    | Culinary Category | Tag      | carnes, pescado, verduras    |
| 🏷️    | Cooking Style     | Tag      | casero, rápido, saludable    |
| 🗺️    | Geographic Region | Tag      | española, italiana, mexicana |
| 🍽️    | Dish Type         | Category | principal, postre, starter   |
| 🔧    | Cooking Technique | Tag      | guisado, al horno, frito     |

## Error Handling

- ✅ Failed image downloads are logged but don't stop the conversion
- ✅ Missing or invalid fields use sensible defaults
- ✅ Malformed recipes are logged and skipped
- ✅ Duplicate categories/tags are automatically deduplicated
- ✅ Recipe references maintain integrity even if downloads fail
- ✅ Recipes without category or tags are still converted and included

## Requirements

- Node.js 14+ (ES modules support)
- Internet connection (for downloading images)

## Dependencies

- `uuid` - Generate unique identifiers for categories and tags
- `adm-zip` - Create ZIP archives

## Output File Formats

All JSON files are formatted with 4-space indentation for readability.

### categories.json Structure

```json
[
  {
    "title": "Main Course",
    "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    "lastModifiedDate": 1772441360720,
    "position": 1
  }
]
```

### tags.json Structure

```json
[
  {
    "title": "Homemade",
    "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    "lastModifiedDate": 1772441360720
  }
]
```

### recipes_0.json Structure (each recipe includes)

```json
{
  "title": "Recipe Name",
  "description": "...",
  "preparationTime": "30",
  "cookingTime": "45",
  "totalTime": "75",
  "ingredients": "ingredient1\ningredient2\n...",
  "instructions": "step1\n\nstep2\n...",
  "pictures": ["/data/user/0/fr.recettetek/files/Pictures/uuid.png"],
  "categories": [{"title": "Main Course"}],
  "tags": [{"title": "Homemade"}, {"title": "Spanish"}],
  "rating": 4.5,
  "favorite": false,
  "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "lastModifiedDate": "2025-05-13 07:30:54"
}
```

Notes:

- `categories` contains at most one entry per recipe.
- `tags` are unique and sorted alphabetically.
- If no category or tags exist, the recipe is still present with empty arrays.

## License

MIT
