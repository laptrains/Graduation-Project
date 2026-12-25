const { test, expect } = require('@playwright/test')

const devices = (node = 'online', power = 'on', angle = 90) => [
  { device_id: 'relay_light', node, state: { power } },
  { device_id: 'relay_fan', node, state: { power: 'off' } },
  { device_id: 'servo_curtain', node, state: { angle } }
]

const reply = (route, data) => route.fulfill({ json: { status_code: 1000, ...data } })
const control = (page, name) => page.getByRole('switch', { name })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const slider = page => page.getByRole('slider', { name: '窗帘开度' })

test.beforeEach(async ({ page }) => {
  // 拦住所有 API，回归测试不能操作用户的设备或会话。
  await page.route('**/api/**', route => route.abort())
  await page.route('**/AI/chat/sessions', route => reply(route, { sessions: [] }))
  await page.route('**/AI/devices', route => reply(route, { devices: devices() }))
})

test('首页展示真实上报，开关等待设备确认，操作记录保留结果', async ({ page }) => {
  let confirm
  const ack = new Promise(resolve => { confirm = resolve })
  let power = 'on'
  await page.route('**/AI/devices', route => reply(route, { devices: devices('online', power) }))
  await page.route('**/AI/devices/control', async route => {
    await ack
    power = 'off'
    await reply(route, { result: { device_id: 'relay_light', state: { power }, latency_ms: 21 } })
  })
  await page.goto('/')
  const light = control(page, '客厅灯')
  await expect(light).toBeChecked()
  await expect(control(page, '风扇')).not.toBeChecked()
  const sent = page.waitForRequest('**/devices/control')
  await light.click()
  expect((await sent).postDataJSON()).toEqual({ device_id: 'relay_light', action: 'off' })
  await expect(light).toBeDisabled()
  await expect(light).toBeChecked()
  confirm()
  await expect(light).not.toBeChecked()
  await button(page, '操作记录').click()
  await expect(page.getByRole('dialog')).toContainText('21 ms')
})

test('滑杆百分比转为角度，超时恢复上次上报并提示用户', async ({ page }) => {
  await page.route('**/AI/devices/control', route => reply(route, { status_code: 4001, status_msg: '未确认，执行状态未知' }))
  await page.goto('/menu')
  await expect(slider(page)).toHaveValue('50')
  const sent = page.waitForRequest('**/devices/control')
  await slider(page).press('End')
  expect((await sent).postDataJSON()).toEqual({ device_id: 'servo_curtain', action: 'set_angle', angle: 180 })
  await expect(page.getByText(/执行状态未知/).first()).toBeVisible()
  await expect(slider(page)).toHaveValue('50')
})

for (const node of ['offline', 'unknown']) {
  test(node + ' 不把旧上报标为在线，禁用开关', async ({ page }) => {
    await page.route('**/AI/devices', route => reply(route, { devices: devices(node) }))
    await page.goto('/ai-chat')
    await expect(control(page, '客厅灯')).toBeDisabled()
    await expect(slider(page)).toBeDisabled()
    await expect(page.getByText('3 台设备在线')).toHaveCount(0)
    await expect(button(page, '刷新设备')).toBeEnabled()
  })
}

test('直接发送首条指令，流结束后仍能查看回执，设备状态同步', async ({ page }) => {
  let sent = false
  await page.route('**/AI/devices', route => reply(route, { devices: devices('online', sent ? 'on' : 'off') }))
  const tool = { name: 'control_device', args: { device_id: 'relay_light', action: 'on' }, ok: true,
    result: { device_id: 'relay_light', state: { power: 'on' }, latency_ms: 12 } }
  await page.route('**/AI/chat/send-stream-new-session', route => {
    sent = true
    const frames = [{ sessionId: 's1' }, { delta: '\u0000TOOL\u0000' + JSON.stringify(tool) }, { delta: '已执行。' }]
    return route.fulfill({ contentType: 'text/event-stream',
      body: frames.map(x => 'data: ' + JSON.stringify(x) + '\n\n').join('') + 'data: [DONE]\n\n' })
  })
  await page.goto('/')
  await expect(control(page, '客厅灯')).not.toBeChecked()
  await page.getByRole('textbox').fill('打开灯')
  await button(page, '发送').click()
  await expect(page.getByText('已执行。')).toBeVisible()
  await expect(control(page, '客厅灯')).toBeChecked()
  await page.getByText('执行详情').click()
  await expect(page.getByText(/12 ms/).first()).toBeVisible()
  await button(page, '新对话').click()
  await expect(page.getByText('已执行。')).toHaveCount(0)
})

