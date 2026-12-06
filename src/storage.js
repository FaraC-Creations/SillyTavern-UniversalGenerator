/**
 * Settings and draft persistence.
 *
 * Small preferences live in extension_settings (settings.json). Each draft is
 * saved as its own JSON file in the user's files folder (data/<user>/user/files/).
 * The list of drafts is kept in the shared store (store.js), which is merged
 * rather than overwritten, so SillyTavern open on two devices can't wipe it.
 * If the files API fails, the draft is kept inline in the list instead.
 */
import { ctx } from '../st.js';
import { EXT_NAME, LOG, uid, toBase64, debounce, toast, errorMessage } from './util.js';
import { getStore, saveStore, saveStoreNow, refreshStore, fetchRemoteStore, DEVICE } from './store.js';

/** The draft list (shared store). */
const drafts = () => getStore().drafts;

/** Marks a list entry as changed by this device, so merges keep the newest. */
function touch(meta) {
    meta.changed = Date.now();
    meta.device = DEVICE;
    if (!getStore().deleted[meta.id]) drafts()[meta.id] = meta; // the store may have been replaced by a merge meanwhile
    saveStore();
}

/** Draft-file version this device last read or wrote, to notice edits made elsewhere. */
const known = new Map();

// Interface size, connection, reasoning and window places are kept by the Extension Framework
// now (moved over once by index.js).
const DEFAULTS = Object.freeze({
    templates: {},
    sizeTokens: [350, 700, 1200, 2200, 4500],
    contextMargin: '', // '' = automatic (the framework's: 3 % of Max context, at least 200)
    charSectionHeaders: true,
    speechStyle: 'narrative',
    deleteAfterConvert: true,
    active: { lorebook: null, character: null },
});

