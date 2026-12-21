// Modulo dieta e allenamento: stato (stessa forma del diario dell'app Android), azioni e contesto.

import * as N from './nutrition.js';
import { kvGet, kvSet } from './db.js';
import { FOODS, findFood, gramsOf, estimate } from './foods.js';

export const EMPTY_DIARY = () => ({
  profile: { name: '', birthDate: '', sex: 'M', heightCm: 0, weightKg: 0, targetWeightKg: 0, goal: 'dimagrire', weeklyChangeKg: 0.5, activityLevel: 'moderato', foodLikes: '', foodDislikes: '', dietNotes: '', appearanceNotes: '' },
  meals: [], activities: [], weights: [], steps: {}, pantry: [], savedRecipes: [], activeRecipeSession: null, pendingPhotoRequest: '',
});

export function loadDiary(db) {
  const d = kvGet(db, 'diary', null);
  const base = EMPTY_DIARY();
  if (!d) return base;
  return { ...base, ...d, profile: { ...base.profile, ...(d.profile || {}) } };
}
export const saveDiary = (db, d) => kvSet(db, 'diary', d);

let counter = 0;
export const newId = (prefix, ms) => prefix + ms.toString(36) + (++counter).toString(36);

const s = (v) => (v == null ? '' : String(v)).trim();
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const validDate = (v, today) => (N.parseDate(s(v)) ? s(v) : today);
const r1 = (v) => Math.round(v * 10) / 10;
const normName = (v) => s(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** Se il Capo ha già registrato o corretto questo cibo nel diario, usa la sua densità per 100g. */
export function findDiaryFoodRef(d, name, { loose = false } = {}) {
  const target = normName(name);
  if (!target || !Array.isArray(d?.meals)) return null;
  // loose: "30 gr di latiao" trova "latiao" (nome del diario dentro la frase, almeno 4 lettere).
  const same = (it) => { const k = normName(it); return k === target || (loose && k.length >= 4 && new RegExp(`(?:^|\\s)${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`).test(target)); };
  for (let mIdx = d.meals.length - 1; mIdx >= 0; mIdx--) {
    for (const it of (d.meals[mIdx]?.items || [])) {
      if (same(it.name) && n(it.grams) > 0 && n(it.kcal) > 0) {
        const f = 100 / n(it.grams);
        return { kcal: n(it.kcal) * f, protein: n(it.protein) * f, carbs: n(it.carbs) * f, fat: n(it.fat) * f };
      }
    }
  }
  return null;
}

/** Normalizza e ricalcola matematicamente calorie e macro di un alimento se mancanti o incoerenti. */
export function normalizeMealItem(i, d = null, { preferDiary = false } = {}) {
  const name = s(i?.name);
  const food = findFood(name);
  const diaryRef = findDiaryFoodRef(d, name);
  const ref = diaryRef || food;
  let grams = n(i?.grams);
  if (grams <= 0) grams = gramsOf(i?.qty || i?.quantity || name, food) || (food?.piece || 0);
  let kcal = n(i?.kcal), protein = n(i?.protein), carbs = n(i?.carbs), fat = n(i?.fat);
  // Inserimento manuale diretto dall'utente: se ha indicato le kcal esatte (es. da etichetta), si rispettano.
  if (i?.manual && kcal > 0) {
    return { name, grams: Math.round(grams), kcal: Math.round(kcal), protein, carbs, fat };
  }
  // Un cibo che il Capo ha già segnato (e magari corretto): vale il suo valore, non la stima del modello
  // (03/12: latiao 30 g stimati 40 kcal quando il giorno prima il Capo aveva detto 120).
  if (preferDiary && diaryRef && grams > 0) {
    const est = estimate(diaryRef, grams);
    if (kcal <= 0 || Math.abs(kcal - est.kcal) / Math.max(est.kcal, 1) > 0.35) {
      return { name, grams: Math.round(grams), kcal: est.kcal, protein: est.protein, carbs: est.carbs, fat: est.fat };
    }
  }
  const atwater = Math.round(protein * 4 + carbs * 4 + fat * 9);
  const macrosMissing = protein === 0 && carbs === 0 && fat === 0;
  const inconsistent = kcal > 0 && atwater > 0 && Math.abs(kcal - atwater) / Math.max(kcal, atwater) > 0.25;
  if (grams > 0 && ref) {
    const est = estimate(ref, grams);
    // Kcal lontanissime da quelle vere per quei grammi (27/11: 150 g di manzo segnati a 120 kcal invece di ~285).
    const implausible = kcal > 0 && !diaryRef && est.kcal > 40 && Math.abs(kcal - est.kcal) / est.kcal > 0.5;
    if (kcal <= 0 || macrosMissing || inconsistent || implausible) {
      kcal = est.kcal; protein = est.protein; carbs = est.carbs; fat = est.fat;
    }
  } else if (kcal <= 0 && atwater > 0) {
    kcal = atwater;
  }
  return { name, grams: Math.round(grams), kcal: Math.round(kcal), protein, carbs, fat };
}

function items(a, d = null, opts = {}) {
  return (Array.isArray(a.items) ? a.items : []).filter(i => i && s(i.name)).map(i => normalizeMealItem(i, d, opts));
}

/** Il pasto giusto per quell'ora, quando il Capo non l'ha detto. */
export function mealSlotFor(hour) {
  if (hour >= 5 && hour < 11) return 'colazione';
  if (hour >= 11 && hour < 15) return 'pranzo';
  if (hour >= 19 && hour < 22) return 'cena';
  return 'spuntino';
}
// Il tipo scelto dal modello è possibile a quell'ora? (02/12: latiao alle 23:18 segnati come "colazione").
const slotPossible = (meal, hour) => meal === 'colazione' ? hour >= 4 && hour < 12
  : meal === 'pranzo' ? hour >= 10 && hour < 17
    : meal === 'cena' ? hour >= 16 || hour < 2 : true;
const MEAL_WORD = /\b(colazione|pranzo|cena|spuntino|merenda)\b/i;
const EXPLICIT_KCAL = /\d+\s*(?:k?cal\b|kcal|calorie)/i;

/** Stima automatica di durata e calorie bruciate per un esercizio quando il modello lascia 0. */
export function estimateActivity(d, a) {
  const weightKg = N.currentWeight(d || {}) || Number(d?.profile?.weightKg) || 80;
  const txt = `${s(a?.activity_type || a?.type)} ${s(a?.description)}`.toLowerCase();
  let durationMin = n(a?.duration_min ?? a?.durationMin);
  if (durationMin <= 0) {
    const mMin = /(\d+)\s*(?:min|minut[oi])\b/.exec(txt);
    const mHr = /(\d+(?:[.,]\d+)?)\s*(?:or[ae]|h)\b/.exec(txt);
    const setMatches = [...txt.matchAll(/(\d+)\s*[x*×]\s*(?:\d+|sfinimento|max|cedimento)\b/g)];
    const totalSets = setMatches.reduce((acc, m) => acc + (Number(m[1]) || 0), 0);
    if (mMin) durationMin = Math.max(1, Number(mMin[1]));
    else if (mHr) durationMin = Math.max(5, Math.round(Number(mHr[1].replace(',', '.')) * 60));
    else if (totalSets > 0) durationMin = Math.max(10, Math.min(60, Math.round(totalSets * 3.5)));
    else if (/\b(stacch|squat|panca|trazion|piegament|dip|military|alzate|curl|ab\s*roller|plank|affond|press|rematore|lat\s*machine|addominal)\b/.test(txt)) durationMin = 10;
    else durationMin = 25;
  }
  let kcalBurned = n(a?.kcal_burned ?? a?.kcalBurned);
  if (kcalBurned <= 0) {
    let met = 5.0;
    if (/\b(cors[ae]|running|sprint)\b/.test(txt)) met = 8.5;
    else if (/\b(nuot|bici|ciclismo|hiit|circuit|corda)\b/.test(txt)) met = 7.5;
    else if (/\b(stacch|squat|trazion|panca|military|affond|rematore)\b/.test(txt)) met = 5.5;
    else if (/\b(piegament|push\s*up|dip|ab\s*roller|addominal|plank|alzate|curl|spalle|braccia)\b/.test(txt)) met = 4.5;
    else if (/\b(cammin|passeggiat)\b/.test(txt)) met = 3.5;
    const mKg = /(\d+(?:[.,]\d+)?)\s*(?:kg|chili)\b/.exec(txt);
    const kgBonus = mKg ? Math.min(25, Math.round(Number(mKg[1].replace(',', '.')) * 0.2)) : 0;
    kcalBurned = Math.max(15, Math.round(met * weightKg * (durationMin / 60) + kgBonus));
  }
  return { durationMin: Math.round(durationMin), kcalBurned: Math.round(kcalBurned) };
}

/** Calcola in anticipo dal testo dell'utente le dosi e i valori esatti dei cibi riconosciuti, così il modello non tira a indovinare. */
export function foodMathPrompt(text, d = null) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const chunks = raw.split(/(?:\s+e\s+|[,;+\n]+)/i).map(c => c.trim()).filter(Boolean);
  const rows = [];
  let totKcal = 0, totP = 0, totC = 0, totF = 0;
  for (const ch of chunks) {
    const food = findFood(ch);
    // Un cibo che non è in tabella ma il Capo ha già segnato (latiao, tramezzini...): vale il suo valore del diario.
    const diaryRef = findDiaryFoodRef(d, ch, { loose: true });
    if (!food && !diaryRef) continue;
    const g = gramsOf(ch, food) || food?.piece || (food ? 100 : 0);
    if (!g) continue;
    const est = estimate(diaryRef || food, g);
    const label = ch.replace(/^\b(dammi|ho mangiato|aggiungi|calcola|pranzo|cena|colazione|spuntino|di|con|circa)\b\s*/gi, '').trim().slice(0, 45) || 'alimento';
    rows.push(`${label} (${Math.round(g)}g) = ${est.kcal} kcal [P ${est.protein}g, C ${est.carbs}g, G ${est.fat}g]`);
    totKcal += est.kcal; totP += est.protein; totC += est.carbs; totF += est.fat;
  }
  if (!rows.length) return '';
  const r1 = (v) => Math.round(v * 10) / 10;
  return `CALCOLO NUTRIZIONALE CERTIFICATO DAL SERVER (usa questi numeri esatti senza ricalcolarli a mente): ${rows.join(' · ')} → TOTALE: ${Math.round(totKcal)} kcal (P ${r1(totP)}g, C ${r1(totC)}g, G ${r1(totF)}g).`;
}

