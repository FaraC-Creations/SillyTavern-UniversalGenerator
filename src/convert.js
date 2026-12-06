/**
 * After SillyTavern's "Convert to group" (chat options menu), deletes the old
 * solo chat once the new group chat is confirmed to hold every message, so the
 * story isn't left in two places. If anything doesn't match, nothing is deleted.
 */
import { ctx, script } from '../st.js';
import { getSettings } from './storage.js';
import { toast, LOG } from './util.js';

const MAX_WAIT_MS = 10 * 60 * 1000;
let pending = null;
let installed = false;

const messagesOf = (data) => (Array.isArray(data) ? data.filter(m => m && typeof m === 'object' && typeof m.mes === 'string') : []);

async function postJson(url, body) {
    const response = await fetch(url, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), cache: 'no-cache' });
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return await response.json();
}

/** Remembers the solo chat when "Convert to group" is clicked. */
function onClick(event) {
    if (!event.target?.closest?.('#option_convert_to_group')) return;
    if (getSettings().deleteAfterConvert === false) return;
    const c = ctx();
    if (c.groupId || c.characterId === undefined || c.characterId === null) return;
    const character = c.characters[c.characterId];
    if (!character?.chat) return;
    pending = {
        avatar: character.avatar,
        name: character.name,
        chatName: character.chat,
        count: c.chat.length,
        knownGroups: new Set((c.groups || []).map(g => g.id)),
        at: Date.now(),
    };
}

async function onChatChanged() {
    const p = pending;
    if (!p) return;
    if (Date.now() - p.at > MAX_WAIT_MS) { pending = null; return; }
    const c = ctx();
    if (!c.groupId) return; // conversion cancelled, or not finished yet
    const group = (c.groups || []).find(g => String(g.id) === String(c.groupId));
    // Only the group made by this conversion: new, with exactly this one character.
    if (!group || p.knownGroups.has(group.id) || group.members?.length !== 1 || group.members[0] !== p.avatar) return;
    pending = null;
    try {
        const [groupData, soloData] = await Promise.all([
            postJson('/api/chats/group/get', { id: group.chat_id }),
            postJson('/api/chats/get', { ch_name: p.name, file_name: p.chatName, avatar_url: p.avatar }),
        ]);
        const groupMessages = messagesOf(groupData);
        const soloMessages = messagesOf(soloData);
        const copied = groupMessages.length === soloMessages.length
            && groupMessages.length >= p.count
            && soloMessages.every((m, i) => m.mes === groupMessages[i].mes && !!m.is_user === !!groupMessages[i].is_user);
        if (!copied) {
            console.warn(LOG, 'Group chat does not match the solo chat; keeping it.', { group: groupMessages.length, solo: soloMessages.length });
            toast('warning', `The old chat "${p.chatName}" was kept: the group chat doesn't match it exactly.`);
            return;
        }
        const chid = ctx().characters.findIndex(x => x.avatar === p.avatar);
        if (chid < 0 || typeof script.deleteCharacterChatByName !== 'function') throw new Error('Chat deletion is not available.');
        await script.deleteCharacterChatByName(String(chid), p.chatName);
        toast('success', `Converted to a group chat. The old solo chat "${p.chatName}" was deleted; its messages are all in the group chat.`);
    } catch (error) {
        console.warn(LOG, 'Could not remove the solo chat after conversion', error);
        toast('warning', `The old chat "${p.chatName}" was kept: ${error.message}`);
    }
}

export function watchGroupConversion() {
    if (installed) return;
    const c = ctx();
    if (!c.eventSource || !c.eventTypes?.CHAT_CHANGED) return;
    installed = true;
    document.addEventListener('click', onClick, true);
    c.eventSource.on(c.eventTypes.CHAT_CHANGED, onChatChanged);
}
