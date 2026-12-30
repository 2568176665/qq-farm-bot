/**
 * 餐厅静态配置查询（配置 JSON 提取自 7hgyk/qq-farm-bot-render 与 yinyouzhu/qq-farm-bot-custom
 * 同步的官方 1.19.0.2 配置表，落盘到 src/gameConfig/RSTRestaurant*.json 以纳入打包资源）。
 */

export {};

const fs = require('node:fs');
const { resolveGameConfigFile } = require('./runtime-paths');

function readArray(name: string): any[] {
    try {
        const file = resolveGameConfigFile(name);
        if (!fs.existsSync(file)) return [];
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
        if (parsed && typeof parsed === 'object') return Object.values(parsed);
        return [];
    } catch {
        return [];
    }
}

function toNum(v: any): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

let cache: any = null;

function ensureCache(): any {
    if (cache) return cache;
    const dishes = readArray('RSTRestaurantDish.json');
    const cuisines = readArray('RSTRestaurantCuisine.json');
    const levels = readArray('RSTRestaurantLevel.json');
    const ingredients = readArray('RSTRestaurantIngredient.json');
    const furnitures = readArray('RSTRestaurantFurniture.json');

    const dishMap = new Map<number, any>(dishes.map(d => [toNum(d.dish_id), d]));
    const cuisineMap = new Map<number, any>(cuisines.map(c => [toNum(c.cuisine_id), c]));
    const ingredientMap = new Map<number, any>(ingredients.map(i => [toNum(i.ingredient_id), i]));
    const furnitureMap = new Map<number, any>(furnitures.map(f => [toNum(f.id), f]));
    const levelMap = new Map<number, any>(levels.map(l => [toNum(l.level), l]));

    cache = { dishes, cuisines, levels, ingredients, furnitures, dishMap, cuisineMap, ingredientMap, furnitureMap, levelMap };
    return cache;
}

/** 解析 "1034:100;1035:20" 形式的花费/收益字符串。 */
export function parseRestaurantCosts(text: string | null | undefined): Array<{ id: number; count: number }> {
    if (!text) return [];
    return String(text).split(';').map(part => {
        const [id, count] = part.split(':');
        return { id: toNum(id), count: toNum(count) };
    }).filter(row => row.id > 0 && row.count >= 0);
}

/** 解析「餐厅等级:N」解锁条件文本。 */
export function parseRestaurantLevelCond(cond: string | null | undefined): number {
    return toNum(String(cond || '').match(/餐厅等级:(\d+)/)?.[1]);
}

export function getRestaurantDishConfig(dishId: number): any | undefined {
    return ensureCache().dishMap.get(Number(dishId));
}

export function getRestaurantCuisineConfig(cuisineId: number): any | undefined {
    return ensureCache().cuisineMap.get(Number(cuisineId));
}

export function getRestaurantLevelConfig(level: number): any | undefined {
    return ensureCache().levelMap.get(Number(level));
}

export function getRestaurantDishConfigs(): any[] {
    return ensureCache().dishes;
}

export function getRestaurantCuisineConfigs(): any[] {
    return ensureCache().cuisines;
}

export function getRestaurantIngredientName(ingredientId: number): string {
    const cacheData = ensureCache();
    const ing = cacheData.ingredientMap.get(Number(ingredientId));
    if (ing?.name) return String(ing.name);
    try {
        const { getItemById } = require('./gameConfig');
        return String(getItemById(Number(ingredientId))?.name || `材料${ingredientId}`);
    } catch {
        return `材料${ingredientId}`;
    }
}

export function canDragRestaurantFurniture(itemId: number): boolean {
    return ensureCache().furnitureMap.get(Number(itemId))?.canDrag === true;
}

export function getRestaurantFurnitureName(itemId: number): string {
    const f = ensureCache().furnitureMap.get(Number(itemId));
    return f?.furniture_type ? String(f.furniture_type) : '';
}

/** 统计单道菜料组合的总花费（用于试菜前预估成本；试菜本身不扣金币，这里主要供研究成本判断）。 */
export function getDishResearchCost1034(dishId: number): number {
    const dish = getRestaurantDishConfig(dishId);
    const cost = parseRestaurantCosts(dish?.research_cost).find(c => c.id === 1034);
    return cost ? cost.count : 0;
}
