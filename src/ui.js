/**
 * UniversalGenerator's windows. The generic ones (generator window, dialogs, context panel,
 * generate/review dialog, prompt editor) come from the Extension Framework; what is specific to
 * UniversalGenerator (the length picker, the edit window with its regenerate panel, in-place
 * editors and the draft toolbar) is here.
 *
 * All windows are SillyTavern Popups (a native <dialog>): focus trapping, Escape to close,
 * stacking. The framework makes them movable and resizable, and sizes them from
 * UniversalGenerator's interface size.
 */
import { getSettings } from './storage.js';
import { el, button, debounce, field, select, section, domId, toast, errorMessage } from './util.js';
import { fillTemplate, getTemplate, PART_HELP, normalizeLength, lengthText, lengthWord, LENGTH_SLIDER_MAX, LENGTH_INPUT_MAX } from './prompts.js';
import { readAloudButton } from './tts.js';
import { generate } from './generation.js';
import { otherLorebookDrafts } from './context.js';
import { EXT, fw, reasoningBox, answerNowButton } from './fw.js';

const D = () => fw().dialogs;

export const SCALE_MIN = 0.5;
export const SCALE_MAX = 2;

/** A root element for a window: themed, sized by UniversalGenerator's interface size. */
export const makeRoot = (extraClass = '') => D().makeRoot(EXT, extraClass);

/** Shows a popup as a movable, resizable window. kind: remembers its place and size. */
export const showPopup = (popup, kind, options = {}) => D().showPopup(popup, { ext: EXT, kind, ...options });

export const openShell = ({ title, icon, onClose }) => D().openShell({ ext: EXT, title, icon, onClose });

export const confirm = (title, text, { okButton = 'OK', cancelButton = 'Cancel', danger = false } = {}) => D().confirm(EXT, title, text, { okButton, cancelButton, danger });

export const promptText = (title, text, defaultValue = '', { rows = 1 } = {}) => D().ask(EXT, title, text, defaultValue, { rows });

export const showInfo = (content, { wide = true, kind = 'info' } = {}) => D().info(EXT, content, { wide, kind });

export const formDialog = (title, content, buttons, options = {}) => D().form(EXT, title, content, buttons, options);

export const showPromptPreview = (messages) => D().promptPreview(EXT, messages);

export const plainPrompt = (built, store = null) => fw().templates.plainPrompt(built, store);

export const composeMessages = (template, parts) => fw().templates.composeMessages(template, parts);

export const reasoningStatus = (setText, base) => fw().generation.reasoningStatus(setText, base);

export const connectionSelect = (onChange) => fw().context.connectionSelect(EXT, onChange);

export const entityPicker = (p) => fw().context.entityPicker(p);

const PROMPT_NOTE = 'Saved in this draft, and used whenever you generate this same type in the same length range (the range comes from the larger of your minimum and maximum: < 100, 100–300, 300–500, 500–1000 or > 1000 words).';

/** Edits the full prompt for one type and size (the framework's editor, with UG's placeholder help). */
export const promptEditor = ({ built, store }) => fw().templates.promptEditor(EXT, { built, store, help: PART_HELP, note: PROMPT_NOTE });

/**
 * The "Context sent to the AI" panel (the framework's, decision D31). UniversalGenerator's
 * generators aren't about the current chat, so lorebooks start with their constant entries.
 */
export function contextPanel({ options, onChange, estimate, draftLabel = null, excludeDraftId = null, open = false, speechToggle = false, bookLabel = null, hideBooks = [] }) {
    const toggles = [];
    if (draftLabel) toggles.push({ key: 'draftEntries', label: draftLabel, default: true });
    if (bookLabel) toggles.push({ key: 'bookEntries', label: bookLabel, default: true });
    return fw().context.contextPanel({
        ext: EXT,
        options,
        onChange,
        estimate,
        related: false,
        open,
        hideBooks,
        speechToggle,
        toggles,
        extraBooks: {
            label: 'Unfinished lorebook drafts',
            key: 'extraDrafts',
            list: () => otherLorebookDrafts(excludeDraftId).map((d) => ({ id: d.id, name: `${d.name || 'Untitled draft'} (draft)` })),
        },
    });
}