export function getSettings() {
    const { extensionSettings } = ctx();
    extensionSettings[EXT_NAME] ??= {};
    const s = extensionSettings[EXT_NAME];
    for (const [key, value] of Object.entries(DEFAULTS)) {
        if (!(key in s)) s[key] = structuredClone(value);
    }
    if (!Array.isArray(s.sizeTokens) || s.sizeTokens.length !== 5) s.sizeTokens = [...DEFAULTS.sizeTokens];
    s.active ??= { lorebook: null, character: null };
    return s;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

/** In-memory cache of loaded drafts. */
const cache = new Map();
const savers = new Map();

function fileNameFor(id) {
    return `universalgenerator-draft-${String(id).replace(/[^a-zA-Z0-9_-]/g, '')}.json`;
}

export function listDrafts(kind) {
    return Object.values(drafts())
        .filter(d => d && d.kind === kind && !d.trashed)
        .sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

/**
 * @param {'lorebook'|'character'} kind
 * @param {object} init Initial draft fields
 */
/**
 * Creates a draft in memory. It is only written to disk once it has content
 * (see isDraftEmpty), so opening a generator and closing it again leaves nothing behind.
 */
export function createDraft(kind, init = {}) {
    const id = uid();
    const draft = { id, kind, version: 1, created: Date.now(), updated: Date.now(), ...init };
    draft.seed = seedOf(draft);
    cache.set(id, draft);
    return draft;
}

function seedOf(draft) {
    return JSON.stringify({ name: draft.name || '', tags: draft.tags || [], style: draft.style || '', concept: draft.concept || '' });
}

/** True when the draft has nothing worth keeping: no generated items and no changes to its starting fields. */
export function isDraftEmpty(draft) {
    if (!draft) return true;
    if (draft.entries?.length || draft.components?.length) return false;
    if (draft.avatarDataUrl) return false;
    if (draft.customPrompts && Object.keys(draft.customPrompts).length) return false;
    return seedOf(draft) === (draft.seed ?? seedOf({}));
}

/** True when the draft has been written to disk (has an index entry). */
export function isDraftSaved(id) {
    return !!drafts()[id];
}

/** The draft the user last had open for this generator, if it still exists. */
export async function loadActiveDraft(kind) {
    const s = getSettings();
    const id = s.active?.[kind];
    if (!id) return null;
    const meta = drafts()[id];
    if (meta) return meta.trashed ? null : await loadDraft(id);
    return cache.get(id) ?? null; // unsaved draft from this session
}

export async function loadDraft(id) {
    if (!id) return null;
    const meta = drafts()[id];
    const cached = cache.get(id);
    // Use the copy in memory unless another device has saved a newer one (and nothing is waiting to save here).
    if (cached && !(meta && (meta.updated || 0) > (cached.updated || 0) && meta.device !== DEVICE && !savers.get(id)?.pending?.())) return cached;
    if (!meta) return cached ?? null;
    let data = null;
    if (meta.inline) {
        data = structuredClone(meta.inline);
    } else if (meta.path) {
        try {
            const url = '/' + String(meta.path).replace(/^\/+/, '').replace(/\\/g, '/');
            const response = await fetch(url, { cache: 'no-cache' });
            if (response.ok) data = await response.json();
            else console.warn(LOG, 'Draft file could not be read', meta.path, response.status);
        } catch (error) {
            console.warn(LOG, 'Draft file could not be read', error);
        }
    }
    if (!data) return cached ?? null;
    data.id = id;
    known.set(id, data.updated || 0);
    cache.set(id, data);
    return data;
}

/**
 * Before overwriting a draft file: if another device saved a newer version since
 * this device last read it, keep that version as a separate draft, so neither is lost.
 */
async function keepOtherDevicesVersion(draft) {
    const base = known.get(draft.id);
    if (base === undefined) return;
    let remote;
    try { remote = await fetchRemoteStore(); } catch { return; }
    const rm = remote?.drafts?.[draft.id];
    if (!rm || rm.device === DEVICE || (rm.updated || 0) <= base) return;
    let theirs = null;
    try {
        if (rm.inline) theirs = structuredClone(rm.inline);
        else if (rm.path) {
            const response = await fetch('/' + String(rm.path).replace(/^\/+/, ''), { cache: 'no-store' });
            if (response.ok) theirs = await response.json();
        }
    } catch { /* nothing to keep */ }
    if (!theirs) return;
    const { id: _theirId, seed: _seed, ...fields } = theirs;
    void _theirId; void _seed;
    const copy = createDraft(theirs.kind || draft.kind, fields);
    copy.name = `${theirs.name || 'Draft'} (from another device)`;
    copy.seed = '{}';
    delete copy.finalized;
    await writeDraftFile(copy);
    known.set(draft.id, rm.updated || 0);
    toast('warning', `"${theirs.name || 'This draft'}" was also changed on another device. That version was kept as "${copy.name}".`);
}

async function writeDraftFile(draft) {
    let meta = drafts()[draft.id];
    if (!meta) {
        if (!cache.has(draft.id) || isDraftEmpty(draft)) return; // deleted meanwhile, or nothing worth saving yet
        meta = { id: draft.id, kind: draft.kind, name: draft.name || '', target: null, updated: draft.updated, path: null, inline: null };
        drafts()[draft.id] = meta;
    } else {
        await keepOtherDevicesVersion(draft);
        meta = drafts()[draft.id] ?? meta;
        drafts()[draft.id] = meta;
    }
    meta.name = draft.name || '';
    meta.target = draft.targetAvatar || draft.targetBook || null;
    meta.updated = draft.updated;
    const body = JSON.stringify(draft);
    try {
        const response = await fetch('/api/files/upload', {
            method: 'POST',
            headers: ctx().getRequestHeaders(),
            body: JSON.stringify({ name: fileNameFor(draft.id), data: toBase64(body) }),
        });
        if (!response.ok) throw new Error(`Upload failed: ${response.status} ${await response.text()}`);
        const result = await response.json();
        meta.path = result.path;
        meta.inline = null;
    } catch (error) {
        console.warn(LOG, 'Saving draft file failed; keeping it in settings instead.', error);
        meta.inline = JSON.parse(body);
    }
    known.set(draft.id, draft.updated || 0);
    touch(meta);
}

export function saveDraftNow(draft) {
    draft.updated = Date.now();
    cache.set(draft.id, draft);
    savers.get(draft.id)?.cancel();
    return writeDraftFile(draft);
}

/** Debounced save, so typing doesn't upload on every keystroke. */
export function saveDraft(draft) {
    draft.updated = Date.now();
    cache.set(draft.id, draft);
    let saver = savers.get(draft.id);
    if (!saver) {
        saver = debounce((d) => writeDraftFile(d), 900);
        savers.set(draft.id, saver);
    }
    saver(draft);
}

/** Saves now (e.g. when a window closes). A saved draft that is now empty is deleted. */
export async function flushDraft(draft) {
    if (!draft) return;
    const saver = savers.get(draft.id);
    if (saver) saver.cancel();
    const meta = drafts()[draft.id];
    if (isDraftEmpty(draft)) {
        if (meta && !meta.trashed) await deleteDraft(draft.id);
        return;
    }
    await writeDraftFile(draft);
}

export async function deleteDraft(id) {
    const s = getSettings();
    const meta = drafts()[id];
    savers.get(id)?.cancel();
    cache.delete(id);
    delete drafts()[id];
    getStore().deleted[id] = Date.now();
    saveStore();
    for (const kind of Object.keys(s.active)) {
        if (s.active[kind] === id) s.active[kind] = null;
    }
    saveSettings();
    if (meta?.path) {
        try {
            await fetch('/api/files/delete', {
                method: 'POST',
                headers: ctx().getRequestHeaders(),
                body: JSON.stringify({ path: meta.path }),
            });
        } catch (error) {
            console.warn(LOG, 'Could not delete draft file', error);
        }
    }
}

/**
 * Hides a draft after it was turned into a final product. It stays restorable
 * (by undo) until the next create/save, when purgeTrash() deletes it.
 */
export function trashDraft(id) {
    const s = getSettings();
    const meta = drafts()[id];
    if (!meta) return;
    meta.trashed = true;
    touch(meta);
    for (const kind of Object.keys(s.active)) {
        if (s.active[kind] === id) s.active[kind] = null;
    }
    saveSettings();
}

export function restoreDraft(id) {
    const s = getSettings();
    const meta = drafts()[id];
    if (!meta) return false;
    delete meta.trashed;
    touch(meta);
    s.active[meta.kind] = id;
    saveSettings();
    return true;
}

/** Permanently deletes trashed drafts, except the one given. */
export async function purgeTrash(exceptId = null) {
    const ids = Object.values(drafts()).filter(d => d?.trashed && d.id !== exceptId).map(d => d.id);
    for (const id of ids) await deleteDraft(id);
}

/** Imports a draft object from an exported JSON file. */
export function importDraftObject(obj, expectedKind) {
    if (!obj || typeof obj !== 'object' || obj.kind !== expectedKind) {
        toast('error', `That file is not a ${expectedKind} draft exported from UniversalGenerator.`);
        return null;
    }
    const copy = structuredClone(obj);
    delete copy.id;
    delete copy.seed;
    copy.name = (copy.name || 'Imported draft');
    try {
        const draft = createDraft(expectedKind, copy);
        draft.seed = JSON.stringify({}); // an imported draft is always worth saving
        saveDraftNow(draft);
        return draft;
    } catch (error) {
        toast('error', errorMessage(error));
        return null;
    }
}

export function setActiveDraft(kind, id) {
    const s = getSettings();
    s.active[kind] = id;
    saveSettings();
}

export function getActiveDraftId(kind) {
    return getSettings().active?.[kind] ?? null;
}

/** Makes a name safe as a file name, the same way the server does. */
export async function sanitizeFileName(name) {
    const fallback = String(name ?? '').replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim();
    try {
        const response = await fetch('/api/files/sanitize-filename', {
            method: 'POST',
            headers: ctx().getRequestHeaders(),
            body: JSON.stringify({ fileName: String(name ?? '') }),
        });
        if (!response.ok) return fallback;
        const data = await response.json();
        return String(data.fileName || fallback).trim();
    } catch {
        return fallback;
    }
}

/* After Undo, the restored draft opens the next time its generator opens (once). */
export function setResumeDraft(kind, id) {
    const s = getSettings();
    s.resumeDraft = { kind, id };
    saveSettings();
}

/** The draft to resume for this kind (and forget it), or null. Trashed drafts don't count. */
export function takeResumeDraft(kind) {
    const s = getSettings();
    const r = s.resumeDraft;
    if (!r || r.kind !== kind) return null;
    delete s.resumeDraft;
    saveSettings();
    return drafts()[r.id] && !drafts()[r.id].trashed ? r.id : null;
}

/** Picks up drafts saved on other devices (call before showing draft lists). */
export async function refreshDrafts() {
    await refreshStore();
}

export { saveStoreNow };
