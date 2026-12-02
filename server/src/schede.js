// Schede statiche, liste riutilizzabili, sequenze cicliche (es. Allenamento A -> B -> C -> A)
// e storico dei carichi/ripetizioni per ogni esercizio.
// Le schede si salvano una volta e si riaprono sempre uguali senza farle rigenerare al modello.

import { kvGet, kvSet } from './db.js';
import { today as todayOf, nowIso as nowIsoOf } from './clock.js';

const KEY = 'schede';
const MAX_TOPICS = 40;
const MAX_CARDS_PER_TOPIC = 20;
const MAX_ITEMS_PER_CARD = 60;
const MAX_HISTORY_PER_ITEM = 60;

export const SCHEDE_ACTIONS = new Set([
  'scheda_save',
  'scheda_edit_item',
  'scheda_open',
  'scheda_close',
  'scheda_log',
  'scheda_toggle',
  'scheda_complete',
  'scheda_delete',
  'scheda_set_next',
]);

export const SCHEDE_WORDS = /\b(?:scheda|schede|lista|liste|sequenz\w*|ciclic\w*|caric\w*|pes[oi]|ripetizion\w*|serie(?!\s+tv)|allenament\w*|palestr\w*|progressione|progressioni|esercizio|esercizi|giorno\s*[a-d1-4]|prossim[oa]\s+(?:scheda|allenamento|giro))\b/i;

const s = (v) => (v == null ? '' : String(v)).trim();
const norm = (v) => s(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const numOrNull = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};
const intOrNull = (v) => {
  if (v == null || v === '') return null;
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};
let seq = 0;
const makeId = (prefix, ms = Date.now()) => `${prefix}${Number(ms || Date.now()).toString(36)}${(++seq).toString(36)}`;

export function load(db) {
  const raw = kvGet(db, KEY, null);
  if (!raw || typeof raw !== 'object') return { topics: [], active: null };
  const topics = Array.isArray(raw.topics) ? raw.topics.filter(t => t && t.id && t.name) : [];
  const active = raw.active && raw.active.topicId && raw.active.cardId ? raw.active : null;
  return { topics, active };
}

export function save(db, data) {
  const clean = {
    topics: (data.topics || []).slice(0, MAX_TOPICS),
    active: data.active || null,
  };
  kvSet(db, KEY, clean);
  return clean;
}

/** Converte un item grezzo (stringa o oggetto) in voce strutturata. */
export function parseItem(raw, ms, prevItem = null) {
  if (typeof raw === 'string') {
    let txt = raw.trim();
    if (!txt) return null;
    // Estrae eventuali "4x8 60kg" o "3x10" dal testo
    let sets = null, reps = '', weightKg = null;
    const mWeight = /(\d+(?:[.,]\d+)?)\s*(?:kg|chili)\b/i.exec(txt);
    if (mWeight) {
      weightKg = numOrNull(mWeight[1]);
      txt = (txt.slice(0, mWeight.index) + txt.slice(mWeight.index + mWeight[0].length)).trim();
    }
    const mSet = /(\d+)\s*[x*×]\s*(\d+(?:\s*[-–]\s*\d+)?|max|sfinimento|cedimento|\d+\s*s(?:ec)?)\b/i.exec(txt);
    if (mSet) {
      sets = intOrNull(mSet[1]);
      reps = s(mSet[2]);
      txt = (txt.slice(0, mSet.index) + txt.slice(mSet.index + mSet[0].length)).trim();
    }
    const name = txt.replace(/^[-•*:\s]+|[-–—,:;\s]+$/g, '').trim() || raw.trim();
    return {
      id: prevItem?.id || makeId('i', ms),
      name: name.slice(0, 100),
      sets: sets ?? prevItem?.sets ?? null,
      reps: reps || prevItem?.reps || '',
      weightKg: weightKg ?? prevItem?.weightKg ?? null,
      note: prevItem?.note || '',
      done: !!prevItem?.done,
      history: Array.isArray(prevItem?.history) ? prevItem.history.slice(-MAX_HISTORY_PER_ITEM) : [],
    };
  }
  if (!raw || typeof raw !== 'object') return null;
  const name = s(raw.name || raw.title || raw.label || raw.exercise);
  if (!name) return null;
  const sets = intOrNull(raw.sets ?? raw.serie) ?? prevItem?.sets ?? null;
  const reps = s(raw.reps ?? raw.ripetizioni) || prevItem?.reps || '';
  const weightKg = numOrNull(raw.weightKg ?? raw.weight_kg ?? raw.peso ?? raw.weight) ?? prevItem?.weightKg ?? null;
  const note = s(raw.note ?? raw.notes) || prevItem?.note || '';
  const history = Array.isArray(raw.history)
    ? raw.history.slice(-MAX_HISTORY_PER_ITEM)
    : (Array.isArray(prevItem?.history) ? prevItem.history.slice(-MAX_HISTORY_PER_ITEM) : []);
  return {
    id: prevItem?.id || s(raw.id) || makeId('i', ms),
    name: name.slice(0, 100),
    sets,
    reps: reps.slice(0, 30),
    weightKg,
    note: note.slice(0, 160),
    done: raw.done != null ? !!raw.done : !!prevItem?.done,
    history,
  };
}

