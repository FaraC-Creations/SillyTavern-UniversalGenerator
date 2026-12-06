# UniversalGenerator

AI generators for building interactive stories in SillyTavern, in any genre:

- **Lorebook Generator** builds a lorebook one entry at a time, or adds entries to an existing one.
- **Character Card Generator** builds a character card section by section.
- **Persona Generator** does the same for your own personas.
- **Start Scenario** writes an opening message and starts a new chat or group chat with it.

Everything is a draft you can edit, regenerate, revise and undo before it becomes part of your SillyTavern data.

## Requirements

- SillyTavern 1.19 or newer.
- The **[Extension Framework](https://github.com/FaraC-Creations/SillyTavern-Framework)** extension (`SillyTavern-Framework`), version 2.x. UniversalGenerator uses it for its windows, settings, requests, context panel, read aloud and portraits. Without it, UniversalGenerator doesn't start, and its settings drawer says what to install.
- A **Chat Completion** connection works best (the current one, or a Chat Completion profile from the Connection Manager). Text Completion works too.
- Optional: SillyTavern's **Image Generation** extension with a source set up, for portraits and lorebook covers.
- Optional: **UI Additions**, for lorebook cover images and the TTS player bar.

## Install

1. Install the **[Extension Framework](https://github.com/FaraC-Creations/SillyTavern-Framework)** first.
2. In SillyTavern, open **Extensions → Install extension** and paste this repository's URL. Or copy the `SillyTavern-UniversalGenerator` folder into `SillyTavern/data/<your-user>/extensions/` (just you) or `SillyTavern/public/scripts/extensions/third-party/` (all users).
3. Reload SillyTavern and check that both extensions are enabled under **Extensions → Manage extensions**.

## Where to find it

| Generator | Button |
|---|---|
| New lorebook | World Info panel: **Generate**, next to **Create** |
| Add to a lorebook | World Info panel: **Add**, next to **Generate** (the lorebook open in the editor, or it asks) |
| New character | Character list: the user-pen icon next to Create / Import / Group |
| Add to a character | Character editor: the magic-wand icon next to Duplicate |
| New persona | Persona Management: **Generate**, next to **Create** |
| Add to the current persona | Persona Management: the magic-wand icon next to the persona lorebook button |
| Start Scenario | The welcome screen: **Start Scenario**, next to Temporary Chat |

Every generator is also in **Extensions → UniversalGenerator** and has a slash command: `/ug-lorebook` (`add="Lorebook name"` adds to an existing one), `/ug-character` and `/ug-persona` (`extend=true` works on the open character or current persona), `/ug-scenario` and `/ug-undo`.

## Lorebook Generator

**Setup.** Set the lorebook's **name**, **tags**, **genre and style** and an optional **concept**. All of them go into every prompt and are saved with the lorebook, so they come back when you add to it later.

**Cover image.** With UI Additions installed, a lorebook can have cover art (UI Additions' story home page shows it for every story that uses the lorebook). **Generate cover** writes an image prompt from the draft's details and entries and draws it with Image Generation; **Upload image** and **Choose existing** use your own pictures; **Remove cover** takes it off. The cover is saved when you create the lorebook (or add to it). Without UI Additions these buttons are greyed out, and hovering explains why.

**Context sent to the AI** decides what else goes in. A new draft sends only its own entries.

- **Lorebooks:** pick any lorebook, or another unfinished draft. Each appears as a chip; the × removes it. Click a chip to choose its entries: by default its enabled **Constant** entries are ticked. Tick or untick any entry, or use Select all, Deselect all and Back to defaults. Only your changes are remembered, so new constant entries are included automatically.
- **Characters and personas:** tick any to send their cards. Lorebooks bound to them are added to the list; remove any you don't want.
- **Current chat:** the last N messages, with a token estimate.
- **Entries already in this draft.**

**Generating entries.** The buttons are World, Technology, Magic, Region, Location, Faction, Character, Item, Lore and Custom. Each opens a window with:

- an optional request,
- a length (**Target words**, a slider up to 1000, or type up to 5000). The AI is asked for 85–115 % of the target. **Any length** (0) leaves the length out of the prompt.
- optional links to related entries (a Character's region, location and faction, for example), whose text is sent along.

The result streams into an editable box. The buttons are **Confirm**, **Regenerate** (a fresh attempt, following **Additional guidance** if you typed any), **Revise** (sends the text back with your guidance), **Preview prompt**, **Edit prompt** and **Read aloud**. A **Reasoning** box above the text shows the model's reasoning when there is any (it starts collapsed), and **Answer now** appears next to Stop while the model is thinking.

**Working with entries.** Entries are listed by type under **Generated so far**. Open one to edit its title, keywords and text right in the list; changes save as you type, and **Undo last change** in the draft toolbar steps back one edit at a time. Each entry can be regenerated, reordered or deleted, and Character entries have **Make into character card**. **View prompt** shows the prompt an entry was made from; edit it and **Regenerate** to try again from it.

Entries are **Constant** (always active) with no keywords by default. Tick **Let the AI write keywords** to get keywords too, and untick **Constant** on an entry to make it keyword-triggered. A running total shows how many tokens the constant entries use.

**Creating.** **Create lorebook** asks for the final name (if it's taken, you can pick another or overwrite), and can make the lorebook global or bind it to the current chat. A small window then offers **Open in World Info**, **Undo** and **Close**.

**Adding to an existing lorebook.** **Add** opens the generator for that lorebook: its entries are sent as context and listed read-only at the bottom, and new entries can link to them. **Add to *name*** appends the new entries; existing ones are never changed, and Undo removes only what was added.

## Character Card Generator

It works like the Lorebook Generator. The sections are Basic Details, Background, Appearance, Personality, Speech Examples and Custom.

- Sections go into the card's **Description** in the order Basic Details, Appearance, Personality, Background, Custom, under `## Section` headings (you can turn the headings off in the settings).
- Speech Examples go into **Examples of dialogue**, each starting with `<START>`, in one of two formats: **Narrative style** (short prose of the character speaking, in the perspective and tense you choose; the default) or **Chat style** (`{{user}}:` / `{{char}}:` lines). Speech examples are left out of the context for other sections unless you tick **Include speech examples**, because they pull the AI into their format.
- Sections use `{{char}}` and `{{user}}`, so the card stays portable. Tags become SillyTavern tags, and you can link a lorebook.
- **Portrait:**
  - **Generate portrait** opens the picture workbench. The AI first writes a description of the portrait from the character's sections, then turns it into an image prompt; Image Generation draws it (nothing is posted to the chat). You choose the **Framing** (head, head and shoulders, upper body, full body), **Prompt type** (prose for Flux, DALL·E and similar; tags for Stable Diffusion and Pony), a **Filter** (anime, black and white, cinematic…), an **Art style** (added when drawing, so the same prompt can be redrawn in another style), a length and an optional request ("wearing a cowboy hat, in the rain").
  - In the workbench: **Generate** / **Regenerate** (both stages), the editable **Description** (with **Convert again**), **New prompt** (rewrites only the image prompt from the description), the editable **Image prompt**, **Draw picture** / **Draw again**, and **Use this image**, which opens SillyTavern's crop window and puts the picture on the card.
  - **Choose image** uses your own file; **Remove image** goes back to a drawn placeholder (the name's initials on a colour picked from the name).
  - When adding to an existing character, the current image is shown and kept unless you choose another. Undo puts the old image back.
- **Add to a character** works on any character, made by UniversalGenerator or not: the one whose card is open in the editor. Its current card is sent as context, and on save you choose whether the new sections go after the current description or replace it.
- After saving, a small window offers **Open character**, **Undo** and **Close**.

## Persona Generator

The same as the Character Card Generator, except:

- The placeholders are swapped: the persona is `{{user}}`, and the characters they meet are `{{char}}`.
- Personas have only a description, so speech examples go at its end under `## Speech Examples`.
- On create you can add a title (a short tagline) and a persona lorebook, and switch to the new persona.
- Tags are only sent with prompts (personas don't have SillyTavern tags).

## Start Scenario

1. Choose lorebooks, characters, a persona, the perspective and tense, and optionally a **Scenario name** (it names the chat, the group and the chat's own lorebook).
   - The character list has **Include** and **Narrator** columns. The **narrator** writes and posts the opening message in their own voice. Without one, a single character opens the story themselves, and several characters get a neutral message named "Narrator". The narrator choice only affects the opening message.
   - A character named Narrator, Game Master, GM, Dungeon Master, DM or Storyteller is picked as the narrator by default.
2. Click **Generate opening** and review it like any other result.
3. Confirming starts the chat:
   - Several characters make a group chat. With one, tick **Start as a group chat** to make a group anyway.
   - The chosen lorebooks are bound to the new chat as its **chat lorebook** (several are combined into one new lorebook first). Your global lorebooks aren't changed.
   - The persona is selected and locked to the chat.
   - **Keep perspective and tense** (on by default) adds an always-on entry to the chat lorebook, such as `[Style: write in third person, referring to Rowan by name, past tense.]`.
   - The opening follows a dedicated system prompt (**Scenario: system prompt** in the template editor) with rules for plain, concrete prose and distinct voices. It applies to the opening only.

Nothing the scenario adds is sent as a system message in the middle of the chat, which strict Chat Completion APIs refuse. If your API still refuses a request before your first message ("messages parameter is illegal"), send a first message, or set **Prompt Post-Processing** to **Strict (user first, alternating roles)** in SillyTavern's connection panel.

**Convert to group:** when you use SillyTavern's **Convert to group** on a solo chat, the solo chat is deleted once every message is confirmed to be in the new group chat. If anything doesn't match, it's kept and you're told. You can turn this off in the settings.

## Drafts, saving and undo

- Drafts save automatically. **Generate** always starts a new draft; unfinished ones are in the draft list. **Add** reopens the unfinished draft for that lorebook or character, if there is one. Drafts can be named, exported and imported as `.ugdraft.json` files.
- A draft isn't saved until something is in it, so opening and closing a generator leaves nothing behind.
- Creating removes the draft, unless you tick **Keep this draft after creating**. Undo brings it back.
- **Undo last change** (draft toolbar) undoes edits, deletions, reorders and regenerations in the open draft. **Undo last create/save** (`/ug-undo`, the settings, or the window after creating) undoes the most recent lorebook, character, persona or scenario UniversalGenerator created or saved.

**Several devices.** SillyTavern's settings file is saved whole by whichever browser saves last, so UniversalGenerator keeps its own shared data (the draft list, persona info, the undo record and Start Scenario's choices) in `data/<user>/user/files/universalgenerator-store-v2.json`, merged record by record: the newest change wins, deletions are remembered, and if the same draft changed on two devices, the other version is kept as a separate draft. Each draft is its own file, `universalgenerator-draft-*.json`. SillyTavern's own tags and personas still live in the settings file, so reload SillyTavern on another device before using it there.

## Editing prompts

**Edit prompt** in any generate window shows the full prompt for that type and length. The parts that change every time are placeholders, filled in fresh:

| Placeholder | What it holds |
|---|---|
| `{{project_brief}}` | Name, tags, genre and style, concept |
| `{{context}}` | What the context panel chose |
| `{{related_entries}}` | Entries you linked |
| `{{request}}` | Your request |
| `{{notes}}` | Extra notes, such as "this replaces an earlier entry" |
| `{{format}}` | The output format |
| `{{custom_category}}`, `{{char_name}}`, `{{perspective}}`, `{{tense}}` | Custom type, name, speech and scenario choices |
| `{{story_setup}}`, `{{persona_name}}`, `{{speaker}}` | Start Scenario only |

Everything else is plain text you can rewrite; the editor warns if you remove a placeholder. **Save** keeps the prompt in the draft for that generator, type and length (a **Custom prompt** badge shows when one is in use), and **Reset to default** removes it. `{{char}}` and `{{user}}` are left for SillyTavern.

## Read aloud

Large text boxes have a **Read aloud** button. It uses SillyTavern's TTS extension, so your provider, voice map and text filters apply. Character sections and scenario openings use the character's mapped voice if there is one; everything else uses the default voice, or a fixed voice you choose in the settings. With UI Additions installed, it plays through its TTS player bar; otherwise a small player strip appears in the window.

## Settings

**Extensions → UniversalGenerator**, in the left column next to the Extension Framework's section:

- **Interface size**, **Reasoning** and **Connection**, each with **Use framework default**: ticked, UniversalGenerator follows the Extension Framework's setting; unticked, it keeps its own. Interface size is remembered per device and can also be changed with −/+ in every window.
- **Reasoning group:** mode, extra tokens for reasoning, continue unfinished reasoning, retry after failed reasoning, and the little-room cutoff, each with "Use framework default". They're explained in the Extension Framework's drawer. These apply only to UniversalGenerator's requests, never your chat.
- **Read Aloud voice:** automatic, or a fixed voice from your TTS voice map.
- **Maximum response length** for each length range (raised automatically when a word target needs more; your own Response length wins when it's larger).
- **After "Convert to group", delete the old solo chat** (on by default).
- **Context safety margin:** tokens kept free when context is trimmed. Empty (the default) is automatic: 3 % of your Max context, at least 200.
- **Prompt templates:** every prompt can be edited and reset.

**Stop** in a generator window stops only that window's request; SillyTavern's own Stop button stops your chat reply, not UniversalGenerator.

## How context is trimmed

Nothing is trimmed while everything fits. The room for context is your Max context, minus the response length (and room for reasoning), minus the rest of the prompt, minus the margin. When it doesn't fit, the oldest chat messages go first, then included lorebooks and lorebook drafts. Cards, the current draft and linked entries are never trimmed. The status line says what was left out.

## Windows and accessibility

- Every window moves by its top bar and resizes from its bottom-right grip; each kind remembers its place and size on this device. With the keyboard: Tab to the title, then the arrow keys (Shift for bigger steps); Home or a double-click re-centres it.
- Windows are native dialogs: focus stays inside, and Escape closes them (asking first if there's unconfirmed text).
- Controls are real buttons and labelled fields, status changes are announced to screen readers, and colours come from your SillyTavern theme.

## Limitations

- Undo covers only the last create or save.
- UniversalGenerator relies on parts of SillyTavern's interface (the World Info, character and persona panels and the welcome screen) and its server routes for characters, groups, files and world info. A SillyTavern update that changes them may need an update here.
