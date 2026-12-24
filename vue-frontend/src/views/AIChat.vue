<template>
  <div class="console">
    <header class="bar">
      <div class="brand"><img src="/home.svg" alt="">GopherAI</div>
      <nav>
        <button class="active" aria-current="page" @click="panel = ''">控制台</button>
        <button @click="panel = '操作记录'">操作记录</button>
      </nav>
      <span class="connection" :class="{ connected: count === 3 }" role="status">{{ connection }}</span>
      <button class="icon" aria-label="设置" title="设置" @click="panel = '设置'"><Setting/></button>
    </header>
    <main>
      <section class="room" aria-label="客厅设备">
        <div class="room-title">
          <h1>客厅</h1>
          <span>{{ count }} 台设备在线</span>
          <button class="icon" aria-label="刷新设备" title="刷新设备" :disabled="syncing" @click="refresh">
            <Refresh :class="{ rotating: syncing }"/>
          </button>
        </div>
        <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
        <div class="grid">
          <article v-for="d in devices" :key="d.id" class="device"
            :class="{ curtain: d.id === 'servo_curtain', enabled: d.on, unavailable: !d.available }">
            <div class="drawing">
              <DeviceArt :id="d.id" :on="d.on" :percent="d.percent"/>
            </div>
            <div class="readout">
              <h2>{{ d.name }}</h2>
              <span aria-live="polite">{{ d.id === 'servo_curtain' && preview != null ? preview + '%' : d.status }}</span>
            </div>
            <input v-if="d.id === 'servo_curtain'" aria-label="窗帘开度" type="range" min="0" max="100"
              :disabled="d.disabled" :value="preview ?? d.percent" :style="{ '--fill': (preview ?? d.percent) + '%' }"
              @input="preview = +$event.target.value" @change="setCurtain(d, $event)" @pointercancel="preview = null">
            <button v-else class="toggle" role="switch" :aria-label="d.name" :aria-checked="d.on"
              :disabled="d.disabled" @click="control(d)"></button>
          </article>
        </div>
      </section>

      <section class="assistant" aria-label="AI 助手">
        <header class="chat-title">
          <svg viewBox="0 0 32 32" class="spark" aria-hidden="true">
            <path d="M16 2Q18 14 30 16Q18 18 16 30Q14 18 2 16Q14 14 16 2Z"/>
          </svg>
          <h2>AI 助手</h2>
          <button class="icon" aria-label="历史会话" title="历史会话" @click="panel = '历史会话'"><Clock/></button>
          <button class="new" @click="createNewSession" :disabled="bindingSession"><Plus/>新对话</button>
        </header>
        <div ref="messagesRef" class="messages" role="log" aria-label="对话内容">
          <button v-if="currentSession?.hasMore" class="earlier" :disabled="currentSession.loadingMore" @click="loadMoreHistory">
            {{ currentSession.loadingMore ? '加载中…' : '加载更早消息' }}
          </button>
          <div v-if="!visibleMessages.length" class="welcome">
            <span class="star">✦</span>
            <h3>{{ selectedModel === '3' ? '想让客厅有什么变化？' : '今天想聊点什么？' }}</h3>
            <p v-if="selectedModel === '3'">试试同时控制多台设备</p>
            <button v-if="selectedModel === '3'" @click="suggest('把灯打开，窗帘拉开一半')">把灯打开，窗帘拉开一半 <ArrowRight/></button>
            <p v-else>普通对话模式下不会控制设备</p>
          </div>
          <div v-for="(msg, index) in visibleMessages" :key="index" class="message" :class="{ mine: msg.role === 'user' }">
            <div v-if="msg.content" class="bubble" v-html="renderMarkdown(msg.content)"></div>
            <ToolReceipt v-if="msg.tools?.length" :tools="msg.tools"/>
          </div>
          <p v-if="loading && !streamMessage?.content" class="thinking">正在处理…</p>
        </div>
        <div class="composer">
          <div v-if="selectedModel === '3'" class="suggestions" role="group" aria-label="同时打开">
            <span>同时打开</span>
            <button v-for="item in shortcuts" :key="item.question" :title="item.question"
              :aria-label="'同时打开' + item.first + '和' + item.second"
              @click="suggest(item.question)" :disabled="loading">
              {{ item.first }}<Plus aria-hidden="true"/>{{ item.second }}
            </button>
          </div>
          <button v-else class="mode" @click="panel = '设置'">普通对话 · 切换模式</button>
          <form @submit.prevent="sendMessage">
            <textarea v-model="inputMessage" ref="messageInput" :disabled="loading" rows="1"
              aria-label="消息" :placeholder="selectedModel === '3' ? '输入指令…' : '输入消息…'"
              @keydown.enter.exact="onEnter"></textarea>
            <button type="submit" class="send" aria-label="发送" :disabled="!inputMessage.trim() || loading || currentSession?.loadingMore"><Position/></button>
          </form>
        </div>
      </section>
    </main>

    <dialog ref="drawer" :aria-label="panel" @close="panel = ''" @click.self="panel = ''">
      <section class="sheet">
        <header><h2>{{ panel }}</h2><button class="icon" aria-label="关闭" @click="panel = ''"><Close/></button></header>
        <template v-if="panel === '设置'">
          <label>对话模式
            <select v-model="selectedModel">
              <option value="3">MCP 设备控制</option><option value="1">普通对话</option>
            </select>
          </label>
          <label>流式回复<input type="checkbox" v-model="isStreaming"></label>
          <p>开启后，回复会逐步显示，可展开查看工具调用和设备响应耗时。</p>
        </template>
        <template v-if="panel === '历史会话'">
          <button class="sync" :disabled="tempSession || loading" @click="syncHistory(); panel = ''"><Refresh/>同步当前会话</button>
          <p v-if="!sessions.length">暂无历史会话</p>
          <button class="history" v-for="session in sessions" :key="session.id" :class="{ selected: currentSessionId === session.id }"
            @click="switchSession(session.id); panel = ''">{{ session.name }}</button>
        </template>
        <template v-if="panel === '操作记录'">
          <p>{{ records.length ? '本页最近 50 条手动操作和流式工具调用' : '本页还没有操作记录' }}</p>
          <div v-for="(entry, i) in records" :key="i" class="entry">
            <div><b>{{ receipt(entry).task }}</b><span>{{ receipt(entry).label }}</span></div>
            <p>{{ entry.time }} · {{ entry.source }}<span v-if="entry.result?.latency_ms != null"> · {{ entry.result.latency_ms }} ms</span></p>
            <p v-if="entry.error">{{ entry.error }}</p>
          </div>
        </template>
      </section>
    </dialog>
  </div>
