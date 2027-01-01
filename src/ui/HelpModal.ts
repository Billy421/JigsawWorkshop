import { getLocale, Locale, t } from '../i18n';

export interface HelpShortcut {
  keys: string[];
  action: string;
  details?: string;
}

export interface HelpBlock {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  shortcuts?: HelpShortcut[];
  tip?: string;
}

export interface HelpSection {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
  keywords: string[];
  blocks: HelpBlock[];
}

export const HELP_SECTIONS_DE: readonly HelpSection[] = [
  {
    id: 'quickstart',
    icon: '🚀',
    title: 'Schnellstart',
    subtitle: 'In wenigen Sekunden zum ersten Puzzle',
    keywords: ['start', 'neu', 'bild', 'wikimedia', 'smk', 'nasa', 'pexels', 'pixabay', 'api-key', 'museum', 'beispiel', 'einfügen', 'drag', 'drop', 'teile'],
    blocks: [
      {
        heading: 'Neues Puzzle erstellen',
        paragraphs: [
          'Klicke oben links auf „Neu…“, um ein Puzzle zu starten. Du kannst aus drei Bildquellen wählen:',
        ],
        bullets: [
          'Eigenes Bild: Wähle eine Datei (JPEG, PNG, WebP, AVIF) von deinem Gerät, ziehe sie direkt ins Browserfenster oder füge ein Bild mit Strg+V aus der Zwischenablage ein.',
          'Lizenzfreie Bilder: Wähle zwischen Wikimedia Commons, dem SMK Kunstmuseum (CC0) und NASA / Weltraum (Public Domain via Wikimedia) sowie optional Pexels und Pixabay (mit eigenem kostenlosem API-Key, der ausschließlich lokal im Browser gespeichert wird). Durchsuche tausende freie Fotos, Gemälde und Weltraumaufnahmen per Stichwort oder Themen-Chips. Beim Öffnen und über Themen-Chips wird eine abwechslungsreiche zufällige Bildauswahl geladen; über „↻ Neu mischen“ kannst du jederzeit neue Bilder anzeigen lassen. Filtere nach gewünschter Teilezahl-Eignung, Bildformat (Quer-, Hochformat, Quadratisch) sowie „Nur Qualitätsbilder“ / „Nur Gemälde“ / „Nur Editor’s Choice“. Heruntergeladene Pixabay-Originale („Original laden ↗“) werden beim Drag & Drop automatisch anhand ihrer ID erkannt und mit Titel und Lizenz übernommen.',
          'Gespeicherte Bilder & Beispiele: Starte erneut mit einem bereits geladenen Bild oder teste sofort das integrierte Beispielbild (Herbst in Québec).',
        ],
      },
      {
        heading: 'Puzzle konfigurieren',
        paragraphs: [
          'Nachdem du ein Bild gewählt hast, stellst du dein Puzzle individuell ein:',
        ],
        bullets: [
          'Name: Vergib einen beliebigen Titel für deine Bibliothek.',
          'Stil / Form: Wähle eine der integrierten Stanzformen (z. B. Standard, Varied, Woodcut, Whimsies, Octagon, Triangles) und prüfe die Live-Teile-Vorschau. Bei aktiven Whimsies kannst du zusätzlich ein Whimsy-Thema pro Puzzle wählen (Gemischt, Natur & Wald, Meer & Küste, Tiere, Himmel & Kosmos, Märchen & Magie, Jahreszeiten & Feste, Musik & Alltag). Mit „↻ Neu“ würfelst du neue Beispielformen, Positionen und Drehwinkel, mit „Form…“ passt du die Stanzform im Editor an.',
          'Außenform (Holzschnitt): Bei Holzschnitt-Stilen (Woodcut, Ornate, Whimsies) kannst du zusätzlich eine besondere Außenform wählen (z. B. Kreis, Oval, Herz, Stern, Eule, Bär, Schmetterling, Tannenbaum, Mondsichel) oder über „SVG…“ eine eigene geschlossene .svg-Kontur laden. Bei freigestellten PNG/WebP-Bildern mit transparentem Hintergrund erkennt Jigsaw Workshop die Motiv-Kontur automatisch über den Alpha-Kanal („Aus Bildtransparenz (Alpha)“) und bietet Regler für Kontur-Glättung und Rand-Abstand. Bei normalen Fotos ohne Transparenz kannst du über „✂ Freistellen“ das Hauptmotiv direkt im Browser freistellen und zwischen drei Verfahren wählen: „Schnell (Farbflutung)“ für einfache/einfarbige Hintergründe, „GrabCut (Kanten & Farbe)“ für ein klassisches Graph-Cut-Verfahren mit Farbmodellierung sowie „Interaktive KI (SAM)“ (lädt bei Bedarf ein lokales Segment-Anything-Modell im Browser, gesteuert über Klickpunkte mit „+ Motiv behalten“ und „− Hintergrund“). Alle Verfahren lassen sich per Toleranz, Kontur-Glättung, Rand-Abstand, Auswahl für Rest-Hintergrund (Original, Birkenholz oder Transparent) sowie Pinsel- bzw. Punkt-Nachbesserung oder direkte manuelle Kontur-Bearbeitung („✎ Kontur“: Punkte verschieben, per Klick auf die Linie einfügen und per Doppelklick oder Shift+Klick löschen — alles inkl. Vorschau-Zoom bis 1200 % per Mausrad/Regler, „⤢ Groß“-Ansicht, Verschieben mit rechter Maustaste und Undo/Redo mit ↶/↷ oder Strg+Z/Y) verfeinern. Im interaktiven Ausschnitt-Editor lässt sich das Motiv per Ziehen und Mausrad/Zoom-Regler exakt in vorgegebene Formen einpassen; das optionale Vorschaubild auf dem Tisch wird ebenfalls auf die gewählte Kontur geclippt.',
          'Teileanzahl: Stelle per Schieberegler die gewünschte Größe ein. Die maximale Teilezahl richtet sich nach der effektiven Bildauflösung (mindestens 50 px pro Teil) sowie der absoluten Obergrenze von 10.000 Teilen und wird beim Wechsel der Außenform oder des Bildausschnitts automatisch neu berechnet. Die Auflösungsanzeige informiert dich zusätzlich, ob die Bildschärfe für die gewählte Teilezahl ausreicht.',
          'Optionen: „Im Raster anordnen“ legt die Teile ordentlich nebeneinander statt auf einen Haufen; „Teile zufällig drehen“ erhöht den Schwierigkeitsgrad.',
        ],
      },
      {
        heading: 'Teile zusammensetzen',
        paragraphs: [
          'Ziehe Teile mit gedrückter linker Maustaste aneinander. Passen zwei benachbarte Teile in Position und Drehung zusammen, rasten sie beim Loslassen mit einem Klick-Geräusch automatisch zu einer Gruppe zusammen. Wird das letzte Teil eingefügt, richtet sich das fertige Puzzle sanft auf, fährt mittig ins Bild, lässt kurz einen dezenten Lichtschimmer ohne Schnittlinien über das Motiv gleiten und spielt einen warmen Abschluss-Akkord.',
        ],
        tip: 'Ziehst du ein Teil oder eine Box an den Rand des Browserfensters, scrollt die Spielfläche automatisch in diese Richtung mit.',
      },
    ],
  },
  {
    id: 'controls',
    icon: '🖱️',
    title: 'Maus & Tastatur',
    subtitle: 'Alle Gesten, Ansichtsfunktionen und Tastenkürzel',
    keywords: ['maus', 'tastatur', 'kürzel', 'shortcut', 'zoom', 'drehen', 'verschieben', 'auswahl', 'shift', 'strg', 'alt', 'scroll', 'trackpad', 'touchpad', 'mauspad', 'pinch', 'pfeiltasten', 'vorlage', 'referenzbild', 'leertaste', 'darstellung', 'stanzkanten', 'schatten', 'kontaktschatten', 'greifen', 'boxen', 'klickton', 'lautstärke', 'sound', 'ton', 'stumm', 'rückgängig', 'wiederholen', 'undo', 'redo', 'verlauf', 'bildausschnitt', 'ansichtsverlauf', 'merken', 'zurück', 'vor'],
    blocks: [
      {
        heading: 'Maussteuerung',
        shortcuts: [
          {
            keys: ['Linksklick + Ziehen'],
            action: 'Teil, Gruppe oder Box verschieben',
            details: 'Auf freier Fläche verschiebt Linksklick + Ziehen die gesamte Ansicht.',
          },
          {
            keys: ['Doppelklick'],
            action: 'Sortierbox benennen',
            details: 'Auf dem farbigen Box-Badge (oder Namensfähnchen) einer Box auf der Spielfläche.',
          },
          {
            keys: ['Mausrad'],
            action: 'Teil drehen / Zoomen',
            details: 'Über einem Teil (oder beim Ziehen) dreht das Mausrad in 32 Schritten (11,25°); auf Touchpads weich gesammelt. Über freier Fläche zoomt es auf den Mauszeiger.',
          },
          {
            keys: ['Strg', 'Mausrad'],
            action: 'Immer zoomen',
            details: 'Zoomt auch direkt über einem Puzzleteil – unterstützt auf Touchpads auch Zwei-Finger-Pinch-to-Zoom.',
          },
          {
            keys: ['Alt', 'Mausrad'],
            action: 'Fein zoomen',
            details: 'Zoomt in besonders kleinen, präzisen Stufen.',
          },
          {
            keys: ['Rechtsklick + Ziehen'],
            action: 'Spielfläche verschieben (Pan)',
            details: 'Funktioniert überall – auch während du ein Teil mit der linken Maustaste hältst.',
          },
          {
            keys: ['Strg', 'Linksklick + Ziehen'],
            action: 'Spielfläche verschieben',
            details: 'Alternative zum Rechtsklick, ohne versehentlich Teile oder Boxen zu greifen.',
          },
          {
            keys: ['Shift', 'Linksklick'],
            action: 'Mehrfachauswahl umschalten',
            details: 'Fügt einzelne Teile zur Auswahl hinzu oder entfernt sie wieder (alternativ: Mittelklick).',
          },
          {
            keys: ['Shift', 'Ziehen'],
            action: 'Auswahlrechteck aufziehen',
            details: 'Markiert alle umschlossenen Teile auf einmal (alternativ: Mittelklick + Ziehen).',
          },
        ],
      },
      {
        heading: 'Tastenkürzel',
        shortcuts: [
          {
            keys: ['1', '–', '9', 'A', '–', 'Z'],
            action: 'In Sortierbox 1–9 oder A–Z verschieben',
            details: 'Verschiebt das Teil unter dem Mauszeiger oder alle aktuell ausgewählten Teile in die gewählte Box (Zusatzboxen A–Z nach Hinzufügen über „+“).',
          },
          {
            keys: ['0'],
            action: 'Aus Box lösen',
            details: 'Legt das Teil unter dem Mauszeiger oder die Auswahl zurück auf die freie Spielfläche.',
          },
          {
            keys: ['Strg', 'Z'],
            action: 'Rückgängig',
            details: 'Macht den letzten Schritt (Verschieben, Drehen, Einrasten, Box-Wechsel) rückgängig.',
          },
          {
            keys: ['Strg', 'Y'],
            action: 'Wiederholen',
            details: 'Stellt einen rückgängig gemachten Schritt wieder her (alternativ: Strg + Umschalt + Z).',
          },
          {
            keys: ['Strg', '←'],
            action: 'Vorheriger Bildausschnitt',
            details: 'Springt sanft zum vorherigen Bildausschnitt im Ansichtsverlauf. Sprünge über „Alles“, „1:1“ und Sortierboxen werden automatisch aufgezeichnet – ein mit der Maus gehaltenes Teil oder eine Box kann dabei direkt mitgenommen werden.',
          },
          {
            keys: ['Strg', '→'],
            action: 'Nächster Bildausschnitt',
            details: 'Wechselt im Ansichtsverlauf wieder sanft nach vorn (funktioniert ebenfalls mit gehaltenem Teil oder gehaltener Box).',
          },
          {
            keys: ['Strg', '↓'],
            action: 'Bildausschnitt merken',
            details: 'Speichert die aktuelle Kameraposition explizit im Ansichtsverlauf, z. B. bevor du frei verschiebst oder zoomst.',
          },
          {
            keys: ['Strg', 'S'],
            action: 'Sofort speichern',
            details: 'Speichert den aktuellen Spielstand sofort lokal im Browser.',
          },
          {
            keys: ['Strg', 'V'],
            action: 'Bild aus Zwischenablage',
            details: 'Öffnet ein kopiertes Bild direkt im „Neues Puzzle“-Dialog.',
          },
          {
            keys: ['F1'],
            action: 'Online-Hilfe öffnen',
            details: 'Alternativ öffnet auch die Taste „?“ diese Hilfe.',
          },
          {
            keys: ['←', '→'],
            action: 'Teil drehen (11,25°)',
            details: 'Dreht das Teil unter dem Mauszeiger oder beim Ziehen (mit Shift: 90°-Schritte) – ideal fürs Touchpad.',
          },
          {
            keys: ['+', '−'],
            action: 'Hinein- / Herauszoomen',
            details: 'Zoomt auf den Mauszeiger bzw. die Bildmitte.',
          },
          {
            keys: ['Leertaste'],
            action: 'Vorlagebild ein-/ausblenden',
            details: 'Öffnet oder schließt das schwebende Vorlagebild auf der Spielfläche.',
          },
          {
            keys: ['Esc'],
            action: 'Dialog schließen / Ablegemodus beenden',
            details: 'Schließt geöffnete Fenster oder deaktiviert den aktiven Box-Ablegemodus.',
          },
        ],
      },
      {
        heading: 'Ansicht in der Werkzeugleiste',
        bullets: [
          'Statistik: Öffnet das Statistik-Fenster mit aktiver Spielzeit, Verlaufsdiagramm, Tempo, Aktionszählern, Durchläufen & Bestzeiten sowie einer Gesamtübersicht aller Puzzles. Auch der Live-Timer in der Statusleiste öffnet direkt die Statistik.',
          'Rückgängig / Wiederholen: Über die beiden Pfeil-Buttons links in der Werkzeugleiste (oder Strg+Z / Strg+Y) kannst du bis zu 1000 Schritte – inklusive Verschieben, Drehen, Einrasten und Sortieren in Boxen – rückgängig machen und wiederherstellen.',
          'Alles: Passt den Zoom so an, dass alle freien Teile und belegten Boxen vollständig sichtbar sind.',
          '1:1: Setzt den Zoom exakt auf die Originalgröße (100 %) rund um die Bildschirmmitte.',
          'Ansichtsverlauf (Vorheriger Bildausschnitt / Nächster Bildausschnitt / Bildausschnitt merken): Die drei Buttons neben „Vorlage“ (oder Strg+←, Strg+→, Strg+↓) wechseln sanft zwischen bis zu 50 gespeicherten Bildausschnitten der aktuellen Sitzung. Sprünge über „Alles“, „1:1“ und die Box-Buttons werden automatisch erfasst; mit dem Lesezeichen-Symbol merkst du dir eine Position vor manuellem Verschieben. Ein mit der Maus gehaltenes Teil oder eine Box fährt beim Zurück-/Vorspringen einfach mit.',
          'Vorlage: Blendet ein frei verschieb- und skalierbares Vorlagebild (Schachteldeckel) auf der Spielfläche ein – inklusive Zoom per Mausrad oder Doppelklick und Ausschnitt-Kontur bei Holzschnitt-Formen (auch über die Leertaste). Beim Skalieren bleibt das Seitenverhältnis standardmäßig erhalten und lässt sich über den Button in der Titelleiste der Vorlage umschalten.',
          'Darstellung: Öffnet das schwebende Darstellungsfenster für Puzzleteile & Effekte (plastische Stanzkanten, sichtbare Schnittkanten/Teiledicke, Kontaktschatten liegender Teile, Schatten beim Greifen (angehobene Teile & Boxen), Lift-Animation beim Anheben/Absetzen), Tisch & Sortierboxen (farbige Sortierbox-Flächen, Box-Namen auf Spielfläche, Tischbeleuchtung/Vignette, Auto-Kontrast bei neuen Puzzles, „Sortierboxen & Farben…“ und „Standard“ zum Zurücksetzen) sowie Sprache (sofortiges Umschalten zwischen Deutsch und English).',
          'Unterlage: Öffnet die Auswahl für Tischoberflächen (Filz-Varianten, Schneidematte, Schieferstein, Holz, Kork, Leinen, Travertin, Aquarellpapier oder Einfarbig mit Farbwähler) sowie den Button „Auto-Kontrast für aktuelles Bild“. Die gewählte Unterlage wird zusammen mit jedem Puzzle gespeichert.',
          'Auto-Save: Über das Disketten-Symbol in der Werkzeugleiste schaltest du das automatische Speichern direkt ein oder aus (die Einstellung wird lokal gespeichert). Ein Klick auf die Statusanzeige daneben („✓ Auto“, Countdown, „Speichern“ oder „Aus“) speichert den aktuellen Spielstand sofort.',
          'Klickton: Über das Lautsprecher-Symbol in der Werkzeugleiste schaltest du den Klickton beim Zusammenfügen direkt ein oder aus. Ein Klick auf die Prozentanzeige daneben öffnet den Lautstärkeregler (0–100 %) inkl. „Klick testen“-Button; die Einstellung wird lokal gespeichert.',
        ],
      },
    ],
  },
  {
    id: 'boxes',
    icon: '📦',
    title: 'Sortierboxen',
    subtitle: 'Teile in farbigen Boxen (1–9, A–Z) organisieren',
    keywords: ['box', 'boxen', 'sortieren', 'ablegen', 'drop', 'mittelklick', 'doppelklick', 'farbe', 'farben', 'name', 'namen', 'umbenennen', 'entfernen', 'löschen', '0', '1', '9', '+', 'a', 'z', 'buchstaben', 'hinzufügen', 'vorschau', 'hover'],
    blocks: [
      {
        heading: 'Wie Sortierboxen funktionieren',
        paragraphs: [
          'Jigsaw Workshop startet mit 9 farblich gekennzeichneten Sortierboxen (1–9) sowie der freien Spielfläche (0). Über den „+“-Button am Ende der Boxenleiste kannst du bei Bedarf weitere Boxen mit Buchstaben (A, B, C, … bis Z) hinzufügen. Damit kannst du z. B. Randteile, Himmel, Gebäude oder bestimmte Farben sauber trennen.',
        ],
        bullets: [
          'Weitere Boxen hinzufügen (+): Klicke rechts neben den Box-Buttons auf „+“, um eine neue Sortierbox (A, B, C, … bis maximal Z) anzulegen. Zusätzliche Boxen bleiben automatisch im Spielstand (.jgw / .jgwz) gespeichert.',
          'Box-Namen, Farben & Entfernen: Doppelklicke auf das farbige Box-Badge (oder Namensfähnchen) einer Box auf der Spielfläche, um sie schnell zu benennen oder umzubenennen. Über „Darstellung → Sortierboxen & Farben…“ passt du außerdem Box-Farben und Deckkraft global an, vergibst Namen für alle Boxen oder entfernst leere Zusatzboxen (A–Z). Über „Box-Namen auf Spielfläche“ im Darstellungsmenü schaltest du die Namensfähnchen neben den Box-Badges ein oder aus.',
          'Einsortieren per Taste: Bewege den Mauszeiger über ein Teil (oder markiere mehrere Teile per Mehrfachauswahl) und drücke eine Zahlentaste 1 bis 9 bzw. eine Buchstabentaste A bis Z für hinzugefügte Zusatzboxen.',
          'Aus Box herausnehmen: Drücke 0 über einem Teil (oder einer Auswahl), um es zurück auf die freie Fläche zu legen.',
          'Ganze Box verschieben: Klicke mit links auf den freien Hintergrund innerhalb einer Box und ziehe sie an eine beliebige Stelle.',
          'Schnell zu einer Box springen: Oben in der Werkzeugleiste sind alle Box-Buttons (0–9 sowie hinzugefügte Boxen A–Z) in fester Reihenfolge sichtbar. Gefüllte Boxen sind vollfarbig dargestellt, leere Boxen dezent mit gestricheltem Rand. Ein Linksklick auf eine gefüllte Box zoomt direkt auf den jeweiligen Bereich.',
          'Vorschau beim Überfahren: Fahre mit der Maus über einen Box-Button (0–9 oder A–Z) in der Werkzeugleiste, um eine Vorschau des Box-Inhalts samt Teileanzahl einzublenden – ohne deine aktuelle Ansicht zu verlassen.',
        ],
      },
      {
        heading: 'Schnell-Ablegemodus (Drop-Target)',
        paragraphs: [
          'Wenn du viele Teile hintereinander in dieselbe Box sortieren möchtest, aktiviere den Ablegemodus:',
        ],
        bullets: [
          'Aktivieren: Rechtsklick, Alt+Linksklick oder Mittelklick auf einen Box-Button (0–9 oder A–Z, auch auf leere Boxen) in der Werkzeugleiste oder direkt auf das farbige Nummern-/Buchstaben-Badge einer Box auf der Spielfläche.',
          'Anwenden: Der aktive Button und die Zielbox leuchten mit gelbem Rahmen, und der Mauszeiger auf der Spielfläche zeigt ein farbiges Badge der Zielbox. Jedes Teil, das du jetzt anklickst oder verschiebst, landet beim Loslassen automatisch in dieser Box (bei „0“ wird es aus seiner Box gelöst) – passt es jedoch an ein anderes Teil, rastet es zuerst dort ein und wird nicht in die Box verschoben.',
          'Einmal überspringen: Halte beim Loslassen Strg gedrückt, um ein Teil normal abzulegen, ohne den Modus zu verlassen.',
          'Beenden: Erneuter Rechtsklick, Alt+Linksklick oder Mittelklick auf den aktiven Button/das Badge oder Drücken von Esc beendet den Modus.',
        ],
        tip: 'Kombiniere Mehrfachauswahl (Shift + Ziehen) mit den Tasten 1–9 und A–Z, um ganze Bereiche in einem Schritt zu sortieren.',
      },
    ],
  },
  {
    id: 'library',
    icon: '💾',
    title: 'Bibliothek & Speichern',
    subtitle: 'Auto-Save, Verwaltung, Export und Import',
    keywords: ['speichern', 'autosave', 'bibliothek', 'export', 'import', 'jgwz', 'jgw', 'backup', 'löschen', 'umbenennen', 'indexeddb'],
    blocks: [
      {
        heading: 'Automatisches Speichern',
        paragraphs: [
          'Dein Fortschritt wird automatisch lokal im Browser (IndexedDB) gesichert. Du musst nichts manuell hochladen und benötigst kein Benutzerkonto.',
        ],
        bullets: [
          'Ein-/Ausschalten: Über das Disketten-Symbol rechts in der Werkzeugleiste kannst du Auto-Save jederzeit deaktivieren oder wieder aktivieren. Ist Auto-Save ausgeschaltet, speichert Jigsaw Workshop nicht automatisch im Hintergrund und warnt vor ungespeicherten Änderungen beim Schließen des Tabs oder beim Wechseln des Puzzles.',
          'Bei aktivem Auto-Save startet 30 Sekunden nach deiner ersten ungespeicherten Änderung automatisch ein Speichervorgang (rechts in der Leiste als Countdown sichtbar). Beim Fertigstellen, Tab-Wechsel oder Schließen der Seite wird ebenfalls automatisch gesichert.',
          'Sofort speichern: Klicke auf die Statusanzeige neben dem Disketten-Symbol („In … s“, „Speichern“, „✓ Auto“ oder „Aus“) oder drücke Strg+S, um jederzeit manuell zu speichern.',
          'Beim nächsten Öffnen von Jigsaw Workshop wird automatisch dein zuletzt gespieltes Puzzle geladen.',
        ],
      },
      {
        heading: 'Puzzle-Bibliothek verwalten',
        paragraphs: [
          'Über „Bibliothek“ greifst du auf alle gespeicherten Puzzles und Bilder zu:',
        ],
        bullets: [
          'Meine Puzzles: Suche nach Namen, Urhebern oder Stanzform/Vorlage, filtere nach „In Arbeit“ oder „Fertig“ und sortiere nach zuletzt gespielt, Name oder Fortschritt. Auf gespeicherten Puzzles zeigt ein klickbares Badge die verwendete Stanzform (Vorlage, Whimsy-Thema, Außenform) und öffnet die exakten Einstellungen im Stanzform-Editor.',
          'Aktionen pro Puzzle: „Spielen“ lädt den Stand, „↻“ startet dasselbe Puzzle mit exakt den gleichen Teilen neu, „Neu“ startet dasselbe Bild mit neuer Teilezahl/Stanzform, „✎“ benennt um, „Export“ lädt eine .jgwz-Datei herunter und „Löschen“ entfernt das Puzzle.',
          'Ladefortschritt bei großen Puzzles: Beim Öffnen, Erstellen, Importieren oder Neu-Mischen großer Puzzles zeigt ein Lade-Overlay den aktuellen Fortschritt (Teile- und Grafikaufbau) an, während die Oberfläche reaktionsfähig bleibt.',
          'Meine Bilder: Übersicht aller gespeicherten Bilder inkl. Auflösung und Wiederverwendung für neue Puzzles.',
          'Speicheranzeige: Oben im Bibliotheksfenster siehst du, wie viel lokalen Browser-Speicher deine Puzzles belegen.',
        ],
      },
      {
        heading: 'Dateiformate (.jgwz und .jgw)',
        bullets: [
          '.jgwz (Empfohlen): Enthält Spielstand, Originalbild, Kameraposition, Stanzform-Einstellungen sowie Spielstatistik & Durchläufe in einer einzigen Datei – ideal für Backups oder zum Weiterspielen auf einem anderen Gerät.',
          '.jgw (Klassisch): Enthält nur den Spielstand ohne eingebettetes Bild. Beim Import sucht Jigsaw Workshop das zugehörige Bild automatisch in deiner Bibliothek oder fragt nach der Bilddatei.',
          'Einfacher Import: Ziehe .jgwz-, .jgw- oder Bilddateien einfach irgendwo ins Browserfenster – oder nutze „Import (.jgwz / .jgw)…“ in der Bibliothek.',
        ],
        tip: 'Beim Import einer .jgw-Datei kannst du die .jgw-Datei und das zugehörige Bild gleichzeitig markieren und zusammen ins Fenster ziehen.',
      },
    ],
  },
  {
    id: 'styles',
    icon: '🧩',
    title: 'Stanzformen & Extras',
    subtitle: 'Form-Editor, .jpt-Vorlagen und erweiterte Optionen',
    keywords: ['stanzform', 'stil', 'editor', 'jpt', 'svg', 'alpha', 'transparenz', 'freigestellt', 'freistellen', 'grabcut', 'sam', 'ki', 'toleranz', 'pinsel', 'kontur', 'birkenholz', 'rest-hintergrund', 'außenform', 'silhouetten', 'ausschnitt', 'classic', 'woodcut', 'one point', 'standard', 'varied', 'regular', 'slender', 'wavy', 'ornate', 'whimsies', 'whimsy-thema', 'thema', 'figurenteile', 'voronoi', 'holzschnitt', 'doppel-öhrchen', 'ohne öhrchen', 'öhrchen', 'vorlage', 'einfach', 'erweitert', 'verbund', '2x2', '3x3', 'cheat', 'hinweis', 'ränder', 'ausrichten', 'farben', 'perf', 'debug', 'bounds', 'bounding circle', 'bounding box', 'freerectangles', 'wireframe', 'drahtgitter', 'dreiecksnetz', 'unterlage', 'hintergrund', 'filz', 'holz', 'leinen', 'vignette', 'kontaktschatten', 'schatten', 'lift', 'animation', 'schnittkanten', 'teiledicke', 'kontrast'],
    blocks: [
      {
        heading: 'Stanzform-Editor (.jpt)',
        paragraphs: [
          'Über den Button „Form…“ im „Neues Puzzle“-Dialog kannst du die Geometrie der Puzzleteile frei gestalten:',
        ],
        bullets: [
          'Vorlage & Ansichtsmodus: Wähle direkt eine eingebaute Vorlage als Ausgangspunkt (auch bequem per Mausrad über dem Auswahlfeld) und wechsle zwischen „Einfach“ (kompakte Regler für Kantenverlauf, Nasengröße, Unregelmäßigkeit, Einschnürung & Variation) und „Erweitert“ (alle Feinparameter inkl. Von–Bis-Bereichsreglern und Algorithmus-Wahl Classic / Woodcut / One Point sowie optionalen Whimsy-Figurenteilen mit Whimsy-Thema im freien Voronoi-Netz). Bei Holzschnitt-Stilen (Woodcut, Ornate, Whimsies) stehen in beiden Modi zusätzlich Regler für „Doppel-Öhrchen“ und „Ohne Öhrchen“ (Kanten ohne Nase) bereit; zudem nutzen sie automatisch eine dunkle Laser-Holzkante und einen hölzernen Klickton.',
          'Live-Vorschau: Schalte zwischen „3×3 Verbund“ (Standard, inkl. vollständigem Mittelteil), „2×2 Verbund“ und „Einzelteil“ um. Fährst du über einen Regler, wird der betroffene Bereich direkt in der Vorschau hervorgehoben.',
          'Vorlagen teilen: Mit „Export .jpt“ speicherst du deine eigene Stanzform als XML-Datei, mit „Import .jpt“ lädst du bestehende Vorlagen.',
          'Sicher testen: „Neu würfeln“ zeigt eine neue Zufallsvariante, „Standard“ setzt den Entwurf zurück. Änderungen gelten erst nach „Übernehmen“ – „Abbrechen“ verwirft den Entwurf, ohne Vorlagen zu verändern.',
          'Gespeicherte Form-Einstellungen: Beim Erstellen werden der Name der Vorlage sowie alle Parameter aus dem Form-Editor mit dem Puzzle gespeichert. In der Bibliothek oder Statistik kannst du sie später jederzeit einsehen und im Stanzform-Editor erneut öffnen, übernehmen oder als .jpt exportieren.',
        ],
      },
      {
        heading: 'Erweiterte Hilfsmittel (URL-Optionen)',
        paragraphs: [
          'Jigsaw Workshop unterstützt optionale URL-Parameter für zusätzliche Hilfs- und Analysefunktionen. Hänge sie einfach an die Adresse im Browser an:',
        ],
        bullets: [
          '?lang=de / ?lang=en – Überschreibt die Sprache der Oberfläche und Online-Hilfe für die aktuelle Sitzung (ohne die gespeicherte Sprachauswahl zu ändern).',
          '?cheat – Blendet zusätzliche Werkzeuge in der Leiste ein: „Hinweis“ (markiert ein passendes Paar), „Ränder → 9“ (sortiert alle Randteile in Box 9), „Ausrichten“ (dreht alle Teile gerade), „Form-Editor“, „Farben“ (Hintergrund- und Boxfarben inkl. Transparenz), „Bild“ (halbtransparente Vorlage im Hintergrund) und „Nachbarn“.',
          '?perf – Zeigt unten rechts ein kleines Leistungs-Overlay mit FPS, CPU-Zeit und Draw-Calls pro Frame.',
          '?debug – Aktiviert den Debug-Modus und blendet den Button „Debug“ in der Werkzeugleiste ein. Darüber lassen sich alle Overlays einzeln ein- und ausschalten: Bounding Circle (rot), Polygon-Bounds (grün), Clip-Bounds (blau), Raster-Bounds (gelb), freie Rechtecke (FreeRectangles) der Sortierboxen sowie die Ziel-Rechtecke beim Ziehen eines Teils (Cyan). Zusätzlich gibt es drei unabhängige Wireframe-Modi: Puzzleteile (Dreiecksnetz samt Kontur statt Textur), plastische Stanzkanten (orange) und extrudierte 2,5D-Schnittkanten (magenta).',
        ],
        tip: 'Die Parameter lassen sich auch kombinieren, z. B. ?cheat&perf&debug.',
      },
    ],
  },
  {
    id: 'stats',
    icon: '📊',
    title: 'Statistik & Erneut spielen',
    subtitle: 'Spielzeit, Verlauf, Bestzeiten und exakt gleiche Teile wiederholen',
    keywords: ['statistik', 'zeit', 'timer', 'lösungszeit', 'verlauf', 'diagramm', 'tempo', 'bestzeit', 'durchlauf', 'nochmal', 'wiederholen', 'gleiche teile', 'neu mischen', 'kopie', 'übersicht'],
    blocks: [
      {
        heading: 'Spielstatistik & Live-Timer',
        paragraphs: [
          'Klicke in der Werkzeugleiste auf „Statistik“ oder direkt auf den Timer in der Statusleiste, um die Auswertung für das aktuelle Puzzle oder die Gesamtübersicht über alle gespeicherten Puzzles zu öffnen.',
        ],
        bullets: [
          'Aktive Spielzeit: Die Zeit läuft nur, während du tatsächlich im geöffneten Tab spielst. Sie pausiert automatisch bei Tab-Wechsel, geöffneten Dialogen, Fensterverlust oder nach 60 Sekunden ohne Maus-/Tastaturaktivität.',
          'Verlaufsdiagramm: Zeigt deinen Fortschritt (0–100 %) über die aktive Spielzeit. Hast du das Puzzle bereits früher mit denselben Teilen gelöst, wird deine bisherige Bestzeit als gestrichelte Vergleichslinie eingeblendet.',
          'Kennzahlen: Erfasst werden Lösungszeit, Tempo (Verbindungen pro Minute & Ø Sekunden je Verbindung), Verbindungen, Züge, Drehungen, Box-Sortierungen, Rückgängig-Schritte, Sitzungen sowie – sofern genutzt – verwendete Hilfen. Außerdem werden bei neueren Puzzles die gespeicherten Einstellungen aus „Stanzform & Form-Editor“ samt Direktlink in den Form-Editor angezeigt.',
          'Bestzeit & Gesamtübersicht: Alle abgeschlossenen Durchläufe eines Puzzles werden gespeichert und nach Bestzeit markiert. Im Tab „Gesamtübersicht“ siehst du die gesamte Spielzeit, gelöste Durchläufe und Teile über deine ganze Bibliothek.',
        ],
      },
      {
        heading: 'Mit exakt den gleichen Teilen noch einmal spielen',
        paragraphs: [
          'Du kannst jedes Puzzle mit exakt denselben Stanzformen, Whimsies oder Außenformen erneut legen — etwa um deine eigene Bestzeit zu schlagen:',
        ],
        bullets: [
          'Starten: Klicke in der Bibliothek auf „↻“ neben einem Puzzle oder in der Statistik auf „↻ Nochmal spielen (gleiche Teile)“.',
          'Optionen: Wähle, ob die Teile wieder im Raster angeordnet und zufällig gedreht werden sollen.',
          'Zurücksetzen vs. Kopie: Standardmäßig werden alle Teile getrennt, aus den Boxen gelöst und neu gemischt; ein abgeschlossener Durchlauf samt Bestzeit bleibt dabei in der Statistik erhalten. Mit „Als neue Kopie in Bibliothek speichern“ erstellst du stattdessen einen eigenen Eintrag und behältst den bisherigen Spielstand unverändert.',
        ],
        tip: 'Exportiere ein Puzzle als .jgwz-Datei, um auch deine Lösungszeiten und Bestzeiten zu sichern oder mitzunehmen.',
      },
    ],
  },
  {
    id: 'faq',
    icon: '❓',
    title: 'Häufige Fragen',
    subtitle: 'Datenschutz, Browser-Speicher und Problemlösungen',
    keywords: ['faq', 'frage', 'datenschutz', 'privat', 'offline', 'weg', 'webgl', 'groß', 'auflösung', 'sound', 'ton'],
    blocks: [
      {
        heading: 'Werden meine eigenen Bilder hochgeladen?',
        paragraphs: [
          'Nein. Alle eigenen Bilder und Spielstände werden ausschließlich lokal in deinem Browser (IndexedDB) gespeichert und verlassen niemals dein Gerät. Eine Internetverbindung wird nur benötigt, wenn du die lizenzfreie Bildsuche (Wikimedia Commons, SMK, NASA, Pexels, Pixabay) oder das optionale KI-Freistellen (SAM) verwendest.',
        ],
      },
      {
        heading: 'Warum sollte ich wichtige Puzzles als .jgwz exportieren?',
        paragraphs: [
          'Da Spielstände im lokalen Browser-Speicher liegen, können sie verloren gehen, wenn Browserdaten/Websitedaten gelöscht werden oder du den Browser bzw. das Gerät wechselst. Mit dem .jgwz-Export in der Bibliothek erstellst du jederzeit eine vollständige Sicherungskopie.',
        ],
      },
      {
        heading: 'Warum ist die maximale Teilezahl bei manchen Bildern begrenzt?',
        paragraphs: [
          'Sehr große Bilder werden automatisch an die maximale WebGL-Texturgröße deiner Grafikkarte angepasst. Die Auflösungsanzeige beim Erstellen zeigt dir direkt an, wie viele Pixel pro Puzzleteil zur Verfügung stehen, damit das Motiv gut erkennbar bleibt.',
        ],
      },
      {
        heading: 'Ein Teil lässt sich nicht einrasten – woran liegt das?',
        paragraphs: [
          'Prüfe die Drehung des Teils: Zwei Teile verbinden sich nur, wenn sie nahezu denselben Drehwinkel haben. Drehe das Teil mit dem Mausrad, bis es exakt ausgerichtet ist, und schiebe es dann an den passenden Nachbarn.',
        ],
      },
    ],
  },
];

