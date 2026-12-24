import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { ElIcon } from 'element-plus'
import 'element-plus/theme-chalk/base.css'
import 'element-plus/theme-chalk/el-icon.css'
import 'element-plus/theme-chalk/el-message.css'

const app = createApp(App)
app.use(router)
app.component('ElIcon', ElIcon)
app.mount('#app')
