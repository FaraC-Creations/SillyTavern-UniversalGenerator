/**
 * Start Scenario: pick lore, characters, a narrator and a persona, generate an
 * opening message, then start a new chat (or group chat) with it.
 */
import { ctx, worldInfo, script, groupChats, personas, powerUser, rossMods } from '../st.js';
import { getSettings, saveSettings, sanitizeFileName } from './storage.js';
import { getStore, saveStore, refreshStore } from './store.js';
import { el, button, field, textInput, textArea, checkbox, select, section, toast, errorMessage, estimateTokens, LOG, formatNumber, sleep, domId } from './util.js';
import { getTemplate, sizeInstructions, sizeTokens, normalizeLength, lengthTier, SCENARIO_TIERS, PERSPECTIVES, TENSES, fillParts } from './prompts.js';
import { parsePlain } from './parse.js';
import { lorebookItems, characterCard, renderContext, describeTrimmed } from './context.js';
import { openShell, lengthPicker, generationDialog, maxContextBudget, connectionSelect } from './ui.js';
import { recordFinalize } from './undo.js';
import { EXT, fw } from './fw.js';

const NARRATOR_NAME = 'Narrator';
/** Characters with these names are picked as the narrator by default (first match in this order). */
const DEFAULT_NARRATOR_NAMES = ['Narrator', 'Game Master', 'GM', 'Dungeon Master', 'DM', 'Storyteller'];

const DEFAULT_STATE = Object.freeze({
    lorebooks: [],
    lorePicks: {},      // book → { on, off }: entries changed from the default (constant entries) for the opening's context
    characters: [],
    narrator: '',
    persona: '',
    perspective: 'third',
    tense: 'present',
    length: { target: 400 },
    request: '',
    style: '',
    name: '',
    asGroup: false,
    styleEntry: true,
    narratorCleared: false,
});

function pu() {
    return powerUser.power_user ?? ctx().powerUserSettings ?? {};
}

/** Start Scenario's choices, kept in the shared store (merged across devices). */
function getState() {
    const s = getStore();
    const saved = s.scenario || {};
    s.scenario = { ...structuredClone(DEFAULT_STATE), ...saved };
    if (!saved.length && Number.isFinite(saved.size)) s.scenario.length = normalizeLength(saved.size);
    else s.scenario.length = normalizeLength(s.scenario);
    if ('authorsNote' in saved && !('styleEntry' in saved)) s.scenario.styleEntry = !!saved.authorsNote;
    if (!s.scenario.name && saved.groupName) s.scenario.name = saved.groupName;
    delete s.scenario.groupName;
    delete s.scenario.size;
    delete s.scenario.authorsNote;
    if (!s.scenario.persona) s.scenario.persona = personas.user_avatar || '';
    return s.scenario;
}

function charByAvatar(avatar) {
    const c = ctx();
    const index = c.characters.findIndex(x => x.avatar === avatar);
    return index === -1 ? null : { index, character: c.characters[index] };
}

function personaName(avatar) {
    return pu().personas?.[avatar] || ctx().name1 || 'User';
}

function perspectiveText(id, persona) {
    switch (id) {
        case 'first': return `first person, from ${persona}'s point of view ("I" is ${persona})`;
        case 'second': return `second person, addressing ${persona} as "you"`;
        default: return `third person, referring to ${persona} by name`;
    }
}

/** Everyone in the new chat. The narrator is always one of the included characters. */
function members(state) {
    return state.characters.filter(a => charByAvatar(a));
}