function findTopicObj(data, query) {
  const q = norm(query);
  if (!q) return null;
  return data.topics.find(t => t.id === query || norm(t.name) === q)
    || data.topics.find(t => norm(t.name).includes(q) || q.includes(norm(t.name)))
    || null;
}

function findCardObj(topic, query) {
  if (!topic || !Array.isArray(topic.cards)) return null;
  const q = norm(query);
  if (!q) return null;
  // Supporta query brevi come "a", "b", "c", "scheda a", "giorno b"
  const shortCode = q.replace(/^(?:scheda|giorno|lista)\s+/i, '').trim();
  return topic.cards.find(c => c.id === query || norm(c.name) === q)
    || topic.cards.find(c => {
      const cn = norm(c.name);
      const cShort = cn.replace(/^(?:scheda|giorno|lista)\s+/i, '').trim();
      return cShort === shortCode || cShort.startsWith(shortCode + ' ') || cn === `scheda ${shortCode}` || cn === `giorno ${shortCode}`;
    })
    || topic.cards.find(c => norm(c.name).includes(q) || (shortCode.length >= 2 && norm(c.name).includes(shortCode)))
    || null;
}

function findItemObj(card, query) {
  if (!card || !Array.isArray(card.items)) return null;
  const q = norm(query);
  if (!q) return null;
  return card.items.find(it => it.id === query || norm(it.name) === q)
    || card.items.find(it => norm(it.name).includes(q) || q.includes(norm(it.name)))
    || null;
}

function findItemAcross(data, query) {
  const q = norm(query);
  if (!q) return null;
  // 1. Prima cerca nella scheda attiva
  if (data.active) {
    const t = data.topics.find(x => x.id === data.active.topicId);
    const c = t?.cards?.find(x => x.id === data.active.cardId);
    const it = findItemObj(c, query);
    if (it) return { topic: t, card: c, item: it };
  }
  // 2. Poi match esatto ovunque
  for (const t of data.topics) {
    for (const c of (t.cards || [])) {
      const exact = (c.items || []).find(it => norm(it.name) === q);
      if (exact) return { topic: t, card: c, item: exact };
    }
  }
  // 3. Poi match parziale
  for (const t of data.topics) {
    for (const c of (t.cards || [])) {
      const part = findItemObj(c, query);
      if (part) return { topic: t, card: c, item: part };
    }
  }
  return null;
}

/** Formatta una voce in forma compatta leggibile (es. "Panca piana · 4x8 · 60 kg"). */
export function formatItemLine(it) {
  const parts = [it.name];
  if (it.sets && it.reps) parts.push(`${it.sets}×${it.reps}`);
  else if (it.reps) parts.push(`${it.reps}`);
  else if (it.sets) parts.push(`${it.sets} serie`);
  if (it.weightKg != null) parts.push(`${String(it.weightKg).replace('.', ',')} kg`);
  if (it.note) parts.push(`(${it.note})`);
  return parts.join(' · ');
}

function formatDateIt(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(isoDate));
  return m ? `${m[3]}/${m[2]}` : s(isoDate);
}

/** Ritorna stato pronto per il frontend (/api/state e /api/schede). */
export function viewState(db) {
  const data = load(db);
  let activeView = null;
  if (data.active) {
    const t = data.topics.find(x => x.id === data.active.topicId);
    const c = t?.cards?.find(x => x.id === data.active.cardId);
    if (t && c) {
      activeView = {
        topicId: t.id,
        topicName: t.name,
        cyclic: !!t.cyclic,
        cardId: c.id,
        cardName: c.name,
        kind: c.kind || 'lista',
        itemIndex: Math.min(Math.max(0, Number(data.active.itemIndex) || 0), Math.max(0, c.items.length - 1)),
        items: c.items,
        openedAt: data.active.openedAt || 0,
      };
    }
  }
  return {
    topics: data.topics.map(t => {
      const idx = t.cards.length ? ((Number(t.currentIndex) || 0) % t.cards.length) : 0;
      const nextCard = t.cards[idx] || null;
      return {
        ...t,
        currentIndex: idx,
        nextCardId: nextCard?.id || null,
        nextCardName: nextCard?.name || '',
      };
    }),
    active: activeView,
  };
}

