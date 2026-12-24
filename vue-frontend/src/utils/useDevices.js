import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import api from './api'

const names = { relay_light: '客厅灯', relay_fan: '风扇', servo_curtain: '窗帘' }
const timeout = 8000

function displayState(id, state) {
  if (id === 'servo_curtain') {
    const angle = state?.angle
    if (Number.isInteger(angle) && angle >= 0 && angle <= 180) {
      return Math.round(angle / 1.8) + '%'
    }
  } else {
    if (state?.power === 'on') return '已开启'
    if (state?.power === 'off') return '已关闭'
  }
  return ''
}

export function receipt(tool) {
  const id = tool.args?.device_id
  const name = names[id] || '设备'
  const task = tool.name === 'list_devices' ? '设备列表' : name
  let label = displayState(id, tool.result?.state)
  if (tool.result?.node === 'offline') label = '设备离线'
  if (!tool.ok) label = '未确认'
  return { task, label: label || '已返回', latency: tool.result?.latency_ms }
}

export function useDevices() {
  const snapshots = ref([])
  const pending = ref({})
  const unconfirmed = ref({})
  const records = ref([])
  const syncing = ref(false)
  const problem = ref('')
  let revision = 0
  let timer

  const snapshot = id => snapshots.value.find(item => item.device_id === id)

  const devices = computed(() => Object.entries(names).map(([id, name]) => {
    const item = snapshot(id)
    const online = item?.node === 'online'
    const label = displayState(id, item?.state)
    const available = online && Boolean(label)
    const waiting = pending.value[id]
    let status = item?.node === 'offline' ? '已离线' : '状态未知'
    if (online) status = unconfirmed.value[id] ? '执行未确认' : label || '等待上报'
    return {
      id, name, online, available, disabled: !available || waiting,
      on: available && item?.state.power === 'on',
      percent: available && id === 'servo_curtain' ? parseInt(label, 10) : 0,
      status: waiting ? '等待回执…' : status
    }
  }))
  const count = computed(() => devices.value.filter(d => d.online).length)
  const connection = computed(() => {
    if (problem.value) return '服务不可用'
    if (count.value === devices.value.length) return '设备已连接'
    if (count.value) return '部分在线'
    if (snapshots.value.some(d => d.node === 'offline')) return '设备离线'
    return syncing.value ? '连接中' : '状态未知'
  })

  async function refresh() {
    // 旧轮询即使晚于控制回执到达，也不能覆盖更新的状态。
    const version = ++revision
    syncing.value = true
    try {
      const { data } = await api.get('/AI/devices', { timeout })
      if (version !== revision) return
      if (data.status_code !== 1000 || !Array.isArray(data.devices)) throw new Error(data.status_msg)
      // 超时后工具可能只返回指令前的缓存，等新的上报再解除提示。
      for (const item of data.devices) {
        const last = unconfirmed.value[item.device_id]
        if (!last || !displayState(item.device_id, item.state)) continue
        // 上报时间只有秒级精度，同秒内开关或角度发生变化也说明已有新上报。
        const changed = item.state.power !== last.state?.power || item.state.angle !== last.state?.angle
        if (item.ts > last.ts || (item.ts === last.ts && changed)) {
          delete unconfirmed.value[item.device_id]
        }
      }
      snapshots.value = data.devices
      problem.value = ''
    } catch (err) {
      if (version !== revision) return
      snapshots.value = []
      problem.value = '设备服务连接失败，请检查后端和 MCP 服务'
    } finally {
      if (version === revision) syncing.value = false
    }
  }

  function record(tool, source = 'AI', baseline) {
    const id = tool.args?.device_id
    if (tool.name === 'control_device' && Object.hasOwn(names, id)) {
      if (tool.ok) delete unconfirmed.value[id]
      else unconfirmed.value[id] = baseline || snapshot(id) || { ts: 0 }
    }
    records.value.unshift({ ...tool, source, time: new Date().toLocaleTimeString('zh-CN') })
    records.value.length = Math.min(records.value.length, 50)
    if (source === 'AI') refresh()
  }

  async function control(device, percent) {
    if (device.disabled || pending.value[device.id]) return
    const id = device.id
    const baseline = snapshot(id)
    const args = { device_id: id, action: device.on ? 'off' : 'on' }
    if (id === 'servo_curtain') {
      args.action = 'set_angle'
      args.angle = Math.round(percent * 1.8)
    }
    pending.value[id] = true
    const tool = { name: 'control_device', args, ok: false }
    try {
      const { data } = await api.post('/AI/devices/control', args, { timeout })
      if (data.status_code !== 1000 || data.result?.device_id !== id) {
        tool.error = data.status_msg || '未收到设备确认'
        return
      }
      tool.result = data.result
      tool.ok = true
      const item = snapshot(id)
      if (item) item.state = data.result.state
    } catch {
      tool.error = '未收到设备回执，执行状态未知'
    } finally {
      pending.value[id] = false
      if (tool.error) ElMessage.error(tool.error)
      record(tool, '手动', baseline)
      refresh()
    }
  }

  onMounted(() => {
    refresh()
    timer = setInterval(() => {
      if (!document.hidden && !syncing.value && !Object.values(pending.value).some(Boolean)) refresh()
    }, 10000)
  })
  onUnmounted(() => clearInterval(timer))
  return { devices, count, connection, problem, syncing, records, refresh, record, control }
}
