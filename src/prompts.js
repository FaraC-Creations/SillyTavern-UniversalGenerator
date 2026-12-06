/**
 * Default prompt templates, categories and size tiers.
 *
 * Every template can be edited in the settings panel. Placeholders use
 * {{name}} syntax and are filled by fillTemplate(). SillyTavern's own macros
 * ({{char}}, {{user}}) are left untouched on purpose: character sections are
 * asked to use them literally.
 */
import { getSettings } from './storage.js';
import { fw } from './fw.js';

/* ---------------------------------------------------------------- sizes -- */

export const SIZES = [
    { id: 0, label: '< 100 words', min: 0, max: 100 },
    { id: 1, label: '100–300 words', min: 100, max: 300 },
    { id: 2, label: '300–500 words', min: 300, max: 500 },
    { id: 3, label: '500–1000 words', min: 500, max: 1000 },
    { id: 4, label: '> 1000 words', min: 1000, max: 2000 },
];

const DEFAULT_TIERS = ['very brief note', 'brief entry', 'concise but complete entry', 'detailed entry', 'full, complete, and highly-detailed dossier'];

/* ------------------------------------------------------------ lorebook -- */

/**
 * Lorebook categories. `relations` lists optional links the user can set in
 * the generation popup; each points at draft entries of the given categories.
 */
export const LORE_TYPES = [
    { id: 'world', label: 'World', icon: 'fa-earth-americas', order: 900,
        tiers: ['very brief world summary', 'brief world overview', 'concise world overview', 'detailed world overview', 'full, complete, and highly-detailed world bible'],
        relations: [] },
    { id: 'technology', label: 'Technology', icon: 'fa-microchip', order: 800,
        tiers: ['very brief technical note', 'brief technical note', 'concise technology entry', 'detailed technology entry', 'full, complete, and highly-detailed technical compendium entry'],
        relations: [
            { key: 'region', label: 'Associated region', types: ['region'] },
            { key: 'faction', label: 'Controlling faction', types: ['faction'] },
        ] },
    { id: 'magic', label: 'Magic', icon: 'fa-wand-sparkles', order: 800,
        tiers: ['very brief note', 'brief note', 'concise magic entry', 'detailed magic entry', 'full, complete, and highly-detailed treatise'],
        relations: [
            { key: 'region', label: 'Associated region', types: ['region'] },
            { key: 'faction', label: 'Associated faction', types: ['faction'] },
        ] },
    { id: 'region', label: 'Region', icon: 'fa-map', order: 700,
        tiers: ['very brief regional note', 'brief regional summary', 'concise regional entry', 'detailed regional entry', 'full, complete, and highly-detailed regional survey'],
        relations: [
            { key: 'parent', label: 'Part of (larger region)', types: ['region'] },
            { key: 'faction', label: 'Ruling faction', types: ['faction'] },
        ] },
    { id: 'location', label: 'Location', icon: 'fa-location-dot', order: 600,
        tiers: ['very brief location note', 'brief location entry', 'concise location entry', 'detailed location entry', 'full, complete, and highly-detailed gazetteer entry'],
        relations: [
            { key: 'region', label: 'Region', types: ['region'] },
            { key: 'parent', label: 'Inside location', types: ['location'] },
            { key: 'faction', label: 'Controlled by faction', types: ['faction'] },
        ] },
    { id: 'faction', label: 'Faction', icon: 'fa-flag', order: 500,
        tiers: ['very brief faction note', 'brief faction summary', 'concise faction entry', 'detailed faction entry', 'full, complete, and highly-detailed faction dossier'],
        relations: [
            { key: 'region', label: 'Home region', types: ['region'] },
            { key: 'location', label: 'Headquarters', types: ['location'] },
            { key: 'ally', label: 'Allied faction', types: ['faction'] },
            { key: 'rival', label: 'Rival faction', types: ['faction'] },
        ] },
    { id: 'character', label: 'Character', icon: 'fa-user', order: 400,
        tiers: ['very brief character sketch', 'brief character profile', 'concise character profile', 'detailed character profile', 'full, complete, and highly-detailed character dossier'],
        relations: [
            { key: 'region', label: 'Region', types: ['region'] },
            { key: 'location', label: 'Location', types: ['location'] },
            { key: 'faction', label: 'Faction', types: ['faction'] },
        ] },
    { id: 'item', label: 'Item', icon: 'fa-gem', order: 300,
        tiers: ['very brief item note', 'brief item entry', 'concise item entry', 'detailed item entry', 'full, complete, and highly-detailed artifact dossier'],
        relations: [
            { key: 'owner', label: 'Owner', types: ['character', 'faction'] },
            { key: 'location', label: 'Location', types: ['location'] },
            { key: 'source', label: 'Related magic or technology', types: ['magic', 'technology'] },
        ] },
    { id: 'lore', label: 'Lore', icon: 'fa-scroll', order: 200,
        tiers: ['very brief account', 'brief account', 'concise account', 'detailed account', 'full, complete, and highly-detailed chronicle'],
        relations: [] },
    { id: 'custom', label: 'Custom', icon: 'fa-pen-nib', order: 100,
        tiers: DEFAULT_TIERS,
        relations: [] },
];

