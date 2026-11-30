# SeniorNett TODO

For every change consider the `design-guide.md` before implementing a todo.

## Apps & Features

Prio 2

- [ ] eBanking
- [ ] Routen planen
- [ ] WLAN Notfall trigger (Familie und Freunde)
- [ ] Konfigurierbare endpoints pro User (z.B. für eBanking, etc.)
- [ ] Facebook-artige App zum teilen von Eindrücken
- [ ] Reisebüro für Kreuzfahrt, Busreise, Seminare etc...
- [ ] Spiele (unter anderem Brainfitness)
- [ ] Externe Pages mit integriertem PW manager (e.g. eBanking)
- [ ] Netzwerkeinstellungen (WLAN/Roaming etc.)
- [x] Lotti agent capabilities
- [ ] Hilfsangebote (Einkaufen etc.)
- [ ] Rezepte

### Offen aus diesem Durchgang

- `/fotos-papiere` verdrahten, damit „in Album speichern" ein Ziel hat
- CSP setzen: der private Schlüssel des Tablets liegt im localStorage.
  Achtung: das Kiosk-WebView darf `domStorageEnabled` nie abschalten und den
  Speicher nie planmässig leeren — beides zerstört die Chat-Identität des Tablets
- Gruppenchat (Stammtisch) ist weiterhin unverschlüsselt — Lock-Symbol darf das nicht verwischen
- iOS
- Der Kiosk ist nur gegen einen Emulator geprüft. Auf echter Hardware stehen
  die Geräteverwaltung, das Fern-Update und eBanking noch aus (Phase 3)

### Track

- readd the second wanderwege map layer
- zoom to current location on init
- move osm & logic to shared lib (sbb & map are using it)
