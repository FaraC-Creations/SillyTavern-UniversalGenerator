/**
 * The Extension Framework, once loaded (index.js loads it before anything else runs).
 * UniversalGenerator's modules call it through the wrappers in util.js, ui.js and friends.
 */
export const EXT = 'UniversalGenerator';
export const FRAMEWORK_MAJOR = 2;

let framework = null;

export function setFramework(fw) {
    framework = fw;
}

/** The framework. Throws if used before index.js loaded it (a bug, not a user problem). */
export function fw() {
    if (!framework) throw new Error('UniversalGenerator: the Extension Framework is not loaded yet.');
    return framework;
}

/**
 * The framework's reasoning box: hidden until the model reasons, starts collapsed.
 * @param {{ label?: string, className?: string }} [o]
 */
export const reasoningBox = (o) => fw().dom.reasoningBox(o);

/** Status text for a continue of unfinished reasoning. */
export const continueText = (r) => fw().generation.continueText(r);

/**
 * The framework's Answer now button: shown only while the AI is thinking.
 * @param {{ className?: string, iconOnly?: boolean }} [o]
 */
export const answerNowButton = (o) => fw().dom.answerNowButton(o);
