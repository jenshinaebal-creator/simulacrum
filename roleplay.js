'use strict';

/**
 * Pure prompt-shaping helpers: characters, lorebook, variables, author notes,
 * context summaries, auto-title and illustration prompts. No I/O.
 */

const DEFAULT_CHARACTER = Object.freeze({
  name: '',
  description: '',
  personality: '',
  scenario: '',
  firstMessage: '',
  exampleDialogue: '',
  creator: '',
  tags: [],
});

const DEFAULT_PROMPT_CONFIG = Object.freeze({
  userName: 'You',
  authorNote: '',
  authorNoteDepth: 4,
  postHistory: '',
  systemSuffix: '',
});

function asString(value) {
  return typeof value === 'string' ? value : '';
}

function substitute(text, sim, settings) {
  const char = sim?.character?.name || 'the character';
  const user = (sim?.promptConfig?.userName || settings?.userName || 'You').trim() || 'You';
  return asString(text)
    .replace(/\{\{char\}\}/gi, char)
    .replace(/\{\{user\}\}/gi, user)
    .replace(/\{\{scenario\}\}/gi, sim?.character?.scenario || '');
}

function characterBlock(character) {
  if (!character || !asString(character.name).trim()) return '';
  const lines = [`Character: ${character.name}`];
  if (character.description) lines.push(`Description: ${character.description}`);
  if (character.personality) lines.push(`Personality: ${character.personality}`);
  if (character.scenario) lines.push(`Scenario: ${character.scenario}`);
  if (character.exampleDialogue) lines.push(`Example dialogue:\n${character.exampleDialogue}`);
  return lines.join('\n');
}

function rosterBlock(sim) {
  const characters = Array.isArray(sim.characters) ? sim.characters : [];
  if (characters.length === 0) return '';
  const lines = ['Characters in this scene:'];
  for (const character of characters) {
    const bits = [character.name || 'Unnamed'];
    if (character.description) bits.push(character.description);
    lines.push(`- ${bits.join(' — ')}`);
  }
  const speaker = (sim.speakerId && characters.find((c) => c.id === sim.speakerId)) || null;
  if (speaker) {
    lines.push(`Write this turn as ${speaker.name}. Other characters may react in narration.`);
  } else {
    lines.push('Write the scene as the narrator, voicing every character as needed.');
  }
  return lines.join('\n');
}

// Lore entries fire when an always-on flag is set or any key appears in the
// recent transcript window.
function activeLore(sim, transcript) {
  const entries = Array.isArray(sim.lorebook) ? sim.lorebook : [];
  const haystack = asString(transcript).toLowerCase();
  return entries.filter((entry) => {
    if (!entry || !entry.content) return false;
    if (entry.enabled === false) return false;
    if (entry.alwaysOn) return true;
    const keys = Array.isArray(entry.keys) ? entry.keys : [];
    return keys.some((key) => key && haystack.includes(String(key).toLowerCase()));
  });
}

function buildSystemPrompt(sim, settings, transcript) {
  const pieces = [];
  const base = asString(sim.systemPrompt).trim();
  if (base) pieces.push(substitute(base, sim, settings));

  const character = characterBlock(sim.character);
  if (character) pieces.push(substitute(character, sim, settings));

  const roster = rosterBlock(sim);
  if (roster) pieces.push(substitute(roster, sim, settings));

  const memory = asString(sim.memory).trim();
  if (memory) pieces.push(`Memory (always true):\n${substitute(memory, sim, settings)}`);

  const lore = activeLore(sim, transcript);
  if (lore.length > 0) {
    pieces.push(
      'World info:\n' +
        lore
          .map((entry) => `- ${substitute(entry.content, sim, settings)}`)
          .join('\n'),
    );
  }

  const summary = asString(sim.contextSummary).trim();
  if (summary) pieces.push(`Story so far (summary):\n${substitute(summary, sim, settings)}`);

  const suffix = asString(sim.promptConfig?.systemSuffix).trim();
  if (suffix) pieces.push(substitute(suffix, sim, settings));

  if (pieces.length === 0) {
    return (
      'You are a thoughtful, immersive roleplay partner. Stay in character, ' +
      'respect the scene, and write vivid but grounded prose.'
    );
  }
  return pieces.join('\n\n');
}

function authorNote(sim, settings) {
  const note = asString(sim.promptConfig?.authorNote).trim();
  if (!note) return '';
  return substitute(note, sim, settings);
}

function postHistory(sim, settings) {
  const text = asString(sim.promptConfig?.postHistory).trim();
  if (!text) return '';
  return substitute(text, sim, settings);
}

function summaryUpTo(sim) {
  const value = Number(sim.summaryUpTo);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.floor(value), Array.isArray(sim.messages) ? sim.messages.length : 0);
}

function estimateTokens(text) {
  const value = asString(text);
  if (!value) return 0;
  return Math.ceil(value.length / 4);
}

function transcriptFor(messages) {
  return messages
    .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
    .join('\n\n');
}

function summaryRequest(sim, upTo) {
  const messages = (sim.messages || []).slice(0, upTo);
  return [
    {
      role: 'system',
      content:
        'You compress roleplay transcripts into durable memory. Keep names, relationships, ' +
        'promises, injuries, locations, and unresolved threads. Write in plain prose, ' +
        'past tense, no headings, no commentary.',
    },
    {
      role: 'user',
      content:
        `Summarize the story so far in at most 400 words.\n\n` +
        transcriptFor(messages).slice(0, 120000),
    },
  ];
}

function titleRequest(sim) {
  const sample = (sim.messages || [])
    .slice(0, 6)
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n')
    .slice(0, 6000);
  return [
    {
      role: 'system',
      content:
        'You name roleplay scenes. Return only a title of at most 8 words, no quotes, ' +
        'no punctuation at the end, no explanation.',
    },
    { role: 'user', content: `Name this scene:\n\n${sample}` },
  ];
}

function illustrationPrompt(message, sim, settings) {
  const character = sim?.character?.name ? ` featuring ${sim.character.name}` : '';
  const scene = asString(message?.content).trim().slice(0, 1200);
  return (
    `Illustration for a roleplay scene${character}. ` +
    `Scene: ${scene || 'a quiet moment in the story'}. ` +
    'Cinematic lighting, detailed, no text, no watermark.'
  );
}

module.exports = {
  DEFAULT_CHARACTER,
  DEFAULT_PROMPT_CONFIG,
  substitute,
  buildSystemPrompt,
  authorNote,
  postHistory,
  summaryUpTo,
  estimateTokens,
  summaryRequest,
  titleRequest,
  illustrationPrompt,
  activeLore,
};
