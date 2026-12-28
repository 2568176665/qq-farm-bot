import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { getApiErrorMessage } from '@/api'
import { useAppStore } from '@/stores/app'
import { useToastStore } from '@/stores/toast'
import App from './App.vue'
import router from './router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'
import './styles/tokens.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// Global Error Handling
const toast = useToastStore()

app.config.errorHandler = (err: any, _instance, info) => {
  // axios 错误已由请求拦截器统一提示，不要再冒泡成「应用错误」重复弹窗。
  if (err && typeof err === 'object' && 'isAxiosError' in err)
    return
  console.error('全局 Vue 错误:', err, info)
  const message = getApiErrorMessage(err, String(err))
  if (message.includes('ResizeObserver loop'))
    return
  toast.error(`应用错误: ${message}`)
}

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  if (reason && typeof reason === 'object' && 'isAxiosError' in reason)
    return

  console.error('Unhandled Rejection:', reason)
  const message = getApiErrorMessage(reason, String(reason))
  toast.error(`异步错误: ${message}`)
})

window.onerror = (message, _source, _lineno, _colno, error) => {
  console.error('Global Error:', message, error)
  if (String(message).includes('Script error'))
    return
  toast.error(`系统错误: ${getApiErrorMessage(error || message, String(message))}`)
}

// 主题只存储在浏览器本地，启动时挂载前统一应用，并注册 system 模式监听。
const appStore = useAppStore()
appStore.initTheme()

app.mount('#app')
