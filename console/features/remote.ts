// Owner: sync-server/server.mjs and sync-server/remote-agent.mjs.
import { del, get, post } from '../base/api.ts';
import { LANGUAGE } from '../base/language.ts';
import type { Page, PageContext } from '../base/page.ts';

interface Device { id: string; label: string; online: boolean; lastSeenAt: string | null; revokedAt: string | null }
interface Request { requestId: string; targetDeviceId: string; capability: string; summary: string; status: string; createdAt: string; expiresAt: string }
interface Grant { id: string; deviceId: string; capability: string; mode: string; expiresAt: string | null }
interface Audit { id: string; deviceName: string | null; requestId: string; action: string; capability: string | null; summary: string | null; createdAt: string }

const text = {
  zh: { title: '远程设备', loading: '正在读取设备…', devices: '设备', online: '在线', offline: '离线', lastSeen: '最后活动', request: '请求远程操作', target: '目标设备', capability: '能力', summary: '操作说明', payload: '操作内容 JSON', send: '发送请求', pending: '请求状态', cancel: '取消请求', grants: '授权', revoke: '撤销', audit: '操作记录', empty: '暂无记录', failed: '操作失败', created: '请求已发送', cancelled: '请求已取消', confirm: '撤销此授权？', screen: '屏幕', input: '鼠标与键盘', microphone: '麦克风', camera: '摄像头', status: '状态', time: '时间', device: '设备', action: '操作', detail: '说明', safePayload: '内容仅接受屏幕、坐标、按键、文本和时长字段。', unavailable: '桌面操作等待 Cortico CUA 接口接入。' },
  en: { title: 'Remote devices', loading: 'Loading devices…', devices: 'Devices', online: 'Online', offline: 'Offline', lastSeen: 'Last activity', request: 'Request remote action', target: 'Target device', capability: 'Capability', summary: 'Action summary', payload: 'Action JSON', send: 'Send request', pending: 'Request status', cancel: 'Cancel request', grants: 'Grants', revoke: 'Revoke', audit: 'Activity log', empty: 'No records', failed: 'Operation failed', created: 'Request sent', cancelled: 'Request cancelled', confirm: 'Revoke this grant?', screen: 'Screen', input: 'Mouse and keyboard', microphone: 'Microphone', camera: 'Camera', status: 'Status', time: 'Time', device: 'Device', action: 'Action', detail: 'Summary', safePayload: 'Payload fields are limited to screen, coordinates, keys, text and duration.', unavailable: 'Desktop actions are waiting for the Cortico CUA interface.' },
  'zh-Hant': { title: '遠端裝置', loading: '正在讀取裝置…', devices: '裝置', online: '線上', offline: '離線', lastSeen: '最後活動', request: '要求遠端操作', target: '目標裝置', capability: '能力', summary: '操作說明', payload: '操作內容 JSON', send: '傳送要求', pending: '要求狀態', cancel: '取消要求', grants: '授權', revoke: '撤銷', audit: '操作記錄', empty: '沒有記錄', failed: '操作失敗', created: '要求已傳送', cancelled: '要求已取消', confirm: '撤銷此授權？', screen: '螢幕', input: '滑鼠與鍵盤', microphone: '麥克風', camera: '相機', status: '狀態', time: '時間', device: '裝置', action: '操作', detail: '說明', safePayload: '內容僅接受螢幕、座標、按鍵、文字和時間欄位。', unavailable: '桌面操作等待 Cortico CUA 介面接入。' },
  ja: { title: 'リモートデバイス', loading: 'デバイスを読み込み中…', devices: 'デバイス', online: 'オンライン', offline: 'オフライン', lastSeen: '最終活動', request: 'リモート操作を要求', target: '対象デバイス', capability: '機能', summary: '操作内容', payload: '操作 JSON', send: '要求を送信', pending: '要求状態', cancel: '要求をキャンセル', grants: '許可', revoke: '取り消す', audit: '操作履歴', empty: '記録はありません', failed: '操作に失敗しました', created: '要求を送信しました', cancelled: '要求をキャンセルしました', confirm: 'この許可を取り消しますか？', screen: '画面', input: 'マウスとキーボード', microphone: 'マイク', camera: 'カメラ', status: '状態', time: '日時', device: 'デバイス', action: '操作', detail: '内容', safePayload: '画面、座標、キー、テキスト、時間の項目のみ使用できます。' },
  ko: { title: '원격 기기', loading: '기기를 불러오는 중…', devices: '기기', online: '온라인', offline: '오프라인', lastSeen: '최근 활동', request: '원격 작업 요청', target: '대상 기기', capability: '기능', summary: '작업 요약', payload: '작업 JSON', send: '요청 보내기', pending: '요청 상태', cancel: '요청 취소', grants: '권한', revoke: '취소', audit: '작업 기록', empty: '기록이 없습니다', failed: '작업 실패', created: '요청을 보냈습니다', cancelled: '요청을 취소했습니다', confirm: '이 권한을 취소할까요?', screen: '화면', input: '마우스와 키보드', microphone: '마이크', camera: '카메라', status: '상태', time: '시간', device: '기기', action: '작업', detail: '요약', safePayload: '화면, 좌표, 키, 텍스트, 시간 필드만 허용됩니다.' },
  fr: { title: 'Appareils distants', loading: 'Chargement des appareils…', devices: 'Appareils', online: 'En ligne', offline: 'Hors ligne', lastSeen: 'Dernière activité', request: 'Demander une action', target: 'Appareil cible', capability: 'Capacité', summary: 'Résumé', payload: 'JSON de l’action', send: 'Envoyer', pending: 'État de la demande', cancel: 'Annuler', grants: 'Autorisations', revoke: 'Révoquer', audit: 'Journal', empty: 'Aucun enregistrement', failed: 'Échec de l’opération', created: 'Demande envoyée', cancelled: 'Demande annulée', confirm: 'Révoquer cette autorisation ?', screen: 'Écran', input: 'Souris et clavier', microphone: 'Microphone', camera: 'Caméra', status: 'État', time: 'Date', device: 'Appareil', action: 'Action', detail: 'Résumé', safePayload: 'Les champs sont limités à écran, coordonnées, touches, texte et durée.' },
  de: { title: 'Remote-Geräte', loading: 'Geräte werden geladen…', devices: 'Geräte', online: 'Online', offline: 'Offline', lastSeen: 'Letzte Aktivität', request: 'Remote-Aktion anfordern', target: 'Zielgerät', capability: 'Fähigkeit', summary: 'Aktionsübersicht', payload: 'Aktions-JSON', send: 'Anfrage senden', pending: 'Anfragestatus', cancel: 'Anfrage abbrechen', grants: 'Freigaben', revoke: 'Widerrufen', audit: 'Aktivitätsprotokoll', empty: 'Keine Einträge', failed: 'Vorgang fehlgeschlagen', created: 'Anfrage gesendet', cancelled: 'Anfrage abgebrochen', confirm: 'Diese Freigabe widerrufen?', screen: 'Bildschirm', input: 'Maus und Tastatur', microphone: 'Mikrofon', camera: 'Kamera', status: 'Status', time: 'Zeit', device: 'Gerät', action: 'Aktion', detail: 'Übersicht', safePayload: 'Zulässig sind Bildschirm, Koordinaten, Tasten, Text und Dauer.' },
  'es-419': { title: 'Dispositivos remotos', loading: 'Cargando dispositivos…', devices: 'Dispositivos', online: 'En línea', offline: 'Sin conexión', lastSeen: 'Última actividad', request: 'Solicitar acción remota', target: 'Dispositivo', capability: 'Capacidad', summary: 'Resumen', payload: 'JSON de acción', send: 'Enviar solicitud', pending: 'Estado de solicitud', cancel: 'Cancelar solicitud', grants: 'Permisos', revoke: 'Revocar', audit: 'Registro de actividad', empty: 'Sin registros', failed: 'Falló la operación', created: 'Solicitud enviada', cancelled: 'Solicitud cancelada', confirm: '¿Revocar este permiso?', screen: 'Pantalla', input: 'Ratón y teclado', microphone: 'Micrófono', camera: 'Cámara', status: 'Estado', time: 'Fecha', device: 'Dispositivo', action: 'Acción', detail: 'Resumen', safePayload: 'Solo se permiten pantalla, coordenadas, teclas, texto y duración.' },
  'pt-BR': { title: 'Dispositivos remotos', loading: 'Carregando dispositivos…', devices: 'Dispositivos', online: 'Online', offline: 'Offline', lastSeen: 'Última atividade', request: 'Solicitar ação remota', target: 'Dispositivo', capability: 'Capacidade', summary: 'Resumo da ação', payload: 'JSON da ação', send: 'Enviar solicitação', pending: 'Status da solicitação', cancel: 'Cancelar solicitação', grants: 'Autorizações', revoke: 'Revogar', audit: 'Registro de atividades', empty: 'Nenhum registro', failed: 'Falha na operação', created: 'Solicitação enviada', cancelled: 'Solicitação cancelada', confirm: 'Revogar esta autorização?', screen: 'Tela', input: 'Mouse e teclado', microphone: 'Microfone', camera: 'Câmera', status: 'Status', time: 'Data', device: 'Dispositivo', action: 'Ação', detail: 'Resumo', safePayload: 'São aceitos apenas tela, coordenadas, teclas, texto e duração.' },
  it: { title: 'Dispositivi remoti', loading: 'Caricamento dispositivi…', devices: 'Dispositivi', online: 'Online', offline: 'Offline', lastSeen: 'Ultima attività', request: 'Richiedi azione remota', target: 'Dispositivo', capability: 'Funzione', summary: 'Riepilogo azione', payload: 'JSON azione', send: 'Invia richiesta', pending: 'Stato richiesta', cancel: 'Annulla richiesta', grants: 'Autorizzazioni', revoke: 'Revoca', audit: 'Registro attività', empty: 'Nessuna registrazione', failed: 'Operazione non riuscita', created: 'Richiesta inviata', cancelled: 'Richiesta annullata', confirm: 'Revocare questa autorizzazione?', screen: 'Schermo', input: 'Mouse e tastiera', microphone: 'Microfono', camera: 'Fotocamera', status: 'Stato', time: 'Data', device: 'Dispositivo', action: 'Azione', detail: 'Riepilogo', safePayload: 'Sono consentiti schermo, coordinate, tasti, testo e durata.' },
  ru: { title: 'Удалённые устройства', loading: 'Загрузка устройств…', devices: 'Устройства', online: 'В сети', offline: 'Не в сети', lastSeen: 'Последняя активность', request: 'Запросить действие', target: 'Устройство', capability: 'Возможность', summary: 'Описание действия', payload: 'JSON действия', send: 'Отправить запрос', pending: 'Состояние запроса', cancel: 'Отменить запрос', grants: 'Разрешения', revoke: 'Отозвать', audit: 'Журнал действий', empty: 'Записей нет', failed: 'Ошибка операции', created: 'Запрос отправлен', cancelled: 'Запрос отменён', confirm: 'Отозвать это разрешение?', screen: 'Экран', input: 'Мышь и клавиатура', microphone: 'Микрофон', camera: 'Камера', status: 'Состояние', time: 'Время', device: 'Устройство', action: 'Действие', detail: 'Описание', safePayload: 'Разрешены только экран, координаты, клавиши, текст и длительность.' },
} as const;
const S = { ...text.en, ...text[LANGUAGE] };
const capabilityNames: Record<string, string> = { screen: S.screen, input: S.input, microphone: S.microphone, camera: S.camera };
const dateText = (value: string | null) => value ? new Date(value).toLocaleString(LANGUAGE) : '—';

