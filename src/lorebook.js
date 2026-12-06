/**
 * Lorebook Generator: builds a new lorebook, or adds entries to an existing one.
 */
import { ctx, worldInfo } from '../st.js';
import {
    listDrafts, createDraft, loadDraft, saveDraft, saveDraftNow, flushDraft, deleteDraft,
    importDraftObject, setActiveDraft, sanitizeFileName, trashDraft, loadActiveDraft, takeResumeDraft, refreshDrafts,
} from './storage.js';
import {
    el, button, field, textInput, textArea, checkbox, select, section, splitList, countWords, countTokens,
    formatNumber, toast, errorMessage, downloadText, readFileAsText, uid, estimateTokens, liveRegion, LOG,
} from './util.js';
import { LORE_TYPES, loreType, getTemplate, fillTemplate, sizeInstructions, sizeTokens, projectBrief, fillParts, normalizeLength, lengthTier, DEFAULT_LENGTH } from './prompts.js';
import { parseTagged, stripLeadingHeading } from './parse.js';
import { buildContextSections, renderContext, describeTrimmed, DEFAULT_CONTEXT } from './context.js';
import {
    openShell, contextPanel, lengthPicker, generationDialog, editDialog, draftToolbar, inlineEditor, confirm, promptText,
    maxContextBudget, formDialog,
} from './ui.js';
import { getMaxContext } from './generation.js';
import { recordFinalize, undoLastFinalize } from './undo.js';
import { readAloudButton } from './tts.js';
import { fw } from './fw.js';

const KIND = 'lorebook';
const UNDO_LIMIT = 30;

function newLorebookDraft(init = {}) {
    return createDraft(KIND, {
        name: '',
        tags: [],
        style: '',
        concept: '',
        context: structuredClone(DEFAULT_CONTEXT),
        keywordsMode: false,
        lastLength: { ...DEFAULT_LENGTH },
        entries: [],
        customPrompts: {},
        targetBook: null,
        finalized: null,
        ...init,
    });
}

function prepare(draft) {
    draft.entries ??= [];
    draft.context ??= structuredClone(DEFAULT_CONTEXT);
    draft.customPrompts ??= {};
    return draft;
}

/** Tags, genre/style and concept saved in a lorebook by an earlier create or add. */
async function savedBookMeta(name) {
    try {
        const meta = (await worldInfo.loadWorldInfo(name))?.extensions?.UniversalGenerator;
        if (!meta) return {};
        return { tags: Array.isArray(meta.tags) ? meta.tags : [], style: meta.style || '', concept: meta.concept || '' };
    } catch {
        return {};
    }
}

async function getOrCreateDraft({ draftId = null, extendBook = null } = {}) {
    await refreshDrafts(); // drafts saved on other devices
    if (extendBook) {
        const meta = listDrafts(KIND).find(m => m.target === extendBook);
        let draft = meta ? await loadDraft(meta.id) : null;
        if (!draft) {
            const active = await loadActiveDraft(KIND);
            if (active?.targetBook === extendBook) draft = active;
        }
        if (!draft) draft = newLorebookDraft({ name: extendBook, targetBook: extendBook, ...(await savedBookMeta(extendBook)) });
        setActiveDraft(KIND, draft.id);
        return prepare(draft);
    }
    // The generic button starts a new draft; unfinished drafts are in the draft list.
    // (After Undo, the restored draft opens once.)
    let draft = await loadDraft(draftId ?? takeResumeDraft(KIND));
    if (!draft) draft = newLorebookDraft();
    setActiveDraft(KIND, draft.id);
    return prepare(draft);
}

function entryCategoryLabel(entry) {
    if (entry.category === 'existing') return 'existing entry';
    return entry.category === 'custom' ? (entry.customCategory || 'Custom') : loreType(entry.category).label;
}

/** Entries of an existing lorebook, in the same shape as draft entries (read-only). */
export async function loadBookEntries(name) {
    if (!name) return [];
    try {
        const data = await worldInfo.loadWorldInfo(name);
        return Object.values(data?.entries ?? {})
            .filter(e => e && String(e.content || '').trim())
            .sort((a, b) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid))
            .map(e => ({
                id: `wi:${e.uid}`,
                uid: e.uid,
                category: 'existing',
                title: e.comment || (Array.isArray(e.key) && e.key.length ? e.key.join(', ') : `Entry ${e.uid}`),
                content: String(e.content),
                constant: !!e.constant,
                disabled: !!e.disable,
            }));
    } catch (error) {
        console.warn(LOG, `Could not load lorebook ${name}`, error);
        return [];
    }
}

/* ----------------------------------------------------------- prompt build -- */

export function promptKey(category, size) {
    return `lore:${category}:${size}`;
}

/**
 * Builds the prompt for one entry as an editable template plus live parts.
 * @param {object} draft
 * @param {string} category
 * @param {object} state Popup inputs
 * @param {object|null} existing Entry being regenerated
 * @param {object[]} bookEntries Entries of the target lorebook (add-to mode)
 */