/** Builds the opening-message prompt. */
export async function buildScenarioPrompt(state) {
    const persona = personaName(state.persona);
    const chars = state.characters.map(charByAvatar).filter(Boolean).map(x => x.character);
    const narrator = state.narrator ? charByAvatar(state.narrator)?.character : null;
    if (!chars.length) throw new Error('Select at least one character.');

    const maxTokens = sizeTokens(state);
    const unshallow = ctx().unshallowCharacter;
    for (const avatar of [...state.characters, state.narrator].filter(Boolean)) {
        const found = charByAvatar(avatar);
        if (found && typeof unshallow === 'function') await unshallow(String(found.index));
    }

    const setup = ['# STORY SETUP', `Player character (persona): ${persona}`];
    setup.push(`Characters: ${chars.filter(c => c !== narrator).map(c => c.name).join(', ') || '(only the narrator)'}`);
    if (narrator) setup.push(`Narrator character: ${narrator.name}`);
    if (state.style?.trim()) setup.push(`Genre and style: ${state.style.trim()}`);

    let speaker;
    if (narrator) speaker = `Write it in the voice of ${narrator.name}, the story's narrator character.`;
    else if (chars.length === 1) speaker = `Write it as the opening message of ${chars[0].name}: narrate the scene and include ${chars[0].name}'s actions and dialogue.`;
    else speaker = 'Write it as a neutral narrator, not as any single character. Several characters may appear.';

    const template = {
        system: getTemplate('scenario.system'),
        user: [
            '{{story_setup}}',
            '{{context}}',
            `# TASK\n${getTemplate('scenario.task')}`,
            sizeInstructions(state, SCENARIO_TIERS),
            'User request for how the story should start: {{request}}',
        ].filter(Boolean).join('\n\n'),
    };
    const parts = {
        story_setup: setup.join('\n'),
        context: '',
        request: state.request?.trim() || 'None given. Choose a compelling starting point that fits the lore and characters.',
        persona_name: persona,
        perspective: perspectiveText(state.perspective, persona),
        tense: state.tense === 'past' ? 'past' : 'present',
        speaker,
    };

    // Fixed sections (never trimmed): characters, narrator, persona
    const cardItems = chars.map(ch => ({ label: ch.name, text: characterCard(ch, persona) + (ch === narrator ? '\n(This character is the narrator.)' : '') }));
    const personaDesc = String(pu().persona_descriptions?.[state.persona]?.description || '').trim();
    cardItems.push({ label: persona, text: `### ${persona} (the player's persona)\n${personaDesc ? ctx().substituteParams(personaDesc, persona, chars[0]?.name) : '(no description)'}` });

    const loreList = [];
    for (const book of state.lorebooks) loreList.push(...await lorebookItems(book, { picks: state.lorePicks?.[book] }));

    const sections = [];
    if (loreList.length) sections.push({ key: 'lore', label: 'World lore', items: loreList, trimFrom: 'end' });
    sections.push({ key: 'cards', label: 'Characters and persona', items: cardItems, trimFrom: 'none' });

    const budget = maxContextBudget(maxTokens) - estimateTokens(fillParts(template.system + template.user, parts));
    const rendered = renderContext(sections, Math.max(0, budget));
    parts.context = rendered.text;
    const trimmed = rendered.trimmed.lore ? `Trimmed to fit the context window: ${rendered.trimmed.lore} lore entries.` : describeTrimmed(rendered.trimmed);
    return { template, parts, key: `scenario:${lengthTier(state)}`, maxTokens, note: trimmed };
}

/** Copies the entries of several lorebooks into one new lorebook. */
async function createCombinedLorebook(names, baseLabel, extraEntries = []) {
    const data = { entries: {} };
    let next = 0;
    for (const entry of extraEntries) {
        data.entries[next] = { ...entry, uid: next, displayIndex: next };
        next += 1;
    }
    for (const name of names) {
        const book = await worldInfo.loadWorldInfo(name);
        for (const entry of Object.values(book?.entries ?? {})) {
            const copy = structuredClone(entry);
            copy.uid = next;
            copy.displayIndex = next;
            data.entries[next] = copy;
            next += 1;
        }
    }
    const base = (await sanitizeFileName(baseLabel.slice(0, 80))) || `Scenario ${Date.now()}`;
    const existing = worldInfo.world_names || [];
    let name = base;
    if (existing.includes(name)) name = worldInfo.getFreeWorldName ? worldInfo.getFreeWorldName(base) : `${base} (${Date.now()})`;
    await worldInfo.saveWorldInfo(name, data, true);
    await worldInfo.updateWorldInfoList();
    return name;
}

async function waitForIdle() {
    for (let i = 0; i < 50; i++) {
        if (!script.isChatSaving && !script.is_send_press) return;
        await sleep(100);
    }
}

/**
 * The scenario's name: what the user typed, or the chosen lorebooks' names
 * joined with " + ". Empty means SillyTavern's own naming.
 */
async function scenarioNameFor(state) {
    const raw = String(state.name ?? '').trim() || state.lorebooks.join(' + ');
    return raw ? (await sanitizeFileName(raw.slice(0, 100))).trim() : '';
}

