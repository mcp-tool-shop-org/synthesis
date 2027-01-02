/**
 * Verifies keyboard-accessible horizontal scrolling for Starlight Markdown tables
 * (WCAG 2.2 SC 2.1.1) without using markdown.rehypePlugins in Astro 7.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(__dirname, '..');
const ASTRO_CONFIG_PATH = join(REPO_ROOT, 'site', 'astro.config.mjs');
const STARLIGHT_CSS_PATH = join(REPO_ROOT, 'site', 'src', 'styles', 'starlight-custom.css');

interface MockElement {
  tagName: string;
  className: string;
  textContent: string;
  attrs: Record<string, string>;
  parentElement: MockElement | null;
  children: MockElement[];
  readonly previousElementSibling: MockElement | null;
  readonly classList: { contains: (cls: string) => boolean };
  setAttribute: (name: string, value: string) => void;
  insertBefore: (node: MockElement, ref: MockElement) => void;
  appendChild: (node: MockElement) => void;
  closest: (selector: string) => MockElement | null;
  matches: (selector: string) => boolean;
  querySelector: (selector: string) => MockElement | null;
}

function createMockElement(tagName: string, className = '', textContent = ''): MockElement {
  const el: MockElement = {
    tagName: tagName.toUpperCase(),
    className,
    textContent,
    attrs: {},
    parentElement: null,
    children: [],
    get previousElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] : null;
    },
    get classList() {
      return {
        contains: (cls: string) => this.className.split(/\s+/).filter(Boolean).includes(cls),
      };
    },
    setAttribute(name: string, value: string) {
      this.attrs[name] = value;
    },
    insertBefore(node: MockElement, ref: MockElement) {
      if (node.parentElement) {
        const oldIdx = node.parentElement.children.indexOf(node);
        if (oldIdx >= 0) node.parentElement.children.splice(oldIdx, 1);
      }
      const idx = this.children.indexOf(ref);
      if (idx >= 0) {
        this.children.splice(idx, 0, node);
      } else {
        this.children.push(node);
      }
      node.parentElement = this;
    },
    appendChild(node: MockElement) {
      if (node.parentElement) {
        const oldIdx = node.parentElement.children.indexOf(node);
        if (oldIdx >= 0) node.parentElement.children.splice(oldIdx, 1);
      }
      this.children.push(node);
      node.parentElement = this;
    },
    closest(selector: string) {
      let cur: MockElement | null = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    matches(selector: string) {
      return selector.split(',').some((part) => {
        const s = part.trim();
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        return this.tagName === s.toUpperCase();
      });
    },
    querySelector(selector: string) {
      for (const child of this.children) {
        if (child.matches(selector)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    },
  };
  return el;
}

function extractHeadScript(configSource: string): string {
  const match = configSource.match(/tag:\s*'script',\s*content:\s*`([^`]+)`/);
  if (!match) {
    throw new Error('Starlight head inline script not found in site/astro.config.mjs');
  }
  return match[1];
}

describe('Starlight Markdown table keyboard scroll accessibility', () => {
  it('configures a Starlight head script without markdown.rehypePlugins', () => {
    const config = readFileSync(ASTRO_CONFIG_PATH, 'utf8');
    expect(config).not.toContain('rehypePlugins');
    const script = extractHeadScript(config);
    expect(script).toContain('sl-table-scroll');
    expect(script).toContain('tabindex');
    expect(script).toContain('aria-label');
  });

  it('defines keyboard-focusable scroll container styles in starlight-custom.css', () => {
    const css = readFileSync(STARLIGHT_CSS_PATH, 'utf8');
    expect(css).toContain('.sl-markdown-content .sl-table-scroll');
    expect(css).toContain('overflow-x: auto;');
    expect(css).toContain('.sl-markdown-content .sl-table-scroll:focus-visible');
    expect(css).toContain('.sl-markdown-content .sl-table-scroll > table');
    expect(css).toContain('overflow: visible;');
  });

  it('wraps Markdown tables in focusable regions, skips .not-content, and is idempotent', () => {
    const script = extractHeadScript(readFileSync(ASTRO_CONFIG_PATH, 'utf8'));

    const content = createMockElement('div', 'sl-markdown-content');

    // Table 1: preceded by a Starlight heading wrapper
    const headingWrap = createMockElement('div', 'sl-heading-wrapper level-h2');
    const h2 = createMockElement('h2', '', 'Summary fields');
    headingWrap.appendChild(h2);
    const intro = createMockElement('p', '', 'Overview');
    const table1 = createMockElement('table');
    content.appendChild(headingWrap);
    content.appendChild(intro);
    content.appendChild(table1);

    // Table 2: has its own <caption>
    const table2 = createMockElement('table');
    table2.appendChild(createMockElement('caption', '', 'Exit codes'));
    content.appendChild(table2);

    // Table 3: inside .not-content (must be skipped)
    const notContent = createMockElement('div', 'not-content');
    const table3 = createMockElement('table');
    notContent.appendChild(table3);
    content.appendChild(notContent);

    const listeners: Record<string, Array<() => void>> = {};
    const mockDocument = {
      readyState: 'complete',
      querySelectorAll(selector: string) {
        if (selector !== '.sl-markdown-content table') return [];
        const found: MockElement[] = [];
        const walk = (node: MockElement) => {
          for (const child of node.children) {
            if (child.tagName === 'TABLE') found.push(child);
            walk(child);
          }
        };
        walk(content);
        return found;
      },
      createElement(tag: string) {
        return createMockElement(tag);
      },
      addEventListener(event: string, fn: () => void) {
        listeners[event] ??= [];
        listeners[event].push(fn);
      },
    };

    const run = new Function('document', script);
    run(mockDocument);

    // Table 1 wrapped with heading-derived aria-label
    const wrap1 = table1.parentElement!;
    expect(wrap1.className).toBe('sl-table-scroll');
    expect(wrap1.attrs).toEqual({
      role: 'region',
      tabindex: '0',
      'aria-label': 'Summary fields table',
    });

    // Table 2 wrapped with caption-derived aria-label
    const wrap2 = table2.parentElement!;
    expect(wrap2.className).toBe('sl-table-scroll');
    expect(wrap2.attrs).toEqual({
      role: 'region',
      tabindex: '0',
      'aria-label': 'Exit codes',
    });

    // Table 3 inside .not-content untouched
    expect(table3.parentElement).toBe(notContent);

    // Re-running via astro:page-load is idempotent (no double wrapping)
    for (const fn of listeners['astro:page-load'] ?? []) {
      fn();
    }
    expect(table1.parentElement).toBe(wrap1);
    expect(wrap1.parentElement).toBe(content);
  });
});
