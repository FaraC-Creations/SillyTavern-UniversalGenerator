/**
 * Helpers shared by all generators. The DOM, text and file helpers come from the Extension
 * Framework; these are thin wrappers under the names UniversalGenerator has always used.
 */

export const EXT_NAME = 'UniversalGenerator';
export const LOG = '[UniversalGenerator]';

import { EXT, fw } from './fw.js';

// The framework's helpers (decision D16), under the names UniversalGenerator has always used.
export const el = (...a) => fw().dom.el(...a);
export const button = (...a) => fw().dom.button(...a);
export const field = (...a) => fw().dom.field(...a);
export const textInput = (...a) => fw().dom.textInput(...a);
export const textArea = (...a) => fw().dom.textArea(...a);
export const checkbox = (...a) => fw().dom.checkbox(...a);
export const select = (...a) => fw().dom.select(...a);
export const section = (...a) => fw().dom.section(...a);
export const liveRegion = (...a) => fw().dom.liveRegion(...a);
export const domId = (prefix = 'ug') => fw().util.domId(prefix);
export const uid = () => fw().util.uid();
export const clamp = (...a) => fw().util.clamp(...a);
export const countWords = (...a) => fw().util.countWords(...a);
export const formatNumber = (...a) => fw().util.formatNumber(...a);
export const sleep = (...a) => fw().util.sleep(...a);
export const escapeHtml = (...a) => fw().util.escapeHtml(...a);
export const splitList = (...a) => fw().util.splitList(...a);
export const toBase64 = (...a) => fw().util.toBase64(...a);
export const readFileAsDataUrl = (...a) => fw().util.readFileAsDataUrl(...a);
export const readFileAsText = (...a) => fw().util.readFileAsText(...a);
export const dataUrlToBlob = (...a) => fw().util.dataUrlToBlob(...a);
export const downloadText = (...a) => fw().files.downloadText(...a);
export const estimateTokens = (...a) => fw().tokens.estimateTokens(...a);
export const countTokens = (...a) => fw().tokens.countTokens(...a);

/** Calls fn once calls stop for `ms` (created lazily, so it can be used at module level). */
export function debounce(fn, ms) {
    let inner = null;
    const get = () => (inner ??= fw().util.debounce(fn, ms));
    const wrapped = (...args) => get()(...args);
    wrapped.flush = (...args) => get().flush(...args);
    wrapped.cancel = () => inner?.cancel();
    wrapped.pending = () => !!inner?.pending();
    return wrapped;
}

/** A toast titled UniversalGenerator (or the given title), with the framework's durations. */
export function toast(type, message, title = null) {
    fw().toast.toast(EXT, type, message, { title: title && title !== EXT ? title : null });
}

/** A plain-language error message (refusal, context too long, no connection…). */
export function errorMessage(error) {
    return fw().errors.explainError(error);
}
