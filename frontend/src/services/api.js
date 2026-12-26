/**
 * @file Servicio API
 * @description Configuración centralizada de Axios para llamadas HTTP
 * @author Arquitecto de Software Senior
 */

import axios from 'axios';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { t } from '@/i18n';
import { absolutizeUploads } from '@/utils/media';

// Crear instancia de Axios
// Las rutas ya incluyen el prefijo /api: en producción (mismo origen que el backend)
// VITE_API_BASE_URL queda vacío y las peticiones son relativas.
const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '',
  timeout: parseInt(import.meta.env.VITE_API_TIMEOUT) || 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor para agregar token de autenticación
api.interceptors.request.use((config) => {
  const authStore = useAuthStore();
  const token = authStore.getAccessToken;
  
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  
  return config;
}, (error) => {
  return Promise.reject(error);
});

// Interceptor para manejar errores de respuesta
// El login lee esta marca para explicar por qué se cerró la sesión
export const SUSPENDED_KEY = 'converxar_suspended_until';

api.interceptors.response.use(
  // App de Android: las rutas /uploads de la respuesta pasan a la dirección del servidor
  (response) => {
    absolutizeUploads(response.data);
    return response;
  },
  async (error) => {
    const authStore = useAuthStore();
    const notificationStore = useNotificationStore();
    const originalRequest = error.config;
    
    // Las propias rutas de refresh/logout no deben disparar otro refresh (evita bucles)
    const isAuthSessionRequest = /\/api\/auth\/(refresh|logout)$/.test(originalRequest?.url || '');

    // Si es un error 401 (No autorizado) y no es una solicitud de refresh
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthSessionRequest) {
      originalRequest._retry = true;
      
      try {
        // Intentar refrescar el token
        const success = await authStore.refreshToken();
        
        if (success) {
          // Reintentar la solicitud original
          return api(originalRequest);
        } else {
          // Token de refresh también expirado, cerrar sesión
          authStore.logout();
          notificationStore.error(t('errors.sessionExpired'));
        }
      } catch (refreshError) {
        console.error('Error al refrescar token:', refreshError);
        authStore.logout();
        notificationStore.error(t('errors.authError'));
      }
    }
    
    // Cuenta suspendida por moderación: se cierra la sesión y el login muestra hasta cuándo.
    // (El propio logout también responde 403: no se vuelve a entrar acá)
    if (error.response?.status === 403 && error.response.data?.error === 'account_suspended' && !isAuthSessionRequest) {
      // Con sesión abierta: se cierra y el login lo explica (el login fallido lo explica solo)
      if (authStore.isAuthenticated) {
        try { sessionStorage.setItem(SUSPENDED_KEY, error.response.data.suspended_until || ''); } catch { /* sin almacenamiento */ }
        authStore.logout();
      }
      return Promise.reject(error);
    }

    // Pedidos en segundo plano ({ silent: true }): el que llama maneja el error, sin avisos
    if (error.config?.silent) return Promise.reject(error);

    // Manejar otros errores
    if (error.response) {
      const status = error.response.status;
      const data = error.response.data;
      
      // Mostrar notificación para errores comunes
      if (status >= 500) {
        notificationStore.error(t('errors.serverErrorRetry'));
      } else if (status === 403) {
        notificationStore.error(data.message || t('errors.forbidden'));
      } else if (status === 404) {
        notificationStore.error(data.message || t('errors.notFound'));
      } else if (status === 429) {
        notificationStore.warning(t('errors.tooManyRequests'));
      } else if (status === 400 && data.message) {
        notificationStore.error(data.message);
      }
    } else if (error.code === 'ECONNABORTED') {
      notificationStore.error(t('errors.timeout'));
    } else if (!navigator.onLine) {
      notificationStore.error(t('errors.offline'));
    }
    
    return Promise.reject(error);
  }
);

// Funciones de conveniencia
const get = (url, config = {}) => {
  return api.get(url, config);
};

const post = (url, data = {}, config = {}) => {
  return api.post(url, data, config);
};

const put = (url, data = {}, config = {}) => {
  return api.put(url, data, config);
};

const patch = (url, data = {}, config = {}) => {
  return api.patch(url, data, config);
};

const del = (url, config = {}) => {
  return api.delete(url, config);
};

// Configuración para subida de archivos
const upload = (url, file, config = {}) => {
  const formData = new FormData();
  formData.append('file', file);
  
  return api.post(url, formData, {
    ...config,
    headers: {
      ...config.headers,
      'Content-Type': 'multipart/form-data',
    },
  });
};

export default {
  get,
  post,
  put,
  patch,
  del,
  // Mismo nombre que en axios: los stores llaman api.delete(...)
  delete: del,
  upload,
  // Exportar instancia para acceso directo
  instance: api,
};