/** The generate → review → confirm dialog (the framework's), with UG's guidance templates. */
export function generationDialog(options) {
    return fw().generationDialog(EXT, {
        ...options,
        promptHelp: PART_HELP,
        promptNote: PROMPT_NOTE,
        guidance: { regenerate: getTemplate('guidance.regenerate'), revise: getTemplate('guidance.revise') },
    });
}

/* ------------------------------------------------------------ size picker -- */

/**
 * Target word count: a slider (0–1000) and a number box. 0 means any length.
 * The summary line shows what the AI is asked for.
 * @param {{target:number}} value
 * @param {(v:{target:number})=>void} onChange
 */
export function lengthPicker(value, onChange, { label = 'Length', unit = 'words', sliderMax = LENGTH_SLIDER_MAX, step = 10, anyText = null, showWord = true, summary: summaryText = null } = {}) {
    const state = normalizeLength(value);
    const id = domId('uglen');
    const group = el('fieldset', { class: 'ug-length' });
    group.append(el('legend', { class: 'ug-size-label', text: label }));
    const summary = el('div', { class: 'stf-hint ug-length-summary', attrs: { 'aria-live': 'polite' } });
    const unitName = typeof unit === 'function' ? unit : () => unit;
    const updateSummary = () => {
        const word = lengthWord(state);
        if (!state.target) summary.textContent = anyText ? anyText() : 'Any length: no word target is given.';
        else summary.textContent = summaryText ? summaryText({ ...state }) : `Asks for ${lengthText(state, unitName())}${showWord ? ` (${word} wording)` : ''}.`;
        targetLabel.textContent = `Target ${unitName()}`;
    };
    const targetLabel = el('label', { for: id, class: 'ug-length-label' });
    const slider = el('input', { type: 'range', class: 'stf-range', min: 0, max: sliderMax, step, value: String(Math.min(state.target, sliderMax)), attrs: { 'aria-label': 'Target (slider)' } });
    const number = el('input', { type: 'number', id, class: 'text_pole ug-length-number', min: 0, max: LENGTH_INPUT_MAX, step, value: String(state.target), attrs: { inputmode: 'numeric' } });
    const anyButton = el('button', { type: 'button', class: 'menu_button ug-length-any', text: 'Any length', attrs: { 'aria-pressed': String(!state.target) } });
    const commit = (v) => {
        const n = Math.max(0, Math.min(LENGTH_INPUT_MAX, Math.round(Number(v) || 0)));
        state.target = n;
        anyButton.setAttribute('aria-pressed', String(!n));
        updateSummary();
        onChange({ ...state });
        return n;
    };
    slider.addEventListener('input', () => { number.value = String(commit(slider.value)); });
    number.addEventListener('input', () => {
        if (number.value === '') return;
        slider.value = String(Math.min(commit(number.value), sliderMax));
    });
    number.addEventListener('change', () => { number.value = String(commit(number.value)); slider.value = String(Math.min(state.target, sliderMax)); });
    anyButton.addEventListener('click', () => { number.value = String(commit(0)); slider.value = '0'; });
    group.append(
        el('div', { class: 'ug-length-row' }, [
            targetLabel,
            slider,
            number,
            anyButton,
        ]),
        summary,
    );
    updateSummary();
    group.refresh = updateSummary;
    return group;
}

/**
 * The "Regenerate this section" panel inside the Edit window: the section's own
 * prompt as plain text (with {{context}} filled fresh each time), a Regenerate
 * button that streams into the text box, and undo.
 * @param {{prompt:{system:string,user:string}|null, build:()=>Promise<any>, store?:any, parse:(t:string)=>any, fields?:{title?:boolean,keywords?:boolean}}} regen
 */
