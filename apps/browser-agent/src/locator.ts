import { setTimeout as delay } from 'node:timers/promises';
import { AgentError, type LocatorSpec } from './model.js';
import type { Page } from './cdp.js';
import { timeout } from './cdp-pipe.js';

// Only static functions run in an isolated world. Selector strings and user
// input are CDP value arguments and are never interpolated into source.
function findElement(spec: LocatorSpec) {
  const text = (s: string | null) => s?.trim().replace(/\s+/g, ' ');
  const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
  if (spec.css) return all(spec.css);
  if (spec.label) {
    return all('input,textarea,select,button,[aria-label],[aria-labelledby]').filter((el) => {
      const ids = el.getAttribute('aria-labelledby')?.split(/\s+/);
      const label =
        ids?.map((id) => document.getElementById(id)?.textContent).join(' ') ?? el.getAttribute('aria-label');
      return (
        text(label) === text(spec.label!) ||
        Array.from((el as HTMLInputElement).labels ?? []).some(
          (l) => text(l.textContent) === text(spec.label!),
        )
      );
    });
  }
  const matches = all('body,body *:not(script,style,noscript)').filter(
    (el) => text(el.textContent) === text(spec.text!),
  );
  return matches.filter((el) => !matches.some((other) => el !== other && el.contains(other)));
}
type Target = { objectId: string; session: string; dx: number; dy: number };
type Timed = { timeout: number };
export class Locator {
  private wanted?: string;
  constructor(
    private page: Page,
    private spec: LocatorSpec,
  ) {}
  filter({ hasText }: { hasText: string }) {
    this.wanted = hasText;
    return this;
  }
  count() {
    return this.page.evaluate((selector) => document.querySelectorAll(selector).length, this.spec.css!);
  }
  private async call<T, A = undefined>(t: Target, fn: (this: HTMLElement, a: A) => T, value?: A) {
    const out = await this.page.send(
      'Runtime.callFunctionOn',
      {
        objectId: t.objectId,
        functionDeclaration: fn.toString(),
        arguments: [{ value }],
        returnByValue: true,
        awaitPromise: true,
      },
      t.session,
    );
    if (out.exceptionDetails) throw Error('Element operation failed');
    return out.result.value as T;
  }
  private async find(
    spec: LocatorSpec,
    frameId: string,
    session: string,
    dx = 0,
    dy = 0,
  ): Promise<Target | undefined> {
    const executionContextId = await this.page.world(frameId, session);
    const result = await this.page.send(
      'Runtime.callFunctionOn',
      {
        executionContextId,
        functionDeclaration: spec.role ? 'function(){return document;}' : findElement.toString(),
        arguments: [{ value: spec }],
        objectGroup: 'fleet-locator',
      },
      session,
    );
    if (result.exceptionDetails) throw new AgentError('LOCATOR_INVALID', '无效的定位器');
    const objectId = result.result.objectId;
    let candidates: string[];
    if (spec.role) {
      const { nodes } = await this.page.send(
        'Accessibility.queryAXTree',
        { objectId, role: spec.role, accessibleName: spec.name },
        session,
      );
      const matches = nodes.filter((node: any) => !node.ignored && node.backendDOMNodeId);
      candidates = [];
      if (matches.length > 1) throw new AgentError('LOCATOR_AMBIGUOUS', '定位器匹配多个元素');
      if (matches.length) {
        const { object } = await this.page.send(
          'DOM.resolveNode',
          { backendNodeId: matches[0].backendDOMNodeId, executionContextId, objectGroup: 'fleet-locator' },
          session,
        );
        candidates.push(object.objectId);
      }
    } else {
      const props = await this.page.send('Runtime.getProperties', { objectId, ownProperties: true }, session);
      candidates = props.result.filter((p: any) => /^\d+$/.test(p.name)).map((p: any) => p.value.objectId);
    }
    if (candidates.length > 1) throw new AgentError('LOCATOR_AMBIGUOUS', '定位器匹配多个元素');
    if (candidates[0]) return { objectId: candidates[0], session, dx, dy };
  }
  private async target() {
    const { page, spec } = this;
    if (!spec.iframe) return this.find(spec, page.frameId, page.session);
    const owner = await this.find({ css: spec.iframe }, page.frameId, page.session);
    if (!owner) return;
    const { node } = await page.send('DOM.describeNode', { objectId: owner.objectId });
    if (!node.frameId) return;
    const pos = await this.call(owner, function () {
      this.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = this.getBoundingClientRect();
      return { x: r.left + this.clientLeft, y: r.top + this.clientTop };
    });
    return this.find(spec, node.frameId, page.children.get(node.frameId) ?? page.session, pos.x, pos.y);
  }
  private async use<T>(
    opts: Timed,
    kind: string,
    fn: (target: Target, x: number, y: number) => Promise<T>,
  ): Promise<T> {
    const end = Date.now() + opts.timeout;
    while (!this.page.closed && Date.now() < end) {
      let started = false;
      try {
        const target = await this.target();
        if (!target) {
          if (kind === 'hidden' || kind === 'detached') return undefined as T;
        } else {
          const s = await this.call(
            target,
            function ({ kind, wanted }) {
              if (kind === 'click' || kind === 'fill')
                this.scrollIntoView({ block: 'center', inline: 'nearest' });
              const rect = this.getBoundingClientRect(),
                style = getComputedStyle(this);
              const x = rect.left + rect.width / 2,
                y = rect.top + rect.height / 2;
              const visible =
                !!(rect.width && rect.height) &&
                style.visibility !== 'hidden' &&
                style.visibility !== 'collapse';
              const hit = this.contains(document.elementFromPoint(x, y));
              const match =
                wanted === undefined ||
                (this.textContent ?? '').replace(/\s+/g, ' ').toLowerCase().includes(wanted.toLowerCase());
              return { x, y, visible, hit, match, disabled: this.matches(':disabled,[aria-disabled=true]') };
            },
            { kind, wanted: this.wanted },
          );
          const ready =
            kind === 'hidden'
              ? !s.visible
              : kind === 'detached'
                ? false
                : ['attached', 'text', 'upload', 'press'].includes(kind) ||
                  (s.visible &&
                    s.match &&
                    (kind === 'visible' || (!s.disabled && (kind !== 'click' || s.hit))));
          if (ready) {
            started = true;
            return await fn(target, s.x + target.dx, s.y + target.dy);
          }
        }
      } catch (error) {
        if (started || error instanceof AgentError) throw error;
      } finally {
        for (const session of [this.page.session, ...this.page.children.values()])
          await this.page
            .send('Runtime.releaseObjectGroup', { objectGroup: 'fleet-locator' }, session)
            .catch(() => {});
      }
      await delay(50);
    }
    throw timeout();
  }
  waitFor(opts: Timed & { state: string }) {
    return this.use(opts, opts.state, async () => {});
  }
  innerText(opts: Timed = { timeout: 15000 }) {
    return this.use(opts, 'text', (t) =>
      this.call(t, function () {
        return this.innerText;
      }),
    );
  }
  click(opts: Timed) {
    return this.use(opts, 'click', async (_, x, y) => {
      await this.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (const type of ['mousePressed', 'mouseReleased'])
        await this.page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    });
  }
  fill(value: string, opts: Timed) {
    return this.use(opts, 'fill', async (t) => {
      const typed = await this.call(
        t,
        function (value) {
          this.focus();
          if (
            this instanceof HTMLInputElement &&
            ['date', 'color', 'time', 'range', 'month', 'datetime-local', 'week'].includes(this.type)
          ) {
            this.value = value;
            this.dispatchEvent(new Event('input', { bubbles: true }));
            this.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
          if (this instanceof HTMLTextAreaElement || this instanceof HTMLInputElement) {
            if (this.readOnly) throw Error();
            this.select();
          } else if (this.isContentEditable) window.getSelection()!.selectAllChildren(this);
          else throw Error();
          return false;
        },
        value,
      );
      if (!typed) await this.page.send('Input.insertText', { text: value });
    });
  }
  press(key: string, opts: Timed) {
    return this.use(opts, 'press', async (t) => {
      await this.call(t, function () {
        this.focus();
      });
      const keys = key.split('+'),
        modifiers: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8, ControlOrMeta: 2 };
      const named: Record<string, number> = {
        Enter: 13,
        Escape: 27,
        Tab: 9,
        Backspace: 8,
        Delete: 46,
        ArrowUp: 38,
        ArrowDown: 40,
        ArrowLeft: 37,
        ArrowRight: 39,
        Space: 32,
        Home: 36,
        End: 35,
        PageUp: 33,
        PageDown: 34,
        Insert: 45,
        Shift: 16,
        Control: 17,
        Alt: 18,
        Meta: 91,
      };
      const name = keys.pop()!;
      let mask = 0;
      for (const k of keys) {
        if (!Object.hasOwn(modifiers, k)) throw Error();
        mask |= modifiers[k]!;
      }
      const code =
        named[name] ??
        (name.length === 1
          ? name.toUpperCase().charCodeAt(0)
          : /^F(?:[1-9]|1[0-2])$/.test(name)
            ? 111 + Number(name.slice(1))
            : 0);
      if (!code) throw new AgentError('KEY_INVALID', '不支持的按键');
      const text =
        mask & 7 ? '' : name === 'Enter' ? '\r' : name === 'Space' ? ' ' : name.length === 1 ? name : '';
      const event = {
        key: name === 'Space' ? ' ' : name,
        modifiers: mask,
        windowsVirtualKeyCode: code,
        nativeVirtualKeyCode: code,
      };
      await this.page.send('Input.dispatchKeyEvent', {
        ...event,
        type: text ? 'keyDown' : 'rawKeyDown',
        text,
        ...(mask === 2 && name.toLowerCase() === 'a' ? { commands: ['selectAll'] } : {}),
      });
      await this.page.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    });
  }
  selectOption(options: string | string[], opts: Timed) {
    return this.use(opts, 'select', (t) =>
      this.call(
        t,
        function (values) {
          if (!(this instanceof HTMLSelectElement)) throw Error();
          const entries = Array.from(this.options);
          if (values.some((v) => !entries.some((o) => o.value === v))) throw Error();
          this.selectedIndex = -1;
          for (const entry of entries) entry.selected = values.includes(entry.value);
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
          return Array.from(this.selectedOptions, (o) => o.value);
        },
        Array.isArray(options) ? options : [options],
      ),
    );
  }
  setInputFiles(file: { name: string; mimeType: string; buffer: Buffer }, opts: Timed) {
    return this.use(opts, 'upload', (t) =>
      this.call(
        t,
        function (data) {
          if (!(this instanceof HTMLInputElement) || this.type !== 'file') throw Error();
          const transfer = new DataTransfer();
          transfer.items.add(
            new File([Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0))], data.name, {
              type: data.type,
            }),
          );
          this.files = transfer.files;
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
        },
        { base64: file.buffer.toString('base64'), name: file.name, type: file.mimeType },
      ),
    );
  }
}