const PROFILE_NUMBERS = ['heightCm', 'weightKg', 'targetWeightKg', 'weeklyChangeKg'];
const PROFILE_TEXT = ['name', 'birthDate', 'sex', 'goal', 'activityLevel', 'foodLikes', 'foodDislikes', 'dietNotes'];

/** Una pesata per giorno: quella nuova sostituisce l'eventuale altra dello stesso giorno. */
export function addWeighIn(d, date, kg) {
  d.weights = (d.weights || []).filter(w => w.date !== date).concat({ date, kg: Math.round(kg * 10) / 10 });
}

export function patchProfile(profile, patch) {
  const p = { ...profile };
  for (const k of PROFILE_NUMBERS) if (patch[k] !== undefined && Number.isFinite(Number(patch[k]))) p[k] = Number(patch[k]);
  for (const k of PROFILE_TEXT) if (patch[k] !== undefined) p[k] = s(patch[k]);
  if (p.sex !== 'F') p.sex = 'M';
  return p;
}

const words = (v) => s(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 4);

/**
 * Trova il pasto da correggere. Prima per id; se il modello ha sbagliato o inventato l'id
 * ("non l'ho trovato" era l'errore più frequente sulle correzioni), cerca nello stesso giorno
 * (o oggi) il pasto più recente dello stesso tipo o con alimenti/descrizione in comune.
 */
