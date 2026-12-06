/**
 * Sending requests: the Extension Framework's sender (decisions D22–D27), as UniversalGenerator.
 * The connection (current or a profile) and reasoning setting come from UniversalGenerator's
 * drawer, or the framework's defaults. Stop cancels only the request it belongs to.
 */
import { EXT, fw } from './fw.js';

export const REASONING_MODES = [
    { value: 'off', label: 'Off where possible' },
    { value: 'low', label: 'Low' },
    { value: 'chat', label: 'Same as chat' },
];

export const getChatCompletionProfiles = () => fw().generation.getChatCompletionProfiles();
export const getMaxContext = () => fw().generation.getMaxContext();
export const getUserResponseLength = () => fw().generation.getUserResponseLength();
export const stripReasoning = (text) => fw().generation.stripReasoning(text);

/**
 * @param {{ messages: {role:string, content:string}[], maxTokens: number, onUpdate?: Function, onReasoning?: Function, signal?: AbortSignal, label?: string }} p
 * @returns {Promise<{ text: string, aborted: boolean }>}
 */
export function generate({ messages, maxTokens, onUpdate, onReasoning, signal, label = '' }) {
    return fw().generation.send(messages, { ext: EXT, maxTokens, onUpdate, onReasoning, signal, label });
}
