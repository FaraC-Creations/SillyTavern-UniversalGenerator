/**
 * Portraits for characters and personas.
 *
 * - Generate: the Extension Framework's picture module provides the picture
 *   workbench and the image-prompt rules; it draws through SillyTavern's
 *   Image Generation extension (/imagine, quiet, so nothing is posted to chat).
 *   The prompt is written by UniversalGenerator's own connection, streamed.
 * - Placeholder: a drawn avatar (initials on a colour derived from the name),
 *   used whenever there is no image.
 */
import { ctx } from '../st.js';
import { normalizeLength } from './prompts.js';
import { fw } from './fw.js';
import { getSettings, saveSettings } from './storage.js';
import { generate } from './generation.js';
import { el, button, field, select } from './util.js';
import { makeRoot, showPopup, lengthPicker } from './ui.js';

function hashText(text) {
    let h = 2166136261;
    for (const ch of String(text)) {
        h ^= ch.codePointAt(0);
        h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
}

function initials(name) {
    const words = String(name || '?').trim().split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0] || '?'];
    return letters.map(w => [...w][0]?.toUpperCase() ?? '').join('') || '?';
}

/**
 * A drawn placeholder portrait (512×768 PNG data URL).
 * @param {string} name
 */
export function placeholderAvatar(name) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 768;
    const g = canvas.getContext('2d');
    const hue = hashText(name || 'x') % 360;
    const bg = g.createLinearGradient(0, 0, 512, 768);
    bg.addColorStop(0, `hsl(${hue}, 45%, 34%)`);
    bg.addColorStop(1, `hsl(${(hue + 40) % 360}, 50%, 16%)`);
    g.fillStyle = bg;
    g.fillRect(0, 0, 512, 768);
    // Silhouette: head and shoulders
    g.fillStyle = 'rgba(255, 255, 255, 0.10)';
    g.beginPath();
    g.arc(256, 300, 120, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(256, 760, 240, 260, 0, Math.PI, 0);
    g.fill();
    // Initials
    g.fillStyle = 'rgba(255, 255, 255, 0.92)';
    g.font = 'bold 132px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(initials(name), 256, 306);
    return canvas.toDataURL('image/png');
}