export function findMeal(d, a, today) {
  const byId = d.meals.find(x => x.id === s(a.id));
  if (byId) return byId;
  const date = s(a.date) && N.parseDate(s(a.date)) ? s(a.date) : today;
  const sameDay = d.meals.filter(x => x.date === date);
  if (!sameDay.length) return null;
  const want = new Set([...words(a.description), ...words(a.hint), ...items(a).flatMap(i => words(i.name)), ...words(a.old_name)]);
  const kind = s(a.meal).toLowerCase();
  let best = null, bestScore = 0;
  sameDay.forEach((m, idx) => {
    const have = new Set([...words(m.description), ...(m.items || []).flatMap(i => words(i.name))]);
    let score = 0;
    for (const w of want) if (have.has(w) || [...have].some(h => h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5)))) score += 2;
    if (kind && s(m.meal).toLowerCase() === kind) score += 3;
    score += idx / 1000; // a parità vince il più recente
    if (score > bestScore) { best = m; bestScore = score; }
  });
  if (bestScore >= 2) return best;
  // Un solo pasto quel giorno e nessun indizio contrario: è quello.
  return sameDay.length === 1 && !want.size && !kind ? sameDay[0] : null;
}

export const DIET_ACTIONS = new Set(['add_meal', 'update_meal', 'delete_meal', 'add_activity', 'update_activity', 'delete_activity', 'add_weight', 'set_steps',
  'request_photo', 'update_profile', 'add_pantry_item', 'remove_pantry_item', 'update_recipe_session', 'clear_recipe_session', 'save_recipe', 'delete_recipe']);

/**
 * Trova l'allenamento da correggere o eliminare. Prima per id esatto; se manca o è sbagliato,
 * cerca nello stesso giorno (o oggi) l'attività più recente con parole in comune.
 */
export function findActivity(d, a, today, { fallbackLast = false } = {}) {
  const list = Array.isArray(d.activities) ? d.activities : [];
  const byId = list.find(x => x.id === s(a.id));
  if (byId) return byId;
  const date = s(a.date) && N.parseDate(s(a.date)) ? s(a.date) : today;
  const sameDay = list.filter(x => x.date === date);
  if (!sameDay.length) return null;
  const want = new Set([...words(a.description), ...words(a.activity_type), ...words(a.hint), ...words(a.old_name)]);
  let best = null, bestScore = 0;
  sameDay.forEach((act, idx) => {
    const have = new Set([...words(act.description), ...words(act.type)]);
    let score = 0;
    for (const w of want) if (have.has(w) || [...have].some(h => h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5)))) score += 2;
    score += idx / 1000; // a parità vince la più recente
    if (score > bestScore) { best = act; bestScore = score; }
  });
  if (bestScore >= 2) return best;
  if (sameDay.length === 1 && !want.size) return sameDay[0];
  return fallbackLast && sameDay.length >= 1 && !want.size ? sameDay[sameDay.length - 1] : null;
}