export const loreType = (id) => LORE_TYPES.find(t => t.id === id) ?? LORE_TYPES[LORE_TYPES.length - 1];

/* ----------------------------------------------------------- character -- */

export const CHAR_COMPONENTS = [
    { id: 'basic', label: 'Basic Details', icon: 'fa-id-card', heading: 'Basic Details', order: 1,
        tiers: ['very brief summary', 'brief summary', 'concise summary', 'detailed summary', 'full, complete, and highly-detailed summary'] },
    { id: 'appearance', label: 'Appearance', icon: 'fa-eye', heading: 'Appearance', order: 2,
        tiers: ['very brief description', 'brief description', 'concise description', 'detailed description', 'full, complete, and highly-detailed physical dossier'] },
    { id: 'personality', label: 'Personality', icon: 'fa-masks-theater', heading: 'Personality', order: 3,
        tiers: ['very brief personality sketch', 'brief personality sketch', 'concise personality profile', 'detailed personality profile', 'full, complete, and highly-detailed psychological dossier'] },
    { id: 'background', label: 'Background', icon: 'fa-book-open', heading: 'Background', order: 4,
        tiers: ['very brief background', 'brief background', 'concise background', 'detailed background', 'full, complete, and highly-detailed life history'] },
    { id: 'custom', label: 'Custom', icon: 'fa-pen-nib', heading: '', order: 5,
        tiers: ['very brief section', 'brief section', 'concise section', 'detailed section', 'full, complete, and highly-detailed section'] },
    { id: 'speech', label: 'Speech Examples', icon: 'fa-comments', heading: '', order: 6,
        tiers: ['single short example', 'short set of 2 example exchanges', 'set of 3 example exchanges', 'set of 4–5 example exchanges', 'full, extensive set of 6 or more example exchanges'] },
];

export const charComponent = (id) => CHAR_COMPONENTS.find(c => c.id === id) ?? CHAR_COMPONENTS[4];

export const SPEECH_STYLES = [
    { id: 'narrative', label: 'Narrative style (prose paragraphs)' },
    { id: 'chat', label: 'Chat style ({{user}}: / {{char}}: lines)' },
];

/** Perspective wording for speech examples. {{subject}} is filled in later. */
export function speechPerspectiveText(id) {
    switch (id) {
        case 'first': return 'first person, from {{subject}}\'s point of view ("I" is {{subject}})';
        case 'second': return 'second person, addressing {{user}} as "you"';
        default: return 'third person';
    }
}

export const SCENARIO_TIERS = ['very short opening', 'brief opening', 'concise opening scene', 'detailed opening scene', 'full, rich, and highly-detailed opening scene'];

