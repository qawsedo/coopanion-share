import { LANGUAGE } from '../base/language.ts';
import type { Page, PageContext } from '../base/page.ts';

const text = {
  zh: { title: '账户与设备', devices: '设备', code: '生成连接码', logout: '退出登录', expires: '连接码有效期 10 分钟', revoke: '撤销', status: '状态', pending: '待验证', authorized: '已授权', revoked: '已撤销', lastAuthenticated: '最近认证', created: '创建时间', empty: '尚未连接设备', connected: '设备已连接', codeReady: '连接码已生成', failed: '请求失败', session: '网页登录会话已失效，请重新登录。' },
  en: { title: 'Account and devices', devices: 'Device', code: 'Generate pairing code', logout: 'Sign out', expires: 'Pairing codes expire after 10 minutes', revoke: 'Revoke', status: 'Status', pending: 'Pending verification', authorized: 'Authorized', revoked: 'Revoked', lastAuthenticated: 'Last authenticated', created: 'Created', empty: 'No devices connected', connected: 'Device connected', codeReady: 'Pairing code created', failed: 'Request failed', session: 'Your browser session has expired. Sign in again.' },
  'zh-Hant': { title: '帳戶與裝置', devices: '裝置', code: '產生連線碼', logout: '登出', expires: '連線碼有效期 10 分鐘', revoke: '撤銷', status: '狀態', pending: '等待驗證', authorized: '已授權', revoked: '已撤銷', lastAuthenticated: '最近驗證', created: '建立時間', empty: '尚未連線裝置', connected: '裝置已連線', codeReady: '連線碼已產生', failed: '請求失敗', session: '網頁工作階段已失效，請重新登入。' },
  ja: { title: 'アカウントとデバイス', devices: 'デバイス', code: 'ペアリングコードを生成', logout: 'ログアウト', expires: 'コードの有効期限は10分です', revoke: '取り消す', status: '状態', pending: '確認待ち', authorized: '承認済み', revoked: '取り消し済み', lastAuthenticated: '最終認証', created: '作成日時', empty: '接続済みデバイスはありません', connected: 'デバイスを接続しました', codeReady: 'ペアリングコードを生成しました', failed: 'リクエストに失敗しました', session: 'ブラウザーセッションの有効期限が切れました。再度ログインしてください。' },
  ko: { title: '계정 및 기기', devices: '기기', code: '페어링 코드 생성', logout: '로그아웃', expires: '코드는 10분 후 만료됩니다', revoke: '취소', status: '상태', pending: '인증 대기', authorized: '승인됨', revoked: '취소됨', lastAuthenticated: '마지막 인증', created: '생성 시각', empty: '연결된 기기가 없습니다', connected: '기기가 연결되었습니다', codeReady: '페어링 코드가 생성되었습니다', failed: '요청 실패', session: '브라우저 세션이 만료되었습니다. 다시 로그인하세요.' },
  fr: { title: 'Compte et appareils', devices: 'Appareil', code: 'Générer un code', logout: 'Se déconnecter', expires: 'Les codes expirent après 10 minutes', revoke: 'Révoquer', status: 'État', pending: 'Vérification en attente', authorized: 'Autorisé', revoked: 'Révoqué', lastAuthenticated: 'Dernière authentification', created: 'Créé le', empty: 'Aucun appareil connecté', connected: 'Appareil connecté', codeReady: 'Code généré', failed: 'Échec de la requête', session: 'Votre session a expiré. Connectez-vous à nouveau.' },
  de: { title: 'Konto und Geräte', devices: 'Gerät', code: 'Kopplungscode erstellen', logout: 'Abmelden', expires: 'Codes laufen nach 10 Minuten ab', revoke: 'Widerrufen', status: 'Status', pending: 'Verifizierung ausstehend', authorized: 'Autorisiert', revoked: 'Widerrufen', lastAuthenticated: 'Zuletzt authentifiziert', created: 'Erstellt', empty: 'Keine Geräte verbunden', connected: 'Gerät verbunden', codeReady: 'Kopplungscode erstellt', failed: 'Anfrage fehlgeschlagen', session: 'Die Browsersitzung ist abgelaufen. Bitte erneut anmelden.' },
  'es-419': { title: 'Cuenta y dispositivos', devices: 'Dispositivo', code: 'Generar código', logout: 'Cerrar sesión', expires: 'Los códigos vencen después de 10 minutos', revoke: 'Revocar', status: 'Estado', pending: 'Verificación pendiente', authorized: 'Autorizado', revoked: 'Revocado', lastAuthenticated: 'Última autenticación', created: 'Creado', empty: 'No hay dispositivos conectados', connected: 'Dispositivo conectado', codeReady: 'Código generado', failed: 'Falló la solicitud', session: 'La sesión expiró. Inicia sesión otra vez.' },
  'pt-BR': { title: 'Conta e dispositivos', devices: 'Dispositivo', code: 'Gerar código de pareamento', logout: 'Sair', expires: 'Os códigos expiram após 10 minutos', revoke: 'Revogar', status: 'Status', pending: 'Verificação pendente', authorized: 'Autorizado', revoked: 'Revogado', lastAuthenticated: 'Última autenticação', created: 'Criado em', empty: 'Nenhum dispositivo conectado', connected: 'Dispositivo conectado', codeReady: 'Código gerado', failed: 'Falha na solicitação', session: 'A sessão expirou. Entre novamente.' },
  it: { title: 'Account e dispositivi', devices: 'Dispositivo', code: 'Genera codice', logout: 'Esci', expires: 'I codici scadono dopo 10 minuti', revoke: 'Revoca', status: 'Stato', pending: 'Verifica in attesa', authorized: 'Autorizzato', revoked: 'Revocato', lastAuthenticated: 'Ultima autenticazione', created: 'Creato', empty: 'Nessun dispositivo connesso', connected: 'Dispositivo connesso', codeReady: 'Codice generato', failed: 'Richiesta non riuscita', session: 'La sessione è scaduta. Accedi di nuovo.' },
  ru: { title: 'Учетная запись и устройства', devices: 'Устройство', code: 'Создать код подключения', logout: 'Выйти', expires: 'Срок действия кода — 10 минут', revoke: 'Отозвать', status: 'Статус', pending: 'Ожидает проверки', authorized: 'Авторизовано', revoked: 'Отозвано', lastAuthenticated: 'Последняя проверка', created: 'Создано', empty: 'Нет подключенных устройств', connected: 'Устройство подключено', codeReady: 'Код подключения создан', failed: 'Ошибка запроса', session: 'Срок действия сеанса истек. Войдите снова.' },
} as const;

