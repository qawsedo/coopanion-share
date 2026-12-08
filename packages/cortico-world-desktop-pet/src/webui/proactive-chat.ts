import type { WebUiPanel } from 'cortico/web/shared/client-panel.ts';
import type { DesktopPetConfigSection } from '../config.ts';
import type { ProactiveChatState } from '../proactive-chat.ts';
import { petText } from '../i18n/index.ts';
import { actionProblem, listProblem } from '../../../../shared/ui/problem.ts';

type State = ProactiveChatState & { inFlight: boolean; config: DesktopPetConfigSection['proactiveChat'] };

export const proactiveChatPanel: WebUiPanel = {
  mount(ctx) {
    const { root, ui, signal } = ctx;
    const doc = root.ownerDocument;
    const t = petText(ctx.language).config.proactiveChat;
    const problem = actionProblem(ui, doc, signal, ctx.language);
    const card = ui.sheet({ title: t.title, desc: t.description });
    root.append(card.el);
    const form = ui.h('form', 'pet-proactive-form');
    const enabled = ui.checkbox(t.enabled);
    const min = ui.input();
    const max = ui.input();
    for (const input of [min, max]) { input.type = 'number'; input.min = '30'; input.max = '1440'; input.step = '1'; input.required = true; }
    const cap = ui.input();
    cap.type = 'number'; cap.min = '0'; cap.max = '20'; cap.step = '1'; cap.required = true;
    const prompt = ui.h('textarea', 'input pet-proactive-prompt');
    prompt.rows = 6;
    const field = (name: string, input: HTMLElement, hint?: string) => {
      const label = ui.h('label', 'pet-proactive-field');
      label.append(ui.h('span', null, name), input);
      if (hint) label.append(ui.h('small', 'dim', hint));
      return label;
    };
    const fields = ui.h('div', 'pet-proactive-fields');
    fields.append(field(`${t.minInterval} (${t.minuteSuffix})`, min), field(`${t.maxInterval} (${t.minuteSuffix})`, max), field(t.maxUnanswered, cap, t.maxUnansweredDescription));
    const save = ui.button(t.save, { variant: 'primary', size: 'sm' });
    save.type = 'submit';
    form.append(enabled.el, ui.h('small', 'dim', t.enabledDescription), fields, field(t.prompt, prompt, t.promptDescription), save);
    const state = ui.h('p');
    state.setAttribute('role', 'status');
    const next = ui.h('p');
    const unanswered = ui.h('p');
    const result = ui.h('p', 'dim');
    const actions = ui.h('div', 'pet-proactive-actions');
    const now = ui.button(t.triggerNow, { variant: 'primary', size: 'sm' });
    const pause = ui.button(t.pause, { size: 'sm' });
    const resume = ui.button(t.resume, { size: 'sm' });
    actions.append(now, pause, resume);
    const failure = ui.h('div');
    card.body.append(failure, state, next, unanswered, result, actions, form);
    let current: State | null = null;
    let dirty = false;
    let busy = false;
    const tick = () => {
      const at = current?.nextTriggerAtMs;
      next.textContent = `${t.nextTrigger}: ${at ? `${new Date(at).toLocaleString(doc.documentElement.lang || undefined)} · ${Math.max(0, Math.ceil((at - Date.now()) / 60_000))} ${t.minuteSuffix}` : '—'}`;
    };
    const render = (value: State) => {
      current = value;
      failure.replaceChildren();
      const phases = { disabled: t.phaseDisabled, waiting: t.phaseWaiting, triggering: t.phaseTriggering, paused: t.phasePaused, limit: t.phaseLimit };
      state.textContent = phases[value.phase];
      unanswered.textContent = `${t.unanswered}: ${value.unansweredCount}`;
      result.textContent = value.lastResult === 'sent' ? t.lastSent : value.lastResult === 'failed' ? t.lastFailed : value.lastResult === 'queued' ? t.lastQueued : value.lastResult === 'no-opening' ? t.lastNoOpening : '';
      now.disabled = busy || value.inFlight || !value.enabled || value.paused || value.phase === 'triggering' || value.phase === 'limit';
      pause.disabled = busy || !value.enabled || value.paused;
      resume.disabled = busy || !value.enabled || !value.paused;
      if (!dirty) {
        enabled.setChecked(value.config.enabled);
        min.value = String(value.config.minIntervalMinutes);
        max.value = String(value.config.maxIntervalMinutes);
        cap.value = String(value.config.maxUnanswered);
        prompt.value = value.config.prompt;
      }
      tick();
    };
    form.addEventListener('input', () => { dirty = true; }, { signal });
    const call = async (method: string, anchor: HTMLElement) => {
      busy = true;
      if (current) render(current);
      try { const value = await ctx.invoke<State>(method); if (!signal.aborted) render(value); }
      catch (err) { if (!signal.aborted) problem(anchor, String(err)); }
      finally { busy = false; if (current && !signal.aborted) render(current); }
    };
    now.addEventListener('click', () => void call('triggerNow', now), { signal });
    pause.addEventListener('click', () => void call('pause', pause), { signal });
    resume.addEventListener('click', () => void call('resume', resume), { signal });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      max.min = min.value;
      if (!form.reportValidity()) return;
      save.disabled = true;
      const key = 'worlds.desktop-pet.proactiveChat';
      void ctx.setConfig('world:desktop-pet:proactive-chat', {
        [`${key}.enabled`]: enabled.checked,
        [`${key}.minIntervalMinutes`]: Number(min.value), [`${key}.maxIntervalMinutes`]: Number(max.value),
        [`${key}.maxUnanswered`]: Number(cap.value), [`${key}.prompt`]: prompt.value,
      }).then(async () => { dirty = false; const value = await ctx.invoke<State>('state'); if (!signal.aborted) render(value); })
        .catch((err) => { if (!signal.aborted) problem(save, String(err)); })
        .finally(() => { save.disabled = false; });
    }, { signal });
    ctx.stream({ message: (text) => { if (!signal.aborted) render(JSON.parse(text) as State); } });
    void ctx.invoke<State>('state').then((value) => { if (!signal.aborted) render(value); })
      .catch((err) => { if (!signal.aborted) failure.replaceChildren(listProblem(doc, String(err))); });
    ctx.interval(tick, 1000);
  },
};
