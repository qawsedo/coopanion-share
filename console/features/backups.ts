// Owner: sync-server/server.mjs and sync-server/store.mjs.
import { del, get, post, put } from '../base/api.ts';
import { LANGUAGE } from '../base/language.ts';
import type { Page, PageContext } from '../base/page.ts';

interface Settings { enabled: boolean; timezone: string; hour: number; minute: number; retentionDays: number; nextRunAt: string | null }
interface Backup { backupId: string; createdAt: string; bytes: number; fileCount: number; verifiedAt: string | null; remoteStatus: string; remoteError: string | null }
interface Job { id: string; trigger: string; status: string; attempts: number; createdAt: string; nextAttemptAt: string | null; error: string | null }
interface Data { settings: Settings; backups: Backup[]; jobs: Job[] }

const text = {
  zh: { title: '备份与迁移', status: '状态', loading: '正在读取备份…', enabled: '启用每日备份', timezone: '时区', hour: '小时', minute: '分钟', retention: '保留天数', save: '保存设置', run: '立即备份', records: '备份记录', jobs: '任务记录', created: '创建时间', size: '大小', files: '文件数', remote: '远端状态', verify: '校验', remove: '删除', retry: '重试', verified: '已通过校验', failed: '操作失败', saved: '设置已保存', completed: '备份已完成', empty: '暂无备份', local: '本地', success: '成功', error: '失败', confirmDelete: '删除此备份？', badSettings: '请填写有效的时区、时间和 1 至 3650 天的保留期。' },
  en: { title: 'Backups and migration', status: 'Status', loading: 'Loading backups…', enabled: 'Enable daily backups', timezone: 'Time zone', hour: 'Hour', minute: 'Minute', retention: 'Retention days', save: 'Save settings', run: 'Back up now', records: 'Backups', jobs: 'Jobs', created: 'Created', size: 'Size', files: 'Files', remote: 'Remote status', verify: 'Verify', remove: 'Delete', retry: 'Retry', verified: 'Verified', failed: 'Operation failed', saved: 'Settings saved', completed: 'Backup completed', empty: 'No backups', local: 'Local', success: 'Succeeded', error: 'Failed', confirmDelete: 'Delete this backup?', badSettings: 'Enter a valid time zone, time and retention from 1 to 3650 days.' },
  'zh-Hant': { title: '備份與遷移', status: '狀態', loading: '正在讀取備份…', enabled: '啟用每日備份', timezone: '時區', hour: '小時', minute: '分鐘', retention: '保留天數', save: '儲存設定', run: '立即備份', records: '備份記錄', jobs: '工作記錄', created: '建立時間', size: '大小', files: '檔案數', remote: '遠端狀態', verify: '驗證', remove: '刪除', retry: '重試', verified: '驗證通過', failed: '操作失敗', saved: '設定已儲存', completed: '備份已完成', empty: '沒有備份', local: '本機', success: '成功', error: '失敗', confirmDelete: '刪除此備份？', badSettings: '請輸入有效時區、時間及 1 至 3650 天的保留期。' },
  ja: { title: 'バックアップと移行', status: '状態', loading: 'バックアップを読み込み中…', enabled: '毎日のバックアップを有効にする', timezone: 'タイムゾーン', hour: '時', minute: '分', retention: '保存日数', save: '設定を保存', run: '今すぐバックアップ', records: 'バックアップ', jobs: 'タスク', created: '作成日時', size: 'サイズ', files: 'ファイル数', remote: 'リモート状態', verify: '検証', remove: '削除', retry: '再試行', verified: '検証済み', failed: '操作に失敗しました', saved: '設定を保存しました', completed: 'バックアップが完了しました', empty: 'バックアップはありません', local: 'ローカル', success: '成功', error: '失敗', confirmDelete: 'このバックアップを削除しますか？', badSettings: '有効なタイムゾーン、時刻、1〜3650日の保存期間を入力してください。' },
  ko: { title: '백업 및 마이그레이션', status: '상태', loading: '백업을 불러오는 중…', enabled: '매일 백업 사용', timezone: '시간대', hour: '시', minute: '분', retention: '보관 일수', save: '설정 저장', run: '지금 백업', records: '백업 기록', jobs: '작업 기록', created: '생성 시각', size: '크기', files: '파일 수', remote: '원격 상태', verify: '검증', remove: '삭제', retry: '재시도', verified: '검증 완료', failed: '작업 실패', saved: '설정을 저장했습니다', completed: '백업이 완료되었습니다', empty: '백업이 없습니다', local: '로컬', success: '성공', error: '실패', confirmDelete: '이 백업을 삭제할까요?', badSettings: '유효한 시간대, 시간 및 1~3650일 보관 기간을 입력하세요.' },
  fr: { title: 'Sauvegardes et migration', status: 'État', loading: 'Chargement des sauvegardes…', enabled: 'Activer les sauvegardes quotidiennes', timezone: 'Fuseau horaire', hour: 'Heure', minute: 'Minute', retention: 'Jours de conservation', save: 'Enregistrer', run: 'Sauvegarder maintenant', records: 'Sauvegardes', jobs: 'Tâches', created: 'Création', size: 'Taille', files: 'Fichiers', remote: 'État distant', verify: 'Vérifier', remove: 'Supprimer', retry: 'Réessayer', verified: 'Vérifiée', failed: 'Échec de l’opération', saved: 'Paramètres enregistrés', completed: 'Sauvegarde terminée', empty: 'Aucune sauvegarde', local: 'Locale', success: 'Réussi', error: 'Échec', confirmDelete: 'Supprimer cette sauvegarde ?', badSettings: 'Saisissez un fuseau, une heure et une durée de 1 à 3650 jours valides.' },
  de: { title: 'Backups und Migration', status: 'Status', loading: 'Backups werden geladen…', enabled: 'Tägliche Backups aktivieren', timezone: 'Zeitzone', hour: 'Stunde', minute: 'Minute', retention: 'Aufbewahrungstage', save: 'Einstellungen speichern', run: 'Jetzt sichern', records: 'Backups', jobs: 'Aufgaben', created: 'Erstellt', size: 'Größe', files: 'Dateien', remote: 'Remote-Status', verify: 'Prüfen', remove: 'Löschen', retry: 'Erneut versuchen', verified: 'Geprüft', failed: 'Vorgang fehlgeschlagen', saved: 'Einstellungen gespeichert', completed: 'Backup abgeschlossen', empty: 'Keine Backups', local: 'Lokal', success: 'Erfolgreich', error: 'Fehler', confirmDelete: 'Dieses Backup löschen?', badSettings: 'Gültige Zeitzone, Uhrzeit und 1 bis 3650 Aufbewahrungstage eingeben.' },
  'es-419': { title: 'Copias de seguridad y migración', status: 'Estado', loading: 'Cargando copias…', enabled: 'Activar copias diarias', timezone: 'Zona horaria', hour: 'Hora', minute: 'Minuto', retention: 'Días de retención', save: 'Guardar ajustes', run: 'Crear copia ahora', records: 'Copias', jobs: 'Tareas', created: 'Creada', size: 'Tamaño', files: 'Archivos', remote: 'Estado remoto', verify: 'Verificar', remove: 'Eliminar', retry: 'Reintentar', verified: 'Verificada', failed: 'Falló la operación', saved: 'Ajustes guardados', completed: 'Copia completada', empty: 'No hay copias', local: 'Local', success: 'Correcto', error: 'Error', confirmDelete: '¿Eliminar esta copia?', badSettings: 'Escribe una zona horaria, hora y retención válidas de 1 a 3650 días.' },
  'pt-BR': { title: 'Backups e migração', status: 'Status', loading: 'Carregando backups…', enabled: 'Ativar backups diários', timezone: 'Fuso horário', hour: 'Hora', minute: 'Minuto', retention: 'Dias de retenção', save: 'Salvar configurações', run: 'Fazer backup agora', records: 'Backups', jobs: 'Tarefas', created: 'Criado', size: 'Tamanho', files: 'Arquivos', remote: 'Status remoto', verify: 'Verificar', remove: 'Excluir', retry: 'Tentar novamente', verified: 'Verificado', failed: 'Falha na operação', saved: 'Configurações salvas', completed: 'Backup concluído', empty: 'Nenhum backup', local: 'Local', success: 'Concluído', error: 'Falha', confirmDelete: 'Excluir este backup?', badSettings: 'Informe fuso horário, hora e retenção válidos entre 1 e 3650 dias.' },
  it: { title: 'Backup e migrazione', status: 'Stato', loading: 'Caricamento dei backup…', enabled: 'Attiva i backup giornalieri', timezone: 'Fuso orario', hour: 'Ora', minute: 'Minuto', retention: 'Giorni di conservazione', save: 'Salva impostazioni', run: 'Esegui backup', records: 'Backup', jobs: 'Attività', created: 'Creato', size: 'Dimensione', files: 'File', remote: 'Stato remoto', verify: 'Verifica', remove: 'Elimina', retry: 'Riprova', verified: 'Verificato', failed: 'Operazione non riuscita', saved: 'Impostazioni salvate', completed: 'Backup completato', empty: 'Nessun backup', local: 'Locale', success: 'Completato', error: 'Errore', confirmDelete: 'Eliminare questo backup?', badSettings: 'Inserisci fuso orario, ora e conservazione validi da 1 a 3650 giorni.' },
  ru: { title: 'Резервные копии и перенос', status: 'Состояние', loading: 'Загрузка резервных копий…', enabled: 'Включить ежедневное резервирование', timezone: 'Часовой пояс', hour: 'Час', minute: 'Минута', retention: 'Дней хранения', save: 'Сохранить настройки', run: 'Создать копию', records: 'Резервные копии', jobs: 'Задания', created: 'Создано', size: 'Размер', files: 'Файлы', remote: 'Удалённое состояние', verify: 'Проверить', remove: 'Удалить', retry: 'Повторить', verified: 'Проверено', failed: 'Ошибка операции', saved: 'Настройки сохранены', completed: 'Резервная копия создана', empty: 'Нет резервных копий', local: 'Локально', success: 'Успешно', error: 'Ошибка', confirmDelete: 'Удалить эту копию?', badSettings: 'Укажите часовой пояс, время и срок хранения от 1 до 3650 дней.' },
} as const;
const S = text[LANGUAGE];
const migrationText = {
  zh: { localOnly: '仅本地', uploaded: '已上传', uploadFailed: '远端上传失败', uploadPending: '等待上传', migration: '迁移到另一台服务器', migrationIntro: '迁移服务器数据需要在目标主机恢复备份，并在验证后切换域名。', stepOne: '创建并校验最新备份', stepTwo: '准备目标主机和兼容版本，复制环境配置及备份文件', stepThree: '停止两端服务，在目标端恢复数据并验证健康状态后切换流量', keyTitle: '单独保管加密密钥', keyBody: '目标服务器必须使用相同的 SYNC_ENCRYPTION_KEY；密钥不在备份归档中，丢失后无法解密备份。', webLimit: '此页面管理服务器备份；归档复制和目标服务器恢复需按运维步骤执行。' },
  en: { localOnly: 'Local only', uploaded: 'Uploaded', uploadFailed: 'Remote upload failed', uploadPending: 'Upload pending', migration: 'Move to another server', migrationIntro: 'Move server data by restoring a backup on the destination host, then switch the domain after verification.', stepOne: 'Create and verify a current backup', stepTwo: 'Prepare a compatible destination and copy its environment configuration and backup files', stepThree: 'Stop both services, restore on the destination, verify health, then switch traffic', keyTitle: 'Keep the encryption key separately', keyBody: 'The destination must use the same SYNC_ENCRYPTION_KEY. The key is outside the archive; losing it prevents backup decryption.', webLimit: 'This page manages server backups. Archive transfer and destination restore follow the operations steps.' },
  'zh-Hant': { localOnly: '僅本機', uploaded: '已上傳', uploadFailed: '遠端上傳失敗', uploadPending: '等待上傳', migration: '遷移到另一台伺服器', migrationIntro: '在目標主機還原備份，驗證後再切換網域。', stepOne: '建立並驗證最新備份', stepTwo: '準備相容的目標主機，複製環境設定和備份檔案', stepThree: '停止兩端服務，在目標端還原並確認健康狀態後切換流量', keyTitle: '另外保管加密金鑰', keyBody: '目標伺服器必須使用相同的 SYNC_ENCRYPTION_KEY；金鑰不在備份中，遺失後無法解密。', webLimit: '此頁管理伺服器備份；複製封存檔和目標端還原需依維運步驟執行。' },
  ja: { localOnly: 'ローカルのみ', uploaded: 'アップロード済み', uploadFailed: 'リモートへのアップロードに失敗', uploadPending: 'アップロード待ち', migration: '別のサーバーへ移行', migrationIntro: '移行先でバックアップを復元し、検証後にドメインを切り替えます。', stepOne: '最新のバックアップを作成して検証', stepTwo: '互換性のある移行先を準備し、環境設定とバックアップをコピー', stepThree: '両方のサービスを停止し、移行先で復元と稼働確認を行ってから通信を切り替え', keyTitle: '暗号化キーを別に保管', keyBody: '移行先では同じ SYNC_ENCRYPTION_KEY が必要です。キーはバックアップに含まれず、失うと復号できません。', webLimit: 'このページではサーバーのバックアップを管理します。ファイル転送と移行先での復元は運用手順に従ってください。' },
  ko: { localOnly: '로컬만', uploaded: '업로드됨', uploadFailed: '원격 업로드 실패', uploadPending: '업로드 대기 중', migration: '다른 서버로 이전', migrationIntro: '대상 호스트에서 백업을 복원하고 검증한 뒤 도메인을 전환합니다.', stepOne: '최신 백업을 만들고 검증', stepTwo: '호환되는 대상 호스트를 준비하고 환경 설정과 백업 파일 복사', stepThree: '양쪽 서비스를 중지하고 대상에서 복원 및 상태 확인 후 트래픽 전환', keyTitle: '암호화 키 별도 보관', keyBody: '대상 서버는 동일한 SYNC_ENCRYPTION_KEY를 사용해야 합니다. 키는 백업에 포함되지 않으며 잃으면 복호화할 수 없습니다.', webLimit: '이 페이지는 서버 백업을 관리합니다. 아카이브 복사와 대상 서버 복원은 운영 절차를 따르세요.' },
  fr: { localOnly: 'Locale uniquement', uploaded: 'Envoyée', uploadFailed: 'Échec de l’envoi distant', uploadPending: 'Envoi en attente', migration: 'Migrer vers un autre serveur', migrationIntro: 'Restaurez la sauvegarde sur le serveur cible, vérifiez son état, puis changez le domaine.', stepOne: 'Créer et vérifier une sauvegarde récente', stepTwo: 'Préparer un serveur compatible et copier sa configuration et les fichiers de sauvegarde', stepThree: 'Arrêter les deux services, restaurer sur la cible, vérifier son état puis rediriger le trafic', keyTitle: 'Conserver la clé séparément', keyBody: 'La cible doit utiliser le même SYNC_ENCRYPTION_KEY. La clé ne figure pas dans l’archive ; sa perte empêche le déchiffrement.', webLimit: 'Cette page gère les sauvegardes serveur. Le transfert et la restauration sur la cible suivent les étapes d’exploitation.' },
  de: { localOnly: 'Nur lokal', uploaded: 'Hochgeladen', uploadFailed: 'Remote-Upload fehlgeschlagen', uploadPending: 'Upload ausstehend', migration: 'Auf einen anderen Server umziehen', migrationIntro: 'Stelle ein Backup auf dem Zielhost wieder her und wechsle die Domain nach erfolgreicher Prüfung.', stepOne: 'Aktuelles Backup erstellen und prüfen', stepTwo: 'Kompatiblen Zielhost vorbereiten und Konfiguration sowie Backup-Dateien kopieren', stepThree: 'Beide Dienste stoppen, auf dem Ziel wiederherstellen und prüfen, dann den Datenverkehr umstellen', keyTitle: 'Verschlüsselungsschlüssel separat sichern', keyBody: 'Der Zielserver benötigt denselben SYNC_ENCRYPTION_KEY. Der Schlüssel liegt nicht im Backup; ohne ihn ist keine Entschlüsselung möglich.', webLimit: 'Diese Seite verwaltet Server-Backups. Kopieren und Wiederherstellen erfolgen nach den Betriebsschritten.' },
  'es-419': { localOnly: 'Solo local', uploaded: 'Subida', uploadFailed: 'Falló la carga remota', uploadPending: 'Carga pendiente', migration: 'Migrar a otro servidor', migrationIntro: 'Restaura una copia en el servidor de destino y cambia el dominio después de verificarlo.', stepOne: 'Crear y verificar una copia reciente', stepTwo: 'Preparar un destino compatible y copiar la configuración y los archivos de respaldo', stepThree: 'Detener ambos servicios, restaurar en el destino, verificar su estado y cambiar el tráfico', keyTitle: 'Guardar la clave por separado', keyBody: 'El destino debe usar el mismo SYNC_ENCRYPTION_KEY. La clave no está en el archivo; si se pierde, no se puede descifrar.', webLimit: 'Esta página administra copias del servidor. La transferencia y restauración se hacen siguiendo los pasos operativos.' },
  'pt-BR': { localOnly: 'Somente local', uploaded: 'Enviado', uploadFailed: 'Falha no envio remoto', uploadPending: 'Envio pendente', migration: 'Migrar para outro servidor', migrationIntro: 'Restaure um backup no servidor de destino e altere o domínio após validar o serviço.', stepOne: 'Criar e verificar um backup recente', stepTwo: 'Preparar um destino compatível e copiar a configuração e os arquivos de backup', stepThree: 'Parar os dois serviços, restaurar no destino, validar a saúde e então redirecionar o tráfego', keyTitle: 'Guardar a chave separadamente', keyBody: 'O destino precisa usar o mesmo SYNC_ENCRYPTION_KEY. A chave não está no arquivo; sem ela não é possível descriptografar.', webLimit: 'Esta página gerencia backups do servidor. A cópia e restauração no destino seguem as etapas operacionais.' },
  it: { localOnly: 'Solo locale', uploaded: 'Caricato', uploadFailed: 'Caricamento remoto non riuscito', uploadPending: 'Caricamento in attesa', migration: 'Migrare a un altro server', migrationIntro: 'Ripristina un backup sul server di destinazione e cambia dominio dopo la verifica.', stepOne: 'Crea e verifica un backup recente', stepTwo: 'Prepara una destinazione compatibile e copia configurazione e file di backup', stepThree: 'Arresta entrambi i servizi, ripristina sulla destinazione, verifica e poi sposta il traffico', keyTitle: 'Conserva la chiave separatamente', keyBody: 'La destinazione deve usare lo stesso SYNC_ENCRYPTION_KEY. La chiave non è nell’archivio; se persa, il backup non è decifrabile.', webLimit: 'Questa pagina gestisce i backup del server. Trasferimento e ripristino seguono i passaggi operativi.' },
  ru: { localOnly: 'Только локально', uploaded: 'Загружено', uploadFailed: 'Ошибка удаленной загрузки', uploadPending: 'Ожидает загрузки', migration: 'Перенос на другой сервер', migrationIntro: 'Восстановите резервную копию на целевом сервере и переключите домен после проверки.', stepOne: 'Создайте и проверьте актуальную резервную копию', stepTwo: 'Подготовьте совместимый сервер и скопируйте конфигурацию и файлы копии', stepThree: 'Остановите оба сервиса, восстановите данные на целевом сервере, проверьте его и переключите трафик', keyTitle: 'Храните ключ отдельно', keyBody: 'Целевому серверу нужен тот же SYNC_ENCRYPTION_KEY. Ключа нет в архиве; без него копию нельзя расшифровать.', webLimit: 'Эта страница управляет резервными копиями сервера. Передача и восстановление выполняются по эксплуатационным шагам.' },
} as const;
const M = migrationText[LANGUAGE];
const formatDate = (value: string) => new Date(value).toLocaleString(LANGUAGE);
const formatBytes = (value: number) => new Intl.NumberFormat(LANGUAGE, { style: 'unit', unit: 'byte', unitDisplay: 'short', notation: 'compact' }).format(value);

