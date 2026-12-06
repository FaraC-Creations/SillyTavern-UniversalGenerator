/**
 * UniversalGenerator for SillyTavern 1.19.0
 *
 * Generators for lorebooks, character cards and scenario openings, with
 * buttons in the World Info panel, the Character panel and the Recent Chats
 * welcome screen. See README.md.
 */
import { ctx, script } from './st.js';
import { loadFramework } from './loader.js';
import { EXT, FRAMEWORK_MAJOR, setFramework, fw } from './src/fw.js';
import { getSettings, saveSettings } from './src/storage.js';
import { el, button, field, select, checkbox, toast, errorMessage, LOG } from './src/util.js';
import { watchGroupConversion } from './src/convert.js';
import { initStore, getStore } from './src/store.js';
import { DEFAULT_TEMPLATES, getTemplate, SIZES } from './src/prompts.js';
import { confirm } from './src/ui.js';
import { undoLastFinalize, describeLastFinalize } from './src/undo.js';

const running = new Set();

async function runOnce(key, fn) {
    if (running.has(key)) {
        toast('info', 'That generator is already open.');
        return;
    }
    running.add(key);
    try {
        await fn();
    } catch (error) {
        console.error(LOG, error);
        toast('error', errorMessage(error));
    } finally {
        running.delete(key);
    }
}

export function openLorebook({ extendBook = null } = {}) {
    return runOnce('lorebook', async () => (await import('./src/lorebook.js')).openLorebookGenerator({ extendBook }));
}

/** Add to Lorebook: uses the lorebook open in the World Info editor, or asks which one. */
export async function openLorebookAdd(name = null) {
    const { lorebookInEditor } = await import('./src/lorebook.js');
    let book = name || lorebookInEditor();
    if (!book) {
        const { worldInfo } = await import('./st.js');
        const names = [...(worldInfo.world_names || [])].sort((a, b) => a.localeCompare(b));
        if (!names.length) {
            toast('info', 'There are no lorebooks yet. Use Generate to create one.');
            return;
        }
        const { formDialog } = await import('./src/ui.js');
        const pick = select(names.map(n => ({ value: n, label: n })), names[0]);
        const choice = await formDialog('Add to which lorebook?', field('Lorebook', pick).wrap, [
            { id: 'ok', label: 'Continue', icon: 'fa-check', kind: 'primary' },
            { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
        ]);
        if (choice !== 'ok') return;
        book = pick.value;
    }
    return openLorebook({ extendBook: book });
}

export function openCharacter({ extend = false } = {}) {
    return runOnce('character', async () => {
        const { openCharacterGenerator, currentTarget } = await import('./src/character.js');
        const target = extend ? currentTarget('character') : null;
        if (extend && !target) {
            toast('warning', 'Open a character\'s card first, then click Generate sections for this character.');
            return;
        }
        await openCharacterGenerator(target ? { extendAvatar: target } : {});
    });
}

export function openPersona({ extend = false } = {}) {
    return runOnce('persona', async () => {
        const { openPersonaGenerator, currentTarget } = await import('./src/character.js');
        const target = extend ? currentTarget('persona') : null;
        if (extend && !target) toast('info', 'No persona is selected, so a new persona will be created.');
        await openPersonaGenerator(target ? { extendAvatar: target } : {});
    });
}

export function openScenario() {
    return runOnce('scenario', async () => (await import('./src/scenario.js')).openScenarioGenerator());
}

/* ---------------------------------------------------------------- buttons -- */

function makeKeyboardAccessible(node, onActivate) {
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'button');
    node.addEventListener('click', onActivate);
    node.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onActivate();
        }
    });
}