/** Applica un'azione al diario (modificato sul posto). Ritorna il motivo se è stata chiesta una foto. */
export function applyDietAction(d, a, { today, nowIso, ms, hadPhoto = false, userText = '' }) {
  switch (a.type) {
    case 'add_meal': {
      let it = items(a, d, { preferDiary: !EXPLICIT_KCAL.test(userText) });
      // {"action":"add_meal","description":"...","kcal":-110} senza alimenti: un pasto vuoto non è un pasto.
      if (!it.length && s(a.description) && n(a.kcal) > 0) {
        it = [normalizeMealItem({ name: s(a.description).replace(/^\[[^\]]*\]\s*/, '').slice(0, 80), grams: n(a.grams) > 0 ? n(a.grams) : 0, kcal: n(a.kcal), manual: true }, d)];
      }
      if (!it.length) return null;
      const date = validDate(a.date, today);
      let meal = s(a.meal).toLowerCase() || '';
      const hour = Number(String(nowIso || '').slice(11, 13));
      if (date === today && Number.isFinite(hour) && /T\d\d/.test(String(nowIso)) && !MEAL_WORD.test(userText) && (!meal || !slotPossible(meal, hour))) meal = mealSlotFor(hour);
      d.meals.push({ id: newId('m', ms), date, meal: meal || 'spuntino', description: s(a.description), items: it, loggedAt: nowIso, hasPhoto: hadPhoto });
      return null;
    }
    case 'update_meal': {
      const m = findMeal(d, a, today);
      if (!m) return null;
      if (s(a.date)) m.date = validDate(a.date, today);
      if (s(a.meal)) m.meal = s(a.meal);
      if (s(a.description)) m.description = s(a.description);
      const old = m.items || [];
      const it = items(a, d);
      // Cambiano i grammi ma le kcal sono rimaste quelle di prima (28/11: Kaiserschmarrn 120 g → 200 g, sempre 500 kcal):
      // si riproporzionano kcal e macro.
      for (const x of it) {
        const prev = old.find(o => normName(o.name) === normName(x.name));
        if (prev && n(prev.grams) > 0 && x.grams > 0 && x.grams !== n(prev.grams) && Math.round(n(prev.kcal)) === x.kcal) {
          const f = x.grams / n(prev.grams);
          x.kcal = Math.round(n(prev.kcal) * f);
          x.protein = r1(n(prev.protein) * f); x.carbs = r1(n(prev.carbs) * f); x.fat = r1(n(prev.fat) * f);
        }
      }
      if (it.length) m.items = it;
      return null;
    }
    case 'delete_meal': { const m = findMeal(d, a, today); if (m) d.meals = d.meals.filter(x => x !== m); return null; }
    case 'add_activity': {
      const est = estimateActivity(d, a);
      d.activities.push({ id: newId('a', ms), date: validDate(a.date, today), type: s(a.activity_type) || 'allenamento', description: s(a.description), durationMin: est.durationMin, kcalBurned: est.kcalBurned });
      return null;
    }
    case 'update_activity': {
      const act = findActivity(d, a, today, { fallbackLast: true });
      if (!act) return null;
      if (s(a.date)) act.date = validDate(a.date, today);
      if (s(a.activity_type)) act.type = s(a.activity_type);
      if (s(a.description)) act.description = s(a.description);
      const hasDur = a.duration_min !== undefined && a.duration_min !== '' && a.duration_min !== null && Number(a.duration_min) > 0;
      const hasKcal = a.kcal_burned !== undefined && a.kcal_burned !== '' && a.kcal_burned !== null && Number(a.kcal_burned) > 0;
      if (hasDur) act.durationMin = Number(a.duration_min);
      if (hasKcal) act.kcalBurned = Number(a.kcal_burned);
      if (!hasDur && (!act.durationMin || act.durationMin <= 0)) act.durationMin = estimateActivity(d, act).durationMin;
      if (!hasKcal && (!act.kcalBurned || act.kcalBurned <= 0)) act.kcalBurned = estimateActivity(d, act).kcalBurned;
      return null;
    }
    case 'delete_activity': {
      const act = findActivity(d, a, today, { fallbackLast: false });
      if (act) d.activities = d.activities.filter(x => x !== act);
      return null;
    }
    case 'add_weight': {
      if (n(a.kg) <= 20) return null;
      addWeighIn(d, validDate(a.date, today), n(a.kg));
      return null;
    }
    case 'set_steps': {
      const st = Math.trunc(n(a.steps));
      if (st >= 0) d.steps[s(a.date) ? validDate(a.date, today) : today] = st;
      return null;
    }
    case 'request_photo': d.pendingPhotoRequest = s(a.reason) || 'stimare le porzioni'; d.pendingPhotoAt = nowIso; return d.pendingPhotoRequest;
    case 'update_profile': {
      if (a.field && !PROFILE_NUMBERS.concat(PROFILE_TEXT).includes(a.field)) return null;
      const patch = a.field ? { [a.field]: a.value } : { ...(a.profile || {}) };
      // "Peso 83" detto a Kestra a volte arriva come update_profile: il peso del profilo è quello iniziale e il
      // metabolismo usa l'ultima pesata, quindi senza questo il basale restava fermo. Con pesate già presenti
      // diventa una pesata di oggi e il peso iniziale resta com'era.
      if (patch.weightKg !== undefined && d.weights.length) {
        if (n(patch.weightKg) > 20) addWeighIn(d, today, n(patch.weightKg));
        delete patch.weightKg;
      } else if (n(patch.weightKg) > 20) addWeighIn(d, today, n(patch.weightKg));
      d.profile = patchProfile(d.profile, patch);
      return null;
    }
    case 'add_pantry_item': {
      const nm = s(a.name);
      if (nm) {
        const hit = d.pantry.find(x => x.name.toLowerCase() === nm.toLowerCase());
        if (hit) {
          if (s(a.quantity)) hit.quantity = s(a.quantity);
          if (s(a.category)) hit.category = s(a.category);
          hit.addedAt = today;
        } else {
          d.pantry.push({ id: newId('p', ms), name: nm, quantity: s(a.quantity), category: s(a.category) || 'generale', addedAt: today });
        }
      }
      return null;
    }
    case 'remove_pantry_item': {
      const id = s(a.id), name = s(a.name).toLowerCase();
      if (a.all === true || name === 'tutto' || name === 'dispensa') {
        d.pantry = [];
        return null;
      }
      d.pantry = d.pantry.filter(x => !((id && x.id === id) || (name && (x.name.toLowerCase() === name || x.name.toLowerCase().includes(name) || name.includes(x.name.toLowerCase())))));
      return null;
    }
    case 'update_recipe_session': {
      const prev = d.activeRecipeSession || { title: '', currentStep: '', ingredientsNeeded: '', notes: '', startedAt: nowIso };
      d.activeRecipeSession = {
        title: s(a.title) || prev.title, currentStep: s(a.current_step) || prev.currentStep,
        ingredientsNeeded: s(a.ingredients_needed) || prev.ingredientsNeeded, notes: s(a.notes) || prev.notes, startedAt: prev.startedAt || nowIso,
      };
      return null;
    }
    case 'clear_recipe_session': d.activeRecipeSession = null; return null;
    case 'save_recipe': {
      const title = s(a.title) || d.activeRecipeSession?.title;
      if (!title) return null;
      const it = items(a);
      const tot = (k, f) => (n(a[k]) > 0 ? n(a[k]) : it.reduce((x, i) => x + i[f], 0));
      d.savedRecipes.push({
        id: newId('rec', ms), title, ingredients: it, instructions: s(a.instructions) || d.activeRecipeSession?.notes || '',
        totalKcal: tot('total_kcal', 'kcal'), totalProtein: tot('total_protein', 'protein'), totalCarbs: tot('total_carbs', 'carbs'), totalFat: tot('total_fat', 'fat'), createdAt: today,
      });
      d.activeRecipeSession = null;
      return null;
    }
    case 'delete_recipe': {
      const id = s(a.id), title = s(a.title).toLowerCase();
      d.savedRecipes = d.savedRecipes.filter(x => !((id && x.id === id) || (title && x.title.toLowerCase() === title)));
      return null;
    }
    default: return null;
  }
}

