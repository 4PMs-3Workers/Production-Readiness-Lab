export interface ReadabilityRow {
  kind: 'text' | 'placeholder';
  text: string;
  class: string;
  size: number;
  color: string;
  foreground: number[];
  background: number[];
  ratio: number;
  clipped: boolean;
  clipping: string[];
}

export interface ReadabilityMeasurements {
  width: number;
  overflow: number;
  rows: ReadabilityRow[];
}

/** Self-contained browser callback, shared by assertions and Windows capture. */
export function measureReadability(): ReadabilityMeasurements {
  type Box = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>;
  const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
  const luminance = (color: number[]) =>
    color.slice(0, 3).reduce((sum, channel, index) => {
      channel /= 255;
      const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
  const ancestors = (el: Element) => {
    const nodes: Element[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) nodes.unshift(node);
    return nodes;
  };
  const shown = (el: Element) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || el.closest('[aria-hidden="true"],:disabled')) return false;
    return ancestors(el).every((node) => {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      const screenReaderOnly =
        box.width <= 1 &&
        box.height <= 1 &&
        style.position === 'absolute' &&
        style.overflow === 'hidden' &&
        style.clip !== 'auto';
      return !screenReaderOnly && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
    });
  };
  const over = (foreground: number[], background: number[]) => {
    const frontAlpha = foreground[3] ?? 1;
    const backAlpha = background[3] ?? 1;
    const alpha = frontAlpha + backAlpha * (1 - frontAlpha);
    return [
      ...[0, 1, 2].map((index) =>
        alpha === 0
          ? 0
          : (foreground[index] * frontAlpha + background[index] * backAlpha * (1 - frontAlpha)) /
            alpha,
      ),
      alpha,
    ];
  };
  const colorsFor = (el: Element, color: number[], pseudoOpacity: number) => {
    let foreground = [...color.slice(0, 3), (color[3] ?? 1) * pseudoOpacity];
    let background = [0, 0, 0, 0];
    const root = document.documentElement;
    const rootStyle = getComputedStyle(root);
    const rootPaint = rgb(rootStyle.backgroundColor);
    const canvasSource =
      root.localName === 'html' && rootPaint[3] === 0 && rootStyle.backgroundImage === 'none'
        ? document.body
        : root;
    const canvas = over(rgb(getComputedStyle(canvasSource).backgroundColor), [255, 255, 255, 1]);

    // Paint two pixels: text and adjacent background. Each ancestor first paints
    // its child onto its own background, then fades that entire group once.
    // Multiplying text alpha alone misses faded backgrounds and nested groups.
    for (const node of ancestors(el).reverse()) {
      const style = getComputedStyle(node);
      // Canvas paint belongs outside the source element's opacity group.
      const paint = node === canvasSource ? [0, 0, 0, 0] : rgb(style.backgroundColor);
      foreground = over(foreground, paint);
      background = over(background, paint);
      const opacity = Number(style.opacity);
      foreground[3] *= opacity;
      background[3] *= opacity;
    }
    return {
      foreground: over(foreground, canvas).slice(0, 3),
      background: over(background, canvas).slice(0, 3),
    };
  };
  const clippingFor = (el: Element, fragments: Box[], contentBox?: Box) => {
    const clipping = new Set<string>();
    const check = (box: Box, horizontal: boolean, vertical: boolean, source: string) => {
      for (const fragment of fragments) {
        if (horizontal && (fragment.left < box.left - 1 || fragment.right > box.right + 1))
          clipping.add(`${source}:horizontal`);
        if (vertical && (fragment.top < box.top - 1 || fragment.bottom > box.bottom + 1))
          clipping.add(`${source}:vertical`);
      }
    };
    if (contentBox) check(contentBox, true, true, 'control-content');
    for (const node of ancestors(el)) {
      const style = getComputedStyle(node);
      // CSS overflow does not clip non-replaced inline boxes. Document scrolling
      // is legitimate; horizontal page overflow is checked separately below.
      if (style.display === 'inline') continue;
      const root = node === document.body || node === document.documentElement;
      const horizontal =
        ['hidden', 'clip'].includes(style.overflowX) ||
        (!root && ['auto', 'scroll'].includes(style.overflowX));
      const vertical = !root && ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY);
      if (!horizontal && !vertical) continue;
      const rect = node.getBoundingClientRect();
      const left = rect.left + node.clientLeft;
      const top = rect.top + node.clientTop;
      check(
        { left, top, right: left + node.clientWidth, bottom: top + node.clientHeight },
        horizontal,
        vertical,
        node.tagName.toLowerCase(),
      );
    }
    return [...clipping];
  };
  const rows: ReadabilityRow[] = [];
  const add = (
    el: Element,
    style: CSSStyleDeclaration,
    text: string,
    fragments: Box[],
    kind: ReadabilityRow['kind'],
    contentBox?: Box,
  ) => {
    const { foreground, background } = colorsFor(
      el,
      rgb(style.color),
      kind === 'placeholder' ? Number(style.opacity) : 1,
    );
    const lights = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    const clipping = clippingFor(el, fragments, contentBox);
    rows.push({
      kind,
      text: text.slice(0, 100),
      class: el.getAttribute('class') ?? '',
      size: parseFloat(style.fontSize),
      color: style.color,
      foreground,
      background,
      ratio: (lights[0] + 0.05) / (lights[1] + 0.05),
      clipped: clipping.length > 0,
      clipping,
    });
  };
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName) || !shown(el)) continue;
    const fragments: Box[] = [];
    const text: string[] = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const raw = node.textContent ?? '';
      if (!/[\p{L}\p{N}]/u.test(raw)) continue;
      text.push(raw.trim());
      const range = document.createRange();
      range.setStart(node, raw.length - raw.trimStart().length);
      range.setEnd(node, raw.trimEnd().length);
      fragments.push(
        ...Array.from(range.getClientRects()).filter((rect) => rect.width && rect.height),
      );
    }
    if (text.length) add(el, getComputedStyle(el), text.join(' '), fragments, 'text');
  }
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder],textarea[placeholder]',
  )) {
    if (control.value !== '' || !shown(control) || !control.matches(':placeholder-shown')) continue;
    const text = control.getAttribute('placeholder') ?? '';
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    const style = getComputedStyle(control);
    const placeholder = getComputedStyle(control, '::placeholder');
    if (placeholder.visibility === 'hidden' || Number(placeholder.opacity) === 0) continue;
    const rect = control.getBoundingClientRect();
    const left = rect.left + control.clientLeft + parseFloat(style.paddingLeft);
    const top = rect.top + control.clientTop + parseFloat(style.paddingTop);
    const width = Math.max(
      0,
      control.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    );
    const height = Math.max(
      0,
      control.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
    );
    // Native placeholder text has no DOM Text node. Lay out an invisible mirror
    // with the same font, wrapping and content width, then compare its ranges to
    // the real control and its ancestors. It cannot change focus or form values.
    const mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    Object.assign(mirror.style, {
      position: 'fixed',
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      margin: '0',
      padding: '0',
      border: '0',
      opacity: '0',
      pointerEvents: 'none',
      boxSizing: 'content-box',
      whiteSpace: control.tagName === 'TEXTAREA' ? 'pre-wrap' : 'pre',
      overflowWrap: 'break-word',
    });
    for (const property of [
      'font-family',
      'font-size',
      'font-style',
      'font-weight',
      'font-stretch',
      'font-variant',
      'line-height',
      'letter-spacing',
      'word-spacing',
      'text-transform',
      'text-indent',
      'text-align',
      'direction',
      'word-break',
    ]) {
      mirror.style.setProperty(
        property,
        placeholder.getPropertyValue(property) || style.getPropertyValue(property),
      );
    }
    mirror.textContent = text;
    document.body.append(mirror);
    try {
      if (control.tagName !== 'TEXTAREA')
        mirror.style.top = `${top + Math.max(0, (height - mirror.getBoundingClientRect().height) / 2)}px`;
      const range = document.createRange();
      range.selectNodeContents(mirror);
      add(control, placeholder, text, Array.from(range.getClientRects()), 'placeholder', {
        left,
        top,
        right: left + width,
        bottom: top + height,
      });
    } finally {
      mirror.remove();
    }
  }
  return {
    width: innerWidth,
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    rows,
  };
}
