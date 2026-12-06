/**
 * Character Card Generator and Persona Generator.
 *
 * Both share one interface. A "profile" holds what differs: placeholders,
 * where speech examples go, and how the result is saved.
 */
import { ctx, worldInfo, tagsModule, personas, powerUser, script } from '../st.js';
import {
    getSettings, listDrafts, createDraft, loadDraft, saveDraft, saveDraftNow, flushDraft, deleteDraft,
    importDraftObject, setActiveDraft, trashDraft, loadActiveDraft, takeResumeDraft, refreshDrafts,
} from './storage.js';
import {
    el, button, field, textInput, textArea, checkbox, select, section, splitList, countWords, countTokens,
    formatNumber, toast, errorMessage, downloadText, readFileAsText, readFileAsDataUrl, dataUrlToBlob, uid,
    estimateTokens, liveRegion, LOG,
} from './util.js';
import {
    CHAR_COMPONENTS, charComponent, getTemplate, fillTemplate, sizeInstructions, sizeTokens, projectBrief,
    SPEECH_STYLES, PERSPECTIVES, TENSES, speechPerspectiveText, fillParts, normalizeLength, lengthTier, DEFAULT_LENGTH,
} from './prompts.js';
import { parseTagged, normalizeSpeechExamples, stripSpeechSection, stripStartTags, stripLeadingHeading } from './parse.js';
import { readAloudButton } from './tts.js';
import { backupImage, replaceImage, thumbUrl } from './avatar.js';
import { getStore, saveStore } from './store.js';
import { portraitDialog, placeholderAvatar } from './portrait.js';
import { buildContextSections, renderContext, describeTrimmed, DEFAULT_CONTEXT } from './context.js';
import {
    openShell, contextPanel, lengthPicker, generationDialog, editDialog, draftToolbar, inlineEditor, confirm, promptText,
    maxContextBudget, formDialog,
} from './ui.js';
import { recordFinalize, undoLastFinalize } from './undo.js';

const UNDO_LIMIT = 30;

function pu() {
    return powerUser.power_user ?? ctx().powerUserSettings ?? {};
}

/* --------------------------------------------------------------- profiles -- */

const CHARACTER = {
    kind: 'character',
    noun: 'Character',
    title: 'Character Card Generator',
    icon: 'fa-user-pen',
    cardKind: 'character card',
    subject: '{{char}}',
    other: '{{user}}',
    macrosKey: 'char.macros',
    useStartTags: true,
    speechInDescription: false,
    namePlaceholder: 'e.g. Captain Ilsa Varn',
    tagsHint: 'Comma-separated. Sent with every prompt and added to the character as SillyTavern tags.',
    defaultAvatar: () => 'img/ai4.png',
    thumb: (avatar) => ctx().getThumbnailUrl('avatar', avatar),
    find(avatar) {
        const c = ctx();
        const index = c.characters.findIndex(x => x.avatar === avatar);
        if (index === -1) return null;
        const character = c.characters[index];
        const data = character.data || {};
        return {
            index,
            name: character.name,
            description: data.description ?? character.description ?? '',
            mes_example: data.mes_example ?? character.mes_example ?? '',
        };
    },
    /**
     * The character whose card is open in the character panel. In a group chat,
     * or with no chat open, that's not the chat's character, so read the panel.
     */
    currentTarget() {
        const c = ctx();
        if (c.menuType === 'create') return null;
        const shown = document.getElementById('avatar_url_pole')?.value;
        if (shown && c.characters.some(x => x.avatar === shown)) return shown;
        const chid = c.characterId;
        if (chid === undefined || chid === null || !c.characters[chid] || c.groupId) return null;
        return c.characters[chid].avatar;
    },
    async unshallow(found) { await ctx().unshallowCharacter?.(String(found.index)); },
    /** Tags, genre/style and concept saved in the card by an earlier create or save. */
    savedMeta(avatar) {
        const c = ctx();
        const character = c.characters.find(x => x.avatar === avatar);
        return character?.data?.extensions?.UniversalGenerator ?? {};
    },
    async saveMeta(avatar, meta) {
        const c = ctx();
        const index = c.characters.findIndex(x => x.avatar === avatar);
        if (index === -1 || typeof c.writeExtensionField !== 'function') return;
        await c.writeExtensionField(index, 'UniversalGenerator', meta);
    },
    tagNames(avatar) {
        const c = ctx();
        const ids = c.tagMap?.[avatar] ?? [];
        return ids.map(id => c.tags?.find(t => t.id === id)?.name).filter(Boolean);
    },
};

const PERSONA = {
    kind: 'persona',
    noun: 'Persona',
    title: 'Persona Generator',
    icon: 'fa-id-badge',
    cardKind: 'persona description',
    subject: '{{user}}',
    other: '{{char}}',
    macrosKey: 'persona.macros',
    useStartTags: false,
    speechInDescription: true,
    namePlaceholder: 'e.g. Rowan Hale',
    tagsHint: 'Comma-separated. Sent with every prompt. (SillyTavern personas don\'t have tags.)',
    defaultAvatar: () => script.default_user_avatar ?? 'img/user-default.png',
    thumb: (avatar) => ctx().getThumbnailUrl('persona', avatar),
    find(avatar) {
        const p = pu();
        const name = p.personas?.[avatar];
        if (!name) return null;
        const description = p.persona_descriptions?.[avatar]?.description
            ?? (personas.user_avatar === avatar ? p.persona_description : '') ?? '';
        return { name, description: description || '', mes_example: '' };
    },
    currentTarget() {
        const avatar = personas.user_avatar;
        return avatar && pu().personas?.[avatar] ? avatar : null;
    },
    async unshallow() { },
    /** Personas have no extension data, so this is kept in UniversalGenerator's settings. */
    savedMeta(avatar) {
        const { at, ...meta } = getStore().personaMeta?.[avatar] ?? {};
        void at;
        return meta;
    },
    async saveMeta(avatar, meta) {
        getStore().personaMeta[avatar] = { ...meta, at: Date.now() };
        saveStore();
    },
    tagNames() { return []; },
};

/* ---------------------------------------------------------------- helpers -- */

