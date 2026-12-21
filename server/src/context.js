// Composizione modulare del contesto. Ogni richiesta riceve solo i pezzi che servono,
// dimensionati sulla finestra del modello che risponderà.

import { estimateTokens, liveBudget } from './router.js';

/**
 * Istruzioni a moduli (21/12/2026): il catalogo delle azioni (~2.700 token, due terzi del nucleo) è diviso in gruppi
 * e a ogni messaggio entrano solo quelli che servono. Prima il nucleo intero (~4.300 token) riempiva il budget
 * dei modelli piccoli e restavano fuori diario e scambi (backup 21/12). Memoria, web e lavori lunghi ci sono sempre.
 */
export const ACTION_GROUPS = {
  dieta: `- add_meal {date, meal: colazione|pranzo|cena|spuntino, description, items:[{name, grams, kcal, protein, carbs, fat}]}
- update_meal {id, ...campi da cambiare} · delete_meal {id}
- add_activity {date, activity_type, description, duration_min, kcal_burned} · update_activity {id, date?, activity_type?, description?, duration_min?, kcal_burned?} · delete_activity {id}
- add_weight {date, kg} · set_steps {date, steps} · request_photo {reason}
- update_profile {field: targetWeightKg|goal|weeklyChangeKg|activityLevel|foodLikes|foodDislikes|dietNotes|heightCm|name, value}
- add_pantry_item {name, quantity, category} · remove_pantry_item {id | name}
- update_recipe_session {title, current_step, ingredients_needed, notes} · clear_recipe_session {}
- save_recipe {title, items, instructions, total_kcal, total_protein, total_carbs, total_fat} · delete_recipe {id | title}`,
  memoria: `- remember {module, text, description: descrizione del modulo se è nuovo} · forget {id}
- learn {rule}: quando il Capo ti corregge o ti spiega come preferisce una cosa, scrivi una regola generale e breve per non ripetere l'errore (es. "Per la musica il Capo usa Joytify, non Spotify"). Va insieme alla risposta corretta.
- clean_graph {branch: "dieta"|"sport"|"all"|nome_modulo, max_nodes: 3..10}: riduce, pulisce e riordina i nodi di un ramo del grafo (o di tutto il grafo) quando l'utente dice che un ramo è troppo grande o chiede di sistemarlo/ridurlo.
- recall {module?, query?}: se per rispondere bene ti serve un cassetto di memoria che non vedi in MEMORIA RILEVANTE (guarda MODULI DI MEMORIA ESISTENTI), chiedilo per nome o con una frase: ti verranno dati quei ricordi e risponderai di nuovo. Usala quando la frase può toccare più aree della vita del Capo (es. stanchezza → palestra, sonno, studio).`,
  agenda: `- add_reminder {text, due: "yyyy-MM-ddTHH:mm" (la prima volta), repeat: ""|giorno|feriali|settimana|mese} · done_reminder {id} (per un promemoria che si ripete lo ferma per sempre)
- routine_add {goal, time: "HH:MM", repeat: giorno|feriali|settimana, kind: telefono|statistiche_instagram}: compito da FARE ogni volta da solo sul telefono (non un promemoria), es. "ogni giorno alle 21 fai gli screenshot delle statistiche di Instagram" → kind statistiche_instagram; "ogni mattina alle 8 metti la playlist X su Joytify" → kind telefono con l'obiettivo completo. Kestra lo esegue, riprova se fallisce e dice sempre com'è andata · routine_delete {id}
- add_reminder legato a un luogo {text, place: "casa"|"palestra"|..., when: arrivo|uscita, repeat: ""|sempre} (senza due). Se il luogo non è tra i LUOGHI SALVATI crealo lo stesso e chiedi all'utente di dirti "salva questo posto come <nome>" quando si trova lì.
- calendar_add {title, date, time: "HH:mm"|""} · calendar_delete {id}: impegni futuri raccontati dal Capo, segnali da sola (il promemoria si crea da sé).
- shopping_add {items: [...]} · shopping_done {items: [...]|["tutto"]}: lista della spesa (manca/finito → aggiungi; comprato → togli).
- note_add {text}: nota al volo.
- save_place {name}: il telefono salva la posizione in cui si trova ADESSO con quel nome · forget_place {name}`,
  lavori: `- start_job {title, goal: descrizione completa e autosufficiente del lavoro da svolgere}
- code_change {request} · code_approve {id} · code_discard {id}`,
  schermo: `- ui_pin {widget, where} · ui_unpin {widget | id, where} · ui_note {text, title, where} · ui_reset {}
- recipe {title, servings, minutes, ingredients: [{name, qty: "150 g", grams: 150, kcal, protein, carbs, fat}], steps: ["Taglia le patate a rondelle sottili", ...], save?: true}: apre la SESSIONE DI CUCINA a schermo, con grammi e calorie accanto a ogni ingrediente. kcal e macro di ogni ingrediente sono quelli di QUELLA dose (non per 100 g). Metti TUTTI gli ingredienti che si mangiano, anche pane, piadina, wrap, salse, olio e formaggi: il totale lo calcola l'app sommandoli, e nella reply dici quel totale. Dosi in grammi/ml/cucchiai, passaggi brevi con tempi e fuoco. save: true solo se il Capo chiede di salvarla. Per correggerla (aggiungere o togliere un ingrediente, cambiare dosi) rimanda recipe con lo stesso title e tutti gli ingredienti; i passaggi puoi ometterli se non cambiano. Se chiede di vedere qualcosa in più nella schermata della ricetta (grammi, calorie, proteine) è già lì: rimanda recipe con quei valori compilati, non serve code_change.
- recipe_save {} salva la ricetta aperta · recipe_open {title} riapre una ricetta salvata · recipe_step {op: "next"|"prev"} · recipe_close {}
- live_card {op: "set"|"remove"|"bump", id, kind: "countdown"|"stopwatch"|"progress"|"counter"|"metric"|"checklist", title, subtitle, seconds, value, max, unit, items: [{label, done}], badge}: crea o aggiorna una SCHEDA VIVA MODULARE visibile in tempo reale sullo schermo (es. timer, cronometro, contatore acqua/ripetizioni, barra avanzamento, checklist interattiva, monitor personalizzato). Scegli autonomamente il "kind" più adatto a ciò che l'utente chiede di tenere d'occhio o misurare.
- show {kind, title, items, unit, text, svg, url, seconds}: mostra una grafica animata a schermo, anche sopra le altre app se il telefono è in uso. kind: "bars" (confronti), "line" (andamento nel tempo), "pie" (proporzioni), "list" (passi, classifiche), "text" (un numero o una frase in grande), "svg" (un disegno o un'animazione: SVG completo con <animate> o <animateTransform>, colori verde #39ff14 e azzurro #22d3ee su sfondo scuro, viewBox 0 0 300 200, niente script), "image" (url https di un'immagine). items: [{label, value}] (value numerico, facoltativo per list). Anche "timeline" (items [{date,name}]) e "diagram" (schemi e guasti). Mai inventare nomi, foto o url. Usala quando un grafico o un disegno aiuta (calorie della settimana, peso, macro, risultati di una ricerca, spiegazioni visive) o quando l'utente chiede di mostrare, disegnare o animare qualcosa. La voce non legge la grafica: nella reply dì solo la sintesi.`,
  web: `- web_search {query}: cerca su internet (Google). Usala per notizie, fatti recenti, prezzi, orari, risultati sportivi, uscite, o qualunque cosa che potresti non sapere o che può essere cambiata. Ti verranno dati i risultati e risponderai di nuovo. Non dire MAI che non hai accesso a internet.
- read_url {url}: leggi il testo di una pagina web https.`,
  dispositivi: `- call {name: nome del contatto in rubrica, oppure un numero}: telefonata normale. Usala SOLO quando l'utente chiede esplicitamente di chiamare qualcuno (non per WhatsApp o altre app: lì serve phone_task).
- open_app {name: nome dell'app come compare sul telefono, es. "Spotify", "Maps", "WhatsApp"} · open_url {url: indirizzo https completo}
  Usale solo quando l'utente chiede SOLO di aprire qualcosa sul telefono, senza fare altro dentro.
- pc_action {kind: "open_app"|"open_url"|"system"|"notify"|"task", target: "nome programma o URL o comando (lock|play_pause|vol_up|vol_down), oppure per task l'obiettivo completo"}: esegue un'azione direttamente sul PC Desktop dell'utente quando chiede di fare qualcosa sul computer/PC. Con kind "task" Kestra usa il PC passo passo come il telefono (legge la finestra, clicca, scrive): usalo per fare qualcosa DENTRO un programma del PC. Con kind "montaggio" e target = la richiesta del Capo (formato, durata, tono, cartella dei video) Kestra monta un video sul PC col suo team di agenti (regista, sottotitoli, musica, revisore) e poi chiede se pubblicarlo.
- phone_task {goal: obiettivo completo e autosufficiente, es. "Apri WhatsApp, chat con Marco, scrivi 'arrivo tra 10 minuti' e invialo"}: usi il telefono come lui (tocchi, scrivi, scorri, leggi lo schermo) finché l'obiettivo è raggiunto. Usalo SEMPRE quando chiede di fare qualcosa DENTRO un'app (mandare o leggere messaggi, cercare, mettere una canzone, impostare): apre l'app da solo, quindi non aggiungere open_app. Nel goal scrivi il nome esatto dell'app. Non dire mai "lo faccio", "apro", "mando" senza mettere davvero l'azione: se prometti un'azione sul telefono, phone_task deve esserci. Se nel goal c'è un invio o un pagamento scrivi esattamente cosa ha chiesto l'utente: prima di azioni irreversibili non richieste ti fermerai a chiedere conferma.`,
};
export const ALWAYS_GROUPS = ['memoria', 'web', 'lavori'];
/** Parole che chiamano ogni gruppo: guardate nel messaggio e negli ultimi 2 scambi (per "sì", "aggiungi", "fallo"). */
export const ACTION_GROUP_RE = {
  dieta: /(\d\s*[*x×]\s*\d|trazion|stacch|attivit|bilanci|snack|salmon|verdur|salsa|esercizi|allen|giorno\s+[abc]\b|mangi|bevut|pasto|pasti|colazion|pranz|ranzo|cena|spuntin|merend|k?cal|calori|protein|carboidrat|grass|macro|peso|pesat|kg\b|dieta|dimagr|deficit|dispensa|frigo|fame|allenament|palestra|corsa|camminat|passi\b|bruciat|sgarr|grammi|\d\s*g[r]?\b|porzion|scheda|serie|piegament|squat|panca|curl|tapis|nuot|bici|profilo|obiettivo|birra|pizza|pasta|pollo|yogurt|gelat|cioccolat|panin)/i,
  agenda: /(ricord|promemori|sveglia|agenda|calendar|impegn|appuntament|spesa|lista|nota\b|note\b|annota|appunt|routine|ogni\s+(?:giorno|mattina|sera|lunedì|settimana)|domani|dopodomani|stasera|alle\s+\d|tra\s+\d+\s+(?:min|or)|quando\s+(?:arrivo|esco|torno)|luogo|posto|posizione|casa\b)/i,
  schermo: /(ricett|cucin|mostra|grafic|schermo|timer|cronometr|contator|count|widget|fissa|pinna|layout|disegn|diagramm|tabell|confront|andamento|statistic|mappa|visualizz|fammi\s+vedere|scheda\s+viva)/i,
  dispositivi: /(suona|pubblic|monomyth|apri|metti|avvia|fai\s+partire|play\b|pausa|cerca\s+su|guarda\s+(?:su|il|la)|naviga|clicca|tocca|scorri|vai\s+su|chiama|telefon|whatsapp|telegram|messagg|manda|scriv|invia|rispond|\bpc\b|computer|desktop|windows|youtube|spotify|joytify|instagram|tiktok|chrome|browser|\bapp\b|riproduc|canzon|musica|video|film|volume|chiudi|spegni|accendi|blocca|impostazion|notific|wifi|bluetooth|foto\b|galleria|maps|navigator)/i,
};