/** Importa il diario dell'app Android: unisce senza duplicare (per id / data) e non cancella nulla. */
export function mergeLegacy(current, legacy) {
  const d = { ...current };
  const byId = (a, b) => { const seen = new Set(a.map(x => x.id)); return a.concat((b || []).filter(x => x && x.id && !seen.has(x.id))); };
  d.meals = byId(d.meals, legacy.meals);
  d.activities = byId(d.activities, legacy.activities);
  d.pantry = byId(d.pantry, legacy.pantry);
  d.savedRecipes = byId(d.savedRecipes, legacy.savedRecipes);
  const wDates = new Set(d.weights.map(w => w.date));
  d.weights = d.weights.concat((legacy.weights || []).filter(w => w && w.date && !wDates.has(w.date)));
  d.steps = { ...(legacy.steps || {}), ...d.steps };
  for (const [k, v] of Object.entries(legacy.steps || {})) d.steps[k] = Math.max(Number(d.steps[k] || 0), Number(v || 0));
  const complete = (p) => p && p.birthDate && p.heightCm > 0;
  if (!complete(d.profile) && legacy.profile) d.profile = patchProfile({ ...d.profile, appearanceNotes: s(legacy.profile.appearanceNotes) }, legacy.profile);
  if (!d.activeRecipeSession && legacy.activeRecipeSession) d.activeRecipeSession = legacy.activeRecipeSession;
  return d;
}

const r = Math.round;
const f1 = (v) => Number(v).toFixed(1);
const f2 = (v) => Number(v).toFixed(2);
const sign = (v) => (v >= 0 ? `+${v}` : `${v}`);
const mealOrder = (m) => ({ colazione: 0, pranzo: 1, spuntino: 2 }[m] ?? 3);

/** Tre righe sempre presenti nel contesto: costano poco e tengono Jarvis aggiornato sulla giornata. */
export function dietBrief(d, today) {
  const t = N.todaySummary(d, today);
  if (!t.profileComplete) return 'DIETA: profilo non ancora completo (servono data di nascita, altezza e peso).';
  return `DIETA OGGI: target ${t.target} kcal, mangiato ${t.eaten}, rimanenti ${t.remaining} kcal; proteine ${t.protein}/${t.proteinTarget} g; passi ${t.steps}.`
    + (d.activeRecipeSession ? ` Ricetta in corso: ${d.activeRecipeSession.title}.` : '');
}

/** Frasi che richiedono lo storico dieta/peso oltre gli ultimi 3 giorni (altrimenti il blocco compatto risparmia ~6k token). */
export const HISTORY_DIET_RE = /(settiman|mese|mesi|storic|andament|ultim[io]\s+\d+\s+giorn|giorn[io]\s+fa|media|cumulativ|bilancio|progress|dal\s+\d|scors[oa]|passat[oa]|luned|marted|mercoled|gioved|venerd|sabato|domenica)/i;