async function mount({ root, signal }: PageContext): Promise<void> {
  root.classList.add('backup-page');
  const heading = root.ownerDocument.createElement('h1'); heading.textContent = S.title;
  const status = root.ownerDocument.createElement('p'); status.setAttribute('role', 'status'); status.textContent = S.loading;
  const summary = root.ownerDocument.createElement('section'); summary.className = 'backup-summary';
  const settings = root.ownerDocument.createElement('form'); settings.className = 'backup-settings';
  const backups = root.ownerDocument.createElement('section');
  const jobs = root.ownerDocument.createElement('section');
  const migration = root.ownerDocument.createElement('section'); migration.className = 'backup-migration';
  root.append(heading, status, summary, settings, backups, jobs, migration);
  let current: Data;

  const field = (name: string, value: string, type: string, min?: number, max?: number) => {
    const label = root.ownerDocument.createElement('label'); label.className = 'backup-field';
    const caption = root.ownerDocument.createElement('span'); caption.textContent = name;
    const input = root.ownerDocument.createElement('input'); input.type = type; input.value = value;
    if (min !== undefined) input.min = String(min);
    if (max !== undefined) input.max = String(max);
    label.append(caption, input); return { label, input };
  };
  const button = (label: string, action: () => Promise<void>, danger = false) => {
    const element = root.ownerDocument.createElement('button'); element.type = 'button'; element.textContent = label;
    element.className = danger ? 'sync-action sync-action-danger' : 'sync-action';
    element.addEventListener('click', () => { void action().catch(showError); }, { signal }); return element;
  };
  const sectionTitle = (parent: HTMLElement, title: string) => { const h2 = root.ownerDocument.createElement('h2'); h2.textContent = title; parent.append(h2); };
  const showError = (error: unknown) => { status.textContent = `${S.failed}: ${error instanceof Error ? error.message : String(error)}`; };
  const refresh = async () => { current = await get<Data>('/api/v1/admin/backups', { signal }); render(); };
  const labeled = (label: string, value: string) => {
    const card = root.ownerDocument.createElement('div'); card.className = 'backup-summary-card';
    const caption = root.ownerDocument.createElement('span'); caption.textContent = label;
    const detail = root.ownerDocument.createElement('strong'); detail.textContent = value;
    card.append(caption, detail); return card;
  };
  const render = () => {
    status.textContent = current.settings.nextRunAt ? `${S.status}: ${formatDate(current.settings.nextRunAt)}` : S.status;
    summary.replaceChildren();
    const latest = current.backups.at(-1);
    summary.append(
      labeled(S.records, latest ? formatDate(latest.createdAt) : S.empty),
      labeled(S.size, latest ? formatBytes(latest.bytes) : '—'),
      labeled(S.status, current.settings.nextRunAt ? formatDate(current.settings.nextRunAt) : '—'),
    );
    settings.replaceChildren();
    const enabledLabel = root.ownerDocument.createElement('label'); enabledLabel.className = 'backup-toggle';
    const enabled = root.ownerDocument.createElement('input'); enabled.type = 'checkbox'; enabled.checked = current.settings.enabled;
    const enabledText = root.ownerDocument.createElement('span'); enabledText.textContent = S.enabled; enabledLabel.append(enabled, enabledText);
    const timezone = field(S.timezone, current.settings.timezone, 'text');
    const hour = field(S.hour, String(current.settings.hour).padStart(2, '0'), 'number', 0, 23);
    const minute = field(S.minute, String(current.settings.minute).padStart(2, '0'), 'number', 0, 59);
    const retention = field(S.retention, String(current.settings.retentionDays), 'number', 1, 3650);
    const save = button(S.save, async () => {
      const value = { enabled: enabled.checked, timezone: timezone.input.value.trim(), hour: Number(hour.input.value), minute: Number(minute.input.value), retentionDays: Number(retention.input.value) };
      try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(); } catch { throw new Error(S.badSettings); }
      if (![value.hour, value.minute, value.retentionDays].every(Number.isInteger) || value.hour < 0 || value.hour > 23 || value.minute < 0 || value.minute > 59 || value.retentionDays < 1 || value.retentionDays > 3650) throw new Error(S.badSettings);
      await put('/api/v1/admin/backups/settings', value, { signal }); await refresh(); status.textContent = S.saved;
    });
    settings.append(enabledLabel, timezone.label, hour.label, minute.label, retention.label, save);
    settings.addEventListener('submit', event => event.preventDefault(), { signal });
    settings.append(button(S.run, async () => { await post('/api/v1/admin/backups/run', {}, { signal }); await refresh(); status.textContent = S.completed; }));

    backups.replaceChildren(); sectionTitle(backups, S.records);
    if (!current.backups.length) { const empty = root.ownerDocument.createElement('p'); empty.textContent = S.empty; backups.append(empty); }
    const table = root.ownerDocument.createElement('table'); table.className = 'backup-table';
    const thead = root.ownerDocument.createElement('thead');
    const header = root.ownerDocument.createElement('tr');
    for (const label of [S.created, S.records, S.size, S.remote, S.verify, '']) { const cell = root.ownerDocument.createElement('th'); cell.textContent = label; header.append(cell); }
    thead.append(header); table.append(thead);
    for (const backup of current.backups) {
      const row = root.ownerDocument.createElement('tr');
      const created = root.ownerDocument.createElement('td'); created.textContent = formatDate(backup.createdAt);
      const id = root.ownerDocument.createElement('td'); id.textContent = backup.backupId;
      const size = root.ownerDocument.createElement('td'); size.textContent = `${formatBytes(backup.bytes)} · ${backup.fileCount} ${S.files}`;
      const remote = root.ownerDocument.createElement('td');
      remote.textContent = backup.remoteStatus === 'disabled' ? M.localOnly : backup.remoteStatus === 'succeeded' ? M.uploaded : backup.remoteStatus === 'failed' ? M.uploadFailed : M.uploadPending;
      remote.className = `backup-remote backup-remote-${backup.remoteStatus}`;
      if (backup.remoteError) remote.title = backup.remoteError;
      const verification = root.ownerDocument.createElement('td'); verification.textContent = backup.verifiedAt ? S.verified : S.verify;
      verification.className = backup.verifiedAt ? 'backup-verified' : '';
      const actions = root.ownerDocument.createElement('td'); actions.className = 'sync-actions';
      actions.append(button(backup.verifiedAt ? S.verified : S.verify, async () => { await post(`/api/v1/admin/backups/${encodeURIComponent(backup.backupId)}/verify`, {}, { signal }); await refresh(); }));
      actions.append(button(S.remove, async () => { if (!root.ownerDocument.defaultView?.confirm(S.confirmDelete)) return; await del(`/api/v1/admin/backups/${encodeURIComponent(backup.backupId)}`, { signal }); await refresh(); }, true));
      row.append(created, id, size, remote, verification, actions); table.append(row);
    }
    backups.append(table);
    jobs.replaceChildren(); sectionTitle(jobs, S.jobs);
    const taskList = root.ownerDocument.createElement('ul'); taskList.className = 'backup-jobs';
    for (const job of current.jobs) {
      const item = root.ownerDocument.createElement('li');
      const detail = root.ownerDocument.createElement('span'); detail.textContent = `${formatDate(job.createdAt)} · ${job.status}${job.error ? ` · ${job.error}` : ''}`;
      item.append(detail);
      if (job.status === 'failed') item.append(button(S.retry, async () => { await post(`/api/v1/admin/backups/jobs/${encodeURIComponent(job.id)}/retry`, {}, { signal }); await refresh(); }));
      taskList.append(item);
    }
    jobs.append(taskList);

    migration.replaceChildren(); sectionTitle(migration, M.migration);
    const intro = root.ownerDocument.createElement('p'); intro.className = 'backup-migration-intro'; intro.textContent = M.migrationIntro;
    const steps = root.ownerDocument.createElement('ol'); steps.className = 'backup-migration-steps';
    for (const value of [M.stepOne, M.stepTwo, M.stepThree]) { const item = root.ownerDocument.createElement('li'); item.textContent = value; steps.append(item); }
    const keyNotice = root.ownerDocument.createElement('p'); keyNotice.className = 'backup-key-notice';
    const keyTitle = root.ownerDocument.createElement('strong'); keyTitle.textContent = M.keyTitle;
    const keyBody = root.ownerDocument.createElement('span'); keyBody.textContent = M.keyBody;
    keyNotice.append(keyTitle, keyBody);
    const limit = root.ownerDocument.createElement('p'); limit.className = 'backup-migration-limit'; limit.textContent = M.webLimit;
    migration.append(intro, steps, keyNotice, limit);
  };
  try { await refresh(); } catch (error) { showError(error); }
}

export const backupsPage: Page = { route: 'backups', label: S.title, icon: 'package', mount };
