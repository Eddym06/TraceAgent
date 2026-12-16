# Agent Note: The client ships English and Spanish copy, and no Chinese

Status: implemented

## Problem

Every client package carried two hand-maintained dictionaries, `en` and `zh`, and the product resolved its surface from them. Chinese was the de-facto default: recorded web e2e goldens, role locators, and screenshots asserted Chinese copy, so a English-only reader could not review what the product said.

TraceAgent's owners confirmed the supported client locales are English and Spanish, with English as the key-set source of truth and no Chinese in the shipped interface.

## Decision

Each client package declares `en` as the complete key set and `es` as a record over exactly those keys, so a missing or extra Spanish key is a compile error. `LOCALE_IDS` is `['en', 'es']`, and the former Chinese locale file `zh.ts` in the locale package is deleted.

- **English is the base dictionary, not a translation.** `en` keeps the literal it already had; `es` is checked complete by TypeScript and by `scripts/locale-dictionary-parity.spec.ts`.
- **Every user-visible string is a dictionary key.** The gate `verify-client-ui-i18n` rejects hard-coded JSX copy, and the strings it still reports are pre-existing gaps recorded below.
- **Tests assert the copy the component renders.** Client specs were rewritten from Chinese expectations to the English literal the same key renders, and the recorded web goldens were re-recorded where the label changed.
- **Locale-specific scenarios now exercise Spanish.** The command-menu localization case and the right-sidebar copy case boot a page advertising `es-ES` and assert the Spanish dictionary values, so the second locale keeps coverage instead of being dropped.
- **Content stays in its own language.** Chinese user prompts, file names, and markdown fixtures in tests are model or user content, not product copy, and are unchanged.

## Alternatives considered

**Keep `zh` as a third locale.** Rejected: the owners do not ship it, and every assertion on Chinese copy would keep the interface unreviewable for the people maintaining it.

**Translate Spanish mechanically from the Chinese text.** Rejected: the Chinese dictionaries accumulated paraphrases and dropped placeholders. Deriving Spanish from the English base keeps the placeholder set, the punctuation rules, and the terminology aligned with the key-set source of truth.

**Drop the locale-specific scenarios instead of re-pointing them at Spanish.** Rejected: they are the only coverage that a second locale reaches role names, aria labels, and goldens; deleting them would silently retire the localization seam.

## Consequences

`verify-client-ui-i18n` still reports 33 hard-coded strings in `ChatSearch`, `CommandPalette`, `MermaidBlock`, and `CheckpointTree`. They predate this change and remain a known gap; each needs a namespace entry and a Spanish literal.

The web e2e lane cannot be executed on the Windows development host used for this change: the scaffold's composer never renders, so every case in the lane skips after its setup hook times out. Client unit specs (5556 across `packages/client`), the desktop suite, and the dictionary-parity spec do pass.

Desktop startup goldens were renamed from `startup-zh-CN-*` to `startup-es-*`, and the issue templates and pull-request template were translated to English.