/** Contesto completo del modulo, in blocchi con priorità: i meno importanti saltano se il modello ha poco spazio. */
export function dietContext(d, today, { compact = false, sportOnly = false } = {}) {
  const p = d.profile;
  const adapt = N.weeklyAdaptive(d, today);
  const cum = N.cumulativeBalance(d, today);
  const month = N.monthlyBalance(d, today);
  const tt = N.totals(d, today);
  const target = adapt.adaptiveDailyTarget + r(tt.burned * 0.5 + tt.stepBonus);
  const remaining = target - r(tt.kcal);
  const blocks = [];

  blocks.push({ prio: 1, text: [
    'PROFILO',
    `- Sesso ${p.sex === 'F' ? 'femmina' : 'maschio'}, età ${N.age(p.birthDate, today)}, altezza ${r(p.heightCm)} cm, peso attuale ${f1(N.currentWeight(d))} kg`,
    `- Obiettivo ${p.goal}${p.targetWeightKg > 0 ? ` fino a ${f1(p.targetWeightKg)} kg` : ''}, ritmo ${p.weeklyChangeKg} kg/settimana, attività: ${p.activityLevel}`,
    `- Metabolismo basale ${r(N.bmr(d, today))} kcal, mantenimento ~${r(N.maintenance(d, today))} kcal, target base ${adapt.baseDailyTarget} kcal, proteine ~${N.proteinTarget(d)} g`,
    weighInNote(d, today),
    p.foodLikes ? `- Gli piace: ${p.foodLikes}` : null, p.foodDislikes ? `- Evita: ${p.foodDislikes}` : null, p.dietNotes ? `- Note: ${p.dietNotes}` : null,
    p.appearanceNotes ? `- Fisico: ${p.appearanceNotes}` : null,
    '',
    'BILANCIO DI OGGI (target adattivo settimanale)',
    `- Target adattato di oggi: ${adapt.adaptiveDailyTarget} kcal (${sign(adapt.deltaKcal)} rispetto al base)`,
    `- Passi ${tt.steps} (+${r(tt.stepBonus)} kcal al budget, 50% del bruciato), attività ${r(tt.burned)} kcal (+${r(tt.burned * 0.5)} kcal al budget)`,
    `- TARGET EFFETTIVO DI OGGI: ${target} kcal · mangiato ${r(tt.kcal)} kcal · RIMANENTI ${remaining} kcal`,
    `- Stima target di domani: ~${adapt.estimatedTomorrowTarget} kcal (${sign(adapt.tomorrowDeltaKcal)})`,
    `- Settimana: consumate ${adapt.consumedThisWeek} kcal nei giorni passati, restano ${adapt.remainingBudgetWeek} kcal su ${adapt.daysRemaining} giorni (oggi incluso)`,
    `- Ogni passo vale ~${(N.kcalPerStep(d)).toFixed(3)} kcal.`,
  ].filter(x => x !== null).join('\n') });

  if (d.activeRecipeSession) {
    const x = d.activeRecipeSession;
    blocks.push({ prio: 1, text: `RICETTA IN CORSO: ${x.title}\n- Passaggio: ${x.currentStep}\n- Dosi: ${x.ingredientsNeeded}\n- Note: ${x.notes}` });
  }
  if (d.pendingPhotoRequest) blocks.push({ prio: 1, text: `Hai chiesto una foto per: ${d.pendingPhotoRequest}` });

  const diaryLines = (from, to) => {
    const lines = [];
    for (let i = from; i <= to; i++) {
      const date = N.addDays(today, -i);
      const meals = d.meals.filter(m => m.date === date);
      const acts = d.activities.filter(a => a.date === date);
      const steps = Number(d.steps[date] || 0);
      if (!meals.length && !acts.length && !steps && i > 0) continue;
      const t = N.totals(d, date);
      lines.push(`## ${date}${i === 0 ? ' (OGGI)' : i === 1 ? ' (IERI)' : ''} — ${r(t.kcal)} kcal (P${r(t.protein)} C${r(t.carbs)} G${r(t.fat)}), attività ${r(t.burned)} kcal, passi ${steps}`);
      for (const m of [...meals].sort((a, b) => mealOrder(a.meal) - mealOrder(b.meal))) {
        lines.push(`  - [${m.id}] ${m.meal}: ${(m.items || []).map(i => `${i.name} ${r(i.grams)}g ${r(i.kcal)}kcal`).join('; ') || m.description}`);
      }
      for (const a of acts) lines.push(`  - [${a.id}] attività ${a.type}: ${a.description} ${r(a.durationMin)} min ~${r(a.kcalBurned)} kcal`);
    }
    return lines.join('\n');
  };
  blocks.push({ prio: 1, text: 'DIARIO ULTIMI 3 GIORNI (gli id servono per update/delete)\n' + diaryLines(0, 2) });

  if (!sportOnly) {
    blocks.push({ prio: 2, text: d.pantry.length
      ? 'DISPENSA\n' + d.pantry.map(i => `- [${i.id}] ${i.name}${i.quantity ? ` (${i.quantity})` : ''} [${i.category}]`).join('\n')
      : 'DISPENSA: vuota.' });
    if (d.savedRecipes.length) {
      blocks.push({ prio: 2, text: 'RICETTARIO\n' + d.savedRecipes.map(x => `- [${x.id}] "${x.title}": ~${r(x.totalKcal)} kcal (P${r(x.totalProtein)} C${r(x.totalCarbs)} G${r(x.totalFat)}) | ${(x.ingredients || []).map(i => `${i.name} (${r(i.grams)}g)`).join(', ')}`).join('\n') });
    }
  }

  blocks.push({ prio: 3, text: [
    `BILANCIO CUMULATIVO (dal ${cum.startDate}, ${cum.totalDays} giorni, ${cum.activeDaysCount} contati nelle medie${cum.isFirstDayZeroExcluded ? ', primo giorno a zero escluso' : ''})`,
    `- Deficit totale vs mantenimento: ${cum.cumulativeDeficitVsMaintenance} kcal → perdita stimata ${f2(cum.estimatedWeightLossKg)} kg`,
    cum.actualWeightLossKg != null ? `- Bilancia: ${cum.startWeightKg} kg → ${cum.currentWeightKg} kg (${cum.actualWeightLossKg >= 0 ? '-' : '+'}${f1(Math.abs(cum.actualWeightLossKg))} kg)` : '',
    `- Medie: netto ${cum.avgNetKcalPerDay} kcal/g, deficit ${cum.avgDeficitPerDay} kcal/g, passi ${cum.avgStepsPerDay}/g`,
    `ULTIMI 30 GIORNI: cibo ${month.foodKcalTotal} kcal, bonus attività ${month.totalActivityCredits} kcal, netto ${month.netConsumedTotal} kcal; vs target ${sign(month.netDifferenceVsTarget)} kcal; deficit reale ${month.realizedDeficitVsMaintenance} kcal (${f2(month.estimatedWeightChangeKg)} kg stimati)`,
    d.weights.length ? 'PESATE: ' + [...d.weights].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-20).map(w => `${w.date} ${w.kg}kg`).join(', ') : '',
  ].filter(Boolean).join('\n') });

  if (!compact) {
    const older = diaryLines(3, 30);
    if (older) blocks.push({ prio: 4, text: 'DIARIO GIORNI 4-31\n' + older });
    blocks.push({ prio: 5, text: 'STORICO GIORNO PER GIORNO ("in quel momento")\n' + cum.dailyProgressList.slice(-15).map(x =>
      `- [${x.date}] netto ${x.netConsumed} kcal, deficit ${x.dailyDeficit}; cumulato ${x.cumulativeDeficit} kcal, stima ${f2(-x.cumulativeEstimatedWeightChangeKg)} kg${x.recordedWeightKg != null ? `, peso ${x.recordedWeightKg} kg` : ''}`).join('\n') });
  }
  return blocks;
}