export async function buildEntryPrompt(draft, category, state, existing = null, bookEntries = []) {
    const type = loreType(category);
    const maxTokens = sizeTokens(state);
    const pool = [...draft.entries, ...bookEntries];

    // Related entries chosen in the popup
    const relatedIds = new Set();
    const relationLines = [];
    for (const rel of type.relations) {
        const id = state.relations?.[rel.key];
        const target = id && pool.find(e => e.id === id);
        if (target) {
            relatedIds.add(target.id);
            relationLines.push(`${rel.label}: ${target.title}`);
        }
    }
    for (const id of state.others ?? []) {
        if (pool.some(e => e.id === id)) relatedIds.add(id);
    }
    const relatedItems = [...relatedIds]
        .map(id => pool.find(e => e.id === id))
        .filter(t => t && t.id !== existing?.id)
        .map(t => ({ label: t.title, text: `### ${t.title} (${entryCategoryLabel(t)})\n${t.content}` }));

    let related = '';
    if (relationLines.length) {
        related = `This entry is directly connected to the following entries (their text is under "Related entries" above). Make these connections explicit and consistent:\n- ${relationLines.join('\n- ')}`;
    } else if (relatedItems.length) {
        related = 'This entry is directly connected to the entries listed under "Related entries" above. Make those connections explicit and consistent.';
    }

    const parts = {
        project_brief: projectBrief({ kindLabel: 'Lorebook', name: draft.name, tags: draft.tags, style: draft.style, concept: draft.concept }),
        context: '',
        related_entries: related,
        request: state.request?.trim() || 'None given. Choose a subject that fits the project, enriches the setting, and is not already covered by existing entries.',
        notes: existing ? `(This replaces an earlier entry titled "${existing.title}". Write a fresh version.)` : '',
        format: fillTemplate(getTemplate('lore.format'), { keywords_format: draft.keywordsMode ? getTemplate('lore.keywords') : '' }),
        custom_category: state.customCategory || 'custom entry',
    };
    const template = {
        system: getTemplate('system'),
        user: [
            '{{project_brief}}',
            '{{context}}',
            `# TASK\n${getTemplate(`lore.${type.id}`)}`,
            sizeInstructions(state, type.tiers),
            '{{related_entries}}',
            'User request: {{request}}',
            '{{notes}}',
            '{{format}}',
        ].filter(Boolean).join('\n\n'),
    };

    // Context, trimmed to what's left of the budget.
    const additional = [];
    if (relatedItems.length) additional.push({ key: 'related', label: 'Related entries (directly connected to the new entry)', items: relatedItems });
    if (draft.targetBook && draft.context.bookEntries !== false) {
        const items = bookEntries
            .filter(e => !relatedIds.has(e.id))
            .map(e => ({ label: e.title, text: `### ${e.title}\n${e.content}` }));
        if (items.length) additional.push({ key: 'book', label: `Entries already in the lorebook "${draft.targetBook}" (stay consistent with them)`, items });
    }
    const fixed = estimateTokens(fillParts(template.system + template.user, parts))
        + additional.reduce((a, s) => a + s.items.reduce((b, i) => b + estimateTokens(i.text), 0), 0);
    const sections = await buildContextSections(draft.context, {
        draft,
        excludeEntryIds: [existing?.id, ...relatedIds],
        additional,
        skipBooks: [draft.targetBook],
    });
    const rendered = renderContext(sections, Math.max(0, maxContextBudget(maxTokens) - fixed));
    parts.context = rendered.text;
    let note = describeTrimmed(rendered.trimmed);
    if (rendered.overBudget) note += ' The prompt may still be too long for your context window.';
    return { template, parts, key: promptKey(category, lengthTier(state)), maxTokens, note: note.trim() };
}

/* -------------------------------------------------------------- generator -- */

