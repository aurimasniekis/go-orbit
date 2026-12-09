// Adapted from SpaceMan site/.vitepress/theme/index.ts (Apache-2.0, same author).
import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';

// The fonts of the Orbit web UI (docs/design/DESIGN.md), self-hosted.
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';

import Shot from './Shot.vue';
import './custom.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('Shot', Shot);
  },
} satisfies Theme;
