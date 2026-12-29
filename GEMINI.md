# Projekt-Regeln für Jigsaw Workshop

## 1. Git-Befehle
- Führe `git commit` oder `git push` **nur nach expliziter Aufforderung** durch den Benutzer aus (niemals eigenmächtig/ungefragt).
- Ohne explizite Aufforderung verbleiben alle Datei- und Codeänderungen uncommittet im Arbeitsverzeichnis.

## 2. Testen und Fehlerbehebung
- Führe nach **jeder** Code-Änderung den TypeScript-/Vite-Build (`npm.cmd run build` im Projektverzeichnis) sowie vorhandene Unit-Tests aus.
- Falls Tests fehlschlagen oder Build-Fehler auftreten, analysiere und behebe diese sofort selbstständig, bevor die Aufgabe als abgeschlossen gemeldet wird.

## 3. Online-Hilfe aktuell halten
- Pflege die Online-Hilfe in `src/ui/HelpModal.ts` (`HELP_SECTIONS`) bei **jeder** funktionalen oder sichtbaren Änderung direkt mit — insbesondere bei neuen oder geänderten:
  - Werkzeugleisten-Buttons, Toggles oder Dialogen (`index.html`, `src/ui/*`)
  - Mausgesten, Sortierbox-Funktionen oder Tastenkürzeln (`src/main.ts`)
  - Unterstützten Dateiformaten (Import/Export) oder Speicher-/Bibliotheksfunktionen
  - Optionalen URL-Parametern (`hasUrlOption(...)`)
- Entfernte oder umbenannte Funktionen müssen in `src/ui/HelpModal.ts` ebenfalls angepasst bzw. entfernt werden.
- Der zugehörige Unit-Test in `tests/puzzleManagement.test.ts` prüft automatisch die Übereinstimmung mit Werkzeugleiste, Dateiformaten und URL-Optionen.
