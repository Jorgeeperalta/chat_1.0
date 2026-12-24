<!--
 * @file InviteView.vue
 * @description Enlace del correo de invitación a una organización (/auth/invite?token=...):
 *  - Sin sesión: crear la cuenta (con el correo invitado) o iniciar sesión si ya existe.
 *  - Con sesión: aceptar (la cuenta tiene que ser la del correo invitado).
 -->

<template>
  <div class="invite-view">
    <div class="auth-header text-center mb-4 mb-sm-6">
      <v-avatar :color="state === 'invalid' ? 'error' : 'primary'" :size="smAndUp ? 72 : 56" class="mb-3 mx-auto">
        <v-icon :icon="headerIcon" :size="smAndUp ? 36 : 28" color="white" />
      </v-avatar>
      <h1 class="text-h5 text-sm-h4 font-weight-bold">{{ title }}</h1>
    </div>

    <div v-if="state === 'checking'" class="text-center py-6">
      <v-progress-circular indeterminate color="primary" />
    </div>

    <template v-else-if="state === 'invalid'">
      <v-alert type="error" variant="tonal" class="mb-4">{{ $t('invite.invalid') }}</v-alert>
      <v-btn color="primary" block size="large" rounded :to="{ name: authStore.isAuthenticated ? 'home' : 'login' }">
        {{ authStore.isAuthenticated ? $t('invite.goToChat') : $t('auth.login') }}
      </v-btn>
    </template>

    <template v-else-if="state === 'accepted'">
      <v-alert type="success" variant="tonal" class="mb-4">{{ $t('invite.accepted', { org: invitation.organization }) }}</v-alert>
      <v-btn color="primary" block size="large" rounded :to="{ name: 'home' }">{{ $t('invite.goToChat') }}</v-btn>
    </template>

    <template v-else>
      <p class="text-body-1 text-center mb-2">{{ $t('invite.text', { org: invitation.organization }) }}</p>
      <p class="text-body-2 text-medium-emphasis text-center mb-6">{{ $t('invite.forEmail', { email: invitation.email }) }}</p>

      <v-alert v-if="errorMessage" type="error" variant="tonal" density="compact" class="mb-4">{{ errorMessage }}</v-alert>

      <!-- Con sesión -->
      <template v-if="authStore.isAuthenticated">
        <template v-if="emailMatches">
          <v-btn color="primary" block size="large" rounded :loading="loading" @click="accept">
            <v-icon icon="mdi-check" start />
            {{ $t('invite.accept') }}
          </v-btn>
        </template>
        <template v-else>
          <v-alert type="warning" variant="tonal" class="mb-4">{{ $t('invite.mismatch', { email: invitation.email }) }}</v-alert>
          <v-btn variant="tonal" block size="large" rounded @click="switchAccount">{{ $t('auth.logout') }}</v-btn>
        </template>
      </template>

      <!-- Sin sesión -->
      <template v-else>
        <v-btn v-if="!invitation.accountExists" color="primary" block size="large" rounded class="mb-3" :to="registerRoute">
          <v-icon icon="mdi-account-plus" start />
          {{ $t('invite.createAccount') }}
        </v-btn>
        <v-btn
          :color="invitation.accountExists ? 'primary' : undefined"
          :variant="invitation.accountExists ? 'flat' : 'text'"
          block
          size="large"
          rounded
          :to="loginRoute"
        >
          <v-icon icon="mdi-login" start />
          {{ $t('invite.loginToAccept') }}
        </v-btn>
      </template>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '@/services/api';
import { useAuthStore } from '@/stores/authStore';

const { t } = useI18n();
const { smAndUp } = useDisplay();
const route = useRoute();
const authStore = useAuthStore();

const token = String(route.query.token || '');
const state = ref('checking'); // checking | ready | invalid | accepted
const invitation = ref({});
const loading = ref(false);
const errorMessage = ref('');

const headerIcon = computed(() => ({ invalid: 'mdi-link-variant-off', accepted: 'mdi-check' }[state.value] || 'mdi-domain'));
const title = computed(() => (state.value === 'invalid' ? t('invite.invalidTitle') : t('invite.title')));
const emailMatches = computed(() =>
  String(authStore.user?.email || '').trim().toLowerCase() === String(invitation.value.email || '').toLowerCase()
);

// Volver a esta misma página después de entrar o de crear la cuenta
const backHere = computed(() => `/auth/invite?token=${token}`);
const loginRoute = computed(() => ({ name: 'login', query: { redirect: backHere.value } }));
const registerRoute = computed(() => ({
  name: 'register',
  query: { invite: token, email: invitation.value.email, redirect: '/home' },
}));

onMounted(async () => {
  if (!/^[a-f0-9]{64}$/.test(token)) {
    state.value = 'invalid';
    return;
  }
  try {
    const { data } = await api.post('/api/invitations/verify', { token });
    if (!data.valid) {
      state.value = 'invalid';
      return;
    }
    invitation.value = data;
    state.value = 'ready';
  } catch {
    state.value = 'invalid';
  }
});

const accept = async () => {
  loading.value = true;
  errorMessage.value = '';
  try {
    await api.post('/api/invitations/accept', { token });
    await authStore.fetchUser().catch(() => {});
    state.value = 'accepted';
  } catch (error) {
    const code = error.response?.data?.error;
    if (code === 'invalid_invitation') state.value = 'invalid';
    else errorMessage.value = code === 'other_organization' ? t('invite.otherOrganization') : t('errors.serverError');
  } finally {
    loading.value = false;
  }
};

// Sesión con otra cuenta: cerrarla y volver a esta invitación para entrar con la correcta
const switchAccount = async () => {
  await authStore.logout();
  window.location.href = `/auth/login?redirect=${encodeURIComponent(backHere.value)}`;
};
</script>

<style lang="scss" scoped>
.invite-view .auth-header .v-avatar {
  border-radius: 50%;
}
</style>