function newDraft(profile, init = {}) {
    return createDraft(profile.kind, {
        name: '',
        tags: [],
        style: '',
        concept: '',
        context: { ...structuredClone(DEFAULT_CONTEXT), draftEntries: true, includeSpeech: false },
        lastLength: { ...DEFAULT_LENGTH },
        components: [],
        avatarDataUrl: null,
        avatarMode: 'placeholder',
        targetAvatar: null,
        extendMode: 'append',
        attachLorebook: '',
        title: '',
        speech: null,
        customPrompts: {},
        finalized: null,
        ...init,
    });
}

async function getOrCreateDraft(profile, { draftId, seed, extendAvatar }) {
    await refreshDrafts(); // drafts saved on other devices
    const kind = profile.kind;
    if (extendAvatar) {
        for (const meta of listDrafts(kind).filter(m => m.target === extendAvatar)) {
            const d = await loadDraft(meta.id);
            if (d?.targetAvatar === extendAvatar) {
                setActiveDraft(kind, d.id);
                return d;
            }
        }
        const active = await loadActiveDraft(kind);
        if (active?.targetAvatar === extendAvatar) return active;
        const found = profile.find(extendAvatar);
        if (!found) throw new Error(`${profile.noun} not found.`);
        await profile.unshallow(found);
        const saved = profile.savedMeta(extendAvatar);
        const stTags = profile.tagNames(extendAvatar);
        const draft = newDraft(profile, {
            name: found.name,
            targetAvatar: extendAvatar,
            avatarMode: 'keep',
            tags: stTags.length ? stTags : (Array.isArray(saved.tags) ? saved.tags : []),
            style: saved.style || '',
            concept: saved.concept || '',
        });
        setActiveDraft(kind, draft.id);
        return draft;
    }
    if (seed) {
        const draft = newDraft(profile, seed);
        setActiveDraft(kind, draft.id);
        return draft;
    }
    // The generic button starts a new draft; unfinished drafts are in the draft list.
    // (After Undo, the restored draft opens once.)
    let draft = await loadDraft(draftId ?? takeResumeDraft(kind));
    if (!draft) draft = newDraft(profile);
    draft.components ??= [];
    setActiveDraft(kind, draft.id);
    return draft;
}

/** In an "add sections" draft: whether the user picked a new image. */
const imageChanged = (draft) => !!draft.targetAvatar && !!draft.avatarDataUrl;

const draftMeta = (draft) => ({ tags: [...(draft.tags || [])], style: draft.style || '', concept: draft.concept || '' });

function componentHeading(component) {
    const def = charComponent(component.type);
    if (component.type === 'speech') return 'Speech Examples';
    return component.type === 'custom' ? (component.customCategory || 'Notes') : def.heading;
}

function existingCard(profile, draft) {
    if (!draft.targetAvatar) return null;
    return profile.find(draft.targetAvatar);
}

function cleanSpeech(profile, text) {
    return profile.useStartTags ? normalizeSpeechExamples(text) : stripStartTags(text);
}

/** Assembles generated components into description and example dialogue. */
export function assembleCard(draft, profile = CHARACTER) {
    const withHeaders = getSettings().charSectionHeaders !== false;
    const ordered = [...draft.components].sort((a, b) => charComponent(a.type).order - charComponent(b.type).order);
    const descParts = [];
    const speechParts = [];
    for (const comp of ordered) {
        if (!String(comp.content || '').trim()) continue;
        if (comp.type === 'speech') speechParts.push(cleanSpeech(profile, comp.content));
        else descParts.push(withHeaders ? `## ${componentHeading(comp)}\n${comp.content.trim()}` : comp.content.trim());
    }
    if (profile.speechInDescription) {
        // Personas have no example-dialogue field: speech goes at the end of the description.
        if (speechParts.length) descParts.push(`## Speech Examples\n${speechParts.join('\n\n')}`);
        return { description: descParts.join('\n\n'), mes_example: '' };
    }
    return { description: descParts.join('\n\n'), mes_example: speechParts.join('\n') };
}

function speechDefaults(draft) {
    const s = getSettings();
    return {
        style: draft.speech?.style ?? s.speechStyle ?? 'narrative',
        perspective: draft.speech?.perspective ?? 'third',
        tense: draft.speech?.tense ?? 'past',
    };
}

export function componentKey(profile, type, state) {
    const style = type === 'speech' ? `-${state.speechStyle === 'chat' ? 'chat' : 'narrative'}` : '';
    return `${profile.kind}:${type}${style}:${lengthTier(state)}`;
}

