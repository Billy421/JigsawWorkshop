import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HELP_SECTIONS_BY_LOCALE, HelpSection } from '../src/ui/HelpModal';
import { Locale, MessageKey, SUPPORTED_LOCALES, tFor } from '../src/i18n';

// Register domain test suites
import './storage.test';
import './repository.test';
import './box.test';
import './jigsaw.test';
import './geometry.test';
import './settingsAndUi.test';

function buildHelpCorpus(sections: readonly HelpSection[]): string {
  const ids = new Set<string>();
  const allHelpTextParts: string[] = [];
  for (const section of sections) {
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
  return allHelpTextParts.join('\n').toLowerCase();
}

test('Online-Hilfe stays in sync with toolbar controls, file formats, and URL options in de and en', () => {
  const deIds = HELP_SECTIONS_BY_LOCALE.de.map((s) => s.id);
  const enIds = HELP_SECTIONS_BY_LOCALE.en.map((s) => s.id);
  assert.ok(deIds.length > 0, 'HELP_SECTIONS must not be empty');
  assert.deepEqual(enIds, deIds, 'English and German help must have identical section IDs');

  const indexHtml = readFileSync(resolve('index.html'), 'utf8');
  const mainTs = readFileSync(resolve('src/main.ts'), 'utf8');
  const toolbarMatch = indexHtml.match(/<header class="toolbar">([\s\S]*?)<\/header>/);
  assert.ok(toolbarMatch, 'expected <header class="toolbar"> in index.html');
  const toolbarHtml = toolbarMatch[1];

  const buttonMatches = [...toolbarHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(buttonMatches.length >= 18, `expected at least 18 toolbar buttons in index.html, got ${buttonMatches.length}`);

  const toggleMatches = [
    ...toolbarHtml.matchAll(/<label\b[^>]*class="[^"]*toggle[^"]*"[^>]*>[\s\S]*?<input[^>]*\/?>\s*(?:<span[^>]*data-i18n="([^"]+)"[^>]*>)?([^<]+)(?:<\/span>)?\s*<\/label>/g),
  ];

  const acceptMatches = [...indexHtml.matchAll(/accept="([^"]+)"/g)];
  const urlOptionMatches = [...mainTs.matchAll(/hasUrlOption\(\s*['"]([^'"]+)['"]\s*\)/g)];
  assert.ok(urlOptionMatches.length > 0, 'expected hasUrlOption calls in src/main.ts');

  for (const locale of SUPPORTED_LOCALES as readonly Locale[]) {
    const helpCorpus = buildHelpCorpus(HELP_SECTIONS_BY_LOCALE[locale]);

    // 1. Every toolbar button & toggle label must be documented
    for (const m of buttonMatches) {
      const attrs = m[1];
      const inner = m[2];
      const i18nMatch = inner.match(/data-i18n="([^"]+)"/) ?? attrs.match(/data-i18n="([^"]+)"/);
      const rawText = inner.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      const isDynamicValue = !rawText || /^\d+\s*%$/.test(rawText);
      let label = '';

      if (i18nMatch && !isDynamicValue) {
        label = tFor(locale, i18nMatch[1] as MessageKey);
      } else if (!isDynamicValue) {
        label = rawText.replace(/^\?\s+/, '');
      } else {
        const ariaKeyMatch = attrs.match(/data-i18n-aria-label="([^"]+)"/);
        const titleKeyMatch = attrs.match(/data-i18n-title="([^"]+)"/);
        if (ariaKeyMatch) {
          label = tFor(locale, ariaKeyMatch[1] as MessageKey)
            .replace(/\s+ein-\/ausschalten$/i, '')
            .replace(/^Toggle\s+/i, '')
            .trim();
        } else if (titleKeyMatch) {
          const resolvedTitle = tFor(locale, titleKeyMatch[1] as MessageKey);
          label = resolvedTitle.startsWith('Lautstärke')
            ? 'Lautstärke'
            : /volume/i.test(resolvedTitle)
              ? 'Volume'
              : resolvedTitle;
        }
      }
      assert.ok(label.length > 0, `[${locale}] Could not determine label for toolbar button: ${m[0]}`);
      assert.ok(
        helpCorpus.includes(label.toLowerCase()),
        `[${locale}] Toolbar button "${label}" is not documented in src/ui/HelpModal.ts`
      );
    }

    for (const m of toggleMatches) {
      const key = m[1] as MessageKey | undefined;
      const fallback = (m[2] ?? '').replace(/&amp;/g, '&').trim();
      const label = key ? tFor(locale, key) : fallback;
      if (!label) continue;
      assert.ok(
        helpCorpus.includes(label.toLowerCase()),
        `[${locale}] Toolbar toggle "${label}" is not documented in src/ui/HelpModal.ts`
      );
    }

    // 2. Every app-specific file extension accepted in index.html must be documented
    for (const m of acceptMatches) {
      for (const token of m[1].split(',').map((t) => t.trim())) {
        if (!token.startsWith('.') || token === '.xml') continue;
        assert.ok(
          helpCorpus.includes(token.toLowerCase()),
          `[${locale}] File format "${token}" from index.html is not documented in src/ui/HelpModal.ts`
        );
      }
    }

    // 3. Every hasUrlOption('...') flag in src/main.ts plus ?lang= must be documented
    for (const m of urlOptionMatches) {
      const flag = m[1];
      assert.ok(
        helpCorpus.includes(`?${flag.toLowerCase()}`),
        `[${locale}] URL option "?${flag}" from src/main.ts is not documented in src/ui/HelpModal.ts`
      );
    }
    assert.ok(
      helpCorpus.includes('?lang='),
      `[${locale}] URL option "?lang=" is not documented in src/ui/HelpModal.ts`
    );
  }
});