/** Crea o aggiorna una scheda in un argomento, preservando lo storico carichi degli esercizi omonimi. */
export function saveCard(db, params, ms, tz) {
  const topicName = s(params.topic || params.argomento || params.group);
  const cardName = s(params.card || params.name || params.scheda || params.title);
  if (!topicName || !cardName) return { ok: false, error: 'Servono argomento e nome scheda.' };

  const data = load(db);
  const iso = nowIsoOf(ms, tz);
  let topic = findTopicObj(data, topicName);
  if (!topic) {
    topic = {
      id: makeId('t', ms),
      name: topicName.slice(0, 60),
      cyclic: params.cyclic != null ? !!params.cyclic : false,
      currentIndex: 0,
      lastDoneAt: '',
      lastDoneCardId: '',
      cards: [],
      updatedAt: iso,
    };
    data.topics.push(topic);
  } else {
    if (params.cyclic != null) topic.cyclic = !!params.cyclic;
    topic.updatedAt = iso;
  }

  let card = findCardObj(topic, cardName);
  const prevItems = card?.items || [];
  const rawItems = Array.isArray(params.items) ? params.items : [];
  const nextItems = [];
  for (const r of rawItems.slice(0, MAX_ITEMS_PER_CARD)) {
    const rName = typeof r === 'string' ? norm(r.replace(/\d+\s*[x*×]\s*\S+|\d+(?:[.,]\d+)?\s*(?:kg|chili)/gi, '')) : norm(r?.name || r?.title || r?.label || r?.exercise);
    const prev = prevItems.find(p => norm(p.name) === rName) || null;
    const parsed = parseItem(r, ms, prev);
    if (parsed) nextItems.push(parsed);
  }

  const inferredKind = s(params.kind).toLowerCase() === 'allenamento'
    || /allenament|palestr|workout|eserciz|spinta|tirata|gambe|petto|dorso/i.test(`${topicName} ${cardName}`)
    || nextItems.some(it => it.sets != null || it.weightKg != null)
    ? 'allenamento'
    : 'lista';

  if (card) {
    card.name = cardName.slice(0, 60);
    card.kind = params.kind ? s(params.kind).toLowerCase() : (card.kind || inferredKind);
    if (rawItems.length || params.replaceEmpty) card.items = nextItems;
    card.updatedAt = iso;
  } else {
    if (topic.cards.length >= MAX_CARDS_PER_TOPIC) return { ok: false, error: 'Limite schede per argomento raggiunto.' };
    card = {
      id: makeId('c', ms),
      name: cardName.slice(0, 60),
      kind: inferredKind,
      items: nextItems,
      updatedAt: iso,
    };
    topic.cards.push(card);
    // Se ci sono 2+ schede in un argomento di allenamento e cyclic non è stato forzato a false, abilita la sequenza ciclica.
    if (params.cyclic == null && topic.cards.length >= 2 && inferredKind === 'allenamento') {
      topic.cyclic = true;
    }
  }

  if (params.open) {
    data.active = { topicId: topic.id, cardId: card.id, itemIndex: 0, openedAt: ms };
  }
  save(db, data);
  return { ok: true, topic, card };
}

/** Modifica, aggiunge o rimuove una singola voce in una scheda esistente. */
export function editItem(db, params, ms, tz) {
  const data = load(db);
  const topic = params.topic ? findTopicObj(data, params.topic) : (data.active ? data.topics.find(t => t.id === data.active.topicId) : null);
  if (!topic) return { ok: false, error: 'Argomento non trovato.' };
  const card = params.card
    ? findCardObj(topic, params.card)
    : (data.active && data.active.topicId === topic.id
      ? topic.cards.find(c => c.id === data.active.cardId)
      : topic.cards[topic.currentIndex || 0] || topic.cards[0]);
  if (!card) return { ok: false, error: 'Scheda non trovata.' };

  const mode = s(params.mode || 'replace').toLowerCase();
  const iso = nowIsoOf(ms, tz);

  if (mode === 'add') {
    if (card.items.length >= MAX_ITEMS_PER_CARD) return { ok: false, error: 'Scheda piena.' };
    const item = parseItem(params, ms);
    if (!item) return { ok: false, error: 'Nome voce mancante.' };
    card.items.push(item);
    card.updatedAt = iso;
    save(db, data);
    return { ok: true, topic, card, item };
  }

  const targetName = s(params.old_name || params.oldName || params.target || params.name);
  const idx = card.items.findIndex(it => it.id === params.itemId || norm(it.name) === norm(targetName) || (norm(targetName).length >= 3 && norm(it.name).includes(norm(targetName))));
  if (idx < 0) return { ok: false, error: `Voce "${targetName}" non trovata nella scheda ${card.name}.` };

  if (mode === 'remove' || mode === 'delete') {
    const [removed] = card.items.splice(idx, 1);
    card.updatedAt = iso;
    save(db, data);
    return { ok: true, topic, card, removed };
  }

  // mode === 'replace' / 'update'
  const prev = card.items[idx];
  const nextName = s(params.new_name || params.newName || params.name) || prev.name;
  const sets = params.sets != null ? intOrNull(params.sets) : prev.sets;
  const reps = params.reps != null ? s(params.reps) : prev.reps;
  const weightKg = params.weightKg != null || params.weight_kg != null || params.peso != null
    ? numOrNull(params.weightKg ?? params.weight_kg ?? params.peso)
    : prev.weightKg;
  const note = params.note != null ? s(params.note) : prev.note;
  // Se cambia nome dell'esercizio, azzera lo storico del vecchio esercizio; se cambia solo reps/peso/note, lo mantiene.
  const keepHistory = norm(nextName) === norm(prev.name);
  card.items[idx] = {
    ...prev,
    name: nextName.slice(0, 100),
    sets,
    reps: reps.slice(0, 30),
    weightKg,
    note: note.slice(0, 160),
    history: keepHistory ? prev.history : [],
  };
  card.updatedAt = iso;
  save(db, data);
  return { ok: true, topic, card, item: card.items[idx] };
}