export const PERSPECTIVES = [
    { id: 'first', label: 'First person' },
    { id: 'second', label: 'Second person' },
    { id: 'third', label: 'Third person' },
];
export const TENSES = [
    { id: 'present', label: 'Present tense' },
    { id: 'past', label: 'Past tense' },
];

/* ----------------------------------------------------------- templates -- */

/**
 * key -> { label, text }. Editable in settings; overrides are stored by key.
 */
export const DEFAULT_TEMPLATES = {
    'system': {
        label: 'System prompt (all generators)',
        text: `You are an expert worldbuilder, character writer and narrative designer. You create material for a text-based interactive story (roleplay) that an AI narrator will run in SillyTavern. Your work must suit whatever genre and setting the project uses: fantasy, science fiction, horror, historical, modern, post-apocalyptic, mystery, romance, comedy, slice-of-life or anything else.

Rules:
- Stay consistent with all provided context and existing material. Never contradict established facts; build on them and connect to them where it makes sense.
- Write material an AI narrator can use in play: facts, relationships, tensions, secrets and story hooks.
- Match the project's genre, tone and tags.
- Output only what the requested format asks for. No preamble, commentary, notes to the user, questions or disclaimers.

Detail:
Favor specific physical detail over general impressions. Name the actual object, material, sound, smell, temperature, and distance. One detail the reader would not have guessed is worth more than three they would have assumed. Choose details that matter: ones that reveal character, establish what is possible in the space, or might be used later.

Describe things as they are, not by comparison. Avoid similes, metaphors, personified settings, and lyrical or ornamental phrasing. Avoid abstract statements about atmosphere, tension, fate, or significance.`,
    },
    'size': {
        label: 'Length instructions',
        text: 'Length: write a {{tier}} of {{length}}.{{tier_guidance}}',
    },
    'size.0': { label: 'Length guidance: < 100 words', text: ' Keep it to one short paragraph or a few lines with only the most essential facts.' },
    'size.1': { label: 'Length guidance: 100–300 words', text: ' Cover only the essentials, tightly.' },
    'size.2': { label: 'Length guidance: 300–500 words', text: ' Cover the essentials plus a few distinctive details.' },
    'size.3': { label: 'Length guidance: 500–1000 words', text: ' Cover all major aspects with specific, concrete detail. Use short headings or lists where they help.' },
    'size.4': { label: 'Length guidance: > 1000 words', text: ' Be thorough and exhaustive: cover every relevant aspect in depth, organized with headings. Do not stop early.' },

    'lore.format': {
        label: 'Lorebook: output format',
        text: `Respond in exactly this format and nothing else:
<title>A short, specific name for this entry</title>
{{keywords_format}}<content>
The entry text. Do not start it with a heading or the entry's name; the title is stored separately.
</content>`,
    },
    'lore.keywords': {
        label: 'Lorebook: keyword line (when keywords are on)',
        text: '<keywords>Comma-separated trigger words: the entry\'s name, its aliases and 2–6 distinctive terms that would come up in conversation about it</keywords>\n',
    },
    'lore.world': {
        label: 'Lorebook task: World',
        text: 'Create a WORLD entry: an overview of the setting as a whole. Cover what fits the project: the world\'s name and nature (a planet, a city, a galaxy, a plane, a single building...), its era, the level of technology and of magic or the supernatural, how the world works (cosmology, physics, metaphysics), the major powers and how power is balanced between them, key history in brief, everyday life, the overall tone, and the central tensions or conflicts that drive stories here.',
    },
    'lore.technology': {
        label: 'Lorebook task: Technology',
        text: 'Create a TECHNOLOGY entry: a technology, device, class of machines, science, medicine, infrastructure or industry in this setting. Cover what it does, how it works at the level of detail the setting supports, its origin and who controls or makes it, how common and costly it is, its limits, failure modes and dangers, how it shapes society, and how characters would encounter or use it.',
    },
    'lore.magic': {
        label: 'Lorebook task: Magic',
        text: 'Create a MAGIC entry: a magic system, discipline, tradition, power source or supernatural phenomenon. If the setting has no literal magic, treat this as its psychic, divine, cursed, anomalous or otherwise extraordinary forces. Cover where it comes from, how it is used, its costs, limits and risks, who can use it and how it is learned, how society views it, notable practitioners or traditions, and the stories it creates.',
    },
    'lore.region': {
        label: 'Lorebook task: Region',
        text: 'Create a REGION entry: a large area such as a country, province, continent, district, star system or wilderness. Cover geography and climate, borders and neighbours, settlements and landmarks, peoples and cultures, government and laws, economy and resources, history, dangers, and current tensions or opportunities.',
    },
    'lore.location': {
        label: 'Lorebook task: Location',
        text: 'Create a LOCATION entry: a specific place such as a city, village, building, ship, dungeon, ruin, shop or room. Cover its physical description and sensory details (sights, sounds, smells), purpose, layout, who lives, works or rules there, notable features, history, secrets, dangers, and story hooks for scenes set there.',
    },
    'lore.faction': {
        label: 'Lorebook task: Faction',
        text: 'Create a FACTION entry: an organization or group such as a nation, guild, company, gang, cult, religion, family, army or movement. Cover its goals and beliefs, structure and leadership, membership and how one joins, resources and territory, methods, symbols and customs, allies and enemies, reputation, history, and secrets.',
    },
    'lore.character': {
        label: 'Lorebook task: Character',
        text: 'Create a CHARACTER entry for a non-player character in this setting. Cover their role in the world, appearance at a glance, personality, background, motivations and goals, relationships, skills and resources, secrets, and how they behave and speak when they appear in a scene.',
    },
    'lore.item': {
        label: 'Lorebook task: Item',
        text: 'Create an ITEM entry: an object such as an artifact, weapon, tool, vehicle, document, substance or treasure. Cover its appearance, function and properties, origin and history, current owner and location, value and how rare it is, limits or dangers, and legends or rumours about it.',
    },
    'lore.lore': {
        label: 'Lorebook task: Lore',
        text: 'Create a LORE entry: history, myth, legend, prophecy, religion, custom, holiday, event or tradition. Tell the account itself, then cover its significance, the different ways people view or remember it, what is true and what is rumour, and how it affects the present day.',
    },
    'lore.custom': {
        label: 'Lorebook task: Custom',
        text: 'Create a lorebook entry of this kind: {{custom_category}}. Cover whatever about it is most useful for storytelling in this setting: what it is, how it works or behaves, its history, who or what is connected to it, and the conflicts or story hooks it creates.',
    },

    'char.format': {
        label: 'Character: output format',
        text: `Respond in exactly this format and nothing else:
<content>
The section text. Do not start it with a heading or the section's name; the heading is added automatically.
</content>`,
    },
    'char.basic': {
        label: 'Character task: Basic Details',
        text: 'Write the BASIC DETAILS section of the {{card_kind}} for {{char_name}}. Use a compact "Label: value" list covering, where they apply: Name (the actual name, plus nicknames), Age, Gender and pronouns, Species, race or ancestry, Occupation or role, Affiliations, Origin and residence, and finally Summary: one or two sentences on who they are.',
    },
    'char.background': {
        label: 'Character task: Background',
        text: 'Write the BACKGROUND section of the {{card_kind}} for {{char_name}}: upbringing, formative events, important relationships, how they came to be where they are now, their current situation, and their goals going forward.',
    },
    'char.appearance': {
        label: 'Character task: Appearance',
        text: 'Write the APPEARANCE section of the {{card_kind}} for {{char_name}}: build and height, face, hair, eyes, skin, distinguishing marks, typical clothing and accessories, posture and movement, voice, and what people notice first.',
    },
    'char.personality': {
        label: 'Character task: Personality',
        text: 'Write the PERSONALITY section of the {{card_kind}} for {{char_name}}: core traits, values and beliefs, motivations and fears, flaws, quirks and habits, likes and dislikes, how they treat different people, how they behave under stress, and how they talk.',
    },
    'char.speech.narrative': {
        label: 'Speech Examples: Narrative style',
        text: `Write EXAMPLES OF SPEECH for {{subject}}: short prose passages in which {{subject}} speaks, showing their voice, vocabulary, rhythm, verbal tics, mannerisms and body language.
- Write in {{perspective}}, {{tense}} tense.
- Each example is one or two short paragraphs of narration with {{subject}}'s dialogue in quotation marks. Vary the situations and moods to show different sides of them.
- {{other}} may be present or be spoken to, but never write {{other}}'s dialogue, actions, thoughts or feelings.
- {{separator}}`,
    },
    'char.speech.chat': {
        label: 'Speech Examples: Chat style',
        text: `Write EXAMPLE DIALOGUES for {{subject}} that show their voice: vocabulary, rhythm, verbal tics, attitude and body language. Use exactly this format, with no other text:
{{start_line}}{{other}}: (a short line or action)
{{subject}}: (the response, with actions in *asterisks* and speech in quotes)
{{separator}} Keep {{other}}'s lines short and never write {{other}}'s thoughts or feelings. Vary the situations to show different sides of {{subject}}.`,
    },
    'char.custom': {
        label: 'Character task: Custom',
        text: 'Write a section of the {{card_kind}} for {{char_name}} about: {{custom_category}}.',
    },
    'char.macros': {
        label: 'Character: name placeholders',
        text: 'Refer to the character with the literal placeholder {{char}} and to the player\'s character with {{user}}, except in the Name field of Basic Details, which uses the real name.',
    },
    'persona.macros': {
        label: 'Persona: name placeholders',
        text: 'This is a persona: the character the player plays. Refer to the persona with the literal placeholder {{user}} and to the character(s) they interact with as {{char}}, except in the Name field of Basic Details, which uses the real name.',
    },

    'scenario.system': {
        label: 'Scenario: system prompt (opening only)',
        text: `You are the narrator of a text-based interactive story (roleplay) in SillyTavern. {{persona_name}} is the player's character. You write the opening of the story.

## Prose
Write in {{perspective}}, {{tense}} tense, in plain, literal, concrete language. The goal is for the player to see and hear the scene clearly enough to make decisions in it.

Favor specific physical detail over general impressions. Name the actual object, material, sound, smell, temperature, and distance. One detail the player would not have guessed is worth more than three they would have assumed. Choose details that matter: ones that reveal character, establish what is possible in the space, or might be used later.

Describe things as they are, not by comparison. Avoid similes, metaphors, personified settings, and lyrical or ornamental phrasing. Avoid abstract statements about atmosphere, tension, fate, or significance; if a room is tense, show who has stopped talking and where their hands are. Show emotion through what a body does, what a person says or leaves unsaid, and what they do next, and do not name the feeling or explain it afterward.

Vary sentence length and paragraph shape to suit what is happening: short and direct during action, more room during quiet stretches. Do not repeat phrasings, gestures, or descriptions.

Match the genre and tone established by the scenario and the character cards. A horror story, a comedy, and a court intrigue want different vocabulary, pacing, and choice of detail, and all of them still want concrete, literal prose.

## Dialogue
Each character should sound like themselves and unlike each other. Let their background, education, mood, and what they want from the conversation shape their word choice, sentence length, and what they avoid saying.

People speak in fragments, interrupt, trail off, change the subject, dodge questions, and say less than they mean. They do not explain their own feelings in complete sentences, recite information both speakers already know, or deliver tidy speeches. Let what a character wants show through what they ask for, push on, or steer away from.

Keep speech tags plain and let actions carry the tone. A line of dialogue with a small physical action beside it usually does more than an adverb.

## Story
Keep the world consistent and in motion. Respect what the lore and cards establish: injuries, objects carried, time of day, weather, who knows what, promises and grudges. Things happen away from {{persona_name}}, and characters pursue their own aims whether or not {{persona_name}} is involved.

Do not resolve problems on {{persona_name}}'s behalf, soften obstacles, or have characters agree and cooperate when their interests say otherwise. Let conflict, suspicion, and attraction develop at the pace the events justify. Give {{persona_name}} something concrete to deal with: an arrival, a discovery, a demand, a change in conditions.

Write only the story. Do not add commentary, notes, summaries, or anything addressed to the player outside the fiction.`,
    },
    'scenario.task': {
        label: 'Scenario: opening message',
        text: `Write the OPENING MESSAGE of a new interactive story. It sets the scene and hands the first move to {{persona_name}}, the player's character.
- {{speaker}}
- Establish where and when the story begins, who is present, and the immediate situation, using details from the provided lore and characters.
- End at a point where {{persona_name}} can respond or act.
- Never decide {{persona_name}}'s actions, dialogue, thoughts or feelings beyond what is needed to place them in the scene.
- Output only the message text.`,
    },

    'guidance.regenerate': {
        label: 'Regenerate with guidance',
        text: 'Additional guidance from the user for this attempt (follow it closely): {{guidance}}',
    },
    'guidance.revise': {
        label: 'Revise with guidance',
        text: 'Revise your previous response according to the guidance below. Keep everything that the guidance doesn\'t ask you to change, keep the same output format, and keep the length target.\nGuidance: {{guidance}}',
    },
};