async function blobToDataUrl(blob) {
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

/* ------------------------------------------------------------- options -- */

/** Framing for avatars (the kit's own framings are for scenes; these are portrait crops). */
export const FRAMINGS = [
    { value: 'head', label: 'Head', prompt: 'A close-up of the head and face, filling the frame.' },
    { value: 'headshoulders', label: 'Head and shoulders', prompt: 'A head-and-shoulders portrait.' },
    { value: 'upper', label: 'Upper body', prompt: 'An upper-body portrait, from the waist up.' },
    { value: 'full', label: 'Full body', prompt: 'A full-body view, from head to feet.' },
];

const DEFAULT_PORTRAIT = { framing: 'headshoulders', format: 'natural', filter: 'none', art: 'none', length: { target: 0 } };

/** The portrait options last used (remembered between uses). */
function portraitOptions() {
    const s = getSettings();
    s.portrait = { ...DEFAULT_PORTRAIT, ...(s.portrait || {}) };
    s.portrait.length = normalizeLength(s.portrait.length ?? { target: 0 });
    return s.portrait;
}

const find = (list, value) => list.find(x => x.value === value) ?? list[0];

/** Description, prompt and picture kept per draft when the window closes without using the picture. */
const kept = new Map();
/** The user's request per draft (for example "wearing a cowboy hat"). */
const requests = new Map();

async function urlToDataUrl(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load the picture (${response.status}).`);
    return await blobToDataUrl(await response.blob());
}

/**
 * Generate-portrait window: options, then the Extension Framework's picture workbench. It writes in
 * two stages (a description from the character, then the image prompt), sent through
 * UniversalGenerator's connection; the art style is added when drawing.
 * @param {{name:string, description:string, style:string, tags:string[], isPersona:boolean, key?:string}} info
 * @returns {Promise<{kind:'image', dataUrl:string}|null>}
 */
export async function portraitDialog(info) {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    const kit = fw().picture;
    const root = makeRoot('ug-portrait');
    let outcome = null;
    let popup;
    const finish = (value) => {
        outcome = value;
        popup.complete(POPUP_RESULT.AFFIRMATIVE);
    };

    root.append(el('h3', { text: `Portrait for ${info.name || 'this character'}` }));

    {
        const opts = portraitOptions();
        const save = () => saveSettings();
        const key = info.key || `${info.isPersona ? 'persona' : 'character'}:${info.name}`;
        let workbench = null;
        const refresh = () => workbench?.refresh();

        const framingSelect = select(FRAMINGS.map(f => ({ value: f.value, label: f.label })), opts.framing, (v) => { opts.framing = v; save(); });
        const artSelect = select(kit.ART_STYLES.map(a => ({ value: a.value, label: a.label })), opts.art, (v) => { opts.art = v; save(); refresh(); });
        if (!kit.FILTERS.some(f => f.value === opts.filter)) opts.filter = 'none';
        const filterSelect = select(kit.FILTERS.map(f => ({ value: f.value, label: f.label })), opts.filter, (v) => { opts.filter = v; save(); });
        const formatHint = el('div', { class: 'stf-hint' });
        const hintFor = (v) => (v === 'tags' ? 'Suits Stable Diffusion and Pony models.' : 'Suits Flux, DALL·E and similar.');
        const words = () => Number(opts.length?.target) || '';
        const lengthBox = lengthPicker(opts.length, (v) => { opts.length = v; save(); }, {
            label: 'Length',
            unit: 'words',
            sliderMax: 500,
            step: 10,
            showWord: false,
            summary: (v) => `Description: ${kit.descriptionLengthText(v.target || '').replace(/^Length: /, '')} Prompt: ${kit.promptLengthText(opts.format, v.target || '').replace(/^Length: /, '')}`,
            anyText: () => `Any length. Description: ${kit.descriptionLengthText('').replace(/^Length: /, '')} Prompt: ${kit.promptLengthText(opts.format, '').replace(/^Length: /, '')}`,
        });
        const formatSelect = select(kit.FORMAT_CHOICES.map(f => ({ value: f.value, label: f.value === 'tags' ? 'Tags (comma-separated)' : 'Prose (natural sentences)' })), opts.format, (v) => {
            opts.format = v;
            save();
            formatHint.textContent = hintFor(v);
            lengthBox.refresh?.();
            refresh();
        });
        formatHint.textContent = hintFor(opts.format);

        const requestInput = el('textarea', {
            class: 'text_pole ug-portrait-request',
            rows: 2,
            value: requests.get(key) ?? '',
            placeholder: 'e.g. draw her wearing a cowboy hat, smiling, in the rain',
        });
        requestInput.addEventListener('input', () => requests.set(key, requestInput.value));

        /** The kit's requests, sent through UniversalGenerator's connection (streamed, with its reasoning handling and safety net). */
        const send = async (messages, { onUpdate, onReasoning, signal, responseLength } = {}) => {
            const { text, aborted } = await generate({ messages, maxTokens: responseLength, onUpdate, onReasoning, signal });
            if (aborted) {
                const error = new Error('Stopped');
                error.name = 'AbortError';
                error.partial = text;
                throw error;
            }
            return text;
        };

        let drawn = false;
        workbench = kit.createWorkbench({
            send,
            describeOptions: () => ({
                subject: `a portrait of ${info.isPersona ? 'the character the player plays' : 'a fictional character'}, described in the context`,
                context: String(info.description || '') || '(no description yet)',
                framing: find(FRAMINGS, opts.framing).prompt,
                words: words(),
                extra: [
                    requestInput.value.trim()
                        ? `The user's request for this picture (follow it; where it differs from the context, the request wins): ${requestInput.value.trim()}`
                        : '',
                    'Show only this one person.',
                    info.style ? `Genre and style of the story: ${info.style}` : '',
                    info.tags?.length ? `Tags: ${info.tags.join(', ')}` : '',
                ].filter(Boolean).join('\n'),
            }),
            convertOptions: () => ({ format: opts.format, filter: opts.filter, framing: find(FRAMINGS, opts.framing).prompt, words: words() }),
            styleOptions: () => ({ format: opts.format, style: opts.art }),
            initial: kept.get(key) ?? { prompt: '', description: '', url: null },
            onChange: (state) => kept.set(key, state),
            // A 2:3 portrait, at the pixel count of your Image Generation size; a new seed when drawing again.
            drawArgs: () => {
                const args = kit.imageArgs({ aspect: '2:3' });
                return drawn || workbench.getUrl() ? kit.withNewSeed(args) : args;
            },
            postLabel: 'Use this image',
            postIcon: 'fa-check',
            drawnMessage: () => { drawn = true; return 'Done. Use this image, or edit the prompt and draw again.'; },
            onPost: async ({ url }) => {
                const dataUrl = await urlToDataUrl(url);
                kept.delete(key);
                finish({ kind: 'image', dataUrl });
            },
            idPrefix: `ug-portrait-${Date.now()}`,
        });

        root.append(
            el('p', { class: 'stf-hint', text: 'Drawn with your SillyTavern Image Generation settings, at a 2:3 portrait size. Nothing is posted to the chat. Closing keeps the description, prompt and picture for next time.' }),
            el('div', { class: 'ug-portrait-options' }, [
                field('Framing', framingSelect).wrap,
                (() => { const f = field('Prompt type', formatSelect); f.wrap.append(formatHint); return f.wrap; })(),
                field('Filter', filterSelect, { hint: 'How the AI writes the prompt for a look. After changing it, Convert again applies it.' }).wrap,
                field('Art style', artSelect, { hint: 'Added when drawing, so you can redraw the same prompt in another style.' }).wrap,
            ]),
            lengthBox,
            field('Your request (optional)', requestInput, { hint: 'Anything you want in this picture: clothing, pose, expression, setting. Used when you press Generate or Regenerate.' }).wrap,
            workbench.element,
        );
        if (!kit.imageGenerationAvailable()) {
            workbench.setStatus('SillyTavern\'s Image Generation extension isn\'t enabled. You can still write a prompt; set up a source under Extensions → Image Generation to draw it.', 'warn');
        }
    }

    popup = new Popup(root, POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: false, wide: true, allowVerticalScrolling: true, leftAlign: true });
    await showPopup(popup, 'portrait');
    return outcome;
}