export async function buildComponentPrompt(profile, draft, type, state, existing = null) {
    const def = charComponent(type);
    const maxTokens = sizeTokens(state);
    const card = existingCard(profile, draft);
    const name = draft.name?.trim() || card?.name || '';
    const includeSpeech = !!draft.context?.includeSpeech;

    const additional = [];
    if (card) {
        const items = [];
        const description = includeSpeech ? card.description : stripSpeechSection(card.description);
        if (description) items.push({ label: 'Description', text: `### Existing description\n${description}` });
        if (includeSpeech && card.mes_example) items.push({ label: 'Examples', text: `### Existing example dialogue\n${card.mes_example}` });
        if (items.length) additional.push({ key: 'existing', label: `The ${profile.cardKind} as it is now (new sections must fit with it)`, items });
    }
    if (draft.context?.draftEntries !== false) {
        const others = draft.components.filter(c => c.id !== existing?.id && String(c.content || '').trim() && (includeSpeech || c.type !== 'speech'));
        if (others.length) {
            additional.push({
                key: 'sections',
                label: `Sections already written for this ${profile.noun.toLowerCase()} (stay consistent with them)`,
                items: others.map(c => ({ label: componentHeading(c), text: `### ${componentHeading(c)}\n${c.content}` })),
            });
        }
    }

    // Fixed for this profile; live values stay as {{placeholders}}.
    const fixedVars = {
        card_kind: profile.cardKind,
        subject: profile.subject,
        other: profile.other,
        start_line: profile.useStartTags ? '<START>\n' : '',
        separator: profile.useStartTags
            ? 'Begin every example with <START> on its own line.'
            : 'Separate the examples with a blank line. Do not use <START> tags.',
    };
    const taskLines = [];
    if (def.id === 'speech') {
        const style = state.speechStyle === 'chat' ? 'chat' : 'narrative';
        taskLines.push(fillTemplate(getTemplate(`char.speech.${style}`), fixedVars));
        if (profile.kind === 'persona') taskLines.push('The examples are for {{char_name}} (written as {{user}}), the character the player plays.');
    } else {
        taskLines.push(fillTemplate(getTemplate(`char.${def.id}`), fixedVars));
    }
    const template = {
        system: getTemplate('system'),
        user: [
            '{{project_brief}}',
            '{{context}}',
            `# TASK\n${taskLines.join('\n\n')}`,
            sizeInstructions(state, def.tiers),
            def.id !== 'speech' ? getTemplate(profile.macrosKey) : '',
            'User request: {{request}}',
            '{{notes}}',
            '{{format}}',
        ].filter(Boolean).join('\n\n'),
    };
    const parts = {
        project_brief: projectBrief({ kindLabel: profile.noun, name, tags: draft.tags, style: draft.style, concept: draft.concept }),
        context: '',
        request: state.request?.trim() || 'None given. Use your judgement, guided by the concept and the context.',
        notes: existing ? '(This replaces an earlier version of this section. Write a fresh version.)' : '',
        format: getTemplate('char.format'),
        char_name: name || `this ${profile.noun.toLowerCase()}`,
        custom_category: state.customCategory || 'additional details',
    };
    if (def.id === 'speech') {
        parts.perspective = speechPerspectiveText(state.speechPerspective).replaceAll('{{subject}}', profile.subject);
        parts.tense = state.speechTense === 'present' ? 'present' : 'past';
    }

    const fixed = estimateTokens(fillParts(template.system + template.user, parts))
        + additional.reduce((a, s) => a + s.items.reduce((b, i) => b + estimateTokens(i.text), 0), 0);
    const opts = { ...draft.context, draftEntries: false }; // own sections are added above
    const sections = await buildContextSections(opts, { draft: null, additional });
    const rendered = renderContext(sections, Math.max(0, maxContextBudget(maxTokens) - fixed));
    parts.context = rendered.text;
    let note = describeTrimmed(rendered.trimmed);
    if (rendered.overBudget) note += ' The prompt may still be too long for your context window.';
    return { template, parts, key: componentKey(profile, type, state), maxTokens, note: note.trim() };
}

/**
 * SillyTavern's own crop popup (2:3 portrait frame), unless the user turned on
 * "Never resize avatars". Returns the image to use, or null if cancelled.
 */
async function cropAvatar(dataUrl) {
    const c = ctx();
    if (pu().never_resize_avatars) return dataUrl;
    try {
        const result = await c.callGenericPopup('<h3>Set the crop position of the avatar image</h3>', c.POPUP_TYPE.CROP, '', { cropImage: dataUrl });
        return result || null;
    } catch (error) {
        console.warn(LOG, 'Crop popup failed; using the image as-is', error);
        return dataUrl;
    }
}

async function resizeImage(dataUrl, maxW = 512, maxH = 768) {
    return await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, maxW / img.width, maxH / img.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}

/* -------------------------------------------------------------- generator -- */

export function openCharacterGenerator(options = {}) {
    return openCardGenerator(CHARACTER, options);
}

export function openPersonaGenerator(options = {}) {
    return openCardGenerator(PERSONA, options);
}

/** The avatar of the current character/persona, if any (for "add to existing"). */
export function currentTarget(kind) {
    return (kind === 'persona' ? PERSONA : CHARACTER).currentTarget();
}

