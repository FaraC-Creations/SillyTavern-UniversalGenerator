/**
 * Undo for the last "finalize" action of any generator: a created lorebook,
 * a created or extended character, or a started scenario.
 */
import { ctx, worldInfo, script, groupChats, personas, powerUser } from '../st.js';
import { loadDraft, saveDraftNow, purgeTrash, restoreDraft, setResumeDraft } from './storage.js';
import { toast, errorMessage, LOG } from './util.js';
import { getStore, saveStoreNow, refreshStore } from './store.js';

/** The last create/save that can be undone (kept in the shared store, so any device can undo it). */
const lastRecord = () => { const r = getStore().lastFinalize; return r && !r.cleared ? r : null; };
import { confirm } from './ui.js';

export async function recordFinalize(record) {
    // Drafts trashed by an earlier create/save can no longer be undone: delete them now.
    await purgeTrash(record.draftId ?? null);
    getStore().lastFinalize = { ...record, at: Date.now() };
    await saveStoreNow();
    document.dispatchEvent(new CustomEvent('ug-finalize-changed'));
}

/** Brings back the draft of an undone action, if it was trashed. */
async function bringBackDraft(draftId) {
    if (!draftId) return;
    restoreDraft(draftId);
    const draft = await loadDraft(draftId);
    if (draft) {
        draft.finalized = null;
        await saveDraftNow(draft);
        setResumeDraft(draft.kind, draft.id);
    }
}

export function describeLastFinalize() {
    const r = lastRecord();
    if (!r) return '';
    switch (r.kind) {
        case 'lorebook': return r.previousData ? `overwrite of lorebook "${r.name}"` : `creation of lorebook "${r.name}"`;
        case 'lorebook-add': return `${r.addedUids?.length ?? 0} entries added to lorebook "${r.name}"`;
        case 'character': return `creation of character "${r.name}"`;
        case 'character-extend': return `changes to character "${r.name}"`;
        case 'persona': return `creation of persona "${r.name}"`;
        case 'persona-extend': return `changes to persona "${r.name}"`;
        case 'scenario': return `scenario chat started with ${r.label}`;
        default: return '';
    }
}

async function undoLorebook(r) {
    if (r.activatedGlobal) {
        const { setGlobalLorebook } = await import('./lorebook.js');
        setGlobalLorebook(r.name, false);
    }
    if (r.boundChatId) {
        const c = ctx();
        const key = worldInfo.METADATA_KEY ?? 'world_info';
        if (c.getCurrentChatId?.() === r.boundChatId && c.chatMetadata?.[key] === r.name) {
            delete c.chatMetadata[key];
            await c.saveMetadata();
            $('.chat_lorebook_button').removeClass('world_set');
        }
    }
    if (r.previousData) {
        await worldInfo.saveWorldInfo(r.name, r.previousData, true);
    } else {
        await worldInfo.deleteWorldInfo(r.name);
    }
    await worldInfo.updateWorldInfoList();
    await bringBackDraft(r.draftId);
}

async function undoLorebookAdd(r) {
    const data = await worldInfo.loadWorldInfo(r.name);
    if (!data?.entries) throw new Error('The lorebook no longer exists.');
    for (const uidValue of r.addedUids ?? []) delete data.entries[uidValue];
    await worldInfo.saveWorldInfo(r.name, data, true);
    ctx().reloadWorldInfoEditor?.(r.name, false);
    await bringBackDraft(r.draftId);
}

async function undoCharacter(r) {
    const c = ctx();
    const chid = c.characters.findIndex(x => x.avatar === r.avatar);
    if (chid === -1) throw new Error('The character no longer exists.');
    if (typeof script.deleteCharacter === 'function') {
        await script.deleteCharacter(c.characters[chid].avatar, { deleteChats: true });
    } else {
        const response = await fetch('/api/characters/delete', {
            method: 'POST',
            headers: c.getRequestHeaders(),
            body: JSON.stringify({ avatar_url: r.avatar, delete_chats: true }),
        });
        if (!response.ok) throw new Error('Delete request failed.');
        await c.getCharacters();
    }
    await bringBackDraft(r.draftId);
}

