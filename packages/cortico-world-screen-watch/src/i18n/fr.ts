import type { ScreenWatchText } from './index.ts';

const fr: ScreenWatchText = {
  group: "Observation de l’écran",
  enabled: 'Observation continue',
  enabledDescription: 'Une fois activée, capture régulièrement tous les écrans connectés et envoie leurs images au modèle.',
  sampleInterval: 'Intervalle de capture',
  sampleIntervalDescription: 'Nombre de secondes entre deux captures locales de l’écran.',
  batchDuration: 'Période de regroupement',
  batchDurationDescription: 'Nombre de secondes entre les lots d’images envoyés au modèle.',
  framesPerDisplay: 'Images par écran',
  framesPerDisplayDescription: 'Nombre d’images envoyées pour chaque écran dans un lot.',
  promptTitle: 'Screen Watch · Prompt de contexte',
  promptDescription: 'Instructions pour interpréter les lots d’observation des écrans.',
  historyTitle: 'Historique des écrans',
  historyLoading: 'Chargement de l’historique…',
  historyFailed: 'Impossible de charger l’historique des écrans.',
  historyEmpty: 'Aucune observation pour le moment.',
  historyOlder: 'Observations précédentes',
  historyDisplays: 'Écrans',
  historyImageFailed: 'Impossible de charger cette image.',
};

export default fr;
