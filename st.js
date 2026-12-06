/**
 * Single place for imports from SillyTavern core modules.
 * Namespace imports are used on purpose: a missing export only gives
 * `undefined` instead of stopping the whole extension from loading.
 * Paths are relative to /scripts/extensions/third-party/<this folder>/.
 */
import * as script from '../../../../script.js';
import * as worldInfo from '../../../world-info.js';
import * as groupChats from '../../../group-chats.js';
import * as personas from '../../../personas.js';
import * as powerUser from '../../../power-user.js';
import * as tagsModule from '../../../tags.js';
import * as rossMods from '../../../RossAscends-mods.js';
import * as popupModule from '../../../popup.js';

export { script, worldInfo, groupChats, personas, powerUser, tagsModule, rossMods, popupModule };

/** openai.js is loaded lazily so a changed export can't break loading. */
let openaiModule = null;
export async function getOpenAI() {
    if (!openaiModule) {
        try {
            openaiModule = await import('../../../openai.js');
        } catch (error) {
            console.warn('[UniversalGenerator] Could not load openai.js', error);
            openaiModule = {};
        }
    }
    return openaiModule;
}

export const ctx = () => SillyTavern.getContext();
