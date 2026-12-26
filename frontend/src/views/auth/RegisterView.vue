<!--
 * @file RegisterView.vue
 * @description Vista de registro de usuario
 * @author Arquitecto de Software Senior
 -->

<template>
  <div class="register-view">
    <!-- Header -->
    <div class="register-header text-center mb-4 mb-sm-6">
      <v-avatar
        color="primary"
        :size="smAndUp ? 72 : 56"
        class="mb-3 mx-auto"
      >
        <v-icon icon="mdi-account-plus" :size="smAndUp ? 36 : 28" color="white" />
      </v-avatar>
      <h1 class="text-h5 text-sm-h4 font-weight-bold">
        {{ $t('auth.register') }}
      </h1>
      <p class="text-body-2 text-sm-subtitle-1 text-grey mb-0">
        {{ $t('auth.createNewAccount') }}
      </p>
    </div>

    <!-- Formulario de registro -->
    <v-form
      ref="registerForm"
      v-model="isValid"
      lazy-validation
      @submit.prevent="handleRegister"
      class="register-form"
    >
      <!-- Campos en dos columnas desde tablet (sm), apilados en celular -->
      <v-row dense>
        <!-- Nombre -->
        <v-col cols="12" sm="6">
          <v-text-field
            v-model="form.first_name"
            :label="$t('auth.firstName')"
            :rules="nameRules"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-account-outline"
            clearable
            autocomplete="given-name"
          />
        </v-col>

        <!-- Apellido -->
        <v-col cols="12" sm="6">
          <v-text-field
            v-model="form.last_name"
            :label="$t('auth.lastName')"
            :rules="nameRules"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-account-outline"
            clearable
            autocomplete="family-name"
          />
        </v-col>

        <!-- Nombre de usuario -->
        <v-col cols="12" sm="6">
          <v-text-field
            v-model="form.username"
            :label="$t('auth.username')"
            :rules="usernameRules"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-at"
            clearable
            autocapitalize="off"
            autocomplete="username"
          />
        </v-col>

        <!-- Email -->
        <v-col cols="12" sm="6">
          <v-text-field
            v-model="form.email"
            :label="$t('auth.email')"
            :rules="emailRules"
            type="email"
            inputmode="email"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-email"
            :clearable="!inviteToken"
            :readonly="!!inviteToken"
            :hint="inviteToken ? $t('invite.emailLocked') : ''"
            :persistent-hint="!!inviteToken"
            autocomplete="email"
          />
        </v-col>

        <!-- Contraseña -->
        <v-col cols="12" sm="6">
          <v-text-field
            v-model="form.password"
            :label="$t('auth.password')"
            :rules="passwordRules"
            :type="showPassword ? 'text' : 'password'"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-lock"
            :append-inner-icon="showPassword ? 'mdi-eye' : 'mdi-eye-off'"
            autocomplete="new-password"
            @click:append-inner="showPassword = !showPassword"
          />
        </v-col>

        <!-- Confirmar contraseña -->
        <v-col cols="12" sm="6">
          <v-text-field
            v-model="form.confirmPassword"
            :label="$t('auth.confirmPassword')"
            :rules="confirmPasswordRules"
            :type="showPassword ? 'text' : 'password'"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-lock-check"
            :append-inner-icon="showPassword ? 'mdi-eye' : 'mdi-eye-off'"
            autocomplete="new-password"
            @click:append-inner="showPassword = !showPassword"
          />
        </v-col>

        <!-- Un solo idioma: en el que escribe y al que se le traducen los mensajes -->
        <v-col cols="12">
          <v-select
            v-model="form.language_id"
            :label="$t('auth.yourLanguage')"
            :hint="$t('auth.yourLanguageHint')"
            persistent-hint
            :rules="languageRules"
            :items="languageOptions"
            item-title="name"
            item-value="id"
            density="comfortable"
            variant="outlined"
            prepend-inner-icon="mdi-translate"
          />
        </v-col>
      </v-row>

      <!-- Términos y condiciones (antes del botón: sin aceptarlos no se puede registrar) -->
      <div class="terms-and-conditions mb-2">
        <v-checkbox
          v-model="form.acceptTerms"
          :label="$t('auth.acceptTerms')"
          density="compact"
          hide-details
        />
      </div>

      <!-- Botón de registrar -->
      <v-btn
        type="submit"
        color="primary"
        block
        size="large"
        :loading="loading"
        :disabled="!isValid || !form.acceptTerms || loading"
        rounded
        class="mb-4"
      >
        <v-icon icon="mdi-account-plus" start />
        {{ $t('auth.register') }}
      </v-btn>

      <!-- Enlace a iniciar sesión -->
      <div class="login-link text-center mt-4">
        <p class="text-body-2 text-grey">
          {{ $t('auth.alreadyHaveAccount') }}
          <v-btn
            variant="text"
            color="primary"
            :to="{ name: 'login' }"
            class="pa-0"
          >
            {{ $t('auth.login') }}
          </v-btn>
        </p>
      </div>
    </v-form>

    <!-- Diálogo de éxito -->
    <v-dialog v-model="successDialog" max-width="400">
      <v-card>
        <v-card-title class="headline success">
          {{ $t('common.success') }}
        </v-card-title>
        <v-card-text>
          {{ $t('auth.registrationSuccess') }}
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn color="primary" @click="goToHome">
            {{ $t('common.continue') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Diálogo de error -->
    <v-dialog v-model="errorDialog" max-width="400">
      <v-card>
        <v-card-title class="headline error">
          {{ $t('errors.serverError') }}
        </v-card-title>
        <v-card-text>
          {{ errorMessage }}
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn color="primary" @click="errorDialog = false">
            {{ $t('common.close') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';
import api from '@/services/api';
import { detectLocale } from '@/i18n';

// ============================================
// STORES
// ============================================

const router = useRouter();
const route = useRoute();
// Registro desde una invitación de organización: correo fijo y token para sumarse al crear la cuenta
const inviteToken = typeof route.query.invite === 'string' ? route.query.invite : '';
const authStore = useAuthStore();
const themeStore = useThemeStore();
const { t } = useI18n();
const { smAndUp } = useDisplay();

// ============================================
// ESTADO LOCAL
// ============================================

const registerForm = ref(null);
const isValid = ref(false);
const loading = ref(false);
const showPassword = ref(false);
const successDialog = ref(false);
const errorDialog = ref(false);
const errorMessage = ref('');
const languageOptions = ref([]);

const form = ref({
  first_name: '',
  last_name: '',
  username: '',
  email: inviteToken && typeof route.query.email === 'string' ? route.query.email : '',
  password: '',
  confirmPassword: '',
  language_id: null,
  acceptTerms: false,
});

// ============================================
// REGLAS DE VALIDACIÓN
// ============================================

const nameRules = computed(() => [
  v => !!v || t('errors.required'),
  v => (v && v.length >= 2) || t('validation.nameMin'),
  v => (v && v.length <= 50) || t('validation.nameMax'),
  v => /^[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ\s-']+$/.test(v) || t('validation.nameLetters'),
]);

const usernameRules = computed(() => [
  v => !!v || t('errors.required'),
  v => (v && v.length >= 3) || t('errors.invalidUsername'),
  v => (v && v.length <= 50) || t('validation.maxLength', [50]),
  v => /^[a-zA-Z0-9_-]+$/.test(v) || t('validation.usernameChars'),
]);

const emailRules = computed(() => [
  v => !!v || t('errors.required'),
  v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || t('errors.invalidEmail'),
]);

const passwordRules = computed(() => [
  v => !!v || t('errors.required'),
  v => (v && v.length >= 8) || t('errors.invalidPassword'),
  v => /[A-Z]/.test(v) || t('validation.passwordUpper'),
  v => /[a-z]/.test(v) || t('validation.passwordLower'),
  v => /[0-9]/.test(v) || t('validation.passwordNumber'),
]);

const confirmPasswordRules = computed(() => [
  v => !!v || t('errors.required'),
  v => v === form.value.password || t('validation.passwordsMismatch'),
]);

const languageRules = computed(() => [
  v => !!v || t('errors.required'),
]);

// ============================================
// MÉTODOS
// ============================================

const handleRegister = async () => {
  try {
    // Validar formulario
    const { valid } = await registerForm.value?.validate();
    if (!valid || !form.value.acceptTerms) return;

    loading.value = true;

    await authStore.register({
      first_name: form.value.first_name.trim(),
      last_name: form.value.last_name.trim(),
      username: form.value.username.trim(),
      email: form.value.email.trim(),
      password: form.value.password,
      native_language_id: form.value.language_id,
      preferred_language_id: form.value.language_id,
      ...(inviteToken && { invitation_token: inviteToken }),
    });

    // Mostrar diálogo de éxito
    successDialog.value = true;
  } catch (error) {
    console.error('Error al registrar:', error);
    
    // Mostrar mensaje de error
    errorMessage.value = error?.response?.data?.message ||
      error?.response?.data?.details?.[0]?.msg ||
      error?.message ||
      t('errors.serverError');
    errorDialog.value = true;
  } finally {
    loading.value = false;
  }
};

const goToRedirect = (redirect) => {
  // El panel de control (/admin) es otra app: se entra con una carga completa
  if (typeof redirect === 'string' && /^\/admin(\/|$)/.test(redirect)) {
    window.location.href = redirect;
    return;
  }
  router.push(redirect ? { path: redirect } : { name: 'home' });
};

const goToHome = () => {
  successDialog.value = false;
  goToRedirect(router.currentRoute.value.query.redirect);
};

const fetchLanguages = async () => {
  try {
    const response = await api.get('/api/languages');
    languageOptions.value = response.data.languages || [];
    
    // Por defecto, el idioma del navegador (si la app lo tiene)
    if (languageOptions.value.length > 0) {
      const defaultLanguage = languageOptions.value.find(l => l.code === detectLocale())
        || languageOptions.value.find(l => l.code === 'es');
      form.value.language_id = (defaultLanguage || languageOptions.value[0]).id;
    }
  } catch (error) {
    console.error('Error al cargar idiomas:', error);
    // Usar valores por defecto
    languageOptions.value = [
      { id: 1, name: 'Español', code: 'es' },
      { id: 2, name: 'English', code: 'en' },
      { id: 3, name: 'Français', code: 'fr' },
    ];
    form.value.language_id = 1;
  }
};

// ============================================
// MONTAJE
// ============================================

onMounted(() => {
  fetchLanguages();
});
</script>

<style lang="scss" scoped>
.register-view {
  .register-header {
    .v-avatar {
      border-radius: 50%;
    }
  }

  .register-form {
    :deep(.v-text-field) {
      .v-field {
        padding: 0 12px;
      }
      
      .v-field__input {
        input {
          font-size: 0.95rem;
        }
      }
    }

    :deep(.v-select) {
      .v-field {
        padding: 0 12px;
      }
    }

    .terms-and-conditions {
      :deep(.v-checkbox) {
        .v-label {
          font-size: 0.85rem;
          color: var(--app-text-muted);
        }
      }
    }

    .login-link {
      margin-top: 16px;
    }
  }

  // Diálogos
  :deep(.success) {
    background-color: rgba(var(--v-theme-success), 0.1);
    color: rgb(var(--v-theme-success));
  }

  :deep(.error) {
    background-color: rgba(var(--v-theme-error), 0.1);
    color: rgb(var(--v-theme-error));
  }
}

// Responsive
@media (max-width: 768px) {
  .register-view {
    .register-form {
      :deep(.v-text-field) {
        .v-field {
          padding: 0 8px;
        }
      }
    }
  }
}
</style>