/** Name for the chat's own lorebook: "<scenario> (chat)", or the old style without a name. */
function bookNameFor(scenarioName, label) {
    return scenarioName ? `${scenarioName} (chat)` : `Scenario - ${label} - ${rossMods.humanizedDateTime?.() ?? Date.now()}`;
}

/** Chat file names already used by this character (or by any group, since group chats share one folder). */
async function existingChatNames({ groupId, avatar }) {
    const c = ctx();
    if (groupId) return new Set((c.groups || []).flatMap(g => g.chats || []).map(String));
    try {
        const response = await fetch('/api/characters/chats', { method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ avatar_url: avatar, simple: true }) });
        if (!response.ok) return new Set();
        const data = await response.json();
        const list = Array.isArray(data) ? data : Object.values(data || {});
        return new Set(list.map(x => String(x?.file_name ?? x ?? '').replace(/\.jsonl$/i, '')));
    } catch {
        return new Set();
    }
}

/** Renames the new chat to the scenario name, adding " (2)", " (3)"… if it's taken. */
async function nameChat(scenarioName, { groupId, avatar }) {
    const current = ctx().getCurrentChatId?.();
    if (!current || typeof script.renameChat !== 'function') return;
    const taken = await existingChatNames({ groupId, avatar });
    taken.delete(String(current));
    const lower = new Set([...taken].map(n => n.toLowerCase()));
    let name = scenarioName;
    for (let i = 2; lower.has(name.toLowerCase()); i++) name = `${scenarioName} (${i})`;
    if (name === current) return;
    try {
        await script.renameChat(current, name);
    } catch (error) {
        console.warn(LOG, 'Could not rename the chat', error);
    }
}

/** The always-on chat lorebook entry that keeps the perspective and tense. */
function makeStyleEntry(state) {
    const persona = personaName(state.persona);
    return {
        ...structuredClone(worldInfo.newWorldInfoEntryTemplate ?? {}),
        key: [],
        keysecondary: [],
        comment: 'Perspective and tense (Start Scenario)',
        content: `[Style: write in ${perspectiveText(state.perspective, persona)}, ${state.tense === 'past' ? 'past' : 'present'} tense.]`,
        constant: true,
        selective: true,
        addMemo: true,
        disable: false,
        order: 1000,
        // After the character definitions: part of the main prompt, never a message inside the chat.
        position: worldInfo.world_info_position?.after ?? 1,
    };
}

