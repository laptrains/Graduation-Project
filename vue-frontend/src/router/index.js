import { createRouter, createWebHistory } from 'vue-router'
import AIChat from '../views/AIChat.vue'

const routes = [
  {
    path: '/',
    redirect: '/ai-chat'
  },
  {
    path: '/menu',
    redirect: '/ai-chat'
  },
  {
    path: '/ai-chat',
    name: 'AIChat',
    component: AIChat
  }
]

const router = createRouter({
  history: createWebHistory(process.env.BASE_URL),
  routes
})

export default router