async function undoCharacterExtend(r) {
    const c = ctx();
    const body = {
        avatar: r.avatar,
        description: r.previous.description,
        mes_example: r.previous.mes_example,
        data: { description: r.previous.description, mes_example: r.previous.mes_example },
    };
    const response = await fetch('/api/characters/merge-attributes', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('Could not restore the character.');
    await c.getOneCharacter?.(r.avatar);
    await restoreImage('character', r);
    const chid = c.characters.findIndex(x => x.avatar === r.avatar);
    if (String(c.characterId) === String(chid)) {
        $('#description_textarea').val(r.previous.description);
        $('#mes_example_textarea').val(r.previous.mes_example);
    }
    await bringBackDraft(r.draftId);
}

async function undoPersona(r) {
    const c = ctx();
    const pu = powerUser.power_user ?? c.powerUserSettings;
    if (personas.user_avatar === r.avatar && typeof personas.setUserAvatar === 'function') {
        const fallback = pu.default_persona && pu.default_persona !== r.avatar
            ? pu.default_persona
            : Object.keys(pu.personas || {}).find(a => a !== r.avatar);
        if (fallback) await personas.setUserAvatar(fallback, { toastPersonaNameChange: false });
    }
    const response = await fetch('/api/avatars/delete', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify({ avatar: r.avatar }),
    });
    if (!response.ok) throw new Error('Could not delete the persona image.');
    delete pu.personas[r.avatar];
    delete pu.persona_descriptions[r.avatar];
    c.saveSettingsDebounced();
    await personas.getUserAvatars?.(true);
    await bringBackDraft(r.draftId);
}

async function undoPersonaExtend(r) {
    const c = ctx();
    const pu = powerUser.power_user ?? c.powerUserSettings;
    const descriptor = pu.persona_descriptions?.[r.avatar];
    if (descriptor) descriptor.description = r.previous.description;
    if (personas.user_avatar === r.avatar) {
        pu.persona_description = r.previous.description;
        personas.setPersonaDescription?.();
    }
    c.saveSettingsDebounced();
    await restoreImage('persona', r);
    await bringBackDraft(r.draftId);
}

/** Puts back the image an "add sections" save replaced. */
async function restoreImage(kind, r) {
    if (!r.imageReplaced) return;
    if (!r.avatarBackup) {
        toast('warning', 'The old image could not be backed up, so it was not restored.');
        return;
    }
    const { loadBackup, replaceImage } = await import('./avatar.js');
    await replaceImage(kind, r.avatar, await loadBackup(r.avatarBackup));
}

async function undoScenario(r) {
    const c = ctx();
    if (r.groupId) {
        const deleteGroup = groupChats.deleteGroup;
        if (typeof deleteGroup !== 'function') throw new Error('Group deletion is not available.');
        await deleteGroup(r.groupId);
    } else if (r.avatar && r.chatFile) {
        const chid = c.characters.findIndex(x => x.avatar === r.avatar);
        if (chid === -1) throw new Error('The character no longer exists.');
        if (c.getCurrentChatId?.() === r.chatFile && typeof script.closeCurrentChat === 'function') {
            await script.closeCurrentChat();
        }
        await script.deleteCharacterChatByName(String(chid), r.chatFile);
    }
    if (r.combinedBook) {
        await worldInfo.deleteWorldInfo(r.combinedBook);
        await worldInfo.updateWorldInfoList();
    }
}

export async function undoLastFinalize({ skipConfirm = false } = {}) {
    await refreshStore();
    const r = lastRecord();
    if (!r) {
        toast('info', 'There is nothing to undo.');
        return false;
    }
    const description = describeLastFinalize();
    if (!skipConfirm) {
        const extra = {
            scenario: ' The new chat (and group, if one was created) will be deleted.',
            character: ' The character and its chats will be deleted, and its draft brought back.',
            persona: ' The persona will be deleted, and its draft brought back.',
            lorebook: ' Its draft will be brought back.',
            'lorebook-add': ' Only the added entries are removed, and the draft is brought back.',
        }[r.kind] ?? '';
        if (!(await confirm('Undo?', `Undo the ${description}?${extra}`, { okButton: 'Undo', cancelButton: 'Cancel' }))) return false;
    }
    try {
        switch (r.kind) {
            case 'lorebook': await undoLorebook(r); break;
            case 'lorebook-add': await undoLorebookAdd(r); break;
            case 'character': await undoCharacter(r); break;
            case 'character-extend': await undoCharacterExtend(r); break;
            case 'persona': await undoPersona(r); break;
            case 'persona-extend': await undoPersonaExtend(r); break;
            case 'scenario': await undoScenario(r); break;
            default: throw new Error('Unknown action.');
        }
        getStore().lastFinalize = { cleared: true, at: Date.now() };
        await saveStoreNow();
        document.dispatchEvent(new CustomEvent('ug-finalize-changed'));
        toast('success', `Undone: ${description}.`);
        return true;
    } catch (error) {
        console.error(LOG, 'Undo failed', error);
        toast('error', `Undo failed: ${errorMessage(error)}`);
        return false;
    }
}