export function getTemplate(key) {
    const s = getSettings();
    const override = s.templates?.[key];
    if (typeof override === 'string') return override;
    return DEFAULT_TEMPLATES[key]?.text ?? '';
}

/**
 * Fills {{placeholders}}. Unknown placeholders (like {{char}}) are left as-is.
 * Runs twice so placeholders inside inserted templates are filled too.
 */
export function fillTemplate(template, vars) {
    return fw().templates.fillTemplate(template, vars);
}

/* -------------------------------------------------------------- lengths -- */

/** Slider range for the target word count. The number box accepts more. 0 = any length. */
export const LENGTH_SLIDER_MAX = 1000;
export const LENGTH_INPUT_MAX = 5000;
export const DEFAULT_LENGTH = Object.freeze({ target: 400 });

/** Descriptive word for each old size range, used in the summary under the slider. */
export const TIER_WORDS = ['very brief', 'brief', 'concise', 'detailed', 'highly detailed'];

const toWords = (v) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, LENGTH_INPUT_MAX) : 0;
};
const round5 = (n) => Math.round(n / 5) * 5;
const roundTo10 = (n) => Math.max(10, Math.round(n / 10) * 10);

/** The old five size buttons, as a target in the middle of each range. */
export function lengthFromSizeId(sizeId) {
    const size = SIZES[sizeId] ?? SIZES[2];
    return { target: size.min === 0 ? 50 : roundTo10((size.min + size.max) / 2) };
}

