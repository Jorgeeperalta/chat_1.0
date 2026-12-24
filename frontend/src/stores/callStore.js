/**
 * @file Store de videollamadas entrantes
 * @description El servidor avisa por Socket.io ("call_started") cuando alguien inicia una
 * videollamada en una conversación tuya. Suena el timbre (en loop) hasta que se atiende, se
 * rechaza, quien llama corta ("call_ended"), se atiende en otro dispositivo ("call_dismissed")
 * o pasan 45 segundos.
 */

import { defineStore } from 'pinia';
import { ref } from 'vue';
import api from '@/services/api';
import { useTranslationStore } from './translationStore';
import { startRingtone, stopRingtone } from '@/utils/ringtone';

const RING_MS = 45 * 1000;

export const useCallStore = defineStore('call', () => {
  const incoming = ref(null);
  /** Llamada que no se atendió (para avisar "llamada perdida") */
  const missed = ref(null);
  /** Alguien rechazó una llamada mía: { conversationId, user, everyoneDeclined } */
  const declined = ref(null);
  let timer = null;

  const stop = () => {
    clearTimeout(timer);
    stopRingtone();
  };

  /**
   * @param {{conversationId: number, roomName: string, caller: Object, conversationType: string, conversationName: string|null}} invite
   */
  const receiveInvite = (invite) => {
    incoming.value = invite;
    missed.value = null;
    clearTimeout(timer);
    timer = setTimeout(() => {
      missed.value = incoming.value;
      incoming.value = null;
      stopRingtone();
    }, RING_MS);
    // Respeta "sonido" y "vibración" de la configuración de la app
    const preferences = useTranslationStore().preferences || {};
    startRingtone({
      sound: preferences.notificationSound !== false,
      vibration: preferences.notificationVibration !== false,
    });
  };

  /** Quita el aviso y corta el timbre (todos, o solo el de esa conversación) */
  const dismiss = (conversationId) => {
    if (conversationId && Number(incoming.value?.conversationId) !== Number(conversationId)) return;
    incoming.value = null;
    stop();
  };

  /** Rechazar: deja de sonar acá y en mis otros dispositivos, y quien llama se entera */
  const decline = async (conversationId = incoming.value?.conversationId) => {
    dismiss(conversationId);
    if (conversationId) await api.post(`/api/rooms/${conversationId}/decline`, {}, { silent: true }).catch(() => {});
  };

  /** Evento 'call_ended': quien llama cortó o nadie atendió */
  const handleCallEnded = ({ conversationId, reason }) => {
    if (Number(incoming.value?.conversationId) !== Number(conversationId)) return;
    if (reason === 'cancelled' || reason === 'missed') missed.value = incoming.value;
    dismiss(conversationId);
  };

  /** Evento 'call_dismissed': la atendí o rechacé en otro dispositivo */
  const handleCallDismissed = ({ conversationId }) => dismiss(conversationId);

  /** Evento 'call_declined': alguien rechazó mi llamada */
  const handleCallDeclined = (data) => {
    declined.value = { ...data, at: Date.now() };
  };

  return {
    incoming,
    missed,
    declined,
    receiveInvite,
    dismiss,
    decline,
    handleCallEnded,
    handleCallDismissed,
    handleCallDeclined,
  };
});