function addWorldInfoButton() {
    if (document.getElementById('ug_lorebook_button')) return;
    const anchor = document.getElementById('world_create_button');
    if (!anchor) return;
    const node = el('div', {
        id: 'ug_lorebook_button',
        class: 'menu_button menu_button_icon',
        title: 'Generate a lorebook with UniversalGenerator',
        attrs: { 'aria-label': 'Generate a lorebook with UniversalGenerator' },
    }, [el('i', { class: 'fa-solid fa-wand-magic-sparkles', attrs: { 'aria-hidden': 'true' } }), el('span', { text: 'Generate' })]);
    makeKeyboardAccessible(node, () => openLorebook());
    anchor.after(node);
    const add = el('div', {
        id: 'ug_lorebook_add_button',
        class: 'menu_button menu_button_icon',
        title: 'Generate new entries for the lorebook open in the editor (UniversalGenerator)',
        attrs: { 'aria-label': 'Generate new entries for an existing lorebook with UniversalGenerator' },
    }, [el('i', { class: 'fa-solid fa-file-circle-plus', attrs: { 'aria-hidden': 'true' } }), el('span', { text: 'Add' })]);
    makeKeyboardAccessible(add, () => openLorebookAdd());
    node.after(add);
}

function addCharacterButtons() {
    const container = document.getElementById('rm_buttons_container');
    if (container && !document.getElementById('ug_character_button')) {
        const node = el('div', {
            id: 'ug_character_button',
            class: 'menu_button fa-solid fa-wand-magic-sparkles',
            title: 'Generate a new character (UniversalGenerator)',
            attrs: { 'aria-label': 'Generate a new character with UniversalGenerator' },
        });
        makeKeyboardAccessible(node, () => openCharacter({ extend: false }));
        container.append(node);
    }
    const dupe = document.getElementById('dupe_button');
    if (dupe && !document.getElementById('ug_extend_button')) {
        const node = el('div', {
            id: 'ug_extend_button',
            class: 'menu_button fa-solid fa-wand-magic-sparkles',
            title: 'Generate sections for this character (UniversalGenerator)',
            attrs: { 'aria-label': 'Generate sections for this character with UniversalGenerator' },
        });
        makeKeyboardAccessible(node, () => openCharacter({ extend: true }));
        dupe.after(node);
    }
}

function addPersonaButtons() {
    const create = document.getElementById('create_dummy_persona');
    if (create && !document.getElementById('ug_persona_button')) {
        const node = el('div', {
            id: 'ug_persona_button',
            class: 'menu_button menu_button_icon',
            title: 'Generate a new persona with UniversalGenerator',
            attrs: { 'aria-label': 'Generate a new persona with UniversalGenerator' },
        }, [el('i', { class: 'fa-solid fa-wand-magic-sparkles', attrs: { 'aria-hidden': 'true' } }), el('span', { text: 'Generate' })]);
        makeKeyboardAccessible(node, () => openPersona({ extend: false }));
        create.after(node);
    }
    const lore = document.getElementById('persona_lore_button');
    if (lore && !document.getElementById('ug_persona_extend_button')) {
        const node = el('div', {
            id: 'ug_persona_extend_button',
            class: 'menu_button fa-solid fa-wand-magic-sparkles',
            title: 'Generate sections for this persona (UniversalGenerator)',
            attrs: { 'aria-label': 'Generate sections for the current persona with UniversalGenerator' },
        });
        makeKeyboardAccessible(node, () => openPersona({ extend: true }));
        lore.after(node);
    }
}

function addWelcomeButton() {
    const chat = document.getElementById('chat');
    if (!chat) return;
    for (const shortcuts of chat.querySelectorAll('.welcomePanel .welcomeShortcuts')) {
        if (shortcuts.querySelector('.ug-start-scenario')) continue;
        const node = el('button', { type: 'button', class: 'menu_button menu_button_icon ug-start-scenario', title: 'Start a new story with UniversalGenerator' }, [
            el('i', { class: 'fa-solid fa-flag-checkered', attrs: { 'aria-hidden': 'true' } }),
            el('span', { text: 'Start Scenario' }),
        ]);
        node.addEventListener('click', () => openScenario());
        const temp = shortcuts.querySelector('.openTemporaryChat');
        if (temp) temp.before(node);
        else shortcuts.append(node);
    }
}