export const HELP_SECTIONS_EN: readonly HelpSection[] = [
  {
    id: 'quickstart',
    icon: '🚀',
    title: 'Quick Start',
    subtitle: 'Your first puzzle in just a few seconds',
    keywords: ['start', 'new', 'image', 'wikimedia', 'smk', 'nasa', 'pexels', 'pixabay', 'api key', 'museum', 'sample', 'paste', 'drag', 'drop', 'pieces', 'language'],
    blocks: [
      {
        heading: 'Create a new puzzle',
        paragraphs: [
          'Click “New…” in the top-left toolbar to start a puzzle. You can choose from three image sources:',
        ],
        bullets: [
          'Your Image: Pick a file (JPEG, PNG, WebP, AVIF) from your device, drag it straight into the browser window, or paste an image from your clipboard with Ctrl+V.',
          'Free Images: Choose between Wikimedia Commons, SMK Art Museum (CC0), NASA / Space (Public Domain via Wikimedia), and optional Pexels / Pixabay (using your own free API key stored exclusively in your browser). Search by keyword or topic chips, shuffle for fresh random selections, and filter by minimum piece resolution, orientation, and quality flags.',
          'Saved Images & Samples: Restart with a previously loaded image or launch the built-in sample photo (Autumn in Québec) right away.',
        ],
      },
      {
        heading: 'Configure your puzzle',
        paragraphs: [
          'After picking an image, customize the puzzle to your liking:',
        ],
        bullets: [
          'Name: Enter any title for your local library.',
          'Style / Cut: Pick one of the built-in cut styles (e.g. Standard, Varied, Woodcut, Whimsies, Octagon, Triangles) and preview pieces live. With whimsies enabled, choose a whimsy theme per puzzle. Click “↻ New” to reroll sample shapes or “Shape…” to customize the cut in the Shape Editor.',
          'Outer shape (woodcut): For woodcut styles, choose a decorative silhouette (Circle, Oval, Heart, Star, Owl, Bear, Butterfly, Pine Tree, Crescent Moon) or load a custom closed .svg contour. Transparent PNG/WebP images automatically detect alpha contours. Regular photos support built-in subject cutout (Fast color flood, GrabCut, or optional on-demand SAM AI segmentation) with tolerance, smoothing, margin, brush/point refinement, manual contour editing, zoom up to 1200%, pan, and undo/redo.',
          'Piece count: Drag the slider to pick your size. The maximum adapts to image resolution (at least 50 px per piece) up to 10,000 pieces and updates whenever you change the shape or crop.',
          'Options: “Arrange in a grid” lays pieces neatly side by side; “Randomly rotate pieces” adds extra challenge.',
        ],
      },
      {
        heading: 'Assemble pieces',
        paragraphs: [
          'Drag pieces together with the left mouse button. When two neighbors match in position and rotation, they snap together on release with a subtle click sound. Completing the last connection smoothly uprights and centers the finished puzzle with a gentle light sweep and warm chord.',
        ],
        tip: 'Dragging a piece or box to the edge of the window automatically scrolls the board.',
      },
    ],
  },
  {
    id: 'controls',
    icon: '🖱️',
    title: 'Mouse & Keyboard',
    subtitle: 'All gestures, view controls, and keyboard shortcuts',
    keywords: ['mouse', 'keyboard', 'shortcut', 'zoom', 'rotate', 'pan', 'select', 'shift', 'ctrl', 'alt', 'scroll', 'trackpad', 'touchpad', 'pinch', 'arrows', 'reference', 'space', 'display', 'language', 'bevels', 'shadows', 'sound', 'click', 'volume', 'mute', 'undo', 'redo', 'history', 'view history', 'bookmark', 'previous view', 'next view'],
    blocks: [
      {
        heading: 'Mouse controls',
        shortcuts: [
          {
            keys: ['Left-click + Drag'],
            action: 'Move piece, group, or box',
            details: 'Dragging empty background space pans the entire board.',
          },
          {
            keys: ['Double-click'],
            action: 'Rename sorting box',
            details: 'Double-click the colored box badge (or name tag) on the board.',
          },
          {
            keys: ['Mouse wheel'],
            action: 'Rotate piece / Zoom board',
            details: 'Over a piece (or while dragging), rotates in 32 steps (11.25°); smoothly accumulated on touchpads. Over empty space, zooms toward the cursor.',
          },
          {
            keys: ['Ctrl', 'Wheel'],
            action: 'Always zoom',
            details: 'Zooms even directly over a puzzle piece — also supports two-finger pinch-to-zoom on touchpads.',
          },
          {
            keys: ['Alt', 'Wheel'],
            action: 'Fine zoom',
            details: 'Zooms in smaller, precise increments.',
          },
          {
            keys: ['Right-click + Drag'],
            action: 'Pan board',
            details: 'Works anywhere — even while holding a piece with the left button.',
          },
          {
            keys: ['Ctrl', 'Left-click + Drag'],
            action: 'Pan board',
            details: 'Alternative pan gesture that avoids grabbing pieces or boxes.',
          },
          {
            keys: ['Shift', 'Left-click'],
            action: 'Toggle multi-select',
            details: 'Adds or removes individual pieces from the selection (middle-click works too).',
          },
          {
            keys: ['Shift', 'Drag'],
            action: 'Box selection rectangle',
            details: 'Selects all enclosed pieces at once (middle-click + drag works too).',
          },
        ],
      },
      {
        heading: 'Keyboard shortcuts',
        shortcuts: [
          {
            keys: ['1', '–', '9', 'A', '–', 'Z'],
            action: 'Move to sorting box 1–9 or A–Z',
            details: 'Moves the hovered piece or all selected pieces into the target box (extra boxes A–Z after adding via “+”).',
          },
          {
            keys: ['0'],
            action: 'Remove from box',
            details: 'Places the hovered or selected pieces back onto the open board.',
          },
          {
            keys: ['Ctrl', 'Z'],
            action: 'Undo',
            details: 'Undoes the last action (move, rotate, snap, box transfer).',
          },
          {
            keys: ['Ctrl', 'Y'],
            action: 'Redo',
            details: 'Redoes an undone action (also Ctrl + Shift + Z).',
          },
          {
            keys: ['Ctrl', '←'],
            action: 'Previous view',
            details: 'Smoothly glides back to the previous view in history. Jumps via “All”, “1:1”, and sorting boxes are recorded automatically — a held piece or box stays under your cursor while jumping.',
          },
          {
            keys: ['Ctrl', '→'],
            action: 'Next view',
            details: 'Smoothly glides forward in the view history (also works while holding a piece or box).',
          },
          {
            keys: ['Ctrl', '↓'],
            action: 'Bookmark view',
            details: 'Explicitly saves the current camera position into the view history before free panning or zooming.',
          },
          {
            keys: ['Ctrl', 'S'],
            action: 'Save now',
            details: 'Immediately saves your current progress locally in your browser.',
          },
          {
            keys: ['Ctrl', 'V'],
            action: 'Paste image from clipboard',
            details: 'Opens a copied image directly in the “New Puzzle” dialog.',
          },
          {
            keys: ['F1'],
            action: 'Open online help',
            details: 'Pressing “?” also opens this help dialog anytime.',
          },
          {
            keys: ['←', '→'],
            action: 'Rotate piece (11.25°)',
            details: 'Rotates the hovered or dragged piece (hold Shift for 90° steps).',
          },
          {
            keys: ['+', '−'],
            action: 'Zoom in / out',
            details: 'Zooms around the cursor or board center.',
          },
          {
            keys: ['Space'],
            action: 'Toggle reference image',
            details: 'Shows or hides the floating reference image panel.',
          },
          {
            keys: ['Esc'],
            action: 'Close dialog / exit drop-target',
            details: 'Closes open dialogs or turns off active box drop-target mode.',
          },
        ],
      },
      {
        heading: 'Toolbar controls',
        bullets: [
          'Stats: Opens play statistics with active time, progress chart, pace, counters, run history & best times, and an overview of all puzzles. Clicking the live timer also opens Stats.',
          'Undo / Redo: Up to 1,000 steps including moves, rotations, snaps, and box transfers (also Ctrl+Z / Ctrl+Y).',
          'All: Fits the camera so all free pieces and filled sorting boxes are visible.',
          '1:1: Resets zoom to exact original size (100%) centered on the viewport.',
          'View history (Previous view / Next view / Bookmark view): The three buttons next to “Reference” (or Ctrl+←, Ctrl+→, Ctrl+↓) smoothly glide between up to 50 views in the current session. Jumps via “All”, “1:1”, and box buttons are recorded automatically; use the bookmark button to save a position before free panning. Any piece or box held with the mouse moves along with you when jumping back or forward.',
          'Reference: Shows a draggable, resizable, zoomable reference image (box lid) clipped to woodcut outer shapes (Space). Aspect ratio lock can be toggled in its header.',
          'Display: Opens the popover for pieces & effects (3D die-cut bevels, visible cut edges, contact shadows, lifted shadows, lift animation), table & sorting boxes (sorting box fills, box names on board, vignette, auto-contrast, “Sorting boxes & colors…”, reset), and Language (switch live between Deutsch and English).',
          'Surface: Choose table surfaces (felt variants, cutting mat, slate, wood, cork, linen, travertine, watercolor paper, or custom solid color) plus “Auto-contrast for current image”. Saved per puzzle.',
          'Auto-save: Click the floppy icon to toggle automatic saving. Click the status button next to it to save immediately (Ctrl+S).',
          'Click sound: Click the speaker icon to mute/unmute snap clicks. Click the percentage next to it to adjust Volume (0–100%) and test the click sound.',
          'Help: Opens this searchable online help dialog (F1 or ?).',
        ],
      },
    ],
  },
  {
    id: 'boxes',
    icon: '📦',
    title: 'Sorting Boxes',
    subtitle: 'Organize pieces in color-coded boxes (1–9, A–Z)',
    keywords: ['box', 'boxes', 'sort', 'drop', 'target', 'middle-click', 'double-click', 'color', 'colors', 'name', 'rename', 'remove', 'delete', '0', '1', '9', 'a', 'z', 'add', 'preview', 'hover'],
    blocks: [
      {
        heading: 'How sorting boxes work',
        paragraphs: [
          'Jigsaw Workshop starts with 9 color-coded sorting boxes (1–9) plus the open board (0). Click the “+” button at the end of the box bar to add extra lettered boxes (A, B, C, … up to Z).',
        ],
        bullets: [
          'Add extra boxes (+): Extra boxes A–Z are saved automatically inside your .jgw / .jgwz file.',
          'Names, colors & removing: Double-click a box badge (or name tag) on the board to rename it quickly. Open “Display → Sorting boxes & colors…” to adjust global box colors/opacity, edit names, or delete empty extra boxes (A–Z).',
          'Move by key: Hover over a piece (or select multiple) and press 1–9 or A–Z for added boxes.',
          'Remove from box: Press 0 over a piece (or selection) to return it to the open board.',
          'Move an entire box: Drag the empty background area inside any box to reposition it.',
          'Jump to a box: Click a filled box button (0–9, A–Z) in the toolbar to zoom straight to it.',
          'Hover preview: Hover any box button in the toolbar to preview its contents and piece count without leaving your view.',
        ],
      },
      {
        heading: 'Quick drop-target mode',
        paragraphs: [
          'When sorting many pieces into the same box, turn on drop-target mode:',
        ],
        bullets: [
          'Activate: Right-click, Alt+left-click, or middle-click any box button (0–9 or A–Z, even empty ones) or a box badge on the board.',
          'Use: The active button and target box highlight in yellow and your cursor displays a colored badge. Every piece you click or drag moves into that box on release (or back to the board for “0”) — unless it snaps to a neighbor first.',
          'Skip once: Hold Ctrl while releasing to drop a piece normally without leaving the mode.',
          'Exit: Right-click, Alt+left-click, or middle-click the active button/badge again, or press Esc.',
        ],
        tip: 'Combine multi-select (Shift + drag) with keys 1–9 and A–Z to sort whole areas in one step.',
      },
    ],
  },
  {
    id: 'library',
    icon: '💾',
    title: 'Library & Saving',
    subtitle: 'Auto-save, puzzle management, export, and import',
    keywords: ['save', 'autosave', 'auto-save', 'library', 'export', 'import', 'jgwz', 'jgw', 'backup', 'delete', 'rename', 'indexeddb'],
    blocks: [
      {
        heading: 'Automatic saving',
        paragraphs: [
          'Progress is stored automatically and locally in your browser (IndexedDB). No upload or account is required.',
        ],
        bullets: [
          'Toggle: Click the floppy icon on the right of the toolbar to pause or resume auto-save. When off, Jigsaw Workshop warns before discarding unsaved changes.',
          'With auto-save enabled, saving starts 30 seconds after your first change (shown as a countdown) and also runs on completion, tab switch, or page close.',
          'Save now: Click the status button beside the floppy icon or press Ctrl+S anytime.',
          'On your next visit, Jigsaw Workshop automatically reopens your last played puzzle.',
        ],
      },
      {
        heading: 'Managing your library',
        paragraphs: [
          'Open “Library” to browse all saved puzzles and images:',
        ],
        bullets: [
          'My Puzzles: Search by title, author, or cut preset, filter by status (“In progress” / “Done”), and sort by recent, name, or progress. Click the cut badge on any card to inspect its exact parameters in the Shape Editor.',
          'Per-puzzle actions: Play, replay exact same pieces (↻), start new from same image, rename (✎), export .jgwz (↓), or delete (🗑).',
          'Loading progress for large puzzles: When opening, creating, importing, or replaying large puzzles, a progress overlay shows live piece and graphics preparation while keeping the interface responsive.',
          'My Images: View all stored images with resolution suitability and start new puzzles from them.',
          'Storage pill: Shows how much local browser storage your library uses.',
        ],
      },
      {
        heading: 'File formats (.jgwz and .jgw)',
        bullets: [
          '.jgwz (Recommended): Bundles save state, original image, camera view, background, box names, cut settings, and play statistics in a single portable file.',
          '.jgw (Classic): Save state only without embedded image. On import, Jigsaw Workshop checks your library first or prompts for the matching image.',
          'Easy import: Drag & drop .jgwz, .jgw, or image files anywhere onto the window — or use “Import (.jgwz / .jgw)…” in the Library.',
        ],
        tip: 'You can select or drop a .jgw file and its matching image together in one step.',
      },
    ],
  },
  {
    id: 'styles',
    icon: '🧩',
    title: 'Cut Styles & Extras',
    subtitle: 'Shape Editor, .jpt presets, and URL options',
    keywords: ['cut', 'style', 'shape editor', 'jpt', 'svg', 'alpha', 'transparency', 'cutout', 'grabcut', 'sam', 'ai', 'contour', 'outer shape', 'classic', 'woodcut', 'one point', 'whimsies', 'whimsy theme', 'voronoi', 'preset', 'simple', 'advanced', 'cheat', 'hint', 'edges', 'align', 'colors', 'image', 'neighbors', 'perf', 'debug', 'lang', 'language', 'wireframe', 'bounds', 'surface', 'vignette', 'shadows'],
    blocks: [
      {
        heading: 'Shape Editor (.jpt)',
        paragraphs: [
          'Click “Shape…” in the “New Puzzle” dialog to customize piece geometry:',
        ],
        bullets: [
          'Presets & modes: Pick any built-in preset and switch between “Simple” (compact sliders for edge curve, tab size, irregularity, neck pinch, variation) and “Advanced” (all min–max range sliders, Classic / Woodcut / One Point algorithms, and optional whimsies with selectable themes). Woodcut styles also expose “Double tabs” and “Tabless edges” and use laser-dark wood rims and wooden click sounds.',
          'Live preview: Toggle between “3×3 Grid”, “2×2 Grid”, and “Single Piece”. Hovering a slider highlights the affected region in the preview.',
          'Share presets: Export your custom cut as .jpt XML or import existing .jpt files.',
          'Safe editing: “Reroll” previews a new random seed, “Default” resets the draft, and changes apply only after clicking “Apply”.',
          'Saved cut configs: Every new puzzle saves its preset name and exact parameters so you can inspect or re-export them later from Library or Stats.',
        ],
      },
      {
        heading: 'Advanced helpers (URL options)',
        paragraphs: [
          'Append optional query parameters to the browser URL to unlock extra helpers or diagnostics:',
        ],
        bullets: [
          '?lang=en / ?lang=de – Overrides the interface and online-help language for the current session without changing your saved preference.',
          '?cheat – Enables helper tools in the toolbar: “Hint” (highlights a matching pair), “Edges → 9” (sorts edge pieces into box 9), “Align” (uprights all pieces), “Shape Editor”, “Colors” (background & box colors with opacity), “Image” (semi-transparent board overlay), and “Neighbors”.',
          '?perf – Displays a compact performance overlay (FPS, CPU frame time, draw calls) in the bottom-right corner.',
          '?debug – Enables the “Debug” popover with individual toggles for bounding circles, polygon/clip/grid bounds, box free rectangles, and wireframe modes for tiles, die-cut bevels, and cut edges.',
        ],
        tip: 'Parameters can be combined, e.g. ?lang=en&cheat&perf&debug.',
      },
    ],
  },
  {
    id: 'stats',
    icon: '📊',
    title: 'Stats & Replay',
    subtitle: 'Play time, progress chart, best times, and exact-piece replay',
    keywords: ['stats', 'statistics', 'time', 'timer', 'progress', 'chart', 'pace', 'best', 'run', 'replay', 'same pieces', 'shuffle', 'copy', 'overview'],
    blocks: [
      {
        heading: 'Play statistics & live timer',
        paragraphs: [
          'Click “Stats” in the toolbar or click the live timer in the status bar to view metrics for the current puzzle or your entire library.',
        ],
        bullets: [
          'Active play time: Runs only while you actively play in the visible tab. Pauses automatically on tab switch, open dialogs, window blur, or after 60 seconds of inactivity.',
          'Progress chart: Plots solved progress (0–100%) over active play time. When replaying the same pieces, your previous best run appears as a dashed comparison line.',
          'Metrics: Tracks solve time, pace (connections/min & avg sec per connection), moves, rotations, box sorts, undos, sessions, helpers used, and saved cut-shape settings.',
          'Best times & overview: All completed runs are recorded and marked with best times. The “Overview” tab summarizes total play time, completed runs, and pieces solved.',
        ],
      },
      {
        heading: 'Replay with the exact same pieces',
        paragraphs: [
          'Replay any puzzle with its exact original cut, whimsies, and outer silhouette to beat your best time:',
        ],
        bullets: [
          'Start: Click “↻” next to a puzzle in the Library or “↻ Play again (same pieces)” inside Stats.',
          'Options: Choose whether to arrange pieces in a grid and randomly rotate them.',
          'Reset vs. copy: Resetting keeps your completed runs and best time in Stats; enable “Save as a new copy in library” to keep the current save untouched.',
        ],
        tip: 'Export a puzzle as .jgwz to back up your solve times and best records too.',
      },
    ],
  },
  {
    id: 'faq',
    icon: '❓',
    title: 'FAQ',
    subtitle: 'Privacy, browser storage, and troubleshooting',
    keywords: ['faq', 'question', 'privacy', 'private', 'offline', 'lost', 'webgl', 'resolution', 'sound', 'audio'],
    blocks: [
      {
        heading: 'Are my own images uploaded anywhere?',
        paragraphs: [
          'No. All local images and saved puzzles live exclusively in your browser (IndexedDB) and never leave your device. An internet connection is only used when searching online image sources (Wikimedia Commons, SMK, NASA, Pexels, Pixabay) or activating optional interactive AI cutout (SAM).',
        ],
      },
      {
        heading: 'Why should I export important puzzles as .jgwz?',
        paragraphs: [
          'Because saves live in local browser storage, clearing site data or switching browsers/devices removes them. Exporting as .jgwz from the Library gives you a complete, portable backup.',
        ],
      },
      {
        heading: 'Why is the maximum piece count limited for some images?',
        paragraphs: [
          'Very large images are automatically scaled to your GPU’s maximum WebGL texture size. The resolution readout shows how many pixels per piece remain so the motif stays crisp and readable.',
        ],
      },
      {
        heading: 'A piece won’t snap together — why?',
        paragraphs: [
          'Check its rotation: two pieces only snap when they share nearly the same angle. Rotate the piece with the mouse wheel (or ← / → keys) until aligned, then move it next to its neighbor.',
        ],
      },
    ],
  },
];