function regeneratePanel(regen, { contentInput, titleInput, keywordsInput, showTitle, showKeywords, onBusy, openPrompt = false }) {
    const systemInput = el('textarea', { class: 'text_pole stf-prompt-area', rows: 5, attrs: { 'aria-label': 'System prompt for this section' } });
    const userInput = el('textarea', { class: 'text_pole stf-prompt-area', rows: 12, attrs: { 'aria-label': 'Prompt for this section' } });
    const status = el('div', { class: 'stf-status ug-regen-status', attrs: { 'aria-live': 'polite' } });
    // The model's reasoning for the regenerated text: hidden until there is some, collapsed.
    const reasoning = reasoningBox();
    // Answer now: only while the AI is thinking.
    const answerBtn = answerNowButton();
    let original = null; // prompt as loaded, to tell whether it was edited
    let loaded = false;
    let controller = null;
    const history = [];

    const fill = (p) => {
        systemInput.value = p.system ?? '';
        userInput.value = p.user ?? '';
    };
    const fromTemplate = async () => plainPrompt(await regen.build(), regen.store);
    const ensureLoaded = async () => {
        if (loaded) return;
        loaded = true;
        try {
            const p = regen.prompt ?? await fromTemplate();
            fill(p);
            original = { ...p };
            if (!regen.prompt) promptNote.textContent = 'Made before prompts were kept: this prompt is rebuilt from the current template.';
        } catch (error) {
            status.textContent = `Could not build the prompt: ${errorMessage(error)}`;
        }
    };

    const promptNote = el('div', { class: 'stf-hint' });
    const regenerateButton = button('Regenerate', { icon: 'fa-rotate', title: 'Generate this section again from its prompt (see View prompt)', onClick: () => run() });
    const stopButton = button('Stop', { icon: 'fa-stop', onClick: () => controller?.abort() });
    const undoButton = button('Undo regenerate', { icon: 'fa-rotate-left', onClick: () => undo(), disabled: true });
    const previewButton = button('Preview', { icon: 'fa-eye', onClick: async () => {
        try { await showPromptPreview((await messagesNow()).messages); } catch (error) { toast('error', errorMessage(error)); }
    } });
    const resetButton = button('Reset prompt', { icon: 'fa-arrow-rotate-left', title: 'Rebuild the prompt from the current template and this section\'s request and length', onClick: async () => {
        try { fill(await fromTemplate()); status.textContent = 'Prompt rebuilt from the template.'; } catch (error) { toast('error', errorMessage(error)); }
    } });
    stopButton.hidden = true;

    const messagesNow = async () => {
        const built = await regen.build();
        const context = built.parts?.context ?? '';
        const messages = composeMessages({ system: systemInput.value, user: userInput.value }, { context });
        return { messages, maxTokens: built.maxTokens };
    };

    const undo = () => {
        const last = history.pop();
        if (!last) return;
        contentInput.value = last.content;
        if (titleInput) titleInput.value = last.title;
        if (keywordsInput) keywordsInput.value = last.keywords;
        undoButton.disabled = !history.length;
        status.textContent = 'Restored the text from before the last regenerate.';
    };

    const run = async () => {
        if (controller) return;
        await ensureLoaded();
        let prepared;
        try {
            status.textContent = 'Preparing prompt…';
            prepared = await messagesNow();
        } catch (error) {
            status.textContent = `Could not build the prompt: ${errorMessage(error)}`;
            return;
        }
        history.push({ content: contentInput.value, title: titleInput?.value ?? '', keywords: keywordsInput?.value ?? '' });
        controller = new AbortController();
        onBusy(true);
        regenerateButton.hidden = true;
        stopButton.hidden = false;
        contentInput.readOnly = true;
        status.textContent = 'Generating…';
        reasoning.clear();
        try {
            const { text, aborted } = await generate({
                messages: prepared.messages,
                maxTokens: prepared.maxTokens,
                signal: controller.signal,
                onReasoning: answerBtn.listen(reasoning.listen(reasoningStatus((t) => { status.textContent = t; }, 'Generating…'))),
                onUpdate: (partial) => {
                    const top = contentInput.scrollTop;
                    contentInput.value = regen.parse(partial).content || partial;
                    contentInput.scrollTop = top;
                },
            });
            if (!text.trim()) throw new Error(aborted ? 'Stopped before any text arrived.' : 'The API returned an empty response.');
            const r = regen.parse(text);
            contentInput.value = r.content ?? text;
            if (showTitle && titleInput && r.title) titleInput.value = r.title;
            if (showKeywords && keywordsInput && r.keywords?.length) keywordsInput.value = r.keywords.join(', ');
            status.textContent = aborted ? 'Stopped. The partial text is in the box; Undo regenerate brings back the old text.' : 'Done. Save to keep it, or Undo regenerate to go back.';
        } catch (error) {
            const last = history.pop();
            if (last) contentInput.value = last.content;
            status.textContent = `Generation failed: ${errorMessage(error)}`;
            toast('error', errorMessage(error), 'Generation failed');
        } finally {
            controller = null;
            contentInput.readOnly = false;
            regenerateButton.hidden = false;
            stopButton.hidden = true;
            answerBtn.hide();
            undoButton.disabled = !history.length;
            onBusy(false);
        }
    };

    const box = section('View prompt', el('div', {}, [
        promptNote,
        field('System prompt', systemInput).wrap,
        field('Prompt', userInput).wrap,
        el('div', { class: 'stf-button-bar' }, [previewButton, resetButton]),
    ]), { open: openPrompt, className: 'stf-subsection ug-regen' });
    box.details.addEventListener('toggle', () => { if (box.details.open) ensureLoaded(); });
    if (openPrompt) ensureLoaded();

    return {
        element: box.details,
        buttons: [regenerateButton, stopButton, answerBtn.el, undoButton],
        status,
        reasoning,
        abort: () => controller?.abort(),
        busy: () => !!controller,
        /** The edited prompt, or null if it's unchanged or was never opened. */
        changedPrompt: () => {
            if (!loaded || !original) return null;
            const now = { system: systemInput.value, user: userInput.value };
            if (regen.prompt && now.system === original.system && now.user === original.user) return null;
            // Built from the template and used to regenerate (or edited): keep it with the section.
            if (!regen.prompt && history.length === 0 && now.system === original.system && now.user === original.user) return null;
            return now;
        },
    };
}