async function openCardGenerator(profile, { draftId = null, seed = null, extendAvatar = null } = {}) {
    const KIND = profile.kind;
    let draft;
    try {
        draft = await getOrCreateDraft(profile, { draftId, seed, extendAvatar });
    } catch (error) {
        toast('error', errorMessage(error));
        return;
    }
    let undoStack = [];
    const openIds = new Set();

    const shell = openShell({
        title: profile.title,
        icon: profile.icon,
        onClose: async () => { await flushDraft(draft); },
    });
    const announcer = liveRegion();
    shell.root.append(announcer);

    const snapshot = () => {
        undoStack.push(structuredClone({ components: draft.components, name: draft.name, tags: draft.tags, style: draft.style, concept: draft.concept }));
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
        queueMicrotask(() => renderToolbar()); // enable the Undo button
    };
    const persist = () => saveDraft(draft);
    const promptStore = {
        get: (key) => draft.customPrompts?.[key] ?? null,
        set: (key, value) => { draft.customPrompts ??= {}; draft.customPrompts[key] = value; persist(); },
        clear: (key) => { if (draft.customPrompts) delete draft.customPrompts[key]; persist(); },
    };
    const voiceName = () => draft.name?.trim() || existingCard(profile, draft)?.name || null;
    const undo = () => {
        const prev = undoStack.pop();
        if (!prev) return;
        Object.assign(draft, prev);
        persist();
        renderAll();
        announcer.textContent = 'Last change undone.';
    };
    const switchTo = async (next) => {
        draft = next;
        draft.components ??= [];
        undoStack = [];
        setActiveDraft(KIND, draft.id);
        renderAll();
    };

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
                await switchTo(next);
            },
            onNew: async () => {
                await flushDraft(draft);
                await switchTo(newDraft(profile));
            },
            onRename: async () => {
                const name = await promptText(`${profile.noun} name`, 'This is also the draft name.', draft.name);
                if (name === null) return;
                snapshot();
                draft.name = String(name).trim();
                persist();
                renderAll();
            },
            onDelete: async () => {
                if (!(await confirm('Delete this draft?', `"${draft.name || 'Untitled draft'}" and its generated sections will be deleted. ${profile.noun}s you already created are not affected.`, { okButton: 'Delete', danger: true }))) return;
                await deleteDraft(draft.id);
                await switchTo(await getOrCreateDraft(profile, {}));
            },
            onExport: () => downloadText(`${(draft.name || `${KIND}-draft`).replace(/[^a-z0-9_-]+/gi, '_')}.ugdraft.json`, JSON.stringify(draft, null, 2)),
            onImport: async (file) => {
                try {
                    const obj = JSON.parse(await readFileAsText(file));
                    const imported = importDraftObject(obj, KIND);
                    if (!imported) return;
                    await flushDraft(draft);
                    await switchTo(imported);
                    toast('success', 'Draft imported.');
                } catch (error) {
                    toast('error', `Import failed: ${errorMessage(error)}`);
                }
            },
        }));
    };
    let toolbarTimer = null;
    const renderToolbarDebounced = () => { clearTimeout(toolbarTimer); toolbarTimer = setTimeout(renderToolbar, 600); };

    /* ----- setup ----- */
    const setupHost = el('div', { class: 'ug-setup' });
    let ctxPanel = null;
    const renderSetup = () => {
        setupHost.innerHTML = '';
        const card = existingCard(profile, draft);
        const items = [];
        if (draft.targetAvatar) {
            items.push(el('p', { class: 'stf-notice', text: card ? `Adding to the existing ${profile.noun.toLowerCase()} "${card.name}".` : `The ${profile.noun.toLowerCase()} this draft was adding to no longer exists. Saving will create a new one instead.` }));
        }
        const nameRefreshers = [];
        items.push(field(`${profile.noun} name`, textInput(draft.name, { placeholder: profile.namePlaceholder, onInput: (v) => { draft.name = v; persist(); renderToolbarDebounced(); nameRefreshers.forEach(fn => fn()); } })).wrap);
        items.push(field('Tags', textInput((draft.tags || []).join(', '), { placeholder: 'pirate, mentor, morally grey', onInput: (v) => { draft.tags = splitList(v); persist(); } }), { hint: profile.tagsHint }).wrap);
        items.push(field('Genre and style', textInput(draft.style, { placeholder: 'e.g. gritty fantasy, witty banter', onInput: (v) => { draft.style = v; persist(); } })).wrap);
        items.push(field('Concept (optional)', textArea(draft.concept, { rows: 4, placeholder: `Who is this ${profile.noun.toLowerCase()}? Role, vibe, key facts.`, onInput: (v) => { draft.concept = v; persist(); } })).wrap);

        {
            const extending = !!(draft.targetAvatar && card);
            // No image: new drafts use the placeholder, "add sections" drafts keep the current image.
            // (Older drafts could choose SillyTavern's default avatar; that option is gone.)
            draft.avatarMode = extending ? 'keep' : 'placeholder';
            const preview = el('img', { class: 'ug-avatar-preview', alt: 'Avatar preview' });
            const avatarNote = el('small', { class: 'stf-hint', attrs: { 'aria-live': 'polite' } });
            const showAvatar = () => {
                if (draft.avatarDataUrl) {
                    preview.src = draft.avatarDataUrl;
                    avatarNote.textContent = extending ? 'New image: replaces the current one when you save.' : '';
                } else if (extending && draft.avatarMode === 'keep') {
                    preview.src = thumbUrl(profile.kind, draft.targetAvatar);
                    avatarNote.textContent = 'Current image (kept unless you choose another).';
                } else {
                    preview.src = placeholderAvatar(draft.name || profile.noun);
                    avatarNote.textContent = `Placeholder (drawn from the name), used if you don't add an image.`;
                }
                removeButton.hidden = !draft.avatarDataUrl;
            };
            const setImage = async (dataUrl) => {
                const cropped = await cropAvatar(dataUrl);
                if (!cropped) return;
                draft.avatarDataUrl = await resizeImage(cropped);
                showAvatar();
                persist();
            };
            const fileInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
            fileInput.addEventListener('change', async () => {
                const file = fileInput.files?.[0];
                fileInput.value = '';
                if (file) await setImage(await readFileAsDataUrl(file));
            });
            const generatePortrait = async () => {
                // Appearance first, then the other sections, the concept and (when adding) the current card.
                const of = (type) => draft.components.filter(x => x.type === type).map(x => x.content);
                const others = draft.components.filter(x => x.type !== 'appearance' && x.type !== 'speech').map(x => x.content);
                const description = [...of('appearance'), ...others, draft.concept, extending ? card.description : '']
                    .filter(Boolean).join('\n\n');
                const result = await portraitDialog({
                    name: draft.name,
                    description,
                    style: draft.style,
                    tags: draft.tags,
                    isPersona: profile.kind === 'persona',
                    key: draft.id,
                });
                if (result?.kind === 'image') await setImage(result.dataUrl);
            };
            const removeButton = button('Remove image', {
                icon: 'fa-trash-can',
                title: extending ? 'Discard the new image and keep the current one' : 'Remove the image; the placeholder is used instead',
                onClick: () => { draft.avatarDataUrl = null; showAvatar(); persist(); },
            });
            showAvatar();
            nameRefreshers.push(() => { if (!draft.avatarDataUrl) showAvatar(); });
            items.push(el('div', { class: 'ug-avatar-row' }, [
                preview,
                el('div', { class: 'ug-avatar-buttons' }, [
                    button('Generate portrait', { icon: 'fa-wand-magic-sparkles', onClick: generatePortrait, title: 'Uses SillyTavern\'s Image Generation extension' }),
                    button('Choose image', { icon: 'fa-image', onClick: () => fileInput.click() }),
                    removeButton,
                    avatarNote,
                ]),
                fileInput,
            ]));
        }
        if (card?.description) {
            items.push(section(`Current description (${formatNumber(countWords(card.description))} words)`, el('div', { class: 'ug-item-text', text: card.description })).details);
        }

        ctxPanel = contextPanel({
            options: draft.context,
            onChange: persist,
            draftLabel: `Sections already generated for this ${profile.noun.toLowerCase()}`,
            excludeDraftId: null,
            speechToggle: true,
            estimate: async () => {
                const tokens = sizeTokens(draft.lastLength ?? { size: draft.lastSize ?? 2 });
                const budget = maxContextBudget(tokens);
                const sections = await buildContextSections({ ...draft.context, draftEntries: false }, {});
                const rendered = renderContext(sections, budget);
                return { tokens: await countTokens(rendered.text), budget, note: describeTrimmed(rendered.trimmed) };
            },
        });
        setupHost.append(section(`${profile.noun} details`, items, { open: true }).details, ctxPanel.element);
    };

    /* ----- buttons ----- */
    const buttonsHost = el('div', { class: 'ug-type-grid', attrs: { role: 'group', 'aria-label': 'Generate a section' } });
    for (const comp of CHAR_COMPONENTS) {
        buttonsHost.append(button(comp.label, { icon: comp.icon, kind: 'type', onClick: () => generateComponent(comp.id) }));
    }

    /* ----- list and preview ----- */
    const listHost = el('div', { class: 'ug-list' });
    const previewHost = el('div', { class: 'ug-card-preview' });

    let previewRun = 0;
    let previewTimer = null;
    const previewSoon = () => { clearTimeout(previewTimer); previewTimer = setTimeout(() => renderPreview(), 600); };
    const renderPreview = async () => {
        // Only the newest call may draw: two quick redraws used to leave two previews.
        const run = ++previewRun;
        const { description, mes_example } = assembleCard(draft, profile);
        const descTokens = await countTokens(description);
        const exTokens = await countTokens(mes_example);
        if (run !== previewRun) return;
        previewHost.innerHTML = '';
        const blocks = [
            el('h4', { text: `Description (${formatNumber(countWords(description))} words, ${formatNumber(descTokens)} tokens)` }),
            el('div', { class: 'ug-item-text', text: description || '(empty)' }),
            description ? el('div', { class: 'ug-item-actions' }, [readAloudButton(() => description, { voice: voiceName })]) : null,
        ];
        if (!profile.speechInDescription) {
            blocks.push(
                el('h4', { text: `Examples of dialogue (${formatNumber(exTokens)} tokens)` }),
                el('div', { class: 'ug-item-text', text: mes_example || '(empty)' }),
                mes_example ? el('div', { class: 'ug-item-actions' }, [readAloudButton(() => mes_example, { voice: voiceName })]) : null,
            );
        }
        const total = descTokens + exTokens;
        previewHost.append(section(`Preview: how it will be saved (${formatNumber(total)} tokens)`, blocks, { open: false }).details);
    };

    const renderList = () => {
        listHost.innerHTML = '';
        if (!draft.components.length) {
            listHost.append(el('p', { class: 'ug-empty', text: 'Nothing generated yet. Pick a section on the left to start.' }));
        }
        const ordered = [...draft.components].sort((a, b) => charComponent(a.type).order - charComponent(b.type).order);
        ordered.forEach((comp) => listHost.append(renderComponent(comp)));
        renderPreview();
        renderToolbar();
    };

    const moveComponent = (comp, delta) => {
        const same = draft.components.filter(c => c.type === comp.type);
        const idx = same.indexOf(comp);
        const target = same[idx + delta];
        if (!target) return;
        snapshot();
        const a = draft.components.indexOf(comp);
        const b = draft.components.indexOf(target);
        [draft.components[a], draft.components[b]] = [draft.components[b], draft.components[a]];
        persist();
        renderList();
    };

    const renderComponent = (comp) => {
        const def = charComponent(comp.type);
        const same = draft.components.filter(c => c.type === comp.type);
        const d = el('details', { class: 'ug-item', open: openIds.has(comp.id) });
        d.addEventListener('toggle', () => {
            if (d.open) openIds.add(comp.id); else openIds.delete(comp.id);
            if (d.open) d.querySelectorAll('.ug-inline-edit').forEach(x => x.dispatchEvent(new Event('ug-grow')));
        });
        const wordsBadge = el('span', { class: 'stf-badge', text: `${formatNumber(countWords(comp.content))} words` });
        const badges = [wordsBadge];
        if (comp.type === 'speech') {
            badges.push(el('span', { class: 'stf-badge', text: comp.inputs?.speechStyle === 'chat' ? 'Chat style' : 'Narrative style' }));
            if (!profile.speechInDescription) badges.push(el('span', { class: 'stf-badge', text: 'Examples of dialogue' }));
        }
        const titleText = el('span', { class: 'ug-item-title', text: comp.type === 'custom' ? (comp.customCategory || 'Custom') : def.label });
        d.append(el('summary', { class: 'ug-item-summary' }, [
            el('i', { class: `fa-solid ${def.icon}`, attrs: { 'aria-hidden': 'true' } }),
            titleText,
            ...badges,
        ]));
        // Edited in place; every change is saved automatically (Undo in the draft toolbar steps back).
        const categoryEditor = comp.type === 'custom' ? inlineEditor({
            value: comp.customCategory, label: 'Section name', multiline: false,
            onFirstChange: snapshot,
            onInput: (v) => { comp.customCategory = v.trim(); titleText.textContent = comp.customCategory || 'Custom'; persist(); previewSoon(); },
        }) : null;
        const contentEditor = inlineEditor({
            value: comp.content, label: `Text of ${componentHeading(comp)}`, rows: 6,
            onFirstChange: snapshot,
            onInput: (v) => { comp.content = v; wordsBadge.textContent = `${formatNumber(countWords(v))} words`; persist(); previewSoon(); },
            // Speech examples are tidied (start tags, names) when you leave the box.
            onCommit: (v) => {
                if (comp.type !== 'speech') return;
                const clean = cleanSpeech(profile, v);
                if (clean !== v) { comp.content = clean; contentEditor.value = clean; persist(); previewSoon(); }
            },
        });
        d.append(el('div', { class: 'ug-item-body' }, [
            categoryEditor ? field('Section name', categoryEditor).wrap : null,
            contentEditor,
            el('div', { class: 'ug-item-actions' }, [
                button('View prompt', { icon: 'fa-file-lines', title: 'See or edit the prompt this section was generated from, and regenerate it from that prompt', onClick: () => editComponent(comp) }),
                button('Regenerate', { icon: 'fa-rotate', onClick: () => generateComponent(comp.type, comp) }),
                readAloudButton(() => comp.content, { voice: voiceName }),
                same.length > 1 ? button('Move up', { icon: 'fa-arrow-up', iconOnly: true, disabled: same[0] === comp, onClick: () => moveComponent(comp, -1) }) : null,
                same.length > 1 ? button('Move down', { icon: 'fa-arrow-down', iconOnly: true, disabled: same[same.length - 1] === comp, onClick: () => moveComponent(comp, 1) }) : null,
                button('Delete', { icon: 'fa-trash-can', kind: 'danger', onClick: async () => {
                    if (!(await confirm('Delete this section?', 'You can undo this.', { okButton: 'Delete' }))) return;
                    snapshot();
                    draft.components = draft.components.filter(c => c !== comp);
                    persist();
                    renderList();
                    announcer.textContent = 'Section deleted.';
                } }),
            ]),
        ]));
        return d;
    };

    const parseSection = (type, state) => (text) => {
        const def = charComponent(type);
        const r = parseTagged(text, { expectTitle: false });
        r.content = stripLeadingHeading(r.content, [def.heading, def.label, state.customCategory, 'Speech Examples', 'Example Dialogue']);
        return r;
    };

    const editComponent = async (comp) => {
        const state = structuredClone(comp.inputs ?? { request: '', customCategory: comp.customCategory || '' });
        state.length = normalizeLength(state);
        const values = await editDialog(`Prompt: ${componentHeading(comp)}`, { title: comp.customCategory, content: comp.content }, {
            promptView: true,
            showTitle: comp.type === 'custom',
            voice: voiceName,
            regenerate: {
                prompt: comp.prompt ?? null,
                build: () => buildComponentPrompt(profile, draft, comp.type, state, comp),
                store: promptStore,
                parse: parseSection(comp.type, state),
            },
        });
        if (!values) return;
        snapshot();
        comp.content = comp.type === 'speech' ? cleanSpeech(profile, values.content) : values.content;
        if (values.prompt) comp.prompt = values.prompt;
        persist();
        renderList();
    };

    const generateComponent = async (type, existing = null) => {
        const def = charComponent(type);
        if (!existing && type !== 'custom') {
            const already = draft.components.find(c => c.type === type);
            if (already) {
                const choice = await formDialog(`${def.label} already exists`, el('p', { text: `This ${profile.noun.toLowerCase()} already has a ${def.label} section. Replace it, or add a second one?` }), [
                    { id: 'replace', label: 'Replace it', icon: 'fa-rotate', kind: 'primary' },
                    { id: 'add', label: 'Add another', icon: 'fa-plus' },
                    { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
                ]);
                if (choice === 'replace') existing = already;
                else if (choice !== 'add') return;
            }
        }
        const sd = speechDefaults(draft);
        const state = structuredClone(existing?.inputs ?? { request: '', length: normalizeLength(draft.lastLength ?? { size: draft.lastSize ?? 2 }), customCategory: '' });
        state.length = normalizeLength(state);
        if (type === 'speech') {
            state.speechStyle ??= sd.style;
            state.speechPerspective ??= sd.perspective;
            state.speechTense ??= sd.tense;
        }
        const renderInputs = (box) => {
            if (type === 'custom') {
                box.append(field('Section topic', textInput(state.customCategory, { placeholder: 'e.g. Skills and Abilities, Relationships, Goals, Secrets', onInput: (v) => { state.customCategory = v; } })).wrap);
            }
            if (type === 'speech') {
                const narrativeOnly = el('div', { class: 'ug-inline-fields' }, [
                    field('Perspective', select(PERSPECTIVES.map(p => ({ value: p.id, label: p.label })), state.speechPerspective, (v) => { state.speechPerspective = v; })).wrap,
                    field('Tense', select(TENSES.map(t => ({ value: t.id, label: t.label })), state.speechTense, (v) => { state.speechTense = v; })).wrap,
                ]);
                narrativeOnly.hidden = state.speechStyle === 'chat';
                const styleSelect = select(SPEECH_STYLES.map(s => ({ value: s.id, label: s.label })), state.speechStyle, (v) => {
                    state.speechStyle = v;
                    narrativeOnly.hidden = v === 'chat';
                });
                box.append(field('Format', styleSelect, { hint: profile.useStartTags ? 'Examples are separated by <START> lines.' : 'Examples go at the end of the persona description, separated by blank lines.' }).wrap, narrativeOnly);
            }
            box.append(field('Request (optional)', textArea(state.request, { rows: 3, placeholder: `Anything specific for the ${def.label.toLowerCase()} section?`, onInput: (v) => { state.request = v; } })).wrap);
            box.append(lengthPicker(state.length, (v) => { state.length = v; }, { label: 'Section length' }));
        };
        const outcome = await generationDialog({
            title: existing ? `Regenerate: ${componentHeading(existing) || def.label}` : `New section: ${def.label}`,
            state,
            renderInputs,
            build: async (s) => {
                if (type === 'custom' && !s.customCategory?.trim()) throw new Error('Enter a topic for this section.');
                return await buildComponentPrompt(profile, draft, type, s, existing);
            },
            parse: (text) => parseSection(type, state)(text),
            fields: { title: false, keywords: false },
            confirmLabel: existing ? 'Replace section' : `Add to ${profile.noun.toLowerCase()}`,
            initialResult: existing ? { content: existing.content } : null,
            initialPrompt: existing?.prompt ?? null,
            promptStore,
            promptKey: (s) => componentKey(profile, type, s),
            voice: voiceName,
        });
        if (!outcome) return;
        snapshot();
        draft.lastLength = outcome.state.length;
        if (type === 'speech') {
            draft.speech = { style: outcome.state.speechStyle, perspective: outcome.state.speechPerspective, tense: outcome.state.speechTense };
        }
        const content = type === 'speech' ? cleanSpeech(profile, outcome.result.content) : outcome.result.content;
        if (existing) {
            Object.assign(existing, { content, inputs: structuredClone(outcome.state), customCategory: outcome.state.customCategory || existing.customCategory, prompt: outcome.prompt ?? null });
        } else {
            draft.components.push({ id: uid(), type, customCategory: outcome.state.customCategory || '', content, inputs: structuredClone(outcome.state), prompt: outcome.prompt ?? null, created: Date.now() });
        }
        persist();
        renderList();
        announcer.textContent = existing ? 'Section replaced.' : 'Section added.';
    };

    /* ----- finalize ----- */
    const keepCheckbox = () => checkbox('Keep this draft after saving', false, () => { }, { hint: 'Otherwise the draft is removed. Undo brings it back.' });

    /** After a successful create/save: trash the draft unless kept, close the generator, then offer undo. */
    const afterFinalize = async ({ keep, finishedId, message, openAvatar = null }) => {
        if (!keep) trashDraft(finishedId);
        shell.close({ instant: true });
        await shell.closed;
        const buttons = [];
        if (openAvatar) buttons.push({ id: 'open', label: 'Open character', icon: 'fa-user', kind: 'primary' });
        buttons.push(
            { id: 'undo', label: 'Undo', icon: 'fa-rotate-left' },
        );
        const next = await formDialog('Done', el('p', { text: message + (keep ? ' Your draft is kept.' : ' The draft was removed. Undo brings it back.') }), buttons);
        if (next === 'undo') {
            await undoLastFinalize({ skipConfirm: true });
        } else if (next === 'open') {
            const found = CHARACTER.find(openAvatar);
            if (found) await ctx().selectCharacterById(found.index);
        }
    };

    const finalize = async () => {
        const imageOnly = !!draft.targetAvatar && existingCard(profile, draft) && imageChanged(draft);
        if (!draft.components.length && !imageOnly) { toast('warning', 'Generate at least one section first.'); return; }
        const card = existingCard(profile, draft);
        if (card) await finalizeExtend(card);
        else if (profile.kind === 'persona') await finalizeNewPersona();
        else await finalizeNewCharacter();
    };

    const applyTags = async (avatar, name) => {
        if (!draft.tags?.length || typeof tagsModule.importTags !== 'function') return;
        try {
            const setting = tagsModule.tag_import_setting?.ALL ?? 3;
            await tagsModule.importTags({ avatar, name, tags: [...draft.tags] }, { importSetting: setting });
        } catch (error) {
            console.warn(LOG, 'Could not add tags', error);
        }
    };

    const lorebookSelect = () => select(
        [{ value: '', label: '(none)' }, ...[...(worldInfo.world_names || [])].sort().map(n => ({ value: n, label: n }))],
        draft.attachLorebook || '',
        (v) => { draft.attachLorebook = v; persist(); },
    );

    const nameValidator = (input) => () => {
        if (!input.value.trim()) { toast('warning', 'Enter a name.'); input.focus(); return false; }
        return true;
    };

    const finalizeNewCharacter = async () => {
        const nameInput = textInput(draft.name, { placeholder: 'Character name' });
        const keepBox = keepCheckbox();
        const { description, mes_example } = assembleCard(draft, profile);
        const content = el('div', {}, [
            field('Character name', nameInput).wrap,
            field('Character lorebook (optional)', lorebookSelect(), { hint: 'Linked as the character\'s primary lorebook and embedded in the card.' }).wrap,
            el('p', { class: 'stf-hint', text: `Description: ${formatNumber(countWords(description))} words. Examples of dialogue: ${mes_example ? 'yes' : 'none'}.` }),
            keepBox.wrap,
        ]);
        const choice = await formDialog('Create character', content, [
            { id: 'create', label: 'Create character', icon: 'fa-user-check', kind: 'primary', validate: nameValidator(nameInput) },
            { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
        ]);
        if (choice !== 'create') return;
        const name = nameInput.value.trim();
        const c = ctx();
        try {
            const formData = new FormData();
            formData.append('ch_name', name);
            formData.append('description', description);
            formData.append('mes_example', mes_example);
            formData.append('first_mes', '');
            formData.append('personality', '');
            formData.append('scenario', '');
            formData.append('creator_notes', 'Created with UniversalGenerator.');
            formData.append('tags', (draft.tags || []).join(', '));
            formData.append('talkativeness', '0.5');
            formData.append('fav', 'false');
            if (draft.attachLorebook) formData.append('world', draft.attachLorebook);
            const avatarImage = draft.avatarDataUrl || placeholderAvatar(name);
            formData.append('avatar', await dataUrlToBlob(avatarImage), 'avatar.png');
            const response = await fetch('/api/characters/create', {
                method: 'POST',
                headers: c.getRequestHeaders({ omitContentType: true }),
                body: formData,
                cache: 'no-cache',
            });
            if (!response.ok) throw new Error(`Server returned ${response.status}`);
            const avatar = (await response.text()).trim();
            await c.getCharacters();
            await applyTags(avatar, name);
            await CHARACTER.saveMeta(avatar, draftMeta(draft)).catch(e => console.warn(LOG, 'Could not save metadata', e));
            draft.name = name;
            draft.finalized = { avatar, at: Date.now() };
            await saveDraftNow(draft);
            const finishedId = draft.id;
            await recordFinalize({ kind: 'character', avatar, name, draftId: finishedId });
            await afterFinalize({ keep: keepBox.input.checked, finishedId, message: `Character "${name}" created.`, openAvatar: avatar });
        } catch (error) {
            console.error(LOG, 'Character creation failed', error);
            toast('error', `Could not create the character: ${errorMessage(error)}`);
        }
    };

    const finalizeNewPersona = async () => {
        const nameInput = textInput(draft.name, { placeholder: 'Persona name' });
        const titleInput = textInput(draft.title || '', { placeholder: 'Optional short tagline, shown in Persona Management' });
        const switchBox = checkbox('Switch to this persona now', false, () => { });
        const keepBox = keepCheckbox();
        const { description } = assembleCard(draft, profile);
        const content = el('div', {}, [
            field('Persona name', nameInput).wrap,
            field('Title (optional)', titleInput).wrap,
            field('Persona lorebook (optional)', lorebookSelect()).wrap,
            el('p', { class: 'stf-hint', text: `Description: ${formatNumber(countWords(description))} words.` }),
            switchBox.wrap,
            keepBox.wrap,
        ]);
        const choice = await formDialog('Create persona', content, [
            { id: 'create', label: 'Create persona', icon: 'fa-user-check', kind: 'primary', validate: nameValidator(nameInput) },
            { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
        ]);
        if (choice !== 'create') return;
        const name = nameInput.value.trim();
        const title = titleInput.value.trim();
        const c = ctx();
        try {
            if (typeof personas.initPersona !== 'function') throw new Error('Persona creation is not available in this SillyTavern version.');
            const avatarId = `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '') || 'persona'}.png`;
            // Upload the image first, so a failed upload leaves no half-made persona behind.
            const blob = await dataUrlToBlob(draft.avatarDataUrl || placeholderAvatar(name));
            const formData = new FormData();
            formData.append('avatar', new File([blob], 'avatar.png', { type: 'image/png' }));
            formData.append('overwrite_name', avatarId);
            const response = await fetch('/api/avatars/upload', {
                method: 'POST',
                headers: c.getRequestHeaders({ omitContentType: true }),
                body: formData,
                cache: 'no-cache',
            });
            if (!response.ok) throw new Error(`Avatar upload failed (${response.status})`);
            const data = await response.json().catch(() => ({}));
            const finalId = data?.path || avatarId;
            await personas.initPersona(finalId, name, description, title, { lorebook: draft.attachLorebook || '' });
            await personas.getUserAvatars?.(true, finalId);
            await PERSONA.saveMeta(finalId, draftMeta(draft));
            if (switchBox.input.checked) await personas.setUserAvatar?.(finalId, { toastPersonaNameChange: false });
            draft.name = name;
            draft.title = title;
            draft.finalized = { avatar: finalId, at: Date.now() };
            await saveDraftNow(draft);
            const finishedId = draft.id;
            await recordFinalize({ kind: 'persona', avatar: finalId, name, draftId: finishedId });
            await afterFinalize({ keep: keepBox.input.checked, finishedId, message: `Persona "${name}" created.` });
        } catch (error) {
            console.error(LOG, 'Persona creation failed', error);
            toast('error', `Could not create the persona: ${errorMessage(error)}`);
        }
    };

    const finalizeExtend = async (card) => {
        const { description, mes_example } = assembleCard(draft, profile);
        const mode = select([
            { value: 'append', label: 'Add the new sections after the current description' },
            { value: 'replace', label: 'Replace the current description' },
        ], draft.extendMode || 'append', (v) => { draft.extendMode = v; persist(); });
        const keepBox = keepCheckbox();
        const hasSections = draft.components.length > 0;
        const content = el('div', {}, [
            hasSections ? field('Description', mode).wrap : el('p', { class: 'stf-hint', text: 'No new sections: only the image changes.' }),
            profile.speechInDescription || !hasSections ? null : el('p', { class: 'stf-hint', text: mes_example ? 'Generated speech examples will be added after the current Examples of dialogue.' : 'No speech examples were generated.' }),
            imageChanged(draft) ? el('p', { class: 'stf-hint', text: `The ${profile.noun.toLowerCase()}'s image will be replaced. Undo puts the old one back.` }) : null,
            keepBox.wrap,
        ]);
        const choice = await formDialog(`Save to "${card.name}"`, content, [
            { id: 'save', label: `Save to ${profile.noun.toLowerCase()}`, icon: 'fa-floppy-disk', kind: 'primary' },
            { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
        ]);
        if (choice !== 'save') return;
        const c = ctx();
        const hasNewText = draft.components.length > 0;
        const newDescription = !hasNewText ? card.description : draft.extendMode === 'replace' ? description : [card.description.trim(), description].filter(Boolean).join('\n\n');
        const newExamples = !hasNewText ? card.mes_example : [card.mes_example.trim(), mes_example].filter(Boolean).join('\n');
        try {
            let avatarBackup = null;
            if (imageChanged(draft)) {
                avatarBackup = await backupImage(profile.kind, draft.targetAvatar);
                const blob = await dataUrlToBlob(draft.avatarDataUrl);
                await replaceImage(profile.kind, draft.targetAvatar, blob);
            }
            if (!hasNewText) {
                // image only
            } else if (profile.kind === 'persona') {
                const p = pu();
                p.persona_descriptions[draft.targetAvatar] ??= { description: '', position: 0, depth: 2, role: 0, lorebook: '', title: '' };
                p.persona_descriptions[draft.targetAvatar].description = newDescription;
                if (personas.user_avatar === draft.targetAvatar) {
                    p.persona_description = newDescription;
                    personas.setPersonaDescription?.();
                }
                c.saveSettingsDebounced();
            } else {
                const response = await fetch('/api/characters/merge-attributes', {
                    method: 'POST',
                    headers: c.getRequestHeaders(),
                    body: JSON.stringify({
                        avatar: draft.targetAvatar,
                        description: newDescription,
                        mes_example: newExamples,
                        data: { description: newDescription, mes_example: newExamples },
                    }),
                });
                if (!response.ok) throw new Error(`Server returned ${response.status}`);
                await c.getOneCharacter?.(draft.targetAvatar);
                await applyTags(draft.targetAvatar, card.name);
                if (String(c.characterId) === String(card.index)) {
                    $('#description_textarea').val(newDescription);
                    $('#mes_example_textarea').val(newExamples);
                }
            }
            await profile.saveMeta(draft.targetAvatar, draftMeta(draft)).catch(e => console.warn(LOG, 'Could not save metadata', e));
            draft.finalized = { avatar: draft.targetAvatar, at: Date.now() };
            await saveDraftNow(draft);
            const finishedId = draft.id;
            await recordFinalize({
                kind: `${profile.kind}-extend`,
                avatar: draft.targetAvatar,
                name: card.name,
                draftId: finishedId,
                previous: { description: card.description, mes_example: card.mes_example },
                avatarBackup,
                imageReplaced: imageChanged(draft),
            });
            await afterFinalize({ keep: keepBox.input.checked, finishedId, message: `"${card.name}" was updated.` });
        } catch (error) {
            console.error(LOG, 'Update failed', error);
            toast('error', `Could not save: ${errorMessage(error)}`);
        }
    };

    /* ----- layout ----- */
    const leftCol = el('div', { class: 'ug-col ug-col-left' }, [
        setupHost,
        el('h3', { class: 'ug-subtitle', text: 'Generate a section' }),
        buttonsHost,
    ]);
    const rightCol = el('div', { class: 'ug-col ug-col-right' }, [
        el('h3', { class: 'ug-subtitle', text: 'Generated so far' }),
        listHost,
        previewHost,
    ]);
    shell.body.append(toolbarHost, el('div', { class: 'ug-columns' }, [leftCol, rightCol]));
    const finalizeButton = button(`Create ${profile.noun.toLowerCase()}`, { icon: 'fa-user-check', kind: 'primary', onClick: finalize });
    const footerNote = el('span', { class: 'stf-hint' });
    shell.footer.append(footerNote, finalizeButton);

    function renderAll() {
        renderToolbar();
        renderSetup();
        renderList();
        const card = existingCard(profile, draft);
        finalizeButton.querySelector('span').textContent = card ? `Save to ${card.name}` : `Create ${profile.noun.toLowerCase()}`;
        footerNote.textContent = draft.finalized ? `This draft was already saved. Saving again creates or updates the ${profile.noun.toLowerCase()} again.` : '';
    }
    renderAll();
    await shell.closed;
}