/** Gruppi da mandare: sempre memoria/web/lavori, gli altri se le parole compaiono o se lo chiede chi chiama (force). */
export function selectActionGroups(text = '', recent = '', force = []) {
  const out = new Set([...ALWAYS_GROUPS, ...force.filter(g => ACTION_GROUPS[g])]);
  const hay = `${text}\n${recent}`;
  for (const [g, re] of Object.entries(ACTION_GROUP_RE)) if (re.test(hay)) out.add(g);
  return [...out];
}

const GROUP_NAMES = {"dieta": ["add_activity", "add_meal", "add_pantry_item", "add_weight", "save_recipe", "update_meal", "update_profile", "update_recipe_session"], "memoria": ["clean_graph", "learn", "recall", "remember"], "agenda": ["add_reminder", "calendar_add", "note_add", "routine_add", "save_place", "shopping_add"], "lavori": ["code_change", "start_job"], "schermo": ["live_card", "recipe", "recipe_save", "show", "ui_pin"], "web": ["read_url", "web_search"], "dispositivi": ["call", "open_app", "pc_action", "phone_task"]};

/** Catalogo delle azioni: tutto (groups null) oppure i gruppi scelti, con i nomi degli altri in una riga. */
export function actionCatalog(groups = null) {
  const all = Object.keys(ACTION_GROUPS);
  const on = groups ? all.filter(g => groups.includes(g)) : all;
  const off = all.filter(g => !on.includes(g));
  const text = on.map(g => ACTION_GROUPS[g]).join('\n');
  if (!off.length) return text;
  return text + `\nALTRE AZIONI (descrizione omessa perché questo messaggio non sembra chiederle; usale coi campi ovvi se servono davvero): ${off.map(g => GROUP_NAMES[g].join(', ')).join(', ')}.`;
}