export const DIET_KEYWORDS = /(\d\s*k?call?\b|mangi|pasto|pasti|colazione|pranzo|cena|spuntin|merenda|kcal|calori|protein|carboidrat|grassi|macro|peso|pesat|bilancia|dieta|dimagr|deficit|ricett|dispensa|frigo|cucin|fame|spesa|ingredient|allenament|palestra|corsa|corso|camminat|passi|bruciat|sgarr|pizza|pasta|pollo|riso|uova|grammi|porzion|digiun|massa|addominal|nuot|bici)/i;

export const DIET_RULES = `REGOLE DIETA E ALLENAMENTO
- Pasti: stima grammi, kcal e macro e registra con add_meal. Se le quantità sono vaghe e contano, chiedi la quantità o una foto (request_photo).
- Dopo aver registrato un pasto di' le kcal stimate e quante ne restano oggi rispetto al TARGET EFFETTIVO DI OGGI.
- Pasti dimenticati o sgarri di giorni passati: registrali sulla data giusta, rassicura (il bilancio è settimanale) e spiega come si adatta il target dei prossimi giorni, senza digiuni.
- Se si parla di un pasto già registrato usa update_meal con il suo id (dal diario qui sopra). Se non vedi l'id, metti date, meal e gli alimenti: il pasto si ritrova da solo. Se manca il tipo di pasto, deducilo dall'ora.
- Allenamenti: add_activity con kcal bruciate stimate in modo prudente. Se l'utente corregge peso, ripetizioni, descrizione o calorie di un allenamento già registrato usa SEMPRE update_activity (con id dal diario oppure date e descrizione/tipo: non duplicare né cancellare se basta aggiornare). Passi detti a voce: set_steps. Peso: add_weight.
- Ricette: quando dai una ricetta o si cucina usa l'azione recipe (sessione di cucina a schermo con dosi e passaggi); "salva la ricetta" → recipe_save; a fine cottura recipe_close. update_recipe_session e save_recipe restano solo per le vecchie sessioni.
- Adatta sempre le dosi di una ricetta al budget di oggi e a ciò che c'è in dispensa, spiegando le modifiche.
- Dispensa: proponi pasti partendo da ciò che c'è; aggiungi con add_pantry_item ciò che l'utente compra o mostra in foto; rimuovi con remove_pantry_item ciò che finisce.
- Mai diete estreme o compensazioni dannose.`;

/**
 * Il basale si ricalcola solo con una pesata nuova (add_weight): se l'ultima è vecchia il modello lo sa e,
 * quando Alessio dice di essere dimagrito, chiede o registra il peso invece di dire che "è normale".
 */
export function weighInNote(d, today) {
  const last = [...(d.weights || [])].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  if (!last || !N.parseDate(last.date) || !N.parseDate(today)) return null;
  const days = N.daysBetween(last.date, today);
  return days > 14
    ? `- Ultima pesata ${last.date} (${days} giorni fa): basale e target usano quel peso. Se dice di essere dimagrito o dà un peso nuovo, registralo con add_weight.`
    : `- Ultima pesata ${last.date}.`;
}

// ---------------------------------------------------------------- correzione delle sole calorie
// "No sono 120 cal", "Le patatine sono 150 cal", "Calorie: ~120 kcal" (chat del 02-03/12): il Capo corregge le kcal
// del pasto appena segnato. Prima il modello ne aggiungeva uno nuovo o cambiava i grammi (30 g → 75 g):
// qui si corregge il pasto giusto, a zero token, tenendo i grammi.
// "call" (dettato o scritto in fretta: "Sono 168 call la fanta", "Totale sono 1000 call") vale come "cal" (backup 21/12).
const KCAL_NUM = /~?\s*(\d{1,4}(?:[.,]\d+)?)\s*(?:k?call?\b|kcal|calorie)/i;
const GENERIC_WORDS = /^(?:sono|erano|fanno|calorie|realta|quelle|quelli|quella|quello|totale|totali|tutto|tutti|circa|siamo|stiamo|sulle|invece|forse|penso)$/;
// Il pasto nominato per tipo ("il pranzo è più su 250", anche "ranzo" dal dettato): si corregge tutto quel pasto.
const SLOT_WORDS = [['pranzo', /\bp?ranz[oi]\b/i], ['cena', /\bcen[ae]\b/i], ['colazione', /\bcolazion[ei]\b/i], ['spuntino', /\b(?:spuntin[oi]|merend[ae])\b/i]];
const NEW_FOOD = /\b(?:aggiung\w*|segna\w*|registra\w*|mangiat\w*|bevut\w*|altri|altre|altro|anche|ancora|ricalcola\w*)\b/i;