/** Apre una scheda (o la prossima nella sequenza ciclica se card non è specificata). */
export function openCard(db, { topic: topicQuery, card: cardQuery } = {}, ms = Date.now()) {
  const data = load(db);
  let topic = topicQuery ? findTopicObj(data, topicQuery) : null;
  let card = null;

  if (!topic && cardQuery) {
    // Cerca una scheda con quel nome in qualsiasi argomento
    for (const t of data.topics) {
      const hit = findCardObj(t, cardQuery);
      if (hit) { topic = t; card = hit; break; }
    }
  }
  if (!topic && data.topics.length === 1) {
    topic = data.topics[0];
  }
  if (!topic && !topicQuery) {
    // Se chiede "che allenamento/scheda tocca oggi" e c'è un argomento ciclico, usa quello
    topic = data.topics.find(t => t.cyclic) || data.topics[0] || null;
  }
  if (!topic || !topic.cards.length) return { ok: false, error: 'Nessuna scheda salvata trovata.' };

  if (!card) {
    card = cardQuery ? findCardObj(topic, cardQuery) : null;
  }
  if (!card) {
    const idx = topic.cards.length ? ((Number(topic.currentIndex) || 0) % topic.cards.length) : 0;
    card = topic.cards[idx];
  }
  if (!card) return { ok: false, error: 'Scheda non trovata.' };

  const firstTodo = card.items.findIndex(it => !it.done);
  data.active = {
    topicId: topic.id,
    cardId: card.id,
    itemIndex: firstTodo >= 0 ? firstTodo : 0,
    openedAt: ms,
  };
  save(db, data);
  return { ok: true, topic, card, isNextInCycle: !!topic.cyclic && topic.cards[topic.currentIndex % topic.cards.length]?.id === card.id };
}

export function closeActive(db) {
  const data = load(db);
  if (!data.active) return false;
  data.active = null;
  save(db, data);
  return true;
}

/** Registra peso/serie/ripetizioni nello storico di un esercizio e avanza all'esercizio successivo. */
export function logExercise(db, params, ms, tz) {
  const data = load(db);
  const date = todayOf(ms, tz);
  let topic = null, card = null, item = null;

  if (params.topic) {
    topic = findTopicObj(data, params.topic);
    if (topic) {
      card = params.card ? findCardObj(topic, params.card) : (data.active?.topicId === topic.id ? topic.cards.find(c => c.id === data.active.cardId) : topic.cards[topic.currentIndex || 0]);
      if (card && params.exercise) item = findItemObj(card, params.exercise);
    }
  }
  if (!item && (params.exercise || params.name || params.itemId)) {
    const hit = findItemAcross(data, params.itemId || params.exercise || params.name);
    if (hit) ({ topic, card, item } = hit);
  }
  if (!item && data.active) {
    topic = data.topics.find(t => t.id === data.active.topicId) || null;
    card = topic?.cards?.find(c => c.id === data.active.cardId) || null;
    if (card && card.items.length) {
      const idx = Math.min(Math.max(0, Number(data.active.itemIndex) || 0), card.items.length - 1);
      item = card.items[idx];
    }
  }
  if (!topic || !card || !item) return { ok: false, error: 'Esercizio non trovato.' };

  const prevEntry = item.history?.length ? item.history[item.history.length - 1] : null;
  const prevWeight = prevEntry?.weightKg ?? item.weightKg ?? null;

  const weightKg = numOrNull(params.weightKg ?? params.weight_kg ?? params.peso ?? params.weight);
  const sets = intOrNull(params.sets ?? params.serie);
  const reps = s(params.reps ?? params.ripetizioni);
  const note = s(params.note ?? params.notes);

  const finalWeight = weightKg != null ? weightKg : item.weightKg;
  const finalSets = sets != null ? sets : item.sets;
  const finalReps = reps || item.reps;

  const entry = {
    date,
    weightKg: finalWeight,
    sets: finalSets,
    reps: finalReps,
    note: note.slice(0, 120),
  };
  if (!Array.isArray(item.history)) item.history = [];
  item.history.push(entry);
  if (item.history.length > MAX_HISTORY_PER_ITEM) item.history = item.history.slice(-MAX_HISTORY_PER_ITEM);

  if (finalWeight != null) item.weightKg = finalWeight;
  if (finalSets != null) item.sets = finalSets;
  if (finalReps) item.reps = finalReps;
  if (params.done !== false) item.done = true;

  // Aggiorna itemIndex sulla scheda attiva se coincide
  const itemIdx = card.items.findIndex(x => x.id === item.id);
  let nextItem = null;
  if (data.active && data.active.cardId === card.id) {
    const nextIdx = card.items.findIndex((x, i) => i > itemIdx && !x.done);
    const anyTodo = nextIdx >= 0 ? nextIdx : card.items.findIndex(x => !x.done);
    data.active.itemIndex = anyTodo >= 0 ? anyTodo : itemIdx;
    if (anyTodo >= 0) nextItem = card.items[anyTodo];
  } else if (itemIdx >= 0 && itemIdx + 1 < card.items.length) {
    nextItem = card.items[itemIdx + 1];
  }

  const deltaKg = (prevWeight != null && finalWeight != null) ? Math.round((finalWeight - prevWeight) * 100) / 100 : null;
  save(db, data);
  return { ok: true, topic, card, item, entry, prevEntry, deltaKg, nextItem };
}