for (const [label, question] of [
  ['小灯和风扇', '同时打开小灯和风扇'],
  ['风扇和窗帘', '打开风扇，同时把窗帘全部拉开'],
  ['小灯和窗帘', '打开小灯，同时把窗帘全部拉开']
]) {
  test('双设备快捷指令通过一条 MCP 消息发送：' + label, async ({ page }) => {
    const requests = []
    await page.route('**/AI/chat/send-stream-new-session', route => {
      requests.push(route.request().postDataJSON())
      return route.fulfill({ contentType: 'text/event-stream',
        body: 'data: {"sessionId":"s5"}\n\ndata: {"delta":"已收到"}\n\ndata: [DONE]\n\n' })
    })
    await page.goto('/')
    const group = page.getByRole('group', { name: '同时打开' })
    await expect(group.getByRole('button')).toHaveCount(3)
    await button(page, '同时打开' + label).click()
    await expect(page.getByRole('textbox')).toHaveValue(question)
    await expect(page.getByRole('textbox')).toBeFocused()
    expect(requests).toHaveLength(0)
    await button(page, '发送').click()
    await expect(page.getByText('已收到')).toBeVisible()
    expect(requests).toEqual([{ question, modelType: '3' }])
    await expect(group.getByRole('button')).toHaveCount(3)
  })
}

test('手机不横向溢出，快捷指令可以编辑，设置可切换普通对话', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await button(page, '同时打开风扇和窗帘').click()
  await expect(page.getByRole('textbox')).toHaveValue('打开风扇，同时把窗帘全部拉开')
  await page.getByRole('textbox').fill('风扇和窗帘怎么保养？')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await button(page, '设置').click()
  await page.getByRole('combobox').selectOption('1')
  await page.getByRole('checkbox').uncheck()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('group', { name: '同时打开' })).toHaveCount(0)
  await page.route('**/AI/chat/send-new-session', route => reply(route, { sessionId: '2', Information: '普通回复' }))
  const sent = page.waitForRequest('**/chat/send-new-session')
  await button(page, '发送').click()
  expect((await sent).postDataJSON()).toEqual({ question: '风扇和窗帘怎么保养？', modelType: '1' })
  await expect(page.getByText('普通回复')).toBeVisible()
})

test('历史会话仍用 beforeId 加载更早消息，转义消息中的 HTML', async ({ page }) => {
  await page.route('**/AI/chat/sessions', route => reply(route, { sessions: [{ sessionId: 's2', name: '昨晚的灯' }] }))
  await page.route('**/AI/chat/history', route => {
    const earlier = route.request().postDataJSON().beforeId === 35
    return reply(route, { hasMore: !earlier, total: 2, history: [
      { id: earlier ? 30 : 35, is_user: earlier, content: earlier ? '最早一条' : '<img src=x>' }
    ] })
  })
  await page.goto('/ai-chat')
  await button(page, '历史会话').click()
  await button(page, '昨晚的灯').click()
  await expect(page.getByText('<img src=x>')).toBeVisible()
  await button(page, '加载更早消息').click()
  await expect(page.getByText('最早一条')).toBeVisible()
})

