/**
 * Read Aloud: the Extension Framework's (decisions D38, D39), with UniversalGenerator's
 * "Read Aloud voice" setting. Text read from a generator window is labelled as such, so a
 * player bar keeps it apart from chat clips.
 */
import { getSettings } from './storage.js';
import { EXT, fw } from './fw.js';

export const DEFAULT_VOICE = '[Default Voice]';

const T = () => fw().tts;

/** The voice chosen in settings, or the preferred one (e.g. the character's). */
const voiceFor = (preferred) => {
    const choice = getSettings().ttsVoice;
    return choice && choice !== 'auto' ? choice : preferred;
};

export const voiceNames = () => T().voiceNames();
export const isReading = (id = null) => T().isReading(id);
export const stop = () => T().stop();
export const createPlayer = () => T().createPlayer();

export function speak(text, { voice = null, id = null } = {}) {
    return T().speak(text, { ext: EXT, voice: voiceFor(voice), id, source: 'generator' });
}

export function readAloudButton(getText, { voice = () => null, label = 'Read aloud' } = {}) {
    return T().readAloudButton(getText, { ext: EXT, voice: () => voiceFor(voice()), label, source: 'generator' });
}
