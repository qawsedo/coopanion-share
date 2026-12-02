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
const formatDate = (value: string) => new Date(value).toLocaleString(LANGUAGE);
const formatBytes = (value: number) => new Intl.NumberFormat(LANGUAGE, { style: 'unit', unit: 'byte', unitDisplay: 'short', notation: 'compact' }).format(value);

async function mount({ root, signal }: PageContext): Promise<void> {
  root.classList.add('backup-page');
  const heading = root.ownerDocument.createElement('h1'); heading.textContent = S.title;
  const status = root.ownerDocument.createElement('p'); status.setAttribute('role', 'status'); status.textContent = S.loading;
  const settings = root.ownerDocument.createElement('form'); settings.className = 'backup-settings';
  const backups = root.ownerDocument.createElement('section');
  const jobs = root.ownerDocument.createElement('section');
  root.append(heading, status, settings, backups, jobs);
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
  const render = () => {
    status.textContent = current.settings.nextRunAt ? `${S.status}: ${formatDate(current.settings.nextRunAt)}` : S.status;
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
    for (const backup of current.backups) {
      const row = root.ownerDocument.createElement('tr');
      const info = root.ownerDocument.createElement('td'); info.textContent = `${formatDate(backup.createdAt)} · ${formatBytes(backup.bytes)} · ${backup.fileCount}`;
      const id = root.ownerDocument.createElement('td'); id.textContent = backup.backupId;
      const remote = root.ownerDocument.createElement('td'); remote.textContent = backup.remoteStatus === 'disabled' ? S.local : backup.remoteStatus;
      const actions = root.ownerDocument.createElement('td'); actions.className = 'sync-actions';
      actions.append(button(backup.verifiedAt ? S.verified : S.verify, async () => { await post(`/api/v1/admin/backups/${encodeURIComponent(backup.backupId)}/verify`, {}, { signal }); await refresh(); }));
      actions.append(button(S.remove, async () => { if (!root.ownerDocument.defaultView?.confirm(S.confirmDelete)) return; await del(`/api/v1/admin/backups/${encodeURIComponent(backup.backupId)}`, { signal }); await refresh(); }, true));
      row.append(info, id, remote, actions); table.append(row);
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
  };
  try { await refresh(); } catch (error) { showError(error); }
}

export const backupsPage: Page = { route: 'backups', label: S.title, icon: 'package', mount };
