/**
 * @file Store de usuarios bloqueados
 * @description A quiénes bloqueó el usuario. El servidor es el que impide escribir y llamar
 * (en los chats privados, en las dos direcciones); acá se usa para mostrar el estado
 * ("Bloqueaste a esta persona") y para la lista de Configuración.
 * API: GET/POST/DELETE /api/blocks
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import api from '@/services/api';
import { useAuthStore } from './authStore';

export const useBlockStore = defineStore('blocks', () => {
  const users = ref([]);
  const loaded = ref(false);
  const loading = ref(false);
  let ownerId = null;

  const ids = computed(() => new Set(users.value.map(user => Number(user.id))));
  const isBlocked = (userId) => userId != null && ids.value.has(Number(userId));

  /** Si cambió el usuario (cerró sesión y entró otro), se olvida la lista anterior */
  const ensureOwner = () => {
    const userId = useAuthStore().user?.id ?? null;
    if (userId === ownerId) return;
    ownerId = userId;
    users.value = [];
    loaded.value = false;
  };

  const load = async ({ force = false } = {}) => {
    ensureOwner();
    if ((loaded.value && !force) || loading.value) return;
    loading.value = true;
    try {
      const { data } = await api.get('/api/blocks', { silent: true });
      users.value = data.users || [];
      loaded.value = true;
    } catch {
      // Sin la lista se sigue igual: el servidor igual aplica los bloqueos
    } finally {
      loading.value = false;
    }
  };

  /** @param {{id: number, username?: string, first_name?: string, last_name?: string, avatar_url?: string}} user */
  const block = async (user) => {
    ensureOwner();
    await api.post('/api/blocks', { user_id: user.id }, { silent: true });
    if (!isBlocked(user.id)) users.value = [{ ...user, blocked_at: new Date().toISOString() }, ...users.value];
  };

  const unblock = async (userId) => {
    ensureOwner();
    await api.delete(`/api/blocks/${userId}`, { silent: true });
    users.value = users.value.filter(user => Number(user.id) !== Number(userId));
  };

  return { users, loaded, loading, isBlocked, load, block, unblock };
});
