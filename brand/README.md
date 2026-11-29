# Fooddex brand

Sub-brand on the BitsAndBricks tokens (see the handbook's brand guide).

- **Primary:** Forest green `#116315` (pressed `#0D5011`, text on mint `#0A3D0D`, text on green `#C3E4C6`).
- **Accents** (one per place and aisle): mint `#8EEBB0`, lilac `#C4B8FF`, butter `#F2DE7A`, sky `#9AD0F5`, rose `#F5A3B5`, aqua `#7FDCD0`. No orange.
- **Greys** (dark is the default): ground `#1F201D`, surface `#2A2B27`, header and dock `#151613` with line `#2C2D29`.
- **Type:** Space Grotesk; Geist Mono for codes.
- **Shape:** cards 12 px, chips 8 px, badges 4 px. Header and dock run edge to edge and round only toward the content (16 px).
- **Icon:** a pantry jar with a leaf. `icon.svg` is the source; `scripts/brand-assets.mjs` renders the PNGs for the web and Android apps.
- **Icons in the app:** line art, 24 px grid, stroke only (`packages/core/src/icons.ts`).

The values in code live in `packages/core/src/tokens.ts`.