/** Generic edit dialog for an existing item. Returns the new values or null. */
export async function editDialog(title, values, { showTitle = true, showKeywords = false, extra = null, voice = () => null, regenerate = null, promptView = false } = {}) {
    const titleInput = el('input', { type: 'text', class: 'text_pole', value: values.title ?? '' });
    const keywordsInput = el('input', { type: 'text', class: 'text_pole', value: (values.keywords ?? []).join(', ') });
    const contentInput = el('textarea', { class: 'text_pole stf-output', rows: promptView ? 10 : 16, value: values.content ?? '' });
    let busy = false;
    const panel = regenerate ? regeneratePanel(regenerate, { contentInput, titleInput, keywordsInput, showTitle, showKeywords, onBusy: (v) => { busy = v; }, openPrompt: promptView }) : null;
    // promptView: the prompt first (open), then the text it produces, for regenerating from an edited prompt.
    const content = el('div', { class: 'ug-gen-output' }, promptView ? [
        panel?.element,
        panel?.reasoning.el,
        field('Text', contentInput, { hint: 'Regenerate puts the new text here. Save keeps it (and your prompt changes).' }).wrap,
        extra,
    ] : [
        showTitle ? field('Title', titleInput).wrap : null,
        showKeywords ? field('Keywords', keywordsInput).wrap : null,
        panel?.reasoning.el,
        field('Text', contentInput).wrap,
        el('div', { class: 'stf-output-tools' }, [readAloudButton(() => contentInput.value, { voice })]),
        panel?.element,
        extra,
    ]);
    const choice = await formDialog(title, content, [
        { id: 'save', label: 'Save', icon: 'fa-floppy-disk', kind: 'primary', validate: () => { if (busy) { toast('warning', 'Wait for the text to finish, or click Stop.'); return false; } return true; } },
        { id: 'cancel', label: 'Cancel', icon: 'fa-xmark' },
    ], { kind: 'edit', onClosing: () => { panel?.abort(); return true; }, extraButtons: panel?.buttons ?? [], beforeButtons: panel?.status ?? null });
    if (choice !== 'save') return null;
    return {
        title: titleInput.value.trim(),
        keywords: keywordsInput.value.split(',').map(x => x.trim()).filter(Boolean),
        content: contentInput.value.trim(),
        prompt: panel?.changedPrompt() ?? null,
    };
}