/** Il pasto e gli alimenti da correggere, oppure null se la frase non è una correzione delle kcal. */
export function kcalCorrectionTarget(d, text, { nowIso, maxAgeMin = 240 } = {}) {
  const t = s(text);
  const m = KCAL_NUM.exec(t);
  if (!m || /\?/.test(t) || t.split(/\s+/).length > 14) return null;
  if (/\b(?:ogni|per|x|su)\s*100\b|\/\s*100|al\s+(?:etto|chilo)/i.test(t) || /\bnon\b/i.test(t) || NEW_FOOD.test(t)) return null;
  const kcal = Number(m[1].replace(',', '.'));
  if (!(kcal >= 5 && kcal <= 3000)) return null;
  // Deve suonare come una correzione: "no", "sono/erano/fa/fanno", "calorie:", "in realtà", oppure solo il numero.
  const rest = t.replace(KCAL_NUM, ' ').replace(/[~:.,!]/g, ' ').trim();
  const corrective = /^(?:no\b|sono\b|erano\b|fa\b|fanno\b|calorie\b|in\s+realt[aà]|correggi|le\b|il\b|la\b|lo\b|i\b|gli\b|per\b|quell)/i.test(t) || /\b(?:sono|erano|fa|fanno|fai)\b/i.test(rest) || !rest;
  if (!corrective) return null;
  const now = Date.parse(String(nowIso || '').slice(0, 16) + ':00Z');
  if (!Number.isFinite(now)) return null;
  const recent = (d.meals || []).filter(x => {
    const at = Date.parse(String(x.loggedAt || '').slice(0, 16) + ':00Z');
    return Number.isFinite(at) && now - at >= 0 && now - at <= maxAgeMin * 60_000 && (x.items || []).length;
  });
  if (!recent.length) return null;
  // "Il pranzo è più su 250 call": tutto il pasto di quel tipo segnato per ultimo.
  const slot = SLOT_WORDS.find(([, re]) => re.test(rest))?.[0];
  if (slot) {
    const same = recent.filter(x => x.meal === slot);
    if (!same.length) return null;
    const meal = same.reduce((a, b) => (String(b.loggedAt) >= String(a.loggedAt) ? b : a));
    // "per pranzo 400 kcal di pasta" con la pasta che non c'è: è un cibo nuovo, non una correzione.
    const names = meal.items.flatMap(i => words(i.name));
    const other = words(rest.replace(SLOT_WORDS.find(([k]) => k === slot)[1], ' '))
      .filter(w => !GENERIC_WORDS.test(w) && !names.some(b => b.startsWith(w.slice(0, 5)) || w.startsWith(b.slice(0, 5))));
    if (other.length) return null;
    return { meal, items: meal.items, kcal: Math.round(kcal) };
  }
  const want = words(rest);
  const hits = (x) => (x.items || []).filter(i => { const w = words(i.name); return want.some(a => w.some(b => b.startsWith(a.slice(0, 5)) || a.startsWith(b.slice(0, 5)))); });
  let meal = null, chosen = [];
  for (let i = recent.length - 1; i >= 0 && !meal; i--) { const h = hits(recent[i]); if (h.length) { meal = recent[i]; chosen = h; } }
  // "la mela caramellata e il vino ~460": più cibi nominati insieme = il totale di quel pasto.
  if (meal && chosen.length < meal.items.length && /\s(?:e|con|più|piu)\s/i.test(rest)) chosen = meal.items;
  if (!meal) {
    // Nessun cibo nominato: il pasto segnato per ultimo. Se nominava un cibo che non c'è, non si tocca niente.
    if (want.some(w => !GENERIC_WORDS.test(w))) return null;
    meal = recent.reduce((a, b) => (String(b.loggedAt) >= String(a.loggedAt) ? b : a));
    chosen = meal.items;
  }
  return { meal, items: chosen, kcal: Math.round(kcal) };
}

/** Applica la correzione: le kcal dette diventano il totale degli alimenti scelti, grammi invariati. */
export function applyKcalCorrection(target) {
  if (!target) return false;
  const { items: list, kcal } = target;
  const tot = list.reduce((a, i) => a + n(i.kcal), 0);
  if (Math.round(tot) === kcal) return false;
  list.forEach((i) => {
    const share = tot > 0 ? n(i.kcal) / tot : 1 / list.length;
    const newK = Math.round(kcal * share);
    const f = n(i.kcal) > 0 ? newK / n(i.kcal) : 0;
    if (f > 0) { i.protein = r1(n(i.protein) * f); i.carbs = r1(n(i.carbs) * f); i.fat = r1(n(i.fat) * f); }
    i.kcal = newK;
  });
  // Arrotondando voce per voce il totale può uscire 249 invece di 250: la differenza va alla voce più grande.
  const diff = kcal - list.reduce((a, i) => a + n(i.kcal), 0);
  if (diff && list.length) { const big = list.reduce((a, b) => (n(b.kcal) > n(a.kcal) ? b : a)); big.kcal = n(big.kcal) + diff; }
  return true;
}
