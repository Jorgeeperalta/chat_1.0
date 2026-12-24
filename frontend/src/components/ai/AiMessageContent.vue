<!--
 * @file AiMessageContent.vue
 * @description Texto de una respuesta del asistente con formato simple (párrafos, listas,
 * negrita, cursiva y código). Se dibuja con la plantilla: nunca interpreta HTML.
-->
<template>
  <div class="ai-content">
    <template v-for="(block, blockIndex) in blocks" :key="blockIndex">
      <p v-if="block.type === 'p'">
        <template v-for="(line, lineIndex) in block.lines" :key="lineIndex">
          <br v-if="lineIndex > 0" />
          <InlineParts :parts="line" />
        </template>
      </p>
      <component :is="block.type" v-else :class="`ai-list ai-list--${block.type}`">
        <!-- Cada ítem muestra su propia marca (el número que escribió el asistente o una viñeta):
             con el contador automático, una sublista con viñetas dentro de pasos numerados
             corría la numeración ("1, 2, 2") -->
        <li
          v-for="(item, itemIndex) in block.items"
          :key="itemIndex"
          :style="item.indent ? { marginLeft: `${item.indent * 16}px` } : null"
        >
          <span class="ai-marker" aria-hidden="true">{{ marker(item) }}</span>
          <span><InlineParts :parts="item.parts" /></span>
        </li>
      </component>
    </template>
  </div>
</template>

<script setup>
import { computed, h } from 'vue';
import { parseSimpleMarkdown } from '@/utils/simpleMarkdown';

const props = defineProps({
  text: { type: String, default: '' },
});

const blocks = computed(() => parseSimpleMarkdown(props.text));

const marker = (item) => {
  if (item.number !== undefined) return `${item.number}.`;
  return item.indent ? '◦' : '•';
};

// Cada parte es texto plano dentro de <strong>, <em>, <code> o un nodo de texto
const InlineParts = (inlineProps) => inlineProps.parts.map((part) => {
  if (part.code) return h('code', part.text);
  if (part.bold) return h('strong', part.text);
  if (part.italic) return h('em', part.text);
  return part.text;
});
InlineParts.props = ['parts'];
</script>

<style scoped>
.ai-content p {
  margin: 0 0 8px;
}

.ai-content > :last-child {
  margin-bottom: 0;
}

.ai-list {
  margin: 0 0 8px;
  padding-left: 4px;
  list-style: none;
}

.ai-list li {
  display: flex;
  gap: 6px;
}

.ai-marker {
  flex: 0 0 auto;
  min-width: 1.1em;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.ai-list li + li {
  margin-top: 2px;
}

.ai-content code {
  padding: 0 4px;
  border-radius: 4px;
  font-size: 0.9em;
  background: rgba(var(--v-theme-on-surface), 0.08);
}
</style>
