import { LANGUAGE } from '../base/language.ts';
import type { Page, PageContext } from '../base/page.ts';

interface SyncStatus {
  connected: boolean;
  pending?: boolean;
  serverUrl: string | null;
  deviceId: string | null;
  deviceName: string | null;
  baseRevision: string | null;
  remoteRevision?: string | null;
  needsRestore: boolean;
  pendingUpload?: boolean;
  lastSyncedAt: string | null;
}

declare global {
  interface Window {
    coopanionSync?: {
      status(): Promise<SyncStatus>;
      extensionData(): Promise<Array<{ extensionName: string; extensionVersion: string; scopeId: string; scanDigest: string; rootKind: string; relativeRoot: string; state: string; reason: string | null; scanComplete: boolean; fileCount: number; bytes: number; unresolved: number }>>;
      approveExtensionData(scope: { scopeId: string; scanDigest: string }): Promise<{ state: string }>;
      listHistory(filters?: { cursor?: string | null; limit?: number; deviceId?: string; status?: string; objectType?: string; direction?: string; keyword?: string }): Promise<{ events: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      listSnapshots(filters?: { deviceId?: string; cursor?: string | null; limit?: number }): Promise<{ snapshots: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      listSnapshotEntries(revision: string, filters?: { cursor?: string | null; limit?: number }): Promise<{ entries: Array<Record<string, any>>; cursor: string | null; hasMore: boolean }>;
      previewHistory(reference: Record<string, unknown>, options?: { reveal?: boolean }): Promise<{ content: unknown; redacted: boolean }>;
      downloadHistory(reference: Record<string, unknown>): Promise<{ path: string } | null>;
      connect(input: { serverUrl: string; pairingCode: string; deviceName: string }): Promise<SyncStatus>;
      retryConnection(): Promise<SyncStatus>;
      cancelPendingConnection(): Promise<void>;
      syncNow(): Promise<{ offline?: boolean; conflict?: unknown; conflicts?: unknown[]; restartRequired?: boolean; pending?: unknown; needsRestore?: boolean; disconnected?: boolean }>;
      checkRemote(): Promise<SyncStatus>;
      publish(): Promise<{ published: boolean; unchanged: boolean; snapshot: { revision: string } }>;
      restore(): Promise<{ snapshot: { revision: string } }>;
      disconnect(): Promise<void>;
      publishExtension(name: string): Promise<{ package: { name: string; version: string; sha256: string }; duplicate?: boolean }>;
    };
  }
}

const text = {
  zh: { title: '设备与同步', connected: '已连接', disconnected: '未连接', pendingConnection: '等待服务器验证', retryVerification: '重试验证', cancelPending: '重新开始配对', pairingFailed: '连接码无效或已过期', verificationFailed: '设备验证失败，可重试', storageFailed: '无法安全保存设备凭据', server: '服务器地址', bootstrap: '连接码', device: '设备名称', connect: '连接服务器', publish: '同步到服务器', restore: '恢复服务器数据', disconnect: '断开连接', loading: '正在读取同步状态…', unsupported: '当前运行环境不支持桌面同步。', needsRestore: '服务器已有共享数据。恢复到这台电脑后才能上传。', pending: '有尚未确认的上传', synced: '最后同步', revision: '当前版本', okConnect: '设备已连接。', okPublish: '同步版本已发布。', okRestore: '服务器数据已恢复；被替换的数据保存在备份目录。', okDisconnect: '设备已断开。', failed: '操作失败', invalid: '请填写有效的服务器地址、连接码和设备名称。' },
  en: { title: 'Devices and sync', connected: 'Connected', disconnected: 'Not connected', pendingConnection: 'Waiting for server verification', retryVerification: 'Retry verification', cancelPending: 'Start pairing again', pairingFailed: 'Pairing code is invalid or expired', verificationFailed: 'Device verification failed; retry is available', storageFailed: 'The device credential could not be stored securely', server: 'Server URL', bootstrap: 'Pairing code', device: 'Device name', connect: 'Connect server', publish: 'Sync to server', restore: 'Restore server data', disconnect: 'Disconnect', loading: 'Reading sync status…', unsupported: 'Desktop sync is unavailable in this environment.', needsRestore: 'Shared data already exists on the server. Restore it before uploading.', pending: 'An upload is awaiting confirmation', synced: 'Last sync', revision: 'Current revision', okConnect: 'Device connected.', okPublish: 'Sync revision published.', okRestore: 'Server data restored. Replaced local data remains in a backup directory.', okDisconnect: 'Device disconnected.', failed: 'Operation failed', invalid: 'Enter a valid server URL, pairing code, and device name.' },
  'zh-Hant': { title: '裝置與同步', connected: '已連線', disconnected: '未連線', pendingConnection: '等待伺服器驗證', retryVerification: '重試驗證', cancelPending: '重新開始配對', pairingFailed: '連線碼無效或已過期', verificationFailed: '裝置驗證失敗，可重試', storageFailed: '無法安全儲存裝置憑證', server: '伺服器位址', bootstrap: '註冊權杖', device: '裝置名稱', connect: '連線伺服器', publish: '同步到伺服器', restore: '還原伺服器資料', disconnect: '中斷連線', loading: '正在讀取同步狀態…', unsupported: '目前環境不支援桌面同步。', needsRestore: '伺服器已有共享資料。請先還原到這台電腦。', pending: '有尚未確認的上傳', synced: '上次同步', revision: '目前版本', okConnect: '裝置已連線。', okPublish: '同步版本已發布。', okRestore: '伺服器資料已還原；被替換的資料保存在備份目錄。', okDisconnect: '裝置已中斷連線。', failed: '操作失敗', invalid: '請填寫有效的伺服器位址、權杖和裝置名稱。' },
  ja: { title: 'デバイスと同期', connected: '接続済み', disconnected: '未接続', pendingConnection: 'サーバーの確認待ち', retryVerification: '確認を再試行', cancelPending: 'ペアリングをやり直す', pairingFailed: 'ペアリングコードが無効か期限切れです', verificationFailed: 'デバイスの確認に失敗しました。再試行できます', storageFailed: 'デバイスの認証情報を安全に保存できません', server: 'サーバー URL', bootstrap: '登録トークン', device: 'デバイス名', connect: 'サーバーに接続', publish: 'サーバーに同期', restore: 'サーバーデータを復元', disconnect: '接続を解除', loading: '同期状態を確認中…', unsupported: 'この環境ではデスクトップ同期を利用できません。', needsRestore: 'サーバーに共有データがあります。アップロード前に復元してください。', pending: '未確認のアップロードがあります', synced: '最終同期', revision: '現在のリビジョン', okConnect: 'デバイスを接続しました。', okPublish: '同期リビジョンを公開しました。', okRestore: 'サーバーデータを復元しました。置き換えたデータはバックアップに残っています。', okDisconnect: 'デバイスの接続を解除しました。', failed: '操作に失敗しました', invalid: '有効な URL、登録トークン、デバイス名を入力してください。' },
  ko: { title: '기기 및 동기화', connected: '연결됨', disconnected: '연결되지 않음', pendingConnection: '서버 확인 대기 중', retryVerification: '인증 재시도', cancelPending: '페어링 다시 시작', pairingFailed: '페어링 코드가 잘못되었거나 만료되었습니다', verificationFailed: '기기 인증에 실패했습니다. 다시 시도할 수 있습니다', storageFailed: '기기 자격 증명을 안전하게 저장할 수 없습니다', server: '서버 URL', bootstrap: '등록 토큰', device: '기기 이름', connect: '서버 연결', publish: '서버에 동기화', restore: '서버 데이터 복원', disconnect: '연결 해제', loading: '동기화 상태 확인 중…', unsupported: '이 환경에서는 데스크톱 동기화를 사용할 수 없습니다.', needsRestore: '서버에 공유 데이터가 있습니다. 업로드 전에 복원하세요.', pending: '확인되지 않은 업로드가 있습니다', synced: '마지막 동기화', revision: '현재 리비전', okConnect: '기기가 연결되었습니다.', okPublish: '동기화 리비전을 게시했습니다.', okRestore: '서버 데이터를 복원했습니다. 교체된 데이터는 백업에 보관됩니다.', okDisconnect: '기기 연결을 해제했습니다.', failed: '작업 실패', invalid: '올바른 URL, 등록 토큰, 기기 이름을 입력하세요.' },
  fr: { title: 'Appareils et synchronisation', connected: 'Connecté', disconnected: 'Déconnecté', pendingConnection: 'Vérification du serveur en attente', retryVerification: 'Réessayer la vérification', cancelPending: 'Recommencer le jumelage', pairingFailed: 'Code invalide ou expiré', verificationFailed: 'Échec de la vérification de l’appareil ; réessayez', storageFailed: 'Impossible de stocker les identifiants de façon sécurisée', server: 'URL du serveur', bootstrap: 'Jeton d’inscription', device: 'Nom de l’appareil', connect: 'Connecter le serveur', publish: 'Synchroniser vers le serveur', restore: 'Restaurer les données du serveur', disconnect: 'Déconnecter', loading: 'Lecture de l’état de synchronisation…', unsupported: 'La synchronisation de bureau est indisponible dans cet environnement.', needsRestore: 'Des données partagées existent sur le serveur. Restaurez-les avant tout envoi.', pending: 'Un envoi attend confirmation', synced: 'Dernière synchronisation', revision: 'Révision actuelle', okConnect: 'Appareil connecté.', okPublish: 'Révision publiée.', okRestore: 'Données restaurées. Les données locales remplacées restent dans une sauvegarde.', okDisconnect: 'Appareil déconnecté.', failed: 'Échec de l’opération', invalid: 'Saisissez une URL, un jeton et un nom d’appareil valides.' },
  de: { title: 'Geräte und Synchronisierung', connected: 'Verbunden', disconnected: 'Nicht verbunden', pendingConnection: 'Serverprüfung ausstehend', retryVerification: 'Prüfung wiederholen', cancelPending: 'Kopplung neu starten', pairingFailed: 'Kopplungscode ungültig oder abgelaufen', verificationFailed: 'Geräteprüfung fehlgeschlagen; erneuter Versuch möglich', storageFailed: 'Gerätezugangsdaten konnten nicht sicher gespeichert werden', server: 'Server-URL', bootstrap: 'Registrierungstoken', device: 'Gerätename', connect: 'Server verbinden', publish: 'Mit Server synchronisieren', restore: 'Serverdaten wiederherstellen', disconnect: 'Verbindung trennen', loading: 'Synchronisierungsstatus wird geladen…', unsupported: 'Desktop-Synchronisierung ist in dieser Umgebung nicht verfügbar.', needsRestore: 'Auf dem Server sind gemeinsame Daten vorhanden. Vor dem Hochladen wiederherstellen.', pending: 'Ein Upload wartet auf Bestätigung', synced: 'Letzte Synchronisierung', revision: 'Aktuelle Revision', okConnect: 'Gerät verbunden.', okPublish: 'Synchronisierungsrevision veröffentlicht.', okRestore: 'Serverdaten wiederhergestellt. Ersetzte lokale Daten bleiben als Sicherung erhalten.', okDisconnect: 'Gerät getrennt.', failed: 'Vorgang fehlgeschlagen', invalid: 'Gültige Server-URL, Token und Gerätenamen eingeben.' },
  'es-419': { title: 'Dispositivos y sincronización', connected: 'Conectado', disconnected: 'Sin conexión', pendingConnection: 'Esperando la verificación del servidor', retryVerification: 'Reintentar verificación', cancelPending: 'Volver a iniciar el emparejamiento', pairingFailed: 'El código de emparejamiento no es válido o venció', verificationFailed: 'Falló la verificación del dispositivo; puedes reintentar', storageFailed: 'No se pudieron guardar las credenciales de forma segura', server: 'URL del servidor', bootstrap: 'Token de registro', device: 'Nombre del dispositivo', connect: 'Conectar servidor', publish: 'Sincronizar con el servidor', restore: 'Restaurar datos del servidor', disconnect: 'Desconectar', loading: 'Consultando estado de sincronización…', unsupported: 'La sincronización de escritorio no está disponible en este entorno.', needsRestore: 'Ya hay datos compartidos en el servidor. Restáuralos antes de subir.', pending: 'Hay una carga pendiente de confirmación', synced: 'Última sincronización', revision: 'Revisión actual', okConnect: 'Dispositivo conectado.', okPublish: 'Revisión sincronizada.', okRestore: 'Datos restaurados. Los datos locales reemplazados siguen en una copia de seguridad.', okDisconnect: 'Dispositivo desconectado.', failed: 'Error en la operación', invalid: 'Escribe una URL, un token y un nombre de dispositivo válidos.' },
  'pt-BR': { title: 'Dispositivos e sincronização', connected: 'Conectado', disconnected: 'Desconectado', pendingConnection: 'Aguardando verificação do servidor', retryVerification: 'Tentar verificação novamente', cancelPending: 'Iniciar o pareamento novamente', pairingFailed: 'O código de pareamento é inválido ou expirou', verificationFailed: 'Falha na verificação do dispositivo; você pode tentar novamente', storageFailed: 'Não foi possível armazenar as credenciais com segurança', server: 'URL do servidor', bootstrap: 'Token de cadastro', device: 'Nome do dispositivo', connect: 'Conectar servidor', publish: 'Sincronizar com o servidor', restore: 'Restaurar dados do servidor', disconnect: 'Desconectar', loading: 'Consultando o estado da sincronização…', unsupported: 'A sincronização do desktop não está disponível neste ambiente.', needsRestore: 'Há dados compartilhados no servidor. Restaure antes de enviar.', pending: 'Há um envio aguardando confirmação', synced: 'Última sincronização', revision: 'Revisão atual', okConnect: 'Dispositivo conectado.', okPublish: 'Revisão publicada.', okRestore: 'Dados restaurados. Os dados locais substituídos permanecem em um backup.', okDisconnect: 'Dispositivo desconectado.', failed: 'Falha na operação', invalid: 'Informe uma URL, um token e um nome de dispositivo válidos.' },
  it: { title: 'Dispositivi e sincronizzazione', connected: 'Connesso', disconnected: 'Non connesso', pendingConnection: 'In attesa della verifica del server', retryVerification: 'Riprova la verifica', cancelPending: 'Avvia di nuovo l’abbinamento', pairingFailed: 'Codice di abbinamento non valido o scaduto', verificationFailed: 'Verifica del dispositivo non riuscita; puoi riprovare', storageFailed: 'Impossibile salvare le credenziali in modo sicuro', server: 'URL del server', bootstrap: 'Token di registrazione', device: 'Nome del dispositivo', connect: 'Connetti server', publish: 'Sincronizza sul server', restore: 'Ripristina dati dal server', disconnect: 'Disconnetti', loading: 'Lettura dello stato di sincronizzazione…', unsupported: 'La sincronizzazione desktop non è disponibile in questo ambiente.', needsRestore: 'Sul server sono presenti dati condivisi. Ripristinali prima di caricare.', pending: 'Un caricamento attende conferma', synced: 'Ultima sincronizzazione', revision: 'Revisione attuale', okConnect: 'Dispositivo connesso.', okPublish: 'Revisione pubblicata.', okRestore: 'Dati ripristinati. I dati locali sostituiti restano in un backup.', okDisconnect: 'Dispositivo disconnesso.', failed: 'Operazione non riuscita', invalid: 'Inserisci URL, token e nome dispositivo validi.' },
  ru: { title: 'Устройства и синхронизация', connected: 'Подключено', disconnected: 'Не подключено', pendingConnection: 'Ожидание проверки сервера', retryVerification: 'Повторить проверку', cancelPending: 'Начать сопряжение заново', pairingFailed: 'Код сопряжения недействителен или истёк', verificationFailed: 'Не удалось проверить устройство; можно повторить попытку', storageFailed: 'Не удалось безопасно сохранить данные устройства', server: 'Адрес сервера', bootstrap: 'Токен регистрации', device: 'Имя устройства', connect: 'Подключить сервер', publish: 'Синхронизировать с сервером', restore: 'Восстановить данные сервера', disconnect: 'Отключить', loading: 'Загрузка состояния синхронизации…', unsupported: 'Синхронизация с компьютером недоступна в этой среде.', needsRestore: 'На сервере есть общие данные. Восстановите их перед загрузкой.', pending: 'Загрузка ожидает подтверждения', synced: 'Последняя синхронизация', revision: 'Текущая версия', okConnect: 'Устройство подключено.', okPublish: 'Версия синхронизации опубликована.', okRestore: 'Данные восстановлены. Заменённые локальные данные сохранены в резервной копии.', okDisconnect: 'Устройство отключено.', failed: 'Не удалось выполнить операцию', invalid: 'Укажите правильный адрес сервера, токен и имя устройства.' },
} as const;

const S = text[LANGUAGE];
const discoveryText = {
  zh: { title: '扩展数据', candidate: '待确认', approved: '已共享', blocked: '已阻止', unavailable: '暂不可用', approve: '允许同步', files: '个文件', bytes: '字节', unresolved: '未识别路径', empty: '没有发现扩展数据目录。', root: (kind: string, path: string) => `${kind}：${path}` },
  en: { title: 'Extension data', candidate: 'Review', approved: 'Shared', blocked: 'Blocked', unavailable: 'Unavailable', approve: 'Allow sync', files: 'files', bytes: 'bytes', unresolved: 'unresolved paths', empty: 'No extension data directories were found.', root: (kind: string, path: string) => `${kind}: ${path}` },
  'zh-Hant': { title: '擴充資料', candidate: '待確認', approved: '已共享', blocked: '已封鎖', unavailable: '暫不可用', approve: '允許同步', files: '個檔案', bytes: '位元組', unresolved: '未識別路徑', empty: '沒有發現擴充資料目錄。', root: (kind: string, path: string) => `${kind}：${path}` },
  ja: { title: '拡張データ', candidate: '確認待ち', approved: '共有中', blocked: 'ブロック', unavailable: '利用不可', approve: '同期を許可', files: 'ファイル', bytes: 'バイト', unresolved: '未解決パス', empty: '拡張データのディレクトリは見つかりませんでした。', root: (kind: string, path: string) => `${kind}：${path}` },
  ko: { title: '확장 데이터', candidate: '검토 필요', approved: '공유됨', blocked: '차단됨', unavailable: '사용할 수 없음', approve: '동기화 허용', files: '개 파일', bytes: '바이트', unresolved: '미확인 경로', empty: '확장 데이터 디렉터리를 찾지 못했습니다.', root: (kind: string, path: string) => `${kind}: ${path}` },
  fr: { title: 'Données des extensions', candidate: 'À vérifier', approved: 'Partagé', blocked: 'Bloqué', unavailable: 'Indisponible', approve: 'Autoriser la synchronisation', files: 'fichiers', bytes: 'octets', unresolved: 'chemins non résolus', empty: 'Aucun dossier de données trouvé.', root: (kind: string, path: string) => `${kind} : ${path}` },
  de: { title: 'Erweiterungsdaten', candidate: 'Prüfen', approved: 'Geteilt', blocked: 'Blockiert', unavailable: 'Nicht verfügbar', approve: 'Synchronisierung erlauben', files: 'Dateien', bytes: 'Bytes', unresolved: 'ungeklärte Pfade', empty: 'Keine Erweiterungsdatenordner gefunden.', root: (kind: string, path: string) => `${kind}: ${path}` },
  'es-419': { title: 'Datos de extensiones', candidate: 'Revisar', approved: 'Compartido', blocked: 'Bloqueado', unavailable: 'No disponible', approve: 'Permitir sincronización', files: 'archivos', bytes: 'bytes', unresolved: 'rutas sin resolver', empty: 'No se encontraron directorios de datos.', root: (kind: string, path: string) => `${kind}: ${path}` },
  'pt-BR': { title: 'Dados de extensões', candidate: 'Revisar', approved: 'Compartilhado', blocked: 'Bloqueado', unavailable: 'Indisponível', approve: 'Permitir sincronização', files: 'arquivos', bytes: 'bytes', unresolved: 'caminhos não resolvidos', empty: 'Nenhum diretório de dados foi encontrado.', root: (kind: string, path: string) => `${kind}: ${path}` },
  it: { title: 'Dati delle estensioni', candidate: 'Da verificare', approved: 'Condivisi', blocked: 'Bloccati', unavailable: 'Non disponibili', approve: 'Consenti sincronizzazione', files: 'file', bytes: 'byte', unresolved: 'percorsi irrisolti', empty: 'Nessuna cartella dati trovata.', root: (kind: string, path: string) => `${kind}: ${path}` },
  ru: { title: 'Данные расширений', candidate: 'Проверить', approved: 'Общие', blocked: 'Заблокировано', unavailable: 'Недоступно', approve: 'Разрешить синхронизацию', files: 'файлов', bytes: 'байт', unresolved: 'неопределённые пути', empty: 'Папки данных расширений не найдены.', root: (kind: string, path: string) => `${kind}: ${path}` },
} as const;
const D = discoveryText[LANGUAGE];
const pairingText = {
  zh: { code: '连接码', invalid: '请填写有效的服务器地址、连接码和设备名称。' },
  en: { code: 'Pairing code', invalid: 'Enter a valid server URL, pairing code, and device name.' },
  'zh-Hant': { code: '連線碼', invalid: '請填寫有效的伺服器位址、連線碼和裝置名稱。' },
  ja: { code: 'ペアリングコード', invalid: '有効なサーバー URL、ペアリングコード、デバイス名を入力してください。' },
  ko: { code: '페어링 코드', invalid: '올바른 서버 URL, 페어링 코드, 기기 이름을 입력하세요.' },
  fr: { code: 'Code de jumelage', invalid: 'Saisissez une URL de serveur, un code et un nom d’appareil valides.' },
  de: { code: 'Kopplungscode', invalid: 'Gültige Server-URL, Kopplungscode und Gerätenamen eingeben.' },
  'es-419': { code: 'Código de vinculación', invalid: 'Escribe una URL de servidor, un código y un nombre de dispositivo válidos.' },
  'pt-BR': { code: 'Código de pareamento', invalid: 'Informe uma URL de servidor, código e nome de dispositivo válidos.' },
  it: { code: 'Codice di associazione', invalid: 'Inserisci URL del server, codice e nome dispositivo validi.' },
  ru: { code: 'Код подключения', invalid: 'Укажите правильный адрес сервера, код и имя устройства.' },
} as const;
const P = pairingText[LANGUAGE];
const syncCheckText = {
  zh: { check: '检查服务器', latest: '服务器数据已是最新。', updated: '服务器数据已更新。恢复到这台电脑后才能上传。' },
  en: { check: 'Check server', latest: 'Server data is up to date.', updated: 'Server data has changed. Restore it before uploading from this computer.' },
  'zh-Hant': { check: '檢查伺服器', latest: '伺服器資料已是最新。', updated: '伺服器資料已更新。請先還原到這台電腦，再上傳。' },
  ja: { check: 'サーバーを確認', latest: 'サーバーデータは最新です。', updated: 'サーバーデータが更新されました。アップロード前に復元してください。' },
  ko: { check: '서버 확인', latest: '서버 데이터가 최신입니다.', updated: '서버 데이터가 업데이트되었습니다. 업로드 전에 복원하세요.' },
  fr: { check: 'Vérifier le serveur', latest: 'Les données du serveur sont à jour.', updated: 'Les données du serveur ont changé. Restaurez-les avant tout envoi.' },
  de: { check: 'Server prüfen', latest: 'Die Serverdaten sind aktuell.', updated: 'Die Serverdaten wurden geändert. Stellen Sie sie vor dem Hochladen wieder her.' },
  'es-419': { check: 'Revisar servidor', latest: 'Los datos del servidor están actualizados.', updated: 'Los datos del servidor cambiaron. Restáuralos antes de subir desde este equipo.' },
  'pt-BR': { check: 'Verificar servidor', latest: 'Os dados do servidor estão atualizados.', updated: 'Os dados do servidor mudaram. Restaure-os antes de enviar deste computador.' },
  it: { check: 'Controlla server', latest: 'I dati del server sono aggiornati.', updated: 'I dati del server sono cambiati. Ripristinali prima di caricare da questo computer.' },
  ru: { check: 'Проверить сервер', latest: 'Данные на сервере актуальны.', updated: 'Данные на сервере изменились. Восстановите их перед отправкой с этого компьютера.' },
} as const;
const C = syncCheckText[LANGUAGE];
const syncNowLabel = ({ zh: '立即同步', en: 'Sync now', 'zh-Hant': '立即同步', ja: '今すぐ同期', ko: '지금 동기화', fr: 'Synchroniser', de: 'Jetzt synchronisieren', 'es-419': 'Sincronizar ahora', 'pt-BR': 'Sincronizar agora', it: 'Sincronizza ora', ru: 'Синхронизировать' } as const)[LANGUAGE];
const syncResultText = {
  zh: { done: '同步完成。', offline: '服务器暂时无法连接，待同步内容已保留。', conflict: '检测到同步冲突，本机修改仍在队列中。', restart: '共享配置已更新，重启 Core 后生效。' },
  en: { done: 'Sync completed.', offline: 'Server unavailable; pending changes were kept.', conflict: 'A sync conflict was detected; the local change remains queued.', restart: 'Shared config changed and takes effect after Core restarts.' },
  'zh-Hant': { done: '同步完成。', offline: '伺服器暫時無法連線，待同步內容已保留。', conflict: '偵測到同步衝突，本機修改仍在佇列中。', restart: '共享設定已更新，重新啟動 Core 後生效。' },
  ja: { done: '同期が完了しました。', offline: 'サーバーに接続できません。保留中の変更は保存されています。', conflict: '同期の競合が発生しました。ローカルの変更はキューに残っています。', restart: '共有設定は Core の再起動後に反映されます。' },
  ko: { done: '동기화가 완료되었습니다.', offline: '서버에 연결할 수 없습니다. 대기 중인 변경 사항은 보존됩니다.', conflict: '동기화 충돌이 감지되었습니다. 로컬 변경 사항은 대기열에 남아 있습니다.', restart: '공유 설정은 Core를 다시 시작한 후 적용됩니다.' },
  fr: { done: 'Synchronisation terminée.', offline: 'Serveur indisponible ; les modifications en attente sont conservées.', conflict: 'Conflit détecté ; la modification locale reste dans la file.', restart: 'La configuration partagée sera appliquée au redémarrage de Core.' },
  de: { done: 'Synchronisierung abgeschlossen.', offline: 'Server nicht verfügbar; ausstehende Änderungen bleiben erhalten.', conflict: 'Konflikt erkannt; die lokale Änderung bleibt in der Warteschlange.', restart: 'Gemeinsame Einstellungen gelten nach dem Neustart von Core.' },
  'es-419': { done: 'Sincronización completa.', offline: 'Servidor no disponible; se conservaron los cambios pendientes.', conflict: 'Se detectó un conflicto; el cambio local sigue en la cola.', restart: 'La configuración compartida se aplica al reiniciar Core.' },
  'pt-BR': { done: 'Sincronização concluída.', offline: 'Servidor indisponível; as alterações pendentes foram preservadas.', conflict: 'Conflito detectado; a alteração local continua na fila.', restart: 'A configuração compartilhada será aplicada após reiniciar o Core.' },
  it: { done: 'Sincronizzazione completata.', offline: 'Server non disponibile; le modifiche in attesa sono state conservate.', conflict: 'Conflitto rilevato; la modifica locale resta in coda.', restart: 'La configurazione condivisa sarà applicata al riavvio di Core.' },
  ru: { done: 'Синхронизация завершена.', offline: 'Сервер недоступен; ожидающие изменения сохранены.', conflict: 'Обнаружен конфликт; локальное изменение осталось в очереди.', restart: 'Общие настройки применятся после перезапуска Core.' },
} as const;
const R = syncResultText[LANGUAGE];
const historyCopy = {
  zh: ['同步历史', '搜索对象路径', '类型', '状态', '方向', '搜索', '下一页', '快照内容', '预览', '显示原文', '显示原文会绕过自动脱敏，是否继续？', '下载文件', '暂无同步记录', '选择一条记录查看内容', '上传', '下载', '成功', '部分完成', '冲突', '失败', '已上传', '已应用', '跳过', '待处理', '未知', '文件', '目录', '开始时间', '结束时间'],
  en: ['Sync history', 'Search object path', 'Type', 'Status', 'Direction', 'Search', 'Next page', 'Snapshot contents', 'Preview', 'Reveal content', 'Automatic redaction may miss secrets in free text. Reveal this content?', 'Download file', 'No sync records', 'Select a record to view its content', 'Upload', 'Download', 'Success', 'Partial', 'Conflict', 'Failed', 'Uploaded', 'Applied', 'Skipped', 'Pending', 'Unknown', 'File', 'Folder', 'From', 'To'],
  'zh-Hant': ['同步歷史', '搜尋物件路徑', '類型', '狀態', '方向', '搜尋', '下一頁', '快照內容', '預覽', '顯示原文', '自動遮蔽可能無法辨識自由文字中的所有密鑰。要顯示原文嗎？', '下載檔案', '沒有同步記錄', '選擇一筆記錄查看內容', '上傳', '下載', '成功', '部分完成', '衝突', '失敗', '已上傳', '已套用', '已略過', '待處理', '未知', '檔案', '資料夾', '開始時間', '結束時間'],
  ja: ['同期履歴', 'オブジェクトのパスを検索', '種類', '状態', '方向', '検索', '次のページ', 'スナップショットの内容', 'プレビュー', '内容を表示', '自動マスクは自由文の秘密情報をすべて検出できない場合があります。表示しますか？', 'ファイルをダウンロード', '同期記録はありません', '内容を表示する記録を選択', 'アップロード', 'ダウンロード', '成功', '一部完了', '競合', '失敗', 'アップロード済み', '適用済み', 'スキップ', '保留中', '不明', 'ファイル', 'フォルダー', '開始', '終了'],
  ko: ['동기화 기록', '개체 경로 검색', '유형', '상태', '방향', '검색', '다음 페이지', '스냅샷 내용', '미리보기', '원문 표시', '자동 마스킹은 자유 텍스트의 모든 비밀을 찾지 못할 수 있습니다. 표시할까요?', '파일 다운로드', '동기화 기록이 없습니다', '내용을 볼 기록을 선택하세요', '업로드', '다운로드', '성공', '부분 완료', '충돌', '실패', '업로드됨', '적용됨', '건너뜀', '대기 중', '알 수 없음', '파일', '폴더', '시작', '종료'],
  fr: ['Historique de synchronisation', 'Rechercher un chemin', 'Type', 'État', 'Sens', 'Rechercher', 'Page suivante', 'Contenu de l’instantané', 'Aperçu', 'Afficher le contenu', 'Le masquage automatique peut manquer des secrets dans le texte libre. Afficher ce contenu ?', 'Télécharger le fichier', 'Aucun enregistrement', 'Sélectionnez un enregistrement pour voir son contenu', 'Envoi', 'Réception', 'Réussite', 'Partiel', 'Conflit', 'Échec', 'Envoyé', 'Appliqué', 'Ignoré', 'En attente', 'Inconnu', 'Fichier', 'Dossier', 'Depuis', 'Jusqu’à'],
  de: ['Synchronisierungsverlauf', 'Objektpfad suchen', 'Typ', 'Status', 'Richtung', 'Suchen', 'Nächste Seite', 'Snapshot-Inhalt', 'Vorschau', 'Inhalt anzeigen', 'Die automatische Maskierung erkennt möglicherweise nicht alle Geheimnisse in Freitext. Inhalt anzeigen?', 'Datei herunterladen', 'Keine Synchronisierungen', 'Eintrag für die Vorschau auswählen', 'Upload', 'Download', 'Erfolgreich', 'Teilweise', 'Konflikt', 'Fehlgeschlagen', 'Hochgeladen', 'Angewendet', 'Übersprungen', 'Ausstehend', 'Unbekannt', 'Datei', 'Ordner', 'Von', 'Bis'],
  'es-419': ['Historial de sincronización', 'Buscar ruta del objeto', 'Tipo', 'Estado', 'Dirección', 'Buscar', 'Página siguiente', 'Contenido de la instantánea', 'Vista previa', 'Mostrar contenido', 'El ocultamiento automático puede pasar por alto secretos en texto libre. ¿Mostrar este contenido?', 'Descargar archivo', 'Sin registros de sincronización', 'Selecciona un registro para ver su contenido', 'Subida', 'Descarga', 'Correcto', 'Parcial', 'Conflicto', 'Error', 'Subido', 'Aplicado', 'Omitido', 'Pendiente', 'Desconocido', 'Archivo', 'Carpeta', 'Desde', 'Hasta'],
  'pt-BR': ['Histórico de sincronização', 'Buscar caminho do objeto', 'Tipo', 'Status', 'Direção', 'Buscar', 'Próxima página', 'Conteúdo do snapshot', 'Prévia', 'Mostrar conteúdo', 'A ocultação automática pode não encontrar segredos em texto livre. Mostrar este conteúdo?', 'Baixar arquivo', 'Nenhum registro de sincronização', 'Selecione um registro para ver o conteúdo', 'Envio', 'Download', 'Sucesso', 'Parcial', 'Conflito', 'Falha', 'Enviado', 'Aplicado', 'Ignorado', 'Pendente', 'Desconhecido', 'Arquivo', 'Pasta', 'De', 'Até'],
  it: ['Cronologia sincronizzazioni', 'Cerca percorso oggetto', 'Tipo', 'Stato', 'Direzione', 'Cerca', 'Pagina successiva', 'Contenuto snapshot', 'Anteprima', 'Mostra contenuto', 'La mascheratura automatica potrebbe non rilevare segreti nel testo libero. Mostrare il contenuto?', 'Scarica file', 'Nessuna sincronizzazione', 'Seleziona un record per visualizzarne il contenuto', 'Caricamento', 'Download', 'Riuscito', 'Parziale', 'Conflitto', 'Non riuscito', 'Caricato', 'Applicato', 'Ignorato', 'In attesa', 'Sconosciuto', 'File', 'Cartella', 'Da', 'A'],
  ru: ['История синхронизации', 'Поиск пути объекта', 'Тип', 'Статус', 'Направление', 'Найти', 'Следующая страница', 'Содержимое снимка', 'Предпросмотр', 'Показать содержимое', 'Автоматическая маскировка может пропустить секреты в тексте. Показать содержимое?', 'Скачать файл', 'Записей синхронизации нет', 'Выберите запись для просмотра содержимого', 'Загрузка', 'Скачивание', 'Успешно', 'Частично', 'Конфликт', 'Ошибка', 'Загружено', 'Применено', 'Пропущено', 'Ожидает', 'Неизвестно', 'Файл', 'Папка', 'С', 'По'],
} as const;
const H = historyCopy[LANGUAGE];
const formatHistoryTime = (value: unknown): string => {
  if (typeof value !== 'string') return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} UTC+8`;
};
const historyTypes = {
  zh: ['Memory', '对话', '共享配置', '扩展数据', '设备配置', '快照'], en: ['Memory', 'Conversation', 'Shared config', 'Extension data', 'Device config', 'Snapshot'],
  'zh-Hant': ['Memory', '對話', '共享設定', '擴充資料', '裝置設定', '快照'], ja: ['Memory', '会話', '共有設定', '拡張データ', 'デバイス設定', 'スナップショット'],
  ko: ['Memory', '대화', '공유 설정', '확장 데이터', '기기 설정', '스냅샷'], fr: ['Memory', 'Conversation', 'Configuration partagée', 'Données d’extension', 'Configuration appareil', 'Instantané'],
  de: ['Memory', 'Unterhaltung', 'Gemeinsame Einstellungen', 'Erweiterungsdaten', 'Geräteeinstellungen', 'Snapshot'],
  'es-419': ['Memory', 'Conversación', 'Configuración compartida', 'Datos de extensión', 'Configuración del dispositivo', 'Instantánea'],
  'pt-BR': ['Memory', 'Conversa', 'Configuração compartilhada', 'Dados da extensão', 'Configuração do dispositivo', 'Snapshot'],
  it: ['Memory', 'Conversazione', 'Configurazione condivisa', 'Dati estensione', 'Configurazione dispositivo', 'Snapshot'],
  ru: ['Memory', 'Беседа', 'Общие настройки', 'Данные расширения', 'Настройки устройства', 'Снимок'],
} as const;
const historyTypeLabel = (type: string) => historyTypes[LANGUAGE][['memory', 'conversation', 'shared-config', 'extension-data', 'device-config', 'snapshot'].indexOf(type)] ?? type;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

async function mount({ root, signal }: PageContext): Promise<void> {
  root.classList.add('sync-page');
  const heading = root.ownerDocument.createElement('h1');
  heading.textContent = S.title;
  const status = root.ownerDocument.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = S.loading;
  const content = root.ownerDocument.createElement('div');
  content.className = 'sync-content';
  root.append(heading, status, content);
  const bridge = root.ownerDocument.defaultView?.coopanionSync;
  if (!bridge) { status.textContent = S.unsupported; return; }

  const field = (labelText: string, type: string, autocomplete: string) => {
    const label = root.ownerDocument.createElement('label');
    label.className = 'sync-field';
    const caption = root.ownerDocument.createElement('span');
    caption.textContent = labelText;
    const input = root.ownerDocument.createElement('input');
    input.type = type;
    input.setAttribute('autocomplete', autocomplete);
    input.required = true;
    label.append(caption, input);
    return { label, input };
  };
  const button = (caption: string, action: () => Promise<void>, danger = false) => {
    const el = root.ownerDocument.createElement('button');
    el.type = 'button';
    el.textContent = caption;
    el.className = danger ? 'sync-action sync-action-danger' : 'sync-action';
    el.addEventListener('click', () => { void action(); }, { signal });
    return el;
  };
  const addHistoryPanel = () => {
    const panel = root.ownerDocument.createElement('section');
    panel.className = 'sync-history';
    const title = root.ownerDocument.createElement('h2'); title.textContent = H[0];
    const filters = root.ownerDocument.createElement('div'); filters.className = 'sync-history-filters';
    const keyword = root.ownerDocument.createElement('input'); keyword.type = 'search'; keyword.placeholder = H[1]; keyword.setAttribute('aria-label', H[1]);
    const makeFilter = (label: string, values: Array<[string, string]>) => {
      const select = root.ownerDocument.createElement('select'); select.setAttribute('aria-label', label);
      for (const [value, caption] of values) { const option = root.ownerDocument.createElement('option'); option.value = value; option.textContent = caption; select.append(option); }
      return select;
    };
    const device = makeFilter(S.device, [['', '—']]);
    const type = makeFilter(H[2], [['', '—'], ['memory', historyTypeLabel('memory')], ['conversation', historyTypeLabel('conversation')],
      ['shared-config', historyTypeLabel('shared-config')], ['extension-data', historyTypeLabel('extension-data')],
      ['device-config', historyTypeLabel('device-config')], ['snapshot', H[7]]]);
    const result = makeFilter(H[3], [['', '—'], ['success', H[16]], ['partial', H[17]], ['conflict', H[18]], ['failed', H[19]]]);
    const direction = makeFilter(H[4], [['', '—'], ['upload', H[14]], ['download', H[15]]]);
    const from = root.ownerDocument.createElement('input'); from.type = 'datetime-local'; from.setAttribute('aria-label', `${H[27]} UTC+8`); from.title = `${H[27]} UTC+8`;
    const to = root.ownerDocument.createElement('input'); to.type = 'datetime-local'; to.setAttribute('aria-label', `${H[28]} UTC+8`); to.title = `${H[28]} UTC+8`;
    const search = root.ownerDocument.createElement('button'); search.type = 'button'; search.className = 'sync-action'; search.textContent = H[5];
    const results = root.ownerDocument.createElement('div'); results.className = 'sync-history-results'; results.setAttribute('aria-live', 'polite');
    const details = root.ownerDocument.createElement('div'); details.className = 'sync-history-details';
    let cursor: string | null = null;
    let events: Array<Record<string, any>> = [];
    let selected: Record<string, any> | null = null;
    const loadEntries = async (revision: string, after: string | null = null) => {
      if (!bridge.listSnapshotEntries) return;
      const page = await bridge.listSnapshotEntries(revision, { cursor: after, limit: 100 });
      const entries = root.ownerDocument.createElement('div'); entries.className = 'sync-history-entries';
      for (const entry of page.entries) {
        const depth = entry.path.split('/').length - 1;
        const row = root.ownerDocument.createElement(entry.kind === 'directory' ? 'div' : 'button');
        row.className = entry.kind === 'directory' ? 'sync-history-folder' : 'sync-history-entry';
        row.textContent = `${entry.path} · ${entry.kind === 'directory' ? H[26] : H[25]} · ${entry.bytes ?? 0} B`;
        (row as HTMLElement).style.paddingInlineStart = `${Math.min(depth, 12) * 12}px`;
        if (entry.kind === 'file') {
          (row as HTMLButtonElement).type = 'button';
          row.addEventListener('click', () => { selected = { kind: 'snapshot-entry', revision, path: entry.path }; void loadPreview(selected); }, { signal });
        }
        entries.append(row);
      }
      details.replaceChildren(entries);
      if (page.cursor) details.append(button(H[6], async () => loadEntries(revision, page.cursor)));
    };
    const loadPreview = async (reference: Record<string, unknown>, reveal = false) => {
      details.replaceChildren();
      if (!bridge.previewHistory) return;
      const output = root.ownerDocument.createElement('pre'); output.className = 'sync-history-preview';
      try {
        const preview = await bridge.previewHistory(reference, { reveal });
        output.textContent = typeof preview.content === 'string' ? preview.content : JSON.stringify(preview.content, null, 2);
        details.append(output);
        if (preview.redacted) details.append(button(H[9], async () => {
          if (root.ownerDocument.defaultView?.confirm(H[10])) await loadPreview(reference, true);
        }));
        if (reference.kind === 'snapshot-entry' && bridge.downloadHistory) details.append(button(H[11], async () => {
          const saved = await bridge.downloadHistory(reference);
          if (saved) status.textContent = saved.path;
        }));
      } catch (error) { output.textContent = `${S.failed}: ${errorText(error)}`; details.append(output); }
    };
    const renderEvents = () => {
      results.replaceChildren();
      if (!events.length) { const empty = root.ownerDocument.createElement('p'); empty.textContent = H[12]; results.append(empty); return; }
      for (const event of events) {
        const group = root.ownerDocument.createElement('article'); group.className = 'sync-history-event';
        const summary = root.ownerDocument.createElement('p');
        const statusLabel = event.status === 'success' ? H[16] : event.status === 'partial' ? H[17] : event.status === 'conflict' ? H[18] : H[19];
        const timestamp = event.finishedAt ?? event.startedAt;
        const time = root.ownerDocument.createElement('time'); time.dateTime = timestamp; time.className = 'sync-history-time'; time.textContent = formatHistoryTime(timestamp);
        const deviceName = root.ownerDocument.createElement('span'); deviceName.textContent = event.deviceName ?? '';
        const stateLabel = root.ownerDocument.createElement('span'); stateLabel.className = 'sync-history-state'; stateLabel.textContent = statusLabel;
        summary.className = 'sync-history-summary';
        summary.append(time, deviceName, stateLabel);
        group.append(summary);
        const counts = event.counts ?? {};
        const totals = root.ownerDocument.createElement('p');
        totals.textContent = `${H[20]}: ${counts.uploaded ?? 0} · ${H[21]}: ${counts.applied ?? 0} · ${H[18]}: ${counts.conflicts ?? 0} · ${H[22]}: ${counts.skipped ?? 0} · ${H[19]}: ${counts.failed ?? 0}`;
        group.append(totals);
        if (event.errorCode) {
          const reason = root.ownerDocument.createElement('code'); reason.textContent = event.errorCode; group.append(reason);
        }
        for (const [itemIndex, item] of (event.items ?? []).entries()) {
          const row = root.ownerDocument.createElement('button'); row.type = 'button'; row.className = 'sync-history-row';
          const itemStatus = item.status === 'uploaded' ? H[20] : item.status === 'applied' ? H[21] : item.status === 'conflict' ? H[18]
            : item.status === 'skipped' ? H[22] : item.status === 'pending' ? H[23] : item.status === 'unknown' ? H[24] : H[19];
          row.textContent = `${item.objectId} · ${historyTypeLabel(item.objectType)} · ${item.direction === 'upload' ? H[14] : H[15]} · ${itemStatus}`;
          row.addEventListener('click', () => {
            selected = item.objectType === 'snapshot'
              ? { kind: 'snapshot-entry', revision: item.objectId }
              : { kind: 'change', eventId: event.eventId, itemIndex };
            details.replaceChildren();
            if (item.objectType === 'snapshot') void loadEntries(item.objectId);
            else void loadPreview(selected);
          }, { signal });
          group.append(row);
        }
        results.append(group);
      }
      if (cursor) results.append(button(H[6], async () => loadHistory(false)));
    };
    const loadHistory = async (reset: boolean) => {
      if (!bridge.listHistory) return;
      if (reset) { cursor = null; events = []; details.replaceChildren(); selected = null; }
      const query: Record<string, unknown> = { limit: 100, cursor };
      if (device.value) query.deviceId = device.value;
      if (type.value) query.objectType = type.value;
      if (result.value) query.status = result.value;
      if (direction.value) query.direction = direction.value;
      if (from.value) query.from = new Date(`${from.value}+08:00`).toISOString();
      if (to.value) query.to = new Date(`${to.value}+08:00`).toISOString();
      if (keyword.value.trim()) query.keyword = keyword.value.trim();
      try {
        const page = await bridge.listHistory(query);
        if (reset) {
          const labels = new Map<string, string>();
          for (const event of page.events) labels.set(event.deviceId, event.deviceName ?? event.deviceId);
          device.replaceChildren();
          const any = root.ownerDocument.createElement('option'); any.value = ''; any.textContent = '—'; device.append(any);
          for (const [id, name] of labels) { const option = root.ownerDocument.createElement('option'); option.value = id; option.textContent = name; device.append(option); }
        }
        events = reset ? page.events : [...events, ...page.events];
        cursor = page.cursor;
        renderEvents();
      } catch (error) { results.textContent = `${S.failed}: ${errorText(error)}`; }
    };
    search.addEventListener('click', () => { void loadHistory(true); }, { signal });
    filters.append(keyword, device, type, result, direction, from, to, search);
    panel.append(title, filters, results, details);
    void loadHistory(true);
    return panel;
  };
  const render = (value: SyncStatus) => {
    content.replaceChildren();
    status.textContent = value.pending ? S.pendingConnection : value.connected ? S.connected : S.disconnected;
    if (value.pending) {
      const detail = root.ownerDocument.createElement('dl');
      for (const [name, current] of [[S.server, value.serverUrl ?? ''], [S.device, value.deviceName ?? '']] as Array<[string, string]>) {
        const term = root.ownerDocument.createElement('dt'); term.textContent = name;
        const description = root.ownerDocument.createElement('dd'); description.textContent = current;
        detail.append(term, description);
      }
      content.append(detail);
      content.append(button(S.retryVerification, async () => perform(async () => {
        await bridge.retryConnection();
        render(await bridge.status());
      }, S.connected)));
      content.append(button(S.cancelPending, async () => perform(async () => {
        await bridge.cancelPendingConnection();
        render(await bridge.status());
      }, S.disconnected), true));
      return;
    }
    if (!value.connected) {
      const server = field(S.server, 'url', 'url');
      server.input.placeholder = 'https://desk-share.axxdww.top';
      const token = field(P.code, 'text', 'one-time-code');
      const device = field(S.device, 'text', 'organization-title');
      device.input.value = root.ownerDocument.defaultView?.navigator.platform || 'Desktop';
      const form = root.ownerDocument.createElement('form');
      form.append(server.label, token.label, device.label);
      const connect = button(S.connect, async () => {
        if (!server.input.value.trim() || !token.input.value.trim() || !device.input.value.trim()) { status.textContent = P.invalid; return; }
        await perform(async () => render(await bridge.connect({ serverUrl: server.input.value.trim(), pairingCode: token.input.value, deviceName: device.input.value.trim() })), S.okConnect);
      });
      form.addEventListener('submit', (event) => { event.preventDefault(); connect.click(); }, { signal });
      form.append(connect);
      content.append(form);
      return;
    }
    const detail = root.ownerDocument.createElement('dl');
    const rows: Array<[string, string]> = [[S.server, value.serverUrl ?? ''], [S.device, value.deviceName ?? ''], [S.revision, value.baseRevision ?? '—'], [S.synced, formatHistoryTime(value.lastSyncedAt)]];
    for (const [name, current] of rows) {
      const term = root.ownerDocument.createElement('dt'); term.textContent = name;
      const description = root.ownerDocument.createElement('dd'); description.textContent = current;
      detail.append(term, description);
    }
    content.append(detail);
    const syncNow = button(syncNowLabel, async () => perform(async () => {
      const result = await bridge.syncNow();
      render(await bridge.status());
      status.textContent = result.needsRestore ? S.needsRestore : result.disconnected ? S.disconnected
        : result.offline ? R.offline : result.conflict || result.conflicts?.length ? R.conflict : result.pending ? H[23] : result.restartRequired ? R.restart : R.done;
    }, R.done));
    syncNow.disabled = value.needsRestore;
    content.append(syncNow);
    if (value.needsRestore) {
      const notice = root.ownerDocument.createElement('p'); notice.className = 'sync-notice'; notice.textContent = C.updated; content.append(notice);
      content.append(button(S.restore, async () => perform(async () => { await bridge.restore(); render(await bridge.status()); }, S.okRestore)));
    } else {
      content.append(button(C.check, async () => perform(async () => render(await bridge.checkRemote()), C.latest)));
      if (value.pendingUpload) { const pending = root.ownerDocument.createElement('p'); pending.className = 'sync-notice'; pending.textContent = S.pending; content.append(pending); }
      const actions = root.ownerDocument.createElement('div'); actions.className = 'sync-actions';
      actions.append(button(S.publish, async () => perform(async () => { await bridge.publish(); render(await bridge.status()); }, S.okPublish)));
      content.append(actions);
    }
    content.append(button(S.disconnect, async () => perform(async () => { await bridge.disconnect(); render(await bridge.status()); }, S.okDisconnect), true));
    content.append(addHistoryPanel());
    void renderExtensionData();
  };
  let extensionDataRender = 0;
  const renderExtensionData = async () => {
    const generation = ++extensionDataRender;
    content.querySelector('.sync-extension-data')?.remove();
    const section = root.ownerDocument.createElement('section'); section.className = 'sync-extension-data';
    const title = root.ownerDocument.createElement('h2'); title.textContent = D.title; section.append(title);
    try {
      const scopes = await bridge.extensionData();
      if (!scopes.length) { const empty = root.ownerDocument.createElement('p'); empty.textContent = D.empty; section.append(empty); }
      for (const scope of scopes) {
        const item = root.ownerDocument.createElement('article'); item.className = 'sync-extension-scope';
        const heading = root.ownerDocument.createElement('h3'); heading.textContent = `${scope.extensionName} · ${scope.state === 'approved' ? D.approved : scope.state === 'blocked' ? D.blocked : scope.state === 'unavailable' ? D.unavailable : D.candidate}`;
        const path = root.ownerDocument.createElement('p'); path.textContent = D.root(scope.rootKind, scope.relativeRoot);
        const counts = root.ownerDocument.createElement('p'); counts.textContent = `${scope.fileCount} ${D.files} · ${scope.bytes} ${D.bytes}${scope.unresolved ? ` · ${scope.unresolved} ${D.unresolved}` : ''}`;
        item.append(heading, path, counts);
        if (scope.state === 'candidate' && scope.scanComplete) item.append(button(D.approve, async () => perform(async () => {
          await bridge.approveExtensionData({ scopeId: scope.scopeId, scanDigest: scope.scanDigest });
          await bridge.syncNow();
          render(await bridge.status());
        }, D.approved)));
        section.append(item);
      }
    } catch (error) { const failed = root.ownerDocument.createElement('p'); failed.textContent = `${S.failed}: ${errorText(error)}`; section.append(failed); }
    if (content.isConnected && generation === extensionDataRender) content.append(section);
  };
  const perform = async (run: () => Promise<void>, success: string) => {
    status.textContent = S.loading;
    const controls = [...content.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button,input,select')]
      .map(control => ({ control, disabled: control.disabled }));
    for (const { control } of controls) control.disabled = true;
    try { await run(); if (!status.textContent || status.textContent === S.loading) status.textContent = success; }
    catch (error) {
      const stage = error && typeof error === 'object' && 'stage' in error ? error.stage : null;
      if (stage === 'device-verification') {
        try { const current = await bridge.status(); if (current.pending) render(current); } catch { /* show the verification failure */ }
      }
      const message = stage === 'pairing' ? S.pairingFailed
        : stage === 'device-verification' ? `${S.verificationFailed}: ${errorText(error)}`
          : stage === 'local-credential-storage' ? S.storageFailed : `${S.failed}: ${errorText(error)}`;
      status.textContent = message;
    } finally {
      for (const { control, disabled } of controls) if (control.isConnected) control.disabled = disabled;
    }
  };
  try { render(await bridge.status()); }
  catch (error) { if (!signal.aborted) status.textContent = `${S.failed}: ${errorText(error)}`; }
}

export const syncPage: Page = { route: 'sync', label: S.title, icon: 'globe', mount };
