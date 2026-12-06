/**
 * Parses tagged model output: <title>, <keywords>, <content>.
 * Tolerant of missing or unclosed tags (also used while streaming).
 */

function stripFences(text) {
    return String(text ?? '')
        .replace(/^\s*```[a-z]*\s*\n/i, '')
        .replace(/\n```\s*$/i, '')
        .trim();
}

function cleanTitle(title) {
    return String(title ?? '')
        .replace(/^#+\s*/, '')
        .replace(/^\*\*(.*)\*\*$/, '$1')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .replace(/^(title|name)\s*:\s*/i, '')
        .trim();
}

/**
 * @param {string} raw
 * @param {{expectTitle?:boolean}} [opts]
 * @returns {{title:string, keywords:string[], content:string}}
 */
export function parseTagged(raw, { expectTitle = true } = {}) {
    const text = stripFences(raw);
    const titleMatch = text.match(/<title>([\s\S]*?)<\/title>/i);
    const keywordsMatch = text.match(/<keywords>([\s\S]*?)<\/keywords>/i);
    const contentMatch = text.match(/<content>([\s\S]*?)(?:<\/content>|$)/i);

    let title = titleMatch ? cleanTitle(titleMatch[1]) : '';
    const keywords = keywordsMatch
        ? keywordsMatch[1].split(/[,\n]/).map(x => x.trim()).filter(Boolean)
        : [];
    let content;

    if (contentMatch) {
        content = contentMatch[1];
    } else {
        content = text
            .replace(/<title>[\s\S]*?<\/title>/gi, '')
            .replace(/<keywords>[\s\S]*?<\/keywords>/gi, '')
            .replace(/<\/?(title|keywords|content)>/gi, '');
        // While streaming, an unfinished opening tag may be visible.
        content = content.replace(/<\/?[a-z]*$/i, '');
        if (expectTitle && !title) {
            const lines = content.trim().split('\n');
            const first = lines[0] ?? '';
            if (first.length && first.length <= 80 && lines.length > 1) {
                title = cleanTitle(first);
                content = lines.slice(1).join('\n');
            }
        }
    }

    return { title, keywords, content: content.replace(/<\/?content>/gi, '').trim() };
}

/** For plain outputs (scenario openings): drops any stray tags. */
export function parsePlain(raw) {
    const t = stripFences(raw);
    const m = t.match(/<content>([\s\S]*?)(?:<\/content>|$)/i);
    const content = (m ? m[1] : t).replace(/<\/?(title|keywords|content)>/gi, '').trim();
    return { title: '', keywords: [], content };
}

/** Makes sure speech examples use <START> blocks. */
export function normalizeSpeechExamples(text) {
    let t = String(text ?? '').trim();
    if (!t) return t;
    t = t.replace(/^\s*<\s*start\s*>\s*$/gim, '<START>');
    if (!/^<START>/.test(t)) t = `<START>\n${t}`;
    return t;
}

/** Removes a "## Speech Examples" section (up to the next ## heading) from a description. */
export function stripSpeechSection(text) {
    return String(text ?? '')
        .replace(/(^|\n)#{1,3}\s*Speech Examples\s*\n[\s\S]*?(?=\n#{1,3}\s|\s*$)/i, '$1')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** Removes <START> separator lines (persona speech examples don't use them). */
export function stripStartTags(text) {
    return String(text ?? '')
        .replace(/^\s*<\s*start\s*>\s*$\n?/gim, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

const normalizeName = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Removes a first line that only repeats the section or entry name, such as
 * "## Appearance", "**Appearance**", "Appearance:" or "# Gullhaven".
 * Later headings are kept. Runs repeatedly, so "## Appearance\n## Appearance" is fully cleaned.
 * @param {string} text
 * @param {string[]} names Names that count as a repeat
 */
export function stripLeadingHeading(text, names) {
    const targets = new Set((names || []).map(normalizeName).filter(Boolean));
    let out = String(text ?? '').replace(/^\s+/, '');
    for (let i = 0; i < 3; i++) {
        const nl = out.indexOf('\n');
        const first = nl === -1 ? out : out.slice(0, nl);
        const isHeadingLike = /^\s*(#{1,6}\s+|\*\*|__)/.test(first) || /:\s*$/.test(first);
        const bare = normalizeName(first.replace(/^\s*#{1,6}\s+/, '').replace(/[*_:]/g, ''));
        if (!bare || !targets.has(bare) || (!isHeadingLike && nl === -1)) break;
        out = nl === -1 ? '' : out.slice(nl + 1).replace(/^\s+/, '');
    }
    return out.trim();
}
