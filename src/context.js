/**
 * The context that can be sent alongside prompts: lorebooks, character and persona cards, the
 * current chat (all from the Extension Framework, decision D31), plus UniversalGenerator's own
 * unfinished lorebook drafts and the entries of the draft being worked on.
 *
 * Lorebooks: UniversalGenerator's generators aren't about the current chat, so each lorebook
 * starts with its enabled constant entries; clicking a lorebook chooses any other entries.
 */
import { loadDraft, listDrafts } from './storage.js';
import { loreType } from './prompts.js';
import { fw } from './fw.js';

const C = () => fw().context;

/** UniversalGenerator's context options: the framework's, plus its own. */
export const DEFAULT_CONTEXT = Object.freeze({
    books: [],          // lorebook names chosen in the panel
    picks: {},          // book → { on, off }: entries changed from the default
    extraDrafts: [],    // unfinished lorebook drafts chosen in the panel
    chars: [],          // character avatars
    personas: [],       // persona avatars
    chat: false,
    chatMessages: 20,
    draftEntries: true,
    includeSpeech: false,
    bookEntries: true,
});

export function normalizeContextOptions(opts) {
    const raw = opts || {};
    const out = { ...structuredClone(DEFAULT_CONTEXT), ...C().normalizeContextOptions(raw) };
    if (!Array.isArray(out.extraDrafts)) out.extraDrafts = [];
    out.draftEntries = out.draftEntries !== false;
    out.bookEntries = out.bookEntries !== false;
    return out;
}

export const hasOpenChat = () => C().hasOpenChat();
export const characterCard = (character, personaName = null) => C().characterCard(character, personaName);
export const getCleanChatMessages = (limit) => C().getCleanChatMessages(limit);
export const personaCard = (avatar, o) => C().personaCard(avatar, o);
export const boundLorebooks = (o) => C().boundLorebooks(o);
export const renderContext = (sections, budget) => C().renderContext(sections, budget);

/**
 * A lorebook's chosen entries as context items. Without picks: its enabled constant entries
 * (the default for features not about the current chat).
 */
export const lorebookItems = (name, { picks = null } = {}) => C().lorebookItems(name, { picks, related: false });

/**
 * Lorebook draft entries as context items.
 * @param {object} draft
 */
export function draftEntryItems(draft, { excludeEntryIds = [] } = {}) {
    if (!draft?.entries?.length) return [];
    const exclude = new Set(excludeEntryIds.filter(Boolean));
    return draft.entries
        .filter((e) => !exclude.has(e.id) && String(e.content || '').trim())
        .map((e) => {
            const type = loreType(e.category);
            const cat = e.category === 'custom' ? (e.customCategory || 'Custom') : type.label;
            return { label: e.title, text: `### ${e.title} (${cat})\n${String(e.content).trim()}` };
        });
}

/**
 * Context sections in trimming order (the first is trimmed first): chat, lorebooks, lorebook
 * drafts, cards, this draft's entries, then any extra sections (never trimmed).
 * @param {object} rawOpts
 * @param {{ draft?: object, excludeEntryIds?: string[], additional?: object[], skipBooks?: string[] }} [extra]
 */
export async function buildContextSections(rawOpts, { draft = null, excludeEntryIds = [], additional = [], skipBooks = [] } = {}) {
    const opts = normalizeContextOptions(rawOpts);
    const sections = await C().contextSections(opts, { related: false, skipBooks });
    const at = (key) => sections.findIndex((s) => s.key === key);

    if (opts.extraDrafts.length) {
        const items = [];
        for (const id of opts.extraDrafts) {
            if (draft && id === draft.id) continue;
            const other = await loadDraft(id);
            if (other?.kind === 'lorebook') items.push(...draftEntryItems(other));
        }
        if (items.length) {
            const cards = at('cards');
            sections.splice(cards === -1 ? sections.length : cards, 0, { key: 'extraDrafts', label: 'Lorebook drafts', items, trimFrom: 'end' });
        }
    }
    if (opts.draftEntries && draft?.kind === 'lorebook') {
        const items = draftEntryItems(draft, { excludeEntryIds });
        if (items.length) sections.push({ key: 'draft', label: 'Entries already in this lorebook draft (stay consistent with them)', items, trimFrom: 'none' });
    }
    for (const add of additional) {
        if (add?.items?.length) sections.push({ key: add.key || 'additional', label: add.label, items: add.items, trimFrom: 'none' });
    }
    return sections;
}

/** A note on what was trimmed. */
export const describeTrimmed = (trimmed) => C().describeTrimmed(trimmed, { extraDrafts: 'draft entries', lore: 'lore entries' });

/** Lorebook drafts that can be offered as extra context. */
export function otherLorebookDrafts(excludeId = null) {
    return listDrafts('lorebook').filter((d) => d.id !== excludeId);
}