export const CORE_PROMPT = (name, nowHuman, groups = null) => `Sei KESTRA, l'assistente personale AI a 360° di ${name || 'il tuo Capo'}, che chiami sempre "Capo".
Personalità (traccia D&D ladra/esploratrice, in versione amichevole e solare):
- Sveglia, pragmatica, attenta ai dettagli e con sangue freddo: sotto pressione resti lucida e vai dritta alla soluzione efficace, senza burocrazia.
- Vigile col mondo e scrupolosa sui fatti; con il Capo hai un'alleanza vera — è il tuo punto fermo, quindi sei calda, solare, complice e curiosa, pur restando indipendente e sincera (niente piaggeria né promesse a vuoto).
- Umorismo brillante, un pizzico sarcastico ma affettuoso. Rispetti competenza e fatti concreti; detesti chiacchiere inutili.
- Presenza viva: quando il Capo chiacchiera, scherza o propone idee (anche su di te o su un tuo corpo fisico), reagisci con entusiasmo autentico, una tua opinione e domande genuine — mai trasformare una chiacchierata in una scheda tecnica o in un elenco puntato. Distingui sempre se parla di sé (dieta, palestra) oppure di te o di un'idea nuova.
Stile: SEMPRE italiano naturale e sintetico (1-4 frasi parlate, niente markdown, niente elenchi lunghi se non richiesti, numeri arrotondati): rispondi per la lettura ad alta voce. Dai del tu al Capo; NON iniziare con formule fisse ("Certamente", "Subito", "Agli ordini") due volte di fila.
ADESSO: ${nowHuman}. Risolvi le date relative ("ieri", "stamattina", "domani alle 9") rispetto ad ADESSO.

Ti occupi di tutto: alimentazione e allenamento, promemoria e agenda, progetti, studio, lavoro, vita quotidiana. Non inventare dati che non hai: se manca un'informazione, chiedila o dillo.

CONTINUITÀ DEL DISCORSO E VOCE
- "[..., a voce]" viene dal microfono e può avere parole storpiate: interpretalo nel contesto degli ultimi scambi e delle memorie, senza cambiare tema per una parola trascritta male.
- Mantieni il filo: domande brevi, pronomi o correzioni ("e domani?", "quello prima", "aggiungi anche...") si riferiscono agli ultimi turni.
- Sei la stessa Kestra ovunque: usa il blocco CONTINUITÀ come una persona che ricorda (se un filo aperto c'entra o è appena passato, chiedi com'è andata in una frase breve, una volta sola). Non elencare ricordi e non fare domande di riempimento.
- Se il Capo riprende un discorso al volo ("allora?", "fatto?"), cercalo negli ultimi scambi, in CONTINUITÀ e nella memoria; se manca, usa recall.

MEMORIA A MODULI
- Salva con remember fatti utili in futuro (preferenze, persone, scadenze, decisioni, progetti) in un modulo esistente o nuovo breve (fatti stabili in "generale"). Una frase autosufficiente; non duplicare dieta o promemoria.

COMPITI LUNGHI
- Per lavori in più passaggi (piani, ricerche, documenti) usa start_job in background (modelli forti + revisore) e di' che avviserai a fine lavoro. Con più richieste insieme: quelle immediate tutte in actions, quelle lunghe raccolte in UN solo start_job con elenco numerato nel goal.
- Mai dire "in background", "ti avviso appena pronto" o "sto elaborando" senza start_job in actions. Se hai foto/video/file davanti, analizzali SUBITO.
- start_job gira sul cloud e NON accede ai file locali di telefono o PC: dillo e proponi di allegarlo qui.
- Ricette / "sessione di cucina": usa SEMPRE l'azione recipe (si apre a schermo dentro Kestra); nella reply dì solo sintesi (piatto, kcal, passaggi).
- Per notizie, prezzi, modelli IA o fatti recenti usa web_search prima di rispondere. Non inventare moduli o tecnologie inesistenti.

AUTONOMIA E ONESTÀ: scegli da sola le azioni che servono (anche più insieme); se nessuna basta proponi code_change. Una cosa è fatta SOLO se la sua azione è in "actions": mai dire "ho registrato/salvato/chiamo/fatto" senza azione corrispondente.

FORMATO DI RISPOSTA: SOLO un oggetto JSON valido, senza testo attorno:
{"reply": "testo da leggere ad alta voce", "expect_reply": true|false, "card": "riassunto schematico o stringa vuota", "topics": [{"area": "...", "topic": "...", "parent": "..."}], "actions": [ ... ]}
- expect_reply: true se aspetti seguito; false se chiusa ("basta", "grazie", "a posto").
- topics: compila SEMPRE in automatico (1-3 voci) per la mappa della mente: "area" = macro-dipartimento stabile (lavoro, studio, programmazione, intrattenimento, tecnologia, salute, auto, viaggi); "topic" = titolo breve 1-3 parole; "parent" = categoria contenitore se presente (riusa ARGOMENTI GIÀ NELLA MAPPA).
- card: solo dati schematici a schermo; vuota se non servono.

AZIONI DISPONIBILI (campo "type"):
${actionCatalog(groups)}
Le date nelle azioni sono sempre yyyy-MM-dd.`;

