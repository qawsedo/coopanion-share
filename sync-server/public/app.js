/* Owner: sync-server/public/index.html and sync-server/server.mjs. */
(() => {
  const keys = ['overview','devices','versions','account','login','loginNote','token','enter','logout','refresh','connected','devicesTitle','device','created','state','actions','revoke','revoked','active','versionsTitle','revision','source','time','size','latest','noDevices','noVersions','loadError','loginError','revokeAsk','summary','secure','invalid','pending','authorized','data'];
  const copy = [
    ['zh',['总览','设备','版本','管理账户','登录同步服务','使用账户邮箱和密码登录。','邮箱地址','登录','退出登录','刷新','已连接','已注册设备','设备','注册时间','状态','操作','撤销','已撤销','可用','共享版本','版本 ID','提交设备','时间','大小','当前版本','尚未注册设备','服务器上还没有共享版本','无法加载数据','邮箱或密码错误，或服务器不可用','撤销此设备？该设备之后无法再访问服务器。','个人同步服务','会话已加密','请求失败','待验证','已授权','数据']],
    ['en',['Overview','Devices','Versions','Admin account','Sign in to sync','Sign in with your account email and password.','Email address','Sign in','Sign out','Refresh','Connected','Registered devices','Device','Enrolled','Status','Actions','Revoke','Revoked','Active','Shared revisions','Revision ID','Device','Time','Size','Current','No devices enrolled','No shared revisions yet','Could not load data','Email, password, or server is invalid','Revoke this device? It will lose access to the server.','Personal sync service','Encrypted session','Request failed','Pending verification','Authorized','Data']],
    ['zh-Hant',['總覽','裝置','版本','管理帳戶','登入同步服務','輸入伺服器註冊權杖以管理裝置和共享版本。','註冊權杖','登入','登出','重新整理','已連線','已註冊裝置','裝置','註冊時間','狀態','操作','撤銷','已撤銷','可用','共享版本','版本 ID','提交裝置','時間','大小','目前版本','尚未註冊裝置','伺服器尚無共享版本','無法載入資料','權杖無效或伺服器無法使用','撤銷此裝置？該裝置之後無法存取伺服器。','個人同步服務','工作階段已加密','請求失敗','等待驗證','已授權','資料']],
    ['ja',['概要','デバイス','バージョン','管理アカウント','同期サービスにログイン','サーバーの登録トークンを入力してデバイスと共有バージョンを管理します。','登録トークン','ログイン','ログアウト','更新','接続済み','登録済みデバイス','デバイス','登録日時','状態','操作','取り消す','取り消し済み','有効','共有バージョン','リビジョン ID','デバイス','日時','サイズ','現在','登録済みデバイスはありません','共有バージョンはありません','データを読み込めません','トークンが無効かサーバーに接続できません','このデバイスを取り消しますか？以後サーバーにアクセスできません。','個人同期サービス','暗号化されたセッション','リクエストに失敗しました','確認待ち','承認済み','データ']],
    ['ko',['개요','기기','버전','관리 계정','동기화 서비스 로그인','기기와 공유 버전을 관리하려면 서버 등록 토큰을 입력하세요.','등록 토큰','로그인','로그아웃','새로고침','연결됨','등록된 기기','기기','등록 시각','상태','작업','취소','취소됨','사용 가능','공유 버전','리비전 ID','기기','시각','크기','현재','등록된 기기가 없습니다','공유 버전이 없습니다','데이터를 불러올 수 없습니다','토큰이 잘못되었거나 서버에 연결할 수 없습니다','이 기기를 취소할까요? 이후 서버에 접근할 수 없습니다.','개인 동기화 서비스','암호화된 세션','요청 실패','인증 대기','승인됨','데이터']],
    ['fr',['Vue d’ensemble','Appareils','Versions','Compte admin','Connexion au service','Saisissez le jeton du serveur pour gérer les appareils et versions partagées.','Jeton du serveur','Se connecter','Déconnexion','Actualiser','Connecté','Appareils inscrits','Appareil','Inscription','État','Actions','Révoquer','Révoqué','Actif','Versions partagées','ID de version','Appareil','Date','Taille','Actuelle','Aucun appareil inscrit','Aucune version partagée','Impossible de charger les données','Jeton invalide ou serveur indisponible','Révoquer cet appareil ? Il perdra son accès au serveur.','Service de synchronisation personnel','Session chiffrée','Échec de la requête','Vérification en attente','Autorisé','Données']],
    ['de',['Übersicht','Geräte','Versionen','Admin-Konto','Bei Sync anmelden','Bootstrap-Token eingeben, um Geräte und gemeinsame Versionen zu verwalten.','Bootstrap-Token','Anmelden','Abmelden','Aktualisieren','Verbunden','Registrierte Geräte','Gerät','Registriert','Status','Aktionen','Widerrufen','Widerrufen','Aktiv','Gemeinsame Versionen','Versions-ID','Gerät','Zeit','Größe','Aktuell','Keine Geräte registriert','Noch keine gemeinsamen Versionen','Daten konnten nicht geladen werden','Token ungültig oder Server nicht erreichbar','Gerät widerrufen? Es verliert den Serverzugriff.','Persönlicher Sync-Dienst','Verschlüsselte Sitzung','Anfrage fehlgeschlagen','Verifizierung ausstehend','Autorisiert','Daten']],
    ['es-419',['Resumen','Dispositivos','Versiones','Cuenta admin','Iniciar sesión','Ingresa el token del servidor para administrar dispositivos y versiones compartidas.','Token del servidor','Entrar','Cerrar sesión','Actualizar','Conectado','Dispositivos registrados','Dispositivo','Registro','Estado','Acciones','Revocar','Revocado','Activo','Versiones compartidas','ID de versión','Dispositivo','Fecha','Tamaño','Actual','No hay dispositivos registrados','Aún no hay versiones compartidas','No se pudieron cargar los datos','Token inválido o servidor no disponible','¿Revocar este dispositivo? Perderá el acceso al servidor.','Servicio personal de sincronización','Sesión cifrada','Falló la solicitud','Verificación pendiente','Autorizado','Datos']],
    ['pt-BR',['Visão geral','Dispositivos','Versões','Conta admin','Entrar na sincronização','Informe o token do servidor para gerenciar dispositivos e versões compartilhadas.','Token do servidor','Entrar','Sair','Atualizar','Conectado','Dispositivos cadastrados','Dispositivo','Cadastro','Estado','Ações','Revogar','Revogado','Ativo','Versões compartilhadas','ID da revisão','Dispositivo','Data','Tamanho','Atual','Nenhum dispositivo cadastrado','Ainda não há versões compartilhadas','Não foi possível carregar os dados','Token inválido ou servidor indisponível','Revogar este dispositivo? Ele perderá o acesso ao servidor.','Serviço pessoal de sincronização','Sessão criptografada','Falha na solicitação','Verificação pendente','Autorizado','Dados']],
    ['it',['Panoramica','Dispositivi','Versioni','Account admin','Accedi alla sincronizzazione','Inserisci il token del server per gestire dispositivi e versioni condivise.','Token server','Accedi','Esci','Aggiorna','Connesso','Dispositivi registrati','Dispositivo','Registrazione','Stato','Azioni','Revoca','Revocato','Attivo','Versioni condivise','ID revisione','Dispositivo','Data','Dimensione','Corrente','Nessun dispositivo registrato','Nessuna versione condivisa','Impossibile caricare i dati','Token non valido o server non disponibile','Revocare questo dispositivo? Perderà l’accesso al server.','Servizio di sincronizzazione personale','Sessione crittografata','Richiesta non riuscita','Verifica in attesa','Autorizzato','Dati']],
    ['ru',['Обзор','Устройства','Версии','Учетная запись','Вход в службу синхронизации','Введите токен сервера для управления устройствами и общими версиями.','Токен сервера','Войти','Выйти','Обновить','Подключено','Зарегистрированные устройства','Устройство','Регистрация','Состояние','Действия','Отозвать','Отозвано','Активно','Общие версии','ID версии','Устройство','Время','Размер','Текущая','Устройства не зарегистрированы','Общих версий пока нет','Не удалось загрузить данные','Неверный токен или сервер недоступен','Отозвать устройство? Оно потеряет доступ к серверу.','Персональная служба синхронизации','Зашифрованный сеанс','Ошибка запроса','Ожидает проверки','Авторизовано','Данные']],
  ];
  const raw = navigator.language;
  const locale = /^zh-(TW|HK|MO)/iu.test(raw) ? 'zh-Hant' : /^zh/iu.test(raw) ? 'zh' : /^ja/iu.test(raw) ? 'ja' : /^ko/iu.test(raw) ? 'ko' : /^fr/iu.test(raw) ? 'fr' : /^de/iu.test(raw) ? 'de' : /^es/iu.test(raw) ? 'es-419' : /^pt/iu.test(raw) ? 'pt-BR' : /^it/iu.test(raw) ? 'it' : /^ru/iu.test(raw) ? 'ru' : 'en';
  const extensionPageTitle = { zh: '已安装扩展', en: 'Installed extensions', 'zh-Hant': '已安裝擴充功能', ja: 'インストール済み拡張機能', ko: '설치된 확장', fr: 'Extensions installées', de: 'Installierte Erweiterungen', 'es-419': 'Extensiones instaladas', 'pt-BR': 'Extensões instaladas', it: 'Estensioni installate', ru: 'Установленные расширения' };
  const extensionPageCopy = {
    zh: ['设备', '版本', '类型', '状态', '尚未同步已安装扩展清单'], en: ['Device', 'Version', 'Kind', 'State', 'No installed extension inventory has synced'],
    'zh-Hant': ['裝置', '版本', '類型', '狀態', '尚未同步已安裝擴充清單'], ja: ['デバイス', 'バージョン', '種類', '状態', 'インストール済み拡張機能はまだ同期されていません'],
    ko: ['기기', '버전', '종류', '상태', '설치된 확장 목록이 아직 동기화되지 않았습니다'], fr: ['Appareil', 'Version', 'Type', 'État', 'Aucun inventaire synchronisé'],
    de: ['Gerät', 'Version', 'Typ', 'Status', 'Noch kein Erweiterungsverzeichnis synchronisiert'], 'es-419': ['Dispositivo', 'Versión', 'Tipo', 'Estado', 'Aún no se sincronizó el inventario'],
    'pt-BR': ['Dispositivo', 'Versão', 'Tipo', 'Status', 'O inventário ainda não foi sincronizado'], it: ['Dispositivo', 'Versione', 'Tipo', 'Stato', 'Inventario non ancora sincronizzato'],
    ru: ['Устройство', 'Версия', 'Тип', 'Состояние', 'Список расширений ещё не синхронизирован'],
  };
  const extensionNameLabel = { zh: '扩展', en: 'Extension', 'zh-Hant': '擴充功能', ja: '拡張機能', ko: '확장', fr: 'Extension', de: 'Erweiterung', 'es-419': 'Extensión', 'pt-BR': 'Extensão', it: 'Estensione', ru: 'Расширение' };
  const extensionDataTitle = { zh: '共享扩展数据', en: 'Shared extension data', 'zh-Hant': '共享擴充資料', ja: '共有拡張データ', ko: '공유 확장 데이터', fr: 'Données d’extension partagées', de: 'Geteilte Erweiterungsdaten', 'es-419': 'Datos compartidos de extensiones', 'pt-BR': 'Dados compartilhados de extensões', it: 'Dati condivisi delle estensioni', ru: 'Общие данные расширений' };
  const values = copy.find(([id]) => id === locale)[1];
  const S = Object.fromEntries(keys.map((key, index) => [key, values[index]]));
  const dataLabels = {
    zh: ['搜索对象路径','类型','状态','方向','搜索','暂无记录','快照','选择设备','选择版本','快照清单','预览','显示原文','自动脱敏无法识别所有自由文本密钥。确定显示原文吗？','下载文件','文件','目录','下一页','上传','已应用','冲突','失败','未知','已上传','待处理','跳过','成功','开始时间','结束时间'],
    en: ['Search object path','Type','Status','Direction','Search','No records','Snapshots','Device','Revision','Snapshot manifest','Preview','Reveal content','Automatic redaction may miss secrets in free text. Reveal this content?','Download file','File','Folder','Next page','Upload','Applied','Conflict','Failed','Unknown','Uploaded','Pending','Skipped','Success','From','To'],
    'zh-Hant': ['搜尋物件路徑','類型','狀態','方向','搜尋','沒有記錄','快照','選擇裝置','選擇版本','快照清單','預覽','顯示原文','自動遮蔽可能無法辨識自由文字中的所有密鑰。要顯示原文嗎？','下載檔案','檔案','資料夾','下一頁','上傳','已套用','衝突','失敗','未知','已上傳','待處理','略過','成功','開始時間','結束時間'],
    ja: ['オブジェクトのパスを検索','種類','状態','方向','検索','記録はありません','スナップショット','デバイスを選択','リビジョンを選択','スナップショット一覧','プレビュー','内容を表示','自動マスクは自由文の秘密情報をすべて検出できない場合があります。表示しますか？','ファイルをダウンロード','ファイル','フォルダー','次のページ','アップロード','適用済み','競合','失敗','不明','アップロード済み','保留中','スキップ','成功','開始','終了'],
    ko: ['개체 경로 검색','유형','상태','방향','검색','기록이 없습니다','스냅샷','기기 선택','리비전 선택','스냅샷 목록','미리보기','원문 표시','자동 마스킹은 자유 텍스트의 모든 비밀을 찾지 못할 수 있습니다. 표시할까요?','파일 다운로드','파일','폴더','다음 페이지','업로드','적용됨','충돌','실패','알 수 없음','업로드됨','대기 중','건너뜀','성공','시작','종료'],
    fr: ['Rechercher un chemin','Type','État','Sens','Rechercher','Aucun enregistrement','Instantanés','Appareil','Révision','Manifeste de l’instantané','Aperçu','Afficher le contenu','Le masquage automatique peut manquer des secrets dans le texte libre. Afficher ce contenu ?','Télécharger le fichier','Fichier','Dossier','Page suivante','Envoi','Appliqué','Conflit','Échec','Inconnu','Envoyé','En attente','Ignoré','Réussite','Depuis','Jusqu’à'],
    de: ['Objektpfad suchen','Typ','Status','Richtung','Suchen','Keine Einträge','Snapshots','Gerät','Revision','Snapshot-Inhalt','Vorschau','Inhalt anzeigen','Die automatische Maskierung erkennt möglicherweise nicht alle Geheimnisse in Freitext. Inhalt anzeigen?','Datei herunterladen','Datei','Ordner','Nächste Seite','Upload','Angewendet','Konflikt','Fehlgeschlagen','Unbekannt','Hochgeladen','Ausstehend','Übersprungen','Erfolgreich','Von','Bis'],
    'es-419': ['Buscar ruta del objeto','Tipo','Estado','Dirección','Buscar','Sin registros','Instantáneas','Dispositivo','Revisión','Contenido de instantánea','Vista previa','Mostrar contenido','El ocultamiento automático puede pasar por alto secretos en texto libre. ¿Mostrar este contenido?','Descargar archivo','Archivo','Carpeta','Página siguiente','Subida','Aplicado','Conflicto','Error','Desconocido','Subido','Pendiente','Omitido','Correcto','Desde','Hasta'],
    'pt-BR': ['Buscar caminho do objeto','Tipo','Status','Direção','Buscar','Nenhum registro','Snapshots','Dispositivo','Revisão','Manifesto do snapshot','Prévia','Mostrar conteúdo','A ocultação automática pode não encontrar segredos em texto livre. Mostrar este conteúdo?','Baixar arquivo','Arquivo','Pasta','Próxima página','Envio','Aplicado','Conflito','Falha','Desconhecido','Enviado','Pendente','Ignorado','Sucesso','De','Até'],
    it: ['Cerca percorso oggetto','Tipo','Stato','Direzione','Cerca','Nessun record','Snapshot','Dispositivo','Revisione','Manifesto snapshot','Anteprima','Mostra contenuto','La mascheratura automatica potrebbe non rilevare segreti nel testo libero. Mostrare il contenuto?','Scarica file','File','Cartella','Pagina successiva','Caricamento','Applicato','Conflitto','Non riuscito','Sconosciuto','Caricato','In attesa','Ignorato','Riuscito','Da','A'],
    ru: ['Поиск пути объекта','Тип','Статус','Направление','Найти','Записей нет','Снимки','Устройство','Версия','Список снимка','Предпросмотр','Показать содержимое','Автоматическая маскировка может пропустить секреты в тексте. Показать содержимое?','Скачать файл','Файл','Папка','Следующая страница','Загрузка','Применено','Конфликт','Ошибка','Неизвестно','Загружено','Ожидает','Пропущено','Успешно','С','По'],
  };
  const D = Object.fromEntries(['searchPath','type','status','direction','search','empty','snapshots','device','revision','entries','preview','reveal','revealAsk','download','file','folder','next','upload','applied','conflict','failed','unknown','uploaded','pending','skipped','success','from','to'].map((key, index) => [key, dataLabels[locale][index]]));
  const objectTypeLabels = {
    zh: ['Memory','对话','共享配置','扩展数据','设备配置','快照'], en: ['Memory','Conversation','Shared config','Extension data','Device config','Snapshot'],
    'zh-Hant': ['Memory','對話','共享設定','擴充資料','裝置設定','快照'], ja: ['Memory','会話','共有設定','拡張データ','デバイス設定','スナップショット'],
    ko: ['Memory','대화','공유 설정','확장 데이터','기기 설정','스냅샷'], fr: ['Memory','Conversation','Configuration partagée','Données d’extension','Configuration appareil','Instantané'],
    de: ['Memory','Unterhaltung','Gemeinsame Einstellungen','Erweiterungsdaten','Geräteeinstellungen','Snapshot'],
    'es-419': ['Memory','Conversación','Configuración compartida','Datos de extensión','Configuración del dispositivo','Instantánea'],
    'pt-BR': ['Memory','Conversa','Configuração compartilhada','Dados da extensão','Configuração do dispositivo','Snapshot'],
    it: ['Memory','Conversazione','Configurazione condivisa','Dati estensione','Configurazione dispositivo','Snapshot'],
    ru: ['Memory','Беседа','Общие настройки','Данные расширения','Настройки устройства','Снимок'],
  };
  const typeLabel = type => objectTypeLabels[locale][['memory','conversation','shared-config','extension-data','device-config','snapshot'].indexOf(type)] ?? type;
  const statusLabel = value => ({ success: D.success, partial: D.pending, conflict: D.conflict, failed: D.failed,
    uploaded: D.uploaded, applied: D.applied, skipped: D.skipped, pending: D.pending, unknown: D.unknown })[value] ?? value;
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
    const accountData = path.startsWith('/data/');
    const accountDevice = path === '/devices' || /^\/devices\/[0-9a-f-]{36}$/iu.test(path);
    const accountConflict = path === '/change-conflicts' || /^\/change-conflicts\/[0-9a-f-]{36}$/iu.test(path);
    const endpoint = accountData ? `/api/v1/auth${path}` : accountDevice || accountConflict ? `/api/v1/auth${path}` : `/api/v1/admin${path}`;
    const response = await fetch(endpoint, { credentials: 'same-origin', ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}), ...init.headers } });
    if (!response.ok) { let body = {}; try { body = await response.json(); } catch {} throw new Error(['revision_conflict', 'change_conflict_stale'].includes(body.error) ? C.stale : S.invalid); }
    return response.status === 204 ? null : response.json();
  };
  const el = (tag, cls, content) => { const node = document.createElement(tag); if (cls) node.className = cls; if (content !== undefined) node.textContent = content; return node; };
  const date = value => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return String(value);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(parsed).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} UTC+8`;
  };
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
    const navItems = [[S.overview, 'overview'], [S.devices, 'devices'], [S.versions, 'versions'], [extensionPageTitle[locale], 'extensions'], [C.title, 'conflicts'], [S.data, 'data']]; let selected = 'overview';
    for (const [item, view] of navItems) { const b = el('button', '', item); b.type = 'button'; b.dataset.view = view; if (view === selected) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => { selected = view; for (const button of nav.querySelectorAll('button')) { if (button.dataset.view === selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); } void load(); }); nav.append(b); }
    rail.append(brand, nav, el('div', 'rail-footer', S.secure)); const main = el('main', 'main'); const top = el('header', 'topbar'); top.append(el('strong', '', S.overview)); const actions = el('div', 'top-actions');
    const refresh = el('button', 'button', S.refresh); refresh.type = 'button'; const logout = el('button', 'button', S.logout); logout.type = 'button'; actions.append(refresh, logout); top.append(actions);
    const content = el('div', 'content'); const status = el('p', 'status-line', S.connected); status.setAttribute('role', 'status'); main.append(top, content); shell.append(rail, main); app.append(shell);
    const loadDataBrowser = async () => {
      const page = el('section', 'data-browser');
      const controls = el('div', 'data-filters');
      const deviceSelect = document.createElement('select'); deviceSelect.setAttribute('aria-label', D.device);
      const revisionSelect = document.createElement('select'); revisionSelect.setAttribute('aria-label', D.revision);
      const keyword = document.createElement('input'); keyword.type = 'search'; keyword.placeholder = D.searchPath; keyword.setAttribute('aria-label', D.searchPath);
      const from = document.createElement('input'); from.type = 'datetime-local'; from.setAttribute('aria-label', `${D.from} UTC+8`); from.title = `${D.from} UTC+8`;
      const to = document.createElement('input'); to.type = 'datetime-local'; to.setAttribute('aria-label', `${D.to} UTC+8`); to.title = `${D.to} UTC+8`;
      const typeSelect = document.createElement('select'); typeSelect.setAttribute('aria-label', D.type);
      const statusSelect = document.createElement('select'); statusSelect.setAttribute('aria-label', D.status);
      const directionSelect = document.createElement('select'); directionSelect.setAttribute('aria-label', D.direction);
      const addOption = (select, value, label) => { const option = document.createElement('option'); option.value = value; option.textContent = label; select.append(option); };
      addOption(typeSelect, '', '—'); for (const type of ['memory','conversation','shared-config','extension-data','device-config','snapshot']) addOption(typeSelect, type, typeLabel(type));
      addOption(statusSelect, '', '—'); for (const value of ['success','partial','conflict','failed']) addOption(statusSelect, value, statusLabel(value));
      addOption(directionSelect, '', '—'); addOption(directionSelect, 'upload', D.upload); addOption(directionSelect, 'download', D.download);
      const search = el('button', 'button button-primary', D.search); search.type = 'button';
      const history = el('section', 'section'); history.append(el('h2', '', D.searchPath));
      const historyRows = el('div', 'data-history-list');
      const snapshotSection = el('section', 'section'); snapshotSection.append(el('h2', '', D.snapshots));
      const entries = el('div', 'data-entry-list');
      const detail = el('section', 'section'); detail.append(el('h2', '', D.preview));
      let historyCursor = null;
      let entryCursor = null;
      let selectedRevision = '';
      const preview = async (reference, reveal = false) => {
        detail.replaceChildren(el('h2', '', D.preview));
        if (reference.kind === 'snapshot-entry') {
          const download = el('button', 'button', D.download); download.type = 'button'; download.addEventListener('click', async () => {
            const response = await fetch('/api/v1/auth/data/download', { method: 'POST', credentials: 'same-origin',
              headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken }, body: JSON.stringify(reference) });
            if (!response.ok) { status.textContent = S.loadError; return; }
            const blobUrl = URL.createObjectURL(await response.blob()); const link = el('a'); link.href = blobUrl; link.download = reference.path.split('/').at(-1); link.click(); URL.revokeObjectURL(blobUrl);
          }); detail.append(download);
        }
        try {
          const result = await api('/data/preview', { method: 'POST', body: JSON.stringify({ ...reference, reveal }) });
          const pre = el('pre', 'data-preview'); pre.textContent = typeof result.content === 'string' ? result.content : JSON.stringify(result.content, null, 2);
          detail.append(pre);
          if (result.redacted) { const revealButton = el('button', 'button', D.reveal); revealButton.type = 'button'; revealButton.addEventListener('click', () => { if (confirm(D.revealAsk)) void preview(reference, true); }); detail.append(revealButton); }
        } catch { detail.append(el('p', 'error', S.loadError)); }
      };
      const loadEntries = async (cursor = null) => {
        if (!selectedRevision) return;
        try {
          const query = new URLSearchParams({ limit: '100' }); if (cursor) query.set('cursor', cursor);
          const result = await api(`/data/snapshots/${selectedRevision}/entries?${query}`);
          entryCursor = result.cursor;
          if (!cursor) entries.replaceChildren();
          for (const entry of result.entries) {
            const row = entry.kind === 'directory' ? el('div', 'data-folder') : el('button', 'button data-entry');
            row.textContent = `${entry.path} · ${entry.kind === 'directory' ? D.folder : D.file} · ${bytes(entry.bytes ?? 0)}${entry.category ? ` · ${entry.category}` : ''}${entry.sha256 ? ` · ${entry.sha256}` : ''}`;
            row.style.paddingInlineStart = `${Math.min(entry.path.split('/').length - 1, 12) * 12}px`;
            if (entry.kind === 'file') { row.type = 'button'; row.addEventListener('click', () => void preview({ kind: 'snapshot-entry', revision: selectedRevision, path: entry.path })); }
            entries.append(row);
          }
          if (entryCursor) { const next = el('button', 'button', D.next); next.type = 'button'; next.addEventListener('click', () => void loadEntries(entryCursor)); entries.append(next); }
        } catch { entries.replaceChildren(el('p', 'error', S.loadError)); }
      };
      const loadRevisions = async () => {
        const query = new URLSearchParams({ limit: '100' }); if (deviceSelect.value) query.set('deviceId', deviceSelect.value);
        const result = await api(`/data/snapshots?${query}`);
        revisionSelect.replaceChildren(); addOption(revisionSelect, '', D.revision);
        for (const item of result.snapshots) { addOption(revisionSelect, item.revision, `${date(item.createdAt)} · ${item.deviceName} · ${item.revision}`); }
      };
      const loadHistory = async (cursor = null) => {
        const query = new URLSearchParams({ limit: '100' });
        if (cursor) query.set('cursor', cursor);
        if (deviceSelect.value) query.set('deviceId', deviceSelect.value);
        if (typeSelect.value) query.set('objectType', typeSelect.value);
        if (statusSelect.value) query.set('status', statusSelect.value);
        if (directionSelect.value) query.set('direction', directionSelect.value);
        if (from.value) query.set('from', new Date(`${from.value}+08:00`).toISOString());
        if (to.value) query.set('to', new Date(`${to.value}+08:00`).toISOString());
        if (keyword.value.trim()) query.set('keyword', keyword.value.trim());
        const result = await api(`/data/history?${query}`);
        historyCursor = result.cursor;
        if (!cursor) historyRows.replaceChildren();
        if (!result.events.length && !cursor) historyRows.append(el('p', 'empty', D.empty));
        for (const event of result.events) {
          const group = el('article', 'data-event');
          const summary = el('p', 'data-event-summary');
          const timestamp = event.finishedAt ?? event.startedAt;
          const time = el('time', 'data-event-time', date(timestamp)); time.dateTime = timestamp;
          summary.append(time, el('span', '', event.deviceName), el('span', 'data-event-state', statusLabel(event.status)));
          group.append(summary);
          const counts = event.counts ?? {};
          group.append(el('p', 'subhead', `${D.uploaded}: ${counts.uploaded ?? 0} · ${D.applied}: ${counts.applied ?? 0} · ${D.conflict}: ${counts.conflicts ?? 0} · ${D.skipped}: ${counts.skipped ?? 0} · ${D.failed}: ${counts.failed ?? 0}`));
          if (event.errorCode) group.append(el('code', '', event.errorCode));
          for (const item of event.items) {
            const row = el('button', 'button data-history-row'); row.type = 'button';
            row.textContent = `${item.objectId} · ${typeLabel(item.objectType)} · ${item.direction === 'upload' ? D.upload : D.download} · ${statusLabel(item.status)}`;
            row.addEventListener('click', () => {
              if (item.objectType === 'snapshot') { selectedRevision = item.objectId; revisionSelect.value = selectedRevision; void loadEntries(); }
              else void preview({ kind: 'change', eventId: event.eventId, itemIndex: item.itemIndex });
            });
            group.append(row);
          }
          historyRows.append(group);
        }
        if (historyCursor) { const next = el('button', 'button', D.next); next.type = 'button'; next.addEventListener('click', () => void loadHistory(historyCursor)); historyRows.append(next); }
      };
      const devices = (await api('/devices')).devices;
      addOption(deviceSelect, '', D.device);
      for (const item of devices) addOption(deviceSelect, item.id, item.label);
      deviceSelect.addEventListener('change', () => { void loadRevisions(); void loadHistory(); });
      revisionSelect.addEventListener('change', () => { selectedRevision = revisionSelect.value; void loadEntries(); });
      search.addEventListener('click', () => void loadHistory());
      controls.append(deviceSelect, revisionSelect, keyword, typeSelect, statusSelect, directionSelect, from, to, search);
      history.append(historyRows); snapshotSection.append(entries);
      page.append(controls, history, snapshotSection, detail);
      await Promise.all([loadRevisions(), loadHistory()]);
      content.append(page);
    };
    const loadInstalledExtensions = async () => {
      const copy = extensionPageCopy[locale];
      const response = await api('/extensions/inventory');
      const section = el('section', 'section'); section.append(el('h2', '', extensionPageTitle[locale]));
      if (!response.extensions.length) section.append(el('p', 'empty', copy[4]));
      else {
        const rows = response.extensions.map(item => [item.name, item.version ?? '—', item.kind ?? '—', item.deviceName, item.installedState]);
        section.append(table([extensionNameLabel[locale], copy[1], copy[2], copy[0], copy[3]], rows, copy[4]));
      }
      content.append(section);
      const dataSection = el('section', 'section'); dataSection.append(el('h2', '', extensionDataTitle[locale])); content.append(dataSection);
      const loadSharedData = async (cursor = null) => {
        const query = new URLSearchParams({ limit: '10' }); if (cursor) query.set('cursor', cursor);
        const shared = await api(`/extensions/data?${query}`);
        if (!shared.objects.length && !cursor) dataSection.append(el('p', 'empty', copy[4]));
        for (const item of shared.objects) {
          const article = el('article', 'data-event');
          article.append(el('h3', '', `${item.objectId} · ${item.deviceName} · v${item.version}`));
          const pre = el('pre', 'data-preview'); pre.textContent = typeof item.preview.content === 'string' ? item.preview.content : JSON.stringify(item.preview.content, null, 2);
          article.append(pre); dataSection.append(article);
        }
        if (shared.cursor) { const next = el('button', 'button', D.next); next.type = 'button'; next.addEventListener('click', () => { next.remove(); void loadSharedData(shared.cursor); }); dataSection.append(next); }
      };
      await loadSharedData();
    };
    const load = async () => {
      const label = selected === 'devices' ? S.devices : selected === 'versions' ? S.versions : selected === 'extensions' ? extensionPageTitle[locale] : selected === 'conflicts' ? C.title : selected === 'data' ? S.data : S.overview;
      top.querySelector('strong').textContent = label;
      content.replaceChildren(); const head = el('div', 'page-head'); const title = el('div'); title.append(el('h1', '', label), el('p', 'subhead', S.summary)); head.append(title); content.append(head, status);
      try {
        if (selected === 'data') { await loadDataBrowser(); return; }
        if (selected === 'extensions') { await loadInstalledExtensions(); return; }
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