function watchWelcomeScreen() {
    const chat = document.getElementById('chat');
    if (!chat) return;
    addWelcomeButton();
    new MutationObserver(() => addWelcomeButton()).observe(chat, { childList: true });
}

/* ---------------------------------------------------------- settings panel -- */

function buildSettingsPanel() {
    if (document.getElementById('ug_settings')) return;
    const column = fw().settings.settingsColumn();
    if (!column) return;
    const s = getSettings();

    // Response tokens per size
    const tokenInputs = SIZES.map((size, i) => {
        const input = el('input', { type: 'number', class: 'text_pole', min: 100, step: 50, value: String(s.sizeTokens[i]) });
        input.addEventListener('change', () => {
            s.sizeTokens[i] = Math.max(100, Math.round(Number(input.value) || 100));
            input.value = String(s.sizeTokens[i]);
            saveSettings();
        });
        return field(size.label, input, { inline: true }).wrap;
    });

    const margin = el('input', { type: 'number', class: 'text_pole', min: 0, step: 50, placeholder: 'Automatic', value: String(s.contextMargin ?? '') });
    margin.addEventListener('change', () => {
        s.contextMargin = margin.value.trim() === '' ? '' : Math.max(0, Math.round(Number(margin.value) || 0));
        margin.value = String(s.contextMargin);
        saveSettings();
    });

    const speechStyle = select([
        { value: 'narrative', label: 'Narrative style (prose paragraphs)' },
        { value: 'chat', label: 'Chat style ({{user}}: / {{char}}: lines)' },
    ], s.speechStyle || 'narrative', (v) => { s.speechStyle = v; saveSettings(); });

    const voiceSelect = select([{ value: 'auto', label: 'Automatic (character\'s voice, else [Default Voice])' }], s.ttsVoice || 'auto', (v) => { s.ttsVoice = v; saveSettings(); });
    const fillVoices = () => {
        const current = s.ttsVoice || 'auto';
        voiceSelect.replaceChildren(el('option', { value: 'auto', text: 'Automatic (character\'s voice, else [Default Voice])' }));
        for (const name of fw().tts.voiceNames()) voiceSelect.append(el('option', { value: name, text: name }));
        if (![...voiceSelect.options].some(o => o.value === current)) voiceSelect.append(el('option', { value: current, text: `${current} (not in voice map)` }));
        voiceSelect.value = current;
    };
    voiceSelect.addEventListener('focus', fillVoices);
    voiceSelect.addEventListener('pointerdown', fillVoices);
    setTimeout(fillVoices, 3000);

    const convertBox = checkbox('After "Convert to group", delete the old solo chat', s.deleteAfterConvert !== false, (v) => { s.deleteAfterConvert = v; saveSettings(); }, {
        hint: 'Only once every message is confirmed to be in the new group chat. Otherwise the solo chat is kept.',
    });
    const headers = checkbox('Put "## Section" headings in generated character descriptions', s.charSectionHeaders !== false, (v) => { s.charSectionHeaders = v; saveSettings(); });

    // Template editor
    const keys = Object.keys(DEFAULT_TEMPLATES);
    let currentKey = keys[0];
    const templateArea = el('textarea', { class: 'text_pole ug-template-area', rows: 10, attrs: { 'aria-label': 'Template text' } });
    const modifiedNote = el('small', { class: 'stf-hint' });
    const loadTemplate = () => {
        templateArea.value = getTemplate(currentKey);
        modifiedNote.textContent = typeof s.templates[currentKey] === 'string' ? 'Edited (differs from the default).' : 'Default text.';
    };
    const templateSelect = select(keys.map(k => ({ value: k, label: DEFAULT_TEMPLATES[k].label })), currentKey, (v) => { currentKey = v; loadTemplate(); });
    templateArea.addEventListener('input', () => {
        s.templates[currentKey] = templateArea.value;
        modifiedNote.textContent = 'Edited (differs from the default).';
        saveSettings();
    });
    loadTemplate();

    const undoLabel = el('small', { class: 'stf-hint' });
    const undoButton = button('Undo last create or save', { icon: 'fa-rotate-left', onClick: async () => { await undoLastFinalize(); refreshUndo(); } });
    const refreshUndo = () => {
        const d = describeLastFinalize();
        undoLabel.textContent = d ? `Can undo: ${d}.` : 'Nothing to undo.';
        undoButton.disabled = !d;
    };
    document.addEventListener('ug-finalize-changed', refreshUndo);
    refreshUndo();

    const { drawer, content } = fw().settings.drawer('ug_settings', 'UniversalGenerator');
    drawer.classList.add('ug-settings');
    content.append(
        el('div', { class: 'ug-settings-buttons' }, [
            button('Lorebook', { icon: 'fa-book-atlas', onClick: () => openLorebook() }),
            button('Character', { icon: 'fa-user-pen', onClick: () => openCharacter() }),
            button('Persona', { icon: 'fa-id-badge', onClick: () => openPersona() }),
            button('Scenario', { icon: 'fa-flag-checkered', onClick: () => openScenario() }),
        ]),
        // Interface size, connection and reasoning: the framework's defaults, or UniversalGenerator's own (D19).
        fw().settings.overrideControls(EXT, ['scale', 'profileId']),
        fw().settings.reasoningControls?.(EXT) ?? fw().settings.overrideControls(EXT, ['reasoningMode']),
        el('h4', { text: 'Maximum response length (tokens) for each length range' }),
        el('p', { class: 'stf-hint', text: 'The range comes from the target words. It is raised automatically when the word count needs more. Your own response length setting is used instead if it is larger.' }),
        el('div', { class: 'ug-token-grid' }, tokenInputs),
        field('Context safety margin (tokens)', margin, { hint: 'Kept free when trimming context to fit the model. Empty: automatic (3 % of Max context, at least 200).' }).wrap,
        headers.wrap,
        convertBox.wrap,
        field('Default speech example format', speechStyle, { hint: 'Each draft remembers the last format you picked.' }).wrap,
        field('Read Aloud voice', voiceSelect, { hint: 'Uses SillyTavern\'s TTS extension and its voice map.' }).wrap,
        el('h4', { text: 'Prompt templates' }),
        el('small', { class: 'stf-hint', text: 'Placeholders in {{double braces}} are filled in automatically. {{char}} and {{user}} are left for SillyTavern.' }),
        templateSelect,
        templateArea,
        modifiedNote,
        el('div', { class: 'ug-settings-buttons' }, [
            button('Reset this template', { icon: 'fa-rotate', onClick: () => { delete s.templates[currentKey]; saveSettings(); loadTemplate(); } }),
            button('Reset all templates', { icon: 'fa-triangle-exclamation', kind: 'danger', onClick: async () => {
                if (!(await confirm('Reset all templates?', 'All edited prompt templates go back to their defaults.', { okButton: 'Reset all', danger: true }))) return;
                s.templates = {};
                saveSettings();
                loadTemplate();
            } }),
        ]),
        el('h4', { text: 'Undo' }),
        undoLabel,
        undoButton,
    );
    column.append(drawer);
}

