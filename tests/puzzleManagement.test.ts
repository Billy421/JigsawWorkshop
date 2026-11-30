import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HELP_SECTIONS } from '../src/ui/HelpModal';

// Register domain test suites
import './storage.test';
import './box.test';
import './jigsaw.test';
import './geometry.test';
import './settingsAndUi.test';

test('Online-Hilfe stays in sync with toolbar controls, file formats, and URL options', () => {
  assert.ok(HELP_SECTIONS.length > 0, 'HELP_SECTIONS must not be empty');

  const ids = new Set<string>();
  const allHelpTextParts: string[] = [];
  for (const section of HELP_SECTIONS) {
    assert.ok(section.id.trim().length > 0, 'help section id must be non-empty');
    assert.ok(!ids.has(section.id), `duplicate help section id: ${section.id}`);
    ids.add(section.id);
    assert.ok(section.blocks.length > 0, `help section "${section.id}" must have at least one block`);
    assert.ok(section.keywords.length > 0, `help section "${section.id}" must have search keywords`);

    allHelpTextParts.push(section.title, section.subtitle, ...section.keywords);
    for (const block of section.blocks) {
      allHelpTextParts.push(block.heading);
      if (block.paragraphs) allHelpTextParts.push(...block.paragraphs);
      if (block.bullets) allHelpTextParts.push(...block.bullets);
      if (block.tip) allHelpTextParts.push(block.tip);
      if (block.shortcuts) {
        for (const sc of block.shortcuts) {
          allHelpTextParts.push(...sc.keys, sc.action, sc.details ?? '');
        }
      }
    }
  }
  const helpCorpus = allHelpTextParts.join('\n').toLowerCase();

  const indexHtml = readFileSync(resolve('index.html'), 'utf8');
  const mainTs = readFileSync(resolve('src/main.ts'), 'utf8');

  // 1. Every toolbar button & toggle label in index.html must be documented in HelpModal
  const toolbarMatch = indexHtml.match(/<header class="toolbar">([\s\S]*?)<\/header>/);
  assert.ok(toolbarMatch, 'expected <header class="toolbar"> in index.html');
  const toolbarHtml = toolbarMatch[1];

  const buttonMatches = [...toolbarHtml.matchAll(/<button\b[^>]*>([^<]+)<\/button>/g)];
  assert.ok(buttonMatches.length > 0, 'expected toolbar buttons in index.html');
  for (const m of buttonMatches) {
    const rawLabel = m[1].replace(/&amp;/g, '&').trim();
    const label = rawLabel.replace(/^\?\s+/, ''); // "? Hilfe" -> "Hilfe"
    assert.ok(
      helpCorpus.includes(label.toLowerCase()),
      `Toolbar button "${rawLabel}" is not documented in src/ui/HelpModal.ts`
    );
  }

  const toggleMatches = [...toolbarHtml.matchAll(/<label\b[^>]*class="[^"]*toggle[^"]*"[^>]*>[\s\S]*?<\/input>|<label\b[^>]*class="[^"]*toggle[^"]*"[^>]*><input[^>]*\/>\s*([^<]+)<\/label>/g)];
  for (const m of toggleMatches) {
    const label = (m[1] ?? '').replace(/&amp;/g, '&').trim();
    if (!label) continue;
    assert.ok(
      helpCorpus.includes(label.toLowerCase()),
      `Toolbar toggle "${label}" is not documented in src/ui/HelpModal.ts`
    );
  }

  // 2. Every app-specific file extension accepted in index.html must be documented
  const acceptMatches = [...indexHtml.matchAll(/accept="([^"]+)"/g)];
  for (const m of acceptMatches) {
    for (const token of m[1].split(',').map((t) => t.trim())) {
      if (!token.startsWith('.') || token === '.xml') continue;
      assert.ok(
        helpCorpus.includes(token.toLowerCase()),
        `File format "${token}" from index.html is not documented in src/ui/HelpModal.ts`
      );
    }
  }

  // 3. Every hasUrlOption('...') flag in src/main.ts must be documented as ?<flag>
  const urlOptionMatches = [...mainTs.matchAll(/hasUrlOption\(\s*['"]([^'"]+)['"]\s*\)/g)];
  assert.ok(urlOptionMatches.length > 0, 'expected hasUrlOption calls in src/main.ts');
  for (const m of urlOptionMatches) {
    const flag = m[1];
    assert.ok(
      helpCorpus.includes(`?${flag.toLowerCase()}`),
      `URL option "?${flag}" from src/main.ts is not documented in src/ui/HelpModal.ts`
    );
  }
});