test('设备服务断开时清除过期在线状态，重试后恢复', async ({ page }) => {
  let down = false
  await page.route('**/AI/devices', route => reply(route, down ? { status_code: 4001 } : { devices: devices() }))
  await page.goto('/ai-chat')
  await expect(control(page, '客厅灯')).toBeChecked()
  down = true
  await button(page, '刷新设备').click()
  await expect(control(page, '客厅灯')).toBeDisabled()
  await expect(page.getByText('服务不可用')).toBeVisible()
  down = false
  await button(page, '刷新设备').click()
  await expect(control(page, '客厅灯')).toBeEnabled()
})

test('首帧之后服务报错也能继续发送，不遗留等待状态', async ({ page }) => {
  await page.route('**/AI/chat/send-stream-new-session', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'data: {"sessionId":"s3"}\n\nevent:error\ndata:{"message":"服务未连接"}\n\n'
  }))
  await page.goto('/ai-chat')
  await page.getByRole('textbox').fill('开灯')
  await button(page, '发送').click()
  await expect(page.getByText('服务未连接')).toBeVisible()
  await expect(page.getByRole('textbox')).toBeEnabled()
})

test('桌面控制台首屏完整显示且不产生多余滚动', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/')
  await expect(control(page, '风扇')).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(768)
})

test('快捷操作组件渲染不产生 Vue 警告', async ({ page }) => {
  const warnings = []
  page.on('console', msg => {
    if (msg.text().includes('[Vue warn]')) warnings.push(msg.text())
  })
  await page.goto('/')
  await expect(button(page, '同时打开小灯和窗帘')).toBeVisible()
  expect(warnings).toEqual([])
})

test('手机收到回复后输入框仍在可视区内', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/AI/chat/send-stream-new-session', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'data: {"sessionId":"s4"}\n\ndata: {"delta":"好。"}\n\ndata: [DONE]\n\n'
  }))
  await page.goto('/')
  await button(page, '同时打开小灯和风扇').click()
  await button(page, '发送').click()
  await expect(page.getByText('好。')).toBeVisible()
  await expect(button(page, '发送')).toBeInViewport({ ratio: 1 })
})

test('桌面首帧不因入场位移产生水平滚动', async ({ page }) => {
  await page.addInitScript(() => {
    window.widestOverflow = 0
    const measure = () => {
      const doc = document.documentElement
      window.widestOverflow = Math.max(window.widestOverflow, doc.scrollWidth - doc.clientWidth)
      requestAnimationFrame(measure)
    }
    requestAnimationFrame(measure)
  })
  await page.goto('/')
  await expect(control(page, '风扇')).toBeEnabled()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
  expect(await page.evaluate(() => window.widestOverflow)).toBe(0)
})

test('等待首条非流式回复时切换历史，不能清空仍未绑定的会话', async ({ page }) => {
  let release
  const ready = new Promise(resolve => { release = resolve })
  await page.route('**/AI/chat/sessions', route => reply(route, { sessions: [{ sessionId: 's1', name: '第一次对话' }] }))
  await page.route('**/AI/chat/history', route => reply(route, { history: [{ id: 1, content: '旧回复' }] }))
  await page.route('**/AI/chat/send-new-session', async route => {
    await ready
    await reply(route, { sessionId: 's2', Information: '收到指令' })
  })
  await page.goto('/')
  await button(page, '设置').click()
  await page.getByRole('checkbox').uncheck()
  await page.keyboard.press('Escape')
  await page.getByRole('textbox').fill('调节窗帘')
  await button(page, '发送').click()
  await button(page, '历史会话').click()
  await button(page, '第一次对话').click()
  await expect(page.getByText('旧回复')).toBeVisible()
  await expect(button(page, '新对话')).toBeDisabled()
  release()
  await expect(button(page, '新对话')).toBeEnabled()
  await expect(page.getByText('旧回复')).toBeVisible()
  await button(page, '历史会话').click()
  await button(page, '调节窗帘').click()
  await expect(page.getByText('调节窗帘')).toBeVisible()
  await expect(page.getByText('收到指令')).toBeVisible()
})