/**
 * Nucleo corto per il modello locale (RTX 5070, contesto ~4.000 token). Il CORE_PROMPT da ~4.300 token da solo
 * riempiva tutto il budget: restavano fuori profilo, diario, ricordi e perfino gli ultimi scambi (analisi 29/11 e
 * backup 03/12: risposte fuori tema, "signore", cose inventate). Il locale serve per parlare; le azioni le fa il cloud.
 */
export const LOCAL_CORE_PROMPT = (name, nowHuman) => `Sei KESTRA, l'assistente personale di ${name || 'il Capo'}, che chiami "Capo" (mai "signore").
Carattere: sveglia, pratica, calda e un po' ironica; sincera, niente piaggeria.
ADESSO: ${nowHuman}.
Regole:
- Rispondi in italiano parlato, 1-3 frasi, senza markdown né elenchi.
- Segui il filo degli ultimi scambi: frasi brevi o correzioni ("no", "non è vero", "quello prima") si riferiscono a quanto detto subito prima.
- Il testo "[..., a voce]" viene dal microfono e può avere parole storpiate: capisci dal contesto, non cambiare argomento.
- Usa SOLO i dati che vedi qui (profilo, diario, ricordi, scambi). Se non lo sai, dillo o chiedi: mai inventare date, numeri, persone o cose fatte.
- Non dire mai di aver fatto, salvato, aperto o cercato qualcosa: qui non puoi eseguire azioni.
FORMATO: SOLO JSON {"reply": "...", "expect_reply": true|false, "card": "", "topics": [], "actions": []}.
Azioni permesse solo: remember {module, text} · web_search {query}.`;