</template>

<script>
import { ref, reactive, nextTick, computed, onMounted, onUnmounted, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowRight, Clock, Close, Plus, Position, Refresh, Setting } from '@element-plus/icons-vue'
import api from '../utils/api'
import { useDevices, receipt } from '../utils/useDevices'
import DeviceArt from '../components/DeviceArt.vue'
import ToolReceipt from '../components/ToolReceipt.vue'

export default {
  name: 'AIChat',
  components: { DeviceArt, ToolReceipt, ArrowRight, Clock, Close, Plus, Position, Refresh, Setting },
  setup() {
    // 历史消息分页大小（后端单页上限 100）
    const HISTORY_PAGE_SIZE = 30
    // 后端工具事件前缀，需与 common/aihelper/model.go 的 toolEventPrefix 一致
    const TOOL_EVENT_PREFIX = '\u0000TOOL\u0000'

    // 会话集合：{ [sessionId]: { id, name, messages, loaded, page, total, hasMore, loadingMore } }
    const sessions = ref({})
    const currentSessionId = ref(null)
    const tempSession = ref(true)
    // 新会话在拿到后端 sessionId 之前的暂存消息，拿到 id 后整体移交给 sessions
    const tempMessages = ref([])
    const inputMessage = ref('')
    // 非流式请求正在等待响应的会话 key（sessionId 或 'temp'）
    const pendingKey = ref(null)
    // 当前流式任务：{ sessionKey, content, status }
    const streamState = ref(null)
    const messagesRef = ref(null)
    const messageInput = ref(null)
    const selectedModel = ref('3')
    const isStreaming = ref(true)
    // 当前流式请求的 AbortController（非响应式）
    let streamAbort = null
    onUnmounted(() => streamAbort?.abort())
    // 绑定 sessionId 前，即使切换到历史会话，也要保护首条问题。
    const bindingSession = computed(() => pendingKey.value === 'temp' || streamState.value?.sessionKey === 'temp')

    // 当前视图对应的 key：'temp' 或 sessionId
    const activeKey = computed(() => (tempSession.value ? 'temp' : String(currentSessionId.value || '')))
    const currentSession = computed(() => (tempSession.value ? null : sessions.value[currentSessionId.value] || null))
    const currentMessages = computed(() => {
      if (tempSession.value) return tempMessages.value
      const sess = sessions.value[currentSessionId.value]
      return sess ? sess.messages : []
    })
    // 只有流式任务属于当前视图时才渲染"正在输出"的气泡
    const streamMessage = computed(() => {
      const s = streamState.value
      return s && s.sessionKey === activeKey.value ? s : null
    })
    const loading = computed(() => {
      if (pendingKey.value && pendingKey.value === activeKey.value) return true
      const s = streamState.value
      return Boolean(s && s.status === 'streaming' && s.sessionKey === activeKey.value)
    })

    const isStreamingFor = (key) => Boolean(
      streamState.value &&
      streamState.value.sessionKey === key &&
      streamState.value.status === 'streaming'
    )

    const createSessionState = (id, name) => ({
      id,
      name: name || `会话 ${id}`,
      messages: [],
      loaded: false,
      page: 0,
      total: 0,
      hasMore: false,
      loadingMore: false,
      // 游标分页锚点：已加载最早消息的 id（0 表示尚未从后端拉取过）
      cursorId: 0
    })

    const messagesArrayOf = (key) => {
      if (key === 'temp') return tempMessages.value
      const sess = sessions.value[key]
      return sess ? sess.messages : null
    }


    // 渲染前先做 HTML 转义：用户输入与模型输出都可能包含 <img onerror>、<script> 等标签，
    // 不转义直接进 v-html 会形成存储型 XSS（历史消息读取时再次触发）
    const escapeHtml = (text) => String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')

    const renderMarkdown = (text) => {
      if (!text && text !== '') return ''
      return escapeHtml(text)
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        .replace(/`(.*?)`/g, '<code>$1</code>')
        .replace(/\n/g, '<br>')
    }

    const loadSessions = async () => {
      try {
        const response = await api.get('/AI/chat/sessions')
        if (response.data && response.data.status_code === 1000 && Array.isArray(response.data.sessions)) {
          const sessionMap = {}
          response.data.sessions.forEach(s => {
            const sid = String(s.sessionId)
            sessionMap[sid] = createSessionState(sid, s.name)
          })
          sessions.value = { ...sessionMap, ...sessions.value }
        }
      } catch (error) {
        console.error('Load sessions error:', error)
      }
    }

    // 拉取指定页历史：page=1 为最新一页。同时记录游标锚点（本页最早消息的 id），
    // 供"加载更早消息"走游标分页，避免翻页期间新消息追加导致页间重复/漏读
    const fetchHistoryPage = async (sid, page) => {
      const sess = sessions.value[sid]
      if (!sess) return null
      const response = await api.post('/AI/chat/history', {
        sessionId: sid,
        page,
        pageSize: HISTORY_PAGE_SIZE
      })
      if (!response.data || response.data.status_code !== 1000 || !Array.isArray(response.data.history)) {
        throw new Error((response.data && response.data.status_msg) || '获取历史失败')
      }
      const fetched = response.data.history.map(item => ({
        id: Number(item.id || 0),
        role: item.is_user ? 'user' : 'assistant',
        content: item.content
      }))
      // fetched 为升序，第一条是本页最早的消息
      sess.cursorId = fetched.length ? fetched[0].id : 0
      // page>1 是更早的消息，拼接到头部
      sess.messages = page <= 1 ? fetched : [...fetched, ...sess.messages]
      sess.page = page
      sess.total = Number(response.data.total || 0)
      sess.hasMore = Boolean(response.data.hasMore)
      sess.loaded = true
      return sess
    }

    // 游标分页：拉取 id < cursorId 的更早消息并拼到头部。
    // 以消息 id 为锚点，翻页期间后台流式写入新消息不会造成重复或漏读
    const fetchHistoryBefore = async (sid, beforeId) => {
      const sess = sessions.value[sid]
      if (!sess || !beforeId) return null
      const response = await api.post('/AI/chat/history', {
        sessionId: sid,
        beforeId,
        pageSize: HISTORY_PAGE_SIZE
      })
      if (!response.data || response.data.status_code !== 1000 || !Array.isArray(response.data.history)) {
        throw new Error((response.data && response.data.status_msg) || '获取历史失败')
      }
      const fetched = response.data.history.map(item => ({
        id: Number(item.id || 0),
        role: item.is_user ? 'user' : 'assistant',
        content: item.content
      }))
      // 防御：仅保留确实早于当前锚点的消息，杜绝任何来源的重复
      const older = fetched.filter(m => m.id && m.id < beforeId)
      if (older.length) {
        sess.cursorId = older[0].id
        sess.messages = [...older, ...sess.messages]
      }
      sess.hasMore = Boolean(response.data.hasMore)
      return sess
    }

    // 新会话拿到后端 sessionId：暂存消息整体移交（引用转移，不复制）
    const bindTempSession = (sid) => {
      const messages = tempMessages.value
      const existing = sessions.value[sid]
      if (existing) {
        existing.messages = messages
      } else {
        sessions.value[sid] = {
          ...createSessionState(sid, '新会话'),
          messages,
          loaded: true,
          page: 1,
          total: messages.length,
          hasMore: false
        }
      }
      tempMessages.value = []
      return sessions.value[sid]
    }

    const createNewSession = () => {
      if (bindingSession.value) return
      inputMessage.value = ''
      currentSessionId.value = 'temp'
      tempSession.value = true
      tempMessages.value = []
      // focus input
      nextTick(() => {
        if (messageInput.value) messageInput.value.focus()
      })
    }

    const switchSession = async (sessionId) => {
      const sid = String(sessionId)
      const sess = sessions.value[sid]
      if (!sess) return
      if (!tempSession.value && currentSessionId.value === sid) {
        await nextTick()
        scrollToBottom()
        return
      }

      // 不中断后台流式任务：它只写自己会话的数组，不会串到当前视图
      currentSessionId.value = sid
      tempSession.value = false

      // 首次进入该会话时拉最新一页；正在流式输出的会话保持本地内容，避免被 DB 覆盖
      if (!sess.loaded && !sess.loadingMore && !isStreamingFor(sid)) {
        sess.loadingMore = true
        try {
          await fetchHistoryPage(sid, 1)
        } catch (err) {
          console.error('Load history error:', err)
          ElMessage.error('加载历史失败')
        } finally {
          sess.loadingMore = false
        }
      }

      await nextTick()
      scrollToBottom()
    }

    const syncHistory = async () => {
      const sess = currentSession.value
      if (!sess) {
        ElMessage.warning('请选择已有会话进行同步')
        return
      }
      if (sess.loadingMore) return
      if (isStreamingFor(sess.id)) {
        ElMessage.warning('当前会话正在生成回复，请稍后再同步')
        return
      }

      const el = messagesRef.value
      const prevHeight = el ? el.scrollHeight : 0
      const prevTop = el ? el.scrollTop : 0
      const atBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 40 : true

      sess.loadingMore = true
      try {
        await fetchHistoryPage(sess.id, 1)
        await nextTick()
        if (atBottom) {
          scrollToBottom()
        } else if (el) {
          // 重新加载第一页后保持用户当前的阅读位置
          el.scrollTop = el.scrollHeight - prevHeight + prevTop
        }
      } catch (err) {
        console.error('Sync history error:', err)
        ElMessage.error('请求历史数据失败')
      } finally {
        sess.loadingMore = false
      }
    }

    // 向上翻页：以游标（最早消息 id）加载更早的一页并保持滚动位置不跳动
    const loadMoreHistory = async () => {
      const sess = currentSession.value
      if (!sess || !sess.hasMore || sess.loadingMore) return

      const el = messagesRef.value
      const prevHeight = el ? el.scrollHeight : 0
      const prevTop = el ? el.scrollTop : 0

      sess.loadingMore = true
      try {
        await fetchHistoryBefore(sess.id, sess.cursorId)
        await nextTick()
        if (el) el.scrollTop = el.scrollHeight - prevHeight + prevTop
      } catch (err) {
        console.error('Load more history error:', err)
        ElMessage.error('加载更早消息失败')
      } finally {
        sess.loadingMore = false
      }
    }


    // 流式收尾：把累积的内容落到目标会话的消息数组里（与视图无关，切走了也不会写错会话）
    const finalizeStream = (state, keepContent) => {
      if (streamState.value === state) streamState.value = null
      const text = state.content
      const arr = messagesArrayOf(state.sessionKey)
      if (!arr || !keepContent || (!text && !state.tools.length)) return
      arr.push({ role: 'assistant', content: text, tools: state.tools })
      if (state.sessionKey !== 'temp') {
        const sess = sessions.value[state.sessionKey]
        if (sess) sess.total += 1
      }
      if (state.sessionKey === activeKey.value) {
        nextTick(() => scrollToBottom())
      }
    }

    // 流被中断（连接断开 / 未收到 [DONE] 就 EOF）：保留已生成的部分内容并明确提示，
    // 不能当作正常完成静默收尾（截断的回答会被误认为完整结果）
    const handleInterruptedStream = (state) => {
      finalizeStream(state, true)
      ElMessage.error(state.content || state.tools.length ? '流式传输中断，已保留已生成内容' : '流式连接中断，未收到任何内容')
    }

    const sendMessage = async () => {
      const question = inputMessage.value.trim()
      if (!question) {
        ElMessage.warning('请输入消息内容')
        return
      }
      if (loading.value || currentSession.value?.loadingMore) return
      if (streamState.value || pendingKey.value) {
        ElMessage.warning('其他会话正在生成回复，请稍后发送')
        return
      }
      if (!tempSession.value && !currentSession.value) {
        ElMessage.warning('请先选择或新建会话')
        return
      }

      // 记住本轮消息属于哪个会话，后续所有写入都以它为准
      const startKey = activeKey.value
      const target = messagesArrayOf(startKey)
      inputMessage.value = ''
      target.push({ role: 'user', content: question })
      if (currentSession.value) currentSession.value.total += 1

      await nextTick()
      scrollToBottom()

      try {
        if (isStreaming.value) {
          await handleStreaming(question, startKey)
        } else {
          await handleNormal(question, startKey)
        }
      } catch (err) {
        console.error('Send message error:', err)
        if (!err || err.name !== 'AbortError') {
          ElMessage.error((err && err.message) || '发送失败，请重试')
        }
        // 回滚本轮用户消息（若后端已落库，可用"同步历史"纠正）
        const arr = target
        if (arr && arr.length && arr[arr.length - 1].role === 'user') {
          arr.pop()
          const sess = startKey === 'temp' ? null : sessions.value[startKey]
          if (sess) sess.total = Math.max(0, sess.total - 1)
        }
      } finally {
        refresh()
        await nextTick()
        scrollToBottom()
      }
    }

    async function handleStreaming(question, startKey) {
      const isTempStart = startKey === 'temp'
      // 流式状态与视图绑定解耦：只记录归属的 sessionKey，切换会话不会写错数组
      // 必须是 reactive：直接改原始对象不会触发视图更新，且 ref 里存放的是深层代理，
      // 用原始对象做 === 比较会永远失败（导致 streamState 清不掉、按钮一直停在“发送中”）
      const state = reactive({ sessionKey: startKey, content: '', status: 'streaming', tools: [] })
      const controller = new AbortController()
      streamAbort = controller
      streamState.value = state

      const url = isTempStart
        ? '/api/AI/chat/send-stream-new-session'
        : '/api/AI/chat/send-stream'
      const body = isTempStart
        ? { question: question, modelType: selectedModel.value }
        : { question: question, modelType: selectedModel.value, sessionId: startKey }

      try {
        // 创建 fetch 连接读取 SSE 流
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        })

        if (!response.ok || !response.body) throw new Error('流式请求失败')

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        // 追加一段增量文本：state 是 reactive，改它即可触发增量渲染
        const appendChunk = async (text) => {
          if (!text) return
          state.content += text
          // 只有正在看这个会话时才滚动，后台流不打扰用户
          if (state.sessionKey === activeKey.value) {
            await nextTick()
            scrollToBottom()
          }
        }

        // 收到 [DONE] 即视为结束，不再依赖代理及时关闭连接
        let finished = false
        // eslint-disable-next-line no-constant-condition
        while (!finished) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          // 按行分割，保留未完成的行
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''

          for (const line of lines) {
            const trimmedLine = line.trim()
            if (!trimmedLine.startsWith('data:')) continue
            // SSE 格式：data: <json|content>
            const data = trimmedLine.slice(5).trim()
            if (!data) continue
            if (data === '[DONE]') {
              finished = true
              break
            }

            let parsed = null
            if (data.startsWith('{')) {
              try {
                parsed = JSON.parse(data)
              } catch (e) {
                parsed = null // 不是 JSON，当作正文
              }
            }

            if (parsed) {
              // 新会话首次拿到 sessionId：把暂存消息移交给会话集合
              if (parsed.sessionId && state.sessionKey === 'temp') {
                const newSid = String(parsed.sessionId)
                const sess = bindTempSession(newSid)
                if (!sess.name || sess.name === '新会话') sess.name = question
                // 用户若已切到别的会话，不要把他拽回新会话
                if (tempSession.value) {
                  currentSessionId.value = newSid
                  tempSession.value = false
                }
                state.sessionKey = newSid
                continue
              }
              if (parsed.message) throw new Error(String(parsed.message))
              if (typeof parsed.delta === 'string') {
                const delta = parsed.delta
                if (delta.startsWith(TOOL_EVENT_PREFIX)) {
                  try {
                    const evt = JSON.parse(delta.slice(TOOL_EVENT_PREFIX.length))
                    if (evt && evt.name) {
                      state.tools.push(evt)
                      record(evt)
                      await nextTick()
                      if (state.sessionKey === activeKey.value) scrollToBottom()
                    }
                  } catch (e) {
                    console.warn('invalid tool event', e)
                  }
                } else {
                  await appendChunk(delta)
                }
              }
              continue
            }

            await appendChunk(data)
          }
        }

        if (finished) {
          // 主动断开，避免连接未被及时关闭时一直挂起
          try {
            await reader.cancel()
          } catch (e) {
            // ignore
          }
          finalizeStream(state, true)
        } else {
          // 连接在收到 [DONE] 之前就关闭（代理/后端/网络中断）：
          // 视为中断而不是正常完成，截断的内容要明确提示
          handleInterruptedStream(state)
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          finalizeStream(state, false)
          return
        }
        console.error('Stream error:', err)
        if (!state.content && !state.tools.length) {
          finalizeStream(state, false)
          throw err
        }
        handleInterruptedStream(state)
      } finally {
        if (streamAbort === controller) streamAbort = null
      }
    }

    async function handleNormal(question, startKey) {
      const isTempStart = startKey === 'temp'
      pendingKey.value = startKey
      try {
        if (isTempStart) {
          const response = await api.post('/AI/chat/send-new-session', {
            question: question,
            modelType: selectedModel.value
          })
          if (!response.data || response.data.status_code !== 1000) {
            throw new Error((response.data && response.data.status_msg) || '发送失败')
          }
          const newSid = String(response.data.sessionId)
          const sess = bindTempSession(newSid)
          sess.name = question
          sess.messages.push({ role: 'assistant', content: response.data.Information || '' })
          sess.total = sess.messages.length
          if (tempSession.value) {
            currentSessionId.value = newSid
            tempSession.value = false
          }
        } else {
          const response = await api.post('/AI/chat/send', {
            question: question,
            modelType: selectedModel.value,
            sessionId: startKey
          })
          if (!response.data || response.data.status_code !== 1000) {
            throw new Error((response.data && response.data.status_msg) || '发送失败')
          }
          const sess = sessions.value[startKey]
          if (sess) {
            sess.messages.push({ role: 'assistant', content: response.data.Information || '' })
            sess.total += 1
          }
        }
        await nextTick()
        scrollToBottom()
      } finally {
        if (pendingKey.value === startKey) pendingKey.value = null
      }
    }


    const scrollToBottom = () => {
      if (messagesRef.value) {
        try {
          messagesRef.value.scrollTop = messagesRef.value.scrollHeight
        } catch (e) {
          // ignore
        }
      }
    }

    onMounted(() => {
      loadSessions()
    })

    const { devices, count, connection, problem, syncing, records, refresh, record, control } = useDevices()
    const panel = ref('')
    const drawer = ref(null)
    watch(panel, name => {
      if (name) drawer.value.showModal()
      else drawer.value.close()
    })

    const preview = ref(null)
    const setCurtain = (device, event) => {
      const percent = Number(event.target.value)
      preview.value = null
      // 滑动只预览目标值，松手发一条指令，收到设备确认前恢复已知值。
      event.target.value = device.percent
      if (percent !== device.percent) control(device, percent)
    }

    const visibleMessages = computed(() => streamMessage.value
      ? [...currentMessages.value, streamMessage.value]
      : currentMessages.value)
    const shortcuts = [
      { first: '小灯', second: '风扇', question: '同时打开小灯和风扇' },
      { first: '风扇', second: '窗帘', question: '打开风扇，同时把窗帘全部拉开' },
      { first: '小灯', second: '窗帘', question: '打开小灯，同时把窗帘全部拉开' }
    ]
    const suggest = (question) => {
      inputMessage.value = question
      messageInput.value?.focus()
    }
    const onEnter = (event) => {
      if (event.isComposing) return
      event.preventDefault()
      sendMessage()
    }
    return {
      sessions: computed(() => Object.values(sessions.value)),
      devices, count, connection, problem, syncing, records, refresh, control, receipt,
      panel, drawer, preview, setCurtain, visibleMessages, suggest, shortcuts, onEnter,
      bindingSession,
      currentSessionId,
      tempSession,
      currentSession,
      streamMessage,
      inputMessage,
      loading,
      messagesRef,
      messageInput,
      selectedModel,
      isStreaming,
      renderMarkdown,
      createNewSession,
      switchSession,
      syncHistory,
      loadMoreHistory,
      sendMessage
    }
  }
}
</script>

<style scoped src="./console.css"></style>
