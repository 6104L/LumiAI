<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

export interface GlassSelectOption {
  value: string;
  label: string;
  dot?: string;
}

const props = defineProps<{
  modelValue: string;
  options: GlassSelectOption[];
  placeholder?: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
}>();

const open = ref(false);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuRef = ref<HTMLDivElement | null>(null);
const menuStyle = ref<Record<string, string>>({});

const selectedOption = computed(() => props.options.find((o) => o.value === props.modelValue));

function updatePosition() {
  const el = triggerRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 16;
  const spaceAbove = rect.top - 16;
  const maxHeight = Math.min(250, Math.max(spaceBelow, spaceAbove, 160));
  const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
  const width = Math.min(Math.max(rect.width, 160), window.innerWidth - 24);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));

  menuStyle.value = {
    position: 'fixed',
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
    ...(openUpward ? { bottom: `${window.innerHeight - rect.top + 6}px` } : { top: `${rect.bottom + 6}px` }),
    zIndex: '120',
  };
}

async function toggle() {
  open.value = !open.value;
  if (open.value) {
    await nextTick();
    updatePosition();
  }
}

function select(val: string) {
  emit('update:modelValue', val);
  open.value = false;
}

function handleOutsideClick(e: MouseEvent) {
  if (!open.value) return;
  const target = e.target as Node | null;
  if (triggerRef.value?.contains(target) || menuRef.value?.contains(target)) return;
  open.value = false;
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false;
}

function handleWindowResize() {
  if (open.value) updatePosition();
}

onMounted(() => {
  document.addEventListener('mousedown', handleOutsideClick);
  document.addEventListener('keydown', handleKeydown);
  window.addEventListener('resize', handleWindowResize);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleOutsideClick);
  document.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('resize', handleWindowResize);
});
</script>

<template>
  <button
    ref="triggerRef"
    type="button"
    @click="toggle"
    :class="[
      'w-full rounded-xl agy-input px-3 py-2 text-xs text-main flex items-center justify-between gap-2 transition text-left cursor-pointer',
      open && 'ring-2 ring-[#689f4e]/35 border-[#689f4e]/60',
    ]"
  >
    <span class="flex items-center gap-1.5 min-w-0 truncate">
      <span
        v-if="selectedOption?.dot"
        class="w-2 h-2 rounded-full shrink-0"
        :style="{ backgroundColor: selectedOption.dot }"
      />
      <span class="truncate">{{ selectedOption?.label || placeholder || '请选择' }}</span>
    </span>
    <svg
      :class="['w-3.5 h-3.5 text-sub shrink-0 transition-transform duration-200', open && 'rotate-180']"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  </button>

  <Teleport to="body">
    <Transition name="lg-pop">
      <div
        v-if="open"
        ref="menuRef"
        :style="menuStyle"
        class="agy-dropdown rounded-[20px] p-1.5 overflow-y-auto shadow-2xl"
      >
        <button
          v-for="opt in options"
          :key="opt.value"
          type="button"
          @click="select(opt.value)"
          :class="[
            'w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition text-left',
            opt.value === modelValue
              ? 'bg-[#689f4e]/18 text-[#2d9d6a] font-semibold'
              : 'text-main hover:bg-black/[0.045] dark:hover:bg-white/[0.09]',
          ]"
        >
          <span class="flex items-center gap-2 min-w-0 truncate">
            <span
              v-if="opt.dot"
              class="w-2 h-2 rounded-full shrink-0"
              :style="{ backgroundColor: opt.dot }"
            />
            <span class="truncate">{{ opt.label }}</span>
          </span>
          <svg
            v-if="opt.value === modelValue"
            class="w-3.5 h-3.5 shrink-0 text-[#689f4e]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </button>
      </div>
    </Transition>
  </Teleport>
</template>
