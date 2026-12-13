import type { WebUiClientBundle } from 'cortico/web/shared/client-panel.ts';
import { historyPanel } from './history.ts';
import './style.css';

const bundle: WebUiClientBundle = { panels: { history: historyPanel } };
export default bundle;
