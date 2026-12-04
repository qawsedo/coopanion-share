/* Owner: sync-server/public/index.html and sync-server/server.mjs. */
(() => {
  const keys = ['overview','devices','versions','account','login','loginNote','token','enter','logout','refresh','connected','devicesTitle','device','created','state','actions','revoke','revoked','active','versionsTitle','revision','source','time','size','latest','noDevices','noVersions','loadError','loginError','revokeAsk','summary','secure','invalid','pending','authorized'];
  const copy = [
    ['zh',['总览','设备','版本','管理账户','登录同步服务','使用账户邮箱和密码登录。','邮箱地址','登录','退出登录','刷新','已连接','已注册设备','设备','注册时间','状态','操作','撤销','已撤销','可用','共享版本','版本 ID','提交设备','时间','大小','当前版本','尚未注册设备','服务器上还没有共享版本','无法加载数据','邮箱或密码错误，或服务器不可用','撤销此设备？该设备之后无法再访问服务器。','个人同步服务','会话已加密','请求失败','待验证','已授权']],
    ['en',['Overview','Devices','Versions','Admin account','Sign in to sync','Sign in with your account email and password.','Email address','Sign in','Sign out','Refresh','Connected','Registered devices','Device','Enrolled','Status','Actions','Revoke','Revoked','Active','Shared revisions','Revision ID','Device','Time','Size','Current','No devices enrolled','No shared revisions yet','Could not load data','Email, password, or server is invalid','Revoke this device? It will lose access to the server.','Personal sync service','Encrypted session','Request failed','Pending verification','Authorized']],
    ['zh-Hant',['總覽','裝置','版本','管理帳戶','登入同步服務','輸入伺服器註冊權杖以管理裝置和共享版本。','註冊權杖','登入','登出','重新整理','已連線','已註冊裝置','裝置','註冊時間','狀態','操作','撤銷','已撤銷','可用','共享版本','版本 ID','提交裝置','時間','大小','目前版本','尚未註冊裝置','伺服器尚無共享版本','無法載入資料','權杖無效或伺服器無法使用','撤銷此裝置？該裝置之後無法存取伺服器。','個人同步服務','工作階段已加密','請求失敗','等待驗證','已授權']],
    ['ja',['概要','デバイス','バージョン','管理アカウント','同期サービスにログイン','サーバーの登録トークンを入力してデバイスと共有バージョンを管理します。','登録トークン','ログイン','ログアウト','更新','接続済み','登録済みデバイス','デバイス','登録日時','状態','操作','取り消す','取り消し済み','有効','共有バージョン','リビジョン ID','デバイス','日時','サイズ','現在','登録済みデバイスはありません','共有バージョンはありません','データを読み込めません','トークンが無効かサーバーに接続できません','このデバイスを取り消しますか？以後サーバーにアクセスできません。','個人同期サービス','暗号化されたセッション','リクエストに失敗しました','確認待ち','承認済み']],
    ['ko',['개요','기기','버전','관리 계정','동기화 서비스 로그인','기기와 공유 버전을 관리하려면 서버 등록 토큰을 입력하세요.','등록 토큰','로그인','로그아웃','새로고침','연결됨','등록된 기기','기기','등록 시각','상태','작업','취소','취소됨','사용 가능','공유 버전','리비전 ID','기기','시각','크기','현재','등록된 기기가 없습니다','공유 버전이 없습니다','데이터를 불러올 수 없습니다','토큰이 잘못되었거나 서버에 연결할 수 없습니다','이 기기를 취소할까요? 이후 서버에 접근할 수 없습니다.','개인 동기화 서비스','암호화된 세션','요청 실패','인증 대기','승인됨']],
    ['fr',['Vue d’ensemble','Appareils','Versions','Compte admin','Connexion au service','Saisissez le jeton du serveur pour gérer les appareils et versions partagées.','Jeton du serveur','Se connecter','Déconnexion','Actualiser','Connecté','Appareils inscrits','Appareil','Inscription','État','Actions','Révoquer','Révoqué','Actif','Versions partagées','ID de version','Appareil','Date','Taille','Actuelle','Aucun appareil inscrit','Aucune version partagée','Impossible de charger les données','Jeton invalide ou serveur indisponible','Révoquer cet appareil ? Il perdra son accès au serveur.','Service de synchronisation personnel','Session chiffrée','Échec de la requête','Vérification en attente','Autorisé']],
    ['de',['Übersicht','Geräte','Versionen','Admin-Konto','Bei Sync anmelden','Bootstrap-Token eingeben, um Geräte und gemeinsame Versionen zu verwalten.','Bootstrap-Token','Anmelden','Abmelden','Aktualisieren','Verbunden','Registrierte Geräte','Gerät','Registriert','Status','Aktionen','Widerrufen','Widerrufen','Aktiv','Gemeinsame Versionen','Versions-ID','Gerät','Zeit','Größe','Aktuell','Keine Geräte registriert','Noch keine gemeinsamen Versionen','Daten konnten nicht geladen werden','Token ungültig oder Server nicht erreichbar','Gerät widerrufen? Es verliert den Serverzugriff.','Persönlicher Sync-Dienst','Verschlüsselte Sitzung','Anfrage fehlgeschlagen','Verifizierung ausstehend','Autorisiert']],
    ['es-419',['Resumen','Dispositivos','Versiones','Cuenta admin','Iniciar sesión','Ingresa el token del servidor para administrar dispositivos y versiones compartidas.','Token del servidor','Entrar','Cerrar sesión','Actualizar','Conectado','Dispositivos registrados','Dispositivo','Registro','Estado','Acciones','Revocar','Revocado','Activo','Versiones compartidas','ID de versión','Dispositivo','Fecha','Tamaño','Actual','No hay dispositivos registrados','Aún no hay versiones compartidas','No se pudieron cargar los datos','Token inválido o servidor no disponible','¿Revocar este dispositivo? Perderá el acceso al servidor.','Servicio personal de sincronización','Sesión cifrada','Falló la solicitud','Verificación pendiente','Autorizado']],
    ['pt-BR',['Visão geral','Dispositivos','Versões','Conta admin','Entrar na sincronização','Informe o token do servidor para gerenciar dispositivos e versões compartilhadas.','Token do servidor','Entrar','Sair','Atualizar','Conectado','Dispositivos cadastrados','Dispositivo','Cadastro','Estado','Ações','Revogar','Revogado','Ativo','Versões compartilhadas','ID da revisão','Dispositivo','Data','Tamanho','Atual','Nenhum dispositivo cadastrado','Ainda não há versões compartilhadas','Não foi possível carregar os dados','Token inválido ou servidor indisponível','Revogar este dispositivo? Ele perderá o acesso ao servidor.','Serviço pessoal de sincronização','Sessão criptografada','Falha na solicitação','Verificação pendente','Autorizado']],
    ['it',['Panoramica','Dispositivi','Versioni','Account admin','Accedi alla sincronizzazione','Inserisci il token del server per gestire dispositivi e versioni condivise.','Token server','Accedi','Esci','Aggiorna','Connesso','Dispositivi registrati','Dispositivo','Registrazione','Stato','Azioni','Revoca','Revocato','Attivo','Versioni condivise','ID revisione','Dispositivo','Data','Dimensione','Corrente','Nessun dispositivo registrato','Nessuna versione condivisa','Impossibile caricare i dati','Token non valido o server non disponibile','Revocare questo dispositivo? Perderà l’accesso al server.','Servizio di sincronizzazione personale','Sessione crittografata','Richiesta non riuscita','Verifica in attesa','Autorizzato']],
    ['ru',['Обзор','Устройства','Версии','Учетная запись','Вход в службу синхронизации','Введите токен сервера для управления устройствами и общими версиями.','Токен сервера','Войти','Выйти','Обновить','Подключено','Зарегистрированные устройства','Устройство','Регистрация','Состояние','Действия','Отозвать','Отозвано','Активно','Общие версии','ID версии','Устройство','Время','Размер','Текущая','Устройства не зарегистрированы','Общих версий пока нет','Не удалось загрузить данные','Неверный токен или сервер недоступен','Отозвать устройство? Оно потеряет доступ к серверу.','Персональная служба синхронизации','Зашифрованный сеанс','Ошибка запроса','Ожидает проверки','Авторизовано']],
  ];
  const raw = navigator.language;
  const locale = /^zh-(TW|HK|MO)/iu.test(raw) ? 'zh-Hant' : /^zh/iu.test(raw) ? 'zh' : /^ja/iu.test(raw) ? 'ja' : /^ko/iu.test(raw) ? 'ko' : /^fr/iu.test(raw) ? 'fr' : /^de/iu.test(raw) ? 'de' : /^es/iu.test(raw) ? 'es-419' : /^pt/iu.test(raw) ? 'pt-BR' : /^it/iu.test(raw) ? 'it' : /^ru/iu.test(raw) ? 'ru' : 'en';
  const values = copy.find(([id]) => id === locale)[1];
  const S = Object.fromEntries(keys.map((key, index) => [key, values[index]]));
  const conflictCopy = {
    zh: ['冲突','待处理冲突','无待处理冲突','查看并合并','共同版本','分支','保留最新版本','将此分支追加到 Memory 草稿','合并结果','提交合并','返回冲突列表','版本已变化，请刷新后重新合并','无法读取冲突版本','文本冲突','其他数据冲突','采用'],
    en: ['Conflicts','Open conflicts','No open conflicts','Review and merge','Common revision','Branches','Keep latest version','Append this branch to the Memory draft','Merge result','Publish merge','Back to conflicts','The latest version changed. Reload and merge again.','Could not read conflict data','Text conflict','Other data conflict','Use'],
    'zh-Hant': ['衝突','待處理衝突','沒有待處理衝突','檢視並合併','共同版本','分支','保留最新版本','將此分支附加到 Memory 草稿','合併結果','提交合併','返回衝突清單','版本已變更，請重新載入後合併','無法讀取衝突版本','文字衝突','其他資料衝突','採用'],
    ja: ['競合','未解決の競合','未解決の競合はありません','確認してマージ','共通リビジョン','ブランチ','最新バージョンを保持','このブランチを Memory の下書きに追加','マージ結果','マージを公開','競合一覧へ戻る','最新バージョンが変わりました。再読み込みしてマージしてください','競合データを読み込めません','テキストの競合','その他のデータ競合','採用'],
    ko: ['충돌','미해결 충돌','미해결 충돌이 없습니다','검토 및 병합','공통 리비전','분기','최신 버전 유지','이 분기를 Memory 초안에 추가','병합 결과','병합 게시','충돌 목록으로','최신 버전이 변경되었습니다. 다시 불러와 병합하세요','충돌 데이터를 읽을 수 없습니다','텍스트 충돌','기타 데이터 충돌','사용'],
    fr: ['Conflits','Conflits ouverts','Aucun conflit ouvert','Examiner et fusionner','Révision commune','Branches','Garder la version actuelle','Ajouter cette branche au brouillon Memory','Résultat fusionné','Publier la fusion','Retour aux conflits','La version actuelle a changé. Rechargez avant de fusionner.','Impossible de lire les données en conflit','Conflit de texte','Autre conflit de données','Utiliser'],
    de: ['Konflikte','Offene Konflikte','Keine offenen Konflikte','Prüfen und zusammenführen','Gemeinsame Revision','Zweige','Aktuelle Version behalten','Diesen Zweig zum Memory-Entwurf hinzufügen','Zusammenführung','Zusammenführung veröffentlichen','Zurück zu Konflikten','Aktuelle Version geändert. Neu laden und erneut zusammenführen.','Konfliktdaten konnten nicht gelesen werden','Textkonflikt','Anderer Datenkonflikt','Verwenden'],
    'es-419': ['Conflictos','Conflictos pendientes','No hay conflictos pendientes','Revisar y combinar','Revisión común','Ramas','Conservar la versión actual','Agregar esta rama al borrador de Memory','Resultado combinado','Publicar combinación','Volver a conflictos','La versión actual cambió. Recarga y vuelve a combinar.','No se pudieron leer los datos del conflicto','Conflicto de texto','Otro conflicto de datos','Usar'],
    'pt-BR': ['Conflitos','Conflitos pendentes','Nenhum conflito pendente','Revisar e mesclar','Revisão comum','Ramos','Manter a versão atual','Adicionar este ramo ao rascunho de Memory','Resultado mesclado','Publicar mesclagem','Voltar aos conflitos','A versão atual mudou. Atualize e mescle novamente.','Não foi possível ler os dados do conflito','Conflito de texto','Outro conflito de dados','Usar'],
    it: ['Conflitti','Conflitti aperti','Nessun conflitto aperto','Esamina e unisci','Revisione comune','Rami','Mantieni la versione attuale','Aggiungi questo ramo alla bozza Memory','Risultato unito','Pubblica unione','Torna ai conflitti','La versione attuale è cambiata. Ricarica e ripeti l’unione.','Impossibile leggere i dati in conflitto','Conflitto di testo','Altro conflitto dati','Usa'],
    ru: ['Конфликты','Открытые конфликты','Открытых конфликтов нет','Проверить и объединить','Общая версия','Ветки','Оставить текущую версию','Добавить эту ветку в черновик Memory','Результат объединения','Опубликовать результат','К списку конфликтов','Текущая версия изменилась. Обновите данные и повторите объединение.','Не удалось прочитать данные конфликта','Текстовый конфликт','Другой конфликт данных','Использовать'],
  }[locale];
  const C = Object.fromEntries(['title','open','empty','review','base','branches','keepCurrent','appendBranch','mergeResult','publishMerge','back','stale','readFailed','textConflict','otherConflict','use'].map((key, index) => [key, conflictCopy[index]]));
  const N = {
    zh: ['邮件通知','SMTP 未配置','已发送','待发送','已处理','失败','重试','分支','最近错误'], en: ['Email notifications','SMTP is not configured','Sent','Pending','Resolved','Failed','Retry','Branches','Last error'],
    'zh-Hant': ['電子郵件通知','SMTP 尚未設定','已傳送','待傳送','已處理','失敗','重試','分支','最近錯誤'], ja: ['メール通知','SMTP 未設定','送信済み','送信待ち','解決済み','失敗','再試行','ブランチ','直近のエラー'],
    ko: ['이메일 알림','SMTP가 설정되지 않음','전송됨','대기 중','처리됨','실패','재시도','분기','최근 오류'], fr: ['Notifications par e-mail','SMTP non configuré','Envoyé','En attente','Résolu','Échec','Réessayer','Branches','Dernière erreur'],
    de: ['E-Mail-Benachrichtigungen','SMTP nicht konfiguriert','Gesendet','Ausstehend','Erledigt','Fehlgeschlagen','Erneut versuchen','Zweige','Letzter Fehler'],
    'es-419': ['Avisos por correo','SMTP sin configurar','Enviado','Pendiente','Resuelto','Error','Reintentar','Ramas','Último error'],
    'pt-BR': ['Notificações por e-mail','SMTP não configurado','Enviado','Pendente','Resolvido','Falha','Tentar novamente','Ramos','Último erro'],
    it: ['Notifiche e-mail','SMTP non configurato','Inviato','In attesa','Risolto','Errore','Riprova','Rami','Ultimo erro'],
    ru: ['Уведомления по почте','SMTP не настроен','Отправлено','Ожидает отправки','Обработано','Ошибка','Повторить','Ветви','Последняя ошибка'],
  }[locale];
  const app = document.querySelector('#app');
  let csrfToken = '';
  const api = async (path, init = {}) => {
    const accountDevice = path === '/devices' || /^\/devices\/[0-9a-f-]{36}$/iu.test(path);
    const accountConflict = path === '/change-conflicts' || /^\/change-conflicts\/[0-9a-f-]{36}$/iu.test(path);
    const endpoint = accountDevice || accountConflict ? `/api/v1/auth${path}` : `/api/v1/admin${path}`;
    const response = await fetch(endpoint, { credentials: 'same-origin', ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}), ...init.headers } });
    if (!response.ok) { let body = {}; try { body = await response.json(); } catch {} throw new Error(['revision_conflict', 'change_conflict_stale'].includes(body.error) ? C.stale : S.invalid); }
    return response.status === 204 ? null : response.json();
  };
  const el = (tag, cls, content) => { const node = document.createElement(tag); if (cls) node.className = cls; if (content !== undefined) node.textContent = content; return node; };
  const date = value => value ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
  const bytes = value => new Intl.NumberFormat(locale, { style: 'unit', unit: 'byte', unitDisplay: 'narrow', maximumFractionDigits: 1 }).format(value);
  const table = (headers, rows, empty) => {
    const wrap = el('div', 'table-wrap'); const tableEl = document.createElement('table'); const head = document.createElement('thead'); const hr = document.createElement('tr');
    headers.forEach(label => hr.append(el('th', '', label))); head.append(hr); tableEl.append(head);
    if (!rows.length) { const body = document.createElement('tbody'); const row = document.createElement('tr'); const cell = el('td', 'empty', empty); cell.colSpan = headers.length; row.append(cell); body.append(row); tableEl.append(body); }
    else { const body = document.createElement('tbody'); rows.forEach(row => { const tr = document.createElement('tr'); row.forEach(value => { const td = document.createElement('td'); if (value instanceof Node) td.append(value); else td.textContent = String(value); tr.append(td); }); body.append(tr); }); tableEl.append(body); }
    wrap.append(tableEl); return wrap;
  };
  function login(error = '') {
    app.replaceChildren(); const page = el('main', 'login'); const panel = el('section', 'login-panel');
    const authLabels = locale === 'zh' ? ['邮箱地址', '密码'] : ['Email address', 'Password'];
    panel.append(el('h1', '', S.login), el('p', '', S.loginNote)); const form = el('form', 'login-form');
    const emailLabel = el('label', '', authLabels[0]); const email = document.createElement('input'); email.type = 'email'; email.autocomplete = 'username'; email.required = true; emailLabel.append(email);
    const passwordLabel = el('label', '', authLabels[1]); const input = document.createElement('input'); input.type = 'password'; input.autocomplete = 'current-password'; input.required = true; passwordLabel.append(input);
    if (error) { const msg = el('div', 'error', error); msg.setAttribute('role', 'alert'); form.append(msg); }
    const submit = el('button', 'button button-primary', S.enter); submit.type = 'submit'; form.append(emailLabel, passwordLabel, submit);
    form.addEventListener('submit', async event => { event.preventDefault(); submit.disabled = true;
      try { const result = await fetch('/api/v1/auth/session', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: email.value, password: input.value }) });
        if (!result.ok) throw new Error(S.loginError); csrfToken = (await result.json()).csrfToken; form.reset(); location.assign('/');
      } catch (error) { login(error.message || S.loginError); }
    }); panel.append(form); page.append(panel); app.append(page); email.focus();
  }
  async function dashboard() {
    app.replaceChildren(); const shell = el('div', 'shell'); const rail = el('aside', 'rail'); const brand = el('div', 'brand'); brand.append(el('span', 'brand-mark', 'C'), el('span', '', 'Coopanion'));
    const nav = el('nav', 'nav'); nav.setAttribute('aria-label', S.overview); nav.append(el('div', 'nav-label', S.summary));
    const navItems = [[S.overview, 'overview'], [S.devices, 'devices'], [S.versions, 'versions'], [C.title, 'conflicts']]; let selected = 'overview';
    for (const [item, view] of navItems) { const b = el('button', '', item); b.type = 'button'; b.dataset.view = view; if (view === selected) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => { selected = view; for (const button of nav.querySelectorAll('button')) { if (button.dataset.view === selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); } void load(); }); nav.append(b); }
    rail.append(brand, nav, el('div', 'rail-footer', S.secure)); const main = el('main', 'main'); const top = el('header', 'topbar'); top.append(el('strong', '', S.overview)); const actions = el('div', 'top-actions');
    const refresh = el('button', 'button', S.refresh); refresh.type = 'button'; const logout = el('button', 'button', S.logout); logout.type = 'button'; actions.append(refresh, logout); top.append(actions);
    const content = el('div', 'content'); const status = el('p', 'status-line', S.connected); status.setAttribute('role', 'status'); main.append(top, content); shell.append(rail, main); app.append(shell);
    const load = async () => {
      const label = selected === 'devices' ? S.devices : selected === 'versions' ? S.versions : selected === 'conflicts' ? C.title : S.overview;
      top.querySelector('strong').textContent = label;
      content.replaceChildren(); const head = el('div', 'page-head'); const title = el('div'); title.append(el('h1', '', label), el('p', 'subhead', S.summary)); head.append(title); content.append(head, status);
      try {
        const [devicesData, snapshotsData, conflictsData, changeConflictsData] = await Promise.all([api('/devices'), api('/snapshots'), api('/conflicts'), api('/change-conflicts')]);
        const deviceRows = devicesData.devices.map(device => {
          const action = el('button', 'button button-danger', S.revoke); action.type = 'button'; action.disabled = !!device.revokedAt;
          action.addEventListener('click', async () => { if (!confirm(S.revokeAsk)) return; action.disabled = true; try { await api(`/devices/${device.id}`, { method: 'DELETE' }); await load(); } catch { action.disabled = false; status.textContent = S.loadError; } });
          const state = device.revokedAt || device.status === 'revoked' ? S.revoked
            : device.status === 'pending' ? S.pending
              : device.status === 'authorized' ? S.authorized : S.active;
          return [device.label, el('span', 'mono', device.id), date(device.createdAt), state, action];
        });
        const devices = el('section', 'section'); devices.append(el('h2', '', S.devicesTitle));
        const createCode = el('button', 'button button-primary', locale === 'zh' ? '生成连接码' : 'Generate pairing code'); createCode.type = 'button';
        createCode.addEventListener('click', async () => {
          createCode.disabled = true;
          try {
            const result = await fetch('/api/v1/auth/pairing-codes', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': csrfToken } });
            if (!result.ok) throw new Error(S.loadError);
            const pairing = await result.json();
            const code = el('p', 'status-line', `${locale === 'zh' ? '连接码' : 'Pairing code'}: ${pairing.code} · ${date(pairing.expiresAt)}`);
            devices.prepend(code);
          } catch { status.textContent = S.loadError; }
          finally { createCode.disabled = false; }
        });
        devices.append(createCode, table([S.device, 'ID', S.created, S.state, S.actions], deviceRows, S.noDevices));
        const revisions = snapshotsData.snapshots.map(item => [el('span', 'mono', item.revision), item.deviceId, date(item.createdAt), bytes(item.bytes), item.revision === snapshotsData.latestRevision ? S.latest : '']);
        const versions = el('section', 'section'); versions.append(el('h2', '', S.versionsTitle), table([S.revision, S.source, S.time, S.size, S.state], revisions, S.noVersions));
        if (selected === 'devices') content.append(devices); else if (selected === 'versions') content.append(versions); else content.append(devices, versions);
        if (selected === 'conflicts') {
          content.replaceChildren(head, status, el('h2', 'section', C.open));
          const changeSection = el('section', 'section'); changeSection.append(el('h2', '', locale === 'zh' ? '变更冲突' : 'Object conflicts'));
          if (!changeConflictsData.conflicts.length) changeSection.append(el('p', 'empty', C.empty));
          for (const conflict of changeConflictsData.conflicts) {
            const row = el('div', 'notification-row');
            row.append(el('span', '', `${conflict.objectType} · ${conflict.objectId} · ${conflict.branches.length} ${C.branches.toLowerCase()} · ${date(conflict.createdAt)}`));
            const review = el('button', 'button button-primary', C.review); review.type = 'button';
            review.addEventListener('click', async () => {
              review.disabled = true;
              try {
                const detail = (await api(`/change-conflicts/${conflict.id}`)).conflict;
                const panel = el('div', 'section');
                panel.append(el('h3', '', `${detail.objectType} · ${detail.objectId}`));
                const select = document.createElement('select'); select.className = 'merge-select';
                const area = document.createElement('textarea'); area.className = 'merge-text'; area.rows = 12;
                const textMemory = detail.objectType === 'memory' && detail.branches.every(branch => branch.payload?.kind === 'file');
                const operationId = `web:${detail.id}:${crypto.randomUUID()}`;
                detail.branches.forEach((branch, index) => { const option = document.createElement('option'); option.value = String(index); option.textContent = `${branch.deviceName} · ${date(branch.createdAt)}`; select.append(option); });
                const decodeText = value => new TextDecoder().decode(Uint8Array.from(atob(value), character => character.charCodeAt(0)));
                const encodeText = value => {
                  const bytes = new TextEncoder().encode(value);
                  let binary = ''; for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
                  return btoa(binary);
                };
                const update = () => {
                  const payload = detail.branches[Number(select.value)]?.payload ?? {};
                  area.value = textMemory ? decodeText(payload.contentBase64) : JSON.stringify(payload, null, 2);
                };
                select.addEventListener('change', update); update();
                const submit = el('button', 'button button-primary', C.publishMerge); submit.type = 'button';
                submit.addEventListener('click', async () => {
                  submit.disabled = true;
                  try {
                    const selectedPayload = detail.branches[Number(select.value)]?.payload ?? {};
                    const payload = textMemory ? { ...selectedPayload, contentBase64: encodeText(area.value) } : JSON.parse(area.value);
                    await api(`/change-conflicts/${detail.id}`, { method: 'POST', body: JSON.stringify({
                      expectedVersion: detail.currentVersion, operationId, payload,
                    }) });
                    await load();
                  } catch (error) { status.textContent = error.message || C.readFailed; submit.disabled = false; }
                });
                panel.append(el('label', 'merge-label', C.branches), select, el('label', 'merge-label', C.mergeResult), area, submit);
                row.replaceChildren(panel);
              } catch (error) { status.textContent = error.message || C.readFailed; review.disabled = false; }
            });
            row.append(review); changeSection.append(row);
          }
          content.append(changeSection);
          const notificationData = await api('/notifications');
          const notificationSection = el('section', 'section'); notificationSection.append(el('h2', '', N[0]));
          if (!notificationData.enabled) notificationSection.append(el('p', 'subhead', N[1]));
          for (const notification of notificationData.notifications) {
            const row = el('div', 'notification-row');
            const stateText = notification.status === 'sent' ? N[2] : notification.status === 'resolved' ? N[4] : notification.attempts ? N[5] : N[3];
            row.append(el('span', '', `${stateText} · ${notification.branchCount} ${N[7]} · ${date(notification.createdAt)}`));
            if (notification.lastError) row.append(el('span', 'subhead', `${N[8]}: ${notification.lastError}`));
            if (notificationData.enabled && notification.status === 'pending' && notification.attempts) {
              const retry = el('button', 'button', N[6]); retry.type = 'button'; retry.addEventListener('click', async () => {
                retry.disabled = true; try { await api('/notifications/retry', { method: 'POST', body: JSON.stringify({ conflictId: notification.conflictId }) }); await load(); }
                catch { retry.disabled = false; status.textContent = S.loadError; }
              }); row.append(retry);
            }
            notificationSection.append(row);
          }
          content.append(notificationSection);
          if (!conflictsData.conflicts.length) content.append(el('p', 'empty', C.empty));
          for (const conflict of conflictsData.conflicts) {
            const row = el('section', 'section');
            const summary = el('p', 'subhead', `${C.base}: ${conflict.baseRevision || '—'} · ${date(conflict.createdAt)} · ${conflict.branches.length} ${C.branches.toLowerCase()}`);
            const action = el('button', 'button button-primary', C.review); action.type = 'button'; action.addEventListener('click', () => { void reviewConflict(conflict); });
            row.append(summary, action); content.append(row);
          }
        }
      } catch { status.textContent = S.loadError; }
    };
    const archive = async path => {
      const response = await fetch(`/api/v1/admin${path}`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(C.readFailed);
      const bytes = await response.arrayBuffer();
      if (response.headers.get('x-snapshot-sha256') !== await digestOf(bytes)) throw new Error(C.readFailed);
      return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
    };
    const textOf = entry => new TextDecoder().decode(Uint8Array.from(atob(entry.content), char => char.charCodeAt(0)));
    const digestOf = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const pack = async manifest => new Uint8Array(await new Response(new Blob([JSON.stringify(manifest)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    const signature = entry => entry ? `${entry.kind}:${entry.sha256 ?? ''}:${entry.bytes ?? ''}:${entry.category ?? ''}:${entry.recovery ?? ''}` : 'deleted';
    const reviewConflict = async conflict => {
      status.textContent = S.connected; content.replaceChildren();
      const head = el('div', 'page-head'); const title = el('div'); title.append(el('h1', '', C.review), el('p', 'subhead', `${C.base}: ${conflict.baseRevision || '—'}`));
      const back = el('button', 'button', C.back); back.type = 'button'; back.addEventListener('click', () => void load()); head.append(title, back); content.append(head, status);
      try {
        const snapshotList = await api('/snapshots');
        if (!snapshotList.latestRevision) throw new Error(C.readFailed);
        const [base, current, branches] = await Promise.all([
          conflict.baseRevision ? archive(`/conflicts/${conflict.id}/base`) : Promise.resolve({ entries: [], excluded: [], limitations: [] }),
          archive(`/snapshots/${snapshotList.latestRevision}/archive`),
          Promise.all(conflict.branches.map(async branch => ({ info: branch, manifest: await archive(`/conflicts/${conflict.id}/branches/${branch.id}`) }))),
        ]);
        const baseEntries = new Map(base.entries.map(entry => [entry.path, entry]));
        const currentEntries = new Map(current.entries.map(entry => [entry.path, entry]));
        const branchMaps = branches.map(({ info, manifest }) => ({ info, manifest, entries: new Map(manifest.entries.map(entry => [entry.path, entry])) }));
        const paths = new Set([...baseEntries.keys(), ...currentEntries.keys(), ...branchMaps.flatMap(branch => [...branch.entries.keys()])]);
        const merged = new Map(); const conflicts = [];
        for (const path of paths) {
          const baseEntry = baseEntries.get(path); const currentEntry = currentEntries.get(path);
          const variants = [{ label: S.latest, entry: currentEntry, current: true }, ...branchMaps.map(branch => ({ label: branch.info.deviceName, entry: branch.entries.get(path), branch }))]
            .filter(item => signature(item.entry) !== signature(baseEntry));
          const unique = [...new Map(variants.map(item => [signature(item.entry), item])).values()];
          if (unique.length > 1) {
            const choices = [...new Map([...unique, { label: C.keepCurrent, entry: currentEntry, current: true }].map(item => [signature(item.entry), item])).values()];
            conflicts.push({ path, variants: choices, selected: currentEntry });
          }
          else if (unique.length === 1) { if (unique[0].entry) merged.set(path, unique[0].entry); }
          else if (currentEntry) merged.set(path, currentEntry);
        }
        if (!conflicts.length) status.textContent = C.empty;
        const picks = new Map();
        for (const conflictItem of conflicts) {
          const section = el('section', 'section'); section.append(el('h2', '', conflictItem.path));
          const isMemoryText = conflictItem.variants.some(item => item.entry?.category === 'memory' && /\.(md|txt)$/iu.test(conflictItem.path));
          if (isMemoryText) {
            const area = document.createElement('textarea'); area.className = 'merge-text'; area.rows = 12;
            const preferred = conflictItem.variants.find(item => item.current) ?? conflictItem.variants[0];
            area.value = preferred.entry ? textOf(preferred.entry) : '';
            for (const variant of conflictItem.variants) {
              if (variant === preferred || !variant.entry) continue;
              const add = el('button', 'button', `${C.appendBranch} · ${variant.label}`); add.type = 'button';
              add.addEventListener('click', () => { area.value = `${area.value}${area.value ? '\n\n' : ''}${textOf(variant.entry)}`; }); section.append(add);
            }
            section.append(el('label', 'merge-label', C.mergeResult), area);
            picks.set(conflictItem.path, async () => {
              const source = preferred.entry ?? conflictItem.variants.find(item => item.entry)?.entry;
              if (!source) return null;
              const bytes = new TextEncoder().encode(area.value);
              let binary = ''; for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
              return { ...source, bytes: bytes.length, sha256: await digestOf(bytes), content: btoa(binary) };
            });
          } else {
            const select = document.createElement('select'); select.className = 'merge-select';
            conflictItem.variants.forEach((variant, index) => { const option = document.createElement('option'); option.value = String(index); option.textContent = variant.label; select.append(option); });
            const preferredIndex = Math.max(0, conflictItem.variants.findIndex(item => item.current)); select.value = String(preferredIndex);
            section.append(el('label', 'merge-label', C.otherConflict), select);
            picks.set(conflictItem.path, () => conflictItem.variants[Number(select.value)]?.entry ?? null);
          }
          content.append(section);
        }
        const publish = el('button', 'button button-primary', C.publishMerge); publish.type = 'button';
        publish.addEventListener('click', async () => {
          publish.disabled = true; status.textContent = C.mergeResult;
          try {
            for (const [path, choose] of picks) { const entry = await choose(); if (entry) merged.set(path, entry); else merged.delete(path); }
            const manifest = { ...current, entries: [...merged.values()].sort((a, b) => a.path.localeCompare(b.path)),
              excluded: [...new Map([...(current.excluded ?? []), ...branchMaps.flatMap(branch => branch.manifest.excluded ?? [])].map(item => [item.path, item])).values()],
              limitations: [...new Set([...(current.limitations ?? []), ...branchMaps.flatMap(branch => branch.manifest.limitations ?? [])])] };
            const packed = await pack(manifest); const digest = await digestOf(packed);
            await api(`/conflicts/${conflict.id}/resolve`, { method: 'POST', body: packed,
              headers: { 'content-type': 'application/vnd.coopanion.snapshot+gzip', 'if-match': snapshotList.latestRevision,
                'idempotency-key': `admin:${conflict.id}:${digest}` } });
            selected = 'conflicts'; for (const button of nav.querySelectorAll('button')) { if (button.dataset.view === selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); }
            await load();
          } catch (error) { status.textContent = error.message || C.readFailed; publish.disabled = false; }
        });
        content.append(publish);
      } catch (error) { status.textContent = error.message || C.readFailed; }
    };
    refresh.addEventListener('click', () => void load()); logout.addEventListener('click', async () => { try { await fetch('/api/v1/auth/session', { method: 'DELETE', credentials: 'same-origin', headers: { 'x-csrf-token': csrfToken } }); } catch {} csrfToken = ''; login(); });
    await load();
  }
  fetch('/api/v1/auth/session', { credentials: 'same-origin' }).then(response => response.json()).then(session => { if (!session.authenticated) { login(); return; } csrfToken = session.csrfToken; return dashboard(); }).catch(() => login());
})();