export async function openLorebookGenerator({ draftId = null, extendBook = null } = {}) {
    let draft = await getOrCreateDraft({ draftId, extendBook });
    let undoStack = [];
    let bookEntries = [];
    const openEntryIds = new Set();

    const shell = openShell({
        title: 'Lorebook Generator',
        icon: 'fa-book-atlas',
        onClose: async () => { await flushDraft(draft); },
    });
    const announcer = liveRegion();
    shell.root.append(announcer);

    const snapshot = () => {
        undoStack.push(structuredClone({ entries: draft.entries, name: draft.name, tags: draft.tags, style: draft.style, concept: draft.concept }));
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
        queueMicrotask(() => renderToolbar()); // enable the Undo button
    };
    const persist = () => saveDraft(draft);
    const promptStore = {
        get: (key) => draft.customPrompts?.[key] ?? null,
        set: (key, value) => { draft.customPrompts ??= {}; draft.customPrompts[key] = value; persist(); },
        clear: (key) => { if (draft.customPrompts) delete draft.customPrompts[key]; persist(); },
    };

    const undo = () => {
        const prev = undoStack.pop();
        if (!prev) return;
        Object.assign(draft, prev);
        persist();
        renderAll();
        announcer.textContent = 'Last change undone.';
    };
    const switchTo = (next) => {
        draft = prepare(next);
        undoStack = [];
        setActiveDraft(KIND, draft.id);
        renderAll();
    };

    /* ----- top toolbar ----- */
    const toolbarHost = el('div', { class: 'ug-toolbar-host' });
    const renderToolbar = () => {
        toolbarHost.innerHTML = '';
        toolbarHost.append(draftToolbar({
            drafts: listDrafts(KIND),
            activeId: draft.id,
            activeLabel: draft.name,
            canUndo: undoStack.length > 0,
            onUndo: undo,
            onSwitch: async (id) => {
                await flushDraft(draft);
                const next = await loadDraft(id);
                if (!next) { toast('error', 'That draft could not be loaded.'); return; }
                switchTo(next);
            },
            onNew: async () => {
                await flushDraft(draft);
                switchTo(newLorebookDraft());
            },
            onRename: async () => {
                if (draft.targetBook) { toast('info', 'This draft adds to an existing lorebook, so it keeps that lorebook\'s name.'); return; }
                const name = await promptText('Rename draft', 'This is also the lorebook name.', draft.name);
                if (name === null) return;
                snapshot();
                draft.name = String(name).trim();
                persist();
                renderAll();
            },
            onDelete: async () => {
                if (!(await confirm('Delete this draft?', `"${draft.name || 'Untitled draft'}" and all its generated entries will be deleted. Lorebooks you already created or added to are not affected.`, { okButton: 'Delete', danger: true }))) return;
                await deleteDraft(draft.id);
                switchTo(await getOrCreateDraft());
            },
            onExport: () => downloadText(`${(draft.name || 'lorebook-draft').replace(/[^a-z0-9_-]+/gi, '_')}.ugdraft.json`, JSON.stringify(draft, null, 2)),
            onImport: async (file) => {
                try {
                    const obj = JSON.parse(await readFileAsText(file));
                    const imported = importDraftObject(obj, KIND);
                    if (!imported) return;
                    await flushDraft(draft);
                    switchTo(imported);
                    toast('success', 'Draft imported.');
                } catch (error) {
                    toast('error', `Import failed: ${errorMessage(error)}`);
                }
            },
        }));
    };

    /* ----- setup column ----- */
    const setupHost = el('div', { class: 'ug-setup' });
    let ctxPanel = null;
    const renderSetup = () => {
        setupHost.innerHTML = '';
        const items = [];
        if (draft.targetBook) {
            const exists = (worldInfo.world_names || []).includes(draft.targetBook);
            items.push(el('p', { class: 'stf-notice', text: exists
                ? `Adding new entries to the existing lorebook "${draft.targetBook}". Its current entries are never changed.`
                : `The lorebook "${draft.targetBook}" no longer exists. Saving will create it again with only the new entries.` }));
        } else {
            items.push(field('Lorebook name', textInput(draft.name, { placeholder: 'e.g. The Shattered Coast', onInput: (v) => { draft.name = v; persist(); renderToolbarDebounced(); } })).wrap);
        }
        items.push(
            field('Tags', textInput((draft.tags || []).join(', '), { placeholder: 'fantasy, maritime, political intrigue', onInput: (v) => { draft.tags = splitList(v); persist(); } }), { hint: 'Comma-separated. Sent with every prompt.' }).wrap,
            field('Genre and style', textInput(draft.style, { placeholder: 'e.g. low-magic grimdark, mature themes, grounded tone', onInput: (v) => { draft.style = v; persist(); } })).wrap,
            field('Concept (optional)', textArea(draft.concept, { rows: 4, placeholder: 'What is this world about? Anything the AI should know before writing entries.', onInput: (v) => { draft.concept = v; persist(); } })).wrap,
            checkbox('Let the AI write keywords', draft.keywordsMode, (v) => { draft.keywordsMode = v; persist(); }, {
                hint: 'New entries get keywords too. Entries stay Constant (always active) unless you untick Constant on an entry.',
            }).wrap,
        );
        items.push(coverRow());
        ctxPanel = contextPanel({
            options: draft.context,
            onChange: persist,
            draftLabel: 'Entries already in this draft',
            bookLabel: draft.targetBook ? `Entries already in "${draft.targetBook}"` : null,
            hideBooks: draft.targetBook ? [draft.targetBook] : [],
            excludeDraftId: draft.id,
            estimate: async () => {
                const tokens = sizeTokens(draft.lastLength ?? { size: draft.lastSize ?? 2 });
                const budget = maxContextBudget(tokens);
                const additional = draft.targetBook && draft.context.bookEntries !== false
                    ? [{ key: 'book', label: 'Lorebook', items: bookEntries.map(e => ({ label: e.title, text: `### ${e.title}\n${e.content}` })) }]
                    : [];
                const sections = await buildContextSections(draft.context, { draft, additional, skipBooks: [draft.targetBook] });
                const rendered = renderContext(sections, budget);
                return { tokens: await countTokens(rendered.text), budget, note: describeTrimmed(rendered.trimmed) };
            },
        });
        setupHost.append(section('Lorebook details', items, { open: true }).details, ctxPanel.element);
    };
    /**
     * Cover art (UI Additions keeps lorebook covers and draws them through its cover generator).
     * draft.cover: left out = unchanged, a URL = the new cover, null = remove it. Saved at Finalize.
     */
    const NO_COVERS = 'Needs the UI Additions extension, which keeps lorebook covers (shown on its story home page).';
    function coverRow() {
        const covers = fw().services.service('lorebookCovers');
        const existing = draft.targetBook && (worldInfo.world_names || []).includes(draft.targetBook) ? draft.targetBook : null;
        const preview = el('img', { class: 'ug-avatar-preview ug-cover-preview', alt: 'Cover preview' });
        const empty = el('div', { class: 'ug-avatar-preview ug-cover-empty', text: 'No cover' });
        const note = el('small', { class: 'stf-hint', attrs: { 'aria-live': 'polite' } });
        const current = () => (draft.cover !== undefined ? draft.cover : (existing && covers ? covers.get(existing) : '')) || '';
        const show = () => {
            const url = current();
            preview.hidden = !url;
            empty.hidden = !!url;
            if (url) preview.src = url; else preview.removeAttribute('src');
            if (!covers) note.textContent = NO_COVERS;
            else if (draft.cover === null) note.textContent = 'The cover is removed when you save.';
            else if (draft.cover) note.textContent = existing ? 'New cover: replaces the current one when you save.' : 'Saved with the lorebook.';
            else note.textContent = existing && url ? 'Current cover (kept unless you change it).' : '';
            removeButton.hidden = !url;
        };
        const set = (url) => {
            if (url === undefined) return;
            draft.cover = url;
            persist();
            show();
        };
        const guard = (fn) => async () => {
            try {
                const url = await fn();
                if (url) set(url);
            } catch (error) {
                console.error(LOG, 'Cover image failed', error);
                toast('error', `Cover image: ${errorMessage(error)}`);
            }
        };
        const name = () => draft.name || draft.targetBook || 'New lorebook';
        const generateCover = () => covers.generate({
            title: name(),
            workKey: `ug-lorebook:${draft.id}`,
            heading: [`Story world: ${name()}`, draft.tags?.length ? `Tags: ${draft.tags.join(', ')}` : '', draft.style ? `Genre and style: ${draft.style}` : '', draft.concept ? `Concept: ${draft.concept}` : ''].filter(Boolean),
            books: existing ? [existing] : [],
            messages: async () => draft.entries.map(e => ({ name: e.title, text: e.content })),
            messagesLabel: 'This lorebook\'s entries',
        });
        const off = !covers;
        const removeButton = button('Remove cover', {
            icon: 'fa-trash-can', disabled: off,
            title: existing ? 'Remove the lorebook\'s cover when you save' : 'Remove the cover',
            onClick: () => {
                // An existing lorebook's cover is removed on save; a new draft's cover is just dropped.
                if (existing && covers?.get(existing)) set(null);
                else { delete draft.cover; persist(); show(); }
            },
        });
        const buttons = el('div', { class: 'ug-avatar-buttons', title: off ? NO_COVERS : null }, [
            button('Generate cover', { icon: 'fa-wand-magic-sparkles', disabled: off, title: off ? NO_COVERS : 'Uses SillyTavern\'s Image Generation extension, with this lorebook\'s entries as context', onClick: guard(generateCover) }),
            button('Upload image', { icon: 'fa-upload', disabled: off, title: off ? NO_COVERS : null, onClick: guard(() => covers.upload()) }),
            button('Choose existing', { icon: 'fa-images', disabled: off, title: off ? NO_COVERS : null, onClick: guard(() => covers.chooseExisting()) }),
            removeButton,
            note,
        ]);
        show();
        return el('div', { class: 'stf-field' }, [el('label', { text: 'Cover image' }), el('div', { class: 'ug-avatar-row' }, [preview, empty, buttons])]);
    }

    /** Saves the draft's cover choice for the lorebook it became. */
    const saveCover = (name) => {
        if (draft.cover === undefined) return;
        const covers = fw().services.service('lorebookCovers');
        if (!covers) return;
        covers.set(name, draft.cover || null);
    };

    let toolbarTimer = null;
    const renderToolbarDebounced = () => { clearTimeout(toolbarTimer); toolbarTimer = setTimeout(renderToolbar, 600); };

    /* ----- generate buttons ----- */
    const buttonsHost = el('div', { class: 'ug-type-grid', attrs: { role: 'group', 'aria-label': 'Generate an entry' } });
    for (const type of LORE_TYPES) {
        buttonsHost.append(button(type.label, { icon: type.icon, kind: 'type', onClick: () => generateEntry(type.id), title: `Generate a ${type.label} entry` }));
    }

    /* ----- entries list ----- */
    const listHost = el('div', { class: 'ug-list', attrs: { 'aria-label': 'Generated entries' } });
    const bookHost = el('div', { class: 'ug-book-entries' });
    const totals = el('div', { class: 'ug-totals', attrs: { 'aria-live': 'polite' } });
    let totalsRun = 0;

    let totalsTimer = null;
    const totalsSoon = () => { clearTimeout(totalsTimer); totalsTimer = setTimeout(() => renderTotals(), 600); };
    const renderTotals = async () => {
        const run = ++totalsRun;
        const constant = draft.entries.filter(e => e.constant !== false);
        const tokens = await countTokens(constant.map(e => e.content).join('\n\n'));
        if (run !== totalsRun) return;
        const pct = Math.round((tokens / Math.max(1, getMaxContext())) * 100);
        totals.textContent = `${draft.entries.length} new entries · Constant entries ≈ ${formatNumber(tokens)} tokens (${pct}% of your ${formatNumber(getMaxContext())}-token context)`;
        totals.classList.toggle('stf-warning', pct >= 40);
    };

    const moveEntry = (entry, delta) => {
        const sameCat = draft.entries.filter(e => e.category === entry.category);
        const idx = sameCat.indexOf(entry);
        const target = sameCat[idx + delta];
        if (!target) return;
        snapshot();
        const a = draft.entries.indexOf(entry);
        const b = draft.entries.indexOf(target);
        [draft.entries[a], draft.entries[b]] = [draft.entries[b], draft.entries[a]];
        persist();
        renderList();
    };

    const renderBookEntries = () => {
        bookHost.innerHTML = '';
        if (!draft.targetBook) return;
        const list = el('div', { class: 'ug-list' });
        if (!bookEntries.length) list.append(el('p', { class: 'ug-empty', text: 'This lorebook has no entries yet.' }));
        for (const e of bookEntries) {
            const d = el('details', { class: 'ug-item ug-item--readonly' });
            d.append(el('summary', { class: 'ug-item-summary' }, [
                el('span', { class: 'ug-item-title', text: e.title }),
                e.constant ? el('span', { class: 'stf-badge', text: 'Constant' }) : null,
                e.disabled ? el('span', { class: 'stf-badge', text: 'Disabled' }) : null,
            ]));
            d.append(el('div', { class: 'ug-item-body' }, [
                el('div', { class: 'ug-item-text', text: e.content }),
                el('div', { class: 'ug-item-actions' }, [readAloudButton(() => e.content)]),
            ]));
            list.append(d);
        }
        bookHost.append(section(`Already in "${draft.targetBook}" (${bookEntries.length}, read-only)`, list, { open: false }).details);
    };

    const renderList = () => {
        listHost.innerHTML = '';
        if (!draft.entries.length) {
            listHost.append(el('p', { class: 'ug-empty', text: 'Nothing generated yet. Pick a type on the left to create your first entry.' }));
        }
        for (const type of LORE_TYPES) {
            const entries = draft.entries.filter(e => e.category === type.id);
            if (!entries.length) continue;
            const group = el('div', { class: 'ug-group' }, [
                el('h4', { class: 'ug-group-title' }, [el('i', { class: `fa-solid ${type.icon}`, attrs: { 'aria-hidden': 'true' } }), ` ${type.label} (${entries.length})`]),
            ]);
            entries.forEach((entry, i) => group.append(renderEntry(entry, i, entries.length)));
            listHost.append(group);
        }
        renderTotals();
        renderToolbar();
    };

    const relationTitle = (id) => [...draft.entries, ...bookEntries].find(e => e.id === id)?.title;

    const renderEntry = (entry, index, count) => {
        const d = el('details', { class: 'ug-item', open: openEntryIds.has(entry.id) });
        d.addEventListener('toggle', () => {
            if (d.open) openEntryIds.add(entry.id); else openEntryIds.delete(entry.id);
            if (d.open) d.querySelectorAll('.ug-inline-edit').forEach(x => x.dispatchEvent(new Event('ug-grow')));
        });
        const wordsBadge = el('span', { class: 'stf-badge', text: `${formatNumber(countWords(entry.content))} words` });
        const badges = [
            el('span', { class: ['stf-badge', entry.constant !== false ? 'stf-badge--on' : ''], text: entry.constant !== false ? 'Constant' : 'Keywords' }),
            wordsBadge,
        ];
        if (entry.category === 'custom') badges.unshift(el('span', { class: 'stf-badge', text: entry.customCategory || 'Custom' }));
        const titleText = el('span', { class: 'ug-item-title', text: entry.title || 'Untitled' });
        d.append(el('summary', { class: 'ug-item-summary' }, [titleText, ...badges]));

        // Edited in place; every change is saved automatically (Undo in the draft toolbar steps back).
        const titleEditor = inlineEditor({
            value: entry.title, label: 'Title', multiline: false,
            onFirstChange: snapshot,
            onInput: (v) => { entry.title = v.trim(); titleText.textContent = entry.title || 'Untitled'; persist(); },
        });
        const keywordsEditor = inlineEditor({
            value: (entry.keywords ?? []).join(', '), label: 'Keywords', multiline: false, placeholder: 'comma-separated',
            onFirstChange: snapshot,
            onInput: (v) => { entry.keywords = v.split(',').map(x => x.trim()).filter(Boolean); persist(); },
        });
        const contentEditor = inlineEditor({
            value: entry.content, label: `Text of ${entry.title || 'entry'}`, rows: 6,
            onFirstChange: snapshot,
            onInput: (v) => { entry.content = v; wordsBadge.textContent = `${formatNumber(countWords(v))} words`; persist(); totalsSoon(); },
        });

        const relationText = [];
        const type = loreType(entry.category);
        for (const rel of type.relations) {
            const title = relationTitle(entry.inputs?.relations?.[rel.key]);
            if (title) relationText.push(`${rel.label}: ${title}`);
        }
        for (const id of entry.inputs?.others ?? []) {
            const title = relationTitle(id);
            if (title) relationText.push(`Related: ${title}`);
        }

        const constantBox = checkbox('Constant (always active, no keywords)', entry.constant !== false, (v) => {
            snapshot();
            entry.constant = v;
            persist();
            renderList();
        });

        const actions = el('div', { class: 'ug-item-actions' }, [
            button('View prompt', { icon: 'fa-file-lines', title: 'See or edit the prompt this entry was generated from, and regenerate it from that prompt', onClick: () => editEntry(entry) }),
            button('Regenerate', { icon: 'fa-rotate', onClick: () => generateEntry(entry.category, entry) }),
            readAloudButton(() => entry.content, { voice: () => (entry.category === 'character' ? entry.title : null) }),
            button('Move up', { icon: 'fa-arrow-up', iconOnly: true, disabled: index === 0, onClick: () => moveEntry(entry, -1) }),
            button('Move down', { icon: 'fa-arrow-down', iconOnly: true, disabled: index === count - 1, onClick: () => moveEntry(entry, 1) }),
            entry.category === 'character' ? button('Make into character card', { icon: 'fa-user-plus', onClick: () => promoteToCharacter(entry) }) : null,
            button('Delete', { icon: 'fa-trash-can', kind: 'danger', onClick: async () => {
                if (!(await confirm('Delete this entry?', `"${entry.title}" will be removed from the draft. You can undo this.`, { okButton: 'Delete' }))) return;
                snapshot();
                draft.entries = draft.entries.filter(e => e !== entry);
                openEntryIds.delete(entry.id);
                persist();
                renderList();
                announcer.textContent = 'Entry deleted.';
            } }),
        ]);

        d.append(el('div', { class: 'ug-item-body' }, [
            relationText.length ? el('div', { class: 'stf-hint', text: relationText.join(' · ') }) : null,
            field('Title', titleEditor).wrap,
            contentEditor,
            constantBox.wrap,
            entry.constant === false || entry.keywords?.length ? field('Keywords', keywordsEditor).wrap : null,
            actions,
        ]));
        return d;
    };

    const parseEntry = (category, state) => (text) => {
        const type = loreType(category);
        const r = parseTagged(text, { expectTitle: true });
        r.content = stripLeadingHeading(r.content, [r.title, type.label, state.customCategory]);
        return r;
    };

    const editEntry = async (entry) => {
        const state = structuredClone(entry.inputs ?? { request: '', customCategory: entry.customCategory || '', related: [], others: [] });
        state.length = normalizeLength(state);
        state.related ??= [];
        state.others ??= [];
        const values = await editDialog(`Prompt: ${entry.title}`, entry, {
            promptView: true,
            showTitle: true,
            showKeywords: true,
            voice: () => (entry.category === 'character' ? entry.title : null),
            regenerate: {
                prompt: entry.prompt ?? null,
                build: () => buildEntryPrompt(draft, entry.category, state, entry, bookEntries),
                store: promptStore,
                parse: parseEntry(entry.category, state),
            },
        });
        if (!values) return;
        snapshot();
        const { prompt, content } = values;
        entry.content = content; // title and keywords are edited in the list
        if (prompt) entry.prompt = prompt;
        persist();
        renderList();
    };

    /* ----- generation ----- */
    const generateEntry = async (category, existing = null) => {
        const type = loreType(category);
        const state = structuredClone(existing?.inputs ?? {
            request: '',
            length: normalizeLength(draft.lastLength ?? { size: draft.lastSize ?? 2 }),
            customCategory: '',
            relations: {},
            others: [],
        });
        state.length = normalizeLength(state);
        state.relations ??= {};
        state.others ??= [];

        const renderInputs = (box) => {
            if (type.id === 'custom') {
                box.append(field('What kind of entry?', textInput(state.customCategory, { placeholder: 'e.g. Creature, Religion, Festival, Language, Spaceship class', onInput: (v) => { state.customCategory = v; } })).wrap);
            }
            box.append(field('Request (optional)', textArea(state.request, { rows: 3, placeholder: `Describe the ${type.label.toLowerCase()} you want, or leave empty to let the AI choose.`, onInput: (v) => { state.request = v; } })).wrap);
            box.append(lengthPicker(state.length, (v) => { state.length = v; }, { label: 'Entry length' }));

            const candidates = draft.entries.filter(e => e.id !== existing?.id);
            for (const rel of type.relations) {
                const options = [
                    { value: '', label: '(none)' },
                    ...candidates.filter(e => rel.types.includes(e.category)).map(e => ({ value: e.id, label: e.title })),
                    ...bookEntries.map(e => ({ value: e.id, label: `${e.title} (existing)` })),
                ];
                if (options.length === 1) continue;
                box.append(field(rel.label, select(options, state.relations[rel.key] ?? '', (v) => { state.relations[rel.key] = v || undefined; })).wrap);
            }
            const all = [...candidates, ...bookEntries];
            if (all.length) {
                const list = el('div', { class: 'stf-extra-list' });
                for (const e of all) {
                    list.append(checkbox(`${e.title} (${entryCategoryLabel(e)})`, state.others.includes(e.id), (v) => {
                        state.others = v ? [...new Set([...state.others, e.id])] : state.others.filter(x => x !== e.id);
                    }).wrap);
                }
                box.append(section('Other related entries', list, { open: state.others.length > 0, className: 'stf-subsection' }).details);
            }
        };

        const outcome = await generationDialog({
            title: existing ? `Regenerate: ${existing.title}` : `New ${type.label} entry`,
            state,
            renderInputs,
            build: async (s) => {
                if (type.id === 'custom' && !s.customCategory?.trim()) throw new Error('Enter what kind of entry this is.');
                return await buildEntryPrompt(draft, category, s, existing, bookEntries);
            },
            parse: (text) => parseEntry(category, state)(text),
            fields: { title: true, keywords: draft.keywordsMode || !!existing?.keywords?.length },
            confirmLabel: existing ? 'Replace entry' : 'Add to lorebook',
            initialResult: existing ? { title: existing.title, keywords: existing.keywords, content: existing.content } : null,
            initialPrompt: existing?.prompt ?? null,
            promptStore,
            promptKey: (s) => promptKey(category, lengthTier(s)),
            voice: () => null,
        });
        if (!outcome) return;
        snapshot();
        draft.lastLength = outcome.state.length;
        if (existing) {
            Object.assign(existing, {
                title: outcome.result.title,
                keywords: outcome.result.keywords,
                content: outcome.result.content,
                inputs: structuredClone(outcome.state),
                customCategory: outcome.state.customCategory || existing.customCategory,
                prompt: outcome.prompt ?? null,
            });
        } else {
            draft.entries.push({
                id: uid(),
                category,
                customCategory: outcome.state.customCategory || '',
                title: outcome.result.title,
                keywords: outcome.result.keywords,
                content: outcome.result.content,
                constant: true,
                inputs: structuredClone(outcome.state),
                prompt: outcome.prompt ?? null,
                created: Date.now(),
            });
        }
        persist();
        renderList();
        ctxPanel?.refreshEstimate();
        announcer.textContent = existing ? 'Entry replaced.' : 'Entry added.';
    };

    const promoteToCharacter = async (entry) => {
        await flushDraft(draft);
        const { openCharacterGenerator } = await import('./character.js');
        shell.close({ instant: true });
        await openCharacterGenerator({
            seed: {
                name: entry.title,
                concept: entry.content,
                tags: [...(draft.tags || [])],
                style: draft.style,
                context: { ...structuredClone(draft.context), draftEntries: true, extraDrafts: [...new Set([...(draft.context?.extraDrafts || []), draft.id])] },
            },
        });
    };

    /* ----- finalize ----- */

    /** Closes the generator, then shows the result with Undo. */
    const finishUp = async ({ keep, finishedId, name, message }) => {
        if (!keep) trashDraft(finishedId);
        shell.close({ instant: true });
        await shell.closed;
        const next = await formDialog('Done', el('p', { text: message + (keep ? ' Your draft is kept.' : ' The draft was removed. Undo brings it back.') }), [
            { id: 'open', label: 'Open in World Info', icon: 'fa-book-open', kind: 'primary' },
            { id: 'undo', label: 'Undo', icon: 'fa-rotate-left' },
        ]);
        if (next === 'undo') await undoLastFinalize({ skipConfirm: true });
        else if (next === 'open' && typeof worldInfo.openWorldInfoEditor === 'function') worldInfo.openWorldInfoEditor(name);
    };

    const finalize = async () => {
        if (!draft.entries.length) { toast('warning', 'Generate at least one entry first.'); return; }
        if (draft.targetBook && (worldInfo.world_names || []).includes(draft.targetBook)) return finalizeAdd();
        return finalizeNew();
    };

    const finalizeAdd = async () => {
        const name = draft.targetBook;
        const keepBox = checkbox('Keep this draft after adding', false, () => { }, { hint: 'Otherwise the draft is removed. Undo brings it back.' });
        const choice = await formDialog(`Add to "${name}"`, el('div', {}, [
            el('p', { class: 'stf-hint', text: `${draft.entries.length} new entries will be added after the existing ones. Existing entries are not changed.` }),
            keepBox.wrap,
        ]), [
            { id: 'add', label: 'Add entries', icon: 'fa-check', kind: 'primary' },
            { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
        ]);
        if (choice !== 'add') return;
        try {
            const data = (await worldInfo.loadWorldInfo(name)) ?? { entries: {} };
            data.entries ??= {};
            const existingEntries = Object.values(data.entries);
            const startUid = existingEntries.reduce((m, e) => Math.max(m, Number(e.uid) || 0), -1) + 1;
            const startDisplay = existingEntries.reduce((m, e) => Math.max(m, Number(e.displayIndex ?? e.uid) || 0), -1) + 1;
            const added = buildWorldInfoData(draft, { startUid, startDisplay }).entries;
            Object.assign(data.entries, added);
            data.extensions = { ...(data.extensions || {}), UniversalGenerator: { tags: draft.tags || [], style: draft.style || '', concept: draft.concept || '' } };
            await worldInfo.saveWorldInfo(name, data, true);
            ctx().reloadWorldInfoEditor?.(name, false);
            saveCover(name);
            draft.finalized = { name, at: Date.now() };
            await saveDraftNow(draft);
            const finishedId = draft.id;
            await recordFinalize({ kind: 'lorebook-add', name, addedUids: Object.keys(added).map(Number), draftId: finishedId });
            await finishUp({ keep: keepBox.input.checked, finishedId, name, message: `Added ${Object.keys(added).length} entries to "${name}".` });
        } catch (error) {
            console.error(LOG, 'Adding entries failed', error);
            toast('error', `Could not add the entries: ${errorMessage(error)}`);
        }
    };

    const finalizeNew = async () => {
        const nameInput = textInput(draft.name, { placeholder: 'Lorebook name' });
        const chatOpen = !!ctx().getCurrentChatId?.();
        const globalBox = checkbox('Activate as a global lorebook', false, () => { });
        const chatBox = checkbox('Bind to the current chat', false, () => { });
        chatBox.input.disabled = !chatOpen;
        const keepBox = checkbox('Keep this draft after creating', false, () => { }, { hint: 'Otherwise the draft is removed. Undo brings it back.' });
        const content = el('div', {}, [
            field('Lorebook name', nameInput).wrap,
            el('p', { class: 'stf-hint', text: `${draft.entries.length} entries will be created. Constant entries have no keywords and are always active.` }),
            globalBox.wrap,
            chatBox.wrap,
            keepBox.wrap,
        ]);
        const choice = await formDialog('Create lorebook', content, [
            { id: 'create', label: 'Create lorebook', icon: 'fa-check', kind: 'primary', validate: () => {
                if (!nameInput.value.trim()) { toast('warning', 'Enter a name.'); nameInput.focus(); return false; }
                return true;
            } },
            { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
        ]);
        if (choice !== 'create') return;

        let name = await sanitizeFileName(nameInput.value.trim());
        if (!name) { toast('warning', 'That name can\'t be used as a file name.'); return; }
        let previousData = null;
        if ((worldInfo.world_names || []).includes(name)) {
            const what = await formDialog('A lorebook with this name exists', el('p', { text: `"${name}" already exists. Overwrite it, or create the new one under a different name?` }), [
                { id: 'rename', label: 'Use a different name', icon: 'fa-i-cursor', kind: 'primary' },
                { id: 'overwrite', label: 'Overwrite', icon: 'fa-triangle-exclamation', kind: 'danger' },
                { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
            ]);
            if (what === 'cancel' || what === null) return;
            if (what === 'rename') name = worldInfo.getFreeWorldName ? worldInfo.getFreeWorldName(name) : `${name} (2)`;
            else previousData = structuredClone(await worldInfo.loadWorldInfo(name));
        }

        try {
            const data = buildWorldInfoData(draft);
            await worldInfo.saveWorldInfo(name, data, true);
            await worldInfo.updateWorldInfoList();
            let activatedGlobal = false;
            let boundChatId = null;
            if (globalBox.input.checked) activatedGlobal = setGlobalLorebook(name, true);
            if (chatBox.input.checked && chatOpen) {
                const c = ctx();
                c.chatMetadata[worldInfo.METADATA_KEY ?? 'world_info'] = name;
                await c.saveMetadata();
                $('.chat_lorebook_button').addClass('world_set');
                boundChatId = c.getCurrentChatId();
            }
            saveCover(name);
            draft.name = draft.name || name;
            draft.finalized = { name, at: Date.now() };
            await saveDraftNow(draft);
            const finishedId = draft.id;
            await recordFinalize({ kind: 'lorebook', name, draftId: finishedId, previousData, activatedGlobal, boundChatId });
            await finishUp({ keep: keepBox.input.checked, finishedId, name, message: `"${name}" was created with ${draft.entries.length} entries.` });
        } catch (error) {
            console.error(LOG, 'Lorebook creation failed', error);
            toast('error', `Could not create the lorebook: ${errorMessage(error)}`);
        }
    };

    /* ----- layout ----- */
    const leftCol = el('div', { class: 'ug-col ug-col-left' }, [
        setupHost,
        el('h3', { class: 'ug-subtitle', text: 'Generate an entry' }),
        buttonsHost,
    ]);
    const rightCol = el('div', { class: 'ug-col ug-col-right' }, [
        el('h3', { class: 'ug-subtitle', text: 'Generated so far' }),
        totals,
        listHost,
        bookHost,
    ]);
    shell.body.append(toolbarHost, el('div', { class: 'ug-columns' }, [leftCol, rightCol]));
    const finalizeButton = button('Create lorebook', { icon: 'fa-check', kind: 'primary', onClick: finalize });
    shell.footer.append(finalizeButton);

    async function renderAll() {
        renderToolbar();
        renderSetup();
        renderList();
        finalizeButton.querySelector('span').textContent = draft.targetBook ? `Add to ${draft.targetBook}` : 'Create lorebook';
        bookEntries = draft.targetBook ? await loadBookEntries(draft.targetBook) : [];
        renderBookEntries();
        ctxPanel?.refreshEstimate();
    }
    renderAll();
    await shell.closed;
}

/** Converts draft entries into SillyTavern World Info data. */
export function buildWorldInfoData(draft, { startUid = 0, startDisplay = 0 } = {}) {
    const template = worldInfo.newWorldInfoEntryTemplate ?? {};
    const data = { entries: {} };
    let uidCounter = startUid;
    let display = startDisplay;
    const positionBefore = worldInfo.world_info_position?.before ?? 0;
    for (const type of LORE_TYPES) {
        const entries = draft.entries.filter(e => e.category === type.id);
        entries.forEach((entry, index) => {
            const constant = entry.constant !== false;
            data.entries[uidCounter] = {
                ...structuredClone(template),
                uid: uidCounter,
                key: constant ? [] : [...(entry.keywords || [])],
                keysecondary: [],
                comment: entry.title,
                content: entry.content,
                constant,
                selective: true,
                addMemo: true,
                disable: false,
                order: Math.max(1, type.order - index),
                position: positionBefore,
                displayIndex: display,
            };
            uidCounter += 1;
            display += 1;
        });
    }
    data.extensions = { UniversalGenerator: { tags: draft.tags || [], style: draft.style || '', concept: draft.concept || '' } };
    return data;
}

/** Selects or deselects a lorebook in the global World Info list. */
export function setGlobalLorebook(name, active) {
    const select = $('#world_info');
    const option = select.find('option').filter(function () { return $(this).text() === name; });
    if (!option.length) return false;
    if (option.prop('selected') === active) return false;
    option.prop('selected', active);
    select.trigger('change');
    return true;
}

/** Name of the lorebook open in the World Info editor, or null. */
export function lorebookInEditor() {
    const sel = document.getElementById('world_editor_select');
    if (!(sel instanceof HTMLSelectElement) || !sel.value) return null;
    return sel.selectedOptions[0]?.textContent?.trim() || null;
}