/** Creates the chat and posts the opening. */
async function startChat(state, openingText) {
    const c0 = ctx();
    const memberList = members(state);
    if (!memberList.length) throw new Error('Select at least one character.');
    const names = memberList.map(a => charByAvatar(a).character.name);
    const label = names.join(', ');
    const scenarioName = await scenarioNameFor(state);

    // 1. Lorebook for the chat
    let chatBook = '';
    let combinedBook = null;
    const styleEntry = state.styleEntry ? makeStyleEntry(state) : null;
    if (styleEntry) {
        // The style entry needs a lorebook of the chat's own, so the chosen
        // lorebooks are copied into it (the originals aren't changed).
        combinedBook = await createCombinedLorebook(state.lorebooks, bookNameFor(scenarioName, label), [styleEntry]);
        chatBook = combinedBook;
    } else if (state.lorebooks.length === 1) chatBook = state.lorebooks[0];
    else if (state.lorebooks.length > 1) {
        combinedBook = await createCombinedLorebook(state.lorebooks, bookNameFor(scenarioName, label));
        chatBook = combinedBook;
    }

    // 2. Chat or group chat
    let groupId = null;
    let avatar = null;
    await waitForIdle();
    if (memberList.length === 1 && !state.asGroup) {
        avatar = memberList[0];
        const found = charByAvatar(avatar);
        await c0.selectCharacterById(found.index);
        await waitForIdle();
        await script.doNewChat({ deleteCurrentChat: false });
    } else {
        const chatName = rossMods.humanizedDateTime?.() ?? String(Date.now());
        const response = await fetch('/api/groups/create', {
            method: 'POST',
            headers: c0.getRequestHeaders(),
            body: JSON.stringify({
                name: scenarioName || `Group: ${label}`,
                members: memberList,
                avatar_url: script.default_avatar ?? 'img/ai4.png',
                allow_self_responses: false,
                activation_strategy: 0,
                generation_mode: 0,
                disabled_members: [],
                fav: false,
                chat_id: chatName,
                chats: [chatName],
                auto_mode_delay: 5,
            }),
        });
        if (!response.ok) throw new Error(`Could not create the group (${response.status}).`);
        const group = await response.json();
        groupId = group.id;
        await c0.getCharacters();
        const opened = await groupChats.openGroupById(groupId);
        if (opened === false && ctx().groupId !== groupId) throw new Error('The group was created but could not be opened.');
    }
    await waitForIdle();

    // 3. Persona
    if (state.persona && personas.user_avatar !== state.persona && typeof personas.setUserAvatar === 'function') {
        await personas.setUserAvatar(state.persona, { toastPersonaNameChange: false });
    }

    // 4. Opening message
    const c = ctx();
    let message;
    const narratorChar = state.narrator ? charByAvatar(state.narrator)?.character : null;
    const sendDate = rossMods.getMessageTimeStamp?.() ?? Date.now();
    if (narratorChar || memberList.length === 1) {
        const speaker = narratorChar ?? charByAvatar(memberList[0]).character;
        message = {
            name: speaker.name,
            is_user: false,
            is_system: false,
            send_date: sendDate,
            mes: openingText,
            original_avatar: speaker.avatar,
            force_avatar: c.getThumbnailUrl('avatar', speaker.avatar),
            extra: { api: 'manual', model: 'UniversalGenerator' },
        };
        if (!groupId && !narratorChar) {
            delete message.original_avatar;
            delete message.force_avatar;
        }
    } else {
        // An ordinary assistant message shown with the system avatar. A SillyTavern
        // "narrator" message would be sent to the API as a system-role message,
        // which strict Chat Completion APIs reject in this position.
        message = {
            name: NARRATOR_NAME,
            is_user: false,
            is_system: false,
            send_date: sendDate,
            mes: openingText,
            force_avatar: script.system_avatar ?? 'img/five.png',
            extra: { api: 'manual', model: 'UniversalGenerator' },
        };
    }
    c.chat.splice(0, c.chat.length, message);

    // 5. Chat metadata: lore, persona lock, author's note
    const meta = c.chatMetadata;
    meta.tainted = true;
    if (chatBook) meta[worldInfo.METADATA_KEY ?? 'world_info'] = chatBook;
    if (state.persona) meta.persona = state.persona;
    await c.saveChat();
    await c.saveMetadata();
    await c.reloadCurrentChat();
    if (chatBook) $('.chat_lorebook_button').addClass('world_set');

    // 6. Chat file name (no name and no lorebook: SillyTavern's own name is kept)
    if (scenarioName) await nameChat(scenarioName, { groupId, avatar });

    const chatFile = ctx().getCurrentChatId?.();
    await recordFinalize({ kind: 'scenario', label, groupId, avatar, chatFile, combinedBook });
    return { chatFile, groupId, combinedBook, chatBook };
}

/* ------------------------------------------------------------------- UI -- */

/**
 * SillyTavern's page never scrolls; if a focus change during the chat switch
 * nudged it, the input bar would sit too high. Put it back.
 */
function resetPageScroll() {
    for (const node of [document.scrollingElement, document.documentElement, document.body]) {
        if (node && node.scrollTop) node.scrollTop = 0;
        if (node && node.scrollLeft) node.scrollLeft = 0;
    }
}

/** A short note once a scenario has started (no popup). */
function announceStart({ chatBook }) {
    const lore = chatBook ? ` Chat lorebook: "${chatBook}" (Chat Lore button, the passport icon, in the character or group panel).` : '';
    toast('success', `Scenario started.${lore} To undo, use /ug-undo or Undo in the extension settings.`);
}

/**
 * Single-choice persona list with pictures, so look-alike names are easy to tell apart.
 */
