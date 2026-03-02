#!/usr/bin/env node

import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';
import { v4 as uuidv4 } from 'uuid';
import AdmZip from 'adm-zip';

// Configuration
const DEFAULT_INPUT_FILE = 'input-recipesage.json.jsonld'; // Also supports .jsonld extension
const DEFAULT_OUTPUT_DIR = '.';
const RTK_FOLDER_NAME = 'output-myrecipebox';
const CATEGORY_PREFIX = '🍽️';
const TAG_PREFIXES = ['🍛', '🏷️', '🗺️', '🔧'];

/**
 * Parse ISO duration (PT30M) to minutes string
 * @param {string} duration - ISO 8601 duration string
 * @returns {string} - Numeric minutes as string
 */
function parseDuration(duration) {
    if (!duration || typeof duration !== 'string') return '';

    // Match PT followed by hours and/or minutes
    const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
    if (!match) return duration;

    const hours = parseInt(match[1] || 0);
    const minutes = parseInt(match[2] || 0);
    const totalMinutes = hours * 60 + minutes;

    return totalMinutes ? totalMinutes.toString() : '';
}

/**
 * Convert ISO date to epoch milliseconds
 * @param {string} isoDate - ISO 8601 date string
 * @returns {number} - Epoch milliseconds
 */
function dateToEpoch(isoDate) {
    if (!isoDate) return Date.now();
    try {
        return new Date(isoDate).getTime();
    } catch {
        return Date.now();
    }
}

/**
 * Normalize text for comparisons (case/accent insensitive)
 * @param {string} value
 * @returns {string}
 */
