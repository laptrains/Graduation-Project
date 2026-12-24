<template>
  <div class="receipt">
    <div v-for="(tool, i) in tools" :key="i" class="row">
      <el-icon :class="{ failed: !tool.ok }"><component :is="tool.ok ? CircleCheckFilled : CircleCloseFilled"/></el-icon>
      <span>{{ rows[i].task }}</span>
      <strong>{{ rows[i].label }}</strong>
    </div>
    <details>
      <summary>执行详情</summary>
      <div v-for="(tool, i) in tools" :key="i" class="detail">
        <code>{{ tool.name }}({{ JSON.stringify(tool.args) }})</code>
        <span v-if="rows[i].latency != null">设备响应 {{ rows[i].latency }} ms</span>
        <span v-if="tool.error">{{ tool.error }}</span>
      </div>
    </details>
  </div>
</template>

<script setup>
/* global defineProps */
import { computed } from 'vue'
import { CircleCheckFilled, CircleCloseFilled } from '@element-plus/icons-vue'
import { receipt } from '../utils/useDevices'
const props = defineProps({ tools: { type: Array, required: true } })
const rows = computed(() => props.tools.map(receipt))
</script>

<style scoped>
.receipt { border-radius: 14px; border: 1px solid var(--line); padding: 4px 16px; margin-top: 12px; background: var(--card); }
.row { display: flex; align-items: center; gap: 12px; padding: 13px 0; }
.row strong { margin-left: auto; font-weight: 500; }
.row .el-icon { color: var(--green); font-size: 19px; }
.row .failed { color: var(--amber); }
.row + .row, details { border-top: 1px solid var(--line); }
details { color: var(--muted); font-size: 13px; padding: 10px 0; }
summary { cursor: pointer; }
.detail { display: grid; gap: 5px; margin-top: 10px; overflow-wrap: anywhere; }
@media (max-width: 820px) {
  .receipt { margin-top: 8px; }
  .row, details { padding: 8px 0; }
}
</style>