/* -------------------------------------------------------- slash commands -- */

function registerSlashCommands() {
    const { SlashCommandNamedArgument, ARGUMENT_TYPE } = ctx();
    const add = (props) => fw().entry.registerCommand(EXT, props);
    add({
        name: 'ug-lorebook',
        callback: (args) => {
            if (args?.add) openLorebookAdd(String(args.add) === 'true' ? null : String(args.add));
            else openLorebook();
            return '';
        },
        namedArgumentList: SlashCommandNamedArgument ? [
            SlashCommandNamedArgument.fromProps({
                name: 'add',
                description: 'Name of an existing lorebook to add entries to (or true for the one open in the World Info editor)',
                typeList: [ARGUMENT_TYPE.STRING],
            }),
        ] : [],
        helpString: 'Opens the UniversalGenerator Lorebook Generator. Use add="Lorebook name" to generate new entries for an existing lorebook.',
    });
    add({
        name: 'ug-character',
        callback: (args) => { openCharacter({ extend: String(args?.extend) === 'true' }); return ''; },
        namedArgumentList: SlashCommandNamedArgument ? [
            SlashCommandNamedArgument.fromProps({
                name: 'extend',
                description: 'true to add sections to the currently open character',
                typeList: [ARGUMENT_TYPE.BOOLEAN],
                defaultValue: 'false',
                enumList: ['true', 'false'],
            }),
        ] : [],
        helpString: 'Opens the UniversalGenerator Character Card Generator. Use extend=true to add sections to the open character.',
    });
    add({
        name: 'ug-persona',
        callback: (args) => { openPersona({ extend: String(args?.extend) === 'true' }); return ''; },
        namedArgumentList: SlashCommandNamedArgument ? [
            SlashCommandNamedArgument.fromProps({
                name: 'extend',
                description: 'true to add sections to the current persona',
                typeList: [ARGUMENT_TYPE.BOOLEAN],
                defaultValue: 'false',
                enumList: ['true', 'false'],
            }),
        ] : [],
        helpString: 'Opens the UniversalGenerator Persona Generator. Use extend=true to add sections to the current persona.',
    });
    add({
        name: 'ug-scenario',
        callback: () => { openScenario(); return ''; },
        helpString: 'Opens UniversalGenerator Start Scenario.',
    });
    add({
        name: 'ug-undo',
        callback: async () => { await undoLastFinalize(); return ''; },
        helpString: 'Undoes the last lorebook, character, persona or scenario that UniversalGenerator created or saved.',
    });
}