function normalizeKey(value) {
    return (value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();
}

/**
 * Capitalize first letter of each word
 * @param {string} text
 * @returns {string}
 */
function capitalizeWords(text) {
    if (typeof text !== 'string') return '';
    return text.split(' ')
        .map(word => {
            if (word.length === 0) return word;
            // Check if the word starts with an emoji or special character
            const firstLetter = word.charAt(0);
            if (/[a-záéíóúñü]/i.test(firstLetter)) {
                return firstLetter.toUpperCase() + word.slice(1).toLowerCase();
            }
            // If starts with emoji/special char, capitalize the next letter
            const match = word.match(/^([^a-záéíóúñü]+)([a-záéíóúñü].*)$/i);
            if (match) {
                const prefix = match[1];
                const rest = match[2];
                return prefix + rest.charAt(0).toUpperCase() + rest.slice(1).toLowerCase();
            }
            return word;
        })
        .join(' ');
}

/**
 * Remove known emoji prefix from label
 * @param {string} label
 * @returns {string}
 */
function stripEmojiPrefix(label) {
    if (typeof label !== 'string') return '';
    const trimmed = label.trim();

    if (trimmed.startsWith(CATEGORY_PREFIX)) {
        return trimmed.slice(CATEGORY_PREFIX.length).trim();
    }

    for (const prefix of TAG_PREFIXES) {
        if (trimmed.startsWith(prefix)) {
            return trimmed.slice(prefix.length).trim();
        }
    }

    return trimmed;
}

/**
 * Classify recipe labels into one category + multiple tags
 * Rules:
 * - Only one category: first valid category
 * - If conflict between category/tag meaning: tag wins
 * - Tags unique + alphabetical
 * @param {Array<string>} labels
 * @returns {{categoryTitle: string|null, tagTitles: string[]}}
 */
function classifyLabels(labels) {
    if (!Array.isArray(labels)) {
        return { categoryTitle: null, tagTitles: [] };
    }

    const categoryCandidates = [];
    const tagCandidates = [];

    for (const label of labels) {
        if (typeof label !== 'string') continue;
        const raw = label.trim();
        if (!raw) continue;

        // Keep emojis and capitalize
        const capitalizedTitle = capitalizeWords(raw);
        if (!capitalizedTitle) continue;

        if (raw.startsWith(CATEGORY_PREFIX)) {
            categoryCandidates.push(capitalizedTitle);
        } else {
            tagCandidates.push(capitalizedTitle);
        }
    }

    const uniqueTagsMap = new Map();
    for (const tag of tagCandidates) {
        const key = normalizeKey(tag);
        if (!uniqueTagsMap.has(key)) {
            uniqueTagsMap.set(key, tag);
        }
    }

    const tagKeys = new Set(uniqueTagsMap.keys());

    let categoryTitle = null;
    for (const candidate of categoryCandidates) {
        const key = normalizeKey(candidate);

        // Conflict rule: if same semantic label exists as tag, tag wins
        if (tagKeys.has(key)) {
            continue;
        }

        categoryTitle = candidate;
        break;
    }

    const tagTitles = Array.from(uniqueTagsMap.values())
        .sort((first, second) => first.localeCompare(second, 'es', { sensitivity: 'base' }));

    return { categoryTitle, tagTitles };
}

/**
 * Download image from URL
 * @param {string} url - Image URL
 * @param {string} filePath - Destination file path
 * @returns {Promise<boolean>} - Success status
 */
async function downloadImage(url, filePath) {
    return new Promise((resolve) => {
        const protocol = url.startsWith('https') ? https : http;

        protocol.get(url, (response) => {
            if (response.statusCode === 200) {
                const fileStream = fsSync.createWriteStream(filePath);
                response.pipe(fileStream);
                fileStream.on('finish', () => {
                    fileStream.close();
                    resolve(true);
                });
                fileStream.on('error', (err) => {
                    console.error(`Error writing image ${filePath}:`, err.message);
                    resolve(false);
                });
            } else if (response.statusCode === 301 || response.statusCode === 302) {
                // Follow redirect
                downloadImage(response.headers.location, filePath).then(resolve);
            } else {
                console.error(`Failed to download ${url}: HTTP ${response.statusCode}`);
                resolve(false);
            }
        }).on('error', (err) => {
            console.error(`Error downloading ${url}:`, err.message);
            resolve(false);
        });
    });
}

/**
 * Convert RecipeSage recipe to RTK format
 * @param {object} recipe - RecipeSage recipe object
 * @param {string} imagesDir - Directory for images
 * @returns {Promise<object>} - RTK recipe object
 */
async function convertRecipe(recipe, imagesDir) {
    const uuid = recipe.identifier || uuidv4();

    // Parse ingredients
    const ingredients = Array.isArray(recipe.recipeIngredient)
        ? recipe.recipeIngredient.join('\n')
        : '';

    // Parse instructions
    const instructions = Array.isArray(recipe.recipeInstructions)
        ? recipe.recipeInstructions
            .map(step => typeof step === 'string' ? step : step.text || '')
            .filter(Boolean)
            .join('\n\n')
        : '';

    // Parse times
    const preparationTime = parseDuration(recipe.prepTime);
    const cookingTime = parseDuration(recipe.cookTime);
    const totalTime = parseDuration(recipe.totalTime);

    // Parse rating
    let rating = 0;
    if (recipe.aggregateRating?.ratingValue) {
        rating = parseFloat(recipe.aggregateRating.ratingValue);
    }

    // Download images
    const pictures = [];
    if (Array.isArray(recipe.image) && recipe.image.length > 0) {
        for (let i = 0; i < recipe.image.length; i++) {
            const imageUrl = recipe.image[i];
            const imageName = i === 0 ? `${uuid}.png` : `${uuid}-${i}.png`;
            const imagePath = path.join(imagesDir, imageName);

            console.log(`Downloading image ${i + 1}/${recipe.image.length} for "${recipe.name}"...`);
            const success = await downloadImage(imageUrl, imagePath);

            if (success) {
                // Use the Android path format that RTK expects
                pictures.push(`/data/user/0/fr.recettetek/files/Pictures/${imageName}`);
            }
        }
    }

    // Parse categories and tags from recipeCategory
    const { categoryTitle, tagTitles } = classifyLabels(recipe.recipeCategory);
    const categories = categoryTitle ? [{ title: categoryTitle }] : [];
    const tags = tagTitles.map(title => ({ title }));

    // Build RTK recipe object
    return {
        title: recipe.name || '',
        description: recipe.description || '',
        preparationTime,
        cookingTime,
        inactiveTime: '',
        totalTime: totalTime || '',
        quantity: recipe.recipeYield || '',
        ingredients,
        instructions,
        pictures,
        url: recipe.isBasedOn || '',
        video: '',
        notes: recipe.comment?.[0]?.text || '',
        cookware: '',
        nutrition: '',
        favorite: false,
        rating: rating || undefined,
        lastModifiedDate: new Date(dateToEpoch(recipe.datePublished)).toISOString().replace('T', ' ').split('.')[0],
        uuid,
        originalPicture: recipe.image?.[0] || '',
        categories,
        tags,
        keywords: tags.map(t => t.title).join(', ')
    };
}

/**
 * Extract unique categories and tags from converted recipes
 * @param {Array} recipes - Array of RTK recipes
 * @returns {{categories: Array, tags: Array}}
 */
function extractEntities(recipes) {
    const categoryMap = new Map();
    const tagMap = new Map();
    const now = Date.now();

    for (const recipe of recipes) {
        if (Array.isArray(recipe.categories)) {
            for (const category of recipe.categories) {
                const title = category?.title;
                if (!title) continue;
                const key = normalizeKey(title);
                if (!categoryMap.has(key)) {
                    categoryMap.set(key, title);
                }
            }
        }

        if (Array.isArray(recipe.tags)) {
            for (const tag of recipe.tags) {
                const title = tag?.title;
                if (!title) continue;
                const key = normalizeKey(title);
                if (!tagMap.has(key)) {
                    tagMap.set(key, title);
                }
            }
        }
    }

    const categories = Array.from(categoryMap.values())
        .sort((first, second) => first.localeCompare(second, 'es', { sensitivity: 'base' }))
        .map((title, index) => ({
            title,
            position: index + 1,
            uuid: uuidv4(),
            lastModifiedDate: now
        }));

    const tags = Array.from(tagMap.values())
        .sort((first, second) => first.localeCompare(second, 'es', { sensitivity: 'base' }))
        .map((title) => ({
            title,
            uuid: uuidv4(),
            lastModifiedDate: now
        }));

    return { categories, tags };
}

/**
 * Main conversion function
 * @param {string} inputPath - Path to RecipeSage JSON file
 * @param {string} outputDir - Output directory path
 */
async function convertRecipeSageToRTK(inputPath, outputDir) {
    console.log('🔄 Starting RecipeSage to RTK conversion...\n');

    // Read input file
    console.log(`📖 Reading input file: ${inputPath}`);
    const rawData = await fs.readFile(inputPath, 'utf-8');
    const data = JSON.parse(rawData);

    if (!data.recipes || !Array.isArray(data.recipes)) {
        throw new Error('Invalid RecipeSage format: missing recipes array');
    }

    console.log(`✅ Found ${data.recipes.length} recipes\n`);

    // Create output directories
    const rtkDir = path.join(outputDir, RTK_FOLDER_NAME);
    await fs.mkdir(rtkDir, { recursive: true });
    console.log(`📁 Created output directory: ${rtkDir}\n`);

    // Convert recipes
    console.log('🍳 Converting recipes...');
    const rtkRecipes = [];
    for (let i = 0; i < data.recipes.length; i++) {
        const recipe = data.recipes[i];
        console.log(`\n[${i + 1}/${data.recipes.length}] Converting: ${recipe.name || 'Untitled'}`);

        try {
            const rtkRecipe = await convertRecipe(recipe, rtkDir);
            rtkRecipes.push(rtkRecipe);
            console.log(`✅ Converted successfully`);
        } catch (error) {
            console.error(`❌ Error converting recipe: ${error.message}`);
        }
    }

    console.log(`\n✅ Converted ${rtkRecipes.length}/${data.recipes.length} recipes\n`);

    // Extract global category/tag entities from converted recipes
    console.log('🧩 Building categories and tags...');
    const { categories, tags } = extractEntities(rtkRecipes);
    console.log(`✅ Found ${categories.length} categories and ${tags.length} tags\n`);

    // Write JSON files (minified)
    console.log('💾 Writing JSON files...');

    await fs.writeFile(
        path.join(rtkDir, 'tags.json'),
        JSON.stringify(tags)
    );
    console.log('✅ tags.json');

    await fs.writeFile(
        path.join(rtkDir, 'categories.json'),
        JSON.stringify(categories)
    );
    console.log('✅ categories.json');

    await fs.writeFile(
        path.join(rtkDir, 'calendar.json'),
        JSON.stringify([])
    );
    console.log('✅ calendar.json');

    await fs.writeFile(
        path.join(rtkDir, 'shopping.json'),
        JSON.stringify([])
    );
    console.log('✅ shopping.json');

    await fs.writeFile(
        path.join(rtkDir, 'recipes_0.json'),
        JSON.stringify(rtkRecipes)
    );
    console.log('✅ recipes_0.json');

    // Create ZIP archive
    console.log('\n📦 Creating ZIP archive...');
    const zip = new AdmZip();
    zip.addLocalFolder(rtkDir);

    const zipPath = path.join(outputDir, 'output-myrecipebox.rtk');
    zip.writeZip(zipPath);
    console.log(`✅ Created: ${zipPath}`);

    console.log('\n🎉 Conversion completed successfully!');
    console.log(`\n📍 Output location: ${outputDir}`);
    console.log(`   - Folder: ${rtkDir}`);
    console.log(`   - ZIP: ${zipPath}`);
}

// Parse command line arguments
const args = process.argv.slice(2);
const inputFile = args[0] || DEFAULT_INPUT_FILE;
const outputDir = args[1] || DEFAULT_OUTPUT_DIR;

// Run conversion
convertRecipeSageToRTK(inputFile, outputDir)
    .catch(error => {
        console.error('\n❌ Conversion failed:', error.message);
        console.error(error.stack);
        process.exit(1);
    });