function personaPicker({ items, selected, thumb, onChange }) {
    const name = domId('ugpersona');
    const wrap = el('div', { class: 'stf-picklist ug-persona-pick' });
    const search = items.length > 6 ? el('input', { type: 'search', class: 'text_pole', placeholder: 'Search personas…', attrs: { 'aria-label': 'Search personas' } }) : null;
    const list = el('div', { class: 'stf-extra-list ug-picklist-items', attrs: { role: 'radiogroup', 'aria-label': 'Persona' } });
    let current = selected;
    const render = () => {
        list.innerHTML = '';
        const q = search?.value.trim().toLowerCase() ?? '';
        const shown = items.filter(i => !q || i.label.toLowerCase().includes(q) || i.value === current);
        for (const item of shown) {
            const radio = el('input', { type: 'radio', name, value: item.value, checked: item.value === current });
            radio.addEventListener('change', () => {
                if (!radio.checked) return;
                current = item.value;
                for (const row of list.children) row.classList.toggle('ug-persona-row--selected', row.dataset.value === current);
                onChange(current);
            });
            list.append(el('label', { class: ['checkbox_label', 'stf-check', 'ug-persona-row', item.value === current ? 'ug-persona-row--selected' : ''], attrs: { 'data-value': item.value } }, [
                radio,
                el('img', { class: 'stf-thumb ug-persona-thumb', src: thumb(item.value), alt: '', loading: 'lazy' }),
                el('span', { text: item.label }),
            ]));
        }
        if (!shown.length) list.append(el('div', { class: 'stf-hint', text: 'No personas found.' }));
    };
    search?.addEventListener('input', render);
    render();
    if (search) wrap.append(search);
    wrap.append(list);
    return wrap;
}

/**
 * The character list for Start Scenario: an Include checkbox and a Narrator
 * checkbox per character. Only one narrator; ticking Narrator also ticks Include.
 */
function castPicker({ items, state, thumb, onChange }) {
    const wrap = el('div', { class: 'stf-picklist ug-cast' });
    const search = el('input', { type: 'search', class: 'text_pole', placeholder: 'Search characters…', attrs: { 'aria-label': 'Search characters' } });
    const count = el('div', { class: 'stf-hint', attrs: { 'aria-live': 'polite' } });
    const NARRATOR_HINT = 'The narrator writes and posts the opening message, in their own voice. Without one, a single character opens the story themselves; several characters get a neutral narrator message. It only affects the opening message.';
    const head = el('div', { class: 'ug-cast-row ug-cast-head', attrs: { 'aria-hidden': 'true' } }, [el('span', { text: 'Include' }), el('span', { text: 'Narrator', title: NARRATOR_HINT })]);
    const list = el('div', { class: 'stf-extra-list ug-picklist-items', attrs: { role: 'group', 'aria-label': 'Characters' } });
    const updateCount = () => {
        const narrator = state.narrator ? items.find(i => i.value === state.narrator)?.label : null;
        count.textContent = `${state.characters.length} included${narrator ? ` · Narrator: ${narrator}` : ''}`;
    };
    const render = () => {
        list.innerHTML = '';
        const q = search.value.trim().toLowerCase();
        const shown = items.filter(i => !q || i.label.toLowerCase().includes(q));
        if (!shown.length) list.append(el('div', { class: 'stf-hint', text: 'No characters found.' }));
        for (const item of shown) {
            const included = state.characters.includes(item.value);
            const isNarrator = state.narrator === item.value;
            const include = el('input', { type: 'checkbox', checked: included });
            include.addEventListener('change', () => {
                if (include.checked) {
                    if (!state.characters.includes(item.value)) state.characters.push(item.value);
                } else {
                    state.characters = state.characters.filter(a => a !== item.value);
                    if (state.narrator === item.value) { state.narrator = ''; state.narratorCleared = true; }
                }
                render();
                onChange();
            });
            const narrate = el('input', {
                type: 'checkbox',
                checked: isNarrator,
                disabled: !!state.narrator && !isNarrator,
                title: state.narrator && !isNarrator ? 'Another character is the narrator. Untick them first.' : `${item.label} writes and posts the opening message, as the narrator`,
                attrs: { 'aria-label': `Narrator: ${item.label}` },
            });
            narrate.addEventListener('change', () => {
                if (narrate.checked) {
                    state.narrator = item.value;
                    state.narratorCleared = false;
                    if (!state.characters.includes(item.value)) state.characters.push(item.value);
                } else {
                    state.narrator = '';
                    state.narratorCleared = true;
                }
                render();
                onChange();
            });
            list.append(el('div', { class: ['ug-cast-row', isNarrator ? 'ug-cast-row--narrator' : ''] }, [
                el('label', { class: 'checkbox_label stf-check ug-cast-include' }, [
                    include,
                    el('img', { class: 'stf-thumb', src: thumb(item.avatar), alt: '', loading: 'lazy' }),
                    el('span', { text: item.label }),
                ]),
                el('label', { class: ['ug-cast-narrator', narrate.disabled ? 'ug-cast-narrator--disabled' : ''] }, [narrate, el('span', { class: 'stf-sr-only', text: 'Narrator' })]),
            ]));
        }
        updateCount();
    };
    search.addEventListener('input', render);
    render();
    wrap.append(search, count, head, list);
    return wrap;
}