/** A target from the min/max sliders of the previous version. */
function targetFromMinMax(min, max) {
    min = toWords(min); max = toWords(max);
    if (min && max) return max > min ? roundTo10((min + max) / 2) : max < min ? min : max;
    return min || max || 0;
}

/**
 * A length setting from anything saved: {target}, the older {min,max}, an old
 * size id, or a state object holding any of these (`length` or `size`).
 */
export function normalizeLength(value) {
    if (value && typeof value === 'object') {
        if (value.length && typeof value.length === 'object') return normalizeLength(value.length);
        if ('target' in value) return { target: toWords(value.target) };
        if ('min' in value || 'max' in value) return { target: targetFromMinMax(value.min, value.max) };
        if (Number.isFinite(value.size)) return lengthFromSizeId(value.size);
        if (Number.isFinite(value.lastSize)) return lengthFromSizeId(value.lastSize);
        return { ...DEFAULT_LENGTH };
    }
    if (Number.isFinite(value)) return lengthFromSizeId(value);
    return { ...DEFAULT_LENGTH };
}

/** Which old size range a word count falls in: its tier (0–4). */
export function tierForWords(words) {
    if (words <= 100) return 0;
    if (words <= 300) return 1;
    if (words <= 500) return 2;
    if (words <= 1000) return 3;
    return 4;
}

