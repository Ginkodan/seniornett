# SeniorNett TODO

For every change consider the `design-guide.md` before implementing a todo.

## Apps & Features

Prio 1

- [x] Capacitor App (Android) gps, camera, audio, wifi, Bluetooth — `mobile/`, APK via CI. iOS noch offen.
- [x] Chatapp und Chat in SeniorNett (scan QR code, share contact) — E2E-verschlüsselt, Kontakte nur per QR
- [x] Video Calls mit Kontakten — LiveKit, Anruf-UI auf Handy und Tablet, beide Richtungen
- [x] Lotti fragen -> Foto machen — produktiv geprüft; Test auf echter Tablet-Hardware steht noch aus
- [x] Share files/images — verschlüsselte Anhänge, Handy und Tablet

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

- Anhänge in der Tablet-Oberfläche anzeigen (in der App fertig)
- `/fotos-papiere` verdrahten, damit „in Album speichern" ein Ziel hat
- LiveKit im Cluster deployen; Signalling und Medien sind entworfen, nicht ausgerollt
- CSP setzen: der private Schlüssel des Tablets liegt im localStorage
- Gruppenchat (Stammtisch) ist weiterhin unverschlüsselt — Lock-Symbol darf das nicht verwischen
- iOS

### Track

- readd the second wanderwege map layer
- zoom to current location on init
- move osm & logic to shared lib (sbb & map are using it)
