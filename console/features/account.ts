import { LANGUAGE } from '../base/language.ts';
import type { Page, PageContext } from '../base/page.ts';

const text = {
  zh: { title: '账户与设备', devices: '已连接设备', code: '生成连接码', logout: '退出登录', expires: '连接码有效期 10 分钟', revoke: '撤销', active: '可用', revoked: '已撤销', empty: '尚未连接设备', connected: '设备已连接', codeReady: '连接码已生成', failed: '请求失败', session: '网页登录会话已失效，请重新登录。' },
  en: { title: 'Account and devices', devices: 'Connected devices', code: 'Generate pairing code', logout: 'Sign out', expires: 'Pairing codes expire after 10 minutes', revoke: 'Revoke', active: 'Active', revoked: 'Revoked', empty: 'No devices connected', connected: 'Device connected', codeReady: 'Pairing code created', failed: 'Request failed', session: 'Your browser session has expired. Sign in again.' },
  'zh-Hant': { title: '帳戶與裝置', devices: '已連線裝置', code: '產生連線碼', logout: '登出', expires: '連線碼有效期 10 分鐘', revoke: '撤銷', active: '可用', revoked: '已撤銷', empty: '尚未連線裝置', connected: '裝置已連線', codeReady: '連線碼已產生', failed: '請求失敗', session: '網頁工作階段已失效，請重新登入。' },
  ja: { title: 'アカウントとデバイス', devices: '接続済みデバイス', code: 'ペアリングコードを生成', logout: 'ログアウト', expires: 'コードの有効期限は10分です', revoke: '取り消す', active: '有効', revoked: '取り消し済み', empty: '接続済みデバイスはありません', connected: 'デバイスを接続しました', codeReady: 'ペアリングコードを生成しました', failed: 'リクエストに失敗しました', session: 'ブラウザーセッションの有効期限が切れました。再度ログインしてください。' },
  ko: { title: '계정 및 기기', devices: '연결된 기기', code: '페어링 코드 생성', logout: '로그아웃', expires: '코드는 10분 후 만료됩니다', revoke: '취소', active: '활성', revoked: '취소됨', empty: '연결된 기기가 없습니다', connected: '기기가 연결되었습니다', codeReady: '페어링 코드가 생성되었습니다', failed: '요청 실패', session: '브라우저 세션이 만료되었습니다. 다시 로그인하세요.' },
  fr: { title: 'Compte et appareils', devices: 'Appareils connectés', code: 'Générer un code', logout: 'Se déconnecter', expires: 'Les codes expirent après 10 minutes', revoke: 'Révoquer', active: 'Actif', revoked: 'Révoqué', empty: 'Aucun appareil connecté', connected: 'Appareil connecté', codeReady: 'Code généré', failed: 'Échec de la requête', session: 'Votre session a expiré. Connectez-vous à nouveau.' },
  de: { title: 'Konto und Geräte', devices: 'Verbundene Geräte', code: 'Kopplungscode erstellen', logout: 'Abmelden', expires: 'Codes laufen nach 10 Minuten ab', revoke: 'Widerrufen', active: 'Aktiv', revoked: 'Widerrufen', empty: 'Keine Geräte verbunden', connected: 'Gerät verbunden', codeReady: 'Kopplungscode erstellt', failed: 'Anfrage fehlgeschlagen', session: 'Die Browsersitzung ist abgelaufen. Bitte erneut anmelden.' },
  'es-419': { title: 'Cuenta y dispositivos', devices: 'Dispositivos conectados', code: 'Generar código', logout: 'Cerrar sesión', expires: 'Los códigos vencen después de 10 minutos', revoke: 'Revocar', active: 'Activo', revoked: 'Revocado', empty: 'No hay dispositivos conectados', connected: 'Dispositivo conectado', codeReady: 'Código generado', failed: 'Falló la solicitud', session: 'La sesión expiró. Inicia sesión otra vez.' },
  'pt-BR': { title: 'Conta e dispositivos', devices: 'Dispositivos conectados', code: 'Gerar código de pareamento', logout: 'Sair', expires: 'Os códigos expiram após 10 minutos', revoke: 'Revogar', active: 'Ativo', revoked: 'Revogado', empty: 'Nenhum dispositivo conectado', connected: 'Dispositivo conectado', codeReady: 'Código gerado', failed: 'Falha na solicitação', session: 'A sessão expirou. Entre novamente.' },
  it: { title: 'Account e dispositivi', devices: 'Dispositivi connessi', code: 'Genera codice', logout: 'Esci', expires: 'I codici scadono dopo 10 minuti', revoke: 'Revoca', active: 'Attivo', revoked: 'Revocato', empty: 'Nessun dispositivo connesso', connected: 'Dispositivo connesso', codeReady: 'Codice generato', failed: 'Richiesta non riuscita', session: 'La sessione è scaduta. Accedi di nuovo.' },
  ru: { title: 'Учетная запись и устройства', devices: 'Подключенные устройства', code: 'Создать код подключения', logout: 'Выйти', expires: 'Срок действия кода — 10 минут', revoke: 'Отозвать', active: 'Активно', revoked: 'Отозвано', empty: 'Нет подключенных устройств', connected: 'Устройство подключено', codeReady: 'Код подключения создан', failed: 'Ошибка запроса', session: 'Срок действия сеанса истек. Войдите снова.' },
} as const;

const S = text[LANGUAGE];

interface Device {
  id: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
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
  const hint = ui.msgline(S.expires);
  const heading = ui.h('h2', '', S.devices);
  sheet.body.append(logout, generate, hint, codeOutput, status, heading, deviceTable);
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
    for (const label of [S.devices, 'ID', S.active, S.revoke]) { const cell = root.ownerDocument.createElement('th'); cell.textContent = label; header.append(cell); }
    head.append(header); table.append(head);
    const body = root.ownerDocument.createElement('tbody');
    for (const device of devices) {
      const row = root.ownerDocument.createElement('tr');
      for (const value of [device.label, device.id, device.revokedAt ? S.revoked : S.active]) {
        const cell = root.ownerDocument.createElement('td'); cell.textContent = value; row.append(cell);
      }
      const actionCell = root.ownerDocument.createElement('td');
      if (device.revokedAt) actionCell.textContent = S.revoked;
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