async function mount({ root, signal }: PageContext): Promise<void> {
  root.classList.add('remote-page');
  const heading = root.ownerDocument.createElement('h1'); heading.textContent = S.title;
  const status = root.ownerDocument.createElement('p'); status.setAttribute('role', 'status'); status.textContent = S.loading;
  const content = root.ownerDocument.createElement('div'); content.className = 'remote-content';
  root.append(heading, status, content);
  let activeRequestId: string | null = null;
  let devices: Device[] = [];
  let grants: Grant[] = [];
  let events: Audit[] = [];
  let requests: Request[] = [];
  const showError = (error: unknown) => { status.textContent = `${S.failed}: ${error instanceof Error ? error.message : String(error)}`; };
  const actionButton = (label: string, run: () => Promise<void>, danger = false) => {
    const button = root.ownerDocument.createElement('button'); button.type = 'button'; button.textContent = label;
    button.className = danger ? 'sync-action sync-action-danger' : 'sync-action';
    button.addEventListener('click', () => { void run().catch(showError); }, { signal }); return button;
  };
  const title = (parent: HTMLElement, value: string) => { const h2 = root.ownerDocument.createElement('h2'); h2.textContent = value; parent.append(h2); };
  const load = async () => {
    const [deviceResult, grantResult, auditResult] = await Promise.all([
      get<{ devices: Device[] }>('/api/v1/remote/devices', { signal }),
      get<{ grants: Grant[] }>('/api/v1/remote/grants', { signal }),
      get<{ events: Audit[] }>('/api/v1/remote/audit', { signal }),
    ]);
    devices = deviceResult.devices; grants = grantResult.grants; events = auditResult.events;
    if (activeRequestId) {
      const result = await get<{ request: Request }>(`/api/v1/remote/requests/${encodeURIComponent(activeRequestId)}`, { signal });
      requests = [result.request];
      if (result.request.status !== 'pending') activeRequestId = null;
    }
    render();
  };
  const render = () => {
    content.replaceChildren();
    const overview = root.ownerDocument.createElement('section'); overview.className = 'remote-overview';
    const onlineCount = devices.filter(device => device.online && !device.revokedAt).length;
    const metrics: Array<[string, string]> = [
      [S.devices, `${onlineCount} ${S.online} · ${devices.length - onlineCount} ${S.offline}`],
      [S.pending, String(requests.filter(request => request.status === 'pending').length)],
      [S.grants, String(grants.length)],
    ];
    for (const [label, value] of metrics) {
      const card = root.ownerDocument.createElement('div'); card.className = 'remote-metric';
      const name = root.ownerDocument.createElement('span'); name.textContent = label;
      const detail = root.ownerDocument.createElement('strong'); detail.textContent = value;
      card.append(name, detail); overview.append(card);
    }
    const deviceSection = root.ownerDocument.createElement('section'); title(deviceSection, S.devices);
    const deviceTable = root.ownerDocument.createElement('table'); deviceTable.className = 'remote-table';
    const deviceHead = root.ownerDocument.createElement('thead');
    const deviceHeader = root.ownerDocument.createElement('tr');
    for (const value of [S.device, S.status, S.lastSeen]) { const cell = root.ownerDocument.createElement('th'); cell.textContent = value; deviceHeader.append(cell); }
    deviceHead.append(deviceHeader); deviceTable.append(deviceHead);
    for (const device of devices) {
      const row = root.ownerDocument.createElement('tr');
      for (const value of [device.label, device.online ? S.online : S.offline, dateText(device.lastSeenAt)]) { const cell = root.ownerDocument.createElement('td'); cell.textContent = value; row.append(cell); }
      deviceTable.append(row);
    }
    const deviceScroll = root.ownerDocument.createElement('div'); deviceScroll.className = 'remote-section-scroll';
    deviceScroll.append(deviceTable); deviceSection.append(deviceScroll);
    const requestSection = root.ownerDocument.createElement('section'); title(requestSection, S.request);
    const form = root.ownerDocument.createElement('form'); form.className = 'remote-form';
    const target = root.ownerDocument.createElement('select');
    for (const device of devices.filter(item => !item.revokedAt)) { const option = root.ownerDocument.createElement('option'); option.value = device.id; option.textContent = `${device.label} · ${device.online ? S.online : S.offline}`; target.append(option); }
    const cap = root.ownerDocument.createElement('select');
    for (const name of Object.keys(capabilityNames)) { const option = root.ownerDocument.createElement('option'); option.value = name; option.textContent = capabilityNames[name]; cap.append(option); }
    const summary = root.ownerDocument.createElement('input'); summary.required = true; summary.maxLength = 500; summary.placeholder = S.summary;
    const payload = root.ownerDocument.createElement('textarea'); payload.rows = 3; payload.value = '{}'; payload.setAttribute('aria-label', S.payload);
    const hint = root.ownerDocument.createElement('p'); hint.textContent = S.safePayload;
    const unavailable = root.ownerDocument.createElement('p'); unavailable.textContent = S.unavailable;
    const submit = root.ownerDocument.createElement('button'); submit.type = 'submit'; submit.className = 'sync-action'; submit.textContent = S.send; submit.disabled = true;
    form.append(target, cap, summary, payload, hint, unavailable, submit);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void (async () => {
        if (!target.value || !summary.value.trim()) throw new Error(S.failed);
        let actionPayload: unknown;
        try { actionPayload = JSON.parse(payload.value); } catch { throw new Error('invalid_payload_json'); }
        const requestId = root.ownerDocument.defaultView?.crypto.randomUUID();
        if (!requestId) throw new Error('request_id_unavailable');
        const result = await post<Request>('/api/v1/remote/requests', { targetDeviceId: target.value, request: { requestId, capability: cap.value, summary: summary.value.trim(), payload: actionPayload } }, { signal });
        activeRequestId = result.requestId;
        status.textContent = S.created;
        await load();
      })().catch(showError);
    }, { signal });
    requestSection.append(form);
    if (requests.length) {
      title(requestSection, S.pending);
      const row = root.ownerDocument.createElement('p'); row.textContent = `${requests[0].summary} · ${requests[0].status} · ${dateText(requests[0].expiresAt)}`;
      requestSection.append(row);
      if (requests[0].status === 'pending') requestSection.append(actionButton(S.cancel, async () => { await post(`/api/v1/remote/requests/${encodeURIComponent(requests[0].requestId)}`, { action: 'cancel' }, { signal }); activeRequestId = requests[0].requestId; await load(); }, true));
    }
    const grantSection = root.ownerDocument.createElement('section'); title(grantSection, S.grants);
    for (const grant of grants) {
      const row = root.ownerDocument.createElement('div'); row.className = 'remote-row';
      const detail = root.ownerDocument.createElement('span'); detail.textContent = `${devices.find(item => item.id === grant.deviceId)?.label ?? grant.deviceId} · ${capabilityNames[grant.capability] ?? grant.capability} · ${grant.mode} · ${dateText(grant.expiresAt)}`;
      row.append(detail, actionButton(S.revoke, async () => { if (!root.ownerDocument.defaultView?.confirm(S.confirm)) return; await del(`/api/v1/remote/grants/${encodeURIComponent(grant.id)}`, { signal }); await load(); }, true)); grantSection.append(row);
    }
    if (!grants.length) { const empty = root.ownerDocument.createElement('p'); empty.textContent = S.empty; grantSection.append(empty); }
    const auditSection = root.ownerDocument.createElement('section'); title(auditSection, S.audit);
    const auditTable = root.ownerDocument.createElement('table'); auditTable.className = 'remote-table';
    const auditHead = root.ownerDocument.createElement('thead');
    const auditHeader = root.ownerDocument.createElement('tr');
    for (const value of [S.time, S.device, S.action, S.detail]) { const cell = root.ownerDocument.createElement('th'); cell.textContent = value; auditHeader.append(cell); }
    auditHead.append(auditHeader); auditTable.append(auditHead);
    for (const event of events) {
      const row = root.ownerDocument.createElement('tr');
      for (const value of [dateText(event.createdAt), event.deviceName ?? '—', event.action, event.summary ?? '']) { const cell = root.ownerDocument.createElement('td'); cell.textContent = value; row.append(cell); }
      auditTable.append(row);
    }
    const auditScroll = root.ownerDocument.createElement('div'); auditScroll.className = 'remote-section-scroll';
    auditScroll.append(auditTable); auditSection.append(auditScroll);
    content.append(overview, deviceSection, requestSection, grantSection, auditSection);
  };

  try { await load(); status.textContent = ''; }
  catch (error) { showError(error); }
  const timer = root.ownerDocument.defaultView?.setInterval(() => { void load().catch(showError); }, 5000);
  signal.addEventListener('abort', () => { if (timer) root.ownerDocument.defaultView?.clearInterval(timer); }, { once: true });
}

export const remotePage: Page = { route: 'remote', label: S.title, icon: 'monitor', mount };
