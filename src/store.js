/**
 * Shared data that must survive SillyTavern being open on several devices: the draft list,
 * persona info, the Undo record and Start Scenario's choices.
 *
 * Kept in the Extension Framework's store (decision D20): its own file in the user's files
 * folder (universalgenerator-store-v2.json), merged record by record on every save, newest
 * change wins, deletions remembered, and another device's overwritten version kept as a backup.
 *
 * The rest of UniversalGenerator reads and changes getStore() as a plain object and calls
 * saveStore(); the changes are found by comparing with the last saved copy.
 */
import { ctx } from '../st.js';
import { EXT_NAME, LOG } from './util.js';
import { EXT, fw } from './fw.js';

export const STORE_FILE = 'universalgenerator-store-v2.json';

const COLLECTIONS = ['drafts', 'personaMeta'];
const SINGLES = ['lastFinalize', 'scenario'];

/** This device's id (the framework's). */
export let DEVICE = 'unknown';

const view = { version: 2, drafts: {}, deleted: {}, personaMeta: {}, lastFinalize: null, scenario: null };
let snapshot = JSON.parse(JSON.stringify(view));
let store = null;
let initPromise = null;
const listeners = new Set();

/** The store in memory (always available; filled from the server by initStore). */
export function getStore() {
    return view;
}

export function isStoreReady() {
    return !!store?.isReady();
}

/** Called after the store changes because another device saved something. */
export function onStoreChanged(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/** Refills the view from the framework store, keeping the same objects. */
function rebuild() {
    for (const c of COLLECTIONS) {
        const fresh = store.all(c);
        for (const id of Object.keys(view[c])) if (!(id in fresh)) delete view[c][id];
        Object.assign(view[c], fresh);
    }
    for (const k of SINGLES) view[k] = store.get('single', k) ?? null;
    const gone = store.deletedAll('drafts');
    for (const id of Object.keys(view.deleted)) if (!(id in gone)) delete view.deleted[id];
    Object.assign(view.deleted, gone);
    snapshot = JSON.parse(JSON.stringify(view));
}

/** Passes what changed in the view since the last save on to the framework store. */
function pushChanges() {
    if (!store) return;
    for (const c of COLLECTIONS) {
        const before = snapshot[c] ?? {};
        for (const [id, value] of Object.entries(view[c])) {
            if (JSON.stringify(value) !== JSON.stringify(before[id])) store.set(c, id, value);
        }
        for (const id of Object.keys(before)) if (!(id in view[c])) store.remove(c, id);
    }
    // A draft marked deleted stays deleted, even if another device still lists it.
    for (const id of Object.keys(view.deleted)) {
        if (!snapshot.deleted?.[id] && view.drafts[id]) delete view.drafts[id];
        if (!snapshot.deleted?.[id]) store.remove('drafts', id);
    }
    for (const k of SINGLES) {
        if (JSON.stringify(view[k]) === JSON.stringify(snapshot[k])) continue;
        if (view[k] === null || view[k] === undefined) store.remove('single', k);
        else store.set('single', k, view[k]);
    }
    snapshot = JSON.parse(JSON.stringify(view));
}

/** Saves soon (several changes in a row are sent together). */
export function saveStore() {
    pushChanges();
}

/** Saves now. */
export async function saveStoreNow() {
    pushChanges();
    await store?.flush();
}

/** Waits for pending writes. */
export function flushStore() {
    return saveStoreNow();
}

/** Takes in what other devices saved. Returns true if anything changed. */
export async function refreshStore() {
    if (initPromise) await initPromise.catch(() => {});
    if (!store) return false;
    pushChanges();
    const changed = await store.refresh();
    if (changed) rebuild();
    return changed;
}

/** The latest copy (after taking in other devices' changes). */
export async function fetchRemoteStore() {
    await refreshStore();
    return { drafts: { ...view.drafts } };
}

/** Opens the store (once). */
export function initStore() {
    initPromise ??= (async () => {
        DEVICE = fw().store.DEVICE.id;
        store = fw().store.openStore({ file: STORE_FILE, ext: EXT });
        await store.ready;
        // Anything changed in this tab before the store was ready.
        const early = JSON.parse(JSON.stringify(view));
        rebuild();
        for (const c of COLLECTIONS) Object.assign(view[c], early[c]);
        for (const k of SINGLES) if (early[k]) view[k] = early[k];
        pushChanges();
        store.onChanged(() => {
            rebuild();
            for (const fn of [...listeners]) { try { fn(); } catch (e) { console.warn(LOG, e); } }
        });
    })();
    return initPromise;
}