export const HELP_SECTIONS: readonly HelpSection[] = HELP_SECTIONS_DE;

export const HELP_SECTIONS_BY_LOCALE: Record<Locale, readonly HelpSection[]> = {
  de: HELP_SECTIONS_DE,
  en: HELP_SECTIONS_EN,
};

export function getHelpSections(locale: Locale = getLocale()): readonly HelpSection[] {
  return HELP_SECTIONS_BY_LOCALE[locale] ?? HELP_SECTIONS_DE;
}

export class HelpModal {
  private readonly modal = document.getElementById('modal-help')!;
  private readonly navEl = document.getElementById('help-nav')!;
  private readonly contentEl = document.getElementById('help-content')!;
  private readonly searchInput = document.getElementById('help-search') as HTMLInputElement;
  private readonly searchClearBtn = document.getElementById('btn-help-search-clear') as HTMLButtonElement;

  private activeSectionId: string = HELP_SECTIONS_DE[0].id;
  private searchQuery = '';

  constructor(private readonly callbacks?: { onVisibilityChanged?: () => void }) {
    this.initEvents();
    this.renderNav();
    this.renderContent();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  public refreshLocale(): void {
    this.renderNav();
    this.renderContent();
  }

  public open(sectionId?: string): void {
    const sections = getHelpSections();
    if (sectionId && sections.some((s) => s.id === sectionId)) {
      this.activeSectionId = sectionId;
      this.searchQuery = '';
      this.searchInput.value = '';
      this.searchClearBtn.classList.add('hidden');
    }
    this.renderNav();
    this.renderContent();
    this.modal.classList.remove('hidden');
    this.contentEl.scrollTop = 0;
    this.callbacks?.onVisibilityChanged?.();
  }

  public close(): void {
    if (!this.isOpen()) return;
    this.modal.classList.add('hidden');
    this.callbacks?.onVisibilityChanged?.();
  }

  private initEvents(): void {
    this.modal.querySelectorAll('[data-close="modal-help"]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    // Close when clicking outside the modal card
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) {
        this.close();
      }
    });

    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim();
      this.searchClearBtn.classList.toggle('hidden', this.searchQuery.length === 0);
      this.renderNav();
      this.renderContent();
      this.contentEl.scrollTop = 0;
    });

    this.searchClearBtn.addEventListener('click', () => {
      this.searchQuery = '';
      this.searchInput.value = '';
      this.searchClearBtn.classList.add('hidden');
      this.renderNav();
      this.renderContent();
      this.searchInput.focus();
    });
  }

  private matchesQuery(section: HelpSection, query: string): boolean {
    const q = query.toLowerCase();
    if (
      section.title.toLowerCase().includes(q) ||
      section.subtitle.toLowerCase().includes(q) ||
      section.keywords.some((kw) => kw.toLowerCase().includes(q))
    ) {
      return true;
    }
    return section.blocks.some((block) => this.blockMatchesQuery(block, q));
  }

  private blockMatchesQuery(block: HelpBlock, q: string): boolean {
    if (block.heading.toLowerCase().includes(q)) return true;
    if (block.tip && block.tip.toLowerCase().includes(q)) return true;
    if (block.paragraphs?.some((p) => p.toLowerCase().includes(q))) return true;
    if (block.bullets?.some((b) => b.toLowerCase().includes(q))) return true;
    if (
      block.shortcuts?.some(
        (s) =>
          s.action.toLowerCase().includes(q) ||
          (s.details && s.details.toLowerCase().includes(q)) ||
          s.keys.some((k) => k.toLowerCase().includes(q))
      )
    ) {
      return true;
    }
    return false;
  }

  private renderNav(): void {
    this.navEl.replaceChildren();
    const q = this.searchQuery.toLowerCase();

    for (const section of getHelpSections()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'help-nav-btn';
      const isMatch = !q || this.matchesQuery(section, q);
      if (!q && section.id === this.activeSectionId) {
        btn.classList.add('active');
      }
      if (q && !isMatch) {
        btn.classList.add('muted');
      }

      const icon = document.createElement('span');
      icon.className = 'help-nav-icon';
      icon.textContent = section.icon;

      const label = document.createElement('span');
      label.className = 'help-nav-label';
      label.textContent = section.title;

      btn.append(icon, label);
      btn.addEventListener('click', () => {
        this.activeSectionId = section.id;
        if (this.searchQuery) {
          this.searchQuery = '';
          this.searchInput.value = '';
          this.searchClearBtn.classList.add('hidden');
        }
        this.renderNav();
        this.renderContent();
        this.contentEl.scrollTop = 0;
      });
      this.navEl.appendChild(btn);
    }
  }

  private renderContent(): void {
    this.contentEl.replaceChildren();
    const q = this.searchQuery.toLowerCase();
    const sections = getHelpSections();

    if (q) {
      const matchingSections = sections.filter((s) => this.matchesQuery(s, q));
      if (matchingSections.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'help-empty';
        empty.textContent = t('help.noResults', { query: this.searchQuery });
        this.contentEl.appendChild(empty);
        return;
      }

      const banner = document.createElement('div');
      banner.className = 'help-search-banner';
      banner.textContent = t('help.resultsCount', {
        count: matchingSections.length,
        query: this.searchQuery,
      });
      this.contentEl.appendChild(banner);

      for (const section of matchingSections) {
        const matchingBlocks = section.blocks.filter((b) => this.blockMatchesQuery(b, q));
        const blocksToShow = matchingBlocks.length > 0 ? matchingBlocks : section.blocks;
        this.contentEl.appendChild(this.buildSectionElement(section, blocksToShow, true));
      }
      return;
    }

    const active = sections.find((s) => s.id === this.activeSectionId) ?? sections[0];
    this.contentEl.appendChild(this.buildSectionElement(active, active.blocks, false));
  }

  private buildSectionElement(
    section: HelpSection,
    blocks: readonly HelpBlock[],
    compactHeader: boolean
  ): HTMLElement {
    const wrap = document.createElement('section');
    wrap.className = compactHeader ? 'help-section help-section-search' : 'help-section';

    const header = document.createElement('div');
    header.className = 'help-section-header';

    const h3 = document.createElement('h3');
    h3.textContent = `${section.icon} ${section.title}`;
    header.appendChild(h3);

    const sub = document.createElement('p');
    sub.className = 'help-section-subtitle';
    sub.textContent = section.subtitle;
    header.appendChild(sub);

    wrap.appendChild(header);

    for (const block of blocks) {
      const card = document.createElement('div');
      card.className = 'help-card';

      const h4 = document.createElement('h4');
      h4.textContent = block.heading;
      card.appendChild(h4);

      if (block.paragraphs) {
        for (const text of block.paragraphs) {
          const p = document.createElement('p');
          p.textContent = text;
          card.appendChild(p);
        }
      }

      if (block.bullets && block.bullets.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'help-list';
        for (const item of block.bullets) {
          const li = document.createElement('li');
          const colonIdx = item.indexOf(': ');
          const dashIdx = item.indexOf(' – ');
          if (colonIdx > 0 && colonIdx < 36) {
            const strong = document.createElement('strong');
            strong.textContent = item.slice(0, colonIdx + 1);
            li.append(strong, document.createTextNode(item.slice(colonIdx + 1)));
          } else if (dashIdx > 0 && dashIdx < 24) {
            const code = document.createElement('code');
            code.textContent = item.slice(0, dashIdx);
            li.append(code, document.createTextNode(item.slice(dashIdx)));
          } else {
            li.textContent = item;
          }
          ul.appendChild(li);
        }
        card.appendChild(ul);
      }

      if (block.shortcuts && block.shortcuts.length > 0) {
        const table = document.createElement('div');
        table.className = 'help-shortcuts';
        for (const sc of block.shortcuts) {
          const row = document.createElement('div');
          row.className = 'help-shortcut-row';

          const keysCell = document.createElement('div');
          keysCell.className = 'help-shortcut-keys';
          sc.keys.forEach((k, idx) => {
            if (k === '–') {
              const sep = document.createElement('span');
              sep.className = 'help-key-sep';
              sep.textContent = '–';
              keysCell.appendChild(sep);
            } else {
              if (idx > 0 && sc.keys[idx - 1] !== '–') {
                const plus = document.createElement('span');
                plus.className = 'help-key-sep';
                plus.textContent = '+';
                keysCell.appendChild(plus);
              }
              const kbd = document.createElement('kbd');
              kbd.textContent = k;
              keysCell.appendChild(kbd);
            }
          });

          const descCell = document.createElement('div');
          descCell.className = 'help-shortcut-desc';
          const title = document.createElement('div');
          title.className = 'help-shortcut-action';
          title.textContent = sc.action;
          descCell.appendChild(title);
          if (sc.details) {
            const det = document.createElement('div');
            det.className = 'help-shortcut-details';
            det.textContent = sc.details;
            descCell.appendChild(det);
          }

          row.append(keysCell, descCell);
          table.appendChild(row);
        }
        card.appendChild(table);
      }

      if (block.tip) {
        const tip = document.createElement('div');
        tip.className = 'help-tip';
        const badge = document.createElement('strong');
        badge.textContent = t('help.tipPrefix');
        tip.append(badge, document.createTextNode(block.tip));
        card.appendChild(tip);
      }

      wrap.appendChild(card);
    }

    return wrap;
  }
}
