/// <reference types="vite/client" />

import 'axios'

declare module 'axios' {
  interface AxiosRequestConfig {
    skipErrorToast?: boolean
  }
  interface InternalAxiosRequestConfig {
    skipErrorToast?: boolean
  }
}

declare global {
  const __APP_VERSION__: string
  const __WEB_BUILD_ID__: string
}

export {}