/**
 * A text box for editing an item in place. Changes are passed on as you type
 * (the caller saves them); it grows with its text.
 * @param {{value:string, label:string, rows?:number, onFirstChange?:()=>void, onInput:(v:string)=>void, onCommit?:(v:string)=>void, multiline?:boolean}} o
 */
export function inlineEditor({ value, label, rows = 4, onFirstChange = null, onInput, onCommit = null, multiline = true, placeholder = '' }) {
    const input = multiline
        ? el('textarea', { class: 'text_pole ug-inline-edit', rows, value: value ?? '', placeholder, attrs: { 'aria-label': label } })
        : el('input', { type: 'text', class: 'text_pole ug-inline-edit', value: value ?? '', placeholder, attrs: { 'aria-label': label } });
    let changed = false;
    const grow = () => {
        if (!multiline || !input.isConnected) return;
        input.style.height = 'auto';
        input.style.height = `${Math.min(input.scrollHeight + 4, Math.round(window.innerHeight * 0.6))}px`;
    };
    input.addEventListener('focus', () => { changed = false; });
    input.addEventListener('input', () => {
        if (!changed) { changed = true; onFirstChange?.(); }
        onInput(input.value);
        grow();
    });
    if (onCommit) input.addEventListener('change', () => onCommit(input.value));
    // Size to the text once it's on the page.
    requestAnimationFrame(grow);
    input.addEventListener('ug-grow', grow);
    return input;
}

/** Draft picker row: select + new/rename/delete/import/export. */
export function draftToolbar({ drafts, activeId, activeLabel = '', onSwitch, onNew, onRename, onDelete, onImport, onExport, onUndo, canUndo }) {
    const options = drafts.map(d => ({ value: d.id, label: (d.name || 'Untitled draft') + (d.target ? ' (adds to existing)' : '') }));
    if (activeId && !drafts.some(d => d.id === activeId)) {
        // A new draft is only saved once it has content.
        options.unshift({ value: activeId, label: `${activeLabel || 'New draft'} (not saved yet)` });
    }
    const sel = select(options, activeId, (v) => onSwitch(v));
    sel.setAttribute('aria-label', 'Choose draft');
    const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
    fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (file) onImport(file);
        fileInput.value = '';
    });
    const undo = button('Undo last change', { icon: 'fa-rotate-left', iconOnly: true, onClick: onUndo, disabled: !canUndo });
    return el('div', { class: 'ug-draft-toolbar' }, [
        el('label', { class: 'ug-inline-label', attrs: { for: sel.id || (sel.id = domId('ugd')) }, text: 'Draft' }),
        sel,
        button('New draft', { icon: 'fa-file-circle-plus', iconOnly: true, onClick: onNew }),
        button('Rename draft', { icon: 'fa-i-cursor', iconOnly: true, onClick: onRename }),
        button('Export draft', { icon: 'fa-file-export', iconOnly: true, onClick: onExport }),
        button('Import draft', { icon: 'fa-file-import', iconOnly: true, onClick: () => fileInput.click() }),
        button('Delete draft', { icon: 'fa-trash-can', iconOnly: true, kind: 'danger', onClick: onDelete }),
        undo,
        fileInput,
    ]);
}

export function maxContextBudget(responseTokens) {
    const margin = getSettings().contextMargin;
    return fw().tokens.contextBudget(responseTokens, { ext: EXT, margin: margin === '' || margin === null || margin === undefined ? undefined : Number(margin) });
}