test('超时后的旧上报不能冒充确认，收到更新的状态后恢复', async ({ page }) => {
  let ts = 10
  await page.route('**/AI/devices', route => reply(route, {
    devices: devices('online', ts === 10 ? 'off' : 'on').map(d => ({ ...d, ts }))
  }))
  await page.route('**/AI/devices/control', route => reply(route, { status_code: 4001, status_msg: '执行状态未知' }))
  await page.goto('/')
  const lamp = page.getByRole('article').filter({ hasText: '客厅灯' })
  await control(page, '客厅灯').click()
  await expect(lamp).toContainText('未确认')
  await button(page, '刷新设备').click()
  await expect(lamp).toContainText('未确认')
  ts = 11
  await button(page, '刷新设备').click()
  await expect(lamp).toContainText('已开启')
  await expect(lamp).not.toContainText('未确认')
})

test('同一轮成功与超时分别展示，工具事件按设备区分', async ({ page }) => {
  const tools = [
    { name: 'control_device', args: { device_id: 'relay_light', action: 'on' }, ok: true,
      result: { device_id: 'relay_light', state: { power: 'on' }, latency_ms: 1 } },
    { name: 'control_device', args: { device_id: 'relay_fan', action: 'on' }, ok: false,
      error: '风扇在 3 秒内没有回执' }
  ]
  await page.route('**/AI/chat/send-stream-new-session', route => {
    const frames = [{ sessionId: 'test' }, ...tools.map(t => ({ delta: '\u0000TOOL\u0000' + JSON.stringify(t) }))]
    return route.fulfill({ contentType: 'text/event-stream',
      body: frames.map(x => 'data: ' + JSON.stringify(x) + '\n\n').join('') + 'data: [DONE]\n\n' })
  })
  await page.goto('/')
  await button(page, '同时打开小灯和风扇').click()
  await button(page, '发送').click()
  const messages = page.getByRole('log')
  await expect(messages).toContainText('已开启')
  await expect(messages).toContainText('未确认')
  await expect(page.getByRole('article').filter({ hasText: '风扇' })).toContainText('未确认')
  await messages.getByText('执行详情').click()
  await expect(messages.getByText('风扇在 3 秒内没有回执')).toBeVisible()
})

test('正在读取历史时不会显示可以发送的按钮', async ({ page }) => {
  await page.route('**/AI/chat/sessions', route => reply(route, { sessions: [{ sessionId: 's1', name: '第二天' }] }))
  let release
  const ready = new Promise(resolve => { release = resolve })
  await page.route('**/AI/chat/history', async route => {
    await ready
    await reply(route, { history: [] })
  })
  await page.goto('/')
  await button(page, '历史会话').click()
  await button(page, '第二天').click()
  await page.getByRole('textbox').fill('开灯')
  await expect(button(page, '发送')).toBeDisabled()
  release()
  await expect(button(page, '发送')).toBeEnabled()
})

test('手动指令超时前已刷新到同秒的不同状态，不会卡在未确认', async ({ page }) => {
  let power = 'off'
  let fail
  const ready = new Promise(resolve => { fail = resolve })
  await page.route('**/AI/devices', route => reply(route, {
    devices: devices('online', power).map(d => ({ ...d, ts: 10 }))
  }))
  await page.route('**/AI/devices/control', async route => {
    await ready
    return reply(route, { status_code: 4001, status_msg: '超时' })
  })
  await page.goto('/')
  const lamp = control(page, '客厅灯')
  await expect(lamp).toBeEnabled()
  await lamp.click()
  await expect(lamp).toBeDisabled()
  power = 'on'
  await button(page, '刷新设备').click()
  await expect(lamp).toBeChecked()
  fail()
  await expect(lamp).toBeEnabled()
  await expect(page.getByRole('article').filter({ hasText: '客厅灯' })).toContainText('已开启')
})