/* ------------------------------------------------------------------- init -- */

/** Undo for the framework's /ext-undo and its Undo buttons (D45). */
function registerUndo() {
    fw().undo.registerUndo(EXT, {
        describe: () => describeLastFinalize(),
        at: () => Number(getStore().lastFinalize?.at) || 0,
        undo: () => undoLastFinalize(),
    });
}

function init() {
    fw().register(EXT, { displayName: 'UniversalGenerator' });
    getSettings();
    addWorldInfoButton();
    addCharacterButtons();
    addPersonaButtons();
    buildSettingsPanel();
    watchWelcomeScreen();
    initStore().catch((error) => console.error(LOG, 'Shared store failed to load', error));
    registerSlashCommands();
    registerUndo();
    watchGroupConversion();

    const { eventSource, eventTypes } = ctx();
    const refresh = () => {
        addWorldInfoButton();
        addCharacterButtons();
        addPersonaButtons();
        addWelcomeButton();
    };
    for (const type of [eventTypes?.APP_READY, eventTypes?.CHAT_CHANGED]) {
        if (type) eventSource.on(type, () => setTimeout(refresh, 0));
    }
    console.info(LOG, 'Loaded.', script ? '' : '(script module missing)');
}

/** Without the framework, UniversalGenerator doesn't start (decision D3) and says why. */
function showMissingFramework(message) {
    console.error(LOG, message);
    globalThis.toastr?.error?.(message, 'UniversalGenerator', { timeOut: 15000 });
    const column = document.getElementById('extensions_settings') ?? document.getElementById('extensions_settings2');
    if (!column || document.getElementById('ug_settings')) return;
    const box = document.createElement('div');
    box.id = 'ug_settings';
    box.innerHTML = '<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>UniversalGenerator</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><p></p></div></div>';
    box.querySelector('p').textContent = message;
    column.append(box);
}

jQuery(async () => {
    try {
        setFramework(await loadFramework({ major: FRAMEWORK_MAJOR }));
    } catch (error) {
        showMissingFramework(error.message);
        return;
    }
    try {
        init();
    } catch (error) {
        console.error(LOG, 'Failed to initialize', error);
    }
});
