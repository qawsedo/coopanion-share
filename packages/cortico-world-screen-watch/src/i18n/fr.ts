import type { ScreenWatchText } from './types.ts';

const fr: ScreenWatchText = {
  group: 'Surveillance des écrans', observation: 'Observation continue',
  observationDescription: 'Capture chaque écran localement. Les images individuelles ne sollicitent pas le modèle ; les images récapitulatives utilisent son contexte selon le nombre d’écrans et d’images.',
  sampleIntervalSec: 'Intervalle de capture', sampleIntervalDescription: 'Capture localement à cet intervalle. Les images individuelles ne sont pas envoyées au modèle.',
  batchDurationSec: 'Intervalle du récapitulatif', batchDurationDescription: 'Durée de capture de chaque lot ; une image récapitulative est créée pour chaque écran à la fin.',
  framesPerDisplay: 'Images par écran', framesPerDisplayDescription: 'Nombre d’images échantillonnées dans le récapitulatif de chaque écran.',
  envPromptTitle: 'Instructions de surveillance', envPromptDescription: 'Décrit les événements d’activité et leurs images jointes.',
  seconds: 's', frames: 'images',
};

export default fr;
