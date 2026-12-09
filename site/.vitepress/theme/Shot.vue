<script setup lang="ts">
// Adapted from SpaceMan site/.vitepress/theme/Shot.vue (Apache-2.0, same author).
import { computed } from 'vue';
import { withBase } from 'vitepress';

// A screenshot from public/screenshots: a capture of the real web UI on the offline demo (orbit demo). Orbit is dark
// only, so there is one image per shot. Names that start with "phone-" are 390 px wide captures and are shown narrow.
const props = defineProps<{ name: string; alt: string; caption?: string }>();
const phone = computed(() => props.name.startsWith('phone-'));
</script>

<template>
  <figure class="orbit-shot" :class="{ 'orbit-shot-phone': phone }">
    <img
      :src="withBase(`/screenshots/${name}.png`)"
      :alt="alt"
      loading="lazy"
      :width="phone ? 1170 : 1440"
      :height="phone ? 2532 : 900"
    />
    <figcaption v-if="caption">{{ caption }}</figcaption>
  </figure>
</template>