/** Spunta/despunta una voce in una scheda. */
export function toggleItem(db, { topicId, cardId, itemId, itemIndex }) {
  const data = load(db);
  const t = data.topics.find(x => x.id === topicId);
  const c = t?.cards?.find(x => x.id === cardId);
  if (!c) return { ok: false, error: 'Scheda non trovata.' };
  const idx = itemId ? c.items.findIndex(x => x.id === itemId) : Number(itemIndex);
  if (idx < 0 || idx >= c.items.length) return { ok: false, error: 'Voce non trovata.' };
  c.items[idx].done = !c.items[idx].done;
  if (data.active && data.active.cardId === c.id) {
    const nextTodo = c.items.findIndex(x => !x.done);
    if (nextTodo >= 0) data.active.itemIndex = nextTodo;
  }
  save(db, data);
  return { ok: true, item: c.items[idx] };
}

/** Segna completata la scheda e avanza il turno nella sequenza ciclica (A -> B -> C -> A). */
export function completeCard(db, { topic: topicQuery, card: cardQuery } = {}, ms, tz) {
  const data = load(db);
  let topic = topicQuery ? findTopicObj(data, topicQuery) : null;
  let card = null;
  if (!topic && data.active) {
    topic = data.topics.find(t => t.id === data.active.topicId) || null;
    card = topic?.cards?.find(c => c.id === data.active.cardId) || null;
  }
  if (!topic) topic = data.topics.find(t => t.cyclic) || data.topics[0] || null;
  if (!topic || !topic.cards.length) return { ok: false, error: 'Nessuna scheda attiva da completare.' };

  if (!card) {
    card = cardQuery ? findCardObj(topic, cardQuery) : topic.cards[topic.currentIndex % topic.cards.length];
  }
  if (!card) return { ok: false, error: 'Scheda non trovata.' };

  const cardIdx = topic.cards.findIndex(c => c.id === card.id);
  const date = todayOf(ms, tz);
  topic.lastDoneAt = date;
  topic.lastDoneCardId = card.id;
  // Azzera le spunte per il giro successivo, mantenendo intatti pesi e storico
  for (const it of card.items) it.done = false;

  let nextCard = card;
  if (topic.cyclic && topic.cards.length > 1) {
    topic.currentIndex = (cardIdx + 1) % topic.cards.length;
    nextCard = topic.cards[topic.currentIndex];
  }
  if (data.active && data.active.cardId === card.id) {
    data.active = null;
  }
  save(db, data);
  return { ok: true, topic, completedCard: card, nextCard };
}

/** Imposta manualmente quale scheda è la prossima nella sequenza ciclica. */
export function setNextCard(db, { topic: topicQuery, card: cardQuery }) {
  const data = load(db);
  const topic = topicQuery ? findTopicObj(data, topicQuery) : (data.topics.find(t => t.cyclic) || data.topics[0]);
  if (!topic) return { ok: false, error: 'Argomento non trovato.' };
  const idx = topic.cards.findIndex(c => c === findCardObj(topic, cardQuery));
  if (idx < 0) return { ok: false, error: 'Scheda non trovata.' };
  topic.currentIndex = idx;
  save(db, data);
  return { ok: true, topic, nextCard: topic.cards[idx] };
}