function searchableChecklist({ items, selected, onChange, label, emptyText, renderLabel }) {
    const wrap = el('div', { class: 'stf-picklist' });
    const search = el('input', { type: 'search', class: 'text_pole', placeholder: `Search ${label.toLowerCase()}…`, attrs: { 'aria-label': `Search ${label}` } });
    const list = el('div', { class: 'stf-extra-list ug-picklist-items', attrs: { role: 'group', 'aria-label': label } });
    const count = el('div', { class: 'stf-hint', attrs: { 'aria-live': 'polite' } });
    const updateCount = () => { count.textContent = `${selected.length} selected`; };
    const render = () => {
        list.innerHTML = '';
        const q = search.value.trim().toLowerCase();
        const shown = items.filter(i => !q || i.label.toLowerCase().includes(q));
        if (!shown.length) list.append(el('div', { class: 'stf-hint', text: emptyText }));
        for (const item of shown) {
            const box = checkbox(item.label, selected.includes(item.value), (v) => {
                const idx = selected.indexOf(item.value);
                if (v && idx === -1) selected.push(item.value);
                if (!v && idx !== -1) selected.splice(idx, 1);
                updateCount();
                onChange?.();
            });
            if (renderLabel) box.wrap.prepend(renderLabel(item));
            list.append(box.wrap);
        }
    };
    search.addEventListener('input', render);
    render();
    updateCount();
    wrap.append(search, count, list);
    return wrap;
}