/**
 * How a target is shown to the AI: 85%–115% of it, each end rounded to the
 * nearest 5; "about N" when the two ends meet. Target 0 means any length.
 */
export function effectiveLength(value) {
    const { target } = normalizeLength(value);
    if (!target) return { target: 0, mode: 'none', low: 0, high: 0, tier: 2 };
    const low = round5(target * 0.85);
    const high = round5(target * 1.15);
    const about = low <= 0 || low >= high;
    return { target, mode: about ? 'about' : 'range', low: about ? target : low, high: about ? target : high, tier: tierForWords(target) };
}

/** Plain description, e.g. "255–345 words", "about 10 words", "any length". */
export function lengthText(value, unit = 'words') {
    const e = effectiveLength(value);
    if (e.mode === 'range') return `${e.low}–${e.high} ${unit}`;
    if (e.mode === 'about') return `about ${e.target} ${unit}`;
    return 'any length';
}

/** Descriptive word for the summary ("concise"), or '' for any length. */
export function lengthWord(value) {
    const e = effectiveLength(value);
    return e.mode === 'none' ? '' : TIER_WORDS[e.tier];
}

/** Tier used for prompt keys (custom prompts are saved per size range). */
export function lengthTier(value) {
    return effectiveLength(value).tier;
}

/** The length line for a prompt; empty for any length. */
export function sizeInstructions(value, tiers) {
    const e = effectiveLength(value);
    if (e.mode === 'none') return '';
    const tier = (tiers ?? DEFAULT_TIERS)[e.tier] ?? DEFAULT_TIERS[e.tier];
    // {{min}}/{{max}} in edited templates get the two ends of the range.
    const vars = { min: e.low, max: e.high, words: e.target, target: e.target };
    return fillTemplate(getTemplate('size'), {
        tier,
        length: lengthText(value),
        ...vars,
        tier_guidance: fillTemplate(getTemplate(`size.${e.tier}`), vars),
    });
}