/** Elimina una scheda o un intero argomento. */
export function deleteCardOrTopic(db, { topic: topicQuery, card: cardQuery }) {
  const data = load(db);
  const tIdx = data.topics.findIndex(t => t === findTopicObj(data, topicQuery));
  if (tIdx < 0) return { ok: false, error: 'Argomento non trovato.' };
  const topic = data.topics[tIdx];

  if (!cardQuery) {
    if (data.active?.topicId === topic.id) data.active = null;
    data.topics.splice(tIdx, 1);
    save(db, data);
    return { ok: true, deletedTopic: topic.name };
  }
  const cIdx = topic.cards.findIndex(c => c === findCardObj(topic, cardQuery));
  if (cIdx < 0) return { ok: false, error: 'Scheda non trovata.' };
  const [removed] = topic.cards.splice(cIdx, 1);
  if (data.active?.cardId === removed.id) data.active = null;
  if (topic.currentIndex >= topic.cards.length) topic.currentIndex = 0;
  if (!topic.cards.length) data.topics.splice(tIdx, 1);
  save(db, data);
  return { ok: true, deletedCard: removed.name, topicName: topic.name };
}

/** Risponde a "quanto devo caricare?" per un esercizio nominato o per l'esercizio corrente nella scheda aperta. */
export function queryLoad(db, { exercise = '', topic = '', card = '' } = {}) {
  const data = load(db);
  let hit = null;
  if (exercise) {
    if (topic) {
      const t = findTopicObj(data, topic);
      const c = t && card ? findCardObj(t, card) : (t ? t.cards[t.currentIndex || 0] : null);
      const it = findItemObj(c, exercise);
      if (it) hit = { topic: t, card: c, item: it };
    }
    if (!hit) hit = findItemAcross(data, exercise);
  } else if (data.active) {
    const t = data.topics.find(x => x.id === data.active.topicId);
    const c = t?.cards?.find(x => x.id === data.active.cardId);
    if (c && c.items.length) {
      const idx = Math.min(Math.max(0, Number(data.active.itemIndex) || 0), c.items.length - 1);
      hit = { topic: t, card: c, item: c.items[idx] };
    }
  }
  if (!hit) return null;

  const { item, card: c, topic: t } = hit;
  const hist = Array.isArray(item.history) ? item.history : [];
  const last = hist.length ? hist[hist.length - 1] : null;
  const prev = hist.length >= 2 ? hist[hist.length - 2] : null;
  const weight = last?.weightKg ?? item.weightKg ?? null;
  const sets = last?.sets ?? item.sets ?? null;
  const reps = last?.reps || item.reps || '';
  return { topic: t, card: c, item, last, prev, weight, sets, reps, history: hist.slice(-8) };
}

/** Esegue una delle SCHEDE_ACTIONS dal modello LLM. */
export function applyAction(db, a, ms, tz) {
  if (!a || !SCHEDE_ACTIONS.has(a.type)) return { ok: false };
  if (a.type === 'scheda_save') return saveCard(db, a, ms, tz);
  if (a.type === 'scheda_edit_item') return editItem(db, a, ms, tz);
  if (a.type === 'scheda_open') return openCard(db, a, ms);
  if (a.type === 'scheda_close') return { ok: closeActive(db) };
  if (a.type === 'scheda_log') return logExercise(db, a, ms, tz);
  if (a.type === 'scheda_toggle') return toggleItem(db, a);
  if (a.type === 'scheda_complete') return completeCard(db, a, ms, tz);
  if (a.type === 'scheda_delete') return deleteCardOrTopic(db, a);
  if (a.type === 'scheda_set_next') return setNextCard(db, a);
  return { ok: false };
}

/**
 * Gatekeeper deterministico a zero token:
 * 1) "quanto devo caricare?" / "quanto carico su panca?" -> legge direttamente dallo storico
 * 2) "ho fatto 65 kg 4x8" (con scheda aperta) -> salva nello storico e avanza
 * 3) "che scheda tocca oggi?" / "apri allenamento" / "apri scheda B" -> apre la scheda esatta salvata
 * 4) "ho finito la scheda" / "completa allenamento" -> avanza il ciclo A -> B -> C
 */