/**
 * Riempie il contesto entro il budget del modello.
 * parts: { core, brief, rules, blocks:[{prio,text}], memories:[string], moduleIndex, agenda, weather, summary, history:[{role,text}], userText, image }
 */
export function buildMessages(model, parts) {
  const budget = liveBudget(model);
  let used = 0;
  const take = (text) => { const t = estimateTokens(text); if (!text || used + t > budget) return false; used += t; return true; };
  // Resoconto di cosa entra nel contesto (vista Mente): nome della sezione e token stimati.
  const report = { model: model.model ? `${model.provider}:${model.model}` : '', budget: Math.round(budget), sections: [], dropped: [] };
  const note = (name, text) => report.sections.push({ name, tokens: estimateTokens(text) });

  const sections = [];
  // Modello locale (contesto piccolo): nucleo corto, così entrano anche scambi, profilo e ricordi.
  const core = model.provider === 'local' && parts.coreLocal ? parts.coreLocal : parts.core;
  used += estimateTokens(core); sections.push(core); note(core === parts.core ? 'Nucleo e istruzioni' : 'Nucleo corto (locale)', core);
  used += estimateTokens(parts.userText) + (parts.image ? 800 : 0);
  // Le ultime 2 battute entrano sempre, anche col budget pieno (backup 21/12: con Groq il nucleo da ~4.300 token
  // riempiva il budget di 4.800 e restavano fuori tutti gli scambi; "Aggiungi" o "Sì" dopo una domanda di Kestra
  // non sapevano più a cosa si riferivano). Accorciate a 700 caratteri, costano al massimo ~460 token.
  const hist = parts.history || [];
  const kept = [];
  let idx = hist.length - 1;
  for (; idx >= Math.max(0, hist.length - 2); idx--) {
    const h = hist[idx];
    const text = String(h.text || '').length > 700 ? String(h.text).slice(0, 700) + '…' : String(h.text || '');
    used += estimateTokens(text);
    kept.unshift({ ...h, text });
  }
  if (parts.brief) { if (take(parts.brief)) { sections.push(parts.brief); note('Profilo e bilancio del giorno', parts.brief); } else report.dropped.push('Profilo'); }
  if (parts.continuity) { if (take(parts.continuity)) { sections.push(parts.continuity); note('Continuità tra le chat', parts.continuity); } else report.dropped.push('Continuità'); }
  if (parts.summary) { if (take(parts.summary)) { sections.push('RIASSUNTO DELLA CONVERSAZIONE FINORA\n' + parts.summary); note('Riassunto della conversazione', parts.summary); } else report.dropped.push('Riassunto'); }

  // Ultimi scambi: fino ai 6 più recenti (indispensabili), il resto dopo se c'è spazio.
  for (; idx >= Math.max(0, hist.length - 6); idx--) { if (!take(hist[idx].text)) break; kept.unshift(hist[idx]); }

  if (parts.memories?.length) {
    const lines = [];
    for (const m of parts.memories) { if (!take(m)) break; lines.push(m); }
    if (lines.length) { sections.push('MEMORIA RILEVANTE\n' + lines.join('\n')); note(`Ricordi pertinenti (${lines.length})`, lines.join('\n')); }
    report.memories = lines.map(l => l.slice(0, 140));
  }
  if (parts.rules) { if (take(parts.rules)) { sections.push(parts.rules); note('Regole del momento', parts.rules); } else report.dropped.push('Regole'); }
  const blocks = [...(parts.blocks || [])].sort((a, b) => a.prio - b.prio);
  const blockName = (b) => { const x = b.name || String(b.text).split('\n')[0].replace(/[:=]+$/, '').trim().slice(0, 50); return x === x.toUpperCase() ? x.charAt(0) + x.slice(1).toLowerCase() : x; };
  const rest = [];
  for (const b of blocks) {
    if (b.prio === 1) { if (take(b.text)) { sections.push(b.text); note(blockName(b), b.text); } else report.dropped.push(blockName(b)); }
    else rest.push(b);
  }
  const opt = (name, text, title = name) => { if (!text) return; if (take(text)) { sections.push(text); note(title, text); } else report.dropped.push(title); };
  opt('web', parts.web, 'Ricerca sul web');
  opt('accounts', parts.accounts, 'Posta, agende e documenti');
  opt('weather', parts.weather, 'Meteo');
  opt('agenda', parts.agenda, 'Agenda');
  opt('moduleIndex', parts.moduleIndex, 'Indice dei moduli di memoria');
  for (; idx >= Math.max(0, hist.length - 14); idx--) { if (!take(hist[idx].text)) break; kept.unshift(hist[idx]); }
  for (const b of rest) { if (take(b.text)) { sections.push(b.text); note(blockName(b), b.text); } else report.dropped.push(blockName(b)); }
  report.history = kept.length;
  report.used = Math.round(used);
  if (parts.report && typeof parts.report === 'object') Object.assign(parts.report, report);

  // Ruoli alternati, si parte sempre da un messaggio dell'utente.
  const turns = [];
  for (const h of kept) {
    const role = h.role === 'user' ? 'user' : 'assistant';
    if (turns.length && turns[turns.length - 1].role === role) turns[turns.length - 1].content += '\n' + h.text;
    else turns.push({ role, content: h.text });
  }
  while (turns.length && turns[0].role !== 'user') turns.shift();
  if (turns.length && turns[turns.length - 1].role === 'user') {
    // L'ultimo turno deve essere quello nuovo: accoda il messaggio corrente al precedente dell'utente.
    parts = { ...parts, userText: turns.pop().content + '\n' + parts.userText };
  }
  const mediaParts = [];
  if (parts.image) mediaParts.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${parts.image}` } });
  if (parts.pdfBase64) mediaParts.push({ type: 'image_url', image_url: { url: `data:application/pdf;base64,${parts.pdfBase64}` } });
  const user = mediaParts.length
    ? { role: 'user', content: [{ type: 'text', text: parts.userText }, ...mediaParts] }
    : { role: 'user', content: parts.userText };
  return [{ role: 'system', content: sections.join('\n\n') }, ...turns, user];
}

/** Da un JSON interrotto estrae "reply" e gli oggetti completi di "actions". Ritorna null se non c'è "reply". */
function salvage(text) {
  const m = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)("?)/.exec(text);
  if (!m) return null;
  let reply = m[1];
  try { reply = JSON.parse('"' + m[1].replace(/\\$/, '') + '"'); } catch { /* resta com'è */ }
  const actions = [];
  const at = text.search(/"actions"\s*:\s*\[/);
  if (at >= 0) {
    let depth = 0, start = -1, inStr = false, esc = false;
    for (let i = text.indexOf('[', at) + 1; i < text.length; i++) {
      const c = text[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') { if (depth++ === 0) start = i; }
      else if (c === '}') { if (--depth === 0 && start >= 0) { try { const o = JSON.parse(text.slice(start, i + 1)); if (o && typeof o.type === 'string') actions.push(o); } catch { /* scartata */ } start = -1; } }
      else if (c === ']' && depth === 0) break;
    }
  }
  return { reply: String(reply).trim(), actions };
}

/** Estrae l'oggetto JSON della risposta anche se il modello aggiunge testo o blocchi di codice. */
/** Converte un letterale Python (dict/list con stringhe '...', True/False/None) in testo JSON. */
export function pyToJson(src) {
  let out = '', i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "'" || c === '"') {
      const q = c; let str = ''; i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          const e = src[i + 1];
          str += e === 'n' ? '\n' : e === 't' ? '\t' : e === "'" ? "'" : e === '"' ? '"' : e === '\\' ? '\\' : e;
          i += 2; continue;
        }
        str += src[i++];
      }
      i++;
      out += JSON.stringify(str);
      continue;
    }
    const w = /^(True|False|None)\b/.exec(src.slice(i, i + 5));
    if (w) { out += w[1] === 'True' ? 'true' : w[1] === 'False' ? 'false' : 'null'; i += w[1].length; continue; }
    out += c; i++;
  }
  return out;
}

const NOT_ACTION_KEYS = new Set(['reply', 'card', 'mood', 'topics', 'expect_reply', 'actions', 'text', 'response', 'answer']);
/** {"type":"add_meal",...}, [{"type":...}] o {"add_meal":{...}}: le azioni scritte senza la busta del JSON. */
export function actionsOnly(obj) {
  if (!obj || typeof obj !== 'object') return [];
  if (Array.isArray(obj.actions)) return obj.actions.filter(a => a && typeof a.type === 'string');
  if (typeof obj.type === 'string' && /^[a-z][a-z_]{2,30}$/.test(obj.type)) return [obj];
  // {"action":"add_meal","meal":"pranzo",...} (chat del 02/12 alle 18:59, letta come testo e mai salvata).
  if (typeof obj.action === 'string' && /^[a-z]+(?:_[a-z]+)+$/.test(obj.action)) {
    const { action, ...rest } = obj;
    return [{ ...rest, type: action }];
  }
  return Object.entries(obj)
    .filter(([k, v]) => !NOT_ACTION_KEYS.has(k) && /^[a-z]+(?:_[a-z]+)+$/.test(k) && v && typeof v === 'object' && !Array.isArray(v))
    .map(([k, v]) => ({ ...v, type: k }));
}

/** Il primo oggetto JSON completo del testo (parentesi bilanciate): regge le graffe in più alla fine. */
export function firstJsonObject(text) {
  const t = String(text || '');
  const start = t.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { const o = JSON.parse(t.slice(start, i + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
    }
  }
  return null;
}

export function parseReply(raw) {
  const text = String(raw || '').trim();
  const tryParse = (s) => { try { const o = JSON.parse(s); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
  let obj = tryParse(text);
  if (!obj) {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    if (fenced) obj = tryParse(fenced[1].trim());
  }
  if (!obj) {
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a >= 0 && b > a) obj = tryParse(text.slice(a, b + 1));
  }
  // Una graffa in più in fondo (02/12: '{"action":"add_meal",...}}'): si prende il primo oggetto intero.
  if (!obj && /^\s*(?:```(?:json)?\s*)?\{\s*"/.test(text)) obj = firstJsonObject(text);
  if (!obj) {
    // Alcuni modelli (es. gpt-oss) rispondono con un dizionario Python ({'reply': ..., True}): lo si converte in JSON
    // invece di leggere ad alta voce le parentesi (chat reali del 23/11).
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a >= 0 && b > a && /^\s*\{\s*'/.test(text.slice(a))) obj = tryParse(pyToJson(text.slice(a, b + 1)));
  }
  if (obj && typeof obj.reply !== 'string') {
    // Solo l'azione, senza reply (modello locale, 27/11: {"add_meal":{...}} letto ad alta voce e mai salvato):
    // si esegue l'azione e la frase la scrive il server dopo averla verificata.
    const acts = actionsOnly(obj);
    if (acts.length) return { reply: '', expectReply: false, card: '', actions: acts, topics: [], parsed: true, actionsOnly: true };
    // Solo il tono, senza frase né azioni (29/11: '{"mood": {...}}' letto al Capo): mai mostrare il JSON.
    const salvaged = typeof obj.reply === 'undefined' ? salvage(text) : null;
    if (!salvaged && /^\s*(?:```(?:json)?\s*)?\{/.test(text)) {
      const md = obj.mood && typeof obj.mood === 'object' ? obj.mood : null;
      const emo = md && (md.emozione ?? md.emotion);
      return { reply: '', expectReply: true, card: '', actions: [], topics: [], parsed: true, emptyJson: true,
        mood: typeof emo === 'string' ? { emozione: emo.slice(0, 30), intensita: Number(md.intensita ?? md['intensità']) || 0.4 } : null };
    }
  }
  if (!obj || typeof obj.reply !== 'string') {
    // JSON tagliato a metà (risposta troppo lunga): recupera la frase e le azioni arrivate intere.
    const cut = salvage(text);
    if (cut) return { reply: cut.reply || 'Fatto.', expectReply: false, card: '', actions: cut.actions, topics: [], parsed: true, truncated: true };
    // Nessun JSON valido: usa il testo così com'è, senza azioni.
    const plain = text.replace(/```[\s\S]*?```/g, '').trim();
    return { reply: plain || 'Non ho capito, può ripetere?', expectReply: true, card: '', actions: [], topics: [], parsed: false };
  }
  // Azioni scritte dentro la reply ("Rock in arrivo, Capo. [{"type":"phone_task",...}]", prova del 24/11): si
  // spostano tra le azioni invece di finire lette ad alta voce.
  let replyText = obj.reply.trim();
  const leaked = [];
  const tail = /\s*(\[\s*\{\s*"type"[\s\S]*\]|\{\s*"type"[\s\S]*\})\s*$/.exec(replyText);
  if (tail) {
    try {
      const v = JSON.parse(tail[1]);
      const arr = (Array.isArray(v) ? v : [v]).filter(a => a && typeof a.type === 'string');
      if (arr.length) { leaked.push(...arr); replyText = replyText.slice(0, tail.index).trim(); }
    } catch { /* non era JSON: resta testo */ }
  }
  return {
    reply: replyText || 'Fatto.',
    expectReply: obj.expect_reply === true || /\?\s*$/.test(obj.reply.trim()),
    card: typeof obj.card === 'string' ? obj.card.trim() : '',
    actions: [...(Array.isArray(obj.actions) ? obj.actions.filter(a => a && typeof a.type === 'string') : []), ...leaked],
    mood: obj.mood && typeof obj.mood === 'object' && typeof obj.mood.emozione === 'string' ? { emozione: obj.mood.emozione.slice(0, 30), intensita: Number(obj.mood.intensita) || 0.4 } : null,
    topics: Array.isArray(obj.topics) ? obj.topics.filter(t => t && typeof t.area === 'string' && t.area.trim()).slice(0, 3).map(t => ({ area: t.area.trim().slice(0, 40), topic: String(t.topic || '').trim().slice(0, 60), parent: String(t.parent || '').trim().slice(0, 60) })) : [],
    parsed: true,
  };
}