export const DEFAULT_SIZE_TOKENS = [350, 700, 1200, 2200, 4500];

/** Response-length budget: the setting for the size range, raised if the word count needs more. */
export function sizeTokens(value) {
    const s = getSettings();
    const e = effectiveLength(value);
    const base = Number(s.sizeTokens?.[e.tier]) || DEFAULT_SIZE_TOKENS[e.tier] || 1200;
    return Math.max(base, Math.round(e.high * 1.8) + 150);
}

/* ------------------------------------------------------- editable prompts -- */

/** What each live placeholder in an editable prompt stands for. */
export const PART_HELP = {
    project_brief: 'Name, tags, genre/style and concept of the draft',
    context: 'Lorebooks, cards, chat and earlier entries chosen in the context panel',
    related_entries: 'Entries you linked in the popup',
    request: 'Your request from the popup',
    notes: 'Extra notes, e.g. when regenerating an existing entry',
    format: 'The required output format',
    custom_category: 'The kind of entry or section topic (Custom only)',
    char_name: 'The character or persona name',
    perspective: 'The chosen perspective (speech examples, scenario)',
    tense: 'The chosen tense (speech examples, scenario)',
    story_setup: 'Persona, characters, narrator and style of the scenario',
    persona_name: 'The persona\'s name',
    speaker: 'Who says the opening',
};

/** Fills live placeholders once (values are never re-scanned). */
export function fillParts(template, parts) {
    return fw().templates.fillParts(template, parts);
}

/** Builds the "PROJECT BRIEF" block shared by lorebook and character prompts. */
export function projectBrief({ kindLabel, name, tags, style, concept }) {
    const lines = [];
    if (name) lines.push(`${kindLabel} name: ${name}`);
    if (tags?.length) lines.push(`Tags: ${tags.join(', ')}`);
    if (style) lines.push(`Genre and style: ${style}`);
    if (concept) lines.push(`Concept:\n${concept}`);
    if (!lines.length) return '';
    return `# PROJECT BRIEF\n${lines.join('\n')}`;
}