export async function openScenarioGenerator() {
    await refreshStore();
    const state = getState();
    const persist = () => { state.at = Date.now(); getStore().scenario = state; saveStore(); };
    const c = ctx();

    const shell = openShell({ title: 'Start Scenario', icon: 'fa-flag-checkered', onClose: async () => persist() });

    // Drop selections that no longer exist
    state.lorebooks = state.lorebooks.filter(n => (worldInfo.world_names || []).includes(n));
    state.characters = state.characters.filter(a => charByAvatar(a));
    if (state.narrator && !charByAvatar(state.narrator)) state.narrator = '';
    // Older versions let the narrator stay out of the chat; now the narrator is always included.
    if (state.narrator && !state.characters.includes(state.narrator)) state.characters.push(state.narrator);
    // Default: a character called "Narrator" (or Game Master, GM, Dungeon Master, DM, Storyteller) narrates, unless the user turned that off.
    if (!state.narrator && !state.narratorCleared) {
        const named = DEFAULT_NARRATOR_NAMES
            .map(n => c.characters.find(ch => String(ch.name).trim().toLowerCase() === n.toLowerCase()))
            .find(Boolean);
        if (named) {
            state.narrator = named.avatar;
            if (!state.characters.includes(named.avatar)) state.characters.push(named.avatar);
        }
    }
    const personaMap = pu().personas || {};
    if (state.persona && !personaMap[state.persona]) state.persona = personas.user_avatar || '';

    const summary = el('div', { class: 'stf-hint', attrs: { 'aria-live': 'polite' } });
    const nameInput = textInput(state.name, { onInput: (v) => { state.name = v; persist(); } });
    const nameField = field('Scenario name (optional)', nameInput);
    const nameHint = el('div', { class: 'stf-hint' });
    nameField.wrap.append(nameHint);

    const asGroupBox = checkbox('Start as a group chat', state.asGroup, (v) => { state.asGroup = v; persist(); updateSummary(); }, {
        hint: 'Makes a group even with one character, so you can add more characters later without converting the chat.',
    });

    const updateSummary = async () => {
        const list = members(state);
        asGroupBox.wrap.hidden = list.length !== 1;
        const isGroup = list.length > 1 || (list.length === 1 && state.asGroup);
        const fallback = state.lorebooks.join(' + ');
        nameInput.placeholder = fallback || 'SillyTavern\'s usual chat name';
        nameHint.textContent = `Names the chat${isGroup ? ' and the group' : ''}, and the chat's own lorebook if one is made. Empty: ${fallback ? 'the lorebook name' + (state.lorebooks.length > 1 ? 's' : '') : 'SillyTavern\'s usual name'}.`;
        const speaker = state.narrator ? charByAvatar(state.narrator)?.character?.name : (list.length === 1 ? charByAvatar(list[0])?.character?.name : 'System (narrator message)');
        let loreTokens = 0;
        for (const book of state.lorebooks) {
            const items = await lorebookItems(book, { picks: state.lorePicks?.[book] });
            loreTokens += items.reduce((a, i) => a + estimateTokens(i.text), 0);
        }
        summary.textContent = list.length
            ? `This will start a ${isGroup ? 'group chat' : 'chat'} with ${list.map(a => charByAvatar(a)?.character?.name).join(', ')}. The opening is said by ${speaker}. Selected lore ≈ ${formatNumber(loreTokens)} tokens.`
            : 'Select at least one character.';
    };

    // Lorebooks
    // Which entries of each lorebook go into the opening's context (decision D31). The whole
    // lorebook is still copied into the chat's own lorebook.
    state.lorePicks = state.lorePicks && typeof state.lorePicks === 'object' ? state.lorePicks : {};
    for (const book of Object.keys(state.lorePicks)) if (!state.lorebooks.includes(book)) delete state.lorePicks[book];
    const entryRow = el('div', { class: 'ug-lore-entries' });
    const chooseEntries = async (book) => {
        const picks = state.lorePicks[book] ?? { on: [], off: [] };
        if (await fw().context.entryPicker(EXT, book, picks, { related: false })) {
            if (picks.on.length || picks.off.length) state.lorePicks[book] = picks;
            else delete state.lorePicks[book];
            persist();
            renderEntryRow();
            updateSummary();
        }
    };
    const renderEntryRow = () => {
        entryRow.replaceChildren();
        if (!state.lorebooks.length) return;
        entryRow.append(el('div', { class: 'stf-hint', text: 'Entries the opening reads (click a lorebook to choose):' }));
        const chips = el('div', { class: 'stf-chips', attrs: { role: 'list' } });
        for (const book of state.lorebooks) {
            const p = state.lorePicks[book];
            const note = p ? `(${p.on.length ? `+${p.on.length}` : ''}${p.on.length && p.off.length ? ' ' : ''}${p.off.length ? `−${p.off.length}` : ''})` : '';
            chips.append(fw().context.bookChip({ label: book, note, onEdit: () => chooseEntries(book) }));
        }
        entryRow.append(chips);
    };
    const lorePick = searchableChecklist({
        label: 'Lorebooks',
        items: [...(worldInfo.world_names || [])].sort((a, b) => a.localeCompare(b)).map(n => ({ value: n, label: n })),
        selected: state.lorebooks,
        onChange: () => {
            for (const book of Object.keys(state.lorePicks)) if (!state.lorebooks.includes(book)) delete state.lorePicks[book];
            persist();
            renderEntryRow();
            updateSummary();
        },
        emptyText: 'No lorebooks found.',
    });
    renderEntryRow();

    // Characters, with an Include column and a Narrator column
    const charItems = c.characters
        .map(ch => ({ value: ch.avatar, label: ch.name, avatar: ch.avatar }))
        .sort((a, b) => a.label.localeCompare(b.label));
    const charPick = castPicker({
        items: charItems,
        state,
        thumb: (avatar) => c.getThumbnailUrl('avatar', avatar),
        onChange: () => { persist(); updateSummary(); },
    });

    const personaOptions = Object.entries(personaMap).map(([avatar, name]) => ({ value: avatar, label: name })).sort((a, b) => a.label.localeCompare(b.label));
    const personaSelect = personaOptions.length
        ? personaPicker({ items: personaOptions, selected: state.persona, thumb: (avatar) => c.getThumbnailUrl('persona', avatar), onChange: (v) => { state.persona = v; persist(); } })
        : el('div', { class: 'stf-hint', text: 'No personas found. The current user name will be used.' });

    const perspectiveSelect = select(PERSPECTIVES.map(p => ({ value: p.id, label: p.label })), state.perspective, (v) => { state.perspective = v; persist(); });
    const tenseSelect = select(TENSES.map(t => ({ value: t.id, label: t.label })), state.tense, (v) => { state.tense = v; persist(); });
    const noteBox = checkbox('Keep perspective and tense (chat lorebook entry)', state.styleEntry, (v) => { state.styleEntry = v; persist(); }, {
        hint: 'The chat gets a lorebook of its own holding this entry, with copies of any lorebooks chosen above (the originals aren\'t changed). The prose style rules are only used for the opening; later replies follow your own settings.',
    });

    const left = el('div', { class: 'ug-col ug-col-left' }, [
        section('World lore', [el('p', { class: 'stf-hint', text: 'Bound to the new chat as its chat lorebook. Several lorebooks are combined into one new lorebook. Your global lorebooks are not changed.' }), lorePick, entryRow], { open: true }).details,
        section('Characters', [
            el('p', { class: 'stf-hint', text: 'Tick Include for everyone in the chat. Tick Narrator for the character who narrates; they say the opening.' }),
            charPick,
        ], { open: true }).details,
    ]);
    const right = el('div', { class: 'ug-col ug-col-right' }, [
        section('Persona', [
            personaSelect,
        ], { open: true }).details,
        section('Story style', [
            field('Perspective', perspectiveSelect).wrap,
            field('Tense', tenseSelect).wrap,
            field('Genre and style (optional)', textInput(state.style, { placeholder: 'e.g. slow-burn mystery, noir', onInput: (v) => { state.style = v; persist(); } })).wrap,
            noteBox.wrap,
            asGroupBox.wrap,
        ], { open: true }).details,
        section('Connection', [connectionSelect(null)], { open: false }).details,
        summary,
        el('div', { class: 'stf-notice ug-scenario-warning' }, [
            el('strong', { text: 'If you get an error before your first message: ' }),
            'some Chat Completion APIs refuse a request until the chat has a message from you (for example "messages parameter is illegal"). Send a first message before asking for a reply or using Continue/Impersonate, or, in API Connections, set Prompt Post-Processing to "Strict (user first, alternating roles)".',
        ]),
    ]);
    nameField.wrap.classList.add('ug-scenario-name');
    shell.body.append(nameField.wrap, el('div', { class: 'ug-columns' }, [left, right]));

    const generateButton = button('Generate opening', { icon: 'fa-wand-magic-sparkles', kind: 'primary', onClick: async () => {
        if (!members(state).length) { toast('warning', 'Select at least one character.'); return; }
        const dialogState = { request: state.request, length: normalizeLength(state) };
        const outcome = await generationDialog({
            title: 'Scenario opening',
            state: dialogState,
            renderInputs: (box) => {
                box.append(field('How should the story start? (optional)', textArea(dialogState.request, { rows: 3, placeholder: 'e.g. a storm forces everyone into the same inn at midnight', onInput: (v) => { dialogState.request = v; state.request = v; persist(); } })).wrap);
                box.append(lengthPicker(dialogState.length, (v) => { dialogState.length = v; state.length = v; persist(); }, { label: 'Opening length' }));
            },
            build: async (s) => buildScenarioPrompt({ ...state, request: s.request, length: s.length }),
            parse: (text) => parsePlain(text),
            fields: { title: false, keywords: false, tagged: false },
            confirmLabel: 'Start chat with this opening',
            promptStore: {
                get: (key) => getSettings().scenarioPrompts?.[key] ?? null,
                set: (key, value) => { const st = getSettings(); st.scenarioPrompts ??= {}; st.scenarioPrompts[key] = value; saveSettings(); },
                clear: (key) => { const st = getSettings(); if (st.scenarioPrompts) delete st.scenarioPrompts[key]; persist(); },
            },
            promptKey: (s) => `scenario:${lengthTier(s)}`,
            voice: () => {
                const narrator = state.narrator ? charByAvatar(state.narrator)?.character?.name : null;
                if (narrator) return narrator;
                const list = members(state);
                return list.length === 1 ? charByAvatar(list[0])?.character?.name : null;
            },
        });
        if (!outcome) return;
        try {
            // Close first, so SillyTavern switches chats with no window open.
            await shell.close({ instant: true });
            const started = await startChat(state, outcome.result.content);
            resetPageScroll();
            setTimeout(resetPageScroll, 600);
            announceStart(started);
        } catch (error) {
            console.error(LOG, 'Starting the scenario failed', error);
            toast('error', `Could not start the chat: ${errorMessage(error)}`);
        }
    } });
    shell.footer.append(generateButton);
    updateSummary();
    await shell.closed;
}
