# SeniorNett Product Boundaries

SeniorNett is a senior-facing appliance first. Senior-facing screens show only the actions needed right now. Setup, troubleshooting, upload, moderation, and profile maintenance belong to caregiver/admin flows unless a guided senior flow is explicitly designed.

## Route Classification

Checked against `src/app/` on 2026-11-30. `/fotos-papiere`, `/marktplatz` and
`/stream` are directories without a `page.tsx`: they are intentions, not routes,
and are left out until they render something. The action rules below still name
documents, which is deliberate -- they are the constraints that flow will have
to meet when it is built.

| Route | Audience | Main task | Notes |
|---|---|---|---|
| `/` | Senior-facing | Choose one simple activity | Home cards need concrete helper text. Also carries the weather panel. |
| `/social-hub` | Senior-facing | Speak with people | Must guide: choose area, choose person/group, read/write. |
| `/lotti-live` | Senior-facing | Ask Lotti a simple question | Empty state should suggest safe everyday questions. |
| `/lexikon` | Senior-facing | Get a simple explanation | Avoid persistent encyclopedia layout. |
| `/audio` | Senior-facing | Listen to radio, shows, or books | Main modes are large choices, not compact tabs. |
| `/news` | Senior-facing | Read calm news | Reload is secondary and should not compete with reading. |
| `/notfall` | Senior-facing | Call emergency help or read emergency card | Profile editing is not senior-facing here. |
| `/kontakt-hinzufuegen` | Senior-facing | Let someone join my chat | One guided choice, then a code to show. No profile editing and no upload, so no caregiver gate. |
| `/karte` | Senior-facing with advanced map controls | Find places or understand surroundings | Layers/search are advanced; provide labels, legend, and simple presets. |
| `/video` | Senior-facing | Watch selected programmes | Reload is secondary and should not compete with choosing a programme. |
| `/sbb` | Senior-facing | Find a train or a bus | Delay and cancellation must be words, not a coloured dot. Primary action sits with the form, not in the header. |

## Action Classification

| Action | Audience | Rule |
|---|---|---|
| Send message | Senior-facing | Keep as the primary action inside conversation. |
| Join group | Senior-facing | Explain plainly before joining. |
| Upload document/photo | Caregiver/admin by default | Do not show beside senior browsing/search; use guided flow if exposed to seniors. |
| Edit emergency/profile data | Caregiver/admin | Senior emergency screen only reads the card. |
| Reload data | Secondary/maintenance | Use quiet secondary action; never the main task. |
| Start or end a call | Senior-facing, irreversible | Guard against a second tap, and never let ending a call look like the control next to it. |
| Show a pairing code | Senior-facing, consumes a credential | Guard against a second tap: each one mints a device key and burns an invite. |
| Map layer switch | Advanced senior-facing | Must have visible labels and a legend; never icon-only. Belongs on the map, not in the page header -- labels do not fit there at the largest text size. |
| Search documents | Senior-facing | Use as a separate task, not beside every other control. |
| Ask Lotti about a document | Senior-facing | Use a guided task after document selection. |

## Implementation Rule

Every new route or major action must be classified as `senior-facing`, `caregiver-facing`, or `admin/setup` before it appears in the UI. If the action is not senior-facing, keep it out of senior task screens or place it behind a caregiver/admin route.

