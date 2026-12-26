/**
 * @file Punto de Entrada de la Aplicación
 * @description Configuración inicial de Vue 3, Vuetify y plugins
 * @author Arquitecto de Software Senior
 */

import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';

// Importar estilos
import 'vuetify/styles';
import '@mdi/font/css/materialdesignicons.css';
import './assets/scss/main.scss';

// Importar App y Router
import App from './App.vue';
import router from './router';
import { setupBackButton } from './native/backButton';
import { useAuthStore } from './stores/authStore';
import { useThemeStore } from './stores/themeStore';

// ============================================
// CONFIGURACIÓN DE I18N (Internacionalización)
// ============================================

import { i18n } from './i18n';

// ============================================
// CONFIGURACIÓN DE VUETIFY
// ============================================

// Paleta del panel de control (Tailwind "slate" + azul), plana: bordes finos en vez de sombras.
// Todas las combinaciones de texto/fondo cumplen contraste AA (4,5:1).
const lightTheme = {
  dark: false,
  colors: {
    primary: import.meta.env.VITE_LIGHT_THEME_PRIMARY || '#1D4ED8', // blue-700
    secondary: import.meta.env.VITE_LIGHT_THEME_SECONDARY || '#475569', // slate-600
    accent: import.meta.env.VITE_LIGHT_THEME_ACCENT || '#047857', // emerald-700
    error: '#E11D48', // rose-600
    info: '#2563EB', // blue-600
    success: '#047857', // emerald-700
    warning: '#B45309', // amber-700
    background: '#F8FAFC', // slate-50
    surface: '#FFFFFF',
    'on-background': '#0F172A', // slate-900
    'on-surface': '#0F172A',
  },
  // Bordes de Vuetify teñidos de slate. La opacidad queda la de Vuetify (0.12): divisores,
  // alertas y barras de progreso la usan sobre su propio color y con 1 se verían sólidos.
  // slate-900 al 12% sobre blanco ≈ slate-200 del panel.
  variables: {
    'border-color': '#0F172A',
  },
};

const darkTheme = {
  dark: true,
  colors: {
    primary: import.meta.env.VITE_DARK_THEME_PRIMARY || '#60A5FA', // blue-400
    secondary: import.meta.env.VITE_DARK_THEME_SECONDARY || '#334155', // slate-700
    accent: import.meta.env.VITE_DARK_THEME_ACCENT || '#34D399', // emerald-400
    error: '#FB7185', // rose-400
    info: '#60A5FA', // blue-400
    success: '#34D399', // emerald-400
    warning: '#FBBF24', // amber-400
    background: '#020617', // slate-950
    surface: '#0F172A', // slate-900
    'on-background': '#F1F5F9', // slate-100
    'on-surface': '#F1F5F9',
  },
  // slate-100 al 12% sobre slate-900 ≈ slate-800 del panel
  variables: {
    'border-color': '#F1F5F9',
  },
};

const vuetify = createVuetify({
  components,
  directives,
  icons: {
    defaultSet: 'mdi',
    aliases,
    sets: {
      mdi,
    },
  },
  theme: {
    defaultTheme: import.meta.env.VITE_DEFAULT_THEME || 'system',
    themes: {
      light: lightTheme,
      dark: darkTheme,
    },
  },
  defaults: {
    global: {
      ripple: true,
    },
    VBtn: {
      rounded: 'lg',
      elevation: 0,
    },
    // Plano como el panel: borde fino, sin sombra
    VCard: {
      rounded: 'lg',
      elevation: 0,
      border: true,
    },
    // Lo que flota sobre la pantalla sí lleva sombra (como los modales del panel)
    VDialog: {
      VCard: { elevation: 12, border: false },
    },
    VMenu: {
      VCard: { elevation: 8, border: false },
    },
    VTextField: {
      density: 'comfortable',
      variant: 'outlined',
    },
    VTextarea: {
      density: 'comfortable',
      variant: 'outlined',
    },
    VSelect: {
      density: 'comfortable',
      variant: 'outlined',
    },
    VNavigationDrawer: {
      width: 300,
      temporary: false,
      floating: true,
    },
  },
});

// ============================================
// INICIALIZACIÓN DE LA APLICACIÓN
// ============================================

const app = createApp(App);

// Registrar plugins
app.use(createPinia());
app.use(vuetify);
app.use(i18n);
app.use(router);
// App de Android: el botón "atrás" navega dentro de la app en vez de cerrarla
setupBackButton(router);

// Fuente del sistema (como el panel): sin descargar Roboto de Google, ver main.scss

// Configurar tema inicial
const themeStore = useThemeStore();
const authStore = useAuthStore();

// Sincronizar con el almacenamiento local
themeStore.initialize();
authStore.initialize();

// Montar la aplicación
app.mount('#app');

// Exportar para pruebas
export { app, i18n, vuetify, router };
