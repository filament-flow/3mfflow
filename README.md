# 3MF Flow

Überwacht einen Ordner auf deinem PC (z. B. den Export-Ordner deines Slicers)
und lädt neue `.3mf`-Dateien automatisch zu
[Filament Flow](https://filament-flow.com) hoch. Dort landen sie in der
Warteschlange des 3MF-Imports. Die Zuordnung zu Filament, Projekt und Platte
machst du anschließend wie gewohnt in der Web-App, es wird nichts automatisch
gebucht.

3MF Flow läuft unauffällig als Symbol neben der Windows-Uhr.

## Installation (Windows 10/11, 64 Bit)

1. **[Setup herunterladen](https://github.com/filament-flow/3mfflow/releases/latest/download/3MF-Flow-Setup.exe)**
   (immer die neueste Version, [alle Versionen](https://github.com/filament-flow/3mfflow/releases))
2. Setup starten und dem Assistenten folgen. Es muss nichts weiter installiert
   werden.
3. Beim ersten Start öffnet sich das Einstellungsfenster: API-Key eintragen,
   Ordner auswählen, **Speichern**. Fertig.

> **Windows-Hinweis „Der Computer wurde durch Windows geschützt“:** Das Setup ist
> noch nicht digital signiert, deshalb kann diese Meldung erscheinen. Über
> „Weitere Informationen“ → „Trotzdem ausführen“ geht es weiter. Lade das Setup
> nur von dieser Seite herunter.

**Update:** Neues Setup einfach über die vorhandene Version installieren. Deine
Einstellungen bleiben erhalten.

**Ältere Testversion 2.0.0:** Die Zählung beginnt mit der ersten offiziellen
Version neu bei 1.0.0. Das Setup ersetzt eine installierte 2.0.0. Wer die
portable Datei genutzt hat, beendet sie vorher und löscht sie danach.

> Der 3MF-Import ist eine Pro-Funktion von Filament Flow.

## Einstellungen

Klick auf das Symbol neben der Uhr (ggf. unter dem Pfeil „˄“):

| Feld | Beschreibung |
|---|---|
| **FilamentFlow-URL** | Standard: `https://filament-flow.com` |
| **API-Key** | In der Web-App unter Einstellungen für 3MF Flow erzeugen |
| **Überwachter Ordner** | Der Ordner, in den dein Slicer exportiert (ohne Unterordner) |
| **Beim Windows-Start automatisch starten** | Autostart ein/aus |
| **Beim Start mit Windows** | Nur Symbol neben der Uhr (Standard), minimiert in der Taskleiste oder mit offenem Fenster |

Rechtsklick auf das Symbol zeigt den Status und öffnet Einstellungen,
überwachten Ordner und Log-Datei. **Beenden** stoppt die Überwachung.

## Was passiert mit den Dateien?

- **Hochgeladen:** Die Datei wandert in den Unterordner `_uploaded` und bleibt
  dort mit Zeitstempel erhalten.
- **Fehlgeschlagen:** Nach bis zu 5 Versuchen wandert sie nach `_failed`,
  zusammen mit einer `.error.txt`. Zum Wiederholen die Datei zurück in den
  überwachten Ordner legen.
- **Abgelehnt:** Bei ungültigem Key, einem Tarif ohne 3MF-Import oder einer zu
  großen Datei gibt es keinen weiteren Versuch. Die Datei wandert direkt nach
  `_failed`, die Meldung nennt den Grund.
- Beim Start werden auch 3MF-Dateien hochgeladen, die schon im Ordner liegen.

Einstellungen und Log liegen unter `%APPDATA%\3MF Flow\`. Der API-Key ist
verschlüsselt und nur mit deinem Windows-Benutzer auf diesem PC lesbar. Auf einem
neuen PC trägst du ihn neu ein. Beim Deinstallieren bleibt der Ordner erhalten.

## Bekannte Grenzen

- Keine automatischen Updates
- Der Ordner `_uploaded` wird nicht automatisch aufgeräumt

## Entwicklung

Benötigt Node.js 22 oder neuer.

```bash
npm ci
npm start          # App starten
npm test           # Tests
npm run dist:win   # Setup nach dist/ bauen (unter Windows)
```

GitHub Actions baut bei jedem Push auf `main` das Setup und hängt es an den Lauf
an. Neue Version veröffentlichen:

1. `version` in `package.json` erhöhen (`npm version --no-git-tag-version …`),
   Text in `release-notes/v<version>.md` ablegen
2. Auf GitHub ein Release mit dem Tag `v<version>` anlegen. Setup und Text
   werden nach wenigen Minuten automatisch ergänzt.

## Lizenz

[MIT](LICENSE) · MW Service 3D – Marcel Weidlich
