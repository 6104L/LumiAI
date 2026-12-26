<script setup lang="ts">
import { ref, watch, computed } from "vue";
import { renderGrok, type GrokReport } from "./grokCard";
const props = defineProps<{
  report: GrokReport;
  headers: () => Record<string, string>;
  offline: boolean;
}>();
const host = ref<HTMLElement>();
const snapshot = computed(() => JSON.stringify(props.report));
watch(
  [host, snapshot, () => props.offline],
  ([node, data, offline], _, cleanup) => {
    if (node)
      cleanup(renderGrok(node, JSON.parse(data), offline, "", props.headers));
  },
  { flush: "post" },
);
</script>
<template><div ref="host" class="min-w-0 text-main" /></template>
