export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`DOM 元素不存在：${id}`);
  return element as T;
}

export function bindAll(selector: string, listener: (element: HTMLElement) => void): void {
  document.querySelectorAll<HTMLElement>(selector).forEach(element => listener(element));
}

export function showToast(message: string, duration = 1800): void {
  const toast = byId('toast');
  window.clearTimeout(showToast.timer);
  toast.textContent = message;
  toast.classList.add('show');
  showToast.timer = window.setTimeout(() => toast.classList.remove('show'), duration);
}

export namespace showToast {
  export let timer = 0;
}

export function openConfirm(
  title: string,
  body: string,
  primaryLabel: string,
  secondaryLabel: string | null,
  onPrimary?: () => void | Promise<void>,
  onSecondary?: () => void | Promise<void>
): Promise<'primary' | 'secondary' | 'cancel'> {
  return new Promise(resolve => {
    const dialog = byId('confirmDialog');
    byId('confirmTitle').textContent = title;
    byId('confirmBody').textContent = body;
    const primary = byId('confirmPrimaryBtn');
    const secondary = byId('confirmSecondaryBtn');
    const cancel = byId('confirmCancelBtn');
    primary.textContent = primaryLabel;
    secondary.textContent = secondaryLabel || '';
    secondary.classList.toggle('hidden', !secondaryLabel);
    dialog.classList.add('open');
    dialog.setAttribute('aria-hidden', 'false');
    const close = () => {
      dialog.classList.remove('open');
      dialog.setAttribute('aria-hidden', 'true');
      primary.onclick = null;
      secondary.onclick = null;
      cancel.onclick = null;
    };
    primary.onclick = () => { close(); void onPrimary?.(); resolve('primary'); };
    secondary.onclick = () => { close(); void onSecondary?.(); resolve('secondary'); };
    cancel.onclick = () => { close(); resolve('cancel'); };
  });
}

export function openAlert(title: string, body: string): Promise<'primary' | 'secondary' | 'cancel'> {
  return openConfirm(title, body, '确定', null, () => undefined);
}