const S = text[LANGUAGE];

interface Device {
  id: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
  status?: 'pending' | 'authorized' | 'revoked';
  lastAuthenticatedAt?: string | null;
}

async function jsonRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init,
    headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  if (!response.ok) throw new Error(response.status === 401 ? S.session : S.failed);
  return response.status === 204 ? undefined as T : response.json();
}

function mount(ctx: PageContext): void {
  const { ui, root, signal } = ctx;
  const sheet = ui.sheet({ title: S.title });
  const status = ui.msgline();
  status.setAttribute('role', 'status');
  const codeOutput = root.ownerDocument.createElement('output');
  codeOutput.className = 'account-pairing-code';
  codeOutput.hidden = true;
  const deviceTable = root.ownerDocument.createElement('div');
  deviceTable.className = 'account-device-table';
  const generate = ui.button(S.code, { variant: 'primary', onClick: async () => {
    generate.disabled = true;
    try {
      const pairing = await jsonRequest<{ code: string; expiresAt: string }>('/api/v1/auth/pairing-codes', { method: 'POST', headers: { 'x-csrf-token': await csrfToken() } });
      codeOutput.textContent = pairing.code;
      codeOutput.hidden = false;
      status.textContent = `${S.codeReady} · ${new Date(pairing.expiresAt).toLocaleTimeString()}`;
    } catch (error) { status.textContent = error instanceof Error ? error.message : S.failed; }
    finally { generate.disabled = false; }
  } });
  const logout = ui.button(S.logout, { onClick: async () => {
    logout.disabled = true;
    try {
      await jsonRequest('/api/v1/auth/session', { method: 'DELETE', headers: { 'x-csrf-token': await csrfToken() } });
      location.assign('/');
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : S.failed;
      logout.disabled = false;
    }
  } });
  const actions = root.ownerDocument.createElement('div');
  actions.className = 'account-actions';
  actions.append(logout, generate);
  const pairing = root.ownerDocument.createElement('section');
  pairing.className = 'account-pairing';
  pairing.append(ui.msgline(S.expires), codeOutput, status);
  const devices = root.ownerDocument.createElement('section');
  devices.className = 'account-devices';
  const heading = ui.h('h2', '', S.devices);
  devices.append(heading, deviceTable);
  sheet.body.classList.add('account-body');
  sheet.body.append(actions, pairing, devices);
  root.append(sheet.el);

  async function csrfToken(): Promise<string> {
    const session = await jsonRequest<{ authenticated: boolean; csrfToken?: string }>('/api/v1/auth/session');
    if (!session.authenticated || !session.csrfToken) throw new Error(S.session);
    return session.csrfToken;
  }

  async function load(): Promise<void> {
    const { devices } = await jsonRequest<{ devices: Device[] }>('/api/v1/auth/devices');
    deviceTable.replaceChildren();
    if (!devices.length) { deviceTable.append(ui.h('p', 'account-empty', S.empty)); return; }
    const table = root.ownerDocument.createElement('table');
    const head = root.ownerDocument.createElement('thead');
    const header = root.ownerDocument.createElement('tr');
    for (const label of [S.devices, 'ID', S.created, S.status, S.lastAuthenticated, S.revoke]) { const cell = root.ownerDocument.createElement('th'); cell.textContent = label; header.append(cell); }
    head.append(header); table.append(head);
    const body = root.ownerDocument.createElement('tbody');
    for (const device of devices) {
      const row = root.ownerDocument.createElement('tr');
      row.className = 'account-device-row';
      row.dataset.deviceId = device.id;
      const state = device.revokedAt || device.status === 'revoked' ? S.revoked : device.status === 'pending' ? S.pending : S.authorized;
      const lastAuthenticated = device.lastAuthenticatedAt ? new Date(device.lastAuthenticatedAt).toLocaleString() : '—';
      const created = new Date(device.createdAt).toLocaleString(LANGUAGE);
      for (const value of [device.label, device.id, created, state, lastAuthenticated]) {
        const cell = root.ownerDocument.createElement('td'); cell.textContent = value; row.append(cell);
      }
      const actionCell = root.ownerDocument.createElement('td');
      if (device.revokedAt || device.status === 'revoked') actionCell.textContent = S.revoked;
      else actionCell.append(ui.button(S.revoke, { variant: 'danger', size: 'sm', onClick: async () => {
        const button = actionCell.querySelector('button');
        if (button) button.disabled = true;
        try { await jsonRequest(`/api/v1/auth/devices/${device.id}`, { method: 'DELETE', headers: { 'x-csrf-token': await csrfToken() } }); await load(); }
        catch (error) { status.textContent = error instanceof Error ? error.message : S.failed; if (button) button.disabled = false; }
      } }));
      row.append(actionCell); body.append(row);
    }
    table.append(body); deviceTable.append(table);
  }

  void load().catch((error: unknown) => { if (!signal.aborted) status.textContent = error instanceof Error ? error.message : S.failed; });
}

export const accountPage: Page = { route: 'account', label: S.title, icon: 'shield-check', mount };