export function tryLocalCommand(db, text, ms, tz) {
  const raw = s(text);
  if (!raw || raw.length > 160) return null;
  const data = load(db);
  if (!data.topics.length) return null;

  // Non intercettare frasi di creazione/modifica (le gestisce il modello con scheda_save / scheda_edit_item)
  if (/\b(?:crea|nuov[ao]|salva\s+la\s+scheda|cambia|modifica|sostituisc|aggiung|togli|rimuov|elimina|cancella)\b/i.test(raw)) {
    return null;
  }

  // 1. Domanda sul carico ("quanto devo caricare?", "quanto carico su panca?", "che peso ho usato per squat?")
  const loadRe = /\b(?:quanto\s+(?:devo\s+caricare|carico|caricare|ho\s+caricato|pes[ao]\s+(?:uso|devo\s+usare|ho\s+usato))|che\s+peso\s+(?:devo\s+usare|uso|ho\s+usato|metter[eò]|metto)|ultimo\s+(?:carico|peso))\b(?:\s+(?:su|per|di|in|alla|allo|nel|nella)\s+(.+?))?[?!.]*$/i;
  const mLoad = loadRe.exec(raw);
  if (mLoad) {
    const exName = s(mLoad[1]);
    const q = queryLoad(db, { exercise: exName });
    if (q) {
      const sr = q.sets && q.reps ? `${q.sets}×${q.reps}` : (q.reps || (q.sets ? `${q.sets} serie` : ''));
      const when = q.last?.date ? ` il ${formatDateIt(q.last.date)}` : '';
      let reply;
      if (q.weight != null) {
        const wStr = `${String(q.weight).replace('.', ',')} kg`;
        reply = `Su ${q.item.name} l'ultima volta${when} hai usato ${wStr}${sr ? ` (${sr})` : ''}.`;
        if (q.prev?.weightKg != null && q.prev.weightKg !== q.weight) {
          const d = Math.round((q.weight - q.prev.weightKg) * 100) / 100;
          reply += ` (${d > 0 ? '+' : ''}${String(d).replace('.', ',')} kg rispetto al ${formatDateIt(q.prev.date)}).`;
        }
      } else {
        reply = `Su ${q.item.name} non hai ancora un peso registrato${sr ? ` (previsto ${sr})` : ''}. Appena fai la serie dimmi il peso e me lo segno.`;
      }
      return { reply, expectReply: true, actions: ['scheda_query'], touched: ['sport'] };
    }
    if (!exName) {
      return { reply: 'Non hai nessuna scheda aperta in questo momento, Capo. Dimmi l\'esercizio o chiedimi di aprire la scheda.', expectReply: true, actions: [], touched: ['sport'] };
    }
  }

  // 2. Completamento scheda / chiusura finestra
  if (/^(?:ho\s+)?(?:finito|completat[oa])\s+(?:la\s+scheda|l['’]allenamento|quest[ao]\s+(?:scheda|allenamento|lista))\b/i.test(raw)
    || /^(?:scheda|allenamento)\s+(?:finit[oa]|completat[oa])\b/i.test(raw)) {
    const r = completeCard(db, {}, ms, tz);
    if (r.ok) {
      const nextNote = r.topic.cyclic && r.nextCard && r.nextCard.id !== r.completedCard.id
        ? ` La prossima volta tocca a ${r.nextCard.name}.`
        : '';
      return {
        reply: `Grande Capo, ${r.completedCard.name} completata.${nextNote}`,
        expectReply: false,
        actions: ['scheda_complete'],
        touched: ['sport'],
      };
    }
  }
  if (/^chiudi\s+(?:la\s+)?scheda\b/i.test(raw) && data.active) {
    closeActive(db);
    return { reply: 'Scheda chiusa, Capo.', expectReply: false, actions: ['scheda_close'], touched: ['sport'] };
  }

  // 3. Log rapido del carico mentre una scheda è aperta ("ho fatto 62,5 kg 4x8", "segna 70 kg su panca")
  if (data.active) {
    const logRe = /^(?:ho\s+fatto|fatto|segna(?:mi)?|registr[ao])\s+(?:(?:su\s+)?([a-zàèéìòù\s]{3,35}?)\s+)?(\d+(?:[.,]\d+)?)\s*(?:kg|chili)\b(?:\s+(\d+)\s*[x*×]\s*(\d+(?:\s*[-–]\s*\d+)?|max))?(?:\s+(?:su|per|di)\s+([a-zàèéìòù\s]{3,35}))?/i;
    const mLog = logRe.exec(raw);
    if (mLog) {
      const exercise = s(mLog[1] || mLog[5]);
      const weightKg = numOrNull(mLog[2]);
      const sets = intOrNull(mLog[3]);
      const reps = s(mLog[4]);
      const r = logExercise(db, { exercise, weightKg, sets, reps, done: true }, ms, tz);
      if (r.ok) {
        const wStr = r.entry.weightKg != null ? `${String(r.entry.weightKg).replace('.', ',')} kg` : '';
        const sr = r.entry.sets && r.entry.reps ? ` ${r.entry.sets}×${r.entry.reps}` : '';
        const delta = r.deltaKg ? ` (${r.deltaKg > 0 ? '+' : ''}${String(r.deltaKg).replace('.', ',')} kg)` : '';
        const nextTxt = r.nextItem
          ? ` Prossimo: ${r.nextItem.name}${r.nextItem.weightKg != null ? ` (${String(r.nextItem.weightKg).replace('.', ',')} kg)` : ''}.`
          : ' Ultimo esercizio fatto: dimmi "scheda completata" per passare alla prossima.';
        return {
          reply: `Segnato ${r.item.name}: ${wStr}${sr}${delta}.${nextTxt}`,
          expectReply: true,
          actions: ['scheda_log'],
          touched: ['sport'],
        };
      }
    }
  }

  // 4. Apertura / lettura scheda salvata ("che scheda tocca oggi?", "apri allenamento", "apri scheda B", "mostra lista X")
  const openNextRe = /\b(?:che\s+(?:scheda|allenamento|giorno)\s+(?:tocca|faccio|c['’]?[eè]|abbiamo)\s*(?:oggi)?|qual\s+[eè]\s+(?:la\s+prossima\s+scheda|la\s+scheda\s+di\s+oggi|il\s+prossimo\s+allenamento)|allenamento\s+di\s+oggi)\b/i;
  const openNamedRe = /\b(?:apri(?:mi)?|mostra(?:mi)?|dimmi|fammi\s+vedere)\s+(?:la\s+)?(?:scheda|lista|finestra)\s+(.+?)[?!.]*$/i;
  const mNamed = openNamedRe.exec(raw);
  const mDay = /\b(?:scheda|giorno)\s*([a-d1-4])\b/i.exec(raw);

  if (openNextRe.test(raw) || mNamed || (mDay && /\b(?:apri|mostra|dimmi|oggi|faccio|tocca|vedere|esercizi)\b/i.test(raw))) {
    let topicQ = '';
    let cardQ = mDay ? mDay[1] : '';
    if (mNamed) {
      const rest = s(mNamed[1]).replace(/^(?:di|del|della|dell['’]|degli|delle)\s+/i, '');
      // Verifica se matcha direttamente un argomento o una scheda
      const tHit = findTopicObj(data, rest);
      if (tHit) topicQ = tHit.name;
      else if (!cardQ) cardQ = rest;
    }
    const r = openCard(db, { topic: topicQ, card: cardQ }, ms);
    if (r.ok) {
      const listTxt = r.card.items.length
        ? r.card.items.map(it => formatItemLine(it)).join('; ')
        : 'ancora vuota';
      const cycleHint = r.topic.cyclic && r.isNextInCycle ? ' (è il suo turno nella sequenza)' : '';
      return {
        reply: `Ecco ${r.card.name} di ${r.topic.name}${cycleHint}: ${listTxt}. L'ho aperta a schermo.`,
        expectReply: true,
        actions: ['scheda_open'],
        touched: ['sport'],
      };
    }
  }

  return null;
}

/** Istruzioni e riepilogo compatto per il modello LLM. */
export function schedePrompt(db) {
  const data = load(db);
  const lines = data.topics.map(t => {
    const idx = t.cards.length ? ((Number(t.currentIndex) || 0) % t.cards.length) : 0;
    const nextName = t.cards[idx]?.name || '';
    const cardsStr = t.cards.map(c => `${c.name} [${c.items.length} voci]`).join(', ');
    return `- ${t.name}${t.cyclic ? ` (ciclica, prossima: ${nextName}${t.lastDoneAt ? `, ultima fatta il ${formatDateIt(t.lastDoneAt)}` : ''})` : ' (statica)'}: ${cardsStr}`;
  });
  let activeLine = '';
  if (data.active) {
    const t = data.topics.find(x => x.id === data.active.topicId);
    const c = t?.cards?.find(x => x.id === data.active.cardId);
    if (t && c) {
      const cur = c.items[data.active.itemIndex || 0];
      activeLine = `\nSCHEDA APERTA ORA: ${t.name} › ${c.name} (${c.items.map(formatItemLine).join(' | ')})${cur ? ` · esercizio corrente: ${cur.name}` : ''}.`;
    }
  }
  return `SCHEDE STATICHE, SEQUENZE CICLICHE E STORICO CARICHI
- Le schede salvate (allenamenti A/B/C, liste fisse, routine) si aprono SEMPRE dai dati salvati con scheda_open: NON rigenerarle mai ex novo e NON cambiare esercizi o nomi non richiesti.
- Azioni disponibili:
  · scheda_save {topic, card, cyclic?: true|false, kind?: "allenamento"|"lista", items: [{name, sets?, reps?, weightKg?, note?}], open?: true}: crea o sostituisce una scheda in un argomento (conserva lo storico pesi degli esercizi omonimi).
  · scheda_edit_item {topic, card?, mode: "replace"|"add"|"remove", old_name?, new_name?, name?, sets?, reps?, weightKg?, note?}: modifica, aggiunge o toglie una singola voce in una scheda.
  · scheda_open {topic?, card?}: apre la finestra della scheda (se card è omesso su un argomento ciclico, apre automaticamente la prossima in sequenza).
  · scheda_log {topic?, card?, exercise?, weightKg?, sets?, reps?, note?, done?: true}: registra carico e ripetizioni nello storico dell'esercizio.
  · scheda_complete {topic?, card?}: segna completata la scheda e fa avanzare la sequenza ciclica alla prossima (A -> B -> C -> A).
  · scheda_set_next {topic, card}: imposta manualmente quale scheda è la prossima in sequenza.
  · scheda_delete {topic, card?}: elimina una scheda o tutto l'argomento.
${lines.length ? 'SCHEDE SALVATE:\n' + lines.join('\n') : 'Nessuna scheda ancora salvata.'}${activeLine}`;
}
