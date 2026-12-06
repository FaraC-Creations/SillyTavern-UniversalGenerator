/**
 * Replacing the image of an existing character or persona, with a backup
 * so Undo can put the old image back.
 */
import { ctx, personas } from '../st.js';
import { LOG } from './util.js';

const BACKUP_FILE = 'universalgenerator-avatar-backup.png';

/** Full-size image URL of a character or persona. */
export function fullImageUrl(kind, avatar) {
    return kind === 'persona'
        ? `/User Avatars/${encodeURIComponent(avatar)}`
        : `/characters/${encodeURIComponent(avatar)}`;
}

/** Thumbnail URL used for previews. */
export function thumbUrl(kind, avatar) {
    const c = ctx();
    return c.getThumbnailUrl?.(kind === 'persona' ? 'persona' : 'avatar', avatar) ?? fullImageUrl(kind, avatar);
}

async function blobToBase64(blob) {
    const buffer = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
    return btoa(binary);
}

/**
 * Saves the current image as a user file, so it can be restored.
 * @returns {Promise<string|null>} The backup's path, or null if it couldn't be saved.
 */
export async function backupImage(kind, avatar) {
    try {
        const response = await fetch(fullImageUrl(kind, avatar), { cache: 'no-cache' });
        if (!response.ok) return null;
        const data = await blobToBase64(await response.blob());
        const upload = await fetch('/api/files/upload', {
            method: 'POST',
            headers: ctx().getRequestHeaders(),
            body: JSON.stringify({ name: BACKUP_FILE, data }),
        });
        if (!upload.ok) return null;
        return (await upload.json()).path ?? `/user/files/${BACKUP_FILE}`;
    } catch (error) {
        console.warn(LOG, 'Could not back up the current image', error);
        return null;
    }
}

/** Loads a backup made by backupImage. */
export async function loadBackup(path) {
    const response = await fetch(path.startsWith('/') ? path : `/${path}`, { cache: 'no-cache' });
    if (!response.ok) throw new Error('The backup of the old image is gone.');
    return await response.blob();
}

/** Makes cached copies of the image reload everywhere on the page. */
async function refreshImages(kind, avatar) {
    const urls = [fullImageUrl(kind, avatar), thumbUrl(kind, avatar)];
    await Promise.all(urls.map(u => fetch(u, { cache: 'reload' }).catch(() => null)));
    const stamp = Date.now();
    for (const img of document.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (!src.includes(encodeURIComponent(avatar)) && !src.includes(avatar)) continue;
        if (src.startsWith('data:')) continue;
        img.setAttribute('src', `${src.replace(/([?&])t=\d+&?/, '$1').replace(/[?&]$/, '')}${src.includes('?') ? '&' : '?'}t=${stamp}`);
    }
}

/**
 * Replaces the image of an existing character or persona.
 * @param {'character'|'persona'} kind
 * @param {string} avatar File name of the character or persona
 * @param {Blob} blob The new image
 */
export async function replaceImage(kind, avatar, blob) {
    const c = ctx();
    const formData = new FormData();
    formData.append('avatar', new File([blob], 'avatar.png', { type: blob.type || 'image/png' }));
    let response;
    if (kind === 'persona') {
        formData.append('overwrite_name', avatar);
        response = await fetch('/api/avatars/upload', {
            method: 'POST',
            headers: c.getRequestHeaders({ omitContentType: true }),
            body: formData,
            cache: 'no-cache',
        });
    } else {
        formData.append('avatar_url', avatar);
        response = await fetch('/api/characters/edit-avatar', {
            method: 'POST',
            headers: c.getRequestHeaders({ omitContentType: true }),
            body: formData,
            cache: 'no-cache',
        });
    }
    if (!response.ok) throw new Error(`Image upload failed (${response.status}).`);
    await refreshImages(kind, avatar);
    if (kind === 'persona') await personas.getUserAvatars?.(true, avatar);
    else await c.getOneCharacter?.(avatar);
}
